#!/usr/bin/env python3
"""Convert cfbfastR-data play-by-play (ESPN-derived parquet, github.com/sportsdataverse/cfbfastR-data)
into the compact game format SquaresOdds.build() reads (same as tools/odds/pull.js).

usage: convert_cfbfastr.py PARQUET_DIR OUT_DIR YEAR [YEAR ...]   -> OUT_DIR/compact-YEAR.json.gz
"""
import gzip, json, math, re, sys
import pyarrow.parquet as pq

COLS = ['game_id', 'season', 'seasonType', 'week', 'sequenceNumber', 'period.number', 'clock.displayValue',
        'start.down', 'start.distance', 'start.yardsToEndzone', 'end.down', 'end.yardsToEndzone', 'start.pos_team.id',
        'homeTeamId', 'awayTeamId', 'homeTeamAbbrev', 'awayTeamAbbrev', 'homeScore', 'awayScore', 'type.id', 'type.text',
        'text', 'scoringPlay', 'drive.id', 'drive.result', 'homeTeamSpread', 'homeFavorite', 'overUnder',
        'homeTimeoutCalled', 'awayTimeoutCalled']


def num(v, d=-1):
    try:
        if v is None or (isinstance(v, float) and math.isnan(v)):
            return d
        return int(round(float(v)))
    except (TypeError, ValueError):
        return d


def sec(c):
    m = re.search(r'(\d+):(\d+)', str(c or ''))
    return int(m.group(1)) * 60 + int(m.group(2)) if m else 0


def convert_year(path, yr):
    t = pq.read_table(path, columns=[c for c in COLS if c in pq.read_schema(path).names]).to_pandas()
    out = []
    for gid, g in t.groupby('game_id', sort=False):
        g = g.assign(_seq=g['sequenceNumber'].map(lambda s: num(s, 0))).sort_values('_seq')
        r0 = g.iloc[0]
        hid, aid = str(r0['homeTeamId']), str(r0['awayTeamId'])
        drives, didx, plays = [], {}, []
        hs = as_ = 0
        per_end = {}
        for _, p in g.iterrows():
            per = num(p['period.number'], 0)
            if per < 1:
                continue
            did = str(p['drive.id'])
            if did not in didx:
                didx[did] = len(drives)
                drives.append({'plays': [], 'result': str(p.get('drive.result') or '').upper()})
            k = didx[did]
            typ = num(p['type.id'], 0)
            off = 1 if str(p['start.pos_team.id']) == hid else 0 if str(p['start.pos_team.id']) == aid else -1
            if typ == 21:
                off = 1 if p.get('homeTimeoutCalled') and not p.get('awayTimeoutCalled') else 0 if p.get('awayTimeoutCalled') and not p.get('homeTimeoutCalled') else -1
            h, a = num(p['homeScore'], hs), num(p['awayScore'], as_)
            tx, tt = str(p.get('text') or ''), str(p.get('type.text') or '')
            flags = (1 if 'TOUCHDOWN' in tx.upper() else 0) | (2 if 'NO PLAY' in tx.upper() else 0) | \
                    (4 if 'kickoff' in (tt + ' ' + tx).lower() else 0) | (8 if 'punt' in tt.lower() else 0)
            down = num(p['start.down'])
            # cfbfastR credits kickoffs to the receiving team with a 1st down; they are not snaps. End-of-period rows have no down in ESPN's data.
            if typ in (12, 32, 53) or flags & 4 or typ in (2, 65, 66, 79):
                down = -1
            row = [per, sec(p['clock.displayValue']), off, down, num(p['start.distance']), num(p['start.yardsToEndzone']),
                   h, a, typ, 1 if p.get('scoringPlay') else 0, k, num(p['end.down']), num(p['end.yardsToEndzone']), flags]
            plays.append(row)
            drives[k]['plays'].append(row)
            hs, as_ = h, a
            per_end[per] = (h, a)
        if len(plays) < 50 or 4 not in per_end:
            continue
        # linescores from the score at the end of each period
        ls_h, ls_a, ph, pa = [], [], 0, 0
        for per in sorted(per_end):
            h, a = per_end[per]
            ls_h.append(h - ph); ls_a.append(a - pa); ph, pa = h, a
        D = []
        for d in drives:
            ps = d['plays']
            offs = [x[2] for x in ps if 1 <= x[3] <= 4 and x[2] >= 0]
            dt = max(set(offs), key=offs.count) if offs else (ps[0][2] if ps else -1)
            snap = next((x for x in ps if 1 <= x[3] <= 4 and x[2] == dt and x[5] > 0), None)
            D.append([dt, ps[0][0], ps[0][1], snap[5] if snap else None, d['result'], ps[-1][0], ps[-1][1]])
        sp, fav, ou = r0.get('homeTeamSpread'), r0.get('homeFavorite'), r0.get('overUnder')
        line = None
        try:
            if sp is not None and not math.isnan(float(sp)):
                line = f"{r0['homeTeamAbbrev'] if fav else r0['awayTeamAbbrev']} -{abs(float(sp)):g}" if float(sp) != 0 else 'EVEN'
        except (TypeError, ValueError):
            pass
        try:
            ou = float(ou) if ou is not None and not math.isnan(float(ou)) else None
        except (TypeError, ValueError):
            ou = None
        out.append({'id': str(gid), 'yr': yr, 'st': num(r0['seasonType'], 2), 'wk': num(r0['week'], 0), 'home': hid, 'away': aid,
                    'ha': r0['homeTeamAbbrev'], 'aa': r0['awayTeamAbbrev'], 'ls': [ls_h, ls_a], 'fin': [hs, as_],
                    'line': line, 'ou': ou, 'plays': plays, 'drives': D, 'src': 'cfbfastR'})
    return out


if __name__ == '__main__':
    src, dst, years = sys.argv[1], sys.argv[2], [int(y) for y in sys.argv[3:]]
    for yr in years:
        games = convert_year(f'{src}/play_by_play_{yr}.parquet', yr)
        with gzip.open(f'{dst}/compact-{yr}.json.gz', 'wt') as f:
            json.dump(games, f, separators=(',', ':'))
        print(yr, len(games), 'games')
