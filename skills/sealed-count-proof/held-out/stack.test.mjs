// Held-out test for the stack line (SCP-12). Offline only: the install and the compile are the run command's own steps.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { COMPILER } from '../scripts/kit/kit.mjs';

const KIT = new URL('../scripts/kit/', import.meta.url).pathname;
const { NODE_TEST_CONTEXT, ...cleanEnv } = process.env;   // so a nested `npm test` reports for itself

// covers: SCP-12@8931dd
test('SCP-12@8931dd stack: Node 22 or newer, Compact 0.37.0 (language 0.29), compact-runtime 0.22.0 and zkir-v3 3.2.1 as installed', () => {
  assert.ok(Number(process.versions.node.split('.')[0]) >= 22, process.versions.node);
  assert.equal(COMPILER, '0.37.0', 'the compiler the kit asks for');
  const v = spawnSync('compact', ['compile', '+0.37.0', '--version'], { encoding: 'utf8', env: cleanEnv });
  assert.equal(v.status, 0, v.stderr);
  assert.match(v.stdout, /^0\.37\.0\b/);
  const lang = spawnSync('compact', ['compile', '+0.37.0', '--language-version'], { encoding: 'utf8', env: cleanEnv });
  assert.match(lang.stdout, /^0\.29\b/);
  const ls = spawnSync('npm', ['ls', '--json'], { cwd: KIT, encoding: 'utf8', env: cleanEnv });
  const deps = JSON.parse(ls.stdout).dependencies;
  assert.equal(deps['@midnight-ntwrk/compact-runtime'].version, '0.22.0');
  assert.equal(deps['@midnightntwrk/zkir-v3'].version, '3.2.1');
});

// covers: SCP-12@8931dd
test('SCP-12@8931dd stack: npm test passes, with the 77 tests the README counts (tally 33, goal 44)', { timeout: 600_000 }, () => {
  const r = spawnSync('npm', ['test'], { cwd: KIT, encoding: 'utf8', env: cleanEnv, timeout: 590_000 });
  const out = `${r.stdout}\n${r.stderr}`;
  assert.equal(r.status, 0, out.split('\n').filter((l) => /✖|fail/.test(l)).slice(0, 20).join('\n'));
  assert.match(out, /ℹ fail 0/);
  const pass = Number((out.match(/ℹ pass (\d+)/) ?? [])[1]);
  assert.equal(pass, 77, `npm test ran ${pass} passing tests; the README says 77`);
});
