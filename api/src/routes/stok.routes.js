/**
 * Stok porsi per ukuran menu (migration 013, docs/kontrak-api.md kelompok L).
 *   GET   /api/v1/stock?semua=true                         semua staf (melihat sisa stok)
 *   GET   /api/v1/stock/logs?menu_variant_id=&tanggal=&page=&limit=   semua staf (riwayat perubahan)
 *   PATCH /api/v1/stock/:id                               dapur, manager (aktifkan, nonaktifkan, tambah, kurangi, habiskan)
 * Pelanggan tidak punya akses ke stok sama sekali.
 */
import { Router } from 'express';
import Joi from 'joi';
import { aksesStaf } from '../middlewares/izinkan-peran.js';
import { validate } from '../middlewares/validate.js';
import { skemaTanggal } from '../utils/tanggal.js';
import { daftarStok, riwayatStok, ubahStok } from '../services/stok.service.js';

const router = Router();
const lihat = aksesStaf('penerima_tamu', 'waiters', 'dapur', 'kasir');
const MAKS_JUMLAH = 1000;

const alasan = Joi.string().trim().min(3).max(200);
const skemaUbah = Joi.object({
  aksi: Joi.string().valid('aktifkan', 'nonaktifkan', 'tambah', 'kurangi', 'habiskan').required(),
  jumlah: Joi.when('aksi', {
    switch: [
      { is: 'aktifkan', then: Joi.number().integer().min(0).max(MAKS_JUMLAH).required() },
      { is: Joi.valid('tambah', 'kurangi'), then: Joi.number().integer().min(1).max(MAKS_JUMLAH).required() },
    ],
    otherwise: Joi.forbidden(),
  }),
  alasan: Joi.when('aksi', {
    is: Joi.valid('kurangi', 'habiskan'),
    then: alasan.required(),
    otherwise: alasan.allow('', null),
  }),
});

router.get('/', lihat, validate({ query: Joi.object({ semua: Joi.boolean().default(false) }) }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await daftarStok(req.validatedQuery) });
});

router.get(
  '/logs',
  lihat,
  validate({
    query: Joi.object({
      menu_variant_id: Joi.number().integer().positive(),
      tanggal: skemaTanggal,
      page: Joi.number().integer().min(1).default(1),
      limit: Joi.number().integer().min(1).max(100).default(30),
    }),
  }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await riwayatStok(req.validatedQuery) });
  },
);

router.patch(
  '/:id',
  aksesStaf('dapur'),
  validate({ params: Joi.object({ id: Joi.number().integer().positive().required() }), body: skemaUbah }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await ubahStok(req.params.id, req.body, req.user) });
  },
);

export default router;
