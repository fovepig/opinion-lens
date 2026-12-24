import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../types.js';

const itemsQuery = z.object({
  source: z.string().max(80).optional(),
  keyword: z.string().max(100).optional(),
  since: z.string().max(40).optional(),
  hit_only: z.coerce.number().int().min(0).max(1).optional(),
  watchlist: z.coerce.number().int().positive().optional(),
  entity: z.string().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0)
});

export function registerItemRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/items', async (req) => {
    const q = itemsQuery.parse(req.query);
    return deps.repo.listItems({
      source: q.source, keyword: q.keyword, since: q.since, hitOnly: q.hit_only === 1,
      watchlist: q.watchlist, entity: q.entity, limit: q.limit, offset: q.offset
    });
  });
}
