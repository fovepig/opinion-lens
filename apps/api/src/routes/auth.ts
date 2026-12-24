import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppDeps } from '../types.js';
import { parseCookies, SESSION_COOKIE, type AuthUserView } from '../services/auth.js';

const loginBody = z.object({
  username: z.string().trim().max(120).optional(),
  password: z.string().max(300).optional(),
  token: z.string().trim().max(300).optional()
});

export function registerAuthRoutes(app: FastifyInstance, deps: AppDeps): void {
  app.get('/api/auth/status', async () => ({
    authRequired: true,
    provider: 'local-sso',
    methods: ['username-password', 'api-token']
  }));

  app.post('/api/auth/login', async (req, reply) => {
    const body = loginBody.parse(req.body ?? {});
    let user: AuthUserView | null = null;
    let via: 'password' | 'token' = 'password';
    if (body.token) {
      const ctx = deps.auth.verifyApiToken(body.token.trim());
      if (ctx) {
        user = { id: ctx.userId, username: ctx.username, displayName: ctx.displayName, role: ctx.role };
        via = 'token';
      }
    } else if (body.username && body.password) {
      user = deps.auth.authenticateCredentials(body.username.trim(), body.password);
    }
    if (!user) {
      return reply.code(401).send({ error: { code: 'INVALID_CREDENTIALS', message: '账号或密码/Tokens 错误' } });
    }
    const sess = deps.auth.createSession(user, req.ip, String(req.headers['user-agent'] || ''));
    reply.header('Set-Cookie', `${SESSION_COOKIE}=${encodeURIComponent(sess.token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${sess.maxAgeSec}`);
    return { ok: true, user, via, expiresAt: sess.expiresAt };
  });

  app.get('/api/auth/me', async (req) => {
    const ctx = deps.auth.resolveRequest(req as unknown as { headers: Record<string, unknown>; query?: Record<string, unknown> });
    if (!ctx) return { authenticated: false };
    return {
      authenticated: true,
      user: { id: ctx.userId, username: ctx.username, displayName: ctx.displayName, role: ctx.role },
      via: ctx.via
    };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    const cookies = parseCookies(String(req.headers['cookie'] || ''));
    if (cookies[SESSION_COOKIE]) deps.auth.revokeSession(cookies[SESSION_COOKIE]);
    reply.header('Set-Cookie', `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
    return { ok: true };
  });
}
