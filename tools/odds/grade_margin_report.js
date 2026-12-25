#!/usr/bin/env node
// Tables for grade_margin.js: node tools/odds/grade_margin_report.js rows.jsonl [clean|all]
// Differences are variant minus base in log loss (negative = better), 95% intervals from 2,000 resamples of whole games.
const fs = require('fs'), [f, which = 'clean'] = process.argv.slice(2);
const G = fs.readFileSync(f, 'utf8').trim().split('\n').map(JSON.parse).filter(g => which === 'all' || g.clean), names = G[0].models;
const END = { Q1: 900, HALF: 1800, Q3: 2700, FINAL: 3600 }, mar = r => Math.abs(r[4] - r[5]), cur = r => r[0] && !r[2];
const SL = { 'snap, all': cur, 'snap, last 2:00': r => cur(r) && END[r[1]] - r[3] <= 120, 'live, all': r => !r[0] && !r[2],
  '2nd half, 17+': r => cur(r) && r[3] >= 1800 && mar(r) >= 17, '  Q3 payout, 17+': r => cur(r) && r[1] === 'Q3' && mar(r) >= 17, '  final from Q4, 17+': r => cur(r) && r[1] === 'FINAL' && mar(r) >= 17,
  '  final from Q3, 17+': r => r[0] && r[2] && mar(r) >= 17, '  final, Q4 before 5:00, 17+': r => cur(r) && r[1] === 'FINAL' && r[3] < 3300 && mar(r) >= 17,
  '2nd half, within 8': r => cur(r) && r[3] >= 1800 && mar(r) <= 8, '2nd half, 9-16': r => cur(r) && r[3] >= 1800 && mar(r) > 8 && mar(r) < 17, 'final from Q3, all': r => r[0] && r[2] };
let seed = 20261224; const rnd = () => { seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const ll = p => -Math.log(Math.max(p, 1e-4)), B = 2000, draws = Array.from({ length: B }, () => Int32Array.from(G, () => rnd() * G.length | 0));
console.log(`${f} (${which}): ${G.length} games`);
for (const [k, fn] of Object.entries(SL)) {
  const per = G.map(g => { const o = [0, ...names.map(() => 0)]; for (const r of g.rows) if (fn(r)) { o[0]++; r[10].forEach((p, i) => { o[i + 1] += ll(p); }); } return o; });
  const N = per.reduce((a, o) => a + o[0], 0), mean = i => per.reduce((a, o) => a + o[i + 1], 0) / N;
  console.log(`${k}: n=${N} in ${per.filter(o => o[0]).length} games, base ${mean(0).toFixed(4)}`);
  for (let i = 1; i < names.length; i++) {
    const d = draws.map(ix => { let n = 0, s = 0; for (const j of ix) { n += per[j][0]; s += per[j][i + 1] - per[j][1]; } return n ? s / n : 0; }).sort((a, b) => a - b);
    console.log(`    ${names[i].padEnd(4)} ${(mean(i) - mean(0)).toFixed(4).padStart(8)}  [${d[B * .025 | 0].toFixed(4)}, ${d[B * .975 | 0].toFixed(4)}]`);
  }
}
// Calibration: gap = sum over the 9 buckets of |predicted - won| squares, per snap (0 = perfect).
const edges = ['<.5%', '.5-1', '1-2', '2-5', '5-10', '10-20', '20-40', '40-60', '60+'];
for (const t of ['all', 'b17', 'F3b']) for (const m of names) {
  const c = edges.map(() => [0, 0, 0]); for (const g of G) (g.cal[m + '|' + t] || []).forEach((x, i) => x.forEach((v, j) => { c[i][j] += v; }));
  const n = c.reduce((a, x) => a + x[0], 0) / 100;
  console.log(`cal ${t.padEnd(3)} ${m.padEnd(4)} gap ${(c.reduce((a, x) => a + Math.abs(x[1] - x[2]), 0) / n).toFixed(4)}  ` + c.slice(3).map((x, i) => `${edges[i + 3]}: ${(100 * x[1] / x[0]).toFixed(1)}→${(100 * x[2] / x[0]).toFixed(1)} (${x[0]})`).join('  '));
}
// Is a variant's gap different from base's? Resampled games again. Buckets are fixed, so each resample re-adds the same counts.
for (const t of ['all', 'b17', 'F3b']) for (const m of names.slice(1)) {
  const nil = edges.map(() => [0, 0, 0]), A = G.map(g => [g.cal[names[0] + '|' + t] || nil, g.cal[m + '|' + t] || nil]);
  const gap = (ix, w) => { let s = 0, n = 0; for (let e = 0; e < 9; e++) { let q = 0; for (const j of ix) { const x = A[j][w][e]; q += x[1] - x[2]; n += x[0]; } s += Math.abs(q); } return s / (n / 100); };
  const d = draws.map(ix => gap(ix, 1) - gap(ix, 0)).sort((a, b) => a - b), id = G.map((_, i) => i);
  console.log(`cal gap change ${t.padEnd(3)} ${m.padEnd(4)} ${(gap(id, 1) - gap(id, 0)).toFixed(4)}  [${d[B * .025 | 0].toFixed(4)}, ${d[B * .975 | 0].toFixed(4)}]`);
}
