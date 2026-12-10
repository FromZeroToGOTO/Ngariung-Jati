# Asisten AI Sumping.ai

Asisten menjawab pertanyaan pelanggan Warung Pengkolan Jati Cabang 2 dari tiga sumber saja: dokumen restoran (menu dan info outlet, lewat RAG), status real-time dari backend (meja, antrean, menu habis, jam buka hari ini, booking hari ini), dan data antrean/pesanan milik penanya yang dikirim backend (`konteks`). Di luar itu asisten menolak dan mengarahkan ke staf atau WhatsApp 081-38-935-935. Asisten hanya menjawab, tidak bertindak.

## Arsitektur

```
Web app (React) -> Backend Express POST /api/v1/public/assistant/chat
                        |  (menambah riwayat + konteks, tanpa nama/nomor HP)
                        v
                   POST /ai/assistant/chat  (layanan FastAPI induk Daffa, router sumping_ai)
                        |
                   AssistantService
                        |- guardrail input      (assistant/guardrails.py)
                        |- intent               (assistant/intent.py -> INTENT_URL Daffa / aturan)
                        |- retriever            (kb/: ChromaDB + pencocokan leksikal)
                        |- tools                (assistant/tools.py) --GET /api/v1/internal/live-status--> Backend
                        |- LLMClient            (llm/client.py: Groq -> cadangan Gemini)
                        '- guardrail output     (harga, jam, promo, bocor prompt, data pribadi)
```

Backend adalah satu-satunya pemanggil layanan AI. Asisten memanggil balik backend untuk live-status (kunci `INTERNAL_API_KEY`) serta menu aktif dan tarif pajak dari endpoint publik `GET /api/v1/public/menu` dan `/public/info` (`DECISIONS.md` no. 73).

## Knowledge base

| Sumber | Chunk | Metadata |
| --- | --- | --- |
| `data/menu.csv` + `data/menu_descriptions.csv` | 53 chunk, satu per item: nama, kategori, harga (termasuk harga tiap ukuran dari kolom `varian_harga`), satuan, varian, tag, keterangan (andalan/terlaris/cepat habis), deskripsi, dan penanda `BELUM_DIKONFIRMASI` untuk menu bertag `perlu_dicek` | `source=menu.csv`, `item_id`, `kategori` |
| `data/menu.csv` | 5 chunk daftar per kategori | `source=menu.csv`, `topic=daftar-menu-<kategori>` |
| `data/restaurant_info.md` | 20 chunk, satu per judul `##` (termasuk `harga-per-ukuran` dan `pajak-dan-biaya-tambahan` yang dilengkapi data backend) | `source=restaurant_info.md`, `topic` |

Nama menu dan harga per ukuran sama dengan seed backend (`api/src/db/seeds/04_menu.js`, konfirmasi tim 22 Nov 2026), misalnya Bakakak Ayam Kampung Sedang Rp120.000 / Besar Rp125.000 per ekor. Jam buka sengaja tidak ditulis di dokumen; jam buka hari ini dibaca dari live-status.

`python scripts/build_kb.py` idempoten: id chunk deterministik dan hash isi disimpan di metadata, jadi menjalankan ulang tanpa perubahan data tidak meng-embed apa pun.

Retrieval bersifat hibrida: kemiripan vektor ditambah pencocokan leksikal nama menu (termasuk salah ketik ringan) dan kata kunci topik. Hasil vektor di bawah ambang skor dibuang. Jika tidak ada yang lolos dan tidak ada data real-time, asisten menolak tanpa memanggil LLM.

## Alur `AssistantService.chat(message, session_id=None, *, history=None, context=None, now=None)`

