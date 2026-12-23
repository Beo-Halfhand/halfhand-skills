// Held-out tests: DRV-45, the driver keeps the City's lease alive while it waits
// (and where DRV-03, 04, 07, 12, 13, 14, 24, 29 and 36 meet it).
//
// covers: DRV-45@fa58a9
//
// Written from README DRV-45, SKILL.md ("Run it"), CHANGELOG.md (0.6.0, round 5),
// references/the-city.md ("The lease, and a City-wide reset"),
// references/log-format.md (`connected`, `heartbeat_failed`, `lease_lost`,
// `city_reset`), references/troubleshooting.md and references/fake-city.md
// (`leaseTtlMs`, `heartbeatClaims`). No script source was read, the self-tests
// included.
//
// The fake City's lease runs out by the clock. Most tests give it a few seconds
// (`leaseTtlMs`), so "longer than the lease" is a short wait; the first test
// shows that without a heartbeat that lease really does run out. A program that
// is stopped (SIGSTOP, then SIGCONT) stands in for a computer that slept: the
// clock goes on and the driver does not.
//
// Literal readings taken where the text leaves room (README.md, "What these
// tests cannot show", lists them):
// - "when nothing has renewed the lease for a fifth of the time": not before 0.8
//   of a fifth, and at most 1.5 s after it (the driver starts a program for each
//   call, on a machine that may be busy);
// - "at once, in the same tick": the next call after the 404 is the heartbeat,
//   within 2 s, at a real 5 s tick;
// - "connects once": one connect after the loss, not one each tick;
// - "just before each heartbeat, each action and each hand-back": the call before it is
//   the local `lease-status`, which is no call to the City (toCity in lib.mjs).
//   The first connect is left out (the driver holds nothing yet).
//
// The texts of DRV-45 after the first (df0d41; then 5f46e2, now fa58a9) changed two wanted answers: when the
// helper claims the agent again by itself, a `note` and no `lease_lost` and no
// connect; and another program's session always stops the driver.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { setup, run, start, env, callsOf, logOf, events, assert, brief, waitFor, sleep, readReleased, writePause, READS, WRAP, toCity } from './lib.mjs';
import { LEASE_GONE, HTML_502 } from './reset.test.mjs';
import { show, short, LOOP, REAL, cityWorld, PLAN, drive, end, since, gathers, connects, worldOf, inMs, writeHold, dropHold, letGo, fileRequest, resultIs, GO, otherProgram, CART, buyer } from './request-helpers.mjs';

export const tests = [];
const t = (ids, name, fn, extra = {}) => tests.push({ ids, name, fn, ...extra });

const TTL = 5000;
const OTHER = { connected: true, expired: false, lease: { sessionId: 'someone-elses-session', agentId: 'agent-test-1' } };
// A gather that is under way for as long as the test runs: nothing to send but heartbeats.
const LONG_GATHER = { next: { gather: 'pending' }, pendingReads: 1000000 };
// Every place is closed: the driver holds the agent and has nothing to do at all.
const NO_WORK = { sources: [{ sourceId: 'pine_logs', failureReason: 'level_too_low', yields: 'twig' }] };

const beats = (dir, t0 = 0) => since(dir, t0).filter((c) => c.cmd === 'heartbeat');
const NOT_RENEWING = [...READS, 'areas', 'lease-status', 'claimable', 'disconnect'];
const renewals = (dir) => callsOf(dir).filter((c) => c.code === 0 && !NOT_RENEWING.includes(c.cmd));
const lost = (dir) => logOf(dir).filter((l) => ['lease_lost', 'city_reset', 'reconnect', 'control_lost', 'reconnect_unclear', 'city_down', 'crashed'].includes(l.event));
const takebackLines = (out) => String(out).split('\n').filter((l) => /^TAKEBACK:/.test(l.trim()));
const names = (dir) => logOf(dir).slice(-12).map((l) => l.event).join(' ');

// Not lost once: one connect, no 404, and no line about a loss.
function neverLost(dir, what) {
  const calls = callsOf(dir);
  const bad = calls.filter((c) => c.code !== 0 && /404|no longer active|expired|not connected/.test(c.err));
  assert(bad.length === 0, `${what}: the lease ran out: ${brief(bad.slice(0, 4))} (${short(bad[0]?.err, 80)}); heartbeats: ${beats(dir).length}`);
  assert(lost(dir).length === 0, `${what}: ${show(lost(dir)[0])}`);
  assert(connects(dir).length === 1, `${what}: ${connects(dir).length} connects, want 1`);
}
// Each heartbeat comes a fifth of the lease after the last thing that renewed it: not (much) before, not (much) after.
function rhythm(dir, ttl, what, { until = Infinity } = {}) {
  const r = renewals(dir).filter((c) => c.t < until);
  const fifth = ttl / 5;
  for (let i = 1; i < r.length; i++) {
    const quiet = r[i].t - r[i - 1].end;
    assert(quiet <= fifth + 1500, `${what}: nothing renewed the lease for ${quiet} ms (a fifth of ${ttl} is ${fifth}), between ${r[i - 1].cmd} and ${r[i].cmd}`);
    if (r[i].cmd === 'heartbeat') assert(r[i].t - r[i - 1].t >= fifth * 0.8, `${what}: a heartbeat ${r[i].t - r[i - 1].t} ms after the ${r[i - 1].cmd} that renewed the lease; it is sent when nothing has renewed it for a fifth (${fifth} ms)`);
  }
}
// Longer than n leases, counted from now.
const outlast = (ttl, n = 2.2) => sleep(ttl * n);
// The computer sleeps until the lease has run out.
async function asleep(dir, p) {
  p.child.kill('SIGSTOP');
  const limit = Date.now() + 25000;
  await sleep(300); // a call that was under way ends
  while (Date.now() < worldOf(dir).leaseUntil + 600) {
    assert(Date.now() < limit, 'setup: the lease did not run out while the driver stood still');
    await sleep(100);
  }
  const t0 = Date.now();
  p.child.kill('SIGCONT');
  return t0;
}
// The driver ends by itself, or null.
const endsBy = (p, ms) => Promise.race([p.done, sleep(ms).then(() => null)]);
const holding = (dir) => connects(dir).length === 1 && (gathers(dir).length >= 1 || beats(dir).length >= 1);

