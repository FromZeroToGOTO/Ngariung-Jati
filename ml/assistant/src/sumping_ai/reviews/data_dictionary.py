"""Kamus data ulasan -> docs/kamus_data_ulasan.md."""

from __future__ import annotations

from typing import Optional

import pandas as pd

RAW_FIELDS = [
    ("review_id", "teks", "ID ulasan. Hasil scraping: hash SHA-256 dari atribut ID halaman (bukan nilai mentah). Isian manual: boleh dikosongkan, dibuat otomatis dari hash teks.", "9f2c...e1 (64 heksadesimal)"),
    ("cabang", "kategori", "Cabang yang diulas.", "cabang2, cabang1"),
    ("tanggal_ulasan", "YYYY-MM", "Perkiraan bulan ulasan. Google Maps hanya menampilkan tanggal relatif, jadi nilainya perkiraan dari tanggal pengambilan.", "2026-09"),
    ("rating", "bilangan 1-5", "Jumlah bintang.", "5"),
    ("teks_ulasan", "teks", "Isi ulasan apa adanya (sebelum dibersihkan).", "Bakakaknya enak..."),
    ("bahasa", "kategori", "Bahasa ulasan; boleh kosong (diisi otomatis saat diproses).", "id, en, su, campuran"),
    ("ada_balasan_pemilik", "true/false", "Apakah ada balasan dari pemilik usaha. Isi balasan tidak disimpan.", "true"),
    ("catatan_pengumpul", "teks", "Catatan bebas pengumpul (hanya isian manual).", "teks terpotong"),
    ("tanggal_relatif", "teks", "Teks tanggal asli di halaman (hanya hasil scraping).", "2 bulan lalu"),
    ("metode", "kategori", "Cara pengumpulan.", "scraping, manual"),
    ("waktu_pengambilan", "ISO 8601", "Waktu skrip dijalankan (hanya hasil scraping).", "2026-11-22T10:15:00+07:00"),
]
CLEAN_FIELDS = [
    ("review_id", "teks", "ID ulasan (lihat data mentah). Unik.", "9f2c...e1"),
    ("cabang", "kategori", "Cabang yang diulas.", "cabang2"),
    ("tanggal_ulasan", "YYYY-MM", "Perkiraan bulan ulasan.", "2026-09"),
    ("rating", "bilangan 1-5", "Jumlah bintang. Dasar label sentimen lemah.", "4"),
    ("teks_ulasan", "teks", "Teks setelah normalisasi (spasi, emoji berulang, huruf berulang) dan anonimisasi: nama orang -> [NAMA]; nomor HP, email, akun media sosial, tautan -> [KONTAK].", "Dilayani Pak [NAMA], ramah."),
    ("bahasa", "kategori", "id, en, su (Sunda), campuran, atau tidak_diketahui. Deteksi heuristik bila tidak diisi manual.", "id"),
    ("jumlah_kata", "bilangan", "Jumlah kata pada teks bersih.", "18"),
    ("panjang_karakter", "bilangan", "Jumlah karakter pada teks bersih.", "104"),
    ("ada_balasan_pemilik", "true/false", "Apakah ada balasan pemilik.", "False"),
    ("metode", "kategori", "scraping atau manual.", "scraping"),
    ("tidak_relevan", "true/false", "Heuristik: True bila teks tidak memuat kata terkait restoran/pengalaman makan. Perlu dicek manual; baris ini tidak ikut disampel untuk set uji.", "False"),
    ("sumber", "kategori", "asli (ulasan Google Maps). Nilai sintetis hanya muncul di data latih.", "asli"),
]
WEAK_FIELDS = [
    ("sentimen_lemah", "kategori", "Label sentimen dari rating: 1-2 negatif, 3 netral, 4-5 positif. Bukan label manual.", "positif"),
    ("kategori_lemah", "daftar dipisah ;", "Kategori multi-label: rasa, waktu_tunggu, pelayanan, kebersihan, lainnya.", "rasa;pelayanan"),
    ("sumber_label_kategori", "kategori", "llm (few-shot) atau aturan (kata kunci, dipakai bila LLM tidak tersedia/gagal).", "llm"),
    ("sumber", "kategori", "asli atau sintetis (komentar buatan LLM untuk kelas minoritas, hanya di data latih).", "asli"),
]
LABEL_FIELDS = [
    ("review_id", "teks", "ID ulasan.", "9f2c...e1"),
    ("teks_ulasan", "teks", "Teks bersih yang dilabeli.", "..."),
    ("bahasa", "kategori", "Bahasa ulasan.", "id"),
    ("overlap", "true/false", "True untuk 50 baris yang dilabeli kedua pelabel (dasar Cohen's kappa).", "True"),
    ("sentimen", "kategori", "Label manual: positif, netral, atau negatif.", "negatif"),
    ("kat_rasa", "1/0", "1 bila ulasan membahas rasa/kualitas makanan-minuman.", "1"),
    ("kat_waktu_tunggu", "1/0", "1 bila membahas lama menunggu meja/pesanan atau antrean.", "0"),
    ("kat_pelayanan", "1/0", "1 bila membahas sikap/kesigapan staf atau pesanan salah.", "1"),
    ("kat_kebersihan", "1/0", "1 bila membahas kebersihan tempat, alat makan, atau toilet.", "0"),
    ("kat_lainnya", "1/0", "1 bila topiknya di luar empat kategori di atas (harga, parkir, suasana, lokasi).", "0"),
    ("catatan", "teks", "Catatan pelabel (opsional).", "ragu antara netral/negatif"),
    ("pelabel", "kategori", "Hanya di set uji terkunci: roy, daffa, roy+daffa (sepakat), atau disepakati (hasil diskusi).", "roy+daffa"),
]


