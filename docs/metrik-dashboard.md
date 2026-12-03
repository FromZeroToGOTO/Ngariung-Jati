## 1. Untuk siapa dokumen ini

Dokumen ini menjelaskan cara menghitung setiap angka di dua halaman: `GET /dashboard/manager` (satu
tanggal) dan halaman analitik (rentang tanggal, termasuk unggahan CSV). Isinya kesepakatan arti: satu
nama field, satu rumus, satu hasil yang bisa diuji.

Juanda memakai bagian 4, 5, dan 6 untuk menulis query. Farrel memakai bagian yang sama untuk tahu
angka apa yang ditampilkan dan bagaimana angka kosong digambar. Devario memegang definisinya.

**Empat kelompok angka, dipisah karena sumbernya berbeda:**

| Bagian | Isi | Sumber | Status |
|---|---|---|---|
| 4 | 20 metrik satu tanggal | tabel operasional | sudah jalan di `GET /dashboard/manager` |
| 5 | 12 metrik jalur unggahan | `analytics_imports`, `analytics_rows` | 9 sudah jalan di `ringkasMenu`, 3 diusulkan |
| 6 | 40 metrik rentang tanggal | tabel operasional | diusulkan, belum ada endpoint |
| 7 | panel ringkasan menu | gabungan 5 dan 6 | diusulkan, belum disetujui |

Bagian 4 mengikuti satu tanggal karena begitulah bentuk kontraknya sekarang. Bagian 6 menjawab
pertanyaan yang tidak bisa dijawab bagian 4: naik atau turun dibanding minggu lalu, beda hari biasa
dan akhir pekan, jam berapa perlu tambah orang, menu mana yang menyumbang separuh pendapatan.

Bila terjadi pertentangan, bagian 4 yang menang untuk metrik yang sudah ada di sana, karena bagian
itu sudah diimplementasikan dan sudah diuji.

**Dua dokumen pendamping.** Manager dan PIC membaca `penjelasan-dashboard-manager.md` dan
`penjelasan-metrik-analitik.md`, satu paragraf per angka tanpa istilah teknis. Bentuk berkas CSV dan
endpoint unggahan ada di `usulan-kontrak-analitik.md`, yang diserahkan ke Juanda untuk dimasukkan ke
kontrak.

Nama field bagian 4 mengikuti `docs/kontrak-api.md` bagian `GET /dashboard/manager`. Setiap perubahan
bentuk data dibicarakan dengan Juanda lebih dulu, dokumen kontrak diubah, baru kode.

## 2. Aturan yang berlaku untuk semua metrik

1. **Tanggal memakai WIB.** Kolom waktu bertipe `TIMESTAMPTZ`, mengikuti konvensi di `docs/skema-database.md`. Tipe ini menyimpan satu titik waktu yang pasti, sedangkan jam dindingnya ditentukan saat dibaca. Tidak ada pengaturan `TZ` atau `SET TIME ZONE` di `api/src/db/knex.js` maupun `api/.env.example`, jadi zona sesi mengikuti bawaan server dan tidak boleh diandalkan. Setiap saringan tanggal wajib memakai konversi WIB, ditulis dengan fungsi `TANGGAL_WIB(kolom)` dari migration atau ekspresi yang sama `(kolom AT TIME ZONE 'Asia/Jakarta')::date`. Keduanya setara, dan contoh di bagian 4 memakai bentuk ekspresi agar bisa langsung disalin. Satu-satunya kolom yang tidak perlu dikonversi adalah `queue_entries.tanggal`, karena tipenya `DATE` dan diisi `TANGGAL_WIB('now()')` saat baris dibuat.

2. **Jam juga dikonversi.** `EXTRACT(HOUR FROM kolom AT TIME ZONE 'Asia/Jakarta')`. Tanpa konversi, grafik per jam bergeser 7 jam dan jam sibuk terlihat di jam yang salah.
3. **Ambang dibaca dari tabel `settings`.** Batas terlambat dapur adalah kunci `dapur.batas_terlambat_menit` dengan nilai sekarang 45. Manager bisa mengubahnya lewat `PATCH /settings/:kunci`. Angka 45 yang ditulis langsung di query akan tetap 45 walau manager sudah mengubahnya.
4. **Rata-rata tanpa data dikirim `null`.** Nol menit berarti tamu langsung duduk, sedangkan `null` berarti tidak ada kejadian. Dua fakta berbeda. Farrel menggambar `null` sebagai tanda strip.
5. **Pembulatan.** Menit dan rupiah: bilangan bulat. Rating dan rata-rata ukuran grup: satu angka
   di belakang koma. Persen dibagi dua, dan ini disengaja:

   - **Metrik yang sudah jalan (bagian 4) tetap dua desimal.** `okupansi_sekarang_persen` memakai
     `Math.round(x * 10_000) / 100` di `dashboard.service.js:156`, jadi hasilnya `33.33`. Kontrak sudah
     berbunyi begitu dan `web/` sudah membaca bentuk itu. Jangan diubah di dokumen ini.
   - **Metrik baru (bagian 5 dan 6) memakai satu desimal**, misalnya `54,9`. Belum ada kontrak yang
     mengikat, dan satu desimal cukup untuk keputusan manager. Semua contoh di bagian 5 dan 6 sudah
     memakai satu desimal.

   Rupiah besar tetap `bigint`. Memotongnya ke `integer` meluap di atas Rp2,1 miliar.
6. **Uang hanya dari tabel `payments` yang berstatus `berhasil`.** Tagihan di `bills` bisa belum lunas atau batal. Pembayaran berstatus `menunggu` belum menjadi uang.
7. **Nama field tetap, nilai enum mengikuti database.** Kontrak menulis `qris`, database menyimpan `qris_simulasi`. Kunci JSON memakai nama kontrak, saringan memakai nilai database.

8. **Dua semesta data tidak dicampur.** Bagian 4 dan 6 membaca tabel operasional. Bagian 5 membaca
   `analytics_rows`. Keduanya tidak pernah dijumlahkan, tidak pernah dirata-ratakan, dan tidak pernah
   digabung dalam satu total. Alasannya: keduanya bisa memuat periode yang sama dengan harga berbeda.
   Menjumlahkannya menghasilkan angka yang tidak pernah terjadi, dan tidak ada error yang muncul.
   Setiap metrik menyebut semestanya; yang tidak menyebut berarti operasional.

9. **Nama menu dicocokkan ke katalog.** `analytics_rows.nama_menu` adalah teks bebas yang diketik
   manager. Untuk metrik per kategori, nilai itu dicocokkan ke `menu_items.nama` dengan huruf
   besar-kecil dan spasi berlebih diabaikan. Yang tidak cocok masuk kategori `tidak_dikenal` dan
   jumlahnya dilaporkan, bukan dibuang diam-diam. Pada data uji 5 bulan, pencocokan berhasil 53 dari
   53 menu, 0 tidak dikenal.

10. **Tingkat partisi harus berjumlah utuh.** Untuk antrean, `duduk + dilewati + batal` harus sama
    dengan `total_daftar`. Kalau tidak, ada status yang lupa dihitung. Status sah: `menunggu`,
    `dipanggil`, `duduk`, `hadir_sebagian`, `dilewati`, `batal`.

## 3. Data contoh

Tiga kelompok data, satu untuk tiap keperluan. Angka di bagian 4 memakai contoh satu hari. Angka di
bagian 5 dan 6 memakai data lima bulan.

### 3.1 Satu hari fiktif, 22 November 2026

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

### 3.2 Lima bulan sintetis

Untuk metrik rentang tanggal di bagian 6 dipakai data sintetis 124 hari, 2026-07-27 sampai
2026-11-27: 13.037 kunjungan, 14.686 pesanan, 133.535 baris pesanan, 11.997 tagihan, 17.549
pembayaran. Data ini tidak ada di repo.

### 3.3 Berkas CSV contoh

