/**
 * Nomor HP pelanggan (kontrak API "Aturan isi data"):
 * boleh dikirim 0812..., +62812..., 62812... (spasi, titik, strip, kurung dibuang),
 * disimpan dan dikirim balik sebagai 62812...
 *
 * Harus nomor HP (diawali 8 setelah kode negara) karena dipakai untuk link WhatsApp,
 * dan totalnya 10–15 angka sesuai CHECK di database.
 */
const POLA_HP = /^628\d{7,12}$/;

/** Mengembalikan nomor format 62... atau null kalau tidak valid */
export const rapikanNomorHp = (masukan) => {
  if (typeof masukan !== 'string' && typeof masukan !== 'number') return null;
  let nomor = String(masukan).replace(/[\s.\-()]/g, '');
  if (nomor.startsWith('+')) nomor = nomor.slice(1);
  if (nomor.startsWith('0')) nomor = `62${nomor.slice(1)}`;
  return POLA_HP.test(nomor) ? nomor : null;
};

/** 6281234567890 -> 62812****7890 (untuk halaman pelanggan) */
export const samarkanNomorHp = (nomor) =>
  nomor.length > 9 ? `${nomor.slice(0, 5)}****${nomor.slice(-4)}` : '****';
