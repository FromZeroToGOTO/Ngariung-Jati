/**
 * Kelompok J: asisten AI untuk pelanggan (docs/kontrak-api.md). Publik, tanpa login.
 *   POST /api/v1/public/assistant/chat   tanya asisten (10 pesan per menit per perangkat)
 */
import { Router } from 'express';
import Joi from 'joi';
import { validate } from '../middlewares/validate.js';
import { batasPermintaan } from '../middlewares/batas-permintaan.js';
import { tanyaAsisten } from '../services/asisten.service.js';

const router = Router();

const skemaChat = Joi.object({
  pesan: Joi.string().trim().min(1).max(500).required(),
  // Maksimal 10 pesan terakhir, terlama di depan. Isi jawaban asisten bisa panjang (batas layanan AI 2000)
  riwayat: Joi.array()
    .items(
      Joi.object({
        peran: Joi.string().valid('pengguna', 'asisten').required(),
        isi: Joi.string().trim().min(1).max(2000).required(),
      }),
    )
    .max(10)
    .default([]),
  // Token milik penanya; backend menambahkan posisi antrean / status pesanan (tanpa nama dan nomor HP)
  konteks: Joi.object({
    queue_token: Joi.string().max(200),
    session_token: Joi.string().max(200),
  }).default({}),
});

// Batas dihitung SETELAH validasi: pesan kosong tidak menghabiskan jatah 10 pesan
const batasChat = batasPermintaan({
  nama: 'asisten',
  maks: 10,
  jendelaMs: 60 * 1000,
  pesan: 'Terlalu banyak pesan, coba lagi sebentar lagi',
});

router.post('/chat', validate({ body: skemaChat }), batasChat, async (req, res) => {
  res.status(200).json({ status: 'success', data: await tanyaAsisten(req.body) });
});

export default router;
