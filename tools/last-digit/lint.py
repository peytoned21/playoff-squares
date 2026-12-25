#!/usr/bin/env python3
"""The Last Digit: check copy.json before rendering. Blocks the known AI-writing tells and flags numbers that
aren't in the day's data.

  python3 tools/last-digit/lint.py out/2026-12-15 [--feed feed]

Also checks claims: "<person> won/took <checkpoint>" must match facts.json (owner, winning chip, points, dollars).
ERROR lines must be fixed. WARN lines must each be checked (fix it, or confirm it's right). Exit code 1 if any ERROR.
With --feed, numbers are also checked against feed/games/<event>.json, and phrases are compared with the last three
issues saved in feed/issues/ (see README: each issue's copy.json is saved there after drafting).
"""
import json, os, re, sys, glob

d = sys.argv[1]
feed = sys.argv[sys.argv.index('--feed') + 1] if '--feed' in sys.argv else None
F = json.load(open(os.path.join(d, 'facts.json')))
Cp = json.load(open(os.path.join(d, 'copy.json')))
errors, warns = [], []

# ---- every piece of prose in copy.json, with where it came from ----
SKIP = {'slot', 'people', 'board', 'everyone',
        'reconstructed', 'reconstructed_from', 'sent_by_hand', 'sent_message_id', 'sent_at', 'held_reasons', 'record_only'}  # archive bookkeeping, not prose
texts = []
def walk(x, path):
    if isinstance(x, str):
        texts.append((path, x))
    elif isinstance(x, list):
        for i, v in enumerate(x): walk(v, f'{path}[{i}]')
    elif isinstance(x, dict):
        for k, v in x.items():
            if k in SKIP: continue
            if path == 'chat' and k == 'join': continue  # invite URL, set by chat.py verify
            if path.startswith('chat.lines') and k in ('name', 'text', 'id', 'from_day'): continue  # verbatim chat and its ids: chat.py verify checks them
            walk(v, f'{path}.{k}' if path else k)
walk(Cp, '')
prose = [(p, t) for p, t in texts if not p.startswith('tiles')]
allprose = '\n'.join(t for _, t in prose)
clean = lambda t: re.sub(r'\{(\d)-(\d)!?\}', r'\1-\2', t.replace('**', ''))

# ---- hard rules ----
for p, t in texts:
    if '—' in t or '–' in t:
        errors.append(f'{p}: em/en dash. Use a period, comma or parentheses: "{t[:80]}"')

BANNED = ['nail-biter', 'nail biter', 'rollercoaster', 'roller coaster', 'down to the wire', 'when the dust settled',
          'game of inches', 'edge of your seat', 'edge of their seat', 'heart-stopping', 'thrilling', 'stunning', 'wild ride',
          'fate had other plans', 'cruel twist', 'the rest is history', 'buckle up', 'masterclass', 'tale of two halves',
          "it's worth noting", 'it is worth noting', 'needless to say', 'at the end of the day', 'dive into', 'delve',
          'testament to', 'tapestry', 'little did', 'as luck would have it', 'without further ado', 'in a nutshell',
          'all eyes', 'the stuff of legend', 'unforgettable', 'electrifying', 'a reminder that', 'make no mistake',
          'that said,', 'in conclusion', 'when all was said and done', 'a rollercoaster']
low = allprose.lower()
for b in BANNED:
    for m in re.finditer(re.escape(b), low):
        ctx = allprose[max(0, m.start() - 30): m.end() + 30].replace('\n', ' ')
        errors.append(f'banned phrase "{b}": "...{ctx}..."')

for p, t in prose:
    for m in re.finditer(r"\b(not (just |only |simply )?[^.;!?]{1,40}?,? but\b|(isn't|wasn't|it's not|it wasn't)\b[^.;!?]{1,40}[,;] (it's|it was)\b)", t, re.I):
        errors.append(f'{p}: "not X but Y" construction: "{m.group(0)}"')

# ---- headline and dek ----
for k in ('headline', 'dek', 'subject'):
    t = Cp.get(k) or ''
    if re.search(r'\b[\w\']+, [\w\' ]+,? and [\w\']+', t):
        errors.append(f'{k}: reads as a group of three: "{t}"')
    if t.endswith('!'):
        warns.append(f'{k}: ends with an exclamation point')
if Cp.get('headline') and not any(r['name'] in Cp['headline'] for r in F.get('standings', [])):
    warns.append('headline names no one in the pool (house style: name a person and say what happened)')

