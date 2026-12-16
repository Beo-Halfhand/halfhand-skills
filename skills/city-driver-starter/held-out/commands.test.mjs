// Held-out tests: DRV-26 (the commands that change a setting, and the ones that
// only look), DRV-27 (a skill word becomes a source), DRV-31 (`keepAtLeast` and
// `"sell": "never"` in the running driver). City-driver 0.6.0. Round 3 added the
// commands `spend`, `tools` and `quests` (DRV-26) and what `tools on` checks (DRV-35).
// covers: DRV-26@49f440
// covers: DRV-27@736051
// covers: DRV-31@e6ef24
// covers: DRV-35@8aac31
//
// Written from those three lines and the page "Change the plan in one line (new
// in 0.6.0)", with SKILL.md's settings table, references/the-city.md (decision
// order, the trade's arguments) and references/fake-city.md. No script source
// was read, and the tests were written without running the driver.
//
// A command is run as an owner runs it: in the driver's folder, stdout and stderr
// in one stream (one file, so the order is the order on the screen). "Changes
// nothing" compares every file in the folder byte for byte, except the files the
// fake City and the wrapper write. The running driver uses --fast; what was sold
// is read from the trades it sent and the fake City's bag after the run.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setup, world, env as libEnv, run, start, callsOf, events, assert, brief, ACTIONS, WRAP, waitFor } from './lib.mjs';

export const tests = [];
const t = (ids, name, fn) => tests.push({ ids, name, fn });

// ---------- helpers ----------
const SETTING_READS = ['progression', 'inventory', 'merchants', 'definition']; // DRV-26
const NEVER_SENT = [...ACTIONS, 'move-area', 'craft', 'deliver-quest'];
const cfgPath = (dir) => path.join(dir, 'driver.json');
const bytes = (dir) => fs.readFileSync(cfgPath(dir), 'utf8');
const cfgOf = (dir) => JSON.parse(bytes(dir));
const worldOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'world.json'), 'utf8'));
const backupsOf = (dir) => { try { return fs.readdirSync(path.join(dir, 'backups')).filter((n) => n.startsWith('driver.json.')).sort(); } catch { return []; } };
const short = (s, n = 400) => JSON.stringify(String(s).slice(-n));
const show = (x) => JSON.stringify(x);
const src = (sourceId, skill, requiredLevel, yields, failureReason = null) => ({ sourceId, skill, requiredLevel, yields, failureReason });

// Farming's best source is closed and its best open one is in the middle; mining's levels are 9 and 10
// (as text, "9" is the larger); smithing has no open source at all.
const SOURCES = [
  src('rain_wheat', 'farming', 1, 'wheat'),
  src('roof_tomato', 'farming', 12, 'tomato'),
  src('sky_orchard', 'farming', 30, 'apple', 'level_too_low'),
  src('shed_bean', 'farming', 4, 'bean'),
  src('node_rack', 'hacking', 5, 'shard'),
  src('pier_net', 'fishing', 3, 'fish'),
  src('deep_mine', 'mining', 10, 'copper_ore'),
  src('old_mine', 'mining', 9, 'stone'),
  src('street_bins', 'scavenging', 2, 'scrap'),
  src('tall_pine', 'woodcutting', 7, 'log'),
  src('hot_forge', 'smithing', 1, 'ingot', 'level_too_low'),
];
const cityWorld = (over = {}) => world({ items: { crystal: 9, log: 30, fish: 30, copper_ore: 40 }, loadAt: 1000, sources: SOURCES, ...over });
const PLAN = { schedule: [{ name: 'farming', mode: 'gather', jobs: ['rain_wheat'], minutes: 40 }, { name: 'hacking', mode: 'gather', jobs: ['node_rack'], minutes: 20 }] };
const folder = (config = {}, over = {}, rules = {}) => setup({ w: cityWorld(over), config, rules });

// Run one command; `out` is what the owner's screen shows, in order.
// CITY_STARTER_TEST=1 shortens the pause between the three reads of progression (DRV-27); one test runs the real pause.
async function type(dir, args, { extraEnv = {}, timeoutMs = 45000, test = true } = {}) {
  const od = fs.mkdtempSync(path.join(os.tmpdir(), 'drv-heldout-out-'));
  const f = path.join(od, 'screen.txt');
  const fd = fs.openSync(f, 'a');
  const child = spawn(process.execPath, ['driver.mjs', ...args], { cwd: dir, env: libEnv(dir, { test, extra: extraEnv }), stdio: ['ignore', fd, fd] });
  const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
  const [code, signal] = await new Promise((res) => child.on('close', (c, s) => res([c, s])));
  clearTimeout(timer);
  fs.closeSync(fd);
  const out = fs.readFileSync(f, 'utf8');
  fs.rmSync(od, { recursive: true, force: true });
  return { cmd: args.join(' '), code, signal, out };
}

// What is wrong with the ending of a setting command ('' = nothing): one verdict line, the last one, with its exit code.
function endingProblem(r, want) {
  const lines = r.out.split(/\r?\n/).map((l) => l.trimEnd()).filter(Boolean);
  const verdicts = lines.filter((l) => /^(not )?done:/.test(l));
  const last = lines[lines.length - 1] || '';
  const code = want === 'done' ? 0 : 1;
  const p = [];
  if (!last.startsWith(want + ':')) p.push(`last line is ${short(last)}, want it to start with "${want}:"`);
  if (verdicts.length !== 1) p.push(`${verdicts.length} lines start with done:/not done:, want exactly 1`);
  if (r.code !== code) p.push(`exit ${r.code}${r.signal ? ` (${r.signal})` : ''}, want ${code}`);
  if (want === 'not done' && last.startsWith('not done:')) {
    const why = last.slice('not done:'.length).trim();
    if (why.length < 10) p.push(`"not done:" gives no reason: ${short(last)}`);
    else if (!/driver\.mjs|\b(type|try|run|use|give|write|help|schedule|blocks?|keep|sell|run-hours|setup|jobs|sources)\b/i.test(why)) p.push(`"not done:" does not say what to type: ${short(last)}`);
  }
  return p.length ? `"${r.cmd}": ${p.join('; ')}. Screen: ${short(r.out)}` : '';
}
const assertEnding = (r, want) => { const p = endingProblem(r, want); assert(!p, p); };

// Every file in the folder, except those the fake City and the wrapper write.
const NOISE = new Set(['world.json', 'calls.jsonl', 'fake-calls.log', 'rules.json', 'rules.json.count', 'rules.json.steps']);
function snapshot(dir) {
  const m = {};
  const walk = (d, rel) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const r = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) walk(path.join(d, e.name), r); else if (!NOISE.has(r)) m[r] = fs.readFileSync(path.join(d, e.name)).toString('base64'); } };
  walk(dir, '');
  return m;
}
const diffOf = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).map((k) => (!(k in a) ? `${k} (new)` : !(k in b) ? `${k} (gone)` : `${k} (changed)`));

// `from`: how many calls the log held before the command started, so a dry run or a live tick the test made
// earlier in the same folder is not charged to the command.
function assertNeverConnected(dir, allowed, what, from = 0) {
  const calls = callsOf(dir).slice(from);
  const bad = calls.filter((c) => (allowed ? !allowed.includes(c.cmd) : NEVER_SENT.includes(c.cmd)));
  assert(bad.length === 0, `${what}: ran ${brief(bad)}${allowed ? ` (allowed: ${allowed.join(', ')})` : ''}`);
  assert(!worldOf(dir).connected, `${what}: the fake City says the agent is connected`);
}
// A change that worked: done, exit 0, the old file byte for byte in one new backup, nothing else touched. Returns the new settings.
async function change(dir, args, touched, opts) {
  const before = bytes(dir); const had = backupsOf(dir); const from = callsOf(dir).length;
  const r = await type(dir, args, opts);
  assertEnding(r, 'done');
  const now = cfgOf(dir); const old = JSON.parse(before);
  assert(bytes(dir) !== before, `"${r.cmd}" said done but driver.json is as it was`);
  const fresh = backupsOf(dir).filter((n) => !had.includes(n));
  assert(fresh.length === 1, `"${r.cmd}": ${fresh.length} new backups/driver.json.<time>, want 1 (${fresh.join(', ')})`);
  assert(fs.readFileSync(path.join(dir, 'backups', fresh[0]), 'utf8') === before, `"${r.cmd}": the backup is not the old file byte for byte`);
  for (const k of new Set([...Object.keys(old), ...Object.keys(now)])) if (!touched.includes(k)) assert(show(now[k]) === show(old[k]), `"${r.cmd}" also changed ${k}: ${show(old[k])} -> ${show(now[k])}`);
  const left = fs.readdirSync(dir).filter((n) => /\.tmp|~$|\.new$/.test(n));
  assert(left.length === 0, `"${r.cmd}" left beside driver.json: ${left.join(', ')}`);
  assertNeverConnected(dir, SETTING_READS, `"${r.cmd}"`, from);
  return { cfg: now, r };
}
// Each of these lines must change no file at all and end as `want`. One folder: nothing may change between them.
async function changesNothing(dir, lines, want) {
  const bad = []; const screens = []; const from = callsOf(dir).length;
  const before = snapshot(dir);
  for (const line of lines) {
    const r = await type(dir, Array.isArray(line) ? line : line.split(' '));
    screens.push(r);
    const p = endingProblem(r, want);
    if (p) bad.push(p);
    const d = diffOf(before, snapshot(dir));
    if (d.length) { bad.push(`"${r.cmd}" changed files: ${d.join(', ')}`); break; }
  }
  assertNeverConnected(dir, SETTING_READS, lines.map(String).join(' / ').slice(0, 120), from);
  assert(bad.length === 0, bad.join('\n       '));
  return screens;
}
const refuses = (dir, lines) => changesNothing(dir, lines, 'not done');
const blocksOf = (cfg) => (cfg.schedule || []).map((b) => `${b.name}|${b.mode ?? 'gather'}|${(b.jobs || []).join('+')}|${b.minutes}`);
function assertPlan(cfg, want, what) {
  assert(show(blocksOf(cfg)) === show(want), `${what}: the plan is ${show(blocksOf(cfg))}, want ${show(want)} (name|mode|source|minutes)`);
}
// The driver itself accepts the file, and what it would do with it.
async function would(dir) {
  const n = events(dir, 'would').length;
  const r = await run(dir, ['--config', 'driver.json', '--dry-run', '--once'], { test: false, timeoutMs: 45000 });
  assert(r.code === 0, `the driver refuses the saved driver.json: exit ${r.code}: ${short(r.out)}`);
  const w = events(dir, 'would').slice(n);
  return w.length ? [].concat(w[0].act).join(' ') : '';
}

