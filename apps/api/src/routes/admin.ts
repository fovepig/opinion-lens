import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../types.js';

const tokenBody = z.object({
  name: z.string().trim().min(1).max(80),
  role: z.enum(['admin', 'operator', 'viewer']).default('operator'),
  expiresInDays: z.coerce.number().int().min(1).max(3650).optional().nullable()
});

export function registerAdminRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/admin/tokens', async (req) => ({
    items: deps.auth.listApiTokens(),
    me: req.auth
  }));

  app.post('/api/admin/tokens', async (req, reply) => {
    if (!req.auth) return reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: '未登录' } });
    const body = tokenBody.parse(req.body ?? {});
    const { token, item } = deps.auth.createApiToken(req.auth, {
      name: body.name,
      role: body.role,
      expiresInDays: body.expiresInDays ?? null
    });
    req.log.info({ tokenId: item.id, role: item.role, name: item.name, by: req.auth.username }, 'api token issued');
    return reply.code(201).send({ token, item });
  });

  app.delete('/api/admin/tokens/:id', async (req, reply) => {
    const id = Number((req.params as { id: string }).id);
    const ok = deps.auth.revokeApiToken(id);
    if (!ok) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Token 不存在或已吊销' } });
    req.log.info({ tokenId: id, by: req.auth?.username }, 'api token revoked');
    return { ok: true };
  });
}
