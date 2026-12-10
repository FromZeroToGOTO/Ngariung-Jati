# Sumping.ai

Ekosistem restoran cerdas berbasis AI untuk **Warung Pengkolan Jati Cabang 2**: waiting list digital,
pemesanan lewat QR meja, Kitchen Display, tagihan (split bill & QRIS simulasi), survei kepuasan,
dan asisten AI. Capstone Asah 2026 — Tim **A26-CS156**.

https://sumpingai.malaysiawest.cloudapp.azure.com/

## Struktur monorepo

| Folder | Isi | Stack |
|---|---|---|
| `web/` | Aplikasi web pelanggan & 5 peran staf | React + Vite, Axios, Socket.IO client |
| `api/` | Backend REST `/api/v1` + real-time | Node.js + Express 5, Knex, PostgreSQL, Joi, JWT, Socket.IO |
| `ml/`  | Layanan AI (model, asisten RAG, survei) | Python + FastAPI |

Aturan arsitektur: **web hanya bicara dengan api**, dan **api satu-satunya pemanggil ml** (REST + API key).

## Menjalankan di laptop

Prasyarat: Node.js **22.9+**, Docker Desktop.

```bash
# 1. Database (PostgreSQL di port 5434)
docker compose up -d

# 2. Backend
cd api
cp .env.example .env        # lalu isi JWT_SECRET (string acak) dan SEED_DEMO_PASSWORD
                            # (min. 8 karakter; password demo dibagikan lewat chat pribadi)
npm install
npm run migrate             # buat 15 tabel
npm run seed                # isi 5 akun demo, 11 pengaturan, 27 meja, 53 menu
npm run dev                 # cek: http://localhost:3000/api/v1/health

# 3. Frontend (terminal lain)
cd web
npm install
npm run dev                 # http://localhost:5173
```

⚠️ `npm run seed` **menghapus semua data** lalu mengisi ulang data awal, dan membuat ulang `qr_token`
meja (QR yang sudah dicetak tidak berlaku lagi). Hanya untuk laptop/demo; ditolak saat `NODE_ENV=production`.

Melihat isi database di pgAdmin: host `localhost`, port **5434**, database/username/password `sumping`.

Akun demo: `penerima1`, `waiters1`, `dapur1`, `kasir1`, `manager1` (password = `SEED_DEMO_PASSWORD`).

## Dokumentasi

| Dokumen | Isi |
|---|---|
| [`docs/kontrak-api.md`](docs/kontrak-api.md) | Semua endpoint `/api/v1`, bentuk JSON, hak akses, event real-time, kontrak layanan AI |
| [`docs/skema-database.md`](docs/skema-database.md) | 15 tabel database, kolom, dan aturannya |
| [`docs/metrik-dashboard.md`](docs/metrik-dashboard.md) | Rumus setiap angka di dashboard manager |
| [`docs/uji-keamanan.md`](docs/uji-keamanan.md) | Hasil review kode dan uji keamanan backend |
| [`docs/uji-beban.md`](docs/uji-beban.md) | Uji beban: pesanan sampai di Kitchen Display < 5 detik, kapasitas server |
| [`docs/deploy.md`](docs/deploy.md) | Cara memasang Sumping.ai di server (Docker + HTTPS) |
| [`docs/info-pic.md`](docs/info-pic.md) | Jawaban PIC: jam operasional, jam padat, ukuran rombongan, lama masak, best seller (acuan model dan data demo) |

## Alur kerja Git

Tim memakai **satu branch `main`** saja (tanpa branch fitur dan Pull Request).

1. Selalu `git pull --rebase` sebelum mulai bekerja dan sebelum push.
2. Commit kecil dengan pesan jelas, misal `feat(api): endpoint login per peran`.
3. Pastikan `npm test` (api) dan `npm run lint` (web) lulus sebelum push, lalu cek CI tetap hijau setelah push.
   `npm test` memakai database terpisah `sumping_test` (dibuat dan di-migrate otomatis di Postgres Docker yang
   sama), jadi data dev di database `sumping` tidak berubah.
4. Migration yang sudah di-push **tidak diedit lagi**; perubahan tabel dibuat sebagai migration baru.
5. **Jangan pernah commit `.env`, API key, atau data pribadi.** Hanya data dummy/sintetis.

## Tim

| Nama | Path | Fokus |
|---|---|---|
| Juanda Sitorus | AI Full-Stack | Backend, database, login, pesanan, Kitchen Display, tagihan, deploy |
| Berlianditya Farrel Bhagaskara | AI Full-Stack | UI, waiting list, antrean, meja, QR meja, WhatsApp |
| Rayhan Khadafi | Data Science | Simulator antrean, estimasi waktu tunggu, prediksi kepadatan |
| M. Devario Arezky | Data Science | Data menu & pesanan, rekomendasi menu, dashboard analitik |
| Roy Aldonit Zidomi | Gen AI | Asisten RAG, guardrail, ringkasan survei |
| Daffa Kyanfaiza Hidayatullah | Gen AI | Layanan API AI (FastAPI), intent, klasifikasi survei |
