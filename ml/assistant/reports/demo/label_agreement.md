# Kesepakatan antarpelabel (Cohen's kappa)

> DATA DEMO SINTETIS, BUKAN ULASAN ASLI. Dibuat `scripts/make_demo_reviews.py` hanya untuk membuktikan pipeline berjalan. Angka di laporan ini tidak boleh dikutip sebagai hasil.

- Baris overlap (dilabeli Roy dan Daffa): 50
- Baris dengan minimal satu label berbeda: 33

| Label | n terisi | Persen sepakat | Cohen's kappa | Interpretasi |
| --- | --- | --- | --- | --- |
| sentimen | 50 | 92.0% | 0.863 | sangat kuat |
| kat_rasa | 50 | 76.0% | 0.501 | sedang |
| kat_waktu_tunggu | 50 | 86.0% | 0.720 | kuat |
| kat_pelayanan | 50 | 86.0% | 0.712 | kuat |
| kat_kebersihan | 50 | 84.0% | 0.676 | kuat |
| kat_lainnya | 50 | 92.0% | 0.556 | sedang |

Interpretasi memakai skala Landis & Koch (1977): <=0,20 sangat lemah; 0,21-0,40 lemah; 0,41-0,60 sedang; 0,61-0,80 kuat; >0,80 sangat kuat.

Tindak lanjut: bila kappa suatu label < 0,60, perjelas pedoman label untuk label itu dan diskusikan baris yang berbeda. Baris berbeda tersimpan di `labeling/overlap_disagreements.csv`; isi kolom label final lalu simpan sebagai `labeling/overlap_resolved.csv` sebelum menjalankan `lock_test_set.py`.
