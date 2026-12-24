export type Tier = 'core' | 'actor' | 'related' | 'noise';

export interface SourceRow {
  name: string;
  title: string;
  path: string;
  enabled: number | boolean;
  last_status?: string | null;
  last_fetched_at?: string | null;
  last_error?: string | null;
}

export interface RunRow {
  id: number;
  trigger: string;
  status?: 'running' | 'success' | 'failed';
  started_at: string;
  finished_at?: string | null;
  ok_count: number;
  error_count: number;
  source_count: number;
  item_count: number;
  new_item_count: number;
  hit_count: number;
  new_hit_count: number;
  error_text?: string | null;
}

export interface HitItem {
  id: number;
  item_id: number;
  watchlist_id: number;
  watchlist_name: string;
  tier: Tier;
  score: number;
  matched_terms: string[];
  first_seen: string;
  last_seen: string;
  entity?: string | null;
  source: string;
  title: string;
  desc: string;
  url: string;
  mobile_url: string;
  hot: string;
  rank: number;
  update_time?: string | null;
}

export interface ItemView {
  id: number;
  source: string;
  item_key: string;
  external_id?: string;
  title: string;
  desc: string;
  hot: string;
  url: string;
  mobile_url: string;
  rank: number;
  update_time?: string | null;
  first_seen: string;
  last_seen: string;
  hit_id?: number | null;
  tier?: Tier | null;
  watchlist_id?: number | null;
  watchlist_name?: string | null;
  entity?: string | null;
  ack?: number | null;
}

export interface AlertItem extends HitItem {
  ack: number;
}

export interface EvidenceItem {
  hit_id: number;
  item_id: number;
  watchlist_id: number;
  watchlist_name: string;
  tier: Tier;
  score: number;
  matched_terms: string[];
  first_seen: string;
  last_seen: string;
  entity?: string | null;
  source: string;
  title: string;
  desc: string;
  url: string;
  update_time?: string | null;
  mirror_id?: number | null;
  final_url?: string | null;
  html_path?: string | null;
  text_path?: string | null;
  screenshot_path?: string | null;
  sha256?: string | null;
  http_status?: number | null;
  evidence_at?: string | null;
  server_ip?: string | null;
  ip_country?: string | null;
  ip_country_code?: string | null;
  ip_city?: string | null;
  ip_isp?: string | null;
  ip_in_china?: boolean | null;
  published_at?: string | null;
  exposure_seconds?: number | null;
  evidence_error?: string | null;
}

export interface EvidenceStatus {
  running: boolean;
  total: number;
  done: number;
  failed: number;
  current: string;
  startedAt: string | null;
  finishedAt: string | null;
  lastError: string | null;
  pending: number;
}

export interface EntityGroup {
  name: string;
  terms: string[];
}

export interface Watchlist {
  id: number;
  name: string;
  includeAny: string[];
  contextAny: string[];
  excludeAny: string[];
  strongMarkers: string[];
  actorMarkers: string[];
  enabled: boolean;
  showInAlerts: boolean;
  entities: EntityGroup[];
  createdAt: string;
}

export interface WechatManualStatus {
  state: string;
  message?: string;
  term?: string;
  index?: number;
  total_terms?: number;
  count?: number;
  ready?: boolean;
}

export interface Overview {
  sourcesTotal: number;
  sourcesEnabled: number;
  sourcesError: number;
  itemsTotal: number;
  itemsToday: number;
  hitsTotal: number;
  hitsToday: number;
  hitsByTier: Record<string, number>;
  collectedAt?: string | null;
  lastRun: RunRow | null;
}

export interface AuthUser {
  id: number;
  username: string;
  displayName: string;
  role: 'admin' | 'operator' | 'viewer';
}

export interface ApiTokenItem {
  id: number;
  name: string;
  tokenPrefix: string;
  role: 'admin' | 'operator' | 'viewer';
  username: string;
  createdAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
  revokedAt: string | null;
  status: 'active' | 'revoked' | 'expired';
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: 'no-store', ...init });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    if (res.status === 401 && !url.startsWith('/api/auth/')) {
      window.dispatchEvent(new CustomEvent('auth:unauthorized'));
    }
    const msg = data?.error?.message || `HTTP ${res.status}`;
    throw new Error(msg);
  }
  return data as T;
}

