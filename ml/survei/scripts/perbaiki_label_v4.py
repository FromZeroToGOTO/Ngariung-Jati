"""Membuat dataset_uji_latih_v4.xlsx dari v3: perbaikan label sesuai kesepakatan 27 Nov 2026.

Aturan yang disepakati:
  1. Campuran = ada kekecewaan nyata DAN pujian nyata. Deskripsi rasa tanpa nada kecewa bukan keluhan.
  2. "Jauh-jauh dari X" / "perjalanan jauh" hanya ungkapan asal pengunjung, bukan lokasi_akses.
Perubahan hanya pada baris yang disebut di bawah; semuanya dicatat di sheet Log_Perubahan.
"""
from pathlib import Path

import openpyxl

D = Path(__file__).resolve().parents[1] / "data"
wb = openpyxl.load_workbook(D / "dataset_uji_latih_v3.xlsx")

# (sheet, id, kolom, nilai_baru, alasan)
UBAH = [
    ("Data_Uji", "c1_1040", "label_3kelas", "positif",
     "Aturan campuran: 'rasa dominan manis' hanya deskripsi, tidak ada kekecewaan; sisanya pujian."),
    ("Data_Uji", "c1_0072", "label_3kelas", "negatif",
     "Aturan campuran: 'tempatnya lumayan lah' bukan pujian nyata; keluhan (asin, tidak dipisah smoking, nunggu) dominan."),
    ("Data_Uji", "c1_0483", "kat_lokasi_akses", 0, "'jauh² dari bandung' = ungkapan asal pengunjung, bukan akses."),
    ("Data_Uji", "c2_0032", "kat_lokasi_akses", 0, "'perjalanan cukup jauh dari bandung' = cerita perjalanan, bukan akses."),
    ("Data_Uji", "c1_0295", "kat_lokasi_akses", 0,
     "'Jauh2 dr kotaku' = ungkapan asal pengunjung; 'lokasi oke mandangin sawah' sudah tercakup suasana_tempat."),
    ("Data_Latih", "c2_0157", "kat_lokasi_akses", 0, "'menempuh perjalanan jauh' = cerita perjalanan, bukan akses."),
]
# Dua label yang sempat diragukan ternyata benar dan TIDAK diubah: c1_0315 dan c2_0264 memang menyebut menu habis
# ("makanan yg dipesan banyak yg sudah habis", "saat disediakan habis") -> lainnya sesuai Kamus_Kategori.

log = wb["Log_Perubahan"]
for sheet, id_, kol, baru, alasan in UBAH:
    ws = wb[sheet]
    kolom = {c.value: c.column for c in ws[1]}
    baris = next(r for r in range(2, ws.max_row + 1) if ws.cell(r, kolom["id"]).value == id_)
    lama = ws.cell(baris, kolom[kol]).value
    ws.cell(baris, kolom[kol]).value = baru
    if kol == "label_3kelas":  # kolom 'campuran' mengikuti label_3kelas
        ws.cell(baris, kolom["campuran"]).value = baru == "campuran"
    log.append([id_, "asli", ws.cell(baris, kolom["label"]).value, ws.cell(baris, kolom["rating"]).value,
                ws.cell(baris, kolom["teks_ulasan"]).value, f"Label diubah ({kol}: {lama} -> {baru})", alasan])
wb.save(D / "dataset_uji_latih_v4.xlsx")
print("selesai,", len(UBAH), "perubahan")
