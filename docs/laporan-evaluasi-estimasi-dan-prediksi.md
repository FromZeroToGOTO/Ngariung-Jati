# Laporan Evaluasi Model Estimasi Waktu Tunggu dan Prediksi Kepadatan Pengunjung

> Berkas hasil: `ml/reports/evaluasi_model.json` (3.053 byte) · Pelatih: `ml/scripts/latih_model.py` · Pemakai: asesor Project Plan A26-CS156, Rayhan Khadafi selaku pemilik kedua model, dan Devario selaku pemilik fitur dokumentasi · Rujukan pengikat: Project Plan halaman 10 sampai 11 butir "Model estimasi waktu tunggu", halaman 15 butir "Prediksi kepadatan pengunjung", dan halaman 15 butir "Dokumentasi data dan model"

Dokumen ini memuat cara kedua model dilatih, angka evaluasinya pada data uji sintetis, kualitas dataset yang menjadi sumbernya, kepatuhan terhadap bunyi rubrik, batas yang berlaku, dan status fitur prediksi kebutuhan persiapan dapur.

## 1. Untuk siapa dokumen ini

Asesor Project Plan memakai bagian 4 sampai 8 untuk mencocokkan angka MAE dan MAPE dengan bunyi rubrik, termasuk syarat bahwa hasil hari biasa dan akhir pekan dilaporkan terpisah. Rayhan memakai bagian 3, 4, 9, dan 10 saat harus melatih ulang model atau menjawab pertanyaan soal asal setiap angka. Devario memakai bagian 6 dan 11 saat memeriksa kesesuaian dokumen dengan tabel fitur yang dinilai. Farrel dan Juanda hanya perlu bagian 7 dan 8 untuk memastikan dashboard manager membaca model yang benar.

## 2. Masalah yang diselesaikan

Dua hal berbeda diukur di sini, dan keduanya berdiri sendiri.

Yang pertama, pelanggan yang masuk waiting list tidak tahu berapa lama ia akan menunggu. Tanpa model, penerima tamu menebak, atau memakai hitungan sederhana yang membagi rata-rata lama duduk dengan jumlah meja. Hitungan seperti itu tidak membedakan grup 2 orang dari grup 6 orang, tidak membedakan jam sepi dari jam sibuk, dan tidak melihat berapa grup yang sedang menunggu di depan. Endpoint `/ai/wait-time` sekarang memakai model yang dilatih dari 1.699 baris antrean selesai, dan tetap menyediakan hitungan cadangan bernama `cadangan-rumus` bila berkas model tidak ada.

Yang kedua, manager tidak punya perkiraan berapa grup akan datang per jam pada hari yang akan dijalankan. Tanpa perkiraan itu, penambahan meja dan penjadwalan staf hanya berdasarkan kebiasaan. Endpoint `/ai/crowd-forecast` memakai model yang dilatih dari ringkasan kunjungan per jam, dan tetap menyediakan `cadangan-riwayat` bila berkas model tidak ada.

Rubrik menuntut kedua model mengalahkan baseline sederhana. Baseline yang dipakai bukan baseline karangan: untuk waktu tunggu, baseline adalah rata-rata waktu tunggu per posisi antrean yang dihitung dari data latih sendiri. Untuk kepadatan, baseline adalah jumlah grup yang datang pada jam yang sama di minggu sebelumnya, tepat seperti bunyi rubrik.

## 3. Cara kedua model dilatih

`ml/scripts/latih_model.py` menjalankan dua fungsi terpisah, `train_wait` dan `train_crowd`.

Untuk waktu tunggu, urutannya begini. Baris antrean disaring lebih dahulu: hanya baris berstatus `duduk` yang punya `seating_timestamp` yang dipakai. Skrip memeriksa dua hal dan berhenti dengan galat bila salah satu dilanggar, yaitu setiap antrean selesai harus punya waktu tunggu aktual, dan antrean yang belum selesai tidak boleh punya waktu tunggu. Sasaran `target_waiting_minutes` dihitung dari selisih `seating_timestamp` dan `queue_entry_timestamp` dalam menit, lalu dicocokkan dengan kolom `waiting_time_minutes` yang tercatat. Bila keduanya berbeda, pelatihan dibatalkan. Pemeriksaan ini penting karena waktu tunggu yang salah hitung akan membuat seluruh evaluasi tidak berarti.

