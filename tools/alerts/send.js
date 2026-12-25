#!/usr/bin/env node
// Phone alerts for the pool. Runs in GitHub Actions (.github/workflows/alerts.yml). See README.md here.
//   node tools/alerts/send.js --store alertstate/alerts.enc [--minutes 330]
// Tests: --date D, --replay DIR (sb-*.json passes in order, sum.json), --dry (print, don't send), --allow a,b.
// This repo and its logs are PUBLIC: log counts and error codes only, never names, phones or messages.
const fs = require('fs'), path = require('path'), { execFile, execSync } = require('child_process'), ROOT = path.join(__dirname, '..', '..');
const av = process.argv.slice(2), arg = (k, d) => { const i = av.indexOf('--' + k); return i < 0 ? d : av[i + 1]; }, DRY = av.includes('--dry');
const C = require(ROOT + '/src/core.js'), O = require(ROOT + '/src/odds.js'), box = require('./box.js'), J = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const MIN = 0.25, FIX = 3, LINGER = 15 * 6e4, TESTERS = ['peyton', 'casey'], BASE = 'https://site.api.espn.com/apis/site/v2/sports/football/college-football/', RE = arg('replay');
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a), sleep = ms => new Promise(r => setTimeout(r, ms));
if (!process.env.ALERTS_KEY) { console.log('::notice::ALERTS_KEY is not set yet, so phone alerts are off.'); process.exit(0); }
const K = JSON.parse(Buffer.from(process.env.ALERTS_KEY.trim(), 'base64').toString()), pool = J(ROOT + '/pool.json');
if (pool.alerts === 'off') { log('alerts are switched off in pool.json'); process.exit(0); }
const ALLOW = arg('allow') ? arg('allow').split(',') : pool.alerts === 'open' ? null : TESTERS;
const STORE = arg('store', 'alertstate/alerts.enc'), DIR = path.dirname(STORE);
const st = Object.assign({ subs: [], sent: {}, paid: {}, res: {}, primed: {}, since: 0 }, fs.existsSync(STORE) ? box.unlock(K.box, fs.readFileSync(STORE, 'utf8')) : {});
let wp; if (!DRY) { wp = require('web-push'); wp.setVapidDetails('https://peytoned21.github.io/playoff-squares/', K.vapid.publicKey, K.vapid.privateKey); }
let dirty = false;
function save() {
  if (!dirty) return;
  fs.mkdirSync(DIR, { recursive: true }); fs.writeFileSync(STORE, box.lock(K.box, st));
  if (!fs.existsSync(DIR + '/.git')) { dirty = false; return; }
  try { execSync('git add -A && (git diff --cached --quiet || git commit -qm "alerts state") && git push -q origin HEAD:alerts', { cwd: DIR, stdio: 'ignore', shell: '/bin/bash', timeout: 90e3 }); dirty = false; }
  catch (e) { log('state not saved; will retry'); }
}
const get = (u, json = true) => new Promise((res, rej) => execFile('python3', ['-c', "import sys,urllib.request\nr=urllib.request.Request(sys.argv[1],headers={'User-Agent':'playoff-squares-feed/1.0','Cache-Control':'no-cache'})\nsys.stdout.write(urllib.request.urlopen(r,timeout=30).read().decode())", u], { maxBuffer: 64 << 20, timeout: 60e3 }, (e, o, er) => { if (e) return rej(new Error(String(er || e.message).trim().split('\n').pop().slice(0, 120))); try { res(json ? JSON.parse(o) : o); } catch (x) { rej(x); } }));

async function push(x, msg, ttl = 300) {
  if (DRY) { console.log('WOULD SEND', x.player, JSON.stringify(msg)); return true; }
  for (let i = 0; i < 3; i++) {
    try { await wp.sendNotification(x.sub, JSON.stringify(msg), { TTL: ttl, urgency: 'high', timeout: 15e3 }); return true; }
    catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) { st.subs = st.subs.filter(s => s !== x); dirty = true; log('a phone turned alerts off; removed'); return false; }
      log('send failed:', e.statusCode || 'network'); if (e.statusCode && e.statusCode < 500 && e.statusCode !== 429) return false; await sleep(2000 * (i + 1));
    }
  }
  return false;
}
const phones = id => st.subs.filter(x => x.player === id && (!ALLOW || ALLOW.includes(id)));
async function toPlayer(id, msg, ttl) { let ok = false; for (const x of phones(id)) ok = await push(x, msg, ttl) || ok; return ok; }

