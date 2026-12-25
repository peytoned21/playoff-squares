#!/usr/bin/env python3
"""python3 tests/test-feed.py : fetch_feed.py keeps going when ESPN fails on one game. No network: ESPN is faked with the
saved Dec 23 scoreboard and tiny game summaries."""
import json, os, sys, tempfile
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
sys.path.insert(0, os.path.join(ROOT, 'tools/last-digit'))
import fetch_feed as ff
SB = json.load(open(os.path.join(ROOT, 'tests/fixtures/season/scoreboard-20261223.json')))
EV = {e['id']: e for e in SB['events']}; ids = list(EV)
out = tempfile.mkdtemp(); board, broken = SB, {ids[0]: 'http', ids[1]: 'shape'}

def fake(url, tries=4):
    if 'dates=' in url: return board if 'dates=20261223' in url else {'events': []}
    eid = url.split('event=')[1]
    if broken.get(eid) == 'http': raise OSError('HTTP Error 404: Not Found')
    if broken.get(eid) == 'shape': return {'code': 404}
    c = EV[eid]['competitions'][0]
    return {'header': {'id': eid, 'competitions': [dict(c, status=EV[eid]['status'])]}}
ff.get = fake

def run():
    sys.argv = ['fetch_feed.py', '--out', out, '--bracket', os.path.join(ROOT, 'bracket.json'), '--date', '2026-12-24']; ff.main()
saved = lambda: sorted(f[:-5] for f in os.listdir(os.path.join(out, 'games')))
run(); assert saved() == sorted(ids[2:]), f'the other games are saved: {saved()}'
assert sorted(json.load(open(os.path.join(out, 'index.json')))) == sorted(ids[2:]), 'index written; failed games left for the next run'
broken = {}; run(); assert saved() == sorted(ids), 'the next run picks up the ones that failed'
board = {'events': []}; run()
assert len(json.load(open(os.path.join(out, 'scoreboard/20261223.json')))['events']) == len(ids), 'an empty answer never replaces a saved scoreboard'
print('ok - feed fetch: 4 checks')
