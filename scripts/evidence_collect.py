#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
取证抓取脚本：用无头 Edge 打开命中 URL，保存完整 HTML / 纯文本 / 整页截图 / 发布时间等元数据。
用法: evidence_collect.py <url> <out_dir>
输出: <out_dir>/meta.json, page.html, text.txt, screenshot.png
"""
import os
import sys
import re
import json
import hashlib
from pathlib import Path
from datetime import datetime

from playwright.sync_api import sync_playwright

EDGE = '/opt/microsoft/msedge/msedge'
# 与本机真实 Edge/Linux 引擎一致的自然 UA，避免 Windows Chrome UA 的伪装不匹配
UA = ('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 '
      '(KHTML, like Gecko) Chrome/157.0.0.0 Safari/537.36 Edg/157.0.0.0')
PROXY = os.environ.get('EVIDENCE_PROXY', 'http://127.0.0.1:7899')

EXTRACT_JS = r'''() => {
  const pick = (sel) => {
    const el = document.querySelector(sel);
    if (!el) return '';
    return (el.getAttribute('datetime') || el.getAttribute('content') || el.innerText || '').trim();
  };
  const sels = [
    'meta[property="article:published_time"]', 'meta[property="og:published_time"]',
    'meta[name="pubdate"]', 'meta[name="publishdate"]', 'meta[name="publish_date"]',
    'meta[itemprop="datePublished"]', 'meta[property="article:published"]',
    'meta[name="date"]', 'meta[name="dc.date"]', 'meta[name="weibo:article:create_at"]',
    'time[datetime]', '#publish_time'
  ];
  let published = '';
  for (const sel of sels) { published = pick(sel); if (published) break; }
  if (!published) {
    const visit = (o) => {
      if (!o || typeof o !== 'object') return '';
      if (Array.isArray(o)) { for (const x of o) { const r = visit(x); if (r) return r; } return ''; }
      for (const k of ['datePublished', 'dateCreated', 'uploadDate']) {
        if (o[k] && typeof o[k] === 'string') return o[k];
      }
      for (const k of Object.keys(o)) {
        if (o[k] && typeof o[k] === 'object') { const r = visit(o[k]); if (r) return r; }
      }
      return '';
    };
    for (const sc of document.querySelectorAll('script[type="application/ld+json"]')) {
      try { const d = JSON.parse(sc.textContent || '{}'); published = visit(d); } catch (e) {}
      if (published) break;
    }
  }
  const desc = pick('meta[name="description"]') || pick('meta[property="og:description"]');
  return { title: document.title || '', publishedRaw: published || '', description: desc || '' };
}'''


def normalize_date(raw):
    s = re.sub(r'\s+', ' ', str(raw or '')).strip()
    if not s:
        return ''
    # 已经是带时区的 ISO 时间
    try:
        iso = s.replace('Z', '+00:00')
        if re.match(r'^20\d{2}-\d{2}-\d{2}T', iso):
            dt = datetime.fromisoformat(iso)
            return dt.isoformat()
    except Exception:
        pass
    s2 = s.replace('年', '-').replace('月', '-').replace('日', ' ')
    s2 = re.sub(r'(\d{4})[./](\d{1,2})[./](\d{1,2})', r'\1-\2-\3', s2)
    m = re.search(r'(20\d{2})-(\d{1,2})-(\d{1,2})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?', s2)
    if not m:
        return ''
    try:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
        hh = int(m.group(4) or 0)
        mi = int(m.group(5) or 0)
        ss = int(m.group(6) or 0)
        dt = datetime(y, mo, d, hh, mi, ss).astimezone()
        return dt.isoformat()
    except Exception:
        return ''


def attempt(pw, url, out_dir, proxy=None, headless=True):
    browser = None
    try:
        args = [
            '--no-sandbox', '--disable-dev-shm-usage', '--lang=zh-CN',
            '--disable-features=msEdgeSidebarV2'
        ]
        if not headless:
            args += ['--window-position=-2400,-2400']
        launch_kwargs = dict(executable_path=EDGE, headless=headless, args=args)
        if proxy:
            launch_kwargs['proxy'] = {'server': proxy}
        browser = pw.chromium.launch(**launch_kwargs)
        ctx = browser.new_context(
            viewport={'width': 1365, 'height': 900},
            user_agent=UA, locale='zh-CN', ignore_https_errors=True
        )
        page = ctx.new_page()
        resp = None
        try:
            resp = page.goto(url, wait_until='domcontentloaded', timeout=28000)
        except Exception:
            resp = None
        try:
            page.wait_for_load_state('networkidle', timeout=4500)
        except Exception:
            pass
        page.wait_for_timeout(1200)
        status = resp.status if resp is not None else 0
        final_url = page.url
        title = ''
        published_raw = ''
        meta_desc = ''
        try:
            meta = page.evaluate(EXTRACT_JS) or {}
            title = str(meta.get('title') or '').strip()
            published_raw = str(meta.get('publishedRaw') or '').strip()
            meta_desc = str(meta.get('description') or '').strip()
        except Exception:
            pass
        # 滚动触发懒加载后回到顶部
        try:
            height = int(page.evaluate('document.body ? document.body.scrollHeight : document.documentElement.scrollHeight') or 0)
            for y in range(0, min(height, 16000), 900):
                page.evaluate(f'window.scrollTo(0, {y})')
                page.wait_for_timeout(120)
            page.evaluate('window.scrollTo(0, 0)')
            page.wait_for_timeout(250)
        except Exception:
            pass
        html = page.content()
        try:
            text = page.inner_text('body')
        except Exception:
            text = ''
        verify_page = ('环境异常' in (text or '')) or ('wappoc_appmsgcaptcha' in (final_url or '')) or ('secitptpage/verify.html' in (html or ''))
        if not title:
            try:
                title = page.title() or ''
            except Exception:
                pass
        # 从页面正文前部兜底提取日期
        if not published_raw and text:
            m = re.search(r'20\d{2}[-/.年]\s*\d{1,2}[-/.月]\s*\d{1,2}日?(?:\s*\d{1,2}:\d{2}(?::\d{2})?)?', text[:8000])
            if m:
                published_raw = m.group(0)
        html_path = out_dir / 'page.html'
        text_path = out_dir / 'text.txt'
        shot_path = out_dir / 'screenshot.png'
        html_path.write_text(html, encoding='utf-8')
        text_path.write_text((text or '') + '\n', encoding='utf-8')
        shot_ok = False
        try:
            page.screenshot(path=str(shot_path), full_page=True, timeout=20000)
            shot_ok = shot_path.exists() and shot_path.stat().st_size > 0
        except Exception:
            try:
                page.screenshot(path=str(shot_path), full_page=False, timeout=12000)
                shot_ok = shot_path.exists() and shot_path.stat().st_size > 0
            except Exception:
                shot_ok = False
        try:
            ctx.close()
        except Exception:
            pass
        return {
            'finalUrl': final_url, 'httpStatus': status, 'title': title,
            'metaDescription': meta_desc, 'publishedRaw': published_raw,
            'textLength': len(text or ''),
            'sha256': hashlib.sha256(html.encode('utf-8')).hexdigest(),
            'screenshot': shot_ok, 'usedProxy': bool(proxy),
            'verifyPage': bool(verify_page),
            'error': 'wechat environment verification (环境异常)：微信要求验证，当前服务器/链接被微信风控' if verify_page else ''
        }
    finally:
        if browser is not None:
            try:
                browser.close()
            except Exception:
                pass


def main():
    if len(sys.argv) < 3:
        print('usage: evidence_collect.py <url> <out_dir>', file=sys.stderr)
        sys.exit(2)
    url, out_dir = sys.argv[1], Path(sys.argv[2])
    out_dir.mkdir(parents=True, exist_ok=True)
    meta_path = out_dir / 'meta.json'
    if not os.environ.get('DISPLAY'):
        os.environ['DISPLAY'] = ':0'
    if not os.environ.get('XAUTHORITY'):
        os.environ['XAUTHORITY'] = '/root/.Xauthority'
    is_wechat = ('mp.weixin.qq.com' in url) or ('weixin.qq.com' in url)
    result = None
    errors = []
    with sync_playwright() as pw:
        # 微信文章：走国内直连 + 可见但离屏的真实 Edge（不用国外代理、不用 headless/伪装 UA）；
        # 其它站点：先直连，失败/4xx/5xx 再走 Clash 代理重试。
        attempts = [None] if is_wechat else ([None, PROXY] if PROXY else [None])
        best = None
        for proxy in attempts:
            try:
                res = attempt(pw, url, out_dir, proxy, headless=(not is_wechat))
                if not best or (not best.get('httpStatus')) or (res.get('httpStatus') and 200 <= int(res['httpStatus']) < 400):
                    best = res
                if res.get('httpStatus') and 200 <= int(res['httpStatus']) < 400:
                    # 即便 HTTP 200，如果落到微信环境验证页也继续用本次结果但标记错误
                    break
                errors.append(f'{proxy or "direct"}: HTTP {res.get("httpStatus")}')
            except Exception as e:
                errors.append(f'{proxy or "direct"}: {type(e).__name__}: {e}')
        result = best or {}
    now = datetime.now().astimezone().isoformat(timespec='seconds')
    published_iso = normalize_date(result.get('publishedRaw', ''))
    meta = {
        'url': url,
        'finalUrl': result.get('finalUrl') or url,
        'httpStatus': result.get('httpStatus') or 0,
        'fetchedAt': now,
        'title': result.get('title') or '',
        'description': result.get('metaDescription') or '',
        'publishedAtRaw': result.get('publishedRaw') or '',
        'publishedAt': published_iso,
        'textLength': result.get('textLength') or 0,
        'sha256': result.get('sha256') or '',
        'usedProxy': result.get('usedProxy', False),
        'files': {
            'html': 'page.html' if (out_dir / 'page.html').exists() else None,
            'text': 'text.txt' if (out_dir / 'text.txt').exists() else None,
            'screenshot': 'screenshot.png' if (out_dir / 'screenshot.png').exists() else None
        },
        'error': result.get('error') or ('' if result else '; '.join(errors)[:500])
    }
    meta_path.write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding='utf-8')
    print(json.dumps(meta, ensure_ascii=False))


if __name__ == '__main__':
    main()
