#!/usr/bin/env python3
"""Consensus closing lines per ESPN game id from cfbfastR-data betting/parquet/cfb_line_odds.parquet.
Output JSON: { game_id: [home_spread, total] }  (home_spread < 0 means the home team is favored).
Spread rows name the team by full name (recent seasons) or a short code (older); a code's team id is
the one common to every game it appears in."""
import json, sys
from collections import defaultdict
import pyarrow.parquet as pq
t = pq.read_table(sys.argv[1]).to_pandas()
t = t[(t.season >= 2014) & t.game_id.notna() & t.home_team_id.notna() & t.away_team_id.notna()]
sp = t[(t.market_type == 'spread') & t.lines.notna()]
ids = defaultdict(list)
for (abbr, gid), g in sp.groupby(['abbr', 'game_id']):
    r = g.iloc[0]; ids[abbr].append({int(r.home_team_id), int(r.away_team_id)})
team = {}
for abbr, sets in ids.items():
    common = set.intersection(*sets) if sets else set()
    if len(common) == 1: team[abbr] = common.pop()
out = {}
for gid, g in t.groupby('game_id'):
    r = g.iloc[0]; home_id = int(r.home_team_id); desc = str(r.game_desc); home_name = desc.split('@')[-1].strip() if '@' in desc else None
    s = g[(g.market_type == 'spread') & g.lines.notna()]
    hs = s[(s.abbr == home_name) | (s.abbr.map(team.get) == home_id)].lines
    tot = g[(g.market_type == 'total') & (g.abbr == 'over') & g.lines.notna()].lines
    if len(hs) and len(tot):
        out[str(int(gid))] = [round(float(hs.median()) * 2) / 2, round(float(tot.median()) * 2) / 2]
json.dump(out, open(sys.argv[2], 'w'), separators=(',', ':'))
print(len(out), 'games with spread and total')
