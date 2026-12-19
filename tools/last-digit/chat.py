#!/usr/bin/env python3
"""The Last Digit: the pool's private GroupMe chat as an optional editorial source, and the optional FROM THE CHAT section.

The chat itself lives in the PRIVATE repo peytoned21/squares-chat (chat/latest.json, first names only).
Never copy raw chat into this public repo: tag and verify write only to out/<day>/ (gitignored), and `public`/`scrub`
exist so nothing from the chat reaches the public feed branch.

  python3 tools/last-digit/chat.py tag    --chat ../squares-chat/chat/latest.json --feed feed --day 2026-12-18 --out out/2026-12-18
  python3 tools/last-digit/chat.py verify out/2026-12-18
  python3 tools/last-digit/chat.py public out/2026-12-18/copy.json feed/issues/2026-12-18.json   # copy without any chat text
  python3 tools/last-digit/chat.py scrub  out/2026-12-18 feed/issues/2026-12-18-stories.md ...  # blank out any chat text

tag     Labels each message with the game, quarter, clock and score when it was sent (ESPN per-play wallclock), the play
        just before and just after it, a flag when two games were live at once, and, when the speaker is a known player
        (`player` from the private roster) and facts.json is in --out, their squares in that game, their chance at the
        open payout just before the message, the payout's winner and their best chance at it later. Marks lines that
        can't be used: money, links, phone numbers, @mentions, sent before the game day; under 3 words is usable only
        inside an exchange. Adds a summary (messages, distinct speakers, most-liked, busiest game). Writes
        out/<day>/chat_candidates.json. A missing or unreadable chat file writes an empty candidates file.
verify  Checks copy.json's optional "chat" block: 1-3 lines, each word for word from its candidate (by "id" when given,
        required when the same words appear twice), said by that person, first names only, no money or links; a short
        line only next to a longer line from the same stretch of the same game; a callback ("from_day") only to a line
        in the private archive squares-chat/used/<day>.json. On a pass it adds chat.join, the group's invite link (from
        join_url.txt next to the chat file). On any problem it REMOVES the block (original to chat_rejected.json) and
        prints FAIL. It always exits 0: the chat section can drop out, but it never holds the issue.
public  Writes a copy of copy.json with the whole chat block replaced by {"chat_included": true, "chat_line_count": N}.
scrub   Replaces, in place, every chat message's text (and the chat block's sub/intro/when) found in the given files
        with "[chat]". Run it on anything bound for the public repo: stories.md, hold.json.

copy.json "chat" block (omit it unless a line is genuinely good):
  "chat": {"sub": "short dek", "intro": "optional one line",
           "lines": [{"id": "<candidate id>", "name": "Kevin", "text": "<verbatim>", "when": "in the third quarter of ..."}]}
"""
import hashlib
import gzip, json, os, re, sys
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

ET = ZoneInfo('America/New_York')
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
QNAME = {1: 'first quarter', 2: 'second quarter', 3: 'third quarter', 4: 'fourth quarter'}
MOMENT_OF_Q = {1: 'Q1', 2: 'HALF', 3: 'Q3', 4: 'FINAL'}

MONEY = re.compile(r'\$|\b\d+\s*(bucks|dollars?|k)\b|\b(venmo|zelle|cash ?app|paypal|paid|pay|pays|paying|owe|owes|owed|'
                   r'buy[- ]?in|pot|payout|payouts|refund|cash|bucks|money|dollars?)\b', re.I)
LINK = re.compile(r'https?://|www\.|\b[\w-]+\.(com|net|org|io|ly|gg|co|us|edu|gov|me|tv)\b', re.I)
PHONE = re.compile(r'(\+?\d[\d\-\s().]{8,}\d)')
EMAIL = re.compile(r'\S+@\S+\.\S+')
SHORT = 'under 3 words'
JOIN_RE = r'https://groupme\.com/join_group/\d+/\w+'


def problems(text):
    """Reasons a line can't go in the email (empty list = usable). SHORT alone means: only inside an exchange."""
    r = []
    if MONEY.search(text): r.append('money talk')
    if LINK.search(text) or EMAIL.search(text): r.append('link or address')
    if PHONE.search(text): r.append('phone number')
    if '@' in text and not EMAIL.search(text): r.append('@mention')
    if len(re.findall(r"[A-Za-z0-9']+", text)) < 3: r.append(SHORT)
    if len(text) > 280: r.append('too long')
    return r


