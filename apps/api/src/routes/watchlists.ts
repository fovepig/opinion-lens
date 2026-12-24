import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../types.js';
import { scanWatchlistHistory } from '../services/history-scan.js';

const watchlistBody = z.object({
  name: z.string().trim().min(1).max(80),
  includeAny: z.array(z.string()).default([]),
  contextAny: z.array(z.string()).default([]),
  excludeAny: z.array(z.string()).default([]),
  strongMarkers: z.array(z.string()).default([]),
  actorMarkers: z.array(z.string()).default([]),
  enabled: z.boolean().optional(),
  showInAlerts: z.boolean().optional(),
  entities: z.array(z.object({
    name: z.string().trim().min(1).max(80),
    terms: z.array(z.string()).default([])
  })).optional()
});

const watchlistUpdate = watchlistBody.partial();

export function registerWatchlistRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/watchlists', async () => ({ items: deps.repo.listWatchlists(true) }));

  app.post('/api/watchlists', async (req, reply) => {
    const body = watchlistBody.parse(req.body);
    try {
      return reply.code(201).send(deps.repo.createWatchlist(body));
    } catch (e) {
      return reply.code(409).send({
        error: { code: 'WATCHLIST_EXISTS', message: e instanceof Error ? e.message : String(e) }
      });
    }
  });

  app.put('/api/watchlists/:id', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const body = watchlistUpdate.parse(req.body);
    const row = deps.repo.updateWatchlist(id, body);
    if (!row) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'watchlist not found' } });
    return row;
  });

  app.delete('/api/watchlists/:id', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const ok = deps.repo.deleteWatchlist(id);
    if (!ok) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'watchlist not found' } });
    return { ok: true };
  });

  // 用该监控词回溯检索库内全部历史条目（并同步/清理 hits）
  app.post('/api/watchlists/:id/scan', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const w = deps.repo.getWatchlist(id);
    if (!w) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'watchlist not found' } });
    return scanWatchlistHistory(deps.repo, w);
  });
}
