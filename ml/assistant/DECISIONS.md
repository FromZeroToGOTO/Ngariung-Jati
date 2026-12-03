# DECISIONS.md

Keputusan kecil yang tidak diatur di spesifikasi tugas, beserta alasannya. Urut per bagian. Tanggal awal: 19 November 2026.

## Lingkungan dan struktur

| # | Keputusan | Alasan |
| --- | --- | --- |
| 1 | Dokumen konteks proyek (Project Plan, jawaban PIC, foto menu) tidak ikut di-commit; hanya `menu_cabang2.csv` yang disalin menjadi `ml/assistant/data/menu.csv`. | Dokumen itu bahan kerja, bukan bagian kode; sumbernya tetap di dokumen tim. |
| 2 | Dikembangkan dan diuji di **Python 3.13** (3.11 tidak terpasang di mesin ini). Kode tidak memakai sintaks di atas 3.11. | Hanya 3.13 yang tersedia. Belum diuji langsung di 3.11. |
| 3 | Ditambah `pyproject.toml` (layout `src/`) supaya `pip install -e ml/assistant` berfungsi dan Daffa bisa `import sumping_ai`. Skrip tetap bisa jalan tanpa instalasi lewat `scripts/_bootstrap.py`. | `requirements.txt` saja tidak membuat package bisa di-import. |
| 4 | Modul tambahan di luar daftar spesifikasi: `kb/menu.py` (katalog menu), `reviews/gmaps_parser.py` (parser HTML), `evaluation.py` (logika evaluasi), `scripts/make_demo_reviews.py`, `scripts/_reviews_cli.py`. | Logika perlu bisa di-import oleh test; skrip tetap tipis. |
| 5 | Nama model tidak ada di kode. `.env.example` memberi saran `gemini-3.8-flash` (sejak 24 Nov 2026; sebelumnya `gemini-3.6-flash`, yang kini disebut generasi sebelumnya dengan harga sama), `gemini-embedding-2`, dan `openai/gpt-oss-120b` dari dokumentasi resmi. | Spesifikasi melarang hardcode. Daftar model berubah cepat: cek ulang sebelum dipakai. |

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
| 13 | Ambang skor: **0,30** untuk embedding mock (dikalibrasi: pertanyaan relevan >= 0,38, di luar topik <= 0,26). **0,66 untuk `gemini-embedding-2`**, dikalibrasi 24 Nov 2026 pada 80 pertanyaan set uji (`reports/kalibrasi_retrieval_gemini.md`): skor teratas pertanyaan dalam topik 0,65–0,85 (yang tanpa kata kunci leksikal >= 0,661), di luar topik 0,51–0,72; dua di atas 0,66 (hotel, resep) sudah ditolak router. Tebakan awal 0,55 meloloskan 7 dari 10 pertanyaan di luar topik. Ganti model embedding = kalibrasi ulang. | Skala skor berbeda per model embedding; ambang memisahkan pertanyaan yang hanya bergantung pada kemiripan vektor. |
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
| 21 | Kode `refusal_reason` internal: `di_luar_topik`, `prompt_injection`, `tidak_ada_di_data`, `data_pribadi`, `status_tidak_tersedia`, `layanan_tidak_tersedia`, `input_terlalu_panjang`, `input_kosong`. Sejak no. 50 kode ini hanya dipakai evaluasi, log, dan pemilihan `tindakan`; API tidak mengirimnya. | Evaluasi perlu membedakan alasan penolakan; kontrak API tidak memuat field ini. |
| 22 | Bila model tidak mengisi `used_sources`, sumber dirujuk ke hasil retrieval teratas dan ditandai `sources_inferred` di trace (dihitung di laporan eval). | Jawaban hanya bisa berasal dari konteks yang diberikan; inferensi dilaporkan terbuka. |
| 23 | Router aturan (cadangan intent) disetel sambil melihat set uji 80 pertanyaan. Akurasi intent 100% di laporan mock **bukan** perkiraan kinerja pada pertanyaan baru. | Classifier sebenarnya tugas Daffa; router ini hanya cadangan. |
| 24 | Riwayat per `session_id` di memori proses (maks. 6 giliran, 30 menit, maks. 2.000 sesi) **hanya untuk evaluasi dan CLI**. API memakai `riwayat` dari backend (no. 55) dan tidak menyimpan obrolan. | Kontrak: obrolan tidak disimpan; layanan stateless juga aman untuk banyak worker. |

