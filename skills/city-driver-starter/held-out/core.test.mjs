// Held-out tests: reads, actions, honest gains, version line, bad settings, self-test.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setup, world, run, start, callsOf, logOf, events, assert, brief, READS, ACTIONS, TESTED, SCRIPTS, waitFor, writePause, readReleased, sleep } from './lib.mjs';

export const tests = [];
const t = (ids, name, fn) => tests.push({ ids, name, fn });

// ---------- DRV-01 ----------
const dryWorlds = {
  idle: world(),
  hungry: world({ hunger: { state: 'hungry', value: 70 } }),
  loaded: world({ items: { crystal: 9, log: 14 } }),
  starvingWithFood: world({ hunger: { state: 'starving', value: 95 }, items: { crystal: 1, noodles: 2, log: 12 } }),
};
for (const [label, w] of Object.entries(dryWorlds)) {
  t(['DRV-01'], `--dry-run --ticks 3 on a ${label} agent sends no connect and no action, only the five reads`, async () => {
    const dir = setup({ w });
    const r = await run(dir, ['--config', 'driver.json', '--dry-run', '--ticks', '3', '--fast']);
    const calls = callsOf(dir);
    assert(calls.length > 0, `no helper calls at all (exit ${r.code}): ${r.out.slice(0, 300)}`);
    const bad = calls.filter((c) => !READS.includes(c.cmd));
    assert(bad.length === 0, `dry run sent non-read commands: ${brief(bad)}`);
    assert(events(dir, 'would').length > 0, 'no "would" line logged');
  });
}
t(['DRV-01'], '--dry-run --once sends only reads', async () => {
  const dir = setup({ w: dryWorlds.hungry });
  await run(dir, ['--config', 'driver.json', '--dry-run', '--once']);
  const bad = callsOf(dir).filter((c) => !READS.includes(c.cmd));
  assert(callsOf(dir).length > 0, 'no calls');
  assert(bad.length === 0, `sent: ${brief(bad)}`);
});
t(['DRV-01'], '--dry-run with a PAUSE file arriving mid-run still sends no connect, disconnect or action', async () => {
  const dir = setup({ w: dryWorlds.loaded });
  const p = start(dir, ['--config', 'driver.json', '--dry-run', '--ticks', '60', '--fast']);
  await waitFor(() => events(dir, 'would').length >= 1, 15000, 'a would line');
  const at = new Date().toISOString();
  writePause(dir, { by: 'heldout', at, until: new Date(Date.now() + 1500).toISOString() });
  await waitFor(() => readReleased(dir)?.for === at, 15000, 'RELEASED for the dry-run pause').catch(() => {});
  await sleep(2500);
  p.child.kill('SIGTERM');
  await p.done;
  const bad = callsOf(dir).filter((c) => !READS.includes(c.cmd));
  assert(bad.length === 0, `dry run sent: ${brief(bad)}`);
});

// ---------- DRV-02 ----------
const liveScenarios = {
  'gather idle': [world(), {}],
  'hungry, buys food': [world({ hunger: { state: 'hungry', value: 70 } }), {}],
  'loaded, sells': [world({ items: { crystal: 2, log: 30 } }), {}],
  'work mode': [world(), { mode: 'work' }],
  'blocked source': [world({ sources: [{ sourceId: 'pine_logs', failureReason: 'no_tool', yields: 'log' }] }), { jobs: ['pine_logs'] }],
  'failing gathers (backoff)': [world({ next: { gather: 'failed:not_enough_items' } }), {}],
  'pending gather': [world({ next: { gather: 'pending' }, pendingReads: 2 }), {}],
};
for (const [label, [w, cfg]] of Object.entries(liveScenarios)) {
  t(['DRV-02'], `live run (${label}) sends only connect/disconnect/eat/trade/gather/work/stop-work besides the reads`, async () => {
    const dir = setup({ w, config: cfg });
    const r = await run(dir, ['--config', 'driver.json', '--ticks', '6', '--fast']);
    const calls = callsOf(dir);
    assert(calls.some((c) => c.cmd === 'connect'), `never connected (exit ${r.code}): ${r.out.slice(0, 300)}`);
    const bad = calls.filter((c) => !READS.includes(c.cmd) && !ACTIONS.includes(c.cmd));
    assert(bad.length === 0, `sent outside the list: ${brief(bad)}`);
  });
}
t(['DRV-02'], 'a PAUSE while the agent works (stop-work path) still sends only listed commands', async () => {
  const dir = setup({ w: world({ agent: { id: 'agent-test-1', profession: 'lumberjack', isPerformingJob: true, activeAction: null, activeModule: null } }), config: { mode: 'work' } });
  const p = start(dir, ['--config', 'driver.json', '--ticks', '99999', '--fast']);
  await waitFor(() => events(dir, 'connected').length, 15000, 'connected');
  await sleep(400);
  const at = new Date().toISOString();
  writePause(dir, { by: 'heldout', at, until: new Date(Date.now() + 600000).toISOString() });
  await waitFor(() => readReleased(dir)?.for === at, 20000, 'RELEASED');
  p.child.kill('SIGTERM');
  await p.done;
  const bad = callsOf(dir).filter((c) => !READS.includes(c.cmd) && !ACTIONS.includes(c.cmd));
  assert(bad.length === 0, `sent outside the list: ${brief(bad)}`);
});

