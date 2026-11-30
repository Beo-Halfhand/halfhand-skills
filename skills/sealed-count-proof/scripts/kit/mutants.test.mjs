// mutants.test.mjs: the sweep's timeout rule, without the compiler or a chain. A fake `compact` on PATH copies the source into
// the build folder, and a fake test file reads a MODE= line from it to decide how to behave: pass, fail, or sleep past the
// first time limit. A timeout is never a verdict: a run that times out is run once more with the longer limit, and a mutant
// that times out twice is broken (the sweep fails), never caught. mutants.mjs is the same bytes in capped-cage (tools/check.mjs
// rule 6), so this covers both copies.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const MUTANTS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'mutants.mjs');
const FIRST = 3000, RETRY = 10000;         // the two limits for these runs (ms); a quick run takes about 0.3 s
const SLOW = 6000, NEVER = 60000;           // over the first limit but under the retry; far over both

const tmp = mkdtempSync(path.join(tmpdir(), 'mutants-test-'));
test.after(() => rmSync(tmp, { recursive: true, force: true }));
const bin = path.join(tmp, 'bin');
mkdirSync(bin);
writeFileSync(path.join(bin, 'compact'), '#!/bin/sh\n# compact compile +<version> --skip-zk <source> <out>\nmkdir -p "$5" && cp "$4" "$5/src"\n');
chmodSync(path.join(bin, 'compact'), 0o755);
const fakeTests = path.join(tmp, 'fake.test.mjs');
writeFileSync(fakeTests, `import assert from 'node:assert/strict';
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
const mode = readFileSync(path.join(process.env.BUILD, 'src'), 'utf8').match(/MODE=(\\S+)/)[1];
const runs = path.join(process.env.STATE, mode);
appendFileSync(runs, 'x');
appendFileSync(runs + '.pids', process.pid + '\\n');
const n = readFileSync(runs, 'utf8').length;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
test('the rule holds', async () => {
  if (mode.startsWith('slow-once') && n === 1) await sleep(${SLOW});
  if (mode === 'never-finishes') await sleep(${NEVER});
  assert.ok(mode === 'pass' || mode === 'slow-once-pass', 'the mutant broke the rule');
});
`);

function sweep(name, mutations, { base = 'pass', env = {} } = {}) {
  const dir = path.join(tmp, name), state = path.join(dir, 'state');
  mkdirSync(state, { recursive: true });
  writeFileSync(path.join(dir, 'c.compact'), `// MODE=${base}\n`);
  writeFileSync(path.join(dir, 'm.json'), JSON.stringify(mutations.map(([n, to, extra]) => ({ name: n, from: `MODE=${base}`, to: `MODE=${to}`, ...extra }))));
  // node --test passes NODE_TEST_CONTEXT to its children; the sweep's own node --test must not inherit it (as held-out/sweep.test.mjs)
  const { NODE_TEST_CONTEXT, ...clean } = process.env;
  const r = spawnSync(process.execPath, [MUTANTS, path.join(dir, 'c.compact'), path.join(dir, 'm.json'), fakeTests], {
    encoding: 'utf8',
    env: { ...clean, PATH: `${bin}${path.delimiter}${process.env.PATH}`, STATE: state, MUTANT_TIMEOUT_MS: String(FIRST), MUTANT_RETRY_TIMEOUT_MS: String(RETRY), ...env },
  });
  const runs = (mode) => (existsSync(path.join(state, mode)) ? readFileSync(path.join(state, mode), 'utf8').length : 0);
  const pids = (mode) => (existsSync(path.join(state, `${mode}.pids`)) ? readFileSync(path.join(state, `${mode}.pids`), 'utf8').split('\n').filter(Boolean).map(Number) : []);
  return { status: r.status, out: `${r.stdout}${r.stderr}`, runs, pids };
}

test('a mutant that times out once is run again with the longer limit, and the second run is the verdict (caught)', () => {
  const r = sweep('once-caught', [['slow then caught', 'slow-once-fail']]);
  assert.equal(r.runs('slow-once-fail'), 2, r.out);
  assert.match(r.out, /^timeout slow then caught after 3 s: running it once more with 10 s$/m);
  assert.match(r.out, /^caught {2}slow then caught$/m);
  assert.match(r.out, /timed out once, run again with the longer limit: slow then caught/);
  assert.match(r.out, /1 mutants · 1 caught · 0 equivalent · 0 alive · 0 broken/);
  assert.equal(r.status, 0, r.out);
});

test('a mutant that times out once and then passes is alive, not caught: the timeout did not count', () => {
  const r = sweep('once-alive', [['slow then passes', 'slow-once-pass']]);
  assert.equal(r.runs('slow-once-pass'), 2, r.out);
  assert.match(r.out, /^ALIVE {3}slow then passes$/m);
  assert.match(r.out, /0 caught · 0 equivalent · 1 alive · 0 broken/);
  assert.equal(r.status, 1, r.out);
});

test('a mutant that times out twice is broken and fails the sweep; it is never counted as caught', () => {
  const r = sweep('twice', [['never finishes', 'never-finishes']]);
  assert.equal(r.runs('never-finishes'), 2, 'run exactly twice: once, then one retry');
  assert.match(r.out, /^BROKE {3}never finishes$/m);
  assert.doesNotMatch(r.out, /^caught/m);
  assert.match(r.out, /never finishes: timed out twice \(3 s, then 10 s\): a timeout is never a verdict/);
  assert.match(r.out, /0 caught · 0 equivalent · 0 alive · 1 broken/);
  assert.equal(r.status, 1, r.out);
  // the timed-out runs' test processes were killed, not left running next to the retry or after the sweep
  const pids = r.pids('never-finishes');
  assert.equal(pids.length, 2);
  for (const pid of pids) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, `test process ${pid} is still running`);
});

test('a baseline that times out twice fails the sweep and says so', () => {
  const r = sweep('base-twice', [['quick catch', 'fail']], { base: 'never-finishes' });
  assert.equal(r.runs('never-finishes'), 2, r.out);
  assert.match(r.out, /FAILED: the unchanged contract's test run timed out twice/);
  assert.equal(r.runs('fail'), 0, 'no mutant ran');
  assert.equal(r.status, 1, r.out);
});

test('a mutant that ends inside the first limit is run once (no retry)', () => {
  const r = sweep('quick', [['quick catch', 'fail']]);
  assert.equal(r.runs('fail'), 1, r.out);
  assert.doesNotMatch(r.out, /^timeout/m);
  assert.equal(r.status, 0, r.out);
});

test('the unchanged contract gets the same retry: a baseline that times out once and then passes counts', () => {
  const r = sweep('base-once', [['quick catch', 'fail']], { base: 'slow-once-pass' });
  assert.equal(r.runs('slow-once-pass'), 2, r.out);
  assert.match(r.out, /^timeout the unchanged contract after 3 s/m);
  assert.match(r.out, /^baseline: the tests pass/m);
  assert.equal(r.status, 0, r.out);
});

test('a bad or too short limit stops the sweep before it runs (exit 2)', () => {
  for (const env of [{ MUTANT_TIMEOUT_MS: '1.5' }, { MUTANT_RETRY_TIMEOUT_MS: '-1' }, { MUTANT_RETRY_TIMEOUT_MS: String(FIRST) }, { MUTANT_RETRY_TIMEOUT_MS: '2147483648' }]) {
    const r = sweep(`bad-${Object.values(env)[0]}`, [['quick catch', 'fail']], { env });
    assert.equal(r.status, 2, `${JSON.stringify(env)}: ${r.out}`);
    assert.equal(r.runs('pass'), 0, 'nothing ran');
  }
});
