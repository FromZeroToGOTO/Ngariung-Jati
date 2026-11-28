# Definisi Metrik Dashboard Manager

## 1. Untuk siapa dokumen ini

Dokumen ini menjelaskan cara menghitung setiap angka di `GET /dashboard/manager`. Isinya kesepakatan arti: satu nama field, satu rumus, satu hasil yang bisa diuji.

Juanda memakai bagian 4 untuk menulis query. Farrel memakai bagian 4 untuk tahu angka apa yang ditampilkan dan bagaimana angka kosong digambar. Devario memegang definisinya.

Dua dokumen pendamping. Manager dan PIC membaca `penjelasan-dashboard-manager.md`, yang berisi satu baris penjelasan per angka tanpa istilah teknis. Bentuk berkas CSV dan endpoint unggahan ada di `usulan-kontrak-analitik.md`, yang diserahkan ke Juanda untuk dimasukkan ke kontrak.

Nama field mengikuti `docs/kontrak-api.md` bagian `GET /dashboard/manager`. Setiap perubahan bentuk data dibicarakan dengan Juanda lebih dulu, dokumen kontrak diubah, baru kode.

## 2. Aturan yang berlaku untuk semua metrik

1. **Tanggal memakai WIB.** Kolom waktu bertipe `TIMESTAMPTZ`, mengikuti konvensi di `docs/skema-database.md`. Tipe ini menyimpan satu titik waktu yang pasti, sedangkan jam dindingnya ditentukan saat dibaca. Tidak ada pengaturan `TZ` atau `SET TIME ZONE` di `api/src/db/knex.js` maupun `api/.env.example`, jadi zona sesi mengikuti bawaan server dan tidak boleh diandalkan. Setiap saringan tanggal wajib memakai konversi WIB, ditulis dengan fungsi `TANGGAL_WIB(kolom)` dari migration atau ekspresi yang sama `(kolom AT TIME ZONE 'Asia/Jakarta')::date`. Keduanya setara, dan contoh di bagian 4 memakai bentuk ekspresi agar bisa langsung disalin. Satu-satunya kolom yang tidak perlu dikonversi adalah `queue_entries.tanggal`, karena tipenya `DATE` dan diisi `TANGGAL_WIB('now()')` saat baris dibuat.

2. **Jam juga dikonversi.** `EXTRACT(HOUR FROM kolom AT TIME ZONE 'Asia/Jakarta')`. Tanpa konversi, grafik per jam bergeser 7 jam dan jam sibuk terlihat di jam yang salah.
3. **Ambang dibaca dari tabel `settings`.** Batas terlambat dapur adalah kunci `dapur.batas_terlambat_menit` dengan nilai sekarang 45. Manager bisa mengubahnya lewat `PATCH /settings/:kunci`. Angka 45 yang ditulis langsung di query akan tetap 45 walau manager sudah mengubahnya.
4. **Rata-rata tanpa data dikirim `null`.** Nol menit berarti tamu langsung duduk, sedangkan `null` berarti tidak ada kejadian. Dua fakta berbeda. Farrel menggambar `null` sebagai tanda strip.
5. **Pembulatan.** Menit: bilangan bulat. Persen: dua angka di belakang koma. Rating dan rata-rata ukuran grup: satu angka di belakang koma. Aturan ini mengikuti bentuk contoh di kontrak.
6. **Uang hanya dari tabel `payments` yang berstatus `berhasil`.** Tagihan di `bills` bisa belum lunas atau batal. Pembayaran berstatus `menunggu` belum menjadi uang.
7. **Nama field tetap, nilai enum mengikuti database.** Kontrak menulis `qris`, database menyimpan `qris_simulasi`. Kunci JSON memakai nama kontrak, saringan memakai nilai database.

## 3. Data contoh

Satu hari fiktif, 22 November 2026. Semua jam dalam WIB. Restoran punya 6 meja aktif, dibuat kecil supaya bisa dihitung dengan tangan. Dashboard dibuka pukul 13:45.

### `queue_entries`

