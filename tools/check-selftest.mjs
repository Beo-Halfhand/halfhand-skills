// check-selftest.mjs: shows that tools/check.mjs rules 5, 7 and 8 fail when they should and pass when they should.
// Copies this repo's tracked files into a temporary git repo (nothing here is touched, nothing is pushed) and runs the
// copy's check after each change.  Run from the repo root:  node tools/check-selftest.mjs
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'check-selftest-'));
process.on('exit', () => fs.rmSync(T, { recursive: true, force: true }));
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_AUTHOR_NAME: 'selftest', GIT_COMMITTER_NAME: 'selftest',
  GIT_AUTHOR_EMAIL: '0+selftest@users.noreply.github.com', GIT_COMMITTER_EMAIL: '0+selftest@users.noreply.github.com' };
const git = (...a) => execFileSync('git', ['-C', T, ...a], { env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 30 });
const gitAs = (env, ...a) => execFileSync('git', ['-C', T, ...a], { env: { ...ENV, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
let runEnv = {};
const check = () => { const r = spawnSync(process.execPath, [path.join(T, 'tools/check.mjs')], { env: { ...ENV, ...runEnv }, encoding: 'utf8' }); return { ok: r.status === 0, out: r.stdout + r.stderr }; };
let failed = 0;
const expect = (name, want, pattern) => {
  const r = check();
  const good = want === 'clean' ? r.ok : !r.ok && pattern.test(r.out);
  console.log(`${good ? 'ok  ' : 'FAIL'} ${name}: expected ${want === 'clean' ? 'clean' : `a problem matching ${pattern}`}`);
  if (!good) { failed++; console.log(r.out.split('\n').slice(0, 6).map((l) => `     ${l}`).join('\n')); }
};
const edit = (f, fn) => { const p = path.join(T, f); fs.writeFileSync(p, fn(fs.readFileSync(p, 'utf8'))); };

// The tracked files as they are in the working tree, in a fresh repo with one reviewed commit.
const tracked = execFileSync('git', ['-C', ROOT, 'ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
for (const f of tracked) { const src = path.join(ROOT, f); if (!fs.existsSync(src)) continue; fs.mkdirSync(path.dirname(path.join(T, f)), { recursive: true }); fs.copyFileSync(src, path.join(T, f)); }
git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-q', '-m', 'base', '-m', 'Reviewed-by-spec: selftest');
const base = git('rev-parse', 'HEAD').trim();
const reset = () => { git('checkout', '-q', 'main'); git('reset', '-q', '--hard', base); for (const b of git('branch', '--format=%(refname:short)').split('\n').filter((b) => b && b !== 'main')) git('branch', '-q', '-D', b); };
const heldOut = git('ls-files', 'skills/*/held-out/*.test.mjs').split('\n').filter(Boolean)[0];
if (!heldOut) { console.log('FAIL no held-out test to work with'); process.exit(1); }
const NO_SPEC = /without a "Reviewed-by-spec:" line/;

expect('rule 8: the base, one reviewed commit', 'clean');

edit(heldOut, (s) => `${s}\n// an edit\n`); git('commit', '-qam', 'edit a held-out test');
expect('rule 8: an edit to a held-out test with no Reviewed-by-spec line', 'problem', NO_SPEC); reset();

git('mv', heldOut, 'moved-out.test.mjs'); git('commit', '-qm', 'move a held-out test out');
expect('rule 8: a rename out of held-out/ with no Reviewed-by-spec line', 'problem', NO_SPEC); reset();

git('checkout', '-qb', 'side'); fs.writeFileSync(path.join(T, 'side.txt'), 'x\n'); git('add', 'side.txt'); git('commit', '-qm', 'side');
git('checkout', '-q', 'main'); git('merge', '-q', '--no-ff', '--no-commit', 'side');
edit(heldOut, (s) => `${s}\n// edited while merging\n`); git('add', '-A'); git('commit', '-qm', 'merge side');
expect('rule 8: a merge whose resolution edits a held-out test, no Reviewed-by-spec line', 'problem', NO_SPEC); reset();

git('checkout', '-qb', 'side'); edit(heldOut, (s) => `${s}\n// reviewed edit\n`); git('commit', '-qam', 'reviewed edit', '-m', 'Reviewed-by-spec: selftest');
git('checkout', '-q', 'main'); fs.writeFileSync(path.join(T, 'main.txt'), 'x\n'); git('add', 'main.txt'); git('commit', '-qm', 'main moves on');
git('merge', '-q', '--no-ff', '-m', 'merge side', 'side');
expect('rule 8: a clean merge of a reviewed held-out commit', 'clean'); reset();

edit(heldOut, (s) => `${s}\n// an edit with a long message\n`); fs.writeFileSync(path.join(T, '.msg'), `long\n\n${'x'.repeat(100)}\n`.repeat(12000)); git('commit', '-qa', '-F', '.msg'); fs.rmSync(path.join(T, '.msg'));
expect('rule 8: an unreviewed edit in a commit whose message is over 1 MiB', 'problem', NO_SPEC); reset();

fs.writeFileSync(path.join(T, path.dirname(heldOut), 'café.test.mjs'), '// a held-out test with a name git would quote\n'); git('add', '-A'); git('commit', '-qm', 'add a held-out test with a non-ASCII name');
expect('rule 8: a held-out file whose name git quotes, no Reviewed-by-spec line', 'problem', NO_SPEC); reset();

fs.writeFileSync(path.join(T, path.dirname(heldOut), 'a"b.test.mjs'), '// a held-out test whose name git quotes even with core.quotePath=false\n'); git('add', '-A'); git('commit', '-qm', 'add a held-out test with a quote in its name');
expect('rule 8: a held-out file with a quote in its name, no Reviewed-by-spec line', 'problem', NO_SPEC); reset();

runEnv = { GIT_DIR: path.join(T, 'no-such-git-dir') };
expect('rule 5: a git that fails inside a checkout is reported, not skipped', 'problem', /git failed, so rule 5 was not checked/);
expect('rule 8: a git that fails inside a checkout is reported, not skipped', 'problem', /git failed, so rule 8 was not checked/); runEnv = {};

const NOREPLY = (who) => [`0+${who}`, 'users.noreply.github.com'].join('@');
const ELSEWHERE = ['someone', 'example.org'].join('@');
gitAs({ GIT_AUTHOR_EMAIL: ELSEWHERE }, 'commit', '-q', '--allow-empty', '-m', 'author only, not noreply');
expect('rule 5: a commit whose author alone is not a noreply address', 'problem', /not a GitHub noreply address/); reset();
gitAs({ GIT_AUTHOR_EMAIL: `${NOREPLY('x')}\t${NOREPLY('y')}`, GIT_COMMITTER_EMAIL: ELSEWHERE }, 'commit', '-q', '--allow-empty', '-m', 'a tab in the author address');
expect('rule 5: a tab in the author address does not hide the committer', 'problem', /not a GitHub noreply address/); reset();

// Rule 5 and GitHub's own merge commit on a pull_request run (committer GitHub's noreply address, never landed).
const GITHUB_NOREPLY = ['noreply', 'github.com'].join('@');
git('checkout', '-qb', 'pr'); fs.writeFileSync(path.join(T, 'pr.txt'), 'x\n'); git('add', 'pr.txt'); git('commit', '-qm', 'pr');
git('checkout', '-q', 'main'); fs.writeFileSync(path.join(T, 'base.txt'), 'x\n'); git('add', 'base.txt'); git('commit', '-qm', 'base moves');
gitAs({ GIT_COMMITTER_NAME: 'GitHub', GIT_COMMITTER_EMAIL: GITHUB_NOREPLY }, 'merge', '-q', '--no-ff', '-m', 'Merge pr into main', 'pr');
runEnv = { GITHUB_EVENT_NAME: 'pull_request' };
expect('rule 5: on a pull_request run, GitHub\'s merge commit at HEAD', 'clean');
runEnv = { GITHUB_EVENT_NAME: 'push' };
expect('rule 5: the same commit on a push run', 'problem', /not a GitHub noreply address/); runEnv = {};
git('commit', '-q', '--allow-empty', '-m', 'on top'); runEnv = { GITHUB_EVENT_NAME: 'pull_request' };
expect('rule 5: GitHub\'s committer anywhere but HEAD, even on a pull_request run', 'problem', /not a GitHub noreply address/); runEnv = {}; reset();
gitAs({ GIT_COMMITTER_NAME: 'GitHub', GIT_COMMITTER_EMAIL: GITHUB_NOREPLY }, 'commit', '-q', '--allow-empty', '-m', 'not a merge');
runEnv = { GITHUB_EVENT_NAME: 'pull_request' };
expect('rule 5: GitHub\'s committer on a single-parent commit at HEAD, on a pull_request run', 'problem', /not a GitHub noreply address/); runEnv = {}; reset();

// Rule 8 and GitHub's merge commit: base and PR each carry a reviewed edit to the same held-out file.
git('checkout', '-qb', 'pr'); edit(heldOut, (s) => `// reviewed edit on the PR\n${s}`); git('commit', '-qam', 'pr edit', '-m', 'Reviewed-by-spec: selftest');
git('checkout', '-q', 'main'); edit(heldOut, (s) => `${s}\n// reviewed edit on main\n`); git('commit', '-qam', 'main edit', '-m', 'Reviewed-by-spec: selftest');
gitAs({ GIT_COMMITTER_NAME: 'GitHub', GIT_COMMITTER_EMAIL: GITHUB_NOREPLY }, 'merge', '-q', '--no-ff', '-m', 'Merge pr into main', 'pr');
runEnv = { GITHUB_EVENT_NAME: 'pull_request' };
expect('rule 8: GitHub\'s merge of reviewed edits to one held-out file from both sides, on a pull_request run', 'clean');
runEnv = { GITHUB_EVENT_NAME: 'push' };
expect('rule 8: the same merge on a push run', 'problem', NO_SPEC); runEnv = {}; reset();

// Rule 7: a guarantee line or a test tag the check can't read must be flagged, not skipped.
const readme = git('ls-files', 'skills/*/README.md').split('\n').find((f) => /^- \*\*[A-Z]{2,5}-\d{2,3}\*\* `[0-9a-f]{6}` /m.test(fs.readFileSync(path.join(T, f), 'utf8')));
const line = fs.readFileSync(path.join(T, readme), 'utf8').split('\n').find((l) => /^- \*\*[A-Z]{2,5}-\d{2,3}\*\* `[0-9a-f]{6}` /.test(l));
const [, id, hash] = line.match(/^- \*\*([A-Z]{2,5}-\d{2,3})\*\* `([0-9a-f]{6})`/);
const tagged = git('ls-files', 'skills/*.test.mjs').split('\n').filter(Boolean).find((f) => fs.readFileSync(path.join(T, f), 'utf8').includes(`${id}@${hash}`));
git('commit', '-q', '--allow-empty', '-m', 'empty');
expect('rule 7: the base', 'clean');
edit(readme, (s) => s.replace(line, line.replace(`\`${hash}\``, `\`${hash.toUpperCase()}X\``))); expect('rule 7: a guarantee with a malformed hash', 'problem', /not checked/); reset();
edit(readme, (s) => s.replace(line, `${line}\n  and more text on the next line`)); expect('rule 7: a guarantee wrapped onto a second line', 'problem', /goes on past its line/); reset();
edit(readme, (s) => s.replace(line, `${line}\nan unindented line that Markdown joins to it`)); expect('rule 7: a guarantee with an unindented continuation line', 'problem', /goes on past its line/); reset();
edit(readme, (s) => s.replace(line, `${line}\n  - an indented sub-item, part of the same list item`)); expect('rule 7: an indented sub-item under a guarantee', 'problem', /goes on past its line/); reset();
edit(readme, (s) => s.replace(line, `${line}\n*and only on Tuesdays*`)); expect('rule 7: an unindented emphasis line under a guarantee', 'problem', /goes on past its line/); reset();
edit(readme, (s) => s.replace(line, `${line} changed`)); expect('rule 7: a guarantee whose text changed', 'problem', /text changed/); reset();
edit(tagged, (s) => s.replace(`${id}@${hash}`, `${id}@${hash}0`)); expect('rule 7: a test tag with seven hex digits', 'problem', /six lower-case hex digits/); reset();
edit(tagged, (s) => `${s}\n// covers: nothing readable\n`); expect('rule 7: a covers: line naming no guarantee', 'problem', /names no guarantee/); reset();
edit(tagged, (s) => `${s}\n// Covers: nothing readable\n`); expect('rule 7: a Covers: line (capital C) naming no guarantee', 'problem', /names no guarantee/); reset();
edit(tagged, (s) => `${s}\n// covers: ${id}@${hash} ${id}@${hash.slice(0, 5)}\n`); expect('rule 7: a malformed tag next to a valid one', 'problem', /six lower-case hex digits/); reset();

console.log(failed ? `\ncheck-selftest: ${failed} FAILED` : '\ncheck-selftest: all passed');
process.exit(failed ? 1 : 0);
