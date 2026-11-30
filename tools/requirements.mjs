#!/usr/bin/env node
// tools/requirements.mjs: requirement ids. A skill's README can list what it guarantees, one line per promise:
//
//   ## What it guarantees
//   - **LC-01** `3f9a1c` It never prints the text that matched, only the file, line and rule.
//
// The id is 2 to 5 capitals, a dash and 2 or 3 digits, unique in the repo. The six hex characters are the start of the
// sha256 of the line's text, so changing the promise changes its hash. A test names what it covers in a comment:
//
//   // covers: LC-01@3f9a1c
//
// The check (also run by tools/check.mjs) refuses: a README hash that doesn't match its text (fix it with --print);
// an id used twice; a test naming an id that doesn't exist; and a test naming a hash the line no longer has, which
// means the promise changed after the test was written, so someone must read the test again and update the reference.
// A promise no test names is listed, not refused.
//
//   node tools/requirements.mjs           the check
//   node tools/requirements.mjs --print   every id with the hash its text has now (to paste into the README)
// Exit 0 clean, 1 problems, 2 usage error.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ID = /\b([A-Z]{2,5}-\d{2,3})\b/;
export const hashOf = (text) => crypto.createHash('sha256').update(String(text).replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 6);
const LINE = /^- \*\*([A-Z]{2,5}-\d{2,3})\*\*\s+`([0-9a-f]{6})`\s+(.+)$/;
const COVERS = /covers:\s*((?:[A-Z]{2,5}-\d{2,3}@[0-9a-f]{6}[\s,]*)+)/g;
const COVERS_ANY = /\bcovers\b\s*:?\s*[A-Za-z]{2,5}-\d/i;   // anything that looks like a citation, to catch malformed ones

/** The "What it guarantees" lines of one README: [{ id, stored, text, line }] plus lines that look like one but don't parse. */
// A promise may wrap onto indented lines below it; those count as its text too. Any other list item under the heading
// that isn't "- **ID** `hash` text" is reported, so a promise can't hide in another layout. The section runs to the
// next heading (keep the promises under their own heading).
export function guarantees(md) {
  const out = [], bad = [];
  let inside = false, last = null;
  String(md).split('\n').forEach((raw, i) => {
    if (/^#{1,6}\s/.test(raw)) { inside = /^#{2,3}\s+what it guarantees\b/i.test(raw); last = null; return; }
    if (!inside) return;
    if (!raw.trim()) { last = null; return; }
    if (last && /^\s+\S/.test(raw) && !/^\s+(?:[-*+]|\d+[.)])\s/.test(raw)) { last.text += ` ${raw.trim()}`; return; }   // a wrapped line
    const m = LINE.exec(raw);
    if (m) { last = { id: m[1], stored: m[2], text: m[3], line: i + 1 }; out.push(last); return; }
    if (/^\s*(?:[-*+>]|\d+[.)])\s/.test(raw)) { bad.push(i + 1); last = null; return; }   // a list item or quote that isn't a promise line
    last = null;   // a paragraph between promises: allowed, it ends a wrapped promise
  });
  return { lines: out, bad };
}
/** Every "covers: ID@hash" in a text: [{ id, hash, line }] */
export function covers(text, bad = []) {
  const out = [];
  String(text).split('\n').forEach((l, i) => {
    let n = 0;
    for (const m of l.matchAll(COVERS)) for (const c of m[1].split(/[\s,]+/).filter(Boolean)) { const [id, hash] = c.split('@'); out.push({ id, hash, line: i + 1 }); n++; }
    const after = /\bcovers\b\s*:?(.*)$/i.exec(l)?.[1] ?? '';
    const tokens = after.split(/[\s,]+/).filter((x) => /^[A-Za-z]{2,5}-\d/.test(x));
    if ((!n && COVERS_ANY.test(l)) || tokens.some((x) => !/^[A-Z]{2,5}-\d{2,3}@[0-9a-f]{6}$/.test(x))) bad.push(i + 1);   // no colon, capitals in the hash, a missing @hash
  });
  return out;
}
const walk = (d, keep, out = []) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) {
  if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
  const p = path.join(d, e.name); if (e.isDirectory()) walk(p, keep, out); else if (keep(p)) out.push(p);
} return out; };

