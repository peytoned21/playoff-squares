"""HTML email building blocks for The Last Digit (table layout, inline CSS: Gmail-safe, light only)."""
NAVY="#14213d";NAVY2="#1e2d4f";GOLD="#c9a961";GOLDD="#9a7b2f";PAGE="#f2efe9";CREAM="#fbf7ee";INK="#1c1b18";MUTED="#6f6a5e";SOFT="#8a8577";RULE="#ece7dc";OR="#e8661c";GREEN="#1e6b3a"
SANS="font-family:Helvetica,Arial,sans-serif;";SERIF="font-family:Georgia,'Times New Roman',serif;";MONO="font-family:'Courier New',Courier,monospace;"
def pct(x): 
    x*=100
    return f"{x:.0f}%" if x>=9.5 else (f"{x:.1f}%" if x>=0.95 else ("<1%" if x>0 else "0%"))

# ---------- html ----------
def chip(sq,kind=None):
    bg={'g':OR,None:NAVY,'x':'#b5ad9c'}[kind]
    return f'<span style="{MONO}font-size:14px;font-weight:bold;color:#ffffff;background-color:{bg};padding:2px 6px;border-radius:4px;white-space:nowrap">{sq}</span>'
def label(t,c=NAVY): return f'<div style="{SANS}font-size:11px;letter-spacing:2px;color:{c};font-weight:bold;padding-bottom:10px">{t}</div>'
def P(t,extra=""): return f'<p style="{SANS}font-size:15px;line-height:23px;color:{INK};margin:0 0 14px 0;{extra}">{t}</p>'
def block(inner,pad="24px 24px 8px 24px"): return f'<tr><td bgcolor="#FFFFFF" style="background-color:#ffffff;padding:{pad}">{inner}</td></tr>'
def head(word,sub=""): return f'<table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:6px"><tr><td style="padding:6px 0 10px 0;border-bottom:2px solid {NAVY}"><span style="{SANS}font-size:12px;letter-spacing:2.5px;color:{NAVY};font-weight:bold">{word}</span><span style="{SERIF}font-size:14px;color:{SOFT};padding-left:8px">{sub}</span></td></tr></table>'
def callout(lbl,inner,border=GOLD,bg=CREAM,lc=GOLDD): return f'<table width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td bgcolor="{bg}" style="background-color:{bg};border-left:4px solid {border};border-radius:0 10px 10px 0;padding:18px 20px">{label(lbl,lc)}{inner}</td></tr></table>'
def img(cid,alt,w=552): return f'<img src="cid:{cid}" width="{w}" alt="{alt}" style="display:block;width:100%;max-width:{w}px;height:auto;border:0">'
def header(kicker,title,dek,tiles,banner=None):
    t="".join(f'<td width="{100//len(tiles)}%" style="padding:0 4px"><table width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="{NAVY2}" style="background-color:{NAVY2};border-radius:10px;padding:14px 4px"><div style="{SERIF}font-size:28px;color:{c}">{n}</div><div style="{SANS}font-size:10px;letter-spacing:1.5px;color:#aab4c8;padding-top:2px">{l}</div></td></tr></table></td>' for n,l,c in tiles)
    b=f'<tr><td bgcolor="#fde7d8" style="background-color:#fde7d8;border-radius:12px;padding:10px 16px;{SANS}font-size:13px;font-weight:bold;color:#9a3d0c;text-align:center">{banner}</td></tr><tr><td style="height:10px"></td></tr>' if banner else ''
    return b+f'''<tr><td bgcolor="{NAVY}" style="background-color:{NAVY};border-radius:16px 16px 0 0;padding:34px 28px 28px 28px">
<div style="{SANS}font-size:11px;letter-spacing:3px;color:{GOLD};font-weight:bold">{kicker}</div>
<div style="{SERIF}font-size:34px;line-height:40px;color:#ffffff;padding-top:10px">{title}</div>
<div style="{SANS}font-size:15px;line-height:22px;color:#aab4c8;padding-top:10px">{dek}</div>
<table width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:24px"><tr>{t}</tr></table></td></tr>'''
def teambar(name,col,score,win,seed=None):
    s=f'<span style="{SANS}font-size:12px;color:{SOFT};font-weight:normal">{seed} </span>' if seed else ''
    return f'''<tr><td width="6" bgcolor="#{col}" style="background-color:#{col};border-radius:3px"></td><td style="padding:7px 12px;{SANS}font-size:17px;{'font-weight:bold;' if win else ''}color:{INK if win else MUTED}">{s}{name}</td><td align="right" style="padding:7px 0;{SERIF}font-size:24px;color:{INK if win else SOFT}">{score}</td></tr><tr><td colspan="3" style="height:4px;font-size:0;line-height:0">&nbsp;</td></tr>'''