// ---------- it keeps the agent ----------
t(['DRV-45'], 'the test ground: with a lease of 1.2 s and no heartbeat, a read of the agent answers 404 and a heartbeat "no longer active"; with one in time it does not', async () => {
  const dir = setup({ w: cityWorld({ leaseTtlMs: 1200 }) });
  const city = (...a) => { const r = spawnSync(process.execPath, [WRAP, ...a, 'agent-test-1'], { env: env(dir), encoding: 'utf8', timeout: 20000 }); return { code: r.status, err: r.stderr }; };
  assert(city('connect').code === 0 && city('context').code === 0, 'setup: connect and context');
  await sleep(700);
  assert(city('heartbeat').code === 0, 'a heartbeat in time');
  await sleep(700);
  assert(city('context').code === 0, 'a read after a renewed lease');
  await sleep(1400);
  const c = city('context');
  const h = city('heartbeat');
  assert(c.code !== 0 && /^404/.test(c.err) && h.code !== 0 && /no longer active/.test(h.err), `after the lease: ${show(c)} ${show(h)}`);
});
for (const [label, args] of [['--fast', LOOP], ['a real 5 s tick', REAL]]) {
  t(['DRV-45'], `a gather that takes longer than two leases (${label}): the driver holds the agent all the time, a heartbeat each fifth of the lease, one gather, one connect`, async () => {
    await drive({ over: { leaseTtlMs: TTL, ...LONG_GATHER }, args }, async (dir) => {
      await outlast(TTL);
      const now = Date.now();
      neverLost(dir, 'a long gather');
      rhythm(dir, TTL, 'a long gather', { until: now });
      assert(now - renewals(dir).pop().end < TTL / 5 + 1500, 'the last renewal is too long ago');
      assert(gathers(dir).length === 1, `${gathers(dir).length} gathers while the first was under way`);
      const w = worldOf(dir);
      assert(w.connected === true && w.leaseUntil > Date.now(), `the City says connected ${w.connected}, ${w.leaseUntil - Date.now()} ms left`);
      const c = events(dir, 'connected')[0];
      assert(c && Math.abs(c.leaseSeconds - TTL / 1000) < 0.01, `connected line: ${show(c)} (log-format: leaseSeconds, here 5)`);
      assert(events(dir, 'heartbeat_failed').length === 0, show(events(dir, 'heartbeat_failed')[0]));
    });
  });
}
t(['DRV-45', 'DRV-36'], 'a tick (5 s) longer than the lease (3 s), nothing to do, "takeback": false: it neither loses the agent nor stops', async () => {
  await drive({ over: { leaseTtlMs: 3000, ...NO_WORK }, config: { takeback: false }, args: REAL, ready: (d) => beats(d).length >= 1 }, async (dir, p) => {
    await sleep(12000);
    await waitFor(() => callsOf(dir).filter((c) => c.cmd === 'context').length >= 3, 60000, 'the third tick (setup; a busy computer needs longer than 12 s)');
    neverLost(dir, 'a tick longer than the lease');
    rhythm(dir, 3000, 'a tick longer than the lease');
    assert(p.child.exitCode === null, 'the driver ended');
  });
});
t(['DRV-45'], 'a tick of 30 s and a lease of 20 s (the driver looks up every 5 s while it waits): the lease never comes near its end (about 40 s)', async () => {
  await drive({ over: { leaseTtlMs: 20000, ...NO_WORK }, config: { tickSeconds: 30 }, args: REAL, ready: (d) => beats(d).length >= 1 }, async (dir) => {
    await waitFor(() => callsOf(dir).filter((c) => c.cmd === 'context').length >= 2, 45000, 'the second tick');
    await sleep(1000);
    neverLost(dir, 'a tick of 30 s');
    const r = renewals(dir);
    for (let i = 1; i < r.length; i++) assert(r[i].t - r[i - 1].end < 10000, `${r[i].t - r[i - 1].end} ms with nothing to renew a lease of 20 s`);
  });
});
t(['DRV-45', 'DRV-29'], 'a stay at a place (go central) longer than two leases: heartbeats all the time, then the request is done and the plan goes on, one connect', async () => {
  await drive({ over: { leaseTtlMs: TTL } }, async (dir) => {
    const id = fileRequest(dir, GO(0.2));
    const a = await waitFor(() => events(dir, 'arrived').find((l) => l.id === id), 30000, 'the agent to arrive');
    const t0 = Date.parse(a.t);
    await resultIs(dir, id, 'done', { started: true });
    const t1 = Date.now();
    assert(t1 - t0 > 2 * TTL, `setup: the stay took ${t1 - t0} ms`);
    neverLost(dir, 'a stay');
    rhythm(dir, TTL, 'a stay');
    assert(beats(dir, t0).filter((c) => c.t < t1).length >= 5, `${beats(dir, t0).length} heartbeats in a stay of ${t1 - t0} ms`);
    await waitFor(() => gathers(dir, 'pine_logs', t1)[0], 20000, 'the plan to go on');
  });
});
t(['DRV-45'], 'slow reads (0.9 s each) that make one tick longer than the lease (3.5 s): heartbeats between the reads of that tick, the lease never runs out', async () => {
  const slow = Object.fromEntries(['context', 'needs', 'inventory', 'merchants', 'progression'].map((c) => [c, 900]));
  await drive({ over: { leaseTtlMs: 3500, ...NO_WORK }, rules: { slow }, ready: (d) => connects(d).length === 1 }, async (dir) => {
    const at = () => callsOf(dir).filter((c) => c.cmd === 'context');
    await waitFor(() => at().length >= 4, 40000, '4 ticks');
    neverLost(dir, 'a slow tick');
    const [, a, b] = at();
    const inside = callsOf(dir).filter((c) => c.t > a.t && c.t < b.t);
    const last = inside.filter((c) => READS.includes(c.cmd)).pop();
    assert(last.end - a.t > 3500, `setup: the tick took only ${last.end - a.t} ms: ${brief(inside)}`);
    assert(inside.some((c) => c.cmd === 'heartbeat' && c.t < last.t), `no heartbeat between the reads of a tick of ${last.end - a.t} ms: ${brief(inside)}`);
    const l = renewals(dir);
    for (let i = 1; i < l.length; i++) assert(l[i].t - l[i - 1].end < 3500, `${l[i].t - l[i - 1].end} ms with nothing to renew the lease`);
  });
});
t(['DRV-45'], 'an agent whose own actions renew the lease each tick gets no needless heartbeat (gathers at --fast, a lease of 60 s)', async () => {
  await drive({ over: { leaseTtlMs: 60000 } }, async (dir) => {
    await waitFor(() => gathers(dir).length >= 6, 30000, '6 gathers');
    assert(beats(dir).length === 0, `${beats(dir).length} heartbeats although an action had just renewed the lease: ${brief(callsOf(dir).slice(-8))}`);
    neverLost(dir, 'at work');
  });
});
t(['DRV-45'], 'a connect answer with no leaseTtlMs counts as 5 minutes: `connected` says leaseSeconds 300, and no heartbeat in the first 8 s', async () => {
  const reply = { connect: { stdout: { connected: true, agentId: 'agent-test-1', lease: { sessionId: 's-1', agentId: 'agent-test-1' } } } };
  await drive({ over: { connected: true, connects: 1, ...LONG_GATHER }, rules: { reply } }, async (dir) => {
    await sleep(8000);
    assert(events(dir, 'connected')[0]?.leaseSeconds === 300, `connected line: ${show(events(dir, 'connected')[0])}`);
    assert(beats(dir).length === 0, `${beats(dir).length} heartbeats in 8 s (a fifth of 5 minutes is 60 s)`);
    neverLost(dir, 'no leaseTtlMs');
  });
});

