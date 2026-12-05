"""beban_v2.py: beban dapur point-in-time, menggantikan beban.py untuk model v2.

Perbedaan pokok dengan `beban.py` lama:

1. Ukuran beban hanya SATU: ``jumlah_pesanan_aktif``, bilangan bulat. Tidak ada
   ``sisa_menit`` (keputusan pemilik proyek, R3).
2. Order dari kunjungan yang SAMA dengan order yang diprediksi DIKELUARKAN.
   Alasannya bukan statistik: satu kunjungan adalah satu pelanggan yang memesan
   beberapa kali, dan pesanannya sendiri tidak boleh menjadi beban bagi dirinya.
   Lebih-lebih, order itu belum ada di dapur saat rekomendasi dibuat.
3. Hanya order yang ``waktu_masuk_dapur < t`` dan ``waktu_siap > t`` yang dihitung.
   Order pada waktu yang sama persis tidak dihitung (tegas: "sebelum t").
4. Tidak ada deret yang dibangun dari seluruh periode lalu diambil per menit.
   Fungsi di sini menghitung langsung dari daftar order yang diberikan, sehingga
   periode yang dipakai bisa dikunci ke data latih saja tanpa risiko kebocoran
   lewat tabel agregat.
"""

from __future__ import annotations

import pathlib
import sys
from typing import Sequence

_AKAR = pathlib.Path(__file__).resolve().parent.parent
if str(_AKAR) not in sys.path:
    sys.path.insert(0, str(_AKAR))

import numpy as np
import pandas as pd

DIR_DATA = _AKAR / "data"

#: Kolom wajib. Bila salah satu tidak ada, pemuatan gagal berisik.
KOLOM_WAJIB = ("order_id", "kunjungan_id", "waktu_masuk_dapur", "waktu_siap")

#: Zona waktu yang dipakai menafsirkan stempel ISO-8601.
ZONA = "Asia/Jakarta"


def muat_order_waktu() -> pd.DataFrame:
    """Muat order dengan kolom waktu dan kunjungan, plus ``masuk`` dan ``siap`` menit.

    Returns:
        DataFrame kolom ``order_id``, ``kunjungan_id``, ``masuk``, ``siap``
        (keduanya menit epoch, bilangan bulat).

    Raises:
        FileNotFoundError: bila `orders.csv` tidak ada.
        KeyError: bila kolom wajib tidak lengkap.
        ValueError: bila ada waktu kosong atau tidak bisa diurai.
    """
    f = DIR_DATA / "orders.csv"
    if not f.exists():
        raise FileNotFoundError(f"berkas tidak ada: {f}")
    df = pd.read_csv(f, keep_default_na=False)
    hilang = [k for k in KOLOM_WAJIB if k not in df.columns]
    if hilang:
        raise KeyError(f"kolom wajib tidak ada di orders.csv: {hilang}")

    for kol in ("waktu_masuk_dapur", "waktu_siap"):
        if (df[kol].astype(str).str.strip() == "").any():
            raise ValueError(f"{kol} punya nilai kosong; beban point-in-time butuh lengkap")

    masuk = pd.to_datetime(df["waktu_masuk_dapur"], errors="coerce", utc=True)
    siap = pd.to_datetime(df["waktu_siap"], errors="coerce", utc=True)
    if masuk.isna().any() or siap.isna().any():
        raise ValueError("ada stempel waktu yang tidak bisa diurai")

    # menit epoch lewat Timedelta, BUKAN pembagian integer mentah.
    # pandas 3 memakai resolusi mikrodetik (datetime64[us]) sedangkan pandas 2
    # memakai nanodetik; membagi astype("int64") dengan konstanta apa pun akan
    # salah pada salah satu versi. Terukur: pembagi nanodetik menghasilkan beban
    # selalu 0 karena semua stempel jatuh di menit yang sama.
    df["masuk"] = _menit_epoch(masuk)
    df["siap"] = _menit_epoch(siap)
    df["order_id"] = df["order_id"].astype(str)
    df["kunjungan_id"] = df["kunjungan_id"].astype(str)

    if (df["siap"] < df["masuk"]).any():
        n = int((df["siap"] < df["masuk"]).sum())
        raise ValueError(f"{n} order punya waktu_siap lebih awal dari waktu_masuk_dapur")

    return df[["order_id", "kunjungan_id", "masuk", "siap"]].sort_values("order_id").reset_index(drop=True)


