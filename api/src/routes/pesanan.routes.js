/**
 * Kelompok G: pesanan dan Kitchen Display (docs/kontrak-api.md).
 *   GET   /api/v1/kitchen/orders                       dapur, manager (kolom diterima/dimasak/siap_saji)
 *   PATCH /api/v1/orders/:id/status                    dapur: dimasak, siap_saji; waiters: disajikan; manager
 *   PATCH /api/v1/orders/:id/cancel                    waiters, dapur, kasir, manager (sampai disajikan, tagihan belum dibayar)
 *   PATCH /api/v1/orders/:id/items/:itemId/cancel      hapus satu menu, aturan siapa-boleh sama
 *   POST  /api/v1/orders                               waiters mencatat pesanan untuk tamu (manager)
 *   GET   /api/v1/orders                               waiters, dapur, kasir, manager (dibagi per halaman)
 *   GET   /api/v1/orders/cancelled-items               waiters, manager ("Perlu disampaikan")
 *   PATCH /api/v1/orders/:id/items/:itemId/informed    waiters, manager (sudah memberi tahu meja)
 *   PATCH /api/v1/orders/:id/items/:itemId/ready       dapur, manager: centang satu menu siap { siap: true|false }
 *                                                      (revisi 8 Des; waiters melihatnya lewat pesanan:item_siap)
 *   POST  /api/v1/orders/:id/confirm                   penerima tamu, waiters, manager: pre-order ke dapur atas
 *                                                      permintaan tamu tanpa HP, wajib { tamu_setuju: true }
 *   POST  /api/v1/orders/:id/request-approval          penerima tamu, waiters, manager: minta tamu menyetujui kirim /
 *                                                      batal pre-order di HP-nya (revisi 7 Des)
 * Pre-order (revisi 7 Des): keputusan di tangan tamu. Staf tidak bisa mengubah isinya (hapus per menu ditolak) dan
 * membatalkannya hanya dengan { tamu_setuju: true } atau lewat persetujuan di HP tamu.
 */
import { Router } from 'express';
import Joi from 'joi';
import { aksesStaf } from '../middlewares/izinkan-peran.js';
import { validate } from '../middlewares/validate.js';
import {
  batalkanItemPesanan,
  batalkanPesanan,
  buatPesanan,
  daftarItemBatal,
  daftarPesananDapur,
  daftarPesananStaf,
  tandaiDisampaikan,
  tandaiItemSiap,
  ubahStatusPesanan,
} from '../services/pesanan.service.js';
import { db } from '../db/knex.js';
import { HttpError } from '../utils/http-error.js';
import { batalkanPreOrder, konfirmasiPreOrder, mintaPersetujuanPreOrder } from '../services/pre-order.service.js';
import { skemaTanggal } from '../utils/tanggal.js';
import { skemaIsiPesanan } from './pemesanan-publik.routes.js';

const id = Joi.number().integer().positive().required();
// Panjang dihitung per karakter seperti database (char_length): emoji = 1 karakter.
// Joi min() menghitung unit UTF-16 (emoji = 2), sehingga "😀😀" lolos Joi lalu ditolak database (500)
const skemaAlasan = Joi.object({
  alasan_batal: Joi.string()
    .trim()
    .required()
    .custom((nilai, helpers) => {
      const panjang = [...nilai].length;
      if (panjang < 3) return helpers.error('string.min', { limit: 3 });
      if (panjang > 200) return helpers.error('string.max', { limit: 200 });
      return nilai;
    }),
  // Stok porsi kembali (bawaan). false kalau makanannya tidak bisa diberikan ke tamu lain (mis. sudah tersentuh)
  kembalikan_stok: Joi.boolean().default(true),
  // Pre-order (revisi 7 Des): staf membatalkan hanya kalau tamu sudah setuju
  tamu_setuju: Joi.boolean().default(false),
});

/** Staf menyatakan tamu sudah melihat dan menyetujui (pre-order tanpa HP tamu, revisi 7 Des) */
const skemaTamuSetuju = Joi.object({
  tamu_setuju: Joi.boolean()
    .valid(true)
    .required()
    .messages({ 'any.only': 'Pastikan tamu sudah setuju', 'any.required': 'Pastikan tamu sudah setuju' }),
});

const skemaPermintaan = Joi.object({
  aksi: Joi.string().valid('kirim', 'batal').required(),
  alasan: Joi.when('aksi', {
    is: 'batal',
    then: Joi.string().trim().min(3).max(200).required(),
    otherwise: Joi.forbidden(),
  }),
});

