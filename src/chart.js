  // ---------- chance chart: how each square's chance moved through a quarter (display only) ----------
  // Rebuilt from ESPN's play-by-play, so it is complete whenever you open the page. Every play is one point; each
  // point is the same model the Odds view uses, run from the situation right after that play (seeded, so every phone matches).
  const CH = { sum: {}, tab: {}, pts: {}, busy: {}, drawn: new Set(), err: {}, hover: null };
  const CH_N = 1500;
  const CH_WIN = { Q1: 'Q1', HALF: 'the half', Q3: 'Q3', FINAL: 'the final' };
  const CH_COLORS = 3; // three line colors, validated as one palette (light + dark, all pairs, color-blind safe); see CSS --s1..--s3

  // Play-by-play for this game: the live ESPN summary (refreshed at most every 30 s while it is being watched), or, in a replay, the plays replayed so far.
  async function chLoad(g) {
    const id = g.slot.id, have = CH.sum[id];
    if (REPLAY.on) {
      if (!REPLAY.sum) return;
      const cut = now(), sum = REPLAY.sum;
      const tl = SquaresOdds.timelineFromSummary(sum, true);
      tl.plays = tl.plays.filter(p => (REPLAY.playT[p.id] || 0) <= cut);
      tl.final = !!(g.parsed && g.parsed.state === 'post');
      const key = tl.plays.length + '|' + tl.final;
      if (!have || have.key !== key) { CH.sum[id] = { tl, key, at: Date.now() }; chCompute(g); if (!have) setTimeout(render, 0); }
      return;
    }
    // A locked game isn't polled any more (its scoreboard date is skipped), so after a fresh load it has no ESPN event.
    // Its play-by-play is still there: use the event id saved with the locked result, and take home/away from the
    // summary itself. Without this the chart of every finished game stayed on "Loading" (fixed Dec 17).
    const res = S.results && S.results[id], evId = g.ev ? g.ev.id : (res && res.eventId) || g.slot.espn_event_id;
    if (!evId) { if (S.lastErr && (!S.lastOk || S.lastErr > S.lastOk) && !CH.err[id]) { CH.err[id] = "Couldn't reach ESPN's play-by-play. Retrying."; chPaint(id); } return; }
    const fresh = have && (g.final ? have.tl.final : Date.now() - have.at < 30000);
    if (fresh || CH.busy['load' + id]) return;
    CH.busy['load' + id] = true;
    try {
      const sum = await (await fetch(SUMMARY + encodeURIComponent(evId), { cache: 'no-store' })).json();
      let rowsHome;
      if (g.ev) { const home = (g.ev.competitions[0].competitors || []).find(c => c.homeAway === 'home'); rowsHome = !!home && String(home.team.id) === String(g.rowsId); }
      else {
        const cs = (((sum.header || {}).competitions || [])[0] || {}).competitors || [], rn = g.rowsName || (res && res.rows);
        const tid = rn && S.bracket.teams && S.bracket.teams[rn] && S.bracket.teams[rn].espn_id;
        const r = tid ? cs.find(c => String((c.team || {}).id) === String(tid)) : null;
        rowsHome = r ? r.homeAway === 'home' : C.rowsIsHome(g.slot, null, null);
      }
      const tl = SquaresOdds.timelineFromSummary(sum, rowsHome);
      const key = tl.plays.length + '|' + (tl.plays.length ? tl.plays[tl.plays.length - 1].id : '') + '|' + tl.final;
      const changed = !have || have.key !== key;
      CH.sum[id] = { tl, key, at: Date.now() }; CH.err[id] = null;
      if (changed) chCompute(g);
      if (!have) setTimeout(render, 0); // the Q1/Half/Q3/Final tabs are drawn before the play-by-play arrives; enable them now
    } catch (e) { CH.err[id] = "Couldn't reach ESPN's play-by-play. Retrying."; chPaint(g.slot.id); }
    CH.busy['load' + id] = false;
  }

  // Works out the chance at every point of the selected quarter, a few points per frame so the page never stalls.
  function chCompute(g) {
    const id = g.slot.id, s = CH.sum[id], d = S.digits[id];
    if (!s || !d || !S.odds.tables) return;
    const m = chTab(g), pts = SquaresOdds.windowPoints(s.tl, m, g.final || s.tl.final);
    const cache = CH.pts[id + m] || (CH.pts[id + m] = {});
    const todo = pts.filter(p => !cache[chKey(p)]);
    chPaint(id);
    if (!todo.length || CH.busy[id + m]) return;
    CH.busy[id + m] = true;
    const step = () => {
      const t0 = performance.now();
      while (todo.length && performance.now() - t0 < 24) { const p = todo.shift(); cache[chKey(p)] = SquaresOdds.cellOdds(SquaresOdds.predict(S.odds.tables, p.st, m, CH_N), d); }
      chPaint(id);
      if (todo.length) setTimeout(step, 0); else { CH.busy[id + m] = false; const again = SquaresOdds.windowPoints(CH.sum[id].tl, m, g.final).some(p => !cache[chKey(p)]); if (again) chCompute(g); else if (/^(#\/?)?$/.test(location.hash) && S.me) render(); }
    };
    setTimeout(step, 0);
  }
  const chKey = p => JSON.stringify(p.st);
  function chTab(g) {
    const t = CH.tab[g.slot.id];
    if (t) return t;
    // Between quarters the next payout has no plays yet: stay on the one that just finished until it does.
    const nx = g.next || 'FINAL', k = C.MOMENTS.indexOf(nx) + 1, s = CH.sum[g.slot.id];
    if (k > 1 && s && s.tl.plays.length && !s.tl.plays.some(p => p.per >= k)) return C.MOMENTS[k - 2];
    return nx;
  }

  // The chart's frame (filled in by chPaint once it is in the page and its width is known).
  function chartBox(g) {
    const id = g.slot.id, cur = chTab(g), s = CH.sum[id];
    const started = m => { if (!s) return m === 'Q1'; const k = C.MOMENTS.indexOf(m) + 1; return k === 1 || s.tl.plays.some(p => p.per >= k); };
    const tabs = C.MOMENTS.map(m => `<button class="seg${m === cur ? ' on' : ''}" data-act="ch-tab" data-m="${m}" aria-pressed="${m === cur}"${started(m) ? '' : ' disabled'}>${esc(SHORT[m])}</button>`).join('');
    return `<section class="pchart" id="pchart-${esc(id)}" data-slot="${esc(id)}" data-m="${cur}">
      <div class="pch-head"><div><h3>Chance to win ${CH_WIN[cur]}</h3><p class="muted small">Last digits, ${esc(ah(g, chAbbr(g, 'rows'), chAbbr(g, 'cols'))[0])} (away) first.</p></div>
      <div class="viewtog small-tog" role="group" aria-label="Payout">${tabs}</div></div>
      ${s && s.tl.mismatch && s.tl.mismatch[C.MOMENTS.indexOf(cur) + 1] ? `<p class="muted small">ESPN's play-by-play for this quarter is missing a score right now, so the lines may be off. The payout uses ESPN's official quarter score.</p>` : ''}
      <p class="pch-swing" hidden></p>
      <div class="pch-legend" aria-hidden="true"></div>
      <div class="pch-plot"><p class="muted small pch-msg">Loading the play-by-play…</p></div>
      <details class="pch-table"><summary class="small">Table</summary><div></div></details>
    </section>`;
  }

  // Overtime has no running clock (every play is stamped at the end of regulation), so its plays are spaced evenly in a
  // stretch of their own after 0:00. `u` is a point's place on the axis: game seconds, then the overtime stretch.
  const CH_OT = 270;
  const chOt = per => per > 5 ? `${per - 4}OT` : 'OT';
  const chOtPlays = tl => { const o = tl.plays.filter(p => p.per > 4); return o.map((p, i) => ({ p, u: 3600 + CH_OT * (i + 1) / (o.length + 1) })); };
  function chPlace(tl, m, pts) {
    const at = m === 'FINAL' ? new Map(chOtPlays(tl).map(o => [o.p, o.u])) : new Map();
    return pts.map(p => ({ ...p, u: at.size && p.done ? 3600 + CH_OT : at.get(p.play) || p.T }));
  }
  // An open play table stays open (and where it was scrolled) when the page redraws as the game moves on.
  CH.table = {};
  function chKeepTable(el, id) {
    const d = el.querySelector('.pch-table'); if (!d || d.dataset.keep) return;
    const st = CH.table[id] || (CH.table[id] = { open: false, y: 0 }), box = d.querySelector('div');
    d.dataset.keep = '1'; d.open = st.open;
    d.querySelector('summary').addEventListener('click', () => { st.open = !d.open; });
    box.addEventListener('scroll', () => { st.y = box.scrollTop; }, { passive: true });
  }

  // Draws (or redraws) the chart for one game from whatever points are worked out so far.
  function chPaint(id) {
    const el = document.getElementById('pchart-' + id); if (!el) return;
    const g = S.games[id], m = chTab(g), s = CH.sum[id], plot = el.querySelector('.pch-plot');
    if (el.dataset.m !== m) { setTimeout(render, 0); return; } // the chart moved on to a new quarter: redraw its title and tabs too
    chKeepTable(el, id);
    if (!s) { plot.innerHTML = `<p class="muted small pch-msg">${esc(CH.err[id] || 'Loading the play-by-play…')}</p>`; return; }
    const owners = S.sq && S.sq.owners; if (!owners) return;
    const dg = S.digits[id], sc = i => pairOf(g, dg, i);
    const all = SquaresOdds.windowPoints(s.tl, m, g.final || s.tl.final), cache = CH.pts[id + m] || {};
    const pts = chPlace(s.tl, m, all).filter(p => cache[chKey(p)]).map(p => ({ ...p, c: cache[chKey(p)] }));
    if (!all.length) { plot.innerHTML = `<p class="muted small pch-msg">Starts when ${esc(SHORT[m] === 'Q1' ? 'the game kicks off' : 'this quarter begins')}.</p>`; return; }
    if (pts.length < 2) { plot.innerHTML = `<p class="muted small pch-msg">Working out the odds for ${all.length} plays…</p>`; return; }
    const pending = all.length - pts.length;
    // While live, the latest point shows the same numbers as the odds box under the chart (same situation, one run),
    // instead of a second, smaller simulation that can differ by a few points.
    if (g.live && !pending) {
      const od = gameOdds(g), lp = pts[pts.length - 1];
      if (od && !od.pre && od.by[m] && !lp.done && od.state.hs === lp.st.hs && od.state.as === lp.st.as && Math.abs(od.state.T - lp.st.T) <= 60) pts[pts.length - 1] = { ...lp, c: od.by[m] };
    }

    // Which squares get a line: the three most likely right now (or the winner and the two that came closest),
    // colored in board order so a square keeps its color while it stays in the top three.
    const last = pts[pts.length - 1].c, peak = new Array(100).fill(0);
    for (const p of pts) for (let i = 0; i < 100; i++) if (p.c[i] > peak[i]) peak[i] = p.c[i];
    const done = !!pts[pts.length - 1].done;
    const rank = done ? [...Array(100).keys()].sort((a, b) => (last[b] - last[a]) || (peak[b] - peak[a])) : [...Array(100).keys()].sort((a, b) => last[b] - last[a]);
    const top = rank.slice(0, CH_COLORS).sort((a, b) => a - b);
    // Sticky colors: a square keeps its color for as long as it stays in the top three of this chart; a newcomer takes the freed color.
    CH.sticky = CH.sticky || {}; const sk = id + '|' + m, prev = CH.sticky[sk] || {};
    const colorOfCell = {}, used = new Set();
    top.forEach(c => { if (prev[c]) { colorOfCell[c] = prev[c]; used.add(prev[c]); } });
    top.forEach(c => { if (!colorOfCell[c]) { let k = 1; while (used.has(k)) k++; colorOfCell[c] = k; used.add(k); } });
    CH.sticky[sk] = colorOfCell;
    let mine = null;
    if (S.me) { const my = [...Array(100).keys()].filter(i => owners[i] === S.me && !top.includes(i)).sort((a, b) => last[b] - last[a] || peak[b] - peak[a]); if (my.length && !top.some(i => owners[i] === S.me)) mine = my[0]; }
    const rest = [...Array(100).keys()].filter(i => !top.includes(i) && i !== mine && peak[i] >= 0.02);

    // Geometry from the real width, so text stays its true size on a phone.
    const W = Math.max(300, plot.clientWidth || 600), narrow = W < 520;
    const H = narrow ? 230 : 270, L = 34, Rm = narrow ? 104 : 156, T = 22, B = 26;
    const k = C.MOMENTS.indexOf(m) + 1, x0 = (k - 1) * 900, xr = k * 900, ot = m === 'FINAL' && s.tl.plays.some(p => p.per > 4), x1 = xr + (ot ? CH_OT : 0);
    const ymaxRaw = Math.max(...top.map(i => peak[i]), mine != null ? peak[mine] : 0, 0.05);
    const ymax = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1].find(v => v >= ymaxRaw - 1e-9) || 1;
    const X = t => L + (Math.min(x1, Math.max(x0, t)) - x0) / (x1 - x0) * (W - L - Rm), Y = v => T + (1 - Math.min(v, ymax) / ymax) * (H - T - B);
    const path = i => pts.map((p, j) => `${j ? 'L' : 'M'}${X(p.u).toFixed(1)},${Y(p.c[i]).toFixed(1)}`).join('');
    const step = { 0.1: 0.05, 0.2: 0.1, 0.3: 0.1, 0.4: 0.1, 0.5: 0.1, 0.6: 0.2, 0.8: 0.2, 1: 0.25 }[ymax] || ymax / 4; // round ticks: 0/10/20/30%, not 8/15/22
    const yt = []; for (let v = 0; v <= ymax + 1e-9; v += step) yt.push(Math.round(v * 100) / 100);
    const grid = yt.map(v => `<line class="pch-grid" x1="${L}" x2="${W - Rm + 6}" y1="${Y(v)}" y2="${Y(v)}"/><text class="pch-ax" x="${L - 6}" y="${Y(v) + 3.5}" text-anchor="end">${Math.round(v * 100)}%</text>`).join('');
    const xt = [0, 300, 600, 900].map(o => `<text class="pch-ax" x="${X(x0 + o)}" y="${H - 8}" text-anchor="${o === 0 ? 'start' : o === 900 ? 'end' : 'middle'}">${['15:00', '10:00', '5:00', '0:00'][o / 300]}</text>`).join('')
      + (ot ? `<line class="pch-divide" x1="${X(xr)}" x2="${X(xr)}" y1="${T}" y2="${H - B}"/><text class="pch-ax" x="${(X(xr) + X(x1)) / 2}" y="${H - 8}" text-anchor="middle">OT</text>` : '');
    const ra = (team(g.rowsName) || {}).abbr || g.rowsName, ca = (team(g.colsName) || {}).abbr || g.colsName;
    const otHid = ot ? chOtPlays(s.tl).filter(o => o.p.score && !pts.some(q => q.play === o.p)).map(o => ({ u: o.u, play: o.p })) : []; // scores while the odds are paused still get a mark
    const scores = [...pts.filter(p => p.play && p.play.score), ...otHid].map(p => { const sc = p.play.score; const what = sc.pts >= 6 ? 'TD' : sc.pts === 3 ? 'FG' : sc.pts === 2 ? 'SAF' : sc.pts === 1 ? 'XP' : '+' + sc.pts; return { x: X(p.u), lab: `${sc.side === 'rows' ? ra : ca} ${what}` }; });
    let lastLabX = -99;
    const scoreMarks = scores.map(s2 => { const show = s2.x - lastLabX > 44; if (show) lastLabX = s2.x; return `<line class="pch-score" x1="${s2.x}" x2="${s2.x}" y1="${T - 4}" y2="${H - B}"/>${show ? `<text class="pch-scoretxt" x="${s2.x}" y="${T - 8}" text-anchor="middle">${esc(s2.lab)}</text>` : ''}`; }).join('');
    const lead = top.slice().sort((a, b) => last[b] - last[a])[0];
    // Final for this payout: the winning square's line goes gold and heavier, the near-misses fade back.
    const won = done && last[lead] > 0.5 ? lead : null;
    const lineCol = i => i === won ? 'var(--gold)' : `var(--s${colorOfCell[i]})`;
    const areaD = `${path(lead)}L${X(pts[pts.length - 1].u).toFixed(1)},${Y(0)}L${X(pts[0].u).toFixed(1)},${Y(0)}Z`;
    const animKey = id + m + top.join(',');
    const anim = !CH.drawn.has(animKey) && !reduced(); CH.drawn.add(animKey);
    const lx = X(pts[pts.length - 1].u);
    // Direct labels at the end of each colored line, nudged apart so they never overlap.
    const labs = [...top.map(i => ({ i, y: Y(last[i]), k: colorOfCell[i] })), ...(mine != null ? [{ i: mine, y: Y(last[mine]), me: true }] : [])].sort((a, b) => a.y - b.y);
    for (let j = 1; j < labs.length; j++) if (labs[j].y - labs[j - 1].y < 15) labs[j].y = labs[j - 1].y + 15;
    const over = labs.length ? labs[labs.length - 1].y - (H - B) : 0; if (over > 0) labs.forEach(l => { l.y -= over; });
    for (let j = 0; j < labs.length; j++) if (labs[j].y < T) labs[j].y = T + j * 15;
    const who = i => owners[i] ? nameOf(owners[i]) : 'Blank';
    const labSvg = labs.map(l => `<text class="pch-lab${won != null && l.i !== won ? ' lost' : ''}" x="${lx + 10}" y="${l.y + 4}"><tspan class="pch-sc">${sc(l.i)}</tspan> ${esc(narrow && who(l.i).length > 6 && owners[l.i] ? initials(owners[l.i]) : who(l.i))} <tspan class="pch-v${l.i === won ? ' won' : ''}">${l.i === won ? 'won' : pct(last[l.i])}</tspan></text>`).join('');
    const live = !done && g.live;
    const svg = `<svg class="pch-svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(`Chance to win ${C.MOMENT_LABEL[m]}: ${top.map(i => `${sc(i)} ${who(i)} ${pct(last[i])}`).join(', ')}`)}">
      <defs><linearGradient id="pchg-${esc(id)}" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="${lineCol(lead)}" stop-opacity=".22"/><stop offset="1" stop-color="${lineCol(lead)}" stop-opacity="0"/></linearGradient></defs>
      ${grid}${xt}${scoreMarks}
      ${rest.map(i => `<path class="pch-rest" data-i="${i}" d="${path(i)}"/>`).join('')}
      <path class="pch-area${anim ? ' fade' : ''}" d="${areaD}" fill="url(#pchg-${esc(id)})"/>
      ${mine != null ? `<path class="pch-me${anim ? ' draw' : ''}" d="${path(mine)}"/>` : ''}
      ${top.map(i => `<path class="pch-line${anim ? ' draw' : ''}${won != null ? (i === won ? ' won' : ' lost') : ''}" style="stroke:${lineCol(i)}" d="${path(i)}" pathLength="1"/>`).join('')}
      ${top.map(i => `<circle class="pch-dot${live ? ' now' : ''}${won != null && i !== won ? ' lost' : ''}" cx="${lx}" cy="${Y(last[i])}" r="${i === won ? 5.5 : 4.5}" style="fill:${lineCol(i)}"/>`).join('')}
      ${mine != null ? `<circle class="pch-dot me" cx="${lx}" cy="${Y(last[mine])}" r="3.5"/>` : ''}
      ${labSvg}
      <line class="pch-hair" x1="0" x2="0" y1="${T}" y2="${H - B}" style="display:none"/>
      <rect class="pch-hit" x="${L}" y="0" width="${W - L - Rm}" height="${H}" fill="transparent"/>
    </svg>`;
    const note = pending ? `<p class="muted small pch-msg">Working out ${pending} more play${pending === 1 ? '' : 's'}…</p>` : done ? `<p class="muted small pch-msg">Final for this payout.${ot && s.tl.plays.some(p => p.per > 4 && SquaresOdds.otAhead(p.st)) ? ' In overtime the odds pause while one team is ahead.' : ''}</p>` : '';
    plot.innerHTML = svg + `<div class="pch-tip" role="status" aria-live="off" hidden></div><div class="pch-read" aria-live="off"></div>` + note;
    el.querySelector('.pch-legend').innerHTML = top.map(i => `<span><i class="sw" style="background:${lineCol(i)}"></i><b class="mono">${sc(i)}</b> ${esc(who(i))}</span>`).join('') +
      (mine != null ? `<span><i class="sw me"></i>your best: <b class="mono">${sc(mine)}</b></span>` : '') + (rest.length ? `<span><i class="sw rest"></i>other squares</span>` : '');
    const tb = el.querySelector('.pch-table > div');
    if (tb) tb.innerHTML = `<table class="st plain"><thead><tr><th>Time</th><th>Play</th>${top.map(i => `<th class="mono">${sc(i)}<br><span class="muted">${esc(narrow && owners[i] ? initials(owners[i]) : who(i))}</span></th>`).join('')}</tr></thead><tbody>${pts.slice().reverse().map(p => `<tr><td class="mono">${esc(chWhen(p, m))}</td><td class="small"><span class="pt-play">${esc(chPlayText(p, g))}</span></td>${top.map(i => `<td class="mono">${pct(p.c[i])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    if (tb && CH.table[id].open && CH.table[id].y) tb.scrollTop = CH.table[id].y;
    const sw = el.querySelector('.pch-swing');
    if (sw) { const h = pending ? '' : swingLine(g, pts, p => p.c, done ? 'Biggest swing' : 'Biggest swing so far'); sw.innerHTML = h; sw.hidden = !h; }
    CH.view = CH.view || {}; CH.view[id] = { pts, top, mine, colorOfCell, col: lineCol, X, Y, W, H, T, B, L, Rm, m, who, sc };
    chReadoutAfterPaint(id);
  }
  const chAbbr = (g, side) => { const n = side === 'rows' ? g.rowsName : g.colsName; return (team(n) || {}).abbr || n || (side === 'rows' ? 'rows' : 'columns'); };
  const chWhen = (p, m) => p.play && p.play.kickoff ? 'Kickoff' : p.play && p.play.end ? 'End' : p.play && p.play.clock ? `${p.play.per > 4 ? chOt(p.play.per) : 'Q' + p.play.per + ' ' + p.play.clock}` : `Start of Q${C.MOMENTS.indexOf(m) + 1}`;
  // ESPN's play text in plainer words: no clock stamp, formation, jersey numbers or tackler lists.
  function chClean(text) {
    return String(text || '').replace(/\s+/g, ' ').trim().replace(/^\(\d+:\d+\) ?/, '').replace(/^(no huddle|shotgun|pistol|under center)([- ]+(no huddle|shotgun|pistol))* /i, '')
      .replace(/\s*\([^()]*(\)|$)/g, '').replace(/#\d+ /g, '').replace(/\b([A-Z])\.(?=[A-Z][a-z])/g, '$1. ').replace(/,? clock \d+:\d+/gi, '').replace(/,? end of play\b.*/i, '')
      .replace(/ yards? gain\b/g, m => m.replace(' gain', '')).replace(/ broken up by.*$/i, '').replace(/ thrown to [A-Z]+\d+/g, '').replace(/ caught at [A-Z]+\d+,?/g, '')
      .replace(/\bto the ([A-Z]{2,}?)0?0\b/g, 'to the goal line').replace(/\b([A-Z]{2,})0?(\d{1,2})\b/g, '$1 $2').trim();
  }
  function chPlayText(p, g) {
    if (!p.play || p.play.kickoff) return 'Kickoff';
    if (p.play.end) return `End: ${ah(g, p.st.hs, p.st.as).join('-')}`;  // st.hs/as = rows/cols score
    const s = p.st, t = chClean(p.play.text);
    return `${ah(g, s.hs, s.as).join('-')} · ${t.length > 90 ? t.slice(0, 88) + '…' : t}`;
  }

  // Biggest swing this quarter, for the live card: the single play that moved one person's chance at the next payout
  // the most (their squares summed). Needs the play-by-play the chart already loads; nothing until it's there.
  // A non-scoring play in a few words from ESPN's text ("No Huddle-Shotgun #5 D.Williams pass complete … for 31 yards"
  // → "a 31-yard pass"). ESPN's text leads with formation and jersey numbers, so it's never shown raw.
  function playGist(text) {
    const t = String(text || '').toLowerCase(), yd = (t.match(/for (\d+) yards?/) || [])[1];
    const kind = /intercept/.test(t) ? 'interception' : /fumble/.test(t) ? 'fumble' : /sack/.test(t) ? 'sack' : /punt/.test(t) ? 'punt'
      : /field goal.*(no good|missed|blocked)/.test(t) ? 'missed field goal' : /pass/.test(t) ? (/incomplete/.test(t) ? 'incomplete pass' : 'pass')
      : /rush|run|scramble|kneel/.test(t) ? 'run' : /penalty/.test(t) ? 'penalty' : '';
    if (!kind) return 'one play';
    const big = yd && +yd >= 10 && /^(pass|run)$/.test(kind);
    return big ? `a ${yd}-yard ${kind}` : `${/^[aeiou]/.test(kind) ? 'an' : 'a'} ${kind}`;
  }
  // The one play that moved one person's chance at this payout the most (their squares summed), as a line of text.
  // Used by the live card ("this quarter") and as the headline over every chart, finished payouts included.
  function swingLine(g, pts, chances, label) {
    const owners = S.sq && S.sq.owners; if (!owners) return '';
    let best = null, prev = null, px = null;
    for (const x of pts) {
      const pr = chances(x), bo = {};
      for (let i = 0; i < 100; i++) if (owners[i]) bo[owners[i]] = (bo[owners[i]] || 0) + pr[i];
      if (prev) for (const k of new Set([...Object.keys(bo), ...Object.keys(prev)])) { const d = (bo[k] || 0) - (prev[k] || 0); if (!best || Math.abs(d) > Math.abs(best.d)) best = { k, from: prev[k] || 0, to: bo[k] || 0, d, x, px }; }
      prev = bo; px = x;
    }
    if (!best || Math.abs(best.d) < 0.12 || !best.x.play) return '';
    // The kickoff after a touchdown is the first point that knows how the conversion went: that's what moved the odds.
    const conv = /kickoff/i.test(best.x.play.text || '') && best.px && best.px.play && best.px.play.score && best.px.play.score.pts === 6 ? best.px.play : null;
    const pl = conv || best.x.play, ab = side => { const n = side === 'rows' ? g.rowsName : g.colsName; return (team(n) || {}).abbr || n; };
    const what = pl.score ? `${ab(pl.score.side)} ${pl.score.pts >= 6 ? 'touchdown' : pl.score.pts === 3 ? 'field goal' : pl.score.pts === 2 ? 'safety' : '+' + pl.score.pts}`
      : playGist(pl.text);
    // The closing point of an overtime game covers every play since the odds paused, so it is never "one play".
    const how = conv && !(pl.per > 4) ? `on the conversion after the ${esc(what)}` : pl.per > 4 || (pl.end && best.x.u > 3600) ? 'in overtime' : pl.end ? 'by the end' : `on ${esc(what)}`;
    return `${esc(label)}: ${pTag(best.k)} <b class="mono">${pct(best.from)} → ${pct(best.to)}</b> ${how}${pl.clock && !(pl.per > 4) ? ` <span class="mono">(Q${pl.per} ${esc(pl.clock)})</span>` : ''}`;
  }
  CH.swing = {};
  function chSwing(g) {
    const id = g.slot.id, m = g.next, sum = CH.sum[id], cache = CH.pts[id + m];
    if (!sum || !cache || !S.sq) return '';
    const pts = SquaresOdds.windowPoints(sum.tl, m, false).filter(x => cache[chKey(x)]);
    const key = id + m + pts.length; if (CH.swing[id] && CH.swing[id].key === key) return CH.swing[id].html;
    const line = swingLine(g, pts, x => cache[chKey(x)], 'Biggest swing this quarter'), html = line ? `<div class="rn-swing">${line}</div>` : '';
    CH.swing[id] = { key, html };
    return html;
  }

  // Crosshair + readout. Wide charts: a floating box next to the pointer. Phones: a fixed strip under the chart,
  // so a finger never hides the lines; the strip shows the latest play at rest and keeps a scrubbed moment after the
  // finger lifts (tap "Now" to go back). Either way it lists the 4 most likely squares at THAT play, plus your best then.
  const chNarrow = v => v.W < 520 || window.matchMedia('(max-width: 600px)').matches;
  const chNearest = (v, x) => { let best = 0; for (let j = 1; j < v.pts.length; j++) if (Math.abs(v.X(v.pts[j].u) - x) < Math.abs(v.X(v.pts[best].u) - x)) best = j; return v.pts[best]; };
  function chRows(v, p) {
    const owners = S.sq ? S.sq.owners : [];
    // top 4 at this play; squares under 0.5% are noise once one square is a lock, so they're dropped (the leader always stays)
    const lead = [...Array(100).keys()].sort((a, b) => p.c[b] - p.c[a]).slice(0, 4).filter((i, k) => k === 0 || p.c[i] >= 0.005);
    let myNow = null;
    if (S.me && !lead.some(i => owners[i] === S.me)) {
      for (let i = 0; i < 100; i++) if (owners[i] === S.me && (myNow == null || p.c[i] > p.c[myNow] + 1e-9)) myNow = i;
      if (v.mine != null && myNow != null && p.c[v.mine] >= p.c[myNow] - 1e-9) myNow = v.mine; // a tie goes to the dashed "your best" line
    }
    return [...lead.map(i => ({ i, k: v.colorOfCell[i], col: v.colorOfCell[i] ? v.col(i) : null, me: !!S.me && owners[i] === S.me })), ...(myNow != null ? [{ i: myNow, me: true, mineOnly: true }] : [])];
  }
  const chSw = (v, row) => row.k ? `<i class="sw" style="background:${row.col}"></i>` : `<i class="sw${row.mineOnly || row.i === v.mine ? ' me' : ' rest'}"></i>`;
  function chClearMarks(svg) {
    svg.querySelectorAll('.pch-hdot').forEach(n => n.remove());
    svg.querySelectorAll('.pch-rest.hot').forEach(n => n.classList.remove('hot'));
    const hair = svg.querySelector('.pch-hair'); if (hair) hair.style.display = 'none';
  }
  function chMarks(svg, v, p, rows) {
    chClearMarks(svg);
    const hx = v.X(p.u), hair = svg.querySelector('.pch-hair'), NS = 'http://www.w3.org/2000/svg';
    hair.setAttribute('x1', hx); hair.setAttribute('x2', hx); hair.style.display = '';
    for (const row of rows) {
      const dot = document.createElementNS(NS, 'circle'); dot.setAttribute('class', 'pch-hdot' + (row.k ? '' : ' off')); dot.setAttribute('cx', hx); dot.setAttribute('cy', v.Y(p.c[row.i])); dot.setAttribute('r', row.k ? 4.5 : 3.5);
      if (row.k) dot.style.fill = row.col;
      svg.appendChild(dot);
      if (!row.k) { const rp = svg.querySelector(`.pch-rest[data-i="${row.i}"]`); if (rp) rp.classList.add('hot'); }
    }
    return hx;
  }
  function chStrip(box, v, p, rows, scrubbed) {
    const el = box.querySelector('.pch-read'); if (!el) return;
    const id = box.dataset.slot, cell = row => `<div class="pr-r${row.mineOnly ? ' pr-me' : ''}">${chSw(v, row)}<b class="mono">${pct(p.c[row.i])}</b><span class="mono">${esc(v.sc(row.i))}</span><span class="pr-n">${esc(v.who(row.i))}${row.me ? ' (you)' : ''}</span></div>`;
    el.innerHTML = `<div class="pr-h"><b class="mono">${esc(chWhen(p, v.m))}</b>${scrubbed ? `<button class="mini pr-now" data-act="ch-now" data-slot="${esc(id)}">Now</button>` : `<span class="pr-tag">${p.done ? 'Final' : 'Latest'} · slide the chart</span>`}</div>
      <div class="pr-p">${esc(p.play && p.play.end ? `${C.MOMENT_LABEL[v.m]}, score ${ah(S.games[id], p.st.hs, p.st.as).join('-')}` : chPlayText(p, S.games[id]))}</div>
      <div class="pr-g">${rows.filter(r => !r.mineOnly).map(cell).join('')}</div>${rows.filter(r => r.mineOnly).map(cell).join('')}`;
    el.classList.toggle('scrub', !!scrubbed);
  }
  // Called at the end of every paint: phones get the strip filled (latest play, or the moment being looked at).
  function chReadoutAfterPaint(id) {
    const box = document.querySelector(`.pchart[data-slot="${id}"]`), v = CH.view && CH.view[id]; if (!box || !v || !v.pts.length) return;
    if (!chNarrow(v)) return;
    const svg = box.querySelector('.pch-svg'), key = id + '|' + v.m;
    CH.scrub = CH.scrub || {};
    if (CH.scrub[key] != null) { const p = chNearest(v, v.X(CH.scrub[key])), rows = chRows(v, p); chMarks(svg, v, p, rows); chStrip(box, v, p, rows, true); }
    else { const p = v.pts[v.pts.length - 1]; chStrip(box, v, p, chRows(v, p), false); }
  }
  function chHover(e) {
    const svg = e.target.closest('.pch-svg'); if (!svg) return;
    const box = svg.closest('.pchart'), id = box.dataset.slot, v = CH.view && CH.view[id]; if (!v) return;
    const r = svg.getBoundingClientRect(), x = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
    const p = chNearest(v, x), rows = chRows(v, p);
    const hx = chMarks(svg, v, p, rows);
    const tip = box.querySelector('.pch-tip');
    if (chNarrow(v)) { tip.hidden = true;
      if (p === v.pts[v.pts.length - 1]) { chNow(id); return; } // the last play, or the empty space after it: stay live, don't pin
      CH.scrub = CH.scrub || {}; CH.scrub[id + '|' + v.m] = p.u; chStrip(box, v, p, rows, true); return; }
    tip.hidden = false; tip.textContent = '';
    const h = document.createElement('div'); h.className = 'tt-h mono'; h.textContent = chWhen(p, v.m); tip.appendChild(h);
    const pl = document.createElement('div'); pl.className = 'tt-p'; pl.textContent = chPlayText(p, S.games[id]); tip.appendChild(pl);
    const sub = document.createElement('div'); sub.className = 'tt-s'; sub.textContent = 'Most likely right here'; tip.appendChild(sub);
    for (const row of rows) {
      const d = document.createElement('div'); d.className = 'tt-r' + (row.mineOnly ? ' tt-me' : '');
      const sw = document.createElement('i'); sw.className = 'sw' + (row.k ? '' : row.mineOnly || row.i === v.mine ? ' me' : ' rest'); if (row.k) sw.style.background = row.col;
      const val = document.createElement('b'); val.className = 'mono'; val.textContent = pct(p.c[row.i]);
      const nm = document.createElement('span'); nm.textContent = ` ${v.sc(row.i)} ${v.who(row.i)}${row.me ? ' (you)' : ''}`;
      d.append(sw, val, nm); tip.appendChild(d);
    }
    const tw = tip.offsetWidth || 180, left = hx + 12 + tw > v.W ? hx - 12 - tw : hx + 12;
    tip.style.left = Math.max(0, left) + 'px'; tip.style.top = '8px';
  }
  function chLeave(e) {
    const box = e.target.closest('.pchart'); if (!box) return;
    const v = CH.view && CH.view[box.dataset.slot]; if (v && chNarrow(v)) return; // phones keep the moment until "Now"
    const svg = box.querySelector('.pch-svg'); if (svg) chClearMarks(svg);
    const tip = box.querySelector('.pch-tip'); if (tip) tip.hidden = true;
  }
  function chNow(id) { const v = CH.view && CH.view[id]; if (CH.scrub && v) delete CH.scrub[id + '|' + v.m]; const box = document.querySelector(`.pchart[data-slot="${id}"]`); if (box) { const svg = box.querySelector('.pch-svg'); if (svg) chClearMarks(svg); } chReadoutAfterPaint(id); }
  document.addEventListener('pointermove', e => { if (e.target.closest && e.target.closest('.pch-hit')) chHover(e); });
  document.addEventListener('pointerdown', e => { if (e.target.closest && e.target.closest('.pch-hit')) chHover(e); });
  document.addEventListener('pointerout', e => { if (e.target.closest && e.target.closest('.pch-hit')) chLeave(e); });
  let chResize = null;
  window.addEventListener('resize', () => { clearTimeout(chResize); chResize = setTimeout(() => document.querySelectorAll('.pchart').forEach(el => chPaint(el.dataset.slot)), 150); });
  // Repaint and keep the play-by-play fresh while a chart is on screen.
  function chMount() {
    document.querySelectorAll('.pchart').forEach(el => { const g = S.games[el.dataset.slot]; if (!g) return; chPaint(g.slot.id); chLoad(g); if (CH.sum[g.slot.id]) chCompute(g); });
  }
  setInterval(() => { if (!document.hidden) document.querySelectorAll('.pchart').forEach(el => { const g = S.games[el.dataset.slot]; if (g && (g.live || REPLAY.on)) chLoad(g); }); }, REPLAY.on ? 2000 : 15000);
