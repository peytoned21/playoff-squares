#!/usr/bin/env python3
"""The Last Digit, step 3: facts.json (numbers) + copy.json (the writing) -> the email.

  python3 tools/last-digit/render.py out/2026-12-15            # writes email.html, attachments.json, images, preview.png
  python3 tools/last-digit/render.py out/2026-12-15 --no-preview

Every number in the email comes from facts.json. copy.json holds only words; in its text:
  {7-3}   a square chip        {7-3!}  a highlighted (winning) square chip       **bold**
copy.json keys (all optional except headline): subject, preheader, banner, headline, dek, tiles,
  intro, bullets[], lead{slot, title, paragraphs[], chart{people[], caption}, board(bool)},
  games{slot: note}, heartbreak{label, text, chart, slot, moment, person, style}, play{slot, moment, swing, person, card_text, style, placement, label, text}, race_note, chat{sub, intro, lines[{name, text, when}], join (set by chat.py verify)}, storylines[{label, text}], next_up[], everyone_note, signoff
  (EVERYONE'S SHOT is built from facts next.everyone; set "everyone": false to leave it out)
"""
import json, os, re, sys, html
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kit import *  # noqa: F401,F403
import kit

SITE = 'https://peytoned21.github.io/playoff-squares/'
MOM = ['Q1', 'HALF', 'Q3', 'FINAL']
# The email shows only dollars (Dec 19, Peyton): pot ÷ points_total, set in main(). Points stay inside the math.
RATE = None


def usd(pts, cents=False):  # whole dollars everywhere (Dec 19, Peyton)
    if RATE is None:
        return str(pts)
    v = pts * RATE
    return f'${v:,.2f}' if cents else f'${round(v):,}'
MLAB = {'Q1': 'Q1', 'HALF': 'HALF', 'Q3': 'Q3', 'FINAL': 'FINAL'}
ROUND = {0: 'Bowl', 1: 'CFP first round', 2: 'CFP quarterfinal', 3: 'CFP semifinal', 4: 'National Championship'}


def rich(t):
    """Escape, then {7-3} chips and **bold**."""
    t = html.escape(t or '', quote=False)
    t = re.sub(r'\{(\d)-(\d)(!?)\}', lambda m: chip(f'{m.group(1)}-{m.group(2)}', 'g' if m.group(3) else None), t)
    return re.sub(r'\*\*(.+?)\*\*', r'<b>\1</b>', t)


def LP(t, extra=''):
    return f'<p style="{SERIF}font-size:17px;line-height:27px;color:{INK};margin:0 0 16px 0;{extra}">{rich(t)}</p>'


def fmt_day(d, short=False):
    from datetime import date
    y, m, dd = map(int, d.split('-'))
    x = date(y, m, dd)
    return x.strftime('%a, %b ') + str(dd) if short else x.strftime('%A, %B ') + str(dd)


def tm(t):
    h, m = map(int, t.split(':'))
    return f"{(h - 1) % 12 + 1}{':%02d' % m if m else ''} {'a.m.' if h < 12 else 'p.m.'}"


def title_of(g):
    if g.get('bowl'):
        return g['bowl'].upper()
    return ROUND.get(g['round'], '').upper()


# ---------------- images ----------------
def lead_chart(g, people, path):
    import matplotlib; matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    from matplotlib import font_manager as fm
    for f in fm.findSystemFonts():
        if 'Inter' in f: fm.fontManager.addfont(f)
    plt.rcParams['font.family'] = 'Inter'
    pts = g['final_chart']
    fig, ax = plt.subplots(figsize=(5.0, 3.4), dpi=220)
    xs = [p['T'] / 60 for p in pts]
    for q in (15, 30, 45): ax.axvline(q, color='#e6e0d4', lw=0.8, zorder=0)
    cols = [OR, NAVY, GOLD, '#2a7fb8', '#3a9a5b']
    winner = next((p['owner'] for p in g['payouts'] if p['moment'] == 'FINAL'), None)
    for i, who in enumerate(people[:5]):
        ys = [100 * p['by'].get(who, 0) for p in pts]
        ax.plot(xs, ys, color=cols[i], lw=3.0 if who == winner else 2.0, label=who, zorder=4 if who == winner else 3, solid_capstyle='round')
    # label the scoring plays that moved the final, at most 4, latest first
    sc = [p for p in pts if p.get('scoring')]
    for p in sc[-4:]:
        ax.axvline(p['T'] / 60, color='#d9d2c3', lw=0.6, ls=(0, (2, 2)), zorder=0)
    ax.set_xlim(0, 60); ax.set_ylim(-2, 102)
    ax.set_xticks([0, 15, 30, 45, 60]); ax.set_xticklabels(['Kickoff', 'Q2', 'Half', 'Q4', 'Final'], fontsize=9, color=SOFT)
    ax.set_yticks([0, 25, 50, 75, 100]); ax.set_yticklabels(['0', '25', '50', '75', '100%'], fontsize=9, color=SOFT)
    ax.tick_params(length=0, pad=4)
    for s in ax.spines.values(): s.set_visible(False)
    ax.grid(axis='y', color='#f0ebe1', lw=0.8, zorder=0)
    name = (g.get('bowl') or ROUND.get(g['round'], 'Game'))
    ax.set_title(f"{name}: each person's chance at the final", fontsize=11, color=INK, loc='left', fontweight='bold', pad=26)
    ax.legend(loc='lower left', bbox_to_anchor=(-0.01, 1.0), ncol=min(5, len(people)), frameon=False, fontsize=9, handlelength=1.2, columnspacing=1.0, handletextpad=0.4)
    plt.subplots_adjust(left=0.1, right=0.97, top=0.82, bottom=0.1)
    lb = ax.get_xticklabels(); lb[-1].set_ha('right'); lb[0].set_ha('left')
    fig.savefig(path, dpi=200); plt.close(fig)


