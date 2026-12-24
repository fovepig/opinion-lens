import { createHash } from 'node:crypto';
import type { HotItemInput } from '@opinion/shared';

export function sha1(input: string): string {
  return createHash('sha1').update(input, 'utf8').digest('hex');
}

export function stripHtml(s: string): string {
  return s
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

export function normalizeItem(source: string, raw: unknown, rank: number): HotItemInput | null {
  if (!raw || typeof raw !== 'object') return null;
  const x = raw as Record<string, unknown>;
  const title = truncate(stripHtml(String(x.title ?? '')), 400);
  if (!title) return null;
  const desc = truncate(stripHtml(String(x.desc ?? x.description ?? x.summary ?? '')), 1000);
  const url = String(x.url ?? x.mobileUrl ?? x.mobile_url ?? '').trim();
  const mobileUrl = String(x.mobileUrl ?? x.mobile_url ?? url).trim();
  const externalId = String(x.id ?? x.id_str ?? '').trim();
  const hot = x.hot !== undefined && x.hot !== null ? String(x.hot) : '';
  const updateTime = String(x.updateTime ?? x.update_time ?? '');
  const itemKey = externalId || sha1(`${url}|${title}`);
  return { source, externalId, itemKey, title, desc, hot, url, mobileUrl, rank, updateTime };
}

export function normalizePayload(source: string, payload: unknown): HotItemInput[] {
  if (!payload || typeof payload !== 'object') return [];
  const data = (payload as Record<string, unknown>).data;
  if (!Array.isArray(data)) return [];
  const out: HotItemInput[] = [];
  data.forEach((raw, i) => {
    const item = normalizeItem(source, raw, i + 1);
    if (item) out.push(item);
  });
  return out;
}
