// Pull past seasons' ESPN play-by-play into this browser (IndexedDB "oddslab"), in the compact format SquaresOdds.build() reads.
// Runs in a tab on the squares site (ESPN allows the requests from there). Usage in the console:
//   await PULL.games({ years: [2021, 2022, 2023, 2024, 2025] })   // resumable; skips games already saved
//   const H = await PULL.load()                                     // { games: { id: game } }
// Game: { id, yr, wk, st, home, away, ha, aa, ls:[[h by period],[a by period]], fin:[h,a], line, ou,
//         plays:[[per, clock, offHome, down, dist, ytg, hs, as, typeId, scoring, driveIdx, sDown, sYtg, flags]],
//         drives:[[offHome, sPer, sClock, sYtg, result, ePer, eClock]] }
// plays[i][3..5] are the situation before the snap; flags: 1 = text has TOUCHDOWN, 2 = NO PLAY, 4 = kickoff, 8 = punt, 16 = try (PAT/2pt) mentioned.
(() => {
  const SB = 'https://site.api.espn.com/apis/site/v2/sports/football/college-football/scoreboard';
  const SUM = 'https://site.api.espn.com/apis/site/v2/sports/football/college-football/summary?event=';
  const DB = 'oddslab', ST = 'games', META = 'meta';
  const idb = () => new Promise((ok, no) => { const r = indexedDB.open(DB, 2); r.onupgradeneeded = () => { const d = r.result; if (!d.objectStoreNames.contains(ST)) d.createObjectStore(ST); if (!d.objectStoreNames.contains(META)) d.createObjectStore(META); }; r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
  const tx = async (store, mode, fn) => { const d = await idb(); return new Promise((ok, no) => { const t = d.transaction(store, mode), s = t.objectStore(store); const out = fn(s); t.oncomplete = () => ok(out && out.result !== undefined ? out.result : out); t.onerror = () => no(t.error); }); };
  const put = (store, k, v) => tx(store, 'readwrite', s => s.put(v, k));
  const keys = store => tx(store, 'readonly', s => s.getAllKeys());
  const all = store => tx(store, 'readonly', s => s.getAll());
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function getJSON(u, tries = 4) {
    for (let i = 0; i < tries; i++) {
      try { const r = await fetch(u, { cache: 'no-store' }); if (r.ok) return await r.json(); if (r.status === 404) return null; } catch (e) { /* retry */ }
      await sleep(800 * (i + 1));
    }
    throw new Error('fetch failed ' + u);
  }
  const sec = c => { const m = String(c && c.displayValue || '').match(/(\d+):(\d+)/); return m ? +m[1] * 60 + +m[2] : (c && Number.isFinite(c.value) ? Math.round(c.value) : 0); };

  // Every completed game involving an FBS team, regular season weeks 1-16 and the postseason.
  async function listYear(yr) {
    const ids = new Map();
    const add = (j, st, wk) => { for (const e of (j && j.events) || []) { const c = e.competitions && e.competitions[0]; if (c && c.status && c.status.type && c.status.type.completed) ids.set(e.id, { st, wk }); } };
    for (let wk = 1; wk <= 16; wk++) add(await getJSON(`${SB}?dates=${yr}&seasontype=2&week=${wk}&groups=80&limit=400`), 2, wk);
    add(await getJSON(`${SB}?dates=${yr}&seasontype=3&week=1&groups=80&limit=400`), 3, 1);
    return ids;
  }

  function compact(j, id, meta) {
    const comp = j.header && j.header.competitions && j.header.competitions[0]; if (!comp) return null;
    const H = comp.competitors.find(c => c.homeAway === 'home'), A = comp.competitors.find(c => c.homeAway === 'away'); if (!H || !A) return null;
    const hid = String(H.team.id), aid = String(A.team.id);
    const lsOf = c => (c.linescores || []).map(l => Number(l.value ?? l.displayValue) || 0);
    const side = t => t && t.id != null ? (String(t.id) === hid ? 1 : String(t.id) === aid ? 0 : -1) : -1;
    const names = [A.team, H.team].map(t => [t.abbreviation, t.shortDisplayName, t.name, t.location, t.displayName].filter(Boolean).map(s => String(s).toLowerCase()));
    const toTeam = txt => { const m = String(txt || '').match(/timeout\s+(.+?)(?:,|$)/i); if (!m) return -1; const w = m[1].toLowerCase().trim(); for (const k of [1, 0]) if (names[k].some(n => w.startsWith(n) || n.startsWith(w))) return k; return -1; };
    const dr = j.drives || {}; const drives = [...(dr.previous || []), ...(dr.current ? [dr.current] : [])];
    const D = [], P = [];
    drives.forEach((d, k) => {
      const s = d.start || {}, e = d.end || {};
      // ESPN leaves the drive's own start spot blank; use its first snap (down 1-4) by the drive's team.
      const dt = side(d.team), snap = (d.plays || []).find(p => p.start && p.start.down >= 1 && p.start.down <= 4 && side(p.start.team) === dt && p.start.yardsToEndzone > 0);
      D.push([dt, (s.period || {}).number || 0, sec(s.clock), s.yardsToEndzone > 0 ? s.yardsToEndzone : snap ? snap.start.yardsToEndzone : null, String(d.result || d.displayResult || '').toUpperCase(), (e.period || {}).number || 0, sec(e.clock)]);
      for (const p of d.plays || []) {
        const st = p.start || {}, en = p.end || {}, tt = String((p.type || {}).text || ''), tx = String(p.text || '');
        const typeId = Number((p.type || {}).id) || 0;
        let off = side(st.team); if (typeId === 21) off = toTeam(tx) >= 0 ? toTeam(tx) : off;
        const flags = (/TOUCHDOWN/i.test(tx) ? 1 : 0) | (/NO PLAY/i.test(tx) ? 2 : 0) | (/kickoff/i.test(tt + ' ' + tx) ? 4 : 0) | (/punt/i.test(tt) ? 8 : 0) | (/kick attempt|extra point|two[- ]point|conversion|\bPAT\b/i.test(tx) ? 16 : 0);
        P.push([(p.period || {}).number || 0, sec(p.clock), off, st.down ?? -1, st.distance ?? -1, st.yardsToEndzone ?? -1, Number(p.homeScore), Number(p.awayScore), typeId, p.scoringPlay ? 1 : 0, k, en.down ?? -1, en.yardsToEndzone ?? -1, flags]);
      }
    });
    const pc = (j.pickcenter || [])[0] || {};
    return { id, yr: meta.yr, st: meta.st, wk: meta.wk, home: hid, away: aid, ha: H.team.abbreviation, aa: A.team.abbreviation,
      ls: [lsOf(H), lsOf(A)], fin: [Number(H.score), Number(A.score)], line: pc.details || null, ou: pc.overUnder != null ? Number(pc.overUnder) : null,
      neutral: !!comp.neutralSite, plays: P, drives: D };
  }

  const STAT = { listed: 0, saved: 0, skipped: 0, failed: 0, running: false, log: [] };
  async function games({ years = [2021, 2022, 2023, 2024, 2025], conc = 6 } = {}) {
    if (STAT.running) return STAT; STAT.running = true;
    try {
      const have = new Set((await keys(ST)).map(String));
      for (const yr of years) {
        const list = await listYear(yr); STAT.listed += list.size; STAT.log.push(`${yr}: ${list.size} games`);
        const todo = [...list].filter(([id]) => !have.has(String(id)));
        STAT.skipped += list.size - todo.length;
        let i = 0;
        await Promise.all(Array.from({ length: conc }, async () => {
          while (i < todo.length) {
            const [id, m] = todo[i++];
            try { const j = await getJSON(SUM + id); const g = j && compact(j, id, { yr, ...m }); if (g && g.plays.length) { await put(ST, String(id), g); STAT.saved++; } else STAT.failed++; }
            catch (e) { STAT.failed++; }
          }
        }));
        await put(META, 'year' + yr, { n: list.size, at: Date.now() });
      }
    } finally { STAT.running = false; }
    return STAT;
  }
  async function load() { const gs = await all(ST); const games = {}; for (const g of gs) games[g.id] = g; return { games }; }
  window.PULL = { games, load, stat: STAT, compact, count: async () => (await keys(ST)).length };
})();
