import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import { env, corsOrigins } from './env';
import { prisma } from './db';
import crm from './routes/crm/index';
import erp from './routes/erp/index';
import { errorHandler, notFoundHandler } from './lib/errorHandler';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (env.TRUST_PROXY) app.set('trust proxy', /^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : env.TRUST_PROXY);
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  // CORS for the two websites only (credentials are needed for the refresh cookie).
  app.use((req, res, next) => {
    const o = req.headers.origin;
    if (o && corsOrigins.includes(o)) {
      res.setHeader('Access-Control-Allow-Origin', o);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Workspace');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(o && corsOrigins.includes(o) ? 204 : 403);
    next();
  });
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use('/api', rateLimit({ windowMs: 60_000, limit: env.NODE_ENV === 'test' ? 100000 : 600, standardHeaders: 'draft-7', legacyHeaders: false }));
  app.get('/api/health', async (_req, res) => {
    try { await prisma.$queryRawUnsafe('SELECT 1'); res.json({ ok: true, db: 'up', time: new Date().toISOString() }); }
    catch { res.status(503).json({ ok: false, db: 'down' }); }
  });
  app.use('/api/crm', crm);
  app.use('/api/erp', erp);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
