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
  waiters: "Pesanan, antrean & meja",
  dapur: "Kitchen Display",
  kasir: "Tagihan & laporan",
  manager: "Dashboard, survei, prediksi kepadatan",
};

/**
 * Menu samping staf (KerangkaStaf). Setiap halaman punya ikon berbeda, karena saat menu dikecilkan hanya ikonnya
 * yang terlihat. Manager boleh memakai semua halaman staf (aturan kontrak API), jadi menunya paling lengkap.
 */
const ANTREAN = { ke: "/penerima-tamu", label: "Antrean", ikon: "tiket" };
const MEJA = { ke: "/penerima-tamu/meja", label: "Meja", ikon: "meja" };
const BOOKING = { ke: "/penerima-tamu/booking", label: "Booking", ikon: "kalender" };
const MENU_HABIS = { ke: "/menu-habis", label: "Menu habis", ikon: "garpu" };
const DAPUR = { ke: "/dapur", label: "Kitchen Display", ikon: "lonceng" };
const WAITERS = { ke: "/waiters", label: "Pesanan", ikon: "daftar" };
const KASIR = { ke: "/kasir", label: "Kasir", ikon: "struk" };
const STOK = { ke: "/stok", label: "Stok", ikon: "kotak" };

export const NAVIGASI_PER_PERAN = {
  penerima_tamu: [ANTREAN, MEJA, BOOKING, STOK],
  // Waiters juga membuka halaman penerima tamu (30 Nov): di lapangan merekalah yang mendudukkan tamu dan
  // mengosongkan meja
  waiters: [WAITERS, ANTREAN, MEJA, BOOKING, MENU_HABIS, STOK],
  dapur: [DAPUR, MENU_HABIS, STOK],
  kasir: [KASIR, STOK],
  manager: [
    { ke: "/manager", label: "Dashboard", ikon: "dasbor" },
    ANTREAN,
    MEJA,
    BOOKING,
    { ...DAPUR, label: "Dapur" },
    { ...WAITERS, label: "Waiters" },
    KASIR,
    MENU_HABIS,
    STOK,
    { ke: "/manager/menu", label: "Kelola menu", ikon: "pensil" },
    { ke: "/manager/survei", label: "Survei", ikon: "bintang" },
    { ke: "/manager/analitik", label: "Analitik", ikon: "grafik" },
    { ke: "/manager/qr-meja", label: "QR meja", ikon: "qr" },
    { ke: "/manager/pengaturan", label: "Pengaturan", ikon: "gerigi" },
  ],
};

export function halamanAwal(peran) {
  return HALAMAN_PER_PERAN[peran] ?? "/login";
}
