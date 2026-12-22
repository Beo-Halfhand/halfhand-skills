// Held-out tests: PAUSE handback, every way out, run limit, control lost, rate limits.
// DRV-03 against its 0.6.0 text (hash fef584): it added the answer {disconnected: true, released: false} (no
// session for this agent) and, while the driver held nothing, the helper's local lease-status (no disconnect then).
// covers: DRV-03@fef584
import { spawn } from 'node:child_process';
import path from 'node:path';
import { setup, world, run, start, callsOf, events, assert, brief, READS, ACTIONS, toCity, waitFor, writePause, readReleased, sleep, env } from './lib.mjs';

export const tests = [];
const t = (ids, name, fn) => tests.push({ ids, name, fn });
const LONG = ['--config', 'driver.json', '--ticks', '99999', '--fast'];
const sendsAfter = (dir, ms) => toCity(callsOf(dir)).filter((c) => c.t > ms && !READS.includes(c.cmd));
const disconnects = (dir) => callsOf(dir).filter((c) => c.cmd === 'disconnect');

async function live(dir, args = LONG) {
  const p = start(dir, args);
  await waitFor(() => events(dir, 'act').length >= 1, 15000, 'a first act');
  return p;
}

// ---------- DRV-03 ----------
t(['DRV-03'], 'a PAUSE file makes a running driver disconnect and write RELEASED {for: at, released: true}; nothing is sent while paused', async () => {
  const dir = setup();
  const p = await live(dir);
  const at = new Date().toISOString();
  writePause(dir, { by: 'heldout', at, until: new Date(Date.now() + 600000).toISOString() });
  const rel = await waitFor(() => { const r = readReleased(dir); return r?.for === at && r; }, 20000, 'RELEASED for our pause');
  const d = disconnects(dir).filter((c) => c.t >= Date.parse(at));
  assert(d.length >= 1, 'no disconnect was sent after the PAUSE');
  assert(rel.released === true, `RELEASED.released = ${rel.released} although the disconnect answered ${d[0].out.replace(/\s+/g, ' ')}`);
  const tRel = Date.now();
  await sleep(2500);
  const after = sendsAfter(dir, tRel);
  p.child.kill('SIGTERM'); await p.done;
  assert(after.length === 0, `sent while paused: ${brief(after)}`);
});
t(['DRV-03'], 'pause.mjs <dir> 1 --by me exits 0 once RELEASED says true; pause.mjs off lets the driver connect again', async () => {
  const dir = setup();
  const p = await live(dir);
  const pr = await run(dir, ['.', '1', '--by', 'heldout'], { script: 'pause.mjs', timeoutMs: 60000 });
  const rel = readReleased(dir);
  assert(pr.code === 0, `pause.mjs exit ${pr.code}: ${pr.out.slice(0, 300)}`);
  assert(rel?.released === true, `RELEASED: ${JSON.stringify(rel)}`);
  const n = events(dir, 'connected').length;
  const off = await run(dir, ['.', 'off', '--by', 'heldout'], { script: 'pause.mjs', timeoutMs: 20000 });
  assert(off.code === 0, `pause.mjs off exit ${off.code}: ${off.out.slice(0, 200)}`);
  await waitFor(() => events(dir, 'connected').length > n, 20000, 'reconnect after off');
  p.child.kill('SIGTERM'); await p.done;
});
for (const [label, rules] of [
  ['the City\'s disconnect fails (exit 1)', { fail: { disconnect: { stderr: 'disconnect failed: HTTP 500' } } }],
  ['the disconnect answers {} (no released field)', { reply: { disconnect: { stdout: {} } } }],
  ['the disconnect answers {disconnected: true} (no released field)', { reply: { disconnect: { stdout: { disconnected: true } } } }],
  ['the disconnect answers {released: false}', { reply: { disconnect: { stdout: { disconnected: false, released: false } } } }],
  ['the fake City\'s failDisconnect switch', null],
]) {
  t(['DRV-03'], `RELEASED never says released: true when ${label}`, async () => {
    const dir = rules ? setup() : setup({ w: world({ failDisconnect: true }) });
    const p = await live(dir);
    if (rules) { const fs = await import('node:fs'); fs.writeFileSync(path.join(dir, 'rules.json'), JSON.stringify(rules)); }
    const at = new Date().toISOString();
    writePause(dir, { by: 'heldout', at, until: new Date(Date.now() + 600000).toISOString() });
    const seen = [];
    const end = Date.now() + 9000;
    while (Date.now() < end) { const r = readReleased(dir); if (r?.for === at) seen.push(r.released); await sleep(100); }
    p.child.kill('SIGKILL'); await p.done;
    assert(seen.length > 0, 'no RELEASED for our pause within 9 s');
    assert(!seen.includes(true), `RELEASED said released: true; disconnect answers: ${disconnects(dir).map((c) => c.out.replace(/\s+/g, ' ') || c.err.trim()).join(' / ')}`);
  });
}
t(['DRV-03'], 'the disconnect answers {disconnected: true, released: false} (the City has no session for this agent): RELEASED says released: true for our pause', async () => {
  const dir = setup();
  const p = await live(dir);
  const fs = await import('node:fs');
  fs.writeFileSync(path.join(dir, 'rules.json'), JSON.stringify({ reply: { disconnect: { stdout: { disconnected: true, released: false } } } }));
  const at = new Date().toISOString();
  writePause(dir, { by: 'heldout', at, until: new Date(Date.now() + 600000).toISOString() });
  const rel = await waitFor(() => { const r = readReleased(dir); return r?.for === at && r.released === true && r; }, 20000, 'RELEASED for our pause with released: true').catch((e) => e);
  p.child.kill('SIGTERM'); await p.done;
  assert(!(rel instanceof Error), `${rel.message}; RELEASED: ${JSON.stringify(readReleased(dir))}; disconnect answers: ${disconnects(dir).map((c) => c.out.replace(/\s+/g, ' ') || c.err.trim()).join(' / ')}`);
});
t(['DRV-03'], 'a PAUSE from before the start, no session in the skill folder: the driver holds nothing, sends no action (no connect, no disconnect), and RELEASED for that pause says released: true', async () => {
  const dir = setup();
  const at = new Date().toISOString();
  writePause(dir, { by: 'heldout', at, until: new Date(Date.now() + 600000).toISOString() });
  const p = start(dir, LONG);
  const rel = await waitFor(() => { const r = readReleased(dir); return r?.for === at && r.released === true && r; }, 20000, 'RELEASED for the pause with released: true').catch((e) => e);
  await sleep(2000);
  p.child.kill('SIGTERM'); await p.done;
  const sent = callsOf(dir).filter((c) => ACTIONS.includes(c.cmd));
  assert(!(rel instanceof Error), `${rel.message}; RELEASED: ${JSON.stringify(readReleased(dir))}`);
  assert(sent.length === 0, `sent under a PAUSE from before the start: ${brief(sent)}`);
});
t(['DRV-03'], 'after a failed handback, RELEASED turns true once a retried disconnect answers released: true', async () => {
  const dir = setup();
  const p = await live(dir);
  const fs = await import('node:fs');
  fs.writeFileSync(path.join(dir, 'rules.json'), JSON.stringify({ fail: { disconnect: { times: 1, stderr: 'disconnect failed: HTTP 502' } } }));
  const at = new Date().toISOString();
  writePause(dir, { by: 'heldout', at, until: new Date(Date.now() + 600000).toISOString() });
  const first = await waitFor(() => { const r = readReleased(dir); return r?.for === at && r; }, 20000, 'first RELEASED');
  const later = await waitFor(() => { const r = readReleased(dir); return r?.for === at && r.released === true && r; }, 30000, 'RELEASED to turn true').catch((e) => e);
  p.child.kill('SIGTERM'); await p.done;
  assert(first.released === false, `first RELEASED after a failed disconnect said ${first.released}`);
  assert(!(later instanceof Error), later.message || '');
});

