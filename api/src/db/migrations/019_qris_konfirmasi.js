/**
 * Migration 019: QRIS statis dengan konfirmasi kasir (revisi tim 9 Des 2026, no. 8b).
 * Acuan: docs/skema-database.md bagian `payments`, docs/kontrak-api.md kelompok H.
 *
 * QRIS statis tidak membawa nominal dan tidak terhubung ke sistem, jadi pembayaran di meja tidak langsung lunas:
 *   menunggu --(tamu menekan "Saya sudah bayar")--> menunggu_konfirmasi
 *   menunggu_konfirmasi --(kasir melihat uang masuk, konfirmasi)--> berhasil
 *   menunggu_konfirmasi --(kasir tidak menemukan uangnya, tolak)--> menunggu (tamu bisa mencoba lagi)
 * Kolom baru `waktu_klaim`: kapan tamu menekan "Saya sudah bayar" (urutan antrean konfirmasi kasir).
 * Bagian `menunggu_konfirmasi` sudah dianggap dibayar untuk mengunci tagihan (tidak bisa dibagi ulang / pesan lagi).
 */
const STATUS_LAMA = ['menunggu', 'berhasil', 'dibatalkan'];
const STATUS_BARU = ['menunggu', 'menunggu_konfirmasi', 'berhasil', 'dibatalkan'];
const daftar = (s) => s.map((x) => `'${x}'`).join(', ');

export async function up(knex) {
  await knex.schema.alterTable('payments', (t) => {
    t.timestamp('waktu_klaim', { useTz: true });
  });
  await knex.raw('ALTER TABLE payments DROP CONSTRAINT payments_status_check');
  await knex.raw(`ALTER TABLE payments ADD CONSTRAINT payments_status_check CHECK (status IN (${daftar(STATUS_BARU)}))`);
  // Klaim selalu QRIS di meja, dan waktunya tercatat
  await knex.raw(`
    ALTER TABLE payments ADD CONSTRAINT payments_klaim_check
    CHECK (status <> 'menunggu_konfirmasi' OR (metode = 'qris_simulasi' AND lokasi = 'meja' AND waktu_klaim IS NOT NULL))
  `);
}

export async function down(knex) {
  await knex.raw('ALTER TABLE payments DROP CONSTRAINT payments_klaim_check');
  await knex('payments').where({ status: 'menunggu_konfirmasi' }).update({ status: 'menunggu', metode: null, lokasi: null });
  await knex.raw('ALTER TABLE payments DROP CONSTRAINT payments_status_check');
  await knex.raw(`ALTER TABLE payments ADD CONSTRAINT payments_status_check CHECK (status IN (${daftar(STATUS_LAMA)}))`);
  await knex.schema.alterTable('payments', (t) => {
    t.dropColumn('waktu_klaim');
  });
}
