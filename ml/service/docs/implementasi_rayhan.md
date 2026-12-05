# Implementasi Data Science — Rayhan Khadafi

Tanggung jawab Rayhan meliputi simulator antrean, dataset sintetis, estimasi waktu tunggu, dan prediksi kepadatan per jam. Prediksi dapur belum diimplementasikan; no-show hanya dimodelkan sebagai skenario sintetis untuk booking, bukan diprediksi.

## Simulator berbasis event

Simulator memproses event kedatangan dan pelepasan meja memakai timestamp sebenarnya. Pada timestamp yang sama, pelepasan meja dan seating antrean lama diproses sebelum kedatangan baru. Antrean memakai urutan FIFO untuk grup yang muat; jika grup terdepan tidak muat, grup lebih belakang yang muat dapat memakai meja kosong. Setiap waktu tunggu selesai dihitung dari waktu antre ke waktu duduk aktual. Tidak ada batas buatan 120 menit.

### Informasi operasional dan provenance

Informasi berikut membedakan laporan operasional, estimasi PIC, asumsi implementasi, dan parameter yang belum diketahui. Rujukan operasional yang dicatat pada metadata bersifat deskriptif dan tidak otomatis menjadi parameter simulator.

**Informasi operasional yang dilaporkan:**

- Jam operasional 09:00–18:00. Pelanggan yang datang sebelum pukul 18:00 tetap dilayani sampai selesai.
- Periode ramai weekday dilaporkan sekitar 11:30–13:00. Pada weekend, keramaian mulai sekitar 09:30, berlanjut hingga mendekati tutup, dan mencapai puncak sekitar tengah hari. Keterangan ini kualitatif, bukan bobot kedatangan per interval.
- Reservasi hanya tersedia pada weekday.
- Hari libur nasional tetap buka dan biasanya lebih ramai; besaran kenaikan belum diketahui.
- Wawancara sebelumnya mencatat kapasitas agregat 27 meja dan sekitar 120 kursi. PIC menyebut untuk rombongan besar meja dapat digabung hingga 9–10 meja dengan kapasitas sekitar 50–70 orang. Detail susunan, posisi meja, dan aturan kombinasi tetap belum diketahui; angka ini tidak membuat semua kombinasi meja dianggap valid.

**Estimasi PIC, bukan catatan historis atau statistik terukur:**

- Pengunjung diperkirakan 300 per weekday dan 700 per weekend. Angka ini bukan histori harian aktual; setiap keluaran generator tetap data sintetis.
- Ukuran rombongan yang umum diperkirakan 15–30 orang; PIC juga menyatakan pasti ada rombongan di bawah 15 dan di atas 30 orang. Distribusi probabilitas dan frekuensi ukuran grup belum tersedia dan tidak disimpulkan dari kisaran tersebut.
- Durasi makan diperkirakan 20–30 menit dan pembersihan meja 2–10 menit.
- Persiapan pesanan diperkirakan 5–7 menit saat sepi dan 10–15 menit saat ramai. Titik awal dan akhir pengukurannya belum diketahui. Rombongan besar biasanya menerima makanan secara bertahap.
- No-show diperkirakan sekitar 5%, tetapi belum didukung catatan statistik. Estimasi ini hanya berlaku sebagai skenario untuk booking, bukan walk-in.

### Asumsi implementasi dan parameter yang belum diketahui

- Implementasi masih memakai fallback ukuran grup legacy: normal berpusat 4, simpangan baku 1,2, dibatasi 1–6. Ini bukan distribusi aktual dan tidak mewakili estimasi grup 15–30.
- Bobot numerik kedatangan default masih profil sintetis legacy: bobot per jam dibagi ke slot 30 menit. Profil tersebut bukan bobot PIC; bobot terukur weekday/weekend belum tersedia.
- Okupansi meja masih memakai asumsi legacy 30–60 menit, dengan 10% peluang outlier 61–90 menit. Rentang ini tidak menggantikan estimasi makan 20–30 menit ditambah pembersihan 2–10 menit; pembersihan belum dimodelkan terpisah.
- Default simulator tetap memakai satu meja tunggal berkapasitas 4 atau 6. Engine schema v3 dapat memakai konfigurasi multi-meja eksplisit, tetapi tidak ada konfigurasi operasional yang diaktifkan karena layout dan aturan kombinasi belum diketahui.
- Definisi pengukuran persiapan pesanan, distribusi durasi makan/pembersihan, proporsi booking, pembatalan/reschedule, frekuensi no-show aktual, dan holiday uplift masih belum diketahui.
- Kalender nasional dibaca otomatis dari `shared/data/libur-nasional.json`; tanggal 2027 yang masih perkiraan ditandai `certainty: "estimated"`. Argumen `holiday_dates` eksplisit tetap dapat dipakai untuk mengganti kalender pada `generate(...)`. Flag libur terpisah dari kategori weekday/weekend. Tidak ada uplift permintaan otomatis.

