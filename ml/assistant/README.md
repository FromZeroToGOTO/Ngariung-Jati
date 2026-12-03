# ml/assistant — layanan Gen AI Sumping.ai

Package Python `sumping_ai` untuk capstone Sumping.ai (Warung Pengkolan Jati Cabang 2):

1. Asisten AI berbasis RAG + status real-time (`POST /ai/assistant/chat`)
2. Guardrail dan perbandingan model LLM
3. Pipeline ulasan Google Maps dan data uji berlabel
4. Ringkasan survei mingguan (`POST /ai/survey/summary`)
5. Dokumentasi AI dan API (`docs/`)
6. Modul client LLM bersama (`sumping_ai.llm`), dipakai juga oleh Daffa

Kontrak API mengikuti [`docs/kontrak-api.md`](../../docs/kontrak-api.md) bagian "Kontrak layanan AI" dan "J. Asisten AI
dan status langsung" (dokumen tim di root repo). Ringkasan untuk layanan ini ada di `docs/api_ai.md`.

## Status saat ini (28 November 2026)

| Bagian | Status |
| --- | --- |
| Kode, 441 test (`pytest`, tanpa jaringan) | Selesai, semua lolos |
| Data menu final dari tim data | Selesai 28 Nov 2026: `data/menu.csv` versi tim data dengan dua penyesuaian lokal, KB dibangun ulang, eval menu dan english 29/29 (`DECISIONS.md` no. 70–71) |
| Penyelarasan dengan kontrak tim dan data awal backend (field Indonesia, `riwayat`/`konteks`/`tindakan`/`model_versi`, live-status `/api/v1/internal/live-status`, harga per ukuran, jam buka dari backend) | Selesai, lihat `DECISIONS.md` no. 50–59 |
| `build_kb.py`, server `uvicorn` (port 8001), endpoint, Swagger | Selesai, diuji dengan MockLLM |
| Integrasi ujung ke ujung dengan backend (asisten) | Selesai 28 Nov 2026: backend punya `GET /api/v1/internal/live-status` (`INTERNAL_API_KEY`) dan `POST /api/v1/public/assistant/chat` (klien AI 10 detik, konteks `queue_token`/`session_token`, jawaban templat saat AI mati). `check_integration.py all` lolos dua arah (mode mock), dan widget "Tanya asisten" sudah ada di halaman pelanggan web. Di produksi `/api/v1/internal` diblokir Caddy; cek integrasi dari dalam container `ml`. Ringkasan survei (`GET /surveys/summary` di backend) belum, menunggu fitur survei minggu 3 |
| Eval dengan **model sungguhan** dan `reports/llm_comparison.md` | Selesai dengan dua model Groq: `gpt-oss-120b` (utama) dan `gpt-oss-20b`, masing-masing 96,2% akurasi, ketepatan sumber 100%, refusal recall 100%, nol harga karangan; real-time 12/12 vs 11/12 (`DECISIONS.md` no. 67). Gemini belum dievaluasi penuh: free tier `gemini-3.8-flash` hanya 20 permintaan/hari |
| Scraper ulasan | Dijalankan 24 Nov untuk Cabang 2 dan Cabang 1 (izin owner ada). Selector cocok, tetapi Google Maps memberi **tampilan terbatas** tanpa login: hanya 5 ulasan per cabang (tersimpan di `data/reviews/raw/`, tidak di-commit). Data lengkap lewat ekspor pemilik (`import_owner_reviews.py`) atau salin manual |
| Ringkasan survei dan evaluasinya | Selesai. Evaluasi pada data demo: semua kriteria Project Plan 100% dengan templat maupun Groq (`reports/eval_ringkasan_*.md`) |
| Data ulasan bersih, 300 baris pelabelan, kappa, set uji terkunci | **Memakai dataset klasifikasi survei Daffa** (210 ulasan uji asli). 4 Des 2026: validasi lolos (tanpa duplikat, kebocoran uji→latih, maupun sisa identitas), set uji dikunci hash (`data/reviews/labeling/survey_test_set.lock`), klasifikasi memakai LLM dengan IndoBERT dan TF-IDF sebagai pembanding. **Belum:** pemeriksaan dua pelabel (lembar 50 ulasan siap, menunggu diisi Roy) dan kappa. Rincian: `docs/dataset_ulasan.md`. Pipeline dibuktikan dengan data demo sintetis di `data/reviews/demo/` dan `reports/demo/`, dan sudah lolos uji dengan 10 ulasan asli |

