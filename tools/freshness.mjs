#!/usr/bin/env node
// tools/freshness.mjs: which skills were built against something that has moved on since.
// Every skill folder holds a built-against.json: what it was last measured on (runtime, packages and their versions,
// MCP servers, GitHub tags it pins, the Midnight City skill stamp, the date, the pass counts). This compares each record
// with what is current and lists the stale skills in plain words. Zero dependencies, Node 20+.
//
//   node tools/freshness.mjs                 every record against npm, GitHub tags, the City skill and Node releases
//   node tools/freshness.mjs --offline       only the checks that need no network (the repo gate runs these)
//   node tools/freshness.mjs --json          the same result as JSON (for a scheduled job)
//   options: --root <repo> · --max-age <days, default 30> · --city-stamp <stamp> (skip the City download) · --only <skill,…>
//
// Reads only public sources, with no key: registry.npmjs.org (the same answer as `npm view <name> version`),
// `git ls-remote --tags` on public GitHub repos, the City's public skill zip (read in memory, nothing in it is run),
// nodejs.org/dist/index.json. Never installs, writes or runs anything from a skill.
// Exit: 0 all fresh · 1 something is stale or has no record · 2 usage error · 3 nothing stale found, but a source
// could not be read (so "fresh" is not proven).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

export const RECORD = 'built-against.json';
export const CITY_ZIP = 'https://midnight.city/observer/api/skill/midnight-city-direct-control.zip';
const PLAIN = /^\d+\.\d+\.\d+$/;
// The City skill's stamp is an ISO time (as stack-watch's city-skill.mjs requires); anything else is not a stamp.
export const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z$/;
const isStamp = (x) => typeof x === 'string' && STAMP.test(x) && !Number.isNaN(Date.parse(x));
const DAY = 86_400_000;