Untuk metrik jalur unggahan di bagian 5 dipakai `docs/contoh/analitik_contoh.csv`: 1.554 baris,
27 tanggal November 2026, 53 menu, 37.439 porsi, Rp660.667.500.

Perintah menghitung ulang angka jalur CSV:

```bash
python ml/analitik/uji_metrik_contoh.py
```

Bila angka di dokumen berbeda dari keluaran skrip, **dokumen yang salah**, bukan skripnya.

## 4. Metrik satu tanggal (sudah jalan)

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

## 5. Metrik jalur unggahan CSV (9 sudah jalan, 2 diusulkan)

Bagian 4 menjelaskan metrik yang dihitung dari tabel operasional. Bagian 5 menjelaskan sembilan metrik yang sumbernya berbeda: berkas CSV penjualan lama yang diunggah manager. Tabel sumbernya dua, yaitu `analytics_imports` (riwayat setiap berkas yang diterima) dan `analytics_rows` (isi berkas yang lolos validasi). Bentuk berkas dan alasan di balik aturannya ada di `usulan-kontrak-analitik.md`, sedangkan bentuk endpoint dan kode statusnya ada di `docs/kontrak-api.md` bagian K.

### 5.1 Tiga batas pemakaian

Tiga hal berikut membedakan jalur analitik dari jalur operasional. Pembaca yang melewatkan bagian ini akan salah menafsirkan angkanya.

1. **Sumbernya berkas yang diunggah manusia, bukan transaksi langsung.** Tidak ada satu pun angka di bagian ini yang dicatat sistem pada saat kejadian berlangsung. Angkanya berasal dari berkas Excel atau CSV yang disiapkan manager, lalu diunggah. Ada dua akibat yang harus diterima. Pertama, angka bisa tertinggal: penjualan hari ini belum muncul sampai manager mengunggah berkasnya. Kedua, angka bisa salah catat: salah ketik jumlah, harga, atau tanggal di berkas akan terbawa ke dashboard. Sistem hanya bisa menolak baris yang jelas tidak masuk akal, seperti jumlah nol, harga negatif, atau tanggal yang tidak ada di kalender. Baris yang salah tetapi terlihat wajar tetap lolos.

2. **Tidak dipakai untuk angka harian real time.** Untuk pertanyaan berapa pesanan hari ini, berapa tamu yang duduk hari ini, atau berapa uang masuk hari ini, jawabannya ada di metrik operasional bagian 4, karena tabel operasional diisi sistem pada saat kejadian. Metrik analitik menjawab pertanyaan yang berbeda: pola beberapa minggu atau beberapa bulan dari catatan yang sudah diunggah. Menampilkan keduanya di satu kartu tanpa keterangan akan memberi dua angka berbeda untuk hal yang terlihat sama.

3. **Baris ganda ditolak saat unggah, jadi tidak ada penggandaan.** Satu baris `analytics_rows` berarti satu menu dan satu varian pada satu tanggal. Kombinasi tanggal, menu, dan varian yang muncul dua kali dalam satu berkas ditolak seluruhnya, bukan disimpan sebagian, karena sistem tidak bisa menebak mana yang benar bila harganya berbeda. Di tingkat database hal yang sama dijaga indeks unik `analytics_rows_tanggal_menu_varian_unique` pada `(tanggal, lower(nama_menu), lower(nama_varian))`. Menjumlah baris tidak akan pernah menghitung satu penjualan dua kali.

### 5.2 Aturan teknis yang berlaku untuk seluruh metrik analitik

- **Nilai rupiah memakai `harga_satuan` dari berkas, bukan harga katalog sekarang.** Manager boleh mengunggah catatan lama dengan harga lama. Harga di `menu_variants` bisa sudah berubah dan tidak dipakai di sini.
- **Perkalian `jumlah x harga_satuan` dihitung sebagai `bigint`.** Batas atas satu baris adalah 10.000 kali Rp1.000.000, yaitu 10^10, sedangkan `integer` PostgreSQL berhenti di 2,1 x 10^9. Cast `::bigint` harus dipasang sebelum perkalian, bukan sesudahnya. Tanpa itu hasilnya meluap tanpa galat.
- **Unggah ulang pada tanggal yang sama mengganti, bukan menambah.** Baris lama untuk tanggal itu dihapus lebih dulu. Karena itu `SUM(jumlah)` pada `analytics_rows` selalu mencerminkan versi terakhir yang diunggah, bukan akumulasi semua unggahan.
- **`baris_diterima` dan `baris_ditolak` membeku saat unggah.** Keduanya adalah hasil pada saat berkas diproses dan tidak berubah walaupun tanggalnya kemudian diganti berkas lain. Untuk jumlah baris yang benar-benar tersimpan sekarang, pakai `COUNT(*)` pada `analytics_rows`.
- **Tanggal di `analytics_rows` bertipe `DATE`.** Tidak perlu konversi WIB untuk menyaring atau mengelompokkan, berbeda dari tabel operasional yang kolom waktunya `TIMESTAMPTZ`. Kolom waktu yang tetap perlu konversi adalah `analytics_imports.created_at`.

### 5.3 Ringkasan sembilan metrik

| Metrik | Arti | Rumus atau asal kolom | Satuan | Sumber tabel |
|---|---|---|---|---|
| `analitik.jumlah_unggahan` | Berapa berkas yang pernah diunggah | `COUNT(*)` | berkas | `analytics_imports` |
| `analitik.baris_diterima` | Total baris yang lolos validasi | `SUM(baris_diterima)` | baris | `analytics_imports` |
| `analitik.baris_ditolak` | Total baris yang ditolak | `SUM(baris_ditolak)` | baris | `analytics_imports` |
| `analitik.unggahan_terakhir` | Waktu unggahan terakhir | `MAX(created_at)` | waktu WIB | `analytics_imports` |
| `analitik.total_porsi` | Porsi terjual pada rentang tanggal | `SUM(jumlah)` | porsi | `analytics_rows` |
| `analitik.total_pendapatan` | Nilai penjualan pada rentang tanggal | `SUM(jumlah::bigint * harga_satuan)` | rupiah | `analytics_rows` |
| `analitik.jumlah_menu_terjual` | Banyak menu berbeda yang terjual | `COUNT(DISTINCT nama_menu)` | menu | `analytics_rows` |
| `analitik.menu_teratas[]` | Sepuluh menu dengan porsi terbanyak | `SUM(jumlah)` per `nama_menu`, urut menurun | porsi | `analytics_rows` |
| `analitik.tren_porsi_harian[]` | Porsi per tanggal | `SUM(jumlah)` per `tanggal` | porsi | `analytics_rows` |

### 5.4 Metrik dari riwayat unggahan

Empat metrik berikut dibaca dari `analytics_imports`. Keempatnya menjawab pertanyaan tentang berkasnya, bukan tentang isinya, sehingga tidak memakai parameter tanggal dan tidak terpengaruh oleh penggantian data di kemudian hari.

#### `analitik.jumlah_unggahan`
**Arti:** Berapa berkas yang pernah diunggah, termasuk yang tanggalnya kemudian diganti berkas lain.
**Satuan:** berkas.
**Sumber tabel:** `analytics_imports`, satu baris per berkas yang diterima.
**Rumus:**
```sql
SELECT COUNT(*) AS jumlah_unggahan FROM analytics_imports
```
**Saring:** Tidak memakai rentang tanggal. Seluruh riwayat dihitung, karena baris di tabel ini tidak pernah dihapus.
**Contoh:** Bila `docs/contoh/analitik_contoh.csv` diunggah satu kali, nilainya 1.
**Catatan:** Berkas yang seluruh barisnya ditolak tidak meninggalkan baris di tabel ini. Backend menjawab 400 dan membatalkan transaksi, sehingga tidak ada catatan unggahan yang dibuat. `docs/contoh/analitik_rusak.csv` termasuk berkas seperti itu. Angka yang sama tersedia sebagai `meta.total` pada `GET /analytics/uploads`.

