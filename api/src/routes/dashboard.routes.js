/**
 * Kelompok K: dashboard manager (docs/kontrak-api.md, rumus angka: docs/metrik-dashboard.md). Manager saja.
 *   GET  /api/v1/dashboard/manager?tanggal=   angka satu hari (bawaan hari ini, WIB)
 *   GET  /api/v1/dashboard/forecast?tanggal=  prediksi kepadatan per jam (bawaan besok; hari ini s.d. 30 hari lagi)
 *   POST /api/v1/dashboard/simulate           simulasi "bagaimana jika"
 */
import { Router } from 'express';
import Joi from 'joi';
import { aksesStaf } from '../middlewares/izinkan-peran.js';
import { validate } from '../middlewares/validate.js';
import { dashboardManager, prediksiKepadatan, simulasi } from '../services/dashboard.service.js';
import { HttpError } from '../utils/http-error.js';
import { hariIniWib, skemaTanggal } from '../utils/tanggal.js';

const HARI_MS = 24 * 60 * 60 * 1000;
const MAKS_HARI_PREDIKSI = 30;
const geser = (tanggal, hari) => new Date(Date.parse(`${tanggal}T00:00:00Z`) + hari * HARI_MS).toISOString().slice(0, 10);

const skemaSimulasi = Joi.object({
  tanggal: skemaTanggal.required(),
  // Batas sama dengan model simulasi (ml/service): meja boleh dikurangi, pengunjung boleh turun
  tambah_meja: Joi.number().integer().min(-27).max(50).default(0),
  kenaikan_pengunjung_persen: Joi.number().min(-90).max(300).default(0),
});

const router = Router();

router.get('/manager', aksesStaf(), validate({ query: Joi.object({ tanggal: skemaTanggal }) }), async (req, res) => {
  const tanggal = req.validatedQuery.tanggal ?? hariIniWib();
  if (tanggal > hariIniWib()) {
    throw HttpError.badRequest('Input tidak valid', [{ field: 'tanggal', message: 'tanggal tidak boleh setelah hari ini' }]);
  }
  res.status(200).json({ status: 'success', data: await dashboardManager(tanggal) });
});

router.get('/forecast', aksesStaf(), validate({ query: Joi.object({ tanggal: skemaTanggal }) }), async (req, res) => {
  const hariIni = hariIniWib();
  const tanggal = req.validatedQuery.tanggal ?? geser(hariIni, 1);
  if (tanggal < hariIni || tanggal > geser(hariIni, MAKS_HARI_PREDIKSI)) {
    throw HttpError.badRequest('Input tidak valid', [
      { field: 'tanggal', message: `Prediksi untuk hari ini sampai ${MAKS_HARI_PREDIKSI} hari ke depan` },
    ]);
  }
  res.status(200).json({ status: 'success', data: await prediksiKepadatan(tanggal) });
});

router.post('/simulate', aksesStaf(), validate({ body: skemaSimulasi }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await simulasi(req.body) });
});

export default router;
