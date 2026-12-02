# Model Simulasi "Bagaimana Jika"

> Mesin: `antrean-kejadian-v1` · Dipakai `POST /ai/simulate` · Kalibrasi: 124 hari data kunjungan sintetis
> Pemilik endpoint menurut kontrak: Devario · Rujukan yang mengikat: [`kontrak-api.md` bagian K nomor 7](../kontrak-api.md)

Dokumen ini menjelaskan cara kerja mesin simulasi, dari mana angkanya, dan batas yang perlu
diketahui saat angka itu dipakai untuk keputusan.

## 1. Untuk siapa dokumen ini

Juanda memakai bagian 3 dan 8 saat mengubah atau menyetel ulang mesin. Devario memakai
bagian 5, 6, dan 7 kalau ada pertanyaan soal ketepatan angka. Farrel hanya perlu bagian 7
untuk tahu arti tiap field yang ditampilkan.

## 2. Masalah yang diselesaikan

Versi sebelumnya memakai dua konstanta di dalam kode:

```python
tunggu_awal, antre_awal = 28, 14  # angka contoh kondisi sekarang
```

Angka 28 dan 14 tidak berasal dari data. Rumus itu juga hanya memakai `jumlah_meja`, jadi
**menambah 3 meja berkapasitas 4 dan menambah 3 meja berkapasitas 6 menghasilkan jawaban yang
sama persis**.

Data kunjungan menunjukkan 31,8% grup berukuran 5 orang atau lebih, sedangkan hanya 6 dari 27
meja berkapasitas 6. Meja kapasitas 4 tidak bisa menampung grup sebesar itu, berapa pun
jumlah yang ditambah. Simulasi yang tidak membedakan keduanya tidak bisa dipakai untuk
memutuskan pembelian meja.

## 3. Cara kerjanya

Satu hari dibangkitkan dari kalibrasi, lalu dijalankan sebagai antrean kejadian:

1. **Kedatangan.** Sebanyak `grup_per_hari` grup muncul pada menit acak, mengikuti profil jam
   kedatangan hasil pengukuran. Pukul 12.00–13.00 menyumbang 44,8% kedatangan hari biasa dan
   38,3% kedatangan akhir pekan.
2. **Ukuran grup.** Tiap grup mengambil ukuran dari sebaran yang diukur, bukan rata-ratanya.
3. **Lama duduk.** Tiap grup mengambil durasi dari 19 kuantil hasil pengukuran.
4. **Pemilihan meja.** Grup memilih meja paling awal bebas yang muat. Grup 5 orang tidak bisa
   memakai meja kapasitas 4. Kalau tidak ada meja yang muat, grup menunggu.
5. **Jeda bersih.** Meja baru dianggap bebas `jeda_bersih_meja_menit` setelah grup pergi.
6. **Ulangan.** Langkah 1–5 diulang `ulangan` kali dengan benih berbeda, lalu dirata-ratakan.
7. **Keluaran.** Rata-rata tunggu seluruh grup dan panjang antrean terpanjang.

Langkah 1–7 dijalankan dua kali: sekali dengan kondisi sekarang, sekali dengan meja ditambah
dan pengunjung dinaikkan.

### Dua hal yang menjaga perbandingan tetap sah

**Kedatangan identik antar skenario.** Benih acak hanya diturunkan dari tanggal, kenaikan
pengunjung, dan nomor ulangan. Susunan meja tidak ikut menjadi benih. Tanpa aturan ini, tiap
skenario mengundi populasi kedatangan yang berbeda, sehingga selisih hasil bisa berasal dari
undian dan bukan dari meja tambahan. Sifat ini dikunci
`test_menambah_meja_tidak_boleh_menaikkan_tunggu`.

**Permintaan yang sama menghasilkan angka yang sama.** Benih diturunkan dengan blake2b dari isi
permintaan, bukan `hash()` bawaan Python yang berubah tiap proses.

## 4. Kalibrasi