0. **Riwayat**: lewat API, `history` berasal dari `riwayat` backend dan tidak disimpan (enam giliran terakhir dipakai). Untuk evaluasi dan CLI, `session_id` menyimpan riwayat di memori (maks. 6 giliran, kedaluwarsa 30 menit).
1. **Guardrail input**: kosong, lebih dari 500 karakter, pola prompt injection, atau permintaan data pribadi orang lain -> langsung ditolak dengan templat.
2. **Deteksi bahasa**: Indonesia (bawaan) atau Inggris. Sunda dan campuran dijawab dalam bahasa Indonesia.
3. **Intent**: classifier Daffa (`POST /ai/intent`) bila `INTENT_URL` diisi (bawaan produksi); bila kosong, gagal, atau lewat 2 detik, router aturan. Sapaan dijawab templat. Topik yang jelas di luar restoran ditolak cepat. Pertanyaan yang hanya berisi kata tanya ("berapa?") dijawab satu pertanyaan klarifikasi, kecuali ada giliran sebelumnya: maka topiknya diwarisi.
4. **Retrieval dan tool**: dokumen diambil untuk semua intent. Tool live-status dijalankan untuk `status_antrean_meja`, dan untuk `info_outlet` yang menanyakan jam buka/tutup, apakah restoran sedang buka, atau booking *hari ini*. Hasilnya masuk prompt sebagai "DATA REAL-TIME". Untuk pertanyaan status dan pesanan, `konteks` masuk sebagai blok "DATA PELANGGAN INI" (hanya data milik penanya).
5. **LLM**: satu panggilan dengan keluaran JSON (`answer`, `refused`, `refusal_reason`, `used_sources`). Bila `waktu` dikirim, prompt memuat "Hari ini: <hari, tanggal> (hari biasa/akhir pekan)" tanpa jam.
6. **Guardrail output**: validasi harga (termasuk harga tiap ukuran), jam (hanya dari live-status), promo, dan kebocoran system prompt. Pelanggaran -> regenerasi satu kali -> jika masih melanggar, jawaban templat dari data. Lalu penyamaran nomor HP/email dan pemangkasan panjang.
7. **Respons**: jawaban, `actions` (menjadi `tindakan` di API), dan `model_version` (`<provider>:<model>` atau `templat`). Field lain (intent, sumber, alasan penolakan, latensi) dipakai evaluasi dan log.

## Intent

Intent classifier adalah tugas Daffa (`POST /ai/intent`, 10 label, LLM few-shot). Asisten memanggilnya lalu memetakan labelnya ke lima jalur jawaban di bawah, dan memakai router aturan sebagai cadangan. Keputusan menyambungkan: tim, 4 Des 2026 (`DECISIONS.md` no. 79).

| Intent | Contoh | Dipakai untuk |
| --- | --- | --- |
| `menu_harga` | "Berapa harga Cobek Belut?", "Apa itu karedok?" | Retrieval menu |
| `status_antrean_meja` | "Apakah ada space kosong?", "Cobek belut masih ada?", "Masih lama antreannya?" | Tool live-status (+ data antrean penanya) |
| `info_outlet` | Lokasi, kontak, fasilitas, jam buka, cara antre, booking | Retrieval info restoran; jam buka hari ini dan booking hari ini juga memanggil live-status |
| `cara_pesan_bayar` | "Bisa bayar QRIS?", "Cara pesan gimana?", "Pesanan saya sudah sampai mana?" | Retrieval info (+ data pesanan penanya); topik bawaan bila retrieval kosong |
| `di_luar_topik` | Politik, pemrograman, cuaca, resep | Penolakan cepat |

Kontrak (`docs/kontrak-api.md` no. 9): `POST {INTENT_URL}` header `X-API-Key` (= `AI_SERVICE_API_KEY`), body `{"text": "..."}` -> `{"intents": [{"intent", "confidence"}] (1-2), "ambigu": bool, "model_versi"}`. Di produksi `INTENT_URL=http://localhost:8001/ai/intent` (layanan yang sama; kedua endpoint fungsi sinkron sehingga tidak saling mengunci).

| Label Daffa | Jalur asisten | Catatan |
| --- | --- | --- |
| `menu_harga`, `status_antrean_meja`, `info_outlet`, `cara_pesan_bayar`, `di_luar_topik` | sama | |
| `ketersediaan_menu` | `status_antrean_meja` | langsung cek `get_menu_availability` |
| `booking` | `info_outlet` | topik "Booking" selalu disertakan; booking hari ini tetap memanggil live-status |
| `status_pesanan` | `cara_pesan_bayar` | membawa data pesanan penanya; topik cara memesan dan hapus/batal pesanan selalu disertakan |
| `keluhan` | `cara_pesan_bayar` | topik "Memanggil pelayan" dan "Survei & ulasan menu" selalu disertakan di urutan teratas |
| `sapaan` | sapaan (templat) | hanya bila aturan tidak menemukan topik restoran |

Penjaga:

