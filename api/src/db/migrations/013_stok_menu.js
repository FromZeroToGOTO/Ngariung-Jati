/**
 * Migration 013: stok porsi per ukuran menu (1 Des 2026, keputusan tim).
 * Acuan: docs/skema-database.md bagian 6 `menu_variants` dan 18 `stock_logs`.
 *
 * Bukan stok bahan dan bukan prediksi stok: resto mengisi sendiri jumlah porsi yang siap dijual per ukuran menu
 * (mis. Nila Bakar Sedang 20 ekor). Hanya ukuran yang diaktifkan stoknya yang dihitung.
 *
 * `menu_variants.stok`: sisa porsi, atau NULL = stok tidak dihitung (menu tanpa batas, seperti sebelumnya).
 *
 * `stock_logs`: riwayat setiap perubahan stok, supaya hitungan yang meleset bisa ditelusuri:
 *   aktifkan / nonaktifkan   manager menghitung atau berhenti menghitung stok ukuran ini
 *   tambah / kurangi         dapur atau manager (kurangi wajib alasan, mis. "Dagingnya busuk")
 *   habiskan                 langsung 0 (wajib alasan)
 *   pesanan                  berkurang saat pesanan masuk dapur
 *   batal                    kembali saat menu atau pesanan dibatalkan (staf boleh memilih tidak dikembalikan)
 */
import { daftarPilihan } from '../migration-helpers.js';

const JENIS = ['aktifkan', 'nonaktifkan', 'tambah', 'kurangi', 'habiskan', 'pesanan', 'batal'];
const PERAN = ['pelanggan', 'penerima_tamu', 'waiters', 'dapur', 'kasir', 'manager', 'sistem'];

export async function up(knex) {
  await knex.raw(`
    ALTER TABLE menu_variants
      ADD COLUMN stok INTEGER,
      ADD CONSTRAINT menu_variants_stok_check CHECK (stok IS NULL OR stok >= 0)
  `);

  await knex.schema.createTable('stock_logs', (t) => {
    t.specificType('id', 'BIGINT GENERATED ALWAYS AS IDENTITY').primary();
    t.bigInteger('menu_variant_id').notNullable().references('id').inTable('menu_variants').onDelete('RESTRICT');
    t.text('jenis').notNullable();
    // Selisih stok (+ bertambah, - berkurang). 0 boleh untuk aktifkan/nonaktifkan dan habiskan stok yang sudah 0
    t.integer('perubahan').notNullable();
    // Sisa setelah perubahan; NULL hanya untuk nonaktifkan (stok tidak dihitung lagi)
    t.integer('stok_setelah');
    t.string('alasan', 200);
    t.bigInteger('order_id').references('id').inTable('orders').onDelete('SET NULL');
    t.bigInteger('order_item_id').references('id').inTable('order_items').onDelete('SET NULL');
    t.bigInteger('dibuat_oleh').references('id').inTable('users').onDelete('SET NULL');
    t.text('peran').notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    t.index(['menu_variant_id', 'created_at'], 'stock_logs_menu_variant_id_created_at_index');
    t.index(['created_at'], 'stock_logs_created_at_index');
    t.check(`jenis IN (${daftarPilihan(JENIS)})`, [], 'stock_logs_jenis_check');
    t.check(`peran IN (${daftarPilihan(PERAN)})`, [], 'stock_logs_peran_check');
    t.check('stok_setelah IS NULL OR stok_setelah >= 0', [], 'stock_logs_stok_setelah_check');
    t.check("(jenis = 'nonaktifkan') = (stok_setelah IS NULL)", [], 'stock_logs_nonaktifkan_check');
    t.check('alasan IS NULL OR length(trim(alasan)) > 0', [], 'stock_logs_alasan_check');
    // Arah perubahan sesuai jenisnya
    t.check("jenis NOT IN ('tambah', 'batal') OR perubahan > 0", [], 'stock_logs_bertambah_check');
    t.check("jenis NOT IN ('kurangi', 'pesanan') OR perubahan < 0", [], 'stock_logs_berkurang_check');
    t.check("jenis <> 'habiskan' OR (perubahan <= 0 AND stok_setelah = 0)", [], 'stock_logs_habiskan_check');
    // Kurangi dan habiskan wajib beralasan
    t.check("jenis NOT IN ('kurangi', 'habiskan') OR alasan IS NOT NULL", [], 'stock_logs_alasan_wajib_check');
  });
}

export async function down(knex) {
  await knex.schema.dropTable('stock_logs');
  await knex.raw(`
    ALTER TABLE menu_variants
      DROP CONSTRAINT menu_variants_stok_check,
      DROP COLUMN stok
  `);
}