Waktu persiapan pesanan tidak dimodelkan atau dijumlahkan dengan durasi meja. Batas pengukurannya dan kemungkinan tumpang tindih dengan proses lain belum diketahui. Demikian pula, durasi okupansi legacy tidak membedakan waktu makan, pelanggan meninggalkan meja, dan pembersihan.

### Konfigurasi simulator saat ini

#### Alokasi meja multi-resource dan schema output

Output tetap memakai schema v2 secara default. Schema v2 mempertahankan satu meja per grup dan kontrak CSV lama. Schema v3 dipilih eksplisit dengan `--schema-version 3`; validator membaca `simulation_schema_version` dari `calibration.json` dan mempertahankan jalur validasi v1/v2. Schema v4 (`--schema-version 4`) mempertahankan kemampuan alokasi schema v3 dan menambah kolom event makan/pembersihan; schema v1/v2/v3 yang sudah ada tetap dibaca dengan kontrak sebelumnya.

Pada schema v3, satu visit duduk memiliki satu `allocation_id` dan `arrangement_type`: `single_table`, `joined_tables`, atau `split_tables`. `table_usage.csv` berisi satu baris per meja fisik yang dialokasikan; untuk `split_tables`, `guests_assigned_to_table` mencatat pembagian yang jumlahnya harus sama dengan ukuran grup. Baris `joined_tables` tidak membagi tamu ke meja komponen, dan `effective_capacity` harus berasal dari konfigurasi eksplisit, bukan penjumlahan otomatis.

JSON run dapat menyediakan parameter `allocation_configurations`. Setiap konfigurasi multi-meja berisi ID konfigurasi, jenis arrangement, ID meja fisik, dan `effective_capacity`; konfigurasi `split_tables` juga wajib memberi pembagian `group_size` ke `table_guest_counts` untuk setiap ukuran grup yang didukung. Simulator memvalidasi ID meja dan kapasitas, tidak membangkitkan kombinasi meja, dan tidak menyertakan konfigurasi operasional default. Contoh konfigurasi dalam test hanya fixture otomatis.

Schema v4 hanya aktif jika keempat nilai berikut diberikan eksplisit di JSON: `seating_to_meal_start_delay_minutes` (integer non-negatif), `meal_duration_minutes` (20–30), `post_meal_cleaning_delay_minutes` (integer non-negatif), dan `cleaning_duration_minutes` (2–10). Semuanya wajib berprovenance `scenario_assumption`; tidak ada nilai default dan schema v4 ditolak sebelum output dibuat jika salah satu tidak tersedia. Durasi makan dan pembersihan dipilih di dalam rentang estimasi PIC; pilihan tersebut tetap skenario tetap per visit, bukan distribusi durasi PIC. Kedua delay tidak memiliki estimasi PIC dan wajib dipilih eksplisit sebagai asumsi skenario. Memasukkan parameter ini pada schema v2/v3 ditolak agar tidak diam-diam diabaikan.

Pada schema v4, `meal_start_time = seating_start_time + seating_to_meal_start_delay_minutes`; durasi makan dihitung dari `meal_start_time` sampai `meal_end_time`. `cleaning_start_time` terjadi setelah `meal_end_time` ditambah `post_meal_cleaning_delay_minutes`, dan `table_ready_time` sama dengan `cleaning_end_time`. Okupansi meja dimulai saat duduk dan berakhir saat cleaning selesai, sehingga kedua delay serta makan dan cleaning tercakup dalam waktu okupansi. Food preparation tetap `unknown`/tidak aktif: batas awal/akhir pengukuran belum diketahui, tidak ada timestamp persiapan yang dibuat, dan durasinya tidak mengubah okupansi meja.

