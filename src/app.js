// ==APP==
(() => {
  const C = SquaresCore;
  const Q = new URLSearchParams(location.search);
  const TEST = Q.get('pool') === 'test';
  // Browser storage that can't take the site down: some privacy settings make localStorage throw on any access.
  // Falls back to memory for the visit. Use store.get/set everywhere instead of localStorage directly.
  const MEMSTORE = {};
  const store = {
    get(k) { try { const v = localStorage.getItem(k); return v != null ? v : (k in MEMSTORE ? MEMSTORE[k] : null); } catch (e) { return k in MEMSTORE ? MEMSTORE[k] : null; } },
    set(k, v) { MEMSTORE[k] = String(v); try { localStorage.setItem(k, String(v)); } catch (e) { /* blocked or full: memory only */ } },
  };
  const F = TEST
    ? { pool: 'pool-test.json', bracket: 'bracket-test.json', results: 'results-test.json', overrides: 'overrides-test.json' }
    : { pool: 'pool.json', bracket: 'bracket.json', results: 'results.json', overrides: 'overrides.json' };
  const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard?groups=80&limit=300&dates=';
  const SUMMARY = 'https://site.api.espn.com/apis/site/v2/sports/football/college-football/summary?event=';
  const POLL_MS = 30000, LIVE_MS = 10000, JITTER_MS = 5000, PRE_MS = 30 * 60e3, WINDOW_MS = 6 * 3600e3, FILES_MS = 120e3;
  // Betting lines for games in the next 48 h, refreshed every 30 min, so pregame odds use the line well before kickoff
  // (they used to have no line until 30 min before the game, while the email had it: Release 3.1).
  const LINES_MS = 30 * 60e3, LINES_AHEAD_MS = 48 * 3600e3;
  let lastLines = 0;
  const ROUND_NAME = { 0: 'Bowl games', 1: 'First round', 2: 'Quarterfinals', 3: 'Semifinals', 4: 'Championship' };
  const RCOL = { 0: 'Bowls', 1: 'R1', 2: 'QF', 3: 'SF', 4: 'Title' };
  const SHORT = { Q1: 'Q1', HALF: 'Half', Q3: 'Q3', FINAL: 'Final' };
  const SCORE_HOW = { 2: 'safety', 3: 'field goal', 6: 'TD, no PAT', 7: 'TD', 8: 'TD + 2' };
  const BADGE = { Q1: '1', HALF: 'H', Q3: '3', FINAL: 'F' };
  const PALETTE = ['#e8641b', '#2a7fb8', '#3a9a5b', '#b8963e', '#a2457e', '#5b5fc7', '#c23b3b', '#1f9e9e', '#7a8f2a', '#d0782a', '#6d4fa3', '#2f8f6f', '#b5527a', '#4a7fa8', '#8f6a2a', '#3d8fc4', '#c45a5a', '#5a9a3a', '#9a4ab0', '#c08a1a', '#2a6f9a', '#a86a4a', '#4aa08a', '#8a3a6a', '#6a8ac4'];

  // ---------- clock: ?now= override, or replay clock ----------
  const LOAD = Date.now();
  const NOW0 = Q.get('now') ? Date.parse(Q.get('now')) : null;
  let replayClock = null;
  const now = () => replayClock ? replayClock() : (Number.isFinite(NOW0) ? NOW0 + (Date.now() - LOAD) : Date.now());

  const S = {
    pool: null, bracket: null, results: {}, overrides: [], events: {}, lastOk: null, lastErr: null, errMsg: '',
    randomness: null, drawSource: null, drawError: null, sq: null, digits: {}, players: [], byId: {},
    games: {}, order: [], standings: null, remaining: 0, ui: { sel: null, more: {}, olAll: false },
    me: store.get('sq-me' + (TEST ? '-test' : '')) || '', hl: '',
    odds: { view: (v => ['owners', 'odds', 'chart'].includes(v) ? v : store.get('sq-odds') === '1' ? 'odds' : 'owners')(store.get('sq-view')), tables: null, loading: false, cache: {}, get on() { return this.view !== 'owners'; } },
  };

  // ---------- helpers ----------
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const kick = s => Date.parse(`${s.date}T${s.kickoff_et}:00-05:00`); // All playoff dates fall in Eastern Standard Time.
  const fmtET = (ms, opt) => new Intl.DateTimeFormat('en-US', Object.assign({ timeZone: 'America/New_York' }, opt)).format(new Date(ms));
  const when = s => `${fmtET(kick(s), { weekday: 'short', month: 'short', day: 'numeric' })}, ${fmtET(kick(s), { hour: 'numeric', minute: '2-digit' })} ET`;
  const teamName = str => str.replace(/^\d+\s+/, '');
  const team = name => (S.bracket.teams || {})[name];
  // Display order follows ESPN: away team first (left/top), home team second. The rows/cols assignment (and so the
  // draw) is unchanged; this only decides which side is written first. Before ESPN data loads, bracket.json says (espn_home).
  function rowsHome(g) { return g ? C.rowsIsHome(g.slot, g.ev, g.rowsId) : true; }
  // A rows/cols pair put in away-home order.
  function ah(g, rowsVal, colsVal) { return rowsHome(g) ? [colsVal, rowsVal] : [rowsVal, colsVal]; }
  // Square digits for one game, away digit first, e.g. "4-7".
  const pairOf = (g, d, i) => ah(g, d.rows[Math.floor(i / 10)], d.cols[i % 10]).join('-');
  const dg = (slotId, i) => { const d = S.digits[slotId]; return d ? pairOf(S.games && S.games[slotId], d, i) : ''; };
  // "AWAY-HOME" abbreviations for a game.
  const matchup = (g, ab) => ah(g, ab(g.rowsName), ab(g.colsName)).join('-');
  // Money: the pot over every point in the season. With no blank squares every point is won by someone, so this rate is
  // exact (a game never played leaves its points unpaid and makes each point worth a little more).
  // Points the pot is divided by: awarded + still open, cancelled checkpoints dropped (3,140 while nothing is cancelled).
  const allPts = () => S.settle ? S.settle.total : S.bracket.slots.reduce((a, s) => a + S.pool.points[s.round].reduce((x, y) => x + y, 0), 0);
  const perPt = () => S.pool && S.pool.pot ? S.pool.pot / allPts() : 0;
  const money = pts => '$' + Math.round(pts * perPt()).toLocaleString();
  // The site shows only whole dollars (Dec 19, Peyton): points stay inside the split math and never reach the page.
  const usd = money;
  // Place as shown: "T5" when tied, "—" for nothing won yet.
  const placeOf = r => { if (!r || !r.points) return '—'; const t = S.standings.rows.filter(x => x.rank === r.rank).length > 1; return (t ? 'T' : '') + r.rank; };
  // One line about a manual fix: a cancelled game has no checkpoint or score (it used to read "undefined-undefined").
  const ovText = o => o.cancelled ? 'Game cancelled' : `${C.MOMENT_LABEL[o.moment]} set by hand to ${ah(S.games[o.slot], o.rows, o.cols).join('-')}`;
  const seedOf = name => { const s = (team(name) || {}).seed; return s == null ? '' : s; };
  const player = id => S.byId[id];
  const ago = ms => { const s = Math.max(0, Math.round((Date.now() - ms) / 1000)); return s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)}m` : `${Math.round(s / 3600)}h`; };
  const until = ms => { let s = Math.max(0, Math.round((ms - now()) / 1000)); const d = Math.floor(s / 86400); s -= d * 86400; const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m`; };

  // fetch with a deadline: a request that hangs must not freeze polling (it used to leave `busy` set forever).
  const FETCH_MS = 15000;
  async function fetchT(url, opts = {}, ms = FETCH_MS) {
    const ac = typeof AbortController === 'function' ? new AbortController() : null;
    const to = ac ? setTimeout(() => ac.abort(), ms) : null;
    try { const r = await fetch(url, ac ? { ...opts, signal: ac.signal } : opts); const text = await r.text(); return { ok: r.ok, status: r.status, text }; }
    catch (e) { throw new Error(e && e.name === 'AbortError' ? `timed out after ${ms / 1000}s` : (e && e.message) || 'network error'); }
    finally { if (to) clearTimeout(to); }
  }
  async function getJSON(file, fallback) {
    try {
      const r = await fetchT(`${file}?v=${Date.now()}`, { cache: 'no-store' }, 60000); // site files, some large: a generous deadline
      if (!r.ok) throw new Error(r.status);
      return JSON.parse(r.text);
    } catch (e) { if (fallback !== undefined) return fallback; throw e; }
  }

  // ---------- draw ----------
  async function ensureDraw() {
    const d = S.pool.draw;
    let rnd = Q.get('seed') || d.randomness;
    S.drawSource = Q.get('seed') ? 'test-seed' : d.randomness ? 'pool.json' : null;
    if (!rnd && Date.now() / 1000 >= C.drandTimeOf(d.round)) {
      try {
        const j = await (await fetch(C.DRAND.url + d.round)).json();
        if (j.round === d.round && /^[0-9a-f]{64}$/.test(j.randomness)) { rnd = j.randomness; S.drawSource = 'drand'; }
      } catch (e) { S.drawError = 'Could not reach drand; will retry.'; }
    }
    if (!rnd || !S.players.length) return;
    S.randomness = rnd;
    S.sq = await C.assignSquares(rnd, S.players.map(p => p.id));
    for (const s of S.bracket.slots) S.digits[s.id] = await C.drawDigits(rnd, s.id);
  }

  // ---------- compute every game, in bracket order ----------
  const STALE = {};
  const staleNote = g => g.staleMin ? `<div class="stale">ESPN hasn't updated this game in ${g.staleMin} min. The score here may be behind the broadcast.</div>` : '';
  function compute() {
    const G = {};
    const payouts = [];
    let remaining = 0;
    for (const s of S.bracket.slots) {
      const g = { slot: s, round: s.round, pts: S.pool.points[s.round] };
      let names, labels;
      if (s.rows) { names = [teamName(s.rows), teamName(s.cols)]; labels = names.slice(); }
      else {
        names = s.from.map(f => f.startsWith('winner ') ? (G[f.slice(7)] || {}).winner || null : teamName(f));
        labels = s.from.map((f, i) => names[i] || (() => { const p = G[f.slice(7)]; if (!p) return f; return p.rowsName && p.colsName ? `Winner of ${p.rowsName}/${p.colsName}` : `${(p.slot.bowl || p.slot.id).replace(/\s*\(.*\)/, '')} winner`; })());
      }
      // Rows = higher seed (lower number) once both teams are known; until then keep bracket order.
      if (names[0] && names[1] && seedOf(names[0]) !== '' && seedOf(names[1]) !== '' && seedOf(names[1]) < seedOf(names[0])) { names.reverse(); labels.reverse(); }
      g.rowsName = names[0]; g.colsName = names[1]; g.labels = labels;
      g.ready = !!(names[0] && names[1]);
      // ESPN event: by event id, else by both team names (C.matchEvent).
      g.parsed = null; g.parseError = null; g.matchedBy = null;
      if (g.ready) {
        const tm = names.map(n => ({ name: n, abbr: (team(n) || {}).abbr, espn_id: (team(n) || {}).espn_id }));
        const m = C.matchEvent(S.events, s.espn_event_id, tm, `${s.date}T12:00:00-05:00`);
        if (m) { g.matchedBy = m.how; g.ev = m.ev; g.rowsId = m.rowsId; try { g.parsed = C.parseEvent(m.ev, m.rowsId); } catch (e) { g.parseError = e.message; } }
      }
      g.moments = C.resolveMoments(s.id, { results: S.results, overrides: S.overrides, parsed: g.parsed });
      g.final = g.moments.FINAL ? g.moments.FINAL.score : null;
      g.winner = g.final ? (g.final[0] > g.final[1] ? names[0] : names[1]) : null;
      g.next = C.nextMoment(g.moments);
      g.live = g.parsed && g.parsed.state === 'in';
      // Stale feed: the live score, clock and period haven't changed for a while (halftime and quarter breaks excepted).
      g.staleMin = 0;
      if (g.live && !REPLAY.on) {
        const sig = [g.parsed.period, g.parsed.clock, g.parsed.statusName, ...g.parsed.live].join('|'), st = STALE[s.id];
        if (!st || st.sig !== sig) STALE[s.id] = { sig, at: Date.now() };
        const paused = g.parsed.statusName === 'STATUS_HALFTIME' || g.parsed.statusName === 'STATUS_END_PERIOD';
        const mins = Math.floor((Date.now() - STALE[s.id].at) / 60000);
        if (!paused && mins >= 10 && S.lastOk && Date.now() - S.lastOk < 120e3) g.staleMin = mins;
      }
      g.payouts = (S.sq && g.ready) ? C.payoutsForGame({ slotId: s.id, round: s.round, digits: S.digits[s.id], owners: S.sq.owners, moments: g.moments, points: g.pts }) : [];
      g.cancelled = C.isCancelled(s.id, S.overrides);
      C.MOMENTS.forEach((m, i) => { if (!g.moments[m] && !g.cancelled) remaining += g.pts[i]; });
      payouts.push(...g.payouts);
      G[s.id] = g;
    }
    S.games = G;
    S.payouts = payouts;
    S.cellWins = {};
    for (const p of payouts) S.cellWins[p.cell] = (S.cellWins[p.cell] || 0) + 1;
    FX.track(payouts);
    S.remaining = remaining;
    S.settle = C.settlePoints(S.bracket.slots, S.pool.points, Object.fromEntries(Object.entries(G).map(([k, g]) => [k, g.moments])), S.overrides);
    S.standings = S.players.length ? C.standings(S.players.map(p => p.id), payouts) : null;
    S.move = {}; S.moveSlot = null;
    if (S.standings && payouts.length) {
      const slots = [...new Set(payouts.map(p => p.slot))].sort((a, b) => kick(S.games[a].slot) - kick(S.games[b].slot));
      S.moveSlot = slots[slots.length - 1];
      if (slots.length > 1) {
        const prev = C.standings(S.players.map(p => p.id), payouts.filter(p => p.slot !== S.moveSlot));
        const pr = Object.fromEntries(prev.rows.map(r => [r.id, r.rank]));
        for (const r of S.standings.rows) S.move[r.id] = pr[r.id] - r.rank;
      }
    }
    if (S.standings) {
      const best = {};
      for (const p of payouts) if (p.owner) { const k = p.owner + '|' + p.slot; best[k] = (best[k] || 0) + p.points; }
      for (const r of S.standings.rows) r.best = Math.max(0, ...Object.entries(best).filter(([k]) => k.startsWith(r.id + '|')).map(([, v]) => v));
    }
  }

  // ---------- ESPN polling ----------
  // A game is watched from 30 min before kickoff to 6 h after, and longer (up to 14 h) while ESPN still shows it in
  // progress, delayed, or final without a usable final score (a weather delay, a held final): polling must not stop
  // on a game that hasn't finished.
  const LONG_MS = 14 * 3600e3;
  // Settled for the pool, not just over on the field: all four payouts resolved (audit Dec 19, #3: a final with a missing
  // Q3 line score used to stop polling with the Q3 payout still open).
  const usableFinal = g => !!(g && g.parsed && g.parsed.statusName === 'STATUS_FINAL' && g.parsed.completed && C.MOMENTS.every(m => g.parsed.moments[m] || (g.moments && g.moments[m])));
  const unresolved = g => !!(g && g.parsed && !usableFinal(g) && (g.parsed.state === 'in' || /DELAY|FINAL/.test(g.parsed.statusName || '')));
  const inWindow = (s, t) => t >= kick(s) - PRE_MS && (t <= kick(s) + WINDOW_MS || (t <= kick(s) + LONG_MS && unresolved(S.games[s.id])));
  const lockedFinal = s => !!(S.results[s.id] && S.results[s.id].moments && S.results[s.id].moments.FINAL);
  function datesNeeded(initial) {
    const t = now(), out = new Set();
    for (const s of S.bracket.slots) {
      if (lockedFinal(s) || (!initial && C.isCancelled(s.id, S.overrides))) continue; // cancelled: fetched once (its decided payouts still count; audit #11), never polled
      const espnFinal = usableFinal(S.games[s.id]); // keep polling a held or not-yet-completed final
      if (initial ? t >= kick(s) - PRE_MS : (inWindow(s, t) && !espnFinal)) out.add(s.date.replace(/-/g, ''));
    }
    return [...out];
  }
  async function fetchDate(d) {
    const url = ESPN + d;
    const r = await fetchT(url);
    const text = r.text;
    if (REC.on) REC.save({ t: new Date().toISOString(), url, status: r.status, body: text });
    if (!r.ok) throw new Error(`ESPN ${r.status}`);
    ingest(JSON.parse(text));
    // Record mode also saves ESPN's per-game play-by-play (possession, down, distance, yard line) for live-odds work.
    if (REC.on) for (const s of S.bracket.slots) {
      const ev = S.events[s.espn_event_id];
      if (!ev || s.date.replace(/-/g, '') !== d || ev.status.type.state === 'post' && REC.lastSummary[s.espn_event_id] === 'post') continue;
      if (ev.status.type.state === 'pre' && kick(s) - now() > 10 * 60e3) continue;
      try {
        const su = SUMMARY + s.espn_event_id, rs = await fetchT(su), tx = rs.text;
        await REC.save({ t: new Date().toISOString(), url: su, status: rs.status, kind: 'summary', body: tx });
        REC.lastSummary[s.espn_event_id] = ev.status.type.state;
      } catch (e) { /* the scoreboard is what scores; a missed play-by-play snapshot is fine */ }
    }
  }
  function ingest(sb) { for (const e of sb.events || []) S.events[String(e.id)] = e; }

  let timer = null, backoff = 0, lastFiles = 0, busy = false;
  async function tick(initial) {
    clearTimeout(timer);
    if (REPLAY.on) return;
    if (!S.bracket || !S.pool) return; // files not loaded yet (e.g. the tab came back to the front mid-load); boot calls tick itself
    if (document.hidden && !initial) return; // resumes on visibilitychange
    if (busy) return; busy = true;
    let wait = POLL_MS + JITTER_MS; // if anything below throws, still come back soon
    try {
      const dates = datesNeeded(initial);
      if (Date.now() - lastLines > LINES_MS) {
        const t = now();
        for (const s of S.bracket.slots) if (!lockedFinal(s) && kick(s) > t && kick(s) - t < LINES_AHEAD_MS) { const d = s.date.replace(/-/g, ''); if (!dates.includes(d)) dates.push(d); }
        lastLines = Date.now();
      }
      if (dates.length) {
        // Each date on its own: one failing day (or one hung request, now cut off by fetchT) doesn't block the others.
        let failed = null;
        for (const d of dates) { try { await fetchDate(d); } catch (e) { failed = e; } }
        if (failed) { S.lastErr = Date.now(); S.errMsg = failed.message; backoff = Math.min(backoff ? backoff * 2 : 30000, 300000); }
        else { S.lastOk = Date.now(); backoff = 0; }
      }
      const active = S.bracket.slots.some(s => inWindow(s, now()) && !lockedFinal(s));
      // A game in progress: check every 10-15 s, so scores and quarter ends show up fast. Before kickoff and between
      // games: 30-35 s. Display only; scoring reads the same ESPN data either way.
      const live = S.bracket.slots.some(s => { const ev = S.events[s.espn_event_id], t = ev && ev.status && ev.status.type; return !!t && t.state === 'in'; });
      wait = active ? (live ? LIVE_MS : POLL_MS) + Math.random() * JITTER_MS + backoff : 5 * 60e3;
      if (active && Date.now() - lastFiles > FILES_MS) { await reloadFiles(); }
      if (!S.randomness) { await ensureDraw(); if (S.randomness) { FX.ready = false; compute(); FX.reveal(); } }
      compute(); noteSeen(); FX.ready = true; render();
      if (/^#\/(standings|me)/.test(location.hash)) runOutlook();
      if (S.me && !S.odds.tables && Object.values(S.games).some(g => g.live)) ensureTables().then(render);
    } catch (e) { console.error('tick failed', e); }
    finally { busy = false; clearTimeout(timer); timer = setTimeout(() => tick(false), wait); }
  }
  async function reloadFiles() {
    lastFiles = Date.now();
    S.results = await getJSON(F.results, S.results);
    S.overrides = await getJSON(F.overrides, S.overrides);
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(false); });

  // ---------- record mode (?record=1): every raw ESPN response, saved in this browser ----------
  const REC = {
    on: Q.get('record') === '1', db: null, count: 0, lastSummary: {},
    async open() {
      this.db = await new Promise((res, rej) => { const q = indexedDB.open('squares-recorder', 1); q.onupgradeneeded = () => q.result.createObjectStore('snaps', { autoIncrement: true }); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); });
      this.count = await this.tx('readonly', st => st.count());
    },
    tx(mode, fn) { return new Promise((res, rej) => { const t = this.db.transaction('snaps', mode); const q = fn(t.objectStore('snaps')); t.oncomplete = () => res(q && q.result); t.onerror = () => rej(t.error); }); },
    async save(snap) { if (!this.db) return; await this.tx('readwrite', st => st.add(snap)); this.count++; },
    async download() {
      const snaps = await this.tx('readonly', st => st.getAll());
      const blob = new Blob([JSON.stringify({ recordedWith: 'playoff-squares', pool: TEST ? 'test' : 'main', snapshots: snaps })], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `espn-recording-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`; a.click();
    },
    async clear() { if (confirmText('Delete all recorded snapshots in this browser?')) { await this.tx('readwrite', st => st.clear()); this.count = 0; render(); } },
  };
  const confirmText = msg => window.confirm(msg); // only used by the recorder's explicit clear button

  // ---------- replay a past game from ESPN's play-by-play (?replay-espn=<event id>&as=<slot id>) ----------
  // Rebuilds what the live scoreboard would have shown after every play (score, quarter, clock, possession,
  // down and distance), plus the end-of-quarter, halftime and final statuses, and plays it onto one of our slots.
  async function snapsFromEspn(id, slotId) {
    const j = await (await fetch(SUMMARY + encodeURIComponent(id))).json();
    const comp = j.header.competitions[0];
    const H = comp.competitors.find(c => c.homeAway === 'home'), A = comp.competitors.find(c => c.homeAway === 'away');
    const slot = S.bracket.slots.find(s => s.id === slotId) || S.bracket.slots.find(s => s.rows) || S.bracket.slots[0];
    const g = S.games[slot.id];
    const rT = team(g.rowsName) || {}, cT = team(g.colsName) || {};
    const map = { [H.team.id]: { id: rT.espn_id, abbr: rT.abbr, name: g.rowsName }, [A.team.id]: { id: cT.espn_id, abbr: cT.abbr, name: g.colsName } };
    const plays = ((j.drives && j.drives.previous) || []).flatMap(d => d.plays || []).filter(p => p.period && p.clock);
    const kickT = Date.parse(comp.date);
    const ends = {}; // per period: [home, away] score at its end
    plays.forEach(p => { ends[p.period.number] = [Number(p.homeScore) || 0, Number(p.awayScore) || 0]; });
    const lines = (upTo, h, a) => { const L = [[], []]; let ph = 0, pa = 0; for (let k = 1; k <= upTo; k++) { const e = k < upTo ? (ends[k] || [ph, pa]) : [h, a]; L[0].push(e[0] - ph); L[1].push(e[1] - pa); ph = e[0]; pa = e[1]; } return L; };
    const ev = (status, per, clock, h, a, sit) => { const L = lines(per, h, a); return { events: [{ id: slot.espn_event_id, date: new Date(kickT).toISOString(), status: { period: per, displayClock: clock, type: status },
      competitions: [{ competitors: [[H, h, L[0]], [A, a, L[1]]].map(([c, sc, ls]) => ({ homeAway: c.homeAway, score: String(sc), team: { id: map[c.team.id].id, abbreviation: map[c.team.id].abbr, location: map[c.team.id].name }, linescores: ls.map((v, k) => ({ period: k + 1, value: v })) })), situation: sit }] }] }; };
    const IN = { name: 'STATUS_IN_PROGRESS', state: 'in', completed: false };
    const snaps = []; let lastT = kickT;
    REPLAY.sum = j; REPLAY.playT = {};
    plays.forEach((p, i) => {
      const t = p.wallclock ? Date.parse(p.wallclock) : kickT + SquaresOdds.gameT(p.period.number, (() => { const m = String(p.clock.displayValue).match(/(\d+):(\d+)/); return m ? +m[1] * 60 + +m[2] : 0; })()) * 3000;
      lastT = Math.max(lastT + 1000, t); REPLAY.playT[String(p.id)] = lastT;
      const e = p.end || {}, off = e.team && map[e.team.id];
      let sit = {};
      if (off && e.down) { const ytg = e.yardsToEndzone, def = off === map[H.team.id] ? map[A.team.id] : map[H.team.id];
        sit = { possession: off.id, down: e.down, distance: e.distance, possessionText: ytg === 50 ? '50' : ytg < 50 ? `${def.abbr} ${ytg}` : `${off.abbr} ${100 - ytg}` }; }
      const h = Number(p.homeScore) || 0, a = Number(p.awayScore) || 0;
      snaps.push({ t: new Date(lastT).toISOString(), status: 200, body: ev(IN, p.period.number, p.clock.displayValue, h, a, sit) });
      const nx = plays[i + 1];
      if (nx && nx.period.number > p.period.number && p.period.number <= 4) {
        lastT += 30000;
        const st = p.period.number === 2 ? { name: 'STATUS_HALFTIME', state: 'in', completed: false, shortDetail: 'Halftime' } : { name: 'STATUS_END_PERIOD', state: 'in', completed: false };
        snaps.push({ t: new Date(lastT).toISOString(), status: 200, body: ev(st, p.period.number, '0:00', h, a, {}) });
      }
    });
    const last = plays[plays.length - 1];
    lastT += 30000;
    snaps.push({ t: new Date(lastT).toISOString(), status: 200, body: ev({ name: 'STATUS_FINAL', state: 'post', completed: true, shortDetail: last.period.number > 4 ? 'Final/OT' : 'Final' }, last.period.number, '0:00', Number(last.homeScore) || 0, Number(last.awayScore) || 0, {}) });
    const nm = c => c.team.abbreviation;
    return { label: `${nm(A)} at ${nm(H)} (${new Date(kickT).getFullYear()}), as ${g.rowsName}-${g.colsName}`, snapshots: snaps };
  }

  // ---------- replay mode (?replay=file.json&speed=30) ----------
  const REPLAY = {
    on: !!(Q.get('replay') || Q.get('replay-espn')), snaps: [], i: 0, speed: Number(Q.get('speed')) || 30, t0: 0, real0: 0, paused: false, pausedAt: 0,
    async start() {
      const rec = Q.get('replay-espn') ? await snapsFromEspn(Q.get('replay-espn'), Q.get('as')) : await getJSON(Q.get('replay'));
      this.label = rec.label || '';
      this.snaps = rec.snapshots.slice().sort((a, b) => Date.parse(a.t) - Date.parse(b.t));
      this.t0 = Date.parse(Q.get('from') || this.snaps[0].t); this.real0 = Date.now();
      replayClock = () => this.t0 + ((this.paused ? this.pausedAt : Date.now()) - this.real0) * this.speed;
      setInterval(() => this.step(), 1000); this.step();
    },
    step() {
      const t = now(); let fed = false;
      while (this.i < this.snaps.length && Date.parse(this.snaps[this.i].t) <= t) {
        const sn = this.snaps[this.i++];
        if (sn.kind === 'summary') continue;
        if (sn.status === 200) { try { ingest(typeof sn.body === 'string' ? JSON.parse(sn.body) : sn.body); S.lastOk = Date.now(); fed = true; } catch (e) { /* bad snapshot */ } }
        else { S.lastErr = Date.now(); S.errMsg = `ESPN ${sn.status} (recorded)`; }
      }
      const before = this.sig;
      if (fed || this.i === 0) { compute(); FX.ready = true; this.sig = Object.values(S.games).map(g => g.parsed ? `${g.parsed.live}|${C.liveLabel(g.parsed)}` : '').join() + S.payouts.length; }
      if (this.sig !== before) render();
      else { const st = document.querySelector('.status'); if (st) st.innerHTML = statusLine(); }
    },
    toggle() { if (this.paused) { this.real0 += Date.now() - this.pausedAt; this.paused = false; } else { this.pausedAt = Date.now(); this.paused = true; } const st = document.querySelector('.status'); if (st) st.innerHTML = statusLine(); },
    faster() { const t = now(); this.speed = this.speed >= 240 ? 10 : this.speed * 2; this.t0 = t; this.real0 = this.paused ? this.pausedAt : Date.now(); const st = document.querySelector('.status'); if (st) st.innerHTML = statusLine(); },
  };

  /*FX*/
  /*COLORS*/
  /*CHART*/
  /*SWEAT*/

  // ---------- odds (display only) ----------
  async function ensureTables() {
    if (S.odds.tables) return;
    if (S.odds.failAt && Date.now() - S.odds.failAt < 15000) return new Promise(() => {}); // the last try failed: wait, instead of asking again on every redraw
    if (S.odds.loading) { while (S.odds.loading) await new Promise(r => setTimeout(r, 100)); return; }
    S.odds.loading = true;
    try { S.odds.tables = await getJSON('data/odds-tables.json'); } catch (e) { S.odds.error = 'Could not load the odds tables.'; S.odds.failAt = Date.now(); }
    S.odds.loading = false;
  }
  async function ensureOdds() {
    if (!S.odds.on || S.odds.tables || S.odds.loading) return;
    S.odds.loading = true; render();
    try { S.odds.tables = await getJSON('data/odds-tables.json'); } catch (e) { S.odds.error = 'Could not load the odds tables.'; }
    S.odds.loading = false; render();
  }
  // Chance per grid cell for every payout moment still open in this game, from the live situation (or kickoff).
  function gameOdds(g) {
    const d = S.digits[g.slot.id];
    if (!S.odds.tables || !d || !g.ready || g.final) return null;
    let state = null;
    const last = S.odds.last || (S.odds.last = {});
    if (g.ev && g.rowsId) state = SquaresOdds.stateFromScoreboard(g.ev, g.rowsId, { line: g.slot.line ? { line: g.slot.line, ou: g.slot.ou } : null, prev: last[g.slot.id] });
    if (state && state.off >= 0 && !state.held && !state.kick) last[g.slot.id] = state;
    // Match the chart. ESPN's scoreboard drops the betting line at kickoff (B02: odds gone by Q3) and keeps showing
    // first-half timeouts after halftime (B02 at 8:36 Q3: 0 and 1 left, none used yet). The play-by-play the chart
    // uses has both right, so take team strength and timeouts from its latest play while it is current.
    if (state && g.live) {
      const keep = S.odds.sbKeep || (S.odds.sbKeep = {}), tl = CH.sum[g.slot.id] && CH.sum[g.slot.id].tl;
      const lp = tl && tl.plays.length ? tl.plays[tl.plays.length - 1] : null;
      if (state.sb) keep[g.slot.id] = state.sb; else if (tl && tl.sb) state.sb = tl.sb; else if (keep[g.slot.id]) state.sb = keep[g.slot.id];
      if (lp && lp.st.to && (lp.st.T < 1800) === (state.T < 1800) && Math.abs(state.T - lp.st.T) <= 120) state.to = lp.st.to;
    } else if (state && state.sb) (S.odds.sbKeep || (S.odds.sbKeep = {}))[g.slot.id] = state.sb;
    if (state && g.live && CH.sum[g.slot.id]) state = SquaresOdds.catchUp(state, CH.sum[g.slot.id].tl);
    if (!state) state = { T: 0, hs: 0, as: 0, off: -1, down: 0, dist: 10, ytg: 75, recv2: -1 };
    if (g.live && SquaresOdds.otAhead(state)) return null; // overtime with a lead: forecast paused (otPaused)
    const open = C.MOMENTS.filter(m => !g.moments[m]);
    const key = g.slot.id + JSON.stringify(state) + open.join();
    if (S.odds.cache[g.slot.id] && S.odds.cache[g.slot.id].key === key) return S.odds.cache[g.slot.id].val;
    const by = {}, pre = !g.live && state.T === 0 && state.off < 0;
    // Before kickoff: the shared pregame number (same as Me, the outlook and the email). In the game: the live model.
    for (const m of open) by[m] = pre ? pregameCells(g, m) : SquaresOdds.cellOdds(SquaresOdds.predict(S.odds.tables, state, m, 3000), d);
    const val = { state, by, open, pre: state.T === 0 && state.off < 0 };
    S.odds.cache[g.slot.id] = { key, val };
    return val;
  }
  // Overtime with one team ahead: the model can't say yet (the other team still gets the ball), so no odds are shown.
  const otPaused = g => !!(g && g.live && g.parsed && g.parsed.period > 4 && g.parsed.live[0] !== g.parsed.live[1]);
  const pct = p => p < 0.005 ? '<1%' : Math.round(p * 100) + '%';
  // One plain line about your squares in a game: leading now, your best shot, or a long shot.
  // list: [{ m: moment, p: your chance, pts }] for the payouts still open; leading: the moment your square holds right now.
  function bestShot(list, leading) {
    const L = m => lc1(C.MOMENT_LABEL[m]).replace(/^end of Q/, 'the end of Q').replace(/^final$/, 'the final');
    if (leading) { const x = list.find(y => y.m === leading); return `<b>You're leading</b> for ${esc(L(leading))}${x ? ` (${money(x.pts)})` : ''}.`; }
    if (!list.length) return '';
    if (Math.max(...list.map(x => x.p)) < 0.02) return '<b>Long shot</b> this game: under 2% on everything.';
    const b = list.slice().sort((a, c) => c.p * c.pts - a.p * a.pts)[0];
    return `<b>Best shot:</b> ${esc(L(b.m).replace(/^the /, ''))} · ${pct(b.p)} · ${money(b.pts)}`;
  }
  const lc1 = t => t ? t[0].toLowerCase() + t.slice(1) : t; // "End of Q1" -> "end of Q1"
  /*PROJ*/
  /*MODEL*/

  // ---------- rendering ----------
  function tcolor(name) { const t = name && team(name); return t && t.color ? '#' + t.color : 'transparent'; }
  function colorOf(id) { const p = player(id); return (p && p.color) || '#888'; }
  function initials(id) { const p = player(id); return p ? p.initials : ''; }
  function nameOf(id) { const p = player(id); return p ? p.name : 'Blank (slush)'; }
  function pTag(id) { return id ? `<span class="pdot" style="--pc:${colorOf(id)}"></span>${esc(nameOf(id))}` : '<span class="muted">Blank → slush</span>'; }

  function statusLine() {
    const bits = [];
    if (REPLAY.on) bits.push(`<b class="rp">Replay${REPLAY.label ? ' of ' + esc(REPLAY.label) : ''} ${REPLAY.speed}x${REPLAY.paused ? ' (paused)' : ''}</b> · ${fmtET(now(), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' })} ET <button class="mini" data-act="rp-toggle">${REPLAY.paused ? 'Play' : 'Pause'}</button><button class="mini" data-act="rp-faster">Faster</button>`);
    else if (Number.isFinite(NOW0)) bits.push(`<b class="rp">Clock set to ${fmtET(now(), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} ET</b>`);
    if (S.lastErr && (!S.lastOk || S.lastErr > S.lastOk)) bits.push(`<span class="bad" title="${esc(S.errMsg)}">Live scores paused: can't reach ESPN. Trying again.</span>`);
    else if (S.lastOk) bits.push(`Updated <span class="ago">${ago(S.lastOk)}</span> ago from ESPN`);
    else {
      const nx = S.bracket.slots.filter(s => kick(s) > now() && !C.isCancelled(s.id, S.overrides)).sort((a, b) => kick(a) - kick(b))[0];
      bits.push(nx ? `Live scores start at kickoff (next in ${until(kick(nx))})` : 'All games final');
    }
    const ov = S.overrides.length; if (ov) bits.push(`<span class="ast">${ov} manual fix${ov > 1 ? 'es' : ''} active *</span>`);
    if (!REPLAY.on) bits.push('<button class="mini" data-act="refresh">Refresh</button>');
    if (TEST) bits.push('<b class="rp">Test pool</b>');
    if (S.drawSource === 'test-seed') bits.push('<b class="rp">Test seed, not the real draw</b>');
    if (REC.on) bits.push(`<span class="rec">● Recording ${REC.count}</span> <button class="mini" data-act="rec-dl">Download</button><button class="mini" data-act="rec-clear">Clear</button>`);
    return bits.join(' · ');
  }

  function header() {
    const opts = S.players.slice().sort((a, b) => a.name.localeCompare(b.name)).map(p => `<option value="${esc(p.id)}"${p.id === S.me ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
    const parts = (location.hash || '#/').split('/'), route = parts[1] || '';
    const mine = route === 'me' && decodeURIComponent(parts[2] || '') === S.me;
    const tab = (h, l) => `<a href="#/${h}" class="tab${route === h || (h === '' && route === 'game') || (h === 'standings' && route === 'me' && !mine) ? ' on' : ''}">${l}</a>`;
    return `<header class="top r-${esc(route)}"><a href="#/" class="brand"><span class="t1">${esc(S.pool.title)}</span></a>
      <div class="status mono" aria-live="polite">${statusLine()}</div>
      <nav class="tabs">${tab('', 'Bracket')}${tab('standings', 'Standings')}${S.me ? `<a href="#/me/${encodeURIComponent(S.me)}" class="tab${mine ? ' on' : ''}">Me</a>` : ''}${tab('rules', 'Rules')}
        ${S.me && !S.ui.pick ? `<span class="mepick set">You: <b>${esc(nameOf(S.me))}</b> <button class="mini" data-act="me-change">Change</button></span>` : !S.players.length ? '' : `<label class="mepick">This is me <select data-act="me"><option value="">Pick your name</option>${opts}</select></label>`}</nav>
      ${S.hl ? `<div class="hlbar"><span><span class="pdot" style="--pc:${colorOf(S.hl)}"></span>Highlighting <b>${esc(nameOf(S.hl))}</b>'s squares</span><button class="mini hl-x" data-act="hl-clear" aria-label="Stop highlighting ${esc(nameOf(S.hl))}">✕ Clear</button></div>` : ''}</header>`;
  }

  function scoreOf(g) {
    if (g.parsed && g.parsed.state !== 'pre') return g.parsed.live;
    return g.final || null;
  }
  function gameLabel(g) {
    if (g.moments.FINAL && (!g.parsed || g.parsed.state !== 'in')) return g.moments.FINAL.source === 'override' ? 'Final *' : (g.parsed ? C.liveLabel(g.parsed) : 'Final');
    if (g.cancelled) return 'Cancelled';
    if (g.parsed) return C.liveLabel(g.parsed);
    return when(g.slot);
  }

  function gameCard(g) {
    const sc = scoreOf(g), s = g.slot;
    const row = (i) => {
      const n = i ? g.colsName : g.rowsName, lab = g.labels[i];
      const won = g.winner && g.winner === n;
      return `<div class="tm${won ? ' won' : ''}${g.winner && !won ? ' lost' : ''}" style="--tc:${tcolor(n)}"><span class="seed mono">${n ? seedOf(n) : ''}</span><span class="nm">${esc(n || lab)}</span><span class="sc mono">${sc ? sc[i] : ''}</span></div>`;
    };
    const lbl = gameLabel(g);
    return `<a class="game${g.live ? ' live' : ''}" href="#/game/${s.id}"><div class="gmeta"><span>${esc(s.bowl || ('at ' + (s.host || '')))}</span><span class="mono">${s.id}</span></div>${ah(g, 0, 1).map(row).join('')}<div class="gfoot mono${g.live ? ' livetxt' : ''}">${esc(lbl)}${!g.live && !g.final ? ' · ' + esc(s.tv) : ''}</div></a>`;
  }

  function viewHome() {
    const rounds = [1, 2, 3, 4].filter(r => S.bracket.slots.some(s => s.round === r));
    const bowlsLeft = S.bracket.slots.some(s => s.round === 0 && !S.games[s.id].final && !S.games[s.id].cancelled);
    const done = S.bracket.slots.filter(s => S.games[s.id].final).length;
    const pts = S.bracket.slots.reduce((a, s) => a + S.pool.points[s.round].reduce((x, y) => x + y, 0), 0);
    const leader = S.standings && S.standings.rows[0] && S.standings.rows[0].points ? S.standings.rows[0] : null;
    const nx = S.bracket.slots.filter(s => !S.games[s.id].final && !S.games[s.id].cancelled && kick(s) > now()).sort((a, b) => kick(a) - kick(b))[0];
    const liveG = Object.values(S.games).filter(g => g.live);
    const meRow = S.me && S.standings ? S.standings.rows.find(r => r.id === S.me) : null;
    const nSq = meRow && S.sq ? S.sq.owners.filter(o => o === S.me).length : 0;
    const anyPay = (S.payouts || []).length;
    const tab = n => (team(n) || {}).abbr || n;
    // Next-kickoff tile names the game, so it never reads as "nothing on" while a game is live.
    const nxTile = `<div><b class="mono">${nx ? until(kick(nx)) : '—'}</b><span>${nx ? `next kickoff · ${esc(matchup(S.games[nx.id], tab))}` : 'next kickoff'}</span></div>`;
    // Third tile while a game is live: your chance at its next payout; otherwise projected winnings, else square count.
    const lgm = liveG.find(g => g.next && g.parsed);
    const lgo = lgm && S.me && S.sq && S.odds.tables ? gameOdds(lgm) : null;
    const myLive = lgo && lgo.by[lgm.next] ? lgo.by[lgm.next].reduce((a, v, i) => a + (S.sq.owners[i] === S.me ? v : 0), 0) : null;
    const pv = PROJ.val && S.me ? PROJ.val.rows.find(r => r.id === S.me) : null;
    const t3 = myLive != null ? `<div><b class="mono">${pct(myLive)}</b><span>your chance at ${esc(C.MOMENT_LABEL[lgm.next].toLowerCase())} · ${esc(matchup(lgm, tab))}</span></div>`
      : pv && perPt() ? `<div><b class="mono">≈${money(pv.exp)}</b><span>projected winnings</span></div>` : `<div><b class="mono">${nSq}</b><span>your squares</span></div>`;
    const facts = meRow ? `<div class="facts"><div><b class="mono">${usd(meRow.points)}</b><span>you've won</span></div><div><b class="mono">${anyPay && meRow.points ? '#' + placeOf(meRow) : '—'}</b><span>${anyPay && meRow.points ? `your place, of ${S.standings.rows.length}` : anyPay ? 'your place · nothing won yet' : 'your place'}</span></div>${t3}${nxTile}</div>`
      : `<div class="facts"><div><b class="mono">${money(S.remaining != null ? S.remaining : pts)}</b><span>still in play${S.payouts && S.payouts.length ? ` · ${money(S.settle ? S.settle.paid : allPts() - S.remaining)} won` : ''}</span></div><div><b class="mono">${done}/${S.bracket.slots.length}</b><span>games final</span></div><div><b>${leader ? esc(leader.id === S.me ? 'You' : nameOf(leader.id)) : '—'}</b><span>leader${leader ? ` (${usd(leader.points)})` : ''}</span></div>${nxTile}</div>`;
    const drawNote = drawBanner();
    const cols = rounds.map(r => `<section class="rcol"><h2>${ROUND_NAME[r]}</h2>${S.bracket.slots.filter(s => s.round === r).sort((a, b) => kick(a) - kick(b)).map(s => gameCard(S.games[s.id])).join('')}</section>`).join('');
    const bracketHtml = rounds.length ? `<section class="cfp"><h2 class="sech">The playoff</h2><div class="bracket">${cols}</div></section>` : '';
    const newHere = S.me ? '' : '<p class="newhere">New here? <a href="welcome.html">How it works, in two minutes →</a></p>';
    return `<h1 class="vh">Bracket</h1>${installTip()}${newHere}${drawNote}${awayCard()}<div class="hcols"><div class="hmain">${rightNow()}${recentResults()}${yourDay()}${facts}</div><aside class="hside">${miniStandings()}</aside></div>${bowlsLeft ? bowlSection() + bracketHtml : bracketHtml + bowlSection()}${calLinks()}`;
  }

  // "While you were away": payouts that locked since this browser last looked, with your own wins first.
  // The set seen is saved per pool; the card stays for this visit until dismissed.
  const SEEN_KEY = 'sq-seen' + (TEST ? '-test' : '');
  const prevSeen = (() => { try { const v = JSON.parse(store.get(SEEN_KEY) || 'null'); return v && Array.isArray(v.keys) ? { at: v.at, keys: new Set(v.keys) } : null; } catch (e) { return null; } })();
  let awayOff = false;
  // 5.1: payouts count as seen only when Home has been drawn (with the card, if any) or the card is dismissed. Opening a
  // game link straight from a text no longer uses up the recap. A first-ever visit just records a starting point.
  const onHome = () => ((location.hash || '#/').split('/')[1] || '') === '';
  function noteSeen(force) {
    if (!S.payouts || REPLAY.on || !S.sq || !S.payouts.length) return;
    const first = !store.get(SEEN_KEY);
    if (!force && !first && !onHome()) return;
    try { store.set(SEEN_KEY, JSON.stringify({ at: Date.now(), keys: S.payouts.map(p => p.slot + '|' + p.moment) })); } catch (e) { /* ignore */ }
  }
  function awayCard() {
    if (awayOff || !prevSeen || REPLAY.on || !S.payouts) return '';
    const away = { list: S.payouts.filter(p => !prevSeen.keys.has(p.slot + '|' + p.moment)), since: prevSeen.at };
    if (!away.list.length) return '';
    const abbr = n => (team(n) || {}).abbr || n;
    const mine = S.me ? away.list.filter(p => p.owner === S.me) : [];
    const pts = mine.reduce((a, p) => a + p.points, 0);
    const line = p => { const g = S.games[p.slot]; return `<li>${pTag(p.owner)} <b class="mono">+${usd(p.points)}</b> <span class="muted">${esc(SHORT[p.moment])} · ${ah(g, `${esc(abbr(g.rowsName))} ${p.rows}`, `${esc(abbr(g.colsName))} ${p.cols}`).join(', ')}</span></li>`; };
    const top = away.list.slice().sort((a, b) => b.points - a.points).filter(p => !mine.includes(p)).slice(0, mine.length ? 3 : 5);
    const r = S.me && S.standings ? S.standings.rows.find(x => x.id === S.me) : null;
    const head = mine.length ? `You won <b class="mono">${usd(pts)}</b> while you were away.` : `${away.list.length} payout${away.list.length === 1 ? '' : 's'} locked while you were away.`;
    return `<section class="away"><div class="away-h"><span>Since ${esc(ago(away.since))} ago</span><button class="mini" data-act="away-off" aria-label="Dismiss">✕</button></div>
      <div class="away-big">${head}</div>${r ? `<div class="muted">You're ${r.rank === 1 ? '<b>in first</b>' : `<b>#${r.rank}</b>`} with ${usd(r.points)}.</div>` : ''}
      <ul>${mine.map(line).join('')}${top.map(line).join('')}</ul>${away.list.length > mine.length + top.length ? `<div class="muted small">and ${away.list.length - mine.length - top.length} more</div>` : ''}</section>`;
  }

  // "Add to Home Screen" tip: iPhone Safari gets instructions; Android Chrome gets an Install button.
  let installEvt = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; render(); });
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  function installTip() {
    if (standalone() || store.get('sq-tip-off')) return '';
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) && !/CriOS|FxiOS/.test(navigator.userAgent);
    if (installEvt) return `<div class="note installtip"><span>Put Squares on your home screen for one-tap scores.</span><span><button class="mini" data-act="install">Install</button><button class="mini" data-act="tip-off" aria-label="Dismiss">✕</button></span></div>`;
    if (ios) return `<div class="note installtip"><span>Put Squares on your home screen: tap Share <svg aria-hidden="true" width="14" height="17" viewBox="0 0 14 17" style="vertical-align:-3px"><path d="M7 1v10M3.5 4.5 7 1l3.5 3.5M4.5 7H2v9h10V7H9.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>, then <b>Add to Home Screen</b>.</span><button class="mini" data-act="tip-off" aria-label="Dismiss">✕</button></div>`;
    return '';
  }

  // Games that finished in the last 20 hours, newest first, with who took each payout: so an earlier game's result
  // stays on the home page while the next one is on.
  function recentResults() {
    const t = now(), abbr = n => (team(n) || {}).abbr || n;
    const done = Object.values(S.games).filter(g => g.final && g.ready && kick(g.slot) > t - 20 * 3600e3 && kick(g.slot) <= t)
      .sort((a, b) => kick(b.slot) - kick(a.slot));
    if (!done.length) return '';
    const row = g => { const f = g.final; return `<a class="rr" href="#/game/${g.slot.id}"><div class="rr-h"><b class="mono">${ah(g, `${esc(abbr(g.rowsName))} ${f[0]}`, `${esc(abbr(g.colsName))} ${f[1]}`).join(' · ')}</b><div class="muted small">Final · ${esc((g.slot.bowl || ROUND_NAME[g.slot.round]).replace(/\s*\(.*\)/, ''))}</div></div>${bowlWinners(g, true)}</a>`; };
    return `<section class="recent"><h2 class="sech">${done.length === 1 ? 'Just finished' : 'Recent results'}</h2>${done.map(row).join('')}</section>`;
  }
  // Who took each payout of a finished game, on one line.
  function bowlWinners(g, cash) {
    const ps = (S.payouts || []).filter(p => p.slot === g.slot.id);
    if (!ps.length) return '';
    return `<span class="bwin small">${C.MOMENTS.map(m => { const p = ps.find(x => x.moment === m); return p ? `<span class="bw1"><span class="muted">${esc(SHORT[m])}</span> <span class="pdot" style="--pc:${p.owner ? colorOf(p.owner) : 'transparent'}"></span>${esc(p.owner ? (p.owner === S.me ? 'You' : nameOf(p.owner)) : 'Slush')}${cash ? ` <span class="mono muted">${usd(p.points)}</span>` : ''}</span>` : ''; }).filter(Boolean).join('')}</span>`;
  }
  // Bowl season: one row per game, grouped by day; days already finished fold away.
  function bowlSection() {
    const bowls = S.bracket.slots.filter(s => s.round === 0).sort((a, b) => kick(a) - kick(b));
    if (!bowls.length) return '';
    const abbr = n => (team(n) || {}).abbr || n;
    const byDay = {};
    // Playoff games played during bowl season sit under their day too, so "what's on Friday" is one list.
    const lastBowl = bowls[bowls.length - 1].date;
    const cfpIn = S.bracket.slots.filter(s => s.round > 0 && s.date && s.date <= lastBowl);
    for (const s of bowls.concat(cfpIn).sort((a, b) => kick(a) - kick(b))) (byDay[s.date] = byDay[s.date] || []).push(s);
    const done = bowls.filter(s => S.games[s.id].final).length;
    let opened = 0;
    const days = Object.entries(byDay).map(([day, list]) => {
      const allFinal = list.every(s => S.games[s.id].final || S.games[s.id].cancelled); // a cancelled game is over too
      const showDay = !allFinal && (opened < 3 || list.some(s => S.games[s.id].live));
      if (showDay) opened++;
      const rows = list.map(s => {
        const g = S.games[s.id], sc = scoreOf(g);
        const st = g.final || g.live || g.cancelled ? gameLabel(g) : fmtET(kick(s), { hour: 'numeric', minute: '2-digit' });
        const side = i => { const n = i ? g.colsName : g.rowsName, w = g.winner === n; return `<span class="${w ? 'bw' : g.winner ? 'bl' : ''}"><i class="tdot" style="--tc:${tcolor(n)}"></i>${esc(n ? abbr(n) : 'TBD')}${sc ? ` <b class="mono">${sc[i]}</b>` : ''}</span>`; };
        let chip = '';
        if (g.live && g.next && S.sq && S.digits[s.id]) { const [r, c] = g.parsed.live, o = S.sq.owners[C.cellFor(S.digits[s.id], r, c)]; chip = `<span class="blead${o && o === S.me ? ' me' : ''}" title="Leading ${esc(C.MOMENT_LABEL[g.next])}">${esc(SHORT[g.next])}: ${o ? `<span class="pdot" style="--pc:${colorOf(o)}"></span>${esc(o === S.me ? 'You' : nameOf(o))}` : 'Slush'}</span>`; }
        return `<a class="brow${g.live ? ' live' : ''}" href="#/game/${s.id}"><span class="bt mono${g.live ? ' livetxt' : ''}">${esc(st)}</span><span class="bm">${ah(g, 0, 1).map(side).join(' <span class="muted">vs</span> ')}${chip}</span><span class="bb muted">${s.round ? `<b class="cfptag">CFP ${esc(ROUND_NAME[s.round])}</b> · ` : ''}${esc(s.bowl || ('at ' + (s.host || '')))} · ${esc(s.tv)}</span>${g.final ? bowlWinners(g) : ''}</a>`;
      }).join('');
      const label = fmtET(Date.parse(day + 'T12:00:00-05:00'), { weekday: 'short', month: 'short', day: 'numeric' });
      if (allFinal) return `<details class="bday"><summary>${esc(label)} · ${list.filter(s => S.games[s.id].final).length} final${(k => k ? `, ${k} cancelled` : '')(list.filter(s => !S.games[s.id].final).length)}</summary>${rows}</details>`;
      return showDay ? `<div class="bday"><h3>${esc(label)}</h3>${rows}</div>` : `<details class="bday later"><summary>${esc(label)} · ${list.length} game${list.length === 1 ? '' : 's'}</summary>${rows}</details>`;
    }).join('');
    return `<section class="bowls"><h2 class="sech">Bowl season</h2><p class="sub">${bowls.length} games, each paying Q1 ${money(S.pool.points[0][0])} · Half ${money(S.pool.points[0][1])} · Q3 ${money(S.pool.points[0][2])} · Final ${money(S.pool.points[0][3])} · ${done} final${cfpIn.length ? ' · playoff games are listed on their day too' : ''}</p>${days}</section>`;
  }

  function dlTime() { const s = S.pool.headcount_deadline || ''; return Date.parse(/T/.test(s) ? s : s + 'T12:00:00-05:00'); }
  function drawBanner() {
    if (S.randomness) return '';
    const t = C.drandTimeOf(S.pool.draw.round) * 1000;
    if (!S.players.length) return `<div class="note">${dlTime() > now() ? `Sign-ups close ${esc(fmtET(dlTime(), { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))} ET` : 'Sign-ups are closed'}, and the player list goes up before the lock. Squares and digits are drawn at the lock, ${esc(fmtET(t, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))} ET, from public drand round ${S.pool.draw.round}. <a href="#/rules">How the draw works</a></div>`;
    if (t > Date.now()) return `<div class="note"><b>The draw is in ${until(t)}.</b> Squares and digits come from public drand round ${S.pool.draw.round}, published ${esc(fmtET(t, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))} ET. Come back then to watch it. <a href="#/rules">How the draw works</a></div>`;
    return `<div class="note">Squares and digits are drawn from public drand round ${S.pool.draw.round}, published ${esc(fmtET(t, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))} ET${S.drawError ? ' — ' + esc(S.drawError) : ''}. <a href="#/rules">How the draw works</a></div>`;
  }

  // "Right now": the live game(s) and who leads the next payout, or else the next kickoff and your numbers for it.
  // Your numbers for the next game day: each of your squares gets its digit pair for each game, and the pregame odds
  // (betting line included when ESPN has one) say how good they are. Only games not yet started.
  // A plausible football score ending in each digit, for the worked example ("If Q1 ends UConn 7, FAU 10").
  const SCORE_FOR = (() => { const common = [0, 3, 7, 10, 14, 17, 13, 6, 21, 20, 24, 27, 28, 31, 35, 9, 16, 23, 12, 22, 19, 15, 11, 2, 4, 8, 5, 1], o = {}; for (const x of common) if (o[x % 10] == null) o[x % 10] = x; return o; })();
  const WHEN_ENDS = { Q1: 'Q1 ends', HALF: 'the half ends', Q3: 'Q3 ends', FINAL: 'the game ends' };
  // Release 4.1: the "you" strip above the grid (game page) or above the squares board (Me page): your squares in this
  // game (away digit first), one worked example on your likeliest square for the next open payout, and your best shot.
  // Chances come from gameOdds, so they match the Odds view exactly.
  function youStrip(g, id, opts = {}) {
    if (!g || !id || !S.sq || !g.ready || g.final || g.cancelled) return '';
    const d = S.digits[g.slot.id]; if (!d) return '';
    const owners = S.sq.owners, mine = owners.map((o, i) => o === id ? i : -1).filter(i => i >= 0);
    if (!mine.length) return '';
    const you = id === S.me, ab = n => (team(n) || {}).abbr || n;
    const [aw, hm] = ah(g, g.rowsName, g.colsName);
    const open = C.MOMENTS.filter(m => !g.moments[m]);
    let m = g.next && open.includes(g.next) ? g.next : open[0]; if (!m) return '';
    const od = S.odds.tables ? gameOdds(g) : null;
    const topOf = mm => od && od.by[mm] ? mine.slice().sort((a, b) => od.by[mm][b] - od.by[mm][a])[0] : mine[0];
    // Live, with under 1% on the next payout, the example would need a miracle (0:25 left, two scores): use your best later
    // payout instead, or no example at all when nothing reaches 1%.
    let far = false;
    if (g.live && od && od.by[m] && od.by[m][topOf(m)] < 0.01) {
      const alt = open.filter(mm => od.by[mm]).map(mm => ({ mm, v: od.by[mm][topOf(mm)] })).sort((a, b) => b.v - a.v)[0];
      if (alt && alt.v >= 0.01) m = alt.mm; else far = true;
    }
    const ex = topOf(m);
    const [ad, hd] = pairOf(g, d, ex).split('-').map(Number), pts = g.pts[C.MOMENTS.indexOf(m)];
    // During a game the example can't go backwards: the next score at or above the current one that ends in that digit.
    const cur = g.live && g.parsed ? ah(g, g.parsed.live[0], g.parsed.live[1]) : null;
    const exScore = (dig, k) => cur ? cur[k] + ((dig - cur[k] % 10 + 10) % 10) : SCORE_FOR[dig];
    const pairs = mine.map(i => ({ i, t: pairOf(g, d, i) })).sort((a, b) => a.t.localeCompare(b.t));
    let best = '';
    if (od) {
      const list = od.open.map(mm => ({ m: mm, p: od.by[mm].reduce((a, v, i) => a + (owners[i] === id ? v : 0), 0), pts: g.pts[C.MOMENTS.indexOf(mm)] }));
      const live = g.live && g.next && g.parsed ? owners[C.cellFor(d, g.parsed.live[0], g.parsed.live[1])] : null;
      best = bestShot(list, live === id ? g.next : null);
      if (!you) best = best.replace("You're leading", 'Leading');
    }
    const who = you ? '<span class="you-l">Your squares</span><span class="you-s">Yours</span>' : `${esc(nameOf(id))}'s`;
    const head = opts.title ? `<div class="you-t"><a href="#/game/${g.slot.id}"><b>${esc(opts.title)}</b></a></div>` : '';
    const chip = x => opts.title ? `<span class="you-p">${x.t}</span>` : `<button class="you-p" data-act="cell" data-i="${x.i}" aria-label="Show square ${x.t}">${x.t}</button>`;
    return `<div class="you">${head}<div class="you-sq">${who} <span class="mono">${pairs.map(chip).join('')}</span> <span class="muted">(${esc(ab(aw))} first)</span></div>${far ? '' : `<div class="you-ex">If ${esc(WHEN_ENDS[m])} <b>${esc(ab(aw))} ${exScore(ad, 0)}, ${esc(ab(hm))} ${exScore(hd, 1)}</b>, ${you ? 'you win' : 'they win'} ${money(pts)}.<span class="you-tail"> Any score ending in ${ad} and ${hd} counts.</span></div>`}${best ? `<div class="you-b">${best}</div>` : ''}</div>`;
  }
  function yourDay() {
    if (!S.me || !S.sq) return '';
    const owners = S.sq.owners, mine = owners.map((o, i) => o === S.me ? i : -1).filter(i => i >= 0);
    if (!mine.length) return '';
    const dayKey = t => fmtET(t, { year: 'numeric', month: 'numeric', day: 'numeric' });
    const up = Object.values(S.games).filter(g => !g.final && !g.live && !g.cancelled && kick(g.slot) > now() && g.ready && S.digits[g.slot.id]).sort((a, b) => kick(a.slot) - kick(b.slot));
    if (!up.length) return '';
    const day = dayKey(kick(up[0].slot)), games = up.filter(g => dayKey(kick(g.slot)) === day).slice(0, 5);
    const label = day === dayKey(now()) ? 'Your numbers today' : `Your numbers for ${fmtET(kick(up[0].slot), { weekday: 'long', month: 'short', day: 'numeric' })}`;
    if (!S.odds.tables) { if (!S.odds.loading) setTimeout(() => ensureTables().then(render), 0); return `<section class="yday"><h2>${esc(label)}</h2><p class="muted">Working out your odds…</p></section>`; }
    const abbr = n => (team(n) || {}).abbr || n;
    const rows = games.map(g => {
      const d = S.digits[g.slot.id], pcs = C.MOMENTS.map(m => pregameCells(g, m));
      if (pcs.some(x => !x)) return '';
      const pFin = pcs[3], rank = i => 1 + pFin.filter(v => v > pFin[i]).length;
      const best = mine.slice().sort((a, b) => pFin[b] - pFin[a])[0], rk = rank(best);
      const grade = rk <= 5 ? 'top 5' : rk <= 10 ? 'top 10' : rk <= 25 ? 'top quarter' : 'long shot';
      const pair = i => pairOf(g, d, i);
      const per = pcs.map(pc => mine.reduce((a, i) => a + pc[i], 0));
      return `<a class="yd-g" href="#/game/${g.slot.id}"><div class="yd-h"><b>${esc(matchup(g, abbr))}</b> <span class="muted">${esc(fmtET(kick(g.slot), { hour: 'numeric', minute: '2-digit' }))} · ${esc(g.slot.bowl || ROUND_NAME[g.slot.round])}</span></div>
        <div>Best square for the final: <b class="mono">${pair(best)}</b> · <span class="mono">${pct(pFin[best])}</span> · ${grade}</div>
        <div class="muted">All your squares: <span class="mono">${mine.map(pair).join('  ')}</span></div>
        <div>Chance: ${C.MOMENTS.map((m, k) => `${esc(SHORT[m])} <b class="mono">${pct(per[k])}</b>`).join(' · ')}</div></a>`; // no "best shot" line: it repeated a number from the line above
    }).join('');
    return rows ? `<section class="yday"><h2>${esc(label)}</h2>${rows}</section>` : '';
  }
  // Sparkline of your chance at the next payout. Built from the game's play-by-play (the same points as the game page's
  // Chart) so it covers the whole period; until that has loaded, from what this page has seen since it opened.
  const SPARK = {};
  function sparkSvg(vals, note, aria) {
    const W = 120, H = 28, mx = Math.max(.05, ...vals);
    const pts = vals.map((v, i) => `${(i * W / (vals.length - 1)).toFixed(1)},${(H - 2 - v / mx * (H - 4)).toFixed(1)}`).join(' ');
    const last = pts.split(' ').pop().split(',');
    return `<div class="rn-spark"><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="${esc(aria)}"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${last[0]}" cy="${last[1]}" r="3" fill="currentColor"/></svg><span class="muted small">${esc(note)}</span></div>`;
  }
  function spark(g, p, tag) {
    const id = g.slot.id, m = g.next, key = id + '|' + m + '|' + S.me;
    chLoad(g); // play-by-play, at most every 30 s; works out the chart points for this period in the background
    const sum = CH.sum[id], cache = CH.pts[id + m];
    if (sum && cache) {
      const vals = SquaresOdds.windowPoints(sum.tl, m, false).map(x => cache[chKey(x)]).filter(Boolean)
        .map(pr => pr.reduce((a, v, i) => a + (S.sq.owners[i] === S.me ? v : 0), 0));
      if (vals.length >= 3) { vals[vals.length - 1] = p; return sparkSvg(vals, 'your chance this quarter', `Your chance at ${C.MOMENT_LABEL[m]} through this period: from ${pct(vals[0])} to ${pct(p)}`); }
    }
    const a = SPARK[key] || (SPARK[key] = []);
    if (!a.length || a[a.length - 1].tag !== tag || Math.abs(a[a.length - 1].p - p) > 1e-4) a.push({ p, tag });
    if (a.length > 60) a.splice(0, a.length - 60);
    if (a.length < 3) return '';
    return sparkSvg(a.map(x => x.p), 'since you opened the page', `Your chance since you opened the page: from ${pct(a[0].p)} to ${pct(p)}`);
  }
  // 5.3: a touchdown whose try hasn't happened yet. What a miss, a made kick, a two-point conversion and the defense running it back each do
  // to the squares (display only; the payout itself still waits for the try, in core.parseEvent).
  function tryOutcomes(g) {
    if (!g || !g.live || !g.ev || !g.parsed || !S.sq) return null;
    const lp = ((g.ev.competitions || [])[0] || {}).situation; const play = lp && lp.lastPlay;
    if (!C.patPending(play)) return null;
    const sc = C.patScorer(play); if (!sc) return null;
    const comp = g.ev.competitions[0], other = (comp.competitors || []).find(x => String(x.team.id) !== sc.id);
    const scorer = sc.flip && other ? String(other.team.id) : sc.id;
    const rowsScored = String(g.rowsId) === scorer, d = S.digits[g.slot.id]; if (!d) return null;
    const [r, c] = g.parsed.live, owners = S.sq.owners;
    const team1 = rowsScored ? g.rowsName : g.colsName, def = rowsScored ? g.colsName : g.rowsName;
    // A blocked kick, fumble or interception on the try that the defense returns is 2 for the defense (Virginia Tech, Dec 28).
    return { team: team1, def, list: [['missed', 0, 0], ['kick', 1, 0], ['two-point try', 2, 0], ['returned', 0, 2]].map(([lab, k, kd]) => { const rr = r + (rowsScored ? k : kd), cc = c + (rowsScored ? kd : k), cell = C.cellFor(d, rr, cc); return { lab, k, cell, owner: owners[cell], score: ah(g, rr, cc) }; }) };
  }
  function tryHtml(g) {
    const t = tryOutcomes(g); if (!t) return '';
    const ab = n => (team(n) || {}).abbr || n;
    const m = g.next ? ` for ${esc(lc1(C.MOMENT_LABEL[g.next]))}` : '';
    return `<div class="tries"><div class="tries-h">Touchdown ${esc(ab(t.team))}. The try decides who leads${m}:</div>${t.list.map(x => `<div class="try${x.owner === S.me && S.me ? ' mine' : ''}"><span class="try-l">${x.lab === 'missed' ? 'Miss' : x.lab === 'kick' ? 'Kick good' : x.lab === 'returned' ? `${esc(ab(t.def))} returns it` : 'Two-point good'}</span> <span class="mono">${x.score.join('-')}</span> → <span class="mono">${dg(g.slot.id, x.cell)}</span> ${pTag(x.owner)}${x.owner === S.me && S.me ? ' <b>(you)</b>' : ''}</div>`).join('')}</div>`;
  }
  function rightNow() {
    const games = Object.values(S.games), owners = S.sq ? S.sq.owners : null;
    const abbr = n => (team(n) || {}).abbr || n;
    const byKick = games.slice().sort((a, b) => kick(a.slot) - kick(b.slot));
    let last = null;
    // Latest by when each payout was probably decided, not by kickoff (audit #23: a noon final at 3:45 came after a 3:00
    // game's Q1). The site doesn't keep lock times, so this uses typical game pace: Q1 ~50 min in, half ~95, Q3 ~140, final ~200.
    const AT = { Q1: 50, HALF: 95, Q3: 140, FINAL: 200 }, at = (g, p) => kick(g.slot) + AT[p.moment] * 60e3;
    for (const g of byKick) for (const p of g.payouts) if (!last || at(g, p) >= at(last.g, last.p)) last = { p, g };
    const lastLine = last ? `<div class="rn-last">Last payout: ${pTag(last.p.owner)} <b class="mono">+${usd(last.p.points)}</b> <span class="muted">· ${esc(SHORT[last.p.moment])}, ${ah(last.g, `${esc(abbr(last.g.rowsName))} ${last.p.rows}`, `${esc(abbr(last.g.colsName))} ${last.p.cols}`).join(', ')}</span></div>` : '';
    const hue = colorsOn(), live = hue ? orderLive(byKick.filter(g => g.live && g.parsed)) : byKick.filter(g => g.live);
    if (live.length && S.me && !S.odds.tables && !S.odds.loading) setTimeout(() => ensureTables().then(render), 0);
    if (live.length) return (hue ? liveSummary(live) : '') + live.map((g, gi) => {
      const gold = hue ? goldOf(g) : '';
      const [r, c] = g.parsed.live, d = S.digits[g.slot.id];
      let lead = '', me = '';
      if (owners && d && g.next) {
        const cell = C.cellFor(d, r, c), o = owners[cell];
        const pts = g.pts[C.MOMENTS.indexOf(g.next)];
        lead = `<div>Up next: <b>${esc(C.MOMENT_LABEL[g.next])}</b>, ${money(pts)}. Leading: <span class="mono">${dg(g.slot.id, cell)}</span> ${pTag(o)}</div>`;
        if (S.me) {
          if (gold) me = `<div class="rn-me win">Your square is winning ${money(pts)}</div>`;
          else if (o === S.me) me = `<div class="rn-me">${hue ? 'That\'s you, once the extra point is settled.' : 'That\'s you. Hold on.'}</div>`;
          else {
            const mine = C.nextScoreChips(d, owners, r, c).filter(x => x.owner === S.me).map(x => `${esc(abbr(x.side === 'rows' ? g.rowsName : g.colsName))} scores ${x.delta}${SCORE_HOW[x.delta] ? ` (${SCORE_HOW[x.delta]})` : ''}`);
            me = `<div class="rn-me">${mine.length ? `You take the lead if <b>${mine.join('</b> or <b>')}</b>` : 'None of your squares is one score away.'}</div>`;
          }
          const od = S.odds.tables ? gameOdds(g) : null;
          if (od && od.by[g.next]) {
            const cells = owners.map((o, i) => o === S.me ? i : -1).filter(i => i >= 0);
            const pNext = cells.reduce((a, i) => a + od.by[g.next][i], 0);
            const rest = C.MOMENTS.map((m, k) => od.by[m] ? { m, p: cells.reduce((x, i) => x + od.by[m][i], 0), pts: g.pts[k] } : null).filter(Boolean);
            me += `<div class="rn-odds">Your chance at ${esc(lc1(C.MOMENT_LABEL[g.next]))}: <b class="mono">${pct(pNext)}</b>${o === S.me ? '' : ` · ${bestShot(rest)}`}</div>${spark(g, pNext, `${r}-${c}`) || '<div class="rn-spark" aria-hidden="true"></div>'}`;
            const sw = chSwing(g); if (sw) me += sw;
          } else me += '<div class="rn-odds muted">Working out your chances…</div><div class="rn-spark" aria-hidden="true"></div>'; // same height as the real lines, so nothing jumps when they arrive
        }
      }
      if (hue) return `<a class="rn live hue${gold ? ' yours' : ''}${gold === 'likely' ? ' likely' : ''}" href="#/game/${g.slot.id}">${stripHtml(g, 'big')}<div class="rn-b">${staleNote(g)}${tryHtml(g)}${lead}${me}${gi === live.length - 1 ? lastLine : ''}</div></a>${sweatBtn(g)}`;
      return `<a class="rn live" href="#/game/${g.slot.id}"><div class="rn-k"><span class="dot"></span>Right now</div>
        <div class="rn-score mono">${ah(g, `${esc(abbr(g.rowsName))} ${r}`, `${esc(abbr(g.colsName))} ${c}`).join(' · ')} <span class="livetxt">${esc(C.liveLabel(g.parsed))}</span></div>${staleNote(g)}${tryHtml(g)}${lead}${me}${lastLine}</a>${sweatBtn(g)}`;
    }).join('');
    const nx = byKick.find(g => !g.final && !g.cancelled && kick(g.slot) > now() - 5 * 3600e3) || byKick.find(g => !g.final && !g.cancelled);
    if (!nx) {
      // No "Final standings" until every payout of every game is settled or cancelled (audit #3).
      if (byKick.some(g => !g.cancelled && C.MOMENTS.some(m => !g.moments[m]))) return '';
      const top = S.standings && S.standings.rows[0];
      const ch = C.champions(S.standings && S.standings.rows), list = ids => ids.map(id => esc(nameOf(id))).join(ids.length > 2 ? ', ' : ' and ').replace(/, ([^,]*)$/, ', and $1');
      const line = !top || !ch.ids.length ? '' : ch.ids.length > 1 ? `${list(ch.ids)} share the title with ${usd(ch.points)} each` : `${list(ch.ids)} wins with ${usd(ch.points)}${ch.tiebreak ? ` (on ${ch.tiebreak})` : ''}`;
      return line ? `<div class="rn"><div class="rn-k">Final standings</div><div class="rn-score">${line}</div>${lastLine}</div>` : '';
    }
    const s = nx.slot, started = kick(s) <= now();
    let nums = '';
    if (owners && S.digits[s.id] && nx.ready) {
      if (S.me && !started) nums = '';
      else if (S.me) {
        const d = S.digits[s.id];
        const pairs = owners.map((o, i) => o === S.me ? pairOf(nx, d, i) : null).filter(Boolean);
        nums = `<div class="rn-me">Your numbers (${esc(matchup(nx, abbr))}): <span class="mono">${pairs.join('  ')}</span></div>`;
      }
      else nums = '<div class="rn-me muted">Pick your name under "This is me" to see your numbers.</div>';
    }
    return `<a class="rn" href="#/game/${s.id}"><div class="rn-k">${started ? (nx.parsed ? 'Kickoff' : 'Underway') : 'Next up'}</div>
      <div class="rn-score">${(([a, h]) => s.host ? `${esc(a)} at ${esc(h)}` : `${esc(a)} vs ${esc(h)}`)(ah(nx, nx.labels[0], nx.labels[1]))}</div>
      <div class="muted">${esc(s.bowl || ROUND_NAME[s.round])} · ${esc(when(s))} · ${esc(s.tv)}${started ? '' : ` · <b class="mono">in ${until(kick(s))}</b>`}</div>${started && !nx.parsed ? '<div class="muted">Waiting for the score from ESPN.</div>' : ''}${nums}${lastLine}</a>`;
  }

  // Calendar links. Apple: webcal subscribe. Google: its own subscribe page (cid=webcal://...) for all games,
  // or a prefilled single event (action=TEMPLATE), which works in the Google Calendar app on phones too.
  function calLinks(slotId) {
    const base = 'https://peytoned21.github.io/playoff-squares/';
    const file = `calendar/${slotId || 'all'}.ics`;
    const webcal = (base + file).replace(/^https:/, 'webcal:');
    const gsub = 'https://calendar.google.com/calendar/render?cid=' + webcal;
    if (slotId) {
      const g = S.games[slotId], s = g.slot;
      const st = new Date(kick(s)), en = new Date(kick(s) + 3.5 * 3600e3);
      const f = d => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
      const [aw, hm] = ah(g, g.labels[0], g.labels[1]); // away first, like every score on the site
      const title = s.host ? `${aw} at ${hm}` : `${(s.bowl || '').replace(/\s*\(.*\)/, '')}: ${aw} vs ${hm}`;
      const gev = 'https://calendar.google.com/calendar/render?action=TEMPLATE&text=' + encodeURIComponent('🏈 ' + title)
        + '&dates=' + f(st) + '/' + f(en) + '&details=' + encodeURIComponent(`${ROUND_NAME[s.round]} on ${s.tv}. Your squares: ${base}#/game/${slotId}`)
        + '&location=' + encodeURIComponent(s.venue || (s.host ? 'at ' + s.host : s.bowl || ''));
      return `<p class="calrow"><a class="btn ghost" href="${file}">Add to Apple Calendar</a> <a class="btn ghost" href="${gev}" target="_blank" rel="noopener">Add to Google Calendar</a></p>`;
    }
    return `<section class="cal"><h2>Calendar</h2><p class="sub">${S.bracket.slots.length === 1 ? 'The game' : `All ${S.bracket.slots.length} games`} with a 30-minute heads-up. Subscribing keeps later rounds up to date as matchups are set.</p>
      <p class="calrow"><a class="btn" href="${webcal}">iPhone / Apple Calendar</a> <a class="btn" href="${gsub}" target="_blank" rel="noopener">Google Calendar</a> <a class="btn ghost" href="${file}">Download .ics</a></p>
      <details><summary>Google Calendar didn't work?</summary><p>On a computer, open <a href="https://calendar.google.com" target="_blank" rel="noopener">calendar.google.com</a>, click <b>+</b> next to "Other calendars", choose <b>From URL</b>, and paste:</p><p class="mono verify">${base}${file}</p><p>It then shows up in the Google Calendar app on your phone. Google refreshes subscribed calendars only every several hours, so new matchups can take up to a day to appear. Each game page also has a one-tap "Add to Google Calendar".</p></details></section>`;
  }

  function miniStandings() {
    if (!S.standings || !(S.payouts || []).length) return '';
    const rows = S.standings.rows.filter(r => r.points).slice(0, 5);
    const meR = S.me && !rows.some(r => r.id === S.me) ? S.standings.rows.find(r => r.id === S.me) : null;
    if (meR) rows.push(meR);
    return `<section class="mini-st"><h2>Standings</h2>${standTable(rows, true)}<a class="more" href="#/standings">Full standings →</a></section>`;
  }

  function standTable(rows, compact) {
    const lead = S.standings.rows[0] ? S.standings.rows[0].points : 0;
    const rk = [0, 1, 2, 3, 4].filter(k => S.bracket.slots.some(s => s.round === k) && (k === 0 || S.standings.rows.some(r => r.byRound[k]))); // playoff rounds appear once someone scores in them
    const head = compact ? `<tr><th>#</th><th>Player</th><th>Won</th></tr>`
      : `<tr><th>#</th><th>Player</th><th>Won</th>${rk.map(k => `<th>${RCOL[k]}</th>`).join('')}<th>Wins</th><th>Final wins</th><th>Best game</th><th>Behind</th><th class="tgl"></th></tr>`;
    const body = rows.map(r => {
      const out = r.points + S.remaining < lead;
      const cls = (r.id === S.me ? ' me' : '') + (r.id === S.hl ? ' hl' : '') + (!compact && S.ui.more[r.id] ? ' more' : '');
      const mv = S.move[r.id] && r.points ? `<span class="mv ${S.move[r.id] > 0 ? 'up' : 'down'}" title="${S.move[r.id] > 0 ? 'Up' : 'Down'} ${Math.abs(S.move[r.id])} since the last game">${S.move[r.id] > 0 ? '▲' : '▼'}${Math.abs(S.move[r.id])}</span>` : '';
      const nm = `<a class="pname" href="#/me/${encodeURIComponent(r.id)}"><span class="pdot" style="--pc:${colorOf(r.id)}"></span>${esc(nameOf(r.id))}${r.id === S.me ? ' (you)' : ''}</a>`;
      if (compact) return `<tr class="${cls}" data-id="${esc(r.id)}" data-pts="${r.points}"><td data-l="#" class="mono">${placeOf(r)}${mv}</td><td data-l="Player">${nm}</td><td data-l="Won" class="mono b pts">${usd(r.points)}</td></tr>`;
      return `<tr class="${cls}" data-id="${esc(r.id)}" data-pts="${r.points}"><td data-l="Rank" class="mono">${placeOf(r)}${mv}</td><td data-l="Player">${nm}</td><td data-l="Won" class="mono b pts">${usd(r.points)}</td>${rk.map(k => `<td data-l="${RCOL[k]}" class="mono">${r.byRound[k] ? money(r.byRound[k]) : '—'}</td>`).join('')}<td data-l="Wins" class="mono">${r.wins}</td><td data-l="Final wins" class="mono">${r.finalWins}</td><td data-l="Best game" class="mono">${r.best ? money(r.best) : '—'}</td><td data-l="Behind" class="mono">${lead - r.points ? (out ? `${money(lead - r.points)} (out)` : money(lead - r.points)) : '—'}</td><td class="tgl" data-l="More"><button data-act="row-more" data-id="${esc(r.id)}" aria-expanded="${!!S.ui.more[r.id]}" aria-label="${esc(nameOf(r.id))}: wins, rounds and gap"></button></td></tr>`;
    }).join('');
    return `<table class="st${compact ? ' compact' : ''}"><thead>${head}</thead><tbody>${body}</tbody></table>`;
  }

  function viewStandings() {
    if (!S.standings) return `<h1>Standings</h1>${drawBanner() || '<p class="note">No players yet.</p>'}`;
    if (!(S.payouts || []).length) {
      const first = S.bracket.slots.slice().sort((a, b) => kick(a) - kick(b))[0];
      const roster = S.standings.rows.slice().sort((a, b) => nameOf(a.id).localeCompare(nameOf(b.id))).map(r => `<li><a class="pname" href="#/me/${encodeURIComponent(r.id)}"><span class="pdot" style="--pc:${colorOf(r.id)}"></span>${esc(nameOf(r.id))}${r.id === S.me ? ' (you)' : ''}</a></li>`).join('');
      return `<h1>Standings</h1><p class="note">Everyone starts at 0. The first payout locks at the end of the first quarter of the ${esc(first.bowl || ROUND_NAME[first.round])}, ${esc(when(first))}.</p><h2>${S.standings.rows.length} players</h2><ul class="roster">${roster}</ul>${board()}`;
    }
    const tk = C.slushTickets(S.standings.rows, S.pool.slush_cup.weighting);
    const tkMap = Object.fromEntries(tk.map(x => [x.id, x.tickets]));
    const totalT = tk.reduce((a, x) => a + x.tickets, 0);
    const mine = S.me && tkMap[S.me] ? ` You hold ${tkMap[S.me]} of ${totalT} tickets.` : '';
    return `<h1>Standings</h1><p class="prow"><button class="btn ghost" data-act="share-standings">Share standings</button>${S.me && S.standings.rows.some(r => r.id === S.me) ? ' <button class="btn" data-act="jump-me">Jump to my row</button>' : ''}</p><p class="sub">${money(S.remaining)} of the ${money(allPts())} pot still in play.${S.moveSlot && Object.keys(S.move).length ? ` Arrows: last game (${esc(matchup(S.games[S.moveSlot], n => (team(n) || {}).abbr || n))}).` : ''}</p>${(() => { const has = S.standings.rows.filter(r => r.points || r.id === S.me), zero = S.standings.rows.filter(r => !r.points && r.id !== S.me); return zero.length > 5 ? standTable(has, false) + `<details class="zeros"><summary>${zero.length} players with nothing won yet</summary>${standTable(zero, false)}</details>` : standTable(S.standings.rows, false); })()}
      ${outlookHtml()}
      ${mostRobbed()}
      ${board()}
      ${!(S.sq && S.sq.blanks) && !S.standings.slush ? '' : `<section class="slush"><h2>Slush Cup</h2><p><b class="mono">${usd(S.standings.slush)}</b> has landed on blank squares so far. After the title game the pot is raffled as a side prize; it does not change the standings. Tickets: ${S.pool.slush_cup.weighting === 'points' ? 'one base ticket plus one per point' : 'one per place from the top, so last place holds the most'}.${mine}</p>${slushResult()}</section>`}`;
  }
  // Near misses: every payout someone had a real chance at and didn't win, from each locked game's play-by-play odds
  // (results.json "peaks", written each morning with The Last Digit). Biggest chance first. Shared by the closest calls
  // on player pages and Most robbed on Standings, so the two always agree.
  // A stored 100% that lost is a play-by-play clock glitch at the end of a quarter (B03 half, B08 Q3), not a near miss: skipped.
  const SURE = 0.995;
  function nearMisses() {
    const calls = [];
    for (const [slot, r] of Object.entries(S.results || {})) {
      const g = S.games[slot]; if (!g || !r || !r.peaks) continue;
      C.MOMENTS.forEach((m, mi) => {
        const pay = g.payouts.find(x => x.moment === m); if (!pay) return;
        for (const [id, p, q, clock, sc] of (r.peaks[m] || [])) if (pay.owner !== id && p < SURE) calls.push({ id, g, m, p, q, clock, sc, pay, pts: g.pts[mi] });
      });
    }
    return calls.sort((a, b) => b.p - a.p);
  }
  const closestList = id => nearMisses().filter(c => c.id === id);
  // Most robbed (Standings): payouts someone was favored to win (better than even at some point) and lost.
  // Robberies rank by chance x prize; people rank by how many, then by the money that got away.
  const ROBBED = 0.5, MR_TOP = 5, MR_WHO = 3;
  function robbed() {
    const list = nearMisses().filter(c => c.p > ROBBED && S.players.some(p => p.id === c.id));
    const by = {}; for (const c of list) { const r = by[c.id] = by[c.id] || { id: c.id, n: 0, pts: 0 }; r.n++; r.pts += c.pts; }
    return { top: list.slice().sort((a, b) => b.p * b.pts - a.p * a.pts || b.p - a.p), who: Object.values(by).sort((a, b) => b.n - a.n || b.pts - a.pts || nameOf(a.id).localeCompare(nameOf(b.id))) };
  }
  function mostRobbed() {
    const R = robbed(); if (!R.top.length) return '';
    const ab = n => (team(n) || {}).abbr || n, all = !!S.ui.mrAll;
    const what = { Q1: 'Q1', HALF: 'half', Q3: 'Q3', FINAL: 'final' };
    const li = (c, i) => `<li${c.id === S.me ? ' class="me"' : ''}><b class="mono mr-p">${pct(c.p)}</b><span>${pTag(c.id)} <span class="mr-for">for <b class="mono">${money(c.pts)}</b></span><small><a href="#/game/${c.g.slot.id}">${esc(matchup(c.g, ab))} ${what[c.m]}</a>${c.q ? ` · ${c.q > 4 ? 'OT' : 'Q' + c.q} ${esc(c.clock || '')}` : ''} · ${c.pay.owner ? `${esc(nameOf(c.pay.owner))} got it` : 'landed on a blank square'}</small></span></li>`;
    const mine = R.who.findIndex(r => r.id === S.me);
    const shown = all ? R.who : R.who.filter((r, i) => i < MR_WHO || i === mine);
    const row = r => `<li${r.id === S.me ? ' class="me"' : ''}><span>${pTag(r.id)}${r.id === S.me ? ' (you)' : ''}</span><b class="mono">${r.n}</b><span class="mono mr-d">${money(r.pts)}</span></li>`;
    return `<section class="robbed" id="robbed"><h2>Most robbed</h2><p class="sub">Payouts people were favored to win, then lost. The % is their best chance along the way; bigger prizes rank higher.</p>
      <div class="mr-g"><div><h3>Biggest robberies</h3><ol class="mr-top">${R.top.slice(0, MR_TOP).map(li).join('')}</ol></div>
      <div><h3>Robbed most often</h3><ul class="mr-who"><li class="mr-hd" aria-hidden="true"><span></span><span>Times</span><span>Got away</span></li>${shown.map(row).join('')}</ul>${R.who.length > shown.length || all ? `<button class="btn ghost" data-act="mr-all" aria-expanded="${all}">${all ? 'Show fewer' : `Show all ${R.who.length}`}</button>` : ''}</div></div>
      <p class="muted small">Finished games only. Updates each morning.</p></section>`;
  }
  // 5.2: a player with no wins yet sees their next chance first, then their closest call. Dismissible, per player.
  // 5.2, reworked Dec 17 after Peyton's phone check: for a player with no wins yet, ONE card at the top: the next game's
  // "you" strip (squares, worked example, best shot), then the closest call so far. Replaces the separate strip and the
  // row of zero tiles, so nothing on the page says the same thing twice.
  function nextGameFor() {
    return Object.values(S.games).filter(x => x.ready && !x.final && !x.cancelled && S.digits[x.slot.id] && (x.live || kick(x.slot) > now() - 5 * 3600e3)).sort((a, b) => (b.live - a.live) || kick(a.slot) - kick(b.slot))[0];
  }
  function nextTitle(g) { const abbr = n => (team(n) || {}).abbr || n; return `${g.live ? 'Live now' : 'Next'}: ${matchup(g, abbr)} · ${g.live ? (g.parsed ? C.liveLabel(g.parsed) : 'live') : fmtET(kick(g.slot), { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`; }
  function winlessCard(id, st) {
    if (!st || st.wins || !S.payouts.length) return '';
    const me = id === S.me, ab = n => (team(n) || {}).abbr || n;
    const nx = nextGameFor(), strip = nx ? youStrip(nx, id, { title: nextTitle(nx) }) : '';
    const c = store.get('sq-winless-off-' + id) ? null : closestList(id)[0];
    const close = c && c.p >= 0.05 ? `<div class="wl-close"><b>Closest call so far:</b> ${pct(c.p)} for the ${({ Q1: 'Q1 payout', HALF: 'halftime payout', Q3: 'Q3 payout', FINAL: 'final' })[c.m]} of <a href="#/game/${c.g.slot.id}">${esc(matchup(c.g, ab))}</a>${c.q ? ` at ${c.q > 4 ? 'OT' : 'Q' + c.q} ${esc(c.clock || '')}` : ''}${c.pay ? `, which went to ${esc(nameOf(c.pay.owner))}` : ''}. <button class="linkish" data-act="winless-off" data-id="${esc(id)}">Hide</button></div>` : '';
    if (!strip && !close) return '';
    return `<section class="winless"><div class="wl-h">${me ? 'No wins yet' : `${esc(nameOf(id))} hasn't won yet`}</div>${strip}${close}</section>`;
  }
  function closestCalls(id) {
    if (!Object.entries(S.results || {}).some(([slot, r]) => S.games[slot] && r && r.peaks)) return '';
    const calls = closestList(id);
    const ab = n => (team(n) || {}).abbr || n;
    const me = id === S.me, who = me ? 'You' : esc(nameOf(id));
    if (!calls.length || calls[0].p < 0.05) return `<h2>${me ? 'Your closest calls' : 'Closest calls'}</h2><p class="sub">No near-misses yet: ${who} never got above 5% on a payout ${me ? 'you' : 'they'} didn't win.</p>`;
    const li = c => `<li><b class="mono cc-p">${pct(c.p)}</b><span>for the ${({ Q1: 'Q1 payout', HALF: 'halftime payout', Q3: 'Q3 payout', FINAL: 'final' })[c.m]} of <a href="#/game/${c.g.slot.id}">${esc(matchup(c.g, ab))}</a>${c.q ? ` at ${c.q > 4 ? 'OT' : 'Q' + c.q} ${esc(c.clock || '')}` : ''}${c.sc ? `, <span class="mono">${c.sc.join('-')}</span>` : ''}. ${c.pay && c.pay.owner ? `Went to ${pTag(c.pay.owner)} (${money(c.pts)}).` : ''}</span></li>`;
    return `<h2>${me ? 'Your closest calls' : 'Closest calls'}</h2><ul class="ccalls">${calls.slice(0, 3).map(li).join('')}</ul>`;
  }

  // ---- Phone alerts (tools/alerts/README.md) ----
  // pool.json "alerts": "open" shows this to everyone; anything else shows it only to TESTERS (in the Home Screen app, which
  // never sees link flags) or with ?alerts=1; "off" hides it. Signing up sends the phone's push address, encrypted so only
  // our sender can read it, to a mailbox the sender empties. It's re-sent now and then when the site is opened, so none is lost.
  const TESTERS = ['peyton', 'casey'];
  const AL = { flag: Q.get('alerts') === '1', looked: false, on: false, st: '', busy: false,
    key: 'BFFAkJRuqWHk-Y72xTTvLa_BR-lZUrrUcjAp4owSd7AD1u7hrQoC3C5axfQAyt9Nyqyx9RKq4QiH9i44p1IAo2s', box: 'BOTndD2j2kYRzidLjRZxqkCfLuhtcTBgLxwaHFcrxrw8EJ5lTqk7MWuy9YWVSq3RTJT_jvSiluRG0dj79HLZqc4' }; // the mailbox address is pool.json alerts_box
  const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isApp = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const canPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const alertsFor = id => !TEST && S.pool.alerts !== 'off' && (S.pool.alerts === 'open' || AL.flag || (isApp() && TESTERS.includes(id)));
  function alertsCard(id) {
    if (!id || id !== S.me || !S.remaining || !alertsFor(id)) return '';
    const box = (h, b) => `<section class="alerts" aria-live="polite"><h2>Know when to tune in</h2><p>${h}</p>${b || ''}${AL.st ? `<p class="hint">${esc(AL.st)}</p>` : ''}</section>`;
    const pitch = 'Get an alert when you have a real shot at a payout: your chance, what to root for and where to watch. Then whether you won.';
    alertsLook();
    if (AL.on) return box(`<b>Alerts are on for ${esc(nameOf(id))}.</b> You'll hear from us when you reach a 25% chance at a payout.`, '<button class="btn ghost" data-act="al-off">Turn off</button>');
    if (isIOS() && !isApp()) return box(pitch, '<p><b>On an iPhone, add Squares to your Home Screen first:</b></p><ol><li>In Safari or Chrome, tap <b>Share</b> (it may be behind the <b>•••</b> button), then <b>Add to Home Screen</b>.</li><li>Open Squares from the new icon, pick your name and come back to <b>Me</b>.</li></ol>');
    if (!canPush()) return box('This browser can\'t show alerts. Try Chrome, or the Home Screen app on an iPhone.');
    if (Notification.permission === 'denied') return box('Notifications are blocked for Squares. Turn them on in your phone\'s settings, then come back here.');
    return box(pitch, `<button class="btn" data-act="al-on"${AL.busy ? ' disabled' : ''}>${AL.busy ? 'Turning on…' : 'Turn on alerts'}</button>`);
  }
  const b64u = u8 => btoa(String.fromCharCode(...new Uint8Array(u8))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64u = t => Uint8Array.from(atob(t.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  async function alertsPost(d) {  // seal it (one-time key + ours, AES-GCM), then drop it in the mailbox
    const su = crypto.subtle, EC = { name: 'ECDH', namedCurve: 'P-256' }, me = await su.generateKey(EC, true, ['deriveBits']), iv = crypto.getRandomValues(new Uint8Array(12));
    const bits = await su.deriveBits({ name: 'ECDH', public: await su.importKey('raw', unb64u(AL.box), EC, false, []) }, me.privateKey, 256);
    const k = await su.importKey('raw', await su.digest('SHA-256', bits), 'AES-GCM', false, ['encrypt']);
    const c = await su.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode(JSON.stringify({ ...d, at: Date.now() })));
    const r = await fetch(S.pool.alerts_box, { method: 'POST', body: JSON.stringify({ e: b64u(await su.exportKey('raw', me.publicKey)), i: b64u(iv), c: b64u(c) }) });
    if (!r.ok || (await r.text()).trim() !== 'ok') throw new Error('mailbox');
  }
  async function alertsJoin(sub) { if (!S.pool.alerts_box) return; await alertsPost({ player: S.me, sub }); store.set('sq-al', JSON.stringify([S.me, Date.now()])); }
  async function alertsLook() {  // already on? Check in every 6 hours, or right away if this phone's name changed. Runs once per opening.
    if (AL.looked || !S.me || !canPush() || !alertsFor(S.me)) return; AL.looked = true;
    try {
      const reg = await navigator.serviceWorker.getRegistration(), sub = reg && await reg.pushManager.getSubscription(); if (!sub || Notification.permission !== 'granted') return;
      AL.on = true; render(); let l = []; try { l = JSON.parse(store.get('sq-al')) || []; } catch (e) { /* first check-in */ }
      if (S.me && (l[0] !== S.me || Date.now() - l[1] > 6 * 3600e3)) await alertsJoin(sub);
    } catch (e) { AL.st = 'Couldn\'t confirm your sign-up just now. Reopen Squares to try again.'; render(); }
  }
  async function alertsOn() {
    if (AL.busy) return; AL.busy = true; AL.st = '';
    try {
      const ask = Notification.requestPermission(); render();
      if (await ask !== 'granted') AL.st = 'Alerts are still off.';
      else {
        const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.getSubscription() || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: unb64u(AL.key) });
        await alertsJoin(sub); AL.on = true; AL.st = 'You\'ll get a "You\'re all set" notification: within a few minutes during games, later if nothing is on.';
      }
    } catch (e) { AL.st = 'That didn\'t work. Check your connection and try again.'; }
    AL.busy = false; render();
  }
  async function alertsOff() {
    try {
      const reg = await navigator.serviceWorker.getRegistration(), sub = reg && await reg.pushManager.getSubscription();
      if (sub) { const j = sub.toJSON ? sub.toJSON() : sub; await sub.unsubscribe(); alertsPost({ off: true, sub: j }).catch(() => {}); }
      store.set('sq-al', ''); AL.on = false; AL.st = 'Alerts are off on this phone.';
    } catch (e) { AL.st = 'That didn\'t work. Try again.'; }
    render();
  }

  // My Tournament: one page per player, shareable as #/me/<id>.
  function viewPlayer(id) {
    const p = player(id);
    if (!p) return S.players.length ? `<h1>My Tournament</h1><p class="note">Pick your name under "This is me", or open someone from the <a href="#/standings">standings</a>.</p>` : `<h1>My Tournament</h1>${drawBanner() || ''}`;
    // (Visiting someone's page used to switch on "highlight them everywhere" silently, and re-armed it on every
    // refresh, so Clear seemed not to work. Highlighting is now only ever turned on by a tap.)
    const head = `${id === S.me ? '' : '<p class="back"><a href="#/standings">← Standings</a></p>'}<h1 class="ptitle"><span class="pdot big" style="--pc:${colorOf(id)}"></span>${esc(p.name)}${id === S.me ? ' <span class="muted">(you)</span>' : ''}</h1>`;
    const share = `<p class="prow"><button class="btn" data-act="share" data-id="${esc(id)}">Share this page</button>${id !== S.me ? ` <button class="btn ghost" data-act="hl" data-id="${esc(id)}" aria-pressed="${S.hl === id}">${S.hl === id ? 'Stop highlighting' : `Highlight ${esc(p.name)} on every grid`}</button>` : ''}${!S.me ? ` <button class="btn ghost" data-act="set-me" data-id="${esc(id)}">This is me</button>` : ''}</p>`; // only before anyone's picked: one tap on someone else's page used to switch who you are (Dec 17)
    if (!S.sq) return head + (drawBanner() || '') + share;
    const st = S.standings.rows.find(r => r.id === id), lead = S.standings.rows[0].points, n = S.standings.rows.length;
    const myPay = S.payouts.filter(x => x.owner === id);
    const mine = S.sq.owners.map((o, i) => o === id ? i : -1).filter(i => i >= 0);
    const gap = lead - st.points;
    const ord = k => k + (['th', 'st', 'nd', 'rd'][(k % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][k % 100] || 'th');
    const tied = S.standings.rows.filter(r => r.rank === st.rank).length > 1;
    const status = !S.payouts.length ? 'No games played yet.'
      : !S.remaining ? `Finished ${tied ? 'tied for ' : ''}${ord(st.rank)} of ${n}${st.rank === 1 ? '. Champion!' : '.'}`
      : st.rank === 1 ? (gap === 0 && S.standings.rows.filter(r => r.rank === 1).length > 1 ? 'Tied for the lead.' : 'Leading the pool.')
      : gap > S.remaining ? `${money(gap)} back · ${money(S.remaining)} left · can't catch first`
      : `${money(gap)} back · ${money(S.remaining)} still in play`;
    const tiles = `<div class="facts"><div><b class="mono">${S.payouts.length && st.points ? `${placeOf(st)}<small>/${n}</small>` : '—'}</b><span>${S.payouts.length && !st.points ? 'nothing won yet' : 'place'}</span></div><div><b class="mono">${usd(st.points)}</b><span>won</span></div><div><b class="mono">${st.wins}</b><span>wins (${st.finalWins} finals)</span></div><div><b class="mono">${st.best ? money(st.best) : '—'}</b><span>best game</span></div></div>`;
    // Winnings by round as one bar, a segment per round
    const tot = Math.max(1, st.points);
    const rcol = { 0: '#3a9a5b', 1: 'var(--gold)', 2: 'var(--orange)', 3: '#2a7fb8', 4: '#a2457e' };
    const RK = [0, 1, 2, 3, 4].filter(k => S.bracket.slots.some(s => s.round === k));
    const bar = st.points ? `<div class="rbar" role="img" aria-label="Winnings by round: ${RK.map(k => `${ROUND_NAME[k]} ${money(st.byRound[k])}`).join(', ')}">${RK.filter(k => st.byRound[k]).map(k => `<span style="flex:${st.byRound[k] / tot};background:${rcol[k]}"></span>`).join('')}</div><div class="rleg">${RK.map(k => `<span><i style="background:${rcol[k]}"></i>${RCOL[k]} <b class="mono">${money(st.byRound[k])}</b></span>`).join('')}</div>` : '';
    // Wins, newest first
    const order = S.bracket.slots.slice().sort((a, b) => kick(b) - kick(a)).map(s => s.id);
    const wins = myPay.slice().sort((a, b) => order.indexOf(a.slot) - order.indexOf(b.slot) || C.MOMENTS.indexOf(b.moment) - C.MOMENTS.indexOf(a.moment));
    const abbr = nm => (team(nm) || {}).abbr || nm || '?';
    const winRows = wins.length ? `<table class="st plain wins"><thead><tr><th>Game</th><th>When</th><th>Score</th><th>Won</th></tr></thead><tbody>${wins.map(w => { const g = S.games[w.slot]; return `<tr><td><a href="#/game/${w.slot}">${esc(matchup(g, abbr))}</a></td><td>${esc(SHORT[w.moment])}${w.source === 'override' ? '<span class="ast">*</span>' : ''}</td><td class="mono">${ah(g, w.rows, w.cols).join('-')}</td><td class="mono b">+${usd(w.points)}</td></tr>`; }).join('')}</tbody></table>` : '<p class="muted">No wins yet.</p>';
    // Their numbers in every game
    const gameCardOf = s => {
      const g = S.games[s.id], d = S.digits[s.id];
      const hit = new Set(g.payouts.filter(x => x.owner === id).map(x => x.cell));
      const pairs = mine.map(i => ({ i, t: pairOf(g, d, i) })).sort((a, b) => a.t.localeCompare(b.t));
      const lab = g.ready ? esc(matchup(g, abbr)) : esc(s.bowl ? s.bowl.replace(/\s*\(.*\)/, '') : s.id);
      const got = g.payouts.filter(x => x.owner === id).reduce((a, x) => a + x.points, 0);
      return `<div class="pg${g.live ? ' live' : ''}"><a href="#/game/${s.id}" class="pgh"><b>${lab}</b><span class="mono muted">${g.final ? 'Final' : g.live ? 'Live' : esc(fmtET(kick(s), { month: 'short', day: 'numeric' }))}${got ? ` · +${money(got)}` : ''}</span></a><div class="pairs mono">${pairs.map(x => `<span class="${hit.has(x.i) ? 'hit' : ''}">${x.t}</span>`).join('')}</div></div>`;
    };
    // Finished games fold into one line; the live game and the next 6 stay open; the rest fold under "Later".
    const ordered = S.bracket.slots.slice().sort((a, b) => kick(a) - kick(b));
    const fin = ordered.filter(s => S.games[s.id].final), open = ordered.filter(s => !S.games[s.id].final);
    const soon = open.slice(0, 6 + open.filter(s => S.games[s.id].live).length), later = open.slice(soon.length);
    const games = (fin.length ? `<details class="pgfold"><summary>${fin.length} finished game${fin.length === 1 ? '' : 's'}</summary><div class="pgs">${fin.map(gameCardOf).join('')}</div></details>` : '')
      + `<div class="pgs">${soon.map(gameCardOf).join('')}</div>`
      + (later.length ? `<details class="pgfold"><summary>${later.length} later game${later.length === 1 ? '' : 's'}</summary><div class="pgs">${later.map(gameCardOf).join('')}</div></details>` : '');
    const mini = `<div class="bgrid mine">${S.sq.owners.map((o, i) => { const w = S.cellWins[i] || 0; return `<span class="cell ${o === id ? 'own' : 'other'}${w && o === id ? ' tier-' + Math.min(w, 5) : ''}" style="--pc:${o === id ? colorOf(id) : 'transparent'}">${o === id ? esc(p.initials) : ''}${w && o === id ? `<i class="wb">${w}</i>` : ''}</span>`; }).join('')}</div>`;
    setTimeout(runOutlook, 0);
    // 4.1: the live game, else the next one with a matchup, as a "you" strip above the squares board.
    const nxg = nextGameFor(), wl = winlessCard(id, st);
    if (nxg && !S.odds.tables && !S.odds.loading) setTimeout(() => ensureTables().then(render), 0);
    const ys = !wl && nxg ? youStrip(nxg, id, { title: nextTitle(nxg) }) : '';
    return `${head}<p class="sub">${esc(status)}</p>${wl}${wl ? '' : tiles}${bar}${ys}${alertsCard(id)}
      <h2>${id === S.me ? 'Your' : esc(p.name) + "'s"} ${mine.length} squares</h2>${mini}
      ${S.remaining ? outlookHtml(id) : ''}${share}
      ${wl && !wins.length ? '' : `<h2>Wins</h2>${winRows}`}${closestCalls(id)}
      <h2>${id === S.me ? 'Your numbers' : 'Numbers'}, game by game</h2><p class="sub">Away team first. Gold = won.</p>${games}`;
  }

  // The 100 fixed squares, glowing by how many payouts each has won across the playoff.
  function board() {
    if (!S.sq) return '';
    let h = '<section class="boardsec"><h2>The board</h2><p class="sub">Squares stay put; digits change every game. Brighter = more wins.</p><div class="bgrid">';
    for (let i = 0; i < 100; i++) {
      const o = S.sq.owners[i], n = S.cellWins[i] || 0;
      h += `<button class="cell ${n ? 'tier-' + Math.min(n, 5) : ''}${o ? '' : ' blank'}${o && o === S.me ? ' me' : ''}${o && o === S.hl ? ' hl' : ''}" style="--pc:${o ? colorOf(o) : 'transparent'}" data-act="hl" data-id="${esc(o || '')}" aria-label="${esc((o ? initials(o) + ', ' : '') + C.cellName(i) + ': ' + (o ? nameOf(o) : 'blank') + (n ? ', ' + n + ' wins' : ''))}">${o ? esc(initials(o)) : ''}${n ? `<i class="wb">${n}</i>` : ''}</button>`;
    }
    return h + '</div></section>';
  }

  function slushResult() {
    const sc = S.pool.slush_cup;
    if (!sc.randomness || !S.slushWinner) return sc.round ? `<p class="muted">Raffle uses drand round ${sc.round}.</p>` : '';
    return `<p>Winner: <b>${esc(nameOf(S.slushWinner.winner))}</b> (ticket ${S.slushWinner.pick + 1} of ${S.slushWinner.total}, drand round ${sc.round}).</p>`;
  }

  // ---- Share card: a 1080x1080 picture of one payout, for texting to the group ----
  async function payoutCard(slotId, m) {
    const g = S.games[slotId], p = g && g.payouts.find(x => x.moment === m), mm = g && g.moments[m];
    if (!p || !mm) return null;
    try { await Promise.all(['64px "Bowlby One"', '800 40px "Big Shoulders Display"', '600 30px "IBM Plex Mono"', '30px "IBM Plex Mono"'].map(f => document.fonts.load(f))); } catch (e) { /* fall back to system fonts */ }
    const W = 1080, cv = document.createElement('canvas'); cv.width = W; cv.height = W;
    const x = cv.getContext('2d'), NAVY = '#0f1b2d', IVORY = '#f6f0e3', ORANGE = '#e8641b', GOLD = '#b8963e';
    const fit = (txt, font, size, max) => { let z = size; do { x.font = font.replace('$', z); z -= 2; } while (x.measureText(txt).width > max && z > 20); };
    x.fillStyle = NAVY; x.fillRect(0, 0, W, W);
    x.fillStyle = ORANGE; x.fillRect(0, 0, W, 14);
    x.textAlign = 'center'; x.textBaseline = 'alphabetic';
    // Header
    x.fillStyle = GOLD; x.font = '600 28px "IBM Plex Mono", monospace';
    x.fillText((S.pool.title || 'Playoff Squares').toUpperCase(), W / 2, 72);
    const s = g.slot, sub = [s.bowl || ROUND_NAME[s.round], C.MOMENT_LABEL[m]].filter(Boolean).join(' · ').toUpperCase();
    x.fillStyle = '#a7b0bf'; fit(sub, '800 $px "Big Shoulders Display", sans-serif', 44, W - 120); x.fillText(sub, W / 2, 128);
    // Score line
    const rn = g.rowsName || g.labels[0], cn = g.colsName || g.labels[1];
    const line = ah(g, `${(team(rn) || {}).abbr || rn} ${mm.score[0]}`, `${(team(cn) || {}).abbr || cn} ${mm.score[1]}`).join('  ·  ').toUpperCase();
    x.fillStyle = IVORY; fit(line, '$px "Bowlby One", sans-serif', 84, W - 120); x.fillText(line, W / 2, 232);
    // Winner
    const who = p.owner ? nameOf(p.owner) : 'Slush Cup', col = p.owner ? colorOf(p.owner) : GOLD;
    x.fillStyle = ORANGE; x.font = '600 34px "IBM Plex Mono", monospace'; x.fillText(`+${usd(p.points)}`, W / 2, 300);
    x.fillStyle = col; fit(who.toUpperCase(), '$px "Bowlby One", sans-serif', 120, W - 140); x.fillText(who.toUpperCase(), W / 2, 420);
    // Mini board: the 100 squares, owners' colors, winner in gold
    const owners = S.sq.owners, N = 10, cell = 44, gap = 4, gw = N * cell + (N - 1) * gap, gx = (W - gw) / 2, gy = 470;
    const d = S.digits[slotId];
    x.font = '600 24px "IBM Plex Mono", monospace'; x.fillStyle = '#a7b0bf';
    for (let i = 0; i < N; i++) { x.fillText(d.cols[i], gx + i * (cell + gap) + cell / 2, gy - 12); x.textAlign = 'right'; x.fillText(d.rows[i], gx - 14, gy + i * (cell + gap) + cell / 2 + 8); x.textAlign = 'center'; }
    const round = (X, Y, w, h, r) => { x.beginPath(); x.moveTo(X + r, Y); x.arcTo(X + w, Y, X + w, Y + h, r); x.arcTo(X + w, Y + h, X, Y + h, r); x.arcTo(X, Y + h, X, Y, r); x.arcTo(X, Y, X + w, Y, r); x.closePath(); };
    for (let i = 0; i < 100; i++) {
      const X = gx + (i % N) * (cell + gap), Y = gy + Math.floor(i / N) * (cell + gap), o = owners[i], win = i === p.cell;
      round(X, Y, cell, cell, 7); x.globalAlpha = win ? 1 : o ? .45 : .15; x.fillStyle = win ? GOLD : o ? colorOf(o) : '#2c3d57'; x.fill(); x.globalAlpha = 1;
      if (win) { x.lineWidth = 5; x.strokeStyle = IVORY; x.stroke(); }
      if (o) { x.fillStyle = win ? NAVY : IVORY; x.font = `600 ${win ? 20 : 17}px "IBM Plex Mono", monospace`; x.fillText(initials(o), X + cell / 2, Y + cell / 2 + 6); }
    }
    x.fillStyle = '#a7b0bf'; x.font = '22px "IBM Plex Mono", monospace';
    x.fillText(`${(team(cn) || {}).abbr || cn} across · ${(team(rn) || {}).abbr || rn} down`.toUpperCase(), W / 2, gy + gw + 42);
    x.fillStyle = GOLD; x.font = '600 26px "IBM Plex Mono", monospace'; x.fillText('peytoned21.github.io/playoff-squares', W / 2, W - 40);
    const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
    return { blob, text: `${who} takes ${C.MOMENT_LABEL[m]}: ${line.replace(/\s+·\s+/, ', ')} (+${usd(p.points)})`, name: `squares-${slotId}-${m}.png`.toLowerCase() };
  }
  // Standings as a 1080x1350 picture for the group chat: top players, points, chance to win (when the outlook has run).
  async function standingsCard() {
    if (!S.standings) return null;
    try { await Promise.all(['64px "Bowlby One"', '800 40px "Big Shoulders Display"', '600 30px "IBM Plex Mono"'].map(f => document.fonts.load(f))); } catch (e) { /* system fonts */ }
    const W = 1080, H = 1350, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const x = cv.getContext('2d'), NAVY = '#0f1b2d', IVORY = '#f6f0e3', ORANGE = '#e8641b', GOLD = '#b8963e', MUTE = '#a7b0bf';
    x.fillStyle = NAVY; x.fillRect(0, 0, W, H); x.fillStyle = ORANGE; x.fillRect(0, 0, W, 14);
    x.textBaseline = 'alphabetic'; x.textAlign = 'left';
    x.fillStyle = GOLD; x.font = '600 28px "IBM Plex Mono", monospace'; x.fillText((S.pool.title || 'Playoff Squares').toUpperCase(), 70, 80);
    x.fillStyle = IVORY; x.font = '96px "Bowlby One", sans-serif'; x.fillText('STANDINGS', 66, 190);
    const done = S.bracket.slots.filter(s2 => S.games[s2.id].final).length;
    x.fillStyle = MUTE; x.font = '800 40px "Big Shoulders Display", sans-serif'; x.fillText(`${done} OF ${S.bracket.slots.length} GAMES FINAL · ${money(S.remaining)} STILL IN PLAY`.toUpperCase(), 70, 250, W - 140);
    const V = PROJ.val, win = id => { const r = V && V.rows.find(z => z.id === id); return r ? (r.win >= 0.995 ? '>99%' : r.win < 0.005 ? '<1%' : Math.round(r.win * 100) + '%') : null; };
    const rows = S.standings.rows.slice(0, 10), y0 = 410, rh = 80;
    x.font = '600 24px "IBM Plex Mono", monospace'; x.fillStyle = MUTE; x.textAlign = 'right'; x.fillText('WON', 820, y0 - 72); if (V) x.fillText('WIN %', 1010, y0 - 72);
    rows.forEach((r, k) => {
      const y = y0 + k * rh, me = r.id === S.me;
      if (k % 2 === 0 || me) { x.fillStyle = me ? 'rgba(232,100,27,.22)' : 'rgba(246,240,227,.04)'; x.fillRect(50, y - 54, W - 100, rh - 6); }
      x.textAlign = 'left'; x.fillStyle = k === 0 ? GOLD : MUTE; x.font = '600 40px "IBM Plex Mono", monospace'; x.fillText(String(r.rank), 70, y);
      x.fillStyle = colorOf(r.id); x.beginPath(); x.arc(160, y - 13, 13, 0, 7); x.fill();
      x.fillStyle = IVORY; x.font = '800 52px "Big Shoulders Display", sans-serif'; x.fillText(nameOf(r.id).toUpperCase() + (me ? '  (YOU)' : ''), 190, y);
      x.textAlign = 'right'; x.font = '600 44px "IBM Plex Mono", monospace'; x.fillStyle = IVORY; x.fillText(usd(r.points), 820, y);
      const w = win(r.id); if (w) { x.fillStyle = ORANGE; x.fillText(w, 1010, y); }
    });
    if (V && V.rows.length > 1 && S.payouts.length && V.rows.some(r => Math.abs(r.luck) > 0.5)) {
      const lk = V.rows.slice().sort((a, b) => b.luck - a.luck), y = y0 + rows.length * rh + 20;
      x.textAlign = 'left'; x.font = '600 26px "IBM Plex Mono", monospace';
      x.fillStyle = MUTE; x.fillText('LUCKIEST', 70, y); x.fillStyle = IVORY; x.fillText(`${nameOf(lk[0].id)} ${sgnD(lk[0].luck)} vs expected`, 260, y);
      x.fillStyle = MUTE; x.fillText('SNAKEBIT', 70, y + 44); x.fillStyle = IVORY; x.fillText(`${nameOf(lk[lk.length - 1].id)} ${sgnD(lk[lk.length - 1].luck)}`, 260, y + 44);
    }
    x.textAlign = 'center'; x.fillStyle = GOLD; x.font = '600 26px "IBM Plex Mono", monospace'; x.fillText('peytoned21.github.io/playoff-squares', W / 2, H - 40);
    const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
    const lead = S.standings.rows[0];
    return { blob, text: `Squares standings: ${nameOf(lead.id)} leads with ${usd(lead.points)}.`, name: 'squares-standings.png' };
  }
  async function shareBlob(btn, make) {
    const old = btn.textContent; btn.textContent = 'Making…'; btn.disabled = true;
    try {
      const c = await make(); if (!c) return;
      const file = new File([c.blob], c.name, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], text: c.text }); } catch (e) { /* cancelled */ } }
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(c.blob); a.download = c.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
    } catch (e) { btn.textContent = 'Could not make image'; setTimeout(() => { btn.textContent = old; }, 3000); return; }
    finally { btn.disabled = false; if (btn.textContent === 'Making…') btn.textContent = old; }
  }
  async function sharePayout(btn) {
    const old = btn.textContent; btn.textContent = 'Making…'; btn.disabled = true;
    try {
      const c = await payoutCard(btn.dataset.slot, btn.dataset.m); if (!c) return;
      const file = new File([c.blob], c.name, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], text: c.text }); } catch (e) { /* cancelled */ } }
      else { const a = document.createElement('a'); a.href = URL.createObjectURL(c.blob); a.download = c.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
    } catch (e) { alertless(btn, 'Could not make image'); return; }
    finally { btn.disabled = false; if (btn.textContent === 'Making…') btn.textContent = old; }
  }
  function alertless(btn, msg) { btn.textContent = msg; setTimeout(() => { btn.textContent = 'Share'; }, 3000); }

  function viewGame(id) {
    const g = S.games[id];
    if (!g) return '<p>Game not found. <a href="#/">Back to the bracket</a></p>';
    const s = g.slot, d = S.digits[id], owners = S.sq ? S.sq.owners : null;
    const sc = scoreOf(g);
    const title = ah(g, g.rowsName ? `<span class="seed">${seedOf(g.rowsName)}</span> ${esc(g.rowsName)}` : esc(g.labels[0]), g.colsName ? `<span class="seed">${seedOf(g.colsName)}</span> ${esc(g.colsName)}` : esc(g.labels[1])).join(' <span class="vs">vs</span> ');
    const lbl = gameLabel(g);
    // Win marks per cell for this game
    const wins = {};
    for (const p of g.payouts) (wins[p.cell] = wins[p.cell] || []).push(p);
    // Leading square for the next payout moment, from the live score
    let lead = null;
    if (g.live && g.next && d && owners) { const [r, c] = g.parsed.live; lead = C.cellFor(d, r, c); }
    const strip = C.MOMENTS.map((m, i) => {
      const mm = g.moments[m], p = g.payouts.find(x => x.moment === m);
      let body;
      // Square first (same "3-4" form as "Leading:"), the actual score second, so a square and a score never look alike.
      const wc = mm ? (p ? p.cell : d ? C.cellFor(d, mm.score[0], mm.score[1]) : null) : null;
      if (mm) body = `${wc != null ? `<span class="mono">${dg(id, wc)}</span> ` : ''}${p ? pTag(p.owner) : ''}<div class="msc muted small">Score <span class="mono">${ah(g, mm.score[0], mm.score[1]).join('-')}</span>${mm.source === 'override' ? '<span class="ast">*</span>' : ''}${p ? ` <button class="mini sharepay" data-act="share-pay" data-slot="${esc(id)}" data-m="${m}" aria-label="Share ${esc(C.MOMENT_LABEL[m])} as an image">Share</button>` : ''}</div>`;
      else if (m === g.next && lead !== null) body = `<span class="lead-t">Leading: <span class="mono">${dg(id, lead)}</span> ${pTag(owners[lead])}</span>`;
      else body = `<span class="muted">${g.cancelled ? 'Not paid' : kick(s) <= now() && !g.parsed ? 'Waiting for score' : 'Open'}</span>`;
      return `<div class="mo${mm ? ' done' : ''}${m === g.next && g.live ? ' nextm' : ''}"><div class="mh"><b>${C.MOMENT_LABEL[m]}</b><span class="mono">${money(g.pts[i])}</span></div><div class="mb">${body}</div></div>`;
    }).join('');
    const ovs = S.overrides.filter(o => o.slot === id);
    const foot = ovs.length ? `<div class="foot">${ovs.map(o => `<p><span class="ast">*</span> ${esc(ovText(o))}: ${esc(o.reason)} (${esc(o.at)})</p>`).join('')}</div>` : '';
    const warn = (g.parseError || (g.parsed && g.parsed.warnings.length) ? `<p class="note">Feed note: ${esc(g.parseError || g.parsed.warnings.join('; '))}</p>` : '')
      + (otPaused(g) ? `<p class="note">Overtime: odds are paused until the game ends, because the other team still gets the ball. Payouts come from the real score as always.</p>` : '');
    // Chart view is just the chart (its legend names each square's owner); the grid lives in Owners and Odds.
    const chartOnly = S.odds.view === 'chart' && !!S.odds.tables && !!owners && g.ready;
    const tab2 = n => (team(n) || {}).abbr || n;
    const ob = owners && g.ready ? oddsBar(g) : { t: '', chart: '', box: '' };
    const hue = colorsOn() && g.live && g.parsed, gold = hue ? goldOf(g) : '';
    // Before kickoff there's no score: the kickoff time is already in the line above, so the "— Not started" row goes (4.2).
    const pre = !sc && !g.live && !g.final && !g.cancelled && kick(s) > now();
    if (S.me && g.ready && !g.final && !S.odds.tables && !S.odds.loading) setTimeout(() => ensureTables().then(render), 0); // the "you" strip's best shot
    return `<p class="back gback"><a href="#/">← Bracket</a></p>
      <div class="ghead${pre ? ' pre' : ''}"><div class="gsub mono"><span class="gs-r">${esc(ROUND_NAME[s.round])} · </span>${esc(s.bowl || 'at ' + s.host)} · <span class="gs-l">${esc(when(s))}</span><span class="gs-s">${esc(fmtET(kick(s), { weekday: 'short', hour: 'numeric', minute: '2-digit' }))}</span> · ${esc(s.tv)}</div>
      <h1 class="gtitle">${title}</h1>
      ${pre ? '' : hue ? `<div class="board hue${gold ? ' yours' : ''}${gold === 'likely' ? ' likely' : ''}">${stripHtml(g, 'big')}${gold ? `<span class="board-y">Your square is winning ${money(prizeOf(g))}</span>` : ''}</div>` : `<div class="board"><span class="mono big">${sc ? ah(g, `<span class="bs"><small>${esc(tab2(g.rowsName))}</small> ${sc[0]}</span>`, `<span class="bs"><small>${esc(tab2(g.colsName))}</small> ${sc[1]}</span>`).join(' ') : '—'}</span><span class="glabel mono${g.live ? ' livetxt' : ''}">${esc(lbl)}</span></div>`}</div>
      ${hue ? `<div class="sbar hue${gold ? ' yours' : ''}" aria-hidden="true">${stripHtml(g, 'sm')}</div>` : g.live && g.parsed ? `<div class="sbar" aria-hidden="true"><span class="mono">${ah(g, `${esc(tab2(g.rowsName))} ${g.parsed.live[0]}`, `${esc(tab2(g.colsName))} ${g.parsed.live[1]}`).join(' · ')}</span><span class="mono livetxt">${esc(C.liveLabel(g.parsed).replace(/^Live\s*-\s*/i, ''))}</span>${lead !== null && g.next ? `<span class="sb-l">${esc(SHORT[g.next])}: ${pTag(owners[lead])}</span>` : ''}</div>` : ''}
      ${g.live ? sweatBtn(g) : ''}${staleNote(g)}${pre ? `<p class="mrow mono">${C.MOMENTS.map((m, i) => `<span><b>${esc(SHORT[m])}</b> ${money(g.pts[i])}</span>`).join('')}</p>` : `<div class="moments">${strip}</div>`}${warn}
      <div class="gcols"><div class="gleft">${ob.t}${S.me ? youStrip(g, S.me) : ''}${ob.chart}${chartOnly ? '' : `<button class="skip" data-act="skip-grid">Skip the grid</button>` + grid(g, d, owners, wins, lead) + `<div class="ci-narrow" id="after-grid" tabindex="-1">${cellInfo(g, d, owners, wins)}</div>`}</div>
      <div class="gright">${chartOnly ? '' : `<div class="ci-wide">${cellInfo(g, d, owners, wins)}</div>`}${ob.box}${g.live && d && owners ? tryHtml(g) : ''}${g.live && d && owners && g.next ? chips(g, d, owners) : ''}${chartOnly ? '' : whoKey(owners)}${foot}${kick(s) <= now() ? '' : calLinks(s.id)}</div></div>`;
  }

  function grid(g, d, owners, wins, lead) {
    const od = S.odds.view === 'odds' && owners ? gameOdds(g) : null, om = od && g.next && od.by[g.next] ? od.by[g.next] : null; // Chart view shows owners: the chart already has the odds
    const omax = om ? Math.max(...om) : 1;
    const fr = FX.sweepFor(g.slot.id).pop();
    const sweep = fr ? { r: Math.floor(fr.cell / 10), c: fr.cell % 10 } : null;
    if (!owners) return `<div class="note">${S.players.length ? 'The grid appears after the draw.' : 'The grid appears after the headcount closes and the draw runs.'}</div>`;
    const ra = g.rowsName ? (team(g.rowsName) || {}).abbr || g.rowsName : 'TBD';
    const rowsLabel = g.rowsName || g.labels[0], colsLabel = g.colsName || g.labels[1];
    const hm = om ? `<p class="hmlab"><b>Odds for ${esc(C.MOMENT_LABEL[g.next])}</b>, in %<span class="hm-l"> (chance each square wins it)</span> · <b class="mono">·</b> = under 1%</p>` : '';
    let h = `${hm}<div class="gridwrap"><div class="axtop"><i class="tbar" style="--tc:${tcolor(g.colsName)}"></i>${esc(colsLabel)} <span aria-hidden="true">→</span></div><div class="gridrow"><div class="axleft" style="--tc:${tcolor(g.rowsName)}"><span>${esc(rowsLabel)} <span aria-hidden="true">→</span></span></div>
      <table class="grid" aria-label="Squares grid: rows ${esc(rowsLabel)}, columns ${esc(colsLabel)}"><thead><tr><th class="corner mono" title="Row team">${esc(ra)}</th>${d.cols.map(x => `<th class="dig mono" scope="col">${x}</th>`).join('')}</tr></thead><tbody>`;
    let anyPrev = false;
    for (let r = 0; r < 10; r++) {
      h += `<tr><th class="dig mono" scope="row">${d.rows[r]}</th>`;
      for (let c = 0; c < 10; c++) {
        const i = r * 10 + c, o = owners[i], w = wins[i];
        const tw = S.cellWins[i] || 0, twPrev = Math.max(0, tw - (w ? w.length : 0)), sw = sweep && (sweep.r === r || sweep.c === c), pop = sweep && sweep.r === r && sweep.c === c;
        const cls = ['cell', sw ? 'sweep' : '', pop ? 'pop' : '', o ? '' : 'blank', o && o === S.me ? 'me' : '', o && o === S.hl ? 'hl' : '', w ? 'won' : '', lead === i ? 'lead' : '', S.ui.sel === i ? 'sel' : ''].filter(Boolean).join(' ');
        const badge = w ? `<i class="wb">${w.map(p => BADGE[p.moment]).join('')}</i>` : '';
        const op = om ? om[i] : null;
        const aria = `${o && op == null ? initials(o) + ', ' : ''}${dg(g.slot.id, i)}: ${o ? nameOf(o) : 'blank'}${w ? ', won ' + w.map(p => SHORT[p.moment]).join(', ') : ''}${lead === i ? ', leading now' : ''}${twPrev ? `, won ${twPrev} earlier payout${twPrev > 1 ? 's' : ''}` : ''}${op != null ? `, ${pct(op)} chance at ${C.MOMENT_LABEL[g.next]}` : ''}`;
        h += `<td><button class="${cls}" style="--pc:${o && op == null ? colorOf(o) : 'transparent'}${sw ? `;--d:${(sweep.r === r ? c : r) * 45}ms` : ''}" data-act="cell" data-i="${i}" aria-label="${esc(aria)}">${op != null ? `<span class="heat" style="--h:${(op / omax).toFixed(3)}"></span><span class="pc">${op >= 0.01 ? Math.round(op * 100) : '·'}</span>${o ? `<span class="oi">${esc(initials(o))}</span>` : ''}` : (o ? esc(initials(o)) : '')}${twPrev ? `<i class="tw" aria-hidden="true">★${twPrev > 1 ? twPrev : ''}</i>` : ''}${badge}</button></td>`;
        if (twPrev) anyPrev = true;
      }
      h += '</tr>';
    }
    h += `</tbody></table></div><div class="legend"><span><i class="lg lg-me"></i>your squares (corner mark)</span><span><i class="lg lg-won"></i>won this game (1, H, 3 or F)</span><span><i class="lg lg-lead"></i>leading now (dashed)</span>${S.sq && S.sq.blanks ? '<span><i class="lg lg-blank"></i>blank → slush</span>' : ''}${anyPrev ? '<span><i class="lg lg-tw">★</i>won an earlier game</span>' : ''}</div></div>`;
    return h;
  }

  function oddsBar(g) {
    const V = S.odds.view, b = (v, l) => `<button class="seg${V === v ? ' on' : ''}" data-act="odds-view" data-v="${v}" aria-pressed="${V === v}">${l}</button>`;
    const t = `<div class="viewtog" role="group" aria-label="Grid view">${b('owners', 'Owners')}${g.final ? '' : b('odds', 'Odds')}${b('chart', 'Chart')}</div>`;
    if (!S.odds.on) return { t, chart: '', box: '' };
    if (!S.odds.tables) return { t: t + `<p class="note">${S.odds.error ? esc(S.odds.error) : 'Loading odds…'}</p>`, chart: '', box: '' };
    const chart = V === 'chart' ? chartBox(g) : '';
    const od = gameOdds(g); if (!od) return { t, chart, box: '' };
    const owners = S.sq.owners;
    const top = m => od.by[m].map((p, i) => [i, p]).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([i, p]) => `<span class="mono">${dg(g.slot.id, i)}</span> ${owners[i] ? esc(nameOf(owners[i])) : 'blank'} <b class="mono">${pct(p)}</b>`).join(' · ');
    const nxt = g.next && od.by[g.next] ? `<div><b>${esc(C.MOMENT_LABEL[g.next])}:</b> ${top(g.next)}</div>` : '';
    let mine = '';
    if (S.me) {
      const my = od.open.map(m => { const p = od.by[m].reduce((a, v, i) => a + (owners[i] === S.me ? v : 0), 0); return { m, p, pts: g.pts[C.MOMENTS.indexOf(m)] }; });
      const live = g.live && g.next && g.parsed ? owners[C.cellFor(S.digits[g.slot.id], g.parsed.live[0], g.parsed.live[1])] : null;
      mine = `<div class="oddsme">Your chance: ${my.map(x => `${esc(SHORT[x.m])} <b class="mono">${pct(x.p)}</b>`).join(' · ')}${g.final ? `<br>${bestShot(my, live === S.me ? g.next : null)}` : ''}</div>`; // best shot is in the "you" strip
    }
    const sit = od.pre ? 'from kickoff' : (() => { const s = od.state; if (s.off < 0) return 'between possessions'; const ab = n => (team(n) || {}).abbr || n, who = s.off ? g.rowsName : g.colsName, opp = s.off ? g.colsName : g.rowsName;
      if (s.pat != null || s.kick) return `with a ${s.pat != null ? 'try and ' : ''}kickoff coming`;
      const spot = s.ytg === 50 ? 'midfield' : s.ytg > 50 ? `${ab(who)} ${100 - s.ytg}` : `${ab(opp)} ${s.ytg}`;
      return `with ${ab(who)} ball${s.down ? `, ${['', '1st', '2nd', '3rd', '4th'][s.down]} & ${s.dist >= s.ytg ? 'goal' : s.dist}` : ''} at ${spot}`; })();
    return { t, chart, box: `<div class="oddsbox">${V === 'chart' ? '' : nxt}${mine}<div class="muted small">Estimate ${esc(sit)}, from how drives in 7,630 recent college games played out, adjusted for the betting line. <a href="#/model">How odds work</a></div></div>` };
  }

  function chips(g, d, owners) {
    const [r, c] = g.parsed.live;
    const all = C.nextScoreChips(d, owners, r, c);
    const row = (side, name) => `<div class="chips"><span class="cl">If ${esc(name)} scores:</span>${all.filter(x => x.side === side).map(x => `<button class="chip${x.owner === S.me && S.me ? ' mine' : ''}${S.ui.sel === x.cell ? ' on' : ''}" data-act="cell" data-i="${x.cell}" aria-label="${esc(`${SCORE_HOW[x.delta] || '+' + x.delta}: ${dg(g.slot.id, x.cell)}, ${x.owner ? nameOf(x.owner) : 'blank'}`)}"><b class="mono">+${x.delta}</b> <span class="mono">→ ${dg(g.slot.id, x.cell)}</span> ${x.owner ? esc(initials(x.owner)) : '–'}</button>`).join('')}</div>`;
    return `<div class="next"><h3>Next score takes the lead for ${esc(C.MOMENT_LABEL[g.next])}</h3>${ah(g, row('rows', g.rowsName), row('cols', g.colsName)).join('')}</div>`;
  }

  // Who's who: initials can collide in a big pool, so list everyone; tapping a name lights up their squares on every grid.
  function whoKey(owners) {
    if (!owners || !S.players.length) return '';
    const ps = S.players.slice().sort((a, b) => a.name.localeCompare(b.name));
    return `<details class="whokey"${S.hl ? ' open' : ''}><summary>Who's who</summary><div class="wk-list">${ps.map(p => `<button class="wk${p.id === S.hl ? ' on' : ''}${p.id === S.me ? ' me' : ''}" data-act="hl" data-id="${esc(p.id)}" aria-pressed="${p.id === S.hl}"><span class="wk-i mono" style="--pc:${colorOf(p.id)}">${esc(p.initials)}</span>${esc(p.name)}</button>`).join('')}</div><p class="muted small">Tap a name to light up their squares.</p></details>`;
  }
  function cellInfo(g, d, owners, wins) {
    const i = S.ui.sel;
    if (i == null || !owners) return `<p class="hint">Tap a square to see whose it is${S.players.length ? ', or open Who\'s who below to light up anyone\'s squares' : ''}.</p>`;
    const o = owners[i], w = wins[i] || [];
    const all = S.payouts.filter(p => p.cell === i && p.owner === o && o);
    const od = S.odds.on ? gameOdds(g) : null;
    const ch = od ? od.open.map(m => `${SHORT[m]} ${pct(od.by[m][i])}`).join(', ') : '';
    return `<div class="cellinfo">${ch ? `<div class="small muted">Chance: ${ch}</div>` : ''}<b class="mono">${dg(g.slot.id, i)}</b> square · row digit <b class="mono">${d.rows[Math.floor(i / 10)]}</b> (${esc(g.rowsName || 'rows')}), column digit <b class="mono">${d.cols[i % 10]}</b> (${esc(g.colsName || 'columns')}) · ${pTag(o)}${w.length ? ` · won ${w.map(p => `${SHORT[p.moment]} +${usd(p.points)}`).join(', ')}` : ''}${o ? ` <button class="mini" data-act="hl" data-id="${esc(o)}">Highlight ${esc(nameOf(o))} everywhere</button>` : ''}</div>`;
  }

  function viewRules() {
    const P = S.pool.points, d = S.pool.draw;
    const k = S.players.length ? Math.floor(100 / S.players.length) : null;
    const ptsRows = [0, 1, 2, 3, 4].filter(r => P[r] && S.bracket.slots.some(s => s.round === r)).map(r => { const n = S.bracket.slots.filter(s => s.round === r).length; const t = S.bracket.slots.filter(s => s.round === r).reduce((a, s) => a + C.MOMENTS.reduce((x, m, i) => x + (S.games[s.id].cancelled && !S.games[s.id].moments[m] ? 0 : P[r][i]), 0), 0); return `<tr><td>${ROUND_NAME[r]}</td><td class="mono">${n}</td><td class="mono nw">${P[r].map(v => money(v)).join(' / ')}</td><td class="mono">${money(t)}</td></tr>`; }).join(''); // round total leaves out cancelled payouts (audit #11)
    const players = S.players.slice().sort((a, b) => a.id < b.id ? -1 : 1);
    const digitsRows = S.randomness ? S.bracket.slots.map(s => `<tr><td class="mono">${s.id}</td><td class="mono">${S.digits[s.id].rows.join(' ')}</td><td class="mono">${S.digits[s.id].cols.join(' ')}</td></tr>`).join('') : '';
    return `<article class="calm"><h1>Rules</h1>
      <p class="newhere">New to squares? Start with the <a href="welcome.html">illustrated explainer →</a></p>
      <ul class="tldr"><li><b>Same squares all season.</b> Your ${k || ''} square${k === 1 ? '' : 's'} stay put from the first bowl to the title game.</li><li><b>New digits every game.</b> Each game draws fresh 0-9 numbers across and down.</li><li><b>Four payouts a game:</b> end of Q1, halftime, end of Q3, final. The last digit of each score picks the square. Playoff games pay more.</li></ul>
      <p>The buy-in and payouts are settled with Peyton. One 10x10 grid of squares for the whole bowl season and playoff: you keep the same squares from the first bowl game to the title game. Each of the ${S.bracket.slots.length} games gets fresh 0-9 digits on both axes. Scores and winning squares are always shown away team first, home team second, like ESPN: a 4-7 square wins when the away team's score ends in 4 and the home team's in 7. On the grid, follow the team names printed above and beside the board.</p>
      <p>At the end of the first quarter, halftime, end of the third quarter and the final, take the last digit of each team's score. The square where those digits meet wins that payout. Overtime counts toward the final. A payout locks only when ESPN's game status says that period is over, never from the clock alone.</p>
      <h2>Payouts</h2><table class="st plain"><thead><tr><th>Round</th><th>Games</th><th>Q1 / Half / Q3 / Final</th><th>Round total</th></tr></thead><tbody>${ptsRows}</tbody></table>
      <p>The playoff carries most of the money: ${(() => { const all = S.bracket.slots.reduce((a, s) => a + P[s.round].reduce((x, y) => x + y, 0), 0), cfp = S.bracket.slots.filter(s => s.round > 0).reduce((a, s) => a + P[s.round].reduce((x, y) => x + y, 0), 0); return `${money(cfp)} of $${(S.pool.pot || 0).toLocaleString()} (${Math.round(100 * cfp / all)}%)`; })()}. </p>
      <h2 id="money">How the money works</h2><p>Every payout is a fixed slice of the <b class="mono">$${(S.pool.pot || 0).toLocaleString()}</b> pot, set by its round and quarter (the table above), and the slices add up to the whole pot, so every dollar goes to someone. Winnings are worked out exactly and shown to the nearest dollar. Your total is rounded after adding up all your wins, so it can differ by a few dollars from adding up the amounts shown beside each payout (36 bowl games at a rounded $31 each show $1,116, but they really pay $1,146). The whole pot goes out at the end, settled to the cent. If a game is never played, its money is spread across every other payout in proportion, so each one grows a little. Projected dollars (marked ≈) are estimates. Money is settled with Peyton.</p>
      ${S.sq && !S.sq.blanks ? `<p>This year's ${S.players.length} players split the board evenly (${S.sq.perPlayer} squares each), so there are no blank squares and no Slush Cup.</p>` : `<p>If a payout lands on a blank square, its money goes to the Slush Cup pot. After the title game, the pot is raffled as a separate side prize that does not change the standings. ${S.pool.slush_cup.weighting === 'points' ? 'Everyone gets one ticket plus one per point.' : 'Everyone gets tickets by place: first place holds one, and each place lower holds one more, so last place has the best odds.'}</p>`}
      <p>Ties in the standings are broken by winnings in the title game, then winnings in the semifinals, then the number of final-score wins. Still tied means a shared place.</p>
      <h2 id="odds">Odds</h2><p class="calm-cta"><a class="btn" href="#/model">Under the hood: the odds playground and report card →</a></p><p>Each game page has an <b>Odds</b> view: the chance each square wins the next payout, plus your own chances. It plays out the rest of the period thousands of times from the real situation (score, clock, who has the ball, down and distance, field position), using how drives actually ended in 7,630 college games from the 2017–2025 seasons. It also uses the betting line to know which team is stronger (except in the last 2 minutes of a half), and timeouts left late in each half. Tested on games it had never seen, squares it called 10-20% won about 14% of the time. Every phone shows the same numbers. It is an estimate for fun; payouts only ever come from the real score.</p>
      <h2>Scores and corrections</h2><p>Scores come from ESPN's public scoreboard, read by your browser about every 30 seconds while a game is on. Finished games are copied into a locked results file. If something has to be fixed by hand, the fix is shown with an asterisk and the reason.</p>
      ${S.overrides.length ? `<ul>${S.overrides.map(o => `<li><span class="ast">*</span> ${esc(o.slot)} ${esc(ovText(o))}. ${esc(o.reason)} (${esc(o.at)})</li>`).join('')}</ul>` : '<p class="muted">No manual fixes so far.</p>'}
      <h2 id="draw">How the draw works (and how to check it)</h2>
      <ol><li>The headcount deadline was 3:30 p.m. ET Tue Dec 15; late sign-ups were taken until the player list was frozen at <b>5:10 p.m. ET</b>${S.players.length ? `: ${S.players.length} players, ${k} squares each, ${100 - k * S.players.length} blank` : ''}. The draw was moved from 4:30 to 5:15 p.m. for them, and that was announced to the group beforehand.</li>
      <li>The draw uses a public random number nobody controls: <a href="https://drand.love" rel="noopener">drand</a> round <b class="mono">${d.round}</b>, which is published at ${esc(fmtET(C.drandTimeOf(d.round) * 1000, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }))} ET, after the lock. The round was named in advance.</li>
      <li>A stream of numbers comes from SHA-256 of the text <code>&lt;randomness&gt;:&lt;label&gt;:&lt;counter&gt;</code> (counter 0, 1, 2...), each hash read as eight big-endian 32-bit integers. Numbers are turned into a range by rejection sampling, and lists are shuffled Fisher-Yates from the end.</li>
      <li>Squares: players sorted by id; cells 0-99 shuffled with label <code>squares</code>; the first ${k || 'k'} cells go to the first player, the next ${k || 'k'} to the second, and so on. Cell = row x 10 + column (A1 is top left).</li>
      <li>Digits: for each game, 0-9 shuffled with label <code>&lt;game id&gt;:rows</code> and again with <code>&lt;game id&gt;:cols</code>. Game ids run R1-G1 to CHAMP, so the digits are set at the lock, before any matchup is known.</li></ol>
      <div class="verify mono">${S.randomness ? `Randomness (${esc(S.drawSource)}): <span class="wrap">${esc(S.randomness)}</span>` : 'Not drawn yet.'}<br>Beacon: <a href="${C.DRAND.url}${d.round}" rel="noopener">${C.DRAND.url}${d.round}</a></div>
      ${S.randomness ? `<p><button class="btn" data-act="verify">Re-run the draw in this browser</button> <button class="btn ghost" data-act="reveal">Watch the draw again</button> <span id="vres" class="mono"></span></p>` : ''}
      ${players.length ? `<details><summary>Players in draw order (${players.length})</summary><ol class="mono">${players.map(p => `<li>${esc(p.id)} — ${esc(p.name)} (${esc(p.initials)})</li>`).join('')}</ol></details>` : ''}
      ${digitsRows ? `<details><summary>Digits for every game</summary><table class="st plain"><thead><tr><th>Game</th><th>Rows (higher seed)</th><th>Columns (lower seed)</th></tr></thead><tbody>${digitsRows}</tbody></table></details>` : ''}
      <p class="muted">A second, independent version of the draw in Python is in the repo (tests/verify_draw.py).</p>
      ${Q.get('admin') === '1' ? adminPanel() : ''}</article>`;
  }

  // Commissioner panel (?admin=1 on Rules). 4.7: shows how many locked checkpoints were actually compared with ESPN,
  // fetches the locked games' dates when opened (polling skips locked games, so ESPN data for them may not be loaded),
  // and exports results.json without touching existing entries (their peaks and lock metadata stay byte for byte).
  let adminFetched = false;
  function adminFetch() {
    if (adminFetched) return; adminFetched = true;
    const dates = [...new Set(S.bracket.slots.filter(s => S.results[s.id] && S.results[s.id].moments).map(s => s.date.replace(/-/g, '')))];
    (async () => { for (const d of dates) { try { await fetchDate(d); } catch (e) { /* audit shows what's missing */ } } compute(); render(); })();
  }
  function adminPanel() {
    setTimeout(adminFetch, 0);
    const out = {};
    const audit = [];
    let locked = 0, checked = 0;
    for (const s of S.bracket.slots) {
      const g = S.games[s.id];
      if (g.parsed && g.parsed.statusName === 'STATUS_FINAL' && C.MOMENTS.every(m => g.parsed.moments[m]) && !S.results[s.id]) { // all four, or not exported (audit #3)
        out[s.id] = { eventId: g.parsed.eventId, rows: g.rowsName, cols: g.colsName, moments: Object.fromEntries(C.MOMENTS.map(m => [m, g.parsed.moments[m]])), lockedAt: new Date().toISOString() };
      }
      const res = S.results[s.id];
      if (res && res.moments) for (const m of C.MOMENTS) {
        const a = res.moments[m]; if (!a) continue; locked++;
        const b = g.parsed && g.parsed.moments[m]; if (!b) continue; checked++;
        if (a[0] !== b[0] || a[1] !== b[1]) audit.push(`${s.id} ${m}: results.json ${a.join('-')} vs ESPN now ${b.join('-')}`);
      }
    }
    // Existing entries first and untouched; new finals appended. JSON.stringify keeps their key order and values.
    const merged = Object.assign({}, S.results, out);
    const nNew = Object.keys(out).length;
    return `<section class="admin"><h2>Commissioner</h2>
      <p>Copy this into <code>${F.results}</code> once games are final. Entries already in it are kept exactly as they are (closest-call peaks and lock times included); ${nNew ? `${nNew} new final${nNew > 1 ? 's' : ''} from ESPN added at the end` : 'no new finals from ESPN to add'}.</p>
      <textarea readonly rows="12" class="mono">${esc(JSON.stringify(merged, null, 2))}</textarea>
      <p>Audit (results.json vs ESPN): <b class="mono">${checked} of ${locked}</b> locked checkpoints checked${checked < locked ? ' (loading ESPN data for the rest…)' : ''}. ${audit.length ? `<b class="bad">${audit.map(esc).join('<br>')}</b>` : checked ? 'No differences.' : ''}</p>
      <p>Override entry for <code>${F.overrides}</code> (a list):</p><pre class="mono">{ "slot": "R1-G1", "moment": "Q3", "rows": 21, "cols": 14, "reason": "ESPN showed the wrong Q3 score", "at": "${new Date().toISOString().slice(0, 16)}" }</pre>
      <p>Cancelled game (its open checkpoints are never paid; dollars re-divide over the rest):</p><pre class="mono">{ "slot": "B07", "cancelled": true, "reason": "Game cancelled", "at": "${new Date().toISOString().slice(0, 16)}" }</pre>
      <p>Test links: <code>?now=2026-12-19T13:10:00-05:00</code> · <code>?seed=&lt;64 hex&gt;</code> (fake draw) · <code>?record=1</code> · <code>?replay=tests/fixtures/replay-synthetic.json&amp;speed=60</code> · <code>?pool=test</code></p></section>`;
  }

  function render() {
    if (!S.pool || !S.bracket || !Object.keys(S.games).length) return; // e.g. the install prompt firing before the first data load
    const r = (location.hash || '#/').slice(2).split('/');
    let body, sweat = null;
    if (r[0] === 'game' && r[2] === 'sweat') sweat = viewSweat(r[1]);
    if (sweat == null) SW.watch = null;
    document.documentElement.classList.toggle('sw-on', sweat != null);
    if (sweat != null) body = sweat;
    else if (r[0] === 'game') body = viewGame(r[1]);
    else if (r[0] === 'standings') { body = viewStandings(); setTimeout(runOutlook, 0); }
    else if (r[0] === 'me') body = viewPlayer(decodeURIComponent(r[1] || S.me || ''));
    else if (r[0] === 'rules') body = viewRules();
    else if (r[0] === 'model') body = viewModel();
    else body = viewHome();
    const routeKey = r.join('/');
    const html = sweat != null ? `<main class="swm">${body}</main>` : header() + `<main>${body}</main><footer class="mono">Scores from ESPN. Draw from drand. <a href="welcome.html">How it works</a> · <a href="#/rules">Rules</a></footer>`;
    // Nothing on screen changed (most polls): leave the page alone, so a tap never lands on a button that's being
    // replaced, open details stay open, and text selection survives. Only the "Updated 12s ago" counter moves.
    const sameKey = html.replace(/<span class="ago">[^<]*<\/span>/g, '');
    if (routeKey === S.lastRoute && sameKey === S.lastHtml) { const st = document.querySelector('.status'); if (st) st.innerHTML = statusLine(); chMount(); sbarWatch(); return; }
    S.lastHtml = sameKey;
    const keepY = window.scrollY;
    const before = {};
    if (routeKey === S.lastRoute) document.querySelectorAll('table.st tr[data-id]').forEach(tr => { before[tr.closest('table').className + '|' + tr.dataset.id] = { top: tr.getBoundingClientRect().top - tr.closest('table').getBoundingClientRect().top, pts: Number(tr.dataset.pts) }; });
    S.lastRoute = routeKey;
    $('#app').innerHTML = html;
    window.scrollTo(0, keepY);
    slideRows(before);
    paintStrips();
    chMount();
    sbarWatch();
  }
  // Sticky score bar: shown once the big score has scrolled off the top. A plain scroll check (cheap: two lookups)
  // works everywhere, including background tabs where IntersectionObserver callbacks can stall.
  function sbarWatch() {
    const bar = document.querySelector('.sbar'), board = document.querySelector('.ghead .board');
    if (bar && board) bar.classList.toggle('on', board.getBoundingClientRect().bottom < 0); // set before first paint so a re-render doesn't blink
  }
  window.addEventListener('scroll', sbarWatch, { passive: true });

  // Leaderboard slide (FLIP): rows start where they were and glide to their new place; points that went up flash "+n".
  function slideRows(before) {
    if (!Object.keys(before).length) return;
    const moving = [];
    document.querySelectorAll('table.st tr[data-id]').forEach(tr => {
      const b = before[tr.closest('table').className + '|' + tr.dataset.id]; if (!b) return;
      const dy = b.top - (tr.getBoundingClientRect().top - tr.closest('table').getBoundingClientRect().top), gain = Number(tr.dataset.pts) - b.pts;
      if (gain > 0) { const c = tr.querySelector('.pts'); if (c) { c.dataset.plus = '+' + money(gain); c.classList.add('bump'); } }
      if (Math.abs(dy) > 1 && !reduced()) { tr.style.transform = `translateY(${dy}px)`; tr.style.transition = 'none'; if (dy > 0) tr.classList.add('rising'); moving.push(tr); }
    });
    if (!moving.length) return;
    document.body.offsetHeight; // apply the start positions before animating
    moving.forEach((tr, i) => { tr.style.transition = `transform .9s cubic-bezier(.2,.8,.2,1) ${i * 40}ms`; tr.style.transform = ''; });
    setTimeout(() => moving.forEach(tr => { tr.classList.remove('rising'); tr.style.transition = ''; }), 1600);
  }

  // ---------- events ----------
  document.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const a = b.dataset.act;
    if (a === 'cell') { const i = Number(b.dataset.i); S.ui.sel = S.ui.sel === i ? null : i; render(); }
    else if (a === 'hl') { S.hl = S.hl === b.dataset.id ? '' : b.dataset.id; render(); }
    else if (a === 'hl-clear') { S.hl = ''; render(); }
    else if (a === 'ch-now') { chNow(b.dataset.slot); }
    else if (a === 'share') {
      const url = 'https://peytoned21.github.io/playoff-squares/#/me/' + encodeURIComponent(b.dataset.id);
      const title = `${nameOf(b.dataset.id)}'s playoff squares`;
      if (navigator.share) { try { await navigator.share({ title, url }); } catch (err) { /* cancelled */ } }
      else { try { await navigator.clipboard.writeText(url); b.textContent = 'Link copied'; } catch (err) { prompt('Copy this link', url); } }
    }
    else if (a === 'share-pay') sharePayout(b);
    else if (a === 'al-on') alertsOn();
    else if (a === 'al-off') alertsOff();
    else if (a === 'skip-grid') { const t = document.querySelector(matchMedia('(min-width: 900px)').matches ? '.gright' : '#after-grid'); if (t) { if (!t.hasAttribute('tabindex')) t.setAttribute('tabindex', '-1'); t.focus(); t.scrollIntoView({ block: 'start' }); } }
    else if (a === 'row-more') { S.ui.more[b.dataset.id] = !S.ui.more[b.dataset.id]; b.closest('tr').classList.toggle('more', S.ui.more[b.dataset.id]); b.setAttribute('aria-expanded', !!S.ui.more[b.dataset.id]); }
    else if (a === 'mr-all') { S.ui.mrAll = !S.ui.mrAll; render(); const x = document.querySelector('[data-act="mr-all"]'); if (x) x.focus({ preventScroll: true }); }
    else if (a === 'ol-all') { S.ui.olAll = true; renderOutlook(); const x = document.querySelector('table.ol tr.rest a'); if (x) x.focus({ preventScroll: true }); }
    else if (a === 'jump-me') { const r = document.querySelector('table.st tr.me'); if (r) { r.scrollIntoView({ block: 'center' }); r.classList.add('flash'); setTimeout(() => r.classList.remove('flash'), 1600); const l = r.querySelector('a'); if (l) l.focus({ preventScroll: true }); } }
    else if (a === 'me-change') { S.ui.pick = true; render(); const sel = document.querySelector('select[data-act="me"]'); if (sel) sel.focus(); }
    else if (a === 'set-me') { S.me = b.dataset.id; store.set('sq-me' + (TEST ? '-test' : ''), S.me); AL.looked = false; S.hl = ''; render(); }
    else if (a === 'odds-view') { S.odds.view = b.dataset.v; store.set('sq-view', S.odds.view); render(); ensureOdds(); }
    else if (a === 'ch-tab') { const box = b.closest('.pchart'); CH.tab[box.dataset.slot] = b.dataset.m; render(); }
    else if (a === 'rv-close') { FX.closeReveal(); location.hash = '#/'; }
    else if (a === 'reveal') FX.reveal(true);
    else if (a === 'refresh') { lastFiles = 0; S.lastErr = null; await reloadFiles(); tick(true); }
    else if (a === 'install' && installEvt) { installEvt.prompt(); installEvt = null; render(); }
    else if (a === 'tip-off') { store.set('sq-tip-off', '1'); render(); }
    else if (a === 'winless-off') { store.set('sq-winless-off-' + b.dataset.id, '1'); render(); }
    else if (a === 'away-off') { awayOff = true; noteSeen(true); render(); }
    else if (a === 'share-standings') shareBlob(b, standingsCard);
    else if (a === 'hist') { PG.hist = b.dataset.m; const h = document.getElementById('hist'); if (h) h.innerHTML = histOut(); }
    else if (a === 'rp-toggle') REPLAY.toggle();
    else if (a === 'rp-faster') REPLAY.faster();
    else if (a === 'rec-dl') REC.download();
    else if (a === 'rec-clear') REC.clear();
    else if (a === 'verify') {
      const out = $('#vres'); out.textContent = 'Fetching drand…';
      try {
        const j = await (await fetch(C.DRAND.url + S.pool.draw.round)).json();
        const sq = await C.assignSquares(j.randomness, S.players.map(p => p.id));
        let ok = j.randomness === S.randomness && sq.owners.every((o, i) => o === S.sq.owners[i]);
        for (const s of S.bracket.slots) { const dd = await C.drawDigits(j.randomness, s.id); ok = ok && dd.rows.join() === S.digits[s.id].rows.join() && dd.cols.join() === S.digits[s.id].cols.join(); }
        out.textContent = ok ? `Match: drand round ${j.round} gives exactly these squares and digits.` : 'MISMATCH: the published draw does not match drand. Tell the commissioner.';
        out.className = 'mono ' + (ok ? 'good' : 'bad');
      } catch (err) { out.textContent = 'Could not reach drand: ' + err.message; }
    }
  });
  document.addEventListener('input', e => { if (e.target.dataset && e.target.dataset.pg) pgInput(e.target); });
  document.addEventListener('change', e => {
    if (e.target.dataset && e.target.dataset.pg && e.target.tagName === 'SELECT') return pgInput(e.target);
    if (e.target.dataset.act === 'me') { S.ui.pick = false; S.me = e.target.value; store.set('sq-me' + (TEST ? '-test' : ''), S.me); AL.looked = false; render(); }
  });
  window.addEventListener('hashchange', () => { S.ui.sel = null; window.scrollTo(0, 0); render(); if (onHome()) noteSeen(); });
  setInterval(() => { const st = document.querySelector('.status'); if (st && !REPLAY.on) st.innerHTML = statusLine(); }, 5000);

  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});

  // Tapped alert: go to its game. sw.js leaves it in a cache (read on start and whenever the app comes forward) and sends a message.
  const goTapped = slot => { if (/^[A-Z0-9-]+$/.test(slot || '') && (!S.bracket || S.bracket.slots.some(s => s.id === slot))) location.hash = '#/game/' + slot; };
  async function checkTapped() {
    try {
      const c = await caches.open('tapped-alert'), r = await c.match('tapped'); if (!r) return;
      const d = await r.json(); await c.delete('tapped'); if (Date.now() - d.at < 60e3) goTapped(d.slot);
    } catch (e) { /* no cache here */ }
  }
  if ('serviceWorker' in navigator && 'caches' in window) {
    navigator.serviceWorker.addEventListener('message', e => { if (e.data && e.data.tapped) { goTapped(e.data.tapped); caches.open('tapped-alert').then(c => c.delete('tapped')).catch(() => {}); } });
    const look = () => { if (!document.hidden) [0, 600, 1800].forEach(ms => setTimeout(checkTapped, ms)); }; // the tap can land a moment after the app shows
    document.addEventListener('visibilitychange', look); window.addEventListener('pageshow', look);
  }

  // ---------- start ----------
  (async () => {
    try {
      [S.pool, S.bracket] = await Promise.all([getJSON(F.pool), getJSON(F.bracket)]);
      S.results = await getJSON(F.results, {});
      S.overrides = await getJSON(F.overrides, []);
    } catch (e) { $('#app').innerHTML = `<p class="note">Could not load the pool files (${esc(e.message)}). Try reloading.</p>`; return; }
    document.title = S.pool.title;
    S.players = S.pool.players.map((p, i) => ({ ...p, initials: (p.initials || p.name.slice(0, 2)).toUpperCase().slice(0, 3) }));
    S.players.slice().sort((a, b) => a.id < b.id ? -1 : 1).forEach((p, i) => { p.color = p.color || PALETTE[i % PALETTE.length]; });
    S.byId = Object.fromEntries(S.players.map(p => [p.id, p]));
    if (S.me && !S.byId[S.me]) S.me = '';
    await ensureDraw();
    if (S.pool.slush_cup.randomness && S.players.length) { compute(); S.slushWinner = await C.drawSlush(S.pool.slush_cup.randomness, C.slushTickets(S.standings.rows, S.pool.slush_cup.weighting)); }
    if (REC.on) { try { await REC.open(); } catch (e) { REC.on = false; } }
    compute(); render(); ensureOdds(); alertsLook();
    const firstKick = Math.min(...S.bracket.slots.map(kick));
    const deepLink = /^#\/(game|me|model|standings)/.test(location.hash) && now() >= firstKick;
    // Once the season has kicked off the draw is old news: it only plays from the Rules page.
    if (S.sq && !/^#\/rules/.test(location.hash) && !deepLink && now() < firstKick) FX.reveal();
    if (REPLAY.on) { if (S.byId[Q.get('me')]) S.me = Q.get('me'); await REPLAY.start(); } else tick(true);
  })();
  // Read-only hooks for tests (tests/browser-pregame.py): only with ?hooks=1.
  if (Q.get('hooks') === '1') window.__sq = { S, gameOdds, pregameCells, pregameSb, PROJ, ensureTables, FX, C, tryOutcomes, nearMisses, robbed, TeamColors, stripOf, goldOf, orderLive, ALT, SW, viewSweat, swOn, swLeft, render };
})();
// ==END APP==
