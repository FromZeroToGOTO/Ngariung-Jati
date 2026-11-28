// Foto saung Warung Pengkolan Jati 2 untuk kepala halaman pelanggan (daftar & status antrean).
// Diolah dari web/assets/img/warungpengkolanjati2.png (1254 px): WebP 1100 px untuk laptop, 768 px untuk HP.
// (Foto login ada di assets/foto/login-warung*.webp dan dipakai langsung oleh HalamanLogin.)
import saung from "../assets/foto/saung.webp";
import saungKecil from "../assets/foto/saung-768.webp";

export const FOTO_SAUNG = {
  src: saung,
  srcSet: `${saungKecil} 768w, ${saung} 1100w`,
  lebar: 1100,
  tinggi: 1100,
  alt: "Saung bambu dengan lampion anyaman di area makan Warung Pengkolan Jati 2",
  posisi: "38% 50%",
};
