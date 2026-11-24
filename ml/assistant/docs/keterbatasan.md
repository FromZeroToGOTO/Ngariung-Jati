# Catatan keterbatasan sistem

## Yang belum terbukti (per 23 November 2026)

| Hal | Keadaan | Yang dibutuhkan |
| --- | --- | --- |
| Kualitas jawaban dengan LLM sungguhan | Belum diukur. Laporan eval yang ada memakai MockLLM, yang hanya menyalin konteks | `GEMINI_API_KEY`, `GROQ_API_KEY`, lalu `run_eval.py` dan `compare_llm.py` |
| Perbandingan model dan keputusan model | `reports/llm_comparison.md` masih uji alur, tanpa keputusan | Sama seperti di atas |
| Pemanggilan Gemini dan Groq | Diuji hanya dengan klien SDK tiruan. Perilaku `gemini-embedding-2` mengikuti dokumentasi, belum dicoba | API key |
| Ambang skor retrieval untuk embedding Gemini (0,55) | Tebakan awal | Kalibrasi dengan `build_kb.py --probe` |
| Scraper pada halaman Google Maps | Belum dijalankan; selector belum diverifikasi | URL cabang |
| Dataset ulasan, label manual, kappa, set uji terkunci | Belum ada untuk data asli; hanya data demo sintetis | Menjalankan scraper dan pelabelan oleh Roy dan Daffa |
| Integrasi dengan backend Express, endpoint intent, dan layanan induk | Kode mengikuti `docs/kontrak-api.md` (draf v1, target dikunci 22–29 Nov) dan diuji dengan tiruan HTTP; belum dengan backend sungguhan. Perubahan kontrak perlu diikuti di router dan `tools.py` | `GET /internal/live-status` di backend, endpoint Daffa |
| Python 3.11 | Dikembangkan dan diuji di 3.13 | Menjalankan `pytest` di 3.11 |

## Data

- **Data operasional adalah simulasi.** Status meja, antrean, dan pesanan di prototype berasal dari simulator, bukan operasi restoran yang sebenarnya. Jawaban real-time asisten hanya sebenar data backend.
- **Ulasan Google Maps terbatas dan cenderung positif.** Kelas negatif dan netral kemungkinan sedikit, sehingga model survei bisa kurang peka terhadap keluhan. Cadangan: ulasan Cabang 1 dan komentar buatan LLM khusus data latih.
- **Ulasan bukan komentar survei.** Gaya dan panjangnya berbeda dari komentar survei di aplikasi; model yang dilatih dari ulasan perlu dicek lagi pada komentar survei asli.
- **Tanggal ulasan hanya perkiraan bulan** karena Google Maps menampilkan tanggal relatif. Analisis mingguan atas ulasan memakai hari buatan.
- **Label latih adalah label lemah**: sentimen dari bintang (ulasan bintang 5 bisa memuat keluhan), kategori dari LLM atau aturan kata kunci.
- **Anonimisasi teks bersifat heuristik.** Nama tanpa sapaan yang tidak ada di daftar bisa lolos.
- **Deskripsi menu masih draf** (`perlu_dicek=true` di semua baris) dan belum diperiksa restoran. Deskripsi, tag, dan kelas masak di seed backend juga masih perkiraan sampai `menu.csv` final dari Devario.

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

- **Bergantung pada kuota LLM gratis.** Bila kuota Gemini habis, asisten pindah ke Groq; bila keduanya gagal, hanya pertanyaan status real-time, antrean penanya, dan harga menu yang masih terjawab (dari templat), sisanya diarahkan ke staf.
- **Latensi** bergantung pada provider dan hosting gratis; belum diukur dengan model sungguhan. Backend menunggu paling lama 10 detik sebelum memakai jawaban cadangannya.
- **Bahasa**: Indonesia dan Inggris. Pertanyaan berbahasa Sunda dijawab dalam bahasa Indonesia. Deteksi bahasa memakai daftar kata sederhana dan bisa salah pada kalimat pendek.
- **Router intent cadangan berbasis kata kunci** dan disetel pada set uji; pertanyaan dengan kata yang tidak terduga bisa salah arah. Classifier Daffa yang seharusnya dipakai di produksi.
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

Estimasi biaya di laporan perbandingan memakai harga di `config/pricing.yaml`, yang diisi dari halaman harga resmi tetapi belum diperiksa ulang secara manual. Pada free tier biaya riil nol selama kuota cukup.
