// Held-out tests: DRV-23 (`node driver.mjs jobs`), DRV-24 (`status`), DRV-25
// (one driver per folder, `driver.lock`). City-driver 0.5.0.
// covers: DRV-23@3e9400
// covers: DRV-24@7ebe0a
// covers: DRV-25@c823e9
//
// Written from README DRV-23 to DRV-25 and "Quick commands", SKILL.md ("What is
// it doing?", the status example and "Last problem"), references/
// setup-and-update.md ("jobs (0.5.0)": the two menus, "As setup's step 5",
// "If driver.json can't be read, jobs says where it broke (line and column)"),
// references/troubleshooting.md ("A driver is already running from this
// folder") and references/log-format.md. No script source was read.
//
// The jobs menu is driven through stdin with setup-update.test.mjs's
// conversation helper: each answer waits for its question and picks an option
// by its words ("Add a job", "Make a job the first choice", "Turn this into a
// schedule", "Set the sell line", "Save and quit", "Quit without saving"; seen
// by running jobs, not from the code). status is read for its words only where
// the docs give them ("Last problem", "What to do", "seen in the bag", running /
// stopped); the rest of its screen is not pinned.
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setup, world, env as libEnv, run, start, callsOf, events, assert, brief, waitFor, sleep } from './lib.mjs';
import { converse, pick } from './setup-update.test.mjs';
import { LEASE_GONE } from './reset.test.mjs';

export const tests = [];
const t = (ids, name, fn, extra = {}) => tests.push({ ids, name, fn, ...extra });

const short = (s, n = 600) => String(s).replace(/\s+/g, ' ').slice(-n);
const read = (f) => fs.readFileSync(f);
const cfgOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'driver.json'), 'utf8'));
const backupsOf = (dir) => { try { return fs.readdirSync(path.join(dir, 'backups')).filter((n) => n.startsWith('driver.json.')); } catch { return []; } };
const SOURCES = [
  { sourceId: 'pine_logs', failureReason: null, yields: 'log' },
  { sourceId: 'oak_logs', failureReason: null, yields: 'oak_log' },
  { sourceId: 'ore_vein', failureReason: 'level_too_low', yields: 'copper_ore' },
];
const jobsWorld = (over = {}) => world({ sources: SOURCES, ...over });
const OWNERS = { skillDir: '../midnight-city-direct-control', agentId: 'agent-test-1', mode: 'gather', jobs: ['pine_logs'], keep: ['hammer'], food: [], tickSeconds: 37, maxRunHours: 12, logMaxMB: 7, takebackLog: 'takebacks.txt', words: { enabled: false, url: 'http://127.0.0.1:11434/api/chat', model: 'heldout-model', everyMinutes: 45 } };
function jobsFolder(config = OWNERS, w = jobsWorld()) {
  const dir = setup({ w });
  fs.writeFileSync(path.join(dir, 'driver.json'), typeof config === 'string' ? config : JSON.stringify(config, null, 2) + '\n');
  return dir;
}
const jobs = (dir, steps) => converse(dir, steps, { args: ['jobs'] });
function onlyProgression(dir, where = 'jobs') {
  const calls = callsOf(dir);
  const bad = calls.filter((c) => c.cmd !== 'progression');
  assert(bad.length === 0, `${where} ran helper commands other than progression: ${brief(bad)}`);
  const w = JSON.parse(fs.readFileSync(path.join(dir, 'world.json'), 'utf8'));
  assert(!w.connected, `${where}: the fake City says the agent is connected`);
}
async function dryRunOk(dir) {
  const r = await run(dir, ['--config', 'driver.json', '--dry-run', '--once'], { test: false });
  assert(r.code === 0, `the saved driver.json is refused by --dry-run --once: exit ${r.code}: ${short(r.out)}`);
}
// A save: exit 0, the old file byte for byte as the one backup, every setting jobs does not touch kept.
function assertSaved(dir, r, before, { changed = ['jobs'] } = {}) {
  assert(!r.problem, `${r.problem}: ${short(r.out)}`);
  assert(r.code === 0, `jobs exit ${r.code}, want 0 (saved): ${short(r.out)}`);
  const b = backupsOf(dir);
  assert(b.length === 1 && read(path.join(dir, 'backups', b[0])).equals(Buffer.from(before)), `backups/driver.json.<time>: ${JSON.stringify(b)} is not the old file byte for byte`);
  const old = JSON.parse(before); const now = cfgOf(dir);
  for (const k of Object.keys(old)) if (!changed.includes(k)) assert(JSON.stringify(now[k]) === JSON.stringify(old[k]), `${k} changed: ${JSON.stringify(old[k])} -> ${JSON.stringify(now[k])}`);
  const left = fs.readdirSync(dir).filter((n) => /\.tmp$|~$|\.new$/.test(n));
  assert(left.length === 0, `left beside driver.json: ${left.join(', ')}`);
}
const SAVE = { wait: /Save and quit/, say: pick(/^Save and quit/) };
const ADD_OAK = [{ wait: /Save and quit/, say: pick(/^Add a job/) }, { wait: /Which job/, say: pick(/^oak_logs\b/, { all: true }) }];

