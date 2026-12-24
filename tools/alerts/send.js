#!/usr/bin/env node
// Phone alerts for the pool. Runs in GitHub Actions (.github/workflows/alerts.yml). See README.md here.
//   node tools/alerts/send.js --store alertstate/alerts.enc [--minutes 330]
// Tests: --date D, --replay DIR (sb-*.json passes in order, sum.json), --dry (print, don't send), --allow a,b.
// This repo and its logs are PUBLIC: log counts and error codes only, never names, phones or messages.
const fs = require('fs'), path = require('path'), { execFile, execSync } = require('child_process'), ROOT = path.join(__dirname, '..', '..');
const av = process.argv.slice(2), arg = (k, d) => { const i = av.indexOf('--' + k); return i < 0 ? d : av[i + 1]; }, DRY = av.includes('--dry');
const C = require(ROOT + '/src/core.js'), O = require(ROOT + '/src/odds.js'), box = require('./box.js'), J = f => JSON.parse(fs.readFileSync(f, 'utf8'));
const MIN = 0.25, TESTERS = ['peyton'], BASE = 'https://site.api.espn.com/apis/site/v2/sports/football/college-football/', RE = arg('replay');
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a), sleep = ms => new Promise(r => setTimeout(r, ms));
if (!process.env.ALERTS_KEY) { console.log('::notice::ALERTS_KEY is not set yet, so phone alerts are off.'); process.exit(0); }
const K = JSON.parse(Buffer.from(process.env.ALERTS_KEY.trim(), 'base64').toString()), pool = J(ROOT + '/pool.json');
if (pool.alerts === 'off') { log('alerts are switched off in pool.json'); process.exit(0); }
const ALLOW = arg('allow') ? arg('allow').split(',') : pool.alerts === 'open' ? null : TESTERS;
const STORE = arg('store', 'alertstate/alerts.enc'), DIR = path.dirname(STORE);
const st = Object.assign({ subs: [], sent: {}, paid: {}, primed: {}, since: 0 }, fs.existsSync(STORE) ? box.unlock(K.box, fs.readFileSync(STORE, 'utf8')) : {});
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
  if (!old && (!ALLOW || ALLOW.includes(x.player))) await push(x, { title: "You're all set", body: "You'll hear from me when you're close to a payout, and when you win one.", tag: 'welcome' }, 3600);
}
async function mailbox() {
  if (RE) return;
  let t; try { t = await get(`https://ntfy.sh/${K.topic}/json?poll=1&since=${st.since || 'all'}`, false); } catch (e) { return log('mailbox not reachable:', e.message); }
  for (const l of t.split('\n').filter(Boolean)) {
    let m; try { m = JSON.parse(l); } catch (e) { continue; } if (m.event !== 'message') continue;
    if (m.id !== st.since) { st.since = m.id; dirty = true; }
    try { await signup(await box.open(K.box, m.message)); } catch (e) { log('skipped an unreadable sign-up'); }
  }
}

