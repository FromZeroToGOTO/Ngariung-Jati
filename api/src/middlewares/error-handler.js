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

  if (err instanceof HttpError) {
    const body = { status: 'fail', message: err.message };
    if (err.details) body.errors = err.details;
    return res.status(err.statusCode).json(body);
  }

  // Error tak terduga: jangan bocorkan detail ke klien
  if (!env.isTest) console.error(err);
  return res.status(500).json({ status: 'error', message: 'Terjadi kesalahan pada server' });
};
