/**
 * Reset email MFA darurat dari server (9 Des 2026): manager tidak bisa lagi membuka email akunnya
 * (email hilang / salah ketik saat login pertama), jadi kode masuk dan tautan lupa password tidak pernah sampai.
 *
 *   npm run mfa:reset -- <username>
 *
 * Hanya bisa dijalankan oleh orang yang punya akses ke server/database. Email, kode yang belum dipakai, dan
 * perangkat yang diingat dihapus; login berikutnya akun itu mengisi email baru (lalu memasukkan kode ke email itu).
 */
import pg from 'pg';

const username = process.argv[2]?.trim().toLowerCase();
if (!username) {
  console.error('Pemakaian: npm run mfa:reset -- <username>');
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL belum diisi (di laptop dibaca dari api/.env; di server jalankan di dalam container API)');
  process.exit(1);
}

const klien = new pg.Client({ connectionString: process.env.DATABASE_URL });
await klien.connect();
try {
  await klien.query('BEGIN');
  const { rows } = await klien.query('SELECT id, peran FROM users WHERE username = $1 FOR UPDATE', [username]);
  if (rows.length === 0) throw new Error(`Akun "${username}" tidak ditemukan`);
  const [user] = rows;
  await klien.query('DELETE FROM mfa_perangkat WHERE user_id = $1', [user.id]);
  await klien.query('DELETE FROM kode_email WHERE user_id = $1 AND dipakai_pada IS NULL', [user.id]);
  await klien.query('UPDATE users SET email = NULL WHERE id = $1', [user.id]);
  await klien.query('COMMIT');
  console.log(`Email "${username}" (${user.peran}) direset. Login berikutnya akan meminta email baru.`);
} catch (err) {
  await klien.query('ROLLBACK');
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await klien.end();
}
