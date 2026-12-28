#!/usr/bin/env python3
"""Browser test of sweat mode (src/sweat.js). Needs Python Playwright, Chrome and the feed branch
(git fetch --depth=1 origin feed:feed). Usage: python3 tests/browser-sweat.py [folder for screenshots]

Replays R1-G3 (Texas Tech-Miami, overtime) as a live game on a bowl slot that has not been played."""
import gzip, http.server, json, os, re, socketserver, subprocess, sys, threading
from datetime import datetime, timedelta
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); os.chdir(ROOT)
OUT = sys.argv[1] if len(sys.argv) > 1 else None
ID, n, fails = '401874298', 0, []
# Results as of Dec 24, so later locks can't change this test. The replay needs a slot that isn't locked: the last such bowl.
DATES = {x['id']: x['date'] for x in json.load(open('bracket.json'))['slots']}
RESULTS = {k: v for k, v in json.load(open('results.json')).items() if k not in DATES or DATES[k] < '2026-12-24'}
SLOT = [x['id'] for x in json.load(open('bracket.json'))['slots'] if x.get('rows') and x['id'].startswith('B') and x['id'] not in RESULTS][-1]
def ok(c, msg):
    global n
    if c: n += 1; print('ok -', msg)
    else: fails.append(msg); print('FAIL', msg)
def feed(p):
    r = subprocess.run(['git', 'show', 'feed:' + p], capture_output=True)
    return r.stdout if r.returncode == 0 else None
