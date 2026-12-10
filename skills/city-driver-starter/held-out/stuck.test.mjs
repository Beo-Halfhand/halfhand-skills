// Held-out tests: DRV-21, the stuck check (`stuckMinutes`), and where DRV-24
// (`status`: a stuck line becomes the last problem) and DRV-10 meet it.
// covers: DRV-21@5ad310
//
// Written from README DRV-21, SKILL.md's settings table (`stuckMinutes`:
// "default 15, 5 to 1440; 0 turns it off"), references/log-format.md (`stuck`:
// `minutes`, `why`, `next`), references/troubleshooting.md ("Last problem:
// stuck"), references/the-city.md (`stop-work` when the stuck check finds a job
// that brings nothing) and references/fake-city.md (`alwaysPending`: a stuck
// job). No script source was read.
//
// The smallest stuckMinutes the docs allow is 5, and the docs do not say the
// test-only --fast shortens it, so every stuck run is a real 5 s tick for more
// than 5 minutes. The two that show the check at all run in the normal set
// (about 6 minutes each, side by side); the ones about what does not count
// (a pause, failing reads, stuckMinutes 0) are `long`.
import { setup, world, run, start, callsOf, logOf, events, assert, brief, ACTIONS, waitFor, sleep, writePause } from './lib.mjs';

export const tests = [];
const t = (ids, name, fn, extra = {}) => tests.push({ ids, name, fn, ...extra });

const REAL = { test: false };
const MIN = 60e3;
const show = (x) => JSON.stringify(x).slice(0, 600);
const twoJobs = (over = {}) => world({
  sources: [{ sourceId: 'pine_logs', failureReason: null, yields: 'log' }, { sourceId: 'oak_logs', failureReason: null, yields: 'oak_log' }],
  alwaysPending: ['pine_logs'],
  ...over,
});
const connectedAt = (dir) => { const c = events(dir, 'connected')[0]; return c ? Date.parse(c.t) : null; };

async function runUntilStuck(dir, { untilMs = 9 * MIN, after = () => true } = {}) {
  const p = start(dir, ['--config', 'driver.json', '--ticks', '200'], { ...REAL, timeoutMs: untilMs + MIN });
  await waitFor(() => (events(dir, 'stuck').length && after()) || p.child.exitCode != null, untilMs, 'a stuck line').catch(() => {});
  await sleep(1500);
  p.child.kill('SIGINT');
  return p.done;
}

t(['DRV-21', 'DRV-24'], 'stuckMinutes 5, the first job never brings anything (alwaysPending), food bought and eaten at minute 2.5 does not count: a stuck line about 5 minutes after the connect (minutes, why, next), then the next job in the list; status names it as the last problem (about 6 min)', async () => {
  const steps = [
    { id: 'conn', cmd: 'connect', pass: true },
    { id: 'hungry', cmd: 'context', after: 'conn', afterMs: 150e3, patch: { hunger: { state: 'hungry', value: 70 } } },
  ];
  const dir = setup({ w: twoJobs({ items: { crystal: 30 } }), config: { jobs: ['pine_logs', 'oak_logs'], stuckMinutes: 5 }, rules: { steps } });
  const r = await runUntilStuck(dir, { after: () => callsOf(dir).some((c) => c.cmd === 'gather' && c.args.includes('oak_logs')) });
  const calls = callsOf(dir);
  const t0 = connectedAt(dir);
  const st = events(dir, 'stuck');
  assert(st.length >= 1, `no stuck line (exit ${r.code}); events: ${logOf(dir).map((l) => l.event).join(' ').slice(-400)}`);
  const s = st[0];
  const at = (Date.parse(s.t) - t0) / MIN;
  assert(byHow(calls, 'pass:hungry') && calls.some((c) => c.cmd === 'trade' && c.args.includes('crystal') && c.t < Date.parse(s.t)), 'setup: no food bought before the stuck line');
  assert(at >= 4.9 && at <= 5.6, `stuck ${at.toFixed(2)} min after the connect, want about 5 (stuckMinutes 5; what it bought does not count as progress)`);
  assert(typeof s.minutes === 'number' && s.minutes >= 4.9 && s.minutes <= 6, `stuck.minutes = ${JSON.stringify(s.minutes)}`);
  assert(/pine_logs/.test(String(s.why)), `stuck.why does not say what it was doing (pine_logs): ${JSON.stringify(s.why)}`);
  assert(/oak_logs/.test(String(s.next)), `stuck.next does not say the next job (oak_logs): ${JSON.stringify(s.next)}`);
  const oak = calls.find((c) => c.cmd === 'gather' && c.args.includes('oak_logs'));
  assert(oak && oak.t >= Date.parse(s.t) - 100, `it did not move to the next job after the stuck line: ${brief(calls.filter((c) => ACTIONS.includes(c.cmd)).slice(-6))}`);
  assert(!calls.some((c) => c.cmd === 'gather' && c.args.includes('oak_logs') && c.t < Date.parse(s.t) - 100), 'setup: oak_logs was gathered before the stuck line');
  const stat = await run(dir, ['--config', 'driver.json', 'status'], { test: false, timeoutMs: 20000 });
  assert(/Last problem[^\n]*stuck/i.test(stat.out), `status does not give the stuck line as the last problem (DRV-24): ${stat.out.slice(-500)}`);
});

