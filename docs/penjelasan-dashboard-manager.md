# Penjelasan Dasbor Manager untuk Pemilik Warung

Dokumen ini untuk pemilik warung dan manajer. Tidak perlu tahu istilah teknis untuk
membacanya. Setiap istilah asing dijelaskan di dalam tanda kurung, dan ada daftar istilah
di bagian akhir.

Dokumen ini dirujuk oleh `docs/metrik-dashboard.md` baris 9. Rumus lengkap tiap angka ada
di sana, tetapi dokumen itu untuk pengembang, bukan untuk pembaca dokumen ini.

## 1. Dua halaman yang berbeda, jangan tertukar

Di dalam aplikasi ada dua halaman yang sama-sama berisi angka penjualan. Keduanya menjawab
pertanyaan berbeda dan tidak boleh dijumlahkan.

| | Dasbor manager | Halaman analitik |
|---|---|---|
| Alamat | menu **Dashboard** | menu **Analitik** |
| Isi | keadaan warung pada satu tanggal | rekap penjualan dari berkas yang diunggah |
| Asal angka | transaksi yang tercatat di aplikasi hari itu | berkas Excel/CSV yang diunggah manajer |
| Rentang waktu | satu tanggal, biasanya hari ini | bisa berbulan-bulan, sesuai isi berkas |
| Bisa berubah sendiri | ya, tiap menit dan saat ada pesanan baru | tidak, hanya saat ada unggahan baru |
| Kalau kosong | berarti hari itu memang belum ada tamu | berarti belum ada berkas yang diunggah |

Kalau angka di dua halaman itu berbeda, itu normal. Dasbor menghitung transaksi yang lewat
aplikasi. Halaman analitik menghitung apa yang tertulis di berkas, termasuk penjualan dari
masa sebelum aplikasi dipakai.

## 2. Yang ditampilkan dasbor manager

Dasbor manager membuka halaman pada tanggal hari ini. Ada dua tombol tanggal di kanan
atas, **Hari ini** dan **Kemarin**, ditambah pemilih tanggal bebas. Tanggal setelah hari
ini tidak bisa dipilih, karena kejadian yang belum terjadi tidak punya angka.

Angka dimuat ulang sendiri setiap satu menit. Untuk **hari ini** saja, angka juga dimuat
ulang setiap ada kejadian yang mengubahnya: tamu duduk, pesanan masuk dapur, pesanan siap,
pembayaran, atau survei baru. Kalau manager sedang melihat tanggal lampau, kabar-kabar itu
diabaikan karena angka tanggal lampau tidak berubah lagi.

Enam kartu angka ada di bagian atas, lalu satu kartu pendapatan, satu grafik per jam, satu
daftar menu terlaris, satu kartu perkiraan besok, satu kartu simulasi, dan satu kartu
ringkasan kata pelanggan. Berikut artinya satu per satu.

## 3. Berapa tamu hari ini

**Kartu Kunjungan.** Angka besar adalah jumlah **grup** (rombongan tamu) yang duduk hari
itu. Di bawahnya tertulis jumlah **orang** dan rata-rata orang per grup.

Sumbernya catatan kunjungan, satu baris setiap kali satu rombongan didudukkan ke meja.
Rombongan yang langsung duduk tanpa antre tetap terhitung. Satu keluarga berlima dihitung
satu grup dan lima orang.

Kalau angkanya **0**, artinya belum ada satu pun rombongan yang didudukkan pada tanggal
itu. Pada hari yang masih berjalan, angka 0 pagi hari adalah hal biasa. Kalau angkanya
**tanda hubung** pada bagian orang per grup, artinya belum ada kunjungan sehingga
rata-ratanya tidak bisa dihitung. Tanda hubung berarti "tidak ada data", bukan nol.

## 4. Berapa yang masih menunggu

**Kartu Waiting list** (daftar tunggu). Angka besar adalah jumlah grup yang mendaftar
antrean hari itu. Di bawahnya dipecah menjadi berapa yang sudah duduk, berapa yang
dilewati, dan berapa yang batal.

Sumbernya catatan antrean. Bedanya dengan kartu kunjungan: kunjungan mencatat yang sudah
duduk, antrean mencatat yang mendaftar. Tamu yang mendaftar lalu batal tetap terhitung di
kartu ini, tetapi tidak muncul di kartu kunjungan.

Arti angka nol: belum ada yang mendaftar antrean. Arti angka **dilewati**: namanya sudah
dipanggil tetapi tidak datang dalam batas tunggu. Arti angka **batal**: tamunya sendiri
yang membatalkan sebelum dipanggil. Dua hal ini berbeda dan sebaiknya tidak digabung saat
dibicarakan dengan staf.

