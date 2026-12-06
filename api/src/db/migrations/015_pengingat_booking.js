/**
 * Migration 015: pengingat booking (revisi tim 7 Des 2026).
 * Acuan: docs/skema-database.md bagian `bookings`, docs/kontrak-api.md event `booking:pengingat`.
 *
 * Sekitar 30 menit sebelum jam booking, layar staf yang menyalakan "Pengingat booking" berbunyi supaya staf
 * menghubungi tamunya. `waktu_diingatkan` mencatat kapan pengingat dikirim, jadi setiap booking hanya diingatkan
 * sekali walaupun server restart di tengah jalan.
 */
export async function up(knex) {
  await knex.schema.alterTable('bookings', (t) => {
    t.timestamp('waktu_diingatkan', { useTz: true });
  });
}

export async function down(knex) {
  await knex.schema.alterTable('bookings', (t) => {
    t.dropColumn('waktu_diingatkan');
  });
}
