/**
 * Kelompok G: pesanan dan Kitchen Display (docs/kontrak-api.md).
 *   GET   /api/v1/kitchen/orders                       dapur, manager (kolom diterima/dimasak/siap_saji)
 *   PATCH /api/v1/orders/:id/status                    dapur: dimasak, siap_saji; waiters: disajikan; manager
 *   PATCH /api/v1/orders/:id/cancel                    waiters (pre_order/diterima), dapur & manager (sampai dimasak)
 *   PATCH /api/v1/orders/:id/items/:itemId/cancel      batal per menu, aturan siapa-boleh sama
 */
import { Router } from 'express';
import Joi from 'joi';
import { aksesStaf } from '../middlewares/izinkan-peran.js';
import { validate } from '../middlewares/validate.js';
import {
  batalkanItemPesanan,
  batalkanPesanan,
  daftarPesananDapur,
  ubahStatusPesanan,
} from '../services/pesanan.service.js';

const id = Joi.number().integer().positive().required();
const skemaAlasan = Joi.object({ alasan_batal: Joi.string().trim().min(3).max(200).required() });

export const dapurRoutes = Router();

dapurRoutes.get('/orders', aksesStaf('dapur'), async (_req, res) => {
  res.status(200).json({ status: 'success', data: await daftarPesananDapur() });
});

export const pesananRoutes = Router();

pesananRoutes.patch(
  '/:id/status',
  aksesStaf('waiters', 'dapur'),
  validate({
    params: Joi.object({ id }),
    body: Joi.object({ status: Joi.string().valid('dimasak', 'siap_saji', 'disajikan').required() }),
  }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await ubahStatusPesanan(req.params.id, req.body.status, req.user) });
  },
);

pesananRoutes.patch(
  '/:id/cancel',
  aksesStaf('waiters', 'dapur'),
  validate({ params: Joi.object({ id }), body: skemaAlasan }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await batalkanPesanan(req.params.id, req.body.alasan_batal, req.user) });
  },
);

pesananRoutes.patch(
  '/:id/items/:itemId/cancel',
  aksesStaf('waiters', 'dapur'),
  validate({ params: Joi.object({ id, itemId: id }), body: skemaAlasan }),
  async (req, res) => {
    const hasil = await batalkanItemPesanan(req.params.id, req.params.itemId, req.body.alasan_batal, req.user);
    res.status(200).json({ status: 'success', data: hasil });
  },
);
