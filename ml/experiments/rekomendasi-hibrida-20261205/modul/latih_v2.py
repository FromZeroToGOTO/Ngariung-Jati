"""latih_v2.py: latih model v2 dari periode latih saja, plus validasi_model.

Perbedaan pokok dengan `latih.py` lama:
1. Sumber beban adalah `beban_v2.BebanPointInTime` yang dibangun dari order
   PERIODE LATIH saja. Tidak ada deret global yang memuat masa depan.
2. Ambang dapur dipilih dari KUANTIL sebaran beban data latih, bukan angka
   mutlak 12. Kandidat tetap {P70, P80, P90}.
3. `validasi_model` dipanggil di akhir dan melempar ValueError bila model tidak
   sehat. Ini menutup kelas kegagalan sunyi yang di R1 membuat seluruh satu tahap
   grid bernilai identik.
"""

from __future__ import annotations

import pathlib
import sys
from collections import Counter

import numpy as np
import pandas as pd

_MDL = pathlib.Path(__file__).resolve().parent
_AKAR = _MDL.parent
for _p in (str(_MDL),):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import apriori  # noqa: E402  (modul lama, ditulis dari nol, dipakai apa adanya)
import beban_v2  # noqa: E402
import kontekstual_v2 as K  # noqa: E402
import muat  # noqa: E402

#: Kandidat ambang dari kuantil. TETAP, tidak boleh ditambah pada tahap ini.
KANDIDAT_KUANTIL = (0.70, 0.80, 0.90)

#: Komponen yang WAJIB punya peluang > 0 di data latih. Bila salah satu nol,
#: model ditolak karena komponen itu tidak akan pernah menyumbang.
KOMPONEN_WAJIB_AKTIF = ("cepat_saji", "andalan", "paket")

#: Komponen yang boleh bernilai nol tanpa menggagalkan model. `preferensi` masuk
#: sini karena data transaksi tidak merekam preferensi pelanggan, sehingga
#: nolnya adalah sifat data, bukan cacat model. Tetap dilaporkan.
KOMPONEN_OPSIONAL = ("preferensi",)

#: Parameter baku untuk model v2.
PARAM_BAKU = {
    "min_support": 0.005,
    "min_confidence": 0.1,
    "bobot_popularitas": 0.2,
    "bobot_asosiasi": 0.4,
    "bobot_kontekstual": 0.2,
    "kuantil_ambang": 0.80,
    "max_len": 3,
}