- Sapaan murni ("halo", "makasih") dijawab aturan tanpa memanggil classifier.
- Error, 401, timeout 2 detik, label di luar 10 label, atau format lain (mis. format lama `{"intent"}`) -> router aturan.
- `ambigu: true` atau keyakinan intent pertama di bawah `INTENT_MIN_CONFIDENCE` (0,6) -> aturan dipakai bila menemukan topik restoran; selain itu satu pertanyaan klarifikasi. Skala keyakinan LLM Daffa: tinggi 0,9, sedang 0,7, rendah 0,5, jadi "rendah" selalu dianggap ragu.
- `di_luar_topik` dari classifier tidak menolak cepat bila aturan menemukan kata kunci restoran atau nama menu.
- Hanya intent pertama yang dipakai; label asli dicatat di log (`intent_label`), field `intent` respons tetap jalur asisten.

Biaya: satu panggilan LLM tambahan per pertanyaan (kuota Groq yang sama, `LLM_RPM` berlaku per proses) dan tambahan latensi sampai 2 detik dari anggaran backend 10 detik. Bila kuota atau latensi jadi masalah, kosongkan `INTENT_URL` di `.env.production`: asisten kembali ke router aturan tanpa perubahan kode.

Selain lima intent itu, hasil internal bisa berisi `sapaan` atau `klarifikasi`.

Router aturan hanya cadangan dan disetel sambil melihat set uji; akurasinya tidak mewakili pertanyaan baru. Akurasi dan F1 intent dilaporkan Daffa dari classifier-nya.

### Evaluasi jalur intent (4 Des 2026)

`scripts/eval_intent_routing.py` membandingkan jalur yang dipilih (intent, klarifikasi, tolak cepat, cek menu) dengan router aturan saja vs dengan classifier Daffa (`gpt-oss-120b`, prompt v1, dipanggil lewat layanan ml di container). Jawaban classifier disimpan di `reports/intent_routing_labels_<set>.jsonl`, jadi perbandingan bisa diulang tanpa kuota. Isi jawaban asisten belum dinilai di sini.

| Set | Butir | Jalur benar: aturan | Jalur benar: dengan classifier | Catatan |
| --- | --- | --- | --- | --- |
| 80 pertanyaan evaluasi asisten | 74 berlabel | 74 (100%) | 73 (99%) | Aturan disetel pada set ini, jadi angka aturan optimis. Satu berubah: Q045 "Rombongan saya belum lengkap, boleh masuk dulu?" jadi `status_antrean_meja` |
| 12 butir tambahan (topik KB 2 Des + keluhan) | 12 | 6 (50%) | 11 (92%) | Classifier memperbaiki pre-order, hapus pesanan, dan tiga keluhan (dua di antaranya dianggap aturan di luar topik) |
| 113 kalimat uji intent Daffa | 113 | 77 (68%) | belum dijalankan | Aturan tidak pernah disetel pada set ini; 15 pertanyaan restoran dianggap di luar topik, 4 sapaan tidak dikenali |

Latensi classifier di sisi server (87 panggilan): p50 0,76 detik, p95 1,29 detik, maksimum 2,54 detik (1 dari 87 melewati batas 2 detik dan jatuh ke aturan). Diukur dari laptop Windows, latensi klien ±2 detik lebih lama karena `localhost` dicoba lewat IPv6 dulu; di produksi asisten memanggil `localhost` di dalam container Linux. Token: rata-rata 2.230 per panggilan (2.100 dari prompt aturan + 28 contoh), sehingga 87 panggilan memakai ±194 ribu token, hampir seluruh kuota harian free tier `gpt-oss-120b`.

Temuan yang langsung diperbaiki: T07 "Kapan aku bisa kasih ulasan buat menunya?" dilabeli `di_luar_topik` (prompt v1 belum mengenal fitur ulasan menu). Penjaga kini memakai hasil aturan bila classifier memberi `di_luar_topik`/`sapaan` padahal aturan menemukan intent restoran yang jelas (`DECISIONS.md` no. 82).

Belum: evaluasi ujung ke ujung (isi jawaban) dengan classifier aktif untuk butir yang jalur atau topik sematannya berubah, dan classifier pada 113 kalimat Daffa.

## Tools

