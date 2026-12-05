# API layanan AI: asisten dan ringkasan survei

`APIRouter` dengan prefix `/ai`, untuk di-mount ke layanan FastAPI induk milik Daffa. Dipanggil hanya oleh backend Express. Sumber kebenaran kontrak: [`docs/kontrak-api.md`](../../../docs/kontrak-api.md) bagian "Kontrak layanan AI" dan "J. Asisten AI dan status langsung" (draf v1 milik Juanda). Dokumen ini menjelaskan cara bagian asisten dan ringkasan survei memenuhinya.

## Cara mount (layanan induk)

```python
from fastapi import FastAPI
from sumping_ai.api.router import router as assistant_router, assistant_model_status

app = FastAPI()
app.include_router(assistant_router)   # POST /ai/assistant/chat, POST /ai/survey/summary, GET /ai/assistant/health

@app.get("/health")                    # GET /health di kontrak milik layanan induk
def health():
    return {"status": "ok", "model": {"assistant": assistant_model_status(), "wait_time": "dummy"}}  # dst.
```

1. `pip install -e ml/assistant` di environment layanan (atau salin `ml/assistant/` ke image dan pasang).
2. Sediakan environment variable (lihat `ml/assistant/.env.example`). Bila package dipasang non-editable, set `SUMPING_AI_HOME` ke folder yang berisi `data/` dan `config/`.
3. Jalankan `python scripts/build_kb.py` saat deploy. Bila terlewat, index dibangun otomatis pada request pertama (request itu jadi lebih lambat).
4. `storage/` (ChromaDB) dan `cache/` harus bisa ditulis.

Menjalankan sendiri untuk pengujian: `uvicorn sumping_ai.api.app:app --reload --port 8001`. Port 8001 sama dengan `AI_SERVICE_URL` bawaan di `api/.env.example`, jadi backend lokal bisa langsung memanggilnya. Swagger di `/docs` (klik Authorize, isi nilai `AI_SERVICE_API_KEY`).

Layanan ini **tidak menyimpan obrolan**: riwayat dikirim backend di setiap request, jadi aman dijalankan dengan beberapa worker. Satu-satunya keadaan di memori adalah cache hasil ringkasan survei (optimasi per proses).

## Autentikasi dan format

Semua endpoint `/ai/...` memerlukan header `X-API-Key` bernilai env `AI_SERVICE_API_KEY`, nilai yang sama dengan `AI_SERVICE_API_KEY` di `api/.env` backend. Nama lama `AI_API_KEY` masih dibaca bila nama baru kosong.

| Kondisi | Status |
| --- | --- |
| Header tidak ada atau salah | 401 `{"detail": "API key tidak valid"}` |
| `AI_SERVICE_API_KEY` belum diisi di layanan AI | 503 (semua request ditolak) |
| Input tidak valid | 422 (format bawaan FastAPI) |

Sesuai kontrak: JSON polos tanpa amplop `status/data`, nama field bahasa Indonesia, `model_versi` di setiap jawaban, error `{"detail": "..."}`.

## `POST /ai/assistant/chat`

Request:

| Field | Tipe | Aturan |
| --- | --- | --- |
| `pesan` | string | Wajib, 1–500 karakter, tidak boleh hanya spasi |
| `riwayat` | array | Opsional, maks. 10 pesan `{"peran": "pengguna" \| "asisten", "isi": "..."}` (isi 1–2000 karakter), terlama di depan |
| `konteks` | object / null | Opsional. `antrean`: `{nomor, status, posisi, estimasi_min, estimasi_max}`, atau `kunjungan`: `{meja: [...], pesanan: [{status, menu: [...]}]}`. Diisi backend dari `queue_token`/`session_token`, tanpa nama dan nomor HP |
| `waktu` | string / null | Opsional, ISO 8601 UTC. Diteruskan ke LLM sebagai hari dan tanggal WIB saja (mis. "Sabtu, 12 Desember 2026 (akhir pekan)"), tanpa jam |

