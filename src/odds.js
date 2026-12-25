// ==ODDS== Live square odds from the actual game state (drive model). Display only; never touches payouts.
// Tables are learned from past seasons' ESPN play-by-play (tools/odds/). Same input -> same numbers on every phone.
const SquaresOdds = (() => {
  const HALF = 1800, GAME = 3600, QTR = 900;
  const YTG = [5, 10, 20, 30, 40, 50, 60, 70, 80, 101];           // yards-to-end-zone bins (upper bounds)
  const ytgBin = y => { for (let i = 0; i < YTG.length; i++) if (y <= YTG[i]) return i; return YTG.length - 1; };
  const hbBin = left => left > 600 ? 0 : left > 300 ? 1 : left > 120 ? 2 : left > 60 ? 3 : 4;   // time left in the half
  const distBin = d => d <= 3 ? 0 : d <= 7 ? 1 : 2;
  // Late-game context from the offense's view (last 5 minutes of regulation only).
  const ctxBin = (T, diff) => T < 3300 ? 5 : diff <= -9 ? 0 : diff < 0 ? 1 : diff === 0 ? 2 : diff <= 8 ? 3 : 4;
  // A 17+ lead earlier in the second half (v3.4): teams far ahead run the ball and teams far behind throw it. Kept in extra
  // tables next to the unsplit ones, which take over when a split has fewer than XMIN past plays behind it; a split that is
  // thin at this betting line tries every line first. '' = not used (closer games, the first half, and the last 5 minutes,
  // which have ctxBin). Graded on 2024, 2025 and 2026: tools/odds/README.md.
  const XMIN = 100;
  const xBin = (T, diff) => T < HALF || T >= 3300 ? '' : diff <= -17 ? 'xa' : diff >= 17 ? 'xe' : '';
  const DUR = 30; // seconds per duration bin
  // Team strength from the betting line: "IU -7.5" with total 47.5 -> IU 27.5, opponent 20 expected points.
  function implied(line, ou, homeAbbr, awayAbbr) {
    if (!(ou > 0)) return null;
    const m = String(line || '').match(/^\s*([A-Za-z0-9&.'()-]+)\s+(-?\d+(?:\.\d+)?)\s*$/);
    if (!m) return /even|pk|pick/i.test(String(line || '')) ? [ou / 2, ou / 2] : null;
    const fav = m[1].toUpperCase(), x = Math.abs(Number(m[2]));
    const favPts = (ou + x) / 2, dogPts = (ou - x) / 2;
    if (fav === String(homeAbbr || '').toUpperCase()) return [favPts, dogPts];
    if (fav === String(awayAbbr || '').toUpperCase()) return [dogPts, favPts];
    return null;
  }
  // Same, from ESPN's odds object: a numeric home-team spread plus favorite flags, so no abbreviation matching
  // (ESPN writes "AF -7.5" for AFA). Returns [rows points, cols points].
  function impliedOdds(o, rowsIsHome) {
    const ou = Number(o && o.overUnder), sp = Number(o && o.spread);
    if (!(ou > 0) || !Number.isFinite(sp)) return null;
    const hf = o.homeTeamOdds && o.homeTeamOdds.favorite, af = o.awayTeamOdds && o.awayTeamOdds.favorite, x = Math.abs(sp);
    const homeFav = hf === true || af === false ? true : hf === false || af === true ? false : sp < 0;
    const home = homeFav ? (ou + x) / 2 : (ou - x) / 2, away = ou - home;
    return rowsIsHome ? [home, away] : [away, home];
  }
  const sbBin = pts => pts == null ? 'n' : pts < 18 ? 0 : pts < 24 ? 1 : pts < 30 ? 2 : pts < 36 ? 3 : 4;
  const toBin = (hb, to) => hb >= 3 ? (to > 0 ? 1 : 0) : 'x';

  // A touchdown whose try (kick or two-point) has not happened yet. ESPN posts the TD at +6 and only later adds
  // "kick attempt good" (or the two-point result) to the same play's text and the score.
  const patPending = lp => { if (!lp) return false; const tx = String(lp.text || ''); if (!/TOUCHDOWN/i.test(tx) || /nullified|no play|reversed/i.test(tx)) return false;
    const after = tx.split(/TOUCHDOWN/i).pop(); return !/kick attempt|extra point|\bPAT\b|two[- ]point|2[- ]?pt|conversion|kick\)|kick is|kick (good|failed|blocked|no good)/i.test(after) && !(lp.scoreValue >= 7); };
  // The team that scored that touchdown: the play's team, or the other one on a return or turnover TD.
  const patScorer = lp => { const id = lp && lp.team && lp.team.id != null ? String(lp.team.id) : null; if (!id) return null; return { id, flip: /intercept|fumble|recover|return/i.test(String(lp.text || '').split(/TOUCHDOWN/i)[0].slice(-160)) }; };
  function mulberry(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function hashSeed(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }

  // ---------- learning from past games ----------
  // game: { home, ls:[[h per period],[a per period]], fin:[h,a], plays:[[per,clock,offHome,down,dist,ytg,hs,as,type,scoring]], drives:[[offHome,sPer,sClock,sYtg,result,ePer,eClock]] }
  const gameT = (per, clock) => (per - 1) * QTR + (QTR - clock);
  const resultCat = r => /TD/.test(r) && !/MISSED/.test(r) ? 'S' : /FG/.test(r) && !/MISSED|BLOCK/.test(r) ? 'S' : /PUNT/.test(r) ? 'P' : /END OF (HALF|GAME)/.test(r) ? 'E' : 'T';

  function driveRows(g) {
    // Per drive: who had it, when it started/ended, where it started, and how the score changed.
    const byDrive = g.drives.map(() => []);
    for (const p of g.plays) if (p[10] != null && byDrive[p[10]]) byDrive[p[10]].push(p);
    const out = []; let hs = 0, as = 0;
    g.drives.forEach((d, k) => {
      const plays = byDrive[k];
      const startT = gameT(d[1], d[2]), endT = gameT(d[5] || d[1], d[6]);
      const h0 = hs, a0 = as;
      for (const p of plays) { if (Number.isFinite(p[6])) hs = p[6]; if (Number.isFinite(p[7])) as = p[7]; }
      const off = d[0];
      out.push({ off, startT, endT: Math.max(startT, endT), ytg: d[3], cat: resultCat(d[4]), offPts: off ? hs - h0 : as - a0, defPts: off ? as - a0 : hs - h0, h0, a0, plays });
    });
    return out;
  }

  function addCount(tab, key, val) { const m = tab[key] || (tab[key] = {}); m[val] = (m[val] || 0) + 1; }

  function build(games, opt = {}) {
    const useSB = opt.strength !== false, useTO = opt.timeouts !== false;
    const T = { play: {}, drive: {}, next: {}, ot: {}, freq: { Q1: new Array(100).fill(0), HALF: new Array(100).fill(0), Q3: new Array(100).fill(0), FINAL: new Array(100).fill(0) }, n: games.length };
    for (const g of games) {
      if (!g.ls || g.ls[0].length < 4) continue;
      const cum = side => { let s = 0; return g.ls[side].slice(0, 3).map(v => s += v); };
      const ch = cum(0), ca = cum(1);
      T.freq.Q1[(ch[0] % 10) * 10 + ca[0] % 10]++; T.freq.HALF[(ch[1] % 10) * 10 + ca[1] % 10]++; T.freq.Q3[(ch[2] % 10) * 10 + ca[2] % 10]++;
      T.freq.FINAL[(g.fin[0] % 10) * 10 + g.fin[1] % 10]++;
      if (g.ls[0].length > 4) { const rh = g.ls[0].slice(0, 4).reduce((a, b) => a + b, 0), ra = g.ls[1].slice(0, 4).reduce((a, b) => a + b, 0); if (rh === ra) addCount(T.ot, 'ot', `${g.fin[0] - rh}|${g.fin[1] - ra}`); }
      const dr = driveRows(g);
      const imp = useSB ? implied(g.line, g.ou, g.ha, g.aa) : null;
      const sbOf = off => imp ? sbBin(off ? imp[0] : imp[1]) : 'n';
      // timeouts used so far, per half, per team [away, home]
      const used = { 1: [0, 0], 2: [0, 0] };
      for (let k = 0; k < dr.length; k++) {
        const x = dr[k];
        if (x.startT >= GAME || x.ytg == null || x.ytg < 0) continue;
        const halfEnd = x.startT < HALF ? HALF : GAME;
        const dur = Math.min(Math.max(0, x.endT - x.startT), halfEnd - x.startT);
        const diff = x.off ? x.h0 - x.a0 : x.a0 - x.h0;
        const outcome = `${clampPts(x.offPts)}|${clampPts(x.defPts)}|${Math.floor(dur / DUR)}`;
        if (useSB && imp) { addCount(T.drive, `S${sbOf(x.off)}|${hbBin(halfEnd - x.startT)}|${ytgBin(x.ytg)}|${ctxBin(x.startT, diff)}`, outcome); addCount(T.drive, `S${sbOf(x.off)}|${hbBin(halfEnd - x.startT)}|${ytgBin(x.ytg)}`, outcome); }
        addCount(T.drive, `${hbBin(halfEnd - x.startT)}|${ytgBin(x.ytg)}|${ctxBin(x.startT, diff)}`, outcome);
        addCount(T.drive, `${hbBin(halfEnd - x.startT)}|${ytgBin(x.ytg)}`, outcome);
        addCount(T.drive, `${ytgBin(x.ytg)}`, outcome);
        const xd = xBin(x.startT, diff);
        if (xd) { const k = `${hbBin(halfEnd - x.startT)}|${ytgBin(x.ytg)}|${xd}`; addCount(T.drive, k, outcome); if (useSB && imp) addCount(T.drive, `S${sbOf(x.off)}|${k}`, outcome); }
        if (k > 0) addCount(T.next, `${dr[k - 1].cat}|${hbBin(halfEnd - x.startT)}`, ytgBin(x.ytg));
        // every play inside the drive: what the rest of this drive produced
        let hs = x.h0, as = x.a0;
        for (const p of x.plays) {
          const t = gameT(p[0], p[1]);
          const half = t < HALF ? 1 : 2;
          if (p[8] === 21 && p[2] >= 0 && p[0] <= 4) { used[half][p[2]]++; }
          if (p[3] >= 1 && p[3] <= 4 && p[5] > 0 && p[2] === x.off && t < GAME) {
            const he = t < HALF ? HALF : GAME;
            const d = Math.max(0, Math.min(x.endT, he) - t);
            const fh = x.h0 + (x.off ? x.offPts : x.defPts), fa = x.a0 + (x.off ? x.defPts : x.offPts);
            const remOff = x.off ? fh - hs : fa - as, remDef = x.off ? fa - as : fh - hs;
            const df = x.off ? hs - as : as - hs;
            const o = `${clampPts(remOff)}|${clampPts(remDef)}|${Math.floor(d / DUR)}`;
            const hb = hbBin(he - t), yb = ytgBin(p[5]);
            if (useSB && imp) {
              const sb = sbOf(x.off);
              if (useTO && hb >= 3) addCount(T.play, `S${sb}|T${toBin(hb, 3 - used[half][x.off])}|${hb}|${yb}|${p[3]}|${distBin(p[4])}|${ctxBin(t, df)}`, o);
              addCount(T.play, `S${sb}|${hb}|${yb}|${p[3]}|${distBin(p[4])}|${ctxBin(t, df)}`, o);
              addCount(T.play, `S${sb}|${hb}|${yb}|${p[3]}`, o);
            } else if (useTO && hb >= 3) addCount(T.play, `T${toBin(hb, 3 - used[half][x.off])}|${hb}|${yb}|${p[3]}|${distBin(p[4])}|${ctxBin(t, df)}`, o);
            addCount(T.play, `${hb}|${yb}|${p[3]}|${distBin(p[4])}|${ctxBin(t, df)}`, o);
            addCount(T.play, `${hb}|${yb}|${p[3]}|${distBin(p[4])}`, o);
            addCount(T.play, `${hb}|${yb}|${p[3]}`, o);
            addCount(T.play, `${yb}|${p[3]}`, o);
            const xp = xBin(t, df);
            if (xp) { const k = `${hb}|${yb}|${p[3]}|${distBin(p[4])}|${xp}`; addCount(T.play, k, o); if (useSB && imp) addCount(T.play, `S${sbOf(x.off)}|${k}`, o); }
          }
          if (Number.isFinite(p[6])) hs = p[6]; if (Number.isFinite(p[7])) as = p[7];
        }
      }
    }
    const out = compactTables(T); out.features = { strength: useSB, timeouts: useTO }; return out;
  }
  const clampPts = v => (v >= 0 && v <= 9) ? v : v > 9 ? 9 : 0;
  // Keep only keys with enough data; turn counts into cumulative arrays for fast sampling.
  function compactTables(T, min = 25) {
    const pack = tab => { const out = {}; for (const [k, m] of Object.entries(tab)) { const n = Object.values(m).reduce((a, b) => a + b, 0); if (n >= (/\|x[ae]$/.test(k) ? XMIN : min) || !k.includes('|') || k.split('|').length <= 1) out[k] = Object.entries(m).sort((a, b) => b[1] - a[1]); } return out; };
    return { v: 2, n: T.n, play: pack(T.play), drive: pack(T.drive), next: pack(T.next), ot: pack(T.ot), freq: T.freq };
  }

  // ---------- simulation ----------
  // Late in the 4th, coaches follow the standard two-point chart: after the TD's 6 points, trailing by 2, 5, 9, 12 or 16
  // means going for two (FBS success about 45%); otherwise kick (about 96%). Returns the try's points.
  const LATE = 3300, GO2 = new Set([-2, -5, -9, -12, -16]);
  const chartTry = (marginAfterSix, rnd) => GO2.has(marginAfterSix) ? (rnd() < .45 ? 2 : 0) : (rnd() < .96 ? 1 : 0);
  // How touchdowns were converted in the history, by game situation (the margin before the TD, last 5 minutes only):
  // [no points, kick, two-point]. Early on about 5/92/3%; trailing late, two-point tries are far more common.
  const PATR = new WeakMap();
  function patRates(tables, ctx) {
    let m = PATR.get(tables); if (!m) PATR.set(tables, m = {});
    if (m[ctx]) return m[ctx];
    const c = [0, 0, 0];
    for (const k in tables.drive) { const p = k.split('|'); if (p.length !== 3 || k[0] === 'S' || p[2] !== String(ctx)) continue;
      for (const [v, n] of tables.drive[k]) { const op = +v.split('|')[0]; if (op >= 6 && op <= 8) c[op - 6] += n; } }
    const s = c[0] + c[1] + c[2];
    return m[ctx] = s >= 50 ? c.map(x => x / s) : [.054, .921, .025];
  }
  function pick(list, rnd) { let tot = 0; for (const [, c] of list) tot += c; let r = rnd() * tot; for (const [v, c] of list) { r -= c; if (r < 0) return v; } return list[list.length - 1][0]; }
  // First key with enough history behind it (a situation seen only a few times gives wild, jumpy odds), else the broadest one found.
  const NSUM = new WeakMap(), nOf = l => { let v = NSUM.get(l); if (v == null) { v = l.reduce((a, e) => a + e[1], 0); NSUM.set(l, v); } return v; };
  function lookup(tab, keys, min = 1) { let last = null; for (const k of keys) if (k && tab[k]) { if (nOf(tab[k]) >= min) return tab[k]; last = tab[k]; } return last; }
  const parseO = s => { const [o, d, b] = s.split('|').map(Number); return [o, d, b]; };

  // state: { T: game seconds elapsed (0-3600), hs, as, off: 1 home / 0 away / -1 none, down, dist, ytg, recv2: side receiving 2nd-half kickoff or -1 }
  // moment: 'Q1' | 'HALF' | 'Q3' | 'FINAL'. Returns 100 probabilities indexed (home digit)*10 + (away digit).
  // Graded on 2025 games: the betting line helps early but hurts in the last 2 minutes of a half. It used to switch off
  // at 2:00, which made the odds jump there; now it fades out between 3:00 and 1:00 left in the half (a blend of the two
  // simulations). 2025, never used for tuning: last 2 min 1.151 -> 1.145, every other score a little better too.
  const FADE = [60, 180];
  // seedKey (optional): seeds the simulation from [state, moment, seedKey] instead of [state, moment, n], so the same
  // state gives the same numbers whatever n is (used by pregame()).
  function predict(tables, state, moment, n = 3000, seedKey) {
    const left = (state.T < HALF ? HALF : GAME) - state.T;
    if (!state.sb || left >= FADE[1]) return predictSim(tables, state, moment, n, seedKey);
    if (left <= FADE[0]) return predictSim(tables, { ...state, sb: null }, moment, n, seedKey);
    const w = (left - FADE[0]) / (FADE[1] - FADE[0]), a = predictSim(tables, state, moment, n, seedKey), b = predictSim(tables, { ...state, sb: null }, moment, n, seedKey);
    return a.map((v, i) => w * v + (1 - w) * b[i]);
  }

  // ---------- the one pregame number (Release 3.1, Dec 17) ----------
  // Every pregame chance on the site and in The Last Digit comes from here: the game page before kickoff, the Me page,
  // the outlook and facts.js (EVERYONE'S SHOT, luck, longshots). Fixed n, a seed that doesn't depend on n, and one
  // cache keyed by model version, team-strength bins and moment. Digits are applied afterwards with cellOdds, so the
  // cache is shared by every game with the same line bins. sb = [rows bin, cols bin] from pregameSb, or null (no line,
  // or the matchup isn't set yet: the model with no team strength).
  const PRE_N = 6000, PRE_V = 'pre1';
  const PRE_STATE = { T: 0, hs: 0, as: 0, off: -1, down: 0, dist: 10, ytg: 75, recv2: -1 };
  const preCache = new Map();
  const tablesVersion = tables => (tables && tables.built && tables.built.at) || 'v';
  function pregame(tables, sb, moment) {
    const key = `${PRE_V}|${tablesVersion(tables)}|${sb ? sb.join() : '-'}|${moment}`;
    if (!preCache.has(key)) preCache.set(key, predict(tables, sb ? { ...PRE_STATE, sb } : { ...PRE_STATE }, moment, PRE_N, PRE_V));
    return preCache.get(key);
  }
  // Team-strength bins [rows, cols] for a game before kickoff, the same way everywhere: ESPN's spread + total, else its
  // line text (or the bracket's fallback line), else a pickcenter entry from the game summary (facts.js only).
  function pregameSb(ev, rowsId, fallback, pickcenter) {
    const comp = ev && ev.competitions && ev.competitions[0]; if (!comp || rowsId == null) return null;
    const rows = (comp.competitors || []).find(c => String(c.team.id) === String(rowsId)), cols = (comp.competitors || []).find(c => c !== rows);
    if (!rows || !cols) return null;
    const od = (comp.odds && comp.odds[0]) || {}, fb = fallback || {};
    let imp = impliedOdds(od, rows.homeAway === 'home') || implied(od.details || fb.line, Number(od.overUnder) || Number(fb.ou), rows.team.abbreviation, cols.team.abbreviation);
    if (!imp && pickcenter) imp = impliedOdds(pickcenter, rows.homeAway === 'home');
    return imp ? { sb: [sbBin(imp[1]), sbBin(imp[0])], imp, line: od.details || fb.line || (pickcenter && pickcenter.details) || null, ou: Number(od.overUnder) || Number(fb.ou) || (pickcenter && Number(pickcenter.overUnder)) || null } : null;
  }
  // rec (optional): an object that collects the route of each run, { key: [runs that ended on each cell] }, keyed by the
  // first score before the payout: 'none', or the side that got the points + how many ('r7' = rows touchdown and kick,
  // 'c3' = cols field goal, 'r2' = rows safety). Recording draws no random numbers, so the chances are unchanged.
  function predictSim(tables, state, moment, n, seedKey, rec) {
    const Te = { Q1: QTR, HALF: HALF, Q3: HALF + QTR, FINAL: GAME }[moment];
    const MIN = tables.min || 1; // smallest sample a situation needs before it is used on its own
    const out = new Array(100).fill(0);
    const rnd = mulberry(hashSeed(JSON.stringify([state, moment, seedKey != null ? seedKey : n])));
    for (let s = 0; s < n; s++) {
      let { T, hs, as, off, down, dist, ytg } = state;
      let recv2 = state.recv2 >= 0 ? state.recv2 : (rnd() < .5 ? 1 : 0);
      let first = off >= 0 && down >= 1;
      // Between possessions (after a score, punt or turnover), start from the play table at 1st & 10: the same table the
      // first snap will use, so the odds don't lurch when that snap happens (graded on 2025: wobble down ~30%, last 2 min better).
      let kick = !first && off >= 0;
      if (kick) { first = true; down = 1; dist = 10; }
      // A touchdown waiting for its try: about 92% kicked good, 2% two-point good, 6% no points (FBS rates).
      if (state.pat === 1 || state.pat === 0) {
        const sd = state.pat === 1 ? hs - 6 - as : as - 6 - hs;
        let add;
        if (T >= LATE) add = chartTry(sd + 6, rnd);
        else { const pr = patRates(tables, ctxBin(T, sd)), r = rnd(); add = r < pr[1] ? 1 : r < pr[1] + pr[2] ? 2 : 0; }
        if (state.pat === 1) hs += add; else as += add;
      }
      let guard = 0, lastCat = null, route = 'none';
      while (T < Te && guard++ < 60) {
        const halfEnd = T < HALF ? HALF : GAME;
        // A new possession with only a few seconds left in a half: almost always the half just ends (a kickoff or one snap).
        // Only after a score (a kickoff comes first): history says 1.7% score again with 1-7 s left. After a punt or turnover
        // the team gets a real snap (Hail Mary, field goal), which the play table already handles.
        if (((kick && state.kick) || (!first && !kick && lastCat === 'S')) && halfEnd - T < 8 && rnd() < .98) { T = halfEnd; if (halfEnd === HALF && T < Te) { off = recv2; ytg = 75; continue; } break; }
        if (off < 0) { off = rnd() < .5 ? 1 : 0; ytg = 75; first = false; }
        const diff = off ? hs - as : as - hs;
        // Victory formation: a team ahead with the ball in the last 30 seconds of the game kneels it out (seen: B01, Tulsa
        // recovered a fumble at the KSU 6 up 29-23 with the clock running out; the play table had them scoring again 65%).
        // Release 3.3: only when kneeling can actually run the clock out. Kneels left before 4th down = 4 - down (3 on a
        // new possession); each takes ~2 s, and the clock runs ~38 s before the next snap unless the defense calls a
        // timeout; the 4th-down snap itself takes ~5 s. Defense timeouts unknown: assume none (the old rule). Still only
        // in the last 30 s, the window graded in v3.x (a wider window would need regrading with the lab data).
        if (!kick && halfEnd === GAME && diff > 0 && GAME - T <= 30) {
          const dn = first && down >= 1 && down <= 4 ? down : 1, k = 4 - dn, oto = state.to && state.to[1 - off] >= 0 ? state.to[1 - off] : 0;
          if (GAME - T <= 2 * k + 38 * Math.max(0, k - oto) + 5) break; // not on a kickoff: that team must kick first
        }
        const hb = hbBin(halfEnd - T), yb = ytgBin(ytg);
        let list;
        const sb = state.sb ? state.sb[off] : 'n', to = state.to ? state.to[off] : -1;
        const sk = sb !== 'n' && sb != null, tk = to >= 0 && hb >= 3;
        // The second-half margin split first (see xBin); tables without it (an older cached copy) just skip these keys.
        const xb = xBin(T, diff);
        if (first) list = lookup(tables.play, [
          xb && sk ? `S${sb}|${hb}|${yb}|${down}|${distBin(dist)}|${xb}` : '', xb ? `${hb}|${yb}|${down}|${distBin(dist)}|${xb}` : '',
          sk && tk ? `S${sb}|T${toBin(hb, to)}|${hb}|${yb}|${down}|${distBin(dist)}|${ctxBin(T, diff)}` : '',
          sk ? `S${sb}|${hb}|${yb}|${down}|${distBin(dist)}|${ctxBin(T, diff)}` : '', sk ? `S${sb}|${hb}|${yb}|${down}` : '',
          !sk && tk ? `T${toBin(hb, to)}|${hb}|${yb}|${down}|${distBin(dist)}|${ctxBin(T, diff)}` : '',
          `${hb}|${yb}|${down}|${distBin(dist)}|${ctxBin(T, diff)}`, `${hb}|${yb}|${down}|${distBin(dist)}`, `${hb}|${yb}|${down}`, `${yb}|${down}`], MIN);
        else list = lookup(tables.drive, [xb && sk ? `S${sb}|${hb}|${yb}|${xb}` : '', xb ? `${hb}|${yb}|${xb}` : '', sk ? `S${sb}|${hb}|${yb}|${ctxBin(T, diff)}` : '', sk ? `S${sb}|${hb}|${yb}` : '', `${hb}|${yb}|${ctxBin(T, diff)}`, `${hb}|${yb}`, `${yb}`], MIN);
        first = false; kick = false;
        let [op, dp, db] = parseO(pick(list, rnd));
        if (T >= LATE && op >= 6 && op <= 8) op = 6 + chartTry((off ? hs - as : as - hs) + 6, rnd);
        const dur = Math.min((db + rnd()) * DUR, halfEnd - T);
        const tEnd = T + dur;
        if (tEnd > Te) break;                     // the period ends before this drive finishes
        if (off) { hs += op; as += dp; } else { as += op; hs += dp; }
        if (rec && route === 'none' && (op > 0 || dp > 0)) route = op > 0 ? (off ? 'r' : 'c') + op : (off ? 'c' : 'r') + dp;
        T = tEnd;
        const cat = op >= 3 ? 'S' : dp > 0 ? 'S' : 'P'; lastCat = cat;
        if (T >= halfEnd - 1e-6 && halfEnd === HALF) { T = HALF; off = recv2; ytg = 75; continue; }
        if (T >= GAME) break;
        off = dp > 0 ? off : 1 - off;             // after a defensive score the scored-on team gets the kickoff
        const nl = tables.next[`${cat}|${hbBin(halfEnd - T)}`] || tables.next[`P|0`];
        ytg = nl ? YTG[Number(pick(nl, rnd))] - 3 : 70;
      }
      if (moment === 'FINAL' && hs === as && tables.ot.ot) {
        const [x, y] = pick(tables.ot.ot, rnd).split('|').map(Number);
        if (rnd() < .5) { hs += x; as += y; } else { hs += y; as += x; }
      }
      out[(hs % 10) * 10 + (as % 10)]++;
      if (rec) (rec[route] || (rec[route] = new Array(100).fill(0)))[(hs % 10) * 10 + (as % 10)]++;
    }
    return out.map(v => v / n);
  }
  // The same forecast as predict(), split by what scores first: { cells: predict()'s answer, routes: { key: { p, cells } } }
  // where p is the chance that route happens and cells[i] the chance it happens AND the payout lands on cell i (so the
  // routes' cells add up to `cells`). Same runs, same seed, same blend as predict(): nothing here can disagree with it.
  function predictRoutes(tables, state, moment, n = 3000, seedKey) {
    const left = (state.T < HALF ? HALF : GAME) - state.T, run = st => { const rec = {}; return { cells: predictSim(tables, st, moment, n, seedKey, rec), rec }; };
    let parts;
    if (!state.sb || left >= FADE[1]) parts = [[1, run(state)]];
    else if (left <= FADE[0]) parts = [[1, run({ ...state, sb: null })]];
    else { const w = (left - FADE[0]) / (FADE[1] - FADE[0]); parts = [[w, run(state)], [1 - w, run({ ...state, sb: null })]]; }
    const cells = new Array(100).fill(0), routes = {};
    for (const [w, r] of parts) {
      r.cells.forEach((v, i) => { cells[i] += w * v; });
      for (const [k, arr] of Object.entries(r.rec)) { const o = routes[k] || (routes[k] = { p: 0, cells: new Array(100).fill(0) }); arr.forEach((c, i) => { o.cells[i] += w * c / n; o.p += w * c / n; }); }
    }
    return { cells, routes };
  }

  // State from a live ESPN summary (play-by-play): last play's end situation.
  function stateFromSummary(sum) {
    const comp = sum.header.competitions[0];
    const home = String(comp.competitors.find(c => c.homeAway === 'home').team.id);
    const prev = (sum.drives && (sum.drives.current ? [...(sum.drives.previous || []), sum.drives.current] : sum.drives.previous)) || [];
    const last = prev.length ? prev[prev.length - 1] : null;
    const lp = last && last.plays && last.plays[last.plays.length - 1];
    if (!lp) return null;
    const e = lp.end || {}, per = lp.period ? lp.period.number : 1;
    const clk = (() => { const m = String((lp.clock || {}).displayValue || '15:00').match(/(\d+):(\d+)/); return m ? +m[1] * 60 + +m[2] : 900; })();
    const first = prev[0], firstOff = first && first.team ? (String(first.team.id) === home ? 1 : 0) : -1;
    return { T: Math.min(GAME, gameT(per, clk)), hs: Number(lp.homeScore) || 0, as: Number(lp.awayScore) || 0,
      off: e.team ? (String(e.team.id) === home ? 1 : 0) : -1, down: e.down || 0, dist: e.distance || 10, ytg: e.yardsToEndzone > 0 ? e.yardsToEndzone : 75,
      recv2: firstOff >= 0 ? 1 - firstOff : -1 };
  }

  // State from the live ESPN scoreboard event (what the site already polls). Scores, possession and the digit
  // pair are from the ROWS team's point of view: index (rows digit)*10 + (cols digit).
  function stateFromScoreboard(ev, rowsId, opts = {}) {
    const comp = ev.competitions[0], st = ev.status || comp.status, t = st.type || {};
    const rows = comp.competitors.find(c => String(c.team.id) === String(rowsId)), cols = comp.competitors.find(c => c !== rows);
    if (!rows || !cols) return null;
    if (t.state === 'pre') { const o = { ...PRE_STATE }, L = pregameSb(ev, rowsId, opts.line); if (L) o.sb = L.sb; return o; }
    const per = st.period || 1, dc = String(st.displayClock || '0:00'), m = dc.match(/(\d+):(\d+)/), ss = dc.match(/^\s*(\d+(?:\.\d+)?)\s*$/);
    // Prefer ESPN's numeric clock (seconds); displayClock can read "40.0" instead of "0:40" late in a quarter.
    const clk = Number.isFinite(Number(st.clock)) && st.clock !== null && st.clock !== '' ? Math.max(0, Math.min(QTR, Number(st.clock))) : m ? +m[1] * 60 + +m[2] : ss ? Math.floor(+ss[1]) : 0;
    let T = Math.min(GAME, gameT(per, clk));
    if (t.name === 'STATUS_HALFTIME') T = HALF;
    if (t.name === 'STATUS_END_PERIOD') T = Math.min(GAME, per * QTR);
    if (per > 4) T = GAME;
    const s = comp.situation || {};
    let off = -1, ytg = 75;
    if (s.possession != null && s.possession !== '') off = String(s.possession) === String(rows.team.id) ? 1 : String(s.possession) === String(cols.team.id) ? 0 : -1;
    const pt = String(s.possessionText || ''), mm = pt.match(/^\s*([A-Za-z0-9&.'()-]+)\s+(\d+)\s*$/);
    if (off >= 0) {
      // possessionText's team code can differ from team.abbreviation ("BUF 37" vs "BUFF"), so match loosely and
      // fall back to yardLine, which ESPN measures from the home goal line (UNT own 37 = 37; BUF own 37 = 63).
      const ab = t => String(t.team.abbreviation || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      const offA = ab(off ? rows : cols), defA = ab(off ? cols : rows);
      const same = (x, a) => !!a && (x === a || (x.length >= 2 && a.length >= 2 && (a.startsWith(x) || x.startsWith(a))));
      const side = mm ? mm[1].toUpperCase().replace(/[^A-Z0-9]/g, '') : '', yl = mm ? +mm[2] : NaN;
      const isOff = mm && same(side, offA), isDef = mm && same(side, defA);
      const homeOff = (off ? rows : cols).homeAway === 'home';
      if (mm && isOff !== isDef) ytg = isOff ? 100 - yl : yl;
      else if (s.yardsToEndzone > 0) ytg = s.yardsToEndzone;
      else if (Number(s.yardLine) > 0 && Number(s.yardLine) < 100) ytg = homeOff ? 100 - Number(s.yardLine) : Number(s.yardLine);
      else if (/\b50\b/.test(pt)) ytg = 50;
    }
    const out = { T, hs: Number(rows.score) || 0, as: Number(cols.score) || 0, off, down: s.down > 0 && s.down <= 4 ? s.down : 0, dist: s.distance > 0 ? s.distance : 10, ytg: Math.max(1, Math.min(99, ytg)), recv2: -1 };
    // Right after a score (kickoff to come): the "seconds left in a half" rule applies only then.
    if (s.lastPlay && (s.lastPlay.scoringPlay || s.lastPlay.scoreValue > 0) && !(s.down >= 1 && s.down <= 4)) out.kick = true;
    // Team strength from the betting line (live feed first, then a stored fallback {line, ou}). Index 1 = rows team, 0 = cols.
    const od = (comp.odds && comp.odds[0]) || {}, fb = opts.line || {};
    const line = od.details || fb.line, ou = Number(od.overUnder) || Number(fb.ou);
    const imp = impliedOdds(od, rows.homeAway === 'home') || implied(line, ou, rows.team.abbreviation, cols.team.abbreviation);
    if (imp) out.sb = [sbBin(imp[1]), sbBin(imp[0])];
    // Timeouts left (only used in the last 2 minutes of a half).
    const homeRows = rows.homeAway === 'home', ht = Number(s.homeTimeouts), at = Number(s.awayTimeouts);
    if (Number.isFinite(ht) && Number.isFinite(at) && ht >= 0 && at >= 0) out.to = homeRows ? [at, ht] : [ht, at];
    if (opts.recv2 === 0 || opts.recv2 === 1) out.recv2 = opts.recv2;
    // Touchdown just scored, try not yet taken: count the try, then the other team receives the kickoff.
    // (Without this, the feed still shows the scoring team at the 3-yard line and the model replays a drive from there.)
    if (patPending(s.lastPlay) && t.state === 'in') {
      const sc = patScorer(s.lastPlay); let side = sc ? (sc.id === String(rows.team.id) ? 1 : sc.id === String(cols.team.id) ? 0 : -1) : -1;
      if (side >= 0 && sc.flip) side = 1 - side;
      if (side >= 0) { out.pat = side; out.off = 1 - side; out.down = 0; out.dist = 10; out.ytg = 75; out.kick = true; }
    }
    // ESPN drops possession after a timeout (and some penalties): 24 of 24 timeouts on Dec 15 had no team.
    // Keep the last known ball (opts.prev, a state this function returned earlier for the same game) while the
    // score is unchanged, it's the same half, no kickoff is coming and under 2 game minutes have passed.
    const pv = opts.prev;
    if (out.off < 0 && t.state === 'in' && !out.kick && pv && pv.off >= 0 && !pv.kick && pv.hs === out.hs && pv.as === out.as
      && (pv.T < HALF) === (out.T < HALF) && out.T >= pv.T && out.T - pv.T <= 120 && per <= 4) {
      Object.assign(out, { off: pv.off, down: pv.down, dist: pv.dist, ytg: pv.ytg, held: true });
    }
    return out;
  }
  // Probabilities per grid cell (0-99, A1 = 0) for one moment, given the game's drawn digits.
  function cellOdds(pairProbs, digits) { const out = new Array(100); for (let i = 0; i < 100; i++) out[i] = pairProbs[digits.rows[Math.floor(i / 10)] * 10 + digits.cols[i % 10]]; return out; }

  // Every play of a game as a model state, from ESPN's summary (play-by-play), oriented so index 1 / "hs" is the ROWS team.
  // Used to draw how each square's chance moved through a quarter. rowsIsHome: is the rows team ESPN's home team.
  // Game time for every play: { snap, end, est } (seconds into the game). ESPN stamps a play with the clock at its snap,
  // and in thin feeds only the first play of a drive gets a clock at all (B01: a 13-play drive all at 14:15). Fixed
  // points: a play whose clock is new or written "(mm:ss)" in its text, a drive's end clock, the end of a period. A play
  // ends when the next one snaps. Between fixed points, end times follow ESPN's real-world timestamp (wallclock) for each
  // play, or even spacing without one; est marks a play whose snap time was worked out this way.
  const clockOf = (T, per) => { const r = Math.max(0, Math.min(QTR, Math.round(Math.min(per, 4) * QTR - T))); return `${Math.floor(r / 60)}:${String(r % 60).padStart(2, '0')}`; };
  function playTimes(plays) {
    const sec = q => { const m = String((q.clock || {}).displayValue || '0:00').match(/(\d+):(\d+)/); return m ? +m[1] * 60 + +m[2] : 0; };
    const n = plays.length, per = plays.map(p => p.period.number), raw = plays.map(p => gameT(p.period.number, sec(p)));
    const wall = plays.map(p => { const w = Date.parse(p.wallclock || ''); return Number.isFinite(w) ? w : null; });
    const noClock = /kickoff|extra point|two-point|2pt|timeout|end of|end period|official/i;
    const stamped = plays.map((p, i) => i === 0 || per[i] !== per[i - 1] || raw[i] !== raw[i - 1] || /^\s*\(\d+:\d\d\)/.test(String(p.text || '')) || noClock.test(String((p.type || {}).text || ''))
      // a NO PLAY penalty posted right after a score, at the score's clock, happened before it: leave it at that clock
      || (/NO PLAY/i.test(String(p.text || '')) && i > 1 && (plays[i - 1].homeScore !== plays[i - 2].homeScore || plays[i - 1].awayScore !== plays[i - 2].awayScore)));
    // Known end times.
    const end = new Array(n).fill(null);
    for (let i = 0; i < n; i++) {
      const tt = String((plays[i].type || {}).text || '');
      if (/end of|end period/i.test(tt)) { end[i] = Math.min(GAME, per[i] * QTR); continue; }
      if (/timeout/i.test(tt) && stamped[i]) { end[i] = raw[i]; continue; } // the clock is stopped
      const de = plays[i]._dEnd;
      if (de && de.period.number === per[i]) { end[i] = gameT(per[i], sec(de)); continue; }
      const j = i + 1;
      if (j < n && per[j] === per[i] && stamped[j]) end[i] = raw[j];
    }
    // Interpolate the rest, within a period, between the nearest known ends. Each play's share is the real time since
    // the play before it (wallclock), capped at 45 s so a TV break or review doesn't count as game time; 25 s without one.
    const gap = k => { const w0 = wall[k - 1], w1 = wall[k]; return w0 != null && w1 != null && w1 >= w0 ? Math.max(1, Math.min(45, (w1 - w0) / 1000)) : 25; };
    for (let i = 0; i < n; i++) {
      if (end[i] != null) continue;
      const a = i - 1; // end[a] is known or already filled (left to right)
      const At = a >= 0 && per[a] === per[i] ? end[a] : raw[i];
      let b = i + 1; while (b < n && per[b] === per[i] && end[b] == null) b++;
      if (!(b < n && per[b] === per[i])) { end[i] = Math.max(raw[i], At); continue; } // nothing later yet (live): keep the snap
      let tot = 0; for (let k = i; k <= b; k++) tot += gap(k);
      end[i] = At + gap(i) / tot * (end[b] - At);
    }
    // Snap = the stamped clock, else the previous play's end. Keep both in order within a period.
    const out = [];
    for (let i = 0; i < n; i++) {
      const est = !stamped[i] && i > 0 && per[i - 1] === per[i];
      let snap = est ? end[i - 1] : raw[i];
      if (out.length && per[i - 1] === per[i]) snap = Math.max(snap, out[i - 1].end); // a stale clock (kickoff after a drive) can't go back
      const e = Math.max(snap, end[i] == null ? snap : end[i]);
      out.push({ snap, end: e, est });
    }
    return out.map(o => ({ snap: Math.round(o.snap), end: Math.round(o.end), est: o.est }));
  }
  function timelineFromSummary(sum, rowsIsHome) {
    const comp = sum.header.competitions[0], R = !!rowsIsHome;
    const H = comp.competitors.find(c => c.homeAway === 'home'), A = comp.competitors.find(c => c.homeAway === 'away');
    const hid = String(H.team.id);
    const pc = (sum.pickcenter || []).find(x => x && x.details) || (comp.odds || [])[0] || {};
    const imp = impliedOdds(pc, true) || implied(pc.details, Number(pc.overUnder), H.team.abbreviation, A.team.abbreviation);
    const sb = imp ? (R ? [sbBin(imp[1]), sbBin(imp[0])] : [sbBin(imp[0]), sbBin(imp[1])]) : null;
    const dr = sum.drives || {}, seen = new Set();
    const plays = [...(dr.previous || []), ...(dr.current ? [dr.current] : [])]
      .flatMap(d => (d.plays || []).map((p, i, a) => i === a.length - 1 && d.end && d.end.clock && d.end.period ? { ...p, _dEnd: d.end } : p))
      .filter(p => p.period && p.clock && !seen.has(p.id) && seen.add(p.id))
      // ESPN sometimes re-lists a stretch of plays under new ids while it corrects the feed (seen at Army-Navy halftime).
      .filter((p, i, all) => { const k = `${p.period.number}|${p.clock.displayValue}|${p.text}`; return all.findIndex(q => `${q.period.number}|${q.clock.displayValue}|${q.text}` === k) === i; })
      // While ESPN rewrites a stretch, entries land far out of place (seen: "End of Half" before the last drive, a 0:03 run
      // between two 1:12 plays). Drop an end-of-period entry that isn't its period's last, and a play whose clock is more
      // than 20 seconds later in the game than the plays on both sides of it.
      .filter((p, i, all) => {
        const sec = q => { const m = String(q.clock.displayValue || '0:00').match(/(\d+):(\d+)/); return m ? +m[1] * 60 + +m[2] : 0; };
        const nx = all[i + 1], pv = all[i - 1], per = p.period.number;
        if (/^end of (half|period|quarter|\d)/i.test(String(p.text || '')) && nx && nx.period.number === per) return false;
        if (!nx || !pv || nx.period.number !== per || pv.period.number !== per) return true;
        return !(sec(p) < sec(pv) - 20 && sec(p) < sec(nx) - 20);
      });
    // Clean the score: ESPN sometimes shows a score on one play that disappears on the next (seen: 3-0 on a penalty,
    // then 0-0). Scores never go down, so a score a later play takes back was not real.
    const clean = key => { const v = plays.map(p => Number.isFinite(Number(p[key])) && p[key] !== '' && p[key] != null ? Number(p[key]) : null);
      for (let i = 1; i < v.length; i++) if (v[i] == null) v[i] = v[i - 1]; if (v.length && v[0] == null) v[0] = 0;
      for (let i = 1; i < v.length - 1; i++) if (v[i] < v[i - 1] && v[i + 1] >= v[i - 1]) v[i] = v[i - 1]; // one-play dip
      for (let i = v.length - 2; i >= 0; i--) v[i] = Math.min(v[i], v[i + 1]);                              // a score a later play takes back
      return v; };
    const HS = clean('homeScore'), AS = clean('awayScore');
    // The other way round: a real score wiped because ESPN never updated the plays listed after it (B11, Dec 23: a field goal
    // at 7-3, then five plays still at 7-0). ESPN's official quarter score settles it: when it is higher than the cleaned
    // play-by-play and scoring plays in that quarter reach exactly that score, they count from there on. Otherwise nothing changes.
    const restore = (v, key, c) => { let off = 0;
      (c.linescores || []).slice(0, 4).forEach((l, q) => {
        off += Number(l.value ?? l.displayValue) || 0;
        const idx = plays.map((p, i) => i).filter(i => plays[i].period.number === q + 1); if (!idx.length || v[idx[idx.length - 1]] >= off) return;
        const hits = idx.filter(i => plays[i].scoringPlay === true && Number(plays[i][key]) > v[i] && Number(plays[i][key]) <= off);
        if (!hits.length || Number(plays[hits[hits.length - 1]][key]) !== off) return;
        for (const i of hits) for (let j = i; j < v.length; j++) v[j] = Math.max(v[j], Number(plays[i][key]));
      }); };
    restore(HS, 'homeScore', H); restore(AS, 'awayScore', A);
    const TT = playTimes(plays);
    const used = { 1: [0, 0], 2: [0, 0] }; // [home, away] timeouts used per half
    let ph = 0, pa = 0;
    const out = [];
    plays.forEach((p, ix) => {
      const per = p.period.number, m = String(p.clock.displayValue || '0:00').match(/(\d+):(\d+)/), clk = m ? +m[1] * 60 + +m[2] : 0;
      let T = Math.min(GAME, TT[ix] ? TT[ix].snap : gameT(per, clk)); const half = per <= 2 ? 1 : 2;
      if (out.length && out[out.length - 1].per === per && T < out[out.length - 1].T) T = out[out.length - 1].T; // ESPN lists a few plays out of clock order
      if (p.type && Number(p.type.id) === 21 && p.start && p.start.team && per <= 4) used[half][String(p.start.team.id) === hid ? 0 : 1]++;
      const h = HS[ix], a = AS[ix];
      const e = p.end || {}, offH = e.team && e.team.id != null ? (String(e.team.id) === hid ? 1 : 0) : -1;
      const st = { T, hs: R ? h : a, as: R ? a : h, off: offH < 0 ? -1 : R ? offH : 1 - offH,
        down: e.down >= 1 && e.down <= 4 ? e.down : 0, dist: e.distance > 0 ? e.distance : 10, ytg: e.yardsToEndzone > 0 ? Math.min(99, e.yardsToEndzone) : 75, recv2: -1 };
      // Timeouts and end-of-period entries carry no real field position (ESPN gives down 0 and a wrong yard line): keep the last play's situation.
      const prevSt = out.length ? out[out.length - 1].st : null, tt = String((p.type || {}).text || '');
      if (prevSt && (/timeout|end of|end period|official/i.test(tt) || (p.type && Number(p.type.id) === 21) || offH < 0)) { st.off = prevSt.off; st.down = prevSt.down; st.dist = prevSt.dist; st.ytg = prevSt.ytg; }
      // Kickoffs, punts and turnovers end with no down, and ESPN's yards-to-go there can be from the wrong side
      // (seen: Navy recovers at its own 30, play says 30 to go). Take the spot from the next play's start instead.
      else if (!(e.down >= 1 && e.down <= 4) && offH >= 0) {
        const nx = plays[ix + 1], ns = nx && nx.start;
        const ok = ns && ns.team && ns.team.id != null && (String(ns.team.id) === hid ? 1 : 0) === offH && ns.yardsToEndzone > 0;
        st.ytg = ok ? Math.min(99, ns.yardsToEndzone) : 75; st.down = 0; st.dist = 10;
      }
      // A "NO PLAY" penalty ESPN posts after a score at the same clock happened before the score: keep the post-score situation.
      const lastOut = out[out.length - 1];
      if (lastOut && lastOut.score && /NO PLAY/i.test(String(p.text || '')) && T === lastOut.T) { st.off = prevSt.off; st.down = prevSt.down; st.dist = prevSt.dist; st.ytg = prevSt.ytg; }
      if (sb) st.sb = sb;
      if (per <= 4) { const u = used[half]; st.to = R ? [Math.max(0, 3 - u[1]), Math.max(0, 3 - u[0])] : [Math.max(0, 3 - u[0]), Math.max(0, 3 - u[1])]; }
      // who scored on this play, from the score change (rows/cols), and how much
      const dh = h - ph, da = a - pa; ph = h; pa = a;
      const dRows = R ? dh : da, dCols = R ? da : dh;
      const score = dRows > 0 ? { side: 'rows', pts: dRows } : dCols > 0 ? { side: 'cols', pts: dCols } : null;
      // After a score the other team receives the kickoff (after a safety, the team that scored does).
      // A touchdown play still at +6 (its try not posted yet): count the try in the odds.
      if (score && score.pts === 6 && patPending({ text: p.text, scoreValue: p.scoreValue })) { st.pat = score.side === 'rows' ? 1 : 0; st.off = 1 - st.pat; st.down = 0; st.dist = 10; st.ytg = 75; st.kick = true; }
      if (score && !(e.down >= 1 && e.down <= 4)) { const scorer = score.side === 'rows' ? 1 : 0; const safety = score.pts === 2 && prevSt && prevSt.off === 1 - scorer; st.off = safety ? scorer : 1 - scorer; st.down = 0; st.dist = 10; st.ytg = 75; st.kick = true; }
      if (TT[ix] && TT[ix].end > st.T) st.T = Math.min(GAME, TT[ix].end);
      const pt = { id: String(p.id), per, clock: TT[ix] && TT[ix].est ? clockOf(T, per) : p.clock.displayValue, est: !!(TT[ix] && TT[ix].est), T, st, score, text: String(p.text || ''), wall: p.wallclock || null };
      if (/timeout/i.test(tt)) pt.stop = true;
      out.push(pt);
    });
    // After each play, the state's clock is the next play's snap. Not after a timeout: the clock is stopped, and ESPN can
    // stamp the next play with its END (B03: timeout at 0:03, then a field goal stamped 0:00 as time expired, which made
    // the half look over at 14-0 and gave Brett 100% for it). Release 3.3, Dec 17.
    for (let i = 0; i < out.length - 1; i++) { const a = out[i], b = out[i + 1]; if (!a.stop && b.per === a.per && b.T > a.st.T) a.st.T = b.T; }
    const t = (comp.status || {}).type || {};
    // Official quarter scores (cumulative, rows/cols) from the same feed. The scoreboard decides payouts; the chart's
    // end point uses these too, and flags a quarter where the play-by-play disagrees (e.g. a score ESPN dropped).
    const cst = comp.status || {}, ctn = (cst.type || {}).name, perDone = k => ctn === 'STATUS_HALFTIME' ? k <= 2 : cst.period > k || (cst.period === k && ctn === 'STATUS_END_PERIOD');
    const lsOf = c => { let a = 0; return (c.linescores || []).map(l => a += Number(l.value ?? l.displayValue) || 0); };
    const ls = { rows: lsOf(R ? H : A), cols: lsOf(R ? A : H) }, mismatch = {};
    for (let k = 1; k <= 4; k++) {
      if (ls.rows[k - 1] == null || ls.cols[k - 1] == null || !(out.some(p => p.per > k) || perDone(k))) continue;
      const last = out.filter(p => p.per <= k).pop();
      if (last && (last.st.hs !== ls.rows[k - 1] || last.st.as !== ls.cols[k - 1])) mismatch[k] = true;
    }
    const doneThrough = [1, 2, 3].filter(perDone).pop() || 0;
    return { plays: out, final: !!t.completed, sb, ls, mismatch, doneThrough };
  }
  // The points to draw for one payout moment: its quarter, from the state when the quarter began to its end.
  // Each point: { T, st, play }. Once the quarter is over a last point sits at its end (the score is then certain).
  // The scoreboard's down and distance can trail the play-by-play around a change of possession (WMU-TXST, Dec 21: "4th & 13
  // at WMU 35" for a minute after the punt, then the old down with the new spot). When it still shows a situation the
  // play-by-play has already moved past, at the same score and clock, take the newest play's situation instead.
  function catchUp(state, tl) {
    const ps = tl && tl.plays, n = ps ? ps.length : 0;
    if (!state || state.off < 0 || state.pat != null || state.kick || n < 2) return state;
    const lp = ps[n - 1], a = lp.st;
    if (lp.per > 4 || a.off < 0 || a.pat != null || a.hs !== state.hs || a.as !== state.as || Math.abs(state.T - a.T) > 10) return state;
    const same = (x, y) => x.off === y.off && x.down === y.down && Math.abs(x.ytg - y.ytg) <= 1 && (x.dist === y.dist || !x.down);
    if (same(state, a)) return state;
    const older = ps.slice(Math.max(0, n - 4), n - 1).filter(p => p.per === lp.per && p.st.down >= 1).map(p => p.st);
    const past = older.some(o => same(state, o));
    const pv = older[older.length - 1], half = !!pv && state.down === 4 && pv.down === 4 && pv.off === state.off && a.off !== state.off; // the ball changed hands on 4th down
    return past || half ? { ...state, off: a.off, down: a.down, dist: a.dist, ytg: a.ytg, ...(a.kick ? { kick: true } : {}) } : state;
  }
  const otAhead = st => !!st && st.T >= GAME && st.hs !== st.as;
  function windowPoints(tl, moment, final) {
    const k = { Q1: 1, HALF: 2, Q3: 3, FINAL: 4 }[moment], start = (k - 1) * QTR, end = k * QTR;
    // Overtime with one team ahead isn't modeled (the sim would call the current score final at 100% while the other
    // team still gets its possession), so those plays are left out; tied OT moments use the OT table. Dec 17 audit.
    const before = tl.plays.filter(p => p.per < k), inside = tl.plays.filter(p => k === 4 ? p.per === 4 || (p.per > 4 && !otAhead(p.st)) : p.per === k);
    if (!inside.length && !before.length && k > 1) return [];
    if (!inside.length && k > 1 && !tl.plays.some(p => p.per >= k)) return [];
    const pts = [];
    const b = before[before.length - 1];
    pts.push({ T: start, st: b ? { ...b.st, T: start } : { T: 0, hs: 0, as: 0, off: -1, down: 0, dist: 10, ytg: 75, recv2: -1, ...(tl.sb ? { sb: tl.sb } : {}) }, play: b ? null : { kickoff: true } });
    for (const p of inside) pts.push({ T: Math.max(start, Math.min(end, p.T)), st: p.st, play: p });
    const over = k === 4 ? (final ?? tl.final) : tl.plays.some(p => p.per > k) || (tl.doneThrough || 0) >= k;
    // The closing point carries the real final score: in OT that is the last play overall, even if it was left out above.
    if (over) { const last = (k === 4 && tl.plays.length ? tl.plays[tl.plays.length - 1] : null) || inside[inside.length - 1] || b; if (last) {
      const st = { ...last.st, T: k === 4 ? GAME : end, off: -1 };
      if (k < 4 && tl.ls && tl.ls.rows[k - 1] != null && tl.ls.cols[k - 1] != null) { st.hs = tl.ls.rows[k - 1]; st.as = tl.ls.cols[k - 1]; }
      pts.push({ T: end, st, play: { end: true }, done: true }); } }
    return pts;
  }

  return { otAhead, catchUp, build, predict, predictRoutes, pregame, pregameSb, PRE_N, PRE_V, stateFromSummary, stateFromScoreboard, cellOdds, gameT, ytgBin, hbBin, implied, impliedOdds, sbBin, timelineFromSummary, windowPoints };
})();
if (typeof module !== 'undefined') module.exports = SquaresOdds;
// ==END ODDS==
