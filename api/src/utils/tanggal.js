/**
 * Tanggal kiriman `YYYY-MM-DD` (kontrak API "Aturan isi data": dibaca sebagai WIB).
 *
 * Pola saja tidak cukup: "2026-02-30" lolos pola (dan juga lolos Joi isoDate), lalu ditolak PostgreSQL
 * sehingga jawabannya 500. Skema ini memeriksa tanggalnya benar-benar ada di kalender -> 400 yang jelas.
 */
import Joi from 'joi';

const POLA = /^\d{4}-\d{2}-\d{2}$/;

const tanggalAda = (teks) => {
  const waktu = new Date(`${teks}T00:00:00Z`);
  return !Number.isNaN(waktu.getTime()) && waktu.toISOString().slice(0, 10) === teks;
};

export const skemaTanggal = Joi.string()
  .custom((nilai, helpers) => (POLA.test(nilai) && tanggalAda(nilai) ? nilai : helpers.error('any.invalid')))
  .messages({ 'any.invalid': '{#label} harus tanggal yang ada, format YYYY-MM-DD, contoh 2026-11-22' });

/** Tanggal hari ini menurut WIB, format YYYY-MM-DD */
export const hariIniWib = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(),
  );
