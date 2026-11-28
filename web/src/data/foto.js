// Foto asli Warung Pengkolan Jati untuk panel merek (login dan halaman pelanggan).
// Diolah dari web/assets/img: dikonversi ke WebP, pelat nomor mobil di foto bangunan dikaburkan,
// dan garis gelap 7 px di tepi kiri-kanan foto bangunan (bawaan file asli) dipotong.
// `posisi` = titik crop di pita HP, dipilih supaya papan nama / lampion tetap di atas teks merek.
// Resolusi sumbernya kecil (±450 px), jadi tampil selebar panel dan memudar ke cokelat, bukan layar penuh.
// Ganti dengan foto beresolusi lebih tinggi dari pemilik bila ada; ukuran asli dipakai untuk mencegah loncatan tata letak.
import fotoBangunan from "../assets/foto/warung-papan.webp";
import fotoSaung from "../assets/foto/warung-saung.webp";

export const FOTO_BANGUNAN = {
  src: fotoBangunan,
  lebar: 476,
  tinggi: 408,
  alt: "Bangunan Warung Pengkolan Jati 2 dengan papan nama di depan, dikelilingi pepohonan",
  posisi: "center 60%",
};

export const FOTO_SAUNG = {
  src: fotoSaung,
  lebar: 447,
  tinggi: 447,
  alt: "Saung bambu dengan lampion anyaman di area makan Warung Pengkolan Jati",
  posisi: "center 62%",
};