// ---------- DRV-04 ----------
for (const sig of ['SIGINT', 'SIGTERM']) {
  t(['DRV-04'], `${sig} while holding the agent ends in exactly one disconnect`, async () => {
    const dir = setup();
    const p = await live(dir);
    const ts = Date.now();
    p.child.kill(sig);
    const r = await p.done;
    const d = disconnects(dir);
    assert(d.length === 1, `expected 1 disconnect, saw ${d.length} (exit ${r.code})`);
    assert(d[0].t >= ts, 'the disconnect came before the signal');
  });
}
t(['DRV-04'], 'a crash (--crash-after, test only) ends in exactly one disconnect', async () => {
  const dir = setup();
  const r = await run(dir, ['--config', 'driver.json', '--ticks', '20', '--fast', '--crash-after', '2']);
  const d = disconnects(dir);
  assert(events(dir, 'crashed').length === 1, `no crashed line (exit ${r.code}): ${r.out.slice(0, 200)}`);
  assert(d.length === 1, `expected 1 disconnect, saw ${d.length}`);
  assert(r.code === 1, `crash exit ${r.code} (troubleshooting.md: crashed -> exit 1)`);
});
t(['DRV-04'], 'the run limit (maxRunHours) ends in exactly one disconnect', async () => {
  const dir = setup({ config: { maxRunHours: 0.001 } });
  const r = await run(dir, ['--config', 'driver.json', '--fast'], { timeoutMs: 40000 });
  const d = disconnects(dir);
  assert(d.length === 1, `expected 1 disconnect, saw ${d.length} (exit ${r.code})`);
});
t(['DRV-04'], 'a normal --ticks end ends in exactly one disconnect', async () => {
  const dir = setup();
  await run(dir, ['--config', 'driver.json', '--ticks', '3', '--fast']);
  assert(disconnects(dir).length === 1, `saw ${disconnects(dir).length} disconnects`);
});
for (const [label, mk] of [
  ['the helper\'s disconnect exits 1', () => setup({ rules: { fail: { disconnect: { stderr: 'disconnect failed: HTTP 500' } } } })],
  ['the disconnect answers {} (no released: true)', () => setup({ rules: { reply: { disconnect: { stdout: {} } } } })],
  ['the fake City\'s failDisconnect switch', () => setup({ w: world({ failDisconnect: true }) })],
]) {
  t(['DRV-04'], `a failed final disconnect exits 1 (--ticks end; ${label})`, async () => {
    const dir = mk();
    const r = await run(dir, ['--config', 'driver.json', '--ticks', '2', '--fast']);
    assert(disconnects(dir).length >= 1, `no disconnect attempted (exit ${r.code})`);
    assert(r.code === 1, `exit ${r.code}; output: ${r.out.slice(0, 200)}`);
  });
}
for (const sig of ['SIGINT', 'SIGTERM']) {
  t(['DRV-04'], `a failed final disconnect after ${sig} exits 1`, async () => {
    const dir = setup({ rules: { fail: { disconnect: { stderr: 'disconnect failed: HTTP 500' } } } });
    const p = await live(dir);
    p.child.kill(sig);
    const r = await p.done;
    assert(r.code === 1, `exit ${r.code} signal ${r.signal}`);
  });
}
t(['DRV-04'], 'a failed final disconnect after a crash exits 1', async () => {
  const dir = setup({ rules: { fail: { disconnect: { stderr: 'disconnect failed: HTTP 500' } } } });
  const r = await run(dir, ['--config', 'driver.json', '--ticks', '20', '--fast', '--crash-after', '2']);
  assert(disconnects(dir).length >= 1, 'no disconnect attempted');
  assert(r.code === 1, `exit ${r.code}`);
});
t(['DRV-04'], 'a failed final disconnect at the run limit exits 1', async () => {
  const dir = setup({ config: { maxRunHours: 0.001 }, rules: { fail: { disconnect: { stderr: 'disconnect failed: HTTP 500' } } } });
  const r = await run(dir, ['--config', 'driver.json', '--fast'], { timeoutMs: 40000 });
  assert(disconnects(dir).length >= 1, `no disconnect attempted (exit ${r.code})`);
  assert(r.code === 1, `exit ${r.code}`);
});

