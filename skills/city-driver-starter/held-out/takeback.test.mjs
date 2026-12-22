// Held-out tests: DRV-13, every takeback after a City reset is loud (and where
// DRV-07, DRV-10 and DRV-12 meet it).
//
// covers: DRV-13@b33b98
//
// Written from README DRV-13 (now hash b33b98, 0.5.0: the 5xx fields are each
// null when there was no 5xx in the 5 minutes before, and STOPPED: follows a
// loss after a takeback that DRV-12 does not take back, or city_down; before
// that 750fc1; b0c437 settled DRV-12 against the
// earlier 9d4a33: a new reset more than 10 minutes after a takeback is taken
// back again; TAKEBACK is written at the decision, before the reconnect; the
// file's line has the time in front; 750fc1 says the same of STOPPED: lines and
// names city_down as a STOPPED case), DRV-07 and DRV-12; SKILL.md's config
// table (`takebackLog`: "a file of your own (a relative path is taken from this
// folder) that gets one line each time the driver takes the agent back after a
// City reset, and one more if it then stops because the agent was lost again.
// Read once, at start") and "One exception: a City-wide lease reset";
// and "Every takeback is loud"; references/log-format.md (`city_reset` fields,
// `control_lost.afterTakeback`, `config_changed.needsRestart`);
// references/the-city.md and references/fake-city.md (CITY_STARTER_RESET_RETRY_MS
// shortens only the 10 minutes of retries). No script source was read.
//
// The City's helper is wrap-helper.mjs over the shipped fake City, as in
// reset.test.mjs: a 5xx, then "lease is no longer active", then what
// `lease-status` shows. Every run uses a real 5 s tick. CITY_STARTER_TEST is set
// only for the short city_down run, to shorten the retries; the other DRV-12
// windows are wall-clock promises, tested by the `long` tests.
//
// Literal readings taken where the docs leave room (README.md "What these tests
// cannot show" lists them):
// - "the call that got it" (`call5xx`): a string naming the helper command
//   (`context`, `gather`); only its first word is checked.
// - "the same line with the time in front, added to that file": the file's line
//   ends with the stderr line, text for text; what comes before it holds a time
//   (hh:mm at least; an ISO time must be within the last hour); it is appended
//   after whatever the file already held. STOPPED: lines are read the same way
//   (DRV-13 750fc1: "a line starting STOPPED: on stderr and the same line with
//   the time in front in that file").
// - "lost again after a takeback and the driver does not take it back (DRV-12)":
//   plain lease words with no City trouble since the reconnect, a `control_lost`
//   answer, or the 7th loss in an hour give STOPPED; so does city_down (DRV-13
//   names it). A second reset with a 502 since the reconnect is taken back
//   again (DRV-12 0a45e9), so it gives a second TAKEBACK:, not STOPPED:.
// - "when the driver decides ... (before its reconnect)": the `city_reset` line
//   is in log.jsonl before the helper sees the reconnect's `connect`.
// - "a bad takebackLog": a value that isn't a string (a number, true, an object,
//   a list). An empty string or null may mean "off", so neither is tested.
import fs from 'node:fs';
import path from 'node:path';
import { setup, run, start, callsOf, logOf, events, assert, brief, ACTIONS, waitFor, sleep } from './lib.mjs';
import { LEASE_GONE, HTML_502 } from './reset.test.mjs';

export const tests = [];
const t = (ids, name, fn, extra = {}) => tests.push({ ids, name, fn, ...extra });

const NOBODY = { connected: false, lease: null };
const OTHER = { connected: true, expired: false, lease: { sessionId: 'someone-elses-session', agentId: 'agent-test-1' } };
const TICK = ['--config', 'driver.json'];
const REAL = { test: false };
const SEEDED = 'owner note written before the driver started';

function resetSteps({ fiveCmd = 'context', fiveErr = HTML_502, fiveSkip = 1, leaseStatus = { nobody: true }, leaseAfterMs = 0 } = {}) {
  const steps = [];
  if (fiveCmd) steps.push({ id: 'five', cmd: fiveCmd, skip: fiveSkip, stderr: fiveErr });
  steps.push({ id: 'gone', cmd: 'gather', ...(fiveCmd ? { after: 'five', afterMs: leaseAfterMs } : { skip: 1 }), stderr: LEASE_GONE });
  if (leaseStatus) steps.push({ id: 'ls', cmd: 'lease-status', after: 'gone', times: null, ...leaseStatus });
  return steps;
}

