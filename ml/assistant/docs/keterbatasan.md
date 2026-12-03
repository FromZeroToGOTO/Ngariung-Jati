# Catatan keterbatasan sistem

## Yang belum terbukti (per 24 November 2026)

| Hal | Keadaan | Yang dibutuhkan |
| --- | --- | --- |
| Kualitas jawaban dengan LLM sungguhan | Diukur dengan dua model Groq pada 80 pertanyaan buatan tim (96,2% untuk keduanya; lihat `docs/asisten_ai.md`). Belum diukur pada pertanyaan pelanggan sungguhan | Uji coba dengan pelanggan/staf saat demo, lalu tambah butir set uji dari pertanyaan nyata |
| Perbandingan model dan keputusan model | Sudah ada keputusan antar dua model Groq (`reports/llm_comparison.md`). Gemini belum dievaluasi penuh karena kuota free tier `gemini-3.8-flash` hanya 20 permintaan per hari | Evaluasi `gemini-3.5-flash-lite` setelah kuota harian reset (tengah malam waktu Pasifik) atau dengan tier berbayar |
| Pemanggilan Gemini dan Groq | Sudah dicoba dengan API sungguhan: embedding `gemini-embedding-2`, generasi Groq, dan Gemini 3.5 Flash-Lite (5 butir). Batas laju free tier menyebabkan sebagian panggilan dijawab templat | Tier berbayar untuk pemakaian sungguhan |
| Ambang skor retrieval untuk `gemini-embedding-2` | Dikalibrasi 0,66 pada 80 pertanyaan set uji (24 Nov, `reports/kalibrasi_retrieval_gemini.md`); pertanyaan pelanggan sungguhan bisa berbeda | Kalibrasi ulang bila model embedding diganti atau banyak penolakan keliru |
| Pengumpulan ulasan Google Maps | Scraper sudah dijalankan untuk kedua cabang, tetapi Google Maps memberi tampilan terbatas tanpa login: hanya 5 ulasan per cabang | Ekspor ulasan dari pemilik (`import_owner_reviews.py`) atau salin manual |
| Dataset ulasan, label manual, kappa, set uji terkunci | (4 Des) Memakai dataset Daffa: 210 ulasan uji asli, divalidasi dan dikunci hash; model LLM dipilih untuk layanan (`docs/dataset_ulasan.md`). Label uji dari satu pelabel; pemeriksaan dua pelabel belum selesai, jadi belum ada kappa. Data uji didominasi Cabang 1 (164 dari 210) dan sengaja seimbang positif/negatif | Roy mengisi `ml/survei/data/label_pelabel_kedua.xlsx` secara mandiri, lalu `scripts/survey_dataset.py kappa` |
| Integrasi dengan backend Express, endpoint intent, dan layanan induk | Kode mengikuti `docs/kontrak-api.md` (draf v1, target dikunci 22–29 Nov) dan diuji dengan tiruan HTTP; belum dengan backend sungguhan. Perubahan kontrak perlu diikuti di router dan `tools.py` | `GET /internal/live-status` di backend; endpoint intent Daffa sudah diuji ujung ke ujung dalam container (mode dummy, 4 Des), belum dengan LLM sungguhan |
| Python 3.11 | Dikembangkan dan diuji di 3.13 | Menjalankan `pytest` di 3.11 |

## Data

- **Data operasional adalah simulasi.** Status meja, antrean, dan pesanan di prototype berasal dari simulator, bukan operasi restoran yang sebenarnya. Jawaban real-time asisten hanya sebenar data backend.
- **Ulasan Google Maps terbatas dan cenderung positif.** Kelas negatif dan netral kemungkinan sedikit, sehingga model survei bisa kurang peka terhadap keluhan. Cadangan: ulasan Cabang 1 dan komentar buatan LLM khusus data latih.
- **Ulasan bukan komentar survei.** Gaya dan panjangnya berbeda dari komentar survei di aplikasi; model yang dilatih dari ulasan perlu dicek lagi pada komentar survei asli.
- **Tanggal ulasan hanya perkiraan bulan** karena Google Maps menampilkan tanggal relatif. Analisis mingguan atas ulasan memakai hari buatan.
- **Label latih adalah label lemah**: sentimen dari bintang (ulasan bintang 5 bisa memuat keluhan), kategori dari LLM atau aturan kata kunci.
- **Anonimisasi teks bersifat heuristik.** Nama tanpa sapaan yang tidak ada di daftar bisa lolos.
- **Deskripsi menu masih draf** (`perlu_dicek=true` di semua baris) dan belum diperiksa restoran. `menu.csv` sudah memakai versi tim data (28 Nov 2026), tetapi seed backend belum disamakan dengannya (tag dan kelas masak berbeda), dan tag `vegetarian` di versi itu belum dikonfirmasi restoran.

## Info yang belum dikonfirmasi PIC

Sudah terjawab sejak catatan sebelumnya: **harga per ukuran** Bakakak Ayam Kampung dan Nila (konfirmasi tim 22 Nov 2026, sama dengan seed backend) kini dipakai di jawaban.

