#!/usr/bin/env node
// Node version of the lab (worker_threads), reading the labdata branch files.
//   node tools/odds/lab_node.js LABDATA_DIR '{"model":"cand","trainYears":[2017,...],"testYears":[2024],"nTest":400,"n":1000,"predictOpt":{}}'
// "wobble" row: mean |change| in the actual square's chance from right after a score / possession change to the next snap
// (logloss column = mean |dp|, base column = mean |d log p|).
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const fs = require('fs'), zlib = require('zlib'), path = require('path'), os = require('os');
global.self = global;
require(path.join(__dirname, 'labcore.js'));
const { fixClocks, fixDrives } = require(path.join(__dirname, 'clockfix.js'));
const loadModel = m => { require(path.join(__dirname, m === 'cand' ? 'cand.js' : 'base.js')); return m === 'cand' ? self.CandOdds : self.BaseOdds; };
if (!isMainThread) {
  const { model, tables, games, o } = workerData;
  parentPort.postMessage(self.LabCore.gradeGames(loadModel(model), tables, games, o));
} else {
  const [dir, js] = process.argv.slice(2), cfg = JSON.parse(js || '{}');
  const read = f => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, f))).toString());
  const L = JSON.parse(fs.readFileSync(path.join(dir, 'lines.json')));
  const years = [...new Set([...(cfg.trainYears || [2017, 2018, 2019, 2020, 2021, 2022, 2023]), ...(cfg.testYears || [2024])])];
  const games = {};
  for (const y of years.filter(y => y <= 2020)) for (const g of read(`compact-${y}.json.gz`)) games[g.id] = g;
  if (years.some(y => y >= 2021)) for (const g of read('espn-2021-2025.json.gz')) if (years.includes(g.yr)) games[g.id] = g;
  const usable = g => g.ls && g.ls[0].length >= 4 && g.ls[1].length >= 4 && g.plays.length > 50 && g.drives.length > 8;
  const all = Object.values(games).filter(usable).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  for (const g of all) { const x = L[g.id]; if (x) { const [h, t] = x; g.line = h < 0 ? `${g.ha} ${h}` : h > 0 ? `${g.aa} -${h}` : 'EVEN'; g.ou = t; } else { g.line = null; g.ou = null; } }
  // Training clocks are repaired as in production (build_tables.js); pass "rawClocks": true to compare against the old way.
  const train = all.filter(g => (cfg.trainYears || [2017, 2018, 2019, 2020, 2021, 2022, 2023]).includes(g.yr)).map(g => cfg.rawClocks ? g : fixClocks(g)).map(g => cfg.fixDrives ? fixDrives(g) : g);
  const test = all.filter(g => (cfg.testYears || [2024]).includes(g.yr)).filter((g, i) => i % (cfg.every || 1) === 0).slice(0, cfg.nTest || 400);
  const O = loadModel(cfg.model || 'base'), t0 = Date.now();
  const tables = O.build(train, cfg.buildOpt || {});
  const W = cfg.workers || os.cpus().length, o = { step: cfg.step || 5, n: cfg.n || 1000, buildOpt: cfg.buildOpt || {}, predictOpt: cfg.predictOpt || {}, posts: { raw: null } };
  Promise.all(Array.from({ length: W }, (_, i) => new Promise((ok, no) => {
    const w = new Worker(__filename, { workerData: { model: cfg.model || 'base', tables, games: test.filter((g, j) => j % W === i), o } });
    w.on('message', ok); w.on('error', no);
  }))).then(parts => {
    const R = parts.reduce((a, b) => self.LabCore.merge(a, b), {}), S = self.LabCore.summarize(R);
    const line = k => S[k] ? `${S[k].logloss} late ${S[k].late2} ${JSON.stringify(S[k].byKind)}` : '-';
    console.log(JSON.stringify({ label: cfg.label || cfg.model, train: train.length, test: test.length, secs: Math.round((Date.now() - t0) / 1000),
      snap: line('snap|raw'), live: line('live|raw'), cal: S['snap|raw'] && S['snap|raw'].cal, calLive: S['live|raw'] && S['live|raw'].cal, full: cfg.full ? S : undefined, cross2: S.cross2 ? `|dp| ${S.cross2.logloss} |dlogp| ${S.cross2.base} n ${S.cross2.states}` : '-', wobble: S.wobble ? `|dp| ${S.wobble.logloss} |dlogp| ${S.wobble.base} n ${S.wobble.states} ${JSON.stringify(S.wobble.byKind)}` : '-' }));
  });
}
