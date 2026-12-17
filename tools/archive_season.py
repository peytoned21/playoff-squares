#!/usr/bin/env python3
"""Season archive (Release 5.5): everything needed to settle and re-check the season, in archive/<season>/.

  python3 tools/archive_season.py [--feed ../feed] [--beacon beacon.json] [--season 2026-27] [--out DIR]

Reads only: pool.json, bracket.json, results.json, overrides.json (and, with --feed, the feed branch's issues/ and
notes/). Writes, with no timestamps, so running it twice gives identical files:
  standings.csv, standings.json   final (or current) standings: rank, points, dollars, wins, final wins
  ledger.csv                       every payout: game, checkpoint, score, square, owner, points, dollars
  summary.json                     totals: points awarded / still open / dropped, dollars, games locked
  results.json, overrides.json, pool.json, bracket.json   copies, byte for byte (results keep their peaks)
  draw/verify.txt                  the draw re-run here, independently of the site (tests/verify_draw.py's code)
  draw/beacon.json                 the drand beacon (from --beacon, else the round and randomness pool.json records)
  issues/                          every issue of The Last Digit (copy.json, stories) and its background notes
Dollars: each point is worth pot / (points awarded + points still open), cancelled checkpoints dropped (the site's
rule). Cents are split by largest remainder, so the ledger adds up to the exact total: $2,500.00 at season end.
Payouts are worked out here from results.json + overrides.json and the draw, without the site's JavaScript.
"""
import csv, hashlib, io, json, os, shutil, sys
from fractions import Fraction
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
sys.path.insert(0, os.path.join(ROOT, 'tests'))
import verify_draw as V  # shuffle / assign, the independent draw code (main() is not called: it would write a fixture)

def arg(k, d=None): return sys.argv[sys.argv.index(k) + 1] if k in sys.argv else d
SEASON = arg('--season', '2026-27'); OUT = os.path.abspath(arg('--out', os.path.join(ROOT, 'archive', SEASON)))
FEED, BEACON = arg('--feed'), arg('--beacon')
J = lambda f: json.load(open(os.path.join(ROOT, f)))
pool, bracket, results = J('pool.json'), J('bracket.json'), J('results.json')
overrides = J('overrides.json') if os.path.exists(os.path.join(ROOT, 'overrides.json')) else []
MOM = ['Q1', 'HALF', 'Q3', 'FINAL']; LABEL = {'Q1': 'End of Q1', 'HALF': 'Halftime', 'Q3': 'End of Q3', 'FINAL': 'Final'}
name = {p['id']: p['name'] for p in pool['players']}
R = pool['draw']['randomness']
owners = V.assign(R, [p['id'] for p in pool['players']])
pts_of = lambda s: pool['points'][str(s['round'])] if isinstance(pool['points'], dict) else pool['points'][s['round']]
cancelled = {o['slot'] for o in overrides if isinstance(o, dict) and o.get('cancelled') is True}
team = bracket.get('teams', {})

def home_is_rows(s, res):
    # Same rule as the site without an ESPN event (core.rowsIsHome): the rows team is home unless bracket.json says
    # espn_home is the cols team. Scores and squares are then written away team first, like the site.
    return s.get('espn_home') != 'cols'

ledger, paid, open_, dropped = [], 0, 0, 0
for s in bracket['slots']:
    res = results.get(s['id']) if isinstance(results.get(s['id']), dict) else None
    d = {'rows': V.shuffle(range(10), R, f"{s['id']}:rows"), 'cols': V.shuffle(range(10), R, f"{s['id']}:cols")}
    pts = pts_of(s)
    rows_n, cols_n = (res or {}).get('rows') or s.get('rows'), (res or {}).get('cols') or s.get('cols')
    for i, m in enumerate(MOM):
        ov = [o for o in overrides if isinstance(o, dict) and o.get('slot') == s['id'] and o.get('moment') == m]
        sc = [ov[-1]['rows'], ov[-1]['cols']] if ov else (res or {}).get('moments', {}).get(m)
        if not sc:
            if s['id'] in cancelled: dropped += pts[i]
            else: open_ += pts[i]
            continue
        r, c = sc
        cell = d['rows'].index(r % 10) * 10 + d['cols'].index(c % 10)
        hr = home_is_rows(s, res)
        away, home = (cols_n, rows_n) if hr else (rows_n, cols_n)
        a_sc, h_sc = (c, r) if hr else (r, c)
        ledger.append({'slot': s['id'], 'date': s['date'], 'game': f"{away} at {home}" if s['round'] else f"{away} vs {home}", 'bowl': s.get('bowl') or '',
                       'checkpoint': LABEL[m], 'score': f"{a_sc}-{h_sc}", 'square': f"{a_sc % 10}-{h_sc % 10}", 'owner': name.get(owners[cell], 'Slush Cup'),
                       'owner_id': owners[cell] or '', 'points': pts[i], 'source': 'override' if ov else 'results.json', 'round': s['round'], 'moment': m})
        paid += pts[i]

total = paid + open_
rate = Fraction(pool['pot'], total) if pool.get('pot') and total else Fraction(0)
# Cents by largest remainder: the ledger adds up to exactly round(paid x rate) cents ($2,500.00 once nothing is open).
exact = [Fraction(x['points']) * rate * 100 for x in ledger]
cents = [int(e) for e in exact]; target = round(sum(exact)); short = target - sum(cents)
for k in sorted(range(len(exact)), key=lambda k: (-(exact[k] - cents[k]), k))[:short]: cents[k] += 1
for x, c in zip(ledger, cents): x['dollars'] = f"{c // 100}.{c % 100:02d}"

