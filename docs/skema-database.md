# Skema Database Sumping.ai

> **Status: v1 dipakai tim** (dikunci 22 November 2026; + 2 tabel analitik 28 November 2026, migration 007)
> Penanggung jawab: Juanda Sitorus · Database: PostgreSQL 16 · Cabang: Warung Pengkolan Jati Cabang 2

Dokumen ini berisi rancangan 15 tabel database untuk aplikasi Sumping.ai (13 tabel inti + 2 tabel analitik). Setelah disetujui tim,
rancangan ini **dikunci** dan menjadi acuan bersama untuk backend, frontend, data sintetis, dan layanan AI.
Perubahan setelah dikunci harus dibahas dulu di grup tim.

**Cara mereview:** baca bagian tabel yang berhubungan dengan pekerjaanmu (lihat [Untuk tiap anggota tim](#untuk-tiap-anggota-tim)),
lalu tulis pertanyaan atau usulan perubahan di grup sebelum tanggal kunci.

---

## Daftar isi

1. [Gambaran besar](#gambaran-besar)
2. [Konvensi](#konvensi)
3. Tabel:
   [users](#1-users--akun-staf) ·
   [tables](#2-tables--meja) ·
   [queue_entries](#3-queue_entries--waiting-list) ·
   [bookings](#4-bookings--booking-tempat) ·
   [menu_items](#5-menu_items--menu) ·
   [menu_variants](#6-menu_variants--varian-dan-harga) ·
   [dining_sessions](#7-dining_sessions--kunjungan) ·
   [orders](#8-orders--pesanan) ·
   [order_items](#9-order_items--isi-pesanan) ·
   [bills](#10-bills--tagihan) ·
   [payments](#11-payments--pembayaran) ·
   [surveys](#12-surveys--survei-kepuasan) ·
   [settings](#13-settings--pengaturan) ·
   [analytics_imports](#14-analytics_imports--upload-data-penjualan-migration-007) ·
   [analytics_rows](#15-analytics_rows--isi-data-penjualan) ·
   [waiter_calls](#16-waiter_calls--panggil-pelayan-migration-009) ·
   [menu_reviews](#17-menu_reviews--ulasan-menu-migration-010) ·
   [stock_logs](#18-stock_logs--riwayat-stok-porsi-migration-013)
4. [Data awal](#data-awal)
5. [Untuk tiap anggota tim](#untuk-tiap-anggota-tim)
6. [Pertanyaan untuk PIC](#pertanyaan-untuk-pic)
7. [Perubahan dari dokumen Pembagian Tugas](#perubahan-dari-dokumen-pembagian-tugas)

---

## Gambaran besar

Alur restoran dan tabel yang mencatatnya:

```
Staf login ─► Pelanggan datang ─► (penuh?) antre ─► duduk di meja ─► pesan ─► dapur ─► bayar ─► survei
  users                          queue_entries     dining_sessions   orders     orders   bills     surveys
                                 bookings          tables            order_items         payments
```

**`dining_sessions` (kunjungan) adalah penghubung utama.** Satu kunjungan = satu grup pelanggan di satu meja,
dari duduk sampai pergi. Pesanan, tagihan, dan survei semuanya menempel ke kunjungan, sehingga pelanggan yang
**langsung duduk tanpa antre** tetap tercatat lengkap.

```mermaid
erDiagram
    users ||--o{ orders : "mencatat (waiters)"
    users ||--o{ payments : "menerima (kasir)"
    users ||--o{ dining_sessions : "mendudukkan"
    tables ||--o{ dining_sessions : "dipakai"
    tables |o--o{ tables : "gabung meja"
    bookings |o--o| queue_entries : "masuk antrean"
    bookings |o--o| dining_sessions : "langsung duduk"
    queue_entries |o--o| dining_sessions : "dipanggil lalu duduk"
    queue_entries |o--o{ orders : "pre-order"
    dining_sessions ||--o{ orders : "punya"
    orders ||--|{ order_items : "berisi"
    menu_items ||--|{ menu_variants : "punya"
    menu_variants ||--o{ order_items : "dipesan"
    dining_sessions ||--o| bills : "ditagih"
    bills ||--|{ payments : "dibayar"
    dining_sessions ||--o| surveys : "dinilai"
    users ||--o{ analytics_imports : "upload (manager)"
    analytics_imports ||--|{ analytics_rows : "berisi"
    menu_variants |o--o{ analytics_rows : "dikenali"
```

---

## Konvensi

| Hal | Aturan |
|---|---|
| Nama tabel | Bahasa Inggris, huruf kecil, jamak (`orders`, `menu_items`) |
| Nama kolom | Bahasa Indonesia, `snake_case` (`jumlah_orang`, `waktu_duduk`) |
| Primary key | `id BIGINT GENERATED ALWAYS AS IDENTITY` |
| Foreign key | `<tabel_tunggal>_id`, misalnya `table_id`, `dining_session_id` |
| Uang | `INTEGER` dalam rupiah, **tanpa desimal** (Rp12.000 = `12000`) |
| Waktu | `TIMESTAMPTZ` (zona waktu disimpan, ditampilkan sebagai WIB) |
| Status / pilihan tetap | `TEXT` + `CHECK (... IN (...))` |
| Nomor HP | Disimpan format `62...`, total 10–15 angka (`0812...` dan `+62812...` dinormalkan jadi `62812...`; dijaga `CHECK`) |
| Token publik | Teks acak **base64url** (huruf, angka, `-`, `_`), 16–100 karakter, tidak bisa ditebak, untuk link tanpa login. Buat dengan `crypto.randomBytes(16).toString('base64url')` |
| Hapus data | **Tidak dihapus**, tapi dinonaktifkan (`aktif = false`) agar riwayat tetap utuh |
| Kolom waktu standar | `created_at`, `updated_at` (`TIMESTAMPTZ`, otomatis; `updated_at` diisi trigger `set_updated_at()` setiap UPDATE). Pengecualian: `order_items` dan `surveys` hanya `created_at`, karena perubahannya sudah tercatat di `waktu_batal`, `waktu_disampaikan`, `waktu_siap`, `waktu_dianalisis` |
| Teks wajib | Nama/nomor tidak boleh kosong atau hanya spasi |
| Hapus baris induk | FK ke staf pencatat (`*_oleh`) dan `gabung_dengan`: `ON DELETE SET NULL`. FK lain, termasuk yang boleh kosong seperti `booking_id` dan `queue_entry_id`: `ON DELETE RESTRICT` (ditolak) |
| Status ↔ waktu | Kolom waktu yang menandai status (`waktu_dipanggil`, `waktu_batal`, …) **wajib terisi** saat status itu tercapai (dijaga `CHECK`) |

Keterangan kolom: ✅ wajib diisi (`NOT NULL`), — boleh kosong.

---

## 1. `users` — Akun staf

Akun staf yang boleh login. **Pelanggan tidak punya akun** (halaman pelanggan dibuka lewat QR tanpa login).

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `id` | BIGINT | ✅ | Primary key |
| `nama` | VARCHAR(100) | ✅ | Nama tampilan, misalnya "Asep Waiters" |
| `username` | VARCHAR(50) | ✅ | **Unik**, wajib huruf kecil, minimal 3 karakter (dijaga `CHECK`). Dipakai untuk login |
| `password_hash` | TEXT | ✅ | Hash bcrypt. Password asli tidak pernah disimpan |
| `peran` | TEXT | ✅ | `penerima_tamu` / `waiters` / `dapur` / `kasir` / `manager` |
| `aktif` | BOOLEAN | ✅ | Bawaan `true`. Staf yang berhenti dinonaktifkan, bukan dihapus |
| `email` | VARCHAR(254) | — | Migration 018 (9 Des): **hanya manager dan kasir**, untuk kode MFA dan lupa password. Unik, huruf kecil. Diisi staf sendiri saat login pertama, tersimpan setelah kode ke email itu benar |
| `password_diubah_pada` | TIMESTAMPTZ | — | Migration 018: tiket akses yang dibuat sebelum waktu ini ditolak (reset password mengakhiri semua sesi) |
| `created_at`, `updated_at` | TIMESTAMPTZ | ✅ | |

**Aturan:**
- `dapur` mencakup dapur dan checker (memakai layar yang sama, yaitu Kitchen Display).
- Kolom `aktif` dicek **di setiap request**, bukan hanya saat login, supaya akun yang dinonaktifkan langsung tidak bisa dipakai.
- Tanpa nomor HP staf. Email hanya untuk manager dan kasir (MFA dan lupa password, 9 Des); peran lain tetap tanpa email.
- **Tabel pendukung (migration 018):** `kode_email` (`user_id`, `tujuan` `mfa`/`reset_password`, `kode_hash` HMAC, `email` tujuan, `percobaan` maks 5, `kedaluwarsa` 5 menit / 30 menit, `dipakai_pada`) dan `mfa_perangkat` (`user_id`, `token_hash` unik, `kedaluwarsa` 12 jam; perangkat kasir yang diingat). Keduanya ikut terhapus kalau akun dihapus.

---

## 2. `tables` — Meja

27 meja Cabang 2 beserta statusnya saat ini.

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `id` | BIGINT | ✅ | Primary key |
| `nomor` | VARCHAR(10) | ✅ | **Unik**. `M01`–`M18` (indoor), `S01`–`S09` (saung) |
| `area` | TEXT | ✅ | `indoor` / `saung` |
| `kapasitas` | INTEGER | ✅ | Jumlah kursi, `> 0` |
| `status` | TEXT | ✅ | `kosong` / `terisi` / `perlu_dibersihkan`. Bawaan `kosong` |
| `qr_token` | TEXT | ✅ | **Unik**, acak, minimal 16 karakter. Isi QR meja: `/m/<qr_token>` |
| `gabung_dengan` | BIGINT → `tables.id` | — | Meja tambahan menunjuk ke **meja utama** saat digabung |
| `aktif` | BOOLEAN | ✅ | Bawaan `true`. Meja rusak/renovasi dinonaktifkan |
| `created_at`, `updated_at` | TIMESTAMPTZ | ✅ | |

**Siklus status:** `kosong → terisi → kosong` (30 Nov: selesai kunjungan langsung `kosong`; `perlu_dibersihkan`
tetap ada di CHECK untuk data lama, tetapi tidak lagi dipakai alur utama)

**Aturan:**
- QR meja **hanya menerima pesanan** kalau meja punya kunjungan `aktif` (status `terisi`).
- `qr_token` acak, bukan nomor meja, agar alamat meja lain tidak bisa ditebak (mencegah pesanan iseng).
- `gabung_dengan` tidak boleh menunjuk ke dirinya sendiri, dan **hanya terisi selama meja `terisi`**
  (dijaga `CHECK`; saat kunjungan selesai, status dan `gabung_dengan` diubah dalam satu UPDATE).
- Gabung meja hanya di **area yang sama**, dan meja tujuan harus **meja utama** yang aktif (tidak berantai).
  Dijaga kode backend karena melibatkan beberapa baris.
- **Saran meja** (tanpa kolom tambahan): meja `aktif`, `kosong`, `kapasitas ≥ jumlah orang`, pilih yang **terkecil yang muat**.
  Tidak ada yang muat → sarankan gabung meja → tetap tidak muat → waiting list.

---

## 3. `queue_entries` — Waiting list

Satu baris = satu grup yang antre saat restoran penuh. Daftar sendiri lewat QR pintu, atau didaftarkan penerima tamu.

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `id` | BIGINT | ✅ | Primary key |
| `tanggal` | DATE | ✅ | Nomor antrean diulang tiap hari. Bawaan tanggal hari ini (WIB) |
| `nomor` | INTEGER | ✅ | `> 0`, ditampilkan sebagai `A037`. **Unik per `tanggal`** |
| `nama` | VARCHAR(100) | ✅ | |
| `no_hp` | VARCHAR(20) | ✅ | Format `62...`, untuk link WhatsApp |
| `jumlah_orang` | INTEGER | ✅ | 1–30 |
| `sumber` | TEXT | ✅ | `walk_in` / `booking`. Bawaan `walk_in`. **Walk-in didahulukan** |
| `booking_id` | BIGINT → `bookings.id` | — | **Unik** (satu booking paling banyak sekali masuk antrean). Wajib terisi jika `sumber = booking`, wajib kosong jika `walk_in` |
| `didaftarkan_oleh` | BIGINT → `users.id` | — | Kosong = daftar sendiri lewat QR |
| `status` | TEXT | ✅ | Lihat di bawah. Bawaan `menunggu` |
| `jumlah_hadir` | INTEGER | — | Wajib saat `hadir_sebagian`. 1–30 dan ≤ `jumlah_orang` |
| `token` | TEXT | ✅ | **Unik**, acak. Halaman status pelanggan: `/antrean/<token>` |
| `estimasi_menit` | INTEGER | — | Estimasi model AI saat mendaftar |
| `estimasi_min`, `estimasi_max` | INTEGER | — | Rentang estimasi ("25–45 menit"). Berpasangan, `0 ≤ min ≤ max`, dan `estimasi_menit` di dalam rentang |
| `waktu_daftar` | TIMESTAMPTZ | ✅ | Bawaan sekarang |
| `waktu_dipanggil` | TIMESTAMPTZ | — | Awal hitungan toleransi 5 menit. Wajib saat `dipanggil`, `hadir_sebagian`, `duduk`, `dilewati` |
| `waktu_duduk` | TIMESTAMPTZ | — | Wajib saat `hadir_sebagian`, `duduk` |
| `waktu_selesai` | TIMESTAMPTZ | — | Wajib saat `dilewati` atau `batal` |
| `created_at`, `updated_at` | TIMESTAMPTZ | ✅ | |

**Status:**

```
menunggu ──► dipanggil ──► duduk
   ▲             │    └──► hadir_sebagian ──► duduk   (sebagian grup datang dulu, sisanya menyusul)
   └─────────────┤                                     
  (batal memanggil, waktu_dipanggil dikosongkan)
                 └──► dilewati              (tidak datang 5 menit setelah dipanggil, otomatis; final)
menunggu / dipanggil ──► batal
```

Status **aktif** = `menunggu`, `dipanggil`, `hadir_sebagian`.

**Aturan:**
- **Satu `no_hp` hanya boleh punya satu antrean aktif** (unique index parsial).
- `(tanggal, nomor)` unik → tidak ada nomor ganda walau 150 antrean aktif.
- **Posisi antrean tidak disimpan**, dihitung saat dibuka: jumlah `menunggu` di depannya, walk-in dulu lalu urut `waktu_daftar`.
- Meja yang didapat dicatat di `dining_sessions.queue_entry_id`, bukan di sini.
- `estimasi_menit` dibandingkan dengan `waktu_duduk − waktu_daftar` untuk mengukur akurasi model.

---

## 4. `bookings` — Booking tempat

Fitur tambahan. Menggantikan booking manual lewat WhatsApp.

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `id` | BIGINT | ✅ | Primary key |
| `kode` | VARCHAR(10) | ✅ | **Unik**, pendek dan mudah diucapkan: `BK-` + 4–7 huruf besar/angka, contoh `BK-7F3Q` |
| `token` | TEXT | ✅ | **Unik**, acak. Halaman booking pelanggan (lihat/batalkan) |
| `nama` | VARCHAR(100) | ✅ | |
| `no_hp` | VARCHAR(20) | ✅ | Format `62...` |
| `jumlah_orang` | INTEGER | ✅ | 1–30 |
| `waktu_booking` | TIMESTAMPTZ | ✅ | Jam kedatangan |
| `catatan` | TEXT | — | Maks 200 karakter, misalnya "minta saung" |
| `status` | TEXT | ✅ | `aktif` / `hadir` / `batal_otomatis` / `dibatalkan`. Bawaan `aktif` |
| `dibuat_oleh` | BIGINT → `users.id` | — | Kosong = booking online oleh pelanggan |
| `waktu_hadir` | TIMESTAMPTZ | — | Wajib saat `hadir` |
| `waktu_batal` | TIMESTAMPTZ | — | Wajib saat `batal_otomatis` / `dibatalkan` |
| `waktu_diingatkan` | TIMESTAMPTZ | — | Kapan pengingat 30 menit sebelum jam booking dikirim ke staf (migration 015). Kosong = belum diingatkan |
| `created_at`, `updated_at` | TIMESTAMPTZ | ✅ | |

**Status:**

```
aktif ──► hadir            (datang ≤ 15 menit setelah jam booking → masuk antrean / langsung duduk)
  ├────► batal_otomatis    (lewat 15 menit, dibatalkan sistem)
  └────► dibatalkan        (oleh pelanggan / staf)
```

**Aturan** (angka disimpan di `settings`, bisa diubah manager):

| Aturan | Nilai awal | Dijaga oleh |
|---|---|---|
| Hanya hari biasa (bukan Sabtu, Minggu, libur nasional) | — | Kode + kalender bersama `shared/data/libur-nasional.json` |
| Jam booking | 09:00–17:00 | Kode |
| Maksimal per hari | 10 booking (grup); booking batal tidak dihitung | Kode |
| Paling lambat | 6 jam sebelum jam kedatangan | Kode |
| Paling jauh | 14 hari ke depan | Kode |
| Toleransi telat | 15 menit, lalu batal otomatis | Pengecek berkala (tiap 1 menit) |
| Satu `no_hp` satu booking `aktif` per hari (tanggal **WIB** dari `waktu_booking`) | — | Database (unique index parsial) |

Booking **tidak mengunci meja tertentu**. Saat datang, pelanggan booking masuk antrean di bawah walk-in,
atau langsung duduk kalau ada meja kosong.

---

## 5. `menu_items` — Menu

53 menu Cabang 2. Harga ada di `menu_variants`.

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `id` | BIGINT | ✅ | Primary key |
| `nama` | VARCHAR(100) | ✅ | **Unik** |
| `kategori` | TEXT | ✅ | `makanan` / `sambel` / `cemilan` / `aneka_gorengan` / `minuman` |
| `deskripsi` | TEXT | — | Penjelasan menu Sunda, dipakai menu digital dan asisten AI |
| `satuan` | VARCHAR(50) | — | `per 10 tusuk`, `per 4 pcs`, `per porsi isi 4` |
| `tag` | TEXT[] | ✅ | Boleh kosong `{}`. Contoh `{ayam, pedas}`. Untuk filter preferensi dan rekomendasi |
| `kelas_masak` | TEXT | ✅ | `cepat` / `normal` / `lama`. **Tanpa nilai bawaan** (wajib diisi). Gorengan, sambel, minuman = `cepat` |
| `andalan` | BOOLEAN | ✅ | Bawaan `false`. Bakakak Ayam Kampung = `true` |
| `foto_url` | TEXT | — | Foto dari Instagram/Google Maps (diizinkan PIC) |
| `tersedia` | BOOLEAN | ✅ | Bawaan `true`. Tombol **"habis"** dari dapur |
| `aktif` | BOOLEAN | ✅ | Bawaan `true`. Menu yang tidak dijual lagi |
| `created_at`, `updated_at` | TIMESTAMPTZ | ✅ | |

- `tersedia = false` → **habis sementara** (tidak bisa dipesan, tidak direkomendasikan, asisten menjawab "habis").
- `aktif = false` → **tidak dijual lagi** (hilang dari daftar menu, riwayat pesanan tetap utuh).

---

## 6. `menu_variants` — Varian dan harga

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `id` | BIGINT | ✅ | Primary key. **Ini yang dipilih saat memesan** |
| `menu_item_id` | BIGINT → `menu_items.id` | ✅ | |
| `nama` | VARCHAR(50) | ✅ | `Reguler`, `Kecil`, `Sedang`, `Besar`, `Es`, `Panas` |
| `harga` | INTEGER | ✅ | Rupiah, `> 0` (menu Rp0 tidak bisa dibayar karena bagian pembayaran wajib `> 0`) |
| `tersedia` | BOOLEAN | ✅ | Bawaan `true`. Tombol **"habis" per ukuran**, misalnya Bakakak Besar habis tetapi Sedang masih ada |
| `aktif` | BOOLEAN | ✅ | Bawaan `true` |
| `stok` | INTEGER | — | Migration 013 (1 Des): sisa porsi ukuran ini, `>= 0`. **Kosong = stok tidak dihitung** (tanpa batas). Berkurang saat pesanan masuk dapur; 0 → `tersedia = false` otomatis, diisi lagi → `tersedia = true`. Riwayatnya di `stock_logs` |
| `created_at`, `updated_at` | TIMESTAMPTZ | ✅ | |

**Aturan:**
- **Setiap menu wajib punya minimal 1 varian aktif** (dijaga kode backend). Menu dengan satu harga diberi varian `Reguler`.
  Jadi pesanan **selalu** menunjuk ke varian.
- `(menu_item_id, nama)` unik.
- Habis bisa ditandai di **dua tingkat** (dikonfirmasi tim 22 Nov: habis per ukuran pernah terjadi):
  - `menu_items.tersedia = false` → **semua ukuran** habis (contoh: belut habis).
  - `menu_variants.tersedia = false` → **hanya ukuran itu** yang habis (contoh: Bakakak Besar).
  - Satu varian **bisa dipesan** hanya jika menu dan varian sama-sama `aktif` dan `tersedia`.

Menu yang punya lebih dari satu varian (dari menu cetak + konfirmasi tim 22 Nov):

| Menu | Varian |
|---|---|
| Bakakak Ayam Kampung | `Sedang` Rp120.000 · `Besar` Rp125.000 |
| Nila Bakar, Nila Cobek, Nila Goreng | `Sedang` (±300 gr) Rp50.000 · `Besar` (±750 gr) Rp85.000 — berat ditulis di `deskripsi` |
| Lemon Tea | `Es` Rp15.000 · `Panas` Rp15.000 |

Menu lain cukup satu varian `Reguler`, contoh Sambel Terasi → `Reguler` Rp6.000.

---

## 7. `dining_sessions` — Kunjungan

Satu baris = satu grup yang duduk di satu meja, **dari duduk sampai pergi**.

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `id` | BIGINT | ✅ | Primary key |
| `table_id` | BIGINT → `tables.id` | ✅ | Meja utama (kalau gabung meja) |
| `queue_entry_id` | BIGINT → `queue_entries.id` | — | **Unik**. Terisi kalau lewat waiting list |
| `booking_id` | BIGINT → `bookings.id` | — | **Unik**. Terisi kalau booking lalu langsung duduk |
| `jumlah_orang` | INTEGER | ✅ | 1–30, jumlah yang benar-benar duduk |
| `status` | TEXT | ✅ | `aktif` / `selesai`. Bawaan `aktif` |
| `token` | TEXT | ✅ | **Unik**, acak. Link pribadi grup ini untuk **tagihan dan survei**: `/kunjungan/<token>` |
| `pin` | VARCHAR(4) | ✅ | 4 angka (`CHECK`), dibuat acak saat duduk (migration `008`, 30 Nov). Disampaikan penerima tamu; HP yang scan QR menukarnya dengan `token`. Tidak unik (hanya berlaku untuk meja dan kunjungan ini). Bawaan database `random()` hanya pengaman untuk baris tanpa PIN |
| `didudukkan_oleh` | BIGINT → `users.id` | — | |
| `waktu_duduk` | TIMESTAMPTZ | ✅ | ⏱ Waktu duduk. Bawaan sekarang |
| `waktu_selesai` | TIMESTAMPTZ | — | Meja ditinggalkan. Terisi tepat saat `selesai`, tidak sebelum `waktu_duduk` |
| `created_at`, `updated_at` | TIMESTAMPTZ | ✅ | |

**Aturan:**
- **Satu meja hanya boleh punya satu kunjungan `aktif`** (unique index parsial) → tidak ada penempatan ganda.
- Berasal dari antrean **atau** booking, tidak boleh keduanya (dijaga `CHECK`).
- Mulai kunjungan → meja `terisi`. Selesai → meja `kosong`. Keduanya **dalam satu transaksi**.
- Scan QR meja **tidak membuat kunjungan**, hanya mencari kunjungan `aktif` di meja itu. Banyak HP dalam satu grup boleh memesan.
- `qr_token` meja tetap selamanya; `token` dan `pin` kunjungan baru untuk setiap grup. Karena siapa pun yang pernah
  scan menyimpan `qr_token`, token kunjungan hanya diberikan setelah PIN benar (sejak 30 Nov), sehingga tamu
  sebelumnya tidak bisa membuka kunjungan grup berikutnya.

**Waktu layanan** (Project Plan: tercatat otomatis):

| Waktu | Disimpan di |
|---|---|
| Duduk | `dining_sessions.waktu_duduk` |
| Pesanan masuk dapur | `orders.waktu_masuk_dapur` |
| Sajian keluar dapur | `orders.waktu_siap` |
| Pembayaran | `payments.waktu_bayar` |

---

## 8. `orders` — Pesanan

Satu baris = satu kali kirim pesanan ke dapur. Satu kunjungan bisa punya beberapa pesanan (pesanan susulan).

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `id` | BIGINT | ✅ | Primary key, tampil di Kitchen Display |
| `dining_session_id` | BIGINT → `dining_sessions.id` | —* | Pesanan biasa. **Wajib** untuk semua status selain `pre_order`/`dibatalkan` |
| `queue_entry_id` | BIGINT → `queue_entries.id` | —* | Terisi **jika dan hanya jika** `sumber = pre_order` |
| `sumber` | TEXT | ✅ | `qr_meja` / `waiters` / `pre_order` |
| `dicatat_oleh` | BIGINT → `users.id` | — | Waiters. Kosong kalau pelanggan pesan sendiri |
| `status` | TEXT | ✅ | Lihat di bawah. `pre_order` hanya untuk `sumber = pre_order` |
| `catatan` | TEXT | — | Maks 200 karakter |
| `waktu_masuk_dapur` | TIMESTAMPTZ | — | ⏱ Dasar peringatan terlambat. Wajib sejak `diterima` |
| `waktu_dimasak` | TIMESTAMPTZ | — | Wajib sejak `dimasak` (diisi bersamaan dengan `waktu_siap` kalau dapur langsung menekan "Siap") |
| `waktu_siap` | TIMESTAMPTZ | — | ⏱ Sajian keluar dapur. Wajib sejak `siap_saji` |
| `waktu_disajikan` | TIMESTAMPTZ | — | Wajib saat `disajikan` |
| `waktu_batal` | TIMESTAMPTZ | — | Wajib saat `dibatalkan` |
| `alasan_batal` | TEXT | — | 3–200 karakter. Wajib saat `dibatalkan`, **termasuk pembatalan otomatis oleh sistem** (contoh "Semua menu dibatalkan", "Antrean dilewati", "Diganti pelanggan") |
| `dibatalkan_oleh` | BIGINT → `users.id` | — | Kosong kalau dibatalkan sistem |
| `dibatalkan_peran` | TEXT | — | Migration 012 (1 Des): peran saat membatalkan, `pelanggan` / `penerima_tamu` / `waiters` / `dapur` / `kasir` / `manager` / `sistem`. Hanya boleh terisi kalau `status = 'dibatalkan'`. Dipakai untuk tanda "dihapus oleh …" di tagihan |
| `dikirim_oleh`, `dikirim_peran` | BIGINT FK → `users.id`, TEXT | — | Migration 016 (7 Des): siapa yang mengirim pre-order ke dapur. Tamu dari HP: `dikirim_oleh` kosong, peran `pelanggan` |
| `persetujuan` | TEXT | — | Migration 016: cara tamu menyetujui kirim / batal pre-order: `tamu_sendiri` / `hp_tamu` / `konfirmasi_staf` |
| `permintaan`, `permintaan_alasan`, `permintaan_oleh`, `permintaan_waktu` | TEXT, VARCHAR(200), BIGINT FK, TIMESTAMPTZ | — | Migration 016: permintaan waiters (`kirim` / `batal`) yang menunggu jawaban tamu di HP. Hanya selama `status = 'pre_order'`; `batal` wajib beralasan |
| `created_at`, `updated_at` | TIMESTAMPTZ | ✅ | |

\* `CHECK`: minimal salah satu dari `dining_session_id` atau `queue_entry_id` terisi. Semua aturan di tabel ini dijaga `CHECK`.

- **Satu antrean paling banyak satu pre-order yang belum dibatalkan** (unique index parsial). Kirim ulang pre-order =
  yang lama `dibatalkan` lalu dibuat yang baru.
- Pre-order yang batal sebelum pelanggan duduk boleh tanpa `dining_session_id`.

**Status:**

```
                        diterima ──► dimasak ──► siap_saji ──► disajikan
                           │            │
pre_order ──(duduk + dikonfirmasi)──┘   │
    │                      │            │
    └──────────────────────┴────────────┴──► dibatalkan
```

| Status | Kitchen Display |
|---|---|
| `pre_order` | Belum tampil (dipilih saat antre) |
| `diterima` | Kolom 1 |
| `dimasak` | Kolom 2 |
| `siap_saji` | Kolom 3, waiters dapat notifikasi |
| `disajikan` / `dibatalkan` | Hilang dari layar. `dibatalkan` tidak ikut tagihan |

**Peringatan terlambat** (tanpa kolom): `sekarang − waktu_masuk_dapur > dapur.batas_terlambat_menit`
dan status belum `siap_saji` → kartu pesanan merah.

---

## 9. `order_items` — Isi pesanan

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `id` | BIGINT | ✅ | Primary key |
| `order_id` | BIGINT → `orders.id` | ✅ | |
| `menu_variant_id` | BIGINT → `menu_variants.id` | ✅ | |
| `nama_menu` | VARCHAR(100) | ✅ | **Salinan** saat dipesan |
| `nama_varian` | VARCHAR(50) | ✅ | **Salinan** saat dipesan |
| `harga_satuan` | INTEGER | ✅ | **Salinan harga saat dipesan**, `> 0` |
| `jumlah` | INTEGER | ✅ | 1–999 (migration 014, sebelumnya 1–50) |
| `catatan` | TEXT | — | Maks 200 karakter, misalnya "tidak pedas" |
| `dibatalkan` | BOOLEAN | ✅ | Bawaan `false`. **Batal per menu**, misalnya belut baru saja habis |
| `alasan_batal` | TEXT | — | 3–200 karakter. Terisi **jika dan hanya jika** `dibatalkan = true` |
| `dibatalkan_oleh` | BIGINT → `users.id` | — | |
| `dibatalkan_peran` | TEXT | — | Migration 012 (1 Des): peran saat menghapus menu, pilihan sama dengan `orders.dibatalkan_peran`. Hanya boleh terisi kalau `dibatalkan = true`; menu yang dibatalkan sebelum migration 012 tanpa akun dibiarkan kosong |
| `waktu_batal` | TIMESTAMPTZ | — | Terisi **jika dan hanya jika** `dibatalkan = true` |
| `waktu_disampaikan` | TIMESTAMPTZ | — | Waiters menekan "Sudah disampaikan" setelah memberi tahu pelanggan langsung. Hanya untuk menu yang dibatalkan, tidak sebelum `waktu_batal` |
| `waktu_siap` | TIMESTAMPTZ | — | Migration 017 (revisi 8 Des): dapur mencentang menu ini siap. Ikut terisi saat "Siap saji" seluruh pesanan. Lama siap saji per menu = `waktu_siap - orders.waktu_masuk_dapur` |
| `siap_oleh` | BIGINT → `users.id` | — | Migration 017: akun dapur/manager yang mencentang |
| `created_at` | TIMESTAMPTZ | ✅ | |

Nama dan harga **disalin** agar tagihan dan laporan lama tidak berubah saat harga menu diubah.
Subtotal (`jumlah × harga_satuan`) dihitung, tidak disimpan. Menu yang `dibatalkan` **tidak masuk tagihan**.

**Batal per menu** (disepakati 22 Nov):
- Dapur, waiters, atau manager membatalkan satu menu di dalam pesanan. Menu lain tetap dimasak.
- Waiters mendapat notifikasi dan **wajib datang ke meja** memberi tahu pelanggan, lalu menekan
  "Sudah disampaikan" (`waktu_disampaikan`). Selama belum ditekan, pembatalan tetap muncul di daftar
  "Perlu disampaikan" di layar waiters.
- Kalau **semua** menu dalam satu pesanan dibatalkan, pesanan otomatis `dibatalkan`.

**Aturan pesanan** (dari rencana pengujian Project Plan):

| Aturan | Dijaga oleh |
|---|---|
| Keranjang kosong ditolak | Joi + kode |
| Jumlah nol/negatif ditolak | Database + Joi |
| Menu habis (`tersedia = false`) ditolak | Kode |
| QR hanya menerima pesanan kalau ada kunjungan `aktif` | Kode |
| Tampil di Kitchen Display < 5 detik | Socket.IO, dikirim begitu tersimpan |

---

## 10. `bills` — Tagihan

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `id` | BIGINT | ✅ | Primary key |
| `dining_session_id` | BIGINT → `dining_sessions.id` | ✅ | **Unik**: satu kunjungan satu tagihan |
| `nomor` | VARCHAR(30) | ✅ | **Unik**, format `INV-YYYYMMDD-NNNN`, contoh `INV-20261122-0042` |
| `total` | INTEGER | ✅ | `> 0`. Yang harus dibayar = `subtotal` + `pajak` |
| `subtotal` | INTEGER | ✅ | **Kolom terhitung** (`total - pajak`, migration 011): jumlah `order_items` yang tidak dibatalkan, dari pesanan yang tidak dibatalkan |
| `pajak_persen` | SMALLINT | ✅ | Tarif saat tagihan dihitung (dari `tagihan.pajak_persen`), 0–100. Bawaan 0 (tagihan lama) |
| `pajak` | INTEGER | ✅ | Rupiah pajak = subtotal × tarif, dibulatkan. `>= 0` dan `< total`; 0 bila tarif 0. Bawaan 0 |
| `metode_split` | TEXT | ✅ | `tidak_dibagi` / `bagi_rata` / `per_item` |
| `jumlah_bagian` | INTEGER | ✅ | 1–30. `tidak_dibagi` = 1, `bagi_rata` = 2–30 |
| `status` | TEXT | ✅ | `belum_lunas` / `lunas`. Bawaan `belum_lunas` |
| `waktu_dibuat` | TIMESTAMPTZ | ✅ | Bawaan sekarang |
| `waktu_lunas` | TIMESTAMPTZ | — | Terisi tepat saat `lunas` |
| `created_at`, `updated_at` | TIMESTAMPTZ | ✅ | |

**Aturan** (disepakati 22 Nov, lihat juga kontrak API kelompok H):
- **Tagihan dibuat di akhir**, saat semua pesanan sudah `disajikan` atau `dibatalkan`. Kunjungan tanpa pesanan tidak perlu tagihan.
- Atur ulang pembagian hanya boleh **selama belum ada bagian yang `berhasil`**.
- Pesanan tambahan setelah tagihan dibuat (diputuskan 29 Nov): diterima selama belum ada bagian yang `berhasil`.
  Bagian yang masih `menunggu` ikut `dibatalkan` (tagihan **dibuka ulang** = `belum_lunas` tanpa bagian aktif),
  lalu tagihan diminta lagi dengan nomor yang sama. Setelah ada bagian `berhasil` atau `lunas`, pesanan baru ditolak.
  Keadaan "dibuka ulang" dihitung dari `payments`, tanpa kolom baru.
- Semua bagian **aktif** (bukan `dibatalkan`) `berhasil` → tagihan otomatis `lunas` (satu transaksi, dijaga kode).
  Setelah `lunas`, total terkunci.
- **Pajak** (diputuskan PIC 30 Nov, migration 011): ditambahkan di atas harga menu, tarif dari `settings`
  `tagihan.pajak_persen` dan dicatat di tagihan. Tanpa service charge. Tagihan lama: pajak 0.

---

## 11. `payments` — Pembayaran

Satu baris = satu bagian pembayaran. Tidak dibagi = 1 baris. Split untuk 3 orang = 3 baris.

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `id` | BIGINT | ✅ | Primary key |
| `bill_id` | BIGINT → `bills.id` | ✅ | |
| `bagian_ke` | INTEGER | ✅ | `>= 1`. **Unik per tagihan di antara bagian yang belum `dibatalkan`** (unique index parsial) |
| `nama_pembayar` | VARCHAR(100) | — | |
| `jumlah` | INTEGER | ✅ | Rupiah, `> 0` |
| `rincian` | JSONB | — | Daftar menu yang dibayar, untuk split `per_item` |
| `metode` | TEXT | — | `qris_simulasi` / `tunai_kasir`. **Kosong selama `menunggu`** (cara bayar dipilih saat membayar), wajib saat `berhasil` |
| `lokasi` | TEXT | — | `meja` / `kasir`. Kosong selama `menunggu`, wajib saat `berhasil`. `tunai_kasir` hanya di `kasir` |
| `simulasi` | BOOLEAN | ✅ | Bawaan dan **selalu** `true` (dijaga `CHECK`): tanpa uang sungguhan |
| `kode_referensi` | VARCHAR(30) | ✅ | **Unik**, diawali `SIM-`, contoh `SIM-QR-8F2K` |
| `status` | TEXT | ✅ | `menunggu` / `menunggu_konfirmasi` (migration `019`) / `berhasil` / `dibatalkan`. Bawaan `menunggu`. `dibatalkan` = bagian lama saat atur ulang pembagian, atau saat tagihan dibuka ulang karena pesanan tambahan |
| `diterima_oleh` | BIGINT → `users.id` | — | Kasir |
| `waktu_bayar` | TIMESTAMPTZ | — | ⏱ Waktu pembayaran. Terisi tepat saat `berhasil` |
| `waktu_klaim` | TIMESTAMPTZ | — | Kapan tamu menekan "Saya sudah bayar" (QRIS statis). Wajib saat `menunggu_konfirmasi` (selalu `qris_simulasi` di `meja`) |
| `created_at`, `updated_at` | TIMESTAMPTZ | ✅ | |

**Aturan:**
- **Jumlah semua bagian aktif = total tagihan** (dijaga kode). Bagi rata yang tidak habis dibagi: **sisa rupiah masuk ke bagian pertama**
  (Rp250.000 ÷ 3 = Rp83.334 + Rp83.333 + Rp83.333).
- **Atur ulang pembagian:** bagian lama diubah jadi `dibatalkan` (riwayat tetap ada), lalu bagian baru dibuat dengan
  `bagian_ke` mulai dari 1 lagi.
- QRIS statis warung (revisi 9 Des): `menunggu` (tampil gambar QRIS + nominal) → tamu tekan "Saya sudah bayar" →
  `menunggu_konfirmasi` → kasir melihat uang masuk di GoPay Merchant → `berhasil`, atau tolak → kembali `menunggu`.
  Nilai `qris_simulasi` dan kolom `simulasi` dipertahankan supaya data lama dan laporan tetap cocok.
- Tidak terhubung ke cash register dan tidak memakai akun penyedia pembayaran.
- **Export laporan harian Excel** diambil dari `bills` + `payments` + `order_items`, ditandai "SIMULASI".

---

## 12. `surveys` — Survei kepuasan

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `id` | BIGINT | ✅ | Primary key |
| `dining_session_id` | BIGINT → `dining_sessions.id` | ✅ | **Unik**: satu kunjungan satu survei |
| `rating` | INTEGER | ✅ | **1–5**. Penilaian keseluruhan. Kosong / di luar rentang ditolak |
| `rating_rasa` | INTEGER | — | 1–5, opsional. Aspek dari PIC (jawaban no. 26) |
| `rating_waktu_tunggu` | INTEGER | — | 1–5, opsional |
| `rating_pelayanan` | INTEGER | — | 1–5, opsional |
| `komentar` | VARCHAR(1000) | — | |
| `sentimen` | TEXT | — | Diisi AI dari teks komentar: `positif` / `negatif` / `campuran` (pujian dan keluhan sekaligus). Kosong kalau tanpa komentar |
| `kategori` | TEXT[] | — | Topik yang dibahas komentar, diisi AI, bisa lebih dari satu, **hanya** dari: `rasa_makanan`, `waktu_tunggu`, `pelayanan`, `harga`, `suasana_tempat`, `fasilitas_kebersihan`, `lokasi_akses`, `lainnya` |
| `status_analisis` | TEXT | ✅ | `menunggu` / `selesai` / `gagal` / `tanpa_komentar`. Bawaan `menunggu`. Saat `selesai`, `sentimen` dan `waktu_dianalisis` wajib terisi |
| `percobaan_analisis` | INTEGER | ✅ | Bawaan `0`, `>= 0`. Bertambah setiap kali dikirim ke AI. Dicoba ulang hanya jika `< 3` |
| `model_analisis` | VARCHAR(50) | — | Model yang menganalisis, misalnya `indobert-v1` |
| `waktu_dianalisis` | TIMESTAMPTZ | — | |
| `created_at` | TIMESTAMPTZ | ✅ | Waktu survei dikirim |

**Alur** (sistem tetap jalan walau layanan AI mati):

```
Survei dikirim ─► langsung tersimpan (menunggu) ─► pelanggan lihat "Terima kasih"
                        │
            backend kirim ke POST /ai/survey/analyze
               ├── berhasil ─► isi sentimen + kategori, status: selesai
               └── gagal    ─► status: gagal, dicoba ulang otomatis
```

- **Tanpa komentar:** tidak dianalisis. AI tidak dipanggil, disimpan dengan `status_analisis = tanpa_komentar`,
  `sentimen` dan `kategori` kosong. Bintang hanya dipakai sebagai rating, tidak menentukan sentimen
  (migration 006).
- **Dicoba ulang** oleh pengecek berkala: `gagal`, atau `menunggu` yang lebih dari 2 menit (server sempat mati sebelum
  memanggil AI), selama `percobaan_analisis < 3`.

Survei **anonim**: tidak menyimpan nama/nomor HP. Ringkasan mingguan dihasilkan layanan AI dari tabel ini, tidak disimpan.

---

## 13. `settings` — Pengaturan

Pasangan nama → nilai. Menambah aturan baru cukup menambah baris, tanpa mengubah bentuk tabel.

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `kunci` | VARCHAR(100) | ✅ | Primary key, misalnya `booking.maks_per_hari` |
| `nilai` | JSONB | ✅ | Angka atau teks |
| `deskripsi` | TEXT | ✅ | Tampil di halaman pengaturan manager |
| `diubah_oleh` | BIGINT → `users.id` | — | |
| `updated_at` | TIMESTAMPTZ | ✅ | |

**Hanya `manager`** yang boleh mengubah. Nilai yang tidak masuk akal ditolak dengan pesan jelas.

| kunci | nilai awal | Sumber |
|---|---|---|
| `restoran.jam_buka` | `"09:00"` | Keputusan tim |
| `restoran.jam_tutup` | `"18:00"` | Keputusan tim |
| `restoran.wa_outlet` | `"628138935935"` | Info publik outlet (081-38-935-935) |
| `antrean.toleransi_panggil_menit` | `5` | Interview PIC |
| `booking.jam_mulai` | `"09:00"` | Keputusan tim |
| `booking.jam_akhir` | `"17:00"` | Keputusan tim |
| `booking.maks_per_hari` | `10` | Keputusan tim |
| `booking.min_jam_sebelum` | `6` | Keputusan tim |
| `booking.maks_hari_ke_depan` | `14` | Usulan, belum dikonfirmasi |
| `booking.toleransi_telat_menit` | `15` | Jawaban PIC Cabang 2 |
| `dapur.batas_terlambat_menit` | `45` | ⚠️ Asumsi (PIC: 30–60 menit saat ramai) |
| `tagihan.pajak_persen` | `10` | Jawaban PIC (30 Nov). Ditambahkan oleh migration 011, 0–25 |

---

## 14. `analytics_imports` — Upload data penjualan (migration 007)

Satu baris per berkas CSV yang di-upload manager (`POST /analytics/upload`, kontrak bagian K). **Tidak pernah
dihapus**, jadi menjadi riwayat upload. Usulan Devario 27 Nov, diputuskan 28 Nov.

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `id` | BIGINT | ✅ | Primary key |
| `nama_berkas` | VARCHAR(255) | ✅ | Nama berkas tanpa folder, tidak boleh kosong |
| `diunggah_oleh` | BIGINT → `users.id` | — | `ON DELETE SET NULL` |
| `baris_diterima` | INTEGER | ✅ | Baris yang tersimpan saat upload, **minimal 1** (upload tanpa baris diterima dijawab 400, tidak dicatat) |
| `baris_ditolak` | INTEGER | ✅ | `>= 0` |
| `periode_mulai`, `periode_selesai` | DATE | ✅ | Tanggal terawal dan terakhir dari baris yang diterima, `periode_selesai >= periode_mulai` |
| `created_at`, `updated_at` | TIMESTAMPTZ | ✅ | `created_at` = waktu upload |

---

## 15. `analytics_rows` — Isi data penjualan

Satu baris = **total satu menu + ukuran pada satu tanggal**. Bentuknya mengikuti `order_items`, dengan
`order_id` diganti `tanggal` (data lama tidak punya pesanan atau kunjungan).

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `id` | BIGINT | ✅ | Primary key |
| `import_id` | BIGINT → `analytics_imports.id` | ✅ | Berkas asal. `ON DELETE RESTRICT` |
| `tanggal` | DATE | ✅ | Tanggal penjualan (WIB) |
| `nama_menu` | VARCHAR(100) | ✅ | **Disalin** saat upload (nama resmi kalau menunya dikenal), tidak boleh kosong |
| `nama_varian` | VARCHAR(50) | ✅ | Disalin, tidak boleh kosong |
| `menu_variant_id` | BIGINT → `menu_variants.id` | — | **Kosong kalau menu/ukuran tidak ada di daftar menu sekarang** (data lama tetap disimpan). `ON DELETE SET NULL` |
| `jumlah` | INTEGER | ✅ | **1–10000** |
| `harga_satuan` | INTEGER | ✅ | **1–1000000** rupiah, disimpan per baris supaya laporan lama tidak berubah saat harga menu naik |
| `created_at` | TIMESTAMPTZ | ✅ | |

**Unik:** (`tanggal`, `lower(nama_menu)`, `lower(nama_varian)`): data tidak pernah dobel, tanpa beda huruf
besar-kecil. **Upload ulang** sebuah tanggal menghapus semua baris tanggal itu lalu menulis yang baru (dalam satu
transaksi, upload bersamaan bergiliran lewat advisory lock). Index tambahan: `import_id`, `menu_variant_id`.

---

## 16. `waiter_calls` — Panggil pelayan (migration 009)

Satu baris = satu kali tamu menekan "Panggil pelayan" di HP meja (`POST /public/sessions/:token/call-waiter`, 30 Nov).
Saat waiters menekan "Sudah didatangi" (`PATCH /sessions/:id/call-waiter/handled`) barisnya diberi waktu dan nama
yang menangani, **tidak dihapus**, jadi tabel ini sekaligus riwayat (`GET /waiter-calls`).

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `id` | BIGINT | ✅ | Primary key |
| `dining_session_id` | BIGINT → `dining_sessions.id` | ✅ | Kunjungan yang memanggil. `ON DELETE CASCADE` |
| `waktu_panggil` | TIMESTAMPTZ | ✅ | Bawaan `now()` |
| `waktu_ditangani` | TIMESTAMPTZ | — | Kosong = **masih menunggu** (panggilan terbuka). `CHECK >= waktu_panggil` |
| `ditangani_oleh` | BIGINT → `users.id` | — | Staf yang menekan "Sudah didatangi". `ON DELETE SET NULL` |

**Unik parsial:** satu kunjungan paling banyak punya **satu** panggilan terbuka (`dining_session_id` WHERE
`waktu_ditangani IS NULL`), jadi tamu yang menekan berkali-kali tidak membuat panggilan dobel. Index tambahan:
`dining_session_id`, `waktu_panggil`.

---

## 17. `menu_reviews` — Ulasan menu (migration 010)

Satu baris = satu menu yang diulas satu kunjungan (`POST /public/sessions/:token/menu-reviews`, 30 Nov). Hanya setelah
tagihan lunas (maks 24 jam) dan hanya untuk menu yang dipesan. Rata-rata bintangnya tampil di menu (`rating`).

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `id` | BIGINT | ✅ | Primary key |
| `dining_session_id` | BIGINT → `dining_sessions.id` | ✅ | `ON DELETE RESTRICT` |
| `menu_item_id` | BIGINT → `menu_items.id` | ✅ | `ON DELETE RESTRICT` |
| `rating` | INTEGER | ✅ | 1–5 |
| `ulasan` | VARCHAR(500) | — | Teks ulasan, dirapikan; kosong = bintang saja. `CHECK` tidak boleh hanya spasi |
| `sentimen` | TEXT | — | `positif` / `negatif` / `campuran`, diisi layanan AI (`POST /ai/menu-review/analyze`) di belakang layar |
| `status_analisis` | TEXT | ✅ | `menunggu` / `selesai` / `gagal` / `tanpa_ulasan`. `tanpa_ulasan` **jika dan hanya jika** `ulasan` kosong |
| `percobaan_analisis` | INTEGER | ✅ | Bawaan 0 (sama dengan survei, maks 3 percobaan) |
| `model_analisis` | VARCHAR(50) | — | `model_versi` dari layanan AI |
| `waktu_dianalisis` | TIMESTAMPTZ | — | |
| `disembunyikan` | BOOLEAN | ✅ | Bawaan `false`. Manager menurunkan ulasan yang tidak pantas (`PATCH /menu-reviews/:id/hidden`, bisa ditampilkan lagi): tidak dihitung di `rating` dan tidak tampil ke pelanggan |
| `created_at`, `updated_at` | TIMESTAMPTZ | ✅ | |

**Unik:** (`dining_session_id`, `menu_item_id`): satu menu sekali per kunjungan. Index tambahan: (`menu_item_id`, `created_at`).

## 18. `stock_logs` — Riwayat stok porsi (migration 013)

Keputusan tim 1 Des: stok **porsi** per ukuran menu yang diisi sendiri oleh resto (bukan stok bahan, bukan prediksi
stok). Satu baris = satu perubahan stok satu ukuran menu, supaya hitungan yang meleset bisa ditelusuri.

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `id` | BIGINT | ✅ | Primary key |
| `menu_variant_id` | BIGINT → `menu_variants.id` | ✅ | `ON DELETE RESTRICT` |
| `jenis` | TEXT | ✅ | `aktifkan` / `nonaktifkan` (mulai/berhenti dihitung) · `tambah` / `kurangi` / `habiskan` (dapur, manager) · `pesanan` (masuk dapur) · `batal` (menu batal, stok kembali) |
| `perubahan` | INTEGER | ✅ | Selisih: `tambah`/`batal` `> 0`, `kurangi`/`pesanan` `< 0`, `habiskan` `<= 0` |
| `stok_setelah` | INTEGER | — | Sisa setelah perubahan, `>= 0`. Kosong **jika dan hanya jika** `nonaktifkan`. `habiskan` selalu 0 |
| `alasan` | VARCHAR(200) | — | Wajib untuk `kurangi` dan `habiskan` (mis. "Dagingnya busuk") |
| `order_id`, `order_item_id` | BIGINT → `orders`, `order_items` | — | Untuk `pesanan` dan `batal`. `ON DELETE SET NULL` |
| `dibuat_oleh` | BIGINT → `users.id` | — | Akun staf; kosong untuk pelanggan dan sistem |
| `peran` | TEXT | ✅ | `pelanggan` / `penerima_tamu` / `waiters` / `dapur` / `kasir` / `manager` / `sistem` |
| `created_at` | TIMESTAMPTZ | ✅ | |

Index: (`menu_variant_id`, `created_at`) untuk riwayat per menu, (`created_at`) untuk riwayat harian.

**Aturan (dijaga kode backend):** stok tidak boleh minus, jadi pesanan yang melebihi sisa ditolak. Peringatan bertingkat
di sisa 15, 10, dan 5 (warna berbeda; notifikasi ke dapur dan manager di 5 dan saat habis). Semua staf boleh melihat
stok; yang boleh mengubah hanya dapur dan manager. Pelanggan tidak pernah melihat angka stok.

---

## Data awal

Diisi lewat seed (`api/src/db/seeds`) dengan perintah `npm run seed`, urutannya:
`00_kosongkan` (hapus semua data, ditolak di production) → `01_users` → `02_settings` → `03_tables` → `04_menu`.

**Akun demo** (password diambil dari `SEED_DEMO_PASSWORD` di `api/.env`, dibagikan terpisah, tidak ditulis di repo):

| username | peran |
|---|---|
| `penerima1` | penerima_tamu |
| `waiters1` | waiters |
| `dapur1` | dapur |
| `kasir1` | kasir |
| `manager1` | manager |

**Meja** (asumsi, mengikuti angka PIC 27 meja / 120 kursi):

| Area | Kapasitas | Jumlah | Kursi | Nomor |
|---|---|---|---|---|
| Indoor | 4 | 18 | 72 | M01–M18 |
| Saung (lesehan) | 4 | 3 | 12 | S01–S03 |
| Saung (lesehan) | 6 | 6 | 36 | S04–S09 |
| **Total** | | **27** | **120** | |

**Menu:** 53 menu + 58 varian dari **menu cetak** dan konfirmasi tim 22 Nov (seed `04_menu.js`):
25 makanan, 3 sambel, 2 cemilan, 4 aneka gorengan, 19 minuman. `deskripsi`, `tag`, dan `kelas_masak`
masih perkiraan sementara dan nanti diganti dari `menu.csv` (Devario).

---

## Untuk tiap anggota tim

| Anggota | Tabel yang paling relevan | Catatan |
|---|---|---|
| **Farrel** | `tables`, `queue_entries`, `bookings`, `menu_items`, `menu_variants`, `orders` (QR meja) | Status dan aturan di dokumen ini = aturan validasi di UI |
| **Rayhan** | `queue_entries`, `dining_sessions`, `tables` | Dataset sintetis `queue_events` ≈ `queue_entries`, `table_sessions` ≈ `dining_sessions`. Mohon samakan nama kolom agar seed langsung masuk |
| **Devario** | `menu_items`, `menu_variants`, `orders`, `order_items`, `analytics_rows` | Kolom `menu.csv` mohon disamakan dengan §5 dan §6 (`kategori`, `satuan`, `tag`, `kelas_masak`, `andalan`, varian + harga). Data penjualan lama masuk lewat upload CSV ke §14–15 |
| **Roy** | `menu_items`, `tables`, `queue_entries`, `surveys`, `settings` | Tool live-status membaca meja kosong, panjang antrean, dan menu habis lewat backend, bukan langsung ke database |
| **Daffa** | `surveys` | Backend mengisi `sentimen`, `kategori`, `model_analisis` dari respons `POST /ai/survey/analyze` |

---

## Pertanyaan untuk PIC

Jawaban PIC **tidak mengubah bentuk tabel**, hanya data awal atau nilai `settings`.

1. Berapa kursi di tiap meja, berapa meja indoor dan saung, dan meja mana yang bisa digabung?
2. ~~Harga Bakakak Ayam Kampung, Nila Bakar, Nila Cobek, dan Nila Goreng per ukuran.~~ **Terjawab** (konfirmasi tim 22 Nov, lihat §6).
3. Apakah harga sudah termasuk pajak / service charge?
4. Konfirmasi aturan booking: jam 09:00–17:00, maks 10 grup/hari, paling lambat 6 jam sebelumnya, paling jauh 14 hari.
5. Berapa lama pesanan dianggap terlambat? (sementara 45 menit)
6. Apakah toleransi 5 menit untuk waiting list tetap berlaku di Cabang 2?

---

## Perubahan dari dokumen Pembagian Tugas

Dokumen Pembagian Tugas (8 Nov) memuat 8 tabel. Draf ini menjadi 13 tabel karena kebutuhan di Project Plan:

| Perubahan | Alasan |
|---|---|
| **+ `menu_variants`** | Harga Bakakak dan Nila berbeda per ukuran; minuman es/panas |
| **+ `dining_sessions`** | Pelanggan yang langsung duduk tanpa antrean tetap punya pesanan, tagihan, dan survei; mencatat waktu layanan |
| **+ `bills`, `payments`** | Split bill dan QRIS simulasi (fitur wajib di Project Plan) |
| **+ `settings`** | Aturan dari PIC bisa berubah tanpa mengubah kode |
| `queue_entries.table_id` dihapus | Meja dicatat di `dining_sessions.queue_entry_id` |
| `surveys.queue_id` → `surveys.dining_session_id` | Survei bisa diisi juga oleh pelanggan yang tidak antre |
| `orders` + `sumber`, waktu tiap tahap, pembatalan | Pemesanan lewat QR meja, pre-order, peringatan terlambat, waktu layanan |
| `tables` + `qr_token`, `aktif` | QR unik per meja |
