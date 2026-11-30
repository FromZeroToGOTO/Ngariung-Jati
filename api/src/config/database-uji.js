/**
 * Database untuk tes api (NODE_ENV=test). Temuan S4, 30 Nov 2026.
 *
 * Tes mengganti isi `settings` (jam buka 00:00-23:59), menonaktifkan semua meja asli, dan menghapus data uji
 * (termasuk baris impor analitik pada beberapa tanggal). Dulu tes memakai database dev yang sama dengan
 * `npm run dev`, jadi data laptop bisa berubah atau hilang setiap kali tes dijalankan sebelum push.
 *
 * Urutan pilihan:
 *   1. TEST_DATABASE_URL, bila diisi;
 *   2. di CI (CI=true, diisi GitHub Actions): DATABASE_URL milik workflow, yaitu database baru khusus tes;
 *   3. selain itu `sumping_test` di Postgres Docker laptop (dibuat otomatis oleh `npm test`, lihat
 *      scripts/siapkan-db-uji.mjs).
 * Di luar CI, nama database tes WAJIB berakhiran `_test`, supaya database dev tidak tersentuh walau salah setel.
 *
 * Modul ini sengaja tanpa efek samping (tidak membaca .env, tidak memvalidasi env lain), karena dipakai juga
 * oleh script pretest yang berjalan sebelum env tes disiapkan.
 */

export const URL_DB_UJI_BAWAAN = 'postgres://sumping:sumping@localhost:5434/sumping_test';

/** Nama database dari URL Postgres ("" bila URL tidak bisa dibaca) */
export const namaDatabase = (url) => {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  } catch {
    return '';
  }
};

/** URL database tes sesuai urutan di atas. Melempar Error bila di luar CI namanya tidak berakhiran _test */
export const urlDatabaseUji = (sumber = process.env) => {
  const diCi = Boolean(sumber.CI);
  const url = sumber.TEST_DATABASE_URL || (diCi ? sumber.DATABASE_URL : '') || URL_DB_UJI_BAWAAN;
  const nama = namaDatabase(url);
  if (!diCi && !nama.endsWith('_test')) {
    throw new Error(
      `Tes api hanya boleh memakai database berakhiran _test, bukan "${nama}", supaya database dev tidak rusak. ` +
        'Kosongkan TEST_DATABASE_URL (memakai sumping_test) atau isi dengan database *_test.',
    );
  }
  return url;
};
