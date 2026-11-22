/**
 * Migration 004: pesanan (`orders`) dan isi pesanan (`order_items`).
 * Acuan: docs/skema-database.md bagian 8 dan 9, docs/kontrak-api.md kelompok F dan G.
 *
 * Status pesanan:
 *   pre_order --(duduk + dikonfirmasi)--> diterima -> dimasak -> siap_saji -> disajikan
 *   pre_order / diterima / dimasak --> dibatalkan
 *
 * Dijaga DATABASE:
 *   - pesanan biasa wajib menempel ke kunjungan; pre-order wajib menempel ke antrean
 *   - satu antrean paling banyak punya satu pre-order yang belum dibatalkan
 *   - setiap status punya waktu layanan yang wajib terisi (data waktu layanan Project Plan pasti lengkap)
 *   - batal per menu: alasan dan waktu wajib terisi; "sudah disampaikan" hanya untuk menu yang dibatalkan
 *
 * Dijaga KODE backend: urutan perpindahan status, siapa yang boleh mengubah, menu habis,
 * kunjungan masih aktif, dan pesanan otomatis dibatalkan kalau semua menunya dibatalkan.
 */
import { daftarPilihan, pasangTriggerUpdatedAt } from '../migration-helpers.js';

const SUMBER_PESANAN = ['qr_meja', 'waiters', 'pre_order'];
const STATUS_PESANAN = ['pre_order', 'diterima', 'dimasak', 'siap_saji', 'disajikan', 'dibatalkan'];

