import type { DatabaseSync } from 'node:sqlite';
import type {
  ClassifyResult,
  CollectSummary,
  EntityGroup,
  HotItemInput,
  SourceInfo,
  Watchlist,
  WatchlistInput
} from '@opinion/shared';

export interface HitEval {
  watchlistId: number;
  watchlistName: string;
  result: ClassifyResult;
  entity?: string | null;
}

export interface NewCoreHit {
  watchlistId: number;
  watchlistName: string;
  tier: string;
  matched: string[];
  itemId: number;
  source: string;
  title: string;
  url: string;
}

export interface ListHitsOptions {
  tier?: string;
  source?: string;
  watchlist?: number;
  entity?: string;
  keyword?: string;
  since?: string;
  limit: number;
  offset: number;
}

export interface ListItemsOptions {
  source?: string;
  keyword?: string;
  since?: string;
  hitOnly?: boolean;
  watchlist?: number;
  entity?: string;
  limit: number;
  offset: number;
}

function parseEntities(v: unknown): EntityGroup[] {
  try {
    const x = JSON.parse(String(v ?? '[]'));
    if (!Array.isArray(x)) return [];
    return x
      .map((g) => ({
        name: String((g as EntityGroup)?.name ?? '').trim(),
        terms: cleanList((g as EntityGroup)?.terms)
      }))
      .filter((g) => g.name.length > 0);
  } catch {
    return [];
  }
}

function mapWatchlist(row: Record<string, unknown>): Watchlist {
  const parse = (v: unknown): string[] => {
    try {
      const x = JSON.parse(String(v ?? '[]'));
      return Array.isArray(x) ? x.map(String) : [];
    } catch {
      return [];
    }
  };
  return {
    id: Number(row.id),
    name: String(row.name),
    includeAny: parse(row.include_any),
    contextAny: parse(row.context_any),
    excludeAny: parse(row.exclude_any),
    strongMarkers: parse(row.strong_markers),
    actorMarkers: parse(row.actor_markers),
    enabled: Number(row.enabled) === 1,
    showInAlerts: row.show_in_alerts === undefined || row.show_in_alerts === null ? true : Number(row.show_in_alerts) === 1,
    entities: parseEntities(row.entities),
    createdAt: String(row.created_at)
  };
}

function cleanList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.map((x) => String(x).trim()).filter(Boolean))];
}

function cleanEntities(v: unknown): EntityGroup[] {
  if (!Array.isArray(v)) return [];
  const merged = new Map<string, string[]>();
  for (const g of v) {
    const name = String((g as EntityGroup)?.name ?? '').trim();
    if (!name) continue;
    const prev = merged.get(name) ?? [];
    merged.set(name, cleanList([...prev, ...((g as EntityGroup)?.terms ?? [])]));
  }
  return [...merged.entries()].map(([name, terms]) => ({ name, terms }));
}

export interface HistoricalMatch {
  item: { id: number; source: string; title: string; url: string };
  result: ClassifyResult;
  entity: string | null;
}

export interface FinishRunFields {
  finishedAt: string;
  okCount: number;
  errorCount: number;
  sourceCount: number;
  itemCount: number;
  newItemCount: number;
  hitCount: number;
  newHitCount: number;
  errorText?: string;
}

export class Repo {
  constructor(private readonly db: DatabaseSync) {}

  private all(sql: string, ...params: unknown[]): Record<string, unknown>[] {
    return this.db.prepare(sql).all(...(params as never[])) as Record<string, unknown>[];
  }

  private get(sql: string, ...params: unknown[]): Record<string, unknown> | undefined {
    return this.db.prepare(sql).get(...(params as never[])) as Record<string, unknown> | undefined;
  }

