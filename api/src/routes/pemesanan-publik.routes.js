/**
 * Kelompok F: pemesanan pelanggan lewat QR meja (docs/kontrak-api.md). Publik, tanpa login.
 *   GET  /api/v1/public/tables/:qr_token          meja dari QR + apakah sudah dibuka (tanpa token kunjungan)
 *   POST /api/v1/public/tables/:qr_token/access   tukar PIN kunjungan dengan token kunjungan (batas percobaan)
 *   POST /api/v1/public/tables/:qr_token/orders   kirim pesanan ke dapur, wajib session_token (5 / 5 menit per kunjungan)
 *   GET  /api/v1/public/sessions/:token           pesanan, total sementara, status tagihan
 *   POST /api/v1/public/sessions/:token/call-waiter  panggil pelayan ke meja (5 kali / 10 menit per kunjungan)
 *   PATCH /api/v1/public/sessions/:token/orders/:id/items/:itemId/cancel  pelanggan menghapus menu yang belum dimasak
 *        (10 kali / 10 menit per kunjungan)
 *   POST /api/v1/public/sessions/:token/menu-reviews ulasan menu yang dipesan, setelah lunas (10 kali / 10 menit)
 *   POST /api/v1/public/sessions/:token/pre-order/send     tamu mengirim pre-order-nya ke dapur, boleh dengan isi baru
 *   POST /api/v1/public/sessions/:token/pre-order/cancel   tamu membatalkan pre-order-nya
 *   POST /api/v1/public/sessions/:token/pre-order/respond  tamu menjawab permintaan waiters { setuju }
 *        (ketiganya revisi 7 Des, bersama 10 kali / 10 menit per kunjungan)
 *   POST /api/v1/public/recommendations           saran menu untuk keranjang (20 kali / menit per perangkat)
 */
import { Router } from 'express';
import Joi from 'joi';
import { validate } from '../middlewares/validate.js';
import { batasPermintaan } from '../middlewares/batas-permintaan.js';
import {
  aksesMejaDenganPin,
  batalkanItemOlehPelanggan,
  buatPesanan,
  lihatKunjunganPublik,
  lihatMejaPublik,
  periksaAksesPesananQr,
  tokenSah,
} from '../services/pesanan.service.js';
import { rekomendasiMenu } from '../services/rekomendasi.service.js';
import { buatTagihan, klaimBayarMeja, lihatTagihanPublik } from '../services/tagihan.service.js';
import { kirimSurvei } from '../services/survei.service.js';
import { panggilPelayan } from '../services/panggil-pelayan.service.js';
import { batalkanPreOrderTamu, jawabPermintaanPreOrder, kirimPreOrderTamu } from '../services/pre-order.service.js';
import { kirimUlasanMenu } from '../services/ulasan-menu.service.js';
import { skemaSurvei } from './survei.routes.js';
import { skemaBagiTagihan } from './tagihan.routes.js';

const skemaQr = Joi.object({ qr_token: Joi.string().max(200).required() });
const skemaToken = Joi.object({ token: Joi.string().max(200).required() });
const skemaPin = Joi.object({
  pin: Joi.string().pattern(/^\d{4}$/).required().messages({ 'string.pattern.base': 'PIN harus 4 angka' }),
});
const catatan = Joi.string().trim().max(200).allow('', null);

/**
 * Batas satu pesanan (revisi tim 7 Des): rombongan besar boleh memesan semua menu sekaligus dengan porsi sebanyak
 * yang dibutuhkan. Tetap dibatasi supaya satu kiriman tidak bisa membebani server; 999 = CHECK di order_items
 * (migration 014).
 */
export const MAKS_BARIS_PESANAN = 200;
export const MAKS_PORSI_PER_MENU = 999;

/** Isi pesanan, dipakai juga POST /orders (waiters) dan pre-order dari waiting list */
export const skemaIsiPesanan = Joi.object({
  items: Joi.array()
    .items(
      Joi.object({
        menu_variant_id: Joi.number().integer().positive().required(),
        jumlah: Joi.number().integer().min(1).max(MAKS_PORSI_PER_MENU).required(),
        catatan,
      }),
    )
    .min(1)
    .max(MAKS_BARIS_PESANAN)
    .required(),
  catatan,
});

/**
 * Pembatas yang hanya menghitung token berbentuk sah. Token asal-asalan langsung diteruskan ke service
 * (dijawab 404), supaya tidak membuat catatan baru di memori server untuk setiap token acak.
 */
const hanyaTokenSah = (pembatas, param) => (req, res, next) =>
  tokenSah(req.params[param]) ? pembatas(req, res, next) : next();

