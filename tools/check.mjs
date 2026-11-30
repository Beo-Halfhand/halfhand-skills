#!/usr/bin/env node
// tools/check.mjs: the repo's release gate, run in CI and before any visibility change.
//   1. every skills/<name>/SKILL.md has frontmatter with a valid `name` (= folder) and a `description`
//   2. every skill folder has a README.md
//   3. relative links in every .md file resolve
//   4. no secrets or setup details in tracked files (prints file:line and the rule, never the match)
//   5. every commit author and committer uses a GitHub noreply address
//   6. files that ship in more than one skill are the same bytes in each
//   7. README guarantee lines (- **ID** `hash` text) hash to what they say, and every test that names a guarantee names its
//      current hash, so a test whose guarantee changed since it was written is flagged
//   8. every commit that touches a skill's held-out/ tests carries a "Reviewed-by-spec:" line: those tests are written and
//      changed only by a reviewer who saw the README, never by the tab that builds the skill
//   9. leak-check's copy of safe-logs' rule list (redact.mjs) matches the original byte for byte
//   10. every skill has a built-against.json (what it was last measured on) that reads, and that names the same
//      versions its package.json files pin (tools/freshness.mjs compares the records with what is current)
//   11. requirement ids: README "What it guarantees" hashes match their text, and tests name current ones
//      (tools/requirements.mjs). Commits that weaken tests are checked by tools/commit-guard.mjs, in CI.
// Optional: LEAK_TERMS=<file outside the repo>, one case-insensitive regex per line, for your own
// names, hosts and ids. Exit 0 clean, 1 findings.
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SELF = path.relative(ROOT, fileURLToPath(import.meta.url));
const problems = [];
const bad = (where, msg) => problems.push(`${where}: ${msg}`);
const git = (...a) => execFileSync('git', ['-C', ROOT, '-c', 'core.quotePath=false', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 30 });
// A git checkout (or worktree) has a .git entry. In one, a git command that fails is a problem to report, never a reason
// to skip a rule: rules 5 and 8 skip only where there is no git history at all (a folder copied without .git).
const IS_GIT = fs.existsSync(path.join(ROOT, '.git'));
// On a pull_request run, GitHub checks out a merge commit it made itself (committer GitHub's noreply address) to test the
// PR against its base. It is never landed (the repo lands by fast-forward), so rules 5 and 8 don't hold that one commit,
// at HEAD and only on such a run, to rules nobody could have met for it. Everything it merges is still checked.
let HEAD_SHA = '';
if (IS_GIT) try { HEAD_SHA = execFileSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* reported by the rules below */ }
const githubTestMerge = (sha, parents, committer) => process.env.GITHUB_EVENT_NAME === 'pull_request' && sha === HEAD_SHA && parents.length > 1 && committer === 'noreply@github.com';
const gitFailed = (rule, err) => bad('git history', `git failed, so rule ${rule} was not checked: ${String(err?.stderr || err?.message || err).trim().split('\n')[0]}`);

let files;
try { files = git('ls-files', '-z', '-co', '--exclude-standard').split('\0').filter(Boolean); }
catch {
  files = [];
  const walk = (d) => { for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
    if (['.git', 'node_modules'].includes(e.name)) continue;
    const p = path.join(d, e.name); e.isDirectory() ? walk(p) : files.push(p);
  } };
  walk('');
}
files = files.filter((f) => fs.existsSync(path.join(ROOT, f)));

