# Playoff Squares

Free, points-only squares for the 2026-27 bowl season and College Football Playoff: 36 bowls plus 11 playoff games, one grid. One static page on GitHub Pages: no logins, no database, no money.
Live site: https://peytoned21.github.io/playoff-squares/

## Files you edit

| File | What it holds |
| --- | --- |
| `pool.json` | Title, players (first names or nicknames, initials), point values, drand round for the draw, Slush Cup setting |
| `bracket.json` | Seeds, ESPN team ids, the 11 slots (R1-G1 to CHAMP) with kickoff times and ESPN event ids |
| `results.json` | Locked scores for finished games (copied from the site, see below). Beats the live feed |
| `overrides.json` | Manual fixes. Beats everything, and shows an asterisk with the reason |

`*-test.json` versions drive the Army-Navy dress rehearsal (`?pool=test`).

## Commissioner checklist

1. **By Tue Dec. 15, 3:30 PM ET (sign-up deadline):** add players to `pool.json`, e.g. `{ "id": "peyton", "name": "Peyton", "initials": "PE" }`. Ids are permanent once locked. Squares per player = floor(100 / players); the rest are blank.
2. **Lock (Tue Dec. 15, 5:15 PM ET, before the first kickoff (moved from 4:30 to take late sign-ups)):** freeze the player list. drand round `6731396` is published at that moment. The site fetches it itself and draws squares and all 11 games' digits. Afterward, paste the round's `randomness` (from https://api.drand.sh/public/6731396) into `pool.json` → `draw.randomness` so the site no longer depends on drand. To lock at a different time, change `draw.lock` and `draw.round` before announcing (`round = floor((unix_time - 1595431050) / 30) + 1`).
3. **After each game:** open `https://peytoned21.github.io/playoff-squares/?admin=1#/rules`. Copy the text box into `results.json` and commit. The audit line flags any difference between `results.json` and ESPN.
4. **If ESPN is wrong:** add an entry to `overrides.json`:
   `{ "slot": "R1-G1", "moment": "Q3", "rows": 21, "cols": 14, "reason": "ESPN showed the wrong Q3 score", "at": "2026-12-19T17:40" }`
   `moment` is Q1, HALF, Q3 or FINAL. Scores are cumulative: rows = the higher seed, cols = the lower seed. Open phones pick up the change within about 2 minutes, plus GitHub Pages' cache delay.
5. **Slush Cup (after Jan. 25):** set `slush_cup.round` to a future drand round, announce it, then paste that round's randomness into `slush_cup.randomness`. The Standings page shows the winner.

## How scoring works

- Payout moments: end of Q1, halftime, end of Q3, final (overtime counts toward the final). Points per moment are in `pool.json`:

  | Games | Q1 / Half / Q3 / Final | Per game | Total |
  | --- | --- | --- | --- |
  | 36 bowls | 4 / 8 / 4 / 24 | 40 | 1,440 |
  | 4 first round | 10 / 20 / 10 / 60 | 100 | 400 |
  | 4 quarterfinals | 15 / 30 / 15 / 90 | 150 | 600 |
  | 2 semifinals | 20 / 40 / 20 / 120 | 200 | 400 |
  | Title game | 30 / 60 / 30 / 180 | 300 | 300 |
  | **All 47** | | | **3,140 (playoff 1,700 = 54%)** |
- Money, if any, is settled offline and is pure proportional: share of the pot = your points / all points won by someone's square (Standings "Share" column). Points landing on blank squares go to the Slush Cup raffle.
- Rows: playoff games put the higher seed on the rows; bowl games put the team ESPN lists as home on the rows.
- ESPN `linescores` are points scored in each period. The code adds them up for each moment. Final = the game score.
- A moment locks only when ESPN's status says the period is over (`STATUS_END_PERIOD`, `STATUS_HALFTIME`, a later period, or `STATUS_FINAL` with `completed: true`). The clock alone never locks a moment. A postponed or canceled game pays nothing until it is actually played.
- Payouts are recomputed from the scores on every refresh, so a missed poll never loses a payout.

## Testing

- `node tests/test-core.js` checks the draw, the payouts, overtime, the locking rules, tiebreakers and the Slush Cup. It uses ESPN data from Dec. 5 (Georgia-Texas, Miami-Wake Forest and UTSA-North Texas in overtime).
- `python3 tests/verify_draw.py` is a second, independent version of the draw in Python. The JS tests compare against it.
- `?now=2026-12-19T13:10:00-05:00` sets the site's clock for window, countdown and polling logic (scores stay real).
- `?seed=<64 hex chars>` draws with a test seed (the page marks it as not real).
- `?record=1` saves every raw ESPN response in the browser. Use **Download** on the status line to get the file.
- `?replay=<file>&speed=30[&from=<ISO time>]` plays a recording through the site.
- `node tests/test-season.js` re-derives every locked payout from the archived ESPN scoreboards in `tests/fixtures/season/` using only the site's code (results.json is the expected answer, not an input). After each lock, add that day's scoreboard from the feed branch and the expected winners.
- `python3 tests/browser-polling.py` (needs Python Playwright and Chrome) drives the built site with a fake ESPN and a fake clock: polling survives a hung request, a render error, a game running past kickoff + 6 h, and a final ESPN hasn't marked completed.
- `python3 tests/browser-chart.py [screenshot folder]` checks the chart between quarters, in overtime and on phones, plus the winner badges, the leading ring and the draw reveal (needs the feed branch).
- `node tests/replay-check.js <recording.json> <event id> <rows team id>` replays a recording through the payout code. It prints when each moment locked and fails if a locked score ever changes.

### Army-Navy dress rehearsal (Sat. Dec. 12, 3:00 PM ET, ESPN event 401862844)

1. Put the testers in `pool-test.json` before noon (the draw uses drand round 6722126, at noon ET).
2. Send `https://peytoned21.github.io/playoff-squares/?pool=test` to testers.
3. On one device that stays awake, keep `?pool=test&record=1` open all game, with the tab in front.
4. Afterward, download the recording and run `node tests/replay-check.js espn-recording-....json 401862844 2426`. Navy (2426) is on the rows.

## Visual moments (display only; scoring never depends on them)

- **Draw reveal:** the first time someone opens the site after the draw, the drand value types out, squares fill in draw order and the next game's digits spin onto the axes. People with the site open at the lock see it live. Rules page: "Watch the draw again".
- **Payout moment:** when a quarter, halftime or final pays out while the page is open, a message pops up ("+30 Sam · Final · BYU 25, IU 17"), the winning row and column sweep to the square on that game's grid, and confetti flies for finals and for your own wins (your phone buzzes too, where supported). Nothing fires for payouts that happened before you opened the page.
- **Leaderboard slide:** when standings change with the page open, rows glide to their new places and the points that went up flash "+n". Arrows (▲2 / ▼1) show how each person moved in the most recent game, and they stay after a reload.
- **Glow tiers:** squares glow brighter the more they win across the playoff (1 to 5+). Standings has "The board", all 100 squares with win counts.
- **Team colors:** color stripes on bracket cards and on each grid's axes, from `bracket.json`.
- Every animation is off for people with Reduce Motion turned on.
- To preview the payout moment: `?pool=test&seed=<64 hex>&replay=tests/fixtures/replay-synthetic.json&speed=4&from=2026-12-12T20:40:40Z#/game/TEST`

## Odds view

- Each game page has **Owners | Odds**. Odds shows each square's chance at the next payout, the top three squares, and (with "This is me") your chance at every open payout plus expected points left in the game.
- It reads the live situation from the same ESPN scoreboard the site already polls (score, quarter, clock, possession, down and distance, field position from the "PIT 18" text) and plays out the rest of the period with `src/odds.js`, learned from 7,630 college games' play-by-play (2017–2025), plus team strength from the live betting line and timeouts late in each half (`data/odds-tables.json`, loaded only when someone turns Odds on). Graded on held-out 2025 games: see `tools/odds/README.md`. Display only; never touches payouts.
- **Chart view** (game page: Owners | Odds | Chart): one line per square showing its chance to win the selected payout, play by play through that quarter (tabs: Q1, Half, Q3, Final). Built from ESPN's play-by-play (`summary?event=`), refetched every 15 s while a live game's chart is open, so it is complete whenever you open it; still there after the game. Top three squares in color, your best square dashed, the rest faint; scoring plays marked; tap or hover for the readout; a Table under it. Code: `src/chart.js`, plus `timelineFromSummary` / `windowPoints` in `src/odds.js` (which also clean ESPN quirks: one-play score blips, timeouts with no field position, plays out of clock order).
- **Replay any past college game** through the site with its real play-by-play: `?pool=test&seed=<64 hex>&replay-espn=<ESPN event id>&as=TEST&speed=20`. Example, last season's title game: `replay-espn=401769076`. The two teams are shown as the slot's teams.

## Outlook, recaps and the model page (Dec 13)

- **The outlook** (Standings, and each My Tournament page): every player's chance to finish first and top 3, projected points and share, and **Luck** (points won minus what the pregame odds expected for payouts already locked). It plays out the rest of the tournament 4,000 times with the odds model: live odds for games in progress, pregame odds (with ESPN's line) for games not started, history alone for matchups not set. Payouts are drawn independently (a stated simplification). Pregame odds are cached in the browser per pool, draw and digits. Code: `src/proj.js`.
- **Share standings**: a 1080x1350 image (top 10, points, chance to win, luckiest and snakebit) through the phone's share sheet.
- **While you were away**: the home page lists payouts that locked since this browser's last visit, your own wins first (`sq-seen` in localStorage).
- **Live days**: each live bowl row shows who leads its next payout (you highlighted); the Right now card shows your chance at the next payout and expected points for the rest of the game (loads the odds tables when a game is live and you've picked your name).
- **Stale feed warning**: a live game whose score, clock and period haven't changed for 10 minutes (not at halftime or a quarter break) says the score may be behind the broadcast.
- **Under the hood** (`#/model`, linked from Rules and every "How odds work"): an odds playground (set score, clock, ball, line; see all 100 digit pairs recompute in a few milliseconds), a heat map of how often each digit pair has hit at each payout in 7,630 games, how the model works, the report card with a calibration chart, and the experiments and bugs log. Code: `src/model.js`.

## Right now card and calendar

- The home page opens with a **Right now** card. During a game it shows the score, the next payout, who leads it, and (once you pick your name) which next score would put you in front. Between games it shows the next kickoff and your digit pairs for it.
- **Calendar:** `calendar/all.ics` (all 47 games, 30-minute alert) and `calendar/<game>.ics`. The home page offers "iPhone / Apple Calendar" (webcal subscribe), "Google Calendar" (Google's subscribe page, `render?cid=webcal://...`) and "Download .ics", plus manual "From URL" steps for Google. Each upcoming game page has one-tap "Add to Apple Calendar" and "Add to Google Calendar" (a prefilled single event that works in the Google app). Google refreshes subscriptions only every several hours. After each round, run `python3 tools/make_calendar.py` and commit, so subscribers see the real matchups.

## My Tournament pages

- `#/me/<player id>` (e.g. `…/playoff-squares/#/me/sam`): place, points, wins, best game, a points-by-round bar, every win, that person's digit pairs for all 47 games (paid ones in gold), and their 12 squares on the board.
- Tapping a name in Standings opens it, and that person's squares then glow on every grid. A **Me** tab appears once someone picks "This is me". **Share this page** opens the phone's share sheet.

## Phones: link previews and home screen

- Texting the link shows a large preview card: `og.png` (1200x630), the title and the description, from the tags in `src/template.html`. iMessage caches a preview the first time a link is sent; to force a new one after changing the image, send the link with something added, such as `?v=2`.
- **Add to Home Screen** opens the site full screen with its own icon (`icons/`, drawn by `tools/make_icons.py`) and the name "Squares". iPhone Safari users see a one-time tip; Android Chrome users get an Install button.
- `sw.js` lets the home-screen app open with no signal. It always tries the network first for the page and JSON files, and it never touches ESPN or drand, so scores are never stale. If you change `sw.js`, bump `CACHE` in it.
- A home-screen app has no pull-to-refresh, so the status line has a **Refresh** button. "This is me" is saved separately in the home-screen app and in Safari, so people pick their name once in each.

## Building

The page is a single `index.html` assembled from `src/` (`python3 tools/build.py`). `tools/make_og.py` draws the link-preview image. `tools/make_synthetic_replay.py` makes the made-up test games in `tests/fixtures/`.