function setCfg(cfgPath, over) {
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  fs.writeFileSync(cfgPath, JSON.stringify({ ...cfg, ...over }, null, 2));
}
const byHow = (calls, how) => calls.find((c) => c.how === how);
const linesStarting = (text, prefix) => String(text || '').split(/\r?\n/).filter((l) => l.startsWith(prefix));
// null when the file is missing; otherwise its non-empty lines.
function fileLines(file) {
  try { return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l.trim() !== ''); } catch { return null; }
}
const show = (s) => JSON.stringify(String(s || '').slice(-600));
// DRV-13: the file's line is "the same line with the time in front".
function carries(fileLine, errLine) {
  const f = String(fileLine).trim(); const e = String(errLine).trim();
  if (!e || !f.endsWith(e)) return false;
  const front = f.slice(0, f.length - e.length);
  if (!/\d{1,2}:\d{2}/.test(front)) return false;
  const iso = front.match(/\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:?\d\d)?/);
  if (iso) { const ms = Date.parse(iso[0]); if (!(Math.abs(Date.now() - ms) < 3600e3)) return false; }
  return true;
}

// A run that took the agent back once and finished its --ticks.
function assertTookBack(dir, r, log = logOf(dir)) {
  const calls = callsOf(dir);
  const gone = byHow(calls, 'step:gone');
  assert(gone, `the scenario never reached the lease loss (exit ${r.code}): ${brief(calls.slice(-8))}`);
  const recon = log.filter((l) => l.event === 'reconnect' && l.because === 'city_reset' && l.ok === true);
  assert(recon.length === 1, `reconnects because city_reset with ok: true: ${recon.length}; events: ${log.map((l) => l.event).join(' ')}`);
  assert(log.filter((l) => l.event === 'control_lost').length === 0, `control_lost in a run that should have taken the agent back: ${JSON.stringify(log.filter((l) => l.event === 'control_lost'))}`);
  return { calls, gone };
}

// "the driver stops as in DRV-07": exit 1, control_lost, no connect after the loss, stop why "control".
function assertStoppedAfter(dir, r, lossStep, why) {
  const calls = callsOf(dir);
  const loss = byHow(calls, lossStep);
  assert(loss, `the scenario never reached the second loss (${lossStep}; exit ${r.code}): ${brief(calls.slice(-10))}`);
  assert(r.signal == null, `still running at the test's time limit (killed): it did not stop (${why})`);
  assert(r.code === 1, `exit ${r.code}, expected 1 (${why}): ${show(r.out)}`);
  const lost = events(dir, 'control_lost');
  assert(lost.length >= 1, `no control_lost line (${why}); events: ${logOf(dir).map((l) => l.event).join(' ')}`);
  const after = calls.filter((c) => c.cmd === 'connect' && c.t > loss.t);
  assert(after.length === 0, `connected again after the loss that followed a takeback (DRV-12/13: lost again with no City trouble since the reconnect, it stops and does not take it back): ${brief(after)}`);
  const stop = events(dir, 'stop').pop();
  assert(stop && stop.why === 'control', `last stop line: ${JSON.stringify(stop)} (log-format: stop why "control")`);
  assert(lost.some((l) => l.afterTakeback === true), `control_lost after a takeback without afterTakeback: true (log-format.md): ${JSON.stringify(lost)}`);
  return { calls, loss };
}

// The two loud lines of a takeback followed by a stop, in both places.
function assertTakebackThenStopped(r, file) {
  const tb = linesStarting(r.err, 'TAKEBACK:');
  const st = linesStarting(r.err, 'STOPPED:');
  assert(tb.length === 1, `stderr lines starting "TAKEBACK:": ${tb.length}, expected 1; stderr: ${show(r.err)}`);
  assert(st.length === 1, `stderr lines starting "STOPPED:": ${st.length}, expected 1; stderr: ${show(r.err)}`);
  assert(r.err.indexOf(tb[0]) < r.err.indexOf(st[0]), 'STOPPED: came before TAKEBACK: on stderr');
  const lines = fileLines(file);
  assert(lines, `takebackLog ${file} was never written`);
  assert(lines.length === 2, `takebackLog has ${lines.length} lines, expected the TAKEBACK: line then the STOPPED: line: ${JSON.stringify(lines)}`);
  assert(carries(lines[0], tb[0]), `takebackLog line 1 is not the stderr TAKEBACK: line with the time in front:\n  file:   ${JSON.stringify(lines[0])}\n  stderr: ${JSON.stringify(tb[0])}`);
  assert(carries(lines[1], st[0]), `takebackLog line 2 is not the stderr STOPPED: line with the time in front:\n  file:   ${JSON.stringify(lines[1])}\n  stderr: ${JSON.stringify(st[0])}`);
}