**Jam buka 09:00–18:00** adalah keputusan tim yang disimpan di `settings` backend dan bisa diubah manager. Asisten membacanya dari live-status, bukan dari dokumen, dan tidak menyebut jam bila live-status tidak tersedia. Belum dikonfirmasi PIC.

Asisten tidak menjawab hal-hal berikut dengan angka atau kepastian:

- Booking saat libur nasional.
- Kapasitas tiap meja dan maksimal orang untuk meja gabungan. Seed backend memakai asumsi 18 meja indoor 4 kursi, 3 saung 4 kursi, dan 6 saung 6 kursi; asisten hanya menyebut angka kapasitas dari live-status.
- Aturan booking rinci (jam 09:00–17:00, maks. 10 rombongan per hari, paling lambat 6 jam sebelumnya, paling jauh 14 hari): keputusan tim yang menunggu PIC. Asisten mengarahkan ke halaman Booking dan hanya menyebut sisa kuota hari ini dari live-status.
- Pajak dan service charge.
- Toleransi waiting list 5 menit (dipakai di jawaban, tetapi belum dikonfirmasi tertulis).
- Aturan booking hari biasa/weekend: jawaban PIC tidak konsisten di satu butir (lihat `DECISIONS.md` no. 46); asisten mengikuti Project Plan.
- Isi menu Cimplung, Garang Asem, dan Tahu Gejrot.
- Fasilitas di luar parkir, mushola, toilet, dan baby chair (mis. wifi).

## Asisten

- **Bergantung pada kuota LLM gratis, dan kuotanya kecil** (diukur 24 Nov 2026): `gemini-3.8-flash` hanya 20 permintaan generasi per hari per project, sedangkan Groq `gpt-oss-120b` dibatasi 8.000 token per menit (±3 pertanyaan per menit). Cukup untuk demo, tidak cukup untuk jam ramai restoran; untuk pemakaian sungguhan perlu tier berbayar atau model yang kuotanya lebih longgar. Bila kuota habis, asisten pindah ke provider cadangan; bila semuanya gagal, hanya pertanyaan status real-time, antrean penanya, dan harga menu yang masih terjawab (dari templat), sisanya diarahkan ke staf.
- **Latensi** bergantung pada provider dan hosting gratis; belum diukur dengan model sungguhan. Backend menunggu paling lama 10 detik sebelum memakai jawaban cadangannya.
- **Bahasa**: Indonesia dan Inggris. Pertanyaan berbahasa Sunda dijawab dalam bahasa Indonesia. Deteksi bahasa memakai daftar kata sederhana dan bisa salah pada kalimat pendek.
- **Intent memakai classifier Daffa** (`/ai/intent`, sejak 4 Des 2026) dengan router kata kunci sebagai cadangan. Jalurnya sudah dievaluasi (4 Des: 99% pada 80 butir inti, 92% vs 50% aturan pada 12 butir topik baru; `docs/asisten_ai.md`), tetapi isi jawaban dengan classifier aktif belum dievaluasi ujung ke ujung. Classifier menambah ±2.230 token per pertanyaan (kuota free tier `gpt-oss-120b` ±200 ribu token per hari cukup untuk ±45 pertanyaan bila semua lewat classifier) dan latensi p95 1,3 detik. Router cadangan disetel pada set uji; pertanyaan dengan kata yang tidak terduga bisa salah arah.
- **`tindakan` disusun aturan sederhana** (intent dan kata kunci), bukan oleh LLM, jadi tombol bisa kurang pas untuk pertanyaan yang tidak biasa.
- **Tidak menghitung total harga** dan tidak tahu menu yang habis saat menjawab pertanyaan rekomendasi (kecuali ditanya ketersediaannya).
- **Riwayat percakapan dikirim backend** (maks. 10 pesan) dan tidak disimpan layanan AI; pertanyaan lanjutan hanya sebaik riwayat yang dikirim. Mode `session_id` di memori hanya untuk evaluasi dan CLI.
- **Guardrail berbasis pola** bisa lolos (parafrase) dan bisa salah tangkap. Lihat `docs/guardrail.md`.
- **Set uji 80 pertanyaan ditulis oleh pembuat sistem**, bukan diambil dari pertanyaan pelanggan sungguhan, sehingga cenderung menguji hal yang sudah terpikirkan.

## Ringkasan survei

- Mutu ringkasan mengikuti mutu klasifikasi sentimen dan kategori.
- "Keluhan" hanya dihitung dari respons bersentimen negatif. Survei yang belum dianalisis masuk jumlah dan rata-rata rating, tetapi tidak masuk persentase sentimen.
- Lewat API hanya survei periode berjalan yang dikirim, jadi perbandingan dengan minggu sebelumnya tidak tersedia di ringkasan API.
- Minggu dengan sedikit respons menghasilkan persentase yang mudah berubah; baca bersama jumlah responsnya.

## Biaya

Estimasi biaya di laporan perbandingan memakai harga di `config/pricing.yaml`, yang dicocokkan ulang dengan halaman harga resmi pada 24 Nov 2026. Harga Gemini Flash naik dua kali lipat mulai 1 Jan 2027, jadi estimasi perlu diperbarui untuk laporan setelah tanggal itu. Pada free tier biaya riil nol selama kuota cukup.
