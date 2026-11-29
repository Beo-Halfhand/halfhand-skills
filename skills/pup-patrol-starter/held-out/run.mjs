#!/usr/bin/env node
// Runs every held-out test for pup-patrol-starter. Usage: node held-out/run.mjs [filter] [--jobs N]
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { cleanupAll, withCleanup } from './lib.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const FILES = ['t-sends.mjs', 't-pause.mjs', 't-exit.mjs', 't-rules.mjs', 't-feed.mjs', 't-replay.mjs', 't-deps.mjs'];
const argv = process.argv.slice(2);
const jIdx = argv.indexOf('--jobs');
const jobs = jIdx >= 0 ? Math.max(1, Number(argv[jIdx + 1]) || 1) : 5;
const filter = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--jobs')[0];
const PER_TEST_MS = 150000;

const all = [];
for (const f of FILES) {
  const mod = await import(pathToFileURL(path.join(here, f)).href);
  for (const t of mod.tests) all.push({ ...t, file: f });
}
const chosen = filter ? all.filter((t) => t.name.includes(filter)) : all;
const ids = (n) => (n.match(/\[([^\]]+)\]/) || [, ''])[1];

process.on('SIGINT', async () => { await cleanupAll(); process.exit(130); });

const t0 = Date.now();
const results = new Array(chosen.length);
let next = 0;
async function worker() {
  while (next < chosen.length) {
    const i = next++;
    const t = chosen[i];
    const s = Date.now();
    let err = null;
    try {
      await Promise.race([withCleanup(() => t.fn()), new Promise((_, rej) => setTimeout(() => rej(new Error(`timed out after ${PER_TEST_MS / 1000} s`)), PER_TEST_MS))]);
    } catch (e) { err = e; }
    results[i] = { t, err, ms: Date.now() - s };
    const line = `${err ? 'FAIL' : 'ok  '} ${ids(t.name).padEnd(7)} ${t.name.replace(/^\[[^\]]+\]\s*/, '')} (${((Date.now() - s) / 1000).toFixed(1)} s)`;
    console.log(line);
    if (err) console.log(`       ${String(err.message || err).split('\n').join('\n       ')}`);
  }
}
await Promise.all(Array.from({ length: Math.min(jobs, chosen.length) }, worker));
await cleanupAll();
const failed = results.filter((r) => r && r.err).length;
const ok = results.filter((r) => r && !r.err).length;
console.log(`held-out: ${ok} ok, ${failed} failed (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
process.exit(failed ? 1 : 0);
