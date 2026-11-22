/**
 * Migration 005: tagihan (`bills`), pembayaran (`payments`), dan survei (`surveys`).
 * Acuan: docs/skema-database.md bagian 10, 11, 12, docs/kontrak-api.md kelompok H dan I.
 *
 * Alur tagihan (disepakati 22 Nov):
 *   - Tagihan dibuat di AKHIR (semua pesanan sudah disajikan/dibatalkan), satu kunjungan satu tagihan.
 *   - Setiap bagian pembayaran awalnya `menunggu` (metode belum diketahui). Metode dan lokasi
 *     baru diisi saat dibayar: QRIS simulasi di meja, atau tunai/QRIS di kasir.
 *   - "Atur ulang pembagian" (hanya kalau belum ada yang dibayar): bagian lama diubah jadi
 *     `dibatalkan` (riwayat tetap ada), lalu bagian baru dibuat dengan bagian_ke mulai dari 1 lagi.
 *   - Semua bagian aktif `berhasil` -> tagihan `lunas` (dalam satu transaksi, dijaga kode).
 *   - Jumlah semua bagian aktif = total tagihan (dijaga kode, melibatkan beberapa baris).
 *   - SEMUA pembayaran SIMULASI: tanpa uang sungguhan.
 */
import { daftarPilihan, pasangTriggerUpdatedAt } from '../migration-helpers.js';

const METODE_SPLIT = ['tidak_dibagi', 'bagi_rata', 'per_item'];
const STATUS_TAGIHAN = ['belum_lunas', 'lunas'];
const METODE_BAYAR = ['qris_simulasi', 'tunai_kasir'];
const LOKASI_BAYAR = ['meja', 'kasir'];
const STATUS_BAYAR = ['menunggu', 'berhasil', 'dibatalkan'];
const SENTIMEN = ['positif', 'netral', 'negatif'];
const KATEGORI_SURVEI = ['rasa', 'waktu_tunggu', 'pelayanan', 'kebersihan', 'lainnya'];
const STATUS_ANALISIS = ['menunggu', 'selesai', 'gagal'];

const CEK_RATING = (kolom) => `${kolom} IS NULL OR ${kolom} BETWEEN 1 AND 5`;

