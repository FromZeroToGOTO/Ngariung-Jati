"""hibrida_v2.py: pencampuran skor versi 2.

Perbedaan pokok dengan `hibrida.py` lama:
1. Konteks diterima sebagai dict yang dibentuk oleh `kontekstual_v2.bangun_konteks`,
   bukan disusun di dalam fungsi ini.
2. Tidak ada pembacaan keranjang penuh. Yang dipakai hanya `keranjang` (tersedia
   saat inferensi) dan `konteks`.
3. Skor kontekstual memakai `kontekstual_v2.skor_kontekstual` yang menerima
   `aturan_itemset` langsung, bukan indeks paket pra-hitung yang harus disusun
   terpisah. Ini menghilangkan jalur skor ganda yang di R1 terbukti bisa menyimpang.

Fungsi skor di sini dipakai BERSAMA oleh evaluasi dan endpoint (uji paritas di
`tests/test_kontekstual_v2.py`).
"""

from __future__ import annotations

import itertools
import pathlib
import sys
from collections import defaultdict

_MDL = pathlib.Path(__file__).resolve().parent
_AKAR = _MDL.parent
for _p in (str(_MDL), str(_AKAR)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

import aturan as aturan_p1  # noqa: E402
import kontekstual_v2 as K  # noqa: E402

#: Batas saran seperti di backend.
MAKS_SARAN = 5

#: Bobot bawaan bila model tidak menyebutkan.
BOBOT_BAKU = {"popularitas": 0.2, "asosiasi": 0.6, "kontekstual": 0.2}


def normalkan_bobot(bobot: dict | None) -> dict[str, float]:
    """Normalkan bobot agar totalnya 1.

    Raises:
        ValueError: bila total bobot <= 0.
    """
    if not bobot:
        bobot = dict(BOBOT_BAKU)
    total = sum(float(bobot.get(k, 0.0)) for k in ("popularitas", "asosiasi", "kontekstual"))
    if total <= 0:
        raise ValueError(f"total bobot harus > 0, bukan {total!r} (bobot={bobot!r})")
    return {k: float(bobot.get(k, 0.0)) / total
            for k in ("popularitas", "asosiasi", "kontekstual")}


def skor_asosiasi(
    keranjang: set[str],
    aturan_itemset=None,
    maks_ante: int = 3,
    indeks: dict | None = None,
) -> dict[str, float]:
    """Kekuatan asosiasi terkumpul per kandidat dari himpunan bagian keranjang.

    Memakai ``indeks`` bila diberikan (``{frozenset(anteseden): [(konsekuen,
    confidence)]}``) karena pencarian langsung itu O(kombinasi) bukan
    O(kombinasi x jumlah aturan). Tanpa indeks, fungsi menyusunnya sekali dari
    ``aturan_itemset`` supaya tetap benar walau lambat.

    Args:
        keranjang: menu yang sudah dipesan.
        aturan_itemset: list aturan; dipakai bila ``indeks`` None.
        maks_ante: panjang anteseden maksimum yang dicari.
        indeks: indeks aturan siap pakai.

    Returns:
        ``{konsekuen: total confidence}`` mentah, belum dinormalkan.
    """
    skor: dict[str, float] = defaultdict(float)
    if indeks is None:
        if not aturan_itemset:
            return skor
        indeks = {}
        for a in aturan_itemset:
            indeks.setdefault(frozenset(a["anteseden"]), []).append(
                (a["konsekuen"], float(a["confidence"])))
    if not indeks:
        return skor
    urut = sorted(keranjang)
    for panjang in range(1, min(maks_ante, len(urut)) + 1):
        for kombinasi in itertools.combinations(urut, panjang):
            for konsekuen, conf in indeks.get(frozenset(kombinasi), ()):
                if konsekuen not in keranjang:
                    skor[konsekuen] += conf
    return skor


def skor_penuh(
    keranjang: set[str],
    konteks: dict,
    model: dict,
    kandidat: list[str] | None = None,
) -> dict[str, float]:
    """Skor gabungan untuk semua kandidat, 0..1.

    Args:
        keranjang: menu yang sudah dipesan (tersedia saat inferensi).
        konteks: keluaran :func:`kontekstual_v2.bangun_konteks`.
        model: dict model berisi ``menu``, ``popularitas``, ``aturan``,
            ``ambang_dapur``, ``bobot``, ``komponen_kontekstual``.
        kandidat: batasi kandidat; None berarti semua menu model.

    Returns:
        ``{menu_id: skor}`` tanpa menu yang sudah ada di keranjang.

    Raises:
        ValueError: bila model tidak punya ``menu`` atau bobotnya tidak sah.
    """
    menu = model.get("menu")
    if not menu:
        raise ValueError("model['menu'] kosong")
    bobot = normalkan_bobot(model.get("bobot"))
    wp, wa, wk = bobot["popularitas"], bobot["asosiasi"], bobot["kontekstual"]
    komponen = model.get("komponen_kontekstual", K.KOMPONEN_BAKU)
    ambang = model.get("ambang_dapur")
    popul = model.get("popularitas") or {}
    aturan_itemset = model.get("aturan") or []
    maks_ante = int(model.get("maks_ante", 3))

    indeks = model.get("indeks_aturan")
    asos = (skor_asosiasi(keranjang, aturan_itemset, maks_ante, indeks)
            if wa > 0 else {})

    # Paket dihitung SEKALI per model, bukan per kandidat. Tanpa cache ini,
    # kontekstual.daftar_paket() memindai seluruh aturan untuk tiap kandidat
    # (53 kandidat x 23 ribu aturan x 1.682 kasus), dan ablasi 5 lipatan tidak
    # selesai dalam hitungan menit.
    paket = model.get("paket")
    if asos:
        puncak = max(asos.values())
        if puncak > 0:
            asos = {c: v / puncak for c, v in asos.items()}

    # Kandidat: yang diminta, atau yang dideklarasikan model, atau seluruh menu.
    # Memakai seluruh `menu` padahal model hanya mendeklarasikan sebagian membuat
    # kandidat di luar model ikut mendapat skor 0 dan menang lewat urutan abjad.
    # Terukur: itu yang membuat uji isolasi cepat_saji salah pilih kandidat.
    if kandidat is not None:
        daftar = list(kandidat)
    elif model.get("menu_id"):
        daftar = list(model["menu_id"])
    else:
        daftar = list(menu)
    hasil: dict[str, float] = {}
    for mid in daftar:
        if mid in keranjang:
            continue
        total = 0.0
        if wp > 0:
            total += wp * float(popul.get(mid, 0.0))
        if wa > 0:
            total += wa * float(asos.get(mid, 0.0))
        if wk > 0:
            total += wk * K.skor_kontekstual(
                mid, keranjang, konteks, menu, aturan_itemset, ambang, komponen,
                paket=paket,
            )
        hasil[mid] = total
    return hasil


def rekomendasi(
    keranjang: set[str],
    konteks: dict,
    model: dict,
    k: int = MAKS_SARAN,
    saring_tersedia: bool = True,
) -> list[str]:
    """Saran akhir, sudah melewati penyaring tersedia dan aturan P1.

    Args:
        keranjang: menu yang sudah dipesan.
        konteks: keluaran :func:`kontekstual_v2.bangun_konteks`.
        model: dict model.
        k: jumlah saran maksimum.
        saring_tersedia: bila False, lewati penyaring status tersedia (dipakai
            endpoint yang punya daftar menu sendiri).

    Returns:
        List menu_id berperingkat, panjang <= k. Boleh kurang bila aturan P1
        menghabiskan kandidat.

    Raises:
        ValueError: bila k < 1.
    """
    if k < 1:
        raise ValueError(f"k harus >= 1, bukan {k!r}")
    menu = model["menu"]
    skor = skor_penuh(keranjang, konteks, model)
    urut = sorted(skor.items(), key=lambda kv: (-kv[1], kv[0]))
    kandidat = [c for c, _ in urut]
    if saring_tersedia:
        kandidat = K.saring_tersedia(kandidat, menu)
    lolos = aturan_p1.saring(kandidat, keranjang, menu)
    return lolos[:k]


def main() -> None:
    """Uji kewajaran: skor 0..1, tanpa menu di keranjang, urutan deterministik."""
    import kontekstual_v2 as K2
    import muat

    menu = muat.muat_menu()
    model = {
        "menu": menu,
        "popularitas": {m: 1.0 - i / len(menu) for i, m in enumerate(sorted(menu))},
        "aturan": [{"anteseden": ["M01"], "konsekuen": "M03", "confidence": 0.8,
                    "support": 0.1, "lift": 2.0}],
        "ambang_dapur": 11,
        "bobot": {"popularitas": 0.2, "asosiasi": 0.4, "kontekstual": 0.2},
        "komponen_kontekstual": K.KOMPONEN_BAKU,
        "maks_ante": 3,
    }
    print("=== hibrida_v2 ===")
    ker = {"M01", "D02"}
    for b in (None, 0, 10, 11, 20):
        kon = K2.bangun_konteks(4, None, b, [])
        s = rekomendasi(ker, kon, model, k=5)
        print(f"  beban={str(b):>4}: {s}")

    print("\n--- skor rentang 0..1 ---")
    kon = K2.bangun_konteks(4, None, 20, [])
    sk = skor_penuh(ker, kon, model)
    print(f"  min={min(sk.values()):.6f} maks={max(sk.values()):.6f} n={len(sk)}")
    print(f"  ada menu di keranjang? {set(sk) & ker}")

    print("\n--- determinisme: dua kali sama ---")
    a = rekomendasi(ker, kon, model, k=5)
    b2 = rekomendasi(ker, kon, model, k=5)
    print(f"  {a} == {b2}: {a == b2}")

    print("\n--- bobot tidak sah ditolak ---")
    for bobot in ({"popularitas": 0, "asosiasi": 0, "kontekstual": 0}, {}):
        try:
            normalkan_bobot(bobot)
            print(f"  {bobot}: LOLOS (bawaan dipakai untuk dict kosong, lanjut)")
        except ValueError as e:
            print(f"  {bobot}: ditolak -> {str(e)[:60]}")


if __name__ == "__main__":
    main()
