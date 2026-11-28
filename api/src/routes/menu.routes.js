/**
 * Kelompok E: menu (docs/kontrak-api.md), dan rekomendasi menu (kelompok F).
 * Router ini diekspor dalam beberapa bagian supaya dipasang di alamat masing-masing (routes/index.js):
 *   menuPublik     GET   /api/v1/public/menu?kategori=&cari=&tag=                publik
 *   rekomendasi    POST  /api/v1/public/recommendations                          publik (20 kali / menit)
 *   menuStaf       GET   /api/v1/menu?kategori=&cari=&tag=&aktif=semua           semua staf
 *                  PATCH /api/v1/menu/:id/availability { tersedia }              waiters, dapur, manager
 *   varianStaf     PATCH /api/v1/menu-variants/:id/availability { tersedia }     waiters, dapur, manager
 */
import { Router } from 'express';
import Joi from 'joi';
import { aksesStaf } from '../middlewares/izinkan-peran.js';
import { validate } from '../middlewares/validate.js';
import { batasPermintaan } from '../middlewares/batas-permintaan.js';
import {
  KATEGORI,
  daftarMenu,
  rekomendasiMenu,
  ubahKetersediaanMenu,
  ubahKetersediaanVarian,
} from '../services/menu.service.js';

// ?tag=ayam,pedas -> ['ayam', 'pedas'] (menu harus punya semua tag itu)
const skemaTag = Joi.string()
  .trim()
  .max(200)
  .custom((nilai) => nilai.split(',').map((t) => t.trim()).filter(Boolean));

const skemaFilter = {
  kategori: Joi.string().valid(...KATEGORI.map((k) => k.kategori)),
  cari: Joi.string().trim().max(100).allow(''),
  tag: skemaTag,
};

const skemaId = Joi.object({ id: Joi.number().integer().positive().required() });
const skemaKetersediaan = Joi.object({ tersedia: Joi.boolean().strict().required() });
const aksesHabis = aksesStaf('waiters', 'dapur');

// ---------- Publik ----------
export const menuPublik = Router();
menuPublik.get('/', validate({ query: Joi.object(skemaFilter) }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await daftarMenu(req.validatedQuery) });
});

export const rekomendasi = Router();
const batasRekomendasi = batasPermintaan({ nama: 'rekomendasi', maks: 20, jendelaMs: 60 * 1000 });
rekomendasi.post(
  '/',
  validate({
    body: Joi.object({
      jumlah_orang: Joi.number().integer().min(1).max(30),
      keranjang: Joi.array().items(Joi.number().integer().positive()).max(50).default([]),
      preferensi: Joi.array().items(Joi.string().trim().max(30)).max(10).default([]),
      budget_per_orang: Joi.number().integer().min(1000).max(10_000_000),
    }),
  }),
  batasRekomendasi,
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await rekomendasiMenu(req.body) });
  },
);

// ---------- Staf ----------
export const menuStaf = Router();
menuStaf.get(
  '/',
  aksesStaf('penerima_tamu', 'waiters', 'dapur', 'kasir'),
  validate({ query: Joi.object({ ...skemaFilter, aktif: Joi.string().valid('semua') }) }),
  async (req, res) => {
    const { aktif, ...filter } = req.validatedQuery;
    res.status(200).json({ status: 'success', data: await daftarMenu({ ...filter, staf: true, semua: aktif === 'semua' }) });
  },
);
menuStaf.patch(
  '/:id/availability',
  aksesHabis,
  validate({ params: skemaId, body: skemaKetersediaan }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await ubahKetersediaanMenu(req.params.id, req.body.tersedia) });
  },
);

export const varianStaf = Router();
varianStaf.patch(
  '/:id/availability',
  aksesHabis,
  validate({ params: skemaId, body: skemaKetersediaan }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await ubahKetersediaanVarian(req.params.id, req.body.tersedia) });
  },
);
