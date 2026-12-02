"""Penggabung tiga lapis: popularitas + aturan asosiasi + aturan kontekstual.

ALUR SATU PANGGILAN
-------------------
1. Untuk setiap menu yang belum ada di keranjang, kumpulkan bukti:
   * ``asosiasi`` -- jumlah ``kekuatan`` (cosine) semua aturan yang antesedennya
     termuat di keranjang. Anteseden sepanjang 1..3 diperiksa, karena aturan
     dari itemset tiga-serangkai memang dibuat untuk dipakai begitu.
   * ``popularitas`` -- frekuensi menu di data latih, dinormalkan ke 0..1
     terhadap menu terpopuler.
   * ``kontekstual`` -- gabungan komponen :mod:`kontekstual` (cepat-saji,
     preferensi, andalan, paket grup).
2. Skor asosiasi dinormalkan per panggilan (dibagi nilai maksimum kandidat,
   bukan konstanta global), supaya keranjang yang punya banyak aturan kuat
   tidak otomatis mengalahkan keranjang yang aturannya lemah semua -- yang
   dibandingkan adalah kandidat di dalam satu keranjang.
3. Gabungkan dengan bobot, urutkan, lalu ``aturan.saring()`` diterapkan.
4. Potong ke ``k``.

KENAPA SARING DILAKUKAN SEBELUM MEMOTONG
Aturan P1=A bisa membuang kandidat peringkat atas (mis. minuman saat keranjang
sudah berisi minuman). Kalau pemotongan ke ``k`` dilakukan lebih dulu, hasilnya
bisa kurang dari ``k`` padahal masih ada kandidat sah di bawahnya. Karena itu
saring seluruh daftar dulu, baru potong.

DUA JALUR SKOR KONTEKSTUAL
:func:`skor_kontekstual_cepat` adalah versi produksi yang memakai indeks paket
yang sudah dihitung saat latih. Ia WAJIB menghasilkan angka identik dengan
:func:`kontekstual.skor_kontekstual`; kesetaraannya diuji di ``uji_model.py``.
Dua jalur ini ada karena ``skor_kontekstual`` memanggil ulang
``kontekstual.daftar_paket()`` untuk setiap kandidat, dan itu terlalu mahal
untuk batas waktu endpoint.
"""

from __future__ import annotations

import itertools
import sys
from collections import defaultdict
from pathlib import Path

