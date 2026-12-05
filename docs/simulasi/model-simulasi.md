# Model Simulasi "Bagaimana Jika"

> Mesin: `antrean-kejadian-v1` · Dipakai `POST /ai/simulate` · Kalibrasi: 118 hari `ml/data/sintetis/visits.csv`
> Pemilik endpoint menurut kontrak: Devario · Rujukan yang mengikat: [`kontrak-api.md` bagian K nomor 7](../kontrak-api.md)

Dokumen ini menjelaskan cara kerja mesin simulasi, dari mana angkanya, dan batas yang perlu
diketahui saat angka itu dipakai untuk keputusan.

## 1. Untuk siapa dokumen ini

Devario memakai bagian 3, 5, dan 6 saat mengubah atau menyetel ulang mesin. Juanda memakai
bagian 9 saat perlu membangkitkan ulang kalibrasi. Farrel hanya perlu bagian 7 untuk tahu arti
tiap field yang ditampilkan.

## 2. Masalah yang diselesaikan

Versi sebelumnya memakai dua konstanta di dalam kode:

```python
tunggu_awal, antre_awal = 28, 14  # angka contoh kondisi sekarang
```

Angka 28 dan 14 tidak berasal dari data. Rumus itu juga hanya memakai `jumlah_meja`, sehingga
menambah 3 meja berkapasitas 4 dan menambah 3 meja berkapasitas 6 menghasilkan jawaban yang
sama persis.

Data kunjungan menunjukkan 34,1% grup berukuran lebih dari 4 orang, sedangkan hanya 6 dari 27
meja berkapasitas 6. Meja kapasitas 4 tidak bisa menampung grup sebesar itu, berapa pun jumlah
yang ditambah. Dengan 27 meja yang semuanya berkapasitas 4, rata-rata tunggu pada Selasa
melesat dari 0,2 menit menjadi 132,9 menit. Simulasi yang tidak membedakan kapasitas meja tidak
bisa dipakai untuk memutuskan pembelian meja.

## 3. Cara kerjanya

Satu hari dibangkitkan dari kalibrasi, lalu dijalankan sebagai antrean kejadian:

1. **Kedatangan.** Sebanyak `grup_per_hari` grup muncul pada menit acak, mengikuti profil jam
   kedatangan hasil pengukuran. Pukul 13.00–14.00 menyumbang 37,4% kedatangan hari biasa,
   sementara akhir pekan paling ramai pada 13.00 dengan 19,2%.
2. **Ukuran grup.** Tiap grup mengambil ukuran dari sebaran yang diukur, bukan rata-ratanya.
3. **Lama duduk.** Tiap grup mengambil durasi dari 19 kuantil hasil pengukuran.
4. **Pemilihan meja.** Grup memilih meja paling awal bebas yang muat. Grup 5 orang tidak bisa
   memakai meja kapasitas 4. Kalau tidak ada meja yang muat, grup menunggu.
5. **Jeda bersih.** Meja baru dianggap bebas `jeda_bersih_meja_menit` setelah grup pergi.
6. **Ulangan.** Langkah 1–5 diulang `ulangan` kali dengan benih berbeda, lalu dirata-ratakan.
7. **Keluaran.** Rata-rata tunggu seluruh grup dan panjang antrean terpanjang.

Langkah 1–7 dijalankan dua kali: sekali dengan kondisi sekarang, sekali dengan meja ditambah
dan pengunjung dinaikkan.

### Dua hal yang menjaga perbandingan tetap sah

**Kedatangan identik antar skenario.** Benih acak hanya diturunkan dari tanggal, kenaikan
pengunjung, dan nomor ulangan. Susunan meja tidak ikut menjadi benih. Tanpa aturan ini, tiap
skenario mengundi populasi kedatangan yang berbeda, sehingga selisih hasil bisa berasal dari
undian dan bukan dari meja tambahan. Sifat ini dikunci
`test_menambah_meja_tidak_boleh_menaikkan_tunggu`.

