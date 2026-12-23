// Shared helpers for the held-out set. Every run happens in its own temp folder.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SCRIPTS = path.join(HERE, '..', 'scripts');
export const WRAP = path.join(HERE, 'wrap-helper.mjs');
export const TESTED = '2026-12-12T12:10:42Z'; // README DRV-08 (0.6.0 after round 5; it was 2026-12-04T15:18:53Z from 0.4.0, 2026-12-04T08:08:36Z in 0.3.1-0.3.2, 2026-11-27T20:32:10Z before)
export const READS = ['context', 'needs', 'inventory', 'merchants', 'progression', 'definition']; // DRV-01; `definition` from 0.6.0
export const ACTIONS = ['connect', 'disconnect', 'eat', 'trade', 'gather', 'work', 'stop-work', 'heartbeat']; // DRV-37: the first seven, and `heartbeat` (DRV-45)
// DRV-45: `lease-status` reads the helper's own file, and nothing goes to the City. So it is no call to the City where a test counts or orders calls.
export const toCity = (calls) => calls.filter((c) => c.cmd !== 'lease-status');

export function world(over = {}) {
  return {
    agent: { id: 'agent-test-1', profession: 'lumberjack', isPerformingJob: false, activeAction: null, activeModule: null },
    connected: false,
    hunger: { state: 'normal', value: 0 },
    items: { crystal: 9, log: 2 },
    loadAt: 10,
    merchants: [
      { name: 'Noodle Cart', source: 'outlet', offer: { acceptsItemId: 'crystal', acceptsQuantity: 3, paysItemId: 'noodles', paysQuantity: 1 } },
      { name: 'Wood Buyer', source: 'npc', offer: { acceptsItemId: 'log', acceptsQuantity: 5, paysItemId: 'crystal', paysQuantity: 2 } },
    ],
    sources: [{ sourceId: 'pine_logs', failureReason: null, yields: 'log' }],
    ...over,
  };
}

export function setup({ w = world(), config = {}, rules = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drv-heldout-'));
  fs.copyFileSync(path.join(SCRIPTS, 'driver.mjs'), path.join(dir, 'driver.mjs'));
  fs.copyFileSync(path.join(SCRIPTS, 'pause.mjs'), path.join(dir, 'pause.mjs'));
  fs.writeFileSync(path.join(dir, 'world.json'), JSON.stringify(w, null, 2));
  fs.writeFileSync(path.join(dir, 'rules.json'), JSON.stringify(rules));
  const cfg = { skillDir: dir, agentId: 'agent-test-1', mode: 'gather', jobs: [], keep: [], food: [], tickSeconds: 5, maxRunHours: 24, ...config };
  fs.writeFileSync(path.join(dir, 'driver.json'), JSON.stringify(cfg, null, 2));
  return dir;
}

export function env(dir, { test = true, extra = {} } = {}) {
  const e = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^MCITY_|^FAKE_CITY|^CITY_STARTER|^WRAP_/.test(k)) e[k] = v;
  Object.assign(e, {
    MCITY_HELPER: WRAP,
    FAKE_CITY_STATE: path.join(dir, 'world.json'),
    FAKE_CITY_CALLS: path.join(dir, 'fake-calls.log'),
    WRAP_RULES: path.join(dir, 'rules.json'),
    WRAP_LOG: path.join(dir, 'calls.jsonl'),
  }, extra);
  if (test) e.CITY_STARTER_TEST = '1';
  return e;
}

// Start a program in dir (or in `cwd`, when a test needs another working folder).
// Returns { child, done } where done resolves { code, signal, out, err, ms }:
// `out` is stdout and stderr together, `err` is stderr alone.
export function start(dir, args, { test = true, script = 'driver.mjs', timeoutMs = 60000, extraEnv = {}, cwd = dir } = {}) {
  const t0 = Date.now();
  const child = spawn(process.execPath, [script, ...args], { cwd, env: env(dir, { test, extra: extraEnv }), stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stdout.on('data', (d) => (out += d));
  child.stderr.on('data', (d) => { out += d; err += d; });
  const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
  const done = new Promise((res) => child.on('close', (code, signal) => { clearTimeout(timer); res({ code, signal, out, err, ms: Date.now() - t0 }); }));
  return { child, done };
}

export async function run(dir, args, opts) { return start(dir, args, opts).done; }

export function readJsonl(file) {
  try {
    return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return { bad: l }; } });
  } catch { return []; }
}
export const logOf = (dir) => readJsonl(path.join(dir, 'log.jsonl'));
export const callsOf = (dir) => readJsonl(path.join(dir, 'calls.jsonl'));
export const events = (dir, name) => logOf(dir).filter((l) => l.event === name);

export async function waitFor(pred, timeoutMs = 15000, what = 'condition') {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const v = await pred();
    if (v) return v;
    await sleep(50);
  }
  throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}`);
}
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function readReleased(dir, name = 'RELEASED') {
  try { return JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); } catch { return null; }
}

export function writePause(dir, obj) {
  const tmp = path.join(dir, '.PAUSE.tmp');
  fs.writeFileSync(tmp, JSON.stringify(obj));
  fs.renameSync(tmp, path.join(dir, 'PAUSE'));
}

export function assert(cond, msg) { if (!cond) throw new Error(msg); }
export function brief(calls) { return calls.map((c) => c.args.join(' ') + (c.code ? ` [exit ${c.code}]` : '')).join(' | '); }