// ── versions ────────────────────────────────────────────────────────────────
export const cmpV = (a, b) => { const x = a.split('.').map(Number), y = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
/** "compactc-v0.31.1" → { prefix: "compactc-v", v: "0.31.1" }; null when it doesn't end in x.y.z */
export const splitTag = (t) => { const m = /^(.*?)(\d+\.\d+\.\d+)$/.exec(String(t)); return m ? { prefix: m[1], v: m[2] } : null; };

// ── local checks (no network) ───────────────────────────────────────────────
const readJSON = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const skillsIn = (root) => { const d = path.join(root, 'skills'); return fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name).sort() : []; };
function packageFiles(dir) {   // every package.json under a skill, not inside node_modules
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p); else if (e.name === 'package.json') out.push(p);
  } };
  walk(dir);
  return out;
}
/** A record's shape, and that it agrees with the skill's own package.json pins. Returns a list of problems (strings). */
export function recordProblems(rec, { name, dir, today = new Date() } = {}) {
  const p = [];
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return ['not a JSON object'];
  if (rec.skill !== name) p.push(`"skill" is ${JSON.stringify(rec.skill)}, not "${name}"`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(rec.measured ?? '') || Number.isNaN(Date.parse(rec.measured))) p.push('"measured" must be a date, YYYY-MM-DD');
  else if (Date.parse(rec.measured) > today.getTime() + DAY) p.push('"measured" is in the future');
  if (!rec.runtime || typeof rec.runtime !== 'object' || !('node' in rec.runtime) || (rec.runtime.node !== null && !PLAIN.test(String(rec.runtime.node)))) p.push('"runtime.node" must be the x.y.z it was measured on (null if it was not written down)');
  if (rec.commits != null && (typeof rec.commits !== 'object' || Object.values(rec.commits).some((v) => !/^[0-9a-f]{40}$/.test(v)))) p.push('"commits" must be owner/repo → a full 40-hex commit');
  for (const k of ['npm', 'mcp', 'github']) {
    if (rec[k] == null) continue;
    if (typeof rec[k] !== 'object' || Array.isArray(rec[k])) { p.push(`"${k}" must be an object of name → version`); continue; }
    for (const [n, v] of Object.entries(rec[k])) if (k === 'github' ? !splitTag(v) : !PLAIN.test(String(v))) p.push(`${k} ${n}: "${v}" is not an exact version`);
  }
  if (rec.city != null && (typeof rec.city !== 'object' || !('skill' in rec.city))) p.push('"city" must be { "skill": "<stamp>" or null }');
  if (rec.city?.skill != null && !isStamp(rec.city.skill)) p.push('"city.skill" must be the City skill\'s version stamp (an ISO time such as 2026-11-27T20:32:10Z)');
  if (!Array.isArray(rec.tests) || !rec.tests.length) p.push('"tests" must list at least one run: { "run", "passed", "total" }');
  else for (const t of rec.tests) if (typeof t?.run !== 'string' || !Number.isInteger(t.passed) || !Number.isInteger(t.total) || t.passed > t.total || t.total < 1) p.push(`test ${JSON.stringify(t?.run ?? t)}: needs "run", and whole "passed" ≤ "total"`);
  if (dir) for (const f of packageFiles(dir)) {   // every EXACT pin in a package.json must be in the record, at the same version
    let pkg; try { pkg = readJSON(f); } catch { p.push(`${path.relative(dir, f)} is not valid JSON`); continue; }
    const pins = {};
    const fixture = /(?:^|\/)(?:tests?|fixtures?|__tests__)\//.test(path.relative(dir, f));   // a test's own made-up package
    for (const k of ['dependencies', 'devDependencies', 'optionalDependencies', 'overrides']) for (const [n, v] of Object.entries(pkg[k] ?? {})) {
      if (typeof v !== 'string') continue;
      const w = v.replace(/^=/, '');
      if (!PLAIN.test(w)) { if (!fixture) p.push(`${path.relative(dir, f)}: ${n} is "${v}", not an exact version; a skill pins exact versions so its record can say what it was measured on`); continue; }
      if (fixture) continue;
      if (pins[n] && pins[n] !== w) p.push(`${path.relative(dir, f)} pins ${n} at both ${pins[n]} and ${w}`);
      pins[n] = w;
    }
    for (const [n, v] of Object.entries(pins)) { const have = rec.npm?.[n]; if (have !== v) p.push(`${path.relative(dir, f)} pins ${n} ${v}, the record says ${have ?? 'nothing'}`); }
  }
  if (dir) for (const [f, kind, n, v] of textPins(dir)) {   // pins written in docs and code: "name@=1.2.3", "owner/repo@<sha> # v1.2.3", "github:owner/repo#<sha>", a GitHub archive URL of a commit
    if (kind === 'untagged') { p.push(`${f} pins ${n} by commit with no "# vX.Y.Z" comment; say which tag it is`); continue; }
    const have = kind === 'github' ? rec.github?.[n] : kind === 'commit' ? rec.commits?.[n] : rec.npm?.[n] ?? rec.mcp?.[n];
    if (have !== v) p.push(`${f} pins ${n} ${kind === 'commit' ? `at commit ${v.slice(0, 7)}` : v}, the record says ${have ? (kind === 'commit' ? have.slice(0, 7) : have) : 'nothing'}${kind === 'commit' ? ' (add it under "commits")' : ''}`);
  }
  return p;
}
// Pins written as text in a skill's markdown and scripts: npm's exact form (name@=1.2.3, a pre-release too), an action
// or repo pinned by commit with its tag in a comment (owner/repo@<40 hex> # v1.2.3), and an npx-from-git commit
// (github:owner/repo#<40 hex>, or the same commit as an archive, https://github.com/owner/repo/archive/<40 hex>.tar.gz, .tgz or .zip).
// Returns [[file, 'npm' | 'github' | 'commit' | 'untagged', name, version or sha]].
// Not read: a bare name@1.2.3 (lockfiles and prose use that form for other things), and other ways to fetch a repo
// (codeload.github.com, /tarball/, an archive of a branch, a tag or a short commit id): a skill that uses one is not held
// to its record.
export function textPins(dir) {
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(md|m?js|sh|ya?ml)$/.test(e.name) && !/^package(-lock)?\.json$/.test(e.name)) for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
      const f = path.relative(dir, p);
      for (const m of line.matchAll(/((?:@[\w.-]+\/)?[\w.-]+)@=(\d+\.\d+\.\d+(?:-[\w.]+)?)/g)) out.push([f, 'npm', m[1], m[2]]);
      for (const m of line.matchAll(/\b([\w.-]+\/[\w.-]+)@[0-9a-fA-F]{40}\b(\s*#\s*(v?\d+\.\d+\.\d+)\b)?/g)) out.push(m[3] ? [f, 'github', m[1], m[3]] : [f, 'untagged', m[1], '']);
      for (const m of line.matchAll(/github:([\w.-]+\/[\w.-]+)#([0-9a-fA-F]{40})\b/g)) out.push([f, 'commit', m[1], m[2].toLowerCase()]);
      for (const m of line.matchAll(/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/archive\/([0-9a-fA-F]{40})\.(?:tar\.gz|tgz|zip)\b/g)) out.push([f, 'commit', m[1], m[2].toLowerCase()]);
    }
  } };
  walk(dir);
  return out;
}
/** Is this SKILL.md's own status, in the frontmatter's metadata block, "retired"? (tools/check.mjs holds that block to one shape.) */
export function isRetired(text) {
  const block = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1].match(/(?:^|\n)metadata:\n((?: {2}.*(?:\n|$))*)/)?.[1] ?? '';
  return /^ {2}status: "?retired"?$/m.test(block);
}
/** Every skill's record, read from disk: [{ name, rec, problems, missing, retired }] */
export function readRecords(root, only = null) {
  return skillsIn(root).filter((n) => !only || only.includes(n)).map((name) => {
    const dir = path.join(root, 'skills', name), f = path.join(dir, RECORD);
    let retired = false; try { retired = isRetired(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8')); } catch { /* no SKILL.md: the repo check says so */ }
    if (!fs.existsSync(f)) return { name, rec: null, missing: true, problems: [], retired };
    let rec; try { rec = readJSON(f); } catch (e) { return { name, rec: null, missing: false, problems: [`${RECORD} is not valid JSON`], retired }; }
    return { name, rec, missing: false, problems: recordProblems(rec, { name, dir }), retired };
  });
}

// ── what is current (network) ───────────────────────────────────────────────
export async function getCapped(url, { ms = 20_000, max = 5 * 1024 * 1024 } = {}) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(url, { signal: ac.signal, headers: { 'user-agent': 'halfhand-skills-freshness' } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const len = Number(r.headers.get('content-length') ?? 0); if (len > max) throw new Error(`over ${max} bytes`);
    const parts = []; let got = 0;   // read in pieces, so a reply with no length can't grow past the cap
    for await (const c of r.body) { got += c.length; if (got > max) { ac.abort(); throw new Error(`over ${max} bytes`); } parts.push(c); }
    return Buffer.concat(parts.map((c) => Buffer.from(c)));
  } catch (e) { throw new Error(e.name === 'AbortError' ? `no answer in ${ms / 1000} s` : e.message); }
  finally { clearTimeout(t); }
}
export async function npmLatest(name) {   // the "latest" dist-tag, as `npm view <name> version` gives it
  const j = JSON.parse((await getCapped(`https://registry.npmjs.org/${name.replace('/', '%2F')}/latest`)).toString('utf8'));
  if (!PLAIN.test(j.version ?? '')) throw new Error('no plain x.y.z latest');
  return j.version;
}
export const GIT_ENV = () => ({ PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: os.tmpdir(), GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'true', SSH_ASKPASS: 'true', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CEILING_DIRECTORIES: '/' });
export const GIT_ARGS = (repo) => ['-c', 'credential.helper=', '-c', 'core.askPass=true', '-c', 'core.sshCommand=false', 'ls-remote', '--tags', '--refs', `https://github.com/${repo}`];
// Public repo tags, read as a stranger: no credential helper, no keychain, no prompt, no gitconfig (so no
// insteadOf rewrite to ssh). A private or missing repo is "could not list", never read with someone's token.
export function gitTags(repo, ms = 30_000) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return Promise.reject(new Error('not owner/repo'));
  const env = GIT_ENV();
  return new Promise((res, rej) => execFile('git', GIT_ARGS(repo), { timeout: ms, env, cwd: os.tmpdir() }, (e, out) => {   // outside any checkout, so no repo's own config applies
    if (e) return rej(new Error(e.killed ? `no answer in ${ms / 1000} s` : 'could not list tags (repo missing, private or offline)'));
    res(out.split('\n').map((l) => l.split('refs/tags/')[1]).filter(Boolean));
  }));
}
// The newest x.y.z tag with this prefix. A "v" series that drops its "v" (v1.0.0 → 2.0.0) counts as the same series.
export const latestTag = (tags, prefix) => { const ok = new Set([prefix, ...(prefix === 'v' ? [''] : prefix === '' ? ['v'] : [])]); return tags.map(splitTag).filter((t) => t && ok.has(t.prefix)).map((t) => t.v).sort(cmpV).at(-1) ?? null; };
/** SKILL.md's version stamp from a zip, read in memory (central directory; stored or deflated). */
export function zipStamp(buf) {
  const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (eocd < 0) throw new Error('not a zip');
  let at = buf.readUInt32LE(eocd + 16); const n = buf.readUInt16LE(eocd + 10);
  const found = [];
  for (let i = 0; i < n; i++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('bad zip directory');
    const method = buf.readUInt16LE(at + 10), csize = buf.readUInt32LE(at + 20), nlen = buf.readUInt16LE(at + 28), xlen = buf.readUInt16LE(at + 30), clen = buf.readUInt16LE(at + 32), local = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nlen).toString('utf8');
    if (/(^|\/)SKILL\.md$/.test(name) && name.split('/').length <= 2) found.push({ name, method, csize, local });
    at += 46 + nlen + xlen + clen;
  }
  if (!found.length) throw new Error('no SKILL.md in the zip');
  if (found.length > 1) throw new Error(`more than one SKILL.md in the zip (${found.length}), so which skill this is isn't clear`);
  const { method, csize, local } = found[0];
  const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28), data = buf.subarray(start, start + csize);
  const text = (method === 0 ? data : method === 8 ? zlib.inflateRawSync(data, { maxOutputLength: 2 * 1024 * 1024 }) : null)?.toString('utf8').replace(/\r\n/g, '\n');
  if (text == null) throw new Error('SKILL.md is packed in a way this reader does not know');
  const front = /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? '';   // the stamp lives in the frontmatter, nowhere else
  const stamp = /^version:\s*"([^"\n]{1,40})"/m.exec(front)?.[1];
  if (!isStamp(stamp)) throw new Error('SKILL.md has no version stamp in its frontmatter (an ISO time)');
  return stamp;
}
export async function cityStamp(url = CITY_ZIP) { return zipStamp(await getCapped(url, { ms: 30_000 })); }
export async function nodeLines() {   // { latest: x.y.z, latestOf: { major: x.y.z } }
  const rows = JSON.parse((await getCapped('https://nodejs.org/dist/index.json')).toString('utf8'));
  const vs = rows.map((r) => String(r.version).replace(/^v/, '')).filter((v) => PLAIN.test(v)).sort(cmpV);
  const latestOf = {}; for (const v of vs) latestOf[v.split('.')[0]] = v;
  return { latest: vs.at(-1), latestOf };
}

