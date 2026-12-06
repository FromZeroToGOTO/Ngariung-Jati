# Kamus Data Menu Warung Pengkolan Jati

> Berkas: `ml/assistant/data/menu.csv` · 53 baris data, 16 kolom · Pemakai: Devario (pemilik definisi), Juanda (seed backend dan endpoint menu), Roy (basis pengetahuan asisten), Farrel (menu digital) · Rujukan pengikat: `docs/skema-database.md` bagian 5 dan 6, `ml/assistant/DECISIONS.md` nomor 53 dan 70

Dokumen ini menetapkan arti setiap kolom pada berkas menu yang dipakai bersama oleh seed database, basis pengetahuan asisten, generator pesanan sintetis, dan menu digital, sekaligus mencatat aturan pengisian harga, sebaran nilai, pembersihan yang sudah dikerjakan, dan hal yang masih terbuka.

## 1. Untuk siapa dokumen ini

Juanda memakai bagian 4, 5, dan 8 saat menyamakan seed `api/src/db/seeds/04_menu.js` dengan berkas ini, karena nama menu, nama varian, dan nominal di kedua tempat harus sama persis. Roy memakai bagian 4, 7, dan 8 saat membangun ulang basis pengetahuan asisten, sebab pemuat `ml/assistant/src/sumping_ai/kb/menu.py` membaca berkas ini langsung. Farrel memakai bagian 6 dan 7 untuk menampilkan kategori, satuan, dan penanda menu di menu digital. Devario memegang definisinya dan memutuskan setiap perubahan bentuk berkas.

Kamus ulasan Google Maps menempati berkas terpisah, `ml/assistant/docs/kamus_data_ulasan.md`, dan tidak diulang di sini. Bedanya, kamus itu menjelaskan data ulasan pelanggan yang dianonimkan, mulai dari hasil scraping sampai data bersih, dengan aturan menghapus nama pengulas dan tautan profil, sedangkan kamus ini menjelaskan katalog menu yang tidak memuat data pribadi siapa pun dan tidak melewati tahap anonimisasi. Keduanya hanya bertemu di satu titik, yaitu rata-rata bintang ulasan per menu yang dihitung layanan lain, bukan disimpan di berkas menu.

## 2. Masalah yang diselesaikan

Sebelum ada kamus ini, `menu.csv` beredar sebagai berkas data tanpa penjelasan, dan tiga kesalahpahaman berulang muncul.

Kesalahpahaman pertama soal harga. Berkas memuat dua kolom harga, `harga` dan `varian_harga`, dan keduanya tidak pernah terisi bersamaan. Orang yang hanya membaca `harga` akan menyimpulkan 5 menu tidak punya harga, padahal harga menu itu ada di `varian_harga` dengan bentuk penulisan yang berbeda. Orang yang menjumlahkan kolom `harga` untuk menghitung rata-rata harga menu akan membuang Bakakak Ayam Kampung dari hitungan, menu termahal di daftar.

Kesalahpahaman kedua soal pemisah daftar. Kolom `tag` memakai titik koma, kolom `varian` memakai karakter pipa, dan keduanya berada dalam satu berkas. Kekeliruan ini pernah terukur: `ml/experiments/rekomendasi-hibrida-20261205/modul/perbaikan_tag_preferensi.py` mencatat bahwa kode lama memperlakukan `tag` sebagai himpunan karakter, sehingga `set(menu['M03']['tag'])` menghasilkan huruf, bukan tag, pada 53 dari 53 menu. Akibatnya penyaringan preferensi tidak pernah cocok dengan satu menu pun.

Kesalahpahaman ketiga soal status. Tiga kolom penanda (`andalan`, `terlaris`, `sering_habis`) dan satu kolom ketersediaan (`tersedia`) mudah dibaca sebagai keadaan sekarang, padahal isinya potret saat berkas disusun. Tombol habis di dapur menulis ke tabel `menu_variants` dan `menu_items`, tidak menulis ke berkas ini. Tanpa penjelasan itu, orang mengira `tersedia` di berkas adalah sumber kebenaran ketersediaan.

## 3. Bentuk berkas dan cara membacanya

Berkas berupa CSV dengan baris judul di baris pertama, pemisah koma, encoding UTF-8 tanpa tanda BOM, akhir baris CRLF, dan diakhiri satu baris baru. Ukuran berkas 7.458 byte. Dua puluh sel memuat koma di dalamnya sehingga ditulis di antara tanda kutip ganda, semuanya pada kolom `deskripsi` dan `catatan`. Pembaca wajib memakai pengurai CSV yang memahami tanda kutip, bukan pemisahan dengan `split(',')`.