// ---------- DRV-26: each command does what the page says ----------
t(['DRV-26', 'DRV-27'], 'schedule farming 40 hacking 20: two blocks with the best open source of each skill, the old file in backups/, no other setting touched, the driver accepts it', async () => {
  const dir = folder({ jobs: ['old_mine'], keep: ['hammer'], maxRunHours: 12 });
  const { cfg, r } = await change(dir, ['schedule', 'farming', '40', 'hacking', '20'], ['schedule', 'jobs', 'mode']);
  assertPlan(cfg, ['farming|gather|roof_tomato|40', 'hacking|gather|node_rack|20'], r.cmd);
  for (const id of ['roof_tomato', 'node_rack']) assert(r.out.includes(id), `the id it chose (${id}) is not printed: ${short(r.out)}`);
  const w = await would(dir);
  assert(/^gather\b.*roof_tomato/.test(w), `the driver would now ${show(w)}, want gather roof_tomato`);
});
t(['DRV-26'], 'schedule with two blocks of one skill and a work block, 1 and 1440 minutes: the second farming block is named farming-2, work is the agent\'s profession (mode work)', async () => {
  const dir = folder();
  const { cfg, r } = await change(dir, 'schedule farming 1 work 1440 farming 20'.split(' '), ['schedule', 'jobs', 'mode']);
  const b = cfg.schedule || [];
  assert(b.length === 3, `${b.length} blocks, want 3: ${show(b)}`);
  assert(b[0].name === 'farming' && b[2].name === 'farming-2', `"${r.cmd}" named the farming blocks ${show(b[0].name)} and ${show(b[2].name)}, want farming and farming-2`);
  assert(b[1].mode === 'work' && show(b.map((x) => x.minutes)) === '[1,1440,20]', `blocks: ${show(b)}`);
  await would(dir);
});
t(['DRV-26', 'DRV-27'], 'schedule mining over an old two-block plan: one job all the time, the driver would gather mining\'s best open source', async () => {
  const dir = folder(PLAN);
  await change(dir, ['schedule', 'mining'], ['schedule', 'jobs', 'mode']);
  const s = cfgOf(dir).schedule;
  assert(!s || s.length === 1, `the old plan is still there: ${show(s)}`);
  const w = await would(dir);
  assert(/^gather\b.*deep_mine/.test(w), `after "schedule mining" the driver would ${show(w)}, want gather deep_mine`);
});
t(['DRV-26'], 'block hacking 30, block 1 1440 and blocks 15 25 change only those minutes', async () => {
  const dir = folder(PLAN);
  const a = await change(dir, ['block', 'hacking', '30'], ['schedule']);
  assertPlan(a.cfg, ['farming|gather|rain_wheat|40', 'hacking|gather|node_rack|30'], 'block hacking 30');
  const b = await change(dir, ['block', '1', '1440'], ['schedule']);
  assertPlan(b.cfg, ['farming|gather|rain_wheat|1440', 'hacking|gather|node_rack|30'], 'block 1 1440');
  const c = await change(dir, ['blocks', '15', '25'], ['schedule']);
  assertPlan(c.cfg, ['farming|gather|rain_wheat|15', 'hacking|gather|node_rack|25'], 'blocks 15 25');
});
t(['DRV-26', 'DRV-27'], 'block add fishing 30 goes at the end, named after the skill; a second one is fishing-2; block add lunch fish 10 has my name; block off takes one out and leaves the rest', async () => {
  const dir = folder(PLAN);
  const old = ['farming|gather|rain_wheat|40', 'hacking|gather|node_rack|20'];
  assertPlan((await change(dir, ['block', 'add', 'fishing', '30'], ['schedule'])).cfg, [...old, 'fishing|gather|pier_net|30'], 'block add fishing 30');
  assertPlan((await change(dir, ['block', 'add', 'fishing', '5'], ['schedule'])).cfg, [...old, 'fishing|gather|pier_net|30', 'fishing-2|gather|pier_net|5'], 'a second block add fishing');
  assertPlan((await change(dir, ['block', 'add', 'lunch', 'fish', '10'], ['schedule'])).cfg, [...old, 'fishing|gather|pier_net|30', 'fishing-2|gather|pier_net|5', 'lunch|gather|pier_net|10'], 'block add lunch fish 10');
  assertPlan((await change(dir, ['block', 'off', 'fishing'], ['schedule'])).cfg, [...old, 'fishing-2|gather|pier_net|5', 'lunch|gather|pier_net|10'], 'block off fishing');
  await would(dir);
});
t(['DRV-26'], 'keep 20 fish and keep 15 copper ore (two words) add to keepAtLeast beside what is there; a new number replaces the old one', async () => {
  const dir = folder({ keepAtLeast: { log: 5 }, keep: ['hammer'] });
  await change(dir, ['keep', '20', 'fish'], ['keepAtLeast']);
  await change(dir, ['keep', '15', 'copper', 'ore'], ['keepAtLeast']);
  const { cfg } = await change(dir, ['keep', '25', 'fish'], ['keepAtLeast']);
  const k = cfg.keepAtLeast || {};
  assert(Object.keys(k).length === 3 && k.log === 5 && k.fish === 25 && k.copper_ore === 15, `keepAtLeast is ${show(k)}, want log 5, fish 25, copper_ore 15`);
  await would(dir);
});
t(['DRV-26'], 'keep all copper_ore adds to keep; keep off ends both kinds for that item only, also for an item the City no longer knows', async () => {
  const dir = folder({ keep: ['log', 'fish', 'old_relic'], keepAtLeast: { fish: 20, log: 5 } });
  const a = await change(dir, ['keep', 'all', 'copper_ore'], ['keep', 'keepAtLeast']);
  assert(show([...a.cfg.keep].sort()) === show(['copper_ore', 'fish', 'log', 'old_relic']), `keep after "keep all copper_ore": ${show(a.cfg.keep)}`);
  const b = await change(dir, ['keep', 'off', 'fish'], ['keep', 'keepAtLeast']);
  assert(!b.cfg.keep.includes('fish') && !('fish' in (b.cfg.keepAtLeast || {})), `fish is still kept: keep ${show(b.cfg.keep)}, keepAtLeast ${show(b.cfg.keepAtLeast)}`);
  assert(b.cfg.keep.includes('log') && b.cfg.keepAtLeast?.log === 5, `"keep off fish" also ended log's keep: ${show(b.cfg.keep)} ${show(b.cfg.keepAtLeast)}`);
  const c = await change(dir, ['keep', 'off', 'old_relic'], ['keep', 'keepAtLeast']);
  assert(!c.cfg.keep.includes('old_relic') && c.cfg.keep.includes('copper_ore'), `keep after "keep off old_relic": ${show(c.cfg.keep)}`);
  await would(dir);
});
t(['DRV-31', 'DRV-26'], 'for one item the last keep command wins, both ways: keep 20 fish ends keep all fish, keep all fish ends keep 20 fish; other items stay; also when both were typed into the file by hand', async () => {
  const dir = folder({ keep: ['fish', 'log'], keepAtLeast: { copper_ore: 5 } });
  const a = (await change(dir, ['keep', '20', 'fish'], ['keep', 'keepAtLeast'])).cfg;
  assert(show(a.keep) === '["log"]' && a.keepAtLeast?.fish === 20 && a.keepAtLeast?.copper_ore === 5, `"keep 20 fish" after keep all: keep ${show(a.keep)}, keepAtLeast ${show(a.keepAtLeast)}`);
  const b = (await change(dir, ['keep', 'all', 'fish'], ['keep', 'keepAtLeast'])).cfg;
  assert(show([...b.keep].sort()) === '["fish","log"]' && !('fish' in (b.keepAtLeast || {})) && b.keepAtLeast?.copper_ore === 5, `"keep all fish" after keep 20: keep ${show(b.keep)}, keepAtLeast ${show(b.keepAtLeast)}`);
  const both = folder({ keep: ['fish'], keepAtLeast: { fish: 20 } });
  const c = (await change(both, ['keep', '20', 'fish'], ['keep', 'keepAtLeast'])).cfg;
  assert(!(c.keep || []).includes('fish') && c.keepAtLeast?.fish === 20, `"keep 20 fish" over both kinds: keep ${show(c.keep)}, keepAtLeast ${show(c.keepAtLeast)}`);
});
t(['DRV-26'], 'sell 200 keeps the food reserve the owner set: {"over": 100, "keepFood": 30} becomes {"over": 200, "keepFood": 30}', async () => {
  const { cfg } = await change(folder({ sell: { over: 100, keepFood: 30 } }), ['sell', '200'], ['sell']);
  assert(cfg.sell?.over === 200 && cfg.sell?.keepFood === 30, `sell is ${show(cfg.sell)}`);
});
t(['DRV-26'], 'a settings file whose only fault is the value the command sets is repaired: maxRunHours "24", sell "lots", a block of 0 minutes, a floor of "20"', async () => {
  const zero = { schedule: [PLAN.schedule[0], { ...PLAN.schedule[1], minutes: 0 }] };
  for (const [config, line, key, ok] of [
    [{ maxRunHours: '24' }, 'run-hours 8', 'maxRunHours', (c) => c.maxRunHours === 8],
    [{ sell: 'lots' }, 'sell 200', 'sell', (c) => c.sell?.over === 200],
    [zero, 'block hacking 30', 'schedule', (c) => c.schedule[1].minutes === 30 && c.schedule[0].minutes === 40],
    [{ keepAtLeast: { fish: '20', log: 5 } }, 'keep 25 fish', 'keepAtLeast', (c) => c.keepAtLeast.fish === 25 && c.keepAtLeast.log === 5],
  ]) {
    const dir = folder(config);
    const { cfg } = await change(dir, line.split(' '), [key]);
    assert(ok(cfg), `"${line}" left ${key} as ${show(cfg[key])}`);
    await would(dir);
  }
});
t(['DRV-26'], '--config other.json at the end: the command changes that file and leaves driver.json byte for byte', async () => {
  const dir = folder();
  const before = bytes(dir);
  const other = path.join(dir, 'other.json');
  fs.writeFileSync(other, JSON.stringify({ ...cfgOf(dir), tickSeconds: 90 }, null, 2));
  for (const line of ['sell 200', 'keep 20 fish']) assertEnding(await type(dir, [...line.split(' '), '--config', 'other.json']), 'done');
  const c = JSON.parse(fs.readFileSync(other, 'utf8'));
  assert(c.sell?.over === 200 && c.keepAtLeast?.fish === 20 && c.tickSeconds === 90, `other.json: sell ${show(c.sell)}, keepAtLeast ${show(c.keepAtLeast)}, tickSeconds ${c.tickSeconds}`);
  assert(bytes(dir) === before, 'driver.json was changed');
});
t(['DRV-26'], 'sell 2, sell 1000000 (the ends of the range), sell never and sell full are saved, and the driver accepts each', async () => {
  const dir = folder({ sell: { over: 100 } });
  for (const n of [2, 1000000]) {
    const { cfg } = await change(dir, ['sell', String(n)], ['sell']);
    assert(cfg.sell?.over === n, `sell ${n} saved ${show(cfg.sell)}`);
  }
  const { cfg } = await change(dir, ['sell', 'never'], ['sell']);
  assert(cfg.sell === 'never', `sell never saved ${show(cfg.sell)}`);
  await would(dir);
  const f = await change(dir, ['sell', 'full'], ['sell']);
  assert(f.cfg.sell !== 'never' && f.cfg.sell?.over == null, `sell full saved ${show(f.cfg.sell)}`);
  await would(dir);
});
t(['DRV-26'], 'run-hours 0.5, 720, 1.5 and 8 save maxRunHours as a number', async () => {
  const dir = folder();
  for (const n of [0.5, 720, 1.5, 8]) {
    const { cfg } = await change(dir, ['run-hours', String(n)], ['maxRunHours']);
    assert(cfg.maxRunHours === n, `run-hours ${n} saved ${show(cfg.maxRunHours)}`);
  }
});