#### Konfigurasi JSON per-run dan provenance

Simulator menerima file JSON opsional melalui `--config-file`. Versi format saat ini adalah `1`; setiap parameter yang dicantumkan harus memiliki `value`, `provenance`, dan `note`, dengan `unit` opsional. Nilai parameter efektif dicatat di `run_configuration.parameters` pada `calibration.json`, beserta `source` (`configuration_file`, `cli`, `application_default`, atau `python_api`) dan kategori provenance. Sumber menjelaskan dari mana nilai runtime berasal; kategori provenance menjelaskan kualitas/basis informasinya. Keduanya tidak boleh disimpulkan hanya dari kesamaan angka.

Jika JSON digunakan, semua flag CLI yang mengubah parameter simulasi harus dihilangkan. Kombinasi `--config-file` dengan `--seed`, target pengunjung, `--demand-multiplier`, `--arrival-peakiness`, parameter ukuran grup, booking/no-show, atau durasi okupansi ditolak dengan pesan kesalahan; nilai flag tidak akan diabaikan diam-diam. `--days` dan `--output` tetap boleh diberikan bersama JSON. Tanpa JSON, flag parameter yang eksplisit bersumber `cli`, sedangkan yang tidak diberikan bersumber `application_default`. Tanpa flag CLI maupun JSON, generator mempertahankan default legacy.

Parameter yang tidak dicantumkan dalam JSON memakai default aplikasi dan provenance default yang tercatat untuk parameter tersebut. Entri dengan provenance `unknown` wajib memiliki `value: null`, tidak mengubah nilai runtime, dan dicatat pada `unknown_parameters_not_used`; apabila parameter itu memiliki nilai default yang memang dijalankan, nilai runtime tersebut tetap dicatat terpisah sebagai `application_default`. Parameter yang tidak dikenal dan konflik kombinasi konfigurasi ditolak sebelum simulasi dan sebelum file output dibuat.

Kategori provenance yang diterima:

- `PIC_fact`: fakta operasional yang dilaporkan.
- `PIC_estimate`: estimasi PIC, bukan histori atau statistik terukur.
- `legacy_assumption`: perilaku/default simulator lama.
- `scenario_assumption`: nilai eksperimen sintetis yang dipilih untuk run tersebut.
- `unknown`: nilai belum tersedia; gunakan `null`, tidak digunakan dalam simulasi.

Parameter yang didukung JSON adalah:

| Parameter | Bentuk/nilai | Unit |
|---|---|---|
| `seed` | bilangan bulat non-negatif | — |
| `weekday_visitors`, `weekend_visitors` | bilangan bulat non-negatif | pengunjung/hari |
| `demand_multiplier`, `arrival_peakiness` | angka terbatas, lebih dari 0 | tanpa dimensi |
| `weekday_arrival_profile`, `weekend_arrival_profile` | `legacy` atau `scenario`; opsional bila profil dapat diinferensikan dari bobot | nama profil |
| `weekday_arrival_weights`, `weekend_arrival_weights` | 18 angka non-negatif, jumlah lebih dari 0 | bobot per slot 30 menit |
| `legacy_group_size_max` | bilangan bulat 1–6 | orang/grup |
| `legacy_group_size_mean`, `legacy_group_size_std` | angka positif | orang/grup |
| `group_size_probabilities` | array `{ "size": integer, "probability": number }`; ukuran 1–30 dan probabilitas berjumlah 1 | orang/grup dan probabilitas |
| `weekday_booking_proportion`, `outlier_probability` | angka 0–1 | proporsi |
| `no_show_probability` | angka 0 sampai kurang dari 1 | proporsi booking |
| `main_occupancy_minutes`, `outlier_occupancy_minutes` | array dua bilangan bulat `[min, max]`; rentang outlier harus setelah rentang utama | menit |
| `allocation_configurations` | array konfigurasi resource meja eksplisit; split harus memiliki pembagian tamu per ukuran grup | konfigurasi meja |
| `meal_duration_minutes` | integer 20–30; schema v4 saja, provenance harus `scenario_assumption` | menit |
| `seating_to_meal_start_delay_minutes` | integer non-negatif; schema v4 saja, wajib eksplisit, provenance harus `scenario_assumption` | menit |
| `cleaning_duration_minutes` | integer 2–10; schema v4 saja, provenance harus `scenario_assumption` | menit |
| `post_meal_cleaning_delay_minutes` | integer non-negatif; schema v4 saja, provenance harus `scenario_assumption` | menit |
| `food_preparation_duration_minutes` | harus unresolved (`value: null`, provenance `unknown`); tidak digunakan | menit |

