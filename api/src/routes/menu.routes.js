/**
 * Kelompok E: menu (docs/kontrak-api.md).
 *   GET   /api/v1/public/menu?kategori=&cari=&tag=      publik, hanya menu aktif
 *   GET   /api/v1/menu?kategori=&cari=&tag=&aktif=semua  semua staf (+ aktif, kelas_masak)
 *   PATCH /api/v1/menu/:id/availability                  waiters, dapur, manager (semua ukuran habis/ada)
 *   PATCH /api/v1/menu-variants/:id/availability         waiters, dapur, manager (satu ukuran habis/ada)
 */
import { Router } from 'express';
import Joi from 'joi';
import { aksesStaf } from '../middlewares/izinkan-peran.js';
import { validate } from '../middlewares/validate.js';
import {
  KATEGORI,
  daftarMenu,
  ubahKetersediaanMenu,
  ubahKetersediaanVarian,
} from '../services/menu.service.js';

const filterMenu = {
  kategori: Joi.string().valid(...KATEGORI.map((k) => k.kategori)),
  cari: Joi.string().trim().max(50).allow(''),
  tag: Joi.string().trim().max(30).pattern(/^[a-z0-9_]+$/),
};

const skemaId = Joi.object({ id: Joi.number().integer().positive().required() });
const skemaKetersediaan = Joi.object({ tersedia: Joi.boolean().required() });

export const menuPublikRoutes = Router();

menuPublikRoutes.get('/', validate({ query: Joi.object(filterMenu) }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await daftarMenu(req.validatedQuery) });
});

export const menuStafRoutes = Router();

menuStafRoutes.get(
  '/',
  aksesStaf('penerima_tamu', 'waiters', 'dapur', 'kasir'),
  validate({ query: Joi.object({ ...filterMenu, aktif: Joi.string().valid('semua') }) }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await daftarMenu(req.validatedQuery, { untukStaf: true }) });
  },
);

menuStafRoutes.patch(
  '/:id/availability',
  aksesStaf('waiters', 'dapur'),
  validate({ params: skemaId, body: skemaKetersediaan }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await ubahKetersediaanMenu(req.params.id, req.body.tersedia) });
  },
);

export const varianMenuRoutes = Router();

varianMenuRoutes.patch(
  '/:id/availability',
  aksesStaf('waiters', 'dapur'),
  validate({ params: skemaId, body: skemaKetersediaan }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await ubahKetersediaanVarian(req.params.id, req.body.tersedia) });
  },
);
