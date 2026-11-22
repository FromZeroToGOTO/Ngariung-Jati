/**
 * Seed 03: 27 meja Cabang 2 (docs/skema-database.md bagian "Data awal").
 *   M01-M18 indoor, 4 kursi  -> 72 kursi
 *   S01-S03 saung,  4 kursi  -> 12 kursi
 *   S04-S09 saung,  6 kursi  -> 36 kursi
 *   Total 27 meja, 120 kursi (sesuai angka PIC)
 *
 * Setiap meja mendapat qr_token acak (22 karakter). Token dibuat ulang SETIAP kali seed dijalankan,
 * jadi QR yang sudah dicetak tidak berlaku lagi setelah seed ulang. Jangan seed ulang database
 * yang QR mejanya sudah dicetak.
 */
import { randomBytes } from 'node:crypto';

const nomor = (awalan, angka) => `${awalan}${String(angka).padStart(2, '0')}`;
const tokenAcak = () => randomBytes(16).toString('base64url');

const KELOMPOK_MEJA = [
  { awalan: 'M', dari: 1, sampai: 18, area: 'indoor', kapasitas: 4 },
  { awalan: 'S', dari: 1, sampai: 3, area: 'saung', kapasitas: 4 },
  { awalan: 'S', dari: 4, sampai: 9, area: 'saung', kapasitas: 6 },
];

export async function seed(knex) {
  const meja = KELOMPOK_MEJA.flatMap(({ awalan, dari, sampai, area, kapasitas }) =>
    Array.from({ length: sampai - dari + 1 }, (_, i) => ({
      nomor: nomor(awalan, dari + i),
      area,
      kapasitas,
      qr_token: tokenAcak(),
    })),
  );

  await knex('tables').insert(meja);
}
