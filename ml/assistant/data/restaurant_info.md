# Informasi Warung Pengkolan Jati Cabang 2

Sumber: jawaban PIC (General Manager; jawaban susulan 30 Nov 2026 di `docs/info-pic.md`), Project Plan final, data awal backend yang disepakati tim pada 22 Nov 2026 (`docs/skema-database.md`), dan aturan aplikasi di `docs/kontrak-api.md` (diperbarui 2 Des 2026). Dokumen ini sengaja tidak memuat jam (misalnya pukul buka) dan angka persen: guardrail menolak jam yang tidak datang dari data real-time dan menganggap angka persen sebagai promo. Satu topik per judul `##`; setiap topik menjadi satu chunk knowledge base. Nilai `BELUM_DIKONFIRMASI` berarti belum ada jawaban PIC dan asisten tidak boleh mengarangnya.

## Nama dan profil
Warung Pengkolan Jati Cabang 2 adalah restoran khas Sunda di Sumedang. Restoran ini banyak dikunjungi wisatawan dan keluarga. Aplikasi yang dipakai untuk antrean, pemesanan, dan pembayaran bernama Sumping.ai, dan asisten virtualnya bernama Asisten Sumping.ai.

## Alamat dan lokasi
Alamat: Sawah Pojok, Naluk, Cimalaka, Sumedang, Jawa Barat. Untuk petunjuk arah, cari "Warung Pengkolan Jati 2" di aplikasi peta atau minta lokasi lewat WhatsApp 081-38-935-935.

## Kontak
WhatsApp: 081-38-935-935. Instagram: @warungpengkolanjati2. Untuk pertanyaan yang tidak bisa dijawab asisten, hubungi WhatsApp tersebut atau tanyakan langsung ke staf.

## Jam buka
Jam buka dan jam tutup diatur pengelola di sistem Sumping.ai dan bisa berubah. Jam buka hari ini dan status buka atau tutup saat ini dibaca dari data real-time sistem restoran. Jika data real-time sedang tidak tersedia, jam buka belum bisa dipastikan: silakan hubungi WhatsApp 081-38-935-935 atau Instagram @warungpengkolanjati2. Pada hari libur nasional restoran tetap buka. Pendaftaran waiting list hanya dibuka selama jam buka. Pelanggan yang sudah datang sebelum jam tutup tetap dilayani dan boleh makan sampai selesai walau sudah lewat jam tutup.

## Fasilitas
Fasilitas yang tersedia: area parkir, mushola, toilet, dan baby chair (kursi bayi). Fasilitas lain di luar daftar ini belum dikonfirmasi; silakan tanyakan ke staf.

## Area dan kapasitas
Restoran memiliki 27 meja dengan total 120 kursi. Tersedia area indoor dan area saung. Beberapa meja bisa digabung untuk rombongan. Rombongan lebih dari 6 orang sering datang dan biasanya dilayani dengan menggabungkan meja; untuk rombongan besar, sebaiknya kabari restoran lewat WhatsApp 081-38-935-935 sebelum datang. Kapasitas tiap meja dan jumlah maksimal orang untuk meja gabungan: BELUM_DIKONFIRMASI, silakan tanyakan ke staf atau WhatsApp.

## Datang dan mendapat meja
Saat datang, penerima tamu atau pelayan mengecek ketersediaan meja di aplikasi. Jika ada meja kosong yang sesuai jumlah orang, pelanggan langsung diarahkan ke meja tanpa masuk waiting list. Jika restoran penuh, pelanggan masuk waiting list (daftar tunggu).

## Waiting list dan antrean
Jika restoran penuh, daftar waiting list dengan memindai QR di pintu masuk atau lewat penerima tamu, dengan mengisi nama, nomor HP, dan jumlah orang. Pelanggan mendapat nomor antrean, lalu bisa memantau posisi antrean dan estimasi waktu tunggu di HP, serta mendapat tautan WhatsApp. Saat dipanggil, pelanggan perlu datang dalam 5 menit; jika tidak, antrean dilewati. Rombongan boleh masuk sebagian, tidak harus menunggu semua anggota hadir.

## Pesan sambil antre (pre-order)
Selama masih menunggu di waiting list, pelanggan bisa memesan lebih dulu (pre-order) dari halaman status antrean di HP. Isi pre-order bisa diubah atau dihapus selama belum duduk. Pre-order belum dimasak saat masih antre: pesanan baru dikirim ke dapur setelah rombongan duduk dan pelayan mengonfirmasinya, lalu masuk ke tagihan meja. Jika antrean dibatalkan atau dilewati, pre-order ikut dibatalkan.

## Cara memesan
Setelah duduk, pindai (scan) QR yang ada di meja, lalu masukkan PIN 4 angka yang diberikan pelayan saat rombongan didudukkan. PIN cukup dimasukkan sekali di setiap HP dan hanya berlaku untuk kunjungan itu; rombongan berikutnya di meja yang sama mendapat PIN baru. Jika lupa PIN, tanyakan ke pelayan. QR membuka menu digital untuk meja tersebut tanpa perlu login. Pilih menu, varian, dan jumlah, tambahkan catatan bila perlu, lihat rekomendasi menu, lalu kirim pesanan. Pesanan langsung masuk ke dapur beserta nomor meja. QR hanya menerima pesanan saat meja sudah ditempati. Pelanggan yang perlu bantuan bisa meminta waiters mencatat pesanan. Pesanan tambahan boleh dikirim kapan saja selama kunjungan, juga setelah tagihan diminta, selama belum ada bagian tagihan yang dibayar; tagihan akan dihitung ulang. Setelah ada pembayaran, pesanan tambahan tidak bisa lagi ditambahkan ke tagihan itu; silakan tanyakan ke pelayan.

