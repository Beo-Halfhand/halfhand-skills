// Shared helpers for the held-out tests. Written from README.md, SKILL.md and
// references/ only; the checker is run as a black box.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const SKILL = join(here, '..');
// GROUND_FAULT may point at another copy of the checker (e.g. a committed version); default: this skill's.
export const GF = process.env.GROUND_FAULT ?? join(SKILL, 'scripts', 'ground-fault.mjs');

const dirs = [];
export function tmp() {
  const d = mkdtempSync(join(tmpdir(), 'gf-held-out-'));
  dirs.push(d);
  return d;
}
export function cleanup() {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
}

let n = 0;
/** Write content (object -> JSON) to a fresh temp file and return its path. */
export function file(content, name) {
  const d = tmp();
  const p = join(d, name ?? `design-${++n}.json`);
  writeFileSync(p, typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  return p;
}

/** Run the checker. args: extra CLI args. opts: { env, cwd, nodeArgs }. */
export function run(path, args = [], opts = {}) {
  const r = spawnSync(process.execPath, [...(opts.nodeArgs ?? []), GF, path, ...args], {
    encoding: 'utf8',
    env: opts.env ?? process.env,
    cwd: opts.cwd ?? SKILL,
    timeout: 60000,
  });
  let json = null;
  if (args.includes('json')) { try { json = JSON.parse(r.stdout); } catch {} }
  return { code: r.status, stdout: r.stdout ?? '', stderr: r.stderr ?? '', json };
}

/** Run a design object with --format json; returns { code, json, codes, find(code) }. */
export function check(design, extra = []) {
  const r = run(file(design), ['--format', 'json', ...extra]);
  const findings = r.json?.findings ?? [];
  return {
    ...r,
    findings,
    codes: findings.map(f => f.code),
    has: c => findings.some(f => f.code === c),
    find: c => findings.filter(f => f.code === c),
  };
}

/** A clean baseline design: 6 holders, rounds of at least 3, adds only, commitments,
 *  fresh pseudonym per round, total public at round end, organiser sees amounts. */
// GF-30 (aa09b5): a total at round end or once over 2+ hidden actors gives GF-L17 (kinds all, member),
// NARROWS or LEAK by how likely an extreme is; an acceptance at leak covers both.
// The baseline accepts both with a reason so it stays clean; an entry that finds nothing is only a
// note (GF-N04). Tests about GF-L17 itself build designs without these.
export const L17 = [
  { rule: 'GF-L17', variant: 'all', severity: 'leak', why: 'A total at its very lowest or highest is rare enough for this co-op.' },
  { rule: 'GF-L17', variant: 'member', severity: 'leak', why: 'A total at its very lowest or highest is rare enough for this co-op.' },
];
export function base(over = {}) {
  return {
    accept: [...L17],
    settings: 'disclosure-kit/0',
    name: 'held-out base',
    unit: 'sacks of rice',
    holders: { max: 6 },
    rounds: { min_per_round: 3 },
    operations: ['add'],
    amounts: { max: 500, stored_as: 'commitment' },
    ids: 'per_round',
    public: [{ fact: 'total', when: 'round_end' }],
    sees_amounts: 'organiser',
    ...over,
  };
}

let failures = 0, passes = 0;
export function ok(cond, label, detail) {
  if (cond) { passes++; return; }
  failures++;
  console.log(`FAIL ${label}`);
  if (detail !== undefined) console.log('     ' + String(typeof detail === 'string' ? detail : JSON.stringify(detail)).split('\n').join('\n     '));
}
export function finish(name) {
  cleanup();
  console.log(`${name}: ${passes} passed, ${failures} failed`);
  process.exit(failures ? 1 : 0);
}
export const brief = r => ({ code: r.code, codes: r.codes, stderr: r.stderr.slice(0, 400) });
