# Deployment layanan AI Sumping.ai

Pemilik: Daffa (serving). Status: dokumen disusun 28 November 2026. Layanan **sudah teruji di CI** (tes otomatis,
`docker build`, dan container dijalankan dalam mode mock), tetapi **belum di-deploy ke server** dan **belum diuji
dengan Groq asli di dalam container**.

## 1. Gambaran

Layanan AI adalah **satu container** (FastAPI, port 8001). Hanya backend yang memanggilnya (kontrak: `docs/kontrak-api.md`,
bagian "Kontrak layanan AI"). Layanan AI tidak menyentuh database.

```
Web  ->  Backend (Node, :3000)  --X-API-Key-->  Layanan AI (:8001)  --> Groq / Gemini (LLM)
                 ^                                    |
                 +---- GET /internal/live-status ------+   (hanya dipakai asisten; INTERNAL_API_KEY)
```

Di dalam container ikut terpasang package asisten Roy (`ml/assistant`, nama package `sumping_ai`), karena layanan induk
mengimpornya dan memakai klien LLM-nya.

## 2. Variabel lingkungan

Salin `ml/service/.env.example` menjadi `ml/service/.env`. File `.env` tidak boleh di-commit dan tidak ikut ke image
(`ml/.dockerignore`). Di server/platform, isi nilainya lewat pengaturan environment platform.

| Variabel | Wajib | Isi / catatan |
|---|---|---|
| `AI_SERVICE_API_KEY` | Ya | Kunci yang dikirim backend di header `X-API-Key`. Nilainya sama dengan `AI_SERVICE_API_KEY` di `api/.env`. Kosong = semua `/ai/*` ditolak |
| `LLM_PROVIDER` | Ya | `mock` (tanpa jaringan; survei dan intent memakai dummy kata kunci), `groq`, atau `gemini` |
| `GROQ_API_KEY`, `GROQ_MODEL` | Bila `groq` | Model yang diuji: `openai/gpt-oss-120b`. Dua-duanya wajib; `GROQ_MODEL` kosong = error konfigurasi |
| `LLM_RPM` | Disarankan | Batas permintaan per menit. Paket gratis Groq juga dibatasi **token per menit dan per hari** (lihat bagian 6) |
| `LLM_FALLBACK_PROVIDER`, `GEMINI_API_KEY`, `GEMINI_MODEL` | Opsional | Provider cadangan bila utama gagal (mis. `gemini`, model `gemini-3.5-flash-lite`). Survei dan intent memakai klien yang sama dengan asisten, jadi cadangan ini berlaku juga untuk keduanya. **Belum diuji untuk prompt survei dan intent** |
| `GEMINI_EMBED_MODEL`, `EMBED_PROVIDER` | **Wajib bila `GEMINI_API_KEY` diisi** | Embedding asisten (`gemini-embedding-2`; ambang retrieval 0,66 dikalibrasi untuk model ini). `EMBED_PROVIDER` kosong = otomatis `gemini` bila `GEMINI_API_KEY` ada. Embedding yang salah konfigurasi tidak lagi mematikan survei/intent (30 Nov, temuan K1): asisten memakai pencocokan leksikal dan `/health` menjadi `terbatas` dengan `masalah_konfigurasi` |
| `LLM_TIMEOUT_SECONDS`, `LLM_MAX_RETRIES`, `LLM_RETRY_AFTER_MAX_SECONDS` | Disarankan di produksi | `6`, `1`, `2`: agar klien tidak menunggu lebih lama dari batas tunggu backend (10 detik untuk survei) |
| `LIVE_STATUS_MODE`, `BACKEND_BASE_URL`, `INTERNAL_API_KEY` | Untuk asisten | `mock` = data contoh; `http` = asisten memanggil backend `GET /api/v1/internal/live-status`. `INTERNAL_API_KEY` harus **berbeda** dari `AI_SERVICE_API_KEY` |
| `MENU_SOURCE_MODE`, `MENU_CACHE_SECONDS` | Tidak | Bawaan mengikuti `LIVE_STATUS_MODE`: di produksi (`http`) asisten membaca menu, harga, dan tarif pajak dari backend `GET /api/v1/public/menu` dan `/api/v1/public/info` (cache 30 detik, cadangan `menu.csv`). Cek setelah deploy: `GET /ai/assistant/health` → `menu.sumber` = `backend` |
| `PORT` | Tidak | Bawaan container: `8001` |
| `LOG_LEVEL` | Tidak | Bawaan `INFO` |

Di sisi backend (`api/.env`): `AI_SERVICE_URL` (alamat layanan AI) dan `AI_SERVICE_API_KEY`.

## 3. Menjalankan di komputer sendiri

**Tanpa Docker (cara sehari-hari):** dari folder `ml\service`, `.\jalankan.bat`, lalu buka `http://localhost:8001/docs`.

**Dengan Docker** (butuh Docker terpasang):

```bash
cd ml
docker build -f service/Dockerfile -t sumping-ai .
docker run --env-file service/.env -p 8001:8001 sumping-ai
```

Dockerfile dibangun dari folder `ml/` (bukan `ml/service/`) karena ikut menyalin `ml/assistant`. Folder
`service/data` (contoh few-shot untuk survei dan intent) wajib ikut disalin; tanpa itu survei dan intent error 500
(sudah dijaga tes `test_dockerfile_menyalin_data_contoh_fewshot`).

## 4. Memeriksa bahwa layanan hidup

```bash
curl http://localhost:8001/health
```

