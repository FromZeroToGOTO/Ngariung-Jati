/**
 * Kelompok B: kunjungan (docs/kontrak-api.md).
 *   POST /api/v1/sessions   mendudukkan pelanggan (penerima tamu, manager)
 */
import { Router } from 'express';
import Joi from 'joi';
import { aksesStaf } from '../middlewares/izinkan-peran.js';
import { validate } from '../middlewares/validate.js';
import { dudukkanPelanggan } from '../services/kunjungan.service.js';

const router = Router();

const skemaDudukkan = Joi.object({
  // Meja pertama = meja utama
  table_ids: Joi.array().items(Joi.number().integer().positive()).min(1).max(4).unique().required(),
  jumlah_orang: Joi.number().integer().min(1).max(30).required(),
  queue_entry_id: Joi.number().integer().positive(),
  booking_id: Joi.number().integer().positive(),
})
  .oxor('queue_entry_id', 'booking_id')
  .messages({ 'object.oxor': 'queue_entry_id dan booking_id tidak boleh diisi bersamaan' });

router.post('/', aksesStaf('penerima_tamu'), validate({ body: skemaDudukkan }), async (req, res) => {
  const { hasil } = await dudukkanPelanggan(req.body, req.user.id);
  res.status(201).json({ status: 'success', data: hasil });
});

export default router;
