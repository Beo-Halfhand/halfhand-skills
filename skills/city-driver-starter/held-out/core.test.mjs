// Held-out tests: reads, actions, honest gains, version line, bad settings, self-test.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setup, world, run, start, callsOf, logOf, events, assert, brief, READS, ACTIONS, toCity, TESTED, SCRIPTS, waitFor, writePause, readReleased, sleep } from './lib.mjs';

export const tests = [];
const t = (ids, name, fn) => tests.push({ ids, name, fn });

// ---------- DRV-01 ----------
// covers: DRV-01@2c7c81
const dryWorlds = {
  idle: world(),
  hungry: world({ hunger: { state: 'hungry', value: 70 } }),
  loaded: world({ items: { crystal: 9, log: 14 } }),
  starvingWithFood: world({ hunger: { state: 'starving', value: 95 }, items: { crystal: 1, noodles: 2, log: 12 } }),
};
for (const [label, w] of Object.entries(dryWorlds)) {
  t(['DRV-01'], `--dry-run --ticks 3 on a ${label} agent sends no connect and no action, only reads`, async () => {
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
t(['DRV-01', 'DRV-39'], '--dry-run on a hungry agent with no food: it reads definition item for the foods in the shops and logs the meal it would buy (the more filling one), and sends nothing: with --once and with --ticks 3', async () => {
  const bakery = { name: 'Bakery', source: 'outlet', offer: { acceptsItemId: 'crystal', acceptsQuantity: 4, paysItemId: 'bread', paysQuantity: 1 } };
  const w = world({ hunger: { state: 'hungry', value: 70 }, foods: { noodles: 24, bread: 100 } });
  for (const more of [['--once'], ['--ticks', '3', '--fast']]) {
    const dir = setup({ w: { ...w, merchants: [...w.merchants, bakery] } });
    const r = await run(dir, ['--config', 'driver.json', '--dry-run', ...more]);
    const calls = callsOf(dir);
    for (const id of ['noodles', 'bread']) assert(calls.some((c) => c.args.join(' ') === `definition item ${id}`), `${more[0]}: no definition item ${id} (exit ${r.code}): ${brief(calls)}`);
    const bad = calls.filter((c) => !READS.includes(c.cmd));
    assert(bad.length === 0 && r.code === 0, `${more[0]}: exit ${r.code}, sent: ${brief(bad)}`);
    const would = events(dir, 'would').map((l) => [].concat(l.act).join(' '));
    assert(would.length > 0 && would.every((a) => a.startsWith('trade Bakery crystal')), `${more[0]}: it would send ${would.join(' | ') || 'nothing'}, want trade Bakery crystal 4`);
  }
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

// ---------- DRV-37 (DRV-02 before 0.6.0) ----------
// covers: DRV-37@a4783e
// None of the runs up to the quest-and-recipe test asks for `go`, a craft or a quest, so each may send only the
// first seven actions of DRV-37 and `heartbeat` (ACTIONS in lib.mjs) besides the reads. The local `lease-status`,
// which DRV-45 reads before each action, is no call to the City (toCity in lib.mjs).
const CLOSED = [{ sourceId: 'pine_logs', failureReason: 'level_too_low', yields: 'log' }];
const liveScenarios = {
  'gather idle': [world(), {}],
  'hungry, buys food': [world({ hunger: { state: 'hungry', value: 70 } }), {}],
  'loaded, sells': [world({ items: { crystal: 2, log: 30 } }), {}],
  'work mode': [world(), { mode: 'work' }],
  'blocked source': [world({ sources: [{ sourceId: 'pine_logs', failureReason: 'no_tool', yields: 'log' }] }), { jobs: ['pine_logs'] }],
  'failing gathers (backoff)': [world({ next: { gather: 'failed:not_enough_items' } }), {}],
  'pending gather': [world({ next: { gather: 'pending' }, pendingReads: 2 }), {}],
  'sell never, hungry, no crystal, nothing open': [world({ hunger: { state: 'hungry', value: 70 }, items: { crystal: 0, log: 30 }, sources: CLOSED }), { sell: 'never' }],
  'keepAtLeast, loaded, nothing open': [world({ items: { crystal: 2, log: 30 }, sources: CLOSED }), { keepAtLeast: { log: 22 } }],
};
for (const [label, [w, cfg]] of Object.entries(liveScenarios)) {
  t(['DRV-37'], `live run (${label}) sends only connect/disconnect/eat/trade/gather/work/stop-work and heartbeat besides the reads`, async () => {
    const dir = setup({ w, config: cfg });
    const r = await run(dir, ['--config', 'driver.json', '--ticks', '6', '--fast']);
    const calls = callsOf(dir);
    assert(calls.some((c) => c.cmd === 'connect'), `never connected (exit ${r.code}): ${r.out.slice(0, 300)}`);
    const bad = toCity(calls).filter((c) => !READS.includes(c.cmd) && !ACTIONS.includes(c.cmd));
    assert(bad.length === 0, `sent outside the list: ${brief(bad)}`);
  });
}
t(['DRV-37'], 'a PAUSE while the agent works (stop-work path) still sends only listed commands', async () => {
  const dir = setup({ w: world({ agent: { id: 'agent-test-1', profession: 'lumberjack', isPerformingJob: true, activeAction: null, activeModule: null } }), config: { mode: 'work' } });
  const p = start(dir, ['--config', 'driver.json', '--ticks', '99999', '--fast']);
  await waitFor(() => events(dir, 'connected').length, 15000, 'connected');
  await sleep(400);
  const at = new Date().toISOString();
  writePause(dir, { by: 'heldout', at, until: new Date(Date.now() + 600000).toISOString() });
  await waitFor(() => readReleased(dir)?.for === at, 20000, 'RELEASED');
  p.child.kill('SIGTERM');
  await p.done;
  const bad = toCity(callsOf(dir)).filter((c) => !READS.includes(c.cmd) && !ACTIONS.includes(c.cmd));
  assert(bad.length === 0, `sent outside the list: ${brief(bad)}`);
});

// covers: DRV-37@a4783e
t(['DRV-37'], 'a quest ready to hand in and a recipe ready to craft in progression, but no "quests", no craft block and no command: no deliver-quest, craft or move-area, in a gather plan and in a plan with nothing open', async () => {
  for (const failureReason of [null, 'level_too_low']) {
    const capabilities = {
      sources: [{ sourceId: 'pine_logs', skill: 'woodcutting', requiredLevel: 1, failureReason, yields: 'log' }],
      recipes: [{ recipeId: 'plank', skill: 'crafting', requiredLevel: 1, failureReason: null, craftableBatches: 3 }],
      quests: [{ questId: 'first_logs', failureReason: null }],
    };
    const dir = setup({ w: world({ items: { crystal: 9, log: 30 }, loadAt: 1000 }), config: { jobs: ['pine_logs'] }, rules: { reply: { progression: { stdout: { capabilities } } } } });
    const r = await run(dir, ['--config', 'driver.json', '--ticks', '6', '--fast']);
    const calls = callsOf(dir);
    assert(calls.some((c) => c.cmd === 'progression' && c.how === 'reply'), `setup: the driver never read the list with the quest and the recipe (exit ${r.code}): ${brief(calls)}`);
    const bad = toCity(calls).filter((c) => !READS.includes(c.cmd) && !ACTIONS.includes(c.cmd));
    assert(bad.length === 0, `sent what nobody asked for (pine_logs ${failureReason || 'open'}): ${brief(bad)}`);
  }
});

// Until round 3 the settings spend, tools and quests did nothing yet, and two tests said so: that "quests": "auto"
// sends no deliver-quest, and that the driver names each of the three at start as doing nothing. They work now (DRV-32,
// 34, 35; spend.test.mjs, craft-quests.test.mjs), so what is left here is their start values: as if they were not there.
// covers: DRV-37@a4783e
t(['DRV-37'], 'the start values of spend, tools and quests are accepted and change nothing: with a quest and a recipe ready, only the first seven actions and heartbeat are sent', async () => {
  const capabilities = {
    sources: [{ sourceId: 'pine_logs', skill: 'woodcutting', requiredLevel: 1, failureReason: null, yields: 'log' }],
    recipes: [{ recipeId: 'plank', skill: 'crafting', requiredLevel: 1, failureReason: null, craftableBatches: 3 }],
    quests: [{ questId: 'first_logs', failureReason: null }],
  };
  const dir = setup({ w: world({ items: { crystal: 9, log: 30 }, loadAt: 1000 }), config: { jobs: ['pine_logs'], spend: { crystalFloor: 100, foodPerDay: 10 }, tools: { buy: [], perDay: 1, maxCrystal: 0 }, quests: 'ask' }, rules: { reply: { progression: { stdout: { capabilities } } } } });
  const r = await run(dir, ['--config', 'driver.json', '--ticks', '6', '--fast']);
  const calls = callsOf(dir);
  assert(r.code === 0 && calls.some((c) => c.cmd === 'gather'), `it did not run with them (exit ${r.code}): ${r.out.slice(0, 300)}; ${brief(calls)}`);
  const bad = toCity(calls).filter((c) => !READS.includes(c.cmd) && !ACTIONS.includes(c.cmd));
  assert(bad.length === 0, `sent what nobody asked for: ${brief(bad)}`);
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
// covers: DRV-08@855c12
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
t(['DRV-08'], `installed ${TESTED} (the checked version): skill_version carries no note; installed an older one (2026-12-04T15:18:53Z, the version checked before): it carries a note (log-format.md)`, async () => {
  const same = setup({ rules: { contextMerge: { latestSkillVersion: { version: TESTED, installedVersion: TESTED, updateAvailable: false } } } });
  await run(same, ['--config', 'driver.json', '--ticks', '3', '--fast']);
  const a = events(same, 'skill_version');
  assert(a.length === 1 && a[0].installed === TESTED && a[0].testedWith === TESTED, `same version: ${JSON.stringify(a)}`);
  assert(!a[0].note, `a note although installed = testedWith = ${TESTED}: ${JSON.stringify(a[0].note)}`);
  const old = setup({ rules: { contextMerge: { latestSkillVersion: { version: TESTED, installedVersion: '2026-12-04T15:18:53Z', updateAvailable: true } } } });
  await run(old, ['--config', 'driver.json', '--ticks', '3', '--fast']);
  const b = events(old, 'skill_version');
  assert(b.length === 1 && b[0].testedWith === TESTED, `older installed: ${JSON.stringify(b)}`);
  assert(b[0].note, `no note although installed 2026-12-04T15:18:53Z differs from testedWith ${TESTED}`);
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
    const tm = setTimeout(() => c.kill('SIGKILL'), 600000); // 0.5.0's self-test (447 checks) can take over 4 minutes beside the other held-out runs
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

// ---------- DRV-14 ----------
// Written from README DRV-14 (hash 3f4e59), README "On Windows" step 7, SKILL.md
// step 4, CHANGELOG 0.3.2 (W8), references/troubleshooting.md (the `dry run
// stopped:` row) and references/fake-city.md (`readNeedsConnect`). A 404, or an
// answer that the read needs control ("not connected"), to a read of the agent in
// a dry run or `sources`: exit 1, one stderr line starting `dry run stopped:` /
// `sources stopped:` that names the read and says what to check, no connect, no
// action, and no read started after the failing answer came back.
const BARE_404 = '404 '; // the helper's 404 with no body: "404 " and a newline (wrap-helper adds the newline)
// The brief's wording for a read that needs control. The skill's docs say only `not connected`.
const NOT_CONNECTED = 'not connected; run connect agent-test-1 first';
const PAGE_502 = ['502  <!DOCTYPE html>', '<html lang="en-US">', '<head><title>midnight.city | 502: Bad gateway</title></head>', '<body><span class="code-label">Error code 502</span></body>', '</html>'].join('\n');
const DRY = ['--config', 'driver.json', '--dry-run'];
const SOURCES = ['--config', 'driver.json', 'sources'];
const stopLines = (err, prefix) => err.split(/\r?\n/).filter((l) => l.startsWith(prefix));
const anyStopLine = (err) => [...stopLines(err, 'dry run stopped:'), ...stopLines(err, 'sources stopped:')];

// What DRV-14 promises, for one run that got `answer` to `read`.
//  why '404': the line says the City answered 404 (README step 7 quotes `dry run
//    stopped: the City answered 404`) and says to check the id against `claimable`
//    (README step 7, troubleshooting.md, CHANGELOG 0.3.2).
//  why 'control': the docs give no wording; the line must say what to check, taken
//    as naming `claimable` or the City skill's `SKILL.md` (CHANGELOG 0.3.2,
//    troubleshooting.md `read_failed` hint row, the-city.md).
function assertStopped(dir, r, { prefix, read, why }) {
  const calls = callsOf(dir);
  const failed = calls.find((c) => c.cmd === read && c.code !== 0);
  assert(failed, `the failing ${read} was never served (exit ${r.code}): ${brief(calls)}`);
  assert(r.signal == null, `killed after the timeout: it did not stop by itself. stderr: ${JSON.stringify(r.err.slice(0, 300))}`);
  assert(r.code === 1, `exit ${r.code}, want 1. stderr: ${JSON.stringify(r.err.slice(0, 300))}`);
  const lines = stopLines(r.err, prefix);
  assert(lines.length === 1, `want one stderr line starting "${prefix}", got ${lines.length}. stderr: ${JSON.stringify(r.err.slice(0, 400))}`);
  const line = lines[0];
  assert(new RegExp(`\\b${read}\\b`).test(line), `the line does not name the read "${read}": ${JSON.stringify(line)}`);
  if (why === '404') {
    if (prefix === 'dry run stopped:') assert(line.startsWith('dry run stopped: the City answered 404'), `README step 7 says it prints "dry run stopped: the City answered 404": ${JSON.stringify(line)}`);
    else assert(/\b404\b/.test(line), `the line does not say 404: ${JSON.stringify(line)}`);
    assert(line.includes('claimable'), `the line does not say to check the id against claimable: ${JSON.stringify(line)}`);
  } else {
    assert(line.includes('claimable') || line.includes('SKILL.md'), `the line does not say what to check (claimable, or the City skill's SKILL.md): ${JSON.stringify(line)}`);
  }
  const sent = calls.filter((c) => !READS.includes(c.cmd));
  assert(sent.length === 0, `sent besides reads (never connect to find out): ${brief(sent)}`);
  const after = calls.filter((c) => c.t > failed.end);
  assert(after.length === 0, `reads after the failing ${read} answer (it should stop at once): ${brief(after)}`);
}

// covers: DRV-14@3f4e59
t(['DRV-14'], 'dry run --once: context answered with the helper\'s bare 404 ("404 " and a newline): exit 1, "dry run stopped: the City answered 404" naming context and claimable, no connect', async () => {
  const dir = setup({ rules: { fail: { context: { stderr: BARE_404 } } } });
  const r = await run(dir, [...DRY, '--once'], { test: false, timeoutMs: 30000 });
  assertStopped(dir, r, { prefix: 'dry run stopped:', read: 'context', why: '404' });
});
// covers: DRV-14@3f4e59
t(['DRV-14'], 'dry run --ticks 5 at a real 5 s tick: a bare 404 on the first context stops it at once (within one tick), one read in all', async () => {
  const dir = setup({ rules: { fail: { context: { stderr: BARE_404 } } } });
  const r = await run(dir, [...DRY, '--ticks', '5'], { test: false, timeoutMs: 60000 });
  assertStopped(dir, r, { prefix: 'dry run stopped:', read: 'context', why: '404' });
  assert(callsOf(dir).length === 1, `want only the one context read, got: ${brief(callsOf(dir))}`);
  assert(r.ms < 5000, `took ${(r.ms / 1000).toFixed(1)} s; at once means before the next 5 s tick`);
});
// covers: DRV-14@3f4e59
t(['DRV-14'], 'dry run --ticks 5 against the fake City\'s own readNeedsConnect (reads by id answer "404 " until a connect): stops on context, never connects', async () => {
  const dir = setup({ w: world({ readNeedsConnect: true }) });
  const r = await run(dir, [...DRY, '--ticks', '5', '--fast'], { timeoutMs: 30000 });
  assertStopped(dir, r, { prefix: 'dry run stopped:', read: 'context', why: '404' });
});
// covers: DRV-14@3f4e59
t(['DRV-14'], 'dry run --ticks 5: context reads fine, then needs answers the bare 404: stops on needs, the line names needs, no read after', async () => {
  const dir = setup({ rules: { fail: { needs: { stderr: BARE_404 } } } });
  const r = await run(dir, [...DRY, '--ticks', '5', '--fast'], { timeoutMs: 30000 });
  assert(callsOf(dir).some((c) => c.cmd === 'context' && c.code === 0), 'no good context read before needs; scenario did not run');
  assertStopped(dir, r, { prefix: 'dry run stopped:', read: 'needs', why: '404' });
});
// covers: DRV-14@3f4e59
t(['DRV-14'], 'dry run --ticks 5: the first tick reads fine, inventory answers the bare 404 on the second tick: stops there, no read after', async () => {
  const dir = setup({ rules: { fail: { inventory: { skip: 1, stderr: BARE_404 } } } });
  const r = await run(dir, [...DRY, '--ticks', '5', '--fast'], { timeoutMs: 30000 });
  assert(callsOf(dir).some((c) => c.cmd === 'inventory' && c.code === 0), 'no good inventory read before the 404; scenario did not run');
  assertStopped(dir, r, { prefix: 'dry run stopped:', read: 'inventory', why: '404' });
});
// covers: DRV-14@3f4e59
t(['DRV-14'], 'dry run --ticks 5 on an idle gatherer: progression answers the bare 404: stops on progression, no read after', async () => {
  const dir = setup({ rules: { fail: { progression: { stderr: BARE_404 } } } });
  const r = await run(dir, [...DRY, '--ticks', '5', '--fast'], { timeoutMs: 30000 });
  assertStopped(dir, r, { prefix: 'dry run stopped:', read: 'progression', why: '404' });
});
// covers: DRV-14@3f4e59
t(['DRV-14'], `dry run --ticks 5: context answers "${NOT_CONNECTED}": exit 1, "dry run stopped:" naming context and what to check, no connect`, async () => {
  const dir = setup({ rules: { fail: { context: { stderr: NOT_CONNECTED } } } });
  const r = await run(dir, [...DRY, '--ticks', '5', '--fast'], { timeoutMs: 30000 });
  assertStopped(dir, r, { prefix: 'dry run stopped:', read: 'context', why: 'control' });
});
// covers: DRV-14@3f4e59
t(['DRV-14'], `dry run --ticks 5: needs answers "${NOT_CONNECTED}" on the second tick: stops there, names needs, no connect, no read after`, async () => {
  const dir = setup({ rules: { fail: { needs: { skip: 1, stderr: NOT_CONNECTED } } } });
  const r = await run(dir, [...DRY, '--ticks', '5', '--fast'], { timeoutMs: 30000 });
  assert(callsOf(dir).some((c) => c.cmd === 'needs' && c.code === 0), 'no good needs read before the refusal; scenario did not run');
  assertStopped(dir, r, { prefix: 'dry run stopped:', read: 'needs', why: 'control' });
});
// covers: DRV-14@3f4e59
t(['DRV-14'], 'sources: progression answers the bare 404: exit 1, "sources stopped:" naming progression, 404 and claimable, no connect', async () => {
  const dir = setup({ rules: { fail: { progression: { stderr: BARE_404 } } } });
  const r = await run(dir, SOURCES, { test: false, timeoutMs: 30000 });
  assertStopped(dir, r, { prefix: 'sources stopped:', read: 'progression', why: '404' });
});
// covers: DRV-14@3f4e59
t(['DRV-14'], 'sources against the fake City\'s own readNeedsConnect: stops on progression with "sources stopped:", never connects', async () => {
  const dir = setup({ w: world({ readNeedsConnect: true }) });
  const r = await run(dir, SOURCES, { test: false, timeoutMs: 30000 });
  assertStopped(dir, r, { prefix: 'sources stopped:', read: 'progression', why: '404' });
});
// covers: DRV-14@3f4e59
t(['DRV-14'], `sources: progression answers "${NOT_CONNECTED}": exit 1, "sources stopped:" naming progression and what to check, no connect`, async () => {
  const dir = setup({ rules: { fail: { progression: { stderr: NOT_CONNECTED } } } });
  const r = await run(dir, SOURCES, { test: false, timeoutMs: 30000 });
  assertStopped(dir, r, { prefix: 'sources stopped:', read: 'progression', why: 'control' });
});

// Controls: these answers are not DRV-14's stop (CHANGELOG 0.3.2: "A 429 or a 5xx still waits and reads again").
for (const [label, rules] of [
  ['context answers "429 Too Many Requests"', { fail: { context: { times: 1, stderr: '429 Too Many Requests' } } }],
  ['context answers the gateway\'s 502 page', { fail: { context: { times: 1, stderr: PAGE_502 } } }],
  ['needs answers "503 Service Unavailable"', { fail: { needs: { times: 1, stderr: '503 Service Unavailable' } } }],
]) {
  // covers: DRV-14@3f4e59
  t(['DRV-14'], `control: in a dry run, ${label} once: no "dry run stopped:" line, it reads again, exit 0, never connects`, async () => {
    const dir = setup({ rules });
    const r = await run(dir, [...DRY, '--ticks', '3', '--fast'], { timeoutMs: 110000 });
    const calls = callsOf(dir);
    const failed = calls.find((c) => c.code !== 0);
    assert(failed, `the failing answer was never served (exit ${r.code}): ${brief(calls)}`);
    assert(anyStopLine(r.err).length === 0, `stopped as DRV-14 for a ${failed.cmd} answer that is not a 404 or "not connected": ${JSON.stringify(anyStopLine(r.err))}`);
    assert(calls.some((c) => c.t > failed.end && READS.includes(c.cmd)), `no read after the failed ${failed.cmd} (exit ${r.code}): ${brief(calls)}`);
    assert(r.signal == null && r.code === 0, `exit ${r.code} (signal ${r.signal}). stderr: ${JSON.stringify(r.err.slice(0, 300))}`);
    const sent = calls.filter((c) => !READS.includes(c.cmd));
    assert(sent.length === 0, `dry run sent: ${brief(sent)}`);
  });
}
// covers: DRV-14@3f4e59
t(['DRV-14'], 'control: a live --once against the fake City\'s readNeedsConnect connects, reads, hands back, exit 0, no "stopped:" line', async () => {
  const dir = setup({ w: world({ readNeedsConnect: true }) });
  const r = await run(dir, ['--config', 'driver.json', '--once'], { test: false, timeoutMs: 60000 });
  const calls = callsOf(dir);
  assert(anyStopLine(r.err).length === 0, `a live --once printed a DRV-14 stop: ${JSON.stringify(anyStopLine(r.err))}`);
  assert(r.code === 0, `exit ${r.code}. stderr: ${JSON.stringify(r.err.slice(0, 300))}`);
  const conn = calls.findIndex((c) => c.cmd === 'connect' && c.code === 0);
  assert(conn >= 0, `never connected: ${brief(calls)}`);
  assert(calls.some((c, i) => i > conn && c.cmd === 'context' && c.code === 0), `no good context read after the connect: ${brief(calls)}`);
  const disc = calls.filter((c) => c.cmd === 'disconnect');
  assert(disc.length === 1 && toCity(calls).pop().cmd === 'disconnect', `want one disconnect, last: ${brief(calls)}`);
  assert(/^once:/m.test(r.out), `no "once:" console line: ${JSON.stringify(r.out.slice(0, 300))}`);
});
// covers: DRV-14@3f4e59
t(['DRV-14'], 'control: a live --once whose context answers the bare 404 is not DRV-14\'s stop: no "stopped:" line, it had connected and hands back once', async () => {
  const dir = setup({ rules: { fail: { context: { stderr: BARE_404 } } } });
  const r = await run(dir, ['--config', 'driver.json', '--once'], { test: false, timeoutMs: 60000 });
  const calls = callsOf(dir);
  assert(calls.some((c) => c.cmd === 'context' && c.code !== 0), `the 404 was never served (exit ${r.code}): ${brief(calls)}`);
  assert(anyStopLine(r.err).length === 0, `a live --once printed a DRV-14 stop: ${JSON.stringify(anyStopLine(r.err))}`);
  const conn = calls.findIndex((c) => c.cmd === 'connect' && c.code === 0);
  assert(conn >= 0, `never connected: ${brief(calls)}`);
  const disc = calls.filter((c) => c.cmd === 'disconnect');
  assert(disc.length === 1, `want one disconnect (DRV-04), got ${disc.length}: ${brief(calls)}`);
  const bad = toCity(calls).filter((c) => !READS.includes(c.cmd) && !ACTIONS.includes(c.cmd));
  assert(bad.length === 0, `sent outside the list: ${brief(bad)}`);
});