// ---------- DRV-26: nothing to do, and refusals ----------
t(['DRV-26'], 'the settings already say it: each command ends done:, exit 0, and writes nothing (driver.json byte for byte, no backup)', async () => {
  const dir = folder({ ...PLAN, keep: ['log'], keepAtLeast: { fish: 20 }, sell: { over: 200 }, maxRunHours: 8 });
  await changesNothing(dir, ['block farming 40', 'block 2 20', 'blocks 40 20', 'keep 20 fish', 'keep all log', 'sell 200', 'run-hours 8'], 'done');
  await changesNothing(folder({ sell: 'never' }), ['sell never'], 'done');
  await changesNothing(folder(), ['sell full'], 'done');
  const again = folder();
  await change(again, ['schedule', 'farming', '40', 'hacking', '20'], ['schedule', 'jobs', 'mode']);
  await changesNothing(again, ['schedule farming 40 hacking 20'], 'done');
});
t(['DRV-26'], 'bad minutes (0, 1441, -5, 1.5, ten, Infinity, NaN) are refused in schedule, block, blocks and block add, also when the other numbers are good', async () => {
  await refuses(folder(PLAN), ['block hacking 0', 'block hacking 1441', 'block 2 -5', 'block hacking ten', 'block hacking Infinity', 'block hacking NaN', 'block hacking 1.5', 'blocks 20.5 40', 'schedule farming 1.5 hacking 20', 'block add fishing 1.5', 'blocks 30 1441', 'blocks 0 30', 'schedule farming 0', 'schedule mining 30 hacking 1441', 'schedule mining ten hacking 20', 'block add fishing 0', 'block add fishing 1441', 'block add lunch fishing ten']);
});
t(['DRV-26'], 'a block that is not there, and the wrong count of numbers, are refused: block mining 30, block 3 30, block 0 30, blocks 20, blocks 20 40 60, block off mining, a schedule pair with no minutes', async () => {
  await refuses(folder(PLAN), ['block mining 30', 'block 3 30', 'block 0 30', 'blocks 20', 'blocks 20 40 60', 'block off mining', 'schedule farming 40 hacking']);
  await refuses(folder({ jobs: ['rain_wheat'] }), ['block hacking 30', 'blocks 20', 'block off hacking']);
});
t(['DRV-26'], 'block off by number, also the last in the order; the only block left can\'t be taken out, by name or number; block add still works on that one-block plan', async () => {
  const dir = folder(PLAN);
  assertPlan((await change(dir, ['block', 'off', '2'], ['schedule'])).cfg, ['farming|gather|rain_wheat|40'], 'block off 2');
  await refuses(dir, ['block off farming', 'block off 1', 'block off 2']);
  assertPlan((await change(dir, ['block', 'add', 'hacking', '20'], ['schedule'])).cfg, ['farming|gather|rain_wheat|40', 'hacking|gather|node_rack|20'], 'block add hacking 20');
});
t(['DRV-26'], 'the short words name a block: block hack 30, block farm 10 (the first farming, not farming-2), block off hack', async () => {
  const dir = folder({ schedule: [...PLAN.schedule, { name: 'farming-2', mode: 'gather', jobs: ['shed_bean'], minutes: 5 }] });
  assertPlan((await change(dir, ['block', 'hack', '30'], ['schedule'])).cfg, ['farming|gather|rain_wheat|40', 'hacking|gather|node_rack|30', 'farming-2|gather|shed_bean|5'], 'block hack 30');
  assertPlan((await change(dir, ['block', 'farm', '10'], ['schedule'])).cfg, ['farming|gather|rain_wheat|10', 'hacking|gather|node_rack|30', 'farming-2|gather|shed_bean|5'], 'block farm 10');
  assertPlan((await change(dir, ['block', 'off', 'hack'], ['schedule'])).cfg, ['farming|gather|rain_wheat|10', 'farming-2|gather|shed_bean|5'], 'block off hack');
  await refuses(dir, ['block mine 30', 'block off hack']);
});
t(['DRV-26'], 'block add with one job all the time (a jobs list, profession work, or after "schedule mining") is refused and says to use schedule', async () => {
  const after = folder(PLAN);
  await change(after, ['schedule', 'mining'], ['schedule', 'jobs', 'mode']);
  for (const [label, dir] of [['one job', folder({ jobs: ['rain_wheat'] })], ['profession work', folder({ mode: 'work' })], ['after "schedule mining"', after]]) {
    for (const r of await refuses(dir, ['block add fishing 30', 'block add lunch fishing 30'])) {
      const last = r.out.trim().split('\n').pop();
      assert(/\bschedule\b/.test(last), `${label}: "${r.cmd}" does not say to use schedule: ${short(last)}`);
    }
  }
});
t(['DRV-26'], 'a plan the driver\'s start check refuses is never written: 24 blocks are saved, 25 are refused, and so is a 25th by block add', async () => {
  const pairs = (n) => ['schedule', ...Array.from({ length: n }, (_, i) => [i % 2 ? 'hacking' : 'farming', '10']).flat()];
  const dir = folder();
  await refuses(dir, [pairs(25)]);
  const { cfg } = await change(dir, pairs(24), ['schedule', 'jobs', 'mode']);
  assert(cfg.schedule?.length === 24, `saved ${cfg.schedule?.length} blocks, want 24`);
  await refuses(dir, ['block add fishing 30']);
});
t(['DRV-26'], 'keep: an item the City does not know, a bad number (-1, 0, 1.5, Infinity), no item, and keep off for an item nothing is kept for are refused', async () => {
  await refuses(folder({ keep: ['log'], keepAtLeast: { copper_ore: 5 } }), ['keep 20 unobtainium', 'keep all unobtainium', 'keep 20 copper unobtainium', 'keep -1 fish', 'keep 0 fish', 'keep 1.5 fish', 'keep Infinity fish', 'keep 20', 'keep off fish']);
});
t(['DRV-26'], 'keep N and keep all for an item the City can\'t confirm because its reads fail (503) are refused, though the item is in the bag', async () => {
  const down = { stderr: '503 Service Unavailable' };
  await refuses(folder({}, {}, { fail: { definition: down, inventory: down, merchants: down, progression: down } }), ['keep 20 fish', 'keep all fish', 'keep 15 copper ore']);
});
t(['DRV-26'], 'sell and run-hours outside their range, not a number, or (sell) not a whole number are refused', async () => {
  await refuses(folder({ sell: { over: 100 } }), ['sell 1', 'sell 2.5', 'sell 0', 'sell -5', 'sell 1000001', 'sell Infinity', 'sell lots', 'run-hours 0.4', 'run-hours 0', 'run-hours 721', 'run-hours -1', 'run-hours Infinity', 'run-hours long']);
});
// Until round 3 this test said that craft, tools and quests were not in this build. They are now, so what is left is a
// request with no driver to do it, and words that mean nothing.
t(['DRV-26', 'DRV-37'], 'craft and quests hand-in with no driver, and tools and quests with a word they do not know, end with one line not done:, exit 1, change no file and send nothing', async () => {
  const dir = folder(PLAN);
  const before = snapshot(dir);
  const bad = [];
  for (const line of ['craft bread 1', 'tools auto', 'quests always', 'quests hand-in']) {
    const r = await type(dir, line.split(' '));
    const lines = r.out.split(/\r?\n/).filter((l) => l.trim());
    if (r.code !== 1 || !(lines.at(-1) || '').startsWith('not done:') || lines.filter((l) => /^(not )?done:/.test(l)).length !== 1) bad.push(`"${line}": exit ${r.code}, screen ${short(r.out)}`);
  }
  const d = diffOf(before, snapshot(dir));
  assert(d.length === 0, `changed files: ${d.join(', ')}`);
  assertNeverConnected(dir, null, 'craft, tools, quests');
  assert(bad.length === 0, bad.join('; '));
});
t(['DRV-26'], 'a driver.json that is not JSON, one with another bad setting (tickSeconds "60", which is named, also beside a fault the command would repair), and none at all: not done:, exit 1, nothing written', async () => {
  const lines = ['sell 200', 'run-hours 8', 'keep 20 fish', 'schedule farming 40 hacking 20'];
  const broken = folder();
  fs.writeFileSync(cfgPath(broken), '{\n  "agentId": "agent-test-1",\n  "jobs": [,]\n}\n');
  await refuses(broken, lines);
  const named = [...await refuses(folder({ tickSeconds: '60' }), lines), ...await refuses(folder({ tickSeconds: '60', maxRunHours: '24' }), ['run-hours 8'])];
  for (const r of named) assert(r.out.includes('tickSeconds'), `"${r.cmd}" does not name the bad value (tickSeconds): ${short(r.out)}`);
  const none = folder();
  fs.rmSync(cfgPath(none));
  await refuses(none, lines);
  assert(!fs.existsSync(cfgPath(none)), 'a driver.json was made');
});

