// Shared helpers for requests.test.mjs and holds.test.mjs (0.6.0, round 2): a
// live driver under test, a command typed as an owner types it, request, result
// and hold files as references/requests.md shows them, and changes to the fake
// City's world while the driver runs. No script source was read.
//
// A typed command gets its own call log and its own (empty) wrapper rules, so
// what the command sent and what the driver sent are never mixed up. The fake
// City's world is changed only inside one of the driver's own `context` calls
// (wrap-helper's `patch`), so a change is never lost to a write of the fake City.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setup, world, env as libEnv, start, callsOf, logOf, readJsonl, readReleased, assert, brief, READS, WRAP, waitFor, sleep } from './lib.mjs';

export const show = (x) => JSON.stringify(x);
export const short = (s, n = 500) => JSON.stringify(String(s).slice(-n));
// Everything that is not one of these counts as sent to the City.
const ONLY_READS = [...READS, 'areas', 'definition', 'lease-status', 'claimable'];
export const sentIn = (calls) => calls.filter((c) => !ONLY_READS.includes(c.cmd));
export const LOOP = ['--config', 'driver.json', '--ticks', '99999', '--fast'];
// Real 5 s ticks: `--fast` shortens every wait of the driver's own (log-format.md, `rate_limited`).
export const REAL = LOOP.slice(0, -1);

// ---------- the fake City ----------
export const src = (sourceId, skill, requiredLevel, yields, failureReason = null) => ({ sourceId, skill, requiredLevel, yields, failureReason });
export const SOURCES = [
  src('rain_wheat', 'farming', 1, 'wheat'),
  src('roof_tomato', 'farming', 12, 'tomato'),
  src('sky_orchard', 'farming', 30, 'apple', 'level_too_low'),
  src('shed_bean', 'farming', 4, 'bean'),
  src('node_rack', 'hacking', 5, 'shard'),
  src('old_mine', 'mining', 9, 'pebble'),
  src('pine_logs', 'woodcutting', 7, 'twig'),
  src('hot_forge', 'smithing', 1, 'ingot', 'level_too_low'),
];
export const CART = { name: 'Noodle Cart', source: 'outlet', offer: { acceptsItemId: 'crystal', acceptsQuantity: 3, paysItemId: 'noodles', paysQuantity: 1 } };
export const buyer = (name, item, n, pays) => ({ name, source: 'npc', offer: { acceptsItemId: item, acceptsQuantity: n, paysItemId: 'crystal', paysQuantity: pays } });
// The plan gathers pine_logs (twigs, which no shop buys), and the bag is never full.
export const cityWorld = (over = {}) => world({ items: { crystal: 9 }, loadAt: 1000000, sources: SOURCES, merchants: [CART, buyer('Wood Buyer', 'log', 5, 4)], ...over });
export const PLAN = { jobs: ['pine_logs'] };
export const EVENT_ON = { agent: { activeModule: { kind: 'event', locksCommonActions: true } } };
export const EVENT_OFF = { agent: { activeModule: null } };
// The fake City may be writing the file at that moment, so a half-written one is read again.
export function worldOf(dir) {
  for (let k = 0; ; k++) {
    try { return JSON.parse(fs.readFileSync(path.join(dir, 'world.json'), 'utf8')); } catch (e) { if (k > 200) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); }
  }
}

export function writeWhole(file, text, { ageMs = 0 } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text);
  if (ageMs) { const d = new Date(Date.now() - ageMs); fs.utimesSync(tmp, d, d); }
  fs.renameSync(tmp, file);
}

