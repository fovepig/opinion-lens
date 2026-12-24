#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
微信公众号人工验证采集助手（普通 Edge 窗口 + 只读 CDP 轮询，不通过 Playwright 启动自动化浏览器）：
- 在桌面用普通方式打开 Edge 到搜狗微信搜索（www.sogou.com/iweixin），默认走本机 Clash 专用代理 127.0.0.1:7901
- 人工完成搜狗人机验证；脚本通过 Edge 的调试端口轮询页面，直到出现 mp.weixin.qq.com 结果链接并解析
- 结果写 state/wechat_manual_result.json；Cookie 写 state/wechat_cookie.txt；状态写 state/wechat_manual_status.json
"""
import os
import sys
import json
import time
import re
import signal
import subprocess
import urllib.request
from pathlib import Path
from urllib.parse import quote
from datetime import datetime

import websocket

ROOT = Path(__file__).resolve().parent.parent
STATE = ROOT / 'state'
STATE.mkdir(parents=True, exist_ok=True)
STATUS_FILE = Path(os.environ.get('WECHAT_FETCH_STATUS_FILE') or (STATE / 'wechat_manual_status.json'))
RESULT_FILE = Path(os.environ.get('WECHAT_FETCH_RESULT_FILE') or (STATE / 'wechat_manual_result.json'))
COOKIE_FILE = STATE / 'wechat_cookie.txt'
COOLDOWN_FILE = STATE / 'wechat_cooldown.json'
MANUAL_COOLDOWN_SECONDS = 45 * 60

EDGE = '/opt/microsoft/msedge/msedge'
CDP_PORT = int(os.environ.get('WECHAT_MANUAL_CDP_PORT', '9333'))
TERM_TIMEOUT = int(os.environ.get('WECHAT_FETCH_TIMEOUT') or os.environ.get('WECHAT_MANUAL_TERM_TIMEOUT') or '300')
OFFSCREEN = os.environ.get('WECHAT_FETCH_OFFSCREEN') == '1'
ABORT_ON_CAPTCHA = os.environ.get('WECHAT_FETCH_ABORT_ON_CAPTCHA') == '1'

# 搜狗返回的“通过验证后仍被风控”提示：出现即说明该出口 IP 被暂时限制，继续等没有意义
ABNORMAL_MARKERS = ('访问存在异常', '暂时无法解除访问限制', '无法解除访问限制', '操作过于频繁')

EXTRACT_JS = r'''() => {
  const map = new Map();
  document.querySelectorAll('a[href]').forEach(a => {
    if (!a.href || !a.href.includes('mp.weixin.qq.com')) return;
    const text = (a.innerText || '').replace(/\s+/g, ' ').trim();
    const container = a.closest('li, article') || a.parentElement;
    const raw = container ? (container.innerText || '').replace(/\s+/g, ' ').trim() : '';
    if (!map.has(a.href)) map.set(a.href, { href: a.href, texts: [], raw: '' });
    const e = map.get(a.href);
    if (text) e.texts.push(text);
    if (raw.length > e.raw.length) e.raw = raw;
  });
  return [...map.values()];
}'''

PAGE_STATE_JS = r'''() => ({
  href: location.href,
  title: document.title,
  text: (document.body ? document.body.innerText : '').slice(0, 8000),
  mpLinks: [...document.querySelectorAll('a[href]')].filter(a => a.href && a.href.includes('mp.weixin.qq.com')).length
})'''


def now():
    return datetime.now().astimezone().isoformat(timespec='seconds')


def set_status(state, message='', term='', index=0, total_terms=0, count=0):
    obj = {
        'state': state, 'message': message, 'term': term,
        'index': index, 'total_terms': total_terms, 'count': count,
        'updatedAt': now()
    }
    try:
        STATUS_FILE.write_text(json.dumps(obj, ensure_ascii=False, indent=1), encoding='utf-8')
    except Exception:
        pass


def detect_proxy():
    """优先环境变量 WECHAT_MANUAL_PROXY；否则若本机 7901(wechat_proxy_up.sh) 在监听则自动使用。"""
    env = (os.environ.get('WECHAT_MANUAL_PROXY') or '').strip()
    if env:
        return env
    import socket
    sock = socket.socket()
    sock.settimeout(0.3)
    try:
        sock.connect(('127.0.0.1', 7901))
        return 'http://127.0.0.1:7901'
    except Exception:
        return ''
    finally:
        sock.close()


def norm_date(raw):
    """把 2026-12-15 / 2026.12.20 / 2026年12月15日 统一成 YYYY-MM-DD，便于按日期区间过滤。"""
    m = re.search(r'(20\d{2})[-/.年]\s*(\d{1,2})[-/.月]\s*(\d{1,2})', raw or '')
    if not m:
        return ''
    return f'{m.group(1)}-{int(m.group(2)):02d}-{int(m.group(3)):02d}'


def parse_extracted(raw):
    out = []
    for r in raw or []:
        texts = [t for t in (r.get('texts') or []) if t]
        title = ''
        for t in texts:
            if t not in ('···', '...') and len(t) >= 2:
                title = t
                break
        if not title and texts:
            title = max(texts, key=len)
        if not title:
            continue
        rawtxt = r.get('raw') or ''
        date_m = re.search(r'20\d{2}[-/.年]\d{1,2}[-/.月]\d{1,2}日?', rawtxt)
        acc_m = re.search(r'([\u4e00-\u9fffA-Za-z0-9·_\- ]{2,24})\s+20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}', rawtxt)
        summary = next((t for t in texts if t != title and len(t) > 5), '')
        out.append({
            'title': title,
            'url': r['href'],
            'account': acc_m.group(1).strip() if acc_m else '',
            'summary': summary,
            'publishedAt': norm_date(date_m.group(0)) if date_m else ''
        })
    return out


class Cdp:
    def __init__(self, ws_url):
        self.ws = websocket.create_connection(ws_url, timeout=8, suppress_origin=True)
        self.next_id = 0

    def send(self, method, params=None):
        self.next_id += 1
        want = self.next_id
        self.ws.send(json.dumps({'id': want, 'method': method, 'params': params or {}}))
        deadline = time.time() + 10
        while time.time() < deadline:
            msg = json.loads(self.ws.recv())
            if msg.get('id') == want:
                if 'error' in msg:
                    raise RuntimeError(f"CDP {method}: {msg['error']}")
                return msg.get('result') or {}
        raise TimeoutError(f'CDP {method} timeout')

    def evaluate(self, expression):
        res = self.send('Runtime.evaluate', {'expression': expression, 'returnByValue': True, 'awaitPromise': False})
        result = res.get('result') or {}
        if result.get('subtype') == 'error':
            raise RuntimeError(str(result.get('description') or 'evaluate error'))
        return result.get('value')

    def close(self):
        try:
            self.ws.close()
        except Exception:
            pass


def wait_page_ws(port, timeout=30):
    deadline = time.time() + timeout
    fallback = None
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f'http://127.0.0.1:{port}/json/list', timeout=1.5) as r:
                tabs = json.loads(r.read().decode('utf-8'))
            pages = [t for t in tabs if t.get('type') == 'page' and t.get('webSocketDebuggerUrl')]
            if pages:
                for t in pages:
                    if 'sogou.com' in (t.get('url') or ''):
                        return t['webSocketDebuggerUrl']
                for t in pages:
                    u = t.get('url') or ''
                    if u.startswith('http') and 'about:blank' not in u:
                        return t['webSocketDebuggerUrl']
                if fallback is None:
                    fallback = pages[0]['webSocketDebuggerUrl']
        except Exception:
            pass
        time.sleep(0.25)
    return fallback


def kill_tree(proc):
    if proc is None:
        return
    try:
        os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
    except Exception:
        try:
            proc.terminate()
        except Exception:
            pass
    try:
        proc.wait(timeout=5)
    except Exception:
        try:
            os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
        except Exception:
            pass


def run_playwright_engine(terms, proxy_url, since, until, profile_dir, proxy_note, range_note):
    """Playwright headful 模式（目标机 raw-CDP 窗口不渲染时的备用引擎，同样使用真实 Edge 窗口 + 代理）。"""
    from playwright.sync_api import sync_playwright

    def page_url(term):
        return 'https://www.sogou.com/iweixin?tab=weixin_vertical&query=' + quote(term)

    all_items = []
    seen = set()
    set_status('starting', f'启动浏览器…（普通模式{proxy_note}{range_note}）', terms[0], 0, len(terms), 0)
    with sync_playwright() as pw:
        launch_kwargs = dict(
            executable_path=EDGE, headless=False,
            args=['--no-sandbox', '--disable-dev-shm-usage', '--lang=zh-CN', '--window-position=-2400,-2400']
        )
        if proxy_url:
            launch_kwargs['proxy'] = {'server': proxy_url}
        browser = pw.chromium.launch(**launch_kwargs)
        ctx = browser.new_context(viewport={'width': 1280, 'height': 900}, locale='zh-CN', ignore_https_errors=True)
        page = ctx.new_page()
        for idx, term in enumerate(terms):
            set_status('waiting_captcha', f'请在浏览器窗口完成搜狗人机验证（关键词：{term}{proxy_note}）',
                       term, idx, len(terms), len(all_items))
            try:
                page.goto(page_url(term), wait_until='domcontentloaded', timeout=30000)
            except Exception:
                pass
            deadline = time.time() + TERM_TIMEOUT
            found = 0
            no_result = False
            abnormal = ''
            while time.time() < deadline:
                page.wait_for_timeout(1500)
                try:
                    st = page.evaluate(PAGE_STATE_JS) or {}
                    found = int(st.get('mpLinks') or 0)
                    if found > 0:
                        break
                    txt = st.get('text') or ''
                    href = st.get('href') or ''
                    if ABORT_ON_CAPTCHA and (('/captcha' in href) or ('验证码用于确认' in txt)):
                        abnormal = '验证码拦截(tcaptcha)'
                        break
                    hit = next((m for m in ABNORMAL_MARKERS if m in txt), '')
                    if hit:
                        abnormal = hit
                        break
                    if ('没有找到' in txt) or ('未找到相关' in txt):
                        no_result = True
                        break
                except Exception:
                    continue
            if abnormal:
                msg = (f'搜狗风控拦截：页面提示“{abnormal}”。当前出口 IP 已被搜狗暂时限制，'
                       f'等待无效，已关闭浏览器；请等 30 分钟~数小时冷却后再试，'
                       f'或改用其他网络/外部搜索接口。')
                set_status('error', msg, term, idx, len(terms), len(all_items))
                try:
                    COOLDOWN_FILE.write_text(json.dumps({
                        'until': int((time.time() + MANUAL_COOLDOWN_SECONDS) * 1000),
                        'reason': f'manual captcha verified but blocked: {abnormal}',
                    }, ensure_ascii=False), encoding='utf-8')
                except Exception:
                    pass
                try: browser.close()
                except Exception: pass
                sys.exit(2)
            if found > 0:
                raw = page.evaluate(EXTRACT_JS)
                items = parse_extracted(raw)
                if since:
                    items = [it for it in items if it.get('publishedAt') and since <= it['publishedAt'] <= until]
                for it in items:
                    key = (str(it.get('account') or '').strip().lower(), str(it.get('title') or '').strip().lower())
                    if not key[1] or key in seen:
                        continue
                    seen.add(key)
                    all_items.append(it)
                set_status('collected_term', f'「{term}」区间内 {len(items)} 篇，累计入库 {len(all_items)} 篇，继续下一个词…',
                           term, idx + 1, len(terms), len(all_items))
            elif no_result:
                set_status('collected_term', f'「{term}」无结果，继续下一个词…',
                           term, idx + 1, len(terms), len(all_items))
            else:
                set_status('collected_term', f'等待超时（关键词：{term}），继续下一个词…',
                           term, idx + 1, len(terms), len(all_items))
            page.wait_for_timeout(500)
        try:
            cookies = ctx.cookies()
            parts = []
            for c in cookies:
                dom = c.get('domain', '')
                if any(k in dom for k in ('sogou.com', 'qq.com', 'weixin')):
                    parts.append(f"{c['name']}={c['value']}")
            seen_cookie = list(dict.fromkeys(parts))
            if seen_cookie:
                COOKIE_FILE.write_text('; '.join(seen_cookie), encoding='utf-8')
        except Exception:
            pass
        RESULT_FILE.write_text(json.dumps({
            'terms': terms, 'items': all_items, 'collectedAt': now()
        }, ensure_ascii=False, indent=1), encoding='utf-8')
        set_status('done', f'人工采集完成：共解析 {len(all_items)} 篇文章（{since or "最早"}~{until}），等待平台入库/抓取镜像',
                   '', len(terms), len(terms), len(all_items))
        try: browser.close()
        except Exception: pass


def main():
    terms = [t.strip() for t in sys.argv[1:] if t.strip()]
    if not terms:
        terms = ['延锋']
    if not os.environ.get('DISPLAY'):
        os.environ['DISPLAY'] = ':0'
    if not os.environ.get('XAUTHORITY'):
        os.environ['XAUTHORITY'] = '/root/.Xauthority'

    try:
        if RESULT_FILE.exists():
            RESULT_FILE.unlink()
    except Exception:
        pass

    proxy_url = detect_proxy()
    proxy_note = f'，代理 {proxy_url}' if proxy_url else ''
    since = (os.environ.get('WECHAT_MANUAL_SINCE') or '').strip()
    until = (os.environ.get('WECHAT_MANUAL_UNTIL') or '').strip() or datetime.now().astimezone().strftime('%Y-%m-%d')
    range_note = f'，日期 {since or "最早"}~{until}' if since else ''
    # 代理模式与直连模式使用不同的浏览器资料目录，避免旧风控 Cookie 污染
    profile_dir = Path(os.environ.get('WECHAT_FETCH_PROFILE_DIR')
                       or (STATE / ('wechat_manual_profile_proxy_cdp' if proxy_url else 'wechat_manual_profile_cdp')))
    profile_dir.mkdir(parents=True, exist_ok=True)
    if os.environ.get('WECHAT_FETCH_ENGINE') == 'playwright':
        try:
            run_playwright_engine(terms, proxy_url, since, until, profile_dir, proxy_note, range_note)
        except SystemExit:
            raise
        except Exception as e:
            set_status('error', f'{type(e).__name__}: {e}')
            sys.exit(1)
        return

    set_status('starting', f'启动浏览器…（普通模式{proxy_note}{range_note}）', terms[0], 0, len(terms), 0)
    all_items = []
    seen = set()
    proc = None
    cdp = None
    try:
        def page_url(term):
            return 'https://www.sogou.com/iweixin?tab=weixin_vertical&query=' + quote(term)

        args = [
            EDGE,
            f'--user-data-dir={profile_dir}',
            '--no-sandbox', '--disable-dev-shm-usage',
            '--no-first-run', '--no-default-browser-check',
            '--disable-features=msEdgeSidebarV2',
            '--lang=zh-CN', '--window-size=1280,900',
            f'--remote-debugging-port={CDP_PORT}',
            '--remote-allow-origins=*',
        ]
        if proxy_url:
            args.append(f'--proxy-server={proxy_url}')
        if OFFSCREEN:
            args.append('--window-position=-2400,-2400')
        args.append(page_url(terms[0]))

        proc = subprocess.Popen(
            args, env=dict(os.environ), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
            start_new_session=True,
        )

        ws_url = wait_page_ws(CDP_PORT, timeout=25)
        if not ws_url:
            raise RuntimeError('浏览器调试端口未就绪（CDP 连接失败）')
        cdp = Cdp(ws_url)
        cdp.send('Network.enable')

        for idx, term in enumerate(terms):
            msg = f'请在浏览器窗口完成搜狗人机验证（关键词：{term}{proxy_note}）'
            set_status('waiting_captcha', msg, term, idx, len(terms), len(all_items))
            if idx > 0:
                prev_href = ''
                try:
                    prev_href = (cdp.evaluate(f'({PAGE_STATE_JS})()') or {}).get('href', '')
                except Exception:
                    pass
                cdp.send('Page.navigate', {'url': page_url(term)})
                # 等待页面从上一个关键词切走
                nav_deadline = time.time() + 15
                while time.time() < nav_deadline:
                    time.sleep(0.3)
                    try:
                        st = cdp.evaluate(f'({PAGE_STATE_JS})()') or {}
                        if st.get('href') and st.get('href') != prev_href:
                            break
                    except Exception:
                        continue
                time.sleep(0.8)
            deadline = time.time() + TERM_TIMEOUT
            found = 0
            no_result = False
            abnormal = ''
            while time.time() < deadline:
                time.sleep(1.5)
                try:
                    st = cdp.evaluate(f'({PAGE_STATE_JS})()') or {}
                    found = int(st.get('mpLinks') or 0)
                    if found > 0:
                        break
                    txt = st.get('text') or ''
                    if ABORT_ON_CAPTCHA and (('/captcha' in (st.get('href') or '')) or ('验证码用于确认' in txt)):
                        abnormal = '验证码拦截(tcaptcha)'
                        break
                    hit = next((m for m in ABNORMAL_MARKERS if m in txt), '')
                    if hit:
                        abnormal = hit
                        break
                    if ('没有找到' in txt) or ('未找到相关' in txt):
                        no_result = True
                        break
                except Exception:
                    continue
            if abnormal:
                msg = (f'搜狗风控拦截：页面提示“{abnormal}”。当前出口 IP 已被搜狗暂时限制，'
                       f'等待无效，已关闭浏览器；请等 30 分钟~数小时冷却后再试，'
                       f'或改用其他网络/外部搜索接口。')
                set_status('error', msg, term, idx, len(terms), len(all_items))
                try:
                    COOLDOWN_FILE.write_text(json.dumps({
                        'until': int((time.time() + MANUAL_COOLDOWN_SECONDS) * 1000),
                        'reason': f'manual captcha verified but blocked: {abnormal}',
                    }, ensure_ascii=False), encoding='utf-8')
                except Exception:
                    pass
                sys.exit(2)
            if found > 0:
                raw = cdp.evaluate(f'({EXTRACT_JS})()')
                items = parse_extracted(raw)
                if since:
                    items = [
                        it for it in items
                        if it.get('publishedAt') and since <= it['publishedAt'] <= until
                    ]
                for it in items:
                    key = (str(it.get('account') or '').strip().lower(), str(it.get('title') or '').strip().lower())
                    if not key[1] or key in seen:
                        continue
                    seen.add(key)
                    all_items.append(it)
                set_status('collected_term', f'「{term}」区间内 {len(items)} 篇，累计入库 {len(all_items)} 篇，继续下一个词…',
                           term, idx + 1, len(terms), len(all_items))
            elif no_result:
                set_status('collected_term', f'「{term}」无结果，继续下一个词…',
                           term, idx + 1, len(terms), len(all_items))
            else:
                set_status('collected_term', f'等待超时（关键词：{term}），继续下一个词…',
                           term, idx + 1, len(terms), len(all_items))
            time.sleep(0.5)

        # 保存 Cookie，供后续自动轮询（同样走代理）尝试复用
        try:
            cookies = (cdp.send('Network.getAllCookies') or {}).get('cookies') or []
            parts = []
            for c in cookies:
                dom = c.get('domain', '')
                if any(k in dom for k in ('sogou.com', 'qq.com', 'weixin')):
                    parts.append(f"{c['name']}={c['value']}")
            seen_cookie = list(dict.fromkeys(parts))
            if seen_cookie:
                COOKIE_FILE.write_text('; '.join(seen_cookie), encoding='utf-8')
        except Exception:
            pass

        RESULT_FILE.write_text(json.dumps({
            'terms': terms, 'items': all_items, 'collectedAt': now()
        }, ensure_ascii=False, indent=1), encoding='utf-8')
        set_status('done', f'人工采集完成：共解析 {len(all_items)} 篇文章（{since or "最早"}~{until}），等待平台入库/抓取镜像',
                   '', len(terms), len(terms), len(all_items))
    except SystemExit:
        raise
    except Exception as e:
        set_status('error', f'{type(e).__name__}: {e}')
        sys.exit(1)
    finally:
        if cdp is not None:
            cdp.close()
        kill_tree(proc)


if __name__ == '__main__':
    main()