class Q(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
    def do_GET(self):
        if self.path.split('?')[0] != '/results.json': return super().do_GET()
        b = json.dumps(RESULTS).encode(); self.send_response(200); self.send_header('Content-Type', 'application/json'); self.send_header('Content-Length', str(len(b))); self.end_headers(); self.wfile.write(b)
class T(socketserver.ThreadingTCPServer): daemon_threads = True
srv = T(('127.0.0.1', 0), Q); threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://127.0.0.1:{srv.server_address[1]}/index.html'
raw = feed(f'raw/{ID}.json.gz')
if not raw: sys.exit('need the feed branch: git fetch --depth=1 origin feed:feed')
plays = [p for d in json.loads(gzip.decompress(raw))['drives']['previous'] for p in d['plays'] if p.get('wallclock')]
def secs(p): m, s = p['clock']['displayValue'].split(':'); return int(m) * 60 + int(s)
def at(per, left): return next(p['wallclock'] for p in plays if p['period']['number'] == per and secs(p) <= left)
SHOT = [0]
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path='/usr/bin/google-chrome', args=['--no-sandbox'])
    errs = []
    def page(url, w=390, h=844, scheme='light'):
        cx = br.new_context(viewport={'width': w, 'height': h}, device_scale_factor=2 if w < 600 else 1, timezone_id='America/New_York', service_workers='block', color_scheme=scheme)
        pg = cx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
        def espn(r):
            u = r.request.url; m = re.search(r'event=(\d+)', u); d = re.search(r'dates=(\d{8})', u)
            x = feed(f'raw/{m[1]}.json.gz') if m else feed(f'scoreboard/{d[1]}.json') if d else None
            if 'espn.com' not in u or not x: return r.fulfill(status=404, body='{}')
            r.fulfill(status=200, content_type='application/json', body=gzip.decompress(x) if m else x)
        pg.route(re.compile('^https://'), espn); pg.add_init_script(f'window.SLOT = {json.dumps(SLOT)}')
        pg.goto(URL + url); pg.wait_for_timeout(3500); return cx, pg
    def live(t, sp=1, me='peyton', flag='&sweat=1', tail=None): tail = tail or f'#/game/{SLOT}'; tail = tail.replace('B08', SLOT); return f'?hooks=1&replay-espn={ID}&as={SLOT}&speed={sp}&me={me}{flag}&from={t}{tail}'
    def shot(pg, name):
        if OUT: os.makedirs(OUT, exist_ok=True); pg.screenshot(path=os.path.join(OUT, name + '.png'), full_page=True)
    def settle(pg): pg.wait_for_function("() => !document.querySelector('.sw-wait')", timeout=30000); pg.wait_for_timeout(1200)
    noscroll = lambda pg: pg.evaluate('document.documentElement.scrollWidth <= innerWidth')
    PCT = "(g, id) => { const {S, gameOdds} = __sq, od = gameOdds(g), by = od && od.by[g.next]; if (!by) return null; const p = by.reduce((a, v, i) => a + (S.sq.owners[i] === id ? v : 0), 0); return p < 0.005 ? '<1%' : Math.round(p * 100) + '%'; }"

    # 1. Early in a quarter: off (unless you are already close), and the address explains itself.
    cx, pg = page(live(at(2, 600)))
    on = pg.evaluate("__sq.swOn(__sq.S.games[SLOT], 'peyton')")
    ok(pg.locator('.sw-go').count() == (1 if on else 0), f'10:00 left in Q2: button only when on ({on})')
    left = pg.evaluate("__sq.swLeft(__sq.S.games[SLOT])"); ok(500 < left <= 600 or left > 900, f'time left before the next payout reads right ({left})')
    cx.close()

    # 2. Last 3:00 of Q2: the button, then the screen; its numbers are the game page's numbers.
    cx, pg = page(live(at(2, 170)))
    ok(pg.locator('.sw-go').count() == 1 and 'sweat is on' in pg.locator('.sw-go').inner_text().lower(), 'last 3:00 of Q2: "Sweat is on" on the game page')
    pg.locator('.sw-go').click(); pg.wait_for_selector('.swv'); settle(pg); shot(pg, 'q2-390')
    ok(pg.locator('header.top').count() == 0 and pg.evaluate("document.documentElement.classList.contains('sw-on')"), 'full screen: no site header')
    rows = pg.evaluate("[...document.querySelectorAll('.sw-row')].map(r => [r.querySelector('.sw-rn').innerText, r.querySelector('.sw-rv').innerText])")
    tot = sum(0.5 if v == '<1%' else int(v.rstrip('%')) for _, v in rows)
    ok(len(rows) >= 3 and 97 <= tot <= 103, f'the race adds up to about 100% ({tot}, {rows})')
    ok(noscroll(pg), 'no sideways scroll at 390')
    fits = pg.evaluate("[...document.querySelectorAll('.sw-chart text')].every(t => { const b = t.getBoundingClientRect(), s = t.ownerSVGElement.getBoundingClientRect(); return b.left >= s.left - 1 && b.right <= s.right + 1; })")
    ok(fits, 'chart labels stay inside the chart')
    # every player's screen builds, and the modes are all reachable
    CHECK = """() => { const {S, viewSweat, gameOdds, C} = __sq, keep = S.me, g = S.games[SLOT], by = gameOdds(g).by[g.next], out = { modes: {}, bad: [] };
      const p = id => by.reduce((a, v, i) => a + (S.sq.owners[i] === id ? v : 0), 0), pc = v => v < 0.005 ? '<1%' : Math.round(v * 100) + '%', lead = S.sq.owners[C.cellFor(S.digits[SLOT], ...g.parsed.live)];
      const cash = id => S.payouts.reduce((a, x) => a + (x.owner === id ? x.points : 0), 0), win = g.pts[C.MOMENTS.indexOf(g.next)], tied = g.next === 'FINAL' && g.parsed.live[0] === g.parsed.live[1];
      for (const q of S.players) { S.me = q.id; const el = document.createElement('div'); el.innerHTML = viewSweat(SLOT); const m = el.firstElementChild.className.replace('swv sw-', ''), say = m + ' ' + q.id + ': '; out.modes[m] = (out.modes[m] || 0) + 1;
        if (/undefined|NaN|null/.test(el.innerText || el.textContent)) out.bad.push(say + 'broken text');
        if (/Pick your name/.test(el.textContent)) out.bad.push(say + 'asked to pick a name already picked');
        if ((q.id === lead && !tied) !== (m === 'ahead')) out.bad.push(say + 'wrong screen for the leader');
        for (const r of el.querySelectorAll('.sw-row')) { const n = r.querySelector('.sw-rn').childNodes[0].textContent.trim(), who = n === 'You' ? q : S.players.find(x => x.name === n); if (who && r.querySelector('.sw-rv').textContent !== pc(p(who.id))) out.bad.push(say + n + ' chance differs from the game odds'); }
        const mine = [...el.querySelectorAll('.sw-row.me')]; if (mine.length > 1 || (p(q.id) > 0.005001 && !mine.length)) out.bad.push(say + 'own row');
        const foe = (el.querySelector('.sw-root-t') || {}).textContent || '', f = S.players.find(x => foe === 'Root against ' + x.name); // checked with plain sums, not the site's standings
        if (f && !(cash(f.id) <= cash(q.id) && cash(f.id) + win >= cash(q.id))) out.bad.push(say + f.name + ' would not pass');
        if (/Nobody in the race/.test(el.textContent)) for (const r of el.querySelectorAll('.sw-row')) { const x = S.players.find(x => x.name === r.querySelector('.sw-rn').childNodes[0].textContent.trim()); if (x && cash(x.id) < cash(q.id) && cash(x.id) + win > cash(q.id)) out.bad.push(say + x.name + ' would pass'); } }
      S.me = ''; out.pool = /sw-pool/.test(viewSweat(SLOT)); S.me = keep; return out; }"""
    res = pg.evaluate(CHECK); ok(not res['bad'] and res['pool'] and sum(res['modes'].values()) == 25, f"all 25 screens: right numbers, right screen, true standings claims ({res['modes']}, {res['bad'][:3]})")
    # a touchdown waiting for its try
    tri = pg.evaluate("""() => { const {S, viewSweat, tryOutcomes} = __sq, g = S.games[SLOT], c = g.ev.competitions[0]; c.situation = Object.assign({}, c.situation, { lastPlay: { text: 'K. Smith 4 Yd Run TOUCHDOWN', team: { id: g.rowsId } } });
      const t = tryOutcomes(g), h = viewSweat(SLOT); return { t: !!t, tries: (h.match(/class="sw-try( me)?"/g) || []).length, head: /The kick (decides it|sets the lead)\\./.test(h), names: t && t.list.map(x => x.owner), back: t && t.list[3].score.join('-') === (g.rowsId === String((c.competitors.find(x => x.homeAway === 'away') || {}).team.id) ? [g.parsed.live[0], g.parsed.live[1] + 2] : [g.parsed.live[1] + 2, g.parsed.live[0]]).join('-') }; }""")
    ok(tri['t'] and tri['tries'] == 4 and tri['head'] and tri['back'], f'try screen: four outcomes, a return is 2 for the defense ({tri})')
    cx.close()

    # 3. Narrow phone, dark phone, and a long shot's screen.
    cx, pg = page(live(at(2, 170), tail='#/game/B08/sweat'), 320, 640, 'dark'); settle(pg); shot(pg, 'q2-320-dark')
    ok(pg.locator('.swv').count() == 1 and noscroll(pg), 'opens straight from its address; no sideways scroll at 320')
    ok(pg.evaluate("getComputedStyle(document.querySelector('.swm')).backgroundColor") == 'rgb(15, 27, 45)', 'always navy')
    cx.close()
    cx, pg = page(live(at(4, 170), tail='#/game/B08/sweat')); settle(pg); shot(pg, 'q4-390')
    res = pg.evaluate(CHECK); ok(not res['bad'], f"late Q4: all 25 screens ({res['modes']}, {res['bad'][:3]})")
    tied = pg.evaluate("(() => { const g = __sq.S.games[SLOT]; return g.next === 'FINAL' && g.parsed.live[0] === g.parsed.live[1]; })()")
    head = pg.locator('.sw-say').inner_text(); ok(('TIED' in head.upper()) == tied, f'tied final ({tied}): nobody is named as holding it ({head!r})'); cx.close()
    # 0:00 on the clock, not final yet (Iowa-Tennessee): who is on it, and that it isn't official.
    raw0, ID0, plays0 = raw, ID, plays; ID = '401874296'; raw = feed(f'raw/{ID}.json.gz')
    plays = [p for d in json.loads(gzip.decompress(raw))['drives']['previous'] for p in d['plays'] if p.get('wallclock')]
    cx, pg = page(live(at(4, 0), tail='#/game/B08/sweat')); pg.wait_for_timeout(1000); txt = pg.locator('.swv').inner_text(); shot(pg, 'zero')
    ok('0:00' in txt and 'Waiting for the official final' in txt and 'Working out' not in txt, f'0:00 before the final: says it is waiting ({txt[:90]!r})'); cx.close(); raw, ID, plays = raw0, ID0, plays0
    cx, pg = page(f'?hooks=1&sweat=1&me=peyton&now=2026-12-24T09:00:00-05:00#/game/{SLOT}/sweat'); txt = pg.locator('.swv').inner_text()
    ok('Final' not in txt and '0' not in txt.split('Sweat mode')[0], f'before kickoff: no score and no "Final" ({txt[:60]!r})'); cx.close()
    # The smallest payouts (a bowl's Q1 and Q3) open it only for people at 15% or better.
    cx, pg = page(live(at(3, 100)))
    q3 = pg.evaluate("""() => { const {S, swOn, gameOdds, SW} = __sq, g = S.games[SLOT], by = gameOdds(g).by.Q3; SW.watch = null; return g.next !== 'Q3' ? null : S.players.filter(q => { const p = by.reduce((a, v, i) => a + (S.sq.owners[i] === q.id ? v : 0), 0); return !!swOn(g, q.id) !== (p >= 0.15); }).map(q => q.id); }""")
    on3 = pg.evaluate("(() => { const {S, swOn} = __sq, g = S.games[SLOT]; return [S.players.filter(q => swOn(g, q.id)).length, !!swOn(g, '')]; })()")
    ok(q3 == [] and 1 <= on3[0] <= 6 and not on3[1], f'last 3:00 of Q3 in a bowl: on only for the {on3[0]} people in it'); cx.close()

    # Made-up states on one paused game: what each person is told must be true (from the Dec 24 review).
    SET = r"""
window.setG = o => { const {S,C}=__sq, g=S.games[SLOT], ev=g.ev, c=ev.competitions[0], T=c.competitors, R=T.find(x=>String(x.team.id)===String(g.rowsId)), K=T.find(x=>x!==R);
 R.score=String(o.r); K.score=String(o.c); if(o.lr) R.linescores=o.lr.map((v,i)=>({period:i+1,value:v})); if(o.lc) K.linescores=o.lc.map((v,i)=>({period:i+1,value:v}));
 ev.status={period:o.per,displayClock:o.clock,type:{name:o.name||'STATUS_IN_PROGRESS',state:o.state||'in',completed:!!o.done}};
 const sit={}; if(o.off){ const off=o.off==='r'?R:K; sit.possession=off.team.id; sit.down=o.down||1; sit.distance=o.dist||10; const ot=o.off==='r'?K:R; sit.possessionText=o.ytg===50?'50':o.ytg<50?ot.team.abbreviation+' '+o.ytg:off.team.abbreviation+' '+(100-o.ytg); sit.shortDownDistanceText='x'; }
 if(o.last) sit.lastPlay=Object.assign({},o.last,o.lastTeam?{team:{id:(o.lastTeam==='r'?R:K).team.id}}:{}); c.situation=sit;
 g.parsed=C.parseEvent(ev,g.rowsId); g.live=g.parsed.state==='in'; g.moments=C.resolveMoments(SLOT,{results:S.results,overrides:S.overrides,parsed:g.parsed}); g.final=g.moments.FINAL?g.moments.FINAL.score:null; g.next=C.nextMoment(g.moments); g.payouts=C.payoutsForGame({slotId:SLOT,round:g.round,digits:S.digits[SLOT],owners:S.sq.owners,moments:g.moments,points:g.pts}); return {next:g.next,live:g.live,mom:Object.fromEntries(Object.entries(g.moments).map(([k,v])=>[k,v&&v.score])),rows:g.rowsName,cols:g.colsName,lead:S.sq.owners[C.cellFor(S.digits[SLOT],o.r,o.c)]}; };
window.see = me => { const {S,viewSweat}=__sq,k=S.me; S.me=me; const h=viewSweat(SLOT); S.me=k; if(h==null) return null; const e=document.createElement('div'); e.innerHTML=h.replace(/<svg[\s\S]*?<\/svg>/g,'[chart]').replace(/<\/(div|p|h1|span)>/g,'$& | '); return e.textContent.replace(/(\s*\|\s*)+/g,' | ').trim(); };
"""
    cx, pg = page(live(at(4, 100), sp=0.0001)); pg.evaluate(SET); TD = {'text': 'J Doe 5 Yd Run TOUCHDOWN'}
    pg.evaluate("window.own = (r, c) => __sq.S.sq.owners[__sq.C.cellFor(__sq.S.digits[SLOT], r, c)]")
    def told(o, who=None):
        r, c = o['r'], o['c']; n = max(4, o.get('per', 4)); o = dict({'per': 4, 'clock': '1:00', 'lr': [7, 7, 7, r - 21] + [0] * (n - 4), 'lc': [7, 7, 3, c - 17] + [0] * (n - 4)}, **o)
        x = pg.evaluate('o => setG(o)', o); return pg.evaluate('w => { __sq.SW.watch = null; return see(w); }', who or x['lead'])
    fg = dict(r=24, c=21, off='c', ytg=20, down=2, dist=8); tie = pg.evaluate('own(24, 24)')
    ok('ties it and forces overtime' in told(fg) and 'hands it to' not in told(fg), 'down 3 in field goal range: a field goal ties it, it does not hand it to anyone')
    x = told(dict(r=24, c=17, off='c', ytg=20, down=2, dist=8, clock='0:40'), tie); ok('touchdown and make the kick' not in x, 'a touchdown that only ties the game is never a root-for')
    x = told(dict(r=24, c=24, per=5, clock='0:00', off='c', ytg=25, down=1, dist=10)); ok('no more scoring' not in x and 'nobody scores' not in x, 'tied overtime: the leader is not told to root for no scoring')
    ok('one stop' not in told(dict(r=24, c=21, off='r', ytg=70, down=4, dist=8)), 'a punt by the team ahead is not "one stop"')
    for per, clk, r, c in ((4, '0:00', 24, 23), (5, '0:00', 31, 30)):
        x = told(dict(r=r, c=c, per=per, clock=clk, last=TD, lastTeam='c')); ok('The kick ties it' in x and 'official final' not in x and 'still gets the ball' not in x, f'period {per}, try pending at 0:00: the try, and a kick that ties')
    pg.evaluate("location.hash = '#/game/' + SLOT + '/sweat'"); pg.wait_for_timeout(1200); L = dict(per=4, r=24, c=21, lr=[7, 7, 7, 3], lc=[7, 7, 3, 4])
    see = lambda **o: pg.evaluate("o => { setG(o); __sq.render(); return document.querySelector('.swv').innerText; }", {**L, **o})
    pg.evaluate("__sq.S.me = own(24, 21)"); see(clock='0:05', off='c', ytg=60, down=3, dist=9)
    x = see(clock='0:00', name='STATUS_FINAL', state='post', done=False); ok('waiting for the official final' in x.lower() and 'you won' not in x.lower(), 'final shown but not official: waits')
    x = see(clock='0:00', name='STATUS_FINAL', state='post', done=True); ok('you won' in x.lower(), 'then the winner sees the win')
    see(per=2, clock='0:05', r=14, c=14, lr=[7, 7], lc=[7, 7], off='c', ytg=60, down=3, dist=9); x = see(clock='0:50', off='c', ytg=60, down=3, dist=9); ok('took it' not in x and 'final' in x.lower(), 'an old ending gives way when the next payout is on')
    cx.close()

    # 4. Overtime.
    ot = next((p['wallclock'] for p in plays if p['period']['number'] > 4), None)
    cx, pg = page(live(ot, tail='#/game/B08/sweat')); pg.wait_for_timeout(1500); shot(pg, 'ot')
    ok(pg.locator('.swv').count() == 1 and pg.locator('.sw-msg').count() == 0, 'overtime: on the whole time'); cx.close()

    # 5. The ending: watch the half run out, then the settled payout, as someone else and as the winner.
    cx, pg = page(live(at(2, 40), sp=20, tail='#/game/B08/sweat'))
    pg.wait_for_selector('.sw-end', timeout=90000); settle(pg); shot(pg, 'end-half')
    END = """() => { const {S} = __sq, g = S.games[SLOT], p = g.payouts.find(x => x.moment === 'HALF'), rank = x => S.standings.rows.find(r => r.id === x).rank; return { owner: p && p.owner, rank: p && rank(p.owner), won: !!document.querySelector('.sw-end.won'), text: document.querySelector('.swv').innerText, settled: !!g.moments.HALF }; }"""
    res = pg.evaluate(END); who = res['owner']
    ok(res['settled'] and res['won'] == (who == 'peyton'), f'ending shows only after the half is settled, and the right result ({res})')
    cw, pw2 = page(live(at(2, 40), sp=20, me=who, tail='#/game/B08/sweat'))
    pw2.wait_for_selector('.sw-end', timeout=90000); settle(pw2); shot(pw2, 'end-won'); r2 = pw2.evaluate(END)
    ok(r2['won'] and 'YOU WON' in r2['text'].upper(), f'the winner sees the win ({who})')
    m = re.search(r'to (\d+)\w\w', r2['text']); ok(not m or int(m[1]) == r2['rank'], f"the new place is the standings' place ({m and m[0]}, {r2['rank']})"); cw.close()
    pg.locator('.sw-btn.ghost').click(); pg.wait_for_selector('.ghead'); ok(not pg.evaluate("document.documentElement.classList.contains('sw-on')"), 'closing returns to the game page')
    cx.close()

    # 6. Not a tester and no link flag: nothing changes.
    pool = json.load(open('pool.json'))
    def with_pool(v, flag):
        q = dict(pool); q.pop('sweat', None)
        if v: q['sweat'] = v
        cx = br.new_context(viewport={'width': 390, 'height': 844}, timezone_id='America/New_York', service_workers='block'); pg = cx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
        def rt(r):
            u = r.request.url; m = re.search(r'event=(\d+)', u)
            if '/pool.json' in u: return r.fulfill(status=200, content_type='application/json', body=json.dumps(q))
            x = feed(f'raw/{m[1]}.json.gz') if m and 'espn.com' in u else None
            if u.startswith('https://') and not x: return r.fulfill(status=404, body='{}')
            if x: return r.fulfill(status=200, content_type='application/json', body=gzip.decompress(x))
            r.continue_()
        pg.route('**/*', rt); pg.add_init_script(f'window.SLOT = {json.dumps(SLOT)}')
        pg.goto(URL + live(at(2, 170), flag=flag, tail='#/game/B08/sweat')); pg.wait_for_timeout(3500); return cx, pg
    cx, pg = with_pool(None, '')
    ok(pg.locator('.swv').count() == 0 and pg.locator('.sw-go').count() == 0 and pg.locator('.ghead').count() == 1, 'testers only (no pool.json setting, no link flag): no button, and the address shows the game page'); cx.close()
    cx, pg = with_pool('off', '&sweat=1'); ok(pg.locator('.swv').count() == 0 and pg.locator('.ghead').count() == 1, 'pool.json "sweat": "off" hides it for everyone, link flag included'); cx.close()
    cx, pg = with_pool('open', ''); ok(pg.locator('.swv').count() == 1, 'pool.json "sweat": "open": on for everyone, no link flag needed'); cx.close()
    # Several games at once (the made-up three-game Saturday): one button per live game that is on, and a way across.
    cx = br.new_context(viewport={'width': 390, 'height': 844}, service_workers='block'); pg = cx.new_page(); pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.route(re.compile('^https://'), lambda r: r.fulfill(status=404, body='{}'))
    pg.goto(URL + '?hooks=1&sweat=1&replay=demo/colors.json&speed=100&me=peyton'); on = []
    for _ in range(14):
        pg.wait_for_timeout(1000); on = pg.evaluate("(() => { const {S, swOn} = __sq; return Object.values(S.games).filter(g => g.live && swOn(g, S.me)).map(g => g.slot.id); })()")
        if len(on) >= 2: pg.locator('[data-act=rp-toggle]').click(); break
    ok(len(on) >= 2 and pg.locator('.sw-go').count() == len(on), f'two games on at once: a button under each ({on})')
    pg.locator('.sw-go').first.click(); pg.wait_for_selector('.swv'); pg.wait_for_timeout(1500); first = pg.evaluate('location.hash'); shot(pg, 'multi')
    ok(pg.locator('.sw-also').count() == len(on) - 1, '"Also on" lists the other game'); pg.locator('.sw-also').first.click(); pg.wait_for_timeout(800)
    ok(pg.evaluate('location.hash') != first and pg.locator('.swv').count() == 1 and pg.locator('.sw-also').count() == len(on) - 1, 'one tap moves to the other game, which links back')
    cx.close()
    cx, pg = page(live(at(2, 170), tail='#/')); ok(pg.locator('.sw-go').count() == 1, 'Home: the button sits under the live card'); shot(pg, 'home'); cx.close()
    ok(not errs, f'no page errors {errs[:3]}')
    br.close()
print(n, 'passed,', len(fails), 'failed'); sys.exit(1 if fails else 0)
