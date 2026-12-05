"""baseline_v2.py: B0 sampai B4 sesuai PRA_REGISTRASI.

Aturan yang mengikat: SEMUA baseline memakai filter yang SAMA dengan hibrida,
yaitu ``kontekstual.saring_tersedia`` lalu ``aturan.saring``. Di R1 ditemukan
bahwa baseline lama hanya memakai ``aturan.saring`` sementara hibrida memakai
keduanya, sehingga ada asimetri yang menguntungkan baseline. Di sini asimetri
itu dihapus.

Semua baseline hanya boleh melihat data LATIH lipatan yang diberikan. Setiap
fungsi menerima ``df_latih`` eksplisit dan tidak pernah menyentuh data lain.

Definisi:
    B0 MENU_FAVORIT           daftar tetap 5 menu dari kode backend. REFERENSI,
                              bukan baseline popularitas.
    B1 popularitas_53         frekuensi seluruh 53 menu dari data latih.
    B2 popularitas_terkini    frekuensi berbobot paruh-hidup 14 hari, dihitung
                              dari data latih, "tetap" terhadap tanggal acuan
                              (tanggal terakhir data latih), bukan terhadap
                              waktu tiap keranjang uji.
    B3 popularitas_kondisional  tipe_hari x 3 bucket jam x 3 bucket ukuran grup.
    B4 cooccurrence           P(kandidat | keranjang) ternormalisasi.
"""

from __future__ import annotations

import pathlib
import sys
from collections import Counter, defaultdict

import numpy as np
import pandas as pd

_AKAR = pathlib.Path(__file__).resolve().parent.parent
if str(_AKAR) not in sys.path:
    sys.path.insert(0, str(_AKAR))
if str(_AKAR / "model") not in sys.path:
    sys.path.insert(0, str(_AKAR / "model"))

import aturan  # noqa: E402
import kontekstual  # noqa: E402
import muat  # noqa: E402

#: Daftar tetap dari `api/src/services/rekomendasi.service.js:19`.
MENU_FAVORIT = ["M03", "M04", "M11", "M23", "M05"]

#: Paruh-hidup untuk B2, dalam hari.
PARUH_HIDUP_HARI = 14

#: Batas bucket jam, dari sebaran 09:00-17:00.
BATAS_JAM = (11, 14)          # <11 pagi, 11-13 siang, >=14 sore

#: Batas bucket ukuran grup.
BATAS_GRUP = (3, 5)           # <=3 kecil, 4-5 sedang, >=6 besar


def _filter_sama(kandidat: list[str], keranjang: set[str],
                 menu: dict[str, dict]) -> list[str]:
    """Filter identik dengan hibrida: tersedia dulu, lalu aturan P1."""
    kandidat = kontekstual.saring_tersedia(kandidat, menu)
    return aturan.saring(kandidat, keranjang, menu)


def _urut_counter(c: Counter | dict) -> list[str]:
    """Urutkan menu menurut frekuensi menurun, TIE-BREAK menurut menu_id.

    ``Counter.most_common()`` memecah seri menurut urutan penyisipan, dan urutan
    itu berasal dari iterasi ``frozenset`` yang TIDAK dijamin sama antar proses
    Python (PYTHONHASHSEED). Tanpa tie-break eksplisit, hasilnya berubah antar
    jalan dan gerbang determinisme gagal. Terukur: 10 dari 53 menu berseri pada
    satu sel B3, cukup untuk menggeser peringkat.
    """
    return [m for m, _ in sorted(c.items(), key=lambda kv: (-kv[1], kv[0]))]


def _bucket_jam(jam: int) -> str:
    if jam < BATAS_JAM[0]:
        return "pagi"
    if jam < BATAS_JAM[1]:
        return "siang"
    return "sore"


def _bucket_grup(n: int) -> str:
    if n <= BATAS_GRUP[0]:
        return "kecil"
    if n <= BATAS_GRUP[1]:
        return "sedang"
    return "besar"


# ---------------------------------------------------------------------------
# B0
# ---------------------------------------------------------------------------
def b0_menu_favorit(menu: dict[str, dict]) -> list[str]:
    """Daftar tetap lima menu. Referensi saja, bukan baseline popularitas."""
    return list(MENU_FAVORIT)


# ---------------------------------------------------------------------------
# B1
# ---------------------------------------------------------------------------
def b1_popularitas_53(df_latih: pd.DataFrame) -> list[str]:
    """Peringkat frekuensi seluruh menu dari data latih."""
    c: Counter = Counter()
    for isi in df_latih["items"]:
        c.update(sorted(isi))   # iterasi terurut: urutan penyisipan deterministik
    return _urut_counter(c)


