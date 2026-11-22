/**
 * Migration 001: tabel `users` (akun staf) dan `settings` (pengaturan).
 * Acuan: docs/skema-database.md bagian 1 dan 13.
 *
 * Juga membuat fungsi `set_updated_at()` yang dipakai ulang oleh migration berikutnya:
 * setiap kali satu baris di-UPDATE, kolom `updated_at` otomatis diisi waktu sekarang.
 */

import { daftarPilihan, pasangTriggerUpdatedAt } from '../migration-helpers.js';

const PERAN = ['penerima_tamu', 'waiters', 'dapur', 'kasir', 'manager'];

export async function up(knex) {
  // Fungsi bersama untuk mengisi updated_at otomatis
  await knex.raw(`
    CREATE FUNCTION set_updated_at() RETURNS trigger AS $$
    BEGIN
      NEW.updated_at = now();
      RETURN NEW;
    END;
    $$ LANGUAGE plpgsql
  `);

  // 1. users: akun staf (pelanggan tidak punya akun)
  await knex.schema.createTable('users', (t) => {
    t.specificType('id', 'BIGINT GENERATED ALWAYS AS IDENTITY').primary();
    t.string('nama', 100).notNullable();
    t.string('username', 50).notNullable().unique();
    t.text('password_hash').notNullable();
    t.text('peran').notNullable();
    t.boolean('aktif').notNullable().defaultTo(true);
    t.timestamp('created_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());

    t.check(`peran IN (${daftarPilihan(PERAN)})`, [], 'users_peran_check');
    // Username disimpan huruf kecil dan minimal 3 karakter
    t.check('username = lower(username) AND length(username) >= 3', [], 'users_username_check');
    t.check("length(trim(nama)) > 0", [], 'users_nama_check');
  });
  await pasangTriggerUpdatedAt(knex, 'users');

  // 13. settings: pasangan kunci -> nilai, bisa diubah manager tanpa ubah kode
  await knex.schema.createTable('settings', (t) => {
    t.string('kunci', 100).primary();
    t.jsonb('nilai').notNullable();
    t.text('deskripsi').notNullable();
    t.bigInteger('diubah_oleh').references('id').inTable('users').onDelete('SET NULL');
    t.timestamp('updated_at', { useTz: true }).notNullable().defaultTo(knex.fn.now());
  });
  await pasangTriggerUpdatedAt(knex, 'settings');
}

export async function down(knex) {
  // Kebalikan dari up(), urutan terbalik
  await knex.schema.dropTable('settings');
  await knex.schema.dropTable('users');
  await knex.raw('DROP FUNCTION set_updated_at()');
}
