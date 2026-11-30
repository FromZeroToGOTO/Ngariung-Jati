/**
 * Kelompok B: meja (docs/kontrak-api.md).
 *   GET   /api/v1/tables?area=&status=          penerima tamu, waiters, manager
 *   GET   /api/v1/tables/suggest?jumlah_orang=  penerima tamu, waiters, manager (hanya saran)
 *   GET   /api/v1/tables/qr                     manager (link QR meja untuk dicetak)
 *   PATCH /api/v1/tables/:id/status             penerima tamu, waiters, manager (kosong <-> perlu_dibersihkan)
 */
import { Router } from 'express';
import Joi from 'joi';
import { aksesStaf } from '../middlewares/izinkan-peran.js';
import { validate } from '../middlewares/validate.js';
import { daftarMeja, daftarQrMeja, saranMeja, ubahStatusMeja } from '../services/meja.service.js';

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
  aksesStaf('penerima_tamu', 'waiters'),
  validate({ query: Joi.object({ jumlah_orang: Joi.number().integer().min(1).max(30).required(), area: AREA }) }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await saranMeja(req.validatedQuery) });
  },
);

router.get('/qr', aksesStaf(), async (_req, res) => {
  res.status(200).json({ status: 'success', data: await daftarQrMeja() });
});

router.patch(
  '/:id/status',
  aksesStaf('penerima_tamu', 'waiters'),
  validate({
    params: Joi.object({ id: Joi.number().integer().positive().required() }),
    // `terisi` sengaja tidak boleh: meja hanya terisi lewat POST /sessions (400)
    body: Joi.object({ status: Joi.string().valid('kosong', 'perlu_dibersihkan').required() }),
  }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await ubahStatusMeja(req.params.id, req.body.status) });
  },
);

export default router;
