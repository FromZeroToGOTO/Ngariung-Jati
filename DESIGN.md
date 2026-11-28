# DESIGN.md: arah tampilan Sumping.ai

Pegangan untuk semua tampilan di `web/`. Kalau mau menambah halaman atau mengubah gaya, baca ini dulu. Kalau ada keputusan baru, tulis di sini beserta alasannya (satu baris cukup).

Token warna, sudut, dan bayangan ada di `web/src/index.css`. Nama di file ini sama dengan nama variabel CSS-nya.

## Identitas

- **Nama aplikasi:** Sumping.ai. Ditulis dengan S besar di semua halaman.
- **Restoran:** Warung Pengkolan Jati, Cabang 2. Nama warung tetap ditulis lengkap di kepala halaman dan di pesan WhatsApp, karena pelanggan mengenal warungnya, bukan aplikasinya.
- **Karakter:** "karcis dan papan antrean" warung Sunda. Tampilan terasa seperti alat kerja warung yang rapi dan jelas, bukan seperti template aplikasi pesan makanan.
- **Logo:** belum ada logo resmi. Di halaman, nama "Sumping.ai" dalam Brygada 1918 tebal dipakai sebagai pengganti logo. Ikon tab browser (`web/public/favicon.svg`) adalah **pengganti sementara**: huruf S putih di kotak terakota. Ganti begitu tim punya logo.
- **Riwayat arah (28 November 2026):**
  - Pemilik produk mengganti warna cokelat menjadi hijau daun, dan huruf nama aplikasi menjadi Arial.
  - Tampilan dirombak dari gaya "aplikasi pesan makanan" (kepala melengkung, kartu melayang, tombol pil) ke gaya karcis dan papan antrean, karena gaya lama terlalu mirip template umum.
  - Pemilik produk mengganti hijau menjadi **cokelat muda** supaya senada dengan Warung Pengkolan Jati. Bentuk karcis dan papan antrean tetap.
  - Pemilik produk memberi gambar referensi: warna diganti ke **krem hangat + terakota**, dan semua teks (termasuk nama aplikasi dan nomor antrean) memakai **Plus Jakarta Sans**. Yang diambil dari referensi hanya warnanya; label huruf kapital, tombol bergradasi, dan bayangan di referensi tidak dipakai (aturan antislop).
  - Pemilik produk meminta semua teks memakai huruf seperti di **menu Warung Pengkolan Jati**. Nama font menu tidak diketahui; dari perbandingan, yang paling mirip adalah Gloock dan Brygada 1918. Dipilih **Brygada 1918** karena punya ketebalan 400 sampai 700 dan tetap terbaca di ukuran kecil (Gloock hanya satu ketebalan dan khusus judul).

## Pengguna dan layar

| Pengguna | Perangkat | Keadaan saat memakai |
|---|---|---|
| Penerima tamu | HP | Berdiri di pintu masuk, sambil melayani tamu. Melihat layar sekilas, menekan tombol dengan satu tangan. |
| Pelanggan | HP sendiri (scan QR di pintu) | Menunggu di luar atau di area tunggu. Membuka halaman status berkali-kali. |
| Waiters, dapur, kasir, manager | Menyusul | Halamannya belum dibuat. Tentukan perangkatnya di sini saat halamannya mulai dikerjakan. |

Akibatnya:
- Tampilan dirancang untuk HP dulu. Isi staf maksimal 720 px, isi pelanggan dan login maksimal 480 / 400 px, di tengah layar.
- Setiap tombol dan tautan minimal 44 × 44 px (tombol biasa 48 px).
- Satu hal paling penting per layar (lihat "Titik fokus per layar").

## Palet