// ---------- the driver under test ----------
// Starts a driver, waits for its first action (or for `ready`), runs fn, and always ends the driver.
export async function drive({ over = {}, config = {}, rules = {}, env: extraEnv = {}, before = null, ready = null, args = LOOP } = {}, fn) {
  const dir = setup({ w: cityWorld(over), config: { ...PLAN, ...config }, rules });
  if (before) await before(dir);
  const p = start(dir, args, { timeoutMs: 290000, extraEnv: typeof extraEnv === 'function' ? extraEnv(dir) : extraEnv });
  try {
    await waitFor(() => (ready ? ready(dir) : gathers(dir).length >= 1), 40000, 'the driver to get going');
    return await fn(dir, p);
  } catch (e) {
    const ev = logOf(dir).slice(-12).map((l) => l.event + (l.act ? `(${[].concat(l.act).join(' ')}${l.result ? ' ' + l.result : ''})` : '')).join(' ');
    const dead = p.child.exitCode != null ? `\n       the driver had ended by itself, exit ${p.child.exitCode}: ${short((await p.done).out, 700)}` : '';
    throw new Error(`${e?.message || e}\n       driver log, last lines: ${ev}${dead}`);
  } finally { await end(p); }
}
export async function end(p) {
  try { p.child.kill('SIGCONT'); } catch {}
  p.child.kill('SIGINT');
  const r = await Promise.race([p.done, sleep(25000).then(() => null)]);
  if (r) return r;
  p.child.kill('SIGKILL');
  return p.done;
}
// Change the fake City's world inside the driver's next `context` call; resolves with that call.
let changes = 0;
export async function change(dir, patch) {
  const id = `change${++changes}`;
  const f = path.join(dir, 'rules.json');
  const rules = JSON.parse(fs.readFileSync(f, 'utf8'));
  writeWhole(f, JSON.stringify({ ...rules, steps: [...(rules.steps || []), { id, cmd: 'context', patch }] }));
  return waitFor(() => callsOf(dir).find((c) => c.how === `pass:${id}`), 40000, 'a context read of the driver');
}
// Another program connects with the City's helper from the same skill folder (so it shares the driver's session file).
export async function otherProgram(dir) {
  const r = await new Promise((res) => { const c = spawn(process.execPath, [WRAP, 'connect', 'agent-test-1'], { env: libEnv(dir, { extra: { WRAP_LOG: path.join(dir, 'world.other.jsonl'), WRAP_RULES: path.join(dir, 'world.other.json') } }), stdio: 'ignore' }); c.on('close', res); });
  assert(r === 0 && worldOf(dir).connected === true, `setup: the other program could not connect (exit ${r}, connected ${worldOf(dir).connected})`);
}
// n more whole ticks (each starts with one context read).
export async function ticks(dir, n) {
  const count = () => callsOf(dir).filter((c) => c.cmd === 'context').length;
  const k = count();
  await waitFor(() => count() >= k + n + 1, 60000, `${n} more ticks of the driver`);
}
export const ms = (iso) => Date.parse(iso);
export const since = (dir, t) => callsOf(dir).filter((c) => c.t > t);
export const gathers = (dir, source = null, t = 0) => since(dir, t).filter((c) => c.cmd === 'gather' && (!source || c.args[1] === source));
export const moves = (dir, t = 0) => since(dir, t).filter((c) => c.cmd === 'move-area');
export const connects = (dir, t = 0) => since(dir, t).filter((c) => c.cmd === 'connect');
export const sales = (dir, t = 0) => since(dir, t).filter((c) => c.cmd === 'trade' && c.args[2] !== 'crystal').map((c) => ({ t: c.t, to: c.args[1], item: c.args[2], n: Number(c.args[3]), raw: c.args.join(' ') }));
export const gathered = (dir, source, t = 0) => waitFor(() => gathers(dir, source, t)[0], 40000, `a gather of ${source}`);
export const planGoesOn = (dir, t) => gathered(dir, 'pine_logs', t);