def board_png(g, facts, path):
    """The game's grid with each square's owner and yesterday's payouts lit."""
    from PIL import Image, ImageDraw, ImageFont
    grid = facts['grids'][g['slot']]
    S = 2; cell = 54 * S; pad = 34 * S; top = 0
    W = pad + cell * 10 + 8 * S; H = top + pad + cell * 10 + 8 * S
    im = Image.new('RGB', (W, H), '#ffffff'); d = ImageDraw.Draw(im)
    F = '/usr/share/fonts/opentype/inter/Inter-'
    fb = ImageFont.truetype(F + 'Bold.otf', 15 * S); fs = ImageFont.truetype(F + 'SemiBold.otf', 10 * S); ft = ImageFont.truetype(F + 'Bold.otf', 11 * S); fx = ImageFont.truetype(F + 'Medium.otf', 8 * S)
    wins = {}
    for p in g.get('payouts', []):
        wins.setdefault(p.get('board_square') or p['square'], []).append(p['moment'])
    for j, cd in enumerate(grid['cols']):
        d.text((pad + j * cell + cell / 2, top + pad / 2), str(cd), font=fb, fill=OR, anchor='mm')
    for i, rd in enumerate(grid['rows']):
        d.text((pad / 2, top + pad + i * cell + cell / 2), str(rd), font=fb, fill=OR, anchor='mm')
        for j, cd in enumerate(grid['cols']):
            o = grid['owners'][i * 10 + j]; w = wins.get(f'{rd}-{cd}')
            x, y = pad + j * cell + 2 * S, top + pad + i * cell + 2 * S; c = cell - 4 * S
            fill = OR if w and 'FINAL' in w else GOLD if w else ('#eef0f5' if o else '#f7f4ee')
            d.rounded_rectangle([x, y, x + c, y + c], radius=6 * S, fill=fill)
            nm = (o or '·')
            nm = nm if len(nm) <= 8 else nm[:5] + '.'
            d.text((x + c / 2, y + c / 2 - (5 * S if w else 0)), nm, font=fs, fill=('#ffffff' if w else ('#4a5266' if o else '#c9c2b4')), anchor='mm')
            if w:
                d.text((x + c / 2, y + c / 2 + 9 * S), ' '.join({'Q1': 'Q1', 'HALF': 'H', 'Q3': 'Q3', 'FINAL': 'F'}[m] for m in w), font=fx, fill='#ffffff', anchor='mm')
    im.save(path)


PER = {'Q1': 900, 'HALF': 1800, 'Q3': 2700, 'FINAL': 3600}
MNAME = {'Q1': 'Q1 payout', 'HALF': 'halftime payout', 'Q3': 'Q3 payout', 'FINAL': 'final'}


