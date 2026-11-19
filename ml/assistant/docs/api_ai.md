# API AI bagian Roy

`APIRouter` dengan prefix `/ai`, untuk di-mount ke layanan FastAPI induk milik Daffa. Dipanggil hanya oleh backend Express.

## Cara mount (Daffa)

```python
from fastapi import FastAPI
from sumping_ai.api.router import router as roy_router

app = FastAPI()
app.include_router(roy_router)
```

1. `pip install -e ml/assistant` di environment layanan (atau salin `ml/assistant/` ke image dan pasang).
2. Sediakan environment variable (lihat `ml/assistant/.env.example`). Bila package dipasang non-editable, set `SUMPING_AI_HOME` ke folder yang berisi `data/` dan `config/`.
3. Jalankan `python scripts/build_kb.py` saat deploy. Bila terlewat, index dibangun otomatis pada request pertama (request itu jadi lebih lambat).
4. `storage/` (ChromaDB) dan `cache/` harus bisa ditulis.

Menjalankan sendiri untuk pengujian: `uvicorn sumping_ai.api.app:app --reload --port 8001`, Swagger di `/docs` (klik Authorize, isi nilai `AI_API_KEY`).

Service dibuat sekali per proses. Riwayat percakapan disimpan di memori proses, jadi tidak dibagi antarworker; untuk prototype jalankan satu worker.

## Autentikasi

Semua endpoint memerlukan header `X-API-Key` yang sama dengan env `AI_API_KEY`.

| Kondisi | Status |
| --- | --- |
| Header tidak ada atau salah | 401 |
| `AI_API_KEY` belum diisi di layanan AI | 503 (semua request ditolak) |
| Input tidak valid | 422 |

## `POST /ai/assistant/chat`

Request:

| Field | Tipe | Aturan |
| --- | --- | --- |
| `message` | string | Wajib, 1–500 karakter, tidak boleh hanya spasi |
| `session_id` | string | Wajib, 1–64 karakter, hanya `A-Z a-z 0-9 _ . : -`. Jangan memuat data pribadi |
| `table_id` | string / null | Opsional, maks. 16 karakter, `A-Z a-z 0-9 _ -`. Diisi bila dibuka dari halaman QR meja |

```json
{"message": "Apakah ada space kosong?", "session_id": "web-7f3a2c", "table_id": null}
```

Response 200:

```json
{"answer": "Sampurasun! Wilujeng sumping di Warung Pengkolan Jati. Per pukul 12.30 WIB ada 3 meja kosong dari 27. ...",
 "language": "id", "intent": "status_antrean_meja", "sources": [],
 "tools_used": ["get_live_status"], "refused": false, "refusal_reason": null,
 "provider": "gemini", "latency_ms": 820}
```

| Field | Isi |
| --- | --- |
| `answer` | Teks untuk ditampilkan. Giliran pertama sesi diawali salam Sunda |
| `language` | `id` atau `en` |
| `intent` | `menu_harga`, `status_antrean_meja`, `info_outlet`, `cara_pesan_bayar`, `di_luar_topik`, `sapaan`, `klarifikasi` |
| `sources` | `[{"source": "menu.csv", "id": "M03"}]` atau `{"source": "restaurant_info.md", "id": "jam-buka"}`. Kosong bila ditolak |
| `tools_used` | `get_live_status` dan/atau `get_menu_availability` |
| `refused`, `refusal_reason` | Lihat daftar kode di `docs/guardrail.md` |
| `provider` | `gemini`, `groq`, `mock`, atau `template` (jawaban tanpa LLM) |
| `latency_ms` | Waktu total di layanan AI |

Endpoint ini selalu membalas 200 untuk input yang valid. Bila LLM atau backend bermasalah, `answer` berupa templat yang mengarahkan ke staf/WhatsApp dan `refused=true`.

Saran untuk backend/frontend: timeout sekitar 25 detik; saat layanan AI mati (timeout/5xx), tampilkan pesan cadangan sendiri.