Nilai bobot yang diberikan tetap profil skenario, bukan bobot operasional terukur. Parameter okupansi tetap menggunakan semantik legacy pada schema v2/v3. Konfigurasi multi-meja hanya dipakai jika diberikan eksplisit untuk schema v3/v4; simulator tidak menyediakan layout operasional default. Pemisahan makan/pembersihan tersedia hanya pada schema v4 dengan skenario durasi tetap eksplisit. Food preparation, reschedule, cancellation, staggered serving, dan holiday uplift numerik tetap tidak digunakan.

`weekday_arrival_profile` dan `weekend_arrival_profile` dipilih secara terpisah. Profil `legacy` mempertahankan bobot sintetis lama sebagai baseline pembanding. Profil `scenario` harus disertai bobot untuk hari yang bersangkutan dan provenance `scenario_assumption`; konfigurasi JSON tidak menerima bobot skenario yang dilabeli sebagai fakta PIC. Bila selector tidak diberikan, bobot yang sama persis dengan baseline dikenali sebagai `legacy`; bobot eksplisit lain dikenali sebagai `scenario`. Belum tersedia bobot numerik PIC untuk salah satu profil, sehingga pemilihan `scenario` tidak otomatis mewakili jendela ramai dan tidak memperoleh bobot bawaan buatan.

`demand_multiplier` mengubah ekspektasi jumlah grup yang dibangkitkan dari target pengunjung, ukuran grup ekspektasian, dan faktor kehadiran. Ia tidak mengubah probabilitas waktu kedatangan. Secara terpisah, `arrival_peakiness` mengubah konsentrasi relatif bobot profil, dengan formula `p_i = w_i^k / sum(w_j^k)`, di mana `w_i` adalah bobot awal slot, `k` adalah `arrival_peakiness`, dan `p_i` adalah probabilitas efektif ternormalisasi. Jadi target 300/700 tetap estimasi ekspektasi pengunjung PIC, bukan realisasi harian; jumlah grup juga tetap bergantung pada asumsi/distribusi ukuran grup.

Contoh berikut adalah **contoh skenario sintetis**, bukan data operasional aktual atau distribusi grup aktual. Jalankan tanpa flag simulasi lain; hanya `--days` dan `--output` yang dapat digabung dengan `--config-file`:

```json
{
  "version": 1,
  "parameters": {
    "seed": {
      "value": 2026,
      "unit": null,
      "provenance": "scenario_assumption",
      "note": "Seed untuk mengulang skenario sintetis ini."
    },
    "weekday_visitors": {
      "value": 40,
      "unit": "visitors/day",
      "provenance": "scenario_assumption",
      "note": "Target skenario, bukan estimasi PIC."
    },
    "weekend_visitors": {
      "value": 80,
      "unit": "visitors/day",
      "provenance": "scenario_assumption",
      "note": "Target skenario, bukan estimasi PIC."
    },
    "group_size_probabilities": {
      "value": [
        {"size": 4, "probability": 1.0}
      ],
      "unit": "people/group and probability",
      "provenance": "scenario_assumption",
      "note": "Nilai contoh untuk menguji konfigurasi; bukan frekuensi grup aktual."
    }
  }
}
```

Simpan contoh JSON, misalnya sebagai `contoh_config.json`, lalu jalankan dengan direktori output eksperimen baru:

```powershell
py -3 ml\scripts\simulasi_antrean.py --days 2 --output ml\data\sintetis\contoh_config_v1 --config-file contoh_config.json
```

`--config-file` tidak digabungkan dengan flag parameter simulasi: jika keduanya diberikan, CLI berhenti dengan error alih-alih memilih pemenang presedensi. `--days` dan `--output` tetap menjadi argumen CLI. Konfigurasi dan semua nilai efektif beserta sumber serta provenance dicatat di `run_configuration` pada `calibration.json`. Daftar parameter operasional yang belum diketahui juga dicatat sebagai `unknown` dan `used_in_simulation=false`. Konfigurasi invalid ditolak sebelum RNG dan loop simulasi, serta sebelum file output dibuat. Tanpa `--config-file`, nilai CLI eksplisit dicatat dengan sumber `cli`, dan nilai yang tidak diberikan dengan `application_default`.