```json
{"pesan": "Masih lama nggak antreannya?",
 "riwayat": [{"peran": "pengguna", "isi": "Halo"}, {"peran": "asisten", "isi": "Halo! Ada yang bisa dibantu?"}],
 "konteks": {"antrean": {"nomor": "A037", "status": "menunggu", "posisi": 3, "estimasi_min": 20, "estimasi_max": 35}},
 "waktu": "2026-11-22T05:30:00.000Z"}
```

Response 200:

```json
{"jawaban": "Antrean Anda nomor A037 ada di posisi ke-3, estimasi tunggu sekitar 20–35 menit.",
 "tindakan": [],
 "model_versi": "groq:openai/gpt-oss-120b"}
```

| Field | Isi |
| --- | --- |
| `jawaban` | Teks untuk pelanggan, dalam bahasa penanya (Indonesia atau Inggris). Bila `riwayat` kosong, diawali salam Sunda |
| `tindakan` | Maks. 2 tombol `{label, link}`. `link` hanya `/menu`, `/antrean/daftar`, `/booking`, atau `https://wa.me/628138935935`; label mengikuti bahasa jawaban |
| `model_versi` | `<provider>:<model>` (mis. `groq:openai/gpt-oss-120b`, atau `gemini:gemini-3.5-flash-lite` bila dijawab cadangan) bila dijawab LLM; `templat` bila dijawab aturan atau templat (penolakan, LLM gagal, backend gagal) |

Aturan `tindakan` (deterministik, bukan dari LLM):

| Situasi | Tombol |
| --- | --- |
| Pertanyaan menu/harga; cara pesan; ketersediaan menu tertentu | Lihat menu (`/menu`) |
| Status meja saat semua meja terisi (`meja.kosong = 0`) dan penanya belum antre | Daftar antrean (`/antrean/daftar`) |
| Info outlet tentang booking / tentang waiting list | Booking meja (`/booking`) / Daftar antrean |
| Ditolak karena data tidak ada, status real-time tidak tersedia, atau layanan tidak tersedia | Hubungi WhatsApp |
| Di luar topik, prompt injection, data pribadi, input salah, sapaan | Tidak ada |

Perilaku:

- Untuk input yang valid endpoint selalu membalas 200. Bila LLM atau backend bermasalah, `jawaban` berupa templat yang mengarahkan ke staf/WhatsApp dan `model_versi` bernilai `templat`.
- Asisten hanya menjawab, tidak bertindak: tidak bisa memesan, membatalkan, atau mendaftarkan antrean.
- Enam giliran terakhir `riwayat` dipakai sebagai konteks. Pertanyaan lanjutan ("yang itu berapa?") mewarisi topik giliran terakhir.
- Batas waktu backend 10 detik (kontrak); bila lewat, backend memakai jawaban templat miliknya sendiri. Di evaluasi, latensi Groq `gpt-oss-120b` p50 ±7 detik dan p95 ±17 detik, tetapi angka itu termasuk waktu menunggu batas laju free tier karena 80 pertanyaan dikirim beruntun; satu panggilan tanpa antrean butuh ±1–3 detik. Karena itu layanan API sebaiknya memakai `LLM_TIMEOUT_SECONDS=6`, `LLM_MAX_RETRIES=1`, `LLM_RETRY_AFTER_MAX_SECONDS=2` agar provider cadangan sempat menjawab sebelum batas backend (`DECISIONS.md` no. 69).
- Diagnostik (intent, sumber, alasan penolakan, latensi) tidak dikirim. Diagnostik dicatat sebagai log JSON tanpa isi pesan (`event=assistant_chat`) dan tersedia lewat `AssistantService.chat_detailed` untuk evaluasi.

Rincian cara kerja: `docs/asisten_ai.md`.

## `POST /ai/survey/summary`

Menggantikan `GET /ai/survey/summary?week_start=` versi lama yang membaca CSV. Layanan AI tidak menyentuh database; backend mengirim survei periode yang diminta.

