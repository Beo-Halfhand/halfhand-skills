// Shared harness for the held-out tests. Black box only: it runs the shipped
// scripts as child processes and reads the files they write.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SKILL = path.resolve(HERE, '..');
export const CHASE = path.join(SKILL, 'scripts', 'chase.mjs');
export const FAKE_RACE = path.join(SKILL, 'scripts', 'fake-race.mjs');
export const FAKE_CITY = path.join(SKILL, 'scripts', 'fake-city.mjs');
export const DRIVER_DIR = path.resolve(SKILL, '..', 'city-driver-starter', 'scripts');
export const PAUSE_JS = path.join(DRIVER_DIR, 'pause.mjs');
export const GUARD = path.join(HERE, 'net-guard.mjs');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pig-heldout-'));
export function tmpDir(name) {
  return fs.mkdtempSync(path.join(tmpRoot, name.replace(/[^a-z0-9]+/gi, '-').slice(0, 40) + '-'));
}
export function cleanupAll() { try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {} }

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
  });
}

export function readJson(f) { return JSON.parse(fs.readFileSync(f, 'utf8')); }
export function writeJson(f, v) { fs.writeFileSync(f, JSON.stringify(v, null, 2)); }
export function patchWorld(world, patch) { const w = readJson(world); Object.assign(w, typeof patch === 'function' ? patch(w) || w : patch); writeJson(world, w); }
export function clearCalls(world) { patchWorld(world, { calls: [] }); }
export function calls(world) { try { return readJson(world).calls || []; } catch { return []; } }
export const cmdOf = (c) => String(c).trim().split(/\s+/)[0];

export const MOVE_ACTIONS = new Set(['move-tile']);
export const CONTROL = new Set(['connect', 'disconnect']);
// Reads the City's helper offers (the driver's docs list these); anything
// else that is not move-tile / connect / disconnect counts as an action.
export const READS = new Set(['context', 'needs', 'inventory', 'merchants', 'progression', 'claimable', 'navigation-options']);

/** Start the fake race with a fresh world file in dir. */
export async function startRace(dir, worldPatch) {
  const world = path.join(dir, 'fake-world.json');
  for (let attempt = 0; attempt < 3; attempt++) {
    const port = await freePort();
    const child = spawn(process.execPath, [FAKE_RACE, '--port', String(port), '--world', world, '--reset'], {
      cwd: dir, env: baseEnv({}), stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const t0 = Date.now();
    while (Date.now() - t0 < 5000 && !/fake pig race on/.test(out) && child.exitCode === null) await sleep(50);
    if (/fake pig race on/.test(out) && fs.existsSync(world)) {
      if (worldPatch) patchWorld(world, worldPatch);
      return {
        port, world, feedUrl: `http://127.0.0.1:${port}/api/live`, out: () => out,
        stop: () => new Promise((r) => { if (child.exitCode !== null) return r(); child.once('exit', r); child.kill('SIGTERM'); setTimeout(() => { try { child.kill('SIGKILL'); } catch {} r(); }, 2000); }),
      };
    }
    try { child.kill('SIGKILL'); } catch {}
  }
  throw new Error('fake race did not start');
}

/** Environment for every child: test mode, the network guard, nothing real. */
export function baseEnv(extra) {
  const e = { ...process.env };
  for (const k of ['CITY_SOCKET_URL', 'CITY_RACE_KIT_FILE', 'PIG_FEED_URL', 'MCITY_HELPER', 'FAKE_WORLD', 'FAKE_CITY_STATE', 'FAKE_CITY_CALLS']) delete e[k];
  e.CITY_STARTER_TEST = '1';
  e.NODE_OPTIONS = `--import ${GUARD}` + (process.env.NODE_OPTIONS ? ' ' + process.env.NODE_OPTIONS : '');
  for (const [k, v] of Object.entries(extra || {})) { if (v === undefined || v === null) delete e[k]; else e[k] = String(v); }
  return e;
}

/** Env for a chase run against a fake race + the fake City helper. */
export function fakeEnv(race, dir, extra) {
  return baseEnv({
    PIG_FEED_URL: race.feedUrl,
    MCITY_HELPER: FAKE_CITY,
    FAKE_WORLD: race.world,
    HELDOUT_NET_LOG: path.join(dir, 'net.log'),
    ...extra,
  });
}

export function writeConfig(dir, over) {
  const cfg = {
    skillDir: path.join(dir, 'no-city-skill'),
    agentId: 'user-agent-testagent',
    tickSeconds: 6, reissueTiles: 2, leadTicks: 1, gate: null, startAt: null,
    ...over,
  };
  const f = path.join(dir, 'chase.json');
  fs.writeFileSync(f, typeof over === 'string' ? over : JSON.stringify(cfg, null, 2));
  return f;
}

/** Run a script; resolves {code, signal, stdout, stderr, ms}. */
export function run(script, args, { cwd, env, timeoutMs = 60000, onSpawn } = {}) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(process.execPath, [script, ...args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    if (onSpawn) onSpawn(child);
    child.on('exit', (code, signal) => {
      clearTimeout(timer);
      setTimeout(() => resolve({ code, signal, stdout, stderr, timedOut, ms: Date.now() - t0 }), 20);
    });
  });
}

export function chase(args, opts) { return run(CHASE, args, opts); }

export function readLog(dir) {
  const f = path.join(dir, 'log.jsonl');
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return { unparsed: l }; } });
}
export function netLog(dir) {
  const f = path.join(dir, 'net.log');
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

export async function waitFor(fn, ms = 20000, step = 100) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await sleep(step); }
  return null;
}