  private run(sql: string, ...params: unknown[]): { changes: number; lastInsertRowid: number } {
    const r = this.db.prepare(sql).run(...(params as never[]));
    return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) };
  }

  // ---------------- sources ----------------
  upsertSources(sources: SourceInfo[]): void {
    const stmt = this.db.prepare(
      `INSERT INTO sources(name, title, path, enabled) VALUES(?, ?, ?, 1)
       ON CONFLICT(name) DO UPDATE SET title=excluded.title, path=excluded.path`
    );
    for (const s of sources) {
      stmt.run(String(s.name), String(s.title ?? s.name), String(s.path ?? '/' + s.name));
    }
  }

  ensureSource(name: string, title: string, path: string): void {
    this.run('INSERT INTO sources(name, title, path, enabled) VALUES(?, ?, ?, 1) ON CONFLICT(name) DO NOTHING', name, title, path);
  }

  listSources(): Record<string, unknown>[] {
    return this.all('SELECT * FROM sources ORDER BY name');
  }

  selectSourcesForCollection(enabled: string[], disabled: string[]) {
    const rows = this.all('SELECT name, title, path, enabled FROM sources WHERE enabled=1 ORDER BY name');
    const allow = new Set(enabled.map((s) => s.trim()).filter(Boolean));
    const block = new Set(disabled.map((s) => s.trim()).filter(Boolean));
    return rows.filter((r) => {
      const name = String(r.name);
      if (block.has(name)) return false;
      if (allow.size > 0 && !allow.has(name)) return false;
      return true;
    });
  }

  updateSourceStatus(name: string, status: string, error: string | null, fetchedAt?: string): void {
    this.run(
      'UPDATE sources SET last_status=?, last_fetched_at=?, last_error=? WHERE name=?',
      status,
      fetchedAt ?? new Date().toISOString(),
      error,
      name
    );
  }

  // ---------------- runs ----------------
  createRun(trigger: string, startedAt: string): number {
    return this.run("INSERT INTO runs(trigger, status, started_at) VALUES(?, 'running', ?)", trigger, startedAt).lastInsertRowid;
  }

  finishRun(id: number, f: FinishRunFields): void {
    const failed = !!f.errorText || (f.sourceCount > 0 && f.okCount === 0);
    this.run(
      `UPDATE runs SET status=?, finished_at=?, ok_count=?, error_count=?, source_count=?, item_count=?,
       new_item_count=?, hit_count=?, new_hit_count=?, error_text=? WHERE id=?`,
      failed ? 'failed' : 'success', f.finishedAt, f.okCount, f.errorCount, f.sourceCount, f.itemCount,
      f.newItemCount, f.hitCount, f.newHitCount, f.errorText ?? null, id
    );
  }

  /** 服务重启时，上一进程中断的 running run 永远不会再有 finishRun，启动时统一标记为失败 */
  failStaleRunningRuns(): number {
    return this.run(
      `UPDATE runs SET status='failed', finished_at=COALESCE(finished_at, ?),
         error_text=COALESCE(NULLIF(error_text, ''), 'interrupted by service restart')
       WHERE status='running' AND finished_at IS NULL`,
      new Date().toISOString()
    ).changes;
  }

  addSourceRun(runId: number, rec: {
    source: string; status: string; httpStatus?: number | null; latencyMs?: number | null;
    total?: number; error?: string | null; fetchedAt: string;
  }): void {
    this.run(
      `INSERT INTO source_runs(run_id, source, status, http_status, latency_ms, total, error, fetched_at)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?)`,
      runId, rec.source, rec.status, rec.httpStatus ?? null, rec.latencyMs ?? null,
      rec.total ?? 0, rec.error ?? null, rec.fetchedAt
    );
  }

  listRuns(limit: number): Record<string, unknown>[] {
    return this.all('SELECT * FROM runs ORDER BY id DESC LIMIT ?', limit);
  }

  getRun(id: number): { run: Record<string, unknown> | null; sources: Record<string, unknown>[] } {
    const run = this.get('SELECT * FROM runs WHERE id=?', id);
    if (!run) return { run: null, sources: [] };
    const sources = this.all(
      `SELECT sr.*, s.title AS source_title FROM source_runs sr
       LEFT JOIN sources s ON s.name = sr.source
       WHERE sr.run_id=? ORDER BY sr.id`,
      id
    );
    return { run, sources };
  }

  // ---------------- snapshots ----------------
  getLastSnapshotHash(source: string): string | null {
    const r = this.get('SELECT hash FROM snapshots WHERE source=? ORDER BY id DESC LIMIT 1', source);
    return r ? String(r.hash) : null;
  }

  insertSnapshot(source: string, s: {
    fetchedAt: string; updateTime: string; total: number; hash: string; rawZlib: Uint8Array | null;
  }): void {
    this.run(
      'INSERT INTO snapshots(source, fetched_at, update_time, total, hash, raw_zlib) VALUES(?, ?, ?, ?, ?, ?)',
      source, s.fetchedAt, s.updateTime || null, s.total, s.hash, s.rawZlib
    );
  }

  // ---------------- items ----------------
  upsertItem(runId: number, item: HotItemInput, now: string): { id: number; isNew: boolean; titleChanged: boolean } {
    const existing = this.get(
      'SELECT id, title, "desc" AS description FROM hot_items WHERE source=? AND item_key=?',
      item.source, item.itemKey
    );
    if (!existing) {
      const r = this.run(
        `INSERT INTO hot_items(source, item_key, external_id, title, "desc", hot, url, mobile_url, rank,
          update_time, first_seen, last_seen, seen_count, last_run_id)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        item.source, item.itemKey, item.externalId, item.title, item.desc, item.hot, item.url,
        item.mobileUrl, item.rank, item.updateTime || null, now, now, runId
      );
      return { id: r.lastInsertRowid, isNew: true, titleChanged: false };
    }
    const id = Number(existing.id);
    const titleChanged = String(existing.title) !== item.title || String(existing.description ?? '') !== item.desc;
    this.run(
      `UPDATE hot_items SET external_id=?, title=?, "desc"=?, hot=?, url=?, mobile_url=?, rank=?,
         update_time=?, last_seen=?, seen_count=seen_count+1, last_run_id=? WHERE id=?`,
      item.externalId, item.title, item.desc, item.hot, item.url, item.mobileUrl, item.rank,
      item.updateTime || null, now, runId, id
    );
    return { id, isNew: false, titleChanged };
  }

  // ---------------- watchlists ----------------
  listWatchlists(includeDisabled = false): Watchlist[] {
    const rows = this.all(
      includeDisabled ? 'SELECT * FROM watchlists ORDER BY id' : 'SELECT * FROM watchlists WHERE enabled=1 ORDER BY id'
    );
    return rows.map(mapWatchlist);
  }

  getWatchlist(id: number): Watchlist | null {
    const r = this.get('SELECT * FROM watchlists WHERE id=?', id);
    return r ? mapWatchlist(r) : null;
  }

  countWatchlists(): number {
    const r = this.get('SELECT COUNT(*) AS c FROM watchlists');
    return Number(r?.c ?? 0);
  }

  createWatchlist(input: WatchlistInput): Watchlist {
    const inc = cleanList(input.includeAny);
    const ctx = cleanList(input.contextAny);
    const exc = cleanList(input.excludeAny ?? []);
    const strong = cleanList(input.strongMarkers ?? []);
    const actor = cleanList(input.actorMarkers ?? []);
    const entities = cleanEntities(input.entities ?? []);
    const r = this.run(
      `INSERT INTO watchlists(name, include_any, context_any, exclude_any, strong_markers, actor_markers, enabled, show_in_alerts, entities, created_at)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      String(input.name).trim(), JSON.stringify(inc), JSON.stringify(ctx), JSON.stringify(exc),
      JSON.stringify(strong), JSON.stringify(actor), input.enabled === false ? 0 : 1,
      input.showInAlerts === false ? 0 : 1, JSON.stringify(entities), new Date().toISOString()
    );
    const w = this.getWatchlist(r.lastInsertRowid);
    if (!w) throw new Error('failed to create watchlist');
    return w;
  }

  updateWatchlist(id: number, input: Partial<WatchlistInput>): Watchlist | null {
    const cur = this.getWatchlist(id);
    if (!cur) return null;
    const next: WatchlistInput = {
      name: input.name !== undefined ? String(input.name).trim() : cur.name,
      includeAny: input.includeAny !== undefined ? cleanList(input.includeAny) : cur.includeAny,
      contextAny: input.contextAny !== undefined ? cleanList(input.contextAny) : cur.contextAny,
      excludeAny: input.excludeAny !== undefined ? cleanList(input.excludeAny) : cur.excludeAny,
      strongMarkers: input.strongMarkers !== undefined ? cleanList(input.strongMarkers) : cur.strongMarkers,
      actorMarkers: input.actorMarkers !== undefined ? cleanList(input.actorMarkers) : cur.actorMarkers,
      enabled: input.enabled !== undefined ? input.enabled : cur.enabled,
      showInAlerts: input.showInAlerts !== undefined ? input.showInAlerts : cur.showInAlerts,
      entities: input.entities !== undefined ? cleanEntities(input.entities) : cur.entities
    };
    this.run(
      `UPDATE watchlists SET name=?, include_any=?, context_any=?, exclude_any=?, strong_markers=?, actor_markers=?,
         enabled=?, show_in_alerts=?, entities=? WHERE id=?`,
      next.name!, JSON.stringify(next.includeAny), JSON.stringify(next.contextAny), JSON.stringify(next.excludeAny),
      JSON.stringify(next.strongMarkers), JSON.stringify(next.actorMarkers), next.enabled ? 1 : 0,
      next.showInAlerts === false ? 0 : 1, JSON.stringify(next.entities ?? []), id
    );
    return this.getWatchlist(id);
  }

  deleteWatchlist(id: number): boolean {
    this.run('DELETE FROM hits WHERE watchlist_id=?', id);
    return this.run('DELETE FROM watchlists WHERE id=?', id).changes > 0;
  }

  // ---------------- hits ----------------
  syncHits(item: { id: number; source: string; title: string; url: string }, evals: HitEval[], now: string) {
    let matchedCount = 0;
    let newHitCount = 0;
    const newCoreHits: NewCoreHit[] = [];
    for (const ev of evals) {
      if (ev.result.tier === 'noise') continue;
      matchedCount++;
      const existing = this.get('SELECT id FROM hits WHERE item_id=? AND watchlist_id=?', item.id, ev.watchlistId);
      if (existing) {
        this.run(
          'UPDATE hits SET tier=?, score=?, matched_terms=?, entity=?, last_seen=? WHERE id=?',
          ev.result.tier, ev.result.score, JSON.stringify(ev.result.matched), ev.entity ?? null, now, Number(existing.id)
        );
        continue;
      }
      this.run(
        `INSERT INTO hits(item_id, watchlist_id, tier, score, matched_terms, first_seen, last_seen, entity)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?)`,
        item.id, ev.watchlistId, ev.result.tier, ev.result.score, JSON.stringify(ev.result.matched), now, now, ev.entity ?? null
      );
      newHitCount++;
      if (ev.result.tier === 'core') {
        newCoreHits.push({
          watchlistId: ev.watchlistId, watchlistName: ev.watchlistName, tier: ev.result.tier,
          matched: ev.result.matched, itemId: item.id, source: item.source, title: item.title, url: item.url
        });
      }
    }
    return { matchedCount, newHitCount, newCoreHits };
  }

  listHits(opts: ListHitsOptions): { total: number; items: Record<string, unknown>[] } {
    const where: string[] = [];
    const params: unknown[] = [];
    if (opts.tier) { where.push('h.tier=?'); params.push(opts.tier); }
    if (opts.source) { where.push('i.source=?'); params.push(opts.source); }
    if (opts.watchlist !== undefined) { where.push('h.watchlist_id=?'); params.push(opts.watchlist); }
    if (opts.entity) { where.push('h.entity=?'); params.push(opts.entity); }
    if (opts.keyword) {
      where.push('(i.title LIKE ? OR i."desc" LIKE ?)');
      const kw = `%${opts.keyword}%`;
      params.push(kw, kw);
    }
    if (opts.since) { where.push('h.first_seen >= ?'); params.push(opts.since); }
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const totalRow = this.get(
      `SELECT COUNT(*) AS c FROM hits h JOIN hot_items i ON i.id=h.item_id ${w}`, ...params
    );
    const total = Number(totalRow?.c ?? 0);
    const rows = this.all(
      `SELECT h.id, h.item_id, h.watchlist_id, w.name AS watchlist_name, h.tier, h.score,
              h.matched_terms, h.first_seen, h.last_seen, h.entity,
              i.source, i.title, i."desc" AS description, i.url, i.mobile_url, i.hot, i.rank, i.update_time
       FROM hits h JOIN hot_items i ON i.id=h.item_id JOIN watchlists w ON w.id=h.watchlist_id
       ${w} ORDER BY h.first_seen DESC, h.id DESC LIMIT ? OFFSET ?`,
      ...params, opts.limit, opts.offset
    );
    const items = rows.map((r) => {
      let matched: string[] = [];
      try { const x = JSON.parse(String(r.matched_terms ?? '[]')); matched = Array.isArray(x) ? x.map(String) : []; } catch { /* ignore */ }
      return {
        id: Number(r.id), item_id: Number(r.item_id), watchlist_id: Number(r.watchlist_id),
        watchlist_name: String(r.watchlist_name), tier: String(r.tier), score: Number(r.score),
        matched_terms: matched, first_seen: String(r.first_seen), last_seen: String(r.last_seen),
        entity: r.entity ? String(r.entity) : null,
        source: String(r.source), title: String(r.title), desc: String(r.description ?? ''),
        url: String(r.url), mobile_url: String(r.mobile_url ?? ''), hot: String(r.hot ?? ''),
        rank: Number(r.rank ?? 0), update_time: r.update_time ? String(r.update_time) : null
      };
    });
    return { total, items };
  }

  listItems(opts: ListItemsOptions): { total: number; items: Record<string, unknown>[] } {
    const where: string[] = [];
    const params: unknown[] = [];
    const join = `FROM hot_items i
      LEFT JOIN (SELECT item_id, MIN(id) AS hit_id, tier, watchlist_id, ack, entity FROM hits GROUP BY item_id) h ON h.item_id = i.id
      LEFT JOIN watchlists w ON w.id = h.watchlist_id`;
    if (opts.source) { where.push('i.source=?'); params.push(opts.source); }
    if (opts.keyword) {
      where.push('(i.title LIKE ? OR i."desc" LIKE ?)');
      const kw = `%${opts.keyword}%`; params.push(kw, kw);
    }
    if (opts.since) { where.push('i.last_seen >= ?'); params.push(opts.since); }
    if (opts.hitOnly) { where.push('h.item_id IS NOT NULL'); }
    if (opts.watchlist !== undefined) {
      where.push('EXISTS (SELECT 1 FROM hits hx WHERE hx.item_id=i.id AND hx.watchlist_id=?)'); params.push(opts.watchlist);
    }
    if (opts.entity) {
      where.push('EXISTS (SELECT 1 FROM hits hx WHERE hx.item_id=i.id AND hx.entity=?)'); params.push(opts.entity);
    }
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const total = Number(this.get(`SELECT COUNT(*) AS c ${join} ${w}`, ...params)?.c ?? 0);
    const rows = this.all(
      `SELECT i.*, h.hit_id, h.tier, h.watchlist_id, h.ack, h.entity, w.name AS watchlist_name
       ${join} ${w} ORDER BY i.last_seen DESC, i.id DESC LIMIT ? OFFSET ?`,
      ...params, opts.limit, opts.offset
    );
    return { total, items: rows };
  }

  // ---------------- historical scan ----------------
  listItemsForScan(): Array<{ id: number; source: string; title: string; description: string; url: string }> {
    const rows = this.all('SELECT id, source, title, "desc" AS description, url FROM hot_items ORDER BY id');
    return rows.map((r) => ({
      id: Number(r.id), source: String(r.source), title: String(r.title),
      description: String(r.description ?? ''), url: String(r.url ?? '')
    }));
  }

  applyHistoricalScan(watchlistId: number, matches: HistoricalMatch[], now: string): { newHits: number; updated: number; removed: number } {
    const existingRows = this.all('SELECT id, item_id FROM hits WHERE watchlist_id=?', watchlistId);
    const existing = new Map<number, number>(existingRows.map((r) => [Number(r.item_id), Number(r.id)]));
    const keep = new Set<number>();
    let newHits = 0;
    let updated = 0;
    this.db.exec('BEGIN');
    try {
      for (const m of matches) {
        keep.add(m.item.id);
        const oldId = existing.get(m.item.id);
        if (oldId !== undefined) {
          this.run(
            'UPDATE hits SET tier=?, score=?, matched_terms=?, entity=?, last_seen=? WHERE id=?',
            m.result.tier, m.result.score, JSON.stringify(m.result.matched), m.entity, now, oldId
          );
          updated++;
        } else {
          this.run(
            `INSERT INTO hits(item_id, watchlist_id, tier, score, matched_terms, first_seen, last_seen, entity)
             VALUES(?, ?, ?, ?, ?, ?, ?, ?)`,
            m.item.id, watchlistId, m.result.tier, m.result.score, JSON.stringify(m.result.matched), now, now, m.entity
          );
          newHits++;
        }
      }
      let removed = 0;
      for (const [itemId, hitId] of existing) {
        if (!keep.has(itemId)) {
          this.run('DELETE FROM hits WHERE id=?', hitId);
          removed++;
        }
      }
      this.db.exec('COMMIT');
      return { newHits, updated, removed };
    } catch (e) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw e;
    }
  }

  // ---------------- alerts (watchlist hits) ----------------
  unreadAlertsCount(): number {
    return Number(this.get(
      `SELECT COUNT(*) AS c FROM hits h JOIN watchlists w ON w.id=h.watchlist_id
       WHERE h.ack=0 AND COALESCE(w.enabled, 1)=1 AND COALESCE(w.show_in_alerts, 1)=1`
    )?.c ?? 0);
  }

  private mapAlertRows(rows: Record<string, unknown>[]): Record<string, unknown>[] {
    return rows.map((r) => {
      let matched: string[] = [];
      try { const x = JSON.parse(String(r.matched_terms ?? '[]')); matched = Array.isArray(x) ? x.map(String) : []; } catch { /* ignore */ }
      return {
        id: Number(r.id), item_id: Number(r.item_id), watchlist_id: Number(r.watchlist_id),
        watchlist_name: String(r.watchlist_name), tier: String(r.tier), score: Number(r.score),
        matched_terms: matched, first_seen: String(r.first_seen), last_seen: String(r.last_seen),
        ack: Number(r.ack ?? 0), entity: r.entity ? String(r.entity) : null,
        source: String(r.source), title: String(r.title),
        desc: String(r.description ?? ''), url: String(r.url), mobile_url: String(r.mobile_url ?? ''),
        hot: String(r.hot ?? ''), rank: Number(r.rank ?? 0), update_time: r.update_time ? String(r.update_time) : null
      };
    });
  }

  listAlerts(
    unreadOnly: boolean,
    limit: number,
    opts: { watchlist?: number; entity?: string } = {}
  ): { total: number; unread: number; items: Record<string, unknown>[] } {
    const where: string[] = ['COALESCE(w.enabled, 1)=1', 'COALESCE(w.show_in_alerts, 1)=1'];
    const params: unknown[] = [];
    if (unreadOnly) where.push('h.ack=0');
    if (opts.watchlist !== undefined) { where.push('h.watchlist_id=?'); params.push(opts.watchlist); }
    if (opts.entity) { where.push('h.entity=?'); params.push(opts.entity); }
    const w = 'WHERE ' + where.join(' AND ');
    const total = Number(this.get(
      `SELECT COUNT(*) AS c FROM hits h JOIN watchlists w ON w.id=h.watchlist_id ${w}`, ...params
    )?.c ?? 0);
    const rows = this.all(
      `SELECT h.id, h.item_id, h.watchlist_id, w.name AS watchlist_name, h.tier, h.score,
              h.matched_terms, h.first_seen, h.last_seen, h.ack, h.entity,
              i.source, i.title, i."desc" AS description, i.url, i.mobile_url, i.hot, i.rank, i.update_time
       FROM hits h JOIN hot_items i ON i.id=h.item_id JOIN watchlists w ON w.id=h.watchlist_id
       ${w} ORDER BY h.first_seen DESC, h.id DESC LIMIT ?`,
      ...params, limit
    );
    return { total, unread: this.unreadAlertsCount(), items: this.mapAlertRows(rows) };
  }

  markAlertRead(id: number): boolean {
    return this.run('UPDATE hits SET ack=1, acked_at=? WHERE id=?', new Date().toISOString(), id).changes > 0;
  }

  markAllAlertsRead(): number {
    return this.run('UPDATE hits SET ack=1, acked_at=? WHERE ack=0', new Date().toISOString()).changes;
  }

  /** 供 SSE 实时刷新使用：告警总览快照（启用且显示告警的监控词） */
  alertEventSnapshot(): string {
    const r = this.get(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN h.ack=0 THEN 1 ELSE 0 END) AS unread,
              MAX(h.id) AS latest_id
       FROM hits h JOIN watchlists w ON w.id=h.watchlist_id
       WHERE COALESCE(w.enabled, 1)=1 AND COALESCE(w.show_in_alerts, 1)=1`
    );
    return JSON.stringify({
      total: Number(r?.total ?? 0),
      unread: Number(r?.unread ?? 0),
      latestId: Number(r?.latest_id ?? 0)
    });
  }

  // ---------------- stats ----------------
  statsOverview(): Record<string, unknown> {
    const start = new Date(); start.setHours(0, 0, 0, 0);
    const today = start.toISOString();
    const one = (sql: string, ...p: unknown[]) => Number(this.get(sql, ...p)?.c ?? 0);
    const lastRun = this.get('SELECT * FROM runs ORDER BY id DESC LIMIT 1') ?? null;
    // 首页命中统计只跟随启用且在告警列表显示的监控词（与告警页口径一致）
    const visible = `FROM hits h JOIN watchlists w ON w.id=h.watchlist_id
      WHERE COALESCE(w.enabled, 1)=1 AND COALESCE(w.show_in_alerts, 1)=1`;
    const byTier = this.all(`SELECT h.tier, COUNT(*) AS c ${visible} GROUP BY h.tier ORDER BY h.tier`);
    return {
      sourcesTotal: one("SELECT COUNT(*) AS c FROM sources WHERE name!='wechat'"),
      sourcesEnabled: one("SELECT COUNT(*) AS c FROM sources WHERE enabled=1 AND name!='wechat'"),
      sourcesError: one("SELECT COUNT(*) AS c FROM sources WHERE last_status='error' AND name!='wechat'"),
      itemsTotal: one('SELECT COUNT(*) AS c FROM hot_items'),
      itemsToday: one('SELECT COUNT(*) AS c FROM hot_items WHERE first_seen >= ?', today),
      hitsTotal: one(`SELECT COUNT(*) AS c ${visible}`),
      hitsToday: one(`SELECT COUNT(*) AS c ${visible} AND h.first_seen >= ?`, today),
      hitsByTier: Object.fromEntries(byTier.map((r) => [String(r.tier), Number(r.c)])),
      collectedAt: lastRun ? String(lastRun.finished_at || lastRun.started_at) : null,
      lastRun
    };
  }

  statsSources(): Record<string, unknown>[] {
    return this.all(
      `SELECT s.name, s.title, s.path, s.enabled, s.last_status, s.last_fetched_at, s.last_error,
        (SELECT COUNT(*) FROM source_runs sr WHERE sr.source=s.name AND sr.status='ok') AS ok_runs,
        (SELECT COUNT(*) FROM source_runs sr WHERE sr.source=s.name AND sr.status='error') AS error_runs,
        (SELECT AVG(latency_ms) FROM source_runs sr WHERE sr.source=s.name) AS avg_latency_ms,
        (SELECT MAX(fetched_at) FROM source_runs sr WHERE sr.source=s.name) AS last_run_at,
        (SELECT total FROM source_runs sr WHERE sr.source=s.name ORDER BY sr.id DESC LIMIT 1) AS last_total
       FROM sources s WHERE s.name != 'wechat' ORDER BY s.name`
    );
  }
}

export interface MirrorRecord {
  itemId: number;
  source: string;
  url: string;
  finalUrl?: string;
  title?: string;
  dir: string;
  htmlPath?: string;
  textPath?: string;
  screenshotPath?: string;
  sha256?: string;
  httpStatus?: number;
  fetchedAt: string;
  serverIp?: string | null;
  ipCountry?: string | null;
  ipCountryCode?: string | null;
  ipCity?: string | null;
  ipIsp?: string | null;
  ipInChina?: number | null;
  publishedAt?: string | null;
  exposureSeconds?: number | null;
  evidenceError?: string | null;
}

export interface EvidenceListOptions {
  watchlist?: number;
  entity?: string;
  limit: number;
  offset: number;
}

// Extend Repo with mirrors helpers via prototype patch-friendly methods.
declare module './repo.js' {
  interface Repo {
    upsertMirror(rec: MirrorRecord): void;
    getMirror(itemId: number): Record<string, unknown> | undefined;
    listEvidence(opts: EvidenceListOptions): { total: number; items: Record<string, unknown>[] };
    countPendingEvidence(): number;
    listPendingEvidenceItemIds(limit: number): number[];
    listAllEvidenceItemIds(limit: number): number[];
    getHotItemForEvidence(itemId: number): Record<string, unknown> | undefined;
    getHitForEvidence(hitId: number): Record<string, unknown> | undefined;
  }
}
Repo.prototype.upsertMirror = function (this: Repo, rec: MirrorRecord) {
  (this as unknown as { run: (sql: string, ...p: unknown[]) => { changes: number } }).run(
    `INSERT INTO mirrors(item_id, source, url, final_url, title, dir, html_path, text_path, screenshot_path, sha256, http_status, fetched_at,
        server_ip, ip_country, ip_country_code, ip_city, ip_isp, ip_in_china, published_at, exposure_seconds, evidence_error)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(item_id) DO UPDATE SET
       source=excluded.source, url=excluded.url, final_url=excluded.final_url, title=excluded.title,
       dir=excluded.dir, html_path=excluded.html_path, text_path=excluded.text_path,
       screenshot_path=excluded.screenshot_path, sha256=excluded.sha256,
       http_status=excluded.http_status, fetched_at=excluded.fetched_at,
       server_ip=excluded.server_ip, ip_country=excluded.ip_country, ip_country_code=excluded.ip_country_code,
       ip_city=excluded.ip_city, ip_isp=excluded.ip_isp, ip_in_china=excluded.ip_in_china,
       published_at=excluded.published_at, exposure_seconds=excluded.exposure_seconds, evidence_error=excluded.evidence_error`,
    rec.itemId, rec.source, rec.url, rec.finalUrl ?? null, rec.title ?? null, rec.dir,
    rec.htmlPath ?? null, rec.textPath ?? null, rec.screenshotPath ?? null,
    rec.sha256 ?? null, rec.httpStatus ?? null, rec.fetchedAt,
    rec.serverIp ?? null, rec.ipCountry ?? null, rec.ipCountryCode ?? null, rec.ipCity ?? null, rec.ipIsp ?? null,
    rec.ipInChina ?? null, rec.publishedAt ?? null, rec.exposureSeconds ?? null, rec.evidenceError ?? null
  );
};
Repo.prototype.getMirror = function (this: Repo, itemId: number): Record<string, unknown> | undefined {
  return (this as unknown as { get: (sql: string, ...p: unknown[]) => Record<string, unknown> | undefined })
    .get('SELECT * FROM mirrors WHERE item_id=?', itemId);
};

Repo.prototype.listEvidence = function (this: Repo, opts: EvidenceListOptions) {
  const db = this as unknown as {
    all: (sql: string, ...p: unknown[]) => Record<string, unknown>[];
    get: (sql: string, ...p: unknown[]) => Record<string, unknown> | undefined;
  };
  const where: string[] = ['COALESCE(w.enabled, 1)=1'];
  const params: unknown[] = [];
  if (opts.watchlist !== undefined) { where.push('h.watchlist_id=?'); params.push(opts.watchlist); }
  if (opts.entity) { where.push('h.entity=?'); params.push(opts.entity); }
  const w = 'WHERE ' + where.join(' AND ');
  const join = `FROM hits h JOIN hot_items i ON i.id=h.item_id JOIN watchlists w ON w.id=h.watchlist_id
    LEFT JOIN mirrors m ON m.item_id=i.id`;
  const total = Number(db.get(`SELECT COUNT(*) AS c ${join} ${w}`, ...params)?.c ?? 0);
  const items = db.all(
    `SELECT h.id AS hit_id, h.item_id, h.watchlist_id, w.name AS watchlist_name, w.show_in_alerts,
        h.tier, h.score, h.matched_terms, h.first_seen, h.last_seen, h.entity,
        i.source, i.title, i."desc" AS description, i.url, i.mobile_url, i.hot, i.rank, i.update_time,
        m.id AS mirror_id, m.final_url, m.dir, m.html_path, m.text_path, m.screenshot_path, m.sha256,
        m.http_status, m.fetched_at AS evidence_at, m.server_ip, m.ip_country, m.ip_country_code,
        m.ip_city, m.ip_isp, m.ip_in_china, m.published_at, m.exposure_seconds, m.evidence_error
     ${join} ${w} ORDER BY h.first_seen DESC, h.id DESC LIMIT ? OFFSET ?`,
    ...params, opts.limit, opts.offset
  );
  return { total, items };
};
Repo.prototype.countPendingEvidence = function (this: Repo) {
  const r = (this as unknown as { get: (sql: string, ...p: unknown[]) => Record<string, unknown> | undefined }).get(
    `SELECT COUNT(DISTINCT i.id) AS c
     FROM hits h JOIN hot_items i ON i.id=h.item_id JOIN watchlists w ON w.id=h.watchlist_id
     LEFT JOIN mirrors m ON m.item_id=i.id
     WHERE COALESCE(w.enabled, 1)=1 AND (m.id IS NULL OR (m.server_ip IS NULL AND m.evidence_error IS NULL))`
  );
  return Number(r?.c ?? 0);
};
Repo.prototype.listPendingEvidenceItemIds = function (this: Repo, limit: number) {
  const rows = (this as unknown as { all: (sql: string, ...p: unknown[]) => Record<string, unknown>[] }).all(
    `SELECT DISTINCT i.id
     FROM hits h JOIN hot_items i ON i.id=h.item_id JOIN watchlists w ON w.id=h.watchlist_id
     LEFT JOIN mirrors m ON m.item_id=i.id
     WHERE COALESCE(w.enabled, 1)=1 AND (m.id IS NULL OR (m.server_ip IS NULL AND m.evidence_error IS NULL))
     ORDER BY i.id DESC LIMIT ?`, limit
  );
  return rows.map((r) => Number(r.id));
};
Repo.prototype.listAllEvidenceItemIds = function (this: Repo, limit: number) {
  const rows = (this as unknown as { all: (sql: string, ...p: unknown[]) => Record<string, unknown>[] }).all(
    `SELECT DISTINCT i.id
     FROM hits h JOIN hot_items i ON i.id=h.item_id JOIN watchlists w ON w.id=h.watchlist_id
     WHERE COALESCE(w.enabled, 1)=1
     ORDER BY i.id DESC LIMIT ?`, limit
  );
  return rows.map((r) => Number(r.id));
};
Repo.prototype.getHotItemForEvidence = function (this: Repo, itemId: number) {
  return (this as unknown as { get: (sql: string, ...p: unknown[]) => Record<string, unknown> | undefined })
    .get('SELECT id, source, title, "desc" AS description, url FROM hot_items WHERE id=?', itemId);
};
Repo.prototype.getHitForEvidence = function (this: Repo, hitId: number) {
  return (this as unknown as { get: (sql: string, ...p: unknown[]) => Record<string, unknown> | undefined })
    .get(`SELECT h.id AS hit_id, h.item_id, i.source, i.title, i.url FROM hits h JOIN hot_items i ON i.id=h.item_id WHERE h.id=?`, hitId);
};