rows = {p['id']: {'id': p['id'], 'name': p['name'], 'points': 0, 'cents': 0, 'wins': 0, 'final_wins': 0, 'champ': 0, 'semi': 0} for p in pool['players']}
for x, c in zip(ledger, cents):
    r = rows.get(x['owner_id'])
    if not r: continue
    r['points'] += x['points']; r['cents'] += c; r['wins'] += 1; r['final_wins'] += x['moment'] == 'FINAL'
    r['champ'] += x['points'] if x['round'] == 4 else 0; r['semi'] += x['points'] if x['round'] == 3 else 0
key = lambda r: (-r['points'], -r['champ'], -r['semi'], -r['final_wins'])
order = sorted(rows.values(), key=lambda r: (key(r), r['id']))
for i, r in enumerate(order): r['rank'] = order[i - 1]['rank'] if i and key(order[i - 1]) == key(r) else i + 1
standings = [{'rank': r['rank'], 'name': r['name'], 'points': r['points'], 'dollars': f"{r['cents'] // 100}.{r['cents'] % 100:02d}", 'wins': r['wins'], 'final_wins': r['final_wins'],
              'title_game_points': r['champ'], 'semifinal_points': r['semi']} for r in order]

def write(rel, text):
    p = os.path.join(OUT, rel); os.makedirs(os.path.dirname(p), exist_ok=True)
    open(p, 'w', newline='').write(text)
def csv_text(rows_, cols):
    b = io.StringIO(); w = csv.DictWriter(b, fieldnames=cols, extrasaction='ignore', lineterminator='\n'); w.writeheader(); w.writerows(rows_); return b.getvalue()
dump = lambda o: json.dumps(o, indent=2, ensure_ascii=False) + '\n'

if os.path.isdir(OUT): shutil.rmtree(OUT)  # rebuilt from scratch every time: same inputs, same files
write('ledger.csv', csv_text(ledger, ['date', 'slot', 'bowl', 'game', 'checkpoint', 'score', 'square', 'owner', 'points', 'dollars', 'source']))
write('standings.csv', csv_text(standings, ['rank', 'name', 'points', 'dollars', 'wins', 'final_wins', 'title_game_points', 'semifinal_points']))
write('standings.json', dump(standings))
summary = {'season': SEASON, 'pot': pool.get('pot'), 'players': len(pool['players']), 'games': len(bracket['slots']),
           'games_locked': sum(1 for s in bracket['slots'] if isinstance(results.get(s['id']), dict)), 'games_cancelled': sorted(cancelled),
           'points_awarded': paid, 'points_open': open_, 'points_dropped': dropped, 'points_total': total,
           'dollars_per_point': f"{float(rate):.6f}", 'dollars_awarded': f"{target // 100}.{target % 100:02d}",
           'complete': open_ == 0, 'rule': "share = points x pot / (points awarded + points still open); cancelled checkpoints dropped"}
write('summary.json', dump(summary))
for f in ['results.json', 'overrides.json', 'pool.json', 'bracket.json']:
    if os.path.exists(os.path.join(ROOT, f)): write(f, open(os.path.join(ROOT, f)).read())

# The draw, re-run here
lines = [f"drand round {pool['draw']['round']} ({pool['draw'].get('round_time_utc', '')}), randomness {R}", f"players ({len(pool['players'])}, sorted by id): {', '.join(sorted(name))}", '', 'Squares (row x 10 + column):']
for r_ in range(10): lines.append(' '.join(f"{(owners[r_ * 10 + c] or '-'):>12}" for c in range(10)))
lines += ['', 'Digits per game (rows / cols):'] + [f"{s['id']:6} rows {''.join(map(str, V.shuffle(range(10), R, s['id'] + ':rows')))}  cols {''.join(map(str, V.shuffle(range(10), R, s['id'] + ':cols')))}" for s in bracket['slots']]
write('draw/verify.txt', '\n'.join(lines) + '\n')
if BEACON:
    b = json.load(open(BEACON))
    ok = hashlib.sha256(bytes.fromhex(b['signature'])).hexdigest() == R if b.get('signature') else None
    b = {**b, '_check': 'sha256(signature) == pool.json randomness: ' + ('yes' if ok else 'no' if ok is False else 'no signature in file')}
else:
    b = {'round': pool['draw']['round'], 'randomness': R, 'round_time_utc': pool['draw'].get('round_time_utc'), 'url': f"https://api.drand.sh/public/{pool['draw']['round']}",
         '_note': 'From pool.json. Re-run with --beacon <file saved from the url> to archive the signed beacon itself.'}
write('draw/beacon.json', dump(b))
if FEED:
    for sub in ['issues', 'notes']:
        src = os.path.join(FEED, sub)
        if os.path.isdir(src):
            for f in sorted(os.listdir(src)): write(f'issues/{sub}/{f}' if sub == 'notes' else f'issues/{f}', open(os.path.join(src, f)).read())
write('README.md', f"""# Playoff Squares {SEASON}: season archive

Made by `tools/archive_season.py` from the repo's pool.json, bracket.json, results.json and overrides.json{' and the feed branch' if FEED else ''}.
Running it again with the same inputs gives identical files.

- {summary['games_locked']} of {summary['games']} games locked; {paid:,} points awarded, {open_:,} still open, {dropped:,} dropped (cancelled).
- Each point is worth ${float(rate):.4f}; the ledger adds up to ${summary['dollars_awarded']}{' (the whole pot)' if open_ == 0 else ''}.
- `ledger.csv` lists every payout; `standings.csv` the {'final' if open_ == 0 else 'current'} standings; `draw/` the draw proof; `issues/` The Last Digit.
""")
print(f"archive {OUT}: {len(ledger)} payouts, {paid} points awarded of {total}, ${summary['dollars_awarded']}{' (complete)' if open_ == 0 else ''}")