def _lnh(w):
    return hashlib.sha256(('squares:' + w.lower()).encode()).hexdigest()[:16]


def last_names():
    """Hashes of players' real last names (plus the test decoy "whitfield"); a quoted line or its caption must not
    carry one. Kept as hashes so the public repo doesn't list anyone's surname. Check words with _lnh()."""
    return {'024289b29b3b9496', '02872fb3947d34b6', '18e8ea0370931d71', '1ba36cfc6af56604',
            '24210d5600fcc740', '28f0c0177ff4363b', '313fa41ea413fd2c', '44f51f3dc967afeb',
            '47d00e9df25664fe', '4c0cea3bd194e0fc', '55b232530b455a88', '6ddbff77cde836c5',
            '7e70e3a75a64dbb8', '8e44570ca1504b09', '93f4c23aab201cfd', 'a322acda697abd70',
            'a3a29af04011fda7', 'a8a4039919786aca', 'b96515902e99821f', 'c3553419e3e9a14a',
            'ce89419acc7e1401', 'd043a853dd4415fe', 'e5b3eaf85dd7bd0f'}


def utc(s):
    return datetime.strptime(s.replace('Z', ''), '%Y-%m-%dT%H:%M:%S' if s.count(':') == 2 else '%Y-%m-%dT%H:%M').replace(tzinfo=timezone.utc)


def et(s):
    """'YYYY-MM-DD HH:MM:SS' (from Dec 19) or 'YYYY-MM-DD HH:MM' (older files)."""
    return datetime.strptime(s, '%Y-%m-%d %H:%M:%S' if s.count(':') == 2 else '%Y-%m-%d %H:%M').replace(tzinfo=ET)


def clock_s(c):
    try:
        m, s = c.split(':'); return int(m) * 60 + int(s)
    except (ValueError, AttributeError):
        return None


def load_games(feed, day):
    """Games in bracket.json on `day`, each with its plays in ESPN sequence order and repaired times/scores."""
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
                                  pl.get('awayScore', 0), pl.get('homeScore', 0), (pl.get('type') or {}).get('text', ''),
                                  (pl.get('text') or '')[:110]))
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


def brief(pl):
    return {'q': pl[1], 'clock': pl[2], 'score': f'{pl[3]}-{pl[4]}', 'type': pl[5], 'text': pl[6],
            'time_et': pl[0].astimezone(ET).strftime('%H:%M:%S')}


def place(t, g):
    """Where game g stood at time t (UTC), or None if t is outside the game's window."""
    if t < g['start'] - timedelta(minutes=60) or t > g['end'] + timedelta(hours=3):
        return None
    if t < g['start']:
        return {'game': g['name'], 'slot': g['slot'], 'phase': 'pregame', 'when': f"before {g['name']}",
                'next_play': brief(g['plays'][0])}
    if t > g['end'] + timedelta(minutes=5):
        sc = g['plays'][-1]
        return {'game': g['name'], 'slot': g['slot'], 'phase': 'postgame', 'score': f'{sc[3]}-{sc[4]}',
                'when': f"after {g['name']}" + ('' if g['final'] else ' (not final in the feed)'), 'prev_play': brief(sc)}
    before = [p for p in g['plays'] if p[0] <= t]
    after = [p for p in g['plays'] if p[0] > t]
    last = before[-1]
    q, clock = last[1], last[2]
    if 'halftime' in last[5].lower() or (q == 2 and last[5].lower().startswith('end')):
        phase, when = 'halftime', f"at halftime of {g['name']}"
    elif q > 4:
        phase, when = 'OT', f"in overtime of {g['name']}"
    else:
        phase, when = f'Q{q}', f"in the {QNAME[q]} of {g['name']}"
    r = {'game': g['name'], 'slot': g['slot'], 'phase': phase, 'quarter': q, 'clock': clock,
         'score': f'{last[3]}-{last[4]}', 'when': when, 'prev_play': brief(last),
         'secs_after_prev_play': int((t - last[0]).total_seconds())}
    if after:
        r['next_play'] = brief(after[0])
    return r


