#!/usr/bin/env python3
"""python3 tests/browser-r5.py : Release 5 (Dec 17 audit) checks in a real browser.

  5.1  open a game link, close it, come back to Home: the "while you were away" recap appears once, then not again.
  5.2  a player with no wins (Peyton) sees the next chance first, then the closest call from results.json peaks;
       the card can be dismissed.
  5.3  a touchdown with its try still pending: the live card and game page list miss / kick / two-point outcomes with
       the right owners; at the end of a quarter the payout is still held until the try ends.
  5.4  a corrected payout owner fires one "Correction" toast and no confetti; a normal payout is unchanged.
"""
import copy, importlib.util, json, os, re, sys
from datetime import datetime
HERE = os.path.dirname(os.path.abspath(__file__))
ARGS = sys.argv[:]; sys.argv = sys.argv[:1]
spec = importlib.util.spec_from_file_location('bp', os.path.join(HERE, 'browser-polling.py'))
bp = importlib.util.module_from_spec(spec); spec.loader.exec_module(bp)
sys.argv = ARGS
from playwright.sync_api import sync_playwright
ROOT = bp.ROOT
def feed(d):
    t = os.popen(f'git -C {ROOT} show feed:scoreboard/{d}.json 2>/dev/null || git -C {ROOT} show origin/feed:scoreboard/{d}.json 2>/dev/null').read()
    return json.loads(t) if t.strip().startswith('{') else None
B18 = json.loads(json.dumps(bp.BASE)); RESULTS = bp.RESULTS_THEN  # as of 9 AM Dec 18
fails, n = [], 0
def ok(c, m):
    global n
    if c: n += 1
    else: fails.append(m); print('FAIL', m)

def live_board(period, clock, status, away, home, last_text=None, last_team=None):
    b = copy.deepcopy(B18)
    for e in b['events']:
        if e['id'] == '401874405':
            st = {'clock': 0, 'displayClock': clock, 'period': period, 'type': {'id': '2', 'name': status, 'state': 'in', 'completed': False, 'description': 'In Progress', 'detail': '', 'shortDetail': ''}}
            e['status'] = st; c0 = e['competitions'][0]; c0['status'] = st
            for c in c0['competitors']:
                v = home if c['homeAway'] == 'home' else away
                c['score'] = str(v); c['linescores'] = [{'value': v}] + ([{'value': 0}] if period > 1 else [])
            if last_text: c0['situation'] = {'lastPlay': {'text': last_text, 'team': {'id': last_team}, 'scoreValue': 6}}
    return b

httpd = bp.serve(); PORT = httpd.server_address[1]
def page(br, board, me='peyton', seen=None, t=datetime(2026, 12, 18, 9, 0, tzinfo=bp.ET)):
    ctx = br.new_context(viewport={'width': 390, 'height': 844})
    pg = ctx.new_page(); pg.errs = []
    init = "localStorage.setItem('sq-revealed-b085b0c84ed4','1');" + (f"localStorage.setItem('sq-me','{me}');" if me else '')
    if seen is not None: init += f"if (!sessionStorage.getItem('seeded')) {{ localStorage.setItem('sq-seen', {json.dumps(json.dumps(seen))}); sessionStorage.setItem('seeded','1'); }}"
    pg.add_init_script(init)
    pg.on('pageerror', lambda e: pg.errs.append(str(e)))
    def sb(r):
        m = re.search(r'dates=(\d{8})', r.request.url); d = m.group(1) if m else '20261218'
        body = board if d == '20261218' else ((bp.pregame(feed(d)) if d > '20261218' else feed(d)) if feed(d) else board)
        r.fulfill(status=200, content_type='application/json', body=json.dumps(body))
    def summ(r):  # ESPN game summary (play-by-play) from the feed branch's raw/<event>.json.gz
        m = re.search(r'event=(\d+)', r.request.url)
        raw = os.popen(f'(git -C {ROOT} show feed:raw/{m.group(1)}.json.gz 2>/dev/null || git -C {ROOT} show origin/feed:raw/{m.group(1)}.json.gz 2>/dev/null) | gunzip 2>/dev/null').read() if m else ''
        r.fulfill(status=200 if raw else 404, content_type='application/json', body=raw or '{}')
    pg.route('https://site.api.espn.com/**', lambda r: sb(r) if '/scoreboard' in r.request.url else summ(r) if '/summary' in r.request.url else r.fulfill(status=404, body='{}'))
    pg.route('https://api.drand.sh/**', lambda r: r.fulfill(status=404, body='{}'))
    pg.route(lambda u: '/results.json' in u, lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(RESULTS)))
    pg.route('https://fonts.googleapis.com/**', lambda r: r.fulfill(status=404, body=''))
    pg.clock.install(time=t)
    return pg