#### `analitik.baris_diterima`
**Arti:** Jumlah baris yang lolos validasi, dijumlah dari seluruh berkas yang pernah diunggah.
**Satuan:** baris.
**Sumber tabel:** `analytics_imports.baris_diterima`.
**Rumus:**
```sql
SELECT COALESCE(SUM(baris_diterima), 0)::bigint AS baris_diterima FROM analytics_imports
```
**Saring:** Tidak memakai rentang tanggal. Namanya diterima, bukan tersimpan sekarang.
**Contoh:** `analitik_contoh.csv` berisi 1.554 baris data dan semuanya benar, jadi setelah satu kali unggah nilainya 1.554.
**Catatan:** Angka ini membeku pada saat unggah. Bila tanggal yang sama diunggah ulang dengan berkas yang lebih kecil, `baris_diterima` yang lama tidak berkurang walaupun barisnya sudah dihapus dari `analytics_rows`. Untuk jumlah baris yang ada sekarang, hitung `COUNT(*)` pada `analytics_rows`. Menjumlahkan keduanya tidak menghasilkan besaran yang berarti.

#### `analitik.baris_ditolak`
**Arti:** Jumlah baris yang ditolak saat unggah, dijumlah dari seluruh berkas.
**Satuan:** baris.
**Sumber tabel:** `analytics_imports.baris_ditolak`.
**Rumus:**
```sql
SELECT COALESCE(SUM(baris_ditolak), 0)::bigint AS baris_ditolak FROM analytics_imports
```
**Saring:** Tidak memakai rentang tanggal. Isinya mencakup baris yang salah isi dan baris yang ganda. Baris benar yang tanggalnya ikut dilewati karena ada baris lain yang salah di tanggal itu tidak dihitung di sini, melainkan muncul sebagai `baris_dilewati` pada jawaban `POST /analytics/upload`.
**Contoh:** Bila hanya `analitik_contoh.csv` yang diunggah, nilainya 0.
**Catatan:** Berkas yang semua barisnya ditolak dijawab 400 dan tidak tercatat, jadi angkanya tidak bertambah untuk `analitik_rusak.csv`. Untuk menilai kualitas berkas yang masuk, bandingkan angka ini dengan `analitik.baris_diterima` pada rentang waktu yang sama.

#### `analitik.unggahan_terakhir`
**Arti:** Waktu unggahan terakhir yang berhasil.
**Satuan:** waktu, ditampilkan dalam WIB.
**Sumber tabel:** `analytics_imports.created_at`.
**Rumus:**
```sql
SELECT (MAX(created_at) AT TIME ZONE 'Asia/Jakarta') AS unggahan_terakhir FROM analytics_imports
```
**Saring:** Tidak memakai rentang tanggal.
**Contoh:** Belum tersedia, karena nilainya bergantung pada kapan manager mengunggah dan tidak bisa ditentukan sebelumnya. Bila belum ada unggahan, hasilnya `null`.
**Catatan:** Kolomnya `TIMESTAMPTZ`, jadi konversi WIB wajib seperti pada metrik operasional. Di halaman, nilainya ditampilkan lewat `formatWaktuWib` sehingga bentuknya seperti `1 Des 09.14`. Angka ini berguna sebagai penanda kesegaran seluruh isi bagian 5: bila tanggalnya jauh di belakang hari ini, angka porsi dan pendapatan juga tertinggal.

### 5.5 Metrik dari isi berkas

Lima metrik berikut dibaca dari `analytics_rows` dan memakai rentang tanggal. Pada `GET /analytics/ringkasan`, parameter `dari` dan `sampai` opsional dan bawaannya 30 hari terakhir. Bila rentangnya tidak berisi data, jawabannya angka 0 dan larik kosong, bukan galat.

#### `analitik.total_porsi`
**Arti:** Berapa porsi yang terjual menurut berkas yang diunggah pada rentang tanggal itu.
**Satuan:** porsi. Menu yang dijual per ekor, seperti Bakakak dan Nila, dihitung per unit pada kolom yang sama.
**Sumber tabel:** `analytics_rows.jumlah`.
**Rumus:**
```sql
SELECT COALESCE(SUM(jumlah), 0)::bigint AS total_porsi
FROM analytics_rows
WHERE tanggal BETWEEN :dari AND :sampai
```
**Saring:** `:dari` dan `:sampai` inklusif. `COALESCE` membuat hasilnya 0 bila rentangnya kosong, karena nol porsi adalah fakta yang sah.
**Contoh:** 37.439 untuk `analitik_contoh.csv`, yang memuat 27 tanggal dari 2026-11-01 sampai 2026-11-27.
**Catatan:** Angka ini tidak boleh dibandingkan langsung dengan jumlah porsi dari `order_items`, karena keduanya berasal dari periode dan sumber yang berbeda. Data CSV umumnya berasal dari masa sebelum aplikasi dipakai.

#### `analitik.total_pendapatan`
**Arti:** Nilai penjualan dalam rupiah menurut berkas yang diunggah pada rentang tanggal itu.
**Satuan:** rupiah.
**Sumber tabel:** `analytics_rows.jumlah` dikali `analytics_rows.harga_satuan`.
**Rumus:**
```sql
SELECT COALESCE(SUM(jumlah::bigint * harga_satuan), 0)::bigint AS total_pendapatan
FROM analytics_rows
WHERE tanggal BETWEEN :dari AND :sampai
```
**Saring:** Sama dengan `analitik.total_porsi`. Cast `::bigint` dipasang sebelum perkalian, bukan sesudahnya.
**Contoh:** 660.667.500 untuk `analitik_contoh.csv`.
**Catatan:** Bukan uang yang benar-benar diterima, karena sumbernya catatan manager dan bukan `payments`. Jangan menjumlahkannya dengan `pendapatan_simulasi.total`. Perhatikan juga penamaan: pada `GET /analytics/uploads/:id` field per tanggal bernama `total_penjualan`, sedangkan pada `GET /analytics/ringkasan` dan di dokumen ini bernama `total_pendapatan`. Rumusnya sama persis, yang berbeda hanya nama field.

#### `analitik.jumlah_menu_terjual`
**Arti:** Berapa nama menu berbeda yang muncul pada rentang tanggal itu.
**Satuan:** menu, bukan porsi.
**Sumber tabel:** `analytics_rows.nama_menu`.
**Rumus:**
```sql
SELECT COUNT(DISTINCT nama_menu)::bigint AS jumlah_menu_terjual
FROM analytics_rows
WHERE tanggal BETWEEN :dari AND :sampai
```
**Saring:** Sama dengan `analitik.total_porsi`.
**Contoh:** 53 untuk `analitik_contoh.csv`, sama dengan jumlah menu di katalog.
**Catatan:** Nama menu yang dikenal diganti nama resmi dari katalog saat unggah, jadi perbedaan huruf besar-kecil tidak membuat hitungan ini meleset. Menu yang tidak dikenal katalog disimpan apa adanya, sesuai ejaan manager. Bila ingin aman terhadap menu tak dikenal, pakai `COUNT(DISTINCT lower(nama_menu))`. Pada `GET /analytics/ringkasan`, field ini bernama `jumlah_menu`.

