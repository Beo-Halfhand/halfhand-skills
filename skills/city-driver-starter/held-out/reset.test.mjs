// Held-out tests: DRV-12, a City-wide lease reset (and where DRV-07 meets it).
// covers: DRV-12@0a45e9
//
// Written from README DRV-07 / DRV-12. DRV-12 0.5.0 (hash 0a45e9) replaced the
// 0.3/0.4 rule (8fd3bb: a 5xx in the 5 minutes before, a second reset within 10
// minutes stops it): after "lease is no longer active" it takes the agent back
// with NO 5xx needed, unless a real second owner shows: lease-status unreadable
// in 3 tries or naming a session it did not make; a loss with no City trouble
// since its own reconnect, within 2 minutes of it, or within 30 while none of
// its own actions was confirmed since; or 6 takebacks already in the last hour
// (kept in .takebacks.json across restarts). The retry window (each tick for up
// to 10 minutes, lease-status before each try, then city_down) and a refusal
// without City trouble (not retried) are unchanged. Also SKILL.md "Run it" ("One exception"),
// references/the-city.md ("The lease, and a City-wide reset"),
// references/log-format.md (city_reset, city_down, reconnect, control_lost,
// note) and references/troubleshooting.md ("not treated as a City reset", the
// 7th takeback in an hour). The City's helper is played by
// wrap-helper.mjs over the shipped fake City; `steps` give it a sequence:
// a 5xx, then "lease is no longer active", then what `lease-status` shows.
//
// Every run here uses a real 5 s tick and no CITY_STARTER_TEST: the 2- and
// 10-minute windows are wall-clock promises, and fake-city.md says --fast
// does not shorten the reset windows. The 2-minute window runs in the normal
// set (about 2.5 minutes each); tests marked `long` (5 to 11 minutes) run only
// with HELDOUT_LONG=1.
import fs from 'node:fs';
import path from 'node:path';
import { setup, world, run, start, callsOf, logOf, events, assert, brief, READS, ACTIONS, waitFor, sleep } from './lib.mjs';

export const tests = [];
const t = (ids, name, fn, extra = {}) => tests.push({ ids, name, fn, ...extra });

// The helper's own words (the same for a takeover and for a City restart).
export const LEASE_GONE = 'direct-control lease is no longer active; another controller may have claimed this agent. Pause the supervisor for that agent or connect to an unsupervised agent.';
// The gateway 502 of 2026-12-04: status, two spaces, an HTML page.
export const HTML_502 = [
  '502  <!DOCTYPE html>',
  '<html lang="en-US">',
  '<head><title>midnight.city | 502: Bad gateway</title></head>',
  '<body>',
  '<div class="cf-error-details">',
  '<span class="code-label">Error code 502</span>',
  '</div>',
  '</body>',
  '</html>',
].join('\n');
const NOBODY = { connected: false, lease: null };
const OTHER = { connected: true, expired: false, lease: { sessionId: 'someone-elses-session', agentId: 'agent-test-1' } };
const TICK = ['--config', 'driver.json'];
const REAL = { test: false };
const ALLOWED = [...READS, ...ACTIONS, 'lease-status'];

// The usual sequence: a 5xx on one call, then the lease is gone on the next gather.
function resetSteps({ fiveCmd = 'context', fiveErr = HTML_502, fiveSkip = 1, leaseStatus = { stdout: NOBODY }, leaseAfterMs = 0 } = {}) {
  const steps = [];
  if (fiveCmd) steps.push({ id: 'five', cmd: fiveCmd, skip: fiveSkip, stderr: fiveErr });
  steps.push({ id: 'gone', cmd: 'gather', ...(fiveCmd ? { after: 'five', afterMs: leaseAfterMs } : { skip: 1 }), stderr: LEASE_GONE });
  if (leaseStatus) steps.push({ id: 'ls', cmd: 'lease-status', times: null, ...leaseStatus });
  return steps;
}

const byHow = (calls, how) => calls.find((c) => c.how === how);
const indexOfEvent = (log, name, from = 0) => log.findIndex((l, i) => i >= from && l.event === name);
const nonReadsAfter = (calls, ms) => calls.filter((c) => c.t > ms && !READS.includes(c.cmd) && c.cmd !== 'lease-status');

// DRV-12: "reading lease-status first each time": between the lease loss (or the
// try before) and each reconnect try there is a lease-status read.
function assertLeaseStatusBeforeEachTry(calls, gone) {
  const conns = calls.filter((c) => c.cmd === 'connect' && c.t > gone.t);
  let prev = gone.end;
  for (const [i, c] of conns.entries()) {
    const ls = calls.filter((x) => x.cmd === 'lease-status' && x.t >= prev && x.t <= c.t);
    assert(ls.length >= 1, `reconnect try ${i + 1} (${new Date(c.t).toISOString()}) had no lease-status read before it, since the ${i ? 'try before' : 'lease loss'}`);
    prev = c.end;
  }
}

function assertOnlyAllowed(calls) {
  const bad = calls.filter((c) => !ALLOWED.includes(c.cmd));
  assert(bad.length === 0, `sent outside the documented list: ${brief(bad)}`);
}