def _clock(T):
    """Game seconds -> 'Q3 4:52'."""
    q = min(4, int(T // 900) + 1); left = 900 * q - T
    return f'Q{q} {int(left // 60)}:{int(left % 60):02d}'


def heartbreak_chart(g, moment, person, path, style='line', winner=None):
    """One person's chance at one payout through its window, with the peak marked; the eventual winner in a thin line."""
    import matplotlib; matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    from matplotlib import font_manager as fm
    for f in fm.findSystemFonts():
        if 'Inter' in f: fm.fontManager.addfont(f)
    plt.rcParams['font.family'] = 'Inter'
    rows = (g.get('moment_chart') or {}).get(moment) or []
    if len(rows) < 3: return False
    xs = [r[0] / 60 for r in rows]; ys = [100 * r[1].get(person, 0) for r in rows]
    if winner is None: winner = next((p['owner'] for p in g['payouts'] if p['moment'] == moment), None)
    fig, ax = plt.subplots(figsize=(5.0, 2.7), dpi=220)
    col = {'line': OR, 'area': NAVY, 'gold': GOLDD}.get(style, OR)
    if winner and winner != person:
        ax.plot(xs, [100 * r[1].get(winner, 0) for r in rows], color='#9fb8a6', lw=1.4, zorder=2)
        ax.annotate(winner, (xs[-1], 100 * rows[-1][1].get(winner, 0)), xytext=(-4, 6), textcoords='offset points', ha='right', fontsize=8.5, color='#5f7f68')
    if style == 'area': ax.fill_between(xs, ys, color=col, alpha=0.12, lw=0, zorder=1)
    ax.plot(xs, ys, color=col, lw=2.6, zorder=3, solid_capstyle='round')
    k = max(range(len(ys)), key=lambda i: ys[i])
    ax.scatter([xs[k]], [ys[k]], s=34, color=col, zorder=4, edgecolors='white', linewidths=1.2)
    ax.annotate(f'{int(ys[k] + 0.5)}% · {_clock(rows[k][0])}', (xs[k], ys[k]), xytext=(-8 if xs[k] > (xs[0] + xs[-1]) / 2 else 8, 8), textcoords='offset points',
                ha='right' if xs[k] > (xs[0] + xs[-1]) / 2 else 'left', fontsize=9.5, fontweight='bold', color=INK)
    lo, hi = xs[0], max(xs[-1], PER[moment] / 60)
    ax.set_xlim(lo, hi); ax.set_ylim(-2, max(104, ys[k] + 14))
    ticks = [t for t in (0, 15, 30, 45, 60) if lo - 0.01 <= t <= hi + 0.01]
    ax.set_xticks(ticks); ax.set_xticklabels([{0: 'Kickoff', 15: 'End Q1', 30: 'Half', 45: 'End Q3', 60: 'Final'}[t] for t in ticks], fontsize=8.5, color=SOFT)
    ax.set_yticks([0, 50, 100]); ax.set_yticklabels(['0', '50', '100%'], fontsize=8.5, color=SOFT)
    ax.tick_params(length=0, pad=4)
    for sp in ax.spines.values(): sp.set_visible(False)
    ax.grid(axis='y', color='#f0ebe1', lw=0.8, zorder=0)
    ax.set_title(f"{person}'s chance at the {MNAME[moment]}", fontsize=10.5, color=INK, loc='left', fontweight='bold', pad=8)
    plt.subplots_adjust(left=0.09, right=0.97, top=0.86, bottom=0.13)
    fig.savefig(path, dpi=200); plt.close(fig)
    return True


def play_card(g, sw, path, style='team', person=None, card_text=None, won=None):
    """'Play of the day' graphic: clock, score after, the play, and whose chance it moved. Styles: team, navy, cream."""
    from PIL import Image, ImageDraw, ImageFont
    import textwrap
    S = 2; W = 552 * S; F = '/usr/share/fonts/opentype/inter/Inter-'
    fk = ImageFont.truetype(F + 'Bold.otf', 15 * S); fsc = ImageFont.truetype(F + 'ExtraBold.otf', 40 * S)
    ft = ImageFont.truetype(F + 'Medium.otf', 14 * S); fm_ = ImageFont.truetype(F + 'Bold.otf', 21 * S); fmv = ImageFont.truetype(F + 'Medium.otf', 18 * S)
    side_team = g['rows_team'] if sw.get('side') == 'rows' else g['cols_team']
    tc = '#' + (side_team.get('color') or '14213d').lstrip('#')
    bg, fg, sub, acc = {'team': (tc, '#ffffff', '#ffffffcc', '#ffffff'), 'navy': (NAVY, '#ffffff', '#c9cfdb', GOLD), 'cream': ('#fbf6ea', INK, MUTED, OR)}.get(style, (NAVY, '#ffffff', '#c9cfdb', GOLD))
    # a team color that's too light for white text falls back to navy
    if style == 'team':
        r_, g_, b_ = (int(tc[i:i + 2], 16) for i in (1, 3, 5))
        if 0.299 * r_ + 0.587 * g_ + 0.114 * b_ > 160: bg, fg, sub, acc = NAVY, '#ffffff', '#c9cfdb', GOLD
    if card_text:
        words = card_text
    else:  # ESPN's play text, cut at the score so it doesn't trail into the next play
        words = re.sub(r'\s+', ' ', sw.get('text') or '').strip()
        words = re.sub(r'^\(\d+:\d+\)\s*', '', words)
        words = re.split(r'(?<=TOUCHDOWN)|(?<=GOOD)|, clock', words)[0].strip(' ,')
    lines = textwrap.wrap(words, 40)[:3]
    mv = None
    for k, a, b in (sw.get('moved') or []):
        if person is None or k == person: mv = (k, a, b); break
    H = (30 + 30 + 60 + 31 * len(lines) + (54 if mv else 0) + (28 if mv and won else 0) + 26) * S
    im = Image.new('RGB', (W, H), bg); d = ImageDraw.Draw(im)
    y = 30 * S; x = 28 * S
    q = sw.get('q'); clk = sw.get('clock') or ''
    d.text((x, y), f"PLAY OF THE DAY  ·  {('OT' if q and q > 4 else 'Q' + str(q)) if q else ''} {clk}".upper(), font=fk, fill=acc); y += 30 * S
    aw, hm = g['away_team'], g['home_team']; sc = sw.get('score') or [aw['score'], hm['score']]
    d.text((x, y), f"{aw['abbr']} {sc[0]}  ·  {hm['abbr']} {sc[1]}", font=fsc, fill=fg); y += 62 * S
    ft = ImageFont.truetype(F + 'SemiBold.otf', 21 * S)
    for ln in lines:
        d.text((x, y), ln, font=ft, fill=sub if card_text is None else fg); y += 31 * S
    if mv:
        y += 16 * S
        k, a, b = mv
        pc = lambda v: '<1%' if 0 < v < 0.005 else f'{round(v * 100)}%'
        d.text((x, y), k, font=fm_, fill=fg)
        tw = d.textlength(k, font=fm_)
        d.text((x + tw + 10 * S, y + 1 * S), f"{pc(a)}  →  {pc(b)} to win the {MNAME.get(sw.get('_moment', 'FINAL'), 'final')}", font=fmv, fill=acc)
        if won:
            y += 30 * S; d.text((x, y), won, font=fmv, fill=sub)
    im.save(path)
    return True


# ---------------- sections ----------------
def scoreline(g):
    r, c = g['rows_team'], g['cols_team']
    a, b = (r, c) if r['score'] >= c['score'] else (c, r)
    ot = ' (OT)' if len(r.get('periods') or []) > 4 else ''
    return f"{a['name']} {a['score']}, {b['name']} {b['score']}{ot}"


def strip(g):
    rows = []
    for m in MOM:
        p = next((x for x in g['payouts'] if x['moment'] == m), None)
        if p:
            rows.append((MLAB[m], p['square'], p['owner'], f"+{usd(p['points'])}", 'g' if m == 'FINAL' else None))
        else:
            rows.append((MLAB[m], '–', '–', '', 'x'))
    return payout_strip(rows)


def game_block(g, note_html, extra=''):
    r, c = g['rows_team'], g['cols_team']
    # The authoritative final (override > locked > ESPN; rows-cols), so the score bars match the payouts (audit #9).
    rs, cs = (g['final'][0], g['final'][1]) if g.get('final') else (r['score'], c['score'])
    win_r = rs > cs
    teams = [(r['name'], r.get('color') or '14213d', rs, win_r, None), (c['name'], c.get('color') or '8a8577', cs, not win_r, None)]
    if g.get('rows_is_home', True): teams.reverse()  # away team on top, like ESPN
    meta = ' · '.join(x for x in [g.get('status'), g.get('tv'), (g.get('espn') or {}).get('city') or g.get('venue')] if x)
    tb = ''.join(teambar(*t) for t in teams)
    return f'''<table width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid {RULE};border-radius:14px"><tr><td style="padding:18px 18px 16px">
<div style="{SANS}font-size:11px;letter-spacing:2px;color:{GOLDD};font-weight:bold">{html.escape(title_of(g))}</div><div style="{SANS}font-size:12px;color:{SOFT};padding:3px 0 12px">{html.escape(meta)}</div>
<table width="100%" cellpadding="0" cellspacing="0" border="0">{tb}</table>
<div style="height:12px"></div>{strip(g)}<div style="height:14px"></div>{note_html}{extra}</td></tr></table>'''


def compact_row(g, note):
    pl = ' &nbsp;'.join(f'<span style="{SANS}font-size:10px;letter-spacing:1px;color:{SOFT}">{MLAB[p["moment"]]}</span>&nbsp;<span style="{SANS}font-size:12px;font-weight:bold;color:{OR if p["moment"] == "FINAL" else INK}">{html.escape(p["owner"])}</span>' for p in g['payouts'])
    return f'''<tr><td style="padding:14px 0;border-bottom:1px solid {RULE}"><div style="{SANS}font-size:10px;letter-spacing:1.8px;font-weight:bold;color:{GOLDD}">{html.escape(title_of(g))}</div>
<div style="{SERIF}font-size:18px;color:{INK};padding:3px 0 6px">{html.escape(scoreline(g))}</div><div style="line-height:18px;padding-bottom:6px">{pl}</div>
<div style="{SANS}font-size:14px;line-height:21px;color:{MUTED}">{rich(note)}</div></td></tr>'''


def race_table(F, note):
    st = F['standings']
    top = st[:5]

    def mv(r):
        d = round(r['win'] * 100) - round(r['win_before'] * 100)
        return f'<span style="color:{SOFT}">–</span>' if d == 0 else f'<span style="color:{"#2e8b57" if d > 0 else "#b0412e"}">{"▲" if d > 0 else "▼"}{abs(d)}</span>'

    def row(r):
        day = r['day_points']
        w = r['win'] * 100
        ws = f'{w:.0f}%' if w >= 9.5 else f'{w:.1f}%' if w >= 0.95 else '<1%'
        return (f'<tr><td width="26" style="padding:8px 0;border-bottom:1px solid {RULE};{SANS}font-size:13px;font-weight:bold;color:{NAVY}">{r["rank"]}</td>'
                f'<td style="padding:8px 0;border-bottom:1px solid {RULE};{SANS}font-size:15px;color:{INK};font-weight:bold">{html.escape(r["name"])}'
                f'<span style="{SANS}font-size:11px;font-weight:normal;color:{"#2e8b57" if day else SOFT};padding-left:6px">{("+" + usd(day)) if day else ""}</span></td>'
                f'<td align="right" style="padding:8px 8px;border-bottom:1px solid {RULE};{SERIF}font-size:17px;color:{INK}">{usd(r["points"])}</td>'
                f'<td align="right" width="46" style="padding:8px 0;border-bottom:1px solid {RULE};{SANS}font-size:14px;color:{INK}">{ws}</td>'
                f'<td align="right" width="36" style="padding:8px 0;border-bottom:1px solid {RULE};{SANS}font-size:12px">{mv(r)}</td></tr>')
    hdr = f'<tr><td></td><td></td><td align="right" style="{SANS}font-size:10px;letter-spacing:1.5px;color:{SOFT};padding:8px 8px 2px">WON</td><td align="right" style="{SANS}font-size:10px;letter-spacing:1.5px;color:{SOFT};padding:8px 0 2px">WIN</td><td align="right" style="{SANS}font-size:10px;letter-spacing:1.5px;color:{SOFT};padding:8px 0 2px">±</td></tr>'
    body = ''.join(row(r) for r in top)
    rest = st[5:]
    tail = ''
    if rest:
        def item(r):
            day = r['day_points']
            plus = f' <span style="color:#2e8b57;font-size:11px">+{usd(day)}</span>' if day else ''
            return f'<span style="white-space:nowrap">{r["rank"]}.&nbsp;{html.escape(r["name"])}&nbsp;<b style="color:{INK}">{usd(r["points"])}</b>{plus}</span>'
        from itertools import groupby
        groups = []
        for pts, grp in groupby(rest, key=lambda r: r['points']):
            grp = list(grp)
            if len(grp) == 1:
                groups.append(item(grp[0]))
            else:
                names = ', '.join(html.escape(r['name']) + (f' <span style="color:#2e8b57;font-size:11px">+{usd(r["day_points"])}</span>' if r['day_points'] else '') for r in grp)
                groups.append(f'<b style="color:{INK}">{usd(pts) if pts else "Nothing yet"}</b>:&nbsp;{names}')
        tail = (f'<div style="{SANS}font-size:13px;line-height:22px;color:{MUTED};padding-top:12px"><b style="color:{SOFT};font-size:10px;letter-spacing:1.5px">EVERYONE ELSE&nbsp;&nbsp;</b>'
                + ' &nbsp;·&nbsp; '.join(groups) + '</div>'
                + f'<div style="{SANS}font-size:13px;padding-top:10px"><a href="{SITE}#/standings" style="color:{NAVY};font-weight:bold;text-decoration:none">Full standings, odds and projections &rarr;</a></div>')
    out = head('THE RACE', 'won so far · chance to finish first') + f'<table width="100%" cellpadding="0" cellspacing="0" border="0">{hdr}{body}</table>{tail}<div style="height:14px"></div>'
    if note:
        out += P(rich(note), f'font-size:14px;color:{MUTED}')
    return out


def main():
    d = sys.argv[1]
    F = json.load(open(os.path.join(d, 'facts.json')))
    global RATE
    pot, tot = (F.get('pool') or {}).get('pot'), F.get('points_total')
    RATE = pot / tot if pot and tot else None
    Cp = json.load(open(os.path.join(d, 'copy.json')))
    games = [g for g in F['games'] if g.get('payouts')]
    atts, rows = [], []

    def add_img(fn):
        atts.append({'cid': f'att{len(atts)}', 'path': os.path.abspath(os.path.join(d, fn)), 'filename': fn})
        return atts[-1]['cid']

    day_pts = sorted(((r['day_points'], r['name']) for r in F['standings'] if r['day_points']), reverse=True)
    tiles = Cp.get('tiles') or [
        (str(len(games)), 'GAME' if len(games) == 1 else 'GAMES', '#ffffff'),
        (f'+{usd(day_pts[0][0], False)}' if day_pts else '$0', (day_pts[0][1].upper() + "'S DAY") if day_pts else 'TOP DAY', '#7fd49a'),
        (usd(F['points_left'], False), 'STILL IN PLAY', GOLD)]
    tiles = [tuple(t) + (('#ffffff',) if len(t) == 2 else ()) for t in tiles]
    kicker = f"THE LAST DIGIT · {fmt_day(F['next_date_sent'] if F.get('next_date_sent') else F['day'], True).upper()}"
    rows.append(header(kicker, html.escape(Cp['headline']), rich(Cp.get('dek', '')), tiles, banner=Cp.get('banner')))

    # Good morning + bullets + top 5
    if Cp.get('intro') or Cp.get('bullets'):
        bh = ''.join(f'<tr><td width="18" valign="top" style="{SANS}font-size:15px;color:{OR};font-weight:bold;padding:2px 0 10px">›</td><td style="{SANS}font-size:15px;line-height:22px;color:{INK};padding:0 0 10px">{rich(b)}</td></tr>' for b in Cp.get('bullets', []))
        top5 = ' &nbsp;·&nbsp; '.join(f'<b>{html.escape(r["name"])}</b> {usd(r["points"])}' for r in F['standings'][:5])
        rows.append(block(f'''<table width="100%" cellpadding="0" cellspacing="0" border="0" style="border:2px solid {NAVY};border-radius:12px"><tr><td style="padding:16px 18px 6px"><div style="{SANS}font-size:15px;line-height:22px;color:{INK};padding-bottom:12px">{rich(Cp.get('intro', ''))}</div><table width="100%" cellpadding="0" cellspacing="0" border="0">{bh}</table>
<div style="border-top:1px solid {RULE};padding:10px 0 8px;{SANS}font-size:13px;line-height:20px;color:{MUTED}"><span style="letter-spacing:1.5px;font-size:10px;font-weight:bold;color:{SOFT}">TOP 5&nbsp;&nbsp;</span>{top5}</div></td></tr></table>''', '22px 24px 6px 24px'))

    # The lead
    L = Cp.get('lead') or {}
    lg = next((g for g in games if g['slot'] == L.get('slot')), games[0] if games else None)
    if lg:
        paras = ''.join(LP(p) for p in L.get('paragraphs', []))
        extra = ''
        ch = L.get('chart')
        if ch and lg.get('final_chart'):
            lead_chart(lg, ch.get('people') or [], os.path.join(d, 'chart_lead.png'))
            cid = add_img('chart_lead.png')
            extra += '<div style="height:6px"></div>' + img(cid, f"{lg.get('bowl') or 'Game'}: each person's chance at the final") + (f'<div style="{SANS}font-size:12px;line-height:18px;color:{SOFT};padding:8px 2px 0">{rich(ch.get("caption", ""))}</div>' if ch.get('caption') else '')
        if L.get('board', True):
            board_png(lg, F, os.path.join(d, 'board_lead.png'))
            cid = add_img('board_lead.png')
            extra += f'<div style="height:18px"></div><div style="{SANS}font-size:11px;letter-spacing:2px;color:{NAVY};font-weight:bold;padding-bottom:8px">THE {html.escape((lg.get("bowl") or "GAME").upper())} BOARD</div>' + f'<div style="{SANS}font-size:12px;line-height:18px;color:{SOFT};padding:0 2px 8px">Rows: {html.escape(lg["rows_team"]["name"])} score. Columns: {html.escape(lg["cols_team"]["name"])} score.</div>' + img(cid, 'The board for this game, with the payouts lit') + f'<div style="{SANS}font-size:12px;line-height:18px;color:{SOFT};padding:8px 2px 0">Orange paid the final; gold paid a quarter. Every game has its own digits.</div>'
        card = game_block(lg, '', '')
        lead_play = ''
        pl0 = Cp.get('play') or {}
        if pl0.get('placement') == 'lead':
            lead_play = '<<LEADPLAY>>'
        rows.append(block(head('THE LEAD', L.get('title', '')) + '<div style="height:14px"></div>' + card + '<div style="height:18px"></div>' + paras + lead_play + extra, '22px 24px 8px 24px'))

    # Play of the day (optional): a graphic of one scoring play and whose chance it moved, with a caption.
    pl = Cp.get('play')
    play_html = ''
    if pl and pl.get('slot') and pl.get('moment') is not None:
        pg = next((g for g in F['games'] if g['slot'] == pl['slot']), None)
        sws = ((pg or {}).get('moment_swings') or {}).get(pl['moment']) or []
        i = pl.get('swing', len(sws) - 1)
        if pg and 0 <= i < len(sws):
            sw = dict(sws[i]); sw['_moment'] = pl['moment']
            pay = next((p for p in pg['payouts'] if p['moment'] == pl['moment']), None)
            won = f"Went on to win it: {usd(pay['points'])}" if pay and pl.get('person') and pay['owner'] == pl['person'] else None
            play_card(pg, sw, os.path.join(d, 'play.png'), pl.get('style', 'team'), pl.get('person'), pl.get('card_text'), won)
            play_html = img(add_img('play.png'), 'Play of the day') + (f'<div style="{SANS}font-size:14px;line-height:21px;color:{INK};padding:10px 2px 0">{rich(pl["text"])}</div>' if pl.get('text') else '')
    rows[:] = [r.replace('<<LEADPLAY>>', ('<div style="height:16px"></div>' + play_html) if play_html else '') for r in rows]
    if play_html and pl.get('placement', 'section') == 'section':
        rows.append(block(head(pl.get('label', 'PLAY OF THE DAY').upper(), pl.get('sub', '')) + '<div style="height:12px"></div>' + play_html, '20px 24px 8px 24px'))

    # The other games
    others = [g for g in games if not lg or g['slot'] != lg['slot']]
    if others:
        word = {1: 'ONE', 2: 'TWO', 3: 'THREE', 4: 'FOUR', 5: 'FIVE', 6: 'SIX', 7: 'SEVEN', 8: 'EIGHT'}.get(len(others), str(len(others)))
        sb = ''.join(compact_row(g, (Cp.get('games') or {}).get(g['slot'], '')) for g in others)
        rows.append(block(head(f'THE OTHER {word}' if len(others) > 1 else 'THE OTHER GAME', 'quickly') + f'<table width="100%" cellpadding="0" cellspacing="0" border="0">{sb}</table>', '20px 24px 8px 24px'))

    # Heartbreak of the day: one near-miss, told as a short story (facts heartbreaks[] has the candidates)
    hb = Cp.get('heartbreak')
    if hb and hb.get('text'):
        hbimg = ''
        if hb.get('chart') and hb.get('slot') and hb.get('moment') and hb.get('person'):
            hg = next((g for g in F['games'] if g['slot'] == hb['slot']), None)
            if hg and heartbreak_chart(hg, hb['moment'], hb['person'], os.path.join(d, 'chart_heartbreak.png'), hb.get('style', 'line')):
                hbimg = '<div style="height:14px"></div>' + img(add_img('chart_heartbreak.png'), f"{hb['person']}'s chance at the {MNAME[hb['moment']]}")
        rows.append(block(head('HEARTBREAK OF THE DAY', hb.get('label', '')) + f'''<div style="height:12px"></div><table width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="background:#fbf6ea;border-left:4px solid {GOLD};border-radius:8px;padding:14px 16px;{SANS}font-size:15px;line-height:23px;color:{INK}">{rich(hb['text'])}</td></tr></table>''' + hbimg, '20px 24px 8px 24px'))

    rows.append(block(race_table(F, Cp.get('race_note')), '20px 24px 0 24px'))

    # From the chat (optional): 1-3 verbatim lines from the pool's private GroupMe, checked by chat.py verify.
    # Verbatim text is escaped only (no {chips} or **bold**): it's what people typed.
    ch = Cp.get('chat')
    nw = lambda t: re.sub(r'(?<![\w-])(\d+-\d+)(?![\w-])', r'<span style="white-space:nowrap">\1</span>', t)  # keep 14-0 on one line
    if ch and ch.get('lines'):
        qh = ''.join(f'''<tr><td style="padding:12px 0;border-bottom:1px solid {RULE}"><div style="{SERIF}font-size:17px;line-height:25px;color:{INK}">&ldquo;{html.escape(l['text'], quote=False)}&rdquo;</div><div style="{SANS}font-size:13px;line-height:19px;color:{MUTED};padding-top:4px"><b style="color:{NAVY}">{html.escape(l['name'])}</b>, {nw(html.escape(l.get('when', '')))}</div></td></tr>''' for l in ch['lines'])
        intro = f'<div style="{SANS}font-size:13px;line-height:19px;color:{MUTED};padding:10px 0 2px">{nw(rich(ch["intro"]))}</div>' if ch.get('intro') else ''
        jn = ch.get('join') or ''
        join = (f'<div style="{SANS}font-size:13px;line-height:19px;color:{MUTED};padding:12px 0 2px">Not in the chat yet? '
                f'<a href="{html.escape(jn)}" style="color:{NAVY};font-weight:bold;text-decoration:underline">Join the group on GroupMe</a></div>') if re.fullmatch(r'https://groupme\.com/join_group/\d+/\w+', jn) else ''
        rows.append(block(head('FROM THE CHAT', html.escape(ch.get('sub', ''))) + intro + f'<table width="100%" cellpadding="0" cellspacing="0" border="0">{qh}</table>' + join, '20px 24px 8px 24px'))

    if Cp.get('storylines'):
        slh = ''.join(f'<tr><td style="padding:12px 0;border-bottom:1px solid {RULE}"><div style="{SANS}font-size:10px;letter-spacing:1.8px;font-weight:bold;color:{GOLDD};padding-bottom:4px">{html.escape(s["label"].upper())}</div><div style="{SANS}font-size:15px;line-height:22px;color:{INK}">{rich(s["text"])}</div></td></tr>' for s in Cp['storylines'])
        rows.append(block(head('STORYLINES') + f'<table width="100%" cellpadding="0" cellspacing="0" border="0">{slh}</table>', '20px 24px 8px 24px'))

    if Cp.get('next_up'):
        nx = F.get('next') or {}
        sub = fmt_day(nx['date']) if nx.get('date') else ''
        rows.append(block(head('NEXT UP', sub) + '<div style="height:12px"></div>' + ''.join(P(rich(p)) for p in Cp['next_up']), '20px 24px 8px 24px'))

    # Everyone's shot today: every player, alphabetical, with their best square for a final on the next game day
    ev = (F.get('next') or {}).get('everyone') or []
    if ev and Cp.get('everyone', True) is not False and any(e.get('square') for e in ev):
        th = f'{SANS}font-size:10px;letter-spacing:1.5px;font-weight:bold;color:{SOFT};padding:0 0 6px;text-align:left'
        games_ev = {e.get('game') for e in ev if e.get('game')}; one_game = len(games_ev) == 1
        td = f'{SANS}font-size:14px;line-height:20px;color:{INK};padding:7px 0;border-top:1px solid {RULE}'
        def erow(e):
            if not e.get('square'):
                return f'<tr><td style="{td}">{html.escape(e["name"])}</td><td colspan="3" style="{td};color:{SOFT}">no squares in play</td></tr>'
            pc = html.escape(kit.pct(e['p_final']))
            gl = '' if one_game else f'<span style="color:{SOFT};font-size:12px">{html.escape(e["game"])}</span> '
            return (f'<tr><td style="{td};font-weight:bold">{html.escape(e["name"])}</td>'
                    f'<td style="{td};white-space:nowrap">{gl}{chip(e["square"], None)}</td>'
                    f'<td style="{td};text-align:right;white-space:nowrap">{pc}</td><td style="{td};text-align:right;color:{MUTED}">{"$" + format(round(e["expected_dollars"]), ",") if e.get("expected_dollars") is not None else usd(e["expected_points"])}</td></tr>')
        nx = F.get('next') or {}
        note = Cp.get('everyone_note') or ((f"One game today ({next(iter(games_ev))}). " if one_game else '') + "Your single best square for a final, its chance before kickoff, and the money you'd expect to win across every payout today.")
        rows.append(block(head("EVERYONE'S SHOT", fmt_day(nx['date']) if nx.get('date') else '') + f'<div style="{SANS}font-size:13px;line-height:19px;color:{MUTED};padding:10px 0 10px">{rich(note)}</div>'
            + f'<table width="100%" cellpadding="0" cellspacing="0" border="0"><tr><th style="{th}">NAME</th><th style="{th}">BEST SQUARE</th><th style="{th};text-align:right">FINAL</th><th style="{th};text-align:right">EXPECTED</th></tr>'
            + ''.join(erow(e) for e in ev) + '</table>', '20px 24px 8px 24px'))

    # A one-off notice from Peyton for this day's issue (announcements.json), right after the opening section.
    try: an = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'announcements.json'))).get(F['day'])
    except (OSError, ValueError): an = None
    if an:
        link = f'<a href="{SITE}" style="color:{NAVY};font-weight:bold;text-decoration:underline">squares site</a>'
        ps = ''.join(f'<div style="{SANS}font-size:15px;line-height:22px;color:{INK};padding-top:8px">{rich(t).replace("[squares site]", link)}</div>' for t in an['text'])
        rows.insert(2, block(f'<table width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-left:4px solid {GOLD};padding:2px 0 4px 14px"><div style="{SANS}font-size:11px;letter-spacing:1.8px;font-weight:bold;color:{GOLDD}">{html.escape(an["label"])}</div>{ps}</td></tr></table>', '20px 24px 8px 24px'))

    rows.append(button(SITE))
    rows.append(footer(rich(Cp.get('signoff') or "That's it for today. Reply with complaints; they go straight to Peyton.")))
    out = wrap(''.join(rows), html.escape(Cp.get('preheader', Cp.get('dek', ''))))
    open(os.path.join(d, 'email.html'), 'w').write(out)
    json.dump({'subject': Cp.get('subject') or Cp['headline'], 'attachments': atts}, open(os.path.join(d, 'attachments.json'), 'w'), indent=1)
    print('wrote', os.path.join(d, 'email.html'), len(out) // 1024, 'KB,', len(atts), 'images')
    if '--no-preview' not in sys.argv:
        prev = out
        for a in atts:
            prev = prev.replace(f'cid:{a["cid"]}', 'file://' + a['path'])
        open(os.path.join(d, '_preview.html'), 'w').write(prev)
        from playwright.sync_api import sync_playwright
        with sync_playwright() as p:
            b = p.chromium.launch(); pg = b.new_page(viewport={'width': 390, 'height': 844}, device_scale_factor=2)
            pg.goto('file://' + os.path.abspath(os.path.join(d, '_preview.html'))); pg.screenshot(path=os.path.join(d, 'preview.png'), full_page=True); b.close()
        print('preview', os.path.join(d, 'preview.png'))


if __name__ == '__main__':
    main()
