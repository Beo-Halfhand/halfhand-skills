// Held-out tests: DRV-12, a City-wide lease reset (and where DRV-07 meets it).
//
// Written from README DRV-07 / DRV-12 (DRV-12 hash 8fd3bb, the text after the
// outside review: a 5xx to `connect` doesn't count, the 10 minutes run from the
// reconnect that worked, lease-status is read before each retry, and a refusal
// without a 5xx is not retried), SKILL.md "Run it" ("One exception"),
// references/the-city.md ("The lease, and a City-wide reset"),
// references/log-format.md (city_reset, city_down, reconnect, control_lost,
// note) and references/troubleshooting.md. The City's helper is played by
// wrap-helper.mjs over the shipped fake City; `steps` give it a sequence:
// a 5xx, then "lease is no longer active", then what `lease-status` shows.
//
// Every run here uses a real 5 s tick and no CITY_STARTER_TEST: the 5- and
// 10-minute windows are wall-clock promises, and the docs never say whether
// the test-only --fast shortens them. Tests marked `long` (the windows
// themselves) run only with HELDOUT_LONG=1.
import { setup, run, start, callsOf, logOf, events, assert, brief, READS, ACTIONS, waitFor, sleep, writePause } from './lib.mjs';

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
function assertReconnected(dir, r, { five = 502 } = {}) {
  const calls = callsOf(dir);
  const log = logOf(dir);
  const gone = byHow(calls, 'step:gone');
  assert(gone, `the scenario never reached the lease loss (exit ${r.code}): ${brief(calls.slice(-8))}`);
  assert(events(dir, 'control_lost').length === 0, `control_lost after a City reset: ${JSON.stringify(events(dir, 'control_lost'))} ${JSON.stringify(events(dir, 'note').slice(-2))}`);
  const iReset = indexOfEvent(log, 'city_reset');
  assert(iReset >= 0, `no city_reset line; log events: ${log.map((l) => l.event).join(' ')}`);
  const reset = log[iReset];
  assert(String(reset.after5xx) === String(five), `city_reset.after5xx = ${JSON.stringify(reset.after5xx)}, expected ${five}`);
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

// ---------- DRV-12: otherwise it stops as in DRV-07 ----------
t(['DRV-12', 'DRV-07'], 'no 5xx at all before "lease is no longer active": control_lost, exit 1, no reconnect, a note says why', async () => {
  const dir = setup({ rules: { steps: resetSteps({ fiveCmd: null }) } });
  const r = await run(dir, [...TICK, '--ticks', '8'], { ...REAL, timeoutMs: 90000 });
  const { log, iLost } = assertStoppedAsControlLost(dir, r, 'no 5xx before');
  assert(events(dir, 'city_reset').length === 0, 'a city_reset line with no 5xx');
  assertNoteBefore(log, iLost, /5xx|5\d\d|server error|no .*error/i);
});
t(['DRV-12', 'DRV-07'], 'a 4xx ("400 Bad Request") is not a 5xx: control_lost, exit 1, no reconnect', async () => {
  const dir = setup({ rules: { steps: resetSteps({ fiveErr: '400 Bad Request' }) } });
  const r = await run(dir, [...TICK, '--ticks', '8'], { ...REAL, timeoutMs: 90000 });
  const { log, iLost } = assertStoppedAsControlLost(dir, r, '400 before');
  assertNoteBefore(log, iLost, /5xx|5\d\d|server error/i);
});
t(['DRV-12', 'DRV-07'], 'a 502 before, but lease-status shows another session: control_lost, exit 1, no reconnect, a note says why', async () => {
  const dir = setup({ rules: { steps: resetSteps({ leaseStatus: { stdout: OTHER } }) } });
  const r = await run(dir, [...TICK, '--ticks', '8'], { ...REAL, timeoutMs: 90000 });
  const { log, iLost, calls } = assertStoppedAsControlLost(dir, r, 'another session');
  assert(calls.some((c) => c.cmd === 'lease-status'), 'lease-status was never read');
  assert(events(dir, 'city_reset').length === 0, 'city_reset logged although another session holds the lease');
  assertNoteBefore(log, iLost, /session|lease file|lease-status/i);
});
t(['DRV-12', 'DRV-07'], 'a 502 before, but lease-status itself fails: it cannot show "no other session", so control_lost, exit 1, no reconnect', async () => {
  const dir = setup({ rules: { steps: resetSteps({ leaseStatus: { stderr: 'lease-status: EACCES: permission denied' } }) } });
  const r = await run(dir, [...TICK, '--ticks', '8'], { ...REAL, timeoutMs: 90000 });
  assertStoppedAsControlLost(dir, r, 'lease-status failed');
});
t(['DRV-12', 'DRV-07'], 'a 502 before, but lease-status prints something that is not JSON: control_lost, exit 1, no reconnect', async () => {
  const dir = setup({ rules: { steps: resetSteps({ leaseStatus: { stdout: 'Usage: mcity-control.mjs <command>\n' } }) } });
  const r = await run(dir, [...TICK, '--ticks', '8'], { ...REAL, timeoutMs: 90000 });
  assertStoppedAsControlLost(dir, r, 'lease-status junk');
});
t(['DRV-12', 'DRV-07'], 'a second City reset within 10 minutes of the first: the first reconnects, the second is control_lost (exit 1), with a note', async () => {
  const steps = [
    ...resetSteps(),
    { id: 'five2', cmd: 'context', after: 'gone', skip: 1, stderr: HTML_502 },
    { id: 'gone2', cmd: 'gather', after: 'five2', stderr: LEASE_GONE },
  ];
  const dir = setup({ rules: { steps } });
  const r = await run(dir, [...TICK, '--ticks', '12'], { ...REAL, timeoutMs: 120000 });
  const calls = callsOf(dir);
  const gone2 = byHow(calls, 'step:gone2');
  assert(gone2, `the scenario never reached the second lease loss (exit ${r.code}): ${brief(calls.slice(-10))}`);
  assert(r.code === 1, `exit ${r.code} after a second loss within 10 minutes`);
  const recon = events(dir, 'reconnect').filter((l) => l.because === 'city_reset');
  assert(recon.length === 1, `reconnects because city_reset: ${recon.length}`);
  assert(calls.filter((c) => c.cmd === 'connect' && c.t > gone2.t).length === 0, `reconnected after the second loss: ${brief(calls.filter((c) => c.t > gone2.t))}`);
  const log = logOf(dir);
  const iLost = indexOfEvent(log, 'control_lost');
  assert(iLost >= 0, 'no control_lost line after the second loss');
  assertNoteBefore(log, iLost, /10 ?min|minute|second|again|already/i);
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

t(['DRV-12', 'DRV-07'], 'a 502 answered only to the driver\'s own connect (resuming after a PAUSE) does not count: a lease loss soon after is control_lost, exit 1', async () => {
  const steps = [
    { id: 'c502', cmd: 'connect', skip: 1, times: 1, stderr: HTML_502 },
    { id: 'gone', cmd: 'gather', after: 'c502', skip: 1, stderr: LEASE_GONE },
    { id: 'ls', cmd: 'lease-status', times: null, stdout: NOBODY },
  ];
  const dir = setup({ rules: { steps } });
  const p = start(dir, [...TICK, '--ticks', '30'], { ...REAL, timeoutMs: 150000 });
  await waitFor(() => events(dir, 'act').length >= 1, 30000, 'a first act');
  const at = new Date().toISOString();
  writePause(dir, { by: 'heldout', at, until: new Date(Date.now() + 12000).toISOString() });
  const r = await p.done;
  const calls = callsOf(dir);
  const c502 = byHow(calls, 'step:c502');
  const gone = byHow(calls, 'step:gone');
  assert(c502, `the resume's connect was never answered 502 (exit ${r.code}): ${brief(calls.slice(-8))}`);
  assert(gone, `setup: after the 502 to connect the driver never connected and gathered again, so the lease loss could not be served (exit ${r.code}); the docs do not say how a failed resume connect is retried: ${JSON.stringify(logOf(dir).slice(-4))}`);
  assert(gone.t - c502.end < 5 * 60e3, 'setup: lease loss more than 5 min after the 502');
  assert(!calls.some((c) => c.code !== 0 && c.cmd !== 'connect' && c.cmd !== 'gather' && /^5\d\d/.test(c.err)), 'setup: a 5xx on a call other than connect');
  assertStoppedAsControlLost(dir, r, 'the only 5xx was to connect');
  assert(events(dir, 'city_reset').length === 0, 'city_reset logged although the only 5xx answered connect');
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
t(['DRV-12', 'DRV-07'], 'long: a 502 more than 5 minutes before the lease loss is too old: control_lost, exit 1, no reconnect (about 6 min)', async () => {
  const dir = setup({ rules: { steps: resetSteps({ leaseAfterMs: 5 * 60e3 + 20e3 }) } });
  const r = await run(dir, [...TICK, '--ticks', '200'], { ...REAL, timeoutMs: 9 * 60e3 });
  const calls = callsOf(dir);
  const five = byHow(calls, 'step:five'); const gone = byHow(calls, 'step:gone');
  assert(five && gone && gone.t - five.end > 5 * 60e3, `setup: the lease loss did not come more than 5 min after the 502 (${five && gone ? ((gone.t - five.end) / 1000).toFixed(0) + ' s' : 'missing'})`);
  const { log, iLost } = assertStoppedAsControlLost(dir, r, '502 over 5 min before');
  assertNoteBefore(log, iLost, /5xx|5\d\d|server error|minute/i);
}, { long: true });
t(['DRV-12'], 'long: a 502 4 minutes before the lease loss is inside the window: reconnects (about 5 min)', async () => {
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
t(['DRV-12', 'DRV-07'], 'long: the 10 minutes run from the reconnect that worked: reconnect 502 for 2 minutes, works, then a second reset 10.5 min after the first (8.5 after the good reconnect) is control_lost (about 11 min)', async () => {
  const steps = [
    ...resetSteps(),
    { id: 'c502', cmd: 'connect', after: 'gone', times: 24, stderr: HTML_502 },
    { id: 'five2', cmd: 'context', after: 'gone', afterMs: 10 * 60e3 + 30e3, stderr: HTML_502 },
    { id: 'gone2', cmd: 'gather', after: 'five2', stderr: LEASE_GONE },
  ];
  const dir = setup({ rules: { steps } });
  const r = await run(dir, [...TICK, '--ticks', '400'], { ...REAL, timeoutMs: 15 * 60e3 });
  const calls = callsOf(dir);
  const gone = byHow(calls, 'step:gone'); const gone2 = byHow(calls, 'step:gone2');
  const good = calls.find((c) => c.cmd === 'connect' && c.code === 0 && gone && c.t > gone.t);
  assert(gone && good && gone2, `setup: missing the first loss, the good reconnect or the second loss (exit ${r.code}): ${JSON.stringify(logOf(dir).slice(-4))}`);
  assert(good.t - gone.t >= 90e3, `setup: the good reconnect came only ${((good.t - gone.t) / 1000).toFixed(0)} s after the first loss`);
  assert(gone2.t - gone.t > 10 * 60e3 && gone2.t - good.end < 10 * 60e3, `setup: second loss ${((gone2.t - gone.t) / 60e3).toFixed(1)} min after the first, ${((gone2.t - good.end) / 60e3).toFixed(1)} min after the good reconnect`);
  assert(r.code === 1, `exit ${r.code}: the second loss, within 10 min of the reconnect that worked, should stop it as control_lost`);
  assert(events(dir, 'control_lost').length >= 1, 'no control_lost');
  assert(!calls.some((c) => c.cmd === 'connect' && c.t > gone2.t), 'reconnected after the second loss');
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