# Modul fondasi (aturan.py, metrik.py, ...) berada satu tingkat di atas folder
# model/, jadi akarnya harus ada di sys.path sebelum diimpor.
_DIR = Path(__file__).resolve().parent
_AKAR = _DIR.parent
# _DIR wajib ikut: aturan.py dan kontekstual.py ada di folder yang SAMA dengan
# berkas ini setelah paket diratakan ke app/rekomendasi/.
for _p in (str(_DIR), str(_AKAR)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import aturan as aturan_p1
import kontekstual

#: Batas saran seperti di backend.
MAKS_SARAN = 5

#: Bobot bawaan (dipakai bila ``model`` tidak menyebutkan bobot).
BOBOT_BAKU = {"popularitas": 0.2, "asosiasi": 0.4, "kontekstual": 0.2}

#: Komponen kontekstual yang dinormalkan, dipakai sebagai penyebut.
KOMPONEN_BAKU = kontekstual.KOMPONEN_BAKU


def _normalkan_bobot(bobot: dict) -> dict[str, float]:
    """Normalkan bobot agar totalnya 1; bobot kosong -> bobot bawaan."""
    if not bobot:
        bobot = dict(BOBOT_BAKU)
    total = sum(float(bobot.get(k, 0.0)) for k in ("popularitas", "asosiasi", "kontekstual"))
    if total <= 0:
        raise ValueError(f"total bobot harus > 0, bukan {total!r} (bobot={bobot!r})")
    return {
        k: float(bobot.get(k, 0.0)) / total
        for k in ("popularitas", "asosiasi", "kontekstual")
    }


def skor_kontekstual_cepat(
    menu_id: str,
    keranjang: set[str],
    konteks: dict,
    menu: dict[str, dict],
    paket_per_menu: dict[str, list],
    ambang_dapur,
    komponen=KOMPONEN_BAKU,
) -> float:
    """Versi indeks dari :func:`kontekstual.skor_kontekstual` (harus identik).

    Args:
        paket_per_menu: ``{menu_id: [(frozenset_paket, butuh_bakakak_bool)]}``
            hasil :func:`latih.indeks_paket`.
    """
    if not komponen:
        return 0.0
    total = 0.0
    if "cepat_saji" in komponen:
        total += kontekstual.skor_cepat_saji(
            menu_id, menu, konteks.get("beban_dapur"), ambang_dapur
        )
    if "preferensi" in komponen:
        total += kontekstual.skor_preferensi(menu_id, menu, konteks.get("preferensi"))
    if "andalan" in komponen:
        total += kontekstual.skor_andalan(menu_id, menu)
    if "paket" in komponen:
        terbaik = 0.0
        if menu_id not in keranjang:
            for paket, butuh_bakakak in paket_per_menu.get(menu_id, ()):
                if butuh_bakakak and kontekstual.PEMICU_PAKET_BAKAKAK not in keranjang:
                    continue
                irisan = paket & keranjang
                if not irisan:
                    continue
                skor = len(irisan) / len(paket)
                if skor > terbaik:
                    terbaik = skor
        total += terbaik
    return total / len(komponen)


def _skor_asosiasi(
    keranjang: set[str], indeks_aturan: dict, maks_ante: int
) -> dict[str, float]:
    """Jumlah kekuatan aturan untuk setiap kandidat yang belum ada di keranjang."""
    skor: dict[str, float] = defaultdict(float)
    if not indeks_aturan:
        return skor
    urut = sorted(keranjang)
    for panjang in range(1, min(maks_ante, len(urut)) + 1):
        for kombinasi in itertools.combinations(urut, panjang):
            for konsekuen, kekuatan in indeks_aturan.get(frozenset(kombinasi), ()):
                if konsekuen not in keranjang:
                    skor[konsekuen] += kekuatan
    return skor


def rekomendasi_hibrida(
    keranjang: set[str],
    konteks: dict,
    model: dict,
    k: int = MAKS_SARAN,
) -> list[str]:
    """Saran akhir model hibrida, sudah disaring aturan P1=A.

    Args:
        keranjang: himpunan ``menu_id`` yang sudah dipesan.
        konteks: ``{'jumlah_orang', 'preferensi', 'beban_dapur', 'waktu'}``.
            Boleh tidak lengkap; yang hilang dianggap ``None``/kosong.
        model: keluaran :func:`latih.latih_model`.
        k: jumlah saran maksimum.

    Returns:
        List ``menu_id`` berperingkat, panjang ``<= k``. Boleh kurang dari ``k``
        bila aturan P1=A menghabiskan kandidat -- itu hasil yang sah.

    Raises:
        ValueError: bila ``k < 1`` atau ``model`` tidak memuat ``menu``.
    """
    if k < 1:
        raise ValueError("k harus >= 1")
    menu = model["menu"]
    if not menu:
        raise ValueError("model['menu'] kosong")

    bobot = _normalkan_bobot(model.get("bobot") or BOBOT_BAKU)
    wp = bobot["popularitas"]
    wa = bobot["asosiasi"]
    wk = bobot["kontekstual"]
    komponen = model.get("komponen_kontekstual", KOMPONEN_BAKU)
    ambang = model.get("ambang_dapur")
    popul = model.get("popularitas") or {}
    paket_per_menu = model.get("paket_per_menu") or {}
    indeks_aturan = model.get("indeks_aturan") or {}
    maks_ante = int(model.get("maks_ante", 3))

    skor_asos = _skor_asosiasi(keranjang, indeks_aturan, maks_ante) if wa > 0 else {}
    if skor_asos:
        puncak = max(skor_asos.values())
        if puncak > 0:
            skor_asos = {c: v / puncak for c, v in skor_asos.items()}

    gabungan: dict[str, float] = {}
    for menu_id in model["menu_id"]:
        if menu_id in keranjang:
            continue
        total = 0.0
        if wp > 0:
            total += wp * float(popul.get(menu_id, 0.0))
        if wa > 0:
            total += wa * float(skor_asos.get(menu_id, 0.0))
        if wk > 0:
            total += wk * skor_kontekstual_cepat(
                menu_id, keranjang, konteks, menu, paket_per_menu, ambang, komponen
            )
        gabungan[menu_id] = total

    urut = sorted(gabungan.items(), key=lambda kv: (-kv[1], kv[0]))
    kandidat = [c for c, _ in urut]
    kandidat = kontekstual.saring_tersedia(kandidat, menu)
    lolos = aturan_p1.saring(kandidat, keranjang, menu)
    return lolos[:k]


def teks_alasan(menu_id: str, keranjang: set[str], konteks: dict, model: dict) -> str:
    """Alasan singkat untuk satu saran (dipakai kontrak API ``alasan``).

    Urutan prioritas: aturan asosiasi terkuat, lalu paket grup, lalu cepat-saji,
    lalu andalan, lalu popularitas. Tidak dipakai dalam evaluasi.
    """
    menu = model["menu"]
    nama = (menu.get(menu_id) or {}).get("nama", menu_id)

    terbaik = None
    urut = sorted(keranjang)
    for panjang in range(1, min(int(model.get("maks_ante", 3)), len(urut)) + 1):
        for kombinasi in itertools.combinations(urut, panjang):
            for konsekuen, kekuatan in (model.get("indeks_aturan") or {}).get(
                frozenset(kombinasi), ()
            ):
                if konsekuen != menu_id:
                    continue
                if terbaik is None or kekuatan > terbaik[0]:
                    terbaik = (kekuatan, kombinasi)
    if terbaik is not None:
        asal = ", ".join((menu.get(m) or {}).get("nama", m) for m in terbaik[1])
        return f"Sering dipesan bersama {asal}"

    paket_skor = kontekstual.skor_paket_grup(menu_id, keranjang, model.get("aturan") or [])
    if paket_skor > 0:
        return "Melengkapi paket yang sudah dipesan"

    if kontekstual.skor_cepat_saji(
        menu_id, menu, konteks.get("beban_dapur"), model.get("ambang_dapur")
    ) > 0:
        return "Cepat disiapkan saat dapur sibuk"
    if kontekstual.skor_andalan(menu_id, menu) > 0:
        return "Menu andalan warung"
    return f"{nama} sering dipesan pelanggan"


if __name__ == "__main__":
    import sys
    from pathlib import Path

    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
    import muat  # noqa: E402

    menu = muat.muat_menu()
    pop = {m: 1.0 for m in menu}
    model = {
        "menu": menu,
        "menu_id": tuple(sorted(menu)),
        "popularitas": pop,
        "aturan": [],
        "indeks_aturan": {},
        "paket_per_menu": {},
        "paket": [],
        "ambang_dapur": 10,
        "bobot": BOBOT_BAKU,
        "komponen_kontekstual": KOMPONEN_BAKU,
        "maks_ante": 3,
    }
    contoh = {"M01", "M03"}
    konteks = {"jumlah_orang": 3, "preferensi": [], "beban_dapur": 12, "waktu": None}
    hasil = rekomendasi_hibrida(contoh, konteks, model, k=5)
    print("keranjang:", contoh)
    print("saran    :", hasil)
    for h in hasil:
        print("   ", h, menu[h]["nama"], "|", teks_alasan(h, contoh, konteks, model))
    # P1=A: keranjang sudah punya minuman -> tidak boleh ada minuman
    contoh2 = {"M01", "D02"}
    hasil2 = rekomendasi_hibrida(contoh2, konteks, model, k=5)
    print("keranjang:", contoh2, "-> saran", hasil2,
          "| ada minuman?", any(menu[m]["kategori"] == "minuman" for m in hasil2))
    # keranjang tanpa makanan -> semua saran harus makanan
    contoh3 = {"D02", "D04"}
    hasil3 = rekomendasi_hibrida(contoh3, konteks, model, k=5)
    print("keranjang:", contoh3, "-> saran", hasil3,
          "| semua makanan?", all(menu[m]["kategori"] == "makanan" for m in hasil3))
