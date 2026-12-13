// Odds lab: grade a model on held-out games pulled by pull.js. Runs in a tab on the squares site.
//   await LAB.init()                                   // loads games from IndexedDB into LAB.H
//   await LAB.grade({ model: SquaresOdds })            // train 2021-24, test 2025 (all four payouts)
//   await LAB.loadCand('tools/odds/cand.js')           // a candidate model as window.CandOdds
// Two test sets, both from every Nth play of each held-out game:
//   snap: the situation before a snap (what the original grader used)
//   live: the situation the site actually sees, including right after scores, kickoffs, punts and turnovers
(() => {
  const MOM = ['Q1', 'HALF', 'Q3', 'FINAL'], END = { Q1: 900, HALF: 1800, Q3: 2700, FINAL: 3600 };
  const edges = [0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.4, 0.6, 1.01];
  const LAB = { H: null, tables: {}, out: {} };
  // Yield without setTimeout: Chrome throttles timers in background tabs to as little as once a minute.
  const tick = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
  LAB.init = async () => { LAB.H = await PULL.load(); return Object.keys(LAB.H.games).length; };
  LAB.loadCand = (src) => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src + '?' + Date.now(); s.onload = () => ok(!!window.CandOdds); s.onerror = no; document.head.appendChild(s); });
  const usable = g => g.ls && g.ls[0].length >= 4 && g.ls[1].length >= 4 && g.plays.length > 50 && g.drives.length > 8;
  LAB.split = ({ trainYears = [2021, 2022, 2023, 2024], testYears = [2025], nTest = 400, testEvery = 1 } = {}) => {
    const gs = Object.values(LAB.H.games).filter(usable).sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const train = gs.filter(g => trainYears.includes(g.yr));
    let test = gs.filter(g => testYears.includes(g.yr));
    if (testEvery > 1) test = test.filter((g, i) => i % testEvery === 0);
    return { train, test: test.slice(0, nTest) };
  };
  const result = g => { let h = 0, a = 0; const r = {}; for (let i = 0; i < 3; i++) { h += g.ls[0][i]; a += g.ls[1][i]; r[MOM[i]] = (h % 10) * 10 + a % 10; } r.FINAL = (g.fin[0] % 10) * 10 + g.fin[1] % 10; return r; };

  // Situations to test from one game. Orientation: hs = home (rows), as = away, off 1 = home.
  function states(O, g, opt) {
    const out = [], gameT = O.gameT, imp = opt.strength !== false ? O.implied(g.line, g.ou, g.ha, g.aa) : null;
    const sb = imp ? [O.sbBin(imp[1]), O.sbBin(imp[0])] : null;
    const firstOff = g.drives.length ? g.drives[0][0] : -1, recv2 = firstOff >= 0 ? 1 - firstOff : -1;
    const used = { 1: [0, 0], 2: [0, 0] };
    let hs = 0, as = 0, lastScoreT = -1;
    const P = g.plays;
    for (let i = 0; i < P.length; i++) {
      const p = P[i]; if (p[0] < 1 || p[0] > 4) { if (Number.isFinite(p[6])) hs = p[6]; if (Number.isFinite(p[7])) as = p[7]; continue; }
      const t = gameT(p[0], p[1]), half = t < 1800 ? 1 : 2;
      if (p[8] === 21 && p[2] >= 0) used[half][p[2]]++;
      const base = { hs, as, recv2 };
      if (sb) base.sb = sb;
      if (opt.timeouts !== false) base.to = [3 - used[half][0], 3 - used[half][1]];
      // snap: before this play
      if (p[3] >= 1 && p[3] <= 4 && p[5] > 0 && p[2] >= 0 && i % opt.step === 0)
        out.push({ set: 'snap', m: MOM[p[0] - 1], st: { ...base, T: t, off: p[2], down: p[3], dist: p[4], ytg: p[5] } });
      const nh = Number.isFinite(p[6]) ? p[6] : hs, na = Number.isFinite(p[7]) ? p[7] : as;
      // live: right after a score (kickoff to come) or after a change of possession, before the next snap
      const scored = nh !== hs || na !== as, nx = P[i + 1];
      if (nx && nx[0] === p[0] && (scored || (p[13] & 8) || (nx[2] >= 0 && nx[2] !== p[2] && nx[3] === 1))) {
        const tn = gameT(nx[0], nx[1]);
        if (scored) {
          const scorer = nh - hs > na - as ? 1 : 0, recv = (nh - hs === 2 || na - as === 2) ? scorer : 1 - scorer; // safety: scorer receives
          out.push({ set: 'live', kind: 'score', m: MOM[p[0] - 1], st: { ...base, hs: nh, as: na, T: t, off: recv, down: 0, dist: 10, ytg: 75, kick: true } });
        } else if (nx[3] === 1 && nx[5] > 0) {
          out.push({ set: 'live', kind: 'change', m: MOM[p[0] - 1], st: { ...base, hs: nh, as: na, T: tn, off: nx[2], down: 0, dist: 10, ytg: nx[5] } });
        }
      }
      hs = nh; as = na;
    }
    return out;
  }

  LAB.grade = async ({ model, opt = {}, buildOpt = {}, trainYears, testYears, nTest = 400, testEvery = 1, step = 5, n = 1000, label = '', tablesKey, posts = null, predictOpt = {} } = {}) => {
    const O = model || window.SquaresOdds;
    const { train, test } = LAB.split({ trainYears, testYears, nTest, testEvery });
    const key = tablesKey || `${label}|${(trainYears || []).join(',')}|${JSON.stringify(buildOpt)}`;
    const T = LAB.tables[key] || (LAB.tables[key] = O.build(train, buildOpt));
    const baseP = {}; for (const m of MOM) { const f = T.freq[m], tot = f.reduce((a, b) => a + b, 0); baseP[m] = f.map(x => (x + .5) / (tot + 50)); }
    const R = {}; const acc = s => R[s] || (R[s] = { n: 0, ll: 0, llb: 0, top: 0, brier: 0, late: [0, 0], byM: {}, cal: edges.map(() => [0, 0, 0]) });
    let k = 0;
    for (const g of test) {
      if (++k % 10 === 0) await tick();
      const y = result(g);
      for (const s of states(O, g, { step, ...buildOpt })) {
        const pr0 = O.predict(T, s.st, s.m, n, predictOpt), yy = y[s.m];
        for (const [pn, pf] of Object.entries(posts || { '': null })) {
        const pr = pf ? pf(pr0, s.m, s.st, baseP) : pr0, r = acc(s.set + (pn ? '|' + pn : '')), pa = Math.max(pr[yy], 1e-4);
        r.n++; r.ll -= Math.log(pa); r.llb -= Math.log(baseP[s.m][yy]);
        let top = 0; for (let c = 1; c < 100; c++) if (pr[c] > pr[top]) top = c; if (top === yy) r.top++;
        let b = 0; for (let c = 0; c < 100; c++) b += (pr[c] - (c === yy ? 1 : 0)) ** 2; r.brier += b;
        const bm = r.byM[s.m] || (r.byM[s.m] = [0, 0]); bm[0]++; bm[1] -= Math.log(pa);
        if (END[s.m] - s.st.T <= 120) { r.late[0]++; r.late[1] -= Math.log(pa); }
        for (let c = 0; c < 100; c++) { const e = edges.findIndex(x => pr[c] < x); r.cal[e][0]++; r.cal[e][1] += pr[c]; r.cal[e][2] += c === yy ? 1 : 0; }
        }
      }
    }
    const f = x => Math.round(x * 1000) / 1000, out = { label, train: train.length, test: test.length, tables: Math.round(JSON.stringify(T).length / 1024) + ' KB' };
    for (const [s, r] of Object.entries(R)) out[s] = { states: r.n, logloss: f(r.ll / r.n), base: f(r.llb / r.n), top: f(r.top / r.n), brier: f(r.brier / r.n), late2: f(r.late[1] / Math.max(1, r.late[0])),
      byM: Object.fromEntries(Object.entries(r.byM).map(([m, v]) => [m, f(v[1] / v[0])])), cal: r.cal.map((c, i) => `<${edges[i]}: ${f(c[1] / Math.max(1, c[0]))}→${f(c[2] / Math.max(1, c[0]))} (${c[0]})`) };
    LAB.out[label || key] = out; return out;
  };
  // Post-processing candidates: temper (p^a, renormalised) and blend with the history-only rates.
  LAB.temper = (a, w = 0) => (pr, m, st, baseP) => { const q = pr.map(x => Math.pow(x + 1e-6, a)); const s = q.reduce((x, y) => x + y, 0); return q.map((x, i) => (1 - w) * x / s + w * baseP[m][i]); };
  LAB.brief = o => Object.fromEntries(Object.entries(o).filter(([k]) => typeof o[k] === 'object').map(([k, v]) => [k, `${v.logloss} top ${v.top} late ${v.late2} ${JSON.stringify(v.byM)}`]));
  // Parallel grading in Web Workers. modelFile defines self[modelName] (base.js -> BaseOdds, cand.js -> CandOdds).
  LAB.loadScript = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
  LAB.pgrade = async ({ modelFile = 'tools/odds/base.js', modelName = 'BaseOdds', trainYears = [2021, 2022, 2023], testYears = [2024], nTest = 400, testEvery = 1, step = 5, n = 1000,
    buildOpt = {}, predictOpt = {}, posts = { raw: null, t: [0.9, 0.02] }, workers = Math.max(2, (navigator.hardwareConcurrency || 4) - 1), label = '' } = {}) => {
    const v = Date.now();
    if (!self.LabCore) await LAB.loadScript('tools/odds/labcore.js?v=' + v);
    await LAB.loadScript(modelFile + '?v=' + v);
    const O = self[modelName], { train, test } = LAB.split({ trainYears, testYears, nTest, testEvery });
    const key = `${modelFile}|${trainYears.join(',')}|${JSON.stringify(buildOpt)}`;
    const t0 = performance.now();
    const T = LAB.tables[key] || (LAB.tables[key] = O.build(train, buildOpt));
    const files = [location.origin + location.pathname.replace(/[^/]*$/, '') + 'tools/odds/labcore.js?v=' + v, location.origin + location.pathname.replace(/[^/]*$/, '') + modelFile + '?v=' + v];
    const chunks = Array.from({ length: workers }, (_, i) => test.filter((g, j) => j % workers === i));
    const parts = await Promise.all(chunks.map((games, i) => new Promise((ok, no) => {
      const w = new Worker('tools/odds/labworker.js?v=' + v);
      w.onmessage = e => { w.terminate(); e.data.err ? no(new Error(e.data.err)) : ok(e.data.R); };
      w.onerror = e => { w.terminate(); no(new Error(e.message)); };
      w.postMessage({ files, modelName, tables: T, games, o: { step, n, buildOpt, predictOpt, posts, v }, id: i });
    })));
    const R = parts.reduce((a, b) => self.LabCore.merge(a, b), {});
    const out = { label, train: train.length, test: test.length, secs: Math.round((performance.now() - t0) / 1000), workers, ...self.LabCore.summarize(R) };
    LAB.out[label || key] = out; return out;
  };
  LAB.short = o => Object.fromEntries(Object.entries(o).filter(([k, v]) => v && typeof v === 'object' && v.logloss).map(([k, v]) => [k, `${v.logloss} late ${v.late2} top ${v.top} ${JSON.stringify(v.byKind)}`]));
  // Older seasons (cfbfastR, converted) and consensus closing lines, from the repo's labdata branch.
  const RAW = 'https://raw.githubusercontent.com/peytoned21/playoff-squares/labdata/';
  LAB.addHist = async (years = [2014, 2015, 2016, 2017, 2018, 2019, 2020]) => {
    let n = 0;
    for (const y of years) {
      const r = await fetch(RAW + `compact-${y}.json.gz?v=` + Date.now(), { cache: 'no-store' });
      const gs = await new Response(r.body.pipeThrough(new DecompressionStream('gzip'))).json();
      for (const g of gs) if (!LAB.H.games[g.id]) { LAB.H.games[g.id] = g; n++; }
    }
    return n;
  };
  // Replace every game's line with the consensus closing line (ESPN's archive has almost none for 2023-25).
  LAB.applyLines = async () => {
    const L = await (await fetch(RAW + 'lines.json?v=' + Date.now(), { cache: 'no-store' })).json(); let n = 0;
    for (const g of Object.values(LAB.H.games)) { const x = L[g.id]; g.line0 = g.line0 !== undefined ? g.line0 : g.line; g.ou0 = g.ou0 !== undefined ? g.ou0 : g.ou;
      if (x) { const [hsp, tot] = x; g.line = hsp < 0 ? `${g.ha} ${hsp}` : hsp > 0 ? `${g.aa} -${hsp}` : 'EVEN'; g.ou = tot; n++; } else { g.line = null; g.ou = null; } }
    return n;
  };
  LAB.coverage = () => { const by = {}; for (const g of Object.values(LAB.H.games)) { const y = by[g.yr] || (by[g.yr] = [0, 0]); y[0]++; if (g.line && g.ou) y[1]++; } return by; };
  window.LAB = LAB;
})();