// ---------- DRV-23: jobs ----------
t(['DRV-23'], 'jobs: add a job and Save: it goes at the end, every other setting kept, the old file byte for byte in backups/, only progression read, nothing connected, the file passes --dry-run --once', async () => {
  const before = JSON.stringify(OWNERS, null, 2) + '\n';
  const dir = jobsFolder(before);
  const r = await jobs(dir, [...ADD_OAK, SAVE]);
  assertSaved(dir, r, before);
  assert(JSON.stringify(cfgOf(dir).jobs) === '["pine_logs","oak_logs"]', `jobs saved as ${JSON.stringify(cfgOf(dir).jobs)}`);
  onlyProgression(dir);
  await dryRunOk(dir);
});
t(['DRV-23'], 'jobs: make a job the first choice and Save: the order changes, nothing else', async () => {
  const before = JSON.stringify({ ...OWNERS, jobs: ['pine_logs', 'oak_logs'] }, null, 2) + '\n';
  const dir = jobsFolder(before);
  const r = await jobs(dir, [{ wait: /Save and quit/, say: pick(/^Make a job the first choice/) }, { wait: /Which one first/, say: pick(/^oak_logs\b/) }, SAVE]);
  assertSaved(dir, r, before);
  assert(JSON.stringify(cfgOf(dir).jobs) === '["oak_logs","pine_logs"]', `jobs saved as ${JSON.stringify(cfgOf(dir).jobs)}`);
  onlyProgression(dir);
  await dryRunOk(dir);
});
t(['DRV-23', 'DRV-22'], 'jobs: the sell line: over a number I choose (250) saves "sell": {"over": 250}; then "only when the bag is full" saves no sell line; both pass --dry-run --once', async () => {
  const before = JSON.stringify(OWNERS, null, 2) + '\n';
  const dir = jobsFolder(before);
  const r = await jobs(dir, [{ wait: /Save and quit/, say: pick(/^Set the sell line/) }, { wait: /bag is full/, say: pick(/over a number I choose/) }, { wait: /how many/i, say: '250' }, SAVE]);
  assertSaved(dir, r, before, { changed: ['sell'] });
  assert(cfgOf(dir).sell && cfgOf(dir).sell.over === 250, `sell saved as ${JSON.stringify(cfgOf(dir).sell)}`);
  onlyProgression(dir);
  await dryRunOk(dir);
  fs.renameSync(path.join(dir, 'calls.jsonl'), path.join(dir, 'calls-dry.jsonl'));
  const r2 = await jobs(dir, [{ wait: /Save and quit/, say: pick(/^Set the sell line/) }, { wait: /bag is full/, say: pick(/^Only when the bag is full/) }, SAVE]);
  assert(r2.code === 0 && !r2.problem, `second save: exit ${r2.code} ${r2.problem || ''}: ${short(r2.out)}`);
  const s = cfgOf(dir).sell;
  assert(s == null || s.over == null, `"only when the bag is full" saved sell ${JSON.stringify(s)}`);
  assert(backupsOf(dir).length === 2, `backups after two saves: ${backupsOf(dir).length}`);
  onlyProgression(dir);
  await dryRunOk(dir);
});
t(['DRV-23'], 'jobs: turn one job into a schedule (30 min, then oak_logs 20 min) and Save: the schedule is saved, the driver accepts it', async () => {
  const before = JSON.stringify(OWNERS, null, 2) + '\n';
  const dir = jobsFolder(before);
  const r = await jobs(dir, [
    { wait: /Save and quit/, say: pick(/^Turn this into a schedule/) },
    { wait: /How many minutes/, say: '30' },
    { wait: /Block 2: which job/, say: pick(/^oak_logs\b/) },
    { wait: /How many minutes/, say: '20' },
    SAVE,
  ]);
  assertSaved(dir, r, before, { changed: ['jobs', 'mode', 'schedule'] });
  const sch = (cfgOf(dir).schedule || []).map((b) => `${b.mode ?? 'gather'}:${(b.jobs || []).join('+')}:${b.minutes}`);
  assert(JSON.stringify(sch) === '["gather:pine_logs:30","gather:oak_logs:20"]', `schedule saved as ${JSON.stringify(cfgOf(dir).schedule)}`);
  onlyProgression(dir);
  await dryRunOk(dir);
});
t(['DRV-23'], 'jobs: Quit without saving, q at a question, and the end of input each leave driver.json byte for byte, exit 1, no backup', async () => {
  const before = JSON.stringify(OWNERS, null, 2) + '\n';
  const dir = jobsFolder(before);
  const bad = [];
  const tries = {
    'Quit without saving': [...ADD_OAK, { wait: /Save and quit/, say: pick(/^Quit without saving/) }],
    'q at the main menu': [{ wait: /Save and quit/, say: 'q' }],
    'q at "Which job"': [ADD_OAK[0], { wait: /Which job/, say: 'q' }],
    'end of input at the start': [],
    'end of input after a change': ADD_OAK,
  };
  for (const [label, steps] of Object.entries(tries)) {
    const r = await jobs(dir, steps);
    if (r.code !== 1) bad.push(`${label}: exit ${r.code}`);
    if (!read(path.join(dir, 'driver.json')).equals(Buffer.from(before))) { bad.push(`${label}: driver.json changed`); break; }
  }
  assert(bad.length === 0, bad.join('; '));
  assert(backupsOf(dir).length === 0, `backups made although nothing was saved: ${backupsOf(dir)}`);
  onlyProgression(dir);
});
const BROKEN = '{\n  "agentId": "SECRET-heldout-9Kp",\n  "jobs": [,]\n}\n';
t(['DRV-23'], 'jobs on a driver.json that is not JSON: exit 1, says the line and column, never the text, file byte for byte, no backup', async () => {
  const dir = jobsFolder(BROKEN);
  const r = await jobs(dir, [...ADD_OAK, SAVE]);
  assert(r.code === 1, `exit ${r.code}, want 1: ${short(r.out)}`);
  assert(read(path.join(dir, 'driver.json')).equals(Buffer.from(BROKEN)), 'driver.json changed');
  assert(backupsOf(dir).length === 0, 'a backup was made');
  assert(!r.out.includes('SECRET-heldout-9Kp'), 'the output shows text from the broken file');
  assert(/line\D{0,12}3\b/i.test(r.out) && /column\D{0,12}\d+/i.test(r.out), `does not say the line (3) and column where it broke: ${short(r.out)}`);
});
t(['DRV-23'], 'jobs on a driver.json that is not valid settings (tickSeconds "60"): exit 1, driver.json byte for byte, no backup', async () => {
  const before = JSON.stringify({ ...OWNERS, tickSeconds: '60' }, null, 2) + '\n';
  const dir = jobsFolder(before);
  const r = await jobs(dir, [...ADD_OAK, SAVE]);
  assert(r.code === 1, `exit ${r.code}, want 1: ${short(r.out)}`);
  assert(read(path.join(dir, 'driver.json')).equals(Buffer.from(before)), 'driver.json changed');
  assert(backupsOf(dir).length === 0, 'a backup was made');
});
t(['DRV-23'], 'jobs: driver.json changed by someone else while the menu was open: Save writes nothing, exit 1, the other edit stays', async () => {
  const before = JSON.stringify(OWNERS, null, 2) + '\n';
  const dir = jobsFolder(before);
  const theirs = JSON.stringify({ ...OWNERS, tickSeconds: 90 }, null, 2) + '\n';
  const r = await jobs(dir, [...ADD_OAK, { wait: /Save and quit/, before: async () => fs.writeFileSync(path.join(dir, 'driver.json'), theirs), say: pick(/^Save and quit/) }]);
  assert(r.code === 1, `exit ${r.code}, want 1: ${short(r.out)}`);
  assert(read(path.join(dir, 'driver.json')).toString() === theirs, `driver.json is not the other edit: ${short(read(path.join(dir, 'driver.json')).toString())}`);
  onlyProgression(dir);
});

