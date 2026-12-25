#!/usr/bin/env python3
"""python3 tests/test-lastdigit.py [--feed ../feed]

The Last Digit, Release 2 checks (Dec 17 audit):
  2.4  lock_results.py prints SKIP when the play-by-play disagrees with the line score (the morning task then HOLDS).
  2.6  every peaks_FINAL value is on the lead chart (final_chart) at its own clock, so the chart matches the copy.
  2.7  lint.py's claim check: the archived Dec 15 and Dec 16 issues pass clean; swapped winners, a wrong winning
       square, wrong points or wrong dollars are ERRORs; "was 91% to win" is not a claim.
Fixtures: tests/fixtures/last-digit/ (facts.json from facts.js on the feed branch, and the archived copy.json).
With --feed, facts.js is re-run on the feed checkout for Dec 15 and 16 and the 2.6 check runs on that output too.
"""
import gzip, json, os, re, subprocess, sys, tempfile, copy as cp
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
FIX = os.path.join(ROOT, 'tests/fixtures/last-digit')
LINT = os.path.join(ROOT, 'tools/last-digit/lint.py'); LOCK = os.path.join(ROOT, 'tools/last-digit/lock_results.py')
DAYS = ['2026-12-15', '2026-12-16']
fails, passed = [], 0
def ok(cond, msg):
    global passed
    if cond: passed += 1
    else: fails.append(msg); print('FAIL', msg)
facts = {d: json.load(gzip.open(os.path.join(FIX, f'facts-{d}.json.gz'))) for d in DAYS}
copies = {d: json.load(open(os.path.join(FIX, f'copy-{d}.json'))) for d in DAYS}

def lint(F, C):
    d = tempfile.mkdtemp()
    json.dump(F, open(os.path.join(d, 'facts.json'), 'w')); json.dump(C, open(os.path.join(d, 'copy.json'), 'w'))
    r = subprocess.run([sys.executable, LINT, d], capture_output=True, text=True)
    return r.returncode, [l for l in r.stdout.splitlines() if l.startswith('ERROR')]
def lint_raw(F, C, notes=None):
    d = tempfile.mkdtemp(); os.makedirs(os.path.join(d, 'notes'))
    json.dump(F, open(os.path.join(d, 'facts.json'), 'w')); json.dump(C, open(os.path.join(d, 'copy.json'), 'w'))
    if notes: json.dump(notes, open(os.path.join(d, 'notes', '1.json'), 'w'))
    return subprocess.run([sys.executable, LINT, d], capture_output=True, text=True)
def claims(errs): return [e for e in errs if 'claim' in e]

# ---- the last issue of the season (no next game) lints, and wording copied from the school notes is an ERROR ----
F = cp.deepcopy(facts['2026-12-15']); F['next'] = None
r = lint_raw(F, copies['2026-12-15'])
ok('lint: 0 error(s)' in r.stdout and not r.stderr, f'issue after the title game should lint, got {r.stdout[-200:]}{r.stderr[-300:]}')
note = {'facts': ['The kicker had never made one from beyond forty yards before Tuesday.']}
C = cp.deepcopy(copies['2026-12-15']); C['bullets'][2] += ' ' + note['facts'][0]
r = lint_raw(facts['2026-12-15'], C, note)
ok('copies wording from the recap or school notes' in r.stdout, f'wording copied from notes/ should be an ERROR, got {r.stdout[-300:]}')

# ---- 2.7 claim-level lint ----
for d in DAYS:
    code, errs = lint(facts[d], copies[d])
    if d == '2026-12-16':  # 5.7: the Dec 17 issue said "today" for Friday's games (the audit's example); now an ERROR
        ok(len(errs) == 1 and 'everyone_note' in errs[0] and '2026-12-18' in errs[0], f'{d}: want only the "today" ERROR, got {errs}')
        C = cp.deepcopy(copies[d]); C['everyone_note'] = C['everyone_note'].replace('today', 'on Friday')
        _, e2 = lint(facts[d], C); ok(not e2, f'{d}: naming the day clears it, got {e2}')
    else:
        ok(not errs, f'{d}: archived issue should lint with no ERRORs, got {errs}')

C = cp.deepcopy(copies['2026-12-15'])  # swap the two finals' winners
C['bullets'][0] = C['bullets'][0].replace('**Shannon** won', '**Dustin** won')
C['bullets'][1] = C['bullets'][1].replace('**Dustin** took', '**Shannon** took')
_, e = lint(facts['2026-12-15'], C)
ok(len(claims(e)) == 2 and all('FINAL' in x for x in claims(e)), f'Dec 15 swapped finals: want 2 claim ERRORs, got {e}')

