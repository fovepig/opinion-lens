import { describe, it, expect, vi, afterEach } from 'vitest';
import { searchWechat, parseSogouHtml } from '../src/services/wechat.js';

afterEach(() => { vi.restoreAllMocks(); });

describe('wechat search', () => {
  it('requires keyword', async () => {
    const r = await searchWechat('  ', 1, 10, {});
    expect(r.ok).toBe(false);
    expect(r.error).toBeTruthy();
  });

  it('normalizes custom provider response', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      data: { list: [
        { title: '延锋数据泄露分析', link: 'https://mp.weixin.qq.com/s/abc', public_account: '安全研究', digest: '摘要', pub_time: '2026-12-22' }
      ] }
    }), { status: 200 })));
    const r = await searchWechat('延锋', 1, 10, { apiUrl: 'https://api.example.com/wechat?q={keyword}', apiKey: 'k' });
    expect(r.ok).toBe(true);
    expect(r.provider).toBe('custom');
    expect(r.items[0]).toMatchObject({ title: '延锋数据泄露分析', url: 'https://mp.weixin.qq.com/s/abc', account: '安全研究' });
  });

  it('handles provider http errors', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('bad', { status: 500 })));
    const r = await searchWechat('延锋', 1, 10, { apiUrl: 'https://api.example.com/x' });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/500/);
  });
});

describe('sogou html parser', () => {
  it('extracts mp.weixin links from the new Sogou result DOM', () => {
    const html = `<html><body><ul><li><article><div class="group flex flex-1 flex-col">
      <a href="http://mp.weixin.qq.com/s?src=11&amp;timestamp=1797997703&amp;ver=7165&amp;signature=abc&amp;new=1" data-log='{"linkid":"title"}'>历史上的今天 | 5月21日</a>
      <a href="http://mp.weixin.qq.com/s?src=11&amp;timestamp=1797997703&amp;ver=7165&amp;signature=abc&amp;new=1" data-log='{"linkid":"summary"}'>学党史担青春使命 传茶道讲中国故事</a>
      <div>红心领航志愿行 2026-05-21</div>
    </div></article></li></ul></body></html>`;
    const r = parseSogouHtml(html);
    expect(r.items.length).toBe(1);
    expect(r.items[0].url).toContain('mp.weixin.qq.com/s');
    expect(r.items[0].title).toContain('历史上的今天');
    expect(r.items[0].publishedAt).toBe('2026-05-21');
  });
  it('flags captcha', () => {
    const r = parseSogouHtml('<html>请输入验证码 SourceVerifyCode</html>');
    expect(r.captcha).toBe(true);
    expect(r.items.length).toBe(0);
  });
});
