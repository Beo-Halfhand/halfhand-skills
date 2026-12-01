// mutants.test.mjs: the sweep's rule for runs that say nothing, without the compiler or a chain. A fake `compact` on PATH copies
// the source into the build folder, and a fake test file reads a MODE= line from it to decide how to behave on each of its
// runs: pass, fail, sleep past the first time limit, or die without a named test failing. A run that times out, is killed or
// dies is inconclusive, never a verdict: it is run again (the first run has the short limit, later ones the long limit), up to
// MUTANT_ATTEMPTS runs (3). A mutant that never gets a conclusive run is "inconclusive" and the sweep exits 3 (infrastructure),
// not 1: it is not counted as caught, alive or broken. mutants.mjs is the same bytes in capped-cage (tools/check.mjs rule 6),
// so this covers both copies.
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
// Each mode says what run n of it does. "fails" = the test "the rule holds" fails on its own check (a real catch).
// die: the test file exits before any test is named (as a file that fails to load, or a crash), with a line to find in the log
const die = () => { console.log('BOOM run ' + n + ' of ' + mode); process.exit(1); };
if (mode === 'die-always' || (mode === 'die-once-fail' && n === 1) || (mode === 'die-once-pass' && n === 1) || (mode === 'slow-die-fail' && n === 2)) die();
// kill: the test runner itself is killed by a signal (the test file runs in a child of node --test)
if (mode === 'kill-once-fail' && n === 1) { process.kill(process.ppid, 'SIGKILL'); await sleep(${NEVER}); }
// kit-infra: the kit says it failed on its own (the line the kit prints), and a named test fails because of it
const infra = mode === 'infra-always' || (mode === 'infra-once-fail' && n === 1);
if (infra) console.log('${'[kit-infra]'} the checker could not start');
// slow: sleeps past the first limit (3 s) but inside the later one (10 s); says so first, for the log tail
const slow = (mode.startsWith('slow-once') && n === 1) || (mode === 'slow-die-fail' && n === 1) || mode === 'slow-always-fail';
if (slow) console.log('SLOW run ' + n + ' of ' + mode);
// one test's own limit: a test that runs past it fails as testTimeoutFailure
const ownLimit = mode === 'test-timeout' || mode === 'test-timeout-and-fail' || (mode === 'test-timeout-once-fail' && n === 1);
test('a slow step with its own limit', { timeout: ownLimit ? 200 : 60000 }, async () => { if (ownLimit) await sleep(600); });
// cancel: a parent runs past its own limit while its subtest is still going, so the subtest is cancelledByParent
const cancel = mode === 'cancel-once-fail' && n === 1;
test('a parent with a subtest', { timeout: cancel ? 200 : 60000 }, async (t) => { await t.test('a subtest', async () => { if (cancel) await sleep(600); }); });
const passes = mode === 'pass' || mode === 'slow-once-pass' || mode === 'die-once-pass' || mode === 'test-timeout' || (n === 1 && (mode === 'test-timeout-once-fail' || mode === 'cancel-once-fail'));
test('the rule holds', async () => {
  if (slow) await sleep(${SLOW});
  if (mode === 'never-finishes') await sleep(${NEVER});
  assert.ok(passes && !infra, infra ? 'the checker could not start' : 'the mutant broke the rule');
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
  assert.match(r.out, /needed more than one run: slow then caught \(2 runs: timed out after 3 s; then conclusive\)/);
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

test('a mutant that times out on every run is inconclusive: the sweep exits 3 (infrastructure), never caught and never broken', () => {
  const r = sweep('never', [['never finishes', 'never-finishes']]);
  assert.equal(r.runs('never-finishes'), 3, 'run three times: the first run, then two more with the long limit');
  assert.match(r.out, /^INCONCL never finishes$/m);
  assert.doesNotMatch(r.out, /^(caught|BROKE)/m);
  assert.match(r.out, /never finishes: 3 runs, none conclusive \(timed out after 3 s; timed out after 10 s; timed out after 10 s\)/);
  assert.match(r.out, /0 caught · 0 equivalent · 0 alive · 0 broken · 1 inconclusive/);
  assert.match(r.out, /^INCONCLUSIVE: /m);
  assert.doesNotMatch(r.out, /^(PASS|FAILED)/m);
  assert.equal(r.status, 3, r.out);
  // the timed-out runs' test processes were killed, not left running next to the next run or after the sweep
  const pids = r.pids('never-finishes');
  assert.equal(pids.length, 3);
  for (const pid of pids) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, `test process ${pid} is still running`);
});

test('a run after a timeout that dies without a named failing test is inconclusive too, and run again; the next conclusive run is the verdict', () => {
  // CI run 46548059116: "the seal ignores the nonce" timed out, its rerun ended code 1 with no named test, and the sweep failed it as broken
  const r = sweep('slow-die', [['slow, dies, then caught', 'slow-die-fail']]);
  assert.equal(r.runs('slow-die-fail'), 3, r.out);
  assert.match(r.out, /^caught {2}slow, dies, then caught$/m);
  assert.doesNotMatch(r.out, /^BROKE/m);
  assert.match(r.out, /1 mutants · 1 caught · 0 equivalent · 0 alive · 0 broken · 0 inconclusive/);
  assert.equal(r.status, 0, r.out);
});

test('an inconclusive run prints why: the last lines of its output are in the sweep log', () => {
  const r = sweep('slow-die-log', [['slow, dies, then caught', 'slow-die-fail']]);
  assert.match(r.out, /^inconcl slow, dies, then caught \(run 2 of 3\): the test run ended with code 1 and no named test failing/m);
  assert.match(r.out, /BOOM run 2 of slow-die-fail/);
  assert.equal(r.status, 0, r.out);
});

test('a first run that dies without a named failing test (no timeout) is run again, not judged', () => {
  const r = sweep('die-once', [['dies, then caught', 'die-once-fail']]);
  assert.equal(r.runs('die-once-fail'), 2, r.out);
  assert.match(r.out, /^caught {2}dies, then caught$/m);
  assert.equal(r.status, 0, r.out);
});

test('a test file that dies on every run is inconclusive (exit 3) after three quick runs', () => {
  const r = sweep('die-always', [['always dies', 'die-always']]);
  assert.equal(r.runs('die-always'), 3, r.out);
  assert.match(r.out, /^INCONCL always dies$/m);
  assert.equal(r.status, 3, r.out);
});

test('a real verdict still wins: an alive mutant fails the sweep (exit 1) even when another is inconclusive, and both are listed', () => {
  const r = sweep('alive-and-inconclusive', [['always dies', 'die-always'], ['nothing notices', 'pass']]);
  assert.match(r.out, /0 caught · 0 equivalent · 1 alive · 0 broken · 1 inconclusive/);
  assert.match(r.out, /alive: nothing notices/);
  assert.match(r.out, /inconclusive \(no conclusive run; not a verdict\): always dies/);
  assert.match(r.out, /^FAILED: /m);
  assert.equal(r.status, 1, r.out);
});

test('a run whose only failing test hit its own time limit (testTimeoutFailure) is inconclusive, never caught', () => {
  const r = sweep('test-timeout', [['a test runs past its own limit', 'test-timeout']]);
  assert.equal(r.runs('test-timeout'), 3, r.out);
  assert.doesNotMatch(r.out, /^caught/m);
  assert.match(r.out, /^inconcl a test runs past its own limit \(run 1 of 3\): a test hit its own time limit or was cancelled, and no test failed on its own: a slow step with its own limit/m);
  assert.match(r.out, /^INCONCL a test runs past its own limit$/m);
  assert.equal(r.status, 3, r.out);
});

test('after a run with only a per-test timeout, the next run with a real failing test is the verdict (caught)', () => {
  const r = sweep('test-timeout-once', [['per-test timeout, then caught', 'test-timeout-once-fail']]);
  assert.equal(r.runs('test-timeout-once-fail'), 2, r.out);
  assert.match(r.out, /^caught {2}per-test timeout, then caught$/m);
  assert.equal(r.status, 0, r.out);
});

test('a run where the kit reported its own failure ([kit-infra]) is not a catch even with a named test failing; the next normal run is the verdict', () => {
  const r = sweep('infra-once', [['kit fails once, then caught', 'infra-once-fail']]);
  assert.equal(r.runs('infra-once-fail'), 2, r.out);
  assert.match(r.out, /^inconcl kit fails once, then caught \(run 1 of 3\): the kit reported a failure of its own \(\[kit-infra\]\)/m);
  assert.match(r.out, /\(run 1 of 3\): the kit reported[^\n]*\n {8}last lines of that run:\n(?: {8}\| .*\n)*? {8}\| .*the checker could not start/, 'the tail of the [kit-infra] run is printed too');
  assert.match(r.out, /^caught {2}kit fails once, then caught$/m);
  assert.equal(r.status, 0, r.out);
});

test('a kit that fails on every run leaves the mutant inconclusive (exit 3), never caught', () => {
  const r = sweep('infra-always', [['kit always fails', 'infra-always']]);
  assert.equal(r.runs('infra-always'), 3, r.out);
  assert.match(r.out, /^INCONCL kit always fails$/m);
  assert.doesNotMatch(r.out, /^caught/m);
  assert.equal(r.status, 3, r.out);
});

test('a per-test timeout next to a real failure is still a catch: only a run whose failures are all timeouts or cancellations says nothing', () => {
  const r = sweep('timeout-and-fail', [['a timeout and a real failure', 'test-timeout-and-fail']]);
  assert.equal(r.runs('test-timeout-and-fail'), 1, r.out);
  assert.match(r.out, /^caught {2}a timeout and a real failure$/m);
  assert.equal(r.status, 0, r.out);
});

test('a run whose only failures are a parent past its own limit and its cancelled subtest (cancelledByParent) is run again, not caught', () => {
  const r = sweep('cancel-once', [['cancelled once, then caught', 'cancel-once-fail']]);
  assert.equal(r.runs('cancel-once-fail'), 2, r.out);
  assert.match(r.out, /^inconcl cancelled once, then caught \(run 1 of 3\): a test hit its own time limit or was cancelled, and no test failed on its own/m);
  assert.match(r.out, /^caught {2}cancelled once, then caught$/m);
  assert.equal(r.status, 0, r.out);
});

test('a run whose test runner is killed by a signal is run again, not judged', () => {
  const r = sweep('kill-once', [['killed once, then caught', 'kill-once-fail']]);
  assert.equal(r.runs('kill-once-fail'), 2, r.out);
  assert.match(r.out, /^inconcl killed once, then caught \(run 1 of 3\): the test run was killed \(SIGKILL\)/m);
  assert.match(r.out, /^caught {2}killed once, then caught$/m);
  assert.equal(r.status, 0, r.out);
  for (const pid of r.pids('kill-once-fail')) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, `test process ${pid} is still running`);
});