// ── the comparison ──────────────────────────────────────────────────────────
/**
 * records: from readRecords(). sources: { npm(name), tags(repo), city(), node() } (async, may throw), so a test or a
 * scheduled job can bring its own. Returns { today, skills: [{ name, state: fresh|stale|unknown|none|retired, why: [...], info: [...] }], unread: [...] }.
 */
export async function compare(records, sources, { today = new Date(), maxAge = 30 } = {}) {
  const memo = new Map(), unread = new Set();
  const ask = (key, fn) => { if (!memo.has(key)) memo.set(key, Promise.resolve().then(fn).then((v) => ({ v }), (e) => ({ e: e.message }))); return memo.get(key); };
  // ask every source at once, before the per-skill loop: a slow network costs one timeout, not one per source
  for (const { rec, retired } of records) if (rec && !retired) {
    for (const k of ['npm', 'mcp']) for (const n of Object.keys(rec[k] ?? {})) ask(`npm:${n}`, () => sources.npm(n));
    for (const r of Object.keys(rec.github ?? {})) ask(`gh:${r}`, () => sources.tags(r));
    if (rec.city?.skill) ask('city', () => sources.city());
    if (rec.runtime?.node) ask('node', () => sources.node());
  }
  const out = [];
  for (const { name, rec, missing, problems, retired } of records) {
    const why = [], info = [], unk = [];
    if (missing && retired) { out.push({ name, state: 'retired', why, info: ['retired: not kept up to date, and it has no record'] }); continue; }
    if (missing) { out.push({ name, state: 'none', why: [`no ${RECORD}: what it runs on was never written down`], info }); continue; }
    if (!rec) { out.push({ name, state: 'stale', why: problems, info }); continue; }
    if (retired && !problems.length) { out.push({ name, state: 'retired', why, info: ['retired: not kept up to date, so not compared'], measured: rec.measured, tests: rec.tests }); continue; }
    for (const p of problems) why.push(`record: ${p}`);
    const age = Math.floor((today.getTime() - Date.parse(rec.measured)) / DAY);
    if (age > maxAge) why.push(`last measured ${rec.measured}, ${age} days ago (more than ${maxAge})`);
    for (const t of rec.tests ?? []) if (Number.isInteger(t.passed) && t.passed < t.total) why.push(`not green when measured: ${t.run} passed ${t.passed} of ${t.total}`);
    for (const k of ['npm', 'mcp']) for (const [n, v] of Object.entries(rec[k] ?? {})) {
      const r = await ask(`npm:${n}`, () => sources.npm(n));
      if (r.e) { unk.push(`${n}: npm not read (${r.e})`); unread.add(`npm ${n}`); continue; }
      const c = cmpV(r.v, String(v));
      if (c > 0) why.push(`${k === 'mcp' ? 'MCP server ' : ''}${n} ${v} → ${r.v} on npm`);
      else if (c < 0) info.push(`${n} ${v} is newer than npm's latest ${r.v} (a pre-release?)`);
    }
    for (const [repo, tag] of Object.entries(rec.github ?? {})) {
      const t = splitTag(tag); if (!t) continue;
      const r = await ask(`gh:${repo}`, () => sources.tags(repo));
      if (r.e) { unk.push(`${repo}: tags not read (${r.e})`); unread.add(`github ${repo}`); continue; }
      const top = latestTag(r.v, t.prefix);
      if (!top) { unk.push(`${repo}: no ${t.prefix}x.y.z tag found`); continue; }
      if (cmpV(top, t.v) > 0) why.push(`${repo} ${tag} → ${t.prefix}${top}`);
    }
    if (rec.city) {
      const r = await ask('city', () => sources.city());
      if (rec.city.skill == null) unk.push('uses the Midnight City but no City skill stamp was recorded');
      else if (r.e) { unk.push(`City skill not read (${r.e})`); unread.add('City skill'); }
      else if (!isStamp(r.v)) { unk.push(`the City's skill stamp "${String(r.v).slice(0, 40)}" is not an ISO time, so it can't be compared`); unread.add('City skill'); }
      else if (Date.parse(r.v) === Date.parse(rec.city.skill)) { /* the same instant */ }
      else if (Date.parse(r.v) > Date.parse(rec.city.skill)) why.push(`Midnight City skill ${rec.city.skill} → ${r.v}`);
      else unk.push(`the City's skill stamp went back (${r.v}, recorded ${rec.city.skill}): a cached copy, or a rollback`);
    }
    if (rec.runtime && rec.runtime.node === null) info.push('the Node version of that run was not written down');
    if (rec.runtime?.node) {
      const r = await ask('node', () => sources.node());
      if (r.e) unread.add('Node releases');   // Node is only ever information, but say it wasn't read
      else if (typeof rec.runtime.node === 'string') {
        const major = rec.runtime.node.split('.')[0], same = r.v.latestOf[major];
        if (same && cmpV(same, rec.runtime.node) > 0) info.push(`measured on Node ${rec.runtime.node}; ${same} is out`);
        if (Number(r.v.latest.split('.')[0]) > Number(major)) info.push(`not measured on Node ${r.v.latest.split('.')[0]} (latest ${r.v.latest})`);
      }
    }
    for (const n of rec.notMeasured ?? []) info.push(`not measured: ${n}`);
    out.push({ name, state: why.length ? 'stale' : unk.length ? 'unknown' : 'fresh', why: [...why, ...unk], info, measured: rec.measured, tests: rec.tests });
  }
  return { today: today.toISOString().slice(0, 10), skills: out, unread: [...unread] };
}

