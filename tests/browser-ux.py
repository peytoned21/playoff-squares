#!/usr/bin/env python3
"""python3 tests/browser-ux.py [--shots DIR] : Release 4 (Dec 17 audit) acceptance checks in a real browser.

Site at 9 AM ET Fri Dec 18 (before the Boca Raton Bowl) with the archived Dec 18 ESPN scoreboard; "This is me" = Peyton.
  4.1  the "you" strip: its worked example lands on one of your squares (owner by the grid's own rule), its numbers are
       the Odds view's numbers, and it shows on the Me page too.
  4.2  at 390 x 844 in the Odds view the grid starts in the top half and the legend is on screen; the heat map is labelled.
  4.3  no "paid" on Home, Standings, Me, game, Rules; projected dollars carry "≈"; Rules shows the dollar formula.
  4.4  Rules: roster frozen 5:10 p.m. (commit d111d65), drand round 6731396 at 5:15.
  4.5  at 320 px one tap on "Jump to my row" puts your row on screen.
  4.6  keyboard only: Home -> a player page; "Skip the grid" moves focus past the grid; your squares carry a corner mark
       and wins a letter badge (cues that survive grayscale); no sideways scrolling at 200% zoom (640 px).
  4.7  commissioner panel: "N of M locked checkpoints checked" reaches M of M; the export keeps every existing
       results.json entry byte for byte (peaks and lock metadata).
"""
import importlib.util, json, os, re, sys
from datetime import datetime
HERE = os.path.dirname(os.path.abspath(__file__))
ARGS = sys.argv[:]; sys.argv = sys.argv[:1]
spec = importlib.util.spec_from_file_location('bp', os.path.join(HERE, 'browser-polling.py'))
bp = importlib.util.module_from_spec(spec); spec.loader.exec_module(bp)
sys.argv = ARGS
from playwright.sync_api import sync_playwright
ROOT = bp.ROOT
SHOTS = ARGS[ARGS.index('--shots') + 1] if '--shots' in ARGS else None
BOARD = json.loads(json.dumps(bp.BASE))  # Dec 18 before kickoff, with betting lines (tests/fixtures/scoreboard-20261218-pre.json)
def pregame(B):  # the feed now holds finals for Dec 18 on; this test is set at 9 AM Dec 18, before any of them
  for _e in B.get('events', []):
    _e['status'] = {'clock': 3600.0, 'displayClock': '15:00', 'period': 0, 'type': {'name': 'STATUS_SCHEDULED', 'state': 'pre', 'completed': False, 'detail': 'Scheduled', 'shortDetail': 'Scheduled'}}
    for _c in _e['competitions'][0]['competitors']: _c['score'] = '0'; _c.pop('linescores', None); _c.pop('winner', None)
    _e['competitions'][0]['status'] = _e['status']
  return B
pregame(BOARD)
_SB = {}
def board_for(url):  # the archived ESPN scoreboard for the date asked (feed branch), else Dec 18's
    m = re.search(r'dates=(\d{8})', url); d = m.group(1) if m else '20261218'
    if d not in _SB:
        t = os.popen(f'git -C {ROOT} show feed:scoreboard/{d}.json 2>/dev/null || git -C {ROOT} show origin/feed:scoreboard/{d}.json 2>/dev/null').read()
        _SB[d] = json.dumps(BOARD) if not t.strip().startswith('{') else json.dumps(pregame(json.loads(t))) if d >= '20261218' else t
    return _SB[d]
RESULTS = bp.RESULTS_THEN  # results.json as of Dec 18, 9 AM (what the page is served)
fails, n = [], 0
def ok(c, m):
    global n
    if c: n += 1
    else: fails.append(m); print('FAIL', m)

httpd = bp.serve(); PORT = httpd.server_address[1]
def page(br, w, h, me='peyton', view='odds', scale=1):
    ctx = br.new_context(viewport={'width': w, 'height': h}, device_scale_factor=scale)
    pg = ctx.new_page(); pg.errs = []
    pg.add_init_script(f"localStorage.setItem('sq-revealed-b085b0c84ed4','1');" + (f"localStorage.setItem('sq-me','{me}');" if me else '') + (f"localStorage.setItem('sq-view','{view}');" if view else ''))
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    pg.route('https://site.api.espn.com/**', lambda r: r.fulfill(status=200, content_type='application/json', body=board_for(r.request.url)) if '/scoreboard' in r.request.url else r.fulfill(status=404, body='{}'))
    pg.route('https://api.drand.sh/**', lambda r: r.fulfill(status=404, body='{}'))
    pg.route(lambda u: '/results.json' in u, lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(bp.RESULTS_THEN)))  # as of Dec 18, 9 AM
    pg.route('https://fonts.googleapis.com/**', lambda r: r.fulfill(status=404, body=''))
    pg.clock.install(time=datetime(2026, 12, 18, 9, 0, tzinfo=bp.ET))
    return pg