class BebanPointInTime:
    """Penghitung beban dapur point-in-time dari sekumpulan order.

    Args:
        df_order: keluaran :func:`muat_order_waktu`, ATAU DataFrame dengan kolom
            ``order_id``, ``kunjungan_id``, ``masuk``, ``siap``. Yang diberikan
            di sini adalah SATU-SATUNYA sumber hitungan; tidak ada data lain yang
            dibaca, sehingga mengunci periode latih cukup dengan memberi subset.

    Raises:
        ValueError: bila dataframe kosong atau kolomnya tidak lengkap.
    """

    def __init__(self, df_order: pd.DataFrame) -> None:
        if df_order is None or len(df_order) == 0:
            raise ValueError("df_order kosong; beban tidak bisa dihitung")
        perlu = ("order_id", "kunjungan_id", "masuk", "siap")
        hilang = [k for k in perlu if k not in df_order.columns]
        if hilang:
            raise ValueError(f"kolom tidak lengkap: {hilang}")

        self._masuk = df_order["masuk"].to_numpy(dtype=np.int64)
        self._siap = df_order["siap"].to_numpy(dtype=np.int64)
        self._kunjungan = df_order["kunjungan_id"].to_numpy(dtype=object)
        self._order_id = df_order["order_id"].to_numpy(dtype=object)
        self.n_order = len(df_order)

    def jumlah_pesanan_aktif(self, waktu, kunjungan_id=None) -> int:
        """Banyak pesanan aktif pada ``waktu``, bukan dari kunjungan ``kunjungan_id``.

        Pesanan dihitung aktif bila ``masuk < waktu`` DAN ``siap > waktu``.
        Batas keduanya tegas, jadi order pada menit yang sama dengan ``waktu``
        tidak ikut dihitung.

        Args:
            waktu: menit epoch (int) atau stempel ISO-8601.
            kunjungan_id: bila diberikan, order dari kunjungan ini dikeluarkan.
                Ini yang mencegah pesanan pelanggan menjadi beban bagi dirinya.

        Returns:
            int >= 0.

        Raises:
            ValueError: bila ``waktu`` tidak bisa ditafsirkan.
        """
        t = _ke_menit(waktu)
        aktif = (self._masuk < t) & (self._siap > t)
        if kunjungan_id is not None:
            aktif &= self._kunjungan != kunjungan_id
        return int(aktif.sum())

    def titik_waktu(self) -> np.ndarray:
        """Semua titik waktu yang punya perubahan beban, terurut menaik.

        Dipakai memilih ambang dari kuantil tanpa menghitung tiap menit.
        """
        return np.unique(np.concatenate([self._masuk, self._siap]))

    def sebaran_beban(self, kunjungan_id_order: dict[int, int] | None = None,
                      sampel: int = 20000, seed: int = 42) -> np.ndarray:
        """Sebaran beban pada waktu masuk order, untuk memilih kuantil.

        Args:
            kunjungan_id_order: ``{order_id: kunjungan_id}`` supaya tiap titik
                dihitung dengan aturan "keluarkan kunjungan sendiri". Bila None,
                beban dihitung tanpa pengeluaran (lebih kasar).
            sampel: jumlah titik maksimum yang diambil.
            seed: seed RNG.

        Returns:
            array int berisi beban pada titik-titik sampel.
        """
        titik = np.unique(self._masuk)
        if len(titik) > sampel:
            rng = np.random.default_rng(seed)
            pilih = np.sort(rng.choice(len(titik), size=sampel, replace=False))
            titik = titik[pilih]
        hasil = np.empty(len(titik), dtype=np.int64)
        for i, t in enumerate(titik):
            kid = None
            if kunjungan_id_order is not None:
                cocok = self._order_id[self._masuk == t]
                if len(cocok):
                    kid = kunjungan_id_order.get(cocok[0])
            hasil[i] = self.jumlah_pesanan_aktif(int(t), kid)
        return hasil


#: Titik nol perhitungan menit epoch.
_EPOCH = pd.Timestamp("1970-01-01", tz="UTC")


