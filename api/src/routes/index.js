import { Router } from 'express';
import healthRoutes from './health.routes.js';

/**
 * Semua route /api/v1 didaftarkan di sini.
 * Tambahkan modul baru (auth, tables, queue, menu, orders, bills, surveys, ...) per file.
 */
const router = Router();

router.use('/health', healthRoutes);

export default router;
