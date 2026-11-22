/**
 * Kelompok A: login staf (docs/kontrak-api.md).
 *   POST /api/v1/auth/login  publik
 *   GET  /api/v1/auth/me     semua staf (wajib login)
 */
import { Router } from 'express';
import Joi from 'joi';
import { validate } from '../middlewares/validate.js';
import { wajibLogin } from '../middlewares/wajib-login.js';
import { mulaiPercobaanLogin } from '../middlewares/batas-login.js';
import { login } from '../services/auth.service.js';

const router = Router();

const skemaLogin = Joi.object({
  // Huruf besar diubah ke kecil: "Waiters1" = "waiters1"
  username: Joi.string().trim().lowercase().min(3).max(50).required(),
  password: Joi.string().min(6).max(100).required(),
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

router.get('/me', wajibLogin, (req, res) => {
  res.status(200).json({ status: 'success', data: { user: req.user } });
});

export default router;
