# Live odds (work in progress, not on the site yet)

`src/odds.js` is a drive model: from the live situation (score, clock, who has the ball, down, distance,
yards to the end zone) it plays out the rest of the period thousands of times, using how real drives ended
in past seasons from the same spot and time, and returns a chance for each of the 100 squares.
Seeded by the game state, so every phone shows the same numbers.

Graded Dec. 6, 2026: trained on 1,832 games' play-by-play is the production plan; for grading it was trained
on 2024 (900 games) and tested on 8,510 situations from 250 held-out 2025 games:

| Predicted chance | Average predicted | Actually won |
| --- | --- | --- |
| 0.5-1% | 0.7% | 0.6% |
| 1-2% | 1.4% | 1.3% |
| 2-5% | 3.3% | 3.5% |
| 5-10% | 7.2% | 7.5% |
| 10-20% | 13.8% | 14.8% |
| 20-40% | 26.9% | 27.8% |
| 40%+ | 65.6% | 65.6% |

Top pick right 34% of the time (historical frequency alone: 8%). Log loss 2.28 vs 3.92 for history alone;
1.18 vs 4.00 inside the last 2 minutes of a period.

`grade.js` is the harness used (runs in a browser tab holding the pulled games).
