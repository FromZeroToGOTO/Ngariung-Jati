"""Endpoint rekomendasi untuk model EASE.

Kenapa berkas ini ada
---------------------
`integrasi/rekomendasi_api.py` memanggil `hibrida_v2.skor_penuh`, jadi ia HANYA
melayani model hibrida. EASE belum punya jalur endpoint sama sekali. Tanpa berkas
ini, memilih EASE berarti tidak ada yang bisa dipindah ke repo.

Berkas ini sengaja MANDIRI: tidak mengimpor `task4_ease` maupun `fitur_r4`, karena
kedua modul itu membawa impor latih/evaluasi (sklearn, pandas) yang tidak dibutuhkan
saat melayani permintaan dan hanya membebani image Docker. Fungsi inferensi yang
dipakai disalin minimal di sini, dan kesetaraannya diuji terhadap aslinya.

Ketergantungan: numpy, `muat` (menu), `aturan` (P1), `perbaikan_tag_preferensi`.
Tidak butuh sklearn, tidak butuh pandas.
"""

from __future__ import annotations

import hashlib
import pathlib
import sys

import numpy as np

_MDL = pathlib.Path(__file__).resolve().parent
_A = _MDL.parent
for _p in (str(_MDL),):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import aturan  # noqa: E402
from aturan import boleh_disarankan as _boleh_disarankan  # noqa: E402
import perbaikan_tag_preferensi as PTP  # noqa: E402

#: Batas saran sesuai `rekomendasi.service.js:16`.
MAKS_SARAN = 5

#: Singgahan menu.csv. Membaca CSV lewat pandas SETIAP permintaan terukur 3,4 ms,
#: sedangkan matriks 53x53 hanya 0,005 ms. Jadi 99,8% waktunya habis di I/O berkas,
#: bukan di model. Cache ini yang membuat EASE layak dipanggil per permintaan.
_MENU_SINGGAHAN: dict[str, dict] | None = None

#: Besar dorongan preferensi untuk EASE, sebagai FRAKSI RENTANG skor kandidat legal.
#:
#: Kenapa bukan pengali seperti di `perbaikan_tag_preferensi` (1,5x): skala skor EASE
#: berbeda dari hibrida. Terukur, menu bertag "ikan" berskor 0,04 sampai 0,29
#: sedangkan puncak 0,61, sehingga pengali 1,5 hanya membawa 0,29 ke 0,43 dan tetap
#: kalah. Pengali juga rapuh karena hasilnya bergantung skor asal tiap menu.
#:
#: Nilai 0,4 dipilih dari uji sensitivitas 8 skema pada 3 preferensi x 1.000
#: keranjang (`hasil_sensitivitas_preferensi.json`). Hanya rentang 0,4 yang memenuhi
#: ketiga syarat: saran berubah >=70% di ketiga preferensi, top-5 tidak didominasi
#: menu cocok (maks 31%), dan tidak ada menu cocok yang turun.
ALPHA_PREFERENSI_RENTANG = 0.4


def urutan_menu(menu: dict) -> list[str]:
    """Urutan menu yang DIPAKAI SAAT LATIH: urut id, bukan urut kamus.

    Harus identik dengan `fitur_r4.urutan_menu`, karena matriks B tersimpan dalam
    urutan itu. Beda urutan berarti kolom tertukar dan skor salah tanpa error.
    """
    if not menu:
        raise ValueError("menu kosong")
    return sorted(menu)


def matriks_keranjang(keranjang: list[set[str]], urut: list[str]) -> np.ndarray:
    """Matriks 0/1 jumlah keranjang x jumlah menu, sesuai urutan latih."""
    pos = {m: i for i, m in enumerate(urut)}
    X = np.zeros((len(keranjang), len(urut)), dtype=np.float64)
    for i, ker in enumerate(keranjang):
        for m in ker:
            j = pos.get(m)
            if j is not None:
                X[i, j] = 1.0
    return X


def ease_skor(X: np.ndarray, B: np.ndarray) -> np.ndarray:
    """Skor EASE = X @ B. Tanpa softmax, sesuai definisi yang dievaluasi."""
    if X.ndim != 2 or B.ndim != 2:
        raise ValueError(f"X dan B harus 2 dimensi: {X.ndim}, {B.ndim}")
    if X.shape[1] != B.shape[0]:
        raise ValueError(f"bentuk tidak cocok: X {X.shape} vs B {B.shape}")
    return X @ B


