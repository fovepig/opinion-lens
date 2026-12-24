import * as cheerio from 'cheerio';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

export interface WechatArticle {
  title: string;
  url: string;
  account: string;
  summary: string;
  publishedAt: string;
  crawled?: boolean;
  content?: string;
  contentLength?: number;
  links?: string[];
  crawlError?: string;
}

export interface WechatSearchResult {
  ok: boolean;
  keyword: string;
  provider: string;
  page: number;
  items: WechatArticle[];
  error?: string;
}

export interface WechatProviderOptions {
  apiUrl?: string;
  apiKey?: string;
  cookie?: string;
  crawl?: boolean;
}

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function browserHeaders(cookie?: string, referer = 'https://weixin.sogou.com/'): Record<string, string> {
  const h: Record<string, string> = {
    'user-agent': BROWSER_UA,
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
    'cache-control': 'no-cache',
    pragma: 'no-cache',
    referer,
    'sec-ch-ua': '"Chromium";v="131", "Not_A Brand";v="24"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'sec-fetch-dest': 'document',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-site': 'same-origin',
    'upgrade-insecure-requests': '1'
  };
  if (cookie) h.cookie = cookie;
  return h;
}

function str(v: unknown): string {
  if (v === undefined || v === null) return '';
  return String(v).trim();
}

function normalizeRemoteItem(x: unknown): WechatArticle | null {
  if (!x || typeof x !== 'object') return null;
  const o = x as Record<string, unknown>;
  const title = str(o.title ?? o.name ?? o.article_title);
  const url = str(o.url ?? o.link ?? o.article_url ?? o.content_url);
  if (!title || !url) return null;
  return {
    title,
    url,
    account: str(o.account ?? o.public_account ?? o.source ?? o.author ?? o.mp_name ?? ''),
    summary: str(o.summary ?? o.digest ?? o.description ?? o.content ?? ''),
    publishedAt: str(o.published_at ?? o.pub_time ?? o.datetime ?? o.date ?? o.post_time ?? '')
  };
}

function pickArray(json: unknown): unknown[] {
  if (Array.isArray(json)) return json;
  if (!json || typeof json !== 'object') return [];
  const o = json as Record<string, unknown>;
  for (const k of ['items', 'data', 'result', 'list', 'articles', 'rows']) {
    const v = o[k];
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') {
      const nested = pickArray(v);
      if (nested.length) return nested;
    }
  }
  return [];
}

async function searchCustom(keyword: string, page: number, limit: number, opts: WechatProviderOptions): Promise<WechatSearchResult> {
  const template = opts.apiUrl || '';
  let url: string;
  if (/\{keyword\}/.test(template)) {
    url = template
      .replace(/\{keyword\}/g, encodeURIComponent(keyword))
      .replace(/\{page\}/g, String(page))
      .replace(/\{limit\}/g, String(limit));
  } else {
    const u = new URL(template);
    u.searchParams.set('keyword', keyword);
    if (!u.searchParams.has('page')) u.searchParams.set('page', String(page));
    if (!u.searchParams.has('limit')) u.searchParams.set('limit', String(limit));
    url = u.toString();
  }
  const headers: Record<string, string> = { accept: 'application/json', 'user-agent': BROWSER_UA };
  if (opts.apiKey) headers.authorization = `Bearer ${opts.apiKey}`;
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(15000) });
    const text = await res.text();
    if (!res.ok) {
      return { ok: false, keyword, provider: 'custom', page, items: [], error: `provider HTTP ${res.status}: ${text.slice(0, 200)}` };
    }
    let json: unknown;
    try { json = JSON.parse(text); } catch { return { ok: false, keyword, provider: 'custom', page, items: [], error: 'provider returned non-JSON' }; }
    const items = pickArray(json).map(normalizeRemoteItem).filter((x): x is WechatArticle => !!x).slice(0, limit);
    return { ok: true, keyword, provider: 'custom', page, items };
  } catch (e) {
    return { ok: false, keyword, provider: 'custom', page, items: [], error: e instanceof Error ? e.message : String(e) };
  }
}

