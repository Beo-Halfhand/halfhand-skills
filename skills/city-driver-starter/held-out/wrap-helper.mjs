#!/usr/bin/env node
// Held-out stand-in for the City's helper. It forwards every command to the
// shipped fake City (run as a black box), logs each call with a timestamp, and
// can bend answers as a test asks (rules in WRAP_RULES):
//   fail:  { "<cmd>": { "skip": k, "times": n|null, "stderr": "..." } }  -> exit 1 with that stderr
//   reply: { "<cmd>": { "skip": k, "times": n|null, "stdout": {...} } }  -> print this JSON, do not forward
//   contextMerge: {...}  -> merged (shallow) into every forwarded context answer
//   steps: [ { id, cmd, after, afterMs, skip, times, stderr | stdout | own } ]  -> a sequence:
//     a step waits until the step named in `after` has fired (and `afterMs` has
//     passed since it first fired), lets `skip` matching calls through, then
//     answers the next `times` (default 1; null = every) matching calls: with
//     `stderr` (exit 1), with `stdout` (JSON, or a plain string printed as is,
//     exit 0), or, with `own: true`, as lease-status naming the session the
//     last good `connect` answered with, or, with `nobody: true`, as
//     lease-status with no session, but only while the last "no longer active"
//     has had no good `connect` after it (else the step lets the call through:
//     the helper's own file shows the session). Steps are checked first, in order;
//     the first one waiting on this command decides. Fired steps are recorded
//     in WRAP_RULES + '.steps' ({ fired: { id: { n, t } }, seen: { id: n } }).
//     A step with `pass: true` only marks the moment (it fires, then the call is
//     forwarded as usual), so a later step can wait `after` it. A step with
//     `patch` also edits the fake City's world file before forwarding, as an
//     owner editing world.json would (references/fake-city.md): `items` adds to
//     the bag (item -> change), `agent` and `hunger` are merged in, `world` is
//     merged in at the top.
//   gatherSetsJob: true  -> after a forwarded gather the fake City confirms, the
//     world's agent.isPerformingJob is set true (since 2026-12-09 a gather can
//     show as a job; CHANGELOG 0.5.0). The fake City's own stop-work ends it.
//   slow: { "<cmd>": ms }  -> a forwarded call of that command first waits this
//     long, then reaches the fake City (so a call can still be under way when the
//     test, or the driver, does something else).
//   WRAP_WATCH (env): a file path; every logged call records whether it exists
//     at that moment (`watch`), e.g. driver.lock when the connect arrives.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const FAKE = path.join(here, '..', 'scripts', 'fake-city.mjs');
const args = process.argv.slice(2);
const cmd = args[0] || '';
const rulesPath = process.env.WRAP_RULES;
const logPath = process.env.WRAP_LOG;
const t = Date.now();

let rules = {};
try { if (rulesPath) rules = JSON.parse(fs.readFileSync(rulesPath, 'utf8')); } catch {}
const countPath = rulesPath ? rulesPath + '.count' : null;
let counts = {};
try { if (countPath) counts = JSON.parse(fs.readFileSync(countPath, 'utf8')); } catch {}
const n = counts[cmd] || 0;
counts[cmd] = n + 1;
if (countPath) fs.writeFileSync(countPath, JSON.stringify(counts));

function hit(r) {
  if (!r) return false;
  const skip = r.skip || 0;
  if (n < skip) return false;
  if (r.times == null) return true;
  return n < skip + r.times;
}

const watchPath = process.env.WRAP_WATCH || null;
const watchAtStart = watchPath ? fs.existsSync(watchPath) : undefined;
function finish(code, stdout, stderr, how) {
  if (logPath) fs.appendFileSync(logPath, JSON.stringify({ t, end: Date.now(), cmd, args, code, how, watch: watchAtStart, out: String(stdout || '').slice(0, 2000), err: String(stderr || '').slice(0, 300) }) + '\n');
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
  process.exit(code);
}

