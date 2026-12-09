# Kontrak API Sumping.ai

> **Status: v1 dipakai tim** (dikunci 22–29 Nov 2026; terakhir diperbarui 30 Nov 2026: ulasan dan rating per menu, tanda menu terlaris, panggil pelayan dari HP meja, PIN kunjungan untuk QR meja; sebelumnya 29 Nov: kabar real-time pesanan baru ke HP meja dan pre-order ke penerima tamu, pesanan tambahan setelah tagihan dibuat)
> Pemilik backend: Juanda · Dipakai oleh: Farrel (frontend), tim AI (Daffa, Roy, Rayhan, Devario)
> Pasangan dokumen ini: [`skema-database.md`](skema-database.md) (nama field JSON = nama kolom database)

Dokumen ini adalah **kesepakatan bentuk data** antara frontend, backend, dan layanan AI. Selama semua
pihak mengikuti dokumen ini, setiap orang bisa bekerja terpisah dan bersamaan. Kalau ada yang perlu
diubah, **kabari Juanda dulu**, ubah dokumen ini, baru ubah kode.

## Daftar isi

1. [Aturan umum](#1-aturan-umum)
2. [Daftar semua endpoint](#2-daftar-semua-endpoint)
3. [A. Sistem dan login](#a-sistem-dan-login)
4. [B. Meja dan kunjungan](#b-meja-dan-kunjungan)
5. [C. Waiting list (antrean)](#c-waiting-list-antrean)
6. [D. Booking](#d-booking)
7. [E. Menu](#e-menu)
8. [F. Pemesanan pelanggan (QR meja)](#f-pemesanan-pelanggan-qr-meja)
9. [G. Pesanan dan Kitchen Display](#g-pesanan-dan-kitchen-display)
10. [H. Tagihan dan pembayaran](#h-tagihan-dan-pembayaran)
11. [I. Survei](#i-survei)
12. [J. Asisten AI dan status langsung](#j-asisten-ai-dan-status-langsung)
13. [K. Dashboard, info publik, dan pengaturan](#k-dashboard-info-publik-dan-pengaturan)
14. [L. Stok porsi](#l-stok-porsi)
15. [Real-time (Socket.IO)](#real-time-socketio)
16. [Kontrak layanan AI (`/ai/...`)](#kontrak-layanan-ai-ai)
17. [Pengecek berkala](#pengecek-berkala)
18. [Hal yang belum diputuskan](#hal-yang-belum-diputuskan)

---

## 1. Aturan umum

### Alamat dasar

| Lingkungan | Alamat |
|---|---|
| Lokal (backend) | `http://localhost:3000/api/v1` |
| Lokal (frontend, lewat proxy Vite) | `/api/v1` |
| Real-time | Alamat server yang sama, path `/socket.io` |

Semua endpoint di dokumen ini ditulis **tanpa** awalan `/api/v1`. Contoh: `POST /auth/login` berarti
`POST /api/v1/auth/login`.

### Tiga jenis akses

| Jenis | Awalan | Cara masuk |
|---|---|---|
| **Staf** | (tanpa awalan khusus) | Header `Authorization: Bearer <token JWT>` dari login. Berlaku **12 jam** |
| **Pelanggan** | `/public/...` | Tanpa login. Memakai **token acak** di alamat (QR meja, antrean, kunjungan, booking) |
| **Layanan AI** | `/internal/...` | Header `X-API-Key: <INTERNAL_API_KEY>`. Tidak untuk browser |

Lima peran staf: `penerima_tamu`, `waiters`, `dapur`, `kasir`, `manager`.
**`manager` boleh memakai semua endpoint staf.**

### Bentuk jawaban

**Berhasil:**
```json
{ "status": "success", "data": { } }
```

**Daftar yang dibagi per halaman** (`?page=1&limit=20`, bawaan 20, maksimal 100):
```json
{ "status": "success", "data": { "items": [ ], "meta": { "page": 1, "limit": 20, "total": 57 } } }
```
Daftar yang **tidak** dibagi per halaman (isinya selalu sedikit atau harus tampil semua):
`GET /tables`, `GET /sessions/active`, `GET /queue` (status aktif), `GET /public/menu`, `GET /menu`,
`GET /kitchen/orders`, `GET /settings`.

**Gagal karena permintaan** (4xx):
```json
{
  "status": "fail",
  "message": "Input tidak valid",
  "errors": [ { "field": "jumlah_orang", "message": "jumlah_orang maksimal 30" } ]
}
```
`errors` hanya ada kalau kesalahannya per field.

**Gagal karena server** (5xx):
```json
{ "status": "error", "message": "Terjadi kesalahan pada server" }
```

Semua `message` dalam **bahasa Indonesia** dan boleh langsung ditampilkan ke pengguna.

### Kode status

| Kode | Arti | Contoh |
|---|---|---|
| 200 | Berhasil | Ambil data, ubah status |
| 201 | Berhasil membuat data baru | Daftar antrean, buat pesanan |
| 400 | Data yang dikirim salah | Field kosong, angka di luar batas, JSON rusak |
| 401 | Belum login / token salah atau kedaluwarsa | Token JWT hilang |
| 403 | Sudah login tetapi **peran tidak boleh** | Waiters membuka `/settings` |
| 404 | Data tidak ditemukan | Token antrean salah |
| 409 | **Bentrok dengan keadaan sekarang** | Meja sudah terisi, nomor HP masih antre, menu habis, kuota booking penuh |
| 413 | Data yang dikirim terlalu besar (lebih dari 1 MB; upload CSV analitik 5 MB) | `Data yang dikirim terlalu besar` |
| 415 | Jenis berkas tidak didukung (upload) | `Berkas harus berformat .csv` |
| 429 | Terlalu sering mencoba | Login salah 5 kali |
| 500 | Kesalahan server | Bug, database mati |

Pesan umum untuk semua endpoint staf:

| Kode | `message` |
|---|---|
| 401 | `Sesi login berakhir, silakan login kembali` |
| 403 | `Anda tidak memiliki akses ke fitur ini` |

### Aturan isi data

| Hal | Aturan |
|---|---|
| Nama field | Bahasa Indonesia `snake_case`, **sama dengan kolom database** |
| Waktu (jawaban) | ISO 8601 UTC, contoh `2026-11-22T05:30:00.000Z`. Frontend mengubahnya ke WIB untuk ditampilkan |
| Tanggal & jam (kiriman) | `tanggal` = `YYYY-MM-DD`, `jam` = `HH:MM`, **dibaca sebagai WIB** (Asia/Jakarta) |
| "Hari ini" | Tanggal menurut **WIB** |
| Uang | **Bilangan bulat rupiah**, tanpa titik/koma: `120000`. Format "Rp120.000" dibuat frontend |
| Nomor HP | Boleh dikirim `0812...`, `+62812...`, `62812...` (spasi dan strip dibuang). **Disimpan dan dikirim balik sebagai `62812...`** |
| Token pelanggan | Acak dan panjang, tidak bisa ditebak. Jangan ditampilkan di layar staf |
| Harga & total | **Selalu dihitung backend.** Frontend tidak pernah mengirim harga atau total |
| Karakter NUL (`\u0000`) | Ditolak **400** di semua endpoint (alamat, query, dan isi JSON): `errors: [{ field, message: "… berisi karakter yang tidak didukung" }]`. Teks biasa, emoji, dan huruf beraksen tetap boleh |
| Panjang teks | Dihitung **per karakter** seperti database: satu emoji = 1 karakter |
| Token login | Wajib punya waktu kedaluwarsa (`exp`). Token tanpa `exp`, algoritma selain HS256, atau akun yang sudah nonaktif → **401** |

### Batas percobaan (429)

| Endpoint | Batas |
|---|---|
| `POST /auth/login` | 5 kali gagal dalam 15 menit |
| `POST /auth/mfa/send` | 5 kali dalam 10 menit per **akun** (dari `tiket_mfa`) |
| `POST /auth/mfa/verify` | 10 kali dalam 10 menit per akun; setiap kode hanya boleh salah 5 kali |
| `POST /auth/password/forgot` | 3 kali per username + 10 kali per perangkat dalam 15 menit |
| `POST /auth/password/reset` | 10 kali dalam 15 menit per perangkat |
| `POST /public/queue` | 5 kali dalam 10 menit per **nomor HP** + 50 kali dalam 10 menit per perangkat (IP). Pelanggan yang memakai Wi-Fi restoran yang sama tidak saling menolak |
| `POST /public/bookings` | 5 kali dalam 10 menit per perangkat |
| `POST /public/bookings/cek` | 10 kali dalam 10 menit per perangkat (dihitung setelah validasi) |
| `POST /public/tables/:qr_token/access` | 5 percobaan PIN dalam 10 menit per perangkat (IP) per meja + 20 percobaan dalam 10 menit per meja (menahan tebak-tebakan PIN dari banyak perangkat) |
| `POST /public/tables/:qr_token/orders` | 5 pesanan dalam 5 menit per kunjungan. Hanya permintaan dengan `session_token` yang sah yang dihitung, jadi orang luar tidak bisa mengunci meja |
| `POST /public/sessions/:token/bill` | 10 kali per menit per kunjungan (minta + atur ulang pembagian) |
| `POST /public/recommendations` | 20 kali per menit per perangkat |
| `POST /public/queue/:token/pre-order` | 10 kali dalam 10 menit per antrean |
| `POST /public/assistant/chat` | 10 pesan per menit per perangkat |
| `POST /public/sessions/:token/call-waiter` | 5 kali dalam 10 menit per kunjungan (semua HP di meja itu berbagi jatah) |
| `POST /public/sessions/:token/pre-order/send`, `/cancel`, `/respond` | 10 kali dalam 10 menit per kunjungan (bersama) |
| `PATCH /public/sessions/:token/orders/:id/items/:itemId/cancel` | 10 kali dalam 10 menit per kunjungan |
| `POST /public/sessions/:token/menu-reviews` | 10 kali dalam 10 menit per kunjungan |

### Pola yang dipakai berulang

- **Status penting hanya berubah lewat jalur resminya.** Meja `terisi`, antrean `duduk`, dan booking `hadir`
  hanya bisa terjadi lewat `POST /sessions` (atau `POST /queue` untuk booking), tidak bisa diatur manual.
- **Fitur AI tidak pernah membuat endpoint gagal.** Kalau layanan AI mati atau lambat, backend memakai
  **cadangan** dan tetap menjawab 200. Field `sumber` berisi `"ai"` atau `"cadangan"`.
- **Perubahan beberapa tabel sekaligus memakai transaksi database** (berhasil semua atau batal semua).

---

## 2. Daftar semua endpoint

Prioritas: **W** = wajib, **T** = tambahan. Minggu = target pengerjaan.
Akses: P = penerima_tamu, W = waiters, D = dapur, K = kasir, M = manager, 🌐 = publik, 🤖 = layanan AI.

| Kel. | Endpoint | Akses | Pr. | Mg. |
|---|---|---|---|---|
| A | `GET /health` | 🌐 | W | 1 |
| A | `POST /auth/login` | 🌐 | W | 1 |
| A | `GET /auth/me` | semua staf | W | 1 |
| A | `POST /auth/mfa/send` | 🌐 (membawa `tiket_mfa`) | K M | 4 |
| A | `POST /auth/mfa/verify` | 🌐 (membawa `tiket_mfa`) | K M | 4 |
| A | `POST /auth/password/forgot` | 🌐 | K M | 4 |
| A | `POST /auth/password/reset` | 🌐 (token dari email) | K M | 4 |
| A | `POST /auth/mfa/reset/:id` | M | M | 4 |
| A | `POST /auth/logout-device` | semua staf | K | 4 |
| B | `GET /tables` | P W M | W | 1 |
| B | `GET /tables/suggest` | P W M | W | 1 |
| B | `PATCH /tables/:id/status` | P W M | W | 1 |
| B | `GET /tables/qr` | M | W | 2 |
| B | `POST /sessions` | P W M | W | 1 |
| B | `GET /sessions/active` | P W K M | W | 1 |
| B | `PATCH /sessions/:id/finish` | P W K M | W | 2 |
| B | `PATCH /sessions/:id/call-waiter/handled` | W M | T | 4 |
| B | `GET /waiter-calls` | W M | T | 4 |
| C | `POST /public/queue` | 🌐 | W | 1 |
| C | `GET /public/queue/:token` | 🌐 | W | 1 |
| C | `PATCH /public/queue/:token/cancel` | 🌐 | W | 1 |
| C | `GET /queue` | P W M | W | 1 |
| C | `POST /queue` | P W M | W | 1 |
| C | `PATCH /queue/:id/status` | P W M | W | 1 |
| D | `GET /public/bookings/dates` | 🌐 | T | 3 |
| D | `GET /public/bookings/slots` | 🌐 | T | 3 |
| D | `POST /public/bookings` | 🌐 | T | 3 |
| D | `POST /public/bookings/cek` | 🌐 | T | 4 |
| D | `GET /public/bookings/:token` | 🌐 | T | 3 |
| D | `PATCH /public/bookings/:token/cancel` | 🌐 | T | 3 |
| D | `GET /bookings` | P W M | T | 3 |
| D | `GET /bookings/dates` | P W M | T | 3 |
| D | `GET /bookings/slots` | P W M | T | 3 |
| D | `POST /bookings` | P W M | T | 3 |
| D | `PATCH /bookings/:id/status` | P W M | T | 3 |
| E | `GET /public/menu` | 🌐 | W | 2 |
| E | `GET /public/menu/:id/reviews` | 🌐 | T | 4 |
| E | `GET /menu` | P W D K M | W | 2 |
| E | `PATCH /menu/:id/availability` | W D M | W | 2 |
| E | `PATCH /menu-variants/:id/availability` | W D M | W | 2 |
| E | `PATCH /menu/:id` | M | T | 3 |
| E | `PATCH /menu-variants/:id` | M | T | 3 |
| F | `GET /public/tables/:qr_token` | 🌐 | W | 2 |
| F | `POST /public/tables/:qr_token/access` | 🌐 (PIN) | W | 2 |
| F | `POST /public/tables/:qr_token/orders` | 🌐 (`session_token`) | W | 2 |
| F | `GET /public/sessions/:token` | 🌐 | W | 2 |
| F | `POST /public/sessions/:token/call-waiter` | 🌐 | T | 4 |
| G | `POST /public/sessions/:token/pre-order/send` | 🌐 | T | 4 |
| G | `POST /public/sessions/:token/pre-order/cancel` | 🌐 | T | 4 |
| G | `POST /public/sessions/:token/pre-order/respond` | 🌐 | T | 4 |
| F | `PATCH /public/sessions/:token/orders/:id/items/:itemId/cancel` | 🌐 | T | 4 |
| F | `POST /public/recommendations` | 🌐 | W | 2 |
| G | `POST /orders` | W M | W | 2 |
| G | `GET /orders` | W D K M | W | 2 |
| G | `GET /kitchen/orders` | D M | W | 2 |
| G | `PATCH /orders/:id/status` | W D M | W | 2 |
| G | `PATCH /orders/:id/cancel` | W D K M | W | 2 |
| G | `PATCH /orders/:id/items/:itemId/cancel` | W D K M | W | 2 |
| G | `GET /orders/cancelled-items` | W M | W | 2 |
| G | `PATCH /orders/:id/items/:itemId/informed` | W M | W | 2 |
| G | `PATCH /orders/:id/items/:itemId/ready` | D M | D | 4 |
| G | `POST /public/queue/:token/pre-order` | 🌐 | T | 3 |
| G | `DELETE /public/queue/:token/pre-order` | 🌐 | T | 3 |
| G | `POST /orders/:id/confirm` | P W M | T | 3 |
| G | `POST /orders/:id/request-approval` | P W M | T | 4 |
| H | `POST /public/sessions/:token/bill` | 🌐 | W | 2 |
| H | `GET /public/sessions/:token/bill` | 🌐 | W | 2 |
| H | `POST /public/sessions/:token/payments/:id/confirm` | 🌐 | W | 2 |
| H | `POST /sessions/:id/bill` | W K M | W | 2 |
| H | `GET /bills` | K M | W | 2 |
| H | `PATCH /payments/:id/pay` | K M | W | 2 |
| H | `PATCH /payments/:id/reject` | K M | W | 2 |
| H | `GET /reports/daily` | K M | W | 2 |
| I | `POST /public/sessions/:token/survey` | 🌐 | W | 2 |
| I | `POST /public/sessions/:token/menu-reviews` | 🌐 | T | 4 |
| I | `GET /surveys` | M | W | 3 |
| I | `GET /surveys/summary` | M | W | 3 |
| I | `GET /menu-reviews` | M | T | 4 |
| I | `PATCH /menu-reviews/:id/hidden` | M | T | 4 |
| J | `POST /public/assistant/chat` | 🌐 | W | 2 |
| J | `GET /internal/live-status` | 🤖 | W | 2 |
| K | `GET /public/info` | 🌐 | W | 2 |
| K | `GET /settings` | M | W | 1 |
| K | `PATCH /settings/:kunci` | M | W | 1 |
| K | `POST /analytics/upload` | M | W | 3 |
| K | `GET /analytics/uploads` | M | W | 3 |
| K | `GET /analytics/uploads/:id` | M | W | 3 |
| K | `GET /dashboard/manager` | M | T | 3 |
| K | `GET /dashboard/forecast` | M | T | 3 |
| K | `POST /dashboard/simulate` | M | T | 3 |
| L | `GET /stock` | P W D K M | T | 4 |
| L | `GET /stock/logs` | P W D K M | T | 4 |
| L | `PATCH /stock/:id` | D M | T | 4 |

---

## A. Sistem dan login

### `GET /health`

Cek server hidup. Tetap 200 walau database mati, supaya terlihat bagian mana yang bermasalah.

```json
{
  "status": "success",
  "data": { "service": "sumping-api", "uptimeSeconds": 3600, "database": "up", "time": "2026-11-22T05:51:00.000Z" }
}
```
`database`: `up` / `down`. (Rencana: ditambah `ai`: `up` / `down` dari `GET /health` layanan AI.)

### `POST /auth/login`

```json
{ "username": "waiters1", "password": "********" }
```

| Field | Aturan |
|---|---|
| `username` | Wajib, ID staf (3–50 karakter) **atau email** (manager/kasir yang emailnya sudah terdaftar, maks 254). Diubah ke huruf kecil. Email juga diterima `POST /auth/password/forgot` |
| `password` | Wajib, 6–100 karakter |
| `perangkat_token` | Opsional, kasir: token perangkat dari `/auth/mfa/verify` (perangkat diingat 12 jam) |

**200:**
```json
{
  "status": "success",
  "data": {
    "token": "eyJhbGciOiJIUzI1NiIs...",
    "expires_in": 43200,
    "user": { "id": 2, "nama": "Demo Waiters", "username": "waiters1", "peran": "waiters" }
  }
}
```
Token hanya berisi id dan peran (tanpa password). `expires_in` dalam detik (12 jam).

| Kode | Kapan | `message` |
|---|---|---|
| 400 | Field kosong / terlalu pendek | `Input tidak valid` |
| 401 | Username tidak ada **atau** password salah (pesan sengaja sama) | `Username atau password salah` |
| 403 | Password benar tetapi akun dinonaktifkan | `Akun Anda dinonaktifkan, hubungi manager` |
| 429 | 5 kali gagal dalam 15 menit | `Terlalu banyak percobaan login, coba lagi 15 menit lagi` |

**MFA lewat email untuk manager dan kasir (9 Des):** password benar **belum** memberi tiket akses.

| Peran | Kode ke email diminta | Tiket akses berlaku |
|---|---|---|
| manager | setiap login | **1 jam**, lalu login + kode lagi |
| kasir | sekali per perangkat per shift | 12 jam; perangkat diingat 12 jam |
| penerima_tamu, waiters, dapur | tidak | 12 jam (seperti sebelumnya) |

Jawaban 200 manager/kasir:
```json
{ "mfa": "perlu_kode", "email": "ma*****@gmail.com", "kode_berlaku_detik": 300,
  "tiket_mfa": "eyJ...", "expires_in": 600, "user": { "...": "..." } }
```
- `perlu_kode`: kode 6 digit **sudah dikirim** ke email tersimpan (ditampilkan tersamar).
- `perlu_email`: login pertama, akun belum punya email. Halaman meminta email lalu memanggil `/auth/mfa/send`.
- `perangkat_diingat`: kasir dengan `perangkat_token` yang masih berlaku; jawaban berisi tiket biasa.

`tiket_mfa` (10 menit) **tidak bisa** dipakai sebagai tiket akses.

### `POST /auth/mfa/send`

`{ "tiket_mfa": "eyJ...", "email": "staf@gmail.com" }`. Kirim (ulang) kode 6 digit; kode sebelumnya batal.
`email` hanya untuk login pertama, dan baru tersimpan di akun setelah kodenya benar (email pasti milik staf).
Akun yang sudah punya email selalu memakai email tersimpan (`email` lain -> 409).

**200:** `{ "email": "st*****@gmail.com", "kode_berlaku_detik": 300 }` · 400 email kosong/tidak sah ·
401 `tiket_mfa` habis · 409 email sudah dipakai akun lain · 503 email gagal dikirim

### `POST /auth/mfa/verify`

`{ "tiket_mfa": "eyJ...", "kode": "123456" }`. Kode berlaku 5 menit, sekali pakai, hanya kode terbaru, maksimal
5 kali salah (lalu "Kirim ulang kode").

**200:** sama dengan login biasa (`token`, `expires_in`, `user`), kasir ditambah `perangkat_token` dan
`perangkat_expires_in` (simpan di perangkat, kirim lagi saat login). 401 kode salah / kedaluwarsa / tiket habis.

### `POST /auth/password/forgot`

`{ "username": "kasir1" }` → tautan `<WEB_PUBLIC_URL>/reset-password?token=...` ke email akun (30 menit, sekali
pakai). Jawaban **selalu sama** walau username tidak ada / bukan manager-kasir / belum punya email, supaya tidak
bisa dipakai menebak akun. Peran lain tetap minta manager.

### `POST /auth/password/reset`

`{ "token": "...", "password": "minimal-8-karakter" }` → `{ "username", "pesan" }`. Semua sesi lama akun itu
berakhir dan perangkat kasir yang diingat dilupakan. 400 kalau tautan sudah dipakai / kedaluwarsa.

### `POST /auth/mfa/reset/:id` (manager)

Hapus email kasir (mis. kasir baru); login berikutnya mengisi email baru. 409 untuk akun sendiri atau peran tanpa
MFA. Darurat di server: `npm run mfa:reset -- <username>`.

### `POST /auth/logout-device`

`{ "perangkat_token": "..." }` → `{ "dilupakan": true }`. Kasir selesai shift: perangkat tidak lagi diingat.

**Usulan halaman tujuan setelah login (frontend):** penerima_tamu → antrean & meja · waiters → pencatatan
pesanan · dapur → Kitchen Display · kasir → tagihan · manager → dashboard.

### `GET /auth/me`

Dipakai saat aplikasi dibuka ulang untuk mengecek token.

**200:** `{ "status": "success", "data": { "user": { "id": 2, "nama": "Demo Waiters", "username": "waiters1", "peran": "waiters" } } }`

**401** kalau token tidak ada, salah, kedaluwarsa, akun baru dinonaktifkan, dibuat sebelum password diganti, atau peran manager/kasir tanpa MFA → frontend menghapus token
dan kembali ke halaman login.

---

## B. Meja dan kunjungan

```
Lihat meja ─► Saran meja ─► Dudukkan pelanggan ─► (makan, pesan, bayar) ─► Selesai ─► Meja dibersihkan
GET /tables   GET /tables/suggest  POST /sessions                          PATCH /sessions/:id/finish
                                                                           PATCH /tables/:id/status
```

### `GET /tables`

Filter: `?area=indoor|saung`, `?status=kosong|terisi|perlu_dibersihkan`.

```json
{
  "status": "success",
  "data": {
    "items": [
      { "id": 1, "nomor": "M01", "area": "indoor", "kapasitas": 4, "status": "kosong", "gabung_dengan": null },
      { "id": 5, "nomor": "M05", "area": "indoor", "kapasitas": 4, "status": "terisi", "gabung_dengan": null, "dining_session_id": 12 },
      { "id": 6, "nomor": "M06", "area": "indoor", "kapasitas": 4, "status": "terisi", "gabung_dengan": 5, "dining_session_id": 12 }
    ],
    "ringkasan": { "total": 27, "kosong": 20, "terisi": 5, "perlu_dibersihkan": 2 }
  }
}
```
`gabung_dengan` menunjuk ke meja utama. `qr_token` tidak dikirim.

### `GET /tables/suggest?jumlah_orang=7`

`jumlah_orang` wajib (1–30), `area` opsional. Urutan pencarian: satu meja kosong terkecil yang muat →
gabungan meja kosong di area yang sama dengan jumlah meja paling sedikit → waiting list.
**Hanya saran**; penerima tamu boleh memilih meja lain.

```json
{ "status": "success", "data": { "tipe": "satu_meja", "meja": [ { "id": 21, "nomor": "S04", "kapasitas": 6 } ] } }
```
```json
{ "status": "success", "data": { "tipe": "gabung_meja", "meja": [ { "id": 1, "nomor": "M01", "kapasitas": 4 }, { "id": 2, "nomor": "M02", "kapasitas": 4 } ], "total_kursi": 8 } }
```
```json
{ "status": "success", "data": { "tipe": "waiting_list", "meja": [], "pesan": "Tidak ada meja yang muat, daftarkan ke waiting list" } }
```
"Tidak ada meja" tetap 200 karena permintaannya benar.

### `POST /sessions`

Mendudukkan pelanggan (memulai kunjungan).

```json
{ "table_ids": [1, 2], "jumlah_orang": 7, "queue_entry_id": 31 }
```

| Field | Aturan |
|---|---|
| `table_ids` | Wajib, 1–10 meja (revisi 7 Des, sebelumnya 1–4), di area yang sama. Meja pertama = meja utama |
| `jumlah_orang` | Wajib, 1–30 |
| `queue_entry_id` | Opsional, dari waiting list (status harus `dipanggil`) |
| `booking_id` | Opsional, dari booking (status harus `aktif`). Tidak boleh bersamaan dengan `queue_entry_id` |

Dalam **satu transaksi**: cek semua meja `kosong` dan aktif → buat kunjungan (`token` acak, `pin` 4 angka acak,
`waktu_duduk`) → meja jadi `terisi` (meja tambahan diberi `gabung_dengan`) → antrean jadi `duduk` (atau
`hadir_sebagian` kalau orangnya kurang dari yang didaftarkan) → booking jadi `hadir` → kabar real-time.

**PIN kunjungan** (30 Nov, K3): penerima tamu menyampaikan `pin` ke tamu. HP yang scan QR meja harus memasukkan
PIN ini untuk membuka kunjungan dan memesan (bagian F). PIN hanya berlaku selama kunjungan ini aktif, dan hanya
ditampilkan ke staf (jawaban ini, `GET /sessions/active`, `kunjungan:baru`).

**201:**
```json
{
  "status": "success",
  "data": {
    "id": 12, "status": "aktif", "jumlah_orang": 7, "waktu_duduk": "2026-11-22T05:30:00.000Z",
    "meja": [ { "id": 1, "nomor": "M01" }, { "id": 2, "nomor": "M02" } ],
    "token": "k7Hq2...", "link_kunjungan": "/kunjungan/k7Hq2...", "pin": "4821",
    "pre_order": { "id": 58, "jumlah_item": 3, "total": 185000 }
  }
}
```
`pre_order` terisi kalau tamu dari waiting list ini punya pre-order yang belum dikirim ke dapur (selain itu
`null`). Revisi 7 Des: pre-order **tidak dikirim otomatis** saat mendudukkan; tamu yang mengirim dari HP setelah scan
meja + PIN (lihat "Pre-order di meja" di kelompok G).

| Kode | Kapan | `message` |
|---|---|---|
| 400 | Field salah | `Input tidak valid` |
| 404 | Meja / antrean / booking tidak ada | `Meja tidak ditemukan` |
| 409 | Meja sudah dipakai (misalnya dua penerima tamu menekan bersamaan) | `Meja M01 sedang dipakai` |
| 409 | Antrean bukan `dipanggil` | `Antrean ini tidak bisa didudukkan` |
| 409 | Booking sudah `hadir` / `dibatalkan` | `Booking ini sudah tidak aktif` |
| 409 | Booking sudah lewat toleransi | `Booking sudah dibatalkan otomatis karena terlambat` |
| 409 | Booking untuk tanggal lain | `Booking ini untuk Senin, 30 November 2026, bukan hari ini` |

### `GET /sessions/active`

```json
{
  "status": "success",
  "data": {
    "items": [
      {
        "id": 12, "jumlah_orang": 7, "waktu_duduk": "2026-11-22T05:30:00.000Z", "durasi_menit": 35,
        "meja": [ { "id": 1, "nomor": "M01" }, { "id": 2, "nomor": "M02" } ],
        "jumlah_pesanan": 2, "pesanan_belum_disajikan": 1, "pre_order_menunggu": false, "status_tagihan": "belum_ada",
        "waktu_lunas": null, "bisa_pesan": true, "pin": "4821", "panggil_pelayan": "2026-11-22T05:52:00.000Z"
      }
    ]
  }
}
```
`status_tagihan`: `belum_ada` / `belum_lunas` / `lunas`; tagihan yang **dibuka ulang** karena pesanan tambahan
(bagian H) dihitung `belum_ada`. `bisa_pesan`: pesanan baru masih boleh masuk, `false` setelah tagihan lunas atau
ada bagian yang dibayar. `pin`: PIN meja kunjungan ini, untuk staf yang ditanya tamu. `pesanan_belum_disajikan` = pesanan `diterima`,
`dimasak`, atau `siap_saji`, ditambah pre-order tamu ini yang belum dikirim ke dapur (`pre_order_menunggu`);
tagihan baru bisa dibuat kalau nilainya 0. Kunjungan selesai sebelum pre-order dikirim → pre-order dibatalkan.
`panggil_pelayan`: waktu tamu menekan "Panggil pelayan" yang belum ditangani, atau `null` (bagian F).
`waktu_lunas` (30 Nov): kapan tagihan lunas, atau `null` kalau `status_tagihan` bukan `lunas`. Dipakai Kasir dan Meja
untuk menandai meja yang sudah lunas lama tetapi belum diselesaikan.

### `PATCH /sessions/:id/finish`

Tanpa body. Dalam satu transaksi: isi `waktu_selesai`, kunjungan `selesai`, semua mejanya langsung
`kosong`, `gabung_dengan` dikosongkan (30 Nov: tidak lagi lewat `perlu_dibersihkan`; meja dibersihkan begitu
tamu pergi, tanpa dicatat di aplikasi). Setelah selesai, token kunjungan tidak bisa dipakai memesan
tetapi masih bisa untuk survei. Lunas **tidak** otomatis menyelesaikan kunjungan.

| Kode | Kapan | `message` |
|---|---|---|
| 409 | Ada pesanan dan tagihan belum lunas | `Tagihan belum lunas` |
| 409 | Sudah selesai | `Kunjungan sudah selesai` |

Kunjungan **tanpa pesanan sama sekali** boleh langsung diselesaikan.

### `PATCH /sessions/:id/call-waiter/handled`

Tanpa body. Waiters menandai panggilan tamu sudah didatangi: panggilan terbuka diberi `waktu_ditangani` dan
`ditangani_oleh` (staf yang menekan). Barisnya **tidak dihapus**, jadi tetap ada di riwayat (`GET /waiter-calls`).
`panggil_pelayan` kunjungan kembali `null`, lalu kabar `pelayan:ditangani` ke room `waiters` dan room kunjungan
(HP di meja berhenti menampilkan "pelayan dipanggil"). Kunjungan yang tidak sedang memanggil tetap dijawab 200
tanpa kabar (dua waiters menekan bersamaan tidak saling gagal; yang tercatat yang pertama).

**200:** `{ "id": 12, "panggil_pelayan": null }`

| Kode | Kapan | `message` |
|---|---|---|
| 404 | Kunjungan tidak ada | `Kunjungan tidak ditemukan` |
| 409 | Kunjungan sudah selesai | `Kunjungan sudah selesai` |

### `GET /waiter-calls?tanggal=2026-11-30`

Riwayat panggil pelayan satu hari (WIB, bawaan hari ini), **terbaru di atas**, termasuk yang masih menunggu.
Tidak dibagi per halaman: paling banyak 200 panggilan per hari.

```json
{
  "status": "success",
  "data": {
    "tanggal": "2026-11-30",
    "items": [
      {
        "id": 7, "kunjungan_id": 12, "meja": ["M05"], "waktu_panggil": "2026-11-30T04:52:00.000Z",
        "waktu_ditangani": "2026-11-30T04:55:00.000Z", "ditangani_oleh": "Waiters Satu", "lama_menunggu_menit": 3
      }
    ]
  }
}
```
`waktu_ditangani` dan `ditangani_oleh` `null` = masih menunggu. `ditangani_oleh` = nama staf. `lama_menunggu_menit` =
sampai didatangi, atau sampai sekarang kalau masih menunggu. **400** tanggal salah.

### `PATCH /tables/:id/status`

```json
{ "status": "kosong" }
```
Hanya `perlu_dibersihkan → kosong` dan `kosong → perlu_dibersihkan`. Status `terisi` tidak bisa diatur
manual (400). Selain itu → 409. Sejak 30 Nov selesai kunjungan langsung membuat meja `kosong`, jadi endpoint ini
hanya untuk meja yang masih tercatat `perlu_dibersihkan` dari data lama.

### `GET /tables/qr`

```json
{ "status": "success", "data": { "items": [ { "nomor": "M01", "area": "indoor", "url": "https://<WEB_PUBLIC_URL>/m/a9Xk..." } ] } }
```
Butuh variabel lingkungan baru `WEB_PUBLIC_URL` (ditambahkan saat dikerjakan).

---

## C. Waiting list (antrean)

```
Daftar ──► menunggu ──► dipanggil ──► POST /sessions ──► duduk / hadir_sebagian
                            └── 5 menit tidak datang ──► dilewati (otomatis, final)
menunggu / dipanggil ──► batal
```
Urutan: **walk-in dulu**, lalu booking, masing-masing urut waktu daftar. Penerima tamu **boleh memanggil yang
bukan urutan pertama** (misalnya yang muat di meja yang kosong).

### `POST /public/queue`

```json
{ "nama": "Budi", "no_hp": "0812-3456-7890", "jumlah_orang": 5 }
```

| Field | Aturan |
|---|---|
| `nama` | Wajib, 2–100 karakter |
| `no_hp` | Wajib, 10–15 angka setelah dirapikan, disimpan `62...` |
| `jumlah_orang` | Wajib, 1–30 |

Backend: cek jam buka → cek nomor HP tidak punya antrean aktif → beri nomor harian (`A001`…) → minta
estimasi ke AI (`/ai/wait-time`, cadangan: hitungan sederhana) → kabar real-time ke penerima tamu.

**201:**
```json
{
  "status": "success",
  "data": {
    "nomor": "A037", "nama": "Budi", "jumlah_orang": 5, "status": "menunggu", "posisi": 4,
    "estimasi_min": 25, "estimasi_max": 45, "token": "q8Lm3...", "link_status": "/antrean/q8Lm3..."
  }
}
```

| Kode | Kapan | `message` |
|---|---|---|
| 400 | Data salah | `Input tidak valid` |
| 409 | Nomor HP masih punya antrean aktif | `Nomor ini masih punya antrean aktif (A031)` |
| 409 | Di luar jam buka | `Restoran sedang tutup, buka pukul 09:00` |
| 429 | Terlalu sering | `Terlalu banyak percobaan, coba lagi nanti` |

### `GET /public/queue/:token`

```json
{
  "status": "success",
  "data": {
    "nomor": "A037", "nama": "Budi", "no_hp": "62812****7890", "jumlah_orang": 5,
    "status": "menunggu", "posisi": 3, "antrean_di_depan": 2,
    "estimasi_min": 20, "estimasi_max": 35, "waktu_daftar": "2026-11-22T05:10:00.000Z",
    "batas_datang": null,
    "link_wa_outlet": "https://wa.me/628138935935?text=Halo%2C%20saya%20antrean%20A037",
    "bisa_pre_order": true,
    "pre_order": null
  }
}
```
`posisi` dihitung saat diminta (tidak disimpan). Nomor HP disamarkan. `batas_datang` terisi saat
`dipanggil`. `bisa_pre_order` = masih `menunggu`/`dipanggil`. `pre_order` = pre-order antrean ini yang belum
dibatalkan (bentuk sama dengan jawaban `POST /public/queue/:token/pre-order`, statusnya `pre_order` sampai
dikirim ke dapur), atau `null`. **404** `Antrean tidak ditemukan`.

### `PATCH /public/queue/:token/cancel`

Tanpa body. **200** → `batal`, pre-order yang belum dikirim ke dapur ikut dibatalkan. **409** `Antrean ini sudah tidak aktif`.

### `GET /queue`

Bawaan: status aktif hari ini, **tidak dibagi per halaman**. `?status=semua&tanggal=YYYY-MM-DD` untuk
riwayat (dibagi per halaman).

```json
{
  "status": "success",
  "data": {
    "items": [
      {
        "id": 31, "nomor": "A034", "nama": "Sari", "no_hp": "6281298765432", "jumlah_orang": 2,
        "sumber": "walk_in", "status": "dipanggil", "posisi": null,
        "waktu_daftar": "2026-11-22T04:55:00.000Z", "waktu_dipanggil": "2026-11-22T05:37:00.000Z",
        "sisa_detik_toleransi": 180,
        "link_wa_pelanggan": "https://wa.me/6281298765432?text=Halo%20Sari%2C%20antrean%20A034%20silakan%20masuk"
      },
      {
        "id": 34, "nomor": "A037", "nama": "Budi", "no_hp": "6281234567890", "jumlah_orang": 5,
        "sumber": "walk_in", "status": "menunggu", "posisi": 3,
        "waktu_daftar": "2026-11-22T05:10:00.000Z", "menunggu_menit": 32
      }
    ],
    "ringkasan": { "menunggu": 12, "dipanggil": 1, "hadir_sebagian": 0, "total_orang_menunggu": 41 }
  }
}
```
Staf melihat nomor HP lengkap. `link_wa_pelanggan` membuka WhatsApp dengan pesan siap kirim. Setiap item juga
punya `pre_order`: `{ "id": 58, "jumlah_item": 3, "total": 185000 }` kalau ada pre-order yang belum dikirim ke
dapur, selain itu `null` (tidak ikut di isi event `antrean:berubah`). Pre-order yang disimpan, diganti, atau dibatalkan
pelanggan dikabarkan lewat `antrean:berubah` (aksi `pre_order` / `pre_order_batal`), lalu frontend mengambil ulang `GET /queue`.

### `POST /queue`

Sama dengan `POST /public/queue`, ditambah `booking_id` opsional (tamu booking yang mejanya belum siap →
`sumber: "booking"`, nama dan HP diambil dari booking). Tanpa batas 429. Cek jam buka dan nomor ganda tetap
berlaku.

### `PATCH /queue/:id/status`

```json
{ "status": "dipanggil" }
```

| Dari → Ke | Artinya |
|---|---|
| `menunggu` → `dipanggil` | `waktu_dipanggil` diisi, hitung mundur 5 menit mulai |
| `dipanggil` → `menunggu` | Batal memanggil (salah tekan) |
| `dipanggil` → `dilewati` | Lewati manual |
| `hadir_sebagian` → `duduk` | Sisa anggota grup datang |
| `menunggu` / `dipanggil` → `batal` | Dibatalkan staf |

`duduk` tidak bisa dipilih dari `menunggu`/`dipanggil` (400; lewat `POST /sessions`). Lainnya → 409
`Status tidak bisa diubah dari X ke Y`. **`dilewati` bersifat final**: pelanggan daftar ulang.

---

## D. Booking

Fitur tambahan (minggu 3). Booking **tidak mengunci meja tertentu**. Saat datang (paling lambat 15 menit
setelah jam booking): ada meja → `POST /sessions` + `booking_id`; belum ada meja → `POST /queue` +
`booking_id` (antre di bawah walk-in).

Aturan (angka dari `settings`): hanya Senin–Jumat dan bukan libur nasional · slot tiap **30 menit**
09:00–17:00 · kuota **10 grup per hari** (yang batal tidak dihitung) · paling lambat **6 jam** sebelumnya ·
paling jauh **14 hari** ke depan · satu nomor HP satu booking aktif per hari · tanpa DP dan tanpa minimal.
Libur nasional dibaca dari `api/src/config/libur-nasional.js` (SKB 3 Menteri, ditambah setiap tahun; cuti bersama
tidak termasuk). Aturan dihitung di `api/src/services/aturan-booking.js`.

### `GET /public/bookings/dates`

Pilihan tanggal untuk formulir booking: hari ini sampai `booking.maks_hari_ke_depan` hari ke depan, satu item per
tanggal. Isinya sama dengan `slots` tanpa daftar jam (satu kueri, bukan satu permintaan per tanggal).

```json
{
  "status": "success",
  "data": {
    "items": [
      { "tanggal": "2026-11-28", "bisa_booking": false, "alasan": "Booking hanya untuk hari biasa (Senin–Jumat)", "sisa_kuota": 0 },
      { "tanggal": "2026-11-30", "bisa_booking": true, "sisa_kuota": 10 }
    ]
  }
}
```

### `GET /public/bookings/slots?tanggal=2026-11-25`

```json
{
  "status": "success",
  "data": {
    "tanggal": "2026-11-25", "bisa_booking": true, "sisa_kuota": 7,
    "slots": [ { "jam": "09:00", "tersedia": true }, { "jam": "09:30", "tersedia": true }, { "jam": "17:00", "tersedia": true } ]
  }
}
```
Tidak bisa → tetap 200: `{ "bisa_booking": false, "alasan": "Booking hanya untuk hari biasa (Senin–Jumat)", "sisa_kuota": 0, "slots": [] }`.
Alasan lain (urutan pemeriksaan): `Tanggal sudah lewat`, `Booking paling jauh 14 hari ke depan`,
`Tanggal ini hari libur nasional (Kelahiran Yesus Kristus)`, `Booking sedang ditutup` (kuota 0),
`Kuota booking tanggal ini sudah penuh`, `Booking paling lambat 6 jam sebelumnya` (semua slot terlalu dekat).
Slot < 6 jam dari sekarang → `tersedia: false`. `tanggal` wajib (400).

### `POST /public/bookings`

```json
{ "nama": "Rina", "no_hp": "081377778888", "jumlah_orang": 12, "tanggal": "2026-11-25", "jam": "12:30", "catatan": "Minta saung kalau bisa" }
```
`catatan` opsional (maks 200, kosong → `null`). `jam` harus salah satu slot. Semua aturan dicek ulang di backend;
kuota dan nomor ganda dicek di dalam transaksi dengan penguncian per tanggal (booking bersamaan tidak melewati
kuota). Kode booking: `BK-` + 4 huruf/angka tanpa 0/O, 1/I/L, dan U (mudah diucapkan lewat telepon).

**201** (bentuk sama dengan `GET /public/bookings/:token`, ditambah `token` dan `link_booking`):
```json
{
  "status": "success",
  "data": {
    "kode": "BK-7F3Q", "nama": "Rina", "no_hp": "62813****8888", "jumlah_orang": 12,
    "tanggal": "2026-11-25", "jam": "12:30",
    "waktu_booking": "2026-11-25T05:30:00.000Z", "batas_hadir": "2026-11-25T05:45:00.000Z",
    "catatan": "Minta saung kalau bisa", "status": "aktif", "bisa_dibatalkan": true,
    "waktu_hadir": null, "waktu_batal": null,
    "link_wa_outlet": "https://wa.me/628138935935?text=Halo%2C%20saya%20booking%20BK-7F3Q",
    "token": "b2Rt9...", "link_booking": "/booking/b2Rt9..."
  }
}
```

| Kode | `message` |
|---|---|
| 400 | `Input tidak valid` (jam bukan slot: field `jam`, `Pilih jam booking 09:00–17:00, tiap 30 menit`) |
| 409 | `Tanggal sudah lewat` |
| 409 | `Booking paling jauh 14 hari ke depan` |
| 409 | `Booking hanya untuk hari biasa (Senin–Jumat)` |
| 409 | `Tanggal ini hari libur nasional (Kelahiran Yesus Kristus)` |
| 409 | `Booking sedang ditutup` |
| 409 | `Kuota booking tanggal ini sudah penuh` |
| 409 | `Booking paling lambat 6 jam sebelumnya` |
| 409 | `Nomor ini sudah punya booking di tanggal tersebut (BK-7F3Q)` |
| 429 | `Terlalu banyak percobaan, coba lagi nanti` |

### `GET /public/bookings/:token`

Bentuk sama dengan jawaban 201 tanpa `token`/`link_booking`: nomor HP disamarkan, `tanggal` dan `jam` dalam WIB,
`batas_hadir` = jam booking + toleransi, `bisa_dibatalkan` = status masih `aktif`. **404** `Booking tidak ditemukan`.

### `POST /public/bookings/cek`

Revisi 7 Des: pelanggan yang kehilangan link bookingnya (riwayat terhapus, ganti HP) menemukannya lagi dari menu
"Cek booking" di beranda. Body: `{ "kode": "BK-A7K2", "no_hp": "081234567890" }`. `kode` boleh huruf kecil atau
tanpa `BK-`; `no_hp` = nomor saat booking, format sama dengan saat booking. Keduanya harus cocok (kode saja terlalu
pendek untuk dijadikan kunci). Semua status dikembalikan.

**200** `{ "token": "…", "link_booking": "/booking/…" }` (frontend membuka halaman status booking).
**404** `Kode booking atau nomor HP tidak cocok` (pesan sama untuk kode salah maupun nomor salah). **400** format
salah. **429** `Terlalu banyak percobaan, tunggu beberapa menit`.

### `PATCH /public/bookings/:token/cancel`

Tanpa body. **200** → `dibatalkan` (kuota kembali), bentuk sama dengan `GET`. **409** `Booking ini sudah tidak aktif`.

### `GET /bookings`

Bawaan hari ini (WIB). Filter `?tanggal=`, `?status=semua|aktif|hadir|batal|batal_otomatis|dibatalkan` (`batal` =
keduanya), `?cari=` (kode, nama, atau HP; HP boleh ditulis `08...`). Dibagi per halaman, urut jam datang.
Token pelanggan tidak dikirim.

```json
{
  "status": "success",
  "data": {
    "items": [
      {
        "id": 7, "kode": "BK-7F3Q", "nama": "Rina", "no_hp": "6281377778888", "jumlah_orang": 12,
        "tanggal": "2026-11-25", "jam": "12:30", "waktu_booking": "2026-11-25T05:30:00.000Z",
        "batas_hadir": "2026-11-25T05:45:00.000Z", "catatan": "Minta saung kalau bisa", "status": "aktif",
        "sumber": "online", "terlambat": false, "waktu_hadir": null, "waktu_batal": null,
        "created_at": "2026-11-23T02:10:00.000Z",
        "link_wa_pelanggan": "https://wa.me/6281377778888?text=Halo%20Rina%2C%20ini%20dari%20..."
      }
    ],
    "meta": { "page": 1, "limit": 20, "total": 1 },
    "ringkasan": { "tanggal": "2026-11-25", "aktif": 1, "hadir": 0, "batal": 0, "kuota_terpakai": 1, "kuota_maks": 10 }
  }
}
```
`sumber`: `online` (pelanggan) / `staf` (dicatat staf). `terlambat`: masih `aktif` tetapi sudah lewat `batas_hadir`.
`link_wa_pelanggan` berisi pesan pengingat (tanggal, jam, batas datang). `ringkasan` untuk seluruh tanggal itu,
tidak ikut filter `status`/`cari`.

### `GET /bookings/dates` dan `GET /bookings/slots?tanggal=`

Sama dengan versi publik, tetapi aturan 6 jam diganti "jam belum lewat", supaya staf bisa mencatat booking mendadak.
Alasan saat semua jam sudah lewat: `Jam booking sudah lewat`.

### `POST /bookings`

Sama dengan `POST /public/bookings`, tanpa batas 429. **Staf boleh melewati aturan 6 jam** (jam yang sudah lewat →
409 `Jam booking sudah lewat`); aturan lain tetap. Jawaban = item `GET /bookings` + `token` + `link_booking`, supaya
staf bisa mengirim link booking ke tamu lewat WhatsApp. `dibuat_oleh` = staf yang mencatat.

### `PATCH /bookings/:id/status`

Hanya `{ "status": "dibatalkan" }` dari `aktif` (status lain → 400). **404** `Booking tidak ditemukan`, **409**
`Booking ini sudah tidak aktif`. `hadir` terisi otomatis lewat `POST /sessions` / `POST /queue`.

### Saat tamu booking datang

`POST /sessions` atau `POST /queue` dengan `booking_id`. Datang lebih awal di hari yang sama boleh.

| Kode | Kapan | `message` |
|---|---|---|
| 409 | Lewat jam booking + toleransi (walau pengecek berkala belum sempat membatalkan) | `Booking sudah dibatalkan otomatis karena terlambat` |
| 409 | Booking untuk tanggal lain | `Booking ini untuk Senin, 30 November 2026, bukan hari ini` |
| 409 | Sudah `hadir` atau `dibatalkan` | `Booking ini sudah tidak aktif` |

---

## E. Menu

| Kolom | Artinya | Diubah oleh |
|---|---|---|
| `menu_items.tersedia = false` | **Semua ukuran** habis sementara (contoh: belut) | dapur, waiters, manager |
| `menu_variants.tersedia = false` | **Satu ukuran** habis (contoh: Bakakak Besar) | dapur, waiters, manager |
| `aktif = false` | Tidak dijual lagi, hilang dari menu pelanggan | manager |

Satu varian **bisa dipesan** jika menu dan varian sama-sama `aktif` dan `tersedia`. Backend mengirim hasilnya
sebagai field **`bisa_dipesan`**, jadi frontend cukup membaca field itu.

Tidak ada endpoint tambah/hapus menu: 53 menu dimasukkan lewat seed, menu yang berhenti dijual → `aktif = false`.

### `GET /public/menu`

Filter: `?kategori=`, `?cari=`, `?tag=`. Dikelompokkan per kategori: menu andalan di atas, lalu menu `terlaris`, lalu urut nama
(30 Nov: menu terlaris naik ke atas, jadi urutannya ikut berubah saat menu lain menjadi best seller).
Hanya menu dan varian `aktif`. Menu habis **tetap dikirim** dengan `bisa_dipesan: false`.

```json
{
  "status": "success",
  "data": {
    "kategori": [
      {
        "kategori": "makanan", "label": "Makanan",
        "items": [
          {
            "id": 1, "nama": "Bakakak Ayam Kampung", "deskripsi": "…", "satuan": null,
            "tag": ["ayam", "bakar"], "andalan": true, "terlaris": true, "rating": { "rata_rata": 4.6, "jumlah": 12 },
            "foto_url": "https://…",
            "tersedia": true, "bisa_dipesan": true, "harga_mulai": 120000,
            "varian": [
              { "id": 2, "nama": "Sedang", "harga": 120000, "tersedia": true,  "bisa_dipesan": true },
              { "id": 3, "nama": "Besar",  "harga": 125000, "tersedia": false, "bisa_dipesan": false }
            ]
          }
        ]
      }
    ],
    "diperbarui": "2026-11-22T06:01:00.000Z"
  }
}
```
Menu `bisa_dipesan: false` kalau menunya habis atau **semua** variannya habis.
`terlaris` (best seller, 30 Nov), dihitung **per kategori**: menu dengan porsi terjual terbanyak dalam 30 hari terakhir
(pesanan yang sudah masuk dapur; pesanan dan menu yang dibatalkan tidak dihitung). Jumlahnya: makanan 4, minuman 3,
sambel, cemilan, dan aneka gorengan masing-masing 1. Kategori yang pesanannya dalam 30 hari kurang dari 30 memakai
menu awal: makanan Bakakak Ayam Kampung, Nila Bakar, Cimplung, Ayam Goreng Bawang (PIC, [`info-pic.md`](info-pic.md));
sambel Sambel Terasi; cemilan Tahu Gejrot; aneka gorengan Bala-bala; minuman Kelapa Murni, Teh Manis Panas,
Es Jeruk Murni. Field yang sama ada di `GET /menu` dan jawaban `PATCH /menu/:id`.
`rating` (30 Nov): rata-rata bintang ulasan menu (1 angka di belakang koma) dan jumlah ulasannya, dari ulasan yang tidak
disembunyikan manager; `null` kalau belum ada ulasan. Teks ulasan diambil terpisah lewat `GET /public/menu/:id/reviews`.

### `GET /public/menu/:id/reviews?page=1&limit=10`

Teks ulasan satu menu untuk tombol "Lihat ulasan" (30 Nov), **terbaru di atas**. Hanya ulasan yang berteks dan tidak
disembunyikan. Anonim: tanpa meja, nama, atau data kunjungan. `limit` 1–50 (bawaan 10).

```json
{
  "status": "success",
  "data": {
    "items": [ { "id": 31, "rating": 5, "ulasan": "Ayamnya empuk, bumbunya meresap", "waktu": "2026-11-30T05:10:00.000Z" } ],
    "meta": { "page": 1, "limit": 10, "total": 7 }
  }
}
```
**404** `Menu tidak ditemukan` (tidak ada atau tidak dijual). **400** `page`/`limit` salah.
Kategori: `makanan`, `sambel`, `cemilan`, `aneka_gorengan`, `minuman`.

### `GET /menu`

Sama dengan `GET /public/menu`, ditambah field `aktif` dan `kelas_masak`, serta filter `?aktif=semua`.

### `PATCH /menu/:id/availability` dan `PATCH /menu-variants/:id/availability`

```json
{ "tersedia": false }
```
**200:** `{ "status": "success", "data": { "id": 3, "menu": "Bakakak Ayam Kampung", "nama": "Besar", "tersedia": false } }`

Mengirim event `menu:ketersediaan`. Pesanan baru berisi menu/ukuran itu ditolak (409). **Pesanan yang sudah
masuk tidak otomatis batal.** **409** `Menu ini sudah tidak dijual` kalau `aktif = false`.

### `PATCH /menu/:id`

Manager. Kirim field yang diubah saja (minimal 1): `nama`, `kategori`, `deskripsi`, `satuan`, `tag`, `kelas_masak`,
`andalan`, `foto_url`, `aktif`.

```jsonc
{ "harga": 130000 }                                   // contoh PATCH /menu-variants/:id
{ "foto_url": "https://…/bakakak.jpg", "andalan": true }  // contoh PATCH /menu/:id
```

| Field | Aturan |
|---|---|
| `nama` | 1–100 karakter, unik **tanpa beda huruf besar-kecil** |
| `kategori` | `makanan` / `sambel` / `cemilan` / `aneka_gorengan` / `minuman` |
| `deskripsi`, `satuan` | Maks 500 / 50 karakter. `""` atau `null` = dikosongkan |
| `tag` | Maks 10, huruf kecil/angka/`_`, tidak dobel (huruf besar dikecilkan). `[]` = tanpa tag |
| `kelas_masak` | `cepat` / `normal` / `lama` |
| `foto_url` | Harus `https://…`, maks 500. `""` atau `null` = tanpa foto |
| `andalan`, `aktif` | `true` / `false`. `aktif: false` = tidak dijual lagi (hilang dari menu pelanggan) |

**200:** data menu lengkap dengan semua ukurannya, **bentuk sama dengan item `GET /menu`** (staf), plus `kategori`.
**400** kiriman kosong (`field: "body"`, `Kirim minimal satu kolom yang diubah`) atau isi salah. **404**
`Menu tidak ditemukan`. **409** `Nama menu sudah dipakai`.

### `PATCH /menu-variants/:id`

Manager. Field: `nama` (1–50 karakter, unik dalam menu itu tanpa beda huruf besar-kecil), `harga` (bilangan bulat
1–1000000), `aktif`. Jawaban sama dengan `PATCH /menu/:id` (menu induk lengkap). **404** `Varian tidak ditemukan`.
**409** `Menu harus punya minimal 1 varian aktif` (juga terjaga saat dua manager menekan bersamaan),
`Nama varian sudah dipakai di menu ini`. Perubahan harga **tidak** mengubah pesanan lama (harga disalin saat
memesan).

Kedua endpoint mengirim event **`menu:diubah`** (pelanggan yang membuka menu + semua staf) supaya daftar menu dimuat
ulang. Kalau `aktif` ikut berubah, `menu:ketersediaan` juga dikirim.

---

## F. Pemesanan pelanggan (QR meja)

| | QR meja (`qr_token`) | PIN kunjungan (`pin`) | Link kunjungan (`token`) |
|---|---|---|---|
| Ada di | Stiker meja | Disampaikan penerima tamu (tampil di layar staf) | Didapat setelah memasukkan PIN |
| Berlaku | Selamanya (siapa pun yang pernah scan menyimpannya) | Hanya selama kunjungan ini aktif | Hanya untuk grup ini |

Scan QR **tidak membuat kunjungan**. Meja harus dibuka penerima tamu dulu (`POST /sessions`).

**PIN kunjungan** (30 Nov, K3): QR meja permanen, jadi QR saja tidak membuktikan orang itu sedang duduk di meja.
Alurnya: scan QR → `GET /public/tables/:qr_token` (tanpa token) → masukkan PIN → `POST .../access` → link kunjungan.
Memesan lewat QR wajib membawa `session_token` dari langkah itu. Link kunjungan yang diteruskan ke orang lain tetap
hanya bisa melihat (tanpa `qr_token` dari scan, frontend tidak menampilkan tombol pesan).

### `GET /public/tables/:qr_token`

```json
{
  "status": "success",
  "data": { "meja": { "nomor": "M05", "area": "indoor" }, "kunjungan_aktif": true }
}
```
Token kunjungan **tidak** dikirim di sini (dulu dikirim; sejak 30 Nov hanya lewat PIN). Meja belum dibuka →
`kunjungan_aktif: false`, `pesan: "Meja belum dibuka. Silakan hubungi pelayan."`. Scan di meja tambahan (gabung
meja) mengikuti kunjungan meja utama. **404** `QR meja tidak dikenali`.

### `POST /public/tables/:qr_token/access`

```json
{ "pin": "4821" }
```
`pin` wajib, string 4 angka. PIN diperiksa terhadap kunjungan aktif meja ini (meja tambahan → meja utama).

**200:**
```json
{
  "status": "success",
  "data": {
    "meja": { "nomor": "M05", "area": "indoor" },
    "kunjungan": { "token": "k7Hq2...", "link_kunjungan": "/kunjungan/k7Hq2...", "jumlah_orang": 4, "waktu_duduk": "2026-11-22T05:30:00.000Z" }
  }
}
```

| Kode | Kapan | `message` |
|---|---|---|
| 400 | PIN bukan 4 angka | `Input tidak valid` |
| 403 | PIN salah | `PIN salah. Tanyakan PIN meja ke pelayan` |
| 404 | QR salah | `QR meja tidak dikenali` |
| 409 | Meja belum dibuka | `Meja belum dibuka. Silakan hubungi pelayan.` |
| 429 | Terlalu sering mencoba (lihat batas di atas) | `Terlalu banyak percobaan PIN, tunggu beberapa menit` |

PIN salah memakai **403**, bukan 401, karena 401 di frontend berarti sesi staf berakhir.

### `POST /public/tables/:qr_token/orders`

```json
{
  "items": [
    { "menu_variant_id": 2,  "jumlah": 1 },
    { "menu_variant_id": 41, "jumlah": 4, "catatan": "nasinya sedikit" }
  ],
  "catatan": "Sambalnya dipisah",
  "session_token": "k7Hq2..."
}
```

| Field | Aturan |
|---|---|
| `items` | Wajib, 1–200 baris (revisi 7 Des: rombongan besar boleh memesan semua menu sekaligus) |
| `items[].menu_variant_id` | Wajib |
| `items[].jumlah` | Wajib, 1–999 |
| `items[].catatan`, `catatan` | Opsional, maks 200 karakter |
| `session_token` | Wajib untuk memesan: token kunjungan dari `POST .../access` (PIN). Harus sama dengan kunjungan aktif meja ini |

Urutan pemeriksaan: QR dikenali (404) → meja sudah dibuka (409) → `session_token` cocok (403) → baru dihitung batas
429, jadi permintaan tanpa PIN tidak bisa menghabiskan jatah pesanan meja.

Dalam satu transaksi: cari kunjungan aktif dan cocokkan tokennya → cek semua varian `bisa_dipesan` → buat pesanan
`sumber: "qr_meja"`, status `diterima`, `waktu_masuk_dapur` → salin nama dan harga. Setelah tersimpan: kabar
`pesanan:baru` ke dapur dan waiters (< 5 detik), dan `pesanan:status` ke room kunjungan supaya **semua HP di meja
itu** (bukan hanya yang memesan) memuat ulang daftar pesanan. **Langsung masuk dapur** tanpa dicek waiters.
Pelanggan **tidak bisa membatalkan sendiri** (minta ke waiters). Kalau tagihan sudah dibuat tetapi belum ada bagian
yang dibayar, pesanan tetap masuk dan tagihan **dibuka ulang** (bagian H).

**201:**
```json
{
  "status": "success",
  "data": {
    "id": 57, "meja": "M05", "status": "diterima", "waktu_masuk_dapur": "2026-11-22T05:41:00.000Z",
    "items": [
      { "nama_menu": "Bakakak Ayam Kampung", "nama_varian": "Sedang", "harga_satuan": 120000, "jumlah": 1, "subtotal": 120000, "catatan": null },
      { "nama_menu": "Nasi", "nama_varian": "Reguler", "harga_satuan": 7000, "jumlah": 4, "subtotal": 28000, "catatan": "nasinya sedikit" }
    ],
    "total": 148000
  }
}
```

| Kode | Kapan | `message` |
|---|---|---|
| 400 | Keranjang kosong / jumlah salah | `Input tidak valid` |
| 403 | `session_token` kosong atau bukan kunjungan aktif meja ini (belum memasukkan PIN, atau kunjungan lama) | `Scan QR di meja dan masukkan PIN dari pelayan untuk memesan` |
| 404 | QR salah | `QR meja tidak dikenali` |
| 409 | Meja belum dibuka / kunjungan selesai | `Meja belum dibuka. Silakan hubungi pelayan.` |
| 409 | Tagihan sudah lunas | `Tagihan sudah lunas, pesanan baru tidak bisa ditambahkan` |
| 409 | Sebagian tagihan sudah dibayar | `Sebagian tagihan sudah dibayar, pesanan baru tidak bisa ditambahkan. Silakan hubungi kasir` |
| 409 | Ada menu/ukuran habis (**semua ditolak**) | `Beberapa menu sedang habis` + `errors` |
| 429 | Lebih dari 5 pesanan / 5 menit per kunjungan | `Terlalu banyak pesanan, tunggu sebentar` |

```json
{ "status": "fail", "message": "Beberapa menu sedang habis", "errors": [ { "field": "items[0]", "message": "Bakakak Ayam Kampung (Besar) sedang habis" } ] }
```

### `GET /public/sessions/:token`

```json
{
  "status": "success",
  "data": {
    "meja": ["M05", "M06"], "status": "aktif", "jumlah_orang": 7, "waktu_duduk": "2026-11-22T05:30:00.000Z",
    "pesanan": [
      {
        "id": 57, "sumber": "qr_meja", "status": "dimasak", "waktu_masuk_dapur": "2026-11-22T05:41:00.000Z",
        "items": [
          { "id": 101, "nama_menu": "Bakakak Ayam Kampung", "nama_varian": "Sedang", "jumlah": 1, "subtotal": 120000, "dibatalkan": false },
          { "id": 103, "nama_menu": "Goreng Belut", "nama_varian": "Reguler", "jumlah": 1, "subtotal": 20000, "dibatalkan": true, "alasan_batal": "Habis", "dibatalkan_peran": "dapur" }
        ],
        "total": 120000
      }
    ],
    "total_sementara": 120000, "status_tagihan": "belum_ada",
    "bisa_pesan": true, "bisa_minta_tagihan": false, "bisa_survei": false, "survei_terisi": false,
    "pre_order_menunggu": false, "panggil_pelayan": null,
    "menu_bisa_diulas": [ { "menu_item_id": 1, "nama": "Bakakak Ayam Kampung" } ]
  }
}
```
Menu/pesanan yang dibatalkan tetap tampil (dicoret) tetapi **tidak dihitung**. Yang dibatalkan membawa `alasan_batal`
dan `dibatalkan_peran` (1 Des, migration 012: `pelanggan` / `waiters` / `dapur` / `kasir` / `manager` / `sistem`, atau
`null` untuk data lama), supaya HP tamu bisa menulis "dihapus oleh dapur". `bisa_minta_tagihan` true kalau
semua pesanan sudah `disajikan`/`dibatalkan` dan tidak ada pre-order yang menunggu dikirim ke dapur
(`pre_order_menunggu`: pre-order dari waiting list belum masuk daftar `pesanan` sampai dikirim). `bisa_survei` true setelah lunas, maks 24 jam, belum diisi.
`survei_terisi` true kalau survei kunjungan ini sudah dikirim (HP menampilkan terima kasih, bukan formulir).
Tagihan yang dibuka ulang karena pesanan tambahan dihitung `status_tagihan: "belum_ada"`, dan `bisa_minta_tagihan`
kembali true setelah semua pesanan disajikan. `bisa_pesan` false setelah lunas atau ada bagian yang dibayar.
`meja` kunjungan yang sudah selesai = meja utamanya saja (tanda gabung meja dilepas saat selesai).
`panggil_pelayan`: waktu panggilan yang belum ditangani waiters, atau `null` (selalu `null` setelah kunjungan selesai).
`menu_bisa_diulas`: menu yang dipesan (tidak dibatalkan) dan belum diulas, selama boleh mengulas (setelah lunas, maks
24 jam; bagian I); selain itu `[]`. Satu baris per menu walau dipesan dalam beberapa ukuran.
**404** `Kunjungan tidak ditemukan`.

### `PATCH /public/sessions/:token/orders/:id/items/:itemId/cancel`

```json
{ "alasan_batal": "Salah pencet" }
```
Pelanggan menghapus satu menu dari HP meja (1 Des). `alasan_batal` hanya `Salah pencet` atau `Tidak jadi`.
Hanya selama pesanan masih `diterima` (belum dimasak) dan pesanan itu milik kunjungan ini. Jawaban dan kabar
real-time sama dengan `PATCH /orders/:id/items/:itemId/cancel`; `dibatalkan_peran = pelanggan`, dan menu ini
tidak masuk daftar "Perlu disampaikan" waiters (pelanggan sendiri yang membatalkan).

| Kode | Kapan | `message` |
|---|---|---|
| 400 | Alasan bukan pilihan | — |
| 404 | Token salah, atau pesanan bukan milik kunjungan ini | `Kunjungan tidak ditemukan` / `Pesanan tidak ditemukan` |
| 409 | Sudah dimasak (frontend menampilkan tombol Panggil pelayan) | `Menu sudah mulai dimasak. Panggil pelayan kalau ingin membatalkannya` |
| 409 | Kunjungan selesai | `Kunjungan sudah selesai` |

### `POST /public/sessions/:token/call-waiter`

Tamu menekan "Panggil pelayan" di HP meja (30 Nov). Tanpa body. Panggilan disimpan sebagai satu baris
`waiter_calls`, jadi layar waiters yang baru dibuka tetap melihatnya lewat `GET /sessions/active`, dan setelah
didatangi tetap tercatat di `GET /waiter-calls`. Kabar `pelayan:dipanggil` dikirim ke room `waiters` (manager ikut) dan room kunjungan.

Panggilan yang **belum ditangani** tidak diulang: menekan lagi dijawab **200** dengan waktu panggilan yang sama dan
**tanpa** kabar baru, supaya waiters tidak dibanjiri. Panggilan baru dijawab **201**.

**201 / 200:** `{ "panggil_pelayan": "2026-11-22T05:52:00.000Z" }`

| Kode | Kapan | `message` |
|---|---|---|
| 404 | Token salah | `Kunjungan tidak ditemukan` |
| 409 | Kunjungan sudah selesai | `Kunjungan sudah selesai` |
| 429 | Lebih dari 5 kali dalam 10 menit per kunjungan | `Terlalu sering memanggil pelayan, tunggu sebentar` |

### `POST /public/recommendations`

```json
{ "jumlah_orang": 4, "keranjang": [2, 41], "preferensi": ["pedas", "ikan"], "budget_per_orang": 50000 }
```
Semua opsional (`keranjang` = id varian). Diteruskan ke `/ai/recommend` (3 detik). Saran yang habis dibuang.
Cadangan: menu favorit PIC (Bakakak, Nila Bakar, Cobek Belut, Karedok, Nila Cobek) dan paket umum
(Bakakak + Nasi + Sambel + Karedok), nanti diganti menu terlaris.

**200** (maks 5):
```json
{
  "status": "success",
  "data": {
    "sumber": "ai",
    "items": [ { "menu_item_id": 24, "nama": "Karedok", "menu_variant_id": 30, "nama_varian": "Reguler", "harga": 20000, "alasan": "Sering dipesan bersama Bakakak" } ]
  }
}
```

---

## G. Pesanan dan Kitchen Display

```
pre_order ──confirm──► diterima ──► dimasak ──► siap_saji ──► disajikan
                          └──► dibatalkan (selama belum siap_saji)
```

### `POST /orders`

```json
{ "dining_session_id": 12, "items": [ { "menu_variant_id": 2, "jumlah": 1 } ], "catatan": "Sambalnya dipisah" }
```
Aturan `items` dan kabar real-time sama dengan pesanan QR. `sumber: "waiters"`, `dicatat_oleh` = id waiters. Tanpa batas 429.
**201** bentuknya sama dengan pesanan QR (tagihan yang belum dibayar dibuka ulang). **404** `Kunjungan tidak
ditemukan`. **409** `Kunjungan sudah selesai`, `Beberapa menu sedang habis`, `Tagihan sudah lunas…`, `Sebagian
tagihan sudah dibayar…`.

### `GET /kitchen/orders`

```json
{
  "status": "success",
  "data": {
    "diterima": [
      {
        "id": 57, "meja": ["M05", "M06"], "sumber": "qr_meja",
        "waktu_masuk_dapur": "2026-11-22T05:41:00.000Z", "umur_menit": 12, "terlambat": false,
        "catatan": "Sambalnya dipisah",
        "items": [
          { "id": 101, "nama_menu": "Bakakak Ayam Kampung", "nama_varian": "Sedang", "jumlah": 1, "catatan": null, "dibatalkan": false }
        ]
      }
    ],
    "dimasak": [ ],
    "siap_saji": [ ],
    "batas_terlambat_menit": 45
  }
}
```
Urut dari yang paling lama masuk. `terlambat: true` (kartu merah) kalau lebih dari `dapur.batas_terlambat_menit`
sejak masuk dapur dan belum siap. Tanpa harga.

### `PATCH /orders/:id/status`

```json
{ "status": "dimasak" }
```

| Dari → Ke | Siapa | Waktu tercatat |
|---|---|---|
| `diterima` → `dimasak` | dapur | `waktu_dimasak` |
| `dimasak` → `siap_saji` | dapur | `waktu_siap` |
| `diterima` → `siap_saji` | dapur | keduanya sekaligus (menu cepat) |
| `siap_saji` → `disajikan` | waiters | `waktu_disajikan` |

Status **hanya bisa maju**. **403** peran salah. **409** `Status tidak bisa diubah dari X ke Y`.

Waktu layanan: dapur = `waktu_siap − waktu_masuk_dapur` · antar = `waktu_disajikan − waktu_siap` ·
duduk sampai makanan datang = `waktu_disajikan − waktu_duduk`.

### `PATCH /orders/:id/cancel`

```json
{ "alasan_batal": "Pelanggan berubah pikiran", "kembalikan_stok": true }
```
`kembalikan_stok` opsional, bawaan `true` (1 Des, migration 013): stok porsi menu yang dibatalkan kembali; `false`
kalau makanannya tidak bisa diberikan ke tamu lain (mis. sudah tersentuh). Pre-order yang belum dikirim tidak
mengubah stok. Berlaku juga untuk batal per menu di bawah.
`alasan_batal` wajib (3–200). Waiters, dapur, kasir, manager: sampai `disajikan` (1 Des: menu habis, tidak sampai
ke meja, salah antar). Peran yang membatalkan dicatat di `dibatalkan_peran` (migration 012).
Tagihan sudah dibuat tetapi **belum ada yang dibayar** → bagian `menunggu` dibatalkan dan tagihan **dibuka ulang**
(sama seperti pesanan tambahan, bagian H): tamu atau kasir meminta tagihan lagi, nomornya tetap, total dihitung ulang.
**409** `Tagihan sudah lunas, menu tidak bisa dihapus`. **409** `Sebagian tagihan sudah dibayar, menu tidak bisa
dihapus. Silakan hubungi kasir`. Peran lain → **403**.

### `PATCH /orders/:id/items/:itemId/cancel` (batal per menu)

```json
{ "alasan_batal": "Habis" }
```
Aturan siapa-boleh sama dengan batal per pesanan. Menu lain tetap dimasak. Kalau semua menu dalam pesanan
dibatalkan → pesanan otomatis `dibatalkan`. Mengirim `pesanan:item_batal` ke waiters (daftar "Perlu
disampaikan"), dapur, dan HP pelanggan (langsung tampil dicoret + total baru).
**Waiters wajib datang ke meja** memberi tahu pelanggan.

### `GET /orders/cancelled-items?disampaikan=false`

Tidak dibagi per halaman; paling banyak 200 menu terbaru.

```json
{
  "status": "success",
  "data": {
    "items": [
      { "id": 103, "order_id": 57, "meja": ["M05"], "nama_menu": "Goreng Belut", "nama_varian": "Reguler", "jumlah": 1,
        "alasan_batal": "Habis", "dibatalkan_oleh": "Demo Dapur", "waktu_batal": "2026-11-22T05:44:00.000Z" }
    ]
  }
}
```

### `PATCH /orders/:id/items/:itemId/informed`

Tanpa body. Waiters menekan "Sudah disampaikan" → `waktu_disampaikan` terisi, hilang dari daftar.

### `PATCH /orders/:id/items/:itemId/ready` (centang per menu, revisi 8 Des)

Dapur mencentang satu menu yang sudah jadi, supaya waiters bisa mengantarnya duluan. Body `{ "siap": true }`
(bawaan) atau `{ "siap": false }` untuk membatalkan salah centang. Hanya selama pesanan `diterima`/`dimasak`;
centang pertama pada pesanan `diterima` memindahkannya ke `dimasak`. Tombol "Siap saji" seluruh pesanan
(`PATCH /orders/:id/status`) tetap ada dan mengisi `waktu_siap` menu yang belum dicentang; setelah itu centang
terkunci. **Lama siap saji per menu** = `waktu_siap` menu − `waktu_masuk_dapur` pesanan (`lama_siap_menit`).

```json
{ "order_id": 120, "item_id": 311, "meja": ["5"], "status_pesanan": "dimasak", "nama_menu": "Es Teh",
  "nama_varian": "Reguler", "jumlah": 2, "siap": true, "waktu_siap": "2026-12-08T12:14:00+07:00", "lama_siap_menit": 4 }
```

| Kode | Kapan |
|---|---|
| 404 | Pesanan atau menu tidak ada di pesanan itu |
| 409 | Pre-order belum dikirim, pesanan sudah siap saji, menu dibatalkan, sudah dicentang / belum dicentang |

Isi menu di `GET /kitchen/orders` dan `GET /orders` kini membawa `waktu_siap` dan `lama_siap_menit` (null = belum).

### `GET /orders`

Filter: `?status=`, `?dining_session_id=`, `?tanggal=`, `?sumber=`. Dibagi per halaman. Isi seperti kartu
dapur ditambah harga, total, dan nama staf pencatat. Pre-order membawa
`"antrean": { "id": 31, "nomor": "A034", "nama": "Sari", "status": "duduk", "jumlah_orang": 2 }`; selama belum
dikirim ke dapur, `meja` diambil dari kunjungan antreannya (kosong kalau tamunya belum duduk). Daftar pre-order
yang perlu dikirim waiters: `?status=pre_order`. Menu dan pesanan yang dibatalkan membawa `alasan_batal` dan
`dibatalkan_peran`, sama dengan `GET /public/sessions/:token`.

### `POST /public/queue/:token/pre-order` (minggu 3)

Pesan dulu sambil menunggu. Bentuk `items` dan `catatan` sama dengan pesanan QR. Status `pre_order`: belum tampil
di dapur, belum punya kunjungan. Satu antrean satu pre-order; **kirim lagi = isinya diganti** (pesanan yang sama,
jawaban 200; pertama kali 201). Hanya saat antrean `menunggu`/`dipanggil`. Antrean dilewati/batal → pre-order
ikut dibatalkan. Penerima tamu dikabari `antrean:berubah` (aksi `pre_order`); pelanggan lain tidak dikabari karena
posisi tidak berubah.

```json
{
  "status": "success",
  "data": {
    "id": 58, "status": "pre_order", "catatan": "Sambalnya dipisah", "waktu_masuk_dapur": null,
    "items": [
      { "id": 140, "menu_variant_id": 2, "nama_menu": "Bakakak Ayam Kampung", "nama_varian": "Sedang", "harga_satuan": 120000,
        "jumlah": 1, "subtotal": 120000, "catatan": null, "dibatalkan": false }
    ],
    "total": 120000
  }
}
```

| Kode | Kapan | `message` |
|---|---|---|
| 400 | Isi salah / menu tidak dikenal | `Input tidak valid` |
| 404 | Token salah | `Antrean tidak ditemukan` |
| 409 | Antrean sudah tidak menunggu | `Pre-order hanya bisa selama masih menunggu giliran` |
| 409 | Ada menu habis (+ `errors` per baris) | `Beberapa menu sedang habis` |
| 429 | Lebih dari 10 kali dalam 10 menit | `Terlalu sering mengubah pre-order, tunggu sebentar` |

### `DELETE /public/queue/:token/pre-order` (minggu 3)

Tidak jadi pre-order. **200** `{ "id": 58, "status": "dibatalkan" }` (alasan `Dibatalkan pelanggan`). Kabar
`antrean:berubah` aksi `pre_order_batal` ke penerima tamu.
**404** `Belum ada pre-order`. **409** kalau sudah dikirim ke dapur (minta pelayan membatalkan).

### Pre-order di meja: keputusan di tangan tamu (revisi 7 Des)

Setelah duduk dan scan meja + PIN, `GET /public/sessions/:token` membawa `pre_order` (isi pre-order yang belum
dikirim, atau `null`) beserta `pre_order.permintaan` (permintaan waiters yang menunggu jawaban tamu, atau `null`):
`{ aksi: "kirim" | "batal", alasan, nama_staf, waktu }`. Selama pre-order belum dikirim, tagihan tidak bisa diminta.

| Endpoint | Siapa | Isi | Yang terjadi |
|---|---|---|---|
| `POST /public/sessions/:token/pre-order/send` | Tamu | Kosong, atau `{ items, catatan? }` (aturan sama dengan pesanan QR) | Isi diganti dulu kalau dikirim (tamu mengubah di keranjang), lalu masuk dapur. Tercatat `persetujuan: tamu_sendiri`, `dikirim_peran: pelanggan` |
| `POST /public/sessions/:token/pre-order/cancel` | Tamu | — | `dibatalkan` ("Dibatalkan tamu dari meja"), `persetujuan: tamu_sendiri` |
| `POST /orders/:id/request-approval` | P W M | `{ aksi: "kirim" }` atau `{ aksi: "batal", alasan }` (3–200) | Permintaan disimpan; HP tamu dikabari `pre_order:berubah` aksi `diminta`. Belum ada yang dikirim / dibatalkan |
| `POST /public/sessions/:token/pre-order/respond` | Tamu | `{ setuju: true | false }` | Setuju: permintaan dijalankan atas nama waiters yang meminta, `persetujuan: hp_tamu`. Tidak: permintaan dihapus, waiters dikabari aksi `ditolak` |
| `POST /orders/:id/confirm` | P W M | `{ tamu_setuju: true }` (wajib) | Tamu tanpa HP: staf menyatakan tamu sudah setuju, lalu mengirim. `persetujuan: konfirmasi_staf` |
| `PATCH /orders/:id/cancel` (pre-order) | W D K M | `{ alasan_batal, tamu_setuju: true }` | Tanpa `tamu_setuju` → **409** `Pembatalan pre-order butuh persetujuan tamu` |

Staf **tidak bisa mengubah isi** pre-order: `PATCH /orders/:id/items/:itemId/cancel` pada pre-order → **409**
`Isi pre-order hanya bisa diubah tamu dari HP-nya`. Setiap kirim / batal mencatat `dikirim_oleh` / `dibatalkan_oleh`,
perannya, dan `persetujuan` (migration 016). `GET /orders` membawa `permintaan` dan `persetujuan` untuk pre-order.

**404** `Tidak ada pre-order yang menunggu dikirim` (endpoint tamu). **409** `Tidak ada permintaan dari pelayan`
(`respond` tanpa permintaan), `Pelanggan belum duduk` (`request-approval` sebelum didudukkan).

### `POST /orders/:id/confirm` (minggu 3, revisi 7 Des)

Kirim pre-order ke dapur **atas permintaan tamu tanpa HP**, body wajib `{ "tamu_setuju": true }` (tanpa itu **400**
`Pastikan tamu sudah setuju`). Pesanan dihubungkan ke kunjungan dari antreannya, jadi `diterima`, `waktu_masuk_dapur` =
sekarang, lalu dikabarkan `pesanan:baru` (dapur, waiters), `pesanan:status` (HP tamu), dan `pre_order:berubah`.
**200**, bentuk sama dengan `POST /orders`. Ketersediaan dicek ulang; kalau ada menu habis, tamu mengubah isinya dari
HP (`pre-order/send` dengan `items` baru).

| Kode | Kapan | `message` |
|---|---|---|
| 404 | Pesanan tidak ada | `Pesanan tidak ditemukan` |
| 409 | Bukan pre-order | `Pesanan ini bukan pre-order` |
| 409 | Sudah dikirim / dibatalkan | `Pre-order sudah dikirim ke dapur` / `Pre-order sudah dibatalkan` |
| 409 | Tamu belum didudukkan | `Pelanggan belum duduk` |
| 409 | Kunjungan selesai / tagihan lunas atau sebagian dibayar | `Kunjungan sudah selesai` / `Tagihan sudah lunas…` / `Sebagian tagihan sudah dibayar…` |
| 409 | Ada menu habis | `Beberapa menu sedang habis`, `errors`: `[{ "field": "items[1]", "message": "Goreng Belut sedang habis", "order_item_id": 141 }]` |

---

## H. Tagihan dan pembayaran

**Semua pembayaran SIMULASI**: tanpa uang sungguhan, tidak terhubung ke bank/penyedia QRIS, setiap layar dan
laporan diberi tanda "SIMULASI".

**Pajak** (keputusan PIC, 30 Nov): ditambahkan **di atas** harga menu, tarif dari pengaturan `tagihan.pajak_persen`
(bawaan 10). `subtotal` = menu yang ditagih, `pajak` = subtotal × tarif dibulatkan ke rupiah terdekat,
`total` = subtotal + pajak = yang dibayar. Tarif dicatat di tagihan (`pajak_persen`): mengubah pengaturan tidak
mengubah tagihan yang sudah ada, kecuali tagihan yang belum dibayar lalu dihitung ulang (atur ulang pembagian atau
diminta lagi setelah dibuka ulang) memakai tarif terbaru. Tanpa service charge. Tagihan sebelum 30 Nov:
`pajak_persen: 0`, `pajak: 0`.

**Tagihan dibuat di akhir**, saat semua pesanan sudah `disajikan` atau `dibatalkan`.

**Pesanan tambahan setelah tagihan dibuat** (diputuskan 29 Nov):
- Selama **belum ada bagian yang dibayar**, pesanan baru (QR atau waiters) tetap diterima. Di transaksi yang sama,
  bagian yang masih `menunggu` dibatalkan: tagihan **dibuka ulang**. Kasir dan HP meja dikabari `tagihan:berubah`
  dengan `bagian: []`.
- Tagihan yang dibuka ulang = `belum_lunas` tanpa bagian aktif. Bagi kunjungan statusnya `belum_ada`: tidak tampil di
  `GET /bills?status=belum_lunas`, `GET /public/sessions/:token/bill` menjawab 404, dan pesanan yang belum siap saji
  boleh dibatalkan.
- Setelah semua pesanan disajikan, tagihan diminta lagi lewat endpoint yang sama: nomor tetap, total dihitung ulang,
  jawaban **201**, dan `tagihan:diminta` dikirim lagi.
- Setelah ada bagian yang **dibayar** atau tagihan **lunas**, pesanan baru ditolak (409).

```
Semua disajikan ─► minta tagihan + cara bagi ─► bayar tiap bagian (QRIS di meja / tunai atau QRIS di kasir)
                                              ─► semua berhasil ─► LUNAS ─► survei terbuka
```

### `POST /public/sessions/:token/bill` dan `POST /sessions/:id/bill`

Tiga cara bagi:
```json
{ "metode_split": "tidak_dibagi" }
```
```json
{ "metode_split": "bagi_rata", "jumlah_bagian": 3 }
```
```json
{
  "metode_split": "per_item",
  "bagian": [
    { "nama_pembayar": "Andi", "items": [ { "order_item_id": 101, "jumlah": 1 }, { "order_item_id": 102, "jumlah": 2 } ] },
    { "nama_pembayar": "Budi", "items": [ { "order_item_id": 102, "jumlah": 2 } ] }
  ]
}
```
- `jumlah_bagian`: 2–30. Yang dibagi rata adalah `total` (sudah termasuk pajak). Tidak habis dibagi: **sisa rupiah
  masuk bagian pertama** (Rp250.000 ÷ 3 = 83.334 + 83.333 + 83.333).
- `per_item`: `bagian` 2–30 orang, setiap orang minimal 1 menu. Semua menu harus terbagi habis
  (400 `Nasi: 1 porsi belum dibagi`). Satu porsi tidak bisa dipecah (gunakan bagi rata). Setiap orang membayar
  harga menunya + pajak menunya (dibulatkan ke bawah); sisa pembulatan pajak masuk orang pertama, jadi jumlah semua
  bagian = `total`. Bagian `per_item` membawa `rincian` dan `pajak` (rupiah pajak bagian itu).
- Bagi rata ditolak (400) kalau hasilnya ada bagian Rp0, yaitu total lebih kecil dari `jumlah_bagian`.
- Kirim ulang = atur ulang pembagian (hanya selama belum ada yang dibayar), jawaban 200. Setelah tagihan dibuka
  ulang karena pesanan tambahan, kirim lagi = minta tagihan lagi (201).

**201:**
```json
{
  "status": "success",
  "data": {
    "nomor": "INV-20261122-0042", "subtotal": 227273, "pajak_persen": 10, "pajak": 22727, "total": 250000,
    "metode_split": "bagi_rata", "status": "belum_lunas",
    "terbayar": 0, "sisa": 250000, "simulasi": true,
    "bagian": [
      { "id": 88, "bagian_ke": 1, "nama_pembayar": null, "jumlah": 83334, "status": "menunggu", "kode_referensi": "SIM-QR-8F2K", "qr_string": "SIMULASI|INV-20261122-0042|SIM-QR-8F2K|83334" },
      { "id": 89, "bagian_ke": 2, "nama_pembayar": null, "jumlah": 83333, "status": "menunggu", "kode_referensi": "SIM-QR-9A1M", "qr_string": "SIMULASI|INV-20261122-0042|SIM-QR-9A1M|83333" },
      { "id": 90, "bagian_ke": 3, "nama_pembayar": null, "jumlah": 83333, "status": "menunggu", "kode_referensi": "SIM-QR-2BX7", "qr_string": "SIMULASI|INV-20261122-0042|SIM-QR-2BX7|83333" }
    ]
  }
}
```
`qr_string` digambar frontend sebagai QR palsu bertuliskan "SIMULASI".

| Kode | `message` |
|---|---|
| 400 | `Input tidak valid` (+ rincian menu yang belum terbagi) |
| 409 | `Masih ada pesanan yang belum disajikan` |
| 409 | `Masih ada pre-order yang belum dikirim ke dapur` |
| 409 | `Belum ada pesanan untuk ditagih` |
| 409 | `Sebagian tagihan sudah dibayar, pembagian tidak bisa diubah` |
| 409 | `Tagihan sudah lunas` |

### `GET /public/sessions/:token/bill`

Sama dengan jawaban 201, ditambah rincian menu seperti struk. **404** `Tagihan belum dibuat` (juga untuk tagihan
yang dibuka ulang karena pesanan tambahan).

`menu_dihapus` (1 Des): menu kunjungan ini yang dihapus dan **tidak ditagih**, untuk ditampilkan dicoret dengan tanda
siapa yang menghapus. Termasuk menu dari pesanan yang dibatalkan seluruhnya. Urut waktu dihapus.
```json
"menu_dihapus": [
  { "nama_menu": "Nila Bakar", "nama_varian": "Sedang", "jumlah": 1, "subtotal": 50000,
    "alasan_batal": "Tidak sampai ke meja", "dibatalkan_peran": "kasir", "waktu_batal": "2026-12-01T06:40:00.000Z" }
]
```

### `POST /public/sessions/:token/payments/:id/confirm`

"Saya sudah bayar" di meja setelah scan **QRIS statis** warung (revisi 9 Des, no. 8b). Tanpa body. QRIS statis
tidak membawa nominal dan tidak terhubung ke sistem, jadi bagian **belum lunas**: status jadi `menunggu_konfirmasi`
(`metode: qris_simulasi`, `lokasi: meja`, `waktu_klaim` terisi) sampai kasir mengonfirmasi uang masuk lewat
`PATCH /payments/:id/pay`, atau menolak lewat `PATCH /payments/:id/reject`. Menekan lagi selama menunggu = tidak
berubah (200). Bagian `menunggu_konfirmasi` mengunci tagihan sama seperti `berhasil` (tidak bisa dibagi ulang,
pesanan baru 409), tetapi belum dihitung di `terbayar`. Alamat memakai token kunjungan supaya id pembayaran
(angka berurutan) tidak bisa dipakai orang lain.

**200:**
```json
{
  "status": "success",
  "data": {
    "pembayaran": { "id": 88, "bagian_ke": 1, "jumlah": 83334, "status": "menunggu_konfirmasi", "metode": "qris_simulasi", "lokasi": "meja", "waktu_bayar": null, "waktu_klaim": "2026-11-22T06:40:00.000Z", "...": "bentuk bagian lengkap" },
    "tagihan": { "nomor": "INV-20261122-0042", "status": "belum_lunas", "terbayar": 0, "sisa": 250000, "...": "bentuk tagihan lengkap" }
  }
}
```
**409** `Bagian ini sudah dibayar`. **404** kalau pembayaran bukan milik kunjungan ini.

### `GET /bills`

Filter `?status=belum_lunas` (bawaan), `?tanggal=`. Dibagi per halaman. Item: `id, nomor, meja, subtotal,
pajak_persen, pajak, total,
terbayar, sisa, metode_split, jumlah_bagian, status, waktu_dibuat, waktu_lunas, dining_session_id`, dan
`bagian` (bagian aktif, sama dengan jawaban 201) supaya kasir bisa langsung menerima pembayaran, dan `menu_dihapus`
(sama dengan `GET /public/sessions/:token/bill`). `belum_lunas`
tidak memuat tagihan yang dibuka ulang (belum bisa dibayar; mejanya tampil sebagai kunjungan yang belum ditagih).

### `PATCH /payments/:id/pay`

```json
{ "metode": "tunai_kasir", "uang_diterima": 100000 }
```
`metode`: `tunai_kasir` / `qris_simulasi`. `uang_diterima` opsional untuk tunai (≥ jumlah). **200** sama dengan
konfirmasi di atas + `kembalian` (tidak disimpan), `lokasi: "kasir"`. **400** `Uang diterima kurang dari tagihan`.
**409** `Bagian ini sudah dibayar`.
Bagian `menunggu_konfirmasi` = **konfirmasi QRIS dari meja**: `metode`/`lokasi` tetap dari klaim (`qris_simulasi`, `meja`),
`diterima_oleh` = kasir yang mengonfirmasi.

### `PATCH /payments/:id/reject`

Kasir tidak menemukan uang QRIS dari tamu. Tanpa body. Bagian kembali `menunggu` (`metode`, `lokasi`, `waktu_klaim`
kosong), tamu bisa membayar lagi. **200** `{ pembayaran, tagihan }` (bentuk lengkap). **409** `Bagian ini tidak sedang menunggu konfirmasi`.

### `GET /reports/daily?tanggal=2026-11-22`

Jawaban berupa **file `.xlsx`** `laporan-harian-2026-11-22-SIMULASI.xlsx`, 5 sheet: Ringkasan, Tagihan,
Pembayaran, Menu terjual (menu dibatalkan tidak dihitung), dan Menu dihapus (1 Des: menu yang dihapus pada tanggal
itu dari pesanan yang sudah masuk dapur, dengan kolom Waktu, Meja, Menu, Ukuran, Porsi, Nilai, Dihapus oleh, Alasan;
"Dihapus oleh" = peran dan nama akun staf, atau "Tamu (HP)"). Ringkasan ikut memuat porsi dan nilai menu yang dihapus.
Baris pertama tiap sheet: **"LAPORAN SIMULASI — bukan transaksi keuangan nyata"**.

---

## I. Survei

### `POST /public/sessions/:token/survey`

```json
{ "rating": 4, "rating_rasa": 5, "rating_waktu_tunggu": 2, "rating_pelayanan": 4, "komentar": "Bakakaknya enak banget, tapi nunggu makanannya agak lama" }
```

| Field | Aturan |
|---|---|
| `rating` | **Wajib**, 1–5 (keseluruhan) |
| `rating_rasa`, `rating_waktu_tunggu`, `rating_pelayanan` | Opsional, 1–5 (aspek dari PIC) |
| `komentar` | Opsional, maks 1000 karakter |

Hanya setelah tagihan **lunas**, paling lambat **24 jam** setelahnya, **satu kali** per kunjungan.
Langsung tersimpan; analisis AI berjalan di belakang layar.

**201:** `{ "status": "success", "data": { "id": 15, "rating": 4, "pesan": "Terima kasih atas penilaian Anda!" } }`

| Kode | `message` |
|---|---|
| 400 | `Input tidak valid` |
| 404 | `Kunjungan tidak ditemukan` |
| 409 | `Survei bisa diisi setelah pembayaran selesai` |
| 409 | `Survei untuk kunjungan ini sudah diisi` |
| 409 | `Batas waktu pengisian survei sudah lewat` |

Analisis: tanpa komentar → **tidak dianalisis**: AI tidak dipanggil, `sentimen` dan `kategori` tetap `null`,
disimpan `status_analisis: "tanpa_komentar"`. Bintang hanya dipakai sebagai rating, bukan penentu sentimen
(bintang 3 bisa berisi keluhan, bintang 5 bisa berisi saran).
Ada komentar → `/ai/survey/analyze` (sentimen dan kategori ditentukan dari teks komentar). Gagal → dicoba ulang tiap 10 menit, **maks 3 kali**
(`percobaan_analisis`).

### `POST /public/sessions/:token/menu-reviews`

Ulasan dan rating per menu (30 Nov), dikirim bersama atau setelah survei. Beberapa menu sekaligus:

```json
{
  "ulasan": [
    { "menu_item_id": 1, "rating": 5, "ulasan": "Ayamnya empuk, bumbunya meresap" },
    { "menu_item_id": 47, "rating": 4 }
  ]
}
```

| Field | Aturan |
|---|---|
| `ulasan` | 1–30 item, `menu_item_id` tidak boleh dobel |
| `rating` | Wajib, 1–5 |
| `ulasan[].ulasan` | Opsional, maks 500 karakter, dirapikan (spasi di ujung dibuang). Kosong = bintang saja |

Aturan sama dengan survei: hanya setelah tagihan **lunas**, paling lambat **24 jam**. Hanya menu yang **dipesan dan
tidak dibatalkan** (lihat `menu_bisa_diulas` di `GET /public/sessions/:token`), dan **satu menu sekali per kunjungan**
(beberapa HP di meja berbagi). Semua tersimpan atau tidak sama sekali.

**201:** `{ "status": "success", "data": { "jumlah": 2, "pesan": "Terima kasih atas ulasan menunya!" } }`

| Kode | `message` |
|---|---|
| 400 | `Input tidak valid` (termasuk menu di luar pesanan: `errors` `Menu ini tidak ada di pesananmu`) |
| 404 | `Kunjungan tidak ditemukan` |
| 409 | `Ulasan menu bisa diisi setelah pembayaran selesai` |
| 409 | `Batas waktu pengisian ulasan sudah lewat` |
| 409 | `Sebagian menu sudah diulas` (`errors`: `<nama menu> sudah diulas`) |
| 429 | `Terlalu sering mengirim ulasan, tunggu sebentar` |

Ulasan berteks disimpan `status_analisis: "menunggu"`, lalu sentimennya dianalisis layanan AI di belakang layar
(kontrak layanan AI no. 10); tamu tidak menunggu AI. Hasilnya `selesai` + `sentimen`, atau `gagal` lalu dicoba ulang
pengecek berkala (maks 3 percobaan). Ulasan tanpa teks `"tanpa_ulasan"` dan tidak dikirim ke AI.

### `GET /surveys`

Filter: `?dari=`, `?sampai=`, `?rating=`, `?sentimen=`, `?kategori=`. Dibagi per halaman, terbaru dulu.
Item: `id, rating, rating_rasa, rating_waktu_tunggu, rating_pelayanan, komentar, sentimen, kategori,
status_analisis, meja, waktu`. **Tanpa nama dan nomor HP.**

- `dari`/`sampai` = tanggal WIB. Bawaan 7 hari terakhir sampai hari ini; rentang paling lama 366 hari.
- `sentimen`: `positif` / `campuran` / `negatif`, atau `belum_dianalisis` (`menunggu`/`gagal`) dan `tanpa_komentar`.
- `kategori`: salah satu dari 8 kategori survei. `sentimen` dan `kategori` item `null` kalau belum/tidak dianalisis.
- Jawaban: `{ periode: { dari, sampai }, items, meta, ringkasan }`. **`ringkasan` dihitung dari seluruh periode**;
  filter `rating`/`sentimen`/`kategori` hanya menyaring daftar.

```json
"ringkasan": {
  "jumlah": 38, "rata_rata_rating": 4.3,
  "rata_rata_aspek": { "rasa": 4.6, "waktu_tunggu": 3.4, "pelayanan": 4.2 },
  "distribusi_rating": { "1": 1, "2": 2, "3": 4, "4": 12, "5": 19 },
  "sentimen": { "positif": 20, "campuran": 7, "negatif": 3, "belum_dianalisis": 1, "tanpa_komentar": 7 },
  "kategori_teratas": [ { "kategori": "rasa_makanan", "jumlah": 21 } ]
}
```

### `GET /surveys/summary?dari=2026-11-16&sampai=2026-11-22`

Diteruskan ke `/ai/survey/summary` (15 detik). Tidak disimpan.

```json
{
  "status": "success",
  "data": {
    "sumber": "ai", "periode": { "dari": "2026-11-16", "sampai": "2026-11-22" },
    "ringkasan": "Pelanggan umumnya puas dengan rasa…",
    "poin_positif": ["…"], "poin_perbaikan": ["…"],
    "statistik": { "jumlah": 38, "rata_rata_rating": 4.3 }
  }
}
```
Cadangan: `sumber: "cadangan"`, `ringkasan: null`, poin kosong, + `komentar_terendah` (5 komentar rating terendah).

- `dari`/`sampai` sama dengan `GET /surveys` (bawaan 7 hari terakhir). Ke AI dikirim maks 500 survei terbaru,
  isi survei saja (tanpa meja atau token). Periode tanpa survei: AI tidak dipanggil, langsung cadangan.
- `komentar_terendah`: `[{ rating, komentar, waktu }]`, bintang terendah dulu, survei tanpa komentar tidak ikut.

### `GET /menu-reviews`

Ulasan menu untuk manager (30 Nov 2026). Filter: `?dari=`, `?sampai=`, `?menu_item_id=`, `?rating=`, `?sentimen=`,
`?tampil=`. Dibagi per halaman (bawaan 20, maks 100), terbaru dulu.
Item: `id, menu_item_id, nama_menu, rating, ulasan, sentimen, status_analisis, disembunyikan, meja, waktu`.

- `dari`/`sampai` sama dengan `GET /surveys` (tanggal WIB, bawaan 7 hari terakhir, maks 366 hari).
- `sentimen`: `positif` / `campuran` / `negatif`, atau `belum_dianalisis` (`menunggu`/`gagal`) dan `tanpa_ulasan`
  (bintang saja).
- `tampil`: `semua` (bawaan) / `terlihat` / `disembunyikan`.
- Jawaban: `{ periode, items, meta, ringkasan }`. **`ringkasan` dihitung dari seluruh periode** (filter hanya
  menyaring daftar) dan **tanpa ulasan yang disembunyikan**, sama dengan rating di menu pelanggan; jumlah yang
  disembunyikan dilaporkan di `disembunyikan`. `per_menu` urut dari ulasan terbanyak.

```json
"ringkasan": {
  "jumlah": 14, "rata_rata": 4.4, "disembunyikan": 1,
  "sentimen": { "positif": 8, "campuran": 2, "negatif": 1, "belum_dianalisis": 0, "tanpa_ulasan": 3 },
  "per_menu": [ { "menu_item_id": 3, "nama": "Bakakak Ayam Kampung", "jumlah": 6, "rata_rata": 4.7,
    "positif": 4, "campuran": 1, "negatif": 0, "belum_dianalisis": 0, "tanpa_ulasan": 1, "disembunyikan": 0 } ]
}
```

### `PATCH /menu-reviews/:id/hidden`

Kirim: `{ "disembunyikan": true }` (sembunyikan) atau `false` (tampilkan lagi). Terima: `{ "id": 31, "disembunyikan": true }`.

Ulasan yang disembunyikan tidak dihitung di `rating` menu dan tidak tampil di `GET /public/menu/:id/reviews`, tetapi
tetap ada di `GET /menu-reviews` (bisa ditampilkan lagi). Tidak ada → 404; `disembunyikan` bukan boolean → 400.

---

## J. Asisten AI dan status langsung

### `POST /public/assistant/chat`

```json
{
  "pesan": "Masih ada meja kosong nggak? Kami ber-6",
  "riwayat": [ { "peran": "pengguna", "isi": "Halo" }, { "peran": "asisten", "isi": "Halo! Ada yang bisa saya bantu?" } ],
  "konteks": { "queue_token": "q8Lm3..." }
}
```
`pesan` wajib (1–500). `riwayat` maks 10 pesan terakhir. `konteks` opsional: `queue_token` atau
`session_token` (backend menambahkan posisi antrean / status pesanan, tanpa nama dan nomor HP).

**200:**
```json
{
  "status": "success",
  "data": { "jawaban": "Saat ini ada 2 meja kosong di saung yang muat 6 orang…", "sumber": "ai", "tindakan": [ { "label": "Lihat menu", "link": "/menu" } ] }
}
```
- Asisten **hanya menjawab, tidak bertindak** (tidak bisa memesan/membatalkan).
- `tindakan.link` hanya: `/menu`, `/antrean/daftar`, `/booking`, atau link WA outlet.
- **Obrolan tidak disimpan** di database.
- Cadangan (AI mati / > 10 detik): jawaban templat berdasarkan kata kunci (jam buka, lokasi, fasilitas, booking,
  meja kosong dari data langsung, menu andalan), atau "Maaf, asisten sedang tidak tersedia…" + tombol WA.
  Batas 10 detik dihitung **dari awal chat**, termasuk waktu membaca konteks antrean, jadi pelanggan tidak pernah
  menunggu lebih dari ±10 detik.

**400** pesan kosong / terlalu panjang. **429** lebih dari 10 pesan per menit.

### `GET /internal/live-status`

Hanya untuk layanan AI. Header `X-API-Key: <INTERNAL_API_KEY>`. **401** `API key tidak valid`.

```json
{
  "status": "success",
  "data": {
    "waktu": "2026-11-22T06:00:00.000Z",
    "restoran": { "buka": true, "jam_buka": "09:00", "jam_tutup": "18:00" },
    "meja": { "total": 27, "kosong": 5, "per_area": { "indoor": { "total": 18, "kosong": 3 }, "saung": { "total": 9, "kosong": 2 } }, "kosong_per_kapasitas": { "4": 3, "6": 2 } },
    "antrean": { "grup_menunggu": 3, "orang_menunggu": 11, "estimasi_menit": { "min": 15, "max": 30 } },
    "menu_habis": [ { "menu": "Goreng Belut", "varian": null }, { "menu": "Bakakak Ayam Kampung", "varian": "Besar" } ],
    "booking_hari_ini": { "bisa_booking": true, "sisa_kuota": 7 }
  }
}
```
Tanpa data pribadi. `varian: null` = semua ukuran habis.

---

## K. Dashboard, info publik, dan pengaturan

### `GET /public/info`

Info yang aman untuk publik (halaman depan, widget asisten, form booking).

```json
{
  "status": "success",
  "data": {
    "nama": "Warung Pengkolan Jati Cabang 2", "jam_buka": "09:00", "jam_tutup": "18:00", "buka_sekarang": true,
    "wa": "628138935935", "alamat": "Sawah Pojok, Naluk, Cimalaka, Sumedang",
    "fasilitas": ["Parkir", "Mushola", "Toilet", "Baby chair"], "pajak_persen": 10,
    "booking": { "hari": "Senin–Jumat", "min_jam_sebelum": 6, "toleransi_telat_menit": 15 }
  }
}
```
Jam buka/tutup, `wa`, dan aturan booking dibaca dari `settings` (perubahan manager langsung berlaku); nama,
alamat, dan fasilitas tetap (`api/src/config/restoran.js`). `buka_sekarang` = `jam_buka ≤ jam WIB sekarang <
jam_tutup`, sama dengan aturan daftar waiting list. `pajak_persen` = `tagihan.pajak_persen` (30 Nov), untuk catatan
"belum termasuk pajak" di menu dan pratinjau pembagian tagihan; angka tagihan tetap dihitung backend. Jawaban boleh
disimpan 60 detik (`Cache-Control`).

### `GET /settings`

```json
{
  "status": "success",
  "data": {
    "items": [
      { "kunci": "booking.maks_per_hari", "nilai": 10, "deskripsi": "Maksimal booking (grup) per hari. 0 = booking ditutup", "diubah_oleh": "Demo Manager", "updated_at": "2026-11-23T02:10:00.000Z" }
    ]
  }
}
```

### `PATCH /settings/:kunci`

```json
{ "nilai": 15 }
```

| Kunci | Aturan nilai |
|---|---|
| `restoran.jam_buka`, `restoran.jam_tutup` | `HH:MM`, tutup setelah buka |
| `restoran.wa_outlet` | Diawali `62`, 10–15 angka |
| `antrean.toleransi_panggil_menit` | 1–30 |
| `booking.jam_mulai`, `booking.jam_akhir` | `HH:MM`, di dalam jam buka |
| `booking.maks_per_hari` | 0–50 (0 = booking ditutup) |
| `booking.min_jam_sebelum` | 0–72 |
| `booking.maks_hari_ke_depan` | 1–60 |
| `booking.toleransi_telat_menit` | 5–60 |
| `dapur.batas_terlambat_menit` | 10–120 |
| `tagihan.pajak_persen` | 0–25 (0 = tanpa pajak) |

**400** dengan pesan jelas (contoh `Batas terlambat dapur harus antara 10 dan 120 menit`). **404**
`Pengaturan tidak ditemukan` (kunci baru hanya lewat seed/migration). Berlaku langsung; data lama tidak berubah.

### Analitik: data penjualan lama dari CSV

Manager meng-upload catatan penjualan lama (dari Excel) untuk analisis tim data. Usulan Devario (27 Nov),
diputuskan Juanda 28 Nov. Disimpan di tabel `analytics_imports` dan `analytics_rows` (skema bagian 14–15).

**Isi berkas CSV.** Lima kolom wajib, baris pertama = judul kolom:

| Kolom | Aturan |
|---|---|
| `tanggal` | `YYYY-MM-DD` (WIB). Tidak boleh setelah hari ini, tidak boleh lebih dari 24 bulan lalu |
| `nama_menu` | Dicocokkan dengan nama menu (huruf besar-kecil dan spasi berlebih diabaikan). Menu yang **tidak dikenal tetap disimpan** + peringatan |
| `nama_varian` | Dicocokkan dengan ukuran menu itu. Boleh kosong untuk menu yang punya `Reguler` (diisi `Reguler`). Menu yang punya Sedang/Besar wajib diisi |
| `jumlah` | Bilangan bulat 1–10000 |
| `harga_satuan` | Bilangan bulat rupiah 1–1000000, tanpa titik/koma |

- Pemisah koma atau titik koma (Excel Indonesia). BOM UTF-8 boleh. Urutan kolom bebas, judul tanpa beda huruf
  besar-kecil, kolom lain diabaikan, baris kosong dilewati. Maksimal 5 MB dan 50.000 baris data.
- Satu baris = total satu menu + ukuran pada satu tanggal.

```csv
tanggal,nama_menu,nama_varian,jumlah,harga_satuan
2026-01-03,Nasi,Reguler,12,5000
2026-01-03,Bakakak Ayam Kampung,Sedang,7,120000
2026-01-03,Lemon Tea,Es,9,15000
```

### `POST /analytics/upload`

Form upload (`multipart/form-data`), berkas di field **`berkas`**, harus `.csv`. Peran: manager.

```json
{
  "status": "success",
  "data": {
    "id": 3, "berkas": "januari-2026.csv",
    "baris_diterima": 1238, "baris_ditolak": 2, "baris_dilewati": 38,
    "tanggal_diterima": ["2026-01-01", "2026-01-02"], "tanggal_diganti": ["2026-01-02"], "tanggal_dilewati": ["2026-01-20"],
    "kesalahan_total": 2, "kesalahan": [ { "baris": 17, "pesan": "Tanggal tidak valid, format YYYY-MM-DD, contoh 2026-01-03" } ],
    "peringatan_total": 1, "peringatan": [ "Menu \"Kopi Lama\" tidak ada di daftar menu sekarang, tetap disimpan (5 baris)" ]
  }
}
```

| Field | Arti |
|---|---|
| `baris_diterima` | Baris yang tersimpan |
| `baris_ditolak` | Baris yang salah (rinciannya di `kesalahan`) |
| `baris_dilewati` | Baris benar yang **tidak disimpan** karena tanggalnya dilewati |
| `tanggal_diterima` | Tanggal yang datanya tersimpan dari berkas ini |
| `tanggal_diganti` | Bagian dari `tanggal_diterima` yang **menimpa** data upload sebelumnya |
| `tanggal_dilewati` | Tanggal yang punya baris salah → seluruh tanggal itu tidak disimpan, data lamanya tetap |
| `kesalahan` / `peringatan` | Paling banyak 50 butir; jumlah sebenarnya di `*_total`. `baris` 1 = baris pertama setelah judul |

**Aturan simpan:**
- Upload ulang tanggal yang sama **mengganti** data tanggal itu (tidak menggandakan). Tanggal lain tetap.
- Tanggal yang ada baris salahnya **dilewati seluruhnya**, supaya data lengkap tidak diganti data yang kurang.
  Manager memperbaiki berkas lalu upload ulang tanggal itu.
- Baris ganda (tanggal + menu + ukuran sama) **ditolak semua**: harganya bisa beda, tidak bisa ditebak yang benar.
- Dua upload bersamaan diproses bergiliran. Tidak ada endpoint hapus: salah upload diperbaiki dengan upload ulang.

**Pesan per baris:** `Tanggal tidak valid, …`, `Tanggal belum terjadi`, `Tanggal terlalu lama (paling lama 24
bulan ke belakang)`, `Nama menu wajib diisi`, `Varian "Jumbo" tidak ada untuk menu Nasi`, `Varian wajib diisi
untuk menu Bakakak Ayam Kampung (pilihan: Sedang, Besar)`, `Jumlah harus bilangan bulat 1 sampai 10000`,
`Harga satuan harus bilangan bulat 1 sampai 1000000, tanpa titik/koma`, `Data ganda untuk tanggal …, menu …,
varian … (baris 11, 12)`.

**Gagal seluruh berkas** (tidak ada yang disimpan):

| Kode | `message` |
|---|---|
| 400 | `Kolom wajib tidak ada: harga_satuan` · `Format CSV tidak sesuai` · `Berkas CSV kosong` · `Berkas tidak berisi baris data` · `Berkas kosong` |
| 400 | `Berkas berisi karakter yang tidak didukung. Simpan ulang dari Excel sebagai "CSV UTF-8"` (misalnya disimpan sebagai "Unicode Text") |
| 400 | `Tidak ada baris yang bisa diterima` + `errors: [{ field: "baris 17", message }]` (maks 50) |
| 400 | `Kirim berkas lewat form upload (multipart/form-data) di field "berkas"` · `Kirim tepat satu berkas di field "berkas"` |
| 413 | `Berkas melebihi 5 MB` |
| 415 | `Berkas harus berformat .csv` |

### `GET /analytics/uploads?page=1&limit=20`

Berkas yang pernah di-upload, terbaru dulu (limit maks 100). Peran: manager.

```json
{
  "status": "success",
  "data": {
    "items": [
      {
        "id": 3, "berkas": "januari-2026.csv", "diunggah_oleh": "Demo Manager", "waktu_unggah": "2026-11-27T08:15:00.000Z",
        "baris_diterima": 1238, "baris_ditolak": 2, "periode_mulai": "2026-01-01", "periode_selesai": "2026-01-31",
        "jumlah_baris": 1238, "tanggal_terisi": 30
      }
    ],
    "meta": { "page": 1, "limit": 20, "total": 4 }
  }
}
```
`baris_diterima`/`baris_ditolak` = hasil saat upload (tetap). `jumlah_baris`/`tanggal_terisi` = data dari berkas
ini yang **masih dipakai sekarang**; berkurang kalau tanggalnya diganti upload lain. `diunggah_oleh` `null` kalau
akunnya sudah dihapus.

### `GET /analytics/uploads/:id?dari=&sampai=&page=1&limit=30`

Satu upload (field sama dengan item di atas) + rincian **per tanggal**, urut tanggal. Bawaan 30 tanggal pertama
(limit maks 366). `dari`/`sampai` opsional; `dari` setelah `sampai` → **400**. Id tidak ada → **404**
`Data upload tidak ditemukan`.

```json
{
  "status": "success",
  "data": {
    "id": 3, "berkas": "januari-2026.csv", "…": "field lain sama dengan item daftar",
    "tanggal": [ { "tanggal": "2026-01-01", "jumlah_baris": 41, "total_porsi": 236, "total_penjualan": 6125000 } ],
    "meta": { "page": 1, "limit": 30, "total": 30 }
  }
}
```
`total_penjualan` = jumlah dari `jumlah × harga_satuan` (rupiah). `meta.total` = jumlah tanggal.

### `GET /dashboard/manager?tanggal=2026-11-22`

```json
{
  "status": "success",
  "data": {
    "tanggal": "2026-11-22",
    "kunjungan": { "grup": 68, "orang": 251, "rata_rata_per_grup": 3.7 },
    "antrean": { "total_daftar": 34, "duduk": 27, "dilewati": 4, "batal": 3, "rata_rata_tunggu_menit": 28 },
    "dapur": { "pesanan": 92, "rata_rata_masak_menit": 21, "terlambat": 6, "batas_terlambat_menit": 45 },
    "meja": { "okupansi_sekarang_persen": 74, "terpakai": 20, "total": 27 },
    "pendapatan_simulasi": { "total": 12450000, "qris": 7800000, "tunai": 4650000 },
    "menu_terlaris": [ { "nama": "Bakakak Ayam Kampung", "jumlah": 31 } ],
    "survei": { "jumlah": 22, "rata_rata_rating": 4.4 },
    "per_jam": [ { "jam": "12:00", "grup_datang": 14, "antrean": 11 } ]
  }
}
```
Rumus setiap angka: `docs/metrik-dashboard.md`. `tanggal` bawaan hari ini (WIB); tanggal setelah hari ini **400**.
Rata-rata tanpa data `null`. `meja` = kondisi saat ini (tidak mengikuti `tanggal`), dihitung dari meja yang
`terisi` (meja gabungan ikut). `per_jam` selalu berisi semua jam dari jam buka sampai sebelum jam tutup.

### `GET /dashboard/forecast?tanggal=2026-11-24`

Diteruskan ke `/ai/crowd-forecast` (10 detik).
```json
{ "status": "success", "data": { "tersedia": true, "sumber": "ai", "tanggal": "2026-11-24", "per_jam": [ { "jam": "12:00", "prediksi_grup": 15, "rentang": [11, 19] } ], "total_prediksi_orang": 310 } }
```
Cadangan: rata-rata hari yang sama 4 minggu terakhir. Data kurang → `tersedia: false`,
`pesan: "Data belum cukup untuk prediksi"`.

- `tanggal` bawaan besok; hanya hari ini sampai 30 hari ke depan (selain itu **400**).
- Ke AI dikirim riwayat per jam 8 minggu terakhir sampai kemarin. Jawaban AI diperiksa ulang
  (`batas_bawah ≤ prediksi_grup ≤ batas_atas`) dan hanya jam buka yang dipakai; rusak → cadangan.
- Cadangan `sumber: "cadangan"`: rata-rata minggu yang ada kunjungannya, `rentang` = terendah..tertinggi.
  Kurang dari 2 dari 4 minggu berdata = data kurang.

### `POST /dashboard/simulate`

```json
{ "tanggal": "2026-11-24", "tambah_meja": 3, "kenaikan_pengunjung_persen": 20 }
```
Diteruskan ke `/ai/simulate` (15 detik). Jawaban: `sebelum`, `sesudah`, `kesimpulan`. AI mati → 200,
`tersedia: false`, `pesan: "Layanan simulasi sedang tidak tersedia"`. Belum ada meja aktif → 200, `tersedia:
false`, `pesan: "Belum ada meja aktif untuk disimulasikan"`. Jawaban `tersedia: false` selalu berisi `tanggal`
dan `skenario`.

- `tambah_meja` bilangan bulat −27..50 (bawaan 0), `kenaikan_pengunjung_persen` −90..300 (bawaan 0), batas sama
  dengan model. Jumlah meja setelah skenario kurang dari 1 → **400**.
- Jawaban berhasil: `{ tersedia: true, sumber: "ai", tanggal, skenario, kondisi_sekarang, sebelum, sesudah,
  kesimpulan }`. `kondisi_sekarang` (dikirim ke AI): jumlah dan kapasitas meja aktif, rata-rata lama duduk dan
  orang per grup dari kunjungan selesai 28 hari terakhir (bawaan 60 menit dan 3,5 orang bila belum ada data).

---

## L. Stok porsi

Keputusan tim 1 Des (migration 013): stok **porsi per ukuran menu** yang diisi sendiri oleh resto, bukan stok bahan
dan bukan prediksi stok. Hanya ukuran yang diaktifkan stoknya yang dihitung (`stok` kosong = tanpa batas). Semua
staf boleh melihat; hanya dapur dan manager yang mengubah. **Pelanggan tidak pernah melihat angka stok.**

Tingkat peringatan (`tingkat`): sisa ≤ 15 `menipis`, ≤ 10 `rendah`, ≤ 5 `kritis`, 0 `habis`, selebihnya `aman`
(`null` kalau tidak dihitung). Stok 0 → ukuran itu otomatis `tersedia = false`; diisi lagi (`aktifkan`/`tambah`) →
`tersedia = true` (dikabarkan lewat `menu:ketersediaan`).

### `GET /stock?semua=true`

Ukuran menu yang stoknya dihitung, urut kategori lalu nama menu. `?semua=true` ikut menampilkan ukuran yang belum
dihitung (`stok: null`), untuk memilih ukuran yang mau dihitung.

```json
{
  "status": "success",
  "data": {
    "items": [
      { "menu_variant_id": 12, "menu_item_id": 5, "nama_menu": "Nila Bakar", "nama_varian": "Sedang", "kategori": "makanan",
        "stok": 8, "tingkat": "rendah", "tersedia": true }
    ],
    "ringkasan": { "dihitung": 6, "aman": 3, "menipis": 1, "rendah": 1, "kritis": 0, "habis": 1 }
  }
}
```

### `PATCH /stock/:id` (dapur, manager)

`:id` = `menu_variant_id`.

| `aksi` | Body | Hasil |
|---|---|---|
| `aktifkan` | `jumlah` 0–1000 (stok awal) | Mulai dihitung. **409** kalau sudah dihitung |
| `nonaktifkan` | — | Berhenti dihitung, `stok` kosong lagi (tanpa batas). Kalau stoknya sedang 0, ukuran itu bisa dipesan lagi; habis yang ditandai manual tidak diubah |
| `tambah` | `jumlah` 1–1000, `alasan` opsional | Stok bertambah |
| `kurangi` | `jumlah` 1–1000, `alasan` wajib (3–200) | **409** `Stok <menu> (<ukuran>) tinggal <n>` kalau melebihi sisa |
| `habiskan` | `alasan` wajib (3–200) | Langsung 0, mis. "Dagingnya busuk" |

Selain `aktifkan`: **409** `Stok ukuran menu ini belum dihitung` kalau stoknya tidak dihitung. Jawaban **200** = satu
baris seperti `GET /stock`. Setiap perubahan tercatat di riwayat.

### `GET /stock/logs?menu_variant_id=&tanggal=&page=&limit=`

Riwayat perubahan stok, terbaru di atas, dibagi per halaman (`limit` bawaan 30, maks 100).

```json
{
  "status": "success",
  "data": {
    "items": [
      { "id": 41, "waktu": "2026-12-01T03:10:00.000Z", "menu_variant_id": 12, "nama_menu": "Nila Bakar", "nama_varian": "Sedang",
        "jenis": "habiskan", "perubahan": -8, "stok_setelah": 0, "alasan": "Ikannya tidak segar", "peran": "dapur",
        "oleh": "Demo Dapur", "order_id": null }
    ],
    "meta": { "page": 1, "limit": 30, "total": 1 }
  }
}
```
`jenis`: `aktifkan` · `nonaktifkan` · `tambah` · `kurangi` · `habiskan` · `pesanan` (masuk dapur) · `batal` (stok kembali).

### Stok dan pesanan

- **Berkurang saat pesanan masuk dapur**: `POST /public/tables/:qr_token/orders`, `POST /orders`, dan
  `POST /orders/:id/confirm` (pre-order baru mengurangi stok saat dikirim ke dapur). Satu baris riwayat `pesanan`
  per ukuran.
- **Melebihi sisa → 409** `Stok beberapa menu tidak cukup`, `errors` per baris seperti menu habis. Pelanggan:
  `"<menu> tinggal sedikit, kurangi jumlahnya"` (tanpa angka). Staf: `"<menu> tinggal <n>"`. Tidak ada yang berubah.
- **Stok 0** → ukuran itu otomatis habis (`tersedia = false`, kabar `menu:ketersediaan`), pesanan berikutnya
  ditolak sebagai menu habis.
- **Menu/pesanan dibatalkan** → stok kembali (riwayat `batal`), kecuali staf mengirim `kembalikan_stok: false`.
  Pembatalan oleh pelanggan selalu mengembalikan stok. Ukuran yang habis karena stok 0 bisa dipesan lagi; habis yang
  ditandai manual tidak diubah.

## Real-time (Socket.IO)

Endpoint HTTP = frontend bertanya. Real-time = **backend memberi kabar sendiri**. Room = "grup": kabar hanya
sampai ke anggotanya.

### Bergabung ke room

**Staf (wajib login):** sambung dengan token JWT, lalu backend **otomatis** memasukkan ke room sesuai peran.
Token salah/kedaluwarsa → koneksi ditolak (`Sesi login berakhir`).

```js
const socket = io({ auth: { token: localStorage.getItem('sumping_token') } })
```

| Peran | Room |
|---|---|
| penerima_tamu | `reception` |
| waiters | `waiters` (semua waiters menerima semua pesanan, tidak dibagi area) + `reception` (30 Nov: waiters juga membuka Antrean, Meja, Booking) |
| dapur | `kitchen` |
| kasir | `cashier` |
| manager | semua room staf + `manager` |

**Pelanggan (tanpa login):** frontend otomatis `join` setelah scan/membuka link. Backend mengecek token ke
database. Pelanggan tidak melakukan apa pun selain scan QR.

```js
socket.emit('join', { tipe: 'kunjungan', token: 'k7Hq2...' }, (jawab) => {
  // { ok: true }  atau  { ok: false, message: 'Kunjungan tidak ditemukan' }
})
```

| `tipe` | Syarat | Dipakai di |
|---|---|---|
| `antrean` | Token antrean ada | Halaman status antrean |
| `kunjungan` | Token kunjungan ada | Halaman pesanan, tagihan, survei |
| `menu` | Tanpa syarat (info publik) | Tanda "Habis" di menu digital |

- `join('kitchen')` (teks biasa, cara lama) **tidak berlaku**: jawabannya `{ ok: false, message: 'Permintaan join tidak valid' }`.
  Room staf hanya didapat dari token login.
- Satu sambungan pelanggan paling banyak **5 room** antrean/kunjungan
  (`Terlalu banyak room dalam satu sambungan`). Join ulang room yang sama tidak dihitung.
- Token yang bukan acak base64url 16–100 karakter langsung dianggap tidak ditemukan.

### Sambungan ditolak atau diputus (wajib ditangani frontend)

| Kejadian | Yang diterima frontend | Yang harus dilakukan |
|---|---|---|
| Token staf tidak sah, kedaluwarsa, tanpa `exp`, atau akun nonaktif | `connect_error` dengan `err.message === 'Sesi login berakhir, silakan login kembali'` | Hapus token (`setToken(null)`), arahkan ke halaman login |
| Database bermasalah saat menyambung | `connect_error` dengan `err.message === 'Terjadi kesalahan pada server'` | Tampilkan "koneksi bermasalah", coba lagi dengan `socket.connect()` setelah beberapa detik |
| Token staf kedaluwarsa **saat sedang tersambung** (12 jam) | Event `disconnect` dengan alasan `'io server disconnect'` | Panggil `GET /auth/me`; kalau 401, arahkan ke login |

⚠️ Pada kejadian di atas, socket.io-client **tidak menyambung ulang otomatis**. Frontend yang memutuskan.

```js
socket.on('connect_error', (err) => {
  if (err.message === 'Sesi login berakhir, silakan login kembali') keHalamanLogin()
  else setTimeout(() => socket.connect(), 3000)
})
socket.on('disconnect', (alasan) => {
  if (alasan === 'io server disconnect') cekSesi() // GET /auth/me
})
```

**Kirim ke beberapa room sekaligus (backend):** `emitTo(['kitchen', 'waiters'], event, isi)` dikirim **sekali**
dengan array, supaya manager (yang ada di semua room staf) tidak menerima kabar dobel.

### Daftar event (15)

| Event | Dikirim ke | Kapan | Isi |
|---|---|---|---|
| `meja:berubah` | reception, waiters | Duduk, selesai, meja dibersihkan | Meja yang berubah (bentuk `GET /tables`) |
| `kunjungan:baru` | waiters, cashier | `POST /sessions` | Item `GET /sessions/active` |
| `kunjungan:selesai` | waiters, cashier, kunjungan | Kunjungan diselesaikan | `{ id, meja, waktu_selesai }` |
| `pelayan:dipanggil` | waiters, kunjungan | Tamu menekan "Panggil pelayan" (panggilan baru saja) | `{ id, meja, waktu_panggil }` |
| `pelayan:ditangani` | waiters, kunjungan | Waiters menandai panggilan sudah didatangi | `{ id, meja }` |
| `antrean:berubah` | reception | Daftar, dipanggil, batal panggil, duduk, hadir sebagian, dilewati, batal; pelanggan menyimpan/membatalkan pre-order | `{ aksi, antrean, urutan }`. `aksi` = `daftar` · `dipanggil` · `batal_panggil` · `duduk` · `hadir_sebagian` · `dilewati` · `batal` · `pre_order` · `pre_order_batal`. `antrean.posisi` terisi kalau masih menunggu (lainnya `null`); `urutan` = `[{ id, posisi }]` posisi terbaru SEMUA yang menunggu, untuk memperbarui setiap baris tanpa muat ulang |
| `antrean:status` | antrean (masing-masing) | Status/posisi berubah | `{ status, posisi, antrean_di_depan, estimasi_min, estimasi_max, batas_datang }` |
| `booking:berubah` | reception | Baru, dibatalkan, batal otomatis, hadir | `{ aksi, booking: { id, kode, status } }` (halaman booking mengambil ulang `GET /bookings`) |
| `booking:pengingat` | reception (penerima tamu, waiters, manager) | Booking `aktif` mulai dalam 30 menit (pengecek berkala, sekali per booking) | `{ id, kode, nama, no_hp, jumlah_orang, waktu_booking, jam, menit_lagi, link_wa }`. Layar staf hanya berbunyi kalau "Pengingat booking" dinyalakan di perangkat itu; `link_wa` = chat ke tamu dengan pesan pengingat |
| `menu:ketersediaan` | menu, waiters, kitchen | Habis / ada lagi | `{ menu_item_id, tersedia, bisa_dipesan, varian: [{ id, tersedia, bisa_dipesan }] }` |
| `stok:berubah` | reception, waiters, kitchen, cashier, manager | Stok porsi berubah (pesanan, batal, tambah/kurangi/habiskan, aktifkan) | `{ items: [ baris GET /stock ] }` |
| `stok:peringatan` | kitchen, manager | Stok turun menyentuh ≤ 5 (`kritis`) atau 0 (`habis`), sekali per lewat batas | baris `GET /stock` + `peringatan: "kritis" \| "habis"` |
| `menu:diubah` | menu, semua staf | Manager mengubah menu/ukuran (`PATCH /menu/:id`, `PATCH /menu-variants/:id`) | `{ menu_item_id, diperbarui }` → muat ulang `GET /menu` / `GET /public/menu` |
| `pesanan:baru` | kitchen, waiters | Pesanan QR / waiters / pre-order dikonfirmasi | Kartu `GET /kitchen/orders` |
| `pesanan:status` | kitchen, waiters, kunjungan | Status pesanan berubah. Ke room kunjungan **juga** saat pesanan baru masuk dapur (QR, waiters, pre-order dikirim), supaya semua HP di meja itu memuat ulang daftar pesanan | `{ id, meja, status, waktu_dimasak, waktu_siap, waktu_disajikan }` |
| `pesanan:siap` | waiters | Dapur menekan "Siap saji" | `{ id, meja, items }` (bunyi notifikasi) |
| `pesanan:item_siap` | kitchen, waiters, kunjungan | Dapur mencentang / melepas centang satu menu (revisi 8 Des) | Jawaban `PATCH /orders/:id/items/:itemId/ready` |
| `pre_order:berubah` | reception (penerima tamu, waiters, manager), kunjungan | Pre-order di meja dikirim, dibatalkan, diminta waiters, atau permintaan ditolak tamu (revisi 7 Des) | `{ id, aksi: "dikirim" | "dibatalkan" | "diminta" | "ditolak", persetujuan?, permintaan? }`; halaman mengambil ulang datanya |
| `pesanan:item_batal` | waiters, kitchen, kunjungan | Satu menu dibatalkan | `{ item, order_id, meja, alasan_batal, total_baru }`. `total_baru` = total **pesanan itu** (bukan total sementara kunjungan) |
| `tagihan:diminta` | cashier, waiters | Tagihan dibuat, atau diminta lagi setelah dibuka ulang (atur ulang pembagian hanya mengirim `tagihan:berubah`) | `{ nomor, meja, total, metode_split }` |
| `tagihan:berubah` | cashier, kunjungan | Dibayar, lunas, diatur ulang, dibuka ulang karena pesanan tambahan (`bagian: []`) | `{ nomor, meja, status, terbayar, sisa, bagian: [{ id, status }] }` |
| `survei:baru` | manager | Survei masuk | `{ rating, rating_rasa, rating_waktu_tunggu, rating_pelayanan, meja }` |

(`manager` menerima semua event staf karena ikut di semua room staf.)

### Tiga aturan

1. **Backend mengirim event setelah transaksi database selesai**, supaya tidak ada data "hantu".
2. **Event = kabar, REST = sumber kebenaran.** Event yang terlewat saat koneksi putus tidak dikirim ulang;
   setiap kali tersambung, frontend mengambil ulang data lewat REST.
   ```js
   socket.on('connect', () => muatUlangPesananDapur())          // GET /kitchen/orders
   socket.on('pesanan:baru', (pesanan) => tambahKartu(pesanan))
   ```
3. **Isi event = bentuk yang sama dengan jawaban REST**, jadi satu komponen tampilan cukup untuk keduanya.

---

## Kontrak layanan AI (`/ai/...`)

Hanya **backend** yang memanggil layanan AI. Layanan AI **tidak menyentuh database**; semua data dikirim backend.

| Aturan | Isi |
|---|---|
| Alamat | `AI_SERVICE_URL` (lokal `http://localhost:8001`) |
| Kunci | Header `X-API-Key: <AI_SERVICE_API_KEY>`. Salah → 401 |
| Arah sebaliknya | AI memanggil `GET /internal/live-status` dengan `INTERNAL_API_KEY` (kunci berbeda) |
| Format jawaban | **JSON polos** tanpa amplop `status/data`. Error memakai bawaan FastAPI `{"detail": "..."}` |
| Konfigurasi belum lengkap | **503** `{"detail": "Layanan AI belum dikonfigurasi lengkap: GROQ_API_KEY belum diisi"}` (bukan 500). Backend memakai cadangan seperti error lain; penyebabnya juga tampil di `GET /health` |
| Nama field | Bahasa Indonesia `snake_case`, sama dengan database |
| `model_versi` | Wajib di setiap jawaban (`"dummy"`, `"indobert-v1"`, …) |
| Belum ada model | Jawaban **dummy dengan bentuk yang sama**, `"model_versi": "dummy"` |
| Data pribadi | Tidak pernah dikirim (tanpa nama dan nomor HP) |
| Pemeriksaan | Backend memeriksa ulang setiap jawaban AI sebelum dipakai |

| # | Endpoint | Dipakai di | Batas waktu | Cadangan backend | Pemilik |
|---|---|---|---|---|---|
| 1 | `POST /ai/wait-time` | C. antrean | 3 dtk | Hitungan sederhana | Rayhan |
| 2 | `POST /ai/recommend` | F. rekomendasi | 3 dtk | Menu favorit PIC | Devario |
| 3 | `POST /ai/assistant/chat` | J. asisten | 10 dtk | Jawaban templat | Roy |
| 4 | `POST /ai/survey/analyze` | I. survei | 10 dtk | Coba ulang maks 3× | Daffa |
| 5 | `POST /ai/survey/summary` | I. ringkasan | 15 dtk | Statistik + komentar terendah | Roy |
| 6 | `POST /ai/crowd-forecast` | K. prediksi | 10 dtk | Rata-rata 4 minggu | Rayhan |
| 7 | `POST /ai/simulate` | K. simulasi | 15 dtk | `tersedia: false` | Devario |
| 8 | `GET /health` | Health check | 2 dtk | — | Daffa (serving) |
| 9 | `POST /ai/intent` | Dipakai asisten (internal layanan AI) | 2 dtk | Router aturan milik asisten | Daffa |
| 10 | `POST /ai/menu-review/analyze` | I. ulasan menu | 10 dtk | Coba ulang maks 3× | Daffa |

### 1. `POST /ai/wait-time`

Kirim:
```json
{
  "waktu": "2026-11-22T05:10:00.000Z", "jumlah_orang": 5, "grup_di_depan": 3, "orang_di_depan": 11,
  "meja": { "total": 27, "kosong": 0, "kosong_per_kapasitas": { "4": 0, "6": 0 } },
  "rata_rata_lama_duduk_menit": 62
}
```
Terima: `{ "estimasi_menit": 30, "estimasi_min": 25, "estimasi_max": 45, "model_versi": "dummy" }`
(syarat: semua ≥ 0, `estimasi_min ≤ estimasi_menit ≤ estimasi_max`).

### 2. `POST /ai/recommend`

Kirim:
```json
{
  "jumlah_orang": 4, "keranjang": [ { "menu_item_id": 1, "menu_variant_id": 2, "jumlah": 1 } ],
  "preferensi": ["pedas", "ikan"], "budget_per_orang": 50000, "waktu": "2026-11-22T05:40:00.000Z",
  "menu_tersedia": [ { "menu_item_id": 24, "nama": "Karedok", "kategori": "makanan", "tag": ["sayur"], "varian": [ { "id": 30, "nama": "Reguler", "harga": 20000 } ] } ]
}
```
Terima: `{ "rekomendasi": [ { "menu_item_id": 24, "menu_variant_id": 30, "alasan": "Sering dipesan bersama Bakakak", "skor": 0.87 } ], "model_versi": "dummy" }`
(id di luar `menu_tersedia` dibuang; maks 5 dipakai).

### 3. `POST /ai/assistant/chat`

Kirim:
```json
{
  "pesan": "Masih lama nggak antreannya?",
  "riwayat": [ { "peran": "pengguna", "isi": "Halo" }, { "peran": "asisten", "isi": "Halo! Ada yang bisa dibantu?" } ],
  "konteks": { "antrean": { "nomor": "A037", "status": "menunggu", "posisi": 3, "estimasi_min": 20, "estimasi_max": 35 } },
  "waktu": "2026-11-22T05:30:00.000Z"
}
```
`konteks` bisa berisi `antrean` atau `kunjungan` (`{ "meja": ["M05"], "pesanan": [ { "status": "dimasak", "menu": ["Bakakak Ayam Kampung"] } ] }`) atau kosong.

Terima: `{ "jawaban": "…", "tindakan": [ { "label": "Lihat menu", "link": "/menu" } ], "model_versi": "dummy" }`
(link di luar daftar yang diizinkan dibuang).

### 4. `POST /ai/survey/analyze`

Kirim: `{ "survey_id": 15, "rating": 4, "rating_rasa": 5, "rating_waktu_tunggu": 2, "rating_pelayanan": 4, "komentar": "…" }`

Terima: `{ "sentimen": "campuran", "kategori": ["rasa_makanan", "waktu_tunggu"], "skor_sentimen": 0.55, "model_versi": "dummy" }`

`komentar` **wajib** (1–1000 karakter); survei tanpa komentar tidak dikirim ke AI.
Sentimen dan kategori ditentukan dari **teks komentar saja**; nilai bintang dikirim sebagai konteks dan tidak
mengubah hasil.

`sentimen` ∈ `positif` / `negatif` / `campuran` (`campuran` = pujian dan keluhan dalam satu komentar).
`kategori` = topik yang dibahas komentar, minimal 1, ⊆ `rasa_makanan`, `waktu_tunggu`, `pelayanan`, `harga`,
`suasana_tempat`, `fasilitas_kebersihan`, `lokasi_akses`, `lainnya`. `model_versi` wajib berisi teks. Di luar itu
(termasuk satu kategori asing di antara yang benar) dianggap **gagal** dan dicoba ulang, tidak disimpan sebagai
`lainnya`.
Rincian definisi tiap kategori: `ml/service/docs/rancangan_analisis_survei.md`.

### 5. `POST /ai/survey/summary`

Kirim (maks 500 survei terbaru):
```json
{ "dari": "2026-11-16", "sampai": "2026-11-22", "survei": [ { "rating": 4, "rating_rasa": 5, "rating_waktu_tunggu": 2, "rating_pelayanan": 4, "komentar": "…", "sentimen": "campuran", "kategori": ["rasa_makanan", "waktu_tunggu"], "waktu": "2026-11-22T06:45:00.000Z" } ] }
```
`sentimen` dan `kategori` boleh `null` (belum dianalisis atau tanpa komentar). Keluhan dihitung dari survei
`negatif`, pujian dari survei `positif`; survei `campuran` hanya masuk hitungan sebaran sentimen.

Terima: `{ "ringkasan": "…", "poin_positif": ["…"], "poin_perbaikan": ["…"], "model_versi": "dummy" }`

### 6. `POST /ai/crowd-forecast`

Kirim (riwayat 8 minggu terakhir per jam):
```json
{ "tanggal": "2026-11-24", "riwayat": [ { "tanggal": "2026-11-17", "jam": "12:00", "grup_datang": 14, "orang_datang": 52 } ] }
```
Terima:
```json
{ "tanggal": "2026-11-24", "per_jam": [ { "jam": "12:00", "prediksi_grup": 15, "batas_bawah": 11, "batas_atas": 19 } ], "total_prediksi_orang": 310, "model_versi": "dummy" }
```
Model boleh dilatih dengan data sintetis; `riwayat` dipakai sebagai penyesuaian.

### 7. `POST /ai/simulate`

Kirim:
```json
{
  "tanggal": "2026-11-24", "skenario": { "tambah_meja": 3, "kenaikan_pengunjung_persen": 20 },
  "kondisi_sekarang": { "jumlah_meja": 27, "kapasitas_total": 120, "rata_rata_lama_duduk_menit": 62, "rata_rata_orang_per_grup": 3.7 }
}
```
Terima:
```json
{
  "sebelum": { "rata_rata_tunggu_menit": 28, "antrean_terpanjang": 14 },
  "sesudah": { "rata_rata_tunggu_menit": 19, "antrean_terpanjang": 9 },
  "kesimpulan": "Tambahan 3 meja menurunkan rata-rata tunggu sekitar 9 menit.",
  "model_versi": "dummy"
}
```

### 8. `GET /health`

Tanpa API key. Selalu **200** (dipakai healthcheck container); masalah dilaporkan di isi jawaban.
```json
{ "status": "ok", "model": { "wait_time": "dummy", "recommend": "dummy", "assistant": "siap", "survey": "dummy", "survey_summary": "siap", "intent": "dummy", "crowd_forecast": "dummy", "simulate": "dummy" } }
```
Nilai `status`: `ok`, atau `terbatas` bila konfigurasi LLM bermasalah (30 Nov, temuan K1). Saat `terbatas` ada field
`masalah_konfigurasi`, misalnya `{ "embedding": "GEMINI_EMBED_MODEL belum diisi" }`. Kunci yang mungkin: `konfigurasi`
(env tidak sah), `llm_utama`, `llm_cadangan`, `embedding`. Pemeriksaan ini hanya membangun klien, tidak memanggil LLM.
Nilai `assistant`: `siap`, `terbatas` (tetap menjawab, tetapi sebagian komponen mati), `konfigurasi_salah`, atau
`belum_terpasang`. Nilai `survey` dan `intent`: `siap` (memakai LLM, `LLM_PROVIDER` bukan mock), `konfigurasi_salah`
(LLM utama tidak bisa dibangun, endpoint menjawab 503), atau `dummy` (kata kunci).
Bila asisten gagal dimuat, ada field tambahan `catatan` berisi penyebabnya.

### 9. `POST /ai/intent`

Tidak dipanggil backend; dipakai asisten AI untuk mengenali maksud pertanyaan. Rancangan lengkap:
[`ml/service/docs/rancangan_intent.md`](../ml/service/docs/rancangan_intent.md).

Kirim: `{ "text": "Bisa booking Sabtu? Terus bakakak berapa?" }` (1–500 karakter)

Terima:
```json
{ "intents": [ { "intent": "booking", "confidence": 0.86 }, { "intent": "menu_harga", "confidence": 0.74 } ], "ambigu": false, "model_versi": "dummy" }
```

- `intents`: 1–2 item, urut dari `confidence` tertinggi (0–1). `intent` ∈ `menu_harga` / `ketersediaan_menu` /
  `status_antrean_meja` / `status_pesanan` / `info_outlet` / `booking` / `cara_pesan_bayar` / `keluhan` / `sapaan` /
  `di_luar_topik`.
- `ambigu: true` = maksud pesan tidak jelas; asisten balik bertanya.
- Asisten (sejak 4 Des 2026) memanggilnya di `http://localhost:8001/ai/intent` dengan `X-API-Key` yang sama, memakai
  intent pertama, dan memetakan 10 label ke 5 jalur jawabannya (`ml/assistant/docs/asisten_ai.md` bagian Intent).
  Error, timeout 2 detik, atau balasan di luar format ini = router aturan asisten.

### 10. `POST /ai/menu-review/analyze`

Sentimen teks ulasan satu menu (30 Nov 2026). Memakai aturan dan prompt yang **sama dengan analisis survei** (no. 4),
tetapi tanpa kategori karena menunya sudah jelas.

Kirim: `{ "review_id": 31, "nama_menu": "Bakakak Ayam Kampung", "rating": 5, "ulasan": "Ayamnya empuk, bumbunya meresap" }`

Terima: `{ "sentimen": "positif", "skor_sentimen": 0.9, "model_versi": "dummy" }`

- `ulasan` **wajib** (1–500 karakter); ulasan bintang saja tidak dikirim. `nama_menu` 1–100 karakter.
- Sentimen ditentukan dari **teks ulasan saja**; bintang hanya konteks dan tidak mengubah hasil.
- `sentimen` ∈ `positif` / `negatif` / `campuran`; `skor_sentimen` 0–1; `model_versi` wajib berisi teks. Di luar itu
  dianggap **gagal** dan dicoba ulang.
- LLM gagal atau jawabannya tidak sah → **502**; mode `mock` → dummy kata kunci (`model_versi: "dummy"`).

---

## Pengecek berkala

Tugas kecil yang berjalan di dalam server backend (bukan endpoint).

| Tugas | Jadwal | Yang dilakukan |
|---|---|---|
| Lewati antrean | Tiap 30 detik | `dipanggil` > `antrean.toleransi_panggil_menit` → `dilewati` (+ pre-order ikut batal) |
| Tutup antrean kemarin | Tiap 5 menit | Antrean **hari sebelumnya** yang masih aktif: `menunggu` → `batal`, `dipanggil` → `dilewati`, `hadir_sebagian` → `duduk` (+ pre-order ikut batal). Supaya nomor HP-nya bisa daftar lagi hari ini |
| Batal booking | Tiap 1 menit | `aktif` dan lewat jam booking + `booking.toleransi_telat_menit` → `batal_otomatis` |
| Pengingat booking | Tiap 1 menit | `aktif`, mulai dalam 30 menit, dan `waktu_diingatkan` kosong → event `booking:pengingat`, lalu `waktu_diingatkan` diisi (sekali per booking). Revisi 7 Des |
| Analisis survei ulang | Tiap 10 menit | (`gagal`, atau `menunggu` lebih dari 2 menit karena server sempat mati) dan `percobaan_analisis < 3` → kirim ulang ke AI |
| Analisis ulasan menu ulang | Tiap 10 menit | Aturan sama dengan survei, untuk `menu_reviews` |

Setiap perubahan dari pengecek berkala juga mengirim event real-time.

---

## Hal yang belum diputuskan

| Hal | Menunggu | Dampak |
|---|---|---|
| ~~Isi CSV analitik, perlu disimpan atau tidak~~ | ✅ diputuskan 28 Nov (bagian K, migration `007`) | Metrik dari data impor menyusul sebagai endpoint baru bila dibutuhkan |
| ~~Pesanan tambahan setelah tagihan dibuat~~ | ✅ diputuskan 29 Nov (bagian H) | Boleh selama belum ada bagian yang dibayar: tagihan dibuka ulang, lalu diminta lagi setelah semua disajikan |
| ~~Link QR meja permanen: orang yang pernah memindai bisa membuka kunjungan berikutnya di meja itu (lihat tagihan, konfirmasi QRIS)~~ | ✅ diputuskan 30 Nov (bagian B dan F, migration `008`) | PIN 4 angka per kunjungan dari penerima tamu; gambar QR cetakan tetap sama |
| ~~Pajak / service charge~~ | ✅ diputuskan 30 Nov: pajak 10% di atas harga, tanpa service charge (migration `011`) | `tagihan.pajak_persen` di `settings` |
| Batas `dapur.batas_terlambat_menit` (sekarang 45, asumsi) | PIC | Hanya nilai di `settings` |
| `booking.maks_hari_ke_depan` (sekarang 14, usulan) | PIC | Hanya nilai di `settings` |
| Booking di hari libur nasional (sekarang ditolak) dan tanggal libur 2027 yang masih perkiraan | PIC, SKB 2027 | `shared/data/libur-nasional.json`, dibaca API dan simulator; tanggal perkiraan ditandai `certainty: "estimated"`; cuti bersama tidak otomatis termasuk |
| Pemilik endpoint AI (tabel di atas) | Tim AI | Koreksi kolom "Pemilik" |