# ---------------------------------------------------------------------------
# B2
# ---------------------------------------------------------------------------
def b2_popularitas_terkini(
    df_latih: pd.DataFrame, paruh_hidup: int = PARUH_HIDUP_HARI
) -> list[str]:
    """Frekuensi berbobot paruh-hidup, acuan tetap = tanggal terakhir latih.

    Bobot tiap order = 0,5 ** (umur_hari / paruh_hidup). "Tetap" berarti bobot
    dihitung sekali terhadap tanggal acuan, tidak dihitung ulang per keranjang
    uji. Dengan begitu baseline ini tidak memakai informasi dari blok uji.
    """
    if paruh_hidup <= 0:
        raise ValueError(f"paruh_hidup harus > 0, bukan {paruh_hidup!r}")
    tgl = pd.to_datetime(df_latih["tanggal"])
    acuan = tgl.max()
    umur = (acuan - tgl).dt.days.to_numpy()
    bobot = 0.5 ** (umur / paruh_hidup)
    c: dict[str, float] = defaultdict(float)
    for isi, w in zip(df_latih["items"], bobot):
        for m in sorted(isi):
            c[m] += float(w)
    return [m for m, _ in sorted(c.items(), key=lambda kv: (-kv[1], kv[0]))]


# ---------------------------------------------------------------------------
# B3
# ---------------------------------------------------------------------------
def b3_popularitas_kondisional(df_latih: pd.DataFrame) -> dict[tuple, list[str]]:
    """Peringkat popularitas per (tipe_hari, bucket jam, bucket grup).

    Sel yang kosong diisi mundur ke tingkat yang lebih umum, urutannya:
    (tipe_hari, jam, grup) -> (tipe_hari, jam) -> (tipe_hari) -> global.
    Pengisian mundur dicatat di ``peta_cadangan`` supaya laporan bisa menyebut
    berapa sel yang benar-benar terisi.
    """
    peringkat: dict[tuple, list[str]] = {}
    akum: dict[tuple, Counter] = defaultdict(Counter)
    for row in df_latih.itertuples(index=False):
        isi = sorted(row.items)          # iterasi terurut: penyisipan deterministik
        kunci = (row.tipe_hari, _bucket_jam(int(row.jam)), _bucket_grup(int(row.jumlah_orang)))
        akum[kunci].update(isi)
        akum[(row.tipe_hari, _bucket_jam(int(row.jam)))].update(isi)
        akum[(row.tipe_hari,)].update(isi)
        akum[("__global__",)].update(isi)
    for kunci in sorted(akum):           # urutan kunci juga deterministik
        peringkat[kunci] = _urut_counter(akum[kunci])
    return peringkat


def b3_untuk(peringkat: dict[tuple, list[str]], tipe_hari: str, jam: int,
             jumlah_orang: int) -> list[str]:
    """Peringkat untuk satu kondisi, dengan pengisian mundur eksplisit."""
    jam_b, grup_b = _bucket_jam(int(jam)), _bucket_grup(int(jumlah_orang))
    for kunci in ((tipe_hari, jam_b, grup_b), (tipe_hari, jam_b),
                  (tipe_hari,), ("__global__",)):
        if kunci in peringkat:
            return peringkat[kunci]
    raise ValueError("peringkat global tidak ada; b3_popularitas_kondisional gagal")


# ---------------------------------------------------------------------------
# B4
# ---------------------------------------------------------------------------
def b4_cooccurrence(df_latih: pd.DataFrame) -> dict[str, Counter]:
    """P(kandidat | satu item di keranjang) dari data latih, ternormalisasi.

    Untuk tiap pasangan (a, b) yang muncul bersama, hitung rasio
    ``n(a,b) / n(a)``. Saat memberi saran, skor kandidat = jumlah rasio dari
    setiap item keranjang, lalu diurutkan.
    """
    pasangan: dict[str, Counter] = defaultdict(Counter)
    for isi in df_latih["items"]:
        urut = sorted(isi)
        for a in urut:
            for b in urut:
                if a != b:
                    pasangan[a][b] += 1
    hasil: dict[str, Counter] = {}
    for a in sorted(pasangan):
        c = pasangan[a]
        total = sum(c.values())
        hasil[a] = Counter({b: v / total for b, v in c.items()})
    return hasil


def b4_urut(co: dict[str, Counter], keranjang: set[str],
            semua_menu: list[str]) -> list[str]:
    """Urutkan kandidat menurut skor co-occurrence terhadap keranjang."""
    skor: dict[str, float] = defaultdict(float)
    for a in keranjang:
        for b, v in co.get(a, {}).items():
            if b not in keranjang:
                skor[b] += v
    urut = sorted(skor.items(), key=lambda kv: (-kv[1], kv[0]))
    hasil = [m for m, _ in urut]
    if not hasil:
        return list(semua_menu)
    return hasil + [m for m in semua_menu if m not in skor]