def validasi_model(model: dict, df_latih: pd.DataFrame | None = None) -> dict:
    """Periksa kesehatan model; lempar ValueError bila tidak sehat.

    Pemeriksaan (semua wajib):
    1. ``cepat_saji`` aktif tetapi tidak ada menu kelas ``cepat``, atau SEMUA menu
       kelas ``cepat`` (tidak ada pembeda).
    2. ``ambang_dapur`` None padahal ``cepat_saji`` aktif.
    3. Bobot tidak berjumlah > 0 setelah normalisasi.
    4. Komponen aktif yang tidak pernah bernilai > 0 di data latih.

    Args:
        model: dict model hasil :func:`latih_model`.
        df_latih: bila diberikan, dipakai memeriksa butir 4.

    Returns:
        dict laporan pemeriksaan, termasuk daftar komponen yang tidak pernah aktif.

    Raises:
        ValueError: bila salah satu pemeriksaan gagal.
    """
    if model is None:
        raise ValueError("model None")
    menu = model.get("menu")
    if not menu:
        raise ValueError("model['menu'] kosong")

    komponen = tuple(model.get("komponen_kontekstual") or ())
    if not komponen:
        raise ValueError("komponen_kontekstual kosong; skor tidak bisa dihitung")

    # --- 1. cepat_saji butuh menu cepat DAN butuh menu bukan-cepat ----------
    if "cepat_saji" in komponen:
        kelas = Counter(str(r.get("kelas_masak", "")).strip() for r in menu.values())
        n_cepat = kelas.get(K.KELAS_CEPAT, 0)
        n_lain = len(menu) - n_cepat
        if n_cepat == 0:
            raise ValueError(
                "komponen 'cepat_saji' aktif tetapi tidak ada menu kelas_masak "
                f"== {K.KELAS_CEPAT!r} di menu"
            )
        if n_lain == 0:
            raise ValueError(
                f"komponen 'cepat_saji' aktif tetapi SEMUA {n_cepat} menu berkelas "
                f"{K.KELAS_CEPAT!r}; komponen tidak bisa membedakan kandidat"
            )

    # --- 2. ambang wajib ada bila cepat_saji aktif ---------------------------
    if "cepat_saji" in komponen:
        ambang = model.get("ambang_dapur")
        if ambang is None:
            raise ValueError(
                "komponen 'cepat_saji' aktif tetapi ambang_dapur None; "
                "gerbang akan selalu tertutup tanpa error"
            )
        if not isinstance(ambang, (int, float)) or float(ambang) < 0:
            raise ValueError(f"ambang_dapur tidak sah: {ambang!r}")
        if float(ambang) <= 0:
            raise ValueError(
                f"ambang_dapur = {ambang!r}; gerbang akan selalu terbuka sehingga "
                "komponen menjadi konstanta, bukan pembeda"
            )

    # --- 3. bobot harus berjumlah > 0 ---------------------------------------
    bobot = model.get("bobot") or {}
    total = sum(float(bobot.get(k, 0.0)) for k in
                ("popularitas", "asosiasi", "kontekstual"))
    if total <= 0:
        raise ValueError(f"total bobot setelah normalisasi harus > 0, bukan {total!r}")

    # --- 4. komponen WAJIB harus punya peluang bernilai > 0 -----------------
    peluang: dict[str, float] = {}
    nol_wajib: list[str] = []
    nol_opsional: list[str] = []
    if df_latih is not None and len(df_latih):
        peluang = peluang_komponen_aktif(model, df_latih)
        for c, p in peluang.items():
            if p != 0.0:
                continue
            if c in KOMPONEN_WAJIB_AKTIF:
                nol_wajib.append(c)
            else:
                nol_opsional.append(c)
        if nol_wajib:
            raise ValueError(
                f"komponen WAJIB aktif tetapi TIDAK PERNAH bernilai > 0 di data "
                f"latih: {nol_wajib} (semua peluang {peluang}). Komponen opsional "
                f"yang nol: {nol_opsional}"
            )

    return {
        "lulus": True,
        "komponen": list(komponen),
        "ambang_dapur": model.get("ambang_dapur"),
        "bobot_ternormalisasi": {
            k: float(bobot.get(k, 0.0)) / total
            for k in ("popularitas", "asosiasi", "kontekstual")
        },
        "peluang_komponen": peluang,
        "komponen_nol_wajib": nol_wajib,
        "komponen_nol_opsional": nol_opsional,
    }


def peluang_komponen_aktif(model: dict, df_latih: pd.DataFrame,
                           n_contoh: int = 400, seed: int = 42) -> dict[str, float]:
    """Fraksi contoh di data latih yang membuat tiap komponen bernilai > 0.

    Komponen yang fraksinya 0 tidak akan pernah menyumbang apa pun, jadi model
    yang memasukkannya sebagai "aktif" sedang menipu laporan.
    """
    menu = model["menu"]
    aturan_itemset = model.get("aturan") or []
    ambang = model.get("ambang_dapur")
    komponen = tuple(model.get("komponen_kontekstual") or ())
    rng = np.random.default_rng(seed)
    n = min(n_contoh, len(df_latih))
    pilih = rng.choice(len(df_latih), size=n, replace=False)

    kandidat = list(menu)
    hitung = {c: 0 for c in komponen}
    for i in pilih:
        row = df_latih.iloc[i]
        ker = set(row["items"])
        kon = K.bangun_konteks(
            int(row["jumlah_orang"]), None,
            int(row["beban_dapur"]) if "beban_dapur" in df_latih.columns else None,
            [],
        )
        for mid in kandidat[:15]:
            if "cepat_saji" in komponen:
                if K.skor_cepat_saji(mid, menu, kon["beban_dapur"], ambang) > 0:
                    hitung["cepat_saji"] += 1
            if "preferensi" in komponen:
                if K.skor_preferensi(mid, menu, kon["preferensi"]) > 0:
                    hitung["preferensi"] += 1
            if "andalan" in komponen:
                if K.skor_andalan(mid, menu) > 0:
                    hitung["andalan"] += 1
            if "paket" in komponen:
                if K.skor_paket_grup(mid, ker, aturan_itemset) > 0:
                    hitung["paket"] += 1
    total = n * len(kandidat[:15])
    return {c: hitung[c] / total if total else 0.0 for c in komponen}