// ---------- it sends none ----------
t(['DRV-45', 'DRV-01'], 'a dry run longer than three leases, also with somebody else holding the agent: no heartbeat, no connect', async () => {
  for (const over of [{}, { connected: true }]) {
    const dir = setup({ w: cityWorld({ leaseTtlMs: 1000, ...over }), config: PLAN });
    const r = await run(dir, ['--config', 'driver.json', '--dry-run', '--ticks', '2'], { timeoutMs: 40000 });
    const calls = callsOf(dir);
    assert(r.code === 0 && calls[calls.length - 1].t - calls[0].t > 3000, `setup: exit ${r.code}, ${calls.length} calls: ${short(r.out, 200)}`);
    assert(calls.every((c) => READS.includes(c.cmd)), `a dry run sent ${brief(calls.filter((c) => !READS.includes(c.cmd)))}`);
  }
});
t(['DRV-45', 'DRV-14'], 'a dry run whose read answers 404 stops (exit 1, "dry run stopped:") and sends no heartbeat to look into it', async () => {
  const dir = setup({ w: cityWorld(), config: PLAN, rules: { fail: { needs: { stderr: '404 ' } } } });
  const r = await run(dir, ['--config', 'driver.json', '--dry-run', '--ticks', '3'], { timeoutMs: 40000 });
  assert(r.code === 1 && /^dry run stopped:/m.test(r.err), `exit ${r.code}: ${short(r.err)}`);
  assert(callsOf(dir).every((c) => READS.includes(c.cmd)), `sent ${brief(callsOf(dir).filter((c) => !READS.includes(c.cmd)))}`);
});
// PAUSE and a hold: with quick calls, and with a heartbeat and a disconnect that
// take longer than a fifth of the lease, so that a heartbeat is under way when the
// pause comes, or is due while the disconnect is. `heartbeatClaims`: a late one
// would take the agent back from its owner.
for (const [label, rules] of [['quick calls', {}], ['a slow heartbeat', { slow: { heartbeat: 1300 } }], ['a slow disconnect', { slow: { disconnect: 1800 } }]]) {
  t(['DRV-45', 'DRV-03', 'DRV-30'], `a PAUSE${label === 'quick calls' ? ' and then a hold, each' : ''} longer than the lease (${label}): no heartbeat after the hand-back, the agent stays free, and heartbeats again afterwards`, async () => {
    const ttl = 4000;
    await drive({ over: { leaseTtlMs: ttl, heartbeatClaims: true, ...LONG_GATHER }, rules, ready: (d) => beats(d).length >= 1 }, async (dir) => {
      const free = async (what) => {
        const d = callsOf(dir).filter((c) => c.cmd === 'disconnect').pop();
        await sleep(ttl + 1000);
        const after = toCity(since(dir, d.t));
        assert(after.length === 0, `${what}: after its disconnect it sent ${brief(after)}`);
        assert(worldOf(dir).connected === false, `${what}: RELEASED says true and the City says the agent is held`);
      };
      const back = async (n, what) => {
        await waitFor(() => connects(dir).length === n, 30000, `the connect after ${what}`);
        const c = connects(dir)[n - 1];
        await waitFor(() => beats(dir, c.t).length >= 2, 20000, `heartbeats after ${what}`);
      };
      const at = new Date().toISOString();
      writePause(dir, { by: 'bob', at, until: inMs(20 * 60e3) });
      await waitFor(() => readReleased(dir)?.for === at && readReleased(dir).released === true, 40000, 'RELEASED with released: true');
      await free('a PAUSE');
      fs.rmSync(path.join(dir, 'PAUSE'));
      await back(2, 'the PAUSE');
      assert(lost(dir).length === 0, `a loss was logged: ${show(lost(dir)[0])}`);
      if (label !== 'quick calls') return;
      await letGo(dir, 'race', writeHold(dir, 'race', 20 * 60e3).at);
      await free('a hold');
      dropHold(dir, 'race');
      await back(3, 'the hold');
      assert(lost(dir).length === 0, `a loss was logged: ${show(lost(dir)[0])}`);
    });
  });
}
for (const [label, rules] of [['quick calls', {}], ['a slow heartbeat', { slow: { heartbeat: 1300 } }], ['a slow disconnect', { slow: { disconnect: 1800 } }]]) {
  t(['DRV-45', 'DRV-04'], `after a stop (${label === 'quick calls' ? 'SIGINT, SIGTERM' : 'SIGINT'}; ${label}): no heartbeat, the disconnect is the last call, exit 0, and the agent stays free`, async () => {
    for (const sig of label === 'quick calls' ? ['SIGINT', 'SIGTERM'] : ['SIGINT']) {
      await drive({ over: { leaseTtlMs: 4000, heartbeatClaims: true, ...LONG_GATHER }, rules, ready: (d) => beats(d).length >= 1 }, async (dir, p) => {
        const t0 = Date.now();
        p.child.kill(sig);
        const r = await endsBy(p, 20000);
        assert(r, `${sig}: still running 20 s later`);
        await sleep(2000);
        const calls = toCity(callsOf(dir));
        assert(calls[calls.length - 1].cmd === 'disconnect' && calls.filter((c) => c.cmd === 'disconnect').length === 1, `${sig}: last calls: ${brief(calls.slice(-4))}`);
        assert(beats(dir, t0 + 300).length === 0, `${sig}: ${beats(dir, t0 + 300).length} heartbeats after the stop`);
        assert(r.code === 0 && worldOf(dir).connected === false, `${sig}: exit ${r.code}, connected ${worldOf(dir).connected}`);
      });
    }
  });
}
t(['DRV-45', 'DRV-05'], 'the run limit (7.2 s, a lease of 3 s, a slow disconnect): heartbeats until then, none after it, one hand-back, exit 0', async () => {
  const dir = setup({ w: cityWorld({ leaseTtlMs: 3000, heartbeatClaims: true, ...LONG_GATHER }), config: { ...PLAN, maxRunHours: 0.002 }, rules: { slow: { disconnect: 1500 } } });
  const r = await run(dir, LOOP, { timeoutMs: 40000 });
  await sleep(1000);
  const limit = events(dir, 'time_limit')[0];
  assert(r.code === 0 && limit, `exit ${r.code}, time_limit ${show(limit)}`);
  assert(beats(dir).length >= 4, `setup: ${beats(dir).length} heartbeats before the limit`);
  const calls = toCity(callsOf(dir));
  assert(beats(dir, Date.parse(limit.t) + 100).length === 0 && calls[calls.length - 1].cmd === 'disconnect', `after the run limit: ${brief(calls.slice(-4))}`);
  assert(worldOf(dir).connected === false, 'the agent is still held');
});

