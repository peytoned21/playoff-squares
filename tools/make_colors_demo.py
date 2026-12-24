#!/usr/bin/env python3
"""Made-up scores for Saturday Dec 26's three overlapping bowls, to look at the leader colors and gold frame.
Writes demo/colors.json. Open: ?colors=1&replay=demo/colors.json&speed=10&me=peyton  (one step every 10 seconds)."""
import json, os
from datetime import datetime, timedelta, timezone
R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
G = {'B17': ('401874417', ('77', 'Northwestern', 'NU'), ('258', 'Virginia', 'UVA'), '2026-12-26T17:00Z'),
     'B18': ('401874418', ('221', 'Pittsburgh', 'PITT'), ('256', 'James Madison', 'JMU'), '2026-12-26T19:00Z'),
     'B19': ('401874419', ('153', 'North Carolina', 'UNC'), ('356', 'Illinois', 'ILL'), '2026-12-26T20:30Z')}
# Each step: (home by quarter, away by quarter, clock, ball: h/a, down, distance, yards to the end zone, last play)
TD = 'Pass complete for a TOUCHDOWN'
STEPS = [
 dict(B17=([7,3,7,0],[7,7,7,0],'9:12','a',1,10,48), B18=([7,0],[3,7],'6:40','h',2,6,38), B19=([0],[0],'11:30','a',1,10,60)),
 dict(B17=([7,3,7,0],[7,7,7,0],'7:05','a',2,4,14), B18=([7,3],[3,7],'4:50','a',1,10,75), B19=([0],[0],'9:41','a',3,2,22)),
 dict(B17=([7,3,7,0],[7,7,7,6],'5:58','a',0,0,3,TD), B18=([7,3],[3,7],'3:31','a',3,9,70), B19=([0],[7],'7:55','h',1,10,75)),
 dict(B17=([7,3,7,0],[7,7,7,7],'5:58','h',1,10,75), B18=([7,3],[3,7],'2:20','h',2,8,31), B19=([0],[7],'6:10','h',1,10,41)),
 dict(B17=([7,3,7,0],[7,7,7,7],'3:02','a',1,10,55), B18=([7,6],[3,7],'1:05','a',1,10,75), B19=([7],[7],'4:22','a',1,10,75)),
 dict(B17=([7,3,7,0],[7,7,7,7],'1:10','a',2,8,48), B18=([7,6],[3,7],'0:21','a',4,12,72), B19=([7],[7],'2:40','a',2,3,40)),
 dict(B17=([7,3,7,0],[7,7,7,7],'FINAL','a',0,0,0), B18=([7,6],[3,7],'HALF','a',0,0,0), B19=([7],[10],'0:58','h',1,10,75)),
]
t0 = datetime(2026, 12, 26, 20, 55, tzinfo=timezone.utc)
snaps = []
for i, st in enumerate(STEPS):
    evs = []
    for k, v in st.items():
        eid, H, A, date = G[k]; hs, as_, clk, ball, dn, dist, ytg = v[:7]; text = v[7] if len(v) > 7 else ''
        name, state, done = ('STATUS_FINAL', 'post', True) if clk == 'FINAL' else ('STATUS_HALFTIME', 'in', False) if clk == 'HALF' else ('STATUS_IN_PROGRESS', 'in', False)
        clock = clk if ':' in clk else '0:00'; off, de = (H, A) if ball == 'h' else (A, H); sit = {}
        if ':' in clk and dn: sit = {'possession': off[0], 'down': dn, 'distance': dist, 'possessionText': f'{de[2]} {ytg}' if ytg < 50 else f'{off[2]} {100 - ytg}'}
        if text: sit = {'lastPlay': {'text': text, 'type': {'text': 'Passing Touchdown'}, 'team': {'id': off[0]}}}
        m, s = clock.split(':')
        comp = [{'homeAway': ha, 'score': str(sum(q)), 'team': {'id': T[0], 'location': T[1], 'abbreviation': T[2]}, 'linescores': [{'period': n + 1, 'value': x} for n, x in enumerate(q)]} for ha, T, q in (('home', H, hs), ('away', A, as_))]
        evs.append({'id': eid, 'date': date, 'status': {'period': len(hs), 'clock': int(m) * 60 + int(s), 'displayClock': clock, 'type': {'name': name, 'state': state, 'completed': done, 'shortDetail': 'Final' if done else ''}}, 'competitions': [{'competitors': comp, 'situation': sit}]})
    snaps.append({'t': (t0 + timedelta(seconds=100 * i)).isoformat().replace('+00:00', 'Z'), 'status': 200, 'body': {'events': evs}})
json.dump({'label': 'MADE-UP scores (color preview)', 'synthetic': True, 'snapshots': snaps}, open(os.path.join(R, 'demo', 'colors.json'), 'w'), separators=(',', ':'))
print('demo/colors.json', len(snaps), 'steps')