def _table(fields: list[tuple[str, str, str, str]]) -> list[str]:
    lines = ["| Kolom | Tipe | Keterangan | Contoh |", "| --- | --- | --- | --- |"]
    return lines + [f"| `{name}` | {kind} | {desc} | {example} |" for name, kind, desc, example in fields] + [""]


def render_data_dictionary(clean: Optional[pd.DataFrame] = None, generated_note: str = "") -> str:
    lines = ["# Kamus data ulasan Google Maps", ""]
    if generated_note:
        lines += [f"> {generated_note}", ""]
    lines += [
        "Dihasilkan oleh `scripts/process_reviews.py` (modul `sumping_ai.reviews.data_dictionary`). "
        "Data berasal dari ulasan publik Warung Pengkolan Jati di Google Maps, untuk keperluan akademik capstone.",
        "",
        "**Yang sengaja tidak pernah disimpan:** nama pengulas, foto, tautan profil, jumlah ulasan pengulas, status "
        "Local Guide, isi balasan pemilik, dan ID ulasan mentah.", "",
        "## 1. Data mentah (`data/reviews/raw/*.csv`, tidak di-commit)", ""]
    lines += _table(RAW_FIELDS)
    lines += ["## 2. Data bersih (`data/reviews/processed/reviews_clean.csv`)", ""] + _table(CLEAN_FIELDS)
    lines += ["## 3. Data latih berlabel lemah (`data/reviews/processed/reviews_weak_labels.csv`)", "",
              "Kolom data bersih (tanpa kolom statistik) ditambah:", ""] + _table(WEAK_FIELDS)
    lines += ["## 4. File pelabelan manual dan set uji terkunci (`data/reviews/labeling/`)", "",
              "`label_roy.csv`, `label_daffa.csv`, dan `test_set_locked.csv`. Kolom `rating` sengaja tidak ada di file "
              "pelabelan agar label manual tidak terpengaruh jumlah bintang.", ""] + _table(LABEL_FIELDS)
    lines += ["`test_set.lock` menyimpan hash SHA-256 `test_set_locked.csv`, jumlah baris, dan waktu penguncian. "
              "Eksperimen klasifikasi memuat set uji lewat `sumping_ai.reviews.sampling.load_locked_test_set()`, yang "
              "menolak jalan bila hash berubah.", ""]
    if clean is not None and len(clean):
        lines += ["## 5. Ringkasan isi data bersih saat kamus ini dibuat", "",
                  f"- Jumlah baris: {len(clean)}",
                  "- Rating: " + ", ".join(f"{k} bintang = {v}" for k, v in clean['rating'].value_counts().sort_index().items()),
                  "- Bahasa: " + ", ".join(f"{k} = {v}" for k, v in clean['bahasa'].value_counts().items()),
                  "- Cabang: " + ", ".join(f"{k} = {v}" for k, v in clean['cabang'].value_counts().items()), ""]
    return "\n".join(lines)
