import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { HotItemInput, Watchlist } from '@opinion/shared';
import { sha1 } from './normalizer.js';

const execFileAsync = promisify(execFile);

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const PROXY = process.env.CUSTOM_PROXY || 'http://127.0.0.1:7899';

export interface CustomSourceDef {
  name: string;
  title: string;
  path: string;
}

export const CUSTOM_SOURCES: CustomSourceDef[] = [
  { name: 'google_news', title: 'Google 新闻搜索', path: '/google_news' },
  { name: 'bing_news', title: 'Bing 新闻搜索', path: '/bing_news' },
  { name: 'bing_web', title: 'Bing 网页搜索', path: '/bing_web' },
  { name: 'bilibili_search', title: '哔哩哔哩搜索', path: '/bilibili_search' },
  { name: 'csdn_search', title: 'CSDN 搜索', path: '/csdn_search' },
  { name: 'github_search', title: 'GitHub 搜索', path: '/github_search' },
  { name: 'ransomware_live', title: 'Ransomware.live', path: '/ransomware_live' },
  { name: 'ransomnews', title: 'Ransomnews', path: '/ransomnews' },
  { name: 'freebuf', title: 'FreeBuf', path: '/freebuf' },
  { name: 'sihou', title: '嘶吼', path: '/sihou' },
  { name: 'anquanke', title: '安全客', path: '/anquanke' },
  { name: 'landiannews', title: '蓝点网', path: '/landiannews' },
  { name: 'ithome_rss', title: 'IT之家 RSS', path: '/ithome_rss' },
  { name: 'sov2ex', title: 'V2EX 搜索', path: '/sov2ex' },
  { name: 'netease_search', title: '网易新闻搜索', path: '/netease_search' },
  { name: 'hackernews_search', title: 'Hacker News 搜索', path: '/hackernews_search' }
];

const CUSTOM_NAMES = new Set(CUSTOM_SOURCES.map((s) => s.name));
export function isCustomSource(name: string): boolean {
  return CUSTOM_NAMES.has(name);
}

export interface CustomFetchContext {
  queries: string[];
  limit: number;
}

interface HttpResult { status: number; body: string; }

async function curlGet(url: string, opts: { timeout?: number; headers?: Record<string, string> } = {}): Promise<HttpResult> {
  const timeout = opts.timeout ?? 20;
  const args = ['-sS', '-L', '--compressed', '--max-time', String(timeout), '-A', UA, '-w', '\n__STATUS__:%{http_code}'];
  args.push('--proxy', PROXY);
  for (const [k, v] of Object.entries(opts.headers || {})) args.push('-H', `${k}: ${v}`);
  args.push(url);
  const { stdout } = await execFileAsync('curl', args, { maxBuffer: 15 * 1024 * 1024, timeout: (timeout + 5) * 1000 });
  const text = String(stdout);
  const idx = text.lastIndexOf('\n__STATUS__:');
  if (idx < 0) return { status: 0, body: text };
  return { status: Number(text.slice(idx + 12).trim()) || 0, body: text.slice(0, idx) };
}

async function httpGet(url: string, opts: { proxy?: boolean; timeout?: number; headers?: Record<string, string> } = {}): Promise<HttpResult> {
  const timeout = opts.timeout ?? 20;
  if (opts.proxy) return curlGet(url, opts);
  const res = await fetch(url, {
    headers: { 'user-agent': UA, ...(opts.headers || {}) },
    redirect: 'follow',
    signal: AbortSignal.timeout(timeout * 1000)
  });
  return { status: res.status, body: await res.text() };
}