## Menghapus atau membatalkan pesanan
Menu yang sudah dipesan bisa dihapus sendiri dari HP di halaman meja selama menu itu belum mulai dimasak, dengan memilih alasan "Salah pencet" atau "Tidak jadi". Jika menu sudah mulai dimasak, pembatalan tidak bisa dilakukan dari HP; tekan tombol Panggil pelayan dan sampaikan ke pelayan. Menu yang dihapus tidak ikut ditagih.

## Memanggil pelayan
Di halaman meja di HP ada tombol Panggil pelayan. Tombol ini hanya muncul di HP yang membuka meja lewat scan QR dan PIN. Setelah ditekan, pelayan mendapat pemberitahuan dan akan datang ke meja; menekan lagi sebelum pelayan datang tidak mengirim panggilan baru. Pelanggan juga selalu bisa memanggil pelayan atau staf secara langsung.

## Pembayaran
Tagihan bisa diminta dari HP di halaman meja atau lewat kasir, setelah semua pesanan sudah disajikan. Pembayaran dilakukan dengan QRIS dari meja, atau langsung di kasir (tunai atau QRIS). Tagihan bisa dibagi (split bill) secara rata atau per menu yang dimakan tiap orang. Pada versi prototype, pembayaran QRIS hanya berupa simulasi, tanpa uang sungguhan. Setelah membayar, pelanggan bisa mengisi survei kepuasan singkat dan memberi ulasan menu.

## Pajak dan biaya tambahan
Harga di menu belum termasuk pajak. Pajak ditambahkan di atas harga menu saat tagihan dibuat; besarnya tertulis di bawah daftar menu dan di rincian tagihan. Saat tagihan dibagi, pajak ikut dibagi. Tidak ada biaya layanan (service charge).

## Survei dan ulasan menu
Setelah tagihan lunas, pelanggan bisa mengisi survei kepuasan (rating bintang, penilaian beberapa aspek, dan komentar) dan memberi bintang serta ulasan untuk tiap menu yang dipesan. Survei dan ulasan bisa diisi paling lambat 24 jam setelah lunas, sekali per kunjungan. Rating menu dari pelanggan tampil di daftar menu, dan ulasannya bisa dibaca lewat tombol Lihat ulasan.

## Booking
Booking (reservasi) hanya diterima pada hari biasa. Pada akhir pekan (weekend) tidak menerima booking. Tidak ada minimal jumlah orang dan tidak ada uang muka (DP). Toleransi keterlambatan booking 15 menit. Pelanggan yang datang langsung (walk-in) diprioritaskan. Booking dilakukan lewat halaman Booking di aplikasi; jam, kuota harian, dan batas waktu booking mengikuti pengaturan restoran yang tampil di halaman itu. Booking hanya bisa untuk hari kerja (Senin sampai Jumat) yang bukan libur nasional. Pada hari libur nasional restoran tetap buka tetapi tidak menerima booking; silakan datang langsung dan masuk waiting list bila penuh.

## Saat ramai
Akhir pekan (weekend) dan libur nasional bisa sangat ramai dan waktu tunggu bisa lama; libur nasional biasanya lebih ramai dari hari biasa. Pada hari kerja, waktu paling padat adalah sekitar jam makan siang sampai sore. Pada akhir pekan, restoran ramai hampir sepanjang hari. Disarankan memantau halaman status antrean di HP, atau menanyakan ketersediaan meja terkini ke asisten atau staf sebelum datang.

## Menu andalan dan terlaris
Menu andalan restoran adalah Bakakak Ayam Kampung. Menu terlaris menurut pengelola: Bakakak Ayam Kampung, Nila Bakar, Nila Cobek, Cobek Belut, Karedok, Cimplung, dan Ayam Goreng Bawang. Di menu digital, menu yang paling banyak terjual belakangan ini ditandai label Terlaris dengan ikon jempol. Menu yang sering dipesan bersama: Bakakak Ayam Kampung dengan Nasi, sambal, dan Karedok. Menu belut (Goreng Belut dan Cobek Belut) sering cepat habis.

## Porsi untuk rombongan
Menurut pengelola, satu ekor ikan nila cukup untuk 2 sampai 3 orang, dan satu ekor Bakakak Ayam Kampung cukup untuk 3 sampai 4 orang. Untuk menu lain, besar porsi bisa ditanyakan ke pelayan.

## Harga per ukuran
Beberapa menu harganya berbeda per ukuran. Bakakak Ayam Kampung: ukuran Sedang Rp120.000 dan Besar Rp125.000 per ekor. Nila Bakar, Nila Cobek, dan Nila Goreng: ukuran Sedang (±300 gr) Rp50.000 dan Besar (±750 gr) Rp85.000 per ekor. Lemon Tea tersedia es atau panas dengan harga sama, Rp15.000 per gelas. Ukuran yang sedang habis bisa ditanyakan ke asisten atau staf.
