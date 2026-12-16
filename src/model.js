  // ---------- Under the hood (#/model): playground, history heat map, how it works, report card ----------
  const PG = { m: 'HALF', per: 2, clock: 420, hs: 14, as: 10, ball: 1, down: 1, dist: 10, yl: 35, spread: -3.5, total: 52.5, res: null, key: '', hist: 'FINAL' };
  // Graded on 2025 games the model never saw (tools/odds/README.md). [average predicted, actually won, squares]
  const CAL = /*CAL*/[[0.001, 0.001, 2763238], [0.007, 0.006, 182209], [0.014, 0.014, 124025], [0.032, 0.033, 123920], [0.071, 0.07, 77813], [0.139, 0.139, 50081], [0.269, 0.265, 19578], [0.486, 0.488, 4746], [0.811, 0.815, 6290]]; // v3.3 on the 795 fully clocked games of 2025, before every snap (tools/odds/README.md)
  const heat = (p, max) => { const t = Math.min(1, Math.sqrt(p / max)); return `background: color-mix(in srgb, var(--orange) ${Math.round(t * 92)}%, var(--card)); color: ${t > .55 ? 'var(--navy)' : 'var(--ink)'}`; };
  function digitGrid(pairs, rowLab, colLab, mark) {
    const max = Math.max(...pairs, 1e-9);
    let h = `<div class="dgwrap"><div class="dgrid" role="img" aria-label="Heat map: chance for each pair of last digits"><span class="dg-c"></span>${[...Array(10).keys()].map(c => `<span class="dg-h mono">${c}</span>`).join('')}`;
    for (let r = 0; r < 10; r++) {
      h += `<span class="dg-h mono">${r}</span>`;
      for (let c = 0; c < 10; c++) { const p = pairs[r * 10 + c]; h += `<span class="dg-c mono${mark === r * 10 + c ? ' now' : ''}" style="${heat(p, max)}" title="${rowLab} ${r}, ${colLab} ${c}: ${(p * 100).toFixed(1)}%">${p >= 0.0095 ? Math.round(p * 100) : p >= 0.002 ? '·' : ''}</span>`; }
    }
    return h + `</div><div class="dg-axes small muted"><span>↓ ${esc(rowLab)} last digit</span><span>${esc(colLab)} last digit →</span></div></div>`;
  }
  function pgState() {
    const T = (PG.per - 1) * 900 + (900 - PG.clock), ou = PG.total, x = Math.abs(PG.spread), aFav = PG.spread <= 0;
    const a = aFav ? (ou + x) / 2 : (ou - x) / 2, b = ou - a;
    return { T, hs: PG.hs, as: PG.as, off: PG.ball === 2 ? 0 : PG.ball === 1 ? 1 : 0, down: PG.ball === 3 ? 0 : PG.down, dist: PG.dist, ytg: PG.ball === 3 ? 75 : PG.yl, recv2: -1, sb: [SquaresOdds.sbBin(b), SquaresOdds.sbBin(a)], ...(PG.ball === 3 ? { kick: true } : {}) };
  }
  const momentEnd = { Q1: 900, HALF: 1800, Q3: 2700, FINAL: 3600 };
  function pgRun() {
    if (!S.odds.tables) return;
    const st = pgState(), key = JSON.stringify([st, PG.m]);
    if (key === PG.key) return; PG.key = key;
    if (st.T >= momentEnd[PG.m]) { PG.res = { over: true }; return; }
    const t0 = performance.now(), pairs = SquaresOdds.predict(S.odds.tables, st, PG.m, 3000);
    PG.res = { pairs, ms: Math.round(performance.now() - t0), now: (PG.hs % 10) * 10 + PG.as % 10 };
  }
  function pgOut() {
    if (!S.odds.tables) return `<p class="muted">${S.odds.error ? esc(S.odds.error) : 'Loading the model (3.5 MB of drive history)…'}</p>`;
    pgRun();
    const R = PG.res; if (!R) return '';
    if (R.over) return `<p class="note">That payout is already over at this point in the game. Pick a later one, or move the clock back.</p>`;
    const top = R.pairs.map((p, i) => [p, i]).sort((a, b) => b[0] - a[0]).slice(0, 5);
    const hold = R.pairs[R.now];
    return `<div class="pg-out">${digitGrid(R.pairs, 'Team A', 'Team B', R.now)}
      <div class="pg-side"><div class="pg-hold"><b class="mono">${(hold * 100).toFixed(1)}%</b><span>the current digits (${PG.hs % 10}-${PG.as % 10}) still win ${esc(C.MOMENT_LABEL[PG.m])}</span></div>
      <ol class="pg-top">${top.map(([p, i]) => `<li><span class="mono">${Math.floor(i / 10)}-${i % 10}</span> <b class="mono">${(p * 100).toFixed(1)}%</b></li>`).join('')}</ol>
      <p class="muted small">3,000 simulated futures in ${R.ms} ms, in your browser.</p></div></div>`;
  }
  function pgControls() {
    const sel = (k, opts) => `<select data-pg="${k}">${opts.map(([v, l]) => `<option value="${v}"${String(PG[k]) === String(v) ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
    const num = (k, min, max, step = 1) => `<input type="number" data-pg="${k}" value="${PG[k]}" min="${min}" max="${max}" step="${step}" inputmode="numeric">`;
    const mm = `${Math.floor(PG.clock / 60)}:${String(PG.clock % 60).padStart(2, '0')}`;
    const ylLab = PG.yl === 50 ? 'midfield' : PG.yl > 50 ? `own ${100 - PG.yl}` : `opponent's ${PG.yl}`;
    return `<div class="pg-ctl">
      <label>Payout ${sel('m', C.MOMENTS.map(m => [m, C.MOMENT_LABEL[m]]))}</label>
      <label>Score: Team A ${num('hs', 0, 99)}</label><label>Team B ${num('as', 0, 99)}</label>
      <label>Quarter ${sel('per', [[1, '1st'], [2, '2nd'], [3, '3rd'], [4, '4th']])}</label>
      <label class="wide">Clock <b class="mono">${mm}</b><input type="range" data-pg="clock" min="0" max="900" step="5" value="${PG.clock}"></label>
      <label>Ball ${sel('ball', [[1, 'Team A'], [2, 'Team B'], [3, 'Kickoff coming']])}</label>
      ${PG.ball === 3 ? '' : `<label>Down ${sel('down', [[1, '1st'], [2, '2nd'], [3, '3rd'], [4, '4th']])}</label><label>To go ${num('dist', 1, 30)}</label>
      <label class="wide">Ball on <b>${ylLab}</b><input type="range" data-pg="yl" min="1" max="99" value="${PG.yl}" style="direction: rtl"></label>`}
      <label class="wide">Line <b class="mono">${PG.spread === 0 ? 'pick' : `Team ${PG.spread < 0 ? 'A' : 'B'} by ${Math.abs(PG.spread)}`}</b><input type="range" data-pg="spread" min="-28" max="28" step="0.5" value="${PG.spread}"></label>
      <label class="wide">Total <b class="mono">${PG.total}</b><input type="range" data-pg="total" min="35" max="80" step="0.5" value="${PG.total}"></label></div>`;
  }
  function histOut() {
    const T = S.odds.tables; if (!T) return '';
    const f = T.freq[PG.hist], tot = f.reduce((a, b) => a + b, 0), pairs = f.map(x => x / tot);
    const top = pairs.map((p, i) => [p, i]).sort((a, b) => b[0] - a[0]), worst = top.slice(-3).reverse();
    return `<div class="seg-row">${C.MOMENTS.map(m => `<button class="seg${PG.hist === m ? ' on' : ''}" data-act="hist" data-m="${m}">${esc(C.MOMENT_LABEL[m])}</button>`).join('')}</div>
      ${digitGrid(pairs, 'Home', 'Away')}
      <p>Best squares at ${esc(lc1(C.MOMENT_LABEL[PG.hist]))}: ${top.slice(0, 3).map(([p, i]) => `<b class="mono">${Math.floor(i / 10)}-${i % 10}</b> (${(p * 100).toFixed(1)}%)`).join(', ')}. Worst: ${worst.map(([p, i]) => `<span class="mono">${Math.floor(i / 10)}-${i % 10}</span> (${(p * 100).toFixed(2)}%)`).join(', ')}. A fair square would hit 1% of the time.</p>
      <p class="muted small">${tot.toLocaleString()} games, ${T.built ? esc(T.built.seasons) : ''} seasons. That's why digits are redrawn for every game here: nobody is stuck with 2-2 all bowl season.</p>`;
  }
  function calSvg() {
    if (!CAL) return '';
    const W = 300, H = 300, P = 36, sc = v => P + (W - 2 * P) * Math.sqrt(v), sy = v => H - P - (H - 2 * P) * Math.sqrt(v);
    const ticks = [0.01, 0.05, 0.2, 0.5, 1];
    const pts = CAL.filter(c => c[0] > 0);
    return `<svg class="calsvg" viewBox="0 0 ${W} ${H}" role="img" aria-label="Calibration: predicted chance against how often those squares actually won, on 2025 games the model never saw">
      ${ticks.map(t => `<line x1="${sc(t)}" y1="${P}" x2="${sc(t)}" y2="${H - P}" class="cg"/><line x1="${P}" y1="${sy(t)}" x2="${W - P}" y2="${sy(t)}" class="cg"/><text x="${sc(t)}" y="${H - P + 14}" class="ct">${t * 100}%</text><text x="${P - 6}" y="${sy(t) + 4}" class="ct" text-anchor="end">${t * 100}%</text>`).join('')}
      <line x1="${sc(0)}" y1="${sy(0)}" x2="${sc(1)}" y2="${sy(1)}" class="cd"/>
      <polyline points="${pts.map(c => `${sc(c[0])},${sy(c[1])}`).join(' ')}" class="cl"/>
      ${pts.map(c => `<circle cx="${sc(c[0])}" cy="${sy(c[1])}" r="4" class="cp"><title>Predicted ${(c[0] * 100).toFixed(1)}%, won ${(c[1] * 100).toFixed(1)}%</title></circle>`).join('')}
      <text x="${W / 2}" y="${H - 4}" class="ct" text-anchor="middle">Model said</text><text x="10" y="${H / 2}" class="ct" text-anchor="middle" transform="rotate(-90 10 ${H / 2})">Actually won</text></svg>`;
  }
  function viewModel() {
    if (!S.odds.tables && !S.odds.loading) ensureTables().then(render);
    const n = S.odds.tables && S.odds.tables.built ? S.odds.tables.built.games.toLocaleString() : '7,630';
    return `<article class="calm model"><h1>Under the hood</h1>
      <p class="sub">Every chance on this site comes from a football simulator that runs in your browser. Here's how it works, and how it was graded.</p>
      <div class="facts"><div><b class="mono">${n}</b><span>college games of play-by-play (2017–2025)</span></div><div><b class="mono">3,000</b><span>simulated futures per update</span></div><div><b class="mono">932</b><span>unseen 2025 games it was tested on</span></div><div><b class="mono">0</b><span>servers: it all runs on your phone</span></div></div>
      <h2 id="playground">Odds playground</h2><p>Set up any situation and see the chance of every pair of last digits at the payout you pick. Same model, same numbers as the game pages.</p>
      <section class="pg" id="pg">${pgControls()}<div id="pg-out">${pgOut()}</div></section>
      <h2>Squares by the numbers</h2><p>How often each pair of last digits actually came up, in every game the model learned from.</p><section id="hist">${histOut() || '<p class="muted">Loading…</p>'}</section>
      <h2>How it works</h2>
      <ol class="flow"><li><b>Read the game.</b> Every 30 seconds your browser reads ESPN's scoreboard: score, quarter, clock, who has the ball, down, distance, field position, timeouts, and the betting line.</li>
      <li><b>Play out the rest of the period, 3,000 times.</b> From the real situation, it draws how the current drive ends, how long it takes, and what happens next, from how ${n} real drives went from the same spot, time and score margin. Kickoffs, punts, turnovers, end-of-half two-minute drills, extra points (and the two-point chart late in the 4th) are all in there.</li>
      <li><b>Team strength.</b> The line and total say how many points each team is expected to score; drives are drawn from teams of that strength. (Not in the last 2 minutes of a half, where it tested worse.)</li>
      <li><b>Count where each future lands.</b> 3,000 final scores become 100 digit-pair chances, then your squares, using this game's drawn digits.</li>
      <li><b>Same everywhere.</b> The simulation is seeded from the game situation, so every phone shows the same numbers.</li></ol>
      <h2>Report card</h2>
      <p>Graded on all 932 games of the 2025 season, which the model never saw while it was being built, at every snap and right after every score and change of possession.</p>
      <div class="rcard"><div><table class="st plain"><thead><tr><th><span class="vh">Measure</span></th><th>Old (Dec 6)</th><th>Now</th></tr></thead><tbody>
      <tr><td>Log loss before a snap <span class="muted small">(lower is better; guessing from history alone: 3.91)</span></td><td class="mono">2.287</td><td class="mono b">2.258</td></tr>
      <tr><td>Log loss, live situations incl. kickoffs</td><td class="mono">2.170</td><td class="mono b">2.146</td></tr>
      <tr><td>Last 2 minutes of a period</td><td class="mono">1.232</td><td class="mono b">1.208</td></tr>
      <tr><td>Top pick right</td><td class="mono">35.4%</td><td class="mono b">35.7%</td></tr></tbody></table>
      <p class="small">Then, after watching Army-Navy (Dec 13): the odds lurch at the first snap after a score or change of possession is down 37%, and the last 2 minutes of each period got sharper (log loss 1.053 → 1.031 in live situations). And on Dec 13 the betting line stopped switching off at exactly 2:00 left in a half; it now fades out between 3:00 and 1:00, so the odds don't jump at the 2:00 mark (last 2 minutes 1.151 → 1.145). On Dec 16, after the first bowl: most older games in the history had only the first play of each drive clocked, so the model learned late-drive plays as if they came earlier. Training on repaired clocks fixed its habit of being a little overconfident about the favorite square (shown 49%, won 44% before; 49% now) and sharpened the last 2 minutes again (1.147 → 1.138, graded on 2025's fully clocked games).</p></div>
      <figure>${calSvg()}<figcaption class="small muted">Calibration: when it says 20%, it should win 20% of the time. Dots on the dashed line = honest odds.</figcaption></figure></div>
      <details><summary>What was tried and didn't make it</summary><ul>
      <li>Weighting recent seasons more (2x, 3x): no gain. The 2023 clock-rule change matters less than more data.</li>
      <li>Seasons back to 2014: slightly worse than starting at 2017.</li>
      <li>Blending rare situations with broader ones ("shrinkage"): no gain.</li>
      <li>Softening its confidence after the fact: helped the old model a little, nothing once it had twice the data.</li>
      <li>Using the betting line in the last 2 minutes: worse.</li>
      <li>Sampling the kickoff return spot: no gain.</li>
      <li>Pulling down its most confident picks (it says 49% where 46% win): fixed the very top, overshot the next group, and scored a little worse overall.</li></ul></details>
      <details><summary>Bugs found by watching a real game (Army-Navy, Dec 12)</summary><ul>
      <li>ESPN posts a touchdown as +6 before the kick; the model now counts the coming try instead of treating 6 as final.</li>
      <li>A penalty listed after the field goal it preceded briefly handed the ball back to the kicking team.</li>
      <li>A kickoff's field position was read from the wrong end of the field.</li>
      <li>ESPN rewrote its play-by-play at halftime, dropping a field goal; charts now end at the official quarter score.</li>
      <li>Odds lurched at every kickoff; now kickoffs and the first snap use the same tables (the lurch is down about 30%).</li>
      <li>ESPN writes some lines with a different abbreviation ("AF −7.5" for AFA), which silently dropped team strength.</li></ul></details>
      <p class="muted small">Data: ESPN play-by-play; 2017–2020 seasons and closing lines from <a href="https://github.com/sportsdataverse/cfbfastR-data" rel="noopener">cfbfastR-data</a>. Code and the grading lab: <a href="https://github.com/peytoned21/playoff-squares/tree/main/tools/odds" rel="noopener">tools/odds</a>.</p></article>`;
  }
  function pgInput(el) {
    const k = el.dataset.pg; let v = el.type === 'range' || el.type === 'number' ? Number(el.value) : el.value;
    if (['per', 'ball', 'down'].includes(k)) v = Number(v);
    if (k === 'hs' || k === 'as') v = Math.max(0, Math.min(99, Math.round(v) || 0));
    PG[k] = v;
    const ctl = document.querySelector('.pg-ctl'), out = document.getElementById('pg-out');
    if (el.type !== 'range' && ctl) { const f = document.activeElement && document.activeElement.dataset ? document.activeElement.dataset.pg : null; ctl.outerHTML = pgControls(); if (f) { const n = document.querySelector(`[data-pg="${f}"]`); if (n) n.focus(); } }
    else if (el.type === 'range') { const lab = el.parentElement.querySelector('b'); if (lab) { const tmp = document.createElement('div'); tmp.innerHTML = pgControls(); const same = tmp.querySelector(`[data-pg="${k}"]`); const nb = same && same.parentElement.querySelector('b'); if (nb) lab.innerHTML = nb.innerHTML; } }
    clearTimeout(PG.t); PG.t = setTimeout(() => { if (out) out.innerHTML = pgOut(); }, el.type === 'range' ? 120 : 0);
  }
