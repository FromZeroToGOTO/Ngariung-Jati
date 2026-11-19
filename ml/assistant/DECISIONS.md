# DECISIONS.md

Keputusan kecil yang tidak diatur di spesifikasi tugas, beserta alasannya. Urut per bagian. Tanggal awal: 19 November 2026.

## Lingkungan dan struktur

| # | Keputusan | Alasan |
| --- | --- | --- |
| 1 | Dokumen konteks proyek (Project Plan, jawaban PIC, foto menu) tidak ikut di-commit; hanya `menu_cabang2.csv` yang disalin menjadi `ml/assistant/data/menu.csv`. | Dokumen itu bahan kerja, bukan bagian kode; sumbernya tetap di dokumen tim. |
| 2 | Dikembangkan dan diuji di **Python 3.13** (3.11 tidak terpasang di mesin ini). Kode tidak memakai sintaks di atas 3.11. | Hanya 3.13 yang tersedia. Belum diuji langsung di 3.11. |
| 3 | Ditambah `pyproject.toml` (layout `src/`) supaya `pip install -e ml/assistant` berfungsi dan Daffa bisa `import sumping_ai`. Skrip tetap bisa jalan tanpa instalasi lewat `scripts/_bootstrap.py`. | `requirements.txt` saja tidak membuat package bisa di-import. |
| 4 | Modul tambahan di luar daftar spesifikasi: `kb/menu.py` (katalog menu), `reviews/gmaps_parser.py` (parser HTML), `evaluation.py` (logika evaluasi), `scripts/make_demo_reviews.py`, `scripts/_reviews_cli.py`. | Logika perlu bisa di-import oleh test; skrip tetap tipis. |
| 5 | Nama model tidak ada di kode. `.env.example` memberi saran `gemini-3.6-flash`, `gemini-embedding-2`, `openai/gpt-oss-120b` dari dokumentasi resmi yang dibaca 19 Nov 2026. | Spesifikasi melarang hardcode. Daftar model berubah cepat: cek ulang sebelum dipakai. |

## LLM dan embedding

| # | Keputusan | Alasan |
| --- | --- | --- |
| 6 | **Embedding lewat Gemini** (`GEMINI_EMBED_MODEL`), bukan model multibahasa lokal. Untuk test/offline dipakai embedding hashing deterministik (`mock-hash-256`). | Model lokal menambah unduhan besar (torch) dan memberatkan hosting gratis; test wajib tanpa jaringan. Groq tidak punya embedding, jadi saat `LLM_PROVIDER=groq` embedding tetap Gemini. |
| 7 | `gemini-embedding-2` diperlakukan khusus: tanpa `task_type` (pakai prefiks teks), tiap teks dibungkus `Content` sendiri, dan jumlah vektor yang kembali diperiksa. `gemini-embedding-001` memakai `task_type`. | Menurut dokumentasi, embedding-2 menggabungkan list menjadi satu vektor. Pemeriksaan jumlah vektor mencegah index rusak diam-diam bila perilaku API berbeda. **Belum diuji dengan API sungguhan.** |
| 8 | Satu koleksi ChromaDB per model embedding (`kb_<model>`). | Ganti model tidak menabrak dimensi vektor lama. |
| 9 | Cache disk hanya menyimpan respons (kunci = hash). Isi prompt tidak pernah ditulis ke disk maupun log. | Prompt bisa memuat teks pelanggan. |
| 10 | `ConfigError` (mis. API key kosong) tidak di-retry; JSON tidak valid di-retry. | Salah konfigurasi tidak sembuh dengan mengulang. |

## Knowledge base dan retrieval

| # | Keputusan | Alasan |
| --- | --- | --- |
| 11 | Selain satu chunk per menu dan per topik, ada **satu chunk daftar per kategori** (5 chunk). Total 72 chunk. | Pertanyaan "minuman apa saja?" butuh daftar utuh, bukan 5 item teratas. |
| 12 | Retrieval **hibrida**: vektor + pencocokan leksikal nama menu dan kata kunci topik (Indonesia/Inggris, toleran akhiran -nya/-kah). | Harga harus merujuk item yang tepat; nama menu lebih andal dicocokkan secara leksikal. |
| 13 | Ambang skor: **0,30** untuk embedding mock (dikalibrasi: pertanyaan relevan >= 0,38, di luar topik <= 0,26). **0,55 untuk Gemini adalah tebakan awal yang belum dikalibrasi**; kalibrasi dengan `python scripts/build_kb.py --probe "..."` lalu isi `RETRIEVAL_MIN_SCORE`. | Skala skor berbeda per model embedding dan belum ada API key untuk mengukurnya. |
| 14 | Tag internal `perlu_dicek` di `menu.csv` tidak dimasukkan ke teks chunk. Fakta bagian 7 (andalan, terlaris, dipesan bersama, belut cepat habis) ditaruh sebagai topik di `restaurant_info.md`. | Tag itu catatan tim, bukan info pelanggan. |
| 15 | Deskripsi menu ditulis konservatif; Cimplung, Garang Asem, dan Tahu Gejrot sengaja tidak dijelaskan rinci. Semua baris `perlu_dicek=true`. | Isi persisnya belum dikonfirmasi restoran. |