## Guardrail

| # | Keputusan | Alasan |
| --- | --- | --- |
| 25 | Harga: setiap nominal rupiah harus ada di `menu.csv` **dan** cocok dengan menu yang disebut di kalimat yang sama; untuk menu berharga per ukuran, harga varian mana pun dari menu itu sah (no. 53). Asisten tidak menghitung total. | Total 2 porsi (mis. Rp14.000) tidak ada di menu dan akan dianggap karangan; tagihan dihitung aplikasi. |
| 26 | Pelanggaran guardrail output: regenerasi satu kali dengan catatan perbaikan; jika masih melanggar, jawaban templat dari data. | Sesuai spesifikasi "regenerasi/ganti jika melanggar". |
| 27 | Setiap jam (mis. `10.00`, `jam 9`) di jawaban dianggap pelanggaran, kecuali yang berasal dari live-status: cap waktu status dan `jam_buka`/`jam_tutup` hari ini (no. 54). | Dokumen restoran tidak memuat jam; satu-satunya sumber jam adalah backend. |
| 28 | Batas 120 kata dengan toleransi 25%: dipangkas di batas kalimat bila melewati 150 kata. | Spesifikasi menulis "± maks. 120 kata". |
| 29 | Input > 500 karakter: 422 di API, dan penolakan sopan bila service dipanggil langsung. | Dua lapis validasi. |
| 30 | `AI_SERVICE_API_KEY` kosong: semua request `/ai/...` ditolak 503 (fail closed). `/ai/assistant/health` juga butuh key; hanya `GET /health` aplikasi mandiri yang terbuka. | Layanan tidak boleh terbuka tanpa sengaja; health check backend tidak membawa key. |
| 31 | Live-status dipanggil di `GET /api/v1/internal/live-status` dengan header `X-API-Key: <INTERNAL_API_KEY>`; amplop `{"status", "data"}` dibuka, jawaban tanpa amplop juga diterima. Field opsional (`restoran`, `booking_hari_ini`, `estimasi_menit`, `per_area`) boleh tidak ada. | Mengikuti kontrak bagian J; field opsional yang hilang tidak boleh membuat seluruh status dianggap mati. |

## Ulasan Google Maps

| # | Keputusan | Alasan |
| --- | --- | --- |
| 32 | Playwright hanya menavigasi; ekstraksi dilakukan BeautifulSoup dari HTML kartu ulasan di memori. Elemen identitas pengulas dibuang dari pohon HTML sebelum teks dibaca. HTML tidak pernah ditulis ke disk. | Parser bisa diuji dengan fixture tanpa browser, dan identitas tidak bisa ikut tersimpan walau selector meleset. |
| 33 | Bawaan browser terlihat (`--no-headless`) sejak 24 Nov 2026, karena mode headless mendapat tampilan terbatas tanpa tab Ulasan. Skrip menolak jalan bila sudah ada hasil untuk cabang itu (kecuali `--allow-rerun`, hanya bila hasil sebelumnya gagal/kosong). | Menegakkan "sekali jalan per cabang". |
| 34 | Selector diverifikasi 24 Nov 2026 pada halaman Google Maps kedua cabang (browser terlihat): tab Ulasan, kartu `div[data-review-id]` (kelas `jftiEf`), dan rating `role=img` "# bintang" cocok. Menu urutan, guliran, dan tombol "Lainnya" tidak bisa diverifikasi karena tampilan terbatas (no. 60). | Verifikasi hanya membaca struktur halaman (role, aria-label, nama atribut), tanpa menyimpan isi ulasan atau identitas. |
| 35 | Duplikat: `review_id` sama, teks sama setelah normalisasi (termasuk ulasan pendek seperti "Mantap"), atau kemiripan >= 92 untuk teks >= 30 karakter. | Teks identik menyebabkan kebocoran latih/uji walau penulisnya berbeda. |
| 36 | Emoji dipertahankan (yang berulang diciutkan); ulasan tanpa satu kata pun dianggap kosong. | Emoji membawa sentimen. |
| 37 | Anonimisasi nama bersifat heuristik (sapaan + kata, dan daftar nama umum). Nama bermakna ganda ("indah", "sari") hanya disamarkan bila berhuruf besar. | Tidak ada NER; lebih baik salah menyamarkan daripada meloloskan. |
| 38 | File pelabelan **tidak memuat kolom rating**. Tiap pelabel mendapat 175 baris (50 overlap + 125). | Label manual tidak boleh terpengaruh bintang. |
| 39 | Karena ulasan asli belum ada, pipeline dibuktikan dengan **data demo sintetis** di `data/reviews/demo/` dan `reports/demo/`, bertanda `metode=sintetis_demo`, `sumber=demo_sintetis`. Label demo adalah simulasi. | Tanpa URL cabang scraping belum bisa dijalankan. Data demo tidak boleh dikutip sebagai hasil. |
| 40 | Augmentasi kelas minoritas (langkah 9) **belum dijalankan** karena belum ada data asli. | Baru relevan setelah distribusi rating asli diketahui. |

