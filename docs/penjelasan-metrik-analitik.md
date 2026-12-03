# Penjelasan Angka Dashboard Analitik

Untuk manager dan PIC. Satu paragraf per angka, tanpa istilah teknis.
Rumus dan nama kolomnya ada di `docs/metrik-analitik.md`, dokumen ini tidak perlu dibaca orang teknis.

---

## Sebelum membaca: dua jenis data di halaman ini

Ada dua kotak data yang **tidak boleh dicampur**, dan halaman ini memberi label sumber di setiap
panelnya.

**Data aplikasi** adalah semua yang tercatat sejak warung memakai Sumping.ai: tamu mendaftar
antrean, memesan, membayar, mengisi survei. Data ini bertambah sendiri setiap hari dan selalu
terbaru sampai detik ini.

**Data unggahan** adalah catatan penjualan lama yang diunggah dari Excel. Isinya hanya sampai
tanggal terakhir di berkas itu, dan tidak bertambah sampai ada yang mengunggah lagi.

Angka dari dua kotak ini tidak pernah dijumlahkan. Kalau panel bertuliskan "data aplikasi",
angkanya hanya dari kotak pertama.

---

## Angka tentang tamu yang datang

**Grup mendaftar.** Berapa rombongan yang mendaftar antrean. Satu keluarga berlima dihitung satu
grup. Kalau angka ini 100 dalam sehari, artinya seratus rombongan.

**Dilayani.** Dari yang mendaftar, berapa persen akhirnya mendapat meja. Angka normal di atas 90
persen. Kalau turun ke 70, artinya tiga dari sepuluh rombongan pulang tanpa makan, dan itu uang yang
hilang tanpa tercatat di mana pun.

**Hilang.** Kebalikannya: berapa persen yang mendaftar lalu tidak jadi duduk. Terbagi dua, yaitu
yang namanya dipanggil tetapi tidak datang, dan yang membatalkan sendiri. Yang pertama biasanya
karena menunggu terlalu lama.

**Grup per hari.** Rata-rata berapa rombongan datang setiap hari. Gunakan angka ini untuk
membandingkan bulan yang panjangnya berbeda. "Bulan ini 2.100 grup" tidak berarti naik kalau bulan
lalu hanya 28 hari dan bulan ini 31 hari.

**Hari biasa dan akhir pekan dipisah.** Ini penting. Rata-rata gabungan menyembunyikan kenyataan
bahwa hari biasa biasa saja dan akhir pekan kacau. Contoh nyata dari data: hari biasa 76 grup per
hari, akhir pekan 175 grup per hari, lebih dari dua kali lipat.

---

## Angka tentang menunggu

**Menunggu biasanya.** Setengah tamu menunggu lebih cepat dari angka ini, setengah lebih lama. Ini
angka yang lebih jujur daripada rata-rata, karena rata-rata bisa ditarik oleh beberapa tamu yang
menunggu sangat lama.

**Menunggu paling lama bagi sepuluh persen.** Kalau angkanya 74 menit, artinya satu dari sepuluh tamu
menunggu lebih dari sejam. Ini angka yang sebaiknya dipakai saat menjanjikan waktu tunggu ke tamu.
Menjanjikan 20 menit padahal satu dari sepuluh menunggu 74 menit akan menghasilkan keluhan.

**Dua cara menghitung, dan kenapa bisa berbeda jauh.** Halaman ini punya dua angka menunggu, dan
keduanya benar.

Angka pertama menghitung **semua tamu**, termasuk yang langsung dapat meja tanpa mengantre. Karena
tiga perempat tamu memang tidak pernah mengantre, angka ini terlihat kecil: biasanya hanya 3 menit.

Angka kedua menghitung **hanya tamu yang benar-benar mengantre**. Ini yang dirasakan tamu saat warung
ramai, dan angkanya jauh lebih besar: biasanya 27 menit, sepuluh persen terburuk 93 menit.

Kalau Anda membandingkan dengan dashboard harian dan angkanya berbeda, itu sebabnya. Lihat
keterangannya, bukan menyimpulkan salah satu rusak.

**Menunggu terlama.** Tunggu paling lama yang pernah terjadi. Pakai ini untuk memeriksa keluhan tamu.
Kalau ada yang mengeluh menunggu dua jam, angka ini menunjukkan keluhannya masuk akal.

---

## Angka tentang dapur

**Pesanan.** Berapa pesanan masuk ke dapur.

**Pesanan susulan.** Rata-rata berapa kali satu rombongan memesan. Kalau angkanya 1,0, tamu tidak
pernah menambah pesanan setelah yang pertama. Itu peluang: tawarkan minuman atau camilan susulan,
karena sekarang tidak terjadi sendiri.