## Asisten

| # | Keputusan | Alasan |
| --- | --- | --- |
| 16 | Mode tool bawaan **`planned`**: router memilih tool, data real-time disisipkan ke prompt, satu panggilan LLM. Mode **`llm`** (function calling sungguhan) tersedia lewat `ASSISTANT_TOOL_MODE=llm`, dengan jaring pengaman: pertanyaan status tetap mendapat data real-time walau LLM tidak memanggil tool. | Satu panggilan per pertanyaan menghemat kuota free tier dan lebih deterministik untuk "jawaban sama dengan isi database". |
| 17 | LLM menjawab dalam JSON terstruktur (`answer`, `refused`, `refusal_reason`, `used_sources`). | `refused` dan sumber menjadi sinyal eksplisit, tidak ditebak dari teks. |
| 18 | Salam Sunda ditambahkan **oleh sistem, hanya pada giliran pertama sesi**; LLM dilarang menulis salam. | Konsisten dan tidak memakan batas kata di tiap jawaban. |
| 19 | Intent semu `sapaan` dan `klarifikasi` muncul di field `intent` respons (di luar lima intent classifier). | Sapaan dan pertanyaan klarifikasi bukan salah satu dari lima intent. |
| 20 | Cara antre dan booking masuk intent `info_outlet`; permintaan resep/cara memasak selalu `di_luar_topik` walau menyebut nama menu. | Data tidak memuat resep. |
| 21 | Kode `refusal_reason`: `di_luar_topik`, `prompt_injection`, `tidak_ada_di_data`, `data_pribadi`, `status_tidak_tersedia`, `layanan_tidak_tersedia`, `input_terlalu_panjang`, `input_kosong`. | Backend/frontend bisa membedakan alasan penolakan. |
| 22 | Bila model tidak mengisi `used_sources`, sumber dirujuk ke hasil retrieval teratas dan ditandai `sources_inferred` di trace (dihitung di laporan eval). | Jawaban hanya bisa berasal dari konteks yang diberikan; inferensi dilaporkan terbuka. |
| 23 | Router aturan (cadangan intent) disetel sambil melihat set uji 80 pertanyaan. Akurasi intent 100% di laporan mock **bukan** perkiraan kinerja pada pertanyaan baru. | Classifier sebenarnya tugas Daffa; router ini hanya cadangan. |
| 24 | Riwayat sesi di memori proses (maks. 6 giliran, 30 menit, maks. 2.000 sesi). Hilang saat restart dan tidak dibagi antarworker. | Paling sederhana untuk prototype. |

## Guardrail

| # | Keputusan | Alasan |
| --- | --- | --- |
| 25 | Harga: setiap nominal rupiah harus ada di `menu.csv` **dan** cocok dengan menu yang disebut di kalimat yang sama. Asisten tidak menghitung total. | Total 2 porsi (mis. Rp14.000) tidak ada di menu dan akan dianggap karangan; tagihan dihitung aplikasi. |
| 26 | Pelanggaran guardrail output: regenerasi satu kali dengan catatan perbaikan; jika masih melanggar, jawaban templat dari data. | Sesuai spesifikasi "regenerasi/ganti jika melanggar". |
| 27 | Setiap jam (mis. `10.00`, `jam 9`) di jawaban dianggap pelanggaran, kecuali cap waktu data real-time. | Tidak ada jam buka di data. |
| 28 | Batas 120 kata dengan toleransi 25%: dipangkas di batas kalimat bila melewati 150 kata. | Spesifikasi menulis "± maks. 120 kata". |
| 29 | Input > 500 karakter: 422 di API, dan penolakan sopan bila service dipanggil langsung. | Dua lapis validasi. |
| 30 | `AI_API_KEY` kosong: semua request ditolak 503 (fail closed). `/ai/roy/health` juga butuh key. | Layanan tidak boleh terbuka tanpa sengaja. |
| 31 | Ditambah `BACKEND_API_KEY` opsional (header `X-API-Key` ke backend) dan toleransi amplop `{"data": {...}}`. | Bentuk final endpoint Farrel belum dikunci. |

## Ulasan Google Maps

