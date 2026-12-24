import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../src/db/migrations.js';
import { Repo } from '../src/db/repo.js';
import { Collector } from '../src/services/collector.js';
import type { AppConfig } from '../src/config.js';
import type { DailyHotClient } from '../src/services/dailyhot.client.js';

const tmpDirs: string[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

function makeDeps() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opinion-test-'));
  tmpDirs.push(dir);
  const db = openDb(path.join(dir, 'platform.db'));
  const repo = new Repo(db);
  repo.createWatchlist({
    name: '测试监控词',
    includeAny: ['延锋', 'yanfeng'],
    contextAny: ['数据泄露', '泄露', '400g'],
    excludeAny: [],
    strongMarkers: ['yanfeng-payorleak'],
    actorMarkers: []
  });
  const config = {
    root: dir, port: 0, host: '127.0.0.1', upstreamBase: 'http://127.0.0.1:1', upstreamTimeoutMs: 1000,
    dbPath: path.join(dir, 'platform.db'), dataDir: dir, webDist: path.join(dir, 'web'),
    collectCron: '*/10 * * * *', collectOnStart: false, collectConcurrency: 2, collectLimit: 50,
    enabledSources: [], disabledSources: [], adminToken: '', alertWebhookUrl: '', wechatSearchApi: '', wechatApiKey: '', wechatCookie: '', wechatCollect: false, wechatMaxQueries: 5, wechatLimit: 20
  } as AppConfig;

  let payload: any = {
    code: 200, name: 'zhihu', title: '知乎', total: 2, updateTime: '2026-12-23T00:00:00Z',
    data: [
      { id: 'a1', title: 'yanfeng-payorleak 延锋 400g 数据泄露？', desc: '网络传言', url: 'https://example.com/a1', hot: 10 },
      { id: 'a2', title: '普通新闻', desc: '无关', url: 'https://example.com/a2' }
    ]
  };
  const client = {
    listSources: async () => [{ name: 'zhihu', title: '知乎', path: '/zhihu' }],
    fetchSource: async () => payload,
    health: async () => ({ ok: true, latencyMs: 1 })
  } as unknown as DailyHotClient;
  return { db, repo, config, client, setPayload: (p: any) => { payload = p; } };
}

describe('collector', () => {
  it('collects sources, items and creates hits', async () => {
    const { db, repo, config, client } = makeDeps();
    const collector = new Collector(repo, client, config);
    const s = await collector.runOnce('test');
    expect(s.sourceCount).toBe(1);
    expect(s.okCount).toBe(1);
    expect(s.errorCount).toBe(0);
    expect(s.itemCount).toBe(2);
    expect(s.newItemCount).toBe(2);
    expect(s.newHitCount).toBe(1);
    const hits = repo.listHits({ limit: 10, offset: 0 });
    expect(hits.total).toBe(1);
    expect(hits.items[0].tier).toBe('core');
    expect(hits.items[0].source).toBe('zhihu');
    db.close();
  });

  it('dedupes on re-run and records source error on upstream failure', async () => {
    const { db, repo, config, client, setPayload } = makeDeps();
    const collector = new Collector(repo, client, config);
    await collector.runOnce('first');
    const s2 = await collector.runOnce('second');
    expect(s2.newItemCount).toBe(0);
    expect(s2.newHitCount).toBe(0);
    const s3 = await collector.runOnce('third');
    expect(s3.sourceCount).toBe(1);

    const failing = {
      listSources: async () => [{ name: 'zhihu', title: '知乎', path: '/zhihu' }],
      fetchSource: async () => { throw new Error('upstream boom'); },
      health: async () => ({ ok: false, latencyMs: 1, error: 'boom' })
    } as unknown as DailyHotClient;
    const collector2 = new Collector(repo, failing, config);
    // new collector passes upstream list but fetch fails; note new run errorCount counts sources with error
    const s4 = await collector2.runOnce('fail');
    expect(s4.errorCount).toBeGreaterThan(0);
    const runDetail = repo.getRun(s4.runId);
    expect(runDetail.sources[0].status).toBe('error');
    db.close();
  });
});
