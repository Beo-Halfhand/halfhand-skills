// check-selftest.mjs: shows that tools/check.mjs rules 7 and 8 fail when they should and pass when they should.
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
const git = (...a) => execFileSync('git', ['-C', T, ...a], { env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const check = () => { const r = spawnSync(process.execPath, [path.join(T, 'tools/check.mjs')], { env: ENV, encoding: 'utf8' }); return { ok: r.status === 0, out: r.stdout + r.stderr }; };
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

// Rule 7: a guarantee line or a test tag the check can't read must be flagged, not skipped.
const readme = git('ls-files', 'skills/*/README.md').split('\n').find((f) => /^- \*\*[A-Z]{2,5}-\d{2,3}\*\* `[0-9a-f]{6}` /m.test(fs.readFileSync(path.join(T, f), 'utf8')));
const line = fs.readFileSync(path.join(T, readme), 'utf8').split('\n').find((l) => /^- \*\*[A-Z]{2,5}-\d{2,3}\*\* `[0-9a-f]{6}` /.test(l));
const [, id, hash] = line.match(/^- \*\*([A-Z]{2,5}-\d{2,3})\*\* `([0-9a-f]{6})`/);
const tagged = git('ls-files', 'skills/*.test.mjs').split('\n').filter(Boolean).find((f) => fs.readFileSync(path.join(T, f), 'utf8').includes(`${id}@${hash}`));
git('commit', '-q', '--allow-empty', '-m', 'empty');
expect('rule 7: the base', 'clean');
edit(readme, (s) => s.replace(line, line.replace(`\`${hash}\``, `\`${hash.toUpperCase()}X\``))); expect('rule 7: a guarantee with a malformed hash', 'problem', /not checked/); reset();
edit(readme, (s) => s.replace(line, `${line}\n  and more text on the next line`)); expect('rule 7: a guarantee wrapped onto a second line', 'problem', /goes on past its line/); reset();
edit(readme, (s) => s.replace(line, `${line} changed`)); expect('rule 7: a guarantee whose text changed', 'problem', /text changed/); reset();
edit(tagged, (s) => s.replace(`${id}@${hash}`, `${id}@${hash}0`)); expect('rule 7: a test tag with seven hex digits', 'problem', /six lower-case hex digits/); reset();
edit(tagged, (s) => `${s}\n// covers: nothing readable\n`); expect('rule 7: a covers: line naming no guarantee', 'problem', /names no guarantee/); reset();

console.log(failed ? `\ncheck-selftest: ${failed} FAILED` : '\ncheck-selftest: all passed');
process.exit(failed ? 1 : 0);
