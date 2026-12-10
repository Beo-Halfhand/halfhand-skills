#!/usr/bin/env node
// Runs every held-out test (held-out/*.test.mjs), a few at a time, and prints
// one line per test in file order, then "held-out: N ok, M failed". Exit 1 on any failure.
// Runs with real ticks start first (the 6-minute stuck runs before all).
// Tests marked `long` (DRV-12's real 5- and 10-minute windows, 5 to 11 minutes
// each) run only with HELDOUT_LONG=1; without it each prints one "skip" line.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { HERE } from './lib.mjs';

const files = fs.readdirSync(HERE).filter((f) => f.endsWith('.test.mjs')).sort();
const all = [];
for (const f of files) {
  const mod = await import(pathToFileURL(path.join(HERE, f)).href);
  for (const t of mod.tests) all.push({ ...t, file: f });
}
const only = process.argv[2] ? new RegExp(process.argv[2]) : null;
const LONG = process.env.HELDOUT_LONG === '1';
const matched = only ? all.filter((t) => only.test(t.ids.join(' ') + ' ' + t.name)) : all;
const skipped = matched.filter((t) => t.long && !LONG);
const list = matched.filter((t) => !t.long || LONG);
// The longest first: the stuck runs (DRV-21, about 6 minutes), then the other real-tick runs.
const rank = (t) => (t.ids.includes('DRV-21') && /about 6 min/.test(t.name) ? 0 : (t.long || /about \d+(\.\d+)? ?min/.test(t.name)) ? 1 : ['DRV-09', 'DRV-11', 'DRV-12', 'DRV-13', 'DRV-25'].some((id) => t.ids.includes(id)) || /about \d+ s\b/.test(t.name) ? 2 : 3);
const order = [...list].sort((a, b) => rank(a) - rank(b));
const POOL = Number(process.env.HELDOUT_POOL || 6);
const t0 = Date.now();
const results = new Map();
let next = 0;
async function worker() {
  while (next < order.length) {
    const t = order[next++];
    const s = Date.now();
    try { await t.fn(); results.set(t, { ok: true, ms: Date.now() - s }); }
    catch (e) { results.set(t, { ok: false, ms: Date.now() - s, err: e?.message || String(e) }); }
  }
}
await Promise.all(Array.from({ length: Math.min(POOL, order.length) }, worker));
let ok = 0, bad = 0;
for (const t of list) {
  const r = results.get(t);
  const tag = `[${t.ids.join(',')}]`;
  if (r.ok) { ok++; console.log(`ok   ${tag} ${t.name}`); }
  else { bad++; console.log(`FAIL ${tag} ${t.name}\n       ${r.err}`); }
}
for (const t of skipped) console.log(`skip [${t.ids.join(',')}] ${t.name} (set HELDOUT_LONG=1 to run it)`);
console.log(`held-out: ${ok} ok, ${bad} failed (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
process.exit(bad ? 1 : 0);
