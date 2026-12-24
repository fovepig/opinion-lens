import type { Watchlist } from '@opinion/shared';
import type { HistoricalMatch, Repo } from '../db/repo.js';
import { classify, detectEntity } from './classifier.js';

export interface ScanSummary {
  watchlistId: number;
  name: string;
  scanned: number;
  matched: number;
  newHits: number;
  updated: number;
  removed: number;
}

/**
 * 用指定监控词回溯检索库内全部历史条目（hot_items），写入/更新 hits。
 * 对已不再命中的旧 hit 会清理（适合监控词修改后重新检索）。
 */
export function scanWatchlistHistory(repo: Repo, watchlist: Watchlist): ScanSummary {
  const items = repo.listItemsForScan();
  const matches: HistoricalMatch[] = [];
  for (const item of items) {
    const text = `${item.title} ${item.description}`;
    const result = classify(text, watchlist);
    if (result.tier === 'noise') continue;
    matches.push({
      item: { id: item.id, source: item.source, title: item.title, url: item.url },
      result,
      entity: detectEntity(text, watchlist)
    });
  }
  const now = new Date().toISOString();
  const { newHits, updated, removed } = repo.applyHistoricalScan(watchlist.id, matches, now);
  return { watchlistId: watchlist.id, name: watchlist.name, scanned: items.length, matched: matches.length, newHits, updated, removed };
}
