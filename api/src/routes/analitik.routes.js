/**
 * Kelompok K: analitik dari data penjualan lama (docs/kontrak-api.md). Semua untuk manager.
 *   POST /api/v1/analytics/upload        upload CSV penjualan, field form "berkas", maks 5 MB
 *   GET  /api/v1/analytics/uploads       daftar file yang pernah di-upload (terbaru dulu, per halaman)
 *   GET  /api/v1/analytics/uploads/:id   satu upload + rincian per tanggal (?dari=&sampai=&page=&limit=)
 */
import { Router } from 'express';
import Joi from 'joi';
import { aksesStaf } from '../middlewares/izinkan-peran.js';
import { terimaBerkas } from '../middlewares/terima-berkas.js';
import { validate } from '../middlewares/validate.js';
import { daftarUpload, MAKS_BYTE_BERKAS, rincianUpload, unggahAnalitik } from '../services/analitik.service.js';
import { HttpError } from '../utils/http-error.js';
import { skemaTanggal } from '../utils/tanggal.js';

const router = Router();

router.post(
  '/upload',
  aksesStaf(),
  terimaBerkas({ field: 'berkas', maksByte: MAKS_BYTE_BERKAS, ekstensi: ['.csv'] }),
  async (req, res) => {
    const data = await unggahAnalitik({ namaBerkas: req.file.originalname, isi: req.file.buffer, userId: req.user.id });
    res.status(201).json({ status: 'success', data });
  },
);

const skemaDaftar = Joi.object({
  page: Joi.number().integer().min(1).max(10000).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
});

router.get('/uploads', aksesStaf(), validate({ query: skemaDaftar }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await daftarUpload(req.validatedQuery) });
});

const skemaRincian = Joi.object({
  dari: skemaTanggal,
  sampai: skemaTanggal,
  page: Joi.number().integer().min(1).max(10000).default(1),
  limit: Joi.number().integer().min(1).max(366).default(30),
});

router.get(
  '/uploads/:id',
  aksesStaf(),
  validate({ params: Joi.object({ id: Joi.number().integer().positive().max(Number.MAX_SAFE_INTEGER).required() }), query: skemaRincian }),
  async (req, res) => {
    const q = req.validatedQuery;
    // Tanggal YYYY-MM-DD bisa dibandingkan sebagai teks
    if (q.dari && q.sampai && q.dari > q.sampai) {
      throw HttpError.badRequest('Input tidak valid', [{ field: 'dari', message: 'dari tidak boleh setelah sampai' }]);
    }
    res.status(200).json({ status: 'success', data: await rincianUpload(req.params.id, q) });
  },
);

export default router;