## Ringkasan survei

| # | Keputusan | Alasan |
| --- | --- | --- |
| 41 | "Keluhan" = kategori pada respons bersentimen **negatif** saja (25 Nov 2026: sentimen `netral` diganti `campuran`, kategori jadi 8 topik). | Kategori tidak memuat sentimen per topik, jadi di respons `campuran` tidak diketahui topik mana yang dikeluhkan. |
| 42 | Periode = `dari` sampai `sampai` dari backend (CLI: `--dari`, bawaan 7 hari). Survei dikelompokkan per tanggal WIB dari `waktu` (UTC). | Kontrak: backend yang menentukan periode dan mengirim datanya. |
| 43 | API hanya mengirim field kontrak (`ringkasan`, `poin_positif`, `poin_perbaikan`, `model_versi`). Statistik lengkap (termasuk perubahan dari periode sebelumnya bila datanya ada) hanya muncul di keluaran CLI sebagai `statistik`. | Backend memvalidasi jawaban AI; field di luar kontrak berisiko ditolak. Backend menghitung `statistik` sendiri. |
| 44 | `poin_perbaikan` (maks. 3 keluhan teratas + saran + satu kutipan anonim) dan `poin_positif` disusun deterministik. Hanya `ringkasan` yang ditulis LLM dan divalidasi (angka, 80-150 kata; kalimat berisi isyarat keluhan, termasuk bentuk berimbuhan seperti "mengeluhkan", hanya boleh menyebut kategori keluhan); maksimal 2 regenerasi, lalu templat. | Menjamin tidak ada keluhan di luar data, sambil tetap boleh menyebut hal yang dipuji. |
| 45 | Endpoint menyimpan hasil untuk request yang identik (hash isi request, maks. 64 entri di memori). | Dashboard tidak memanggil LLM tiap kali dibuka. |

## Data dan aturan restoran

| # | Keputusan | Alasan |
| --- | --- | --- |
| 46 | Booking hanya hari biasa (Project Plan), walau jawaban PIC no. 7 menulis "hanya di weekend". | Jawaban no. 9-10 dan Project Plan konsisten; no. 7 kemungkinan salah tulis. Perlu dikonfirmasi. |
| 47 | Toleransi waiting list 5 menit dipakai di `restaurant_info.md` walau masih berstatus belum dikonfirmasi PIC. | Tertulis di bagian 9 spesifikasi tugas; dicatat di README sebagai hal yang menunggu konfirmasi. |
| 48 | `config/pricing.yaml` diisi dari halaman harga resmi yang dibaca sekali (19 Nov 2026) dengan `diperiksa_manual: false`. | Harga harus dicocokkan ulang oleh anggota tim sebelum dikutip. |
| 49 | Kode berada di `ml/assistant/` sebagai package mandiri (`pyproject.toml`, `src/`, `tests/` sendiri), tidak dilebur ke `ml/app/`. Port pengujian mandiri 8001. | Mengikuti `ml/README.md`: layanan AI berada di `ml/` dan port bawaan 8001. Layanan induk di `ml/app/` cukup memasang package ini lalu `include_router`, sehingga asisten tetap bisa diuji tanpa layanan induk. |

