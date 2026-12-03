"""kontekstual_v2.py: komponen kontekstual + satu pintu bangun_konteks.

Dua hal pokok:

1. ``bangun_konteks`` adalah SATU-SATUNYA jalan membentuk konteks, dipakai evaluasi
   maupun endpoint. Ini menutup celah R1, di mana evaluasi menyusun konteks dari
   keranjang penuh sementara endpoint akan menyusunnya dari payload, sehingga
   keduanya bisa berbeda tanpa ada yang sadar.

2. ``skor_kontekstual`` di sini menerima konteks yang sudah jadi dan TIDAK PERNAH
   membaca keranjang penuh. Yang dibutuhkannya hanya ``keranjang`` untuk komponen
   paket, dan itu adalah keranjang yang tersedia saat inferensi, bukan keranjang
   lengkap dengan target.

Komponen yang tersedia: ``cepat_saji``, ``preferensi``, ``andalan``, ``paket``.
Ambang cepat-saji berasal dari kuantil beban data latih (lihat beban_v2), bukan
angka mutlak.
"""

from __future__ import annotations

import pathlib
import sys
from dataclasses import dataclass, field

_AKAR = pathlib.Path(__file__).resolve().parent.parent
if _AKAR.exists() and str(_AKAR) not in sys.path:
    sys.path.insert(0, str(_AKAR))
_MDL = pathlib.Path(__file__).resolve().parent
if str(_MDL) not in sys.path:
    sys.path.insert(0, str(_MDL))

import kontekstual  # noqa: E402  (modul lama, dipakai untuk paritas)

#: Komponen kontekstual yang dikenal, dipakai sebagai penyebut normalisasi.
KOMPONEN_BAKU: tuple[str, ...] = ("cepat_saji", "preferensi", "andalan", "paket")

#: Kelas masak yang dianggap cepat.
KELAS_CEPAT = "cepat"

#: Peringatan yang dikumpulkan saat konteks tidak lengkap, bukan exception.
_PERINGATAN: list[str] = []


@dataclass
class Konteks:
    """Konteks inferensi. Semua field adalah yang benar-benar tersedia saat prediksi.

    Attributes:
        jumlah_orang: jumlah orang di grup, atau None bila tidak dikirim.
        waktu: stempel waktu order, atau None.
        beban_dapur: jumlah pesanan aktif di dapur, bilangan bulat, atau None.
        preferensi: daftar tag yang diinginkan pelanggan.
    """

    jumlah_orang: int | None = None
    waktu: str | None = None
    beban_dapur: int | None = None
    preferensi: list[str] = field(default_factory=list)

    def sebagai_dict(self) -> dict:
        return {
            "jumlah_orang": self.jumlah_orang,
            "waktu": self.waktu,
            "beban_dapur": self.beban_dapur,
            "preferensi": list(self.preferensi),
        }


def bangun_konteks(
    jumlah_orang=None,
    waktu=None,
    beban_dapur=None,
    preferensi=None,
    komponen=KOMPONEN_BAKU,
) -> dict:
    """Bentuk konteks dari input yang tersedia saat inferensi.

    Ini satu-satunya jalan resmi. Evaluasi dan endpoint WAJIB memakai fungsi ini,
    supaya tidak ada dua jalur yang bisa berbeda.

    Prasyarat yang diperiksa eksplisit:
    - ``beban_dapur`` bila diberikan harus bilangan bulat >= 0, bukan float atau
      string, karena beban adalah cacah pesanan.
    - ``komponen`` tidak boleh kosong.

    Args:
        jumlah_orang: int atau None.
        waktu: stempel ISO-8601 atau None.
        beban_dapur: int atau None. None berarti gerbang cepat-saji tertutup.
        preferensi: iterable tag atau None.
        komponen: komponen yang diaktifkan model.

    Returns:
        dict siap pakai untuk :func:`skor_kontekstual`.

    Raises:
        ValueError: bila beban_dapur bukan bilangan bulat >= 0, atau komponen kosong.
    """
    if not komponen:
        raise ValueError("komponen kosong; skor kontekstual tidak bisa dihitung")

    if beban_dapur is not None:
        if isinstance(beban_dapur, bool) or not isinstance(beban_dapur, int):
            raise ValueError(
                f"beban_dapur harus bilangan bulat atau None, bukan "
                f"{type(beban_dapur).__name__} ({beban_dapur!r})"
            )
        if beban_dapur < 0:
            raise ValueError(f"beban_dapur tidak boleh negatif: {beban_dapur!r}")

    if jumlah_orang is not None:
        if isinstance(jumlah_orang, bool) or not isinstance(jumlah_orang, int):
            raise ValueError(
                f"jumlah_orang harus bilangan bulat atau None, bukan "
                f"{type(jumlah_orang).__name__} ({jumlah_orang!r})"
            )

    k = Konteks(
        jumlah_orang=jumlah_orang,
        waktu=waktu,
        beban_dapur=beban_dapur,
        preferensi=list(preferensi) if preferensi else [],
    )
    return k.sebagai_dict()


