// check-selftest.mjs: shows that tools/check.mjs rules 1 (a description YAML can read), 5, 7, 8 and 12 (status) fail when
// they should and pass when they should.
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

// Rule 12: a skill's status (SKILL.md metadata), the README's Status column and the fresh-agent run on record agree.
// Each case sets the SKILL.md, the cell and the run itself, so it does not depend on what any skill's status is today.
// A refusal is shown with expectOnly: the check must report exactly that many problems, so the case fails for the
// reason it names and for no other (a cell left out of step, say).
const expectOnly = (name, pattern, n = 1) => {
  const r = check();
  const count = Number((r.out.match(/check: (\d+) problem\(s\)/) ?? [])[1]);
  const good = !r.ok && count === n && pattern.test(r.out);
  console.log(`${good ? 'ok  ' : 'FAIL'} ${name}: expected ${n} problem(s), one matching ${pattern}`);
  if (!good) { failed++; console.log(r.out.split('\n').slice(0, 6).map((l) => `     ${l}`).join('\n')); }
};
const S = git('ls-files', 'skills/*/built-against.json').split('\n').filter(Boolean)[0].split('/')[1];
const setMeta = (lines, n = S) => edit(`skills/${n}/SKILL.md`, (s) => { if (!/\nmetadata:\n(?:  .*\n)*/.test(s)) throw new Error(`${n}: no metadata block to replace`); return s.replace(/\nmetadata:\n(?:  .*\n)*/, `\n${lines.map((l) => `${l}\n`).join('')}`); });
const setCell = (cell, n = S) => edit('README.md', (s) => { let hit = 0; const out = s.split('\n').map((l) => { if (!l.startsWith(`| [${n}](skills/${n}/) |`)) return l; hit++; const c = l.split('|'); c[3] = ` ${cell} `; return c.join('|'); }).join('\n'); if (hit !== 1) throw new Error(`${n}: ${hit} README rows`); return out; });
const setRun = (run, n = S) => edit(`skills/${n}/built-against.json`, (s) => { const r = JSON.parse(s); if (run === null) delete r.freshAgentRun; else r.freshAgentRun = run; return `${JSON.stringify(r, null, 2)}\n`; });
const DAY = '2026-11-01', CLEAN = { date: DAY, result: 'clean', where: 'a test container', task: 'do the task' };
// the skill's own README repeats the status in a line of its own; the cases keep it in step unless that line is the case
const setOwn = (line, n = S) => edit(`skills/${n}/README.md`, (s) => { if (!/^\*\*Status:\*\*.*$/m.test(s)) throw new Error(`${n}: no **Status:** line in its README`); return s.replace(/^\*\*Status:\*\*.*$/m, line); });
// ... and so does the SKILL.md's own text, in the first line of its "## Status" section
const setBody = (word, n = S) => edit(`skills/${n}/SKILL.md`, (s) => { const rx = /^\*\*(?:In development|Tested|Released|Retired)\.\*\*.*$/m; if (!rx.test(s)) throw new Error(`${n}: no status line in the text of its SKILL.md`); return s.replace(rx, `**${word[0].toUpperCase()}${word.slice(1)}.** See the README.`); });
const dated = (word, { quoted = false } = {}) => { setMeta(['metadata:', `  status: ${quoted ? `"${word}"` : word}`, `  status-date: "${DAY}"`]); setCell(`${word} (${DAY})`); setRun(CLEAN); setOwn(`**Status:** ${word}. See the table in the repo README.`); setBody(word); };
const released = () => dated('released');
const inDev = (note = 'waits on a run') => { setMeta(['metadata:', '  status: in development', `  status-note: "${note}"`]); setCell(`in development; ${note}`); setOwn('**Status:** in development. See the table in the repo README.'); setBody('in development'); };
const retired = (note = 'its race has ended') => { setMeta(['metadata:', '  status: retired', `  status-note: "${note}"`]); setCell(`retired; ${note}`); setOwn('**Status:** retired. See the table in the repo README.'); setBody('retired'); };
const row = (fn) => edit('README.md', (s) => { let hit = 0; const out = s.split('\n').flatMap((l) => { if (!l.startsWith(`| [${S}](skills/${S}/) |`)) return [l]; hit++; return [fn(l)].flat(); }).join('\n'); if (hit !== 1) throw new Error(`${hit} rows for ${S}`); return out; });
const NO_RUN = /records no clean fresh-agent run on that day/, UNREADABLE = /two spaces, a key, and a value in double quotes/;
const CELL = (cell, skill) => new RegExp(`the Status cell for ${S} says "${cell.replace(/[()]/g, '\\$&')}" but skills/${S}/SKILL\\.md says "${skill.replace(/[()]/g, '\\$&')}"`);

