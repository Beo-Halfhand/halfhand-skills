#!/usr/bin/env node
// tools/ci-plan.mjs: which CI jobs a change needs, and whether the jobs that ran add up to a pass.
//
// The shared checks (tools/check.mjs, its self-test, requirement ids, the commit guard, gitleaks) run on every push. A skill's
// own jobs (self-test, held-out tests, mutant sweeps) run when a file under that skill changed, or under a skill it uses
// (SKILLS below: pig-chase-starter runs city-driver-starter's driver, so a driver change runs the pig tests too). Anything
// under tools/ or .github/, and any file this list doesn't know, runs every job. Root docs (README.md, CHANGELOG.md,
// CONTRIBUTING.md, LICENSE, NOTICE, .gitignore) and .claude-plugin/ run the shared checks only: no skill's tests read them.
// Tags (v*), the nightly schedule and a manual run always run every job.
//
// What "changed" means: every file that differs between HEAD and its merge-base with main (a pull request: with its base),
// so the commit land.sh lands had every job its whole change needs, however many pushes it took.
//
//   node tools/ci-plan.mjs                      what CI would run for this branch (merge-base with origin/main ..HEAD)
//   node tools/ci-plan.mjs --range A..B         the same for any range
//   node tools/ci-plan.mjs --files a b ...      the same for a list of paths
//   node tools/ci-plan.mjs --github             in CI: reads GITHUB_EVENT_NAME, GITHUB_REF and PR_BASE, writes the outputs
//                                               `full`, `run` (skill -> true/false) and `jobs` (job -> true/false)
//   node tools/ci-plan.mjs --verdict            in CI's last job: NEEDS is toJSON(needs); passes only when plan and shared
//                                               passed, every job the plan asked for passed, and every other job was skipped
//   node tools/ci-plan.mjs --self-check         the list below against the repo: every skill folder is listed, every code
//                                               reference from one skill's files into another skill is a listed use, and
//                                               the workflow's jobs, their `if:` lines and the last job's `needs:` match JOBS
// Exit 0 ok, 1 a refusal (unknown skill, a failed verdict, a self-check finding), 2 usage error. Reads git only.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const WORKFLOW = '.github/workflows/check.yml';

// Each skill: the CI jobs that test it, and the other skills its tests or code use. A skill with no jobs is covered by the
// shared checks alone (fit-check and nightgate-anchor have no self-test in CI).
export const SKILLS = {
  'agent-memory-vault': { jobs: ['light'] },
  'agent-owner-controls': { jobs: ['light'], uses: ['city-driver-starter', 'fleet-dashboard'] },
  'breaker-box': { jobs: [] },
  'capped-cage': { jobs: ['capped-cage', 'capped-cage-allowance'], uses: ['sealed-count-proof'] },
  'city-driver-starter': { jobs: ['city-driver-starter'], uses: ['pig-chase-starter', 'pup-patrol-starter'] },
  'dust-wallet': { jobs: ['light'] },
  'fit-check': { jobs: [] },
  'fleet-dashboard': { jobs: ['light'] },
  'fleet-experiment-kit': { jobs: ['light'], uses: ['fleet-dashboard'] },
  'ground-fault': { jobs: ['ground-fault', 'ground-fault-sweep'] },
  'honest-agent-guards': { jobs: ['light'] },
  'midnight-wallet-door': { jobs: ['light'] },
  'mirrored-workspace': { jobs: ['light'], uses: ['safe-logs'] },
  'nightgate-anchor': { jobs: [] },
  'page-watch': { jobs: ['light'], uses: ['fit-check'] },
  'pig-chase-starter': { jobs: ['pig-chase-starter'], uses: ['city-driver-starter'] },
  'prepublish-leak-check': { jobs: ['light'], uses: ['safe-logs'] },
  'pup-patrol-starter': { jobs: ['pup-patrol-starter'], uses: ['city-driver-starter'] },
  'safe-logs': { jobs: ['light'] },
  'sealed-count-proof': { jobs: ['sealed-count-proof', 'sealed-count-proof-goal'], uses: ['capped-cage'] },
};
// Every skill job in the workflow. `plan`, `shared`, `check` (the verdict) and `release` are the other four.
export const JOBS = [...new Set(Object.values(SKILLS).flatMap((s) => s.jobs))].sort();
export const FIXED_JOBS = ['plan', 'shared', 'check', 'release'];
export const SHARED_ONLY = /^(?:README\.md|CHANGELOG\.md|CONTRIBUTING\.md|LICENSE|NOTICE|\.gitignore|\.claude-plugin\/[^/]+)$/;
export const RUN_ALL = /^(?:tools|\.github)\//;