**Lama memasak.** Setengah pesanan selesai dimasak lebih cepat dari angka ini. Ini angka yang
menjelaskan mengapa tamu menunggu.

**Lama mengantar.** Jeda antara makanan siap di dapur dan sampai di meja. Kalau angka ini kecil,
berarti pelayanan sudah baik dan yang perlu diperbaiki adalah dapurnya, bukan waiters-nya.

**Total pesan sampai saji.** Dari pesanan masuk dapur sampai makanan di meja. Ini angka yang
dirasakan tamu. Bandingkan dengan janji yang diucapkan waiters.

**Terlambat.** Berapa pesanan yang melewati batas waktu yang Anda atur sendiri di halaman
Pengaturan. Kalau batasnya diubah, angka ini ikut berubah.

**Dibatalkan.** Berapa persen pesanan dibatalkan, biasanya karena menu habis. Kalau angka ini naik,
periksa stok bahan atau tandai menu yang sering habis sebagai tidak tersedia lebih awal.

---

## Angka tentang uang

**Total.** Berapa rupiah nilai tagihan yang sudah lunas.

**Rata-rata per rombongan.** Rata-rata satu rombongan membelanjakan berapa. Angka yang biasa dihafal
pemilik warung.

**Rata-rata per tagihan.** Hampir sama, tetapi dibagi jumlah tagihan, bukan jumlah rombongan. Karena
tidak semua rombongan membayar, angka ini sedikit lebih tinggi. Kalau tampil dua angka seperti ini,
lihat penyebutnya.

**Rata-rata per orang.** Dibagi jumlah orang, bukan jumlah rombongan. Angka ini bisa dibandingkan
dengan warung lain karena tidak terpengaruh besar-kecilnya rombongan.

**Tamu khas dan tamu besar.** Median adalah nilai rombongan yang di tengah: separuh tamu belanja
kurang dari itu. Angka sepuluh persen teratas menunjukkan tamu besar. Keduanya berguna untuk
menyiapkan paket atau meja besar.

**QRIS dan tunai.** Berapa bagian pendapatan dari masing-masing cara bayar. Pakai angka QRIS untuk
memperkirakan biaya layanan, dan angka tunai untuk menyiapkan uang kembalian di kasir.

**Pembayaran batal.** Berapa persen nilai pembayaran yang gagal atau dibatalkan. Kalau naik
tiba-tiba, periksa penyedia QRIS sebelum menyalahkan kasir.

---

## Angka tentang menu

**Porsi terjual.** Berapa porsi yang keluar dari dapur. Satu porsi adalah satu hidangan, jadi satu
pesanan nasi untuk empat orang dihitung empat porsi.

**Porsi per orang.** Rata-rata satu tamu memesan berapa porsi. Angka ini untuk merencanakan bahan.
Kalau jumlah tamu turun sepuluh persen tetapi angka ini tetap, kebutuhan bahan tidak turun sebanyak
yang dikira.

**Menu teratas menurut porsi.** Menu apa yang paling sering keluar dari dapur.

**Menu teratas menurut pendapatan.** Menu apa yang paling banyak menghasilkan uang. **Urutannya
berbeda dari urutan porsi, dan itu memang tujuannya.** Contoh nyata: nasi paling banyak keluar, tetapi
Bakakak Ayam Kampung menghasilkan uang paling banyak karena harganya jauh lebih tinggi. Manager yang
hanya melihat daftar porsi akan mengurus nasi dan mengabaikan menu yang sebenarnya menghidupi warung.

**Bagian per kategori.** Berapa bagian makanan, minuman, camilan, gorengan, dan sambel. Contoh nyata:
minuman memberi sepertiga porsi tetapi hanya seperlima uang. Makanan memberi tiga perlima porsi dan
empat perlima uang. Kalau ingin menambah pemasukan tanpa menambah tamu, menaikkan harga minuman
sedikit lebih aman, karena minuman bukan alasan orang datang ke warung.

**Konsentrasi.** Berapa bagian pendapatan yang datang dari lima menu teratas. Kalau angkanya 50
persen, setengah pemasukan bergantung pada lima menu saja. Satu bahan yang habis bisa mengguncang
sehari penuh.

**Menu paling sedikit terjual.** Bukan berarti harus dihapus. Ini daftar untuk dipertimbangkan, karena
bahan yang dibeli setiap hari untuk menu yang jarang dipesan membuang uang dan ruang simpan. Jangan
memutuskan dari satu bulan data; tanyakan dulu apakah menu itu musiman.