// What a "reconnect once" run must show.
function assertReconnected(dir, r, { five = 502, count = 1 } = {}) {
  const calls = callsOf(dir);
  const log = logOf(dir);
  const gone = byHow(calls, 'step:gone');
  assert(gone, `the scenario never reached the lease loss (exit ${r.code}): ${brief(calls.slice(-8))}`);
  assert(events(dir, 'control_lost').length === 0, `control_lost after a City reset: ${JSON.stringify(events(dir, 'control_lost'))} ${JSON.stringify(events(dir, 'note').slice(-2))}`);
  const iReset = indexOfEvent(log, 'city_reset');
  assert(iReset >= 0, `no city_reset line; log events: ${log.map((l) => l.event).join(' ')}`);
  const reset = log[iReset];
  assert(five === null ? reset.after5xx === null : String(reset.after5xx) === String(five), `city_reset.after5xx = ${JSON.stringify(reset.after5xx)}, expected ${JSON.stringify(five)} (DRV-13: null when there was no 5xx in the 5 minutes before)`);
  const recons = log.filter((l) => l.event === 'reconnect' && l.because === 'city_reset' && l.ok === true);
  assert(recons.length === count, `reconnects because city_reset with ok: true: ${recons.length}, expected ${count}; events: ${log.map((l) => l.event).join(' ')}`);
  const iRe = log.findIndex((l, i) => i > iReset && l.event === 'reconnect' && l.because === 'city_reset');
  assert(iRe > iReset, `no reconnect with because "city_reset" after city_reset: ${JSON.stringify(log.slice(iReset, iReset + 4))}`);
  assert(log[iRe].ok === true, `reconnect after the reset: ${JSON.stringify(log[iRe])}`);
  const ls = calls.filter((c) => c.cmd === 'lease-status');
  assert(ls.length >= 1 && ls[0].t >= gone.t, `lease-status was not read after the lease loss (DRV-12: it decides on lease-status): ${brief(ls)}`);
  const conn = calls.filter((c) => c.cmd === 'connect' && c.t > gone.t);
  assert(conn.length >= 1 && conn[0].t >= ls[0].t, `no connect after the lease loss and the lease-status read: ${brief(calls.filter((c) => c.t >= gone.t).slice(0, 6))}`);
  const goodConn = conn.find((c) => c.code === 0);
  assert(goodConn, 'no connect after the reset succeeded');
  assert(calls.some((c) => c.t > goodConn.t && c.cmd === 'gather'), 'it did not go back to work after reconnecting');
  assert(r.code === 0, `exit ${r.code} at the end of --ticks after a City reset it rode out: ${r.out.slice(0, 300)}`);
  assertOnlyAllowed(calls);
  return { calls, log, reset, gone };
}

// What "otherwise it stops as in DRV-07" must show.
function assertStoppedAsControlLost(dir, r, why) {
  const calls = callsOf(dir);
  const log = logOf(dir);
  const gone = byHow(calls, 'step:gone') || byHow(calls, 'step:gone2');
  assert(gone, `the scenario never reached the lease loss (exit ${r.code}): ${brief(calls.slice(-8))}`);
  assert(r.signal == null, `still running after the test's time limit (killed): it did not stop (${why})`);
  assert(r.code === 1, `exit ${r.code}, expected 1 (${why}): ${r.out.slice(0, 300)}`);
  const iLost = indexOfEvent(log, 'control_lost');
  assert(iLost >= 0, `no control_lost line (${why}); events: ${log.map((l) => l.event).join(' ')}`);
  const re = calls.filter((c) => c.t > gone.t && c.cmd === 'connect');
  assert(re.length === 0, `reconnected (${why}): ${brief(re)}`);
  const stop = events(dir, 'stop').pop();
  assert(stop && stop.why === 'control', `last stop line: ${JSON.stringify(stop)} (log-format: stop why "control")`);
  assertOnlyAllowed(calls);
  return { calls, log, iLost, gone };
}

// log-format control_lost / troubleshooting: a `note` just before says it was not treated as a City reset, and why.
function assertNoteBefore(log, iLost, reason) {
  const notes = log.slice(0, iLost).filter((l) => l.event === 'note');
  const n = notes.pop();
  assert(n, `no note line before control_lost (log-format: "a note just before says why")`);
  const text = String(n.note ?? '');
  assert(/not treated as a City reset/i.test(text), `the note before control_lost does not say "not treated as a City reset" (troubleshooting.md): ${JSON.stringify(text)}`);
  assert(reason.test(text), `the note does not say why (${reason}): ${JSON.stringify(text)}`);
}