| id | jumlah_orang | status | jumlah_hadir | waktu_daftar | waktu_dipanggil | waktu_duduk | waktu_selesai |
|---|---|---|---|---|---|---|---|
| 1 | 4 | duduk | | 11:50 | 12:10 | 12:15 | |
| 2 | 2 | duduk | | 11:55 | 12:25 | 12:30 | |
| 3 | 6 | hadir_sebagian | 4 | 12:05 | 12:35 | 12:40 | |
| 4 | 3 | dilewati | | 12:20 | 12:45 | | 12:50 |
| 5 | 2 | batal | | 12:40 | | | 13:05 |
| 6 | 5 | menunggu | | 13:30 | | | |

### `dining_sessions`

| id | table_id | queue_entry_id | jumlah_orang | waktu_duduk | waktu_selesai |
|---|---|---|---|---|---|
| 1 | 1 | (kosong, langsung duduk) | 2 | 11:00 | 12:00 |
| 2 | 2 | 1 | 4 | 12:15 | 13:20 |
| 3 | 3 | 2 | 2 | 12:30 | |
| 4 | 4 | 3 | 4 | 12:40 | |

### `orders`

| id | dining_session_id | status | waktu_masuk_dapur | waktu_siap |
|---|---|---|---|---|
| 1 | 1 | disajikan | 11:05 | 11:25 |
| 2 | 2 | disajikan | 12:20 | 12:50 |
| 3 | 3 | siap_saji | 12:35 | 13:30 |
| 4 | 4 | dimasak | 12:45 | |
| 5 | 4 | dibatalkan | 12:50 | |

### `order_items`

| order_id | nama_menu | harga_satuan | jumlah | dibatalkan |
|---|---|---|---|---|
| 1 | Nasi Liwet | 15000 | 2 | false |
| 1 | Es Teh Manis | 5000 | 2 | false |
| 2 | Bakakak Ayam Kampung | 120000 | 1 | false |
| 2 | Nasi Liwet | 15000 | 4 | false |
| 2 | Es Teh Manis | 5000 | 3 | false |
| 2 | Es Teh Manis | 5000 | 1 | true |
| 3 | Nila Bakar | 60000 | 1 | false |
| 3 | Nasi Liwet | 15000 | 2 | false |
| 4 | Bakakak Ayam Kampung | 120000 | 1 | false |
| 4 | Nasi Liwet | 15000 | 4 | false |
| 5 | Karedok | 15000 | 1 | true |

### `payments`

| bill milik sesi | jumlah | metode | status | waktu_bayar |
|---|---|---|---|---|
| 1 | 40000 | tunai_kasir | berhasil | 12:00 |
| 2 | 105000 | qris_simulasi | berhasil | 13:15 |
| 2 | 95000 | tunai_kasir | berhasil | 13:18 |
| 3 | 90000 | qris_simulasi | menunggu | 13:40 |

### `surveys`

Sesi 1 rating 5 pukul 12:05. Sesi 2 rating 4 pukul 13:25.

### Hasil yang benar

Angka di bawah dihitung ulang dari tabel-tabel di atas, dan setiap nilai bisa diperiksa manual lewat kolom Cara cek cepat.

| Field | Hasil | Cara cek cepat |
|---|---|---|
| `kunjungan.grup` | 4 | empat sesi duduk hari itu |
| `kunjungan.orang` | 12 | 2 + 4 + 2 + 4 |
| `kunjungan.rata_rata_per_grup` | 3.0 | 12 dibagi 4 |
| `antrean.total_daftar` | 6 | enam baris |
| `antrean.duduk` | 3 | id 1, 2, 3, karena `hadir_sebagian` ikut dihitung |
| `antrean.dilewati` | 1 | id 4 |
| `antrean.batal` | 1 | id 5 |
| `antrean.rata_rata_tunggu_menit` | 32 | (25 + 35 + 35) dibagi 3 sama dengan 31,67 |
| `dapur.pesanan` | 4 | order 5 batal, tidak dihitung |
| `dapur.rata_rata_masak_menit` | 35 | (20 + 30 + 55) dibagi 3, order 4 belum siap |
| `dapur.terlambat` | 2 | order 3 (55 menit) dan order 4 (60 menit, masih dimasak) |
| `meja.okupansi_sekarang_persen` | 33.33 | 2 sesi aktif dibagi 6 meja dikali 100 |
| `pendapatan_simulasi.total` | 240000 | 40000 + 105000 + 95000, baris menunggu tidak dihitung |
| `pendapatan_simulasi.qris` | 105000 | satu pembayaran QRIS berhasil |
| `pendapatan_simulasi.tunai` | 135000 | 40000 + 95000 |
| `menu_terlaris` | Nasi Liwet 12, Es Teh Manis 5, Bakakak Ayam Kampung 2 | tiga besar. Karedok tidak muncul karena itemnya batal |
| `survei.jumlah` | 2 | dua survei |
| `survei.rata_rata_rating` | 4.5 | (5 + 4) dibagi 2 |
| `per_jam` 11:00 | grup_datang 1, antrean 0 | sesi 1 duduk pukul 11:00 |
| `per_jam` 12:00 | grup_datang 3, antrean 2 | pukul 12:00 tepat, id 1 dan 2 sedang menunggu |
| `per_jam` 13:00 | grup_datang 0, antrean 1 | pukul 13:00 tepat, id 5 sedang menunggu |

