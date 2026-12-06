# Pemeriksaan dua pelabel: dataset klasifikasi survei

Dibuat: 2026-12-06T18:33:23+07:00 oleh `scripts/survey_dataset.py kappa`. Laporan ini hanya memuat id dan angka.

- Pelabel pertama: Daffa (label di dataset).
- Pelabel kedua: Roy, melabeli mandiri tanpa melihat label pertama maupun rating bintang.
- Sampel: 50 ulasan data uji, acak bertingkat (sentimen × cabang), daftar id di `ml/assistant/data/reviews/labeling/survey_overlap.json`.
- Ulasan dibandingkan: 50; sama persis di semua label: 42.

| Label | Sepakat | Persen | Cohen's kappa | Interpretasi (Landis & Koch) |
| --- | --- | --- | --- | --- |
| `label_3kelas` | 46/50 | 92% | 0,877 | sangat kuat |
| `label` | 49/50 | 98% | 0,960 | sangat kuat |
| `kat_rasa_makanan` | 49/50 | 98% | 0,957 | sangat kuat |
| `kat_waktu_tunggu` | 49/50 | 98% | 0,958 | sangat kuat |
| `kat_pelayanan` | 49/50 | 98% | 0,951 | sangat kuat |
| `kat_harga` | 50/50 | 100% | 1,000 | sangat kuat |
| `kat_suasana_tempat` | 50/50 | 100% | 1,000 | sangat kuat |
| `kat_fasilitas_kebersihan` | 49/50 | 98% | 0,947 | sangat kuat |
| `kat_lokasi_akses` | 50/50 | 100% | 1,000 | sangat kuat |
| `kat_lainnya` | 50/50 | 100% | 1,000 | sangat kuat |

Kappa tidak terdefinisi bila kedua pelabel hanya memakai satu nilai untuk label itu (misalnya kategori yang tidak muncul sama sekali di sampel).

## Perbedaan

| Id | Label | Pelabel kedua | Dataset |
| --- | --- | --- | --- |
| `c1_0656` | `label_3kelas` | positif | campuran |
| `c1_0848` | `label_3kelas` | positif | campuran |
| `c1_1099` | `label_3kelas` | positif | campuran |
| `c2_0112` | `label_3kelas` | negatif | campuran |
| `c1_0873` | `label` | negatif | positif |
| `c1_1194` | `kat_rasa_makanan` | 1 | 0 |
| `c1_0295` | `kat_waktu_tunggu` | 1 | 0 |
| `c1_1099` | `kat_pelayanan` | 1 | 0 |
| `c1_0973` | `kat_fasilitas_kebersihan` | 1 | 0 |

Perbedaan didiskusikan kedua pelabel. Bila label dataset diubah, set uji harus dikunci ulang dan perubahannya dicatat di sheet Log_Perubahan.