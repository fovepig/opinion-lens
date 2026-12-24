import { useEffect, useRef, useState } from 'react';
import { api, type AuthUser } from './api';
import Login from './pages/Login';
import Overview from './pages/Overview';
import Hits from './pages/Hits';
import Alerts from './pages/Alerts';
import Evidence from './pages/Evidence';
import Sources from './pages/Sources';
import Runs from './pages/Runs';
import Watchlists from './pages/Watchlists';
import Admin from './pages/Admin';

type Tab = 'overview' | 'hits' | 'alerts' | 'evidence' | 'sources' | 'runs' | 'watchlists' | 'admin';

const TABS: Array<{ id: Tab; label: string; desc: string; icon: string }> = [
  { id: 'overview', label: '总览', desc: '监控态势与最新线索', icon: 'M4 13h6V4H4v9Zm10 7h6V4h-6v16ZM4 20h6v-5H4v5ZM14 9h6V4h-6v5Z' },
  { id: 'hits', label: '命中线索', desc: '全网采集记录 · 输入关键词直接搜索标题/摘要', icon: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 5a5 5 0 1 1 0 10 5 5 0 0 1 0-10Z' },
  { id: 'alerts', label: '告警', desc: '监控词命中后的主动报警', icon: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9Zm-8 13a2 2 0 0 0 4 0' },
  { id: 'evidence', label: '取证', desc: '命中特征 · 网页镜像 · 整页截图 · IP 归属 · 暴露时间', icon: 'M4 5h16v14H4zM8 9h8M8 13h5M15 12.5l2.5 2.5-2.5 2.5' },
  { id: 'sources', label: '数据源', desc: '官方热榜 + 搜索接口 + 安全站点 RSS + 勒索情报 + 微信公众号', icon: 'M4 6c0-1.66 3.58-3 8-3s8 1.34 8 3-3.58 3-8 3-8-1.34-8-3Zm0 5c0 1.66 3.58 3 8 3s8-1.34 8-3M4 16c0 1.66 3.58 3 8 3s8-1.34 8-3' },
  { id: 'runs', label: '采集记录', desc: '每轮采集的成功率与错误', icon: 'M12 8v4l3 2m6-2a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z' },
  { id: 'watchlists', label: '监控词', desc: '主体词 / 上下文 / 强标识 / 排除词', icon: 'M4 6h16M4 12h16M4 18h10' }
];

const ADMIN_TAB: { id: Tab; label: string; desc: string; icon: string } = {
  id: 'admin', label: '管理员设置', desc: 'SSO 单点登录 · API Token 颁发与权限管理',
  icon: 'M12 3a4 4 0 0 0-4 4v2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8a2 2 0 0 0-2-2h-2V7a4 4 0 0 0-4-4Zm-2 6V7a2 2 0 1 1 4 0v2h-4Zm2 4a1.5 1.5 0 0 1 1 2.6V17h-2v-1.4A1.5 1.5 0 0 1 12 13Z'
};

const ROLE_LABEL: Record<string, string> = { admin: '管理员', operator: '运维', viewer: '只读' };

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

export default function App() {
  const [tab, setTab] = useState<Tab>('overview');
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [health, setHealth] = useState<any>(null);
  const [query, setQuery] = useState('');
  const [hitsSeed, setHitsSeed] = useState<{ keyword: string; n: number } | null>(null);
  const [unread, setUnread] = useState(0);
  const [toastVisible, setToastVisible] = useState(false);
  const [toastCount, setToastCount] = useState(0);
  const prevUnread = useRef<number | null>(null);
  const tabs = authUser?.role === 'admin' ? [...TABS, ADMIN_TAB] : TABS;
  const current = tabs.find((t) => t.id === tab) || TABS[0];

  useEffect(() => {
    let alive = true;
    api.authMe()
      .then((r) => { if (alive) setAuthUser(r.authenticated && r.user ? r.user : null); })
      .catch(() => { if (alive) setAuthUser(null); })
      .finally(() => { if (alive) setAuthChecking(false); });
    const onUnauthorized = () => setAuthUser(null);
    window.addEventListener('auth:unauthorized', onUnauthorized);
    return () => { alive = false; window.removeEventListener('auth:unauthorized', onUnauthorized); };
  }, []);

  useEffect(() => {
    if (!authUser) return;
    let alive = true;
    const load = () => {
      api.health()
        .then((h) => { if (alive) setHealth(h); })
        .catch((e) => { if (alive) setHealth({ status: 'error', upstream: { ok: false, error: String(e) } }); });
    };
    load();
    const t = window.setInterval(load, 15000);
    return () => { alive = false; window.clearInterval(t); };
  }, [authUser]);

  useEffect(() => {
    if (!authUser) return;
    let alive = true;
    let hideTimer: number | undefined;
    const check = () => {
      api.alertsUnread().then((r) => {
        if (!alive) return;
        setUnread(r.unread);
        const prev = prevUnread.current;
        if (prev !== null && r.unread > prev) {
          setToastCount(r.unread - prev);
          setToastVisible(true);
          window.clearTimeout(hideTimer);
          hideTimer = window.setTimeout(() => { if (alive) setToastVisible(false); }, 8000);
        }
        prevUnread.current = r.unread;
      }).catch(() => undefined);
    };
    check();
    const t = window.setInterval(check, 5000);
    return () => { alive = false; window.clearInterval(t); window.clearTimeout(hideTimer); };
  }, [authUser]);

  function refreshUnread() {
    api.alertsUnread().then((r) => { setUnread(r.unread); prevUnread.current = r.unread; }).catch(() => undefined);
  }

  function openAlerts() {
    setTab('alerts');
    setToastVisible(false);
  }

  function submitSearch(e: React.FormEvent) {
    e.preventDefault();
    const kw = query.trim();
    setHitsSeed({ keyword: kw, n: Date.now() });
    setTab('hits');
  }

  async function logout() {
    try { await api.logout(); } catch { /* ignore */ }
    prevUnread.current = null;
    setUnread(0);
    setHealth(null);
    setTab('overview');
    setAuthUser(null);
  }

  if (authChecking) {
    return <div className="auth-loading"><span className="spinner" /> 正在验证登录状态…</div>;
  }
  if (!authUser) {
    return <Login onSuccess={(u) => { setAuthUser(u); setTab('overview'); }} />;
  }

  const upstreamOk = health?.upstream?.ok === true;
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <svg viewBox="0 0 32 32" width="30" height="30" aria-hidden="true">
              <defs>
                <linearGradient id="lg" x1="0" y1="0" x2="1" y2="1">
                  <stop offset="0%" stopColor="#5b9dff" />
                  <stop offset="100%" stopColor="#a78bfa" />
                </linearGradient>
              </defs>
              <rect x="2" y="2" width="28" height="28" rx="9" fill="url(#lg)" />
              <path d="M9 17.5 14 12l4 4 5-5.5" stroke="#fff" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
              <circle cx="23" cy="10.5" r="1.8" fill="#fff" />
            </svg>
          </div>
          <div>
            <div className="brand-name">舆镜</div>
            <div className="brand-sub">OpinionLens</div>
          </div>
        </div>

        <div className="nav-title">工作台</div>
        <nav className="nav">
          {tabs.map((t) => (
            <button key={t.id} className={`nav-item ${tab === t.id ? 'active' : ''}`} onClick={() => setTab(t.id)}>
              <span className="nav-icon"><Icon d={t.icon} /></span>
              <span>{t.label}</span>
              {t.id === 'alerts' && unread > 0 && <span className="nav-badge">{unread > 99 ? '99+' : unread}</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-foot">
          <div className="mini-card">
            <div className="mini-row">
              <span className="dot" style={{ background: health?.status === 'ok' ? 'var(--ok)' : 'var(--muted)' }} />
              <span>平台</span>
              <span className="mini-val">{health?.status === 'ok' ? '正常' : '…'}</span>
            </div>
            <div className="mini-row">
              <span className="dot" style={{ background: upstreamOk ? 'var(--ok)' : 'var(--bad)' }} />
              <span>上游热榜</span>
              <span className="mini-val">{upstreamOk ? `${health?.upstream?.latencyMs ?? '—'}ms` : '异常'}</span>
            </div>
            <div className="mini-row">
              <span className="dot" style={{ background: health?.scheduler?.running ? 'var(--warn)' : 'var(--ok)' }} />
              <span>调度</span>
              <span className="mini-val">{health?.scheduler?.running ? '采集中' : '待命'}</span>
            </div>
            <div className="mini-foot">每 10 分钟自动采集 · {health?.scheduler?.schedule ?? '—'}</div>
          </div>
          <div className="sidebar-user">
            <div className="user-avatar">{(authUser.displayName || authUser.username).slice(0, 1).toUpperCase()}</div>
            <div className="user-main">
              <div className="user-name">{authUser.displayName || authUser.username}</div>
              <div className="user-role">{ROLE_LABEL[authUser.role] || authUser.role} · SSO 已登录</div>
            </div>
            <button className="btn ghost sm" onClick={logout} title="退出登录">退出</button>
          </div>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <div>
            <h2>{current.label}</h2>
            <p>{current.desc}</p>
          </div>
          <form className="global-search" onSubmit={submitSearch}>
            <span className="gs-icon"><Icon d="M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm10 2-4.35-4.35" /></span>
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="全局搜索全网采集记录（标题/摘要）…" />
            <button type="submit">搜索</button>
          </form>
        </header>
        <main className="content">
          <div className="page-anim" key={tab}>
            {tab === 'overview' && <Overview onOpenHits={() => setTab('hits')} />}
            {tab === 'hits' && <Hits seed={hitsSeed} />}
            {tab === 'alerts' && <Alerts onChanged={refreshUnread} />}
            {tab === 'evidence' && <Evidence />}
            {tab === 'sources' && <Sources />}
            {tab === 'runs' && <Runs />}
            {tab === 'watchlists' && <Watchlists />}
            {tab === 'admin' && authUser.role === 'admin' && <Admin user={authUser} />}
          </div>
        </main>
      </div>
      {toastVisible && (
        <div className="alert-toast" onClick={openAlerts}>
          <span className="alert-toast-icon">!</span>
          <div>
            <b>监控词命中告警</b>
            <div className="alert-toast-sub">新增 {toastCount} 条命中线索</div>
          </div>
          <span className="alert-toast-cta">查看 →</span>
        </div>
      )}
    </div>
  );
}
