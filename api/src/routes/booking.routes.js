/**
 * Kelompok D: booking (docs/kontrak-api.md).
 *
 * Pelanggan (publik, tanpa login):
 *   GET   /api/v1/public/bookings/dates                pilihan tanggal, hari ini sampai batas paling jauh
 *   GET   /api/v1/public/bookings/slots?tanggal=       jam yang masih bisa dipilih pada satu tanggal
 *   POST  /api/v1/public/bookings                      booking baru (5 kali / 10 menit per perangkat)
 *   POST  /api/v1/public/bookings/cek                  cari link booking dengan kode + nomor HP (10 kali / 10 menit)
 *   GET   /api/v1/public/bookings/:token               lihat booking
 *   PATCH /api/v1/public/bookings/:token/cancel        batalkan booking
 *
 * Staf (penerima tamu, waiters, manager; waiters ikut mengurus booking sejak 30 Nov):
 *   GET   /api/v1/bookings?tanggal=&status=&cari=      daftar satu tanggal (+ ringkasan), dibagi per halaman
 *   GET   /api/v1/bookings/dates, /bookings/slots      sama dengan publik, tanpa aturan N jam sebelumnya
 *   POST  /api/v1/bookings                             catat booking (mis. dari WhatsApp), tanpa batas 429
 *   PATCH /api/v1/bookings/:id/status                  batalkan: { "status": "dibatalkan" }
 */
import { Router } from 'express';
import Joi from 'joi';
import { aksesStaf } from '../middlewares/izinkan-peran.js';
import { validate } from '../middlewares/validate.js';
import { batasPermintaan } from '../middlewares/batas-permintaan.js';
import { skemaNomorHp } from '../utils/nomor-hp.js';
import { skemaTanggal } from '../utils/tanggal.js';
import {
  PILIHAN_FILTER_STATUS,
  batalkanBookingPublik,
  batalkanBookingStaf,
  buatBooking,
  cariBookingDenganKode,
  daftarBookingStaf,
  daftarTanggal,
  lihatBookingPublik,
  lihatSlot,
} from '../services/booking.service.js';

const skemaBooking = Joi.object({
  nama: Joi.string().trim().min(2).max(100).required(),
  no_hp: skemaNomorHp.required(),
  jumlah_orang: Joi.number().integer().min(1).max(30).required(),
  tanggal: skemaTanggal.required(),
  jam: Joi.string()
    .pattern(/^([01]\d|2[0-3]):[0-5]\d$/)
    .required()
    .messages({ 'string.pattern.base': 'jam harus berformat HH:MM, contoh 12:30' }),
  catatan: Joi.string().trim().max(200).allow('', null),
});

const skemaSlot = Joi.object({ tanggal: skemaTanggal.required() });
const skemaToken = Joi.object({ token: Joi.string().max(200).required() });
const skemaId = Joi.object({ id: Joi.number().integer().positive().required() });

const skemaDaftar = Joi.object({
  tanggal: skemaTanggal,
  status: Joi.string()
    .valid(...PILIHAN_FILTER_STATUS)
    .default('semua'),
  cari: Joi.string().trim().max(100).allow(''),
  page: Joi.number().integer().min(1).default(1),
  limit: Joi.number().integer().min(1).max(100).default(20),
});

// Booking hanya bisa dibatalkan lewat sini; `hadir` terisi otomatis lewat POST /sessions atau POST /queue
const skemaStatus = Joi.object({ status: Joi.string().valid('dibatalkan').required() });

// Batas dihitung SETELAH validasi: salah ketik nomor HP tidak menghabiskan jatah 5 kali
const batasBooking = batasPermintaan({ nama: 'booking_publik', maks: 5, jendelaMs: 10 * 60 * 1000 });

/**
 * Cek booking dengan kode + nomor HP (revisi 7 Des). Kode boleh ditulis huruf kecil atau tanpa "BK-" ("a7k2" ->
 * "BK-A7K2"). Dibatasi 10 kali per 10 menit per perangkat supaya kode tidak bisa ditebak beramai-ramai.
 */
const skemaCekBooking = Joi.object({
  kode: Joi.string()
    .trim()
    .max(20)
    .custom((nilai, helpers) => {
      const rapi = nilai.toUpperCase().replace(/\s+/g, '').replace(/^BK-?/, '');
      return /^[A-Z0-9]{4}$/.test(rapi) ? `BK-${rapi}` : helpers.error('any.invalid');
    })
    .required()
    .messages({ 'any.invalid': 'Kode booking tidak valid, contoh BK-A7K2' }),
  no_hp: skemaNomorHp.required(),
});
const batasCekBooking = batasPermintaan({
  nama: 'cek_booking',
  maks: 10,
  jendelaMs: 10 * 60 * 1000,
  pesan: 'Terlalu banyak percobaan, tunggu beberapa menit',
});

// ----- Pelanggan -----

export const bookingPublikRoutes = Router();

// /dates dan /slots didaftarkan sebelum /:token supaya tidak dianggap token
bookingPublikRoutes.get('/dates', async (_req, res) => {
  res.status(200).json({ status: 'success', data: await daftarTanggal() });
});

bookingPublikRoutes.get('/slots', validate({ query: skemaSlot }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await lihatSlot(req.validatedQuery.tanggal) });
});

bookingPublikRoutes.post('/', validate({ body: skemaBooking }), batasBooking, async (req, res) => {
  res.status(201).json({ status: 'success', data: await buatBooking(req.body) });
});

// Didaftarkan sebelum /:token (beda metode, tetapi tetap dijaga urutannya)
bookingPublikRoutes.post('/cek', validate({ body: skemaCekBooking }), batasCekBooking, async (req, res) => {
  res.status(200).json({ status: 'success', data: await cariBookingDenganKode(req.body) });
});

bookingPublikRoutes.get('/:token', validate({ params: skemaToken }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await lihatBookingPublik(req.params.token) });
});

bookingPublikRoutes.patch('/:token/cancel', validate({ params: skemaToken }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await batalkanBookingPublik(req.params.token) });
});

// ----- Penerima tamu, waiters, manager -----

export const bookingStafRoutes = Router();
const akses = aksesStaf('penerima_tamu', 'waiters');

bookingStafRoutes.get('/', akses, validate({ query: skemaDaftar }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await daftarBookingStaf(req.validatedQuery) });
});

bookingStafRoutes.get('/dates', akses, async (_req, res) => {
  res.status(200).json({ status: 'success', data: await daftarTanggal({ staf: true }) });
});

bookingStafRoutes.get('/slots', akses, validate({ query: skemaSlot }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await lihatSlot(req.validatedQuery.tanggal, { staf: true }) });
});

bookingStafRoutes.post('/', akses, validate({ body: skemaBooking }), async (req, res) => {
  res.status(201).json({ status: 'success', data: await buatBooking(req.body, { idStaf: req.user.id }) });
});

bookingStafRoutes.patch('/:id/status', akses, validate({ params: skemaId, body: skemaStatus }), async (req, res) => {
  res.status(200).json({ status: 'success', data: await batalkanBookingStaf(req.params.id) });
});
