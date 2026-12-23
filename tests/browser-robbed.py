#!/usr/bin/env python3
"""python3 tests/browser-robbed.py [--shots DIR] : "Most robbed" on Standings, checked against results.json by hand-rolled Python.

Needs the feed branch locally (git fetch --depth=1 origin feed:feed). Site as of 10 AM ET Wed Dec 23, no game on.
"""
import importlib.util, json, os, re, sys
from datetime import datetime
HERE = os.path.dirname(os.path.abspath(__file__)); ARGS = sys.argv[:]; sys.argv = sys.argv[:1]
spec = importlib.util.spec_from_file_location('bp', os.path.join(HERE, 'browser-polling.py')); bp = importlib.util.module_from_spec(spec); spec.loader.exec_module(bp)
from playwright.sync_api import sync_playwright
SHOTS = ARGS[ARGS.index('--shots') + 1] if '--shots' in ARGS else None
LAST = '2026-12-22'
FULL = json.load(open(os.path.join(bp.ROOT, 'results.json'))); BR = json.load(open(os.path.join(bp.ROOT, 'bracket.json'))); POOL = json.load(open(os.path.join(bp.ROOT, 'pool.json')))
DATE = {s['id']: s['date'] for s in BR['slots']}; ROUND = {s['id']: s['round'] for s in BR['slots']}
RES = {k: v for k, v in FULL.items() if k == '_note' or DATE.get(k, '9') <= LAST}
NAME = {p['id']: p['name'] for p in POOL['players']}
fails, n = [], 0
def ok(c, m):
    global n
    if c: n += 1
    else: fails.append(m); print('FAIL', m)
def board(url):
    m = re.search(r'dates=(\d{8})', url); d = m.group(1) if m else '20261223'
    t = os.popen(f'git -C {bp.ROOT} show feed:scoreboard/{d}.json 2>/dev/null').read()
    return t if t.strip().startswith('{') else '{"events":[]}'
httpd = bp.serve(); PORT = httpd.server_address[1]
def page(br, w, h, me='peyton', dark=False, res=None):
    pg = br.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2 if w < 600 else 1, color_scheme='dark' if dark else 'light').new_page(); pg.errs = []
    pg.add_init_script("localStorage.setItem('sq-revealed-b085b0c84ed4','1');" + (f"localStorage.setItem('sq-me','{me}');" if me else ''))
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    pg.route('https://site.api.espn.com/**', lambda r: r.fulfill(status=200, content_type='application/json', body=board(r.request.url)) if '/scoreboard' in r.request.url else r.fulfill(status=404, body='{}'))
    pg.route('https://api.drand.sh/**', lambda r: r.fulfill(status=404, body='{}')); pg.route('https://fonts.googleapis.com/**', lambda r: r.fulfill(status=404, body=''))
    pg.route(lambda u: '/results.json' in u, lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(RES if res is None else res)))
    pg.clock.install(time=datetime(2026, 12, 23, 10, 0, tzinfo=bp.ET)); return pg
def go(pg, h, secs=20):
    pg.goto(f'http://127.0.0.1:{PORT}/index.html?hooks=1{h}')
    for _ in range(secs): bp.advance(pg, 1000, 1000)
with sync_playwright() as p:
    br = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    pg = page(br, 390, 844); go(pg, '#/standings')
    own = pg.evaluate('Object.fromEntries(__sq.S.payouts.map(p => [p.slot + p.moment, p.owner]))')
    # the same list, straight from results.json
    exp = [(pid, pk[1] * POOL['points'][str(ROUND[s])][mi], pk[1], s, m) for s, r in RES.items() if s != '_note' for mi, m in enumerate(['Q1', 'HALF', 'Q3', 'FINAL']) for pk in r.get('peaks', {}).get(m, []) for pid in [pk[0]] if own[s + m] != pid and .5 < pk[1] < .995]
    exp.sort(key=lambda x: (-x[1], -x[2]))
    got = pg.evaluate('__sq.robbed().top.map(c => [c.id, c.p, c.g.slot.id, c.m])')
    ok([(a[0], a[3], a[4]) for a in exp] == [(g[0], g[2], g[3]) for g in got], 'the list matches results.json')
    ok(all(own[g[2] + g[3]] != g[0] for g in got), 'nobody is robbed of a payout they won')
    ok(all(.5 < g[1] < .995 for g in got), 'every robbery was better than even and none says 100%')
    cnt = {}
    for g in got: cnt[g[0]] = cnt.get(g[0], 0) + 1
    ok({w['id']: w['n'] for w in pg.evaluate('__sq.robbed().who')} == cnt, 'counts match')
    ok(len(pg.query_selector_all('.mr-top li')) == 5, 'five robberies shown')
    first = pg.inner_text('.mr-top li'); ok(NAME[exp[0][0]] in first and f'{round(exp[0][2] * 100)}%' in first, f'top robbery: {first!r}')
    txt = pg.inner_text('#robbed'); ok('point' not in txt.lower() and not re.search(r'\$\d+\.\d', txt), 'whole dollars only')
    ok(pg.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'no sideways scroll at 390')
    ok(pg.query_selector('.mr-who li.me') is not None, 'your row is always shown')
    if SHOTS: os.makedirs(SHOTS, exist_ok=True); pg.query_selector('#robbed').screenshot(path=f'{SHOTS}/robbed-390.png')
    pg.click('[data-act="mr-all"]'); ok(len(pg.query_selector_all('.mr-who li:not(.mr-hd)')) == len(cnt), 'Show all lists everyone robbed')
    h0 = pg.evaluate("window.__m = 0; new MutationObserver(r => { if (r.some(x => !(x.target.closest && x.target.closest('.status')))) window.__m++; }).observe(document.body, {childList: true, subtree: true})")
    for _ in range(20): bp.advance(pg, 1000, 1000)
    ok(pg.evaluate('window.__m') == 0, f"the page stays still when nothing changes ({pg.evaluate('window.__m')} redraws)")
    ok(pg.query_selector('[data-act="mr-all"]').get_attribute('aria-expanded') == 'true', 'Show all stays open')
    pg.click('[data-act="mr-all"]'); ok(len(pg.query_selector_all('.mr-who li:not(.mr-hd)')) < len(cnt), 'Show fewer folds it')
    ok(not pg.errs, f'no page errors {pg.errs}')
    for who in ('brett', 'kevin'):
        go(pg, f'#/me/{who}', 8); t = pg.inner_text('.ccalls'); ok('100%' not in t, f'{who}: no 100% that lost on the closest calls: {t!r}')
    for w, h, dark in ((320, 700, False), (1280, 900, False), (390, 844, True)):
        pg = page(br, w, h, dark=dark); go(pg, '#/standings'); ok(pg.query_selector('#robbed') and pg.evaluate('document.documentElement.scrollWidth <= innerWidth') and not pg.errs, f'{w}px dark={dark}')
        if SHOTS: pg.query_selector('#robbed').screenshot(path=f"{SHOTS}/robbed-{w}{'-dark' if dark else ''}.png")
    pg = page(br, 390, 844, me=None); go(pg, '#/standings', 8); ok(pg.query_selector('#robbed') and not pg.query_selector('#robbed li.me'), 'works with nobody picked')
    pg = page(br, 390, 844, res={k: ({kk: vv for kk, vv in v.items() if kk != 'peaks'} if isinstance(v, dict) else v) for k, v in RES.items()}); go(pg, '#/standings', 8); ok(not pg.query_selector('#robbed') and not pg.errs, 'no near-miss data: no section, no error')
    br.close()
print(f'{n} ok, {len(fails)} failed'); sys.exit(bool(fails))
