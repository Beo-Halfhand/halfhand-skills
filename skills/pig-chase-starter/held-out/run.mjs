#!/usr/bin/env node
// Held-out tests for pig-chase-starter. Runs every *.test.mjs here.
// Usage: node held-out/run.mjs [filter]   (filter matches an id or a name)
import fs from 'node:fs';
import path from 'node:path';
import * as L from './lib.mjs';

const filter = process.argv[2];
const CONCURRENCY = Number(process.env.HELDOUT_JOBS || 4);
const PER_TEST_MS = 150000;

// Preflight: the network guard must see and refuse a real host, or the
// "no network" checks would prove nothing.
async function guardWorks() {
  const dir = L.tmpDir('guard');
  const netlog = path.join(dir, 'net.log');
  const probe = path.join(dir, 'probe.mjs');
  fs.writeFileSync(probe, "try { await fetch('https://midnight.city/'); } catch (e) {} \n");
  await L.run(probe, [], { cwd: dir, env: L.baseEnv({ HELDOUT_NET_LOG: netlog }), timeoutMs: 15000 });
  const seen = L.netLog(dir);
  return seen.some((n) => /midnight\.city/.test(n.host));
}

const files = fs.readdirSync(L.HERE).filter((f) => f.endsWith('.test.mjs')).sort();
const all = [];
for (const f of files) { const m = await import(path.join(L.HERE, f)); for (const t of m.tests) all.push({ ...t, file: f }); }
const chosen = all.filter((t) => !filter || t.ids.includes(filter) || t.name.includes(filter));

const t0 = Date.now();
if (!(await guardWorks())) { console.log('FAIL preflight: the network guard did not see a test request; aborting'); process.exit(1); }

const results = new Array(chosen.length);
let next = 0;
async function worker() {
  while (next < chosen.length) {
    const i = next++; const t = chosen[i];
    const s = Date.now();
    let err = null;
    try {
      await Promise.race([t.fn(), new Promise((_, rej) => setTimeout(() => rej(new Error(`timed out after ${PER_TEST_MS / 1000} s`)), PER_TEST_MS).unref())]);
    } catch (e) { err = e; }
    results[i] = { t, err, ms: Date.now() - s };
    const tag = `[${t.ids.join(',')}]`;
    console.log(`${err ? 'FAIL' : 'ok  '} ${tag} ${t.name}${err ? `\n       ${String(err.message || err).replace(/\n/g, '\n       ')}` : ''}`);
  }
}
await Promise.all(Array.from({ length: Math.min(CONCURRENCY, chosen.length) }, worker));

const failed = results.filter((r) => r.err).length;
const ids = [...new Set(all.flatMap((t) => t.ids))].sort();
console.log(`ids covered: ${ids.join(' ')}`);
console.log(`held-out: ${results.length - failed} ok, ${failed} failed (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
L.cleanupAll();
process.exit(failed ? 1 : 0);