export function render(res) {
  const n = (s) => res.skills.filter((x) => x.state === s || (s === 'fresh' && x.state === 'ok')).length;
  const ok = res.offline ? 'ok' : 'fresh';   // offline, nothing was compared, so nothing is called fresh
  const L = [`freshness ${res.today}${res.offline ? ' (offline)' : ''} · ${res.skills.length} skill(s) · ${n('stale')} stale · ${n('none')} with no record · ${n('unknown')} unknown · ${n('fresh')} ${ok}${n('retired') ? ` · ${n('retired')} retired` : ''}`];
  const order = { stale: 0, none: 1, unknown: 2, fresh: 3, ok: 3, retired: 4 }, label = { retired: 'RETIRED', stale: 'STALE', none: 'NO RECORD', unknown: 'UNKNOWN', fresh: ok, ok: 'ok' };
  for (const s of [...res.skills].sort((a, b) => order[a.state] - order[b.state] || a.name.localeCompare(b.name))) {
    const pass = (s.tests ?? []).map((t) => `${t.passed}/${t.total}`).join(', ');
    L.push(`${label[s.state].padEnd(9)} ${s.name}${s.measured ? ` (measured ${s.measured}${pass ? `, ${pass}` : ''})` : ''}`);
    for (const w of s.why) L.push(`          - ${w}`);
    for (const i of s.info) L.push(`          · ${i}`);
  }
  if (res.unread.length) L.push('', `Not read this time: ${res.unread.join(', ')}. A skill that depends on them is UNKNOWN, not fresh.`);
  return L.join('\n');
}
export const exitCode = (res) => (res.skills.some((s) => s.state === 'stale' || s.state === 'none') ? 1 : res.skills.some((s) => s.state === 'unknown') || res.unread?.length ? 3 : 0);