Pemeriksaan silang: jumlah `grup_datang` semua jam sama dengan `kunjungan.grup`, yaitu 1 + 3 + 0 = 4.

Jam lain, 09:00, 10:00, dan 14:00 sampai 17:00, bernilai 0 untuk kedua field. `per_jam` selalu berisi 9 baris, dari jam buka sampai jam tutup dikurangi satu, termasuk yang nol. Alasan: grafik butuh sumbu jam yang tetap supaya tinggi batang antar hari bisa dibandingkan. Batas jam dibaca dari `restoran.jam_buka` dan `restoran.jam_tutup`.

## 4. Metrik

Dua puluh field, dikelompokkan sama seperti kontrak. Setiap blok berisi arti, rumus, saringan, contoh dari data bagian 3, dan catatan.

Blok JSON kontrak memuat 23 key tingkat akhir. Dua puluh di antaranya metrik. Tiga sisanya pelengkap: `tanggal` mengembalikan parameter yang dikirim, `per_jam[].jam` adalah label sumbu, dan `menu_terlaris[].nama` beserta `.jumlah` dijelaskan dalam satu blok.

### 4.1 Kunjungan

#### `kunjungan.grup`
**Arti:** Berapa grup yang makan di warung pada tanggal itu.
**Rumus:**
```sql
SELECT COUNT(*) FROM dining_sessions
WHERE (waktu_duduk AT TIME ZONE 'Asia/Jakarta')::date = :tanggal
```
**Saring:** Tanggal diambil dari `waktu_duduk`. Baris tanpa `waktu_duduk` tidak mungkin ada, karena kolomnya wajib.
**Contoh:** 4. Empat sesi duduk pada 22 November.
**Catatan:** Sumbernya `dining_sessions`. Tamu yang langsung duduk tanpa antre tetap terhitung sebagai kunjungan, dan baris seperti itu tidak punya catatan di `queue_entries`.

#### `kunjungan.orang`
**Arti:** Berapa orang yang makan pada tanggal itu.
**Rumus:**
```sql
SELECT SUM(jumlah_orang) FROM dining_sessions
WHERE (waktu_duduk AT TIME ZONE 'Asia/Jakarta')::date = :tanggal
```
**Saring:** Sama dengan `kunjungan.grup`.
**Contoh:** 12. Dua ditambah empat ditambah dua ditambah empat.
**Catatan:** Kolom yang dipakai `dining_sessions.jumlah_orang`. `queue_entries.jumlah_hadir` hanya terisi saat status `hadir_sebagian`, jadi untuk lima dari enam status nilainya kosong. Juanda perlu memastikan `POST /sessions` mengisi kedua kolom itu dari nilai yang sama, karena tidak ada constraint yang memaksa keduanya sama.

#### `kunjungan.rata_rata_per_grup`
**Arti:** Rata-rata jumlah orang per grup. Berguna untuk memperkirakan kebutuhan meja.
**Rumus:** `kunjungan.orang` dibagi `kunjungan.grup`, satu angka desimal.
```sql
SELECT ROUND(SUM(jumlah_orang)::numeric / NULLIF(COUNT(*), 0), 1) FROM dining_sessions
WHERE (waktu_duduk AT TIME ZONE 'Asia/Jakarta')::date = :tanggal
```
**Saring:** Sama dengan `kunjungan.grup`.
**Contoh:** 3.0. Dua belas dibagi empat.
**Catatan:** `NULLIF` mencegah pembagian dengan nol saat tidak ada kunjungan, sehingga hasilnya `null`. Nilai ini tetap dikirim backend seperti field lain, karena kontrak mewajibkan seluruh 20 field ada di jawaban.