const WORKING = { agent: { id: 'agent-test-1', profession: 'lumberjack', isPerformingJob: true, activeAction: null, activeModule: null } };
t(['DRV-21'], 'stuckMinutes 5 on a running profession job that brings nothing: a stuck line whose next says it stops the job, then stop-work is sent (so the job starts again) (about 6 min)', async () => {
  const dir = setup({ w: world(WORKING), config: { mode: 'work', stuckMinutes: 5 } });
  const r = await runUntilStuck(dir, { after: () => callsOf(dir).some((c) => c.cmd === 'stop-work') });
  const st = events(dir, 'stuck');
  assert(st.length >= 1, `no stuck line (exit ${r.code}); last events: ${logOf(dir).slice(-4).map((l) => l.event).join(' ')}`);
  const at = (Date.parse(st[0].t) - connectedAt(dir)) / MIN;
  assert(at >= 4.9 && at <= 5.6, `stuck ${at.toFixed(2)} min after the connect, want about 5`);
  // next is in plain words (log-format.md: "the next job, or stop-work so the job starts again"): the command name or "stop(ping) the job".
  assert(/stop-work|\bstop(ping)? (the )?(job|work)\b/i.test(String(st[0].next)), `stuck.next = ${JSON.stringify(st[0].next)}, expected it to say it stops the job (stop-work)`);
  const sw = callsOf(dir).filter((c) => c.cmd === 'stop-work');
  assert(sw.length >= 1 && sw[0].t >= Date.parse(st[0].t) - 100, `no stop-work after the stuck line: ${brief(callsOf(dir).filter((c) => ACTIONS.includes(c.cmd)))}`);
});

t(['DRV-21', 'DRV-10'], 'stuckMinutes in the documented range (0 = off, 5, 1440) is accepted; "15" (a string), -1, 1441 and 3 (under 5) are refused with exit 2, naming stuckMinutes, before any connect', async () => {
  const bad = [];
  for (const v of [0, 5, 1440]) {
    const dir = setup({ config: { stuckMinutes: v } });
    const r = await run(dir, ['--config', 'driver.json', '--dry-run', '--once'], { test: false, timeoutMs: 20000 });
    if (r.code !== 0) bad.push(`stuckMinutes ${v}: exit ${r.code} (${r.out.slice(0, 160)})`);
  }
  for (const v of ['15', -1, 1441, 3]) {
    const dir = setup({ config: { stuckMinutes: v } });
    const r = await run(dir, ['--config', 'driver.json', '--ticks', '2'], { test: false, timeoutMs: 20000 });
    const sent = callsOf(dir).filter((c) => ACTIONS.includes(c.cmd));
    if (r.code !== 2 || !r.out.includes('stuckMinutes') || sent.length) bad.push(`stuckMinutes ${JSON.stringify(v)}: exit ${r.code}, sent ${sent.length} (SKILL.md: 5 to 1440, 0 off; DRV-10: out of range is refused with exit 2)`);
  }
  assert(bad.length === 0, bad.join('; '));
});