## Penyelarasan dengan kontrak tim (23 November 2026)

Setelah menarik `main` (kontrak API dan skema database dari Juanda), layanan ini disesuaikan dengan `docs/kontrak-api.md` (draf v1, dikunci 22–29 Nov) dan data awal backend.

| # | Keputusan | Alasan |
| --- | --- | --- |
| 50 | API mengikuti kontrak bagian "Kontrak layanan AI": field bahasa Indonesia, JSON polos, `model_versi` di setiap jawaban. `POST /ai/assistant/chat` menerima `pesan`, `riwayat`, `konteks`, `waktu` dan menjawab `jawaban`, `tindakan`, `model_versi`. `POST /ai/survey/summary` menggantikan `GET ...?week_start=`. | Kontrak adalah kesepakatan bersama; backend satu-satunya pemanggil. Detail diagnostik (intent, sumber, alasan tolak) tetap ada di `AssistantResponse` untuk evaluasi dan log. |
| 51 | `tindakan` dipilih deterministik dari intent dan data: menu -> `/menu`; meja penuh dan penanya belum antre -> `/antrean/daftar`; booking -> `/booking`; tidak ada data atau backend mati -> link WA outlet. Maks. 2, label mengikuti bahasa penanya. | Kontrak hanya mengizinkan empat jenis link; aturan tetap lebih aman daripada membiarkan LLM membuat link. |
| 52 | `model_versi` = `<provider>:<model>` (mis. `gemini:gemini-3.6-flash`) bila dijawab LLM, `templat` bila dijawab aturan/templat. | Backend dan laporan bisa membedakan jawaban model dan jawaban cadangan. |
| 53 | Harga per ukuran diambil dari seed backend (`api/src/db/seeds/04_menu.js`, konfirmasi tim 22 Nov): kolom baru `varian_harga` di `menu.csv` (`Sedang=120000;Besar=125000`). D13 diganti nama menjadi "Kopi Susu Panas" mengikuti seed. Topik `harga-sesuai-ukuran` menjadi `harga-per-ukuran`. | Live-status melaporkan menu habis lewat **nama** menu dan varian, jadi nama dan varian harus sama dengan database. |
| 54 | Jam buka tidak ditulis di `restaurant_info.md`. Asisten membaca `restoran.jam_buka`/`jam_tutup`/`buka` dari live-status (pertanyaan jam buka dan booking hari ini memanggil tool). Tanpa live-status, asisten menjawab jam buka belum bisa dipastikan dan mengarahkan ke WA/Instagram. | Jam 09:00–18:00 adalah keputusan tim yang disimpan di `settings` backend dan bisa diubah manager; menyalinnya ke dokumen membuat jawaban basi. |
| 55 | Layanan stateless: riwayat dari `riwayat` backend (dipasangkan pengguna-asisten, maks. 6 giliran dipakai). Topik giliran sebelumnya untuk pertanyaan lanjutan diturunkan dengan router aturan dari pesan pengguna terakhir. | Kontrak: obrolan tidak disimpan di database maupun layanan AI. |
| 56 | `konteks` (antrean/kunjungan milik penanya) masuk prompt sebagai blok "DATA PELANGGAN INI" hanya untuk pertanyaan status dan pesanan. Pertanyaan status dengan `konteks.antrean` tetap dijawab dari konteks itu walau live-status mati. | Data milik penanya boleh dipakai untuk menjawabnya sendiri; tidak relevan untuk pertanyaan menu. |
| 57 | `waktu` permintaan diberikan ke LLM sebagai hari dan tanggal WIB saja (mis. "Sabtu, 12 Desember 2026 (akhir pekan)"), tanpa jam. | Membantu pertanyaan booking (hari biasa/akhir pekan) tanpa membuka celah jam karangan. |
| 58 | `/ai/roy/health` diganti `/ai/assistant/health`. Fungsi `assistant_model_status()` mengembalikan `siap`/`terbatas` untuk `model.assistant` di `GET /health` layanan induk; aplikasi mandiri punya `GET /health` berbentuk kontrak. | Kontrak hanya punya `GET /health` milik layanan induk; nama endpoint dibuat netral. |
| 59 | Nama env mengikuti `api/.env.example`: `AI_SERVICE_API_KEY` (masuk) dan `INTERNAL_API_KEY` (keluar ke backend). Nama lama `AI_API_KEY` dan `BACKEND_API_KEY` tetap diterima. Port pengujian 8001 = `AI_SERVICE_URL` bawaan backend. | Satu nama untuk satu kunci di seluruh repo mengurangi salah konfigurasi saat integrasi. |

