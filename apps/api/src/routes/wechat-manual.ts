import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import type { FastifyInstance } from 'fastify';
import type { AppDeps } from '../types.js';

export function registerWechatManualRoutes(app: FastifyInstance, deps: AppDeps): void {
  const stateDir = path.join(deps.config.root, 'state');
  const statusFile = path.join(stateDir, 'wechat_manual_status.json');
  const resultFile = path.join(stateDir, 'wechat_manual_result.json');
  const scriptFile = path.join(deps.config.root, 'scripts', 'wechat_manual_fetch.py');
  const logFile = path.join(deps.config.root, 'logs', 'wechat_manual.log');

  app.post('/api/wechat/manual/start', async (_req, reply) => {
    try {
      const cur = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
      if (cur && ['starting', 'waiting_captcha', 'collected_term'].includes(cur.state)) {
        return reply.code(409).send({ error: { code: 'WECHAT_MANUAL_RUNNING', message: '人工采集正在进行中' }, status: cur });
      }
    } catch { /* no existing status */ }

    const wls = deps.repo.listWatchlists();
    const configured = deps.config.wechatManualQueries;
    const terms = configured.length > 0
      ? configured
      : [...new Set(
          wls.flatMap((w) => w.includeAny.map((s) => s.trim())).filter(Boolean)
        )].slice(0, deps.config.wechatMaxQueries);
    if (terms.length === 0) {
      return reply.code(400).send({ error: { code: 'NO_WATCHLIST_TERMS', message: '监控词为空，请先在「监控词」中添加主体词' } });
    }
    try {
      // 确保本机专用 Clash 代理(127.0.0.1:7901)已启动；脚本会自动通过它访问搜狗
      try {
        execFileSync(path.join(deps.config.root, 'scripts', 'wechat_proxy_up.sh'), [], { timeout: 8000, stdio: 'ignore' });
      } catch { /* proxy optional */ }
      fs.mkdirSync(stateDir, { recursive: true });
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      fs.writeFileSync(statusFile, JSON.stringify({
        state: 'starting', message: '启动浏览器…', terms, updatedAt: new Date().toISOString()
      }));
      const out = fs.openSync(logFile, 'a');
      const child = spawn('/usr/bin/python3', [scriptFile, ...terms], {
        cwd: deps.config.root, detached: true, stdio: ['ignore', out, out],
        env: {
          ...process.env,
          WECHAT_MANUAL_SINCE: deps.config.wechatManualSince,
          WECHAT_MANUAL_UNTIL: deps.config.wechatManualUntil
        }
      });
      child.unref();
      return { ok: true, terms, message: '已打开浏览器窗口，请完成搜狗人机验证' };
    } catch (e) {
      return reply.code(500).send({ error: { code: 'WECHAT_MANUAL_START_FAILED', message: e instanceof Error ? e.message : String(e) } });
    }
  });

  app.get('/api/wechat/manual/status', async () => {
    try {
      const s = JSON.parse(fs.readFileSync(statusFile, 'utf8'));
      return { ...s, ready: fs.existsSync(resultFile) };
    } catch {
      return { state: 'idle', ready: fs.existsSync(resultFile) };
    }
  });

  app.post('/api/wechat/manual/ingest', async (_req, reply) => {
    if (!fs.existsSync(resultFile)) {
      return reply.code(404).send({ error: { code: 'NO_RESULT', message: '没有可入库的人工采集结果' } });
    }
    try {
      const raw = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
      const items = Array.isArray(raw.items) ? raw.items : [];
      const summary = await deps.collector.ingestWechatItems(items);
      fs.renameSync(resultFile, resultFile.replace(/\.json$/, '.last.json'));
      try {
        fs.writeFileSync(statusFile, JSON.stringify({
          state: 'ingested', message: `已入库：解析 ${items.length} 篇`, count: items.length, updatedAt: new Date().toISOString()
        }));
      } catch { /* ignore */ }
      return summary;
    } catch (e) {
      return reply.code(500).send({ error: { code: 'WECHAT_MANUAL_INGEST_FAILED', message: e instanceof Error ? e.message : String(e) } });
    }
  });
}