| Hal | Nilai |
|---|---|
| Sumber | data kunjungan sintetis, 124 hari |
| Baris dipakai | 11.997 kunjungan berstatus `duduk`, durasi 1–300 menit |
| Berkas keluaran | `ml/service/data/simulasi/kalibrasi_simulasi.json`, 2.132 byte |
| Isi | profil jam, sebaran ukuran grup, 19 kuantil lama duduk, komposisi meja, tanggal merah, dua parameter pilihan |
| Butuh pandas | hanya saat kalibrasi dibangkitkan, tidak saat melayani |
| Butuh berkas CSV di repo | tidak |

Kalibrasi dibangkitkan sekali di luar repo, lalu berkas JSON-nya ikut masuk repo. Berkas CSV
sumbernya tidak ikut, sehingga layanan tidak bergantung pada berkas data mentah dan image
tidak perlu pandas atau numpy. Cara membangkitkan ulang ada di bagian 9.

## 5. Protokol validasi

Protokol ditetapkan sebelum holdout dihitung:

- 80% hari pertama untuk kalibrasi (99 hari, sampai 2 November 2026), 20% terakhir untuk uji
  (25 hari, 3–27 November 2026).
- Dua parameter bebas dipilih pada satu grid di data latih saja: `jeda_bersih_meja_menit` 0–8
  dan `ulangan` 1, 3, 5, 7. Skornya rata-rata MAE hari biasa dan akhir pekan.
- Terpilih jeda 3 menit dan 7 ulangan.
- Holdout dihitung sekali dengan parameter itu. JSON final dibangun dari seluruh 124 hari
  dengan parameter yang sama.

Grid pemilihan lengkap tercetak setiap kali kalibrasi dibangkitkan. Tabel itu yang menjawab
kalau ada pertanyaan "kenapa 3 menit" atau "kenapa 7 ulangan".

## 6. Hasil holdout

Pembanding: rata-rata `menit_antre` harian, dengan grup yang tidak pernah antre dihitung
0 menit. Populasi disamakan antara simulasi dan kenyataan.

| Jenis hari | Hari uji | Simulasi | Nyata | Galat | MAE | Simpangan harian data |
|---|---|---|---|---|---|---|
| hari biasa | 19 | 2,39 | 2,46 | −0,07 | 2,67 | 3,31 |
| akhir pekan | 6 | 21,99 | 19,15 | +2,84 | 5,96 | 6,21 |

Kolom terakhir adalah simpangan baku nilai harian di hari uji. Itu pembanding yang dipakai:
model yang MAE-nya lebih besar dari simpangan harian data sendiri tidak lebih berguna daripada
menebak nilai rata-rata. Kedua jenis hari masih di bawah ambang itu, tetapi akhir pekan hanya
tipis (5,96 lawan 6,21).

Catatan untuk pembacaan angka:

- Hari biasa akurat (galat −0,07 menit), tetapi hari biasa hampir tidak berantre. Di wilayah
  itu model praktis menjawab "tidak ada antrean".
- Akhir pekan meleset +2,84 menit, sekitar 15% dari rata-rata nyata. Hanya ada 6 hari uji,
  sehingga satu hari ekstrem dapat menggeser rata-rata.
- Menambah `ulangan` menstabilkan jawaban, bukan menaikkan akurasi. Di data latih, 7 ulangan
  menurunkan MAE akhir pekan dari 7,67 ke 4,80, sedangkan di holdout hasilnya 5,96. Holdout
  hanya 6 hari dan parameter dipilih dari data latih agar holdout tetap bersih. Klaim yang
  benar: 7 ulangan membuat jawaban tidak bergantung pada satu undian.

## 7. Hasil skenario

Kondisi yang dipakai: 27 meja, 120 kursi, lama duduk 62 menit, 3,7 orang per grup.

**Selasa 24 November 2026 (hari biasa)**

| Skenario | Rata tunggu | Antrean terpanjang |
|---|---|---|
| sekarang | 4 menit | 12 grup |
| +3 meja kapasitas 4 | 4 menit | 12 grup |
| +3 meja kapasitas 6 (di luar kontrak) | 0 menit | 2 grup |
| pengunjung +20% | 7 menit | 17 grup |
| +3 meja kapasitas 4, pengunjung +20% | 6 menit | 15 grup |

**Sabtu 28 November 2026 (akhir pekan)**

