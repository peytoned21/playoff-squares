// Grading harness (runs in the browser tab that holds H.games). Train on 2024, test on 2025.
window.GRADE = function (opts = {}) {
  const O = SquaresOdds, games = Object.values(H.games).filter(g => g.ls && g.ls[0].length >= 4 && g.plays.length > 50);
  const train = games.filter(g => g.yr === (opts.trainYr || 2024)), test = games.filter(g => g.yr === (opts.testYr || 2025));
  const T = O.build(train);
  const MOM = ['Q1', 'HALF', 'Q3', 'FINAL'];
  const base = {}; for (const m of MOM) { const f = T.freq[m], tot = f.reduce((a, b) => a + b, 0); base[m] = f.map(v => (v + 0.5) / (tot + 50)); }
  const truth = g => { let h = 0, a = 0; const r = {}; for (let i = 0; i < 3; i++) { h += g.ls[0][i]; a += g.ls[1][i]; r[MOM[i]] = (h % 10) * 10 + a % 10; } r.FINAL = (g.fin[0] % 10) * 10 + g.fin[1] % 10; return r; };
  const step = opts.step || 6, nSim = opts.n || 1000, maxGames = opts.games || 300;
  const res = { n: 0, ll: 0, llBase: 0, brier: 0, brierBase: 0, top1: 0, top1Base: 0, cal: Array.from({ length: 8 }, () => [0, 0, 0]), byLeft: {}, byMom: {} };
  const edges = [0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.4, 1.01];
  const t0 = performance.now();
  for (const g of test.slice(0, maxGames)) {
    const tr = truth(g); let hs = 0, as = 0;
    const firstOff = g.drives.length ? g.drives[0][0] : -1;
    g.plays.forEach((p, i) => {
      const ok = p[0] >= 1 && p[0] <= 4 && p[3] >= 1 && p[3] <= 4 && p[5] > 0 && p[2] >= 0;
      if (ok && i % step === 0) {
        const m = MOM[p[0] - 1], Tg = O.gameT(p[0], p[1]);
        const pr = O.predict(T, { T: Tg, hs, as, off: p[2], down: p[3], dist: p[4], ytg: p[5], recv2: firstOff >= 0 ? 1 - firstOff : -1 }, m, nSim);
        const y = tr[m], b = base[m];
        const pm = Math.max(pr[y], 1e-4);
        res.n++; res.ll -= Math.log(pm); res.llBase -= Math.log(b[y]);
        let br = 0, bb = 0; for (let c = 0; c < 100; c++) { const o = c === y ? 1 : 0; br += (pr[c] - o) ** 2; bb += (b[c] - o) ** 2; const k = edges.findIndex(e => pr[c] < e); res.cal[k][0]++; res.cal[k][1] += pr[c]; res.cal[k][2] += o; }
        res.brier += br; res.brierBase += bb;
        const am = pr.indexOf(Math.max(...pr)); if (am === y) res.top1++; if (b.indexOf(Math.max(...b)) === y) res.top1Base++;
        const endT = { Q1: 900, HALF: 1800, Q3: 2700, FINAL: 3600 }[m], left = endT - Tg;
        const lb = left > 600 ? '>10m' : left > 300 ? '5-10m' : left > 120 ? '2-5m' : '<2m';
        for (const [key, bucket] of [[lb, res.byLeft], [m, res.byMom]]) { const z = bucket[key] || (bucket[key] = [0, 0, 0]); z[0]++; z[1] -= Math.log(pm); z[2] -= Math.log(b[y]); }
      }
      if (Number.isFinite(p[6])) hs = p[6]; if (Number.isFinite(p[7])) as = p[7];
    });
  }
  const f = x => Math.round(x * 1000) / 1000;
  return { secs: Math.round((performance.now() - t0) / 1000), states: res.n, trainGames: train.length,
    logloss: f(res.ll / res.n), loglossBase: f(res.llBase / res.n), brier: f(res.brier / res.n), brierBase: f(res.brierBase / res.n),
    top1: f(res.top1 / res.n), top1Base: f(res.top1Base / res.n),
    calibration: res.cal.map((c, i) => ({ upTo: edges[i], cells: c[0], predicted: c[0] ? f(c[1] / c[0]) : null, actual: c[0] ? f(c[2] / c[0]) : null })),
    byLeft: Object.fromEntries(Object.entries(res.byLeft).map(([k, z]) => [k, { n: z[0], ll: f(z[1] / z[0]), base: f(z[2] / z[0]) }])),
    byMom: Object.fromEntries(Object.entries(res.byMom).map(([k, z]) => [k, { n: z[0], ll: f(z[1] / z[0]), base: f(z[2] / z[0]) }])) };
};
'grade loaded';