// ---------- long: what does not count ----------
t(['DRV-21'], 'long: stuckMinutes 0 turns the check off: nothing for 6 minutes and no stuck line (about 6.5 min)', async () => {
  const dir = setup({ w: twoJobs(), config: { jobs: ['pine_logs', 'oak_logs'], stuckMinutes: 0 } });
  const p = start(dir, ['--config', 'driver.json', '--ticks', '200'], { ...REAL, timeoutMs: 9 * MIN });
  await sleep(6.3 * MIN);
  p.child.kill('SIGINT');
  await p.done;
  assert(events(dir, 'stuck').length === 0, `stuck with stuckMinutes 0: ${show(events(dir, 'stuck'))}`);
  assert(!callsOf(dir).some((c) => c.cmd === 'gather' && c.args.includes('oak_logs')), 'moved to the next job with the check off');
}, { long: true });
t(['DRV-21'], 'long: a 2-minute PAUSE from minute 2 does not count, and the clock is not set back: stuck about 7 minutes after the connect (about 8 min)', async () => {
  const dir = setup({ w: twoJobs(), config: { jobs: ['pine_logs', 'oak_logs'], stuckMinutes: 5 } });
  const p = start(dir, ['--config', 'driver.json', '--ticks', '300'], { ...REAL, timeoutMs: 12 * MIN });
  await waitFor(() => connectedAt(dir), 30000, 'the connect');
  await sleep(2 * MIN - (Date.now() - connectedAt(dir)));
  writePause(dir, { by: 'heldout', at: new Date().toISOString(), until: new Date(Date.now() + 2 * MIN).toISOString() });
  await waitFor(() => events(dir, 'stuck').length || p.child.exitCode != null, 9 * MIN, 'a stuck line').catch(() => {});
  p.child.kill('SIGINT');
  await p.done;
  const st = events(dir, 'stuck');
  assert(events(dir, 'paused').length >= 1, 'setup: the pause was not honoured');
  assert(st.length >= 1, 'no stuck line');
  const at = (Date.parse(st[0].t) - connectedAt(dir)) / MIN;
  assert(at >= 6.6, `stuck ${at.toFixed(2)} min after the connect: the 2 paused minutes counted`);
  assert(at <= 7.8, `stuck ${at.toFixed(2)} min after the connect: the clock was set back by the pause (want about 7)`);
}, { long: true });
t(['DRV-21'], 'long: 2 minutes of failing inventory reads from minute 2 do not count, and the clock is not set back: stuck about 7 minutes after the connect (about 8 min)', async () => {
  const steps = [
    { id: 'conn', cmd: 'connect', pass: true },
    { id: 'down', cmd: 'inventory', after: 'conn', afterMs: 2 * MIN, times: 24, stderr: '500 Internal Server Error' },
  ];
  const dir = setup({ w: twoJobs(), config: { jobs: ['pine_logs', 'oak_logs'], stuckMinutes: 5 }, rules: { steps } });
  await runUntilStuck(dir, { untilMs: 10 * MIN });
  const st = events(dir, 'stuck');
  const fails = callsOf(dir).filter((c) => c.how === 'step:down');
  assert(fails.length >= 20, `setup: only ${fails.length} failing reads`);
  assert(st.length >= 1, 'no stuck line');
  const lost = (fails[fails.length - 1].end - fails[0].t) / MIN;
  const at = (Date.parse(st[0].t) - connectedAt(dir)) / MIN;
  assert(at >= 5 + lost - 0.3, `stuck ${at.toFixed(2)} min after the connect, with ${lost.toFixed(1)} min of failing reads: they counted`);
  assert(at <= 5 + lost + 0.8, `stuck ${at.toFixed(2)} min after the connect: the clock was set back by the failing reads`);
}, { long: true });

function byHow(calls, how) { return calls.find((c) => c.how === how); }
