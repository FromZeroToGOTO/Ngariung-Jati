/**
 * Migration 002: data induk restoran, yaitu meja (`tables`), menu (`menu_items`),
 * dan varian/harga menu (`menu_variants`).
 * Acuan: docs/skema-database.md bagian 2, 5, dan 6.
 *
 * Aturan yang melibatkan beberapa baris sekaligus dijaga di kode backend, bukan di sini:
 *   - gabung meja hanya di area yang sama, dan meja tujuan harus meja utama yang aktif
 *     (gabung_dengan-nya sendiri NULL, tidak boleh berantai A -> B -> C)
 *   - setiap menu minimal punya 1 varian aktif
 *
 * Penting untuk kode backend: CHECK tables_gabung_status_check diperiksa per perintah.
 * Ubah `status` dan `gabung_dengan` dalam SATU UPDATE yang sama, contoh saat kunjungan selesai:
 *   update({ status: 'perlu_dibersihkan', gabung_dengan: null })
 */
import { daftarPilihan, pasangTriggerUpdatedAt } from '../migration-helpers.js';

const AREA = ['indoor', 'saung'];
const STATUS_MEJA = ['kosong', 'terisi', 'perlu_dibersihkan'];
const KATEGORI = ['makanan', 'sambel', 'cemilan', 'aneka_gorengan', 'minuman'];
const KELAS_MASAK = ['cepat', 'normal', 'lama'];

export async function up(knex) {
  // 2. tables: 27 meja Cabang 2 dan statusnya saat ini
  await knex.schema.createTable('tables', (t) => {
    t.specificType('id', 'BIGINT GENERATED ALWAYS AS IDENTITY').primary();
    t.string('nomor', 10).notNullable().unique();
    t.text('area').notNullable();
    t.integer('kapasitas').notNullable();
    t.text('status').notNullable().defaultTo('kosong');
    t.text('qr_token').notNullable().unique();
    t.bigInteger('gabung_dengan').references('id').inTable('tables').onDelete('SET NULL');
    t.boolean('aktif').notNullable().defaultTo(true);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    t.check(`area IN (${daftarPilihan(AREA)})`, [], 'tables_area_check');
    t.check(`status IN (${daftarPilihan(STATUS_MEJA)})`, [], 'tables_status_check');
    t.check('kapasitas > 0', [], 'tables_kapasitas_check');
    t.check('length(trim(nomor)) > 0', [], 'tables_nomor_check');
    // Token acak minimal 16 karakter agar alamat QR meja lain tidak bisa ditebak
    t.check('length(qr_token) >= 16', [], 'tables_qr_token_check');
    // Meja tidak boleh digabung ke dirinya sendiri
    t.check('gabung_dengan IS NULL OR gabung_dengan <> id', [], 'tables_gabung_diri_check');
    // Meja tambahan hanya menunjuk meja utama selama sedang dipakai
    t.check("gabung_dengan IS NULL OR status = 'terisi'", [], 'tables_gabung_status_check');
  });
  await pasangTriggerUpdatedAt(knex, 'tables');

  // 5. menu_items: 53 menu. Harga ada di menu_variants
  await knex.schema.createTable('menu_items', (t) => {
    t.specificType('id', 'BIGINT GENERATED ALWAYS AS IDENTITY').primary();
    t.string('nama', 100).notNullable().unique();
    t.text('kategori').notNullable();
    t.text('deskripsi');
    t.string('satuan', 50);
    t.specificType('tag', 'TEXT[]').notNullable().defaultTo('{}');
    // Sengaja tanpa nilai bawaan: seed/data wajib mengisi (gorengan, sambel, minuman = 'cepat')
    t.text('kelas_masak').notNullable();
    t.boolean('andalan').notNullable().defaultTo(false);
    t.text('foto_url');
    // tersedia = false: habis sementara (SEMUA ukuran), tombol "habis" dari dapur
    t.boolean('tersedia').notNullable().defaultTo(true);
    // aktif = false: tidak dijual lagi, riwayat pesanan tetap utuh
    t.boolean('aktif').notNullable().defaultTo(true);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    t.check(`kategori IN (${daftarPilihan(KATEGORI)})`, [], 'menu_items_kategori_check');
    t.check(`kelas_masak IN (${daftarPilihan(KELAS_MASAK)})`, [], 'menu_items_kelas_masak_check');
    t.check('length(trim(nama)) > 0', [], 'menu_items_nama_check');
  });
  await pasangTriggerUpdatedAt(knex, 'menu_items');

  // 6. menu_variants: ukuran dan harga. Pesanan SELALU menunjuk ke varian
  await knex.schema.createTable('menu_variants', (t) => {
    t.specificType('id', 'BIGINT GENERATED ALWAYS AS IDENTITY').primary();
    // Menu tidak pernah dihapus (cukup aktif = false), jadi hapus menu yang masih punya varian ditolak
    t.bigInteger('menu_item_id').notNullable().references('id').inTable('menu_items').onDelete('RESTRICT');
    t.string('nama', 50).notNullable();
    t.integer('harga').notNullable();
    // tersedia = false: hanya ukuran ini yang habis (contoh: Bakakak Besar)
    t.boolean('tersedia').notNullable().defaultTo(true);
    t.boolean('aktif').notNullable().defaultTo(true);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    // Satu menu tidak boleh punya dua varian bernama sama (index ini juga mempercepat cari varian per menu)
    t.unique(['menu_item_id', 'nama'], { indexName: 'menu_variants_menu_item_id_nama_unique' });
    // Harga > 0: bagian pembayaran wajib > 0, jadi menu Rp0 bisa membuat tagihan tidak pernah lunas
    t.check('harga > 0', [], 'menu_variants_harga_check');
    t.check('length(trim(nama)) > 0', [], 'menu_variants_nama_check');
  });
  await pasangTriggerUpdatedAt(knex, 'menu_variants');
}

export async function down(knex) {
  // Kebalikan dari up(), urutan terbalik
  await knex.schema.dropTable('menu_variants');
  await knex.schema.dropTable('menu_items');
  await knex.schema.dropTable('tables');
}
