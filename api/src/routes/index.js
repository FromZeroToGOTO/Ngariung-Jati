import { Router } from 'express';
import healthRoutes from './health.routes.js';
import authRoutes from './auth.routes.js';
import settingsRoutes from './settings.routes.js';
import antreanPublikRoutes from './antrean-publik.routes.js';
import antreanRoutes from './antrean.routes.js';
import mejaRoutes from './meja.routes.js';
import kunjunganRoutes from './kunjungan.routes.js';
import internalRoutes from './internal.routes.js';
import asistenPublikRoutes from './asisten-publik.routes.js';
import { menuPublikRoutes, menuStafRoutes, varianMenuRoutes } from './menu.routes.js';
import { kunjunganPublikRoutes, mejaPublikRoutes, rekomendasiRoutes } from './pemesanan-publik.routes.js';
import { dapurRoutes, pesananRoutes } from './pesanan.routes.js';
import { laporanRoutes, pembayaranRoutes, tagihanRoutes } from './tagihan.routes.js';
import { surveiRoutes } from './survei.routes.js';
import dashboardRoutes from './dashboard.routes.js';
import infoPublikRoutes from './info-publik.routes.js';
import panggilanRoutes from './panggilan.routes.js';
import { ulasanMenuRoutes } from './ulasan-menu.routes.js';
import analitikRoutes from './analitik.routes.js';
import { bookingPublikRoutes, bookingStafRoutes } from './booking.routes.js';
import stokRoutes from './stok.routes.js';

/**
 * Semua route /api/v1 didaftarkan di sini.
 * Tambahkan modul baru (tables, queue, menu, orders, bills, surveys, ...) per file.
 */
const router = Router();

router.use('/health', healthRoutes);
router.use('/auth', authRoutes);
router.use('/settings', settingsRoutes);
router.use('/public/queue', antreanPublikRoutes);
router.use('/queue', antreanRoutes);
router.use('/public/bookings', bookingPublikRoutes);
router.use('/bookings', bookingStafRoutes);
router.use('/tables', mejaRoutes);
router.use('/sessions', kunjunganRoutes);
router.use('/waiter-calls', panggilanRoutes);
router.use('/public/menu', menuPublikRoutes);
router.use('/menu', menuStafRoutes);
router.use('/menu-variants', varianMenuRoutes);
router.use('/stock', stokRoutes);
router.use('/public/tables', mejaPublikRoutes);
router.use('/public/sessions', kunjunganPublikRoutes);
router.use('/public/recommendations', rekomendasiRoutes);
router.use('/kitchen', dapurRoutes);
router.use('/orders', pesananRoutes);
router.use('/bills', tagihanRoutes);
router.use('/payments', pembayaranRoutes);
router.use('/reports', laporanRoutes);
router.use('/surveys', surveiRoutes);
router.use('/menu-reviews', ulasanMenuRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/analytics', analitikRoutes);
router.use('/public/assistant', asistenPublikRoutes);
router.use('/public/info', infoPublikRoutes);
router.use('/internal', internalRoutes);

export default router;
