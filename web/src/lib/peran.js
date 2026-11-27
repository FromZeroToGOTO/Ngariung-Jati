// Peta peran (user.peran dari backend) → halaman tujuan setelah login
export const HALAMAN_PER_PERAN = {
  penerima_tamu: "/penerima-tamu", // Dashboard antrean & meja
  waiters: "/waiters", // Pencatatan pesanan
  dapur: "/dapur", // Kitchen Display
  kasir: "/kasir", // Tagihan
  manager: "/manager", // Dashboard manager
};

export const NAMA_PERAN = {
  penerima_tamu: "Penerima Tamu",
  waiters: "Waiters",
  dapur: "Dapur",
  kasir: "Kasir",
  manager: "Manager",
};

export function halamanAwal(peran) {
  return HALAMAN_PER_PERAN[peran] ?? "/login";
}
