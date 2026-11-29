#!/usr/bin/env node
// Held-out stand-in for the City's helper. It forwards every command to the
// shipped fake City (run as a black box), logs each call with a timestamp, and
// can bend answers as a test asks (rules in WRAP_RULES):
//   fail:  { "<cmd>": { "skip": k, "times": n|null, "stderr": "..." } }  -> exit 1 with that stderr
//   reply: { "<cmd>": { "skip": k, "times": n|null, "stdout": {...} } }  -> print this JSON, do not forward
//   contextMerge: {...}  -> merged (shallow) into every forwarded context answer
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

function finish(code, stdout, stderr, how) {
  if (logPath) fs.appendFileSync(logPath, JSON.stringify({ t, end: Date.now(), cmd, args, code, how, out: String(stdout || '').slice(0, 2000), err: String(stderr || '').slice(0, 300) }) + '\n');
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
  process.exit(code);
}

const f = rules.fail && rules.fail[cmd];
if (hit(f)) finish(1, '', (f.stderr || 'failed') + '\n', 'fail');
const r = rules.reply && rules.reply[cmd];
if (hit(r)) finish(0, JSON.stringify(r.stdout, null, 2) + '\n', '', 'reply');

const res = spawnSync(process.execPath, [FAKE, ...args], { env: process.env, encoding: 'utf8' });
let out = res.stdout || '';
if (cmd === 'context' && res.status === 0 && rules.contextMerge) {
  try { out = JSON.stringify({ ...JSON.parse(out), ...rules.contextMerge }, null, 2) + '\n'; } catch {}
}
finish(res.status ?? 1, out, res.stderr || '', 'fwd');