**Kartu Rata-rata tunggu** di sebelahnya menunjukkan berapa menit tamu menunggu, dari
mendaftar sampai benar-benar duduk. Yang dihitung hanya tamu yang akhirnya duduk. Kalau
kartu ini menampilkan tanda hubung, artinya belum ada satu pun tamu antrean yang sudah
duduk, sehingga rata-ratanya belum ada.

## 5. Meja mana yang kosong

**Kartu Meja terisi saat ini** menunjukkan persentase meja yang sedang terpakai, dengan
keterangan "sekian dari sekian meja" di bawahnya.

Sumbernya daftar meja warung. Ada tiga keadaan meja: kosong, terisi, dan perlu dibersihkan.
Yang dihitung sebagai terpakai hanya yang berstatus terisi. Meja yang sedang dibersihkan
tidak dihitung terpakai, walaupun juga belum bisa dipakai tamu baru.

Satu hal yang sering mengejutkan: **kartu ini tidak mengikuti tanggal yang dipilih**.
Angkanya selalu keadaan sekarang. Kalau manager memilih tanggal minggu lalu, kartu
kunjungan, antrean, dapur, dan pendapatan ikut berubah, tetapi kartu meja tetap menunjukkan
keadaan hari ini. Alasannya, aplikasi hanya menyimpan keadaan meja saat ini, tidak menyimpan
riwayatnya.

Kalau persentasenya **0 persen**, artinya tidak ada meja yang sedang terisi. Kalau
tertulis tanda hubung, artinya belum ada meja aktif yang terdaftar, dan itu perlu
dilaporkan ke pengembang.

Daftar meja satu per satu, lengkap dengan nomornya, ada di halaman **Meja** pada menu
samping, bukan di dasbor. Halaman itu dipakai penerima tamu untuk mendudukkan tamu.

## 6. Seberapa cepat dapur

**Kartu Pesanan dapur.** Angka besar adalah jumlah pesanan yang masuk ke dapur pada
tanggal itu. Di bawahnya ada dua angka: rata-rata menit memasak, dan berapa pesanan yang
terlambat.

Sumbernya catatan pesanan. Pesanan yang dibatalkan tidak ikut dihitung, baik pada jumlah
maupun pada rata-rata.

Rata-rata memasak dihitung dari pesanan masuk dapur sampai dinyatakan siap oleh dapur.
Jeda antara siap dan diantar ke meja tidak ikut dihitung, karena itu pekerjaan pelayan,
bukan pekerjaan dapur. Kalau angka rata-ratanya tanda hubung, artinya belum ada pesanan
yang selesai dimasak pada tanggal itu.

**Terlambat** artinya pesanan yang belum siap melebihi batas menit yang diatur manager.
Batasnya bisa diubah di halaman **Pengaturan**, dan bawaannya 45 menit. Pesanan yang masih
dimasak ikut dihitung terlambat kalau sudah lewat batas, justru karena pesanan itulah yang
paling perlu diperhatikan. Kalau angkanya 0, tidak ada yang melewati batas, dan itu kabar
baik.

## 7. Berapa pendapatan

**Kartu Pendapatan** menampilkan total rupiah yang sudah dibayar tamu pada tanggal itu, lalu
memecahnya menjadi dua: yang dibayar lewat QRIS dan yang dibayar tunai di kasir. Di kartu
ini ada label **SIMULASI**, dan label itu penting, lihat bagian 11.

Sumbernya catatan pembayaran, bukan catatan tagihan. Yang dihitung hanya pembayaran yang
berstatus berhasil, yaitu yang sudah benar-benar dibayar. Tagihan yang masih menunggu
pembayaran dan tagihan yang dibatalkan tidak dihitung. Karena itu angka di sini bisa lebih
kecil daripada jumlah tagihan yang dibuat hari itu.

Kalau angkanya **Rp0**, artinya belum ada pembayaran berhasil pada tanggal itu. Itu angka
yang sah, bukan tanda halaman rusak.

Jumlah QRIS ditambah tunai harus sama dengan total. Kalau suatu hari tidak sama, ada cara
bayar ketiga yang belum tercatat namanya, dan itu perlu dilaporkan ke pengembang.

## 8. Menu apa yang paling laku

**Kartu Menu terlaris** menampilkan paling banyak tiga menu, urut dari yang paling banyak
dipesan, dengan satuan porsi. Panjang batangnya dibandingkan dengan menu peringkat satu.

