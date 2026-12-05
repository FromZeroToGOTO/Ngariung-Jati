"""Gerbang integritas data hasil adaptasi.

Dijalankan sebelum latih dan sebelum manifest dibuat. Semua pemeriksaan
dikumpulkan dulu, lalu dilempar sekaligus, supaya satu kali jalan
memperlihatkan seluruh masalah dan bukan hanya yang pertama.
"""

from __future__ import annotations

import pathlib

import pandas as pd

#: Satu-satunya nilai jenis_hari yang diterima model.
JENIS_HARI_SAH = ("hari_biasa", "akhir_pekan")

#: Nilai kolom dibatalkan yang dianggap benar.
BATAL_BENAR = ("true", "1", "yes")


def _batal(seri: pd.Series) -> pd.Series:
    return seri.astype(str).str.strip().str.lower().isin(BATAL_BENAR)


def periksa_tipe_hari(kunj: pd.DataFrame) -> None:
    """Tolak jenis_hari di luar dua nilai yang dikenal model.

    Raises:
        ValueError: menyebut setiap nilai asing beserta jumlahnya.
    """
    hitung = kunj["jenis_hari"].value_counts().to_dict()
    asing = {k: int(v) for k, v in hitung.items() if k not in JENIS_HARI_SAH}
    if asing:
        raise ValueError(
            f"jenis_hari memuat nilai asing {asing}; "
            f"yang sah hanya {list(JENIS_HARI_SAH)}"
        )


def periksa(tujuan: pathlib.Path) -> dict:
    """Periksa integritas data hasil adaptasi.

    Args:
        tujuan: folder berisi kunjungan.csv, orders.csv, order_items.csv, menu.csv.

    Returns:
        Laporan hitungan bila semua pemeriksaan lulus.

    Raises:
        ValueError: menyebut SEMUA masalah, bukan yang pertama saja.
    """
    tujuan = pathlib.Path(tujuan)
    wajib = ["kunjungan.csv", "orders.csv", "order_items.csv", "menu.csv"]
    hilang = [n for n in wajib if not (tujuan / n).is_file()]
    if hilang:
        raise FileNotFoundError(f"berkas tidak ada di {tujuan}: {hilang}")

    kunj = pd.read_csv(tujuan / "kunjungan.csv", dtype=str, keep_default_na=False)
    o = pd.read_csv(tujuan / "orders.csv", dtype=str, keep_default_na=False)
    it = pd.read_csv(tujuan / "order_items.csv", dtype=str, keep_default_na=False)
    menu = pd.read_csv(tujuan / "menu.csv", dtype=str, keep_default_na=False)

    masalah: list[str] = []

    n = int((~o["kunjungan_id"].isin(kunj["kunjungan_id"])).sum())
    if n:
        masalah.append(f"{n} order menunjuk kunjungan yang tidak ada")

    n = int((~it["order_id"].isin(o["order_id"])).sum())
    if n:
        masalah.append(f"{n} item menunjuk order yang tidak ada")

    asing = sorted(set(it["menu_id"]) - set(menu["id"]))
    if asing:
        masalah.append(f"menu_id di luar menu.csv: {asing}")

    hitung = kunj["jenis_hari"].value_counts().to_dict()
    salah = {k: int(v) for k, v in hitung.items() if k not in JENIS_HARI_SAH}
    if salah:
        masalah.append(f"jenis_hari asing {salah}")

    bersih = it.loc[~_batal(it["dibatalkan"]), ["order_id", "menu_id"]]
    ada_item = set(bersih["order_id"])
    n = int((~o["order_id"].isin(ada_item)).sum())
    if n:
        contoh = sorted(set(o["order_id"]) - ada_item)[:5]
        masalah.append(f"{n} order jadi kosong setelah item batal dibuang, contoh {contoh}")

    ganda = kunj.groupby("kunjungan_id")["tanggal"].nunique()
    n = int((ganda > 1).sum())
    if n:
        masalah.append(f"{n} kunjungan_id muncul di lebih dari satu tanggal")

    if masalah:
        raise ValueError(
            "GERBANG DATA GAGAL:\n  " + "\n  ".join(masalah)
        )

    return {
        "kunjungan": int(len(kunj)),
        "orders": int(len(o)),
        "order_items": int(len(it)),
        "menu": int(len(menu)),
        "menu_terpakai": int(bersih["menu_id"].nunique()),
        "jenis_hari": {k: int(v) for k, v in hitung.items()},
        "tanggal_awal": str(kunj["tanggal"].min()),
        "tanggal_akhir": str(kunj["tanggal"].max()),
        "hari_unik": int(kunj["tanggal"].nunique()),
    }


if __name__ == "__main__":
    # Skrip ada di <eksperimen>/skrip/, sehingga akar eksperimen satu tingkat di atas.
    AKAR = pathlib.Path(__file__).resolve().parent.parent
    lap = periksa(AKAR / "data")
    for k, v in lap.items():
        print(f"  {k:16s} {v}")
    print("GERBANG DATA LULUS")