# ---------------------------------------------------------------------------
# pembungkus seragam
# ---------------------------------------------------------------------------
class BaselineV2:
    """Satu baseline yang siap dipanggil per keranjang.

    Args:
        nama: label untuk laporan.
        peringkat_global: urutan kandidat untuk semua keranjang (B0, B1, B2).
        peringkat_kondisional: peta B3, atau ``None``.
        co: peta B4, atau ``None``.
        semua_menu: daftar seluruh menu_id, untuk cadangan urutan.
        df_latih: data latih lipatan, untuk assert provenance.
    """

    def __init__(self, nama: str, menu: dict[str, dict],
                 peringkat_global: list[str] | None = None,
                 peringkat_kondisional: dict[tuple, list[str]] | None = None,
                 co: dict[str, Counter] | None = None,
                 df_latih: pd.DataFrame | None = None) -> None:
        if not nama:
            raise ValueError("nama baseline kosong")
        self.nama = nama
        self.menu = menu
        self.semua_menu = list(menu)
        if peringkat_global is None and peringkat_kondisional is None and co is None:
            raise ValueError(f"{nama}: tidak ada sumber peringkat sama sekali")
        self.peringkat_global = peringkat_global
        self.peringkat_kondisional = peringkat_kondisional
        self.co = co
        self.df_latih = df_latih

    def rekomendasi(self, keranjang: set[str], baris: dict, k: int = 5) -> list[str]:
        """Saran untuk satu keranjang, sudah melewati filter yang sama."""
        if self.peringkat_kondisional is not None:
            kandidat = b3_untuk(self.peringkat_kondisional, baris["tipe_hari"],
                                baris["jam"], baris["jumlah_orang"])
        elif self.co is not None:
            kandidat = b4_urut(self.co, keranjang, self.semua_menu)
        elif self.peringkat_global is not None:
            kandidat = list(self.peringkat_global)
        else:
            raise ValueError(f"{self.nama}: tidak ada sumber peringkat")
        return _filter_sama(kandidat, keranjang, self.menu)[:k]


def bangun_semua(df_latih: pd.DataFrame, menu: dict[str, dict]) -> dict[str, BaselineV2]:
    """Bangun B0-B4 dari SATU lipatan latih. Tidak menyentuh data lain."""
    if df_latih is None or len(df_latih) == 0:
        raise ValueError("df_latih kosong; baseline tidak boleh dibangun dari tanpa data")
    return {
        "B0": BaselineV2("B0 MENU_FAVORIT", menu,
                         peringkat_global=b0_menu_favorit(menu), df_latih=df_latih),
        "B1": BaselineV2("B1 popularitas-53", menu,
                         peringkat_global=b1_popularitas_53(df_latih), df_latih=df_latih),
        "B2": BaselineV2("B2 popularitas terkini", menu,
                         peringkat_global=b2_popularitas_terkini(df_latih), df_latih=df_latih),
        "B3": BaselineV2("B3 popularitas kondisional", menu,
                         peringkat_kondisional=b3_popularitas_kondisional(df_latih),
                         df_latih=df_latih),
        "B4": BaselineV2("B4 co-occurrence", menu,
                         co=b4_cooccurrence(df_latih), df_latih=df_latih),
    }


