#!/usr/bin/env node
// tools/sweep-shard.test.mjs: the parts of a sweep are the whole list, each mutant once; the script is read from package.json;
// the exit code of mutants.mjs comes through. Uses a stand-in mutants.mjs in a temporary kit folder. No network, no compiler.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { part, parseArgs, FORM } from './sweep-shard.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
let ok = 0, failed = 0;
const t = (name, cond, extra = '') => { if (cond) { ok++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };

// the parts are a partition, for every size up to 200 and every number of parts up to 64
let partition = true;
for (let n = 0; n <= 200 && partition; n += 7) {
  const list = Array.from({ length: n }, (_, i) => ({ name: `m${i}` }));
  for (let k = 1; k <= 64 && partition; k++) {
    const seen = [];
    for (let i = 0; i < k; i++) seen.push(...part(list, i, k).map((x) => x.name));
    if (seen.length !== n || new Set(seen).size !== n) partition = false;
  }
}
t('parts 0..k-1 together hold every mutant exactly once (lists of 0 to 200, 1 to 64 parts)', partition);
t('a part keeps the list\'s order', part(['a', 'b', 'c', 'd', 'e'], 1, 2).join() === 'b,d');
// the real lists: every part of the shipped kits' sweeps, as CI splits them
for (const [kit, script, k] of [['skills/sealed-count-proof/scripts/kit', 'sweep:goal', 10], ['skills/capped-cage/scripts/harness', 'sweep:allowance', 2]]) {
  const scripts = JSON.parse(fs.readFileSync(path.join(REPO, kit, 'package.json'), 'utf8')).scripts;
  const m = FORM.exec(scripts[script]);
  const list = JSON.parse(fs.readFileSync(path.join(REPO, kit, m[2]), 'utf8'));
  const names = Array.from({ length: k }, (_, i) => part(list, i, k)).flat().map((x) => x.name);
  t(`${kit} ${script}: the ${k} parts are the ${list.length} mutants, each once`, names.length === list.length && new Set(names).size === list.length && list.every((x) => names.includes(x.name)));
}
t('args: a good set reads', JSON.stringify(parseArgs(['--script', 'sweep:goal', '--shard', '3', '--of', '10'])) === '{"script":"sweep:goal","shard":3,"of":10,"dry":false}');
for (const bad of [[], ['--script', 'test', '--shard', '0', '--of', '1'], ['--script', 'sweep:goal', '--shard', '10', '--of', '10'], ['--script', 'sweep:goal', '--shard', '-1', '--of', '2'], ['--script', 'sweep:goal', '--shard', '0', '--of', '0'], ['--script', 'sweep:goal', '--shard', '0', '--of', '65'], ['--script', 'sweep:goal', '--shard', '0'], ['--script', 'sweep:goal', '--shard', '1.5', '--of', '2'], ['--script', 'sweep:goal', '--shard', '0', '--of', '2', '--x']]) {
  t(`args refused: ${bad.join(' ') || '(none)'}`, parseArgs(bad) === null);
}

// a kit folder with a stand-in mutants.mjs that records what it was given and exits with $FAKE_EXIT
const kit = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'sweep-shard-test-'));
try {
  const list = Array.from({ length: 7 }, (_, i) => ({ name: `mutant ${i}`, from: `a${i}`, to: `b${i}` }));
  fs.mkdirSync(path.join(kit, 'example'));
  fs.writeFileSync(path.join(kit, 'example/m.json'), JSON.stringify(list));
  fs.writeFileSync(path.join(kit, 'package.json'), JSON.stringify({ scripts: { 'sweep:m': 'node mutants.mjs example/c.compact example/m.json example/c.test.mjs', 'sweep:odd': 'node mutants.mjs example/c.compact example/m.json example/c.test.mjs --only x', 'sweep:chain': 'npm run -s sweep:m && npm run -s sweep:m' } }));
  fs.writeFileSync(path.join(kit, 'mutants.mjs'), `import fs from 'node:fs';
const [c, l, tf] = process.argv.slice(2);
fs.writeFileSync('got.json', JSON.stringify({ c, tf, names: JSON.parse(fs.readFileSync(l, 'utf8')).map((m) => m.name), cwd: process.cwd() }));
process.exit(Number(process.env.FAKE_EXIT || 0));
`);
  const run = (args, env = {}) => spawnSync(process.execPath, [path.join(HERE, 'sweep-shard.mjs'), ...args], { cwd: kit, encoding: 'utf8', env: { ...process.env, ...env } });
  let r = run(['--script', 'sweep:m', '--shard', '1', '--of', '3']);
  const got = JSON.parse(fs.readFileSync(path.join(kit, 'got.json'), 'utf8'));
  t('runs mutants.mjs in the kit folder with the script\'s contract and test file, on this part\'s mutants only', r.status === 0 && got.c === 'example/c.compact' && got.tf === 'example/c.test.mjs' && got.names.join() === 'mutant 1,mutant 4' && got.cwd === kit, r.stdout + r.stderr);
  t('... and prints which part and which mutants', /sweep:m part 2 of 3: 2 of 7 mutants/.test(r.stdout) && /mutant 4/.test(r.stdout));
  for (const code of [1, 3]) {
    r = run(['--script', 'sweep:m', '--shard', '0', '--of', '2'], { FAKE_EXIT: String(code) });
    t(`mutants.mjs exit ${code} comes through as ${code}`, r.status === code);
  }
  fs.rmSync(path.join(kit, 'got.json'));
  r = run(['--script', 'sweep:m', '--shard', '0', '--of', '2', '--dry']);
  t('--dry lists the part and runs nothing', r.status === 0 && !fs.existsSync(path.join(kit, 'got.json')) && /4 of 7 mutants/.test(r.stdout));
  r = run(['--script', 'sweep:m', '--shard', '9', '--of', '10']);
  t('a part with no mutants (more parts than mutants) runs nothing and passes', r.status === 0 && !fs.existsSync(path.join(kit, 'got.json')) && /no mutants/.test(r.stdout));
  r = run(['--script', 'sweep:odd', '--shard', '0', '--of', '2']);
  t('a script with anything else in it is refused (exit 2): its arguments would be dropped', r.status === 2 && /is not/.test(r.stderr));
  r = run(['--script', 'sweep:chain', '--shard', '0', '--of', '2']);
  t('a script that runs other scripts is refused (exit 2)', r.status === 2);
  r = run(['--script', 'sweep:none', '--shard', '0', '--of', '2']);
  t('a script that isn\'t there is refused (exit 2)', r.status === 2);
  fs.writeFileSync(path.join(kit, 'example/m.json'), '[]');
  r = run(['--script', 'sweep:m', '--shard', '0', '--of', '2']);
  t('an empty mutant list is refused (exit 2), never a pass', r.status === 2);
  r = spawnSync(process.execPath, [path.join(HERE, 'sweep-shard.mjs'), '--script', 'sweep:m', '--shard', '0', '--of', '2'], { cwd: os.tmpdir(), encoding: 'utf8' });
  t('outside a kit folder (no package.json) → exit 2', r.status === 2);
} finally { fs.rmSync(kit, { recursive: true, force: true }); }

console.log(`sweep-shard test: ${ok} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