def saring_legal(keranjang: list[set[str]], urut: list[str],
                 menu: dict) -> np.ndarray:
    """Matriks 0/1 kandidat legal menurut aturan P1.

    Aturan P1 diambil dari `aturan.boleh_disarankan`, fungsi yang sama dengan
    jalur evaluasi. Tidak ada penerapan aturan sendiri di sini.
    """
    if len(keranjang) == 0:
        raise ValueError("keranjang kosong")
    mask = np.zeros((len(keranjang), len(urut)), dtype=bool)
    for i, ker in enumerate(keranjang):
        lolos = {m for m in urut if _boleh_disarankan(m, ker, menu)}
        for j, m in enumerate(urut):
            mask[i, j] = m in lolos
    return mask


def urutkan_skor(S: np.ndarray, mask: np.ndarray, urut: list[str],
                 k: int) -> list[list[str]]:
    """Ambil k menu teratas per baris, hanya yang legal, tie-break id.

    Tie-break WAJIB eksplisit. Tanpa itu urutan bergantung urutan sisip, dan itu
    pernah menggagalkan gerbang determinisme di tahap R2.
    """
    if S.shape != mask.shape:
        raise ValueError(f"S dan mask harus sebidang: {S.shape} vs {mask.shape}")
    if k < 1:
        raise ValueError(f"k harus >= 1, bukan {k!r}")
    keluar = []
    for i in range(S.shape[0]):
        kandidat = [(urut[j], float(S[i, j])) for j in range(len(urut)) if mask[i, j]]
        kandidat.sort(key=lambda kv: (-kv[1], kv[0]))
        keluar.append([m for m, _ in kandidat[:k]])
    return keluar


def dorong_preferensi(skor: dict[str, float], mask_row: np.ndarray,
                      urut: list[str], tm: dict[str, list[str]],
                      preferensi: list[str], alpha: float) -> tuple[dict, int]:
    """Naikkan skor menu yang cocok preferensi sebesar alpha x rentang skor legal.

    Rentang dihitung dari skor kandidat LEGAL saja, supaya dorongan tidak bergantung
    menu yang akan tersaring aturan P1.

    Args:
        skor: ``{menu_id: skor}``.
        mask_row: vektor 0/1 legal per menu, sepanjang ``urut``.
        urut: urutan menu.
        tm: ``{menu_id: [tag, ...]}``.
        preferensi: tag yang diminta, huruf kecil.
        alpha: fraksi rentang, > 0.

    Returns:
        ``(skor_baru, jumlah_menu_didorong)``.

    Raises:
        ValueError: bila alpha tidak positif atau skor kosong.
    """
    if alpha <= 0:
        raise ValueError(f"alpha harus > 0, bukan {alpha!r}")
    if not skor:
        raise ValueError("skor kosong")
    if len(mask_row) != len(urut):
        raise ValueError(f"mask {len(mask_row)} != urut {len(urut)}")
    if not preferensi:
        return dict(skor), 0

    legal = [skor[m] for m in urut if mask_row[urut.index(m)]]
    if not legal:
        return dict(skor), 0
    lo, hi = min(legal), max(legal)
    tambahan = alpha * (hi - lo)

    baru = dict(skor)
    n = 0
    for m in skor:
        if set(tm.get(m, [])) & set(preferensi):
            baru[m] = skor[m] + tambahan
            n += 1
    return baru, n


def _id_menu(entri: dict) -> str:
    """Ambil id menu dari satu entri `menu_tersedia`."""
    if not isinstance(entri, dict):
        raise ValueError(f"entri menu_tersedia bukan dict: {entri!r}")
    for kunci in ("menu_item_id", "id", "menu_id"):
        if kunci in entri and entri[kunci] is not None:
            return str(entri[kunci])
    raise ValueError(f"entri menu_tersedia tanpa id: {entri!r}")


