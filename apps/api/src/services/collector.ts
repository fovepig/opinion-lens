import zlib from 'node:zlib';
import path from 'node:path';
import fs from 'node:fs';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import type { CollectSummary, HotItemInput, Watchlist } from '@opinion/shared';
import type { AppConfig } from '../config.js';
import type { NewCoreHit, Repo } from '../db/repo.js';
import { DailyHotClient } from './dailyhot.client.js';
import { normalizePayload, sha1 } from './normalizer.js';
import { classify, detectEntity } from './classifier.js';
import { buildWatchlistQueries, fetchCustomSource, isCustomSource } from './custom-sources.js';
import { mirrorWechatArticle, searchWechat, type WechatArticle } from './wechat.js';

const execFileAsync = promisify(execFile);

export interface CollectRunOptions {
  includeWechat?: boolean;
}

interface CollectCtx {
  okCount: number;
  errorCount: number;
  itemCount: number;
  newItemCount: number;
  hitCount: number;
  newHitCount: number;
  newCoreHits: NewCoreHit[];
}

export class Collector {
  private inFlight: Promise<CollectSummary> | null = null;

  constructor(
    private readonly repo: Repo,
    private readonly client: DailyHotClient,
    private readonly config: AppConfig
  ) {}

  isRunning(): boolean {
    return this.inFlight !== null;
  }

  runOnce(trigger: string, opts: CollectRunOptions = {}): Promise<CollectSummary> {
    if (this.inFlight) {
      return Promise.reject(new Error('collection already running'));
    }
    const p = this.doRun(trigger, opts).finally(() => {
      this.inFlight = null;
    });
    this.inFlight = p;
    return p;
  }

  private async doRun(trigger: string, opts: CollectRunOptions = {}): Promise<CollectSummary> {
    const startedAt = new Date().toISOString();
    const runId = this.repo.createRun(trigger, startedAt);
    const ctx: CollectCtx = {
      okCount: 0, errorCount: 0, itemCount: 0, newItemCount: 0, hitCount: 0, newHitCount: 0, newCoreHits: []
    };
    let sourceCount = 0;
    let errorText: string | undefined;

    try {
      const routes = await this.client.listSources();
      this.repo.upsertSources(routes);
      const allSources = this.repo.selectSourcesForCollection(this.config.enabledSources, this.config.disabledSources);
      const sources = allSources.filter((r) => String(r.name) !== 'wechat');
      sourceCount = sources.length;
      const searchQueries = buildWatchlistQueries(this.repo.listWatchlists(), this.config.customMaxQueries ?? 4);
      let idx = 0;
      const workers = Array.from(
        { length: Math.min(this.config.collectConcurrency, Math.max(1, sources.length)) },
        async () => {
          while (true) {
            const my = idx++;
            if (my >= sources.length) return;
            await this.collectSource(runId, sources[my], ctx, searchQueries);
          }
        }
      );
      await Promise.all(workers);
      // 微信公众号检索不单独作为 source 展示，按调度器节奏并入本轮流水的统计
      if (this.config.wechatCollect && opts.includeWechat) {
        await this.collectWechat(runId, ctx, new Date().toISOString());
      }
    } catch (e) {
      errorText = e instanceof Error ? e.message : String(e);
    }

    const finishedAt = new Date().toISOString();
    this.repo.finishRun(runId, {
      finishedAt,
      okCount: ctx.okCount,
      errorCount: ctx.errorCount,
      sourceCount,
      itemCount: ctx.itemCount,
      newItemCount: ctx.newItemCount,
      hitCount: ctx.hitCount,
      newHitCount: ctx.newHitCount,
      errorText
    });

    if (ctx.newCoreHits.length > 0 && this.config.alertWebhookUrl) {
      void this.sendWebhook(runId, trigger, ctx.newCoreHits);
    }

    return {
      runId,
      triggeredBy: trigger,
      startedAt,
      finishedAt,
      sourceCount,
      okCount: ctx.okCount,
      errorCount: ctx.errorCount,
      itemCount: ctx.itemCount,
      newItemCount: ctx.newItemCount,
      hitCount: ctx.hitCount,
      newHitCount: ctx.newHitCount,
      errorText
    };
  }

