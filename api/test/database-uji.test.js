/**
 * Tes pemilihan database untuk tes api (temuan S4, 30 Nov 2026): di laptop tes tidak boleh menyentuh database dev.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { URL_DB_UJI_BAWAAN, namaDatabase, urlDatabaseUji } from '../src/config/database-uji.js';

const URL_DEV = 'postgres://sumping:sumping@localhost:5434/sumping';

test('laptop: sumping_test, walau DATABASE_URL menunjuk database dev', () => {
  assert.equal(urlDatabaseUji({}), URL_DB_UJI_BAWAAN);
  assert.equal(urlDatabaseUji({ DATABASE_URL: URL_DEV }), URL_DB_UJI_BAWAAN);
  assert.equal(namaDatabase(URL_DB_UJI_BAWAAN), 'sumping_test');
});

test('TEST_DATABASE_URL dipakai bila diisi, tetapi di laptop wajib berakhiran _test', () => {
  const lain = 'postgres://u:p@db:5432/proyek_test';
  assert.equal(urlDatabaseUji({ TEST_DATABASE_URL: lain }), lain);
  assert.throws(() => urlDatabaseUji({ TEST_DATABASE_URL: URL_DEV }), /berakhiran _test, bukan "sumping"/);
  assert.throws(() => urlDatabaseUji({ TEST_DATABASE_URL: 'bukan url' }), /berakhiran _test/);
});

test('CI memakai DATABASE_URL milik workflow (database baru khusus tes)', () => {
  assert.equal(urlDatabaseUji({ CI: 'true', DATABASE_URL: URL_DEV }), URL_DEV);
  assert.equal(urlDatabaseUji({ CI: 'true' }), URL_DB_UJI_BAWAAN, 'tanpa DATABASE_URL tetap sumping_test');
});

test('env.js mode tes memakai database tes, bukan DATABASE_URL dev', () => {
  // Node baru dengan environment laptop (tanpa CI), karena env.js dibaca sekali saat dimuat
  const hasil = spawnSync(
    process.execPath,
    ['--input-type=module', '-e', "const { env } = await import('./src/config/env.js'); console.log(env.databaseUrl);"],
    { env: { PATH: process.env.PATH, NODE_ENV: 'test', DATABASE_URL: URL_DEV }, encoding: 'utf8' },
  );
  assert.equal(hasil.status, 0, hasil.stderr);
  assert.equal(hasil.stdout.trim(), URL_DB_UJI_BAWAAN);
});
