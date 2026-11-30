/**
 * Riwayat panggil pelayan (docs/kontrak-api.md, 30 Nov 2026).
 *   GET /api/v1/waiter-calls?tanggal=YYYY-MM-DD   panggilan satu hari, terbaru di atas (waiters, manager)
 */
import { Router } from 'express';
import Joi from 'joi';
import { aksesStaf } from '../middlewares/izinkan-peran.js';
import { validate } from '../middlewares/validate.js';
import { riwayatPanggilan } from '../services/panggil-pelayan.service.js';
import { skemaTanggal } from '../utils/tanggal.js';

const router = Router();

router.get('/', aksesStaf('waiters'), validate({ query: Joi.object({ tanggal: skemaTanggal }) }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await riwayatPanggilan(req.validatedQuery) });
});

export default router;
