# Catatan keterbatasan sistem

## Yang belum terbukti (per 10 Desember 2026)

| Hal | Keadaan | Yang dibutuhkan |
| --- | --- | --- |
| Kualitas jawaban dengan LLM sungguhan | Diukur pada pertanyaan buatan tim: 24 Nov dua model Groq 96,2% (80 butir); 5 Des jalur produksi (classifier Daffa + `gpt-oss-120b`) 80/80 butir inti dan 11/12 butir topik baru, 6 Des dengan prompt akhir tetap 80/80; 10 Des setelah KB mengikuti perubahan aplikasi, 23/23 butir yang konteksnya berubah (`docs/asisten_ai.md`). Belum diukur pada pertanyaan pelanggan sungguhan | Uji coba dengan pelanggan/staf saat demo, lalu tambah butir set uji dari pertanyaan nyata |
| Perbandingan model dan keputusan model | `reports/llm_comparison.md` (6 Des) membandingkan Groq `gpt-oss-120b` dan cadangan Gemini `gemini-3.5-flash-lite` di jalur produksi dengan prompt akhir; perbandingan 24 Nov antar dua model Groq disimpan di `reports/llm_comparison_24nov.md`. Gemini: 79/80 inti dan 12/12 topik baru, tetapi lebih lambat (p50 / p95 5,2 / 12,0 detik; ±1/3 jawaban lebih dari 6 detik, `DECISIONS.md` no. 87). `GEMINI_THINKING_BUDGET=0` ditolak model ini, dan thinking bukan penyebab lambatnya (no. 89) | Ukur latensi Gemini dari server |
| Pemanggilan Gemini dan Groq | Sudah dicoba dengan API sungguhan: embedding `gemini-embedding-2`, generasi Groq, dan Gemini 3.5 Flash-Lite (92 butir, 5 Des, tanpa jawaban templat dengan jeda 6 detik). Saat batas laju free tier tercapai, sebagian panggilan dijawab templat | Tier berbayar untuk pemakaian sungguhan |
| Ambang skor retrieval untuk `gemini-embedding-2` | Dikalibrasi 0,66 pada 80 pertanyaan set uji (24 Nov, `reports/kalibrasi_retrieval_gemini.md`); pertanyaan pelanggan sungguhan bisa berbeda | Kalibrasi ulang bila model embedding diganti atau banyak penolakan keliru |
| Pengumpulan ulasan Google Maps | Scraper sudah dijalankan untuk kedua cabang, tetapi Google Maps memberi tampilan terbatas tanpa login: hanya 5 ulasan per cabang | Ekspor ulasan dari pemilik (`import_owner_reviews.py`) atau salin manual |
| Dataset ulasan, label manual, kappa, set uji terkunci | (4 Des) Memakai dataset Daffa: 210 ulasan uji asli, divalidasi dan dikunci hash; model LLM dipilih untuk layanan (`docs/dataset_ulasan.md`). Label uji dari Daffa; 50 di antaranya dilabeli ulang secara mandiri (6 Des): kappa sentimen 3 kelas 0,877, label lain 0,947–1,000 (`reports/survey_label_agreement.md`); 9 perbedaan di 8 ulasan belum diputuskan. Data uji didominasi Cabang 1 (164 dari 210) dan sengaja seimbang positif/negatif | Putuskan perbedaan bersama Daffa; bila label berubah, kunci ulang set uji dan hitung ulang skor model (`DECISIONS.md` no. 90) |
| Integrasi dengan backend Express, endpoint intent, dan layanan induk | Kontrak v1 dikunci 22–29 Nov. Backend memanggil chat asisten dan ringkasan survei (`GET /surveys/summary` → `POST /ai/survey/summary`); asisten membaca live-status, menu publik, dan tarif pajak dari backend; `check_integration.py all` lolos dua arah di mode mock (28 Nov); router asisten dipasang di layanan induk; classifier intent Daffa diuji dengan Groq sungguhan di container (4 Des). Belum dijalankan di server produksi dengan data backend sungguhan | Uji di server bersama Juanda: `GET /ai/assistant/health` (`menu.sumber = backend`) dan `check_integration.py all` dari dalam container `ml` |
| Python 3.11 | Dikembangkan dan diuji di 3.13 | Menjalankan `pytest` di 3.11 |

## Data

