import { useState } from 'react';
import { api, type AuthUser } from '../api';

export default function Login({ onSuccess }: { onSuccess: (user: AuthUser) => void }) {
  const [mode, setMode] = useState<'password' | 'token'>('password');
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (mode === 'password' && (!username.trim() || !password)) {
      setError('请输入管理员账号和密码');
      return;
    }
    if (mode === 'token' && !token.trim()) {
      setError('请输入 API Token');
      return;
    }
    setBusy(true);
    try {
      const r = mode === 'password'
        ? await api.login({ username: username.trim(), password })
        : await api.login({ token: token.trim() });
      onSuccess(r.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sso-page">
      <div className="sso-shell">
        <div className="sso-intro">
          <div className="sso-brand">
            <div className="brand-mark">
              <svg viewBox="0 0 32 32" width="38" height="38" aria-hidden="true">
                <defs>
                  <linearGradient id="sso-lg" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#5b9dff" />
                    <stop offset="100%" stopColor="#a78bfa" />
                  </linearGradient>
                </defs>
                <rect x="2" y="2" width="28" height="28" rx="9" fill="url(#sso-lg)" />
                <path d="M9 17.5 14 12l4 4 5-5.5" stroke="#fff" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />
                <circle cx="23" cy="10.5" r="1.8" fill="#fff" />
              </svg>
            </div>
            <div>
              <div className="sso-brand-name">舆镜</div>
              <div className="sso-brand-sub">OpinionLens · 舆情监控平台</div>
            </div>
          </div>
          <div className="sso-badge">SSO 单点登录</div>
          <h1>全域舆情态势<br />统一身份认证</h1>
          <p>登录后访问热榜、搜索、微信、取证与告警面板。所有面板 API 均需会话或 API Token 鉴权。</p>
          <ul>
            <li>单点登录会话 Cookie（HttpOnly）</li>
            <li>管理员面板颁发、吊销 API Token</li>
            <li>管理员 / 运维 / 只读 三级权限</li>
          </ul>
        </div>

        <div className="sso-form-wrap">
          <div className="sso-form-head">
            <h2>登录控制台</h2>
            <p>使用 SSO 账号或已颁发的 API Token</p>
          </div>
          <div className="sso-tabs">
            <button type="button" className={mode === 'password' ? 'on' : ''} onClick={() => { setMode('password'); setError(null); }}>账号登录</button>
            <button type="button" className={mode === 'token' ? 'on' : ''} onClick={() => { setMode('token'); setError(null); }}>API Token</button>
          </div>
          <form onSubmit={submit} className="sso-form">
            {mode === 'password' ? (
              <>
                <label>账号
                  <input autoComplete="username" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="SSO 账号" />
                </label>
                <label>密码
                  <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="请输入密码" autoFocus />
                </label>
              </>
            ) : (
              <label>API Token
                <input value={token} onChange={(e) => setToken(e.target.value)} placeholder="ol_xxxxxxxxxxxxxxxx" autoFocus />
                <small>在管理员设置面板中颁发，仅显示一次</small>
              </label>
            )}
            {error && <div className="sso-error">{error}</div>}
            <button className="sso-submit" type="submit" disabled={busy}>{busy ? '正在登录…' : '单点登录'}</button>
          </form>
          <div className="sso-foot">会话有效期 7 天 · API 请求支持 <code>Authorization: Bearer &lt;token&gt;</code></div>
        </div>
      </div>
    </div>
  );
}