def _keranjang_dari_payload(payload: dict) -> set[str]:
    """Kumpulkan menu_id dari keranjang. Kosong itu SAH."""
    mentah = payload.get("keranjang")
    if mentah is None:
        return set()
    if not isinstance(mentah, list):
        raise ValueError(f"keranjang harus list, bukan {type(mentah).__name__}")
    hasil = set()
    for baris in mentah:
        if not isinstance(baris, dict):
            raise ValueError(f"entri keranjang bukan dict: {baris!r}")
        mid = baris.get("menu_item_id")
        if mid is None:
            raise ValueError(f"entri keranjang tanpa menu_item_id: {baris!r}")
        hasil.add(str(mid))
    return hasil


def _normalisasi_skor(skor: dict[str, float]) -> dict[str, float]:
    """Bagi dengan nilai maksimum. Bukan softmax, demi menjaga urutan."""
    if not skor:
        return {}
    maks = max(skor.values())
    if maks <= 0:
        return {k: 0.0 for k in skor}
    return {k: v / maks for k, v in skor.items()}


def _preferensi_dari_payload(payload: dict) -> list[str]:
    """Ambil preferensi dari payload, normalkan, dan buang yang tidak dikenal."""
    mentah = payload.get("preferensi")
    if mentah is None:
        return []
    if not isinstance(mentah, list):
        raise ValueError(f"preferensi harus list, bukan {type(mentah).__name__}")
    return [str(t).strip().lower() for t in mentah if str(t).strip()]


def _versi_model(artefak: dict) -> str:
    """Versi ringkas dari isi matriks, stabil antar permintaan."""
    B = artefak["B"]
    h = hashlib.sha256(np.ascontiguousarray(B).tobytes()).hexdigest()[:8]
    return f"sumping-ease-{artefak['lambda']:.0f}-{h}"


def _varian_terpilih(payload: dict, lolos: list[str]) -> dict[str, str | None]:
    """Pilih varian untuk tiap saran: termurah, tie-break id."""
    peta = {}
    for e in payload.get("menu_tersedia") or []:
        peta[_id_menu(e)] = e.get("varian") or []
    hasil: dict[str, str | None] = {}
    for mid in lolos:
        calon = [v for v in peta.get(mid) or [] if isinstance(v, dict)]
        if not calon:
            hasil[mid] = None
            continue
        def kunci(v):
            harga = v.get("harga")
            try:
                harga = float(harga)
            except (TypeError, ValueError):
                harga = float("inf")
            return (harga, str(v.get("id", "")))
        calon.sort(key=kunci)
        hasil[mid] = calon[0].get("id")
    return hasil