#### `analitik.menu_teratas[]`
**Arti:** Sepuluh menu dengan porsi terbanyak pada rentang tanggal itu, urut menurun.
**Satuan:** porsi per menu. Setiap baris juga memuat rupiah.
**Sumber tabel:** `analytics_rows.nama_menu`, `analytics_rows.jumlah`, `analytics_rows.harga_satuan`.
**Rumus:**
```sql
SELECT nama_menu,
       SUM(jumlah)::bigint AS porsi,
       SUM(jumlah::bigint * harga_satuan)::bigint AS pendapatan
FROM analytics_rows
WHERE tanggal BETWEEN :dari AND :sampai
GROUP BY nama_menu
ORDER BY porsi DESC, nama_menu ASC
LIMIT 10
```
**Saring:** Urutan kedua memakai nama menu menaik. Tanpa pemutus itu, dua menu dengan porsi sama bisa bertukar tempat antar pemanggilan dan uji yang membandingkan urutan gagal secara acak.
**Contoh:** Nasi 9.736 porsi (Rp68.152.000), Es Teh Manis 2.409 (Rp14.454.000), Es Teh Tawar 1.580 (Rp4.740.000), Bakakak Ayam Kampung 1.185 (Rp143.975.000), Air Mineral 1.182 (Rp5.910.000), lalu Nila Bakar 950, Teh Manis Panas 799, Es Jeruk 776, Cobek Belut 738, dan Karedok 691.
**Catatan:** Urutannya memakai porsi, bukan rupiah, sehingga Bakakak berada di peringkat empat walau pendapatannya terbesar. Nasi muncul di 26% porsi karena ia pendamping hampir setiap bon, jadi selalu peringkat satu dan menutupi lauk. Kontrak `GET /analytics/ringkasan` yang berlaku belum memuat parameter kategori, sehingga penyaringan per kategori belum bisa dilakukan lewat endpoint. `analitik.total_porsi` dan `analitik.total_pendapatan` dihitung dari seluruh data, bukan dari jumlah sepuluh baris yang dikembalikan di sini.

#### `analitik.tren_porsi_harian[]`
**Arti:** Porsi per tanggal pada rentang itu, untuk melihat pola harian dan mingguan.
**Satuan:** porsi per tanggal.
**Sumber tabel:** `analytics_rows.tanggal` dan `analytics_rows.jumlah`.
**Rumus:**
```sql
SELECT to_char(tanggal, 'YYYY-MM-DD') AS tanggal, SUM(jumlah)::bigint AS porsi
FROM analytics_rows
WHERE tanggal BETWEEN :dari AND :sampai
GROUP BY tanggal
ORDER BY tanggal
```
**Saring:** Urut tanggal menaik. Hanya tanggal yang ada datanya yang muncul.
**Contoh:** Untuk `analitik_contoh.csv`, ada 27 titik. Tertinggi 2.394 porsi pada 2026-11-01 dan 2026-11-08, terendah 960 porsi pada 2026-11-26.
**Catatan:** Berbeda dengan `per_jam[]` di bagian 4.8 yang selalu berisi sembilan baris, larik ini tidak ditambal tanggal kosong. Tanggal yang tidak ada di berkas tidak muncul sebagai nol, sehingga grafik bisa bolong. Bila manager butuh sumbu tanggal yang tetap, penambalan dilakukan di frontend dengan aturan yang sama seperti grafik per jam.

### 5.6 Dua metrik tambahan (diusulkan)

Bagian 5.1 sampai 5.5 memuat **sembilan** metrik yang sudah diimplementasikan di `ringkasMenu` dan
sudah diuji. Dua metrik di bawah ini belum ada di sana dan menjawab pertanyaan berbeda: berapa
tanggal dan menu yang benar-benar masuk ke basis data, dan seberapa timpang sebaran hariannya.

##### `impor.jumlah_tanggal` dan `impor.jumlah_menu` (prioritas B)
**Arti:** Berapa tanggal berbeda dan berapa menu berbeda yang ada di dalam rentang.
**Rumus:** `COUNT(DISTINCT tanggal)` dan `COUNT(DISTINCT nama_menu)`.
**Fungsi untuk manager:** memastikan berkas yang diunggah tidak salah potong. Berkas satu bulan yang
hanya memuat 12 tanggal akan ketahuan dari sini, bukan dari total, karena total bisa terlihat wajar
meski separuh hari hilang.
**Contoh:** 27 tanggal, 53 menu, 58 varian pada berkas contoh November.

##### `impor.variasi_harian_persen` (prioritas O)
**Arti:** Seberapa timpang porsi harian terhadap rata-ratanya.
**Rumus:** `100.0 * stddev(porsi per tanggal) / avg(porsi per tanggal)`.
**Fungsi untuk manager:** angka 39 persen berarti hari tersibuk hampir dua setengah kali hari
tersepi. Menyiapkan bahan dengan rata-rata akan kehabisan pada hari ramai.
**Contoh:** **39,1 persen**. Puncak 2.394 porsi, terendah 960 porsi. Puncaknya **seri** pada
2026-11-01 dan 2026-11-08, jadi tampilkan keduanya atau pakai pemutus tanggal terkecil.

## 6. Metrik rentang tanggal (diusulkan)

Bagian 4 menjawab "hari ini bagaimana". Bagian ini menjawab pertanyaan yang menuntut rentang:

- Minggu ini dibanding minggu lalu, naik atau turun
- Hari biasa dan akhir pekan bedanya berapa
- Jam berapa perlu tambah orang, jam berapa terlalu banyak orang
- Menu mana yang menyumbang separuh pendapatan, mana yang tidak layak dijual
- Tamu menunggu berapa lama, berapa yang pergi karena terlalu lama

**Status: diusulkan.** Belum ada endpoint yang melayaninya. `orders` dan `order_items` masih kosong
karena repo tidak punya seed transaksi, jadi metrik di sini bernilai nol sampai ada pesanan nyata.

**Cakupan.** Empat puluh metrik. Delapan metrik dari susunan asli tidak diulang di sini:

- Empat karena definisinya sudah ada di bagian 4 dan tidak berubah oleh rentang tanggal:
  `antrean.total_daftar`, `dapur.pesanan`, `survei.jumlah`, `survei.rata_rata_rating`. Bedanya hanya
  saringan tanggal: bagian 4 memakai `= :tanggal`, bagian ini memakai `BETWEEN :dari AND :sampai`.
- Empat karena sumbernya CSV, jadi tempatnya di bagian 5: `impor.jumlah_tanggal`, `impor.jumlah_menu`,
  `impor.variasi_harian_persen`, dan `menu.sebaran_kategori[]`.

### 6.1 Metrik antrean (rubrik: "metrik antrean")

#### `antrean.rasio_dilayani_persen` (prioritas W)
**Arti:** Dari yang mendaftar, berapa persen akhirnya mendapat meja.
**Rumus:** `100.0 * duduk / total_daftar`, dengan `duduk` = jumlah baris berstatus `duduk`.
**Sumber:** `queue_entries.status`.
**Fungsi untuk manager:** angka pertama yang dilihat saat curiga ada masalah. Turun tajam berarti
tamu pergi sebelum dapat meja, dan itu kehilangan pendapatan yang tidak tercatat di mana pun.
**Contoh:** 11.997 / 13.037 = **92,0 persen**.

#### `antrean.hilang_persen` (prioritas W)
**Arti:** Berapa persen tamu yang mendaftar lalu tidak jadi duduk, karena dilewati atau batal.
**Rumus:** `100.0 * (dilewati + batal) / total_daftar`.
**Sumber:** `queue_entries.status`.
**Fungsi untuk manager:** lawan dari angka di atas, tetapi dipisahkan supaya bisa dibaca sebagai
kerugian. `dilewati` berarti namanya dipanggil dan tidak datang, biasanya karena menunggu terlalu
lama. `batal` berarti tamu membatalkan sendiri.
**Contoh:** (589 + 451) / 13.037 = **8,0 persen**.

#### `antrean.per_jenis_hari[]` (prioritas B)
**Arti:** Angka yang sama, dipecah hari biasa, akhir pekan, dan tanggal merah.
**Sumber:** `queue_entries`, dikelompokkan menurut jenis harinya. Jenis hari dihitung dari
`tanggal`, atau disalin dari `libur_nasional` bila tersedia.
**Fungsi untuk manager:** satu angka gabungan menyembunyikan masalah. Rata-rata waktu tunggu
gabungan terlihat aman, padahal akhir pekan bisa tujuh kali lipat hari biasa (lihat 4.2).
**Contoh:**