Sumbernya rincian pesanan, yaitu baris menu di dalam setiap pesanan. Baris yang dibatalkan
tidak ikut dijumlah, dan pesanan yang dibatalkan juga tidak ikut. Jadi kalau satu porsi
dibatalkan tamu, porsi itu tidak dihitung.

Kalau kartunya bertuliskan **"Belum ada pesanan pada tanggal ini"**, artinya tidak ada satu
pun baris menu yang bisa dijumlah pada tanggal itu. Keadaan yang menghasilkan tulisan ini
ada dua: memang belum ada pesanan, atau semua pesanan hari itu dibatalkan. Aplikasi memakai
kalimat yang sama untuk keduanya, jadi lihat halaman pesanan kalau perlu memastikan yang
mana.

Perlu diingat, angka ini menghitung porsi, bukan uang. Nasi biasanya menduduki peringkat
satu karena hampir setiap tamu memesannya sebagai pendamping. Kalau yang ingin diketahui
adalah lauk mana yang paling digemari, saring sendiri dengan melihat menu selain nasi.

Nama menu yang muncul adalah nama saat pesanan dicatat. Jadi kalau menu sudah diganti nama
atau dihapus dari katalog, laporan tanggal lampau tetap menampilkan nama yang benar.

## 9. Bagaimana penilaian tamu

**Kartu Survei** menampilkan rata-rata bintang dari 1 sampai 5, jumlah tamu yang mengisi,
dan berapa persen grup yang mengisi survei.

Sumbernya catatan survei kepuasan. Yang dipakai adalah bintang keseluruhan. Penilaian rasa,
pelayanan, dan waktu tunggu disimpan terpisah dan tidak ditampilkan di kartu ini.

Survei bersifat sukarela, jadi jumlahnya selalu jauh lebih kecil daripada jumlah grup.
Angka persen di bawahnya membantu membacanya. Kalau 20 dari 100 grup mengisi, itu 20 persen.
Kalau kartunya tanda hubung, artinya belum ada yang mengisi survei pada tanggal itu, dan
rata-rata bintang belum bisa dihitung.

**Kartu Kata pelanggan, 7 hari terakhir** di bagian bawah merangkum semua survei selama
tujuh hari yang berakhir pada tanggal yang dipilih, bukan hanya tanggal itu. Kalau
ringkasan otomatis sedang tidak tersedia, kartu ini menampilkan komentar dengan bintang
terendah, supaya keluhan tetap terbaca. Kalau tertulis "Belum ada survei pada periode ini",
memang tidak ada satu pun survei dalam tujuh hari itu.

## 10. Grafik per jam, perkiraan besok, dan simulasi

**Grafik Kedatangan dan antrean per jam** punya dua seri. Batang menunjukkan berapa grup
yang mulai duduk pada jam itu. Garis menunjukkan berapa grup yang sedang menunggu tepat di
awal jam itu. Dua hal berbeda: yang satu kedatangan, yang satu tumpukan yang masih menunggu.
Grafik ini yang dipakai untuk memutuskan berapa orang staf bertugas pada jam tertentu.

Grafik selalu menampilkan semua jam dari jam buka sampai sebelum jam tutup, termasuk jam
yang tidak ada tamunya. Alasannya supaya bentuk grafik antar hari bisa dibandingkan tanpa
salah membaca. Jam buka dan jam tutupnya diambil dari halaman **Pengaturan**, bawaannya
09.00 sampai 18.00, sehingga grafiknya berisi sembilan batang jam.

**Kartu Perkiraan kedatangan besok** menampilkan perkiraan jumlah orang besok beserta
sebaran per jam. Kalau ada label "Model AI", angkanya dari model perkiraan. Kalau
labelnya "Rata-rata 4 minggu", model sedang tidak tersedia dan angkanya dihitung dari
rata-rata hari yang sama empat minggu terakhir. Kalau kartunya kosong dengan keterangan
bahwa prediksi muncul setelah ada data kunjungan beberapa minggu, artinya datanya memang
belum cukup.

**Kartu Bagaimana jika** menghitung ulang antrean dengan skenario tertentu. Manager bisa
mencoba menambah beberapa meja, atau menaikkan jumlah pengunjung sekian persen, lalu
menekan Hitung. Skenarionya selalu dihitung untuk **besok**, bukan untuk tanggal yang
sedang dipilih di bagian atas halaman. Hasilnya membandingkan rata-rata tunggu dan antrean
terpanjang sebelum dan sesudah skenario, disertai satu kalimat kesimpulan. Ini alat bantu
berpikir, bukan janji. Kalau layanan simulasi sedang mati, kartu ini memberi tahu bahwa
hasil belum tersedia, dan halaman tetap bisa dipakai.

