import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../types.js';

export function registerHealthRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/health', async () => {
    const upstream = await deps.client.health();
    return {
      status: 'ok',
      time: new Date().toISOString(),
      upstream: { ok: upstream.ok, latencyMs: upstream.latencyMs, error: upstream.error ?? null },
      scheduler: deps.scheduler.status()
    };
  });
}
