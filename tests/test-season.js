// node tests/test-season.js : season regression. Re-derives every locked payout from the archived ESPN scoreboards
// (tests/fixtures/season/, copied from the feed branch) using only the site's own code: the draw from pool.json,
// event matching, parsing, digits and payouts. results.json is NOT used as an input; it is what the output must equal.
// lock_results.py --write --feed <feed> adds each newly locked game's scoreboard and expected winners automatically.
const fs = require('fs'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const C = new Function('module', html.match(/\/\/ ==CORE==[\s\S]*?\/\/ ==END CORE==/)[0] + '\nreturn SquaresCore;')({});
const read = f => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
const pool = read('pool.json'), bracket = read('bracket.json'), results = read('results.json');

// Expected winners by display name, one entry per locked game (tests/fixtures/season/expected.json). The morning task's
// lock step adds each newly locked game there with its scoreboard (Release 5.6), so this covers every game played.
const EXPECTED = Object.fromEntries(Object.entries(read('tests/fixtures/season/expected.json')).filter(([k]) => k !== '_note'));

(async () => {
  const events = [];
  for (const f of fs.readdirSync(path.join(__dirname, 'fixtures/season')).filter(f => f.startsWith('scoreboard-')).sort()) events.push(...read(`tests/fixtures/season/${f}`).events);
  const name = Object.fromEntries(pool.players.map(p => [p.id, p.name]));
  const { owners } = await C.assignSquares(pool.draw.randomness, pool.players.map(p => p.id));
  const counts = {}; owners.forEach(o => { counts[o] = (counts[o] || 0) + 1; });
  assert.strictEqual(Object.keys(counts).length, 25, '25 players own squares');
  assert.ok(Object.values(counts).every(n => n === 4), 'every player owns 4 squares');

  let checked = 0;
  for (const [slotId, want] of Object.entries(EXPECTED)) {
    const s = bracket.slots.find(x => x.id === slotId);
    const tm = [s.rows, s.cols].map(n => String(n || '').replace(/^\d+\s+/, '')).map(n => ({ name: n, abbr: (bracket.teams[n] || {}).abbr, espn_id: (bracket.teams[n] || {}).espn_id }));
    const m = C.matchEvent(events, s.espn_event_id, tm, `${s.date}T12:00:00-05:00`);
    assert.ok(m, `${slotId}: ESPN event found`);
    const parsed = C.parseEvent(m.ev, m.rowsId);
    assert.deepStrictEqual(parsed.warnings, [], `${slotId}: no parser warnings`);
    const moments = C.resolveMoments(slotId, { results: {}, overrides: [], parsed }); // ESPN only, results.json ignored
    const digits = await C.drawDigits(pool.draw.randomness, slotId);
    const pays = C.payoutsForGame({ slotId, round: s.round, digits, owners, moments, points: pool.points[s.round] });
    assert.strictEqual(pays.length, 4, `${slotId}: four payouts`);
    for (const p of pays) {
      assert.deepStrictEqual([p.rows, p.cols], results[slotId].moments[p.moment], `${slotId} ${p.moment}: score equals the locked result`);
      assert.strictEqual(name[p.owner], want[p.moment], `${slotId} ${p.moment}: winner`);
      checked++;
    }
  }
  const all = Object.keys(results).filter(k => k !== '_note');
  assert.deepStrictEqual(all.sort(), Object.keys(EXPECTED).sort(), 'every locked game in results.json has a fixture and expected winners here');
  console.log(`ok - ${checked} locked payouts re-derived from archived ESPN scoreboards`);
})().catch(e => { console.error(e); process.exit(1); });