C = cp.deepcopy(copies['2026-12-16'])
C['bullets'][0] = C['bullets'][0].replace('**Bryce** took', '**Nathan** took')
C['bullets'][1] = C['bullets'][1].replace('**Jessica** won', '**Brett** won')
_, e = lint(facts['2026-12-16'], C)
ok(len(claims(e)) == 3, f'Dec 16 swapped winners (final, first quarter, half): want 3 claim ERRORs, got {e}')

C = cp.deepcopy(copies['2026-12-16']); C['bullets'][0] = C['bullets'][0].replace('{7-8!}', '{7-1!}')
_, e = lint(facts['2026-12-16'], C); ok(any('winning square' in x for x in e), f'wrong winning square: want an ERROR, got {e}')
C = cp.deepcopy(copies['2026-12-16']); C['bullets'][0] = C['bullets'][0].replace('24 points', '8 points')
_, e = lint(facts['2026-12-16'], C); ok(any('points for the FINAL' in x for x in e), f'wrong points: want an ERROR, got {e}')
C = cp.deepcopy(copies['2026-12-16']); C['bullets'][0] = C['bullets'][0].replace('$19', '$31')
_, e = lint(facts['2026-12-16'], C); ok(any('$31' in x for x in e), f'wrong dollars: want an ERROR, got {e}')
C = cp.deepcopy(copies['2026-12-16']); C['games'] = {'B03': 'Keith was 46% to win the final at 2:34. Keith would have taken the final on a touchdown.'}
_, e = lint(facts['2026-12-16'], C); ok(not claims(e), f'hypotheticals are not claims, got {e}')
C = cp.deepcopy(copies['2026-12-16']); C['games'] = {'B03': 'The final went to Nathan on a missed kick.'}
_, e = lint(facts['2026-12-16'], C); ok(len(claims(e)) == 1, f'"the final went to Nathan": want 1 claim ERROR, got {e}')

# ---- 2.4 a lock SKIP (play-by-play disagrees with the line score) ----
F = cp.deepcopy(facts['2026-12-16']); F['games'][0]['model_mismatch'] = ['2']
fp = os.path.join(tempfile.mkdtemp(), 'facts.json'); json.dump(F, open(fp, 'w'))
before = open(os.path.join(ROOT, 'results.json')).read()
r = subprocess.run([sys.executable, LOCK, fp], capture_output=True, text=True)  # dry run: never writes
skips = [l for l in r.stdout.splitlines() if l.startswith('SKIP')]
ok(len(skips) == 1 and 'disagrees with the line score' in skips[0], f'mismatch fixture should print one SKIP, got {r.stdout!r}')
ok(open(os.path.join(ROOT, 'results.json')).read() == before, 'dry-run lock must not change results.json')
F2 = facts['2026-12-16']; fp2 = os.path.join(tempfile.mkdtemp(), 'facts.json'); json.dump(F2, open(fp2, 'w'))
r = subprocess.run([sys.executable, LOCK, fp2], capture_output=True, text=True)
ok(not [l for l in r.stdout.splitlines() if l.startswith('SKIP')], f'clean Dec 16 facts should print no SKIP, got {r.stdout!r}')

# ---- audit Dec 19 #1: scoreboard vs game summary must agree, and a game needs a summary, before it locks ----
for label, patch, want in [('source_mismatch', {'source_mismatch': ['Q1: scoreboard 3-9, summary 0-9 (rows-cols)']}, 'disagree'),
                           ('no summary', {'no_pbp': True, 'slot': 'ZZ1'}, 'no ESPN game summary')]:
    F = cp.deepcopy(facts['2026-12-16']); F['games'][0].update(patch)
    for mm in F['games'][0]['moments'].values(): mm['source'] = 'espn'  # as on the morning before the lock
    fp = os.path.join(tempfile.mkdtemp(), 'facts.json'); json.dump(F, open(fp, 'w'))
    r = subprocess.run([sys.executable, LOCK, fp], capture_output=True, text=True)
    sk = [l for l in r.stdout.splitlines() if l.startswith('SKIP')]
    ok(len(sk) == 1 and want in sk[0], f'{label} should print one SKIP ({want!r}), got {r.stdout!r}')