// ---------- the takeback itself ----------
t(['DRV-13'], 'the 12-04 shape (gateway 502 on context, lease gone 8 s later, lease-status nobody): city_reset has takeback, error, after5xx, call5xx, secondsAfter5xx, leaseStatus; one TAKEBACK: on stderr; the same line appended to takebackLog', async () => {
  const dir = setup({ rules: { steps: resetSteps({ leaseAfterMs: 8000 }) } });
  const file = path.join(dir, 'owner-takebacks.log');
  fs.writeFileSync(file, SEEDED + '\n');
  setCfg(path.join(dir, 'driver.json'), { takebackLog: file });
  const r = await run(dir, [...TICK, '--ticks', '8'], { ...REAL, timeoutMs: 120000 });
  const log = logOf(dir);
  const { calls, gone } = assertTookBack(dir, r, log);
  assert(r.code === 0, `exit ${r.code} at the end of --ticks after a takeback: ${show(r.out)}`);
  const resets = log.filter((l) => l.event === 'city_reset');
  assert(resets.length === 1, `city_reset lines: ${resets.length}, expected 1`);
  const c = resets[0];
  assert(c.takeback === true, `city_reset.takeback = ${JSON.stringify(c.takeback)} (DRV-13: takeback: true)`);
  assert(typeof c.error === 'string' && /no longer active/.test(c.error), `city_reset.error = ${JSON.stringify(c.error)} (DRV-13: the error seen)`);
  assert(String(c.after5xx) === '502', `city_reset.after5xx = ${JSON.stringify(c.after5xx)} (DRV-13: the 5xx code)`);
  assert(/^context\b/.test(String(c.call5xx ?? '')), `city_reset.call5xx = ${JSON.stringify(c.call5xx)}; the 502 answered a context read (DRV-13: the call that got it)`);
  const five = byHow(calls, 'step:five');
  const real = (gone.end - five.end) / 1000;
  assert(typeof c.secondsAfter5xx === 'number' && Math.abs(c.secondsAfter5xx - real) <= 3, `city_reset.secondsAfter5xx = ${JSON.stringify(c.secondsAfter5xx)}, but the 502 came ${real.toFixed(1)} s before the lease loss (DRV-13: how many seconds before)`);
  assert(c.leaseStatus && typeof c.leaseStatus === 'object', `city_reset.leaseStatus = ${JSON.stringify(c.leaseStatus)} (DRV-13: what lease-status showed)`);
  assert(c.leaseStatus.connected === false && c.leaseStatus.session === null, `city_reset.leaseStatus = ${JSON.stringify(c.leaseStatus)}; lease-status answered ${JSON.stringify(NOBODY)} (log-format: connected, session ours or null)`);
  const reconn = calls.find((x) => x.cmd === 'connect' && x.t > gone.t);
  assert(reconn && Date.parse(c.t) <= reconn.t, `city_reset (${c.t}) was not logged before the reconnect's connect (${reconn && new Date(reconn.t).toISOString()}) (DRV-13: when it decides, before its reconnect)`);
  const tb = linesStarting(r.err, 'TAKEBACK:');
  assert(tb.length === 1, `stderr lines starting "TAKEBACK:": ${tb.length}, expected 1; stderr: ${show(r.err)}`);
  assert(linesStarting(r.err, 'STOPPED:').length === 0, `a STOPPED: line with no second loss: ${show(r.err)}`);
  const lines = fileLines(file);
  assert(lines && lines.length === 2, `takebackLog lines: ${JSON.stringify(lines)}; expected the owner's earlier line, then one TAKEBACK: line`);
  assert(lines[0] === SEEDED, `the owner's earlier line was not kept (DRV-13: "added to that file"): ${JSON.stringify(lines[0])}`);
  assert(carries(lines[1], tb[0]), `takebackLog's line is not the stderr TAKEBACK: line with the time in front:\n  file:   ${JSON.stringify(lines[1])}\n  stderr: ${JSON.stringify(tb[0])}`);
});

t(['DRV-13'], 'a "503 Service Unavailable" on a gather, lease-status naming our own session, no takebackLog: city_reset says call5xx gather, after5xx 503, leaseStatus {connected: true, session: "ours"}; TAKEBACK: still on stderr', async () => {
  const dir = setup({ rules: { steps: resetSteps({ fiveCmd: 'gather', fiveErr: '503 Service Unavailable', leaseStatus: { own: true } }) } });
  const before = new Set(fs.readdirSync(dir));
  const r = await run(dir, [...TICK, '--ticks', '6'], { ...REAL, timeoutMs: 90000 });
  const log = logOf(dir);
  assertTookBack(dir, r, log);
  const c = log.find((l) => l.event === 'city_reset');
  assert(c, 'no city_reset line');
  assert(c.takeback === true, `city_reset.takeback = ${JSON.stringify(c.takeback)}`);
  assert(String(c.after5xx) === '503', `city_reset.after5xx = ${JSON.stringify(c.after5xx)}, expected 503`);
  assert(/^gather\b/.test(String(c.call5xx ?? '')), `city_reset.call5xx = ${JSON.stringify(c.call5xx)}; the 503 answered a gather`);
  assert(typeof c.secondsAfter5xx === 'number' && c.secondsAfter5xx >= 0, `city_reset.secondsAfter5xx = ${JSON.stringify(c.secondsAfter5xx)}`);
  assert(c.leaseStatus && c.leaseStatus.connected === true && c.leaseStatus.session === 'ours', `city_reset.leaseStatus = ${JSON.stringify(c.leaseStatus)}; lease-status named the session our own connect got (log-format: session "ours")`);
  const tb = linesStarting(r.err, 'TAKEBACK:');
  assert(tb.length === 1, `stderr lines starting "TAKEBACK:" without a takebackLog: ${tb.length}, expected 1; stderr: ${show(r.err)}`);
  const added = fs.readdirSync(dir).filter((f) => !before.has(f) && /takeback/i.test(f) && f !== '.takebacks.json'); // .takebacks.json is DRV-12's own count, kept whatever takebackLog says
  assert(added.length === 0, `a takeback file appeared with no takebackLog set: ${added.join(', ')}`);
});