| Skenario | Rata tunggu | Antrean terpanjang |
|---|---|---|
| sekarang | 26 menit | 87 grup |
| +3 meja kapasitas 4 | 21 menit | 66 grup |
| +3 meja kapasitas 6 (di luar kontrak) | 10 menit | 68 grup |
| pengunjung +20% | 42 menit | 137 grup |
| +3 meja kapasitas 4, pengunjung +20% | 32 menit | 109 grup |

Baris kapasitas 6 tidak bisa diminta lewat kontrak karena `Skenario` hanya punya `tambah_meja`
tanpa kapasitas. Angka itu dihitung langsung ke mesin untuk menunjukkan bahwa kapasitas meja
menentukan hasil. Yang bisa dijawab endpoint sekarang adalah baris kapasitas 4.

Dua hal yang terbaca dari tabel ini. Pada hari biasa, menambah 3 meja kapasitas 4 tidak
mengubah tunggu, karena antrean hari biasa memang hampir tidak ada. Pada akhir pekan, meja
tambahan menurunkan tunggu dari 26 ke 21 menit, sementara kenaikan pengunjung 20% menaikkannya
ke 42 menit.

## 8. Batas yang perlu diketahui

- **Kalibrasi memakai data sintetis**, bukan transaksi restoran sebenarnya. Yang terbukti:
  mesin mereproduksi pola data yang diberikan dan membedakan kapasitas meja. Bukan bukti
  bahwa angkanya tepat untuk Warung Pengkolan Jati.
- **Akhir pekan hanya 6 hari uji** dengan galat +2,84 menit. Angka itu dipakai apa adanya,
  tidak dibulatkan menjadi klaim akurat.
- **`antrean_terpanjang` dihitung dalam grup, bukan orang**, dan merupakan rata-rata dari
  `ulangan` hari. Frontend menampilkannya sebagai grup.
- **Meja tambahan dianggap berkapasitas 4.** Kontrak `Skenario` hanya punya `tambah_meja`.
  Kalau kapasitas meja baru perlu diatur, kontrak di `docs/kontrak-api.md` harus diubah lebih
  dulu (Joi dan frontend), baru mesin ini.
- **Tanggal merah** hanya dikenali dari 2 tanggal yang ada di data. Tanggal merah baru
  diperlakukan sebagai hari biasa sampai kalibrasi dibangkitkan ulang.
- **Waktu jawaban** bertambah sebanding `ulangan`: 7 ulangan berarti 7 kali simulasi satu hari
  per sisi, sekitar 8 ms di laptop pengembangan. Batas kontrak 15 detik.
- **Skenario ekstrem menghasilkan angka yang sah secara model tetapi tidak berguna sebagai
  prediksi.** Dengan 1 meja kapasitas 4, seluruh grup 5 orang ke atas tidak pernah mendapat
  meja dan menunggu sampai tutup, sehingga rata-rata tunggu mencapai ribuan menit. Dengan
  +50 meja disertai pengunjung +300%, beban per meja tetap naik 1,4 kali, sehingga tunggu naik
  meskipun meja ditambah. Keduanya perilaku yang benar dari model, bukan kesalahan hitung.
- **Di luar rentang kontrak** (`tambah_meja` −27..50, `kenaikan_pengunjung_persen` −90..300)
  perilaku mesin tidak diuji dan tidak dijamin.

## 9. Merawat model

Kalibrasi perlu dibangkitkan ulang kalau data kunjungan berubah, kalau ada tanggal merah baru,
atau kalau komposisi meja di lapangan berubah. Prosedurnya:

1. Jalankan skrip kalibrasi (disimpan di luar repo, tidak ikut di-commit).
2. Skrip mencetak grid pemilihan parameter, lalu menulis
   `ml/service/data/simulasi/kalibrasi_simulasi.json` dan
   `docs/simulasi/hasil_akurasi.json`.
3. Bandingkan `hasil_akurasi.json` yang baru dengan yang lama sebelum angka baru dipakai.
4. Commit kedua berkas bersama, lalu jalankan `pytest tests/test_simulasi.py`. Tes itu membaca
   `hasil_akurasi.json` dan gagal kalau MAE melebihi simpangan harian data.

Kalau `ulangan` atau `jeda_bersih_meja_menit` diubah manual, jalankan ulang langkah 1 supaya
angka holdout tetap sesuai dengan parameter yang benar-benar dipakai.
