// Run: node tests/test-core.js   (Node 18+). Tests the core code inside index.html.
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..');
const html = fs.existsSync(path.join(root, 'index.html')) ? fs.readFileSync(path.join(root, 'index.html'), 'utf8') : '';
const m = html.match(/\/\/ ==CORE==[\s\S]*?\/\/ ==END CORE==/);
const src = m ? m[0] : fs.readFileSync(path.join(root, 'src/core.js'), 'utf8');
const C = new Function('module', src + '\nreturn SquaresCore;')({});
const fx = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/espn-20261205.json'), 'utf8'));
const ev = id => JSON.parse(JSON.stringify(fx.events.find(e => e.id === id)));

let n = 0;
const t = async (name, fn) => { await fn(); n++; console.log('ok -', name); };

(async () => {
  const R = 'c414f9c128c4ff7b72b65825ad6f47bb95059a02d65fb084075184e03c0d1e74'; // a real drand round (6705259), used as a test seed

  await t('a quarter that ends on a touchdown waits for the extra point', () => {
    const e = ev(fx.events[0].id);
    const c0 = e.competitions[0];
    e.status = { period: 1, displayClock: '0:00', type: { name: 'STATUS_END_PERIOD', state: 'in', completed: false } };
    c0.competitors.forEach(c => { c.linescores = [{ value: 6, period: 1 }]; c.score = '6'; });
    c0.situation = { lastPlay: { text: 'X pass complete to Y for 20 yards, TOUCHDOWN, clock 00:00', scoreValue: 6, team: { id: c0.competitors[0].team.id } } };
    const p1 = C.parseEvent(e, c0.competitors[0].team.id);
    assert.strictEqual(p1.moments.Q1, null); assert.ok(p1.pat);
    c0.situation.lastPlay.text += ' #95 D.Jones kick attempt good'; c0.situation.lastPlay.scoreValue = 7;
    c0.competitors[0].linescores = [{ value: 7, period: 1 }];
    assert.deepStrictEqual(C.parseEvent(e, c0.competitors[0].team.id).moments.Q1, [7, 6]);
  });

  await t('halftime shown with the period at 3 still waits for the extra point (audit #6)', () => {
    const e = ev(fx.events[0].id);
    const c0 = e.competitions[0];
    e.status = { period: 3, displayClock: '15:00', clock: 900, type: { name: 'STATUS_HALFTIME', state: 'in', completed: false } };
    c0.competitors.forEach((c, i) => { c.linescores = [{ value: i ? 7 : 3, period: 1 }, { value: i ? 9 : 3, period: 2 }]; c.score = String(i ? 16 : 6); });
    c0.situation = { lastPlay: { text: 'X 2 yd run, TOUCHDOWN', scoreValue: 6, team: { id: c0.competitors[1].team.id } } };
    const p = C.parseEvent(e, c0.competitors[0].team.id);
    assert.strictEqual(p.moments.HALF, null); assert.ok(p.pat);
    assert.deepStrictEqual(p.moments.Q1, [3, 7]);
    assert.strictEqual(p.moments.Q3, null);
  });

  await t('rankKey orders players exactly like the standings tiebreaks (audit #17)', () => {
    const pay = (owner, points, round, moment) => ({ owner, points, round, moment });
    const ps = [pay('a', 60, 1, 'FINAL'), pay('b', 30, 4, 'Q1'), pay('b', 30, 1, 'HALF'), pay('c', 20, 3, 'Q1'), pay('c', 40, 0, 'Q3'), pay('d', 60, 0, 'Q3')];
    const st = C.standings(['a', 'b', 'c', 'd'], ps).rows;
    const byKey = st.slice().sort((x, y) => C.rankKey(y) - C.rankKey(x)).map(r => r.id);
    assert.deepStrictEqual(byKey, st.map(r => r.id));
    assert.strictEqual(st[0].id, 'b'); // 60 each; b has title-game points
    const sum = {}; for (const p of ps) sum[p.owner] = (sum[p.owner] || 0) + C.rankWeight(p.points, p.round, p.moment);
    for (const r of st) assert.strictEqual(sum[r.id], C.rankKey(r));
  });

  await t('a tied final is held, never paid or advanced (audit #7)', () => {
    const e = ev(fx.events[0].id);
    const c0 = e.competitions[0];
    e.status = { period: 4, displayClock: '0:00', type: { name: 'STATUS_FINAL', state: 'post', completed: true } };
    c0.competitors.forEach(c => { c.linescores = [7, 7, 0, 7].map((v, i) => ({ value: v, period: i + 1 })); c.score = '21'; });
    const p = C.parseEvent(e, c0.competitors[0].team.id);
    assert.strictEqual(p.moments.FINAL, null); assert.ok(p.conflict);
    assert.deepStrictEqual(p.moments.Q3, [14, 14]);
  });

  await t('a touchdown later in the next quarter does not reopen a locked quarter', () => {
    const e = ev(fx.events[0].id);
    const c0 = e.competitions[0];
    e.status = { period: 2, displayClock: '0:05', type: { name: 'STATUS_IN_PROGRESS', state: 'in', completed: false } };
    c0.competitors.forEach((c, i) => { c.linescores = [{ value: i ? 3 : 14, period: 1 }, { value: i ? 17 : 12, period: 2 }]; c.score = String(i ? 20 : 26); });
    c0.situation = { lastPlay: { text: 'X 5 yd run, TOUCHDOWN', scoreValue: 6, team: { id: c0.competitors[0].team.id } } };
    const p = C.parseEvent(e, c0.competitors[0].team.id);
    assert.deepStrictEqual(p.moments.Q1, [14, 3]); assert.ok(!p.pat);
  });

  await t('drand round formula matches observed round', () => {
    assert.strictEqual(C.drandRoundAt(1796588804), 6705259);
    assert.ok(C.drandTimeOf(6705259) <= 1796588804 && C.drandTimeOf(6705260) > 1796588804);
  });

  await t('digits are permutations of 0-9, deterministic, differ by slot', async () => {
    const a = await C.drawDigits(R, 'R1-G1'), b = await C.drawDigits(R, 'R1-G1'), c = await C.drawDigits(R, 'R1-G2');
    for (const d of [a.rows, a.cols, c.rows, c.cols]) assert.deepStrictEqual(d.slice().sort(), [0,1,2,3,4,5,6,7,8,9]);
    assert.deepStrictEqual(a, b);
    assert.notDeepStrictEqual(a, c);
  });

  await t('square assignment: equal counts, remainder blank, order-independent', async () => {
    const ids = Array.from({ length: 13 }, (_, i) => 'p' + String(i).padStart(2, '0'));
    const s = await C.assignSquares(R, ids), s2 = await C.assignSquares(R, ids.slice().reverse());
    assert.deepStrictEqual(s.owners, s2.owners);
    assert.strictEqual(s.perPlayer, 7); assert.strictEqual(s.blanks, 9);
    const counts = {}; s.owners.forEach(o => { counts[o] = (counts[o] || 0) + 1; });
    assert.strictEqual(counts.null, 9);
    ids.forEach(id => assert.strictEqual(counts[id], 7));
  });

  await t('matches the independent Python verifier (tests/expected-draw.json)', async () => {
    const p = path.join(__dirname, 'expected-draw.json');
    if (!fs.existsSync(p)) { console.log('   (skipped: run python3 tests/verify_draw.py first)'); return; }
    const exp = JSON.parse(fs.readFileSync(p, 'utf8'));
    const s = await C.assignSquares(exp.randomness, exp.players);
    assert.deepStrictEqual(s.owners, exp.owners);
    for (const [slot, d] of Object.entries(exp.digits)) assert.deepStrictEqual(await C.drawDigits(exp.randomness, slot), d);
  });

  // Identity digits make the hand check obvious: cell = (rows%10)*10 + (cols%10).
  const ID = { rows: [0,1,2,3,4,5,6,7,8,9], cols: [0,1,2,3,4,5,6,7,8,9] };

  await t('Georgia 34, Texas 17: per-moment cumulative scores (hand check)', () => {
    const g = C.parseEvent(ev('401869545'), '61');
    // Georgia 10/14/0/10, Texas 3/7/0/7
    assert.deepStrictEqual(g.moments, { Q1: [10, 3], HALF: [24, 10], Q3: [24, 10], FINAL: [34, 17] });
    assert.strictEqual(C.liveLabel(g), 'Final');
    assert.deepStrictEqual(g.warnings, []);
  });

  await t('rows team follows seed, not home/away (Texas as rows)', () => {
    const g = C.parseEvent(ev('401869545'), '251');
    assert.deepStrictEqual(g.moments.FINAL, [17, 34]);
  });

  await t('overtime: UTSA 39, North Texas 38 final includes OT period', () => {
    const g = C.parseEvent(ev('401869532'), '2636');
    // UTSA 7/7/7/10/8, UNT 7/3/18/3/7
    assert.deepStrictEqual(g.moments, { Q1: [7, 7], HALF: [14, 10], Q3: [21, 28], FINAL: [39, 38] });
    assert.strictEqual(C.liveLabel(g), 'Final/OT');
  });

  await t('payouts for a first-round game (10/15/10/15) on identity digits', () => {
    const owners = Array(100).fill(null); owners[3] = 'ann'; owners[40] = 'bo'; owners[47] = 'cy';
    const g = C.parseEvent(ev('401869545'), '61');
    const moments = C.resolveMoments('R1-G1', { parsed: g });
    const pay = C.payoutsForGame({ slotId: 'R1-G1', round: 1, digits: ID, owners, moments, points: [10, 15, 10, 15] });
    // Q1 10-3 -> cell 03 (ann); HALF 24-10 -> 40 (bo); Q3 24-10 -> 40 (bo); FINAL 34-17 -> 47 (cy)
    assert.deepStrictEqual(pay.map(p => [p.moment, p.cell, p.owner, p.points]),
      [['Q1', 3, 'ann', 10], ['HALF', 40, 'bo', 15], ['Q3', 40, 'bo', 10], ['FINAL', 47, 'cy', 15]]);
    const st = C.standings(['ann', 'bo', 'cy', 'di'], pay);
    assert.deepStrictEqual(st.rows.map(r => [r.id, r.points, r.rank]), [['bo', 25, 1], ['cy', 15, 2], ['ann', 10, 3], ['di', 0, 4]]);
    assert.strictEqual(st.slush, 0);
  });

  await t('payouts with drawn digits land where indexOf says (hand check printed)', async () => {
    const d = await C.drawDigits(R, 'R1-G1');
    const g = C.parseEvent(ev('401869545'), '61');
    const owners = Array(100).fill(null).map((_, i) => 'c' + i);
    const pay = C.payoutsForGame({ slotId: 'R1-G1', round: 1, digits: d, owners, moments: C.resolveMoments('R1-G1', { parsed: g }), points: [10, 15, 10, 15] });
    console.log('   rows digits', d.rows.join(''), ' cols digits', d.cols.join(''));
    for (const p of pay) {
      const r = d.rows.indexOf(p.rows % 10), c = d.cols.indexOf(p.cols % 10);
      console.log(`   ${p.moment}: ${p.rows}-${p.cols} -> row ${r} col ${c} = ${C.cellName(p.cell)}`);
      assert.strictEqual(p.cell, r * 10 + c);
    }
  });

  await t('blank squares go to the slush fund', () => {
    const g = C.parseEvent(ev('401869545'), '61');
    const owners = Array(100).fill('ann'); owners[47] = null;
    const pay = C.payoutsForGame({ slotId: 'R1-G1', round: 1, digits: ID, owners, moments: C.resolveMoments('R1-G1', { parsed: g }), points: [10, 15, 10, 15] });
    const st = C.standings(['ann'], pay);
    assert.strictEqual(st.slush, 15); assert.strictEqual(st.rows[0].points, 35);
  });

  await t('moment locks only on status, never clock', () => {
    const base = (name, state, period, clock = '0:00') => ({ period, displayClock: clock, type: { name, state, completed: name === 'STATUS_FINAL' } });
    const S = C.momentDone;
    assert.strictEqual(S(base('STATUS_IN_PROGRESS', 'in', 1, '0:00'), 'Q1'), false, 'clock 0:00 in Q1 is not enough');
    assert.strictEqual(S(base('STATUS_END_PERIOD', 'in', 1), 'Q1'), true);
    assert.strictEqual(S(base('STATUS_IN_PROGRESS', 'in', 2, '14:52'), 'Q1'), true);
    assert.strictEqual(S(base('STATUS_IN_PROGRESS', 'in', 2, '0:00'), 'HALF'), false);
    assert.strictEqual(S(base('STATUS_HALFTIME', 'in', 2), 'HALF'), true);
    assert.strictEqual(S(base('STATUS_HALFTIME', 'in', 2), 'Q3'), false);
    assert.strictEqual(S(base('STATUS_END_PERIOD', 'in', 4), 'FINAL'), false, 'end of regulation before OT');
    // Seen live Dec 19, R1-G3 ~9:41 PM: coming out of halftime ESPN had period 3 while the status still said halftime.
    assert.strictEqual(S(base('STATUS_HALFTIME', 'in', 3, '15:00'), 'Q3'), false, 'halftime never ends Q3');
    assert.strictEqual(S(base('STATUS_HALFTIME', 'in', 3, '15:00'), 'HALF'), true);
    assert.strictEqual(S(base('STATUS_HALFTIME', 'in', 3, '0:00'), 'Q3'), false);
    assert.strictEqual(S(base('STATUS_END_PERIOD', 'in', 3, '15:00'), 'Q3'), false, 'a fresh 15:00 clock is the start of Q3, not its end');
    assert.strictEqual(S(base('STATUS_END_PERIOD', 'in', 3), 'Q3'), true);
    assert.strictEqual(S(base('STATUS_END_PERIOD', 'in', 2), 'HALF'), true);
    assert.strictEqual(S(base('STATUS_IN_PROGRESS', 'in', 5), 'Q3'), true);
    assert.strictEqual(S(base('STATUS_IN_PROGRESS', 'in', 5), 'FINAL'), false);
    assert.strictEqual(S({ period: 2, type: { name: 'STATUS_POSTPONED', state: 'post', completed: false } }, 'Q1'), false, 'postponed pays nothing');
    assert.strictEqual(S({ period: 3, type: { name: 'STATUS_DELAYED', state: 'in', completed: false } }, 'HALF'), true);
    // Seen live, HOU @ PIT, Dec. 6 2026: Q3 ended with no STATUS_END_PERIOD in between polls, straight to '15:00 - 4th'.
    assert.strictEqual(S(base('STATUS_IN_PROGRESS', 'in', 4, '15:00'), 'Q3'), true, 'start of Q4 locks Q3');
    assert.strictEqual(S(base('STATUS_IN_PROGRESS', 'in', 4, '15:00'), 'FINAL'), false);
    assert.strictEqual(S({ period: 4, type: { name: 'STATUS_FINAL', state: 'post', completed: true } }, 'FINAL'), true, 'final as seen live');
  });

  await t('mid-game: halftime parse, missing linescore waits', () => {
    const e = ev('401869545');
    e.status = { period: 2, displayClock: '0:00', type: { name: 'STATUS_HALFTIME', state: 'in', completed: false, shortDetail: 'Halftime' } };
    e.competitions[0].competitors.forEach(c => { c.linescores = c.linescores.slice(0, 2); c.score = String(c.linescores.reduce((a, l) => a + l.value, 0)); });
    let g = C.parseEvent(e, '61');
    assert.deepStrictEqual(g.moments, { Q1: [10, 3], HALF: [24, 10], Q3: null, FINAL: null });
    assert.strictEqual(C.liveLabel(g), 'Live - Halftime');
    assert.strictEqual(C.nextMoment(g.moments), 'Q3');
    e.competitions[0].competitors[1].linescores = e.competitions[0].competitors[1].linescores.slice(0, 1);
    g = C.parseEvent(e, '61');
    assert.strictEqual(g.moments.HALF, null);
    assert.ok(g.warnings.length);
    e.status = { period: 2, displayClock: '4:12', type: { name: 'STATUS_IN_PROGRESS', state: 'in', completed: false } };
    assert.strictEqual(C.liveLabel(C.parseEvent(e, '61')), 'Live - Q2 4:12');
  });

  await t('game matching: event id first, then team names on the right date', () => {
    const evs = fx.events;
    const ga = { name: 'Georgia', abbr: 'UGA', espn_id: '61' }, tx = { name: 'Texas', abbr: 'TEX', espn_id: '251' };
    assert.deepStrictEqual((({ how, rowsId }) => ({ how, rowsId }))(C.matchEvent(evs, '401869545', [ga, tx], '2026-12-05T12:00:00-05:00')), { how: 'id', rowsId: '61' });
    // right event id, rows team right, opponent wrong -> no id match, and no name match either (audit #8)
    assert.strictEqual(C.matchEvent(evs, '401869545', [ga, { name: 'Indiana', abbr: 'IU', espn_id: '84' }], '2026-12-05T12:00:00-05:00'), null);
    // wrong/missing id -> falls back to names
    const m = C.matchEvent(evs, '999', [tx, ga], '2026-12-05T12:00:00-05:00');
    assert.deepStrictEqual([m.how, m.ev.id, m.rowsId], ['name', '401869545', '251']);
    // ESPN team id changed but names still match
    const m2 = C.matchEvent(evs, null, [{ name: 'Georgia', abbr: 'UGA', espn_id: 'x' }, { name: 'Texas', abbr: 'TEX', espn_id: 'y' }], '2026-12-05T12:00:00-05:00');
    assert.deepStrictEqual([m2.how, m2.rowsId], ['name', '61']);
    // "Wake Forest" matches by name; a different date does not match
    assert.strictEqual(C.matchEvent(evs, null, [{ name: 'Wake Forest' }, { name: 'Miami' }], '2026-12-05T12:00:00-05:00').ev.id, '401858318');
    assert.strictEqual(C.matchEvent(evs, null, [ga, tx], '2026-12-19T12:00:00-05:00'), null);
    // only one team matches -> no match
    assert.strictEqual(C.matchEvent(evs, null, [ga, { name: 'Iowa', abbr: 'IOWA' }], '2026-12-05T12:00:00-05:00'), null);
  });

  await t('override beats results beats ESPN', () => {
    const g = C.parseEvent(ev('401869545'), '61');
    const res = { 'R1-G1': { moments: { Q1: [7, 3] } } };
    const ov = [{ slot: 'R1-G1', moment: 'FINAL', rows: 35, cols: 17, reason: 'stat correction', at: '2026-12-19T20:00:00-05:00' }];
    const mm = C.resolveMoments('R1-G1', { results: res, overrides: ov, parsed: g });
    assert.deepStrictEqual([mm.Q1.score, mm.Q1.source], [[7, 3], 'results']);
    assert.deepStrictEqual([mm.HALF.score, mm.HALF.source], [[24, 10], 'espn']);
    assert.deepStrictEqual([mm.FINAL.score, mm.FINAL.source, mm.FINAL.reason], [[35, 17], 'override', 'stat correction']);
  });

  await t('tiebreakers: champ, then semis, then final wins, then shared rank', () => {
    const P = (owner, round, moment, points) => ({ owner, round, moment, points });
    const pay = [P('a', 1, 'Q1', 40), P('b', 4, 'Q1', 40), P('c', 3, 'HALF', 40), P('d', 1, 'FINAL', 40), P('e', 1, 'Q3', 40)];
    const st = C.standings(['a', 'b', 'c', 'd', 'e'], pay);
    assert.deepStrictEqual(st.rows.map(r => [r.id, r.rank]), [['b', 1], ['c', 2], ['d', 3], ['a', 4], ['e', 4]]);
  });

  await t('Slush Cup tickets: inverse and points modes; draw is deterministic', async () => {
    const st = C.standings(['a', 'b', 'c'], [{ owner: 'a', round: 1, moment: 'Q1', points: 30 }, { owner: 'b', round: 1, moment: 'Q1', points: 10 }]);
    assert.deepStrictEqual(C.slushTickets(st.rows, 'inverse').map(x => [x.id, x.tickets]), [['a', 1], ['b', 2], ['c', 3]]);
    assert.deepStrictEqual(C.slushTickets(st.rows, 'points').map(x => [x.id, x.tickets]), [['a', 31], ['b', 11], ['c', 1]]);
    const t1 = C.slushTickets(st.rows, 'inverse');
    assert.deepStrictEqual(await C.drawSlush(R, t1), await C.drawSlush(R, t1));
  });

  await t('next-score chips', () => {
    const owners = Array(100).fill(null).map((_, i) => 'c' + i);
    const chips = C.nextScoreChips(ID, owners, 24, 10);
    const ga7 = chips.find(x => x.side === 'rows' && x.delta === 7);
    assert.deepStrictEqual([ga7.score, ga7.cell], [[31, 10], 10]);
    const tx3 = chips.find(x => x.side === 'cols' && x.delta === 3);
    assert.deepStrictEqual([tx3.score, tx3.cell], [[24, 13], 43]);
  });

  await t('pool.json + bracket.json: 36 bowls + 11 playoff games, 3,140 points, playoff 54%, finals pay most', () => {
    const pool = JSON.parse(fs.readFileSync(path.join(root, 'pool.json'), 'utf8')); const pts = pool.points;
    for (const r of [0, 1, 2, 3, 4]) assert.ok(pts[r][3] > Math.max(...pts[r].slice(0, 3)), 'final pays most');
    const br = JSON.parse(fs.readFileSync(path.join(root, 'bracket.json'), 'utf8'));
    const games = {}; for (const s of br.slots) games[s.round] = (games[s.round] || 0) + 1;
    assert.deepStrictEqual(games, { 0: 36, 1: 4, 2: 4, 3: 2, 4: 1 });
    const per = r => games[r] * pts[r].reduce((x, y) => x + y, 0);
    const sum = [0, 1, 2, 3, 4].reduce((a, r) => a + per(r), 0), cfp = [1, 2, 3, 4].reduce((a, r) => a + per(r), 0);
    assert.strictEqual(sum, 3140); assert.strictEqual(cfp, 1700);
    assert.ok(cfp / sum > 0.5, 'playoff carries most of the points');
    assert.strictEqual(pts[4][3] / pts[0].reduce((x, y) => x + y, 0), 4.5, 'title-game final = 4.5 whole bowl games');
    const ids = new Set(br.slots.map(s => s.espn_event_id)); assert.strictEqual(ids.size, br.slots.length, 'unique ESPN event ids');
    for (const s of br.slots.filter(s => s.round === 0)) { assert.ok(br.teams[s.rows] && br.teams[s.cols], s.id + ' teams known'); assert.match(s.kickoff_et, /^\d\d:\d\d$/); }
  });

  // ---- Release 1 (Dec 17 audit): missing ESPN values must hold a payout, never pay the 0 square ----
  const mk = (period, name, state, completed, rows, cols, clock = '0:00') => ({ id: '9', status: { period, displayClock: clock, type: { name, state, completed } },
    competitions: [{ competitors: [
      { team: { id: 'A', location: 'A' }, homeAway: 'away', score: rows.score, linescores: rows.ls.map((v, i) => ({ value: v, period: i + 1 })) },
      { team: { id: 'B', location: 'B' }, homeAway: 'home', score: cols.score, linescores: cols.ls.map((v, i) => ({ value: v, period: i + 1 })) }] }] });
  await t('a null or blank line score holds that quarter (no 0 square)', () => {
    for (const bad of [null, '', '-', -3, 'x']) {
      const p = C.parseEvent(mk(2, 'STATUS_IN_PROGRESS', 'in', false, { score: '7', ls: [bad, 7] }, { score: '3', ls: [3, 0] }, '10:00'), 'A');
      assert.strictEqual(p.moments.Q1, null, `Q1 held for ${JSON.stringify(bad)}`);
      assert.ok(p.warnings.some(w => /incomplete/.test(w)));
    }
  });
  await t('real zeros still pay: 0 and "0" and "0.0"', () => {
    for (const z of [0, '0', 0.0, '0.0']) {
      const p = C.parseEvent(mk(2, 'STATUS_IN_PROGRESS', 'in', false, { score: '7', ls: [z, 7] }, { score: '3', ls: [3, 0] }, '10:00'), 'A');
      assert.deepStrictEqual(p.moments.Q1, [0, 3], `Q1 pays 0-3 for ${JSON.stringify(z)}`);
    }
    const f = C.parseEvent(mk(4, 'STATUS_FINAL', 'post', true, { score: '0', ls: [0, 0, 0, 0] }, { score: 17, ls: [3, 7, 0, 7] }), 'A');
    assert.deepStrictEqual(f.moments.FINAL, [0, 17], 'a real shutout final pays');
  });
  await t('a missing team score holds the final (was 0-17)', () => {
    for (const bad of [undefined, null, '']) {
      const p = C.parseEvent(mk(4, 'STATUS_FINAL', 'post', true, { score: bad, ls: [7, 7, 3, 7] }, { score: '17', ls: [3, 7, 0, 7] }), 'A');
      assert.strictEqual(p.moments.FINAL, null); assert.ok(p.conflict);
      assert.deepStrictEqual([p.moments.Q1, p.moments.HALF, p.moments.Q3], [[7, 3], [14, 10], [17, 10]], 'quarters still pay');
    }
  });
  await t('complete line scores that disagree with the score hold the final; partial ones trust the score', () => {
    const p = C.parseEvent(mk(4, 'STATUS_FINAL', 'post', true, { score: '27', ls: [7, 7, 3, 7] }, { score: '17', ls: [3, 7, 0, 7] }), 'A');
    assert.strictEqual(p.moments.FINAL, null); assert.ok(p.conflict);
    const q = C.parseEvent(mk(4, 'STATUS_FINAL', 'post', true, { score: '24', ls: [7, 7, 3] }, { score: '17', ls: [3, 7, 0] }), 'A');
    assert.deepStrictEqual(q.moments.FINAL, [24, 17]);
    const ot = C.parseEvent(mk(5, 'STATUS_FINAL', 'post', true, { score: '30', ls: [7, 7, 3, 7, 6] }, { score: '24', ls: [3, 7, 7, 7, 0] }), 'A');
    assert.deepStrictEqual(ot.moments.FINAL, [30, 24], 'OT period counts toward the final');
  });
  await t('STATUS_FINAL with completed:false pays Q1/Half/Q3 and holds only the final', () => {
    const p = C.parseEvent(mk(4, 'STATUS_FINAL', 'post', false, { score: '24', ls: [7, 7, 3, 7] }, { score: '17', ls: [3, 7, 0, 7] }), 'A');
    assert.deepStrictEqual([p.moments.Q1, p.moments.HALF, p.moments.Q3, p.moments.FINAL], [[7, 3], [14, 10], [17, 10], null]);
  });
  await t('postponed and canceled games pay nothing', () => {
    for (const name of ['STATUS_POSTPONED', 'STATUS_CANCELED']) {
      const p = C.parseEvent(mk(1, name, 'post', false, { score: '0', ls: [] }, { score: '0', ls: [] }), 'A');
      assert.deepStrictEqual(Object.values(p.moments), [null, null, null, null], name);
    }
  });

  // ---------- Release 3.4 / 3.5 (Dec 17) ----------
  const pool = JSON.parse(fs.readFileSync(path.join(root, 'pool.json'), 'utf8')), bracket = JSON.parse(fs.readFileSync(path.join(root, 'bracket.json'), 'utf8'));
  const done = { Q1: { score: [7, 0] }, HALF: { score: [14, 3] }, Q3: { score: [21, 3] }, FINAL: { score: [28, 10] } };
  await t('settlement: nothing cancelled = every point in the bracket (3,140); dollars unchanged', () => {
    const s = C.settlePoints(bracket.slots, pool.points, { B01: done }, []);
    assert.deepStrictEqual([s.total, s.paid, s.dropped], [3140, 40, 0]);
  });
  await t('settlement: a cancelled game drops its open checkpoints; every player\'s dollars sum to the pot at season end', () => {
    // Season end: every game played except B07, cancelled after its first quarter.
    const mm = Object.fromEntries(bracket.slots.map(s => [s.id, s.id === 'B07' ? { Q1: done.Q1 } : done]));
    const ov = [{ slot: 'B07', cancelled: true, reason: 'test' }];
    assert.ok(C.isCancelled('B07', ov) && !C.isCancelled('B08', ov));
    const s = C.settlePoints(bracket.slots, pool.points, mm, ov);
    assert.deepStrictEqual([s.total, s.open, s.dropped], [3140 - 36, 0, 36]);
    // Hand the awarded points to the 25 players any way at all: their dollars must add to the pot.
    const ids = pool.players.map(p => p.id), pts = Object.fromEntries(ids.map(id => [id, 0])); let k = 0;
    for (const sl of bracket.slots) C.MOMENTS.forEach((m, i) => { if (mm[sl.id][m]) pts[ids[k++ % ids.length]] += pool.points[sl.round][i]; });
    const dollars = ids.map(id => pts[id] * pool.pot / s.total);
    assert.ok(Math.abs(dollars.reduce((a, b) => a + b, 0) - pool.pot) < 1e-6, 'sums to the pot');
    // The old rule (÷ 3,140 always) would leave money unassigned.
    assert.ok(ids.reduce((a, id) => a + pts[id] * pool.pot / 3140, 0) < pool.pot - 1);
  });
  const row = (id, points, champ = 0, semi = 0, finalWins = 0) => ({ id, points, champ, semi, finalWins });
  const rank = rows => { const key = r => [r.points, r.champ, r.semi, r.finalWins]; const cmp = (a, b) => { const ka = key(a), kb = key(b); for (let i = 0; i < 4; i++) if (ka[i] !== kb[i]) return kb[i] - ka[i]; return 0; }; rows.sort(cmp); rows.forEach((r, i) => { r.rank = i && cmp(rows[i - 1], r) === 0 ? rows[i - 1].rank : i + 1; }); return rows; };
  await t('champions: outright leader', () => {
    assert.deepStrictEqual(C.champions(rank([row('A', 300), row('B', 250)])), { ids: ['A'], points: 300, tiebreak: null });
  });
  await t('champions: a points tie broken by title-game points names one winner and the tiebreak', () => {
    assert.deepStrictEqual(C.champions(rank([row('A', 300, 0), row('B', 300, 30)])), { ids: ['B'], points: 300, tiebreak: 'title-game winnings' });
    assert.strictEqual(C.champions(rank([row('A', 300, 30, 0), row('B', 300, 30, 20)])).tiebreak, 'semifinal winnings');
  });
  await t('champions: a true tie after every tiebreak names both (co-champions)', () => {
    const c = C.champions(rank([row('A', 300, 30, 20, 2), row('B', 300, 30, 20, 2), row('C', 200)]));
    assert.deepStrictEqual([c.ids.sort(), c.tiebreak], [['A', 'B'], null]);
    assert.deepStrictEqual(C.champions(rank([row('A', 0), row('B', 0)])).ids, [], 'no points yet: no champion');
  });

  console.log(`\n${n} tests passed`);
})().catch(e => { console.error('FAIL:', e.message); process.exit(1); });
