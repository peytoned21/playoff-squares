#!/usr/bin/env node
// The Last Digit bot: posts each locked payout to the pool's GroupMe as it happens, using the site's own
// src/core.js (same parsing, PAT wait and payout rules as the site and the email). Runs in GitHub Actions
// (.github/workflows/bot.yml); the bot id comes from a repo secret and is never printed.
//
//   node tools/bot/live.js --date 2026-12-18 --state botstate/2026-12-18.json [--once] [--dry] [--catchup] [--minutes 330]
//
// --once      one pass and exit (default: keep polling until the day's games are final or --minutes runs out)
// --dry       print messages instead of posting
// --sb FILE   read a saved ESPN scoreboard instead of fetching (tests)
// --practice  print instead of posting, but save state (target: practice in bot.yml)
// --catchup   on a first run for the date, also post payouts that were already locked (default: mark them seen quietly,
//             so a late start never floods the chat with old news)
// Exit code 0. Writes `continue=true` to $GITHUB_OUTPUT when time ran out with games still going (the workflow re-dispatches).
// Posts dollars won, never points (Dec 19, Peyton: one currency everywhere). Paying up still isn't the chat's business.
const fs = require('fs'), path = require('path'), https = require('https'), { execSync } = require('child_process');
const ROOT = path.join(__dirname, '..', '..');
const C = require(path.join(ROOT, 'src/core.js'));
const J = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (d !== undefined) return d; throw e; } };
const argv = process.argv.slice(2), arg = (k, d) => { const i = argv.indexOf('--' + k); return i < 0 ? d : argv[i + 1]; }, flag = k => argv.includes('--' + k);
const DATE = arg('date'), STATE = arg('state', `botstate/${DATE}.json`), ONCE = flag('once'), DRY = flag('dry'), CATCHUP = flag('catchup');
const MINUTES = Number(arg('minutes', 330));
const MAX_NAP = 5 * 60e3;  // never go longer than this without asking ESPN, whatever the schedule says (Dec 22)
const PRACTICE = flag('practice');  // print instead of posting, but save state like a real run (watchdog drills)
const pool = J(path.join(ROOT, 'pool.json')), bracket = J(path.join(ROOT, 'bracket.json'));
const results = J(path.join(ROOT, 'results.json'), {}), overrides = J(path.join(ROOT, 'overrides.json'), []);
const NOTES = J(path.join(ROOT, 'tools/bot/notes.json'), {});
const NAME = Object.fromEntries(pool.players.map(p => [p.id, p.name]));
const MLAB = { Q1: 'Q1', HALF: 'Halftime', Q3: 'Q3', FINAL: 'Final' };
const ROUND = { 1: 'CFP first round', 2: 'CFP quarterfinal', 3: 'CFP semifinal', 4: 'National Championship' };
const end = t => /[.!?]$/.test(t) ? t : t + '.';
const teamName = s => String(s || '').replace(/^\d+\s+/, '');
const team = n => (bracket.teams || {})[n] || {};
const seedOf = n => team(n).seed == null ? '' : team(n).seed;
const kick = s => Date.parse(`${s.date}T${s.kickoff_et}:00-05:00`);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