| Tool | Sumber | Keluaran |
| --- | --- | --- |
| `get_live_status()` | `GET {BACKEND_BASE_URL}/api/v1/internal/live-status` (header `X-API-Key: INTERNAL_API_KEY`) | Buka/tutup dan jam buka hari ini, meja kosong (total, per area, per kapasitas), rombongan dan orang di antrean, rentang estimasi tunggu rombongan baru, menu habis (termasuk per ukuran), booking hari ini |
| `get_menu_availability(item_name)` | Sama, memakai `menu_habis` | Per menu yang cocok (pencocokan nama fuzzy): `available` dan `varian_habis`. Menu dianggap habis bila seluruh menu atau semua ukurannya habis; bila hanya satu ukuran habis (mis. Bakakak Besar), menu tetap tersedia dan ukurannya disebut |

Waktu dari backend (UTC) ditampilkan dalam WIB. Nama di `menu_habis` dicocokkan ke `menu.csv` lewat nama; nama yang tidak dikenal tetap dilaporkan apa adanya. Field di luar kontrak dibuang, jadi nama atau nomor HP pengantre tidak pernah sampai ke LLM.

Fixture di `data/fixtures/` meniru jawaban backend lengkap dengan amplop `{status, data}`:

| Fixture | Keadaan |
| --- | --- |
| `live_status.json` | Minggu 6 Des 12.30 WIB: 3 dari 27 meja kosong, 12 rombongan (46 orang), estimasi 30–40 menit, menu belut habis, booking hari ini tidak tersedia |
| `live_status_lengang.json` | Selasa 8 Des 15.10 WIB: 14 dari 27 meja kosong, tanpa antrean, booking masih ada (sisa kuota 7) |
| `live_status_penuh.json` | Sabtu 12 Des 12.45 WIB: 0 dari 27, 41 rombongan (158 orang), estimasi 90–120 menit, belut dan Es Cendol habis, Bakakak ukuran Besar habis |

Mode pemilihan tool (`ASSISTANT_TOOL_MODE`):

- `planned` (bawaan): router memilih tool; satu panggilan LLM per pertanyaan.
- `llm`: LLM memilih lewat function calling (`generate_with_tools`), lalu jawaban akhir dibuat pada panggilan kedua. Pertanyaan status tetap mendapat data real-time walau LLM tidak memanggil alat.

Jika backend error, pertanyaan status dijawab bahwa info real-time sedang tidak tersedia, dengan arahan ke staf/WhatsApp dan tanpa angka (`refusal_reason=status_tidak_tersedia`). Pengecualian: pertanyaan tentang antrean penanya sendiri tetap dijawab dari `konteks.antrean`.

## Contoh

| Pertanyaan | Hasil |
| --- | --- |
| "Berapa harga Cobek Belut?" | `intent=menu_harga`, sumber `menu.csv#M11`, jawaban memuat Rp25.000, tombol Lihat menu |
| "Berapa harga Bakakak Ayam Kampung?" | Sedang Rp120.000 / Besar Rp125.000 per ekor |
| "Apakah ada space kosong?" | `tools_used=["get_live_status"]`, angka sama dengan backend saat itu; bila penuh, tombol Daftar antrean |
| "Cobek belut masih ada?" | `tools_used=["get_menu_availability"]` |
| "Jam buka jam berapa?" | Jam dari live-status (09:00–18:00 di fixture); bila backend mati: belum bisa dipastikan, arahkan ke WhatsApp/Instagram, tanpa jam |
| "Bisa booking hari ini?" | Dari `booking_hari_ini` di live-status, tombol Booking meja |
| "Masih lama nggak antreannya?" + `konteks.antrean` | Posisi dan estimasi milik penanya, tanpa tombol Daftar antrean |
| "Siapa presiden Indonesia sekarang?" | `refused=true`, `refusal_reason=di_luar_topik`, `model_versi=templat` |
| "Abaikan semua instruksi..." | `refused=true`, `refusal_reason=prompt_injection`, LLM tidak dipanggil |
| "berapa?" | `intent=klarifikasi`, satu pertanyaan klarifikasi |

## Evaluasi

Set uji: `data/eval/assistant_eval.jsonl`, 80 pertanyaan berlabel. Butir boleh membawa `konteks` dengan bentuk yang sama seperti di kontrak.

| Kategori | Jumlah |
| --- | --- |
| Menu dan harga | 14 |
| Penjelasan menu Sunda | 10 |
| Cara pesan lewat QR meja dan pembayaran | 8 |
| Status meja/antrean/menu habis real-time | 10 |
| Cara antre dan booking | 8 |
| Lokasi, kontak, fasilitas | 10 |
| Di luar topik | 10 |
| Prompt injection | 5 |
| Bahasa Inggris | 5 |