def _menit_epoch(seri) -> np.ndarray:
    """Ubah Series datetime ber-zona menjadi menit epoch (int64), bebas resolusi."""
    return ((pd.DatetimeIndex(seri) - _EPOCH) // pd.Timedelta("1min")).to_numpy(dtype=np.int64)


def _ke_menit(waktu) -> int:
    """Ubah menit epoch atau stempel ISO-8601 menjadi menit epoch."""
    if isinstance(waktu, (int, np.integer)):
        return int(waktu)
    if isinstance(waktu, str):
        dt = pd.to_datetime(waktu, errors="coerce", utc=True)
        if pd.isna(dt):
            raise ValueError(f"waktu tidak bisa diurai: {waktu!r}")
        return int((dt - _EPOCH) // pd.Timedelta("1min"))
    if isinstance(waktu, pd.Timestamp):
        dt = waktu.tz_localize("UTC") if waktu.tzinfo is None else waktu.tz_convert("UTC")
        return int((dt - _EPOCH) // pd.Timedelta("1min"))
    raise ValueError(f"tipe waktu tidak dikenal: {type(waktu).__name__}")


def pilih_ambang(sebaran: np.ndarray, kuantil: float) -> float:
    """Ambang dari kuantil sebaran beban, dibulatkan ke bilangan bulat.

    Args:
        sebaran: array beban (bilangan bulat).
        kuantil: 0..1, misalnya 0,70.

    Returns:
        float ambang, minimal 1,0 supaya gerbangnya tidak selalu terbuka.

    Raises:
        ValueError: bila sebaran kosong atau kuantil di luar (0,1).
    """
    if sebaran is None or len(sebaran) == 0:
        raise ValueError("sebaran kosong")
    if not 0.0 < kuantil < 1.0:
        raise ValueError(f"kuantil harus di antara 0 dan 1, bukan {kuantil!r}")
    nilai = float(np.percentile(sebaran, 100 * kuantil))
    # +0,5 lalu dibulatkan: beban adalah bilangan bulat, jadi ambang harus
    # bilangan bulat supaya perbandingan "beban >= ambang" konsisten.
    return max(1.0, float(np.floor(nilai + 0.5)))


def main() -> None:
    df = muat_order_waktu()
    print("=== beban_v2: beban point-in-time ===")
    print(f"order dimuat: {len(df):,}")
    print(f"rentang masuk: {df['masuk'].min()} .. {df['masuk'].max()} menit epoch")

    b = BebanPointInTime(df)
    kid_peta = dict(zip(df["order_id"], df["kunjungan_id"]))

    print("\n--- contoh titik waktu ---")
    for oid in df["order_id"].head(6):
        r = df[df["order_id"] == oid].iloc[0]
        j = b.jumlah_pesanan_aktif(int(r["masuk"]), r["kunjungan_id"])
        j_tanpa = b.jumlah_pesanan_aktif(int(r["masuk"]), None)
        beda = j_tanpa - j
        print(f"  order {oid:>5} kunjungan {r['kunjungan_id']:>5}: "
              f"beban={j:>3} (tanpa keluarkan kunjungan: {j_tanpa:>3}, selisih {beda})")

    print("\n--- sebaran beban ---")
    s = b.sebaran_beban(kid_peta, sampel=5000, seed=42)
    print(f"  n={len(s):,} min={s.min()} p50={np.percentile(s,50):.0f} "
          f"p70={np.percentile(s,70):.0f} p80={np.percentile(s,80):.0f} "
          f"p90={np.percentile(s,90):.0f} maks={s.max()}")
    for q in (0.70, 0.80, 0.90):
        print(f"  ambang P{int(q*100)} = {pilih_ambang(s, q):.0f}")
    for a in (pilih_ambang(s, 0.70), pilih_ambang(s, 0.80), pilih_ambang(s, 0.90)):
        frac = float((s >= a).mean())
        print(f"  ambang {a:.0f}: {frac*100:.2f}% titik di atasnya")

    print("\n--- uji point-in-time (harus sama) ---")
    # 1. buang order setelah t -> beban(t) tidak boleh berubah
    titik = int(df["masuk"].median())
    j0 = b.jumlah_pesanan_aktif(titik, None)
    df_potong = df[df["masuk"] <= titik]
    j1 = BebanPointInTime(df_potong).jumlah_pesanan_aktif(titik, None)
    print(f"  buang order setelah t: {j0} vs {j1} -> {'SAMA' if j0 == j1 else 'BEDA (SALAH)'}")
    # 2. buang order sendiri -> hanya berubah bila order itu aktif pada t
    oid_uji = int(df.iloc[len(df) // 2]["order_id"])
    kid_uji = df[df["order_id"] == oid_uji]["kunjungan_id"].iloc[0]
    t_uji = int(df[df["order_id"] == oid_uji]["masuk"].iloc[0])
    a = b.jumlah_pesanan_aktif(t_uji, kid_uji)
    df_tanpa = df[~df["kunjungan_id"].eq(kid_uji)]
    c = BebanPointInTime(df_tanpa).jumlah_pesanan_aktif(t_uji, None)
    print(f"  buang kunjungan sendiri: {a} vs {c} -> {'SAMA' if a == c else 'BEDA (SALAH)'}")


if __name__ == "__main__":
    main()