## Data ulasan dan alat evaluasi (24 November 2026)

| # | Keputusan | Alasan |
| --- | --- | --- |
| 60 | Google Maps memberi **tampilan terbatas** pada browser tanpa login: hanya 5 ulasan per tempat, "Lihat ulasan lainnya" dan urutan meminta login. Scraper berhenti dengan alasan `tampilan_terbatas_google`, menyimpan ulasan yang terlihat, dan **tidak** login otomatis atau menyamarkan browser. Hasil uji: 5 ulasan Cabang 2 + 5 ulasan Cabang 1 (teks terpotong, tidak di-commit). | Melewati pembatasan akses melanggar batasan scraping tim dan aturan Google serta berisiko bagi akun anggota tim. Data lengkap diambil lewat jalur sah (no. 61) atau salin manual. |
| 61 | Importer ekspor pemilik Google Business Profile (`scripts/import_owner_reviews.py`) sebagai jalur utama data lengkap, karena owner sudah memberi izin. Format mengikuti resource *Review* Business Profile API (`starRating`, `comment`, `createTime`, `reviewReply`); terjemahan otomatis Google dibuang; data pengulas tidak dibaca; `metode=ekspor_pemilik`. Format ekspor Takeout sungguhan belum dilihat, jadi importer mungkin perlu disesuaikan. | Pemilik punya akses resmi ke semua ulasannya; tanggal ulasan juga persis, bukan perkiraan dari tanggal relatif. |
| 62 | Evaluasi ringkasan survei (`scripts/eval_summary.py`): minggu Senin–Minggu dengan respons terbanyak (bawaan 8) ditambah satu minggu kosong; dicatat kelolosan validasi narasi akhir, kategori `poin_perbaikan` vs data, panjang, pesan minggu kosong, serta percobaan/penolakan narasi LLM. | Mengikuti rencana uji Project Plan ("bandingkan ringkasan dengan statistik minggu tersebut, lalu coba minggu tanpa data") dan menghemat kuota LLM. |
| 63 | `scripts/check_integration.py` memeriksa dua arah kontrak (live-status backend dengan `INTERNAL_API_KEY`; endpoint AI dengan `AI_SERVICE_API_KEY`) dan memberi penyebab kegagalan yang spesifik. | Integrasi minggu 3 melibatkan tiga pemilik bagian; pesan yang jelas mempercepat perbaikan. |
| 64 | `--reports-dir` pada skrip pipeline ulasan kini juga memindahkan kamus data (sebelumnya tetap ditulis ke `docs/` repo walau folder laporan diganti). | Uji coba di folder sementara tidak boleh mengubah dokumen repo. |
| 65 | Kuota free tier Gemini ternyata sangat kecil: `gemini-3.8-flash` hanya **20 permintaan generasi per hari per project** (pesan 429 `RESOURCE_EXHAUSTED`, 24 Nov 2026). Kuota habis sehingga evaluasi 80 pertanyaan dengan model itu menghasilkan jawaban templat semua; laporannya dibuang karena tidak sah. Atas permintaan pengguna, perbandingan model dijalankan pada **dua model Groq** (`openai/gpt-oss-120b` vs `openai/gpt-oss-20b`), dengan embedding tetap `gemini-embedding-2` (kuota embedding terpisah). Evaluasi Gemini 3.5 Flash-Lite sempat berjalan 5 butir (semua benar) lalu dihentikan untuk menghemat kuota. | Free tier 20 permintaan/hari tidak cukup untuk evaluasi maupun untuk melayani pelanggan; Groq tidak berbagi kuota dengan Gemini. Perbandingan dengan Gemini dilanjutkan bila memakai tier berbayar atau kuota harian cukup. |
| 66 | Error 429 kini menunggu jeda yang disarankan server (header `retry-after` atau teks "try again in 1.1s"), maksimal 60 detik; saran yang lebih lama (kuota harian, mis. "retry in 4h42m") tidak ditunggu sehingga provider cadangan langsung menjawab. Evaluasi Groq dijalankan dengan `LLM_RPM=0` agar laju diatur saran server, bukan pembatas klien yang juga menahan embedding. | Free tier Groq `gpt-oss-120b` dibatasi 8.000 token per menit (±3 panggilan asisten, karena satu panggilan meminta ±2.700 token termasuk cadangan keluaran). Backoff lama 0,5–4 detik membuat 15 dari 80 pertanyaan gagal pada percobaan pertama evaluasi. |
| 67 | **Keputusan model:** model utama Groq `openai/gpt-oss-120b`. Untuk fallback otomatis yang tahan kuota habis dipasang provider lain, `LLM_FALLBACK_PROVIDER=gemini` dengan `GEMINI_MODEL=gemini-3.5-flash-lite` (baru diuji 5 butir, semua benar; evaluasi penuh menunggu kuota). `gpt-oss-20b` menjadi alternatif manual yang lebih murah. | Hanya 120b yang memenuhi semua target keras (refusal recall 100%, nol harga karangan, real-time 12/12). Akurasinya sama dengan 20b (96,2%), tetapi kesalahan 120b berasal dari batas laju (dijawab templat), sedangkan 20b tiga kali menjawab kurang lengkap dan mengabaikan instruksi baru. Gemini 3.8 Flash tidak layak di free tier (20 permintaan/hari). |
| 68 | Perbaikan dari hasil evaluasi: (a) prompt meminta jumlah antrean dan estimasi tunggu saat meja penuh, dan mempertahankan keterangan "belum dikonfirmasi/tanyakan ke staf"; (b) pencocok fakta Q029, Q045, Q050, Q055 diperluas dengan sinonim yang jelas sama maknanya, lalu kedua run dinilai ulang dari jawaban tersimpan (model tidak dipanggil lagi, catatan ada di laporan); (c) aturan pemilihan model mewajibkan semua target keras Definition of Done, termasuk real-time cocok fixture. | Sesuai jadwal minggu 4 ("perbaiki dari hasil evaluasi"). Penilaian ulang hanya memperbaiki pencocok yang menolak jawaban benar, bukan mengubah jawaban. |
| 69 | Evaluasi mock mengabaikan `LLM_RPM` dari `.env` karena LLM tiruan berjalan lokal. Untuk layanan API yang dipanggil backend (batas tunggu 10 detik), disarankan `LLM_TIMEOUT_SECONDS=6`, `LLM_MAX_RETRIES=1`, `LLM_RETRY_AFTER_MAX_SECONDS=2`. | Tanpa itu, klien bisa menunggu lebih lama dari batas backend sehingga backend memakai jawaban cadangannya sendiri, padahal provider cadangan di layanan AI masih bisa menjawab. |

