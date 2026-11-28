// Tanggal kalender WIB (Asia/Jakarta), sama dengan aturan backend (api/src/utils/tanggal.js)

const HARI_MS = 24 * 60 * 60 * 1000;

/** Tanggal hari ini di WIB, "2026-11-22" */
export const hariIniWib = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** "2026-11-22" mundur n hari -> "2026-11-16" */
export const mundurHari = (tanggal, hari) => new Date(Date.parse(`${tanggal}T00:00:00Z`) - hari * HARI_MS).toISOString().slice(0, 10);

/** "2026-11-22" -> "22 Nov 2026" */
export const formatTanggal = (tanggal, { tahun = true } = {}) =>
  new Date(`${tanggal}T00:00:00Z`).toLocaleDateString("id-ID", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    ...(tahun && { year: "numeric" }),
  });

/** Waktu ISO -> "22 Nov 12.15" (WIB) */
export const formatWaktuWib = (iso) =>
  new Date(iso)
    .toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
    .replace(",", "");
