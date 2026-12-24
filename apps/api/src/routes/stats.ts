import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../types.js';

export function registerStatsRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/stats/overview', async () => deps.repo.statsOverview());
  app.get('/api/stats/sources', async () => ({ items: deps.repo.statsSources() }));
}