// ---------- a 404 ----------
t(['DRV-45'], 'a read of the agent answers 404 (context, needs, inventory, progression, one a time) while the lease is good: the next call is a heartbeat, in the same tick, and the driver goes on with one connect (real 5 s tick, about 30 s)', async () => {
  const reads = ['context', 'needs', 'inventory', 'progression'];
  const steps = reads.map((cmd, i) => ({ id: `nf-${cmd}`, cmd, skip: i ? 0 : 1, ...(i ? { after: `nf-${reads[i - 1]}`, afterMs: 3000 } : {}), stderr: '404 ' }));
  await drive({ rules: { steps }, args: REAL }, async (dir) => {
    await waitFor(() => callsOf(dir).some((c) => c.how === 'step:nf-progression'), 60000, 'the four 404s');
    await sleep(2500);
    const calls = toCity(callsOf(dir));
    const bad = [];
    for (const cmd of reads) {
      const i = calls.findIndex((c) => c.how === `step:nf-${cmd}`);
      const n = calls[i + 1];
      if (n?.cmd !== 'heartbeat' || n.t - calls[i].end > 2000) bad.push(`after the 404 to ${cmd}: ${n ? `${n.args.join(' ')} ${n.t - calls[i].end} ms later` : 'nothing'}`);
    }
    assert(bad.length === 0, bad.join('; '));
    const last = calls.find((c) => c.how === 'step:nf-progression');
    await waitFor(() => gathers(dir, null, last.t).length >= 1, 20000, 'a gather after the 404s');
    assert(connects(dir).length === 1 && lost(dir).length === 0, `the lease was good: ${connects(dir).length} connects, ${show(lost(dir)[0])}`);
  });
});
// The City drops the lease (the driver's clock says that it is good): the read shows it first.
const DROPPED = { steps: [{ id: 'drop', cmd: 'context', skip: 1, patch: { world: { leaseUntil: 1 } } }] };
t(['DRV-45', 'DRV-12', 'DRV-13'], 'a 404 because the City dropped the lease early: heartbeat, city_reset with a TAKEBACK: line, one connect, all within the same tick, and the agent works on (real 5 s tick)', async () => {
  await drive({ rules: DROPPED, args: REAL }, async (dir, p) => {
    const drop = await waitFor(() => callsOf(dir).find((c) => c.how === 'pass:drop'), 30000, 'the drop');
    await waitFor(() => connects(dir).length === 2, 15000, 'the reconnect');
    assert(drop.code !== 0 && /404/.test(drop.err), `setup: the context read said ${show(drop.err)}`);
    const c = connects(dir)[1];
    assert(toCity(since(dir, drop.t))[0].cmd === 'heartbeat', `after the 404: ${brief(since(dir, drop.t).slice(0, 4))}`);
    assert(c.t - drop.end < 4000, `the connect came ${c.t - drop.end} ms after the 404 (a tick is 5 s)`);
    await waitFor(() => gathers(dir, null, c.t).length >= 1, 20000, 'a gather after the reconnect');
    const r = await end(p);
    assert(events(dir, 'city_reset').length === 1 && events(dir, 'lease_lost').length === 0, `events: ${names(dir)} (not by the clock, so DRV-12 and DRV-13)`);
    assert(takebackLines(r.err).length === 1, `${takebackLines(r.err).length} TAKEBACK: lines: ${short(r.err)}`);
    assert(connects(dir).length === 2, `${connects(dir).length} connects`);
  });
});

// ---------- the lease ran out while the program stood still ----------
t(['DRV-45', 'DRV-12'], 'the computer slept past the lease during a long gather, twice within 2 minutes: each time lease_lost and one connect, no city_reset, no TAKEBACK: line on stderr or in takebackLog, and heartbeats again', async () => {
  await drive({ over: { leaseTtlMs: TTL, ...LONG_GATHER }, config: { takebackLog: 'mine.log' } }, async (dir, p) => {
    for (const n of [1, 2]) {
      const t0 = await asleep(dir, p);
      await waitFor(() => connects(dir).length === n + 1 || p.child.exitCode !== null, 20000, `the connect after sleep ${n}`);
      assert(p.child.exitCode === null, `sleep ${n}: the driver stopped`);
      await outlast(TTL, 1.5);
      assert(connects(dir).length === n + 1, `sleep ${n}: ${connects(dir).length - n} connects, want 1`);
      assert(events(dir, 'lease_lost').length === n, `sleep ${n}: ${events(dir, 'lease_lost').length} lease_lost lines; ${names(dir)}`);
      const c = connects(dir)[n];
      assert(beats(dir, c.t).length >= 2 && since(dir, c.end).every((x) => x.code === 0), `sleep ${n}: after the connect: ${brief(since(dir, c.end).slice(0, 8))}`);
      assert(c.t - t0 < 10000, `sleep ${n}: the connect came ${c.t - t0} ms after waking`);
    }
    const r = await end(p);
    assert(events(dir, 'city_reset').length === 0 && events(dir, 'control_lost').length === 0, names(dir));
    assert(takebackLines(r.err).length === 0, short(r.err));
    assert(!fs.existsSync(path.join(dir, 'mine.log')) || fs.readFileSync(path.join(dir, 'mine.log'), 'utf8').trim() === '', 'takebackLog got a line');
    assert(r.code === 0, `exit ${r.code}`);
  });
});
t(['DRV-45', 'DRV-12'], 'the computer slept past the lease while the agent gathers one after the other: lease_lost, one connect, no TAKEBACK: line, and it gathers again', async () => {
  await drive({ over: { leaseTtlMs: 3000 } }, async (dir, p) => {
    await asleep(dir, p);
    await waitFor(() => connects(dir).length === 2 || p.child.exitCode !== null, 20000, 'the connect');
    const c = connects(dir)[1];
    assert(c, `the driver stopped: ${names(dir)}`);
    await waitFor(() => gathers(dir, null, c.t).length >= 3, 20000, 'gathers after the connect');
    const r = await end(p);
    assert(connects(dir).length === 2 && events(dir, 'lease_lost').length === 1 && events(dir, 'city_reset').length === 0, `${connects(dir).length} connects; ${names(dir)}`);
    assert(takebackLines(r.err).length === 0 && r.code === 0, `exit ${r.code}: ${short(r.err)}`);
  });
});
t(['DRV-45', 'DRV-12', 'DRV-13'], 'the computer slept past the lease and the helper claims the agent again by itself inside the heartbeat (heartbeatClaims): the driver takes the new session as its own, with a note, no lease_lost, no connect and no TAKEBACK: line; a City reset later is taken back, not called control_lost', async () => {
  await drive({ over: { leaseTtlMs: TTL, heartbeatClaims: true, ...LONG_GATHER } }, async (dir, p) => {
    const notes = () => events(dir, 'note').length;
    const n0 = notes();
    const t0 = await asleep(dir, p);
    await outlast(TTL, 1.5);
    assert(p.child.exitCode === null && worldOf(dir).connected === true && worldOf(dir).leaseUntil > Date.now(), `the agent is not held; ${names(dir)}`);
    assert(worldOf(dir).connects === 2, `setup: the helper made ${worldOf(dir).connects - 1} new sessions, want 1: ${brief(since(dir, t0).slice(0, 4))}`);
    assert(notes() === n0 + 1 && connects(dir).length === 1 && lost(dir).length === 0, `${notes() - n0} notes, ${connects(dir).length} connects; ${names(dir)}`);
    // Now a City reset; the helper's own file still names the session of now.
    const f = path.join(dir, 'rules.json');
    fs.writeFileSync(`${f}.new`, JSON.stringify({ steps: [{ id: 'gone', cmd: 'heartbeat', stderr: LEASE_GONE }] }));
    fs.renameSync(`${f}.new`, f);
    await waitFor(() => connects(dir).length === 2 || p.child.exitCode !== null, 15000, 'the takeback');
    const r = await end(p);
    assert(events(dir, 'control_lost').length === 0 && events(dir, 'city_reset').length === 1, names(dir));
    assert(takebackLines(r.err).length === 1, `${takebackLines(r.err).length} TAKEBACK: lines, want 1 (the City reset), none for the helper's own claim: ${short(r.err)}`);
  });
});
t(['DRV-45', 'DRV-07'], 'the computer slept past the lease and the reconnect is refused (another controller): one try, control_lost, exit 1, nothing after it', async () => {
  await drive({ over: { leaseTtlMs: 3000, refuseConnectAfter: 1, ...LONG_GATHER } }, async (dir, p) => {
    const t0 = await asleep(dir, p);
    const r = await endsBy(p, 15000);
    assert(r, `still running 15 s after waking: ${names(dir)}`);
    assert(r.code === 1 && events(dir, 'control_lost').length >= 1 && connects(dir, t0).length === 1, `exit ${r.code}, ${connects(dir, t0).length} connects; ${names(dir)}`);
    assert(since(dir, connects(dir, t0)[0].t).every((c) => c.cmd === 'lease-status'), `after the refused connect: ${brief(since(dir, connects(dir, t0)[0].t))}`);
  });
});
for (const claims of [false, true]) {
  t(['DRV-45', 'DRV-36'], `"takeback": false and the computer slept past the lease${claims ? ', and the helper claims the agent again by itself (heartbeatClaims): the driver hands it back,' : ':'} control_lost, exit 1, no connect, and the agent is free`, async () => {
    await drive({ over: { leaseTtlMs: 3000, heartbeatClaims: claims, ...LONG_GATHER }, config: { takeback: false } }, async (dir, p) => {
      const t0 = await asleep(dir, p);
      const r = await endsBy(p, 15000);
      assert(r, `still running 15 s after waking: ${names(dir)}; ${brief(since(dir, t0).slice(0, 6))}`);
      assert(r.code === 1 && events(dir, 'control_lost').length >= 1, `exit ${r.code}; ${names(dir)}`);
      const calls = toCity(since(dir, t0));
      assert(connects(dir).length === 1, `connected again: ${brief(calls.slice(0, 6))}`);
      assert(calls.filter((c) => c.cmd === 'gather').length === 0 && beats(dir, t0).length <= 1, `went on after the loss: ${brief(calls)}`);
      if (claims) assert(worldOf(dir).connects === 2 && calls[calls.length - 1].cmd === 'disconnect' && calls[calls.length - 1].code === 0, `want the claimed session handed back with a disconnect: ${brief(calls)}; the City gave ${worldOf(dir).connects} sessions`);
      const w = worldOf(dir);
      assert(w.connected === false || w.leaseUntil < Date.now(), 'the agent is still held');
      assert(takebackLines(r.err).length === 0, short(r.err));
    });
  });
}

