/**
 * Kelompok F: pemesanan pelanggan lewat QR meja (docs/kontrak-api.md). Publik, tanpa login.
 *   GET  /api/v1/public/tables/:qr_token          meja dari QR + kunjungan aktifnya
 *   POST /api/v1/public/tables/:qr_token/orders   kirim pesanan ke dapur (5 pesanan / 5 menit per meja)
 *   GET  /api/v1/public/sessions/:token           pesanan, total sementara, status tagihan
 *   POST /api/v1/public/recommendations           saran menu untuk keranjang (20 kali / menit per perangkat)
 */
import { Router } from 'express';
import Joi from 'joi';
import { validate } from '../middlewares/validate.js';
import { batasPermintaan } from '../middlewares/batas-permintaan.js';
import { buatPesanan, lihatKunjunganPublik, lihatMejaPublik, tokenSah } from '../services/pesanan.service.js';
import { rekomendasiMenu } from '../services/rekomendasi.service.js';
import { bayarBagian, buatTagihan, lihatTagihanPublik } from '../services/tagihan.service.js';
import { kirimSurvei } from '../services/survei.service.js';
import { skemaSurvei } from './survei.routes.js';
import { skemaBagiTagihan } from './tagihan.routes.js';

const skemaQr = Joi.object({ qr_token: Joi.string().max(200).required() });
const skemaToken = Joi.object({ token: Joi.string().max(200).required() });
const catatan = Joi.string().trim().max(200).allow('', null);

/** Isi pesanan, dipakai juga POST /orders (waiters) */
export const skemaIsiPesanan = Joi.object({
  items: Joi.array()
    .items(
      Joi.object({
        menu_variant_id: Joi.number().integer().positive().required(),
        jumlah: Joi.number().integer().min(1).max(50).required(),
        catatan,
      }),
    )
    .min(1)
    .max(30)
    .required(),
  catatan,
});

/**
 * Pembatas yang hanya menghitung token berbentuk sah. Token asal-asalan langsung diteruskan ke service
 * (dijawab 404), supaya tidak membuat catatan baru di memori server untuk setiap token acak.
 */
const hanyaTokenSah = (pembatas, param) => (req, res, next) =>
  tokenSah(req.params[param]) ? pembatas(req, res, next) : next();

// Dihitung per MEJA (QR yang sama), bukan per HP: satu meja bisa dipakai beberapa HP sekaligus
const batasPesanan = hanyaTokenSah(
  batasPermintaan({
    nama: 'pesanan_qr',
    maks: 5,
    jendelaMs: 5 * 60 * 1000,
    pesan: 'Terlalu banyak pesanan, tunggu sebentar',
    kunci: (req) => req.params.qr_token,
  }),
  'qr_token',
);

// Minta/atur ulang tagihan dari HP: setiap atur ulang membatalkan bagian lama dan menulis bagian baru,
// jadi dibatasi per kunjungan supaya tabel pembayaran dan notifikasi staf tidak bisa dibanjiri
const batasTagihan = hanyaTokenSah(
  batasPermintaan({
    nama: 'tagihan_publik',
    maks: 10,
    jendelaMs: 60 * 1000,
    pesan: 'Terlalu sering mengubah tagihan, tunggu sebentar',
    kunci: (req) => req.params.token,
  }),
  'token',
);

export const mejaPublikRoutes = Router();

mejaPublikRoutes.get('/:qr_token', validate({ params: skemaQr }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await lihatMejaPublik(req.params.qr_token) });
});

mejaPublikRoutes.post(
  '/:qr_token/orders',
  validate({ params: skemaQr, body: skemaIsiPesanan }),
  batasPesanan,
  async (req, res) => {
    const hasil = await buatPesanan({
      qrToken: req.params.qr_token,
      items: req.body.items,
      catatan: req.body.catatan,
      sumber: 'qr_meja',
    });
    res.status(201).json({ status: 'success', data: hasil });
  },
);

export const kunjunganPublikRoutes = Router();

kunjunganPublikRoutes.get('/:token', validate({ params: skemaToken }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await lihatKunjunganPublik(req.params.token) });
});

// Kelompok H dari HP pelanggan: minta tagihan + cara bagi (kirim ulang = atur ulang), lihat, bayar QRIS simulasi
kunjunganPublikRoutes.post('/:token/bill', validate({ params: skemaToken, body: skemaBagiTagihan }), batasTagihan, async (req, res) => {
  const { tagihan, baru } = await buatTagihan({ token: req.params.token }, req.body);
  res.status(baru ? 201 : 200).json({ status: 'success', data: tagihan });
});

kunjunganPublikRoutes.get('/:token/bill', validate({ params: skemaToken }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await lihatTagihanPublik(req.params.token) });
});

kunjunganPublikRoutes.post(
  '/:token/payments/:id/confirm',
  validate({ params: skemaToken.keys({ id: Joi.number().integer().positive().required() }) }),
  async (req, res) => {
    const hasil = await bayarBagian({
      idPembayaran: req.params.id,
      token: req.params.token,
      metode: 'qris_simulasi',
      lokasi: 'meja',
    });
    res.status(200).json({ status: 'success', data: hasil });
  },
);

// Kelompok I: survei setelah lunas (maks 24 jam, sekali). Analisis AI menyusul di belakang layar
kunjunganPublikRoutes.post('/:token/survey', validate({ params: skemaToken, body: skemaSurvei }), async (req, res) => {
  res.status(201).json({ status: 'success', data: await kirimSurvei(req.params.token, req.body) });
});

export const rekomendasiRoutes = Router();

const batasRekomendasi = batasPermintaan({ nama: 'rekomendasi', maks: 20, jendelaMs: 60 * 1000 });

rekomendasiRoutes.post(
  '/',
  validate({
    body: Joi.object({
      jumlah_orang: Joi.number().integer().min(1).max(30),
      keranjang: Joi.array().items(Joi.number().integer().positive()).max(30).default([]),
      preferensi: Joi.array().items(Joi.string().trim().max(30)).max(10).default([]),
      budget_per_orang: Joi.number().integer().min(0).max(10_000_000),
    }),
  }),
  batasRekomendasi,
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await rekomendasiMenu(req.body) });
  },
);
