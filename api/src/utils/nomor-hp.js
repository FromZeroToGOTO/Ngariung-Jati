/**
 * Nomor HP pelanggan (kontrak API "Aturan isi data"):
 * boleh dikirim 0812..., +62812..., 62812... (spasi, titik, strip, kurung dibuang),
 * disimpan dan dikirim balik sebagai 62812...
 *
 * Harus nomor HP (diawali 8 setelah kode negara) karena dipakai untuk link WhatsApp,
 * dan totalnya 10–15 angka sesuai CHECK di database.
 */
import Joi from 'joi';

const POLA_HP = /^628\d{7,12}$/;

/** Mengembalikan nomor format 62... atau null kalau tidak valid */
export const rapikanNomorHp = (masukan) => {
  if (typeof masukan !== 'string' && typeof masukan !== 'number') return null;
  let nomor = String(masukan).replace(/[\s.\-()]/g, '');
  if (nomor.startsWith('+')) nomor = nomor.slice(1);
  if (nomor.startsWith('0')) nomor = `62${nomor.slice(1)}`;
  return POLA_HP.test(nomor) ? nomor : null;
};

/**
 * Skema Joi field no_hp (waiting list, booking): hasilnya selalu 62..., kalau bukan nomor HP -> pesan jelas.
 * Tambahkan .required() atau .when(...) di tempat pemakaian.
 */
export const skemaNomorHp = Joi.alternatives()
  .try(Joi.string().trim().max(30), Joi.number().integer())
  .custom((nilai, helpers) => rapikanNomorHp(nilai) ?? helpers.error('any.invalid'))
  .messages({ 'any.invalid': 'no_hp tidak valid, contoh 081234567890', 'alternatives.types': 'no_hp harus berupa teks' });

/** 6281234567890 -> 62812****7890 (untuk halaman pelanggan) */
export const samarkanNomorHp = (nomor) =>
  nomor.length > 9 ? `${nomor.slice(0, 5)}****${nomor.slice(-4)}` : '****';
