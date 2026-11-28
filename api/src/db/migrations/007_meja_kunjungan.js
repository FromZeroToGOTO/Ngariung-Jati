/**
 * Migration 007: riwayat meja per kunjungan (`dining_session_tables`), 28 Nov 2026.
 * Acuan: tugas "Manajemen meja" (data lama meja terisi wajib disimpan untuk model estimasi),
 * docs/skema-database.md bagian 7a.
 *
 * Masalah yang ditutup: `dining_sessions.table_id` hanya menyimpan MEJA UTAMA. Meja tambahan pada gabung meja
 * hanya tercatat di `tables.gabung_dengan`, yang dikosongkan saat kunjungan selesai, sehingga riwayat
 * "meja mana dipakai kapan dan berapa lama" hilang. Tabel ini mencatat SEMUA meja tiap kunjungan dan tidak
 * pernah dihapus (FK RESTRICT). Lama pemakaian = dining_sessions.waktu_duduk sampai waktu_selesai.
 *
 * Kunjungan yang sudah ada diisi ulang: meja utama dari dining_sessions.table_id, meja tambahan dari
 * tables.gabung_dengan (hanya untuk kunjungan yang masih aktif; untuk yang sudah selesai datanya memang
 * sudah tidak ada).
 */
export async function up(knex) {
  await knex.schema.createTable('dining_session_tables', (t) => {
    t.specificType('id', 'BIGINT GENERATED ALWAYS AS IDENTITY').primary();
    t.bigInteger('dining_session_id').notNullable().references('id').inTable('dining_sessions').onDelete('RESTRICT');
    t.bigInteger('table_id').notNullable().references('id').inTable('tables').onDelete('RESTRICT');
    // true = meja utama (sama dengan dining_sessions.table_id), false = meja tambahan (gabung meja)
    t.boolean('utama').notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    t.unique(['dining_session_id', 'table_id'], { indexName: 'dining_session_tables_unique' });
    t.index(['table_id'], 'dining_session_tables_table_id_index');
  });
  // Satu kunjungan hanya satu meja utama
  await knex.raw(`
    CREATE UNIQUE INDEX dining_session_tables_utama_unique
    ON dining_session_tables (dining_session_id)
    WHERE utama
  `);

  await knex.raw(`
    INSERT INTO dining_session_tables (dining_session_id, table_id, utama, created_at)
    SELECT id, table_id, true, waktu_duduk FROM dining_sessions
  `);
  await knex.raw(`
    INSERT INTO dining_session_tables (dining_session_id, table_id, utama, created_at)
    SELECT k.id, t.id, false, k.waktu_duduk
    FROM dining_sessions k
    JOIN tables t ON t.gabung_dengan = k.table_id
    WHERE k.status = 'aktif'
  `);
}

export async function down(knex) {
  await knex.schema.dropTable('dining_session_tables');
}
