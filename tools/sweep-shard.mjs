#!/usr/bin/env node
// tools/sweep-shard.mjs: run one part of a kit's mutant sweep, so CI can run the parts side by side.
//
//   node <repo>/tools/sweep-shard.mjs --script sweep:goal --shard <index> --of <total>
//
// Run it in the kit's folder (where package.json and mutants.mjs are). It reads the npm script named by --script, which must
// be exactly  node mutants.mjs <contract> <mutations.json> <test file> , writes the mutants whose place in the list leaves
// <index> when divided by <total> to a temporary list, and runs  node mutants.mjs <contract> <that list> <test file>  with
// it, passing its output and exit code through (mutants.mjs: 0 all caught, 1 a verdict failed, 3 inconclusive). So the
// parts 0 .. total-1 together are the whole list, each mutant in exactly one part, with nothing in mutants.mjs changed and
// no copy of the script's arguments in the workflow. In CI, index and total come from the matrix (strategy.job-index and
// strategy.job-total), so the parts always cover the list. Each part runs the unchanged contract first, as a full sweep does.
// --dry prints the part's mutants and runs nothing. Exit 2 = usage, or a script that isn't of that form.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const FORM = /^node mutants\.mjs ([\w./-]+\.compact) ([\w./-]+\.json) ([\w./-]+\.m?js)$/;

/** part(list, index, total) -> the entries whose position % total === index, in list order */
export function part(list, index, total) {
  return list.filter((_, i) => i % total === index);
}
export function parseArgs(argv) {
  const a = { script: '', shard: NaN, of: NaN, dry: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--dry') a.dry = true;
    else if (k === '--script' || k === '--shard' || k === '--of') {
      const v = argv[++i];
      if (v === undefined) return null;
      if (k === '--script') a.script = v; else a[k.slice(2)] = /^\d{1,3}$/.test(v) ? Number(v) : NaN;
    } else return null;
  }
  if (!/^sweep:[a-z0-9-]+$/.test(a.script) || !Number.isInteger(a.of) || a.of < 1 || a.of > 64 || !Number.isInteger(a.shard) || a.shard < 0 || a.shard >= a.of) return null;
  return a;
}

function main() {
  const a = parseArgs(process.argv.slice(2));
  if (!a) { console.error('usage: node tools/sweep-shard.mjs --script sweep:<name> --shard <0..total-1> --of <1..64> [--dry]   (run in the kit folder)'); process.exit(2); }
  const kit = process.cwd();
  let scripts;
  try { scripts = JSON.parse(fs.readFileSync(path.join(kit, 'package.json'), 'utf8')).scripts || {}; } catch (e) { console.error(`sweep-shard: no readable package.json here (${kit}): ${e.message}`); process.exit(2); }
  const m = FORM.exec(String(scripts[a.script] || ''));
  if (!m) { console.error(`sweep-shard: the script ${a.script} is not  node mutants.mjs <contract> <mutations.json> <test file>  (it is: ${JSON.stringify(scripts[a.script] ?? null)})`); process.exit(2); }
  const [, contract, listFile, testFile] = m;
  let list;
  try { list = JSON.parse(fs.readFileSync(path.join(kit, listFile), 'utf8')); } catch (e) { console.error(`sweep-shard: ${listFile}: ${e.message}`); process.exit(2); }
  if (!Array.isArray(list) || !list.length) { console.error(`sweep-shard: ${listFile} is not a list of mutants`); process.exit(2); }
  const mine = part(list, a.shard, a.of);
  console.log(`sweep-shard: ${a.script} part ${a.shard + 1} of ${a.of}: ${mine.length} of ${list.length} mutants (list positions ${a.shard + 1}, ${a.shard + 1 + a.of}, ... counting from 1)`);
  for (const x of mine) console.log(`  ${x.name}`);
  if (a.dry) process.exit(0);
  if (!mine.length) { console.log('sweep-shard: this part has no mutants (more parts than mutants); nothing to run'); process.exit(0); }
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'sweep-shard-'));
  const sub = path.join(dir, path.basename(listFile));
  fs.writeFileSync(sub, JSON.stringify(mine, null, 2) + '\n');
  const r = spawnSync(process.execPath, ['mutants.mjs', contract, sub, testFile], { cwd: kit, stdio: 'inherit' });
  fs.rmSync(dir, { recursive: true, force: true });
  if (r.error) { console.error(`sweep-shard: could not start mutants.mjs: ${r.error.message}`); process.exit(1); }
  process.exit(r.status === null ? 1 : r.status);
}

if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))) main();
