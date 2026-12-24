// node tests/test-odds.js : live-odds plumbing (state from the scoreboard, cell mapping, determinism, sanity).
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const O = new Function('module', html.match(/\/\/ ==ODDS==[\s\S]*?\/\/ ==END ODDS==/)[0] + '\nreturn SquaresOdds;')({});
const T = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'odds-tables.json'), 'utf8'));
const ev = (sit, period = 2, clock = '0:40', name = 'STATUS_IN_PROGRESS', state = 'in') => ({ id: '1', status: { period, displayClock: clock, type: { name, state } },
  competitions: [{ competitors: [{ homeAway: 'home', score: '14', team: { id: '61', abbreviation: 'UGA' } }, { homeAway: 'away', score: '10', team: { id: '251', abbreviation: 'TEX' } }], situation: sit }] });
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok -', name); };

t('state from scoreboard: clock, score, possession, field position from possessionText', () => {
  const s = O.stateFromScoreboard(ev({ possession: '61', down: 1, distance: 10, possessionText: 'TEX 30' }), '61');
  assert.deepStrictEqual(s, { T: 1760, hs: 14, as: 10, off: 1, down: 1, dist: 10, ytg: 30, recv2: -1 });
  assert.strictEqual(O.stateFromScoreboard(ev({ possession: '61', down: 2, distance: 4, possessionText: 'UGA 30' }), '61').ytg, 70);
  const flip = O.stateFromScoreboard(ev({ possession: '61', down: 1, distance: 10, possessionText: 'TEX 30' }), '251');
  assert.deepStrictEqual([flip.hs, flip.as, flip.off, flip.ytg], [10, 14, 0, 30], 'rows team = Texas');
  assert.strictEqual(O.stateFromScoreboard(ev({ possession: '61', down: 1, distance: 10, possessionText: '50' }), '61').ytg, 50);
});
t('halftime / end of quarter / pre-game states', () => {
  assert.strictEqual(O.stateFromScoreboard(ev({}, 2, '0:00', 'STATUS_HALFTIME'), '61').T, 1800);
  assert.strictEqual(O.stateFromScoreboard(ev({}, 3, '0:00', 'STATUS_END_PERIOD'), '61').T, 2700);
  assert.strictEqual(O.stateFromScoreboard(ev({}, 1, '15:00', 'STATUS_SCHEDULED', 'pre'), '61').T, 0);
  assert.strictEqual(O.stateFromScoreboard(ev({}), '61').off, -1, 'no possession known');
});
t('probabilities sum to 1, deterministic, cell mapping follows the drawn digits', () => {
  const s = O.stateFromScoreboard(ev({ possession: '61', down: 1, distance: 10, possessionText: 'TEX 30' }), '61');
  const p = O.predict(T, s, 'HALF', 3000), q = O.predict(T, s, 'HALF', 3000);
  assert.deepStrictEqual(p, q);
  assert.ok(Math.abs(p.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  const d = { rows: [4, 0, 1, 2, 3, 5, 6, 7, 8, 9], cols: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9] };
  const c = O.cellOdds(p, d);
  assert.strictEqual(c[1], p[40], 'A2 = rows digit 4, cols digit 0');
});
t('sanity: 40 seconds before halftime, ball at the 30, 14-10', () => {
  const s = O.stateFromScoreboard(ev({ possession: '61', down: 1, distance: 10, possessionText: 'TEX 30' }), '61');
  const p = O.predict(T, s, 'HALF', 3000);
  const keep = p[40], fg = p[70], td = p[10];
  assert.ok(keep > 0.2 && fg > 0.15 && td > 0.15, `no score ${keep}, FG ${fg}, TD ${td}`);
  assert.ok(keep + fg + td > 0.75);
  const away = O.predict(T, { ...s, ytg: 85 }, 'HALF', 3000);
  assert.ok(away[40] > keep, 'deep in own territory: no-score more likely');
});
t('betting line -> strength bins from the rows team view; timeouts mapped; live line beats fallback', () => {
  const e = ev({ possession: '61', down: 1, distance: 10, possessionText: 'TEX 30', homeTimeouts: 2, awayTimeouts: 1 });
  e.competitions[0].odds = [{ details: 'UGA -7.5', overUnder: 50.5 }];
  const a = O.stateFromScoreboard(e, '61');            // rows = UGA (home): 29 implied -> bin 2; TEX 21.5 -> bin 1
  assert.deepStrictEqual([a.sb, a.to], [[O.sbBin(21.5), O.sbBin(29)], [1, 2]]);
  const b = O.stateFromScoreboard(e, '251');           // rows = TEX
  assert.deepStrictEqual([b.sb, b.to], [[O.sbBin(29), O.sbBin(21.5)], [2, 1]]);
  const noLive = ev({ possession: '61', down: 1, distance: 10, possessionText: 'TEX 30' });
  assert.deepStrictEqual(O.stateFromScoreboard(noLive, '61', { line: { line: 'TEX -3', ou: 47 } }).sb, [O.sbBin(25), O.sbBin(22)]);
  assert.strictEqual(O.stateFromScoreboard(noLive, '61').sb, undefined, 'no line anywhere: no strength');
  const pre = ev({}, 1, '15:00', 'STATUS_SCHEDULED', 'pre'); pre.competitions[0].odds = [{ details: 'UGA -7.5', overUnder: 50.5 }];
  assert.ok(O.stateFromScoreboard(pre, '61').sb, 'pre-game state carries the line too');
});
t('line is ignored in the last 2 minutes of a half (graded: it hurt there)', () => {
  const s = O.stateFromScoreboard(ev({ possession: '61', down: 1, distance: 10, possessionText: 'TEX 30' }), '61');
  assert.deepStrictEqual(O.predict(T, { ...s, sb: [4, 0] }, 'HALF', 500), O.predict(T, { ...s, sb: null }, 'HALF', 500));
});
t('timeline from play-by-play: rows orientation, scores, timeouts, windows per quarter', () => {
  const P = (id, per, clock, h, a, end, extra = {}) => ({ id, period: { number: per }, clock: { displayValue: clock }, homeScore: h, awayScore: a, end, text: 'play ' + id, ...extra });
  const sum = { header: { competitions: [{ status: { type: { completed: false } }, competitors: [{ homeAway: 'home', team: { id: '61', abbreviation: 'UGA' } }, { homeAway: 'away', team: { id: '251', abbreviation: 'TEX' } }] }] },
    pickcenter: [{ details: 'UGA -7.5', overUnder: 50.5 }],
    drives: { previous: [{ plays: [P('1', 1, '15:00', 0, 0, { team: { id: '61' }, down: 1, distance: 10, yardsToEndzone: 75 }), P('2', 1, '9:00', 7, 0, { team: { id: '251' }, down: 0, yardsToEndzone: 75 })] }],
      current: { plays: [P('3', 2, '14:20', 7, 0, { team: { id: '251' }, down: 2, distance: 6, yardsToEndzone: 60 }), P('4', 2, '1:50', 7, 0, { team: { id: '251' } }, { type: { id: '21' }, start: { team: { id: '61' } } }), P('4', 2, '1:50', 7, 0, {})] } } };
  const a = O.timelineFromSummary(sum, true);
  assert.strictEqual(a.plays.length, 4, 'duplicate play ids dropped');
  assert.deepStrictEqual([a.plays[1].st.hs, a.plays[1].st.as, a.plays[1].score], [7, 0, { side: 'rows', pts: 7 }]);
  assert.deepStrictEqual([a.plays[0].st.off, a.plays[2].st.off], [1, 0]);
  assert.deepStrictEqual(a.plays[3].st.to, [3, 2], 'UGA (rows) used one first-half timeout');
  assert.deepStrictEqual([a.plays[3].st.off, a.plays[3].st.down, a.plays[3].st.ytg], [0, 2, 60], 'timeout keeps the last situation');
  assert.deepStrictEqual(a.sb, [O.sbBin(21.5), O.sbBin(29)]);
  const b = O.timelineFromSummary(sum, false);  // rows = Texas
  assert.deepStrictEqual([b.plays[1].st.hs, b.plays[1].st.as, b.plays[1].score.side, b.plays[0].st.off, b.plays[3].st.to[0]], [0, 7, 'cols', 0, 2]);
  const q1 = O.windowPoints(a, 'Q1');
  assert.strictEqual(q1[0].play.kickoff, true);
  assert.deepStrictEqual(q1.map(p => p.T), [0, 0, 360, 900], 'kickoff, two plays, then the end of Q1 (Q2 has started)');
  assert.ok(q1[q1.length - 1].done);
  const pr = O.predict(T, q1[q1.length - 1].st, 'Q1', 300);
  assert.strictEqual(pr[70], 1, 'quarter over: its score is certain');
  const half = O.windowPoints(a, 'HALF');
  assert.deepStrictEqual([half[0].T, half[0].st.hs, half.length, !!half[half.length - 1].done], [900, 7, 3, false]);
  assert.deepStrictEqual(O.windowPoints(a, 'Q3'), [], 'Q3 not started');
});
t('timeline ignores a score that flickers for one play (ESPN glitch)', () => {
  const P = (id, clock, h) => ({ id, period: { number: 1 }, clock: { displayValue: clock }, homeScore: h, awayScore: 0, end: {} });
  const sum = { header: { competitions: [{ competitors: [{ homeAway: 'home', team: { id: '1', abbreviation: 'A' } }, { homeAway: 'away', team: { id: '2', abbreviation: 'B' } }] }] },
    drives: { previous: [{ plays: [P('1', '15:00', 0), P('2', '9:00', 3), P('3', '8:30', 0), P('4', '8:00', 0), P('5', '3:00', 3), P('6', '2:50', 3), P('7', '2:40', undefined), P('7b', '2:00', 0), P('8', '1:00', 10)] }] } };
  const tl = O.timelineFromSummary(sum, true);
  assert.deepStrictEqual(tl.plays.map(p => p.st.hs), [0, 0, 0, 0, 3, 3, 3, 3, 10]);
  assert.deepStrictEqual(tl.plays.filter(p => p.score).map(p => p.score.pts), [3, 7], 'one field goal, one touchdown; the blip is gone');
});
t('touchdown waiting for its try: counts the kick, other team gets the ball', () => {
  const td = { text: '(11:40) #6 B.Luter rush middle for 57 yards gain to the TEX00 TOUCHDOWN, clock 11:30', scoreValue: 6, team: { id: '61' } };
  const done = { ...td, text: td.text + ', 1ST DOWN #95 D.Jones kick attempt good (H: #98, LS: #55)', scoreValue: 7 };
  const e = ev({ possession: '61', down: 0, distance: 0, possessionText: 'TEX 3', lastPlay: td }, 1, '11:30');
  e.competitions[0].competitors[0].score = '20';  // UGA 20 (just scored 6), TEX 10
  const s = O.stateFromScoreboard(e, '61');
  assert.deepStrictEqual([s.pat, s.off, s.ytg], [1, 0, 75]);
  const e2 = ev({ possession: '61', possessionText: 'TEX 35', lastPlay: done }, 1, '11:30'); e2.competitions[0].competitors[0].score = '21';
  assert.strictEqual(O.stateFromScoreboard(e2, '61').pat, undefined, 'kick already in');
  // End of Q1 right after the TD: 20-10 should almost never be the Q1 score; 21-10 usually is.
  const q = O.predict(T, { ...s, T: 900 - 1 }, 'Q1', 3000);
  assert.ok(q[1 * 10 + 0] > 0.85 && q[0 * 10 + 0] < 0.1, `21-10 ${q[10]}, 20-10 ${q[0]}`);
  const pick6 = { text: 'J.Doe pass intercepted by #2 K.Smith at the UGA40, returned 40 yards for a TOUCHDOWN', team: { id: '61' } };
  const e3 = ev({ possession: '251', lastPlay: pick6 }, 2, '9:00'); const s3 = O.stateFromScoreboard(e3, '61');
  assert.deepStrictEqual([s3.pat, s3.off], [0, 1], 'interception return: Texas scored');
});
t('timeline: after a score the other team receives; safety vs 2-pt try; clock never runs backwards', () => {
  const P = (id, clock, h, a, end) => ({ id, period: { number: 4 }, clock: { displayValue: clock }, homeScore: h, awayScore: a, end });
  const mk = plays => O.timelineFromSummary({ header: { competitions: [{ competitors: [{ homeAway: 'home', team: { id: '1', abbreviation: 'A' } }, { homeAway: 'away', team: { id: '2', abbreviation: 'B' } }] }] }, drives: { previous: [{ plays }] } }, true);
  const a = mk([P('1', '5:00', 0, 0, { team: { id: '1' }, down: 1, distance: 10, yardsToEndzone: 20 }), P('2', '4:40', 3, 0, { team: { id: '1' }, down: -1, yardsToEndzone: 65 }),
    P('3', '3:00', 3, 0, { team: { id: '2' }, down: 1, distance: 10, yardsToEndzone: 95 }), P('4', '3:05', 5, 0, { team: { id: '2' }, down: 0, yardsToEndzone: 80 })]);
  assert.strictEqual(a.plays[1].st.off, 0, 'rows field goal: cols receive');
  assert.strictEqual(a.plays[3].st.off, 1, 'rows safety (cols had the ball): rows receive the free kick');
  assert.strictEqual(a.plays[3].T, a.plays[2].T, 'a play listed out of clock order does not move time backwards');
  const b = mk([P('1', '2:00', 6, 0, { team: { id: '1' }, down: 1, distance: 3, yardsToEndzone: 3 }), P('2', '1:58', 8, 0, { team: { id: '1' }, down: 0, yardsToEndzone: 65 })]);
  assert.strictEqual(b.plays[1].st.off, 0, 'rows 2-pt try (rows had the ball): cols receive');
});
t('timeline: late-posted NO PLAY after a field goal; kickoff spot from the next play', () => {
  const P = (id, clock, h, a, start, end, text = '') => ({ id, period: { number: 2 }, clock: { displayValue: clock }, homeScore: h, awayScore: a, start, end, text });
  const mk = plays => O.timelineFromSummary({ header: { competitions: [{ competitors: [{ homeAway: 'home', team: { id: '1', abbreviation: 'A' } }, { homeAway: 'away', team: { id: '2', abbreviation: 'B' } }] }] }, drives: { previous: [{ plays }] } }, true);
  const a = mk([
    P('1', '2:14', 14, 14, { team: { id: '1' }, down: 2 }, { team: { id: '1' }, down: 3, distance: 5, yardsToEndzone: 23 }),
    P('2', '1:12', 17, 14, { team: { id: '1' }, down: 3 }, { team: { id: '1' }, down: -1, yardsToEndzone: 65 }, 'field goal GOOD'),
    P('3', '1:12', 17, 14, { team: { id: '1' }, down: 4 }, { team: { id: '1' }, down: 4, distance: 28, yardsToEndzone: 28 }, 'PENALTY False Start 5 yards. NO PLAY'),
    P('4', '1:03', 17, 14, { team: { id: '1' }, down: 0 }, { team: { id: '2' }, down: -1, yardsToEndzone: 30 }, 'kickoff 64 yards, fumble, recovered by B at B30'),
    P('5', '0:57', 17, 14, { team: { id: '2' }, down: 1, yardsToEndzone: 70 }, { team: { id: '2' }, down: 2, distance: 6, yardsToEndzone: 66 })]);
  assert.deepStrictEqual([a.plays[2].st.off, a.plays[2].st.ytg], [0, 75], 'penalty before the FG does not hand the ball back to the kicker');
  assert.deepStrictEqual([a.plays[3].st.off, a.plays[3].st.ytg, a.plays[3].st.down], [0, 70, 0], 'kickoff: receiver at its own 30 (70 to go)');
});
t('timeline: duplicate re-listed plays dropped; quarter end uses official linescores and flags a dropped score', () => {
  const P = (id, per, clock, h, a, text) => ({ id, period: { number: per }, clock: { displayValue: clock }, homeScore: h, awayScore: a, text, end: { team: { id: '1' }, down: 1, distance: 10, yardsToEndzone: 50 } });
  const hdr = { competitions: [{ competitors: [{ homeAway: 'home', team: { id: '1', abbreviation: 'A' }, linescores: [{ value: 7 }, { value: 10 }] }, { homeAway: 'away', team: { id: '2', abbreviation: 'B' }, linescores: [{ value: 7 }, { value: 10 }] }] }] };
  hdr.competitions[0].status = { period: 2, type: { name: 'STATUS_HALFTIME' } };
  const plays = [P('1', 2, '1:03', 14, 14, 'kickoff'), P('2', 2, '0:57', 14, 14, 'rush'), P('3', 2, '0:03', 14, 17, 'FG good'), P('9', 2, '1:03', 14, 14, 'kickoff'), P('10', 2, '0:57', 14, 14, 'rush')];
  const tl = O.timelineFromSummary({ header: hdr, drives: { previous: [{ plays }] } }, true);
  assert.strictEqual(tl.plays.length, 3, 're-listed plays dropped');
  assert.ok(tl.mismatch[2], 'home FG missing from play-by-play is flagged');
  const end = O.windowPoints(tl, 'HALF', false).pop();
  assert.deepStrictEqual([end.done, end.st.hs, end.st.as], [true, 17, 17], 'half ends at the official 17-17');
});
t('timeline: drops an early "End of Half" and a stray far-out-of-place play', () => {
  const P = (id, clock, text) => ({ id, period: { number: 2 }, clock: { displayValue: clock }, homeScore: 0, awayScore: 0, text, end: { team: { id: '1' }, down: 1, distance: 10, yardsToEndzone: 50 } });
  const tl = O.timelineFromSummary({ header: { competitions: [{ competitors: [{ homeAway: 'home', team: { id: '1', abbreviation: 'A' } }, { homeAway: 'away', team: { id: '2', abbreviation: 'B' } }] }] }, drives: { previous: [{ plays: [
    P('1', '1:30', 'run'), P('2', '0:03', 'stray run'), P('3', '1:12', 'FG'), P('4', '0:00', 'End of Half.'), P('5', '1:03', 'kickoff'), P('6', '0:38', 'pass'), P('7', '0:00', 'End of Half')] }] } }, true);
  assert.deepStrictEqual(tl.plays.map(p => p.id), ['1', '3', '5', '6', '7']);
});
t('few seconds left after a score: the half almost always just ends', () => {
  const q = O.predict(T, { T: 1797, hs: 17, as: 17, off: 0, down: 0, dist: 10, ytg: 75, recv2: 1, kick: true }, 'HALF', 3000);
  assert.ok(q[77] > 0.97, `17-17 holds: ${q[77]}`);
});
t('late 4th quarter TD: try follows the two-point chart', () => {
  // Rows down 8, score a TD with 3 s left (20-22): chart says go for two. No kicks; about 45% make it (then overtime).
  const q = O.predict(T, { T: 3597, hs: 20, as: 22, off: 0, down: 0, dist: 10, ytg: 75, recv2: -1, pat: 1, kick: true }, 'FINAL', 4000);
  assert.ok(q[12] < 0.02, `no kick to 21-22: ${q[12]}`);
  assert.ok(Math.abs(q[2] - 0.55) < 0.05, `failed try stays 20-22 ~55%: ${q[2]}`);
  // Rows down 3, TD to lead by 3 (24-21): kick, ~96%.
  const k = O.predict(T, { T: 3597, hs: 24, as: 21, off: 0, down: 0, dist: 10, ytg: 75, recv2: -1, pat: 1, kick: true }, 'FINAL', 4000);
  assert.ok(k[51] > 0.9, `25-21 after the kick: ${k[51]}`);
});
t('field position when possessionText uses another team code (live BUFF @ UNT, Dec 15: "BUF 37", yardLine 63)', () => {
  const g = sit => ({ id: '1', status: { period: 2, displayClock: '5:00', type: { name: 'STATUS_IN_PROGRESS', state: 'in' } },
    competitions: [{ competitors: [{ homeAway: 'home', score: '7', team: { id: '249', abbreviation: 'UNT' } }, { homeAway: 'away', score: '3', team: { id: '2084', abbreviation: 'BUFF' } }], situation: sit }] });
  assert.strictEqual(O.stateFromScoreboard(g({ possession: '2084', down: 3, distance: 9, possessionText: 'BUF 37', yardLine: 63 }), '249').ytg, 63, 'Buffalo at its own 37');
  assert.strictEqual(O.stateFromScoreboard(g({ possession: '2084', down: 1, distance: 10, possessionText: 'UNT 20', yardLine: 20 }), '249').ytg, 20, 'Buffalo at the UNT 20');
  assert.strictEqual(O.stateFromScoreboard(g({ possession: '249', down: 1, distance: 10, possessionText: 'BUF 20', yardLine: 80 }), '249').ytg, 20, 'UNT at the BUF 20');
  assert.strictEqual(O.stateFromScoreboard(g({ possession: '249', down: 2, distance: 10, possessionText: 'UNT 37', yardLine: 37 }), '249').ytg, 63, 'UNT at its own 37');
  assert.strictEqual(O.stateFromScoreboard(g({ possession: '2084', down: 2, distance: 5, possessionText: 'ZZZ 30', yardLine: 70 }), '249').ytg, 70, 'unknown code: yardLine from the home goal line');
});
t('clock: numeric status.clock wins; "40.0" display format still parses', () => {
  const e = ev({}, 2, '40.0'); assert.strictEqual(O.stateFromScoreboard(e, '61').T, 1800 - 40);
  const f = ev({}, 2, '8:36'); f.status.clock = 516; assert.strictEqual(O.stateFromScoreboard(f, '61').T, 900 + 900 - 516);
});
t('possession held through a timeout (ESPN drops the team), but not across a score, the half or 2+ minutes', () => {
  const prev = O.stateFromScoreboard(ev({ possession: '61', down: 3, distance: 4, possessionText: 'TEX 30' }, 2, '1:10'), '61');
  const held = O.stateFromScoreboard(ev({}, 2, '1:10'), '61', { prev });
  assert.deepStrictEqual([held.off, held.down, held.dist, held.ytg, held.held], [1, 3, 4, 30, true]);
  assert.strictEqual(O.stateFromScoreboard(ev({}, 2, '0:00', 'STATUS_HALFTIME'), '61', { prev }).off, -1, 'halftime');
  assert.strictEqual(O.stateFromScoreboard(ev({}, 2, '0:30'), '61', { prev: { ...prev, T: prev.T - 200 } }).off, -1, 'stale');
  assert.strictEqual(O.stateFromScoreboard(ev({}, 2, '1:10'), '61', { prev: { ...prev, hs: 7 } }).off, -1, 'score changed');
  assert.strictEqual(O.stateFromScoreboard(ev({}, 2, '1:10'), '61').off, -1, 'nothing to hold');
});
t('team strength from the numeric spread when the line text uses another abbreviation (AF -7.5 for AFA)', () => {
  const o = { details: 'AF -7.5', spread: -7.5, overUnder: 53.5, homeTeamOdds: { favorite: true }, awayTeamOdds: { favorite: false } };
  assert.deepStrictEqual(O.impliedOdds(o, true), [30.5, 23]);
  assert.deepStrictEqual(O.impliedOdds(o, false), [23, 30.5]);
  assert.deepStrictEqual(O.impliedOdds({ spread: 3, overUnder: 65.5, homeTeamOdds: { favorite: false }, awayTeamOdds: { favorite: true } }, true), [31.25, 34.25]);
  assert.strictEqual(O.impliedOdds({ details: 'X -3' }, true), null);
});
t('overtime with a lead never reads as a certain final (Dec 17 audit)', () => {
  const st = (T, hs, as, off = 0) => ({ T, hs, as, off, down: 1, dist: 10, ytg: 25, recv2: -1 });
  assert.ok(O.otAhead(st(3600, 27, 24)) && !O.otAhead(st(3600, 24, 24)) && !O.otAhead(st(3500, 27, 24)));
  const tl = { sb: null, final: false, plays: [
    { per: 4, T: 3590, st: st(3590, 24, 24) },
    { per: 5, T: 3600, st: st(3600, 24, 24) },     // OT starts tied: kept (the OT table handles it)
    { per: 5, T: 3600, st: st(3600, 27, 24) },     // leader kicked a FG, other team's ball: left out
    { per: 5, T: 3600, st: st(3600, 27, 24, 1) }] };
  const pts = O.windowPoints(tl, 'FINAL', false);
  assert.ok(pts.every(p => !O.otAhead(p.st)), 'no OT-with-a-lead points');
  assert.strictEqual(pts.filter(p => p.play && p.play.per === 5).length, 1, 'the tied OT play stays');
  for (const p of pts) assert.ok(Math.max(...O.predict(T, p.st, 'FINAL', 800)) < 0.99, 'no point says 100% before the end');
  const done = O.windowPoints({ ...tl, final: true }, 'FINAL', true);
  const end = done[done.length - 1];
  assert.ok(end.done, 'a finished game still ends on its final point');
  assert.deepStrictEqual([end.st.hs, end.st.as], [27, 24], 'and that point has the real OT final score');
});
// ---------- Release 3.1 / 3.3 (Dec 17) ----------
t('pregame: one number, seed independent of n, cached, matches predict with the same seed key', () => {
  const a = O.pregame(T, [3, 3], 'Q3'), b = O.pregame(T, [3, 3], 'Q3');
  assert.strictEqual(a, b, 'cached');
  const c = O.predict(T, { T: 0, hs: 0, as: 0, off: -1, down: 0, dist: 10, ytg: 75, recv2: -1, sb: [3, 3] }, 'Q3', O.PRE_N, O.PRE_V);
  assert.ok(a.every((v, i) => v === c[i]), 'same as predict(PRE_N, PRE_V)');
  assert.notDeepStrictEqual(O.pregame(T, [1, 3], 'Q3'), a, 'different bins, different numbers');
  assert.ok(Math.abs(a.reduce((x, y) => x + y, 0) - 1) < 1e-9);
});
t('pregameSb: spread + total, else line text, else pickcenter; same as the scoreboard state', () => {
  const e = (odds, home = '61') => ({ competitions: [{ odds: odds ? [odds] : [], competitors: [{ homeAway: 'home', team: { id: home, abbreviation: 'UGA' } }, { homeAway: 'away', team: { id: '251', abbreviation: 'TEX' } }] }] });
  const L = O.pregameSb(e({ spread: -7, overUnder: 50, details: 'UGA -7' }), '61');
  assert.deepStrictEqual(L.imp, [28.5, 21.5]); assert.deepStrictEqual(L.sb, [O.sbBin(21.5), O.sbBin(28.5)]);
  assert.deepStrictEqual(O.pregameSb(e({ details: 'UGA -7', overUnder: 50 }), '61').imp, [28.5, 21.5], 'line text');
  assert.strictEqual(O.pregameSb(e(null), '61'), null);
  assert.deepStrictEqual(O.pregameSb(e(null), '61', null, { spread: -7, overUnder: 50 }).imp, [28.5, 21.5], 'pickcenter');
  const pre = { ...e({ spread: -7, overUnder: 50 }), id: '1', status: { period: 0, displayClock: '0:00', type: { name: 'STATUS_SCHEDULED', state: 'pre' } } };
  assert.deepStrictEqual(O.stateFromScoreboard(pre, '61').sb, L.sb, 'scoreboard state uses the same rule');
});
const snapSt = (left, down, dist, ytg, to, lead = 3) => ({ T: 3600 - left, hs: 20 + lead, as: 20, off: 1, down, dist, ytg, recv2: 0, to });
const pNow = (s) => O.predict(T, s, 'FINAL', 2000)[(s.hs % 10) * 10 + s.as % 10];
t('victory formation: 1st & 10, 25 s, defense out of timeouts -> kneels it out (100%)', () => {
  assert.strictEqual(pNow(snapSt(25, 1, 10, 60, [0, 0])), 1);
});
t('victory formation: 4th & 10 at own 5 with 25 s left -> no kneel (below 100%)', () => {
  assert.ok(pNow(snapSt(25, 4, 10, 95, [0, 0])) < 0.99);
});
t('victory formation: 2nd down, 25 s, defense has 3 timeouts -> can\'t run it out (below 100%)', () => {
  assert.ok(pNow(snapSt(25, 2, 10, 60, [3, 3])) < 0.99);
  assert.strictEqual(pNow(snapSt(25, 2, 10, 60, [0, 3])), 1, 'same spot, defense (away, to[0]) out of timeouts: kneel');
});
t('a timeout keeps the clock stopped (B03: timeout at 0:03, FG stamped 0:00 -> half not over)', () => {
  const zlib = require('zlib'), f = path.join(__dirname, 'fixtures', 'b03-end-of-half.json');
  const sum = JSON.parse(fs.readFileSync(f, 'utf8'));
  const tl = O.timelineFromSummary(sum, sum.header.competitions[0].competitors.find(c => c.homeAway === 'home').homeAway === 'home');
  const to = tl.plays.find(p => /^Timeout/.test(p.text) && p.per === 2 && p.clock === '0:03');
  assert.ok(to, 'fixture has the 0:03 timeout');
  assert.strictEqual(to.st.T, 1797, 'state after the timeout is still 0:03');
  const p = O.predict(T, to.st, 'HALF', 1200)[(to.st.hs % 10) * 10 + to.st.as % 10];
  assert.ok(p < 0.95, `14-0 at the half with a 45-yard try coming should be well under 100%, got ${p}`);
});
t('catchUp: a scoreboard still on 4th down after the punt takes the newest play (WMU-TXST, Dec 21)', () => {
  const st = (off, down, dist, ytg) => ({ T: 2039, hs: 37, as: 10, off, down, dist, ytg }), tl = { plays: [{ per: 3, st: st(1, 3, 13, 35) }, { per: 3, st: st(1, 4, 13, 35) }, { per: 3, st: st(0, 1, 10, 96) }] };
  const now = tl.plays[2].st;
  assert.deepStrictEqual(O.catchUp(st(1, 4, 13, 35), tl), now, 'old situation');
  assert.deepStrictEqual(O.catchUp(st(1, 4, 13, 20), tl), now, 'old down, new spot');
  for (const ok of [now, st(0, 2, 6, 92)]) assert.deepStrictEqual(O.catchUp(ok, tl), ok, 'right or newer: untouched');
  const later = { ...st(1, 4, 13, 35), T: 2100 }; assert.deepStrictEqual(O.catchUp(later, tl), later, 'play-by-play is the stale one: untouched');
});
t('a real score ESPN forgot on later plays is kept when the official quarter score has it (B11, Dec 23)', () => {
  const mk = (q1, fg = {}) => { const P = (id, clock, h, text, x = {}) => ({ id, period: { number: x.per || 1 }, clock: { displayValue: clock }, text, awayScore: 7, homeScore: h, scoringPlay: false, type: { text: 'Rush' }, end: { team: { id: '2' }, down: 1, distance: 10, yardsToEndzone: 75 }, ...x });
    return O.timelineFromSummary({ header: { competitions: [{ status: { period: 2, type: { name: 'STATUS_IN_PROGRESS' } }, competitors: [
      { homeAway: 'home', team: { id: '1', abbreviation: 'A' }, linescores: [{ displayValue: String(q1) }, { displayValue: '0' }] }, { homeAway: 'away', team: { id: '2', abbreviation: 'B' }, linescores: [{ displayValue: '7' }, { displayValue: '0' }] }] }] },
      drives: { previous: [{ plays: [P('1', '1:56', 0, 'pass incomplete'), P('2', '1:52', 3, 'field goal GOOD', { scoringPlay: true, type: { text: 'Field Goal Good' }, end: {}, ...fg }), P('3', '1:52', 0, 'kickoff', { type: { text: 'Kickoff' } }), P('4', '1:13', 0, 'rush'), P('5', '14:51', q1, 'rush', { per: 2 })] }] } }, true); };
  const ok = mk(3); assert.deepStrictEqual(ok.plays.map(p => p.st.hs), [0, 3, 3, 3, 3]); assert.deepStrictEqual(ok.mismatch, {});
  assert.deepStrictEqual(ok.plays[1].score, { side: 'rows', pts: 3 });
  assert.deepStrictEqual(mk(0).plays.map(p => p.st.hs), [0, 0, 0, 0, 0], 'official score without it: still not real');
  const no = mk(3, { scoringPlay: false }); assert.deepStrictEqual(no.plays.map(p => p.st.hs), [0, 0, 0, 0, 3]); assert.ok(no.mismatch[1], 'nothing explains the gap: still flagged');
});
t('the forecast split by what scores next adds up to the forecast itself (Dec 24)', () => {
  const T2 = require('../data/odds-tables.json');
  for (const st of [{ T: 3600 - 134, hs: 24, as: 14, off: 0, down: 3, dist: 8, ytg: 34, recv2: 1 }, { T: 1800 - 100, hs: 7, as: 3, off: 1, down: 1, dist: 10, ytg: 60, recv2: 0, sb: [3, 2] }, { T: 900 - 20, hs: 0, as: 0, off: 1, down: 4, dist: 2, ytg: 20, recv2: 0 }]) {
    const m = st.T < 900 ? 'Q1' : st.T < 1800 ? 'HALF' : 'FINAL', a = O.predict(T2, st, m, 3000), b = O.predictRoutes(T2, st, m, 3000);
    assert.ok(a.every((v, i) => Math.abs(v - b.cells[i]) < 1e-12), 'same chances as predict()');
    const sum = Object.values(b.routes).reduce((x, r) => x + r.p, 0); assert.ok(Math.abs(sum - 1) < 1e-9, 'routes cover every run');
    const back = new Array(100).fill(0); for (const r of Object.values(b.routes)) r.cells.forEach((v, i) => { back[i] += v; });
    assert.ok(back.every((v, i) => Math.abs(v - a[i]) < 1e-9), 'each cell is the sum of its routes');
    assert.ok(b.routes.none && b.routes.none.cells[(st.hs % 10) * 10 + st.as % 10] === b.routes.none.p, 'no score: the square stays where it is');
  }
});
console.log(`\n${n} odds tests passed`);
