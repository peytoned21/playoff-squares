#!/usr/bin/env python3
"""The Last Digit: optional "FROM THE CHAT" section, from the pool's private GroupMe chat.

The chat itself lives in the PRIVATE repo peytoned21/squares-chat (chat/latest.json, first names only).
Never copy raw chat into this public repo: everything this script writes goes to out/<day>/ (gitignored).

  python3 tools/last-digit/chat.py tag    --chat ../squares-chat/chat/latest.json --feed feed --day 2026-12-18 --out out/2026-12-18
  python3 tools/last-digit/chat.py verify out/2026-12-18

tag     Labels each message with the game, quarter, clock and score at the moment it was sent, using ESPN's per-play
        wallclock in feed/raw/<event>.json.gz, and marks lines that can never be used (money, links, phone numbers,
        @mentions, under 3 words, sent before the game day). Writes out/<day>/chat_candidates.json.
        A missing or unreadable chat file writes an empty candidates file; it never fails the run.
verify  Checks copy.json's optional "chat" block: 1-3 lines, each copied word for word from a usable candidate,
        said by that person, first names only, no money or links. On a pass it adds chat.join, the group's invite link
        (from join_url.txt next to the chat file), which render.py shows under the lines. On any problem it REMOVES the chat block from
        copy.json (the original goes to out/<day>/chat_rejected.json) and prints FAIL. It always exits 0: the chat
        section can drop out, but it never holds the issue.

copy.json "chat" block (omit it entirely unless a line is genuinely good):
  "chat": {"sub": "short dek", "intro": "optional one line",
           "lines": [{"name": "Kevin", "text": "<verbatim>", "when": "in the third quarter of Alabama-Cincinnati"}]}
"""
import gzip, json, os, re, sys, glob
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

ET = ZoneInfo('America/New_York')
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
QNAME = {1: 'first quarter', 2: 'second quarter', 3: 'third quarter', 4: 'fourth quarter'}

MONEY = re.compile(r'\$|\b\d+\s*(bucks|dollars?|k)\b|\b(venmo|zelle|cash ?app|paypal|paid|pay|pays|paying|owe|owes|owed|'
                   r'buy[- ]?in|pot|payout|payouts|refund|cash|bucks|money|dollars?)\b', re.I)
LINK = re.compile(r'https?://|www\.|\b[\w-]+\.(com|net|org|io|ly|gg|co|us|edu|gov|me|tv)\b', re.I)
PHONE = re.compile(r'(\+?\d[\d\-\s().]{8,}\d)')
EMAIL = re.compile(r'\S+@\S+\.\S+')


def problems(text):
    """Reasons a line can never go in the email (empty list = usable)."""
    r = []
    if MONEY.search(text): r.append('money talk')
    if LINK.search(text) or EMAIL.search(text): r.append('link or address')
    if PHONE.search(text): r.append('phone number')
    if '@' in text and not EMAIL.search(text): r.append('@mention')
    if len(re.findall(r"[A-Za-z0-9']+", text)) < 3: r.append('under 3 words')
    if len(text) > 280: r.append('too long')
    return r


def last_names():
    """Real last names of players (from the tracker names in the handoff); a verbatim line must not carry one."""
    return {'iwanski', 'thomas', 'epstein', 'gross', 'boyd', 'mckenna', 'zurbruegg', 'arias', 'waller', 'edwards',
            'copp', 'larson', 'harris', 'strang', 'mitchell', 'hodges', 'dejarnette', 'olsen', 'barry', 'foxhall',
            'jones', 'taliaferro'}


def utc(s):
    return datetime.strptime(s.replace('Z', ''), '%Y-%m-%dT%H:%M:%S' if s.count(':') == 2 else '%Y-%m-%dT%H:%M').replace(tzinfo=timezone.utc)