**Menu tidak terjual.** Menu yang ada di daftar tetapi tidak pernah dipesan sama sekali pada periode
itu. Menu seperti ini hanya membingungkan tamu dan memakan tempat di daftar.

**Ukuran besar dan sedang.** Untuk menu yang punya ukuran, berapa bagian masing-masing. Kalau ukuran
besar jarang dipesan dan bahannya sering tersisa, pertimbangkan menyesuaikan porsinya.

**Harga rata-rata satu porsi.** Kalau angka ini turun sementara jumlah tamu tetap, artinya tamu
beralih ke menu yang lebih murah, dan pemasukan akan turun menyusul.

---

## Angka tentang survei

**Jumlah survei.** Berapa tamu yang mengisi formulir survei.

**Partisipasi.** Berapa persen tamu yang mengisi. Ini penting sebelum mempercayai angka lain.
"Rating 4,8 dari 12 orang" terdengar bagus, tetapi kalau tamunya 1.200 orang, angka itu tidak mewakili
siapa pun.

**Rating keseluruhan.** Nilai rata-rata 1 sampai 5.

**Rating per aspek.** Rasa, waktu tunggu, dan pelayanan dipisah. Inilah yang bisa ditindaklanjuti.
Rating keseluruhan 4,2 tidak memberi tahu apa yang harus diperbaiki; kalau rasa 4,7 tetapi waktu
tunggu 3,1, sudah jelas jawabannya.

**Pujian dan keluhan.** Berapa komentar yang bernada positif, negatif, dan campuran. Komposisi ini
lebih berguna daripada rata-rata. Dua puluh pujian dan dua puluh keluhan bisa memberi rata-rata yang
sama dengan empat puluh komentar biasa, padahal masalahnya berbeda jauh.

**Keluhan terbanyak.** Dikelompokkan per topik: rasa, waktu tunggu, pelayanan, kebersihan. Ini yang
mengurutkan mana yang diperbaiki lebih dulu.

**Angka survei bisa kosong.** Kalau panel survei menampilkan tanda "–" bukan nol, artinya belum ada
tamu yang mengisi pada periode itu, atau komentarnya belum selesai dianalisis. Itu bukan kerusakan.

---

## Angka dari data unggahan

**Total porsi dan total penjualan.** Menurut catatan Excel yang diunggah, bukan menurut aplikasi.
Nilainya bisa berbeda dari angka pendapatan di atas, karena harganya berasal dari masa lalu dan
cakupannya hanya sampai tanggal terakhir di berkas.

**Jumlah tanggal dan menu.** Untuk memastikan berkas yang diunggah tidak salah potong. Berkas satu
bulan yang hanya memuat 12 tanggal akan ketahuan dari sini, bukan dari total.

**Seberapa timpang harian.** Kalau angkanya 39 persen, hari tersibuk bisa dua setengah kali hari
tersepi. Menyiapkan bahan dengan rata-rata akan kehabisan pada hari ramai.

---

## Panel ringkasan menu (usulan, belum disetujui)

**Ini usulan, belum diputuskan.** Juanda, Roy, dan Daffa harus setuju lebih dulu. Kalau ditolak,
tampilan tidak berubah.

**Isinya.** Di atas rincian per tanggal, dua hal. Tabel sepuluh menu teratas dengan porsi dan rupiah,
bisa diurutkan menurut keduanya. Di bawahnya grafik batang porsi per hari.

**Gunanya.** Sekarang halaman analitik hanya menjawab "apa yang saya unggah". Pertanyaan "menu mana
yang menghidupi warung" tidak bisa dijawab dari tampilan sekarang.

**Contoh dari data November.** Nasi paling banyak terjual, 9.736 porsi, tetapi hanya menghasilkan
Rp68.152.000. Bakakak Ayam Kampung terjual 1.185 ekor dan menghasilkan Rp143.975.000, lebih dari dua
kali Nasi dengan seperdelapan jumlah. Kalau tabel hanya menampilkan porsi, yang terlihat penting
adalah Nasi, padahal yang membayar sewa warung Bakakak.

Lima menu teratas menyumbang 50,1 persen pendapatan. Kalau salah satu bahannya habis, dampaknya besar.

## Satu kalimat penutup

Kalau hanya satu panel yang dibaca manager setiap pagi, bacalah **waktu tunggu per jenis hari** dan
**menu teratas menurut pendapatan**. Yang pertama memberi tahu kapan perlu menambah orang, yang kedua
memberi tahu menu mana yang tidak boleh kehabisan bahan.