async function get(url, tries = 5) {  // ESPN sometimes answers 403/5xx for a moment; the feed job retries too
  for (let i = 0; ; i++) {
    try { return await get1(url); }
    catch (e) { if (i >= tries - 1) throw e; await sleep(3000 * (i + 1)); }
  }
}
function get1(url) {  // through Python's urllib, like fetch_feed.py: ESPN's CDN answers Node's own client with 403
  return new Promise((res, rej) => {
    const py = "import json,sys,urllib.request\nr=urllib.request.Request(sys.argv[1],headers={'User-Agent':'playoff-squares-feed/1.0','Cache-Control':'no-cache'})\nsys.stdout.write(urllib.request.urlopen(r,timeout=30).read().decode())";
    require('child_process').execFile('python3', ['-c', py, url], { maxBuffer: 64 << 20, timeout: 60e3 }, (err, out, errOut) => {
      if (err) return rej(new Error((String(errOut || '').trim().split('\n').pop() || err.message).slice(0, 160)));
      try { res(JSON.parse(out)); } catch (e) { rej(e); }
    });
  });
}
function post(text) {
  if (DRY || PRACTICE) { console.log('--- would post ---\n' + text); return Promise.resolve(); }
  const bot = (process.env.GROUPME_BOT_ID || '').trim();
  if (!bot) throw new Error('GROUPME_BOT_ID is not set');
  const body = JSON.stringify({ bot_id: bot, text });
  return new Promise((res, rej) => {
    const q = https.request('https://api.groupme.com/v3/bots/post', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } },
      r => { r.resume(); r.on('end', () => (r.statusCode >= 200 && r.statusCode < 300) ? res() : rej(new Error(`GroupMe HTTP ${r.statusCode}`))); });
    q.setTimeout(30e3, () => q.destroy(new Error('GroupMe timeout after 30 s')));  // never hang on a dropped connection
    q.on('error', rej); q.end(body);
  });
}
let stateOk = true;  // did the last state push reach the bot branch? (audit #4: a lost push used to pass silently)
function saveState(st) {
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  fs.writeFileSync(STATE, JSON.stringify(st, null, 1) + '\n');
  const dir = path.dirname(STATE);
  if (!DRY && fs.existsSync(path.join(dir, '.git'))) {  // commit right away so a restart never posts twice
    try { stateOk = true; execSync(`git -C ${dir} add -A && (git -C ${dir} diff --cached --quiet || git -C ${dir} commit -qm "bot ${DATE}") && (git -C ${dir} push -q origin HEAD:bot || (git -C ${dir} pull -q --rebase origin bot && git -C ${dir} push -q origin HEAD:bot))`, { stdio: 'inherit', shell: '/bin/bash', timeout: 90e3 }); }
    catch (e) { stateOk = false; log('state push failed (will retry next post):', e.message); }
  }
}