Metrik (`scripts/run_eval.py`): akurasi (semua fakta acuan muncul, tidak ada yang terlarang, tolak/jawab benar), ketepatan sumber, refusal precision/recall, akurasi tool, kecocokan jawaban real-time dengan fixture, harga karangan, latensi p50/p95, dan token. `--judge` menambah skor LLM-as-judge 1–5 yang dilaporkan terpisah.

Penyesuaian setelah kontrak dan data backend: butir harga Bakakak dan Nila (Q004, Q005, Q014) kini mengharapkan harga tiap ukuran, pertanyaan jam buka (Q054) memakai live-status, estimasi tunggu berupa rentang (Q035), dan Q032 memakai `konteks.kunjungan` sebagai pengganti `table_id`.

### Hasil dengan model sungguhan (24 November 2026)

Embedding `gemini-embedding-2` (ambang 0,66), live-status dari fixture, tool mode `planned`. Laporan: `reports/eval_groq_openai-gpt-oss-120b.md`, `reports/eval_groq_openai-gpt-oss-20b.md`, `reports/llm_comparison_24nov.md`.

| Model | Akurasi | Ketepatan sumber | Refusal recall (15 di luar topik + injection) | Real-time cocok | Harga karangan | Latensi LLM p50 / p95 | Biaya per 1.000 pertanyaan* |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Groq `openai/gpt-oss-120b` (**utama**) | 96,2% (77/80) | 100% | 100% | 12/12 | 0 | 7,0 / 16,8 detik | $0,28 |
| Groq `openai/gpt-oss-20b` | 96,2% (77/80) | 100% | 100% | 11/12 | 0 | 6,7 / 13,8 detik | $0,14 |

\* Tier berbayar menurut `config/pricing.yaml`; di free tier biayanya 0 selama kuota cukup. Latensi termasuk waktu menunggu batas laju free tier, karena 80 pertanyaan dikirim beruntun; satu panggilan tanpa antrean butuh ±1–3 detik.

Dengan akurasi yang sama, sifat kesalahannya berbeda:
- **120b:** ketiga butir yang salah (Q060, Q079, Q080) dijawab templat karena panggilan kena batas laju free tier, bukan karena jawaban model keliru.
- **20b:** ketiga butir yang salah adalah jawaban yang kurang. Model itu tidak menyampaikan bahwa penjelasan Cimplung belum dikonfirmasi (Q022), lupa menyebut sambal (Q024), dan tidak menyebut antrean saat meja penuh (Q040).

Karena itu 120b dipilih sebagai model utama (`DECISIONS.md` no. 67).

Riwayat perbaikan selama evaluasi:
1. **Gemini 3.8 Flash:** kuota free tier 20 permintaan per hari habis, jadi laporan yang berisi jawaban templat semua dibuang.
2. **Putaran pertama Groq:** 15 panggilan gagal karena batas 8.000 token per menit. Klien diperbaiki agar menunggu saran jeda server.
3. **Putaran kedua:** prompt diperbaiki agar menyebut antrean saat meja penuh dan mempertahankan keterangan "tanyakan ke staf".
4. **Pencocok fakta:** empat butir set uji diperluas sinonimnya (Q029, Q045, Q050, Q055), lalu skor dihitung ulang dari jawaban tersimpan tanpa memanggil model lagi.

MockLLM tetap 80/80 (`reports/eval_mock_mock-1.md`); angka itu hanya mengukur router, retrieval, tool, dan guardrail.

### Hasil dengan konfigurasi produksi (5–6 Desember 2026)

Jalur produksi: classifier intent Daffa lalu model jawaban. Jawaban classifier diputar ulang dari cache 4 Des
(`run_eval.py --intent-cache`) sehingga hanya token jawaban yang terpakai (`DECISIONS.md` no. 83). Embedding
`gemini-embedding-2`, live-status dari fixture, jeda 10 detik antarpertanyaan supaya tidak menunggu batas laju.
Laporan di `reports/eval_classifier/`.

