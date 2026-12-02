"""Pemuat data terverifikasi untuk fondasi evaluasi rekomendasi menu Sumping.ai.

Semua fungsi membaca dari folder ``data/`` di samping berkas ini. Folder data
bersifat READ-ONLY: modul ini tidak pernah menulis apa pun ke sana.

Integritas berkas dijamin lewat ``verifikasi_sha256()`` yang membandingkan hash
SHA-256 keempat CSV dengan ``data/_SHA256.txt``.
"""

from __future__ import annotations

import hashlib
from pathlib import Path

import pandas as pd

AKAR = Path(__file__).resolve().parent
DIR_DATA = AKAR / "data"

# Hash acuan (dicetak ulang di sini supaya berkas hash itu sendiri tidak bisa
# diubah diam-diam tanpa ketahuan).
HASH_ACUAN = {
    "kunjungan.csv": "2fdcf89dadbca866dee90eaf52a093ac3803d7a838767a85242c41ac6c1fb629",
    "menu.csv": "115d5f48fcf2458028174a9d14d4ae8a2052edebe23b3d0ad90a637b6e06569a",
    "order_items.csv": "fac92e6fbaebfc8cad4b6c04573c586351cbe6cc0afc5094a70f7565a0821de7",
    "orders.csv": "76b218723b6a998d94d07444328998269a1834dc340de5553a04354e1f99b334",
}


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for blok in iter(lambda: fh.read(1 << 20), b""):
            h.update(blok)
    return h.hexdigest()


def verifikasi_sha256() -> None:
    """Verifikasi SHA-256 keempat CSV terhadap ``data/_SHA256.txt``.

    Membandingkan terhadap berkas hash DAN terhadap ``HASH_ACUAN`` di modul ini,
    sehingga mengubah ``_SHA256.txt`` saja tidak cukup untuk menipu pemeriksaan.

    Raises:
        FileNotFoundError: bila folder data atau salah satu CSV tidak ada.
        RuntimeError: bila ada hash yang tidak cocok.
    """
    if not DIR_DATA.is_dir():
        raise FileNotFoundError(f"Folder data tidak ditemukan: {DIR_DATA}")

    berkas_hash = DIR_DATA / "_SHA256.txt"
    if not berkas_hash.is_file():
        raise FileNotFoundError(f"Berkas hash tidak ditemukan: {berkas_hash}")

    harapan: dict[str, str] = {}
    for baris in berkas_hash.read_text(encoding="utf-8").splitlines():
        baris = baris.strip()
        if not baris:
            continue
        bagian = baris.split()
        if len(bagian) < 2:
            raise RuntimeError(f"Baris hash tidak valid: {baris!r}")
        nilai, nama = bagian[0].lower(), bagian[-1].lstrip("*")
        harapan[nama] = nilai

    masalah: list[str] = []
    for nama, nilai_acuan in HASH_ACUAN.items():
        if nama not in harapan:
            masalah.append(f"{nama}: tidak tercantum di _SHA256.txt")
            continue
        if harapan[nama] != nilai_acuan:
            masalah.append(
                f"{nama}: _SHA256.txt berisi {harapan[nama]} != acuan {nilai_acuan}"
            )
        jalur = DIR_DATA / nama
        if not jalur.is_file():
            masalah.append(f"{nama}: berkas tidak ada")
            continue
        nilai_nyata = _sha256(jalur)
        if nilai_nyata != nilai_acuan:
            masalah.append(f"{nama}: hash nyata {nilai_nyata} != acuan {nilai_acuan}")

    if masalah:
        raise RuntimeError("Verifikasi SHA-256 GAGAL:\n  " + "\n  ".join(masalah))


