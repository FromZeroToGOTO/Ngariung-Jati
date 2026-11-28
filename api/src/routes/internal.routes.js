/**
 * Endpoint khusus layanan AI (kontrak API kelompok J). Bukan untuk browser.
 *   GET /api/v1/internal/live-status   status restoran saat ini, header X-API-Key: <INTERNAL_API_KEY>
 */
import { Router } from 'express';
import { wajibKunciInternal } from '../middlewares/wajib-kunci-internal.js';
import { bacaStatusLangsung } from '../services/status-langsung.service.js';

const router = Router();

router.use(wajibKunciInternal);

router.get('/live-status', async (_req, res) => {
  res.status(200).json({ status: 'success', data: await bacaStatusLangsung() });
});

export default router;
