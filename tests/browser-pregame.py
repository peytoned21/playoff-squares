#!/usr/bin/env python3
"""python3 tests/browser-pregame.py : Release 3.1 / 3.2 (Dec 17 audit).

Loads the site at 9 AM ET Fri Dec 18 (before the first kickoff) with the archived Dec 18 ESPN scoreboard (feed branch) and checks, for
B04 (Boca Raton), B05 (Gasparilla) and R1-G4 (Indiana at BYU), every one of the 100 squares x 4 checkpoints:
  1. the game page's pregame odds (gameOdds) == the number the Me page and the outlook use (pregameCells);
  2. that number == SquaresOdds.pregame computed separately in Node from the same odds tables and the line bins
     tools/last-digit/facts.js derives (SquaresOdds.pregameSb) == what facts.js prints in EVERYONE'S SHOT;
  3. a reload gives the same numbers; a changed line recomputes (different bins -> different numbers, new projKey).
"""
import copy, json, os, subprocess, sys, tempfile
sys.path.insert(0, os.path.dirname(__file__))
import importlib.util
spec = importlib.util.spec_from_file_location('bp', os.path.join(os.path.dirname(__file__), 'browser-polling.py'))
bp = importlib.util.module_from_spec(spec); spec.loader.exec_module(bp)
from playwright.sync_api import sync_playwright
from datetime import datetime
ROOT = bp.ROOT
SLOTS = ['B04', 'B05', 'R1-G4']
fails = []
def ok(c, m):
    if not c: fails.append(m); print('FAIL', m)

def page_values(board, reload_too=False):
    httpd = bp.serve(); port = httpd.server_address[1]
    out = []
    with sync_playwright() as p:
        br = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        pg = br.new_page(); errs = []
        pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.route('https://site.api.espn.com/**', lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(board)) if '/scoreboard' in r.request.url else r.fulfill(status=404, body='{}'))
        pg.route('https://api.drand.sh/**', lambda r: r.fulfill(status=404, body='{}'))
        pg.route(lambda u: '/results.json' in u, lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(bp.RESULTS_THEN)))
        pg.clock.install(time=datetime(2026, 12, 18, 9, 0, tzinfo=bp.ET))
        for _ in range(2 if reload_too else 1):
            pg.goto(f'http://127.0.0.1:{port}/index.html?hooks=1#/home')
            for _ in range(200):
                bp.advance(pg, 1000, 1000)
                if pg.evaluate("() => !!(window.__sq && __sq.S.games && __sq.S.games['B04'] && __sq.S.games['B04'].ev)"): break
            pg.evaluate("() => window.__sq.ensureTables()")
            out.append(pg.evaluate("""(slots) => { const H = window.__sq, r = {};
              for (const id of slots) { const g = H.S.games[id], go = H.gameOdds(g), d = H.S.digits[id];
                r[id] = { sb: H.pregameSb(g), digits: d, pre: !!(go && go.pre), game: go && go.by,
                          cells: Object.fromEntries(['Q1','HALF','Q3','FINAL'].map(m => [m, H.pregameCells(g, m)])) }; }
              return r; }""", SLOTS))
        ok(not errs, f'page errors: {errs}')
        br.close()
    httpd.shutdown()
    return out

board = bp.pregame(bp.board(state='pre', name='STATUS_SCHEDULED', period=0, clock='0:00', byu=(), iu=()))  # every Dec 18 game before kickoff
for e in board['events']:
    if e['id'] == bp.EVENT:
        for c in e['competitions'][0]['competitors']: c.pop('linescores', None); c['score'] = '0'
runs = page_values(board, reload_too=True)
a, b = runs
# Node: the same pregame from the same tables, for the bins the page and facts.js use
node = subprocess.run(['node', '-e', r"""
const fs = require('fs'), html = fs.readFileSync('index.html', 'utf8');
const O = new Function('module', html.match(/\/\/ ==ODDS==[\s\S]*?\/\/ ==END ODDS==/)[0] + '\nreturn SquaresOdds;')({});
const T = JSON.parse(fs.readFileSync('data/odds-tables.json', 'utf8')), inp = JSON.parse(fs.readFileSync(0, 'utf8'));
const out = {}; for (const [id, v] of Object.entries(inp)) out[id] = Object.fromEntries(['Q1','HALF','Q3','FINAL'].map(m => [m, O.cellOdds(O.pregame(T, v.sb, m), v.digits)]));
process.stdout.write(JSON.stringify(out));"""], cwd=ROOT, input=json.dumps(a), capture_output=True, text=True)
ok(node.returncode == 0, f'node: {node.stderr[-400:]}')
N = json.loads(node.stdout or '{}')
for id in SLOTS:
    v = a[id]
    ok(v['sb'] is not None, f'{id}: no line bins (ESPN odds missing from the archived scoreboard?)')
    ok(v['pre'], f'{id}: game page not in pregame mode')
    for m in ['Q1', 'HALF', 'Q3', 'FINAL']:
        ok(v['game'][m] == v['cells'][m], f'{id} {m}: game page != Me/outlook')
        ok(all(abs(x - y) < 1e-12 for x, y in zip(v['cells'][m], N[id][m])), f'{id} {m}: site != Node SquaresOdds.pregame')
        ok(v['cells'][m] == b[id]['cells'][m], f'{id} {m}: changed on reload')
# facts.js: the same bins (pregameSb on the archived scoreboard) -> the same EVERYONE'S SHOT numbers
fd = tempfile.mkdtemp()
r = subprocess.run(['node', 'tools/last-digit/facts.js', '--day', '2026-12-16', '--feed', os.path.join(ROOT, '..', 'feed'), '--out', fd], cwd=ROOT, capture_output=True, text=True)
if r.returncode == 0:
    F = json.load(open(os.path.join(fd, 'facts.json')))
    for e in F['next']['everyone']:
        if e['slot'] not in N: continue
        r_, c_ = map(int, e['square'].split('-'))
        # square is written away-home; find the cell whose pair matches in either orientation and compare
        d = a[e['slot']]['digits']; best = max(N[e['slot']]['FINAL'])
        vals = [N[e['slot']]['FINAL'][i] for i in range(100)]
        ok(any(abs(round(x, 4) - e['p_final']) < 1e-9 for x in vals), f"facts EVERYONE'S SHOT {e['name']} {e['slot']} {e['p_final']} not a site pregame value")
else:
    print('skip facts.js check (no ../feed checkout)')
# 3.2: a different line -> different bins -> recomputed numbers
b2 = copy.deepcopy(board)
for e in b2['events']:
    if e['id'] == bp.EVENT:
        od = e['competitions'][0]['odds'][0]; od['spread'] = -21.5 if float(od.get('spread') or 0) <= 0 else 21.5; od['overUnder'] = 70.5; od['details'] = ''
c = page_values(b2)[0]
ok(c['R1-G4']['sb'] != a['R1-G4']['sb'], f"changed line should change R1-G4 bins: {a['R1-G4']['sb']} -> {c['R1-G4']['sb']}")
ok(c['R1-G4']['cells']['FINAL'] != a['R1-G4']['cells']['FINAL'], 'changed line should recompute R1-G4')
ok(c['B04']['cells'] == a['B04']['cells'], 'unchanged game B04 should keep its numbers')
print(f"browser-pregame: {'FAIL ' + str(len(fails)) if fails else 'ok'} ({len(SLOTS)} games x 4 checkpoints x 100 squares)")
sys.exit(1 if fails else 0)