| Jenis hari | Hari | Rata-rata grup per hari |
|---|---|---|
| hari biasa | 88 | **75,9** |
| akhir pekan | 34 | **174,8** |
| tanggal merah | 2 | **206,5** |

#### `antrean.grup_per_hari` (prioritas B)
**Arti:** Rata-rata rombongan datang per hari pada rentang ini.
**Rumus:** `total_daftar / jumlah_tanggal_berdata`. Penyebut memakai tanggal yang **ada datanya**,
bukan panjang rentang, supaya hari kosong tidak menekan rata-rata.
**Fungsi untuk manager:** membandingkan periode dengan panjang berbeda. "Bulan ini 2.100 grup,
bulan lalu 1.900" tidak berarti apa-apa bila bulan lalu 30 hari dan bulan ini 20 hari.
**Contoh:** 13.037 / 124 = **105,1 grup per hari**.

---

### 6.2 Metrik waktu tunggu (rubrik: "waktu tunggu")

Kelompok ini yang paling sering diminta pemilik warung, dan yang paling sering dilaporkan salah
karena memakai rata-rata.

#### Dua definisi penyebut, dan mana yang dipakai

Ini sumber salah paham yang paling sering terjadi pada metrik waktu tunggu, jadi ditulis lebih dulu.

**Definisi sempit, semua tamu yang duduk.** Penyebutnya 11.997 baris dengan `waktu_duduk` terisi,
termasuk yang langsung duduk tanpa antre. Tamu yang tidak antre selisihnya nol detik, jadi mereka
ikut menarik angka ke bawah. **Ini definisi yang sudah dipakai repo** di
`dashboard.service.js:83` dan bagian 4 (`antrean.rata_rata_tunggu_menit`),
sehingga metrik baru wajib mengikutinya agar kedua halaman tidak saling bertentangan.

**Definisi sempit, hanya yang pernah antre.** Penyebutnya 3.425 baris dengan `pernah_antre = true`.
Ini yang dirasakan tamu saat warung ramai, dan angkanya jauh lebih tinggi.

Keduanya benar dan menjawab pertanyaan berbeda. Tampilkan keduanya dengan label yang jelas, atau
pilih satu dan sebutkan penyebutnya. Jangan menampilkan angka definisi kedua dengan label
"rata-rata tunggu" tanpa keterangan, karena pembaca akan membandingkannya dengan dashboard manager
dan mengira salah satu rusak.

#### `waktu_tunggu.median_menit` (prioritas W)
**Arti:** Setengah tamu menunggu kurang dari angka ini, setengah lebih.
**Rumus:** `percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (waktu_duduk - waktu_daftar))/60)`.
**Sumber:** `queue_entries.waktu_daftar` dan `waktu_duduk`, keduanya `timestamptz`. Konversi WIB
wajib (aturan 1).
**Syarat:** hanya baris yang `waktu_duduk` tidak null dan lebih besar dari `waktu_daftar`.
**Fungsi untuk manager:** inilah pengalaman tamu yang khas. Rata-rata tertarik oleh sedikit tamu
yang menunggu sangat lama, sehingga terlihat lebih buruk dari kenyataan.
**Contoh, definisi semua tamu:** median **3 menit**, rata-rata **13 menit**, p90 **41 menit**.
**Contoh, hanya penantre:** median **27 menit**, rata-rata **39 menit**, p90 **93 menit**.

#### `waktu_tunggu.p90_menit` (prioritas W)
**Arti:** Sepuluh persen tamu menunggu lebih lama dari angka ini.
**Rumus:** sama seperti median, dengan pecahan `0.9`.
**Fungsi untuk manager:** angka yang dipakai untuk janji ke tamu. Kalau p90 hanya penantre
mencapai 93 menit, janji "sekitar 20 menit" akan membuat satu dari sepuluh tamu marah, dan mereka
yang menulis ulasan buruk.
**Contoh:** **41 menit** (semua tamu), **93 menit** (penantre saja), **74 menit** pada akhir pekan.

#### `waktu_tunggu.maks_menit` (prioritas B)
**Arti:** Tunggu terlama pada rentang ini.
**Fungsi untuk manager:** memeriksa keluhan. Kalau ada tamu mengeluh menunggu 2 jam, angka ini
memastikan keluhannya masuk akal atau tidak.
**Contoh:** **164 menit**.

#### `waktu_tunggu.per_jenis_hari[]` (prioritas W)
**Arti:** Median, p90, dan rata-rata untuk tiap jenis hari.
**Fungsi untuk manager:** inilah temuan paling berguna di seluruh dokumen ini. Rata-rata gabungan
menyembunyikan bahwa masalahnya hanya di akhir pekan.
**Contoh, definisi semua tamu yang duduk:**

| Jenis hari | n | Rata-rata | Median | p90 |
|---|---|---|---|---|
| hari biasa | 6.348 | 5,0 | **3** | 6 |
| akhir pekan | 5.297 | **20,8** | 4 | **74** |
| tanggal merah | 352 | **35,3** | 27 | 89 |

Bacaan untuk manager: hari biasa aman, akhir pekan p90 74 menit berarti satu dari sepuluh tamu
menunggu lebih dari sejam. Perbaikan tidak perlu setiap hari, cukup Sabtu dan Minggu.

#### `waktu_tunggu.tren[]` (prioritas B)
**Arti:** Median menunggu per tanggal atau per pekan sepanjang rentang.
**Fungsi untuk manager:** memastikan perbaikan benar-benar bekerja. Tanpa tren, orang menilai
keberhasilan dari satu hari yang kebetulan ramai.

#### `waktu_tunggu.tanpa_antre_persen` (prioritas O)
**Arti:** Berapa persen tamu yang langsung duduk tanpa mendaftar antrean.
**Contoh:** 72,5 persen (9.453 dari 13.037 tidak pernah antre).
**Fungsi untuk manager:** konteks. Metrik tunggu hanya bercerita tentang 27,5 persen tamu.

---

### 6.3 Metrik pesanan dan dapur (rubrik: "pesanan")

#### `dapur.waktu_masak_median_menit` (prioritas W)
**Arti:** Setengah pesanan selesai dimasak lebih cepat dari angka ini.
**Rumus:** median dari `waktu_siap - waktu_masuk_dapur`, hanya baris yang keduanya terisi.
**Sumber:** `orders.waktu_masuk_dapur`, `orders.waktu_siap`.
**Fungsi untuk manager:** angka yang menjelaskan mengapa tamu menunggu. Bila waktu masak 27 menit
sementara total pesan sampai saji 29 menit, masalahnya **bukan** di pelayanan, melainkan di dapur.
**Contoh:** median **27,7 menit**. Rata-rata 27,5. p90 **42,6**. Maksimum 63,0.

#### `dapur.waktu_saji_median_menit` (prioritas B)
**Arti:** Jeda antara makanan siap di dapur dan sampai di meja.
**Rumus:** median dari `waktu_disajikan - waktu_siap`.
**Sumber:** `orders.waktu_siap`, `orders.waktu_disajikan`.
**Fungsi untuk manager:** memisahkan masalah dapur dari masalah pelayanan. Bila angkanya
membengkak sementara waktu masak tetap, yang perlu ditambah adalah waiters, bukan koki.
**Contoh:** median **2 menit**, p90 3 menit. Pelayanan hampir tidak menyumbang keterlambatan.

#### `dapur.total_pesan_saji_median_menit` (prioritas W)
**Arti:** Dari pesanan masuk dapur sampai makanan di meja.
**Rumus:** median dari `waktu_disajikan - waktu_masuk_dapur`.
**Contoh:** median **30 menit**, p90 **44 menit**.
**Fungsi untuk manager:** angka yang dirasakan tamu. Bandingkan dengan janji yang diucapkan
waiters; bila janji 20 menit dan kenyataan p90 44 menit, janjinya yang perlu diubah.

