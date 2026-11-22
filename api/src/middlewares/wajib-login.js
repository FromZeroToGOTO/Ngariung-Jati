/**
 * Penjaga endpoint staf: wajib membawa tiket login yang sah.
 * Pemakaian: router.get('/x', wajibLogin, handler)  -> di handler tersedia req.user
 *
 * Header yang diharapkan: Authorization: Bearer <token>
 * Gagal -> 401 "Sesi login berakhir, silakan login kembali" (kontrak API, aturan umum).
 * Penjaga PERAN (403) ada di langkah 8.
 */
import { periksaToken } from '../services/auth.service.js';
import { HttpError } from '../utils/http-error.js';

export const wajibLogin = async (req, _res, next) => {
  const cocok = /^Bearer\s+(\S+)$/i.exec(req.get('authorization') ?? '');
  if (!cocok) return next(HttpError.unauthorized());

  req.user = await periksaToken(cocok[1]);
  return next();
};
