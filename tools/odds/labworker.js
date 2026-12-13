// Web Worker for lab.js: grades a slice of held-out games. Message: { files, modelName, tables, games, o } -> accumulators.
self.onmessage = e => {
  const { files, modelName, tables, games, o, id } = e.data;
  try {
    importScripts(...files.map(f => f + (f.includes('?') ? '' : '?v=' + (o.v || 0))));
    const R = self.LabCore.gradeGames(self[modelName], tables, games, o);
    self.postMessage({ id, R });
  } catch (err) { self.postMessage({ id, err: String(err && err.stack || err) }); }
};