// ---------- DRV-12: it reconnects once ----------
t(['DRV-12'], 'the 12-04 shape: a gateway 502 (HTML page) on a read, then "lease is no longer active", lease-status nobody: city_reset, reconnect because city_reset, work goes on, exit 0', async () => {
  const dir = setup({ rules: { steps: resetSteps() } });
  const r = await run(dir, [...TICK, '--ticks', '6'], { ...REAL, timeoutMs: 90000 });
  const { calls, reset, gone } = assertReconnected(dir, r);
  const five = byHow(calls, 'step:five');
  assert(typeof reset.secondsAfter5xx === 'number', `city_reset.secondsAfter5xx = ${JSON.stringify(reset.secondsAfter5xx)}`);
  const real = (gone.end - five.end) / 1000;
  assert(Math.abs(reset.secondsAfter5xx - real) <= 3, `city_reset.secondsAfter5xx = ${reset.secondsAfter5xx}, but the 502 came ${real.toFixed(1)} s before the lease loss`);
  assert(reset.error && /no longer active/.test(reset.error), `city_reset.error = ${JSON.stringify(reset.error)}`);
  assert(reset.note, 'city_reset has no note');
});
t(['DRV-12'], 'a plain "503 Service Unavailable" on a gather, then the lease is gone on the next gather: reconnects once', async () => {
  const dir = setup({ rules: { steps: resetSteps({ fiveCmd: 'gather', fiveErr: '503 Service Unavailable', fiveSkip: 1 }) } });
  const r = await run(dir, [...TICK, '--ticks', '6'], { ...REAL, timeoutMs: 90000 });
  assertReconnected(dir, r, { five: 503 });
});
t(['DRV-12'], 'a "500 Internal Server Error" on an inventory read counts as the 5xx too: reconnects once', async () => {
  const dir = setup({ rules: { steps: resetSteps({ fiveCmd: 'inventory', fiveErr: '500 Internal Server Error' }) } });
  const r = await run(dir, [...TICK, '--ticks', '6'], { ...REAL, timeoutMs: 90000 });
  assertReconnected(dir, r, { five: 500 });
});
t(['DRV-12'], 'lease-status shows our own session (not "another" one): reconnects once (strict reading of "no other session")', async () => {
  const dir = setup({ rules: { steps: resetSteps({ leaseStatus: { own: true } }) } });
  const r = await run(dir, [...TICK, '--ticks', '6'], { ...REAL, timeoutMs: 90000 });
  assertReconnected(dir, r);
});
t(['DRV-12'], 'the reconnect is answered 502 twice, then works: tried each tick, then reconnect because city_reset with retried: true', async () => {
  const steps = [...resetSteps(), { id: 'c502', cmd: 'connect', after: 'gone', times: 2, stderr: HTML_502 }];
  const dir = setup({ rules: { steps } });
  const r = await run(dir, [...TICK, '--ticks', '9'], { ...REAL, timeoutMs: 120000 });
  const { calls, log } = assertReconnected(dir, r);
  const gone = byHow(calls, 'step:gone');
  const conns = calls.filter((c) => c.cmd === 'connect' && c.t > gone.t);
  assert(conns.length === 3 && conns[0].code === 1 && conns[1].code === 1 && conns[2].code === 0, `connects after the reset: ${brief(conns)}`);
  for (let i = 1; i < conns.length; i++) {
    const gap = (conns[i].t - conns[i - 1].end) / 1000;
    assert(gap >= 2 && gap <= 11, `connect ${i + 1} came ${gap.toFixed(1)} s after the one before (tickSeconds 5: "tried each tick")`);
  }
  assertLeaseStatusBeforeEachTry(calls, gone);
  const re = log.find((l) => l.event === 'reconnect' && l.because === 'city_reset' && l.ok === true);
  assert(re.retried === true, `reconnect line: ${JSON.stringify(re)} (log-format: retried: true when it took more than one try)`);
  assert(nonReadsAfter(calls, gone.end).filter((c) => c.t < conns[2].t && c.cmd !== 'connect').length === 0, `sent actions while not connected: ${brief(nonReadsAfter(calls, gone.end).filter((c) => c.t < conns[2].t))}`);
});
t(['DRV-12'], 'while the City keeps answering the reconnect with 502, it keeps trying each tick and does not stop or call it control_lost (first 35 s)', async () => {
  const steps = [...resetSteps(), { id: 'c502', cmd: 'connect', after: 'gone', times: null, stderr: HTML_502 }];
  const dir = setup({ rules: { steps } });
  const p = start(dir, [...TICK, '--ticks', '500'], { ...REAL, timeoutMs: 120000 });
  await waitFor(() => byHow(callsOf(dir), 'step:gone'), 30000, 'the lease loss');
  const gone = byHow(callsOf(dir), 'step:gone');
  await sleep(35000);
  const exited = p.child.exitCode != null;
  const calls = callsOf(dir);
  p.child.kill('SIGTERM');
  await p.done;
  const conns = calls.filter((c) => c.cmd === 'connect' && c.t > gone.t);
  assert(!exited, `it stopped within 35 s of the reset (DRV-12: tried each tick for up to 10 minutes): ${JSON.stringify(logOf(dir).slice(-3))}`);
  assert(conns.length >= 5, `only ${conns.length} reconnect tries in 35 s at a 5 s tick: ${brief(conns)}`);
  assert(events(dir, 'control_lost').length === 0, `control_lost while the City answered 502: ${JSON.stringify(events(dir, 'control_lost'))}`);
  assert(events(dir, 'city_down').length === 0, 'city_down within 35 s');
  assertLeaseStatusBeforeEachTry(calls, gone);
});
t(['DRV-12', 'DRV-07'], 'while retrying after a 502 to the reconnect, lease-status starts showing another session: control_lost, exit 1, no further connect', async () => {
  const steps = [
    { id: 'five', cmd: 'context', skip: 1, stderr: HTML_502 },
    { id: 'gone', cmd: 'gather', after: 'five', stderr: LEASE_GONE },
    { id: 'ls1', cmd: 'lease-status', times: 1, stdout: NOBODY },
    { id: 'c502', cmd: 'connect', after: 'gone', times: null, stderr: HTML_502 },
    { id: 'ls2', cmd: 'lease-status', after: 'c502', times: null, stdout: OTHER },
  ];
  const dir = setup({ rules: { steps } });
  const r = await run(dir, [...TICK, '--ticks', '12'], { ...REAL, timeoutMs: 120000 });
  const calls = callsOf(dir);
  const gone = byHow(calls, 'step:gone');
  assert(gone && byHow(calls, 'step:c502'), `never reached a failed reconnect (exit ${r.code}): ${brief(calls.slice(-8))}`);
  assert(byHow(calls, 'step:ls2'), `lease-status was not read again after the failed reconnect: ${brief(calls.filter((c) => c.t > gone.t))}`);
  assert(r.signal == null && r.code === 1, `exit ${r.code} signal ${r.signal}, expected exit 1`);
  assert(events(dir, 'control_lost').length >= 1, `no control_lost; events: ${logOf(dir).map((l) => l.event).join(' ')}`);
  assert(events(dir, 'city_down').length === 0, 'city_down instead of control_lost');
  const ls2 = byHow(calls, 'step:ls2');
  const after = calls.filter((c) => c.cmd === 'connect' && c.t > ls2.t);
  assert(after.length === 0, `connected after lease-status showed another session: ${brief(after)}`);
  assert(calls.filter((c) => c.cmd === 'connect' && c.t > gone.t).length === 1, `reconnect tries: ${brief(calls.filter((c) => c.cmd === 'connect' && c.t > gone.t))}`);
});
t(['DRV-12', 'DRV-07'], 'while retrying after a 502 to the reconnect, the next try is refused without a 5xx ("403 Forbidden"): control_lost, exit 1, not retried', async () => {
  const steps = [
    ...resetSteps(),
    { id: 'c502', cmd: 'connect', after: 'gone', times: 1, stderr: HTML_502 },
    { id: 'c403', cmd: 'connect', after: 'c502', times: null, stderr: '403 Forbidden: this agent is controlled by another session' },
  ];
  const dir = setup({ rules: { steps } });
  const r = await run(dir, [...TICK, '--ticks', '12'], { ...REAL, timeoutMs: 120000 });
  const calls = callsOf(dir);
  assert(byHow(calls, 'step:c403'), `never reached the refused try (exit ${r.code}): ${brief(calls.slice(-8))}`);
  assert(r.signal == null && r.code === 1, `exit ${r.code} signal ${r.signal}, expected 1`);
  assert(events(dir, 'control_lost').length >= 1, `no control_lost; events: ${logOf(dir).map((l) => l.event).join(' ')}`);
  const tries = calls.filter((c) => c.how === 'step:c403');
  assert(tries.length === 1, `the refused reconnect was retried: ${brief(tries)}`);
});

