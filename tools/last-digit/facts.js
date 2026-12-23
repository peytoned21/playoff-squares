#!/usr/bin/env node
// The Last Digit, step 1: everything true about one game day, computed the same way the site computes it.
//   node tools/last-digit/facts.js --day 2026-12-15 --feed feed --out out/2026-12-15
// --day is the ET date the games kicked off (the email goes out the next morning).
// Reads pool.json, bracket.json, results.json, overrides.json from the repo, and the feed folder
// (scoreboard/*.json, raw/<event>.json.gz) that tools/last-digit/fetch_feed.py writes.
// Writes <out>/facts.json. Names, never player ids. Squares are "rows-cols" digits, rows team first.
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const ROOT = path.resolve(__dirname, '../..');
const C = require(path.join(ROOT, 'src/core.js'));
const O = require(path.join(ROOT, 'src/odds.js'));

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const DAY = arg('day'), FEED = path.resolve(arg('feed', path.join(ROOT, 'feed'))), OUT = path.resolve(arg('out', path.join(ROOT, 'out', DAY || 'x')));
const N_LIVE = +arg('n', 1200), N_RACE = +arg('race', 6000);
const PEAK_CHART = 0.10; // FINAL peaks at or above this get their exact play on the lead chart (final_chart)
if (!DAY) { console.error('usage: facts.js --day YYYY-MM-DD [--feed dir] [--out dir]'); process.exit(2); }
const J = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { if (d !== undefined) return d; throw e; } };
const pool = J(arg('pool', path.join(ROOT, 'pool.json'))), bracket = J(arg('bracket', path.join(ROOT, 'bracket.json')));
const results = J(path.join(ROOT, 'results.json'), {}), overrides = J(path.join(ROOT, 'overrides.json'), []);
const TABLES = J(path.join(ROOT, 'data/odds-tables.json'));
const MOM = C.MOMENTS, PER = { Q1: 900, HALF: 1800, Q3: 2700, FINAL: 3600 };
const NAME = Object.fromEntries(pool.players.map(p => [p.id, p.name]));
const who = id => id ? NAME[id] : 'Slush Cup';
const IDOF = Object.fromEntries(pool.players.map(p => [p.name, p.id]));
const teamName = s => String(s || '').replace(/^\d+\s+/, '');
const team = n => (bracket.teams || {})[n] || {};
const seedOf = n => team(n).seed == null ? '' : team(n).seed;
const kick = s => Date.parse(`${s.date}T${s.kickoff_et}:00-05:00`);
const r4 = x => Math.round(x * 1e4) / 1e4;

// ---------- feed ----------
const events = [];
for (const f of fs.existsSync(path.join(FEED, 'scoreboard')) ? fs.readdirSync(path.join(FEED, 'scoreboard')).sort() : [])
  for (const e of J(path.join(FEED, 'scoreboard', f)).events || []) { const i = events.findIndex(x => x.id === e.id); if (i >= 0) events[i] = e; else events.push(e); }
const raw = id => { const f = path.join(FEED, 'raw', `${id}.json.gz`); return fs.existsSync(f) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(f))) : null; };
const readable = id => J(path.join(FEED, 'games', `${id}.json`), null);