def speaker_context(F, slot, board, c):
    """The speaker's stake in this game when they posted: their squares, their chance at the open payout just
    before the message (play-by-play odds), the best chance they reached later in that window, and who won it."""
    if not F or not board:
        return None
    g = next((x for x in F.get('games', []) if x['slot'] == slot), None)
    grid = (F.get('grids') or {}).get(slot)
    if not g or not grid:
        return None
    rows, cols, owners = grid['rows'], grid['cols'], grid['owners']
    rh = g.get('rows_is_home', True)
    sq = sorted(f'{cols[i % 10]}-{rows[i // 10]}' if rh else f'{rows[i // 10]}-{cols[i % 10]}'
                for i, o in enumerate(owners) if o == board)
    out = {'board_name': board, 'squares_away_home': sq}
    q, clk = c.get('quarter'), clock_s(c.get('clock'))
    if c.get('phase') == 'pregame':
        q, clk = 1, 900
    if c.get('phase') == 'halftime':
        q, clk = 3, 900
    if q and q <= 4 and clk is not None:
        mom = MOMENT_OF_Q[q]
        T = (q - 1) * 900 + (900 - clk)
        ch = (g.get('moment_chart') or {}).get(mom) or []
        before = [p for tt, p in ch if tt <= T]
        later = [p for tt, p in ch if tt > T]
        pay = next((p for p in g.get('payouts', []) if p['moment'] == mom), None)
        out['open_payout'] = mom
        if before:
            b = before[-1]
            out['chance_before'] = b.get(board, 0)
            if b:
                lead = max(b.items(), key=lambda kv: kv[1])
                out['favorite_then'] = [lead[0], lead[1]]
        if later:
            out['best_chance_later'] = max(p.get(board, 0) for p in later)
        if pay:
            out['payout_winner'] = pay['owner']; out['payout_square'] = pay['square']; out['won_it'] = pay['owner'] == board
        else:
            out['payout_winner'] = None  # not decided in the feed
    return out


def summarize(cands):
    speakers = {}
    for c in cands:
        speakers[c['name']] = speakers.get(c['name'], 0) + 1
    by_game = {}
    for c in cands:
        if c.get('game') and c.get('phase') not in ('pregame', 'postgame'):
            by_game[c['game']] = by_game.get(c['game'], 0) + 1
    liked = sorted((c for c in cands if c.get('likes')), key=lambda c: -c['likes'])[:5]
    return {'messages': len(cands), 'distinct_speakers': len(speakers), 'by_speaker': speakers,
            'live_messages_by_game': by_game, 'most_liked': [{'id': c['id'], 'name': c['name'], 'likes': c['likes']} for c in liked],
            'usable': sum(c['usable'] for c in cands), 'short_exchange_only': sum(c.get('exchange_only', False) for c in cands)}