- `SimulationConfig.weekday_booking_proportion` adalah proporsi booking **skenario**, bukan angka PIC. Nilai default 0 berarti skenario netral tanpa booking, bukan klaim bahwa restoran tidak menerima booking. Atur eksplisit untuk eksperimen booking; weekend selalu walk-in.
- Target default 300/700 diperlakukan sebagai ekspektasi pengunjung hadir berdasarkan estimasi PIC; jumlah sintetis aktual per hari bervariasi. Metadata `visitor_target_source` memberi label estimasi PIC untuk nilai default dan label skenario pemanggil jika target diganti.
- `SimulationConfig.no_show_probability` (CLI `--no-show-proportion`) default 5% dan hanya diterapkan ke booking. Ini estimasi PIC sementara, bukan statistik aktual. Walk-in tidak terkena booking no-show.
- Rata-rata grup yang dipakai dalam perhitungan demand dihitung dari distribusi ukuran yang dipilih. Ekspektasi grup per hari adalah `target_pengunjung * demand_multiplier / (rata_rata_ukuran_grup * faktor_kehadiran)`, dengan faktor kehadiran weekday `1 - weekday_booking_proportion * no_show_probability` dan weekend `1`.
- Distribusi ukuran grup eksplisit dapat diberikan melalui `SimulationConfig.group_size_probabilities` atau opsi CLI `--group-size-probability SIZE:PROBABILITY` berulang. Probabilitas tersebut adalah parameter skenario, bukan frekuensi PIC. Tidak ada distribusi aktual yang ditetapkan.
- Jika distribusi eksplisit tidak diberikan, fallback legacy (normal berpusat 4, simpangan baku 1,2, dibatasi 1–6) tetap dipakai demi kompatibilitas; fallback itu bukan distribusi ukuran grup aktual.
- Durasi okupansi default legacy untuk eksperimen: utama 30–60 menit, outlier 61–90 menit, proporsi awal outlier 10%. Metadata membedakan default ini dari rentang efektif jika konfigurasi menggantinya. Rentang tersebut **bukan** data durasi operasional PIC. Nilai integer saat ini disampling uniform di dalam rentang; bentuk distribusi itu juga asumsi implementasi.
- Proporsi outlier tersimpan pada `SimulationConfig`; skenario sensitivitas tersedia sebagai 5%, 10%, dan 15%. `--outlier-proportion` dapat mengganti skenario tanpa mengubah kode. Seed generator okupansi terpisah dari seed kedatangan, sehingga kunjungan dengan seed dan parameter demand sama memakai random draw durasi yang sama pada proporsi outlier berbeda.
- `table_available_time` adalah waktu pelepasan resource menurut durasi okupansi model. Ia bukan timestamp PIC tentang pelanggan selesai makan atau benar-benar meninggalkan meja.
- Profil kedatangan weekday/weekend dipilih dan dicatat terpisah. Default keduanya adalah bobot sintetis legacy yang sama; informasi PIC tentang weekday 11:30–13:00 dan weekend ramai mulai sekitar 09:30 hingga mendekati tutup dengan puncak tengah hari hanya bersifat kualitatif, bukan bobot slot.
- `demand_multiplier` mengubah skala demand/grup ekspektasian; `arrival_peakiness` hanya mengubah konsentrasi relatif distribusi waktu melalui `p_i = w_i^k / sum(w_j^k)`. Keduanya tidak saling menggantikan.
- Probabilitas distribusi grup harus berjumlah 1 dalam toleransi sampler (akar epsilon float64); nilai yang diterima dinormalisasi. Bobot kedatangan dinormalisasi secara numerik stabil, dan `arrival_peakiness` harus finite serta positif. Batas teknis satu juta ekspektasi grup per run dan batas representasi durasi/timestamp adalah guard komputasi, bukan parameter operasional atau fakta PIC.
- Metadata mencatat estimasi PIC 300/700, jendela ramai kualitatif, serta `synthetic_data=true`. `daily_visitors.csv` dan semua keluaran simulator adalah data sintetis, bukan catatan historis.
- Penggabungan meja tidak diaktifkan. Kapasitas agregat wawancara tidak berarti simulator memiliki layout aktual; resource tetap berkapasitas 4 atau 6 dan grup yang tidak muat tetap antre/tidak terlayani.