def payout_strip(pays):
    """pays: list of (label, sq, name, pts, kind)"""
    cells="".join(f'<td width="25%" align="center" valign="top" style="padding:10px 2px;border-right:{"1px solid "+RULE if i<3 else "0"}"><div style="{SANS}font-size:10px;letter-spacing:1.5px;color:{SOFT}">{w}</div><div style="padding:6px 0 5px">{chip(s,k)}</div><div style="{SANS}font-size:13px;font-weight:bold;color:{INK}">{n}</div><div style="{MONO}font-size:12px;font-weight:bold;color:{OR if k=="g" else GREEN}">{p}</div></td>' for i,(w,s,n,p,k) in enumerate(pays))
    return f'<table width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#faf8f3;border-radius:10px"><tr>{cells}</tr></table>'
def game_card(bowl,meta,teams,pays,recap,pool_line,extra=""):
    """teams: [(name,color,score,win,seed),...] rows first"""
    tb="".join(teambar(*t) for t in teams)
    return f'''<table width="100%" cellpadding="0" cellspacing="0" border="0" style="border:1px solid {RULE};border-radius:14px"><tr><td style="padding:18px 18px 16px">
<div style="{SANS}font-size:11px;letter-spacing:2px;color:{GOLDD};font-weight:bold">{bowl}</div><div style="{SANS}font-size:12px;color:{SOFT};padding:3px 0 12px">{meta}</div>
<table width="100%" cellpadding="0" cellspacing="0" border="0">{tb}</table>
<div style="height:12px"></div>{payout_strip(pays)}<div style="height:14px"></div>
{P(recap,"font-size:15px")}{extra}<div style="{SANS}font-size:14px;line-height:21px;color:{INK};background-color:{CREAM};border-radius:8px;padding:10px 12px"><b style="color:{GOLDD}">For the pool:</b> {pool_line}</div>
</td></tr></table>'''
def timeline_rows(rows):
    return '<table width="100%" cellpadding="0" cellspacing="0" border="0">'+"".join(f'<tr><td style="padding:13px 0;border-bottom:1px solid {RULE}"><table width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td width="74" valign="top" style="{SANS}font-size:13px;font-weight:bold;color:{NAVY};padding-top:1px">{t}</td><td valign="top"><div style="{SANS}font-size:15px;font-weight:bold;color:{INK};line-height:20px">{h}</div><div style="{SANS}font-size:14px;color:{MUTED};line-height:21px;padding-top:3px">{d}</div></td></tr></table></td></tr>' for t,h,d in rows)+'</table>'
def standings(rows,note=""):
    """rows: (rank,name,pts,share,move,bold)"""
    def mv(m):
        if not m: return ''
        return f'<span style="{SANS}font-size:11px;color:{"#2e8b57" if m>0 else "#b0412e"};padding-left:6px">{"▲" if m>0 else "▼"}{abs(m)}</span>'
    s="".join(f'<tr><td width="30" style="padding:11px 0;border-bottom:1px solid {RULE};{SANS}font-size:13px;font-weight:bold;color:{NAVY}">{r}</td><td style="padding:11px 0;border-bottom:1px solid {RULE};{SANS}font-size:15px;color:{INK};{"font-weight:bold;" if b else ""}">{n}{mv(m)}</td><td align="right" style="padding:11px 0;border-bottom:1px solid {RULE};{SERIF}font-size:18px;color:{INK}">{p}</td><td width="56" align="right" style="padding:11px 0;border-bottom:1px solid {RULE};{SANS}font-size:13px;color:{SOFT}">{sh}</td></tr>' for r,n,p,sh,m,b in rows)
    return f'<table width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td></td><td></td><td align="right" style="{SANS}font-size:10px;letter-spacing:1.5px;color:{SOFT};padding-top:8px">PTS</td><td align="right" style="{SANS}font-size:10px;letter-spacing:1.5px;color:{SOFT};padding-top:8px">SHARE</td></tr>{s}</table>'+(f'<div style="height:12px"></div>'+P(note,f"font-size:14px;color:{MUTED}") if note else '')
def wrap(rows_html,preheader):
    return f'''<html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light"></head><body style="margin:0;padding:0;background-color:{PAGE}">
<div style="display:none;max-height:0;overflow:hidden">{preheader}</div>
<table width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="{PAGE}" style="background-color:{PAGE}"><tr><td align="center" style="padding:20px 10px">
<table width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px">{rows_html}</table></td></tr></table></body></html>'''
def button(url,text="OPEN THE BOARD"): return f'<tr><td align="center" bgcolor="#FFFFFF" style="background-color:#ffffff;padding:12px 24px 32px;border-radius:0 0 16px 16px"><a href="{url}" style="display:inline-block;background-color:{NAVY};color:#ffffff;{SANS}font-size:14px;font-weight:bold;letter-spacing:1px;text-decoration:none;padding:14px 28px;border-radius:8px">{text}</a></td></tr>'
def footer(t): return f'<tr><td align="center" style="padding:18px 16px 8px;{SANS}font-size:12px;line-height:18px;color:{SOFT}">{t}</td></tr>'
