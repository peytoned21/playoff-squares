#!/usr/bin/env python3
"""Fallback when the ESPN feed branch has nothing for a game: build the same feed files from a short,
hand-checked description of the game (taken from ESPN's game page with WebFetch).

  python3 tools/last-digit/manual_feed.py --out feed manual/B01.json [manual/B02.json ...]

manual/B01.json:
{ "slot": "B01", "status": "Final",                     # or "Final/OT"
  "home": {"name": "Tulsa", "abbr": "TLSA", "ls": [7,0,3,7], "record": "8-4"},
  "away": {"name": "Kennesaw State", "abbr": "KENN", "ls": [0,13,0,0]},
  "line": "KENN -3", "ou": 47.5,                       # from the game page's odds, if shown
  "scoring": [ {"q":1, "clock":"8:12", "team":"home", "home":7, "away":0, "text":"J. Doe 12 yd run (K. Kick kick)"}, ... ],
  "leaders": [ {"team":"TLSA", "cat":"Passing", "who":"...", "line":"..."} ], "venue": "...", "city": "..." }
Linescores decide payouts (as on the site); the scoring plays only drive the odds charts, and must add up to them.
The odds between scores use a generic situation (kickoff after each score), so charts are coarser than with play-by-play.
"""
import argparse, gzip, json, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fetch_feed import readable
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../..'))

