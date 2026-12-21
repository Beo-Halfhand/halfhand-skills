// Held-out tests for `node driver.mjs setup` and `node driver.mjs update` (0.4.0): DRV-15, DRV-16, DRV-17.
// Written from README "What it guarantees", references/setup-and-update.md, SKILL.md and CHANGELOG 0.4.0 only.
// 0.5.0: setup has 7 steps (a new step 5, "selling for crystal"), so every answer script waits for
// "Step N of 7". 0.6.0: the starter is 0.6.0, so the fake newer release is 0.6.1 (0.7.0 for one that a
// race runner taking 0.3.x, 0.4.x, 0.5.x or 0.6.x refuses, PIG-09 7c523f); under 0.5.0 they were 0.5.1 and 0.6.0.
// The setup menu is driven through stdin: each answer waits for its question and picks an option by
// its words, not by a fixed number. update runs against fake-release.mjs (a fake GitHub, raw files and
// City zip on 127.0.0.1, CITY_STARTER_TEST=1 + CITY_STARTER_UPDATE_*), never the internet.
// covers: DRV-15@a8198e
// covers: DRV-16@ac7d68
// covers: DRV-17@d85266
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setup as mkdir, world, env as libEnv, run, start, callsOf, events, assert, brief, SCRIPTS, WRAP, sleep, waitFor, readJsonl } from './lib.mjs';
import * as F from './fake-release.mjs';

export const tests = [];
const t = (ids, name, fn) => tests.push({ ids, name, fn });

const SETUP_CMDS = ['claimable', 'progression', 'inventory'];
const short = (s, n = 600) => String(s).replace(/\s+/g, ' ').slice(-n);
const read = (f) => fs.readFileSync(f);
const exists = (f) => fs.existsSync(f);
const sources2 = [
  { sourceId: 'pine_logs', failureReason: null, yields: 'log' },
  { sourceId: 'oak_logs', failureReason: null, yields: 'log' },
  { sourceId: 'ore_vein', failureReason: 'level_too_low', yields: 'copper_ore' },
];
const setupWorld = (over = {}) => world({ sources: sources2, items: { crystal: 9, log: 2, copper_ore: 3, hammer: 1 }, otherAgents: ['agent-test-2'], ...over });

// ---------- setup: a conversation over stdin ----------
// steps: [{ wait: RegExp, say: string | (ctx) => string, before: async () => {} }]. Each step waits until
// the output since the last answer matches `wait` and the program has gone quiet at a prompt, then
// answers. After the last step stdin is closed (end of input).
export function converse(dir, steps, { args = ['setup'], extraEnv = {}, envOverride = null, timeoutMs = 60000, quietMs = 150 } = {}) {
  const e = envOverride || libEnv(dir, { extra: extraEnv });
  const child = spawn(process.execPath, ['driver.mjs', ...args], { cwd: dir, env: e, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  let pending = '';
  let i = 0;
  let busy = false;
  let problem = null;
  let timer = null;
  const said = [];
  const finish = () => { try { child.stdin.end(); } catch {} };
  const check = async () => {
    if (busy || i >= steps.length || child.exitCode !== null) return;
    const s = steps[i];
    if (!s.wait.test(pending) || !/(> |\? *|: )$/.test(pending)) return;
    busy = true;
    try {
      if (s.before) await s.before();
      const ans = typeof s.say === 'function' ? s.say({ pending, out }) : s.say;
      said.push(ans);
      pending = '';
      i++;
      child.stdin.write(ans + '\n');
      if (i >= steps.length) finish();
    } catch (err) {
      problem = `step ${i + 1} (${s.wait}): ${err.message}`;
      finish();
    } finally { busy = false; }
  };
  const onData = (d) => { out += d; pending += d; clearTimeout(timer); timer = setTimeout(check, quietMs); };
  child.stdout.on('data', onData);
  child.stderr.on('data', onData);
  child.stdin.on('error', () => {});
  if (steps.length === 0) finish();
  const kill = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
  return new Promise((res) => child.on('close', (code, signal) => {
    clearTimeout(kill); clearTimeout(timer);
    res({ code, signal, out, said, answered: i, problem: problem || (i < steps.length ? `stopped before step ${i + 1} of ${steps.length} (${steps[i].wait})` : null) });
  }));
}

// The number of the option whose words match `re`, in the last numbered menu of the text
// (`all`: anywhere in the whole output so far, last match wins: the job list is printed before "Which job?").
export function numberOf(text, re, { all = false } = {}) {
  const lines = text.split('\n');
  if (all) {
    for (let k = lines.length - 1; k >= 0; k--) {
      const m = lines[k].match(/^\s*(\d+)\)\s+(.*?)\s*$/);
      if (m && re.test(m[2])) return m[1];
    }
    throw new Error(`no option matching ${re} anywhere in the output`);
  }
  let k = lines.length - 1;
  while (k >= 0 && !/^\s*\d+\)\s/.test(lines[k])) k--;
  const menu = [];
  while (k >= 0 && /^\s*\d+\)\s/.test(lines[k])) { menu.unshift(lines[k]); k--; }
  for (const l of menu) {
    const m = l.match(/^\s*(\d+)\)\s+(.*?)\s*$/);
    if (re.test(m[2])) return m[1];
  }
  throw new Error(`no option matching ${re} in the menu: ${short(menu.join(' | '), 400)}`);
}
export const pick = (re, opts) => ({ pending, out }) => numberOf(opts?.all ? out : pending, re, opts);

const S = {
  agentPick: [{ wait: /Step 2 of 7/, say: pick(/^Pick from the agents/) }, { wait: /Agents your token can drive/, say: pick(/^agent-test-1$/) }],
  agentKeep: [{ wait: /Step 2 of 7/, say: pick(/^Keep it/) }],
  oneJob: (id) => [
    { wait: /Step 3 of 7/, say: pick(/^One job/) },
    { wait: /Which job/, say: pick(new RegExp(`^${id}$`), { all: true }) },
    { wait: /spare/i, say: '' },
  ],
  keepJob: [{ wait: /Step 3 of 7/, say: pick(/^Keep what is set/) }],
  keepRest: [
    { wait: /Step 4 of 7/, say: pick(/^Keep the list/) },
    { wait: /Step 5 of 7/, say: pick(/^Keep it/) },
    { wait: /Step 6 of 7/, say: pick(/^Keep it/) },
    { wait: /Step 7 of 7/, say: pick(/^Keep it/) },
  ],
  save: [{ wait: /What will be saved/, say: pick(/^Save/) }],
};
const standard = (job = 'oak_logs', agent = S.agentPick) => [...agent, ...S.oneJob(job), ...S.keepRest, ...S.save];

function newFolder({ w = setupWorld(), config = null } = {}) {
  const dir = mkdir({ w });
  fs.rmSync(path.join(dir, 'driver.json'));
  if (config) fs.writeFileSync(path.join(dir, 'driver.json'), typeof config === 'string' ? config : JSON.stringify(config, null, 2) + '\n');
  return dir;
}
const cfgOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'driver.json'), 'utf8'));
const backupsOf = (dir) => { try { return fs.readdirSync(path.join(dir, 'backups')).filter((n) => n.startsWith('driver.json.')); } catch { return []; } };
function onlySetupCalls(dir, where = 'setup') {
  const calls = callsOf(dir);
  const bad = calls.filter((c) => !SETUP_CMDS.includes(c.cmd));
  assert(bad.length === 0, `${where} ran helper commands other than claimable, progression, inventory: ${brief(bad)}`);
  const w = JSON.parse(fs.readFileSync(path.join(dir, 'world.json'), 'utf8'));
  assert(!w.connected, `${where}: the fake City says the agent is connected`);
  return calls;
}
async function dryRunOk(dir) {
  const r = await run(dir, ['--config', 'driver.json', '--dry-run', '--once'], { test: false });
  assert(r.code === 0, `the saved driver.json is refused by --dry-run --once: exit ${r.code}: ${short(r.out)}`);
  assert(/dry run: /.test(r.out), `no "dry run:" line: ${short(r.out)}`);
  return r;
}
const exampleish = { skillDir: '../midnight-city-direct-control', agentId: 'agent-test-1', mode: 'gather', jobs: [], keep: ['hammer'], food: [], tickSeconds: 37, maxRunHours: 12, logMaxMB: 7, takebackLog: 'takebacks.txt', words: { enabled: false, url: 'http://127.0.0.1:11434/api/chat', model: 'heldout-model', everyMinutes: 45 } };

