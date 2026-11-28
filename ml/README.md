# ml/ — Layanan AI Sumping.ai (FastAPI)

Pemilik: Daffa (serving), Roy (asisten & fitur generatif), Rayhan & Devario (model prediktif).

Folder ini diisi oleh tim Gen-AI dan Data Science:

| Folder | Isi | Pemilik |
|---|---|---|
| `service/` | **Layanan FastAPI induk**: semua endpoint `/ai/...`, `/health`, API key, log latensi, test, Dockerfile. Lihat [`service/README.md`](service/README.md) | Daffa |
| `assistant/` | Asisten AI (RAG) dan ringkasan survei, package `sumping_ai`; di-mount oleh `service/` | Roy |

Cara menjalankan: `cd ml/service`, lalu ikuti `service/README.md` (port 8001). Kesepakatan dengan backend:

- Hanya **backend** (`api/`) yang memanggil layanan ini, lewat REST dengan header `X-API-Key`.
- Prefix endpoint `/ai/...` sesuai kontrak di [`docs/kontrak-api.md`](../docs/kontrak-api.md#kontrak-layanan-ai-ai)
  (wait-time, recommend, assistant/chat, survey/analyze, survey/summary, crowd-forecast, simulate)
  dan ada `GET /health`.
- Endpoint `wait-time` dan `crowd-forecast` memakai model lokal jika artefak tersedia; jika tidak, keduanya memakai
  fallback bernama. Endpoint prediktif yang belum terhubung ke model tetap mengembalikan respons dummy dengan format kontrak.
- API key dan kunci LLM disimpan di `.env` (lihat `.gitignore`), **tidak pernah di-commit**.
- File model besar (`.pkl`, `.joblib`, `.bin`) tidak di-commit ke repo.

Saran struktur:

```
ml/
├─ app/            # FastAPI (main.py, routers/, schemas/)
├─ assistant/      # asisten RAG, pipeline ulasan, ringkasan survei (package `sumping_ai`; lihat assistant/README.md)
├─ models/         # file model hasil training (di-ignore)
├─ notebooks/      # EDA & eksperimen
├─ data/           # data sintetis, menu.csv, skrip generator
├─ requirements.txt
└─ Dockerfile
```

Port default disarankan **8001** (port 8000 sering dipakai aplikasi lain di laptop anggota tim).
