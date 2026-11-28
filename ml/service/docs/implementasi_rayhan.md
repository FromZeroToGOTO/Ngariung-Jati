# Implementasi Data Science — Rayhan Khadafi

Tanggung jawab Rayhan meliputi simulator antrean, dataset sintetis, estimasi waktu tunggu, dan prediksi kepadatan per jam. Prediksi dapur dan no-show belum diimplementasikan.

## Simulator berbasis event

Simulator memproses event kedatangan dan pelepasan meja memakai timestamp sebenarnya. Pada timestamp yang sama, pelepasan meja dan seating antrean lama diproses sebelum kedatangan baru. Antrean memakai urutan FIFO untuk grup yang muat; jika grup terdepan tidak muat, grup lebih belakang yang muat dapat memakai meja kosong. Setiap waktu tunggu selesai dihitung dari waktu antre ke waktu duduk aktual. Tidak ada batas buatan 120 menit.

Asumsi PIC yang sudah tercatat: 27 meja, 120 kursi, jam operasi 09:00–18:00, grup rata-rata sekitar 4 orang, pengunjung sekitar 300 pada hari biasa dan 700 pada akhir pekan, no-show sekitar 5%, serta lama duduk 30–60 menit. Ukuran grup maksimum 6 adalah asumsi simulator untuk satu meja (kapasitas maksimal 6); mekanisme gabung meja belum disimulasikan.

Kedatangan hanya dihasilkan pada rentang `[09:00, 18:00)`. Beban kedatangan mengikuti distribusi berbobot per jam yang lebih padat pada siang hari. `--demand-multiplier` mengubah total permintaan, `--arrival-peakiness` mengatur seberapa terkonsentrasi permintaan per jam (nilai di atas 1 makin terkonsentrasi), `--weekday-visitors`, `--weekend-visitors`, `--group-size-max`, dan `--service-minutes` dapat diubah. Lama layanan dan konsentrasi jam ramai memengaruhi kapasitas antrean. Jumlah meja dan kapasitasnya mengikuti layout PIC dan tidak diubah. Target antrean puncak 150 adalah pembanding, bukan angka yang dipaksakan.

Jika demand yang diatur membuat antrean belum selesai sebelum tengah malam atau sebelum pembukaan berikutnya, generator menolak menyimpan dataset daripada mereset meja atau membuat timestamp tidak kronologis.

## Dataset dan arti pengukuran per jam

Dataset disimpan di `ml/data/sintetis/`:

- `visits.csv`: satu baris untuk tiap grup terjadwal; no-show juga tercatat.
- `queue.csv`: hanya grup hadir yang benar-benar harus mengantre. Grup yang langsung duduk tidak mendapat baris antrean. Karena itu jumlah baris antrean wajar lebih kecil daripada jumlah kunjungan.
- `table_usage.csv`: satu baris untuk setiap kunjungan yang duduk.
- `hourly_summary.csv`: metrik antrean dan meja per jam.
- `calibration.json`, `daily_peaks.json`, `validation.json`: kalibrasi, puncak harian, dan hasil integritas.

Pada `hourly_summary.csv`, `queue_length` adalah alias untuk puncak grup menunggu selama jam tersebut. Kolom `queue_length_start` dan `queue_length_end` adalah jumlah tepat sebelum event pada batas jam; `queue_length_peak` adalah nilai maksimum setelah setiap transisi selama jam tersebut. Kolom guests mengikuti definisi yang sama. `available_tables_start/end` dan `occupied_tables_start/end` adalah snapshot pada batas jam. `arriving_groups/guests` menghitung grup yang hadir; `groups_seated`, rata-rata tunggu, dan maksimum tunggu menghitung grup yang benar-benar duduk dalam jam itu (termasuk tunggu nol untuk duduk langsung). Maksimum tunggu harian hanya memakai antrean selesai; observasi belum duduk menyimpan waktu tunggu kosong.

## Generate, validasi, dan latih

Jalankan dari root repository:

```powershell
py -3 ml\scripts\simulasi_antrean.py --days 120 --seed 2026 --demand-multiplier 1.0 --arrival-peakiness 1.0 --output ml\data\sintetis
py -3 ml\scripts\validasi_sintetis.py --data ml\data\sintetis
py -3 ml\scripts\latih_model.py --data ml\data\sintetis --output ml\models --report ml\reports
```

Waktu tunggu dilatih **hanya** pada baris antrean berstatus selesai yang waktu tunggunya sama dengan selisih timestamp. Split 80/20 memakai urutan tanggal; satu tanggal tidak dapat muncul pada train dan test. Fitur adalah keadaan yang tersedia saat masuk antrean: ukuran grup, jam, jumlah grup/orang di depan, meja kosong/terisi, dan weekend. ID, status akhir, waktu duduk, serta target tunggu dikecualikan dari fitur.

Baseline adalah rata-rata waktu tunggu menurut jumlah grup di depan saat antrean masuk. Evaluasi menghasilkan MAE total dan MAE weekday/weekend. Kepadatan dievaluasi terpisah memakai MAE/MAPE terhadap baseline minggu sebelumnya; nilai aktual nol dikeluarkan dari MAPE.

Model lokal disimpan di `ml/models/wait_time.joblib` dan `ml/models/crowd_forecast.joblib`; laporan aktual ada di `ml/reports/evaluasi_model.json`. Artefak tidak dikomit.

## FastAPI

`POST /ai/wait-time` memakai model tersimpan saat tersedia. Timestamp input dikonversi ke WIB untuk membentuk fitur jam/hari. Jika model tidak tersedia atau gagal dimuat, endpoint menyebut `model_versi="cadangan-rumus"`; fallback tidak diklaim sebagai model terlatih. `/health` melaporkan versi model/fallback yang aktif.

```powershell
cd ml\service
py -3 -m pip install -r requirements.txt
py -3 -m pip install -e ..\assistant
py -3 -m pytest -q
py -3 -m uvicorn app.main:app --reload --port 8001
```

Swagger: `http://localhost:8001/docs`.

## Catatan hasil dan keterbatasan

Hasil jumlah pengunjung dan puncak antrean harus dibaca dari `calibration.json` setelah generator benar-benar dijalankan. Puncak antrean sekitar 150 adalah angka pembanding Project Plan, bukan jaminan simulator. Distribusi jam, faktor permintaan, kebijakan grup/meja, dan durasi layanan memengaruhi hasil. Semua metrik berasal dari data sintetis, sehingga tidak membuktikan akurasi pada operasi restoran nyata. Data operasional aktual perlu dikumpulkan dan mendapat izin sebelum klaim real-world.