Kedatangan dibuat dalam rentang `[09:00, 18:00)`; 17:59 masih dapat diterima, tepat 18:00 tidak. Event layanan tetap berjalan sampai resource meja tersedia kembali, termasuk setelah tutup. `--arrival-peakiness` hanya mengubah profil sintetis lama; ia tidak menetapkan persentase tambahan saat libur atau jendela ramai.

Jika demand yang diatur membuat antrean belum selesai sebelum tengah malam atau sebelum pembukaan berikutnya, generator menolak menyimpan dataset daripada mereset meja atau membuat timestamp tidak kronologis.

### Perlindungan publikasi output

Generator memeriksa tujuh target output sebelum inisialisasi RNG dan menolak run jika salah satunya sudah ada. Setelah simulasi dan metadata selesai dibentuk, kelima CSV serta dua JSON ditulis dan ditutup di direktori staging sementara yang berada di dalam direktori output (filesystem yang sama). Publikasi baru dimulai setelah seluruh file staging berhasil disiapkan.

Setiap file dipublikasikan dengan pembuatan hard link yang gagal jika nama target sudah ada, sehingga file lama tidak diganti. Jika publikasi salah satu file gagal, generator membandingkan target dengan file staging dan menghapus hanya target baru yang merupakan hard link milik run tersebut. File lama tidak disentuh; staging dibersihkan setelah sukses maupun gagal. Jika rollback sendiri mengalami kegagalan I/O, error tersebut dilaporkan secara eksplisit.

Publikasi tujuh file **bukan satu operasi atomik filesystem**: konsumen lain mungkin melihat sebagian file selama publikasi berlangsung, dan penghentian paksa atau kegagalan filesystem dapat terjadi sebelum rollback selesai. Staging dan rollback mengurangi risiko output setengah jadi saat error yang dapat ditangani, tetapi bukan jaminan transaksi filesystem sempurna. Nama dan schema tujuh file tidak berubah.

## Dataset dan arti pengukuran per jam

Dataset disimpan di `ml/data/sintetis/`:

- `visits.csv`: satu baris untuk tiap grup terjadwal; no-show booking juga tercatat. Kolom `visit_type` berisi `booking` atau `walk_in`. Schema v2 menambahkan `is_national_holiday`, `occupancy_duration_class`, dan `visit_type`; schema v2 tidak menulis kolom legacy `seating_duration_minutes` dan `departure_time`. Kolom `table_occupancy_duration_minutes` dan `table_available_time` hanya terisi jika grup mendapat meja.
- `queue.csv`: hanya grup hadir yang benar-benar harus mengantre. Grup yang langsung duduk tidak mendapat baris antrean. Karena itu jumlah baris antrean wajar lebih kecil daripada jumlah kunjungan. Schema v2 menambahkan `is_national_holiday`.
- `table_usage.csv`: satu baris untuk setiap kunjungan yang duduk; rentang `occupancy_start_time` sampai `occupancy_end_time` adalah okupansi yang dimodelkan.
- `hourly_summary.csv`: metrik antrean dan meja per jam. Schema v2 menambahkan `day_type` dan `is_national_holiday`.
- `daily_visitors.csv`: satu baris per tanggal simulasi, termasuk tanggal tanpa grup yang hadir. Kolomnya `date`, `day_of_week`, `is_weekend`, `is_national_holiday`, `total_groups`, dan `total_visitors`. `day_of_week` memakai indeks Senin=0 sampai Minggu=6.
- `calibration.json`, `daily_peaks.json`, `validation.json`: kalibrasi, puncak harian, dan hasil integritas. `validation.json` merupakan keluaran validator, bukan salah satu dari tujuh file yang dipublikasikan generator.

Generator saat ini adalah sumber kebenaran untuk schema v2. Perubahan schema tidak berarti kolom lama di `visits.csv` dipertahankan: `seating_duration_minutes` dan `departure_time` tidak ditulis oleh v2. Kolom inti antrean yang dipakai training tetap tersedia, tetapi `queue.csv` v2 menambah `is_national_holiday`; demikian juga `hourly_summary.csv` menambah `day_type` dan `is_national_holiday`. Jadi, kolom inti training kompatibel secara struktural, sedangkan keseluruhan schema CSV mengalami perubahan.