// 1-2. skills
const skillsDir = path.join(ROOT, 'skills');
const skills = fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name) : [];
for (const name of skills) {
  const dir = `skills/${name}`, skillMd = path.join(ROOT, dir, 'SKILL.md');
  if (!fs.existsSync(skillMd)) { bad(dir, 'no SKILL.md'); continue; }
  if (!fs.existsSync(path.join(ROOT, dir, 'README.md'))) bad(dir, 'no README.md');
  const m = fs.readFileSync(skillMd, 'utf8').match(/^---\n([\s\S]*?)\n---\n/);
  if (!m) { bad(`${dir}/SKILL.md`, 'no frontmatter'); continue; }
  const fm = Object.fromEntries(m[1].split('\n').map((l) => l.match(/^([a-z][\w-]*):\s*(.*)$/)).filter(Boolean).map((x) => [x[1], x[2].trim()]));
  if (!fm.name) bad(`${dir}/SKILL.md`, 'frontmatter has no name');
  else {
    if (fm.name !== name) bad(`${dir}/SKILL.md`, `name "${fm.name}" does not match folder "${name}"`);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(fm.name) || fm.name.length > 64) bad(`${dir}/SKILL.md`, 'name must be lowercase words joined by hyphens, 64 chars max');
  }
  if (!fm.description) bad(`${dir}/SKILL.md`, 'frontmatter has no description');
  else if (fm.description.length > 1024) bad(`${dir}/SKILL.md`, `description is ${fm.description.length} chars (max 1024)`);
  else if (/[<>]/.test(fm.description)) bad(`${dir}/SKILL.md`, 'description has an angle bracket (< or >); some skill loaders refuse it');
}

// 3. relative links in markdown
for (const f of files.filter((f) => f.endsWith('.md'))) {
  const text = fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/```[\s\S]*?```/g, '');
  for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^(https?:|mailto:|#)/.test(target)) continue;
    const p = path.join(ROOT, path.dirname(f), decodeURI(target.split('#')[0]));
    if (!fs.existsSync(p)) bad(f, `broken link ${target}`);
  }
}

// 4. leaks: the same rules as skills/prepublish-leak-check (one source, so CI and the skill can't drift)
const LEAK_SCRIPT = 'skills/prepublish-leak-check/scripts/leak-check.mjs';
const { RULES, FORBIDDEN, termsFrom } = await import(new URL(`../${LEAK_SCRIPT}`, import.meta.url));
const extra = termsFrom(process.env.LEAK_TERMS);

// Documented placeholders (approved by the repo owner, 2026-11-17). The mirrored-workspace skill uses one
// mesh-VPN product as its worked example, so a few lines name the product and a placeholder network name.
// Rules of this allowlist:
//   - exact file paths and exact literal strings only: no regex, no wildcard
//   - only the 'private network' rule; private terms (LEAK_TERMS) and every other rule still apply
//   - a line passes only if the rule stops matching once these literal strings are cut out, so a real
//     network name, machine name or IP on the same line still fails
//   - each file has a maximum number of excused lines; one more is a problem, not a pass
// The two strings are assembled from parts so this file holds no text the leak-check skill would flag.
const MESH_NAME = ['Tail', 'scale'].join('');
const MESH_PLACEHOLDER = ['always-on.your-tailnet', 'ts', 'net'].join('.');
const PLACEHOLDERS = [
  { file: 'skills/mirrored-workspace/references/private-network.md', rule: 'private network', strings: [MESH_NAME, MESH_PLACEHOLDER], maxLines: 4 },
  { file: 'skills/mirrored-workspace/SKILL.md', rule: 'private network', strings: [MESH_NAME], maxLines: 1 },
];
const excusedCount = new Map();
const excused = (f, rule, re, line) => {
  const a = PLACEHOLDERS.find((p) => p.file === f && p.rule === rule);
  if (!a) return false;
  const rest = a.strings.reduce((l, s) => l.split(s).join(' '), line);
  if (rest === line || re.test(rest)) return false;
  excusedCount.set(f, (excusedCount.get(f) ?? 0) + 1);
  return true;
};
for (const f of files) {
  if (f === SELF || f === LEAK_SCRIPT || f === 'LICENSE') continue;
  const buf = fs.readFileSync(path.join(ROOT, f));
  if (buf.includes(0)) continue; // binary
  buf.toString('utf8').split('\n').forEach((line, i) => {
    for (const [rule, re] of [...RULES, ...extra]) if (re.test(line) && !excused(f, rule, re, line)) bad(`${f}:${i + 1}`, rule);
  });
}
for (const a of PLACEHOLDERS) {
  const n = excusedCount.get(a.file) ?? 0;
  if (n > a.maxLines) bad(a.file, `${n} lines use the documented placeholders, more than the ${a.maxLines} allowed`);
}
for (const f of files) if (FORBIDDEN.test(f)) bad(f, 'file type that must not be published');
// 9. leak-check's key and seed shapes are safe-logs' rule list: the two copies of redact.mjs must be the same bytes
{
  const src = 'skills/safe-logs/scripts/redact.mjs', copy = 'skills/prepublish-leak-check/scripts/redact.mjs';
  const read = (f) => { try { return fs.readFileSync(path.join(ROOT, f)); } catch { return null; } };
  const a = read(src), b = read(copy);
  if (!a || !b || !a.equals(b)) bad(copy, `must be a byte-identical copy of ${src} (cp ${src} ${copy})`);
}

