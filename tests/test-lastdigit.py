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
def claims(errs): return [e for e in errs if 'claim' in e]

# ---- 2.7 claim-level lint ----
for d in DAYS:
    code, errs = lint(facts[d], copies[d])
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
            strip = lambda ps: [{k: v for k, v in x.items() if k != 'pregame_p'} for x in ps]  # pregame_p follows the odds model
            ok(strip(g['payouts']) == strip(h['payouts']), f'{d} {g["slot"]}: payouts changed')

print(f'test-lastdigit: {passed} passed, {len(fails)} failed')
sys.exit(1 if fails else 0)
