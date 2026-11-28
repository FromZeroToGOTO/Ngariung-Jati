/**
 * Logika login staf (kontrak API kelompok A).
 *   - login(): cocokkan username + password, lalu buat tiket JWT
 *   - periksaToken(): pastikan tiket asli, belum kedaluwarsa, dan akunnya masih aktif
 */
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { db } from '../db/knex.js';
import { env } from '../config/env.js';
import { HttpError } from '../utils/http-error.js';

const ALGORITMA = 'HS256';
const PESAN_LOGIN_GAGAL = 'Username atau password salah';

// Hash palsu: dipakai saat username tidak ada, supaya waktu jawaban tetap sama dengan
// "password salah" (bcrypt tetap bekerja). Tanpa ini, username yang tidak ada bisa ditebak dari kecepatan jawaban.
const HASH_PALSU = bcrypt.hashSync('hash-palsu-untuk-menyamakan-waktu', 10);

/** Data user yang aman dikirim ke frontend (tanpa password_hash, aktif, dan kolom waktu) */
const userPublik = ({ id, nama, username, peran }) => ({ id, nama, username, peran });

/**
 * Login staf. Melempar HttpError:
 *   401 jika username tidak ada ATAU password salah (pesan sengaja sama)
 *   403 jika password benar tetapi akun dinonaktifkan
 */
export const login = async ({ username, password }) => {
  const user = await db('users').where({ username }).first();
  const cocok = await bcrypt.compare(password, user?.password_hash ?? HASH_PALSU);

  if (!user || !cocok) throw HttpError.unauthorized(PESAN_LOGIN_GAGAL);
  if (!user.aktif) throw HttpError.forbidden('Akun Anda dinonaktifkan, hubungi manager');

  // Isi tiket hanya id (sub) dan peran. Tidak ada data rahasia, karena isi JWT bisa dibaca siapa pun
  const token = jwt.sign({ peran: user.peran }, env.jwtSecret, {
    algorithm: ALGORITMA,
    subject: String(user.id),
    expiresIn: env.jwtExpiresIn,
  });
  const { iat, exp } = jwt.decode(token);

  return { token, expires_in: exp - iat, user: userPublik(user) };
};

/**
 * Periksa tiket dari header Authorization. Mengembalikan data user terbaru dari database,
 * jadi akun yang baru dinonaktifkan (atau perannya diubah manager) langsung berlaku.
 * Melempar HttpError 401 kalau tiket palsu, kedaluwarsa, atau akunnya tidak aktif lagi.
 */
export const periksaToken = async (token) => {
  let isi;
  try {
    isi = jwt.verify(token, env.jwtSecret, { algorithms: [ALGORITMA] });
  } catch {
    throw HttpError.unauthorized();
  }
  // Tiket dari login selalu punya exp (12 jam). Tiket tanpa exp berlaku selamanya, jadi ditolak
  // (sama seperti sambungan Socket.IO di realtime/socket.js)
  if (typeof isi.exp !== 'number') throw HttpError.unauthorized();

  const id = Number(isi.sub);
  if (!Number.isSafeInteger(id) || id <= 0) throw HttpError.unauthorized();

  const user = await db('users').where({ id }).first();
  if (!user || !user.aktif) throw HttpError.unauthorized();

  return userPublik(user);
};
