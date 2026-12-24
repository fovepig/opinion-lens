import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../types.js';

const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(20)
});

export function registerRunRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/runs', async (req) => {
    const q = listQuery.parse(req.query);
    return { items: deps.repo.listRuns(q.limit) };
  });

  app.get('/api/runs/:id', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    if (!Number.isFinite(id)) {
      return reply.code(400).send({ error: { code: 'BAD_REQUEST', message: 'invalid run id' } });
    }
    const detail = deps.repo.getRun(id);
    if (!detail.run) {
      return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'run not found' } });
    }
    return detail;
  });

  app.get('/api/scheduler/status', async () => deps.scheduler.status());
}
