#!/usr/bin/env node
// Experiment (Dec 24, 2026): does the score margin help before the last 5 minutes of the 4th? See README "Margin earlier".
//   node tools/odds/grade_margin.js LABDATA_DIR '{"test":2025,"train":[2017,...,2024],"models":["base","q4"],"n":1000,"out":"rows.jsonl"}'
// Every model is src/odds.js at 0381c8b with a small patch, so nothing here can drift from the site's model. Same games, states and
// seeds for every model. One line per game to `out`; tools/odds/grade_margin_report.js makes the tables.
//
// Variants, fixed BEFORE any test result was seen:
//   q4, h2          literal: ctxBin starts at T=2700 / T=1800 with today's five bins (<=-9, -8..-1, 0, 1..8, >=9) and the
//                   existing fallbacks (25 samples).
//   q4w, h2w        extra "x" keys from 2700 / 1800 to 3300 with bins <=-17, -16..-9, -8..8, 9..16, >=17; a key needs 100
//                   samples, else today's unsplit table (a 17+ key without enough games at that line tries all lines first).
//   q4b, h2b        same, but only the <=-17 and >=17 bins: every closer game reads exactly today's tables.
//   v33             not a variant: the site's model with the kneel rule as it was when v3.3 was graded, to check the baseline.
//                   With "oldSeed": true (seeds before seedKey existed) it must give the published v3.3 numbers exactly.
// The last 5 minutes keep today's bins in all of them; the first half reads today's tables in the last four.
const fs = require('fs'), zlib = require('zlib'), path = require('path');
global.self = global;
require(path.join(__dirname, 'labcore.js'));
const { fixClocks, sameRate } = require(path.join(__dirname, 'clockfix.js'));
const VAR = { base: {}, v33: { oldKneel: 1 }, q4: { lit: 2700 }, h2: { lit: 1800 }, q4w: { from: 2700, w: 1 }, h2w: { from: 1800, w: 1 }, q4b: { from: 2700 }, h2b: { from: 1800 } };
// The model as it was before the experiment (a commit on main), so this keeps reproducing whatever the site ships now.
const SRC = require('child_process').execSync('git show 0381c8b:src/odds.js', { cwd: __dirname, maxBuffer: 1e8 }).toString();
function make(name) {
  const v = VAR[name]; let s = SRC;
  const rep = (a, b) => { const k = s.split(a).length - 1; if (k !== 1) throw new Error(`${name}: ${k} matches for ${a}`); s = s.replace(a, () => b); };
  // (the {} seed key passed to predict below is what lab_node.js passes, so base reproduces its numbers exactly)
  // speed only, same draws: the list total is cached instead of summed again on every draw
  rep('let tot = 0; for (const [, c] of list) tot += c; let r = rnd() * tot;', 'let r = rnd() * nOf(list);');
  if (v.lit) rep('T < 3300 ? 5', `T < ${v.lit} ? 5`);
  if (v.oldKneel) rep('if (GAME - T <= 2 * k + 38 * Math.max(0, k - oto) + 5) break;', 'break;');
  if (v.from) {
    rep('const DUR = 30;', `const xBin = (T, d) => T < ${v.from} || T >= 3300 ? '' : d <= -17 ? 'xa' : d >= 17 ? 'xe' : ${v.w ? "d <= -9 ? 'xb' : d >= 9 ? 'xd' : 'xc'" : "''"}; const DUR = 30;`);
    rep('        addCount(T.drive, `${ytgBin(x.ytg)}`, outcome);', '        addCount(T.drive, `${ytgBin(x.ytg)}`, outcome);\n { const xb = xBin(x.startT, diff), k = `${hbBin(halfEnd - x.startT)}|${ytgBin(x.ytg)}|${xb}`; if (xb) { addCount(T.drive, k, outcome); if (useSB && imp) addCount(T.drive, `S${sbOf(x.off)}|` + k, outcome); } }');
    rep('            addCount(T.play, `${yb}|${p[3]}`, o);', '            addCount(T.play, `${yb}|${p[3]}`, o);\n { const xb = xBin(t, df), k = `${hb}|${yb}|${p[3]}|${distBin(p[4])}|${xb}`; if (xb) { addCount(T.play, k, o); if (useSB && imp) addCount(T.play, `S${sbOf(x.off)}|` + k, o); } }');
    rep("if (n >= min ||", "if (n >= (/x[a-e]$/.test(k) ? 100 : min) ||");
    rep('        let list;\n', "        let list; const xb = xBin(T, diff), far = xb === 'xa' || xb === 'xe';\n");
    rep('if (first) list = lookup(tables.play, [', "if (first) list = lookup(tables.play, [xb && state.sb ? `S${state.sb[off]}|${hb}|${yb}|${down}|${distBin(dist)}|${xb}` : '', xb && (far || !state.sb) ? `${hb}|${yb}|${down}|${distBin(dist)}|${xb}` : '',");
    rep('else list = lookup(tables.drive, [', "else list = lookup(tables.drive, [xb && state.sb ? `S${state.sb[off]}|${hb}|${yb}|${xb}` : '', xb && (far || !state.sb) ? `${hb}|${yb}|${xb}` : '',");
  }
  const m = { exports: {} }; new Function('module', 'self', s)(m, {}); return m.exports;
}
function load(dir, years) {
  const read = f => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f))).toString()), L = JSON.parse(fs.readFileSync(path.join(dir, 'lines.json'))), games = {};
  for (const y of years.filter(y => y <= 2020)) for (const g of read(`compact-${y}.json.gz`)) games[g.id] = g;
  for (const y of years.filter(y => y >= 2026)) for (const g of read(`compact-${y}.json.gz`)) games[g.id] = g; // 2026: tools/odds/convert_cfbfastr.py on the espn_cfb_pbp release
  for (const g of read('espn-2021-2025.json.gz')) if (years.includes(g.yr)) games[g.id] = g;
  const all = Object.values(games).filter(g => g.ls && g.ls[0].length >= 4 && g.ls[1].length >= 4 && g.plays.length > 50 && g.drives.length > 8).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  for (const g of all) { const x = L[g.id]; if (x) { const [h, t] = x; g.line = h < 0 ? `${g.ha} ${h}` : h > 0 ? `${g.aa} -${h}` : 'EVEN'; g.ou = t; } else { g.line = null; g.ou = null; } }
  return all;
}
module.exports = { VAR, make, load };
if (require.main === module) {
  const [dir, js] = process.argv.slice(2), cfg = JSON.parse(js), names = cfg.models, n = cfg.n || 1000;
  if (cfg.train.some(y => y >= (cfg.test > 2100 ? cfg.test - 100 : cfg.test))) throw new Error('training seasons must come before the test season');
  const all = load(dir, [...cfg.train, cfg.test]), train = all.filter(g => cfg.train.includes(g.yr)).map(fixClocks), test = all.filter(g => g.yr === cfg.test && (!cfg.st || g.st === cfg.st)).slice(0, cfg.nTest || 1e9);
  const M = names.map(k => { const O = make(k); const T = O.build(train, {}); const x = tab => { const e = Object.entries(tab).filter(([k]) => /x[a-e]$/.test(k)); return `${e.length} split keys`; }; process.stderr.write(`${k}: ${Object.keys(T.play).length} play keys (${x(T.play)}), ${Object.keys(T.drive).length} drive keys (${x(T.drive)}), ${JSON.stringify(T).length} bytes\n`); return { k, O, T }; });
  const O0 = M[0].O, END = { Q1: 900, HALF: 1800, Q3: 2700, FINAL: 3600 }, edges = [0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.4, 0.6, 1.01];
  const fd = fs.openSync(cfg.out, 'w'), t0 = Date.now();
  test.forEach((g, gi) => {
    const y = self.LabCore.result(g), rows = [], cal = {};
    for (const s of self.LabCore.states(O0, g, { step: cfg.step || 5 })) {
      if (s.wobOnly) continue;
      // the current quarter's payout, as in the lab, plus the final seen from the 3rd quarter
      for (const m of s.m === 'Q3' ? ['Q3', 'FINAL'] : [s.m]) {
        const far = m !== s.m, yy = y[m], ps = []; let p0 = null;
        for (const { k, O, T } of M) {
          const same = p0 && (VAR[k].from && END[m] <= VAR[k].from || s.st.T >= 3300); // cannot differ from base: copy it
          const pr = same ? p0 : O.predict(T, s.st, m, n, cfg.oldSeed ? undefined : {}); if (!p0) p0 = pr;
          ps.push(+pr[yy].toFixed(6));
          if (s.set === 'snap') { const mar = Math.abs(s.st.hs - s.st.as), tags = far ? ['F3'] : ['all']; if (s.st.T >= 1800 && mar >= 17) tags.push(far ? 'F3b' : 'b17');
            for (const t of tags) { const c = cal[k + '|' + t] || (cal[k + '|' + t] = edges.map(() => [0, 0, 0])); for (let i = 0; i < 100; i++) { const e = edges.findIndex(x => pr[i] < x); c[e][0]++; c[e][1] += pr[i]; if (i === yy) c[e][2]++; } } }
        }
        rows.push([s.set === 'snap' ? 1 : 0, m, far ? 1 : 0, s.st.T, s.st.hs, s.st.as, s.st.off, s.st.down, s.st.dist, s.st.ytg, ps]);
      }
    }
    fs.writeSync(fd, JSON.stringify({ id: g.id, yr: g.yr, st: g.st, line: g.line, ha: g.ha, aa: g.aa, fin: g.fin, ls: g.ls, clean: sameRate(g) <= .2, models: names, rows, cal }) + '\n');
    if (gi % 25 === 24) process.stderr.write(`${gi + 1}/${test.length} ${Math.round((Date.now() - t0) / 1000)}s\n`);
  });
}