Tanpa API key. Hasil yang sehat: `{"status":"ok","model":{...}}`. Arti nilai pada `model`:
- `survey` dan `intent`: `siap` (memakai LLM) atau `dummy` (mode mock / kata kunci).
- `assistant`: `siap`, `terbatas`, atau `belum_terpasang`.
- Model lain (`wait_time`, `recommend`, `crowd_forecast`, `simulate`) masih `dummy` (milik anggota lain).

Container juga punya `HEALTHCHECK` yang memanggil `/health` tiap 30 detik. Contoh panggilan dengan kunci (PowerShell):

```powershell
Invoke-RestMethod -Uri http://localhost:8001/ai/intent -Method Post -Headers @{"X-API-Key"="<kunci>"} `
  -ContentType "application/json" -Body '{"text":"Bakakak berapaan?"}'
```

## 5. CI (GitHub Actions)

Setiap push dan pull request menjalankan empat job (`.github/workflows/ci.yml`):

| Job | Yang dicek |
|---|---|
| API (test) | Tes backend (butuh Postgres; `npm run migrate` lalu `npm test`) |
| Web (lint + build) | Lint dan build web |
| ML (test) | `pytest` untuk `ml/service` dan `ml/assistant` dalam mode mock |
| ML (docker build) | Membangun image dari Dockerfile, menjalankannya (mock), lalu memanggil `/health` dan `/ai/intent` |

CI **tidak memakai Groq** dan tidak menguji kualitas jawaban LLM. Kualitas diukur terpisah dengan skrip
`ml/survei/scripts/coba_groq.py` dan `ml/intent/scripts/coba_groq_intent.py` (butuh key dan kuota).

## 6. Deploy ke server

Platform deploy **belum ditentukan** oleh tim. Langkah umum untuk platform yang membangun dari Dockerfile:

1. Arahkan ke repo ini; **konteks build = folder `ml`**; **Dockerfile = `ml/service/Dockerfile`**.
2. Isi variabel lingkungan dari bagian 2 lewat pengaturan platform (jangan lewat repo). Mulailah dengan `LLM_PROVIDER=mock`
   untuk memastikan container naik, lalu ganti ke `groq` dengan key dan model.
3. Port container `8001` (atau biarkan platform mengatur lewat `PORT`). Path health check: `/health`.
4. Salin alamat layanan yang diberikan platform ke `AI_SERVICE_URL` di backend, dan pastikan `AI_SERVICE_API_KEY`
   di kedua sisi sama.
5. Uji dari luar: `GET /health`, lalu satu panggilan `POST /ai/survey/analyze` dengan kunci (lihat contoh di
   `http://<alamat>/docs`).

Catatan sebelum memilih platform:
- **Memori:** image memuat chromadb dan paket lain; pilih paket yang cukup memori (indeks pengetahuan asisten dibangun
  di request asisten pertama setelah container naik, jadi request itu lebih lambat).
- **Tidak ada penyimpanan permanen:** isi container hilang saat dibuat ulang; layanan ini sengaja tidak menyimpan data.
- **Waktu bangun:** platform gratis sering mematikan container yang menganggur, sehingga request pertama bisa lambat.
  Batas tunggu backend (10 detik) bisa terlewati; backend punya cadangan sendiri (kontrak).

## 7. Kuota dan mode LLM

- Tiap analisis survei atau intent memakai sekitar **2.000 token** (aturan + contoh few-shot di setiap permintaan).
- Paket gratis Groq untuk `gpt-oss-120b` dibatasi sekitar **200 ribu token per hari** (cek halaman Limits di console Groq
  untuk angka akunmu), jadi kira-kira 100 permintaan per hari. Cukup untuk prototype dan demo, tidak untuk lalu lintas nyata.
- Bila kuota habis atau Groq gagal: survei dan intent membalas **502** (pesan tanpa detail internal). Backend mencoba ulang
  survei maksimal 3 kali (kontrak). Isi `LLM_FALLBACK_PROVIDER` untuk cadangan otomatis.
- Mode `mock` tidak memakai jaringan dan cocok untuk demo tanpa kuota (hasil dummy kata kunci, `model_versi: "dummy"`).

## 8. Masalah yang sering muncul

| Gejala | Penyebab umum | Tindakan |
|---|---|---|
| 401 | `X-API-Key` salah, atau `AI_SERVICE_API_KEY` di layanan kosong | Samakan nilai di backend dan layanan AI |
| 422 | Body tidak sesuai kontrak (mis. `survey_id` hilang) | Lihat contoh di `/docs` |
| 500 `FileNotFoundError ... contoh_fewshot.json` | Image dibuat dari Dockerfile lama (tanpa `COPY service/data`) | Bangun ulang image dari Dockerfile terbaru |
| 500 `GROQ_MODEL belum diisi` | `GROQ_MODEL` tidak diisi | Isi `GROQ_MODEL=openai/gpt-oss-120b` |
| 502 pada survei/intent | Kuota Groq habis (token per menit/hari), key salah, atau jaringan | Cek log (`WARNING sumping.ai: ... RateLimitError`); tunggu reset, ganti key, atau isi provider cadangan |
| `/health` menunjukkan `survey: dummy` padahal ingin LLM | `LLM_PROVIDER` masih `mock` atau `.env` tidak terbaca | Periksa `.env` dan jalankan ulang |
| Request asisten pertama lambat | Indeks pengetahuan dibangun saat pertama dipakai | Normal; lakukan satu panggilan pemanasan setelah deploy |

## 9. Yang belum terbukti

- Container dengan **Groq asli** (hanya mock yang dijalankan di CI).
- Fallback Gemini untuk prompt survei dan intent.
- Deploy ke server sungguhan dan perilaku di bawah beban (tes beban 150 antrean belum dikerjakan).
- Image berjalan sebagai `root` dan berukuran besar; cukup untuk prototype, perlu dirapikan sebelum produksi.
