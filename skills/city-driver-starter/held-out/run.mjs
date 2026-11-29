#!/usr/bin/env node
// Runs every held-out test (held-out/*.test.mjs), a few at a time, and prints
// one line per test in file order, then "held-out: N ok, M failed". Exit 1 on any failure.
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
const list = only ? all.filter((t) => only.test(t.ids.join(' ') + ' ' + t.name)) : all;
const slow = (t) => t.ids.includes('DRV-11') || t.ids.includes('DRV-09');
const order = [...list.filter(slow), ...list.filter((t) => !slow(t))];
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
console.log(`held-out: ${ok} ok, ${bad} failed (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
process.exit(bad ? 1 : 0);
