// Pembantu halaman waiting list pelanggan

export const STATUS_AKTIF = ["menunggu", "dipanggil", "hadir_sebagian"];
export const MAKS_ORANG = 30;

/**
 * Sama dengan aturan backend (api/src/utils/nomor-hp.js): 0812..., +62812..., 62812...
 * (spasi, titik, strip, kurung dibuang) -> 62812... atau null kalau bukan nomor HP.
 * Hanya untuk pesan cepat di browser; pemeriksaan utama tetap di backend.
 */
/**
 * Isian nomor HP hanya angka (plus tanda + di depan untuk +62). Huruf, spasi, strip, dan lainnya langsung dibuang
 * saat diketik atau ditempel, jadi "0812-3456 7890" menjadi "081234567890".
 */
export const saringNomorHp = (masukan) => String(masukan).replace(/(?!^\+)\D/g, "");

export function rapikanNomorHp(masukan) {
  let nomor = String(masukan).replace(/[\s.\-()]/g, "");
  if (nomor.startsWith("+")) nomor = nomor.slice(1);
  if (nomor.startsWith("0")) nomor = `62${nomor.slice(1)}`;
  return /^628\d{7,12}$/.test(nomor) ? nomor : null;
}

// Token antrean disimpan di HP pelanggan supaya halaman status bisa dibuka lagi walau tab tertutup.
// Dibungkus try/catch karena localStorage bisa diblokir (mode privat).
const KUNCI_TOKEN = "sumping_antrean";
// Nama kunci sebelum merek Sumping.ai; token lama dibaca sekali lalu dipindah ke kunci baru
const KUNCI_LAMA = "ngariung_antrean";

export function simpanTokenAntrean(token) {
  try {
    localStorage.setItem(KUNCI_TOKEN, token);
  } catch {
    /* abaikan */
  }
}

export function ambilTokenAntrean() {
  try {
    const token = localStorage.getItem(KUNCI_TOKEN);
    if (token) return token;
    const lama = localStorage.getItem(KUNCI_LAMA);
    if (lama) {
      localStorage.setItem(KUNCI_TOKEN, lama);
      localStorage.removeItem(KUNCI_LAMA);
    }
    return lama;
  } catch {
    return null;
  }
}

export function hapusTokenAntrean() {
  try {
    localStorage.removeItem(KUNCI_TOKEN);
    localStorage.removeItem(KUNCI_LAMA);
  } catch {
    /* abaikan */
  }
}

/** "2026-11-22T05:15:00.000Z" -> "12.15" (WIB) */
export function formatJamWib(iso) {
  return new Date(iso)
    .toLocaleTimeString("id-ID", { timeZone: "Asia/Jakarta", hour: "2-digit", minute: "2-digit" })
    .replace(":", ".");
}

/** 120000 -> "Rp120.000" */
export function formatRupiah(angka) {
  return `Rp${angka.toLocaleString("id-ID")}`;
}