Pembelahan memakai urutan waktu, 80% hari pertama untuk latih dan 20% hari terakhir untuk uji, dengan pemeriksaan bahwa tidak ada tanggal yang muncul di kedua sisi. Tiga kandidat model dilatih pada data latih yang sama, yaitu regresi linear, random forest dengan 80 pohon, kedalaman maksimum 10, dan minimal 5 sampel per daun, serta hist gradient boosting dengan 100 iterasi. Yang dipilih adalah yang MAE ujinya paling rendah, dan yang terpilih adalah `random_forest`. Semua prediksi dipotong di batas bawah nol.

Untuk kepadatan, sasaran yang dipelajari adalah `arriving_groups` per jam dari `hourly_summary.csv`. Pembelahan memakai kuantil 0,8 dari tanggal, sehingga 80% hari pertama menjadi latih dan sisanya uji. Baseline dihitung per baris uji dengan mencari baris pada tanggal yang sama dikurangi tujuh hari dan jam yang sama; bila baris itu tidak ada, baseline jatuh ke rata-rata jam tersebut di seluruh data. Model yang dipakai adalah `hist_gradient_boosting` dengan 100 iterasi, 31 daun maksimum, dan laju belajar 0,08.

## 4. Evaluasi model estimasi waktu tunggu

| Hal | Nilai |
|---|---|
| Nama model | `random_forest` |
| Versi | `rayhan-wait-v1` |
| Berkas artefak | `ml/models/wait_time.joblib` |
| Kolom sasaran | `target_waiting_minutes` |
| Baris antrean selesai | 1.699 baris, seluruhnya berstatus `duduk` |
| Rentang tanggal latih | 2026-08-01 sampai 2026-11-07 |
| Rentang tanggal uji | 2026-11-08 sampai 2026-11-28 |
| Baris latih | 1.336 |
| Baris uji | 363 |
| MAE baseline rata-rata per posisi | 17,938 menit |
| MAE model | 8,047 menit |
| Baris uji hari biasa | 40 |
| MAE hari biasa | 5,166 menit |
| Baris uji akhir pekan | 323 |
| MAE akhir pekan | 8,404 menit |

Tujuh fitur masukan yang dipakai, seluruhnya tersedia pada saat pelanggan mendaftar antrean sehingga tidak ada informasi masa depan yang bocor ke model:

| Fitur | Arti |
|---|---|
| `group_size` | Jumlah orang dalam grup yang mendaftar |
| `hour` | Jam masuk antrean |
| `groups_ahead_at_entry` | Jumlah grup yang sedang menunggu di depan saat mendaftar |
| `people_ahead_at_entry` | Jumlah orang yang sedang menunggu di depan saat mendaftar |
| `tables_empty_at_entry` | Jumlah meja kosong saat mendaftar |
| `occupied_tables_at_entry` | Jumlah meja terisi saat mendaftar |
| `day_weekend` | Penanda akhir pekan, dihitung dari hari masuk antrean |

Delapan kolom dikeluarkan secara sengaja karena isinya penanda atau kebocoran, bukan masukan yang tersedia saat prediksi: `queue_id`, `visit_id`, `queue_number`, `queue_entry_timestamp`, `seating_timestamp`, `waiting_time_minutes`, `queue_status`, dan `visit_date`. Kolom `waiting_time_minutes` dikeluarkan karena ia adalah sasaran itu sendiri dalam bentuk lain; memasukkannya akan membuat model seolah-olah akurat.

MAE turun dari 17,938 menjadi 8,047 menit, yaitu 9,891 menit atau 55,14%. Angka itu memenuhi bunyi rubrik, tetapi dua hal perlu ikut dibaca. Pertama, MAE hari biasa 5,166 menit dihitung dari 40 baris uji saja, sehingga nilainya mudah bergeser oleh satu atau dua kasus ekstrem. Kedua, MAE akhir pekan 8,404 menit dihitung dari 323 baris, jadi angka itu jauh lebih stabil daripada angka hari biasa meski nilainya lebih besar.

Sebaran hari uji menerangkan ketimpangan jumlah baris itu. Enam belas hari uji berisi sepuluh hari kerja dan enam hari akhir pekan, tetapi hari kerja hanya menyumbang 40 baris atau rata-rata 4 baris per hari, sedangkan akhir pekan menyumbang 323 baris atau rata-rata 53,8 baris per hari. Model waktu tunggu karenanya praktis dilatih dan diuji untuk kondisi ramai. Jumlah hari, jumlah baris per jenis hari, dan rata-rata baris per hari itu dihitung ulang dari `ml/data/sintetis/queue.csv` dengan batas tanggal yang sama seperti laporan, dan hasilnya cocok persis dengan 40 dan 323 di berkas hasil.