Nilai boolean ditulis sebagai teks `true` dan `false` huruf kecil, bukan `1` dan `0`. Nilai kosong ditulis sebagai sel kosong, bukan `NULL`, `-`, atau `0`.

## 4. Definisi kolom

Enam belas kolom, semuanya wajib ada di baris judul, meskipun isinya boleh kosong pada sebagian kolom.

| Kolom | Tipe | Wajib | Arti | Contoh nilai | Catatan jebakan |
|---|---|---|---|---|---|
| `id` | teks, 3 karakter | wajib, unik | Kode menu tetap. Pola satu huruf besar diikuti dua angka. | `M03` | Huruf depan menandai kategori: M makanan, S sambel, C cemilan, G aneka gorengan, D minuman. Jangan menurunkan kategori dari nama menu, karena Mendoan dan Cimplung berkategori `makanan` meski berbentuk gorengan. |
| `nama` | teks | wajib, unik | Nama menu seperti yang dipakai pelanggan dan staf. | `Bakakak Ayam Kampung` | Dipakai sebagai kunci pencocokan ke tabel `menu_items` dan ke laporan menu habis dari live-status, jadi ejaan dan huruf besar harus sama persis. D13 pernah bernama Kopi Susu Hot di menu cetak dan diganti agar cocok dengan seed. |
| `kategori` | kategori | wajib | Kode kategori backend, satu dari lima nilai. | `makanan` | Isinya kode, bukan label. Label untuk pelanggan (`Aneka Gorengan`) dibentuk `category_label` di `ml/assistant/src/sumping_ai/kb/menu.py`, tidak disimpan. |
| `varian` | daftar teks | boleh kosong, 48 baris kosong | Nama varian yang tersedia, dipisah karakter pipa. | `Sedang` dan `Besar` | Pemisahnya karakter pipa, bukan koma atau titik koma. Urutan nama harus sama dengan urutan pasangan di `varian_harga`. |
| `harga` | bilangan bulat rupiah | wajib untuk 48 baris, kosong untuk 5 baris | Harga satu porsi menu berharga tunggal. | `25000` | Ditulis tanpa titik, tanpa `Rp`, tanpa desimal. Sel kosong berarti harga ada di `varian_harga`, bukan berarti gratis. |
| `varian_harga` | teks berpasangan | wajib untuk 5 baris, kosong untuk 48 baris | Pasangan nama varian dan harga, dipisah titik koma, tiap pasangan dipisah tanda sama dengan. | `Sedang=120000;Besar=125000` | Hanya terisi pada 5 menu bervarian. Tidak pernah terisi bersama `harga`. |
| `keterangan_harga` | teks | boleh kosong, 48 baris kosong | Keterangan singkat kenapa harga berbeda antar baris. | `sesuai ukuran` | Hanya penjelas untuk manusia. Pemuat basis pengetahuan asisten mengabaikan kolom ini (`ml/assistant/DECISIONS.md` nomor 70), jadi jangan dipakai sebagai sumber harga. |
| `satuan` | kategori | wajib | Satuan jual satu baris menu. | `4 pcs` | Ditulis tanpa awalan `per`, sedangkan `docs/skema-database.md` menulis `per 10 tusuk` dan `per porsi isi 4`. Pemuat asisten membuang awalan itu (`_strip_per`), jadi kedua bentuk diterima, tetapi satu berkas sebaiknya konsisten. |
| `tag` | daftar teks | wajib, tidak ada baris kosong | Kata kunci untuk penyaringan preferensi dan rekomendasi, dipisah titik koma. | `utama;ayam;bakar;gurih` | Pemisahnya titik koma, berbeda dari `varian` yang memakai pipa. Berisi 2 sampai 4 tag per baris dan 34 tag unik. Satu tag bersifat internal, yaitu `perlu_dicek`, dan tidak boleh ditampilkan ke pelanggan. |
| `kelas_masak` | kategori | wajib | Kelas lama masak, satu dari tiga nilai. | `lama` | Bukan durasi per porsi. Generator pesanan memetakannya ke 10, 15, dan 20 menit pada `MASAK_KELAS`, dan nilai itu dipakai memilih menu yang masih muat waktu saji. |
| `andalan` | boolean teks | wajib | Penanda menu unggulan restoran. | `true` | Hanya satu baris bernilai `true`. Backend memakai kolom ini untuk mengurutkan tampilan, menaruh menu andalan paling atas. |
| `terlaris` | boolean teks | wajib | Penanda menu paling banyak dipesan. | `true` | Tujuh baris bernilai `true` dan semuanya berkategori makanan. Backend menghitung ulang penanda ini per kategori dari penjualan 30 hari terakhir (`bacaMenuTerlaris` di `api/src/services/menu.service.js`), jadi nilai di berkas tidak selalu sama dengan yang tampil di aplikasi. |
| `sering_habis` | boolean teks | wajib | Penanda menu yang bahannya cepat habis. | `true` | Dua baris bernilai `true`. Tidak menentukan bisa dipesan atau tidak, karena yang menentukan adalah `tersedia` dan `menu_variants.tersedia`. Generator pesanan memakainya untuk menaikkan peluang item batal dari 0,02 menjadi 0,15. |
| `tersedia` | boolean teks | wajib | Ketersediaan menu saat berkas disusun. | `true` | Ke-53 baris bernilai `true`. Ini potret satu waktu, bukan keadaan sekarang. Perubahan ketersediaan ditulis ke database lewat tombol habis di dapur. |
| `deskripsi` | teks, maksimal 94 karakter | wajib, tidak ada baris kosong | Kalimat penjelas singkat untuk satu menu. | `Ikan nila dibakar dengan sambal. Ukuran Sedang kurang lebih 300 gr, Besar kurang lebih 750 gr.` | Berbeda dari `ml/assistant/data/menu_descriptions.csv` pada 53 dari 53 baris. Basis pengetahuan asisten memakai berkas deskripsi terpisah itu, bukan kolom ini. |
| `catatan` | teks | boleh kosong, 10 baris terisi | Asal-usul angka atau penyesuaian yang dilakukan atas baris itu. | `Harga dari PIC 25 Nov 2026: ukuran Sedang 120.000, Besar 125.000` | Catatan kerja tim, bukan data untuk pelanggan. Jangan dijadikan dasar perhitungan apa pun. |