| Field | Aturan |
| --- | --- |
| `dari`, `sampai` | `YYYY-MM-DD`, `sampai` tidak boleh sebelum `dari` |
| `survei` | Maks. 500 item. `rating` wajib 1–5; `rating_rasa`, `rating_waktu_tunggu`, `rating_pelayanan` opsional 1–5; `komentar` ≤ 1000 karakter atau null; `sentimen` `positif`/`campuran`/`negatif` atau null (belum dianalisis atau tanpa komentar); `kategori` himpunan bagian dari `rasa_makanan`, `waktu_tunggu`, `pelayanan`, `harga`, `suasana_tempat`, `fasilitas_kebersihan`, `lokasi_akses`, `lainnya` atau null; `waktu` wajib, ISO 8601 UTC |

```json
{"dari": "2026-11-16", "sampai": "2026-11-22",
 "survei": [{"rating": 4, "rating_rasa": 5, "rating_waktu_tunggu": 2, "rating_pelayanan": 4,
             "komentar": "Bakakaknya enak banget, tapi nunggu makanannya agak lama", "sentimen": "campuran",
             "kategori": ["rasa_makanan", "waktu_tunggu"], "waktu": "2026-11-22T06:45:00.000Z"}]}
```

Response 200:

```json
{"ringkasan": "Pada periode 2026-11-16 sampai 2026-11-22 terkumpul 38 respons survei dengan rata-rata rating 4,3 dari 5. ...",
 "poin_positif": ["Rasa dan makanan paling sering dipuji: 21 dari 27 respons positif menyinggung hal ini.", "Rata-rata nilai aspek rasa 4,6 dari 5."],
 "poin_perbaikan": ["Waktu tunggu (3 dari 3 respons negatif): Pantau waktu tunggu meja dan pesanan pada jam sibuk, lalu sesuaikan jumlah petugas atau alur dapur. Contoh komentar: \"Nunggu makanannya hampir satu jam.\""],
 "model_versi": "templat"}
```

- Survei dikelompokkan per tanggal WIB; survei di luar `dari`..`sampai` diabaikan.
- Periode tanpa data: `{"ringkasan": "Belum ada data survei untuk minggu ini", "poin_positif": [], "poin_perbaikan": [], "model_versi": "templat"}`, tanpa memanggil LLM.
- `poin_perbaikan` (paling banyak tiga keluhan teratas) dan `poin_positif` disusun deterministik dari statistik. Hanya `ringkasan` yang ditulis LLM, lalu divalidasi.
- Request yang sama persis dijawab dari cache memori (64 entri terakhir) tanpa memanggil LLM lagi.
- 422 untuk tanggal salah format, `sampai` < `dari`, rating di luar 1–5, `sentimen`/`kategori` di luar daftar, `waktu` hilang, atau lebih dari 500 survei.
- Batas waktu backend 15 detik (kontrak); cadangan backend: statistik + komentar terendah.

Rincian cara kerja: `docs/ringkasan_survei.md`.

## `GET /ai/assistant/health`

Menggantikan `GET /ai/roy/health`.

Contoh dengan konfigurasi produksi (`docker-compose.prod.yml`):

```json
{"status": "ok", "app_name": "Sumping.ai", "version": "0.2.0",
 "llm": {"provider": "groq", "model": "openai/gpt-oss-120b", "fallback": "gemini", "api_key_set": true},
 "kb": {"indexed": true, "chunks": 78, "embed_model": "gemini-embedding-2"},
 "live_status": {"mode": "http", "reachable": true},
 "intent": {"mode": "remote", "url_set": true},
 "menu": {"mode": "http", "sumber": "backend", "jumlah_menu": 53, "pajak_persen": 10}}
```

`menu.sumber`: `backend` (menu aktif dan harga dari `GET /public/menu`), `salinan_terakhir` (backend sedang tidak
terjangkau, dipakai hasil terakhir yang berhasil), atau `menu_csv` (belum pernah berhasil, atau mode `csv` untuk tes
dan evaluasi). `intent.mode` `rules` berarti `INTENT_URL` kosong.

`status` menjadi `degraded` bila index kosong, backend live-status tidak terjangkau, atau API key provider utama belum diisi. Endpoint ini tidak memanggil LLM, tetapi dalam mode `http` memanggil live-status satu kali.

