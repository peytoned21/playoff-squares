# Live odds

`src/odds.js` is a drive model: from the live situation (score, clock, who has the ball, down, distance,
yards to the end zone) it plays out the rest of the period thousands of times, using how real drives ended
in past seasons from the same spot and time, and returns a chance for each of the 100 squares.
Seeded by the game state, so every phone shows the same numbers.

## v3.3 + Release 3 fixes (Dec. 17, 2026)

Same tables. Three changes to how the model is used, none to what it learned:
- **One pregame number** (`SquaresOdds.pregame`): n = 6,000, seeded by [state, moment, "pre1"] so the number doesn't
  depend on n, cached by tables version + line bins + moment. Game page before kickoff, Me, the outlook and The Last
  Digit all use it, with line bins from `SquaresOdds.pregameSb`. They used to run 3,000 / 1,500 / 3,000 simulations with
  different seeds, and the site had no line for a game until 30 min before it (now fetched up to 48 h ahead).
- **A timeout keeps the clock stopped.** After each play the state's clock is the next play's snap, except after a
  timeout: ESPN can stamp the next play with its end (B03 half: timeout at 0:03, field goal stamped 0:00), which ended
  the half at 14-0 and gave Brett 100%. Now 41.6% (the Dec 17 email said 37% a minute earlier).
- **Victory formation only when kneeling can run the clock out**: kneels left before 4th down (4 − down), ~2 s each,
  ~38 s of clock between snaps unless the defense has a timeout, plus ~5 s for the 4th-down snap. Still only in the last
  30 s (the graded window), so this can only remove a kneel the old rule took, never add one; unknown defense timeouts
  count as none (the old rule). **Not regraded**: the lab data (`LABDATA_DIR`) isn't in the cloud workspace. Regrade
  2025 fully clocked games with lab_node.js before widening the window.

## v3.3 (Dec. 16, 2026) — on the site

**Training clocks repaired.** In thin ESPN feeds most plays in a drive carry the drive's first clock (seen live in B01). The
history has the same problem: 2017–2023 about two games in three are thin (55% of scrimmage plays share the previous play's
clock; 2024–25 about 17–20%, which is normal). So late-drive plays were learned as if they happened earlier, and the top end
ran hot. `tools/odds/clockfix.js` spreads each run of same-clock plays evenly to the next different clock in the period
(or the period end); `build_tables.js` and `lab_node.js` apply it to training games (`"rawClocks": true` for the old way).
Same production model otherwise; the old build reproduces the previous tables exactly.

Graded on fully clocked test games only (same-clock rate ≤ 20%), n = 1,000, step 5:

| | 2025 (train 2017–24, 795 games): raw → **repaired** | 2024 (train 2017–23, 704 games): raw → **repaired** |
| --- | --- | --- |
| Before a snap | 2.243 → **2.235** | 2.346 → **2.340** |
| Last 2 min, before a snap | 1.147 → **1.138** | 1.300 → **1.287** |
| Live | 2.154 → **2.150** | 2.224 → **2.222** |
| 40–60% group: predicted → won | 48.7 → 44.3 vs **48.6 → 48.8** | 48.9 → 43.1 vs **48.7 → 47.2** |
| 60%+ group | 81.4 → 78.7 vs **81.1 → 81.5** | 80.9 → 75.6 vs **80.5 → 78.9** |

Also tried: training on clean games only (2,731 games): 2.245 / last 2 min 1.155, worse than either (less data).
This fixes the overconfidence that v3.2's unshipped "top correction" was aimed at.

**Tried the same evening, not shipped: repairing drive end clocks.** Thin games also have broken drive ends (25,636 of
187,566 drives end at or before their start; 2% in clean games). `fixDrives` in `clockfix.js` (lab option
`"fixDrives": true`) rebuilds them from the next drive's start in the half (repaired median 1:43). Graded against v3.3 on
all games, n = 1,000: 2025 snap 2.242 → 2.247, last 2 min 1.151 → 1.155, live 2.157 → 2.165, and the top end went back to
overconfident (40–60% group 48.6 → 49.5 became 48.7 → 46.9); 2024 snap 2.338 → 2.340, live 2.217 → 2.224, same calibration
slide. Leaving the drive ends alone is better: a "zero-length" drive still trains the play table only through plays whose
clocks are now repaired.