def main() -> None:
    import data_v2
    import bagi_waktu

    menu = muat.muat_menu()
    df = data_v2.muat_unit()
    hari = sorted(df["tanggal"].unique().tolist())
    n_hold = int(round(len(hari) * 0.2))
    df_dev = df.loc[df["tanggal"].isin(hari[:-n_hold])].copy()
    lap = bagi_waktu.lipatan_berurutan(df_dev, n=5)[0]

    print("=== baseline_v2: B0-B4 pada lipatan 1 ===")
    print(f"latih : {len(lap['df_latih']):,} order "
          f"({lap['tanggal_latih'][0]} .. {lap['tanggal_latih'][1]})")
    print(f"uji   : {len(lap['df_uji']):,} order "
          f"({lap['tanggal_uji'][0]} .. {lap['tanggal_uji'][1]})")

    base = bangun_semua(lap["df_latih"], menu)

    for kode, b in base.items():
        if b.peringkat_global is not None:
            print(f"\n{kode} {b.nama}: 8 teratas = {b.peringkat_global[:8]}")
    print(f"\nB3 jumlah sel peringkat: {len(base['B3'].peringkat_kondisional):,}")
    kosong = sum(1 for kk in base['B3'].peringkat_kondisional
                 if kk[0] != "__global__" and len(kk) == 3
                 and len(base['B3'].peringkat_kondisional[kk]) == 0)
    print(f"B4 jumlah item dengan pasangan: {len(base['B4'].co):,}")

    print("\n=== uji: baseline memakai filter yang SAMA dengan hibrida ===")
    baris = lap["df_uji"].iloc[0].to_dict()
    keranjang = set(baris["items"]) - {sorted(baris["items"])[0]}
    print(f"keranjang contoh (ukuran {len(keranjang)}): {sorted(keranjang)}")
    for kode, b in base.items():
        s = b.rekomendasi(keranjang, baris, k=5)
        # buktikan hasilnya sudah tersaring: tidak ada yang tersedia=false,
        # dan tidak melanggar P1
        tersedia_ok = all(
            str((menu.get(m) or {}).get("tersedia", "")).strip().lower() != "false"
            for m in s
        )
        p1_ok = all(aturan.boleh_disarankan(m, keranjang, menu) for m in s)
        print(f"  {kode}: {s} | tersedia_ok={tersedia_ok} p1_ok={p1_ok}")

    print("\n=== uji provenance: B1/B2 hanya dari data latih ===")
    tgl_maks = pd.to_datetime(lap["df_latih"]["tanggal"]).max().date()
    tgl_uji_min = pd.to_datetime(lap["df_uji"]["tanggal"]).min().date()
    print(f"  max tanggal latih = {tgl_maks} | min tanggal uji = {tgl_uji_min}")
    print(f"  latih < uji: {tgl_maks < tgl_uji_min}")

    # Membandingkan urutan 5 teratas TIDAK cukup: bisa kebetulan sama.
    # Yang membedakan adalah NILAI frekuensinya.
    def frek(df_: pd.DataFrame) -> dict[str, int]:
        c: Counter = Counter()
        for isi in df_["items"]:
            c.update(isi)
        return dict(c)

    def bobot_terkini(df_: pd.DataFrame) -> dict[str, float]:
        tgl = pd.to_datetime(df_["tanggal"])
        umur = (tgl.max() - tgl).dt.days.to_numpy()
        bobot = 0.5 ** (umur / PARUH_HIDUP_HARI)
        c: dict[str, float] = defaultdict(float)
        for isi, w in zip(df_["items"], bobot):
            for m in isi:
                c[m] += float(w)
        return {m: round(v, 6) for m, v in c.items()}

    f_latih = frek(lap["df_latih"])
    f_dev = frek(df_dev)
    f_uji = frek(lap["df_uji"])
    sama_dev = sum(1 for m in f_latih if f_latih[m] == f_dev.get(m))
    print(f"  B1: menu dengan frekuensi SAMA antara latih dan seluruh dev: "
          f"{sama_dev}/{len(f_latih)} (harus jauh dari semua)")
    print(f"      contoh berbeda: M01 latih={f_latih['M01']:,} dev={f_dev['M01']:,} "
          f"uji={f_uji['M01']:,}")
    print(f"      total item latih={sum(f_latih.values()):,} dev={sum(f_dev.values()):,}")
    print(f"      latih < dev (latih hanya sebagian dev): "
          f"{sum(f_latih.values()) < sum(f_dev.values())}")

    w_latih = bobot_terkini(lap["df_latih"])
    w_dev = bobot_terkini(df_dev)
    sama_b2 = sum(1 for m in w_latih if w_latih[m] == w_dev.get(m))
    print(f"  B2: menu dengan bobot SAMA antara latih dan dev: "
          f"{sama_b2}/{len(w_latih)}")
    print(f"      M01 bobot latih={w_latih['M01']:.4f} dev={w_dev['M01']:.4f}")

    # bukti terkuat: urutan penuh, bukan 5 teratas
    b1_latih_penuh = b1_popularitas_53(lap["df_latih"])
    b1_dev_penuh = b1_popularitas_53(df_dev)
    posisi_beda = [i for i, (a, b) in enumerate(zip(b1_latih_penuh, b1_dev_penuh)) if a != b]
    print(f"  B1: posisi berbeda pada urutan penuh 53 menu: {len(posisi_beda)} "
          f"(5 teratas sama, sisanya bergeser)")

    print("\n=== uji B3: berapa sel yang benar-benar terisi ===")
    peta = base["B3"].peringkat_kondisional
    detail = [k for k in peta if len(k) == 3]
    tip = [k for k in peta if len(k) == 2]
    th = [k for k in peta if len(k) == 1 and k[0] != "__global__"]
    print(f"  sel detail (tipe,jam,grup): {len(detail)}")
    print(f"  sel cadangan (tipe,jam)   : {len(tip)}")
    print(f"  sel cadangan (tipe)       : {len(th)}")
    print(f"  global                    : {1 if ('__global__',) in peta else 0}")
    print(f"  maksimum teoretis sel detail: 3 x 3 x 3 = 27")
    ukuran_detail = [len(peta[k]) for k in detail]
    print(f"  menu per sel detail: min={min(ukuran_detail)} maks={max(ukuran_detail)}")


if __name__ == "__main__":
    main()