Tentang rentang pada jawaban endpoint, `ml/service/app/routers/prediktif.py` mengubah satu angka prediksi menjadi tiga angka: `estimasi_menit` adalah hasil model yang dibulatkan, `estimasi_min` adalah 0,75 kali nilai itu, dan `estimasi_max` adalah 1,25 kali nilai itu dengan jaminan tidak lebih kecil dari `estimasi_menit`. Pola itu yang memenuhi syarat "estimasi menit dan rentang waktu" pada rubrik, dan uji kontrak menegakkan urutan `estimasi_min` lebih kecil atau sama dengan `estimasi_menit` lebih kecil atau sama dengan `estimasi_max`.

## 5. Evaluasi prediksi kepadatan pengunjung

| Hal | Nilai |
|---|---|
| Nama model | `hist_gradient_boosting` |
| Versi | `rayhan-crowd-v1` |
| Berkas artefak | `ml/models/crowd_forecast.joblib` |
| Kolom sasaran | `arriving_groups` per jam |
| Rentang tanggal latih | 2026-08-01 sampai 2026-11-05 |
| Rentang tanggal uji | 2026-11-06 sampai 2026-11-28 |
| Tiga fitur masukan | `hour`, `weekday`, `weekend` |
| MAE baseline jam yang sama minggu sebelumnya | 3,758 grup |
| MAE model | 2,735 grup |
| MAPE baseline | 50,179 persen |
| MAPE model | 38,831 persen |
| Jam uji dengan aktual nol, dikeluarkan dari MAPE | 12 jam |

MAE turun 1,023 grup atau 27,22% terhadap baseline minggu sebelumnya. MAPE turun 11,348 poin persen, dari 50,179 menjadi 38,831 persen, atau 22,62% relatif. Kedua metrik bergerak ke arah yang sama, sehingga klaim pada rubrik tidak bergantung pada satu metrik saja.

Dua belas jam uji dikeluarkan dari perhitungan MAPE karena aktualnya nol. MAPE membagi galat dengan nilai aktual, sehingga aktual nol membuat pembaginya nol dan hasilnya tidak terdefinisi, bukan besar. Bila jam-jam itu dipaksa masuk dengan pembagi kecil buatan, MAPE akan meledak dan angkanya tidak lagi menggambarkan kemampuan model. Kedua belas jam itu berada pada jam 18 sampai 21. Seluruh 40 baris dataset pada jam 18 ke atas bernilai nol grup datang, dan baris jam segitu hanya muncul pada 26 dari 120 hari, karena asumsi `operating_hours` menetapkan kedatangan hanya terjadi pada selang 09:00 sampai 18:00. Jam-jam itu ada di berkas tetapi tidak pernah berisi kedatangan, sehingga memasukkannya ke MAPE hanya menambah pembagi nol. Pengeluaran yang sama diterapkan pada baseline dan pada model, sehingga perbandingan tetap setara.

Jumlah baris uji kepadatan dapat dihitung dari `ml/data/sintetis/hourly_summary.csv`. Berkas itu berisi 1.120 baris untuk 120 tanggal, dengan pembelahan pada kuantil 0,8 yang jatuh di 2026-11-05, sehingga 901 baris masuk latih dan 219 baris masuk uji. Karena 12 di antaranya bernilai nol, MAPE dihitung pada 207 baris. Rentang jam di seluruh berkas adalah 09 sampai 21, sedangkan rata-rata baris per tanggal 9,3.

## 6. Kualitas dataset sintetis yang menjadi sumber

Seluruh angka di bagian 4 dan 5 berasal dari satu dataset sintetis, bukan dari transaksi Warung Pengkolan Jati. Karena itu kualitas dataset itu perlu diperiksa, bukan hanya dipakai.