// ---------- a command, as an owner types it ----------
// `test: false` = an owner's own shell (no part of a minute). `wait` = PAUSE_WAIT_SECONDS. `calls` = what the command itself ran.
export async function type(dir, line, { test = true, wait = null, env = {}, timeoutMs = 130000 } = {}) {
  const args = Array.isArray(line) ? line : line.split(' ');
  const od = fs.mkdtempSync(path.join(os.tmpdir(), 'drv-heldout-typed-'));
  const fd = fs.openSync(path.join(od, 'screen.txt'), 'a');
  const extra = { WRAP_LOG: path.join(od, 'calls.jsonl'), WRAP_RULES: path.join(od, 'rules.json'), ...(wait != null ? { PAUSE_WAIT_SECONDS: String(wait) } : {}), ...env };
  const t0 = Date.now();
  const child = spawn(process.execPath, ['driver.mjs', ...args], { cwd: dir, env: libEnv(dir, { test, extra }), stdio: ['ignore', fd, fd] });
  const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
  const [code, signal] = await new Promise((res) => child.on('close', (c, s) => res([c, s])));
  clearTimeout(timer);
  fs.closeSync(fd);
  const out = fs.readFileSync(path.join(od, 'screen.txt'), 'utf8');
  const calls = readJsonl(path.join(od, 'calls.jsonl'));
  fs.rmSync(od, { recursive: true, force: true });
  return { cmd: args.join(' '), code, signal, out, calls, t0, t1: Date.now() };
}
export const lastLine = (r) => r.out.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() || '';
// One verdict line, the last one; exit 0 only with done:. It sent nothing itself. A refusal names something to type.
export function verdict(r, want, { say = true } = {}) {
  const last = lastLine(r);
  const n = r.out.split(/\r?\n/).filter((l) => /^(not )?done:/.test(l.trim())).length;
  const bad = [];
  if (want && !last.startsWith(`${want}:`)) bad.push(`the last line is ${short(last)}, want it to start with "${want}:"`);
  if (!/^(not )?done:/.test(last)) bad.push(`the last line is no verdict: ${short(last)}`);
  if (n !== 1) bad.push(`${n} lines start with done: or not done:, want 1`);
  if ((r.code === 0) !== last.startsWith('done:')) bad.push(`exit ${r.code}${r.signal ? ` (${r.signal})` : ''}`);
  if (want === 'not done' && say && !/driver\.mjs|pause\.mjs|\b(type|run|start|use|back|focus|go|places|sources|release|resume|holds?|pause|sell|status|help)\b/i.test(last.slice(9))) bad.push(`it names nothing to type: ${short(last)}`);
  const sent = sentIn(r.calls);
  if (sent.length) bad.push(`the command itself sent ${brief(sent)}`);
  assert(bad.length === 0, `"${r.cmd}": ${bad.join('; ')}. Screen: ${short(r.out)}`);
  return r;
}
// A request that still waits when the command stops waiting: done:, that it waits, and how to take it back (DRV-28).
export async function waits(dir, line) {
  const r = await does(dir, line, { wait: 1 });
  assert(/wait/i.test(r.out) && /\bback\b/.test(r.out), `"${line}" does not say that the request waits and how to take it back (back): ${short(r.out)}`);
  return r;
}
export const does = async (dir, line, opts) => verdict(await type(dir, line, opts), 'done');

// ---------- requests and results (references/requests.md) ----------
const FOCUS = (dir) => path.join(dir, 'focus');
const listed = (d) => { try { return fs.readdirSync(d).filter((n) => n.endsWith('.json')).sort(); } catch { return []; } };
export const requestIds = (dir) => listed(FOCUS(dir)).filter((n) => !n.endsWith('.result.json')).map((n) => n.slice(0, -5));
export const resultIds = (dir) => listed(FOCUS(dir)).filter((n) => n.endsWith('.result.json')).map((n) => n.slice(0, -12));
const jsonOf = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
export const requestOf = (dir, id) => jsonOf(path.join(FOCUS(dir), `${id}.json`));
export const resultOf = (dir, id) => jsonOf(path.join(FOCUS(dir), `${id}.result.json`));
export const newId = (tail = Math.random().toString(16).slice(2, 6).padEnd(4, '0')) => `${new Date().toISOString().replace(/[-:.Z]/g, '')}-${tail}`;
export function fileRequest(dir, req, { id = newId(), at = new Date().toISOString() } = {}) {
  writeWhole(path.join(FOCUS(dir), `${id}.json`), typeof req === 'string' ? req : JSON.stringify({ v: 1, id, at, ...req }));
  return id;
}
export const HACK = (minutes) => ({ kind: 'focus', jobs: ['node_rack'], minutes, label: 'hacking' });
export const GO = (minutes, place = 'central') => ({ kind: 'go', place, minutes, label: place });
// Waits for the result and checks its shape, and that the request file is gone. `started`: true, false or null (not checked).
export async function resultIs(dir, id, state, { started = null, kind = null, timeoutMs = 60000 } = {}) {
  const r = await waitFor(() => resultOf(dir, id), timeoutMs, `focus/${id}.result.json`);
  const what = `focus/${id}.result.json is ${show(r)}`;
  assert(r.state === state, `${what}, want state ${state}`);
  assert(r.id === id && (!kind || r.kind === kind), `${what}: want id ${id}${kind ? ` and kind ${kind}` : ''}`);
  assert(typeof r.why === 'string' && r.why.length > 2, `${what}: no why`);
  assert('startedAt' in r && (r.startedAt === null || ms(r.startedAt)) && ms(r.endedAt), `${what}: startedAt must be a time or null, endedAt a time`);
  if (started === true) assert(r.startedAt && ms(r.startedAt) <= ms(r.endedAt), `${what}: it had started`);
  if (started === false) assert(r.startedAt === null, `${what}: it never started, so startedAt must be null`);
  await waitFor(() => !requestIds(dir).includes(id), 10000, `focus/${id}.json to be removed`);
  return r;
}
export const lasted = (r) => (ms(r.endedAt) - ms(r.startedAt)) / 1000;
export function between(x, lo, hi, what) { assert(x >= lo && x <= hi, `${what}: ${Number(x).toFixed(1)} s, want ${lo} to ${hi}`); }