export async function up(knex) {
  // 10. bills: satu kunjungan satu tagihan
  await knex.schema.createTable('bills', (t) => {
    t.specificType('id', 'BIGINT GENERATED ALWAYS AS IDENTITY').primary();
    t.bigInteger('dining_session_id')
      .notNullable()
      .unique()
      .references('id')
      .inTable('dining_sessions')
      .onDelete('RESTRICT');
    t.string('nomor', 30).notNullable().unique();
    t.integer('total').notNullable();
    t.text('metode_split').notNullable();
    t.integer('jumlah_bagian').notNullable();
    t.text('status').notNullable().defaultTo('belum_lunas');
    t.timestamp('waktu_dibuat', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('waktu_lunas', { useTz: true });
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    t.check(`metode_split IN (${daftarPilihan(METODE_SPLIT)})`, [], 'bills_metode_split_check');
    t.check(`status IN (${daftarPilihan(STATUS_TAGIHAN)})`, [], 'bills_status_check');
    t.check("nomor ~ '^INV-[0-9]{8}-[0-9]{4,}$'", [], 'bills_nomor_check');
    // Total 0 tidak bisa dibayar (bagian wajib > 0). Kunjungan tanpa pesanan tidak perlu tagihan
    t.check('total > 0', [], 'bills_total_check');
    t.check('jumlah_bagian BETWEEN 1 AND 30', [], 'bills_jumlah_bagian_check');
    // Tidak dibagi = 1 bagian; bagi rata minimal 2 bagian
    t.check("metode_split <> 'tidak_dibagi' OR jumlah_bagian = 1", [], 'bills_tidak_dibagi_check');
    t.check("metode_split <> 'bagi_rata' OR jumlah_bagian >= 2", [], 'bills_bagi_rata_check');
    t.check("(status = 'lunas') = (waktu_lunas IS NOT NULL)", [], 'bills_waktu_lunas_check');
  });
  await pasangTriggerUpdatedAt(knex, 'bills');

  // 11. payments: satu baris = satu bagian pembayaran (SIMULASI)
  await knex.schema.createTable('payments', (t) => {
    t.specificType('id', 'BIGINT GENERATED ALWAYS AS IDENTITY').primary();
    t.bigInteger('bill_id').notNullable().references('id').inTable('bills').onDelete('RESTRICT');
    t.integer('bagian_ke').notNullable();
    t.string('nama_pembayar', 100);
    t.integer('jumlah').notNullable();
    // Daftar menu yang dibayar, untuk split per_item
    t.jsonb('rincian');
    // Metode dan lokasi baru diketahui saat dibayar
    t.text('metode');
    t.text('lokasi');
    t.boolean('simulasi').notNullable().defaultTo(true);
    t.string('kode_referensi', 30).notNullable().unique();
    t.text('status').notNullable().defaultTo('menunggu');
    t.bigInteger('diterima_oleh').references('id').inTable('users').onDelete('SET NULL');
    t.timestamp('waktu_bayar', { useTz: true });
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    t.index(['bill_id'], 'payments_bill_id_index');
    // Laporan harian Excel membaca pembayaran per tanggal bayar
    t.index(['waktu_bayar'], 'payments_waktu_bayar_index');

    t.check(`status IN (${daftarPilihan(STATUS_BAYAR)})`, [], 'payments_status_check');
    t.check(`metode IS NULL OR metode IN (${daftarPilihan(METODE_BAYAR)})`, [], 'payments_metode_check');
    t.check(`lokasi IS NULL OR lokasi IN (${daftarPilihan(LOKASI_BAYAR)})`, [], 'payments_lokasi_check');
    t.check('bagian_ke >= 1', [], 'payments_bagian_ke_check');
    t.check('jumlah > 0', [], 'payments_jumlah_check');
    // Selalu simulasi: tanpa uang sungguhan
    t.check('simulasi', [], 'payments_simulasi_check');
    t.check("kode_referensi ~ '^SIM-'", [], 'payments_kode_referensi_check');
    // Berhasil <-> waktu bayar terisi; saat berhasil, metode dan lokasi wajib diketahui
    t.check("(status = 'berhasil') = (waktu_bayar IS NOT NULL)", [], 'payments_waktu_bayar_check');
    t.check(
      "status <> 'berhasil' OR (metode IS NOT NULL AND lokasi IS NOT NULL)",
      [],
      'payments_berhasil_check',
    );
    // Tunai hanya bisa di kasir
    t.check("metode IS DISTINCT FROM 'tunai_kasir' OR lokasi = 'kasir'", [], 'payments_tunai_check');
  });
  await pasangTriggerUpdatedAt(knex, 'payments');
  // bagian_ke unik per tagihan, kecuali bagian yang sudah dibatalkan (atur ulang pembagian)
  await knex.raw(`
    CREATE UNIQUE INDEX payments_bill_bagian_aktif_unique
    ON payments (bill_id, bagian_ke)
    WHERE status <> 'dibatalkan'
  `);

  // 12. surveys: satu kunjungan satu survei. Analisis AI menyusul (boleh gagal, dicoba ulang)
  await knex.schema.createTable('surveys', (t) => {
    t.specificType('id', 'BIGINT GENERATED ALWAYS AS IDENTITY').primary();
    t.bigInteger('dining_session_id')
      .notNullable()
      .unique()
      .references('id')
      .inTable('dining_sessions')
      .onDelete('RESTRICT');
    t.integer('rating').notNullable();
    t.integer('rating_rasa');
    t.integer('rating_waktu_tunggu');
    t.integer('rating_pelayanan');
    t.string('komentar', 1000);
    t.text('sentimen');
    t.specificType('kategori', 'TEXT[]');
    t.text('status_analisis').notNullable().defaultTo('menunggu');
    t.integer('percobaan_analisis').notNullable().defaultTo(0);
    t.string('model_analisis', 50);
    t.timestamp('waktu_dianalisis', { useTz: true });
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    // Daftar dan ringkasan survei per rentang tanggal
    t.index(['created_at'], 'surveys_created_at_index');

    t.check('rating BETWEEN 1 AND 5', [], 'surveys_rating_check');
    t.check(CEK_RATING('rating_rasa'), [], 'surveys_rating_rasa_check');
    t.check(CEK_RATING('rating_waktu_tunggu'), [], 'surveys_rating_waktu_tunggu_check');
    t.check(CEK_RATING('rating_pelayanan'), [], 'surveys_rating_pelayanan_check');
    t.check(`sentimen IS NULL OR sentimen IN (${daftarPilihan(SENTIMEN)})`, [], 'surveys_sentimen_check');
    // Kategori hanya boleh dari daftar yang disepakati
    t.check(
      `kategori IS NULL OR kategori <@ ARRAY[${daftarPilihan(KATEGORI_SURVEI)}]::text[]`,
      [],
      'surveys_kategori_check',
    );
    t.check(`status_analisis IN (${daftarPilihan(STATUS_ANALISIS)})`, [], 'surveys_status_analisis_check');
    t.check('percobaan_analisis >= 0', [], 'surveys_percobaan_analisis_check');
    // Analisis selesai = sentimen dan waktu analisis pasti terisi
    t.check(
      "status_analisis <> 'selesai' OR (sentimen IS NOT NULL AND waktu_dianalisis IS NOT NULL)",
      [],
      'surveys_selesai_check',
    );
  });
  // Pengecek berkala mencari survei yang perlu (dicoba ulang) dianalisis
  await knex.raw(`
    CREATE INDEX surveys_perlu_analisis_index
    ON surveys (created_at)
    WHERE status_analisis IN ('menunggu', 'gagal')
  `);
}

export async function down(knex) {
  // Kebalikan dari up(), urutan terbalik. Index ikut terhapus bersama tabelnya
  await knex.schema.dropTable('surveys');
  await knex.schema.dropTable('payments');
  await knex.schema.dropTable('bills');
}
