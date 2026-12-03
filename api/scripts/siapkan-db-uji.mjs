/**
 * Dijalankan otomatis sebelum `npm test` (script "pretest"). Temuan S4, 30 Nov 2026.
 *
 * Menyiapkan database khusus tes api (bawaan `sumping_test`, lihat src/config/database-uji.js) supaya tes tidak
 * menyentuh database dev: dibuat di server Postgres yang sama bila belum ada, lalu migrate sampai versi terbaru.
 * Di CI (CI=true) tidak melakukan apa-apa: workflow sudah membuat dan me-migrate database tesnya sendiri.
 */
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { namaDatabase, urlDatabaseUji } from '../src/config/database-uji.js';

if (process.env.CI) process.exit(0);

const folderApi = fileURLToPath(new URL('..', import.meta.url));

let url;
try {
  url = urlDatabaseUji();
} catch (err) {
  console.error(`[tes] ${err.message}`);
  process.exit(1);
}
const nama = namaDatabase(url);

// 1. Buat database lewat database bawaan Postgres ("postgres") di server yang sama, bila belum ada
const alamatServer = new URL(url);
alamatServer.pathname = '/postgres';
const klien = new pg.Client({ connectionString: alamatServer.toString() });
try {
  await klien.connect();
  const { rowCount } = await klien.query('SELECT 1 FROM pg_database WHERE datname = $1', [nama]);
  if (rowCount === 0) {
    await klien.query(`CREATE DATABASE ${klien.escapeIdentifier(nama)}`);
    console.log(`[tes] database ${nama} dibuat`);
  }
} catch (err) {
  // Koneksi ditolak (Docker mati) datang sebagai AggregateError tanpa message, hanya code ECONNREFUSED
  console.error(`[tes] database ${nama} gagal disiapkan: ${err.message || err.code || err}`);
  console.error('[tes] Pastikan database Docker menyala: docker compose up -d');
  process.exitCode = 1;
} finally {
  await klien.end().catch(() => {});
}
if (process.exitCode) process.exit(process.exitCode);

// 2. Migrate dengan knex CLI yang sama dengan `npm run migrate`; hanya alamat database-nya yang diganti
const hasil = spawnSync(process.execPath, ['./node_modules/knex/bin/cli.js', 'migrate:latest'], {
  cwd: folderApi,
  env: { ...process.env, DATABASE_URL: url },
  encoding: 'utf8',
});
if (hasil.status !== 0) {
  console.error(`[tes] migrate ${nama} gagal:\n${hasil.stdout}${hasil.stderr}`);
  process.exit(1);
}
if (!/Already up to date/i.test(hasil.stdout)) console.log(`[tes] migrate ${nama}: ${hasil.stdout.trim()}`);