#### `dapur.terlambat_jumlah` dan `dapur.terlambat_persen` (prioritas W)
**Arti:** Berapa pesanan yang lewat dari batas yang diatur manager.
**Rumus:** hitung `orders` yang `waktu_disajikan - waktu_masuk_dapur > batas_terlambat_menit`
(dibaca dari `settings` kunci `dapur.batas_terlambat_menit`, bawaan 45).
**Fungsi untuk manager:** mengubah "kayaknya lama" menjadi jumlah yang bisa ditindaklanjuti.
**Catatan:** pada data uji, p90 44 menit dan batas bawaan 45 menit, sehingga angka terlambat sangat
kecil. Itu wajar, bukan berarti tidak ada yang terlambat: batas 45 dipilih longgar.

#### `dapur.item_dibatalkan_persen` (prioritas B)
**Arti:** Berapa persen baris pesanan dibatalkan, biasanya karena menu habis.
**Rumus:** `100.0 * count(order_items WHERE dibatalkan) / count(order_items)`.
**Sumber:** `order_items.dibatalkan`.
**Fungsi untuk manager:** setiap pembatalan adalah tamu yang pesanannya tidak bisa dipenuhi. Bila
angkanya naik, stok bahan perlu diperiksa, atau menu yang sering habis perlu ditandai tidak tersedia
lebih awal.
**Contoh:** 3.398 / 133.535 = **2,5 persen**.

#### `dapur.item_per_pesanan` (prioritas O)
**Arti:** Rata-rata berapa porsi dalam satu pesanan.
**Contoh:** **9,09 baris** per pesanan, atau **11,83 porsi** per pesanan. Dua angka berbeda dan
keduanya benar: satu baris pesanan adalah satu jenis menu dengan `jumlah` porsi di dalamnya.
**Fungsi untuk manager:** indikator beban dapur. Satu pesanan berisi dua belas jenis menu berarti
koki memasak dua belas hal sekaligus untuk satu meja.

---

### 6.4 Metrik pendapatan dan belanja

Tidak disebut eksplisit di rubrik, tetapi mustahil dipisahkan dari "hasil analisis", dan manager
pasti menanyakannya.

#### `belanja.total` (prioritas W)
**Arti:** Total nilai tagihan pada rentang ini.
**Rumus:** `sum(bills.total)` untuk tagihan berstatus `lunas`. `bills.total` sudah termasuk pajak.
**Sumber:** `bills`. Bukan `payments`, karena tagihan bisa belum lunas atau dibatalkan.
**Contoh:** **Rp3.065.142.000** untuk 11.997 tagihan lunas.

#### `belanja.rata_rata_per_kunjungan` (prioritas W)
**Arti:** Rata-rata satu rombongan membelanjakan berapa.
**Rumus:** `belanja.total / count(queue_entries berstatus duduk)`. **Bukan** dibagi jumlah tagihan:
karena `bills.dining_session_id` unik, jumlah tagihan lunas 11.997 sama dengan jumlah kunjungan yang
duduk, tetapi penyebut yang benar adalah kunjungan, supaya kunjungan tanpa tagihan ikut terhitung
sebagai nol dan rata-ratanya tidak terlalu tinggi.
**Fungsi untuk manager:** angka yang dihafal pemilik warung. Dipakai menilai apakah kenaikan harga
atau menu baru benar-benar menambah pemasukan.
**Contoh:** Rp3.065.142.000 / 13.037 kunjungan = **Rp235.111**. Bila dibagi 11.997 tagihan lunas,
hasilnya **Rp255.492**; angka itu rata-rata per **tagihan**, dan lebih tinggi karena kunjungan yang
pergi tanpa membayar tidak ikut dibagi. Sebutkan penyebutnya saat menampilkan, atau manager akan
mengira ada dua kebenaran.

#### `belanja.median_per_kunjungan` (prioritas W)
**Arti:** Setengah rombongan membelanjakan kurang dari angka ini.
**Contoh:** **Rp252.500**, sedangkan rata-rata Rp235.111. Median lebih tinggi dari rata-rata berarti
ada sedikit rombongan kecil yang menekan rata-rata ke bawah.
**Fungsi untuk manager:** bersama p90, memberi gambaran tamu khas dan tamu besar.

#### `belanja.p90_per_kunjungan` (prioritas B)
**Arti:** Sepuluh persen rombongan membelanjakan lebih dari angka ini.
**Contoh:** **Rp383.000**.
**Fungsi untuk manager:** batas atas yang wajar. Berguna untuk menyiapkan paket atau meja besar.

#### `belanja.per_orang` (prioritas W)
**Arti:** Rata-rata satu orang membelanjakan berapa.
**Rumus:** `belanja.total / sum(jumlah_orang)`.
**Contoh:** Rp3.065.142.000 / 51.941 orang = **Rp59.012 per orang**.
**Fungsi untuk manager:** angka yang bisa dibandingkan dengan warung lain, karena tidak terpengaruh
ukuran rombongan.

#### `belanja.per_metode[]` (prioritas B)
**Arti:** Berapa bagian pendapatan dari QRIS dan dari tunai.
**Rumus:** `sum(payments.jumlah)` per `metode`, hanya `status = 'berhasil'`. Nilai sah:
`qris_simulasi`, `tunai_kasir`.
**Sumber:** `payments`. **Bukan** `bills`, karena satu tagihan bisa dibayar beberapa bagian dengan
metode berbeda.
**Contoh:**

| Metode | Nilai | Bagian |
|---|---|---|
| `qris_simulasi` | Rp1.683.580.914 | **54,9 persen** |
| `tunai_kasir` | Rp1.381.561.086 | **45,1 persen** |

**Fungsi untuk manager:** kas yang perlu disiapkan di kasir, dan perkiraan biaya layanan QRIS.

#### `belanja.pembayaran_batal_persen` (prioritas O)
**Arti:** Berapa persen nilai pembayaran yang dibatalkan.
**Contoh:** Rp48.403.538 dari Rp3.113.545.538 = **1,6 persen**.
**Fungsi untuk manager:** indikator masalah teknis pada QRIS. Bila naik tiba-tiba, periksa penyedia
pembayaran sebelum menyalahkan kasir.

---

### 6.5 Metrik menu, hasil analisis (rubrik: "hasil analisis")

Kelompok ini yang paling terasa manfaatnya, dan yang paling tidak ada sekarang.

#### `menu.porsi_terjual` (prioritas W)
**Arti:** Total porsi yang terjual pada rentang ini.
**Rumus:** `sum(order_items.jumlah) WHERE NOT dibatalkan`.
**Sumber:** `order_items`, semesta A.
**Contoh:** **173.681 porsi**.
**Catatan:** satu baris `order_items` bisa berisi lebih dari satu porsi, jadi `count(*)` salah;
yang benar `sum(jumlah)`.

#### `menu.porsi_per_orang` (prioritas W)
**Arti:** Rata-rata satu tamu memesan berapa porsi.
**Rumus:** `menu.porsi_terjual / sum(kunjungan.jumlah_orang)`.
**Contoh:** 173.681 / 51.941 = **3,34 porsi per orang**.
**Fungsi untuk manager:** angka perencanaan bahan. Bila tamu turun 10 persen tetapi angka ini tetap,
kebutuhan bahan tidak berubah sebanyak yang dikira.

#### `menu.teratas_porsi[]` (prioritas W)
**Arti:** Menu dengan porsi terjual terbanyak.
**Rumus:** kelompokkan `order_items` per `nama_menu`, `sum(jumlah)` menurun, pemutus urutan nama
menu menaik, ambil N (bawaan 10).
**Fungsi untuk manager:** apa yang paling sering keluar dari dapur. Dasar perencanaan belanja bahan.
**Contoh:** Nasi 45.136; Es Teh Manis 11.029; Es Teh Tawar 7.343; Bakakak Ayam Kampung 5.541; Air
Mineral 5.392.

