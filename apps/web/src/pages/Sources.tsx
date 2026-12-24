import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { fmtShort } from '../format';

export default function Sources() {
  const [rows, setRows] = useState<any[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [collecting, setCollecting] = useState(false);
  const [summary, setSummary] = useState<any>(null);
  const [keyword, setKeyword] = useState('');
  const [manualStatus, setManualStatus] = useState<any>({ state: 'idle' });
  const [manualStarting, setManualStarting] = useState(false);
  const [manualSummary, setManualSummary] = useState<any>(null);
  const [manualError, setManualError] = useState<string | null>(null);
  const ingestRunning = useRef(false);

  async function load() {
    try { setRows((await api.statsSources()).items); setError(null); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  useEffect(() => {
    load();
    const t = window.setInterval(load, 10000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const st = await api.wechatManualStatus();
        if (!alive) return;
        setManualStatus(st);
        if (st.state === 'done' && st.ready && !ingestRunning.current) {
          ingestRunning.current = true;
          try {
            const sum = await api.wechatManualIngest();
            if (alive) { setManualSummary(sum); setManualError(null); }
            await load();
          } catch (e) {
            if (alive) setManualError(e instanceof Error ? e.message : String(e));
          } finally {
            ingestRunning.current = false;
          }
        }
      } catch { /* ignore polling errors */ }
    };
    poll();
    const t = window.setInterval(poll, 1800);
    return () => { alive = false; window.clearInterval(t); };
  }, []);

  async function startWechatManual() {
    setManualError(null); setManualSummary(null);
    setManualStarting(true);
    try {
      await api.wechatManualStart();
      setManualStatus({ state: 'starting', message: '正在打开浏览器窗口…' });
    } catch (e) {
      setManualError(e instanceof Error ? e.message : String(e));
    } finally {
      setManualStarting(false);
    }
  }

  async function collect() {
    setCollecting(true); setSummary(null);
    try { setSummary(await api.collectNow()); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setCollecting(false); }
  }

  const total = rows.length;
  const ok = rows.filter((r) => r.last_status === 'ok').length;
  const err = rows.filter((r) => r.last_status === 'error').length;
  const empty = rows.filter((r) => r.last_status === 'empty').length;
  const filtered = keyword.trim()
    ? rows.filter((r) => `${r.name} ${r.title} ${r.last_error || ''}`.toLowerCase().includes(keyword.trim().toLowerCase()))
    : rows;

  return (
    <div>
      <div className="page-head">
        <div>
          <h3>数据源与采集</h3>
          <p className="subtle">64 个官方热榜 + Google/Bing/B站/CSDN/GitHub 搜索 + 安全站点 RSS + 勒索情报源；单源故障自动隔离</p>
        </div>
        <div className="head-actions">
          <input className="search-input sm" placeholder="筛选来源…" value={keyword} onChange={(e) => setKeyword(e.target.value)} />
          <button className="btn primary" onClick={collect} disabled={collecting}>
            {collecting ? <><span className="spinner light" /> 正在采集数据源中…</> : '立即采集全部来源'}
          </button>
        </div>
      </div>

      <div className="panel wechat-manual-card">
        <div className="wechat-manual-head">
          <div>
            <h4>微信公众号人工采集（搜狗人机验证）</h4>
            <p className="subtle">点击按钮会在桌面打开浏览器窗口；人工完成搜狗验证后，平台自动解析 mp.weixin.qq.com 链接 → 标题命中 → 抓取正文并落地本地镜像/取证。</p>
          </div>
          <button className="btn primary" onClick={startWechatManual} disabled={manualStarting || ['starting', 'waiting_captcha', 'collected_term'].includes(manualStatus.state)}>
            {['starting', 'waiting_captcha', 'collected_term'].includes(manualStatus.state)
              ? <><span className="spinner light" /> 等待人工验证中…</>
              : '人工验证并采集公众号'}
          </button>
        </div>
        {['starting', 'waiting_captcha', 'collected_term'].includes(manualStatus.state) && (
          <div className="wechat-manual-status">
            <span className="spinner sm" />
            <span>{manualStatus.message || '请在打开的浏览器窗口中完成人机验证…'}</span>
            {manualStatus.term && <span className="source-pill">当前：{manualStatus.term}</span>}
            {manualStatus.count !== undefined && <span className="term">已解析 {manualStatus.count} 篇</span>}
          </div>
        )}
        {manualStatus.state === 'done' && (
          <div className="wechat-manual-status"><span className="spinner sm" /> 解析完成，正在入库并抓取文章镜像…</div>
        )}
        {manualStatus.state === 'error' && <div className="error">人工采集出错：{manualStatus.message || '未知错误'}</div>}
        {manualSummary && (
          <div className="toast okbox">
            人工采集入库完毕：run #{manualSummary.runId} · 解析文章 {manualStatus.count ?? 0} 篇 · 标题命中入库 {manualSummary.itemCount} 篇（新 {manualSummary.newItemCount}） · 告警命中 {manualSummary.hitCount}（新 {manualSummary.newHitCount}）
          </div>
        )}
        {manualError && <div className="error">{manualError}</div>}
      </div>

      <div className="mini-stats">
        <div className="mini-stat"><span className="dot ok" />正常 <b>{ok}</b></div>
        <div className="mini-stat"><span className="dot warn" />空返回 <b>{empty}</b></div>
        <div className="mini-stat"><span className="dot bad" />异常 <b>{err}</b></div>
        <div className="mini-stat">共 <b>{total}</b> 个来源</div>
      </div>

      {summary && (
        <div className="toast okbox">
          <b>采集完毕</b> · run #{summary.runId} · 源 {summary.okCount}/{summary.sourceCount} · 条目 {summary.itemCount}（新 {summary.newItemCount}） · 命中 {summary.hitCount}（新 {summary.newHitCount}）
          {summary.errorText ? ` · ${summary.errorText}` : ''}
        </div>
      )}
      {error && <div className="error">{error}</div>}

      <div className="panel no-pad">
        <table className="modern-table">
          <thead>
            <tr><th>来源</th><th>状态</th><th>最近采集</th><th>最新条目</th><th>成功 / 失败</th><th>成功率</th><th>平均耗时</th><th>错误</th></tr>
          </thead>
          <tbody>
            {filtered.map((r) => {
              const okr = Number(r.ok_runs ?? 0), errr = Number(r.error_runs ?? 0);
              const rate = okr + errr > 0 ? Math.round((okr / (okr + errr)) * 100) : null;
              return (
                <tr key={r.name}>
                  <td>
                    <div className="src-cell">
                      <span className="src-avatar">{(r.title || r.name).slice(0, 1)}</span>
                      <div><div className="src-name">{r.title || r.name}</div><div className="src-id">{r.name}</div></div>
                    </div>
                  </td>
                  <td><span className={`status status-${r.last_status || 'none'}`}>{r.last_status || '—'}</span></td>
                  <td className="nowrap muted">{r.last_fetched_at ? fmtShort(r.last_fetched_at) : '—'}</td>
                  <td>{r.last_total ?? '—'}</td>
                  <td>{okr} / {errr}</td>
                  <td style={{ minWidth: 110 }}>
                    {rate === null ? <span className="muted">—</span> : (
                      <div className="rate"><div className="rate-track"><div className="rate-fill" style={{ width: `${rate}%`, background: rate >= 90 ? 'var(--ok)' : rate >= 60 ? 'var(--warn)' : 'var(--bad)' }} /></div><span>{rate}%</span></div>
                    )}
                  </td>
                  <td>{r.avg_latency_ms ? Math.round(Number(r.avg_latency_ms)) + 'ms' : '—'}</td>
                  <td className="errtext">{r.last_error || ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
