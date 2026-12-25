#!/usr/bin/env python3
"""Browser test of live-score polling (Release 1, Dec 17 audit). Needs Python Playwright and Chrome.

    python3 tests/browser-polling.py [path/to/scoreboard-20261218.json]

Serves the built site locally, fakes ESPN with page.route, and drives a fake clock. Checks that polling
  1. survives a request that hangs (it used to freeze for good),
  2. keeps a lone game polled when it runs past kickoff + 6 h (weather delay),
  3. keeps going after an error thrown while drawing the page,
  4. keeps polling a STATUS_FINAL that ESPN hasn't marked completed, then slows down once it is.
The scoreboard defaults to the feed branch copy for Dec 18 (git show feed:scoreboard/20261218.json).
"""
import copy, http.server, json, os, socketserver, subprocess, sys, threading, time
from datetime import datetime, timedelta, timezone
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EVENT = '401874295'  # R1-G4 BYU (home, rows) vs Indiana, Fri Dec 18 8 PM ET
ET = timezone(timedelta(hours=-5))

def base_board():
    if len(sys.argv) > 1: return json.load(open(sys.argv[1]))
    fx = os.path.join(ROOT, 'tests/fixtures/scoreboard-20261218-pre.json')  # the feed's 10:16 AM Dec 18 copy: pregame, with lines
    if os.path.exists(fx): return json.load(open(fx))
    for ref in ('feed', 'origin/feed', 'feedsnap'):
        r = subprocess.run(['git', '-C', ROOT, 'show', f'{ref}:scoreboard/20261218.json'], capture_output=True, text=True)
        if r.returncode == 0: return json.loads(r.stdout)
    sys.exit('need the Dec 18 scoreboard: pass a path, or fetch the feed branch')

BASE = base_board()
# results.json as it was on Dec 18 (Dec 18's games not locked yet), so the scenarios still have a live game to poll.
def pregame(B):  # a scoreboard reset to before kickoff (the feed now holds finals for Dec 18 on; tests run at 9 AM Dec 18)
    for e in B.get('events', []):
        e['status'] = {'clock': 3600.0, 'displayClock': '15:00', 'period': 0, 'type': {'name': 'STATUS_SCHEDULED', 'state': 'pre', 'completed': False, 'detail': 'Scheduled', 'shortDetail': 'Scheduled'}}
        for c in e['competitions'][0]['competitors']: c['score'] = '0'; c.pop('linescores', None); c.pop('winner', None)
        e['competitions'][0]['status'] = e['status']
    return B
def results_before(day):  # results.json as it stood on the morning of `day` (ET, YYYY-MM-DD): only games of earlier days, so later locks can't change a test
    date = {s['id']: s['date'] for s in json.load(open(os.path.join(ROOT, 'bracket.json')))['slots']}
    return {k: v for k, v in json.load(open(os.path.join(ROOT, 'results.json'))).items() if k not in date or date[k] < day}
RESULTS_THEN = results_before('2026-12-18')

def board(state='in', name='STATUS_IN_PROGRESS', period=4, clock='2:00', completed=False, byu=(7, 7, 3, 7), iu=(3, 7, 7, 3)):
    b = copy.deepcopy(BASE)
    for e in b['events']:
        if e['id'] != EVENT: continue
        e['status'] = {'clock': 120.0, 'displayClock': clock, 'period': period,
                       'type': {'name': name, 'state': state, 'completed': completed, 'detail': name, 'shortDetail': name}}
        for c in e['competitions'][0]['competitors']:
            ls = byu if c['team']['id'] == '252' else iu
            c['linescores'] = [{'value': float(v), 'period': i + 1} for i, v in enumerate(ls)]
            c['score'] = str(sum(ls))
    return b

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

def serve():
    os.chdir(ROOT)
    httpd = socketserver.TCPServer(('127.0.0.1', 0), Quiet)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    return httpd

