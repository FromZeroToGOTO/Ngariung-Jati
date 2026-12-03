# Informasi dari PIC Warung Pengkolan Jati 2

Jawaban PIC atas pertanyaan tim (dikirim lewat chat, dicatat 30 November 2026). Dipakai sebagai acuan aturan sistem,
model prediktif (estimasi tunggu, prediksi kepadatan, simulasi, rekomendasi), dan data demo.
Angka di sini adalah **perkiraan PIC**, bukan hasil pengukuran.

Sebagian jawaban berbeda dengan wawancara awal (dokumen "Daftar Kebutuhan Data Cabang 2", nomor 1–27). Angka yang
dipakai tim setelah dicocokkan (30 Nov 2026) ada di bagian **Angka yang dipakai**; tabel jawaban di bawahnya tetap
mencatat jawaban apa adanya.

## Angka yang dipakai

| Hal | Dipakai | Wawancara awal | Jawaban susulan |
|---|---|---|---|
| Orang per rombongan | **4–10 orang** | 4 orang | 10 orang |
| Lama makan (duduk sampai selesai makan) | **30 menit–1 jam** | 1 jam | 30–45 menit |
| Lama kunjungan (duduk sampai pulang) | **30 menit–2 jam** | - | - |
| Pesan sampai disajikan | **15 menit–1 jam** | 30 menit–1 jam (saat ramai) | 5–15 menit |
| Booking | **Hanya hari kerja (Senin–Jumat)**, weekend tidak menerima booking | Jawaban no. 7 dan no. 9–10 bertentangan | - |

## Jawaban PIC

| # | Pertanyaan | Jawaban PIC |
|---|---|---|
| 1 | Jam operasional | 09.00–18.00 |
| 2 | Jam padat | Weekday 11.00–15.00, weekend 09.30–17.30 |
| 3 | Rata-rata jumlah orang per rombongan | 10 orang (dipakai: 4–10 orang) |
| 4 | Rata-rata total pembelian per rombongan | Rp1.000.000 |
| 5 | Porsi lauk utama | Ikan (nila) untuk 2–3 orang, bakakak untuk 3–4 orang |
| 6 | Lama masak | Jam sepi ±10 menit, jam sibuk 10–20 menit |
| 7 | Lama rombongan dari duduk sampai selesai makan | 30–45 menit (dipakai: 30 menit–1 jam) |
| 8 | Best seller selain bakakak dan nila | Cimplung dan Ayam Goreng Bawang (minuman tidak disebut) |
| 9 | Rombongan terbesar | Sampai 20 orang, dan rombongan lebih dari 6 orang sering |
| 10 | Gabung meja | Bisa, sampai 30 orang |
| 11 | Mendekati jam tutup | Pelanggan baru masih diterima dan boleh makan sampai selesai walau lewat jam tutup |
| 12 | Tanggal merah / libur nasional | Tetap buka dan lebih ramai dari hari biasa |
| 13 | Dari pesan sampai disajikan | 5–15 menit, tergantung ramai atau sepi (dipakai: 15 menit–1 jam) |
| 14 | Reservasi tidak datang / batal | Ada, tetapi tidak terlalu sering |

## Kecocokan dengan sistem sekarang

Dicek terhadap kode dan data awal di `main` (30 Nov 2026).

| Hal | Di sistem | Catatan |
|---|---|---|
| Jam buka/tutup | `restoran.jam_buka` 09:00, `restoran.jam_tutup` 18:00 (`api/src/db/seeds/02_settings.js`) | Sesuai |
| Batas jumlah orang | Maksimal 30 di waiting list, booking, dan dudukkan tamu | Sesuai jawaban no. 10 |
| Booking | Sabtu, Minggu, dan libur nasional ditolak (`api/src/services/aturan-booking.js`) | Sesuai keputusan: booking hanya hari kerja |
| Rombongan besar | Meja seed berkapasitas 4 kursi | Rombongan 4–10 orang berarti gabung meja akan sering; saran meja (`GET /tables/suggest`) perlu diuji dengan rombongan 10–20 orang |
| Jam tutup | Pendaftaran waiting list hanya diterima antara jam buka dan jam tutup | Sesuai no. 11 (yang sudah datang tetap dilayani) |
| Menu favorit | Daftar "favorit PIC" di `web/src/data/menuFavorit.js` dan cadangan rekomendasi (`api/src/services/rekomendasi.service.js`): Bakakak, Nila Bakar, Cobek Belut, Karedok, Nila Cobek | **Belum memuat Cimplung dan Ayam Goreng Bawang** dari jawaban no. 8; perlu disesuaikan |
| Batas pesanan terlambat di dapur | `dapur.batas_terlambat_menit` 45 menit | Jauh di atas lama masak menurut PIC (10–20 menit); bisa dipertimbangkan diturunkan, keputusan manager |

## Acuan untuk model dan data demo

- **Estimasi waktu tunggu / simulasi:** lama kunjungan 30 menit–2 jam (makan 30 menit–1 jam); lama masak 10 menit
  (sepi) sampai 20 menit (sibuk); pesanan sampai disajikan 15 menit–1 jam.
- **Prediksi kepadatan:** jam padat weekday 11.00–15.00, weekend 09.30–17.30; libur nasional lebih ramai dari hari biasa.
- **Ukuran rombongan:** 4–10 orang, sering lebih dari 6, paling besar sekitar 20 (gabung meja sampai 30).
- **Nilai pesanan:** rata-rata ±Rp1.000.000 per rombongan.
- **Porsi:** satu nila untuk 2–3 orang, satu bakakak untuk 3–4 orang (berguna untuk rekomendasi jumlah porsi).
- **Booking:** tidak datang atau batal ada tetapi jarang.