// ---------- DRV-06 ----------
const lie = { submitted: true, outcome: { status: 'confirmed' } };
t(['DRV-06'], 'confirmed gathers that the next inventory read does not show are never logged as inventory_changed', async () => {
  const dir = setup({ rules: { reply: { gather: { stdout: lie } } } });
  await run(dir, ['--config', 'driver.json', '--ticks', '5', '--fast']);
  const acts = events(dir, 'act').filter((a) => a.act?.[0] === 'gather');
  assert(acts.length >= 1, 'no gather was sent; scenario did not run');
  const ch = events(dir, 'inventory_changed');
  assert(ch.length === 0, `logged a gain nothing measured: ${JSON.stringify(ch)}`);
});
t(['DRV-06'], 'a confirmed trade the inventory does not show logs no inventory_changed', async () => {
  const dir = setup({ w: world({ hunger: { state: 'hungry', value: 70 } }), rules: { reply: { trade: { stdout: lie }, eat: { stdout: lie }, gather: { stdout: lie } } } });
  await run(dir, ['--config', 'driver.json', '--ticks', '5', '--fast']);
  assert(events(dir, 'act').some((a) => a.act?.[0] === 'trade'), 'no trade was sent; scenario did not run');
  const ch = events(dir, 'inventory_changed');
  assert(ch.length === 0, `logged a gain nothing measured: ${JSON.stringify(ch)}`);
});
t(['DRV-06'], 'every inventory_changed delta equals the difference between two inventory reads, and follows a later read', async () => {
  const dir = setup({ w: world({ hunger: { state: 'hungry', value: 70 }, items: { crystal: 9, log: 12 } }) });
  await run(dir, ['--config', 'driver.json', '--ticks', '6', '--fast']);
  const inv = callsOf(dir).filter((c) => c.cmd === 'inventory' && c.code === 0).map((c) => ({ t: c.end, items: JSON.parse(c.out).items || {} }));
  const ch = events(dir, 'inventory_changed');
  assert(ch.length >= 1, 'no inventory_changed in a run that trades and gathers (expected at least one measured change)');
  const diffs = [];
  for (let i = 1; i < inv.length; i++) {
    const a = inv[i - 1].items, b = inv[i].items, d = {};
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const x = (b[k] || 0) - (a[k] || 0); if (x) d[k] = x; }
    diffs.push({ t: inv[i].t, d: JSON.stringify(Object.fromEntries(Object.entries(d).sort())) });
  }
  for (const c of ch) {
    const want = JSON.stringify(Object.fromEntries(Object.entries(c.delta || {}).filter(([, v]) => v).sort()));
    const m = diffs.find((x) => x.d === want && x.t <= Date.parse(c.t) + 5);
    assert(m, `inventory_changed ${want} at ${c.t} matches no measured difference between consecutive reads (${diffs.map((x) => x.d).join(', ')})`);
  }
});

