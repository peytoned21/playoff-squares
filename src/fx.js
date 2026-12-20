  // ==FX== Visual moments: payout toast + confetti, grid sweep, draw reveal. Display only: never changes scoring.
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const FX = {
    ready: false, seen: new Map(), fresh: [],
    key: p => `${p.slot}|${p.moment}`,
    // Called from compute(). Before `ready`, everything already paid is just marked as seen (no fireworks on page load).
    // 5.4: seen is keyed by slot and moment and remembers the owner. A payout whose owner changes (a corrected score)
    // gets one plain "Correction" toast, no confetti; the same correction never fires twice.
    track(list) {
      if (!this.ready) { this.seen = new Map(list.map(p => [this.key(p), p.owner || ''])); return; }
      for (const p of list) {
        const k = this.key(p), o = p.owner || '';
        if (this.seen.has(k)) {
          if (this.seen.get(k) !== o) { const was = this.seen.get(k); this.seen.set(k, o); this.correction(p, was); }
          continue;
        }
        this.seen.set(k, o);
        this.fresh.push({ ...p, t: Date.now(), done: false });
        this.celebrate(p);
      }
      this.fresh = this.fresh.filter(f => Date.now() - f.t < 120e3);
    },
    correction(p, was) {
      const g = S.games[p.slot], ab = n => esc((team(n) || {}).abbr || n);
      const score = g ? ah(g, `${ab(g.rowsName)} ${p.rows}`, `${ab(g.colsName)} ${p.cols}`).join(', ') : `${p.rows}-${p.cols}`;
      const nm = id => id ? esc(nameOf(id)) : 'the Slush Cup';
      this.toast(`<b>Correction</b> · ${esc(SHORT[p.moment])} of ${g ? esc(matchup(g, n => (team(n) || {}).abbr || n)) : esc(p.slot)} (${score}) now goes to <b>${nm(p.owner)}</b>, not ${nm(was)}`, false, p.slot);
      this.corrections = (this.corrections || 0) + 1;
    },
    sweepFor(slot) { return this.fresh.filter(f => f.slot === slot && Date.now() - f.t < 2600); },

    celebrate(p) {
      const g = S.games[p.slot], mine = S.me && p.owner === S.me;
      const who = p.owner ? esc(nameOf(p.owner)) : 'the Slush Cup';
      const score = g ? ah(g, `${esc((team(g.rowsName) || {}).abbr || g.rowsName)} ${p.rows}`, `${esc((team(g.colsName) || {}).abbr || g.colsName)} ${p.cols}`).join(', ') : `${p.rows}-${p.cols}`;
      this.toast(`<span class="pdot" style="--pc:${p.owner ? colorOf(p.owner) : 'transparent'}"></span><b class="mono">+${usd(p.points)}</b> ${mine ? '<b>You!</b>' : who} <span class="muted">· ${esc(SHORT[p.moment])} · ${score}</span>`, mine, p.slot);
      if (navigator.vibrate && mine) try { navigator.vibrate([60, 40, 120]); } catch (e) { /* not allowed */ }
      this.confetti(mine ? 160 : p.moment === 'FINAL' ? 70 : 0, p.owner ? colorOf(p.owner) : null);
    },
    toast(html, big, slot) {
      let box = document.getElementById('toasts');
      if (!box) { box = document.createElement('div'); box.id = 'toasts'; box.setAttribute('aria-live', 'polite'); document.body.appendChild(box); }
      const t = document.createElement('a');
      t.className = 'toast' + (big ? ' big' : ''); t.href = `#/game/${slot}`; t.innerHTML = html;
      box.appendChild(t);
      setTimeout(() => t.classList.add('out'), big ? 9000 : 6000);
      setTimeout(() => t.remove(), big ? 9600 : 6600);
    },
    confetti(n, color) {
      if (!n || reduced()) return;
      const cv = document.createElement('canvas'); cv.className = 'confetti'; document.body.appendChild(cv);
      const dpr = Math.min(2, window.devicePixelRatio || 1), W = innerWidth, H = innerHeight;
      cv.width = W * dpr; cv.height = H * dpr; const x = cv.getContext('2d'); x.scale(dpr, dpr);
      const cols = [color || '#e8641b', '#e8641b', '#b8963e', '#f6f0e3', '#0f1b2d'];
      const bits = Array.from({ length: n }, () => ({ x: W / 2 + (Math.random() - .5) * W * .3, y: H * .35, vx: (Math.random() - .5) * 12, vy: -Math.random() * 13 - 4, r: Math.random() * 6, vr: (Math.random() - .5) * .4, w: 6 + Math.random() * 6, h: 4 + Math.random() * 6, c: cols[Math.floor(Math.random() * cols.length)] }));
      const t0 = performance.now();
      const frame = now => {
        const el = now - t0; x.clearRect(0, 0, W, H);
        for (const b of bits) { b.vy += .35; b.vx *= .99; b.x += b.vx; b.y += b.vy; b.r += b.vr; x.save(); x.translate(b.x, b.y); x.rotate(b.r); x.globalAlpha = Math.max(0, 1 - el / 2600); x.fillStyle = b.c; x.fillRect(-b.w / 2, -b.h / 2, b.w, b.h); x.restore(); }
        if (el < 2600) requestAnimationFrame(frame); else cv.remove();
      };
      requestAnimationFrame(frame);
    },

    // ---- Draw reveal: once per browser per draw, or on demand from the Rules page ----
    revealKey: () => `sq-revealed-${TEST ? 'test-' : ''}${(S.randomness || '').slice(0, 12)}`,
    async reveal(force) {
      if (!S.sq || document.getElementById('reveal')) return;
      if (!force && store.get(this.revealKey())) return;
      const order = await C.shuffle([...Array(100).keys()], S.randomness, 'squares');
      const next = S.bracket.slots.filter(s => !S.games[s.id].final).sort((a, b) => kick(a) - kick(b))[0] || S.bracket.slots[0];
      const g = S.games[next.id], d = S.digits[next.id];
      const mineN = S.me ? S.sq.owners.filter(o => o === S.me).length : 0;
      const ov = document.createElement('div');
      ov.id = 'reveal'; ov.className = 'reveal'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'The draw');
      let cells = '';
      for (let r = 0; r < 10; r++) for (let c = 0; c < 10; c++) cells += `<div class="rc" data-i="${r * 10 + c}"></div>`;
      ov.innerHTML = `<div class="rv-in"><div class="rv-k mono">${esc(S.pool.title)}</div><h2 class="rv-h">The draw</h2>
        <div class="rv-src mono">drand round ${S.pool.draw.round}${S.drawSource === 'test-seed' ? ' (TEST SEED)' : ''}<br><span id="rvhex" class="rv-hex"></span></div>
        <div class="rv-board"><div class="rv-cols mono">${d.cols.map(() => '<span>?</span>').join('')}</div><div class="rv-body"><div class="rv-rows mono">${d.rows.map(() => '<span>?</span>').join('')}</div><div class="rv-grid">${cells}</div></div></div>
        <p class="rv-msg" id="rvmsg">Shuffling ${S.players.length} players onto 100 squares…</p>
        <button class="btn" data-act="rv-close">See the bracket</button></div>`;
      document.body.appendChild(ov);
      document.documentElement.style.overflow = 'hidden';
      ov.querySelector('.btn').focus({ preventScroll: true });
      const hex = ov.querySelector('#rvhex'), msg = ov.querySelector('#rvmsg');
      const fill = i => { const el = ov.querySelector(`.rc[data-i="${i}"]`), o = S.sq.owners[i]; el.className = 'rc on' + (o ? '' : ' blank') + (o && o === S.me ? ' me' : ''); el.style.setProperty('--pc', o ? colorOf(o) : 'transparent'); el.textContent = o ? initials(o) : ''; };
      const land = () => {
        ov.querySelectorAll('.rv-cols span').forEach((s, i) => { s.textContent = d.cols[i]; s.classList.add('on'); });
        ov.querySelectorAll('.rv-rows span').forEach((s, i) => { s.textContent = d.rows[i]; s.classList.add('on'); });
      };
      const done = () => { msg.innerHTML = `${S.me ? `<b>You have ${mineN} squares</b> (gold). ` : 'Pick your name under "This is me" to light up your squares. '}Digits shown are for ${esc(g.rowsName || g.labels[0])} vs ${esc(g.colsName || g.labels[1])}; every game gets its own.`; };
      if (reduced()) { hex.textContent = S.randomness; order.forEach(fill); land(); done(); return; }
      const wait = ms => new Promise(r => setTimeout(r, ms));
      for (let i = 0; i <= 64; i += 2) { hex.textContent = S.randomness.slice(0, i); await wait(18); }
      for (let i = 0; i < 100; i++) { fill(order[i]); await wait(i < 10 ? 60 : 18); }
      msg.textContent = 'Drawing the digits for the next game…';
      const spans = [...ov.querySelectorAll('.rv-cols span, .rv-rows span')];
      const spin = setInterval(() => spans.forEach(s => { if (!s.classList.contains('on')) s.textContent = Math.floor(Math.random() * 10); }), 60);
      const all = [...d.cols.map((v, i) => [ov.querySelectorAll('.rv-cols span')[i], v]), ...d.rows.map((v, i) => [ov.querySelectorAll('.rv-rows span')[i], v])];
      for (const [s, v] of all) { await wait(110); s.textContent = v; s.classList.add('on'); }
      clearInterval(spin); done();
    },
    closeReveal() {
      const ov = document.getElementById('reveal'); if (!ov) return;
      store.set(this.revealKey(), '1'); ov.remove(); document.documentElement.style.overflow = '';
    },
  };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') FX.closeReveal(); });
  // ==END FX==
