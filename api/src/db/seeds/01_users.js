/**
 * Seed 01: 5 akun demo, satu untuk setiap peran.
 *
 * Password TIDAK ditulis di repo. Semua akun demo memakai password dari api/.env:
 *   SEED_DEMO_PASSWORD=...   (minimal 8 karakter)
 * Yang disimpan di database hanya hash bcrypt, bukan password aslinya.
 */
import bcrypt from 'bcryptjs';

const AKUN_DEMO = [
  { username: 'penerima1', nama: 'Demo Penerima Tamu', peran: 'penerima_tamu' },
  { username: 'waiters1', nama: 'Demo Waiters', peran: 'waiters' },
  { username: 'dapur1', nama: 'Demo Dapur', peran: 'dapur' },
  { username: 'kasir1', nama: 'Demo Kasir', peran: 'kasir' },
  { username: 'manager1', nama: 'Demo Manager', peran: 'manager' },
];

/** Ambil password demo dari .env, atau gagal dengan pesan jelas. Juga dipanggil 00_kosongkan.js SEBELUM menghapus data */
export const ambilPasswordDemo = () => {
  const password = process.env.SEED_DEMO_PASSWORD;
  if (!password || password.length < 8) {
    throw new Error(
      'SEED_DEMO_PASSWORD belum diisi atau kurang dari 8 karakter. Isi dulu di api/.env (lihat api/.env.example).',
    );
  }
  return password;
};

export async function seed(knex) {
  const password = ambilPasswordDemo();

  // Cost 10 = cukup aman dan tetap cepat. Satu hash dipakai bersama karena password kelima akun sama
  const passwordHash = await bcrypt.hash(password, 10);

  await knex('users').insert(
    AKUN_DEMO.map((akun) => ({ ...akun, password_hash: passwordHash })),
  );
}
