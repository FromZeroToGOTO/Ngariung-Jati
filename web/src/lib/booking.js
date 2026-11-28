// Pembantu fitur booking (halaman pelanggan dan penerima tamu)

export const LABEL_STATUS_BOOKING = {
  aktif: "Aktif",
  hadir: "Sudah datang",
  batal_otomatis: "Batal otomatis (terlambat)",
  dibatalkan: "Dibatalkan",
};

/** Tanggal WIB "YYYY-MM-DD", hari ini atau `tambahHari` hari lagi */
export function tanggalWib(tambahHari = 0) {
  const waktu = new Date(Date.now() + tambahHari * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(waktu);
}

/** "2026-11-30" -> "Senin, 30 November 2026" */
export function formatTanggalPanjang(tanggal) {
  return new Date(`${tanggal}T12:00:00+07:00`).toLocaleDateString("id-ID", {
    timeZone: "Asia/Jakarta",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/** ISO waktu -> tanggal WIB "YYYY-MM-DD" */
export function tanggalDariWaktu(iso) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta" }).format(new Date(iso));
}

// Token booking terakhir disimpan di HP pelanggan supaya halaman booking bisa dibuka lagi.
// Dibungkus try/catch karena localStorage bisa diblokir (mode privat).
const KUNCI_TOKEN = "sumping_booking";

export function simpanTokenBooking(token) {
  try {
    localStorage.setItem(KUNCI_TOKEN, token);
  } catch {
    /* abaikan */
  }
}

export function ambilTokenBooking() {
  try {
    return localStorage.getItem(KUNCI_TOKEN);
  } catch {
    return null;
  }
}

export function hapusTokenBooking() {
  try {
    localStorage.removeItem(KUNCI_TOKEN);
  } catch {
    /* abaikan */
  }
}