## 5. Aturan pengisian harga

Harga diisi pada satu dari dua kolom, tidak pernah pada keduanya. Pemeriksaan atas berkas menunjukkan tidak ada baris yang mengisi `harga` dan `varian_harga` sekaligus, dan tidak ada baris yang mengosongkan keduanya.

| Keadaan menu | Jumlah baris | Kolom `harga` | Kolom `varian_harga` | Kolom `varian` |
|---|---|---|---|---|
| Satu harga | 48 | terisi | kosong | kosong |
| Beberapa varian | 5 | kosong | terisi | terisi |

Lima baris bervarian, ditulis persis seperti di berkas:

```
id,nama,varian,varian_harga,keterangan_harga
M03,Bakakak Ayam Kampung,Sedang|Besar,Sedang=120000;Besar=125000,sesuai ukuran
M04,Nila Bakar,Sedang|Besar,Sedang=50000;Besar=85000,sesuai ukuran
M05,Nila Cobek,Sedang|Besar,Sedang=50000;Besar=85000,sesuai ukuran
M06,Nila Goreng,Sedang|Besar,Sedang=50000;Besar=85000,sesuai ukuran
D19,Lemon Tea,Es|Panas,Es=15000;Panas=15000,sesuai varian
```

Bentuk `varian_harga` dibaca berlapis. Tanda titik koma memisahkan varian, tanda sama dengan memisahkan nama varian dari harganya, dan harga ditulis sebagai bilangan bulat tanpa pemisah ribuan. `parse_variant_prices` di `ml/assistant/src/sumping_ai/kb/menu.py` mengurai dengan urutan itu, dan mengabaikan bagian kosong. Urutan varian di `varian_harga` mengikuti urutan nama di kolom `varian`, sehingga pasangan pertama selalu cocok dengan nama pertama.

Kolom `keterangan_harga` memakai dua nilai saja. Empat baris berisi `sesuai ukuran` untuk menu yang harganya bergantung berat atau ukuran ekor, dan satu baris berisi `sesuai varian` untuk Lemon Tea yang harganya sama pada dua varian. Nilai ini tidak mengubah harga apa pun. Harga per ukuran berasal dari seed backend `api/src/db/seeds/04_menu.js` dan dikonfirmasi PIC pada 22 dan 25 November 2026, seperti dicatat pada kolom `catatan` baris terkait.

