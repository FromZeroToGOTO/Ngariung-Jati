# Validasi dataset klasifikasi survei

Dibuat: 2026-12-04T00:35:11+07:00 oleh `scripts/survey_dataset.py validasi`. Sumber: `ml/survei/data/dataset_uji_latih_v4.xlsx` (sha256 `6269cd3c3adab95a…`, di luar repo karena berisi teks ulasan asli). Laporan ini hanya memuat id dan angka.

**Hasil: LOLOS** (semua pemeriksaan wajib bernilai 0).

## Pemeriksaan

| Pemeriksaan | Jumlah | Wajib 0 | Catatan |
| --- | --- | --- | --- |
| Kolom identitas pengulas (nama, foto, profil, tautan) | 0 | ya |  |
| Id ganda di seluruh sheet | 0 | ya |  |
| review_hash ganda di ulasan asli | 0 | ya |  |
| Data uji bukan ulasan asli (sintetis masuk uji) | 0 | ya |  |
| Ulasan kosong (tanpa kata) | 0 | ya |  |
| Duplikat di dalam data uji | 0 | ya |  |
| Kebocoran: data uji mirip data latih asli | 0 | ya |  |
| Kebocoran: data uji mirip data latih sintetis | 0 | ya | sintetis yang menyalin ulasan uji membuat skor uji terlalu tinggi |
| Data uji mirip ulasan cadangan | 0 | ya | cadangan belum dipakai melatih, tetapi jangan dipindah ke data latih |
| Duplikat di dalam data latih asli | 0 | tidak |  |
| Sisa pola identitas di teks (kontak) | 0 | ya |  |
| Sisa pola identitas di teks (nama) | 6 | tidak | heuristik daftar nama/sapaan; periksa manual, bisa nama menu atau tempat |
| Tidak menyebut hal terkait restoran | 12 | tidak | data uji saja; biasanya ulasan sangat pendek yang dilabeli kat_lainnya, periksa manual |
| Label uji: label_3kelas di luar positif/negatif/campuran | 0 | ya |  |
| Label uji: label 2 kelas di luar positif/negatif | 0 | ya |  |
| Label uji: label 2 kelas tidak sama dengan label_3kelas (bukan campuran) | 0 | ya |  |
| Label uji: kolom campuran tidak cocok dengan label_3kelas | 0 | ya |  |
| Label uji: nilai kat_* bukan 0/1 | 0 | ya |  |
| Label uji: tanpa kategori sama sekali | 0 | ya |  |
| Label latih: label_3kelas di luar positif/negatif/campuran | 0 | ya |  |
| Label latih: label 2 kelas di luar positif/negatif | 0 | ya |  |
| Label latih: label 2 kelas tidak sama dengan label_3kelas (bukan campuran) | 0 | ya |  |
| Label latih: kolom campuran tidak cocok dengan label_3kelas | 0 | ya |  |
| Label latih: nilai kat_* bukan 0/1 | 0 | ya |  |
| Label latih: tanpa kategori sama sekali | 0 | ya |  |
| Label uji: kat_lainnya bersama kategori lain | 7 | tidak | hanya boleh untuk menu habis (Kamus_Kategori); periksa manual |

## Id yang perlu dicek

- Sisa pola identitas di teks (nama): `c1_0002`, `c1_0013`, `c1_0059`, `c1_0573`, `c1_1089`, `c1_1097`
- Tidak menyebut hal terkait restoran: `c1_0118`, `c1_0327`, `c1_0392`, `c1_0879`, `c1_1013`, `c1_1150`, `c2_0047`, `c2_0127`, `c2_0142`, `c2_0144`, `c2_0173`, `c2_0269`
- Label uji: kat_lainnya bersama kategori lain: `c1_0217`, `c1_0315`, `c1_0375`, `c1_0610`, `c2_0264`, `c2_0266`, `c2_0271`

## Distribusi

### uji (210 baris)

- Rating: 1: 48, 2: 17, 3: 19, 4: 35, 5: 91
- Sentimen 3 kelas: campuran: 56, negatif: 77, positif: 77
- Sentimen 2 kelas: negatif: 105, positif: 105
- Cabang: cabang1: 164, cabang2: 46
- Panjang (kata): rata-rata 27.7, median 19, min 1, maks 226
- Kategori (1 ulasan bisa >1): rasa_makanan: 138, waktu_tunggu: 89, pelayanan: 66, harga: 25, suasana_tempat: 85, fasilitas_kebersihan: 31, lokasi_akses: 6, lainnya: 12
- Label sentimen tidak searah rating bintang (`konflik_rating`): 24

### latih_asli (246 baris)

- Rating: 1: 10, 2: 4, 3: 20, 4: 26, 5: 186
- Sentimen 3 kelas: campuran: 47, negatif: 21, positif: 178
- Sentimen 2 kelas: negatif: 36, positif: 210
- Cabang: cabang1: 191, cabang2: 55
- Panjang (kata): rata-rata 21.8, median 16, min 1, maks 244

### latih_sintetis (594 baris)

- Rating: 1: 123, 2: 56, 3: 110, 4: 93, 5: 212
- Sentimen 3 kelas: campuran: 175, negatif: 269, positif: 150
- Sentimen 2 kelas: negatif: 384, positif: 210
- Cabang: cabang1: 482, cabang2: 112
- Panjang (kata): rata-rata 19.3, median 16, min 1, maks 70

### cadangan (330 baris)

- Rating: 3: 7, 4: 41, 5: 282
- Sentimen 3 kelas: campuran: 62, positif: 268
- Sentimen 2 kelas: positif: 330
- Cabang: cabang1: 270, cabang2: 60
- Panjang (kata): rata-rata 21.4, median 16, min 1, maks 144
