# The Last Digit

The pool's morning email. One issue the morning after every game day. A scheduled task starts at 6:07 a.m. ET (after 6, so the alerts it starts watch today) and,
since Dec 16, **sends it straight to the pool** from Peyton's Gmail (To Peyton, everyone else BCC) when every gate
passes; when a gate fails it **holds**: a Gmail draft for Peyton plus a saved copy on the feed branch (see "Send, hold
and archive"). This folder holds everything that makes it; the private parts (recipients, house rules about people)
live in the CFP Squares project doc `claude/morning-squares-email.md` and the scheduled task's prompt, not here.
The task prompt is the source of truth for the run's order of steps; this README describes the same steps.

## How an issue gets made

```
ESPN ──(GitHub Action; the task also dispatches it)──▶ feed branch ──▶ facts.js ──▶ facts.json ──▶ (Claude writes) copy.json
  ──▶ lint + editor ──▶ render.py ──▶ email.html + images ──▶ final check ──▶ lock_results.py ──▶ GATE ──▶ send + archive  (or HOLD: draft + held/)
```

1. **Data.** `fetch_feed.py` saves ESPN's scoreboard and full game summaries (play-by-play) for bracket games to the
   `feed` branch (`scoreboard/`, `raw/`, `games/`). It runs in GitHub Actions because Claude's sandbox can't reach ESPN.
   If the feed is missing a game, fall back to `manual_feed.py`: read the ESPN game page with WebFetch
   (`https://www.espn.com/college-football/game/_/gameId/<espn_event_id>`), write `manual/<slot>.json`, check the
   scoring plays add up to the line score, run it, and commit the result to the `feed` branch so later issues have it.
2. **Facts.** `node tools/last-digit/facts.js --day <ET date of the games> --feed <feed checkout> --out out/<day>`
   computes, with the site's own code (`src/core.js`, `src/odds.js`): every payout, standings before and after,
   each payout's pregame odds, how each payout moment's odds moved play by play (`moment_swings`, `peaks_*`),
   each person's chance at the final through the game (`final_chart`: every scoring play, every 2 game minutes, and
   every FINAL peak of 10%+ with the plays either side of it, at the same value as `peaks_FINAL`, marked `peak`), a Monte Carlo of the race to first place
   before and after the day, and the next game day (betting-line projected score and whose square it lands on,
   expected points per person). Everything is by name.
   A chance of 99.5%+ that then lost is an ESPN clock glitch: facts.js drops it, uses the person's best real moment, and lists it in the game's `odds_glitches`.
3. **Copy.** Claude reads `facts.json` and `feed/games/<event>.json` (scoring plays, leaders, team stats) and writes
   `out/<day>/copy.json`. Words only. Every number and name in it must be in those files, the game's `recap`, or
   `out/<day>/notes/` (see "Background reading").
