import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { openDb } from '../src/db/migrations.js';
import { Repo } from '../src/db/repo.js';
import { Collector } from '../src/services/collector.js';
import type { AppConfig } from '../src/config.js';
import type { DailyHotClient } from '../src/services/dailyhot.client.js';

const tmpDirs: string[] = [];
const servers: http.Server[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ } }
  for (const s of servers.splice(0)) { try { s.close(); } catch { /* ignore */ } }
});

function startServer(): Promise<{ port: number }> {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      const u = new URL(req.url || '/', 'http://127.0.0.1');
      if (u.pathname === '/search') {
        const port = (srv.address() as { port: number }).port;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          data: {
            list: [{
              title: '延锋 400g 数据泄露 分析',
              link: `http://127.0.0.1:${port}/article`,
              public_account: '测试公众号',
              digest: '摘要内容',
              pub_time: '2026-12-23'
            }, {
              title: '延锋企业年度表彰大会顺利举行',
              link: `http://127.0.0.1:${port}/article2`,
              public_account: '测试公众号',
              digest: '普通企业新闻',
              pub_time: '2026-12-22'
            }]
          }
        }));
        return;
      }
      if (u.pathname === '/article') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(`<html><head><meta property="og:title" content="延锋 400g 数据泄露 分析"/>
          <meta name="description" content="摘要内容"/></head><body>
          <h1 id="activity-name">延锋 400g 数据泄露 分析</h1><a id="js_name">测试公众号</a>
          <em id="publish_time">2026-12-23</em>
          <div id="js_content"><p>正文：延锋 400g 数据泄露相关内容。</p>
          <a href="https://mp.weixin.qq.com/s/nested-article">引用文章</a></div>
          </body></html>`);
        return;
      }
      res.writeHead(404); res.end('nope');
    });
    servers.push(srv);
    srv.listen(0, '127.0.0.1', () => resolve({ port: (srv.address() as { port: number }).port }));
  });
}

describe('wechat polling integration', () => {
  it('title hit -> local mirror/evidence -> hit/alert', async () => {
    process.env.MIRROR_SCREENSHOT = 'false';
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opinion-wechat-'));
    tmpDirs.push(dir);
    const db = openDb(path.join(dir, 'platform.db'));
    const repo = new Repo(db);
    repo.ensureSource('wechat', '微信公众号', 'wechat');
    repo.createWatchlist({
      name: '测试事件', includeAny: ['延锋'], contextAny: ['数据泄露', '400g'],
      excludeAny: [], strongMarkers: [], actorMarkers: []
    });
    const { port } = await startServer();
    const config = {
      root: dir, port: 0, host: '127.0.0.1', upstreamBase: 'http://127.0.0.1:1', upstreamTimeoutMs: 1000,
      dbPath: path.join(dir, 'platform.db'), dataDir: dir, webDist: path.join(dir, 'web'),
      collectCron: '*/10 * * * *', collectOnStart: false, collectConcurrency: 2, collectLimit: 50,
      enabledSources: [], disabledSources: [], adminToken: '', alertWebhookUrl: '',
      wechatSearchApi: `http://127.0.0.1:${port}/search?keyword={keyword}`, wechatApiKey: '', wechatCookie: '',
      wechatCollect: true, wechatMaxQueries: 5, wechatLimit: 5
    } as AppConfig;
    const fakeClient = {
      listSources: async () => [],
      fetchSource: async () => { throw new Error('should not fetch hot list'); },
      health: async () => ({ ok: true, latencyMs: 1 })
    } as unknown as DailyHotClient;

    try {
      const collector = new Collector(repo, fakeClient, config);
      const s = await collector.runOnce('test', { includeWechat: true });
      expect(s.sourceCount).toBe(0);
      expect(s.okCount).toBe(0);
      expect(s.errorCount).toBe(0);
      expect(s.itemCount).toBe(2);
      expect(s.newItemCount).toBe(2);
      expect(s.newHitCount).toBe(1);

      const alerts = repo.listAlerts(false, 10);
      expect(alerts.unread).toBe(1);
      expect(alerts.items[0].tier).toBe('related');
      expect(alerts.items[0].source).toBe('wechat');

      const item = repo.listItems({ limit: 10, offset: 0 });
      expect(item.total).toBe(2); // 未命中标题也入库为 wechat 采集记录
      const hitItem = item.items.find((x) => String(x.title).includes('400g'));
      expect(hitItem).toBeTruthy();
      const itemId = Number(hitItem!.id);
      const mirror = repo.getMirror(itemId)!;
      expect(mirror).toBeTruthy();
      expect(mirror.sha256).toBeTruthy();
      const htmlPath = String(mirror.html_path);
      expect(fs.existsSync(htmlPath)).toBe(true);
      expect(fs.existsSync(String(mirror.text_path))).toBe(true);
      expect(fs.existsSync(path.join(String(mirror.dir), 'meta.json'))).toBe(true);
      const htmlBuf = fs.readFileSync(htmlPath);
      expect(createHash('sha256').update(htmlBuf).digest('hex')).toBe(mirror.sha256);
      expect(fs.readFileSync(String(mirror.text_path), 'utf8')).toContain('延锋 400g 数据泄露');

      const runDetail = repo.getRun(s.runId);
      // 微信检索已并入 cron 主流程，不再单独作为 source 列在 source_runs 中
      expect(runDetail.sources.find((x) => x.source === 'wechat')).toBeUndefined();
    } finally {
      db.close();
      delete process.env.MIRROR_SCREENSHOT;
    }
  });
});
