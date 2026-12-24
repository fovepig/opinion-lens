import type { ClassifyResult, Watchlist } from '@opinion/shared';

/**
 * 通用监控词分类器（不针对特定目标）：
 * - core    : 命中 strongMarkers（强标识，如专有文件名 / 哈希 / 唯一 URL）
 * - related : 命中 includeAny（主体词）+ contextAny（上下文词）
 * - actor   : 仅命中 actorMarkers（组织/威胁 actor 名）+ contextAny
 * - noise   : 其他；excludeAny 一票否决
 */
export function classify(text: string, watchlist: Watchlist): ClassifyResult {
  const raw = text ?? '';
  const t = raw.toLowerCase();
  if (!t.trim()) return { tier: 'noise', score: 0, matched: [] };

  const has = (needle: string) => needle.length > 0 && t.includes(needle.toLowerCase());
  const uniq = (terms: string[]) => [...new Set(terms)];

  const excludeHits = (watchlist.excludeAny ?? []).filter(has);
  if (excludeHits.length) return { tier: 'noise', score: 0, matched: [] };

  const strongHits = (watchlist.strongMarkers ?? []).filter(has);
  if (strongHits.length) {
    return { tier: 'core', score: 100 + strongHits.length * 5, matched: uniq(strongHits) };
  }

  const companyHits = (watchlist.includeAny ?? []).filter(has);
  const contextHits = (watchlist.contextAny ?? []).filter(has);
  const actorHits = (watchlist.actorMarkers ?? []).filter(has);

  if (companyHits.length && contextHits.length) {
    return {
      tier: 'related',
      score: 60 + Math.min(contextHits.length, 5) * 3,
      matched: uniq([...companyHits, ...contextHits])
    };
  }
  if (!companyHits.length && actorHits.length && contextHits.length) {
    return {
      tier: 'actor',
      score: 50 + Math.min(contextHits.length, 3) * 2,
      matched: uniq([...actorHits, ...contextHits])
    };
  }
  return { tier: 'noise', score: 0, matched: [] };
}

/**
 * 主体分组归属：根据监控词配置的 entities（每个分组含显示名 + 一组别名），
 * 返回文本中命中词数最多的分组名；无命中返回 null。
 * 用于同一监控词同时监控母公司/子公司时，在告警/线索中分主体筛选、分开截图。
 */
export function detectEntity(text: string, watchlist: Pick<Watchlist, 'entities'>): string | null {
  const groups = watchlist.entities ?? [];
  if (!groups.length) return null;
  const t = (text ?? '').toLowerCase();
  if (!t.trim()) return null;
  let best: { name: string; score: number } | null = null;
  for (const g of groups) {
    const terms = (g.terms && g.terms.length ? g.terms : [g.name])
      .map((x) => String(x).trim().toLowerCase())
      .filter(Boolean);
    // 词越长越具体（如“延锋彼欧”优先于“延锋”），避免子公司被母公司短词抢走
    let score = 0;
    for (const term of terms) if (t.includes(term)) score += Math.max(1, term.length);
    if (score > 0 && (!best || score > best.score)) best = { name: g.name, score };
  }
  return best ? best.name : null;
}
