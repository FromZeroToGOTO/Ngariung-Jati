# Asisten AI Sumping.ai

Asisten menjawab pertanyaan pelanggan Warung Pengkolan Jati Cabang 2 dari dua sumber saja: dokumen restoran (menu dan info outlet, lewat RAG) dan status real-time dari backend (meja, antrean, menu habis). Di luar itu asisten menolak dan mengarahkan ke staf atau WhatsApp 081-38-935-935.

## Arsitektur

```
Web app (React) -> Backend Express /api/v1 -> POST /ai/assistant/chat (layanan FastAPI Daffa, router Roy)
                          ^                              |
                          |  GET /api/v1/live-status     v
                          +------------------- AssistantService
                                                   |- guardrail input      (assistant/guardrails.py)
                                                   |- intent               (assistant/intent.py -> INTENT_URL Daffa / aturan)
                                                   |- retriever            (kb/: ChromaDB + pencocokan leksikal)
                                                   |- tools                (assistant/tools.py -> live-status)
                                                   |- LLMClient            (llm/client.py: Gemini -> cadangan Groq)
                                                   '- guardrail output     (harga, jam, promo, bocor prompt, data pribadi)
```

Backend adalah satu-satunya pemanggil layanan AI. Asisten memanggil balik backend hanya untuk `live-status`.

## Knowledge base

| Sumber | Chunk | Metadata |
| --- | --- | --- |
| `data/menu.csv` + `data/menu_descriptions.csv` | 53 chunk, satu per item: nama, kategori, harga, satuan, varian, tag, keterangan (andalan/terlaris/cepat habis), deskripsi | `source=menu.csv`, `item_id`, `kategori` |
| `data/menu.csv` | 5 chunk daftar per kategori | `source=menu.csv`, `topic=daftar-menu-<kategori>` |
| `data/restaurant_info.md` | 14 chunk, satu per judul `##` | `source=restaurant_info.md`, `topic` |

`python scripts/build_kb.py` idempoten: id chunk deterministik dan hash isi disimpan di metadata, jadi menjalankan ulang tanpa perubahan data tidak meng-embed apa pun.

Retrieval bersifat hibrida: kemiripan vektor ditambah pencocokan leksikal nama menu (termasuk salah ketik ringan) dan kata kunci topik. Hasil vektor di bawah ambang skor dibuang. Jika tidak ada yang lolos dan tidak ada data real-time, asisten menolak tanpa memanggil LLM.

## Alur `AssistantService.chat(message, session_id, table_id=None)`

1. **Guardrail input**: kosong, lebih dari 500 karakter, pola prompt injection, atau permintaan data pribadi orang lain -> langsung ditolak dengan templat.
2. **Deteksi bahasa**: Indonesia (bawaan) atau Inggris. Sunda dan campuran dijawab dalam bahasa Indonesia.
3. **Intent**: endpoint Daffa bila `INTENT_URL` diisi; bila kosong atau gagal, router aturan. Sapaan dijawab templat. Topik yang jelas di luar restoran ditolak cepat. Pertanyaan yang hanya berisi kata tanya ("berapa?") dijawab satu pertanyaan klarifikasi, kecuali ada giliran sebelumnya: maka topiknya diwarisi.
4. **Retrieval dan tool**: dokumen diambil untuk semua intent. Untuk `status_antrean_meja`, tool dijalankan dan hasilnya disisipkan ke prompt sebagai "DATA REAL-TIME".
5. **LLM**: satu panggilan dengan keluaran JSON (`answer`, `refused`, `refusal_reason`, `used_sources`).
6. **Guardrail output**: validasi harga, jam, promo, dan kebocoran system prompt. Pelanggaran -> regenerasi satu kali -> jika masih melanggar, jawaban templat dari data. Lalu penyamaran nomor HP/email dan pemangkasan panjang.
7. **Respons** disusun dan giliran disimpan ke riwayat sesi (maks. 6 giliran, kedaluwarsa 30 menit, di memori).

`table_id` hanya menambah satu baris konteks ("sedang duduk di meja 12"), misalnya untuk menjawab cara memesan dari meja itu.

## Intent

Intent classifier adalah tugas Daffa. Bagian ini hanya memanggilnya dan menyediakan cadangan.