// City trouble at the reconnect of a lease that ran out. `asleepThen`: the connects after the first are answered as given.
const later = (times, stderr) => ({ steps: [{ id: 'first', cmd: 'connect', pass: true }, { id: 'bad', cmd: 'connect', after: 'first', times, stderr }] });
for (const [what, stderr, args] of [['a 502', HTML_502, REAL], ['"too many requests"', 'HTTP 429 Too Many Requests', LOOP]]) {
  t(['DRV-45'], `the computer slept past the lease and the City answers the reconnect twice with ${what}: tried again${args === REAL ? ' each tick (a tick of 20 s, so that the sleep ends in the middle of one)' : ' (--fast, which makes the quiet minute 0)'}, then reconnect ok, no TAKEBACK: line, no city_reset, the agent held${args === REAL ? ' (about 50 s)' : ''}`, async () => {
    await drive({ over: { leaseTtlMs: 8000, ...LONG_GATHER }, rules: later(2, stderr), args, config: args === REAL ? { tickSeconds: 20 } : {} }, async (dir, p) => {
      const t0 = await asleep(dir, p);
      await waitFor(() => connects(dir, t0).some((c) => c.code === 0) || p.child.exitCode !== null, 70000, 'a connect that works');
      assert(p.child.exitCode === null, `the driver stopped: ${names(dir)}`);
      const c = connects(dir, t0);
      assert(c.length === 3 && c[0].code !== 0 && c[1].code !== 0, `connects: ${brief(c)}`);
      if (args === REAL) {
        // The first try is in the middle of a tick, the second at the next one, the third a whole tick later.
        const [a, b] = [c[1].t - c[0].end, c[2].t - c[1].end];
        assert(a > 3000 && a < 22000 && b > 17000 && b < 26000, `the tries came ${a} and ${b} ms after the one before; a tick is 20 s, and the first try was in the middle of one`);
      }
      const between = toCity(since(dir, c[0].t)).filter((x) => x.t < c[2].t && x.cmd !== 'connect' && !READS.includes(x.cmd));
      assert(between.length === 0, `sent while it held nothing: ${brief(between)}`);
      await waitFor(() => beats(dir, c[2].t).filter((x) => x.code === 0).length >= 2, 20000, 'heartbeats after the reconnect');
      const re = events(dir, 'reconnect').filter((l) => l.ok);
      assert(re.length === 1 && re[0].because === 'lease_lost' && re[0].retried === true, `reconnect lines: ${show(events(dir, 'reconnect'))} (log-format: because "lease_lost", retried true)`);
      const r = await end(p);
      assert(events(dir, 'lease_lost').length === 1 && events(dir, 'city_reset').length === 0 && events(dir, 'control_lost').length === 0 && takebackLines(r.err).length === 0, `${names(dir)}: ${short(r.err)}`);
    });
  });
}
t(['DRV-45'], 'the computer slept past the lease and the City never takes the reconnect (502 each time): tried each tick until the 10 minutes are over (here 12 s, CITY_STARTER_RESET_RETRY_MS), then city_down, exit 1, no TAKEBACK: line (about 35 s)', async () => {
  await drive({ over: { leaseTtlMs: 6000, ...LONG_GATHER }, rules: later(null, HTML_502), args: REAL, env: { CITY_STARTER_RESET_RETRY_MS: '12000' } }, async (dir, p) => {
    const t0 = await asleep(dir, p);
    const r = await endsBy(p, 45000);
    assert(r, `still running 45 s after waking: ${names(dir)}`);
    const c = connects(dir, t0);
    assert(r.code === 1 && events(dir, 'city_down').length === 1 && events(dir, 'control_lost').length === 0, `exit ${r.code}; ${names(dir)}`);
    assert(c.length >= 3, `${c.length} tries in 12 s at a 5 s tick: ${brief(c)}`);
    assert(events(dir, 'lease_lost').length === 1 && events(dir, 'city_reset').length === 0 && takebackLines(r.err).length === 0, `${names(dir)}: ${short(r.err)}`);
    assert(events(dir, 'stop').pop()?.why === 'city_down', `stop line: ${show(events(dir, 'stop').pop())}`);
  });
});
t(['DRV-45', 'DRV-12'], 'while it tries that reconnect again, another program opens a session in the same skill folder: control_lost, exit 1, no further connect', async () => {
  const rules = later(null, HTML_502);
  rules.steps.push({ id: 'ls', cmd: 'lease-status', after: 'bad', times: null, stdout: OTHER });
  await drive({ over: { leaseTtlMs: 6000, ...LONG_GATHER }, rules, args: REAL }, async (dir, p) => {
    const t0 = await asleep(dir, p);
    const r = await endsBy(p, 25000);
    assert(r, `still running 25 s after waking: ${names(dir)}`);
    assert(r.code === 1 && events(dir, 'control_lost').length >= 1 && connects(dir, t0).length === 1, `exit ${r.code}, ${connects(dir, t0).length} connects, want 1; ${names(dir)}`);
  });
});

