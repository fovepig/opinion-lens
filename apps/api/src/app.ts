import Fastify, { type FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { ZodError } from 'zod';
import type { AppDeps } from './types.js';
import { registerAuthHook } from './services/auth.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerAdminRoutes } from './routes/admin.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerSourceRoutes } from './routes/sources.js';
import { registerCollectRoutes } from './routes/collect.js';
import { registerRunRoutes } from './routes/runs.js';
import { registerItemRoutes } from './routes/items.js';
import { registerHitRoutes } from './routes/hits.js';
import { registerStatsRoutes } from './routes/stats.js';
import { registerWatchlistRoutes } from './routes/watchlists.js';
import { registerAlertRoutes } from './routes/alerts.js';
import { registerEventRoutes } from './routes/events.js';
import { registerEvidenceRoutes } from './routes/evidence.js';
import { registerWechatManualRoutes } from './routes/wechat-manual.js';

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL || 'info',
      transport: process.env.NODE_ENV !== 'production' && process.env.PRETTY_LOGS === '1'
        ? { target: 'pino-pretty' }
        : undefined
    }
  });

  await app.register(cors, { origin: true });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof ZodError) {
      const message = err.issues.map((i) => `${i.path.join('.') || 'query'}: ${i.message}`).join('; ');
      return reply.code(400).send({ error: { code: 'BAD_REQUEST', message } });
    }
    const statusCode = typeof (err as { statusCode?: unknown }).statusCode === 'number'
      ? (err as { statusCode: number }).statusCode
      : 500;
    const message = err instanceof Error ? err.message : String(err);
    if (statusCode >= 500) req.log.error({ err }, 'request failed');
    return reply.code(statusCode).send({
      error: { code: statusCode === 404 ? 'NOT_FOUND' : (statusCode >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST'), message }
    });
  });

  registerAuthHook(app, deps.auth);
  registerAuthRoutes(app, deps);
  registerAdminRoutes(app, deps);
  registerHealthRoutes(app, deps);
  registerSourceRoutes(app, deps);
  registerCollectRoutes(app, deps);
  registerRunRoutes(app, deps);
  registerItemRoutes(app, deps);
  registerHitRoutes(app, deps);
  registerStatsRoutes(app, deps);
  registerWatchlistRoutes(app, deps);
  registerAlertRoutes(app, deps);
  registerEventRoutes(app, deps);
  registerEvidenceRoutes(app, deps);
  registerWechatManualRoutes(app, deps);

  const indexFile = path.join(deps.config.webDist, 'index.html');
  if (existsSync(indexFile)) {
    await app.register(fastifyStatic, {
      root: deps.config.webDist,
      prefix: '/',
      index: ['index.html']
    });
  } else {
    app.get('/', async (_req, reply) => {
      return reply.type('text/plain').send(
        'opinion-platform API is running. Build the web dashboard (pnpm --filter @opinion/web build) to serve it here.\n'
      );
    });
  }

  return app;
}