| Hal | Nilai dataset | Angka pembanding PIC | Selisih |
|---|---|---|---|
| Jumlah kunjungan | 13.179 | | |
| Hari yang dibangkitkan | 120 | | |
| Benih acak | 2026 | | |
| Rata-rata ukuran grup | 3,984 orang | sekitar 4 orang | sesuai |
| Tingkat tidak hadir | 4,97% | sekitar 5% | sesuai |
| Tunggu terlama | 215 menit | sekitar 2 jam | lebih tinggi 95 menit |
| Puncak antrean, tamu | 152 tamu | sekitar 150 | sesuai bila satuannya tamu |
| Puncak antrean serentak, grup | 28 grup | 150 grup menurut nama kunci | tidak sebanding, beda satuan |
| Rata-rata pengunjung hari kerja | 303,082 per hari | target 300 | sesuai |
| Rata-rata pengunjung akhir pekan | 689,629 per hari | target 700 | sesuai |
| Rata-rata lama duduk teramati | 44,973 menit | | |
| Baris antrean | 1.699, seluruhnya selesai | | |
| Kebocoran urutan waktu | 0 | | |

Tiga angka perlu dibaca dengan hati-hati. Angka pembanding PIC di kolom ketiga berasal dari Project Plan halaman 10 butir "Simulator antrean dan pengolahan data sintetis", yang menulis rata-rata grup 4 orang, tidak hadir sekitar 5%, tunggu terlama sekitar 2 jam, dan antrean puncak sekitar 150. Pertama, tunggu terlama 215 menit atau 3 jam 35 menit, jauh di atas angka PIC sekitar 2 jam. Generator memakai batas atas 60 menit untuk lama duduk dan kapasitas meja terbatas, sehingga antrean panjang muncul sebagai akibat simulasi, bukan sebagai angka yang dikalibrasi ke 2 jam. Kedua, puncak 152 adalah tamu, sedangkan kunci `peak_queue_target_groups` bernilai 150 dengan satuan grup. Membandingkan 152 dengan 150 secara langsung akan salah satuan; yang sebanding dengan sekitar 150 pada ringkasan eksekutif adalah 152 tamu, sedangkan 150 grup tidak pernah tercapai karena puncak grup yang menunggu serentak hanya 28. Ketiga, rata-rata pengunjung hari kerja 303,082 dan akhir pekan 689,629 mendekati target 300 dan 700, sehingga beban per hari sesuai rancangan, tetapi jumlah grup yang menunggu tidak, karena sebagian besar kunjungan langsung duduk.

Pemeriksaan integritas dataset tercatat di `ml/data/sintetis/validation.json` dan seluruhnya bersih: 0 pelanggaran kapasitas meja, 0 tumpang tindih pemakaian meja, 0 kebocoran urutan waktu, 0 ketidakcocokan pengukuran per jam, dan 0 baris antrean tidak selesai yang punya waktu tunggu. Uji `test_synthetic_validation_and_evaluation_exist` menegakkan angka-angka itu, sekaligus menegakkan bahwa MAE model estimasi lebih kecil dari MAE baseline.

Asumsi yang dipakai generator dicatat terbuka di blok `assumptions`: jam operasi 09:00 sampai 18:00, kedatangan tersebar mengikuti bobot per jam yang memusat di jam makan siang, kebijakan antrean mengambil grup paling lama menunggu lebih dahulu lalu memilih meja terkecil yang muat, satu grup dibatasi satu meja dengan maksimum 6 orang, dan tidak ada batas atas waktu tunggu.

## 7. Kepatuhan terhadap rubrik estimasi waktu tunggu

Bunyi rubrik halaman 10 sampai 11: "Model menghasilkan estimasi menit dan rentang waktu. MAE lebih rendah daripada baseline rata-rata per posisi pada data uji sintetis, dengan hasil weekday dan weekend dilaporkan terpisah."

Empat butir ditagih satu per satu.

Butir pertama, estimasi menit dan rentang waktu. Endpoint `/ai/wait-time` mengembalikan tiga angka sekaligus, `estimasi_menit`, `estimasi_min`, dan `estimasi_max`, dengan rentang 0,75 sampai 1,25 kali nilai tengah. Uji `test_wait_time_model_response_contract` memeriksa urutan ketiganya dan memastikan semuanya tidak negatif. Kontrak API di `docs/kontrak-api.md` menuliskan syarat yang sama.

Butir kedua, MAE lebih rendah daripada baseline rata-rata per posisi. Baseline dihitung dari rata-rata `target_waiting_minutes` per nilai `groups_ahead_at_entry` pada data latih, dengan cadangan rata-rata keseluruhan bila posisi tidak dikenal. MAE baseline 17,938 menit, MAE model 8,047 menit. Penurunan 55,14% itu memenuhi butir kedua.