def tag(args):
    a = dict(zip(args[::2], args[1::2]))
    day, outd = a['--day'], a['--out']
    os.makedirs(outd, exist_ok=True)
    res = {'day': day, 'source': os.path.abspath(a.get('--chat', '')), 'games': [], 'candidates': [], 'note': ''}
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
        if re.fullmatch(JOIN_RE, ju):
            res['join_url'] = ju
    except OSError:
        pass
    try:
        F = json.load(open(os.path.join(outd, 'facts.json')))
    except (OSError, ValueError):
        F = None
    boards = {p['id']: p['name'] for p in json.load(open(os.path.join(ROOT, 'pool.json')))['players']}
    games = load_games(a.get('--feed', 'feed'), day)
    res['games'] = [{'slot': g['slot'], 'game': g['name'], 'final': g['final'],
                     'start_et': g['start'].astimezone(ET).strftime('%H:%M'), 'end_et': g['end'].astimezone(ET).strftime('%H:%M')} for g in games]
    day0 = datetime.strptime(day, '%Y-%m-%d').replace(tzinfo=ET)
    ids = {}
    for i, m in enumerate(msgs):
        t = et(m['time_et'])
        why = problems(m.get('text', ''))
        if t < day0:
            why.append('before the game day')
        hits = [h for h in (place(t.astimezone(timezone.utc), g) for g in games) if h]
        live = [h for h in hits if h['phase'] not in ('pregame', 'postgame')]
        best = live or hits
        mid = str(m.get('id') or f'n{i}')  # files before Dec 19 have no GroupMe id
        ids[mid] = i
        c = {'i': i, 'id': mid, 'time_et': m['time_et'], 'name': m.get('name'), 'player': m.get('player'),
             'board_name': boards.get(m.get('player')), 'text': m.get('text', ''), 'likes': m.get('likes', 0),
             'usable': not why, 'exchange_only': why == [SHORT], 'reasons': why}
        if m.get('reply_to'):
            c['reply_to'] = str(m['reply_to'])
        if len(best) == 1:
            c.update(best[0])
            sc = speaker_context(F, best[0]['slot'], c['board_name'], c)
            if sc:
                c['speaker'] = sc
        elif len(best) > 1:
            c['overlap'] = [h['game'] for h in best]  # two games live at once: the words decide which, or leave it out
            c['options'] = best
            c['when'] = 'while ' + ' and '.join(h['game'] for h in best) + ' were both on'
        else:
            c['when'] = 'away from any game'
        res['candidates'].append(c)
    for c in res['candidates']:  # replies: point at the candidate index when it's in the window
        if c.get('reply_to') in ids:
            c['reply_to_i'] = ids[c['reply_to']]
    res['summary'] = summarize(res['candidates'])
    json.dump(res, open(os.path.join(outd, 'chat_candidates.json'), 'w'), indent=1, ensure_ascii=False)
    s = res['summary']
    print(f"chat: {s['messages']} messages from {s['distinct_speakers']} people, {s['usable']} usable "
          f"(+{s['short_exchange_only']} short), {len(games)} games -> {os.path.join(outd, 'chat_candidates.json')}")


def private_root(cands_file):
    """squares-chat checkout, from the chat file the candidates came from (<root>/chat/latest.json)."""
    try:
        src = json.load(open(cands_file)).get('source') or ''
        return os.path.dirname(os.path.dirname(src)) if src else None
    except (OSError, ValueError):
        return None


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
    if isinstance(ch, dict):
        ch.pop('join', None)  # only verify sets this, from the private repo's join_url.txt
    lines = ch.get('lines') if isinstance(ch, dict) else None
    if not isinstance(lines, list) or not 1 <= len(lines) <= 3:
        errs.append('chat.lines must have 1 to 3 lines')
        lines = lines if isinstance(lines, list) else []
    ln = last_names()
    proot = private_root(os.path.join(d, 'chat_candidates.json'))
    picked = []
    for i, l in enumerate(lines):
        name, text = (l.get('name') or '').strip(), l.get('text') or ''
        if l.get('from_day'):  # a callback to a line already published in an earlier issue
            ok = False
            try:
                used = json.load(open(os.path.join(proot or '', 'used', f"{l['from_day']}.json")))
                ok = bool(used.get('sent')) and any(u.get('text') == text and u.get('name') == name for u in used['chat'].get('lines', []))
            except (OSError, ValueError, TypeError, AttributeError, KeyError):
                pass
            if not ok:
                errs.append(f'line {i + 1}: callback not found word for word in the private archive for {l["from_day"]}')
            picked.append(None)
        else:
            same = [c for c in cands if c['text'] == text and c['name'] == name]
            if l.get('id') is not None:
                same = [c for c in same if c['id'] == str(l['id'])]
            if not same:
                errs.append(f'line {i + 1}: not word for word from {name or "?"} in the chat' + (' (id mismatch)' if l.get('id') is not None else ''))
                picked.append(None)
            elif len(same) > 1:
                errs.append(f'line {i + 1}: {name} said those exact words more than once; give the candidate "id"')
                picked.append(None)
            else:
                c = same[0]; picked.append(c)
                if not c['usable'] and not c.get('exchange_only'):
                    errs.append(f'line {i + 1}: marked unusable ({", ".join(c["reasons"])})')
        if not re.fullmatch(r"[A-Z][a-zA-Z'-]+", name):
            errs.append(f'line {i + 1}: name "{name}" is not a single first name')
        p = [r for r in problems(text) if r != SHORT]
        if p:
            errs.append(f'line {i + 1}: {", ".join(p)}')
        words = {w.lower() for w in re.findall(r"[A-Za-z']+", text + ' ' + (l.get('when') or '') + ' ' + name)}
        if {_lnh(w) for w in words} & ln:
            errs.append(f'line {i + 1}: contains a last name')
        if not (l.get('when') or '').strip():
            errs.append(f'line {i + 1}: missing "when"')
    # a short line ("No way!") only as part of an exchange: next to a full line from the same game within 10 minutes
    for i, c in enumerate(picked):
        if c and c.get('exchange_only'):
            t = et(c['time_et'])
            partner = [o for j, o in enumerate(picked) if j != i and o and o['usable'] and o.get('game') == c.get('game')
                       and abs((et(o['time_et']) - t).total_seconds()) <= 600]
            if not partner:
                errs.append(f'line {i + 1}: a short line needs a full line from the same moment beside it')
    for k in ('sub', 'intro'):  # our own words: payouts and points are fine, settling up is Peyton's business
        if re.search(r'\b(venmo|zelle|paypal|owe|owes|owed|buy[- ]?in|paid up)\b', (ch.get(k) or '') if isinstance(ch, dict) else '', re.I):
            errs.append(f'chat.{k}: talks about paying or owing')
    if errs:
        json.dump({'chat': ch, 'reasons': errs}, open(os.path.join(d, 'chat_rejected.json'), 'w'), indent=1, ensure_ascii=False)
        del Cp['chat']
        json.dump(Cp, open(cp_path, 'w'), indent=1, ensure_ascii=False)
        print('chat: FAIL, section removed (the issue sends without it):')
        for e in errs:
            print('  ' + e)
    else:
        for l, c in zip(lines, picked):  # pin each line to its message
            if c:
                l['id'] = c['id']
        if join:
            ch['join'] = join
        json.dump(Cp, open(cp_path, 'w'), indent=1, ensure_ascii=False)
        print(f'chat: PASS ({len(lines)} line{"s" if len(lines) > 1 else ""})' + ('' if join else '; no invite link found, section shows without it'))