function decodeHtml(s: string): string {
  return String(s ?? '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0?39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d) => String.fromCodePoint(Number(d)));
}

function stripHtml(s: string): string {
  return decodeHtml(String(s ?? ''))
    .replace(/<!\[CDATA\[|\]\]>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isoTime(v: unknown): string {
  const s = String(v ?? '').trim();
  if (!s) return '';
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d.toISOString();
  return s.slice(0, 40);
}

function toItem(
  source: string, title: string, desc: string, url: string,
  updateTime = '', hot = '', rank = 0, externalId = ''
): HotItemInput {
  const cleanTitle = stripHtml(title).slice(0, 400);
  const cleanUrl = String(url ?? '').trim();
  const cleanDesc = stripHtml(desc).slice(0, 1000);
  return {
    source,
    externalId: String(externalId || cleanUrl).slice(0, 300),
    itemKey: sha1(`${source}|${cleanUrl || cleanTitle}`),
    title: cleanTitle,
    desc: cleanDesc,
    hot: String(hot ?? ''),
    url: cleanUrl,
    mobileUrl: cleanUrl,
    rank,
    updateTime: isoTime(updateTime)
  };
}

function pickTag(block: string, tag: string): string {
  const m = block.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return m ? stripHtml(m[1]) : '';
}

function parseRss(xml: string): Array<{ title: string; link: string; desc: string; pubDate: string; source: string }> {
  const out: Array<{ title: string; link: string; desc: string; pubDate: string; source: string }> = [];
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || [];
  for (const b of blocks) {
    const linkM = b.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
    const guidM = b.match(/<guid[^>]*>([\s\S]*?)<\/guid>/i);
    const rawLink = (linkM ? linkM[1] : '') || (guidM ? guidM[1] : '');
    const link = decodeHtml(rawLink.replace(/<!\[CDATA\[|\]\]>/g, '').trim());
    out.push({
      title: pickTag(b, 'title'),
      link,
      desc: pickTag(b, 'description'),
      pubDate: pickTag(b, 'pubDate'),
      source: pickTag(b, 'source')
    });
  }
  return out;
}

function isZh(q: string): boolean {
  return /[\u4e00-\u9fff]/.test(q);
}

/** 从启用监控词生成通用搜索查询：主体词 + 主体词×首上下文词（按中英文各自匹配） */
export function buildWatchlistQueries(watchlists: Watchlist[], maxQueries = 4): string[] {
  const inc = [...new Set(
    watchlists.flatMap((w) => w.includeAny || []).map((s) => String(s).trim()).filter((s) => s && !/[*?]/.test(s))
  )].slice(0, 3);
  const ctx = [...new Set(
    watchlists.flatMap((w) => w.contextAny || []).map((s) => String(s).trim()).filter(Boolean)
  )];
  const zhCtx = ctx.find((t) => /[\u4e00-\u9fff]/.test(t));
  const enCtx = ctx.find((t) => /^[a-z0-9 ]+$/i.test(t));
  const out: string[] = [];
  for (const t of inc) out.push(t);
  for (const t of inc) {
    const c = isZh(t) ? zhCtx : enCtx;
    if (c) out.push(`${t} ${c}`);
  }
  return [...new Set(out)].slice(0, Math.max(1, maxQueries));
}

function dedupeItems(items: HotItemInput[]): HotItemInput[] {
  const seen = new Set<string>();
  const out: HotItemInput[] = [];
  for (const it of items) {
    if (!it.title || !it.url) continue;
    const key = it.itemKey;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(it);
  }
  return out;
}

async function fetchGoogleNews(queries: string[], limit: number): Promise<HotItemInput[]> {
  const out: HotItemInput[] = [];
  let errors = 0;
  for (const q of queries) {
    try {
      const zh = isZh(q);
      const params = zh
        ? `q=${encodeURIComponent(q)}&hl=zh-CN&gl=CN&ceid=CN:zh-Hans`
        : `q=${encodeURIComponent(q)}&hl=en-US&gl=US&ceid=US:en`;
      const r = await httpGet(`https://news.google.com/rss/search?${params}`, { proxy: true, timeout: 20 });
      if (r.status !== 200) { errors++; continue; }
      const entries = parseRss(r.body).slice(0, 15);
      entries.forEach((e, i) => {
        if (!e.title || !e.link) return;
        const desc = [e.source, e.desc].filter(Boolean).join(' · ');
        out.push(toItem('google_news', e.title, desc, e.link, e.pubDate, '', i + 1));
      });
      await new Promise((res) => setTimeout(res, 250));
    } catch { errors++; }
  }
  if (out.length === 0 && errors > 0) throw new Error(`google_news: all ${queries.length} queries failed`);
  return dedupeItems(out).slice(0, limit);
}

async function fetchBingNews(queries: string[], limit: number): Promise<HotItemInput[]> {
  const out: HotItemInput[] = [];
  let errors = 0;
  for (const q of queries) {
    try {
      const url = `https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&setlang=zh-cn`;
      const r = await httpGet(url, { proxy: true, timeout: 20 });
      if (r.status !== 200) { errors++; continue; }
      const entries = parseRss(r.body).slice(0, 15);
      entries.forEach((e, i) => {
        if (!e.title || !e.link) return;
        out.push(toItem('bing_news', e.title, [e.source, e.desc].filter(Boolean).join(' · '), e.link, e.pubDate, '', i + 1));
      });
      await new Promise((res) => setTimeout(res, 250));
    } catch { errors++; }
  }
  if (out.length === 0 && errors > 0) throw new Error(`bing_news: all ${queries.length} queries failed`);
  return dedupeItems(out).slice(0, limit);
}

async function fetchBingWeb(queries: string[], limit: number): Promise<HotItemInput[]> {
  const out: HotItemInput[] = [];
  let errors = 0;
  for (const q of queries) {
    try {
      const url = `https://www.bing.com/search?q=${encodeURIComponent(q)}&format=rss&setlang=zh-cn`;
      const r = await httpGet(url, { proxy: true, timeout: 20 });
      if (r.status !== 200) { errors++; continue; }
      const entries = parseRss(r.body).slice(0, 12);
      entries.forEach((e, i) => {
        if (!e.title || !e.link) return;
        out.push(toItem('bing_web', e.title, e.desc, e.link, e.pubDate, '', i + 1));
      });
      await new Promise((res) => setTimeout(res, 250));
    } catch { errors++; }
  }
  if (out.length === 0 && errors > 0) throw new Error(`bing_web: all ${queries.length} queries failed`);
  return dedupeItems(out).slice(0, limit);
}

async function fetchBilibiliSearch(queries: string[], limit: number): Promise<HotItemInput[]> {
  const out: HotItemInput[] = [];
  let errors = 0;
  for (const q of queries) {
    try {
      const url = `https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=${encodeURIComponent(q)}&page=1`;
      const r = await httpGet(url, { proxy: false, timeout: 20, headers: { Referer: 'https://search.bilibili.com/' } });
      if (r.status !== 200) { errors++; continue; }
      const j = JSON.parse(r.body);
      if (j?.code !== 0) { errors++; continue; }
      const result = Array.isArray(j?.data?.result) ? j.data.result : [];
      result.slice(0, 15).forEach((v: Record<string, unknown>, i: number) => {
        const title = stripHtml(String(v.title ?? ''));
        const bvid = String(v.bvid ?? '');
        const link = bvid ? `https://www.bilibili.com/video/${bvid}` : String(v.arcurl ?? '');
        if (!title || !link) return;
        const desc = [String(v.author ?? ''), stripHtml(String(v.description ?? ''))].filter(Boolean).join(' · ');
        const pub = v.pubdate ? new Date(Number(v.pubdate) * 1000).toISOString() : '';
        out.push(toItem('bilibili_search', title, desc, link, pub, String(v.play ?? ''), i + 1, bvid));
      });
      await new Promise((res) => setTimeout(res, 300));
    } catch { errors++; }
  }
  if (out.length === 0 && errors > 0) throw new Error(`bilibili_search: all ${queries.length} queries failed`);
  return dedupeItems(out).slice(0, limit);
}

async function fetchCsdnSearch(queries: string[], limit: number): Promise<HotItemInput[]> {
  const out: HotItemInput[] = [];
  let errors = 0;
  for (const q of queries) {
    try {
      const url = `https://so.csdn.net/api/v3/search?q=${encodeURIComponent(q)}&t=all&p=1`;
      const r = await httpGet(url, { proxy: false, timeout: 20, headers: { Accept: 'application/json' } });
      if (r.status !== 200) { errors++; continue; }
      const j = JSON.parse(r.body);
      const items: Record<string, unknown>[] = Array.isArray(j.result_vos) ? j.result_vos : (Array.isArray(j.result) ? j.result : []);
      items.slice(0, 15).forEach((x, i) => {
        const title = stripHtml(String(x.title ?? ''));
        const link = String(x.url ?? '');
        if (!title || !link) return;
        const desc = [String(x.author ?? x.nickname ?? ''), stripHtml(String(x.description ?? x.digest ?? ''))].filter(Boolean).join(' · ');
        out.push(toItem('csdn_search', title, desc, link, String(x.create_time_str ?? x.create_time ?? ''), String(x.view ?? x.view_num ?? ''), i + 1));
      });
      await new Promise((res) => setTimeout(res, 250));
    } catch { errors++; }
  }
  if (out.length === 0 && errors > 0) throw new Error(`csdn_search: all ${queries.length} queries failed`);
  return dedupeItems(out).slice(0, limit);
}

async function fetchGithubSearch(queries: string[], limit: number): Promise<HotItemInput[]> {
  const out: HotItemInput[] = [];
  let errors = 0;
  let firstErr = '';
  for (const q of queries.slice(0, 3)) {
    try {
      const url = `https://api.github.com/search/issues?q=${encodeURIComponent(q)}&per_page=10&sort=updated`;
      const r = await httpGet(url, {
        proxy: true, timeout: 20,
        headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }
      });
      if (r.status !== 200) { errors++; firstErr = `HTTP ${r.status}`; await new Promise((res) => setTimeout(res, 800)); continue; }
      const j = JSON.parse(r.body);
      const items: Record<string, unknown>[] = Array.isArray(j.items) ? j.items : [];
      items.slice(0, 10).forEach((x, i) => {
        const title = String(x.title ?? '');
        const link = String(x.html_url ?? '');
        if (!title || !link) return;
        const repo = String((x.repository_url as string) || '');
        out.push(toItem('github_search', title, [repo.split('/').slice(-2).join('/'), String(x.body ?? '')].filter(Boolean).join(' · '), link, String(x.updated_at ?? ''), '', i + 1));
      });
      await new Promise((res) => setTimeout(res, 900));
    } catch (e) { errors++; firstErr = e instanceof Error ? e.message : String(e); }
  }
  if (out.length === 0 && errors > 0) throw new Error(`github_search: ${firstErr || 'request failed'}`);
  return dedupeItems(out).slice(0, limit);
}

async function fetchRansomwareLive(queries: string[], limit: number): Promise<HotItemInput[]> {
  const out: HotItemInput[] = [];
  let errors = 0;
  let firstErr = '';
  // Ransomware.live 搜索接口限速 1 次/分钟：每轮只请求一个最有代表性的英文主体词
  const pick = queries.find((q) => /^[A-Za-z0-9._-]+$/.test(q)) || queries[0];
  const terms = pick ? [pick] : [];
  for (const q of terms) {
    try {
      const url = `https://api.ransomware.live/v2/searchvictims/${encodeURIComponent(q)}`;
      const r = await httpGet(url, { proxy: true, timeout: 20 });
      if (r.status !== 200) { errors++; firstErr = `HTTP ${r.status}${r.status === 429 ? ' (rate limited 1/min)' : ''}`; continue; }
      const list = JSON.parse(r.body);
      const arr: Record<string, unknown>[] = Array.isArray(list) ? list : (Array.isArray(list?.victims) ? list.victims : []);
      arr.forEach((v, i) => {
        const group = String(v.group ?? '');
        const victim = String(v.victim ?? v.domain ?? '');
        if (!victim) return;
        const title = `[${group || 'ransom'}] ${victim}`;
        const link = String(v.url || v.claim_url || v.domain || '');
        const desc = [
          String(v.description ?? ''),
          v.country ? `country=${v.country}` : '',
          v.attackdate ? `attack=${v.attackdate}` : '',
          v.discovered ? `discovered=${v.discovered}` : '',
          v.data_size && v.data_size !== 'None' ? `size=${v.data_size}` : ''
        ].filter(Boolean).join(' ');
        out.push(toItem('ransomware_live', title, desc, link, String(v.discovered || v.attackdate || ''), '', i + 1, `${group}|${victim}|${v.attackdate || ''}`));
      });
    } catch (e) { errors++; firstErr = e instanceof Error ? e.message : String(e); }
  }
  if (out.length === 0 && errors > 0) throw new Error(`ransomware_live: ${firstErr || 'request failed'}`);
  return dedupeItems(out).slice(0, limit);
}

async function fetchRansomnews(queries: string[], limit: number): Promise<HotItemInput[]> {
  const out: HotItemInput[] = [];
  let errors = 0;
  let firstErr = '';
  for (const q of queries.slice(0, 3)) {
    try {
      const url = `https://ransomnews.com/wp-json/wp/v2/posts?search=${encodeURIComponent(q)}&per_page=10&_fields=id,date,link,title,excerpt`;
      const r = await httpGet(url, { proxy: true, timeout: 20 });
      if (r.status !== 200) { errors++; firstErr = `HTTP ${r.status}`; continue; }
      const posts = JSON.parse(r.body);
      if (!Array.isArray(posts)) continue;
      posts.forEach((p: Record<string, unknown>, i: number) => {
        const titleRaw = (p.title as { rendered?: string } | undefined)?.rendered ?? '';
        const excerptRaw = (p.excerpt as { rendered?: string } | undefined)?.rendered ?? '';
        const title = stripHtml(String(titleRaw));
        const link = String(p.link ?? '');
        if (!title || !link) return;
        out.push(toItem('ransomnews', title, stripHtml(String(excerptRaw)), link, String(p.date ?? ''), '', i + 1));
      });
      await new Promise((res) => setTimeout(res, 300));
    } catch (e) { errors++; firstErr = e instanceof Error ? e.message : String(e); }
  }
  if (out.length === 0 && errors > 0) throw new Error(`ransomnews: ${firstErr || 'request failed'}`);
  return dedupeItems(out).slice(0, limit);
}

const RSS_FEEDS: Record<string, { url: string }> = {
  freebuf: { url: 'https://www.freebuf.com/feed' },
  sihou: { url: 'https://www.4hou.com/feed' },
  anquanke: { url: 'https://api.anquanke.com/data/v1/rss' },
  landiannews: { url: 'https://www.landiannews.com/feed' },
  ithome_rss: { url: 'https://www.ithome.com/rss/' }
};

async function fetchRssFeed(name: string, limit: number): Promise<HotItemInput[]> {
  const feed = RSS_FEEDS[name];
  if (!feed) throw new Error(`unknown rss feed: ${name}`);
  const r = await httpGet(feed.url, { proxy: false, timeout: 20, headers: { Accept: 'application/rss+xml,application/xml,text/xml,*/*' } });
  if (r.status !== 200) throw new Error(`${name}: HTTP ${r.status}`);
  const entries = parseRss(r.body).slice(0, limit);
  const items = entries
    .map((e, i) => (e.title && e.link ? toItem(name, e.title, e.desc, e.link, e.pubDate, '', i + 1) : null))
    .filter((x): x is HotItemInput => x !== null);
  if (items.length === 0) throw new Error(`${name}: empty feed`);
  return dedupeItems(items);
}

async function fetchSov2ex(queries: string[], limit: number): Promise<HotItemInput[]> {
  const out: HotItemInput[] = [];
  let errors = 0;
  let firstErr = '';
  for (const q of queries.slice(0, 3)) {
    try {
      const url = `https://www.sov2ex.com/api/search?q=${encodeURIComponent(q)}&size=10`;
      const r = await httpGet(url, { proxy: false, timeout: 20, headers: { Accept: 'application/json' } });
      if (r.status !== 200) { errors++; firstErr = `HTTP ${r.status}`; continue; }
      const j = JSON.parse(r.body);
      const hits: Record<string, unknown>[] = Array.isArray(j.hits) ? j.hits : [];
      hits.slice(0, 10).forEach((h, i) => {
        const src = (h._source || {}) as Record<string, unknown>;
        const hl = (h.highlight || {}) as Record<string, unknown>;
        const title = String(src.title ?? '');
        const id = String(src.id ?? h._id ?? '');
        const link = id ? `https://www.v2ex.com/t/${id}` : '';
        if (!title || !link) return;
        const hlContent = Array.isArray(hl.content) ? String(hl.content[0] ?? '') : '';
        const desc = [String(src.member ?? ''), hlContent || String(src.content ?? '')].filter(Boolean).join(' · ');
        out.push(toItem('sov2ex', title, desc, link, String(src.created ?? ''), String(src.replies ?? ''), i + 1));
      });
      await new Promise((res) => setTimeout(res, 300));
    } catch (e) { errors++; firstErr = e instanceof Error ? e.message : String(e); }
  }
  if (out.length === 0 && errors > 0) throw new Error(`sov2ex: ${firstErr || 'request failed'}`);
  return dedupeItems(out).slice(0, limit);
}

async function fetchNeteaseSearch(queries: string[], limit: number): Promise<HotItemInput[]> {
  const out: HotItemInput[] = [];
  let errors = 0;
  let firstErr = '';
  for (const q of queries.slice(0, 3)) {
    try {
      const url = `https://www.163.com/search?keyword=${encodeURIComponent(q)}`;
      const r = await httpGet(url, { proxy: false, timeout: 20, headers: { 'Accept-Language': 'zh-CN,zh;q=0.9' } });
      if (r.status !== 200) { errors++; firstErr = `HTTP ${r.status}`; continue; }
      const re = /<a[^>]+href="((?:https?:)?\/\/[^"]*163\.com\/(?:news|dy|money|tech|sports|ent|local|war)\/article\/[^"]+\.html[^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      const seen = new Set<string>();
      let m: RegExpExecArray | null;
      let count = 0;
      while ((m = re.exec(r.body)) && count < 15) {
        let link = decodeHtml(m[1]);
        if (link.startsWith('//')) link = 'https:' + link;
        const title = stripHtml(m[2]);
        if (!title || title.length < 8 || seen.has(link)) continue;
        seen.add(link);
        out.push(toItem('netease_search', title, title, link, '', '', count + 1));
        count++;
      }
      await new Promise((res) => setTimeout(res, 300));
    } catch (e) { errors++; firstErr = e instanceof Error ? e.message : String(e); }
  }
  if (out.length === 0 && errors > 0) throw new Error(`netease_search: ${firstErr || 'request failed'}`);
  return dedupeItems(out).slice(0, limit);
}

async function fetchHackerNewsSearch(queries: string[], limit: number): Promise<HotItemInput[]> {
  const out: HotItemInput[] = [];
  let errors = 0;
  let firstErr = '';
  for (const q of queries.slice(0, 3)) {
    try {
      const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(q)}&tags=story&hitsPerPage=10`;
      const r = await httpGet(url, { proxy: true, timeout: 20, headers: { Accept: 'application/json' } });
      if (r.status !== 200) { errors++; firstErr = `HTTP ${r.status}`; continue; }
      const j = JSON.parse(r.body);
      const hits: Record<string, unknown>[] = Array.isArray(j.hits) ? j.hits : [];
      hits.slice(0, 10).forEach((h, i) => {
        const title = String(h.title ?? '');
        const itemLink = `https://news.ycombinator.com/item?id=${String(h.objectID ?? '')}`;
        const link = String(h.url ?? '') || itemLink;
        if (!title) return;
        const desc = [String(h.author ?? ''), `points=${h.points ?? 0}`, `comments=${h.num_comments ?? 0}`, itemLink].filter(Boolean).join(' · ');
        out.push(toItem('hackernews_search', title, desc, link, String(h.created_at ?? ''), String(h.points ?? ''), i + 1));
      });
      await new Promise((res) => setTimeout(res, 300));
    } catch (e) { errors++; firstErr = e instanceof Error ? e.message : String(e); }
  }
  if (out.length === 0 && errors > 0) throw new Error(`hackernews_search: ${firstErr || 'request failed'}`);
  return dedupeItems(out).slice(0, limit);
}