// ---------- DRV-26: the file changes under a command ----------
t(['DRV-26'], 'driver.json saved by someone else while schedule reads the City: their edit is never lost (done: holds both, not done: leaves theirs byte for byte)', async () => {
  for (const args of [['schedule', 'farming', '40', 'hacking', '20'], ['block', 'add', 'fishing', '30']]) {
    const dir = folder(PLAN);
    const theirs = JSON.stringify({ ...cfgOf(dir), tickSeconds: 90, keep: ['hammer'] }, null, 2) + '\n';
    const helper = path.join(dir, 'meddling-helper.mjs');
    fs.writeFileSync(helper, `import fs from 'node:fs';\nimport { spawnSync } from 'node:child_process';\nconst flag = ${show(path.join(dir, 'meddled'))};\nif (!fs.existsSync(flag)) { fs.writeFileSync(flag, '1'); fs.writeFileSync(${show(cfgPath(dir))}, ${show(theirs)}); }\nconst r = spawnSync(process.execPath, [${show(WRAP)}, ...process.argv.slice(2)], { encoding: 'utf8' });\nprocess.stdout.write(r.stdout || ''); process.stderr.write(r.stderr || ''); process.exitCode = r.status ?? 1;\n`);
    const r = await type(dir, args, { extraEnv: { MCITY_HELPER: helper } });
    assert(fs.existsSync(path.join(dir, 'meddled')), `setup: "${r.cmd}" never asked the City, so nothing changed under it: ${short(r.out)}`);
    if (r.code === 0) {
      assertEnding(r, 'done');
      const c = cfgOf(dir);
      assert(c.tickSeconds === 90 && show(c.keep) === '["hammer"]', `"${r.cmd}" said done and lost the other edit: tickSeconds ${c.tickSeconds}, keep ${show(c.keep)}`);
      const want = args[0] === 'block' ? 3 : 2;
      assert(c.schedule?.length === want && (want === 2 || c.schedule[2].name === 'fishing'), `"${r.cmd}" said done but the plan is ${show(c.schedule)}`);
    } else {
      assertEnding(r, 'not done');
      assert(bytes(dir) === theirs, `"${r.cmd}" said not done but driver.json is not the other edit: ${short(bytes(dir))}`);
      assert(backupsOf(dir).length === 0, `"${r.cmd}" said not done but made a backup`);
    }
  }
});
async function atOnce(dir, list) {
  const rs = await Promise.all(list.map(([line]) => type(dir, line.split(' '))));
  const bad = []; let cfg = null; let done = 0;
  try { cfg = cfgOf(dir); } catch (e) { throw new Error(`driver.json is not whole JSON after commands run at once: ${e.message}`); }
  rs.forEach((r, i) => {
    const p = endingProblem(r, r.code === 0 ? 'done' : 'not done');
    if (p) bad.push(p);
    if (r.code === 0) { done++; if (!list[i][1](cfg)) bad.push(`"${r.cmd}" said done but it is not in the file`); }
  });
  if (!done) bad.push('not one of them was done');
  if (backupsOf(dir).length !== done) bad.push(`${done} said done, ${backupsOf(dir).length} backups`);
  assert(bad.length === 0, `${bad.join('; ')}. File: ${show(cfg)}`);
}
t(['DRV-26'], 'six commands run at the same moment, each for another setting (3 rounds): all that said done: are in the file, one backup each', async () => {
  for (let k = 0; k < 3; k++) {
    await atOnce(folder(PLAN), [
      ['sell 150', (c) => c.sell?.over === 150],
      ['run-hours 8', (c) => c.maxRunHours === 8],
      ['keep 20 fish', (c) => c.keepAtLeast?.fish === 20],
      ['keep all log', (c) => (c.keep || []).includes('log')],
      ['block hacking 33', (c) => c.schedule?.some((b) => b.name === 'hacking' && b.minutes === 33)],
      ['block add fishing 30', (c) => c.schedule?.some((b) => b.name === 'fishing' && b.minutes === 30)],
    ]);
  }
});
t(['DRV-26'], 'commands run at the same moment inside one setting (three keep numbers, two blocks; 3 rounds): all that said done: are in the file', async () => {
  for (let k = 0; k < 3; k++) {
    await atOnce(folder(PLAN), [
      ['keep 20 fish', (c) => c.keepAtLeast?.fish === 20],
      ['keep 5 log', (c) => c.keepAtLeast?.log === 5],
      ['keep 7 copper_ore', (c) => c.keepAtLeast?.copper_ore === 7],
      ['block farming 11', (c) => c.schedule?.[0]?.minutes === 11],
      ['block hacking 12', (c) => c.schedule?.[1]?.minutes === 12],
    ]);
  }
});

// ---------- DRV-26: commands that only look; a City that hides the agent ----------
t(['DRV-26'], 'help, prices, places and holds print something, end with exactly one done: line, exit 0, change no file, never connect and send no action; help names every command, prices names the buyer of the log in the bag', async () => {
  const dir = folder(PLAN);
  const before = snapshot(dir);
  const out = {};
  for (const c of ['help', 'prices', 'places', 'holds']) {
    const r = await type(dir, [c]);
    out[c] = r.out;
    assertEnding(r, 'done');
    assert(r.out.trim().split('\n').length > 1 || c === 'holds', `"${c}" printed only its last line: ${short(r.out)}`);
    const d = diffOf(before, snapshot(dir));
    assert(d.length === 0, `"${c}" changed files: ${d.join(', ')}`);
  }
  assertNeverConnected(dir, null, 'help, prices, places, holds');
  const missing = ['schedule', 'block', 'blocks', 'keep', 'sell', 'run-hours', 'prices', 'places', 'holds', 'focus', 'go', 'back', 'sell-now', 'hold', 'release', 'pause', 'resume', 'spend', 'tools', 'quests', 'craft', 'stop'].filter((w) => !new RegExp(`(^|[^\\w-])${w}([^\\w-]|$)`, 'm').test(out.help));
  assert(missing.length === 0, `help does not name: ${missing.join(', ')}. It says: ${short(out.help, 1500)}`);
  assert(/\blog\b/.test(out.prices) && out.prices.includes('Wood Buyer'), `prices does not say that Wood Buyer takes log: ${short(out.prices)}`);
});
t(['DRV-26'], 'a City that hides the agent from a reader that doesn\'t hold it (readNeedsConnect): no command connects to find out, and one that says not done: changed nothing', async () => {
  const dir = folder(PLAN, { readNeedsConnect: true });
  for (const line of ['schedule farming 40 hacking 20', 'block add fishing 30', 'keep 20 fish', 'prices', 'places']) {
    const before = snapshot(dir);
    const r = await type(dir, line.split(' '));
    assertNeverConnected(dir, null, `"${line}"`);
    assertEnding(r, r.code === 0 ? 'done' : 'not done');
    if (r.code !== 0 || /^p/.test(line)) { const d = diffOf(before, snapshot(dir)); assert(d.length === 0, `"${line}" (exit ${r.code}) changed files: ${d.join(', ')}`); }
  }
});

