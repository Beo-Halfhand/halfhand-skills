#!/usr/bin/env node
// tools/ci-plan.mjs: which CI jobs a commit needs, whether the jobs that ran add up to a pass, and what a release still lacks.
//
// The short jobs (the shared checks and every skill's self-test and held-out tests) run every time, for every change. The LONG
// jobs, the mutant sweeps, run when they are due. A long job is due unless all of this can be shown:
//   - it passed, every part of it, in a run of this workflow in this repo (a push, the weekly run or a run by hand; never a
//     pull request's), on this commit or on one this commit is built on;
//   - that is its newest finished result there: a later failure or a cancelled run makes it due again, and a failure stands
//     while it is being run again. What counts is when the parts ran, not when their run was last touched: a pass is as old
//     as its oldest part, a failure as new as its newest failed part;
//   - nothing it reads changed since. What it reads: everything under its skill and the skills that one uses (SKILLS below),
//     but their WORDS (README, SKILL and CHANGELOG .md, any .md under references/, built-against.json); everything under tools/ and
//     .github/; and any file this plan doesn't know. Root docs, .claude-plugin/, the forms in
//     .github/ISSUE_TEMPLATE/ and other skills are not read;
//   - it was at most PROOF_DAYS days ago, so a weekly run that stopped can't go unnoticed for long.
// When GitHub or git can't answer, the job is due. The weekly run and a run by hand run every job, whatever changed.
// That a sweep doesn't read what the plan says it doesn't is held by CI itself: each long job deletes those files from its
// checkout before it starts (--strip), so a sweep that needs one of them fails on the spot (one that only looks whether it is
// there would not: none does today).
//
//   node tools/ci-plan.mjs                      what CI would run for this commit (asks GitHub with gh)
//   node tools/ci-plan.mjs --due <sha> [--repo <folder>]     the same for another commit, or another checkout
//   node tools/ci-plan.mjs --range A..B         what a change makes due, from its files alone (no GitHub: it takes for granted
//                                               that every long job had passed on A)
//   node tools/ci-plan.mjs --files a b ...      the same for a list of paths
//   node tools/ci-plan.mjs --github             in CI: reads GITHUB_EVENT_NAME, writes the outputs `jobs` (job -> true/false)
//                                               and `why` (long job -> the reason)
//   node tools/ci-plan.mjs --verdict            in CI's last job: NEEDS is toJSON(needs); passes only when plan, shared and
//                                               every due job passed, and every other job was skipped. Names what was skipped
//   node tools/ci-plan.mjs --proof <sha> [--repo <folder>]   for a release (tools/release.sh runs main's copy): every short
//                                               job passed on exactly that commit, and every long one passed or isn't due.
//                                               One line a job: "passed", "not run" with the reason, or "MISSING"
//   node tools/ci-plan.mjs --strip <long job>   in CI only: delete what that job doesn't read
//   node tools/ci-plan.mjs --self-check         the lists below against the repo: every skill folder is listed, every code
//                                               reference from one skill's files into another skill is a listed use, and
//                                               the workflow's jobs, their `if:` lines and the last job's `needs:` match; the run of every
//                                               job is weekly and can be started by hand; nothing is published before `check`
// GitHub is read with gh (CI_PLAN_GH), the repo's name is GITHUB_REPOSITORY, or read from the remote.
// Exit 0 ok, 1 a refusal (unknown skill, a failed verdict, a missing proof, a self-check finding), 2 usage error.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const WORKFLOW = '.github/workflows/check.yml';

