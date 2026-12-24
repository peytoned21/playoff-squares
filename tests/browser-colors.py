#!/usr/bin/env python3
"""python3 tests/browser-colors.py [--shots DIR] : leader colors and the gold "your square is winning" frame, on the made-up demo."""
import importlib.util, json, os, re, sys, itertools
from datetime import datetime
HERE = os.path.dirname(os.path.abspath(__file__)); ARGS = sys.argv[:]; sys.argv = sys.argv[:1]
spec = importlib.util.spec_from_file_location('bp', os.path.join(HERE, 'browser-polling.py')); bp = importlib.util.module_from_spec(spec); spec.loader.exec_module(bp)
from playwright.sync_api import sync_playwright
SHOTS = ARGS[ARGS.index('--shots') + 1] if '--shots' in ARGS else None
httpd = bp.serve(); PORT = httpd.server_address[1]; n, fails = 0, []
def ok(c, m):
    global n
    if c: n += 1
    else: fails.append(m); print('FAIL', m)
def page(br, w=390, h=844, scheme='light', now=datetime(2026, 12, 24, 13, 0, tzinfo=bp.ET)):
    ctx = br.new_context(viewport={'width': w, 'height': h}, color_scheme=scheme, device_scale_factor=2 if w < 600 else 1); pg = ctx.new_page(); pg.errs = []
    pg.add_init_script("localStorage.setItem('sq-revealed-b085b0c84ed4','1')")
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    for u in ('https://site.api.espn.com/**', 'https://api.drand.sh/**', 'https://fonts.googleapis.com/**'): pg.route(u, lambda r: r.fulfill(status=404, body='{}'))
    pg.clock.install(time=now); return pg
def adv(pg, s):
    for _ in range(s): bp.advance(pg, 1000, 1000)
DEMO = 'hooks=1&colors=1&replay=demo/colors.json&speed=10&me=peyton'
def shot(pg, name):
    if SHOTS: os.makedirs(SHOTS, exist_ok=True); pg.screenshot(path=os.path.join(SHOTS, name))
CARDS = "() => [...document.querySelectorAll('.rn.live')].map(e => ({id: e.getAttribute('href').split('/').pop(), cls: e.className, t: e.innerText, css: e.querySelector('.tst-bar') && [...e.querySelectorAll('.tst-bar > i')].map(x => x.getAttribute('style')).join()}))"
with sync_playwright() as p:
    br = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    pg = page(br); pg.goto(f'http://127.0.0.1:{PORT}/index.html?{DEMO}'); adv(pg, 5)
    seen = []
    for i in range(7):
        cs = {c['id']: c for c in pg.evaluate(CARDS)}; seen.append((list(cs), cs, pg.inner_text('.lsum') if pg.query_selector('.lsum') else '')); shot(pg, f'step{i+1}.png')
        ok(pg.evaluate('document.documentElement.scrollWidth <= innerWidth'), f'sideways scroll, step {i+1}')
        if i < 6: adv(pg, 10)
    s = [x[1] for x in seen]
    ok('f84c1e' in (s[0]['B17']['css'] or ''), 'Virginia leads: orange'); ok(s[0]['B19']['css'].count('background') == 2, 'UNC-ILL tied: half and half')
    ok('ffffff' in s[0]['B18']['css'], 'James Madison: road white')
    ok('yours' not in s[2]['B17']['cls'], 'extra point pending: no gold'); ok('yours' in s[3]['B17']['cls'], '28-17 Virginia is Peyton\'s: gold')
    ok('likely' not in s[3]['B17']['cls'], 'under 50%: outline only'); ok('winning 1 of 3' in seen[3][2], f'summary: {seen[3][2]}'); ok('winning 2 of 3' in seen[4][2], f'summary: {seen[4][2]}')
    ok('likely' in s[5]['B17']['cls'] and 'likely' in s[5]['B18']['cls'], f"late: likely {s[5]['B17']['cls']} / {s[5]['B18']['cls']}")
    ok(all(seen[k][0] == seen[0][0] for k in range(6)), f'order steady inside quarters: {[x[0] for x in seen]}')
    ok('B17' not in s[6], 'final game leaves the live cards'); ok(not pg.errs, f'page errors {pg.errs}')
    pr = pg.evaluate("""() => { const {TeamColors: T, ALT, S} = __sq, t = S.bracket.teams, bad = [], tc = n => ({color: t[n].color.toLowerCase(), alt: ALT[n]});
      const po = Object.keys(t).filter(n => t[n].seed), prs = S.bracket.slots.filter(s => s.rows && s.cols).map(s => [s.rows, s.cols].map(x => x.replace(/^\\d+\\s+/, ''))).flatMap(([a, b]) => [[a, b], [b, a]]);
      for (const a of po) for (const b of po) if (a !== b) prs.push([a, b]);
      for (const [h, a] of prs) { const c = T.pair(tc(h), tc(a)); if (T.diff(c.home, c.away) < 20) bad.push([h, a, 'close']); }
      return {n: prs.length, bad}; }""")
    print('pairs checked', pr['n'], pr['bad']); ok(not [b for b in pr['bad'] if b[2] == 'close'], 'every pair tells apart')
    ctx2 = page(br, 390, 844, 'dark'); ctx2.goto(f'http://127.0.0.1:{PORT}/index.html?{DEMO}'); adv(ctx2, 55); shot(ctx2, 'dark.png')
    g = page(br); g.goto(f'http://127.0.0.1:{PORT}/index.html?{DEMO}#/game/B18'); adv(g, 55); shot(g, 'game.png'); ok(g.evaluate("document.querySelector('.board.hue .tst').offsetWidth >= document.querySelector('.board.hue').clientWidth - 1"), 'game strip fills its frame'); g.evaluate('scrollTo(0,700)'); adv(g, 1); shot(g, 'game-sbar.png'); ok(not g.errs, f'game errors {g.errs}')
    d = page(br, 1280, 900); d.goto(f'http://127.0.0.1:{PORT}/index.html?{DEMO}'); adv(d, 45); shot(d, 'desktop.png')
    x = page(br, 320, 700); x.goto(f'http://127.0.0.1:{PORT}/index.html?{DEMO}'); adv(x, 45); ok(x.evaluate('document.documentElement.scrollWidth <= innerWidth'), '320 px'); shot(x, 'w320.png')
    v = page(br); v.goto(f'http://127.0.0.1:{PORT}/index.html?replay=demo/colors.json&speed=10&me=casey'); adv(v, 40)
    ok(v.query_selector('.tst-bar') and v.query_selector('.lsum') and not v.errs, f'open to everyone: no link needed {v.errs}')
    pool = json.load(open(os.path.join(bp.ROOT, 'pool.json'))); pool.pop('colors', None)
    o = page(br); o.route(lambda u: '/pool.json' in u, lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(pool))); o.goto(f'http://127.0.0.1:{PORT}/index.html?replay=demo/colors.json&speed=10&me=peyton'); adv(o, 40)
    ok(not o.query_selector('.tst') and not o.query_selector('.lsum') and o.query_selector('.rn.live .rn-k'), 'flag off: nothing changes')
    br.close()
print(n, 'passed,', len(fails), 'failed'); sys.exit(1 if fails else 0)