test('runs after the first get the long limit: a run of 6 s times out under the 3 s limit, then finishes under the 10 s one', () => {
  const r = sweep('slow-always', [['always 6 s, then fails', 'slow-always-fail']]);
  assert.equal(r.runs('slow-always-fail'), 2, r.out);
  assert.match(r.out, /^caught {2}always 6 s, then fails$/m);
  assert.equal(r.status, 0, r.out);
});

test('a timed-out run prints its last lines too', () => {
  const r = sweep('slow-log', [['slow then caught', 'slow-once-fail']]);
  assert.match(r.out, /^timeout slow then caught after 3 s: running it once more with 10 s\n {8}last lines of that run:\n(?: {8}\| .*\n)*? {8}\| .*SLOW run 1 of slow-once-fail/m);
  assert.equal(r.status, 0, r.out);
});

test('a broken mutation list fails the sweep with exit 1 even when another mutant is inconclusive', () => {
  const r = sweep('broken-and-inconclusive', [['always dies', 'die-always'], ['not in the contract', 'fail', { from: 'NOT THERE' }]]);
  assert.match(r.out, /0 alive · 1 broken · 1 inconclusive/);
  assert.match(r.out, /^FAILED: /m);
  assert.equal(r.status, 1, r.out);
});

test('a mutant marked equivalent that is caught fails the sweep with exit 1 even when another is inconclusive', () => {
  const r = sweep('wrong-and-inconclusive', [['always dies', 'die-always'], ['said to change nothing', 'fail', { equivalent: 'a wrong reason' }]]);
  assert.match(r.out, /marked wrongly \(fix the list\): said to change nothing/);
  assert.match(r.out, /1 inconclusive/);
  assert.match(r.out, /^FAILED: /m);
  assert.equal(r.status, 1, r.out);
});