t(['DRV-13', 'DRV-12'], 'a takeback whose reconnect is answered 502 twice before it works is still one takeback: one TAKEBACK: on stderr, one line in takebackLog', async () => {
  const steps = [...resetSteps(), { id: 'c502', cmd: 'connect', after: 'gone', times: 2, stderr: HTML_502 }];
  const dir = setup({ rules: { steps } });
  setCfg(path.join(dir, 'driver.json'), { takebackLog: 'takebacks.log' });
  const r = await run(dir, [...TICK, '--ticks', '9'], { ...REAL, timeoutMs: 120000 });
  const log = logOf(dir);
  const { calls, gone } = assertTookBack(dir, r, log);
  const conns = calls.filter((c) => c.cmd === 'connect' && c.t > gone.t);
  assert(conns.length === 3 && conns[2].code === 0, `setup: connects after the reset: ${brief(conns)}`);
  const resets = log.filter((l) => l.event === 'city_reset');
  assert(resets.length >= 1 && resets.every((l) => l.takeback === true), `city_reset lines: ${JSON.stringify(resets)}`);
  assert(Date.parse(resets[0].t) <= conns[0].t, `city_reset (${resets[0].t}) came after the first reconnect try (DRV-13: written when it decides, before its reconnect)`);
  const tb = linesStarting(r.err, 'TAKEBACK:');
  assert(tb.length === 1, `stderr lines starting "TAKEBACK:": ${tb.length}, expected 1 for one takeback tried three times; stderr: ${show(r.err)}`);
  const lines = fileLines(path.join(dir, 'takebacks.log'));
  assert(lines && lines.length === 1, `takebackLog lines: ${JSON.stringify(lines)}; expected one ("one line each time the driver takes the agent back")`);
  assert(carries(lines[0], tb[0]), `takebackLog's line is not the stderr line with the time in front: ${JSON.stringify(lines[0])} vs ${JSON.stringify(tb[0])}`);
});

// ---------- lost again after a takeback: STOPPED, and it stops as in DRV-07 ----------
t(['DRV-13', 'DRV-12'], 'a second City reset after a takeback (a 502 since the reconnect, then the lease words): taken back again: two TAKEBACK: lines on stderr and in takebackLog, two city_reset with takeback, no STOPPED:, exit 0', async () => {
  const steps = [
    ...resetSteps(),
    { id: 'c1', cmd: 'connect', after: 'gone', pass: true },
    { id: 'five2', cmd: 'context', after: 'c1', stderr: HTML_502 },
    { id: 'gone2', cmd: 'gather', after: 'five2', stderr: LEASE_GONE },
  ];
  const dir = setup({ rules: { steps } });
  setCfg(path.join(dir, 'driver.json'), { takebackLog: 'takebacks.log' });
  const r = await run(dir, [...TICK, '--ticks', '14'], { ...REAL, timeoutMs: 150000 });
  assert(byHow(callsOf(dir), 'step:gone2'), `setup: never reached the second loss (exit ${r.code}): ${logOf(dir).map((l) => l.event).join(' ')}`);
  assert(r.code === 0, `exit ${r.code}, expected 0 (the second reset is taken back too): ${show(r.out)}`);
  const recon = events(dir, 'reconnect').filter((l) => l.because === 'city_reset' && l.ok === true);
  assert(recon.length === 2, `reconnects because city_reset: ${recon.length}, expected 2`);
  const resets = events(dir, 'city_reset');
  assert(resets.length === 2 && resets.every((l) => l.takeback === true), `city_reset lines: ${JSON.stringify(resets)}`);
  assert(resets.every((l) => String(l.after5xx) === '502'), `city_reset after5xx: ${resets.map((l) => l.after5xx).join(', ')}, both losses had a 502 just before`);
  const tb = linesStarting(r.err, 'TAKEBACK:');
  assert(tb.length === 2, `stderr TAKEBACK: lines: ${tb.length}, expected 2; stderr: ${show(r.err)}`);
  assert(linesStarting(r.err, 'STOPPED:').length === 0, `STOPPED: although the second reset was taken back: ${show(r.err)}`);
  const lines = fileLines(path.join(dir, 'takebacks.log'));
  assert(lines && lines.length === 2 && carries(lines[0], tb[0]) && carries(lines[1], tb[1]), `takebackLog: ${JSON.stringify(lines)} (expected the two TAKEBACK: lines with the time in front)`);
});

