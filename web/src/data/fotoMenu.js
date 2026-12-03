// Foto menu yang disimpan di aplikasi (web/src/assets/menu/<nama-menu>.webp, 400x400, WebP).
// Nama file = nama menu huruf kecil, spasi jadi "-", contoh "Teh Manis Panas" -> teh-manis-panas.webp.
// Menambah foto cukup menaruh filenya di folder itu: tidak perlu mengubah database atau kode lain.
// Kalau manager mengisi link foto di Kelola menu (foto_url), link itu yang dipakai.
const BERKAS = import.meta.glob("../assets/menu/*.webp", { eager: true, import: "default", query: "?url" });

const FOTO = Object.fromEntries(
  Object.entries(BERKAS).map(([jalur, url]) => [jalur.split("/").pop().replace(/\.webp$/, ""), url]),
);

/** "Teh Manis Panas" -> "teh-manis-panas" (huruf beraksen dan tanda baca dibuang) */
export const namaBerkasMenu = (nama) =>
  nama
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Alamat foto menu, atau null kalau belum ada */
export const fotoMenu = (menu) => menu.foto_url || FOTO[namaBerkasMenu(menu.nama)] || null;