## Data menu dari tim data (28 November 2026)

| # | Keputusan | Alasan |
| --- | --- | --- |
| 70 | `data/menu.csv` diganti file menu dari tim data (Devario). ID, nama, harga, harga per ukuran, dan penanda andalan/terlaris/sering habis sama persis dengan versi sebelumnya dan seed backend. Kategori kini berupa kode backend (`aneka_gorengan`) yang diubah menjadi label (`Aneka Gorengan`) saat dimuat; kolom `varian` dipisah `\|` dan ditampilkan sebagai "Sedang / Besar"; kolom tambahan (`kelas_masak`, `tersedia`, `deskripsi`, `catatan`, `keterangan_harga`) diabaikan, deskripsi tetap dari `menu_descriptions.csv`. Dua penyesuaian lokal: satuan Bakakak dan tiga menu Nila `ekor` (file sumber: `porsi`), dan tag Cimplung `camilan;perlu_dicek` (file sumber: `camilan;ubi;goreng;vegetarian`). | Formatnya sama dengan backend, jadi penggantian berikutnya cukup menyalin file. Satuan `ekor` sesuai menu asli restoran (`docs/context/menu_cabang2.csv`) dan keputusan tim 28 Nov 2026. Isi Cimplung belum dikonfirmasi PIC (eval Q022 melarang "ubi", "singkong", "gula aren"), tidak tercantum di menu asli maupun seed backend, dan file sumber sendiri tidak konsisten (tag "ubi", deskripsi "singkong"). `test_unconfirmed_menu_content_stays_out_of_the_kb` menjaga ini bila file diganti lagi. |
| 71 | Tag `perlu_dicek` kini berpengaruh pada jawaban: chunk KB menu itu mendapat baris berpenanda `BELUM_DIKONFIRMASI`, dan bila jawaban merujuk menu itu tanpa menyebut "konfirmasi" atau "staf", service menambahkan kalimat tetap "Rincian <menu> (bahan, cara masak, dan rasa) belum dikonfirmasi restoran, silakan tanyakan ke staf kami." | Keterangan yang hanya ada di deskripsi sering dilewatkan LLM. Q022 diulang 5 kali dengan Groq `gpt-oss-120b`: data lama 3/5, data baru 0/5, dengan baris KB saja 1/5, dengan kalimat tetap 5/5. Eval ulang kategori menu_harga, penjelasan_menu_sunda, dan english (29 butir): 29/29, ketepatan sumber 100%, nol harga karangan. |
| 72 | KB 2 Des 2026: 6 topik baru di `restaurant_info.md` (pre-order, hapus/batal pesanan, panggil pelayan, pajak & biaya tambahan, survei & ulasan menu, porsi untuk rombongan) dan jawaban PIC `docs/info-pic.md` (libur nasional tetap buka, booking hanya hari kerja non-libur, terlaris + Cimplung & Ayam Goreng Bawang). Teks KB tanpa jam dan tanpa angka persen. Eval Q050 kini mengharapkan "tidak menerima booking saat libur nasional". | Fitur tim 30 Nov–1 Des belum dikenal asisten. Guardrail menolak jam di luar data real-time dan menganggap persen sebagai promo, jadi angka seperti itu tidak boleh ada di dokumen yang dikutip LLM; `test_info_chunks_pass_output_guardrails` menjaganya. |
| 73 | Menu asisten dibaca dari backend: `GET /api/v1/public/menu` (menu aktif + harga per varian) dan `GET /api/v1/public/info` (`pajak_persen`), cache `MENU_CACHE_SECONDS` (30), cadangan salinan terakhir lalu `menu.csv`. Mode `MENU_SOURCE_MODE` mengikuti `LIVE_STATUS_MODE`. Data kurasi `menu.csv` (id `Mxx`, deskripsi, `perlu_dicek`, `sering_habis`) ditempel ke menu backend yang namanya sama; nama yang tidak dikenal memakai id `DB<id>` + `perlu_dicek`. Topik "Harga per ukuran" dibuat dari katalog; tarif pajak ditambahkan ke topik pajak; guardrail mengizinkan angka persen hanya bila sama dengan tarif itu di kalimat tentang pajak. | Temuan S2: harga di Kelola menu berubah tetapi asisten memakai CSV statis dan guardrail menolak harga baru. Endpoint publik sudah ada, jadi kontrak API tidak berubah. Katalog diganti di semua komponen saat menu berubah; teks chunk langsung baru, index vektor disinkronkan di thread latar belakang (hanya chunk berubah). Uji terhadap api asli (DB terpisah): 53/53 menu cocok id menu.csv, ubah harga dan nonaktifkan menu terbaca, 14/14 OK. |