// Dihitung per KUNJUNGAN (semua HP di meja itu berbagi jatah), dan hanya setelah token kunjungan dari PIN terbukti
// sah (periksaAksesQr). Dulu dihitung per QR termasuk permintaan yang gagal, jadi orang luar yang pernah scan QR bisa
// mengunci meja 5 menit dengan pesanan palsu
const batasPesanan = batasPermintaan({
  nama: 'pesanan_qr',
  maks: 5,
  jendelaMs: 5 * 60 * 1000,
  pesan: 'Terlalu banyak pesanan, tunggu sebentar',
  kunci: (req) => req.body.session_token,
});

/** Pesanan lewat QR hanya dari HP yang sudah memasukkan PIN: 404 / 409 / 403 sebelum jatah pesanan dihitung */
const periksaAksesQr = async (req, _res, next) => {
  await periksaAksesPesananQr(req.params.qr_token, req.body.session_token);
  next();
};

// PIN 4 angka = 10.000 kemungkinan, jadi percobaan dibatasi dua lapis (hanya QR berbentuk sah yang dihitung):
// per perangkat per meja (salah ketik masih wajar), lalu per meja (menahan tebakan dari banyak perangkat sekaligus)
const SEPULUH_MENIT = 10 * 60 * 1000;
const PESAN_BATAS_PIN = 'Terlalu banyak percobaan PIN, tunggu beberapa menit';
const batasPinPerPerangkat = hanyaTokenSah(
  batasPermintaan({
    nama: 'pin_meja_perangkat',
    maks: 5,
    jendelaMs: SEPULUH_MENIT,
    pesan: PESAN_BATAS_PIN,
    kunci: (req) => `${req.ip}|${req.params.qr_token}`,
  }),
  'qr_token',
);
const batasPinPerMeja = hanyaTokenSah(
  batasPermintaan({ nama: 'pin_meja', maks: 20, jendelaMs: SEPULUH_MENIT, pesan: PESAN_BATAS_PIN, kunci: (req) => req.params.qr_token }),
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

// Panggil pelayan: dihitung per kunjungan (semua HP di meja berbagi jatah). Panggilan yang masih menunggu tidak
// mengirim kabar baru, jadi batas ini hanya menahan HP yang terus menekan
const batasPanggilPelayan = hanyaTokenSah(
  batasPermintaan({
    nama: 'panggil_pelayan',
    maks: 5,
    jendelaMs: SEPULUH_MENIT,
    pesan: 'Terlalu sering memanggil pelayan, tunggu sebentar',
    kunci: (req) => req.params.token,
  }),
  'token',
);

/** Alasan yang bisa dipilih pelanggan saat menghapus menu dari HP meja (1 Des) */
export const ALASAN_BATAL_PELANGGAN = ['Salah pencet', 'Tidak jadi'];
const skemaBatalPelanggan = Joi.object({
  alasan_batal: Joi.string()
    .valid(...ALASAN_BATAL_PELANGGAN)
    .required(),
});

// Hapus menu dari HP: dihitung per kunjungan supaya HP yang terus menekan tidak membanjiri dapur dengan kabar
const batasBatalPelanggan = hanyaTokenSah(
  batasPermintaan({
    nama: 'batal_pelanggan',
    maks: 10,
    jendelaMs: SEPULUH_MENIT,
    pesan: 'Terlalu sering menghapus menu, tunggu sebentar',
    kunci: (req) => req.params.token,
  }),
  'token',
);

/** Ulasan menu: 1-30 menu sekaligus, satu menu sekali per kiriman; teks boleh kosong (hanya bintang) */
const skemaUlasanMenu = Joi.object({
  ulasan: Joi.array()
    .items(
      Joi.object({
        menu_item_id: Joi.number().integer().positive().max(Number.MAX_SAFE_INTEGER).required(),
        rating: Joi.number().integer().min(1).max(5).required(),
        ulasan: Joi.string().trim().max(500).allow('', null),
      }),
    )
    .min(1)
    .max(30)
    .unique('menu_item_id')
    .required(),
});

const batasUlasanMenu = hanyaTokenSah(
  batasPermintaan({
    nama: 'ulasan_menu',
    maks: 10,
    jendelaMs: SEPULUH_MENIT,
    pesan: 'Terlalu sering mengirim ulasan, tunggu sebentar',
    kunci: (req) => req.params.token,
  }),
  'token',
);

export const mejaPublikRoutes = Router();

mejaPublikRoutes.get('/:qr_token', validate({ params: skemaQr }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await lihatMejaPublik(req.params.qr_token) });
});

