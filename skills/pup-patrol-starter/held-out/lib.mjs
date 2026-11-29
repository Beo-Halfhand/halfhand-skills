// Shared helpers for the held-out tests. Black box only: runs the shipped scripts as child processes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SKILL = path.join(HERE, '..');
export const TAIL = path.join(SKILL, 'scripts', 'tail.mjs');
export const FAKE_GAME = path.join(SKILL, 'scripts', 'fake-game.mjs');
export const FAKE_CITY = path.join(SKILL, 'scripts', 'fake-city.mjs');
export const PROBE = path.join(HERE, 'probe-helper.mjs');
export const GUARD = path.join(HERE, 'net-guard.mjs');
export const DRIVER_DIR = path.join(SKILL, '..', 'city-driver-starter', 'scripts');
export const AGENT = 'user-agent-testagent';

import { AsyncLocalStorage } from 'node:async_hooks';
const cleanups = [];
export const scope = new AsyncLocalStorage();
export function onCleanup(fn) { (scope.getStore() || cleanups).push(fn); }
async function drain(list) { while (list.length) { try { await list.pop()(); } catch {} } }
export async function cleanupAll() { await drain(cleanups); }
// Runs fn with its own cleanup list, cleaned when fn ends (pass or fail).
export async function withCleanup(fn) { const list = []; try { return await scope.run(list, fn); } finally { await drain(list); } }

export function tmpDir(tag = 'pup') {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), `heldout-${tag}-`));
  onCleanup(() => fs.rmSync(d, { recursive: true, force: true }));
  return d;
}

export function assert(cond, msg) { if (!cond) throw new Error(msg); }
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function freePort() {
  return new Promise((res, rej) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
    s.on('error', rej);
  });
}

// Starts the shipped fake game on a free 127.0.0.1 port with its own world file.
export async function startGame(dir) {
  const world = path.join(dir, 'fake-world.json');
  for (let attempt = 0; attempt < 5; attempt++) {
    const port = await freePort();
    const child = spawn(process.execPath, [FAKE_GAME, '--port', String(port), '--world', world, '--reset'], {
      cwd: dir, env: baseEnv({}), stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { out += b; });
    const up = await new Promise((res) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        if (/fake patrol game on/.test(out)) { clearInterval(iv); res(true); }
        else if (child.exitCode !== null || Date.now() - t0 > 8000) { clearInterval(iv); res(false); }
      }, 50);
    });
    if (up) {
      const stop = () => new Promise((r) => { if (child.exitCode !== null) return r(); child.once('exit', r); child.kill('SIGTERM'); setTimeout(() => { try { child.kill('SIGKILL'); } catch {} r(); }, 2000); });
      onCleanup(stop);
      return { port, base: `http://127.0.0.1:${port}`, world, stop, child };
    }
    try { child.kill('SIGKILL'); } catch {}
  }
  throw new Error('could not start fake-game');
}

// The fakes rewrite the world file as they go; a read can catch it half written, so retry briefly.
export function readWorld(world) {
  let last;
  for (let i = 0; i < 50; i++) {
    try { return JSON.parse(fs.readFileSync(world, 'utf8')); } catch (e) { last = e; const t = Date.now(); while (Date.now() - t < 20) {} }
  }
  throw last;
}
export function patchWorld(world, patch) {
  const w = readWorld(world);
  Object.assign(w, patch);
  fs.writeFileSync(world, JSON.stringify(w, null, 2));
}
export function calls(world) { const w = readWorld(world); return Array.isArray(w.calls) ? w.calls : []; }
export function verbs(list) { return list.map((c) => String(c).trim().split(/\s+/)[0]); }

// An environment with nothing from the parent shell that could steer the runner.
export function baseEnv(extra) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(PUP_|CITY_|MCITY_|FAKE_|NODE_OPTIONS$|PROBE_|NET_GUARD)/.test(k)) continue;
    env[k] = v;
  }
  return { ...env, ...extra };
}