  private matchTitle(title: string, watchlists: Watchlist[]) {
    const order: Record<string, number> = { noise: 0, related: 1, actor: 2, core: 3 };
    let best: { watchlist: Watchlist; result: ReturnType<typeof classify> } | null = null;
    for (const w of watchlists) {
      const result = classify(title, w);
      if (result.tier === 'noise') continue;
      if (!best || order[result.tier] > order[best.result.tier]) best = { watchlist: w, result };
    }
    return best;
  }

  private getWechatCookie(): string {
    if (this.config.wechatCookie) return this.config.wechatCookie;
    try {
      return fs.readFileSync(path.join(this.config.root, 'state', 'wechat_cookie.txt'), 'utf8').trim();
    } catch {
      return '';
    }
  }

  /** 搜狗验证码/风控拦截后的冷却期（避免每 10 分钟轮询继续加重 IP 封禁） */
  private getWechatCooldown(): { until: number; reason: string } | null {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(this.config.root, 'state', 'wechat_cooldown.json'), 'utf8'));
      if (raw && Number.isFinite(Number(raw.until))) return { until: Number(raw.until), reason: String(raw.reason || '') };
    } catch { /* no cooldown */ }
    return null;
  }

  private setWechatCooldown(reason: string): void {
    const minutes = this.config.wechatCooldownMinutes ?? 45;
    const until = Date.now() + minutes * 60_000;
    try {
      fs.mkdirSync(path.join(this.config.root, 'state'), { recursive: true });
      fs.writeFileSync(path.join(this.config.root, 'state', 'wechat_cooldown.json'), JSON.stringify({ until, reason }));
    } catch { /* ignore */ }
  }

  /** 处理已获得的微信公众号搜索结果：全部入库 → 标题命中时生成 hits/告警并抓取正文镜像 */
  private async processWechatItems(items: WechatArticle[], runId: number, ctx: CollectCtx, now: string): Promise<number> {
    const watchlists = this.repo.listWatchlists();
    const cookie = this.getWechatCookie();
    const seen = new Set<string>();
    for (const it of items) {
      if (!it.url || !it.title) continue;
      const account = (it.account || '').trim();
      // 搜狗结果链接带时效性签名每次搜索都会变化，用「公众号 + 标题」做稳定去重键
      const dedupeKey = `${account.toLowerCase()}|${it.title.trim().toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      const itemKey = sha1(dedupeKey);
      const desc = [account ? `公众号：${account}` : '', (it.summary || '').trim()].filter(Boolean).join(' · ');
      const hotItem: HotItemInput = {
        source: 'wechat', externalId: '', itemKey, title: it.title.slice(0, 400),
        desc: desc.slice(0, 1000), hot: '', url: it.url, mobileUrl: it.url,
        rank: 0, updateTime: it.publishedAt || ''
      };
      const upserted = this.repo.upsertItem(runId, hotItem, now);
      ctx.itemCount++;
      if (upserted.isNew) ctx.newItemCount++;

      // 与其他热榜接口口径一致：标题 + 摘要一起参与监控词匹配（公众号正文/摘要常含完整公司名，标题可能被打码）
      const matchText = `${it.title} ${it.summary || ''}`;
      const match = this.matchTitle(matchText, watchlists);
      if (!match) continue; // 未命中监控词：仅入库为采集记录，不产生告警/不抓取镜像

      // 标题命中后：抓取公众号文章 → 本地网页镜像 + 本地取证
      const dir = path.join(this.config.dataDir, 'mirrors', 'wechat', itemKey);
      try {
        const mirror = await mirrorWechatArticle(it.url, dir, cookie);
        this.repo.upsertMirror({
          itemId: upserted.id, source: 'wechat', url: it.url, finalUrl: mirror.finalUrl,
          title: mirror.title || it.title, dir, htmlPath: mirror.htmlPath, textPath: mirror.textPath,
          screenshotPath: mirror.screenshotPath || undefined, sha256: mirror.sha256,
          httpStatus: mirror.httpStatus, fetchedAt: new Date().toISOString()
        });
      } catch {
        // 镜像失败不阻塞告警入库；后续轮询/人工采集会重试
      }

      const sync = this.repo.syncHits(
        { id: upserted.id, source: 'wechat', title: it.title, url: it.url },
        [{
          watchlistId: match.watchlist.id, watchlistName: match.watchlist.name,
          result: match.result, entity: detectEntity(matchText, match.watchlist)
        }],
        now
      );
      ctx.hitCount += sync.matchedCount;
      ctx.newHitCount += sync.newHitCount;
      ctx.newCoreHits.push(...sync.newCoreHits);
    }
    return seen.size;
  }

  /** 微信公众号检索：不单独列为数据源，由 cron 每 N 轮随主采集并入同一 run 的条目/命中统计 */
  private async collectWechat(runId: number, ctx: CollectCtx, now: string): Promise<void> {
    const cooldown = this.getWechatCooldown();
    if (cooldown && cooldown.until > Date.now()) return;

    const watchlists = this.repo.listWatchlists();
    const configuredQueries = this.config.wechatManualQueries ?? [];
    const terms = configuredQueries.length > 0
      ? configuredQueries
      : [...new Set(watchlists.flatMap((w) => w.includeAny.map((s) => s.trim())).filter(Boolean))].slice(0, this.config.wechatMaxQueries);
    if (terms.length === 0) return;

    let allItems: WechatArticle[] = [];
    if (this.config.wechatSearchApi) {
      // 配置了外部商业微信搜索 API 时走 HTTP
      const cookie = this.getWechatCookie();
      const errs: string[] = [];
      let okQueries = 0;
      for (const term of terms) {
        const res = await searchWechat(term, 1, this.config.wechatLimit, {
          cookie, crawl: false, apiUrl: this.config.wechatSearchApi, apiKey: this.config.wechatApiKey
        });
        if (!res.ok) { errs.push(res.error || `wechat search failed: ${term}`); continue; }
        okQueries++;
        allItems.push(...res.items);
      }
      if (okQueries === 0 && errs.some((e) => /captcha|验证码|访问存在异常|无法解除访问限制/i.test(e))) {
        this.setWechatCooldown(errs[0] || 'captcha');
      }
    } else {
      allItems = await this.fetchWechatViaBrowser(terms);
    }
    if (allItems.length > 0) await this.processWechatItems(allItems, runId, ctx, now);
  }

  /** 用普通 Edge（离屏窗口 + 专用 Clash 代理 7901 + 独立 CDP 端口 9336）静默抓取搜狗微信结果 */
  private async fetchWechatViaBrowser(terms: string[]): Promise<WechatArticle[]> {
    const root = this.config.root;
    const script = path.join(root, 'scripts', 'wechat_manual_fetch.py');
    const proxyScript = path.join(root, 'scripts', 'wechat_proxy_up.sh');
    const statusFile = path.join(root, 'state', 'wechat_auto_status.json');
    const resultFile = path.join(root, 'state', 'wechat_auto_result.json');
    const profileDir = path.join(root, 'state', 'wechat_auto_profile_proxy_cdp');
    try {
      execFileSync(proxyScript, [], { timeout: 8000, stdio: 'ignore' });
    } catch { /* proxy optional; script may still run direct */ }
    try { fs.rmSync(resultFile, { force: true }); } catch { /* ignore */ }

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      WECHAT_MANUAL_CDP_PORT: '9336',
      WECHAT_MANUAL_SINCE: this.config.wechatManualSince,
      WECHAT_MANUAL_UNTIL: this.config.wechatManualUntil,
      WECHAT_FETCH_STATUS_FILE: statusFile,
      WECHAT_FETCH_RESULT_FILE: resultFile,
      WECHAT_FETCH_PROFILE_DIR: profileDir,
      WECHAT_FETCH_OFFSCREEN: '1',
      WECHAT_FETCH_TIMEOUT: String(this.config.wechatAutoTermTimeout ?? 20),
      WECHAT_FETCH_ABORT_ON_CAPTCHA: '1'
    };
    try {
      await execFileAsync('/usr/bin/python3', [script, ...terms], {
        cwd: root,
        env,
        timeout: 150000,
        maxBuffer: 2 * 1024 * 1024
      });
    } catch (e) {
      console.warn('[wechat-auto] browser fetch failed:', e instanceof Error ? e.message : String(e));
      return [];
    }
    try {
      if (!fs.existsSync(resultFile)) return [];
      const raw = JSON.parse(fs.readFileSync(resultFile, 'utf8'));
      const items = Array.isArray(raw.items) ? raw.items as WechatArticle[] : [];
      try { fs.rmSync(resultFile, { force: true }); } catch { /* ignore */ }
      return items;
    } catch {
      return [];
    }
  }

  /** 人工点击「微信公众号人工采集」并通过搜狗验证后，将解析结果并入采集流水线（生成 run / 镜像 / hits 告警） */
  async ingestWechatItems(items: WechatArticle[]): Promise<CollectSummary> {
    if (this.inFlight) return Promise.reject(new Error('collection already running'));
    const p = this.doIngestWechatItems(items).finally(() => { this.inFlight = null; });
    this.inFlight = p;
    return p;
  }

  private async doIngestWechatItems(items: WechatArticle[]): Promise<CollectSummary> {
    const startedAt = new Date().toISOString();
    const runId = this.repo.createRun('wechat-manual', startedAt);
    const ctx: CollectCtx = { okCount: 0, errorCount: 0, itemCount: 0, newItemCount: 0, hitCount: 0, newHitCount: 0, newCoreHits: [] };
    const now = new Date().toISOString();
    let errorText: string | undefined;
    try {
      await this.processWechatItems(items, runId, ctx, now);
      const status = items.length > 0 ? 'ok' : 'empty';
      this.repo.addSourceRun(runId, { source: 'wechat', status, latencyMs: 0, total: items.length, error: null, fetchedAt: new Date().toISOString() });
      this.repo.updateSourceStatus('wechat', status, null, new Date().toISOString());
      ctx.okCount = 1;
    } catch (e) {
      errorText = e instanceof Error ? e.message : String(e);
      ctx.errorCount = 1;
      this.repo.addSourceRun(runId, { source: 'wechat', status: 'error', latencyMs: 0, total: 0, error: errorText, fetchedAt: new Date().toISOString() });
      this.repo.updateSourceStatus('wechat', 'error', errorText, new Date().toISOString());
    }
    const finishedAt = new Date().toISOString();
    this.repo.finishRun(runId, {
      finishedAt, okCount: ctx.okCount, errorCount: ctx.errorCount, sourceCount: 1,
      itemCount: ctx.itemCount, newItemCount: ctx.newItemCount, hitCount: ctx.hitCount,
      newHitCount: ctx.newHitCount, errorText
    });
    if (ctx.newCoreHits.length > 0 && this.config.alertWebhookUrl) void this.sendWebhook(runId, 'wechat-manual', ctx.newCoreHits);
    return {
      runId, triggeredBy: 'wechat-manual', startedAt, finishedAt, sourceCount: 1,
      okCount: ctx.okCount, errorCount: ctx.errorCount, itemCount: ctx.itemCount,
      newItemCount: ctx.newItemCount, hitCount: ctx.hitCount, newHitCount: ctx.newHitCount, errorText
    };
  }

  private async collectSource(runId: number, src: Record<string, unknown>, ctx: CollectCtx, searchQueries: string[] = []): Promise<void> {
    const name = String(src.name);
    const started = Date.now();
    if (isCustomSource(name)) {
      await this.collectCustomSource(runId, name, ctx, searchQueries);
      return;
    }
    let payload: Awaited<ReturnType<DailyHotClient['fetchSource']>>;
    try {
      try {
        payload = await this.client.fetchSource(name, { limit: this.config.collectLimit });
      } catch {
        await new Promise((r) => setTimeout(r, 400));
        payload = await this.client.fetchSource(name, { limit: this.config.collectLimit });
      }
    } catch (e) {
      const now = new Date().toISOString();
      const msg = e instanceof Error ? e.message : String(e);
      this.repo.addSourceRun(runId, {
        source: name, status: 'error', latencyMs: Date.now() - started, total: 0, error: msg, fetchedAt: now
      });
      this.repo.updateSourceStatus(name, 'error', msg, now);
      ctx.errorCount++;
      return;
    }

    const now = new Date().toISOString();
    const latency = Date.now() - started;
    const items = normalizePayload(name, payload);
    const rawData = Array.isArray(payload.data) ? payload.data : [];
    const hash = sha1(JSON.stringify({ updateTime: payload.updateTime ?? null, data: rawData }));
    const prev = this.repo.getLastSnapshotHash(name);
    let rawZlib: Uint8Array | null = null;
    if (prev !== hash) {
      rawZlib = new Uint8Array(zlib.deflateSync(Buffer.from(JSON.stringify(payload))));
    }
    this.repo.insertSnapshot(name, {
      fetchedAt: now,
      updateTime: String(payload.updateTime ?? ''),
      total: Number(payload.total ?? items.length),
      hash,
      rawZlib
    });

    const status = items.length > 0 ? 'ok' : (payload.message ? 'error' : 'empty');
    const err = status === 'error' ? String(payload.message ?? 'empty response') : null;
    this.repo.addSourceRun(runId, {
      source: name, status, httpStatus: 200, latencyMs: latency, total: items.length, error: err, fetchedAt: now
    });
    this.repo.updateSourceStatus(name, status, err, now);
    if (status === 'error') ctx.errorCount++; else ctx.okCount++;

    this.processItems(items, runId, ctx, now);
  }

  private processItems(items: HotItemInput[], runId: number, ctx: CollectCtx, now: string): void {
    const watchlists = this.repo.listWatchlists();
    for (const item of items) {
      const upserted = this.repo.upsertItem(runId, item, now);
      ctx.itemCount++;
      if (upserted.isNew) ctx.newItemCount++;
      // Evaluate every item each run so newly added/edited watchlists take effect on the next cycle.
      if (watchlists.length === 0) continue;

      const text = `${item.title} ${item.desc}`;
      const evals = watchlists.map((w) => {
        const result = classify(text, w);
        return {
          watchlistId: w.id,
          watchlistName: w.name,
          result,
          entity: result.tier === 'noise' ? null : detectEntity(text, w)
        };
      });
      const { matchedCount, newHitCount, newCoreHits } = this.repo.syncHits(
        { id: upserted.id, source: item.source, title: item.title, url: item.url }, evals, now
      );
      ctx.hitCount += matchedCount;
      ctx.newHitCount += newHitCount;
      ctx.newCoreHits.push(...newCoreHits);
    }
  }

  /** 非热榜搜索/情报接口（Google News、Bing、B站、CSDN、GitHub、勒索情报站点等） */
  private async collectCustomSource(runId: number, name: string, ctx: CollectCtx, queries: string[]): Promise<void> {
    const started = Date.now();
    try {
      const res = await fetchCustomSource(name, { queries, limit: this.config.collectLimit });
      const items = res.items;
      const now = new Date().toISOString();
      const latency = Date.now() - started;
      const hash = sha1(JSON.stringify(items));
      const prev = this.repo.getLastSnapshotHash(name);
      let rawZlib: Uint8Array | null = null;
      if (prev !== hash) rawZlib = new Uint8Array(zlib.deflateSync(Buffer.from(JSON.stringify(items))));
      this.repo.insertSnapshot(name, {
        fetchedAt: now, updateTime: res.updateTime || now, total: items.length, hash, rawZlib
      });
      const status = items.length > 0 ? 'ok' : 'empty';
      this.repo.addSourceRun(runId, {
        source: name, status, latencyMs: latency, total: items.length, error: null, fetchedAt: now
      });
      this.repo.updateSourceStatus(name, status, null, now);
      ctx.okCount++;
      this.processItems(items, runId, ctx, now);
    } catch (e) {
      const now = new Date().toISOString();
      const msg = e instanceof Error ? e.message : String(e);
      this.repo.addSourceRun(runId, {
        source: name, status: 'error', latencyMs: Date.now() - started, total: 0, error: msg, fetchedAt: now
      });
      this.repo.updateSourceStatus(name, 'error', msg, now);
      ctx.errorCount++;
    }
  }

  private async sendWebhook(runId: number, trigger: string, hits: NewCoreHit[]): Promise<void> {
    try {
      const text = `[opinion-platform] run#${runId} (${trigger}) 新增 core 命中 ${hits.length} 条：\n` +
        hits.slice(0, 10).map((h) => `- [${h.source}] ${h.title} ${h.url}`).join('\n');
      await fetch(this.config.alertWebhookUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, runId, trigger, hits }),
        signal: AbortSignal.timeout(5000)
      });
    } catch {
      // webhook failure must not break collection
    }
  }
}
