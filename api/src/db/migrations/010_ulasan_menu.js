/**
 * Migration 010: ulasan dan rating per menu (30 Nov 2026).
 * Acuan: docs/kontrak-api.md kelompok I (`POST /public/sessions/:token/menu-reviews`) dan E
 * (`GET /public/menu` field `rating`, `GET /public/menu/:id/reviews`).
 *
 * Tabel `menu_reviews`: satu baris = satu menu yang diulas oleh satu kunjungan (setelah tagihan lunas, hanya menu
 * yang dipesan). Kolom analisis sentimen (diisi layanan AI, menyusul) dan `disembunyikan` (manager menurunkan ulasan
 * yang tidak pantas, menyusul) sudah disiapkan supaya tidak perlu migration lagi.
 */
const STATUS_ANALISIS = ['menunggu', 'selesai', 'gagal', 'tanpa_ulasan'];
const SENTIMEN = ['positif', 'negatif', 'campuran'];
const daftar = (nilai) => nilai.map((n) => `'${n}'`).join(', ');

export async function up(knex) {
  await knex.schema.createTable('menu_reviews', (t) => {
    t.specificType('id', 'BIGINT GENERATED ALWAYS AS IDENTITY').primary();
    t.bigInteger('dining_session_id').notNullable().references('id').inTable('dining_sessions').onDelete('RESTRICT');
    t.bigInteger('menu_item_id').notNullable().references('id').inTable('menu_items').onDelete('RESTRICT');
    t.integer('rating').notNullable();
    t.string('ulasan', 500);
    t.text('sentimen');
    t.text('status_analisis').notNullable().defaultTo('menunggu');
    t.integer('percobaan_analisis').notNullable().defaultTo(0);
    t.string('model_analisis', 50);
    t.timestamp('waktu_dianalisis', { useTz: true });
    t.boolean('disembunyikan').notNullable().defaultTo(false);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    // Satu menu hanya diulas sekali per kunjungan
    t.unique(['dining_session_id', 'menu_item_id'], { indexName: 'menu_reviews_kunjungan_menu_unique' });
    t.index(['menu_item_id', 'created_at'], 'menu_reviews_menu_item_id_created_at_index');
    t.check('rating BETWEEN 1 AND 5', [], 'menu_reviews_rating_check');
    t.check('ulasan IS NULL OR length(trim(ulasan)) > 0', [], 'menu_reviews_ulasan_check');
    t.check(`sentimen IS NULL OR sentimen IN (${daftar(SENTIMEN)})`, [], 'menu_reviews_sentimen_check');
    t.check(`status_analisis IN (${daftar(STATUS_ANALISIS)})`, [], 'menu_reviews_status_analisis_check');
    t.check("(status_analisis = 'tanpa_ulasan') = (ulasan IS NULL)", [], 'menu_reviews_tanpa_ulasan_check');
  });
}

export async function down(knex) {
  await knex.schema.dropTable('menu_reviews');
}