**Permintaan yang sama menghasilkan angka yang sama.** Benih diturunkan dengan blake2b dari isi
permintaan, bukan `hash()` bawaan Python yang berubah tiap proses.

## 4. Kalibrasi

| Hal | Nilai |
|---|---|
| Sumber | `ml/data/sintetis/visits.csv`, kolom `attendance_status = attended` |
| Baris dipakai | 12.524 kunjungan hadir, 118 hari setelah hari libur dikeluarkan, 1 Agustus sampai 28 November 2026 |
| Berkas keluaran | `ml/service/data/simulasi/kalibrasi_simulasi.json`, 2.836 byte |
| Isi | profil jam, sebaran ukuran grup, 19 kuantil lama duduk, komposisi meja, dua parameter pilihan |
| Butuh pandas | hanya saat kalibrasi dibangkitkan, tidak saat melayani |
| Pembangkit | `ml/scripts/kalibrasi_simulasi.py` dan `ml/scripts/pilih_parameter_simulasi.py` |

Kalibrasi dibangkitkan dari dataset yang ikut repo, jadi setiap angka di dokumen ini bisa
diulang oleh siapa pun tanpa berkas di luar repo. Layanan hanya membaca JSON kecil itu; tidak
ada CSV dan tidak ada pandas saat melayani.

Profil yang keluar dari data:

| Jenis hari | Grup per hari | Rata lama duduk | Rata orang per grup | Puncak kedatangan |
|---|---|---|---|---|
| hari biasa | 76,43 | 45,0 menit | 3,97 | 14.00 (18,9%) |
| akhir pekan | 172,43 | 45,0 menit | 4,00 | 13.00 (19,2%) |

## 5. Protokol validasi

Protokol ditetapkan sebelum holdout dihitung:

- 80% hari pertama untuk kalibrasi (94 hari, sampai 4 November 2026), 20% terakhir untuk uji
  (24 hari, 5–28 November 2026). Hari libur nasional dikeluarkan dari keduanya, karena libur
  diprediksi lewat profil akhir pekan dan tidak ada hari libur di data yang berperilaku begitu.
- Dua parameter bebas dipilih pada satu grid di data latih saja: `jeda_bersih_meja_menit` 0–8
  dan `ulangan` 1, 3, 5, 7. Skornya rata-rata MAE hari biasa dan akhir pekan.
- Terpilih **jeda 0 menit dan 5 ulangan**.
- Holdout dihitung sekali dengan parameter itu. Kalibrasi final dibangun dari seluruh 120 hari
  dengan parameter yang sama.

Nilai 3 menit dan 7 ulangan yang dipakai versi sebelumnya tidak diwarisi, karena keduanya
dipilih dari `kunjungan.csv` yang tidak ikut repo. Grid lengkap tercetak setiap kali
`ml/scripts/pilih_parameter_simulasi.py` dijalankan.

## 6. Hasil holdout

Pembanding: rata-rata menit antre harian, dihitung dari `seating_start_time` dikurangi
`arrival_time`, dengan grup yang tidak pernah antre dihitung 0 menit. Populasi disamakan antara
simulasi dan kenyataan.

| Jenis hari | Hari uji | Simulasi | Nyata | Galat | MAE | Simpangan harian data |
|---|---|---|---|---|---|---|
| hari biasa | 17 | 0,18 | 0,29 | −0,11 | 0,29 | 0,40 |
| akhir pekan | 7 | 12,66 | 17,50 | −4,84 | 9,49 | 11,17 |

Kolom terakhir adalah simpangan baku nilai harian di hari uji. Itu pembanding yang dipakai:
model yang MAE-nya lebih besar dari simpangan harian data sendiri tidak lebih berguna daripada
menebak nilai rata-rata. Kedua jenis hari masih di bawah ambang itu.

Catatan untuk pembacaan angka:

- Hari biasa hampir tidak berantre di data (rata-rata 0,29 menit). Di wilayah itu model praktis
  menjawab "tidak ada antrean", dan MAE 0,30 menit berarti selisih di bawah satu menit.
