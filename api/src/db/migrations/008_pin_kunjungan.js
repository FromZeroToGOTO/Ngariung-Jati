/**
 * Migration 008: PIN kunjungan untuk membuka kunjungan lewat QR meja (keputusan 30 Nov 2026, temuan K3).
 * Acuan: docs/kontrak-api.md kelompok B (`POST /sessions`) dan F (`POST /public/tables/:qr_token/access`).
 *
 * Masalah: QR meja permanen, jadi siapa pun yang pernah memindainya bisa membuka kunjungan grup berikutnya di meja
 * itu (memesan, membuka tagihan, menekan bayar QRIS simulasi, mengisi survei).
 * Sekarang setiap kunjungan punya PIN 4 angka yang dibuat saat tamu didudukkan dan disampaikan penerima tamu.
 * HP yang scan QR menukar PIN dengan token kunjungan; memesan lewat QR wajib membawa token itu.
 *
 * Kolom `dining_sessions.pin`:
 *   - 4 angka (CHECK). Tidak unik: PIN hanya berlaku untuk meja dan kunjungannya sendiri.
 *   - Dibuat backend dengan crypto.randomInt. Bawaan database (random()) hanya pengaman untuk baris yang dibuat tanpa
 *     PIN: kunjungan yang sudah ada saat migration ini dijalankan (setiap baris mendapat PIN acak sendiri), atau
 *     data uji yang langsung disisipkan ke database.
 */
export async function up(knex) {
  await knex.schema.alterTable('dining_sessions', (t) => {
    t.string('pin', 4).notNullable().defaultTo(knex.raw("lpad(floor(random() * 10000)::int::text, 4, '0')"));
    t.check("pin ~ '^[0-9]{4}$'", [], 'dining_sessions_pin_check');
  });
}

export async function down(knex) {
  // CHECK pada kolom ini ikut terhapus bersama kolomnya
  await knex.schema.alterTable('dining_sessions', (t) => {
    t.dropColumn('pin');
  });
}