// ---------- the local lease-status, and a second owner in the same skill folder ----------
t(['DRV-45'], 'just before each heartbeat, gather, sale, meal, food bought and hand-back (a PAUSE, Ctrl-C), the driver reads the local lease-status', async () => {
  const seen = new Set();
  const check = (dir) => {
    const calls = callsOf(dir);
    calls.forEach((c, i) => {
      if (READS.includes(c.cmd) || ['lease-status', 'connect'].includes(c.cmd)) return;
      seen.add(c.cmd);
      const b = calls[i - 1];
      assert(b?.cmd === 'lease-status' && c.t - b.end < 1500, `before ${c.args.join(' ')} came ${b ? b.args.join(' ') : 'nothing'}, not lease-status`);
    });
  };
  await drive({ over: { leaseTtlMs: 3000, ...LONG_GATHER }, ready: (d) => beats(d).length >= 3 }, async (dir) => {
    const at = new Date().toISOString();
    writePause(dir, { by: 'bob', at, until: inMs(20 * 60e3) });
    await waitFor(() => readReleased(dir)?.for === at && readReleased(dir).released === true, 40000, 'RELEASED');
    check(dir);
  });
  await drive({ over: { hunger: { state: 'hungry', value: 70 }, items: { crystal: 9, log: 40 }, merchants: [CART, buyer('Wood Buyer', 'log', 5, 4)] }, config: { sell: { over: 20 } }, ready: (d) => ['eat', 'trade', 'gather'].every((v) => callsOf(d).some((c) => c.cmd === v)) }, async (dir, p) => { await end(p); check(dir); });
  assert(['heartbeat', 'gather', 'trade', 'eat', 'disconnect'].every((v) => seen.has(v)), `setup: seen only ${[...seen].join(', ')}`);
});
// The driver stands still between two calls, never between a lease-status and the call it is for; then another program connects.
async function strangerConnects(dir, p, { slept = false } = {}) {
  for (let k = 0; ; k++) {
    p.child.kill('SIGSTOP');
    await sleep(400);
    if (callsOf(dir).pop().cmd !== 'lease-status') break;
    assert(k < 40, 'setup: the driver always stood still right after a lease-status');
    p.child.kill('SIGCONT');
    await sleep(70);
  }
  if (slept) await waitFor(() => Date.now() > worldOf(dir).leaseUntil + 500, 25000, 'the end of the lease');
  await otherProgram(dir);
  return { until: worldOf(dir).leaseUntil, t0: Date.now() };
}
// "it sends nothing, leaves that session alone and stops as in DRV-07"
function leftAlone(dir, r, { until, t0 }) {
  const sent = toCity(since(dir, t0)).filter((c) => !READS.includes(c.cmd));
  assert(sent.length === 0, `with another program's session in the skill folder it sent ${brief(sent)}`);
  const w = worldOf(dir);
  assert(w.connected === true && w.connects === 2 && w.leaseUntil === until, `the other program's session: connected ${w.connected}, ${w.connects} sessions, its lease moved by ${w.leaseUntil - until} ms`);
  assert(takebackLines(r.err).length === 0, short(r.err));
}
for (const [what, over, slept] of [
  ['while the driver waits for a long gather', { leaseTtlMs: TTL, ...LONG_GATHER }, false],
  ['while the driver gathers one after the other', { leaseTtlMs: 60000 }, false],
  ['while the computer slept past the lease', { leaseTtlMs: TTL, ...LONG_GATHER }, true],
]) {
  for (const takeback of slept ? [true, false] : [true]) {
    t(['DRV-45', 'DRV-07'], `another program connects from the same skill folder ${what}${takeback ? '' : ' ("takeback": false)'}: the driver sends nothing more (no heartbeat, action, connect or disconnect), leaves that session as it is, and stops: control_lost, exit 1`, async () => {
      await drive({ over, config: { takeback } }, async (dir, p) => {
        const other = await strangerConnects(dir, p, { slept });
        p.child.kill('SIGCONT');
        const r = await endsBy(p, 15000);
        assert(r, `still running 15 s later: ${names(dir)}; ${brief(toCity(since(dir, other.t0)).slice(0, 8))}`);
        leftAlone(dir, r, other);
        assert(r.code === 1 && events(dir, 'control_lost').length >= 1, `exit ${r.code}; ${names(dir)}`);
      });
    });
  }
}
// "a stop, the run limit or a PAUSE that was already under way ends as usual": exit 0 after a stop or the run limit.
// If the driver saw the other session first, it had stopped by itself before that: control_lost, exit 1.
const usualEnd = (dir, r, what) => assert(r.code === (events(dir, 'control_lost').length ? 1 : 0), `${what}: exit ${r.code}; ${names(dir)}: ${short(r.err)}`);
for (const sig of ['SIGINT', 'SIGTERM']) {
  t(['DRV-45', 'DRV-04'], `a stop (${sig}) when another program has just connected from the same skill folder: no disconnect, that session stays as it is, and the driver ends as usual`, async () => {
    await drive({ over: { leaseTtlMs: 60000, ...LONG_GATHER } }, async (dir, p) => {
      const other = await strangerConnects(dir, p);
      p.child.kill(sig);
      p.child.kill('SIGCONT');
      const r = await endsBy(p, 15000);
      assert(r, `still running 15 s after ${sig}`);
      leftAlone(dir, r, other);
      usualEnd(dir, r, sig);
    });
  });
}
t(['DRV-45', 'DRV-05'], 'the run limit comes when another program has just connected from the same skill folder: no disconnect, that session stays as it is, and the driver ends', async () => {
  await drive({ over: { leaseTtlMs: 60000, ...LONG_GATHER }, config: { maxRunHours: 0.002 } }, async (dir, p) => {
    const started = Date.parse(events(dir, 'start')[0].t);
    const other = await strangerConnects(dir, p);
    assert(Date.now() - started < 7000, 'setup: the run limit had passed before the other program connected');
    await sleep(Math.max(0, started + 8000 - Date.now()));
    p.child.kill('SIGCONT');
    const r = await endsBy(p, 15000);
    assert(r, 'still running 15 s after the run limit');
    leftAlone(dir, r, other);
    usualEnd(dir, r, 'the run limit');
  });
});
for (const how of ['a PAUSE', 'a hold']) {
  t(['DRV-45', 'DRV-03', 'DRV-30'], `${how} comes when another program has just connected from the same skill folder: no disconnect, RELEASED says true (the driver holds nothing), and when it ends the driver does not connect again but stops: control_lost, exit 1`, async () => {
    await drive({ over: { leaseTtlMs: 60000, ...LONG_GATHER } }, async (dir, p) => {
      const other = await strangerConnects(dir, p);
      let at;
      if (how === 'a PAUSE') { at = new Date().toISOString(); writePause(dir, { by: 'bob', at, until: inMs(20 * 60e3) }); } else at = writeHold(dir, 'race', 20 * 60e3).at;
      p.child.kill('SIGCONT');
      if (how === 'a PAUSE') await waitFor(() => readReleased(dir)?.for === at && readReleased(dir).released === true, 20000, `RELEASED with released: true for the PAUSE (it is ${show(readReleased(dir))}; ${names(dir)})`);
      else await letGo(dir, 'race', at);
      await sleep(1500);
      leftAlone(dir, { err: '' }, other);
      if (how === 'a PAUSE') fs.rmSync(path.join(dir, 'PAUSE')); else dropHold(dir, 'race');
      const r = await endsBy(p, 20000);
      assert(r, `still running 20 s after ${how} ended: ${names(dir)}; ${brief(toCity(since(dir, other.t0)).slice(-5))}`);
      leftAlone(dir, r, other);
      assert(r.code === 1 && events(dir, 'control_lost').length >= 1, `exit ${r.code}; ${names(dir)}`);
    });
  });
}
const UNREADABLE = { fail: { 'lease-status': { stderr: 'lease-status: EACCES: permission denied' } } };
t(['DRV-45'], 'lease-status cannot be read at all: the heartbeats and actions go out all the same, the agent is held longer than two leases, a PAUSE and Ctrl-C hand it back', async () => {
  for (const over of [{ leaseTtlMs: TTL, ...LONG_GATHER }, { leaseTtlMs: TTL }]) {
    await drive({ over, rules: UNREADABLE }, async (dir, p) => {
      await outlast(TTL);
      neverLost(dir, 'lease-status unreadable');
      assert(over.next ? beats(dir).length >= 5 : gathers(dir).length >= 5, `${beats(dir).length} heartbeats, ${gathers(dir).length} gathers`);
      assert(callsOf(dir).some((c) => c.cmd === 'lease-status' && c.code !== 0), 'setup: lease-status was never read');
      if (over.next) {
        const at = new Date().toISOString();
        writePause(dir, { by: 'bob', at, until: inMs(20 * 60e3) });
        await waitFor(() => readReleased(dir)?.for === at && readReleased(dir).released === true, 40000, 'RELEASED with released: true');
        assert(worldOf(dir).connected === false, 'RELEASED says true and the agent is held');
      }
      const r = await end(p);
      assert(r.code === 0 && worldOf(dir).connected === false, `exit ${r.code}, connected ${worldOf(dir).connected}; ${names(dir)}`);
    });
  }
});
t(['DRV-45', 'DRV-07'], 'lease-status cannot be read and another program has connected from the same skill folder: the session in the answer to the next heartbeat gives it away: control_lost, exit 1, and nothing after that one heartbeat, no disconnect either', async () => {
  await drive({ over: { leaseTtlMs: 10000, ...LONG_GATHER }, rules: UNREADABLE }, async (dir, p) => {
    p.child.kill('SIGSTOP');
    await sleep(400);
    await otherProgram(dir);
    const t0 = Date.now();
    p.child.kill('SIGCONT');
    const r = await endsBy(p, 15000);
    assert(r, `still running 15 s later: ${names(dir)}; notes: ${show(events(dir, 'note').map((l) => l.note))}`);
    const sent = toCity(since(dir, t0)).filter((c) => !READS.includes(c.cmd));
    assert(sent.length === 1 && sent[0].cmd === 'heartbeat', `it sent ${brief(sent)}, want one heartbeat`);
    assert(r.code === 1 && events(dir, 'control_lost').length >= 1, `exit ${r.code}; ${names(dir)}`);
    assert(worldOf(dir).connected === true && worldOf(dir).connects === 2 && takebackLines(r.err).length === 0, `the other session: connected ${worldOf(dir).connected}, ${worldOf(dir).connects} sessions; ${short(r.err)}`);
  });
});

