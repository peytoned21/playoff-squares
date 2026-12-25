// node tests/test-alerts.js : replays finished games through the real phone-alert sender (tools/alerts/send.js), dry, and
// checks who would have been told what. Needs no network, no secret and no web-push; nothing is ever sent.
// The sender runs from a temporary copy with an empty results.json, so locking these games later can't hide them.
// Each step is its own process with the saved state in between, like a restart: one ESPN scoreboard, shown twice
// (payouts need two matching checks), plus the play-by-play up to that moment. Fixtures: tests/fixtures/alerts/, slimmed
// ESPN summaries from the feed branch. Winners come from ESPN's line scores and a square lookup here.
const fs = require('fs'), os = require('os'), path = require('path'), zlib = require('zlib'), assert = require('assert');
const { spawnSync } = require('child_process'), { webcrypto: { subtle } } = require('crypto');
const ROOT = path.join(__dirname, '..'), J = f => JSON.parse(fs.readFileSync(path.join(ROOT, f), 'utf8'));
const C = require(ROOT + '/src/core.js'), O = require(ROOT + '/src/odds.js'), box = require(ROOT + '/tools/alerts/box.js');
const pool = J('pool.json'), bracket = J('bracket.json');
const GAMES = ['B11', 'R1-G4', 'R1-G3']; // a bowl with a late ESPN score, a playoff game, and double overtime
const MOM = ['Q1', 'HALF', 'Q3', 'FINAL'], clone = x => JSON.parse(JSON.stringify(x));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'alerts-')); process.on('exit', () => fs.rmSync(tmp, { recursive: true, force: true }));
let n = 0; const ok = (v, msg) => { assert.ok(v, msg); n++; }, eq = (a, b, msg) => { assert.deepStrictEqual(a, b, msg); n++; };

function sandbox(poolChange = {}) {
  const d = fs.mkdtempSync(path.join(tmp, 'root-'));
  for (const f of ['tools/alerts/send.js', 'tools/alerts/box.js', 'src/core.js', 'src/odds.js', 'data/odds-tables.json', 'bracket.json']) { fs.mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), path.join(d, f)); }
  fs.writeFileSync(d + '/pool.json', JSON.stringify({ ...pool, alerts: 'open', ...poolChange })); fs.writeFileSync(d + '/results.json', '{}'); fs.writeFileSync(d + '/overrides.json', '[]');
  return d;
}