(async () => {
  if (PRACTICE && process.env.FREEZE === 'crash') throw new Error('practice: crashing on purpose');
  if (PRACTICE && process.env.FREEZE === 'true') { log('practice: freezing on purpose'); await new Promise(() => setInterval(() => {}, 1e6)); }
  const daySlots = bracket.slots.filter(s => s.date === DATE).sort((a, b) => kick(a) - kick(b));
  if (!daySlots.length) { log(`no games on ${DATE}`); return; }
  const ids = pool.players.map(p => p.id);
  const owners = (await C.assignSquares(pool.draw.randomness, ids)).owners;
  const digits = {}; for (const s of bracket.slots) digits[s.id] = await C.drawDigits(pool.draw.randomness, s.id);
  const st = J(STATE, null) || { date: DATE, posted: {}, started: new Date().toISOString() };
  const firstRun = !Object.keys(st.posted).length && !st.primed;
  const t0 = Date.now(), stopAt = Date.parse(`${DATE}T06:00:00-05:00`) + 864e5;  // 6 a.m. the next morning at the latest
  const dateKey = DATE.replace(/-/g, '');

  // Earlier games today's matchups depend on ("winner R1-G3"), when results.json hasn't locked them yet (audit #12): their
  // ESPN scoreboards are fetched once and used only to work out who advanced. Locked results and overrides still win.
  const bySlot = Object.fromEntries(bracket.slots.map(s => [s.id, s])), needDates = new Set();
  const walk = s => { for (const f of s.from || []) if (f.startsWith('winner ')) { const p = bySlot[f.slice(7)]; if (!p) continue; const lk = results[p.id] && results[p.id].moments && results[p.id].moments.FINAL; if (!lk && p.date !== DATE) needDates.add(p.date); walk(p); } };
  bracket.slots.filter(s => s.date === DATE).forEach(walk);
  const prior = {};
  for (const d of needDates) {
    try { prior[d] = arg('sb') ? [] : (await get(`https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?groups=80&limit=300&dates=${d.replace(/-/g, '')}`)).events || []; log(`earlier results fetched for ${d} (not locked yet)`); }
    catch (e) { prior[d] = []; log(`::warning::could not fetch ${d} to resolve today's matchups: ${e.message}`); }
  }
  let warnedUnresolved = false;

  async function pass() {
    const events = (arg('sb') ? J(arg('sb')) : await get(`https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?groups=80&limit=300&dates=${dateKey}`)).events || [];
    // Every slot in bracket order, like facts.js, so playoff matchups resolve from earlier winners.
    const G = {}, allPay = [];
    for (const s of bracket.slots) {
      const g = { slot: s, pts: pool.points[s.round] };
      let names = s.rows ? [teamName(s.rows), teamName(s.cols)] : s.from.map(f => f.startsWith('winner ') ? (G[f.slice(7)] || {}).winner || null : teamName(f));
      if (names[0] && names[1] && seedOf(names[0]) !== '' && seedOf(names[1]) !== '' && seedOf(names[1]) < seedOf(names[0])) names.reverse();
      g.names = names; g.ready = !!(names[0] && names[1]);
      if (g.ready && (s.date === DATE || prior[s.date])) {
        const m = C.matchEvent(s.date === DATE ? events : prior[s.date], s.espn_event_id, names.map(n => ({ name: n, abbr: team(n).abbr, espn_id: team(n).espn_id })), `${s.date}T12:00:00-05:00`);
        if (m) { g.ev = m.ev; g.rowsId = m.rowsId; try { g.parsed = C.parseEvent(m.ev, m.rowsId); } catch (e) { g.err = e.message; } }
      }
      g.moments = C.resolveMoments(s.id, { results, overrides, parsed: g.parsed });
      const f = g.moments.FINAL && g.moments.FINAL.score;
      g.winner = f ? (f[0] > f[1] ? names[0] : names[1]) : null;
      g.payouts = g.ready ? C.payoutsForGame({ slotId: s.id, round: s.round, digits: digits[s.id], owners, moments: g.moments, points: g.pts }) : [];
      allPay.push(...g.payouts.map(p => Object.assign({ slot: s.id }, p))); G[s.id] = g;
    }
    // Dollars as on the site: pot ÷ every point still payable (cancelled checkpoints dropped).
    const SET = C.settlePoints(bracket.slots, pool.points, Object.fromEntries(Object.entries(G).map(([k, g]) => [k, g.moments])), overrides);
    const usd = pts => pool.pot && SET.total ? '$' + Math.round(pts * pool.pot / SET.total) : `${pts} points`;
    const unresolved = bracket.slots.filter(s => s.date === DATE && !G[s.id].ready).map(s => s.id);
    if (unresolved.length && !warnedUnresolved) { warnedUnresolved = true; log(`::error::can't work out today's matchup for ${unresolved.join(', ')}: an earlier game isn't locked or final. Lock it (results.json) or add an override.`); process.exitCode = 1; }
    const out = [];
    let live = false, open = false, due = false;
    for (const s of daySlots) {
      const g = G[s.id];
      if (g.parsed && g.parsed.state === 'in') live = true;
      if (!g.moments.FINAL && !C.isCancelled(s.id, overrides)) open = true;  // never wait on a cancelled game (audit #11)
      if (!g.moments.FINAL && !C.isCancelled(s.id, overrides) && kick(s) <= Date.now()) due = true;
      if (!g.parsed) continue;
      const rh = C.rowsIsHome(s, g.ev, g.rowsId);
      const tm = [g.parsed.rows.name, g.parsed.cols.name];
      for (const p of g.payouts) {
        const key = `${s.id}|${p.moment}`, sc = g.moments[p.moment].score, owner = NAME[p.owner] || 'Nobody';
        const [a, h] = rh ? [1, 0] : [0, 1];  // away index, home index in [rows, cols]
        const line1 = `${s.bowl || ROUND[s.round] || 'Bowl'} · ${MLAB[p.moment]} · ${tm[a]} ${sc[a]}, ${tm[h]} ${sc[h]}`;
        const sq = `${sc[a] % 10}-${sc[h] % 10}`;
        const prev = st.posted[key];
        if (prev && prev.owner === owner && prev.square === sq) continue;
        let text;
        if (prev) {
          text = `Correction · ${line1}\n${owner} (${sq}) takes ${usd(p.points)}, not ${end(prev.owner)} ESPN updated the score.`;
        } else {
          const extras = [];
          const mine = g.payouts.filter(x => x.owner === p.owner);
          if (p.moment === 'FINAL' && mine.length === 4) extras.push('A clean sweep: all four payouts.');
          else if (p.moment === 'FINAL' && mine.length > 1) extras.push(`${owner}'s game: ${usd(mine.reduce((t, x) => t + x.points, 0))}.`);
          const before = allPay.filter(x => x.owner === p.owner && (kick(G[x.slot].slot) < kick(s) || (x.slot === s.id && C.MOMENTS.indexOf(x.moment) < C.MOMENTS.indexOf(p.moment))));
          // Only when every earlier game is known: yesterday's games aren't locked yet when a lock was held.
          const allKnown = bracket.slots.every(x => x.date >= DATE || G[x.id].moments.FINAL || C.isCancelled(x.id, overrides));
          if (p.owner && allKnown && !before.length) extras.push(end(`First money of the season for ${owner}`));
          const note = NOTES[key];  // one-off closing line Peyton asked for (tools/bot/notes.json)
          if (note && g.winner) extras.push(g.winner === note.team ? note.win : note.loss);
          text = `${line1}\n${owner} (${sq}) takes ${usd(p.points)}.${extras.length ? ' ' + extras.join(' ') : ''}`;
        }
        out.push({ key, owner, square: sq, text });
      }
    }
    return { out, live, open, due, events };
  }

  if (firstRun && !CATCHUP) {  // quietly mark anything already locked, so a late start doesn't post old news
    let r0 = null;
    for (let i = 0; i < 10 && !r0; i++) { try { r0 = await pass(); } catch (e) { log('ESPN fetch failed:', e.message); await sleep(60e3); } }
    if (!r0) { log('ESPN unreachable; giving up for now'); if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'continue=true\n'); return; }
    const { out } = r0;
    for (const m of out) st.posted[m.key] = { owner: m.owner, square: m.square, quiet: true };
    st.primed = true; saveState(st);
    if (out.length) log(`primed quietly with ${out.length} payout(s) already locked`);
  }
  let passes = 0, finalTries = 0;
  const failed = new Set();  // payouts GroupMe refused; re-collected by the next pass because they aren't in st.posted
  // Leaving: a run never ends green with a payout unposted or the state unsaved (audit #4, e.g. the title-game final).
  const finish = msg => {
    if (!stateOk && !DRY) saveState(st);
    if (failed.size || (!stateOk && !DRY)) { log(`${msg}, BUT ${failed.size ? `not posted: ${[...failed].join(', ')}` : 'state not saved'}`); process.exitCode = 1; }
    else log(msg);
  };
  while (true) {
    let r;
    if (!stateOk && !DRY) saveState(st);  // the watchdog reads this file: an unsaved post would look like a missed one
    try { r = await pass(); } catch (e) { log('ESPN fetch failed:', e.message); await sleep(60e3); if (Date.now() - t0 > MINUTES * 60e3) break; continue; }
    if (!(++passes % 15) || r.out.length) log(`pass ${passes}: ${r.live ? 'live' : 'waiting'}, ${r.out.length} to post`);  // heartbeat so a frozen run shows in the log
    for (const m of r.out) {
      try { await post(m.text); log('posted', m.key, m.owner); failed.delete(m.key); st.posted[m.key] = { owner: m.owner, square: m.square, at: new Date().toISOString() }; saveState(st); }
      catch (e) { failed.add(m.key); log('post failed:', m.key, e.message); }
      await sleep(1500);
    }
    if (!ONCE && !r.open && failed.size && ++finalTries <= 5) { log(`all games final, ${failed.size} post(s) failed; retrying in 60 s (${finalTries}/5)`); await sleep(60e3); continue; }
    if (ONCE || !r.open) { finish(r.open ? 'one pass done' : `all ${daySlots.length} games final; done`); return; }
    if (Date.now() > stopAt) { finish('past 6 a.m.; stopping'); return; }
    if (Date.now() - t0 > MINUTES * 60e3) {
      if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'continue=true\n');
      log('time limit: handing off to a fresh run'); return;
    }
    const next = daySlots.map(kick).filter(k => k > Date.now()).sort()[0];
    const soon = next && next - Date.now() < 15 * 60e3;
    // A game past its kickoff and not final counts as live even while ESPN still says "scheduled" (kickoffs run a few minutes
    // late). Without this the bot slept until the day's next game and missed the one starting (Dec 19 and Dec 22).
    const wait = r.live || r.due || soon ? 40e3 : Math.min(MAX_NAP, Math.max(60e3, (next ? next - 10 * 60e3 : Date.now() + 5 * 60e3) - Date.now()), t0 + MINUTES * 60e3 - Date.now() + 1000);
    await sleep(Math.max(20e3, wait));
  }
})().catch(e => { console.error('bot error:', e.message); process.exitCode = 1; });
