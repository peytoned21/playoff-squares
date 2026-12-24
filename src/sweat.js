  // ---------- sweat mode: one payout that is about to be decided, full screen (display only) ----------
  // Opt-in: a "Sweat is on" button appears on a live game in the last 3:00 of the quarter that pays next (earlier for
  // you once your chance reaches 25%, the same bar as the phone alerts; always in overtime). Every number here is one
  // the game page already shows: gameOdds() for the chances, tryOutcomes() for a pending extra point, the chart's
  // per-play points for the line. Payouts, locks and results are never touched.
  // pool.json "sweat": "open" shows it to everyone; "off" hides it; anything else shows it to TESTERS in the Home Screen
  // app, or to anyone with ?sweat=1 on the link.
  const SW = { watch: null, timer: null, tries: {}, routes: {}, flag: Q.get('sweat') === '1' };
  const SW_LEFT = 180, SW_EARLY = 0.25, SW_LONG = 0.15, SW_VIEW = 480;
  // Only the ordinary scores count as "one score away" in the headline; a safety or a missed extra point is shown in the ladder.
  const SW_HOW = { 3: 'to kick a field goal', 7: 'to score a touchdown and make the kick', 8: 'to score a touchdown and get the two-point try' };
  const SW_HOW_S = { 2: 'safety', 3: 'field goal', 6: 'TD, kick missed', 7: 'TD + kick', 8: 'TD + two' };
  const sweatFor = id => !TEST && !!S.pool && S.pool.sweat !== 'off' && (S.pool.sweat === 'open' || SW.flag || (isApp() && TESTERS.includes(id)));
  const swOrd = n => n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : '4th';
  const swClock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const swSum = (by, id) => by.reduce((a, v, i) => a + (S.sq.owners[i] === id ? v : 0), 0);

  // Game seconds left before the next payout is decided. 0 in overtime and while a finished period waits for its try.
  function swLeft(g) {
    if (!g || !g.live || !g.parsed || !g.next) return null;
    const k = C.MOMENTS.indexOf(g.next) + 1, per = g.parsed.period || 1, st = g.parsed.statusName || '';
    if (per > 4) return 0;
    if (st === 'STATUS_HALFTIME') return Math.max(0, k * 900 - 1800);
    const dc = String(g.parsed.clock || ''), mm = dc.match(/(\d+):(\d+)/), ss = dc.match(/^\s*(\d+(?:\.\d+)?)\s*$/);
    let clk = mm ? +mm[1] * 60 + +mm[2] : ss ? Math.floor(+ss[1]) : 900;
    if (st === 'STATUS_END_PERIOD' && clk < 900) clk = 0; // ESPN can show a fresh 15:00 with "end of period" still set
    return Math.max(0, (k - per) * 900 + clk);
  }
  // Is sweat mode on for this game (for this person)? null when it isn't.
  function swOn(g, id) {
    const left = swLeft(g); if (left == null) return null;
    if ((g.parsed.period || 1) > 4) return { why: 'ot', left: 0 };
    if (left <= SW_LEFT) return { why: 'clock', left };
    if (id && S.sq && S.odds.tables) {
      const od = gameOdds(g), by = od && od.by[g.next];
      if (by) { const p = swSum(by, id); if (p >= SW_EARLY) return { why: 'you', left, p }; }
    }
    return null;
  }
  function sweatBtn(g) {
    if (!S.pool || !sweatFor(S.me)) return '';
    const on = swOn(g, S.me); if (!on) return '';
    const tail = on.why === 'ot' ? 'overtime' : on.why === 'you' ? 'you\'re close' : on.left > 0 ? 'last 3:00' : 'deciding now';
    return `<a class="sw-go" href="#/game/${g.slot.id}/sweat"><span class="sw-dot" aria-hidden="true"></span><span class="sw-go-t">Sweat is on</span><span class="mono sw-go-s">${tail}</span></a>`;
  }

  // The forecast split by what scores next (SquaresOdds.predictRoutes: the same runs as gameOdds, so it can't disagree).
  // Graded Dec 24 on all 932 games of 2025 (tools/odds/grade_next.js): see tools/odds/README.md.
  function swRoutes(g, od, m) {
    const key = g.slot.id + m + JSON.stringify(od.state), c = SW.routes[g.slot.id];
    if (c && c.key === key) return c.val;
    const val = SquaresOdds.predictRoutes(S.odds.tables, od.state, m, 3000);
    SW.routes[g.slot.id] = { key, val };
    return val;
  }
  function swHead(g, m) {
    const ab = n => (team(n) || {}).abbr || n, sc = g.parsed && g.parsed.state !== 'pre' ? g.parsed.live : g.final || [0, 0];
    const score = ah(g, `${esc(ab(g.rowsName))} ${sc[0]}`, `${esc(ab(g.colsName))} ${sc[1]}`).join(' · ');
    const p = g.parsed, per = p ? p.period || 1 : 4, q = per > 4 ? (per === 5 ? 'OT' : `${per - 4}OT`) : `Q${per}`;
    const clk = !p || !g.live ? 'Final' : p.statusName === 'STATUS_HALFTIME' ? 'Half' : p.statusName === 'STATUS_END_PERIOD' ? `End<br>${q}` : per > 4 ? q : `${q}<br>${esc(p.clock)}`;
    return `<div class="sw-top"><a class="sw-x" href="#/game/${g.slot.id}" aria-label="Close sweat mode">✕</a>
      <div class="sw-mid"><div class="sw-k">${m ? `${esc(C.MOMENT_LABEL[m])} · ${money(g.pts[C.MOMENTS.indexOf(m)])}` : 'Sweat mode'}</div><div class="mono sw-sc">${score}</div></div>
      <div class="mono sw-clk">${clk}</div></div>`;
  }
  // "Wyoming ball, 3rd & 8 at the Tulane 34" from the same situation the odds use.
  function swSit(g, st) {
    if (!st || st.off < 0) return '';
    const off = st.off === 1 ? g.rowsName : g.colsName, def = st.off === 1 ? g.colsName : g.rowsName;
    const where = st.ytg === 50 ? 'midfield' : st.ytg < 50 ? `the ${def} ${st.ytg}` : `its own ${100 - st.ytg}`;
    return `${off} ball${st.down > 0 ? `, ${swOrd(st.down)} & ${st.ytg <= st.dist ? 'goal' : st.dist}` : ''} at ${where}`;
  }
  // Each person's chance through this period, one value per play, from the points the chart has already worked out.
  function swSeries(g, m, ids) {
    const sum = CH.sum[g.slot.id], cache = CH.pts[g.slot.id + m];
    if (!sum || !cache || !S.sq) return { pending: 1, pts: [] };
    const all = SquaresOdds.windowPoints(sum.tl, m, g.final || sum.tl.final), have = all.filter(x => cache[chKey(x)]);
    return { pending: all.length - have.length, pts: have.map(x => ({ T: x.T, play: x.play, done: !!x.done, v: ids.map(id => swSum(cache[chKey(x)], id)) })) };
  }
  // The small chart: your line in gold, the biggest threat in orange, the 50% mark, and the time still to play shaded.
  function swChart(ser, k, nowT, names, live) {
    const P = ser.pts; if (P.length < 2) return ser.pending ? '<div class="sw-chart sw-wait muted small">Drawing the chart…</div>' : '';
    const start = (k - 1) * 900, end = k * 900, W = 350;
    const flat = nowT >= end && live; // overtime: no running clock, so space the last plays evenly
    let pts, x0 = live ? Math.max(start, end - SW_VIEW) : start, toPlay = 0;
    if (flat) { const tail = P.slice(-14); pts = tail.map((p, i) => ({ x: i * W / (tail.length - 1), v: p.v })); }
    else {
      if (live) x0 = Math.min(x0, Math.max(start, nowT - 240));
      const X = T => (Math.min(end, Math.max(x0, T)) - x0) / (end - x0) * W;
      const before = P.filter(p => p.T < x0), inside = P.filter(p => p.T >= x0);
      pts = (before.length ? [{ x: 0, v: before[before.length - 1].v }] : []).concat(inside.map(p => ({ x: X(p.T), v: p.v })));
      if (live) toPlay = W - X(nowT);
    }
    if (pts.length < 2) return '';
    const Y = v => 110 - Math.max(0, Math.min(1, v)) * 100, line = j => pts.map(p => `${p.x.toFixed(1)},${Y(p.v[j]).toFixed(1)}`).join(' ');
    const lastp = pts[pts.length - 1], lx = lastp.x, left = lx > 270, two = names.length > 1 && names[1];
    let y0 = Y(lastp.v[0]), y1 = two ? Y(lastp.v[1]) : 0;
    let t0 = y0 - 8, t1 = y1 + 14; if (two && y1 < y0) { t0 = y0 + 14; t1 = y1 - 8; }
    if (t0 > 106) t0 = y0 - 8; if (t1 > 106) t1 = y1 - 8; // no room under a line near the floor: the label goes above it
    t0 = Math.max(10, t0); t1 = Math.max(10, t1);
    const tx = left ? lx - 10 : lx + 9, anc = left ? 'end' : 'start', pc = v => Math.round(v * 100);
    const aria = `${names[0]}: ${pct(pts[0].v[0])} to ${pct(lastp.v[0])} this stretch.${two ? ` ${names[1]}: ${pct(lastp.v[1])}.` : ''}`;
    const lab = flat ? ['', 'now', ''] : [swClock(end - x0), live ? 'now' : '', live ? '0:00' : 'end'];
    return `<svg class="sw-chart" viewBox="-2 0 354 124" role="img" aria-label="${esc(aria)}">
      ${toPlay > 2 ? `<rect x="${(W - toPlay).toFixed(1)}" y="6" width="${toPlay.toFixed(1)}" height="104" class="sw-c-zone"/>` : ''}
      <line x1="0" y1="110" x2="${W}" y2="110" class="sw-c-ax"/><line x1="0" y1="60" x2="${W}" y2="60" class="sw-c-ax sw-c-dash"/>
      <text x="0" y="55" class="sw-c-t">50%</text>
      ${two ? `<polyline points="${line(1)}" class="sw-c-riv"/><circle cx="${lx.toFixed(1)}" cy="${y1.toFixed(1)}" r="3.5" class="sw-c-rivd"/><text x="${tx.toFixed(1)}" y="${t1.toFixed(1)}" text-anchor="${anc}" class="sw-c-t sw-c-rivt">${esc(names[1])} ${pc(lastp.v[1])}</text>` : ''}
      <polyline points="${line(0)}" class="sw-c-me"/><circle cx="${lx.toFixed(1)}" cy="${y0.toFixed(1)}" r="9" class="sw-c-halo"/><circle cx="${lx.toFixed(1)}" cy="${y0.toFixed(1)}" r="5" class="sw-c-med"/>
      <text x="${tx.toFixed(1)}" y="${t0.toFixed(1)}" text-anchor="${anc}" class="sw-c-t sw-c-met">${esc(names[0])} ${pc(lastp.v[0])}</text>
      <text x="0" y="122" class="sw-c-t">${lab[0]}</text>${lab[1] ? `<text x="${Math.max(12, Math.min(W - 12, lx)).toFixed(1)}" y="122" text-anchor="middle" class="sw-c-t sw-c-now">${lab[1]}</text>` : ''}${toPlay > 40 || !live ? `<text x="${W}" y="122" text-anchor="end" class="sw-c-t">${lab[2]}</text>` : ''}
    </svg>`;
  }
  // The steps a long shot needs, in order; the first one is what is happening now.
  // Each step's chance is read from the same runs: how often that side scores next, how often that score is the kind
  // you need, and how often the payout then stays on your square. Multiplied together they give this path's chance.
  function swChain(g, st, chip, R, d) {
    const need = chip.side === 'rows' ? g.rowsName : g.colsName, has = st.off < 0 ? null : st.off === 1 ? 'rows' : 'cols', sd = chip.side === 'rows' ? 'r' : 'c';
    const P = k => (R.routes[sd + k] || { p: 0 }).p, any = Object.entries(R.routes).filter(([k]) => k[0] === sd).reduce((a, [, r]) => a + r.p, 0), td = P(6) + P(7) + P(8);
    const rt = R.routes[sd + chip.delta], holds = rt && rt.p > 0 ? SquaresOdds.cellOdds(rt.cells, d)[chip.cell] / rt.p : 0, v = x => Number.isFinite(x) ? pct(x) : '';
    const steps = [[`${need} scores next`, has && has !== chip.side ? `${chip.side === 'rows' ? g.colsName : g.rowsName} has the ball` : has && st.down > 0 ? swSit(g, st).split(', ')[1] || '' : '', any]];
    if (chip.delta === 3) steps.push(['A field goal, not a touchdown', '', any > 0 ? P(3) / any : 0]);
    else {
      steps.push(['A touchdown, not a field goal', '', any > 0 ? td / any : 0]);
      steps.push([chip.delta === 7 ? 'The extra point is good' : 'A two-point conversion', '', td > 0 ? P(chip.delta) / td : 0]);
    }
    steps.push(['Nobody scores after that', 'the less time left, the better', holds]);
    return `<div class="sw-sec"><div class="sw-h">What has to happen</div>${steps.map(([a, b, p], i) => `<div class="sw-step${i ? '' : ' now'}"><span class="sw-n mono">${i + 1}</span><div><div class="sw-st">${esc(a)}</div>${b ? `<div class="sw-ss">${esc(b)}</div>` : ''}</div><span class="mono sw-rv">${v(p)}</span></div>`).join('')}</div>`;
  }

  // Redraw while the chart's points are still being worked out, but not forever: if ESPN's play-by-play never arrives
  // (it is a separate request from the score), the screen simply goes without its line.
  function swWait(key) {
    const n = SW.tries[key] = (SW.tries[key] || 0) + 1;
    if (n > 40) return false;
    if (!SW.timer) SW.timer = setTimeout(() => { SW.timer = null; render(); }, 800);
    return true;
  }
  // Other live games where sweat mode is on right now, biggest stake first: one tap moves you there.
  function swAlso(id) {
    const me = S.me, ab = n => (team(n) || {}).abbr || n;
    const rows = Object.values(S.games).filter(g => g.slot.id !== id && g.live && g.parsed && g.next && swOn(g, me)).map(g => {
      const od = S.odds.tables ? gameOdds(g) : null, by = od && od.by[g.next], p = by && me ? swSum(by, me) : null, pts = g.pts[C.MOMENTS.indexOf(g.next)];
      return { g, p, pts, w: (p == null ? 0.01 : p) * pts };
    }).sort((a, b) => b.w - a.w);
    if (!rows.length) return '';
    return `<div class="sw-sec"><div class="sw-h">Also on</div>${rows.map(x => `<a class="sw-also" href="#/game/${x.g.slot.id}/sweat"><span class="sw-dot" aria-hidden="true"></span><span><b>${esc(matchup(x.g, ab))}</b> · ${esc(C.MOMENT_LABEL[x.g.next])} · ${money(x.pts)}</span><span class="mono sw-rv">${x.p == null ? '' : 'you ' + pct(x.p)} ›</span></a>`).join('')}</div>`;
  }

  function viewSweat(id) {
    const g = S.games[id];
    if (!g || !g.ready || !S.sq || !sweatFor(S.me)) return null; // not for this person: the caller shows the game page
    const d = S.digits[id], owners = S.sq.owners, me = S.me, ab = n => (team(n) || {}).abbr || n;
    if (!S.odds.tables) { if (!S.odds.loading) setTimeout(() => ensureTables().then(render), 0); return `<div class="swv">${swHead(g, g.next)}<p class="sw-msg">Working out the odds…</p></div>`; }
    const back = `<a class="sw-btn ghost" href="#/game/${id}">Back to the game</a>`;
    const W = SW.watch && SW.watch.id === id ? SW.watch : null;
    // The payout you were watching has been settled: the ending.
    if (W && g.moments[W.m]) {
      const p = g.payouts.find(x => x.moment === W.m), mm = g.moments[W.m], k = C.MOMENTS.indexOf(W.m) + 1;
      const sc = ah(g, `${esc(ab(g.rowsName))} ${mm.score[0]}`, `${esc(ab(g.colsName))} ${mm.score[1]}`).join(', ');
      const won = p && me && p.owner === me, ser = me ? swSeries(g, W.m, [me]) : { pts: [], pending: 0 };
      if (me && ser.pending && !swWait(id + W.m + 'end')) ser.pending = 0;
      const chart = me && (won || W.peak >= 0.1) ? swChart(ser, k, k * 900, ['You'], false) : ''; // a flat line near zero says nothing
      const peak = W.peak >= 0.1 && !won ? `<p class="sw-note">You got as high as <b class="mono">${pct(W.peak)}</b>.</p>` : '';
      const low = won && W.low < 0.25 ? `<p class="sw-note">You were down to <b class="mono">${pct(W.low)}</b>.</p>` : '';
      return `<div class="swv sw-end${won ? ' won' : ''}">${swHead(g, W.m)}
        ${won ? `<div class="sw-hero"><div class="sw-won-k">You won</div><div class="sw-won">${money(p.points)}</div><div class="mono sw-sub">square ${dg(id, p.cell)} · ${esc(lc1(C.MOMENT_LABEL[W.m]))}</div></div>`
          : `<div class="sw-hero"><div class="sw-lost-k">${esc(C.MOMENT_LABEL[W.m])}</div><div class="sw-need">${p && p.owner ? `${esc(nameOf(p.owner))} took it.` : 'Settled.'}</div><div class="mono sw-sub">${p ? `square ${dg(id, p.cell)} · ${money(p.points)} · ` : ''}${sc}</div></div>`}
        ${low}${peak}${chart}
        ${swAlso(id)}<div class="sw-foot">${won ? `<button class="sw-btn" data-act="share-pay" data-slot="${esc(id)}" data-m="${W.m}">Share</button>` : ''}${back}</div></div>`;
    }
    const on = swOn(g, me);
    if (!on) { SW.watch = null; return `<div class="swv">${swHead(g, g.live ? g.next : null)}<p class="sw-msg">Sweat mode opens in the last 3:00 of each quarter, and in overtime.</p>${swAlso(id)}<div class="sw-foot">${back}</div></div>`; }
    const m = g.next, k = C.MOMENTS.indexOf(m) + 1, [r, c] = g.parsed.live, pts = g.pts[k - 1];
    if (CH.tab[id]) delete CH.tab[id]; // the line below needs this period's chart points; a tab picked on the game page would work out another period
    chLoad(g);
    const lead = C.cellFor(d, r, c), leader = owners[lead], od = gameOdds(g), by = od && od.by[m];
    const foot = '<p class="sw-fine">Updated after every play. Scores here run a little behind TV.</p>';
    if (!by) {
      // Overtime with one team ahead: the forecast is paused (the other team still gets the ball).
      SW.watch = { id, m, peak: W ? W.peak : 0, low: W ? W.low : 1 };
      return `<div class="swv">${swHead(g, m)}<div class="sw-hero"><div class="sw-need">${otPaused(g) ? 'Overtime. The other team still gets the ball.' : 'Working out the odds…'}</div></div>
        <div class="sw-box"><div class="sw-h">Leading now</div><div class="sw-st">${leader === me && me ? 'You' : esc(nameOf(leader))} <span class="mono">${dg(id, lead)}</span></div><div class="sw-ss">Odds are paused until this possession ends.</div></div>${swAlso(id)}${foot}</div>`;
    }
    const tot = {}; by.forEach((v, i) => { if (owners[i]) tot[owners[i]] = (tot[owners[i]] || 0) + v; });
    const pMe = me ? tot[me] || 0 : 0, bestOf = pid => owners.map((o, i) => o === pid ? i : -1).filter(i => i >= 0).sort((a, b) => by[b] - by[a])[0];
    SW.watch = { id, m, peak: Math.max(W && W.m === m ? W.peak : 0, pMe), low: Math.min(W && W.m === m ? W.low : 1, pMe) };
    const chips = C.nextScoreChips(d, owners, r, c), st = od.state, ot = (g.parsed.period || 1) > 4;
    const tied = m === 'FINAL' && r === c && !ot; // a tied game can't end there: "nobody scores" means overtime, not a winner
    const pathOf = cell => { if (cell === lead) return ot ? 'leads now' : tied ? 'tied now' : 'if nobody scores'; const x = chips.find(y => y.cell === cell); return x ? `${ab(x.side === 'rows' ? g.rowsName : g.colsName)} ${SW_HOW_S[x.delta]}` : 'more than one score'; };
    const scoreOfCell = cell => { if (cell === lead) return ah(g, r, c).join('-'); const x = chips.find(y => y.cell === cell); return x ? ah(g, x.score[0], x.score[1]).join('-') : ''; };
    // The ladder: the people most likely to take it, each with the simplest way their best square gets there.
    const order = Object.keys(tot).sort((a, b) => tot[b] - tot[a]);
    let top = order.slice(0, 4); if (me && tot[me] && !top.includes(me)) top[3] = me;
    const rest = 1 - top.reduce((a, pid) => a + tot[pid], 0), others = order.length - top.length;
    // While a try is pending the score is about to change, so the paths (worked out from the score before the try) are left off.
    const ladder = paths => `<div class="sw-sec"><div class="sw-h">Who takes it</div>${top.map(pid => { const cell = bestOf(pid), s2 = paths ? scoreOfCell(cell) : '';
      return `<div class="sw-row${pid === me ? ' me' : ''}"><div><div class="sw-rn">${pid === me ? 'You' : esc(nameOf(pid))} ${paths ? `<span class="sw-rp">· ${esc(pathOf(cell))}</span>` : ''}</div><div class="mono sw-rs">${s2 ? s2 + ' · ' : ''}square ${dg(id, cell)}</div></div><div class="mono sw-rv">${pct(tot[pid])}</div></div>`; }).join('')}
      ${others > 0 && rest > 0.005 ? `<div class="sw-row"><div><div class="sw-rn">Everyone else</div><div class="mono sw-rs">${others} more ${others === 1 ? 'person' : 'people'}</div></div><div class="mono sw-rv">${pct(rest)}</div></div>` : ''}</div>`;
    // In the clock window the question is "what scores next": one row per next score, who would lead after it, and the
    // chance that it is the next score before the payout. Earlier than that (you got in at 25%) and in overtime, the
    // "who takes it" ladder above is the better answer.
    const R = !ot && on.why === 'clock' ? swRoutes(g, od, m) : null;
    const nextLadder = () => {
      const rows = [{ t: 'Nothing', cell: lead, p: (R.routes.none || { p: 0 }).p, sub: `stays ${ah(g, r, c).join('-')}`, ot: tied }];
      for (const x of chips) { const rt = R.routes[(x.side === 'rows' ? 'r' : 'c') + x.delta]; if (rt) rows.push({ t: `${ab(x.side === 'rows' ? g.rowsName : g.colsName)} ${SW_HOW_S[x.delta]}`, cell: x.cell, p: rt.p, sub: `makes it ${ah(g, x.score[0], x.score[1]).join('-')}` }); }
      rows.sort((a, b) => b.p - a.p);
      const show = rows.filter((x, i) => i < 5 && (x.p >= 0.015 || (owners[x.cell] === me && !x.ot))), rest2 = 1 - show.reduce((a, x) => a + x.p, 0);
      return `<div class="sw-sec"><div class="sw-h">If the next score is…</div>${show.map(x => { const o = x.ot ? null : owners[x.cell];
        return `<div class="sw-row${o === me && me ? ' me' : ''}"><div><div class="sw-rn">${esc(x.t)} <span class="sw-rp">· ${x.ot ? 'overtime' : o === me && me ? 'You' : esc(nameOf(o))}</span></div><div class="mono sw-rs">${esc(x.sub)}${x.ot ? '' : ` · square ${dg(id, x.cell)}`}</div></div><div class="mono sw-rv">${pct(x.p)}</div></div>`; }).join('')}
        ${rest2 > 0.005 ? `<div class="sw-row"><div><div class="sw-rn">Anything else</div></div><div class="mono sw-rv">${pct(rest2)}</div></div>` : ''}</div>`;
    };
    // A touchdown whose try hasn't happened yet.
    const t = tryOutcomes(g);
    if (t) {
      const mine = me ? t.list.filter(x => x.owner === me) : [], soon = on.left <= 45;
      const card = x => `<div class="sw-try${x.owner === me && me ? ' me' : ''}"><div class="sw-h">${x.lab === 'kick' ? 'Kick is good' : x.lab === 'missed' ? 'Kick is missed' : 'Two-point try'}</div><div class="sw-tn">${x.owner === me && me ? 'You' : esc(nameOf(x.owner))}</div><div class="mono sw-rs">makes it ${x.score.join('-')}</div></div>`;
      return `<div class="swv">${swHead(g, m)}<div class="sw-tag">Touchdown ${esc(t.team)}</div>
        <div class="sw-big">${soon ? 'The kick decides it.' : 'The kick sets the lead.'}</div>
        ${me ? `<p class="sw-note">${mine.length ? `Your <span class="mono">${mine.map(x => dg(id, x.cell)).join(', ')}</span> is alive.` : 'None of these is yours.'} Your chance right now: <b class="mono">${pct(pMe)}</b>.</p>` : ''}
        <div class="sw-tries">${card(t.list[1])}${card(t.list[0])}</div><div class="sw-try2">${card(t.list[2])}</div>
        ${ladder(false)}${swAlso(id)}<p class="sw-fine">This payout stays open until the try is settled.</p></div>`;
    }
    const mode = !me || !tot[me] ? 'pool' : leader === me && !tied ? 'ahead' : pMe < SW_LONG ? 'long' : 'chase';
    const myChip = me ? chips.filter(x => x.owner === me && SW_HOW[x.delta]).sort((a, b) => by[b.cell] - by[a.cell])[0] : null;
    const need = mode === 'pool' ? 'Who takes it?' : ot ? 'Overtime. Every score moves it.'
      : mode === 'ahead' ? (on.left > 0 ? `You win if nobody scores in the last ${swClock(on.left)}.` : 'You win if nobody scores again.')
      : tied && leader === me ? 'Tied. A tie goes to overtime, so you need a score that lands back on you.'
      : myChip ? `You need ${esc(myChip.side === 'rows' ? g.rowsName : g.colsName)} ${SW_HOW[myChip.delta]}.` : 'You need more than one score.';
    // Change since the last play, and the line, from the chart's points.
    const rival = order.find(pid => pid !== me), ids = me ? [me, rival] : [order[0], order[1]], ser = swSeries(g, m, ids);
    if (ser.pending && !swWait(id + m)) ser.pending = 0;
    let chip = '';
    if (me && ser.pts.length >= 2 && !ser.pending) {
      const prev = ser.pts[ser.pts.length - 2].v[0], dlt = pMe - prev, pl = ser.pts[ser.pts.length - 1].play;
      if (Math.abs(dlt) >= 0.03 && pl && !pl.kickoff) { const what = pl.score ? (pl.score.pts >= 6 ? 'the touchdown' : pl.score.pts === 3 ? 'the field goal' : 'the score') : playGist(pl.text).replace(/^one play$/, 'the last play');
        chip = `<span class="mono sw-chip ${dlt > 0 ? 'up' : 'dn'}">${dlt > 0 ? '+' : '−'}${Math.abs(Math.round(dlt * 100))} on ${esc(what)}</span>`; }
    }
    if (ser.pts.length) { const lp = ser.pts[ser.pts.length - 1]; ser.pts[ser.pts.length - 1] = { ...lp, T: ot ? lp.T : Math.max(lp.T, st.T), v: ids.map(pid => tot[pid] || 0) }; }
    const chart = swChart(ser, k, ot ? k * 900 : st.T, [me ? 'You' : nameOf(ids[0]), ids[1] ? nameOf(ids[1]) : ''], true);
    const sit = !ot ? swSit(g, st) : '';
    // Danger: you are ahead and the team with the ball can already reach a score that moves it.
    let box = '';
    if (mode === 'ahead' && st.off >= 0 && st.ytg <= 35 && !ot) {
      const fg = chips.find(x => x.side === (st.off === 1 ? 'rows' : 'cols') && x.delta === 3);
      box = `<div class="sw-box danger"><div class="sw-h">Danger · ${st.ytg <= 20 ? 'red zone' : 'field goal range'}</div><div class="sw-st">${esc(sit)}</div><div class="sw-ss">${fg.owner === me ? 'A field goal keeps it yours.' : `A field goal hands it to ${esc(nameOf(fg.owner))}.`}</div></div>`;
    } else if (sit) box = `<div class="sw-sit">${esc(sit)}</div>`;
    const way = (mode === 'long' || mode === 'chase') && leader && !tied ? `<div class="sw-box way"><div><div class="sw-h">In your way</div><div class="sw-st">${esc(nameOf(leader))} ${ot ? 'leads now' : 'wins if nobody scores'}.</div></div><div class="sw-wv">${pct(tot[leader] || 0)}</div></div>` : '';
    const best = me && tot[me] ? bestOf(me) : null;
    return `<div class="swv sw-${mode}">${swHead(g, m)}
      ${mode === 'pool' ? '' : `<div class="sw-num">${pct(pMe)}</div><div class="sw-under">${mode === 'long' ? '<span class="sw-chip tag">Long shot</span>' : chip}<span class="sw-sub">your chance · square <span class="mono">${dg(id, mode === 'ahead' ? lead : best)}</span></span></div>`}
      ${mode === 'long' ? '' : chart}
      <div class="sw-need">${need}</div>
      ${box}${mode === 'long' && myChip && !ot ? swChain(g, st, myChip, R || swRoutes(g, od, m), d) : ''}${way}${R ? nextLadder() : ladder(true)}${swAlso(id)}${mode === 'pool' ? '<p class="sw-note">Pick your name under "This is me" to see your own chance.</p>' : ''}${foot}</div>`;
  }
