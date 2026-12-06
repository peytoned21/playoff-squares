#!/usr/bin/env python3
"""Make a SYNTHETIC ESPN recording (made-up game) for testing replay mode, shaped like ?record=1 output.

python3 tools/make_synthetic_replay.py test   -> tests/fixtures/replay-synthetic.json  (Army-Navy test pool)
python3 tools/make_synthetic_replay.py main   -> tests/fixtures/replay-synthetic-r1g4.json (BYU-Indiana, main pool)

The made-up game goes through every status the payout code reads: pre-game, live, end of Q1,
halftime, end of Q3, end of regulation tied, overtime, Final/OT. Snapshots every 30 seconds.
"""
import json, os, sys
from datetime import datetime, timedelta, timezone

R = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GAMES = {
    "test": dict(out="replay-synthetic.json", event="401862844", date="20261212", kick="2026-12-12T20:00:00Z",
                 home=("2426", "Navy", "NAVY", "00225b"), away=("349", "Army", "ARMY", "000000")),
    "main": dict(out="replay-synthetic-r1g4.json", event="401874295", date="20261218", kick="2026-12-19T01:00:00Z",
                 home=("252", "BYU", "BYU", "0047ba"), away=("84", "Indiana", "IU", "970310")),
}
# (period, seconds left in period, side, points)
SCORES = [(1, 600, "home", 7), (1, 120, "away", 3), (2, 700, "away", 7), (2, 30, "home", 3),
          (3, 500, "home", 6), (3, 499, "home", 1), (4, 400, "away", 7), (5, 0, "home", 6), (5, 0, "home", 2)]
# Regulation ends 17-17; overtime makes it 25-17 (home).


def build(cfg):
    kick = datetime.fromisoformat(cfg["kick"].replace("Z", "+00:00"))
    snaps, t = [], kick - timedelta(minutes=20)
    timeline = []  # (wall time, status dict, period, clock_s)
    # pre-game
    while t < kick:
        timeline.append((t, "STATUS_SCHEDULED", "pre", 0, 900)); t += timedelta(seconds=30)
    for period in (1, 2, 3, 4):
        clock = 900
        while clock > 0:  # 15 game minutes take ~40 wall minutes: 30s wall = ~11s game
            timeline.append((t, "STATUS_IN_PROGRESS", "in", period, clock)); t += timedelta(seconds=30); clock = max(0, clock - 11)
        brk = 20 if period == 2 else 3
        name = "STATUS_HALFTIME" if period == 2 else "STATUS_END_PERIOD"
        for _ in range(brk * 2):
            timeline.append((t, name, "in", period, 0)); t += timedelta(seconds=30)
    for _ in range(10):  # overtime possession
        timeline.append((t, "STATUS_IN_PROGRESS", "in", 5, 0)); t += timedelta(seconds=30)
    for _ in range(20):
        timeline.append((t, "STATUS_FINAL", "post", 5, 0)); t += timedelta(seconds=30)

    for i, (wall, name, state, period, clock) in enumerate(timeline):
        lines = {"home": [0] * max(period, 0), "away": [0] * max(period, 0)}
        for (p, left, side, pts) in SCORES:
            if p < period or (p == period and (clock <= left or name != "STATUS_IN_PROGRESS" or (p == 5 and i >= len(timeline) - 20))):
                if p == 5 and name == "STATUS_IN_PROGRESS":
                    continue  # OT points land at the final
                if p <= len(lines[side]):
                    lines[side][p - 1] += pts
        comps = []
        for side in ("home", "away"):
            tid, loc, abbr, color = cfg[side]
            comps.append({"homeAway": side, "score": str(sum(lines[side])), "team": {"id": tid, "location": loc, "shortDisplayName": loc, "abbreviation": abbr, "color": color},
                          "linescores": [{"period": k + 1, "value": v, "displayValue": str(v)} for k, v in enumerate(lines[side])] if state != "pre" else []})
        mm, ss = divmod(clock, 60)
        detail = {"STATUS_SCHEDULED": "Scheduled", "STATUS_HALFTIME": "Halftime", "STATUS_FINAL": "Final/OT"}.get(name, f"{mm}:{ss:02d} - {period}")
        ev = {"id": cfg["event"], "shortName": "SYNTHETIC", "date": cfg["kick"],
              "status": {"period": period, "displayClock": f"{mm}:{ss:02d}", "type": {"name": name, "state": state, "completed": name == "STATUS_FINAL", "detail": detail, "shortDetail": detail}},
              "competitions": [{"competitors": comps}]}
        snaps.append({"t": wall.isoformat().replace("+00:00", "Z"), "url": "synthetic", "status": 200, "body": json.dumps({"events": [ev]})})
    # one simulated outage
    snaps[len(snaps) // 3]["status"] = 503
    return {"recordedWith": "playoff-squares", "synthetic": True, "snapshots": snaps}


if __name__ == "__main__":
    which = sys.argv[1] if len(sys.argv) > 1 else "test"
    cfg = GAMES[which]
    rec = build(cfg)
    out = os.path.join(R, "tests", "fixtures", cfg["out"])
    json.dump(rec, open(out, "w"))
    last = json.loads(rec["snapshots"][-1]["body"])["events"][0]
    print(out, len(rec["snapshots"]), "snapshots; final", [(c["team"]["abbreviation"], c["score"], [l["value"] for l in c["linescores"]]) for c in last["competitions"][0]["competitors"]])
