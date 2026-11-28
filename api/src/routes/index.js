import { Router } from 'express';
import healthRoutes from './health.routes.js';
import authRoutes from './auth.routes.js';
import settingsRoutes from './settings.routes.js';
import antreanPublikRoutes from './antrean-publik.routes.js';
import antreanRoutes from './antrean.routes.js';
import mejaRoutes from './meja.routes.js';
import kunjunganRoutes from './kunjungan.routes.js';
import bookingPublikRoutes from './booking-publik.routes.js';
import bookingRoutes from './booking.routes.js';
import { menuPublik, menuStaf, rekomendasi, varianStaf } from './menu.routes.js';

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
router.use('/tables', mejaRoutes);
router.use('/sessions', kunjunganRoutes);
router.use('/public/bookings', bookingPublikRoutes);
router.use('/bookings', bookingRoutes);
router.use('/public/menu', menuPublik);
router.use('/public/recommendations', rekomendasi);
router.use('/menu', menuStaf);
router.use('/menu-variants', varianStaf);

export default router;
