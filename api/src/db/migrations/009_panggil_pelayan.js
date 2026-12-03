/**
 * Migration 009: panggil pelayan dari HP meja (30 Nov 2026).
 * Acuan: docs/kontrak-api.md kelompok F (`POST /public/sessions/:token/call-waiter`), B
 * (`PATCH /sessions/:id/call-waiter/handled`), dan `GET /waiter-calls` (riwayat).
 *
 * Tabel `waiter_calls`: satu baris = satu panggilan. Saat waiters menandai "sudah didatangi", barisnya diberi
 * `waktu_ditangani` dan `ditangani_oleh` (TIDAK dihapus), jadi tabel ini sekaligus menjadi riwayat panggilan.
 * Disimpan di database (bukan hanya dikabarkan lewat real-time) supaya layar waiters yang baru dibuka atau sempat
 * terputus tetap melihat meja yang sedang memanggil.
 *
 * Satu kunjungan paling banyak punya SATU panggilan terbuka (unique index parsial), jadi tamu yang menekan
 * berkali-kali tidak membuat panggilan dobel walau dua HP menekan bersamaan.
 */
export async function up(knex) {
  await knex.schema.createTable('waiter_calls', (t) => {
    t.specificType('id', 'BIGINT GENERATED ALWAYS AS IDENTITY').primary();
    // Riwayat ikut terhapus bersama kunjungannya (data uji); kunjungan sungguhan tidak pernah dihapus
    t.bigInteger('dining_session_id').notNullable().references('id').inTable('dining_sessions').onDelete('CASCADE');
    t.timestamp('waktu_panggil', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('waktu_ditangani', { useTz: true });
    t.bigInteger('ditangani_oleh').references('id').inTable('users').onDelete('SET NULL');

    t.index(['dining_session_id'], 'waiter_calls_dining_session_id_index');
    t.index(['waktu_panggil'], 'waiter_calls_waktu_panggil_index');
    t.check('waktu_ditangani IS NULL OR waktu_ditangani >= waktu_panggil', [], 'waiter_calls_waktu_check');
  });
  await knex.raw(
    'CREATE UNIQUE INDEX waiter_calls_satu_terbuka ON waiter_calls (dining_session_id) WHERE waktu_ditangani IS NULL',
  );
}

export async function down(knex) {
  await knex.schema.dropTable('waiter_calls');
}
