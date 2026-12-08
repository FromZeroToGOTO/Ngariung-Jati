/**
 * Migration 017: dapur mencentang menu satu per satu (revisi tim 8 Des 2026, no. 8-11).
 * Acuan: docs/skema-database.md bagian `order_items`, docs/kontrak-api.md kelompok G.
 *
 * Kolom baru di `order_items`:
 *   waktu_siap  kapan dapur mencentang menu ini siap. Lama siap saji per menu = waktu_siap - orders.waktu_masuk_dapur
 *   siap_oleh   akun dapur/manager yang mencentang
 * Tombol "Siap saji" seluruh pesanan tetap ada; menu yang belum dicentang ikut diisi waktu_siap saat itu.
 * Menu yang dibatalkan tidak bisa dicentang (diperiksa service). Menu yang sudah siap tetap boleh dibatalkan staf.
 */
export async function up(knex) {
  await knex.schema.alterTable('order_items', (t) => {
    t.timestamp('waktu_siap', { useTz: true });
    t.bigInteger('siap_oleh').references('id').inTable('users').onDelete('SET NULL');
  });
}

export async function down(knex) {
  await knex.schema.alterTable('order_items', (t) => {
    t.dropColumn('waktu_siap');
    t.dropColumn('siap_oleh');
  });
}