def recommend(payload: dict, artefak: dict, k: int = MAKS_SARAN) -> dict:
    """Saran untuk satu permintaan, bentuk kontrak `/ai/recommend`.

    Args:
        payload: dict permintaan dengan ``keranjang``, ``menu_tersedia``,
            ``preferensi``.
        artefak: isi `ease.pkl`, berisi ``B``, ``lambda``, ``urut``.
        k: jumlah saran, 1..5.

    Returns:
        ``{"rekomendasi": [...], "model_versi": str, "peringatan": [...]}``

    Raises:
        ValueError: bila k, payload, atau artefak tidak sah.
    """
    if isinstance(k, bool) or not isinstance(k, int):
        raise ValueError(f"k harus bilangan bulat, bukan {type(k).__name__}")
    if not 1 <= k <= MAKS_SARAN:
        raise ValueError(f"k harus 1..{MAKS_SARAN}, bukan {k!r}")
    if not isinstance(payload, dict):
        raise ValueError(f"payload harus dict, bukan {type(payload).__name__}")
    if not isinstance(artefak, dict) or "B" not in artefak:
        raise ValueError("artefak tidak memuat matriks 'B'")

    urut = artefak.get("urut")
    if not urut:
        raise ValueError("artefak tidak memuat 'urut'")
    B = artefak["B"]

    # menu untuk aturan P1, dibaca sekali lalu disinggahkan
    global _MENU_SINGGAHAN
    if _MENU_SINGGAHAN is None:
        import muat
        _MENU_SINGGAHAN = muat.muat_menu()
    menu = _MENU_SINGGAHAN
    if set(menu) != set(urut):
        raise ValueError("menu.csv tidak cocok dengan urut artefak; artefak basi")

    tersedia = payload.get("menu_tersedia") or []
    if not tersedia:
        raise ValueError("menu_tersedia kosong")
    sah = {_id_menu(e) for e in tersedia} & set(urut)
    if not sah:
        raise ValueError(
            "tidak satu pun menu_tersedia dikenal model. Periksa pemetaan id: "
            "model memakai kode M01, backend mengirim menu_item_id bilangan bulat.")

    keranjang = _keranjang_dari_payload(payload)
    mask = saring_legal([keranjang], urut, menu)
    # kandidat dibatasi menu_tersedia: yang tidak dikirim backend tidak boleh muncul
    for j, m in enumerate(urut):
        if m not in sah:
            mask[0, j] = False

    peringatan: list[str] = []
    pref = _preferensi_dari_payload(payload)
    if pref:
        tag_sah = PTP.tag_dikenal(menu)
        norm = PTP.normalkan_preferensi(pref, tag_sah)
        if norm["tidak_dikenal"]:
            peringatan.append(
                "preferensi tidak dikenal: " + ", ".join(norm["tidak_dikenal"]))
        pref = norm["dipakai"]

    X = matriks_keranjang([keranjang], urut)
    S = ease_skor(X, B)

    # preferensi sebagai PENDORONG peringkat: EASE tidak punya komponen preferensi
    # di dalam model, jadi dorongan diterapkan di sini.
    if pref:
        tm = PTP.tags_per_menu(menu)
        skor_baris = {m: float(S[0, j]) for j, m in enumerate(urut)}
        skor_baris, n_cocok = dorong_preferensi(
            skor_baris, mask[0], urut, tm, pref, ALPHA_PREFERENSI_RENTANG)
        for j, m in enumerate(urut):
            S[0, j] = skor_baris[m]
        if n_cocok:
            peringatan.append(
                f"{n_cocok} menu cocok preferensi didorong "
                f"({ALPHA_PREFERENSI_RENTANG} x rentang skor)")

    lolos = urutkan_skor(S, mask, urut, k)[0]
    if not lolos:
        raise ValueError("tidak ada kandidat legal; periksa menu_tersedia dan keranjang")

    skor_norm = _normalisasi_skor({m: float(S[0, urut.index(m)]) for m in lolos})
    varian = _varian_terpilih(payload, lolos)

    return {
        "rekomendasi": [
            {
                "menu_item_id": mid,
                "menu_variant_id": varian.get(mid),
                "alasan": ("Cocok dengan preferensimu" if pref else
                           "Sering dipesan bersama pesananmu"),
                "skor": round(skor_norm.get(mid, 0.0), 6),
            }
            for mid in lolos
        ],
        "model_versi": _versi_model(artefak),
        "peringatan": peringatan,
    }


