import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../types.js';

const listQuery = z.object({
  unread: z.coerce.number().int().min(0).max(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  watchlist: z.coerce.number().int().positive().optional(),
  entity: z.string().max(120).optional()
});

export function registerAlertRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/alerts', async (req) => {
    const q = listQuery.parse(req.query);
    return deps.repo.listAlerts(q.unread === 1, q.limit, { watchlist: q.watchlist, entity: q.entity });
  });

  app.get('/api/alerts/unread_count', async () => ({ unread: deps.repo.unreadAlertsCount() }));

  app.post('/api/alerts/:id/read', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const ok = deps.repo.markAlertRead(id);
    if (!ok) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'alert not found' } });
    return { ok: true, unread: deps.repo.unreadAlertsCount() };
  });

  app.post('/api/alerts/read-all', async () => ({ ok: true, changed: deps.repo.markAllAlertsRead(), unread: deps.repo.unreadAlertsCount() }));
}