Kunjungan yang sudah hadir tetapi tidak bisa duduk dicatat di `queue.csv` dengan `queue_status=belum_duduk_akhir_simulasi` dan target waktu tunggu kosong. Ini termasuk grup yang tidak muat di satu meja; generator tidak menyatakan grup tersebut telah duduk dan tidak menjatuhkannya diam-diam. CSV kosong tetap memiliki header.

### Target pengunjung harian sintetis

`total_visitors` adalah jumlah `group_size` pada semua baris `visits.csv` bertanggal sama dengan `attendance_status=attended`. `total_groups` menghitung baris grup hadir yang sama. No-show booking dikecualikan. Grup yang hadir tetap dihitung walaupun belum mendapat meja; agregasi tidak memakai `queue.csv`, `table_usage.csv`, atau jumlah sesi duduk sebagai sumber target. `visit_date` adalah tanggal simulasi lokal Asia/Jakarta; `date` pada dataset harian memakai tanggal yang sama.

Dataset ini diturunkan dari rombongan simulasi yang sama, bukan dibuat dari target pengunjung harian terpisah. Tanggal tanpa rombongan hadir tetap tercatat dengan `total_groups=0` dan `total_visitors=0`. Flag akhir pekan diturunkan dari tanggal, sedangkan flag libur berasal dari kalender bersama secara default atau dari `holiday_dates` yang diberikan eksplisit. Libur nasional tidak mengubah kategori weekday/weekend. Tidak ada faktor kenaikan libur yang diterapkan.

Seluruh isi adalah **data sintetis**, bukan histori aktual restoran. Target 300/700 adalah ekspektasi hadir berdasarkan estimasi PIC; variasi sampling membuat jumlah harian aktual berbeda. Metadata `calibration.json` memberi label sintetis untuk keluaran generator, dan metadata dataset harian juga memiliki `synthetic_data=true`. No-show diterapkan hanya pada booking weekday. Karena proporsi booking dan frekuensi no-show belum diketahui, keduanya tidak boleh dibaca sebagai fakta operasional. Estimasi ukuran rombongan 15–30 tidak menetapkan distribusi probabilitas; fallback legacy 1–6 hanya dipertahankan demi kompatibilitas. Kapasitas meja gabungan belum disimulasikan karena layout dan aturan kombinasi belum tersedia.

Generator mencatat grup yang hadir tetapi belum duduk dalam `visits.csv` dan `queue.csv`; `daily_visitors.csv` tetap menghitungnya. Validator menghitung ulang target langsung dari `visits.csv`, memeriksa tanggal simulasi lengkap, flag hari/libur, nilai nol, serta jumlah grup dan orang. Metadata kalibrasi menyimpan sumber agregasi, seed, konfigurasi ukuran grup dan penanda sintetis.

Untuk menghindari penimpaan dataset lama, tulis eksperimen baru ke direktori terpisah yang belum berisi data:

```powershell
py -3 ml\scripts\simulasi_antrean.py --days 120 --seed 2026 --schema-version 3 --weekday-booking-proportion 0.2 --group-size-probability 4:0.4 --group-size-probability 10:0.5 --group-size-probability 20:0.1 --output ml\data\sintetis\eksperimen_operasional_v2
py -3 ml\scripts\validasi_sintetis.py --data ml\data\sintetis\eksperimen_operasional_v2
py -3 -c "import pandas as pd; d=pd.read_csv(r'ml\data\sintetis\eksperimen_operasional_v2\daily_visitors.csv'); print(d[['date','total_groups','total_visitors']].head())"
```

