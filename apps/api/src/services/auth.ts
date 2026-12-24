import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import type { AppConfig } from '../config.js';

export type AuthRole = 'admin' | 'operator' | 'viewer';

export interface AuthContext {
  userId: number;
  username: string;
  displayName: string;
  role: AuthRole;
  via: 'session' | 'token';
  sessionId?: number;
  tokenId?: number;
}

export interface AuthUserView {
  id: number;
  username: string;
  displayName: string;
  role: AuthRole;
}

export interface ApiTokenView {
  id: number;
  name: string;
  tokenPrefix: string;
  role: AuthRole;
  username: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  status: 'active' | 'revoked' | 'expired';
}

declare module 'fastify' {
  interface FastifyRequest {
    auth?: AuthContext;
  }
}

export const SESSION_COOKIE = 'ol_session';

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k) {
      try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
    }
  }
  return out;
}

function sha256(s: string): string {
  return crypto.createHash('sha256').update(s).digest('hex');
}

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 32).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function verifyPassword(password: string, stored: string): boolean {
  try {
    const [kind, salt, hash] = stored.split('$');
    if (kind !== 'scrypt' || !salt || !hash) return false;
    const got = crypto.scryptSync(password, salt, 32);
    const want = Buffer.from(hash, 'hex');
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  } catch {
    return false;
  }
}

interface UserRow {
  id: number;
  username: string;
  display_name: string;
  password_hash: string;
  role: string;
  enabled: number;
}

export class AuthService {
  constructor(private readonly db: DatabaseSync, private readonly config: AppConfig) {}

  private get(sql: string, ...params: unknown[]): Record<string, unknown> | undefined {
    return this.db.prepare(sql).get(...(params as never[])) as Record<string, unknown> | undefined;
  }

  private all(sql: string, ...params: unknown[]): Record<string, unknown>[] {
    return this.db.prepare(sql).all(...(params as never[])) as Record<string, unknown>[];
  }

  private run(sql: string, ...params: unknown[]): { changes: number; lastInsertRowid: number } {
    const r = this.db.prepare(sql).run(...(params as never[]));
    return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
  }

  /** 首次启动时创建默认管理员（凭据来自 SSO_ADMIN_USER / SSO_ADMIN_PASSWORD） */
  ensureBootstrapAdmin(): void {
    const existing = this.get('SELECT COUNT(*) AS c FROM sso_users');
    if (Number(existing?.c ?? 0) > 0) return;
    const username = (this.config.ssoAdminUser || 'admin').trim() || 'admin';
    let password = this.config.ssoAdminPassword || '';
    if (!password) {
      password = crypto.randomBytes(12).toString('base64url');
      console.warn(`[auth] SSO_ADMIN_PASSWORD not set; generated bootstrap admin password for '${username}': ${password}`);
    }
    this.run(
      `INSERT INTO sso_users(username, display_name, password_hash, role, enabled, created_at)
       VALUES(?, ?, ?, 'admin', 1, ?)`,
      username, username, hashPassword(password), new Date().toISOString()
    );
    console.warn(`[auth] bootstrapped SSO admin user '${username}'`);
  }

  private toUser(row: Record<string, unknown>): AuthUserView {
    const role = String(row.role || 'viewer') as AuthRole;
    return {
      id: Number(row.id),
      username: String(row.username),
      displayName: String(row.display_name || row.username),
      role: ['admin', 'operator', 'viewer'].includes(role) ? role : 'viewer'
    };
  }

  authenticateCredentials(username: string, password: string): AuthUserView | null {
    const row = this.get('SELECT * FROM sso_users WHERE username=? AND enabled=1', username) as UserRow | undefined;
    if (!row || !verifyPassword(password, String(row.password_hash))) return null;
    this.run('UPDATE sso_users SET last_login_at=? WHERE id=?', new Date().toISOString(), row.id);
    return this.toUser(row as unknown as Record<string, unknown>);
  }

  createSession(user: AuthUserView, ip?: string, ua?: string): { token: string; expiresAt: string; maxAgeSec: number } {
    const raw = `ol_sess_${crypto.randomBytes(32).toString('base64url')}`;
    const days = Math.max(1, this.config.ssoSessionDays || 7);
    const maxAgeSec = days * 86400;
    const expiresAt = new Date(Date.now() + maxAgeSec * 1000).toISOString();
    const now = new Date().toISOString();
    this.run(
      `INSERT INTO sessions(token_hash, user_id, created_at, expires_at, ip, user_agent, last_seen_at)
       VALUES(?, ?, ?, ?, ?, ?, ?)`,
      sha256(raw), user.id, now, expiresAt, ip || null, ua || null, now
    );
    return { token: raw, expiresAt, maxAgeSec };
  }

  verifySession(raw: string): AuthContext | null {
    if (!raw) return null;
    const row = this.get(
      `SELECT s.id AS session_id, s.expires_at, u.id, u.username, u.display_name, u.role, u.enabled
       FROM sessions s JOIN sso_users u ON u.id=s.user_id WHERE s.token_hash=?`,
      sha256(raw)
    );
    if (!row || Number(row.enabled) !== 1) return null;
    if (new Date(String(row.expires_at)).getTime() <= Date.now()) {
      this.run('DELETE FROM sessions WHERE id=?', Number(row.session_id));
      return null;
    }
    this.run('UPDATE sessions SET last_seen_at=? WHERE id=?', new Date().toISOString(), Number(row.session_id));
    const user = this.toUser(row);
    return { userId: user.id, username: user.username, displayName: user.displayName, role: user.role, via: 'session', sessionId: Number(row.session_id) };
  }