def load_games(feed, day):
    """Games in bracket.json on `day`, each with its plays in wallclock order."""
    br = json.load(open(os.path.join(ROOT, 'bracket.json')))
    out = []
    for s in br['slots']:
        if s.get('date') != day or not s.get('espn_event_id'):
            continue
        p = os.path.join(feed, 'raw', f"{s['espn_event_id']}.json.gz")
        if not os.path.exists(p):
            continue
        try:
            d = json.load(gzip.open(p))
        except Exception:
            continue
        comp = d['header']['competitions'][0]
        side = {c['homeAway']: c['team'].get('location') or c['team'].get('shortDisplayName') for c in comp['competitors']}
        final = (comp.get('status') or {}).get('type', {}).get('completed', False)
        plays = []
        for dr in (d.get('drives') or {}).get('previous', []):
            for pl in dr.get('plays', []):
                if pl.get('wallclock'):
                    plays.append((utc(pl['wallclock']), pl['period']['number'], pl.get('clock', {}).get('displayValue', ''),
                                  pl.get('awayScore', 0), pl.get('homeScore', 0), (pl.get('type') or {}).get('text', '')))
        if not plays:
            continue
        # ESPN's sequence order is right; its wallclocks and scores sometimes aren't (live: a pick-six stamped when it
        # was posted, 17 minutes late; half-updated scores like 0-1 mid-PAT). Cap each play's time at the next
        # play's, and never let a score go down.
        fixed, nxt = [], None
        for pl in reversed(plays):
            t = pl[0] if nxt is None else min(pl[0], nxt)
            fixed.append((t,) + pl[1:]); nxt = t
        plays, aw, hm = [], 0, 0
        for pl in reversed(fixed):
            aw, hm = max(aw, pl[3]), max(hm, pl[4])
            plays.append(pl[:3] + (aw, hm) + pl[5:])
        out.append({'slot': s['id'], 'event': s['espn_event_id'], 'name': f"{side.get('away')}-{side.get('home')}",
                    'away': side.get('away'), 'home': side.get('home'), 'final': final,
                    'start': plays[0][0], 'end': plays[-1][0], 'plays': plays})
    return out


def place(t, g):
    """Where game g stood at time t (UTC), or None if t is outside the game's window."""
    if t < g['start'] - timedelta(minutes=60) or t > g['end'] + timedelta(hours=3):
        return None
    if t < g['start']:
        return {'game': g['name'], 'slot': g['slot'], 'phase': 'pregame', 'when': f"before {g['name']}"}
    if t > g['end'] + timedelta(minutes=5):
        sc = g['plays'][-1]
        return {'game': g['name'], 'slot': g['slot'], 'phase': 'postgame', 'score': f'{sc[3]}-{sc[4]}',
                'when': f"after {g['name']}" + ('' if g['final'] else ' (not final in the feed)')}
    last = [p for p in g['plays'] if p[0] <= t][-1]
    q, clock = last[1], last[2]
    if 'halftime' in last[5].lower() or (q == 2 and last[5].lower().startswith('end')):
        phase, when = 'halftime', f"at halftime of {g['name']}"
    elif q > 4:
        phase, when = 'OT', f"in overtime of {g['name']}"
    else:
        phase, when = f'Q{q}', f"in the {QNAME[q]} of {g['name']}"
    return {'game': g['name'], 'slot': g['slot'], 'phase': phase, 'quarter': q, 'clock': clock,
            'score': f'{last[3]}-{last[4]}', 'when': when}


def tag(args):
    a = dict(zip(args[::2], args[1::2]))
    day, outd = a['--day'], a['--out']
    os.makedirs(outd, exist_ok=True)
    res = {'day': day, 'source': a.get('--chat'), 'games': [], 'candidates': [], 'note': ''}
    try:
        chat = json.load(open(a['--chat']))
        msgs = chat.get('messages') or []
        res['chat_generated_at_et'] = chat.get('generated_at_et')
    except Exception as e:
        res['note'] = f'no chat ({type(e).__name__}); section skipped'
        json.dump(res, open(os.path.join(outd, 'chat_candidates.json'), 'w'), indent=1, ensure_ascii=False)
        print('chat: none (' + res['note'] + ')')
        return
    try:  # the group's invite link lives in the private repo, next to latest.json (never in this public repo)
        ju = open(os.path.join(os.path.dirname(a['--chat']), 'join_url.txt')).read().strip()
        if re.fullmatch(r'https://groupme\.com/join_group/\d+/\w+', ju):
            res['join_url'] = ju
    except OSError:
        pass
    games = load_games(a.get('--feed', 'feed'), day)
    res['games'] = [{'slot': g['slot'], 'game': g['name'], 'final': g['final'],
                     'start_et': g['start'].astimezone(ET).strftime('%H:%M'), 'end_et': g['end'].astimezone(ET).strftime('%H:%M')} for g in games]
    day0 = datetime.strptime(day, '%Y-%m-%d').replace(tzinfo=ET)
    for i, m in enumerate(msgs):
        t = datetime.strptime(m['time_et'], '%Y-%m-%d %H:%M').replace(tzinfo=ET)
        why = problems(m.get('text', ''))
        if t < day0:
            why.append('before the game day')
        hits = [h for h in (place(t.astimezone(timezone.utc), g) for g in games) if h]
        live = [h for h in hits if h['phase'] not in ('pregame', 'postgame')]
        best = live or hits
        c = {'i': i, 'time_et': m['time_et'], 'name': m.get('name'), 'text': m.get('text', ''), 'likes': m.get('likes', 0),
             'usable': not why, 'reasons': why}
        if len(best) == 1:
            c.update({k: v for k, v in best[0].items()})
        elif len(best) > 1:
            c['games'] = [h['game'] for h in best]
            c['when'] = ' and '.join(h['when'] for h in best)
        else:
            c['when'] = 'away from any game'
        res['candidates'].append(c)
    json.dump(res, open(os.path.join(outd, 'chat_candidates.json'), 'w'), indent=1, ensure_ascii=False)
    n = sum(c['usable'] for c in res['candidates'])
    print(f"chat: {len(msgs)} messages, {n} usable, {len(games)} games -> {os.path.join(outd, 'chat_candidates.json')}")


