import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, type RunRow } from '../api';
import { fmtFull } from '../format';

function runStatus(r: RunRow): 'running' | 'success' | 'failed' {
  if (r.status === 'running' || r.status === 'success' || r.status === 'failed') return r.status;
  if (!r.finished_at) return 'running';
  return (r.error_text || (r.source_count > 0 && r.ok_count === 0)) ? 'failed' : 'success';
}

const STATUS_LABEL: Record<string, string> = {
  running: '正在采集数据源中',
  success: '采集完毕',
  failed: '采集失败'
};

function duration(r: RunRow) {
  if (!r.finished_at) return '…';
  return Math.max(0, Math.round((new Date(r.finished_at).getTime() - new Date(r.started_at).getTime()) / 1000)) + 's';
}

export default function Runs() {
  const [runs, setRuns] = useState<RunRow[]>([]);
  const [detail, setDetail] = useState<{ run: RunRow; sources: any[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function load(showSpinner = false) {
    if (showSpinner) setLoading(true);
    try { setRuns((await api.runs(50)).items); setError(null); }
    catch (e) { if (showSpinner) setError(e instanceof Error ? e.message : String(e)); }
    finally { if (showSpinner) setLoading(false); }
  }

  useEffect(() => {
    load(true);
    // 自动轮询：采集中的状态实时刷新（通常 ~5-15 秒）
    const t = window.setInterval(() => { load(false); }, 1800);
    return () => window.clearInterval(t);
  }, []);

  async function open(id: number) {
    try { setDetail(await api.runDetail(id)); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  useEffect(() => {
    if (!detail) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setDetail(null); };
    window.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [detail]);

  return (
    <div>
      <div className="page-head">
        <div><h3>采集记录</h3><p className="subtle">正在采集数据源中 / 采集完毕 / 采集失败 · 每 1.8s 自动刷新</p></div>
        <button className="btn ghost" onClick={() => load(true)} disabled={loading}>{loading ? '刷新中…' : '刷新'}</button>
      </div>
      {error && <div className="error">{error}</div>}

      {detail && createPortal(
        <div className="run-modal-backdrop" onClick={() => setDetail(null)}>
          <div className="run-modal" role="dialog" aria-modal="true" aria-label={`Run ${detail.run.id} 来源明细`} onClick={(e) => e.stopPropagation()}>
            <div className="run-modal-head">
              <div>
                <h4>Run #{detail.run.id} 来源明细</h4>
                <p className="subtle">{fmtFull(detail.run.started_at)} · {STATUS_LABEL[runStatus(detail.run)]} · {detail.run.error_count} 个异常源</p>
              </div>
              <button className="run-modal-close" aria-label="关闭" title="关闭 (Esc)" onClick={() => setDetail(null)}>×</button>
            </div>
            <div className="run-modal-body">
              <table className="modern-table">
                <thead><tr><th>来源</th><th>状态</th><th>HTTP</th><th>耗时</th><th>条目</th><th>错误</th></tr></thead>
                <tbody>
                  {detail.sources.map((s) => (
                    <tr key={s.id}>
                      <td>{s.source_title ? `${s.source_title} ` : ''}<span className="src-id">{s.source}</span></td>
                      <td><span className={`status status-${s.status}`}>{s.status}</span></td>
                      <td>{s.http_status ?? '—'}</td>
                      <td>{s.latency_ms ?? '—'}ms</td>
                      <td>{s.total ?? 0}</td>
                      <td className="errtext">{s.error || ''}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>,
        document.body
      )}

      <div className="run-grid">
        {runs.map((r) => {
          const st = runStatus(r);
          return (
            <div className={`run-card ${detail?.run.id === r.id ? 'selected' : ''} run-card-${st}`} key={r.id}>
              <div className="run-head">
                <div className="run-id">#{r.id}</div>
                <span className={`chip ${st === 'failed' ? 'chip-err' : st === 'running' ? 'chip-running' : 'chip-ok'}`}>{r.trigger}</span>
                <span className="run-time">{fmtFull(r.started_at).slice(5)}</span>
              </div>
              <div className={`run-status run-status-${st}`}>
                {st === 'running' && <span className="spinner sm" />}
                {st === 'success' && <span className="status-dot-check">✓</span>}
                {st === 'failed' && <span>!</span>}
                <span>{STATUS_LABEL[st]}</span>
              </div>
              <div className="run-metrics">
                <div><b>{r.ok_count}<span className="muted">/{r.source_count}</span></b><span>源成功</span></div>
                <div><b>{r.item_count}</b><span>条目 <em>+{r.new_item_count}</em></span></div>
                <div><b>{r.hit_count}</b><span>命中 <em>+{r.new_hit_count}</em></span></div>
                <div><b>{duration(r)}</b><span>耗时</span></div>
              </div>
              <div className="run-foot">
                <span className={`status ${r.error_count > 0 || st === 'failed' ? 'status-error' : 'status-ok'}`}>
                  {st === 'running' ? `${r.source_count || '—'} 个源采集中` : st === 'failed' ? '采集失败' : r.error_count > 0 ? `${r.error_count} 个源异常` : '全部正常'}
                </span>
                <button className="btn ghost sm" onClick={() => open(r.id)}>细节 →</button>
              </div>
              {st === 'running' && <div className="run-progress"><div className="run-progress-bar" /></div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}
