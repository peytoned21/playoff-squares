  // ---------- sweat mode: one payout that is about to be decided, full screen (display only) ----------
  // Opt-in: a "Sweat is on" button appears on a live game in the last 3:00 of the quarter that pays next (earlier for
  // you once your chance reaches 25%, the same bar as the phone alerts; always in overtime). Every number here is one
  // the game page already shows: gameOdds() for the chances, tryOutcomes() for a pending extra point, the chart's
  // per-play points for the line. Payouts, locks and results are never touched.
  // pool.json "sweat": "open" shows it to everyone; "off" hides it; anything else shows it to TESTERS in the Home Screen
  // app, or to anyone with ?sweat=1 on the link.
  // Dec 24 redesign, "the race": in the last 3:00 about 2 of 25 people have a 15% chance and 18 are under 1%, so the
  // screen is about who takes the payout, the same for everyone, with one line on what to root for and what it does to
  // the standings. A bowl's Q1 and Q3 (the smallest payouts) open it only for people at 15% or better.
  const SW = { watch: null, timer: null, tries: {}, flash: {}, flag: Q.get('sweat') === '1' };
  const SW_LEFT = 180, SW_EARLY = 0.25, SW_IN = 0.15, SW_VIEW = 480;
  const SW_HOW_S = { 2: 'safety', 3: 'field goal', 6: 'touchdown, kick missed', 7: 'touchdown and kick', 8: 'touchdown and two' };
  const SW_ROOT = { 3: 'to kick a field goal', 7: 'to score a touchdown and make the kick', 8: 'to score a touchdown and get two', 6: 'to score a touchdown and miss the kick', 2: 'to get a safety' };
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
    const small = g.round === 0 && (g.next === 'Q1' || g.next === 'Q3'), clock = left <= SW_LEFT;
    if (clock && !small) return { why: 'clock', left };
    const od = id && S.sq && S.odds.tables ? gameOdds(g) : null, by = od && od.by[g.next], p = by ? swSum(by, id) : 0;
    // Once it is open it stays open to the end of the payout, even if your chance drops below the bar.
    const open = SW.watch && !SW.watch.ended && SW.watch.id === g.slot.id && SW.watch.m === g.next;
    if (clock && (p >= SW_IN || open)) return { why: 'clock', left };
    return p >= SW_EARLY || open ? { why: 'you', left, p } : null;
  }
  function sweatBtn(g) {
    if (!S.pool || !sweatFor(S.me)) return '';
    const on = swOn(g, S.me); if (!on) return '';
    const tail = on.why === 'ot' ? 'overtime' : on.why === 'you' ? 'you\'re close' : on.left > 0 ? 'last 3:00' : 'deciding now';
    return `<a class="sw-go" href="#/game/${g.slot.id}/sweat"><span class="sw-dot" aria-hidden="true"></span><span class="sw-go-t">Sweat is on</span><span class="mono sw-go-s">${tail}</span></a>`;
  }

  function swHead(g, m) {
    const ab = n => (team(n) || {}).abbr || n, sc = g.parsed && g.parsed.state !== 'pre' ? g.parsed.live : g.final || [0, 0];
    const score = !g.live && !g.final && !(g.parsed && g.parsed.state === 'post') ? esc(matchup(g, ab)) : ah(g, `${esc(ab(g.rowsName))} ${sc[0]}`, `${esc(ab(g.colsName))} ${sc[1]}`).join(' · ');
    const p = g.parsed, per = p ? p.period || 1 : 4, q = per > 4 ? (per === 5 ? 'OT' : `${per - 4}OT`) : `Q${per}`;
    const clk = !g.live ? (g.final ? 'Final' : '') :  p.statusName === 'STATUS_HALFTIME' ? 'Half' : p.statusName === 'STATUS_END_PERIOD' ? `End<br>${q}` : per > 4 ? q : `${q}<br>${esc(p.clock)}`;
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
  function swChart(ser, k, nowT, names, live, gold = true) {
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
    if (two && Math.abs(t0 - t1) < 13) { if (t0 <= t1) t0 = t1 - 13; else t1 = t0 - 13; } // two close lines: stack the names
    const tx = left ? lx - 10 : lx + 9, anc = left ? 'end' : 'start', pc = v => Math.round(v * 100);
    const aria = `${names[0]}: ${pct(pts[0].v[0])} to ${pct(lastp.v[0])} this stretch.${two ? ` ${names[1]}: ${pct(lastp.v[1])}.` : ''}`;
    const lab = flat ? ['', 'now', ''] : [swClock(end - x0), live ? 'now' : '', live ? '0:00' : 'end'];
    return `<svg class="sw-chart${gold ? '' : ' plain'}" viewBox="-2 0 364 124" role="img" aria-label="${esc(aria)}">
      ${toPlay > 2 ? `<rect x="${(W - toPlay).toFixed(1)}" y="6" width="${toPlay.toFixed(1)}" height="104" class="sw-c-zone"/>` : ''}
      <line x1="0" y1="110" x2="${W}" y2="110" class="sw-c-ax"/><line x1="0" y1="60" x2="${W}" y2="60" class="sw-c-ax sw-c-dash"/>
      <text x="0" y="55" class="sw-c-t">50%</text>
      ${two ? `<polyline points="${line(1)}" class="sw-c-riv"/><circle cx="${lx.toFixed(1)}" cy="${y1.toFixed(1)}" r="3.5" class="sw-c-rivd"/><text x="${tx.toFixed(1)}" y="${t1.toFixed(1)}" text-anchor="${anc}" class="sw-c-t sw-c-rivt">${esc(names[1])} ${pc(lastp.v[1])}</text>` : ''}
      <polyline points="${line(0)}" class="sw-c-me"/><circle cx="${lx.toFixed(1)}" cy="${y0.toFixed(1)}" r="9" class="sw-c-halo"/><circle cx="${lx.toFixed(1)}" cy="${y0.toFixed(1)}" r="5" class="sw-c-med"/>
      <text x="${tx.toFixed(1)}" y="${t0.toFixed(1)}" text-anchor="${anc}" class="sw-c-t sw-c-met">${esc(names[0])} ${pc(lastp.v[0])}</text>
      <text x="0" y="122" class="sw-c-t">${lab[0]}</text>${lab[1] ? `<text x="${Math.max(12, Math.min(W - 12, lx)).toFixed(1)}" y="122" text-anchor="middle" class="sw-c-t sw-c-now">${lab[1]}</text>` : ''}${toPlay > 40 || !live ? `<text x="${W}" y="122" text-anchor="end" class="sw-c-t">${lab[2]}</text>` : ''}
    </svg>`;
  }
  // What this payout would do to the standings: each contender's place now and after winning it.
  function swStakes(g, m, ids) {
    const all = S.players.map(p => p.id), pts = g.pts[C.MOMENTS.indexOf(m)], now = Object.fromEntries(C.standings(all, S.payouts).rows.map(r => [r.id, r]));
    const me = S.me && now[S.me] ? now[S.me].rank : null, any = S.payouts.length > 0, out = {};
    for (const id of ids) {
      const rows = C.standings(all, S.payouts.concat({ owner: id, points: pts, round: g.round, moment: m, slot: g.slot.id })).rows, r = rows.find(x => x.id === id), mine = rows.find(x => x.id === S.me);
      out[id] = { from: now[id].rank, to: r.rank, up: any && r.rank < now[id].rank, passes: any && me != null && id !== S.me && now[id].rank >= me && r.rank < mine.rank };
    }
    return out;
  }
  const swPlace = n => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
  // The headline: where this payout stands, in the pool's terms. "One stop" only on a late fourth down, when it is true.
  function swSay(g, m, x) {
    const cash = money(g.pts[C.MOMENTS.indexOf(m)]), you = x.leader === S.me && !!S.me, who = you ? 'You' : esc(nameOf(x.leader)), fav = x.order[0], p = x.tot[x.leader] || 0;
    if (x.ot) return `Overtime for ${cash}`;
    if (x.tied) return `Tied, with ${cash} waiting`;
    if (p >= 0.9) return you ? `You have one hand on ${cash}` : `${who} has one hand on ${cash}`;
    if (p >= 0.5 && x.st.off >= 0 && x.st.down === 4 && x.left <= 75 && x.stop) return you ? `You're one stop from ${cash}` : `${who} is one stop from ${cash}`;
    if (p >= 0.5) return you ? `The ${cash} is yours to lose` : `The ${cash} is ${who}'s to lose`;
    if (fav !== x.leader && x.tot[fav] > p + 0.03) return `${who} ${you ? 'lead' : 'leads'}, but ${fav === S.me ? 'you\'re' : esc(nameOf(fav)) + ' is'} the favorite`;
    return `${who} ${you ? 'lead' : 'leads'}, but it's wide open`;
  }
  // The next payout still ahead of you, for people who are out of this one.
  function swNext(g) {
    const rest = C.MOMENTS.slice(C.MOMENTS.indexOf(g.next) + 1).filter(m => !g.moments[m]);
    if (rest.length) return `Still to come here: ${rest.map(m => `${lc1(C.MOMENT_LABEL[m])} ${money(g.pts[C.MOMENTS.indexOf(m)])}`).join(', ')}`;
    const t = kick(g.slot), n = Object.values(S.games).filter(x => x.ready && !x.live && !x.final && !x.cancelled && kick(x.slot) > t).sort((a, b) => kick(a.slot) - kick(b.slot))[0];
    if (!n) return '';
    const d = new Date(kick(n.slot)), o = { timeZone: 'America/New_York' };
    return `Next up: ${esc(matchup(n, x => x))}, ${d.toLocaleDateString('en-US', { ...o, weekday: 'short' })} ${d.toLocaleTimeString('en-US', { ...o, hour: 'numeric', minute: '2-digit' })}`;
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

  const swRanks = () => S.standings && S.payouts.length ? Object.fromEntries(S.standings.rows.map(r => [r.id, r.rank])) : null;

  function viewSweat(id) {
    const g = S.games[id];
    if (!g || !g.ready || !S.sq || !sweatFor(S.me)) return null; // not for this person: the caller shows the game page
    const d = S.digits[id], owners = S.sq.owners, me = S.me, ab = n => (team(n) || {}).abbr || n;
    if (!S.odds.tables) { if (!S.odds.loading) setTimeout(() => ensureTables().then(render), 0); return `<div class="swv">${swHead(g, g.next)}<p class="sw-msg">Working out the odds…</p></div>`; }
    const back = `<a class="sw-btn ghost" href="#/game/${id}">Back to the game</a>`;
    if (SW.watch && SW.watch.id === id && g.moments[SW.watch.m]) { SW.watch.ended = true; const nx = swOn(g, me); if (nx && nx.why !== 'you') SW.watch = null; }
    const W = SW.watch && SW.watch.id === id ? SW.watch : null;
    // The payout you were watching has been settled: the ending.
    if (W && g.moments[W.m]) {
      const p = g.payouts.find(x => x.moment === W.m), mm = g.moments[W.m], k = C.MOMENTS.indexOf(W.m) + 1;
      const sc = ah(g, `${esc(ab(g.rowsName))} ${mm.score[0]}`, `${esc(ab(g.colsName))} ${mm.score[1]}`).join(', ');
      const won = p && me && p.owner === me, star = p && p.owner, ser = star ? swSeries(g, W.m, [star]) : { pts: [], pending: 0 }; // the line of whoever took it
      if (ser.pending && !swWait(id + W.m + 'end')) ser.pending = 0;
      const chart = star ? swChart(ser, k, k * 900, [won ? 'You' : nameOf(star)], false, !!won) : '';
      const was = W.from && star && W.from[star], isNow = star && S.standings.rows.find(r => r.id === star).rank;
      const jump = was && isNow < was ? `<p class="sw-note">${won ? 'You move' : esc(nameOf(star)) + ' moves'} from ${swPlace(was)} to <b>${swPlace(isNow)}</b>.</p>` : '';
      const peak = W.peak >= 0.1 && !won ? `<p class="sw-note">You got as high as <b class="mono">${pct(W.peak)}</b>.</p>` : '';
      const low = won && W.low < 0.25 ? `<p class="sw-note">You were down to <b class="mono">${pct(W.low)}</b>.</p>` : '';
      return `<div class="swv sw-end${won ? ' won' : ''}">${swHead(g, W.m)}
        ${won ? `<div class="sw-hero"><div class="sw-won-k">You won</div><div class="sw-won">${money(p.points)}</div><div class="mono sw-sub">square ${dg(id, p.cell)} · ${esc(lc1(C.MOMENT_LABEL[W.m]))}</div></div>`
          : `<div class="sw-hero"><div class="sw-lost-k">${esc(C.MOMENT_LABEL[W.m])}</div><div class="sw-need">${p && p.owner ? `${esc(nameOf(p.owner))} took it.` : 'Settled.'}</div><div class="mono sw-sub">${p ? `square ${dg(id, p.cell)} · ${money(p.points)} · ` : ''}${sc}</div></div>`}
        ${jump}${low}${peak}${chart}
        ${swAlso(id)}<div class="sw-foot">${won ? `<button class="sw-btn" data-act="share-pay" data-slot="${esc(id)}" data-m="${W.m}">Share</button>` : ''}${back}</div></div>`;
    }
    const on = swOn(g, me), keepW = m => { SW.watch = { id, m, peak: W && W.m === m ? W.peak : 0, low: W && W.m === m ? W.low : 1, from: (W && W.from) || swRanks() }; };
    // Say so when the numbers may be old: ESPN frozen, or our own checks failing.
    const lag = !REPLAY.on && S.lastOk ? Math.floor((Date.now() - S.lastOk) / 60000) : 0;
    const foot = g.staleMin ? staleNote(g) : lag >= 2 ? `<div class="stale">No new scores from ESPN for ${lag} min. This may be out of date.</div>` : '<p class="sw-fine">Updated after every play. Scores here run a little behind TV.</p>';
    // 0:00, or ESPN shows "final" before it is official: say who is on it, and name nobody as the winner.
    const waiting = (m, r, c) => { const pid = owners[C.cellFor(d, r, c)], mine = pid === me && !!me; keepW(m);
      return `<div class="swv${mine ? ' sw-ahead' : ''}">${swHead(g, m)}<h1 class="sw-say">${mine ? 'You\'re on it' : `${esc(nameOf(pid))} is on it`} at 0:00</h1>
        <div class="sw-root"><div class="sw-root-t">Waiting for the official final</div><div class="sw-root-s">The score is ${ah(g, r, c).join('-')}. ${money(g.pts[C.MOMENTS.indexOf(m)])} is paid when ESPN makes it final.</div></div>${swAlso(id)}${foot}</div>`; };
    if (!on && W && !W.ended && g.parsed && g.parsed.state === 'post' && !g.moments[W.m] && g.parsed.live[0] !== g.parsed.live[1]) return waiting(W.m, ...g.parsed.live);
    if (!on) { SW.watch = null; return `<div class="swv">${swHead(g, g.live ? g.next : null)}<p class="sw-msg">Sweat mode opens in the last 3:00 of each quarter and in overtime. For the smaller first- and third-quarter payouts in bowl games, it opens only if you're close.</p>${swAlso(id)}<div class="sw-foot">${back}</div></div>`; }
    const m = g.next, k = C.MOMENTS.indexOf(m) + 1, [r, c] = g.parsed.live, ot = (g.parsed.period || 1) > 4;
    if (CH.tab[id]) delete CH.tab[id]; // the line below needs this period's chart points; a tab picked on the game page would work out another period
    chLoad(g);
    const lead = C.cellFor(d, r, c), leader = owners[lead], od = gameOdds(g), by = od && od.by[m];
    // A touchdown whose try hasn't happened yet. In the final a try that ties the game pays nobody: it means overtime.
    const t = tryOutcomes(g), ties = sc => m === 'FINAL' && sc[0] === sc[1];
    const tryView = (p, more) => {
      const mine = me ? t.list.filter(x => x.owner === me && !ties(x.score)) : [], kickX = t.list[1], soon = on.left <= 45 && !ot;
      const card = x => { const z = ties(x.score); return `<div class="sw-try${x.owner === me && me && !z ? ' me' : ''}"><div class="sw-h">${x.lab === 'kick' ? 'Kick is good' : x.lab === 'missed' ? 'Kick is missed' : x.lab === 'returned' ? `${esc((team(t.def) || {}).abbr || t.def)} returns it` : 'Two-point try'}</div><div class="sw-tn">${z ? 'Overtime' : x.owner === me && me ? 'You' : esc(nameOf(x.owner))}</div><div class="mono sw-rs">makes it ${x.score.join('-')}</div></div>`; };
      return `<div class="swv">${swHead(g, m)}<div class="sw-tag">Touchdown ${esc(t.team)}</div>
        <div class="sw-big">${ties(kickX.score) ? 'The kick ties it.' : soon ? 'The kick decides it.' : 'The kick sets the lead.'}</div>
        ${me ? `<p class="sw-note">${mine.length ? `Your <span class="mono">${mine.map(x => dg(id, x.cell)).join(', ')}</span> is alive.` : 'None of these is yours.'}${p == null ? '' : ` Your chance right now: <b class="mono">${pct(p)}</b>.`}</p>` : ''}
        <div class="sw-tries">${card(kickX)}${card(t.list[0])}</div><div class="sw-tries sw-try2">${card(t.list[2])}${card(t.list[3])}</div>
        ${more}${swAlso(id)}<p class="sw-fine">This payout stays open until the try is settled.</p></div>`;
    };
    if (!by) {
      if (t) { keepW(m); return tryView(null, ''); }
      if (!ot && m === 'FINAL' && !on.left && r !== c) return waiting(m, r, c);
      // Overtime with one team ahead: the forecast is paused.
      keepW(m);
      return `<div class="swv">${swHead(g, m)}<h1 class="sw-say">${otPaused(g) ? `Overtime, ${esc(r > c ? g.rowsName : g.colsName)} ahead` : 'Working out the odds…'}</h1>
        <div class="sw-box"><div class="sw-h">Leading now</div><div class="sw-st">${leader === me && me ? 'You' : esc(nameOf(leader))} <span class="mono">${dg(id, lead)}</span></div><div class="sw-ss">Odds are paused while a team is ahead in overtime.</div></div>${swAlso(id)}${foot}</div>`;
    }
    const tot = {}; by.forEach((v, i) => { if (owners[i]) tot[owners[i]] = (tot[owners[i]] || 0) + v; });
    const pMe = me ? tot[me] || 0 : 0, bestOf = pid => owners.map((o, i) => o === pid ? i : -1).filter(i => i >= 0).sort((a, b) => by[b] - by[a])[0];
    SW.watch = { id, m, peak: Math.max(W && W.m === m ? W.peak : 0, pMe), low: Math.min(W && W.m === m ? W.low : 1, pMe), from: swRanks() };
    const chips = C.nextScoreChips(d, owners, r, c), st = od.state, nm = x => x.side === 'rows' ? g.rowsName : g.colsName;
    const tied = ties([r, c]); // a tied game can't end there, in overtime either: "nobody scores" is never a win
    const pathOf = cell => { if (cell === lead) return tied ? 'tied now' : 'nobody scores'; const x = chips.filter(y => y.cell === cell).sort((a, b) => ties(a.score) - ties(b.score))[0]; return x ? `${nm(x)} ${SW_HOW_S[x.delta]}${ties(x.score) ? ', then overtime' : ''}` : 'two or more scores'; };
    // The race: the people most likely to take it, what each needs, and where it would put them. One set of numbers.
    const order = Object.keys(tot).sort((a, b) => tot[b] - tot[a]);
    let top = order.slice(0, 4).filter((pid, i) => i < 2 || tot[pid] >= 0.02); if (me && pMe >= 0.005 && !top.includes(me)) top = top.slice(0, 3).concat(me);
    const rest = 1 - top.reduce((a, pid) => a + tot[pid], 0), others = order.length - top.length, alive = order.filter(pid => tot[pid] >= 0.005), stake = swStakes(g, m, [...new Set(top.concat(alive))]);
    // While a try is pending the score is about to change, so the paths (worked out from the score before the try) are left off.
    const ladder = paths => `<div class="sw-race">${top.map(pid => { const k2 = stake[pid], cell = bestOf(pid), path = paths ? pathOf(cell) : `square ${dg(id, cell)}`;
      return `<div class="sw-row${pid === me ? ' me' : ''}"><div><div class="sw-rn">${pid === me ? 'You' : esc(nameOf(pid))} <span class="sw-rp">${esc(path)}</span></div>${k2.up ? `<div class="sw-rs">${swPlace(k2.from)} to ${swPlace(k2.to)} with a win</div>` : ''}</div><div class="mono sw-rv">${pct(tot[pid])}</div></div>`; }).join('')}
      ${others > 0 && rest > 0.005 ? `<div class="sw-row"><div class="sw-rn"><span class="sw-rp">Everyone else</span></div><div class="mono sw-rv">${pct(rest)}</div></div>` : ''}</div>`;
    if (t) return tryView(pMe, ladder(false));
    const myChip = me ? chips.filter(x => x.owner === me && SW_ROOT[x.delta] && !ties(x.score) && by[x.cell] >= 0.005).sort((a, b) => by[b.cell] - by[a.cell])[0] : null;
    const mode = !me ? 'pool' : leader === me && !tied ? 'ahead' : myChip || pMe >= 0.05 ? 'chase' : 'out';
    const until = m === 'FINAL' ? '' : ` before ${m === 'HALF' ? 'halftime' : 'the quarter ends'}`;
    // Root for: one instruction, and one line on why.
    const offChip = st.off >= 0 && st.ytg <= 35 ? chips.find(x => x.side === (st.off === 1 ? 'rows' : 'cols') && x.delta === 3) : null;
    const foes = alive.filter(pid => stake[pid].passes), foe = foes.find(pid => tot[pid] >= 0.02);
    let root = '', why = '';
    if (mode === 'ahead') { root = `Root for no more scoring${until}`; const fg = offChip && `field goal by ${esc(nm(offChip))}`; why = !offChip ? '' : ties(offChip.score) ? `A ${fg} ties it and forces overtime.` : offChip.owner === me ? `Even a ${fg} keeps it yours.` : `A ${fg} hands it to ${esc(nameOf(offChip.owner))}.`; }
    else if (mode === 'chase') { root = myChip ? `Root for ${esc(nm(myChip))} ${SW_ROOT[myChip.delta]}` : 'Root for points: you need at least two scores'; why = myChip ? `That puts it on your ${dg(id, myChip.cell)}.` : ''; }
    else if (mode === 'out') {
      const far = pMe >= 0.005 ? 'You\'re a long shot here' : 'You\'re out of this one';
      root = foe ? `Root against ${esc(nameOf(foe))}` : far;
      why = foe ? `${far}, but a win moves ${esc(nameOf(foe))} past you.` : foes.length || !S.payouts.length ? '' : 'Nobody with a real shot would pass you with a win.';
    }
    // The biggest move on the last play, whoever it belongs to, and the lines, from the chart's points.
    const inIt = mode === 'ahead' || mode === 'chase', rival = order.find(pid => pid !== me), ids = inIt ? [me, rival] : [order[0], order[1]].filter(Boolean);
    const watch = top.filter(pid => !ids.includes(pid)).concat(leader).filter((pid, i, a) => pid && !ids.includes(pid) && a.indexOf(pid) === i), ser = swSeries(g, m, ids.concat(watch)), every = ids.concat(watch);
    if (ser.pending && !swWait(id + m)) ser.pending = 0;
    let chip = '';
    const newest = CH.sum[id] && CH.sum[id].tl.plays.slice(-1)[0], ns = newest && newest.st; // the scoreboard can be a play ahead of the play-by-play
    const same = ns && ns.hs === r && ns.as === c && ns.off === st.off && ns.down === st.down && ns.ytg === st.ytg && Math.abs(ns.T - st.T) <= 60;
    if (same && ser.pts.length >= 2 && !ser.pending) {
      const prev = ser.pts[ser.pts.length - 2].v, pl = ser.pts[ser.pts.length - 1].play;
      const mv = every.map((pid, i) => ({ pid, from: prev[i], to: tot[pid] || 0, d: (tot[pid] || 0) - prev[i] })).sort((a, b) => Math.abs(b.d) - Math.abs(a.d))[0];
      if (mv && Math.abs(mv.d) >= 0.05 && pl && !pl.kickoff) {
        const what = pl.score ? (pl.score.pts >= 6 ? 'the touchdown' : pl.score.pts === 3 ? 'the field goal' : 'the score') : playGist(pl.text).replace(/^one play$/, 'the last play');
        const key = id + m + pl.id + mv.pid; if (SW.flash.key !== key) SW.flash = { key, until: Date.now() + 4000 };
        chip = `<div class="sw-move${Date.now() < SW.flash.until ? ' new' : ''}${Math.abs(mv.d) >= 0.2 ? ' big' : ''} ${mv.d > 0 ? 'up' : 'dn'}"><b>${mv.pid === me ? 'You' : esc(nameOf(mv.pid))}</b> <span class="mono">${pct(mv.from)} → ${pct(mv.to)}</span> on ${esc(what)}</div>`;
      }
    }
    if (ser.pts.length) { const lp = ser.pts[ser.pts.length - 1]; ser.pts[ser.pts.length - 1] = { ...lp, T: ot ? lp.T : Math.max(lp.T, st.T), v: every.map(pid => tot[pid] || 0) }; }
    const chart = swChart(ser, k, ot ? k * 900 : st.T, ids.map(pid => pid === me ? 'You' : nameOf(pid)), true, inIt);
    const sit = !ot && st.off >= 0 ? swSit(g, st).split(' at ') : null, parts = sit && sit[0].split(', ');
    const now = sit ? `<div class="sw-now"><div class="sw-now-t">${parts[1] ? `${esc(parts[1])}, ` : ''}${esc(parts[0])}</div><div class="sw-now-s">At ${esc(sit.slice(1).join(' at '))}</div></div>` : '';
    return `<div class="swv sw-${mode}">${swHead(g, m)}
      <h1 class="sw-say">${swSay(g, m, { leader, order, tot, st, tied, ot, left: on.left, stop: m === 'FINAL' ? (st.off === 1 ? r < c : c < r) : st.ytg <= 40 })}</h1>
      ${root ? `<div class="sw-root"><div class="sw-root-t">${root}</div>${why ? `<div class="sw-root-s">${why}</div>` : ''}</div>` : ''}
      ${now}${chip}${chart}${ladder(true)}${mode === 'out' ? `<p class="sw-note">${swNext(g)}</p>` : ''}${mode === 'pool' ? '<p class="sw-note">Pick your name under "This is me" to see what to root for.</p>' : ''}${swAlso(id)}${foot}</div>`;
  }
