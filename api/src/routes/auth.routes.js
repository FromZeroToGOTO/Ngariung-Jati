/**
 * Kelompok A: login staf (docs/kontrak-api.md).
 *   POST /api/v1/auth/login               publik. Manager/kasir mendapat tiket_mfa + kode ke email, bukan tiket akses
 *   POST /api/v1/auth/mfa/send            publik (membawa tiket_mfa): kirim ulang kode; login pertama mengisi email
 *   POST /api/v1/auth/mfa/verify          publik (membawa tiket_mfa): kode 6 digit dari email -> tiket akses
 *   POST /api/v1/auth/password/forgot     publik: tautan reset password ke email manager/kasir
 *   POST /api/v1/auth/password/reset      publik (membawa token dari tautan): password baru
 *   POST /api/v1/auth/mfa/reset/:id       manager: hapus email kasir (login berikutnya mengisi email baru)
 *   POST /api/v1/auth/logout-device       semua staf: lupakan perangkat kasir yang diingat (selesai shift)
 *   GET  /api/v1/auth/me                  semua staf (wajib login)
 */
import { Router } from 'express';
import Joi from 'joi';
import jwt from 'jsonwebtoken';
import { validate } from '../middlewares/validate.js';
import { wajibLogin } from '../middlewares/wajib-login.js';
import { aksesStaf } from '../middlewares/izinkan-peran.js';
import { mulaiPercobaanLogin } from '../middlewares/batas-login.js';
import { batasPermintaan } from '../middlewares/batas-permintaan.js';
import {
  kirimKodeMfa,
  login,
  lupaPassword,
  lupakanPerangkat,
  resetMfa,
  resetPassword,
  verifikasiMfa,
} from '../services/auth.service.js';

const router = Router();

const SEPULUH_MENIT = 10 * 60 * 1000;
const LIMA_BELAS_MENIT = 15 * 60 * 1000;
const tokenPerangkat = Joi.string().max(200);
// ID staf, atau email untuk manager/kasir (sama-sama dirapikan: huruf kecil, tanpa spasi)
const username = Joi.string()
  .trim()
  .lowercase()
  .min(3)
  .max(254)
  .custom((v, h) => (!v.includes('@') && v.length > 50 ? h.error('string.max', { limit: 50 }) : v));
const tiketMfa = Joi.string().max(1000).required();

const skemaLogin = Joi.object({
  // Huruf besar diubah ke kecil: "Waiters1" = "waiters1"
  username: username.required(),
  password: Joi.string().min(6).max(100).required(),
  // Kasir: token perangkat yang diingat 12 jam (dari jawaban /auth/mfa/verify sebelumnya)
  perangkat_token: tokenPerangkat,
});

// Validasi dulu, supaya batas login memakai username yang sudah dirapikan (huruf kecil, tanpa spasi)
router.post('/login', validate({ body: skemaLogin }), async (req, res) => {
  const percobaan = mulaiPercobaanLogin(req); // 429 kalau sudah 5x gagal

  try {
    const hasil = await login(req.body);
    percobaan.berhasil();
    res.status(200).json({ status: 'success', data: hasil });
  } catch (err) {
    // Hanya username/password salah yang dihitung. Akun nonaktif (403) dan error server tidak dihitung
    if (err.statusCode === 401) percobaan.gagal();
    else percobaan.batal();
    throw err;
  }
});

/** Akun dibaca dari tiket_mfa tanpa verifikasi (hanya untuk menghitung batas); tiket palsu ditolak service */
const kunciAkunMfa = (req) => {
  const sub = typeof req.body?.tiket_mfa === 'string' ? jwt.decode(req.body.tiket_mfa)?.sub : undefined;
  return typeof sub === 'string' ? `akun:${sub}` : `ip:${req.ip}`;
};

// Kirim ulang kode: 5 kali per akun per 10 menit (email tidak dibanjiri)
const batasKirimKode = batasPermintaan({
  nama: 'mfa_send',
  maks: 5,
  jendelaMs: SEPULUH_MENIT,
  pesan: 'Terlalu sering meminta kode. Tunggu 10 menit',
  kunci: kunciAkunMfa,
});
// Setiap kode juga hanya boleh salah 5 kali (service); ini batas keseluruhan per akun
const batasKodeMfa = batasPermintaan({
  nama: 'mfa_verify',
  maks: 10,
  jendelaMs: SEPULUH_MENIT,
  pesan: 'Terlalu banyak kode salah. Tunggu 10 menit, lalu login lagi',
  kunci: kunciAkunMfa,
});

router.post(
  '/mfa/send',
  validate({ body: Joi.object({ tiket_mfa: tiketMfa, email: Joi.string().trim().lowercase().email().max(254) }) }),
  batasKirimKode,
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await kirimKodeMfa(req.body) });
  },
);

router.post(
  '/mfa/verify',
  validate({ body: Joi.object({ tiket_mfa: tiketMfa, kode: Joi.string().trim().min(6).max(10).required() }) }),
  batasKodeMfa,
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await verifikasiMfa(req.body) });
  },
);

// Lupa password: 3 kali per username + 10 kali per perangkat per 15 menit
const batasLupaAkun = batasPermintaan({
  nama: 'lupa_password_akun',
  maks: 3,
  jendelaMs: LIMA_BELAS_MENIT,
  pesan: 'Tautan reset sudah dikirim beberapa kali. Periksa email, atau tunggu 15 menit',
  kunci: (req) => req.body.username,
});
const batasLupaIp = batasPermintaan({ nama: 'lupa_password_ip', maks: 10, jendelaMs: LIMA_BELAS_MENIT });

router.post(
  '/password/forgot',
  validate({ body: Joi.object({ username: username.required() }) }),
  batasLupaIp,
  batasLupaAkun,
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await lupaPassword(req.body) });
  },
);

router.post(
  '/password/reset',
  validate({
    body: Joi.object({
      token: Joi.string().min(20).max(200).required(),
      password: Joi.string().min(8).max(100).required(),
    }),
  }),
  batasPermintaan({ nama: 'reset_password', maks: 10, jendelaMs: LIMA_BELAS_MENIT }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await resetPassword(req.body) });
  },
);

router.post(
  '/mfa/reset/:id',
  aksesStaf(),
  validate({ params: Joi.object({ id: Joi.number().integer().positive().required() }) }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await resetMfa(req.params.id, req.user) });
  },
);

router.post(
  '/logout-device',
  wajibLogin,
  validate({ body: Joi.object({ perangkat_token: tokenPerangkat.required() }) }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await lupakanPerangkat(req.user.id, req.body.perangkat_token) });
  },
);

router.get('/me', wajibLogin, (req, res) => {
  res.status(200).json({ status: 'success', data: { user: req.user } });
});

export default router;
