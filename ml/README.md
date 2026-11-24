# ml/ — Layanan AI Sumping.ai (FastAPI)

Pemilik: Daffa (serving), Roy (asisten & fitur generatif), Rayhan & Devario (model prediktif).

Folder ini diisi oleh tim Gen-AI dan Data Science; saat ini baru berisi `assistant/` (asisten AI dan ringkasan
survei, siap di-mount ke layanan induk). Kesepakatan dengan backend:

- Hanya **backend** (`api/`) yang memanggil layanan ini, lewat REST dengan header `X-API-Key`.
- Prefix endpoint `/ai/...` sesuai kontrak di [`docs/kontrak-api.md`](../docs/kontrak-api.md#kontrak-layanan-ai-ai)
  (wait-time, recommend, assistant/chat, survey/analyze, survey/summary, crowd-forecast, simulate)
  dan ada `GET /health`.
- Selama model belum siap, endpoint mengembalikan **respons dummy dengan format yang sama**.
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
