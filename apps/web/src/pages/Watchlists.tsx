import { useEffect, useState } from 'react';
import { api, type Watchlist } from '../api';

interface Draft {
  name: string;
  includeAny: string;
  contextAny: string;
  excludeAny: string;
  strongMarkers: string;
  actorMarkers: string;
  entities: string;
  enabled: boolean;
  showInAlerts: boolean;
}

const EMPTY: Draft = { name: '', includeAny: '', contextAny: '', excludeAny: '', strongMarkers: '', actorMarkers: '', entities: '', enabled: true, showInAlerts: true };

function toDraft(w: Watchlist): Draft {
  return {
    name: w.name,
    includeAny: w.includeAny.join(', '),
    contextAny: w.contextAny.join(', '),
    excludeAny: w.excludeAny.join(', '),
    strongMarkers: w.strongMarkers.join(', '),
    actorMarkers: (w.actorMarkers || []).join(', '),
    entities: (w.entities || []).map((g) => `${g.name}=${g.terms.join(', ')}`).join('\n'),
    enabled: w.enabled,
    showInAlerts: w.showInAlerts !== false
  };
}
function split(s: string): string[] {
  return s.split(/[,\n，]/).map((x) => x.trim()).filter(Boolean);
}
function parseEntities(s: string): { name: string; terms: string[] }[] {
  return s.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const m = line.match(/^(.+?)[=:：](.*)$/);
    if (!m) return { name: line.trim(), terms: [] };
    return { name: m[1].trim(), terms: split(m[2]) };
  }).filter((g) => g.name);
}