function patchWorld(p) {
  const wp = process.env.FAKE_CITY_STATE;
  const w = JSON.parse(fs.readFileSync(wp, 'utf8'));
  if (p.items) { w.items = w.items || {}; for (const [k, v] of Object.entries(p.items)) w.items[k] = (w.items[k] || 0) + v; }
  if (p.agent) w.agent = { ...w.agent, ...p.agent };
  if (p.hunger) w.hunger = { ...w.hunger, ...p.hunger };
  if (p.world) Object.assign(w, p.world);
  fs.writeFileSync(wp, JSON.stringify(w, null, 2));
}
// The last call that said "no longer active" had no good connect after it.
function leaseGone() {
  let gone = false;
  try {
    for (const l of fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean).map((x) => JSON.parse(x))) {
      if (/no longer active/.test(l.err)) gone = true;
      else if (l.cmd === 'connect' && l.code === 0) gone = false;
    }
  } catch {}
  return gone;
}
let passedBy = null;

if (Array.isArray(rules.steps) && rulesPath) {
  const sp = rulesPath + '.steps';
  let st = { fired: {}, seen: {} };
  try { st = JSON.parse(fs.readFileSync(sp, 'utf8')); } catch {}
  for (const s of rules.steps) {
    if (s.cmd !== cmd) continue;
    const id = s.id || JSON.stringify(s);
    const fired = st.fired[id]?.n || 0;
    const times = s.times === undefined ? 1 : s.times;
    if (times != null && fired >= times) continue;
    if (s.after) {
      const a = st.fired[s.after];
      if (!a || t - a.t < (s.afterMs || 0)) continue;
    }
    if (s.nobody && !leaseGone()) continue;
    st.seen[id] = (st.seen[id] || 0) + 1;
    if (st.seen[id] <= (s.skip || 0)) break; // this step decides: let the call through
    st.fired[id] = { n: fired + 1, t: st.fired[id]?.t || t, last: t };
    fs.writeFileSync(sp, JSON.stringify(st));
    if (s.patch) patchWorld(s.patch);
    if (s.pass || s.patch) { passedBy = 'pass:' + id; break; }
    if (s.stderr != null) finish(1, '', s.stderr.endsWith('\n') ? s.stderr : s.stderr + '\n', 'step:' + id);
    if (s.nobody) finish(0, JSON.stringify({ connected: false, lease: null }, null, 2) + '\n', '', 'step:' + id);
    if (s.own) {
      let sessionId = null;
      try {
        const lines = fs.readFileSync(logPath, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
        const c = lines.filter((l) => l.cmd === 'connect' && l.code === 0).pop();
        sessionId = JSON.parse(c.out).lease.sessionId;
      } catch {}
      finish(0, JSON.stringify({ connected: true, expired: false, lease: { sessionId, agentId: 'agent-test-1' } }, null, 2) + '\n', '', 'step:' + id);
    }
    finish(0, typeof s.stdout === 'string' ? s.stdout : JSON.stringify(s.stdout, null, 2) + '\n', '', 'step:' + id);
  }
  fs.writeFileSync(sp, JSON.stringify(st));
}

const f = rules.fail && rules.fail[cmd];
if (hit(f)) finish(1, '', (f.stderr || 'failed') + '\n', 'fail');
const r = rules.reply && rules.reply[cmd];
if (hit(r)) finish(0, JSON.stringify(r.stdout, null, 2) + '\n', '', 'reply');

if (rules.slow && rules.slow[cmd]) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, rules.slow[cmd]);
const res = spawnSync(process.execPath, [FAKE, ...args], { env: process.env, encoding: 'utf8' });
let out = res.stdout || '';
if (cmd === 'context' && res.status === 0 && rules.contextMerge) {
  try { out = JSON.stringify({ ...JSON.parse(out), ...rules.contextMerge }, null, 2) + '\n'; } catch {}
}
if (cmd === 'gather' && rules.gatherSetsJob && res.status === 0) {
  try { if (JSON.parse(out).outcome?.status === 'confirmed') patchWorld({ agent: { isPerformingJob: true } }); } catch {}
}
finish(res.status ?? 1, out, res.stderr || '', passedBy || 'fwd');