## Dataset klasifikasi survei Daffa (4 Desember 2026)

| No | Keputusan | Alasan |
| --- | --- | --- |
| 74 | Data uji berlabel untuk Project Plan memakai dataset klasifikasi survei Daffa (`ml/survei/data/dataset_uji_latih_v4.xlsx`: 210 ulasan uji asli, 246 latih asli + 594 sintetis, 330 cadangan), bukan keluaran pipeline ulasan folder ini. Validasi, kunci hash, dan pemeriksaan dua pelabel dikerjakan oleh `scripts/survey_dataset.py` dengan skema label kontrak (positif/negatif/campuran + 8 kategori). | Pipeline folder ini hanya mendapat 5 ulasan per cabang dan memakai skema label lama; model survei sudah dievaluasi Daffa pada dataset itu (LLM dipilih, IndoBERT dan TF-IDF pembanding). Menilai ulang data yang benar-benar dipakai lebih berguna daripada membuat set uji kedua. |
| 75 | Yang di-hash adalah bentuk tetap Data_Uji (kolom label + teks, urut id, UTF-8, LF), disimpan di `ml/survei/data/test_set_locked.csv` (tidak di-commit). File kunci `data/reviews/labeling/survey_test_set.lock` di-commit. Penguncian ulang butuh `--force` dan catatan alasan. | Byte xlsx berubah setiap disimpan ulang walau isinya sama. Teks ulasan asli tidak boleh masuk repo, tetapi hash-nya boleh, sehingga pemegang xlsx yang sama bisa memverifikasi. |
| 76 | Pemeriksaan dua pelabel: Roy melabeli ulang 50 ulasan data uji (acak bertingkat sentimen × cabang, seed 42) secara mandiri, dengan lembar yang tidak memuat label Daffa maupun rating bintang. Klaim "sepakat 50 dari 50" di `ml/survei/README.md` tidak dikutip karena pelabelan kedua belum pernah dilakukan (konfirmasi Daffa, 4 Des). | Kappa hanya bermakna bila kedua pelabel bekerja terpisah. Rating disembunyikan karena 24 dari 210 label uji memang tidak searah rating (`konflik_rating`). |
| 77 | Pola akun media sosial di `anonymize.py` wajib mengandung huruf. | Validasi menemukan harga "@2.500" terbaca sebagai akun (salah tangkap). |
| 78 | `openpyxl` tidak ditambahkan ke dependensi package; skrip memberi pesan pemasangan bila belum ada. | Hanya dibutuhkan skrip dataset di laptop pengembang, tidak di image layanan. |