ap = argparse.ArgumentParser(); ap.add_argument('--out', required=True); ap.add_argument('files', nargs='+')
a = ap.parse_args()
slots = {s['id']: s for s in json.load(open(os.path.join(ROOT, 'bracket.json')))['slots']}
teams = json.load(open(os.path.join(ROOT, 'bracket.json'))).get('teams', {})
for d in ('scoreboard', 'raw', 'games'): os.makedirs(f'{a.out}/{d}', exist_ok=True)
for fn in a.files:
    m = json.load(open(fn)); s = slots[m['slot']]; eid = str(s['espn_event_id'])
    T = {}
    for k in ('home', 'away'):
        t = m[k]; tid = (teams.get(t['name']) or {}).get('espn_id') or f"m{m['slot']}{k}"
        T[k] = {'id': str(tid), 'location': t['name'], 'abbreviation': t['abbr'], 'shortDisplayName': t['name'], 'displayName': t['name'], 'name': t['name'], 'color': t.get('color', '14213d')}
    hs, as_ = sum(m['home']['ls']), sum(m['away']['ls'])
    sc = m.get('scoring') or []
    if sc and (sc[-1]['home'], sc[-1]['away']) != (hs, as_):
        sys.exit(f"{fn}: scoring plays end at {sc[-1]['home']}-{sc[-1]['away']} but linescores add to {hs}-{as_}")
    ot = len(m['home']['ls']) > 4
    line = m.get('line') or ''
    hfav = bool(line) and line.split()[0].upper() == m['home']['abbr'].upper()
    odds = {'details': line, 'overUnder': m.get('ou'), 'spread': (-1 if hfav else 1) * abs(float(line.split()[-1])) if line and line.split()[-1].replace('.', '').replace('-', '').isdigit() else None,
            'homeTeamOdds': {'favorite': hfav}, 'awayTeamOdds': {'favorite': bool(line) and not hfav}} if line else None
    status = {'period': len(m['home']['ls']), 'displayClock': '0:00', 'type': {'state': 'post', 'name': 'STATUS_FINAL', 'completed': True, 'shortDetail': m.get('status', 'Final'), 'detail': m.get('status', 'Final')}}
    comp = {'id': eid, 'date': f"{s['date']}T{s['kickoff_et']}:00-05:00", 'status': status,
            'competitors': [{'homeAway': k, 'team': T[k], 'score': str(sum(m[k]['ls'])), 'winner': sum(m[k]['ls']) > sum(m['away' if k == 'home' else 'home']['ls']),
                             'linescores': [{'value': v, 'period': i + 1} for i, v in enumerate(m[k]['ls'])],
                             'record': [{'type': 'total', 'summary': m[k].get('record')}] if m[k].get('record') else []} for k in ('home', 'away')],
            'odds': [odds] if odds else []}
    ev = {'id': eid, 'date': comp['date'], 'status': status, 'competitions': [comp]}
    plays, ph, pa = [], 0, 0
    gsec = lambda q, clk: (q - 1) * 900 + 900 - (int(clk.split(':')[0]) * 60 + int(clk.split(':')[1]))
    def filler(t0, t1, recv):
        # a neutral snapshot every 2 game minutes between scores, so the odds charts move with the clock
        t = (t0 // 120 + 1) * 120
        while t < t1 and t < 3600:
            q = min(4, t // 900 + 1); left = q * 900 - t
            plays.append({'id': f'{eid}f{t}', 'period': {'number': q}, 'clock': {'displayValue': f'{left // 60}:{left % 60:02d}'}, 'text': '', 'type': {'id': '0', 'text': 'Snapshot'},
                          'start': {'team': T[recv]}, 'end': {'team': T[recv], 'down': 1, 'distance': 10, 'yardsToEndzone': 65}, 'homeScore': ph, 'awayScore': pa, 'scoringPlay': False})
            t += 120
    last_t, recv = 0, 'away'
    for i, p in enumerate(sc):
        filler(last_t, gsec(p['q'], p['clock']), recv); last_t = gsec(p['q'], p['clock']); recv = 'away' if p['team'] == 'home' else 'home'
        mm, ss = (p['clock'].split(':') + ['0'])[:2]
        scorer = p['team']; other = 'away' if scorer == 'home' else 'home'
        plays.append({'id': f'{eid}{i:03d}', 'period': {'number': p['q']}, 'clock': {'displayValue': p['clock']}, 'text': p.get('text') or '',
                      'type': {'id': '67', 'text': 'Score'}, 'start': {'team': T[scorer], 'down': 1, 'distance': 10, 'yardsToEndzone': 10},
                      'end': {'team': T[other], 'down': 0, 'distance': 10, 'yardsToEndzone': 75}, 'homeScore': p['home'], 'awayScore': p['away'],
                      'scoringPlay': True, 'scoreValue': (p['home'] - ph) + (p['away'] - pa)})
        ph, pa = p['home'], p['away']
    filler(last_t, 3600, recv)
    summ = {'header': {'id': eid, 'competitions': [comp]}, 'drives': {'previous': [{'team': None, 'plays': plays}]}, 'pickcenter': [odds] if odds else [],
            'scoringPlays': [{'period': {'number': p['q']}, 'clock': {'displayValue': p['clock']}, 'team': T[p['team']], 'scoringType': {'displayName': p.get('type')},
                              'text': p.get('text'), 'homeScore': p['home'], 'awayScore': p['away']} for p in sc],
            'leaders': [{'team': {'abbreviation': l['team']}, 'leaders': [{'displayName': l['cat'], 'leaders': [{'athlete': {'displayName': l['who']}, 'displayValue': l['line']}]}]} for l in m.get('leaders', [])],
            'boxscore': {'teams': []}, 'gameInfo': {'venue': {'fullName': m.get('venue'), 'address': {'city': m.get('city')}}}}
    with gzip.open(f'{a.out}/raw/{eid}.json.gz', 'wt') as f: json.dump(summ, f)
    r = readable(summ); r['slot'] = m['slot']; r['_source'] = 'manual (ESPN game page)'
    json.dump(r, open(f'{a.out}/games/{eid}.json', 'w'), indent=1)
    sbf = f"{a.out}/scoreboard/{s['date'].replace('-', '')}.json"
    sb = json.load(open(sbf)) if os.path.exists(sbf) else {'date': s['date'].replace('-', ''), 'events': []}
    sb['events'] = [e for e in sb['events'] if str(e['id']) != eid] + [ev]
    json.dump(sb, open(sbf, 'w'))
    print(m['slot'], m['away']['abbr'], sum(m['away']['ls']), '@', m['home']['abbr'], sum(m['home']['ls']), f'({len(sc)} scoring plays)')
