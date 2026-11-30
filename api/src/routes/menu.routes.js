/**
 * Kelompok E: menu (docs/kontrak-api.md).
 *   GET   /api/v1/public/menu?kategori=&cari=&tag=      publik, hanya menu aktif
 *   GET   /api/v1/public/menu/:id/reviews?page=&limit=  publik, teks ulasan satu menu (terbaru di atas)
 *   GET   /api/v1/menu?kategori=&cari=&tag=&aktif=semua  semua staf (+ aktif, kelas_masak)
 *   PATCH /api/v1/menu/:id/availability                  waiters, dapur, manager (semua ukuran habis/ada)
 *   PATCH /api/v1/menu-variants/:id/availability         waiters, dapur, manager (satu ukuran habis/ada)
 *   PATCH /api/v1/menu/:id                               manager (ubah data menu, kirim kolom yang diubah saja)
 *   PATCH /api/v1/menu-variants/:id                      manager (ubah nama ukuran, harga, aktif)
 */
import { Router } from 'express';
import Joi from 'joi';
import { aksesStaf } from '../middlewares/izinkan-peran.js';
import { validate } from '../middlewares/validate.js';
import {
  KATEGORI,
  daftarMenu,
  ubahKetersediaanMenu,
  ubahKetersediaanVarian,
  ubahMenu,
  ubahVarian,
} from '../services/menu.service.js';
import { daftarUlasanPublik } from '../services/ulasan-menu.service.js';

const filterMenu = {
  kategori: Joi.string().valid(...KATEGORI.map((k) => k.kategori)),
  cari: Joi.string().trim().max(50).allow(''),
  tag: Joi.string().trim().max(30).pattern(/^[a-z0-9_]+$/),
};

const skemaId = Joi.object({ id: Joi.number().integer().positive().max(Number.MAX_SAFE_INTEGER).required() });
const skemaKetersediaan = Joi.object({ tersedia: Joi.boolean().required() });

const PESAN_MINIMAL_SATU = { 'object.min': 'Kirim minimal satu kolom yang diubah' };

/** PATCH /menu/:id: kolom yang dikirim saja. Teks kosong ("") untuk kolom opsional = dikosongkan */
const skemaUbahMenu = Joi.object({
  nama: Joi.string().trim().min(1).max(100),
  kategori: Joi.string().valid(...KATEGORI.map((k) => k.kategori)),
  deskripsi: Joi.string().trim().max(500).allow('', null),
  satuan: Joi.string().trim().max(50).allow('', null),
  tag: Joi.array()
    .items(Joi.string().trim().lowercase().max(30).pattern(/^[a-z0-9_]+$/).messages({ 'string.pattern.base': 'tag hanya huruf kecil, angka, dan _' }))
    .max(10)
    .unique(),
  kelas_masak: Joi.string().valid('cepat', 'normal', 'lama'),
  andalan: Joi.boolean(),
  // Hanya https: link seperti javascript:... bisa dipakai menyerang halaman yang menampilkan foto
  foto_url: Joi.string().trim().max(500).uri({ scheme: ['https'] }).allow('', null).messages({ 'string.uriCustomScheme': 'foto_url harus link https://' }),
  aktif: Joi.boolean(),
})
  .min(1)
  .messages(PESAN_MINIMAL_SATU);

/** PATCH /menu-variants/:id. Harga sama batasnya dengan upload analitik (1 - 1.000.000) */
const skemaUbahVarian = Joi.object({
  nama: Joi.string().trim().min(1).max(50),
  harga: Joi.number().integer().min(1).max(1_000_000),
  aktif: Joi.boolean(),
})
  .min(1)
  .messages(PESAN_MINIMAL_SATU);

export const menuPublikRoutes = Router();

menuPublikRoutes.get('/', validate({ query: Joi.object(filterMenu) }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await daftarMenu(req.validatedQuery) });

// Teks ulasan satu menu (tombol "Lihat ulasan"), anonim. Rata-rata bintang ada di field `rating` GET /public/menu
menuPublikRoutes.get(
  '/:id/reviews',
  validate({
    params: skemaId,
    query: Joi.object({
      page: Joi.number().integer().min(1).max(1000).default(1),
      limit: Joi.number().integer().min(1).max(50).default(10),
    }),
  }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await daftarUlasanPublik(req.params.id, req.validatedQuery) });
  },
);
});

export const menuStafRoutes = Router();

menuStafRoutes.get(
  '/',
  aksesStaf('penerima_tamu', 'waiters', 'dapur', 'kasir'),
  validate({ query: Joi.object({ ...filterMenu, aktif: Joi.string().valid('semua') }) }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await daftarMenu(req.validatedQuery, { untukStaf: true }) });
  },
);

menuStafRoutes.patch(
  '/:id/availability',
  aksesStaf('waiters', 'dapur'),
  validate({ params: skemaId, body: skemaKetersediaan }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await ubahKetersediaanMenu(req.params.id, req.body.tersedia) });
  },
);

menuStafRoutes.patch('/:id', aksesStaf(), validate({ params: skemaId, body: skemaUbahMenu }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await ubahMenu(req.params.id, req.body) });
});

export const varianMenuRoutes = Router();

varianMenuRoutes.patch('/:id', aksesStaf(), validate({ params: skemaId, body: skemaUbahVarian }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await ubahVarian(req.params.id, req.body) });
});

varianMenuRoutes.patch(
  '/:id/availability',
  aksesStaf('waiters', 'dapur'),
  validate({ params: skemaId, body: skemaKetersediaan }),
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await ubahKetersediaanVarian(req.params.id, req.body.tersedia) });
  },
);
