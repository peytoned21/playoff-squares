# Phone alerts

Opt-in notifications from the squares site. Three kinds, at most two per person per payout:
- **Close call**: first time someone reaches 25% at the next payout. Chance, prize, channel, score, what to root for.
- **You won** (everyone signed up), and **Didn't hit this time** (only if they got that payout's close call).

How it fits together:
- Site (`src/app.js` "Phone alerts", `sw.js`): the card on Me. iPhone needs the Home Screen app. The phone's push address is
  encrypted to our key and left in a small Google Apps Script mailbox (pool.json `alerts_box`; script in private squares-chat `alerts/mailbox.gs`), which
  holds it 7 days; opening the site re-sends it every 6 hours. (ntfy.sh was tried first and refuses us: HTTP 403 "blocked".)
- `send.js` (`.github/workflows/alerts.yml`): empties the mailbox, watches the day's games, sends. Same odds steps as the site's
  `gameOdds()`. Separate from the GroupMe bot; bot.yml only starts it, in its own job.
- State and sign-ups: branch `alerts`, one encrypted file. Everything here is public, logs included: log counts, never names.
- Secret `ALERTS_KEY` (Actions secrets): base64 of {vapid, box}. Copy kept in private squares-chat. Losing it means everyone signs up again.

Who gets them: `pool.json` `"alerts"`: `"open"` = everyone, `"off"` = nobody, missing = `TESTERS` (in both app.js and send.js).
Test: `ALERTS_KEY=... node tools/alerts/send.js --dry --date D --replay DIR` (sb-*.json passes + sum.json).
