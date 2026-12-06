/**
 * Migration 014: batas porsi per menu dalam satu pesanan dinaikkan dari 50 ke 999 (revisi tim 7 Des 2026).
 * Acuan: docs/skema-database.md bagian `order_items`, docs/kontrak-api.md kelompok F ("Isi pesanan").
 *
 * Rombongan besar boleh memesan sebanyak yang dibutuhkan dalam satu pesanan. Batas tetap ada (999 porsi per menu,
 * 200 baris per pesanan di validasi route) supaya satu kiriman tidak bisa dipakai membebani server, tetapi jauh di
 * atas kebutuhan rombongan sungguhan.
 */
export async function up(knex) {
  await knex.raw(`
    ALTER TABLE order_items
      DROP CONSTRAINT order_items_jumlah_check,
      ADD CONSTRAINT order_items_jumlah_check CHECK (jumlah BETWEEN 1 AND 999)
  `);
}

export async function down(knex) {
  // Kembali ke 1-50. Baris yang lebih dari 50 porsi dibuat gagal oleh constraint, jadi diperiksa dulu.
  const { rows } = await knex.raw('SELECT count(*)::int AS banyak FROM order_items WHERE jumlah > 50');
  if (rows[0].banyak > 0) {
    throw new Error(`Tidak bisa rollback: ${rows[0].banyak} menu dipesan lebih dari 50 porsi`);
  }
  await knex.raw(`
    ALTER TABLE order_items
      DROP CONSTRAINT order_items_jumlah_check,
      ADD CONSTRAINT order_items_jumlah_check CHECK (jumlah BETWEEN 1 AND 50)
  `);
}