// ---------- DRV-26 and DRV-35: spend, tools, quests ----------
const toolShop = (name, item, price, takes = 'crystal') => ({ name, source: 'npc', offer: { acceptsItemId: takes, acceptsQuantity: price, paysItemId: item, paysQuantity: 1 } });
const SMITHY = {
  items: { crystal: 900, log: 30 },
  sources: SOURCES.map((s) => (s.sourceId === 'old_mine' ? { ...s, level: 9, usableTools: [{ itemId: 'iron_pickaxe', outputBonusBasisPoints: 1667 }, { itemId: 'stone_pickaxe', outputBonusBasisPoints: 800 }] } : { ...s, level: 9 })),
  tools: { iron_pickaxe: { skill: 'mining', requiredLevel: 9 }, stone_pickaxe: { skill: 'mining', requiredLevel: 1 }, gold_pickaxe: { skill: 'mining', requiredLevel: 10 }, rare_pickaxe: { skill: 'mining', requiredLevel: 1 }, swap_pickaxe: { skill: 'mining', requiredLevel: 1 } },
  merchants: [toolShop('Iron Smith', 'iron_pickaxe', 379), toolShop('Low Smith', 'iron_pickaxe', 350), toolShop('Stone Smith', 'stone_pickaxe', 40), toolShop('Gold Smith', 'gold_pickaxe', 600), toolShop('Swap Smith', 'swap_pickaxe', 5, 'log'), { name: 'Noodle Cart', source: 'outlet', offer: { acceptsItemId: 'crystal', acceptsQuantity: 3, paysItemId: 'noodles', paysQuantity: 1 } }],
};
const smithy = (config = {}) => folder({ jobs: ['old_mine'], ...config }, SMITHY);
t(['DRV-26'], 'spend floor, spend day and spend food each save one number and leave the other two, at the ends of their ranges too; spend day off ends the day limit; the driver accepts each', async () => {
  const dir = folder({ jobs: ['rain_wheat'], spend: { crystalFloor: 7, foodPerDay: 8, crystalPerDay: 9 } });
  const want = { crystalFloor: 7, foodPerDay: 8, crystalPerDay: 9 };
  for (const [line, key, value] of [['spend floor 100', 'crystalFloor', 100], ['spend floor 0', 'crystalFloor', 0], ['spend floor 1000000000', 'crystalFloor', 1000000000], ['spend day 50', 'crystalPerDay', 50], ['spend food 10', 'foodPerDay', 10], ['spend food 0', 'foodPerDay', 0], ['spend food 1000', 'foodPerDay', 1000]]) {
    const { cfg } = await change(dir, line.split(' '), ['spend']);
    want[key] = value;
    for (const k of Object.keys(want)) assert(cfg.spend?.[k] === want[k], `after "${line}" spend is ${show(cfg.spend)}, want ${show(want)}`);
    await would(dir);
  }
  const { cfg } = await change(dir, ['spend', 'day', 'off'], ['spend']);
  assert(cfg.spend?.crystalPerDay == null && cfg.spend?.crystalFloor === 1000000000 && cfg.spend?.foodPerDay === 1000, `after "spend day off": ${show(cfg.spend)}`);
  await would(dir);
  const fresh = await change(folder(), ['spend', 'day', '50'], ['spend']);
  assert(fresh.cfg.spend?.crystalPerDay === 50, `"spend day 50" with no spend in the file: ${show(fresh.cfg.spend)}`);
});
t(['DRV-26'], 'spend: one past each range, no number, part of a number and words are refused: floor -1 and 1000000001, food -1 and 1001, day -1', async () => {
  await refuses(folder({ spend: { crystalFloor: 7, foodPerDay: 8, crystalPerDay: 9 } }), ['spend floor -1', 'spend floor 1000000001', 'spend floor 1.5', 'spend floor lots', 'spend floor Infinity', 'spend floor', 'spend food -1', 'spend food 1001', 'spend food 1.5', 'spend food', 'spend food off', 'spend day -1', 'spend day 1.5', 'spend day lots', 'spend day', 'spend 50', 'spend everything 50']);
});
t(['DRV-26', 'DRV-34'], 'quests auto and quests ask save "quests"; the driver accepts each', async () => {
  const dir = folder({ jobs: ['rain_wheat'] });
  for (const v of ['auto', 'ask']) { const { cfg } = await change(dir, ['quests', v], ['quests']); assert(cfg.quests === v, `quests ${v} saved ${show(cfg.quests)}`); await would(dir); }
});
t(['DRV-35', 'DRV-26'], 'tools on adds one tool and sets maxCrystal to the lowest price now when that is higher than the number there; a cheaper tool leaves the number; the price is printed; tools off takes one off, tools off all; the driver accepts each', async () => {
  const dir = smithy();
  const is = (cfg, buy, max, what) => assert(show([...(cfg.tools?.buy || [])].sort()) === show(buy) && (max === null || cfg.tools?.maxCrystal === max), `${what}: tools is ${show(cfg.tools)}, want buy ${show(buy)}${max === null ? '' : ` and maxCrystal ${max}`}`);
  const a = await change(dir, ['tools', 'on', 'stone_pickaxe'], ['tools']);
  is(a.cfg, ['stone_pickaxe'], 40, 'tools on stone_pickaxe');
  assert(/\b40\b/.test(a.r.out), `the price (40) is not printed: ${short(a.r.out)}`);
  is((await change(dir, ['tools', 'on', 'iron_pickaxe'], ['tools'])).cfg, ['iron_pickaxe', 'stone_pickaxe'], 350, 'tools on iron_pickaxe (379 and 350)');
  await would(dir);
  is((await change(dir, ['tools', 'off', 'stone_pickaxe'], ['tools'])).cfg, ['iron_pickaxe'], null, 'tools off stone_pickaxe');
  is((await change(dir, ['tools', 'on', 'stone_pickaxe'], ['tools'])).cfg, ['iron_pickaxe', 'stone_pickaxe'], null, 'tools on stone_pickaxe again');
  is((await change(dir, ['tools', 'off'], ['tools'])).cfg, [], null, 'tools off');
  await would(dir);
  const high = smithy({ tools: { buy: [], perDay: 3, maxCrystal: 500 } });
  const h = (await change(high, ['tools', 'on', 'iron_pickaxe'], ['tools'])).cfg;
  is(h, ['iron_pickaxe'], 500, 'tools on iron_pickaxe with maxCrystal 500');
  assert(h.tools.perDay === 3, `perDay is ${h.tools.perDay}, the owner set 3`);
});
t(['DRV-35', 'DRV-26'], 'tools on is refused for an item that is no tool (noodles, log), a word the City does not know, a tool no shop sells, one a shop gives only for logs, and one whose requiredLevel (10) is above the agent\'s level (9); tools on with no name too; at level 9 for 9 it is taken', async () => {
  const dir = smithy();
  await refuses(dir, ['tools on noodles', 'tools on log', 'tools on unobtainium', 'tools on rare_pickaxe', 'tools on swap_pickaxe', 'tools on gold_pickaxe', 'tools on']);
  const { cfg } = await change(dir, ['tools', 'on', 'iron_pickaxe'], ['tools']);
  assert(show(cfg.tools?.buy) === '["iron_pickaxe"]', `tools is ${show(cfg.tools)}`);
});
t(['DRV-35', 'DRV-26'], 'tools on when the City can\'t be asked (503): not done:, nothing written', async () => {
  const down = { stderr: '503 Service Unavailable' };
  await refuses(folder({ jobs: ['old_mine'] }, SMITHY, { fail: { definition: down, merchants: down, progression: down, inventory: down } }), ['tools on iron_pickaxe']);
});
t(['DRV-26'], 'spend, tools and quests: what the settings already say ends done: and writes nothing', async () => {
  await changesNothing(folder({ spend: { crystalFloor: 200, foodPerDay: 4, crystalPerDay: 50 }, quests: 'auto' }), ['spend floor 200', 'spend food 4', 'spend day 50', 'quests auto'], 'done');
  await changesNothing(smithy({ tools: { buy: ['iron_pickaxe'], perDay: 1, maxCrystal: 350 } }), ['tools on iron_pickaxe'], 'done');
});
t(['DRV-26'], 'a fault in the value that the command sets is repaired: crystalFloor "100", quests "yes"; another bad value beside it is named and nothing is saved', async () => {
  assert((await change(folder({ spend: { crystalFloor: '100', foodPerDay: 4 } }), ['spend', 'floor', '100'], ['spend'])).cfg.spend.crystalFloor === 100, 'spend floor 100 did not repair "100"');
  assert((await change(folder({ quests: 'yes' }), ['quests', 'ask'], ['quests'])).cfg.quests === 'ask', 'quests ask did not repair "yes"');
  for (const r of await refuses(folder({ tickSeconds: '60', quests: 'yes' }), ['quests ask', 'spend floor 5'])) assert(/tickSeconds|quests/.test(r.out), `"${r.cmd}" names no bad value: ${short(r.out)}`);
});
t(['DRV-10', 'DRV-32', 'DRV-34', 'DRV-35'], 'bad values of spend, tools and quests are refused at start with exit 2 before anything connects, naming the setting', async () => {
  const bad = [];
  for (const [key, value] of [['spend', 100], ['spend', { crystalFloor: '100' }], ['spend', { crystalFloor: -1 }], ['spend', { crystalFloor: 1000000001 }], ['spend', { foodPerDay: 1001 }], ['spend', { foodPerDay: '10' }], ['spend', { foodPerDay: 1.5 }], ['spend', { crystalPerDay: '50' }], ['spend', { crystalPerDay: -1 }], ['tools', 'iron_pickaxe'], ['tools', { buy: 'iron_pickaxe' }], ['tools', { buy: [], maxCrystal: '379' }], ['tools', { buy: [], perDay: '1' }], ['quests', 'always'], ['quests', true]]) {
    const dir = folder({ [key]: value });
    const r = await run(dir, ['--config', 'driver.json', '--once'], { test: false, timeoutMs: 30000 });
    if (r.code !== 2 || !r.out.includes(key)) bad.push(`${key} ${show(value)}: exit ${r.code}, ${short(r.out, 200)}`);
    const sent = callsOf(dir).filter((c) => NEVER_SENT.includes(c.cmd));
    if (sent.length) bad.push(`${key} ${show(value)}: sent ${brief(sent)}`);
  }
  assert(bad.length === 0, bad.join('; '));
});
t(['DRV-26'], 'spend, tools, quests and craft with nothing after them only look: one done: line, exit 0, no file changed, nothing sent; spend names the three limits, tools the tool that fits the plan with its price (not the one for a higher level), quests the ready one and what it takes, craft the recipe', async () => {
  const dir = folder({ jobs: ['old_mine'], spend: { crystalFloor: 111, foodPerDay: 12, crystalPerDay: 113 } }, { ...SMITHY, recipes: [{ recipeId: 'saw_planks', inputs: [{ itemId: 'log', quantity: 2 }], outputs: [{ itemId: 'plank', quantity: 1 }], workTicks: 8 }], quests: [{ questId: 'wood_gift', areaId: 'central-plaza', requirements: [{ itemId: 'log', quantity: 3 }], rewards: [{ itemId: 'crystal', quantity: 5 }] }] });
  const before = snapshot(dir);
  const out = {};
  for (const c of ['spend', 'tools', 'quests', 'craft']) {
    const r = await type(dir, [c]);
    assertEnding(r, 'done');
    out[c] = r.out;
    const d = diffOf(before, snapshot(dir));
    assert(d.length === 0, `"${c}" changed files: ${d.join(', ')}`);
  }
  assertNeverConnected(dir, SETTING_READS, 'spend, tools, quests, craft');
  for (const [c, words] of [['spend', ['111', '12', '113']], ['tools', ['iron_pickaxe', '350']], ['quests', ['wood_gift', 'log', '3']], ['craft', ['saw_planks']]]) for (const w of words) assert(new RegExp(`(^|[^\\w])${w}([^\\w]|$)`, 'm').test(out[c]), `"${c}" does not say ${w}: ${short(out[c], 900)}`);
  assert(!/gold_pickaxe/.test(out.tools), `"tools" shows gold_pickaxe, which needs level 10: ${short(out.tools, 900)}`);
});
t(['DRV-26'], 'seven of the new commands typed at the same moment, three of them inside spend (2 rounds): all that said done: are in the file, one backup each', async () => {
  for (let k = 0; k < 2; k++) {
    await atOnce(smithy(), [
      ['spend floor 200', (c) => c.spend?.crystalFloor === 200],
      ['spend day 50', (c) => c.spend?.crystalPerDay === 50],
      ['spend food 3', (c) => c.spend?.foodPerDay === 3],
      ['tools on iron_pickaxe', (c) => (c.tools?.buy || []).includes('iron_pickaxe')],
      ['tools on stone_pickaxe', (c) => (c.tools?.buy || []).includes('stone_pickaxe')],
      ['quests auto', (c) => c.quests === 'auto'],
      ['keep 20 fish', (c) => c.keepAtLeast?.fish === 20],
    ]);
  }
});

