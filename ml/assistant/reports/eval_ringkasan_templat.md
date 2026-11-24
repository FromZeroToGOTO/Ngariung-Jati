# Evaluasi ringkasan survei mingguan

Dibuat: 2026-11-24T10:01:36+07:00. Data: `survey_demo_dari_ulasan.csv` (136 respons). Penulis narasi: templat (tanpa LLM).

> **Data demo sintetis**, bukan survei asli. Laporan ini membuktikan mekanisme ringkasan; jalankan ulang dengan data survei asli untuk angka final.

Kriteria Project Plan: ringkasan tidak memuat keluhan yang tidak ada di data, dan minggu tanpa data menampilkan pesan.

| Metrik | Hasil | Target |
| --- | --- | --- |
| Minggu berisi data / minggu kosong | 8 / 1 | - |
| Narasi akhir lolos validasi angka dan kategori | 100.0% | 100% |
| `poin_perbaikan` hanya kategori yang dikeluhkan (maks. 3) | 100.0% | 100% |
| Panjang narasi 80-150 kata | 100.0% | 100% |
| Minggu kosong menampilkan "Belum ada data survei untuk minggu ini" | 100.0% | 100% |

## Per minggu

| Minggu mulai | Respons | Keluhan teratas | Narasi | Percobaan | Lolos | Catatan |
| --- | --- | --- | --- | --- | --- | --- |
| 2025-11-24 | 4 | pelayanan, waktu_tunggu | templat | 0 | ya |  |
| 2026-01-26 | 4 | kebersihan, waktu_tunggu, pelayanan | templat | 0 | ya |  |
| 2026-02-09 | 6 | rasa | templat | 0 | ya |  |
| 2026-04-20 | 4 | rasa, waktu_tunggu | templat | 0 | ya |  |
| 2026-06-22 | 4 | rasa, waktu_tunggu | templat | 0 | ya |  |
| 2026-07-20 | 5 | - | templat | 0 | ya |  |
| 2026-08-17 | 5 | rasa, waktu_tunggu, pelayanan | templat | 0 | ya |  |
| 2026-08-31 | 5 | - | templat | 0 | ya |  |
| 2026-11-30 | 0 | - | pesan minggu kosong | 0 | ya | - |

Kolom "Catatan" berisi alasan penolakan narasi LLM pada percobaan pertama (bila ada). Narasi yang ditolak ditulis ulang maksimal dua kali, lalu diganti narasi templat yang dijamin hanya memakai angka dan kategori dari statistik.