Rentang nominal pada kolom `harga` adalah Rp3.000 sampai Rp55.000. Nilai terendah Es Teh Tawar dan nilai tertinggi Sate Sapi. Harga tertinggi seluruh berkas justru berada di `varian_harga`, yaitu Rp125.000 pada M03 ukuran Besar.

## 6. Sebaran 53 menu menurut kategori

Lima kategori, 53 baris, tanpa baris ganda pada `id` maupun `nama`.

| Kategori | Jumlah | Rentang harga | Satuan yang dipakai | Kelas masak | Menu terlaris | Menu sering habis |
|---|---|---|---|---|---|---|
| `makanan` | 25 | Rp7.000 sampai Rp125.000 | porsi 16, ekor 4, 4 pcs 4, 10 tusuk 1 | cepat 13, normal 7, lama 5 | 7 | 2 |
| `sambel` | 3 | Rp6.000 | porsi 3 | cepat 3 | 0 | 0 |
| `cemilan` | 2 | Rp17.500 sampai Rp22.500 | porsi 2 | cepat 2 | 0 | 0 |
| `aneka_gorengan` | 4 | Rp12.000 | 4 pcs 4 | cepat 4 | 0 | 0 |
| `minuman` | 19 | Rp3.000 sampai Rp25.000 | gelas 18, botol 1 | cepat 19 | 0 | 0 |

Isi tiap kategori, lengkap 53 nama:

| Kategori | Daftar menu |
|---|---|
| `makanan` | Nasi, Nasi Tutug Oncom, Bakakak Ayam Kampung, Nila Bakar, Nila Cobek, Nila Goreng, Ayam Goreng Bawang, Garang Asem, Sate Sapi, Goreng Belut, Cobek Belut, Oseng Ati Ampela, Tumis Kangkung, Tumis Genjer, Tumis Peda, Tumis Jengkol, Goreng Asin Peda, Goreng Jengkol, Mendoan, Tempe Goreng, Tahu Goreng, Cimplung, Karedok, Pencok Kacang, Pencok Leunca |
| `sambel` | Sambel Terasi, Sambel Tomat, Sambel Surawung |
| `cemilan` | Bubur Candil Campur, Tahu Gejrot |
| `aneka_gorengan` | Bala-bala, Cireng, Gehu, Pisang Goreng |
| `minuman` | Air Mineral, Es Teh Manis, Teh Manis Panas, Es Teh Tawar, Es Jeruk, Es Jeruk Murni, Jeruk Panas, Es Teh Tarik, Es Cingcau Hitam, Es Cendol, Kopi Hitam, Es Kopi Susu, Kopi Susu Panas, Kelapa Murni, Jus Alpukat, Jus Strawberry, Jus Mangga, Jus Melon, Lemon Tea |

Kode menu mengikuti kategori tanpa kecuali: `M` 25 baris untuk makanan, `S` 3 baris untuk sambel, `C` 2 baris untuk cemilan, `G` 4 baris untuk aneka gorengan, `D` 19 baris untuk minuman. Nomor urut berjalan dari 01 tanpa lubang di setiap kelompok.

## 7. Sebaran nilai pada atribut pendukung

Kelas masak dipakai untuk menentukan menu mana yang masih muat disajikan dalam sisa waktu kunjungan.

| `kelas_masak` | Jumlah baris | Kategori yang memakai |
|---|---|---|
| `cepat` | 41 | seluruh sambel, cemilan, aneka gorengan, minuman, dan 13 dari 25 makanan |
| `normal` | 7 | makanan saja |
| `lama` | 5 | makanan saja, yaitu Bakakak Ayam Kampung, Nila Bakar, Nila Cobek, Nila Goreng, dan Garang Asem |

Satuan menentukan cara pelanggan membaca satu porsi.

| `satuan` | Jumlah baris | Arti |
|---|---|---|
| `porsi` | 21 | satu porsi saji |
| `gelas` | 18 | satu gelas minuman |
| `4 pcs` | 8 | satu porsi berisi empat buah |
| `ekor` | 4 | satu ekor ikan atau ayam utuh |
| `botol` | 1 | satu botol kemasan |
| `10 tusuk` | 1 | satu porsi berisi sepuluh tusuk sate |

Tiga penanda dan satu kolom ketersediaan.

| Penanda | Nilai `true` | Baris |
|---|---|---|
| `andalan` | 1 | M03 Bakakak Ayam Kampung |
| `terlaris` | 7 | M03 Bakakak Ayam Kampung, M04 Nila Bakar, M05 Nila Cobek, M07 Ayam Goreng Bawang, M11 Cobek Belut, M22 Cimplung, M23 Karedok |
| `sering_habis` | 2 | M10 Goreng Belut, M11 Cobek Belut |
| `tersedia` | 53 | seluruh baris |

