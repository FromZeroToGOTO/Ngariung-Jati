/**
 * Kelompok I: ulasan menu untuk manager (docs/kontrak-api.md).
 *   GET   /api/v1/menu-reviews              daftar + ringkasan per menu (manager)
 *   PATCH /api/v1/menu-reviews/:id/hidden   sembunyikan / tampilkan lagi satu ulasan (manager)
 * Ulasan dikirim pelanggan lewat POST /public/sessions/:token/menu-reviews (pemesanan-publik.routes.js).
 */
import { Router } from 'express';
import Joi from 'joi';
import { aksesStaf } from '../middlewares/izinkan-peran.js';
import { validate } from '../middlewares/validate.js';
import { daftarUlasanManager, FILTER_SENTIMEN_ULASAN, FILTER_TAMPIL, ubahTampilUlasan } from '../services/ulasan-menu.service.js';
import { skemaTanggal } from '../utils/tanggal.js';
import { bacaPeriode } from './survei.routes.js';

const skemaDaftar = Joi.object({
  dari: skemaTanggal,
  sampai: skemaTanggal,
  menu_item_id: Joi.number().integer().positive(),
  rating: Joi.number().integer().min(1).max(5),
  sentimen: Joi.string().valid(...FILTER_SENTIMEN_ULASAN),
  tampil: Joi.string().valid(...FILTER_TAMPIL).default('semua'),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
});

const skemaId = Joi.object({ id: Joi.number().integer().positive().required() });
const skemaTampil = Joi.object({ disembunyikan: Joi.boolean().strict().required() });

export const ulasanMenuRoutes = Router();

ulasanMenuRoutes.get('/', aksesStaf(), validate({ query: skemaDaftar }), async (req, res) => {
  const q = req.validatedQuery;
  res.status(200).json({ status: 'success', data: await daftarUlasanManager({ ...q, ...bacaPeriode(q) }) });
});

ulasanMenuRoutes.patch('/:id/hidden', aksesStaf(), validate({ params: skemaId, body: skemaTampil }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await ubahTampilUlasan(req.params.id, req.body.disembunyikan) });
});