// ---------- DRV-12 0.5.0: no 5xx needed ----------
t(['DRV-12'], 'no 5xx at all before "lease is no longer active", lease-status nobody: it takes the agent back (city_reset with after5xx null, reconnect because city_reset, the gather sent again), exit 0', async () => {
  const dir = setup({ rules: { steps: resetSteps({ fiveCmd: null }) } });
  const r = await run(dir, [...TICK, '--ticks', '6'], { ...REAL, timeoutMs: 90000 });
  const { reset } = assertReconnected(dir, r, { five: null });
  assert(reset.call5xx === null && reset.secondsAfter5xx === null, `city_reset call5xx / secondsAfter5xx with no 5xx: ${JSON.stringify(reset)} (DRV-13: each null when there was none)`);
  assert(events(dir, 'note').every((n) => !/not treated as a City reset/i.test(String(n.note))), 'a "not treated as a City reset" note in a run that took the agent back');
});
t(['DRV-12'], 'a 4xx ("400 Bad Request") before the lease loss is not City trouble, but no 5xx is needed now: it takes the agent back, after5xx null, exit 0', async () => {
  const dir = setup({ rules: { steps: resetSteps({ fiveErr: '400 Bad Request' }) } });
  const r = await run(dir, [...TICK, '--ticks', '6'], { ...REAL, timeoutMs: 90000 });
  assertReconnected(dir, r, { five: null });
});