def verify(d):
    cp_path = os.path.join(d, 'copy.json')
    Cp = json.load(open(cp_path))
    ch = Cp.get('chat')
    if not ch:
        print('chat: NONE (no section today)')
        return
    errs = []
    join = None
    try:
        CC = json.load(open(os.path.join(d, 'chat_candidates.json')))
        cands, join = CC['candidates'], CC.get('join_url')
    except Exception:
        cands, _ = [], errs.append('no chat_candidates.json (run chat.py tag first)')
    ch.pop('join', None)  # only verify sets this, from the private repo's join_url.txt
    lines = ch.get('lines') if isinstance(ch, dict) else None
    if not isinstance(lines, list) or not 1 <= len(lines) <= 3:
        errs.append('chat.lines must have 1 to 3 lines')
        lines = lines if isinstance(lines, list) else []
    ln = last_names()
    for i, l in enumerate(lines):
        name, text = (l.get('name') or '').strip(), l.get('text') or ''
        match = [c for c in cands if c['text'] == text and c['name'] == name]
        if not match:
            errs.append(f'line {i + 1}: not word for word from {name or "?"} in the chat')
        elif not any(c['usable'] for c in match):
            errs.append(f'line {i + 1}: marked unusable ({", ".join(match[0]["reasons"])})')
        if not re.fullmatch(r"[A-Z][a-zA-Z'-]+", name):
            errs.append(f'line {i + 1}: name "{name}" is not a single first name')
        if problems(text):
            errs.append(f'line {i + 1}: {", ".join(problems(text))}')
        words = {w.lower() for w in re.findall(r"[A-Za-z']+", text + ' ' + (l.get('when') or '') + ' ' + name)}
        if words & ln:
            errs.append(f'line {i + 1}: contains a last name')
        if not (l.get('when') or '').strip():
            errs.append(f'line {i + 1}: missing "when"')
    for k in ('sub', 'intro'):  # our own words: payouts and points are fine, settling up is Peyton's business
        if re.search(r'\b(venmo|zelle|paypal|owe|owes|owed|buy[- ]?in|paid up)\b', ch.get(k) or '', re.I):
            errs.append(f'chat.{k}: talks about paying or owing')
    if errs:
        json.dump({'chat': ch, 'reasons': errs}, open(os.path.join(d, 'chat_rejected.json'), 'w'), indent=1, ensure_ascii=False)
        del Cp['chat']
        json.dump(Cp, open(cp_path, 'w'), indent=1, ensure_ascii=False)
        print('chat: FAIL, section removed (the issue sends without it):')
        for e in errs:
            print('  ' + e)
    else:
        if join:
            ch['join'] = join
        json.dump(Cp, open(cp_path, 'w'), indent=1, ensure_ascii=False)
        print(f'chat: PASS ({len(lines)} line{"s" if len(lines) > 1 else ""})' + ('' if join else '; no invite link found, section shows without it'))


if __name__ == '__main__':
    if len(sys.argv) < 2 or sys.argv[1] not in ('tag', 'verify'):
        print(__doc__); sys.exit(2)
    tag(sys.argv[2:]) if sys.argv[1] == 'tag' else verify(sys.argv[2])
