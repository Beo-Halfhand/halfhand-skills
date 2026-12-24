#!/usr/bin/env node
// tools/check.mjs: the repo's release gate, run in CI and before any visibility change.
//   1. every skills/<name>/SKILL.md has frontmatter with a valid `name` (= folder) and a `description` that YAML readers
//      take as one plain string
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
//   12. status: every SKILL.md says its own status under `metadata:` (status, status-date, status-note), the README's
//      Status column says the same for every skill, and "tested" or "released" needs a clean fresh-agent run on that
//      day in the skill's built-against.json. "retired" needs no run, only a note that says why. The README column is
//      never the source: change the SKILL.md.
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

// 12 (first half). A skill's status lives in its SKILL.md, under `metadata:` (the one frontmatter key the Agent Skills
// format leaves free). Each line there is two spaces, a key, and a value in double quotes; `status` alone may be plain
// words. Anything else is reported, never guessed at: a status this check can't read is not a status.
const STATUS_WORDS = ['in development', 'tested', 'released', 'retired'];
// A frontmatter value YAML readers take as the same plain string: no colon or # where YAML gives them meaning, no quote
// or indicator at the start, and not a word, number, date or sign YAML types as something else. (Tabs and control
// characters are refused for the whole line, below: PyYAML stops on them.) Checked against PyYAML and Ruby's Psych.
const notPlain = (v) => /: | #|:$/.test(v) || /^[\s"'\[\]{}>|*&!%@`#,?-]/.test(v) || /^(?:true|false|yes|no|on|off|null|~|=|[-+]?\.(?:inf|nan))$/i.test(v) || /^[-+.]?\d[\da-fA-F_.,:xXoO+-]*$/.test(v) || /^\d{4}-\d{2}-\d{2}(?:[Tt ]|$)/.test(v);
const CONTROL = /[\t\x00-\x08\x0b-\x1f\x7f-\x9f]/;
const RUN_KEY = 'freshAgentRun';
function metadataOf(front) {
  const lines = front.split('\n');
  const heads = lines.map((l, i) => (/^metadata\s*:/.test(l) ? i : -1)).filter((i) => i >= 0);
  if (!heads.length) return { error: 'frontmatter has no `metadata:` block (it holds the skill\'s status)' };
  if (heads.length > 1 || lines[heads[0]] !== 'metadata:') return { error: '`metadata:` must be on a line of its own, once' };
  const values = {};
  for (let i = heads[0] + 1; i < lines.length && !/^\S/.test(lines[i]); i++) {
    const m = lines[i].match(/^  ([a-z][a-z0-9-]*): (?:"([^"\\]*)"|([A-Za-z]+(?: [A-Za-z]+)*))$/);
    if (!m) return { error: `metadata line ${JSON.stringify(lines[i])} is not two spaces, a key, and a value in double quotes with no quote or backslash inside` };
    if (m[3] !== undefined && m[1] !== 'status') return { error: `metadata ${m[1]} must be in double quotes (a bare date or word is not a string to a YAML reader)` };
    if (m[1] in values) return { error: `metadata key "${m[1]}" is there twice` };
    values[m[1]] = m[2] ?? m[3];
  }
  return { values };
}
const isDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;
/** What is wrong with a status (a list of strings), given the skill's built-against record (or null). */
function statusProblems(v, record, now = Date.now()) {
  const p = [], status = v.status, date = v['status-date'], note = v['status-note'];
  if (!STATUS_WORDS.includes(status)) return [`metadata status is ${JSON.stringify(status ?? null)}: it must be one of ${STATUS_WORDS.map((w) => `"${w}"`).join(', ')}`];
  if (note !== undefined && (!note.trim() || note !== note.trim() || /[|\[\]]/.test(note) || note.length > 160)) p.push('metadata status-note must be one short line of plain words (no |, no brackets, 160 characters at most)');
  if (status === 'in development') {
    if (date !== undefined) p.push('"in development" takes no status-date (a date says when a fresh agent last did the task)');
    if (note === undefined) p.push('"in development" needs a status-note: one line a visitor can read, saying what it waits on');
    return p;
  }
  if (status === 'retired') {   // it stays in the repo to read: no fresh run to rest on, so no date, but a reader is told why
    if (date !== undefined) p.push('"retired" takes no status-date (a date says when a fresh agent last did the task); the note can name the day it was retired');
    if (note === undefined) p.push('"retired" needs a status-note: one line a visitor can read, saying why nobody keeps it up to date');
    return p;
  }
  if (date === undefined) { p.push(`"${status}" needs a status-date: the day of the fresh-agent run it rests on`); return p; }
  if (!isDay(date)) { p.push(`metadata status-date ${JSON.stringify(date)} is not a date, YYYY-MM-DD`); return p; }
  if (Date.parse(`${date}T00:00:00Z`) > now + 864e5) p.push(`metadata status-date ${date} is in the future`);
  const run = record?.[RUN_KEY];
  if (!run || typeof run !== 'object' || run.date !== date || run.result !== 'clean') p.push(`status is "${status} (${date})" but built-against.json records no clean fresh-agent run on that day ("${RUN_KEY}": { "date": "${date}", "result": "clean", ... })`);
  else if (![run.where, run.task].every((x) => typeof x === 'string' && x.trim())) p.push(`"${RUN_KEY}" in built-against.json needs "where" and "task": where the agent ran and what it was asked to do`);
  // runs made after the one the status rests on: one that was not clean has to show in the status
  const later = record?.laterRuns;
  const whole = (r) => r && typeof r === 'object' && isDay(String(r.date)) && [r.result, r.where, r.task].every((x) => typeof x === 'string' && x.trim());
  if (later !== undefined && !(Array.isArray(later) && later.every(whole))) p.push('"laterRuns" in built-against.json must be a list of runs, each with "date", "result", "where" and "task"');
  else if (note === undefined && (later ?? []).some((r) => r.result !== 'clean' && r.date >= date)) p.push('a later fresh-agent run on record ("laterRuns") was not clean: say so in a status-note after the date, or change the status');
  return p;
}
const statusText = (v) => `${v.status}${v['status-date'] ? ` (${v['status-date']})` : ''}${v['status-note'] ? `; ${v['status-note']}` : ''}`;
const statusOf = new Map();   // skill → the text its README Status cell must have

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
  // Every frontmatter line is `key: value` on one line (a bare lower-case key, once), or belongs to the metadata block.
  // A line that is neither (a value carried onto a second line, a quoted key, a comment) is refused: this check would
  // read one thing there and a YAML reader another.
  {
    const seen = new Set(); let inMeta = false;
    for (const l of m[1].split('\n')) {
      if (inMeta && /^\s/.test(l)) continue;   // a line of the metadata block: metadataOf below reads it, and says so if it can't
      inMeta = /^metadata\s*:/.test(l);
      if (inMeta) continue;   // the `metadata:` line itself is metadataOf's too (one line, once, nothing after the colon)
      const k = l.match(/^([a-z][\w-]*):(?: (\S.*))?$/);
      if (!k || k[2] === undefined) { bad(`${dir}/SKILL.md`, `frontmatter line ${JSON.stringify(l.length > 60 ? `${l.slice(0, 60)}…` : l)} is not "key: value" on one line with a bare lower-case key, so it is not read the way a YAML reader reads it`); continue; }
      if (CONTROL.test(l)) { bad(`${dir}/SKILL.md`, `frontmatter ${k[1]} has a tab or a control character in it (one at the end of the line can't be seen): some YAML readers stop on it`); continue; }
      if (seen.has(k[1])) bad(`${dir}/SKILL.md`, `frontmatter key "${k[1]}" is there twice`);
      seen.add(k[1]);
      if (k[1] !== 'description' && k[2] !== undefined && notPlain(k[2])) bad(`${dir}/SKILL.md`, `frontmatter ${k[1]} is not a plain YAML string: a strict skill loader reads something else there, or refuses the whole file`);
    }
  }
  if (!fm.name) bad(`${dir}/SKILL.md`, 'frontmatter has no name');
  else {
    if (fm.name !== name) bad(`${dir}/SKILL.md`, `name "${fm.name}" does not match folder "${name}"`);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(fm.name) || fm.name.length > 64) bad(`${dir}/SKILL.md`, 'name must be lowercase words joined by hyphens, 64 chars max');
  }
  if (!fm.description) bad(`${dir}/SKILL.md`, 'frontmatter has no description');
  else if (fm.description.length > 1024) bad(`${dir}/SKILL.md`, `description is ${fm.description.length} chars (max 1024)`);
  else if (/[<>]/.test(fm.description)) bad(`${dir}/SKILL.md`, 'description has an angle bracket (< or >); some skill loaders refuse it');
  else if (!CONTROL.test(fm.description) && notPlain(fm.description)) bad(`${dir}/SKILL.md`, 'description is not a plain YAML string (it has a colon followed by a space or at its end, a space followed by #, starts with a quote or a sign YAML reads, or is a word or number YAML takes for something else): a strict skill loader refuses the whole file, or reads another value. Reword it');
  const meta = metadataOf(m[1]);
  if (meta.error) { bad(`${dir}/SKILL.md`, meta.error); continue; }
  let record = null; try { record = JSON.parse(fs.readFileSync(path.join(ROOT, dir, 'built-against.json'), 'utf8')); } catch { /* none, or unreadable: rule 10 says so */ }
  const sp = statusProblems(meta.values, record);
  for (const x of sp) bad(`${dir}/SKILL.md`, x);
  if (!sp.length) statusOf.set(name, statusText(meta.values));
  // A skill's SKILL.md states the status in its text too, and its README may: a line of its own ("**Status:** in
  // development. …", or "**In development.** …" as under a "## Status" heading). Such a line starts with the status
  // word the metadata gives, or sends the reader to the table.
  if (!sp.length) for (const f of ['README.md', 'SKILL.md']) {
    let text = ''; try { text = fs.readFileSync(path.join(ROOT, dir, f), 'utf8'); } catch { continue; }
    let stated = 0;
    text.split('\n').forEach((l, i) => {
      const said = l.match(/^(?:> ?)?\*\*Status:\*\*\s*(.*)$/i)?.[1] ?? l.match(/^(?:> ?)?\*\*(in development|tested|released|retired)\.\*\*/i)?.[1];
      if (said === undefined) return;
      stated++;
      const t = said.toLowerCase();
      if (!t.startsWith(meta.values.status) && !t.startsWith('see the table')) bad(`${dir}/${f}:${i + 1}`, `says "${said.slice(0, 40)}" where the SKILL.md metadata says "${meta.values.status}": start the line with that word, or with "see the table"`);
    });
    // the SKILL.md is what an agent is handed: its text says the status too, where a person or a page checker reads it
    if (f === 'SKILL.md' && !stated) bad(`${dir}/SKILL.md`, 'its text never states the status: add a line that starts "**Status:**", or a "## Status" section whose first line starts "**In development.**", "**Tested.**", "**Released.**" or "**Retired.**"');
  }
}