## v3.4 candidate (Dec 25, 2026): 17+ leads in the second half - passed its tests, live only if Peyton says so

`h2b` below: from halftime to 5:00 left, a 17+ lead (either way) reads its own play and drive tables (100 samples, else the unsplit ones).
Every other situation reads exactly the old tables. Tested on 2026 too: 941 games no model had seen (835 fully clocked), converted from the
`espn_cfb_pbp` release of sportsdataverse-data with `convert_cfbfastr.py` (its 2025 matches our data: 931 of 932 finals, lines the same).
Rules were committed before each 2026 result (branch `odds-2026`, `tools/odds/RULE-2026.md`). n = 3,000, fully clocked games, 95% intervals by game.

| h2b minus the site's model | 2024 | 2025 | 2026 (unseen) |
| --- | --- | --- | --- |
| Log loss before a snap | -0.008 [-0.012, -0.005] | -0.007 [-0.010, -0.004] | -0.008 [-0.011, -0.005] |
| 2nd half, 17+ | -0.041 [-0.057, -0.026] | -0.033 [-0.048, -0.020] | -0.034 [-0.049, -0.019] |
| 2nd half, within 8 | -0.003 | 0.000 | -0.001 |
| Calibration gap, 17+ snaps | 0.050 -> 0.034 | 0.079 -> 0.053 | 0.071 -> 0.026 |
| Calibration gap, all other snaps | 0.034 -> 0.035 | 0.031 -> 0.033 | 0.028 -> 0.029 |

**Read this before trusting it:** `h2w` was tested on 2026 first and failed the original rule (overall gap, three seasons pooled). The measure was then split into
17+ and everything else, because the site's model runs high in blowouts and low elsewhere and the two cancel in the overall number. h2b passes the split
rule (pooled change outside blowouts +0.002 [-0.000, 0.003], close) but would also fail the original one (overall +0.008 [0.001, 0.011]).

**Bowls:** 299 bowl and playoff games, 2019-2026, each graded with earlier seasons only, against 4,044 regular games with a line of 14 or less: log loss 2.380 vs
2.403 (difference -0.023 [-0.094, 0.053]), calibration gap 0.057 vs 0.060. The model is as good in bowls. (n = 1,000, all games, clocks not filtered.)

## Tried, not shipped: the score margin earlier in the game (Dec 24, 2026)

Today the margin enters only in the last 5 minutes (`ctxBin`). Six ways of using it earlier, bins fixed before any grading:
`q4`, `h2` move `ctxBin`'s start to the 4th quarter / 2nd half with its five bins; `q4w`, `h2w` add margin tables up to 5:00 left
(17+ behind, 9-16 behind, within 8, 9-16 ahead, 17+ ahead; a table needs 100 samples, else the unsplit one); `q4b`, `h2b` add only
the two 17+ bins. Paired with the site's model on the same snaps and seeds; 95% intervals resample whole games.
Fully clocked games (795 in 2025, trained 2017-24; 704 in 2024, trained 2017-23), step 5.

Change in log loss before a snap (negative = better); calibration gap = sum over the 9 buckets of |predicted - won| per snap.

| First grading, n = 1,000 | 2025 | 2024 | 2025, 2nd half 17+ | 2024, 2nd half 17+ | Calibration gap 2025 / 2024 |
| --- | --- | --- | --- | --- | --- |
| site's model | 2.238 | 2.335 | 2.033 | 2.185 | 0.0195 / 0.0337 |
| q4 | -0.009 | -0.000 | -0.022 | -0.007 | 0.0211 / 0.0354 |
| h2 | -0.013 | -0.010 | -0.030 | -0.035 | 0.0193 / 0.0409 |
| q4w | -0.007 | -0.004 | -0.018 | -0.016 | 0.0216 / 0.0373 |
| **h2w** | -0.010 | -0.011 | -0.033 | -0.043 | 0.0212 / 0.0365 |
| q4b | -0.004 | -0.003 | -0.020 | -0.013 | 0.0244 / 0.0367 |
| h2b | -0.006 | -0.007 | -0.031 | -0.041 | 0.0241 / 0.0389 |