def lengkapi_beban(
    df_latih: pd.DataFrame,
    df_order: pd.DataFrame,
    ambang_kuantil: float,
) -> tuple[pd.DataFrame, dict]:
    """Tambahkan kolom ``beban_dapur`` ke ``df_latih`` dari order periode latih.

    Hanya order dari kunjungan LAIN yang dihitung, dan hanya yang
    ``masuk < t`` serta ``siap > t``.

    Args:
        df_latih: keluaran `data_v2.muat_unit` untuk periode latih.
        df_order: keluaran `beban_v2.muat_order_waktu` untuk periode latih saja.
        ambang_kuantil: kuantil untuk memilih ambang.

    Returns:
        ``(df_latih_berbeban, laporan)`` dengan laporan berisi sebaran dan ambang.

    Raises:
        ValueError: bila df_order kosong atau tidak memuat order yang dibutuhkan.
    """
    if df_order is None or len(df_order) == 0:
        raise ValueError("df_order kosong; beban tidak bisa dihitung")
    kid = df_latih["kunjungan_id"].to_numpy(dtype=object)
    oid = set(df_latih["order_id"].tolist())
    peta_kunjungan = dict(zip(df_latih["order_id"], df_latih["kunjungan_id"]))
    peta_masuk = dict(df_order.set_index("order_id")["masuk"])

    hilang = [o for o in oid if o not in peta_masuk]
    if hilang:
        raise ValueError(
            f"{len(hilang)} order latih tidak ada di df_order; contoh {hilang[:5]}"
        )

    b = beban_v2.BebanPointInTime(df_order)
    nilai = np.empty(len(df_latih), dtype=np.int64)
    for i, (o, k) in enumerate(zip(df_latih["order_id"], kid)):
        nilai[i] = b.jumlah_pesanan_aktif(int(peta_masuk[o]), k)

    sebaran = b.sebaran_beban(peta_kunjungan, sampel=5000, seed=42)
    ambang = beban_v2.pilih_ambang(sebaran, ambang_kuantil)

    keluar = df_latih.copy()
    keluar["beban_dapur"] = nilai
    return keluar, {
        "sebaran_min": int(sebaran.min()),
        "sebaran_p50": float(np.percentile(sebaran, 50)),
        "sebaran_p70": float(np.percentile(sebaran, 70)),
        "sebaran_p80": float(np.percentile(sebaran, 80)),
        "sebaran_p90": float(np.percentile(sebaran, 90)),
        "sebaran_maks": int(sebaran.max()),
        "kuantil_dipakai": ambang_kuantil,
        "ambang_dapur": ambang,
        "fraksi_di_atas_ambang_latih": float((nilai >= ambang).mean()),
        "fraksi_di_atas_ambang_sebaran": float((sebaran >= ambang).mean()),
    }


def latih_model(
    df_latih: pd.DataFrame,
    menu: dict[str, dict],
    param: dict | None = None,
) -> dict:
    """Latih model v2. SEMUA data berasal dari ``df_latih``.

    Args:
        df_latih: DataFrame dengan kolom ``items`` dan ``beban_dapur``
            (keluaran :func:`lengkapi_beban`).
        menu: peta menu.
        param: parameter; None berarti :data:`PARAM_BAKU`.

    Returns:
        dict model siap pakai, sudah divalidasi.

    Raises:
        ValueError: bila ``df_latih`` tidak punya ``beban_dapur``, kosong, atau
            validasi model gagal.
    """
    p = dict(PARAM_BAKU)
    if param:
        p.update(param)
    if df_latih is None or len(df_latih) == 0:
        raise ValueError("df_latih kosong")
    if "beban_dapur" not in df_latih.columns:
        raise ValueError(
            "df_latih tidak punya kolom beban_dapur; panggil lengkapi_beban dulu"
        )
    if "items" not in df_latih.columns:
        raise ValueError("df_latih tidak punya kolom items")

    keranjang = [set(x) for x in df_latih["items"]]

    # popularitas dari data latih saja
    freq: Counter = Counter()
    for isi in keranjang:
        freq.update(sorted(isi))
    n_basket = len(keranjang)
    if n_basket == 0:
        raise ValueError("tidak ada keranjang latih")
    popularitas = {m: c / n_basket for m, c in freq.items()}

    # aturan asosiasi dari data latih saja
    aturan_itemset = apriori.cari_aturan_itemset(
        [sorted(k) for k in keranjang],
        min_support=float(p["min_support"]),
        min_confidence=float(p["min_confidence"]),
        max_len=int(p["max_len"]),
    )
    if not aturan_itemset:
        raise ValueError(
            f"tidak ada aturan asosiasi yang lolos (min_support={p['min_support']}, "
            f"min_confidence={p['min_confidence']})"
        )

    # Indeks aturan: {frozenset(anteseden): [(konsekuen, confidence), ...]}.
    # Tanpa indeks, skor asosiasi harus memindai 23 ribu aturan untuk SETIAP
    # kombinasi item keranjang. Dengan keranjang 10 item dan maks_ante 3 itu
    # ~175 kombinasi kali 23 ribu aturan per saran, terlalu lambat untuk
    # endpoint (batas p99 100 ms) dan membuat ablasi 5 lipatan tidak selesai.
    indeks: dict[frozenset, list[tuple[str, float]]] = {}
    for a in aturan_itemset:
        kunci = frozenset(a["anteseden"])
        indeks.setdefault(kunci, []).append((a["konsekuen"], float(a["confidence"])))
    for kunci in indeks:
        indeks[kunci].sort(key=lambda kc: (-kc[1], kc[0]))

    # Daftar paket dihitung SEKALI di sini. kontekstual.daftar_paket() memindai
    # seluruh aturan setiap kali dipanggil, dan ia dipanggil per kandidat.
    daftar_paket = K.kontekstual.daftar_paket(aturan_itemset)

    model = {
        "menu": menu,
        "menu_id": sorted(menu),
        "popularitas": popularitas,
        "aturan": aturan_itemset,
        "indeks_aturan": indeks,
        "paket": daftar_paket,
        "n_paket": len(daftar_paket),
        "n_aturan": len(aturan_itemset),
        "maks_ante": int(p["max_len"]),
        "ambang_dapur": float(
            p.get("ambang_dapur_mutlak")
            or beban_v2.pilih_ambang(
                df_latih["beban_dapur"].to_numpy(dtype=np.int64),
                float(p["kuantil_ambang"]),
            )
        ),
        "bobot": {
            "popularitas": float(p["bobot_popularitas"]),
            "asosiasi": float(p["bobot_asosiasi"]),
            "kontekstual": float(p["bobot_kontekstual"]),
        },
        "komponen_kontekstual": tuple(p.get("komponen", K.KOMPONEN_BAKU)),
        "param": p,
        "n_basket_latih": n_basket,
    }
    model["validasi"] = validasi_model(model, df_latih)
    return model