// ---------- holds and pauses ----------
export const holdFile = (dir, name) => path.join(dir, 'holds', `${name}.json`);
export const inMs = (n) => new Date(Date.now() + n).toISOString();
export function writeHold(dir, name, untilMs, opts) {
  const h = { by: name, at: new Date().toISOString(), until: inMs(untilMs) };
  writeWhole(holdFile(dir, name), JSON.stringify(h), opts);
  return h;
}
export const dropHold = (dir, name) => fs.rmSync(holdFile(dir, name), { force: true });
export const letGo = (dir, name, at) => waitFor(() => { const r = readReleased(dir); return r?.released === true && r.holds && name in r.holds && (!at || r.holds[name] === at) && r; }, 40000, `RELEASED with released: true and holds.${name}`);

// Every file in the folder, except those the fake City and the wrapper write.
const NOISE = /^(world\.json|calls\.jsonl|fake-calls\.log|rules\.json.*)$/;
export function snapshot(dir) {
  const m = {};
  const walk = (d, rel) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const r = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) walk(path.join(d, e.name), r); else if (!NOISE.test(r)) m[r] = fs.readFileSync(path.join(d, e.name)).toString('base64'); } };
  walk(dir, '');
  return m;
}
export const diffOf = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => a[k] !== b[k]).map((k) => (!(k in a) ? `${k} (new)` : !(k in b) ? `${k} (gone)` : `${k} (changed)`));

// ---------- the seven places ----------
// [{ word, id, name, spaceId, anchor }]. The words and ids are the README's own list ("Do it now, then back to the
// plan", the row of `go central 10`); the space and the anchor come from the fake City's `areas`.
const WORDS = {
  central: 'central-plaza', 'hacker-house': 'hacker-house-interior', 'cipher-hacker-house': 'cipher-hacker-house-interior',
  forest: 'forest', 'miners-cave': 'miners-cave', 'bison-valley': 'bison-valley', portside: 'portside',
};
let found = null;
export const seven = () => (found ??= (async () => {
  const dir = setup({ w: cityWorld(), config: PLAN });
  const out = await new Promise((res) => { const c = spawn(process.execPath, [WRAP, 'areas', 'agent-test-1'], { env: libEnv(dir), stdio: ['ignore', 'pipe', 'ignore'] }); let o = ''; c.stdout.on('data', (d) => (o += d)); c.on('close', () => res(o)); });
  const j = JSON.parse(out);
  const areas = Array.isArray(j) ? j : j.areas;
  return Object.entries(WORDS).map(([word, id]) => {
    const a = areas.find((x) => x.id === id);
    assert(a, `setup: the fake City's areas has no ${id} (the README's id for ${word}): ${show(areas.map((x) => x.id))}`);
    return { word, id, name: a.name, spaceId: a.spaceId, anchor: a.anchor };
  });
})());