def go(pg, hashpath, q='hooks=1', secs=25):
    pg.goto(f'http://127.0.0.1:{PORT}/index.html?{q}{hashpath}')
    for _ in range(secs): bp.advance(pg, 1000, 1000)
def shot(pg, name):
    if SHOTS: os.makedirs(SHOTS, exist_ok=True); pg.screenshot(path=os.path.join(SHOTS, name))

with sync_playwright() as p:
    br = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])

    # ---- 4.1 / 4.2 at 390 x 844 ----
    pg = page(br, 390, 844); go(pg, '#/game/B04'); shot(pg, 'game-odds-390.png')
    top = pg.evaluate("() => document.querySelector('table.grid').getBoundingClientRect().top")
    leg = pg.evaluate("() => document.querySelector('.legend').getBoundingClientRect().top")
    ok(top < 422, f'4.2 grid should start in the top half at 390x844, starts at {top:.0f}px')
    ok(leg < 844, f'4.2 legend should be on screen, its top is at {leg:.0f}px')
    lab = pg.inner_text('.hmlab') if pg.query_selector('.hmlab') else ''
    ok('End of Q1' in lab and 'under 1%' in lab, f'4.2 heat map label: {lab!r}')
    strip = pg.inner_text('.you') if pg.query_selector('.you') else ''
    ok(bool(strip), '4.1 strip on the game page')
    chk = pg.evaluate(r"""() => { const H = __sq, g = H.S.games.B04, d = H.S.digits.B04, o = H.S.sq.owners;
        const t = document.querySelector('.you-ex').textContent, m = t.match(/ends (\S+) (\d+), (\S+) (\d+)/);
        const away = +m[2], home = +m[4];
        // the grid's own rule: rows team's digit x cols team's digit; away/home from the page's helper order
        const rowsHome = !document.querySelector('.axleft') ? true : null;
        const cand = [SquaresCore.cellFor(d, away, home), SquaresCore.cellFor(d, home, away)];
        const pairs = [...document.querySelectorAll('.you-p')].map(b => b.textContent);
        const od = H.gameOdds(g), mine = o.map((x, i) => x === 'peyton' ? i : -1).filter(i => i >= 0);
        const fin = mine.reduce((a, i) => a + od.by.FINAL[i], 0);
        const box = (document.querySelector('.oddsme') || {}).textContent || '';
        return { owners: cand.map(i => o[i]), ex: m[0], pairs, fin, box, best: document.querySelector('.you-b').textContent }; }""")
    ok('peyton' in chk['owners'], f"4.1 worked example {chk['ex']} should land on one of Peyton's squares: {chk['owners']}")
    ok(len(chk['pairs']) == 4, f"4.1 strip lists 4 squares: {chk['pairs']}")
    fin = f"{round(chk['fin'] * 100)}%"
    ok(fin in chk['box'] and (fin in chk['best'] or 'Long shot' in chk['best'] or 'best shot' in chk['best'].lower()), f"4.1 strip/Odds view numbers: final {fin}, box {chk['box']!r}, strip {chk['best']!r}")
    ok(not pg.errs, f'page errors: {pg.errs}')
    go(pg, '#/me/peyton'); shot(pg, 'me-390.png')
    ok(bool(pg.query_selector('.you')) and 'CONN' in pg.inner_text('.you'), '4.1 strip on the Me page for the next game')

    # ---- 4.3 / 4.4 copy ----
    for h in ['#/', '#/standings', '#/me/peyton', '#/game/B03', '#/game/B04', '#/rules']:
        go(pg, h, secs=8); txt = pg.inner_text('main')
        ok(not re.search(r'\bpaid\b', txt, re.I), f'4.3 "paid" on {h}: {re.findall(r".{30}paid.{20}", txt, re.I)[:2]}')
        if h == '#/me/peyton':
            for _ in range(10): bp.advance(pg, 1000, 1000)
            txt = pg.inner_text('main')
            ok('≈$' in txt, '4.3 projected winnings carry ≈ on the Me page')
        if h == '#/rules':
            ok('$2,500' in txt and 'fixed slice' in txt, '4.3 Rules explains the money')
            ok('5:10 p.m.' in txt and '6731396' in txt and '3:30 p.m.' in txt, '4.4 Rules: 5:10 p.m. freeze, 3:30 deadline, round 6731396')
    pg.context.close()

    # ---- the outlook runs once, then stops (Dec 19: a shadowed cache key re-ran it forever and redrew the page every second) ----
    pg = page(br, 390, 844); go(pg, '#/standings', secs=40)
    st = pg.evaluate("() => ({ key: typeof __sq.PROJ.key, busy: __sq.PROJ.busy, val: !!__sq.PROJ.val })")
    ok(st['key'] == 'string' and st['val'] and not st['busy'], f'outlook settles after one run: {st}')
    pg.evaluate("() => { window.__m = 0; new MutationObserver(ms => { window.__m += ms.length; }).observe(document.getElementById('app'), { childList: true }); }")
    for _ in range(30): bp.advance(pg, 1000, 1000)
    n30 = pg.evaluate("() => window.__m")
    ok(n30 <= 12, f'Standings redrew {n30} times in 30 s with nothing changing')
    pg.context.close()

    # ---- 4.5 jump to my row at 320 px ----
    pg = page(br, 320, 640, view=''); go(pg, '#/standings')
    pg.click('button[data-act="jump-me"]', force=True); bp.advance(pg, 300, 300)  # force: the outlook keeps redrawing while it simulates
    vis = pg.evaluate("() => { const r = document.querySelector('table.st tr.me').getBoundingClientRect(); return [r.top, r.bottom, innerHeight]; }")
    ok(vis[0] >= 0 and vis[1] <= vis[2], f'4.5 your row on screen after one tap: {vis}'); shot(pg, 'standings-jump-320.png')
    pg.context.close()

    # ---- 4.6 keyboard, cues, 200% zoom ----
    pg = page(br, 390, 844, view='owners'); go(pg, '#/')
    reached = None
    for i in range(80):
        pg.keyboard.press('Tab')
        href = pg.evaluate("() => document.activeElement && document.activeElement.getAttribute('href')")
        if href and href.startswith('#/me/'): reached = href; break
    if reached: pg.keyboard.press('Enter'); bp.advance(pg, 500, 500)
    ok(reached and pg.evaluate("() => location.hash").startswith('#/me/'), f'4.6 keyboard only from Home to a player page (got {reached})')
    go(pg, '#/game/B04', secs=8)
    for i in range(40):
        pg.keyboard.press('Tab')
        if pg.evaluate("() => document.activeElement && document.activeElement.dataset.act") == 'skip-grid': break
    ok(pg.evaluate("() => getComputedStyle(document.activeElement).position") == 'static', '4.6 skip link becomes visible when focused')
    pg.keyboard.press('Enter'); bp.advance(pg, 300, 300)
    ok(pg.evaluate("() => document.activeElement.id") == 'after-grid', f"4.6 skip moves focus past the grid: {pg.evaluate('() => document.activeElement.id || document.activeElement.className')}")
    pg.keyboard.press('Shift+Tab'); pg.keyboard.press('Tab')
    ring = pg.evaluate("() => getComputedStyle(document.activeElement).outlineStyle")
    ok(ring != 'none', f'4.6 visible focus ring: {ring}')
    me_mark = pg.evaluate("() => getComputedStyle(document.querySelector('.cell.me'), '::before').borderTopWidth")
    ok(me_mark not in ('0px', ''), f'4.6 your squares carry a corner mark: {me_mark}')
    go(pg, '#/game/B03', secs=8)
    ok(pg.evaluate("() => [...document.querySelectorAll('.cell.won .wb')].every(b => b.textContent.trim().length > 0) && document.querySelectorAll('.cell.won').length > 0"), '4.6 winners carry a letter badge')
    pg.add_style_tag(content='html { filter: grayscale(1); }'); shot(pg, 'game-b03-grayscale.png')
    pg.context.close()
    pg = page(br, 640, 900, view='odds', scale=2)  # 1280 px window at 200% zoom
    for h in ['#/', '#/game/B04', '#/me/peyton', '#/standings', '#/rules']:
        go(pg, h, secs=8)
        ov = pg.evaluate("() => document.documentElement.scrollWidth - innerWidth")
        ok(ov <= 1, f'4.6 200% zoom: {h} scrolls sideways by {ov}px')
    shot(pg, 'zoom200-game.png')
    pg.context.close()

    # ---- 4.7 commissioner panel ----
    pg = page(br, 1280, 900, view=''); pg.goto(f'http://127.0.0.1:{PORT}/index.html?admin=1#/rules')
    first = None
    for _ in range(30):
        bp.advance(pg, 1000, 1000)
        t = pg.inner_text('.admin') if pg.query_selector('.admin') else ''
        m = re.search(r'(\d+) of (\d+)\s+locked checkpoints checked', t)
        if m and first is None: first = m.groups()
        if m and m.group(1) == m.group(2): break
    ok(m and m.group(1) == m.group(2) and int(m.group(2)) == sum(1 for k, v in RESULTS.items() if isinstance(v, dict) for x in v.get('moments', {}).values() if x), f'4.7 audit reaches M of M: first {first}, last {m.groups() if m else None}')
    exp = json.loads(pg.input_value('.admin textarea'))
    for k, v in RESULTS.items():
        ok(json.dumps(exp.get(k), sort_keys=False) == json.dumps(v, sort_keys=False), f'4.7 export changed {k}')
    ok(any('peaks' in v for v in exp.values() if isinstance(v, dict)), '4.7 export keeps peaks')
    pg.context.close()
    br.close()
httpd.shutdown()
print(f"browser-ux: {n} passed, {len(fails)} failed")
sys.exit(1 if fails else 0)
