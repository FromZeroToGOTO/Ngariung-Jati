/**
 * Kelompok B: kunjungan (docs/kontrak-api.md).
 *   POST  /api/v1/sessions              mendudukkan pelanggan (penerima tamu, waiters, manager)
 *   GET   /api/v1/sessions/active       kunjungan berjalan (penerima tamu, waiters, kasir, manager)
 *   PATCH /api/v1/sessions/:id/finish   selesaikan kunjungan / kosongkan meja (penerima tamu, waiters, kasir, manager)
 *   Sejak 30 Nov waiters ikut mendudukkan tamu dan mengosongkan meja, karena di lapangan merekalah yang mengurusnya.
 *   PATCH /api/v1/sessions/:id/call-waiter/handled   panggilan tamu sudah didatangi (waiters, manager)
 */
import { Router } from 'express';
import Joi from 'joi';
import { aksesStaf } from '../middlewares/izinkan-peran.js';
import { validate } from '../middlewares/validate.js';
import { daftarKunjunganAktif, dudukkanPelanggan, selesaikanKunjungan } from '../services/kunjungan.service.js';
import { MAKS_MEJA_GABUNG } from '../services/meja.service.js';
import { buatTagihan } from '../services/tagihan.service.js';
import { tandaiPanggilanDitangani } from '../services/panggil-pelayan.service.js';
import { skemaBagiTagihan } from './tagihan.routes.js';

const router = Router();

const skemaDudukkan = Joi.object({
  // Meja pertama = meja utama
  // Gabung meja sampai MAKS_MEJA_GABUNG (revisi 7 Des: dari 4 ke 10), meja pertama = meja utama
  table_ids: Joi.array().items(Joi.number().integer().positive()).min(1).max(MAKS_MEJA_GABUNG).unique().required(),
  jumlah_orang: Joi.number().integer().min(1).max(30).required(),
  queue_entry_id: Joi.number().integer().positive(),
  booking_id: Joi.number().integer().positive(),
})
  .oxor('queue_entry_id', 'booking_id')
  .messages({ 'object.oxor': 'queue_entry_id dan booking_id tidak boleh diisi bersamaan' });

const skemaId = Joi.object({ id: Joi.number().integer().positive().required() });

router.post('/', aksesStaf('penerima_tamu', 'waiters'), validate({ body: skemaDudukkan }), async (req, res) => {
  const { hasil } = await dudukkanPelanggan(req.body, req.user.id);
  res.status(201).json({ status: 'success', data: hasil });
});

router.get('/active', aksesStaf('penerima_tamu', 'waiters', 'kasir'), async (_req, res) => {
  res.status(200).json({ status: 'success', data: await daftarKunjunganAktif() });
});

router.patch('/:id/finish', aksesStaf('penerima_tamu', 'waiters', 'kasir'), validate({ params: skemaId }), async (req, res) => {
  const { hasil } = await selesaikanKunjungan(req.params.id);
  res.status(200).json({ status: 'success', data: hasil });
});

router.patch('/:id/call-waiter/handled', aksesStaf('waiters'), validate({ params: skemaId }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await tandaiPanggilanDitangani(req.params.id, req.user.id) });
});

// Buat tagihan untuk meja (waiters, kasir, manager). Kirim ulang = atur ulang pembagian
router.post('/:id/bill', aksesStaf('waiters', 'kasir'), validate({ params: skemaId, body: skemaBagiTagihan }), async (req, res) => {
  const { tagihan, baru } = await buatTagihan({ idKunjungan: req.params.id }, req.body);
  res.status(baru ? 201 : 200).json({ status: 'success', data: tagihan });
});

export default router;