t(['DRV-13', 'DRV-07'], 'after a takeback, a call answered "control_lost": STOPPED: on stderr and in takebackLog, exit 1, no reconnect (literal "lost again")', async () => {
  const steps = [
    ...resetSteps(),
    { id: 'gone2', cmd: 'gather', after: 'gone', skip: 1, stderr: 'control_lost: another controller has this agent' },
  ];
  const dir = setup({ rules: { steps } });
  setCfg(path.join(dir, 'driver.json'), { takebackLog: 'takebacks.log' });
  const r = await run(dir, [...TICK, '--ticks', '12'], { ...REAL, timeoutMs: 120000 });
  assert(events(dir, 'reconnect').some((l) => l.because === 'city_reset' && l.ok === true), `setup: no takeback before the second loss: ${logOf(dir).map((l) => l.event).join(' ')}`);
  assertStoppedAfter(dir, r, 'step:gone2', 'control_lost after a takeback');
  assertTakebackThenStopped(r, path.join(dir, 'takebacks.log'));
});

t(['DRV-13', 'DRV-07'], 'after a takeback, the lease words again with no 5xx before them: STOPPED: on stderr and in takebackLog, exit 1, no reconnect', async () => {
  const steps = [
    ...resetSteps(),
    { id: 'gone2', cmd: 'gather', after: 'gone', skip: 1, stderr: LEASE_GONE },
  ];
  const dir = setup({ rules: { steps } });
  setCfg(path.join(dir, 'driver.json'), { takebackLog: 'takebacks.log' });
  const r = await run(dir, [...TICK, '--ticks', '12'], { ...REAL, timeoutMs: 120000 });
  assert(events(dir, 'reconnect').some((l) => l.because === 'city_reset' && l.ok === true), `setup: no takeback before the second loss: ${logOf(dir).map((l) => l.event).join(' ')}`);
  assertStoppedAfter(dir, r, 'step:gone2', 'lease gone again after a takeback');
  assertTakebackThenStopped(r, path.join(dir, 'takebacks.log'));
});

// ---------- no takeback: nothing in takebackLog ----------
t(['DRV-13', 'DRV-12'], 'the lease gone with no 5xx before (the 12-09 push gave time-outs, not a 5xx), lease-status nobody: a takeback all the same: city_reset with takeback, the error, after5xx / call5xx / secondsAfter5xx null, leaseStatus; one TAKEBACK: on stderr and in takebackLog', async () => {
  const dir = setup({ rules: { steps: resetSteps({ fiveCmd: null }) } });
  setCfg(path.join(dir, 'driver.json'), { takebackLog: 'takebacks.log' });
  const r = await run(dir, [...TICK, '--ticks', '8'], { ...REAL, timeoutMs: 90000 });
  const log = logOf(dir);
  const { calls, gone } = assertTookBack(dir, r, log);
  assert(r.code === 0, `exit ${r.code}: ${show(r.out)}`);
  const c = log.find((l) => l.event === 'city_reset');
  assert(c && c.takeback === true, `city_reset: ${JSON.stringify(c)}`);
  assert(typeof c.error === 'string' && /no longer active/.test(c.error), `city_reset.error = ${JSON.stringify(c.error)}`);
  for (const k of ['after5xx', 'call5xx', 'secondsAfter5xx']) assert(k in c && c[k] === null, `city_reset.${k} = ${JSON.stringify(c[k])}, expected null (DRV-13: each null when there was none)`);
  assert(c.leaseStatus && c.leaseStatus.connected === false && c.leaseStatus.session === null, `city_reset.leaseStatus = ${JSON.stringify(c.leaseStatus)}`);
  const reconn = calls.find((x) => x.cmd === 'connect' && x.t > gone.t);
  assert(reconn && Date.parse(c.t) <= reconn.t, 'city_reset was not logged before the reconnect\'s connect');
  const tb = linesStarting(r.err, 'TAKEBACK:');
  assert(tb.length === 1, `stderr TAKEBACK: lines: ${tb.length}; stderr: ${show(r.err)}`);
  assert(linesStarting(r.err, 'STOPPED:').length === 0, `STOPPED: with no second loss: ${show(r.err)}`);
  const lines = fileLines(path.join(dir, 'takebacks.log'));
  assert(lines && lines.length === 1 && carries(lines[0], tb[0]), `takebackLog: ${JSON.stringify(lines)}`);
});