#### `menu.teratas_pendapatan[]` (prioritas W)
**Arti:** Menu dengan nilai penjualan terbesar. **Urutannya berbeda dari urutan porsi.**
**Rumus:** `sum(jumlah * harga_satuan)` per menu, menurun.
**Contoh:** Bakakak Ayam Kampung **Rp673.150.000**; Nasi Rp315.952.000; Nila Bakar Rp265.315.000;
Nila Cobek Rp167.210.000; Sate Sapi Rp112.530.000.
**Fungsi untuk manager:** inilah alasan dua daftar ini harus ada, bukan satu. Bakakak peringkat
**empat** menurut porsi tetapi **pertama** menurut pendapatan, karena harganya Rp120.000 per ekor
sementara Nasi Rp7.000 per porsi. Manager yang hanya melihat daftar porsi akan fokus pada nasi dan
mengabaikan menu yang sebenarnya menghidupi warung.

#### `menu.sebaran_kategori[]` (prioritas B)
**Arti:** Bagian porsi dan pendapatan per kategori menu.
**Rumus:** kelompokkan per `menu_items.kategori`, setelah `nama_menu` dicocokkan ke katalog
(aturan 9). Kategori sah: `makanan`, `minuman`, `cemilan`, `aneka_gorengan`, `sambel`.
**Semesta:** B bila dari CSV, A bila dari `order_items`.
**Contoh (CSV November):**

| Kategori | Porsi | Bagian porsi | Pendapatan |
|---|---|---|---|
| makanan | 22.228 | **59,4 persen** | Rp496.201.500 |
| minuman | 12.152 | **32,5 persen** | Rp134.025.500 |
| sambel | 1.694 | 4,5 persen | Rp10.164.000 |
| aneka_gorengan | 882 | 2,4 persen | Rp10.584.000 |
| cemilan | 483 | 1,3 persen | Rp9.692.500 |

**Fungsi untuk manager:** minuman memberi sepertiga porsi tetapi hanya seperlima pendapatan.
Sebaliknya makanan memberi tiga perlima porsi dan empat perlima pendapatan. Bila ingin menaikkan
pemasukan tanpa menambah tamu, menaikkan harga minuman sedikit lebih aman daripada menaikkan harga
lauk, karena minuman bukan alasan orang datang.

#### `menu.konsentrasi_persen` (prioritas B)
**Arti:** Berapa bagian pendapatan yang datang dari N menu teratas.
**Rumus:** `100.0 * sum(pendapatan N menu teratas) / sum(pendapatan semua)`.
**Contoh:** 5 menu teratas = **50,1 persen** pendapatan dan 43,0 persen porsi.
**Fungsi untuk manager:** risiko. Bila setengah pemasukan bergantung pada lima menu, satu bahan
yang habis atau satu harga yang salah berdampak besar. Angka di atas 70 persen berarti katalog
terlalu bergantung pada sedikit menu.

#### `menu.terbawah[]` (prioritas B)
**Arti:** Menu dengan porsi terjual paling sedikit, tetapi tetap terjual.
**Contoh (CSV November):** Garang Asem 107; Nila Goreng 128; Bala-bala 196; Cireng 201; Tahu Gejrot 235.
**Fungsi untuk manager:** bahan yang dibeli setiap hari untuk menu yang terjual tiga kali sehari
membuang uang dan ruang penyimpanan. Ini daftar untuk memutuskan menu mana yang dihapus atau dibuat
hanya akhir pekan.
**Catatan:** jangan menyimpulkan menu tidak laku dari satu bulan. Nila Goreng 128 porsi masih
memberi Rp7.590.000. Sampaikan sebagai pertanyaan, bukan keputusan.

#### `menu.tidak_terjual[]` (prioritas B)
**Arti:** Menu yang ada di katalog tetapi tidak muncul sama sekali pada rentang ini.
**Rumus:** semua `menu_items` aktif dikurangi nama yang muncul di `order_items` atau `analytics_rows`.
**Semesta:** A atau B, disebutkan mana yang dipakai. Jangan digabung.
**Contoh:** **0 menu** pada data uji (53 dari 53 terjual). Metrik ini tetap penting karena pada
aplikasi sungguhan akan muncul, dan itu temuan yang harus dilihat manager.
**Fungsi untuk manager:** menu yang tidak pernah terjual hanya memakan tempat di daftar dan
membingungkan tamu.

#### `menu.porsi_per_jenis_hari[]` (prioritas W)
**Arti:** Rata-rata porsi terjual per hari, dipisah hari biasa, akhir pekan, dan tanggal merah.
**Rumus:** `SUM(jumlah) / COUNT(DISTINCT tanggal)` per jenis hari, untuk semesta yang dipakai.
**Sumber:** `order_items` untuk semesta A, `analytics_rows` untuk semesta B.
**Jenis hari:** diturunkan dari `tanggal` ditambah daftar libur di
`api/src/config/libur-nasional.js`. Tanggal merah **tidak bisa** dikenali dari tanggal saja.
**Fungsi untuk manager:** perencanaan bahan dan staf. Bila akhir pekan dua kali hari biasa, bahan
Sabtu sampai Minggu disiapkan dua kali lipat, bukan rata-rata.
**Contoh, semesta B (November):**

| Jenis hari | Hari | Rata-rata porsi |
|---|---|---|
| hari biasa | 20 | **1.076** |
| akhir pekan | 7 | **2.276** |
| tanggal merah | **0** | tidak ada |

November 2026 **tidak memuat satu pun tanggal merah**, sehingga barisnya nol. Itu bukan kesalahan
hitung: berkas contoh memang hanya 27 hari pertama November. Semesta A (124 hari) justru memuatnya.

**Contoh, semesta A (124 hari):** hari biasa 88 hari rata-rata 75,9 grup; akhir pekan 34 hari
rata-rata **174,8 grup**; tanggal merah 2 hari rata-rata 206,5 grup.
**Catatan:** `antrean.per_jenis_hari[]` menghitung **grup**, metrik ini menghitung **porsi**.
Keduanya angka berbeda dan tidak boleh dibandingkan langsung.

#### `menu.sebaran_varian[]` (prioritas O)
**Arti:** Untuk menu yang punya ukuran, berapa bagian tiap ukuran.
**Contoh:** Bakakak Sedang 830 porsi, Besar 355. Nila Bakar Sedang 648, Besar 302.
**Fungsi untuk manager:** ukuran besar terjual sekitar sepertiga. Bila bahan ukuran besar sering
tersisa, porsinya bisa diperkecil atau harganya disesuaikan.

#### `menu.nilai_per_porsi` (prioritas O)
**Arti:** Rata-rata harga satu porsi, dihitung dari data penjualan.
**Rumus:** `sum(jumlah * harga_satuan) / sum(jumlah)`.
**Contoh:** Rp660.667.500 / 37.439 = **Rp17.647** dari CSV. Dari data operasional,
Rp3.065.142.000 / 173.681 = **Rp17.648**. Selisih satu rupiah itu bukan kesalahan: kedua semesta
memang berbeda, dan justru membuktikan keduanya tidak boleh digabung.
**Fungsi untuk manager:** memantau apakah bauran menu bergeser ke menu murah. Bila angka ini turun
sementara jumlah tamu tetap, tamu memilih menu lebih murah dan pemasukan akan turun menyusul.

---

### 6.6 Ringkasan survei (rubrik: "ringkasan survei")

#### `survei.partisipasi_persen` (prioritas W)
**Arti:** Berapa persen tamu yang mengisi survei.
**Rumus:** `100.0 * count(surveys) / count(dining_sessions berstatus selesai)` pada rentang yang sama.
**Fungsi untuk manager:** tanpa angka ini, "rating 4,8 dari 12 orang" terlihat bagus padahal 12 dari
1.200 tamu. Angka partisipasi di bawah 10 persen berarti ratingnya tidak mewakili siapa pun.
Bila penyebut nol, kirim `null`, bukan 0.