export default function Watchlists() {
  const [items, setItems] = useState<Watchlist[]>([]);
  const [editing, setEditing] = useState<{ id: number | null; draft: Draft } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [scanningId, setScanningId] = useState<number | null>(null);

  async function load() {
    try { setItems((await api.watchlists()).items); setError(null); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  useEffect(() => { load(); }, []);

  async function save() {
    if (!editing) return;
    if (!editing.draft.name.trim()) { setError('请填写监控词名称'); return; }
    setSaving(true);
    const body = {
      name: editing.draft.name.trim(),
      includeAny: split(editing.draft.includeAny),
      contextAny: split(editing.draft.contextAny),
      excludeAny: split(editing.draft.excludeAny),
      strongMarkers: split(editing.draft.strongMarkers),
      actorMarkers: split(editing.draft.actorMarkers),
      entities: parseEntities(editing.draft.entities),
      enabled: editing.draft.enabled,
      showInAlerts: editing.draft.showInAlerts
    };
    try {
      if (editing.id === null) await api.createWatchlist(body);
      else await api.updateWatchlist(editing.id, body);
      setEditing(null); setMsg(editing.id === null ? '已创建' : '已保存');
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setSaving(false); }
  }

  async function remove(id: number) {
    if (!confirm('确认删除该监控词？相关命中也会被删除。')) return;
    try { await api.deleteWatchlist(id); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }

  async function scan(id: number) {
    setScanningId(id); setError(null); setMsg(null);
    try {
      const r = await api.scanWatchlist(id);
      setMsg(`「${r.name}」历史检索完成：扫描 ${r.scanned} 条入库记录，命中 ${r.matched} 条（新增 ${r.newHits}，更新 ${r.updated}，清理 ${r.removed} 条失效命中）`);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setScanningId(null); }
  }

  const d = editing?.draft;

  return (
    <div>
      <div className="page-head">
        <div><h3>监控词</h3><p className="subtle">通用规则：主体词 + 上下文 → related；强标识 → core；仅 actor 标记 + 上下文 → actor</p></div>
        <button className="btn primary" onClick={() => { setEditing({ id: null, draft: { ...EMPTY } }); setMsg(null); }}>+ 新建监控词</button>
      </div>
      {msg && <div className="toast okbox">{msg}</div>}
      {error && <div className="error">{error}</div>}

      {editing && d && (
        <div className="panel edit-panel">
          <div className="panel-head">
            <h4>{editing.id === null ? '新建监控词' : `编辑监控词 #${editing.id}`}</h4>
            <button className="btn ghost sm" onClick={() => setEditing(null)}>取消</button>
          </div>
          <div className="form-grid">
            <label className="full">名称 <input value={d.name} placeholder="例如：某品牌 / 某事件" onChange={(e) => setEditing({ ...editing, draft: { ...d, name: e.target.value } })} /></label>
            <label>主体词 <small>逗号分隔，命中其一</small><input value={d.includeAny} placeholder="品牌名, 英文名, 别名" onChange={(e) => setEditing({ ...editing, draft: { ...d, includeAny: e.target.value } })} /></label>
            <label>上下文词 <small>与主体词共现 → related</small><input value={d.contextAny} placeholder="泄露, 数据泄露, leak, 投诉..." onChange={(e) => setEditing({ ...editing, draft: { ...d, contextAny: e.target.value } })} /></label>
            <label>强标识 <small>命中任一 → core（文件名/哈希/唯一URL）</small><input value={d.strongMarkers} placeholder="专有文件名, infohash, rentry 路径" onChange={(e) => setEditing({ ...editing, draft: { ...d, strongMarkers: e.target.value } })} /></label>
            <label>组织 / Actor 词 <small>只出现这些词 + 上下文 → actor</small><input value={d.actorMarkers} placeholder="威胁组织名, 团伙别名" onChange={(e) => setEditing({ ...editing, draft: { ...d, actorMarkers: e.target.value } })} /></label>
            <label>排除词 <small>一票否决</small><input value={d.excludeAny} placeholder="同名人物, 无关公司" onChange={(e) => setEditing({ ...editing, draft: { ...d, excludeAny: e.target.value } })} /></label>
            <label className="full">主体分组 <small>可选，每行一个：客户显示名=别名1, 别名2（用于同一监控词下分开筛选、分别截图）</small>
              <textarea rows={3} value={d.entities} placeholder={'主公司 = 延锋, yanfeng, 延*****, *锋汽车\n子公司 = 延锋彼欧, 延锋彼欧汽车'} onChange={(e) => setEditing({ ...editing, draft: { ...d, entities: e.target.value } })} />
            </label>
            <label className="checkline"><input type="checkbox" checked={d.enabled} onChange={(e) => setEditing({ ...editing, draft: { ...d, enabled: e.target.checked } })} /> 启用此监控词</label>
            <label className="checkline"><input type="checkbox" checked={d.showInAlerts} onChange={(e) => setEditing({ ...editing, draft: { ...d, showInAlerts: e.target.checked } })} /> 在告警列表中出现（取消后仍可历史检索/命中入库，但不在告警页和未读角标显示）</label>
          </div>
          <div className="form-actions">
            <button className="btn primary" onClick={save} disabled={saving}>{saving ? '保存中…' : '保存'}</button>
            <button className="btn ghost" onClick={() => setEditing(null)}>取消</button>
          </div>
        </div>
      )}

      {items.length === 0 && !editing ? (
        <div className="empty large panel">
          <div className="empty-icon">◈</div>
          <div>还没有监控词</div>
          <p className="subtle">点击右上角「新建监控词」开始配置：主体词 + 上下文词即可命中 related 线索。</p>
        </div>
      ) : (
        <div className="watch-grid">
          {items.map((w) => (
            <div className={`watch-card ${w.enabled ? '' : 'disabled'}`} key={w.id}>
              <div className="watch-head">
                <div className="watch-title">{w.name}</div>
                <div className="watch-badges">
                  <span className={`status status-${w.enabled ? 'ok' : 'off'}`}>{w.enabled ? '启用' : '停用'}</span>
                  <span className={`status ${w.showInAlerts ? 'status-ok' : 'status-off'}`}>{w.showInAlerts ? '告警显示' : '仅检索不告警'}</span>
                </div>
              </div>
              <div className="tag-block">
                <div className="tag-label">主体词</div>
                <div className="tag-row">{w.includeAny.length ? w.includeAny.map((t) => <span className="term" key={t}>{t}</span>) : <span className="muted">—</span>}</div>
              </div>
              {(w.entities || []).length > 0 && (
                <div className="tag-block">
                  <div className="tag-label">主体分组</div>
                  <div className="tag-row">
                    {(w.entities || []).map((g) => (
                      <span className="term actor" key={g.name} title={g.terms.join(', ')}>{g.name}{g.terms.length ? `（${g.terms.join('/')}）` : ''}</span>
                    ))}
                  </div>
                </div>
              )}
              <div className="tag-block">
                <div className="tag-label">上下文</div>
                <div className="tag-row">{w.contextAny.length ? w.contextAny.map((t) => <span className="term dim" key={t}>{t}</span>) : <span className="muted">—</span>}</div>
              </div>
              {w.strongMarkers.length > 0 && (
                <div className="tag-block"><div className="tag-label">强标识</div><div className="tag-row">{w.strongMarkers.map((t) => <span className="term strong" key={t}>{t}</span>)}</div></div>
              )}
              {(w.actorMarkers || []).length > 0 && (
                <div className="tag-block"><div className="tag-label">Actor</div><div className="tag-row">{(w.actorMarkers || []).map((t) => <span className="term actor" key={t}>{t}</span>)}</div></div>
              )}
              <div className="watch-foot">
                <span className="muted">{w.createdAt?.slice(0, 10)}</span>
                <div>
                  <button className="btn ghost sm" disabled={scanningId === w.id} onClick={() => scan(w.id)}>{scanningId === w.id ? '检索中…' : '历史检索'}</button>{' '}
                  <button className="btn ghost sm" onClick={() => { setEditing({ id: w.id, draft: toDraft(w) }); setMsg(null); }}>编辑</button>{' '}
                  <button className="btn danger sm" onClick={() => remove(w.id)}>删除</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
