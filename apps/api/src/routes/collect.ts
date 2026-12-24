import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../types.js';

const runQuery = z.object({
  wechat: z.coerce.number().int().min(0).max(1).optional()
});

export function registerCollectRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.post('/api/collect/run', async (req, reply) => {
    if (deps.collector.isRunning()) {
      return reply.code(409).send({
        error: { code: 'COLLECT_RUNNING', message: 'a collection run is already in progress' }
      });
    }
    try {
      const q = runQuery.parse(req.query);
      const summary = await deps.collector.runOnce('manual', { includeWechat: q.wechat === 1 });
      return summary;
    } catch (e) {
      return reply.code(500).send({
        error: { code: 'COLLECT_FAILED', message: e instanceof Error ? e.message : String(e) }
      });
    }
  });
}
