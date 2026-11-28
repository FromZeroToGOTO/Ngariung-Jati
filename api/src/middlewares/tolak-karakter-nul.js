/**
 * Tolak karakter NUL (\u0000) di alamat dan isi JSON, untuk SEMUA endpoint sekaligus.
 *
 * PostgreSQL tidak bisa menyimpan atau mencari teks yang berisi NUL, jadi tanpa penjaga ini
 * kiriman seperti `catatan: "a\u0000b"` atau `GET /public/menu?cari=%00` membuat server menjawab 500.
 * Teks normal dari keyboard tidak pernah berisi NUL, jadi tidak ada pengguna asli yang terganggu.
 *
 * Dipasang di app.js SETELAH express.json() dan SEBELUM semua route. Upload berkas (multipart) diperiksa
 * sendiri oleh endpoint-nya (lihat analitik.service.js).
 */
import { HttpError } from '../utils/http-error.js';

const PESAN = 'berisi karakter yang tidak didukung';

/** Cari teks berisi NUL di nilai JSON (nama kunci juga). Hasil: jalur field pertama yang kena, atau null */
const cariNul = (akar) => {
  // Tanpa rekursi: JSON yang sangat bertingkat tidak bisa membuat server kehabisan stack
  const tumpukan = [[akar, '']];
  while (tumpukan.length > 0) {
    const [nilai, jalur] = tumpukan.pop();
    if (typeof nilai === 'string') {
      if (nilai.includes('\u0000')) return jalur || 'body';
    } else if (nilai && typeof nilai === 'object') {
      for (const [kunci, isi] of Object.entries(nilai)) {
        const jalurAnak = jalur ? `${jalur}.${kunci}` : kunci;
        if (kunci.includes('\u0000')) return jalurAnak;
        tumpukan.push([isi, jalurAnak]);
      }
    }
  }
  return null;
};

export const tolakKarakterNul = (req, _res, next) => {
  // Alamat + query string: NUL selalu tertulis %00 (huruf besar/kecil sama saja)
  if (/%00/i.test(req.originalUrl)) {
    return next(HttpError.badRequest('Input tidak valid', [{ field: 'url', message: `Alamat ${PESAN}` }]));
  }
  const field = cariNul(req.body);
  if (field) {
    return next(HttpError.badRequest('Input tidak valid', [{ field, message: `${field} ${PESAN}` }]));
  }
  return next();
};
