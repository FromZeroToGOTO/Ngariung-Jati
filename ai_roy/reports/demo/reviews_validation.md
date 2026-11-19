# Validasi data ulasan Google Maps

> DATA DEMO SINTETIS, BUKAN ULASAN ASLI. Dibuat `scripts/make_demo_reviews.py` hanya untuk membuktikan pipeline berjalan. Angka di laporan ini tidak boleh dikutip sebagai hasil.

**Status: LOLOS**

- Jumlah ulasan bersih: 448

## Pemeriksaan (semua harus 0)

| Pemeriksaan | Hasil | Lolos |
| --- | --- | --- |
| Sisa pola identitas di teks (nama, nomor HP, email, akun medsos) | 0 | ya |
| Duplikat teks yang tersisa | 0 | ya |
| Duplikat review_id yang tersisa | 0 | ya |
| Ulasan kosong yang tersisa | 0 | ya |
| Kolom identitas pengulas (nama, foto, profil) | 0 | ya |

## Hasil pembersihan

| Langkah | Jumlah |
| --- | --- |
| Baris mentah (gabungan semua file) | 578 |
| Dibuang: rating tidak valid | 0 |
| Dibuang: ulasan kosong (tanpa teks / hanya emoji) | 19 |
| Dibuang: duplikat (total) | 111 |
| - review_id sama | 0 |
| - teks sama setelah normalisasi | 96 |
| - teks sangat mirip | 15 |
| Nama orang dianonimkan ([NAMA]) | 3 |
| Kontak dianonimkan ([KONTAK]) | 3 |
| Baris bersih | 448 |

Ulasan yang ditandai `tidak_relevan` (heuristik; perlu dicek manual): 12

## Distribusi

### Rating

| Nilai | Jumlah | Persen |
| --- | --- | --- |
| 1 | 58 | 12.9% |
| 2 | 52 | 11.6% |
| 3 | 56 | 12.5% |
| 4 | 97 | 21.7% |
| 5 | 185 | 41.3% |

### Bahasa

| Nilai | Jumlah | Persen |
| --- | --- | --- |
| campuran | 33 | 7.4% |
| en | 14 | 3.1% |
| id | 396 | 88.4% |
| su | 5 | 1.1% |

### Cabang

| Nilai | Jumlah | Persen |
| --- | --- | --- |
| cabang1 | 90 | 20.1% |
| cabang2 | 358 | 79.9% |

### Metode pengumpulan

| Nilai | Jumlah | Persen |
| --- | --- | --- |
| sintetis_demo | 448 | 100.0% |

### Panjang teks (jumlah kata)

min 3, median 12, rata-rata 12.4, maks 28
