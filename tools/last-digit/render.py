#!/usr/bin/env python3
"""The Last Digit, step 3: facts.json (numbers) + copy.json (the writing) -> the email.

  python3 tools/last-digit/render.py out/2026-12-15            # writes email.html, attachments.json, images, preview.png
  python3 tools/last-digit/render.py out/2026-12-15 --no-preview

Every number in the email comes from facts.json. copy.json holds only words; in its text:
  {7-3}   a square chip        {7-3!}  a highlighted (winning) square chip       **bold**
copy.json keys (all optional except headline): subject, preheader, banner, headline, dek, tiles,
  intro, bullets[], lead{slot, title, paragraphs[], chart{people[], caption}, board(bool)},
  games{slot: note}, heartbreak{label, text}, race_note, storylines[{label, text}], next_up[], everyone_note, signoff
  (EVERYONE'S SHOT is built from facts next.everyone; set "everyone": false to leave it out)
"""
import json, os, re, sys, html
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from kit import *  # noqa: F401,F403
import kit

SITE = 'https://peytoned21.github.io/playoff-squares/'
MOM = ['Q1', 'HALF', 'Q3', 'FINAL']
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
            rows.append((MLAB[m], p['square'], p['owner'], f"+{p['points']}", 'g' if m == 'FINAL' else None))
        else:
            rows.append((MLAB[m], '–', '–', '', 'x'))
    return payout_strip(rows)


def game_block(g, note_html, extra=''):
    r, c = g['rows_team'], g['cols_team']
    win_r = r['score'] > c['score']
    teams = [(r['name'], r.get('color') or '14213d', r['score'], win_r, None), (c['name'], c.get('color') or '8a8577', c['score'], not win_r, None)]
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
    top = st[:10]
    movers = [r for r in st[10:] if r['day_points'] > 0]

    def mv(r):
        d = round(r['win'] * 100) - round(r['win_before'] * 100)
        return f'<span style="color:{SOFT}">–</span>' if d == 0 else f'<span style="color:{"#2e8b57" if d > 0 else "#b0412e"}">{"▲" if d > 0 else "▼"}{abs(d)}</span>'

    def row(r):
        day = r['day_points']
        w = r['win'] * 100
        ws = f'{w:.0f}%' if w >= 9.5 else f'{w:.1f}%' if w >= 0.95 else '<1%'
        return (f'<tr><td width="26" style="padding:8px 0;border-bottom:1px solid {RULE};{SANS}font-size:13px;font-weight:bold;color:{NAVY}">{r["rank"]}</td>'
                f'<td style="padding:8px 0;border-bottom:1px solid {RULE};{SANS}font-size:15px;color:{INK};font-weight:bold">{html.escape(r["name"])}'
                f'<span style="{SANS}font-size:11px;font-weight:normal;color:{"#2e8b57" if day else SOFT};padding-left:6px">{("+" + str(day)) if day else ""}</span></td>'
                f'<td align="right" style="padding:8px 8px;border-bottom:1px solid {RULE};{SERIF}font-size:17px;color:{INK}">{r["points"]}</td>'
                f'<td align="right" width="46" style="padding:8px 0;border-bottom:1px solid {RULE};{SANS}font-size:14px;color:{INK}">{ws}</td>'
                f'<td align="right" width="36" style="padding:8px 0;border-bottom:1px solid {RULE};{SANS}font-size:12px">{mv(r)}</td></tr>')
    hdr = f'<tr><td></td><td></td><td align="right" style="{SANS}font-size:10px;letter-spacing:1.5px;color:{SOFT};padding:8px 8px 2px">PTS</td><td align="right" style="{SANS}font-size:10px;letter-spacing:1.5px;color:{SOFT};padding:8px 0 2px">WIN</td><td align="right" style="{SANS}font-size:10px;letter-spacing:1.5px;color:{SOFT};padding:8px 0 2px">±</td></tr>'
    body = ''.join(row(r) for r in top)
    if movers:
        body += f'<tr><td colspan="5" style="padding:14px 0 2px;{SANS}font-size:10px;letter-spacing:1.5px;color:{SOFT};font-weight:bold">ALSO PAID YESTERDAY</td></tr>' + ''.join(row(r) for r in movers)
    rest = [r for r in st[10:] if r['day_points'] == 0]
    tail = ''
    if rest:
        tail = f'<div style="{SANS}font-size:13px;line-height:20px;color:{MUTED};padding-top:12px"><b style="color:{SOFT};font-size:10px;letter-spacing:1.5px">EVERYONE ELSE&nbsp;&nbsp;</b>' + ' &nbsp;·&nbsp; '.join(f'{html.escape(r["name"])} {r["points"]}' for r in rest) + '</div>'
    out = head('THE RACE', 'points · chance to finish first') + f'<table width="100%" cellpadding="0" cellspacing="0" border="0">{hdr}{body}</table>{tail}<div style="height:14px"></div>'
    if note:
        out += P(rich(note), f'font-size:14px;color:{MUTED}')
    return out


