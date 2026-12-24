import { loadConfig } from './config.js';
import { openDb } from './db/migrations.js';
import { Repo } from './db/repo.js';
import { DailyHotClient } from './services/dailyhot.client.js';
import { AuthService } from './services/auth.js';
import { Collector } from './services/collector.js';
import { CUSTOM_SOURCES } from './services/custom-sources.js';
import { EvidenceService } from './services/evidence.js';
import { Scheduler } from './services/scheduler.js';
import { buildApp } from './app.js';

async function main(): Promise<void> {
  const config = loadConfig();
  const db = openDb(config.dbPath);
  const repo = new Repo(db);
  const stale = repo.failStaleRunningRuns();
  if (stale > 0) console.warn(`[startup] marked ${stale} interrupted running run(s) as failed`);
  repo.ensureSource('wechat', '微信公众号', 'wechat');
  for (const s of CUSTOM_SOURCES) repo.ensureSource(s.name, s.title, s.path);
  const client = new DailyHotClient(config.upstreamBase, config.upstreamTimeoutMs);
  const auth = new AuthService(db, config);
  auth.ensureBootstrapAdmin();
  const collector = new Collector(repo, client, config);
  const evidence = new EvidenceService(repo, config);
  const scheduler = new Scheduler(collector, config);
  const app = await buildApp({ config, repo, client, auth, collector, evidence, scheduler });

  scheduler.start();
  // 自动补采未取证的命中项（每 30 秒最多 3 条，避免阻塞采集与接口）
  const evidenceTimer = setInterval(() => {
    try { evidence.collectPending(3); } catch { /* ignore */ }
  }, 30000);
  evidenceTimer.unref?.();
  setTimeout(() => { try { evidence.collectPending(3); } catch { /* ignore */ } }, 8000).unref?.();
  await app.listen({ port: config.port, host: config.host });
  app.log.info(
    { port: config.port, host: config.host, db: config.dbPath, upstream: config.upstreamBase, cron: config.collectCron },
    'opinion-platform started'
  );

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'shutting down');
    clearInterval(evidenceTimer);
    scheduler.stop();
    await app.close();
    try { db.close(); } catch { /* ignore */ }
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
