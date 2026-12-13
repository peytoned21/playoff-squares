// Grading core shared by lab.js (page) and labworker.js (Web Worker). Pure functions, no DOM.
(function (G) {
  const MOM = ['Q1', 'HALF', 'Q3', 'FINAL'], END = { Q1: 900, HALF: 1800, Q3: 2700, FINAL: 3600 };
  const edges = [0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.4, 0.6, 1.01];
  const result = g => { let h = 0, a = 0; const r = {}; for (let i = 0; i < 3; i++) { h += g.ls[0][i]; a += g.ls[1][i]; r[MOM[i]] = (h % 10) * 10 + a % 10; } r.FINAL = (g.fin[0] % 10) * 10 + g.fin[1] % 10; return r; };

  // Situations to test from one game. Orientation: hs = home, as = away, off 1 = home.
  //   snap: before a snap (every `step`th play)   live: right after a score (kickoff to come) or a change of possession
  function states(O, g, opt) {
    const out = [], gameT = O.gameT, imp = opt.strength !== false ? O.implied(g.line, g.ou, g.ha, g.aa) : null;
    const sb = imp ? [O.sbBin(imp[1]), O.sbBin(imp[0])] : null;
    const firstOff = g.drives.length ? g.drives[0][0] : -1, recv2 = firstOff >= 0 ? 1 - firstOff : -1;
    const used = { 1: [0, 0], 2: [0, 0] };
    let hs = 0, as = 0;
    const P = g.plays, step = opt.step || 5;
    for (let i = 0; i < P.length; i++) {
      const p = P[i]; if (p[0] < 1 || p[0] > 4) { if (Number.isFinite(p[6])) hs = p[6]; if (Number.isFinite(p[7])) as = p[7]; continue; }
      const t = gameT(p[0], p[1]), half = t < 1800 ? 1 : 2;
      if (p[8] === 21 && p[2] >= 0) used[half][p[2]]++;
      const base = { hs, as, recv2 };
      if (sb) base.sb = sb;
      if (opt.timeouts !== false) base.to = [3 - used[half][0], 3 - used[half][1]];
      const pend = out.length && out[out.length - 1].set === 'live' && !out[out.length - 1].paired ? out[out.length - 1] : null;
      if (p[3] >= 1 && p[3] <= 4 && p[5] > 0 && p[2] >= 0 && (i % step === 0 || pend)) {
        const s = { set: 'snap', m: MOM[p[0] - 1], st: { ...base, T: t, off: p[2], down: p[3], dist: p[4], ytg: p[5] } };
        if (pend && pend.m === s.m && p[2] === pend.st.off) { pend.paired = true; s.after = pend; if (i % step !== 0) s.wobOnly = true; }
        out.push(s);
      }
      const nh = Number.isFinite(p[6]) ? p[6] : hs, na = Number.isFinite(p[7]) ? p[7] : as;
      const scored = nh !== hs || na !== as, nx = P[i + 1];
      if (nx && nx[0] === p[0] && (scored || (p[13] & 8) || (nx[2] >= 0 && nx[2] !== p[2] && nx[3] === 1))) {
        const tn = gameT(nx[0], nx[1]);
        if (scored) {
          const scorer = nh - hs > na - as ? 1 : 0, recv = (nh - hs === 2 || na - as === 2) ? scorer : 1 - scorer;
          out.push({ set: 'live', kind: 'score', m: MOM[p[0] - 1], st: { ...base, hs: nh, as: na, T: t, off: recv, down: 0, dist: 10, ytg: 75, kick: true } });
        } else if (nx[3] === 1 && nx[5] > 0) {
          out.push({ set: 'live', kind: 'change', m: MOM[p[0] - 1], st: { ...base, hs: nh, as: na, T: tn, off: nx[2], down: 0, dist: 10, ytg: nx[5] } });
        }
      }
      hs = nh; as = na;
    }
    return out;
  }

  const temper = (a, w) => (pr, m, baseP) => { const q = pr.map(x => Math.pow(x + 1e-6, a)); const s = q.reduce((x, y) => x + y, 0); return q.map((x, i) => (1 - w) * x / s + w * baseP[m][i]); };
  const POSTS = spec => Object.fromEntries(Object.entries(spec || { raw: null }).map(([k, v]) => [k, v ? temper(v[0], v[1]) : null]));
  const baseOf = T => { const b = {}; for (const m of MOM) { const f = T.freq[m], tot = f.reduce((a, c) => a + c, 0); b[m] = f.map(x => (x + .5) / (tot + 50)); } return b; };

  // Grade games against tables; returns raw accumulators (mergeable).
  function gradeGames(O, T, games, o) {
    const baseP = baseOf(T), posts = POSTS(o.posts), R = {};
    const acc = s => R[s] || (R[s] = { n: 0, ll: 0, llb: 0, top: 0, brier: 0, late: [0, 0], byM: {}, byKind: {}, cal: edges.map(() => [0, 0, 0]) });
    for (const g of games) {
      const y = result(g);
      let prevSnap = null; // for the 2:00 crossing metric: consecutive snaps in one period on either side of 2:00 left
      for (const s of states(O, g, { step: o.step, ...(o.buildOpt || {}) })) {
        const pr0 = O.predict(T, s.st, s.m, o.n || 1000, o.predictOpt || {}), yy = y[s.m];
        s.p = pr0[yy];
        if (s.set === 'snap') {
          const left = END[s.m] - s.st.T;
          if (prevSnap && prevSnap.m === s.m && prevSnap.left > 120 && left <= 120 && prevSnap.left - left <= 90) { const c = acc('cross2'); c.n++; c.ll += Math.abs(pr0[yy] - prevSnap.p); c.llb += Math.abs(Math.log(Math.max(pr0[yy], 1e-3)) - Math.log(Math.max(prevSnap.p, 1e-3))); }
          prevSnap = { m: s.m, left, p: pr0[yy] };
        }
        if (s.after && s.after.p != null) { const w = acc('wobble'); w.n++; w.ll += Math.abs(pr0[yy] - s.after.p); w.llb += Math.abs(Math.log(Math.max(pr0[yy], 1e-3)) - Math.log(Math.max(s.after.p, 1e-3))); const bk = w.byKind[s.after.kind] || (w.byKind[s.after.kind] = [0, 0]); bk[0]++; bk[1] += Math.abs(pr0[yy] - s.after.p); }
        if (s.wobOnly) continue;
        for (const [pn, pf] of Object.entries(posts)) {
          const pr = pf ? pf(pr0, s.m, baseP) : pr0, r = acc(s.set + '|' + pn), pa = Math.max(pr[yy], 1e-4), lp = -Math.log(pa);
          r.n++; r.ll += lp; r.llb -= Math.log(baseP[s.m][yy]);
          let top = 0; for (let c = 1; c < 100; c++) if (pr[c] > pr[top]) top = c; if (top === yy) r.top++;
          let b = 0; for (let c = 0; c < 100; c++) b += (pr[c] - (c === yy ? 1 : 0)) ** 2; r.brier += b;
          const bm = r.byM[s.m] || (r.byM[s.m] = [0, 0]); bm[0]++; bm[1] += lp;
          if (s.kind) { const bk = r.byKind[s.kind] || (r.byKind[s.kind] = [0, 0]); bk[0]++; bk[1] += lp; }
          if (END[s.m] - s.st.T <= 120) { r.late[0]++; r.late[1] += lp; }
          for (let c = 0; c < 100; c++) { const e = edges.findIndex(x => pr[c] < x); r.cal[e][0]++; r.cal[e][1] += pr[c]; r.cal[e][2] += c === yy ? 1 : 0; }
        }
      }
    }
    return R;
  }
  function merge(A, B) {
    for (const [k, b] of Object.entries(B)) {
      const a = A[k]; if (!a) { A[k] = b; continue; }
      for (const f of ['n', 'll', 'llb', 'top', 'brier']) a[f] += b[f];
      a.late[0] += b.late[0]; a.late[1] += b.late[1];
      for (const [m, v] of Object.entries(b.byM)) { const x = a.byM[m] || (a.byM[m] = [0, 0]); x[0] += v[0]; x[1] += v[1]; }
      for (const [m, v] of Object.entries(b.byKind)) { const x = a.byKind[m] || (a.byKind[m] = [0, 0]); x[0] += v[0]; x[1] += v[1]; }
      a.cal.forEach((c, i) => { c[0] += b.cal[i][0]; c[1] += b.cal[i][1]; c[2] += b.cal[i][2]; });
    }
    return A;
  }
  function summarize(R) {
    const f = x => Math.round(x * 1000) / 1000, out = {};
    for (const [s, r] of Object.entries(R)) out[s] = { states: r.n, logloss: f(r.ll / r.n), base: f(r.llb / r.n), top: f(r.top / r.n), brier: f(r.brier / r.n), late2: f(r.late[1] / Math.max(1, r.late[0])),
      byM: Object.fromEntries(Object.entries(r.byM).map(([m, v]) => [m, f(v[1] / v[0])])), byKind: Object.fromEntries(Object.entries(r.byKind).map(([m, v]) => [m, f(v[1] / v[0])])),
      cal: r.cal.map((c, i) => `<${edges[i]}: ${f(c[1] / Math.max(1, c[0]))}→${f(c[2] / Math.max(1, c[0]))} (${c[0]})`) };
    return out;
  }
  G.LabCore = { MOM, states, gradeGames, merge, summarize, result, baseOf };
})(typeof self !== 'undefined' ? self : this);
