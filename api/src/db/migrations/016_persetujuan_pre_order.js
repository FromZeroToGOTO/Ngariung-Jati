/**
 * Migration 016: keputusan pre-order di tangan tamu (revisi tim 7 Des 2026).
 * Acuan: docs/skema-database.md bagian `orders`, docs/kontrak-api.md kelompok G (pre-order).
 *
 * Pre-order tidak lagi dikirim ke dapur otomatis oleh staf saat tamu didudukkan. Tamu yang mengirim (atau
 * membatalkan) dari HP setelah scan meja + PIN. Waiters boleh membantu atas permintaan tamu, dengan persetujuan:
 *   - lewat HP tamu: waiters membuat PERMINTAAN (kirim / batal), tamu menekan Setuju di HP-nya
 *   - tanpa HP tamu: waiters mencentang "tamu sudah setuju" (konfirmasi_staf)
 * Setiap pengiriman dan pembatalan pre-order mencatat siapa yang melakukannya dan cara persetujuannya.
 *
 * Kolom baru di `orders`:
 *   dikirim_oleh / dikirim_peran  siapa yang mengirim pre-order ke dapur (pelanggan: dikirim_oleh kosong)
 *   persetujuan                   tamu_sendiri | hp_tamu | konfirmasi_staf (untuk kirim atau batal pre-order)
 *   permintaan, permintaan_alasan, permintaan_oleh, permintaan_waktu
 *                                 permintaan waiters yang menunggu jawaban tamu di HP (hanya selama `pre_order`)
 */
import { daftarPilihan } from '../migration-helpers.js';

const PERAN_PENGIRIM = ['pelanggan', 'penerima_tamu', 'waiters', 'manager'];
const PERSETUJUAN = ['tamu_sendiri', 'hp_tamu', 'konfirmasi_staf'];
const PERMINTAAN = ['kirim', 'batal'];

export async function up(knex) {
  await knex.schema.alterTable('orders', (t) => {
    t.bigInteger('dikirim_oleh').references('id').inTable('users').onDelete('SET NULL');
    t.text('dikirim_peran');
    t.text('persetujuan');
    t.text('permintaan');
    t.string('permintaan_alasan', 200);
    t.bigInteger('permintaan_oleh').references('id').inTable('users').onDelete('SET NULL');
    t.timestamp('permintaan_waktu', { useTz: true });

    t.check(`dikirim_peran IS NULL OR dikirim_peran IN (${daftarPilihan(PERAN_PENGIRIM)})`, [], 'orders_dikirim_peran_check');
    t.check(`persetujuan IS NULL OR persetujuan IN (${daftarPilihan(PERSETUJUAN)})`, [], 'orders_persetujuan_check');
    t.check(`permintaan IS NULL OR permintaan IN (${daftarPilihan(PERMINTAAN)})`, [], 'orders_permintaan_check');
    // Permintaan hanya untuk pre-order yang masih menunggu, dan selalu lengkap (siapa + kapan)
    t.check(
      "permintaan IS NULL OR (status = 'pre_order' AND permintaan_waktu IS NOT NULL)",
      [],
      'orders_permintaan_status_check',
    );
    t.check("permintaan <> 'batal' OR permintaan_alasan IS NOT NULL", [], 'orders_permintaan_alasan_check');
  });
}

export async function down(knex) {
  await knex.schema.alterTable('orders', (t) => {
    t.dropChecks([
      'orders_dikirim_peran_check',
      'orders_persetujuan_check',
      'orders_permintaan_check',
      'orders_permintaan_status_check',
      'orders_permintaan_alasan_check',
    ]);
    t.dropColumn('dikirim_oleh');
    t.dropColumn('dikirim_peran');
    t.dropColumn('persetujuan');
    t.dropColumn('permintaan');
    t.dropColumn('permintaan_alasan');
    t.dropColumn('permintaan_oleh');
    t.dropColumn('permintaan_waktu');
  });
}
