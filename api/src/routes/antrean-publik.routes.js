/**
 * Kelompok C: waiting list, sisi pelanggan (docs/kontrak-api.md). Publik, tanpa login.
 *   POST   /api/v1/public/queue                     daftar antrean (5 kali / 10 menit per perangkat)
 *   GET    /api/v1/public/queue/:token              status, posisi, estimasi, pre-order
 *   PATCH  /api/v1/public/queue/:token/cancel       batal antre (pre-order ikut batal)
 *   POST   /api/v1/public/queue/:token/pre-order    pesan dulu sambil menunggu; kirim lagi = ganti (kelompok G)
 *   DELETE /api/v1/public/queue/:token/pre-order    tidak jadi pre-order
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
import { tokenSah } from '../services/pesanan.service.js';
import { hapusPreOrder, simpanPreOrder } from '../services/pre-order.service.js';
import { skemaIsiPesanan } from './pemesanan-publik.routes.js';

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

// Pre-order dihitung per ANTREAN (token yang sama). Token asal-asalan tidak dihitung (langsung dijawab 404),
// supaya tidak membuat catatan baru di memori server untuk setiap token acak
const pembatasPreOrder = batasPermintaan({
  nama: 'pre_order',
  maks: 10,
  jendelaMs: 10 * 60 * 1000,
  pesan: 'Terlalu sering mengubah pre-order, tunggu sebentar',
  kunci: (req) => req.params.token,
});
const batasPreOrder = (req, res, next) => (tokenSah(req.params.token) ? pembatasPreOrder(req, res, next) : next());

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

// 201 saat pertama kali, 200 saat isinya diganti
router.post(
  '/:token/pre-order',
  validate({ params: skemaToken, body: skemaIsiPesanan }),
  batasPreOrder,
  async (req, res) => {
    const { preOrder, baru } = await simpanPreOrder(req.params.token, req.body);
    res.status(baru ? 201 : 200).json({ status: 'success', data: preOrder });
  },
);

router.delete('/:token/pre-order', validate({ params: skemaToken }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await hapusPreOrder(req.params.token) });
});

export default router;