## Asisten memakai intent classifier Daffa (4 Desember 2026)

| No | Keputusan | Alasan |
| --- | --- | --- |
| 79 | Asisten disambungkan ke `POST /ai/intent` (kontrak no. 9): header `X-API-Key`, balasan `{intents[1-2], ambigu}`, batas 2 detik, gagal = router aturan. 10 label Daffa dipetakan ke 5 jalur asisten (`REMOTE_INTENTS` di `intent.py`); label asli disimpan di `IntentResult.label` dan log, serta menentukan topik KB yang selalu disertakan di urutan teratas (`LABEL_DEFAULT_TOPICS`; uji ujung ke ujung: keluhan "makanannya dingin" sebelumnya hanya mendapat topik "Cara memesan"). Produksi: `INTENT_URL=http://localhost:8001/ai/intent` di `docker-compose.prod.yml`, bisa dimatikan dengan nilai kosong. | Keputusan tim (Daffa, 4 Des): "gabung aja", sebelum minggu 4 yang tidak boleh menambah fitur. Klien lama memakai format usulan `{"intent","confidence"}` tanpa API key, sehingga jawaban endpoint asli selalu ditolak. Memetakan label lebih kecil risikonya daripada menambah 5 jalur jawaban baru menjelang demo. |
| 80 | Penjaga tetap di sisi asisten: sapaan murni tidak memanggil classifier; `di_luar_topik` classifier tidak menolak cepat bila aturan menemukan topik restoran; `sapaan` classifier kalah dari aturan yang menemukan topik; classifier ragu (`ambigu` atau keyakinan < 0,6) kalah dari aturan yang yakin. | Penolakan keliru lebih merugikan daripada jawaban dari jalur yang sedikit kurang tepat; evaluasi asisten menargetkan penolakan keliru 0. Semua kasus ini dikunci di `tests/test_intent_tools.py`. |
| 81 | Risiko yang diterima: satu panggilan LLM tambahan per pertanyaan (kuota Groq dan `LLM_RPM` yang sama) dan latensi sampai +2 detik. Evaluasi 80 pertanyaan belum diulang dengan classifier aktif. | Bila kuota/latensi bermasalah saat demo, `INTENT_URL=` (kosong) mengembalikan perilaku lama tanpa deploy kode. |
