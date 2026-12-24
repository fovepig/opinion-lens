import { useEffect, useMemo, useState } from 'react';
import { api, type EvidenceItem, type EvidenceStatus, type Watchlist } from '../api';
import { fmtFull } from '../format';
import DropdownSelect from '../components/DropdownSelect';

function fmtDuration(sec: number): string {
  const s = Math.abs(Math.floor(sec));
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} 小时 ${m % 60} 分钟`;
  const d = Math.floor(h / 24);
  return `${d} 天 ${h % 24} 小时`;
}

function evidenceState(it: EvidenceItem): 'ok' | 'partial' | 'failed' | 'pending' {
  if (!it.mirror_id) return 'pending';
  if (it.evidence_error) return (it.html_path || it.screenshot_path) ? 'partial' : 'failed';
  if (!it.server_ip) return 'pending';
  return 'ok';
}

export default function Evidence() {
  const [items, setItems] = useState<EvidenceItem[]>([]);
  const [total, setTotal] = useState(0);
  const [pending, setPending] = useState(0);
  const [job, setJob] = useState<EvidenceStatus | null>(null);
  const [watchlists, setWatchlists] = useState<Watchlist[]>([]);
  const [filterWatchlist, setFilterWatchlist] = useState('');
  const [filterEntity, setFilterEntity] = useState('');
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState('');

  async function load(showSpinner = false) {
    if (showSpinner) setLoading(true);
    try {
      const r = await api.evidence({
        watchlist: filterWatchlist ? Number(filterWatchlist) : undefined,
        entity: filterEntity || undefined,
        limit: 100,
        offset: 0
      });
      setItems(r.items);
      setTotal(r.total);
      setPending(r.pending);
      setJob(r.status);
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
    const t = window.setInterval(() => { load(false); }, 3000);
    return () => window.clearInterval(t);
  }, [filterWatchlist, filterEntity]);

  const selectedWatchlist = watchlists.find((w) => String(w.id) === filterWatchlist) || null;
  const entityNames = useMemo(() => [...new Set(
    (selectedWatchlist ? [selectedWatchlist] : watchlists).flatMap((w) => (w.entities || []).map((g) => g.name))
  )], [watchlists, selectedWatchlist]);

  async function collectOne(it: EvidenceItem) {
    setBusyId(it.item_id); setError(null); setMsg(null);
    try {
      await api.collectEvidence({ itemId: it.item_id });
      await load(false);
      setMsg(`已取证：${it.title.slice(0, 60)}`);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusyId(null); }
  }

  async function collectAll(force: boolean) {
    if (force && !confirm('确认重新取证全部命中项？截图与抓取可能需要一些时间。')) return;
    setBatchBusy(true); setError(null); setMsg(null);
    try {
      const r = await api.collectEvidence({ all: true, force });
      if (r.status) setJob(r.status);
      setMsg(r.queued > 0 ? `已加入取证队列：${r.queued} 条（后台逐条抓取网页/截图/解析 IP）` : '当前没有需要取证的命中项');
      await load(false);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBatchBusy(false); }
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h3>取证</h3>
          <p className="subtle">命中特征标注 · 链接与本地网页镜像 · 整页截图 · 服务器 IP 归属 · 发布时间与暴露时长</p>
        </div>
        <div className="head-actions">
          <span className="auto-refresh"><span className="live-dot" /> 实时刷新中{lastSync ? ` · ${lastSync}` : ''}</span>
          <button className="btn primary" onClick={() => collectAll(false)} disabled={batchBusy || job?.running || pending === 0}>
            {job?.running ? `取证中 ${job.done}/${job.total}` : `一键取证待采（${pending}）`}
          </button>
          <button className="btn ghost" onClick={() => collectAll(true)} disabled={batchBusy || job?.running}>全部重新取证</button>
        </div>
      </div>

      <div className="evidence-toolbar">
        <div className="filter-group">
          <span className="filter-label">监控词</span>
          <DropdownSelect
            className="dd-alert"
            value={filterWatchlist}
            ariaLabel="按监控词筛选取证"
            placeholder="全部监控词"
            searchable={false}
            onChange={(v) => { setFilterWatchlist(v); setFilterEntity(''); }}
            options={[
              { value: '', label: '全部监控词' },
              ...watchlists.map((w) => ({ value: String(w.id), label: w.name }))
            ]}
          />
        </div>
        {entityNames.length > 0 && (
          <div className="filter-group">
            <span className="filter-label">主体</span>
            <DropdownSelect
              className="dd-alert dd-entity"
              value={filterEntity}
              ariaLabel="按主体筛选取证"
              placeholder="全部主体"
              searchable={false}
              onChange={(v) => setFilterEntity(v)}
              options={[
                { value: '', label: '全部主体' },
                ...entityNames.map((n) => ({ value: n, label: n }))
              ]}
            />
          </div>
        )}
        <span className="evidence-count">命中项 <b>{total}</b> · 待取证 <b>{pending}</b></span>
        {job?.running && (
          <span className="evidence-job">
            <span className="spinner sm" /> 正在取证 {job.done + job.failed}/{job.total}
            {job.current ? ` · ${job.current}` : ''}
          </span>
        )}
      </div>

      {msg && <div className="toast okbox">{msg}</div>}
      {error && <div className="error">{error}</div>}

      {items.length === 0 ? (
        <div className="empty large panel">
          <div className="empty-icon">◈</div>
          <div>{loading ? '加载中…' : '暂无命中取证记录'}</div>
          <p className="subtle">当监控词命中条目后，这里会自动对命中网页进行抓取、整页截图、解析服务器 IP 与发布时间；也可以点击「一键取证待采」。</p>
        </div>
      ) : (
        <div className="evidence-list">
          {items.map((it) => {
            const state = evidenceState(it);
            const shotUrl = it.mirror_id ? `/api/evidence/item/${it.item_id}/screenshot?t=${encodeURIComponent(it.evidence_at || '')}` : '';
            const htmlUrl = `/api/evidence/item/${it.item_id}/file?type=html&t=${encodeURIComponent(it.evidence_at || '')}`;
            const textUrl = `/api/evidence/item/${it.item_id}/file?type=text&t=${encodeURIComponent(it.evidence_at || '')}`;
            return (
              <div className={`ev-card ev-${state}`} key={it.hit_id}>
                <div className="ev-head">
                  <span className={`tier tier-${it.tier}`}>{it.tier}</span>
                  <div className="ev-title-wrap">
                    <a className="ev-title" href={it.final_url || it.url || '#'} target="_blank" rel="noreferrer">{it.title}</a>
                    <div className="ev-meta">
                      <span className="source-pill">{it.source}</span>
                      <span className="term strong">监控词 · {it.watchlist_name}</span>
                      {it.entity && <span className="term entity-pill">主体 · {it.entity}</span>}
                      <span className="time">命中 {fmtFull(it.first_seen)}</span>
                    </div>
                  </div>
                  <div className="ev-actions">
                    <span className={`ev-state ev-state-${state}`}>
                      {state === 'ok' ? '已取证' : state === 'partial' ? '部分取证' : state === 'failed' ? '取证失败' : '未取证'}
                    </span>
                    <button className="btn ghost sm" disabled={busyId === it.item_id || job?.running}
                      onClick={() => collectOne(it)}>
                      {busyId === it.item_id ? '取证中…' : (it.mirror_id ? '重新取证' : '采集取证')}
                    </button>
                  </div>
                </div>

                <div className="ev-features">
                  <span className="ev-label">命中特征（{it.matched_terms.length}）</span>
                  <div className="tag-row">
                    {it.matched_terms.map((t) => (
                      <span className={`term ev-term ${it.tier === 'core' ? 'strong' : it.tier === 'actor' ? 'actor' : ''}`} key={t}>{t}</span>
                    ))}
                  </div>
                </div>

                <div className="ev-grid">
                  <div className="ev-field">
                    <div className="ev-label">链接</div>
                    <div className="ev-value">
                      <a href={it.url} target="_blank" rel="noreferrer" className="ev-link">{it.url || '—'}</a>
                      {it.final_url && it.final_url !== it.url && <div className="ev-sub">最终：<a href={it.final_url} target="_blank" rel="noreferrer">{it.final_url}</a></div>}
                    </div>
                  </div>
                  <div className="ev-field">
                    <div className="ev-label">服务器 IP / 归属</div>
                    <div className="ev-value">
                      {it.server_ip ? (
                        <>
                          <code className="ev-ip">{it.server_ip}</code>{' '}
                          {it.ip_in_china === true ? <span className="geo-badge geo-cn">中国境内</span> :
                            it.ip_in_china === false ? <span className="geo-badge geo-out">境外{it.ip_country_code ? ` · ${it.ip_country_code}` : ''}</span> :
                              <span className="geo-badge geo-unknown">归属未知</span>}
                          <div className="ev-sub">
                            {[it.ip_country, it.ip_city, it.ip_isp].filter(Boolean).join(' · ') || '—'}
                          </div>
                        </>
                      ) : <span className="muted">{it.evidence_error ? '未解析' : '待取证'}</span>}
                    </div>
                  </div>
                  <div className="ev-field">
                    <div className="ev-label">发布时间 / 本地采集时间 / 暴露时间</div>
                    <div className="ev-value">
                      <div>发布时间：{it.published_at ? <b>{fmtFull(it.published_at)}</b> : <span className="muted">未识别到发布时间</span>}</div>
                      <div className="ev-sub">本地采集：{it.evidence_at ? fmtFull(it.evidence_at) : '—'}</div>
                      {it.exposure_seconds !== null && it.exposure_seconds !== undefined ? (
                        it.exposure_seconds < 0
                          ? <div className="ev-exposure warn">时间校验异常：发布时间晚于本地采集时间 {fmtDuration(it.exposure_seconds)}</div>
                          : <div className="ev-exposure">暴露时间：<b>{fmtDuration(it.exposure_seconds)}</b></div>
                      ) : <div className="ev-sub">暴露时间：{it.published_at ? '—' : '无发布时间，无法计算'}</div>}
                    </div>
                  </div>
                  <div className="ev-field">
                    <div className="ev-label">取证文件</div>
                    <div className="ev-value">
                      {it.mirror_id ? (
                        <div className="ev-files">
                          {it.screenshot_path && <a href={shotUrl} target="_blank" rel="noreferrer">整页截图</a>}
                          {it.html_path && <a href={htmlUrl} target="_blank" rel="noreferrer">网页 HTML</a>}
                          {it.text_path && <a href={textUrl} target="_blank" rel="noreferrer">正文文本</a>}
                          {it.http_status ? <span className="ev-sub">HTTP {it.http_status}</span> : null}
                        </div>
                      ) : <span className="muted">尚未抓取</span>}
                      {it.sha256 && <div className="ev-sub ev-sha" title={it.sha256}>SHA256 {it.sha256.slice(0, 16)}…</div>}
                      {it.evidence_error && <div className="ev-error-txt">取证提示：{it.evidence_error}</div>}
                    </div>
                  </div>
                </div>

                {it.screenshot_path && (
                  <div className="ev-shot-wrap">
                    <a href={shotUrl} target="_blank" rel="noreferrer" title="点击查看完整截图">
                      <img className="ev-thumb" loading="lazy" src={shotUrl} alt="网页整页截图" />
                    </a>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