# ---- subject line and preheader ----
subj, pre = (Cp.get('subject') or '').strip(), (Cp.get('preheader') or '').strip()
if not subj: errors.append('no subject: write one fresh (STYLE.md "Subject line")')
else:
    if len(subj) > 55: errors.append(f'subject is {len(subj)} characters (keep it under 50): "{subj}"')
    if subj.lower().startswith('the last digit'): errors.append('subject has a brand prefix; drop it')
    if subj == (Cp.get('headline') or '').strip(): warns.append('subject is the same as the headline; the subject should make people open it')
    if subj.isupper() or re.search(r'[\U0001F300-\U0001FAFF]', subj): errors.append('subject uses all caps or emoji')
    if re.search(r"(?i)you won't believe|recap\b|^breaking", subj): errors.append(f'clickbait or label-y subject: "{subj}"')
if not pre: warns.append('no preheader: add "Plus: <the second-best story>"')
elif len(pre) > 90: warns.append(f'preheader is {len(pre)} characters (aim under 70)')

# ---- rhythm ----
paras = [clean(t) for p, t in prose if len(t) > 60]
sents = [s.strip() for t in paras for s in re.split(r'(?<=[.!?])\s+', t) if len(s.strip()) > 3]
openers = {}
for s in sents:
    w = ' '.join(s.split()[:2]).lower().strip('",')
    openers[w] = openers.get(w, 0) + 1
for w, n in openers.items():
    if n >= 4: warns.append(f'{n} sentences open with "{w}". Vary them.')
run = 1
for a, b in zip(sents, sents[1:]):
    run = run + 1 if a.split()[:1] == b.split()[:1] else 1
    if run == 3: warns.append(f'three sentences in a row start with "{a.split()[0]}"')
if len(sents) >= 8:
    lens = [len(s.split()) for s in sents]
    mean = sum(lens) / len(lens); sd = (sum((x - mean) ** 2 for x in lens) / len(lens)) ** .5
    if sd < 4.5: warns.append(f'sentence lengths are too even (avg {mean:.0f} words, spread {sd:.1f}). Mix short and long.')
excl = clean(allprose).count('!')  # {3-9!} chips aren't exclamation points
if excl > 2: warns.append(f'{excl} exclamation points (max 2 per issue)')
colons = len(re.findall(r'[a-z]: [a-z]', allprose))
if colons > 4: warns.append(f'{colons} mid-sentence colons. Rewrite some as two sentences.')
ends_q = sum(1 for t in paras if t.rstrip().endswith('?'))
if ends_q > 2: warns.append(f'{ends_q} paragraphs end on a question')
words = len(re.findall(r"[A-Za-z0-9']+", allprose))
# Dollars only (Dec 19, Peyton): the pool's money is never written as points. "Scored 21 points" about football is fine.
for p, t in prose:
    for m in re.finditer(r'\b\d[\d,]*[- ](?:points?|pts)\b', t):
        warns.append(f'{p}: "{m.group(0)}": write pool winnings in dollars, never points (fine only for a football score)')
ngames = len([g for g in F.get('games', []) if g.get('payouts')])
cap = 1300 if ngames >= 3 else 850
if words > cap: warns.append(f'{words} words of copy (aim under {cap} for a {ngames}-game day). Cut.')

# ---- numbers and squares against the data ----
known = set()
def harvest(x):
    if isinstance(x, bool) or x is None: return
    if isinstance(x, (int, float)):
        known.add(str(round(x)) if float(x).is_integer() else str(x))
        if 0 <= x <= 1:  # probabilities -> how they'd be written
            for v in (x * 100, ):
                known.update({str(round(v)), f'{v:.1f}', str(int(v))})
        if abs(x) >= 1: known.update({str(round(x)), f'{x:,.0f}'})
    elif isinstance(x, str):
        for m in re.findall(r'\d[\d,]*(?:\.\d+)?', x): known.add(m.replace(',', '')); known.add(m)
    elif isinstance(x, list):
        for v in x: harvest(v)
    elif isinstance(x, dict):
        for v in x.values(): harvest(v)
harvest(F)
pot, total = (F.get('pool') or {}).get('pot'), F.get('points_total')
if pot and total:  # dollar figures for any points value
    for v in list(known):
        try: f = float(v) * pot / total; known.update({str(round(f)), f'{f:.2f}', f'{f:,.2f}'})
        except ValueError: pass
if feed:
    for g in F.get('games', []):
        ev = g.get('event_id')
        if ev and os.path.exists(os.path.join(feed, 'games', f'{ev}.json')):
            harvest(json.load(open(os.path.join(feed, 'games', f'{ev}.json'))))
