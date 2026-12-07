// Replay a recording (from ?record=1, or a synthetic one) through the payout code, snapshot by snapshot.
// Prints when each payout moment first locks and the score it locked at, and fails if a locked
// moment ever changes later in the recording (the "period scores changed afterward" check).
//
//   node tests/replay-check.js <recording.json> <espn event id> <rows team espn id> [expected Q1,HALF,Q3,FINAL as r-c]
//   node tests/replay-check.js tests/fixtures/replay-synthetic.json 401862844 2426 7-3,10-10,17-10,25-17
const fs = require('fs'), path = require('path');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const C = new Function('module', html.match(/\/\/ ==CORE==[\s\S]*?\/\/ ==END CORE==/)[0] + '\nreturn SquaresCore;')({});
const [file, eventId, rowsId, expected] = process.argv.slice(2);
if (!file || !eventId || !rowsId) { console.log('usage: node tests/replay-check.js <recording.json> <event id> <rows team id> [expected]'); process.exit(2); }
const rec = JSON.parse(fs.readFileSync(file, 'utf8'));
const locked = {}; let errors = 0, polls = 0, bad = 0, lastLabel = '';
for (const s of rec.snapshots) {
  if (s.kind === 'summary') { continue; }
  polls++;
  if (s.status !== 200) { bad++; console.log(`${s.t}  HTTP ${s.status} (skipped)`); continue; }
  let body; try { body = typeof s.body === 'string' ? JSON.parse(s.body) : s.body; } catch (e) { bad++; continue; }
  const ev = (body.events || []).find(e => String(e.id) === eventId);
  if (!ev) continue;
  const g = C.parseEvent(ev, rowsId);
  const label = C.liveLabel(g);
  if (label.replace(/\d+:\d+$/, '') !== lastLabel.replace(/\d+:\d+$/, '')) console.log(`${s.t}  ${ev.status.type.name.padEnd(20)} ${label.padEnd(22)} ${g.live.join('-')}`);
  lastLabel = label;
  for (const w of g.warnings) console.log(`${s.t}  warning: ${w}`);
  for (const m of C.MOMENTS) {
    const v = g.moments[m];
    if (!v) { if (locked[m]) { console.log(`${s.t}  ERROR ${m} was locked at ${locked[m].score} but is now open again`); errors++; } continue; }
    if (!locked[m]) { locked[m] = { score: v.join('-'), at: s.t }; console.log(`${s.t}  >>> ${m} locks at ${v.join('-')}`); }
    else if (locked[m].score !== v.join('-')) { console.log(`${s.t}  ERROR ${m} changed from ${locked[m].score} to ${v.join('-')}`); errors++; }
  }
}
console.log(`\n${polls} snapshots, ${bad} failed or unreadable.`);
for (const m of C.MOMENTS) console.log(`${m.padEnd(5)} ${locked[m] ? `${locked[m].score} (locked ${locked[m].at})` : 'never locked'}`);
if (expected) {
  const want = expected.split(','), got = C.MOMENTS.map(m => locked[m] && locked[m].score);
  if (want.join() !== got.join()) { console.log(`EXPECTED ${want.join(' ')} GOT ${got.join(' ')}`); errors++; } else console.log('matches expected');
}
process.exit(errors ? 1 : 0);
