# Skema Database Sumping.ai

> **Status: DRAF v1 — menunggu persetujuan tim** (target dikunci: 22 November 2026)
> Penanggung jawab: Juanda Sitorus · Database: PostgreSQL 16 · Cabang: Warung Pengkolan Jati Cabang 2

Dokumen ini berisi rancangan 13 tabel database untuk aplikasi Sumping.ai. Setelah disetujui tim,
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
   [settings](#13-settings--pengaturan)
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
| Nomor HP | Disimpan format `62...` (`0812...` dan `+62812...` dinormalkan jadi `62812...`) |
| Token publik | Teks acak ≥ 16 karakter, tidak bisa ditebak, untuk link tanpa login |
| Hapus data | **Tidak dihapus**, tapi dinonaktifkan (`aktif = false`) agar riwayat tetap utuh |
| Kolom waktu standar | `created_at`, `updated_at` (`TIMESTAMPTZ`, otomatis) |

Keterangan kolom: ✅ wajib diisi (`NOT NULL`), — boleh kosong.

---

## 1. `users` — Akun staf

Akun staf yang boleh login. **Pelanggan tidak punya akun** (halaman pelanggan dibuka lewat QR tanpa login).

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `id` | BIGINT | ✅ | Primary key |
| `nama` | VARCHAR(100) | ✅ | Nama tampilan, misalnya "Asep Waiters" |
| `username` | VARCHAR(50) | ✅ | **Unik**, disimpan huruf kecil. Dipakai untuk login |
| `password_hash` | TEXT | ✅ | Hash bcrypt. Password asli tidak pernah disimpan |
| `peran` | TEXT | ✅ | `penerima_tamu` / `waiters` / `dapur` / `kasir` / `manager` |
| `aktif` | BOOLEAN | ✅ | Bawaan `true`. Staf yang berhenti dinonaktifkan, bukan dihapus |
| `created_at`, `updated_at` | TIMESTAMPTZ | ✅ | |

**Aturan:**
- `dapur` mencakup dapur dan checker (memakai layar yang sama, yaitu Kitchen Display).
- Kolom `aktif` dicek **di setiap request**, bukan hanya saat login, supaya akun yang dinonaktifkan langsung tidak bisa dipakai.
- Tanpa email dan nomor HP staf (data pribadi seminimal mungkin).

---

## 2. `tables` — Meja

27 meja Cabang 2 beserta statusnya saat ini.

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `id` | BIGINT | ✅ | Primary key |
| `nomor` | VARCHAR(10) | ✅ | **Unik**. `M01`–`M18` (indoor), `S01`–`S09` (saung) |
| `area` | TEXT | ✅ | `indoor` / `saung` |
| `kapasitas` | INTEGER | ✅ | Jumlah kursi, `> 0` |
| `status` | TEXT | ✅ | `kosong` / `terisi` / `perlu_dibersihkan` |
| `qr_token` | TEXT | ✅ | **Unik**, acak. Isi QR meja: `/m/<qr_token>` |
| `gabung_dengan` | BIGINT → `tables.id` | — | Meja tambahan menunjuk ke **meja utama** saat digabung |
| `aktif` | BOOLEAN | ✅ | Bawaan `true`. Meja rusak/renovasi dinonaktifkan |
| `created_at`, `updated_at` | TIMESTAMPTZ | ✅ | |

**Siklus status:** `kosong → terisi → perlu_dibersihkan → kosong`

**Aturan:**
- QR meja **hanya menerima pesanan** kalau meja punya kunjungan `aktif` (status `terisi`).
- `qr_token` acak, bukan nomor meja, agar alamat meja lain tidak bisa ditebak (mencegah pesanan iseng).
- `gabung_dengan` tidak boleh menunjuk ke dirinya sendiri. Gabung meja hanya di **area yang sama**.
- **Saran meja** (tanpa kolom tambahan): meja `aktif`, `kosong`, `kapasitas ≥ jumlah orang`, pilih yang **terkecil yang muat**.
  Tidak ada yang muat → sarankan gabung meja → tetap tidak muat → waiting list.

---

## 3. `queue_entries` — Waiting list

Satu baris = satu grup yang antre saat restoran penuh. Daftar sendiri lewat QR pintu, atau didaftarkan penerima tamu.

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `id` | BIGINT | ✅ | Primary key |
| `tanggal` | DATE | ✅ | Nomor antrean diulang tiap hari |
| `nomor` | INTEGER | ✅ | Ditampilkan sebagai `A037`. **Unik per `tanggal`** |
| `nama` | VARCHAR(100) | ✅ | |
| `no_hp` | VARCHAR(20) | ✅ | Format `62...`, untuk link WhatsApp |
| `jumlah_orang` | INTEGER | ✅ | 1–30 |
| `sumber` | TEXT | ✅ | `walk_in` / `booking`. **Walk-in didahulukan** |
| `booking_id` | BIGINT → `bookings.id` | — | Terisi kalau berasal dari booking |
| `didaftarkan_oleh` | BIGINT → `users.id` | — | Kosong = daftar sendiri lewat QR |
| `status` | TEXT | ✅ | Lihat di bawah |
| `jumlah_hadir` | INTEGER | — | Untuk `hadir_sebagian` |
| `token` | TEXT | ✅ | **Unik**, acak. Halaman status pelanggan: `/antrean/<token>` |
| `estimasi_menit` | INTEGER | — | Estimasi model AI saat mendaftar |
| `estimasi_min`, `estimasi_max` | INTEGER | — | Rentang estimasi ("25–45 menit") |
| `waktu_daftar` | TIMESTAMPTZ | ✅ | |
| `waktu_dipanggil` | TIMESTAMPTZ | — | Awal hitungan toleransi 5 menit |
| `waktu_duduk` | TIMESTAMPTZ | — | |
| `waktu_selesai` | TIMESTAMPTZ | — | Saat `dilewati` atau `batal` |
| `created_at`, `updated_at` | TIMESTAMPTZ | ✅ | |

**Status:**

```
menunggu ──► dipanggil ──► duduk
                 │    └──► hadir_sebagian   (sebagian grup datang, langsung didudukkan)
                 └──► dilewati              (tidak datang 5 menit setelah dipanggil, otomatis)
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
| `kode` | VARCHAR(10) | ✅ | **Unik**, pendek dan mudah diucapkan: `BK-7F3Q` |
| `token` | TEXT | ✅ | **Unik**, acak. Halaman booking pelanggan (lihat/batalkan) |
| `nama` | VARCHAR(100) | ✅ | |
| `no_hp` | VARCHAR(20) | ✅ | Format `62...` |
| `jumlah_orang` | INTEGER | ✅ | 1–30 |
| `waktu_booking` | TIMESTAMPTZ | ✅ | Jam kedatangan |
| `catatan` | TEXT | — | Misalnya "minta saung" |
| `status` | TEXT | ✅ | `aktif` / `hadir` / `batal_otomatis` / `dibatalkan` |
| `dibuat_oleh` | BIGINT → `users.id` | — | Kosong = booking online oleh pelanggan |
| `waktu_hadir` | TIMESTAMPTZ | — | |
| `waktu_batal` | TIMESTAMPTZ | — | |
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
| Hanya hari biasa (bukan Sabtu, Minggu, libur nasional) | — | Kode + library `date-holidays` |
| Jam booking | 09:00–17:00 | Kode |
| Maksimal per hari | 10 booking (grup); booking batal tidak dihitung | Kode |
| Paling lambat | 6 jam sebelum jam kedatangan | Kode |
| Paling jauh | 14 hari ke depan | Kode |
| Toleransi telat | 15 menit, lalu batal otomatis | Pengecek berkala (tiap 1 menit) |
| Satu `no_hp` satu booking aktif per hari | — | Database |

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
| `kelas_masak` | TEXT | ✅ | `cepat` / `normal` / `lama`. Gorengan, sambel, minuman = `cepat` |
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
| `harga` | INTEGER | ✅ | Rupiah, `>= 0` |
| `tersedia` | BOOLEAN | ✅ | Bawaan `true`. Tombol **"habis" per ukuran**, misalnya Bakakak Besar habis tetapi Sedang masih ada |
| `aktif` | BOOLEAN | ✅ | Bawaan `true` |
| `created_at`, `updated_at` | TIMESTAMPTZ | ✅ | |

**Aturan:**
- **Setiap menu wajib punya minimal 1 varian.** Menu dengan satu harga diberi varian `Reguler`.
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
| `status` | TEXT | ✅ | `aktif` / `selesai` |
| `token` | TEXT | ✅ | **Unik**, acak. Link pribadi grup ini untuk **tagihan dan survei**: `/kunjungan/<token>` |
| `didudukkan_oleh` | BIGINT → `users.id` | — | |
| `waktu_duduk` | TIMESTAMPTZ | ✅ | ⏱ Waktu duduk |
| `waktu_selesai` | TIMESTAMPTZ | — | Meja ditinggalkan |
| `created_at`, `updated_at` | TIMESTAMPTZ | ✅ | |

**Aturan:**
- **Satu meja hanya boleh punya satu kunjungan `aktif`** (unique index parsial) → tidak ada penempatan ganda.
- Mulai kunjungan → meja `terisi`. Selesai → meja `perlu_dibersihkan`. Keduanya **dalam satu transaksi**.
- Scan QR meja **tidak membuat kunjungan**, hanya mencari kunjungan `aktif` di meja itu. Banyak HP dalam satu grup boleh memesan.
- `qr_token` meja tetap selamanya; `token` kunjungan baru untuk setiap grup, sehingga grup berikutnya
  tidak bisa melihat tagihan grup sebelumnya.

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
| `dining_session_id` | BIGINT → `dining_sessions.id` | —* | Pesanan biasa |
| `queue_entry_id` | BIGINT → `queue_entries.id` | —* | Hanya untuk pre-order |
| `sumber` | TEXT | ✅ | `qr_meja` / `waiters` / `pre_order` |
| `dicatat_oleh` | BIGINT → `users.id` | — | Waiters. Kosong kalau pelanggan pesan sendiri |
| `status` | TEXT | ✅ | Lihat di bawah |
| `catatan` | TEXT | — | |
| `waktu_masuk_dapur` | TIMESTAMPTZ | — | ⏱ Dasar peringatan terlambat |
| `waktu_dimasak` | TIMESTAMPTZ | — | |
| `waktu_siap` | TIMESTAMPTZ | — | ⏱ Sajian keluar dapur |
| `waktu_disajikan` | TIMESTAMPTZ | — | |
| `waktu_batal` | TIMESTAMPTZ | — | |
| `alasan_batal` | TEXT | — | |
| `dibatalkan_oleh` | BIGINT → `users.id` | — | |
| `created_at`, `updated_at` | TIMESTAMPTZ | ✅ | |

\* `CHECK`: minimal salah satu dari `dining_session_id` atau `queue_entry_id` terisi.

**Status:**

```
                        diterima ──► dimasak ──► siap_saji ──► disajikan
                           │            │
pre_order ──(duduk + dikonfirmasi)──┘   └──► dibatalkan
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
| `harga_satuan` | INTEGER | ✅ | **Salinan harga saat dipesan** |
| `jumlah` | INTEGER | ✅ | 1–50 |
| `catatan` | TEXT | — | Misalnya "tidak pedas" |
| `dibatalkan` | BOOLEAN | ✅ | Bawaan `false`. **Batal per menu**, misalnya belut baru saja habis |
| `alasan_batal` | TEXT | — | Wajib diisi saat dibatalkan |
| `dibatalkan_oleh` | BIGINT → `users.id` | — | |
| `waktu_batal` | TIMESTAMPTZ | — | |
| `waktu_disampaikan` | TIMESTAMPTZ | — | Waiters menekan "Sudah disampaikan" setelah memberi tahu pelanggan langsung |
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
| `nomor` | VARCHAR(30) | ✅ | **Unik**: `INV-20261122-0042` |
| `total` | INTEGER | ✅ | Jumlah `order_items` dari pesanan yang tidak dibatalkan |
| `metode_split` | TEXT | ✅ | `tidak_dibagi` / `bagi_rata` / `per_item` |
| `jumlah_bagian` | INTEGER | ✅ | 1–30 |
| `status` | TEXT | ✅ | `belum_lunas` / `lunas` |
| `waktu_dibuat` | TIMESTAMPTZ | ✅ | |
| `waktu_lunas` | TIMESTAMPTZ | — | |
| `created_at`, `updated_at` | TIMESTAMPTZ | ✅ | |

- Total dihitung ulang selama `belum_lunas` (pesanan susulan ikut). Setelah `lunas`, total **terkunci**
  dan pesanan baru ditolak.
- Semua `payments` berhasil → tagihan otomatis `lunas` (satu transaksi).
- **Tanpa pajak/service charge** sampai dikonfirmasi PIC.

---

## 11. `payments` — Pembayaran

Satu baris = satu bagian pembayaran. Tidak dibagi = 1 baris. Split untuk 3 orang = 3 baris.

| Kolom | Tipe | Wajib | Keterangan |
|---|---|---|---|
| `id` | BIGINT | ✅ | Primary key |
| `bill_id` | BIGINT → `bills.id` | ✅ | |
| `bagian_ke` | INTEGER | ✅ | `(bill_id, bagian_ke)` unik |
| `nama_pembayar` | VARCHAR(100) | — | |
| `jumlah` | INTEGER | ✅ | Rupiah, `> 0` |
| `rincian` | JSONB | — | Daftar menu yang dibayar, untuk split `per_item` |
| `metode` | TEXT | ✅ | `qris_simulasi` / `tunai_kasir` |
| `lokasi` | TEXT | ✅ | `meja` / `kasir` |
| `simulasi` | BOOLEAN | ✅ | Selalu `true`: tanpa uang sungguhan |
| `kode_referensi` | VARCHAR(30) | ✅ | **Unik**: `SIM-QR-8F2K` |
| `status` | TEXT | ✅ | `menunggu` / `berhasil` / `dibatalkan` |
| `diterima_oleh` | BIGINT → `users.id` | — | Kasir |
| `waktu_bayar` | TIMESTAMPTZ | — | ⏱ Waktu pembayaran |
| `created_at`, `updated_at` | TIMESTAMPTZ | ✅ | |

**Aturan:**
- **Jumlah semua bagian = total tagihan.** Bagi rata yang tidak habis dibagi: **sisa rupiah masuk ke bagian pertama**
  (Rp250.000 ÷ 3 = Rp83.334 + Rp83.333 + Rp83.333).
- QRIS simulasi: `menunggu` (tampil QR palsu + kode referensi) → pelanggan tekan "Saya sudah bayar (simulasi)" → `berhasil`.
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
| `sentimen` | TEXT | — | Diisi AI: `positif` / `netral` / `negatif` |
| `kategori` | TEXT[] | — | Diisi AI, bisa lebih dari satu: `rasa`, `waktu_tunggu`, `pelayanan`, `kebersihan`, `lainnya` |
| `status_analisis` | TEXT | ✅ | `menunggu` / `selesai` / `gagal` |
| `percobaan_analisis` | INTEGER | ✅ | Bawaan `0`. Bertambah setiap kali dikirim ke AI. Dicoba ulang hanya jika `< 3` |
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
---

## Data awal

Diisi lewat seed di langkah migration (`api/src/db/seeds`).

**Akun demo** (password demo dibagikan terpisah, tidak ditulis di repo):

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

**Menu:** 53 item dari `menu.csv` (Devario) → `menu_items` + `menu_variants`.

---

## Untuk tiap anggota tim

| Anggota | Tabel yang paling relevan | Catatan |
|---|---|---|
| **Farrel** | `tables`, `queue_entries`, `bookings`, `menu_items`, `menu_variants`, `orders` (QR meja) | Status dan aturan di dokumen ini = aturan validasi di UI |
| **Rayhan** | `queue_entries`, `dining_sessions`, `tables` | Dataset sintetis `queue_events` ≈ `queue_entries`, `table_sessions` ≈ `dining_sessions`. Mohon samakan nama kolom agar seed langsung masuk |
| **Devario** | `menu_items`, `menu_variants`, `orders`, `order_items` | Kolom `menu.csv` mohon disamakan dengan §5 dan §6 (`kategori`, `satuan`, `tag`, `kelas_masak`, `andalan`, varian + harga) |
| **Roy** | `menu_items`, `tables`, `queue_entries`, `surveys`, `settings` | Tool live-status membaca meja kosong, panjang antrean, dan menu habis lewat backend, bukan langsung ke database |
| **Daffa** | `surveys` | Backend mengisi `sentimen`, `kategori`, `model_analisis` dari respons `POST /ai/survey/analyze` |

---

## Pertanyaan untuk PIC

Jawaban PIC **tidak mengubah bentuk tabel**, hanya data awal atau nilai `settings`.

1. Berapa kursi di tiap meja, berapa meja indoor dan saung, dan meja mana yang bisa digabung?
2. Harga Bakakak Ayam Kampung, Nila Bakar, Nila Cobek, dan Nila Goreng per ukuran.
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
