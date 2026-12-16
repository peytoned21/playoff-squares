#!/usr/bin/env node
// Build data/odds-tables.json from the labdata branch files (see tools/odds/README.md).
//   node tools/odds/build_tables.js LABDATA_DIR [firstYear=2017] [lastYear=2025] > data/odds-tables.json
// Seasons through 2020 come from cfbfastR (compact-YEAR.json.gz); 2021 on from ESPN (espn-2021-2025.json.gz).
// Every game gets the consensus closing line (lines.json), as in the lab.
const fs = require('fs'), zlib = require('zlib'), path = require('path');
global.self = global;
require(path.join(__dirname, 'base.js'));               // self.BaseOdds = the production model (made by mkmodels.sh)
const { fixClocks } = require(path.join(__dirname, 'clockfix.js'));
const [dir, y0 = '2017', y1 = '2025'] = process.argv.slice(2);
const read = f => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f))).toString());
const L = JSON.parse(fs.readFileSync(path.join(dir, 'lines.json')));
const games = {};
for (let y = +y0; y <= Math.min(+y1, 2020); y++) for (const g of read(`compact-${y}.json.gz`)) games[g.id] = g;
for (const g of read('espn-2021-2025.json.gz')) if (g.yr >= +y0 && g.yr <= +y1) games[g.id] = g;
const usable = g => g.ls && g.ls[0].length >= 4 && g.ls[1].length >= 4 && g.plays.length > 50 && g.drives.length > 8;
const list = Object.values(games).filter(usable).map(fixClocks).sort((a, b) => String(a.id).localeCompare(String(b.id)));
for (const g of list) {
  const x = L[g.id];
  if (x) { const [hsp, tot] = x; g.line = hsp < 0 ? `${g.ha} ${hsp}` : hsp > 0 ? `${g.aa} -${hsp}` : 'EVEN'; g.ou = tot; } else { g.line = null; g.ou = null; }
}
const T = self.BaseOdds.build(list, {});
T.built = { games: list.length, seasons: `${y0}-${y1}`, clocks: 'repaired (runs of same-clock plays spread to the next clock)', lines: 'consensus closing (cfbfastR-data betting)', at: new Date().toISOString().slice(0, 10) };
process.stdout.write(JSON.stringify(T));
process.stderr.write(`${list.length} games, ${list.filter(g => g.line).length} with lines\n`);