mejaPublikRoutes.post(
  '/:qr_token/access',
  validate({ params: skemaQr, body: skemaPin }),
  batasPinPerPerangkat,
  batasPinPerMeja,
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await aksesMejaDenganPin(req.params.qr_token, req.body.pin) });
  },
);

mejaPublikRoutes.post(
  '/:qr_token/orders',
  validate({ params: skemaQr, body: skemaIsiPesanan.keys({ session_token: Joi.string().max(200) }) }),
  periksaAksesQr,
  batasPesanan,
  async (req, res) => {
    const hasil = await buatPesanan({
      qrToken: req.params.qr_token,
      tokenKunjungan: req.body.session_token,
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
    // QRIS statis: belum lunas sampai kasir mengonfirmasi uang masuk
    const hasil = await klaimBayarMeja({ idPembayaran: req.params.id, token: req.params.token });
    res.status(200).json({ status: 'success', data: hasil });
  },
);

kunjunganPublikRoutes.post('/:token/call-waiter', validate({ params: skemaToken }), batasPanggilPelayan, async (req, res) => {
  const { panggil_pelayan: waktu, baru } = await panggilPelayan(req.params.token);
  res.status(baru ? 201 : 200).json({ status: 'success', data: { panggil_pelayan: waktu } });
});

// ----- Pre-order di meja (revisi 7 Des): keputusan di tangan tamu -----

// Kirim, batal, dan jawab permintaan berbagi jatah per kunjungan, supaya HP yang terus menekan tidak membanjiri dapur
const batasPreOrderMeja = hanyaTokenSah(
  batasPermintaan({
    nama: 'pre_order_meja',
    maks: 10,
    jendelaMs: SEPULUH_MENIT,
    pesan: 'Terlalu sering, tunggu sebentar',
    kunci: (req) => req.params.token,
  }),
  'token',
);
// Kirim: tanpa isi = pre-order apa adanya; dengan isi = diganti dulu (tamu mengubah di keranjang meja)
const skemaKirimPreOrder = skemaIsiPesanan.fork(['items'], (s) => s.optional());
const skemaJawabPreOrder = Joi.object({ setuju: Joi.boolean().required() });

kunjunganPublikRoutes.post(
  '/:token/pre-order/send',
  validate({ params: skemaToken, body: skemaKirimPreOrder }),
  batasPreOrderMeja,
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await kirimPreOrderTamu(req.params.token, req.body) });
  },
);

kunjunganPublikRoutes.post('/:token/pre-order/cancel', validate({ params: skemaToken }), batasPreOrderMeja, async (req, res) => {
  res.status(200).json({ status: 'success', data: await batalkanPreOrderTamu(req.params.token) });
});

kunjunganPublikRoutes.post(
  '/:token/pre-order/respond',
  validate({ params: skemaToken, body: skemaJawabPreOrder }),
  batasPreOrderMeja,
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await jawabPermintaanPreOrder(req.params.token, req.body) });
  },
);

// Pelanggan menghapus satu menu sendiri, hanya selama belum dimasak (1 Des). Sudah dimasak -> 409, panggil pelayan
kunjunganPublikRoutes.patch(
  '/:token/orders/:id/items/:itemId/cancel',
  validate({
    params: skemaToken.keys({
      id: Joi.number().integer().positive().required(),
      itemId: Joi.number().integer().positive().required(),
    }),
    body: skemaBatalPelanggan,
  }),
  batasBatalPelanggan,
  async (req, res) => {
    const { token, id, itemId } = req.params;
    res.status(200).json({ status: 'success', data: await batalkanItemOlehPelanggan(token, id, itemId, req.body.alasan_batal) });
  },
);

// Kelompok I: ulasan menu setelah lunas (maks 24 jam, setiap menu sekali). Sentimen dianalisis menyusul
kunjunganPublikRoutes.post(
  '/:token/menu-reviews',
  validate({ params: skemaToken, body: skemaUlasanMenu }),
  batasUlasanMenu,
  async (req, res) => {
    res.status(201).json({ status: 'success', data: await kirimUlasanMenu(req.params.token, req.body.ulasan) });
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
      keranjang: Joi.array().items(Joi.number().integer().positive()).max(MAKS_BARIS_PESANAN).default([]),
      preferensi: Joi.array().items(Joi.string().trim().max(30)).max(10).default([]),
      budget_per_orang: Joi.number().integer().min(0).max(10_000_000),
    }),
  }),
  batasRekomendasi,
  async (req, res) => {
    res.status(200).json({ status: 'success', data: await rekomendasiMenu(req.body) });
  },
);
