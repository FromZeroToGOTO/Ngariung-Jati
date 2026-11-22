import { HttpError } from '../utils/http-error.js';
import { env } from '../config/env.js';

export const notFoundHandler = (req, _res, next) => {
  next(HttpError.notFound(`Endpoint ${req.method} ${req.originalUrl} tidak ditemukan`));
};

// eslint-disable-next-line no-unused-vars
export const errorHandler = (err, _req, res, _next) => {
  // JSON body rusak
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ status: 'fail', message: 'Body JSON tidak valid' });
  }

  // Error 4xx lain dari body-parser (misalnya body terlalu besar), aman ditampilkan ke klien
  if (err.expose && err.status >= 400 && err.status < 500) {
    const pesan = {
      413: 'Data yang dikirim terlalu besar',
      415: 'Format data tidak didukung',
    };
    return res.status(err.status).json({ status: 'fail', message: pesan[err.status] ?? 'Permintaan tidak valid' });
  }

  if (err instanceof HttpError) {
    // 429: beri tahu klien berapa detik harus menunggu
    if (err.retryAfter) res.set('Retry-After', String(err.retryAfter));
    const body = { status: 'fail', message: err.message };
    if (err.details) body.errors = err.details;
    return res.status(err.statusCode).json(body);
  }

  // Error tak terduga: jangan bocorkan detail ke klien
  if (!env.isTest) console.error(err);
  return res.status(500).json({ status: 'error', message: 'Terjadi kesalahan pada server' });
};
