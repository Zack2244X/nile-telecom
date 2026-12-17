import express from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';
import { getDb } from './db/sqlite.js';
import { apiRateLimiter } from './middleware/rateLimit.js';
import { adminRouter } from './routes/admin.routes.js';
import { authRouter } from './routes/auth.routes.js';
import { customerRouter } from './routes/customer.routes.js';
import { ownerRouter } from './routes/owner.routes.js';
import { docsRouter } from './routes/openapi.js';
import { AppError, asyncHandler, errorHandler, ok } from './utils/errors.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: false, // Vite/ApexCharts inline scripts & styles in preview
      crossOriginEmbedderPolicy: false,
      frameguard: false, // AI Studio preview runs inside an iframe
    }),
  );

  const allowedOrigin = process.env.APP_URL || true;
  app.use(
    cors({
      origin: allowedOrigin,
      credentials: true,
    }),
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use('/api/v1', apiRateLimiter);

  app.get(
    '/api/v1/health',
    asyncHandler(async (_req, res) => {
      const db = getDb();
      const wal = db.pragma('journal_mode', { simple: true });
      const tables = db
        .prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
        .get() as { c: number };
      return ok(res, {
        status: 'ok',
        journalMode: String(wal),
        tables: tables.c,
        timestamp: new Date().toISOString(),
      });
    }),
  );

  app.use('/api/v1/docs', docsRouter);
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/portal', customerRouter);
  app.use('/api/v1/admin', adminRouter);
  app.use('/api/v1/owner', ownerRouter);

  app.use('/api', (_req, _res, next) => {
    next(new AppError(404, 'NOT_FOUND', 'API endpoint not found'));
  });

  app.use(errorHandler);
  return app;
}