const strip = n => String(n || '').replace(/^\d+\s+/, ''), kick = s => Date.parse(`${s.date}T${s.kickoff_et}:00-05:00`);
const WHEN = { Q1: 'at the end of Q1', HALF: 'at halftime', Q3: 'at the end of Q3', FINAL: 'at the final whistle' }, FOR = { Q1: 'Q1', HALF: 'halftime', Q3: 'Q3', FINAL: 'the final' };
const ROUND = { 1: 'the CFP first round', 2: 'the CFP quarterfinal', 3: 'the CFP semifinal', 4: 'the title game' };
(async () => {
  await mailbox(); save();
  const et = new Date(Date.now() - 11 * 36e5), DATE = arg('date', et.toISOString().slice(0, 10)); // ET minus 6 hours: a day runs 6 a.m. to 6 a.m.
  const B = J(ROOT + '/bracket.json'), res = J(ROOT + '/results.json'), ovr = J(ROOT + '/overrides.json'), T = J(ROOT + '/data/odds-tables.json');
  const slots = B.slots.filter(s => s.date === DATE && !C.isCancelled(s.id, ovr)); if (!slots.length) { log('no games today;', st.subs.length, 'phones signed up'); return; }
  const ow = (await C.assignSquares(pool.draw.randomness, pool.players.map(p => p.id))).owners, dig = {}; for (const s of slots) dig[s.id] = await C.drawDigits(pool.draw.randomness, s.id);
  const total = C.settlePoints(B.slots, pool.points, Object.fromEntries(B.slots.map(s => [s.id, C.resolveMoments(s.id, { results: res, overrides: ovr })])), ovr).total, usd = p => '$' + Math.round(p * pool.pot / total);
  const by = Object.fromEntries(B.slots.map(s => [s.id, s])), tm = n => B.teams[n] || {}, seed = n => tm(n).seed;
  // Teams of a later playoff round come from locked winners, else from that day's ESPN finals.
  const win = {}, names = async s => { const n = s.rows ? [strip(s.rows), strip(s.cols)] : await Promise.all(s.from.map(f => f.startsWith('winner ') ? winner(f.slice(7)) : strip(f))); if (!n[0] || !n[1]) return null; if (seed(n[0]) != null && seed(n[1]) != null && seed(n[1]) < seed(n[0])) n.reverse(); return n; };
  const match = (ev, s, n) => C.matchEvent(ev, s.espn_event_id, n.map(x => ({ name: x, abbr: tm(x).abbr, espn_id: tm(x).espn_id })), `${s.date}T12:00:00-05:00`);
  const board = d => get(`${BASE}scoreboard?groups=80&limit=300&dates=${d.replace(/-/g, '')}`);
  const winner = async id => { if (win[id]) return win[id]; const s = by[id], n = await names(s); if (!n) return null; let mo = C.resolveMoments(id, { results: res, overrides: ovr }); if (!mo.FINAL && !RE) { const m = match((await board(s.date)).events || [], s, n); if (m) mo = C.resolveMoments(id, { results: res, overrides: ovr, parsed: C.parseEvent(m.ev, m.rowsId) }); } const f = mo.FINAL && mo.FINAL.score; return win[id] = f ? (f[0] > f[1] ? n[0] : n[1]) : null; };

  const files = RE ? fs.readdirSync(RE).filter(f => /^sb-/.test(f)).sort() : null, keep = {}, held = {}, t0 = Date.now(), MAX = Number(arg('minutes', 330)) * 6e4;
  const prime = !st.primed[DATE]; let n = 0, fails = 0;
  while (true) {
    let live = false, open = false, ok = false;
    try {
      const ev = (RE ? J(path.join(RE, files[n])) : await board(DATE)).events || []; ok = true;
      for (const s of slots) try {
        const nm = await names(s), m = nm && match(ev, s, nm); if (!m) { open = true; continue; }
        const P = C.parseEvent(m.ev, m.rowsId), mo = C.resolveMoments(s.id, { results: res, overrides: ovr, parsed: P }); if (!mo.FINAL) open = true; if (P.state === 'in') live = true;
        const rh = C.rowsIsHome(s, m.ev, m.rowsId), [a, h] = rh ? [P.cols, P.rows] : [P.rows, P.cols], away = (r, c) => rh ? [c, r] : [r, c], game = s.bowl ? `the ${s.bowl}` : ROUND[s.round];
        // Wins: once a payout shows the same winner and score on two checks in a row. Anything decided before today's first check stays quiet.
        for (const p of C.payoutsForGame({ slotId: s.id, round: s.round, digits: dig[s.id], owners: ow, moments: mo, points: pool.points[s.round] })) {
          const k = `${s.id}|${p.moment}`, v = `${p.owner}|${p.rows}-${p.cols}`; if (st.paid[k]) continue;
          if (prime && n === 0) { st.paid[k] = DATE; dirty = true; continue; }
          if (held[k] !== v) { held[k] = v; open = true; continue; }
          st.paid[k] = DATE; dirty = true; const [x, y] = away(p.rows, p.cols);
          if (p.owner) await toPlayer(p.owner, { title: `You won ${usd(p.points)}!`, body: `${p.moment === 'FINAL' ? 'Final' : p.moment === 'HALF' ? 'Halftime' : p.moment} of ${game}: ${a.name} ${x}, ${h.name} ${y}.`, slot: s.id, tag: k }, 7200);
        }
        const nx = C.nextMoment(mo); if (P.state !== 'in' || !nx) continue;
        const want = [...new Set(st.subs.map(x => x.player))].filter(id => phones(id).length && !st.sent[`${s.id}|${nx}|${id}`]); if (!want.length) continue;
        // The same steps as the site's gameOdds(): scoreboard, then strength, timeouts and the newest play from the play-by-play.
        let S = O.stateFromScoreboard(m.ev, m.rowsId, { line: s.line ? { line: s.line, ou: s.ou } : null }); if (!S) continue; let tl = null;
        try { tl = O.timelineFromSummary(RE ? J(RE + '/sum.json') : await get(`${BASE}summary?event=${m.ev.id}`), P.rows.homeAway === 'home'); } catch (e) { log('no play-by-play this time'); }
        const lp = tl && tl.plays[tl.plays.length - 1]; if (S.sb) keep[s.id] = S.sb; else if (tl && tl.sb) S.sb = tl.sb; else if (keep[s.id]) S.sb = keep[s.id];
        if (lp && lp.st.to && (lp.st.T < 1800) === (S.T < 1800) && Math.abs(S.T - lp.st.T) <= 120) S.to = lp.st.to;
        if (tl) S = O.catchUp(S, tl); if (O.otAhead(S)) continue;
        const cells = O.cellOdds(O.predict(T, S, nx, 3000), dig[s.id]), lead = ow[C.cellFor(dig[s.id], P.live[0], P.live[1])], pts = pool.points[s.round][C.MOMENTS.indexOf(nx)];
        const when = P.statusName === 'STATUS_HALFTIME' ? 'halftime' : P.period > 4 ? 'overtime' : P.statusName === 'STATUS_END_PERIOD' ? `end of Q${P.period}` : `${P.clock} left in Q${P.period}`;
        for (const id of want) {
          let p = 0, best = -1; cells.forEach((v, i) => { if (ow[i] === id) { p += v; if (best < 0 || v > cells[best]) best = i; } }); if (p < MIN) continue;
          const pc = Math.min(99, Math.round(p * 100)), now = `${a.name} ${a.score}, ${h.name} ${h.score}, ${when}${s.tv ? ` (${s.tv})` : ''}.`, [x, y] = away(dig[s.id].rows[Math.floor(best / 10)], dig[s.id].cols[best % 10]);
          const msg = lead === id ? { title: `You're winning ${game}`, body: `${now} ${pc}% chance it holds up for ${FOR[nx]}, worth ${usd(pts)}.` }
            : { title: `${pc}% shot at ${usd(pts)} in ${game}`, body: `${now} You need ${a.name} ending in ${x} and ${h.name} ending in ${y} ${WHEN[nx]}.` };
          if (await toPlayer(id, { ...msg, slot: s.id, tag: `${s.id}|${nx}` })) { st.sent[`${s.id}|${nx}|${id}`] = DATE; dirty = true; }
        }
      } catch (e) { open = true; log(s.id, 'skipped this pass:', e.message); }
      if (prime && !st.primed[DATE]) { st.primed[DATE] = 1; dirty = true; }
      fails = 0;
    } catch (e) { open = true; if (++fails % 10 === 0) console.log(`::warning::scores unreachable for ${fails} checks in a row`); else log('scores not reachable:', e.message); }
    n++; if (n % 3 === 1 && n > 1) await mailbox();
    for (const k of ['sent', 'paid']) for (const q in st[k]) if (Date.parse(DATE) - Date.parse(st[k][q]) > 5 * 864e5) delete st[k][q];
    save(); if (n % 15 === 1) log(`check ${n}: ${live ? 'live' : 'waiting'}, ${st.subs.length} phones, ${Object.keys(st.sent).length} close calls sent`);
    if (RE ? n >= files.length : !open) { log('done for the day'); break; }
    if (Date.now() - t0 > MAX) { log('handing off'); if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'continue=true\n'); break; }
    if (!RE) await sleep(live || slots.some(s => { const d = Date.now() - kick(s); return d > -15 * 6e4 && d < 6 * 36e5; }) && open ? 40e3 : 120e3);
  }
  for (let i = 0; i < 5 && dirty; i++) { save(); if (dirty) await sleep(5000); } if (dirty) process.exitCode = 1;
})().catch(e => { console.error('alerts error:', e.message); save(); process.exitCode = 1; });
