/**
 * Kelompok I: survei (docs/kontrak-api.md).
 *   POST /api/v1/public/sessions/:token/survey   isi survei (publik, lihat pemesanan-publik.routes.js)
 *   GET  /api/v1/surveys                         daftar + ringkasan (manager)
 *   GET  /api/v1/surveys/summary                 ringkasan AI periode (manager)
 */
import { Router } from 'express';
import Joi from 'joi';
import { aksesStaf } from '../middlewares/izinkan-peran.js';
import { validate } from '../middlewares/validate.js';
import { daftarSurvei, FILTER_SENTIMEN, KATEGORI, ringkasanSurveiAi } from '../services/survei.service.js';
import { HttpError } from '../utils/http-error.js';
import { hariIniWib, skemaTanggal } from '../utils/tanggal.js';

const bintang = Joi.number().integer().min(1).max(5);

/** Isi survei pelanggan: rating keseluruhan wajib, aspek dan komentar opsional */
export const skemaSurvei = Joi.object({
  rating: bintang.required(),
  rating_rasa: bintang.allow(null),
  rating_waktu_tunggu: bintang.allow(null),
  rating_pelayanan: bintang.allow(null),
  komentar: Joi.string().trim().max(1000).allow('', null),
});

const HARI_MS = 24 * 60 * 60 * 1000;
const MAKS_RENTANG_HARI = 366;

/** "2026-11-22" - n hari (tanggal kalender, tanpa jam) */
const mundur = (tanggal, hari) => new Date(Date.parse(`${tanggal}T00:00:00Z`) - hari * HARI_MS).toISOString().slice(0, 10);

const skemaDaftar = Joi.object({
  dari: skemaTanggal,
  sampai: skemaTanggal,
  rating: bintang,
  sentimen: Joi.string().valid(...FILTER_SENTIMEN),
  kategori: Joi.string().valid(...KATEGORI),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
});

/** Periode dari query. Bawaan 7 hari terakhir sampai hari ini (WIB); hanya `sampai` -> 7 hari sampai tanggal itu */
export const bacaPeriode = (q) => {
  const sampai = q.sampai ?? hariIniWib();
  const dari = q.dari ?? mundur(sampai, 6);
  const rentang = (Date.parse(sampai) - Date.parse(dari)) / HARI_MS;
  if (rentang < 0) {
    throw HttpError.badRequest('Input tidak valid', [{ field: 'dari', message: 'dari tidak boleh setelah sampai' }]);
  }
  if (rentang >= MAKS_RENTANG_HARI) {
    throw HttpError.badRequest('Input tidak valid', [{ field: 'sampai', message: `Rentang paling lama ${MAKS_RENTANG_HARI} hari` }]);
  }
  return { dari, sampai };
};

export const surveiRoutes = Router();

surveiRoutes.get('/', aksesStaf(), validate({ query: skemaDaftar }), async (req, res) => {
  const q = req.validatedQuery;
  res.status(200).json({ status: 'success', data: await daftarSurvei({ ...q, ...bacaPeriode(q) }) });
});

// Ringkasan AI untuk dashboard (tidak disimpan). AI mati -> statistik + komentar dengan bintang terendah
surveiRoutes.get('/summary', aksesStaf(), validate({ query: Joi.object({ dari: skemaTanggal, sampai: skemaTanggal }) }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await ringkasanSurveiAi(bacaPeriode(req.validatedQuery)) });
});
