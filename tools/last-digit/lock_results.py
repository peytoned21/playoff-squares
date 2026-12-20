#!/usr/bin/env python3
"""Lock yesterday's finished games into results.json, the site's locked-results file (results beat the live
ESPN feed on the site, so an old game can't change if ESPN later edits it). Same entry shape as the site's
commissioner panel (?admin=1).

  python3 tools/last-digit/lock_results.py out/2026-12-15/facts.json            # dry run: prints what it would lock
  python3 tools/last-digit/lock_results.py out/2026-12-15/facts.json --write    # writes results.json
  python3 tools/last-digit/lock_results.py out/2026-12-15/facts.json --write --feed feed
      # also adds each newly locked game to the season regression (Release 5.6): copies feed/scoreboard/<date>.json to
      # tests/fixtures/season/scoreboard-<date>.json and its winners to tests/fixtures/season/expected.json.
      # Run `node tests/test-season.js` afterwards and commit results.json and tests/fixtures/season/ together.

A game is locked only if ESPN says it's final, all four moments came from ESPN, the game summary exists and its
quarter scores equal the scoreboard's at all four payouts (no source_mismatch; audit Dec 19), and the play-by-play
agrees with the line score at every quarter (no model_mismatch). Never overwrites an existing entry: a game that is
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
    if g.get('cancelled'):  # audit #11: keep the payouts it decided before it stopped; no SKIP, so no hold
        done = {k: m[k]['score'] for k in ('Q1', 'HALF', 'Q3', 'FINAL') if m.get(k) and m[k]['source'] == 'espn'}
        old = R.get(g['slot'])
        if done and not old:
            R[g['slot']] = {'eventId': g.get('event_id'), 'rows': g['rows'], 'cols': g['cols'], 'moments': done, 'cancelled': True,
                            'lockedAt': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'lockedBy': 'the-last-digit'}
            added.append(f"{g['slot']} (cancelled) keeps {done}")
        else:
            print('note', g['slot'], 'cancelled', 'already locked' if old else 'with no payouts decided')
        continue
    if not g.get('completed'):
        problems.append(f"{g['slot']}: not final ({g.get('status')})"); continue
    if any(not m.get(k) or m[k]['source'] != 'espn' for k in ('Q1', 'HALF', 'Q3', 'FINAL')):
        if g['slot'] not in R: problems.append(f"{g['slot']}: a moment isn't from ESPN"); continue
    if g['slot'] not in R and g.get('no_pbp'):
        problems.append(f"{g['slot']}: no ESPN game summary to check the scoreboard against; not locking"); continue
    if g.get('source_mismatch'):
        problems.append(f"{g['slot']}: ESPN's scoreboard and game summary disagree ({'; '.join(g['source_mismatch'])}); not locking"); continue
    if g.get('model_mismatch'):
        problems.append(f"{g['slot']}: play-by-play disagrees with the line score at quarter(s) {', '.join(g['model_mismatch'])}; not locking"); continue
    entry = {'eventId': g.get('event_id'), 'rows': g['rows'], 'cols': g['cols'], 'moments': {k: m[k]['score'] for k in ('Q1', 'HALF', 'Q3', 'FINAL')},
             'lockedAt': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'lockedBy': 'the-last-digit'}
    if g.get('peak_by_id'): entry['peaks'] = g['peak_by_id']  # each player's best moment per payout: [id, p, quarter, clock, away-home score]
    old = R.get(g['slot'])
    if old:
        fresh = {k: v for k, v in (g.get('espn_moments') or {}).items() if v}  # ESPN now, not the resolved (locked) moments (audit #9)
        diff = [k for k in ('Q1', 'HALF', 'Q3', 'FINAL') if k in fresh and fresh[k] != (old.get('moments') or {}).get(k)]
        if diff:
            problems.append(f"{g['slot']}: already locked as {old.get('moments')} but ESPN now says {fresh} ({', '.join(diff)}); left as is")
        elif 'peaks' not in old and entry.get('peaks'):
            old['peaks'] = entry['peaks']; added.append(f"{g['slot']} peaks (closest calls) added to the existing lock")
        continue
    R[g['slot']] = entry; added.append(f"{g['slot']} {g['rows']} vs {g['cols']} {entry['moments']}")
for a in added: print('lock', a)
for p in problems: print('SKIP', p)
if write and added:
    json.dump(R, open(path, 'w'), indent=2); open(path, 'a').write('\n'); print('wrote', path)
    feed = sys.argv[sys.argv.index('--feed') + 1] if '--feed' in sys.argv else None
    if feed:
        import shutil
        fx = os.path.join(ROOT, 'tests/fixtures/season'); ep = os.path.join(fx, 'expected.json'); E = json.load(open(ep))
        day = F.get('day', '').replace('-', '')
        for g in F['games']:
            if g['slot'] not in R or g['slot'] in E or not g.get('completed'): continue
            src = os.path.join(feed, 'scoreboard', f"{day}.json")
            if not os.path.exists(src): print('SKIP', f"{g['slot']}: no feed scoreboard {src} for the regression fixture"); continue
            shutil.copyfile(src, os.path.join(fx, f'scoreboard-{day}.json'))
            E[g['slot']] = {p['moment']: p['owner'] for p in g['payouts']}
            print('fixture', g['slot'], f'scoreboard-{day}.json', E[g['slot']])
        json.dump(E, open(ep, 'w'), indent=2); open(ep, 'a').write('\n')
elif not added:
    print('nothing to lock')