## 11. Angka yang belum bisa dipercaya

Bagian ini perlu dibaca sebelum angka di dasbor dipakai untuk mengambil keputusan.

**Data operasional sekarang masih data sintetis.** Artinya transaksi yang tampil di dasbor
belum tentu berasal dari tamu sungguhan. Untuk keperluan pengembangan dan demo, tim
mengisinya dengan data bangkitan yang menyerupai pola warung: jumlah rombongan, jam ramai,
lama masak, dan harga menu dibuat mengikuti keterangan PIC. Angka yang dihasilkan masuk
akal, tetapi bukan catatan penjualan sebenarnya.

Akibat yang perlu disadari:

- Jangan memakai angka dasbor sebagai dasar pembukuan atau laporan pajak.
- Jangan membandingkan angka dasbor dengan catatan kasir fisik, karena keduanya bisa
  berasal dari sumber yang berbeda.
- Pola yang terlihat, misalnya jam ramai atau menu terlaris, hanya bisa dipercaya sebagai
  gambaran kasar sampai data sungguhan terkumpul.

**Pembayaran di aplikasi juga simulasi.** Tidak ada uang sungguhan yang berpindah, dan
aplikasi tidak terhubung ke bank atau penyedia QRIS. Karena itu kartu pendapatan diberi
label SIMULASI. Angka rupiahnya benar sebagai hitungan, tetapi uangnya tidak pernah masuk
ke rekening.

**Sebagian fitur AI masih kerangka.** Model perkiraan kedatangan, simulasi "bagaimana jika",
dan estimasi waktu tunggu di aplikasi ini masih berupa model sederhana yang belum dilatih
dengan data warung sungguhan. Jawabannya bisa dipakai untuk melihat cara kerja fitur, bukan
untuk merencanakan pembelian bahan.

**Isi halaman analitik bergantung pada berkas yang diunggah.** Kalau berkasnya salah, angka
rekapnya ikut salah, dan aplikasi tidak bisa tahu mana yang benar. Aplikasi menolak baris
yang jelas-jelas salah, misalnya tanggal yang tidak ada atau jumlah nol, dan menolak seluruh
tanggal bila ada satu baris bermasalah. Tetapi berkas yang salah ketik dengan format benar
tetap akan diterima.

**Booking belum punya data.** Halaman booking ada di aplikasi, tetapi sampai dokumen ini
ditulis belum ada catatan booking yang mengisinya. Karena itu tidak ada angka booking yang
bisa dilaporkan.

## 12. Daftar istilah

**Antrean** (waiting list): daftar tunggu tamu sebelum mendapat meja.

**Grup**: satu rombongan tamu yang duduk bersama di satu meja. Satu keluarga berlima
dihitung satu grup.

**Kunjungan**: satu kali satu rombongan duduk dan dilayani. Di catatan aplikasi disebut
sesi.

**Meja terisi**: meja yang sedang dipakai tamu. Meja yang sedang dibersihkan bukan meja
terisi, walaupun juga belum bisa dipakai.

**Okupansi**: persentase meja yang terpakai dibanding seluruh meja aktif.

**Porsi**: satu sajian menu. Sebagian menu dijual utuh, misalnya bakakak ayam kampung dan
ikan nila, sehingga hitungannya per ekor, bukan per potong.

**QRIS**: cara bayar memindai kode batang dengan aplikasi pembayaran. Di aplikasi ini masih
simulasi, tidak terhubung ke bank.

**Tunai**: uang fisik yang dibayar di kasir.

**Rating**: nilai bintang dari tamu, 1 paling rendah, 5 paling tinggi.

**Dilewati**: tamu yang sudah dipanggil tetapi tidak datang dalam batas waktu tunggu.

**Batal**: tamu yang membatalkan sendiri antreannya sebelum dipanggil.

**Terlambat**: pesanan yang belum siap setelah lewat batas menit yang diatur manager.
Batasnya bisa diubah di halaman Pengaturan.

**Perlu dibersihkan**: keadaan meja setelah tamu selesai, sebelum dibereskan petugas.

**Data sintetis**: data buatan yang menyerupai data sungguhan, dipakai untuk pengembangan
dan demo. Bukan catatan penjualan sebenarnya.

**Simulasi**: hitungan yang meniru keadaan sebenarnya tanpa uang atau layanan sungguhan.

**CSV**: jenis berkas teks berisi tabel yang bisa dibuka Excel. Itu format yang dipakai
untuk mengunggah catatan penjualan lama.

**Unggahan**: berkas yang dikirim manager ke aplikasi lewat halaman Analitik.