(async () => {
  const rnd = pool.draw.randomness;
  if (!rnd) throw new Error('pool.json has no draw.randomness yet');
  const ids = pool.players.map(p => p.id);
  const sq = await C.assignSquares(rnd, ids), owners = sq.owners;
  const digits = {}; for (const s of bracket.slots) digits[s.id] = await C.drawDigits(rnd, s.id);
  const sqName = (slot, cell) => `${digits[slot].rows[Math.floor(cell / 10)]}-${digits[slot].cols[cell % 10]}`;
  // Probability by owner, from a digit-pair distribution (index rowsDigit*10+colsDigit).
  const byOwner = (slot, pair) => { const o = {}; for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) { const id = owners[C.cellFor(digits[slot], r, c)]; const k = who(id); o[k] = (o[k] || 0) + pair[r * 10 + c]; } return o; };
  const ownerOfScore = (slot, r, c) => who(owners[C.cellFor(digits[slot], r, c)]);

  // ---------- every game, exactly like the site (src/app.js compute) ----------
  const G = {}, allPay = [];
  // Settlement rule (Release 3.4): pot / (points awarded + points still open), cancelled checkpoints dropped; same as the site.
  const SETTLE = () => C.settlePoints(bracket.slots, pool.points, Object.fromEntries(Object.entries(G).map(([k, g]) => [k, g.moments])), overrides);
  for (const s of bracket.slots) {
    const g = { slot: s, pts: pool.points[s.round] };
    let names;
    if (s.rows) names = [teamName(s.rows), teamName(s.cols)];
    else names = s.from.map(f => f.startsWith('winner ') ? (G[f.slice(7)] || {}).winner || null : teamName(f));
    if (names[0] && names[1] && seedOf(names[0]) !== '' && seedOf(names[1]) !== '' && seedOf(names[1]) < seedOf(names[0])) names.reverse();
    g.names = names; g.ready = !!(names[0] && names[1]);
    if (g.ready) {
      const tm = names.map(n => ({ name: n, abbr: team(n).abbr, espn_id: team(n).espn_id }));
      const m = C.matchEvent(events, s.espn_event_id, tm, `${s.date}T12:00:00-05:00`);
      if (m) { g.ev = m.ev; g.rowsId = m.rowsId; try { g.parsed = C.parseEvent(m.ev, m.rowsId); } catch (e) { g.parseError = e.message; } }
    }
    g.moments = C.resolveMoments(s.id, { results, overrides, parsed: g.parsed });
    g.final = g.moments.FINAL ? g.moments.FINAL.score : null;
    g.winner = g.final ? (g.final[0] > g.final[1] ? names[0] : names[1]) : null;
    g.payouts = g.ready ? C.payoutsForGame({ slotId: s.id, round: s.round, digits: digits[s.id], owners, moments: g.moments, points: g.pts }) : [];
    allPay.push(...g.payouts); G[s.id] = g;
  }
  const dayStart = Date.parse(`${DAY}T00:00:00-05:00`), dayEnd = dayStart + 864e5;
  const daySlots = bracket.slots.filter(s => kick(s) >= dayStart && kick(s) < dayEnd).sort((a, b) => kick(a) - kick(b));
  const before = allPay.filter(p => kick(G[p.slot].slot) < dayStart), through = allPay.filter(p => kick(G[p.slot].slot) < dayEnd);
  const stand = list => C.standings(ids, list);
  const sB = stand(before), sA = stand(through);

  // ---------- pregame distributions (for longshots and the race) ----------
  // Team strength and pregame odds: the site's shared functions (SquaresOdds.pregameSb / .pregame, Release 3.1), so every
  // pregame number here matches the game page, Me and the outlook. pickcenter (from the game summary) is the last fallback,
  // for finished games whose scoreboard no longer has the line.
  const sbFor = g => {
    if (!g.ev) return null;
    const sum = raw(g.ev.id), pc = sum && (sum.pickcenter || []).find(x => x && x.details);
    const s = g.slot || {};
    return O.pregameSb(g.ev, g.rowsId, s.line ? { line: s.line, ou: s.ou } : null, pc || null);
  };
  const pregame = sb => Object.fromEntries(MOM.map(m => [m, O.pregame(TABLES, sb || null, m)]));

  // ---------- the day's games in detail ----------
  const lastPaid = {}; // name -> kickoff ms of their last payout before this day
  for (const p of before) { const k = G[p.slot].slot.date, n = who(p.owner); if (!lastPaid[n] || k > lastPaid[n]) lastPaid[n] = k; }
  const games = [];
  for (const s of daySlots) {
    const g = G[s.id], out = { slot: s.id, round: s.round, bowl: s.bowl || null, bowl_full: s.bowl_full || s.bowl || null, venue: s.venue || null,
      kickoff_et: s.kickoff_et, tv: s.tv, rows: g.names[0], cols: g.names[1], points: g.pts };
    if (!g.parsed) { out.status = 'no data'; out.cancelled = C.isCancelled(s.id, overrides); games.push(out); continue; }
    const P = g.parsed, rd = readable(g.ev.id);
    out.status = P.detail; out.final = g.final; out.completed = P.completed; out.cancelled = C.isCancelled(s.id, overrides);
    out.event_id = P.eventId; out.espn_moments = P.moments; out.moments = Object.fromEntries(MOM.map(m => [m, g.moments[m] ? { score: g.moments[m].score, source: g.moments[m].source } : null]));
    out.rows_team = { name: P.rows.name, abbr: P.rows.abbr, color: P.rows.color, periods: P.rows.periods, score: P.rows.score };
    out.cols_team = { name: P.cols.name, abbr: P.cols.abbr, color: P.cols.color, periods: P.cols.periods, score: P.cols.score };
    out.rows_is_home = P.rows.homeAway === 'home';
    // Every score and square below is written away-home, like ESPN (and the site). Board images keep rows/cols.
    const AH = (rv, cv) => out.rows_is_home ? [cv, rv] : [rv, cv];
    out.away_team = out.rows_is_home ? out.cols_team : out.rows_team; out.home_team = out.rows_is_home ? out.rows_team : out.cols_team;
    const L = sbFor(g); out.line = L ? { details: L.line, ou: L.ou, implied_rows_cols: L.imp.map(x => Math.round(x * 10) / 10) } : null;
    const pre = pregame(L && L.sb);
    out.pregame_top = Object.fromEntries(MOM.map(m => [m, pre[m].map((v, i) => [i, v]).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([i, v]) => ({ square: AH(Math.floor(i / 10), i % 10).join('-'), owner: ownerOfScore(s.id, Math.floor(i / 10), i % 10), p: r4(v) }))]));
    out.pregame_by_owner = Object.fromEntries(MOM.map(m => [m, Object.entries(byOwner(s.id, pre[m])).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, r4(v)])]));
    out.payouts = g.payouts.map(p => ({ moment: p.moment, score: AH(p.rows, p.cols), square: AH(p.rowDigit, p.colDigit).join('-'), board_square: `${p.rowDigit}-${p.colDigit}`, owner: who(p.owner), points: p.points, dollars: pool.pot ? Math.round(p.points * pool.pot / SETTLE().total * 100) / 100 : null,
      pregame_p: r4(pre[p.moment][p.rowDigit * 10 + p.colDigit]), source: p.source,
      last_paid_before: p.owner ? (lastPaid[who(p.owner)] || 'never') : null }));
    const own = {}; for (const p of out.payouts) own[p.owner] = (own[p.owner] || 0) + p.points;
    out.points_by_owner = own;
    out.sweep = out.payouts.length === 4 && new Set(out.payouts.map(p => p.owner)).size === 1 ? out.payouts[0].owner : null;

    // Odds through the game, from the play-by-play (the same model and code as the site's Odds view).
    const sum = raw(g.ev.id);
    if (sum) {
      const tl = O.timelineFromSummary(sum, out.rows_is_home);
      out.moment_swings = {}; out.moment_chart = {}; let peakPlays = [];
      // Someone at 99.5%+ who then lost the payout is a clock glitch in ESPN's play-by-play (B08 Q3: a 6-yard TD run stamped
      // 0:00 made the play before it look like the last one), not a real chance. Those odds never reach the email or
      // results.json: the person's best real moment is used instead. Payouts don't depend on any of this.
      const falseSure = (bo, winner) => !!winner && Object.entries(bo).some(([k, v]) => k !== winner && v >= 0.995);
      const dropped = [];
      for (const m of MOM) {
        const pts = O.windowPoints(tl, m, P.completed); if (!pts.length) continue;
        const rowsOut = []; let prevHold = null; const swings = []; const peak = {}; let prevBo = null;
        const wonBy = (out.payouts.find(p => p.moment === m) || {}).owner;
        for (const pt of pts) {
          const pr = pt.done ? (() => { const a = new Array(100).fill(0); a[(pt.st.hs % 10) * 10 + pt.st.as % 10] = 1; return a; })() : O.predict(TABLES, pt.st, m, N_LIVE);
          const bo = byOwner(s.id, pr), hold = ownerOfScore(s.id, pt.st.hs, pt.st.as);
          if (!pt.done && falseSure(bo, wonBy)) { dropped.push({ moment: m, q: pt.play && pt.play.per, clock: pt.play && pt.play.clock }); if (!(pt.play && pt.play.score)) continue; }
          else if (!pt.done) for (const [k, v] of Object.entries(bo)) if (!peak[k] || v > peak[k].p) peak[k] = { p: r4(v), clock: pt.play && pt.play.clock, q: pt.play && pt.play.per, score: AH(pt.st.hs, pt.st.as), _play: pt.play && pt.play.st === pt.st ? pt.play : null };
          rowsOut.push([pt.T, Object.fromEntries(Object.entries(bo).filter(([, v]) => v >= 0.005).map(([k, v]) => [k, r4(v)]))]);
          if (pt.play && pt.play.score) swings.push({ q: pt.play.per, clock: pt.play.clock, side: pt.play.score.side, pts: pt.play.score.pts, score: AH(pt.st.hs, pt.st.as),
            text: pt.play.text.slice(0, 200), square_now: AH(pt.st.hs % 10, pt.st.as % 10).join('-'), from: prevHold, to: hold, fav_after: Object.entries(bo).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => [k, r4(v)]),
            T: pt.T, // the people this play moved most for this payout: [name, chance before, chance after]
            moved: prevBo ? [...new Set([...Object.keys(bo), ...Object.keys(prevBo)])].map(k => [k, r4(prevBo[k] || 0), r4(bo[k] || 0)]).sort((a, b) => Math.abs(b[2] - b[1]) - Math.abs(a[2] - a[1])).slice(0, 3) : [] });
          // Any play (scoring or not: a red-zone pick, a missed field goal, a fourth-down stop) that moved someone's chance
          // at this payout by 15+ points goes in big_plays, with ESPN's play text.
          if (prevBo && pt.play && !pt.done && !falseSure(bo, wonBy)) {
            const mv = [...new Set([...Object.keys(bo), ...Object.keys(prevBo)])].map(k => [k, r4(prevBo[k] || 0), r4(bo[k] || 0)]).sort((a, b) => Math.abs(b[2] - b[1]) - Math.abs(a[2] - a[1]));
            if (mv.length && Math.abs(mv[0][2] - mv[0][1]) >= 0.15) (out.big_plays = out.big_plays || []).push({ moment: m, q: pt.play.per, clock: pt.play.clock, score: AH(pt.st.hs, pt.st.as),
              scoring: !!pt.play.score, text: String(pt.play.text || '').slice(0, 220), moved: mv.slice(0, 3), swing: r4(Math.abs(mv[0][2] - mv[0][1])) });
          }
          prevHold = hold; if (pt.done || !falseSure(bo, wonBy)) prevBo = bo;
        }
        out.moment_chart[m] = rowsOut;
        out.moment_swings[m] = swings;
        const winner = wonBy;
        // The plays where people peaked at the final, so the lead chart can show those exact moments (2.6, Dec 17 audit).
        if (m === 'FINAL') peakPlays = Object.entries(peak).filter(([, v]) => v.p >= PEAK_CHART && v._play).map(([k, v]) => [k, v._play]);

        for (const v of Object.values(peak)) delete v._play;
        out[`peaks_${m}`] = Object.entries(peak).filter(([k, v]) => v.p >= 0.15).sort((a, b) => b[1].p - a[1].p).map(([k, v]) => ({ owner: k, ...v, won: k === winner }));
        // Everyone's best moment for this payout (by player id), for the site's "closest calls"; lock_results.py stores it in results.json.
        (out.peak_by_id = out.peak_by_id || {})[m] = Object.entries(peak).filter(([k, v]) => v.p >= 0.03 && IDOF[k]).sort((a, b) => b[1].p - a[1].p).map(([k, v]) => [IDOF[k], v.p, v.q || null, v.clock || null, v.score]);
      }
      // Whole-game chance at the FINAL, by owner, for the lead chart: every scoring play plus every 2 game minutes, plus
      // each FINAL peak of PEAK_CHART or more (peaks_FINAL) with the play before and after it. Peak plays use the same
      // n as the peaks (N_LIVE, deterministic seed), so the chart shows exactly the percentage the copy quotes.
      const full = []; let last = -1e9;
      const peakAt = new Map(), near = new Set();
      for (const [k, pl] of peakPlays) { const i = tl.plays.indexOf(pl); if (i < 0) continue; (peakAt.get(pl) || peakAt.set(pl, []).get(pl)).push(k); for (const j of [i - 1, i, i + 1]) if (tl.plays[j]) near.add(tl.plays[j]); }
      for (const p of tl.plays) {
        if (p.per > 4 && O.otAhead(p.st)) continue; // overtime with a lead isn't modeled (would read 100%); the final point comes below. (p.per check: a regulation play whose after-state clock reads 0:00 is not OT.)
        const forced = near.has(p);
        if (!(forced || p.score || p.T - last >= 120)) continue; last = p.T;
        const pr = O.predict(TABLES, p.st, 'FINAL', forced ? N_LIVE : 800);
        if (P.completed && g.final && falseSure(byOwner(s.id, pr), ownerOfScore(s.id, g.final[0], g.final[1]))) continue;
        const pt = { T: p.T, q: p.per, clock: p.clock, score: AH(p.st.hs, p.st.as), scoring: !!p.score, holds: ownerOfScore(s.id, p.st.hs, p.st.as), text: p.score ? p.text.slice(0, 160) : undefined, by: Object.fromEntries(Object.entries(byOwner(s.id, pr)).filter(([, v]) => v >= 0.01).map(([k, v]) => [k, r4(v)])) };
        if (peakAt.has(p)) pt.peak = peakAt.get(p);
        full.push(pt);
      }
      if (P.completed && g.final) full.push({ T: 3600, q: 4, clock: 'Final', score: AH(g.final[0], g.final[1]), scoring: false, by: { [ownerOfScore(s.id, g.final[0], g.final[1])]: 1 } });
      out.final_chart = full;
      if (dropped.length) out.odds_glitches = dropped;
      out.model_mismatch = tl.mismatch;
      // Two ESPN sources must agree before a game locks (audit Dec 19, #1): the scoreboard scores that decide payouts
      // against the game summary's own quarter scores, and the summary must say final too. Locked or overridden
      // moments are left alone. lock_results.py skips (and the morning run holds) on any entry here.
      const sm = [], idx = { Q1: 0, HALF: 1, Q3: 2 };
      for (const m of MOM) {
        const mm = g.moments[m]; if (!mm || mm.source !== 'espn') continue;
        const i = m === 'FINAL' ? Math.max(tl.ls.rows.length, tl.ls.cols.length) - 1 : idx[m], r = tl.ls.rows[i], c = tl.ls.cols[i];
        if (r == null || c == null || r !== mm.score[0] || c !== mm.score[1]) sm.push(`${m}: scoreboard ${mm.score.join('-')}, summary ${r == null ? '?' : r}-${c == null ? '?' : c} (rows-cols)`);
      }
      if (P.completed && !tl.final) sm.push('scoreboard says final, summary does not');
      out.source_mismatch = sm;
    } else out.no_pbp = true;
    if (rd) out.espn = { scoring: rd.scoring, leaders: rd.leaders, stats: rd.stats, venue: rd.venue, city: rd.city, attendance: rd.attendance,
      weather: rd.weather, records: { [rd.home.abbr]: rd.home.record, [rd.away.abbr]: rd.away.record }, ranks: { [rd.home.abbr]: rd.home.rank, [rd.away.abbr]: rd.away.rank },
      drives: rd.drives, espn_headline: rd.espn_headline, recap: rd.recap || null };
    games.push(out);
  }

  // ---------- standings ----------
  const rankB = Object.fromEntries(sB.rows.map(r => [r.id, r.rank]));
  const dayPts = {}; for (const p of through.filter(p => kick(G[p.slot].slot) >= dayStart)) { const n = who(p.owner); dayPts[n] = (dayPts[n] || 0) + p.points; }
  const standings = sA.rows.map(r => ({ rank: r.rank, name: NAME[r.id], points: r.points, dollars: pool.pot ? Math.round(r.points * pool.pot / SETTLE().total * 100) / 100 : null, wins: r.wins, final_wins: r.finalWins,
    prev_rank: rankB[r.id], day_points: dayPts[NAME[r.id]] || 0, day_dollars: pool.pot ? Math.round((dayPts[NAME[r.id]] || 0) * pool.pot / SETTLE().total * 100) / 100 : null,
    last_paid: through.filter(p => p.owner === r.id).map(p => G[p.slot].slot.date).sort().pop() || null }));
  const totalPts = SETTLE().total;
  const paidPts = through.reduce((a, p) => a + p.points, 0);

  // ---------- the race: Monte Carlo over every payout not yet decided ----------
  function race(paid, seed) {
    let st = seed >>> 0; const rand = () => { st = (st + 0x6D2B79F5) >>> 0; let t = st; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const idx = Object.fromEntries(ids.map((id, i) => [id, i])), base = new Float64Array(ids.length), baseK = new Float64Array(ids.length);
    const done = new Set(paid.map(p => p.slot + '|' + p.moment));
    for (const p of paid) if (p.owner) { base[idx[p.owner]] += p.points; baseK[idx[p.owner]] += C.rankWeight(p.points, p.round, p.moment); }
    const open = [];
    for (const s of bracket.slots) MOM.forEach((m, mi) => {
      if (done.has(s.id + '|' + m)) return;
      if (C.isCancelled(s.id, overrides)) return;  // never paid, so never simulated (audit #11)
      const g = G[s.id], L = g.ready ? sbFor(g) : null, pr = pregame(L && L.sb)[m];
      const cdf = []; let a = 0; for (let i = 0; i < 100; i++) { a += pr[i]; cdf.push(a); }
      const lut = []; for (let i = 0; i < 100; i++) { const o = owners[C.cellFor(digits[s.id], Math.floor(i / 10), i % 10)]; lut.push(o ? idx[o] : -1); }
      open.push({ cdf, tot: a, lut, pts: pool.points[s.round][mi], kw: C.rankWeight(pool.points[s.round][mi], s.round, m) });
    });
    // First place by the real standings order (audit #17); share stays on total points.
    const first = new Float64Array(ids.length), share = new Float64Array(ids.length), tot = new Float64Array(ids.length), key = new Float64Array(ids.length);
    for (let it = 0; it < N_RACE; it++) {
      tot.set(base); key.set(baseK);
      for (const o of open) { const u = rand() * o.tot; let lo = 0, hi = 99; while (lo < hi) { const md = (lo + hi) >> 1; if (o.cdf[md] < u) lo = md + 1; else hi = md; } const w = o.lut[lo]; if (w >= 0) { tot[w] += o.pts; key[w] += o.kw; } }
      let mx = -1, nmx = 0, sum = 0; for (let i = 0; i < tot.length; i++) { sum += tot[i]; if (key[i] > mx) { mx = key[i]; nmx = 1; } else if (key[i] === mx) nmx++; }
      for (let i = 0; i < tot.length; i++) { if (key[i] === mx) first[i] += 1 / nmx; share[i] += sum ? tot[i] / sum : 0; }
    }
    return Object.fromEntries(ids.map((id, i) => [NAME[id], { win: r4(first[i] / N_RACE), share: r4(share[i] / N_RACE) }]));
  }
  const raceB = race(before, 7), raceA = race(through, 7);
  for (const r of standings) { r.win_before = raceB[r.name].win; r.win = raceA[r.name].win; r.expected_share = raceA[r.name].share; }

  // ---------- next game day ----------
  const later = bracket.slots.filter(s => kick(s) >= dayEnd).sort((a, b) => kick(a) - kick(b));
  let next = null;
  if (later.length) {
    const nd = later[0].date, ns = later.filter(s => s.date === nd);
    const exp = {};
    next = { date: nd, games: ns.map(s => {
      const g = G[s.id], L = g.ready ? sbFor(g) : null, pre = pregame(L && L.sb);
      const o = { slot: s.id, round: s.round, bowl: s.bowl || null, kickoff_et: s.kickoff_et, tv: s.tv, rows: g.names[0], cols: g.names[1], points: pool.points[s.round],
        line: L ? { details: L.line, ou: L.ou, implied_rows_cols: L.imp.map(x => Math.round(x * 10) / 10) } : null };
      const rh = C.rowsIsHome(s, g.ev, g.rowsId), AH = (rv, cv) => rh ? [cv, rv] : [rv, cv];
      o.away = rh ? g.names[1] : g.names[0]; o.home = rh ? g.names[0] : g.names[1];
      if (L) { const [r, c] = L.imp.map(Math.round); o.projected = { score: AH(r, c), square: AH(r % 10, c % 10).join('-'), owner: ownerOfScore(s.id, r, c) }; }
      o.final_favorites = Object.entries(byOwner(s.id, pre.FINAL)).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k, v]) => [k, r4(v)]);
      MOM.forEach((m, mi) => { for (const [k, v] of Object.entries(byOwner(s.id, pre[m]))) exp[k] = (exp[k] || 0) + v * pool.points[s.round][mi]; });
      return o; }) };
    next.expected_points = Object.entries(exp).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, Math.round(v * 10) / 10]);
    // "Everyone's shot today": each person's single best square for a final on the next game day (pregame odds with the
    // line), and their expected points for the day. Alphabetical so people can find themselves.
    const best = {};
    for (const s of ns) {
      const g = G[s.id]; if (!g.ready) continue;
      const L = sbFor(g), pre = pregame(L && L.sb).FINAL, rh = C.rowsIsHome(s, g.ev, g.rowsId), AH = (rv, cv) => rh ? [cv, rv] : [rv, cv];
      const ab = i => { const n = g.names[i]; const c = g.ev && g.ev.competitions[0].competitors.find(x => String(x.team.id) === (i === 0 ? String(g.rowsId) : String(x.team.id)) && (i === 0 || String(x.team.id) !== String(g.rowsId))); return (c && c.team.abbreviation) || (team(n).abbr) || n; };
      const label = AH(ab(0), ab(1)).join('-');
      for (let i = 0; i < 100; i++) { const r = Math.floor(i / 10), c = i % 10, n = ownerOfScore(s.id, r, c); if (n === 'Slush Cup') continue;
        if (!best[n] || pre[i] > best[n].p_final) best[n] = { game: label, slot: s.id, square: AH(r, c).join('-'), p_final: r4(pre[i]), points: pool.points[s.round][3] }; }
    }
    // "Sweating tonight": who has the most riding on the next game day (expected points and dollars across every payout)
    const rate = pool.pot ? pool.pot / SETTLE().total : null;
    next.sweating = Object.entries(exp).filter(([k]) => k !== 'Slush Cup').sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => ({ name: k, expected_points: Math.round(v * 10) / 10, expected_dollars: rate ? Math.round(v * rate * 100) / 100 : null, best: best[k] || null }));
    next.everyone = ids.map(id => NAME[id]).sort((a, b) => a.localeCompare(b)).map(n => ({ name: n, ...(best[n] || {}), expected_points: Math.round((exp[n] || 0) * 10) / 10, expected_dollars: rate ? Math.round((exp[n] || 0) * rate * 100) / 100 : null }));
    next.game_days_after = [...new Set(later.map(s => s.date))].slice(0, 6);
  }

  // ---------- squares each person owns (rows digit-cols digit differ per game, so just the count) ----------
  // The day's near-misses: someone was well placed for a payout and didn't get it (biggest first). For HEARTBREAK OF THE DAY.
  const heartbreaks = [];
  for (const g of games) for (const m of MOM) for (const pk of (g[`peaks_${m}`] || [])) if (!pk.won && pk.p >= 0.25 && pk.owner !== 'Slush Cup') {
    const pay = (g.payouts || []).find(p => p.moment === m);
    heartbreaks.push({ slot: g.slot, bowl: g.bowl, game: g.away_team && g.home_team ? `${g.away_team.abbr}-${g.home_team.abbr}` : g.slot, moment: m, owner: pk.owner, p: pk.p, q: pk.q, clock: pk.clock, score: pk.score, went_to: pay ? pay.owner : null, square_won: pay ? pay.square : null, points: pay ? pay.points : null });
  }
  heartbreaks.sort((a, b) => b.p * (b.points || 1) - a.p * (a.points || 1));
  for (const g of games) if (g.big_plays) g.big_plays.sort((a, b) => b.swing - a.swing).splice(8);

  // Story seeds: every candidate story from the day, scored roughly by money and surprise, for the writer to rank.
  // Not a script: the writer reads all of them (and the plays) before choosing the lead.
  const seeds = []; const add = (kind, w, o) => seeds.push({ ...o, kind, weight: Math.round(w * 10) / 10 }); // weight, not score: many seeds carry a game score
  const usd = pts => pool.pot ? Math.round(pts * pool.pot / totalPts) : null;
  const dayWins = {};
  for (const g of games) {
    const label = g.away_team && g.home_team ? `${g.away_team.abbr}-${g.home_team.abbr}` : g.slot;
    for (const p of g.payouts || []) {
      (dayWins[p.owner] = dayWins[p.owner] || []).push({ game: label, moment: p.moment, points: p.points });
      // Pregame odds are low for every square (about 1% for a final), so a low one is only a footnote: kept as a
      // small-score seed when a square was among the least likely on the whole board (under a third of average), never a lead.
      if (p.pregame_p != null && p.pregame_p < 0.0033) add('rare_square', 2, { game: label, moment: p.moment, owner: p.owner, square: p.square, pregame_p: p.pregame_p, note: 'footnote only: every square starts near 1%' });
      if (p.last_paid_before === 'never' && p.owner !== 'Slush Cup' && before.length) add('first_win', p.points * 1.5, { game: label, moment: p.moment, owner: p.owner, points: p.points, dollars: usd(p.points) });
      const sq = p.square.split('-'); if (sq[0] === sq[1]) add('doubles', p.points * 0.4, { game: label, moment: p.moment, owner: p.owner, square: p.square });
    }
    if (g.sweep) add('sweep', 60, { game: label, owner: g.sweep, points: (g.payouts || []).reduce((a, p) => a + p.points, 0) });
    for (const m of MOM) {
      const sws = (g.moment_swings || {})[m] || [], pay = (g.payouts || []).find(p => p.moment === m); if (!pay) continue;
      const last = sws[sws.length - 1];
      if (last && last.from && last.to && last.from !== last.to && last.T != null && (PER[m] - last.T) <= 120)
        add('late_decider', pay.points * 1.2, { game: label, moment: m, clock: last.clock, q: last.q, from: last.from, to: last.to, points: pay.points, dollars: usd(pay.points), text: last.text.slice(0, 140) });
      const changes = sws.filter(x => x.from && x.to && x.from !== x.to).length;
      if (changes >= 4) add('hot_potato', pay.points * 0.6 + changes, { game: label, moment: m, lead_changes: changes, winner: pay.owner });
    }
    for (const b of g.big_plays || []) if (!b.scoring) add('non_scoring_swing', b.swing * 40, { game: label, moment: b.moment, q: b.q, clock: b.clock, score: b.score, moved: b.moved, text: b.text.slice(0, 160) });
  }
  for (const h of heartbreaks) add('heartbreak', h.p * (h.points || 4) * 1.4, h);
  for (const [o, ws] of Object.entries(dayWins)) if (ws.length >= 2 && o !== 'Slush Cup') add('big_day', ws.reduce((a, w) => a + w.points, 0) * 0.8, { owner: o, wins: ws });
  for (const r of standings) {
    if (r.prev_rank && r.rank && r.prev_rank - r.rank >= 5) add('climber', (r.prev_rank - r.rank) * 3, { owner: r.name, from_rank: r.prev_rank, to_rank: r.rank, day_points: r.day_points });
    if (r.win != null && r.win_before != null && r.win - r.win_before >= 0.03) add('odds_jump', (r.win - r.win_before) * 300, { owner: r.name, win_before: r.win_before, win: r.win });
  }
  seeds.sort((a, b) => b.weight - a.weight);

  // ---------- season: record book, hot and cold board, streaks and droughts ----------
  // Everything through this day. new_today marks a record set on this day (only then is it news).
  const doneSlots = bracket.slots.filter(sl => kick(sl) < dayEnd && G[sl.id].payouts.length).sort((a, b) => kick(a) - kick(b));
  const isToday = sl => kick(sl) >= dayStart;
  const labelOf = sl => { const g = G[sl.id], rh = g.ev ? C.rowsIsHome(sl, g.ev, g.rowsId) : true, ab = i => { const n = g.names[i]; const c = g.ev && g.ev.competitions[0].competitors.find(x => (String(x.team.id) === String(g.rowsId)) === (i === 0)); return (c && c.team.abbreviation) || team(n).abbr || n; }; return (rh ? [ab(1), ab(0)] : [ab(0), ab(1)]).join('-'); };
  const ahOf = (sl, r, c) => { const g = G[sl.id]; const rh = g.ev ? C.rowsIsHome(sl, g.ev, g.rowsId) : true; return rh ? [c, r] : [r, c]; };
  const recs = {};
  const better = (key, val, o, cmp = (a, b) => a > b) => { const cur = recs[key]; if (!cur || cmp(val, cur.value)) recs[key] = { value: val, ...o }; else if (val === cur.value && !cur.tied) cur.tied = true; };
  // per payout: biggest single payout; per game day per person: best day; per payout from play-by-play: latest decider, most hands
  const perDay = {};
  for (const sl of doneSlots) {
    const g = G[sl.id], lab = labelOf(sl);
    for (const p of g.payouts) {
      if (!p.owner) continue;
      const k = sl.date + '|' + p.owner; perDay[k] = (perDay[k] || 0) + p.points;
      better('biggest_payout', p.points, { owner: who(p.owner), game: lab, moment: p.moment, date: sl.date, new_today: isToday(sl) });
    }
    if (g.payouts.length === 4 && g.payouts.every(p => p.owner && p.owner === g.payouts[0].owner)) better('sweeps', 1, { owner: who(g.payouts[0].owner), game: lab, date: sl.date, new_today: isToday(sl) }, () => false);
    const sum = g.ev ? raw(g.ev.id) : null;
    if (sum && g.parsed && g.parsed.completed) {
      const tl = O.timelineFromSummary(sum, g.parsed.rows.homeAway === 'home');
      for (const m of MOM) {
        const pts = O.windowPoints(tl, m, true); if (!pts.length) continue;
        let prev = null, changes = 0, lastT = null, lastClock = null, lastQ = null;
        for (const pt of pts) { if (pt.done) continue; const h = ownerOfScore(sl.id, pt.st.hs, pt.st.as); if (prev !== null && h !== prev) { changes++; lastT = pt.T; lastClock = pt.play && pt.play.clock; lastQ = pt.play && pt.play.per; } prev = h; }
        const pay = g.payouts.find(p => p.moment === m); if (!pay) continue;
        better('most_hands', changes, { game: lab, moment: m, winner: who(pay.owner), date: sl.date, new_today: isToday(sl) });
        if (lastT != null) { const left = PER[m] - lastT; better('latest_decider', left, { game: lab, moment: m, clock: lastClock, q: lastQ, winner: who(pay.owner), date: sl.date, new_today: isToday(sl) }, (a, b) => a < b); }
      }
    }
  }
  for (const [k, v] of Object.entries(perDay)) { const [date, id] = k.split('|'); better('best_day', v, { owner: who(id), date, new_today: date === DAY }); }
  if (recs.latest_decider) recs.latest_decider.seconds_left = recs.latest_decider.value;
  if (recs.sweeps) recs.sweeps.note = 'value is just a flag: the first sweep of the season';
  // hot and cold board: score digits (away and home) and pairs that paid; the fixed board squares that keep winning
  const digitHits = Array(10).fill(0), pairHits = {}, cellWins = {};
  for (const sl of doneSlots) for (const p of G[sl.id].payouts) {
    const [a, h] = ahOf(sl, p.rowDigit, p.colDigit); digitHits[a]++; digitHits[h]++;
    const pk = `${a}-${h}`; pairHits[pk] = (pairHits[pk] || 0) + 1;
    if (p.owner) cellWins[p.cell] = { owner: who(p.owner), wins: ((cellWins[p.cell] || {}).wins || 0) + 1, board: `row ${Math.floor(p.cell / 10) + 1}, column ${p.cell % 10 + 1}` };
  }
  const payCount = doneSlots.reduce((a, sl) => a + G[sl.id].payouts.length, 0);
  const board = { payouts: payCount, digit_hits: digitHits, never_hit: digitHits.map((n, i) => n ? null : i).filter(x => x !== null),
    hottest_digit: digitHits.indexOf(Math.max(...digitHits)), pairs: Object.entries(pairHits).sort((a, b) => b[1] - a[1]).slice(0, 6),
    hottest_squares: Object.values(cellWins).filter(c => c.wins >= 2).sort((a, b) => b.wins - a.wins).slice(0, 5),
    note: 'digits = last digit of a score (away and home both counted); squares = a person\'s fixed spot on the board, which gets new digits every game' };
  // streaks and droughts, in game days
  const gameDays = [...new Set(doneSlots.map(sl => sl.date))];
  const paidDays = {}; for (const sl of doneSlots) for (const p of G[sl.id].payouts) if (p.owner) (paidDays[p.owner] = paidDays[p.owner] || new Set()).add(sl.date);
  const streaks = ids.map(id => {
    const set = paidDays[id] || new Set(); let streak = 0; for (let i = gameDays.length - 1; i >= 0 && set.has(gameDays[i]); i--) streak++;
    let since = 0; for (let i = gameDays.length - 1; i >= 0 && !set.has(gameDays[i]); i--) since++;
    return { name: NAME[id], paid_days: set.size, current_streak: streak, game_days_since_paid: set.size ? since : null, never_paid: !set.size };
  });
  const season = {
    game_days: gameDays.length, records: recs, board,
    hot: streaks.filter(x => x.current_streak >= 2).sort((a, b) => b.current_streak - a.current_streak),
    droughts: streaks.filter(x => !x.never_paid && x.game_days_since_paid >= 3).sort((a, b) => b.game_days_since_paid - a.game_days_since_paid),
    never_paid: streaks.filter(x => x.never_paid).map(x => x.name),
    drought_ended_today: (through.filter(p => G[p.slot].slot.date === DAY && p.owner).map(p => p.owner).filter((o, i, a) => a.indexOf(o) === i))
      .map(o => ({ name: NAME[o], game_days_without: (() => { const set = paidDays[o] || new Set(); let n = 0; for (let i = gameDays.length - 2; i >= 0 && !set.has(gameDays[i]); i--) n++; return n; })() }))
      .filter(x => x.game_days_without >= 3),
  };
  for (const [k, r] of Object.entries(recs)) if (r.new_today && gameDays.length > 1) add('record', 22, { record: k, ...r });
  for (const x of season.drought_ended_today) add('drought_ended', 12 + x.game_days_without, x);
  seeds.sort((a, b) => b.weight - a.weight);
  const facts = {
    day: DAY, generated: new Date().toISOString(), pool: { players: ids.length, squares_each: sq.perPlayer, slush_squares: sq.blanks, pot: ids.length * 100 },
    points_total: totalPts, points_paid: paidPts, points_left: totalPts - paidPts, dollars_left: pool.pot ? Math.round((totalPts - paidPts) * pool.pot / SETTLE().total) : null, points_cancelled: SETTLE().dropped, slush_points: sA.slush, slush_points_day: sA.slush - sB.slush,
    games, standings, next, heartbreaks: heartbreaks.slice(0, 5), story_seeds: seeds.slice(0, 25), book: season,
    next_date_sent: new Date(dayEnd + 6 * 3600e3).toISOString().slice(0, 10),
    grids: Object.fromEntries(daySlots.map(s => [s.id, { rows: digits[s.id].rows, cols: digits[s.id].cols, owners: owners.map(o => o ? NAME[o] : null) }])),
    season: { games_played: bracket.slots.filter(s => G[s.id].final).length, games_total: bracket.slots.length },
  };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'facts.json'), JSON.stringify(facts, null, 1));
  console.log(`facts: ${games.length} games on ${DAY}, ${games.filter(g => g.payouts && g.payouts.length).length} with payouts -> ${path.join(OUT, 'facts.json')}`);
})().catch(e => { console.error(e.stack || e); process.exit(1); });
