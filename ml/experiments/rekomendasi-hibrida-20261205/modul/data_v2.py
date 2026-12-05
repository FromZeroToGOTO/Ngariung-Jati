"""data_v2.py: satu DataFrame per order, siap dipakai protokol v2.

Menggabungkan tiga berkas beku di `data/` eksperimen lewat `muat.py`
(tidak menyalin logika pemuatan sendiri, supaya definisi "keranjang bersih" tetap
satu sumber).

Keluaran `muat_unit()` punya kolom:
    order_id, kunjungan_id, tanggal, tipe_hari, jumlah_orang, jam, items

`items` adalah frozenset menu_id level MENU (varian digabung, item dibatalkan
dibuang), konsisten dengan `muat.muat_keranjang_dengan_meta` (P3=A).
"""

from __future__ import annotations

import pathlib
import sys

import pandas as pd

_AKAR = pathlib.Path(__file__).resolve().parent.parent
if str(_AKAR) not in sys.path:
    sys.path.insert(0, str(_AKAR))

import muat  # noqa: E402

DIR_DATA = _AKAR / "data"

KOLOM = ["order_id", "kunjungan_id", "tanggal", "tipe_hari",
         "jumlah_orang", "jam", "items"]


def muat_unit() -> pd.DataFrame:
    """DataFrame per order dengan kolom :data:`KOLOM`.

    Raises:
        ValueError: bila ada order tanpa kunjungan_id, tanpa tanggal, tanpa
            jumlah_orang, atau keranjangnya kosong.
    """
    item = muat._item_bersih()

    grup = item.groupby("order_id")["menu_id"].apply(lambda s: frozenset(s.tolist()))

    orders = pd.read_csv(
        DIR_DATA / "orders.csv",
        usecols=["order_id", "kunjungan_id", "waktu_masuk_dapur"],
        keep_default_na=False,
    )
    orders["order_id"] = orders["order_id"].astype(str)
    orders["kunjungan_id"] = orders["kunjungan_id"].astype(str).str.strip()

    kunj = pd.read_csv(
        DIR_DATA / "kunjungan.csv",
        usecols=["kunjungan_id", "tanggal", "jenis_hari", "jumlah_orang"],
        keep_default_na=False,
    )
    kunj["kunjungan_id"] = kunj["kunjungan_id"].astype(str)
    kunj["jumlah_orang"] = pd.to_numeric(kunj["jumlah_orang"], errors="coerce")

    df = orders.merge(kunj, on="kunjungan_id", how="left", validate="many_to_one")
    df = df.loc[df["order_id"].isin(grup.index)].copy()
    df["items"] = df["order_id"].map(grup)

    jam_dtk = pd.to_datetime(df["waktu_masuk_dapur"], errors="coerce", utc=True)
    df["jam"] = jam_dtk.dt.tz_convert("Asia/Jakarta").dt.hour

    df = df.rename(columns={"jenis_hari": "tipe_hari"})
    df = df[KOLOM].sort_values("order_id").reset_index(drop=True)

    # --- assert prasyarat: kegagalan harus berisik ---------------------------
    for kol in ("kunjungan_id", "tanggal", "jumlah_orang"):
        kosong = df[kol].isna()
        if kosong.any():
            contoh = df.loc[kosong, "order_id"].head(10).tolist()
            raise ValueError(
                f"{int(kosong.sum())} order tanpa {kol}; contoh order_id: {contoh}"
            )
    if df["items"].isna().any():
        raise ValueError(f"{int(df['items'].isna().sum())} order tanpa items")
    if (df["items"].map(len) == 0).any():
        raise ValueError("ada order dengan keranjang kosong setelah pembatalan")
    if df["jam"].isna().any():
        raise ValueError(f"{int(df['jam'].isna().sum())} order tanpa jam valid")
    if df["order_id"].duplicated().any():
        raise ValueError("order_id duplikat")

    return df


def profil(df: pd.DataFrame) -> dict:
    """Ringkasan bentuk data untuk laporan."""
    return {
        "jumlah_order": int(len(df)),
        "jumlah_kunjungan": int(df["kunjungan_id"].nunique()),
        "jumlah_tanggal": int(df["tanggal"].nunique()),
        "tanggal_awal": str(df["tanggal"].min()),
        "tanggal_akhir": str(df["tanggal"].max()),
        "tipe_hari": df["tipe_hari"].value_counts().to_dict(),
        "ukuran_min": int(df["items"].map(len).min()),
        "ukuran_median": float(df["items"].map(len).median()),
        "ukuran_maks": int(df["items"].map(len).max()),
        "order_ukuran_1": int((df["items"].map(len) == 1).sum()),
    }


def main() -> None:
    df = muat_unit()
    print("=== data_v2: muat_unit() ===")
    print(f"kolom: {list(df.columns)}")
    print(f"dtype:\n{df.dtypes}")
    print(f"\nkepala:\n{df.head(3).to_string()}")
    p = profil(df)
    print("\n=== profil ===")
    for k, v in p.items():
        print(f"  {k:20s} = {v}")

    print("\n=== kekekalan yang diuji ===")
    print(f"  order_id unik          : {df['order_id'].is_unique}")
    print(f"  tipe_hari tanpa null   : {df['tipe_hari'].notna().all()}")
    print(f"  items bertipe frozenset: {all(isinstance(x, frozenset) for x in df['items'])}")
    print(f"  jumlah order cocok muat: {len(df)} vs {len(muat.muat_keranjang_dengan_meta()[0])}")

    # silang: apakah items identik dengan muat_keranjang_dengan_meta?
    ker, meta = muat.muat_keranjang_dengan_meta()
    peta = {m["order_id"]: k for k, m in zip(ker, meta)}
    beda = [oid for oid, it in zip(df["order_id"], df["items"])
            if peta.get(oid) != set(it)]
    print(f"  items beda dari muat.py: {len(beda)} (harus 0)")


if __name__ == "__main__":
    main()