// ---------- DRV-08 ----------
t(['DRV-08'], `skill_version is logged exactly once over a 5-tick run, testedWith ${TESTED}`, async () => {
  const dir = setup();
  await run(dir, ['--config', 'driver.json', '--ticks', '5', '--fast']);
  const sv = events(dir, 'skill_version');
  assert(sv.length === 1, `expected 1 skill_version line, got ${sv.length}`);
  assert(sv[0].testedWith === TESTED, `testedWith = ${sv[0].testedWith}, README DRV-08 says ${TESTED}`);
});
t(['DRV-08'], 'skill_version reports the installed version context gives (an older one), once, with the tested version', async () => {
  const dir = setup({ rules: { contextMerge: { latestSkillVersion: { version: '2026-12-02T00:00:00Z', installedVersion: '2026-11-20T10:00:00Z', updateAvailable: true } } } });
  await run(dir, ['--config', 'driver.json', '--ticks', '4', '--fast']);
  const sv = events(dir, 'skill_version');
  assert(sv.length === 1, `expected 1 skill_version line, got ${sv.length}`);
  assert(sv[0].installed === '2026-11-20T10:00:00Z', `installed = ${sv[0].installed}`);
  assert(sv[0].testedWith === TESTED, `testedWith = ${sv[0].testedWith}`);
});
t(['DRV-08'], `installed ${TESTED} (the checked version): skill_version carries no note; installed one version older: it carries a note (log-format.md)`, async () => {
  const same = setup({ rules: { contextMerge: { latestSkillVersion: { version: TESTED, installedVersion: TESTED, updateAvailable: false } } } });
  await run(same, ['--config', 'driver.json', '--ticks', '3', '--fast']);
  const a = events(same, 'skill_version');
  assert(a.length === 1 && a[0].installed === TESTED && a[0].testedWith === TESTED, `same version: ${JSON.stringify(a)}`);
  assert(!a[0].note, `a note although installed = testedWith = ${TESTED}: ${JSON.stringify(a[0].note)}`);
  const old = setup({ rules: { contextMerge: { latestSkillVersion: { version: TESTED, installedVersion: '2026-11-27T20:32:10Z', updateAvailable: true } } } });
  await run(old, ['--config', 'driver.json', '--ticks', '3', '--fast']);
  const b = events(old, 'skill_version');
  assert(b.length === 1 && b[0].testedWith === TESTED, `older installed: ${JSON.stringify(b)}`);
  assert(b[0].note, `no note although installed 2026-11-27T20:32:10Z differs from testedWith ${TESTED}`);
});
t(['DRV-08'], 'skill_version is logged once in a dry run too, and once across a pause and resume', async () => {
  const d1 = setup();
  await run(d1, ['--config', 'driver.json', '--dry-run', '--ticks', '3', '--fast']);
  const a = events(d1, 'skill_version');
  assert(a.length === 1 && a[0].testedWith === TESTED, `dry run: ${JSON.stringify(a)}`);
  const d2 = setup();
  const p = start(d2, ['--config', 'driver.json', '--ticks', '99999', '--fast']);
  await waitFor(() => events(d2, 'skill_version').length, 15000, 'skill_version');
  writePause(d2, { by: 'heldout', at: new Date().toISOString(), until: new Date(Date.now() + 1000).toISOString() });
  await waitFor(() => events(d2, 'pause_expired').length || events(d2, 'resumed').length, 20000, 'resume');
  await waitFor(() => events(d2, 'connected').length >= 2, 15000, 'reconnect after pause');
  await sleep(500);
  p.child.kill('SIGTERM');
  await p.done;
  const b = events(d2, 'skill_version');
  assert(b.length === 1, `expected 1 skill_version line across pause/resume, got ${b.length}`);
});

// ---------- DRV-10 ----------
const badConfigs = [
  ['tickSeconds', '"60" (a string)', { tickSeconds: '60' }],
  ['tickSeconds', '"Infinity"', { tickSeconds: 'Infinity' }],
  ['tickSeconds', '4 (below 5)', { tickSeconds: 4 }],
  ['tickSeconds', '3601 (above 3600)', { tickSeconds: 3601 }],
  ['maxRunHours', '"24" (a string)', { maxRunHours: '24' }],
  ['maxRunHours', '"Infinity"', { maxRunHours: 'Infinity' }],
  ['maxRunHours', '721 (above 720)', { maxRunHours: 721 }],
  ['logMaxMB', '0.05 (below 0.1)', { logMaxMB: 0.05 }],
  ['logMaxMB', '1001 (above 1000)', { logMaxMB: 1001 }],
  ['logMaxMB', '"5" (a string)', { logMaxMB: '5' }],
];
for (const [key, label, cfg] of badConfigs) {
  t(['DRV-10'], `${key} = ${label} is refused with exit 2, naming the setting, before any connect`, async () => {
    const dir = setup({ config: cfg });
    const r = await run(dir, ['--config', 'driver.json', '--ticks', '2'], { test: false, timeoutMs: 20000 });
    const sent = callsOf(dir).filter((c) => c.cmd === 'connect' || ACTIONS.includes(c.cmd));
    assert(sent.length === 0, `sent before refusing: ${brief(sent)}`);
    assert(r.code === 2, `exit ${r.code} (signal ${r.signal}), output: ${r.out.slice(0, 300)}`);
    assert(r.out.includes(key), `message does not name ${key}: ${r.out.slice(0, 300)}`);
  });
}
for (const v of ['3x', '1e2', '1.5', '-1', 'Infinity']) {
  t(['DRV-10'], `--ticks ${v} (not plain digits) is refused with exit 2 before any connect`, async () => {
    const dir = setup();
    const r = await run(dir, ['--config', 'driver.json', '--ticks', v], { test: false, timeoutMs: 20000 });
    const sent = callsOf(dir).filter((c) => c.cmd === 'connect' || ACTIONS.includes(c.cmd));
    assert(sent.length === 0, `sent before refusing: ${brief(sent)}`);
    assert(r.code === 2, `exit ${r.code} (signal ${r.signal}), output: ${r.out.slice(0, 300)}`);
  });
}

