#!/usr/bin/env python3
"""Consensus closing lines per ESPN game id from cfbfastR-data betting/parquet/cfb_line_odds.parquet.
Output JSON: { game_id: [home_spread, total] }  (home_spread < 0 means the home team is favored)."""
import json, sys
import pyarrow.parquet as pq
t = pq.read_table(sys.argv[1]).to_pandas()
t = t[t.season >= 2014]
out = {}
for gid, g in t.groupby('game_id'):
    desc = str(g.game_desc.iloc[0]); home = desc.split('@')[-1].strip() if '@' in desc else None
    sp = g[(g.market_type == 'spread') & g.lines.notna()]
    hs = sp[sp.abbr == home].lines if home else sp.iloc[0:0].lines
    tot = g[(g.market_type == 'total') & (g.abbr == 'over') & g.lines.notna()].lines
    if len(hs) and len(tot):
        out[str(int(gid))] = [round(float(hs.median()) * 2) / 2, round(float(tot.median()) * 2) / 2]
json.dump(out, open(sys.argv[2], 'w'), separators=(',', ':'))
print(len(out), 'games with spread and total')