# ---- a chance of 99.5%+ that lost is an ESPN clock glitch and never reaches the email (Dec 23; B08 Q3) ----
if '--feed' in sys.argv:
    _feed = os.path.abspath(sys.argv[sys.argv.index('--feed') + 1])
    if os.path.exists(os.path.join(_feed, 'raw', '401874410.json.gz')) or os.path.exists(os.path.join(_feed, 'scoreboard', '20261222.json')):
        _o = tempfile.mkdtemp()
        subprocess.run(['node', os.path.join(ROOT, 'tools/last-digit/facts.js'), '--day', '2026-12-22', '--feed', _feed, '--out', _o, '--race', '200'], check=True, capture_output=True)
        _F = json.load(open(os.path.join(_o, 'facts.json'))); _g = next(x for x in _F['games'] if x['slot'] == 'B08')
        for _x in _F['games']:
            for _m in ('Q1', 'HALF', 'Q3', 'FINAL'):
                ok(not [q for q in _x.get(f'peaks_{_m}', []) if not q['won'] and q['p'] >= .995], f"{_x['slot']} {_m}: nobody at 100% lost")
        ok(next(q['p'] for q in _g['peaks_Q3'] if q['owner'] == 'Kevin') == .7175, "B08 Q3: Kevin's best real chance is 72%")
        ok(_g.get('odds_glitches') == [{'moment': 'Q3', 'q': 3, 'clock': '0:43'}], 'B08 Q3: the glitch is recorded')

# ---- 2.6 every FINAL peak is on the lead chart ----
def peaks_on_chart(F, tag):
    for g in F['games']:
        for pk in g.get('peaks_FINAL', []):
            hit = [x for x in g.get('final_chart', []) if x['clock'] == pk['clock'] and x['by'].get(pk['owner']) == pk['p']]
            ok(bool(hit), f"{tag} {g['slot']}: {pk['owner']} {pk['p']} at {pk['clock']} is not on final_chart")
for d in DAYS: peaks_on_chart(facts[d], d)
b03 = next(g for g in facts['2026-12-16']['games'] if g['slot'] == 'B03')
for who in ('Keith', 'John Ta.'):  # the two spikes the Dec 17 issue said fell between checks
    p = next(x['p'] for x in b03['peaks_FINAL'] if x['owner'] == who)
    ok(p > 0.4 and any(x['by'].get(who) == p for x in b03['final_chart']), f'B03 chart should show {who} at {p}')
if '--feed' in sys.argv:
    feed = sys.argv[sys.argv.index('--feed') + 1]
    for d in DAYS:
        out = tempfile.mkdtemp()
        subprocess.run(['node', os.path.join(ROOT, 'tools/last-digit/facts.js'), '--day', d, '--feed', feed, '--out', out], check=True, capture_output=True)
        F = json.load(open(os.path.join(out, 'facts.json'))); peaks_on_chart(F, f'{d} (fresh)')
        for g, h in zip(F['games'], facts[d]['games']):  # payout fields unchanged vs the fixture
            strip = lambda ps: [{k: v for k, v in x.items() if k not in ('pregame_p', 'dollars')} for x in ps]  # pregame_p follows the odds model; dollars added Dec 19
            ok(strip(g['payouts']) == strip(h['payouts']), f'{d} {g["slot"]}: payouts changed')

# ---- 5.6: a lock adds the game to the season regression (needs --feed) ----
if '--feed' in sys.argv:
    import shutil
    feed = os.path.abspath(sys.argv[sys.argv.index('--feed') + 1])
    tmp = tempfile.mkdtemp(); repo = os.path.join(tmp, 'repo')
    shutil.copytree(ROOT, repo, ignore=shutil.ignore_patterns('.git', 'node_modules', 'out'))
    rj = os.path.join(repo, 'results.json'); R = json.load(open(rj)); R.pop('B03'); json.dump(R, open(rj, 'w'), indent=2)
    ej = os.path.join(repo, 'tests/fixtures/season/expected.json'); E = json.load(open(ej)); want = E.pop('B03'); json.dump(E, open(ej, 'w'), indent=2)
    os.remove(os.path.join(repo, 'tests/fixtures/season/scoreboard-20261216.json'))
    out = os.path.join(tmp, 'out')
    subprocess.run(['node', 'tools/last-digit/facts.js', '--day', '2026-12-16', '--feed', feed, '--out', out], cwd=repo, check=True, capture_output=True)
    r = subprocess.run([sys.executable, 'tools/last-digit/lock_results.py', os.path.join(out, 'facts.json'), '--write', '--feed', feed], cwd=repo, capture_output=True, text=True)
    ok('lock B03' in r.stdout and 'fixture B03 scoreboard-20261216.json' in r.stdout, f'5.6 lock adds a fixture: {r.stdout!r}')
    ok(json.load(open(ej)).get('B03') == want, f'5.6 expected winners written for B03: {json.load(open(ej)).get("B03")}')
    t = subprocess.run(['node', 'tests/test-season.js'], cwd=repo, capture_output=True, text=True)
    ok(t.returncode == 0 and 'locked payouts re-derived' in t.stdout, f'5.6 season suite green after the lock: {t.stdout}{t.stderr[-300:]}')

print(f'test-lastdigit: {passed} passed, {len(fails)} failed')
sys.exit(1 if fails else 0)
