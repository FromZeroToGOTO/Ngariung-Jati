// Peta peran (user.peran dari backend) → halaman tujuan setelah login
export const HALAMAN_PER_PERAN = {
  penerima_tamu: "/penerima-tamu", // Dashboard antrean & meja
  waiters: "/waiters", // Pencatatan pesanan
  dapur: "/dapur", // Kitchen Display
  kasir: "/kasir", // Tagihan
  manager: "/manager", // Dashboard manager
};

export const NAMA_PERAN = {
  penerima_tamu: "Penerima tamu",
  waiters: "Waiters",
  dapur: "Dapur & checker",
  kasir: "Kasir",
  manager: "Manager",
};

export const DESKRIPSI_PERAN = {
  penerima_tamu: "Antrean & meja",
  waiters: "Catat pesanan",
  dapur: "Kitchen Display",
  kasir: "Tagihan & laporan",
  manager: "Dashboard, survei, prediksi kepadatan",
};

export function halamanAwal(peran) {
  return HALAMAN_PER_PERAN[peran] ?? "/login";
}
