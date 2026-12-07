#!/usr/bin/env python3
"""Write calendar/all.ics (every playoff game) and calendar/<slot>.ics (one game) from bracket.json.

Re-run after each round so later games show real team names (winners come from results.json):
    python3 tools/make_calendar.py
People who subscribed (webcal link) get the new names automatically; downloads are a one-time copy.
"""
import json, os, re
from datetime import datetime, timedelta, timezone

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SITE = "https://peytoned21.github.io/playoff-squares/"
ET = timezone(timedelta(hours=-5))  # every playoff game falls in Eastern Standard Time
ROUND = {0: "Bowl game", 1: "CFP First Round", 2: "CFP Quarterfinal", 3: "CFP Semifinal", 4: "CFP National Championship"}


def esc(s):
    return s.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def fold(line):
    b = line.encode("utf-8")
    if len(b) <= 75:
        return line
    out, cur = [], b""
    for ch in line:
        c = ch.encode("utf-8")
        if len(cur) + len(c) > (75 if not out else 74):
            out.append(cur.decode("utf-8")); cur = b""
        cur += c
    out.append(cur.decode("utf-8"))
    return "\r\n ".join(out)


def teams_for(slots, results, bracket):
    """Team labels per slot, using winners from results.json where known."""
    seed = {name: t["seed"] for name, t in bracket["teams"].items()}
    out = {}
    for s in slots:
        if "rows" in s:
            names = [re.sub(r"^\d+\s+", "", s["rows"]), re.sub(r"^\d+\s+", "", s["cols"])]
        else:
            names = []
            for f in s["from"]:
                if f.startswith("winner "):
                    src = f[7:]
                    r = results.get(src, {})
                    fin = (r.get("moments") or {}).get("FINAL")
                    if fin and r.get("rows") and r.get("cols"):
                        names.append(r["rows"] if fin[0] > fin[1] else r["cols"])
                    else:
                        a, b = out[src]
                        bowl = next(x for x in slots if x["id"] == src).get("bowl", src).split(" (")[0]
                        names.append(f"{a}/{b} winner" if "winner" not in a + b else f"{bowl} winner")
                else:
                    names.append(re.sub(r"^\d+\s+", "", f))
        out[s["id"]] = [f"{seed[n]} {n}" if seed.get(n) else n for n in names]
    return out


def event(s, labels, stamp):
    start = datetime.fromisoformat(f"{s['date']}T{s['kickoff_et']}:00").replace(tzinfo=ET).astimezone(timezone.utc)
    end = start + timedelta(hours=3, minutes=30)
    where = (s.get("bowl", "") + ", " + s["venue"]) if s.get("venue") and s["round"] == 0 else s.get("venue") or (f"at {s['host']}" if s.get("host") else s.get("bowl", ""))
    title = f"{labels[1]} at {labels[0]}" if s.get("host") else f"{s['bowl'].split(' (')[0]}: {labels[0]} vs {labels[1]}"
    if s["round"] == 4:
        title = f"Title game: {labels[0]} vs {labels[1]}"
    url = f"{SITE}#/game/{s['id']}"
    desc = f"{ROUND[s['round']]} on {s['tv']}. Your squares and live payouts: {url}"
    f = lambda d: d.strftime("%Y%m%dT%H%M%SZ")
    lines = ["BEGIN:VEVENT", f"UID:{s['id']}-2026-27@playoff-squares", f"DTSTAMP:{stamp}", f"DTSTART:{f(start)}", f"DTEND:{f(end)}",
             f"SUMMARY:{esc('🏈 ' + title)}", f"LOCATION:{esc(where)}", f"DESCRIPTION:{esc(desc)}", f"URL:{url}",
             "BEGIN:VALARM", "TRIGGER:-PT30M", "ACTION:DISPLAY", f"DESCRIPTION:{esc(title + ' in 30 minutes')}", "END:VALARM", "END:VEVENT"]
    return lines


def cal(events, name):
    head = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//playoff-squares//calendar//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
            f"X-WR-CALNAME:{esc(name)}", "X-WR-TIMEZONE:America/New_York", "REFRESH-INTERVAL;VALUE=DURATION:PT6H", "X-PUBLISHED-TTL:PT6H"]
    return "\r\n".join(fold(l) for l in head + events + ["END:VCALENDAR"]) + "\r\n"


def main():
    bracket = json.load(open(os.path.join(R, "bracket.json")))
    try:
        results = {k: v for k, v in json.load(open(os.path.join(R, "results.json"))).items() if not k.startswith("_")}
    except FileNotFoundError:
        results = {}
    slots = sorted(bracket["slots"], key=lambda s: (s["date"], s["kickoff_et"]))
    labels = teams_for(sorted(bracket["slots"], key=lambda s: s["round"]), results, bracket)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    os.makedirs(os.path.join(R, "calendar"), exist_ok=True)
    allev = []
    for s in slots:
        ev = event(s, labels[s["id"]], stamp)
        allev += ev
        open(os.path.join(R, "calendar", f"{s['id']}.ics"), "w", newline="").write(cal(ev, "Playoff Squares"))
    open(os.path.join(R, "calendar", "all.ics"), "w", newline="").write(cal(allev, "Playoff Squares"))
    for s in slots:
        print(s["id"], labels[s["id"]])


if __name__ == "__main__":
    main()