`assistant_model_status()` meringkasnya menjadi `siap` atau `terbatas` (tetap menjawab, tetapi sebagian komponen mati) untuk `model.assistant` di `GET /health` layanan induk. Aplikasi mandiri menyediakan `GET /health` tanpa API key dengan bentuk kontrak: `{"status": "ok", "model": {"assistant": "siap", "survey_summary": "siap"}}`.

## Yang dipanggil layanan ini

| Tujuan | Panggilan | Pemilik |
| --- | --- | --- |
| Status real-time | `GET {BACKEND_BASE_URL}/api/v1/internal/live-status` dengan header `X-API-Key: {INTERNAL_API_KEY}` (kunci berbeda dari `AI_SERVICE_API_KEY`; nama lama `BACKEND_API_KEY` masih dibaca), timeout 3 detik. Path bisa diubah lewat `LIVE_STATUS_PATH` | Backend |
| Menu dan pajak | `GET {BACKEND_BASE_URL}/api/v1/public/menu` (menu aktif + harga per varian) dan `GET /api/v1/public/info` (`pajak_persen`), cache `MENU_CACHE_SECONDS` (30 detik); gagal -> salinan terakhir, lalu `data/menu.csv`. Mode `MENU_SOURCE_MODE` mengikuti `LIVE_STATUS_MODE` | Backend |
| Intent | `POST {INTENT_URL}` (kontrak no. 9) dengan header `X-API-Key: {AI_SERVICE_API_KEY}`, body `{"text": "..."}` -> `{"intents": [{"intent": "...", "confidence": 0.9}], "ambigu": false, "model_versi": "..."}`, batas `INTENT_TIMEOUT_SECONDS` (2 detik). 10 label dipetakan ke 5 jalur asisten (`docs/asisten_ai.md`); gagal, lambat, atau di luar kontrak -> router aturan. Kosongkan `INTENT_URL` untuk mematikannya | Daffa |
| LLM | Groq API `openai/gpt-oss-120b` (utama), cadangan Gemini API `gemini-3.5-flash-lite` (`DECISIONS.md` no. 67); embedding `gemini-embedding-2` | — |

Bentuk respons live-status (kontrak bagian J):

```json
{"status": "success",
 "data": {"waktu": "2026-11-22T06:00:00.000Z",
          "restoran": {"buka": true, "jam_buka": "09:00", "jam_tutup": "18:00"},
          "meja": {"total": 27, "kosong": 5, "per_area": {"indoor": {"total": 18, "kosong": 3}, "saung": {"total": 9, "kosong": 2}},
                   "kosong_per_kapasitas": {"4": 3, "6": 2}},
          "antrean": {"grup_menunggu": 3, "orang_menunggu": 11, "estimasi_menit": {"min": 15, "max": 30}},
          "menu_habis": [{"menu": "Goreng Belut", "varian": null}, {"menu": "Bakakak Ayam Kampung", "varian": "Besar"}],
          "booking_hari_ini": {"bisa_booking": true, "sisa_kuota": 7}}}
```

- Amplop `{status, data}` dibuka; payload tanpa amplop juga diterima.
- `waktu` (UTC) ditampilkan dalam WIB. `menu_habis` memakai nama menu dan dicocokkan ke `menu.csv` lewat nama; `varian: null` berarti semua ukuran habis.
- `restoran`, `booking_hari_ini`, `per_area`, `kosong_per_kapasitas`, dan `estimasi_menit` boleh tidak ada. Field lain dibuang.
- 401, 5xx, timeout, atau bentuk yang tidak sesuai dianggap "status tidak tersedia".

## Hasil uji

`pytest tests/test_api.py`: 40 test lolos (skema kontrak, 401/503, 422 untuk tiap jenis input salah, riwayat tanpa disimpan, konteks antrean saat backend mati, batas link `tindakan`, cache dan periode kosong ringkasan, health, isi OpenAPI, aplikasi mandiri). Belum diuji bersama backend Express dan layanan induk Daffa yang sesungguhnya.
