import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { env } from './config/env.js';
import apiV1 from './routes/index.js';
import { errorHandler, notFoundHandler } from './middlewares/error-handler.js';
import { tolakKarakterNul } from './middlewares/tolak-karakter-nul.js';

export const createApp = () => {
  const app = express();

  app.disable('x-powered-by');
  // Di server: Caddy ada di depan, jadi IP pengguna asli dibaca dari header proxy (lihat TRUST_PROXY)
  app.set('trust proxy', env.trustProxy);
  app.use(helmet());
  // exposedHeaders: agar frontend di origin lain bisa membaca Retry-After dari jawaban 429
  app.use(cors({ origin: env.corsOrigin, credentials: true, exposedHeaders: ['Retry-After'] }));
  app.use(express.json({ limit: '1mb' }));
  // Karakter NUL membuat PostgreSQL error (500), tolak dengan 400 untuk semua endpoint
  app.use(tolakKarakterNul);

  app.use('/api/v1', apiV1);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
};
