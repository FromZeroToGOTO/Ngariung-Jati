/**
 * Migration 003: alur kedatangan pelanggan, yaitu booking (`bookings`), waiting list (`queue_entries`),
 * dan kunjungan (`dining_sessions`).
 * Acuan: docs/skema-database.md bagian 3, 4, dan 7.
 *
 * Aturan penting yang dijaga DATABASE (tetap aman walau ada bug di kode):
 *   - satu nomor HP hanya boleh punya satu antrean aktif
 *   - satu nomor HP hanya boleh punya satu booking aktif per hari (tanggal WIB)
 *   - satu meja (meja utama) hanya boleh punya satu kunjungan aktif
 *   - nomor antrean tidak kembar dalam satu hari
 *
 * Yang dijaga KODE backend:
 *   - meja tambahan saat gabung meja: dicek lewat tables.status di dalam transaksi (SELECT ... FOR UPDATE)
 *   - nomor antrean berikutnya = nomor terbesar hari itu + 1 (kalau bentrok, unique index menolak lalu dicoba lagi)
 *   - aturan booking yang bergantung settings (hari biasa, jam, kuota, 6 jam, 14 hari)
 */
import { daftarPilihan, pasangTriggerUpdatedAt } from '../migration-helpers.js';

const STATUS_BOOKING = ['aktif', 'hadir', 'batal_otomatis', 'dibatalkan'];
const STATUS_ANTREAN = ['menunggu', 'dipanggil', 'duduk', 'hadir_sebagian', 'dilewati', 'batal'];
const STATUS_ANTREAN_AKTIF = ['menunggu', 'dipanggil', 'hadir_sebagian'];
const SUMBER_ANTREAN = ['walk_in', 'booking'];
const STATUS_KUNJUNGAN = ['aktif', 'selesai'];

// Nomor HP disimpan 62..., total 10-15 angka
const CEK_NO_HP = "no_hp ~ '^62[0-9]{8,13}$'";
// Tanggal menurut WIB dari sebuah waktu
const TANGGAL_WIB = (kolom) => `((${kolom} AT TIME ZONE 'Asia/Jakarta')::date)`;

