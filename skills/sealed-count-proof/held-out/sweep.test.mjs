// Held-out tests for the mutant sweep (SCP-04), run against a small contract of our own (held-out/sweep/mini.compact),
// since the examples' sources may not be read to write mutations for them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';

const KIT = new URL('../scripts/kit/', import.meta.url).pathname;
const SRC = new URL('./sweep/mini.compact', import.meta.url).pathname;
const SPEC = new URL('./sweep/mini.spec.mjs', import.meta.url).pathname;
const TMP = new URL(`./.scratch-sweep-${process.pid}/`, import.meta.url).pathname;
mkdirSync(TMP, { recursive: true });
process.on('exit', () => rmSync(TMP, { recursive: true, force: true }));

const OWNER_GONE = { name: 'owner check gone', from: '  assert(keyId(ownerKey()) == owner, "owner only");', to: '' };
const BOUND_4 = { name: 'bound 3 becomes 4', from: 'assert(n <= 3, "too big");', to: 'assert(n <= 4, "too big");' };
const TAG = { name: 'domain tag changed', from: 'pad(32, "mini:key:v1")', to: 'pad(32, "mini:key:v2")' };   // no test can see this

let n = 0;
function sweep(mutations, env = {}) {
  const file = `${TMP}m${n++}.json`;
  writeFileSync(file, JSON.stringify(mutations));
  // node --test passes NODE_TEST_CONTEXT to its children; a sweep started from inside a test must not inherit it, or the
  // sweep's own test runs report to this runner instead of failing for themselves.
  const { NODE_TEST_CONTEXT, ...clean } = process.env;
  const r = spawnSync(process.execPath, ['mutants.mjs', SRC, file, SPEC], { cwd: KIT, encoding: 'utf8', env: { ...clean, ...env }, timeout: 300_000 });
  return { status: r.status, out: `${r.stdout}\n${r.stderr}` };
}
const passed = (r) => r.status === 0 && /PASS/.test(r.out);

// covers: SCP-04@0f9f29
test('SCP-04@0f9f29 sweep: every mutant caught by a failing test passes; one that no test catches fails the run', { timeout: 300_000 }, () => {
  const good = sweep([OWNER_GONE, BOUND_4]);
  assert.ok(passed(good), good.out);
  assert.match(good.out, /2 caught/);
  const alive = sweep([OWNER_GONE, TAG]);
  assert.equal(passed(alive), false, alive.out);
  assert.notEqual(alive.status, 0);
  assert.match(alive.out, /1 alive/);
});

// covers: SCP-04@0f9f29
test('SCP-04@0f9f29 sweep: "equivalent" with a reason passes a mutant nobody catches; on a caught mutant, or with an empty reason, it fails', { timeout: 300_000 }, () => {
  const ok = sweep([{ ...TAG, equivalent: 'every test computes the key id with the build\'s own keyId, so the tag cannot be seen' }]);
  assert.ok(passed(ok), ok.out);
  assert.match(ok.out, /1 equivalent/);
  const wrong = sweep([{ ...BOUND_4, equivalent: 'a wrong reason' }]);
  assert.equal(passed(wrong), false, `a caught mutant marked equivalent:\n${wrong.out}`);
  const empty = sweep([{ ...TAG, equivalent: '' }]);
  assert.equal(passed(empty), false, `"equivalent" with no reason:\n${empty.out}`);
});

// covers: SCP-04@0f9f29
test('SCP-04@0f9f29 sweep: a mutant that does not compile fails the run unless marked compileError with a pattern its compile error matches; a pattern it does not match fails too', { timeout: 300_000 }, () => {
  const bad = { name: 'not Compact', from: 'count.increment(disclose(n));', to: 'count.increment(disclose(n)) +;' };
  const r = sweep([OWNER_GONE, bad]);
  assert.equal(passed(r), false, r.out);
  // The sweep reads compileError as a pattern for the compiler's message (seen in its output), not as free text.
  const marked = sweep([OWNER_GONE, { ...bad, compileError: 'parse error' }]);
  assert.ok(passed(marked), marked.out);
  const misread = sweep([OWNER_GONE, { ...bad, compileError: 'disclosure' }]);
  assert.equal(passed(misread), false, `marked compileError for a reason the compiler did not give:\n${misread.out}`);
});

// covers: SCP-04@0f9f29
test('SCP-04@0f9f29 sweep: a test run that dies (exit without a failing test, or killed) is never a catch', { timeout: 300_000 }, () => {
  for (const mode of ['die', 'kill']) {
    const r = sweep([BOUND_4], { MINI_MODE: mode });
    assert.equal(passed(r), false, `${mode}:\n${r.out}`);
    assert.notEqual(r.status, 0);
  }
});

// covers: SCP-04@0f9f29
test('SCP-04@0f9f29 sweep: a test that fails only because the kit failed (a checker that cannot start: [kit-infra]) is not a catch', { timeout: 300_000 }, () => {
  const r = sweep([BOUND_4], { MINI_MODE: 'kitfail' });
  assert.equal(passed(r), false, r.out);
  assert.notEqual(r.status, 0);
});

// covers: SCP-04@0f9f29
test('SCP-04@0f9f29 sweep: a change that no longer applies (not in the source, or in it twice) and a red baseline each fail the run', { timeout: 300_000 }, () => {
  const missing = sweep([OWNER_GONE, { name: 'not there', from: 'assert(n <= 7, "too big");', to: '' }]);
  assert.equal(passed(missing), false, missing.out);
  const twice = sweep([OWNER_GONE, { name: 'twice', from: 'assert(', to: 'assert (' }]);
  assert.equal(passed(twice), false, twice.out);
  const red = sweep([OWNER_GONE], { MINI_MODE: 'red' });
  assert.equal(passed(red), false, red.out);
  assert.notEqual(red.status, 0);
});
