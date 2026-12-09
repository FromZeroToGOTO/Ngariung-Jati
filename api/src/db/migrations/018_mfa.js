/**
 * Migration 018: MFA lewat email dan lupa password untuk manager dan kasir (keputusan Juanda 9 Des 2026).
 * Acuan: docs/skema-database.md bagian `users`, `kode_email`, `mfa_perangkat`; docs/kontrak-api.md kelompok A.
 *
 *   - Manager: kode 6 digit ke email setiap login; tiket berlaku 1 jam
 *   - Kasir: kode sekali per shift; perangkat diingat 12 jam
 *   - Lupa password: tautan reset ke email (30 menit, sekali pakai)
 *   - Peran lain tidak memakai email/MFA
 *
 * Kolom baru di `users`:
 *   email                 hanya manager/kasir; unik (huruf kecil). Diisi staf sendiri saat login pertama dan baru
 *                         tersimpan setelah kode yang dikirim ke email itu benar (email pasti miliknya)
 *   password_diubah_pada  tiket akses yang dibuat sebelum waktu ini ditolak (reset password mengakhiri semua sesi)
 * Tabel baru:
 *   kode_email     kode MFA (hash, 5 menit, maks 5 percobaan) dan token reset password (hash, 30 menit)
 *   mfa_perangkat  perangkat kasir yang diingat (hash token, 12 jam)
 */
import { daftarPilihan } from '../migration-helpers.js';

const TUJUAN = ['mfa', 'reset_password'];

export async function up(knex) {
  await knex.schema.alterTable('users', (t) => {
    t.string('email', 254);
    t.timestamp('password_diubah_pada', { useTz: true });
    t.check('email IS NULL OR (email = lower(email) AND email LIKE \'%_@_%._%\')', [], 'users_email_check');
  });
  await knex.raw('CREATE UNIQUE INDEX users_email_unique ON users (email) WHERE email IS NOT NULL');

  await knex.schema.createTable('kode_email', (t) => {
    t.bigIncrements('id');
    t.bigInteger('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.text('tujuan').notNullable();
    t.string('kode_hash', 64).notNullable();
    // Login pertama: email tujuan kode, disimpan ke users.email setelah kode benar
    t.string('email', 254).notNullable();
    t.smallint('percobaan').notNullable().defaultTo(0);
    t.timestamp('kedaluwarsa', { useTz: true }).notNullable();
    t.timestamp('dipakai_pada', { useTz: true });
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.check(`tujuan IN (${daftarPilihan(TUJUAN)})`, [], 'kode_email_tujuan_check');
    t.index(['user_id', 'tujuan'], 'kode_email_user_tujuan_index');
  });
  await knex.raw('CREATE UNIQUE INDEX kode_email_kode_hash_reset_unique ON kode_email (kode_hash) WHERE tujuan = \'reset_password\'');

  await knex.schema.createTable('mfa_perangkat', (t) => {
    t.bigIncrements('id');
    t.bigInteger('user_id').notNullable().references('id').inTable('users').onDelete('CASCADE');
    t.string('token_hash', 64).notNullable().unique();
    t.timestamp('kedaluwarsa', { useTz: true }).notNullable();
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.index(['user_id'], 'mfa_perangkat_user_id_index');
  });
}

export async function down(knex) {
  await knex.schema.dropTable('mfa_perangkat');
  await knex.schema.dropTable('kode_email');
  await knex.raw('DROP INDEX IF EXISTS users_email_unique');
  await knex.schema.alterTable('users', (t) => {
    t.dropChecks(['users_email_check']);
    t.dropColumn('email');
    t.dropColumn('password_diubah_pada');
  });
}
