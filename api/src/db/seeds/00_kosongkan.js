/**
 * Seed 00: kosongkan SEMUA tabel sebelum diisi ulang oleh seed berikutnya.
 *
 * Seed tidak dicatat seperti migration: setiap `npm run seed` menjalankan semua file seed lagi.
 * Karena itu tabel dikosongkan dulu dan id direset ke 1 (RESTART IDENTITY), supaya hasilnya selalu sama.
 *
 * PERINGATAN: ini MENGHAPUS SEMUA DATA (termasuk pesanan, antrean, tagihan). Hanya untuk laptop dan demo.
 *
 * Knex menjalankan file seed satu per satu TANPA transaksi. Jadi semua hal yang bisa membuat seed
 * berikutnya gagal dicek DI SINI, SEBELUM data dihapus, supaya database tidak tertinggal kosong.
 */
import { ambilPasswordDemo } from './01_users.js';
import { cekDataMenu } from './04_menu.js';

const SEMUA_TABEL = [
  'analytics_rows',
  'analytics_imports',
  'surveys',
  'payments',
  'bills',
  'order_items',
  'orders',
  'dining_sessions',
  'queue_entries',
  'bookings',
  'menu_variants',
  'menu_items',
  'tables',
  'settings',
  'mfa_perangkat',
  'kode_email',
  'users',
];

export async function seed(knex) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Seed menghapus semua data, jadi tidak boleh dijalankan saat NODE_ENV=production.');
  }
  ambilPasswordDemo();
  cekDataMenu();

  await knex.raw(`TRUNCATE ${SEMUA_TABEL.join(', ')} RESTART IDENTITY CASCADE`);
}