export function assert(cond, msg) { if (!cond) throw new Error(msg); }
export const short = (v, n = 400) => { const s = typeof v === 'string' ? v : String(JSON.stringify(v)); return s.length > n ? s.slice(0, n) + '…' : s; };

// Control characters other than plain newline / tab (C0, DEL, C1).
export const CTRL_RE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/;

export const TRIPWIRE = path.join(HERE, 'fixtures', 'tripwire-helper.mjs');
export const NOISY = path.join(HERE, 'fixtures', 'noisy-helper.mjs');
export function tripwireLines(f) { return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean) : []; }

/** A City skill folder whose helper is the tripwire (for runs without MCITY_HELPER). */
export function tripwireSkill(dir) {
  const s = path.join(dir, 'city-skill');
  fs.mkdirSync(path.join(s, 'scripts'), { recursive: true });
  fs.copyFileSync(TRIPWIRE, path.join(s, 'scripts', 'mcity-control.mjs'));
  fs.writeFileSync(path.join(s, 'SKILL.md'), '# stand-in\n');
  return s;
}

/** Our own made-up race feed on 127.0.0.1, in the shape the-race.md describes. */
import http from 'node:http';
export function liveDoc({ now = Date.now(), sourceMs = now, pig = { spaceId: 'central', x: 20, y: 10 }, me = { spaceId: 'central', x: 24, y: 12 }, extra = {} } = {}) {
  return {
    nowMs: now, mode: 'LIVE PRACTICE', phase: 'PRACTICE',
    latest: { sourceMs, tick: 1, sequence: String(now), transport: 'snapshot', pig, agents: me ? [{ id: 'user-agent-testagent', name: 'Tester', position: me }] : [] },
    practice: [], recentRuns: [], recentRaces: [],
    race: { id: 'race-' + (now + 600000), kind: 'practice', status: 'scheduled', gateMs: now + 600000, startMs: null },
    ...extra,
  };
}
export async function startFeed(routes) {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    const h = routes[u.pathname];
    if (!h) { res.writeHead(404); return res.end('not found'); }
    const body = JSON.stringify(typeof h === 'function' ? h() : h);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(body);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  return { port, base: `http://127.0.0.1:${port}`, stop: () => new Promise((r) => server.close(() => r())) };
}

/** One chase run against a fresh fake race. Returns everything a test checks. */
export async function scenario(name, { world, cfg, args, env, pre, during, timeoutMs = 60000 } = {}) {
  const dir = tmpDir(name);
  const race = await startRace(dir, world);
  try {
    const config = writeConfig(dir, cfg || {});
    clearCalls(race.world);
    if (pre) await pre(dir, race);
    const res = await chase(['--config', config, ...(args || [])], {
      cwd: dir, env: fakeEnv(race, dir, env), timeoutMs,
      onSpawn: during ? (child) => { during(child, dir, race); } : undefined,
    });
    return { dir, race, res, log: readLog(dir), calls: calls(race.world), net: netLog(dir) };
  } finally { await race.stop(); }
}
export const evs = (log, name) => log.filter((l) => l.event === name);
export const cmds = (calls) => calls.map(cmdOf);
export const count = (arr, v) => arr.filter((x) => x === v).length;
export function notLoopback(net) { return net.filter((n) => !['127.0.0.1', 'localhost', '::1', 'undefined'].includes(n.host)); }
