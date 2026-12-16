// Training-data clock repair (Dec 16, 2026). See tools/odds/README.md "v3.3".
// Thin ESPN feeds give most plays in a drive the drive's first clock. Spread each run of identical clocks evenly
// up to the next different clock in the same period (or the period end).
function fixClocks(g) {
  const P = g.plays.map(p => p.slice());
  let i = 0;
  while (i < P.length) {
    let j = i + 1;
    while (j < P.length && P[j][0] === P[i][0] && P[j][1] === P[i][1]) j++;
    const k = j - i;
    if (k > 1 && P[i][0] >= 1 && P[i][0] <= 4) {
      const next = j < P.length && P[j][0] === P[i][0] ? P[j][1] : 0, c0 = P[i][1];
      if (next < c0) for (let m = 1; m < k; m++) P[i + m][1] = Math.round(c0 - (c0 - next) * m / k);
    }
    i = j;
  }
  return { ...g, plays: P };
}
const sameRate = g => { let n = 0, s = 0, prev = null; for (const p of g.plays) { if (p[0] < 1 || p[0] > 4 || !(p[3] >= 1 && p[3] <= 4)) { prev = null; continue; } if (prev && prev[0] === p[0]) { n++; if (prev[1] === p[1]) s++; } prev = p; } return n ? s / n : 0; };

module.exports={fixClocks,sameRate};