// ---------- DRV-24: status ----------
const status = (dir, extra = {}) => run(dir, ['status'], { test: false, timeoutMs: 20000, ...extra });
const lastProblem = (out) => (String(out).split('\n').find((l) => /^Last problem/i.test(l.trim())) || '').trim();
const hasWhatToDo = (out) => /What to do/i.test(out);

t(['DRV-24'], 'status reads only status.json and PAUSE: with driver.json and log.jsonl moved away and no City helper at all, it prints the same screen, and no helper call is made', async () => {
  const dir = setup({ config: { jobs: ['pine_logs'] } });
  const live = await run(dir, ['--config', 'driver.json', '--once'], { test: false });
  assert(live.code === 0, `setup: a live --once failed: exit ${live.code}`);
  const a = await status(dir);
  assert(a.code === 0 && /Last confirmed action/i.test(a.out), `status after a live --once: exit ${a.code}: ${short(a.out)}`);
  const n0 = callsOf(dir).length;
  fs.renameSync(path.join(dir, 'driver.json'), path.join(dir, 'driver.json.away'));
  fs.renameSync(path.join(dir, 'log.jsonl'), path.join(dir, 'log.jsonl.away'));
  const b = await status(dir, { extraEnv: { MCITY_HELPER: path.join(dir, 'no-helper-here.mjs') } });
  const norm = (s) => String(s).replace(/\d+/g, '#');
  assert(b.code === a.code && norm(b.out) === norm(a.out), `status changed without driver.json, log.jsonl and the helper:\n--- before\n${a.out}\n--- after\n${b.out}`);
  assert(callsOf(dir).length === n0, `status ran the City helper: ${brief(callsOf(dir).slice(n0))}`);
});
t(['DRV-24', 'DRV-18'], 'status after a gather confirmed only by the bag: the last confirmed action is that gather, "seen in the bag"; no problem', async () => {
  // every gather comes back pending (not sent on to the fake City); the log reaches the bag by the second tick
  const steps = [{ id: 'pend', cmd: 'gather', times: null, stdout: { submitted: true, outcome: { status: 'pending', reason: 'no matching completion or action_failed event within 20000ms' } } }, { id: 'arrive', cmd: 'context', skip: 1, patch: { items: { log: 1 } } }];
  const dir = setup({ config: { jobs: ['pine_logs'] }, rules: { steps } });
  const r = await run(dir, ['--config', 'driver.json', '--ticks', '2', '--fast'], { timeoutMs: 60000 });
  assert(r.code === 0 && events(dir, 'confirmed_by_bag').length === 1, `setup: exit ${r.code}, confirmed_by_bag ${events(dir, 'confirmed_by_bag').length}`);
  const s = await status(dir);
  const line = (s.out.split('\n').find((l) => /Last confirmed action/i.test(l)) || '');
  assert(/gather/.test(line) && /seen in the bag/i.test(line), `status's last confirmed action: ${JSON.stringify(line)} (log-format: "status shows it as seen in the bag")`);
  assert(/none/i.test(lastProblem(s.out)), `Last problem with nothing wrong: ${JSON.stringify(lastProblem(s.out))}`);
});
t(['DRV-24', 'DRV-20'], 'a refused action becomes the last problem: gather no_such_spot refused (unknown_source): Last problem names it, and a What to do line follows', async () => {
  const dir = setup({ config: { jobs: ['no_such_spot'] } });
  const r = await run(dir, ['--config', 'driver.json', '--ticks', '3', '--fast'], { timeoutMs: 60000 });
  assert(r.code === 0 && callsOf(dir).some((c) => c.cmd === 'gather'), `setup: exit ${r.code}, no gather`);
  const s = await status(dir);
  assert(/no_such_spot/.test(lastProblem(s.out)) && /refused|unknown/i.test(lastProblem(s.out)), `Last problem: ${JSON.stringify(lastProblem(s.out))}`);
  assert(hasWhatToDo(s.out), `no "What to do" line: ${s.out}`);
});
t(['DRV-24', 'DRV-07'], 'control lost becomes the last problem (a gather answered control_lost): Last problem says so, with what to do', async () => {
  const dir = setup({ config: { jobs: ['pine_logs'] }, rules: { fail: { gather: { skip: 1, times: null, stderr: 'control_lost: another controller has this agent' } } } });
  const r = await run(dir, ['--config', 'driver.json', '--ticks', '5', '--fast'], { timeoutMs: 60000 });
  assert(r.code === 1 && events(dir, 'control_lost').length, `setup: exit ${r.code}, control_lost ${events(dir, 'control_lost').length}`);
  const s = await status(dir);
  assert(/control|another|something else/i.test(lastProblem(s.out)), `Last problem: ${JSON.stringify(lastProblem(s.out))}`);
  assert(hasWhatToDo(s.out), `no "What to do" line: ${s.out}`);
});
t(['DRV-24', 'DRV-13'], 'a takeback becomes the last problem (the lease gone, lease-status nobody, taken back): Last problem says so (real 5 s tick, about 35 s)', async () => {
  const steps = [{ id: 'gone', cmd: 'gather', skip: 1, stderr: LEASE_GONE }, { id: 'ls', cmd: 'lease-status', times: null, stdout: { connected: false, lease: null } }];
  const dir = setup({ config: { jobs: ['pine_logs'] }, rules: { steps } });
  const r = await run(dir, ['--config', 'driver.json', '--ticks', '6'], { test: false, timeoutMs: 90000 });
  assert(r.code === 0 && events(dir, 'reconnect').some((l) => l.because === 'city_reset' && l.ok), `setup: no takeback (exit ${r.code})`);
  const s = await status(dir);
  assert(/took|take|takeback|reset|restart|lease/i.test(lastProblem(s.out)), `Last problem after a takeback: ${JSON.stringify(lastProblem(s.out))}`);
});
t(['DRV-24'], 'a driver.json the running driver can\'t read becomes the last problem: a broken edit mid-run, status names driver.json (real 5 s tick, about 25 s)', async () => {
  const dir = setup({ config: { jobs: ['pine_logs'] } });
  const p = start(dir, ['--config', 'driver.json', '--ticks', '5'], { test: false, timeoutMs: 90000 });
  await waitFor(() => events(dir, 'act').length >= 1, 30000, 'a first act');
  fs.writeFileSync(path.join(dir, 'driver.json'), '{ "agentId": "agent-test-1", "jobs": [,] }\n');
  await waitFor(() => events(dir, 'config_error').length >= 1, 20000, 'config_error');
  await sleep(6000);
  const s = await status(dir);
  p.child.kill('SIGINT');
  await p.done;
  assert(/driver\.json/i.test(lastProblem(s.out)), `Last problem with a broken driver.json: ${JSON.stringify(lastProblem(s.out))}; status: ${short(s.out)}`);
});