// ---------- DRV-15: setup ----------
t(['DRV-15'], 'setup in a new folder: menu answers by stdin write a driver.json that --dry-run --once accepts; only claimable/progression read', async () => {
  const dir = newFolder();
  const namesBefore = new Set(fs.readdirSync(dir));
  const r = await converse(dir, standard('oak_logs'));
  assert(!r.problem, `${r.problem}: ${short(r.out)}`);
  assert(r.code === 0, `setup exit ${r.code}, want 0 (saved): ${short(r.out)}`);
  // written whole: no temporary file left beside it (the helper wrap's own files aside)
  const extra = fs.readdirSync(dir).filter((n) => !namesBefore.has(n) && !['driver.json', 'calls.jsonl', 'rules.json.count', 'fake-calls.log', 'backups'].includes(n));
  assert(extra.length === 0, `left in the folder after Save: ${extra.join(', ')}`);
  const c = cfgOf(dir);
  assert(c.agentId === 'agent-test-1', `agentId ${JSON.stringify(c.agentId)}`);
  assert(JSON.stringify(c.jobs) === '["oak_logs"]' && (c.mode ?? 'gather') === 'gather' && !c.schedule, `job not saved as chosen: mode ${c.mode} jobs ${JSON.stringify(c.jobs)} schedule ${JSON.stringify(c.schedule)}`);
  const calls = onlySetupCalls(dir);
  assert(calls.some((x) => x.cmd === 'claimable') && calls.some((x) => x.cmd === 'progression'), `expected claimable and progression reads: ${brief(calls)}`);
  const d = await dryRunOk(dir);
  assert(events(dir, 'would').some((l) => JSON.stringify(l.act).includes('oak_logs')), `dry run would not gather oak_logs: ${short(d.out)}`);
});

t(['DRV-15', 'DRV-22'], 'setup in a new folder, step 5 kept as it is: the new driver.json sells over 100 (setup-and-update.md: "A new driver.json gets over 100")', async () => {
  const dir = newFolder();
  const r = await converse(dir, standard('oak_logs'));
  assert(!r.problem && r.code === 0, `setup: exit ${r.code} ${r.problem || ''}: ${short(r.out)}`);
  const c = cfgOf(dir);
  assert(c.sell && c.sell.over === 100, `sell saved as ${JSON.stringify(c.sell)}, want {"over": 100}`);
  onlySetupCalls(dir);
  await dryRunOk(dir);
});

t(['DRV-15', 'DRV-22'], 'setup step 5: "over a number I choose" with 250 saves "sell": {"over": 250}; "only when the bag is full" saves no sell line; each passes --dry-run --once', async () => {
  const before = JSON.stringify(exampleish, null, 2) + '\n';
  const dir = newFolder({ config: before });
  const head = [...S.agentKeep, ...S.keepJob, { wait: /Step 4 of 7/, say: pick(/^Keep the list/) }];
  const tail = [{ wait: /Step 6 of 7/, say: pick(/^Keep it/) }, { wait: /Step 7 of 7/, say: pick(/^Keep it/) }, ...S.save];
  const r = await converse(dir, [...head, { wait: /Step 5 of 7/, say: pick(/over a number I choose/) }, { wait: /how many/i, say: '250' }, ...tail]);
  assert(!r.problem && r.code === 0, `exit ${r.code} ${r.problem || ''}: ${short(r.out)}`);
  assert(cfgOf(dir).sell && cfgOf(dir).sell.over === 250, `sell saved as ${JSON.stringify(cfgOf(dir).sell)}`);
  onlySetupCalls(dir);
  await dryRunOk(dir);
  fs.renameSync(path.join(dir, 'calls.jsonl'), path.join(dir, 'calls-dry.jsonl'));
  const r2 = await converse(dir, [...head, { wait: /Step 5 of 7/, say: pick(/^Only when the bag is full/) }, ...tail]);
  assert(!r2.problem && r2.code === 0, `exit ${r2.code} ${r2.problem || ''}: ${short(r2.out)}`);
  const sl = cfgOf(dir).sell;
  assert(sl == null || sl.over == null, `"only when the bag is full" saved sell ${JSON.stringify(sl)}`);
  onlySetupCalls(dir);
  await dryRunOk(dir);
});

t(['setup-sell-range'], 'setup-and-update.md step 5: "over a number you choose (2 to 1,000,000)": 1 is not taken (asked again), then 250 is saved', async () => {
  const before = JSON.stringify(exampleish, null, 2) + '\n';
  const dir = newFolder({ config: before });
  const r = await converse(dir, [...S.agentKeep, ...S.keepJob, { wait: /Step 4 of 7/, say: pick(/^Keep the list/) },
    { wait: /Step 5 of 7/, say: pick(/over a number I choose/) }, { wait: /how many/i, say: '1' },
    // asked again: 250; taken (it went on to step 6): quit, nothing saved
    { wait: /how many|Step 6 of 7/i, say: ({ pending }) => (/Step 6 of 7/.test(pending) ? 'q' : '250') },
    { wait: /Step 6 of 7/, say: pick(/^Keep it/) }, { wait: /Step 7 of 7/, say: pick(/^Keep it/) }, ...S.save]);
  const prompt = (r.out.match(/[^\n]*how many[^\n]*/i) || [''])[0].trim();
  assert(r.said[r.said.length - 1] !== 'q' && r.said.includes('250'), `setup took 1 as the sell line and went on to step 6 (setup-and-update.md: 2 to 1,000,000; the prompt says ${JSON.stringify(prompt)})`);
  const sl = cfgOf(dir).sell;
  assert(sl && sl.over === 250, `sell saved as ${JSON.stringify(sl)} (exit ${r.code} ${r.problem || ''})`);
});

t(['DRV-15'], 'setup on the example\'s "jobs": [] says it can switch spots, saves exactly one chosen job, keeps every setting it did not ask about, old file byte for byte in backups/', async () => {
  const before = JSON.stringify(exampleish, null, 2) + '\n';
  const dir = newFolder({ config: before });
  const r = await converse(dir, [...S.agentKeep, ...S.oneJob('pine_logs'), ...S.keepRest, ...S.save]);
  assert(!r.problem, `${r.problem}: ${short(r.out)}`);
  assert(r.code === 0, `exit ${r.code}: ${short(r.out)}`);
  const step3 = r.out.slice(r.out.indexOf('Step 3 of 7'));
  assert(/no job chosen/i.test(step3) && /switch between spots/i.test(step3), `before step 3's choice it does not say "no job chosen ... switch between spots": ${short(step3.slice(0, 900))}`);
  const c = cfgOf(dir);
  assert(Array.isArray(c.jobs) && c.jobs.length === 1 && c.jobs[0] === 'pine_logs', `jobs ${JSON.stringify(c.jobs)}, want ["pine_logs"]`);
  for (const k of ['tickSeconds', 'maxRunHours', 'logMaxMB', 'takebackLog', 'words', 'keep', 'food', 'agentId', 'skillDir']) {
    assert(JSON.stringify(c[k]) === JSON.stringify(exampleish[k]), `${k} changed: ${JSON.stringify(exampleish[k])} -> ${JSON.stringify(c[k])}`);
  }
  const b = backupsOf(dir);
  assert(b.length === 1, `backups/driver.json.<time>: ${JSON.stringify(b)}`);
  assert(read(path.join(dir, 'backups', b[0])).equals(Buffer.from(before)), 'the backup is not the old driver.json byte for byte');
  onlySetupCalls(dir);
  await dryRunOk(dir);
});