def public(src, dst):
    Cp = json.load(open(src))
    ch = Cp.pop('chat', None)
    if ch:
        Cp['chat_included'] = True
        Cp['chat_line_count'] = len(ch.get('lines') or []) if isinstance(ch, dict) else 0
    os.makedirs(os.path.dirname(os.path.abspath(dst)), exist_ok=True)
    json.dump(Cp, open(dst, 'w'), indent=1, ensure_ascii=False)
    print(f'public copy -> {dst}' + (f" (chat removed: {Cp['chat_line_count']} lines)" if ch else ''))


def chat_strings(d):
    """Every piece of chat-derived text this run knows about: messages, and our own sub/intro/when lines."""
    s = set()
    for f in ('chat_candidates.json', 'chat_rejected.json', 'copy.json'):
        try:
            J = json.load(open(os.path.join(d, f)))
        except (OSError, ValueError):
            continue
        for c in J.get('candidates', []):
            s.add(c.get('text') or '')
        ch = J.get('chat') or {}
        if isinstance(ch, dict):
            s.update([ch.get('sub') or '', ch.get('intro') or ''])
            for l in ch.get('lines') or []:
                s.update([l.get('text') or '', l.get('when') or ''])
    return sorted((x.strip() for x in s if len(x.strip()) >= 6), key=len, reverse=True)


def scrub(d, files):
    pats = chat_strings(d)
    n = 0
    for f in files:
        try:
            t = open(f).read()
        except OSError:
            continue
        orig = t
        for p in pats:
            for variant in {p, json.dumps(p, ensure_ascii=False)[1:-1], json.dumps(p)[1:-1]}:
                if variant and variant in t:
                    n += t.count(variant); t = t.replace(variant, '[chat]')
        if t != orig:
            open(f, 'w').write(t)
    print(f'scrub: {n} chat string(s) removed from {len(files)} file(s)')


if __name__ == '__main__':
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    if cmd == 'tag':
        tag(sys.argv[2:])
    elif cmd == 'verify':
        verify(sys.argv[2])
    elif cmd == 'public' and len(sys.argv) == 4:
        public(sys.argv[2], sys.argv[3])
    elif cmd == 'scrub' and len(sys.argv) >= 4:
        scrub(sys.argv[2], sys.argv[3:])
    else:
        print(__doc__); sys.exit(2)