(async () => {
  const kp = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']), jwk = await subtle.exportKey('jwk', kp.privateKey);
  const KEY = Buffer.from(JSON.stringify({ box: jwk, vapid: {} })).toString('base64');
  const { owners } = await C.assignSquares(pool.draw.randomness, pool.players.map(p => p.id));
  const NAME = Object.fromEntries(pool.players.map(p => [p.id, p.name]));

  // One start of the sender on one scoreboard (shown `times` times) and one play-by-play. Returns the alerts it would send.
  let step = 0;
  function run(root, store, date, sb, sum, times = 2, more = []) {
    const dir = path.join(tmp, 'step-' + step++); fs.mkdirSync(dir);
    for (let i = 0; i < times; i++) fs.writeFileSync(`${dir}/sb-${i}.json`, JSON.stringify({ events: [sb] })); fs.writeFileSync(dir + '/sum.json', JSON.stringify(sum));
    const r = spawnSync('node', [root + '/tools/alerts/send.js', '--dry', '--date', date, '--replay', dir, '--store', store, ...more], { env: { ...process.env, ALERTS_KEY: KEY, GITHUB_OUTPUT: '' }, encoding: 'utf8' });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr); assert.ok(!/skipped this pass|no play-by-play|not reachable|alerts error/.test(r.stdout + r.stderr), r.stdout + r.stderr);
    const lines = r.stdout.split('\n'), sent = lines.filter(l => l.startsWith('WOULD SEND ')).map(l => { const m = l.match(/^WOULD SEND (\S+) (.*)$/); return { id: m[1], ...JSON.parse(m[2]) }; });
    const logs = lines.filter(l => !l.startsWith('WOULD SEND ')).join('\n'); // public on GitHub: never a player
    for (const p of pool.players) assert.ok(!new RegExp(`\\b${p.name.replace('.', '\\.')}(?!\\w)`).test(logs), `public log names a player: ${logs}`);
    return sent;
  }
  const newStore = (root, players) => { const f = path.join(fs.mkdtempSync(path.join(tmp, 'store-')), 'alerts.enc');
    fs.writeFileSync(f, box.lock(jwk, { subs: players.map((p, i) => ({ player: p, at: 1, sub: { endpoint: 'https://web.push.apple.com/' + i, keys: { p256dh: 'x', auth: 'y' } } })), sent: {}, paid: {}, primed: {}, since: 0 })); return f; };

  for (const slotId of GAMES) {
    const s = bracket.slots.find(x => x.id === slotId), full = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'fixtures/alerts', slotId + '.json.gz'))));
    const comp = full.header.competitions[0], H = comp.competitors.find(c => c.homeAway === 'home'), A = comp.competitors.find(c => c.homeAway === 'away');
    const strip = x => x.replace(/^\d+\s+/, ''), rowT = bracket.teams[strip(s.rows)], rowsId = String(rowT.espn_id || comp.competitors.find(c => c.team.abbreviation === rowT.abbr).team.id), rowsHome = String(H.team.id) === rowsId;
    const lines = c => c.linescores.map(l => Number(l.value ?? l.displayValue)), cum = (c, k) => lines(c).slice(0, k).reduce((a, b) => a + b, 0);
    const at = { Q1: [cum(A, 1), cum(H, 1)], HALF: [cum(A, 2), cum(H, 2)], Q3: [cum(A, 3), cum(H, 3)], FINAL: [Number(A.score), Number(H.score)] }; // away, home
    const dig = await C.drawDigits(pool.draw.randomness, slotId), ownerAt = ([a, h]) => { const [r, c] = rowsHome ? [h, a] : [a, h]; return owners[dig.rows.indexOf(r % 10) * 10 + dig.cols.indexOf(c % 10)]; };
    const winners = MOM.map(m => ownerAt(at[m]));
    const pts = pool.points[s.round], usd = p => '$' + Math.round(p * pool.pot / 3140);

    // The scoreboard as ESPN shows it after a given play (or at a break / the end), and the play-by-play up to there.
    const tl = O.timelineFromSummary(full, true), raw = full.drives.previous.flatMap(d => d.plays), P = tl.plays; // rows = home here: hs = home
    const cut = id => { const o = clone(full), keep = new Set(); for (const p of raw) { keep.add(String(p.id)); if (String(p.id) === id) break; }
      o.drives.previous = o.drives.previous.map(d => { const plays = d.plays.filter(p => keep.has(String(p.id))); if (plays.length < d.plays.length) delete d.end; return { ...d, plays }; }).filter(d => d.plays.length); return o; };
    const snap = (name, per, clock, [a, h], p, extra = {}) => { const type = { STATUS_FINAL: ['post', true], STATUS_SCHEDULED: ['pre', false] }[name] || ['in', false];
      const st = { clock: clock.split(':').reduce((x, y) => x * 60 + +y, 0), displayClock: clock, period: per, type: { name, state: type[0], completed: type[1] } };
      const line = (c, now) => Array.from({ length: per }, (_, i) => ({ value: i < per - 1 ? lines(c)[i] : now - cum(c, per - 1), period: i + 1 }));
      const e = p ? p.st : null, off = e && e.off >= 0 ? (e.off ? H : A) : null;
      const c = { id: comp.id, date: comp.date, status: st, competitors: [[H, h], [A, a]].map(([t, v]) => ({ id: t.id, homeAway: t.homeAway, team: t.team, score: String(v), linescores: type[0] === 'pre' ? [] : line(t, v) })), situation: off ? { possession: String(off.team.id), down: e.down, distance: e.dist, yardsToEndzone: e.ytg, ...extra } : extra };
      const sum = p ? cut(p.id) : { ...clone(full), drives: { previous: [] } }; sum.header.competitions[0].status = st; sum.header.competitions[0].competitors.forEach(k => { k.linescores = c.competitors.find(x => x.homeAway === k.homeAway).linescores; });
      return { sb: { id: comp.id, date: comp.date, name: '', competitions: [c], status: st }, sum, score: [a, h], per, name }; };
    const steps = [snap('STATUS_IN_PROGRESS', 1, '15:00', [0, 0], null)];
    for (let per = 1; per <= lines(H).length; per++) {
      const ps = P.filter(p => p.per === per && !/^end /i.test(p.text)); if (!ps.length) continue;
      if (per <= 4) { let lastT = -1e9; ps.forEach((p, i) => { const left = per * 900 - p.st.T; if (i === ps.length - 1 || left <= 0 || !(p.st.T - lastT >= 150 || p.score)) return; lastT = p.st.T;
        steps.push(snap('STATUS_IN_PROGRESS', per, `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}`, [p.st.as, p.st.hs], p)); }); }
      const last = ps[ps.length - 1];
      if (per <= 3) steps.push(snap(per === 2 ? 'STATUS_HALFTIME' : 'STATUS_END_PERIOD', per, '0:00', at[MOM[per - 1]], last));
    }
    steps.push(snap('STATUS_FINAL', lines(H).length, '0:00', at.FINAL, P[P.length - 1]));

    // Everyone signed up except one of the winners, who must hear nothing.
    const absent = winners[3], root = sandbox(), store = newStore(root, pool.players.map(p => p.id).filter(id => id !== absent)), all = [];
    for (const x of steps) for (const m of run(root, store, s.date, x.sb, x.sum)) all.push({ ...m, x });
    const close = all.filter(m => /% chance/.test(m.title)), won = all.filter(m => /^You won/.test(m.title)), miss = all.filter(m => m.title === "Didn't hit this time");
    eq(all.length, close.length + won.length + miss.length, `${slotId}: only the three kinds of alert`);
    ok(close.length > 3, `${slotId}: close calls went out`);
    eq(all.filter(m => m.id === absent).length, 0, `${slotId}: nobody who didn't sign up hears anything`);
    eq(won.map(m => [m.tag.split('|')[1], m.id, m.title]), MOM.map((m, i) => [m, winners[i], `You won ${usd(pts[i])}!`]).filter(w => w[1] !== absent), `${slotId}: each winner is told once, in order, with the right prize`);
    for (const m of won.concat(miss)) { const [a, h] = at[m.tag.split('|')[1]], nums = m.body.match(/: .*?(\d+), .*? (\d+)\./); eq([+nums[1], +nums[2]], [a, h], `${slotId}: result score is right, away team first: ${m.body}`); }
    eq(new Set(close.map(m => m.tag + m.id)).size, close.length, `${slotId}: one close call per person per payout`);
    for (const m of close) {
      const mom = m.tag.split('|')[1], pct = +m.title.match(/(\d+)% chance/)[1], doneBefore = steps.slice(0, steps.indexOf(m.x) + 1).filter(y => /END_PERIOD|HALFTIME|FINAL/.test(y.name)).length;
      ok(pct >= 25, `${slotId}: 25% or better: ${m.title}`); eq(mom, MOM[doneBefore], `${slotId}: about the next payout`);
      ok(m.title.includes(usd(pts[MOM.indexOf(mom)])), `${slotId}: right prize: ${m.title}`);
      eq(/^You're ahead/.test(m.title), ownerAt(m.x.score) === m.id, `${slotId}: "ahead" only for the current leader: ${m.title}`);
      const sc = m.body.split('\n')[0].match(/ (\d+), .*? (\d+), [^,]+\.$/); eq([+sc[1], +sc[2]], m.x.score, `${slotId}: score in the close call: ${m.body}`);
      ok(/\nRoot for .+\.$/.test(m.body) && !/undefined|NaN|null/.test(m.title + m.body), `${slotId}: complete message: ${m.body}`);
      const r = all.filter(q => q.id === m.id && q.tag === m.tag && q !== m); eq(r.length, 1, `${slotId}: every close call gets exactly one result`); ok(all.indexOf(r[0]) > all.indexOf(m), 'result comes after');
    }
    for (const m of miss) { ok(close.some(q => q.id === m.id && q.tag === m.tag), `${slotId}: a miss only after a close call`); ok(m.id !== winners[MOM.indexOf(m.tag.split('|')[1])], `${slotId}: the winner is never told they missed`); }
    eq(run(root, store, s.date, steps[steps.length - 1].sb, steps[steps.length - 1].sum).length, 0, `${slotId}: starting again after the game repeats nothing`);

    if (slotId !== 'B11') { console.log(`  ${slotId}: ${steps.length} moments, ${close.length} close calls, ${won.length} wins, ${miss.length} misses`); continue; }
    // Special cases, on one game.
    const players = pool.players.map(p => p.id), half = steps.findIndex(x => x.name === 'STATUS_HALFTIME'), q1 = steps.findIndex(x => x.name === 'STATUS_END_PERIOD');
    const late = newStore(root, players); eq(run(root, late, s.date, steps[half].sb, steps[half].sum).filter(m => !/% chance/.test(m.title)).length, 0, 'a late first start stays quiet about payouts already decided');
    const once = newStore(root, players); run(root, once, s.date, steps[0].sb, steps[0].sum); eq(run(root, once, s.date, steps[q1].sb, steps[q1].sum, 1).length, 0, 'one look at a finished quarter pays nobody and sends no next close call');
    eq(run(root, once, s.date, steps[q1].sb, steps[q1].sum).filter(m => /^You won/.test(m.title)).length, 1, 'the second matching look does');
    const firstClose = close[0].x, wait = clone(firstClose.sb); wait.competitions[0].situation = { lastPlay: { text: 'Smith run for 5 yds for a TOUCHDOWN', scoreValue: 6, scoringPlay: true, type: { text: 'Rushing Touchdown' } } };
    ok(C.patPending(wait.competitions[0].situation.lastPlay), 'fixture: a try is pending');
    const ctl = newStore(root, players); run(root, ctl, s.date, steps[0].sb, steps[0].sum); ok(run(root, ctl, s.date, firstClose.sb, firstClose.sum).length > 0, 'the same moment without a pending try does send');
    const pat = newStore(root, players); run(root, pat, s.date, steps[0].sb, steps[0].sum); eq(run(root, pat, s.date, wait, firstClose.sum).length, 0, 'silent while an extra point is pending');
    // ESPN shows a wrong score at the end of Q1, then fixes it: the wrong winner and the real one are both told, once.
    const wrongBy = k => { const x = clone(steps[q1].sb), c = x.competitions[0].competitors.find(y => y.homeAway === 'home'); c.score = String(+c.score + k); c.linescores[0].value += k; return x; };
    const q1own = k => ownerAt([at.Q1[0], at.Q1[1] + k]), real = q1own(0), dk = [3, 7, 4, 6, 1, 2].find(k => q1own(k) !== real), false1 = q1own(dk), sum1 = steps[q1].sum, prize = usd(pts[0]);
    const results = l => l.filter(m => !/% chance/.test(m.title)), start = who => { const f = newStore(root, who); run(root, f, s.date, steps[0].sb, steps[0].sum); return f; };
    const fx = start(players); let r = results(run(root, fx, s.date, wrongBy(dk), sum1)).filter(m => /^You won/.test(m.title)); eq(r.map(m => m.id), [false1], 'the wrong score names the wrong winner');
    eq(results(run(root, fx, s.date, steps[q1].sb, sum1, 2)).length, 0, 'two checks of a new score are not enough to take a win back');
    r = results(run(root, fx, s.date, steps[q1].sb, sum1, 3)); eq(r.map(m => [m.id, m.title]), [[false1, `Correction: you didn't win that ${prize}`], [real, `You won ${prize}!`]], 'then one correction and one win');
    ok(r[0].body.includes(`${NAME[real]} won it.`) && r.every(m => new RegExp(` ${at.Q1[0]}, .* ${at.Q1[1]}\\.`).test(m.body)), `the correction has the right winner and score: ${r[0].body}`);
    ok(r.every(m => m.tag !== `${slotId}|Q1`), 'a new tag, so the phone shows it as a new alert');
    eq(results(run(root, fx, s.date, steps[q1].sb, sum1, 8)).length, 0, 'and nothing more after that');
    eq(results(run(root, fx, s.date, wrongBy(dk), sum1, 5)).length, 0, 'a second change needs twice as many checks');
    eq(results(run(root, fx, s.date, wrongBy(dk), sum1, 6)).map(m => m.id), [real, false1], 'and then is corrected too');
    const blip = start(players); run(root, blip, s.date, steps[q1].sb, sum1); eq(results(run(root, blip, s.date, wrongBy(dk), sum1, 2)).length + results(run(root, blip, s.date, steps[q1].sb, sum1, 4)).length, 0, 'a short blip after a right result sends nothing');
    const same = start(players); run(root, same, s.date, steps[q1].sb, sum1); eq(results(run(root, same, s.date, wrongBy(10), sum1, 8)).length, 0, 'a corrected score with the same winner sends nothing');
    const solo = start(players.filter(x => x !== false1)); run(root, solo, s.date, wrongBy(dk), sum1); eq(results(run(root, solo, s.date, steps[q1].sb, sum1, 3)).map(m => [m.id, m.title]), [[real, `You won ${prize}!`]], 'nobody to correct: only the real winner hears');
    const lateFix = newStore(root, players); run(root, lateFix, s.date, wrongBy(dk), sum1); eq(results(run(root, lateFix, s.date, steps[q1].sb, sum1, 8)).length, 0, 'a payout decided before the first check stays quiet when corrected');
    const old = start(players); run(root, old, s.date, steps[q1].sb, sum1); const o1 = box.unlock(jwk, fs.readFileSync(old, 'utf8')); delete o1.res; fs.writeFileSync(old, box.lock(jwk, o1)); eq(results(run(root, old, s.date, steps[q1].sb, sum1, 8)).length, 0, 'state saved by the older version: no repeats');
    // Someone told "Didn't hit this time" who turns out to have won.
    const missed = start(players), o2 = box.unlock(jwk, fs.readFileSync(missed, 'utf8')); o2.sent[`${slotId}|Q1|${real}`] = s.date; fs.writeFileSync(missed, box.lock(jwk, o2));
    r = results(run(root, missed, s.date, wrongBy(dk), sum1)); ok(r.some(m => m.id === real && m.title === "Didn't hit this time"), 'fixture: the real winner was told they missed'); ok(results(run(root, missed, s.date, steps[q1].sb, sum1, 3)).some(m => m.id === real && m.title === `You won ${prize}!`), 'and is then told they won');
    const off = sandbox({ alerts: 'off' }), offStore = newStore(off, players); eq(run(off, offStore, s.date, steps[steps.length - 2].sb, steps[steps.length - 2].sum).length, 0, 'alerts "off" sends nothing');
    console.log(`  ${slotId}: ${steps.length} moments, ${close.length} close calls, ${won.length} wins, ${miss.length} misses, plus the special cases`);
  }
  console.log(`ok - ${n} phone alert checks`);
})().catch(e => { console.error(e); process.exit(1); });