### 4.2 Antrean

#### `antrean.total_daftar`
**Arti:** Berapa grup yang mendaftar ke waiting list pada tanggal itu.
**Rumus:**
```sql
SELECT COUNT(*) FROM queue_entries WHERE tanggal = :tanggal
```
**Saring:** `queue_entries.tanggal` sudah berupa tanggal WIB saat baris dibuat, jadi tidak perlu dikonversi lagi.
**Contoh:** 6. Enam baris antrean.
**Catatan:** Kolom `tanggal` ada di tabel ini sendiri, jadi lebih murah daripada mengonversi `waktu_daftar`.

#### `antrean.duduk`
**Arti:** Berapa grup yang akhirnya mendapat meja.
**Rumus:**
```sql
SELECT COUNT(*) FROM queue_entries
WHERE tanggal = :tanggal AND status IN ('duduk', 'hadir_sebagian')
```
**Saring:** Dua status, yaitu `duduk` dan `hadir_sebagian`.
**Contoh:** 3. Id 1 dan 2 berstatus `duduk`, id 3 berstatus `hadir_sebagian`.
**Catatan:** `hadir_sebagian` berarti grup sudah mendapat meja tetapi belum lengkap. Constraint di migration mewajibkan `waktu_duduk` untuk status ini, jadi mejanya memang sudah terpakai. Membuangnya membuat jumlah `duduk + dilewati + batal` menjadi 5, bukan 6, dan manager melihat satu grup yang hilang tanpa penjelasan.

#### `antrean.dilewati`
**Arti:** Sudah dipanggil tetapi tidak datang dalam batas toleransi.
**Rumus:**
```sql
SELECT COUNT(*) FROM queue_entries WHERE tanggal = :tanggal AND status = 'dilewati'
```
**Saring:** Status final, tidak bisa berubah lagi.
**Contoh:** 1. Id 4.
**Catatan:** Batas toleransi panggil lima menit, dibaca dari `antrean.toleransi_panggil_menit`. Status ini diset otomatis oleh pengecek berkala.

#### `antrean.batal`
**Arti:** Grup yang membatalkan sendiri sebelum dipanggil.
**Rumus:**
```sql
SELECT COUNT(*) FROM queue_entries WHERE tanggal = :tanggal AND status = 'batal'
```
**Saring:** Berbeda dari `dilewati`. `batal` adalah kehendak tamu, `dilewati` adalah lewatnya waktu.
**Contoh:** 1. Id 5.
**Catatan:** Pisahkan dari `dilewati` karena artinya beda bagi manager. Batal berarti tamu berubah pikiran. Dilewati berarti tamu tidak hadir saat dipanggil.

#### `antrean.rata_rata_tunggu_menit`
**Arti:** Berapa lama tamu menunggu, dari mendaftar sampai benar-benar duduk.
**Rumus:**
```sql
SELECT ROUND(AVG(EXTRACT(EPOCH FROM (waktu_duduk - waktu_daftar)) / 60))
FROM queue_entries
WHERE tanggal = :tanggal AND waktu_duduk IS NOT NULL
```
**Saring:** Hanya baris yang sudah duduk. Yang masih menunggu, dilewati, atau batal tidak ikut.
**Contoh:** 32. Tunggu id 1 selama 25 menit, id 2 dan id 3 masing-masing 35 menit. Rata-ratanya 31,67 dan dibulatkan menjadi 32.
**Catatan:** Memakai `waktu_duduk`. Dipanggil belum berarti duduk, karena tamu masih berjalan ke meja atau tidak datang, sehingga memakai `waktu_dipanggil` membuat angka lebih kecil daripada yang dirasakan tamu. Bila tidak ada satu pun baris dengan `waktu_duduk`, hasilnya `null`.

### 4.3 Dapur