const PESAN_BUTUH_PERSETUJUAN = 'Pembatalan pre-order butuh persetujuan tamu';

export const dapurRoutes = Router();

dapurRoutes.get('/orders', aksesStaf('dapur'), async (_req, res) => {
  res.status(200).json({ status: 'success', data: await daftarPesananDapur() });
});

export const pesananRoutes = Router();

pesananRoutes.post(
  '/',
  aksesStaf('waiters'),
  validate({ body: skemaIsiPesanan.keys({ dining_session_id: id }) }),
  async (req, res) => {
    const hasil = await buatPesanan({
      idKunjungan: req.body.dining_session_id,
      items: req.body.items,
      catatan: req.body.catatan,
      sumber: 'waiters',
      idStaf: req.user.id,
      peranStaf: req.user.peran,
    });
    res.status(201).json({ status: 'success', data: hasil });
  },
);

pesananRoutes.get(
  '/',
  aksesStaf('waiters', 'dapur', 'kasir'),
  validate({
    query: Joi.object({
      status: Joi.string().valid('pre_order', 'diterima', 'dimasak', 'siap_saji', 'disajikan', 'dibatalkan'),
      dining_session_id: Joi.number().integer().positive(),
      tanggal: skemaTanggal,
      sumber: Joi.string().valid('qr_meja', 'waiters', 'pre_order'),
      page: Joi.number().integer().min(1).default(1),
      limit: Joi.number().integer().min(1).max(100).default(20),
    }),
  }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await daftarPesananStaf(req.validatedQuery) });
  },
);

pesananRoutes.get(
  '/cancelled-items',
  aksesStaf('waiters'),
  validate({ query: Joi.object({ disampaikan: Joi.boolean().default(false) }) }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await daftarItemBatal(req.validatedQuery) });
  },
);

pesananRoutes.patch(
  '/:id/items/:itemId/informed',
  aksesStaf('waiters'),
  validate({ params: Joi.object({ id, itemId: id }) }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await tandaiDisampaikan(req.params.id, req.params.itemId) });
  },
);

pesananRoutes.patch(
  '/:id/items/:itemId/ready',
  aksesStaf('dapur'),
  validate({ params: Joi.object({ id, itemId: id }), body: Joi.object({ siap: Joi.boolean().default(true) }) }),
  async (req, res) => {
    const hasil = await tandaiItemSiap(req.params.id, req.params.itemId, req.body.siap, req.user);
    res.status(200).json({ status: 'success', data: hasil });
  },
);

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
  aksesStaf('waiters', 'dapur', 'kasir'),
  validate({ params: Joi.object({ id }), body: skemaAlasan }),
  async (req, res) => {
    const { alasan_batal: alasan, kembalikan_stok: kembalikanStok, tamu_setuju: tamuSetuju } = req.body;
    // Pre-order yang belum dikirim: keputusan tamu. Staf hanya membatalkan kalau tamu sudah setuju (tercatat)
    const lama = await db('orders').where({ id: req.params.id }).first('status');
    if (lama?.status === 'pre_order') {
      if (!tamuSetuju) throw HttpError.conflict(PESAN_BUTUH_PERSETUJUAN);
      const hasil = await batalkanPreOrder({ id: req.params.id, pelaku: req.user, persetujuan: 'konfirmasi_staf', alasan });
      res.status(200).json({ status: 'success', data: hasil });
      return;
    }
    res.status(200).json({ status: 'success', data: await batalkanPesanan(req.params.id, alasan, req.user, { kembalikanStok }) });
  },
);

pesananRoutes.post(
  '/:id/confirm',
  aksesStaf('penerima_tamu', 'waiters'),
  validate({ params: Joi.object({ id }), body: skemaTamuSetuju }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await konfirmasiPreOrder(req.params.id, req.user) });
  },
);

pesananRoutes.post(
  '/:id/request-approval',
  aksesStaf('penerima_tamu', 'waiters'),
  validate({ params: Joi.object({ id }), body: skemaPermintaan }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await mintaPersetujuanPreOrder(req.params.id, req.body, req.user) });
  },
);

pesananRoutes.patch(
  '/:id/items/:itemId/cancel',
  aksesStaf('waiters', 'dapur', 'kasir'),
  validate({ params: Joi.object({ id, itemId: id }), body: skemaAlasan }),
  async (req, res) => {
    const { alasan_batal: alasan, kembalikan_stok: kembalikanStok } = req.body;
    const hasil = await batalkanItemPesanan(req.params.id, req.params.itemId, alasan, req.user, { kembalikanStok });
    res.status(200).json({ status: 'success', data: hasil });
  },
);