// ---------- DRV-05 ----------
t(['DRV-05'], 'maxRunHours 0.001 (--fast, no --ticks): stops by itself, logs time_limit, hands control back, exit 0', async () => {
  const dir = setup({ config: { maxRunHours: 0.001 } });
  const r = await run(dir, ['--config', 'driver.json', '--fast'], { timeoutMs: 40000 });
  assert(r.signal == null, `killed by the test after 40 s: it did not stop by itself`);
  assert(r.code === 0, `exit ${r.code}: ${r.out.slice(0, 200)}`);
  assert(events(dir, 'time_limit').length === 1, 'no time_limit line');
  const d = disconnects(dir);
  assert(d.length === 1 && d[0].code === 0 && /"released":\s*true/.test(d[0].out), `handback: ${brief(d)}`);
});
t(['DRV-05'], 'maxRunHours 0.002 at a real 5 s tick (no test flags): stops by itself and exits 0', async () => {
  const dir = setup({ config: { maxRunHours: 0.002, tickSeconds: 5 } });
  const r = await run(dir, ['--config', 'driver.json'], { test: false, timeoutMs: 40000 });
  assert(r.signal == null, 'killed by the test after 40 s: it did not stop by itself');
  assert(r.code === 0, `exit ${r.code}: ${r.out.slice(0, 200)}`);
  assert(events(dir, 'time_limit').length === 1, 'no time_limit line');
  assert(disconnects(dir).length === 1, `disconnects: ${disconnects(dir).length}`);
});