## `GET /ai/survey/summary?week_start=YYYY-MM-DD`

`week_start` wajib, tanggal valid. Rentang = 7 hari mulai tanggal itu.

Response 200:

```json
{"week_start": "2026-12-07", "week_end": "2026-12-13", "total": 86, "avg_rating": 4.12,
 "sentiment_share": {"positif": 0.698, "netral": 0.116, "negatif": 0.186},
 "top_complaints": [{"category": "waktu_tunggu", "count": 11, "quotes": ["Nunggu meja hampir dua jam."]}],
 "summary_text": "...", "actions": ["...", "...", "..."],
 "changes": {"prev_total": 74, "prev_avg_rating": 4.2, "total_delta": 12, "avg_rating_delta": -0.08, "negative_share_delta_pp": 2.4},
 "generated_by": "gemini"}
```

- Minggu tanpa data, atau file hasil klasifikasi belum ada: `total=0`, `avg_rating=null`, `summary_text="Belum ada data survei untuk minggu ini"`, `actions=[]`.
- `sentiment_share` berupa proporsi 0–1. `top_complaints` paling banyak tiga.
- `changes` dan `generated_by` adalah field tambahan di luar kontrak inti; aman diabaikan.
- Sumber data: CSV di `SURVEY_RESULTS_PATH` dengan kolom `response_id, tanggal, rating, komentar, pred_sentiment, pred_categories`. Hasil per minggu disimpan di memori selama file tidak berubah.
- CSV tidak sesuai format: 500 dengan `detail` yang menyebut kolom yang hilang.

Rincian cara kerja: `docs/ringkasan_survei.md`.

## `GET /ai/roy/health`

```json
{"status": "ok", "app_name": "Sumping.ai", "version": "0.1.0",
 "llm": {"provider": "gemini", "model": "gemini-3.6-flash", "fallback": "groq", "api_key_set": true},
 "kb": {"indexed": true, "chunks": 72, "embed_model": "gemini-embedding-2"},
 "live_status": {"mode": "http", "reachable": true},
 "intent": {"mode": "remote", "url_set": true},
 "survey": {"data_file_found": true}}
```

`status` menjadi `degraded` bila index kosong, backend live-status tidak terjangkau, atau API key provider utama belum diisi. Endpoint ini tidak memanggil LLM, tetapi dalam mode `http` memanggil `live-status` satu kali.

## Yang dipanggil layanan ini

| Tujuan | Panggilan | Pemilik |
| --- | --- | --- |
| Status real-time | `GET {BACKEND_BASE_URL}/api/v1/live-status` (path bisa diubah lewat `LIVE_STATUS_PATH`; header `X-API-Key: {BACKEND_API_KEY}` bila diisi) | Farrel |
| Intent | `POST {INTENT_URL}` body `{"text": "..."}` -> `{"intent": "...", "confidence": 0.9}` | Daffa |
| LLM | Gemini API, cadangan Groq API | — |

Bentuk respons `live-status` yang disepakati:

```json
{"timestamp": "2026-12-06T12:30:00+07:00",
 "tables": {"total": 27, "empty": 3, "empty_by_capacity": {"2": 1, "4": 2, "6": 0, "8": 0}},
 "queue": {"waiting_groups": 12, "waiting_people": 46, "est_wait_new_group_minutes": 35},
 "menu_unavailable": ["M10", "M11"]}
```

`menu_unavailable` berisi `id` menu yang sama dengan `menu.csv`. Amplop `{"data": {...}}` juga diterima. Field lain diabaikan.

## Hasil uji

`pytest tests/test_api.py`: 30 test lolos (skema, 401/503, 422 untuk tiap jenis input salah, minggu kosong, health, dan isi OpenAPI). Server `uvicorn` juga dijalankan sungguhan dan ketiga endpoint dipanggil lewat HTTP dengan MockLLM. Belum diuji bersama backend Express dan layanan induk Daffa.
