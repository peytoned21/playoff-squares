#!/usr/bin/env node
// node tools/settle.js [--csv out.csv] [--allow-open]
// Commissioner's settle-up: each player's exact share of the pot, in whole cents, from the LOCKED results only
// (results.json + overrides.json; live ESPN is never used). Share = points ÷ all payable points (cancelled checkpoints
// dropped), same rule as the site. Cents are split by largest remainder so the 25 payments add to the pot exactly
// (audit Dec 19, #5). Refuses to settle while any payout is still open unless --allow-open (then it's a preview).
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
const read = f => JSON.parse(fs.readFileSync(path.join(root, f), 'utf8'));
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const C = new Function('module', html.match(/\/\/ ==CORE==[\s\S]*?\/\/ ==END CORE==/)[0] + '\nreturn SquaresCore;')({});
const pool = read('pool.json'), bracket = read('bracket.json'), results = read('results.json'), overrides = read('overrides.json');
const arg = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };

(async () => {
  const ids = pool.players.map(p => p.id), name = Object.fromEntries(pool.players.map(p => [p.id, p.name]));
  const { owners } = await C.assignSquares(pool.draw.randomness, ids);
  const moments = {}, payouts = [];
  for (const s of bracket.slots) {
    moments[s.id] = C.resolveMoments(s.id, { results, overrides, parsed: null });
    const digits = await C.drawDigits(pool.draw.randomness, s.id);
    payouts.push(...C.payoutsForGame({ slotId: s.id, round: s.round, digits, owners, moments: moments[s.id], points: pool.points[s.round] }));
  }
  const set = C.settlePoints(bracket.slots, pool.points, moments, overrides);
  if (set.open && !process.argv.includes('--allow-open')) {
    console.error(`Not settled: ${set.open} points of payouts are still open (not locked or cancelled). Use --allow-open for a preview.`);
    process.exit(1);
  }
  const potC = Math.round(pool.pot * 100), denom = set.paid + (process.argv.includes('--allow-open') ? set.open : 0);
  const st = C.standings(ids, payouts).rows;
  const slush = payouts.filter(p => !p.owner).reduce((a, p) => a + p.points, 0);
  // Exact cents = points × pot ÷ denom; floor everyone, then hand the leftover cents to the largest remainders
  // (ties: higher place first, then name), so the total is exactly the pot when everything is paid.
  const rows = st.map(r => { const exact = r.points * potC / denom; return { ...r, exact, cents: Math.floor(exact), rem: exact - Math.floor(exact) }; });
  const paidOut = Math.round(potC * (set.paid - slush) / denom);
  let left = paidOut - rows.reduce((a, r) => a + r.cents, 0);
  rows.slice().sort((a, b) => b.rem - a.rem || a.rank - b.rank || String(a.id).localeCompare(String(b.id))).forEach(r => { if (left > 0) { r.cents++; left--; } });
  const total = rows.reduce((a, r) => a + r.cents, 0);
  const $ = c => '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  console.log(`${set.open ? 'PREVIEW (payouts still open; amounts will change)' : 'FINAL'}: pot ${$(potC)}, ${denom.toLocaleString()} payable points${set.dropped ? `, ${set.dropped} cancelled` : ''}${slush ? `, ${slush} to the Slush Cup` : ''}`);
  for (const r of rows) console.log(`${String(r.rank).padStart(2)}  ${name[r.id].padEnd(14)} ${$(r.cents).padStart(10)}`);
  console.log(`    ${'Total'.padEnd(14)} ${$(total).padStart(10)}${!set.open && !slush && total !== potC ? '  MISMATCH' : ''}`);
  if (!set.open && !slush && total !== potC) process.exit(2);
  const csv = arg('--csv');
  if (csv) fs.writeFileSync(csv, 'Place,Player,Amount\n' + rows.map(r => `${r.rank},${name[r.id]},${(r.cents / 100).toFixed(2)}`).join('\n') + '\n');
})();
