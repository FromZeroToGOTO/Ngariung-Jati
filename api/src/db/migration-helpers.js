/**
 * Pembantu untuk file migration. Sengaja diletakkan DI LUAR folder migrations,
 * karena knex menganggap setiap file .js di folder itu sebagai migration.
 */

/**
 * Pasang trigger agar kolom `updated_at` otomatis diisi waktu sekarang setiap baris di-UPDATE.
 * Membutuhkan fungsi `set_updated_at()` yang dibuat di migration 001.
 */
export const pasangTriggerUpdatedAt = (knex, tabel) =>
  knex.raw(`
    CREATE TRIGGER ${tabel}_set_updated_at
    BEFORE UPDATE ON ${tabel}
    FOR EACH ROW EXECUTE FUNCTION set_updated_at()
  `);

/** Susun daftar pilihan untuk CHECK, contoh: ['a','b'] -> "'a', 'b'" */
export const daftarPilihan = (nilai) => nilai.map((v) => `'${v}'`).join(', ');