- **Data operasional adalah simulasi.** Status meja, antrean, dan pesanan di prototype berasal dari simulator, bukan operasi restoran yang sebenarnya. Jawaban real-time asisten hanya sebenar data backend.
- **Ulasan Google Maps terbatas dan cenderung positif.** Kelas negatif dan netral kemungkinan sedikit, sehingga model survei bisa kurang peka terhadap keluhan. Cadangan: ulasan Cabang 1 dan komentar buatan LLM khusus data latih.
- **Ulasan bukan komentar survei.** Gaya dan panjangnya berbeda dari komentar survei di aplikasi; model yang dilatih dari ulasan perlu dicek lagi pada komentar survei asli.
- **Tanggal ulasan hanya perkiraan bulan** karena Google Maps menampilkan tanggal relatif. Analisis mingguan atas ulasan memakai hari buatan.
- **Label latih adalah label lemah**: sentimen dari bintang (ulasan bintang 5 bisa memuat keluhan), kategori dari LLM atau aturan kata kunci.
- **Anonimisasi teks bersifat heuristik.** Nama tanpa sapaan yang tidak ada di daftar bisa lolos.
- **Sebagian teks ulasan uji terpotong.** Pelabel kedua menemukan 2 dari 50 teks sampel yang berhenti di tengah kalimat (`c1_0957`, `c1_0959`), jadi labelnya hanya mencerminkan bagian yang terlihat. Jumlahnya di seluruh 210 data uji belum dihitung.
- **Deskripsi menu masih draf** (`perlu_dicek=true` di semua baris) dan belum diperiksa restoran. `menu.csv` sudah memakai versi tim data (28 Nov 2026), tetapi seed backend belum disamakan dengannya (tag dan kelas masak berbeda), dan tag `vegetarian` di versi itu belum dikonfirmasi restoran.

## Info yang belum dikonfirmasi PIC

Sudah terjawab: harga per ukuran Bakakak Ayam Kampung dan Nila (konfirmasi tim 22 Nov 2026); jam buka 09.00–18.00,
libur nasional tetap buka, gabung meja sampai 30 orang, dan menu terlaris (jawaban PIC 30 Nov, `docs/info-pic.md`);
pajak 10% di atas harga menu tanpa service charge (keputusan PIC 30 Nov). Jam buka dan tarif pajak tetap dibaca dari
backend (live-status dan `GET /public/info`) karena bisa diubah manager; bila live-status tidak tersedia, asisten tidak
menyebut jam.

Yang masih menunggu PIC (daftar pertanyaan disiapkan 5 Des 2026). Asisten tidak menjawabnya dengan angka atau
kepastian, atau menyampaikannya sebagai aturan sistem:

- Kapasitas tiap meja. Seed backend memakai asumsi 18 meja indoor 4 kursi, 3 saung 4 kursi, dan 6 saung 6 kursi;
  asisten hanya menyebut angka kapasitas dari live-status.
- Booking hanya Senin–Jumat dan bukan tanggal merah: keputusan tim karena jawaban PIC no. 7 dan 9–10 bertentangan
  (`DECISIONS.md` no. 46). Asisten menyampaikannya karena sistem booking memang menolak tanggal lain.
- Aturan booking rinci (jam 09:00–17:00, maks. 10 rombongan per hari, paling lambat 6 jam sebelumnya, paling jauh
  14 hari): keputusan tim. Asisten mengarahkan ke halaman Booking dan hanya menyebut sisa kuota hari ini dari
  live-status.
- Toleransi waiting list 5 menit (dipakai di jawaban dan sistem, tetapi belum dikonfirmasi tertulis).
- Isi menu Cimplung, Garang Asem, dan Tahu Gejrot, serta apakah tumisan dan lalapan bertag `vegetarian` memakai terasi.
- Deskripsi 53 menu (semua masih `perlu_dicek=true`).
- Fasilitas di luar parkir, mushola, toilet, dan baby chair (mis. wifi).

## Asisten