// 10. built-against records (offline: the shape, and the package.json pins). The two Compact kits get theirs with their
// port to the current compiler (on their own branch); when that lands, this list goes.
const NO_RECORD_YET = ['capped-cage', 'sealed-count-proof'];
{
  const { readRecords, RECORD } = await import(new URL('./freshness.mjs', import.meta.url));
  for (const r of readRecords(ROOT)) {
    if (r.missing) { if (!NO_RECORD_YET.includes(r.name)) bad(`skills/${r.name}`, `no ${RECORD} (what it was last measured on; see tools/freshness.mjs)`); continue; }
    for (const p of r.problems) bad(`skills/${r.name}/${RECORD}`, p);
  }
}

// 11. requirement ids (tools/requirements.mjs; rule 7 above checks the same formats inline)
{
  const { checkRepo } = await import(new URL('./requirements.mjs', import.meta.url));
  for (const p of checkRepo(ROOT).problems) bad('requirements', p);
}

// 5. commit identities
// Fields split on NUL, which no name or address can hold (a tab can, and could hide the committer).
if (IS_GIT) try {
  for (const l of git('log', '--all', '--format=%H %P%x00%ae%x00%ce').split('\n').filter(Boolean)) {
    const [hp, ae, ce] = l.split('\0'); const [sha, ...parents] = hp.split(' ');
    if (githubTestMerge(sha, parents, ce)) continue;
    for (const e of [ae, ce]) if (!/@users\.noreply\.github\.com$/.test(e)) { bad('git history', `commit ${sha.slice(0, 7)}: a commit author or committer is not a GitHub noreply address`); break; }
  }
} catch (err) { gitFailed(5, err); }

// 6. shared files: each skill is copied on its own, so a file two skills need ships in both, and must not drift
const SHARED = [
  ['skills/capped-cage/scripts/harness/sim.mjs', 'skills/sealed-count-proof/scripts/kit/sim.mjs'],
  ['skills/capped-cage/scripts/harness/mutants.mjs', 'skills/sealed-count-proof/scripts/kit/mutants.mjs'],
  ['skills/capped-cage/scripts/harness/example/goal.compact', 'skills/sealed-count-proof/scripts/kit/example/goal.compact'],
];
for (const [first, ...rest] of SHARED) {
  const read = (f) => (fs.existsSync(path.join(ROOT, f)) ? fs.readFileSync(path.join(ROOT, f)) : null);
  const a = read(first);
  if (!a) { bad(first, 'a shared file is missing'); continue; }
  for (const f of rest) { const b = read(f); if (!b) bad(f, 'a shared file is missing'); else if (!a.equals(b)) bad(f, `differs from ${first}: the two must be the same bytes`); }
}

