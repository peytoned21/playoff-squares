#!/usr/bin/env node
// Merges the raw output of grade_next.js runs (one file per part) and prints the report.
//   node tools/odds/grade_next_report.js part0.json part1.json ...
const fs = require('fs'), CATS = ['none', 'rFG', 'rTD', 'cFG', 'cTD', 'other'];
const parts = process.argv.slice(2).map(f => JSON.parse(fs.readFileSync(f)));
const rows = parts.flatMap(p => p.R.rows), games = parts.reduce((a, p) => a + p.games, 0);
const td = { model: [0, 0, 0, 0], real: [0, 0, 0, 0] }; for (const p of parts) for (const k of ['model', 'real']) (p.R.td[k] || []).forEach((v, i) => { td[k][i] += v; });
const f = x => Math.round(x * 1000) / 1000, bucket = left => left <= 60 ? 0 : left <= 180 ? 1 : left <= 420 ? 2 : 3;
const edges = [0.02, 0.05, 0.1, 0.2, 0.3, 0.45, 0.6, 0.8, 1.01];
function report(name, rs) {
  // baseline: how often each thing happened, by time left (from these same rows)
  const base = [0, 1, 2, 3].map(() => CATS.map(() => 0.5)), cnt = [0, 0, 0, 0].map(() => 3);
  for (const [left, , a] of rs) { base[bucket(left)][CATS.indexOf(a)]++; cnt[bucket(left)]++; }
  let ll = 0, llb = 0, top = 0, topb = 0; const cal = edges.map(() => [0, 0, 0]), per = CATS.map(() => [0, 0]);
  for (const [left, , a, q] of rs) {
    const y = CATS.indexOf(a), b = base[bucket(left)].map(v => v / cnt[bucket(left)]);
    ll -= Math.log(Math.max(q[y], 1e-4)); llb -= Math.log(Math.max(b[y], 1e-4));
    if (q.indexOf(Math.max(...q)) === y) top++; if (b.indexOf(Math.max(...b)) === y) topb++;
    q.forEach((v, c) => { const e = edges.findIndex(x => v < x); cal[e][0]++; cal[e][1] += v; cal[e][2] += c === y ? 1 : 0; per[c][0] += v; per[c][1] += c === y ? 1 : 0; });
  }
  const n = rs.length;
  console.log(`\n== ${name}: ${n} snaps`);
  console.log(`log loss: model ${f(ll / n)}  vs no-model baseline ${f(llb / n)}   (lower is better)`);
  console.log(`most likely outcome was right: model ${f(top / n)}  baseline ${f(topb / n)}`);
  console.log('how often each happens, model vs real: ' + CATS.map((c, i) => `${c} ${f(per[i][0] / n)}/${f(per[i][1] / n)}`).join('  '));
  console.log('calibration (model said → happened, count): ' + cal.map((c, i) => c[0] ? `<${edges[i]}: ${f(c[1] / c[0])}→${f(c[2] / c[0])} (${c[0]})` : '').filter(Boolean).join('  '));
}
console.log(`${games} games`);
report('all sampled snaps (every 5th)', rows.filter(r => r[1] === 1));
report('last 3:00 of a quarter', rows.filter(r => r[0] <= 180));
report('last 1:00 of a quarter', rows.filter(r => r[0] <= 60));
console.log(`\nafter a touchdown, the try: model 6/7/8 = ${[0, 1, 2].map(i => f(td.model[i] / td.model[3])).join(' / ')}   real = ${[0, 1, 2].map(i => f(td.real[i] / td.real[3])).join(' / ')} (${td.real[3]} touchdowns)`);
