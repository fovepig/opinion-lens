import { useEffect, useMemo, useState } from 'react';
import { api, type AlertItem, type Watchlist } from '../api';
import { fmtFull, fmtShort } from '../format';
import DropdownSelect from '../components/DropdownSelect';

export default function Alerts({ onChanged }: { onChanged?: () => void }) {
  const [items, setItems] = useState<AlertItem[]>([]);
  const [watchlists, setWatchlists] = useState<Watchlist[]>([]);
  const [unread, setUnread] = useState(0);
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [filterWatchlist, setFilterWatchlist] = useState<number | null>(null);
  const [filterEntity, setFilterEntity] = useState('');
  const [shotMode, setShotMode] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState<string>('');

  async function load(showSpinner = false) {
    if (showSpinner) setLoading(true);
    try {
      const r = await api.alerts(onlyUnread, 100, {
        watchlist: filterWatchlist ?? undefined,
        entity: filterEntity || undefined
      });
      setItems(r.items);
      setUnread(r.unread);
      setError(null);
      setLastSync(new Date().toLocaleTimeString('zh-CN', { hour12: false }));
    } catch (e) {
      if (showSpinner) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (showSpinner) setLoading(false);
    }
  }

  useEffect(() => {
    api.watchlists().then((r) => setWatchlists(r.items)).catch(() => undefined);
  }, []);

  useEffect(() => {
    load(true);
    const t = window.setInterval(() => { load(false); }, 8000);
    return () => window.clearInterval(t);
  }, [onlyUnread, filterWatchlist, filterEntity]);

  // SSE：告警变化时服务端推送，立即异步刷新列表（EventSource 断线自动重连，另有轮询兜底）
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    const es = new EventSource('/api/events');
    const onAlerts = () => { void load(false); onChanged?.(); };
    es.addEventListener('alerts', onAlerts);
    return () => { es.removeEventListener('alerts', onAlerts); es.close(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onlyUnread, filterWatchlist, filterEntity]);

  useEffect(() => {
    if (!shotMode) return;
    document.body.classList.add('shot-mode');
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShotMode(false); };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.classList.remove('shot-mode');
      window.removeEventListener('keydown', onKey);
    };
  }, [shotMode]);

  const selectedWatchlist = watchlists.find((w) => w.id === filterWatchlist) || null;
  const watchlistOptions = useMemo(() => [
    { value: '', label: '全部监控词' },
    ...watchlists.map((w) => ({
      value: String(w.id),
      label: w.name,
      hint: w.showInAlerts ? '告警显示' : '仅检索'
    }))
  ], [watchlists]);

  const entityNames = useMemo(() => {
    const source = selectedWatchlist ? [selectedWatchlist] : watchlists;
    return [...new Set(source.flatMap((w) => (w.entities || []).map((g) => g.name)))];
  }, [watchlists, selectedWatchlist]);
  const entityOptions = useMemo(() => [
    { value: '', label: '全部主体' },
    ...entityNames.map((name) => ({ value: name, label: name }))
  ], [entityNames]);

  async function markRead(id: number) {
    try { const r = await api.markAlertRead(id); setUnread(r.unread); await load(false); onChanged?.(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  async function markAll() {
    try { await api.markAllAlertsRead(); await load(false); onChanged?.(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  function enterShotMode() {
    if (!filterWatchlist) {
      setError('请先选择要截图给客户的监控词 / 主体');
      return;
    }
    setError(null);
    setShotMode(true);
  }

  return (
    <div className={shotMode ? 'shot-page' : ''}>
      {shotMode ? (
        <div className="shot-head">
          <div>
            <div className="shot-kicker">监控告警</div>
            <h3>{filterEntity || selectedWatchlist?.name}</h3>
            <p className="subtle">仅展示当前筛选范围 · 共 {items.length} 条</p>
          </div>
          <button className="btn ghost sm shot-exit" onClick={() => setShotMode(false)}>退出截图模式 (Esc)</button>
        </div>
      ) : (
        <>
          <div className="page-head">
            <div>
              <h3>监控告警</h3>
              <p className="subtle">监控词命中后自动产生的告警（tier core / actor / related）；可按监控词 / 主体分开查看</p>
            </div>
            <div className="head-actions">
              <div className="pill-tabs">
                <button className={!onlyUnread ? 'on' : ''} onClick={() => setOnlyUnread(false)}>全部</button>
                <button className={onlyUnread ? 'on' : ''} onClick={() => setOnlyUnread(true)}>未读 {unread > 0 ? `(${unread})` : ''}</button>
              </div>
              <button className="btn primary" onClick={markAll} disabled={unread === 0}>全部标为已读</button>
            </div>
          </div>
          <div className="alert-filters">
            <div className="filter-group">
              <span className="filter-label">监控词</span>
              <DropdownSelect
                className="dd-alert"
                value={filterWatchlist ? String(filterWatchlist) : ''}
                options={watchlistOptions}
                searchable={false}
                ariaLabel="按监控词筛选告警"
                placeholder="全部监控词"
                onChange={(v) => { setFilterWatchlist(v ? Number(v) : null); setFilterEntity(''); setShotMode(false); }}
              />
            </div>
            {entityNames.length > 0 && (
              <div className="filter-group">
                <span className="filter-label">主体</span>
                <DropdownSelect
                  className="dd-alert dd-entity"
                  value={filterEntity}
                  options={entityOptions}
                  searchable={false}
                  ariaLabel="按主体筛选告警"
                  placeholder="全部主体"
                  onChange={(v) => { setFilterEntity(v); setShotMode(false); }}
                />
              </div>
            )}
            <button className="btn ghost shot-btn" onClick={enterShotMode} disabled={!filterWatchlist}
              title={!filterWatchlist ? '先选择监控词后再进入客户截图模式' : '隐藏导航与其他筛选，只保留当前监控词 / 主体告警'}>
              客户截图模式
            </button>
            <span className="auto-refresh" title="页面通过 SSE + AJAX 轮询自动刷新，无需手动刷新">
              <span className="live-dot" /> 实时刷新中{lastSync ? ` · ${lastSync}` : ''}
            </span>
            <span className="alert-filter-hint subtle">按主体分开查看，截图不混入其他客户数据</span>
          </div>
        </>
      )}
      {error && <div className="error">{error}</div>}

      <div className="panel no-pad">
        {items.length === 0 ? (
          <div className="empty large">
            <div className="empty-icon">◈</div>
            <div>{loading ? '加载中…' : onlyUnread ? '没有未读告警' : '暂无告警'}</div>
            <p className="subtle">当采集到的条目命中「监控词」时，会自动在这里产生告警并显示未读角标。</p>
          </div>
        ) : (
          <div className="hit-list padded">
            {items.map((a) => (
              <div className={`hit-row alert-row ${a.ack === 0 ? 'unread' : ''}`} key={a.id}>
                <span className={`tier tier-${a.tier}`}>{a.tier}</span>
                <div className="hit-main">
                  <div className="hit-head">
                    <a className="hit-title" href={a.url || '#'} target="_blank" rel="noreferrer">{a.title}</a>
                    <span className="hit-time" title={`首次发现 ${fmtFull(a.first_seen)}`}>
                      采集 {fmtShort(a.last_seen || a.first_seen)}
                    </span>
                  </div>
                  {a.desc && <div className="hit-desc">{a.desc}</div>}
                  <div className="hit-meta">
                    <span className="source-pill">{a.source}</span>
                    {a.entity && <span className="term entity-pill">主体 · {a.entity}</span>}
                    {!shotMode && (
                      <>
                        <span className="term strong">监控词 · {a.watchlist_name}</span>
                        {a.matched_terms.map((t) => <span className="term" key={t}>{t}</span>)}
                        {a.ack === 0
                          ? <button className="btn sm" onClick={() => markRead(a.id)}>标记已读</button>
                          : <span className="status status-ok">已读</span>}
                      </>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