// ---------- "too many requests" ----------
// A tick of 2 minutes: what comes after one minute is no tick.
for (const [what, cmd, skip, ttl] of [['a read', 'needs', 0, 300000], ['a heartbeat', 'heartbeat', 0, 30000]]) {
  t(['DRV-45', 'DRV-09'], `"too many requests" to ${what}, with a tick of 2 minutes and a lease of ${ttl / 1000} s: nothing goes to the City for one minute, and then the driver looks after its lease at once, not at the next tick (about 80 s)`, async () => {
    const rules = { fail: { [cmd]: { skip, times: 1, stderr: 'HTTP 429 Too Many Requests' } } };
    await drive({ over: { leaseTtlMs: ttl, ...LONG_GATHER }, rules, config: { tickSeconds: 120 }, args: REAL, ready: (d) => callsOf(d).some((c) => c.how === 'fail') }, async (dir) => {
      const hit = callsOf(dir).find((c) => c.how === 'fail');
      const next = await waitFor(() => toCity(since(dir, hit.t))[0], 100000, 'a call after the 429');
      const gap = next.t - hit.end;
      assert(gap >= 60000, `${next.args.join(' ')} came ${gap} ms after the 429`);
      assert(gap < 75000, `the next call (${next.args.join(' ')}) came ${gap} ms after the 429; it waits one minute, also when the tick is longer`);
      await sleep(3000);
      assert(['heartbeat', 'connect'].includes(next.cmd), `the first call after the minute is ${next.args.join(' ')}, want the heartbeat (or, for a lease that ran out meanwhile, the connect)`);
      const w = worldOf(dir);
      assert(w.connected === true && w.leaseUntil > Date.now() && events(dir, 'control_lost').length === 0, `the agent is not held: ${names(dir)}`);
    });
  });
}

// ---------- another loss that a heartbeat finds ----------
const NOBODY = { nobody: true };
const goneBeat = (leaseStatus) => ({ steps: [{ id: 'gone', cmd: 'heartbeat', skip: 1, stderr: LEASE_GONE }, { id: 'ls', cmd: 'lease-status', after: 'gone', times: null, ...leaseStatus }] });
t(['DRV-45', 'DRV-12', 'DRV-13'], 'a heartbeat finds the lease gone before its time, and nobody else there: city_reset, one TAKEBACK: line, one connect, and heartbeats again', async () => {
  await drive({ over: { leaseTtlMs: TTL, ...LONG_GATHER }, rules: goneBeat(NOBODY) }, async (dir, p) => {
    await waitFor(() => connects(dir).length === 2 || p.child.exitCode !== null, 20000, 'the reconnect');
    const c = connects(dir)[1];
    assert(c, `the driver stopped: ${names(dir)}`);
    await waitFor(() => beats(dir, c.t).length >= 2, 15000, 'heartbeats after the reconnect');
    const r = await end(p);
    assert(events(dir, 'city_reset').length === 1 && events(dir, 'city_reset')[0].takeback === true && events(dir, 'lease_lost').length === 0, names(dir));
    assert(takebackLines(r.err).length === 1 && connects(dir).length === 2 && r.code === 0, `exit ${r.code}, ${connects(dir).length} connects: ${short(r.err)}`);
  });
});
for (const [what, opts] of [
  ['lease-status shows a session of another program', { rules: goneBeat({ stdout: OTHER }) }],
  ['the heartbeat says control_lost', { rules: { steps: [{ id: 'gone', cmd: 'heartbeat', skip: 1, times: null, stderr: 'control_lost: another controller has this agent' }] } }],
  ['"takeback": false, and nobody else there', { rules: goneBeat(NOBODY), config: { takeback: false } }],
]) {
  t(['DRV-45', 'DRV-07', 'DRV-36'], `a heartbeat finds a loss, and ${what}: control_lost, exit 1, no connect, no TAKEBACK: line, nothing sent after it`, async () => {
    await drive({ over: { leaseTtlMs: TTL, ...LONG_GATHER }, ...opts }, async (dir, p) => {
      const r = await endsBy(p, 15000);
      const gone = callsOf(dir).find((c) => c.how === 'step:gone');
      assert(gone, `setup: the loss never came: ${names(dir)}`);
      assert(r, `still running: ${names(dir)}`);
      assert(r.code === 1 && events(dir, 'control_lost').length >= 1, `exit ${r.code}; ${names(dir)}`);
      assert(since(dir, gone.t).every((c) => c.cmd === 'lease-status'), `after the loss: ${brief(since(dir, gone.t))}`);
      assert(takebackLines(r.err).length === 0, short(r.err));
    });
  });
}
t(['DRV-45', 'DRV-13'], 'a heartbeat answered 502 is no loss: heartbeat_failed, no connect, the next one about 15 s later; when that one finds the lease gone, city_reset names the 502 and the heartbeat (about 35 s)', async () => {
  const steps = [
    { id: 'five', cmd: 'heartbeat', stderr: HTML_502 },
    { id: 'gone', cmd: 'heartbeat', after: 'five', stderr: LEASE_GONE },
    { id: 'ls', cmd: 'lease-status', times: null, nobody: true },
  ];
  await drive({ over: { leaseTtlMs: 60000, ...LONG_GATHER }, rules: { steps }, args: REAL }, async (dir, p) => {
    await waitFor(() => connects(dir).length === 2 || p.child.exitCode !== null, 55000, 'the reconnect');
    const at = (id) => callsOf(dir).find((c) => c.how === `step:${id}`);
    const [five, gone] = [at('five'), at('gone')];
    assert(five && gone, `heartbeats: ${brief(beats(dir))}; ${names(dir)}`);
    const wait = gone.t - five.end;
    assert(wait > 11000 && wait < 21000, `the next heartbeat came ${wait} ms after the 502 (log-format: again after 15 seconds)`);
    assert(events(dir, 'heartbeat_failed').length === 1, `${events(dir, 'heartbeat_failed').length} heartbeat_failed lines`);
    const c = connects(dir)[1];
    assert(c && c.t > gone.t, `a connect after the 502 alone, or none: ${names(dir)}`);
    const z = events(dir, 'city_reset')[0];
    assert(z && z.after5xx === 502 && /^heartbeat/.test(String(z.call5xx)), `city_reset: ${show(z)}`);
  });
});