Langkah yang tersisa ada di bagian [Yang masih harus dikerjakan manusia](#yang-masih-harus-dikerjakan-manusia).

## Setup

```powershell
cd ml/assistant
python -m venv .venv
.\.venv\Scripts\Activate.ps1            # Linux/macOS: source .venv/bin/activate
pip install -e .                         # memasang sumping_ai + semua dependensi di requirements.txt
copy .env.example .env                   # lalu isi API key; .env tidak boleh di-commit
python -m pytest                         # 441 test, tanpa jaringan
```

Di Windows, bila perintah `pytest` atau `uvicorn` diblokir kebijakan keamanan (Application Control), pakai bentuk `python -m pytest` dan `python -m uvicorn ...`.

Nilai penting di `.env`:

| Variabel | Keterangan |
| --- | --- |
| `LLM_PROVIDER` | `gemini`, `groq`, atau `mock` (tanpa jaringan) |
| `LLM_FALLBACK_PROVIDER` | Provider cadangan bila yang utama gagal atau kuota habis |
| `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_EMBED_MODEL` | Model utama dan embedding. Nama model tidak di-hardcode |
| `GROQ_API_KEY`, `GROQ_MODEL` | Model pembanding/cadangan |
| `BACKEND_BASE_URL`, `LIVE_STATUS_MODE` | `http` memanggil `GET {BACKEND_BASE_URL}/api/v1/internal/live-status`; `mock` membaca `data/fixtures/` (bentuk sama dengan jawaban backend) |
| `MENU_SOURCE_MODE`, `MENU_CACHE_SECONDS` | Sumber menu asisten. `http` membaca `GET {BACKEND_BASE_URL}/api/v1/public/menu` (harga, nama, menu aktif dari database) dan `/api/v1/public/info` (tarif pajak), disimpan 30 detik, cadangan `data/menu.csv`; `csv` hanya `data/menu.csv`. Bawaan mengikuti `LIVE_STATUS_MODE`. Sumber yang dipakai terlihat di `GET /ai/assistant/health` (`menu.sumber`) |
| `INTERNAL_API_KEY` | Kunci saat layanan AI memanggil backend (header `X-API-Key`). Sama dengan `INTERNAL_API_KEY` di `api/.env` |
| `INTENT_URL` | Opsional: endpoint intent Daffa. Kosong = router aturan |
| `AI_SERVICE_API_KEY` | Wajib. Kunci yang dikirim backend lewat header `X-API-Key`; sama dengan `AI_SERVICE_API_KEY` di `api/.env` |

Nama lama `AI_API_KEY` dan `BACKEND_API_KEY` masih diterima agar `.env` lama tidak rusak.

Daftar lengkap ada di `.env.example`.

## Perintah tiap skrip

Semua dijalankan dari folder `ml/assistant/`.

| Perintah | Fungsi |
| --- | --- |
| `python scripts/build_kb.py` | Bangun/perbarui index ChromaDB (idempoten). `--force` embed ulang; `--probe "pertanyaan"` menampilkan skor untuk kalibrasi ambang |
| `uvicorn sumping_ai.api.app:app --reload --port 8001` | Jalankan API sendiri. Swagger di `http://127.0.0.1:8001/docs`. Port 8001 = `AI_SERVICE_URL` bawaan backend, jadi backend lokal bisa langsung memanggilnya |
| `python scripts/run_eval.py --provider gemini --sleep 6` | Evaluasi 80 pertanyaan. `--provider gemini\|groq\|mock`, `--model`, `--judge`, `--category`, `--limit`, `--items` (mis. `data/eval/assistant_eval_tambahan.jsonl`, 12 butir topik KB baru), `--only Q045,T01`. Hasil di `reports/eval_<provider>_<model>.{md,json}` |
| `python scripts/eval_intent_routing.py --set asisten\|tambahan\|daffa` | Jalur intent: router aturan vs classifier Daffa (`/ai/intent` di layanan yang menyala). `--offline` dari cache, `--server-log` untuk latensi/token sisi server. Hasil di `reports/intent_routing_<set>.md` |
| `python scripts/compare_llm.py` | Bandingkan >= 2 model, tulis `reports/llm_comparison.md` dengan keputusan. `--models gemini:M groq:M`, `--reuse`, `--dry-run` |
| `python scripts/scrape_gmaps_reviews.py --place-url "<URL>" --cabang cabang2` | Ambil ulasan satu kali jalan (lihat di bawah) |
| `python scripts/import_owner_reviews.py --input <json> --cabang cabang2` | Impor ekspor ulasan pemilik Google Business Profile ke `data/reviews/raw/` (pengganti scraping saat tampilan terbatas) |
| `python scripts/process_reviews.py` | Gabung, anonimkan, bersihkan, validasi, kamus data, label latih. `--weak-labels llm\|aturan` |
| `python scripts/make_label_set.py` | 300 ulasan bertingkat -> `label_roy.csv`, `label_daffa.csv` (50 overlap) |
| `python scripts/check_agreement.py` | Cohen's kappa -> `reports/label_agreement.md` |
| `python scripts/lock_test_set.py` | Gabung label final dan kunci dengan hash. `--verify` untuk memeriksa |
| `python scripts/survey_dataset.py validasi \| kunci [--verify] \| siapkan-label \| kappa` | Dataset klasifikasi survei Daffa (`ml/survei/data/dataset_uji_latih_v4.xlsx`, butuh `openpyxl`): validasi + laporan, kunci hash set uji, lembar 50 ulasan untuk pelabel kedua, dan Cohen's kappa. Teks ulasan hanya ditulis ke `ml/survei/data/` (di-gitignore) |
| `python scripts/weekly_summary.py --dari 2026-12-07 --input <csv>` | Ringkasan survei dari CSV (kolom kontrak atau CSV klasifikasi lama). Keluaran = jawaban `POST /ai/survey/summary` + `statistik` |
| `python scripts/eval_summary.py --provider gemini` | Evaluasi ringkasan survei pada minggu dengan respons terbanyak + satu minggu kosong (rencana uji Project Plan). `--no-llm`, `--input`, `--max-weeks`. Hasil di `reports/eval_ringkasan_<penulis>.{md,json}` |
| `python scripts/check_integration.py all` | Cek integrasi dua arah sesuai kontrak: `live-status` (layanan AI -> backend, `INTERNAL_API_KEY`) dan `ai` (backend -> layanan AI, `AI_SERVICE_API_KEY`). Pesan gagal menyebut penyebabnya (endpoint belum ada, kunci salah, bentuk data) |
| `python scripts/make_demo_reviews.py` | Data demo sintetis untuk menguji pipeline (bukan ulasan asli) |

Skrip pipeline ulasan menerima `--demo` untuk bekerja di `data/reviews/demo/` dan `reports/demo/`.

## Cara mount router (untuk layanan induk)

```python
from fastapi import FastAPI
from sumping_ai.api.router import assistant_model_status, router as assistant_router

app = FastAPI()
app.include_router(assistant_router)  # POST /ai/assistant/chat, POST /ai/survey/summary, GET /ai/assistant/health

@app.get("/health")                   # bentuk GET /health di kontrak
def health():
    return {"status": "ok", "model": {"assistant": assistant_model_status(), "wait_time": "dummy"}}  # dst.
```

Syarat: `pip install -e ml/assistant` di environment layanan, env di atas tersedia, dan `python scripts/build_kb.py` dijalankan sekali saat deploy (bila terlewat, index dibangun otomatis pada request pertama). Rincian kontrak ada di `docs/api_ai.md`.

Modul LLM bersama:

```python
from sumping_ai.llm import get_llm_client

llm = get_llm_client()   # provider dari env; retry, fallback, cache, rate limit sudah termasuk
resp = llm.generate(prompt, system="...", json_schema={...}, temperature=0.0)
resp.data, resp.provider, resp.input_tokens, resp.output_tokens, resp.latency_ms
```

## Pengambil ulasan Google Maps

Keputusan tim 19 Nov 2026: ulasan diambil dengan skrip satu kali jalan, menggantikan pengumpulan manual di Project Plan.

```powershell
# Cabang 2 (utama)
python scripts/scrape_gmaps_reviews.py --place-url "<URL Google Maps Cabang 2>" --cabang cabang2

# Cabang 1 (cadangan, bila ulasan Cabang 2 kurang atau terlalu didominasi rating tinggi)
python scripts/scrape_gmaps_reviews.py --place-url "<URL Google Maps Cabang 1>" --cabang cabang1 --max-reviews 800
```

Pilihan: `--max-reviews` (bawaan 1500), `--sort newest|lowest|highest|relevant`, `--headless/--no-headless` (bawaan: browser terlihat), `--out`.
Hasil: `data/reviews/raw/gmaps_<cabang>_<YYYYMMDD>.csv` dan log `scrape_<cabang>.log`.

### Tampilan terbatas Google Maps (hasil uji 24 Nov 2026)

Skrip sudah dijalankan untuk kedua cabang. Selector cocok, tetapi Google Maps menampilkan **"Anda melihat tampilan
terbatas dari Google Maps"** untuk browser yang tidak login: hanya **5 ulasan** per tempat yang terlihat, sedangkan
"Lihat ulasan lainnya (±265)" dan menu urutan meminta login. Mode headless bahkan tidak mendapat tab Ulasan. Skrip kini
berhenti dengan alasan `tampilan_terbatas_google` dan **tidak** mencoba login otomatis atau penyamaran browser.

Untuk mendapat seluruh ulasan, pakai salah satu jalur sah berikut:

1. **Ekspor pemilik** (owner sudah memberi izin): pemilik mengekspor ulasan Google Business Profile, mis. lewat
   Google Takeout (produk "Profil Bisnis Google"), lalu membagikan file JSON-nya. Impor dengan
   `python scripts/import_owner_reviews.py --input <file atau folder> --cabang cabang2` (nama dan foto pengulas tidak
   dibaca; ID di-hash). Takeout membuat satu folder per lokasi berisi `reviews.json`; bila satu akun mengelola dua
   cabang, impor tiap folder lokasi dengan `--cabang` yang sesuai. Format yang dikenali mengikuti resource *Review*
   Business Profile API; bila ekspor yang diterima berbeda, sesuaikan `sumping_ai/reviews/owner_export.py`.
2. **Salin manual** ke template (cadangan di Project Plan), oleh anggota tim yang membuka Google Maps dengan akunnya
   sendiri di browser biasa. Lihat bagian template di bawah.

Batasan yang dipegang skrip (jangan diubah):

- Sekali per cabang, satu halaman, berurutan, jeda acak 1,5–3,5 detik tiap guliran.
- Tanpa proxy, tanpa rotasi akun, tanpa penyamaran browser.
- CAPTCHA atau halaman blokir: skrip berhenti, menyimpan hasil sementara, dan mencatatnya. Jangan dicoba dilewati; tunggu lalu lanjutkan dengan template manual bila perlu.
- Tidak pernah membaca nama, foto, tautan profil, jumlah ulasan, atau status Local Guide pengulas. ID ulasan disimpan sebagai hash SHA-256.
- Hasil mentah tidak di-commit (`.gitignore`) dan tidak dibagikan di luar tim. Hanya untuk keperluan akademik.

### Jika selector rusak

Gejala: "tab_ulasan_tidak_ditemukan", "kartu_ulasan_tidak_ditemukan", jumlah ulasan 0, atau semua teks kosong.

1. Jalankan dengan `--no-headless` untuk melihat halaman.
2. Di browser, klik kanan elemen yang bermasalah -> Inspect, cari atribut yang stabil (`aria-label`, `role`, `data-*`).
3. Tambahkan selector baru **di atas** daftar yang sesuai di `scripts/scraper_selectors.yaml` (`reviews_tab`, `review_item`, `rating`, `date`, `text`, `more_buttons`, `scroll_container`). Kode tidak perlu diubah.
4. Jalankan `pytest tests/test_reviews.py` untuk memastikan parser masih lolos fixture.
5. Jalankan ulang dengan `--allow-rerun` (hanya karena hasil sebelumnya gagal).

### Template isian manual (cadangan)

`data/reviews/raw/ulasan_manual_template.csv`. Salin menjadi file baru di folder yang sama (mis. `manual_roy_cabang2.csv`), lalu:

- Satu baris per ulasan. Salin teks ulasan apa adanya; klik "Lainnya" dulu agar teks tidak terpotong.
- `review_id` boleh dikosongkan (dibuat otomatis). `cabang`: `cabang2` atau `cabang1`.
- `tanggal_ulasan` format `YYYY-MM`. Google Maps hanya menampilkan "2 bulan lalu", jadi cukup perkiraan bulan.
- `rating` 1–5. `bahasa` boleh kosong. `ada_balasan_pemilik`: `true`/`false`.
- **Jangan** menambah kolom nama, foto, atau tautan profil pengulas. Kolom seperti itu dibuang otomatis saat diproses.

## Yang masih harus dikerjakan manusia

1. (Opsional) **Evaluasi Gemini penuh** sebagai cadangan: setelah kuota harian reset (tengah malam waktu Pasifik, ±15.00 WIB) jalankan `LLM_PROVIDER=gemini python scripts/run_eval.py --provider gemini --model gemini-3.5-flash-lite`, lalu `python scripts/compare_llm.py --reuse --models groq:openai/gpt-oss-120b gemini:gemini-3.5-flash-lite groq:openai/gpt-oss-20b`.
2. Atur `.env` layanan API sesuai `DECISIONS.md` no. 67 dan 69 (provider, model, dan batas tunggu yang muat dalam 10 detik backend).
3. **Kumpulkan ulasan lengkap**: minta owner mengekspor ulasan Google Business Profile kedua cabang lalu impor dengan `import_owner_reviews.py`, atau salin manual ke template (scraping otomatis hanya mendapat 5 ulasan per cabang karena tampilan terbatas Google Maps).
4. `process_reviews.py` -> `make_label_set.py` -> Roy dan Daffa mengisi label -> `check_agreement.py` -> selesaikan perbedaan di `overlap_resolved.csv` -> `lock_test_set.py` (akhir minggu 2, sebelum eksperimen klasifikasi).
5. Periksa 53 baris `data/menu_descriptions.csv` bersama PIC, lalu ubah `perlu_dicek`.
6. **Data menu (selesai 28 Nov 2026):** `data/menu.csv` sudah memakai versi Devario (`DECISIONS.md` no. 70). Sisa: Devario menyamakan dua penyesuaian lokal di file sumbernya (satuan `ekor` untuk Bakakak dan Nila; tag Cimplung tanpa bahan) agar penggantian berikutnya tidak menimpanya. Setiap kali `data/menu.csv` diganti, jalankan `python -m pytest` lalu `python scripts/build_kb.py`.
7. **Integrasi dengan backend:** bagian asisten **selesai 28 Nov 2026** (live-status, chat, widget web). Sisa: (a) di server, isi `AI_SERVICE_API_KEY` dan `INTERNAL_API_KEY` (nilainya berbeda) di `.env.production`, set `LIVE_STATUS_MODE=http`, lalu uji dengan model sungguhan dari dalam container `ml`; (b) klien backend untuk `POST /ai/survey/summary` (batas 15 detik) dibuat bersama `GET /surveys/summary` saat fitur survei dikerjakan (minggu 3, Juanda).
8. **Layanan induk** (Daffa): mount router di `ml/app/` dan isi `model.assistant` di `GET /health` dengan `assistant_model_status()`. Endpoint intent `POST /ai/intent` belum tercantum di `docs/kontrak-api.md`; bila dipakai, tambahkan ke kontrak lalu isi `INTENT_URL`.
9. Sepakati draf kontrak bagian AI dengan Juanda sebelum dikunci (target 22–29 Nov), termasuk kolom "Pemilik" di tabel endpoint AI.

## Menunggu konfirmasi PIC

Asisten tidak mengarang hal-hal ini; jawabannya mengarahkan ke staf/WhatsApp sampai dikonfirmasi.

- **Jam buka**: 09:00–18:00 adalah keputusan tim yang disimpan di `settings` backend (bisa diubah manager). Asisten hanya menyebut jam yang dikirim live-status, bukan dari dokumen.
- **Booking saat libur nasional.**
- Aturan booking rinci (09:00–17:00, maks. 10 grup per hari, paling lambat 6 jam sebelumnya, paling jauh 14 hari): keputusan tim, belum dikonfirmasi PIC. Asisten tidak menyebut angkanya dan mengarahkan ke halaman Booking.
- Kapasitas tiap meja dan maksimal orang untuk meja gabungan (seed backend memakai asumsi: 18 meja indoor 4 kursi, 3 saung 4 kursi, 6 saung 6 kursi).
- Pajak/service charge (asisten tidak menyebutnya).
- Toleransi waiting list 5 menit (sudah dipakai; skema database mencatat sumbernya interview PIC, tetapi belum ada konfirmasi tertulis di dokumen konteks).
- Booking "hanya hari biasa": jawaban PIC no. 7 bertentangan dengan no. 9–10 (lihat `DECISIONS.md` no. 46).
- Isi menu Cimplung, Garang Asem, dan Tahu Gejrot.
- Tag `vegetarian` dari data menu (antara lain Tumis Kangkung, Tumis Genjer, Karedok, dan Pencok): resep seperti ini sering memakai terasi. Karena tag ikut masuk knowledge base, asisten bisa menyebut menu itu vegetarian bila ditanya.

Sudah terjawab: harga per ukuran Bakakak Ayam Kampung dan Nila (konfirmasi tim 22 Nov, sama dengan seed backend).

## Dokumentasi

`docs/asisten_ai.md`, `docs/guardrail.md`, `docs/dataset_ulasan.md`, `docs/kamus_data_ulasan.md`, `docs/ringkasan_survei.md`, `docs/api_ai.md`, `docs/keterbatasan.md`, `docs/skenario_demo.md` (demo ke PIC), dan `DECISIONS.md`.