t(['DRV-15'], 'setup on the shipped driver.example.json (copied, unread): "jobs": [] becomes one chosen job, the example kept in backups/', async () => {
  const dir = newFolder();
  fs.copyFileSync(path.join(SCRIPTS, 'driver.example.json'), path.join(dir, 'driver.json'));
  const before = read(path.join(dir, 'driver.json'));
  const ex = JSON.parse(before.toString('utf8'));
  assert(Array.isArray(ex.jobs) && ex.jobs.length === 0, `precondition: the docs say the example has "jobs": [], it has ${JSON.stringify(ex.jobs)}`);
  const agentStep = ex.agentId === 'agent-test-1' ? S.agentKeep : S.agentPick;
  const r = await converse(dir, [...agentStep, ...S.oneJob('oak_logs'), ...S.keepRest, ...S.save]);
  assert(!r.problem, `${r.problem}: ${short(r.out)}`);
  assert(r.code === 0, `exit ${r.code}: ${short(r.out)}`);
  assert(/no job chosen/i.test(r.out) && /switch between spots/i.test(r.out), 'does not say what "jobs": [] does');
  const c = cfgOf(dir);
  assert(JSON.stringify(c.jobs) === '["oak_logs"]', `jobs ${JSON.stringify(c.jobs)}`);
  const b = backupsOf(dir);
  assert(b.length === 1 && read(path.join(dir, 'backups', b[0])).equals(before), `backup ${JSON.stringify(b)} is not the example byte for byte`);
  onlySetupCalls(dir);
  await dryRunOk(dir);
});

