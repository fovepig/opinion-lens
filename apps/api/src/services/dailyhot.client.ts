import type { SourceInfo } from '@opinion/shared';

export interface FetchSourceOptions {
  limit?: number;
  noCache?: boolean;
}

export interface DailyHotSourcePayload {
  code?: number;
  name?: string;
  title?: string;
  type?: string;
  total?: number;
  fromCache?: boolean;
  updateTime?: string;
  message?: string;
  data?: unknown[];
  [key: string]: unknown;
}

export class DailyHotClient {
  constructor(private readonly baseUrl: string, private readonly timeoutMs = 15000) {}

  private async getJson<T>(url: string): Promise<{ status: number; data: T }> {
    const res = await fetch(url, {
      headers: {
        accept: 'application/json',
        'user-agent': 'opinion-platform/0.1 (node)'
      },
      signal: AbortSignal.timeout(this.timeoutMs)
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`upstream HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    try {
      return { status: res.status, data: JSON.parse(text) as T };
    } catch {
      throw new Error(`upstream returned non-JSON: ${text.slice(0, 120)}`);
    }
  }

  async listSources(): Promise<SourceInfo[]> {
    const { data } = await this.getJson<{ routes?: Array<Record<string, unknown>> }>(
      `${this.baseUrl}/hot-lists/all`
    );
    const routes = Array.isArray(data?.routes) ? data.routes : [];
    return routes.map((r) => ({
      name: String(r.name ?? ''),
      title: String(r.title ?? r.name ?? ''),
      path: String(r.path ?? '/' + String(r.name ?? ''))
    })).filter((x) => x.name);
  }

  async fetchSource(source: string, opts: FetchSourceOptions = {}): Promise<DailyHotSourcePayload> {
    const params = new URLSearchParams();
    if (opts.limit) params.set('limit', String(opts.limit));
    if (opts.noCache) params.set('noCache', 'true');
    const qs = params.toString();
    const url = `${this.baseUrl}/hot-lists/${encodeURIComponent(source)}${qs ? '?' + qs : ''}`;
    const { data } = await this.getJson<DailyHotSourcePayload>(url);
    return data;
  }

  async health(): Promise<{ ok: boolean; status?: number; latencyMs: number; raw?: unknown; error?: string }> {
    const started = Date.now();
    try {
      const { status, data } = await this.getJson<Record<string, unknown>>(`${this.baseUrl}/health`);
      return { ok: true, status, latencyMs: Date.now() - started, raw: data };
    } catch (e) {
      return { ok: false, latencyMs: Date.now() - started, error: e instanceof Error ? e.message : String(e) };
    }
  }
}
