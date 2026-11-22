/**
 * Penjaga PERAN (langkah 8): sudah login, tetapi apakah perannya boleh memakai endpoint ini?
 * Gagal -> 403 "Anda tidak memiliki akses ke fitur ini" (kontrak API, aturan umum).
 *
 * Aturan tim: manager boleh memakai SEMUA endpoint staf, jadi tidak perlu ditulis di daftar.
 * Peran diambil dari req.user yang dibaca ulang dari database oleh wajibLogin, jadi kalau manager
 * mengubah peran seseorang, aksesnya langsung ikut berubah tanpa menunggu tiket kedaluwarsa.
 *
 * Pemakaian di route (sudah termasuk cek login):
 *   router.get('/', aksesStaf('penerima_tamu', 'waiters'), handler)   // penerima tamu, waiters, manager
 *   router.get('/', aksesStaf(), handler)                              // manager saja
 */
import { HttpError } from '../utils/http-error.js';
import { wajibLogin } from './wajib-login.js';

const SEMUA_PERAN = ['penerima_tamu', 'waiters', 'dapur', 'kasir', 'manager'];

export const izinkanPeran = (...peranDiizinkan) => {
  // Cegah salah ketik nama peran saat menulis route (misalnya 'waiter' tanpa s)
  const salah = peranDiizinkan.filter((p) => !SEMUA_PERAN.includes(p));
  if (salah.length > 0) throw new Error(`Peran tidak dikenal di izinkanPeran: ${salah.join(', ')}`);

  return (req, _res, next) => {
    // Pengaman kalau penjaga ini dipasang tanpa wajibLogin di depannya
    if (!req.user) return next(HttpError.unauthorized());

    const { peran } = req.user;
    if (peran === 'manager' || peranDiizinkan.includes(peran)) return next();
    return next(HttpError.forbidden());
  };
};

/** Dua penjaga sekaligus, berurutan: wajib login (401) lalu cek peran (403) */
export const aksesStaf = (...peranDiizinkan) => [wajibLogin, izinkanPeran(...peranDiizinkan)];