/** plan({ files, full }) -> { full, reasons: [..], run: {skill: bool}, jobs: {job: bool}, unknown: [..] } */
export function plan({ files = [], full = '' } = {}) {
  const run = Object.fromEntries(Object.keys(SKILLS).map((s) => [s, false]));
  const reasons = [], unknown = [];
  let all = full ? `${full}` : '';
  for (const f of files) {
    const m = /^skills\/([^/]+)\//.exec(f);
    if (m) {
      if (Object.hasOwn(SKILLS, m[1])) { if (!run[m[1]]) reasons.push(`${m[1]}: ${f}`); run[m[1]] = true; }
      else unknown.push(f);
    } else if (RUN_ALL.test(f)) { if (!all) all = `a shared tool changed: ${f}`; }
    else if (!SHARED_ONLY.test(f)) { if (!all) all = `a file outside skills/ that this plan doesn't know: ${f}`; }
  }
  if (all) for (const s of Object.keys(run)) run[s] = true;
  else {
    // a skill that uses a changed skill runs too, through any number of steps
    for (let moved = true; moved;) {
      moved = false;
      for (const [s, d] of Object.entries(SKILLS)) {
        if (run[s]) continue;
        const by = (d.uses || []).find((u) => run[u]);
        if (by) { run[s] = true; moved = true; reasons.push(`${s}: uses ${by}`); }
      }
    }
  }
  const jobs = Object.fromEntries(JOBS.map((j) => [j, Object.entries(SKILLS).some(([s, d]) => run[s] && d.jobs.includes(j))]));
  return { full: Boolean(all), why: all || (reasons.length ? 'only the skills below changed' : 'no skill changed: shared checks only'), reasons, run, jobs, unknown };
}

/** verdict(needs) -> { ok, lines }: needs is GitHub's toJSON(needs) for the last job */
export function verdict(needs) {
  const lines = [];
  let ok = true;
  const say = (good, text) => { lines.push(`${good ? 'ok  ' : 'FAIL'} ${text}`); if (!good) ok = false; };
  if (!needs || typeof needs !== 'object') return { ok: false, lines: ['FAIL no needs context'] };
  for (const j of ['plan', 'shared']) say(needs[j]?.result === 'success', `${j}: ${needs[j]?.result ?? 'missing'}`);
  let jobs = null;
  try { jobs = JSON.parse(needs.plan?.outputs?.jobs ?? ''); } catch { /* below */ }
  if (!jobs || typeof jobs !== 'object') { say(false, 'the plan gave no jobs list'); return { ok, lines }; }
  for (const j of JOBS) {
    if (typeof jobs[j] !== 'boolean') { say(false, `${j}: the plan didn't say whether to run it`); continue; }
    const r = needs[j]?.result ?? 'missing';
    if (jobs[j]) say(r === 'success', `${j}: needed, ${r}`);
    else say(r === 'skipped', `${j}: not needed, ${r}${r === 'skipped' ? '' : ' (the workflow and the plan disagree)'}`);
  }
  for (const j of Object.keys(needs)) if (!JOBS.includes(j) && !FIXED_JOBS.includes(j)) say(false, `${j}: a job the plan doesn't know (add it to tools/ci-plan.mjs)`);
  return { ok, lines };
}

