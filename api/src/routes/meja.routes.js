/**
 * Kelompok B: meja (docs/kontrak-api.md).
 *   GET /api/v1/tables?area=&status=          penerima tamu, waiters, manager
 *   GET /api/v1/tables/suggest?jumlah_orang=  penerima tamu, manager (hanya saran)
 *   PATCH /api/v1/tables/:id/status           penerima tamu, waiters, manager (kosong <-> perlu dibersihkan)
 */
import { Router } from 'express';
import Joi from 'joi';
import { aksesStaf } from '../middlewares/izinkan-peran.js';
import { validate } from '../middlewares/validate.js';
import { daftarMeja, saranMeja, ubahStatusMeja } from '../services/meja.service.js';

const router = Router();

const AREA = Joi.string().valid('indoor', 'saung');

router.get(
  '/',
  aksesStaf('penerima_tamu', 'waiters'),
  validate({ query: Joi.object({ area: AREA, status: Joi.string().valid('kosong', 'terisi', 'perlu_dibersihkan') }) }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await daftarMeja(req.validatedQuery) });
  },
);

router.get(
  '/suggest',
  aksesStaf('penerima_tamu'),
  validate({ query: Joi.object({ jumlah_orang: Joi.number().integer().min(1).max(30).required(), area: AREA }) }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await saranMeja(req.validatedQuery) });
  },
);

router.patch(
  '/:id/status',
  aksesStaf('penerima_tamu', 'waiters'),
  validate({
    params: Joi.object({ id: Joi.number().integer().positive().required() }),
    body: Joi.object({ status: Joi.string().valid('kosong', 'terisi', 'perlu_dibersihkan').required() }),
  }),
  async (req, res) => {
    const meja = await ubahStatusMeja(req.params.id, req.body.status);
    res.status(200).json({ status: 'success', data: meja });
  },
);

export default router;
