import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../types.js';

const hitsQuery = z.object({
  tier: z.enum(['core', 'actor', 'related', 'noise']).optional(),
  source: z.string().max(80).optional(),
  watchlist: z.coerce.number().int().positive().optional(),
  entity: z.string().max(120).optional(),
  keyword: z.string().max(100).optional(),
  since: z.string().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0)
});

export function registerHitRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/hits', async (req) => {
    const q = hitsQuery.parse(req.query);
    return deps.repo.listHits(q);
  });
}