// Each skill: the CI jobs that test it, and the other skills its tests or code use. A skill with no jobs is covered by the
// shared checks alone (breaker-box and fit-check have no self-test in CI).
export const SKILLS = {
  'agent-memory-vault': { jobs: ['light'] },
  'agent-owner-controls': { jobs: ['light'], uses: ['city-driver-starter', 'fleet-dashboard'] },
  'breaker-box': { jobs: [] },
  'capped-cage': { jobs: ['capped-cage', 'capped-cage-allowance'], uses: ['sealed-count-proof'] },
  'city-driver-starter': { jobs: ['city-driver-starter'], uses: ['pig-chase-starter', 'pup-patrol-starter', 'standing-orders'] },
  'dust-wallet': { jobs: ['light'] },
  'fit-check': { jobs: [] },
  'fleet-dashboard': { jobs: ['light'] },
  'fleet-experiment-kit': { jobs: ['light'], uses: ['fleet-dashboard'] },
  'ground-fault': { jobs: ['ground-fault', 'ground-fault-sweep'] },
  'honest-agent-guards': { jobs: ['light'] },
  'midnight-wallet-door': { jobs: ['light'] },
  'mirrored-workspace': { jobs: ['light'], uses: ['safe-logs'] },
  'nightgate-anchor': { jobs: ['light'] },
  'page-watch': { jobs: ['light'], uses: ['fit-check'] },
  'pig-chase-starter': { jobs: ['pig-chase-starter'], uses: ['city-driver-starter'] },
  'prepublish-leak-check': { jobs: ['light'], uses: ['safe-logs'] },
  'pup-patrol-starter': { jobs: ['pup-patrol-starter'], uses: ['city-driver-starter'] },
  'safe-logs': { jobs: ['light'] },
  'sealed-count-proof': { jobs: ['sealed-count-proof', 'sealed-count-proof-goal'], uses: ['capped-cage'] },
  'standing-orders': { jobs: ['light'] },
};
// Every skill job in the workflow. `plan`, `shared`, `check` (the verdict) and `release` are the other four.
export const JOBS = [...new Set(Object.values(SKILLS).flatMap((s) => s.jobs))].sort();
export const FIXED_JOBS = ['plan', 'shared', 'check', 'release'];
export const LONG = ['capped-cage-allowance', 'ground-fault-sweep', 'sealed-count-proof-goal'];   // the mutant sweeps
// the release job's condition: check passed, on a v tag, in a run nobody cancelled; also when sweeps were skipped
export const RELEASE_IF = "${{ !cancelled() && needs.check.result == 'success' && startsWith(github.ref, 'refs/tags/v') }}";
export const PROOF_DAYS = 15;   // two weekly runs, and a day for GitHub's late start
export const SHARED_ONLY = /^(?:README\.md|CHANGELOG\.md|CONTRIBUTING\.md|LICENSE|NOTICE|\.gitignore|\.claude-plugin\/[^/]+|\.github\/ISSUE_TEMPLATE\/[^/]+\.(?:yml|md))$/;
export const WORDS = /^skills\/[^/]+\/(?:(?:README|SKILL|CHANGELOG)\.md|references\/(?:[^/]+\/)*[^/]+\.md|built-against\.json)$/;