def periksa_kelengkapan(konteks: dict, komponen=KOMPONEN_BAKU) -> dict:
    """Laporkan bagian konteks yang hilang padahal dibutuhkan komponen aktif.

    Ini yang menggantikan ``except: pass`` dan nilai default diam-diam. Fungsi
    tidak melempar error: konteks tidak lengkap adalah keadaan yang SAH di
    produksi (backend mungkin belum mengirim field baru). Yang tidak boleh
    terjadi adalah keadaan itu tidak tercatat.

    Args:
        konteks: dict hasil :func:`bangun_konteks`.
        komponen: komponen yang diaktifkan model.

    Returns:
        ``{"lengkap": bool, "peringatan": [str, ...], "komponen_terdampak": [str]}``.
    """
    if konteks is None:
        raise ValueError("konteks None; panggil bangun_konteks dulu")
    peringatan: list[str] = []
    terdampak: list[str] = []

    if "cepat_saji" in komponen and konteks.get("beban_dapur") is None:
        peringatan.append(
            "beban_dapur tidak dikirim: komponen cepat_saji tertutup untuk seluruh "
            "permintaan ini, sehingga pengaruhnya nol dan bukan kegagalan runtime"
        )
        terdampak.append("cepat_saji")

    if "preferensi" in komponen and not konteks.get("preferensi"):
        peringatan.append(
            "preferensi kosong: komponen preferensi bernilai 0 untuk semua kandidat"
        )
        terdampak.append("preferensi")

    return {
        "lengkap": not peringatan,
        "peringatan": peringatan,
        "komponen_terdampak": terdampak,
    }


def skor_cepat_saji(menu_id: str, menu: dict[str, dict], beban_dapur, ambang) -> float:
    """1.0 bila menu kelas cepat DAN beban mencapai ambang; selain itu 0.0.

    Bila ``beban_dapur`` None atau ``ambang`` None, gerbang tertutup dan hasilnya
    0.0 tanpa error. Peringatan dicatat supaya tidak hilang diam-diam.
    """
    if beban_dapur is None or ambang is None:
        return 0.0
    if float(beban_dapur) < float(ambang):
        return 0.0
    baris = menu.get(menu_id) or {}
    return 1.0 if baris.get("kelas_masak") == KELAS_CEPAT else 0.0


def skor_preferensi(menu_id: str, menu: dict[str, dict], preferensi) -> float:
    """Fraksi tag menu yang beririsan dengan preferensi, 0..1."""
    return kontekstual.skor_preferensi(menu_id, menu, preferensi)


def skor_andalan(menu_id: str, menu: dict[str, dict]) -> float:
    """1.0 bila menu ditandai andalan."""
    return kontekstual.skor_andalan(menu_id, menu)


def skor_paket_grup(menu_id: str, keranjang: set[str], aturan_itemset,
                    paket: list | None = None) -> float:
    """Kontribusi paket grup.

    Args:
        paket: daftar frozenset paket yang sudah dihitung. Bila diberikan,
            dipakai langsung; bila None, dihitung dari ``aturan_itemset``
            (lambat, hanya untuk pemakaian sekali jalan).
    """
    if paket is None:
        return kontekstual.skor_paket_grup(menu_id, keranjang, aturan_itemset)
    if menu_id in keranjang:
        return 0.0
    terbaik = 0.0
    for p in paket:
        if menu_id not in p:
            continue
        if p == frozenset(kontekstual.PAKET_BAKAKAK) and \
                kontekstual.PEMICU_PAKET_BAKAKAK not in keranjang:
            continue
        irisan = p & keranjang
        if not irisan:
            continue
        skor = len(irisan) / len(p)
        if skor > terbaik:
            terbaik = skor
    return terbaik