// The usual fake setup: env for a run against the fake game and the fake City (through the probe).
export function fakeEnv(dir, game, extra = {}) {
  return baseEnv({
    FAKE_WORLD: game ? game.world : path.join(dir, 'fake-world.json'),
    FAKE_CITY_STATE: game ? game.world : path.join(dir, 'fake-world.json'),
    PUP_FEED_URL: game ? `${game.base}/bootstrap` : 'http://127.0.0.1:9/bootstrap',
    PUP_RULES_URL: game ? `${game.base}/rules.json` : 'http://127.0.0.1:9/rules.json',
    MCITY_HELPER: PROBE,
    PROBE_HELPER_LOG: path.join(dir, 'helper-calls.jsonl'),
    NET_GUARD_LOG: path.join(dir, 'net.jsonl'),
    NODE_OPTIONS: `--import=${pathToFileURL(GUARD).href}`,
    CITY_STARTER_TEST: '1',
    ...extra,
  });
}

export function writeConfig(dir, extra = {}) {
  const cfg = { skillDir: path.join(dir, 'no-city-skill'), agentId: AGENT, tickSeconds: 6, trailKeep: 8, leadTicks: 1, startAt: null, ...extra };
  const p = path.join(dir, 'tail.json');
  fs.writeFileSync(p, JSON.stringify(cfg, null, 2));
  return p;
}

// Runs tail.mjs (or another script) as a child. Returns { code, signal, out, err, child } once it exits.
export function run(args, { cwd, env, timeoutMs = 60000, script = TAIL, onSpawn } = {}) {
  return new Promise((res) => {
    const child = spawn(process.execPath, [script, ...args], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { err += b; });
    let timedOut = false;
    const t = setTimeout(() => { timedOut = true; try { child.kill('SIGKILL'); } catch {} }, timeoutMs);
    child.on('exit', (code, signal) => { clearTimeout(t); setTimeout(() => res({ code, signal, out, err, timedOut }), 50); });
    if (onSpawn) onSpawn(child);
  });
}

export function readJsonl(p) {
  if (!fs.existsSync(p)) return [];
  return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return { _bad: l }; } });
}
export function logLines(dir) { return readJsonl(path.join(dir, 'log.jsonl')); }
export function helperCalls(dir) { return readJsonl(path.join(dir, 'helper-calls.jsonl')); }
export function netLog(dir) { return readJsonl(path.join(dir, 'net.jsonl')); }
// connects made by the runner itself (not by the fake game or fake City)
export function runnerNet(dir) { return netLog(dir).filter((r) => /tail\.mjs$/.test(r.script)); }

export async function waitFor(fn, timeoutMs = 20000, stepMs = 100) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) { const v = await fn(); if (v) return v; await sleep(stepMs); }
  return null;
}

// A small proxy in front of the fake game that can replace some paths (e.g. a different rules.json).
export async function startProxy(game, overrides) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const o = overrides[url.pathname];
    if (o !== undefined) {
      const v = typeof o === 'function' ? o() : o;
      if (v && typeof v === 'object' && v.status) { res.writeHead(v.status, { 'content-type': 'application/json' }); res.end(v.body || ''); return; }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(typeof v === 'string' ? v : JSON.stringify(v));
      return;
    }
    const up = http.request({ host: '127.0.0.1', port: game.port, path: req.url, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${game.port}` } }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    up.on('error', () => { res.writeHead(502); res.end(); });
    req.pipe(up);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  onCleanup(() => new Promise((r) => server.close(() => r())));
  return { port, base: `http://127.0.0.1:${port}`, server };
}

export async function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}

export function writePause(dir, name, minutes = 600) {
  const at = new Date().toISOString();
  const until = new Date(Date.now() + minutes * 60e3).toISOString();
  fs.writeFileSync(path.join(dir, name), JSON.stringify({ by: 'owner', at, until }));
  return { at, until };
}

export const nonLocal = (recs) => recs.filter((r) => r.blocked);
export const fmt = (x) => JSON.stringify(x).slice(0, 400);
