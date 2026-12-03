// Pembantu tagihan SIMULASI (kontrak API kelompok H), dipakai HP pelanggan dan kasir

export const LABEL_CARA_BAGI = { tidak_dibagi: "Bayar sekaligus", bagi_rata: "Bagi rata", per_item: "Per menu" };
export const LABEL_METODE = { qris_simulasi: "QRIS", tunai_kasir: "Tunai" };

/** "Nila Bakar (Besar)", tetapi cukup "Nasi Liwet" untuk ukuran Reguler */
export const namaItem = (i) => (i.nama_varian === "Reguler" ? i.nama_menu : `${i.nama_menu} (${i.nama_varian})`);

/** "Seluruh tagihan" (tidak dibagi), nama pembayar, atau "Orang 2" */
export const namaBagian = (tagihan, b) => (tagihan.bagian.length > 1 ? b.nama_pembayar || `Orang ${b.bagian_ke}` : "Seluruh tagihan");

/** Menu yang ditagih dari daftar pesanan (GET /public/sessions/:token atau GET /orders): yang tidak dibatalkan */
export const itemTertagih = (pesanan) =>
  pesanan
    .filter((p) => p.status !== "dibatalkan")
    .flatMap((p) => p.items.filter((i) => !i.dibatalkan))
    .map((i) => ({ id: i.id, nama: namaItem(i), harga_satuan: i.harga_satuan, jumlah: i.jumlah }));

/**
 * Meja yang sudah lunas sekian menit tetapi kunjungannya belum diselesaikan diberi tanda di Kasir dan Meja,
 * supaya staf ingat menekan Selesaikan (lunas tidak otomatis mengosongkan meja).
 */
export const BATAS_LUNAS_LAMA_MENIT = 30;

/** Menit sejak tagihan lunas (waktu_lunas dari GET /sessions/active), atau null kalau belum lunas */
export const menitSejakLunas = (waktuLunas, sekarang) =>
  waktuLunas ? Math.max(0, Math.floor((sekarang - new Date(waktuLunas).getTime()) / 60_000)) : null;

/** Siapa yang menghapus menu (dibatalkan_peran, migration 012), dalam kalimat untuk tamu dan staf */
const LABEL_PENGHAPUS = {
  pelanggan: "tamu",
  penerima_tamu: "penerima tamu",
  waiters: "waiters",
  dapur: "dapur",
  kasir: "kasir",
  manager: "manager",
};

/** "dihapus kasir", "dibatalkan otomatis" (sistem), atau "dihapus" untuk data lama tanpa peran */
export const teksPenghapus = (peran) =>
  peran === "sistem" ? "dibatalkan otomatis" : LABEL_PENGHAPUS[peran] ? `dihapus ${LABEL_PENGHAPUS[peran]}` : "dihapus";

/** Keterangan menu atau pesanan yang dibatalkan, mis. "Dihapus dapur · Habis" (daftar pesanan tamu dan waiters) */
export const keteranganBatal = (peran, alasan) => {
  const teks = teksPenghapus(peran);
  return `${teks[0].toUpperCase()}${teks.slice(1)}${alasan ? ` · ${alasan}` : ""}`;
};