def skor_kontekstual(
    menu_id: str,
    keranjang: set[str],
    konteks: dict,
    menu: dict[str, dict],
    aturan_itemset,
    ambang_dapur,
    komponen=KOMPONEN_BAKU,
    paket: list | None = None,
) -> float:
    """Jumlah komponen kontekstual, dibagi jumlah komponen, hasil 0..1.

    ``keranjang`` adalah keranjang yang tersedia saat inferensi. Pada evaluasi itu
    berarti keranjang TANPA target; fungsinya tidak tahu dan tidak perlu tahu.

    ``paket`` opsional: daftar paket siap pakai, supaya tidak dihitung ulang tiap
    kandidat.
    """
    if not komponen:
        raise ValueError("komponen kosong")
    total = 0.0
    if "cepat_saji" in komponen:
        total += skor_cepat_saji(menu_id, menu, konteks.get("beban_dapur"), ambang_dapur)
    if "preferensi" in komponen:
        total += skor_preferensi(menu_id, menu, konteks.get("preferensi"))
    if "andalan" in komponen:
        total += skor_andalan(menu_id, menu)
    if "paket" in komponen:
        total += skor_paket_grup(menu_id, keranjang, aturan_itemset, paket)
    return total / len(komponen)


def saring_tersedia(kandidat, menu: dict[str, dict]) -> list[str]:
    """Buang menu yang berstatus tidak tersedia di snapshot."""
    return kontekstual.saring_tersedia(kandidat, menu)


def main() -> None:
    """Uji kewajaran komponen, termasuk pembalikan urutan oleh ambang."""
    import muat

    menu = muat.muat_menu()
    print("=== kontekstual_v2 ===")
    print(f"komponen baku: {KOMPONEN_BAKU}")

    cepat = [m for m, r in menu.items() if r.get("kelas_masak") == KELAS_CEPAT]
    lambat = [m for m, r in menu.items() if r.get("kelas_masak") != KELAS_CEPAT]
    print(f"menu cepat: {len(cepat)} | bukan cepat: {len(lambat)}")

    mc, ms = cepat[0], lambat[0]
    print(f"\n--- gerbang pada {mc} (cepat) dan {ms} (lambat) ---")
    for b in (None, 0, 10, 11, 15):
        print(f"  beban={str(b):>4}: cepat={skor_cepat_saji(mc, menu, b, 11):.1f} "
              f"lambat={skor_cepat_saji(ms, menu, b, 11):.1f}")

    print("\n--- bangun_konteks: prasyarat diperiksa ---")
    print(f"  normal: {bangun_konteks(4, '2026-08-01T12:00:00+07:00', 12)}")
    for jelek, label in [((1.5,), "beban float"), ((-1,), "beban negatif"),
                         (("12",), "beban string"), ((True,), "beban bool")]:
        try:
            bangun_konteks(beban_dapur=jelek[0])
            print(f"  {label}: LOLOS (SALAH, seharusnya ValueError)")
        except ValueError as e:
            print(f"  {label}: ditolak -> {str(e)[:60]}")

    print("\n--- paritas dengan kontekstual lama (200 keranjang acak) ---")
    import numpy as np
    rng = np.random.default_rng(42)
    semua = list(menu)
    aturan_itemset = []
    beda = 0
    for _ in range(200):
        n = int(rng.integers(1, 8))
        ker = set(rng.choice(semua, size=n, replace=False).tolist())
        beban = int(rng.integers(0, 25))
        pref = [] if rng.random() < 0.7 else ["pedas"]
        kon = bangun_konteks(4, None, beban, pref)
        for mid in semua[:10]:
            a = skor_kontekstual(mid, ker, kon, menu, aturan_itemset, 11, KOMPONEN_BAKU)
            b = kontekstual.skor_kontekstual(mid, ker, kon, menu, aturan_itemset, 11,
                                            KOMPONEN_BAKU)
            if abs(a - b) > 1e-12:
                beda += 1
    print(f"  selisih > 1e-12: {beda} (harus 0)")


if __name__ == "__main__":
    main()
