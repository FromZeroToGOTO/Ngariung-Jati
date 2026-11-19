# Ringkasan survei mingguan

Menghasilkan ringkasan statistik dan tiga keluhan teratas untuk manager, dari komentar survei yang sudah diklasifikasikan model Daffa. Kode: `src/sumping_ai/survey/weekly_summary.py`.

## Masukan

CSV hasil klasifikasi (`SURVEY_RESULTS_PATH`, bawaan `data/survey/survey_classified.csv`):

| Kolom | Isi |
| --- | --- |
| `response_id` | ID respons survei |
| `tanggal` | `YYYY-MM-DD` |
| `rating` | 1–5 |
| `komentar` | Teks komentar (boleh kosong) |
| `pred_sentiment` | `positif`, `netral`, atau `negatif` |
| `pred_categories` | `rasa;pelayanan`, `rasa, pelayanan`, atau `["rasa", "pelayanan"]` |

Baris dengan tanggal, rating, atau sentimen tidak valid dilewati. Kolom wajib yang hilang membuat endpoint membalas error yang menyebut kolomnya.

## Cara kerja

1. **Statistik dihitung pandas, bukan LLM**: jumlah respons, rata-rata rating, distribusi sentimen, keluhan per kategori, perubahan dari minggu sebelumnya, dan maksimal 2 kutipan per keluhan teratas. Keluhan = kategori pada respons bersentimen negatif. Kutipan dianonimkan (`[NAMA]`, `[KONTAK]`) dan dipotong 160 karakter.
2. **LLM hanya menulis narasi** 80–150 kata dan tepat tiga saran tindakan, dari statistik tersebut.
3. **Validasi narasi**: setiap angka harus ada di statistik; kategori dengan nol keluhan tidak boleh disebut; panjang 80–150 kata; tepat tiga saran.
4. Tidak lolos -> regenerasi dengan daftar pelanggarannya (maksimal 2 kali) -> jika tetap tidak lolos atau LLM gagal, dipakai **narasi templat deterministik** yang hanya memuat angka dan kategori dari statistik.
5. Minggu tanpa data -> `total=0` dan `summary_text="Belum ada data survei untuk minggu ini"`, tanpa memanggil LLM.

Minggu = `week_start` sampai 6 hari berikutnya.

## Keluaran

```json
{"week_start": "2026-12-07", "week_end": "2026-12-13", "total": 86, "avg_rating": 4.12,
 "sentiment_share": {"positif": 0.698, "netral": 0.116, "negatif": 0.186},
 "top_complaints": [{"category": "waktu_tunggu", "count": 11, "quotes": ["...", "..."]}],
 "summary_text": "...", "actions": ["...", "...", "..."],
 "changes": {"prev_total": 74, "prev_avg_rating": 4.2, "total_delta": 12, "avg_rating_delta": -0.08, "negative_share_delta_pp": 2.4},
 "generated_by": "gemini"}
```

`changes` dan `generated_by` adalah tambahan di luar kontrak inti (`generated_by`: nama provider, `template`, atau `none`).

## Menguji tanpa data survei asli

```powershell
python scripts/weekly_summary.py --from-reviews           # ulasan bersih + label latih -> data/survey/survey_dari_ulasan.csv
python scripts/weekly_summary.py --week-start 2026-12-07 --input data/survey/survey_dari_ulasan.csv
```

Konverter memberi tiap ulasan tanggal di dalam bulan ulasannya (hari diturunkan dari hash ID), karena Google Maps tidak memberi tanggal pasti.

## Hasil uji

`pytest tests/test_weekly_summary.py`: 19 test lolos, mencakup statistik, kutipan anonim, perubahan mingguan, penolakan angka dan keluhan yang tidak ada di data, regenerasi, templat cadangan, dan minggu kosong. Contoh keluaran dari data demo sintetis: `reports/demo/ringkasan_mingguan_contoh.json`.

Belum diuji dengan narasi dari model sungguhan (API key belum tersedia) maupun dengan keluaran classifier Daffa.

## Keterbatasan

- Mutu ringkasan mengikuti mutu klasifikasi: label yang salah menghasilkan statistik yang salah.
- Pemeriksaan kategori berbasis kata kunci, jadi narasi yang memuji suatu aspek yang tidak punya keluhan juga ditolak (lalu jatuh ke templat).
- Kalimat tanpa angka dan tanpa nama kategori tidak diverifikasi.
