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

/**
 * Menu navigasi di bawah bar staf (hanya tampil kalau lebih dari satu halaman).
 * Manager boleh memakai semua halaman staf (aturan kontrak API), jadi menunya paling lengkap.
 */
const ANTREAN = { ke: "/penerima-tamu", label: "Antrean", ikon: "daftar" };
const MEJA = { ke: "/penerima-tamu/meja", label: "Meja", ikon: "meja" };
const MENU_HABIS = { ke: "/menu-habis", label: "Menu habis", ikon: "garpu" };
const DAPUR = { ke: "/dapur", label: "Kitchen Display", ikon: "lonceng" };
const WAITERS = { ke: "/waiters", label: "Pesanan", ikon: "daftar" };

export const NAVIGASI_PER_PERAN = {
  penerima_tamu: [ANTREAN, MEJA],
  waiters: [WAITERS, MENU_HABIS],
  dapur: [DAPUR, MENU_HABIS],
  manager: [
    { ke: "/manager", label: "Dashboard", ikon: "info" },
    ANTREAN,
    MEJA,
    { ...DAPUR, label: "Dapur" },
    { ...WAITERS, label: "Waiters" },
    { ke: "/kasir", label: "Kasir", ikon: "tiket" },
    MENU_HABIS,
    { ke: "/manager/survei", label: "Survei", ikon: "bintang" },
    { ke: "/manager/qr-meja", label: "QR meja", ikon: "qr" },
  ],
};

export function halamanAwal(peran) {
  return HALAMAN_PER_PERAN[peran] ?? "/login";
}
