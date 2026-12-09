/**
 * Kelompok H: tagihan dan pembayaran SIMULASI (docs/kontrak-api.md).
 *   GET   /api/v1/bills?status=&tanggal=        kasir, manager (dibagi per halaman, bawaan belum_lunas)
 *   PATCH /api/v1/payments/:id/pay              kasir, manager (tunai/QRIS di kasir, atau konfirmasi QRIS dari meja)
 *   PATCH /api/v1/payments/:id/reject           kasir, manager (uang QRIS dari meja tidak ditemukan)
 *   GET   /api/v1/reports/daily?tanggal=        kasir, manager (file .xlsx, ditandai SIMULASI)
 * Buat tagihan: POST /sessions/:id/bill (kunjungan.routes.js) dan POST /public/sessions/:token/bill.
 */
import { Router } from 'express';
import Joi from 'joi';
import { aksesStaf } from '../middlewares/izinkan-peran.js';
import { validate } from '../middlewares/validate.js';
import { bayarBagian, daftarTagihan, tolakKlaim } from '../services/tagihan.service.js';
import { buatLaporanHarian } from '../services/laporan.service.js';
import { hariIniWib, skemaTanggal } from '../utils/tanggal.js';

const id = Joi.number().integer().positive().required();

/** Cara bagi tagihan (kontrak H): dipakai pelanggan (token) dan staf, juga untuk atur ulang pembagian */
export const skemaBagiTagihan = Joi.object({
  metode_split: Joi.string().valid('tidak_dibagi', 'bagi_rata', 'per_item').required(),
  jumlah_bagian: Joi.when('metode_split', {
    is: 'bagi_rata',
    then: Joi.number().integer().min(2).max(30).required(),
    otherwise: Joi.forbidden(),
  }),
  bagian: Joi.when('metode_split', {
    is: 'per_item',
    then: Joi.array()
      .items(
        Joi.object({
          nama_pembayar: Joi.string().trim().max(100).allow('', null),
          // Sama dengan batas pesanan (revisi 7 Des): 999 porsi per menu; satu tagihan bisa berisi banyak pesanan
          items: Joi.array()
            .items(Joi.object({ order_item_id: id, jumlah: Joi.number().integer().min(1).max(999).required() }))
            .min(1)
            .max(1000)
            .required(),
        }),
      )
      .min(2)
      .max(30)
      .required(),
    otherwise: Joi.forbidden(),
  }),
});

export const tagihanRoutes = Router();

tagihanRoutes.get(
  '/',
  aksesStaf('kasir'),
  validate({
    query: Joi.object({
      status: Joi.string().valid('belum_lunas', 'lunas', 'semua').default('belum_lunas'),
      tanggal: skemaTanggal,
      page: Joi.number().integer().min(1).default(1),
      limit: Joi.number().integer().min(1).max(100).default(20),
    }),
  }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await daftarTagihan(req.validatedQuery) });
  },
);

export const pembayaranRoutes = Router();

pembayaranRoutes.patch(
  '/:id/pay',
  aksesStaf('kasir'),
  validate({
    params: Joi.object({ id }),
    body: Joi.object({
      metode: Joi.string().valid('tunai_kasir', 'qris_simulasi').required(),
      // Untuk tunai: dipakai menghitung kembalian (tidak disimpan). Diabaikan untuk QRIS
      uang_diterima: Joi.number().integer().min(0).max(100_000_000),
    }),
  }),
  async (req, res) => {
    const { metode, uang_diterima: uangDiterima } = req.body;
    const hasil = await bayarBagian({
      idPembayaran: req.params.id,
      metode,
      lokasi: 'kasir',
      user: req.user,
      uangDiterima: metode === 'tunai_kasir' ? uangDiterima : undefined,
    });
    res.status(200).json({ status: 'success', data: hasil });
  },
);

// QRIS statis: kasir tidak menemukan uang dari tamu yang menekan "Saya sudah bayar" -> bagian kembali menunggu
pembayaranRoutes.patch('/:id/reject', aksesStaf('kasir'), validate({ params: Joi.object({ id }) }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await tolakKlaim({ idPembayaran: req.params.id }) });
});

export const laporanRoutes = Router();

laporanRoutes.get('/daily', aksesStaf('kasir'), validate({ query: Joi.object({ tanggal: skemaTanggal }) }), async (req, res) => {
  const tanggal = req.validatedQuery.tanggal ?? hariIniWib();
  const { namaFile, isi } = await buatLaporanHarian(tanggal);
  res
    .status(200)
    .set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${namaFile}"`,
      'Cache-Control': 'no-store',
    })
    .send(isi);
});