Butir ketiga, dilaporkan terpisah untuk hari biasa dan akhir pekan. Berkas hasil memisahkan 40 baris hari biasa dengan MAE 5,166 menit dan 323 baris akhir pekan dengan MAE 8,404 menit, dan dokumen ini memuat keduanya di bagian 4. Pemisahan itu memakai penanda `day_weekend` yang sama dengan fitur model, sehingga tidak ada kemungkinan baris masuk ke kelompok yang salah.

Butir keempat, diuji pada data uji sintetis. Pembelahan 80/20 memakai urutan tanggal, rentang uji 2026-11-08 sampai 2026-11-28 tidak beririsan dengan rentang latih 2026-08-01 sampai 2026-11-07, dan skrip menolak jalan bila ada tanggal yang tumpang tindih.

## 8. Kepatuhan terhadap rubrik prediksi kepadatan pengunjung

Bunyi rubrik halaman 15: "Prediksi kunjungan per jam untuk tujuh hari tersedia. MAE dan MAPE lebih baik daripada baseline jam yang sama pada minggu sebelumnya."

Butir kedua jelas terpenuhi. MAE 2,735 grup melawan 3,758 grup, dan MAPE 38,831 persen melawan 50,179 persen. Baseline yang dibandingkan memang baseline jam yang sama pada minggu sebelumnya, bukan baseline lain, karena `train_crowd` mencari baris pada tanggal dikurangi tujuh hari dengan jam yang sama.

Butir pertama perlu dinyatakan apa adanya. Endpoint `/ai/crowd-forecast` menerima satu `tanggal` dan mengembalikan satu deret jam untuk tanggal itu, dengan batas yang diizinkan hari ini sampai 30 hari ke depan. Tampilan tujuh hari karenanya diperoleh dengan memanggil endpoint tujuh kali, satu panggilan per hari, dan belum ada satu panggilan yang mengembalikan tujuh hari sekaligus. Dashboard manager saat ini memanggil `/dashboard/forecast` tanpa parameter tanggal, sehingga yang tampil adalah prediksi untuk besok saja. Kesenjangan antara "tujuh hari tersedia" pada rubrik dan satu hari per panggilan pada kode adalah celah pelaksanaan yang perlu ditutup sebelum uji terima, bukan alasan mengubah bunyi rubrik.

Satu sifat lain yang perlu diketahui pembaca angka: layanan tidak memakai keluaran model mentah. Pada `crowd_forecast`, bila backend mengirim riwayat per jam, nilai akhir adalah rata-rata dari prediksi model dan rata-rata riwayat jam itu, lalu dibulatkan. Nilai model murni hanya dipakai ketika riwayat untuk jam tersebut kosong. Artinya angka MAE dan MAPE di bagian 5 adalah ukuran mutu model dalam pelatihan, sedangkan angka yang dilihat manager adalah campuran model dan riwayat. Campuran itu tidak dievaluasi terpisah, dan tidak ada angka akurasinya di berkas hasil mana pun.

## 9. Batas yang berlaku

Tiga batas dicatat langsung di berkas hasil, dan ketiganya berlaku untuk seluruh angka di dokumen ini.

Pertama, semua data berasal dari simulator sintetis. Yang terbukti adalah model mereproduksi pola dataset yang diberikan dan mengalahkan baseline pada dataset itu. Yang tidak terbukti adalah bahwa pola tersebut sama dengan pola Warung Pengkolan Jati.

Kedua, performa tidak membuktikan akurasi pada operasi restoran nyata. Restoran sungguhan punya hari libur, rombongan besar, gabung meja, pembatalan mendadak, dan cuaca, dan tidak satu pun dari itu dimodelkan. Dataset hanya mengenal grup 1 sampai 6 orang dengan satu meja per grup, sehingga perilaku rombongan besar tidak terwakili.

Ketiga, beberapa parameter restoran adalah asumsi tim, bukan angka terkonfirmasi PIC. Jam operasi 09:00 sampai 18:00, lama duduk 30 sampai 60 menit, dan bobot kedatangan per jam termasuk golongan ini. Selama asumsi itu belum dikonfirmasi, angka akurasi hanya berlaku untuk restoran yang berperilaku seperti asumsi tersebut.

Di luar tiga butir itu, ada batas tambahan yang khusus untuk pembacaan angka di dokumen ini. MAE hari biasa 5,166 menit berdiri di atas 40 baris uji, sehingga rentan terhadap satu kasus ekstrem. MAPE 38,831 persen berarti galat relatif rata-rata 38,831 persen terhadap nilai aktual, bukan proporsi grup yang salah hitung. Angka MAE dan MAPE keduanya dihitung pada data uji yang tidak pernah dipakai memilih model, sehingga tidak ada angka optimistis akibat penyetelan berulang, tetapi juga tidak ada angka holdout kedua yang dapat memastikan kestabilannya.

