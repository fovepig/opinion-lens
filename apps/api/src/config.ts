import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync, readFileSync } from 'node:fs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

export interface AppConfig {
  root: string;
  port: number;
  host: string;
  upstreamBase: string;
  upstreamTimeoutMs: number;
  dbPath: string;
  dataDir: string;
  webDist: string;
  collectCron: string;
  collectOnStart: boolean;
  collectConcurrency: number;
  collectLimit: number;
  enabledSources: string[];
  disabledSources: string[];
  adminToken: string;
  alertWebhookUrl: string;
  wechatSearchApi: string;
  wechatApiKey: string;
  wechatCookie: string;
  wechatCollect: boolean;
  wechatMaxQueries: number;
  wechatLimit: number;
  wechatCooldownMinutes: number;
  wechatManualQueries: string[];
  wechatManualSince: string;
  wechatManualUntil: string;
  wechatCronEvery: number;
  wechatAutoTermTimeout: number;
  customMaxQueries: number;
  ssoAdminUser: string;
  ssoAdminPassword: string;
  ssoSessionDays: number;
}

function num(v: string | undefined, d: number): number {
  if (v === undefined || v === '') return d;
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}

function csv(v: string | undefined): string[] {
  return (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  // Node >= 20.12: load .env from project root without external dependency.
  const envFile = path.join(ROOT, '.env');
  if (env === process.env && existsSync(envFile)) {
    try {
      (process as unknown as { loadEnvFile?: (p: string) => void }).loadEnvFile?.(envFile);
    } catch {
      // ignore malformed/missing .env
    }
  }
  const dataDir = env.DATA_DIR ? path.resolve(env.DATA_DIR) : path.join(ROOT, 'data');
  let wechatCookie = env.WECHAT_COOKIE || '';
  if (!wechatCookie) {
    const cookieFile = env.WECHAT_COOKIE_FILE ? path.resolve(env.WECHAT_COOKIE_FILE) : path.join(ROOT, 'state', 'wechat_cookie.txt');
    if (existsSync(cookieFile)) {
      try { wechatCookie = readFileSync(cookieFile, 'utf8').trim(); } catch { /* ignore */ }
    }
  }
  return {
    root: ROOT,
    port: num(env.PORT, 8787),
    host: env.HOST || '127.0.0.1',
    upstreamBase: (env.UPSTREAM_BASE || 'http://127.0.0.1:6689').replace(/\/+$/, ''),
    upstreamTimeoutMs: num(env.UPSTREAM_TIMEOUT_MS, 15000),
    dbPath: env.DB_PATH ? path.resolve(env.DB_PATH) : path.join(dataDir, 'platform.db'),
    dataDir,
    webDist: path.join(ROOT, 'apps/web/dist'),
    collectCron: env.COLLECT_CRON || '*/10 * * * *',
    collectOnStart: (env.COLLECT_ON_START ?? 'true').toLowerCase() !== 'false',
    collectConcurrency: Math.max(1, num(env.COLLECT_CONCURRENCY, 5)),
    collectLimit: Math.max(1, num(env.COLLECT_LIMIT, 50)),
    enabledSources: csv(env.ENABLED_SOURCES),
    disabledSources: csv(env.DISABLED_SOURCES),
    adminToken: env.ADMIN_TOKEN || '',
    alertWebhookUrl: env.ALERT_WEBHOOK_URL || '',
    wechatSearchApi: env.WECHAT_SEARCH_API || '',
    wechatApiKey: env.WECHAT_API_KEY || '',
    wechatCookie,
    wechatCollect: (env.WECHAT_COLLECT ?? 'true').toLowerCase() !== 'false',
    wechatMaxQueries: Math.max(1, num(env.WECHAT_MAX_QUERIES, 5)),
    wechatLimit: Math.max(1, num(env.WECHAT_LIMIT, 20)),
    wechatCooldownMinutes: Math.max(1, num(env.WECHAT_COOLDOWN_MINUTES, 45)),
    wechatManualQueries: csv(env.WECHAT_MANUAL_QUERIES),
    wechatManualSince: (env.WECHAT_MANUAL_SINCE || '').trim(),
    wechatManualUntil: (env.WECHAT_MANUAL_UNTIL || '').trim(),
    wechatCronEvery: Math.max(1, num(env.WECHAT_CRON_EVERY, 2)),
    wechatAutoTermTimeout: Math.max(5, num(env.WECHAT_AUTO_TERM_TIMEOUT, 20)),
    customMaxQueries: Math.max(1, num(env.CUSTOM_MAX_QUERIES, 4)),
    ssoAdminUser: (env.SSO_ADMIN_USER || 'admin').trim() || 'admin',
    ssoAdminPassword: env.SSO_ADMIN_PASSWORD || '',
    ssoSessionDays: Math.max(1, num(env.SSO_SESSION_DAYS, 7))
  };
}
