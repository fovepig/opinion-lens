import { useEffect, useMemo, useState } from 'react';
import { api, type ItemView, type SourceRow, type Watchlist } from '../api';
import { fmtFull, fmtShort } from '../format';
import DropdownSelect from '../components/DropdownSelect';

const PAGE = 30;

export default function Hits({ seed }: { seed?: { keyword: string; n: number } | null }) {
  const [items, setItems] = useState<ItemView[]>([]);
  const [total, setTotal] = useState(0);
  const [sources, setSources] = useState<SourceRow[]>([]);
  const [watchlists, setWatchlists] = useState<Watchlist[]>([]);
  const [source, setSource] = useState('');
  const [watchlistFilter, setWatchlistFilter] = useState('');
  const [entityFilter, setEntityFilter] = useState('');
  const [keyword, setKeyword] = useState('');
  const [onlyHits, setOnlyHits] = useState(false);
  const [offset, setOffset] = useState(0);
  const [nonce, setNonce] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastQuery, setLastQuery] = useState<string | null>(null);

  useEffect(() => {
    api.sources().then((r) => setSources(r.items)).catch(() => undefined);
    api.watchlists().then((r) => setWatchlists(r.items)).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (seed) {
      setKeyword(seed.keyword || '');
      setLastQuery(seed.keyword || '');
      setSource(''); setWatchlistFilter(''); setEntityFilter(''); setOnlyHits(false); setOffset(0); setNonce((n) => n + 1);
    }
  }, [seed?.n]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api.items({
      keyword: keyword || undefined,
      source: source || undefined,
      watchlist: watchlistFilter ? Number(watchlistFilter) : undefined,
      entity: entityFilter || undefined,
      hit_only: onlyHits ? 1 : undefined,
      limit: PAGE,
      offset
    })
      .then((r) => { if (alive) { setItems(r.items as ItemView[]); setTotal(r.total); setError(null); } })
      .catch((e) => { if (alive) setError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [source, watchlistFilter, entityFilter, onlyHits, nonce, offset]);

  const selectedWatchlist = watchlists.find((w) => String(w.id) === watchlistFilter) || null;
  const entityNames = useMemo(() => [...new Set(
    (selectedWatchlist ? [selectedWatchlist] : watchlists).flatMap((w) => (w.entities || []).map((g) => g.name))
  )], [watchlists, selectedWatchlist]);

  function search() { setLastQuery(keyword.trim()); setOffset(0); setNonce((n) => n + 1); }
  function reset() {
    setSource(''); setWatchlistFilter(''); setEntityFilter(''); setKeyword(''); setOnlyHits(false); setLastQuery(null); setOffset(0); setNonce((n) => n + 1);
  }

  const hasQuery = lastQuery !== null;

  return (
    <div>
      <div className="panel filter-bar">
        <div className="filter-group">
          <span className="filter-label">来源</span>
          <DropdownSelect
            value={source}
            ariaLabel="来源筛选"
            placeholder="全部来源"
            onChange={(v) => { setSource(v); setOffset(0); }}
            options={[
              { value: '', label: '全部来源' },
              ...sources.map((s) => ({ value: s.name, label: s.title || s.name, hint: s.name }))
            ]}
          />
        </div>
        <div className="filter-group">
          <span className="filter-label">监控词</span>
          <DropdownSelect
            className="dd-filter"
            value={watchlistFilter}
            ariaLabel="监控词筛选"
            placeholder="全部监控词"
            searchable={false}
            onChange={(v) => { setWatchlistFilter(v); setEntityFilter(''); setOffset(0); }}
            options={[
              { value: '', label: '全部监控词' },
              ...watchlists.map((w) => ({ value: String(w.id), label: w.name, hint: w.showInAlerts ? '告警显示' : '仅检索' }))
            ]}
          />
        </div>
        {entityNames.length > 0 && (
          <div className="filter-group">
            <span className="filter-label">主体</span>
            <DropdownSelect
              className="dd-filter dd-entity-filter"
              value={entityFilter}
              ariaLabel="主体筛选"
              placeholder="全部主体"
              searchable={false}
              onChange={(v) => { setEntityFilter(v); setOffset(0); }}
              options={[
                { value: '', label: '全部主体' },
                ...entityNames.map((name) => ({ value: name, label: name }))
              ]}
            />
          </div>
        )}
        <label className="filter-check">
          <input type="checkbox" checked={onlyHits} onChange={(e) => { setOnlyHits(e.target.checked); setOffset(0); }} />
          <span>仅看监控命中</span>
        </label>
        <div className="filter-group grow">
          <input
            className="search-input"
            placeholder="搜索全网采集记录（标题 / 摘要关键词）"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') search(); }}
          />
          <button className="btn primary" onClick={search} disabled={loading}>{loading ? '查询中…' : '查询'}</button>
          <button className="btn ghost" onClick={reset}>重置</button>
        </div>
        <div className="filter-count">共 <b>{total}</b> 条记录</div>
      </div>

      {error && <div className="error">{error}</div>}
      {hasQuery && (
        <div className="search-feedback">
          {loading ? <><span className="spinner sm" /> 正在搜索「{lastQuery || '空关键词'}」…</> :
            total === 0 ? <>未找到与「{lastQuery || '空关键词'}」匹配的记录（共 0 条）</> :
            <>已搜索「{lastQuery || '空关键词'}」：共 {total} 条全网记录</>}
        </div>
      )}

      <div className="panel no-pad">
        {items.length === 0 ? (
          <div className="empty large">
            <div className="empty-icon">◎</div>
            <div>{loading ? '查询中…' : hasQuery ? `未找到与「${lastQuery}」匹配的记录` : '暂无采集记录'}</div>
            <p className="subtle">本页直接检索已采集的全网热榜记录（标题 + 摘要）；监控词只用于命中后的主动告警。</p>
          </div>
        ) : (
          <div className="hit-list padded">
            {items.map((it) => (
              <div className="hit-row" key={it.id}>
                <span className={`tier ${it.tier ? `tier-${it.tier}` : 'tier-none'}`}>{it.tier || '记录'}</span>
                <div className="hit-main">
                  <div className="hit-head">
                    <a className="hit-title" href={it.url || '#'} target="_blank" rel="noreferrer">{it.title}</a>
                    <span className="hit-time" title={`首次发现 ${fmtFull(it.first_seen)}`}>
                      采集 {fmtShort(it.last_seen || it.first_seen)}
                    </span>
                  </div>
                  {it.desc && <div className="hit-desc">{it.desc}</div>}
                  <div className="hit-meta">
                    <span className="source-pill">{it.source}</span>
                    {it.watchlist_name && <span className="term strong">监控命中 · {it.watchlist_name}</span>}
                    {it.entity && <span className="term entity-pill">主体 · {it.entity}</span>}
                    {it.hot && <span className="hot">热度 {it.hot}</span>}
                    {it.rank > 0 && <span className="rank">#{it.rank}</span>}
                    {it.update_time && <span className="time">榜单时间 {fmtShort(it.update_time)}</span>}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {total > 0 && (
        <div className="pager">
          <button className="btn ghost" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE))}>← 上一页</button>
          <span className="page-info">{offset + 1}–{Math.min(offset + PAGE, total)} / {total}</span>
          <button className="btn ghost" disabled={offset + PAGE >= total} onClick={() => setOffset(offset + PAGE)}>下一页 →</button>
        </div>
      )}
    </div>
  );
}