def muat_menu() -> dict[str, dict]:
    """Kembalikan menu sebagai ``{menu_id: {kolom: nilai}}``.

    53 baris, kunci ``id`` (mis. ``"M01"``, ``"D02"``).
    """
    df = pd.read_csv(DIR_DATA / "menu.csv", dtype=str, keep_default_na=False)
    if df["id"].duplicated().any():
        dup = df.loc[df["id"].duplicated(), "id"].tolist()
        raise RuntimeError(f"menu.csv punya id ganda: {dup[:5]}")
    return {baris["id"]: baris for baris in df.to_dict(orient="records")}


def _item_bersih() -> pd.DataFrame:
    """order_items tanpa item yang dibatalkan, kolom seperlunya."""
    df = pd.read_csv(
        DIR_DATA / "order_items.csv",
        usecols=["order_id", "menu_id", "dibatalkan"],
    )
    batal = df["dibatalkan"].astype(str).str.strip().str.lower().isin(
        ["true", "1", "yes"]
    )
    return df.loc[~batal, ["order_id", "menu_id"]]


def muat_keranjang_dengan_meta() -> tuple[list[set[str]], list[dict]]:
    """Keranjang bersih + metadata sejajar (indeks sama).

    Item yang ``dibatalkan=True`` dibuang. Level MENU: satu ``menu_id`` dihitung
    sekali per keranjang walau dipesan beberapa varian (P3=A).

    Returns:
        (keranjang, meta) dengan ``keranjang[i]`` = himpunan menu_id dan
        ``meta[i]`` = ``{"order_id", "kunjungan_id", "jenis_hari"}``.
        Urutan deterministik: menaik menurut ``order_id``.
    """
    item = _item_bersih()
    grup = (
        item.groupby("order_id")["menu_id"]
        .apply(lambda s: set(s.tolist()))
        .sort_index()
    )

    orders = pd.read_csv(DIR_DATA / "orders.csv", usecols=["order_id", "kunjungan_id"])
    peta_kunjungan = dict(zip(orders["order_id"], orders["kunjungan_id"]))

    kunjungan = pd.read_csv(
        DIR_DATA / "kunjungan.csv", usecols=["kunjungan_id", "jenis_hari"]
    )
    peta_hari = dict(zip(kunjungan["kunjungan_id"], kunjungan["jenis_hari"]))

    keranjang: list[set[str]] = []
    meta: list[dict] = []
    for order_id, isi in grup.items():
        kid = peta_kunjungan.get(order_id)
        keranjang.append(isi)
        meta.append(
            {
                "order_id": int(order_id),
                "kunjungan_id": int(kid) if kid is not None else None,
                "jenis_hari": peta_hari.get(kid),
            }
        )
    return keranjang, meta


def muat_keranjang() -> list[set[str]]:
    """Daftar keranjang bersih di level menu (14.659 keranjang).

    Item ``dibatalkan=True`` sudah dibuang; tiap ``menu_id`` muncul paling
    banyak sekali per keranjang. Urut menaik menurut ``order_id``.
    """
    keranjang, _ = muat_keranjang_dengan_meta()
    return keranjang


def muat_kunjungan() -> dict[int, dict]:
    """Kunjungan sebagai ``{kunjungan_id: {kolom: nilai}}`` (13.037 baris)."""
    df = pd.read_csv(DIR_DATA / "kunjungan.csv", keep_default_na=False)
    return {int(baris["kunjungan_id"]): baris for baris in df.to_dict(orient="records")}


def muat_orders() -> list[dict]:
    """Seluruh order sebagai list of dict (14.686 baris), urut naik order_id.

    Dipakai untuk analisis beban dapur (waktu_masuk_dapur .. waktu_disajikan).
    """
    df = pd.read_csv(DIR_DATA / "orders.csv", keep_default_na=False)
    df = df.sort_values("order_id", kind="mergesort")
    return df.to_dict(orient="records")


if __name__ == "__main__":
    verifikasi_sha256()
    menu = muat_menu()
    keranjang = muat_keranjang()
    print(f"hash OK | menu={len(menu)} | keranjang={len(keranjang)}")
    print(f"kunjungan={len(muat_kunjungan())} | orders={len(muat_orders())}")
