#!/usr/bin/env python3
"""python3 tests/test-archive.py : Release 5.5. tools/archive_season.py is repeatable and its ledger adds up.

  1. Today's repo: two runs give identical files; the ledger's winners equal tests/fixtures/season/expected.json.
  2. A whole season (every game given a made-up final, in a temp copy): the ledger sums to 3,140 points and $2,500.00.
  3. The same with one game cancelled after Q1: it sums to the points actually played and still $2,500.00.
"""
import csv, filecmp, json, os, shutil, subprocess, sys, tempfile
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
fails, n = [], 0
def ok(c, m):
    global n
    if c: n += 1
    else: fails.append(m); print('FAIL', m)
def run(repo, out):
    r = subprocess.run([sys.executable, os.path.join(repo, 'tools/archive_season.py'), '--out', out], capture_output=True, text=True)
    ok(r.returncode == 0, f'archive ran: {r.stderr[-400:]}'); return out
def same(a, b):
    c = filecmp.dircmp(a, b); stack = [c]
    while stack:
        x = stack.pop()
        if x.left_only or x.right_only or x.diff_files or filecmp.cmpfiles(x.left, x.right, x.common_files, shallow=False)[1]: return False
        stack += x.subdirs.values()
    return True
def ledger(out):
    rows = list(csv.DictReader(open(os.path.join(out, 'ledger.csv'))))
    return rows, sum(int(r['points']) for r in rows), sum(round(float(r['dollars']) * 100) for r in rows)

tmp = tempfile.mkdtemp()
a, b = run(ROOT, os.path.join(tmp, 'a')), run(ROOT, os.path.join(tmp, 'b'))
ok(same(a, b), 'two runs give identical files')
rows, pts, cents = ledger(a)
E = {k: v for k, v in json.load(open(os.path.join(ROOT, 'tests/fixtures/season/expected.json'))).items() if k != '_note'}
M = {'End of Q1': 'Q1', 'Halftime': 'HALF', 'End of Q3': 'Q3', 'Final': 'FINAL'}
ok(all(E[r['slot']][M[r['checkpoint']]] == r['owner'] for r in rows) and len(rows) == 4 * len(E), 'ledger winners match the season fixtures')
S = json.load(open(os.path.join(a, 'summary.json')))
ok(pts == S['points_awarded'] and cents == round(float(S['dollars_awarded']) * 100), f'ledger adds up to the summary: {pts} pts, {cents} cents')

def season(cancel=None):
    repo = os.path.join(tempfile.mkdtemp(), 'repo')
    shutil.copytree(ROOT, repo, ignore=shutil.ignore_patterns('.git', 'node_modules', 'archive', 'out'))
    br, res = json.load(open(os.path.join(repo, 'bracket.json'))), json.load(open(os.path.join(repo, 'results.json')))
    for i, s in enumerate(br['slots']):
        if s['id'] in res and s['id'] != cancel: continue  # a real result stays, except for the game this case cancels
        mom = {'Q1': [7, i % 10], 'HALF': [14, 3 + i % 7], 'Q3': [21, 10 + i % 9], 'FINAL': [28 + i % 5, 17 + i % 11]}
        if s['id'] == cancel: mom = {'Q1': [7, 0], 'HALF': None, 'Q3': None, 'FINAL': None}
        res[s['id']] = {'rows': s.get('rows') or 'A', 'cols': s.get('cols') or 'B', 'moments': mom}
    json.dump(res, open(os.path.join(repo, 'results.json'), 'w'), indent=2)
    if cancel: json.dump([{'slot': cancel, 'cancelled': True, 'reason': 'test'}], open(os.path.join(repo, 'overrides.json'), 'w'))
    return run(repo, os.path.join(repo, 'archive-out'))
out = season(); rows, pts, cents = ledger(out)
ok(pts == 3140 and cents == 250000, f'whole season: {pts} points, ${cents / 100:.2f}')
st = list(csv.DictReader(open(os.path.join(out, 'standings.csv'))))
ok(sum(round(float(r['dollars']) * 100) for r in st) == 250000, 'standings dollars add up to $2,500.00')
out = season(cancel='B07'); rows, pts, cents = ledger(out)
ok(pts == 3140 - 36 and cents == 250000, f'season with B07 cancelled after Q1: {pts} points, ${cents / 100:.2f}')
print(f'test-archive: {n} passed, {len(fails)} failed')
sys.exit(1 if fails else 0)
