#!/usr/bin/env node
// tools/ci-plan.test.mjs: which jobs a change needs, the verdict of the last job, and the self-check, on made-up repos. No network.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { plan, verdict, selfCheck, workflowJobs, SKILLS, JOBS } from './ci-plan.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
let ok = 0, failed = 0;
const t = (name, cond, extra = '') => { if (cond) { ok++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const on = (p) => Object.entries(p.jobs).filter(([, v]) => v).map(([j]) => j).sort().join(',');
const ran = (p) => Object.entries(p.run).filter(([, v]) => v).map(([s]) => s).sort().join(',');

// ---- plan ----
let p = plan({ files: ['skills/ground-fault/scripts/rules.mjs', 'skills/ground-fault/held-out/x.test.mjs', 'CHANGELOG.md', 'README.md', '.claude-plugin/plugin.json'] });
t('a ground-fault change with its release lines: its two jobs only (tests, and the sweep in parts)', !p.full && on(p) === 'ground-fault,ground-fault-sweep' && ran(p) === 'ground-fault', JSON.stringify(p));
p = plan({ files: ['tools/check.mjs'] });
t('a tools/ change: every job, as a shared tool', p.full && JOBS.every((j) => p.jobs[j]) && /^a shared tool changed: tools\/check\.mjs$/.test(p.why), p.why);
p = plan({ files: ['.github/workflows/check.yml'] });
t('a workflow change: every job', p.full && JOBS.every((j) => p.jobs[j]));
p = plan({ files: ['package.json'] });
t('a root file the plan doesn\'t know: every job (fails safe)', p.full && /doesn't know: package\.json/.test(p.why));
p = plan({ files: ['README.md', 'CONTRIBUTING.md', 'LICENSE', 'NOTICE', '.gitignore', '.claude-plugin/marketplace.json'] });
t('root docs and .claude-plugin only: no skill job, shared checks only', !p.full && on(p) === '' && /shared checks only/.test(p.why));
p = plan({ files: [] });
t('no change at all: shared checks only', !p.full && on(p) === '');
p = plan({ files: ['.claude-plugin/sub/x.json'] });
t('... but not a deeper path under .claude-plugin/ (every job)', p.full);
p = plan({ files: ['skills/city-driver-starter/scripts/driver.mjs'] });
t('a driver change runs the skills that use it: pig, pup, agent-owner-controls', ran(p) === 'agent-owner-controls,city-driver-starter,pig-chase-starter,pup-patrol-starter' && on(p) === 'city-driver-starter,light,pig-chase-starter,pup-patrol-starter', ran(p));
p = plan({ files: ['skills/pig-chase-starter/scripts/chase.mjs'] });
t('a pig-chase change runs city-driver-starter too (its held-out test runs chase.mjs) and, through it, everything that uses the driver', ran(p) === 'agent-owner-controls,city-driver-starter,pig-chase-starter,pup-patrol-starter', ran(p));
p = plan({ files: ['skills/safe-logs/scripts/redact.mjs'] });
t('a safe-logs change runs mirrored-workspace and prepublish-leak-check too', ran(p) === 'mirrored-workspace,prepublish-leak-check,safe-logs' && on(p) === 'light');
p = plan({ files: ['skills/fleet-dashboard/scripts/lib/mask.mjs'] });
t('a fleet-dashboard change runs agent-owner-controls and fleet-experiment-kit', ran(p) === 'agent-owner-controls,fleet-dashboard,fleet-experiment-kit');
p = plan({ files: ['skills/capped-cage/scripts/harness/mutants.mjs'] });
t('capped-cage and sealed-count-proof share files: a change to one runs both, sweeps included', on(p) === 'capped-cage,capped-cage-allowance,sealed-count-proof,sealed-count-proof-goal');
p = plan({ files: ['skills/sealed-count-proof/README.md'] });
t('... from either side', on(p) === 'capped-cage,capped-cage-allowance,sealed-count-proof,sealed-count-proof-goal');
p = plan({ files: ['skills/nightgate-anchor/README.md'] });
t('a skill with no CI job of its own, used by none: shared checks only', !p.full && on(p) === '' && ran(p) === 'nightgate-anchor');
p = plan({ files: ['skills/fit-check/README.md'] });
t('fit-check has no job, but page-watch names it: page-watch (light) runs', on(p) === 'light' && ran(p) === 'fit-check,page-watch');
p = plan({ files: ['skills/new-skill/SKILL.md'] });
t('a skill folder the plan doesn\'t list: refused as unknown', p.unknown.length === 1);
p = plan({ files: ['skills/ground-fault/x'], full: 'the nightly run' });
t('full (tag, nightly, manual): every job, whatever changed', p.full && JOBS.every((j) => p.jobs[j]) && p.why === 'the nightly run');
t('every skill is listed with its jobs, and every job belongs to a skill', Object.values(SKILLS).every((s) => Array.isArray(s.jobs)) && JOBS.length === 10);

// ---- verdict ----
const needs = (jobs, results = {}) => {
  const n = { plan: { result: 'success', outputs: { jobs: JSON.stringify(jobs) } }, shared: { result: 'success', outputs: {} } };
  for (const j of JOBS) n[j] = { result: jobs[j] ? 'success' : 'skipped', outputs: {} };
  for (const [k, v] of Object.entries(results)) { if (v === null) delete n[k]; else n[k] = { ...(n[k] || {}), result: v, outputs: n[k]?.outputs || {} }; }
  return n;
};
const gf = plan({ files: ['skills/ground-fault/a'] }).jobs;
t('verdict: the planned job passed, the rest skipped → pass', verdict(needs(gf)).ok);
t('verdict: the planned job failed → fail', !verdict(needs(gf, { 'ground-fault': 'failure' })).ok);
t('verdict: one part of the ground-fault sweep failed → fail', !verdict(needs(gf, { 'ground-fault-sweep': 'failure' })).ok);
t('verdict: the planned job was cancelled → fail', !verdict(needs(gf, { 'ground-fault': 'cancelled' })).ok);
t('verdict: the planned job was skipped → fail (a skip must mean the plan said no)', !verdict(needs(gf, { 'ground-fault': 'skipped' })).ok);
t('verdict: a job the plan didn\'t ask for ran → fail (workflow and plan disagree)', !verdict(needs(gf, { light: 'success' })).ok);
t('verdict: shared failed → fail', !verdict(needs(gf, { shared: 'failure' })).ok);
t('verdict: shared skipped → fail', !verdict(needs(gf, { shared: 'skipped' })).ok);
t('verdict: plan failed → fail, even with every other job skipped', !verdict({ ...needs(gf), plan: { result: 'failure', outputs: {} } }).ok);
t('verdict: a plan with no jobs list → fail', !verdict({ ...needs(gf), plan: { result: 'success', outputs: {} } }).ok);
t('verdict: a plan whose list leaves a job out → fail', !verdict({ ...needs(gf), plan: { result: 'success', outputs: { jobs: JSON.stringify({ ...gf, light: undefined }) } } }).ok);
t('verdict: a job missing from needs → fail', !verdict(needs(gf, { 'capped-cage': null })).ok);
t('verdict: a job the plan doesn\'t know in needs → fail', !verdict({ ...needs(gf), extra: { result: 'success' } }).ok);
t('verdict: no needs at all → fail', !verdict(null).ok && !verdict('x').ok);
const all = plan({ full: 'x' }).jobs;
t('verdict: every job planned and passed → pass', verdict(needs(all)).ok);
t('verdict: every job planned, one sweep part failed → fail', !verdict(needs(all, { 'sealed-count-proof-goal': 'failure' })).ok);

// ---- the workflow reader ----
const wfText = fs.readFileSync(path.join(REPO, '.github/workflows/check.yml'), 'utf8');
const wj = workflowJobs(wfText);
t('the workflow reader finds every job, its if and its needs', JOBS.every((j) => wj[j]?.needs.join() === 'plan') && wj.check.needs.length === JOBS.length + 2 && wj.check.if === '${{ always() }}');
t('the real workflow passes the self-check', selfCheck(REPO).length === 0, selfCheck(REPO).join(' | '));

// ---- self-check on a made-up repo: each kind of drift is caught ----
const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ci-plan-test-'));
const put = (f, s) => { fs.mkdirSync(path.dirname(path.join(tmp, f)), { recursive: true }); fs.writeFileSync(path.join(tmp, f), s); };
const fresh = () => {
  fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp);
  for (const s of Object.keys(SKILLS)) put(`skills/${s}/README.md`, '# x\n');
  put('.github/workflows/check.yml', wfText);
  for (const k of ['skills/capped-cage/scripts/harness/package.json', 'skills/sealed-count-proof/scripts/kit/package.json']) put(k, fs.readFileSync(path.join(REPO, k), 'utf8'));
};
const finds = (re) => selfCheck(tmp).some((x) => re.test(x));
try {
  fresh();
  t('self-check: a made-up copy with the real workflow is clean', selfCheck(tmp).length === 0, selfCheck(tmp).join(' | '));
  put('skills/brand-new/README.md', '# x\n');
  t('self-check: a skill folder not in SKILLS', finds(/skills\/brand-new: not in tools\/ci-plan\.mjs/));
  fresh(); fs.rmSync(path.join(tmp, 'skills/fit-check'), { recursive: true });
  t('self-check: SKILLS lists a skill with no folder', finds(/lists fit-check, which has no folder/));
  fresh(); put('skills/ground-fault/scripts/x.mjs', "import { a } from '../../safe-logs/scripts/redact.mjs';\n");
  t('self-check: code in one skill pointing into another, not listed as a use', finds(/ground-fault.*doesn't list safe-logs under ground-fault's uses/));
  fresh(); put('skills/ground-fault/scripts/y.mjs', "const p = path.join(HERE, '..', '..', 'safe-logs', 'scripts', 'redact.mjs');\n");
  t('self-check: ... also written with path.join, one segment at a time', finds(/doesn't list safe-logs under ground-fault's uses/));
  fresh(); put('skills/ground-fault/scripts/mw', '#!/bin/sh\n. "$HERE/../../safe-logs/scripts/x.sh"\n');
  t('self-check: ... also in a script with no file ending', finds(/doesn't list safe-logs under ground-fault's uses/));
  fresh(); put('skills/ground-fault/scripts/x.mjs', '// the safe-logs skill, mentioned in passing\n');
  t('self-check: a name in plain words (not a path segment) is not a use', selfCheck(tmp).length === 0, selfCheck(tmp).join(' | '));
  fresh(); put('skills/ground-fault/README.md', 'see ../safe-logs/README.md\n');
  t('self-check: ... but a doc that links another skill is fine', selfCheck(tmp).length === 0);
  fresh(); put('skills/pig-chase-starter/scripts/x.mjs', "const d = '../../city-driver-starter/scripts/driver.mjs';\n");
  t('self-check: a listed use is fine', selfCheck(tmp).length === 0);
  const edit = (from, to) => { fresh(); const w = wfText.replace(from, to); if (w === wfText) throw new Error(`no ${from}`); put('.github/workflows/check.yml', w); };
  edit("if: ${{ fromJSON(needs.plan.outputs.jobs)['ground-fault'] }}", "if: ${{ fromJSON(needs.plan.outputs.jobs)['light'] }}");
  t('self-check: a job gated on another job\'s answer', finds(/job ground-fault must have exactly/));
  edit("if: ${{ fromJSON(needs.plan.outputs.jobs)['ground-fault'] }}\n", '');
  t('self-check: a job with no if at all (it would run always, and fail the verdict, or never be planned)', finds(/job ground-fault must have exactly/));
  edit('needs: [plan, shared, light, city-driver-starter,', 'needs: [plan, shared, city-driver-starter,');
  t('self-check: the check job doesn\'t wait for a job (its failure would not count)', finds(/check job must need exactly/));
  edit("    if: ${{ always() }}\n", "    if: ${{ !cancelled() }}\n");
  t('self-check: the check job\'s if is not always() (a cancelled run would leave a skipped check, which protection counts as passed)', finds(/must have  if: \$\{\{ always\(\) \}\}/));
  edit('  ground-fault:\n    needs: plan\n', '  ground-fault:\n    needs: [plan, shared]\n');
  t('self-check: a skill job that needs more than plan (a skip could then come from another job)', finds(/job ground-fault must need plan and nothing else/));
  edit('  ground-fault:\n', '  ground-fault-2:\n    needs: plan\n    runs-on: x\n  ground-fault:\n');
  t('self-check: a job the plan doesn\'t know', finds(/job ground-fault-2 isn't in tools\/ci-plan\.mjs/));
  edit("        if: ${{ fromJSON(needs.plan.outputs.run)['safe-logs'] }}\n", '');
  t('self-check: a light skill with no gated step', finds(/no step gated on safe-logs/));
  edit("fromJSON(needs.plan.outputs.run)['safe-logs']", "fromJSON(needs.plan.outputs.run)['ground-fault']");
  t('self-check: a light step gated on a skill that isn\'t light', finds(/gated on ground-fault, which isn't a light skill/));
  edit("        if: ${{ fromJSON(needs.plan.outputs.run)['safe-logs'] }}\n", "        if: ${{ fromJSON(needs.plan.outputs.run)['safe-logs'] && false }}\n");
  t('self-check: a light step whose gate is more than the plan\'s answer (here: && false)', finds(/no step gated on safe-logs|other than as exactly/));
  edit("        run: node skills/safe-logs/scripts/selftest.mjs\n", "        run: node skills/safe-logs/scripts/selftest.mjs\n      # if: ${{ fromJSON(needs.plan.outputs.run)['x'] }}\n");
  t('self-check: ... a gate written only in a comment is not a gate', selfCheck(tmp).length === 0, selfCheck(tmp).join(' | '));
  edit('          npm run -s sweep:match\n', '          # npm run -s sweep:match\n');
  t('self-check: a sweep named only in a comment is not run', finds(/sweep:match \(part of sweep:example\) is not run/));
  edit('--script sweep:goal ', '--script sweep:tally ');
  t('self-check: a kit sweep the workflow no longer runs (goal)', finds(/sweep:goal \(part of sweep:example\) is not run/));
  edit('npm run -s sweep:match', 'npm run -s sweep:matchx');
  t('self-check: ... (match, by name)', finds(/sweep:match \(part of sweep:example\) is not run/));
  fresh(); fs.rmSync(path.join(tmp, '.github'), { recursive: true });
  t('self-check: no workflow', finds(/check\.yml: missing/));
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }

// ---- the command line in a made-up git repo: renames, deletions, --github outputs ----
const g = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ci-plan-git-'));
try {
  const git = (...a) => execFileSync('git', ['-C', g, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const w = (f, s) => { fs.mkdirSync(path.dirname(path.join(g, f)), { recursive: true }); fs.writeFileSync(path.join(g, f), s); };
  git('init', '-q', '-b', 'main'); git('config', 'user.email', '1+t@users.noreply.github.com'); git('config', 'user.name', 't');
  w('tools/ci-plan.mjs', fs.readFileSync(path.join(HERE, 'ci-plan.mjs'))); w('skills/ground-fault/a.mjs', 'a\n'); w('skills/safe-logs/b.mjs', 'b\n'); w('README.md', 'r\n');
  git('add', '-A'); git('commit', '-qm', 'base'); git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('checkout', '-qb', 'feat'); git('mv', 'skills/safe-logs/b.mjs', 'skills/ground-fault/b.mjs'); git('commit', '-qm', 'move');
  const cli = (args, env = {}) => spawnSync(process.execPath, [path.join(g, 'tools/ci-plan.mjs'), ...args], { cwd: g, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: '', GITHUB_STEP_SUMMARY: '', ...env } });
  let r = cli([]);
  t('cli: a file moved out of safe-logs counts for both skills (and safe-logs\' users)', r.status === 0 && /safe-logs: skills\/safe-logs\/b\.mjs/.test(r.stdout) && /ground-fault/.test(r.stdout) && /mirrored-workspace: uses safe-logs/.test(r.stdout), r.stdout + r.stderr);
  const out = path.join(g, '.out');
  r = cli(['--github'], { GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/feat', GITHUB_OUTPUT: out });
  const o = fs.readFileSync(out, 'utf8');
  t('cli --github on a branch push: writes full, run and jobs for the change since main', r.status === 0 && /^full=false$/m.test(o) && JSON.parse(/^jobs=(.*)$/m.exec(o)[1])['ground-fault'] === true && JSON.parse(/^jobs=(.*)$/m.exec(o)[1])['capped-cage'] === false, o + r.stderr);
  for (const [env, why] of [[{ GITHUB_EVENT_NAME: 'schedule', GITHUB_REF: 'refs/heads/main' }, 'nightly'], [{ GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REF: 'refs/heads/feat' }, 'manual'], [{ GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/tags/v1.2.3' }, 'tag v1.2.3']]) {
    fs.rmSync(out, { force: true });
    r = cli(['--github'], { ...env, GITHUB_OUTPUT: out });
    const oo = fs.readFileSync(out, 'utf8');
    t(`cli --github: ${why} runs every job`, r.status === 0 && /^full=true$/m.test(oo) && Object.values(JSON.parse(/^jobs=(.*)$/m.exec(oo)[1])).every(Boolean) && r.stdout.includes(why), r.stdout);
  }
  git('update-ref', '-d', 'refs/remotes/origin/main');
  fs.rmSync(out, { force: true });
  r = cli(['--github'], { GITHUB_EVENT_NAME: 'push', GITHUB_REF: 'refs/heads/feat', GITHUB_OUTPUT: out });
  t('cli --github with no main to compare with: every job (fails safe)', r.status === 0 && /^full=true$/m.test(fs.readFileSync(out, 'utf8')) && /no merge-base/.test(r.stdout), r.stdout + r.stderr);
  w('skills/zzz-new/SKILL.md', 'x\n'); git('add', '-A'); git('commit', '-qm', 'new skill');
  r = cli(['--range', 'HEAD~1..HEAD']);
  t('cli: a new skill folder the plan doesn\'t list stops the plan (exit 1)', r.status === 1 && /doesn't list/.test(r.stdout), r.stdout);
  r = cli(['--range', 'nosuchref..HEAD']);
  t('cli: a range git can\'t read is a usage error that says so (no stack trace)', r.status === 2 && /could not read the range nosuchref\.\.HEAD/.test(r.stderr) && !/at /.test(r.stderr), r.stderr);
  r = cli(['--range', 'HEAD~1...HEAD']);
  t('cli: a three-dot range is a usage error', r.status === 2);
  r = cli(['--verdict'], { NEEDS: JSON.stringify(needs(gf)) });
  t('cli --verdict: passes and says so', r.status === 0 && /check: passed/.test(r.stdout));
  r = cli(['--verdict'], { NEEDS: JSON.stringify(needs(gf, { 'ground-fault': 'failure' })) });
  t('cli --verdict: fails with exit 1 and names the job', r.status === 1 && /FAIL ground-fault: needed, failure/.test(r.stdout));
  r = cli(['--verdict'], { NEEDS: '' });
  t('cli --verdict: no NEEDS → fails', r.status === 1);
} finally { fs.rmSync(g, { recursive: true, force: true }); }

console.log(`ci-plan test: ${ok} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
