/**
 * Migration 007: data penjualan lama yang di-upload manager (CSV) untuk analitik.
 * Acuan: usulan Devario 27 Nov 2026 (kontrak API kelompok K), keputusan Juanda 28 Nov 2026.
 *
 * Dua tabel:
 *   analytics_imports -> satu baris per file yang di-upload (siapa, kapan, hasilnya)
 *   analytics_rows    -> isi file: satu baris = total satu menu + ukuran pada satu tanggal
 *
 * Dijaga DATABASE:
 *   - satu tanggal + menu + ukuran hanya ada SATU baris (tanpa beda huruf besar-kecil), jadi data tidak dobel
 *   - jumlah 1..10000, harga satuan 1..1000000 (tidak ada menu gratis, sama dengan menu_variants)
 *   - nama menu dan ukuran DISALIN (seperti order_items), jadi data lama tetap terbaca walau menu berganti
 *
 * Dijaga KODE backend: membaca CSV, menolak baris yang salah, dan mengganti data tanggal yang di-upload ulang.
 * Menu yang tidak dikenal tetap disimpan dengan menu_variant_id kosong, manager mendapat peringatan.
 */
import { pasangTriggerUpdatedAt } from '../migration-helpers.js';

export async function up(knex) {
  // 14. analytics_imports: catatan setiap file yang di-upload. Tidak pernah dihapus (jadi riwayat)
  await knex.schema.createTable('analytics_imports', (t) => {
    t.specificType('id', 'BIGINT GENERATED ALWAYS AS IDENTITY').primary();
    t.string('nama_berkas', 255).notNullable();
    t.bigInteger('diunggah_oleh').references('id').inTable('users').onDelete('SET NULL');
    // Hasil saat di-upload (tidak berubah walau tanggalnya nanti diganti file lain)
    t.integer('baris_diterima').notNullable();
    t.integer('baris_ditolak').notNullable();
    // Tanggal paling awal dan paling akhir dari baris yang diterima
    t.date('periode_mulai').notNullable();
    t.date('periode_selesai').notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    t.index(['created_at'], 'analytics_imports_created_at_index');

    t.check('length(trim(nama_berkas)) > 0', [], 'analytics_imports_nama_berkas_check');
    // File yang semua barisnya ditolak tidak disimpan (dijawab 400), jadi minimal 1 baris diterima
    t.check('baris_diterima >= 1', [], 'analytics_imports_baris_diterima_check');
    t.check('baris_ditolak >= 0', [], 'analytics_imports_baris_ditolak_check');
    t.check('periode_selesai >= periode_mulai', [], 'analytics_imports_periode_check');
  });
  await pasangTriggerUpdatedAt(knex, 'analytics_imports');

  // 15. analytics_rows: isi file. Baris tanggal yang di-upload ulang dihapus lalu diganti yang baru
  await knex.schema.createTable('analytics_rows', (t) => {
    t.specificType('id', 'BIGINT GENERATED ALWAYS AS IDENTITY').primary();
    t.bigInteger('import_id').notNullable().references('id').inTable('analytics_imports').onDelete('RESTRICT');
    t.date('tanggal').notNullable();
    t.string('nama_menu', 100).notNullable();
    t.string('nama_varian', 50).notNullable();
    // Kosong kalau menu/ukuran tidak ada di daftar menu sekarang (data lama tetap disimpan)
    t.bigInteger('menu_variant_id').references('id').inTable('menu_variants').onDelete('SET NULL');
    t.integer('jumlah').notNullable();
    t.integer('harga_satuan').notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    t.index(['import_id'], 'analytics_rows_import_id_index');
    t.index(['menu_variant_id'], 'analytics_rows_menu_variant_id_index');

    t.check('length(trim(nama_menu)) > 0', [], 'analytics_rows_nama_menu_check');
    t.check('length(trim(nama_varian)) > 0', [], 'analytics_rows_nama_varian_check');
    t.check('jumlah BETWEEN 1 AND 10000', [], 'analytics_rows_jumlah_check');
    t.check('harga_satuan BETWEEN 1 AND 1000000', [], 'analytics_rows_harga_satuan_check');
  });
  // Satu tanggal + menu + ukuran = satu baris. Juga mempercepat pencarian per tanggal
  await knex.raw(`
    CREATE UNIQUE INDEX analytics_rows_tanggal_menu_varian_unique
    ON analytics_rows (tanggal, lower(nama_menu), lower(nama_varian))
  `);
}

export async function down(knex) {
  // Kebalikan dari up(), urutan terbalik. Index ikut terhapus bersama tabelnya
  await knex.schema.dropTable('analytics_rows');
  await knex.schema.dropTable('analytics_imports');
}
