/**
 * Kelompok K: GET /api/v1/public/info (publik, tanpa login). Boleh disimpan sebentar oleh browser/proxy:
 * pengaturan jarang berubah, dan buka_sekarang cukup akurat dalam hitungan menit.
 */
import { Router } from 'express';
import { bacaInfoPublik } from '../services/info-publik.service.js';

const router = Router();

router.get('/', async (_req, res) => {
  res.set('Cache-Control', 'public, max-age=60');
  res.status(200).json({ status: 'success', data: await bacaInfoPublik() });
});

export default router;