| h2w again, new seeds, n = 3,000 (as on the site) | 2025 | 2024 |
| --- | --- | --- |
| Before a snap | -0.009 [-0.012, -0.005] | -0.011 [-0.015, -0.008] |
| Last 2 min | -0.001 [-0.002, 0.001] | -0.001 [-0.004, 0.002] |
| 2nd half, 17+ | -0.030 [-0.044, -0.017] | -0.044 [-0.060, -0.029] |
| Calibration gap | 0.0139 -> 0.0268, +0.013 [0.003, 0.016] | 0.0240 -> 0.0292, +0.005 [-0.006, 0.014] |

**Why not:** the rule set beforehand was better log loss in both years *and* no worse calibration. h2w is sharper, in blowouts most
of all, but its overall gap was larger in all four gradings and clearly so in one. The biggest piece is the 2-5% group (2025: says
3.24%, wins 3.48%; the site's model 3.27% and 3.39%). On all games instead of clean ones the gap moved +0.010 and -0.001. Tables would
grow 3.2 -> 4.3 MB (510 -> 714 KB gzipped). Worth another look with new data (2026) rather than more tuning on these two seasons.

**Reproducing v3.3's numbers:** it needs the old kneel rule and the old seeds. Today's model scores 2.238 / 1.135 / 2.149 (2025) and
2.335 / 1.276 / 2.220 (2024) in the lab. New seeds alone move the overall score by about 0.003, so compare models on the same seeds.
The code, tables and harness (`grade_margin.js`, `grade_margin_report.js`) are in local commit 3dc5411, reverted after grading.

## v3.2 patch (Dec. 15, 2026, night) — still on the site
Two end-of-game fixes found on B01 (Kennesaw State at Tulsa); not re-graded on 2025.
- **Clock after a play.** ESPN stamps a play with the clock at its snap. In play-by-play timelines (Chart view, The Last
  Digit) the odds after a play now use the next listed play's clock in the same period; points stay plotted at the snap.
  B01's last play (0:08, fumble, game over) had Shannon at 34% with "8 seconds left"; now 100%.
- **Unstamped plays (later the same night).** In thin feeds ESPN clocks only the first play of a drive (B01: 122 of 200
  plays had no clock of their own). `playTimes` fixes points (new clocks, "(mm:ss)" in the text, each drive's end
  clock, period ends) and places the rest by ESPN's real-world timestamp per play, each gap capped at 45 s so TV breaks
  don't count. B01's Q1 chart went from 7 distinct times to 38. Fully clocked games come out as before.
- **Victory formation.** A team ahead with the ball (a snap, not a kickoff) in the last 30 seconds of the game ends it.
  Applies to live odds too.

## v3.2 (Dec. 13, 2026, afternoon)

**The betting line fades out instead of switching off.** v3.1 dropped team strength at exactly 2:00 left in a half (it tests
worse late), which made the odds jump at the 2:00 mark. Now `predict` blends the with-line and without-line simulations
between 3:00 and 1:00 left (weight on the line = (left − 60) / 120). Inside that window it runs both simulations.

Tuned on 2024 (train 2017–23, 400 games, n = 1,000): fade windows 90–150, 60–180 and 120–240 s; 60–180 best.
Final test on all 932 games of 2025 (train 2017–24, n = 2,000), never used for tuning:

| (2025) | v3.1 | **v3.2** | v3.2 + top correction (not shipped) |
| --- | --- | --- | --- |
| Before a snap | 2.234 | **2.232** | 2.232 |
| Last 2 min, before a snap | 1.151 | **1.145** | 1.146 |
| Live | 2.147 | **2.145** | 2.146 |
| Last 2 min, live | 1.031 | **1.026** | 1.028 |
| Jump at 2:00: mean change in the actual square's chance between the snaps either side (174 pairs) | 0.149 | **0.143** | 0.139 |
| 40–60% group: predicted → won | 48.6 → 46.2 | 48.7 → 46.1 | 46.3 → 48.3 |
| 60%+ group | 81.2 → 79.2 | 81.1 → 79.3 | 80.9 → 81.5 |

**Top correction, not shipped:** subtracting 0.2 from the log-odds of any square above 40% (`cand.js` `logit: [0.4, 0.2]`;
also tried [0.4, 0.1], [0.3, 0.15] and a linear shrink) fixes the 60%+ group but overshoots the 40–60% group and scores slightly
worse than v3.2 alone. The lab now also reports `cross2`, the jump between consecutive snaps on either side of 2:00.

## v3.1 (Dec. 13, 2026, overnight)

Two fixes from watching Army-Navy, graded on all 932 games of 2025 (2,000 simulations, `tools/odds/lab_node.js`):

- **Kickoff wobble:** between possessions the model now starts from the play table at 1st & 10 (the table the first snap
  uses) instead of the drive-start table, so odds no longer lurch at the first snap.
- **Seconds left in a half:** the "half just ends" rule now applies only after a score (history: another score follows
  only 1.7% of the time with 1-7 s left). After a punt or turnover the team gets a real snap, which the play table handles.

| (2025, same harness) | v3.0 | **v3.1** |
| --- | --- | --- |
| Before a snap | 2.236 | **2.234** |
| Last 2 min, before a snap | 1.161 | **1.151** |
| Live, incl. after scores and possession changes | 2.151 | **2.147** |
| Last 2 min, live | 1.053 | **1.031** |
| Mean change in the actual square's chance, live → next snap | 1.6 pts | **1.0 pts** |

v3.1 calibration (2025, before every snap): predicted 0.7% → won 0.7%; 1.4 → 1.4; 3.3 → 3.5; 7.1 → 7.1; 13.9 → 14.0;
26.9 → 26.0; 48.6 → 46.2; 81.2 → 79.2. (Shown as a chart on the site's Under the hood page.)

Node lab (no browser needed once the labdata branch is checked out):
`node tools/odds/lab_node.js LABDATA_DIR '{"model":"base","trainYears":[2017,...,2024],"testYears":[2025],"nTest":932,"n":2000}'`
(`model: "cand"` grades `tools/odds/cand.js`; prints snap, live and wobble metrics).

## v3 (Dec. 13, 2026) — on the site

Same model as v2 (plus the Dec. 12 fixes: pending tries, two-point chart late, a half with seconds left just ends),
retrained on far more and better data:

- **7,630 games, 2017–2025** (was 3,592, 2022–2025): ESPN play-by-play for 2021–25 pulled with `pull.js`;
  2017–20 from [cfbfastR-data](https://github.com/sportsdataverse/cfbfastR-data) (ESPN-derived), converted with `convert_cfbfastr.py`.
- **Consensus closing lines for every game** (`lines_cfbfastr.py`, cfbfastR-data betting file). ESPN's archive has almost no
  lines after 2022 (2024: 0 of 901 games), so v2 learned team strength from one season.
- **Live line read from ESPN's numeric spread** (`impliedOdds`), not by matching the abbreviation in "AF -7.5" (the team is AFA),
  which silently dropped team strength for some games.

### Final test (2025, never used for tuning: 932 games, 3,000 simulations per estimate, as on the site)

| | v2 recipe (2022–24, ESPN lines) | **v3 (2017–24, consensus lines)** |
| --- | --- | --- |
| Before a snap: log loss | 2.287 | **2.258** |
| Live, incl. right after scores, kickoffs, punts, turnovers | 2.170 | **2.146** |
| Last 2 minutes of a period | 1.232 | **1.208** |
| End of Q1 / Halftime / End of Q3 / Final | 2.035 / 2.464 / 2.188 / 2.419 | **2.012 / 2.432 / 2.154 / 2.392** |
| Top pick right | 35.4% | 35.7% |

History alone scores 3.91.

### What was tried (tuning: train 2021–23 or wider, test all of 2024)

| Change | Result |
| --- | --- |
| Lines for every game (strength in training and test) | **2.415 → 2.374** |
| More seasons: 2017–23 vs 2021–23 | **2.374 → 2.349**; 2014–23 2.352 (the oldest seasons start to hurt) |
| Weighting recent seasons (x2, x3; older x0.5) | no gain (2.349–2.355) |
| 3,000 vs 1,000 simulations | 2.417 → 2.396 (the site already uses 3,000 for odds, 1,500 for the chart) |
| Tempering probabilities / blending with history | helped v2 a little (2.368 → 2.356), nothing once trained on more data |
| Shrinkage between specific and general situations | no gain |
| Sampled kickoff spot instead of the 25 | no gain |
| Strength kept in the last 2 minutes of a half | worse (late 1.310 → 1.342); still dropped |

### Reproduce

The games live on the repo's `labdata` branch (`espn-2021-2025.json.gz`, `compact-2014..2021.json.gz`, `lines.json`).
- Tables: `./tools/odds/mkmodels.sh && node tools/odds/build_tables.js LABDATA_DIR 2017 2025 > data/odds-tables.json`
- Grading: in a tab on the site, load `tools/odds/pull.js` and `lab.js`, then `await LAB.init(); await LAB.addHist(); await LAB.applyLines();`
  and `await LAB.pgrade({ trainYears: [...], testYears: [2025], n: 3000 })` (runs in Web Workers on every core; about 4 minutes).
  `LAB.init()` reads games pulled into that browser by `PULL.games()`; to grade without pulling, load the labdata files instead.
  Candidates go in `tools/odds/cand.js` (options via `buildOpt` / `predictOpt`).

## v2 (Dec. 6, 2026)

Adds team strength (each side's implied points from the betting line and over/under, in five bins) and,
in the last 2 minutes of a half, timeouts left. The line is read from the live ESPN scoreboard, with a
stored `line`/`ou` on the bracket slot as a fallback. It is ignored in the last 2 minutes of a half,
where grading showed it made things slightly worse.

Production tables (before v3): 3,592 games, 2022–2025 (`data/odds-tables.json`, ~2.7 MB, ~405 KB gzipped).

Graded by training on 2022–24 (2,660 games) and testing on 13,780 situations from 400 held-out 2025 games:

| Version | Log loss (lower is better) | Top pick right | Last 2 min of a period |
| --- | --- | --- | --- |
| History alone | 3.904 | — | — |
| v1 (situation only) | 2.315 | 33.8% | 1.186 |
| + 2nd-half kickoff receiver | 2.315 | 33.8% | 1.191 (dropped) |
| + betting line | 2.247 | 35.4% | 1.204 |
| + timeouts alone, no line | 2.317 | 33.7% | 1.190 (dropped) |
| **v2: line (not late) + timeouts** | **2.241** | **35.4%** | **1.186** |

v2 calibration on the same test:

| Predicted chance | Average predicted | Actually won |
| --- | --- | --- |
| 0.5-1% | 0.7% | 0.6% |
| 1-2% | 1.4% | 1.4% |
| 2-5% | 3.2% | 3.6% |
| 5-10% | 7.0% | 7.4% |
| 10-20% | 14.2% | 14.4% |
| 20-40% | 26.8% | 25.7% |
| 40%+ | 67.1% | 61.9% |

The top bin runs a little hot: a square shown at 67% wins about 62% of the time.

`grade.js` (v1) and `grade2.js` (v2 variants) are the harnesses used; they run in a browser tab holding the pulled games.

## What scores next (Dec 24, sweat mode)

`SquaresOdds.predictRoutes(tables, state, moment, n)` is `predict()` with each run also filed under the first score before the
payout (`none`, `r3`, `r7`, `c3`, ...: side that got the points + how many). Recording draws no random numbers, so the chances
are the same numbers `predict()` gives (test-odds checks this). Sweat mode uses it for "If the next score is…" and for the
steps on a long shot's screen.

Graded with `tools/odds/grade_next.js` + `grade_next_report.js` (trained 2017–2024, tested on all 932 games of 2025; every 5th
snap, plus every snap in the last 3:00 of a quarter). Six outcomes: nothing, field goal or touchdown by either side, other.

| | snaps | log loss, model | no-model baseline | top pick right, model / baseline |
|---|---|---|---|---|
| every 5th snap | 32,747 | 1.263 | 1.471 | 53% / 43% |
| last 3:00 of a quarter | 43,064 | 0.983 | 1.224 | 67% / 61% |
| last 1:00 | 17,292 | 0.852 | 1.039 | 75% / 71% |

Calibration in the last 3:00 (model said → happened): 3%→4%, 7%→7%, 14%→14%, 25%→24%, 37%→35%, 52%→51%, 70%→71%, 92%→89%.
So it is honest through the middle and a few points too sure at the very top (says 92%, happens 89%; in the last 1:00, 95% → 91%).
Safeties and other odd scores are under-counted (0.6% said, 1.5% happened; some of that is feed noise).
After a touchdown: model 6 / 7 / 8 points = 6% / 92% / 2%; real 6% / 91% / 4%.
The baseline is measured on the test games themselves, which flatters it.

Run: `git fetch --depth=1 origin labdata:labdata`, copy its files to a folder, then
`node tools/odds/grade_next.js DIR '{"nTest":2000,"raw":true,"part":[0,2]}' > p0.json` (and part `[1,2]`), then
`node tools/odds/grade_next_report.js p0.json p1.json`. About 3 minutes on two cores.