// ---------- status after 3 failed ticks ----------
const status = (dir) => run(dir, ['status'], { test: false, timeoutMs: 20000 });
const lastProblem = (out) => (String(out).split('\n').find((l) => /^Last problem/i.test(l.trim())) || '').trim();
const hhmm = (ms) => { const d = new Date(ms); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
// Failed ticks: a tick may read again after its heartbeat, so lines within 2 s of each other are one tick (real 5 s ticks).
const failedTicks = (dir) => events(dir, 'read_failed').map((l) => Date.parse(l.t)).filter((x, i, a) => !i || x - a[i - 1] > 2000).length;
const NOT_FOUND = ['context answers 404 and the heartbeats work', 'context', '404 '];
for (const [what, cmd, stderr, nextMinute] of [[...NOT_FOUND, false], ['needs answers 500', 'needs', '500 Internal Server Error', false], [...NOT_FOUND, true]]) {
  t(['DRV-45', 'DRV-24'], `${nextMinute ? 'long: ' : ''}3 failed ticks in a row (${what}): status shows it as the last problem, with the time it began and What to do${nextMinute ? '; in the next minute it still says the time it began (up to about 75 s)' : ' (about 20 s)'}`, async () => {
    await drive({ rules: { steps: [{ id: 'bad', cmd, skip: 1, times: null, stderr }] }, args: REAL }, async (dir) => {
      const first = await waitFor(() => callsOf(dir).find((c) => c.how === 'step:bad'), 30000, 'the first failed read');
      await waitFor(() => failedTicks(dir) >= 3, 40000, '3 failed ticks');
      await sleep(1500);
      const check = (s) => {
        const l = lastProblem(s.out);
        assert(l && !/none/i.test(l), `after ${failedTicks(dir)} failed ticks: ${show(l)}`);
        assert(l.includes(hhmm(first.t)) || l.includes(hhmm(first.end)), `it began at ${hhmm(first.t)}, status says ${show(l)}`);
        assert(/read|404|500|answer|City/i.test(l) && /What to do:/i.test(s.out), `it does not say what and what to do: ${short(s.out)}`);
      };
      check(await status(dir));
      if (nextMinute) {
        await sleep(Math.max(0, 60000 - (first.t % 60000) - (Date.now() - first.t)) + 6500);
        check(await status(dir));
      }
      assert(connects(dir).length === 1, `${connects(dir).length} connects although every heartbeat worked`);
    });
  }, nextMinute ? { long: true } : {});
}
t(['DRV-45', 'DRV-24'], 'two failed ticks, a good one, two failed ones: not 3 in a row, so status says no problem', async () => {
  const bad = (id, more) => ({ id, cmd: 'needs', times: 2, stderr: '500 Internal Server Error', ...more });
  const dir = setup({ w: cityWorld(), config: PLAN, rules: { steps: [bad('a', { skip: 1 }), { id: 'good', cmd: 'needs', after: 'a', pass: true }, bad('b', { after: 'good' })] } });
  const r = await run(dir, ['--config', 'driver.json', '--ticks', '6', '--fast'], { timeoutMs: 60000 });
  assert(r.code === 0 && events(dir, 'read_failed').length === 4, `setup: exit ${r.code}, ${events(dir, 'read_failed').length} read_failed`);
  const s = await status(dir);
  assert(/none/i.test(lastProblem(s.out)), `status says ${show(lastProblem(s.out))}`);
});

// ---------- long: about once a minute (HELDOUT_LONG=1) ----------
for (const [what, spec] of [
  ['a connect answer with no leaseTtlMs (5 minutes)', { over: { connected: true, connects: 1, ...LONG_GATHER }, rules: { reply: { connect: { stdout: { connected: true, agentId: 'agent-test-1', lease: { sessionId: 's-1', agentId: 'agent-test-1' } } } } } }],
  ['a lease of an hour (a fifth is 12 minutes)', { over: { leaseTtlMs: 3600000, ...LONG_GATHER } }],
]) {
  t(['DRV-45'], `long: ${what}: still a heartbeat about once a minute (about 2.5 min)`, async () => {
    await drive({ ...spec, args: REAL }, async (dir) => {
      await waitFor(() => beats(dir).length >= 2, 160000, 'two heartbeats');
      const [a, b] = beats(dir);
      const g = gathers(dir)[0];
      for (const gap of [a.t - g.t, b.t - a.t]) assert(gap > 45000 && gap < 75000, `${gap} ms between two renewals, want about 60000`);
      neverLost(dir, what);
    });
  }, { long: true });
}
for (const [what, slept] of [['after its own expired lease', true], ['after the City dropped the lease (DRV-12)', false]]) {
  t(['DRV-45', 'DRV-12'], `long: a tick of 5 minutes and a City in trouble at the reconnect ${what}: the reconnect is tried again once a minute, not once a tick (about 2.5 min)`, async () => {
    const rules = slept ? later(2, HTML_502) : { steps: [...goneBeat(NOBODY).steps, { id: 'bad', cmd: 'connect', after: 'gone', times: 2, stderr: HTML_502 }] };
    await drive({ over: { leaseTtlMs: 20000, ...LONG_GATHER }, rules, config: { tickSeconds: 300 }, args: REAL }, async (dir, p) => {
      const n = connects(dir).length;
      if (slept) await asleep(dir, p);
      await waitFor(() => connects(dir).slice(n).some((c) => c.code === 0) || p.child.exitCode !== null, 200000, 'a connect that works');
      const c = connects(dir).slice(n);
      assert(c.length === 3, `connects: ${brief(c)}; ${names(dir)}`);
      for (const i of [1, 2]) assert(c[i].t - c[i - 1].end > 50000 && c[i].t - c[i - 1].end < 75000, `try ${i + 1} came ${c[i].t - c[i - 1].end} ms after the one before, want about 60000`);
    });
  }, { long: true });
}