// ---------- DRV-12: a real second owner shows, so it stops as in DRV-07 ----------
t(['DRV-12', 'DRV-07'], 'a 502 before, but lease-status shows another session: control_lost, exit 1, no reconnect, a note says why', async () => {
  const dir = setup({ rules: { steps: resetSteps({ leaseStatus: { stdout: OTHER } }) } });
  const r = await run(dir, [...TICK, '--ticks', '8'], { ...REAL, timeoutMs: 90000 });
  const { log, iLost, calls } = assertStoppedAsControlLost(dir, r, 'another session');
  assert(calls.some((c) => c.cmd === 'lease-status'), 'lease-status was never read');
  assert(events(dir, 'city_reset').length === 0, 'city_reset logged although another session holds the lease');
  assertNoteBefore(log, iLost, /session|lease file|lease-status/i);
});
t(['DRV-12', 'DRV-07'], 'no 5xx, and lease-status shows another session: control_lost, exit 1, no reconnect, a note says why', async () => {
  const dir = setup({ rules: { steps: resetSteps({ fiveCmd: null, leaseStatus: { stdout: OTHER } }) } });
  const r = await run(dir, [...TICK, '--ticks', '8'], { ...REAL, timeoutMs: 90000 });
  const { log, iLost } = assertStoppedAsControlLost(dir, r, 'another session, no 5xx');
  assert(events(dir, 'city_reset').length === 0, 'city_reset logged although another session holds the lease');
  assertNoteBefore(log, iLost, /session|lease file|lease-status/i);
});
t(['DRV-12', 'DRV-07'], 'lease-status fails every time: "cannot be read in 3 tries": at least 3 reads, then control_lost, exit 1, no reconnect', async () => {
  const dir = setup({ rules: { steps: resetSteps({ leaseStatus: { stderr: 'lease-status: EACCES: permission denied' } }) } });
  const r = await run(dir, [...TICK, '--ticks', '10'], { ...REAL, timeoutMs: 120000 });
  const { calls, gone } = assertStoppedAsControlLost(dir, r, 'lease-status failed');
  const ls = calls.filter((c) => c.cmd === 'lease-status' && c.t >= gone.t);
  assert(ls.length >= 3, `lease-status was tried ${ls.length} time(s) before it stopped (DRV-12: "cannot be read in 3 tries"): ${brief(ls)}`);
});
t(['DRV-12', 'DRV-07'], 'lease-status prints something that is not JSON every time: at least 3 tries, then control_lost, exit 1, no reconnect', async () => {
  const dir = setup({ rules: { steps: resetSteps({ leaseStatus: { stdout: 'Usage: mcity-control.mjs <command>\n' } }) } });
  const r = await run(dir, [...TICK, '--ticks', '10'], { ...REAL, timeoutMs: 120000 });
  const { calls, gone } = assertStoppedAsControlLost(dir, r, 'lease-status junk');
  const ls = calls.filter((c) => c.cmd === 'lease-status' && c.t >= gone.t);
  assert(ls.length >= 3, `lease-status was tried ${ls.length} time(s) before it stopped (DRV-12: "cannot be read in 3 tries"): ${brief(ls)}`);
});
t(['DRV-12'], 'lease-status fails twice, then answers nobody: read on the third try, so it takes the agent back, exit 0', async () => {
  const steps = [
    { id: 'gone', cmd: 'gather', skip: 1, stderr: LEASE_GONE },
    { id: 'lsbad', cmd: 'lease-status', times: 2, stderr: 'lease-status: EBUSY: resource busy or locked' },
    { id: 'ls', cmd: 'lease-status', after: 'lsbad', times: null, stdout: NOBODY },
  ];
  const dir = setup({ rules: { steps } });
  const r = await run(dir, [...TICK, '--ticks', '8'], { ...REAL, timeoutMs: 120000 });
  const calls = callsOf(dir);
  assert(calls.filter((c) => c.how === 'step:lsbad').length === 2 && byHow(calls, 'step:ls'), `setup: lease-status reads: ${brief(calls.filter((c) => c.cmd === 'lease-status'))}`);
  assertReconnected(dir, r, { five: null });
});
t(['DRV-12', 'DRV-07'], 'after a takeback (no 5xx), the lease words again one tick later with no City trouble since the reconnect (within 2 minutes): control_lost, exit 1, no second reconnect, a note says why', async () => {
  const steps = [...resetSteps({ fiveCmd: null }), { id: 'gone2', cmd: 'gather', after: 'gone', skip: 1, stderr: LEASE_GONE }];
  const dir = setup({ rules: { steps } });
  const r = await run(dir, [...TICK, '--ticks', '12'], { ...REAL, timeoutMs: 120000 });
  const calls = callsOf(dir);
  const gone2 = byHow(calls, 'step:gone2');
  assert(gone2, `the scenario never reached the second loss (exit ${r.code}): ${brief(calls.slice(-10))}`);
  assert(events(dir, 'reconnect').filter((l) => l.because === 'city_reset' && l.ok === true).length === 1, `setup: the first loss was not taken back once: ${logOf(dir).map((l) => l.event).join(' ')}`);
  const good = calls.find((c) => c.cmd === 'connect' && c.code === 0 && c.t > byHow(calls, 'step:gone').t);
  assert(gone2.t - good.end < 120e3, `setup: the second loss came ${((gone2.t - good.end) / 1000).toFixed(0)} s after the reconnect`);
  assert(r.signal == null && r.code === 1, `exit ${r.code} signal ${r.signal}, expected exit 1`);
  assert(calls.filter((c) => c.cmd === 'connect' && c.t > gone2.t).length === 0, `reconnected after the second loss: ${brief(calls.filter((c) => c.t > gone2.t))}`);
  const log = logOf(dir);
  const iLost = indexOfEvent(log, 'control_lost');
  assert(iLost >= 0, 'no control_lost line after the second loss');
  assertNoteBefore(log, iLost, /2 ?min|minute|soon|again|reconnect/i);
  const stop = events(dir, 'stop').pop();
  assert(stop && stop.why === 'control', `last stop line: ${JSON.stringify(stop)}`);
});
t(['DRV-12'], 'after a takeback, a 502 since the reconnect and then the lease words again (seconds later): City trouble since its own reconnect, so it takes the agent back again (two reconnects), exit 0', async () => {
  const steps = [
    ...resetSteps(),
    { id: 'c1', cmd: 'connect', after: 'gone', pass: true },
    { id: 'five2', cmd: 'context', after: 'c1', stderr: HTML_502 },
    { id: 'gone2', cmd: 'gather', after: 'five2', stderr: LEASE_GONE },
  ];
  const dir = setup({ rules: { steps } });
  const r = await run(dir, [...TICK, '--ticks', '12'], { ...REAL, timeoutMs: 150000 });
  const calls = callsOf(dir);
  const gone2 = byHow(calls, 'step:gone2');
  assert(gone2, `the scenario never reached the second loss (exit ${r.code}): ${brief(calls.slice(-10))}`);
  assertReconnected(dir, r, { count: 2 });
  assert(calls.some((c) => c.cmd === 'connect' && c.code === 0 && c.t > gone2.t), `no good reconnect after the second loss: ${brief(calls.filter((c) => c.t > gone2.t))}`);
});
t(['DRV-12', 'DRV-07'], 'the 2-minute window: the lease words again about 2.5 minutes after a takeback, no City trouble since, but gathers confirmed since: taken back again, exit 0 (about 3 min)', async () => {
  const steps = [
    ...resetSteps({ fiveCmd: null }),
    { id: 'c1', cmd: 'connect', after: 'gone', pass: true },
    { id: 'gone2', cmd: 'gather', after: 'c1', afterMs: 150e3, stderr: LEASE_GONE },
  ];
  const dir = setup({ rules: { steps } });
  const r = await run(dir, [...TICK, '--ticks', '45'], { ...REAL, timeoutMs: 6 * 60e3 });
  const calls = callsOf(dir);
  const c1 = byHow(calls, 'pass:c1'); const gone2 = byHow(calls, 'step:gone2');
  assert(c1 && gone2, `setup: never reached the second loss (exit ${r.code}): ${JSON.stringify(logOf(dir).slice(-4))}`);
  assert(gone2.t - c1.end > 120e3, `setup: the second loss came only ${((gone2.t - c1.end) / 1000).toFixed(0)} s after the reconnect`);
  const conf = events(dir, 'act').filter((l) => l.result === 'confirmed' && Date.parse(l.t) > c1.end && Date.parse(l.t) < gone2.t);
  assert(conf.length >= 1, 'setup: no action confirmed between the takeback and the second loss');
  assertReconnected(dir, r, { five: null, count: 2 });
});
t(['DRV-12', 'DRV-07'], 'the 30-minute part: the lease words again about 2.5 minutes after a takeback, no City trouble since and no action of its own confirmed since (every gather pending): control_lost, exit 1 (about 3 min)', async () => {
  const steps = [
    ...resetSteps({ fiveCmd: null }),
    { id: 'c1', cmd: 'connect', after: 'gone', pass: true },
    { id: 'gone2', cmd: 'gather', after: 'c1', afterMs: 150e3, stderr: LEASE_GONE },
  ];
  // fake-city.md: alwaysPending: the gather always comes back pending and does nothing.
  const dir = setup({ w: world({ alwaysPending: ['pine_logs'] }), rules: { steps } });
  const r = await run(dir, [...TICK, '--ticks', '60'], { ...REAL, timeoutMs: 6 * 60e3 });
  const calls = callsOf(dir);
  const c1 = byHow(calls, 'pass:c1'); const gone2 = byHow(calls, 'step:gone2');
  assert(c1 && gone2, `setup: never reached the second loss (exit ${r.code}): ${JSON.stringify(logOf(dir).slice(-4))}`);
  assert(gone2.t - c1.end > 120e3, `setup: the second loss came only ${((gone2.t - c1.end) / 1000).toFixed(0)} s after the reconnect`);
  const conf = logOf(dir).filter((l) => ((l.event === 'act' && l.result === 'confirmed') || l.event === 'confirmed_by_bag') && Date.parse(l.t) > c1.t);
  assert(conf.length === 0, `setup: an action was confirmed after the takeback: ${JSON.stringify(conf)}`);
  assert(events(dir, 'reconnect').filter((l) => l.because === 'city_reset' && l.ok === true).length === 1, 'setup: the first loss was not taken back');
  assert(r.signal == null && r.code === 1, `exit ${r.code} signal ${r.signal}, expected 1 (lost again within 30 minutes with nothing confirmed since)`);
  assert(events(dir, 'control_lost').length >= 1, `no control_lost; events: ${logOf(dir).map((l) => l.event).join(' ')}`);
  assert(calls.filter((c) => c.cmd === 'connect' && c.t > gone2.t).length === 0, 'reconnected after the second loss');
  const log = logOf(dir);
  assertNoteBefore(log, indexOfEvent(log, 'control_lost'), /confirm|30 ?min|minute|again|reconnect/i);
});