Tag berjumlah 34 nilai unik dengan 179 kemunculan, rata-rata 3,38 tag per baris. Sebaran ke-34 nilai, dihitung dengan memecah kolom `tag` pada titik koma lalu menghitung kemunculan tiap nilai:

| Tag | Jumlah menu | Tag | Jumlah menu |
|---|---|---|---|
| `minuman` | 19 | `asin` | 2 |
| `manis` | 15 | `belut` | 2 |
| `dingin` | 14 | `cobek` | 2 |
| `goreng` | 12 | `kuah` | 2 |
| `pedas` | 12 | `pendamping` | 2 |
| `utama` | 12 | `tempe` | 2 |
| `vegetarian` | 11 | `asam` | 1 |
| `camilan` | 8 | `netral` | 1 |
| `sayur` | 8 | `oncom` | 1 |
| `ikan` | 5 | `perlu_dicek` | 1 |
| `teh` | 5 | `pisang` | 1 |
| `tumis` | 5 | `sapi` | 1 |
| `ayam` | 4 | `bakar` | 3 |
| `jeruk` | 4 | `gurih` | 3 |
| `jus` | 4 | `kopi` | 3 |
| `panas` | 4 | `sambel` | 3 |
| `segar` | 4 | `tahu` | 3 |

Enam tag muncul sekali saja: `asam`, `netral`, `oncom`, `perlu_dicek`, `pisang`, dan `sapi`. Tag `perlu_dicek` adalah penanda internal dan satu-satunya tag yang tidak boleh tampil ke pelanggan. `build_index.py` membuangnya dari teks chunk, dan `ml/assistant/tests/test_config_kb.py` menjaga agar kata `ubi`, `singkong`, dan `gula aren` tidak masuk basis pengetahuan lewat menu M22. Tag `ubi` sengaja tidak dipakai karena alasan itu, meski kata `singkong` masih tersisa di kolom `deskripsi` Cimplung.

## 8. Hubungan dengan pesanan sintetis dan simulator antrean

`kode_menu` pada `ml/data/sintetis/pesanan/order_items.csv` merujuk kolom `id` di berkas ini. Kolom itu bukan kunci asing yang dijaga database, jadi kesesuaiannya diperiksa skrip. `ml/scripts/validasi_pesanan.py` memuat dua aturan untuk itu: aturan 10 memeriksa `harga_satuan` setiap baris item sama dengan harga menu di berkas ini, dan aturan 14 memeriksa setiap `kode_menu` ada di daftar 53 menu. Keduanya lulus tanpa selisih pada 120.068 baris item, dan ke-53 kode terpakai, tidak ada kode asing dan tidak ada menu yang menganggur.

Pesanan mencerminkan pola menu populer. Generator memakai `terlaris`, `andalan`, dan `sering_habis` untuk membentuk komposisi, lalu validasi memeriksa hasilnya. Aturan 4 menuntut lima menu yang disebut PIC menempati peringkat 1 sampai 5, aturan 5 menuntut Bakakak Ayam Kampung di peringkat 1, dan keduanya lulus. Urutan lima besarnya: Bakakak Ayam Kampung 11.770 baris, Nila Bakar 7.191, Karedok 6.519, Cobek Belut 4.384, Nila Cobek 4.367. Angka itu dihitung dengan menghitung baris `order_items.csv` per nama menu, hanya kategori makanan, dan tanpa menyertakan Nasi, sama seperti `frekuensi_laris` di skrip validasi. Tujuh menu bertanda `terlaris` menyumbang 30,5% dari 120.068 baris item, dengan rata-rata 5.230 baris per menu, sedangkan 46 menu lain rata-rata 1.814 baris.

Sambungan ke simulator antrean berjalan lewat `visit_id`, bukan lewat menu. `pesanan/orders.csv` memuat 12.740 pesanan yang menunjuk 12.524 kunjungan, seluruhnya ada di `ml/data/sintetis/visits.csv`. Dari kunjungan itu, 1.699 di antaranya juga tercatat di `ml/data/sintetis/queue.csv`, yaitu populasi yang pernah masuk daftar tunggu. Kolom `kelas_masak` ikut menentukan isi pesanan: generator memilih menu yang kelasnya masih muat dalam sisa waktu kunjungan, dengan pemetaan `cepat` 10 menit, `normal` 15 menit, dan `lama` 20 menit.
