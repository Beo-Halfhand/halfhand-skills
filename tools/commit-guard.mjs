#!/usr/bin/env node
// tools/commit-guard.mjs: commits that could weaken the tests need a spec-only review. For each commit in a range
// (merges too, against their first parent) it fails:
//   1. a change to anything under a skill's held-out/ folder, or a file moved into or out of one;
//   2. a deleted test file, a test file moved to a path that isn't a test, or one turned into something else (a link);
//   3. any change to an existing test file, added lines included: a test can be switched off by adding lines (a
//      comment opened around the checks, failed = 0 before the exit, a helper redefined), so only a NEW test file
//      passes without the review. A test file is a selftest/.test./.spec. file, anything under test/, tests/, spec/
//      or held-out/, and any file the CI workflow runs (node <file>, bash <file>);
//   4. a change to the guard, its test, the land gate, the release script, a CI workflow, or one of the gates the repo
//      relies on (tools/check.mjs, tools/requirements.mjs, tools/freshness.mjs, tools/ci-plan.mjs, which decides which CI
//      jobs run and whether they passed, tools/sweep-shard.mjs, which splits the mutant sweeps, prepublish-leak-check's
//      scanner and rules),
//      and adding a gitleaks config or ignore file (they switch gitleaks rules off);
// unless the commit message has a line "Reviewed-by-spec: <who>": a reviewer shown the README or spec and the test
// change, never the code diff, approved it (SHIP-SKILL section E). Adding tests and assertions is always fine.
//
//   node tools/commit-guard.mjs                    this branch's commits that main doesn't have (merge-base..HEAD)
//   node tools/commit-guard.mjs --range A..B       any range
//   node tools/commit-guard.mjs --base <ref>       merge-base with <ref> (default origin/main, then main)
//   --root <repo>                                  the repo to read (default: the one you are in)
// CI runs the copy of this file from the base commit, so a branch can't weaken the guard that checks it.
// Exit 0 clean, 1 a commit needs a spec-only review, 2 usage error. Reads git only; changes nothing.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TEST_FILE = /(?:^|\/)(?:held-out|tests?|__tests__|spec)\/|(?:^|\/)[^/]*(?:selftest|self-test|\.test\.|\.spec\.|_test\.)[^/]*$/i;
export const HELD_OUT = /^skills\/[^/]+\/held-out\//;
export const PROTECTED = /^(?:\.github\/workflows\/|tools\/(?:commit-guard|check|requirements|freshness|ci-plan|sweep-shard)(?:\.test)?\.mjs$|tools\/(?:land|release)(?:\.test)?\.sh$|skills\/prepublish-leak-check\/scripts\/(?:leak-check|redact|bip39-english)\.mjs$|skills\/safe-logs\/scripts\/redact\.mjs$)/;
export const GITLEAKS_CONFIG = /(?:^|\/)\.gitleaks(?:\.toml|ignore)$|(?:^|\/)gitleaks\.toml$/;
// The files a CI workflow runs as tests: node <file>, bash <file>, sh <file> (read from the workflows of the parent).
export function ciTestFiles(workflows) {
  const out = new Set();
  for (const w of workflows) for (const m of String(w).matchAll(/\b(?:node|bash|sh)\s+((?:[\w.-]+\/)*[\w.-]+\.(?:mjs|js|cjs|sh))\b/g)) out.add(m[1]);
  return out;
}
// An assertion line: a call to a test helper or matcher (JS: t( check( eq( ok( assert…( expect…( it( test(
// strictEqual( deepEqual( equal( throws( rejects( match( ), or a shell helper call (t "…", ok "…", expect_x "…").
// A line that is only a comment is not an assertion.
const CALL = /(?:^|[^\w$])(?:t|check|eq|ok|assert\w*|expect\w*|it|test|strictEqual|deepStrictEqual|deepEqual|notStrictEqual|notDeepStrictEqual|equal|notEqual|throws|doesNotThrow|rejects|match|doesNotMatch)\s*\(/;
const SHELL = /^\s*(?:t|ok|check|fail|expect\w*|assert\w*)\s+["'$]/;
const COMMENT = /^\s*(?:\/\/|#(?!!)|\/?\*)/;
export const isAssert = (l) => !COMMENT.test(l) && (CALL.test(l) || SHELL.test(l));
// A line that defines a helper the assertions go through: changing it changes every assertion at once.
export const isHelper = (l) => /^\s*(?:const|let|var|function)\s+(?:t|check|eq|ok|fail|expect\w*|assert\w*)\b|^\s*(?:t|ok|check|fail|expect\w*)\s*\(\)\s*\{/.test(l);
export const REVIEWED = /^Reviewed-by-spec:[ \t]*\S.*$/m;

/** The problems one commit has: { message, files: [{ path, old, status, added: [lines], removed: [lines] }] } */
export function commitProblems({ message, files, ciTests = new Set() }) {
  const out = [];
  const isTest = (p) => TEST_FILE.test(p) || ciTests.has(p) || [...ciTests].some((c) => p.endsWith(`/${c}`));
  for (const f of files) {
    const paths = [f.path, f.old].filter(Boolean);
    if (paths.some((p) => HELD_OUT.test(p))) out.push(`${f.path}: a held-out test changed${f.old && f.old !== f.path ? ` (moved from ${f.old})` : ''}`);
    if (paths.some((p) => GITLEAKS_CONFIG.test(p))) out.push(`${f.path}: a gitleaks config or ignore file (it can switch the leak scan's rules off)`);
    if (paths.some((p) => PROTECTED.test(p)) && f.status !== 'A') out.push(`${f.path}: a gate changed (the guard, the land gate, the release script, a CI workflow or its plan, the repo check or the leak scanner)`);
    const wasTest = paths.some(isTest);
    if (!wasTest) continue;
    if (f.status === 'D') { out.push(`${f.path}: a test file was deleted`); continue; }
    if (f.status === 'T') { out.push(`${f.path}: a test file was turned into something else (a link?)`); continue; }
    if (f.old && isTest(f.old) && !isTest(f.path)) out.push(`${f.old} → ${f.path}: a test file moved to a path that isn't a test`);
    if (f.status === 'A') continue;   // a new test file: nothing it replaces
    const back = new Set(f.added.map((l) => l.trim()));
    const gone = f.removed.filter((l) => l.trim() && !back.has(l.trim()));
    const lost = gone.filter(isAssert).length, added = f.added.filter((l) => l.trim()).length;
    if (gone.length || added) out.push(`${f.path}: an existing test file changed (${gone.length} line(s) changed or removed${lost ? `, ${lost} of them assertions` : ''}${gone.some(isHelper) ? ', a helper among them' : ''}; ${added} added)`);
  }
  return REVIEWED.test(message) ? [] : out;
}

const gitIn = (root) => (...a) => execFileSync('git', ['-C', root, '-c', 'core.quotePath=false', '--no-pager', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 30 });
// git's quoting of an unusual path in a diff header: "b/a\"b.mjs" → b/a"b.mjs
function unquote(p) {
  if (!p.startsWith('"')) return p;
  const bytes = []; const s = p.slice(1, -1);
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '\\') { bytes.push(...Buffer.from(s[i])); continue; }
    const c = s[++i];
    if (/[0-7]/.test(c)) { bytes.push(parseInt(s.slice(i, i + 3), 8)); i += 2; }
    else bytes.push({ n: 10, t: 9, r: 13, '"': 34, '\\': 92 }[c] ?? c.charCodeAt(0));
  }
  return Buffer.from(bytes).toString('utf8');
}
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';

/** One commit, against its first parent (the empty tree for a root commit): its message and each file's lines. */
export function readCommit(git, sha) {
  const message = git('log', '-1', '--format=%B', sha);
  let parent; try { parent = git('rev-parse', '--verify', '--quiet', `${sha}^1`).trim(); } catch { parent = EMPTY_TREE; }
  let second = null; try { second = git('rev-parse', '--verify', '--quiet', `${sha}^2`).trim(); } catch { /* not a merge */ }
  const blob = (rev, p) => { try { return git('rev-parse', '--verify', '--quiet', `${rev}:${p}`).trim(); } catch { return null; } };
  let workflows = [];
  if (parent !== EMPTY_TREE) { try { workflows = git('ls-tree', '-r', '--name-only', parent, '.github/workflows').split('\n').filter(Boolean).map((w) => git('show', `${parent}:${w}`)); } catch { /* none */ } }
  const status = git('diff', '-M', '--name-status', '-z', parent, sha).split('\0').filter(Boolean);
  const files = new Map();
  for (let i = 0; i < status.length;) {
    const s = status[i++][0];
    if (s === 'R' || s === 'C') { const old = status[i++], p = status[i++]; files.set(p, { path: p, old, status: s, added: [], removed: [] }); }
    else { const p = status[i++]; files.set(p, { path: p, status: s, added: [], removed: [] }); }
  }
  const diff = git('diff', '--no-color', '--unified=0', '--no-ext-diff', '--text', '-M', '--src-prefix=a/', '--dst-prefix=b/', '--no-relative', parent, sha);
  let cur = null, oldPath = null, state = 'none';
  for (const line of diff.split('\n')) {
    if (state === 'hunk' && /^[-+ \\]/.test(line)) {
      if (!cur) continue;
      if (line[0] === '+') cur.added.push(line.slice(1)); else if (line[0] === '-') cur.removed.push(line.slice(1));
      continue;
    }
    if (line.startsWith('diff --git ')) { state = 'header'; cur = null; oldPath = null; continue; }
    if (state === 'header' && line.startsWith('--- ')) { const q = unquote(line.slice(4).replace(/\t$/, '')); oldPath = q === '/dev/null' ? null : q.replace(/^a\//, ''); continue; }
    if (state === 'header' && line.startsWith('+++ ')) {
      const q = unquote(line.slice(4).replace(/\t$/, '')), p = q === '/dev/null' ? oldPath : q.replace(/^b\//, '');   // a deletion's lines belong to the old path
      cur = files.get(p) ?? [...files.values()].find((f) => f.old === p) ?? null;
      continue;
    }
    if (line.startsWith('@@')) state = 'hunk';
  }
  // a merge that takes a file exactly as its second parent has it (main's reviewed change, merged into a branch)
  // brings nothing new for that file: it was checked on its own commit
  let mbase = null; if (second) { try { mbase = git('merge-base', parent, second).trim(); } catch { mbase = null; } }
  // skip a file only when the second parent CHANGED it (against the merge-base) and the merge took that change as is:
  // an old copy brought back from a branch that never touched it is a revert, and is checked like any other change
  const list = [...files.values()].filter((f) => !(second && mbase && blob(sha, f.path) !== null && blob(sha, f.path) === blob(second, f.path) && blob(second, f.path) !== blob(mbase, f.path)));
  return { sha, message, files: list, ciTests: ciTestFiles(workflows) };
}

export function guard(root, range) {
  const git = gitIn(root);
  const shas = git('rev-list', '--reverse', range).split('\n').filter(Boolean);   // merges included
  return shas.map((sha) => { const c = readCommit(git, sha); return { sha: sha.slice(0, 7), subject: c.message.split('\n')[0], problems: commitProblems(c) }; });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {   // real paths: /var and /private/var are one folder on macOS
  const a = process.argv.slice(2);
  const val = (f) => { const i = a.indexOf(f); return i >= 0 ? a[i + 1] : undefined; };
  const known = ['--range', '--base', '--root'];
  if (a.some((x, i) => x.startsWith('--') ? !known.includes(x) || !a[i + 1] : !known.includes(a[i - 1]))) { console.log('usage: commit-guard.mjs [--range A..B | --base <ref>] [--root <repo>]'); process.exit(2); }
  let root; try { root = execFileSync('git', ['-C', path.resolve(val('--root') ?? '.'), 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { console.log('not inside a git repository (use --root)'); process.exit(2); }
  const git = gitIn(root);
  let range = val('--range');
  if (!range) {
    const bases = val('--base') ? [val('--base')] : ['origin/main', 'main'];
    const base = bases.map((b) => { try { return git('merge-base', b, 'HEAD').trim(); } catch { return null; } }).find(Boolean);
    if (!base) { console.log(`no merge-base with ${bases.join(' or ')}; pass --range`); process.exit(2); }
    range = `${base}..HEAD`;
  }
  let res; try { res = guard(root, range); } catch { console.log(`git could not read the range ${range}`); process.exit(2); }
  const bad = res.filter((r) => r.problems.length);
  for (const r of bad) { console.log(`${r.sha} ${r.subject}`); for (const p of r.problems) console.log(`  - ${p}`); }
  console.log(`\ncommit-guard: ${bad.length ? `${bad.length} of ${res.length} commit(s) need a spec-only review (add "Reviewed-by-spec: <who>" once one approved it)` : `clean (${res.length} commit(s))`} · ${range}`);
  process.exit(bad.length ? 1 : 0);
}
