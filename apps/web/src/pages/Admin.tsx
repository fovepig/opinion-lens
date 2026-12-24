import { useEffect, useState } from 'react';
import { api, type ApiTokenItem, type AuthUser } from '../api';
import { fmtFull } from '../format';

const ROLE_LABEL: Record<string, string> = { admin: '管理员', operator: '运维/操作', viewer: '只读' };
const STATUS_LABEL: Record<string, string> = { active: '有效', revoked: '已吊销', expired: '已过期' };

export default function Admin({ user }: { user: AuthUser }) {
  const [tokens, setTokens] = useState<ApiTokenItem[]>([]);
  const [name, setName] = useState('');
  const [role, setRole] = useState('operator');
  const [expires, setExpires] = useState('30');
  const [issued, setIssued] = useState<{ token: string; item: ApiTokenItem } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  async function load() {
    try { setTokens((await api.adminTokens()).items); setError(null); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  useEffect(() => { load(); const t = window.setInterval(load, 8000); return () => window.clearInterval(t); }, []);

  async function create() {
    if (!name.trim()) { setError('请填写 Token 用途名称'); return; }
    setBusy(true); setError(null); setMsg(null); setCopied(false);
    try {
      const days = Number(expires);
      const r = await api.createToken({
        name: name.trim(), role,
        ...(Number.isFinite(days) && days > 0 ? { expiresInDays: days } : {})
      });
      setIssued(r);
      setName('');
      await load();
      setMsg('API Token 已颁发，请立即复制保存（只显示一次）');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }

  async function revoke(t: ApiTokenItem) {
    if (!confirm(`确认吊销 Token「${t.name}」？吊销后使用该 Token 的调用将立即失败。`)) return;
    try { await api.revokeToken(t.id); await load(); setMsg(`已吊销 Token「${t.name}」`); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  async function copyToken() {
    if (!issued) return;
    try {
      await navigator.clipboard.writeText(issued.token);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { setError('复制失败，请手动选择复制'); }
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h3>管理员设置</h3>
          <p className="subtle">SSO 单点登录会话 · 面板 API Token 颁发与吊销 · 所有 <code>/api/*</code> 接口强制鉴权</p>
        </div>
        <div className="head-actions">
          <button className="btn ghost" onClick={load}>刷新</button>
        </div>
      </div>

      {error && <div className="error">{error}</div>}
      {msg && <div className="toast okbox">{msg}</div>}

      <div className="admin-stats">
        <div className="admin-card">
          <div className="admin-card-label">当前登录</div>
          <div className="admin-card-val">{user.displayName || user.username}</div>
          <div className="admin-card-sub">角色：{ROLE_LABEL[user.role]} · SSO 会话 Cookie</div>
        </div>
        <div className="admin-card">
          <div className="admin-card-label">有效 API Token</div>
          <div className="admin-card-val">{tokens.filter((t) => t.status === 'active').length}</div>
          <div className="admin-card-sub">共 {tokens.length} 条记录（含已吊销/过期）</div>
        </div>
        <div className="admin-card">
          <div className="admin-card-label">API 鉴权方式</div>
          <div className="admin-card-val" style={{ fontSize: 14 }}>Bearer / X-API-Key</div>
          <div className="admin-card-sub">Header 或 <code>?token=</code>，SSE/截图走会话 Cookie</div>
        </div>
      </div>

      <div className="panel admin-issue">
        <div className="panel-head">
          <div><h4>颁发新 API Token</h4><p className="subtle">用于外部脚本/系统调用面板全部 API；Token 明文仅颁发时显示一次</p></div>
        </div>
        <div className="admin-form">
          <label>用途名称
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="例如：监控脚本 / 客户展示 / CI" />
          </label>
          <label>权限范围
            <select value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="viewer">viewer · 只读</option>
              <option value="operator">operator · 读写（采集/监控词/取证）</option>
              <option value="admin">admin · 管理员（含 Token 管理）</option>
            </select>
          </label>
          <label>有效天数
            <input type="number" min={1} max={3650} value={expires} onChange={(e) => setExpires(e.target.value)} placeholder="留空=永久" />
          </label>
          <button className="btn primary" onClick={create} disabled={busy}>{busy ? '颁发中…' : '颁发 Token'}</button>
        </div>
        {issued && (
          <div className="token-reveal">
            <div className="token-reveal-head">
              <b>新 Token 已颁发：{issued.item.name}</b>
              <button className="btn ghost sm" onClick={copyToken}>{copied ? '已复制 ✓' : '复制 Token'}</button>
            </div>
            <code className="token-plain">{issued.token}</code>
            <div className="token-hint">
              只显示这一次，请妥善保存。调用示例：<code>curl -H "Authorization: Bearer {issued.token.slice(0, 10)}…" http://192.168.137.203:8787/api/health</code>
            </div>
          </div>
        )}
      </div>

      <div className="panel no-pad">
        <div className="admin-table-head">
          <div><h4>API Token 列表</h4><p className="subtle">吊销立即生效；最后使用时间实时记录</p></div>
        </div>
        <table className="modern-table">
          <thead><tr><th>名称</th><th>前缀</th><th>权限</th><th>状态</th><th>创建人</th><th>创建时间</th><th>最后使用</th><th>过期时间</th><th>操作</th></tr></thead>
          <tbody>
            {tokens.length === 0 ? (
              <tr><td colSpan={9}><div className="empty">暂无 API Token，点击上方「颁发 Token」创建</div></td></tr>
            ) : tokens.map((t) => (
              <tr key={t.id}>
                <td><b>{t.name}</b></td>
                <td><code>{t.tokenPrefix}…</code></td>
                <td><span className={`role-badge role-${t.role}`}>{ROLE_LABEL[t.role] || t.role}</span></td>
                <td><span className={`status status-${t.status === 'active' ? 'ok' : 'off'}`}>{STATUS_LABEL[t.status] || t.status}</span></td>
                <td>{t.username}</td>
                <td className="nowrap muted">{fmtFull(t.createdAt)}</td>
                <td className="nowrap muted">{t.lastUsedAt ? fmtFull(t.lastUsedAt) : '—'}</td>
                <td className="nowrap muted">{t.expiresAt ? fmtFull(t.expiresAt) : '永久'}</td>
                <td>{t.status === 'active' ? <button className="btn danger sm" onClick={() => revoke(t)}>吊销</button> : <span className="muted">—</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