const BROKEN = '{\n  "agentId": "SECRET-heldout-7Qz",\n  "jobs": [,]\n}\n';
t(['DRV-15'], 'broken driver.json (not JSON), quit at the first question: exit 1, byte-identical, no backup, never prints the text around the break', async () => {
  const dir = newFolder({ config: BROKEN });
  const r = await converse(dir, [{ wait: /can't be read|cannot be read|not valid JSON/i, say: pick(/^Quit/) }]);
  assert(!r.problem, `${r.problem}: ${short(r.out)}`);
  assert(r.code === 1, `exit ${r.code}, want 1: ${short(r.out)}`);
  assert(read(path.join(dir, 'driver.json')).equals(Buffer.from(BROKEN)), 'driver.json changed');
  assert(backupsOf(dir).length === 0, `a backup was made although nothing was saved: ${backupsOf(dir)}`);
  assert(!r.out.includes('SECRET-heldout-7Qz'), 'the output shows text from the broken file');
  onlySetupCalls(dir);
});

t(['DRV-15'], 'broken driver.json, start from the example then quit at the end, and then end of input mid-way: both exit 1, driver.json still the broken bytes', async () => {
  const dir = newFolder({ config: BROKEN });
  const fresh = { wait: /can't be read|cannot be read|not valid JSON/i, say: pick(/^Start from the example/) };
  const a = await converse(dir, [fresh, ...S.agentPick, ...S.oneJob('pine_logs'), ...S.keepRest, { wait: /What will be saved/, say: pick(/^Quit/) }]);
  assert(!a.problem, `${a.problem}: ${short(a.out)}`);
  assert(a.code === 1, `quit at the end: exit ${a.code}: ${short(a.out)}`);
  assert(read(path.join(dir, 'driver.json')).equals(Buffer.from(BROKEN)), 'driver.json changed after a quit');
  const b = await converse(dir, [fresh, ...S.agentPick]);
  assert(b.code === 1, `end of input: exit ${b.code}: ${short(b.out)}`);
  assert(read(path.join(dir, 'driver.json')).equals(Buffer.from(BROKEN)), 'driver.json changed after the input ended');
  assert(backupsOf(dir).length === 0, `backups made although nothing was saved: ${backupsOf(dir)}`);
  assert(!(a.out + b.out).includes('SECRET-heldout-7Qz'), 'the output shows text from the broken file');
  onlySetupCalls(dir);
});

t(['DRV-15'], 'broken driver.json, start from the example and Save: the broken file is kept byte for byte in backups/, the new driver.json passes --dry-run --once', async () => {
  const dir = newFolder({ config: BROKEN });
  const r = await converse(dir, [{ wait: /can't be read|cannot be read|not valid JSON/i, say: pick(/^Start from the example/) }, ...standard('pine_logs')]);
  assert(!r.problem, `${r.problem}: ${short(r.out)}`);
  assert(r.code === 0, `exit ${r.code}: ${short(r.out)}`);
  const b = backupsOf(dir);
  assert(b.length === 1 && read(path.join(dir, 'backups', b[0])).equals(Buffer.from(BROKEN)), `the broken file is not in backups/ byte for byte: ${JSON.stringify(b)}`);
  assert(JSON.stringify(cfgOf(dir).jobs) === '["pine_logs"]', `jobs ${JSON.stringify(cfgOf(dir).jobs)}`);
  assert(!r.out.includes('SECRET-heldout-7Qz'), 'the output shows text from the broken file');
  onlySetupCalls(dir);
  await dryRunOk(dir);
});

t(['setup-broken-where'], 'setup-and-update.md: on a driver.json that is not JSON, setup "says where the file broke" (a line, column or position), never the text around it', async () => {
  const dir = newFolder({ config: BROKEN });
  const r = await converse(dir, [{ wait: /can't be read|cannot be read|not valid JSON/i, say: pick(/^Quit/) }]);
  assert(r.code === 1, `exit ${r.code}`);
  assert(!r.out.includes('SECRET-heldout-7Qz'), 'the output shows text from the broken file');
  const said = r.out.split('\n').find((l) => /can't be read|cannot be read|not valid JSON/i.test(l)) || '';
  assert(/\b(line|column|position|character|byte|offset)\b\s*\d+|\d+:\d+/i.test(said), `the message does not say where the file broke (the break is on line 3): "${said.trim()}"`);
});

t(['DRV-15'], 'end of input after each answer, and q at each question: exit 1, driver.json byte-identical, no backup', async () => {
  const before = JSON.stringify(exampleish, null, 2) + '\n';
  const dir = newFolder({ config: before });
  const flow = [...S.agentPick, ...S.oneJob('oak_logs'), ...S.keepRest, ...S.save];
  const bad = [];
  for (let k = 0; k < flow.length; k++) {
    const eof = await converse(dir, flow.slice(0, k));
    if (eof.code !== 1) bad.push(`input ended after ${k} answers: exit ${eof.code}`);
    if (!read(path.join(dir, 'driver.json')).equals(Buffer.from(before))) { bad.push(`input ended after ${k} answers: driver.json changed`); break; }
    if (flow[k].wait.source === 'spare') continue; // the spare question takes a number or Enter
    const q = await converse(dir, [...flow.slice(0, k), { wait: flow[k].wait, say: 'q' }]);
    if (q.problem) bad.push(`q at answer ${k + 1}: ${q.problem}`);
    if (q.code !== 1) bad.push(`q at answer ${k + 1}: exit ${q.code}`);
    if (!read(path.join(dir, 'driver.json')).equals(Buffer.from(before))) { bad.push(`q at answer ${k + 1}: driver.json changed`); break; }
  }
  const qs = await converse(dir, [...flow.slice(0, 4), { wait: /spare/i, say: 'q' }]);
  if (qs.code !== 1 || !read(path.join(dir, 'driver.json')).equals(Buffer.from(before))) bad.push(`q at the spare question: exit ${qs.code}`);
  assert(bad.length === 0, bad.join('; '));
  assert(backupsOf(dir).length === 0, `backups made although nothing was saved: ${backupsOf(dir)}`);
  onlySetupCalls(dir);
});

t(['DRV-15'], 'five answers in a row not on the list: exit 1 and nothing saved, even with a full Save sequence after them', async () => {
  const before = JSON.stringify(exampleish, null, 2) + '\n';
  const dir = newFolder({ config: before });
  const rest = [...S.agentKeep, ...S.oneJob('pine_logs'), ...S.keepRest, ...S.save];
  const bad5 = Array.from({ length: 5 }, () => ({ wait: /Step 2 of 7|not on the list|again|choose|number/i, say: '97' }));
  const r = await converse(dir, [...bad5, ...rest]);
  assert(r.code === 1, `exit ${r.code}, want 1: ${short(r.out)}`);
  assert(read(path.join(dir, 'driver.json')).equals(Buffer.from(before)), 'driver.json changed');
  assert(backupsOf(dir).length === 0, 'a backup was made');
});

t(['DRV-15'], 'driver.json changed by someone else while setup was open: Save writes nothing, exit 1, the other edit stays', async () => {
  const before = JSON.stringify(exampleish, null, 2) + '\n';
  const dir = newFolder({ config: before });
  const theirs = JSON.stringify({ ...exampleish, jobs: ['ore_vein'], tickSeconds: 90 }, null, 2) + '\n';
  const steps = [...S.agentKeep, ...S.oneJob('oak_logs'), ...S.keepRest, { wait: /What will be saved/, before: async () => fs.writeFileSync(path.join(dir, 'driver.json'), theirs), say: pick(/^Save/) }];
  const r = await converse(dir, steps);
  assert(r.code === 1, `exit ${r.code}, want 1: ${short(r.out)}`);
  assert(read(path.join(dir, 'driver.json')).toString() === theirs, `driver.json is not the other edit: ${short(read(path.join(dir, 'driver.json')).toString())}`);
  onlySetupCalls(dir);
});

t(['DRV-15'], 'a schedule of two blocks (picked by number) and a keep item picked from the bag: only claimable/progression/inventory run, no top-level jobs, the saved file passes --dry-run --once', async () => {
  const dir = newFolder({ config: JSON.stringify({ ...exampleish, keep: [] }, null, 2) + '\n' });
  const r = await converse(dir, [...S.agentKeep,
    { wait: /Step 3 of 7/, say: pick(/schedule/i) },
    { wait: /Block 1: which job/, say: pick(/^pine_logs$/, { all: true }) },
    { wait: /How many minutes/, say: '30' },
    { wait: /Add another block/, say: pick(/^Add another block/) },
    { wait: /Block 2: which job/, say: pick(/^oak_logs$/, { all: true }) },
    { wait: /How many minutes/, say: '20' },
    { wait: /Add another block/, say: pick(/^Done/) },
    { wait: /Step 4 of 7/, say: pick(/^Add items/) },
    { wait: /Numbers or item ids/, say: pick(/^copper_ore$/) },
    { wait: /Step 5 of 7/, say: pick(/^Keep it/) },
    { wait: /Step 6 of 7/, say: pick(/^Keep it/) },
    { wait: /Step 7 of 7/, say: pick(/^Keep it/) },
    ...S.save]);
  assert(!r.problem, `${r.problem}: ${short(r.out, 900)}`);
  assert(r.code === 0, `exit ${r.code}: ${short(r.out, 900)}`);
  const c = cfgOf(dir);
  const sch = (c.schedule || []).map((b) => `${b.mode ?? 'gather'}:${(b.jobs || []).join('+')}:${b.minutes}`);
  assert(JSON.stringify(sch) === '["gather:pine_logs:30","gather:oak_logs:20"]', `schedule saved as ${JSON.stringify(c.schedule)}`);
  assert(JSON.stringify(c.keep) === '["copper_ore"]', `keep ${JSON.stringify(c.keep)}`);
  assert(!('jobs' in c), `a schedule saved with a top-level "jobs" (setup-and-update.md "Going back": it has none): ${JSON.stringify(c.jobs)}`);
  const calls = onlySetupCalls(dir);
  assert(calls.some((x) => x.cmd === 'inventory'), `no inventory read when adding from the bag: ${brief(calls)}`);
  await dryRunOk(dir);
});

t(['DRV-15'], 'a bad setting setup did not ask about (tickSeconds "60"): named; quit leaves the file as it was; "back to its default" saves a file the driver accepts and keeps the rest', async () => {
  const bad = JSON.stringify({ ...exampleish, tickSeconds: '60' }, null, 2) + '\n';
  const dir = newFolder({ config: bad });
  const flow = [...S.agentKeep, ...S.keepJob, ...S.keepRest];
  const q = await converse(dir, [...flow, { wait: /tickSeconds/, say: pick(/^Quit/) }]);
  assert(!q.problem, `${q.problem}: ${short(q.out)}`);
  assert(q.code === 1, `quit: exit ${q.code}`);
  assert(read(path.join(dir, 'driver.json')).toString() === bad, 'driver.json changed after quitting');
  const r = await converse(dir, [...flow, { wait: /tickSeconds/, say: pick(/default/i) }, ...S.save]);
  assert(!r.problem, `${r.problem}: ${short(r.out)}`);
  assert(r.code === 0, `exit ${r.code}: ${short(r.out)}`);
  const c = cfgOf(dir);
  // "set it back to its default": the default written out, or the setting left out (the driver then uses its default)
  assert(c.tickSeconds === undefined || (typeof c.tickSeconds === 'number' && c.tickSeconds >= 5 && c.tickSeconds <= 3600), `tickSeconds ${JSON.stringify(c.tickSeconds)}`);
  for (const k of ['logMaxMB', 'takebackLog', 'words', 'maxRunHours']) assert(JSON.stringify(c[k]) === JSON.stringify(exampleish[k]), `${k} changed`);
  const b = backupsOf(dir);
  assert(b.length === 1 && read(path.join(dir, 'backups', b[0])).toString() === bad, 'the old file is not in backups/');
  onlySetupCalls(dir);
  await dryRunOk(dir);
});

t(['DRV-15'], 'the City will not show the agent (404 on progression): setup still never connects, offers the sources from the driver\'s last live read (status.json), and saves', async () => {
  const dir = newFolder({ config: JSON.stringify({ ...exampleish, skillDir: undefined, tickSeconds: 5 }, null, 2) + '\n' });
  // one live tick first, so a driver has read progression and written status.json
  const live = await run(dir, ['--config', 'driver.json', '--once'], { test: false });
  assert(live.code === 0, `precondition: a live --once failed: exit ${live.code}: ${short(live.out)}`);
  assert(exists(path.join(dir, 'status.json')), 'precondition: no status.json after a live --once');
  fs.renameSync(path.join(dir, 'calls.jsonl'), path.join(dir, 'calls-live.jsonl'));
  fs.writeFileSync(path.join(dir, 'rules.json'), JSON.stringify({ fail: { progression: { times: null, stderr: '404 ' } } }));
  const r = await converse(dir, [...S.agentKeep, ...S.oneJob('oak_logs'), ...S.keepRest, ...S.save]);
  assert(!r.problem, `${r.problem}: ${short(r.out, 900)}`);
  assert(r.code === 0, `exit ${r.code}: ${short(r.out)}`);
  assert(/last read|last live read/i.test(r.out), `does not say the list is from the driver's last read: ${short(r.out, 900)}`);
  assert(JSON.stringify(cfgOf(dir).jobs) === '["oak_logs"]', `jobs ${JSON.stringify(cfgOf(dir).jobs)}`);
  onlySetupCalls(dir, 'setup after a 404');
});

t(['DRV-15'], 'step 1 with no MCITY_HELPER: a quoted path to the City\'s SKILL.md (a folder name with a space) is saved as the skill folder, with /, no quotes; the dry run then uses it', async () => {
  const dir = newFolder({ config: JSON.stringify({ ...exampleish, skillDir: '/nowhere/midnight-city-direct-control' }, null, 2) + '\n' });
  const skill = path.join(fs.realpathSync(dir), 'City Skills', 'midnight-city-direct-control');
  fs.mkdirSync(path.join(skill, 'scripts'), { recursive: true });
  fs.writeFileSync(path.join(skill, 'SKILL.md'), F.skillMd('2026-12-04T15:18:53Z'));
  // the City's helper here forwards to the held-out wrap (which logs and forwards to the fake City)
  fs.writeFileSync(path.join(skill, 'scripts', 'mcity-control.mjs'), `import { spawnSync } from 'node:child_process';\nconst r = spawnSync(process.execPath, [${JSON.stringify(WRAP)}, ...process.argv.slice(2)], { stdio: 'inherit' });\nprocess.exit(r.status ?? 1);\n`);
  const e = libEnv(dir);
  delete e.MCITY_HELPER; delete e.MCITY_SKILL_DIR;
  const r = await converse(dir, [
    { wait: /Step 1 of 7[\s\S]*Paste the full path/, say: `"${path.join(skill, 'SKILL.md')}"` },
    ...S.agentKeep, ...S.keepJob, ...S.keepRest, ...S.save,
  ], { envOverride: e });
  assert(!r.problem, `${r.problem}: ${short(r.out, 900)}`);
  assert(r.code === 0, `exit ${r.code}: ${short(r.out, 900)}`);
  const c = cfgOf(dir);
  assert(c.skillDir === skill.split(path.sep).join('/'), `skillDir saved as ${JSON.stringify(c.skillDir)}, want ${JSON.stringify(skill)}`);
  onlySetupCalls(dir);
  const d = await new Promise((res) => {
    const ch = spawn(process.execPath, ['driver.mjs', '--config', 'driver.json', '--dry-run', '--once'], { cwd: dir, env: e });
    let out = ''; ch.stdout.on('data', (x) => (out += x)); ch.stderr.on('data', (x) => (out += x));
    ch.on('close', (code) => res({ code, out }));
  });
  assert(d.code === 0, `dry run with the saved skillDir: exit ${d.code}: ${short(d.out)}`);
  assert(callsOf(dir).some((x) => x.cmd === 'context'), 'the dry run did not reach the helper in the saved skillDir');
});

// ---------- DRV-16 / DRV-17: update ----------
const OWNED = ['driver.json', 'log.jsonl', 'log.jsonl.1', 'status.json', 'PAUSE', 'RELEASED', 'journal.md'];
const NEW_CITY = '2026-12-09T01:02:03Z';
const OLD_CITY = '2026-12-04T15:18:53Z';

// A driver folder whose log.jsonl and status.json come from a real live --once against the fake City
// (so status.json is the driver's own, naming a process that has ended), plus PAUSE, RELEASED, journal.md.
async function updFolder(opts = {}) {
  const f = F.updateFolder({ ...opts, owned: false });
  fs.writeFileSync(path.join(f.dir, 'world.json'), JSON.stringify(world(), null, 2));
  fs.writeFileSync(path.join(f.dir, 'rules.json'), '{}');
  const live = await run(f.dir, ['--config', 'driver.json', '--once'], { test: false });
  assert(live.code === 0 && exists(path.join(f.dir, 'status.json')), `precondition: a live --once to make status.json failed: exit ${live.code}: ${short(live.out)}`);
  fs.writeFileSync(path.join(f.dir, 'log.jsonl.1'), '{"t":"2026-12-08T00:00:00.000Z","event":"start"}\n');
  fs.writeFileSync(path.join(f.dir, 'PAUSE'), JSON.stringify({ by: 'owner', at: '2026-12-08T00:00:00.000Z', until: '2026-12-08T00:30:00.000Z' }) + '\n');
  fs.writeFileSync(path.join(f.dir, 'RELEASED'), JSON.stringify({ released: true, for: '2026-12-08T00:00:00.000Z' }) + '\n');
  fs.writeFileSync(path.join(f.dir, 'journal.md'), '- an old journal line\n');
  return f;
}
function updEnv(srvEnv, extra = {}) {
  const e = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^MCITY_|^FAKE_CITY|^CITY_STARTER|^WRAP_/.test(k)) e[k] = v;
  return { ...e, CITY_STARTER_TEST: '1', ...srvEnv, ...extra };
}
function upd(f, args, srvEnv, { cwd = f.dir, script = 'driver.mjs', extra = {} } = {}) {
  return new Promise((res) => {
    const c = spawn(process.execPath, [script, 'update', ...args], { cwd, env: updEnv(srvEnv, extra), stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    c.stdout.on('data', (d) => (out += d)); c.stderr.on('data', (d) => (out += d));
    const k = setTimeout(() => c.kill('SIGKILL'), 90000);
    c.on('close', (code) => { clearTimeout(k); res({ code, out }); });
  });
}
const snap = (f) => F.tree(f.root, { skip: ['helper-ran.log'] });
function noConnect(f) {
  const ran = readJsonl(path.join(f.root, 'helper-ran.log'));
  const bad = ran.filter((x) => x.args.some((a) => ['connect', 'disconnect', 'eat', 'trade', 'gather', 'work', 'stop-work', 'move', 'run'].includes(a)));
  assert(bad.length === 0, `update ran the City's helper with an action: ${JSON.stringify(bad)}`);
}
function sameOwned(f, before, label) {
  const now = snap(f);
  const bad = [];
  for (const n of OWNED) if (before[`my-driver/${n}`] !== now[`my-driver/${n}`]) bad.push(n);
  if (before['skills/midnight-city-direct-control/.env'] !== now['skills/midnight-city-direct-control/.env']) bad.push("the City skill's .env");
  assert(bad.length === 0, `${label}: changed ${bad.join(', ')}`);
}
const backupDirs = (f) => { try { return fs.readdirSync(path.join(f.dir, 'backups')).filter((n) => fs.statSync(path.join(f.dir, 'backups', n)).isDirectory()); } catch { return []; } };
function release(over = {}) {
  const files = { ...F.newerStarter(), 'CHANGELOG.md': Buffer.from(F.changelog()), ...(over.files || {}) };
  return { tag: 'v0.16.0', files, zip: F.cityZip(F.cityFiles(NEW_CITY)), ...over, files };
}
const SHIPPED = (n) => read(path.join(SCRIPTS, n));

t(['DRV-16'], 'update --check with a newer City skill and a newer starter: says both, prints the CHANGELOG lead, changes no file anywhere', async () => {
  const f = await updFolder();
  const srv = await F.serve(release());
  try {
    const before = snap(f);
    const r = await upd(f, ['--check'], srv.env);
    assert(r.code === 0, `exit ${r.code}: ${short(r.out)}`);
    assert(r.out.includes(NEW_CITY) && r.out.includes(F.NEXT_VERSION), `does not name the newer City skill and starter: ${short(r.out)}`);
    assert(r.out.includes(F.CHANGELOG_LEAD), `does not print the CHANGELOG lead of ${F.NEXT_VERSION}: ${short(r.out)}`);
    const d = F.treeDiff(before, snap(f));
    assert(d.length === 0, `--check changed files: ${d.join(', ')}`);
    noConnect(f);
  } finally { await srv.close(); }
});

t(['DRV-16'], 'update installs the newer City skill and starter: owned files and .env byte-identical, old files in backups/, new bytes as published, --version says the new version (' + F.NEXT_VERSION + ')', async () => {
  const f = await updFolder();
  const rel = release();
  const srv = await F.serve(rel);
  try {
    const before = snap(f);
    const oldDrv = read(path.join(f.dir, 'driver.mjs'));
    const oldPause = read(path.join(f.dir, 'pause.mjs'));
    const oldSkill = read(path.join(f.city, 'SKILL.md'));
    const oldHelper = read(path.join(f.city, 'scripts', 'mcity-control.mjs'));
    const r = await upd(f, [], srv.env);
    assert(r.code === 0, `exit ${r.code}: ${short(r.out)}`);
    sameOwned(f, before, 'update');
    assert(read(path.join(f.dir, 'driver.mjs')).equals(rel.files['driver.mjs']), 'driver.mjs is not the published bytes');
    assert(read(path.join(f.dir, 'pause.mjs')).equals(rel.files['pause.mjs']), 'pause.mjs is not the published bytes');
    assert(!exists(path.join(f.dir, 'race-kit.mjs')), 'race-kit.mjs was added to a folder that did not have it');
    const v = await run(f.dir, ['--version'], { test: false });
    assert(v.out.includes(F.NEXT_VERSION), `new driver --version (want ${F.NEXT_VERSION}): ${short(v.out)}`);
    const files = F.cityFiles(NEW_CITY);
    for (const [n, body] of Object.entries(files)) assert(read(path.join(f.city, n)).equals(Buffer.from(body)), `City skill ${n} is not the downloaded bytes`);
    assert(read(path.join(f.city, 'my-notes.txt')).toString() === 'the owner wrote this\n', 'the owner\'s own file in the City skill folder was not carried across');
    assert(!exists(path.join(f.city, 'references', 'gone.md')), 'a file the new skill no longer has is still there');
    const left = fs.readdirSync(path.dirname(f.city)).filter((n) => n !== 'midnight-city-direct-control');
    assert(left.length === 0, `left next to the City skill folder: ${left.join(', ')}`);
    const b = backupDirs(f);
    assert(b.length === 1, `backups/<time>/: ${JSON.stringify(b)}`);
    const bd = path.join(f.dir, 'backups', b[0]);
    assert(read(path.join(bd, 'starter', 'driver.mjs')).equals(oldDrv) && read(path.join(bd, 'starter', 'pause.mjs')).equals(oldPause), 'backups/<time>/starter/ does not hold the old driver.mjs and pause.mjs');
    assert(read(path.join(bd, 'city-skill', 'SKILL.md')).equals(oldSkill) && read(path.join(bd, 'city-skill', 'scripts', 'mcity-control.mjs')).equals(oldHelper), 'backups/<time>/city-skill/ does not hold the old City files');
    const envs = Object.keys(F.tree(path.join(f.dir, 'backups'))).filter((k) => /(^|\/)\.env$/.test(k));
    assert(envs.length === 0, `.env copied into backups: ${envs.join(', ')}`);
    assert(exists(path.join(bd, 'update.json')), 'no backups/<time>/update.json');
    noConnect(f);
  } finally { await srv.close(); }
});

t(['DRV-16'], 'update replaces race-kit.mjs when the folder has it (the race starters), old one in backups/', async () => {
  const f = await updFolder({ raceKit: true });
  const rel = release();
  const srv = await F.serve(rel);
  try {
    const before = snap(f);
    const r = await upd(f, [], srv.env);
    assert(r.code === 0, `exit ${r.code}: ${short(r.out)}`);
    assert(read(path.join(f.dir, 'race-kit.mjs')).equals(rel.files['race-kit.mjs']), 'race-kit.mjs not replaced with the published bytes');
    const b = backupDirs(f);
    assert(b.length === 1 && read(path.join(f.dir, 'backups', b[0], 'starter', 'race-kit.mjs')).equals(SHIPPED('race-kit.mjs')), 'old race-kit.mjs not in backups/<time>/starter/');
    sameOwned(f, before, 'update');
  } finally { await srv.close(); }
});

t(['DRV-16'], 'offline (every address a 127.0.0.1 port nothing listens on): update and --check exit 1 and change nothing', async () => {
  const f = await updFolder();
  const port = await F.deadPort();
  const dead = `http://127.0.0.1:${port}`;
  const env = { CITY_STARTER_UPDATE_API: `${dead}/api`, CITY_STARTER_UPDATE_RAW: `${dead}/raw`, CITY_STARTER_UPDATE_CITY_ZIP: `${dead}/city.zip` };
  const before = snap(f);
  const r = await upd(f, [], env);
  assert(r.code === 1, `update offline: exit ${r.code}, want 1: ${short(r.out)}`);
  let d = F.treeDiff(before, snap(f));
  assert(d.length === 0, `update offline changed: ${d.join(', ')}`);
  const c = await upd(f, ['--check'], env);
  assert(c.code === 1, `--check offline: exit ${c.code}, want 1: ${short(c.out)}`);
  d = F.treeDiff(before, snap(f));
  assert(d.length === 0, `--check offline changed: ${d.join(', ')}`);
  noConnect(f);
});

t(['DRV-16'], 'a starter download that fails its check (driver.mjs bytes differ from the git id the API gives): nothing in the starter changes, exit 1', async () => {
  const f = await updFolder();
  const rel = release({ zip: F.cityZip(F.cityFiles(OLD_CITY)) }); // City already current: only the starter is at stake
  const good = rel.files['driver.mjs'];
  const bad = Buffer.from(good); bad[bad.length - 2] ^= 0x01;
  rel.raw = { 'driver.mjs': bad };
  const srv = await F.serve(rel);
  try {
    const before = snap(f);
    const r = await upd(f, [], srv.env);
    assert(r.code === 1, `exit ${r.code}, want 1: ${short(r.out)}`);
    const d = F.treeDiff(before, snap(f));
    assert(d.length === 0, `changed: ${d.join(', ')}`);
  } finally { await srv.close(); }
});

t(['DRV-16'], 'only pause.mjs fails its check (driver.mjs is right): driver.mjs is not replaced either, exit 1, nothing changed', async () => {
  const f = await updFolder();
  const rel = release({ zip: F.cityZip(F.cityFiles(OLD_CITY)) });
  const bad = Buffer.concat([rel.files['pause.mjs'], Buffer.from('// tampered\n')]);
  rel.raw = { 'pause.mjs': bad };
  const srv = await F.serve(rel);
  try {
    const before = snap(f);
    const r = await upd(f, [], srv.env);
    assert(r.code === 1, `exit ${r.code}, want 1: ${short(r.out)}`);
    const d = F.treeDiff(before, snap(f));
    assert(d.length === 0, `changed: ${d.join(', ')}`);
  } finally { await srv.close(); }
});

// City zips that must be refused (references/setup-and-update.md "What verified means"). The starter
// served is the shipped one (not newer), so only the City part is at stake.
const P = F.CITY + '/';
const badZips = {
  'a wrong CRC-32 on the helper': () => F.makeZip([{ name: P + 'SKILL.md', data: F.skillMd(NEW_CITY), method: 'deflate' }, { name: P + 'scripts/mcity-control.mjs', data: F.HELPER_NEW, crc: 0x12345678 }]),
  'a .env inside the download': () => F.cityZip(F.cityFiles(NEW_CITY, { '.env': ['MCITY', 'OBSERVER', 'URL'].join('_') + '=http://127.0.0.1:9/from-the-zip\n' })),
  'a name with ..': () => F.cityZip(F.cityFiles(NEW_CITY), [{ name: P + '../escaped.txt', data: 'out\n' }]),
  'a file outside midnight-city-direct-control/': () => F.cityZip(F.cityFiles(NEW_CITY), [{ name: 'other-folder/x.txt', data: 'x\n' }]),
  'an absolute name': () => F.cityZip(F.cityFiles(NEW_CITY), [{ name: '/tmp/heldout-abs.txt', data: 'x\n' }]),
  'a symbolic link': () => F.cityZip(F.cityFiles(NEW_CITY), [{ name: P + 'scripts/link.mjs', data: '../../../../etc/hosts', mode: 0o120777 }]),
  'SKILL.md naming another skill': () => F.cityZip(F.cityFiles(NEW_CITY, { 'SKILL.md': F.skillMd(NEW_CITY, 'some-other-skill') })),
  'SKILL.md with no version': () => F.cityZip(F.cityFiles(NEW_CITY, { 'SKILL.md': '---\nname: midnight-city-direct-control\ndescription: x\n---\n# no version\n' })),
  'no scripts/mcity-control.mjs': () => F.cityZip(F.cityFiles(NEW_CITY, { 'scripts/mcity-control.mjs': null })),
  'a helper that fails node --check': () => F.cityZip(F.cityFiles(NEW_CITY, { 'scripts/mcity-control.mjs': 'export const = ;\n' })),
  'a cut-off zip': () => { const z = F.cityZip(F.cityFiles(NEW_CITY)); return z.subarray(0, z.length - 40); },
  'a stored file whose size is wrong': () => {
    const z = F.makeZip([{ name: P + 'SKILL.md', data: F.skillMd(NEW_CITY) }, { name: P + 'scripts/mcity-control.mjs', data: F.HELPER_NEW }]);
    // the central directory's uncompressed size of the second entry, one byte too big
    const cd = z.readUInt32LE(z.length - 6);
    const first = 46 + (P + 'SKILL.md').length;
    z.writeUInt32LE(z.readUInt32LE(cd + first + 24) + 1, cd + first + 24);
    return z;
  },
};
t(['DRV-16'], `a City download that fails a check changes nothing in the City skill and exits 1 (${Object.keys(badZips).length} kinds)`, async () => {
  const bad = [];
  for (const [label, mk] of Object.entries(badZips)) {
    const f = F.updateFolder({ cityVersion: OLD_CITY });
    const srv = await F.serve({ tag: 'v0.16.0', files: { ...F.sameStarter(), 'CHANGELOG.md': Buffer.from(F.changelog(F.SHIPPED_VERSION)) }, zip: mk() });
    try {
      const before = snap(f);
      const r = await upd(f, [], srv.env);
      const d = F.treeDiff(before, snap(f));
      if (r.code !== 1) bad.push(`${label}: exit ${r.code} (${short(r.out, 200)})`);
      if (d.length) bad.push(`${label}: changed ${d.join(', ')}`);
      if (exists('/tmp/heldout-abs.txt')) bad.push(`${label}: wrote /tmp/heldout-abs.txt`);
      if (exists(path.join(f.root, 'skills', 'escaped.txt'))) bad.push(`${label}: wrote outside the skill folder`);
    } finally { await srv.close(); fs.rmSync(f.root, { recursive: true, force: true }); }
  }
  assert(bad.length === 0, bad.join('; '));
});

t(['DRV-16'], 'nothing newer anywhere: update exits 0 and changes no file', async () => {
  const f = await updFolder();
  const srv = await F.serve({ tag: 'v0.16.0', files: { ...F.sameStarter(), 'CHANGELOG.md': Buffer.from(F.changelog(F.SHIPPED_VERSION)) }, zip: F.cityZip(F.cityFiles(OLD_CITY)) });
  try {
    const before = snap(f);
    const r = await upd(f, [], srv.env);
    assert(r.code === 0, `exit ${r.code}, want 0 (nothing to do): ${short(r.out)}`);
    const d = F.treeDiff(before, snap(f));
    assert(d.length === 0, `changed: ${d.join(', ')}`);
  } finally { await srv.close(); }
});

t(['DRV-16'], 'update refuses while a driver runs from the folder (exit 1, nothing installed); --check still works and changes nothing', async () => {
  const f = await updFolder();
  const srv = await F.serve(release());
  // the running driver talks to the fake City through the held-out wrap; update gets no MCITY_* at all
  const cfg = JSON.parse(fs.readFileSync(path.join(f.dir, 'driver.json'), 'utf8'));
  fs.writeFileSync(path.join(f.dir, 'driver.json'), JSON.stringify({ ...cfg, tickSeconds: 5 }, null, 2) + '\n');
  const st = path.join(f.dir, 'status.json');
  const m0 = fs.statSync(st).mtimeMs;
  const c0 = callsOf(f.dir).filter((c) => c.cmd === 'connect').length;
  const p = start(f.dir, ['--config', 'driver.json', '--ticks', '100'], { test: false });
  try {
    await waitFor(() => { try { return fs.statSync(st).mtimeMs > m0 && callsOf(f.dir).filter((c) => c.cmd === 'connect').length > c0; } catch { return false; } }, 20000, 'the running driver to connect and write status.json');
    const skip = (k) => /^my-driver\/(log\.jsonl|status\.json|calls\.jsonl|rules\.json|world\.json|fake-calls\.log|RELEASED|\.)/.test(k);
    const keep = (tr) => Object.fromEntries(Object.entries(tr).filter(([k]) => !skip(k)));
    const before = keep(snap(f));
    const r = await upd(f, [], srv.env);
    assert(r.code === 1, `update while a driver runs: exit ${r.code}, want 1: ${short(r.out)}`);
    let d = F.treeDiff(before, keep(snap(f)));
    assert(d.length === 0, `update while a driver runs changed: ${d.join(', ')}`);
    const c = await upd(f, ['--check'], srv.env);
    assert(c.code === 0, `--check while a driver runs: exit ${c.code}, want 0: ${short(c.out)}`);
    d = F.treeDiff(before, keep(snap(f)));
    assert(d.length === 0, `--check changed: ${d.join(', ')}`);
  } finally {
    p.child.kill('SIGINT');
    await p.done;
    await srv.close();
  }
});

t(['DRV-16'], 'the driver.mjs run is inside a git copy of halfhand-skills (skills/city-driver-starter/scripts with .git above): the starter part is refused, exit 1, the starter files unchanged', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'drv-heldout-git-')));
  const repo = path.join(root, 'halfhand-skills');
  const sd = path.join(repo, 'skills', 'city-driver-starter', 'scripts');
  fs.mkdirSync(sd, { recursive: true });
  fs.mkdirSync(path.join(repo, '.git'));
  fs.writeFileSync(path.join(repo, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  for (const n of ['driver.mjs', 'pause.mjs', 'race-kit.mjs']) fs.copyFileSync(path.join(SCRIPTS, n), path.join(sd, n));
  const city = F.installCity(path.join(root, 'skills'), OLD_CITY);
  fs.writeFileSync(path.join(sd, 'driver.json'), JSON.stringify({ skillDir: city, agentId: 'agent-test-1', mode: 'gather', jobs: [], keep: [], food: [] }, null, 2));
  const srv = await F.serve(release());
  try {
    const before = F.tree(root, { skip: ['helper-ran.log'] });
    const r = await upd({ dir: sd }, [], srv.env);
    assert(r.code === 1, `exit ${r.code}, want 1: ${short(r.out)}`);
    const d = F.treeDiff(before, F.tree(root, { skip: ['helper-ran.log'] }));
    // The docs refuse the starter part here; whether the City part may still go through is not said
    // (exit code 1 = "a part ... was refused, and nothing in that part was changed"), so only the
    // starter's own files are checked. See README "What these tests cannot show".
    const starter = d.filter((x) => /scripts\/(driver|pause|race-kit)\.mjs$/.test(x));
    assert(starter.length === 0, `starter files changed in the git copy: ${starter.join(', ')}`);
  } finally { await srv.close(); }
});

async function updated(opts) {
  const f = await updFolder(opts);
  const rel = release();
  const srv = await F.serve(rel);
  const orig = { drv: read(path.join(f.dir, 'driver.mjs')), pause: read(path.join(f.dir, 'pause.mjs')) };
  try {
    const r = await upd(f, [], srv.env);
    assert(r.code === 0 && read(path.join(f.dir, 'driver.mjs')).equals(rel.files['driver.mjs']), `precondition: the update did not install: exit ${r.code}: ${short(r.out)}`);
  } finally { await srv.close(); }
  return { f, rel, orig };
}

t(['DRV-17'], 'update --undo puts back the old driver.mjs and pause.mjs byte for byte, leaves the City skill and the owner\'s files; a second --undo changes nothing', async () => {
  const { f, orig } = await updated();
  const before = snap(f);
  const r = await upd(f, ['--undo'], {});
  assert(r.code === 0, `--undo exit ${r.code}: ${short(r.out)}`);
  assert(read(path.join(f.dir, 'driver.mjs')).equals(orig.drv) && read(path.join(f.dir, 'pause.mjs')).equals(orig.pause), 'the old starter files are not back byte for byte');
  assert(read(path.join(f.city, 'SKILL.md')).toString().includes(NEW_CITY), '--undo changed the City skill');
  sameOwned(f, before, '--undo');
  const after1 = snap(f);
  const r2 = await upd(f, ['--undo'], {});
  const d = F.treeDiff(after1, snap(f));
  assert(d.length === 0, `a second --undo (nothing further back) changed: ${d.join(', ')} (exit ${r2.code})`);
});

t(['DRV-17'], 'update --undo refuses when pause.mjs was changed after the update: exit 1, nothing changed', async () => {
  const { f } = await updated();
  fs.appendFileSync(path.join(f.dir, 'pause.mjs'), '// the owner edited this after the update\n');
  const before = snap(f);
  const r = await upd(f, ['--undo'], {});
  assert(r.code === 1, `exit ${r.code}, want 1: ${short(r.out)}`);
  const d = F.treeDiff(before, snap(f));
  assert(d.length === 0, `changed: ${d.join(', ')}`);
});

t(['DRV-17'], 'update --undo refuses when driver.mjs was changed after the update: exit 1, nothing changed', async () => {
  const { f } = await updated();
  fs.appendFileSync(path.join(f.dir, 'driver.mjs'), '\n// the owner edited this after the update\n');
  const before = snap(f);
  const r = await upd(f, ['--undo'], {});
  assert(r.code === 1, `exit ${r.code}, want 1: ${short(r.out)}`);
  const d = F.treeDiff(before, snap(f));
  assert(d.length === 0, `changed: ${d.join(', ')}`);
});

t(['DRV-17'], 'update --undo in a copy of the folder (the update was for a driver.mjs in another folder): refused, exit 1, nothing changed in either', async () => {
  const { f } = await updated();
  const copy = path.join(f.root, 'copy-of-driver');
  fs.cpSync(f.dir, copy, { recursive: true });
  const before = snap(f);
  const r = await upd({ dir: copy }, ['--undo'], {});
  assert(r.code === 1, `exit ${r.code}, want 1: ${short(r.out)}`);
  const d = F.treeDiff(before, snap(f));
  assert(d.length === 0, `changed: ${d.join(', ')}`);
});

t(['DRV-16'], 'the driver\'s folder is inside the City\'s skill folder ("skillDir": ".."): update refuses, exit 1, nothing changed anywhere', async () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'drv-heldout-inside-')));
  const city = F.installCity(path.join(root, 'skills'), OLD_CITY);
  const dir = path.join(city, 'my-driver');
  fs.mkdirSync(dir);
  for (const n of ['driver.mjs', 'pause.mjs']) fs.copyFileSync(path.join(SCRIPTS, n), path.join(dir, n));
  fs.writeFileSync(path.join(dir, 'driver.json'), JSON.stringify({ skillDir: '..', agentId: 'agent-test-1', mode: 'gather', jobs: ['pine_logs'], keep: [], food: [] }, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'log.jsonl'), '{"t":"2026-12-09T00:00:00.000Z","event":"stop"}\n');
  const srv = await F.serve(release());
  try {
    const before = F.tree(root, { skip: ['helper-ran.log'] });
    const r = await upd({ dir }, [], srv.env);
    assert(r.code === 1, `exit ${r.code}, want 1: ${short(r.out)}`);
    const d = F.treeDiff(before, F.tree(root, { skip: ['helper-ran.log'] }));
    assert(d.length === 0, `changed: ${d.join(', ')}`);
  } finally { await srv.close(); }
});

// A race runner beside the driver: the real pig-chase-starter chase.mjs, copied unread.
const CHASE = path.join(SCRIPTS, '..', '..', 'pig-chase-starter', 'scripts', 'chase.mjs');
function newerAs(to) {
  const s = F.newerStarter(to);
  return { ...s, 'CHANGELOG.md': Buffer.from(F.changelog(to)) };
}
t(['DRV-16'], 'a chase.mjs beside the driver (PIG-09: pig-chase-starter takes 0.3.x, 0.4.x, 0.5.x or 0.6.x): a 0.7.0 starter is not installed (starter files unchanged, exit 1) while the City part still goes ahead; 0.6.1 installs', async () => {
  assert(exists(CHASE), `precondition: no pig-chase-starter chase.mjs at ${CHASE}`);
  const f = await updFolder({ raceKit: true });
  fs.copyFileSync(CHASE, path.join(f.dir, 'chase.mjs'));
  const srv = await F.serve({ tag: 'v0.16.0', files: newerAs('0.7.0'), zip: F.cityZip(F.cityFiles(NEW_CITY)) });
  try {
    const before = snap(f);
    const r = await upd(f, [], srv.env);
    assert(r.code === 1, `0.7.0 beside chase.mjs: exit ${r.code}, want 1: ${short(r.out)}`);
    const d = F.treeDiff(before, snap(f));
    const starter = d.filter((x) => /^my-driver\/(driver|pause|race-kit|chase)\.mjs$/.test(x.split(' ')[1]));
    assert(starter.length === 0, `starter files changed: ${starter.join(', ')}`);
    assert(read(path.join(f.city, 'SKILL.md')).toString().includes(NEW_CITY), 'the City part did not go ahead ("The City part still goes ahead")');
    sameOwned(f, before, 'update with chase.mjs');
  } finally { await srv.close(); }
  const g = await updFolder({ raceKit: true });
  fs.copyFileSync(CHASE, path.join(g.dir, 'chase.mjs'));
  const rel = { tag: 'v0.16.0', files: newerAs(F.NEXT_VERSION), zip: F.cityZip(F.cityFiles(OLD_CITY)) };
  const srv2 = await F.serve(rel);
  try {
    const r = await upd(g, [], srv2.env);
    assert(r.code === 0, `${F.NEXT_VERSION} beside chase.mjs: exit ${r.code}, want 0: ${short(r.out)}`);
    assert(read(path.join(g.dir, 'driver.mjs')).equals(rel.files['driver.mjs']), `${F.NEXT_VERSION} not installed beside chase.mjs`);
  } finally { await srv2.close(); }
});

t(['DRV-16'], 'while an update is mid-download (.update.lock held): a second update refuses (exit 1) and a driver will not start in that folder (no connect); then the first update finishes', async () => {
  const f = await updFolder();
  const rel = { ...release(), hold: ['pause.mjs'] };
  const srv = await F.serve(rel);
  const first = upd(f, [], srv.env);
  try {
    await waitFor(() => srv.held.length > 0, 30000, 'the first update to ask for pause.mjs');
    assert(exists(path.join(f.dir, '.update.lock')), `no .update.lock in the driver's folder while an update is running: ${fs.readdirSync(f.dir).join(', ')}`);
    const drvMjs = read(path.join(f.dir, 'driver.mjs'));
    const second = await upd(f, [], srv.env);
    assert(second.code === 1, `a second update while one runs: exit ${second.code}, want 1: ${short(second.out)}`);
    const c0 = callsOf(f.dir).filter((c) => c.cmd === 'connect').length;
    const d = await run(f.dir, ['--config', 'driver.json', '--once'], { test: false, timeoutMs: 20000 });
    const c1 = callsOf(f.dir).filter((c) => c.cmd === 'connect').length;
    assert(d.code !== 0 && c1 === c0, `a driver started while an update runs in its folder: exit ${d.code}, connects ${c1 - c0}: ${short(d.out)}`);
    assert(read(path.join(f.dir, 'driver.mjs')).equals(drvMjs), 'the second update or the driver changed driver.mjs');
  } finally {
    srv.releaseHeld();
    const r = await first;
    await srv.close();
    assert(r.code === 0, `the first update: exit ${r.code}: ${short(r.out)}`);
    assert(!exists(path.join(f.dir, '.update.lock')), '.update.lock left behind after the update finished');
  }
});