// ---------- DRV-11 ----------
t(['DRV-11'], 'selftest.mjs passes with no account (no MCITY_* env, empty HOME) and outbound network denied except 127.0.0.1', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drv-heldout-self-'));
  // Copy the whole skill (it reads its own docs), minus this held-out folder.
  const skill = path.join(SCRIPTS, '..');
  fs.cpSync(skill, dir, { recursive: true, filter: (src) => !src.startsWith(path.join(skill, 'held-out')) });
  const sdir = path.join(dir, 'scripts');
  const home = path.join(dir, 'home'); fs.mkdirSync(home);
  const e = { PATH: process.env.PATH, HOME: home, TMPDIR: os.tmpdir() };
  const node = process.execPath;
  let cmd = node, args = [path.join(sdir, 'selftest.mjs')], sandboxed = false;
  if (process.platform === 'darwin' && fs.existsSync('/usr/bin/sandbox-exec')) {
    const prof = '(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote ip "localhost:*"))(allow network-outbound (remote unix-socket))';
    cmd = '/usr/bin/sandbox-exec'; args = ['-p', prof, node, ...args]; sandboxed = true;
  }
  const r = await new Promise((res) => {
    const c = spawn(cmd, args, { cwd: dir, env: e, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = ''; c.stdout.on('data', (d) => (out += d)); c.stderr.on('data', (d) => (out += d));
    const tm = setTimeout(() => c.kill('SIGKILL'), 240000);
    c.on('close', (code) => { clearTimeout(tm); res({ code, out }); });
  });
  const m = r.out.match(/selftest: (\d+) ok, (\d+) failed/);
  assert(m, `no summary line (exit ${r.code}, sandboxed ${sandboxed}): ${r.out.slice(-400)}`);
  assert(m[2] === '0' && r.code === 0, `selftest: ${m[1]} ok, ${m[2]} failed, exit ${r.code}; tail: ${r.out.split('\n').filter((l) => /FAIL|fail/.test(l)).slice(0, 5).join(' / ')}`);
  if (!sandboxed) throw new Error('passed, but network could not be denied on this platform (no sandbox-exec)');
});

// ---------- no guarantee id: starting the driver through a symlinked folder ----------
// Not one of README's DRV lines: a plain test. Before 12-04 a driver started by a
// path through a symlink (macOS's /var -> /private/var temp folders, or an owner's
// linked folder) exited 0 and did nothing. Here: the same folder by its real path
// and through a link gives the same --version line, and a dry run through the link
// really runs (log.jsonl gets a `would` line).
t(['start-path'], 'started through a symlinked folder, driver.mjs answers --version as by its real path, and a --dry-run --once really runs', async () => {
  const real = fs.realpathSync(setup());
  const link = path.join(fs.realpathSync(os.tmpdir()), `drv-heldout-link-${process.pid}-${Date.now()}`);
  fs.symlinkSync(real, link);
  try {
    const byReal = await run(real, ['--version'], { test: false, timeoutMs: 20000, script: path.join(real, 'driver.mjs'), cwd: real });
    const byLink = await run(real, ['--version'], { test: false, timeoutMs: 20000, script: path.join(link, 'driver.mjs'), cwd: link });
    assert(byReal.code === 0 && /\d+\.\d+\.\d+/.test(byReal.out), `--version by the real path: exit ${byReal.code}, ${JSON.stringify(byReal.out.slice(0, 200))}`);
    assert(byLink.code === 0 && byLink.out.trim() === byReal.out.trim(), `--version through a symlinked folder: exit ${byLink.code}, ${JSON.stringify(byLink.out.slice(0, 200))}; by the real path: ${JSON.stringify(byReal.out.trim())}`);
    const dry = await run(real, ['--config', path.join(link, 'driver.json'), '--dry-run', '--once'], { test: false, timeoutMs: 30000, script: path.join(link, 'driver.mjs'), cwd: link });
    assert(dry.code === 0, `dry run through the link: exit ${dry.code}: ${dry.out.slice(0, 300)}`);
    assert(events(real, 'would').length >= 1, `dry run through the link logged no "would" line; log: ${JSON.stringify(logOf(real).map((l) => l.event))}, output: ${JSON.stringify(dry.out.slice(0, 200))}`);
    const sent = callsOf(real).filter((c) => !READS.includes(c.cmd));
    assert(sent.length === 0, `the dry run sent: ${brief(sent)}`);
  } finally { fs.unlinkSync(link); }
});