def main():
    d = sys.argv[1]
    F = json.load(open(os.path.join(d, 'facts.json')))
    Cp = json.load(open(os.path.join(d, 'copy.json')))
    games = [g for g in F['games'] if g.get('payouts')]
    atts, rows = [], []

    def add_img(fn):
        atts.append({'cid': f'att{len(atts)}', 'path': os.path.abspath(os.path.join(d, fn)), 'filename': fn})
        return atts[-1]['cid']

    day_pts = sorted(((r['day_points'], r['name']) for r in F['standings'] if r['day_points']), reverse=True)
    tiles = Cp.get('tiles') or [
        (str(len(games)), 'GAME' if len(games) == 1 else 'GAMES', '#ffffff'),
        (f'+{day_pts[0][0]}' if day_pts else '0', (day_pts[0][1].upper() + "'S DAY") if day_pts else 'TOP DAY', '#7fd49a'),
        (f"{F['points_left']:,}", 'POINTS LEFT', GOLD)]
    tiles = [tuple(t) + (('#ffffff',) if len(t) == 2 else ()) for t in tiles]
    kicker = f"THE LAST DIGIT · {fmt_day(F['next_date_sent'] if F.get('next_date_sent') else F['day'], True).upper()}"
    rows.append(header(kicker, html.escape(Cp['headline']), rich(Cp.get('dek', '')), tiles, banner=Cp.get('banner')))

    # Good morning + bullets + top 5
    if Cp.get('intro') or Cp.get('bullets'):
        bh = ''.join(f'<tr><td width="18" valign="top" style="{SANS}font-size:15px;color:{OR};font-weight:bold;padding:2px 0 10px">›</td><td style="{SANS}font-size:15px;line-height:22px;color:{INK};padding:0 0 10px">{rich(b)}</td></tr>' for b in Cp.get('bullets', []))
        top5 = ' &nbsp;·&nbsp; '.join(f'<b>{html.escape(r["name"])}</b> {r["points"]}' for r in F['standings'][:5])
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
        rows.append(block(head('THE LEAD', L.get('title', '')) + '<div style="height:14px"></div>' + card + '<div style="height:18px"></div>' + paras + extra, '22px 24px 8px 24px'))

    # The other games
    others = [g for g in games if not lg or g['slot'] != lg['slot']]
    if others:
        word = {1: 'ONE', 2: 'TWO', 3: 'THREE', 4: 'FOUR', 5: 'FIVE', 6: 'SIX', 7: 'SEVEN', 8: 'EIGHT'}.get(len(others), str(len(others)))
        sb = ''.join(compact_row(g, (Cp.get('games') or {}).get(g['slot'], '')) for g in others)
        rows.append(block(head(f'THE OTHER {word}' if len(others) > 1 else 'THE OTHER GAME', 'quickly') + f'<table width="100%" cellpadding="0" cellspacing="0" border="0">{sb}</table>', '20px 24px 8px 24px'))

    # Heartbreak of the day: one near-miss, told as a short story (facts heartbreaks[] has the candidates)
    hb = Cp.get('heartbreak')
    if hb and hb.get('text'):
        rows.append(block(head('HEARTBREAK OF THE DAY', hb.get('label', '')) + f'''<div style="height:12px"></div><table width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="background:#fbf6ea;border-left:4px solid {GOLD};border-radius:8px;padding:14px 16px;{SANS}font-size:15px;line-height:23px;color:{INK}">{rich(hb['text'])}</td></tr></table>''', '20px 24px 8px 24px'))

    rows.append(block(race_table(F, Cp.get('race_note')), '20px 24px 0 24px'))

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
        td = f'{SANS}font-size:14px;line-height:20px;color:{INK};padding:7px 0;border-top:1px solid {RULE}'
        def erow(e):
            if not e.get('square'):
                return f'<tr><td style="{td}">{html.escape(e["name"])}</td><td colspan="3" style="{td};color:{SOFT}">no squares in play</td></tr>'
            pc = kit.pct(e['p_final'])
            return (f'<tr><td style="{td};font-weight:bold">{html.escape(e["name"])}</td>'
                    f'<td style="{td};white-space:nowrap"><span style="color:{SOFT};font-size:12px">{html.escape(e["game"])}</span> {chip(e["square"], None)}</td>'
                    f'<td style="{td};text-align:right;white-space:nowrap">{pc}</td><td style="{td};text-align:right;color:{MUTED}">{e["expected_points"]:.1f}</td></tr>')
        nx = F.get('next') or {}
        note = Cp.get('everyone_note') or "Your single best square for a final today, its chance before kickoff, and the points you'd expect across every payout today."
        rows.append(block(head("EVERYONE'S SHOT", fmt_day(nx['date']) if nx.get('date') else '') + f'<div style="{SANS}font-size:13px;line-height:19px;color:{MUTED};padding:10px 0 10px">{rich(note)}</div>'
            + f'<table width="100%" cellpadding="0" cellspacing="0" border="0"><tr><th style="{th}">NAME</th><th style="{th}">BEST SQUARE</th><th style="{th};text-align:right">FINAL</th><th style="{th};text-align:right">EXP PTS</th></tr>'
            + ''.join(erow(e) for e in ev) + '</table>', '20px 24px 8px 24px'))

    rows.append(button(SITE))
    rows.append(footer(rich(Cp.get('signoff') or "That's it for today. Reply with complaints; they go straight to Peyton.")))
    out = wrap(''.join(rows), html.escape(Cp.get('preheader', Cp.get('dek', ''))))
    open(os.path.join(d, 'email.html'), 'w').write(out)
    json.dump({'subject': Cp.get('subject') or f"The Last Digit: {Cp['headline']}", 'attachments': atts}, open(os.path.join(d, 'attachments.json'), 'w'), indent=1)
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