| Peran | Token | Alasan |
|---|---|---|
| Kepala halaman | `--kepala` `#f6e6d4` (peach muda) | Krem hangat dari referensi. Rata, tanpa gradasi. Tulisan di atasnya cokelat tua (13,3 : 1), nama warung `--kepala-label` terakota (5,3 : 1), keterangan `--kepala-redup` (5,4 : 1). |
| Warna utama | `--utama` `#9c4621` (terakota) | Cokelat kemerahan dari tombol di referensi, seperti tanah liat cobek dan genteng. Untuk tombol utama, tautan, dan nomor antrean (teks putih di atasnya 6,1 : 1). |
| Teks utama | `--teks-tua` `#2b1d16` | Cokelat hampir hitam, lebih hangat daripada hitam murni. |
| Latar halaman | `--latar` `#faf5ee` | Krem hangat, sedikit lebih gelap dari putih supaya karcis dan panel putih terlihat. |
| Panel dan karcis | `--latar-kartu` `#ffffff` | Putih supaya isi paling mudah dibaca. |
| Kolom isian | `--latar-isian` `#fffaf4` | Krem sangat muda seperti di referensi, dengan garis `--garis-tegas` supaya batasnya tetap terlihat. |
| Garis | `--garis` `#f0e2d2` (pemisah, tepi panel), `--garis-tegas` `#a3897a` (batas kolom isian, 3,2 : 1) | Garis kolom isian di referensi terlalu pucat (di bawah 3 : 1), jadi dibuat lebih tegas. |
| Chip dan tombol lembut | `--utama-muda` `#fbe9dc` (peach), teks chip `--teks-chip` `#5c3420`; disorot `--utama-sorot`, ditekan `--utama-tekan` | Peach dari chip peran di referensi. Saat tombol disorot/ditekan, tulisan berubah ke `--utama-gelap` supaya kontras tetap di atas 4,5 : 1. |
| Teks keterangan | `--teks-redup` `#6b5a4e` | Kontras minimal 5,5 : 1 di semua latar terang di atas. |
| Status | `--siap-*` (biru), `--kuning-*`, `--merah*` | Punya arti: biru = siap/meja kosong/dipanggil/tersambung, kuning = perlu perhatian/booking, merah = galat atau waktu habis. "Siap" sengaja biru supaya tidak tertukar dengan warna utama. Angka di ringkasan hanya berwarna kalau angkanya berarti. |

Aturan kontras: teks biasa minimal 4,5 : 1, teks besar (18 px ke atas) minimal 3 : 1, batas kolom isian minimal 3 : 1. Cek setiap pasangan warna baru sebelum dipakai.

## Tipografi

| Huruf | Dipakai untuk | Alasan |
|---|---|---|
| Brygada 1918 (400 sampai 700), cadangan Georgia | Semua teks. Nama "Sumping.ai" (`.merek`), nomor antrean (`.nomor-antrean`), dan judul memakai ketebalan 700 | Pilihan pemilik produk: serif tebal yang mirip huruf di menu Warung Pengkolan Jati, jadi aplikasi terasa satu keluarga dengan menu cetaknya. Angkanya tegak (tidak bergaya lama), jelas untuk nomor antrean. |

Ukuran teks isian minimal 16 px supaya HP tidak memperbesar layar saat isian diketuk. Teks keterangan minimal 13 px.

## Motif identitas: karcis antrean

Nomor antrean selalu tampil di **karcis** (kelas `.karcis`): kertas putih dengan nomor besar, garis sobekan putus-putus (`.karcis__sobek`), dan dua lekukan setengah lingkaran di sisi kiri dan kanan garis itu. Bagian atas karcis berisi nomor; bagian bawah berisi keadaan atau aksi.

- Dipakai **hanya** untuk nomor antrean: karcis "Sedang dipanggil" di layar staf dan karcis status di layar pelanggan. Jangan dipakai untuk panel lain supaya tetap berarti.
- Karcis sengaja tanpa garis tepi, karena lekukannya dibuat dari lingkaran berwarna latar halaman.
- Karcis yang dilewati atau dibatalkan: nomornya dicoret dan diredupkan.

## Bentuk dan komposisi

- **Kepala halaman:** rata, warna `--kepala`, tanpa lengkungan dan tanpa gradasi. Isi mulai di bawahnya (tidak menumpuk).
- **Panel** (`.kartu`): putih, garis tepi 1 px `--garis`, sudut 8 px. Tanpa bayangan.
- **Daftar bergaris:** baris dipisah garis tipis, bukan tumpukan kartu. Kelas `.daftar-garis` (panel + baris) untuk antrean "Berikutnya" dan "Menunggu sisa grup"; pola yang sama dipakai di dalam karcis (rincian antrean) dan panel menu favorit.
- **Bayangan:** hanya jendela pilih meja (`--bayangan-jendela`), karena memang berada di atas halaman.
- **Gradasi:** hanya di petak meja pada halaman Meja, atas permintaan pemilik produk (28 Nov 2026), dan punya arti status:
  **kosong = gradasi hijau** (`--meja-kosong-*`), **terisi = gradasi merah** (`--meja-terisi-*`), perlu dibersihkan tetap
  kuning bergaris putus-putus. Gradasinya terang dengan tulisan hijau tua / merah tua; kontras dicek di kedua ujung
  gradasi (minimal 5,1 : 1). Merah meja terisi sengaja lebih gelap dari `--merah` (galat) supaya tidak tertukar.
  Di tempat lain tidak ada gradasi.