// DRV-12: "it already took the agent back 6 times in the last hour (counted across restarts: .takebacks.json)".
// Each loss has a 502 after the reconnect before it, so only the hour's count can stop it.
function cycleSteps(n) {
  const steps = [{ id: 'five1', cmd: 'context', skip: 1, stderr: HTML_502 }];
  for (let k = 1; k <= n; k++) {
    steps.push({ id: `gone${k}`, cmd: 'gather', after: `five${k}`, stderr: LEASE_GONE });
    steps.push({ id: `c${k}`, cmd: 'connect', after: `gone${k}`, pass: true });
    if (k < n) steps.push({ id: `five${k + 1}`, cmd: 'context', after: `c${k}`, stderr: HTML_502 });
  }
  steps.push({ id: 'ls', cmd: 'lease-status', times: null, stdout: NOBODY });
  return steps;
}
function resetRules(dir, steps) {
  for (const f of ['rules.json.steps', 'rules.json.count']) fs.rmSync(path.join(dir, f), { force: true });
  fs.writeFileSync(path.join(dir, 'rules.json'), JSON.stringify({ steps }));
}
t(['DRV-12', 'DRV-07'], 'six takebacks in one run (a 502 before each loss): the 7th loss in the hour stops it: control_lost, exit 1, no 7th reconnect, a note says why', async () => {
  const dir = setup({ rules: { steps: cycleSteps(7) } });
  const r = await run(dir, [...TICK, '--ticks', '60'], { ...REAL, timeoutMs: 5 * 60e3 });
  const calls = callsOf(dir);
  const gone7 = byHow(calls, 'step:gone7');
  assert(gone7, `setup: never reached the 7th loss (exit ${r.code}): ${logOf(dir).map((l) => l.event).join(' ')}`);
  const recon = events(dir, 'reconnect').filter((l) => l.because === 'city_reset' && l.ok === true);
  assert(recon.length === 6, `reconnects because city_reset: ${recon.length}, expected 6`);
  assert(r.signal == null && r.code === 1, `exit ${r.code} signal ${r.signal}, expected 1`);
  assert(calls.filter((c) => c.cmd === 'connect' && c.t > gone7.t).length === 0, 'reconnected after the 7th loss');
  const log = logOf(dir);
  const iLost = indexOfEvent(log, 'control_lost');
  assert(iLost >= 0, 'no control_lost after the 7th loss');
  assertNoteBefore(log, iLost, /6|six|7th|seventh|hour/i);
  assert(fs.existsSync(path.join(dir, '.takebacks.json')), 'no .takebacks.json in the driver\'s folder (DRV-12: "the times are kept in .takebacks.json in its folder")');
});
t(['DRV-12', 'DRV-07'], 'the hour\'s count is kept across restarts: 4 takebacks, the run ends, a new run takes back 2 more, and its 3rd loss (the 7th in the hour) stops it', async () => {
  const dir = setup({ rules: { steps: cycleSteps(4) } });
  const r1 = await run(dir, [...TICK, '--ticks', '14'], { ...REAL, timeoutMs: 3 * 60e3 });
  const n1 = events(dir, 'reconnect').filter((l) => l.because === 'city_reset' && l.ok === true).length;
  assert(byHow(callsOf(dir), 'pass:c4') && n1 === 4 && r1.code === 0, `setup: the first run did not take the agent back 4 times and end (exit ${r1.code}, ${n1} takebacks): ${logOf(dir).map((l) => l.event).join(' ')}`);
  assert(fs.existsSync(path.join(dir, '.takebacks.json')), 'no .takebacks.json after the first run');
  const logLen = logOf(dir).length;
  fs.renameSync(path.join(dir, 'calls.jsonl'), path.join(dir, 'calls-run1.jsonl'));
  resetRules(dir, cycleSteps(3));
  const r2 = await run(dir, [...TICK, '--ticks', '40'], { ...REAL, timeoutMs: 4 * 60e3 });
  const log2 = logOf(dir).slice(logLen);
  const calls = callsOf(dir);
  const gone3 = byHow(calls, 'step:gone3');
  assert(gone3, `setup: the second run never reached its 3rd loss (exit ${r2.code}): ${log2.map((l) => l.event).join(' ')}`);
  const recon2 = log2.filter((l) => l.event === 'reconnect' && l.because === 'city_reset' && l.ok === true);
  assert(recon2.length === 2, `the second run took the agent back ${recon2.length} times, expected 2 (4 + 2 = 6 in the hour, then stop)`);
  assert(r2.signal == null && r2.code === 1, `second run: exit ${r2.code} signal ${r2.signal}, expected 1`);
  assert(log2.some((l) => l.event === 'control_lost'), `second run: no control_lost; events: ${log2.map((l) => l.event).join(' ')}`);
  assert(calls.filter((c) => c.cmd === 'connect' && c.t > gone3.t).length === 0, 'reconnected after the 7th loss in the hour');
  const first = log2.find((l) => l.event === 'city_reset');
  assert(first && typeof first.takebacksLastHour === 'number' && first.takebacksLastHour >= 4, `the second run's first city_reset says takebacksLastHour ${JSON.stringify(first && first.takebacksLastHour)} (log-format: from .takebacks.json, so across restarts; 4 came before)`);
});