def main() -> None:
    """Uji kewajaran pada artefak EASE sebenarnya."""
    import pickle
    import muat
    import evaluasi_v2 as EV

    f = _MDL / "artefak" / "ease.pkl"
    with open(f, "rb") as fh:
        artefak = pickle.load(fh)
    menu = muat.muat_menu()
    print(f"artefak: lambda={artefak['lambda']}, B={artefak['B'].shape}")

    print("\n[1] kesetaraan urutan_menu dengan fitur_r4")
    import fitur_r4 as F
    assert urutan_menu(menu) == F.urutan_menu(menu), "urutan berbeda, kolom akan tertukar"
    print(f"    identik, {len(urutan_menu(menu))} menu")

    print("\n[2] kesetaraan matriks_keranjang dengan task4_ease")
    import task4_ease as EZ
    ker = [{"M01", "M03"}, {"M11"}]
    a = matriks_keranjang(ker, urutan_menu(menu))
    b = EZ.matriks_keranjang(ker, F.urutan_menu(menu))
    assert (a == b).all(), "matriks berbeda"
    print(f"    identik, {a.sum():.0f} sel bernilai 1")

    print("\n[3] kesetaraan ease_skor")
    sa = ease_skor(a, artefak["B"])
    sb = EZ.ease_skor(b, artefak["B"])
    assert np.allclose(sa, sb, atol=0, rtol=0), "skor berbeda"
    print(f"    identik, maksimum {sa.max():.6f}")

    print("\n[4] saran pada payload contoh")
    tersedia = [{"menu_item_id": m, "nama": menu[m]["nama"],
                 "tag": [t for t in str(menu[m]["tag"]).split(";") if t],
                 "varian": [{"id": f"{m}-V1", "nama": "Biasa", "harga": 25000}]}
                for m in sorted(menu)]
    p = {"keranjang": [{"menu_item_id": "M01", "menu_variant_id": "M01-V1", "jumlah": 1}],
         "menu_tersedia": tersedia, "preferensi": [], "jumlah_orang": 4}
    out = recommend(p, artefak, k=5)
    print(f"    {[r['menu_item_id'] for r in out['rekomendasi']]}")
    print(f"    versi: {out['model_versi']}")

    print("\n[5] preferensi mengubah saran? (diukur pada BANYAK keranjang)")
    # Satu keranjang tidak cukup: contoh M01 kebetulan termasuk kasus yang tidak
    # berubah karena skor menu bertag ikan di situ masih di bawah puncak. Mengukur
    # satu keranjang lalu menyimpulkan "preferensi tidak bekerja" adalah kesalahan
    # yang sudah terjadi di sesi ini.
    import data_v2
    import bagi_waktu
    df = data_v2.muat_unit()
    hari = sorted(df["tanggal"].unique().tolist())
    nh = int(round(len(hari) * 0.2))
    df_dev = df.loc[df["tanggal"].isin(hari[:-nh])].copy()
    lp = bagi_waktu.lipatan_berurutan(df_dev, n=5, embargo_hari=1)[0]
    kon, _t, _i = EV.holdout_multi_target(lp["df_uji"]["items"].tolist(), seed=42)
    rng = np.random.default_rng(20261129)
    pilih = np.sort(rng.choice(len(kon), size=min(200, len(kon)), replace=False))

    print(f"    {'preferensi':12s} {'berubah':>9s} {'cocok naik':>11s} {'turun':>6s}")
    for pref in ("ikan", "pedas", "goreng"):
        n_ubah = n_naik = n_turun = 0
        for i in pilih:
            pi = {"keranjang": [{"menu_item_id": m, "menu_variant_id": f"{m}-V1",
                                 "jumlah": 1} for m in sorted(kon[i])],
                  "menu_tersedia": tersedia, "preferensi": [pref], "jumlah_orang": 4}
            p0 = dict(pi, preferensi=[])
            a = [r["menu_item_id"] for r in recommend(p0, artefak, k=5)["rekomendasi"]]
            b = [r["menu_item_id"] for r in recommend(pi, artefak, k=5)["rekomendasi"]]
            if a != b:
                n_ubah += 1
            cocok = {m for m in urutan_menu(menu)
                     if pref in [t for t in str(menu[m]["tag"]).split(";") if t]}
            if cocok & (set(b) - set(a)):
                n_naik += 1
            if cocok & (set(a) - set(b)):
                n_turun += 1
        persen = 100.0 * n_ubah / len(pilih)
        print(f"    {pref:12s} {persen:>8.1f}% {n_naik:>11d} {n_turun:>6d}")
        if n_ubah == 0:
            raise ValueError(f"preferensi {pref!r} tidak mengubah satu pun dari "
                             f"{len(pilih)} keranjang; perbaikan gagal")
        if n_turun > 0:
            print(f"      catatan: {n_turun} kasus menu cocok turun, perlu diperiksa")

    print("\n[6] penjaga masukan salah")
    for ket, fn in (
        ("k = 0", lambda: recommend(p, artefak, k=0)),
        ("k = 6", lambda: recommend(p, artefak, k=6)),
        ("artefak tanpa B", lambda: recommend(p, {"urut": urutan_menu(menu)}, k=5)),
        ("menu_tersedia kosong", lambda: recommend({"menu_tersedia": []}, artefak, k=5)),
        ("preferensi bukan list", lambda: recommend(dict(p, preferensi="ikan"), artefak, k=5)),
    ):
        try:
            fn()
        except ValueError as e:
            print(f"    ditolak: {ket:22s} -> {str(e)[:52]}")
        else:
            raise AssertionError(f"penjaga gagal menolak: {ket}")

    print("\nSEMUA UJI LULUS")


if __name__ == "__main__":
    main()