expect('rule 12: the base', 'clean');
released(); expect('rule 12: released, with the cell and a clean run on that day', 'clean'); reset();
dated('tested'); expect('rule 12: tested, with the cell and a clean run on that day', 'clean'); reset();
dated('released', { quoted: true }); expect('rule 12: the status word in double quotes', 'clean'); reset();
inDev(); expect('rule 12: in development with a note and the same words in the cell', 'clean'); reset();
inDev(); setRun({ date: DAY, result: 'not clean', where: 'a test container', task: 'do the task', found: 'a wrong command' }); expect('rule 12: in development with a run on record that was not clean', 'clean'); reset();
dated('tested'); setMeta(['metadata:', '  status: tested', `  status-date: "${DAY}"`, '  status-note: "a later run found fixes"']); setCell(`tested (${DAY}); a later run found fixes`); expect('rule 12: tested with a note after the date', 'clean'); reset();
inDev('waits on the known limits'); setCell(`in development; waits on the [known limits](skills/${S}/README.md)`); expect('rule 12: a link in the cell counts as its words', 'clean'); reset();

released(); setCell('in development; waits on a run'); expectOnly('rule 12: SKILL.md says released, the cell says in development', CELL('in development; waits on a run', `released (${DAY})`)); reset();
inDev(); setCell(`released (${DAY})`); expectOnly('rule 12: the cell says released, the SKILL.md says in development', CELL(`released (${DAY})`, 'in development; waits on a run')); reset();
released(); setCell('released (2026-11-02)'); expectOnly('rule 12: the cell has another date', CELL('released (2026-11-02)', `released (${DAY})`)); reset();
inDev(); setCell('in development'); expectOnly('rule 12: the cell leaves out the note', CELL('in development', 'in development; waits on a run')); reset();
inDev('waits on the known limits'); setCell(`in development; waits on the [known limits](skills/${S}/README.md) and more`); expectOnly('rule 12: the cell says more than the SKILL.md', CELL('in development; waits on the known limits and more', 'in development; waits on the known limits')); reset();
for (const word of ['released', 'tested']) {
  dated(word); setRun(null); expectOnly(`rule 12: ${word} with no fresh-agent run on record`, NO_RUN); reset();
  dated(word); setRun({ ...CLEAN, result: 'not clean' }); expectOnly(`rule 12: ${word} on a run that was not clean`, NO_RUN); reset();
  dated(word); setRun({ ...CLEAN, date: '2026-10-31' }); expectOnly(`rule 12: ${word} on a clean run from another day`, NO_RUN); reset();
  dated(word); setMeta(['metadata:', `  status: ${word}`]); expectOnly(`rule 12: ${word} with no status-date`, /needs a status-date/); reset();
}
released(); setRun('clean'); expectOnly('rule 12: a run on record that is not an object', NO_RUN); reset();
released(); setRun({ date: DAY, result: 'clean', task: 'do the task' }); expectOnly('rule 12: a clean run that does not say where it ran', /needs "where" and "task"/); reset();
released(); setRun({ date: DAY, result: 'clean', where: 'a test container', task: ' ' }); expectOnly('rule 12: a clean run with an empty task', /needs "where" and "task"/); reset();
released(); setMeta(['metadata:', '  status: released', '  status-date: "2999-01-01"']); setRun({ ...CLEAN, date: '2999-01-01' }); setCell('released (2999-01-01)'); expectOnly('rule 12: a status-date in the future', /is in the future/); reset();
released(); setMeta(['metadata:', '  status: released', '  status-date: "2026-02-31"']); expectOnly('rule 12: a status-date that is no day of the calendar', /is not a date/); reset();
released(); setMeta(['metadata:', '  status: released', `  status-date: ${DAY}`]); expectOnly('rule 12: a status-date without quotes (YAML reads a date, not a string)', UNREADABLE); reset();
released(); setMeta(['metadata:', '  status: shipped', `  status-date: "${DAY}"`]); expectOnly('rule 12: a status word that is not one of the three', /must be one of/); reset();
released(); setMeta(['metadata:', '  status: Released', `  status-date: "${DAY}"`]); expectOnly('rule 12: a status word with a capital letter', /must be one of/); reset();
inDev(); setMeta(['metadata:', '  status: in development']); expectOnly('rule 12: in development with no status-note', /needs a status-note/); reset();
inDev(); setMeta(['metadata:', '  status: in development', `  status-date: "${DAY}"`, '  status-note: "waits on a run"']); expectOnly('rule 12: in development with a date', /takes no status-date/); reset();
inDev(); setMeta(['metadata:', '  status: in development', '  status-note: "waits on a run | released"']); expectOnly('rule 12: a status-note with a | in it', /status-note must be one short line/); reset();
inDev(); setMeta(['metadata:', '  status: in development', '  status-note: "waits on the [known limits](README.md)"']); expectOnly('rule 12: a status-note with a link in it (links go in the README cell)', /status-note must be one short line/); reset();
inDev(); setMeta([]); expectOnly('rule 12: a SKILL.md with no metadata block', /no `metadata:` block/); reset();
inDev(); setMeta(['metadata: { status: released }']); expectOnly('rule 12: metadata written on one line', /on a line of its own/); reset();
inDev(); setMeta(['metadata:', '  status: in development', "  status-note: 'waits on a run'"]); expectOnly('rule 12: a value in single quotes', UNREADABLE); reset();
inDev(); setMeta(['metadata:', '\tstatus: in development', '\tstatus-note: "waits on a run"']); expectOnly('rule 12: metadata indented with a tab', UNREADABLE); reset();
inDev(); setMeta(['metadata:', '  status: in development', '  status: released', '  status-note: "waits on a run"']); expectOnly('rule 12: the status given twice', /is there twice/); reset();
inDev(); setMeta(['metadata:', '  status: in development', '  status-note: "waits on a run"', 'metadata:', '  status: released']); expectOnly('rule 12: two metadata blocks', /on a line of its own, once/); reset();
inDev(); setMeta(['metadata:', '  status: in development', '  status-note: waits on a run']); expectOnly('rule 12: a status-note without quotes', /must be in double quotes/); reset();
edit('README.md', (s) => s.split('\n').filter((l) => !l.startsWith(`| [${S}](skills/${S}/) |`)).join('\n')); expectOnly('rule 12: a skill with no row in the README', new RegExp(`${S} has no row`)); reset();
edit('README.md', (s) => s.split('\n').flatMap((l) => (l.startsWith(`| [${S}](skills/${S}/) |`) ? [l, l] : [l])).join('\n')); expectOnly('rule 12: a skill with two rows', /has two rows/); reset();
edit('README.md', (s) => s.split('\n').flatMap((l) => (l.startsWith(`| [${S}](skills/${S}/) |`) ? [l, '| [no-such-skill](skills/no-such-skill/) | x | released (2026-11-01) | x |'] : [l])).join('\n')); expectOnly('rule 12: a row for a skill with no folder (its link is broken too: rule 3)', /which has no folder under skills/, 2); reset();
released(); edit('README.md', (s) => s.split('\n').map((l) => (l.startsWith(`| [${S}](skills/${S}/) |`) ? l.replace(`| released (${DAY}) |`, `| in development | released (${DAY}) |`) : l)).join('\n')); expectOnly('rule 12: a row with one cell too many is not read (so the skill has no row either)', /a stray \|/, 2); reset();
const ROWS = fs.readFileSync(path.join(T, 'README.md'), 'utf8').split('\n').filter((l) => /^\| \[[^\]]+\]\(skills\//.test(l)).length;
edit('README.md', (s) => s.replace(/^\| Skill \| What it does \| Status \| Tested on \|$/gm, '| Skill | What it does | State | Tested on |')); expectOnly('rule 12: a README whose tables have no Status column (every row is reported, and that there is no skills table)', /no skills table/, ROWS + 1); reset();

// A later run on record that was not clean has to show in the status.
const LATER = (more) => edit(`skills/${S}/built-against.json`, (s) => `${JSON.stringify({ ...JSON.parse(s), laterRuns: more }, null, 2)}\n`);
const RUN = (date, result) => ({ date, result, where: 'a test container', task: 'do the task', ...(result === 'clean' ? {} : { found: 'a wrong command' }) });
for (const word of ['released', 'tested']) { dated(word); LATER([RUN('2026-11-02', 'not clean')]); expectOnly(`rule 12: ${word} with a later run on record that was not clean, and no note`, /a later fresh-agent run on record/); reset(); }
released(); LATER([RUN('2026-11-02', 'not clean')]); setMeta(['metadata:', '  status: released', `  status-date: "${DAY}"`, '  status-note: "a later run found fixes"']); setCell(`released (${DAY}); a later run found fixes`); expect('rule 12: the same with a note that says so', 'clean'); reset();
released(); LATER([RUN('2026-11-02', 'clean')]); expect('rule 12: a later run that was clean needs no note', 'clean'); reset();
released(); LATER([RUN('2026-11-02', 'not clean'), RUN('2026-11-03', 'clean')]); expectOnly('rule 12: a later run that was not clean still needs the note when a clean one followed', /a later fresh-agent run on record/); reset();
released(); LATER([RUN('2026-10-01', 'not clean')]); expect('rule 12: an entry dated before the status day is not a later run, and needs no note', 'clean'); reset();
released(); LATER([RUN(DAY, 'not clean')]); expectOnly('rule 12: a second run on the status day itself that was not clean needs the note too', /a later fresh-agent run on record/); reset();
released(); LATER(RUN('2026-11-02', 'not clean')); expectOnly('rule 12: laterRuns that is not a list', /"laterRuns" in built-against\.json must be a list/); reset();
released(); LATER([{ result: 'not clean', where: 'a test container', task: 'do the task' }]); expectOnly('rule 12: a later run with no date', /"laterRuns" in built-against\.json must be a list/); reset();
released(); LATER([{ date: '2026-11-02', where: 'a test container', task: 'do the task' }]); expectOnly('rule 12: a later run with no result', /"laterRuns" in built-against\.json must be a list/); reset();
released(); LATER([{ date: '2026-11-02', result: 'clean', task: 'do the task' }]); expectOnly('rule 12: a later run that does not say where it ran', /"laterRuns" in built-against\.json must be a list/); reset();
released(); LATER([{ date: '2026-11-02', result: 'clean', where: 'a test container' }]); expectOnly('rule 12: a later run that does not say what was asked', /"laterRuns" in built-against\.json must be a list/); reset();
released(); LATER([{ ...RUN('2026-11-31', 'clean') }]); expectOnly('rule 12: a later run on a day that is no day of the calendar', /"laterRuns" in built-against\.json must be a list/); reset();

// The status a skill repeats in its own README or SKILL.md.
released(); setOwn('**Status:** in development. See the table.'); expectOnly('rule 12: the skill\'s own README still says in development', /README\.md:\d+: says "in development\. See the table\." where the SKILL\.md metadata says "released"/); reset();
released(); setOwn('**Status:** see the table in the repo README.'); expect('rule 12: a status line that sends the reader to the table', 'clean'); reset();
released(); edit(`skills/${S}/SKILL.md`, (s) => `${s}\n**In development.** Written last month.\n`); expectOnly('rule 12: a bold "In development." line left in the SKILL.md', /SKILL\.md:\d+: says "in development" where the SKILL\.md metadata says "released"/i); reset();
inDev(); edit(`skills/${S}/SKILL.md`, (s) => `${s}\n> **In development.** Read the limits first.\n`); expect('rule 12: the same line when the skill is in development', 'clean'); reset();
released(); edit(`skills/${S}/SKILL.md`, (s) => `${s}\n> **In development.** Read the limits first.\n`); expectOnly('rule 12: a quoted "In development." line (>) left in a released skill\'s SKILL.md', /SKILL\.md:\d+: says "in development" where the SKILL\.md metadata says "released"/i); reset();
released(); edit(`skills/${S}/README.md`, (s) => `${s}\n**In development.** Written last month.\n`); expectOnly('rule 12: a bold "In development." line left in the skill\'s README', /README\.md:\d+: says "in development" where the SKILL\.md metadata says "released"/i); reset();
released(); edit(`skills/${S}/SKILL.md`, (s) => `${s}\n**Status:** tested. See the table.\n`); expectOnly('rule 12: a "**Status:**" line in the SKILL.md with another word', /SKILL\.md:\d+: says "tested\. See the table\." where the SKILL\.md metadata says "released"/); reset();
inDev(); edit(`skills/${S}/SKILL.md`, (s) => { const out = s.split('\n').filter((l) => !/^(?:> ?)?\*\*(?:Status:|In development\.|Tested\.|Released\.|Retired\.)\*\*/i.test(l)).join('\n'); if (out === s) throw new Error('no status line to take out'); return out; }); expectOnly('rule 12: a SKILL.md whose text never states the status', /its text never states the status/); reset();
released(); setBody('in development'); expectOnly('rule 12: the SKILL.md\'s own Status section still says In development', /SKILL\.md:\d+: says "in development" where the SKILL\.md metadata says "released"/i); reset();

// Rows a reader sees and the check must not miss, and rows the check must not take from where no reader sees them.
released(); row((l) => [l, ` ${l.replace(`released (${DAY})`, 'in development')}`]); expectOnly('rule 12: a second row, indented one space, saying something else', /does not start with \| at the left edge/); reset();
released(); row((l) => [l.replace(/^\| /, '')]); expectOnly('rule 12: a row with no | at its start (and so no row that is read)', /does not start with \| at the left edge/, 2); reset();
released(); edit('README.md', (s) => `${s}\n<!-- | [${S}](skills/${S}/) | x | in development | x | -->\n`); expectOnly('rule 12: a row inside an HTML comment', /inside an HTML comment or a code block/); reset();
const moveRow = (fn) => { let kept; row((l) => { kept = l; return []; }); edit('README.md', (s) => `${s}\n${fn(kept).join('\n')}\n`); };   // take the row out of its table and put lines at the end of the file
released(); moveRow((l) => ['<!--', l, '-->', '', l.replace(/^\| /, '').replace(`released (${DAY})`, 'tested (2026-01-01)')]); expectOnly('rule 12: the true row hidden in a comment, a false one shown without its first | (and no row that is read)', /inside an HTML comment or a code block/, 3); reset();
released(); moveRow((l) => ['```', l, '```']); expectOnly('rule 12: the row inside a code block (and so no row that is read)', /inside an HTML comment or a code block/, 2); reset();
released(); edit('README.md', (s) => `${s}\n| Name | State |\n|---|---|\n| [${S}](skills/${S}/) | in development |\n`); expectOnly('rule 12: a skills row in a table with other column names', /header has no Skill and Status columns/); reset();
released(); edit('README.md', (s) => `${s}\n| Name | State |\n|---|---|\n| [${S}](./skills/${S}/) | in development |\n`); expectOnly('rule 12: the same with the link written ./skills/', /header has no Skill and Status columns/); reset();
released(); edit('README.md', (s) => `${s}\n| [${S}](skills/${S}/) | x | in development | x |\n|---|---|---|---|\n`); expectOnly('rule 12: a skills row as the first row of a table of its own (where a header goes)', /no Skill and Status header row above it/); reset();
released(); edit('README.md', (s) => `${s}\n| [${S}](skills/${S}/) | x | in development | x |\n`); expectOnly('rule 12: a lone skills row after a blank line', /no Skill and Status header row above it/); reset();
released(); edit('README.md', (s) => `${s}\n<table><tr><td><a href="skills/${S}/">${S}</a></td><td>in development</td></tr></table>\n`); expectOnly('rule 12: an HTML table that links the skill', /an HTML link into skills\//); reset();
inDev(); setCell('[in development; waits on a run](not true any more, it is released)'); expectOnly('rule 12: brackets followed by text with spaces are not a link, and the reader sees all of it', /the Status cell for/); reset();
released(); row((l) => [l.replace(`[${S}](skills/${S}/)`, S)]); expectOnly('rule 12: a row whose first cell is not a link', /first cell is not \[name\]\(skills\/name\/\)/, 2); reset();
released(); row((l) => [l.replace(`[${S}](skills/${S}/)`, `[another name](skills/${S}/)`)]); expectOnly('rule 12: a row whose link text is not the folder name', /first cell is not \[name\]\(skills\/name\/\)/, 2); reset();
released(); row((l) => [l.replace(/ \|$/, '')]); expectOnly('rule 12: a row with no closing |', /a stray \|/, 2); reset();
released(); row((l) => [`${l} and a last cell with no bar after it`]); expectOnly('rule 12: a row with the right number of | and text after the last one', /a stray \|/, 2); reset();
fs.rmSync(path.join(T, 'README.md')); expect('rule 12: no README at all', 'problem', /README\.md: missing, so no skill's status is shown/); reset();
inDev(); setMeta(['metadata:', '  status: in development', `  status-note: "${'waits on a very long list of things'.repeat(5)}"`]); expectOnly('rule 12: a status-note over 160 characters', /status-note must be one short line/); reset();
inDev(); setMeta(['metadata:', '  status: in development', '  status-note: ""']); expectOnly('rule 12: an empty status-note', /status-note must be one short line/); reset();

// retired: stays in the repo, needs no fresh run, and says why
retired(); setRun(null); expect('rule 12: retired, with a note that says why and no run on record', 'clean'); reset();
retired(); setRun({ date: DAY, result: 'not clean', where: 'a test container', task: 'do the task' }); expect('rule 12: retired with a run on record that was not clean', 'clean'); reset();
retired(); setMeta(['metadata:', '  status: retired']); setCell('retired'); expectOnly('rule 12: retired with no status-note', /"retired" needs a status-note/); reset();
retired(); setMeta(['metadata:', '  status: retired', `  status-date: "${DAY}"`, '  status-note: "its race has ended"']); expectOnly('rule 12: retired with a date', /"retired" takes no status-date/); reset();
retired(); setCell('in development; its race has ended'); expectOnly('rule 12: SKILL.md says retired, the cell says in development', CELL('in development; its race has ended', 'retired; its race has ended')); reset();
retired(); setCell('retired'); expectOnly('rule 12: retired, and the cell leaves out the reason', CELL('retired', 'retired; its race has ended')); reset();
retired(); setBody('in development'); expectOnly('rule 12: a retired skill whose own Status section still says In development', /SKILL\.md:\d+: says "in development" where the SKILL\.md metadata says "retired"/i); reset();
retired(); setOwn('**Status:** in development. See the table.'); expectOnly('rule 12: a retired skill whose README still says in development', /README\.md:\d+: says "in development\. See the table\." where the SKILL\.md metadata says "retired"/); reset();
released(); edit(`skills/${S}/SKILL.md`, (s) => `${s}\n**Retired.** Nobody looks after it.\n`); expectOnly('rule 12: a bold "Retired." line in a released skill', /SKILL\.md:\d+: says "retired" where the SKILL\.md metadata says "released"/i); reset();

// Rule 1: a description some YAML readers refuse.
const setDescription = (d) => edit(`skills/${S}/SKILL.md`, (s) => { if (!/^description: .*$/m.test(s)) throw new Error('no description line'); return s.replace(/^description: .*$/m, `description: ${d}`); });
setDescription('See https://example.org/a#b for what it checks, at 10:30 or later.'); expect('rule 1: a colon or a # with no space next to it', 'clean'); reset();
setDescription('Does two things: this and that.'); expectOnly('rule 1: a description with a colon and a space', /not a plain YAML string/); reset();
setDescription('"Quoted from the start" and then more.'); expectOnly('rule 1: a description that starts with a quote', /not a plain YAML string/); reset();
for (const sign of ["'", '-', '[', ']', '{', '}', '|', '*', '&', '!', '%', '@', '`', '#', ',', '?']) { setDescription(`${sign}starts with a sign YAML reads, then goes on.`); expectOnly(`rule 1: a description that starts with ${sign}`, /not a plain YAML string/); reset(); }
setDescription('Checks things #1 and others.'); expectOnly('rule 1: a description with a space and a #', /not a plain YAML string/); reset();
setDescription('Does these things:'); expectOnly('rule 1: a description that ends with a colon', /not a plain YAML string/); reset();
setDescription('Does two things:\tthis and that.'); expectOnly('rule 1: a description with a colon and a tab', /has a tab or a control character/); reset();
setDescription('Checks pages and reports.\t'); expectOnly('rule 1: a description with a tab at its end, which nobody sees', /frontmatter description has a tab or a control character/); reset();
setDescription('Checks pages\tand reports.'); expectOnly('rule 1: a description with a tab between two words', /has a tab or a control character/); reset();
setDescription('Checks pages \x1b[1mand reports.'); expectOnly('rule 1: a description with an escape character', /has a tab or a control character/); reset();
setDescription('true'); expectOnly('rule 1: a description YAML reads as a boolean', /not a plain YAML string/); reset();
setDescription('2026'); expectOnly('rule 1: a description YAML reads as a number', /not a plain YAML string/); reset();
for (const word of ['Yes', 'no', 'on', 'OFF', 'NULL', '~', '1.5', '2026-11-30', '2026-11-30 10:00:00', '0x1F', '0b1010', '.inf', '-.NaN', '=']) { setDescription(word); expectOnly(`rule 1: a description that is only ${word}`, /not a plain YAML string/); reset(); }
const front = (fn) => edit(`skills/${S}/SKILL.md`, (s) => { const m = s.match(/^---\n([\s\S]*?)\n---\n/); if (!m) throw new Error('no frontmatter'); return `---\n${fn(m[1])}\n---\n${s.slice(m[0].length)}`; });
const NOT_A_LINE = /is not "key: value" on one line/;
front((f) => f.replace(/^(description: .*)$/m, '$1\n  and a second line with a colon: here')); expectOnly('rule 1: a description carried onto a second line', NOT_A_LINE); reset();
front((f) => `${f}\n"metadata":\n  status: released`); expectOnly('rule 1: a second metadata block under a quoted key (a YAML reader would take that one)', NOT_A_LINE, 2); reset();
front((f) => `${f}\n# a comment`); expectOnly('rule 1: a comment line in the frontmatter', NOT_A_LINE); reset();
front((f) => f.replace(/^(description: .*)$/m, '$1\nlicense:')); expectOnly('rule 1: a key with nothing after its colon', NOT_A_LINE); reset();
front((f) => f.replace(/^(description: .*)$/m, '$1\nlicense: Apache-2.0: see LICENSE')); expectOnly('rule 1: another key whose value has a colon and a space', /frontmatter license is not a plain YAML string/); reset();
front((f) => f.replace(/^(description: .*)$/m, `$1\nname: ${S}`)); expectOnly('rule 1: a key given twice', /frontmatter key "name" is there twice/); reset();

console.log(failed ? `\ncheck-selftest: ${failed} FAILED` : '\ncheck-selftest: all passed');
process.exit(failed ? 1 : 0);