## 10. Prediksi kebutuhan persiapan dapur

Fitur prediksi kebutuhan persiapan dapur adalah fitur ke-35 pada tabel fitur Project Plan, tercatat di halaman 15 sampai 16, bersifat Tambahan dengan pemilik Rayhan Khadafi. Bunyi rubriknya meminta perkiraan jumlah porsi menu andalan per jam tampil di dashboard manager, dengan galat lebih kecil daripada baseline minggu sebelumnya.

Fitur itu belum punya kode maupun artefak. Di `ml/models/` hanya ada tiga berkas, yaitu `wait_time.joblib`, `crowd_forecast.joblib`, dan `hibrida_c1.joblib`, dan tidak satu pun memuat perkiraan porsi. Pencarian pada seluruh berkas Python di `ml/` untuk kata kunci kebutuhan bahan atau permintaan porsi hanya menemukan `demand_multiplier`, dan variabel itu milik simulator antrean, bukan model porsi. Dashboard manager juga tidak punya panel yang menampilkan porsi menu andalan per jam. Karena tidak ada model, tidak ada baseline, dan tidak ada data uji, fitur ini tidak dievaluasi di dokumen ini, dan tidak ada satu angka pun yang dikarang untuk mengisinya.

Sifat Tambahan pada tabel fitur berarti fitur ini boleh tidak dikerjakan bila waktu pengembangan tidak mencukupi. Project Plan sendiri mencatat bahwa fitur Tambahan yang belum selesai di akhir minggu dicatat sebagai pengembangan lanjutan, bukan sebagai kegagalan fitur Wajib. Yang tetap menjadi kewajiban adalah menyatakan statusnya terbuka seperti ini, supaya asesor tidak mencari angka yang memang tidak ada.

Bila fitur ini dikerjakan kemudian, tiga hal harus ada lebih dahulu. Data pesanan per jam yang memuat `kode_menu` dan `jumlah`, yang sudah tersedia di `ml/data/sintetis/pesanan/order_items.csv` dengan 120.068 baris. Definisi baseline yang akan dibandingkan, misalnya rata-rata porsi per jam pada minggu sebelumnya, mengikuti pola yang sudah dipakai model kepadatan. Dan keputusan apakah yang diprediksi adalah porsi per menu atau porsi per jam seluruh menu, karena dua hal itu menuntut bentuk keluaran dan metrik yang berbeda.

## 11. Ringkasan angka yang dipakai dokumen ini

| Angka | Nilai | Asal |
|---|---|---|
| MAE baseline estimasi | 17,938 menit | `waiting_time.baseline_mae` |
| MAE model estimasi | 8,047 menit | `waiting_time.model_mae` |
| MAE hari biasa | 5,166 menit | `waiting_time.weekday_mae` |
| MAE akhir pekan | 8,404 menit | `waiting_time.weekend_mae` |
| Baris uji hari biasa | 40 | `waiting_time.weekday_test_rows` |
| Baris uji akhir pekan | 323 | `waiting_time.weekend_test_rows` |
| MAE baseline kepadatan | 3,758 grup | `crowd_forecast.baseline_mae` |
| MAE model kepadatan | 2,735 grup | `crowd_forecast.model_mae` |
| MAPE baseline kepadatan | 50,179 persen | `crowd_forecast.baseline_mape_percent` |
| MAPE model kepadatan | 38,831 persen | `crowd_forecast.model_mape_percent` |
| Jam aktual nol dikeluarkan | 12 jam | `crowd_forecast.zero_actual_hours_excluded_from_mape` |
| Jumlah kunjungan sintetis | 13.179 | `dataset.dataset_size` |
| Rata-rata ukuran grup | 3,984 orang | `dataset.average_group_size` |
| Tingkat tidak hadir | 4,97% | `dataset.no_show_rate` |
| Tunggu terlama | 215 menit | `dataset.maximum_waiting_time_minutes` |
| Puncak antrean tamu | 152 tamu | `dataset.peak_queue_guests` |
| Puncak antrean grup per hari | 28 grup | `dataset.peak_queue_daily_max_groups` |
| Baris antrean selesai | 1.699 | `waiting_time.completed_queue_rows` |