| # | Keputusan | Alasan |
| --- | --- | --- |
| 32 | Playwright hanya menavigasi; ekstraksi dilakukan BeautifulSoup dari HTML kartu ulasan di memori. Elemen identitas pengulas dibuang dari pohon HTML sebelum teks dibaca. HTML tidak pernah ditulis ke disk. | Parser bisa diuji dengan fixture tanpa browser, dan identitas tidak bisa ikut tersimpan walau selector meleset. |
| 33 | Bawaan `--headless`. Skrip menolak jalan bila sudah ada hasil untuk cabang itu (kecuali `--allow-rerun`). | Menegakkan "sekali jalan per cabang". |
| 34 | Nama kelas CSS di `scraper_selectors.yaml` adalah yang terakhir diketahui dan **belum diverifikasi terhadap halaman Google Maps saat ini**. Alur Playwright sudah diuji terhadap halaman tiruan lokal. | URL cabang belum diberikan, jadi skrip belum dijalankan ke Google Maps. |
| 35 | Duplikat: `review_id` sama, teks sama setelah normalisasi (termasuk ulasan pendek seperti "Mantap"), atau kemiripan >= 92 untuk teks >= 30 karakter. | Teks identik menyebabkan kebocoran latih/uji walau penulisnya berbeda. |
| 36 | Emoji dipertahankan (yang berulang diciutkan); ulasan tanpa satu kata pun dianggap kosong. | Emoji membawa sentimen. |
| 37 | Anonimisasi nama bersifat heuristik (sapaan + kata, dan daftar nama umum). Nama bermakna ganda ("indah", "sari") hanya disamarkan bila berhuruf besar. | Tidak ada NER; lebih baik salah menyamarkan daripada meloloskan. |
| 38 | File pelabelan **tidak memuat kolom rating**. Tiap pelabel mendapat 175 baris (50 overlap + 125). | Label manual tidak boleh terpengaruh bintang. |
| 39 | Karena ulasan asli belum ada, pipeline dibuktikan dengan **data demo sintetis** di `data/reviews/demo/` dan `reports/demo/`, bertanda `metode=sintetis_demo`, `sumber=demo_sintetis`. Label demo adalah simulasi. | Tanpa URL cabang scraping belum bisa dijalankan. Data demo tidak boleh dikutip sebagai hasil. |
| 40 | Augmentasi kelas minoritas (langkah 9) **belum dijalankan** karena belum ada data asli. | Baru relevan setelah distribusi rating asli diketahui. |

## Ringkasan survei

| # | Keputusan | Alasan |
| --- | --- | --- |
| 41 | "Keluhan" = kategori pada respons bersentimen **negatif** saja. | Definisi paling sederhana; netral sering bercampur pujian. |
| 42 | Minggu = `week_start` sampai 6 hari berikutnya; tidak dipaksa mulai Senin. | Paling sederhana; backend menentukan awal minggu. |
| 43 | Respons memuat field tambahan `changes` dan `generated_by` di luar kontrak inti. | Perubahan dari minggu sebelumnya diminta di 5.6 tetapi tidak ada di skema keluaran. |
| 44 | Narasi divalidasi (angka, kategori, 80-150 kata, tepat 3 saran); maksimal 2 regenerasi, lalu templat deterministik. Kategori dengan nol keluhan tidak boleh disebut sama sekali. | Menjamin tidak ada keluhan di luar data. |
| 45 | Endpoint menyimpan hasil per minggu selama file CSV tidak berubah. | Dashboard tidak memanggil LLM tiap kali dibuka. |

## Data dan aturan restoran

| # | Keputusan | Alasan |
| --- | --- | --- |
| 46 | Booking hanya hari biasa (Project Plan), walau jawaban PIC no. 7 menulis "hanya di weekend". | Jawaban no. 9-10 dan Project Plan konsisten; no. 7 kemungkinan salah tulis. Perlu dikonfirmasi. |
| 47 | Toleransi waiting list 5 menit dipakai di `restaurant_info.md` walau masih berstatus belum dikonfirmasi PIC. | Tertulis di bagian 9 spesifikasi tugas; dicatat di README sebagai hal yang menunggu konfirmasi. |
| 48 | `config/pricing.yaml` diisi dari halaman harga resmi yang dibaca sekali (19 Nov 2026) dengan `diperiksa_manual: false`. | Harga harus dicocokkan ulang oleh anggota tim sebelum dikutip. |
| 49 | Kode berada di `ml/assistant/` sebagai package mandiri (`pyproject.toml`, `src/`, `tests/` sendiri), tidak dilebur ke `ml/app/`. Port pengujian mandiri 8001. | Mengikuti `ml/README.md`: layanan AI berada di `ml/` dan port bawaan 8001. Layanan induk di `ml/app/` cukup memasang package ini lalu `include_router`, sehingga asisten tetap bisa diuji tanpa layanan induk. |