export async function fetchCustomSource(name: string, ctx: CustomFetchContext): Promise<{ items: HotItemInput[]; updateTime: string }> {
  const queries = ctx.queries.length ? ctx.queries : [];
  let items: HotItemInput[];
  if (RSS_FEEDS[name]) {
    items = await fetchRssFeed(name, ctx.limit);
  } else {
    switch (name) {
      case 'google_news': items = await fetchGoogleNews(queries, ctx.limit); break;
      case 'bing_news': items = await fetchBingNews(queries, ctx.limit); break;
      case 'bing_web': items = await fetchBingWeb(queries, ctx.limit); break;
      case 'bilibili_search': items = await fetchBilibiliSearch(queries, ctx.limit); break;
      case 'csdn_search': items = await fetchCsdnSearch(queries, ctx.limit); break;
      case 'github_search': items = await fetchGithubSearch(queries, ctx.limit); break;
      case 'ransomware_live': items = await fetchRansomwareLive(queries, ctx.limit); break;
      case 'ransomnews': items = await fetchRansomnews(queries, ctx.limit); break;
      case 'sov2ex': items = await fetchSov2ex(queries, ctx.limit); break;
      case 'netease_search': items = await fetchNeteaseSearch(queries, ctx.limit); break;
      case 'hackernews_search': items = await fetchHackerNewsSearch(queries, ctx.limit); break;
      default: throw new Error(`unknown custom source: ${name}`);
    }
  }
  return { items, updateTime: new Date().toISOString() };
}