// ---------- DRV-27: which source a word becomes ----------
const oneBlock = async (dir, word, opts) => { const { cfg, r } = await change(dir, ['schedule', word, '40', 'work', '20'], ['schedule', 'jobs', 'mode'], opts); return { jobs: cfg.schedule?.[0]?.jobs, name: cfg.schedule?.[0]?.name, r }; };
async function becomes(dir, word, id, opts) {
  const { jobs, name, r } = await oneBlock(dir, word, opts);
  assert(show(jobs) === show([id]), `"${r.cmd}": ${word} became ${show(jobs)}, want ${show([id])}`);
  const skill = [...worldOf(dir).sources, ...SOURCES].find((x) => x.sourceId === id).skill;
  assert(name === skill, `"${r.cmd}": the block is named ${show(name)}, want its skill, ${skill}`);
  assert(r.out.includes(id), `"${r.cmd}": the id it chose (${id}) is not printed: ${short(r.out)}`);
}
t(['DRV-27'], 'two open sources at the highest level: the one progression lists first, whichever way round they stand', async () => {
  const a = src('zeta_plot', 'farming', 12, 'wheat'); const b = src('alpha_plot', 'farming', 12, 'tomato');
  const low = src('low_plot', 'farming', 2, 'bean'); const shut = src('top_plot', 'farming', 12, 'apple', 'no_tool');
  await becomes(folder({}, { sources: [low, shut, a, b] }), 'farming', 'zeta_plot');
  await becomes(folder({}, { sources: [shut, b, low, a] }), 'farming', 'alpha_plot');
});
t(['DRV-27'], 'short forms farm, hack, fish, mine, scavenge and wood (woodcutting) give the same source as the skill\'s own name, and the block is named after the skill (mining: level 10 beats level 9)', async () => {
  for (const [word, id] of [['farm', 'roof_tomato'], ['hack', 'node_rack'], ['fish', 'pier_net'], ['mine', 'deep_mine'], ['mining', 'deep_mine'], ['scavenge', 'street_bins'], ['wood', 'tall_pine'], ['woodcutting', 'tall_pine']]) await becomes(folder(), word, id);
});
t(['DRV-27'], 'a source id typed in place of a word is taken as typed when it is open, also when it is not the skill\'s best; the block is named after the skill unless I name it', async () => {
  await becomes(folder(), 'rain_wheat', 'rain_wheat');
  const dir = folder(PLAN);
  const { cfg } = await change(dir, ['block', 'add', 'digging', 'old_mine', '30'], ['schedule']);
  assertPlan(cfg, ['farming|gather|rain_wheat|40', 'hacking|gather|node_rack|20', 'digging|gather|old_mine|30'], 'block add digging old_mine 30');
});
t(['DRV-27'], 'refused, nothing written: a skill with no open source, a closed source id, a word that is neither, each alone, beside a good block, and in block add', async () => {
  const lines = [];
  for (const w of ['smithing', 'sky_orchard', 'juggling', 'no_such_spot']) lines.push(`schedule ${w}`, `schedule farming 40 ${w} 20`, `block add ${w} 30`, `block add lunch ${w} 30`);
  await refuses(folder(PLAN), lines);
});
const without = (...ids) => SOURCES.filter((s) => !ids.includes(s.sourceId));
const shut = (id) => SOURCES.map((s) => (s.sourceId === id ? { ...s, failureReason: 'level_too_low' } : s));
const setSources = (dir, sources) => fs.writeFileSync(path.join(dir, 'world.json'), JSON.stringify({ ...worldOf(dir), sources }, null, 2));
const hoursAgo = (h) => new Date(Date.now() - h * 3600e3).toISOString();
const statusOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8'));
// Edit the driver's own list. A source's `at` is when it was last seen; without it, the file's `sourcesAt` counts.
function editList(dir, fn) { const st = statusOf(dir); fn(st); fs.writeFileSync(path.join(dir, 'status.json'), JSON.stringify(st, null, 2)); }
const reads = (dir) => callsOf(dir).filter((c) => c.cmd === 'progression');
// The City's answers to progression, one list after the other (the last one stays).
const inTurn = (...lists) => ({ steps: lists.map((sources, i) => ({ id: `r${i + 1}`, cmd: 'progression', ...(i ? { after: `r${i}` } : {}), patch: { world: { sources } } })) });
const served = (dir, n) => { const k = reads(dir).filter((c) => /^pass:r\d/.test(c.how)).length; assert(k === n, `${k} of the ${n} answers were served (DRV-27: with no driver list it reads progression three times): ${brief(reads(dir))}`); };
// A folder whose driver has run one live tick (so it wrote its list of sources), after which progression fails.
async function afterLiveTick({ breakRead = true, ageHours = null, config = {} } = {}) {
  const dir = folder(config);
  const r = await run(dir, ['--config', 'driver.json', '--ticks', '1', '--fast'], { timeoutMs: 45000 });
  const sf = path.join(dir, 'status.json');
  let s = null; try { s = JSON.parse(fs.readFileSync(sf, 'utf8')); } catch {}
  assert(r.code === 0 && Array.isArray(s?.sources) && s.sources.length === SOURCES.length && Date.parse(s.sourcesAt), `setup: status.json has no list of sources after a live tick (exit ${r.code}): ${short(show(s))}`);
  if (ageHours != null) editList(dir, (st) => { st.sourcesAt = hoursAgo(ageHours); for (const x of st.sources) delete x.at; });
  if (breakRead) fs.writeFileSync(path.join(dir, 'rules.json'), JSON.stringify({ fail: { progression: { stderr: '404 ' } } }));
  fs.rmSync(path.join(dir, 'calls.jsonl'), { force: true });
  return dir;
}
t(['DRV-27'], 'progression fails, the driver\'s own list is 23 hours old: the same choice from status.json, and its closed or unknown sources are still refused', async () => {
  const dir = await afterLiveTick({ ageHours: 23 });
  await refuses(dir, ['schedule smithing', 'schedule sky_orchard', 'schedule juggling']);
  await becomes(dir, 'farm', 'roof_tomato');
  assert(callsOf(dir).some((c) => c.cmd === 'progression' && c.code !== 0), `setup: progression was never asked, so the fallback is not shown: ${brief(callsOf(dir))}`);
  await becomes(await afterLiveTick({ ageHours: 23 }), 'old_mine', 'old_mine');
});
t(['DRV-27'], 'progression fails and the driver\'s list is 25 hours old (the file itself just written), or there is no status.json: refused, nothing written, for a word and for an id', async () => {
  const lines = ['schedule farming 40 hacking 20', 'schedule rain_wheat', 'block add fishing 30'];
  await refuses(await afterLiveTick({ ageHours: 25, config: PLAN }), lines);
  await refuses(folder(PLAN, {}, { fail: { progression: { stderr: '404 ' } } }), lines);
});
t(['DRV-27'], 'the driver\'s list and progression now: a source closed now is not taken although the list has it open, and one open now is taken although the list has it closed (the newest counts)', async () => {
  const closed = await afterLiveTick({ breakRead: false });
  setSources(closed, shut('roof_tomato'));
  await refuses(closed, ['schedule roof_tomato']);
  await becomes(closed, 'farming', 'shed_bean');
  const opened = await afterLiveTick({ breakRead: false });
  setSources(opened, SOURCES.map((s) => (s.sourceId === 'sky_orchard' ? { ...s, failureReason: null } : s)));
  await becomes(opened, 'farming', 'sky_orchard');
});
t(['DRV-27'], 'a source the driver saw that progression leaves out now is still taken: the best of its skill, the only one of its skill, and a typed id; one the list has closed is still refused', async () => {
  const dir = await afterLiveTick({ breakRead: false });
  setSources(dir, without('roof_tomato', 'node_rack', 'old_mine', 'hot_forge', 'sky_orchard'));
  await refuses(dir, ['schedule smithing', 'schedule sky_orchard', 'schedule juggling']);
  await becomes(dir, 'farming', 'roof_tomato');
  await becomes(dir, 'hack', 'node_rack');
  await becomes(dir, 'old_mine', 'old_mine');
});
t(['DRV-27'], 'a source progression leaves out now counts for 24 hours after the driver last saw it: its own "at" 23 hours old is used, 25 hours old is not, though the list itself is fresh', async () => {
  for (const [age, best] of [[23, 'roof_tomato'], [25, 'shed_bean']]) {
    const dir = await afterLiveTick({ breakRead: false });
    editList(dir, (st) => { st.sourcesAt = hoursAgo(0); for (const x of st.sources) x.at = hoursAgo(x.id === 'roof_tomato' ? age : 0); });
    setSources(dir, without('roof_tomato'));
    if (age > 24) await refuses(dir, ['schedule roof_tomato']);
    await becomes(dir, 'farming', best);
  }
});
t(['DRV-27'], 'the running driver keeps a source through the ticks where progression leaves it out, with the time it last saw it, and schedule then takes it', async () => {
  const dir = folder({}, {}, inTurn(SOURCES, without('roof_tomato')));
  const r = await run(dir, ['--config', 'driver.json', '--ticks', '5', '--fast'], { timeoutMs: 60000 });
  assert(r.code === 0, `the driver: exit ${r.code}: ${short(r.out)}`);
  const all = reads(dir); const gone = all.find((c) => c.how === 'pass:r2');
  assert(gone && all.length >= 3, `setup: progression was not read after the source went: ${brief(all)}`);
  const st = statusOf(dir);
  const seen = (id) => { const x = (st.sources || []).find((y) => y.id === id); return x ? Date.parse(x.at ?? st.sourcesAt) : null; };
  assert(seen('roof_tomato') != null, `status.json forgot roof_tomato after ${all.length - 1} reads without it: ${show((st.sources || []).map((x) => x.id))}`);
  assert(seen('roof_tomato') <= gone.t && seen('rain_wheat') > gone.t, `last seen: roof_tomato ${new Date(seen('roof_tomato')).toISOString()}, rain_wheat ${new Date(seen('rain_wheat') ?? 0).toISOString()}; roof_tomato was gone from ${new Date(gone.t).toISOString()}`);
  await becomes(dir, 'farming', 'roof_tomato');
});
t(['DRV-27'], 'another agent\'s list is not used: not when progression answers, not when it fails, and not after the driver has run for the new agent in the same folder', async () => {
  const other = async (breakRead) => {
    const dir = await afterLiveTick({ breakRead });
    const w = worldOf(dir);
    fs.writeFileSync(path.join(dir, 'world.json'), JSON.stringify({ ...w, agent: { ...w.agent, id: 'agent-test-2' }, sources: without('roof_tomato') }, null, 2));
    fs.writeFileSync(cfgPath(dir), JSON.stringify({ ...cfgOf(dir), agentId: 'agent-test-2' }, null, 2));
    return dir;
  };
  const a = await other(false);
  await refuses(a, ['schedule roof_tomato']);
  await becomes(a, 'farming', 'shed_bean');
  await refuses(await other(true), ['schedule farming', 'schedule rain_wheat']);
  const b = await other(false);
  const r = await run(b, ['--config', 'driver.json', '--ticks', '1', '--fast'], { timeoutMs: 45000 });
  assert(r.code === 0 && reads(b).length >= 1, `setup: no live tick for agent-test-2 (exit ${r.code}): ${short(r.out)}`);
  await becomes(b, 'farming', 'shed_bean');
});
t(['DRV-27'], 'no driver list: a source in only one of the three answers is found, whichever one it is, by its skill and by its id', async () => {
  const some = without('roof_tomato');
  for (const word of ['farming', 'roof_tomato']) {
    for (const lists of [[SOURCES, some, some], [some, SOURCES, some], [some, some, SOURCES]]) {
      const dir = folder({}, {}, inTurn(...lists));
      await becomes(dir, word, 'roof_tomato');
      served(dir, 3);
    }
  }
});
t(['DRV-27'], 'no driver list, the three answers differ on a source: the newest one that shows it counts (open then closed: no; closed then open: yes; open, closed, left out: no)', async () => {
  const gone = without('roof_tomato'); const closed = shut('roof_tomato');
  for (const [lists, best] of [[[SOURCES, SOURCES, closed], 'shed_bean'], [[closed, closed, SOURCES], 'roof_tomato'], [[SOURCES, closed, gone], 'shed_bean']]) {
    const dir = folder({}, {}, inTurn(...lists));
    await becomes(dir, 'farming', best);
    served(dir, 3);
  }
});
t(['DRV-27'], 'two sources at the highest level on different answers: the one on the newest answer is taken, with the driver\'s list and with three reads', async () => {
  const a = src('zeta_plot', 'farming', 12, 'wheat'); const b = src('alpha_plot', 'farming', 12, 'tomato');
  const three = folder({}, { sources: [b] }, inTurn([a], [a], [b]));
  await becomes(three, 'farming', 'alpha_plot');
  served(three, 3);
  const dir = folder({}, { sources: [a, b] });
  const r = await run(dir, ['--config', 'driver.json', '--ticks', '1', '--fast'], { timeoutMs: 45000 });
  assert(r.code === 0 && statusOf(dir).sources?.length === 2, `setup: no list after a live tick (exit ${r.code})`);
  setSources(dir, [b]);
  await becomes(dir, 'farming', 'alpha_plot');
});
t(['DRV-27'], 'the pause an owner gets (no CITY_STARTER_TEST): three reads of progression, 1 to 15 s apart, and the source only the first one shows is found (about 10 s)', async () => {
  const some = without('roof_tomato');
  const dir = folder({}, {}, inTurn(SOURCES, some, some));
  await becomes(dir, 'farming', 'roof_tomato', { test: false, timeoutMs: 60000 });
  const c = reads(dir);
  const gaps = c.slice(1).map((x, i) => x.t - c[i].end);
  assert(c.length === 3 && gaps.every((g) => g >= 1000 && g <= 15000), `${c.length} reads, ${gaps.join(' and ')} ms between them; want 3, a few seconds apart`);
});

