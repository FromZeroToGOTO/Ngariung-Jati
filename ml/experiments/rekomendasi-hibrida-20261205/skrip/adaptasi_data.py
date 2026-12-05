"""Adaptor skema data final repo ke bentuk yang dibaca pipeline latih.

Repo menyimpan pesanan dalam bentuk berbeda dari yang diharapkan protokol_v2:

    repo                        pipeline
    visits.visit_id          -> kunjungan.kunjungan_id
    visits.visit_date        -> kunjungan.tanggal
    visits.day_type          -> kunjungan.jenis_hari
    visits.group_size        -> kunjungan.jumlah_orang
    orders.visit_id          -> orders.kunjungan_id
    order_items.kode_menu    -> order_items.menu_id

Seluruh id berbentuk teks (O000001, V000017), bukan bilangan. Pipeline asli
memaksa int() pada kolom itu dan gagal, jadi adaptor menulis id apa adanya
sebagai teks.

Catatan hari libur. visits.csv hanya membedakan weekday dan weekend, tanpa
kategori tanggal merah. Di rentang 2026-08-01 sampai 2026-11-28 ada dua libur
nasional menurut api/src/config/libur-nasional.js, yaitu 2026-08-17 dan
2026-08-25, bersama 148 kunjungan atau 1,2% dari total. Keduanya diperlakukan
sebagai hari_biasa mengikuti sumber data. Akibatnya kategori tanggal_merah
kosong dan tidak bisa dipakai sebagai fitur. Bila nanti data asli dari warung
membedakan hari libur, pemetaan di bawah harus ditambah satu cabang.
"""

from __future__ import annotations

import hashlib
import pathlib

import pandas as pd

#: Pemetaan day_type repo ke jenis_hari pipeline. Nilai lain ditolak.
PETA_HARI = {"weekday": "hari_biasa", "weekend": "akhir_pekan"}

#: Kunjungan yang tidak jadi datang tidak punya order, jadi dibuang supaya
#: tidak tampak sebagai yatim di pemeriksaan integritas.
STATUS_DIBUANG = ("no_show",)

KOLOM_KUNJUNGAN = ["kunjungan_id", "tanggal", "jenis_hari", "jumlah_orang"]
KOLOM_ORDERS = ["order_id", "kunjungan_id", "waktu_masuk_dapur", "waktu_siap"]
KOLOM_ITEM = ["order_id", "menu_id", "dibatalkan"]


def _sha256(jalur: pathlib.Path) -> str:
    h = hashlib.sha256()
    with open(jalur, "rb") as f:
        for potong in iter(lambda: f.read(1 << 20), b""):
            h.update(potong)
    return h.hexdigest()


def bangun(sumber: pathlib.Path, tujuan: pathlib.Path) -> dict:
    """Tulis empat CSV pipeline dari data mentah repo.

    Args:
        sumber: folder `ml/data/sintetis` pada repo.
        tujuan: folder tujuan, dibuat bila belum ada.

    Returns:
        Laporan hitungan per tahap.

    Raises:
        ValueError: bila ada day_type yang tidak dikenal, atau bila ada id
            yang kosong setelah pemetaan.
    """
    sumber = pathlib.Path(sumber)
    tujuan = pathlib.Path(tujuan)
    tujuan.mkdir(parents=True, exist_ok=True)

    vis = pd.read_csv(sumber / "visits.csv", dtype=str, keep_default_na=False)
    ords = pd.read_csv(sumber / "pesanan" / "orders.csv", dtype=str, keep_default_na=False)
    item = pd.read_csv(sumber / "pesanan" / "order_items.csv", dtype=str, keep_default_na=False)

    # --- kunjungan ---------------------------------------------------------
    asing = sorted(set(vis["day_type"]) - set(PETA_HARI))
    if asing:
        raise ValueError(
            f"day_type tidak dikenal di visits.csv: {asing}. "
            f"Pilihan yang sah hanya {sorted(PETA_HARI)}"
        )

    dibuang = vis["attendance_status"].isin(STATUS_DIBUANG)
    vis_bersih = vis.loc[~dibuang].copy()

    kunj = pd.DataFrame({
        "kunjungan_id": vis_bersih["visit_id"],
        "tanggal": vis_bersih["visit_date"],
        "jenis_hari": vis_bersih["day_type"].map(PETA_HARI),
        "jumlah_orang": pd.to_numeric(vis_bersih["group_size"], errors="raise").astype(int),
    })

    # --- orders ------------------------------------------------------------
    o = pd.DataFrame({
        "order_id": ords["order_id"],
        "kunjungan_id": ords["visit_id"],
        "waktu_masuk_dapur": ords["waktu_masuk_dapur"],
        "waktu_siap": ords["waktu_siap"],
    })

    # --- order_items -------------------------------------------------------
    it = pd.DataFrame({
        "order_id": item["order_id"],
        "menu_id": item["kode_menu"],
        "dibatalkan": item["dibatalkan"],
    })

    for nama, df, kolom in (("kunjungan", kunj, KOLOM_KUNJUNGAN),
                            ("orders", o, KOLOM_ORDERS),
                            ("order_items", it, KOLOM_ITEM)):
        kosong = df[kolom].eq("").sum()
        if int(kosong.sum()) > 0:
            raise ValueError(f"{nama} punya sel kosong: {dict(kosong[kosong > 0])}")

    kunj.to_csv(tujuan / "kunjungan.csv", index=False)
    o.to_csv(tujuan / "orders.csv", index=False)
    it.to_csv(tujuan / "order_items.csv", index=False)

    menu_sumber = sumber.parents[1] / "assistant" / "data" / "menu.csv"
    if not menu_sumber.is_file():
        raise FileNotFoundError(f"menu.csv tidak ada di {menu_sumber}")
    menu = pd.read_csv(menu_sumber, dtype=str, keep_default_na=False)
    menu.to_csv(tujuan / "menu.csv", index=False)

    berkas_hash = ["kunjungan.csv", "menu.csv", "order_items.csv", "orders.csv"]
    baris = [f"{_sha256(tujuan / n)}  {n}" for n in berkas_hash]
    (tujuan / "_SHA256.txt").write_bytes(("\n".join(baris) + "\n").encode("utf-8"))

    return {
        "kunjungan": int(len(kunj)),
        "kunjungan_dibuang": int(dibuang.sum()),
        "orders": int(len(o)),
        "order_items": int(len(it)),
        "menu": int(len(menu)),
        "menu_sumber": str(menu_sumber),
    }


if __name__ == "__main__":
    # Skrip ini ada di <eksperimen>/skrip/, data hasil adaptasi ditulis ke
    # <eksperimen>/data/ supaya modul/muat.py menemukannya.
    AKAR = pathlib.Path(__file__).resolve().parent.parent
    REPO = AKAR.parents[2]
    lap = bangun(REPO / "ml" / "data" / "sintetis", AKAR / "data")
    for k, v in lap.items():
        print(f"  {k:18s} {v}")