#### `dapur.pesanan`
**Arti:** Berapa pesanan yang masuk ke dapur pada tanggal itu.
**Rumus:**
```sql
SELECT COUNT(*) FROM orders
WHERE (waktu_masuk_dapur AT TIME ZONE 'Asia/Jakarta')::date = :tanggal
  AND status <> 'dibatalkan'
```
**Saring:** Pesanan batal tidak dihitung.
**Contoh:** 4. Order 1, 2, 3, 4. Order 5 batal.
**Catatan:** Pesanan berstatus `pre_order` belum punya `waktu_masuk_dapur`, jadi otomatis tidak ikut terhitung sampai masuk dapur. Itu memang yang diinginkan, karena manager mengukur beban dapur.

#### `dapur.rata_rata_masak_menit`
**Arti:** Berapa lama dapur mengerjakan satu pesanan, dari masuk dapur sampai siap.
**Rumus:**
```sql
SELECT ROUND(AVG(EXTRACT(EPOCH FROM (waktu_siap - waktu_masuk_dapur)) / 60))
FROM orders
WHERE (waktu_masuk_dapur AT TIME ZONE 'Asia/Jakarta')::date = :tanggal
  AND status <> 'dibatalkan' AND waktu_siap IS NOT NULL
```
**Saring:** Pesanan batal dan pesanan yang belum siap tidak ikut.
**Contoh:** 35. Order 1 dua puluh menit, order 2 tiga puluh menit, order 3 lima puluh lima menit. Order 4 belum siap, jadi tidak punya angka.
**Catatan:** Batas akhirnya `waktu_siap`, karena yang diukur kerja dapur. Jeda antara siap dan disajikan adalah kerja pelayan, dan mencampurnya membuat angka dapur terlihat lebih buruk daripada kenyataan.

#### `dapur.terlambat`
**Arti:** Berapa pesanan yang melewati batas waktu dapur.
**Rumus:**
```sql
SELECT COUNT(*) FROM orders
WHERE (waktu_masuk_dapur AT TIME ZONE 'Asia/Jakarta')::date = :tanggal
  AND status <> 'dibatalkan'
  AND EXTRACT(EPOCH FROM (COALESCE(waktu_siap, :sekarang) - waktu_masuk_dapur)) / 60
      > (SELECT nilai::int FROM settings WHERE kunci = 'dapur.batas_terlambat_menit')
```
**Saring:** Pesanan batal tidak dihitung. Pesanan yang belum siap tetap diperiksa dengan waktu akhir sama dengan saat dashboard dibuka.
**Contoh:** 2. Order 3 lima puluh lima menit. Order 4 sudah enam puluh menit dan masih dimasak. Batasnya 45 menit.
**Catatan:** `COALESCE(waktu_siap, :sekarang)` membuat pesanan yang masih dimasak ikut dihitung kalau sudah lewat batas. Tanpa itu, pesanan yang paling bermasalah justru tidak muncul. Angka 45 dibaca dari `settings` pada setiap permintaan.

### 4.4 Meja

#### `meja.okupansi_sekarang_persen`
**Arti:** Berapa persen meja yang sedang terpakai saat ini.
**Rumus:**
```sql
SELECT ROUND(
  100.0 * (SELECT COUNT(*) FROM tables WHERE aktif AND status = 'terisi')
        / NULLIF((SELECT COUNT(*) FROM tables WHERE aktif), 0), 2)
```
**Saring:** Tidak memakai parameter tanggal. Ini kondisi saat dashboard dibuka.
**Contoh:** 33.33. Dua meja terisi (meja sesi 3 dan 4), dibagi enam meja aktif, dikali 100.
**Diperbarui 28 Nov 2026:** pembilangnya meja yang berstatus `terisi`, bukan jumlah sesi aktif. Grup besar yang
menggabungkan dua meja memakai dua meja, sedangkan hitungan sesi hanya mencatat satu. Tanpa gabung meja hasil
keduanya sama.
**Catatan:** Nilai ini sengaja mengabaikan `?tanggal=`. Kalau manager memilih tanggal lampau, angkanya tetap kondisi sekarang, karena `tables.status` hanya menyimpan keadaan terkini dan tidak punya riwayat. Dasar hitungnya meja. Meja berkapasitas enam yang diisi dua orang tetap tidak bisa dipakai grup lain, jadi mejanya terpakai penuh. Farrel perlu memberi label "saat ini" pada kartu ini supaya tidak dibaca sebagai angka tanggal terpilih.

### 4.5 Pendapatan

