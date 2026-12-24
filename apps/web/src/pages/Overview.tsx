import { useEffect, useMemo, useState } from 'react';
import { api, type HitItem, type Overview as OverviewData, type RunRow } from '../api';
import { fmtFull, fmtShort } from '../format';

function num(n: number | undefined | null) {
  return (n ?? 0).toLocaleString('zh-CN');
}

export default function Overview({ onOpenHits }: { onOpenHits: () => void }) {
  const [data, setData] = useState<OverviewData | null>(null);
  const [hits, setHits] = useState<HitItem[]>([]);
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [sources, setSources] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function load() {
    setLoading(true);
    try {
      const [ov, h, r, s] = await Promise.all([
        api.overview(), api.alerts(false, 8), api.runs(10), api.statsSources()
      ]);
      setData(ov); setHits(h.items); setRuns(r.items); setSources(s.items);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
    const t = window.setInterval(load, 10000);
    return () => window.clearInterval(t);
  }, []);

  const tiers = data?.hitsByTier || {};
  const totalTier = (tiers.core ?? 0) + (tiers.actor ?? 0) + (tiers.related ?? 0);
  const donutStyle = useMemo(() => {
    if (!totalTier) return { background: 'conic-gradient(rgba(120,140,180,.18) 0 100%)' };
    const c = ((tiers.core ?? 0) / totalTier) * 100;
    const a = c + ((tiers.actor ?? 0) / totalTier) * 100;
    const r = a + ((tiers.related ?? 0) / totalTier) * 100;
    return { background: `conic-gradient(var(--bad) 0 ${c}%, var(--warn) ${c}% ${a}%, var(--accent) ${a}% ${r}%, rgba(120,140,180,.18) ${r}% 100%)` };
  }, [tiers, totalTier]);

  const chartRuns = [...runs].reverse();
  const maxItems = Math.max(1, ...chartRuns.map((r) => r.item_count || 0));
  const badSources = sources.filter((s) => s.last_status !== 'ok').slice(0, 6);

  if (error) return <div className="error">加载失败：{error}</div>;
  if (!data) return <div className="loading-card"><span className="spinner" /> 加载中…</div>;
  const collectedAt = data.collectedAt ? fmtFull(data.collectedAt) : '暂无';

  return (
    <div className="overview">
      <div className="page-head">
        <div>
          <h3>实时监控态势</h3>
          <p className="subtle">热榜 + 搜索多源聚合 · 每 10 分钟自动采集 · 数据采集时间 {collectedAt}</p>
        </div>
        <button className="btn ghost" onClick={load} disabled={loading}>{loading ? '刷新中…' : '刷新数据'}</button>
      </div>

      <div className="stat-grid">
        <div className="stat-card accent-blue">
          <div className="stat-top"><span className="stat-icon">◈</span><span>来源在线</span></div>
          <div className="stat-value">{data.sourcesEnabled - data.sourcesError}<span className="stat-unit"> / {data.sourcesTotal}</span></div>
          <div className="stat-foot">异常源 {data.sourcesError} 个 · 自动隔离</div>
        </div>
        <div className="stat-card accent-violet">
          <div className="stat-top"><span className="stat-icon">≋</span><span>今日新条目</span></div>
          <div className="stat-value">{num(data.itemsToday)}</div>
          <div className="stat-foot">历史累计 {num(data.itemsTotal)} 条</div>
        </div>
        <div className="stat-card accent-cyan">
          <div className="stat-top"><span className="stat-icon">◎</span><span>今日命中</span></div>
          <div className="stat-value">{num(data.hitsToday)}</div>
          <div className="stat-foot">累计命中 {num(data.hitsTotal)} 条</div>
        </div>
        <div className="stat-card accent-amber">
          <div className="stat-top"><span className="stat-icon">⏱</span><span>最近采集</span></div>
          <div className="stat-value small">{data.lastRun ? `${((new Date(data.lastRun.finished_at || data.lastRun.started_at).getTime() - new Date(data.lastRun.started_at).getTime()) / 1000).toFixed(1)}s` : '—'}</div>
          <div className="stat-foot">{data.lastRun ? `run #${data.lastRun.id} · ${data.lastRun.ok_count}/${data.lastRun.source_count} 源成功` : '暂无采集'}</div>
        </div>
      </div>

      <div className="grid-main">
        <div className="panel chart-panel">
          <div className="panel-head">
            <div><h4>采集趋势</h4><p className="subtle">最近 {chartRuns.length} 轮 · 条目数量</p></div>
            <span className="chip">max {maxItems}</span>
          </div>
          <div className="bar-chart">
            {chartRuns.length === 0 && <div className="muted">暂无采集记录</div>}
            {chartRuns.map((r) => (
              <div className="bar-col" key={r.id} title={`run #${r.id} · ${r.item_count} 条 · 新 ${r.new_item_count} · 命中 ${r.hit_count}`}>
                <div className="bar-track">
                  <div className={`bar-fill ${r.error_count > Math.max(2, r.source_count / 2) ? 'with-err' : ''}`} style={{ height: `${Math.max(4, (r.item_count / maxItems) * 100)}%` }} />
                </div>
                <div className="bar-label">#{r.id % 1000}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="panel donut-panel">
          <div className="panel-head"><div><h4>命中分级</h4><p className="subtle">累计 {num(data.hitsTotal)} 条</p></div></div>
          <div className="donut-wrap">
            <div className="donut" style={donutStyle}>
              <div className="donut-hole">
                <div className="donut-num">{num(totalTier)}</div>
                <div className="donut-label">已匹配</div>
              </div>
            </div>
            <div className="legend">
              <div><span className="dot bad" />核心 core <b>{num(tiers.core ?? 0)}</b></div>
              <div><span className="dot warn" />组织 actor <b>{num(tiers.actor ?? 0)}</b></div>
              <div><span className="dot ok" />关联 related <b>{num(tiers.related ?? 0)}</b></div>
            </div>
          </div>
        </div>
      </div>

      <div className="grid-main">
        <div className="panel">
          <div className="panel-head">
            <div><h4>最新命中</h4><p className="subtle">按首次发现时间倒序</p></div>
            <button className="btn ghost sm" onClick={onOpenHits}>查看全部 →</button>
          </div>
          {hits.length === 0 ? (
            <div className="empty">
              <div className="empty-icon">◎</div>
              <div>暂无命中</div>
              <p className="subtle">在「监控词」中添加主体词/强标识后，下一轮采集会自动匹配已有条目。</p>
            </div>
          ) : (
            <div className="hit-list">
              {hits.map((h) => (
                <div className="hit-row" key={h.id}>
                  <span className={`tier tier-${h.tier}`}>{h.tier}</span>
                  <div className="hit-main">
                    <a href={h.url || '#'} target="_blank" rel="noreferrer" className="hit-title">{h.title}</a>
                    {h.desc && <div className="hit-desc">{h.desc}</div>}
                    <div className="hit-meta">
                      <span className="source-pill">{h.source}</span>
                      {h.matched_terms.slice(0, 4).map((t) => <span className="term" key={t}>{t}</span>)}
                      <span className="time" title={`首次发现 ${fmtFull(h.first_seen)}`}>
                        采集 {fmtShort(h.last_seen || h.first_seen)}
                      </span>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="panel">
          <div className="panel-head">
            <div><h4>数据源健康</h4><p className="subtle">{data.sourcesEnabled - data.sourcesError} 在线 / {data.sourcesTotal} 源</p></div>
            <span className={`pill ${data.sourcesError === 0 ? 'ok' : 'bad'}`}>{data.sourcesError === 0 ? '全部正常' : `${data.sourcesError} 个异常`}</span>
          </div>
          {badSources.length === 0 ? (
            <div className="source-line"><span className="dot ok" />所有已启用来源本轮均正常</div>
          ) : (
            <div className="bad-source-list">
              {badSources.map((s) => (
                <div className="source-line" key={s.name}>
                  <span className={`status status-${s.last_status || 'none'}`}>{s.last_status || '—'}</span>
                  <span className="source-name">{s.title || s.name}</span>
                  <span className="source-err">{s.last_error || 'empty'}</span>
                </div>
              ))}
            </div>
          )}
          <div className="panel-foot">
            <span className="subtle">最近一轮：</span>源 {data.lastRun?.ok_count ?? 0}/{data.lastRun?.source_count ?? 0} ·
            {' '}新条目 {num(data.lastRun?.new_item_count)} · 新命中 {num(data.lastRun?.new_hit_count)}
          </div>
        </div>
      </div>
    </div>
  );
}
