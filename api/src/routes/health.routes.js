import { Router } from 'express';
import { pingDatabase } from '../db/knex.js';

const router = Router();

router.get('/', async (_req, res) => {
  const dbUp = await pingDatabase();
  res.status(200).json({
    status: 'success',
    data: {
      service: 'sumping-api',
      uptimeSeconds: Math.round(process.uptime()),
      database: dbUp ? 'up' : 'down',
      time: new Date().toISOString(),
    },
  });
});

export default router;
