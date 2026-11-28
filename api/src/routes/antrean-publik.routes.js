/**
 * Kelompok C: waiting list, sisi pelanggan (docs/kontrak-api.md). Publik, tanpa login.
 *   POST  /api/v1/public/queue                 daftar antrean (5 kali / 10 menit per perangkat)
 *   GET   /api/v1/public/queue/:token          status, posisi, estimasi
 *   PATCH /api/v1/public/queue/:token/cancel   batal antre
 */
import { Router } from 'express';
import Joi from 'joi';
import { validate } from '../middlewares/validate.js';
import { batasPermintaan } from '../middlewares/batas-permintaan.js';
import { skemaNomorHp } from '../utils/nomor-hp.js';
import {
  daftarAntreanPublik,
  lihatAntreanPublik,
  batalkanAntreanPublik,
} from '../services/antrean.service.js';

const router = Router();

const skemaDaftar = Joi.object({
  nama: Joi.string().trim().min(2).max(100).required(),
  // Boleh 0812..., +62812..., 62812... (spasi/strip dibuang). Hasilnya selalu 62...
  no_hp: skemaNomorHp.required(),
  jumlah_orang: Joi.number().integer().min(1).max(30).required(),
});

const skemaToken = Joi.object({ token: Joi.string().max(200).required() });

// Batas dihitung SETELAH validasi: salah ketik nomor HP tidak menghabiskan jatah 5 kali
const batasDaftar = batasPermintaan({ nama: 'antrean_publik', maks: 5, jendelaMs: 10 * 60 * 1000 });

router.post('/', validate({ body: skemaDaftar }), batasDaftar, async (req, res) => {
  const { hasil } = await daftarAntreanPublik(req.body);
  res.status(201).json({ status: 'success', data: hasil });
});

router.get('/:token', validate({ params: skemaToken }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await lihatAntreanPublik(req.params.token) });
});

router.patch('/:token/cancel', validate({ params: skemaToken }), async (req, res) => {
  const { hasil } = await batalkanAntreanPublik(req.params.token);
  res.status(200).json({ status: 'success', data: hasil });
});

export default router;
