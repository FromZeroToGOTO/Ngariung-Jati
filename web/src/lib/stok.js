// Pembantu stok porsi (migration 013), dipakai halaman Stok dan peringatan stok

export const LABEL_KATEGORI = {
  makanan: "Makanan",
  sambel: "Sambel",
  cemilan: "Cemilan",
  aneka_gorengan: "Aneka Gorengan",
  minuman: "Minuman",
};

/** Label tingkat dari backend (GET /stock `tingkat`) */
export const LABEL_TINGKAT = {
  aman: "Aman",
  menipis: "Menipis",
  rendah: "Rendah",
  kritis: "Kritis",
  habis: "Habis",
};

/** "Nila Bakar (Sedang)", cukup "Karedok" untuk ukuran Reguler */
export const namaUkuran = (i) => (i.nama_varian === "Reguler" ? i.nama_menu : `${i.nama_menu} (${i.nama_varian})`);