export interface SogouParseResult {
  items: WechatArticle[];
  sawMpLinks: boolean;
  captcha: boolean;
}

/** 从搜狗微信搜索结果 HTML 中提取 mp.weixin.qq.com 文章链接（兼容新旧两版 DOM） */
export function parseSogouHtml(html: string): SogouParseResult {
  const $ = cheerio.load(html);
  const out: WechatArticle[] = [];
  const seen = new Set<string>();
  const add = (item: WechatArticle) => {
    const key = item.url;
    if (!key || seen.has(key) || !item.title) return;
    seen.add(key);
    out.push(item);
  };

  // 新版 UI：直接是 mp.weixin.qq.com 的 <a>（如截图里的 a[data-log='{"linkid":"title"}']）
  $('a[href]').each((_i, el) => {
    let href = $(el).attr('href') || '';
    if (href.startsWith('//')) href = 'https:' + href;
    if (!/mp\.weixin\.qq\.com/i.test(href)) return;
    const title = $(el).text().replace(/\s+/g, ' ').trim();
    if (!title) return;
    const container = $(el).closest('li, article').length ? $(el).closest('li, article') : $(el).parent();
    const raw = container.text().replace(/\s+/g, ' ').trim();
    const dateMatch = raw.match(/20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}日?/);
    const accountMatch = raw.match(/([\u4e00-\u9fffA-Za-z0-9·_\- ]{2,24})\s+20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}/);
    // 摘要：优先取容器内其它锚点文本中较长的一段
    let summary = '';
    container.find('a').each((_j, a) => {
      const t = $(a).text().replace(/\s+/g, ' ').trim();
      if (t.length > summary.length && t !== title && !/^\.{2,}$/.test(t) && /mp\.weixin\.qq\.com/i.test($(a).attr('href') || '')) summary = t;
    });
    add({
      title,
      url: href,
      account: accountMatch ? accountMatch[1].trim() : '',
      summary,
      publishedAt: dateMatch ? dateMatch[0] : ''
    });
  });

  // 兜底：从原始 HTML/JSON 中直接抓取裸 mp.weixin.qq.com 链接（例如前端 JSON 数据）
  const unescaped = html.replace(/\\u002F/gi, '/').replace(/&amp;/g, '&');
  for (const m of unescaped.matchAll(/https?:\/\/mp\.weixin\.qq\.com\/s[^"'<>\s\\]+/gi)) {
    const u = m[0];
    if (seen.has(u)) continue;
    const idx = unescaped.indexOf(u);
    let title = '';
    try {
      const after = unescaped.slice(idx, idx + 600);
      const tm = after.match(/[\u4e00-\u9fff][\u4e00-\u9fff\w\s，。！？:：、“”\-|丨·]{3,80}/);
      title = tm ? tm[0].trim() : '';
    } catch { /* ignore */ }
    add({ title: title || '微信公众号文章', url: u, account: '', summary: '', publishedAt: '' });
  }

  const captcha = /验证码|captcha|antispider|SourceVerifyCode/i.test(html);
  return { items: out, sawMpLinks: out.length > 0, captcha };
}

/** 抓取单篇微信公众号文章页面，提取标题/摘要/正文/文中链接 */
export async function crawlWechatArticle(item: WechatArticle, cookie?: string): Promise<WechatArticle> {
  try {
    const res = await fetch(item.url, {
      headers: {
        ...browserHeaders(cookie, 'https://mp.weixin.qq.com/'),
        accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'sec-fetch-site': 'none'
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(12000)
    });
    if (!res.ok) return { ...item, crawled: false, crawlError: `HTTP ${res.status}` };
    const html = await res.text();
    const $ = cheerio.load(html);
    const title = ($('#activity-name').text() || $('meta[property="og:title"]').attr('content') || $('title').text() || item.title).replace(/\s+/g, ' ').trim();
    const account = ($('#js_name').text() || $('meta[property="og:article:author"]').attr('content') || item.account || '').replace(/\s+/g, ' ').trim();
    const summary = ($('meta[name="description"]').attr('content') || item.summary || '').replace(/\s+/g, ' ').trim();
    const publishedAt = ($('#publish_time').text() || $('meta[property="article:published_time"]').attr('content') || item.publishedAt || '').replace(/\s+/g, ' ').trim();
    const contentEl = $('#js_content');
    const content = contentEl.text().replace(/\s+/g, ' ').trim();
    const links = [...new Set(
      contentEl.find('a[href]').map((_i, a) => $(a).attr('href') || '').get()
        .map((h) => h.startsWith('//') ? 'https:' + h : h)
        .filter((h) => /^https?:\/\//.test(h))
    )].slice(0, 20);
    return {
      ...item, title: title || item.title, url: res.url || item.url, account: account || item.account,
      summary: summary || item.summary, publishedAt: publishedAt || item.publishedAt,
      crawled: true, content: content.slice(0, 1200), contentLength: content.length, links
    };
  } catch (e) {
    return { ...item, crawled: false, crawlError: e instanceof Error ? e.message : String(e) };
  }
}

async function crawlItems(items: WechatArticle[], cookie?: string, concurrency = 4): Promise<WechatArticle[]> {
  const out = new Array<WechatArticle>(items.length);
  let idx = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (true) {
      const i = idx++;
      if (i >= items.length) return;
      out[i] = await crawlWechatArticle(items[i], cookie);
    }
  });
  await Promise.all(workers);
  return out;
}

async function searchSogou(keyword: string, page: number, limit: number, opts: WechatProviderOptions): Promise<WechatSearchResult> {
  const q = encodeURIComponent(keyword);
  // 新 UI 的实际入口（前端源码里：www.sogou.com/iweixin 表单 action；分页链接指向 weixin.sogou.com/aisearch?query=&type=2；旧接口 weixin?type=2）
  const candidates = [
    `https://www.sogou.com/iweixin?tab=weixin_vertical&query=${q}${page > 1 ? `&page=${page}` : ''}`,
    `https://weixin.sogou.com/aisearch?query=${q}&type=2&page=${page}`,
    `https://weixin.sogou.com/weixin?type=2&query=${q}&page=${page}&ie=utf8`
  ];
  let lastError = '';
  for (const url of candidates) {
    try {
      const res = await fetch(url, { headers: browserHeaders(opts.cookie), redirect: 'follow', signal: AbortSignal.timeout(15000) });
      const html = await res.text();
      const finalUrl = res.url || url;
      if (!html.trim()) {
        lastError = 'empty response';
        continue;
      }
      const parsed = parseSogouHtml(html);
      if (parsed.captcha && !parsed.items.length) {
        lastError = `captcha (${finalUrl})`;
        continue;
      }
      if (!parsed.items.length) {
        lastError = `no mp.weixin links (${finalUrl})`;
        continue;
      }
      const sliced = parsed.items.slice(0, limit);
      const items = opts.crawl === false ? sliced : await crawlItems(sliced, opts.cookie);
      return { ok: true, keyword, provider: 'sogou', page, items };
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
  }
  const cookieHint = opts.cookie ? '' : ' 可把正常浏览器的 Sogou Cookie 写入 state/wechat_cookie.txt（或设置 WECHAT_COOKIE）后重试。';
  return {
    ok: false, keyword, provider: 'sogou', page, items: [],
    error: `搜狗微信搜索未返回可用结果（${lastError || 'blocked'}）。当前出口 IP 可能被验证码限制；${cookieHint} 也可配置 WECHAT_SEARCH_API 接入商业接口。`
  };
}

export async function searchWechat(
  keyword: string, page: number, limit: number, opts: WechatProviderOptions = {}
): Promise<WechatSearchResult> {
  const kw = keyword.trim();
  if (!kw) return { ok: false, keyword: '', provider: 'none', page, items: [], error: 'keyword is required' };
  if (opts.apiUrl) return searchCustom(kw, page, limit, opts);
  const r = await searchSogou(kw, page, limit, opts);
  return r;
}


export interface MirrorResult {
  title: string;
  account: string;
  summary: string;
  publishedAt: string;
  content: string;
  contentLength: number;
  links: string[];
  httpStatus: number;
  finalUrl: string;
  sha256: string;
  dir: string;
  htmlPath: string;
  textPath: string;
  metaPath: string;
  screenshotPath: string | null;
}

/** 抓取公众号文章并落地本地网页镜像 + 取证元数据（page.html / text.txt / meta.json / 可选 screenshot.png） */
export async function mirrorWechatArticle(url: string, dir: string, cookie?: string): Promise<MirrorResult> {
  fs.mkdirSync(dir, { recursive: true });
  const res = await fetch(url, {
    headers: {
      ...browserHeaders(cookie, 'https://mp.weixin.qq.com/'),
      'sec-fetch-site': 'none'
    },
    redirect: 'follow',
    signal: AbortSignal.timeout(15000)
  });
  const buf = Buffer.from(await res.arrayBuffer());
  const htmlPath = path.join(dir, 'page.html');
  fs.writeFileSync(htmlPath, buf);
  const html = buf.toString('utf8');
  const $ = cheerio.load(html);
  const title = ($('#activity-name').text() || $('meta[property="og:title"]').attr('content') || $('title').text() || '').replace(/\s+/g, ' ').trim();
  const account = ($('#js_name').text() || $('meta[property="og:article:author"]').attr('content') || '').replace(/\s+/g, ' ').trim();
  const summary = ($('meta[name="description"]').attr('content') || '').replace(/\s+/g, ' ').trim();
  const publishedAt = ($('#publish_time').text() || $('meta[property="article:published_time"]').attr('content') || '').replace(/\s+/g, ' ').trim();
  const content = ($('#js_content').text() || $('body').text() || '').replace(/\s+/g, ' ').trim();
  const textPath = path.join(dir, 'text.txt');
  fs.writeFileSync(textPath, content + '\n', 'utf8');
  const links = [...new Set(
    $('#js_content a[href]').map((_i, a) => $(a).attr('href') || '').get()
      .map((h) => h.startsWith('//') ? 'https:' + h : h)
      .filter((h) => /^https?:\/\//.test(h))
  )].slice(0, 50);
  const sha256 = createHash('sha256').update(buf).digest('hex');

  let screenshotPath: string | null = null;
  const chrome = '/usr/bin/chromium';
  if (fs.existsSync(chrome) && process.env.MIRROR_SCREENSHOT !== 'false') {
    try {
      const shot = path.join(dir, 'screenshot.png');
      spawnSync(chrome, [
        '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars',
        '--window-size=1280,1800', `--screenshot=${shot}`, url
      ], { timeout: 25000, stdio: 'ignore' });
      if (fs.existsSync(shot)) screenshotPath = shot;
    } catch { /* screenshot is best-effort */ }
  }

  const finalUrl = res.url || url;
  const metaPath = path.join(dir, 'meta.json');
  const meta = {
    url, finalUrl, httpStatus: res.status, fetchedAt: new Date().toISOString(),
    sha256, title, account, publishedAt, summary, contentLength: content.length, links,
    files: { html: 'page.html', text: 'text.txt', screenshot: screenshotPath ? 'screenshot.png' : null }
  };
  fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2), 'utf8');
  return {
    title, account, summary, publishedAt, content: content.slice(0, 1200), contentLength: content.length,
    links, httpStatus: res.status, finalUrl, sha256, dir, htmlPath, textPath, metaPath, screenshotPath
  };
}
