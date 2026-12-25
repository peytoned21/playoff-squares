#!/usr/bin/env python3
"""Fetch ESPN data for The Last Digit.

Meant to run in GitHub Actions (.github/workflows/feed.yml), which can reach ESPN. Claude's morning
session can't reach ESPN from its shell, so it reads what this writes to the repo's `feed` branch.
Also works anywhere else that can reach ESPN: python3 tools/last-digit/fetch_feed.py --out feed

Writes, under --out (default feed/):
  scoreboard/YYYYMMDD.json  ESPN scoreboard events for bracket games on that ET date (what the site polls)
  raw/<eventId>.json.gz     ESPN game summary, untouched (play-by-play, drives, odds, leaders, box score)
  games/<eventId>.json      short, readable version of the same for writing the recap
  index.json                {eventId: {slot, state, detail, fetched, post_at, done}}
Usage: fetch_feed.py [--out feed] [--bracket bracket.json] [--days 2] [--date YYYY-MM-DD]
"""
import argparse, gzip, json, os, re, time, urllib.request
from datetime import datetime, timedelta, timezone

SB = 'https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?groups=80&limit=300&dates='
SUM = 'https://site.api.espn.com/apis/site/v2/sports/football/college-football/summary?event='
ET = timezone(timedelta(hours=-5))  # every bracket date falls in EST


def get(url, tries=4):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={'User-Agent': 'playoff-squares-feed/1.0', 'Cache-Control': 'no-cache'})
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except Exception:
            if i == tries - 1:
                raise
            time.sleep(2 * (i + 1))


