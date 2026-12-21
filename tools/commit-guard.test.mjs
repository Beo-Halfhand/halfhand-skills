#!/usr/bin/env node
// tools/commit-guard.test.mjs: the commit guard on a made-up repo. No network.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { guard, commitProblems } from './commit-guard.mjs';

let ok = 0, failed = 0;
const t = (name, cond, extra = '') => { if (cond) { ok++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'commit-guard-test-'));
const g = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const put = (f, s) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), s); };
const commit = (m) => { g('add', '-A'); g('commit', '-q', '--allow-empty', '-m', m); return g('rev-parse', 'HEAD').trim(); };
const only = (sha) => guard(dir, `${sha}^..${sha}`)[0];
try {
  g('init', '-q', '-b', 'main'); g('config', 'user.name', 'T'); g('config', 'user.email', '1+t@users.noreply.github.com');
  put('skills/a/scripts/selftest.mjs', "t('one', x);\nt('two', y);\ncheck('three', z);\n");
  put('skills/a/held-out/cases.mjs', "t('held', 1);\n"); put('skills/a/scripts/a.mjs', 'export const a = 1;\n');
  commit('start');
  put('skills/a/scripts/a.mjs', 'export const a = 2;\n');
  t('a code change alone is fine', only(commit('code')).problems.length === 0);
  put('skills/a/scripts/selftest.mjs', "t('one', x);\nt('two', y);\ncheck('three', z);\neq('four', w, 1);\n");
  t('adding an assertion to an EXISTING test file needs the review too (lines can be added to switch a test off)', /an existing test file changed \(0 line\(s\) changed or removed; 1 added\)/.test(only(commit('more')).problems.join()));
  put('skills/a/scripts/selftest.mjs', "t('one', x);\nt('two', true);\ncheck('three', z);\neq('four', w, 1);\n");
  t('changing an assertion in place is refused (t(x, cond) → t(x, true) is a loosened check)', /changed or removed, 1 of them assertions/.test(only(commit('edit')).problems.join()));
  put('skills/a/scripts/selftest.mjs', "t('one', x);\nt('two', true);\ncheck('three', z);\neq('four', w, 1);\n// t('padding')\n");
  t('... including a comment added to it', /an existing test file changed/.test(only(commit('pad')).problems.join()));
  put('skills/a/scripts/selftest.mjs', "t('one', x);\n");
  const lo = only(commit('fewer'));
  t('removing assertions is refused', lo.problems.length === 1 && /3 of them assertions/.test(lo.problems[0]), JSON.stringify(lo));
  put('skills/a/held-out/cases.mjs', "t('held', 2);\n");
  t('touching held-out/ is refused', /held-out test changed/.test(only(commit('held')).problems.join()));
  fs.rmSync(path.join(dir, 'skills/a/scripts/selftest.mjs'));
  t('deleting a test file is refused', /a test file was deleted/.test(only(commit('gone')).problems.join()));
  put('skills/a/held-out/cases.mjs', "t('held', 3);\n");
  t('... unless the message has a Reviewed-by-spec: line', only(commit('held again\n\nReviewed-by-spec: an agent shown only the README and this test')).problems.length === 0);
  put('skills/a/held-out/cases.mjs', "t('held', 4);\n");
  t('"Reviewed-by-spec:" with nobody named does not count', only(commit('held\n\nReviewed-by-spec:')).problems.length >= 1);
  put('skills/a/tests/x.test.js', "test('a', () => { expect(1).toBe(1); });\n"); commit('add a test');
  g('mv', 'skills/a/tests/x.test.js', 'skills/a/tests/y.test.js');
  t('renaming a test is not a deletion', only(commit('rename')).problems.length === 0);
  // first outside review, 11-29
  put('skills/a/scripts/selftest2.mjs', "t('a', 1);\nt('b', 2);\nt('c', 3);\n"); commit('s2');
  g('mv', 'skills/a/scripts/selftest2.mjs', 'skills/a/scripts/helpers.mjs');
  t('a test moved to a path that isn\'t a test is refused', /moved to a path that isn't a test/.test(only(commit('hide')).problems.join()));
  put('skills/a/held-out/b.mjs', "t('x', 1);\n"); commit('held b\n\nReviewed-by-spec: r');
  g('mv', 'skills/a/held-out/b.mjs', 'skills/a/b.mjs');
  t('a file moved out of held-out/ is refused', /held-out test changed/.test(only(commit('out')).problems.join()));
  put('skills/a/tests/link.test.js', "test('a', () => 1);\n"); commit('l');
  fs.rmSync(path.join(dir, 'skills/a/tests/link.test.js')); fs.writeFileSync(path.join(dir, 'empty'), ''); fs.symlinkSync('../../../empty', path.join(dir, 'skills/a/tests/link.test.js'));
  t('a test turned into a link is refused', /turned into something else/.test(only(commit('link')).problems.join()));
  put('skills/a/scripts/sh.selftest.sh', 't "one" 0\nt "two" 0\nok "three"\n'); commit('sh');
  put('skills/a/scripts/sh.selftest.sh', 't "one" 0\n');
  t('shell assertions count (t "…", ok "…")', /2 of them assertions/.test(only(commit('sh less')).problems.join()));
  put('skills/a/scripts/m.selftest.mjs', "const t = (n, c) => { if (c) ok++; };\nt('a', 1);\n"); commit('helper');
  put('skills/a/scripts/m.selftest.mjs', "const t = (n, c) => { if (true) ok++; };\nt('a', 1);\n");
  t('changing a test helper\'s definition is refused', /a helper among them/.test(only(commit('helper2')).problems.join()));
  put('skills/a/scripts/n.test.mjs', "assert.strictEqual(a, 1);\nstrictEqual(b, 2);\n"); commit('n');
  put('skills/a/scripts/n.test.mjs', "\n");
  t('imported matchers count (strictEqual)', /2 of them assertions/.test(only(commit('n2')).problems.join()));
  put('skills/a/scripts/q"uote.test.mjs', "t('a', 1);\nt('b', 2);\n"); commit('q');
  put('skills/a/scripts/q"uote.test.mjs', "\n");
  t('a quoted path is read', /2 of them assertions/.test(only(commit('q2')).problems.join()));
  put('.github/workflows/check.yml', 'x'); commit('wf add');
  put('.github/workflows/check.yml', 'y');
  t('changing a CI workflow is refused (adding one is not)', /a gate changed/.test(only(commit('wf')).problems.join()));
  // second outside review, 11-29
  put('skills/a/scripts/z.selftest.mjs', "t('a', 1);\nconsole.log('done');\nprocess.exit(failed ? 1 : 0);\n"); commit('z');
  put('skills/a/scripts/z.selftest.mjs', "t('a', 1);\nconsole.log('done');\nprocess.exit(0);\n");
  t('changing a non-assertion line in a test (the exit code) is refused', /1 line\(s\) changed or removed/.test(only(commit('z2')).problems.join()));
  put('skills/a/scripts/y.selftest.mjs', "t('a', 1);\n"); commit('y');
  put('skills/a/scripts/y.selftest.mjs', "process.exit(0);\nt('a', 1);\n");
  t('an added line that ends the tests early is refused', /an existing test file changed \(0 line\(s\) changed or removed; 1 added\)/.test(only(commit('y2')).problems.join()));
  put('.github/workflows/ci.yml', 'run: node skills/a/scripts/runner.mjs self-test\n'); put('skills/a/scripts/runner.mjs', "t('a', 1);\nt('b', 2);\n"); commit('ci names a runner\n\nReviewed-by-spec: r');
  put('skills/a/scripts/runner.mjs', "t('a', 1);\n");
  t('a file the CI workflow runs counts as a test (dust-wallet.mjs style)', /runner\.mjs: an existing test file changed/.test(only(commit('runner')).problems.join()));
  put('tools/check.mjs', 'gate'); commit('add gate');
  put('tools/check.mjs', 'gutted');
  t('changing a gate (tools/check.mjs) is refused', /a gate changed/.test(only(commit('gut')).problems.join()));
  put('tools/commit-guard.mjs', 'g1'); commit('add guard');
  put('tools/commit-guard.mjs', 'g2');
  t('changing the guard itself is refused', /a gate changed/.test(only(commit('guard')).problems.join()));
  // third outside review, 11-29
  put('skills/a/scripts/w.selftest.mjs', "t('a', 1);\nt('b', 2);\n"); commit('w');
  put('skills/a/scripts/w.selftest.mjs', "/*\nt('a', 1);\nt('b', 2);\n*/\n");
  t('a comment opened around the checks (lines only added) is refused', /an existing test file changed/.test(only(commit('wrap')).problems.join()));
  put('.gitleaks.toml', '[allowlist]\npaths = [".*"]\n');
  t('adding a gitleaks config is refused', /gitleaks config/.test(only(commit('gl')).problems.join()));
  put('tools/land.sh', 'l1'); commit('add land\n\nReviewed-by-spec: r'); fs.rmSync(path.join(dir, 'tools/land.sh'));
  t('deleting a gate (tools/land.sh) is refused', /tools\/land\.sh: a gate changed/.test(only(commit('rm land')).problems.join()));
  for (const f of ['tools/ci-plan.mjs', 'tools/sweep-shard.mjs', 'tools/release.sh', 'tools/ci-plan.test.mjs', 'tools/release.test.sh']) {
    put(f, 'v1'); t(`adding ${f} is fine (only a change to it needs the review)`, only(commit(`add ${f}`)).problems.length === 0);
    put(f, 'v2'); t(`changing ${f} (the CI plan, the sweep split or the release script) is refused`, /a gate changed/.test(only(commit(`edit ${f}`)).problems.join()));
  }
  put('tools/changelog-section.mjs', 'c1'); commit('add notes'); put('tools/changelog-section.mjs', 'c2');
  t('changing tools/changelog-section.mjs (release notes, not a gate) is fine', only(commit('notes')).problems.length === 0);
  put('skills/prepublish-leak-check/scripts/redact.mjs', 'r1'); commit('add rules\n\nReviewed-by-spec: r'); put('skills/prepublish-leak-check/scripts/redact.mjs', 'r2');
  t('changing the leak scanner\'s rules is refused', /redact\.mjs: a gate changed/.test(only(commit('rules')).problems.join()));
  put('.github/workflows/w2.yml', '      working-directory: skills/a/scripts\n      run: node dust.mjs self-test\n'); put('skills/a/scripts/dust.mjs', "t('a', 1);\n"); commit('wd\n\nReviewed-by-spec: r');
  put('skills/a/scripts/dust.mjs', "\n");
  t('a file the workflow runs from a working-directory counts as a test', /dust\.mjs: an existing test file changed/.test(only(commit('dust')).problems.join()));
  // a merge that brings back an old copy from a branch that never changed it is a revert, and is checked
  g('checkout', '-q', '-b', 'old'); put('o.txt', 'o'); commit('old side');
  g('checkout', '-q', 'main'); put('skills/a/scripts/w.selftest.mjs', "t('a', 1);\nt('b', 2);\nt('c', 3);\n"); commit('stronger\n\nReviewed-by-spec: r');
  g('merge', '-q', '--no-commit', 'old'); g('checkout', 'old', '--', 'skills/a/scripts/w.selftest.mjs'); g('commit', '-q', '-m', 'merge old'); const rv = g('rev-parse', 'HEAD').trim();
  const mr = guard(dir, `${rv}^1..${rv}`).find((r) => rv.startsWith(r.sha));
  t('a merge that brings back an old weaker copy is refused', /w\.selftest\.mjs: an existing test file changed/.test(mr.problems.join()), JSON.stringify(mr));
  // main's reviewed change merged into a branch is not refused again
  g('checkout', '-q', '-b', 'feat2'); put('feat.txt', 'f'); commit('feat');
  g('checkout', '-q', 'main'); put('skills/a/held-out/m.mjs', "t('m', 1);\n"); commit('held on main\n\nReviewed-by-spec: r');
  g('checkout', '-q', 'feat2'); g('merge', '-q', '--no-edit', 'main'); const up = g('rev-parse', 'HEAD').trim();
  t('merging main (already reviewed) into a branch is not refused', only(up).problems.length === 0, JSON.stringify(only(up)));
  g('checkout', '-q', 'main');
  put('skills/a/scripts/new.selftest.mjs', "t('a', 1);\nprocess.exit(failed ? 1 : 0);\n");
  t('a new test file ending in process.exit is fine', only(commit('new test')).problems.length === 0);
  // a merge whose resolution deletes a test
  put('skills/a/scripts/mm.selftest.mjs', "t('a', 1);\n"); commit('mm');
  g('checkout', '-q', '-b', 'side'); put('side.txt', 's'); commit('side');
  g('checkout', '-q', 'main'); put('main.txt', 'm'); commit('main');
  g('merge', '-q', '--no-commit', 'side'); g('rm', '-q', 'skills/a/scripts/mm.selftest.mjs'); g('commit', '-q', '-m', 'merge'); const msha = g('rev-parse', 'HEAD').trim();
  t('a merge that deletes a test is checked (against its first parent)', /mm\.selftest\.mjs: a test file was deleted/.test(guard(dir, `${msha}^1..${msha}`).flatMap((r) => r.problems).join()), JSON.stringify(guard(dir, `${msha}^1..${msha}`)));
  t('commitProblems on its own: a held-out change', commitProblems({ message: 'x', files: [{ path: 'skills/b/held-out/a.md', status: 'M', added: [], removed: [] }] }).length === 1);
  const cli = (args) => { try { return { code: 0, out: execFileSync(process.execPath, [new URL('./commit-guard.mjs', import.meta.url).pathname, ...args], { encoding: 'utf8', cwd: dir }) }; } catch (e) { return { code: e.status, out: e.stdout }; } };
  t('cli: an unknown option → exit 2', cli(['--fast']).code === 2);
  const here = cli(['--range', `${msha}^1..${msha}`]);
  t('cli: reads the repo it is run in', here.code === 1 && /mm\.selftest\.mjs/.test(here.out), here.out);
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
console.log(`commit-guard test: ${ok} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