export function checkRepo(root) {
  const problems = [], reqs = new Map(), untested = [];
  const skills = path.join(root, 'skills');
  const readmes = fs.existsSync(skills) ? fs.readdirSync(skills).map((s) => path.join(skills, s, 'README.md')).filter((f) => fs.existsSync(f)) : [];
  for (const f of readmes) {
    const rel = path.relative(root, f), { lines, bad } = guarantees(fs.readFileSync(f, 'utf8'));
    for (const n of bad) problems.push(`${rel}:${n}: a line under "What it guarantees" that isn't "- **ID** \`hash\` text"`);
    for (const r of lines) {
      if (reqs.has(r.id)) { problems.push(`${rel}:${r.line}: ${r.id} is used twice (also ${reqs.get(r.id).where})`); continue; }
      const now = hashOf(r.text);
      if (now !== r.stored) problems.push(`${rel}:${r.line}: ${r.id}'s text changed; its hash is now ${now}. Put that in the README, then read again each test that covers ${r.id} and update its reference`);
      reqs.set(r.id, { now, where: `${rel}:${r.line}`, tested: false });
    }
  }
  const SCAN = (p) => /\.(m?js|cjs|ts|sh|py|json)$/.test(p) || (/\.md$/.test(p) && !/README\.md$/.test(p));
  const code = fs.existsSync(skills) ? walk(skills, SCAN) : [];
  const toolsDir = path.join(root, 'tools');
  if (fs.existsSync(toolsDir)) code.push(...walk(toolsDir, (p) => SCAN(p) && !/requirements(\.test)?\.mjs$/.test(p)));
  for (const f of code) {
    const bad = [], cs = covers(fs.readFileSync(f, 'utf8'), bad);
    for (const n of bad) problems.push(`${path.relative(root, f)}:${n}: looks like a "covers:" citation but isn't "covers: ID@hash" (six lower-case hex)`);
    for (const c of cs) {
    const rel = `${path.relative(root, f)}:${c.line}`, r = reqs.get(c.id);
    if (!r) { problems.push(`${rel}: covers ${c.id}, which no README lists`); continue; }
    r.tested = true;
    if (c.hash !== r.now) problems.push(`${rel}: covers ${c.id} as it read at ${c.hash}; the promise has changed since (now ${r.now}). Read the test against the new text, then update the reference`);
  } }
  for (const [id, r] of reqs) if (!r.tested) untested.push(`${id} (${r.where})`);
  return { problems, untested, count: reqs.size };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {   // real paths: /var and /private/var are one folder on macOS
  const a = process.argv.slice(2), root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  if (a.some((x) => x !== '--print')) { console.log('usage: requirements.mjs [--print]'); process.exit(2); }
  if (a.includes('--print')) {
    for (const s of fs.readdirSync(path.join(root, 'skills'))) { const f = path.join(root, 'skills', s, 'README.md'); if (!fs.existsSync(f)) continue; for (const r of guarantees(fs.readFileSync(f, 'utf8')).lines) console.log(`${r.id} \`${hashOf(r.text)}\`${hashOf(r.text) === r.stored ? '' : ' (README says ' + r.stored + ')'}  skills/${s}/README.md:${r.line}`); }
    process.exit(0);
  }
  const { problems, untested, count } = checkRepo(root);
  for (const p of problems) console.log(p);
  if (untested.length) console.log(`no test names: ${untested.join(', ')}`);
  console.log(`\nrequirements: ${problems.length ? `${problems.length} problem(s)` : 'clean'} · ${count} requirement id(s)`);
  process.exit(problems.length ? 1 : 0);
}