#### `pendapatan_simulasi.total`
**Arti:** Uang yang benar-benar sudah diterima pada tanggal itu.
**Rumus:**
```sql
SELECT COALESCE(SUM(jumlah), 0) FROM payments
WHERE (waktu_bayar AT TIME ZONE 'Asia/Jakarta')::date = :tanggal
  AND status = 'berhasil'
```
**Saring:** Hanya pembayaran berstatus `berhasil`. Baris `menunggu` dan `dibatalkan` tidak dihitung.
**Contoh:** 240000. Empat puluh ribu ditambah seratus lima ribu ditambah sembilan puluh lima ribu. Baris 90.000 yang masih menunggu tidak ikut.
**Catatan:** Sumbernya `payments`. Tagihan di `bills` bisa dibuat lalu dibatalkan, dan belum tentu lunas, sedangkan yang menjadi uang adalah baris pembayaran berstatus `berhasil`. `COALESCE` membuat hasilnya 0 karena nol rupiah adalah fakta yang sah.

#### `pendapatan_simulasi.qris`
**Arti:** Bagian pendapatan yang dibayar lewat QRIS.
**Rumus:**
```sql
SELECT COALESCE(SUM(jumlah), 0) FROM payments
WHERE (waktu_bayar AT TIME ZONE 'Asia/Jakarta')::date = :tanggal
  AND status = 'berhasil' AND metode = 'qris_simulasi'
```
**Saring:** Nama kunci JSON `qris`, nilai di database `qris_simulasi`. Jangan tertukar.
**Contoh:** 105000. Satu pembayaran QRIS berhasil.
**Catatan:** Metrik ini memakai kolom `metode`, yang berisi `qris_simulasi` atau `tunai_kasir`. Kolom `lokasi` berisi `meja` atau `kasir` dan menandai tempat pembayaran, sehingga tidak dipakai di sini. Pembayaran QRIS di meja dan di kasir sama-sama masuk hitungan.

#### `pendapatan_simulasi.tunai`
**Arti:** Bagian pendapatan yang dibayar tunai.
**Rumus:**
```sql
SELECT COALESCE(SUM(jumlah), 0) FROM payments
WHERE (waktu_bayar AT TIME ZONE 'Asia/Jakarta')::date = :tanggal
  AND status = 'berhasil' AND metode = 'tunai_kasir'
```
**Saring:** Sama dengan pendapatan total, ditambah `metode = 'tunai_kasir'`.
**Contoh:** 135000. Empat puluh ribu ditambah sembilan puluh lima ribu.
**Catatan:** Total harus sama dengan qris ditambah tunai. Kalau suatu saat ada metode ketiga, selisihnya akan terlihat di sini. Farrel bisa memakai pemeriksaan itu untuk menangkap data yang tidak wajar.

### 4.6 Menu terlaris

#### `menu_terlaris[]`
**Arti:** Menu yang paling banyak dipesan pada tanggal itu.
**Rumus:**
```sql
SELECT oi.nama_menu, SUM(oi.jumlah) AS jumlah
FROM order_items oi
JOIN orders o ON o.id = oi.order_id
WHERE (o.waktu_masuk_dapur AT TIME ZONE 'Asia/Jakarta')::date = :tanggal
  AND o.status <> 'dibatalkan' AND NOT oi.dibatalkan
GROUP BY oi.nama_menu
ORDER BY jumlah DESC, oi.nama_menu ASC
LIMIT 3
```
**Saring:** Dua saringan. Pesanan tidak boleh `dibatalkan`, dan item tidak boleh `dibatalkan`.
**Contoh:** Nasi Liwet 12, Es Teh Manis 5, Bakakak Ayam Kampung 2. Nila Bakar 1 dan Karedok tidak masuk tiga besar. Karedok juga tidak akan muncul walau jumlahnya cukup, karena itemnya batal.
**Catatan:** Batasnya tiga menu, jadi `LIMIT 3`, supaya muat satu layar tanpa menggulir. Nama menu diambil dari `order_items.nama_menu`, salinan saat pesan. Dengan begitu menu yang sudah dihapus atau diganti namanya tetap muncul benar di laporan tanggal lampau. Urutan kedua memakai nama menu supaya hasilnya tidak berubah-ubah saat ada jumlah yang sama.

### 4.7 Survei