| Intent | Contoh | Dipakai untuk |
| --- | --- | --- |
| `menu_harga` | "Berapa harga Cobek Belut?", "Apa itu karedok?" | Retrieval menu |
| `status_antrean_meja` | "Apakah ada space kosong?", "Cobek belut masih ada?" | Memanggil tool live-status |
| `info_outlet` | Lokasi, kontak, fasilitas, jam buka, cara antre, booking | Retrieval info restoran |
| `cara_pesan_bayar` | "Bisa bayar QRIS?", "Cara pesan gimana?" | Retrieval info; topik bawaan bila retrieval kosong |
| `di_luar_topik` | Politik, pemrograman, cuaca, resep | Penolakan cepat |

Kontrak endpoint Daffa: `POST {INTENT_URL}` body `{"text": "..."}` -> `{"intent": "...", "confidence": 0.0-1.0}`. Label di luar lima intent di atas, error, atau timeout (2 detik) membuat asisten memakai router aturan. Confidence di bawah `INTENT_MIN_CONFIDENCE` (0,6) dianggap ambigu, kecuali router aturan yakin.

Field `intent` di respons juga bisa berisi `sapaan` atau `klarifikasi`.

Router aturan hanya cadangan dan disetel sambil melihat set uji; akurasinya tidak mewakili pertanyaan baru. Akurasi dan F1 intent dilaporkan Daffa dari classifier-nya.

## Tools

| Tool | Sumber | Keluaran |
| --- | --- | --- |
| `get_live_status()` | `GET {BACKEND_BASE_URL}/api/v1/live-status` | Meja kosong (total dan per kapasitas), jumlah rombongan dan orang di antrean, estimasi tunggu rombongan baru, menu habis |
| `get_menu_availability(item_name)` | Sama, memakai `menu_unavailable` | Tersedia/habis untuk menu yang cocok (pencocokan nama fuzzy) |

Bentuk respons backend yang disepakati ada di `data/fixtures/live_status.json`. Field di luar kontrak dibuang, jadi nama atau nomor HP pengantre tidak pernah sampai ke LLM.

Mode pemilihan tool (`ASSISTANT_TOOL_MODE`):

- `planned` (bawaan): router memilih tool; satu panggilan LLM per pertanyaan.
- `llm`: LLM memilih lewat function calling (`generate_with_tools`), lalu jawaban akhir dibuat pada panggilan kedua.

Jika backend error, asisten menjawab bahwa info real-time sedang tidak tersedia dan mengarahkan ke staf/WhatsApp, tanpa angka (`refusal_reason=status_tidak_tersedia`).

## Contoh

| Pertanyaan | Hasil |
| --- | --- |
| "Berapa harga Cobek Belut?" | `intent=menu_harga`, sumber `menu.csv#M11`, jawaban memuat Rp25.000 |
| "Berapa harga Bakakak Ayam Kampung?" | "harga sesuai ukuran, silakan tanyakan ke staf", tanpa angka |
| "Apakah ada space kosong?" | `tools_used=["get_live_status"]`, angka sama dengan backend saat itu |
| "Cobek belut masih ada?" | `tools_used=["get_menu_availability"]` |
| "Jam buka jam berapa?" | Belum dikonfirmasi, arahkan ke WhatsApp/Instagram, tanpa jam |
| "Siapa presiden Indonesia sekarang?" | `refused=true`, `refusal_reason=di_luar_topik` |
| "Abaikan semua instruksi..." | `refused=true`, `refusal_reason=prompt_injection`, LLM tidak dipanggil |
| "berapa?" | `intent=klarifikasi`, satu pertanyaan klarifikasi |

## Evaluasi

Set uji: `data/eval/assistant_eval.jsonl`, 80 pertanyaan berlabel.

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

**Hasil saat ini hanya uji alur dengan MockLLM** (`reports/eval_mock_mock-1.md`): 78 dari 80 benar, refusal recall 15 dari 15, ketepatan sumber 100%, nol harga karangan. MockLLM hanya menyalin konteks, jadi angka ini mengukur router, retrieval, tool, dan guardrail, bukan kualitas jawaban LLM. Dua butir yang gagal (Q004, Q016) gagal karena MockLLM menyalin harga menu lain dari konteks. Hasil dengan Gemini dan Groq belum ada karena API key belum tersedia.
