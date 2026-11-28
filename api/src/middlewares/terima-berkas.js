/**
 * Menerima SATU berkas dari form upload (multipart/form-data), disimpan di memori (tidak ke disk).
 *
 * Pemakaian: router.post('/upload', aksesStaf(), terimaBerkas({ field: 'berkas', maksByte, ekstensi: ['.csv'] }), handler)
 * Pasang SETELAH cek login, supaya berkas dari orang yang tidak berhak tidak dibaca sama sekali.
 *
 * Hasil: req.file = { originalname, buffer, size, ... }
 * Error -> 400 (tidak ada berkas / field salah / form rusak), 413 (terlalu besar), 415 (bukan .csv)
 */
import multer from 'multer';
import { HttpError } from '../utils/http-error.js';

export const terimaBerkas = ({ field, maksByte, ekstensi }) => {
  const batasMb = Math.round(maksByte / (1024 * 1024));
  const unggah = multer({
    storage: multer.memoryStorage(),
    // Hanya satu berkas dan beberapa isian teks kecil, supaya form aneh tidak memakan memori
    limits: { fileSize: maksByte, files: 1, fields: 10, fieldSize: 1024, parts: 12 },
  }).single(field);

  return (req, res, next) => {
    if (!req.is('multipart/form-data')) {
      return next(HttpError.badRequest(`Kirim berkas lewat form upload (multipart/form-data) di field "${field}"`));
    }
    return unggah(req, res, (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') return next(new HttpError(413, `Berkas melebihi ${batasMb} MB`));
        if (err.code === 'LIMIT_UNEXPECTED_FILE') {
          return next(HttpError.badRequest(`Kirim tepat satu berkas di field "${field}"`));
        }
        return next(HttpError.badRequest('Form upload tidak valid'));
      }
      if (!req.file) return next(HttpError.badRequest(`Berkas wajib dikirim di field "${field}"`));
      const nama = req.file.originalname.toLowerCase();
      if (!ekstensi.some((e) => nama.endsWith(e))) {
        return next(new HttpError(415, `Berkas harus berformat ${ekstensi.join(' atau ')}`));
      }
      if (req.file.size === 0) return next(HttpError.badRequest('Berkas kosong'));
      return next();
    });
  };
};
