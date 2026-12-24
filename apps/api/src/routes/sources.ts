import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../types.js';

export function registerSourceRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/sources', async () => {
    return { items: deps.repo.listSources() };
  });
}