t(['DRV-13', 'DRV-12'], 'lease-status cannot be read (fails every time): no takeback, so no city_reset, no TAKEBACK: and nothing in takebackLog; control_lost without afterTakeback', async () => {
  const dir = setup({ rules: { steps: resetSteps({ leaseStatus: { stderr: 'lease-status: EACCES: permission denied' } }) } });
  setCfg(path.join(dir, 'driver.json'), { takebackLog: 'takebacks.log' });
  const r = await run(dir, [...TICK, '--ticks', '10'], { ...REAL, timeoutMs: 120000 });
  assert(byHow(callsOf(dir), 'step:gone'), `setup: never reached the lease loss (exit ${r.code})`);
  assert(r.code === 1, `exit ${r.code}, expected 1`);
  assert(events(dir, 'city_reset').length === 0, 'city_reset logged although lease-status could not be read');
  const lost = events(dir, 'control_lost');
  assert(lost.length >= 1 && lost.every((l) => l.afterTakeback !== true), `control_lost: ${JSON.stringify(lost)} (no takeback happened)`);
  assert(linesStarting(r.err, 'TAKEBACK:').length === 0, `TAKEBACK: on stderr with no takeback: ${show(r.err)}`);
  const lines = fileLines(path.join(dir, 'takebacks.log'));
  assert(lines === null || lines.length === 0, `takebackLog got lines with no takeback: ${JSON.stringify(lines)}`);
});

t(['DRV-13', 'DRV-12'], 'a 502, then the lease gone, but lease-status shows another session: no takeback, so no TAKEBACK: and nothing in takebackLog', async () => {
  const dir = setup({ rules: { steps: resetSteps({ leaseStatus: { stdout: OTHER } }) } });
  setCfg(path.join(dir, 'driver.json'), { takebackLog: 'takebacks.log' });
  const r = await run(dir, [...TICK, '--ticks', '8'], { ...REAL, timeoutMs: 90000 });
  assert(byHow(callsOf(dir), 'step:gone'), `setup: never reached the lease loss (exit ${r.code})`);
  assert(r.code === 1, `exit ${r.code}, expected 1`);
  assert(events(dir, 'reconnect').length === 0, 'reconnected although another session holds the lease');
  assert(linesStarting(r.err, 'TAKEBACK:').length === 0, `TAKEBACK: on stderr with no takeback: ${show(r.err)}`);
  const lines = fileLines(path.join(dir, 'takebacks.log'));
  assert(lines === null || lines.length === 0, `takebackLog got lines with no takeback: ${JSON.stringify(lines)}`);
});

t(['DRV-13', 'DRV-12', 'DRV-07'], 'six takebacks, then a 7th loss in the hour that DRV-12 does not take back: six TAKEBACK: lines, then one STOPPED:, on stderr and in takebackLog in that order; control_lost afterTakeback, exit 1', async () => {
  const steps = [{ id: 'five1', cmd: 'context', skip: 1, stderr: HTML_502 }];
  for (let k = 1; k <= 7; k++) {
    steps.push({ id: k === 7 ? 'gone7' : `gone${k}`, cmd: 'gather', after: `five${k}`, stderr: LEASE_GONE });
    steps.push({ id: `c${k}`, cmd: 'connect', after: `gone${k}`, pass: true });
    if (k < 7) steps.push({ id: `five${k + 1}`, cmd: 'context', after: `c${k}`, stderr: HTML_502 });
  }
  steps.push({ id: 'ls', cmd: 'lease-status', times: null, nobody: true });
  const dir = setup({ rules: { steps } });
  setCfg(path.join(dir, 'driver.json'), { takebackLog: 'takebacks.log' });
  const r = await run(dir, [...TICK, '--ticks', '60'], { ...REAL, timeoutMs: 5 * 60e3 });
  assert(events(dir, 'reconnect').filter((l) => l.because === 'city_reset' && l.ok === true).length === 6, `setup: not six takebacks: ${logOf(dir).map((l) => l.event).join(' ')}`);
  assertStoppedAfter(dir, r, 'step:gone7', '7th loss in the hour');
  const tb = linesStarting(r.err, 'TAKEBACK:');
  const st = linesStarting(r.err, 'STOPPED:');
  assert(tb.length === 6 && st.length === 1, `stderr: ${tb.length} TAKEBACK: and ${st.length} STOPPED: lines, expected 6 and 1: ${show(r.err)}`);
  assert(r.err.lastIndexOf(tb[5]) < r.err.indexOf(st[0]), 'STOPPED: came before the last TAKEBACK: on stderr');
  const lines = fileLines(path.join(dir, 'takebacks.log'));
  assert(lines && lines.length === 7, `takebackLog lines: ${JSON.stringify(lines)}; expected six TAKEBACK: lines then the STOPPED: line`);
  for (let k = 0; k < 6; k++) assert(carries(lines[k], tb[k]), `takebackLog line ${k + 1} is not stderr's TAKEBACK: line ${k + 1} with the time in front: ${JSON.stringify(lines[k])}`);
  assert(carries(lines[6], st[0]), `takebackLog's last line is not the STOPPED: line with the time in front: ${JSON.stringify(lines[6])}`);
});