def run(scenario, start_et, fn):
    with sync_playwright() as p:
        br = p.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
        pg = br.new_page()
        errors, state = [], {'reqs': [], 'mode': 'live', 'hang': 0}
        pg.on('pageerror', lambda e: errors.append(str(e)))
        held = []
        def espn(route):
            if '/scoreboard' not in route.request.url: return route.fulfill(status=404, body='{}')
            state['reqs'].append(pg.evaluate('Date.now()'))
            if state['hang'] > 0:
                state['hang'] -= 1; held.append(route); return  # never answered: the page must give up on it
            route.fulfill(status=200, content_type='application/json', body=json.dumps(state['board']))
        pg.route('https://site.api.espn.com/**', espn)
        pg.route('https://api.drand.sh/**', lambda r: r.fulfill(status=404, body='{}'))
        pg.route(lambda u: '/results.json' in u, lambda r: r.fulfill(status=200, content_type='application/json', body=json.dumps(RESULTS_THEN)))
        pg.clock.install(time=start_et)
        state['board'] = board()
        fn(pg, state, errors)
        br.close()
    print('ok -', scenario)

def advance(pg, ms, step=2_000):
    # Move the page's fake clock in small steps with a little real time between them, so real network replies
    # (served by page.route) arrive before the page's own 15 s fetch deadline fires on the fake clock.
    while ms > 0:
        d = min(step, ms); pg.clock.run_for(d); ms -= d; time.sleep(0.05)

def wait_reqs(pg, state, n, minutes):
    for _ in range(minutes * 30):
        if len(state['reqs']) >= n: return True
        advance(pg, 2_000)
    return len(state['reqs']) >= n

def s1(pg, state, errors):  # hung request
    state['hang'] = 1
    pg.goto(URL); advance(pg, 5_000)
    assert wait_reqs(pg, state, 3, 3), f"polling froze after a hung request ({len(state['reqs'])} requests in 3 min)"

def s2(pg, state, errors):  # lone game live past 6 h
    pg.goto(URL); advance(pg, 5_000)
    n0 = len(state['reqs'])
    advance(pg, 40 * 60_000)  # from 01:50 to 02:30, past kickoff + 6 h (02:00)
    late = [t for t in state['reqs'][n0:] if t > datetime(2026, 12, 19, 2, 5, tzinfo=ET).timestamp() * 1000]
    assert len(late) >= 20, f'only {len(late)} polls after kickoff + 6 h while ESPN still says in progress'
    state['board'] = board(state='post', name='STATUS_FINAL', completed=True)
    advance(pg, 60_000); n1 = len(state['reqs']); advance(pg, 10 * 60_000)
    assert len(state['reqs']) - n1 <= 3, 'kept polling every 30 s after a completed final'

def s3(pg, state, errors):  # an error while drawing
    pg.goto(URL); advance(pg, 5_000)
    pg.evaluate("""() => { const d = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML'); let n = 2;
      Object.defineProperty(Element.prototype, 'innerHTML', { configurable: true, get() { return d.get.call(this); },
        set(v) { if (n > 0 && this.id === 'app') { n--; throw new Error('test: render failed'); } d.set.call(this, v); } }); }""")
    n0 = len(state['reqs'])
    assert wait_reqs(pg, state, n0 + 4, 4), 'polling stopped after an error during render'

def s4(pg, state, errors):  # FINAL but not completed
    state['board'] = board(state='post', name='STATUS_FINAL', completed=False)
    pg.goto(URL); advance(pg, 5_000)
    n0 = len(state['reqs']); advance(pg, 5 * 60_000)
    assert len(state['reqs']) - n0 >= 6, 'stopped polling a final that ESPN has not marked completed'
    txt = pg.inner_text('body')
    state['board'] = board(state='post', name='STATUS_FINAL', completed=True)
    advance(pg, 60_000); n1 = len(state['reqs']); advance(pg, 10 * 60_000)
    assert len(state['reqs']) - n1 <= 3, 'still polling every 30 s after the final completed'
    assert not errors, errors

if __name__ == '__main__':
    httpd = serve()
    URL = f'http://127.0.0.1:{httpd.server_address[1]}/#/game/R1-G4'
    t = lambda h, m, d=18: datetime(2026, 12, d, h, m, tzinfo=ET)
    run('a hung ESPN request is abandoned and polling continues', t(21, 0), s1)
    run('a lone game still in progress past kickoff + 6 h keeps being polled, then stops', t(1, 50, 19), s2)
    run('an error while drawing the page does not stop polling', t(21, 0), s3)
    run('a FINAL not yet completed keeps polling; a completed one slows down', t(23, 30), s4)
    httpd.shutdown()