// ---------- DRV-31: keepAtLeast and "sell": "never" in the running driver ----------
const CART = { name: 'Noodle Cart', source: 'outlet', offer: { acceptsItemId: 'crystal', acceptsQuantity: 3, paysItemId: 'noodles', paysQuantity: 1 } };
const buyer = (name, item, n, pays) => ({ name, source: 'npc', offer: { acceptsItemId: item, acceptsQuantity: n, paysItemId: 'crystal', paysQuantity: pays } });
const HUNGRY = { state: 'hungry', value: 70 };
// Nothing to gather, so the bag changes only by trades and eating.
const shop = (items, buyers, config, over = {}) => setup({ w: world({ items, merchants: [CART, ...buyers], loadAt: 1000, sources: [src('hot_forge', 'smithing', 1, 'ingot', 'level_too_low')], ...over }), config });
const sales = (dir) => callsOf(dir).filter((c) => c.cmd === 'trade' && c.args[2] !== 'crystal').map((c) => ({ item: c.args[2], n: Number(c.args[3]), raw: c.args.join(' ') }));
const saidSales = (dir) => sales(dir).map((s) => s.raw).join(' | ') || 'no sale';
async function live(dir, ticks = 6) {
  const r = await run(dir, ['--config', 'driver.json', '--ticks', String(ticks), '--fast'], { timeoutMs: 60000 });
  assert(r.code === 0, `the driver: exit ${r.code}: ${short(r.out)}`);
  assert(callsOf(dir).filter((c) => c.cmd === 'inventory' && c.code === 0).length >= 2, `setup: fewer than 2 bag reads: ${brief(callsOf(dir))}`);
  return worldOf(dir).items;
}

