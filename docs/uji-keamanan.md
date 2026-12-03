# Uji Keamanan Backend Sumping.ai

> Penanggung jawab: Juanda Sitorus · Tanggal uji: 28 November 2026, diulang 29 November 2026 setelah endpoint
> ubah menu, pre-order, dan booking masuk (commit `4fe171b`)
> Cakupan: semua endpoint `/api/v1` (68 endpoint di kode) dan Socket.IO. Uji dijalankan ke server lokal
> dengan database pengembang; data asli tidak diubah (hanya id dan token yang tidak ada).

## Ringkasan

| Bagian | Yang diuji | Hasil |
|---|---|---|
| Review kode | 36 endpoint (pesanan, dapur, menu, tagihan, pembayaran, laporan Excel, sesi, meja, QR, survei, dashboard, AI), dibagi 4 kelompok | 0 wajib diperbaiki, 5 sebaiknya diperbaiki, 8 kecil → semua sudah diperbaiki kecuali 1 keputusan tim |
| 1. Hak akses | 68 endpoint × 6 cara masuk (tanpa login + 5 peran) = 408 percobaan, dicocokkan dengan tabel akses [kontrak API](kontrak-api.md#2-daftar-semua-endpoint) | ✅ semua sesuai |
| 2. Input aneh | 2.779 kiriman ke semua endpoint | ✅ 0 error 500 |
| 3. Token login | 16 serangan token | ✅ setelah 1 perbaikan |
| 4. Pengaturan server | header keamanan, CORS, batas ukuran, batas percobaan, kunci internal | ✅ 14 dari 14 |
| 5. Paket pihak ketiga | `npm audit` | ✅ web 0; api 2 catatan tidak terpakai |

Seluruh tes otomatis backend lulus: **326 tes** (`cd api && npm test`).

---

## 1. Hak akses

Setiap endpoint dipanggil tanpa login dan dengan token tiap peran (`penerima_tamu`, `waiters`, `dapur`, `kasir`,
`manager`), lalu dibandingkan dengan kolom **Akses** kontrak:

- Endpoint staf tanpa login → **401**; peran yang tidak tercantum → **403**; peran yang tercantum dan `manager`
  → tidak pernah 401/403.
- Endpoint publik (`/public/...`) tidak pernah meminta login.
- `GET /internal/live-status` menolak token staf apa pun (hanya kunci `X-API-Key`).

Hasil: **68/68 sesuai** (termasuk 4 endpoint staf booking: penerima tamu + manager, dan endpoint publik booking/pre-order tanpa login). Hak akses juga dijaga tes otomatis `api/test/akses.test.js` dan tes per fitur.

## 2. Input aneh

Dikirim ke setiap endpoint (sebagai manager untuk endpoint staf):

| Jenis | Contoh |
|---|---|
| Id di alamat | `-1`, `0`, `1.5`, `abc`, `99999999999999999999999`, `1e3`, `1'--`, 3.000 huruf |
| Token di alamat | `'--`, 5.000 huruf, `..%2F..%2Fetc`, karakter arah teks, `__proto__`, `constructor` |
| Query | semua nama field diisi `-1`, `1.5`, `abc`, `2026-02-30`, 5.000 huruf, `'--`, angka 20 digit; field ganda (jadi array) |
| Isi JSON utuh | `[]`, `"teks"`, `123`, `null`, `true`, `__proto__` / `constructor.prototype` |
| Setiap field | angka negatif/pecahan/raksasa, SQL injection, teks kosong/spasi/20.000 huruf, array, objek, `null`, tanggal mustahil, emoji, `<script>`, `../../etc/passwd`, `%00`, `NaN` |
| Bersarang | `items[]`, `bagian[]`, `table_ids[]`, `riwayat[]`, `konteks` diisi nilai di atas |

Hasil: **0 jawaban 500, tidak ada yang macet**. Alamat di atas 16 KB dijawab **431** oleh Node.js (batas header
bawaan) dan koneksi alamat raksasa diputus; server tetap berjalan.

**Temuan dari review kode yang sudah diperbaiki:**

| Temuan | Perbaikan |
|---|---|
| Karakter NUL (`\u0000`) di catatan pesanan, alasan batal, pencarian menu publik (`/public/menu?cari=%00`, tanpa login), dan CSV analitik membuat PostgreSQL error → **500** | Penjaga di pintu masuk server (`api/src/middlewares/tolak-karakter-nul.js`) menolak NUL di alamat, query, dan JSON dengan **400** untuk semua endpoint; CSV diperiksa terpisah |
| Alasan batal berisi 2 emoji lolos validasi (Joi menghitung unit UTF-16) lalu ditolak database (`char_length`) → **500** | Panjang dihitung per karakter seperti database |

## 3. Token login

| Serangan | Hasil |
|---|---|
| Tanpa header / tanpa kata `Bearer` / token sampah / token 15.000 huruf | 401 |
| `alg: none` (tanpa tanda tangan) | 401 |
| Isi diubah (peran jadi `manager`) dengan tanda tangan lama | 401 |
| Ditandatangani secret lain | 401 |
| Algoritma lain (HS512) dengan secret benar | 401 |
| Kedaluwarsa | 401 |
| **Tanpa waktu kedaluwarsa (`exp`)** | ❌ dulu **200** → ✅ sekarang **401** (diperbaiki `api/src/services/auth.service.js`) |
| `sub` akun yang tidak ada / bukan angka | 401 |
| Token kasir dengan klaim peran `manager` (seandainya secret bocor) | 403: peran selalu dibaca ulang dari database |
| Akun dinonaktifkan manager | token lamanya langsung 401 |
| Login: username salah vs password salah | pesan dan kode sama (`401 Username atau password salah`), waktu jawaban disamakan dengan hash palsu |

Socket.IO memakai aturan yang sama (`api/test/realtime.test.js`), termasuk memutus sambungan staf saat token
kedaluwarsa.

## 4. Pengaturan server

| Pemeriksaan | Hasil |
|---|---|
| `X-Powered-By` disembunyikan; `X-Content-Type-Options: nosniff`; `X-Frame-Options`; `Content-Security-Policy` (helmet) | ✅ |
| CORS hanya untuk alamat web sendiri (`CORS_ORIGIN`), situs lain tidak diberi izin | ✅ |
| Kiriman JSON > 1 MB → 413; JSON rusak → 400; bukan JSON → 400 | ✅ |
| Halaman tidak ada → 404 tanpa jejak error (stack trace) | ✅ |
| Login salah 5 kali → 429 dan terkunci 15 menit; header `X-Forwarded-For` palsu tidak mengakali batas | ✅ |
| `/internal/live-status`: tanpa kunci / kunci salah → 401, kunci benar → 200; diblokir dari internet oleh Caddy | ✅ |

**Dijaga saat server menyala di production** (`api/src/config/env.js`, tes `api/test/env.test.js`):
`JWT_SECRET`, `AI_SERVICE_API_KEY`, dan `INTERNAL_API_KEY` minimal 32 karakter acak dan bukan nilai contoh;
`INTERNAL_API_KEY` ≠ `AI_SERVICE_API_KEY`; `TRUST_PROXY` harus angka (bukan `true`).

**Batas percobaan (429)** lengkap di [kontrak API](kontrak-api.md#batas-percobaan-429), termasuk yang ditambahkan
dari review: atur ulang tagihan dari HP 10 kali per menit per kunjungan. Token asal-asalan tidak dihitung pembatas,
sehingga tidak bisa dipakai memenuhi memori server.

## 5. Paket pihak ketiga (`npm audit`)

| Bagian | Hasil |
|---|---|
| `web` | 0 masalah |
| `api` | 2 catatan tingkat sedang: `uuid < 11.1.1` lewat `exceljs` (laporan Excel). Celahnya hanya pada `v3`/`v5`/`v6` dengan argumen buffer; `exceljs` hanya memakai `v4()` tanpa buffer → **tidak terpakai**. Perbaikan otomatis justru menurunkan versi `exceljs`, jadi dibiarkan |

Paket baru untuk upload analitik memakai versi aman: `multer` 2.x dan `csv-parse` 7.x (versi 6 punya catatan
prototype pollution).

---

## Risiko yang masih ada

| Risiko | Keterangan | Status |
|---|---|---|
| Link QR meja berlaku selamanya | Orang yang pernah memindai QR meja bisa membuka kunjungan berikutnya di meja itu (lihat tagihan, menekan konfirmasi QRIS simulasi). Pembayaran hanya simulasi, jadi tidak ada uang sungguhan | Menunggu keputusan tim ([kontrak: Hal yang belum diputuskan](kontrak-api.md#hal-yang-belum-diputuskan)) |
| Batas percobaan disimpan di memori | Hitungan 429 hilang saat server restart. Cukup untuk satu server | Diterima |
| Batas daftar antrean per IP | Banyak pelanggan di satu Wi-Fi restoran bisa terkena 429 bersama (pelanggan ke-6 dalam 10 menit) | Menunggu perbaikan Farrel (usul: hitung per nomor HP) |

## Cara mengulang uji

1. Jalankan database dan backend (`README.md`), isi data demo (`npm run seed`).
2. Tes otomatis: `cd api && npm test` (326 tes, termasuk hak akses, token, input aneh, dan konfigurasi production).
3. Uji menyeluruh hak akses dan input aneh dijalankan dengan skrip Juanda terhadap server lokal; hasil di atas.
   Ulangi sebelum demo dan setelah perubahan besar.