export async function up(knex) {
  // 8. orders: satu kali kirim pesanan ke dapur. Satu kunjungan bisa punya beberapa pesanan
  await knex.schema.createTable('orders', (t) => {
    t.specificType('id', 'BIGINT GENERATED ALWAYS AS IDENTITY').primary();
    t.bigInteger('dining_session_id').references('id').inTable('dining_sessions').onDelete('RESTRICT');
    t.bigInteger('queue_entry_id').references('id').inTable('queue_entries').onDelete('RESTRICT');
    t.text('sumber').notNullable();
    t.bigInteger('dicatat_oleh').references('id').inTable('users').onDelete('SET NULL');
    t.text('status').notNullable();
    t.text('catatan');
    t.timestamp('waktu_masuk_dapur', { useTz: true });
    t.timestamp('waktu_dimasak', { useTz: true });
    t.timestamp('waktu_siap', { useTz: true });
    t.timestamp('waktu_disajikan', { useTz: true });
    t.timestamp('waktu_batal', { useTz: true });
    t.text('alasan_batal');
    t.bigInteger('dibatalkan_oleh').references('id').inTable('users').onDelete('SET NULL');
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    t.index(['dining_session_id'], 'orders_dining_session_id_index');
    t.index(['queue_entry_id'], 'orders_queue_entry_id_index');

    t.check(`sumber IN (${daftarPilihan(SUMBER_PESANAN)})`, [], 'orders_sumber_check');
    t.check(`status IN (${daftarPilihan(STATUS_PESANAN)})`, [], 'orders_status_check');
    // Minimal salah satu induk terisi
    t.check('dining_session_id IS NOT NULL OR queue_entry_id IS NOT NULL', [], 'orders_induk_check');
    // Pre-order selalu dari antrean; pesanan lain tidak menempel ke antrean
    t.check("(sumber = 'pre_order') = (queue_entry_id IS NOT NULL)", [], 'orders_sumber_pre_order_check');
    // Masuk dapur = sudah punya kunjungan (pre-order yang batal sebelum duduk boleh tanpa kunjungan)
    t.check(
      "status IN ('pre_order', 'dibatalkan') OR dining_session_id IS NOT NULL",
      [],
      'orders_kunjungan_check',
    );
    // Status pre_order hanya untuk pesanan bersumber pre_order
    t.check("status <> 'pre_order' OR sumber = 'pre_order'", [], 'orders_status_pre_order_check');
    t.check('catatan IS NULL OR char_length(catatan) <= 200', [], 'orders_catatan_check');
    t.check(
      'alasan_batal IS NULL OR char_length(alasan_batal) BETWEEN 3 AND 200',
      [],
      'orders_alasan_batal_panjang_check',
    );
    // Waktu layanan wajib terisi sesuai status
    t.check(
      "status NOT IN ('diterima', 'dimasak', 'siap_saji', 'disajikan') OR waktu_masuk_dapur IS NOT NULL",
      [],
      'orders_waktu_masuk_dapur_check',
    );
    t.check(
      "status NOT IN ('dimasak', 'siap_saji', 'disajikan') OR waktu_dimasak IS NOT NULL",
      [],
      'orders_waktu_dimasak_check',
    );
    t.check(
      "status NOT IN ('siap_saji', 'disajikan') OR waktu_siap IS NOT NULL",
      [],
      'orders_waktu_siap_check',
    );
    t.check("status <> 'disajikan' OR waktu_disajikan IS NOT NULL", [], 'orders_waktu_disajikan_check');
    t.check(
      "status <> 'dibatalkan' OR (waktu_batal IS NOT NULL AND alasan_batal IS NOT NULL)",
      [],
      'orders_batal_check',
    );
  });
  await pasangTriggerUpdatedAt(knex, 'orders');
  // Kitchen Display hanya membaca pesanan aktif, urut waktu masuk dapur
  await knex.raw(`
    CREATE INDEX orders_dapur_aktif_index
    ON orders (waktu_masuk_dapur)
    WHERE status IN ('diterima', 'dimasak', 'siap_saji')
  `);
  // Satu antrean paling banyak satu pre-order yang belum dibatalkan (kirim ulang = ganti)
  await knex.raw(`
    CREATE UNIQUE INDEX orders_satu_pre_order_per_antrean_unique
    ON orders (queue_entry_id)
    WHERE sumber = 'pre_order' AND status <> 'dibatalkan'
  `);

  // 9. order_items: isi pesanan. Nama dan harga DISALIN saat dipesan
  await knex.schema.createTable('order_items', (t) => {
    t.specificType('id', 'BIGINT GENERATED ALWAYS AS IDENTITY').primary();
    t.bigInteger('order_id').notNullable().references('id').inTable('orders').onDelete('RESTRICT');
    t.bigInteger('menu_variant_id').notNullable().references('id').inTable('menu_variants').onDelete('RESTRICT');
    t.string('nama_menu', 100).notNullable();
    t.string('nama_varian', 50).notNullable();
    t.integer('harga_satuan').notNullable();
    t.integer('jumlah').notNullable();
    t.text('catatan');
    // Batal per menu (contoh: belut baru saja habis), menu lain tetap dimasak
    t.boolean('dibatalkan').notNullable().defaultTo(false);
    t.text('alasan_batal');
    t.bigInteger('dibatalkan_oleh').references('id').inTable('users').onDelete('SET NULL');
    t.timestamp('waktu_batal', { useTz: true });
    // Waiters menekan "Sudah disampaikan" setelah memberi tahu pelanggan langsung
    t.timestamp('waktu_disampaikan', { useTz: true });
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    t.index(['order_id'], 'order_items_order_id_index');
    t.index(['menu_variant_id'], 'order_items_menu_variant_id_index');

    t.check('harga_satuan > 0', [], 'order_items_harga_satuan_check');
    t.check('length(trim(nama_menu)) > 0', [], 'order_items_nama_menu_check');
    t.check('length(trim(nama_varian)) > 0', [], 'order_items_nama_varian_check');
    t.check('jumlah BETWEEN 1 AND 50', [], 'order_items_jumlah_check');
    t.check('catatan IS NULL OR char_length(catatan) <= 200', [], 'order_items_catatan_check');
    // Dibatalkan <-> alasan dan waktu batal terisi
    t.check(
      'dibatalkan = (waktu_batal IS NOT NULL) AND dibatalkan = (alasan_batal IS NOT NULL)',
      [],
      'order_items_batal_check',
    );
    t.check(
      'alasan_batal IS NULL OR char_length(alasan_batal) BETWEEN 3 AND 200',
      [],
      'order_items_alasan_batal_panjang_check',
    );
    // "Sudah disampaikan" hanya untuk menu yang dibatalkan, dan tidak sebelum dibatalkan
    t.check(
      'waktu_disampaikan IS NULL OR (dibatalkan AND waktu_disampaikan >= waktu_batal)',
      [],
      'order_items_disampaikan_check',
    );
  });
  // Daftar "Perlu disampaikan" di layar waiters
  await knex.raw(`
    CREATE INDEX order_items_perlu_disampaikan_index
    ON order_items (waktu_batal)
    WHERE dibatalkan AND waktu_disampaikan IS NULL
  `);
}

export async function down(knex) {
  // Kebalikan dari up(), urutan terbalik. Index ikut terhapus bersama tabelnya
  await knex.schema.dropTable('order_items');
  await knex.schema.dropTable('orders');
}
