#!/usr/bin/env python3
"""Browser test of the Dec 21 chart, game-page and standings fixes. Needs Python Playwright, Chrome and the feed branch
(git fetch --depth=1 origin feed:feed). Usage: python3 tests/browser-chart.py [folder for screenshots]

Replays R1-G3 (Texas Tech-Miami, overtime) as a live game on the B08 slot, and opens finished games.
The site is pinned to 9 AM ET Tue Dec 22, before B08 was played: that clock, results.json up to Dec 21, and no scores from Dec 22 on."""
import gzip, http.server, importlib.util, json, os, re, socketserver, subprocess, sys, threading
from datetime import datetime, timedelta
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); os.chdir(ROOT)
OUT = sys.argv[1] if len(sys.argv) > 1 else None
_a, sys.argv = sys.argv, sys.argv[:1]  # browser-polling.py reads argv when loaded
spec = importlib.util.spec_from_file_location('bp', os.path.join(ROOT, 'tests/browser-polling.py')); bp = importlib.util.module_from_spec(spec); spec.loader.exec_module(bp)
sys.argv = _a
RESULTS, NOW = json.dumps(bp.results_before('2026-12-22')), datetime(2026, 12, 22, 9, 0, tzinfo=bp.ET)
ID, n = '401874298', 0
def ok(c, msg):
    global n
    assert c, 'FAIL ' + msg
    n += 1; print('ok -', msg)
