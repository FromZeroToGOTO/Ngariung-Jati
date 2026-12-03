/**
 * Migration 012: peran yang membatalkan pesanan atau menu (1 Des 2026).
 * Acuan: docs/skema-database.md bagian `orders` dan `order_items`, docs/kontrak-api.md kelompok G.
 *
 * Keputusan tim 1 Des: menu yang dihapus diberi tanda dan catatan siapa yang menghapus (pelanggan, waiters, dapur,
 * kasir, manager). `dibatalkan_oleh` hanya menyimpan akun staf, jadi pelanggan (tanpa akun) dan pembatalan oleh
 * sistem tidak bisa dibedakan. Kolom baru `dibatalkan_peran` menyimpan perannya SAAT membatalkan (tetap benar
 * walau akun stafnya kelak dihapus atau berganti peran).
 *
 * Data lama: diisi dari peran akun `dibatalkan_oleh`. Pesanan batal tanpa akun: "Dibatalkan pelanggan" ->
 * `pelanggan`, sisanya `sistem`. Menu batal tanpa akun dibiarkan kosong (tidak diketahui).
 */
import { daftarPilihan } from '../migration-helpers.js';

const PERAN_PEMBATAL = ['pelanggan', 'penerima_tamu', 'waiters', 'dapur', 'kasir', 'manager', 'sistem'];

export async function up(knex) {
  await knex.raw(`
    ALTER TABLE orders
      ADD COLUMN dibatalkan_peran TEXT,
      ADD CONSTRAINT orders_dibatalkan_peran_check
        CHECK (dibatalkan_peran IS NULL OR dibatalkan_peran IN (${daftarPilihan(PERAN_PEMBATAL)})),
      ADD CONSTRAINT orders_dibatalkan_peran_status_check
        CHECK (dibatalkan_peran IS NULL OR status = 'dibatalkan')
  `);
  await knex.raw(`
    ALTER TABLE order_items
      ADD COLUMN dibatalkan_peran TEXT,
      ADD CONSTRAINT order_items_dibatalkan_peran_check
        CHECK (dibatalkan_peran IS NULL OR dibatalkan_peran IN (${daftarPilihan(PERAN_PEMBATAL)})),
      ADD CONSTRAINT order_items_dibatalkan_peran_batal_check
        CHECK (dibatalkan_peran IS NULL OR dibatalkan)
  `);

  // Data lama
  await knex.raw(`
    UPDATE orders o SET dibatalkan_peran = u.peran
    FROM users u WHERE o.status = 'dibatalkan' AND o.dibatalkan_oleh = u.id
  `);
  await knex.raw(`
    UPDATE orders SET dibatalkan_peran = CASE WHEN alasan_batal = 'Dibatalkan pelanggan' THEN 'pelanggan' ELSE 'sistem' END
    WHERE status = 'dibatalkan' AND dibatalkan_peran IS NULL
  `);
  await knex.raw(`
    UPDATE order_items i SET dibatalkan_peran = u.peran
    FROM users u WHERE i.dibatalkan AND i.dibatalkan_oleh = u.id
  `);
}

export async function down(knex) {
  await knex.raw(`
    ALTER TABLE order_items
      DROP CONSTRAINT order_items_dibatalkan_peran_batal_check,
      DROP CONSTRAINT order_items_dibatalkan_peran_check,
      DROP COLUMN dibatalkan_peran
  `);
  await knex.raw(`
    ALTER TABLE orders
      DROP CONSTRAINT orders_dibatalkan_peran_status_check,
      DROP CONSTRAINT orders_dibatalkan_peran_check,
      DROP COLUMN dibatalkan_peran
  `);
}
