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


// Thin games also break drive end clocks (about 1 drive in 4 ends at or before its start; 1 in 50 in clean games).
// Rebuild those ends from the next drive's start in the same half, else the end of the half.
function fixDrives(g) {
  const T = (per, clk) => (per - 1) * 900 + (900 - clk);
  const D = g.drives.map(d => d.slice());
  for (let k = 0; k < D.length; k++) {
    const d = D[k]; if (!(d[1] >= 1 && d[1] <= 4)) continue;
    const s = T(d[1], d[2]), e = T(d[5] || d[1], d[6]);
    if (e > s) continue;
    const halfEnd = s < 1800 ? 1800 : 3600, nx = D[k + 1];
    let end = halfEnd;
    if (nx && nx[1] >= 1 && nx[1] <= 4) { const ns = T(nx[1], nx[2]); if (ns > s && ns <= halfEnd) end = ns; }
    if (end <= s) continue;
    const per = Math.min(4, Math.floor((end - 1) / 900) + 1);
    d[5] = per; d[6] = per * 900 - end;
  }
  return { ...g, drives: D };
}
module.exports={fixClocks,fixDrives,sameRate};