// ---- self-check: the list above against the repo and the workflow ----
const SKIP_DIRS = new Set(['node_modules', 'managed', '.git', 'fit-report']);
function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(e.name) || e.name.startsWith('.sweep-')) continue;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out); else if (e.isFile()) out.push(p);
  }
  return out;
}
/** references from one skill's files into another skill: [{ from, to, file }]. Every file but markdown, lockfiles and
 *  binaries is read, and a reference is the other skill's name as a whole path segment: after / or a quote and before /
 *  or a quote ('../city-driver-starter/x', "skills/safe-logs", path.join(HERE, '..', 'fleet-dashboard', ...)). */
export function crossRefs(root) {
  const skills = fs.readdirSync(path.join(root, 'skills'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  const out = [];
  for (const s of skills) {
    for (const f of walk(path.join(root, 'skills', s))) {
      if (/\.(?:md|png|jpe?g|gif|webp|svg|ico|pdf|zip|gz|wasm|woff2?|ttf|mp3|mp4|wav)$/i.test(f) || /(?:^|\/)package-lock\.json$/.test(f)) continue;
      const buf = fs.readFileSync(f);
      if (buf.includes(0)) continue;   // a binary file
      const text = buf.toString('utf8');
      for (const o of skills) {
        if (o === s) continue;
        const esc = o.replace(/[-.]/g, '\\$&');
        if (new RegExp(`[/'"\`]${esc}[/'"\`]`).test(text)) out.push({ from: s, to: o, file: path.relative(root, f) });
      }
    }
  }
  return out;
}
/** the jobs of a workflow file, read without a YAML library: { id: { if, needs: [..] } } */
export function workflowJobs(text) {
  const jobs = {};
  const lines = String(text).split('\n');
  const start = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  if (start < 0) return jobs;
  let cur = null;
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^\S/.test(l)) break;
    const id = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(l);
    if (id) { cur = jobs[id[1]] = { if: null, needs: [] }; continue; }
    if (!cur) continue;
    const iff = /^ {4}if:\s*(.+?)\s*$/.exec(l);
    if (iff) cur.if = iff[1];
    const nd = /^ {4}needs:\s*(.+?)\s*$/.exec(l);
    if (nd) cur.needs = nd[1].replace(/^\[|\]$/g, '').split(',').map((x) => x.trim()).filter(Boolean);
  }
  return jobs;
}
export function selfCheck(root = ROOT) {
  const problems = [];
  const folders = fs.readdirSync(path.join(root, 'skills'), { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
  for (const f of folders) if (!Object.hasOwn(SKILLS, f)) problems.push(`skills/${f}: not in tools/ci-plan.mjs SKILLS (say which jobs test it)`);
  for (const s of Object.keys(SKILLS)) if (!folders.includes(s)) problems.push(`tools/ci-plan.mjs: SKILLS lists ${s}, which has no folder`);
  for (const [s, d] of Object.entries(SKILLS)) for (const u of d.uses || []) if (!Object.hasOwn(SKILLS, u)) problems.push(`tools/ci-plan.mjs: ${s} uses ${u}, which isn't a skill`);
  const seen = new Set();
  for (const r of crossRefs(root)) {
    const k = `${r.from}>${r.to}`;
    if (seen.has(k)) continue;
    seen.add(k);
    if (Object.hasOwn(SKILLS, r.from) && !(SKILLS[r.from].uses || []).includes(r.to)) problems.push(`${r.file}: points into skills/${r.to}, but tools/ci-plan.mjs doesn't list ${r.to} under ${r.from}'s uses (a change to ${r.to} would not run ${r.from}'s tests)`);
  }
  const wfPath = path.join(root, WORKFLOW);
  if (!fs.existsSync(wfPath)) { problems.push(`${WORKFLOW}: missing`); return problems; }
  const wf = fs.readFileSync(wfPath, 'utf8');
  const jobs = workflowJobs(wf);
  for (const j of Object.keys(jobs)) if (!JOBS.includes(j) && !FIXED_JOBS.includes(j)) problems.push(`${WORKFLOW}: job ${j} isn't in tools/ci-plan.mjs (add it to a skill's jobs)`);
  for (const j of [...JOBS, ...FIXED_JOBS]) if (!jobs[j]) problems.push(`${WORKFLOW}: no job ${j}`);
  for (const j of JOBS) {
    if (!jobs[j]) continue;
    const want = `\${{ fromJSON(needs.plan.outputs.jobs)['${j}'] }}`;
    if (jobs[j].if !== want) problems.push(`${WORKFLOW}: job ${j} must have exactly  if: ${want}`);
    if (jobs[j].needs.join() !== 'plan') problems.push(`${WORKFLOW}: job ${j} must need plan and nothing else (a skip must mean the plan said no)`);
  }
  if (jobs.check) {
    const want = ['plan', 'shared', ...JOBS].sort().join();
    if ([...jobs.check.needs].sort().join() !== want) problems.push(`${WORKFLOW}: the check job must need exactly: ${want.replace(/,/g, ', ')}`);
    if (jobs.check.if !== '${{ always() }}') problems.push(`${WORKFLOW}: the check job must have  if: \${{ always() }}  (so a cancelled run's check ends cancelled, never skipped)`);
  }
  // the light job: each step that tests a skill is gated on that skill, and every light skill has one
  const light = Object.entries(SKILLS).filter(([, d]) => d.jobs.includes('light')).map(([s]) => s);
  const gated = [...wf.matchAll(/^ {8}if: \$\{\{ fromJSON\(needs\.plan\.outputs\.run\)\['([^']+)'\] \}\}[ \t]*$/gm)].map((m) => m[1]);
  const loose = [...wf.matchAll(/^(?!\s*#).*fromJSON\(needs\.plan\.outputs\.run\)/gm)].length;
  if (loose !== gated.length) problems.push(`${WORKFLOW}: a step uses the plan's run list other than as exactly  if: \${{ fromJSON(needs.plan.outputs.run)['<skill>'] }}`);
  for (const s of light) if (!gated.includes(s)) problems.push(`${WORKFLOW}: the light job has no step gated on ${s}`);
  for (const s of gated) if (!light.includes(s)) problems.push(`${WORKFLOW}: a light step is gated on ${s}, which isn't a light skill`);
  // every sweep a kit's sweep:example runs is run by the workflow: by name (npm run -s sweep:x) or sharded (--script sweep:x)
  for (const kit of ['skills/capped-cage/scripts/harness', 'skills/sealed-count-proof/scripts/kit']) {
    const pj = path.join(root, kit, 'package.json');
    if (!fs.existsSync(pj)) continue;
    const scripts = JSON.parse(fs.readFileSync(pj, 'utf8')).scripts || {};
    const parts = [...String(scripts['sweep:example'] || '').matchAll(/npm run -s (sweep:[a-z-]+)/g)].map((m) => m[1]);
    if (!parts.length) problems.push(`${kit}/package.json: no sweep:example made of "npm run -s sweep:<name>" parts`);
    for (const p of parts) {
      const code = wf.split('\n').filter((l) => !/^\s*#/.test(l)).map((l) => l.replace(/\s+#\s.*$/, '')).join('\n');
      const byName = new RegExp(`^ +npm run -s ${p}[ \\t]*$`, 'm').test(code);
      const sharded = new RegExp(`^ +node "\\$GITHUB_WORKSPACE/tools/sweep-shard\\.mjs" --script ${p} `, 'm').test(code);
      if (!byName && !sharded) problems.push(`${WORKFLOW}: ${kit}'s ${p} (part of sweep:example) is not run`);
    }
  }
  return problems;
}

// ---- command line ----
const git = (...a) => execFileSync('git', ['-C', ROOT, '-c', 'core.quotePath=false', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 });
const isSha = (s) => /^[0-9a-f]{40}$/.test(s || '') && !/^0+$/.test(s);
function changedSince(base, head = 'HEAD') {
  return git('diff', '--no-renames', '--name-only', '-z', base, head).split('\0').filter(Boolean);
}
function mergeBase(ref) {
  try { return git('merge-base', ref, 'HEAD').trim(); } catch { return ''; }
}
function show(p, out = console.log) {
  out(p.full ? `every job: ${p.why}` : p.why);
  for (const r of p.reasons) out(`  ${r}`);
  out(`jobs: shared${Object.entries(p.jobs).filter(([, v]) => v).map(([j]) => `, ${j}`).join('')}`);
  const skipped = Object.entries(p.jobs).filter(([, v]) => !v).map(([j]) => j);
  if (skipped.length) out(`skipped: ${skipped.join(', ')}`);
}

function main(argv) {
  const usage = () => { console.error('usage: node tools/ci-plan.mjs [--range A..B | --files <path>... | --github | --verdict | --self-check]'); process.exit(2); };
  const mode = argv[0] || '';
  if (mode === '--self-check') {
    const problems = selfCheck(ROOT);
    for (const p of problems) console.log(`  ${p}`);
    console.log(problems.length ? `ci-plan self-check: ${problems.length} problem(s)` : `ci-plan self-check: clean (${Object.keys(SKILLS).length} skills, ${JOBS.length} skill jobs)`);
    process.exit(problems.length ? 1 : 0);
  }
  if (mode === '--verdict') {
    let needs = null;
    try { needs = JSON.parse(process.env.NEEDS || ''); } catch { /* below */ }
    const v = verdict(needs);
    for (const l of v.lines) console.log(l);
    console.log(v.ok ? 'check: passed' : 'check: FAILED');
    process.exit(v.ok ? 0 : 1);
  }
  let files = null, full = '';
  if (mode === '--files') files = argv.slice(1);
  else if (mode === '--range') {
    const r = argv[1];
    const m = /^(\S+?)\.\.(?!\.)(\S+)$/.exec(r || '');
    if (!m || r.includes('...') || argv.length > 2) usage();
    const [, a, b] = m;
    try { files = changedSince(a, b); } catch { console.error(`ci-plan: git could not read the range ${r}`); process.exit(2); }
  } else if (mode === '--github') {
    const ev = process.env.GITHUB_EVENT_NAME || '', ref = process.env.GITHUB_REF || '';
    if (ev === 'schedule') full = 'the nightly run';
    else if (ev === 'workflow_dispatch') full = 'a manual run';
    else if (ref.startsWith('refs/tags/')) full = `the tag ${ref.slice(10)}`;
    else if (ref === 'refs/heads/main') full = 'a run on main';
    else {
      const prBase = process.env.PR_BASE || '';
      const base = isSha(prBase) ? mergeBase(prBase) : mergeBase('origin/main');
      if (!base) full = 'no merge-base with main (a shallow or unrelated history)';
      else {
        try { files = changedSince(base); } catch { full = 'git could not list what changed since main'; }
      }
    }
  } else if (mode === '' ) {
    const base = mergeBase('origin/main') || mergeBase('main');
    if (!base) { console.error('ci-plan: no merge-base with origin/main or main'); process.exit(2); }
    files = changedSince(base);
  } else usage();
  const p = plan({ files: files || [], full });
  if (p.unknown.length) {
    for (const u of p.unknown) console.log(`  ${u}`);
    console.log(`ci-plan: ${p.unknown.length} changed file(s) under a skill folder tools/ci-plan.mjs doesn't list: add the skill to SKILLS`);
    process.exit(1);
  }
  show(p);
  if (mode === '--github') {
    const out = process.env.GITHUB_OUTPUT;
    if (!out) { console.error('ci-plan: GITHUB_OUTPUT is not set'); process.exit(2); }
    fs.appendFileSync(out, `full=${p.full}\nrun=${JSON.stringify(p.run)}\njobs=${JSON.stringify(p.jobs)}\n`);
    if (process.env.GITHUB_STEP_SUMMARY) {
      const lines = [];
      show(p, (l) => lines.push(l));
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### What this run tests\n\n\`\`\`\n${lines.join('\n')}\n\`\`\`\n`);
    }
  }
}

if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))) main(process.argv.slice(2));