def main() -> None:
    """Latih model v2 pada lipatan 1 protokol_v2 dan laporkan hasil validasi."""
    import data_v2

    menu = muat.muat_menu()
    df = data_v2.muat_unit()
    hari = sorted(df["tanggal"].unique().tolist())
    n_hold = int(round(len(hari) * 0.2))
    hari_dev = hari[:-n_hold]
    df_dev = df.loc[df["tanggal"].isin(hari_dev)].copy()

    # lipatan 1: latih 23 hari pertama, uji 15 hari sesudah embargo
    hari_latih = hari_dev[:23]
    df_latih = df_dev.loc[df_dev["tanggal"].isin(hari_latih)].copy()

    df_order_semua = beban_v2.muat_order_waktu()
    oid_latih = set(df_latih["order_id"].tolist())
    df_order_latih = df_order_semua.loc[df_order_semua["order_id"].isin(oid_latih)]

    print("=== latih_v2: lipatan 1 ===")
    print(f"hari latih: {len(hari_latih)} ({hari_latih[0]} .. {hari_latih[-1]})")
    print(f"order latih: {len(df_latih):,}")
    print(f"order untuk beban: {len(df_order_latih):,} (hanya periode latih)")

    df_b, lap = lengkapi_beban(df_latih, df_order_latih, 0.80)
    print("\n--- sebaran beban latih ---")
    for k, v in lap.items():
        print(f"  {k:36s} = {v}")

    print("\n--- ambang dari tiga kandidat kuantil ---")
    for q in KANDIDAT_KUANTIL:
        df_q, lap_q = lengkapi_beban(df_latih, df_order_latih, q)
        model_q = latih_model(df_q, menu)
        print(f"  P{int(q*100)}: ambang={lap_q['ambang_dapur']:.0f} "
              f"aturan={model_q['n_aturan']:,} "
              f"fraksi_latih_di_atas={lap_q['fraksi_di_atas_ambang_latih']*100:.1f}%")

    model = latih_model(df_b, menu)
    print("\n--- model terlatih (P80) ---")
    print(f"  aturan         : {model['n_aturan']:,}")
    print(f"  ambang_dapur   : {model['ambang_dapur']:.0f}")
    print(f"  komponen       : {model['komponen_kontekstual']}")
    print(f"  bobot          : {model['bobot']}")
    print(f"  validasi       : {model['validasi']['lulus']}")

    print("\n--- peluang tiap komponen bernilai > 0 di data latih ---")
    for c, p_ in peluang_komponen_aktif(model, df_b).items():
        print(f"  {c:14s}: {p_*100:.2f}%")


if __name__ == "__main__":
    main()