- Akhir pekan **under-predict 4,84 menit**. Sebabnya ada di data uji, bukan di model: tujuh hari
  uji akhir pekan berisi hari yang jauh lebih padat daripada hari latih. Pada 14 November 2026
  tercatat 214 grup dengan tunggu rata-rata 39,8 menit, sedangkan rata-rata hari latih 11,8
  menit. Holdout tidak dipakai memilih ulang parameter, jadi angka ini diterima apa adanya.
- `ulangan` menstabilkan jawaban, bukan menaikkan akurasi. Klaim yang benar: 5 ulangan membuat
  jawaban tidak bergantung pada satu undian.

## 7. Hasil skenario

Kondisi yang dipakai: 27 meja, 120 kursi, lama duduk 45 menit, 3,98 orang per grup.

**Selasa 24 November 2026 (hari biasa)**

| Skenario | Rata tunggu | Antrean terpanjang |
|---|---|---|
| sekarang | 0 menit | 2 grup |
| +3 meja | 0 menit | 1 grup |
| pengunjung +20% | 1 menit | 6 grup |
| +3 meja, pengunjung +20% | 0 menit | 3 grup |

**Sabtu 28 November 2026 (akhir pekan)**

| Skenario | Rata tunggu | Antrean terpanjang |
|---|---|---|
| sekarang | 15 menit | 50 grup |
| +3 meja | 8 menit | 39 grup |
| pengunjung +20% | 22 menit | 77 grup |
| +3 meja, pengunjung +20% | 13 menit | 62 grup |

Pada hari biasa, antrean memang hampir tidak ada, sehingga semua skenario bernilai nol sampai
satu menit. Pada akhir pekan, tiga meja tambahan menurunkan tunggu dari 15 ke 8 menit,
sementara kenaikan pengunjung 20% menaikkannya ke 22 menit.

`antrean_terpanjang` adalah rata-rata dari `ulangan` hari, bukan puncak satu hari terburuk.

### Kapasitas meja menentukan, bukan hanya jumlah

Perbandingan dengan jumlah meja dan total kursi yang sama, hanya komposisinya berbeda:

| Susunan meja | Tunggu Selasa | Tunggu Sabtu |
|---|---|---|
| 21 meja 4 kursi + 6 meja 6 kursi (seperti repo) | 0,2 menit | 14,7 menit |
| 27 meja 4 kursi (108 kursi) | 132,9 menit | 360,4 menit |
| 20 meja 6 kursi (120 kursi) | 0,0 menit | 14,1 menit |

Baris kedua menunjukkan batas data, bukan kesalahan hitung: 34,1% grup berukuran lebih dari
4 orang, sementara di data tidak ada satu pun grup di atas 6 orang. Susunan yang seluruhnya
4 kursi membuat kelompok itu tidak pernah mendapat meja.

## 8. Batas yang perlu diketahui

- **Kalibrasi memakai data sintetis**, bukan transaksi restoran sebenarnya. Yang terbukti: mesin
  mereproduksi pola data yang diberikan dan membedakan kapasitas meja. Bukan bukti bahwa
  angkanya tepat untuk Warung Pengkolan Jati.
- **Ukuran grup berhenti di 6 orang.** `info-pic.md` mencatat rombongan 4–10 orang, sering lebih
  dari 6, terbesar sekitar 20, dan gabung meja sampai 30 orang. Dataset hanya mengenal 1–6 orang
  dengan satu meja per grup, jadi model ini tidak memodelkan gabung meja. Angka untuk rombongan
  besar tidak berlaku.
- **Lama duduk 45 menit adalah sifat dataset.** Generator memakai `service_duration_minutes`
  30–60 dengan rata-rata 45. Angka ini bukan hasil pengukuran restoran.