def readable(j):
    """The parts of an ESPN summary a writer needs, small enough to read in one go."""
    comp = j['header']['competitions'][0]
    st = comp['status']
    teams = {}
    for c in comp['competitors']:
        t = c['team']
        teams[c['homeAway']] = {
            'id': str(t['id']), 'name': t.get('location'), 'nick': t.get('name'), 'abbr': t.get('abbreviation'),
            'color': t.get('color'), 'score': int(c.get('score') or 0), 'winner': bool(c.get('winner')),
            'record': next((r.get('summary') for r in c.get('record') or [] if r.get('type') == 'total'), None),
            'rank': (c.get('curatedRank') or {}).get('current'),
            'ls': [int(float(l.get('displayValue') or l.get('value') or 0)) for l in c.get('linescores') or []]}
    gi = j.get('gameInfo') or {}
    pc = next((x for x in j.get('pickcenter') or [] if x and x.get('details')), {})
    out = {'id': str(j['header']['id']), 'date': comp.get('date'), 'state': st['type']['state'], 'status': st['type']['name'],
           'detail': st['type'].get('shortDetail'), 'home': teams['home'], 'away': teams['away'],
           'venue': (gi.get('venue') or {}).get('fullName'), 'city': ((gi.get('venue') or {}).get('address') or {}).get('city'),
           'attendance': gi.get('attendance'), 'weather': (gi.get('weather') or {}).get('displayValue'),
           'line': {'details': pc.get('details'), 'ou': pc.get('overUnder'), 'spread': pc.get('spread')}}
    out['scoring'] = [{'q': (p.get('period') or {}).get('number'), 'clock': (p.get('clock') or {}).get('displayValue'),
                       'team': (p.get('team') or {}).get('abbreviation'), 'type': (p.get('scoringType') or {}).get('displayName'),
                       'text': p.get('text'), 'home': p.get('homeScore'), 'away': p.get('awayScore')} for p in j.get('scoringPlays') or []]
    dr = j.get('drives') or {}
    out['drives'] = [{'team': (d.get('team') or {}).get('abbreviation'), 'q': ((d.get('start') or {}).get('period') or {}).get('number'),
                      'start': ((d.get('start') or {}).get('clock') or {}).get('displayValue'), 'desc': d.get('description'),
                      'result': d.get('displayResult') or d.get('result')} for d in (dr.get('previous') or [])]
    out['leaders'] = [{'team': (t.get('team') or {}).get('abbreviation'), 'cat': cat.get('displayName'),
                       'who': (l.get('athlete') or {}).get('displayName'), 'line': l.get('displayValue')}
                      for t in j.get('leaders') or [] for cat in t.get('leaders') or [] for l in (cat.get('leaders') or [])[:1]]
    out['stats'] = {(t.get('team') or {}).get('abbreviation'): {s.get('label') or s.get('name'): s.get('displayValue') for s in t.get('statistics') or []}
                    for t in (j.get('boxscore') or {}).get('teams') or []}
    art = j.get('article') or {}
    out['espn_headline'] = art.get('headline')
    # ESPN's game recap (usually AP), posted within an hour or so of the final. Background facts for the writer only:
    # never quoted, never paraphrased line by line (see README "Background reading").
    if art.get('story'):
        txt = re.sub(r'<[^>]+>', '', art['story'])
        txt = re.sub(r'(?i)sign up for .*$|-{4,}.*$', '', txt, flags=re.S)
        txt = re.sub(r'[ \t]*\n[ \t\n]*', ' ', txt.replace('&nbsp;', ' ').replace('&amp;', '&')).strip()
        out['recap'] = {'headline': art.get('headline'), 'source': art.get('source'), 'published': art.get('published'),
                        'type': art.get('type'), 'text': txt}
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default='feed'); ap.add_argument('--bracket', default='bracket.json')
    ap.add_argument('--days', type=int, default=2); ap.add_argument('--date')
    a = ap.parse_args()
    slots = json.load(open(a.bracket))['slots']
    by_event = {str(s['espn_event_id']): s for s in slots if s.get('espn_event_id')}
    today = datetime.strptime(a.date, '%Y-%m-%d').date() if a.date else datetime.now(ET).date()
    want = sorted({(today - timedelta(days=i)).strftime('%Y%m%d') for i in range(a.days)})
    game_days = {s['date'].replace('-', '') for s in slots}
    if not game_days.intersection(want):
        print('no bracket games on', want); return
    for d in ('scoreboard', 'raw', 'games'):
        os.makedirs(f'{a.out}/{d}', exist_ok=True)
    ipath = f'{a.out}/index.json'
    index = json.load(open(ipath)) if os.path.exists(ipath) else {}
    for d in want:
        if d not in game_days:
            continue
        sb = get(SB + d)
        evs = [e for e in sb.get('events') or [] if str(e['id']) in by_event]
        sbf = f'{a.out}/scoreboard/{d}.json'
        if not evs and os.path.exists(sbf) and json.load(open(sbf)).get('events'):
            print(f'::warning::ESPN sent an empty scoreboard for {d}; keeping the saved one'); continue
        json.dump({'date': d, 'fetched': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'events': evs},
                  open(sbf, 'w'), separators=(',', ':'))
        for e in evs:
            eid = str(e['id']); st = e['competitions'][0]['status']['type']
            prev = index.get(eid) or {}
            if st['state'] == 'pre' or prev.get('done'):
                continue
            try:  # one game ESPN can't serve (e.g. cancelled) must not cost the others their data; the next run retries it
                j = get(SUM + eid); g = readable(j)
            except Exception as x:
                print(f"::warning::{by_event[eid]['id']}: no usable game summary from ESPN ({type(x).__name__}: {x}); skipped this time"); continue
            with gzip.open(f'{a.out}/raw/{eid}.json.gz', 'wt') as f:
                json.dump(j, f, separators=(',', ':'))
            g['slot'] = by_event[eid]['id']
            json.dump(g, open(f'{a.out}/games/{eid}.json', 'w'), indent=1)
            post_at = prev.get('post_at') or (time.time() if st['state'] == 'post' else None)
            # A final keeps being refetched for 3 hours, in case ESPN corrects the play-by-play.
            index[eid] = {'slot': g['slot'], 'state': st['state'], 'detail': st.get('shortDetail'),
                          'fetched': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'post_at': post_at,
                          # ...and up to 12 hours while ESPN's recap hasn't posted yet (late games' recaps can lag).
                          'done': bool(post_at and time.time() - post_at > (3 if g.get('recap') else 12) * 3600)}
            print(g['slot'], g['away']['abbr'], g['away']['score'], '@', g['home']['abbr'], g['home']['score'], g['detail'])
    json.dump(index, open(ipath, 'w'), indent=1, sort_keys=True)


if __name__ == '__main__':
    main()