- **Bergantung pada kuota LLM gratis, dan kuotanya kecil.** Groq `gpt-oss-120b` (model utama) dibatasi 8.000 token per menit dan ±200 ribu token per hari, dipakai bersama oleh classifier intent, analisis survei, dan ringkasan. Diukur 5 Des 2026: satu pertanyaan ke asisten ±4.100 token (classifier ±2.230 + jawaban ±1.900), jadi ±45–50 pertanyaan per hari dan ±2 per menit; tanpa classifier ±100 per hari. Cukup untuk demo bila kunci yang sama tidak dipakai untuk eval di hari itu, tidak cukup untuk jam ramai restoran; untuk pemakaian sungguhan perlu tier berbayar (±$0,0008 per pertanyaan). Bila kuota habis, asisten pindah ke provider cadangan (Gemini); bila semuanya gagal, hanya pertanyaan status real-time, antrean penanya, dan harga menu yang masih terjawab (dari templat), sisanya diarahkan ke staf.
- **Latensi** (5 Des, tanpa antre batas laju): jawaban LLM p50 2,6 / p95 3,7 detik, ditambah classifier p50 0,76 / p95 1,29 detik di produksi. Backend menunggu paling lama 10 detik sebelum memakai jawaban cadangannya. Saat kuota per menit penuh, klien menunggu saran jeda server paling lama 2 detik di produksi (`DECISIONS.md` no. 69) lalu pindah ke cadangan, jadi jawaban saat ramai bisa lebih lambat. Cadangan Gemini lebih lambat (p50 5,2 / p95 12,0 detik, diukur dari laptop); 26 dari 76 jawaban melewati batas 6 detik produksi, jadi saat Groq gagal sebagian jawaban memakai templat (`DECISIONS.md` no. 87). Latensinya berubah-ubah menurut beban server penyedia (butir yang 11–16 detik pada 5 Des hanya ±1,5 detik pada 6 Des); mematikan thinking tidak bisa dipakai karena model menolaknya (no. 89).
- **Bahasa**: Indonesia dan Inggris. Pertanyaan berbahasa Sunda dijawab dalam bahasa Indonesia. Deteksi bahasa memakai daftar kata sederhana dan bisa salah pada kalimat pendek.
- **Intent memakai classifier Daffa** (`/ai/intent`, sejak 4 Des 2026) dengan router kata kunci sebagai cadangan. Jalurnya dievaluasi 4 Des (99% pada 80 butir inti, 92% vs 50% aturan pada 12 butir topik baru) dan isi jawabannya 5 Des (80/80 inti, 11/12 topik baru; `docs/asisten_ai.md`). Jawaban classifier dalam eval diputar ulang dari cache 4 Des, jadi perubahan prompt classifier sesudahnya perlu diuji ulang. Classifier menambah ±2.230 token per pertanyaan dan latensi p95 1,3 detik. Router cadangan disetel pada set uji; pertanyaan dengan kata yang tidak terduga bisa salah arah, dan dua dari tiga keluhan di set topik baru dianggapnya di luar topik.
- **`tindakan` disusun aturan sederhana** (intent dan kata kunci), bukan oleh LLM, jadi tombol bisa kurang pas untuk pertanyaan yang tidak biasa.
- **Tidak menghitung total harga** dan tidak tahu menu yang habis saat menjawab pertanyaan rekomendasi (kecuali ditanya ketersediaannya).
- **Riwayat percakapan dikirim backend** (maks. 10 pesan) dan tidak disimpan layanan AI; pertanyaan lanjutan hanya sebaik riwayat yang dikirim. Mode `session_id` di memori hanya untuk evaluasi dan CLI.
- **Guardrail berbasis pola** bisa lolos (parafrase) dan bisa salah tangkap. Lihat `docs/guardrail.md`.
- **Set uji 80 pertanyaan ditulis oleh pembuat sistem**, bukan diambil dari pertanyaan pelanggan sungguhan, sehingga cenderung menguji hal yang sudah terpikirkan.
- **KB ditulis tangan dan tidak otomatis mengikuti perubahan aplikasi.** Hanya menu, harga, dan tarif pajak yang dibaca dari backend; aturan pre-order, pembayaran, booking, dan meja diambil dari `data/restaurant_info.md`. Contohnya 7–10 Des: tim mengubah alur bayar (tanpa split bill, QRIS warung yang diperiksa kasir) dan pre-order, sementara asisten masih menjawab dengan alur lama sampai KB diperbarui 10 Des (`DECISIONS.md` no. 91). Setiap perubahan alur pelanggan di kontrak perlu diikuti pembaruan KB dan eval ulang butir terkait.

## Ringkasan survei

- Mutu ringkasan mengikuti mutu klasifikasi sentimen dan kategori.
- "Keluhan" hanya dihitung dari respons bersentimen negatif. Survei yang belum dianalisis masuk jumlah dan rata-rata rating, tetapi tidak masuk persentase sentimen.
- Lewat API hanya survei periode berjalan yang dikirim, jadi perbandingan dengan minggu sebelumnya tidak tersedia di ringkasan API.
- Minggu dengan sedikit respons menghasilkan persentase yang mudah berubah; baca bersama jumlah responsnya.

## Biaya

Estimasi biaya di laporan perbandingan memakai harga di `config/pricing.yaml`, yang dicocokkan ulang dengan halaman harga resmi pada 24 Nov 2026. Harga Gemini Flash naik dua kali lipat mulai 1 Jan 2027, jadi estimasi perlu diperbarui untuk laporan setelah tanggal itu. Pada free tier biaya riil nol selama kuota cukup.
