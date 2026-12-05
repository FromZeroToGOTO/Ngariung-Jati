import { readFileSync } from 'node:fs';

const kalender = JSON.parse(
  readFileSync(new URL('../../../shared/data/libur-nasional.json', import.meta.url), 'utf8'),
);
const LIBUR_NASIONAL = Object.freeze(
  Object.fromEntries(kalender.dates.map(({ date, name }) => [date, name])),
);

/** "2026-12-25" -> "Kelahiran Yesus Kristus", atau null kalau bukan libur nasional */
export const namaLiburNasional = (tanggal) =>
  Object.hasOwn(LIBUR_NASIONAL, tanggal) ? LIBUR_NASIONAL[tanggal] : null;

/** Tahun terakhir yang sudah ada di daftar (untuk tes: daftar perlu diperbarui sebelum tahunnya habis) */
export const TAHUN_TERAKHIR_LIBUR = Math.max(...Object.keys(LIBUR_NASIONAL).map((t) => Number(t.slice(0, 4))));
