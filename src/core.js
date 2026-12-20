// ==CORE==
// Pure squares logic: draw, ESPN parsing, payouts, standings. No DOM, no network.
// Runs in the browser and in Node 18+ (uses globalThis.crypto.subtle).
const SquaresCore = (() => {
  const MOMENTS = ['Q1', 'HALF', 'Q3', 'FINAL'];
  const MOMENT_LABEL = { Q1: 'End of Q1', HALF: 'Halftime', Q3: 'End of Q3', FINAL: 'Final' };
  const MOMENT_PERIOD = { Q1: 1, HALF: 2, Q3: 3 };

  // ---------- Randomness (verifiable) ----------
  // Stream of 32-bit integers: SHA-256 of the ASCII text "<randomness>:<label>:<counter>",
  // counter = 0, 1, 2 ..., each hash read as eight big-endian unsigned 32-bit integers.
  async function sha256Bytes(text) {
    const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return new Uint8Array(buf);
  }
  async function sha256Hex(text) {
    return [...(await sha256Bytes(text))].map(b => b.toString(16).padStart(2, '0')).join('');
  }
  function makeStream(randomness, label) {
    let counter = 0, words = [];
    return async function next() {
      if (!words.length) {
        const b = await sha256Bytes(`${randomness}:${label}:${counter++}`);
        for (let i = 0; i < 32; i += 4) words.push(((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]);
      }
      return words.shift();
    };
  }
  // Unbiased integer in [0, bound) by rejection sampling.
  async function randInt(next, bound) {
    const limit = Math.floor(0x100000000 / bound) * bound;
    for (;;) { const x = await next(); if (x < limit) return x % bound; }
  }
  // Fisher-Yates from the end: for i = n-1 down to 1, swap a[i] with a[randInt(i+1)].
  async function shuffle(arr, randomness, label) {
    const a = arr.slice(), next = makeStream(randomness, label);
    for (let i = a.length - 1; i > 0; i--) {
      const j = await randInt(next, i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // drand mainnet (League of Entropy "default" chain): 30-second rounds.
  const DRAND = { genesis: 1595431050, period: 30, url: 'https://api.drand.sh/public/' };
  function drandRoundAt(unixSeconds) { return Math.floor((unixSeconds - DRAND.genesis) / DRAND.period) + 1; }
  function drandTimeOf(round) { return DRAND.genesis + (round - 1) * DRAND.period; }

  // Players sorted by id (canonical order, published before the lock).
  // Shuffle cells 0..99 with label "squares"; first k cells go to player 1, next k to player 2, ...
  // k = floor(100 / players); leftover cells are blank (null). Cell index = row*10 + col.
  async function assignSquares(randomness, playerIds) {
    const ids = [...new Set(playerIds)].sort();
    if (!ids.length) throw new Error('no players');
    const k = Math.floor(100 / ids.length);
    const order = await shuffle([...Array(100).keys()], randomness, 'squares');
    const owners = Array(100).fill(null);
    ids.forEach((id, p) => { for (let s = 0; s < k; s++) owners[order[p * k + s]] = id; });
    return { owners, perPlayer: k, blanks: 100 - k * ids.length, order: ids };
  }
  // Row digits (higher seed) and column digits (lower seed) for one bracket slot.
  async function drawDigits(randomness, slotId) {
    const d = [...Array(10).keys()];
    return { rows: await shuffle(d, randomness, `${slotId}:rows`), cols: await shuffle(d, randomness, `${slotId}:cols`) };
  }

  // ---------- Grid ----------
  function cellFor(digits, rowsScore, colsScore) {
    const r = digits.rows.indexOf(((rowsScore % 10) + 10) % 10), c = digits.cols.indexOf(((colsScore % 10) + 10) % 10);
    return r * 10 + c;
  }
  function cellName(cell) { return 'ABCDEFGHIJ'[Math.floor(cell / 10)] + (cell % 10 + 1); }

  // ---------- ESPN parsing ----------
  const norm = s => String(s || '').toLowerCase().replace(/&/g, 'and').replace(/\bst\b\.?/g, 'state').replace(/[^a-z0-9]/g, '');

  // Decide whether the payout moment is over, from status only (never the clock).
  // A touchdown whose try (kick or two-point) has not happened yet. ESPN posts the TD at +6 and only later adds
  // "kick attempt good" (or the two-point result) to the same play's text and the score.
  const patPending = lp => { if (!lp) return false; const tx = String(lp.text || ''); if (!/TOUCHDOWN/i.test(tx) || /nullified|no play|reversed/i.test(tx)) return false;
    const after = tx.split(/TOUCHDOWN/i).pop(); return !/kick attempt|extra point|\bPAT\b|two[- ]point|2[- ]?pt|conversion|kick\)|kick is|kick (good|failed|blocked|no good)/i.test(after) && !(lp.scoreValue >= 7); };
  // The team that scored that touchdown: the play's team, or the other one on a return or turnover TD.
  const patScorer = lp => { const id = lp && lp.team && lp.team.id != null ? String(lp.team.id) : null; if (!id) return null; return { id, flip: /intercept|fumble|recover|return/i.test(String(lp.text || '').split(/TOUCHDOWN/i)[0].slice(-160)) }; };
  function momentDone(status, moment) {
    const t = status.type || {};
    const final = t.name === 'STATUS_FINAL' && t.completed === true;
    if (moment === 'FINAL') return final;
    if (final) return true;
    // ESPN says final but hasn't marked it completed yet: regulation is over, so Q1/Half/Q3 are done; the final waits.
    if (t.name === 'STATUS_FINAL') return true;
    if (t.state !== 'in') return false;                 // pre-game, postponed, canceled, suspended-as-post
    const p = MOMENT_PERIOD[moment];
    // Halftime ends the first half and nothing later, whatever period ESPN shows. Seen live Dec 19 (R1-G3, ~9:41 PM):
    // coming out of halftime ESPN briefly had the period at 3 while the status still said halftime, and the bot posted
    // the Q3 payout at the halftime score.
    if (t.name === 'STATUS_HALFTIME') return p <= 2;
    if (status.period > p) return true;
    // End of a period: the clock has run out. A fresh 15:00 clock in that period means it has just started.
    const fresh = /^15:00$/.test(String(status.displayClock || '')) || status.clock === 900;
    return status.period === p && t.name === 'STATUS_END_PERIOD' && !fresh;
  }

  // Is the rows team ESPN's home team? Scores and squares are written away-first, like ESPN. From the ESPN event when
  // there is one; otherwise from the slot (espn_home: "cols" where ESPN lists the cols team at home; default rows).
  function rowsIsHome(slot, ev, rowsId) {
    const cs = ev && ev.competitions && ev.competitions[0] && ev.competitions[0].competitors;
    if (cs && rowsId != null) { const r = cs.find(c => String(c.team.id) === String(rowsId)); if (r) return r.homeAway === 'home'; }
    return !(slot && slot.espn_home === 'cols');
  }

  // A score field from ESPN: a whole number of points >= 0, as a number or a numeric string ("0" counts). Anything
  // else (null, "", undefined, "-", negative, NaN) is missing, never zero: a missing value must hold a payout, not pay
  // the 0 square.
  const scoreVal = v => {
    if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? v : NaN;
    if (typeof v === 'string' && /^\s*\d+(\.0+)?\s*$/.test(v)) return Number(v);
    return NaN;
  };

  // Parse one ESPN scoreboard event. rowsTeamId = ESPN team id of the row (higher-seed) team.
  function parseEvent(ev, rowsTeamId) {
    const comp = ev.competitions[0], status = ev.status || comp.status;
    const teams = comp.competitors.map(c => {
      const periods = [];
      (c.linescores || []).forEach((l, i) => { periods[(l.period || i + 1) - 1] = scoreVal(l.value); });
      const sv = scoreVal(c.score);
      // `score` stays a number for display (0 while unknown); `scoreOk` says whether ESPN actually sent one.
      return { id: String(c.team.id), name: c.team.location || c.team.shortDisplayName, abbr: c.team.abbreviation, color: c.team.color, score: Number.isFinite(sv) ? sv : 0, scoreOk: Number.isFinite(sv), periods, homeAway: c.homeAway };
    });
    let rows = teams.find(t => t.id === String(rowsTeamId));
    if (!rows) throw new Error(`event ${ev.id}: rows team ${rowsTeamId} not found`);
    const cols = teams.find(t => t !== rows);
    const t = status.type;
    const out = {
      eventId: String(ev.id), state: t.state, statusName: t.name, completed: !!t.completed,
      period: status.period, clock: status.displayClock, detail: t.shortDetail || t.detail,
      rows, cols, live: [rows.score, cols.score], moments: {}, warnings: [],
    };
    for (const m of MOMENTS) {
      if (!momentDone(status, m)) { out.moments[m] = null; continue; }
      if (m === 'FINAL') {
        // A final needs both team scores. Never read a missing score as 0 (that would pay the 0 square).
        if (!rows.scoreOk || !cols.scoreOk) { out.moments.FINAL = null; out.conflict = true; out.warnings.push('Final on hold: ESPN is missing a team score. It pays once ESPN fills it in or Peyton confirms it.'); continue; }
        // Line scores that are complete (every period, at least four) and add up to something else: hold it for a
        // person to check rather than guess which ESPN field is right. Partial line scores: trust the score, as before.
        const complete = k => k.periods.length >= 4 && Array.from(k.periods, v => Number.isFinite(v)).every(Boolean);
        const sr = rows.periods.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0), sc = cols.periods.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0);
        if (complete(rows) && complete(cols) && (sr !== rows.score || sc !== cols.score)) { out.moments.FINAL = null; out.conflict = true; out.warnings.push("Final on hold: ESPN's quarter-by-quarter scores don't add up to its final score yet. It pays once they agree or Peyton confirms it."); continue; }
        // College football can't end tied; a tied "final" is ESPN mid-update. Hold it, or it would pay the final and send
        // the wrong team on in the bracket (audit Dec 19, #7).
        if (rows.score === cols.score) { out.moments.FINAL = null; out.conflict = true; out.warnings.push('Final on hold: ESPN shows a tied final score. It pays once ESPN updates or Peyton confirms it.'); continue; }
        if (rows.periods.length && (sr !== rows.score || sc !== cols.score)) out.warnings.push(`FINAL: linescores incomplete (${sr}-${sc}); using score ${rows.score}-${cols.score}`);
        out.moments.FINAL = [rows.score, cols.score];
        continue;
      }
      const p = MOMENT_PERIOD[m];
      // A quarter that ended on a touchdown: the try still counts toward that quarter, so wait for it.
      // Only the period that has just ended can be waiting: the status says end of period/halftime, or ESPN has already
      // moved to the next period but its clock hasn't started. A touchdown later in the next quarter must not reopen
      // a locked quarter (seen live Dec 15: a UNT TD at 0:05 of Q2 briefly unlocked the Q1 payout).
      const atEnd = status.type.name === 'STATUS_END_PERIOD' || status.type.name === 'STATUS_HALFTIME';
      const freshPeriod = /^15:00$/.test(String(status.displayClock || '')) || status.clock === 900;
      // Halftime always means the second quarter just ended, whatever period ESPN shows (audit Dec 19, #6: halftime with
      // the period already at 3 and a 15:00 clock skipped the PAT wait and paid the half before the kick).
      const lastEnded = status.type.name === 'STATUS_HALFTIME' ? 2 : atEnd ? status.period : freshPeriod ? status.period - 1 : null;
      if (p === lastEnded && patPending((comp.situation || {}).lastPlay)) { out.moments[m] = null; out.pat = true; out.warnings.push(`${m}: waiting for the extra point`); continue; }
      const have = k => k.periods.slice(0, p).filter(v => Number.isFinite(v)).length === p;
      if (!have(rows) || !have(cols)) { out.moments[m] = null; out.warnings.push(`${m}: status says over but linescores incomplete; waiting`); continue; }
      const sum = k => k.periods.slice(0, p).reduce((a, b) => a + b, 0);
      out.moments[m] = [sum(rows), sum(cols)];
    }
    return out;
  }

  function liveLabel(g) {
    if (!g) return '';
    if (g.statusName === 'STATUS_FINAL') return g.period > 4 ? (g.detail || 'Final/OT') : 'Final';
    if (g.state === 'pre') return 'Not started';
    if (g.statusName === 'STATUS_HALFTIME') return 'Live - Halftime';
    if (g.state === 'in') {
      const q = g.period > 4 ? (g.period === 5 ? 'OT' : `${g.period - 4}OT`) : `Q${g.period}`;
      return g.statusName === 'STATUS_END_PERIOD' ? `Live - End of ${q}` : `Live - ${q} ${g.clock}`;
    }
    return g.detail || g.statusName;
  }
  // The next payout moment still open, given which moments are done.
  function nextMoment(moments) { return MOMENTS.find(m => !moments || !moments[m]) || null; }

  // ---------- Resolving scores per moment ----------
  // Precedence: override > results.json > live ESPN (only moments whose period is over).
  function resolveMoments(slotId, { results, overrides, parsed }) {
    const out = {};
    const res = results && results[slotId];
    for (const m of MOMENTS) {
      const ov = (overrides || []).filter(o => o.slot === slotId && o.moment === m).pop();
      if (ov) { out[m] = { score: [ov.rows, ov.cols], source: 'override', reason: ov.reason, at: ov.at }; continue; }
      if (res && res.moments && res.moments[m]) { out[m] = { score: res.moments[m], source: 'results' }; continue; }
      if (parsed && parsed.moments[m]) { out[m] = { score: parsed.moments[m], source: 'espn' }; continue; }
      out[m] = null;
    }
    return out;
  }

  // ---------- Payouts ----------
  // points: [Q1, HALF, Q3, FINAL] for this game's round.
  function payoutsForGame({ slotId, round, digits, owners, moments, points }) {
    const list = [];
    MOMENTS.forEach((m, i) => {
      const mm = moments[m];
      if (!mm) return;
      const [r, c] = mm.score, cell = cellFor(digits, r, c);
      list.push({ slot: slotId, round, moment: m, rows: r, cols: c, rowDigit: r % 10, colDigit: c % 10, cell, owner: owners[cell], points: points[i], source: mm.source, reason: mm.reason || null });
    });
    return list;
  }

  // ---------- Standings ----------
  // Sort: total points, then championship points, then semifinal points, then final-score wins; equal on all four = shared rank.
  function standings(playerIds, payouts) {
    const rows = playerIds.map(id => ({ id, points: 0, champ: 0, semi: 0, finalWins: 0, wins: 0, byRound: { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0 } }));
    const by = Object.fromEntries(rows.map(r => [r.id, r]));
    let slush = 0;
    for (const p of payouts) {
      const r = by[p.owner];
      if (!r) { slush += p.points; continue; }
      r.points += p.points; r.wins++; r.byRound[p.round] += p.points;
      if (p.round === 4) r.champ += p.points;
      if (p.round === 3) r.semi += p.points;
      if (p.moment === 'FINAL') r.finalWins++;
    }
    const key = r => [r.points, r.champ, r.semi, r.finalWins];
    const cmp = (a, b) => { const ka = key(a), kb = key(b); for (let i = 0; i < 4; i++) if (ka[i] !== kb[i]) return kb[i] - ka[i]; return 0; };
    rows.sort((a, b) => cmp(a, b) || String(a.id).localeCompare(String(b.id)));
    rows.forEach((r, i) => { r.rank = i && cmp(rows[i - 1], r) === 0 ? rows[i - 1].rank : i + 1; });
    return { rows, slush };
  }

  // The standings order as one exact number (audit #17, for the outlook simulations): total points, then title-game
  // points, then semifinal points, then final-score wins. Each part stays far below the next one's unit (max 3,140
  // points, 300 title, 400 semi, 47 finals), and the sum stays an exact integer.
  const rankWeight = (pts, round, moment) => pts * 1e9 + (round === 4 ? pts * 1e6 : 0) + (round === 3 ? pts * 1e3 : 0) + (moment === 'FINAL' ? 1 : 0);
  const rankKey = r => r.points * 1e9 + r.champ * 1e6 + r.semi * 1e3 + r.finalWins;

  // Who won: every player still tied for first after all tiebreaks (co-champions), and, when first place was decided on
  // a tiebreak, which one (Release 3.5).
  function champions(standingRows) {
    const rows = standingRows || [], top = rows.filter(r => r.rank === 1);
    if (!top.length || !top[0].points) return { ids: [], points: 0, tiebreak: null };
    const next = rows.find(r => r.rank !== 1 && r.points === top[0].points);
    const tiebreak = !next ? null : next.champ !== top[0].champ ? 'title-game winnings' : next.semi !== top[0].semi ? 'semifinal winnings' : 'final-score wins';
    return { ids: top.map(r => r.id), points: top[0].points, tiebreak };
  }

  // ---------- Settlement (Release 3.4) ----------
  // A game the commissioner marks cancelled in overrides.json ({ "slot": "B07", "cancelled": true, "reason": "..." })
  // never pays its unplayed checkpoints; checkpoints already decided still count.
  const isCancelled = (slotId, overrides) => (overrides || []).some(o => o && o.slot === slotId && o.cancelled === true);
  // Points under the settlement rule: your share of the pot = your points / (points awarded + points still open), with
  // cancelled checkpoints dropped. With nothing cancelled, total = every point in the bracket (3,140).
  function settlePoints(slots, pointsByRound, momentsBySlot, overrides) {
    let paid = 0, open = 0, dropped = 0;
    for (const s of slots) {
      const pts = pointsByRound[s.round], mm = (momentsBySlot && momentsBySlot[s.id]) || {}, off = isCancelled(s.id, overrides);
      MOMENTS.forEach((m, i) => { if (mm[m]) paid += pts[i]; else if (off) dropped += pts[i]; else open += pts[i]; });
    }
    return { paid, open, dropped, total: paid + open };
  }

  // ---------- Slush Cup ----------
  // inverse: 1 base ticket + one extra per place from the top (last place gets the most).
  // points: 1 base ticket + 1 per point.
  function slushTickets(standingRows, mode) {
    return standingRows.map(r => ({ id: r.id, tickets: mode === 'points' ? 1 + r.points : r.rank }));
  }
  async function drawSlush(randomness, tickets) {
    const list = tickets.slice().sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const total = list.reduce((a, t) => a + t.tickets, 0);
    const pick = await randInt(makeStream(randomness, 'slush-cup'), total);
    let acc = 0;
    for (const t of list) { acc += t.tickets; if (pick < acc) return { winner: t.id, pick, total }; }
  }

  // ---------- "Next score" chips ----------
  function nextScoreChips(digits, owners, r, c, deltas = [3, 7, 6, 2, 8]) {
    const out = [];
    for (const side of ['rows', 'cols']) for (const d of deltas) {
      const nr = side === 'rows' ? r + d : r, nc = side === 'cols' ? c + d : c;
      const cell = cellFor(digits, nr, nc);
      out.push({ side, delta: d, score: [nr, nc], cell, owner: owners[cell] });
    }
    return out;
  }

  // Find a bracket game in ESPN events: by event id first; if that fails, by both team names
  // (normalized: location, short name, full name or abbreviation), on the scheduled date +-1 day.
  // teams: [{ name, abbr, espn_id }, ...] rows team first. Returns { ev, rowsId, how } or null.
  function matchEvent(events, eventId, teams, dateISO) {
    const list = Array.isArray(events) ? events : Object.values(events || {});
    const byId = eventId && list.find(e => String(e.id) === String(eventId));
    const sideIn = (ev, t) => { const c = ev.competitions[0].competitors.find(c => String(c.team.id) === String(t.espn_id)); return c ? String(c.team.id) : null; };
    // By event id: both expected teams must be in it, on different sides (audit Dec 19, #8: a mis-mapped event with the
    // right rows team and a different opponent would have paid on the wrong game). Otherwise fall back to names.
    if (byId) {
      const cs = byId.competitions[0].competitors || [];
      const r = sideIn(byId, teams[0]) || nameSide(byId, teams[0]), c = teams[1] ? sideIn(byId, teams[1]) || nameSide(byId, teams[1]) : null;
      if (r && c && r !== c && cs.length === 2) return { ev: byId, rowsId: r, how: 'id' };
    }
    const day = Date.parse(dateISO);
    for (const ev of list) {
      if (Number.isFinite(day) && Math.abs(Date.parse(ev.date) - day) > 36 * 3600e3) continue;
      const a = nameSide(ev, teams[0]), b = nameSide(ev, teams[1]);
      if (a && b && a !== b) return { ev, rowsId: a, how: 'name' };
    }
    return null;
  }
  function nameSide(ev, t) {
    const want = new Set([norm(t.name), norm(t.abbr)].filter(Boolean));
    const c = ev.competitions[0].competitors.find(c => [c.team.location, c.team.shortDisplayName, c.team.displayName, c.team.abbreviation, c.team.name].some(n => n && want.has(norm(n))));
    return c ? String(c.team.id) : null;
  }

  return { rankWeight, rankKey, champions, isCancelled, settlePoints, patPending, patScorer, matchEvent, MOMENTS, MOMENT_LABEL, DRAND, drandRoundAt, drandTimeOf, sha256Hex, shuffle, assignSquares, drawDigits, cellFor, cellName, norm, momentDone, parseEvent, rowsIsHome, liveLabel, nextMoment, resolveMoments, payoutsForGame, standings, slushTickets, drawSlush, nextScoreChips };
})();
if (typeof module !== 'undefined') module.exports = SquaresCore;
// ==END CORE==