Proporsi 4:0.4, 10:0.5, dan 20:0.1 serta ukuran grup pada contoh CLI di atas hanya parameter skenario sintetis; bukan frekuensi PIC atau distribusi aktual 15–30 orang. Contoh memilih schema v3 agar ukuran grup tersebut dapat direpresentasikan, tetapi **tidak menyediakan `allocation_configurations`**. Dengan demikian, yang dapat duduk hanya grup yang muat pada satu meja; pada kapasitas meja tunggal saat ini (4 atau 6), grup berukuran 10 dan 20 ditandai tidak kompatibel dan tidak dapat dilayani. Schema v3 tidak menggabungkan meja secara otomatis. Melayani grup yang lebih besar memerlukan konfigurasi multi-meja eksplisit dan tervalidasi; contoh ini bukan klaim bahwa pengaturan tersebut tersedia secara operasional. `validasi_sintetis.py` menulis `validation.json` ke direktori yang diperiksa. Untuk kompatibilitas, `queue.csv` dan `hourly_summary.csv` mempertahankan kolom training yang sudah digunakan; `latih_model.py` tidak memakai `visit_type` dari `visits.csv`.

Pada `hourly_summary.csv`, `queue_length` adalah alias untuk puncak grup menunggu selama jam tersebut. Kolom `queue_length_start` dan `queue_length_end` adalah jumlah tepat sebelum event pada batas jam; `queue_length_peak` adalah nilai maksimum setelah setiap transisi selama jam tersebut. Kolom guests mengikuti definisi yang sama. `available_tables_start/end` dan `occupied_tables_start/end` adalah snapshot pada batas jam. `arriving_groups/guests` menghitung grup yang hadir; `groups_seated`, rata-rata tunggu, dan maksimum tunggu menghitung grup yang benar-benar duduk dalam jam itu (termasuk tunggu nol untuk duduk langsung). Maksimum tunggu harian hanya memakai antrean selesai; observasi belum duduk menyimpan waktu tunggu kosong.

Validator membandingkan `calibration.json.peak_queue_groups` dan `peak_queue_guests` dengan maksimum kolom puncak pada `hourly_summary.csv`. Validator tidak membaca atau membandingkan `daily_peaks.json` secara langsung; kesetaraan puncak lintas ketiga file tersebut belum dibuktikan secara otomatis.

## Validasi dan eksperimen sensitivitas

Test simulator menulis hanya ke direktori sementara pytest. Untuk eksperimen sensitivitas, gunakan seed dan target yang sama serta direktori output berbeda. Proporsi booking dan probabilitas no-show adalah skenario; default booking 0% dipilih agar frekuensi booking yang belum diketahui tidak diada-adakan.

Target 300/700 dan no-show booking 5% adalah estimasi PIC, bukan histori aktual atau statistik terukur. Angka 5% hanya berlaku untuk booking. Proporsi booking, distribusi ukuran rombongan 15–30, dan bobot kedatangan per interval masih belum diketahui; fallback grup 1–6 dan bobot kedatangan default adalah asumsi legacy. Simulator membaca `shared/data/libur-nasional.json` otomatis; pemanggilan Python `generate(..., holiday_dates=...)` tetap dapat memasok daftar eksplisit sebagai pengganti kalender bersama. Sumber tanggal disimpan pada `calibration.json.assumptions.holiday_dates_source`, dan tanggal aktif dicatat pada `national_holiday_dates`. Tanggal 2027 yang ditandai `estimated` belum resmi dan harus dicocokkan dengan SKB 2027. Tidak ada holiday uplift otomatis karena nilainya belum diketahui. Cuti bersama tidak otomatis dianggap libur nasional.

Kolom inti pada `queue.csv` dan `hourly_summary.csv` yang dibaca training tetap tersedia; ini bukan berarti schema lengkap kedua file tidak berubah. Selain perubahan schema v2 yang dijelaskan di atas, target wait-time/crowd forecast, API, model, dan laporan tidak diubah. Perubahan ini **tidak** meregenerasi dataset yang sudah ada dan tidak menjalankan `latih_model.py`. Gunakan output baru hanya di direktori eksperimen terpisah; model lama tetap berasal dari data/skenario sebelumnya.

Training waktu tunggu saat ini menggunakan baris antrean selesai yang waktu tunggunya sama dengan selisih timestamp. Split memakai urutan tanggal. Fitur model tersimpan saat ini adalah ukuran grup, jam, jumlah grup/orang di depan, meja kosong/terisi, dan weekend. Model kepadatan memakai jam, indeks hari dalam minggu, dan flag weekend. Kedua model belum memakai flag libur, rincian kapasitas meja, atau konfigurasi durasi okupansi baru. Kode training, endpoint, dan kontrak API tidak diubah pada tahap ini.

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