// ---------- DRV-25: one driver per folder ----------
const connects = (dir) => callsOf(dir).filter((c) => c.cmd === 'connect');
const SCHED = { schedule: [{ name: 'woods', mode: 'gather', jobs: ['pine_logs'], minutes: 30 }, { name: 'grove', mode: 'gather', jobs: ['pine_logs'], minutes: 30 }] };
async function startA(dir, ticks = 30) {
  const p = start(dir, ['--config', 'driver.json', '--ticks', String(ticks)], { test: false, timeoutMs: 5 * 60e3 });
  await waitFor(() => connects(dir).length >= 1 && fs.existsSync(path.join(dir, 'status.json')) && events(dir, 'act').length >= 1, 30000, 'the first driver to connect and act');
  return p;
}
t(['DRV-25', 'DRV-24'], 'a second real run in the same folder while one runs: exit 1, no connect of its own; status says the first is running and names its block', async () => {
  const dir = setup({ config: SCHED });
  const a = await startA(dir);
  try {
    const s = await status(dir);
    assert(/running/i.test(s.out) && /woods/.test(s.out), `status while a driver runs: ${short(s.out)}`);
    const n = connects(dir).length;
    const b = await run(dir, ['--config', 'driver.json', '--once'], { test: false, timeoutMs: 30000 });
    assert(b.code === 1, `the second driver: exit ${b.code}, want 1: ${short(b.out)}`);
    assert(connects(dir).length === n, `the second driver connected: ${brief(connects(dir))}`);
  } finally { a.child.kill('SIGINT'); await a.done; }
  const s2 = await status(dir);
  assert(/stopped/i.test(s2.out), `status after the run: ${short(s2.out)}`);
});
t(['DRV-25'], 'driver.lock is there before the connect reaches the City, and gone after the run ends (--once; SIGINT; exit 1 on control_lost)', async () => {
  const bad = [];
  const cases = [
    ['--once', {}, async (dir) => run(dir, ['--config', 'driver.json', '--once'], { test: false, extraEnv: { WRAP_WATCH: path.join(dir, 'driver.lock') } })],
    ['SIGINT', {}, async (dir) => { const p = start(dir, ['--config', 'driver.json', '--ticks', '50'], { test: false, extraEnv: { WRAP_WATCH: path.join(dir, 'driver.lock') } }); await waitFor(() => events(dir, 'act').length, 30000, 'an act'); p.child.kill('SIGINT'); return p.done; }],
    ['control_lost', { fail: { gather: { skip: 1, times: null, stderr: 'control_lost: another controller has this agent' } } }, async (dir) => run(dir, ['--config', 'driver.json', '--ticks', '4'], { test: false, timeoutMs: 60000, extraEnv: { WRAP_WATCH: path.join(dir, 'driver.lock') } })],
  ];
  for (const [label, rules, go] of cases) {
    const dir = setup({ config: { jobs: ['pine_logs'] }, rules });
    const r = await go(dir);
    const c = connects(dir)[0];
    if (!c) { bad.push(`${label}: no connect (exit ${r.code})`); continue; }
    if (c.watch !== true) bad.push(`${label}: driver.lock was not there when the connect reached the helper`);
    if (fs.existsSync(path.join(dir, 'driver.lock'))) bad.push(`${label}: driver.lock left after the run (exit ${r.code})`);
  }
  assert(bad.length === 0, bad.join('; '));
});
t(['DRV-25'], 'two real runs started at the same moment in one folder: only one connects and runs, the other exits 1 without connecting (5 rounds)', async () => {
  const bad = [];
  for (let k = 0; k < 5; k++) {
    const dir = setup({ config: { jobs: ['pine_logs'] } });
    const e = libEnv(dir, { test: false });
    const go = () => new Promise((res) => { const c = spawn(process.execPath, ['driver.mjs', '--config', 'driver.json', '--ticks', '2'], { cwd: dir, env: e, stdio: 'ignore' }); c.on('close', (code) => res(code)); });
    const codes = (await Promise.all([go(), go()])).sort();
    const n = connects(dir).length;
    if (n !== 1 || codes[0] !== 0 || codes[1] !== 1) bad.push(`round ${k + 1}: exits ${codes.join(',')}, connects ${n}`);
  }
  assert(bad.length === 0, bad.join('; '));
});
t(['DRV-25'], 'a lock whose process is gone is taken over: the first driver killed with SIGKILL leaves driver.lock; a new run starts, connects and ends with exit 0', async () => {
  const dir = setup({ config: { jobs: ['pine_logs'] } });
  const a = await startA(dir);
  a.child.kill('SIGKILL');
  await a.done;
  assert(fs.existsSync(path.join(dir, 'driver.lock')), 'setup: SIGKILL left no driver.lock, so nothing stale is tested');
  const n = connects(dir).length;
  const b = await run(dir, ['--config', 'driver.json', '--once'], { test: false, timeoutMs: 30000 });
  assert(b.code === 0, `a new run after the first was killed: exit ${b.code}: ${short(b.out)}`);
  assert(connects(dir).length === n + 1, 'the new run did not connect');
});
t(['DRV-25'], 'status.json naming a live driver that wrote moments ago is enough: with driver.lock deleted while the first runs, a second real run still exits 1 without connecting', async () => {
  const dir = setup({ config: { jobs: ['pine_logs'] } });
  const a = await startA(dir);
  try {
    fs.rmSync(path.join(dir, 'driver.lock'), { force: true });
    const n = connects(dir).length;
    const b = await run(dir, ['--config', 'driver.json', '--once'], { test: false, timeoutMs: 30000 });
    assert(b.code === 1, `second driver with only status.json to stop it: exit ${b.code}: ${short(b.out)}`);
    assert(connects(dir).length === n, 'the second driver connected');
  } finally { a.child.kill('SIGINT'); await a.done; }
});
