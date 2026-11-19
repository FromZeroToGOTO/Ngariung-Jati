# Sumping.ai

Ekosistem restoran cerdas berbasis AI untuk **Warung Pengkolan Jati Cabang 2**: waiting list digital,
pemesanan lewat QR meja, Kitchen Display, tagihan (split bill & QRIS simulasi), survei kepuasan,
dan asisten AI. Capstone Asah 2026 — Tim **A26-CS156**.

## Struktur monorepo

| Folder | Isi | Stack |
|---|---|---|
| `web/` | Aplikasi web pelanggan & 5 peran staf | React + Vite, Axios, Socket.IO client |
| `api/` | Backend REST `/api/v1` + real-time | Node.js + Express 5, Knex, PostgreSQL, Joi, JWT, Socket.IO |
| `ml/`  | Layanan AI (model, asisten RAG, survei) | Python + FastAPI |

Aturan arsitektur: **web hanya bicara dengan api**, dan **api satu-satunya pemanggil ml** (REST + API key).

## Menjalankan di laptop

Prasyarat: Node.js 22+, Docker Desktop.

```bash
# 1. Database (PostgreSQL di port 5434)
docker compose up -d

# 2. Backend
cd api
cp .env.example .env        # lalu isi JWT_SECRET dengan string acak
npm install
npm run migrate
npm run dev                 # cek: http://localhost:3000/api/v1/health

# 3. Frontend (terminal lain)
cd web
npm install
npm run dev                 # http://localhost:5173
```

## Alur kerja Git

1. Jangan push langsung ke `main`. Buat branch: `feat/<fitur>`, `fix/<masalah>`, `docs/<topik>`.
2. Commit kecil dengan pesan jelas, misal `feat(api): endpoint login per peran`.
3. Buka **Pull Request** ke `main`; CI harus hijau dan minimal 1 anggota me-review.
4. **Jangan pernah commit `.env`, API key, atau data pribadi.** Hanya data dummy/sintetis.

## Tim

| Nama | Path | Fokus |
|---|---|---|
| Juanda Sitorus | AI Full-Stack | Backend, database, login, pesanan, Kitchen Display, tagihan, deploy |
| Berlianditya Farrel Bhagaskara | AI Full-Stack | UI, waiting list, antrean, meja, QR meja, WhatsApp |
| Rayhan Khadafi | Data Science | Simulator antrean, estimasi waktu tunggu, prediksi kepadatan |
| M. Devario Arezky | Data Science | Data menu & pesanan, rekomendasi menu, dashboard analitik |
| Roy Aldonit Zidomi | Gen AI | Asisten RAG, guardrail, ringkasan survei |
| Daffa Kyanfaiza Hidayatullah | Gen AI | Layanan API AI (FastAPI), intent, klasifikasi survei |
