#!/usr/bin/env python3
"""python3 tests/browser-cancelled.py : a game marked cancelled in overrides.json, seen in a real browser (needs Playwright, Chrome).
Fri Dec 18, 9 AM: the Boca Raton Bowl (11 AM) is cancelled. No "undefined", no countdown to it, no numbers for it; and once
every other bowl is final the playoff goes above the bowls."""
import importlib.util, json, os, sys
from datetime import datetime
HERE = os.path.dirname(os.path.abspath(__file__)); sys.argv = sys.argv[:1]
spec = importlib.util.spec_from_file_location('bp', os.path.join(HERE, 'browser-polling.py')); bp = importlib.util.module_from_spec(spec); spec.loader.exec_module(bp)
from playwright.sync_api import sync_playwright
OV = [{'slot': 'B04', 'cancelled': True, 'reason': 'Lightning', 'at': '2026-12-18T08:00'}, {'slot': 'B01', 'moment': 'Q1', 'rows': 7, 'cols': 10, 'reason': 'Checked by hand', 'at': 'x'}]
slots = json.load(open(os.path.join(bp.ROOT, 'bracket.json')))['slots']
late = {**bp.RESULTS_THEN, **{s['id']: {'moments': {'Q1': [7, 0], 'HALF': [7, 3], 'Q3': [14, 3], 'FINAL': [21, 10]}} for s in slots if s['round'] < 2 and s['id'] not in bp.RESULTS_THEN and s['id'] != 'B04'}}
fails, n = [], 0
def ok(c, m):
    global n
    if c: n += 1
    else: fails.append(m); print('FAIL', m)
httpd = bp.serve(); PORT = httpd.server_address[1]; js = lambda r, o: r.fulfill(status=200, content_type='application/json', body=json.dumps(o))
with sync_playwright() as p:
    br = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    def visit(results, when):
        pg = br.new_context(viewport={'width': 390, 'height': 844}).new_page(); pg.errs = []; pg.on('pageerror', lambda e: pg.errs.append(str(e)))
        pg.add_init_script("localStorage.setItem('sq-revealed-b085b0c84ed4','1');localStorage.setItem('sq-me','peyton');")
        pg.route('https://**', lambda r: r.fulfill(status=404, body='')); pg.route('https://site.api.espn.com/**', lambda r: js(r, bp.BASE) if '20261218' in r.request.url else js(r, {'events': []}))
        pg.route(lambda u: '/results.json' in u, lambda r: js(r, results)); pg.route(lambda u: '/overrides.json' in u, lambda r: js(r, OV))
        pg.clock.install(time=when); pg.goto(f'http://127.0.0.1:{PORT}/index.html?hooks=1')
        for _ in range(20): bp.advance(pg, 1000, 1000)
        return pg
    pg = visit(bp.RESULTS_THEN, datetime(2026, 12, 18, 9, 0, tzinfo=bp.ET))
    def go(h):
        pg.evaluate(f"location.hash='{h}'"); [bp.advance(pg, 1000, 1000) for _ in range(3)]; return pg.inner_text('#app')
    home = go('#/'); ok('next kickoff · CONN-FAU' not in home, 'Home does not count down to the cancelled game')
    ok('CONN-FAU' not in pg.inner_text('.yday'), 'Your numbers leaves it out')
    rules = go('#/rules'); ok('undefined' not in rules and 'B04 Game cancelled. Lightning' in rules, 'Rules names the cancellation')
    ok('B01 End of Q1 set by hand to 10-7' in rules, 'a score fix reads away team first, like the rest of the site')
    game = go('#/game/B04'); ok('undefined' not in game and 'Game cancelled: Lightning' in game and 'Cancelled' in game, 'game page says so')
    ok(game.count('Not paid') == 4 and not pg.query_selector('.you'), 'its payouts read Not paid, with no "you win" example')
    ok(not pg.errs, f'no script errors: {pg.errs}')
    pg = visit(late, datetime(2027, 1, 5, 9, 0, tzinfo=bp.ET)); t = pg.inner_text('#app').upper()
    ok(0 < t.find('THE PLAYOFF') < t.find('BOWL SEASON'), 'after the bowls the playoff comes first'); ok('1 CANCELLED' in t, 'its day folds up')
    br.close()
print(f'browser-cancelled: {n} passed, {len(fails)} failed'); os._exit(1 if fails else 0)
