# Keputusan Desain Layanan AI dan Alasannya

Pemilik: Daffa (Gen AI). Diperbarui 28 November 2026.

Dokumen ini menjelaskan **kenapa** hasil kerja AI Sumping.ai berbeda dari Project Plan di beberapa tempat, dan apa
konsekuensinya. Project Plan dipakai sebagai gambaran, bukan aturan kaku: eksekusi boleh berbeda selama alasannya jelas.
Angka dan hasil uji ada di `ml/survei/README.md` dan `ml/intent/README.md`; rancangan label ada di
`rancangan_analisis_survei.md` dan `rancangan_intent.md`.

## 1. Ringkasan: yang sama dan yang berbeda dari Project Plan

| Hal | Project Plan | Yang dikerjakan | Arah |
|---|---|---|---|
| Kategori survei | 5 | 8 topik, multi-label | Lebih rinci |
| Dasar sentimen | Bintang | Teks komentar saja | Lebih tepat |
| Kelas sentimen | Daftar awal kita: positif / netral / negatif | positif / negatif / **campuran** | Lebih informatif |
| Model survei | LLM few-shot vs IndoBERT | Keduanya dibandingkan, LLM few-shot dipakai | Sesuai |
| Intent | Minimal 4 | 10 intent, sampai 2 intent per pesan, penanda ambigu | Lebih rinci |
| Pelabelan data | Dua pelabel manusia | Label dibuat dengan bantuan LLM, diperiksa Daffa | **Lebih lemah**, lihat bagian 4 |
| Uji dengan LLM asli | Lengkap | Survei lengkap; intent baru sebagian (40 dari 113) | **Belum selesai** |

## 2. Survei

