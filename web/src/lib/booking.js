// Pembantu halaman booking (pelanggan dan penerima tamu). Tanggal "YYYY-MM-DD" dan jam "HH:MM" dari backend
// sudah dalam WIB, jadi diformat sebagai tanggal kalender (zona UTC) tanpa digeser lagi.

// Token booking disimpan di HP pelanggan supaya halaman bookingnya bisa dibuka lagi walau tab tertutup.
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

const formatKalender = (opsi) => new Intl.DateTimeFormat("id-ID", { timeZone: "UTC", ...opsi });
const PANJANG = formatKalender({ weekday: "long", day: "numeric", month: "long", year: "numeric" });
const SEDANG = formatKalender({ weekday: "long", day: "numeric", month: "long" });
const PENDEK = formatKalender({ weekday: "short", day: "numeric", month: "short" });
const HARI = formatKalender({ weekday: "short" });
const BULAN = formatKalender({ month: "short" });
const keTanggal = (tanggal) => new Date(`${tanggal}T00:00:00Z`);

/** "2026-11-30" -> "Senin, 30 November 2026" */
export const tanggalPanjang = (tanggal) => PANJANG.format(keTanggal(tanggal));

/** "2026-11-30" -> "Senin, 30 November" */
export const tanggalSedang = (tanggal) => SEDANG.format(keTanggal(tanggal));

/** "2026-11-30" -> "Sen, 30 Nov" */
export const tanggalPendek = (tanggal) => PENDEK.format(keTanggal(tanggal));

/** Potongan untuk tombol tanggal: { hari: "Sen", tanggal: 30, bulan: "Nov" } */
export const bagianTanggal = (tanggal) => {
  const t = keTanggal(tanggal);
  return { hari: HARI.format(t), tanggal: t.getUTCDate(), bulan: BULAN.format(t) };
};

export const akhirPekan = (tanggal) => [0, 6].includes(keTanggal(tanggal).getUTCDay());

/** "12:30" -> "12.30" */
export const formatJam = (jam) => jam.replace(":", ".");

/** Label pendek di tombol tanggal yang tidak bisa dipilih, dari `alasan` backend */
export function labelTidakBisa(alasan = "") {
  if (alasan.includes("libur")) return "Libur";
  if (alasan.includes("penuh")) return "Penuh";
  if (alasan.includes("ditutup")) return "Tutup";
  return "Lewat"; // terlalu dekat (paling lambat N jam) atau jamnya sudah lewat
}

export const LABEL_STATUS_BOOKING = {
  aktif: "Aktif",
  hadir: "Sudah datang",
  batal_otomatis: "Batal otomatis",
  dibatalkan: "Dibatalkan",
};