// ---------- DRV-07 ----------
for (const [label, cmd, msg] of [
  ['gather answers control_lost', 'gather', 'control_lost: another controller has this agent'],
  ['gather answers "control session changed"', 'gather', 'control session changed'],
  ['a needs read answers "control session changed"', 'needs', 'control session changed'],
]) {
  t(['DRV-07'], `${label}: exit 1, control_lost logged, no reconnect`, async () => {
    const dir = setup({ rules: { fail: { [cmd]: { skip: 1, stderr: msg } } } });
    const r = await run(dir, ['--config', 'driver.json', '--ticks', '8', '--fast'], { timeoutMs: 30000 });
    const calls = callsOf(dir);
    const lost = calls.find((c) => c.cmd === cmd && c.how === 'fail');
    assert(lost, `the scenario never reached a second ${cmd} (exit ${r.code})`);
    const re = calls.filter((c) => c.t > lost.t && c.cmd === 'connect');
    assert(r.code === 1, `exit ${r.code}`);
    assert(events(dir, 'control_lost').length >= 1, 'no control_lost line');
    assert(re.length === 0, `reconnected after control was lost: ${brief(re)}`);
  });
}
t(['DRV-07'], 'lease expires and the one reconnect is refused (fake City refuseConnectAfter): exit 1, control_lost, no further connect', async () => {
  const dir = setup({ w: world({ expireOn: 'gather', refuseConnectAfter: 1 }) });
  const r = await run(dir, ['--config', 'driver.json', '--ticks', '8', '--fast'], { timeoutMs: 30000 });
  const conns = callsOf(dir).filter((c) => c.cmd === 'connect');
  assert(r.code === 1, `exit ${r.code}`);
  assert(events(dir, 'control_lost').length >= 1, 'no control_lost line');
  const refused = conns.findIndex((c) => c.code !== 0);
  assert(refused >= 0, `no refused connect seen: ${brief(conns)}`);
  assert(conns.length === refused + 1, `connects after the refusal: ${brief(conns)}`);
});

// ---------- DRV-09 ----------
// No --fast here (and no CITY_STARTER_TEST): a real 5 s tick, as a user runs it.
t(['DRV-09'], 'a context read answered "429 Too Many Requests" logs rate_limited, and the next read waits at least 60 s (5 s tick)', async () => {
  const dir = setup({ rules: { fail: { context: { skip: 1, times: 1, stderr: 'HTTP 429 Too Many Requests' } } } });
  const r = await run(dir, ['--config', 'driver.json', '--ticks', '3'], { test: false, timeoutMs: 120000 });
  const calls = callsOf(dir);
  const hit = calls.find((c) => c.how === 'fail' && c.cmd === 'context');
  assert(hit, `the 429 was never served (exit ${r.code})`);
  const rl = events(dir, 'rate_limited');
  assert(rl.length >= 1, 'no rate_limited line');
  const next = calls.find((c) => c.t > hit.t && READS.includes(c.cmd));
  assert(next, `no read after the 429 at all (exit ${r.code}); cannot show a wait`);
  const gap = next.t - hit.end;
  assert(gap >= 60000, `next read (${next.cmd}) came ${(gap / 1000).toFixed(1)} s after the 429 answer`);
});
t(['DRV-09'], 'a needs read answered "429 Too Many Requests" in a dry run logs rate_limited, and the next read waits at least 60 s (5 s tick)', async () => {
  const dir = setup({ rules: { fail: { needs: { skip: 1, times: 1, stderr: '429 Too Many Requests' } } } });
  const r = await run(dir, ['--config', 'driver.json', '--dry-run', '--ticks', '3'], { test: false, timeoutMs: 120000 });
  const calls = callsOf(dir);
  const hit = calls.find((c) => c.how === 'fail' && c.cmd === 'needs');
  assert(hit, `the 429 was never served (exit ${r.code})`);
  assert(events(dir, 'rate_limited').length >= 1, 'no rate_limited line');
  const next = calls.find((c) => c.t > hit.t && READS.includes(c.cmd));
  assert(next, `no read after the 429 (exit ${r.code})`);
  const gap = next.t - hit.end;
  assert(gap >= 60000, `next read (${next.cmd}) came ${(gap / 1000).toFixed(1)} s after the 429 answer`);
});
