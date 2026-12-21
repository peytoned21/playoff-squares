  // ---------- outlook: the rest of the tournament, simulated ----------
  // Every payout still open gets a chance per square: live odds for games in progress, pregame odds (with the betting
  // line when ESPN has one) for games not started, and history alone where the matchup isn't set yet. Then the rest of
  // the tournament is played out PROJ_N times to get each player's chance to finish first. Expected points and share
  // need no simulation (they're sums). Luck = points won minus what the pregame odds expected, over payouts already locked.
  // Simplification: payouts are drawn independently, so two moments of the same game don't move together.
  const PROJ_N = 4000;
  const PROJ = { pre: {}, val: null, key: null, busy: false, progress: 0, err: null };
  // Pregame odds only change when a line moves: keep them in this browser (per pool and draw, rounded) so later visits are instant.
  const PRE_KEY = () => `sq-pre-${TEST ? 'test' : 'main'}-${S.pool.draw.round}-${SquaresOdds.PRE_V}-${S.odds.tables && S.odds.tables.built ? S.odds.tables.built.at : 'v'}`;
  function loadPre() { try { const v = JSON.parse(store.get(PRE_KEY()) || '{}'); for (const [k, a] of Object.entries(v)) if (!PROJ.pre[k]) PROJ.pre[k] = a; } catch (e) { /* ignore */ } }
  function savePre() { try { const out = {}; for (const [k, a] of Object.entries(PROJ.pre)) out[k] = a.map(x => Math.round(x * 1e4) / 1e4); store.set(PRE_KEY(), JSON.stringify(out)); } catch (e) { /* storage full: fine */ } }
  const projTick = () => new Promise(r => { const c = new MessageChannel(); c.port1.onmessage = () => r(); c.port2.postMessage(0); });
  // Team-strength bins for a game before kickoff: the one shared rule (SquaresOdds.pregameSb), with the bracket's line as fallback.
  // Before kickoff, ESPN's line is remembered per game, because the scoreboard drops it once the game starts.
  const SB_SEEN = {};
  function pregameSb(g) {
    if (!g.ready || !g.ev || !g.rowsId) return null;
    const L = SquaresOdds.pregameSb(g.ev, g.rowsId, g.slot.line ? { line: g.slot.line, ou: g.slot.ou } : null);
    if (L) SB_SEEN[g.slot.id] = L.sb;
    return L ? L.sb : SB_SEEN[g.slot.id] || null;
  }
  // Pregame chance per cell for one moment of a game: SquaresOdds.pregame (same number on the game page, Me, outlook and
  // in The Last Digit), with this game's digits applied. No team strength when the matchup isn't set yet.
  function pregameCells(g, m) {
    const d = S.digits[g.slot.id], T = S.odds.tables; if (!d || !T) return null;
    const sb = g.ready ? pregameSb(g) : null, key = `${g.slot.id}|${m}|${sb ? sb.join() : '-'}|${d.rows.join('')}${d.cols.join('')}`;
    if (PROJ.pre[key]) return PROJ.pre[key];
    return PROJ.pre[key] = SquaresOdds.cellOdds(SquaresOdds.pregame(T, sb, m), d);
  }
  // Recompute the outlook when anything it depends on changes: each payout's owner and score (a corrected winner keeps
  // the count the same), live games, which matchups are set, line bins, and the model version (Release 3.2).
  function projKey() {
    const pays = S.payouts.map(p => `${p.slot}${p.moment}:${p.owner}@${p.rows}-${p.cols}`).join();
    const live = Object.values(S.games).filter(g => g.live && g.parsed).map(g => g.slot.id + g.parsed.live.join('-') + g.parsed.period + g.parsed.clock).join();
    const ready = Object.values(S.games).filter(g => g.ready).map(g => g.slot.id + ':' + ((g.live || g.final) ? '' : (pregameSb(g) || ['-']).join(''))).join();
    return [pays, live, ready, SquaresOdds.PRE_V, S.odds.tables && S.odds.tables.built ? S.odds.tables.built.at : 'v'].join('|');
  }
  async function runOutlook() {
    if (PROJ.busy || !S.standings || !S.sq || !S.players.length) return;
    if (!S.odds.tables) { await ensureTables(); if (!S.odds.tables) return; }
    const key = projKey(); if (PROJ.val && PROJ.key === key) return;
    PROJ.busy = true; PROJ.progress = 0;
    if (!PROJ.loaded) { loadPre(); PROJ.loaded = true; }
    const nPre = Object.keys(PROJ.pre).length;
    try {
      const owners = S.sq.owners, ids = S.players.map(p => p.id), idx = Object.fromEntries(ids.map((id, i) => [id, i]));
      const own = owners.map(o => o == null ? -1 : idx[o] ?? -1);
      const open = [], luckExp = new Array(ids.length).fill(0);
      const slots = S.bracket.slots.slice().sort((a, b) => kick(a) - kick(b));
      let k = 0;
      for (const s of slots) {
        const g = S.games[s.id];
        const live = g.live ? gameOdds(g) : null;
        for (const [mi, m] of C.MOMENTS.entries()) {
          const pts = g.pts[mi];
          if (g.moments[m]) { // locked: what the pregame odds expected
            if (g.ready) { const pc = pregameCells(g, m); if (pc) pc.forEach((p, c) => { if (own[c] >= 0) luckExp[own[c]] += p * pts; }); }
          } else if (!g.cancelled) { // a cancelled game's open checkpoints are never paid
            const pc = live && live.by[m] ? live.by[m] : pregameCells(g, m);
            if (pc) open.push({ pts, pc, kw: C.rankWeight(pts, s.round, m) });
          }
          if (++k % 2 === 0 && Object.keys(PROJ.pre).length !== nPre) { PROJ.progress = k / (slots.length * 4); renderOutlook(); await projTick(); }
        }
      }
      // Expected final points (exact) and the chance to finish first (simulated).
      const cur = ids.map(id => (S.standings.rows.find(r => r.id === id) || { points: 0 }).points);
      const exp = cur.slice(); let expOwned = cur.reduce((a, b) => a + b, 0);
      const cum = open.map(o => { const c = new Float64Array(100); let a = 0; for (let i = 0; i < 100; i++) { a += o.pc[i]; c[i] = a; } for (let i = 0; i < 100; i++) if (own[i] >= 0) { exp[own[i]] += o.pc[i] * o.pts / a; expOwned += o.pc[i] * o.pts / a; } return { c, tot: a, pts: o.pts, kw: o.kw }; });
      // First place is decided the way the standings decide it: total, then title-game, then semifinal, then final-score
      // wins (audit #17), folded into one exact number per player (C.rankWeight).
      const curK = ids.map(id => { const r = S.standings.rows.find(x => x.id === id); return r ? C.rankKey(r) : 0; }), rk = new Float64Array(ids.length);  // not `key`: that name is the cache key above (shadowing it re-ran the simulation forever)
      const first = new Float64Array(ids.length), top3 = new Float64Array(ids.length), tot = new Float64Array(ids.length);
      let seed = 0x9e3779b9 ^ open.length; const rnd = () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
      for (let n = 0; n < PROJ_N; n++) {
        for (let i = 0; i < ids.length; i++) { tot[i] = cur[i]; rk[i] = curK[i]; }
        for (const o of cum) { const r = rnd() * o.tot; let c = 0; while (c < 99 && o.c[c] < r) c++; if (own[c] >= 0) { tot[own[c]] += o.pts; rk[own[c]] += o.kw; } }
        let best = -1, nb = 0; for (let i = 0; i < ids.length; i++) { if (rk[i] > best) { best = rk[i]; nb = 1; } else if (rk[i] === best) nb++; }
        for (let i = 0; i < ids.length; i++) if (rk[i] === best) first[i] += 1 / nb;
        // Top 3: ties at the cutoff share the places left (5 tied for 3rd -> 1/5 each)
        const sorted = Array.from(tot).sort((a, b) => b - a), cut = sorted[Math.min(2, sorted.length - 1)];
        let above = 0, tied = 0; for (let i = 0; i < ids.length; i++) { if (tot[i] > cut) above++; else if (tot[i] === cut) tied++; }
        const tieShare = tied ? Math.max(0, Math.min(3, ids.length) - above) / tied : 0;
        for (let i = 0; i < ids.length; i++) top3[i] += tot[i] > cut ? 1 : tot[i] === cut ? tieShare : 0;
        if (n % 500 === 499) { PROJ.progress = 0.9 + 0.1 * n / PROJ_N; await projTick(); }
      }
      const actual = ids.map((id, i) => cur[i]);
      PROJ.val = { at: Date.now(), open: open.length, rows: ids.map((id, i) => ({ id, points: cur[i], exp: exp[i], share: expOwned ? exp[i] / expOwned : 0, win: first[i] / PROJ_N, top3: top3[i] / PROJ_N, luck: actual[i] - luckExp[i] })).sort((a, b) => b.exp - a.exp || b.points - a.points) }; // projected points: exact; Win % is simulation noise early on

      PROJ.key = key; PROJ.err = null;
      if (Object.keys(PROJ.pre).length !== nPre) savePre();
    } catch (e) { PROJ.err = e.message; }
    PROJ.busy = false; render();
  }
  function renderOutlook() { const el = document.getElementById('outlook'); if (el) el.outerHTML = outlookHtml(); }
  const sgn = x => (x > 0.05 ? '+' : x < -0.05 ? '−' : '') + Math.abs(x).toFixed(1);
  // Luck in whole dollars: "+$13", "−$3".
  const sgnD = x => { const v = Math.round(x * perPt()); return (v > 0 ? '+' : v < 0 ? '−' : '') + '$' + Math.abs(v); };
  function outlookHtml(onlyMe) {
    if (!S.standings || !S.players.length) return '';
    if (!PROJ.val) return `<section id="outlook" class="outlook"><h2>The outlook</h2><p class="muted">${PROJ.err ? esc('Could not simulate: ' + PROJ.err) : PROJ.busy ? `Simulating the rest of the tournament… ${Math.round(PROJ.progress * 100)}%` : 'Simulating the rest of the tournament…'}</p></section>`;
    const V = PROJ.val, pc = x => x >= 0.995 ? '>99%' : x < 0.005 ? (x > 0 ? '<1%' : '0%') : Math.round(x * 100) + '%';
    if (onlyMe) {
      const r = V.rows.find(x => x.id === onlyMe); if (!r) return '';
      const rank = V.rows.indexOf(r) + 1;
      return `<section id="outlook" class="outlook me-out"><h2>Outlook</h2><div class="ol-big"><div><b class="mono">${pc(r.win)}</b><span>to finish first</span></div><div><b class="mono">≈${money(r.exp)}</b><span>projected winnings</span></div><div><b class="mono ${r.luck > 0.05 ? 'good' : r.luck < -0.05 ? 'bad' : ''}">${sgnD(r.luck)}</b><span>luck (won vs. expected)</span></div></div>
        <p class="muted small">#${rank} of ${V.rows.length} by projected winnings. From ${PROJ_N.toLocaleString()} simulations of the ${V.open} payouts still open. <a href="#/standings">Everyone's outlook</a></p></section>`;
    }
    const maxW = Math.max(...V.rows.map(r => r.win), 0.01);
    const body = V.rows.map((r, i) => `<tr class="${r.id === S.me ? 'me' : i >= 5 ? 'rest' : ''}"><td data-l="Player"><a class="pname" href="#/me/${encodeURIComponent(r.id)}"><span class="pdot" style="--pc:${colorOf(r.id)}"></span>${esc(nameOf(r.id))}${r.id === S.me ? ' (you)' : ''}</a></td>
      <td data-l="Projected" class="mono b">≈${money(r.exp)}</td><td data-l="Now" class="mono">${usd(r.points)}</td>
      <td data-l="Win %" class="mono"><span class="wbar" style="--w:${Math.round(100 * r.win / maxW)}%;--pc:${colorOf(r.id)}"></span>${pc(r.win)}</td><td data-l="Top 3" class="mono">${pc(r.top3)}</td>
      <td data-l="Luck" class="mono ${r.luck > 0.05 ? 'good' : r.luck < -0.05 ? 'bad' : ''}">${sgnD(r.luck)}</td></tr>`).join('');
    const luckiest = V.rows.slice().sort((a, b) => b.luck - a.luck)[0], unluckiest = V.rows.slice().sort((a, b) => a.luck - b.luck)[0];
    const callout = luckiest && Math.abs(luckiest.luck) > 0.5 ? `<p class="ol-call">Luckiest so far: ${pTag(luckiest.id)} <b class="mono good">${sgnD(luckiest.luck)}</b> · Snakebit: ${pTag(unluckiest.id)} <b class="mono bad">${sgnD(unluckiest.luck)}</b></p>` : '';
    return `<section id="outlook" class="outlook"><h2>The outlook</h2>${callout}
      <table class="st ol${S.ui.olAll ? ' all' : ''}"><thead><tr><th>Player</th><th>Projected</th><th>Now</th><th>Win %</th><th>Top 3</th><th>Luck</th></tr></thead><tbody>${body}</tbody></table>${S.ui.olAll || V.rows.length <= 6 ? '' : `<p class="ol-more"><button class="btn ghost" data-act="ol-all">Show all ${V.rows.length} players</button></p>`}
      <details class="ol-how"><summary>How this works</summary><p>The rest of the tournament is played out ${PROJ_N.toLocaleString()} times with the same odds model as the game pages: live odds for games in progress, pregame odds (with the betting line when ESPN has one) for games not started, and history alone where the matchup isn't set. <b>Projected</b> is each player's expected final winnings, an average that needs no simulation; <b>Win %</b> counts how often each player finishes first (ties split). <b>Luck</b> is money won minus what the pregame odds expected for the payouts already locked: above zero means your numbers hit more than they should have. Each payout is drawn on its own, so this slightly understates how much one wild game can swing things.</p></details></section>`;
  }
