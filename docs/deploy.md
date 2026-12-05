# Deploy Sumping.ai ke Server

> Penanggung jawab: Juanda Sitorus · Server: VM Linux (Azure for Students), satu server untuk semuanya
> File yang dipakai: [`docker-compose.prod.yml`](../docker-compose.prod.yml), [`Caddyfile`](../Caddyfile),
> [`.env.production.example`](../.env.production.example), `api/Dockerfile`, `web/Dockerfile`, `ml/service/Dockerfile`

## Gambaran

Semua bagian berjalan sebagai container Docker di **satu server dan satu alamat** `https://DOMAIN`:

```
Internet ──► caddy (port 80/443, HTTPS otomatis)
               ├── /             -> halaman web (React hasil build)
               ├── /api/...      -> api:3000   (backend Express)
               ├── /socket.io/   -> api:3000   (real-time)
               └── /api/v1/internal* -> 404 (khusus layanan AI, tidak dari internet)

api ──► db:5432 (PostgreSQL)      api ──► ml:8001 (layanan AI)      ml ──► api:3000/api/v1/internal/live-status
```

- Hanya **Caddy** yang membuka port ke internet (80 dan 443). `db`, `api`, dan `ml` tidak bisa dihubungi dari luar.
- Caddy mengambil sertifikat HTTPS gratis (Let's Encrypt) otomatis. Tanpa nama domain, pakai **sslip.io**:
  IP `20.1.2.3` → `DOMAIN=20-1-2-3.sslip.io`.
- Saat menyala, `api` menjalankan migration sendiri (`migrate:latest`), jadi tabel baru ikut terpasang.
- Ukuran server yang dipakai: 2 vCPU, 4 GB RAM, disk SSD 30 GB. Keempat container memakai ±250 MB RAM saat diam.

## Prasyarat server

- Ubuntu 24.04 dengan **Docker Engine + Docker Compose plugin**.
- Port **80** dan **443** (TCP, plus 443/UDP untuk HTTP/3) dibuka di firewall/NSG. Port **22** (SSH) hanya untuk
  pengelola.
- Akses baca repo GitHub privat lewat **deploy key** (kunci SSH read-only khusus server) yang dipasang Owner
  organisasi di *Settings → Deploy keys*.

## Deploy pertama kali

```bash
# 1. Ambil kode (deploy key sudah dipasang). Git LFS wajib: model ml/models/*.joblib disimpan di LFS
sudo apt-get install -y git-lfs && git lfs install
git clone git@github.com:FromZeroToGOTO/Ngariung-Jati.git sumping && cd sumping

# 2. Isi rahasia server
cp .env.production.example .env.production
nano .env.production
```

Isi `.env.production`:

| Variabel | Isi |
|---|---|
| `DOMAIN` | Contoh `20-1-2-3.sslip.io` (IP server dengan strip) |
| `POSTGRES_PASSWORD` | Acak, **hanya huruf dan angka** |
| `JWT_SECRET` | Acak, **minimal 32 karakter** |
| `AI_SERVICE_API_KEY` | Acak, minimal 32 karakter |
| `INTERNAL_API_KEY` | Acak, minimal 32 karakter, **berbeda** dari `AI_SERVICE_API_KEY` |
| `GROQ_API_KEY`, `GEMINI_API_KEY` | Kunci LLM tim (dari Roy/Daffa lewat chat pribadi) |
| `GEMINI_MODEL`, `GEMINI_EMBED_MODEL` | Biarkan seperti contoh (`gemini-3.5-flash-lite`, `gemini-embedding-2`). **Wajib ada bila `GEMINI_API_KEY` diisi**: cadangan Gemini dan embedding asisten. Sebelum 30 Nov, keduanya tidak diteruskan compose sehingga semua fitur LLM diam-diam memakai cadangan (temuan K1) |
| `SEED_DEMO_PASSWORD` | Password akun demo server, **kuat** (bukan password laptop) |

Buat nilai acak dengan:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
# atau tanpa Node:  openssl rand -hex 32
```

Server **menolak menyala** kalau `JWT_SECRET`, `AI_SERVICE_API_KEY`, atau `INTERNAL_API_KEY` kurang dari
32 karakter, masih nilai contoh, atau kedua kunci AI sama (lihat `docker compose logs api`).

```bash
# 3. Rakit dan nyalakan semua container
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build

# 4. Isi data awal SEKALI (5 akun demo, pengaturan, 27 meja, 53 menu)
docker compose -f docker-compose.prod.yml --env-file .env.production run --rm -e NODE_ENV=demo api \
  node ./node_modules/knex/bin/cli.js seed:run
```

⚠️ Seed **menghapus semua data** dan membuat ulang QR meja. Jalankan hanya sekali di awal, atau saat memang ingin
mengosongkan server demo. Seed ditolak saat `NODE_ENV=production`, karena itu dijalankan dengan `NODE_ENV=demo`.

## Cek setelah deploy

| Cek | Cara | Hasil yang benar |
|---|---|---|
| Container | `docker compose -f docker-compose.prod.yml ps` | `db`, `api`, `ml` **healthy**, `caddy` running |
| Backend | buka `https://DOMAIN/api/v1/health` | `"database": "up"` |
| Web | buka `https://DOMAIN` | Halaman depan tampil, gembok HTTPS |
| Cache web | `curl -sI https://DOMAIN/` lalu `curl -sI https://DOMAIN/assets/tidak-ada.js` | Halaman: `Cache-Control: no-cache`. File aset yang tidak ada: **404** (bukan halaman web) |
| Login | `https://DOMAIN/login` dengan `manager1` | Masuk ke dashboard |
| Real-time | buka `/dapur` dan `/waiters` di dua perangkat, buat pesanan | Muncul tanpa muat ulang |
| Konfigurasi AI | `docker compose -f docker-compose.prod.yml exec ml python -c "import urllib.request,json;print(json.load(urllib.request.urlopen('http://localhost:8001/health')))"` | `"status": "ok"`. Kalau `"terbatas"`, `masalah_konfigurasi` menyebut env yang kurang |
| AI | chat asisten di halaman depan | `sumber: "ai"`; kalau `cadangan`, cek `docker compose logs ml` (kunci LLM) |
| Internal tertutup | buka `https://DOMAIN/api/v1/internal/live-status` | **404** |
| QR meja | `/manager/qr-meja` | Link berawalan `https://DOMAIN/m/...` |

## Memperbarui server

```bash
cd sumping
git pull
git lfs pull   # model ml/models/*.joblib; tanpa ini image berisi pointer LFS dan model memakai cadangan
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
```

Cek model data science setelah memperbarui: perintah baris "Konfigurasi AI" di tabel cek di atas harus menulis
`crowd_forecast: rayhan-crowd-v1`. Bila tertulis `cadangan-riwayat`, file LFS belum ter-pull. `wait_time` memang
masih `cadangan-rumus`: model estimasi tunggu belum disalin ke image sampai hasilnya diperbaiki (lihat
`ml/service/Dockerfile`).

Data tetap aman: database, sertifikat HTTPS, dan index asisten AI disimpan di volume Docker
(`db-data`, `caddy-data`, `ml-storage`). Migration baru otomatis dijalankan saat `api` menyala.
**Jangan** menjalankan seed lagi kecuali memang ingin mengosongkan data.

Tab yang masih terbuka (mis. tablet dapur) tidak perlu di-refresh manual. Saat staf pindah halaman dan file halaman
versi lama sudah tidak ada, web memuat ulang dirinya sekali secara otomatis. Ini bergantung pada aturan cache di
`Caddyfile`: `index.html` selalu dicek ulang ke server (`no-cache`), dan file `/assets` yang tidak ada dijawab 404,
bukan `index.html`.

## Uji beban setelah deploy

Ukur "pesanan tampil di Kitchen Display < 5 detik" dan kapasitas server dengan skrip uji beban, mengikuti
[`uji-beban.md`](uji-beban.md) bagian "Di server Azure". Jalankan di luar jam demo.

## Perintah berguna

```bash
C="docker compose -f docker-compose.prod.yml --env-file .env.production"
$C logs -f api               # log backend (ml, caddy, db juga bisa)
$C restart api               # nyalakan ulang satu layanan
$C exec db pg_dump -U sumping sumping > cadangan-$(date +%F).sql   # cadangan database
$C down                      # matikan semua (data tetap ada di volume)
```

## Mencoba di laptop

Compose production bisa dicoba di laptop dengan `DOMAIN=localhost`. Kalau port 80/443 sudah dipakai program lain,
tambahkan `HTTP_PORT=8080` dan `HTTPS_PORT=8443` di `.env.production`, lalu buka `https://localhost:8443`.
Browser memberi peringatan sertifikat lokal Caddy; itu normal.

## Keamanan

- `.env.production` **tidak pernah di-commit** dan tidak dikirim ke grup. Kunci dibagikan lewat chat pribadi.
- Password akun demo server berbeda dari laptop dan kuat, karena server terbuka di internet.
- `TRUST_PROXY=1` (sudah di compose): backend membaca IP pengguna asli dari Caddy, sehingga batas login per IP
  bekerja dan header IP palsu tidak berpengaruh.
- Hasil uji keamanan: [`uji-keamanan.md`](uji-keamanan.md).
