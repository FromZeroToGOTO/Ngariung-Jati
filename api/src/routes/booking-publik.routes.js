/**
 * Kelompok D: booking, sisi pelanggan (docs/kontrak-api.md). Publik, tanpa login, tanpa DP.
 *   GET   /api/v1/public/bookings/slots?tanggal=   slot jam yang masih bisa dipilih
 *   POST  /api/v1/public/bookings                  buat booking (5 kali / 10 menit per perangkat)
 *   GET   /api/v1/public/bookings/:token           lihat booking (nomor HP disamarkan)
 *   PATCH /api/v1/public/bookings/:token/cancel    batalkan (kuota kembali)
 */
import { Router } from 'express';
import Joi from 'joi';
import { validate } from '../middlewares/validate.js';
import { batasPermintaan } from '../middlewares/batas-permintaan.js';
import { skemaBooking, skemaTanggal } from './booking.skema.js';
import { batalkanBookingPublik, buatBooking, lihatBookingPublik, lihatSlot } from '../services/booking.service.js';

const router = Router();
const skemaToken = Joi.object({ token: Joi.string().max(200).required() });

// Batas dihitung SETELAH validasi: salah ketik tidak menghabiskan jatah 5 kali
const batasBooking = batasPermintaan({ nama: 'booking_publik', maks: 5, jendelaMs: 10 * 60 * 1000 });

router.get('/slots', validate({ query: Joi.object({ tanggal: skemaTanggal.required() }) }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await lihatSlot(req.validatedQuery.tanggal) });
});

router.post('/', validate({ body: skemaBooking }), batasBooking, async (req, res) => {
  res.status(201).json({ status: 'success', data: await buatBooking(req.body) });
});

router.get('/:token', validate({ params: skemaToken }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await lihatBookingPublik(req.params.token) });
});

router.patch('/:token/cancel', validate({ params: skemaToken }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await batalkanBookingPublik(req.params.token) });
});

export default router;