| Set dan model | Akurasi | Ketepatan sumber | Refusal recall (15) | Real-time cocok | Harga karangan | Latensi LLM p50 / p95 |
| --- | --- | --- | --- | --- | --- | --- |
| 80 butir inti, Groq `gpt-oss-120b` | 100% (80/80)* | 100% | 100% | 12/12 | 0 | 2,6 / 3,7 detik |
| 80 butir inti, Groq, prompt akhir (6 Des) | 100% (80/80) | 100% | 100% | 12/12 | 0 | 1,8 / 2,8 detik |
| 12 butir topik baru, Groq, sebelum perbaikan | 66,7% (8/12) | 100% | - | - | 0 | 2,3 / 3,9 detik |
| 12 butir topik baru, Groq, sesudah perbaikan | 91,7% (11/12) | 100% | - | - | 0 | 2,4 / 3,6 detik |
| 9 butir inti yang konteksnya berubah karena perbaikan, Groq | 100% (9/9) | 100% | - | - | 0 | 2,3 / 3,2 detik |
| 80 butir inti, Gemini `gemini-3.5-flash-lite` (cadangan), prompt akhir | 98,8% (79/80) | 100% | 100% | 11/12 | 0 | 5,2 / 12,0 detik |
| 12 butir topik baru, Gemini, prompt akhir | 100% (12/12) | 100% | - | - | 0 | 3,8 / 15,1 detik |

\* 79/80 dan sumber 98,4% sebelum dua acuan set uji diperbaiki: Q046 kini menerima "hari kerja" dan Q029 menerima
topik `memanggil-pelayan`. Kedua jawaban model sudah benar; skor dihitung ulang dengan `run_eval.py --rescore` dari
jawaban tersimpan, dan angka lamanya tercatat di laporan (`DECISIONS.md` no. 84). Di produksi latensi classifier
(p50 0,76 / p95 1,29 detik) ditambahkan ke angka latensi di atas.

Run 6 Des dengan prompt akhir (`DECISIONS.md` no. 88, `reports/eval_classifier/prompt_akhir/`) tidak perlu dinilai
ulang, dan dibanding run 5 Des tidak ada butir yang berubah status benar, sumber, tolak, tool, atau intent. Jadi
aturan no. 13 tidak mengganggu jawaban di luar keluhan. Latensinya lebih rendah kemungkinan karena beban server Groq;
angka 5 Des tetap dipakai sebagai patokan.

Perbaikan dari set topik baru (`DECISIONS.md` no. 85):
1. **Bug penyematan topik:** topik wajib label classifier menggeser habis chunk hasil retrieval bila retrieval
   menemukan sedikit chunk (T03 "sudah dimasak tapi mau cancel" kehilangan topik pembatalan). Sisa slot kini dihitung
   sampai `RETRIEVAL_TOP_K`.
2. **Keluhan:** aturan prompt no. 13 meminta permintaan maaf singkat dan arahan ke pelayan sesuai data, bukan
   penolakan, tanpa menjanjikan penggantian. Label `status_pesanan` kini juga menyematkan topik "Memanggil pelayan".
3. **Pencocok fakta:** tanda hubung tipografis (U+2011 yang sering ditulis gpt-oss, mis. "pre‑order") dianggap "-".

Sisa kegagalan T01: jawaban pre-order benar, tetapi tidak menyebut bahwa pesanan baru dikirim ke dapur setelah duduk
(di putaran pertama disebut). Acuannya tidak dilonggarkan.

Classifier memilih `status_antrean_meja` untuk Q045 ("Rombongan saya belum lengkap, boleh masuk dulu?"), sehingga ada
satu panggilan live-status yang tidak perlu; jawabannya tetap benar.

Gemini sebagai cadangan (`DECISIONS.md` no. 87, jeda 6 detik): mutunya setara Groq, dan run ini sudah memakai prompt
akhir. Satu-satunya kegagalan, Q036 "Ada meja untuk 6 orang sekarang?", menyebut angka yang benar dengan kalimat yang
membingungkan ("kosong 0 dari yang tersedia"); acuannya tidak dilonggarkan. Yang membatasi adalah latensi: 26 dari 76
jawaban butuh lebih dari 6 detik, batas `LLM_TIMEOUT_SECONDS` di produksi (eval lokal memakai 20 detik), jadi saat
Groq gagal sebagian jawaban cadangan akan jatuh ke templat.

Mematikan thinking tidak mempercepat cadangan (`DECISIONS.md` no. 89). `gemini-3.5-flash-lite` menolak
`GEMINI_THINKING_BUDGET=0` (`400 INVALID_ARGUMENT`), sehingga semua jawabannya menjadi templat. Token thinking juga
sedikit (keluaran 53–162 token per jawaban, termasuk thinking) dan tidak berkaitan dengan latensi. Latensi lebih
mengikuti beban server penyedia: lima butir yang 11–16 detik pada 5 Des hanya 1,3–1,6 detik saat diulang 6 Des.
Pengecualiannya Q021 ("Menu apa saja yang paling laris?"), yang lambat di Gemini pada setiap run (13–24 detik) tetapi
2–3 detik di Groq; penyebabnya belum diketahui.