  revokeSession(raw: string): void {
    if (!raw) return;
    this.run('DELETE FROM sessions WHERE token_hash=?', sha256(raw));
  }

  verifyApiToken(raw: string): AuthContext | null {
    if (!raw) return null;
    const row = this.get(
      `SELECT t.id AS token_id, t.role AS token_role, t.expires_at AS token_expires_at, t.revoked_at,
              u.id, u.username, u.display_name, u.role, u.enabled
       FROM api_tokens t JOIN sso_users u ON u.id=t.user_id WHERE t.token_hash=?`,
      sha256(raw)
    );
    if (!row || Number(row.enabled) !== 1 || row.revoked_at) return null;
    if (row.token_expires_at && new Date(String(row.token_expires_at)).getTime() <= Date.now()) return null;
    this.run('UPDATE api_tokens SET last_used_at=? WHERE id=?', new Date().toISOString(), Number(row.token_id));
    const userRole = String(row.token_role || row.role || 'viewer') as AuthRole;
    const role: AuthRole = ['admin', 'operator', 'viewer'].includes(userRole) ? userRole : 'viewer';
    return {
      userId: Number(row.id),
      username: String(row.username),
      displayName: String(row.display_name || row.username),
      role,
      via: 'token',
      tokenId: Number(row.token_id)
    };
  }

  createApiToken(owner: AuthContext | AuthUserView, input: { name: string; role: AuthRole; expiresInDays?: number | null }): { token: string; item: ApiTokenView } {
    const raw = `ol_${crypto.randomBytes(24).toString('base64url')}`;
    const prefix = raw.slice(0, 10);
    const now = new Date().toISOString();
    const expiresAt = input.expiresInDays && input.expiresInDays > 0
      ? new Date(Date.now() + input.expiresInDays * 86400000).toISOString()
      : null;
    const ownerId = 'userId' in owner ? owner.userId : owner.id;
    const r = this.run(
      `INSERT INTO api_tokens(name, token_hash, token_prefix, user_id, role, created_at, expires_at)
       VALUES(?, ?, ?, ?, ?, ?, ?)`,
      input.name, sha256(raw), prefix, ownerId, input.role, now, expiresAt
    );
    const item = this.listApiTokens().find((t) => t.id === r.lastInsertRowid);
    return { token: raw, item: item! };
  }

  listApiTokens(): ApiTokenView[] {
    const rows = this.all(
      `SELECT t.id, t.name, t.token_prefix, t.role, t.created_at, t.expires_at, t.last_used_at, t.revoked_at, u.username
       FROM api_tokens t JOIN sso_users u ON u.id=t.user_id ORDER BY t.id DESC`
    );
    return rows.map((r) => {
      let status: 'active' | 'revoked' | 'expired' = 'active';
      if (r.revoked_at) status = 'revoked';
      else if (r.expires_at && new Date(String(r.expires_at)).getTime() <= Date.now()) status = 'expired';
      return {
        id: Number(r.id),
        name: String(r.name),
        tokenPrefix: String(r.token_prefix),
        role: String(r.role || 'viewer') as AuthRole,
        username: String(r.username),
        createdAt: String(r.created_at),
        expiresAt: r.expires_at ? String(r.expires_at) : null,
        lastUsedAt: r.last_used_at ? String(r.last_used_at) : null,
        revokedAt: r.revoked_at ? String(r.revoked_at) : null,
        status
      };
    });
  }

  revokeApiToken(id: number): boolean {
    return this.run('UPDATE api_tokens SET revoked_at=? WHERE id=? AND revoked_at IS NULL', new Date().toISOString(), id).changes > 0;
  }

  /** 从 Authorization: Bearer / X-API-Key / ?token= / session cookie 解析认证上下文 */
  resolveRequest(req: { headers: Record<string, unknown>; query?: Record<string, unknown> }): AuthContext | null {
    const authHeader = String(req.headers['authorization'] || '');
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    const apiKeyHeader = String(req.headers['x-api-key'] || '').trim();
    const queryToken = req.query && typeof req.query.token === 'string' ? req.query.token.trim() : '';
    const rawToken = bearer || apiKeyHeader || queryToken;
    if (rawToken) {
      const viaToken = this.verifyApiToken(rawToken);
      if (viaToken) return viaToken;
      // 也允许把 session token 当 Bearer 使用
      const viaSess = this.verifySession(rawToken);
      if (viaSess) return viaSess;
    }
    const cookies = parseCookies(String(req.headers['cookie'] || ''));
    const sess = cookies[SESSION_COOKIE];
    if (sess) {
      const ctx = this.verifySession(sess);
      if (ctx) return ctx;
    }
    return null;
  }
}

export function registerAuthHook(app: FastifyInstance, auth: AuthService): void {
  app.addHook('onRequest', async (req, reply) => {
    const url = req.url || '';
    if (!url.startsWith('/api/')) return;
    if (req.method === 'OPTIONS') return;
    const path = url.split('?')[0];
    if (path.startsWith('/api/auth/')) return; // 登录/登出/me 自行处理
    const ctx = auth.resolveRequest(req as unknown as { headers: Record<string, unknown>; query?: Record<string, unknown> });
    if (!ctx) {
      return reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: '未登录或 Token 无效，请先 SSO 登录或携带 API Token' } });
    }
    req.auth = ctx;
    if (path.startsWith('/api/admin/') && ctx.role !== 'admin') {
      return reply.code(403).send({ error: { code: 'FORBIDDEN', message: '需要管理员权限' } });
    }
    if (!['GET', 'HEAD'].includes(req.method) && ctx.role === 'viewer') {
      return reply.code(403).send({ error: { code: 'FORBIDDEN', message: '只读 Token 不能执行写操作' } });
    }
  });
}