/** the skills a job reads: the ones it tests, and every skill those use, through any number of steps */
export function skillsOf(job) {
  const out = new Set(Object.entries(SKILLS).filter(([, d]) => d.jobs.includes(job)).map(([s]) => s));
  for (const s of out) for (const u of SKILLS[s].uses || []) out.add(u);   // a Set visits what is added while it is walked
  return out;
}
/** does this long job read this file? '' = no, else why */
export function reads(job, file) {
  if (SHARED_ONLY.test(file)) return '';
  const m = /^skills\/([^/]+)\//.exec(file);
  if (m && Object.hasOwn(SKILLS, m[1])) return skillsOf(job).has(m[1]) && !WORDS.test(file) ? `${file} changed` : '';
  if (/^(?:tools|\.github)\//.test(file)) return `a shared tool or the test setup changed: ${file}`;
  return `a file this plan doesn't know changed: ${file}`;
}
/** plan({ files, full }) -> { jobs: {job: due}, why: {long job: reason}, unknown: [..] }, from the changed files alone */
export function plan({ files = [], full = '' } = {}) {
  const jobs = Object.fromEntries(JOBS.map((j) => [j, true])), why = {};
  for (const j of LONG) {
    const by = full || files.map((f) => reads(j, f)).find(Boolean) || '';
    jobs[j] = Boolean(by); why[j] = by || 'nothing it reads changed';
  }
  return { jobs, why, unknown: files.filter((f) => { const m = /^skills\/([^/]+)\//.exec(f); return m && !Object.hasOwn(SKILLS, m[1]); }) };
}

/** one job's result in one run: 'passed' | 'none' (it didn't run, or has no result yet) | any other word GitHub gives.
 *  entries: that run's jobs. parts: how many parts the job has. A matrix job is listed as "name (part)". */
export function resultOf(job, entries, parts = 1) {
  const mine = entries.filter((e) => e.name === job || (e.name.startsWith(`${job} (`) && e.name.endsWith(')')));
  if (!mine.length || mine.every((e) => e.conclusion === 'skipped')) return 'none';
  const bad = mine.find((e) => e.status === 'completed' && e.conclusion !== 'success');
  if (bad) return bad.conclusion || 'unreadable';
  if (mine.some((e) => e.status !== 'completed')) return 'none';
  const n = new Set(mine.map((e) => e.name)).size;
  return n === parts ? 'passed' : `only ${n} of ${parts} parts`;
}
const at = (r) => `${r.sha.slice(0, 7)} (run ${r.id}, ${new Date(r.when).toISOString().slice(0, 10)})`;
/** what one run says of a job, all its attempts together: of every part the newest finished try (of two at the same moment, the
 *  bad one). A failure is as new as its newest bad part, a pass as old as its oldest part: one part of an old run, run again,
 *  doesn't make the other parts new. { result, when } */
function inRun(job, entries, parts) {
  const time = (e) => { const t = Date.parse(e.started_at || e.created_at); return Number.isFinite(t) ? t : NaN; };   // cancelled before it started: when it was made
  const good = (e) => e.status === 'completed' && e.conclusion === 'success', last = new Map();
  for (const e of entries) {
    if (!(e.name === job || (e.name.startsWith(`${job} (`) && e.name.endsWith(')'))) || e.conclusion === 'skipped') continue;
    const o = last.get(e.name), fin = e.status === 'completed';
    if (fin && Number.isNaN(time(e))) return { result: 'without a time', when: 0 };   // it can't be placed: never a pass
    if (!o || (fin && (o.status !== 'completed' || time(e) > time(o) || (time(e) === time(o) && !good(e))))) last.set(e.name, e);
  }
  const whole = last.get(job), split = [...last.values()].filter((e) => e !== whole);   // a job that ended before GitHub split it up stands under its bare name
  if (whole && parts > 1 && split.length === parts && split.every((e) => time(e) > time(whole))) last.delete(job);
  const mine = [...last.values()], result = resultOf(job, mine, parts), bad = mine.filter((e) => e.status === 'completed' && !good(e));
  return result === 'none' ? { result } : { result, when: result === 'passed' ? Math.min(...mine.map(time)) : Math.max(...(bad.length ? bad : mine).map(time)) };
}
/** newestOf(job, x) -> the newest result of a job over all runs: { id, sha, result, when } or null */
export function newestOf(job, x) {
  let best = null;
  for (const r of x.runs) {   // the ones still going first, then the run last touched
    if (!LONG.includes(job) && r.head_sha !== x.sha) continue;   // a short job counts on the exact commit only
    if (best && r.status === 'completed' && Date.parse(r.updated_at) < best.when) break;   // no job in it, or in any after it, can be newer
    const { result, when } = inRun(job, x.jobsOf(r), x.parts(job)), one = { id: r.id, sha: r.head_sha, result, when };
    if (result === 'none') continue;
    if (result === 'without a time') return one;
    if (!best || when > best.when || (when === best.when && result !== 'passed')) best = one;
  }
  return best;
}
/** proofOf(job, x) -> { ok, here, text }. x: { sha, runs (only ones that count), jobsOf(run), parts(job), changed(from), now } */
export function proofOf(job, x) {
  const long = LONG.includes(job), r = newestOf(job, x);
  if (!r) return { ok: false, text: long ? 'no run was found where it passed' : 'no result on this commit' };
  if (r.result !== 'passed') return { ok: false, text: `its newest result is ${r.result}, on ${at(r)}` };
  if (long && !((x.now - r.when) / 864e5 <= PROOF_DAYS)) return { ok: false, text: `it last passed over ${PROOF_DAYS} days ago, on ${at(r)}` };
  if (r.sha === x.sha) return { ok: true, here: true, text: `on this commit, run ${r.id}` };
  const by = x.changed(r.sha).map((f) => reads(job, f)).find(Boolean);
  return by ? { ok: false, text: `${by} (it last passed on ${at(r)})` } : { ok: true, here: false, text: `nothing it reads changed since it passed on ${at(r)}` };
}

/** verdict(needs) -> { ok, lines, skipped }: needs is GitHub's toJSON(needs) for the last job */
export function verdict(needs) {
  const lines = [], skipped = [];
  let ok = true;
  const say = (good, text) => { lines.push(`${good ? 'ok  ' : 'FAIL'} ${text}`); if (!good) ok = false; };
  if (!needs || typeof needs !== 'object') return { ok: false, lines: ['FAIL no needs context'], skipped };
  for (const j of ['plan', 'shared']) say(needs[j]?.result === 'success', `${j}: ${needs[j]?.result ?? 'missing'}`);
  let jobs = null, why = {};
  try { jobs = JSON.parse(needs.plan?.outputs?.jobs ?? ''); why = JSON.parse(needs.plan?.outputs?.why ?? '') || {}; } catch { /* below */ }
  if (!jobs || typeof jobs !== 'object') { say(false, 'the plan gave no jobs list'); return { ok, lines, skipped }; }
  for (const j of JOBS) {
    const r = needs[j]?.result ?? 'missing';
    if (!LONG.includes(j)) { say(r === 'success', `${j}: runs every time, ${r}`); continue; }
    if (typeof jobs[j] !== 'boolean') { say(false, `${j}: the plan didn't say whether to run it`); continue; }
    if (jobs[j]) { say(r === 'success', `${j}: due, ${r}`); continue; }
    if (r !== 'skipped') { say(false, `${j}: not due, ${r} (the workflow and the plan disagree)`); continue; }
    if (!why[j]) { say(false, `${j}: skipped, and the plan gave no reason`); continue; }
    skipped.push(j); lines.push(`NOT RUN ${j}: ${why[j]}`);
  }
  for (const j of Object.keys(needs)) if (!JOBS.includes(j) && !FIXED_JOBS.includes(j)) say(false, `${j}: a job the plan doesn't know (add it to tools/ci-plan.mjs)`);
  return { ok, lines, skipped };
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
/** the jobs of a workflow file, read without a YAML library: { id: { if, needs: [..], parts, text } } */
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
    if (id) { cur = jobs[id[1]] = { if: null, needs: [], parts: 1, text: '' }; continue; }
    if (!cur) continue;
    if (!/^\s*#/.test(l)) cur.text += `${l}\n`;
    const pt = /^ {8}part:\s*\[([^\]]*)\]/.exec(l);
    if (pt) cur.parts = pt[1].split(',').filter((x) => x.trim()).length;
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
  const cron = [...wf.matchAll(/^ {4}- cron: '([^']*)'/gm)].map((m) => m[1]);
  if (cron.length !== 1 || !/^\d+ \d+ \* \* [0-6]$/.test(cron[0]) || !/^ {2}schedule:\s*$/m.test(wf)) problems.push(`${WORKFLOW}: the run of every job must be scheduled once a week (one cron line, one weekday)`);
  if (jobs.release && (jobs.release.needs.join() !== 'check' || jobs.release.if !== RELEASE_IF)) problems.push(`${WORKFLOW}: the release job must need check and nothing else, and have exactly  if: ${RELEASE_IF}  (without !cancelled() GitHub skips it whenever a sweep was skipped)`);
  if (jobs.release && (jobs.release.text.match(/^ {4}["']?(?:if|needs)["']?\s*:/gm) || []).length !== 2) problems.push(`${WORKFLOW}: the release job must have one if: and one needs: line, no more`);
  if (jobs.release && (!/^ {4}if: .*\n {4}[a-z]/m.test(jobs.release.text) || jobs.release.text.split('\n').some((l) => /^ {1,4}\S/.test(l) && !/^ {4}[a-z][a-z-]*:(?: |$)/.test(l)))) problems.push(`${WORKFLOW}: the release job's if: must end on its own line, and its keys must be plain words (YAML would read more than this check does)`);
  if (!/^ {2}workflow_dispatch:\s*$/m.test(wf)) problems.push(`${WORKFLOW}: no workflow_dispatch: nobody could start a run of every job by hand`);
  for (const j of LONG) if (!JOBS.includes(j)) problems.push(`tools/ci-plan.mjs: LONG lists ${j}, which is no skill's job`);
  for (const j of JOBS) {
    if (!jobs[j]) continue;
    if (!LONG.includes(j)) {
      if (jobs[j].if !== null || jobs[j].needs.length) problems.push(`${WORKFLOW}: job ${j} is a short one: it runs every time, with no if: and no needs:`);
      continue;
    }
    const want = `\${{ fromJSON(needs.plan.outputs.jobs)['${j}'] }}`;
    if (jobs[j].if !== want) problems.push(`${WORKFLOW}: job ${j} must have exactly  if: ${want}`);
    if (jobs[j].needs.join() !== 'plan') problems.push(`${WORKFLOW}: job ${j} must need plan and nothing else (a skip must mean the plan said no)`);
    const strip = jobs[j].text.indexOf(`        run: node tools/ci-plan.mjs --strip ${j}\n`), test = jobs[j].text.search(/mutants\.mjs|sweep-shard\.mjs/);
    if (strip < 0 || test < strip) problems.push(`${WORKFLOW}: job ${j} must run  node tools/ci-plan.mjs --strip ${j}  before its sweep (it holds the plan to what the sweep really reads)`);
  }
  for (const m of wf.matchAll(/^( *)(?:- )?(if|continue-on-error):\s*(.*)$/gm)) {   // a step or job that can be passed over, or can fail unseen
    const known = m[2] === 'if' && m[1].length === 4 && Object.values(jobs).some((x) => x.if === m[3].trim());
    if (!known) problems.push(`${WORKFLOW}: "${m[0].trim()}": no step may be skipped or fail unseen`);
  }
  if (jobs.check) {
    const want = ['plan', 'shared', ...JOBS].sort().join();
    if ([...jobs.check.needs].sort().join() !== want) problems.push(`${WORKFLOW}: the check job must need exactly: ${want.replace(/,/g, ', ')}`);
    if (jobs.check.if !== '${{ always() }}') problems.push(`${WORKFLOW}: the check job must have  if: \${{ always() }}  (so a cancelled run's check ends cancelled, never skipped)`);
  }
  // the light job tests many skills in one go: each has a step that names it
  if (jobs.light) for (const [k, d] of Object.entries(SKILLS)) if (d.jobs.includes('light') && !jobs.light.text.includes(`skills/${k}/scripts`)) problems.push(`${WORKFLOW}: the light job has no step for ${k}`);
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

// ---- git and GitHub ----
const gitAt = (root) => (...a) => execFileSync('git', ['-C', root, '-c', 'core.quotePath=false', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 28 });
const changedBetween = (root, a, b) => gitAt(root)('diff', '--no-renames', '--name-only', '-z', a, b).split('\0').filter(Boolean);
/** everything proofOf needs to know about a commit; throws when git or GitHub can't answer */
export function look(root, ref, { now = Date.now(), env = process.env } = {}) {
  const git = gitAt(root), sha = git('rev-parse', '--verify', `${ref}^{commit}`).trim();
  const slug = env.GITHUB_REPOSITORY || git('remote', 'get-url', 'origin').trim().replace(/^(https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)/, '').replace(/\.git$/, '');
  if (!/^[\w.-]+\/[\w.-]+$/.test(slug)) throw new Error("can't tell the GitHub repo from the remote");
  const api = (p) => { let err; for (let i = 0; i < 3; i++) { try { return JSON.parse(execFileSync(env.CI_PLAN_GH || 'gh', ['api', p], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26, timeout: 30_000 })); } catch (e) { err = e; } } throw new Error(`GitHub didn't answer (${String(err.stderr || err.message).trim().split('\n')[0].slice(0, 120)})`); };
  const all = (p, key) => { const out = []; for (let n = 1; n <= 20; n++) { const r = api(`${p}&per_page=100&page=${n}`); if (!Array.isArray(r[key])) throw new Error(`GitHub's list of ${key} didn't read`); out.push(...r[key]); if (out.length >= r.total_count) return out; if (!r[key].length) throw new Error(`GitHub's list of ${key} is shorter than it says`); } throw new Error(`GitHub's list of ${key} doesn't end`); };
  const recent = new Date(now - (PROOF_DAYS + 30) * 864e5).toISOString().slice(0, 10);   // GitHub lets a run be run again for 30 days
  const list = ['push', 'schedule', 'workflow_dispatch'].flatMap((ev) => all(`repos/${slug}/actions/workflows/${path.basename(WORKFLOW)}/runs?event=${ev}&created=%3E%3D${recent}`, 'workflow_runs').filter((r) => r.event === ev));
  const mine = (r) => r.path === WORKFLOW && r.head_repository?.full_name === slug && /^[0-9a-f]{40}$/.test(r.head_sha);
  if (git('rev-parse', '--is-shallow-repository').trim() !== 'false') throw new Error('this checkout has only a part of the history');
  const have = (s) => { try { git('cat-file', '-e', `${s}^{commit}`); return true; } catch { return false; } };   // the whole history is here: a commit we don't have is no ancestor
  const before = (s) => { if (s === sha) return true; if (!have(s)) return false; try { git('merge-base', '--is-ancestor', s, sha); return true; } catch (e) { if (e.status === 1) return false; throw e; } };
  const runs = list.filter((r) => mine(r) && before(r.head_sha)).sort((a, b) => (b.status !== 'completed') - (a.status !== 'completed') || Date.parse(b.updated_at) - Date.parse(a.updated_at));
  const kept = new Map(), wf = workflowJobs(git('show', `${sha}:${WORKFLOW}`));
  const jobsOf = (r) => { if (!kept.has(r.id)) kept.set(r.id, all(`repos/${slug}/actions/runs/${r.id}/jobs?filter=all`, 'jobs')); return kept.get(r.id); };
  return { sha, runs, jobsOf, now, parts: (j) => wf[j]?.parts ?? 1, changed: (from) => changedBetween(root, from, sha) };
}
/** what CI should run for a commit: like plan(), with GitHub's record of what passed */
export function due(root, ref, full = '', opt = {}) {
  const p = plan({ files: [], full });
  if (full) return p;
  try {
    const x = look(root, ref, opt);
    for (const j of LONG) { const r = proofOf(j, x); p.jobs[j] = !r.ok; p.why[j] = r.here ? `it passed ${r.text}` : r.text; }
    return p;
  } catch (e) { return plan({ full: `can't tell what passed before: ${e.message.split('\n')[0]}` }); }
}

// ---- command line ----
function show(p, out = console.log) {
  out('every time: shared, ' + JOBS.filter((j) => !LONG.includes(j)).join(', '));
  for (const j of LONG) out(`${p.jobs[j] ? 'due    ' : 'not run'} ${j}: ${p.why[j]}`);
}

function main(argv) {
  const usage = () => { console.error('usage: node tools/ci-plan.mjs [--due <sha> [--repo <folder>] | --range A..B | --files <path>... | --github | --verdict | --proof <sha> [--repo <folder>] | --strip <long job> | --self-check]'); process.exit(2); };
  const mode = argv[0] || '';
  if (mode === '--self-check') {
    const problems = selfCheck(ROOT);
    for (const p of problems) console.log(`  ${p}`);
    console.log(problems.length ? `ci-plan self-check: ${problems.length} problem(s)` : `ci-plan self-check: clean (${Object.keys(SKILLS).length} skills, ${JOBS.length} skill jobs, ${LONG.length} of them long)`);
    process.exit(problems.length ? 1 : 0);
  }
  if (mode === '--verdict') {
    let needs = null;
    try { needs = JSON.parse(process.env.NEEDS || ''); } catch { /* below */ }
    const v = verdict(needs);
    for (const l of v.lines) console.log(l);
    console.log(v.ok ? `check: passed, every job that was due${v.skipped.length ? `; not run, so not passed here: ${v.skipped.join(', ')}` : ' (all of them)'}` : 'check: FAILED');
    process.exit(v.ok ? 0 : 1);
  }
  const [, ref, flag, dir] = argv;   // of --proof and --due
  if (['--proof', '--due'].includes(mode) && (!ref || ref.startsWith('-') || (flag !== undefined && (flag !== '--repo' || !dir)) || argv.length > 4)) usage();
  if (mode === '--proof') {
    let missing = 0;
    try {
      const x = look(dir ? path.resolve(dir) : ROOT, ref);
      for (const j of ['shared', 'check', ...JOBS]) {
        const r = proofOf(j, x);
        if (!r.ok) missing++;
        console.log(`${!r.ok ? 'MISSING' : r.here ? 'passed ' : 'not run'} ${j}: ${r.text}`);
      }
    } catch (e) { console.log(`ci-plan: can't tell: ${e.message.split('\n')[0]}`); process.exit(1); }
    console.log(missing ? `ci-plan proof: ${missing} job(s) still needed` : 'ci-plan proof: every job that was due passed');
    process.exit(missing ? 1 : 0);
  }
  if (mode === '--strip') {
    const job = argv[1];
    if (argv.length !== 2 || !LONG.includes(job)) usage();
    if (process.env.GITHUB_ACTIONS !== 'true') { console.error('ci-plan: --strip deletes files. It runs in CI only'); process.exit(2); }
    const gone = gitAt(ROOT)('ls-files', '-z').split('\0').filter((f) => f && !reads(job, f));
    for (const f of gone) fs.rmSync(path.join(ROOT, f), { force: true });
    console.log(`ci-plan: ${gone.length} files that ${job} doesn't read are out of the way (words, root docs, other skills)`);
    return;
  }
  let p;
  if (mode === '--files') p = plan({ files: argv.slice(1) });
  else if (mode === '--range') {
    const m = /^(\S+?)\.\.(?!\.)(\S+)$/.exec(argv[1] || '');
    if (!m || argv[1].includes('...') || argv.length > 2) usage();
    try { p = plan({ files: changedBetween(ROOT, m[1], m[2]) }); } catch { console.error(`ci-plan: git could not read the range ${argv[1]}`); process.exit(2); }
  } else if (mode === '--github') {
    const ev = process.env.GITHUB_EVENT_NAME || '';
    p = due(ROOT, 'HEAD', ev === 'schedule' ? 'the weekly run' : ev === 'workflow_dispatch' ? 'a run by hand' : '');
  } else if (mode === '--due') p = due(dir ? path.resolve(dir) : ROOT, ref);
  else if (mode === '') p = due(ROOT, 'HEAD');
  else usage();
  if (p.unknown.length) {
    for (const u of p.unknown) console.log(`  ${u}`);
    console.log(`ci-plan: ${p.unknown.length} changed file(s) under a skill folder tools/ci-plan.mjs doesn't list: add the skill to SKILLS`);
    process.exit(1);
  }
  show(p);
  if (mode === '--github') {
    const out = process.env.GITHUB_OUTPUT;
    if (!out) { console.error('ci-plan: GITHUB_OUTPUT is not set'); process.exit(2); }
    fs.appendFileSync(out, `jobs=${JSON.stringify(p.jobs)}\nwhy=${JSON.stringify(p.why)}\n`);
    if (process.env.GITHUB_STEP_SUMMARY) {
      const lines = [];
      show(p, (l) => lines.push(l));
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### What this run tests\n\n\`\`\`\n${lines.join('\n')}\n\`\`\`\n`);
    }
  }
}

if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))) main(process.argv.slice(2));
