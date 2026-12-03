# ml/service — Layanan AI Sumping.ai (FastAPI induk)

Pemilik: **Daffa** (serving). Satu aplikasi FastAPI yang menyatukan **semua endpoint AI** sesuai
[`docs/kontrak-api.md`](../../docs/kontrak-api.md#kontrak-layanan-ai-ai). Hanya backend (`api/`) yang memanggil layanan ini.

## Status endpoint

| Endpoint | Isi sekarang | Pemilik model |
|---|---|---|
| `GET /health` | Status layanan dan tiap model (tanpa API key) | Daffa |
| `POST /ai/wait-time` | Model sintetis jika `ml/models/wait_time.joblib` termuat; selain itu fallback rumus | Rayhan |
| `POST /ai/recommend` | Dummy (pilih dari `menu_tersedia`) | Devario |
| `POST /ai/crowd-forecast` | Model sintetis jika `ml/models/crowd_forecast.joblib` termuat, disesuaikan dengan riwayat; selain itu fallback riwayat | Rayhan |
| `POST /ai/simulate` | Dummy (rumus sederhana) | Devario |
| `POST /ai/survey/analyze` | **LLM few-shot (Groq)** bila `LLM_PROVIDER=groq`; dummy kata kunci bila `mock`. Gagal -> 502. Rancangan: `docs/rancangan_analisis_survei.md` | Daffa |
| `POST /ai/intent` | LLM few-shot (Groq) bila `LLM_PROVIDER` bukan mock, selain itu dummy kata kunci; maksimal 2 intent + tanda ambigu. Rancangan: [`docs/rancangan_intent.md`](docs/rancangan_intent.md) | Daffa |
| `POST /ai/assistant/chat` | **Asli**, dari `ml/assistant` | Roy |
| `POST /ai/survey/summary` | **Asli**, dari `ml/assistant` | Roy |

Semua endpoint mempertahankan bentuk kontrak request/response. Endpoint waktu tunggu dan kepadatan menggunakan
model terlatih hanya saat artefak berhasil dimuat; masing-masing menandai fallback sebagai `cadangan-rumus` atau
`cadangan-riwayat`. Model ini dilatih dari data sintetis sehingga belum membuktikan akurasi pada operasi restoran nyata.
Endpoint lain tetap memberi label versi sesuai implementasi masing-masing.

Service memuat artefak dari `ml/models/` saat startup. Dockerfile saat ini tidak menyalin artefak tersebut, sehingga
container berjalan dengan fallback sampai model disediakan di image.

## Menjalankan di laptop (Windows)

```powershell
cd ml\service
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\python.exe -m pip install -e ..\assistant    # asisten Roy (opsional, ukurannya besar)
copy .env.example .env                                      # lalu isi AI_SERVICE_API_KEY
.\jalankan.bat                                              # = uvicorn app.main:app --reload --port 8001
```

- Swagger: **http://localhost:8001/docs** → klik **Authorize**, isi nilai `AI_SERVICE_API_KEY`, lalu **Try it out**.
- Selalu pakai Python dari `.venv` (`.\.venv\Scripts\python.exe` atau `jalankan.bat`). Perintah `python` biasa bisa
  diam-diam memakai Python global; tandanya `/health` menulis `"assistant": "belum_terpasang"` dengan `catatan`
  berisi lokasi Python yang dipakai.
- Tanpa package asisten Roy, layanan tetap jalan; hanya `assistant/chat` dan `survey/summary` yang tidak tersedia.
- Asisten bernilai `"terbatas"` di `/health` sampai indeks menu dibangun (otomatis pada pertanyaan pertama).

macOS/Linux: `source .venv/bin/activate` lalu `uvicorn app.main:app --reload --port 8001`.

## Test

```powershell
.\.venv\Scripts\python.exe -m pytest
```

43 test, tanpa internet: setiap endpoint diuji dengan input valid (200), input salah (422), tanpa API key (401),
dan API key salah (401), ditambah aturan isi jawaban dari kontrak (urutan estimasi, label sentimen/intent yang sah,
rekomendasi hanya dari menu tersedia).

## Pengaturan (`.env`)

| Variabel | Keterangan |
|---|---|
| `AI_SERVICE_API_KEY` | **Wajib.** Kunci di header `X-API-Key`; sama dengan `AI_SERVICE_API_KEY` di `api/.env`. Kosong = semua `/ai/...` ditolak 503 |
| `LOG_LEVEL` | `INFO` (bawaan) |
| `LLM_PROVIDER` | Asisten Roy: `mock` (tanpa internet), `groq`, atau `gemini` |
| `GROQ_API_KEY`, `GEMINI_API_KEY` | Diisi bila `LLM_PROVIDER` bukan `mock` |
| `LIVE_STATUS_MODE` | `mock` (data contoh) atau `http` (panggil backend `GET /api/v1/internal/live-status`) |
| `BACKEND_BASE_URL`, `INTERNAL_API_KEY` | Dipakai asisten saat `LIVE_STATUS_MODE=http`; mode itu juga membuat asisten membaca menu dan harga terkini dari `GET /api/v1/public/menu` (`MENU_SOURCE_MODE`) |

Daftar lengkap pengaturan asisten ada di `ml/assistant/.env.example`.

## Struktur

```
ml/service/
├─ app/
│  ├─ main.py           aplikasi FastAPI, /health, pemasangan semua router
│  ├─ config.py         pengaturan dari .env
│  ├─ security.py       cek X-API-Key (401 / 503)
│  ├─ logging_mw.py     log latensi tiap request + header X-Latency-Ms
│  ├─ schemas.py        bentuk request/response semua endpoint (validasi otomatis → 422)
│  └─ routers/
│     ├─ prediktif.py       wait-time, recommend, crowd-forecast, simulate
│     └─ survei_intent.py   survey/analyze, intent
├─ docs/                rancangan_intent.md
├─ data/intent/         kalimat latih dan uji intent
├─ tests/               pytest
├─ Dockerfile           image untuk deploy (build dari folder ml/)
├─ jalankan.bat         menyalakan server di Windows
├─ requirements.txt
└─ .env.example
```

## Docker

```bash
cd ml
docker build -f service/Dockerfile -t sumping-ai .
docker run --env-file service/.env -p 8001:8001 sumping-ai
```

Panduan lengkap (variabel lingkungan, CI, deploy, pemecahan masalah): [`docs/deployment.md`](docs/deployment.md).

Kenapa desainnya berbeda dari Project Plan dan apa konsekuensinya: [`docs/keputusan_desain.md`](docs/keputusan_desain.md).

## Log latensi

Setiap request dicatat: `INFO sumping.ai: POST /ai/wait-time -> 200 (3.4 ms)`. Latensi juga dikirim di header
`X-Latency-Ms`. Isi request (misalnya komentar pelanggan) tidak pernah dicatat.
