#!/usr/bin/env python3
"""Lock yesterday's finished games into results.json, the site's locked-results file (results beat the live
ESPN feed on the site, so an old game can't change if ESPN later edits it). Same entry shape as the site's
commissioner panel (?admin=1).

  python3 tools/last-digit/lock_results.py out/2026-12-15/facts.json            # dry run: prints what it would lock
  python3 tools/last-digit/lock_results.py out/2026-12-15/facts.json --write    # writes results.json

A game is locked only if ESPN says it's final, all four moments came from ESPN, and the play-by-play agrees
with the line score at every quarter (no model_mismatch). Never overwrites an existing entry: a game that is
already locked with different numbers is reported, and stays as it is for Peyton to look at.
"""
import json, os, sys
from datetime import datetime, timezone
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../..'))
F = json.load(open(sys.argv[1])); write = '--write' in sys.argv
path = os.path.join(ROOT, 'results.json'); R = json.load(open(path))
added, problems = [], []
for g in F['games']:
    m = g.get('moments') or {}
    if not g.get('completed'):
        problems.append(f"{g['slot']}: not final ({g.get('status')})"); continue
    if any(not m.get(k) or m[k]['source'] != 'espn' for k in ('Q1', 'HALF', 'Q3', 'FINAL')):
        if g['slot'] not in R: problems.append(f"{g['slot']}: a moment isn't from ESPN"); continue
    if g.get('model_mismatch'):
        problems.append(f"{g['slot']}: play-by-play disagrees with the line score at quarter(s) {', '.join(g['model_mismatch'])}; not locking"); continue
    entry = {'eventId': g.get('event_id'), 'rows': g['rows'], 'cols': g['cols'], 'moments': {k: m[k]['score'] for k in ('Q1', 'HALF', 'Q3', 'FINAL')},
             'lockedAt': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'lockedBy': 'the-last-digit'}
    if g.get('peak_by_id'): entry['peaks'] = g['peak_by_id']  # each player's best moment per payout: [id, p, quarter, clock, away-home score]
    old = R.get(g['slot'])
    if old:
        if old.get('moments') != entry['moments']:
            problems.append(f"{g['slot']}: already locked as {old.get('moments')} but ESPN now says {entry['moments']}; left as is")
        elif 'peaks' not in old and entry.get('peaks'):
            old['peaks'] = entry['peaks']; added.append(f"{g['slot']} peaks (closest calls) added to the existing lock")  # adds a field, never changes a result
        continue
    R[g['slot']] = entry; added.append(f"{g['slot']} {g['rows']} vs {g['cols']} {entry['moments']}")
for a in added: print('lock', a)
for p in problems: print('SKIP', p)
if write and added:
    json.dump(R, open(path, 'w'), indent=2); open(path, 'a').write('\n'); print('wrote', path)
elif not added:
    print('nothing to lock')