// ── command line ────────────────────────────────────────────────────────────
async function main(argv) {
  const o = { root: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), maxAge: 30 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = () => { if (argv[i + 1] === undefined) { console.log(`${a} needs a value`); process.exit(2); } return argv[++i]; };
    if (a === '--offline') o.offline = true; else if (a === '--json') o.json = true;
    else if (a === '--root') o.root = path.resolve(v()); else if (a === '--max-age') o.maxAge = Number(v());
    else if (a === '--city-stamp') o.cityStamp = v(); else if (a === '--only') o.only = v().split(',');
    else { console.log(`unknown option ${a}\nusage: freshness.mjs [--offline] [--json] [--root <repo>] [--max-age <days>] [--city-stamp <stamp>] [--only <skill,…>]`); process.exit(2); }
  }
  if (!Number.isInteger(o.maxAge) || o.maxAge < 1) { console.log('--max-age needs a whole number of days'); process.exit(2); }
  if (o.cityStamp && Number.isNaN(Date.parse(o.cityStamp))) { console.log('--city-stamp is not a date stamp'); process.exit(2); }
  if (o.only) { const have = new Set(skillsIn(o.root)), bad = o.only.filter((n) => !have.has(n)); if (bad.length) { console.log(`--only: no skill named ${bad.join(', ')}`); process.exit(2); } }
  const records = readRecords(o.root, o.only);
  if (!records.length) { console.log(`no skills under ${o.root}/skills`); process.exit(2); }
  const offline = () => Promise.reject(new Error('offline'));
  const sources = o.offline ? { npm: offline, tags: offline, city: offline, node: offline }
    : { npm: npmLatest, tags: (r) => gitTags(r), city: o.cityStamp ? async () => o.cityStamp : () => cityStamp(), node: nodeLines };
  const res = await compare(records, sources, { maxAge: o.maxAge });
  if (o.offline) {   // only what needs no network: records missing, broken, out of step with package.json, old or red
    for (const s of res.skills) { s.why = s.why.filter((w) => !/not read \(offline\)/.test(w)); if (s.state === 'unknown' && !s.why.length) s.state = 'fresh'; }
    res.unread = []; res.offline = true;
    for (const s of res.skills) if (s.state === 'fresh') s.state = 'ok';   // offline nothing was compared, so nothing is called fresh
  }
  console.log(o.json ? JSON.stringify(res, null, 1) : render(res) + (o.offline ? '\n(offline: versions were not compared with npm, GitHub or the City)' : ''));
  process.exit(exitCode(res));
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2));
