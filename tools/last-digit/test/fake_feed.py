#!/usr/bin/env python3
"""Test fixture: dress last season's real games (the odds lab's compact ESPN play-by-play, labdata branch)
up as this season's bracket games, in the same files fetch_feed.py writes. Real scores and play-by-play,
this year's team names and slots. For testing The Last Digit before real games exist.
  python3 fake_feed.py --espn espn.json.gz --out /tmp/feed --map B01=401778303 B02=401778311 ...
"""
import argparse, gzip, json, os, sys
sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..'))
from fetch_feed import readable
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '../../..'))

ap = argparse.ArgumentParser(); ap.add_argument('--espn', required=True); ap.add_argument('--out', required=True); ap.add_argument('--map', nargs='+', required=True)
ap.add_argument('--final', action='store_true', default=True)
a = ap.parse_args()
G = {g['id']: g for g in json.load(gzip.open(a.espn))}
B = json.load(open(os.path.join(ROOT, 'bracket.json')))
slots = {s['id']: s for s in B['slots']}
for d in ('scoreboard', 'raw', 'games'): os.makedirs(f'{a.out}/{d}', exist_ok=True)
by_date = {}
abbr = lambda n: ''.join(w[0] for w in n.split()).upper()[:4] if ' ' in n else n[:4].upper()
for pair in a.map:
    sid, gid = pair.split('='); s = slots[sid]; g = G[gid]
    plays = json.loads(g['plays']) if isinstance(g['plays'], str) else g['plays']
    drives = json.loads(g['drives']) if isinstance(g['drives'], str) else g['drives']
    hn = s['rows'].lstrip('0123456789 ') if s.get('rows') else 'Home'; an = s['cols'].lstrip('0123456789 ') if s.get('cols') else 'Away'
    H = {'id': '9' + sid[-2:] + '1', 'location': hn, 'abbreviation': abbr(hn), 'shortDisplayName': hn, 'displayName': hn, 'name': hn, 'color': '14213d'}
    A = {'id': '9' + sid[-2:] + '2', 'location': an, 'abbreviation': abbr(an), 'shortDisplayName': an, 'displayName': an, 'name': an, 'color': 'c9a961'}
    side = lambda off: H if off == 1 else A if off == 0 else None
    # betting line: re-point the favorite's abbreviation at this year's names
    line = g.get('line') or ''
    if line:
        fav, x = line.rsplit(' ', 1); line = f"{H['abbreviation'] if fav == g['ha'] else A['abbreviation']} {x}"
    hfav = line.startswith(H['abbreviation'])
    odds = {'details': line, 'overUnder': g.get('ou'), 'spread': (-abs(float(line.split()[-1])) if hfav else abs(float(line.split()[-1]))) if line else None,
            'homeTeamOdds': {'favorite': hfav}, 'awayTeamOdds': {'favorite': not hfav}}
    nper = max(len(g['ls'][0]), 4)
    comp = {'id': gid, 'date': f"{s['date']}T{s['kickoff_et']}:00-05:00",
            'status': {'period': nper, 'displayClock': '0:00', 'type': {'state': 'post', 'name': 'STATUS_FINAL', 'completed': True, 'shortDetail': 'Final' if nper == 4 else 'Final/OT', 'detail': 'Final'}},
            'competitors': [{'homeAway': 'home', 'team': H, 'score': str(g['fin'][0]), 'winner': g['fin'][0] > g['fin'][1], 'linescores': [{'value': v, 'period': i + 1} for i, v in enumerate(g['ls'][0])]},
                            {'homeAway': 'away', 'team': A, 'score': str(g['fin'][1]), 'winner': g['fin'][1] > g['fin'][0], 'linescores': [{'value': v, 'period': i + 1} for i, v in enumerate(g['ls'][1])]}],
            'odds': [odds] if line else []}
    ev = {'id': s['espn_event_id'], 'date': comp['date'], 'status': comp['status'], 'competitions': [comp]}
    by_date.setdefault(s['date'].replace('-', ''), []).append(ev)
    # drives with plays
    D = [{'team': side(d[0]), 'plays': [], 'start': {'period': {'number': d[1]}, 'clock': {'displayValue': f'{d[2]//60}:{d[2]%60:02d}'}}, 'result': d[4], 'displayResult': d[4].title()} for d in drives]
    scoring = []; ph, pa = 0, 0
    for i, p in enumerate(plays):
        per, clk, off, dn, ds, ytg, hs, as_, ty, sc, k, edn, eytg, fl = p[:14]
        txt = ('TOUCHDOWN' + (' kick attempt good' if (hs - ph == 7 or as_ - pa == 7) else '') if fl & 1 else 'Kickoff' if fl & 4 else 'Punt' if fl & 8 else 'Play')
        if sc and not fl & 1: txt = 'Field Goal GOOD' if (hs - ph == 3 or as_ - pa == 3) else 'Score'
        nx = plays[i + 1] if i + 1 < len(plays) else None
        endoff = nx[2] if nx else off
        pl = {'id': f'{gid}{i:04d}', 'period': {'number': per}, 'clock': {'displayValue': f'{clk//60}:{clk%60:02d}'}, 'text': txt, 'type': {'id': str(ty), 'text': txt},
              'start': {'team': side(off), 'down': dn, 'distance': ds, 'yardsToEndzone': ytg} if side(off) else {},
              'end': {'team': side(endoff), 'down': edn, 'distance': 10, 'yardsToEndzone': eytg} if side(endoff) else {},
              'homeScore': hs, 'awayScore': as_, 'scoringPlay': bool(sc), 'scoreValue': (hs - ph) + (as_ - pa)}
        if 0 <= k < len(D): D[k]['plays'].append(pl)
        if (hs, as_) != (ph, pa):
            scoring.append({'period': {'number': per}, 'clock': {'displayValue': pl['clock']['displayValue']}, 'team': H if hs > ph else A,
                            'scoringType': {'displayName': 'Touchdown' if max(hs - ph, as_ - pa) >= 6 else 'Field Goal' if max(hs - ph, as_ - pa) == 3 else 'Safety'},
                            'text': txt, 'homeScore': hs, 'awayScore': as_})
        ph, pa = hs, as_
    summ = {'header': {'id': s['espn_event_id'], 'competitions': [comp]}, 'drives': {'previous': D}, 'pickcenter': [odds] if line else [],
            'scoringPlays': scoring, 'leaders': [], 'boxscore': {'teams': []}, 'gameInfo': {'venue': {'fullName': s.get('venue')}}}
    with gzip.open(f"{a.out}/raw/{s['espn_event_id']}.json.gz", 'wt') as f: json.dump(summ, f)
    r = readable(summ); r['slot'] = sid; r['_fixture'] = f'2025 game {gid} ({g["aa"]} at {g["ha"]})'
    json.dump(r, open(f"{a.out}/games/{s['espn_event_id']}.json", 'w'), indent=1)
for d, evs in by_date.items():
    json.dump({'date': d, 'events': evs}, open(f'{a.out}/scoreboard/{d}.json', 'w'))
print('fixture feed:', {d: len(v) for d, v in by_date.items()})