// 7. requirement ids: a guarantee's hash is the first 6 hex digits of the sha256 of its text, as written after the id
// The same formats as tools/requirements.mjs on the skills2 branch: - **ID** `hash` text, and // covers: ID@hash
const short = (t) => crypto.createHash('sha256').update(String(t).replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 6);
const reqs = new Map();
for (const f of files.filter((x) => /^skills\/[^/]+\/README\.md$/.test(x))) {
  const lines = fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n');
  lines.forEach((l, i) => {
    const m = l.match(/^- \*\*([A-Z]{2,5}-\d{2,3})\*\*\s+`([0-9a-f]{6})`\s+(.+)$/);
    if (!m) {
      if (/^\s*-\s+(\*\*)?`?[A-Z]{2,5}-\d{2,3}\b/.test(l)) bad(`${f}:${i + 1}`, 'looks like a guarantee but is not written - **ID** `hash` text (six lower-case hex digits), so it is not checked');
      return;
    }
    const next = lines[i + 1] ?? '';
    if (next.trim() && !/^([-*+] |#{1,6} |> |\d+[.)] )/.test(next)) bad(`${f}:${i + 2}`, `${m[1]} goes on past its line: only the first line is hashed, so keep a guarantee on one line`);
    if (reqs.has(m[1])) bad(`${f}:${i + 1}`, `guarantee id ${m[1]} is used twice`);
    if (short(m[3]) !== m[2]) bad(`${f}:${i + 1}`, `${m[1]} says ·${m[2]} but its text hashes to ·${short(m[3])}: the text changed. Update the hash, then re-check every test that names ${m[1]} against the new text`);
    reqs.set(m[1], short(m[3]));
  });
}
for (const f of files.filter((x) => /^skills\/.+\.test\.mjs$/.test(x))) {
  fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').forEach((l, i) => {
    if (/\b[A-Z]{2,5}-\d{2,3}·[0-9a-f]{6}\b/.test(l)) bad(`${f}:${i + 1}`, 'names a guarantee as ID·hash: write it ID@hash, or it is not checked');
    for (const m of l.matchAll(/\b[A-Z]{2,5}-\d{2,3}@[0-9A-Za-z]*/g)) if (!/^[A-Z]{2,5}-\d{2,3}@[0-9a-f]{6}$/.test(m[0])) bad(`${f}:${i + 1}`, `names a guarantee as ${m[0]}: the hash is six lower-case hex digits, or it is not checked`);
    if (/\bcovers:/i.test(l) && !/\b[A-Z]{2,5}-\d{2,3}@[0-9a-f]{6}\b/.test(l)) bad(`${f}:${i + 1}`, 'a covers: line that names no guarantee as ID@hash, so it is not checked');
    for (const m of l.matchAll(/\b([A-Z]{2,5}-\d{2,3})@([0-9a-f]{6})\b/g)) {
      if (!reqs.has(m[1])) bad(`${f}:${i + 1}`, `names ${m[1]}, which no README defines`);
      else if (reqs.get(m[1]) !== m[2]) bad(`${f}:${i + 1}`, `names ${m[1]}@${m[2]}, but that guarantee's text has changed (now @${reqs.get(m[1])}): re-check the test against it, then update the tag`);
    }
  });
}

// 8. held-out tests: only a spec reviewer's commit may touch them
// --no-renames: a rename out of held-out/ lists its old path too. --diff-merges=dense-combined: a merge lists each file
// that differs from every parent, so an edit made while merging is seen. A merge that only takes one side's version of
// each file lists none (so a clean merge of reviewed commits passes); but one that combines reviewed edits from both
// sides of the same held-out file is listed, and needs the line too; and a merge that keeps one side's version and drops
// the other side's reviewed edit (-s ours) is not seen. --root: the first commit's files count. Names are unquoted for
// bytes over 0x80 (core.quotePath above); a name with a quote, backslash, tab or newline is still quoted, so a leading
// quote is dropped before matching.
if (IS_GIT) try {
  const M = crypto.randomBytes(8).toString('hex');   // record markers no commit message can contain by chance
  for (const chunk of git('log', '--root', '--no-renames', '--diff-merges=dense-combined', `--format=${M}A%H %P%x00%ce%n%B${M}B`, '--name-only').split(`${M}A`).slice(1)) {
    const [head, names = ''] = chunk.split(`${M}B`);
    const [hp, ce] = head.split('\n')[0].split('\0'); const [sha, ...parents] = hp.split(' ');
    if (githubTestMerge(sha, parents, ce)) continue;
    const touched = names.split('\n').map((n) => n.trim().replace(/^"/, '')).filter((n) => /^skills\/[^/]+\/held-out\//.test(n));
    if (touched.length && !/^Reviewed-by-spec: \S/m.test(head)) bad(`commit ${sha.slice(0, 7)}`, `touches ${touched[0]} without a "Reviewed-by-spec:" line: held-out tests are written and changed only by a reviewer who saw the README, not the code`);
  }
} catch (err) { gitFailed(8, err); }

if (problems.length) { console.log(problems.join('\n')); console.log(`\ncheck: ${problems.length} problem(s)`); process.exit(1); }
console.log(`check: clean (${skills.length} skill(s), ${files.length} file(s)${extra.length ? `, ${extra.length} private term(s)` : ''})${IS_GIT ? '' : '; no .git here, so rules 5 and 8 (git history) were not checked'}`);
