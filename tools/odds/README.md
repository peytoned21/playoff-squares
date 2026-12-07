# Live odds

`src/odds.js` is a drive model: from the live situation (score, clock, who has the ball, down, distance,
yards to the end zone) it plays out the rest of the period thousands of times, using how real drives ended
in past seasons from the same spot and time, and returns a chance for each of the 100 squares.
Seeded by the game state, so every phone shows the same numbers.

## v2 (Dec. 6, 2026) — on the site

Adds team strength (each side's implied points from the betting line and over/under, in five bins) and,
in the last 2 minutes of a half, timeouts left. The line is read from the live ESPN scoreboard, with a
stored `line`/`ou` on the bracket slot as a fallback. It is ignored in the last 2 minutes of a half,
where grading showed it made things slightly worse.

Production tables: 3,592 games, 2022–2025 (`data/odds-tables.json`, ~2.7 MB, ~405 KB gzipped).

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