- **Sudut**, tiga tingkat:
  - 8 px (`--sudut-panel`): panel dan karcis.
  - 6 px (`--sudut-kontrol`): tombol, kolom isian, stepper, kotak meja.
  - 4 px (`--sudut-tag`): tag status.
  - Tidak ada bentuk pil.
- **Tombol:** tiga jenis: `tombol--utama` (satu aksi utama per bagian), `tombol--garis` (aksi kedua), `tombol--lembut` (aksi ringan atau membatalkan). Setiap tombol punya tampilan saat disorot, ditekan, dan nonaktif.
- **Kolom isian:** putih dengan garis `--garis-tegas`. Saat diketuk, garis jadi warna utama dan lebih tebal.
- **Tag** (`.chip`): kotak kecil bersudut 4 px, hanya untuk status nyata (booking, gabung meja).
- **Titik "langsung":** menandai sambungan real-time yang nyata (biru = tersambung, abu = belum). Tanpa efek berpendar dan tanpa kedip.
- **Tidak dipakai:** garis warna di tepi kiri, ikon hiasan, emoji, huruf kapital berjarak lebar, garis pegangan palsu di jendela.
- **Tema:** terang saja. Alasannya: dipakai di warung yang terang dan di luar ruangan pada siang hari, dan layar dibaca sekilas. Mode gelap belum diperlukan.

## Titik fokus per layar

| Layar | Fokus | Pendukung |
|---|---|---|
| Login | Panel "Masuk" | Nama aplikasi di kepala |
| Dashboard antrean | Karcis "Sedang dipanggil" (nomor besar, sisa waktu hadir, tombol Hadir) | Ringkasan dalam satu panel, daftar "Berikutnya" |
| Daftar antrean (pelanggan) | Form dan tombol "Ambil nomor antrean" | Catatan pemakaian nomor HP |
| Status antrean (pelanggan) | Nomor di karcis | Rincian (posisi, grup di depan, perkiraan), menu favorit |

Ringkasan dashboard sengaja **bukan** deretan kotak statistik yang sama besar. Angkanya hanya membantu memutuskan; keputusan utamanya ada di karcis "Sedang dipanggil".

## Dial

```
Staf:      ENERGY 1 / RHYTHM 1 / MOTION 1
Pelanggan: ENERGY 2 / RHYTHM 2 / MOTION 1
```

- **ENERGY 1 (staf):** layar kerja, harus tenang dan cepat dibaca. Hampir tanpa hiasan; karcis satu-satunya bentuk khusus.
- **ENERGY 2 (pelanggan):** nomor karcis lebih besar (64 px), karena pelanggan menunggu dan perlu menunjukkan nomornya.
- **RHYTHM 1 (staf):** daftar antrean sengaja seragam supaya mudah dipindai dari atas ke bawah.
- **RHYTHM 2 (pelanggan):** karcis, lalu daftar menu bergaris; dua bentuk yang berbeda.
- **MOTION 1:** hanya perubahan warna saat disorot dan ditekan. Semuanya mati saat HP diatur "Kurangi gerakan".

## Keadaan yang wajib ada

Setiap bagian yang mengambil data dari server punya tiga keadaan:
- **memuat:** "Memuat ...", menyebut apa yang dimuat;
- **kosong:** kalimat yang menjelaskan kenapa kosong dan apa yang bisa dilakukan;
- **galat:** pesan dari backend dalam kotak merah muda.

## Teks

- Bahasa Indonesia sehari-hari, menyapa dengan "kamu" untuk pelanggan.
- Label dan judul ditulis dengan huruf biasa, bukan kapital semua.
- Tidak memakai tanda pisah panjang; pakai koma, titik, titik dua, atau tanda kurung.

## Masih terbuka

- Logo resmi Sumping.ai (ikon tab masih pengganti sementara).