- **Tanggal libur nasional diperlakukan sebagai akhir pekan.** Dasarnya keputusan operasional,
  bukan temuan data: fitur ini dipakai untuk mengira-ngira hari libur juga, dan pola kunjungan
  rumah makan pada libur nasional lebih dekat ke akhir pekan karena keluarga datang berombongan.
  Dataset sintetis tidak bisa menguatkan atau membantah ini: di data, 2026-08-17 berisi 70 grup
  dan 2026-08-25 berisi 75 grup seperti hari kerja, tetapi generatornya menulis
  `holiday_uplift: unknown` sehingga keramaian libur tidak pernah dimodelkan. Karena itu dua
  hari itu dikeluarkan dari hitungan profil, dan prediksinya memakai profil akhir pekan.
  Konsekuensinya: ramalan untuk hari libur cenderung **melebih-lebihkan**, karena profil akhir
  pekan berisi 172 grup/hari sedangkan hari libur di data hanya 70–75 grup. Kalau nanti restoran
  punya data libur sungguhan, bangun profil `hari_libur` tersendiri dan ganti pemetaan ini.
- **Belum ada hari libur di data uji**, jadi perilaku ini tidak terverifikasi oleh holdout.
  Angka akurasi di bagian 6 berlaku untuk hari kerja dan akhir pekan, bukan untuk hari libur.
- **Akhir pekan hanya 7 hari uji** dengan galat −4,84 menit. Angka itu dipakai apa adanya.
- **`antrean_terpanjang` dihitung dalam grup, bukan orang.**
- **Meja tambahan dianggap berkapasitas 4.** Kontrak `Skenario` hanya punya `tambah_meja`.
  Kalau kapasitas meja baru perlu diatur, `docs/kontrak-api.md` harus diubah lebih dulu, baru
  mesin ini.
- **Waktu jawaban** bertambah sebanding `ulangan`: 5 ulangan berarti 5 kali simulasi satu hari
  per sisi. Batas kontrak 15 detik.
- **Skenario ekstrem menghasilkan angka yang sah secara model tetapi tidak berguna sebagai
  prediksi.** Susunan yang seluruhnya meja 4 kursi membuat seluruh grup di atas 4 orang menunggu
  sampai tutup. Perilaku ini benar dari model, bukan kesalahan hitung.
- **Di luar rentang kontrak** (`tambah_meja` −27..50, `kenaikan_pengunjung_persen` −90..300)
  perilaku mesin tidak diuji dan tidak dijamin.

## 9. Merawat model

Kalibrasi dibangkitkan ulang kalau `ml/data/sintetis/visits.csv` berubah, kalau komposisi meja
di lapangan berubah, atau kalau ada bukti baru soal tanggal libur.

```bash
python ml/scripts/pilih_parameter_simulasi.py
```

Skrip itu memilih parameter pada data latih, menghitung holdout sekali, lalu menulis
`ml/service/data/simulasi/kalibrasi_simulasi.json` dan `docs/simulasi/hasil_akurasi.json`.
Pakai ini, bukan `kalibrasi_simulasi.py` langsung: default CLI pembangkit masih jeda 3 menit
dan 7 ulangan, sedangkan parameter terpilih jeda 0 dan 5, jadi perintah itu menghasilkan
berkas yang berbeda dari yang dipakai model.

Kalau hanya ingin membangkitkan kalibrasi tanpa memilih parameter, sebutkan parameternya:

```bash
python ml/scripts/kalibrasi_simulasi.py --jeda 0 --ulangan 5 \
  --keluaran ml/service/data/simulasi/kalibrasi_simulasi.json
```

Setelah kedua berkas diperbarui, bangkitkan ulang tabel skenario supaya angkanya tidak
tertinggal:

```bash
python ml/scripts/skenario_simulasi.py
```

Skrip itu menulis `docs/simulasi/hasil_skenario.json` dari kalibrasi yang sedang dipakai.
Lalu perbarui tabel di bagian 4, 6, dan 7 dokumen ini, dan jalankan
`pytest ml/service/tests/test_simulasi.py`. Tes itu membaca `hasil_akurasi.json` dan gagal
kalau MAE melebihi simpangan harian data.
