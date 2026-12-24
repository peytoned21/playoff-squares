#!/usr/bin/env node
// Grades the "what scores next" split of the forecast (SquaresOdds.predictRoutes) against real games.
//   node tools/odds/grade_next.js LABDATA_DIR '{"trainYears":[2017,...,2024],"testYears":[2025],"nTest":900,"n":1000,"step":5,"part":[0,1]}'
// For every tested snap: the model's chance that the next score before the quarter's payout is nothing / a field goal or
// a touchdown by either side / something else, against what happened. Reports log loss next to a no-model baseline
// (how often each thing happens with that much time left, measured on the same test games, which flatters the baseline),
// and calibration: when the model says 30%, how often it happens. "late" = 3:00 or less left, where sweat mode shows it.
const fs = require('fs'), zlib = require('zlib'), path = require('path');
const O = require(path.join(__dirname, '../../src/odds.js')), { fixClocks } = require(path.join(__dirname, 'clockfix.js'));
const [dir, js] = process.argv.slice(2), cfg = JSON.parse(js || '{}');
const TR = cfg.trainYears || [2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024], TE = cfg.testYears || [2025];
const read = f => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f))).toString());
const L = JSON.parse(fs.readFileSync(path.join(dir, 'lines.json'))), games = {};
for (const y of [...TR, ...TE].filter(y => y <= 2020)) for (const g of read(`compact-${y}.json.gz`)) games[g.id] = g;
for (const g of read('espn-2021-2025.json.gz')) if (TR.includes(g.yr) || TE.includes(g.yr)) games[g.id] = g;
const usable = g => g.ls && g.ls[0].length >= 4 && g.ls[1].length >= 4 && g.plays.length > 50 && g.drives.length > 8;
const all = Object.values(games).filter(usable).sort((a, b) => String(a.id).localeCompare(String(b.id)));
for (const g of all) { const x = L[g.id]; if (x) { const [h, t] = x; g.line = h < 0 ? `${g.ha} ${h}` : h > 0 ? `${g.aa} -${h}` : 'EVEN'; g.ou = t; } else { g.line = null; g.ou = null; } }
const tables = cfg.production ? JSON.parse(fs.readFileSync(path.join(__dirname, '../../data/odds-tables.json'))) : O.build(all.filter(g => TR.includes(g.yr)).map(fixClocks), {});
const part = cfg.part || [0, 1];
const test = all.filter(g => TE.includes(g.yr)).slice(0, cfg.nTest || 900).filter((g, i) => i % part[1] === part[0]);
const MOM = ['Q1', 'HALF', 'Q3', 'FINAL'], CATS = ['none', 'rFG', 'rTD', 'cFG', 'cTD', 'other'];
const cat = k => k === 'none' ? 'none' : /^[rc]3$/.test(k) ? k[0] + 'FG' : /^[rc][678]$/.test(k) ? k[0] + 'TD' : 'other';
// What really scored next in this period after play i (score before it: hs-as). A touchdown's try is folded in.
function actual(P, i, hs, as) {
  const per = P[i][0];
  for (let j = i; j < P.length && P[j][0] === per; j++) {
    const nh = Number.isFinite(P[j][6]) ? P[j][6] : hs, na = Number.isFinite(P[j][7]) ? P[j][7] : as;
    if (nh === hs && na === as) continue;
    const side = nh - hs > na - as ? 'r' : 'c'; let pts = side === 'r' ? nh - hs : na - as;
    if (pts === 6) for (let q = j + 1; q <= j + 3 && q < P.length && P[q][0] === per; q++) {
      const xh = Number.isFinite(P[q][6]) ? P[q][6] : nh, xa = Number.isFinite(P[q][7]) ? P[q][7] : na, d = side === 'r' ? xh - nh : xa - na;
      if (d === 1 || d === 2) { pts += d; break; } if (xh !== nh || xa !== na) break;
    }
    return side + pts;
  }
  return 'none';
}
const edges = [0.02, 0.05, 0.1, 0.2, 0.3, 0.45, 0.6, 0.8, 1.01];
const R = { rows: [], td: {} };
for (const g of test) {
  const imp = O.implied(g.line, g.ou, g.ha, g.aa), sb = imp ? [O.sbBin(imp[1]), O.sbBin(imp[0])] : null;
  const firstOff = g.drives.length ? g.drives[0][0] : -1, recv2 = firstOff >= 0 ? 1 - firstOff : -1, used = { 1: [0, 0], 2: [0, 0] };
  let hs = 0, as = 0; const P = g.plays, step = cfg.step || 5;
  for (let i = 0; i < P.length; i++) {
    const p = P[i]; if (p[0] < 1 || p[0] > 4) { if (Number.isFinite(p[6])) hs = p[6]; if (Number.isFinite(p[7])) as = p[7]; continue; }
    const t = O.gameT(p[0], p[1]), half = t < 1800 ? 1 : 2, left = p[0] * 900 - t;
    if (p[8] === 21 && p[2] >= 0) used[half][p[2]]++;
    // every `step`th snap, and every snap in the last 3:00 of a quarter (the window sweat mode uses)
    if (p[3] >= 1 && p[3] <= 4 && p[5] > 0 && p[2] >= 0 && (i % step === 0 || left <= 180)) {
      const st = { hs, as, recv2, T: t, off: p[2], down: p[3], dist: p[4], ytg: p[5], to: [3 - used[half][0], 3 - used[half][1]] }; if (sb) st.sb = sb;
      const m = MOM[p[0] - 1], pr = O.predictRoutes(tables, st, m, cfg.n || 1000), a = actual(P, i, hs, as), q = {};
      for (const c of CATS) q[c] = 0; for (const [k, v] of Object.entries(pr.routes)) q[cat(k)] += v.p;
      R.rows.push([left, i % step === 0 ? 1 : 0, cat(a), CATS.map(c => q[c])]);
      // the try, given a touchdown came next: model's split of 6 / 7 / 8 against what happened
      for (const s of ['r', 'c']) { const tot = [6, 7, 8].map(n => (pr.routes[s + n] || { p: 0 }).p); const sum = tot[0] + tot[1] + tot[2];
        if (sum > 0) { const o = R.td.model || (R.td.model = [0, 0, 0, 0]); tot.forEach((v, n) => { o[n] += v; }); o[3] += sum; } }
      if (/^[rc][678]$/.test(a)) { const o = R.td.real || (R.td.real = [0, 0, 0, 0]); o[+a[1] - 6]++; o[3]++; }
    }
    hs = Number.isFinite(p[6]) ? p[6] : hs; as = Number.isFinite(p[7]) ? p[7] : as;
  }
}
if (cfg.raw) { process.stdout.write(JSON.stringify({ games: test.length, R })); process.exit(0); }