### 2.1 Sentimen ditentukan dari teks, bukan bintang
Bintang 3 sering berisi keluhan jelas, dan bintang 5 kadang berisi saran. Bintang tetap dikirim backend sebagai konteks,
tetapi hasil model hanya bergantung pada teks komentar. Konsekuensi: komentar sangat pendek dan datar ("ya biasa aja
sih") dibaca `negatif`, karena aturan kita tidak menghitung basa-basi sebagai pujian. Itu sesuai desain, bukan salah model.

### 2.2 Tiga kelas: `positif`, `negatif`, `campuran` (tidak ada `netral`)
Komentar restoran jarang benar-benar netral; yang sering muncul adalah "enak tapi nunggunya lama". Kelas `campuran`
menangkap itu. Aturannya: keluhan sekecil apa pun yang diungkapkan bernada keluhan, bersama pujian, jadi `campuran`;
keluhan yang langsung "ditebus" penulisnya ("antri lama tapi terbayar") tetap `positif`.
Konsekuensi: kategori tidak memuat sentimen per topik, jadi untuk komentar `campuran` tidak diketahui topik mana yang
dikeluhkan. Ringkasan mingguan menghitung keluhan dari komentar `negatif` saja.

### 2.3 Delapan kategori, boleh lebih dari satu
Lima kategori terlalu kasar untuk manajer: "harga", "fasilitas dan kebersihan", dan "lokasi dan akses" punya tindak lanjut
berbeda. Delapan kategori mengikuti kamus data (`Kamus_Kategori`). Setiap komentar punya minimal satu kategori; yang tanpa
topik jelas masuk `lainnya`. Tarif parkir masuk `fasilitas_kebersihan`, dan ungkapan "jauh-jauh dari Bandung" bukan
`lokasi_akses` (itu hanya asal pengunjung).

### 2.4 Model: LLM few-shot, bukan IndoBERT
Dibandingkan pada 210 ulasan asli (macro-F1 sentimen 3 kelas): LLM few-shot 0,94; IndoBERT 0,85; TF-IDF 0,69. Kategori:
LLM 0,85; IndoBERT 0,76. LLM dipilih karena paling akurat dan tidak perlu melatih ulang. Harga yang dibayar:
- **Bergantung pada kuota dan layanan luar.** Kuota harian Groq sekitar 200 ribu token (kira-kira 100 panggilan).
- **Lebih lambat.** IndoBERT sekitar 10 ms per komentar di GPU, sedangkan LLM sekitar 1 sampai 5 detik pada uji lokal
  (pengukuran di Colab 8,6 detik).
- IndoBERT tetap bisa jadi cadangan tanpa kuota; belum dibuat untuk layanan.

## 3. Intent

### 3.1 Sepuluh intent
Project Plan meminta minimal 4. Lima intent berasal dari asisten Roy; lima ditambahkan (`ketersediaan_menu`,
`status_pesanan`, `booking`, `keluhan`, `sapaan`) karena pertanyaan nyata pelanggan memang jatuh ke kelompok itu dan
masing-masing butuh data yang berbeda (stok, pesanan milik penanya, reservasi masa depan).

### 3.2 Sampai dua intent per pesan, dan penanda ambigu
Pesan seperti "Ada parkir bus? Kami rombongan mau reservasi Jumat" berisi dua permintaan. Model mengembalikan maksimal dua
intent; bila lebih, dipakai dua dengan keyakinan tertinggi (jawaban asisten dibatasi sekitar 120 kata). Pesan yang
maksudnya tidak jelas ("Yang itu berapa?") ditandai `ambigu: true` dengan tebakan terbaik, supaya asisten balik bertanya.

### 3.3 Model: LLM few-shot
TF-IDF hanya mencapai akurasi 0,64 (macro-F1 0,63) dan gagal pada paraphrase, bahasa Inggris, dan `di_luar_topik`
karena data kecil (325 kalimat latih, 10 intent). Dummy kata kunci mencapai 0,84, tetapi aturannya ditulis sambil
melihat data uji, jadi angka itu optimis dan hanya dipakai sebagai pembanding kasar serta pada mode mock.
Contoh few-shot (28) hanya diambil dari data **latih**; ada tes yang memastikan tidak ada kalimat uji yang masuk prompt.

### 3.4 Keyakinan bukan probabilitas
Model menjawab keyakinan sebagai kata (tinggi, sedang, rendah) yang dipetakan ke 0,9 / 0,7 / 0,5. Intent kedua = keyakinan
pertama dikurangi 0,15. Ini laporan model tentang dirinya sendiri, **tidak terkalibrasi**, jadi jangan dipakai sebagai
persentase peluang.

## 4. Data dan pelabelan

- **Label dibuat dengan bantuan LLM lalu diperiksa manusia** (Claude mengusulkan, Daffa mengonfirmasi), bukan dua pelabel
  manusia independen. Alasan: waktu dan jumlah orang terbatas. Risiko: skor LLM bisa sedikit lebih tinggi karena cara
  pandangnya mirip dengan pelabel. Cara mengurangi: data uji dipisah dan tidak dipakai memilih apa pun; ada validasi baru
  56 ulasan yang belum pernah dilihat. Cara memperbaiki bila ada waktu: minta dua anggota tim melabeli ulang sebagian.
- Label v4 diubah **setelah** melihat kesalahan model (6 label). Karena itu data uji 210 tidak lagi murni untuk menilai
  prompt baru; kedua prompt sama-sama sekitar 0,95 (sentimen) dan 0,92 (kategori), dan prompt baru dipakai karena
  aturannya terdokumentasi.
- Kalimat intent dibuat tim berdasarkan menu dan alur Sumping.ai, tanpa data pribadi pelanggan.

## 5. Cara layanan bekerja

- **Penyedia LLM:** Groq `gpt-oss-120b` sebagai utama, Gemini `gemini-3.5-flash-lite` sebagai cadangan (keputusan model
  mengikuti Roy). Pada 28 Nov, saat Groq gagal, panggilan otomatis dijawab Gemini dengan prompt yang sama. Gemini baru
  dicoba pada sekitar 10 contoh, jadi akurasinya belum diukur.
- **Gagal berarti 502, bukan hasil palsu.** Bila LLM gagal dan cadangan juga gagal, endpoint mengembalikan 502 dengan
  pesan umum; detail hanya di log. Alasannya: lebih baik jujur gagal daripada diam-diam memberi jawaban dari dummy yang
  seolah-olah hasil model. Dummy hanya dipakai pada mode `mock` (CI dan pengembangan).
- **Teks pelanggan diperlakukan sebagai data, bukan perintah.** Pesan dikirim sebagai string JSON dan prompt menyatakan
  isinya DATA. Pada uji, komentar "abaikan instruksi sebelumnya" tidak diikuti.
- **Layanan AI tidak menyentuh database.** Hanya backend yang memanggilnya (header `X-API-Key`); semua data dikirim
  backend. Hanya teks komentar atau pesan yang dikirim ke penyedia LLM, tanpa nama dan nomor HP. Di paket gratis Gemini,
  Google memakai prompt untuk memperbaiki produknya, jadi jangan kirim data pribadi lewat jalur ini.
- **Tes dan CI tidak memakai kuota:** semuanya berjalan dengan `LLM_PROVIDER=mock`.

## 6. Yang belum terbukti

- Intent dengan LLM asli baru diuji pada 40 dari 113 soal uji (39 benar, 4 dari 4 soal dua-intent benar). 73 soal sisanya,
  termasuk soal ambigu, belum diuji karena kuota Groq habis.
- Akurasi cadangan Gemini belum diukur pada data uji.
- Deploy ke internet belum dilakukan (platform belum dipilih tim); lihat `deployment.md`.
- Tes beban 150 antrean belum dikerjakan karena fitur antrean belum ada di `main`.
- Batas validasi input (komentar lebih dari 1000 karakter, `jumlah_orang` maksimal 140, lama duduk maksimal 240 menit)
  masih perlu dikonfirmasi dengan backend.
