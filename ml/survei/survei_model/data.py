"""Memuat dataset latih/uji (dataset_uji_latih_v4.xlsx) dalam bentuk yang seragam."""
from __future__ import annotations

from pathlib import Path

import pandas as pd

KATEGORI = [
    "rasa_makanan", "waktu_tunggu", "pelayanan", "harga",
    "suasana_tempat", "fasilitas_kebersihan", "lokasi_akses", "lainnya",
]
SENTIMEN_3 = ["positif", "negatif", "campuran"]
SENTIMEN_2 = ["positif", "negatif"]
KOLOM_KAT = [f"kat_{k}" for k in KATEGORI]

DATASET = Path(__file__).resolve().parents[1] / "data" / "dataset_uji_latih_v4.xlsx"


def muat(bagian: str, path: Path = DATASET, hanya_asli: bool = False) -> pd.DataFrame:
    """bagian: 'latih' atau 'uji'. Kolom hasil: id, sumber, teks, label2, label3, kat_* (0/1)."""
    sheet = {"latih": "Data_Latih", "uji": "Data_Uji"}[bagian]
    d = pd.read_excel(path, sheet_name=sheet)
    if hanya_asli:
        d = d[d["sumber"] == "asli"]
    out = pd.DataFrame({
        "id": d["id"].astype(str),
        "sumber": d["sumber"],
        "teks": d["teks_ulasan"].astype(str).str.strip(),
        "label2": d["label"],
        "label3": d["label_3kelas"],
    })
    for k in KOLOM_KAT:
        out[k] = d[k].astype(int)
    assert set(out["label2"]) <= set(SENTIMEN_2) and set(out["label3"]) <= set(SENTIMEN_3)
    return out.reset_index(drop=True)
