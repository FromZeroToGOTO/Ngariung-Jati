/**
 * Kelompok D: booking, sisi penerima tamu (docs/kontrak-api.md). Penerima tamu dan manager.
 *   GET   /api/v1/bookings?tanggal=&status=&cari=&page=&limit=   bawaan hari ini, urut jam datang
 *   POST  /api/v1/bookings                                      booking lewat telepon/WA (boleh < 6 jam)
 *   PATCH /api/v1/bookings/:id/status                           hanya { "status": "dibatalkan" }
 * Booking jadi `hadir` hanya lewat POST /queue atau POST /sessions dengan booking_id.
 */
import { Router } from 'express';
import Joi from 'joi';
import { aksesStaf } from '../middlewares/izinkan-peran.js';
import { validate } from '../middlewares/validate.js';
import { skemaBooking, skemaTanggal } from './booking.skema.js';
import { batalkanBookingStaf, buatBooking, daftarBookingStaf } from '../services/booking.service.js';

const router = Router();
const akses = aksesStaf('penerima_tamu');

const skemaDaftar = Joi.object({
  tanggal: skemaTanggal,
  status: Joi.string().valid('aktif', 'hadir', 'batal_otomatis', 'dibatalkan'),
  cari: Joi.string().trim().max(100).allow(''),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
});

router.get('/', akses, validate({ query: skemaDaftar }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await daftarBookingStaf(req.validatedQuery) });
});

router.post('/', akses, validate({ body: skemaBooking }), async (req, res) => {
  res.status(201).json({ status: 'success', data: await buatBooking(req.body, { idStaf: req.user.id }) });
});

router.patch(
  '/:id/status',
  akses,
  validate({
    params: Joi.object({ id: Joi.number().integer().positive().required() }),
    body: Joi.object({ status: Joi.string().valid('dibatalkan').required() }),
  }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await batalkanBookingStaf(req.params.id) });
  },
);

export default router;
