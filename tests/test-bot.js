// node tests/test-bot.js : the GroupMe bot's "First money of the season" line, on the saved Dec 16 scoreboard. Dry runs in a
// temporary copy; nothing is posted and nothing is fetched.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert'), { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), D = fs.mkdtempSync(path.join(os.tmpdir(), 'bot-')); process.on('exit', () => fs.rmSync(D, { recursive: true, force: true }));
for (const f of ['tools/bot/live.js', 'src/core.js', 'pool.json', 'bracket.json']) { fs.mkdirSync(path.dirname(path.join(D, f)), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), path.join(D, f)); }
const results = JSON.parse(fs.readFileSync(path.join(ROOT, 'results.json'), 'utf8')), W = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/season/expected.json'), 'utf8'));
let k = 0;
function run(locked, overrides = []) {
  fs.writeFileSync(D + '/results.json', JSON.stringify(Object.fromEntries(locked.map(s => [s, results[s]])))); fs.writeFileSync(D + '/overrides.json', JSON.stringify(overrides));
  const r = spawnSync('node', [D + '/tools/bot/live.js', '--date', '2026-12-16', '--once', '--dry', '--catchup', '--sb', path.join(__dirname, 'fixtures/season/scoreboard-20261216.json'), '--state', `${D}/st-${k++}.json`], { encoding: 'utf8' });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr); assert.strictEqual((r.stdout.match(/^--- would post ---$/gm) || []).length, 4, 'four payouts');
  return [...r.stdout.matchAll(/First money of the season for (.+?)\.?$/gm)].map(m => m[1].replace(/\.$/, ''));
}
const plain = s => s.replace(/\.$/, ''), before = new Set([...Object.values(W.B01), ...Object.values(W.B02)]);
const first = [...new Set(Object.values(W.B03))].filter(n => !before.has(n)).map(plain);
assert.ok(first.length, 'the day has first-time winners'); assert.deepStrictEqual(run(['B01', 'B02']).sort(), first.sort(), 'named when everything before is known');
assert.deepStrictEqual(run(['B01']), [], 'never claimed while an earlier game is missing (a held lock)');
assert.deepStrictEqual(run(['B01'], [{ slot: 'B02', cancelled: true, reason: 'test' }]).length > 0, true, 'a cancelled earlier game does not block it');
console.log('ok - bot: first money only when every earlier game is known');