4. **Render.** `python3 tools/last-digit/render.py out/<day>` builds `email.html`, the images (lead chart, the lead
   game's board) and `attachments.json`, plus `preview.png` (390 px wide, how it looks on a phone). Look at the preview.
5. **Final check.** A fresh subagent that saw none of the drafting looks at the preview and every image and returns
   PASS or FAIL (MINOR/MAJOR). One round of MINOR fixes is allowed; anything else holds.
6. **Lock** (before the send decision). `python3 tools/last-digit/lock_results.py out/<day>/facts.json --write --feed feed`,
   then `node tests/test-season.js`, then commit `results.json` and `tests/fixtures/season/` to main and push. With `--feed`
   each newly locked game's ESPN scoreboard and winners join the season regression (Release 5.6); a failing season test
   means don't commit, and hold. This is the site's locked-results file (the Rules page promises it): once a
   game is in it, the site no longer depends on ESPN for that game. It only locks games ESPN calls final whose
   play-by-play agrees with the line score, and never overwrites an entry. **Any `SKIP` line holds the issue**: it means
   the play-by-play and the line score disagree (or a lock conflicts), so the email's numbers may be wrong.
   Manual-feed days don't lock, and that alone doesn't hold.
7. **Gate, then send or hold.** Sends only if: the final check passed, lint has no ERRORs, the editor's fact fixes are
   in, the render check passed, the lock printed no SKIP, the tracker gave 15+ addresses, and the issue isn't already
   in Sent (searched by subject **and** by its dateline, so an edited subject still blocks a resend). Message: To
   Peyton, everyone else in BCC, `htmlBody` = email.html, each image an inline attachment in `attachments.json` order
   (`cid:att0`, `cid:att1`, …), attachment `content` = `sha256:<hash>:<absolute path>`. `send_message` is called once,
   never retried. See "Send, hold and archive".
   **Then put Peyton's copy in his inbox (Dec 24, Peyton: "have it get sent to me too"):** a filter in his Gmail
   files mail he sends to himself under labels and skips the inbox, so right after a successful send call
   `label_message` on the sent message id with `["INBOX", "UNREAD", "CATEGORY_PERSONAL"]`. It only changes Peyton's own copy;
   it sends nothing. If it fails, note "inbox copy not labeled" in the finish line and carry on.

## Background reading (before the story hunt)

The play-by-play says what happened; it doesn't say why it mattered. Two sources fill that in, for every game:

- **ESPN's recap** (usually AP): `feed/games/<event>.json` → `recap.text` (also `facts.json` → `games[].espn.recap`).
  The feed refetches a final for up to 12 hours until it appears. If it's missing, go without it.
- **Both schools' official recaps.** For each game, WebSearch the school's athletics site for its recap of the game
  (e.g. `Tulsa Golden Hurricane Veterans Bowl recap site:tulsahurricane.com`, or the school name plus "athletics" if the
  domain isn't known), and WebFetch it. Official sites only (the school's own athletics domain, plus the conference or
  bowl site if the school has nothing yet); no fan sites, newspapers or message boards. If nothing is up, move on.
  Write what you learn to `out/<day>/notes/<event>.json`:
  `{"event": "...", "slot": "B01", "sources": [{"school": "...", "title": "...", "url": "..."}], "facts": ["..."]}`.
  `facts` are short sentences in your own words: records and firsts ("longest field goal in program history"), streaks,
  season context (records, bowl history), injuries or opt-outs, a player's backstory (a transfer beating his old team),
  milestones. No quotes, no game summary, nothing the play-by-play already has.

How to use them:
- **Background only.** Take facts, never wording: no quotes from anyone (players, coaches, AP), and don't follow a
  recap's structure or rhythm. lint.py blocks any 7-word run copied from a recap or the notes.
- **The pool is still the story.** A recap fact earns a place only when it sharpens a sentence about the football or
  the money ("the winning throw came from a quarterback who started four games for the other team last year").
  One or two per game at most; most days most of them go unused.
- Numbers from the recap and notes count as data for lint.py, so the editor checks them: anything surprising gets
  verified against its source line.
- After the issue is drafted, copy `out/<day>/notes/` to the feed branch as `notes/` with the issue archive.

## Story hunt (before writing anything)

The best story is rarely the obvious one, so survey everything first and write the shortlist down in
`out/<day>/stories.md`:
- Every game: the four payouts, who was favored and when (`peaks_*`), every scoring play and how it moved people
  (`moment_swings[].moved`), and the biggest plays of any kind (`big_plays`: includes non-scoring plays like a red-zone
  interception or a missed field goal that swung someone's chance by 15+ points, with ESPN's play text).
- `story_seeds`: candidate stories already scored by money and surprise (late deciders in the final
  two minutes of a quarter, sweeps, first wins, doubles squares like 7-7, hot-potato payouts that changed hands 4+
  times, non-scoring swings, heartbreaks, big days, big climbers, jumps in the chance to finish first).
- The football itself (`feed/games`: scoring plays, leaders, stats), the background facts (recap, `notes/`), and the
  last issues (callbacks, running threads).
- `book` (the season so far) and `next.sweating`, for the RUNNING FEATURES below.

### Running features (sporadic, never all at once)
These make the season feel like a story, but only when there's news. Use at most one or two per issue, as a
STORYLINES item (`label` like "RECORD BOOK", "THE BOARD", "DROUGHT WATCH") or a line in the bullets or NEXT UP:
- **Record book** (`book.records`: biggest payout, best day, latest decider in seconds left, most hands a payout
  changed, first sweep). Mention a record ONLY on the day it's set (`new_today`), and not on the first game day
  (everything is a record then). Phrase it as a pool record: "New pool record: a final decided with 14 seconds left."
- **The board** (`book.board`: how often each score digit has paid, digits that never have, repeat digit pairs, a
  person's fixed square that keeps winning). Roughly twice a week, or when something is genuinely odd ("no one has
  been paid on a 5, 6 or 8 all bowl season"). Remember the digits are redrawn every game; a fixed square winning
  often is luck, and that's the joke.
- **Streaks and droughts** (`book.hot`, `book.droughts`, `book.never_paid`, `book.drought_ended_today`). A drought
  ending (3+ game days) is a great one-liner; a long drought can become a gentle running joke (rotate who). The
  never-paid count is good early in the season and stops being interesting once it's small.
- **Sweating tonight** (`next.sweating`: who has the most riding on the next game day, in expected dollars,
  with their best square). Most days, one line in NEXT UP, phrased differently each time.

Write at least 8 candidates, one line each with the people, the numbers and why it's interesting, ranked. Then assign:
the lead, the heartbreak, the play card (if used), an angle for each other game, and one surprising stat for the bullets.
Hand stories.md to the editor too, so "missed opportunity" can be checked against it.

## Quality: style guide, lint, editor (added Dec 15)

The bar is an email people look forward to, like The Athletic's Until Saturday and The Pulse. Three steps protect it:

1. **Read `STYLE.md` before writing.** The techniques to borrow, the house voice, what never to write, the quality bar.
2. **`python3 tools/last-digit/lint.py out/<day> --feed feed`** after writing copy.json. ERRORs (dashes, stock phrases,
   "not X but Y", groups of three in headlines) must be fixed; every WARN (numbers not found in the data, repeated
   openers, flat rhythm, length, phrases reused from the last three issues) must be checked and fixed or confirmed.
3. **Editor pass.** A separate reviewer (a subagent that didn't write the draft) gets STYLE.md's editor's brief, the
   draft, facts.json and the last three issues, and returns a fact check, the two weakest passages rewritten, a
   headline verdict, one missed opportunity and a grade. Apply it, then lint again, then render.

The archive (`feed` branch `issues/`) is what lint.py and the editor use to catch repeats; read the last two from there
before writing. It's written only for issues that actually went out (see next section).

## Send, hold and archive (Release 2, Dec 17)

The run's working folder (`out/<day>/`) dies with its container, so anything tomorrow needs goes to the `feed` branch.
Every feed-branch push retries once after `git pull --rebase origin feed` (the feed workflow commits there too).

- **DATELINE** = the kicker at the top of every issue, `THE LAST DIGIT · THU, DEC 17` (the send date). **Sent search**
  = Gmail `in:sent newer_than:3d "THE LAST DIGIT" "THU, DEC 17"`, plus `subject:"<subject>"` when the subject is known.
- **Sent.** Right after `send_message` succeeds, the run writes `issues/<day>.json` (copy.json + `sent_message_id`,
  `sent_at`) and pushes it before anything else: that file is the send record. Then `issues/<day>-stories.md` and
  `notes/<event>.json`. If the record can't be pushed, the finish line starts "ARCHIVE NOT SAVED" (the Sent search still
  blocks a resend tomorrow).
- **Held.** A Gmail draft, and `held/<day>/` on the feed branch: `copy.json`, `stories.md`, `attachments.json`,
  `notes/`, and `hold.json` = `{day, subject, dateline, draft_id, held_at, reasons[]}` (every failed gate, in the
  final checker's own words, and any lock SKIP lines). No `issues/<day>.json`.
- **Promotion (start of every run, even no-game days).** For each `held/<day>/` without `issues/<day>.json`, the run
  does the Sent search with hold.json's dateline and subject. Found (Peyton sent the draft himself): it writes
  `issues/<day>.json` with `sent_by_hand: true`, `sent_message_id`, `sent_at`, `held_reasons`, moves the stories and
  notes over, and removes `held/<day>/`. Not found: left alone, and the finish line says it was never sent. Promotion
  only reads Gmail; it never sends or drafts.
- **Already done today?** `issues/<yesterday>.json` exists → stop. Found in Sent without a record → restore the record
  and stop. `held/<yesterday>/` exists → stop ("already waiting in your drafts"). One draft or one email per day, ever.
- **Bookkeeping fields** (`reconstructed`, `reconstructed_from`, `sent_by_hand`, `sent_message_id`, `sent_at`,
  `held_reasons`, `record_only`) are skipped by lint's repeat check. `issues/2026-12-16.json` is `reconstructed`: the
  Dec 17 run held, Peyton sent the draft at 7:03 a.m., and the file was rebuilt from the sent email.

## From the chat (the pool's GroupMe as an editorial source)

The pool has a private GroupMe ("Squares 2026-2027"). A job in the **private** repo `peytoned21/squares-chat` saves the
last 36 hours to `chat/latest.json`: first names, GroupMe message ids, times to the second, likes, `reply_to`, and
`player` (pool id) when the private `roster.json` can tell who it is (never on an ambiguous first name: Gray, Larry,
John). **Nothing from the chat goes in this public repo**: not raw messages, not paraphrases, not the invite link.

The chat is a second perspective on the same day of football. The newsletter must be just as good if nobody posts.
There is no target frequency and no need to show the chat was read. Using it only to sharpen judgment, with no
quotation, is a full success.

### Tools
1. `chat.py tag --chat ../squares-chat/chat/latest.json --feed feed --day <yesterday> --out out/<yesterday>` (after
   facts.js). Per message: game, quarter, clock, score, the play just before and after (`prev_play`, `next_play`,
   `secs_after_prev_play`), `overlap` when two games were live, `reply_to_i`, and for a known speaker `speaker`: their
   squares in that game (away-home), the open payout, their chance just before the message, the best chance they
   reached later in that window, the favorite then, and who won it. `summary`: messages, distinct speakers, most-liked,
   live messages per game. Lines that can't be used: money, links, contact details, @mentions, before the game day;
   one- or two-word lines are `exchange_only` (usable only beside a full line from the same moment).
2. Optional `chat` block in copy.json: `{"sub", "intro" (optional), "lines": [{"id", "name", "text", "when"}]}`;
   `id` is the candidate id (required when the same words appear twice). A callback to a quote published in an
   earlier issue adds `"from_day": "<day>"` and must match `squares-chat/used/<day>.json` word for word.
3. `chat.py verify out/<yesterday>` before every render: checks each line against its candidate, pins ids, adds the
   invite link (`join`, from the private `join_url.txt`). Any problem removes the block and prints FAIL; it never
   holds the issue. lint.py skips the verbatim `name`/`text`/`id`/`from_day` but checks `sub`, `intro`, `when`.
4. Public archive: `chat.py public <copy.json> <dest>` writes a copy with the whole chat block replaced by
   `{"chat_included": true, "chat_line_count": N}`; `chat.py scrub out/<yesterday> <files>` blanks any chat text in
   stories.md, hold.json or anything else bound for the feed branch. The full block goes to `squares-chat/used/<day>.json`.

### How much attention the chat gets (internal; never shown to readers)
Read the summary and the candidates against facts.json and decide, by judgment, not thresholds:
- **Nothing there:** silence, greetings, admin, payment talk, generic reactions, private context. Ignore it. Don't
  mention the chat; don't hunt for a story.
- **Useful context:** it shows what people cared about, watched, or were confused by, but nothing deserves quoting.
  Let it steer story choice, emphasis or an explanation. No section.
- **A publishable moment:** one message (or a short exchange) that improves the issue through humor, insight, timing,
  surprise or a link to a verified squares outcome. A short section; one line is enough.
- **The day's best story:** the chat and the squares together make one of the top stories (a remarkable call, two
  owners needing opposite outcomes, a reversal with a payoff). It can shape the lead, headline and visuals. Quotes and
  attributed reactions still appear only inside FROM THE CHAT.

### Reading it (after the football and squares stories are ranked on their own)
For each promising message: which game, what had just happened, what happened next, the speaker's squares (from
`speaker`), who stood to gain or lose, whether the result made the message better, and whether it would interest
someone who wasn't there. A dull message can become great once tied to the squares; a funny-at-the-time one can be
dead by morning. The best material connects the person to the math: celebrating a lead that was shakier than they
knew, complaining right before winning, rooting for a strange football decision that their square explains, two people
needing opposite outcomes from one drive, a prediction that came true. These are things to check, never to assume.
Describe motives only from the speaker's own clear words or an unambiguous squares relationship. Never invent feelings.

Using it without quoting: when two stories are close, favor the one people demonstrably cared about; if people were
confused about a payout, explain the mechanics in the recap; if they talk about someone's luck, check it against the
season numbers; if a lopsided game drew a lot of talk, look for the squares drama behind it. Never promote a weaker
story because someone commented on it. Silence isn't disinterest: most of the pool never posts, and the issue serves
all 25. Outside FROM THE CHAT, write only from verified facts: never quote, paraphrase or attribute a chat message there.

Engagement (likes, replies, clusters around a play, how many different people reacted) is a signal worth a second
look, never a qualification. Ten messages from one person are not ten people. Don't publish engagement numbers.

### Timing and identity
Broadcasts lag, ESPN's clocks lag, several plays fit in a minute, people answer the previous play, games overlap and
run past midnight. Don't assume a message is about the latest play. Judge confidence from the words, the messages
around it and `prev_play`/`next_play`:
- **High:** game and event are clear. Specific context ("with 0:12 left") is fine.
- **Medium:** the game is clear, the exact play isn't. Say the quarter or drive, not the play.
- **Low:** game, meaning or order is unclear (any `overlap` without words that settle it). Leave it out.
Call something a prediction only when the words clearly look ahead and the timing is convincing; a message just
before ESPN's wallclock is not enough. Never state someone's percentage at the second they posted; "about 1 in 10"
from `chance_before` is as precise as it gets. Only claim squares for a speaker with a `player`; without one, a line
can still run with no ownership claim.

### The bar for quoting
Only if it adds real humor, a sharp or accurate call, irony from what happened next, a memorable reaction, an
unusual rooting interest, a person-and-game connection that makes the story much better, or an exchange with a
payoff; and it reads well the next morning for someone who missed it, needs at most two sentences of setup, earns its
space, and the speaker would be comfortable seeing it. If unsure, leave it out. Usually not enough: generic
excitement, ordinary complaints, routine football talk, acknowledging a win, inside jokes, a line chosen for its
likes, admin questions, congratulations, anything the issue already covers better, anything funny only because it
makes someone look foolish. The bar doesn't move with how recently the section ran, and nobody is owed a feature.

Shape: a small piece of sports writing, not a transcript. One great line beats three good ones; a two-message
exchange that tells a story beats three unrelated lines. Often best: a one-sentence setup, the quote, one verified
sentence on what happened. Let it land; don't explain the joke or add one. Angles to try (never as fixed headings):
famous last words, called it, the exchange, the receipt, the rooting interest, the perfect reaction, the
commissioner's office, the reversal, the accidental prophet. Write a fresh dek each time.

### Kindness and continuity
Friends enjoying an absurd outcome together; the reader is in on the joke. Never humiliate, call anyone dumb,
dishonest or unpleasant, turn a complaint into a trait, keep targeting the same person, hint at a gambling problem,
mention payments or money circumstances, quote family, work or personal details, or repeat a dispute. Peyton is the
safe recurring target; everyone else should mostly look clever, lucky, sharp or fun. Before featuring someone, check
the last issues (feed/issues `chat_included`) and `squares-chat/used/`: rotate people, don't repeat a joke, and use an
old quote only when today's result gives it a real payoff (and it verifies as a callback).

### The cast (squares-chat/cast.md, private)
The chat file only covers the last 36 hours, so The Last Digit keeps a running memory in the private repo: who the
regulars are and how they talk, the running bits (with start dates), and The Last Digit's own place in the chat.
Read it every morning before the story hunt. Use it for voice (write to this room), for spotting a payoff to a
running bit, and for rotating who gets featured. It never promotes a weaker story, never gives talkers more airtime
in the squares stories, and never changes the rule above: outside FROM THE CHAT, no quoting, paraphrasing or
attributing chat.

When: read it in step 3, right after chat_candidates.json (if ../squares-chat/cast.md is missing, carry on without
it). Update it in step 9, just before the private chat archive commit, on every run that read the chat, sent or
held: edit lines in place, add a bit only when it's clearly running, retire stale ones, follow the rules at the top
of the file. Commit it with the archive: `git -C ../squares-chat add used cast.md` instead of `add used`. Same
kindness rules; nothing from it goes to the public repo, and chat_notes.md may mention what changed in it.

The section renders after THE RACE and before STORYLINES, with "Not in the chat yet? Join the group on GroupMe"
under it. Tests: `python3 tests/test-chat.py --feed feed` (synthetic chat only).

## copy.json

```json
{
 "subject": "Balin was 36 seconds from $19",
 "preheader": "Plus: Kevin and the catch nobody saw coming.",
 "headline": "Keith and Shannon Each Sweep a Bowl",
 "dek": "One or two sentences under the headline.",
 "tiles": [["8","GAMES"],["+72","SHANNON'S DAY"],["12","SLUSH CUP"]],
 "intro": "Good morning. Eight games yesterday, from 11 a.m. until well after midnight. The short version:",
 "bullets": ["three, each one specific fact with a name in it", "...", "..."],
 "lead": {"slot": "B06", "title": "Pinstripe and Gator", "paragraphs": ["..."],
          "chart": {"people": ["Keith","Peyton","Casey"], "caption": "..."}, "board": true},
 "games": {"B07": "one or two sentences for each other game"},
 "heartbreak": {"label": "Balin, 36 seconds away", "text": "the day's best near-miss, 2-4 sentences"},
 "heartbreak": {"label": "...", "text": "...", "chart": true, "slot": "B01", "moment": "FINAL", "person": "Balin", "style": "line|area|gold"},
 "play": {"slot": "B01", "moment": "FINAL", "swing": 1, "person": "Shannon", "card_text": "D. Williams II finds O. Singleton for a 31-yard touchdown with 14 seconds left.",
          "style": "team|navy|cream", "placement": "lead|section", "label": "PLAY OF THE DAY", "text": "optional caption under the card"},
 "race_note": "what the race table means today",
 "storylines": [{"label": "Bryce, still waiting", "text": "..."}],
 "next_up": ["**Monday, 2 p.m., ESPN:** ..."],
 "everyone_note": "optional: one line above EVERYONE'S SHOT (default explains the columns)",
 "signoff": "That's it for today. Reply with complaints; they go straight to Peyton."
}
```
In any text: `{7-3}` is a square chip, `{7-3!}` an orange (winning) chip, `**bold**`. `tiles` is optional (default:
games, the day's top gain, points left). `banner` (optional) puts a strip above the header, e.g. for a correction.

**Notices:** `announcements.json` holds one-off notices Peyton approved, by game day. `render.py` prints the day's notice under the
opening section by itself. Don't repeat it in copy.json, edit it, or hold an issue over it. If the plain-text body is written by hand,
include it there too.

## Day types

- **Several games:** everything above. THE LEAD is the best one or two games (most money moved, a sweep, a late
  swing, a hot-potato payout); every other game gets a line in THE OTHER N.
- **One game:** the lead is the game (card, chart, board); skip `games`. Shorter race note.
- **No games yesterday:** no issue. Long gaps get a "state of the race" issue the morning before the
  semifinals and before the title game.

## Writing

- Open like a person: "Good morning. Two games last night, and the second one took until 12:40."
- Headlines name people and say what happened ("Keith and Shannon Each Sweep a Bowl"). No tidy triplets.
- Each game note says one specific thing: the play that moved the money, with the clock and the score; who was
  favored and lost it (`peaks_FINAL`); a sweep; a drought ended (`last_paid_before`).
  Pregame odds are NOT a story: every square starts the night near 1% for a final, so "only 0.4% before kickoff" just
  means slightly below average. The drama is how chances moved during the game; `pregame_p` is a footnote at most.
- Recap the football too, briefly: the play, the player (`espn.leaders`, scoring play text), the score. People didn't watch.
- One thing per paragraph, told once. Vary sentence length. Fragments are fine. No em dashes, no "not X but Y",
  no colon-heavy sentences, no paragraph that ends on a zinger every time. About two jokes per issue; never mean.
- Odds talk: say "was 44% to win the final with five minutes left", not decimals. Late-quarter odds without play-by-play
  (manual feed) are rough; don't quote them.
- HEARTBREAK OF THE DAY (`heartbreak`): pick from `heartbreaks[]` (each: who, how likely they were, the clock and score,
  who it went to, the winning square, the points). Tell it as a tiny story: where they stood, the play that took it away
  (find it in `moment_swings` / the scoring plays), who got it. Rotate people; don't pick the same person two days running
  unless it's truly the story. Skip the section (leave `heartbreak` out) when nobody topped about 30%.
- VISUALS change day to day. The menu: the lead chart (`lead.chart`), the lead game's board (`lead.board`, default on),
  the heartbreak chart (`heartbreak.chart`: that person's chance through the payout window, peak marked, the winner
  faint), and the play card (`play`: one scoring play from `moment_swings[moment][swing]`, the score after it, your own
  one-line `card_text` describing it, and the person it moved, from `moved`). Use 2 or 3, picked for the day's story,
  and never the same set two days running (lint checks). Vary the styles too: play card `team` (scoring team's color;
  falls back to navy if the color is too light), `navy` or `cream`; heartbreak chart `line`, `area` or `gold`; put the
  play card in the lead (`placement: "lead"`) when it IS the lead story, otherwise as its own section. A one-game day
  might be lead chart + play card in the lead; a busy day lead chart + heartbreak chart; a dull day board + play card.
  `card_text` is written like a sports desk caption (who, what, how far, when), never ESPN's raw play text.
- EVERYONE'S SHOT is automatic (from `next.everyone`): every player, alphabetical, best single square for a final on the
  next game day, its pregame chance, and expected points across the day. No copy needed; `everyone_note` can add a line
  ("Keith has the best number in the pool tonight"). Set `"everyone": false` only on the last issue.
- NEXT UP rotates its angle: the betting-line score and whose square it lands on; who has the most riding on the day
  (`next.expected_points`, but write it in dollars); the game that moves the race most; who's due.
- Money: dollars only, never points (Dec 19; STYLE.md). Each payout has `dollars`; `standings[].dollars` and
  `day_dollars` are what each person has won in total and on the day; `dollars_left` is what's still in play;
  `next.sweating[].expected_dollars` and `next.everyone[].expected_dollars` are expectations. All are points × pot ÷
  3,140 (exact, since every square has an owner). Write them as whole dollars ("Shannon's final was worth $19"); a title-game final is about
  $143. Lint warns on "N points" in the copy.
- Scores and squares read like ESPN: away team first, home team second. Every `score` and `square` in facts.json is
  already away-home (`away_team`, `home_team`; `next.games[].away/home`). Write "Kennesaw State 23, Tulsa 29" and
  a {3-9} chip in that order (winner-first is fine in a plain sentence like "Tulsa won 29-23").
- Never repeat yesterday's storylines word for word. Read the last two issues first (feed `issues/`; fallback Gmail
  `"THE LAST DIGIT" in:sent newer_than:5d`).
- **Claims are checked** (lint.py, Release 2): a sentence saying a person won/took a checkpoint ("Bryce took the San
  Juan Bowl final on {7-8!} for 24 points and $19", "the half went to Jessica") must match that payout's owner, and any
  winning chip, points or dollars in the claim must match too. The game is the one the sentence names, else the
  section's slot, else any of the day's games. Hypotheticals ("was 91% to win the third quarter") aren't claims, and
  sentences about another day (a weekday name, "last week") are skipped. A mismatch is an ERROR.

## Testing without real games

`test/fake_feed.py` dresses last season's real games (labdata branch, `espn.json.gz`) up as this year's slots:
`python3 tools/last-digit/test/fake_feed.py --espn espn.json.gz --out /tmp/feed --map B01=401778303 B02=401778311`

Release 2 checks: `python3 tests/test-lastdigit.py [--feed ../feed]` (claim lint on the archived Dec 15/16 issues and
swapped-winner fixtures, a lock SKIP from a mismatched play-by-play, every FINAL peak on the lead chart).

Season archive (Release 5.5): `python3 tools/archive_season.py --feed ../feed [--beacon beacon.json]` writes
`archive/2026-27/` (standings, ledger in points and dollars, results with peaks, draw proof, every issue). Run it after the
title game; it's repeatable and read-only. Save https://api.drand.sh/public/6731396 to a file and pass it as --beacon to
archive the signed beacon (the script checks sha256(signature) against pool.json's randomness).
