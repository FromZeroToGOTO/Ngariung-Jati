/**
 * Kelompok K: pengaturan restoran (docs/kontrak-api.md). Khusus manager.
 *   GET   /api/v1/settings
 *   PATCH /api/v1/settings/:kunci   body { "nilai": ... }
 */
import { Router } from 'express';
import Joi from 'joi';
import { aksesStaf } from '../middlewares/izinkan-peran.js';
import { validate } from '../middlewares/validate.js';
import { daftarPengaturan, ubahPengaturan } from '../services/settings.service.js';

const router = Router();

router.get('/', aksesStaf(), async (_req, res) => {
  res.status(200).json({ status: 'success', data: { items: await daftarPengaturan() } });
});

router.patch(
  '/:kunci',
  aksesStaf(),
  validate({
    params: Joi.object({ kunci: Joi.string().max(100).required() }),
    // Bentuk nilai berbeda per kunci (angka / jam / nomor WA), jadi diperiksa di service
    body: Joi.object({ nilai: Joi.any().required() }),
  }),
  async (req, res) => {
    const pengaturan = await ubahPengaturan(req.params.kunci, req.body.nilai, req.user.id);
    res.status(200).json({ status: 'success', data: pengaturan });
  },
);

export default router;
