import { Router } from 'express';
import healthRoutes from './health.routes.js';
import authRoutes from './auth.routes.js';
import settingsRoutes from './settings.routes.js';
import antreanPublikRoutes from './antrean-publik.routes.js';

/**
 * Semua route /api/v1 didaftarkan di sini.
 * Tambahkan modul baru (tables, queue, menu, orders, bills, surveys, ...) per file.
 */
const router = Router();

router.use('/health', healthRoutes);
router.use('/auth', authRoutes);
router.use('/settings', settingsRoutes);
router.use('/public/queue', antreanPublikRoutes);

export default router;