#### `survei.rating_aspek[]` (prioritas B)
**Arti:** Rata-rata per aspek: `rating_rasa`, `rating_waktu_tunggu`, `rating_pelayanan`.
**Sumber:** tiga kolom di `surveys`, masing-masing boleh kosong.
**Fungsi untuk manager:** inilah yang bisa ditindaklanjuti. Rating keseluruhan 4,2 tidak memberi
tahu apa yang harus diperbaiki; `waktu_tunggu` 3,1 sementara `rasa` 4,7 memberi tahu persis.
**Catatan:** ketiganya bisa null secara terpisah. Rata-rata hanya dari yang terisi, dan jumlah
penjawabnya dilaporkan per aspek.

#### `survei.sebaran_sentimen[]` (prioritas B)
**Arti:** Berapa komentar positif, negatif, dan campuran.
**Sumber:** `surveys.sentimen`. Nilai sah **`positif`, `negatif`, `campuran`** (migration 006).
Nilai lama `netral` sudah tidak dipakai; jangan menulis filter untuknya.
**Syarat:** hanya baris dengan `status_analisis = 'selesai'`. Baris `menunggu` belum punya sentimen,
dan menghitungnya sebagai netral akan menggeser hasil.
**Fungsi untuk manager:** komposisi, bukan sekadar rata-rata. Dua puluh positif dan dua puluh negatif
memberi rata-rata yang sama dengan empat puluh netral, padahal masalahnya jauh berbeda.

#### `survei.kategori_terbanyak[]` (prioritas B)
**Arti:** Keluhan terbanyak menurut kategori: `rasa`, `waktu_tunggu`, `pelayanan`, `kebersihan`,
`lainnya`.
**Sumber:** `surveys.kategori` (tipe larik).
**Fungsi untuk manager:** mengurutkan perbaikan. Bila `waktu_tunggu` mendominasi, jawabannya
menambah kapasitas, bukan mengganti menu.
**Ketergantungan:** kolom ini diisi oleh klasifikasi AI milik Daffa. Selama `status_analisis` masih
`menunggu`, metrik ini kosong dan itu **bukan** kesalahan query.

#### `survei.tren_rating[]` (prioritas O)
**Arti:** Rata-rata rating per pekan sepanjang rentang.
**Fungsi untuk manager:** melihat apakah perubahan yang dilakukan berbulan lalu berdampak.

---

## 7. Panel ringkasan menu (diusulkan)

> **Status: usulan, belum disetujui.** Perlu persetujuan Juanda (endpoint), Roy (panel), dan Daffa
> (kategori menu). Bila ditolak, bagian ini dihapus dan bagian 4 dan 6 tidak berubah.

`orders` dan `order_items` berisi 0 baris karena repo tidak punya seed transaksi. Panel ini satu-satunya
yang bisa menampilkan angka sebelum ada pesanan nyata.

**Isi panel.** Tabel sepuluh menu teratas dengan kolom porsi dan pendapatan, bisa diurutkan menurut
keduanya. Di bawahnya batang porsi harian, diringkas per 7 hari bila rentang lebih dari 14 tanggal.
Satu baris total di atasnya: porsi, pendapatan, jumlah menu, jumlah baris.

**Angka contoh** dari `docs/contoh/analitik_contoh.csv`, 27 tanggal (1 sampai 27 November 2026):

| Angka | Nilai |
|---|---|
| Total porsi | 37.439 |
| Total pendapatan | Rp660.667.500 |
| Nilai per porsi | Rp17.647 |
| Jumlah menu | 53 |
| Jumlah tanggal | 27 |
| Jumlah baris | 1.554 |

**Sepuluh teratas menurut porsi**

| # | Menu | Porsi | Pendapatan |
|---|---|---|---|
| 1 | Nasi | 9.736 | Rp68.152.000 |
| 2 | Es Teh Manis | 2.409 | Rp14.454.000 |
| 3 | Es Teh Tawar | 1.580 | Rp4.740.000 |
| 4 | Bakakak Ayam Kampung | 1.185 | Rp143.975.000 |
| 5 | Air Mineral | 1.182 | Rp5.910.000 |
| 6 | Nila Bakar | 950 | Rp58.070.000 |
| 7 | Teh Manis Panas | 799 | Rp4.794.000 |
| 8 | Es Jeruk | 776 | Rp11.640.000 |
| 9 | Cobek Belut | 738 | Rp18.450.000 |
| 10 | Karedok | 691 | Rp13.820.000 |

**Sepuluh teratas menurut pendapatan**

| # | Menu | Pendapatan | Porsi |
|---|---|---|---|
| 1 | Bakakak Ayam Kampung | Rp143.975.000 | 1.185 |
| 2 | Nasi | Rp68.152.000 | 9.736 |
| 3 | Nila Bakar | Rp58.070.000 | 950 |
| 4 | Nila Cobek | Rp36.355.000 | 585 |
| 5 | Sate Sapi | Rp24.365.000 | 443 |
| 6 | Cobek Belut | Rp18.450.000 | 738 |
| 7 | Es Teh Manis | Rp14.454.000 | 2.409 |
| 8 | Karedok | Rp13.820.000 | 691 |
| 9 | Es Jeruk | Rp11.640.000 | 776 |
| 10 | Ayam Goreng Bawang | Rp11.500.000 | 460 |

Bakakak Ayam Kampung peringkat empat menurut porsi tetapi pertama menurut pendapatan: Rp143.975.000
dari 1.185 ekor, sedangkan Nasi Rp68.152.000 dari 9.736 porsi. Lima menu teratas menyumbang 50,1 persen
pendapatan dan 43,0 persen porsi.

**Query: sepuluh teratas menurut porsi**

```sql
SELECT a.nama_menu,
       SUM(a.jumlah)::int                                      AS porsi,
       SUM(a.jumlah::bigint * a.harga_satuan::bigint)::bigint    AS pendapatan
FROM analytics_rows a
WHERE a.tanggal BETWEEN :dari AND :sampai
GROUP BY a.nama_menu
ORDER BY porsi DESC, a.nama_menu ASC
LIMIT :batas;
```

Menurut pendapatan: query sama, `ORDER BY pendapatan DESC, a.nama_menu ASC`.

**Query: tren porsi harian**

```sql
SELECT a.tanggal, SUM(a.jumlah)::int AS porsi
FROM analytics_rows a
WHERE a.tanggal BETWEEN :dari AND :sampai
GROUP BY a.tanggal
ORDER BY a.tanggal;
```

**Query: ringkasan periode**

```sql
SELECT SUM(a.jumlah)::int                                    AS total_porsi,
       SUM(a.jumlah::bigint * a.harga_satuan::bigint)::bigint  AS total_pendapatan,
       ROUND(SUM(a.jumlah::bigint * a.harga_satuan::bigint)::numeric
             / NULLIF(SUM(a.jumlah), 0))::int                  AS nilai_per_porsi,
       COUNT(DISTINCT a.nama_menu)::int                        AS jumlah_menu,
       COUNT(DISTINCT a.tanggal)::int                          AS jumlah_tanggal,
       COUNT(*)::int                                           AS total_baris
FROM analytics_rows a
WHERE a.tanggal BETWEEN :dari AND :sampai;
```

Ketiganya sudah dijalankan ke Postgres 5434 dan mengembalikan angka di tabel atas.

Dua hal yang mudah salah. Harga diambil dari `harga_satuan` unggahan, bukan katalog sekarang, supaya
laporan lama tidak berubah saat harga naik. `jumlah::bigint` sebelum dikalikan `harga_satuan`, karena
keduanya `integer` dan perkaliannya meluap di atas Rp2,1 miliar. `NULLIF` pada pembagi supaya periode
kosong mengembalikan null, bukan gagal.

**Belum diputuskan**

| Kode | Pertanyaan | Saran | Pemilik |
|---|---|---|---|
| P1 | Endpoint baru `GET /analytics/ringkasan`, atau menumpang `/analytics/uploads/:id`? | endpoint baru, karena yang ada hanya memuat satu unggahan | Juanda |

---