export async function up(knex) {
  // 4. bookings: booking tempat (fitur tambahan). Tidak mengunci meja tertentu
  await knex.schema.createTable('bookings', (t) => {
    t.specificType('id', 'BIGINT GENERATED ALWAYS AS IDENTITY').primary();
    t.string('kode', 10).notNullable().unique();
    t.text('token').notNullable().unique();
    t.string('nama', 100).notNullable();
    t.string('no_hp', 20).notNullable();
    t.integer('jumlah_orang').notNullable();
    t.timestamp('waktu_booking', { useTz: true }).notNullable();
    t.text('catatan');
    t.text('status').notNullable().defaultTo('aktif');
    t.bigInteger('dibuat_oleh').references('id').inTable('users').onDelete('SET NULL');
    t.timestamp('waktu_hadir', { useTz: true });
    t.timestamp('waktu_batal', { useTz: true });
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    // Dipakai daftar booking per hari dan pengecek batal otomatis
    t.index(['waktu_booking'], 'bookings_waktu_booking_index');

    t.check(`status IN (${daftarPilihan(STATUS_BOOKING)})`, [], 'bookings_status_check');
    t.check(CEK_NO_HP, [], 'bookings_no_hp_check');
    t.check('jumlah_orang BETWEEN 1 AND 30', [], 'bookings_jumlah_orang_check');
    t.check("kode ~ '^BK-[0-9A-Z]{4,7}$'", [], 'bookings_kode_check');
    t.check('length(token) >= 16', [], 'bookings_token_check');
    t.check('length(trim(nama)) > 0', [], 'bookings_nama_check');
    t.check('catatan IS NULL OR char_length(catatan) <= 200', [], 'bookings_catatan_check');
    // Waktu wajib terisi sesuai status
    t.check("status <> 'hadir' OR waktu_hadir IS NOT NULL", [], 'bookings_waktu_hadir_check');
    t.check(
      "status NOT IN ('batal_otomatis', 'dibatalkan') OR waktu_batal IS NOT NULL",
      [],
      'bookings_waktu_batal_check',
    );
  });
  await pasangTriggerUpdatedAt(knex, 'bookings');
  // Satu nomor HP hanya satu booking AKTIF per hari (tanggal WIB)
  await knex.raw(`
    CREATE UNIQUE INDEX bookings_no_hp_aktif_per_hari_unique
    ON bookings (no_hp, ${TANGGAL_WIB('waktu_booking')})
    WHERE status = 'aktif'
  `);

  // 3. queue_entries: waiting list saat restoran penuh
  await knex.schema.createTable('queue_entries', (t) => {
    t.specificType('id', 'BIGINT GENERATED ALWAYS AS IDENTITY').primary();
    // Nomor antrean diulang setiap hari (tanggal WIB)
    t.date('tanggal').notNullable().defaultTo(knex.raw(TANGGAL_WIB('now()')));
    t.integer('nomor').notNullable();
    t.string('nama', 100).notNullable();
    t.string('no_hp', 20).notNullable();
    t.integer('jumlah_orang').notNullable();
    t.text('sumber').notNullable().defaultTo('walk_in');
    // Satu booking paling banyak masuk antrean satu kali
    t.bigInteger('booking_id').unique().references('id').inTable('bookings').onDelete('RESTRICT');
    t.bigInteger('didaftarkan_oleh').references('id').inTable('users').onDelete('SET NULL');
    t.text('status').notNullable().defaultTo('menunggu');
    t.integer('jumlah_hadir');
    t.text('token').notNullable().unique();
    t.integer('estimasi_menit');
    t.integer('estimasi_min');
    t.integer('estimasi_max');
    t.timestamp('waktu_daftar', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('waktu_dipanggil', { useTz: true });
    t.timestamp('waktu_duduk', { useTz: true });
    t.timestamp('waktu_selesai', { useTz: true });
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    // Tidak ada nomor ganda dalam satu hari (index ini juga dipakai untuk daftar antrean hari ini)
    t.unique(['tanggal', 'nomor'], { indexName: 'queue_entries_tanggal_nomor_unique' });

    t.check(`status IN (${daftarPilihan(STATUS_ANTREAN)})`, [], 'queue_entries_status_check');
    t.check(`sumber IN (${daftarPilihan(SUMBER_ANTREAN)})`, [], 'queue_entries_sumber_check');
    // sumber 'booking' <-> booking_id terisi
    t.check("(sumber = 'booking') = (booking_id IS NOT NULL)", [], 'queue_entries_sumber_booking_check');
    t.check(CEK_NO_HP, [], 'queue_entries_no_hp_check');
    t.check('nomor > 0', [], 'queue_entries_nomor_check');
    t.check('jumlah_orang BETWEEN 1 AND 30', [], 'queue_entries_jumlah_orang_check');
    // Yang hadir tidak boleh lebih banyak dari yang didaftarkan (<= agar hadir_sebagian -> duduk tetap aman)
    t.check(
      'jumlah_hadir IS NULL OR (jumlah_hadir BETWEEN 1 AND 30 AND jumlah_hadir <= jumlah_orang)',
      [],
      'queue_entries_jumlah_hadir_check',
    );
    t.check('length(token) >= 16', [], 'queue_entries_token_check');
    t.check('length(trim(nama)) > 0', [], 'queue_entries_nama_check');
    // Estimasi (dari AI atau hitungan cadangan): semua >= 0, rentang berpasangan, min <= menit <= max
    t.check(
      'estimasi_menit IS NULL OR estimasi_menit >= 0',
      [],
      'queue_entries_estimasi_menit_check',
    );
    t.check('(estimasi_min IS NULL) = (estimasi_max IS NULL)', [], 'queue_entries_estimasi_pasangan_check');
    t.check(
      'estimasi_min IS NULL OR (estimasi_min >= 0 AND estimasi_min <= estimasi_max)',
      [],
      'queue_entries_estimasi_rentang_check',
    );
    t.check(
      'estimasi_menit IS NULL OR estimasi_min IS NULL OR estimasi_menit BETWEEN estimasi_min AND estimasi_max',
      [],
      'queue_entries_estimasi_dalam_rentang_check',
    );
    // Waktu wajib terisi sesuai status. duduk/hadir_sebagian/dilewati hanya bisa dicapai dari dipanggil
    t.check(
      "status NOT IN ('dipanggil', 'duduk', 'hadir_sebagian', 'dilewati') OR waktu_dipanggil IS NOT NULL",
      [],
      'queue_entries_waktu_dipanggil_check',
    );
    t.check(
      "status NOT IN ('duduk', 'hadir_sebagian') OR waktu_duduk IS NOT NULL",
      [],
      'queue_entries_waktu_duduk_check',
    );
    t.check(
      "status NOT IN ('dilewati', 'batal') OR waktu_selesai IS NOT NULL",
      [],
      'queue_entries_waktu_selesai_check',
    );
    t.check("status <> 'hadir_sebagian' OR jumlah_hadir IS NOT NULL", [], 'queue_entries_hadir_sebagian_check');
  });
  await pasangTriggerUpdatedAt(knex, 'queue_entries');
  // Satu nomor HP hanya satu antrean AKTIF
  await knex.raw(`
    CREATE UNIQUE INDEX queue_entries_no_hp_aktif_unique
    ON queue_entries (no_hp)
    WHERE status IN (${daftarPilihan(STATUS_ANTREAN_AKTIF)})
  `);

  // 7. dining_sessions: satu grup di meja, dari duduk sampai pergi (penghubung utama)
  await knex.schema.createTable('dining_sessions', (t) => {
    t.specificType('id', 'BIGINT GENERATED ALWAYS AS IDENTITY').primary();
    // Meja utama (kalau gabung meja, meja tambahan menunjuk ke sini lewat tables.gabung_dengan)
    t.bigInteger('table_id').notNullable().references('id').inTable('tables').onDelete('RESTRICT');
    t.bigInteger('queue_entry_id').unique().references('id').inTable('queue_entries').onDelete('RESTRICT');
    t.bigInteger('booking_id').unique().references('id').inTable('bookings').onDelete('RESTRICT');
    t.integer('jumlah_orang').notNullable();
    t.text('status').notNullable().defaultTo('aktif');
    t.text('token').notNullable().unique();
    t.bigInteger('didudukkan_oleh').references('id').inTable('users').onDelete('SET NULL');
    t.timestamp('waktu_duduk', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('waktu_selesai', { useTz: true });
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    t.check(`status IN (${daftarPilihan(STATUS_KUNJUNGAN)})`, [], 'dining_sessions_status_check');
    t.check('jumlah_orang BETWEEN 1 AND 30', [], 'dining_sessions_jumlah_orang_check');
    t.check('length(token) >= 16', [], 'dining_sessions_token_check');
    // Dari antrean ATAU dari booking, tidak boleh dua-duanya
    t.check('queue_entry_id IS NULL OR booking_id IS NULL', [], 'dining_sessions_asal_check');
    // waktu_selesai terisi tepat saat status selesai, dan tidak sebelum waktu duduk
    t.check(
      "(status = 'selesai') = (waktu_selesai IS NOT NULL)",
      [],
      'dining_sessions_waktu_selesai_check',
    );
    t.check(
      'waktu_selesai IS NULL OR waktu_selesai >= waktu_duduk',
      [],
      'dining_sessions_urutan_waktu_check',
    );
  });
  await pasangTriggerUpdatedAt(knex, 'dining_sessions');
  // Satu meja hanya satu kunjungan AKTIF (mencegah penempatan ganda)
  await knex.raw(`
    CREATE UNIQUE INDEX dining_sessions_table_aktif_unique
    ON dining_sessions (table_id)
    WHERE status = 'aktif'
  `);
}

export async function down(knex) {
  // Kebalikan dari up(), urutan terbalik. Index ikut terhapus bersama tabelnya
  await knex.schema.dropTable('dining_sessions');
  await knex.schema.dropTable('queue_entries');
  await knex.schema.dropTable('bookings');
}