// ---------- where the file is, and when it is read ----------
t(['DRV-13'], 'a relative takebackLog is taken from the config\'s folder: config in conf/, driver started from another folder, the line lands in conf/', async () => {
  // The folder by its real path: started through a symlink (macOS's /var ->
  // /private/var temp folders), driver.mjs exits 0 and does nothing at all.
  const dir = fs.realpathSync(setup({ rules: { steps: resetSteps() } }));
  const conf = path.join(dir, 'conf');
  const elsewhere = path.join(dir, 'elsewhere');
  fs.mkdirSync(conf); fs.mkdirSync(elsewhere);
  fs.renameSync(path.join(dir, 'driver.json'), path.join(conf, 'driver.json'));
  setCfg(path.join(conf, 'driver.json'), { takebackLog: 'takebacks.log' });
  const r = await run(dir, ['--config', path.join(conf, 'driver.json'), '--ticks', '6'], { ...REAL, timeoutMs: 90000, script: path.join(dir, 'driver.mjs'), cwd: elsewhere });
  const logDir = [conf, elsewhere, dir].find((d) => fs.existsSync(path.join(d, 'log.jsonl')));
  assert(logDir, `no log.jsonl in conf/, the working folder or the script's folder (exit ${r.code}): ${show(r.out)}`);
  const log = logOf(logDir);
  assert(byHow(callsOf(dir), 'step:gone'), `setup: never reached the lease loss (exit ${r.code}): ${show(r.out)}`);
  assert(log.some((l) => l.event === 'reconnect' && l.because === 'city_reset' && l.ok === true), `setup: no takeback; events: ${log.map((l) => l.event).join(' ')}`);
  const tb = linesStarting(r.err, 'TAKEBACK:');
  assert(tb.length === 1, `stderr TAKEBACK: lines: ${tb.length}`);
  const inConf = fileLines(path.join(conf, 'takebacks.log'));
  const inCwd = fileLines(path.join(elsewhere, 'takebacks.log'));
  const inScript = fileLines(path.join(dir, 'takebacks.log'));
  assert(inCwd === null, `takebackLog was taken from the working folder: ${path.join(elsewhere, 'takebacks.log')}`);
  assert(inScript === null, `takebackLog was taken from the script's folder, not the config's: ${path.join(dir, 'takebacks.log')}`);
  assert(inConf && inConf.length === 1 && carries(inConf[0], tb[0]), `conf/takebacks.log: ${JSON.stringify(inConf)} (expected the TAKEBACK: line)`);
});

t(['DRV-13'], 'takebackLog is read once, at start: renamed in driver.json mid-run, the takeback still goes to the file named at start', async () => {
  const dir = setup({ rules: { steps: resetSteps({ fiveSkip: 3 }) } });
  setCfg(path.join(dir, 'driver.json'), { takebackLog: 'first.log' });
  const p = start(dir, [...TICK, '--ticks', '10'], { ...REAL, timeoutMs: 120000 });
  await waitFor(() => events(dir, 'act').length >= 1, 30000, 'a first act');
  assert(!byHow(callsOf(dir), 'step:five'), 'setup: the 502 came before the edit');
  setCfg(path.join(dir, 'driver.json'), { takebackLog: 'second.log' });
  const r = await p.done;
  const log = logOf(dir);
  const calls = callsOf(dir);
  const edit = log.find((l) => l.event === 'config_changed' || l.event === 'config_error');
  const gone = byHow(calls, 'step:gone');
  assert(gone, `setup: never reached the lease loss (exit ${r.code})`);
  assert(!edit || Date.parse(edit.t) < gone.t, 'setup: the edit was read after the lease loss');
  assert(log.some((l) => l.event === 'reconnect' && l.because === 'city_reset' && l.ok === true), `setup: no takeback; events: ${log.map((l) => l.event).join(' ')}`);
  const changed = log.filter((l) => l.event === 'config_changed');
  assert(changed.some((l) => Array.isArray(l.needsRestart) && l.needsRestart.includes('takebackLog')), `no config_changed with takebackLog under needsRestart (log-format.md): ${JSON.stringify(changed)}`);
  const first = fileLines(path.join(dir, 'first.log'));
  const second = fileLines(path.join(dir, 'second.log'));
  assert(second === null || second.length === 0, `the takeback went to the takebackLog named mid-run (SKILL.md: "Read once, at start"): ${JSON.stringify(second)}`);
  assert(first && first.length === 1 && first[0].includes('TAKEBACK:'), `first.log (named at start): ${JSON.stringify(first)}`);
});

