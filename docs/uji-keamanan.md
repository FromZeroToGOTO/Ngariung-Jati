# Uji Keamanan Backend Sumping.ai

> Penanggung jawab: Juanda Sitorus · Uji pertama 28 November 2026, diulang 29 November dan **4 Desember 2026**
> (commit `d0e4da9`, setelah PIN meja, panggil pelayan, buka ulang tagihan, pajak, hapus menu oleh pelanggan, stok
> porsi, dan akses waiters masuk).
> Cakupan: semua endpoint `/api/v1` (**80 endpoint** di kode) dan Socket.IO. Uji dijalankan ke server lokal
> dengan database pengembang; data asli tidak diubah (uji fitur membuat kunjungan uji lalu membersihkannya).

## Ringkasan

| Bagian | Yang diuji | Hasil |
|---|---|---|
| Review kode | 36 endpoint pertama (28 Nov) + perubahan backend 30 Nov–1 Des (stok, hapus menu, pajak, akses waiters) | 0 wajib diperbaiki; temuan 28 Nov sudah diperbaiki |
| 1. Hak akses | 80 endpoint × 6 cara masuk (tanpa login + 5 peran) = 480 percobaan, dicocokkan dengan tabel akses [kontrak API](kontrak-api.md#2-daftar-semua-endpoint) | ✅ 80/80 sesuai |
| 2. Input aneh | 3.371 kiriman ke semua endpoint | ✅ 0 error 500 |
| 3. Token login | 16 serangan token | ✅ 16/16 ditolak |
| 4. Pengaturan server | header keamanan, CORS, batas ukuran, batas percobaan, kunci internal | ✅ 14/14 |
| 5. Paket pihak ketiga | `npm audit` | ✅ 1 celah `ws` (tinggi) **diperbaiki**; sisa 2 catatan lama tidak terpakai |
| 6. Fitur baru, diuji langsung | PIN meja, panggil pelayan, stok porsi, hapus menu oleh pelanggan | ✅ 50/50 |

Seluruh tes otomatis backend lulus: **374 tes** (`cd api && npm test`).

---

## 1. Hak akses

Setiap endpoint dipanggil tanpa login dan dengan token tiap peran (`penerima_tamu`, `waiters`, `dapur`, `kasir`,
`manager`), lalu dibandingkan dengan kolom **Akses** kontrak:

- Endpoint staf tanpa login → **401**; peran yang tidak tercantum → **403**; peran yang tercantum dan `manager`
  → tidak pernah 401/403.
- Endpoint publik (`/public/...`) tidak pernah meminta login.
- `GET /internal/live-status` menolak token staf apa pun (hanya kunci `X-API-Key`).

Hasil: **80/80 sesuai**, termasuk kelompok baru **L (stok)**: lihat stok untuk semua staf, ubah stok hanya dapur dan
manager; panggilan pelayan (waiters); dan akses waiters yang ditambahkan 30 Nov (antrean, booking, mendudukkan tamu,
saran meja, menyelesaikan kunjungan). Hak akses juga dijaga tes otomatis `api/test/akses.test.js` dan tes per fitur.

## 2. Input aneh

Dikirim ke setiap endpoint (sebagai manager untuk endpoint staf):

| Jenis | Contoh |
|---|---|
| Id di alamat | `-1`, `0`, `1.5`, `abc`, `99999999999999999999999`, `1e3`, `1'--`, 3.000 huruf |
| Token di alamat | `'--`, 5.000 huruf, `..%2F..%2Fetc`, karakter arah teks, `__proto__`, `constructor` |
| Query | semua nama field diisi `-1`, `1.5`, `abc`, `2026-02-30`, 5.000 huruf, `'--`, angka 20 digit; field ganda (jadi array) |
| Isi JSON utuh | `[]`, `"teks"`, `123`, `null`, `true`, `__proto__` / `constructor.prototype` |
| Setiap field (78 nama field) | angka negatif/pecahan/raksasa, SQL injection, teks kosong/spasi/20.000 huruf, array, objek, `null`, tanggal mustahil, emoji, `<script>`, `../../etc/passwd`, `%00`, `NaN` |
| Bersarang | `items[]`, `bagian[]`, `table_ids[]`, `riwayat[]`, `konteks` diisi nilai di atas |

Hasil: **0 jawaban 500, tidak ada yang macet**. Alamat di atas 16 KB dijawab **431** oleh Node.js (batas header
bawaan) dan koneksi alamat raksasa diputus; server tetap berjalan.

**Temuan dari review kode yang sudah diperbaiki (28 Nov):**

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
| **Tanpa waktu kedaluwarsa (`exp`)** | ❌ dulu **200** → ✅ sekarang **401** (diperbaiki 28 Nov, `api/src/services/auth.service.js`) |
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

**Batas percobaan (429)** lengkap di [kontrak API](kontrak-api.md#batas-percobaan-429). Token asal-asalan tidak
dihitung pembatas, sehingga tidak bisa dipakai memenuhi memori server.

## 5. Paket pihak ketiga (`npm audit`)

| Bagian | Hasil |
|---|---|
| `api`: `ws` 8.21.3 (dipakai Socket.IO) | ❌ **tinggi** ([GHSA-37g9-w4hg-h9qr](https://github.com/advisories/GHSA-37g9-w4hg-h9qr): memori server bisa dihabiskan lewat balasan *pong* tanpa batas) → ✅ **diperbaiki 4 Des**: `ws` 8.23.1 di `api/package-lock.json`, tanpa perubahan kode; 374 tes lulus. `ws` 8.21.3 yang tersisa hanya milik `socket.io-client` di tes (bukan server) |
| `web`: `ws` lewat `socket.io-client` | Tidak berlaku: di browser `socket.io-client` memakai WebSocket bawaan browser, `ws` tidak ikut dibundel. Saran perbaikan otomatis (turun ke `socket.io-client` 4.2.0) justru lebih berisiko, jadi dibiarkan |
| `api`: `uuid < 11.1.1` lewat `exceljs` (laporan Excel) | Tingkat sedang, **tidak terpakai**: celahnya hanya pada `v3`/`v5`/`v6` dengan argumen buffer; `exceljs` hanya memakai `v4()` tanpa buffer. Perbaikan otomatis menurunkan versi `exceljs`, jadi dibiarkan |

Paket untuk upload analitik memakai versi aman: `multer` 2.x dan `csv-parse` 7.x (versi 6 punya catatan
prototype pollution).

## 6. Fitur baru, diuji langsung (4 Des)

Diuji ke server lokal dengan skrip yang membuat kunjungan uji di meja kosong, lalu membersihkannya.

**PIN meja dan panggil pelayan (25/25)**

| Pemeriksaan | Hasil |
|---|---|
| Mendudukkan tamu memberi PIN 4 angka; PIN benar → token kunjungan | ✅ |
| Halaman meja publik (`GET /public/tables/:qr_token`) tidak membocorkan PIN atau token kunjungan | ✅ |
| PIN salah: 5 percobaan per perangkat per meja lalu **429** (juga 20 per meja per 10 menit); header IP palsu tidak membuka batas | ✅ |
| PIN 3 angka, 5 angka, huruf, angka (bukan teks), berspasi → 400 | ✅ |
| Pesan lewat QR tanpa token kunjungan → 403 | ✅ |
| PIN lama tidak membuka meja setelah kunjungan selesai; kunjungan baru = PIN dan token baru | ✅ |
| Panggil pelayan: panggilan pertama 201, berikutnya 200 (tidak dobel), lalu 429; 5 panggilan serentak tetap tercatat satu | ✅ |
| Hanya waiters (dan manager) yang menandai "Sudah didatangi"; token palsu atau kunjungan selesai ditolak | ✅ |

**Stok porsi dan hapus menu oleh pelanggan (25/25)**

| Pemeriksaan | Hasil |
|---|---|
| Waiters tidak boleh mengubah stok (403); jumlah negatif, pecahan, raksasa, aksi asing → 400; kurangi tanpa alasan → 400 | ✅ |
| Kurangi melebihi sisa → 409, stok tidak pernah minus (juga dijaga `CHECK (stok >= 0)` di database) | ✅ |
| **Dua meja memesan porsi terakhir bersamaan**: tepat satu 201, satu 409; stok jadi 0 dan ukuran otomatis habis | ✅ |
| Pesan ke pelanggan tidak membocorkan angka stok ("… sedang habis"); staf melihat angkanya | ✅ |
| Meja lain tidak bisa menghapus menu meja ini (404); menu bukan milik pesanan → 404; alasan di luar pilihan → 400 | ✅ |
| Pelanggan menghapus menunya sendiri selama belum dimasak; stok kembali dan menu bisa dipesan lagi; dua kali → 409 | ✅ |
| Sudah dimasak: pelanggan ditolak (409, diminta memanggil pelayan) | ✅ |
| Staf membatalkan dengan `kembalikan_stok: false` → stok tidak kembali | ✅ |
| Setiap perubahan tercatat di riwayat stok (siapa, kapan, berapa, alasan) | ✅ |

**Dari review kode:** pesanan dan pembatalan mengunci baris ukuran menu **berurutan id** (`kunciUkuranMenu`), jadi
pesanan bersamaan bergiliran tanpa saling menunggu (deadlock). Menu yang dihapus setelah tagihan dibuat membuka ulang
tagihan selama belum ada yang dibayar; sudah dibayar sebagian atau lunas → 409. Pajak (keputusan PIC 30 Nov):
jumlah semua bagian pembayaran selalu sama dengan total, termasuk bagi rata dan per menu.

---

## Risiko yang masih ada

| Risiko | Keterangan | Status |
|---|---|---|
| Batas percobaan disimpan di memori | Hitungan 429 hilang saat server restart. Cukup untuk satu server | Diterima |
| PIN meja bisa sengaja dikunci | Orang yang memotret QR meja bisa salah PIN berkali-kali, sehingga tamu asli di meja itu tertahan 429 sampai 10 menit. Tamu tetap bisa memesan lewat waiters | Diterima (kecil) |
| Batal menu yang sudah disajikan | Stok kembali secara bawaan (keputusan tim 1 Des: makanan biasanya diberikan ke tamu lain). Kalau makanannya sudah dimakan, staf perlu memilih "jangan kembalikan stok" | Diterima, ingatkan dapur |

**Risiko lama yang sudah selesai:**

| Risiko (29 Nov) | Penyelesaian |
|---|---|
| Link QR meja berlaku selamanya: orang yang pernah memindai bisa membuka kunjungan berikutnya | PIN kunjungan (30 Nov): QR hanya menunjukkan meja; membuka kunjungan butuh PIN baru dari staf |
| Batas daftar antrean per IP membuat pelanggan satu Wi-Fi terkena 429 bersama | 29 Nov: 5 kali per 10 menit **per nomor HP** + 50 per IP |

## Cara mengulang uji

1. Jalankan database dan backend (`README.md`), isi data demo (`npm run seed`).
2. Tes otomatis: `cd api && npm test` (374 tes, termasuk hak akses, token, input aneh, stok, dan konfigurasi
   production).
3. Uji menyeluruh hak akses, input aneh, token, dan fitur dijalankan dengan skrip Juanda terhadap server lokal;
   hasil di atas. Ulangi sebelum demo dan setelah perubahan besar.
4. `npm audit --omit=dev` di `api` dan `web`.