test('a baseline that dies on every run, without a named failing test, is inconclusive (exit 3), not a red baseline', () => {
  const r = sweep('base-die', [['quick catch', 'fail']], { base: 'die-always' });
  assert.equal(r.runs('die-always'), 3, r.out);
  assert.match(r.out, /^INCONCLUSIVE: the unchanged contract's test run never ended conclusively \(3 runs\)/m);
  assert.doesNotMatch(r.out, /tests fail against the unchanged contract/);
  assert.equal(r.runs('fail'), 0, 'no mutant ran');
  assert.equal(r.status, 3, r.out);
});

test('a baseline that dies once and then passes counts, and the mutants run', () => {
  const r = sweep('base-die-once', [['quick catch', 'fail']], { base: 'die-once-pass' });
  assert.equal(r.runs('die-once-pass'), 2, r.out);
  assert.match(r.out, /^baseline: the tests pass/m);
  assert.match(r.out, /^caught {2}quick catch$/m);
  assert.equal(r.status, 0, r.out);
});

test('MUTANT_ATTEMPTS=10 is allowed and gives ten runs', () => {
  const r = sweep('attempts-10', [['always dies', 'die-always']], { env: { MUTANT_ATTEMPTS: '10' } });
  assert.equal(r.runs('die-always'), 10, r.out);
  assert.equal(r.status, 3, r.out);
});

test('MUTANT_ATTEMPTS sets the number of runs', () => {
  const r = sweep('attempts-2', [['always dies', 'die-always']], { env: { MUTANT_ATTEMPTS: '2' } });
  assert.equal(r.runs('die-always'), 2, r.out);
  assert.equal(r.status, 3, r.out);
});

test('a baseline with no conclusive run stops the sweep as inconclusive (exit 3), and no mutant runs', () => {
  const r = sweep('base-never', [['quick catch', 'fail']], { base: 'never-finishes' });
  assert.equal(r.runs('never-finishes'), 3, r.out);
  assert.match(r.out, /^INCONCLUSIVE: the unchanged contract's test run never ended conclusively \(3 runs\)/m);
  assert.equal(r.runs('fail'), 0, 'no mutant ran');
  assert.equal(r.status, 3, r.out);
});

test('a baseline that fails a named test is a red baseline (exit 1), not inconclusive', () => {
  const r = sweep('base-red', [['quick catch', 'pass']], { base: 'fail' });
  assert.equal(r.runs('fail'), 1, r.out);
  assert.match(r.out, /FAILED: the tests fail against the unchanged contract/);
  assert.equal(r.runs('pass'), 0, 'no mutant ran after a red baseline');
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
  for (const env of [{ MUTANT_TIMEOUT_MS: '1.5' }, { MUTANT_RETRY_TIMEOUT_MS: '-1' }, { MUTANT_RETRY_TIMEOUT_MS: String(FIRST) }, { MUTANT_RETRY_TIMEOUT_MS: '2147483648' }, { MUTANT_ATTEMPTS: '1' }, { MUTANT_ATTEMPTS: '11' }, { MUTANT_ATTEMPTS: 'two' }]) {
    const r = sweep(`bad-${Object.values(env)[0]}`, [['quick catch', 'fail']], { env });
    assert.equal(r.status, 2, `${JSON.stringify(env)}: ${r.out}`);
    assert.equal(r.runs('pass'), 0, 'nothing ran');
  }
});