# School notes the morning task wrote (README "Background reading"): their facts count as data too.
notes_dir = os.path.join(d, 'notes')
if os.path.isdir(notes_dir):
    for fn in sorted(os.listdir(notes_dir)):
        if fn.endswith('.json'): harvest(json.load(open(os.path.join(notes_dir, fn))))
facts_text = json.dumps(F)
for p, t in prose:
    for sq in re.findall(r'\{(\d-\d)!?\}', t):
        if f'"{sq}"' not in facts_text: warns.append(f'{p}: square {{{sq}}} isn\'t in facts.json')
    for m in re.finditer(r'(?<![\w{-])\$?(\d[\d,]*(?:\.\d+)?)%?', clean(t)):
        n = m.group(1).replace(',', '')
        try: fv = float(n)
        except ValueError: continue
        if fv <= 12 or n in ('2026', '2027', '2025') or n in known: continue
        warns.append(f'{p}: "{m.group(0)}" not found in the data. Check it.')

# ---- claims: "<person> won/took <payout>" must match facts.json (Release 2.7) ----
# A sentence that names a person as winning a checkpoint (first quarter, half, third quarter, final) must match that
# payout's owner in the game it's about; a square chip, "N points" or "$N" in the same claim must match too.
# The game is the one the sentence names (bowl or team), else the section's slot (lead, games.<slot>, heartbreak,
# play), else any of the day's games. Claims about another day (a weekday name, "last week") are skipped.
MOMW = [('Q1', r'first quarter|1st quarter|\bQ1\b|opening quarter'), ('HALF', r'\bhalf(?:time)?\b'),
        ('Q3', r'third quarter|3rd quarter|\bQ3\b'), ('FINAL', r'\bfinal\b')]
WINV = r'won|wins|win|took|takes|take|collected|collects|cashed|cashes|claimed|claims|got paid|gets paid|was paid'
GOTO = r'went to|goes to|go to|belonged to|belongs to|paid'
PAST = re.compile(r'\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday|last week|earlier this|on day one|season opener)\b', re.I)
names = sorted({r['name'] for r in F.get('standings', [])}, key=len, reverse=True)
NAMERE = '|'.join(re.escape(n) for n in names) or r'(?!x)x'
day_games = [g for g in F.get('games', []) if g.get('payouts')]
def game_keys(g):
    ks = {g.get('bowl'), g.get('bowl_full'), g.get('rows'), g.get('cols'), (g.get('venue') or '').split(',')[0]}
    if g.get('bowl'):
        ks.add(re.sub(r'\s+(Bowl|Classic|Game)$', '', g['bowl'])); ks.add(' '.join(g['bowl'].split()[-2:]))
    for t in ('away_team', 'home_team'):
        if g.get(t): ks.add(g[t].get('name'))
    return {k for k in ks if k and len(k) > 3}
def path_slot(p):
    m = re.match(r'games\.(\w+)', p)
    if m: return m.group(1)
    for sec in ('lead', 'heartbreak', 'play'):
        if p.startswith(sec): return (Cp.get(sec) or {}).get('slot')
    return None