t(['DRV-07', 'DRV-12'], 'a 502, then "control session changed" (not the lease words): still control_lost, exit 1, no reconnect (DRV-12 is only about "lease is no longer active")', async () => {
  const steps = [
    { id: 'five', cmd: 'context', skip: 1, stderr: HTML_502 },
    { id: 'gone', cmd: 'gather', after: 'five', stderr: 'control session changed' },
    { id: 'ls', cmd: 'lease-status', times: null, stdout: NOBODY },
  ];
  const dir = setup({ rules: { steps } });
  const r = await run(dir, [...TICK, '--ticks', '8'], { ...REAL, timeoutMs: 90000 });
  assertStoppedAsControlLost(dir, r, 'control session changed after a 502');
  assert(events(dir, 'city_reset').length === 0, 'city_reset logged for "control session changed"');
});
t(['DRV-12', 'DRV-07'], 'after a City reset, the first reconnect is refused without a 5xx ("another controller has this agent"): not retried, control_lost, exit 1', async () => {
  const steps = [...resetSteps(), { id: 'cref', cmd: 'connect', after: 'gone', times: null, stderr: 'control_lost: another controller has this agent' }];
  const dir = setup({ rules: { steps } });
  const r = await run(dir, [...TICK, '--ticks', '10'], { ...REAL, timeoutMs: 120000 });
  const calls = callsOf(dir);
  const gone = byHow(calls, 'step:gone');
  assert(gone, `never reached the lease loss (exit ${r.code})`);
  const conns = calls.filter((c) => c.cmd === 'connect' && c.t > gone.t);
  assert(r.code === 1, `exit ${r.code}`);
  assert(events(dir, 'control_lost').length >= 1, `no control_lost; events: ${logOf(dir).map((l) => l.event).join(' ')}`);
  assert(conns.length === 1, `connects after the refusal: ${brief(conns)}`);
});

// ---------- DRV-12: lease-status is read only after the lease words ----------
t(['DRV-12'], 'a 502 with no lease loss changes nothing: no lease-status read, no city_reset, no reconnect, exit 0', async () => {
  const dir = setup({ rules: { steps: [{ id: 'five', cmd: 'context', skip: 1, times: 2, stderr: HTML_502 }, { id: 'ls', cmd: 'lease-status', times: null, stdout: NOBODY }] } });
  const r = await run(dir, [...TICK, '--ticks', '5'], { ...REAL, timeoutMs: 90000 });
  const calls = callsOf(dir);
  assert(byHow(calls, 'step:five'), 'the 502 was never served');
  assert(r.code === 0, `exit ${r.code}: ${r.out.slice(0, 200)}`);
  assert(!calls.some((c) => c.cmd === 'lease-status'), `lease-status read without a lease loss (README: "only after the City says a lease is no longer active"): ${brief(calls.filter((c) => c.cmd === 'lease-status'))}`);
  assert(events(dir, 'city_reset').length === 0 && events(dir, 'reconnect').length === 0, 'city_reset or reconnect without a lease loss');
  assert(calls.filter((c) => c.cmd === 'connect').length === 1, `connects: ${brief(calls.filter((c) => c.cmd === 'connect'))}`);
});