def go(pg, h, secs=20):
    pg.goto(f'http://127.0.0.1:{PORT}/index.html?hooks=1{h}')
    for _ in range(secs): bp.advance(pg, 1000, 1000)

with sync_playwright() as p:
    br = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])

    # ---- 5.1 ----
    seen = {'at': 1797370000000, 'keys': ['B01|Q1', 'B01|HALF', 'B01|Q3', 'B01|FINAL', 'B02|Q1', 'B02|HALF', 'B02|Q3', 'B02|FINAL']}  # last visit: before B03
    pg = page(br, B18, seen=seen)
    go(pg, '#/game/B03')                            # opened from a link
    pg.goto(f'http://127.0.0.1:{PORT}/index.html?hooks=1&v=2#/')  # closed, then Home opened later: a fresh load
    for _ in range(12): bp.advance(pg, 1000, 1000)
    c1 = pg.query_selector('section.away')
    ok(c1 and 'B03' not in (c1.inner_text() or '') and '4 payouts' in c1.inner_text(), f"5.1 recap on Home after a game link: {c1.inner_text() if c1 else None!r}")
    pg.reload()
    for _ in range(12): bp.advance(pg, 1000, 1000)
    ok(pg.query_selector('section.rn, .hmain') and not pg.query_selector('section.away'), '5.1 recap does not come back after it has been seen (next visit)')
    ok(not pg.errs, f'page errors {pg.errs}')
    pg.context.close()

    # ---- 5.2 ----
    pg = page(br, B18); go(pg, '#/me/peyton')
    w = pg.query_selector('section.winless')
    txt = w.inner_text() if w else ''
    peaks = [(v, m) for k, r in RESULTS.items() if isinstance(r, dict) for m, lst in (r.get('peaks') or {}).items() for (pid, v, *_rest) in lst if pid == 'peyton']
    best = max(peaks)[0] if peaks else None
    ok(w and txt.index('Next:') < txt.index('Closest call'), f'5.2 next chance first, then closest call: {txt!r}')
    ok(best is not None and f'{round(best * 100)}%' in txt, f"5.2 closest call is Peyton's top peak {best}: {txt!r}")
    ok(not pg.query_selector('.facts') and len(pg.query_selector_all('.you')) == 1, '5.2 one card: no zero tiles, no second strip')
    ok(pg.evaluate("() => [...document.querySelectorAll('nav.tabs a.on')].map(a => a.textContent).join()") == 'Me', '5.2 your own page lights the Me tab')
    pg.evaluate("() => document.querySelector('.winless button[data-act=\"winless-off\"]').click()"); bp.advance(pg, 300, 300)  # a JS click: the page keeps redrawing while the outlook simulates
    ok(pg.query_selector('section.winless') and 'Closest call' not in pg.inner_text('section.winless'), '5.2 the closest call can be hidden; the next-game card stays')
    go(pg, '#/me/john', secs=6)
    ok(pg.evaluate("() => [...document.querySelectorAll('nav.tabs a.on')].map(a => a.textContent).join()") == 'Standings', "5.2 someone else's page lights Standings, not Me")
    ok(not pg.query_selector('button[data-act="set-me"]'), "once you've picked yourself, other players' pages have no one-tap 'This is me' button")
    go(pg, '#/me/shannon', secs=6)
    ok(not pg.query_selector('section.winless'), '5.2 no card for a player who has won')
    pg.context.close()

    # ---- 5.3: TD pending mid-quarter (UConn, away, scores; 6-0) ----
    t_live = datetime(2026, 12, 18, 11, 25, tzinfo=bp.ET)
    b = live_board(1, '6:12', 'STATUS_IN_PROGRESS', 6, 0, 'Joe Fagnano pass complete to X for 20 yds for a TOUCHDOWN', '41')
    pg = page(br, b, t=t_live); go(pg, '#/')
    card = pg.query_selector('.rn.live .tries')
    exp = pg.evaluate("""() => { const H = __sq, g = H.S.games.B04, d = H.S.digits.B04, o = H.S.sq.owners;
        // rows = Florida Atlantic (home), cols = UConn (away); UConn scored: cols + 0/1/2, or the defense returns the try: rows + 2
        return [[0, 6], [0, 7], [0, 8], [2, 6]].map(([r, c]) => H.S.players.find(p => p.id === o[H.C.cellFor(d, r, c)]).name); }""")
    got = [x.inner_text() for x in pg.query_selector_all('.rn.live .try')]
    ok(card and len(got) == 4 and all(e in g_ for e, g_ in zip(exp, got)), f'5.3 live card outcomes {got} vs owners {exp}')
    ok(['6-0', '7-0', '8-0', '6-2'] == [re.search(r'(\d+-\d+)', g_).group(1) for g_ in got], f'5.3 scores away first: {got}')
    go(pg, '#/game/B04', secs=6)
    ok(len(pg.query_selector_all('.gright .try, .gleft .try, .try')) >= 4, '5.3 outcomes on the game page')
    pg.context.close()
    # end of Q1 with the try pending: Q1 not paid yet
    b = live_board(1, '0:00', 'STATUS_END_PERIOD', 6, 0, 'Joe Fagnano pass complete to X for 20 yds for a TOUCHDOWN', '41')
    pg = page(br, b, t=t_live); go(pg, '#/game/B04')
    held = pg.evaluate("() => { const g = __sq.S.games.B04; return { q1: g.moments.Q1, pay: g.payouts.length, pat: !!(g.parsed && g.parsed.pat) }; }")
    ok(held['q1'] is None and held['pay'] == 0 and held['pat'], f'5.3 Q1 held while the try is pending: {held}')
    ok(len(pg.query_selector_all('.try')) == 4, '5.3 outcomes shown at the end of the quarter')
    pg.context.close()

    # ---- finished games keep their play-by-play chart (locked games aren't polled; the chart uses the saved event id) ----
    pg = page(br, B18)
    pg.add_init_script("localStorage.setItem('sq-view','chart')")
    go(pg, '#/game/B03', secs=40)
    info = pg.evaluate("() => { const el = document.querySelector('.pchart'); return { has: !!el, svg: !!(el && el.querySelector('svg')), msg: el && (el.querySelector('.pch-msg') || {}).textContent, ev: !!__sq.S.games.B03.ev }; }")
    ok(info['has'] and info['svg'], f'chart of a finished (locked) game draws: {info}')
    leg = pg.inner_text('.pch-legend') if pg.query_selector('.pch-legend') else ''
    ok(not info['ev'] and 'Bryce' in leg and '7-8' in leg, f"B03 final chart (no scoreboard event loaded) leads with the winner, Bryce on 7-8: {leg!r} {info}")
    tabs = pg.evaluate("() => [...document.querySelectorAll('.pchart .small-tog button')].map(b => b.disabled)")
    ok(tabs == [False, False, False, False], f'all four payout tabs are enabled on a finished game: disabled={tabs}')
    pg.click('.pchart .small-tog button[data-m="Q1"]')
    for _ in range(15): bp.advance(pg, 1000, 1000)
    leg = pg.inner_text('.pch-legend') if pg.query_selector('.pch-legend') else ''
    ok('Jessica' in leg, f'Q1 tab shows its winner Jessica: {leg!r}')
    pg.context.close()

    # ---- 5.4 ----
    pg = page(br, B18); go(pg, '#/')
    res = pg.evaluate("""() => { const F = __sq.FX, list = __sq.S.payouts.map(p => ({ ...p }));
        const toasts = () => document.querySelectorAll('#toasts .toast').length, conf = () => document.querySelectorAll('canvas.confetti').length;
        const t0 = toasts();
        F.track(list);                                   // nothing new: nothing fires
        const t1 = toasts();
        const fixed = list.map((p, i) => i === 0 ? { ...p, owner: 'peyton' } : p);
        F.track(fixed); const t2 = toasts(), c2 = conf(), txt = [...document.querySelectorAll('#toasts .toast')].pop().textContent;
        F.track(fixed); const t3 = toasts();             // same correction again: no second toast
        const extra = fixed.concat([{ ...list[0], slot: 'B04', moment: 'Q1', owner: 'shannon' }]);
        F.track(extra); const t4 = toasts();             // a normal new payout still celebrates
        return { t0, t1, t2, c2, t3, t4, txt }; }""")
    ok(res['t1'] == res['t0'], f'5.4 no toast without a change: {res}')
    ok(res['t2'] == res['t0'] + 1 and res['c2'] == 0 and 'Correction' in res['txt'] and 'Peyton' in res['txt'], f'5.4 one correction toast, no confetti: {res}')
    ok(res['t3'] == res['t2'], f'5.4 a correction fires once: {res}')
    ok(res['t4'] == res['t3'] + 1, f'5.4 normal payout unchanged: {res}')
    pg.context.close()
    br.close()
httpd.shutdown()
print(f'browser-r5: {n} passed, {len(fails)} failed')
sys.exit(1 if fails else 0)