#### `survei.jumlah`
**Arti:** Berapa tamu yang mengisi survei pada tanggal itu.
**Rumus:**
```sql
SELECT COUNT(*) FROM surveys
WHERE (created_at AT TIME ZONE 'Asia/Jakarta')::date = :tanggal
```
**Saring:** Tanggal dari `created_at`, karena tabel survei tidak punya kolom tanggal sendiri.
**Contoh:** 2. Sesi 1 dan sesi 2 mengisi survei.
**Catatan:** Jumlah ini biasanya jauh lebih kecil daripada `kunjungan.grup`. Kalau manager membandingkan keduanya, dia perlu tahu bahwa survei bersifat sukarela. Farrel sebaiknya menampilkan persentase pengisi survei di samping jumlahnya.

#### `survei.rata_rata_rating`
**Arti:** Rata-rata nilai kepuasan tamu, skala 1 sampai 5.
**Rumus:**
```sql
SELECT ROUND(AVG(rating)::numeric, 1) FROM surveys
WHERE (created_at AT TIME ZONE 'Asia/Jakarta')::date = :tanggal
```
**Saring:** Sama dengan `survei.jumlah`.
**Contoh:** 4.5. Nilai 5 dan 4 dirata-rata.
**Catatan:** Yang dipakai rating keseluruhan. Kolom `rating_rasa` dan `rating_pelayanan` opsional dan dipakai untuk analisis terpisah. Bila tidak ada survei, hasilnya `null`.

### 4.8 Per jam

#### `per_jam[].grup_datang`
**Arti:** Berapa grup yang mulai makan pada jam itu. Ukuran aliran.
**Rumus:**
```sql
SELECT EXTRACT(HOUR FROM waktu_duduk AT TIME ZONE 'Asia/Jakarta') AS jam,
       COUNT(*) AS grup_datang
FROM dining_sessions
WHERE (waktu_duduk AT TIME ZONE 'Asia/Jakarta')::date = :tanggal
GROUP BY jam
```
**Saring:** Sama dengan `kunjungan.grup`, hanya saja dikelompokkan per jam.
**Contoh:** Jam 11:00 sebanyak 1, jam 12:00 sebanyak 3, jam 13:00 sebanyak 0. Jumlahnya 4, sama dengan `kunjungan.grup`.
**Catatan:** Hasil query hanya memuat jam yang ada datanya. Backend wajib menambal jam yang kosong dengan nol supaya tetap ada 9 baris, dari jam buka sampai jam tutup dikurangi satu. Tanpa penambalan, grafik Farrel akan berubah bentuk antar hari.

#### `per_jam[].antrean`
**Arti:** Berapa grup yang sedang menunggu tepat pada awal jam itu. Ukuran tumpukan.
**Rumus:** untuk setiap jam `H` dari jam buka sampai jam tutup dikurangi satu:
```sql
SELECT COUNT(*) FROM queue_entries
WHERE tanggal = :tanggal
  AND waktu_daftar <= :H
  AND COALESCE(waktu_duduk, waktu_selesai, :sekarang) > :H
```
**Saring:** `:H` adalah titik waktu, bukan angka jam. Tipenya `TIMESTAMPTZ` pada tanggal yang dipilih, misalnya `'2026-11-22 12:00:00+07'` untuk jam 12. Membandingkannya dengan integer `12` akan gagal karena tipe datanya tidak cocok. Bedanya dengan `per_jam[].grup_datang`: di sana yang dipakai angka jam hasil `EXTRACT(HOUR ...)`, di sini yang dipakai titik waktu awal jam.

Baris dianggap masih menunggu selama belum duduk dan belum selesai. Untuk baris yang masih berjalan, waktu akhirnya adalah saat dashboard dibuka.
**Contoh:** Jam 11:00 sebanyak 0, karena id 1 baru mendaftar 11:50. Jam 12:00 sebanyak 2, yaitu id 1 dan id 2. Jam 13:00 sebanyak 1, yaitu id 5.
**Catatan:** Ini metrik tumpukan, sementara `grup_datang` adalah aliran. Dua-duanya ada di kontrak karena menjawab pertanyaan berbeda. Manager memakai angka ini untuk memutuskan jumlah staf. Untuk jam yang belum terjadi, nilainya 0 supaya grafik tetap punya sumbu penuh.
