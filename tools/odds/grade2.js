// Grade odds-model variants on held-out games (runs in a browser tab holding H.games). Returns into window.G2.
window.GRADE2 = async function (opt = {}) {
  const O = SquaresOdds, MOM = ['Q1', 'HALF', 'Q3', 'FINAL'];
  const games = Object.values(H.games).filter(g => g.ls && g.ls[0].length >= 4 && g.plays.length > 50);
  const train = games.filter(g => g.yr <= 2024), test = games.filter(g => g.yr === 2025).slice(0, opt.games || 400);
  const variants = [
    { name: 'v1 (no line, no timeouts, kickoff coin flip)', strength: false, timeouts: false, recv: false },
    { name: '+ 2nd-half receiver known', strength: false, timeouts: false, recv: true },
    { name: '+ betting line', strength: true, timeouts: false, recv: true },
    { name: '+ timeouts (all)', strength: true, timeouts: true, recv: true },
  ];
  const tables = {};
  const out = { trainGames: train.length, testGames: test.length, rows: [] };
  for (const v of variants) {
    const key = `${v.strength}${v.timeouts}`;
    const T = tables[key] || (tables[key] = O.build(train, { strength: v.strength, timeouts: v.timeouts }));
    const base = {}; for (const m of MOM) { const f = T.freq[m], tot = f.reduce((a, b) => a + b, 0); base[m] = f.map(x => (x + .5) / (tot + 50)); }
    const r = { n: 0, ll: 0, llb: 0, top: 0, late: [0, 0], cal: Array.from({ length: 8 }, () => [0, 0, 0]) };
    const edges = [0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.4, 1.01];
    for (const g of test) {
      await new Promise(z => setTimeout(z, 0));
      let h = 0, a = 0; const tr = {}; for (let i = 0; i < 3; i++) { h += g.ls[0][i]; a += g.ls[1][i]; tr[MOM[i]] = (h % 10) * 10 + a % 10; } tr.FINAL = (g.fin[0] % 10) * 10 + g.fin[1] % 10;
      const imp = v.strength ? O.implied(g.line, g.ou, g.ha, g.aa) : null;
      const sb = imp ? [O.sbBin(imp[1]), O.sbBin(imp[0])] : null;           // indexed by off: 0 away, 1 home
      const firstOff = g.drives.length ? g.drives[0][0] : -1;
      const used = { 1: [0, 0], 2: [0, 0] };
      let hs = 0, as = 0;
      g.plays.forEach((p, i) => {
        const t = O.gameT(p[0], p[1]), half = t < 1800 ? 1 : 2;
        if (p[8] === 21 && p[2] >= 0 && p[0] <= 4) used[half][p[2]]++;
        const ok = p[0] >= 1 && p[0] <= 4 && p[3] >= 1 && p[3] <= 4 && p[5] > 0 && p[2] >= 0;
        if (ok && i % (opt.step || 5) === 0) {
          const m = MOM[p[0] - 1];
          const st = { T: t, hs, as, off: p[2], down: p[3], dist: p[4], ytg: p[5], recv2: v.recv && firstOff >= 0 ? 1 - firstOff : -1 };
          if (sb) st.sb = sb;
          if (v.timeouts) st.to = [3 - used[half][0], 3 - used[half][1]];
          const pr = O.predict(T, st, m, opt.n || 1000), y = tr[m];
          r.n++; r.ll -= Math.log(Math.max(pr[y], 1e-4)); r.llb -= Math.log(base[m][y]);
          if (pr.indexOf(Math.max(...pr)) === y) r.top++;
          const left = ({ Q1: 900, HALF: 1800, Q3: 2700, FINAL: 3600 })[m] - t;
          if (left <= 120) { r.late[0]++; r.late[1] -= Math.log(Math.max(pr[y], 1e-4)); }
          for (let c = 0; c < 100; c++) { const k = edges.findIndex(e => pr[c] < e); r.cal[k][0]++; r.cal[k][1] += pr[c]; r.cal[k][2] += c === y ? 1 : 0; }
        }
        if (Number.isFinite(p[6])) hs = p[6]; if (Number.isFinite(p[7])) as = p[7];
      });
    }
    const f = x => Math.round(x * 1000) / 1000;
    out.rows.push({ v: v.name, states: r.n, logloss: f(r.ll / r.n), base: f(r.llb / r.n), top: f(r.top / r.n), late2min: f(r.late[1] / r.late[0]), cal: r.cal.map((c, i) => [edges[i], f(c[1] / c[0]), f(c[2] / c[0])]) });
    window.G2 = out;
  }
  out.done = true; window.G2 = out; return out;
};
'grade2 loaded';