// New sign-ups wait in the mailbox (kept about 12 hours). The site re-sends a phone's sign-up when it's opened, so a missed one heals.
const PUSH_HOST = /(^|\.)(push\.apple\.com|googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;
async function signup(d) {
  const u = new URL(d.sub.endpoint), old = st.subs.find(x => x.sub.endpoint === d.sub.endpoint);
  if (u.protocol !== 'https:' || !PUSH_HOST.test(u.hostname) || (old && old.at >= d.at) || !(d.at > 0)) return;
  if (d.off) { if (old) { st.subs = st.subs.filter(x => x !== old); dirty = true; log('a phone signed off'); } return; }
  if (!pool.players.some(p => p.id === d.player) || !d.sub.keys || !d.sub.keys.p256dh || !d.sub.keys.auth || st.subs.length >= 200) return;
  const x = { player: d.player, at: d.at, sub: { endpoint: d.sub.endpoint, keys: { p256dh: d.sub.keys.p256dh, auth: d.sub.keys.auth } } };
  st.subs = st.subs.filter(s => s !== old).concat(x); dirty = true; log(old ? 'a phone checked in' : 'new phone signed up');
  if (!old) await hello(x);
}
async function hello(x) {
  if (!ALLOW || ALLOW.includes(x.player)) return push(x, { title: "You're all set", body: "When you're close to winning a payout, you'll get your chance, what to root for and where to watch. Then whether you won.", tag: 'welcome' }, 3600);
}
async function mailbox() {
  if (RE || !pool.alerts_box) return;
  let l; try { l = await get(`${pool.alerts_box}?since=${st.since || 0}`); if (!Array.isArray(l)) throw new Error('odd answer'); } catch (e) { return log('mailbox not reachable:', e.message); }
  for (const m of l) {
    if (m.t > st.since) { st.since = m.t; dirty = true; }
    try { await signup(await box.open(K.box, m.m)); } catch (e) { log('skipped an unreadable sign-up'); }
  }
}

const strip = n => String(n || '').replace(/^\d+\s+/, ''), kick = s => Date.parse(`${s.date}T${s.kickoff_et}:00-05:00`);
// What to root for: hold on if they lead now; else the single scores that land on one of their squares; else their likeliest square.
function rootFor({ P, a, h, rh, d, id, lead, best, nx, cells }) {
  const until = { Q1: 'before the quarter ends', HALF: 'before halftime', Q3: 'before the quarter ends', FINAL: 'the rest of the way' }[nx];
  if (lead === id) return `no more scoring ${until}.`;
  const hits = [];
  for (const [n, what] of [[3, 'field goal'], [7, 'touchdown and extra point'], [8, 'touchdown and 2-point try'], [6, 'touchdown with no extra point'], [2, 'safety']]) for (const t of [a, h]) {
    const [r, c] = P.live, isRow = t === P.rows, cell = C.cellFor(d, isRow ? r + n : r, isRow ? c : c + n); if (OW[cell] === id && cells[cell] >= cells[best] * 0.4) hits.push(`${/^[AEIOU]/.test(t.name) ? 'an' : 'a'} ${t.name} ${what}`);
  }
  const real = hits.filter(x => /field goal|extra point$/.test(x) && !/no extra/.test(x)), use = (real.length ? real : hits).slice(0, 2);
  if (use.length) return `${use.join(', or ')}.`;
  const rd = d.rows[Math.floor(best / 10)], cd = d.cols[best % 10], [x, y] = rh ? [cd, rd] : [rd, cd];
  return `${a.name}'s score to end in ${x} and ${h.name}'s in ${y} ${WHEN[nx]}.`;
}
let OW = [];
const NAME = Object.fromEntries(pool.players.map(p => [p.id, p.name]));
const WHEN = { Q1: 'at the end of Q1', HALF: 'at halftime', Q3: 'at the end of Q3', FINAL: 'at the final whistle' };
const ROUND = { 1: 'CFP first round', 2: 'CFP quarterfinal', 3: 'CFP semifinal', 4: 'National Championship' };
(async () => {
  await mailbox(); for (const x of st.subs.filter(x => x.hello)) if (await hello(x)) { delete x.hello; dirty = true; } // added by hand
  save();
  const et = new Date(Date.now() - 11 * 36e5), DATE = arg('date', et.toISOString().slice(0, 10)); // ET minus 6 hours: a day runs 6 a.m. to 6 a.m.
  const B = J(ROOT + '/bracket.json'), res = J(ROOT + '/results.json'), ovr = J(ROOT + '/overrides.json'), T = J(ROOT + '/data/odds-tables.json');
  const slots = B.slots.filter(s => s.date === DATE && !C.isCancelled(s.id, ovr)); if (!slots.length) { log('no games today;', st.subs.length, 'phones signed up'); return; }
  const ow = OW = (await C.assignSquares(pool.draw.randomness, pool.players.map(p => p.id))).owners, dig = {}; for (const s of slots) dig[s.id] = await C.drawDigits(pool.draw.randomness, s.id);
  const total = C.settlePoints(B.slots, pool.points, Object.fromEntries(B.slots.map(s => [s.id, C.resolveMoments(s.id, { results: res, overrides: ovr })])), ovr).total, usd = p => '$' + Math.round(p * pool.pot / total);
  const by = Object.fromEntries(B.slots.map(s => [s.id, s])), tm = n => B.teams[n] || {}, seed = n => tm(n).seed;
  // Teams of a later playoff round come from locked winners, else from that day's ESPN finals.
  const win = {}, names = async s => { const n = s.rows ? [strip(s.rows), strip(s.cols)] : await Promise.all(s.from.map(f => f.startsWith('winner ') ? winner(f.slice(7)) : strip(f))); if (!n[0] || !n[1]) return null; if (seed(n[0]) != null && seed(n[1]) != null && seed(n[1]) < seed(n[0])) n.reverse(); return n; };
  const match = (ev, s, n) => C.matchEvent(ev, s.espn_event_id, n.map(x => ({ name: x, abbr: tm(x).abbr, espn_id: tm(x).espn_id })), `${s.date}T12:00:00-05:00`);
  const board = d => get(`${BASE}scoreboard?groups=80&limit=300&dates=${d.replace(/-/g, '')}`);
  const winner = async id => { if (win[id]) return win[id]; const s = by[id], n = await names(s); if (!n) return null; let mo = C.resolveMoments(id, { results: res, overrides: ovr }); if (!mo.FINAL && !RE) { const m = match((await board(s.date)).events || [], s, n); if (m) mo = C.resolveMoments(id, { results: res, overrides: ovr, parsed: C.parseEvent(m.ev, m.rowsId) }); } const f = mo.FINAL && mo.FINAL.score; return win[id] = f ? (f[0] > f[1] ? n[0] : n[1]) : null; };

  const files = RE ? fs.readdirSync(RE).filter(f => /^sb-/.test(f)).sort() : null, keep = {}, held = {}, t0 = Date.now(), MAX = Number(arg('minutes', 330)) * 6e4;
  let n = 0, fails = 0;
  while (true) {
    const prime = !st.primed[DATE]; let live = false, open = false, ok = false;
    try {
      const ev = (RE ? J(path.join(RE, files[n])) : await board(DATE)).events || []; ok = true;
      for (const s of slots) try {
        const nm = await names(s), m = nm && match(ev, s, nm); if (!m) { open = true; continue; }
        const P = C.parseEvent(m.ev, m.rowsId), mo = C.resolveMoments(s.id, { results: res, overrides: ovr, parsed: P }); if (!mo.FINAL) open = true; if (P.state === 'in') live = true;
        const rh = C.rowsIsHome(s, m.ev, m.rowsId), [a, h] = rh ? [P.cols, P.rows] : [P.rows, P.cols], away = (r, c) => rh ? [c, r] : [r, c], game = s.bowl || ROUND[s.round];
        // Wins: once a payout shows the same winner and score on two checks in a row. Anything decided before today's first check stays quiet.
        let settling = false; // the last payout is still being double-checked: its result goes out before the next close call
        for (const p of C.payoutsForGame({ slotId: s.id, round: s.round, digits: dig[s.id], owners: ow, moments: mo, points: pool.points[s.round] })) {
          const k = `${s.id}|${p.moment}`, v = `${p.owner}|${p.rows}-${p.cols}`, [x, y] = away(p.rows, p.cols), was = st.res[k];
          const at = `${game}, ${p.moment === 'FINAL' ? 'final' : p.moment === 'HALF' ? 'halftime' : `end of ${p.moment}`}: ${a.name} ${x}, ${h.name} ${y}.`;
          if (st.paid[k]) {
            // Already decided. If ESPN now shows another winner, tell the person who was told they won, and the real winner. The new
            // score has to hold for FIX checks in a row (about two minutes), twice as long each time the same payout changes again.
            if (!was) { st.res[k] = { d: DATE, o: p.owner, quiet: 1, fixes: 0 }; dirty = true; continue; }
            if (was.o === p.owner) { delete held[k]; continue; }
            if (!held[k] || held[k].v !== v) held[k] = { v, n: 0 };
            if (++held[k].n < FIX * 2 ** was.fixes) { open = true; continue; }
            delete held[k]; const now = { d: DATE, o: p.owner, t: Date.now(), quiet: was.quiet, fixes: was.fixes + 1 }, tag = `${k}|fix${now.fixes}`; st.res[k] = now; dirty = true; log('a decided payout changed');
            if (was.quiet) continue; // nobody was told anything about this one
            if (was.told) await toPlayer(was.o, { title: `Correction: you didn't win that ${usd(p.points)}`, body: `ESPN had the wrong score. ${at}${p.owner ? ` ${NAME[p.owner]} won it.` : ''} Sorry about that.`, slot: s.id, tag }, 7200);
            if (p.owner) now.told = await toPlayer(p.owner, { title: `You won ${usd(p.points)}!`, body: `ESPN corrected the score. ${at}`, slot: s.id, tag }, 7200);
            continue;
          }
          if (prime) { st.paid[k] = DATE; st.res[k] = { d: DATE, o: p.owner, quiet: 1, fixes: 0 }; dirty = true; continue; }
          if (held[k] !== v) { held[k] = v; open = settling = true; continue; }
          delete held[k]; st.paid[k] = DATE; const done = st.res[k] = { d: DATE, o: p.owner, t: Date.now(), fixes: 0 }; dirty = true;
          if (p.owner) done.told = await toPlayer(p.owner, { title: `You won ${usd(p.points)}!`, body: at, slot: s.id, tag: k }, 7200);
          for (const q in st.sent) if (q.startsWith(k + '|') && q.slice(k.length + 1) !== p.owner) await toPlayer(q.slice(k.length + 1), { title: "Didn't hit this time", body: `${at} ${p.owner ? `${NAME[p.owner]} won it.` : ''}`.trim(), slot: s.id, tag: k }, 3600);
        }
        const nx = C.nextMoment(mo); if (P.state !== 'in' || !nx || settling) continue;
        const want = [...new Set(st.subs.map(x => x.player))].filter(id => phones(id).length && !st.sent[`${s.id}|${nx}|${id}`]); if (!want.length) continue;
        // The same steps as the site's gameOdds(): scoreboard, then strength, timeouts and the newest play from the play-by-play.
        let S = O.stateFromScoreboard(m.ev, m.rowsId, { line: s.line ? { line: s.line, ou: s.ou } : null }); if (!S) continue; let tl = null;
        try { tl = O.timelineFromSummary(RE ? J(RE + '/sum.json') : await get(`${BASE}summary?event=${m.ev.id}`), P.rows.homeAway === 'home'); } catch (e) { log('no play-by-play this time'); }
        const lp = tl && tl.plays[tl.plays.length - 1]; if (S.sb) keep[s.id] = S.sb; else if (tl && tl.sb) S.sb = tl.sb; else if (keep[s.id]) S.sb = keep[s.id];
        if (lp && lp.st.to && (lp.st.T < 1800) === (S.T < 1800) && Math.abs(S.T - lp.st.T) <= 120) S.to = lp.st.to;
        if (tl) S = O.catchUp(S, tl); if (O.otAhead(S)) continue;
        const cells = O.cellOdds(O.predict(T, S, nx, 3000), dig[s.id]), lead = ow[C.cellFor(dig[s.id], P.live[0], P.live[1])], pts = pool.points[s.round][C.MOMENTS.indexOf(nx)];
        if (C.patPending((m.ev.competitions[0].situation || {}).lastPlay)) continue; // a touchdown still waiting on its try: say nothing until the score settles
        const when = P.statusName === 'STATUS_HALFTIME' ? 'halftime' : P.period > 4 ? 'overtime' : P.statusName === 'STATUS_END_PERIOD' ? `end of Q${P.period}` : `${P.clock} left in Q${P.period}`;
        for (const id of want) {
          let p = 0, best = -1; cells.forEach((v, i) => { if (ow[i] === id) { p += v; if (best < 0 || v > cells[best]) best = i; } }); if (p < MIN) continue;
          const chance = `${Math.min(99, Math.round(p * 100))}% chance`, score = `${a.name} ${a.score}, ${h.name} ${h.score}, ${when}.`;
          const msg = { title: lead === id ? `You're ahead for ${usd(pts)}: ${chance}` : `${chance} to win ${usd(pts)}`,
            body: `${s.tv ? `Turn on ${s.tv.replace('/', ' or ')}: ` : ''}${score}\nRoot for ${rootFor({ P, a, h, rh, d: dig[s.id], id, lead, best, nx, cells })}` };
          if (await toPlayer(id, { ...msg, slot: s.id, tag: `${s.id}|${nx}` })) { st.sent[`${s.id}|${nx}|${id}`] = DATE; dirty = true; }
        }
      } catch (e) { open = true; log(s.id, 'skipped this pass:', e.message); }
      // Stay on for a while after the last payout, in case ESPN corrects it.
      if (!RE && Object.values(st.res).some(r => r.t && Date.now() - r.t < LINGER)) open = true;
      if (prime && !st.primed[DATE]) { st.primed[DATE] = 1; dirty = true; }
      fails = 0;
    } catch (e) { open = true; if (++fails % 10 === 0) console.log(`::warning::scores unreachable for ${fails} checks in a row`); else log('scores not reachable:', e.message); }
    n++; if (n % 3 === 1 && n > 1) await mailbox();
    for (const k of ['sent', 'paid']) for (const q in st[k]) if (Date.parse(DATE) - Date.parse(st[k][q]) > 5 * 864e5) delete st[k][q];
    for (const q in st.res) if (Date.parse(DATE) - Date.parse(st.res[q].d) > 5 * 864e5) delete st.res[q];
    save(); if (n % 15 === 1) log(`check ${n}: ${live ? 'live' : 'waiting'}, ${st.subs.length} phones, ${Object.keys(st.sent).length} close calls sent`);
    if (RE ? n >= files.length : !open) { log('done for the day'); break; }
    if (Date.now() - t0 > MAX) { log('handing off'); if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'continue=true\n'); break; }
    if (!RE) await sleep(live || slots.some(s => { const d = Date.now() - kick(s); return d > -15 * 6e4 && d < 6 * 36e5; }) && open ? 40e3 : 120e3);
  }
  for (let i = 0; i < 5 && dirty; i++) { save(); if (dirty) await sleep(5000); } if (dirty) process.exitCode = 1;
})().catch(e => { console.error('alerts error:', e.message); save(); process.exitCode = 1; });