// 12 (second half). The README's skills tables: one row per skill folder, and each Status cell says what the SKILL.md
// says. A link in the cell counts as its words. A row this can't read is reported, never skipped.
{
  // a link in a cell counts as its words; brackets followed by text with a space in it are not a link, and count whole
  const plain = (c) => c.replace(/\[([^\]]*)\]\([^)\s]*\)/g, '$1').replace(/\s+/g, ' ').trim();
  const rows = new Map(); let head = null, tables = 0;
  let readme = ''; try { readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8'); } catch { bad('README.md', 'missing, so no skill\'s status is shown'); }
  // A line that puts a link into skills/ in front of a cell bar is a skills row to a reader, wherever it sits.
  const ROWLIKE = /\]\((?:\.?\/)?skills\/[^)\s]*\)\s*\|/, HTML_LINK = /href\s*=\s*["']?(?:\.?\/)?skills\//i;
  let inComment = false, inFence = false;
  readme.split('\n').forEach((l, i) => {
    const where = `README.md:${i + 1}`;
    // lines inside an HTML comment or a fenced block are not shown as rows, so they can't stand in for one that is
    let hidden = inFence || inComment;
    if (!inComment && /^\s*(?:```|~~~)/.test(l)) { inFence = !inFence; hidden = true; }
    else if (!inFence) for (let at = 0; ;) { const j = l.indexOf(inComment ? '-->' : '<!--', at); if (j < 0) break; hidden = true; inComment = !inComment; at = j + 3; }
    if (HTML_LINK.test(l)) bad(where, 'an HTML link into skills/: the check reads the markdown skills tables only, so a status written next to this link is not checked');
    if (hidden) { if (ROWLIKE.test(l)) bad(where, 'a skills table row inside an HTML comment or a code block: it is not shown as a row, so it is not read as one'); head = null; return; }
    // a row without its first |, or indented, still continues the table for a reader: report it and stay in the table
    if (!l.startsWith('|')) { if (ROWLIKE.test(l)) bad(where, 'looks like a skills table row but does not start with | at the left edge, so its status is not checked'); else head = null; return; }
    const parts = l.trimEnd().split(/(?<!\\)\|/), c = parts.slice(1, -1).map((x) => x.trim());
    if (!head) {   // the first row of a table is its header; a skills row there has no Skill/Status header over it
      head = c.includes('Skill') && c.includes('Status') ? { skill: c.indexOf('Skill'), status: c.indexOf('Status'), n: c.length } : { other: true };
      if (!head.other) tables++; else if (ROWLIKE.test(l)) bad(where, 'a skills row with no Skill and Status header row above it, so its status is not checked');
      return;
    }
    if (head.other) { if (ROWLIKE.test(l)) bad(where, 'a skills row in a table whose header has no Skill and Status columns, so its status is not checked'); return; }
    if (c.every((x) => /^:?-+:?$/.test(x))) return;
    if (parts.at(-1) !== '' || c.length !== head.n) { bad(where, `a skills table row with ${c.length} cells where the header has ${head.n} (a stray | ?), so its status is not checked`); return; }
    const m = c[head.skill].match(/^\[([^\]]+)\]\(skills\/([^)/]+)\/\)$/);
    if (!m || m[1] !== m[2]) { bad(where, 'a skills table row whose first cell is not [name](skills/name/), so its status is not checked'); return; }
    if (rows.has(m[1])) { bad(where, `${m[1]} has two rows in the skills tables`); return; }
    rows.set(m[1], { where, cell: plain(c[head.status]) });
  });
  if (readme && !tables) bad('README.md', 'no skills table (a header row with Skill and Status), so no skill\'s status is shown');
  for (const name of skills) {
    const row = rows.get(name);
    if (!row) { if (tables) bad('README.md', `${name} has no row in the skills tables`); continue; }
    if (statusOf.has(name) && row.cell !== statusOf.get(name)) bad(row.where, `the Status cell for ${name} says "${row.cell}" but skills/${name}/SKILL.md says "${statusOf.get(name)}". The SKILL.md is the source: make the cell say that`);
  }
  for (const [name, row] of rows) if (!skills.includes(name)) bad(row.where, `a row for ${name}, which has no folder under skills/`);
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

// 10. built-against records (offline: the shape, and the package.json pins). Every skill has one (the two Compact kits
// since 0.13.0).
{
  const { readRecords, RECORD } = await import(new URL('./freshness.mjs', import.meta.url));
  for (const r of readRecords(ROOT)) {
    if (r.missing) { bad(`skills/${r.name}`, `no ${RECORD} (what it was last measured on; see tools/freshness.mjs)`); continue; }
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
