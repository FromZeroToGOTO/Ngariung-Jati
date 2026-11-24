# Evaluasi ringkasan survei mingguan

Dibuat: 2026-11-24T10:12:56+07:00. Data: `survey_demo_dari_ulasan.csv` (136 respons). Penulis narasi: groq / openai/gpt-oss-120b.

> **Data demo sintetis**, bukan survei asli. Laporan ini membuktikan mekanisme ringkasan; jalankan ulang dengan data survei asli untuk angka final.

Kriteria Project Plan: ringkasan tidak memuat keluhan yang tidak ada di data, dan minggu tanpa data menampilkan pesan.

| Metrik | Hasil | Target |
| --- | --- | --- |
| Minggu berisi data / minggu kosong | 8 / 1 | - |
| Narasi akhir lolos validasi angka dan kategori | 100.0% | 100% |
| `poin_perbaikan` hanya kategori yang dikeluhkan (maks. 3) | 100.0% | 100% |
| Panjang narasi 80-150 kata | 100.0% | 100% |
| Minggu kosong menampilkan "Belum ada data survei untuk minggu ini" | 100.0% | 100% |
| Narasi LLM diterima pada percobaan pertama | 57.1% | - |
| Narasi LLM diterima (setelah regenerasi bila perlu) | 71.4% | - |
| Jatuh ke narasi templat | 3 minggu | - |
| Rata-rata percobaan LLM per minggu | 1.43 | maks. 3 |
| Panggilan LLM gagal | 2 | 0 |
| Latensi p50 per ringkasan | 7734 ms | - |

## Per minggu

| Minggu mulai | Respons | Keluhan teratas | Narasi | Percobaan | Lolos | Catatan |
| --- | --- | --- | --- | --- | --- | --- |
| 2025-11-24 | 4 | pelayanan, waktu_tunggu | templat | 3 | ya | angka tidak ada di statistik: [40.0]; menyebut keluhan/kategori yang tidak ada di data: rasa |
| 2026-01-26 | 4 | kebersihan, waktu_tunggu, pelayanan | groq:openai/gpt-oss-120b | 1 | ya |  |
| 2026-02-09 | 6 | rasa | groq:openai/gpt-oss-120b | 2 | ya | panjang narasi 76 kata (harus 80-150) |
| 2026-04-20 | 4 | rasa, waktu_tunggu | templat | 0 | ya | LLM gagal (LLMError) |
| 2026-06-22 | 4 | rasa, waktu_tunggu | templat | 1 | ya | LLM gagal (LLMError) |
| 2026-07-20 | 5 | - | groq:openai/gpt-oss-120b | 1 | ya |  |
| 2026-08-17 | 5 | rasa, waktu_tunggu, pelayanan | groq:openai/gpt-oss-120b | 1 | ya |  |
| 2026-08-31 | 5 | - | groq:openai/gpt-oss-120b | 1 | ya |  |
| 2026-11-30 | 0 | - | pesan minggu kosong | 0 | ya | - |

Kolom "Catatan" berisi alasan penolakan narasi LLM pada percobaan pertama (bila ada). Narasi yang ditolak ditulis ulang maksimal dua kali, lalu diganti narasi templat yang dijamin hanya memakai angka dan kategori dari statistik.
