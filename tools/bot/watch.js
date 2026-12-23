#!/usr/bin/env node
// Watchdog for the GroupMe bot. Runs beside it in .github/workflows/bot.yml, as its own job on its own machine.
// Every minute it asks live.js (one dry pass, never posting) what is still unposted given the state saved on the `bot`
// branch. A payout overdue for GRACE minutes, or a bot job that died with games left, means: open or update an issue
// (GitHub emails Peyton), start a fresh run, cancel this one. At most MAX restarts a day, then it only alerts.
// If ESPN or GitHub can't be read it does nothing: a restart wouldn't help and could double-post.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process');
const E = process.env, REPO = E.GITHUB_REPOSITORY, RUN = E.GITHUB_RUN_ID, REF = E.GITHUB_REF_NAME || 'main';
const GRACE = Number(E.GRACE_MIN || 5) * 60e3, EVERY = Number(E.EVERY_SEC || 60) * 1e3, MAX = 3;
const ROOT = path.join(__dirname, '..', '..');
const DATE = E.IN_DATE || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
const t = E.IN_TARGET || fs.readFileSync(path.join(__dirname, 'target.txt'), 'utf8').trim();
const TARGET = ['live', 'test', 'practice'].includes(t) ? t : 'test', RESTARTS = Number(E.RESTARTS) || 0;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
const gh = (...a) => execFileSync('gh', a, { encoding: 'utf8', timeout: 60e3, stdio: ['ignore', 'pipe', 'pipe'] });

function savedState() {  // null = nothing saved for this date yet; throws when GitHub can't be read
  try { return gh('api', '-H', 'Accept: application/vnd.github.raw', `repos/${REPO}/contents/${TARGET}-${DATE}.json?ref=bot`); }
  catch (e) { if (/HTTP 404/.test(String(e.stderr))) return null; throw e; }
}
function botJob() {
  const j = JSON.parse(gh('api', `repos/${REPO}/actions/runs/${RUN}/jobs`)).jobs.find(x => x.name === 'run');
  if (!j) return { done: false };
  return { done: j.status === 'completed', ok: j.conclusion === 'success', handedOff: (j.steps || []).some(s => /^Hand off/.test(s.name) && s.conclusion === 'success') };
}
function unposted() {  // same payout rules as the bot, separate process, no timers shared with it
  const f = `/tmp/watch-state-${process.pid}.json`, s = savedState();
  if (s) fs.writeFileSync(f, s); else fs.rmSync(f, { force: true });
  let out;
  const args = [path.join(__dirname, 'live.js'), '--date', DATE, '--once', '--dry', '--catchup', '--state', f];
  try { out = execFileSync('node', args.concat(E.SB ? ['--sb', E.SB] : []), { encoding: 'utf8', timeout: 100e3, stdio: ['ignore', 'pipe', 'pipe'], env: Object.assign({}, E, { FREEZE: '', GITHUB_OUTPUT: '' }) }); }
  catch (e) { out = String(e.stdout || ''); }
  if (!/one pass done|games final|no games on/.test(out)) throw new Error('no answer from ESPN');
  return { keys: [...out.matchAll(/ posted (\S+) (.+)$/gm)].map(m => `${m[1]} ${m[2]}`), open: /one pass done/.test(out) };
}
function alertPeyton(why, action) {
  const title = `${TARGET === 'practice' ? 'Practice: ' : ''}Squares bot needed help on ${DATE}`;
  const body = `@peytoned21 ${why}\n\n${action}\n\nRun: https://github.com/${REPO}/actions/runs/${RUN}`;
  try {
    const hit = JSON.parse(gh('issue', 'list', '-R', REPO, '--state', 'open', '--limit', '50', '--json', 'number,title')).find(i => i.title === title);
    if (hit) gh('issue', 'comment', String(hit.number), '-R', REPO, '--body', body); else gh('issue', 'create', '-R', REPO, '--title', title, '--body', body);
    log('alert sent');
  } catch (e) { log('::warning::alert failed:', String(e.stderr || e.message).slice(0, 200)); }
}
let dispatched = false;
function restart(why) {
  if (dispatched) { gh('run', 'cancel', RUN, '-R', REPO); return true; }  // only the cancel is left to retry
  log(`::warning::${why}`);
  if (RESTARTS >= MAX) { alertPeyton(why, `It has already been restarted ${RESTARTS} times today, so the watchdog is leaving it alone. Please take a look.`); return false; }
  // Start the replacement first: it waits in the same concurrency group until this run is cancelled.
  gh('workflow', 'run', 'bot.yml', '-R', REPO, '--ref', REF, '-f', `date=${DATE}`, '-f', `target=${TARGET}`, '-f', 'catchup=true', '-f', `restarts=${RESTARTS + 1}`);
  dispatched = true;
  alertPeyton(why, `The watchdog restarted it (restart ${RESTARTS + 1} of ${MAX} today). The new run posts anything that was missed.`);
  gh('run', 'cancel', RUN, '-R', REPO);
  return true;
}

module.exports = { unposted };
if (require.main === module) (async () => {
  log(`watching ${TARGET} ${DATE}, restarts so far ${RESTARTS}`);
  const since = new Map(); let lastCheck = 0, blind = 0, alerted = false, checks = 0;
  await sleep(Math.min(EVERY, 60e3));
  while (true) {
    let job = { done: false };
    try { job = botJob(); } catch (e) { log('could not read the run:', String(e.stderr || e.message).slice(0, 120)); }
    if (job.done && (job.ok || job.handedOff)) { log('bot finished or handed off; done'); return; }
    if (Date.now() - lastCheck >= EVERY || job.done) {
      lastCheck = Date.now();
      try {
        const r = unposted(); blind = 0;
        for (const k of [...since.keys()]) if (!r.keys.includes(k)) since.delete(k);
        for (const k of r.keys) if (!since.has(k)) since.set(k, Date.now());
        const late = [...since].filter(([, at]) => Date.now() - at >= GRACE).map(([k]) => k);
        if (!(checks++ % 15) || r.keys.length) log(`check ${checks}: ${r.keys.length ? 'unposted ' + r.keys.join(', ') : 'all posted'}`);
        let why = '';
        if (late.length) why = `The bot missed ${late.length} payout${late.length > 1 ? 's' : ''} (${late.join(', ')}).`;
        else if (job.done && (r.open || r.keys.length)) why = 'The bot stopped with an error while games were still to come.';
        else if (job.done) { log('bot stopped, but every game is final and posted; done'); return; }
        if (why && !alerted) { if (restart(why)) return; alerted = true; }  // a throw (GitHub hiccup) is retried on the next check
      } catch (e) {
        log('check failed:', String(e.stderr || e.message).slice(0, 160));
        if (++blind === 20) alertPeyton('The watchdog has not been able to check the bot for about 20 minutes (ESPN or GitHub is not answering).', 'It did not restart anything.');
      }
    }
    await sleep(20e3);
  }
})().catch(e => { console.error('watchdog error:', e.stderr || e.message); process.exitCode = 1; });