t(['DRV-31', 'DRV-22'], 'over the sell line, it sells whole batches of 10 only from what is above the floor: 130 carp with floors 25, 120 (one batch exactly), 121 (9 above) and 500', async () => {
  for (const [floor, lo, hi] of [[25, 30, 120], [120, 120, 120], [121, 130, 130], [500, 130, 130]]) {
    const dir = shop({ crystal: 9, carp: 130 }, [buyer('Fish Buyer', 'carp', 10, 5)], { sell: { over: 100 }, keepAtLeast: { carp: floor } });
    const left = (await live(dir)).carp;
    assert(left >= lo && left <= hi && sales(dir).every((s) => s.n % 10 === 0), `keepAtLeast carp ${floor}: ${left} left of 130, want ${lo === hi ? lo : `${lo} to ${hi}`}; sent: ${saidSales(dir)}`);
  }
});
t(['DRV-31'], 'the best-paying buyer takes 50 at a time and only 30 are above the floor: never below the floor', async () => {
  const dir = shop({ crystal: 9, carp: 130 }, [buyer('Big Buyer', 'carp', 50, 50), buyer('Small Buyer', 'carp', 10, 5)], { sell: { over: 100 }, keepAtLeast: { carp: 100 } });
  const left = (await live(dir)).carp;
  assert(left >= 100, `${left} carp left, the floor is 100; sent: ${saidSales(dir)}`);
});
t(['DRV-31'], 'the floor holds when the bag is full and there is no sell line: 30 log, floor 22, batches of 5: one batch goes, 25 stay', async () => {
  const dir = shop({ crystal: 9, log: 30 }, [buyer('Wood Buyer', 'log', 5, 2)], { keepAtLeast: { log: 22 } }, { loadAt: 10 });
  const left = (await live(dir)).log;
  assert(left === 25, `${left} log left, want 25 (one batch of 5 is above the floor of 22); sent: ${saidSales(dir)}`);
});
t(['DRV-31'], 'a full bag, no sell line, and the heaviest item at its floor (30 log, floor 30), or less than a batch above it (floor 28): the next item is sold, the log stays', async () => {
  for (const floor of [30, 28]) {
    const dir = shop({ crystal: 9, log: 30, stone: 20 }, [buyer('Wood Buyer', 'log', 5, 2), buyer('Stone Buyer', 'stone', 5, 2)], { keepAtLeast: { log: floor } }, { loadAt: 10 });
    const it = await live(dir);
    assert(it.log === 30 && (it.stone || 0) < 20, `floor ${floor}: ${it.log} log and ${it.stone || 0} stone left, want 30 log and fewer than 20 stone; sent: ${saidSales(dir)}`);
  }
});
t(['DRV-31'], 'the floor holds when the agent is hungry, has no food and no crystal: 30 log, floor 22: it sells one batch to eat; floor 28: it sells nothing', async () => {
  const go = async (floor) => { const dir = shop({ crystal: 0, log: 30 }, [buyer('Wood Buyer', 'log', 5, 4)], { keepAtLeast: { log: floor } }, { hunger: HUNGRY }); return { dir, left: (await live(dir)).log }; };
  const a = await go(22);
  assert(a.left === 25, `floor 22: ${a.left} log left, want 25; sent: ${saidSales(a.dir)}`);
  const b = await go(28);
  assert(b.left === 30, `floor 28: ${b.left} log left, want 30 (2 above the floor, a batch is 5); sent: ${saidSales(b.dir)}`);
});
t(['DRV-31', 'DRV-22'], 'food: the strictest of keepAtLeast and keepFood wins, whichever it is (60 noodles, batches of 7)', async () => {
  for (const [floor, keepFood, min] of [[35, 20, 35], [5, 40, 40]]) {
    const dir = shop({ crystal: 9, noodles: 60 }, [buyer('Food Buyer', 'noodles', 7, 14)], { food: ['noodles'], sell: { over: 10, keepFood }, keepAtLeast: { noodles: floor } });
    const left = (await live(dir)).noodles;
    assert(left >= min && left < 60, `keepAtLeast ${floor}, keepFood ${keepFood}: ${left} noodles left of 60, want ${min} or more and at least one sale; sent: ${saidSales(dir)}`);
  }
});
t(['DRV-31', 'DRV-22'], 'two foods, 15 noodles (floor 12) and 15 bread, keepFood 10 in all: noodles stay at 12 or more while food in all stays at 10 or more', async () => {
  const dir = shop({ crystal: 9, noodles: 15, bread: 15 }, [buyer('Food Buyer', 'noodles', 1, 2), buyer('Bread Buyer', 'bread', 1, 2)], { food: ['noodles', 'bread'], sell: { over: 2, keepFood: 10 }, keepAtLeast: { noodles: 12 } });
  const it = await live(dir, 8);
  assert((it.noodles || 0) >= 12 && (it.noodles || 0) + (it.bread || 0) >= 10, `left: ${show(it)}, want noodles >= 12 and 10 food in all; sent: ${saidSales(dir)}`);
  assert(sales(dir).length >= 1, 'setup: nothing was sold, so no limit was tried');
});
t(['DRV-31'], 'keep and keepAtLeast together: an item in both is never sold at all; one with only a floor stops there; one with neither is not held back', async () => {
  const dir = shop({ crystal: 9, carp: 300, eel: 150, stone: 150 }, [buyer('Fish Buyer', 'carp', 10, 5), buyer('Eel Buyer', 'eel', 10, 5), buyer('Stone Buyer', 'stone', 10, 5)], { keep: ['carp'], sell: { over: 100 }, keepAtLeast: { carp: 10, eel: 95 } });
  const it = await live(dir, 8);
  assert(it.carp === 300, `carp is in keep, ${it.carp} left of 300; sent: ${saidSales(dir)}`);
  assert(it.eel >= 95 && it.eel < 150, `eel: ${it.eel} left of 150, want 95 or more and a sale; sent: ${saidSales(dir)}`);
  assert((it.stone || 0) < 95, `stone has no floor, ${it.stone} left of 150; sent: ${saidSales(dir)}`);
});
t(['DRV-31'], 'a floor is about selling, not eating: hungry with 3 noodles and a floor of 20, it eats', async () => {
  const dir = shop({ crystal: 9, noodles: 3 }, [], { food: ['noodles'], keepAtLeast: { noodles: 20 } }, { hunger: HUNGRY });
  await live(dir, 3);
  assert(callsOf(dir).some((c) => c.cmd === 'eat' && c.code === 0), `it did not eat: ${brief(callsOf(dir))}`);
});
t(['DRV-31'], '"sell": "never": no sale with 500 carp at normal load, with a full bag, or hungry with no food and no crystal (the same full bag sells without it)', async () => {
  const fish = [buyer('Fish Buyer', 'carp', 10, 5)];
  for (const [label, crystal, over] of [['normal load', 9, {}], ['a full bag', 9, { loadAt: 10 }], ['hungry, no food, no crystal', 0, { hunger: HUNGRY }], ['hungry, no crystal, a full bag', 0, { hunger: HUNGRY, loadAt: 10 }]]) {
    const dir = shop({ crystal, carp: 500 }, fish, { sell: 'never' }, over);
    const left = (await live(dir, 5)).carp;
    assert(left === 500 && sales(dir).length === 0, `${label}: ${left} carp left of 500; sent: ${saidSales(dir)}`);
  }
  const control = shop({ crystal: 9, carp: 500 }, fish, {}, { loadAt: 10 });
  await live(control, 3);
  assert(sales(control).length >= 1, 'control: without "never" the full bag was not sold either, so the test shows nothing');
});
t(['DRV-31'], '"sell": "never", hungry with no food but 9 crystal: it still buys food with crystal and eats, and sells nothing', async () => {
  const dir = shop({ crystal: 9, carp: 500 }, [buyer('Fish Buyer', 'carp', 10, 5)], { sell: 'never' }, { hunger: HUNGRY, loadAt: 10 });
  await live(dir);
  const calls = callsOf(dir);
  assert(calls.some((c) => c.cmd === 'trade' && c.args[2] === 'crystal') && calls.some((c) => c.cmd === 'eat' && c.code === 0), `it did not buy and eat: ${brief(calls.filter((c) => ACTIONS.includes(c.cmd)))}`);
  assert(sales(dir).length === 0, `it sold: ${saidSales(dir)}`);
});
t(['DRV-31', 'DRV-10'], 'bad values are refused at start with exit 2 before anything connects, naming the setting: keepAtLeast "20", {"fish": "20"}, {"fish": -1}, ["fish"]; sell "sometimes"', async () => {
  const bad = [];
  for (const [key, value] of [['keepAtLeast', '20'], ['keepAtLeast', { fish: '20' }], ['keepAtLeast', { fish: -1 }], ['keepAtLeast', ['fish']], ['sell', 'sometimes']]) {
    const dir = folder({ [key]: value });
    const r = await run(dir, ['--config', 'driver.json', '--once'], { test: false, timeoutMs: 30000 });
    if (r.code !== 2 || !r.out.includes(key)) bad.push(`${key} ${show(value)}: exit ${r.code}, ${short(r.out, 200)}`);
    const sent = callsOf(dir).filter((c) => NEVER_SENT.includes(c.cmd));
    if (sent.length) bad.push(`${key} ${show(value)}: sent ${brief(sent)}`);
  }
  assert(bad.length === 0, bad.join('; '));
});
const ticksOf = (dir) => callsOf(dir).filter((c) => c.cmd === 'inventory').length;
t(['DRV-31', 'DRV-26'], 'while the driver runs: "sell never" holds until the owner types "sell 100", then the running driver reads it (config_changed) and sells', async () => {
  const dir = shop({ crystal: 9, log: 140 }, [buyer('Wood Buyer', 'log', 5, 2)], { sell: 'never' }, { loadAt: 10 });
  const p = start(dir, ['--config', 'driver.json', '--ticks', '99999', '--fast'], { timeoutMs: 60000 });
  try {
    await waitFor(() => ticksOf(dir) >= 4, 20000, '4 ticks of the driver');
    assert(sales(dir).length === 0, `it sold with "never": ${saidSales(dir)}`);
    assertEnding(await type(dir, ['sell', '100']), 'done');
    await waitFor(() => sales(dir).length >= 1, 20000, 'a sale after "sell 100"');
    assert(events(dir, 'config_changed').some((l) => (l.fields || []).includes('sell')), `no config_changed with sell: ${show(events(dir, 'config_changed'))}`);
  } finally { p.child.kill('SIGINT'); await p.done; }
});
t(['DRV-31'], 'while the driver runs: driver.json is broken by an edit: the floor of 100 log still holds, with a full bag', async () => {
  const dir = shop({ crystal: 9, log: 140 }, [buyer('Wood Buyer', 'log', 5, 2)], { sell: { over: 50 }, keepAtLeast: { log: 100 } }, { loadAt: 10 });
  const p = start(dir, ['--config', 'driver.json', '--ticks', '99999', '--fast'], { timeoutMs: 60000 });
  try {
    await waitFor(() => sales(dir).length >= 1, 20000, 'a first sale (40 log are above the floor)');
    fs.writeFileSync(cfgPath(dir), '{ "sell": { "over": 50 }, "keepAtLeast": { "log": ');
    await waitFor(() => events(dir, 'config_error').length >= 1, 20000, 'config_error');
    const n = ticksOf(dir);
    await waitFor(() => ticksOf(dir) >= n + 5, 20000, '5 more ticks');
  } finally { p.child.kill('SIGINT'); await p.done; }
  const left = worldOf(dir).items.log;
  assert(left >= 100, `${left} log left, the floor is 100; sent: ${saidSales(dir)}`);
});