def money(pts): return round(pts * pot / total) if pot and total else None
def check_claim(p, sent, who, span, games):
    inspan = [g for g in day_games if any(k.lower() in span.lower() for k in game_keys(g))]
    if inspan: games = inspan  # "won the Veterans Bowl final" names its own game
    mom = [m for m, rx in MOMW if re.search(rx, span, re.I)]
    for m in mom:
        own = [(g, x) for g in games for x in g['payouts'] if x['moment'] == m]
        if not own: continue
        mine = [(g, x) for g, x in own if x['owner'] == who]
        if not mine:
            real = ', '.join(sorted({f"{g.get('bowl') or g['slot']} {m}: {x['owner']}" for g, x in own}))
            errors.append(f'{p}: claim says {who} won the {m} but facts.json has {real}: "{sent.strip()[:110]}"'); continue
        g, x = mine[0]
        for sq in re.findall(r'\{(\d-\d)!?\}', span):
            if sq != x['square'] and not any(y['square'] == sq and y['owner'] == who for _, y in mine):
                errors.append(f'{p}: claim puts {who}\'s {m} on {{{sq}}} but the winning square was {{{x["square"]}}}: "{sent.strip()[:110]}"')
        ok_pts = {x['points']} | {sum(y['points'] for y in g['payouts'] if y['owner'] == who)}
        ok_pts |= {sum(y['points'] for gg in day_games for y in gg['payouts'] if y['owner'] == who)}
        ok_pts |= {r['points'] for r in F.get('standings', []) if r['name'] == who}
        for n in re.findall(r'\b(\d+) (?:points|pts)\b', span):
            if int(n) not in ok_pts:
                errors.append(f'{p}: claim gives {who} {n} points for the {m}; facts.json has {x["points"]} (day/season totals {sorted(ok_pts - {x["points"]})}): "{sent.strip()[:110]}"')
        ok_usd = {money(v) for v in ok_pts} | {round(r.get('dollars') or -1) for r in F.get('standings', []) if r['name'] == who}
        # A claim about one payout gets that payout's amount only, unless the sentence also says it's a total (audit #16:
        # "Mike won the Gasparilla final for $22" passed because $22 was his game total).
        if not re.search(r'\b(total|in all|all told|for the (day|night|game|season)|on the (day|night)|so far|season|game total|whole game|sweep|combined|altogether|overall)\b', span, re.I):
            ok_usd = {money(x['points'])} | {money(y['points']) for _, y in mine}
        for n in re.findall(r'\$(\d[\d,]*(?:\.\d\d)?)', span):
            n = round(float(n.replace(',', '')))
            if pot and total and n not in ok_usd:
                errors.append(f'{p}: claim gives {who} ${n} for the {m}; that payout is ${money(x["points"])}: "{sent.strip()[:110]}"')
        sc = re.findall(r'(?<![\d{-])(\d{1,3})-(\d{1,3})(?![\d}])', re.sub(r'\{\d-\d!?\}', ' ', span))
        if sc and not any(sorted(map(int, s)) == sorted(x['score']) for s in sc) and len(sc) == 1 and int(sc[0][0]) + int(sc[0][1]) > 9:
            errors.append(f'{p}: claim says {who}\'s {m} came at {"-".join(sc[0])} but that payout\'s score was {x["score"][0]}-{x["score"][1]}: "{sent.strip()[:110]}"')
for p, t in prose:
    if p.startswith(('next_up', 'everyone_note', 'signoff', 'preheader', 'subject', 'race_note')): continue
    for sent in re.split(r'(?<=[.!?])\s+(?=[A-Z*(\[{])', t.replace('**', '')):
        if PAST.search(sent): continue
        named = [g for g in day_games if any(k.lower() in sent.lower() for k in game_keys(g))]
        slot = path_slot(p)
        games = named or [g for g in day_games if g['slot'] == slot] or day_games
        # "<Name> ... won/took the <moment> ..." (subject first)
        for m in re.finditer(rf'(?<![\w.])({NAMERE})(?![\w])(?:\'s?)?[^.;:()]{{0,40}}?\b(?:{WINV})\b([^;()]*?)(?=(?:,| but | while | then |\(|;|$))', sent, re.I):
            who = next(n for n in names if n.lower() == m.group(1).lower())
            pre = m.group(0)[:m.start(2) - m.start(0)]
            if re.search(r'\b(to|would|could|might|needed|need|needs|chance|shot|odds|if|until)\s+\w*\s*$|%', pre, re.I): continue  # "was 91% to win", "would have taken"
            check_claim(p, sent, who, m.group(2), games)
        # "the <moment> went to / paid <Name>"
        for m in re.finditer(rf'((?:{"|".join(rx for _, rx in MOMW)})[^.;()]{{0,50}}?\b(?:{GOTO})\s+(?:the\s+)?(?:\$\d+\s+to\s+)?)({NAMERE})(?![\w])', sent, re.I):
            who = next(n for n in names if n.lower() == m.group(2).lower())
            check_claim(p, sent, who, m.group(1), games)

# ---- 5.7: "today"/"tonight" only for games on the send date ----
import datetime as _dt
try:
    send = (_dt.date.fromisoformat(F['day']) + _dt.timedelta(days=1)).isoformat()
    nd = (F.get('next') or {}).get('date')
    if nd and nd != send:
        for p, t in prose:
            if p.startswith(('next_up', 'everyone_note', 'race_note', 'storylines', 'bullets')) and re.search(r'\b(today|tonight|this afternoon|this evening)\b', t, re.I):
                errors.append(f'{p}: says "{re.search(r"(today|tonight|this afternoon|this evening)", t, re.I).group(1)}" but the next games are on {nd}, not the send date {send}; name the day')
except (KeyError, ValueError):
    pass