def feed(p):
    r = subprocess.run(['git', 'show', 'feed:' + p], capture_output=True)
    return r.stdout if r.returncode == 0 else None
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
class T(socketserver.ThreadingTCPServer): daemon_threads = True
srv = T(('127.0.0.1', 0), Q); threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_address[1]}/index.html'
raw = feed(f'raw/{ID}.json.gz')
if not raw: sys.exit('need the feed branch: git fetch --depth=1 origin feed:feed')
plays = [p for d in json.loads(gzip.decompress(raw))['drives']['previous'] for p in d['plays'] if p.get('wallclock')]
iso = lambda s: datetime.fromisoformat(s.replace('Z', '+00:00'))
def at(per, mins): return next(p['wallclock'] for p in plays if p['period']['number'] == per and int(p['clock']['displayValue'].split(':')[0]) < mins)
half = (max(iso(p['wallclock']) for p in plays if p['period']['number'] == 2) + timedelta(seconds=60)).strftime('%Y-%m-%dT%H:%M:%SZ')
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    errs = []
    def page(url, w=390, h=844, seen=False):
        cx = br.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2 if w < 600 else 1, timezone_id='America/New_York', service_workers='block')
        pg = cx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
        def espn(r):
            u = r.request.url; m = re.search(r'event=(\d+)', u); d = re.search(r'dates=(\d{8})', u)
            x = feed(f'raw/{m[1]}.json.gz') if m else feed(f'scoreboard/{d[1]}.json') if d else None
            if d and x and d[1] >= '20261222': x = json.dumps(bp.pregame(json.loads(x))).encode()
            if 'espn.com' not in u or not x: return r.fulfill(status=404, body='{}')
            r.fulfill(status=200, content_type='application/json', body=gzip.decompress(x) if m else x)
        pg.route(re.compile('^https://'), espn); pg.add_init_script("localStorage.setItem('sq-me','peyton')")
        pg.route(lambda u: '/results.json' in u, lambda r: r.fulfill(status=200, content_type='application/json', body=RESULTS)); pg.clock.install(time=NOW)
        pg.goto(URL + url); pg.wait_for_timeout(2500); return cx, pg
    live = lambda t, sp=1: f'?replay-espn={ID}&as=B08&speed={sp}&from={t}#/game/B08'
    def chart(pg): pg.get_by_role('button', name='Chart', exact=True).click(); pg.wait_for_selector('.pch-svg', timeout=15000); pg.wait_for_timeout(2500)
    def shot(pg, name, sel='.pchart'):
        if OUT: pg.locator(sel).first.screenshot(path=os.path.join(OUT, name + '.png'))
    on = lambda pg: pg.locator('.pchart .seg.on').inner_text()

    cx, pg = page('#/'); ok(pg.locator('#reveal').count() == 0, 'the draw does not open by itself on Home once the season has started')
    pg.goto(URL + '#/rules'); pg.wait_for_timeout(500); pg.locator('[data-act=reveal]').click(); pg.wait_for_selector('#reveal'); ok(True, 'it still plays from Rules'); cx.close()

    cx, pg = page('#/game/R1-G3')
    bad = pg.evaluate('''() => [...document.querySelectorAll('.cell.won')].filter(c => { const b = c.querySelector('.wb').getBoundingClientRect();
      const t = [...c.childNodes].find(x => x.nodeType === 3); const r = document.createRange(); r.selectNode(t); const a = r.getBoundingClientRect();
      return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1.5; }).map(c => c.innerText)''')
    ok(pg.locator('.cell.won .wb').count() == 4 and not bad, f'winner badges stay off the initials on phones {bad}'); shot(pg, 'badges', '.gridwrap'); cx.close()

    cx, pg = page(live(at(3, 5)))
    a = pg.evaluate('''() => { const c = document.querySelector('.cell.lead'), an = c.getAnimations()[0]; an.pause(); an.currentTime = 800; return getComputedStyle(c).outlineColor; }''')
    alpha = float(re.findall(r'[\d.]+', a.split('/')[-1])[-1]) if '/' in a or 'rgba' in a else 1
    ok(0.3 < alpha <= 1, f'the leading ring is still visible at its faintest ({a})'); chart(pg)
    pg.locator('.pchart').scroll_into_view_if_needed(); pg.evaluate("document.querySelector('.pchart').scrollIntoView({block: 'center'})"); pg.wait_for_timeout(300)
    bx = pg.locator('.pch-hit').bounding_box()
    pg.mouse.click(bx['x'] + bx['width'] * .97, bx['y'] + 80); pg.wait_for_timeout(200)
    ok(pg.locator('.pr-now').count() == 0, 'tapping the empty space after the last play stays live')
    pg.mouse.click(bx['x'] + bx['width'] * .2, bx['y'] + 80); pg.wait_for_timeout(200)
    ok(pg.locator('.pr-now').count() == 1, 'tapping an earlier play pins it'); pg.locator('.pr-now').click(); ok(pg.locator('.pr-tag').count() == 1, '"Now" goes back to live')
    pg.locator('.pch-table summary').click(); pg.wait_for_timeout(300)
    th = pg.locator('.pch-table thead th').all_inner_texts(); ok(pg.locator('.pch-table thead').is_visible() and len(th) == 5 and all(re.match(r'\d-\d', x) for x in th[2:]), f'the phone table names its columns {th}')
    hts = pg.evaluate("[...document.querySelectorAll('.pch-table tbody tr')].map(r => r.offsetHeight)"); ok(max(hts) < 90, f'table rows are short on phones (max {max(hts)}px)')
    ok(pg.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'no sideways scroll'); shot(pg, 'table')
    score = pg.locator('.status').inner_text(); pg.evaluate("document.querySelector('.pchart').dataset.old = '1'")
    for _ in range(4): pg.locator('[data-act=rp-faster]').click()
    pg.wait_for_function("!document.querySelector('.pchart').dataset.old", timeout=40000); pg.wait_for_timeout(1500)
    ok(pg.evaluate("document.querySelector('.pch-table').open"), 'an open table stays open when the game moves on')
    pg.locator('.pch-table summary').click(); pg.wait_for_timeout(200); pg.evaluate("document.querySelector('.pchart').dataset.old = '1'")
    pg.wait_for_function("!document.querySelector('.pchart').dataset.old", timeout=40000); ok(not pg.evaluate("document.querySelector('.pch-table').open"), 'a closed one stays closed'); cx.close()

    cx, pg = page(live(half)); chart(pg)
    ok(on(pg) == 'Half' and 'HALF' in pg.locator('.pch-head h3').inner_text().upper(), 'at halftime the chart shows the half that just ended'); shot(pg, 'halftime')
    for _ in range(6): pg.locator('[data-act=rp-faster]').click()
    pg.wait_for_function("document.querySelector('.pchart .seg.on').innerText === 'Q3'", timeout=90000); pg.wait_for_selector('.pch-svg')
    ok('Q3' in pg.locator('.pch-head h3').inner_text(), 'it moves to Q3 by itself once Q3 has a play'); cx.close()

    for w, tag in ((390, 'phone'), (1280, 'wide')):
        cx, pg = page('#/game/R1-G3', w, 900); chart(pg)
        t = pg.locator('.pch-swing').inner_text(); ok('in overtime' in t and 'one play' not in t, f'{tag}: {t}')
        ok(pg.locator('.pch-divide').count() == 1 and 'OT' in pg.locator('.pch-ax').all_inner_texts() + pg.evaluate("[...document.querySelectorAll('.pch-ax')].map(x => x.textContent)"), f'{tag}: overtime has its own stretch')
        hit = pg.evaluate('''() => { const t = [...document.querySelectorAll('.pch-svg text')].map(x => [x.textContent, x.getBoundingClientRect()]), o = [], s = document.querySelector('.pchart').getBoundingClientRect();
          t.forEach(([n, a], i) => { if (a.right > s.right) o.push('OUT ' + n); t.slice(i + 1).forEach(([m, b]) => { if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) o.push(n + ' x ' + m); }); }); return o; }''')
        ok(not hit, f'{tag}: overtime chart labels do not overlap {hit}'); shot(pg, 'ot_' + tag)
        for m in ('Q1', 'Half', 'Q3'):
            pg.locator('.pchart .seg', has_text=re.compile(f'^{m}$')).click(); pg.wait_for_timeout(1500); ok(on(pg) == m and pg.locator('.pch-svg').count() == 1 and pg.locator('.pch-divide').count() == 0, f'{tag}: {m} tab draws')
        cx.close()
    ot = [p['wallclock'] for p in plays if p['period']['number'] == 6][2]
    cx, pg = page(live(ot)); chart(pg); ok(pg.locator('.pch-divide').count() == 1 and pg.locator('.pr-h b').inner_text() == '2OT', 'live overtime: ' + pg.locator('.pr-h').inner_text().replace('\n', ' ')); shot(pg, 'ot_live'); cx.close()
    cx, pg = page('#/game/R1-G1'); chart(pg); ok(pg.locator('.pch-divide').count() == 0, 'a game without overtime keeps the normal axis'); cx.close()
    # ---- second batch: shorter Standings, "you win if", wording, play text ----
    cx, pg = page('#/standings'); pg.wait_for_selector('table.ol tr.rest', state='attached', timeout=60000); pg.wait_for_timeout(500)
    hs = pg.evaluate("[...document.querySelectorAll('table.st:not(.ol) tbody tr')].filter(r => r.offsetHeight).map(r => r.offsetHeight)")
    H = pg.evaluate("document.documentElement.scrollHeight - (document.querySelector('#robbed') || {offsetHeight: 0}).offsetHeight")  # Most robbed came later, on purpose (tests/browser-robbed.py checks it)
    ok(max(hs) <= 60 and H < 3000, f'phone standings: one line per player (max {max(hs)}px), page {H}px'); shot(pg, 'standings', '#app')
    b = pg.locator('.tgl button:visible').first; b.click(); ok(b.get_attribute('aria-expanded') == 'true' and pg.locator('tr.more td[data-l="Best game"]').is_visible(), 'the arrow opens a player\'s details')
    shot(pg, 'row_open', 'table.st'); b.click(); ok(pg.locator('tr.more').count() == 0, 'and closes them')
    seen = lambda: pg.evaluate("[...document.querySelectorAll('table.ol tbody tr')].filter(r => r.offsetHeight).length")
    ok(seen() in (5, 6), f'outlook shows the top 5 plus you ({seen()})'); pg.locator('[data-act=ol-all]').click(); ok(seen() == 25, 'and all 25 on request')
    ok(pg.evaluate('document.documentElement.scrollWidth <= innerWidth'), 'standings: no sideways scroll'); cx.close()
    cx, pg = page('#/standings', 1280, 900); pg.wait_for_selector('table.ol', timeout=60000)
    ok(seen() == 25 and pg.locator('.tgl:visible').count() == 0 and pg.locator('td[data-l="Behind"]').first.is_visible(), 'desktop standings unchanged'); shot(pg, 'standings_wide', '#app'); cx.close()

    cx, pg = page('#/'); pg.wait_for_timeout(1500); ok('Best shot' not in ' '.join(pg.locator('.yd-g').all_inner_texts()), '"Your numbers" cards say each number once')
    if pg.locator('.yday').count(): shot(pg, 'yday', '.yday')
    pg.goto(URL + '#/me/peyton'); pg.wait_for_timeout(2500)
    t = pg.locator('main').inner_text().lower(); ok(t.count('no wins yet') <= 1, 'Me says "No wins yet" at most once'); shot(pg, 'me', '#app'); cx.close()

    late = max(p['wallclock'] for p in plays if p['period']['number'] == 2 and int(p['clock']['displayValue'].split(':')[0]) == 0 and int(p['clock']['displayValue'].split(':')[1]) >= 15)
    cx, pg = page(live(late)); pg.wait_for_selector('.you', timeout=20000); pg.wait_for_timeout(1500)
    y = pg.locator('.you').inner_text(); ok('If the half ends' not in y, 'late in the half, no far-fetched halftime example: ' + ' / '.join(y.split('\n')))
    ok(re.search(r'DEL\s+\d+.*M-OH\s+\d+', pg.locator('.ghead .board .big').inner_text(), re.S), 'the big score names the teams: ' + pg.locator('.ghead .board .big').inner_text()); ok(pg.evaluate("(() => { const [a, b] = ['.board .tst-s', '.board .tst-t'].map(x => document.querySelector(x).getBoundingClientRect()); return b.top < a.bottom && a.top < b.bottom; })()"), 'score and clock share a line on phones'); shot(pg, 'live_top', '#app')
    ok('1, H, 3 or F' in pg.locator('.legend').first.inner_text(), 'the legend matches the badges'); chart(pg)
    ok('the half' in pg.locator('.pch-head h3').inner_text().lower(), 'chart title: ' + pg.locator('.pch-head h3').inner_text()); r = pg.locator('.pr-p').inner_text(); ok(not re.search(r'Shotgun|#\d|\(\d', r), 'readout in plain words: ' + r)
    box = pg.locator('.oddsbox').inner_text(); ok(not re.search(r'Estimate [A-Z-]+ ball', box), 'odds line: ' + box.split('\n')[-1][:70]); shot(pg, 'plain'); cx.close()

    cx, pg = page('#/game/R1-G3', 1280, 900); chart(pg); pg.evaluate("document.querySelector('.pchart').scrollIntoView({block: 'center'})"); pg.locator('.pchart .seg', has_text=re.compile('^Q3$')).click(); pg.wait_for_timeout(1500)
    bx = pg.locator('.pch-hit').bounding_box(); pg.mouse.move(bx['x'] + bx['width'] * .85, bx['y'] + 90); pg.wait_for_timeout(300)
    tip = pg.evaluate("[...document.querySelectorAll('.pch-tip .tt-r')].filter(r => /Bryce/.test(r.innerText)).map(r => getComputedStyle(r.querySelector('i')).backgroundColor)[0]"); leg = pg.evaluate("[...document.querySelectorAll('.pch-legend span')].filter(r => /Bryce/.test(r.innerText)).map(r => getComputedStyle(r.querySelector('i')).backgroundColor)[0]")
    ok(tip and tip == leg, f'the hover box uses the winner\'s gold ({tip})'); cx.close()
    cx, pg = page('#/game/R1-G2'); chart(pg); t = pg.locator('.pch-swing').inner_text(); ok('conversion after the IOWA touchdown' in t, t); cx.close()
    ok(not errs, f'no page errors {errs[:3]}')
print(n, 'chart checks passed')