// ---------- the City never takes the reconnect: city_down, STOPPED ----------
t(['DRV-13', 'DRV-12'], 'a takeback whose reconnect the City answers 502 until the retries run out (CITY_STARTER_RESET_RETRY_MS 20 s): city_down, exit 1, TAKEBACK: then STOPPED: on stderr and in takebackLog', async () => {
  const steps = [...resetSteps(), { id: 'c502', cmd: 'connect', after: 'gone', times: null, stderr: HTML_502 }];
  const dir = setup({ rules: { steps } });
  setCfg(path.join(dir, 'driver.json'), { takebackLog: 'takebacks.log' });
  const r = await run(dir, [...TICK, '--ticks', '60'], { test: true, timeoutMs: 120000, extraEnv: { CITY_STARTER_RESET_RETRY_MS: '20000' } });
  const calls = callsOf(dir);
  const gone = byHow(calls, 'step:gone');
  assert(gone, `setup: never reached the lease loss (exit ${r.code})`);
  assert(r.signal == null, 'did not stop by itself within 120 s with the retries shortened to 20 s');
  assert(r.code === 1, `exit ${r.code}, expected 1 (city_down): ${show(r.out)}`);
  const down = events(dir, 'city_down');
  assert(down.length === 1, `city_down lines: ${down.length}; events: ${logOf(dir).map((l) => l.event).join(' ')}`);
  assert(events(dir, 'control_lost').length === 0, 'control_lost instead of city_down');
  const stop = events(dir, 'stop').pop();
  assert(stop && stop.why === 'city_down', `last stop line: ${JSON.stringify(stop)}`);
  const lastTry = calls.filter((c) => c.cmd === 'connect').pop();
  assert(Date.parse(down[0].t) >= lastTry.t, 'a connect after city_down');
  assertTakebackThenStopped(r, path.join(dir, 'takebacks.log'));
});

// ---------- long: the real 10 minutes ----------
t(['DRV-13', 'DRV-12'], 'long: a new City reset more than 10 minutes after a takeback is taken back again: two TAKEBACK: lines on stderr and in takebackLog, no STOPPED: (about 11 min)', async () => {
  const steps = [
    ...resetSteps(),
    { id: 'five2', cmd: 'context', after: 'gone', afterMs: 10 * 60e3 + 15e3, stderr: HTML_502 },
    { id: 'gone2', cmd: 'gather', after: 'five2', stderr: LEASE_GONE },
  ];
  const dir = setup({ rules: { steps } });
  setCfg(path.join(dir, 'driver.json'), { takebackLog: 'takebacks.log' });
  const p = start(dir, [...TICK, '--ticks', '400'], { ...REAL, timeoutMs: 15 * 60e3 });
  await waitFor(() => byHow(callsOf(dir), 'step:gone2') || p.child.exitCode != null, 13 * 60e3, 'the second lease loss').catch(() => {});
  await sleep(12000);
  p.child.kill('SIGTERM');
  const r = await p.done;
  const calls = callsOf(dir);
  const gone = byHow(calls, 'step:gone'); const gone2 = byHow(calls, 'step:gone2');
  assert(gone && gone2, `setup: the second lease loss never came (exit ${r.code}): ${JSON.stringify(logOf(dir).slice(-3))}`);
  assert(gone2.t - gone.t > 10 * 60e3, `setup: second loss only ${((gone2.t - gone.t) / 1000).toFixed(0)} s after the first`);
  const recon = events(dir, 'reconnect').filter((l) => l.because === 'city_reset' && l.ok === true);
  assert(recon.length === 2, `reconnects because city_reset: ${recon.length}, expected 2`);
  const resets = events(dir, 'city_reset');
  assert(resets.length === 2 && resets.every((l) => l.takeback === true), `city_reset lines: ${JSON.stringify(resets)}`);
  const tb = linesStarting(r.err, 'TAKEBACK:');
  assert(tb.length === 2, `stderr TAKEBACK: lines: ${tb.length}, expected 2; stderr: ${show(r.err)}`);
  assert(linesStarting(r.err, 'STOPPED:').length === 0, `STOPPED: although the second reset was taken back: ${show(r.err)}`);
  const lines = fileLines(path.join(dir, 'takebacks.log'));
  assert(lines && lines.length === 2 && carries(lines[0], tb[0]) && carries(lines[1], tb[1]), `takebackLog: ${JSON.stringify(lines)} (expected the two TAKEBACK: lines with the time in front)`);
}, { long: true });

// ---------- a bad takebackLog is refused at start (DRV-10's way) ----------
for (const [label, value] of [
  ['42 (a number)', 42],
  ['true', true],
  ['an object', { file: 'takebacks.log' }],
  ['a list', ['takebacks.log']],
]) {
  t(['DRV-13', 'DRV-10'], `takebackLog = ${label} is refused with exit 2, naming the setting, before any connect`, async () => {
    const dir = setup({ config: { takebackLog: value } });
    const r = await run(dir, ['--config', 'driver.json', '--ticks', '2'], { test: false, timeoutMs: 20000 });
    const sent = callsOf(dir).filter((c) => c.cmd === 'connect' || ACTIONS.includes(c.cmd));
    assert(sent.length === 0, `sent before refusing: ${brief(sent)}`);
    assert(r.code === 2, `exit ${r.code} (signal ${r.signal}), output: ${show(r.out)}`);
    assert(r.out.includes('takebackLog'), `message does not name takebackLog: ${show(r.out)}`);
  });
}