// ---------- long: the windows themselves (HELDOUT_LONG=1) ----------
t(['DRV-12', 'DRV-13'], 'long: a 502 more than 5 minutes before the lease loss is no longer "the City\'s last 5xx in the 5 minutes before": it still takes the agent back (no 5xx needed), with after5xx null (about 6 min)', async () => {
  const dir = setup({ rules: { steps: resetSteps({ leaseAfterMs: 5 * 60e3 + 20e3 }) } });
  const p = start(dir, [...TICK, '--ticks', '200'], { ...REAL, timeoutMs: 9 * 60e3 });
  await waitFor(() => events(dir, 'reconnect').length || events(dir, 'control_lost').length || p.child.exitCode != null, 8 * 60e3, 'a reconnect or a stop').catch(() => {});
  await sleep(7000);
  p.child.kill('SIGTERM');
  const r = await p.done;
  const calls = callsOf(dir);
  const five = byHow(calls, 'step:five'); const gone = byHow(calls, 'step:gone');
  assert(five && gone && gone.t - five.end > 5 * 60e3, `setup: the lease loss did not come more than 5 min after the 502 (${five && gone ? ((gone.t - five.end) / 1000).toFixed(0) + ' s' : 'missing'})`);
  assert(events(dir, 'control_lost').length === 0, `control_lost with no second owner shown: ${JSON.stringify(events(dir, 'note').slice(-1))}`);
  assert(events(dir, 'reconnect').some((l) => l.because === 'city_reset' && l.ok === true), `no reconnect because city_reset (exit ${r.code})`);
  const reset = events(dir, 'city_reset')[0];
  assert(reset && reset.after5xx === null && reset.call5xx === null && reset.secondsAfter5xx === null, `city_reset with the only 5xx more than 5 minutes old: ${JSON.stringify(reset)} (DRV-13: each null when there was none in the 5 minutes before)`);
}, { long: true });
t(['DRV-12', 'DRV-13'], 'long: a 502 4 minutes before the lease loss is inside the 5 minutes: reconnects, after5xx 502 (about 5 min)', async () => {
  const dir = setup({ rules: { steps: resetSteps({ leaseAfterMs: 4 * 60e3 }) } });
  const p = start(dir, [...TICK, '--ticks', '200'], { ...REAL, timeoutMs: 9 * 60e3 });
  await waitFor(() => events(dir, 'reconnect').length || events(dir, 'control_lost').length || p.child.exitCode != null, 7 * 60e3, 'a reconnect or a stop').catch(() => {});
  await sleep(7000);
  p.child.kill('SIGTERM');
  const r = await p.done;
  const calls = callsOf(dir);
  const five = byHow(calls, 'step:five'); const gone = byHow(calls, 'step:gone');
  assert(five && gone && gone.t - five.end >= 4 * 60e3 && gone.t - five.end < 5 * 60e3, `setup: lease loss ${five && gone ? ((gone.t - five.end) / 1000).toFixed(0) + ' s' : 'missing'} after the 502`);
  assert(events(dir, 'control_lost').length === 0, `control_lost with a 502 ${((gone.t - five.end) / 1000).toFixed(0)} s before: ${JSON.stringify(events(dir, 'note').slice(-1))}`);
  assert(events(dir, 'reconnect').some((l) => l.because === 'city_reset' && l.ok === true), `no reconnect because city_reset (exit ${r.code})`);
  const reset = events(dir, 'city_reset')[0];
  assert(reset && String(reset.after5xx) === '502', `city_reset.after5xx = ${JSON.stringify(reset && reset.after5xx)}, the 502 came 4 minutes before`);
}, { long: true });
t(['DRV-12'], 'long: a second City reset more than 10 minutes after the first reconnects again (about 11 min)', async () => {
  const steps = [
    ...resetSteps(),
    { id: 'five2', cmd: 'context', after: 'gone', afterMs: 10 * 60e3 + 15e3, stderr: HTML_502 },
    { id: 'gone2', cmd: 'gather', after: 'five2', stderr: LEASE_GONE },
  ];
  const dir = setup({ rules: { steps } });
  const p = start(dir, [...TICK, '--ticks', '400'], { ...REAL, timeoutMs: 15 * 60e3 });
  await waitFor(() => byHow(callsOf(dir), 'step:gone2') || p.child.exitCode != null, 13 * 60e3, 'the second lease loss').catch(() => {});
  await sleep(12000);
  p.child.kill('SIGTERM');
  const r = await p.done;
  const calls = callsOf(dir);
  const gone = byHow(calls, 'step:gone'); const gone2 = byHow(calls, 'step:gone2');
  assert(gone && gone2, `setup: the second lease loss never came (exit ${r.code}): ${JSON.stringify(logOf(dir).slice(-3))}`);
  assert(gone2.t - gone.t > 10 * 60e3, `setup: second loss only ${((gone2.t - gone.t) / 1000).toFixed(0)} s after the first`);
  assert(events(dir, 'control_lost').length === 0, `control_lost on a reset more than 10 min after the first: ${JSON.stringify(events(dir, 'note').slice(-1))}`);
  const recon = events(dir, 'reconnect').filter((l) => l.because === 'city_reset' && l.ok === true);
  assert(recon.length === 2, `reconnects because city_reset: ${recon.length}, expected 2`);
}, { long: true });
t(['DRV-12'], 'long: the City answers every reconnect with 502: tried each tick, then city_down after 10 minutes, exit 1 (about 11 min)', async () => {
  const steps = [...resetSteps(), { id: 'c502', cmd: 'connect', after: 'gone', times: null, stderr: HTML_502 }];
  const dir = setup({ rules: { steps } });
  const r = await run(dir, [...TICK, '--ticks', '400'], { ...REAL, timeoutMs: 14 * 60e3 });
  const calls = callsOf(dir);
  const gone = byHow(calls, 'step:gone');
  assert(gone, 'never reached the lease loss');
  assert(r.signal == null, 'did not stop by itself within 14 minutes');
  assert(r.code === 1, `exit ${r.code}, expected 1 (city_down)`);
  const down = events(dir, 'city_down');
  assert(down.length === 1, `city_down lines: ${down.length}; last events: ${logOf(dir).slice(-4).map((l) => l.event).join(' ')}`);
  const mins = (Date.parse(down[0].t) - gone.end) / 60e3;
  assert(mins >= 9.9 && mins <= 11, `city_down ${mins.toFixed(2)} min after the reset (DRV-12: up to 10 minutes)`);
  assert(typeof down[0].minutes === 'number' && Math.abs(down[0].minutes - 10) <= 1, `city_down.minutes = ${JSON.stringify(down[0].minutes)}`);
  const conns = calls.filter((c) => c.cmd === 'connect' && c.t > gone.t);
  assert(conns.length >= 90, `only ${conns.length} reconnect tries over 10 minutes at a 5 s tick ("tried each tick")`);
  assert(events(dir, 'control_lost').length === 0, 'control_lost instead of city_down');
  const stop = events(dir, 'stop').pop();
  assert(stop && stop.why === 'city_down', `stop line: ${JSON.stringify(stop)}`);
  assertLeaseStatusBeforeEachTry(calls, gone);
  const lastConn = conns[conns.length - 1];
  assert(!calls.some((c) => c.t > lastConn.end && c.cmd === 'connect'), 'connected again after city_down');
}, { long: true });
