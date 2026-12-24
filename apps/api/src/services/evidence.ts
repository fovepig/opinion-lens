import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { AppConfig } from '../config.js';
import type { Repo } from '../db/repo.js';

const execFileAsync = promisify(execFile);
const GEO_PROXY = process.env.EVIDENCE_GEO_PROXY || 'http://127.0.0.1:7899';

interface EvidenceItem {
  id: number;
  source: string;
  title: string;
  url: string;
}

interface GeoInfo {
  country: string;
  countryCode: string;
  city: string;
  isp: string;
  inChina: number;
}

async function curlJson(url: string, proxy?: string): Promise<Record<string, unknown> | null> {
  const args = ['-sS', '--max-time', '10', '-A', 'Mozilla/5.0'];
  if (proxy) args.push('--proxy', proxy);
  args.push(url);
  try {
    const { stdout } = await execFileAsync('curl', args, { timeout: 13000, maxBuffer: 1024 * 1024 });
    const text = String(stdout).trim();
    if (!text.startsWith('{')) return null;
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function geoLookup(ip: string): Promise<GeoInfo | null> {
  let j = await curlJson(`https://api.ip.sb/geoip/${encodeURIComponent(ip)}`, GEO_PROXY);
  if (!j) j = await curlJson(`https://api.ip.sb/geoip/${encodeURIComponent(ip)}`);
  if (!j) j = await curlJson(`http://ip-api.com/json/${encodeURIComponent(ip)}?fields=status,country,countryCode,city,isp,org`);
  if (!j) return null;
  if (j.status && j.status !== 'success') return null;
  const countryCode = String(j.country_code || j.countryCode || '').toUpperCase();
  return {
    country: String(j.country || ''),
    countryCode,
    city: String(j.city || ''),
    isp: String(j.isp || j.organization || j.org || ''),
    inChina: countryCode === 'CN' ? 1 : 0
  };
}

async function resolveHost(host: string): Promise<string> {
  if (!host) return '';
  try {
    const list = await dns.lookup(host, { all: true, verbatim: true });
    const v4 = list.find((x) => x.family === 4);
    return (v4 || list[0])?.address || '';
  } catch {
    try {
      const list = await dns.resolve4(host);
      return list[0] || '';
    } catch {
      return '';
    }
  }
}

function parsePublishedAt(meta: Record<string, unknown>): string | null {
  const candidates = [meta.publishedAt, meta.publishedAtRaw];
  for (const raw of candidates) {
    const s = String(raw || '').trim();
    if (!s) continue;
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return null;
}

function readMetaFromDir(dir: string, stdout: string): Record<string, unknown> | null {
  try {
    const p = path.join(dir, 'meta.json');
    if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch { /* ignore */ }
  try {
    const line = String(stdout).trim().split('\n').filter(Boolean).pop() || '';
    if (line.startsWith('{')) return JSON.parse(line);
  } catch { /* ignore */ }
  return null;
}

/** 对单个命中 item 执行取证：抓 HTML/文本/整页截图 + 发布时间 + 服务器 IP/归属 + 暴露时长 */
export async function collectEvidenceForItem(repo: Repo, config: AppConfig, item: EvidenceItem): Promise<Record<string, unknown>> {
  const now = new Date().toISOString();
  const url = String(item.url || '').trim();
  const dir = path.join(config.dataDir, 'mirrors', 'evidence', String(item.id));
  const baseRec = {
    itemId: item.id, source: item.source, url, dir, fetchedAt: now
  };
  if (!/^https?:\/\//i.test(url)) {
    repo.upsertMirror({ ...baseRec, title: item.title, evidenceError: 'no valid url' });
    const row = repo.getMirror(item.id);
    return row || {};
  }
  fs.mkdirSync(dir, { recursive: true });
  let meta: Record<string, unknown> | null = null;
  let stdout = '';
  let execError = '';
  try {
    const res = await execFileAsync('/usr/bin/python3', [path.join(config.root, 'scripts', 'evidence_collect.py'), url, dir], {
      cwd: config.root,
      timeout: 90000,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, EVIDENCE_PROXY: process.env.EVIDENCE_PROXY || 'http://127.0.0.1:7899' }
    });
    stdout = String(res.stdout || '');
  } catch (e) {
    execError = e instanceof Error ? e.message : String(e);
  }
  meta = readMetaFromDir(dir, stdout);
  if (!meta) {
    repo.upsertMirror({
      ...baseRec, title: item.title, dir,
      htmlPath: undefined, textPath: undefined, screenshotPath: undefined,
      serverIp: null, publishedAt: null, exposureSeconds: null,
      evidenceError: execError || 'evidence collector returned no metadata'
    });
    return repo.getMirror(item.id) || {};
  }
  const errText = String(meta.error || execError || '');
  const finalUrl = String(meta.finalUrl || url);
  let host = '';
  try { host = new URL(finalUrl).hostname; } catch { /* ignore */ }
  const serverIp = await resolveHost(host);
  const geo = serverIp ? await geoLookup(serverIp) : null;
  const publishedAt = parsePublishedAt(meta);
  const fetchedIso = now;
  let exposureSeconds: number | null = null;
  if (publishedAt) {
    exposureSeconds = Math.floor((Date.parse(fetchedIso) - Date.parse(publishedAt)) / 1000);
  }
  const files = (meta.files || {}) as Record<string, unknown>;
  const pickFile = (name: string): string | null => {
    const rel = files[name] ? String(files[name]) : '';
    if (!rel) return null;
    const p = path.join(dir, rel);
    try {
      return fs.existsSync(p) && fs.statSync(p).size > 0 ? p : null;
    } catch { return null; }
  };
  const htmlPath = pickFile('html');
  const textPath = pickFile('text');
  const screenshotPath = pickFile('screenshot');
  const hasContent = !!(htmlPath || screenshotPath);
  const evidenceError = errText || (hasContent ? null : 'empty evidence files');

  repo.upsertMirror({
    itemId: item.id,
    source: item.source,
    url,
    finalUrl,
    title: String(meta.title || item.title || '').slice(0, 400),
    dir,
    htmlPath: htmlPath || undefined,
    textPath: textPath || undefined,
    screenshotPath: screenshotPath || undefined,
    sha256: String(meta.sha256 || '') || undefined,
    httpStatus: Number(meta.httpStatus || 0) || undefined,
    fetchedAt: fetchedIso,
    serverIp: serverIp || null,
    ipCountry: geo?.country || null,
    ipCountryCode: geo?.countryCode || null,
    ipCity: geo?.city || null,
    ipIsp: geo?.isp || null,
    ipInChina: geo ? geo.inChina : null,
    publishedAt,
    exposureSeconds,
    evidenceError
  });
  return repo.getMirror(item.id) || {};
}

export interface EvidenceJobStatus {
  running: boolean;
  total: number;
  done: number;
  failed: number;
  current: string;
  startedAt: string | null;
  finishedAt: string | null;
  lastError: string | null;
}

/** 取证任务队列：支持单条同步采集、批量后台采集，以及定时自动补采 pending 命中 */
export class EvidenceService {
  private state: EvidenceJobStatus = {
    running: false, total: 0, done: 0, failed: 0, current: '',
    startedAt: null, finishedAt: null, lastError: null
  };

  constructor(private readonly repo: Repo, private readonly config: AppConfig) {}

  status() {
    return { ...this.state, pending: this.repo.countPendingEvidence() };
  }

  isRunning(): boolean {
    return this.state.running;
  }

  async collectItem(itemId: number): Promise<Record<string, unknown>> {
    const item = this.repo.getHotItemForEvidence(itemId);
    if (!item) throw new Error('item not found');
    return collectEvidenceForItem(this.repo, this.config, {
      id: Number(item.id), source: String(item.source), title: String(item.title), url: String(item.url || '')
    });
  }

  startBatch(itemIds: number[]): { queued: number } {
    if (this.state.running) throw new Error('evidence collection already running');
    const ids = [...new Set(itemIds.map(Number).filter((n) => Number.isFinite(n) && n > 0))];
    if (ids.length === 0) return { queued: 0 };
    void this.runBatch(ids);
    return { queued: ids.length };
  }

  private async runBatch(ids: number[]): Promise<void> {
    this.state = {
      running: true, total: ids.length, done: 0, failed: 0, current: '',
      startedAt: new Date().toISOString(), finishedAt: null, lastError: null
    };
    for (const id of ids) {
      const item = this.repo.getHotItemForEvidence(id);
      this.state.current = item ? `${String(item.source)} · ${String(item.title).slice(0, 60)}` : `#${id}`;
      try {
        const rec = await this.collectItem(id);
        if (rec && rec.evidence_error) this.state.failed++; else this.state.done++;
      } catch (e) {
        this.state.failed++;
        this.state.lastError = e instanceof Error ? e.message : String(e);
      }
    }
    this.state.running = false;
    this.state.current = '';
    this.state.finishedAt = new Date().toISOString();
  }

  collectPending(limit = 3): { queued: number } {
    if (this.state.running) return { queued: 0 };
    const ids = this.repo.listPendingEvidenceItemIds(limit);
    if (ids.length === 0) return { queued: 0 };
    return this.startBatch(ids);
  }
}