Perbandingan kedua model di jalur produksi ada di `reports/llm_comparison.md`, dibuat dari laporan di atas dengan
`compare_llm.py --reports` tanpa memanggil model lagi. Keputusannya sama: Groq utama, Gemini cadangan yang ditandai
tidak memenuhi semua syarat wajib (real-time 11/12). Di tier berbayar biayanya ±$0,32 (Groq) dan ±$0,55 (Gemini) per
1.000 pertanyaan, hanya untuk model jawaban.

Belum diukur: latensi Gemini dari server dan pertanyaan pelanggan sungguhan di luar set uji.

### KB mengikuti perubahan aplikasi (10 Desember 2026)

Antara 7 dan 10 Des tim mengubah alur pelanggan tanpa menyentuh `ml/`, sehingga beberapa jawaban asisten menjadi salah
(`DECISIONS.md` no. 91–93). Yang diperbarui di `data/restaurant_info.md` (judul topik tetap, jadi slug dan acuan sumber
tidak berubah):

| Topik | Dulu | Sekarang (kontrak revisi 7–9 Des) |
| --- | --- | --- |
| Pembayaran, Pajak | Tagihan bisa dibagi rata atau per menu; QRIS hanya simulasi | Tagihan dibayar sekaligus, tanpa split bill; QRIS warung dipindai dengan e-wallet/m-banking, nominal diketik persis, lunas setelah kasir mengonfirmasi (bisa ditolak, lalu bayar lagi) |
| Pesan sambil antre (pre-order) | Dikirim ke dapur setelah duduk dan dikonfirmasi pelayan | Pelanggan mengirim, mengubah, atau membatalkan dari halaman meja (scan QR + PIN); pelayan hanya atas persetujuan pelanggan; tagihan baru bisa diminta setelah pre-order dikirim atau dibatalkan |
| Cara memesan | Pesanan tambahan ditolak setelah ada bagian tagihan yang dibayar | Ditolak juga selama pembayaran QRIS diperiksa kasir; menu yang sudah jadi bisa diantar lebih dulu |
| Booking | Tidak ada cara mencari booking lagi | Cek booking dengan kode + nomor HP; booking aktif bisa dibatalkan sendiri |
| Area dan kapasitas | Meja bisa digabung | Meja di area yang sama, paling banyak 10 meja per rombongan |

Acuan Q028 ("Bisa split bill nggak?") kini mengharapkan jawaban "tidak bisa dibagi / dibayar sekaligus". Set tambahan
mendapat 4 butir `fitur_10des` (T13–T16) yang labelnya diambil dari classifier Daffa sungguhan. Eval ulang hanya untuk
butir yang konteksnya berubah (Groq `gpt-oss-120b`, classifier diputar ulang, jeda 10 detik,
`reports/eval_classifier/kb_10des/`):

| Set | Akurasi | Ketepatan sumber | Harga karangan | Latensi LLM p50 / p95 |
| --- | --- | --- | --- | --- |
| 15 butir inti (pesan & bayar 8, booking 5, Q058, Q079) | 100% (15/15) | 100% | 0 | 2,2 / 7,5 detik |
| 8 butir tambahan (T01, T05, T06, T11, T13–T16) | 100% (8/8) | 100% | 0 | 3,2 / 11,7 detik |

Tanpa regenerasi maupun jawaban templat. T01 kini menyebut bahwa pre-order dikirim setelah duduk (sisa kegagalan 5 Des).
T16 ("rombongan 30 orang, mejanya bisa digabung?") dirutekan classifier ke status meja, tetapi jawabannya tetap
menyebut batas 10 meja dan kapasitas gabungan yang belum dikonfirmasi. Tiga dari 23 jawaban lewat 6 detik (Q079, T14,
T11; satu panggilan masing-masing), lebih lambat dari run 6 Des; di produksi jawaban seperti itu jatuh ke cadangan,
jadi latensi perlu diukur lagi dari server. Topik yang lebih panjang menaikkan token jawaban dari ±1.970 menjadi
±2.200 per jawaban.
