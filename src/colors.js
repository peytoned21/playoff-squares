  // ==COLORS== Display only: who's leading (a thin line on a live card) and whether your square is winning (the gold frame).
  // Never read by scoring, payouts, the bot or the email. Preview: ?colors=1 (this browser remembers; ?colors=0 turns it
  // off). Everyone: pool.json "colors": "open".
  const TeamColors = (() => {
    const WHITE = 'ffffff', NAVY = '0f1b2d', GOLD = 'b8963e';
    const lin = h => [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255).map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
    const lum = h => { const r = lin(h); return .2126 * r[0] + .7152 * r[1] + .0722 * r[2]; };
    const lab = h => {
      const r = lin(h), f = t => t > .008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
      const X = f((.4124 * r[0] + .3576 * r[1] + .1805 * r[2]) / .95047), Y = f(lum(h)), Z = f((.0193 * r[0] + .1192 * r[1] + .9505 * r[2]) / 1.08883);
      return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
    };
    // CIEDE2000: how different two colors look (0 = same). Plain distance calls navy and black different, and they aren't.
    const diff = (p, q) => {
      const [L1, A1, b1] = lab(p), [L2, A2, b2] = lab(q), rad = Math.PI / 180, cos = d => Math.cos(d * rad);
      const Cb = (Math.hypot(A1, b1) + Math.hypot(A2, b2)) / 2, G = .5 * (1 - Math.sqrt(Cb ** 7 / (Cb ** 7 + 25 ** 7)));
      const a1 = A1 * (1 + G), a2 = A2 * (1 + G), c1 = Math.hypot(a1, b1), c2 = Math.hypot(a2, b2);
      const hue = (a, b) => a || b ? (Math.atan2(b, a) / rad + 360) % 360 : 0, h1 = hue(a1, b1), h2 = hue(a2, b2), z = c1 * c2 < 1e-9;
      const dh = z ? 0 : (h2 - h1 + 540) % 360 - 180, dH = 2 * Math.sqrt(c1 * c2) * Math.sin(dh / 2 * rad), Lm = (L1 + L2) / 2, Cm = (c1 + c2) / 2;
      const hm = z ? h1 + h2 : Math.abs(h1 - h2) <= 180 ? (h1 + h2) / 2 : ((h1 + h2 + 360) / 2) % 360;
      const T = 1 - .17 * cos(hm - 30) + .24 * cos(2 * hm) + .32 * cos(3 * hm + 6) - .2 * cos(4 * hm - 63);
      const Sl = 1 + .015 * (Lm - 50) ** 2 / Math.sqrt(20 + (Lm - 50) ** 2), Sc = 1 + .045 * Cm, Sh = 1 + .015 * Cm * T;
      const Rt = -2 * Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)) * Math.sin(60 * Math.exp(-(((hm - 275) / 25) ** 2)) * rad);
      const l = (L2 - L1) / Sl, c = (c2 - c1) / Sc, h = dH / Sh;
      return Math.sqrt(Math.max(0, l * l + c * c + h * h + Rt * c * h));
    };
    const CLASH = 20;
    // A second color works unless it's white, a gray, or close to the gold that means "your square".
    const usable = h => { const [L, a, b] = lab(h); return L < 88 && !(L > 25 && Math.hypot(a, b) < 12) && diff(h, GOLD) >= CLASH; };
    // The home team always keeps its color. If the road team's is too close: its second color, else road white.
    // Built from fixed team data, so a game's colors never change once it starts.
    function pair(home, away) {
      const h = home.color || NAVY, a = away.color || '5d6676', A = away.alt;
      if (diff(h, a) >= CLASH) return { home: h, away: a };
      if (A && usable(A) && diff(h, A) >= CLASH) return { home: h, away: A };
      return { home: h, away: WHITE };
    }
    return { pair, diff };
  })();
  // Second colors, from ESPN's own team data (saved scoreboards, Dec 24).
  const ALT = {'Tulsa': 'd0b787', 'Kennesaw State': '0b1315', 'North Texas': 'ffffff', 'Buffalo': 'ffffff', 'Fresno State': '13284c', 'South Alabama': 'bf0d3e', 'BYU': '002e5d', 'Indiana': 'ffffff', 'Alabama': 'ffffff', 'Cincinnati': 'e00122', 'Florida Atlantic': 'cc0000', 'UConn': 'a2aaad', 'Texas': 'ffffff', 'Boise State': 'd64309', 'Tennessee': 'ffffff', 'Iowa': 'fcd116', 'Miami': '035131', 'Texas Tech': '000000', 'Middle Tennessee': 'ffffff', 'App State': 'ffcd00', 'Texas State': '6a5638', 'Western Michigan': 'f1c500', 'Washington': 'e8d3a2', 'Arizona State': '8c1d40', 'Miami (OH)': 'ffffff', 'Delaware': 'ffd200', 'Georgia Southern': 'a3aaae', 'Toledo': 'ffcd00', 'Jacksonville State': '000000', 'Louisiana': '000000', 'Air Force': 'ffffff', 'UTSA': 'f15a22', 'Oregon State': '000000', 'Stanford': 'ffffff', 'New Mexico': 'a7a8aa', 'Liberty': 'b72025', 'Tulane': '418fde', 'Wyoming': 'ffc425', 'UNLV': 'cac8c8', 'San Diego State': '000000', 'Northwestern': 'ffffff', 'Virginia': 'f84c1e', 'Pittsburgh': 'ffb81c', 'James Madison': 'cbb677', 'North Carolina': '13294b', 'Illinois': '13294b', 'Central Michigan': 'fbab18', 'Marshall': '000000', 'UCF': 'b4a169', 'Minnesota': 'fab41c', 'Virginia Tech': 'cf4520', 'Army': 'd3bc8d', 'Arizona': '003366', 'Duke': 'ffffff', 'South Carolina': '000000', 'East Carolina': 'ffc72c', 'Clemson': 'ffffff', 'Oklahoma State': '000000', 'Oregon': 'fff41b', 'Houston': 'ffffff', 'Auburn': 'f26522', 'Louisville': 'ffffff', 'Kentucky': 'ffffff', 'Penn State': 'ffffff', 'Utah': 'ffffff', 'Nebraska': 'ffffff', 'Florida': 'fa4616', 'UCLA': 'f2a900', 'SMU': '0033a1', 'Ole Miss': 'cf142b', 'USC': 'ffc72c', 'Missouri': '000000', 'Baylor': 'ffb81c', 'Notre Dame': 'c99700', 'Georgia': '2c2a29', 'Wake Forest': '2c2a29', 'Wisconsin': 'ffffff', 'Oklahoma': 'ffffff', 'Louisiana Tech': 'cb333b', 'Memphis': '8e908f', 'North Dakota State': 'ffffff', 'Ohio': 'ffffff', 'LSU': 'fdd023', 'Iowa State': 'ffc72a'};
  if (Q.get('colors')) store.set('sq-colors', Q.get('colors') === '0' ? '' : '1');
  const colorsOn = () => S.pool.colors === 'open' || store.get('sq-colors') === '1';

  // A thin line in the leader's color above the score (tied = half and half); the leader's score is bright, the other
  // dimmed. Quiet on purpose (Peyton, Dec 24: full-color strips were an eyesore). Away team first, as everywhere.
  function stripOf(g) {
    const t = n => team(n) || {}, tc = n => ({ color: (t(n).color || '').toLowerCase(), alt: ALT[n] });
    const [an, hn] = ah(g, g.rowsName, g.colsName), [as, hs] = ah(g, g.parsed.live[0], g.parsed.live[1]).map(Number), c = TeamColors.pair(tc(hn), tc(an));
    const lead = as === hs ? '' : as > hs ? 'away' : 'home', side = (k, n, v) => `<span class="${lead && lead !== k ? 'tst-lo' : 'tst-hi'}">${esc(t(n).abbr || n)} ${v}</span>`;
    return { lead, colors: lead ? [c[lead]] : [c.away, c.home], score: `${side('away', an, as)} · ${side('home', hn, hs)}`, clock: esc(C.liveLabel(g.parsed).replace(/^Live\s*-\s*/i, '')) };
  }
  // cls: "big" on a card or game page, "sm" in the sticky bar. data-strip lets paintStrips() fade from the old color.
  function stripHtml(g, cls) {
    const s = stripOf(g);
    return `<span class="tst ${cls}"><span class="tst-bar" data-strip="${esc(cls + '|' + g.slot.id)}">${s.colors.map(c => `<i style="background:#${c}"></i>`).join('')}</span><span class="tst-s">${s.score}</span><span class="tst-t">${s.clock}</span></span>`;
  }
  // '' = not your square, 'hold' = it wins if the period ends now, 'likely' = and you're over 50% to win it.
  // Off while a touchdown's extra point is pending, so gold never flashes on at 6 and off at 7.
  function goldOf(g) {
    if (!S.me || !g.live || !g.parsed || !g.next || !S.sq || !S.digits[g.slot.id]) return '';
    if (S.sq.owners[C.cellFor(S.digits[g.slot.id], g.parsed.live[0], g.parsed.live[1])] !== S.me) return '';
    const sit = g.ev && ((g.ev.competitions || [])[0] || {}).situation;
    if (g.parsed.pat || C.patPending(sit && sit.lastPlay)) return '';
    const p = myChance(g, g.next);
    return p != null && p > .5 ? 'likely' : 'hold';
  }
  function myChance(g, m) {
    const od = S.odds.tables ? gameOdds(g) : null;
    return od && od.by[m] ? S.sq.owners.reduce((a, o, i) => a + (o === S.me ? od.by[m][i] : 0), 0) : null;
  }
  const prizeOf = g => g.pts[C.MOMENTS.indexOf(g.next)];
  // Several live games: most of your money realistically at stake (prize x your chance, open payouts) first. The order
  // is only worked out again when a game starts, ends or changes quarter, so cards don't move under a thumb.
  const LIVE_ORDER = { key: '', ids: [] };
  function orderLive(live) {
    if (live.length < 2 || !S.me) return live;
    const key = [S.me, !!S.odds.tables, ...live.map(g => `${g.slot.id}:${g.parsed.period}`)].join('|');
    if (key !== LIVE_ORDER.key) {
      const at = Object.fromEntries(live.map(g => [g.slot.id, C.MOMENTS.reduce((a, m, i) => a + (g.moments[m] ? 0 : g.pts[i] * (myChance(g, m) || 0)), 0)]));
      LIVE_ORDER.key = key; LIVE_ORDER.ids = live.map(g => g.slot.id).sort((a, b) => at[b] - at[a]);
    }
    return live.slice().sort((a, b) => LIVE_ORDER.ids.indexOf(a.slot.id) - LIVE_ORDER.ids.indexOf(b.slot.id));
  }
  function liveSummary(live) {
    if (live.length < 2 || !S.me) return '';
    const w = live.filter(g => goldOf(g));
    return `<p class="lsum${w.length ? ' on' : ''}">${w.length ? `You're winning <b>${w.length} of ${live.length}</b> · ${money(w.reduce((a, g) => a + prizeOf(g), 0))}` : `${live.length} games on. You're not winning one yet.`}</p>`;
  }
  // After each redraw: if a line changed color, the old one fades out.
  const STRIP_WAS = {};
  function paintStrips() {
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    document.querySelectorAll('[data-strip]').forEach(el => {
      const k = el.dataset.strip, now = el.innerHTML, was = STRIP_WAS[k];
      STRIP_WAS[k] = now;
      if (!was || was === now || still || !el.animate) return;
      const old = document.createElement('span'); old.className = 'tst-old'; old.innerHTML = was; el.appendChild(old);
      old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 900, easing: 'ease-in-out', fill: 'forwards' }).onfinish = () => old.remove();
    });
  }
  // ==END COLORS==