# ---- repeats from the last three issues ----
if feed:
    prev = sorted(glob.glob(os.path.join(feed, 'issues', '*.json')))
    prev = [f for f in prev if os.path.basename(f) < os.path.basename(d.rstrip('/')) + '.json'][-3:]
    def grams(t):
        w = re.findall(r"[a-z']+", t.lower())
        return {' '.join(w[i:i + 5]) for i in range(len(w) - 4)}
    mine = grams(allprose)
    for f in prev:
        try: old = json.load(open(f))
        except Exception: continue
        ot = []
        def w2(x):
            if isinstance(x, str): ot.append(x)
            elif isinstance(x, list): [w2(v) for v in x]
            elif isinstance(x, dict): [w2(v) for k, v in x.items() if k not in SKIP]
        w2(old)
        rep = sorted(mine & grams('\n'.join(ot)))
        rep = [r for r in rep if not re.search(r"\b(that's it for today|reply with complaints|good morning)\b", r)]
        if rep: warns.append(f'repeats {len(rep)} phrase(s) from {os.path.basename(f)}: ' + '; '.join(f'"{r}"' for r in rep[:5]))
        if Cp.get('heartbreak') and old.get('heartbreak'):
            a = (Cp['heartbreak'].get('label') or '').split()[:1]; b = (old['heartbreak'].get('label') or '').split()[:1]
            if a and a == b: warns.append(f'HEARTBREAK features {a[0]} again (also in {os.path.basename(f)}); rotate people')

# ---- visuals: vary them day to day ----
def visuals(c):
    v = set()
    L = c.get('lead') or {}
    if L.get('chart'): v.add('lead chart')
    if L.get('board', True): v.add('board')
    if (c.get('heartbreak') or {}).get('chart'): v.add('heartbreak chart')
    if c.get('play'): v.add(f"play card ({(c['play'].get('style') or 'team')})")
    return v
today = visuals(Cp)
if len(today) < 2: warns.append(f'only {len(today)} visual(s) today ({", ".join(sorted(today)) or "none"}); use 2-3')
if feed:
    prev = sorted(glob.glob(os.path.join(feed, 'issues', '*.json')))
    prev = [f for f in prev if os.path.basename(f) < os.path.basename(d.rstrip('/')) + '.json']
    if prev:
        try:
            last = visuals(json.load(open(prev[-1])))
            if last == today: warns.append(f'same visuals as {os.path.basename(prev[-1])} ({", ".join(sorted(today))}); change at least one')
        except Exception: pass

if feed and subj:
    prev = sorted(f for f in glob.glob(os.path.join(feed, 'issues', '*.json')) if os.path.basename(f) < os.path.basename(d.rstrip('/')) + '.json')
    if prev:
        try:
            ps = (json.load(open(prev[-1])).get('subject') or '')
            shape = lambda t: ('q' if t.rstrip().endswith('?') else 'x') + ('n' if re.search(r'\d', t) else '') + ('p' if "'s " in t else '')
            if ps and shape(ps) == shape(subj) and ps.split()[:1] == subj.split()[:1]: warns.append(f'subject has the same shape and opening as yesterday\'s ("{ps}"); vary it')
        except Exception: pass
if not os.path.exists(os.path.join(d, 'stories.md')):
    warns.append('no stories.md: do the story hunt (README) before writing')
elif len([l for l in open(os.path.join(d, 'stories.md')) if l.strip().startswith(('-', '*', '1', '2', '3', '4', '5', '6', '7', '8', '9'))]) < 8:
    warns.append('stories.md has fewer than 8 candidates')

# ---- background reading is facts only, never wording: no 7-word run copied from a recap or school notes ----
bg = []
if feed:
    for g in F.get('games', []):
        ev = g.get('event_id'); fp = ev and os.path.join(feed, 'games', f'{ev}.json')
        if fp and os.path.exists(fp): bg.append(((json.load(open(fp)).get('recap') or {}).get('text') or ''))
if os.path.isdir(notes_dir):  # (this shared a variable with the next game date, so it never ran, and crashed when no games were left)
    for fn in sorted(os.listdir(notes_dir)):
        if fn.endswith('.json'): bg.append(json.dumps(json.load(open(os.path.join(notes_dir, fn)))))
W = lambda t: re.findall(r"[a-z0-9']+", t.lower())
bgrams = set()
for t in bg:
    w = W(t); bgrams.update(' '.join(w[i:i + 7]) for i in range(len(w) - 6))
for p, t in prose:
    w = W(clean(t))
    hit = next((' '.join(w[i:i + 7]) for i in range(len(w) - 6) if ' '.join(w[i:i + 7]) in bgrams), None)
    if hit: errors.append(f'{p}: copies wording from the recap or school notes ("{hit}"); use the fact, in our own words')

for e in errors: print('ERROR', e)
for w in warns: print('WARN ', w)
print(f'lint: {len(errors)} error(s), {len(warns)} warning(s), {words} words')
sys.exit(1 if errors else 0)