export const api = {
  authMe: () => request<{ authenticated: boolean; user?: AuthUser; via?: string }>('/api/auth/me'),
  login: (body: { username?: string; password?: string; token?: string }) =>
    request<{ ok: boolean; user: AuthUser; via: string; expiresAt: string }>('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  adminTokens: () => request<{ items: ApiTokenItem[]; me?: AuthUser }>('/api/admin/tokens'),
  createToken: (body: { name: string; role: string; expiresInDays?: number }) =>
    request<{ token: string; item: ApiTokenItem }>('/api/admin/tokens', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    }),
  revokeToken: (id: number) => request<{ ok: boolean }>(`/api/admin/tokens/${id}`, { method: 'DELETE' }),
  health: () => request<any>('/api/health'),
  overview: () => request<Overview>('/api/stats/overview'),
  statsSources: () => request<{ items: any[] }>('/api/stats/sources'),
  sources: () => request<{ items: SourceRow[] }>('/api/sources'),
  runs: (limit = 20) => request<{ items: RunRow[] }>(`/api/runs?limit=${limit}`),
  runDetail: (id: number) => request<{ run: RunRow; sources: any[] }>(`/api/runs/${id}`),
  hits: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') qs.set(k, String(v));
    return request<{ total: number; items: HitItem[] }>(`/api/hits?${qs.toString()}`);
  },
  items: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') qs.set(k, String(v));
    return request<{ total: number; items: any[] }>(`/api/items?${qs.toString()}`);
  },
  collectNow: () => request<any>('/api/collect/run', { method: 'POST' }),
  watchlists: () => request<{ items: Watchlist[] }>('/api/watchlists'),
  updateWatchlist: (id: number, body: Partial<Watchlist>) =>
    request<Watchlist>(`/api/watchlists/${id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    }),
  createWatchlist: (body: Omit<Watchlist, 'id' | 'createdAt'>) =>
    request<Watchlist>('/api/watchlists', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    }),
  deleteWatchlist: (id: number) =>
    request<{ ok: boolean }>(`/api/watchlists/${id}`, { method: 'DELETE' }),
  scanWatchlist: (id: number) =>
    request<{ watchlistId: number; name: string; scanned: number; matched: number; newHits: number; updated: number; removed: number }>(
      `/api/watchlists/${id}/scan`, { method: 'POST' }
    ),
  alerts: (unreadOnly = false, limit = 100, filters?: { watchlist?: number; entity?: string }) => {
    const qs = new URLSearchParams({ unread: unreadOnly ? '1' : '0', limit: String(limit) });
    if (filters?.watchlist) qs.set('watchlist', String(filters.watchlist));
    if (filters?.entity) qs.set('entity', filters.entity);
    return request<{ total: number; unread: number; items: AlertItem[] }>(`/api/alerts?${qs.toString()}`);
  },
  alertsUnread: () => request<{ unread: number }>('/api/alerts/unread_count'),
  wechatManualStart: () => request<{ ok: boolean; terms?: string[]; message?: string }>('/api/wechat/manual/start', { method: 'POST' }),
  wechatManualStatus: () => request<WechatManualStatus>('/api/wechat/manual/status'),
  wechatManualIngest: () => request<any>('/api/wechat/manual/ingest', { method: 'POST' }),
  markAlertRead: (id: number) => request<{ ok: boolean; unread: number }>(`/api/alerts/${id}/read`, { method: 'POST' }),
  markAllAlertsRead: () => request<{ ok: boolean; changed: number; unread: number }>('/api/alerts/read-all', { method: 'POST' }),
  evidence: (params: Record<string, string | number | undefined> = {}) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') qs.set(k, String(v));
    return request<{ total: number; pending: number; status: EvidenceStatus; items: EvidenceItem[] }>(`/api/evidence?${qs.toString()}`);
  },
  evidenceStatus: () => request<EvidenceStatus>('/api/evidence/status'),
  collectEvidence: (body: { hitId?: number; itemId?: number; all?: boolean; force?: boolean }) =>
    request<any>('/api/evidence/collect', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    })
};
