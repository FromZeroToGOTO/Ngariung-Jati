/**
 * Kelompok C: waiting list, sisi penerima tamu (docs/kontrak-api.md). Penerima tamu + manager.
 *   GET   /api/v1/queue                                  antrean aktif hari ini (+ ringkasan)
 *   GET   /api/v1/queue?status=semua&tanggal=YYYY-MM-DD  riwayat satu tanggal (dibagi per halaman)
 *   POST  /api/v1/queue                                  tambah antrean manual / tamu booking
 *   PATCH /api/v1/queue/:id/status                       panggil, batal panggil, lewati, batal, duduk
 */
import { Router } from 'express';
import Joi from 'joi';
import { aksesStaf } from '../middlewares/izinkan-peran.js';
import { validate } from '../middlewares/validate.js';
import { rapikanNomorHp } from '../utils/nomor-hp.js';
import { skemaTanggal } from '../utils/tanggal.js';
import {
  daftarAntreanAktif,
  daftarAntreanStaf,
  riwayatAntrean,
  ubahStatusAntrean,
} from '../services/antrean.service.js';

const router = Router();
const akses = aksesStaf('penerima_tamu');

const skemaNomorHp = Joi.alternatives()
  .try(Joi.string().trim().max(30), Joi.number().integer())
  .custom((nilai, helpers) => rapikanNomorHp(nilai) ?? helpers.error('any.invalid'))
  .messages({ 'any.invalid': 'no_hp tidak valid, contoh 081234567890', 'alternatives.types': 'no_hp harus berupa teks' });

// Tanpa booking_id: nama, no_hp, jumlah_orang wajib. Dengan booking_id: data diambil dari booking
const skemaTambah = Joi.object({
  booking_id: Joi.number().integer().positive(),
  nama: Joi.string().trim().min(2).max(100).when('booking_id', { is: Joi.exist(), then: Joi.forbidden(), otherwise: Joi.required() }),
  no_hp: skemaNomorHp.when('booking_id', { is: Joi.exist(), then: Joi.forbidden(), otherwise: Joi.required() }),
  jumlah_orang: Joi.number()
    .integer()
    .min(1)
    .max(30)
    .when('booking_id', { is: Joi.exist(), then: Joi.forbidden(), otherwise: Joi.required() }),
});

const skemaDaftar = Joi.object({
  status: Joi.string().valid('aktif', 'semua').default('aktif'),
  tanggal: skemaTanggal.when('status', { is: 'semua', then: Joi.required() }),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
});

const skemaId = Joi.object({ id: Joi.number().integer().positive().required() });
const skemaStatus = Joi.object({
  status: Joi.string().valid('dipanggil', 'menunggu', 'dilewati', 'batal', 'duduk').required(),
});

router.get('/', akses, validate({ query: skemaDaftar }), async (req, res) => {
  const { status, tanggal, page, limit } = req.validatedQuery;
  const data = status === 'semua' ? await riwayatAntrean({ tanggal, page, limit }) : await daftarAntreanAktif();
  res.status(200).json({ status: 'success', data });
});

router.post('/', akses, validate({ body: skemaTambah }), async (req, res) => {
  const { hasil } = await daftarAntreanStaf(req.body, req.user.id);
  res.status(201).json({ status: 'success', data: hasil });
});

router.patch('/:id/status', akses, validate({ params: skemaId, body: skemaStatus }), async (req, res) => {
  const { hasil } = await ubahStatusAntrean(req.params.id, req.body.status);
  res.status(200).json({ status: 'success', data: hasil });
});

export default router;
