#!/usr/bin/env node
// tools/ci-plan.test.mjs: which sweeps are due, the verdict of the last job, what a release lacks, and the self-check, on made-up
// repos with a made-up GitHub (a stand-in gh). No network.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { plan, verdict, selfCheck, workflowJobs, skillsOf, reads, resultOf, proofOf, SKILLS, JOBS, LONG, PROOF_DAYS } from './ci-plan.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..');
let ok = 0, failed = 0;
const t = (name, cond, extra = '') => { if (cond) { ok++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const SHORT = JOBS.filter((j) => !LONG.includes(j));
const on = (p) => LONG.filter((j) => p.jobs[j]).join(',');
const EVERY = LONG.join(','), KITS = 'capped-cage-allowance,sealed-count-proof-goal';

// ---- what a change makes due, from its files ----
const makes = (name, files, want, why = null) => { const p = plan({ files }); t(name, on(p) === want && SHORT.every((j) => p.jobs[j] === true) && (!why || LONG.some((j) => why.test(p.why[j]))), JSON.stringify(p)); };
makes('no change: no sweep, and every short job (as in every case below)', [], '');
makes('words only: a skill\'s README, SKILL, CHANGELOG, references and run record → no sweep', ['README.md', 'SKILL.md', 'CHANGELOG.md', 'references/settings.md', 'references/deep/x.md', 'built-against.json'].map((f) => `skills/ground-fault/${f}`), '');
makes('ground-fault\'s code: its sweep only', ['skills/ground-fault/scripts/bounds.mjs', 'CHANGELOG.md'], 'ground-fault-sweep', /^skills\/ground-fault\/scripts\/bounds\.mjs changed$/);
for (const f of ['held-out/x.test.mjs', 'examples/game-pot.json', 'scripts/README.md', 'examples/SKILL.md', 'references/rules.mjs', 'LICENSE', 'x', 'references/x.md.mjs', 'readme.md']) makes(`... anything in the folder that isn't on the short list of words: ${f}`, [`skills/ground-fault/${f}`], 'ground-fault-sweep');
makes('capped-cage and sealed-count-proof share files: code in one makes both sweeps due', ['skills/capped-cage/scripts/harness/mutants.mjs'], KITS);
makes('... from either side', ['skills/sealed-count-proof/held-out/x.mjs'], KITS);
makes('... but not the words of either', ['skills/sealed-count-proof/README.md', 'skills/capped-cage/SKILL.md'], '');
makes('another skill\'s code: no sweep', ['skills/city-driver-starter/scripts/driver.mjs', 'skills/fit-check/x'], '');
for (const f of ['tools/check.mjs', 'tools/ci-compact.sh', 'tools/new.mjs', '.github/workflows/check.yml', '.github/dependabot.yml', '.github/ISSUE_TEMPLATE/x.sh', '.github/ISSUE_TEMPLATE/a/x.yml']) makes(`a shared tool or the test setup: every sweep (${f})`, ['README.md', f], EVERY, /shared tool or the test setup/);
for (const f of ['package.json', '.claude-plugin/sub/x.json', 'skills/loose.txt', 'docs/README.md', 'a/README.md']) makes(`a file the plan doesn't know: every sweep (${f})`, [f], EVERY, /doesn't know/);
makes('root docs, .claude-plugin and the issue forms: no sweep', ['.github/ISSUE_TEMPLATE/tried-a-skill.yml', 'README.md', 'CONTRIBUTING.md', 'LICENSE', 'NOTICE', '.gitignore', '.claude-plugin/marketplace.json', 'CHANGELOG.md'], '');
makes('words and code together: the code decides', ['skills/ground-fault/README.md', 'skills/ground-fault/scripts/span.mjs'], 'ground-fault-sweep');
let p = plan({ files: ['skills/new-skill/SKILL.md'] });
t('a skill folder the plan doesn\'t list: refused as unknown, and due', p.unknown.length === 1 && on(p) === EVERY);
p = plan({ full: 'the weekly run' });
t('full (weekly, by hand): every job, whatever changed', JOBS.every((j) => p.jobs[j]) && LONG.every((j) => p.why[j] === 'the weekly run'));
t('every job belongs to a skill, and the three sweeps are the long ones', Object.values(SKILLS).every((s) => Array.isArray(s.jobs)) && JOBS.length === 10 && EVERY === 'capped-cage-allowance,ground-fault-sweep,sealed-count-proof-goal' && LONG.every((j) => JOBS.includes(j)));
t('skillsOf follows uses through any number of steps', [...skillsOf('pig-chase-starter')].sort().join() === 'city-driver-starter,pig-chase-starter,pup-patrol-starter,standing-orders' && [...skillsOf('ground-fault-sweep')].join() === 'ground-fault');

// ---- one job's result in one run ----
const E = (name, conclusion, status = 'completed') => ({ name, conclusion, status });
const res = (name, want, entries, parts = 2) => t(`result: ${name}`, resultOf('s', entries, parts) === want, resultOf('s', entries, parts));
res('every part passed', 'passed', [E('s (1)', 'success'), E('s (2)', 'success'), E('s-other', 'failure')]);
res('one part failed', 'failure', [E('s (1)', 'success'), E('s (2)', 'failure')]);
res('one part cancelled (GitHub\'s word for a timeout too)', 'cancelled', [E('s (1)', 'success'), E('s (2)', 'cancelled')]);
res('one part skipped, the others passed: not a pass', 'skipped', [E('s (1)', 'success'), E('s (2)', 'skipped')]);
res('a part is not in the list: not a pass', 'only 1 of 2 parts', [E('s (1)', 'success')]);
res('the same part twice is not two parts', 'only 1 of 2 parts', [E('s (1)', 'success'), E('s (1)', 'success')]);
res('skipped whole: no result', 'none', [E('s', 'skipped')]);
res('not in the run: no result', 'none', [E('s-other', 'success')]);
res('still running: no result yet', 'none', [E('s (1)', 'success'), E('s (2)', null, 'in_progress')]);
res('still running, but a part has failed already', 'failure', [E('s (1)', 'failure'), E('s (2)', null, 'in_progress')]);
res('finished without a conclusion: not a pass', 'unreadable', [E('s (1)', 'success'), E('s (2)', null)]);

// ---- is a sweep's old pass still good? ----
const NOW = Date.parse('2026-12-24T12:00:00Z'), GF = 'ground-fault-sweep';
const day = (d) => new Date(NOW - d * 864e5).toISOString();
/** a made-up run: id, the letter its commit is made of, and per attempt [result, days ago] of the job */
const R = (id, sha, ...tries) => ({ id, head_sha: sha.repeat(40), status: 'completed', tries, updated_at: day(Math.min(...tries.map((x) => x[1] ?? 1))) });
const proof = (runs, changed = [], job = GF) => proofOf(job, { sha: 'c'.repeat(40), runs: [...runs].sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at)), jobsOf: (r) => r.tries.map(([result, days], i) => ({ name: job, run_attempt: i + 1, status: result === null ? 'in_progress' : 'completed', conclusion: result, started_at: day(days) })), parts: () => 1, changed: () => changed, now: NOW });
let q = proof([R(2, 'c', ['success', 2])]);
t('proof: it passed on this very commit', q.ok && q.here);
q = proof([R(2, 'c', ['skipped', 2]), R(1, 'a', ['success', 3])]);
t('proof: skipped here, passed before, nothing changed → not due, and it says where it passed', q.ok && !q.here && /passed on aaaaaaa \(run 1, 2026-12-21\)/.test(q.text), q.text);
t('proof: ... only words and another skill changed since → not due', proof([R(1, 'a', ['success', 3])], ['skills/ground-fault/README.md', 'skills/page-watch/scripts/x.mjs']).ok);
t('proof: ... its code changed since → due', !proof([R(1, 'a', ['success', 3])], ['skills/ground-fault/scripts/x.mjs']).ok);
t('proof: ... a tool changed since → due', !proof([R(1, 'a', ['success', 3])], ['tools/check.mjs']).ok);
t('proof: a newer failure beats an older pass → due', !proof([R(2, 'b', ['failure', 2]), R(1, 'a', ['success', 3])]).ok);
t('proof: ... and so does a newer cancelled run', !proof([R(2, 'b', ['cancelled', 2]), R(1, 'a', ['success', 3])]).ok);
t('proof: a newer pass settles an older failure', proof([R(2, 'b', ['success', 2]), R(1, 'a', ['failure', 3])]).ok);
t(`proof: a pass exactly ${PROOF_DAYS} days old still counts`, proof([R(1, 'a', ['success', PROOF_DAYS])]).ok);
t(`proof: a pass ${PROOF_DAYS - 1} days old counts, one ${PROOF_DAYS + 1} days old doesn't`, proof([R(1, 'a', ['success', PROOF_DAYS - 1])]).ok && !proof([R(1, 'a', ['success', PROOF_DAYS + 1])]).ok);
t('proof: a result whose time doesn\'t read → due', !proofOf(GF, { sha: 'c'.repeat(40), runs: [R(1, 'a', ['success', 3])], jobsOf: () => [{ name: GF, run_attempt: 1, status: 'completed', conclusion: 'success', started_at: null }], parts: () => 1, changed: () => [], now: NOW }).ok);
t('proof: only skips, or no runs at all → due (a skip never proves anything)', !proof([R(3, 'c', ['skipped', 1]), R(2, 'b', ['skipped', 2])]).ok && !proof([]).ok);
t('proof: a short job counts on this commit only', proof([R(1, 'c', ['success', 3])], [], 'light').ok && !proof([R(1, 'a', ['success', 3])], [], 'light').ok);

// "Re-run" on GitHub: a new attempt of the same run, in which the jobs that aren't run again keep their old time
t('re-run: the failed sweep is being run again → its failure stands', !proof([R(2, 'b', ['failure', 1], [null, 0]), R(1, 'a', ['success', 8])]).ok);
t('re-run: it passed the second time → not due', proof([R(2, 'b', ['failure', 1], ['success', 0]), R(1, 'a', ['success', 8])]).ok);
t('re-run: it failed the second time → due', !proof([R(2, 'b', ['success', 1], ['failure', 0])]).ok);
t('re-run: a skip in the second attempt doesn\'t wipe out the failure of the first, on this very commit', !proof([R(2, 'c', ['failure', 1], ['skipped', 0]), R(1, 'a', ['success', 8])]).ok);
{ const old = { ...R(1, 'a', ['success', 9], ['success', 9]), updated_at: day(0) }; // one other job of an old run was run again today
  t('re-run: another job of an older run, run again today, doesn\'t hide a newer failure', !proof([old, R(2, 'b', ['failure', 2])]).ok);
  t('re-run: ... nor does it make an old pass young', !proof([{ ...R(1, 'a', ['success', 40], ['success', 40]), updated_at: day(0) }]).ok); }
t('re-run: one part again: the pass is as old as its oldest part', !proofOf(GF, { sha: 'c'.repeat(40), runs: [R(1, 'a', ['success', 0])], jobsOf: () => [1, 2].map((n) => ({ ...E(`${GF} (${n})`, 'success'), run_attempt: 2, started_at: day(n === 1 ? 20 : 0) })), parts: () => 2, changed: () => [], now: NOW }).ok);
t('cancelled before it started: it counts from when it was made, so a later pass clears it', proofOf(GF, { sha: 'c'.repeat(40), runs: [{ ...R(1, 'a', ['cancelled', 3]), updated_at: day(0) }, R(2, 'b', ['success', 1])], jobsOf: (r) => [r.id === 1 ? { ...E(GF, 'cancelled'), run_attempt: 1, started_at: null, created_at: day(3) } : { ...E(GF, 'success'), run_attempt: 1, started_at: day(1) }], parts: () => 1, changed: () => [], now: NOW }).ok);
t('two runs are still going: both are looked at', !proofOf(GF, { sha: 'c'.repeat(40), runs: [3, 2, 1].map((id) => ({ ...R(id, 'a', ['x', 9]), status: id > 1 ? 'in_progress' : 'completed' })), jobsOf: (r) => [{ ...E(GF, r.id === 2 ? 'failure' : 'success'), run_attempt: 1, started_at: day({ 3: 2, 2: 1, 1: 9 }[r.id]) }], parts: () => 1, changed: () => [], now: NOW }).ok);
t('the limit is 15 days', PROOF_DAYS === 15);
{ // the parts of one sweep: [run, its commit, [part, attempt, result, days ago]...]
  const px = (...runs) => proofOf(GF, { sha: 'c'.repeat(40), runs: runs.map(([id, c, ...e]) => ({ id, head_sha: c.repeat(40), status: 'completed', updated_at: day(Math.min(...e.map((q) => q[3]))), e })).sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at)), jobsOf: (r) => r.e.map(([n, k, res, d]) => ({ name: n ? `${GF} (${n})` : GF, run_attempt: k, status: res ? 'completed' : 'in_progress', conclusion: res, started_at: day(d) })), parts: () => 2, changed: () => [], now: NOW }).ok;
  t('parts: one part of an older run, run again, doesn\'t hide another part\'s newer failure', !px([1, 'a', [1, 1, 'success', 3], [2, 1, 'failure', 3], [1, 2, 'success', 3], [2, 2, 'success', 0]], [2, 'b', [1, 1, 'failure', 1], [2, 1, 'success', 1]]));
  t('parts: ... the same when that older run had passed', !px([1, 'a', [1, 1, 'success', 3], [2, 1, 'success', 3], [1, 2, 'success', 0], [2, 2, 'success', 3]], [2, 'b', [1, 1, 'failure', 1], [2, 1, 'success', 1]]));
  t('parts: the failed part of the newest run passed the second time → not due', px([2, 'b', [1, 1, 'failure', 1], [2, 1, 'success', 1], [1, 2, 'success', 0], [2, 2, 'success', 1]], [1, 'a', [1, 1, 'success', 3], [2, 1, 'success', 3]]));
  t('parts: ... and while it is being run again → due', !px([2, 'b', [1, 1, 'failure', 1], [2, 1, 'success', 1], [1, 2, null, 0], [2, 2, 'success', 1]], [1, 'a', [1, 1, 'success', 3], [2, 1, 'success', 3]]));
  t('parts: a whole new run passed after a failure → not due', px([2, 'b', [1, 1, 'success', 1], [2, 1, 'success', 1]], [1, 'a', [1, 1, 'failure', 3], [2, 1, 'success', 3]]));
  t('parts: cancelled before it was split up, then a full second try → not due; a half one → due', px([1, 'a', [0, 1, 'cancelled', 2], [1, 2, 'success', 1], [2, 2, 'success', 1]]) && !px([1, 'a', [0, 1, 'cancelled', 2], [1, 2, 'success', 1]]));
  t('parts: a failure counts from its failed part, so a whole later pass stands although another part ran again after it', px([1, 'a', [1, 1, 'failure', 3], [2, 1, 'success', 3], [2, 2, 'success', 0]], [2, 'b', [1, 1, 'success', 1], [2, 1, 'success', 1]]));
  t('parts: the order GitHub lists the tries in doesn\'t matter', !px([1, 'a', [1, 2, 'failure', 0], [2, 2, 'success', 0], [1, 1, 'success', 3], [2, 1, 'success', 3]]) && px([1, 'a', [1, 2, 'success', 0], [2, 2, 'success', 0], [1, 1, 'failure', 3], [2, 1, 'success', 3]]));
  t('parts: a pass and a failure of one part at the same moment → due', !px([1, 'a', [1, 1, 'success', 1], [2, 1, 'success', 1], [1, 2, 'failure', 1]]) && !px([1, 'a', [1, 1, 'failure', 1], [2, 1, 'success', 1], [1, 2, 'success', 1]]));
  t('parts: a second try that was cancelled before it was split up → due', !px([1, 'a', [1, 1, 'success', 2], [2, 1, 'success', 2], [0, 2, 'cancelled', 1]]));
  t('a newer result that has no time is not passed over for an older pass', !proofOf(GF, { sha: 'c'.repeat(40), runs: [R(2, 'b', ['failure', 1]), R(1, 'a', ['success', 3])], jobsOf: (r) => [{ ...E(GF, r.id === 2 ? 'failure' : 'success'), run_attempt: 1, started_at: r.id === 2 ? null : day(3) }], parts: () => 1, changed: () => [], now: NOW }).ok);
  t('parts: a part is still missing in a run that goes on → no result yet, the older pass counts', px([2, 'b', [1, 1, 'success', 0], [2, 1, null, 0]], [1, 'a', [1, 1, 'success', 3], [2, 1, 'success', 3]])); }
t('a pass on this very commit gets old too', !proof([R(1, 'c', ['success', PROOF_DAYS + 1])]).ok);
t('a pass and a failure at the same moment → due', !proof([R(1, 'a', ['success', 1]), R(2, 'b', ['failure', 1])]).ok && !proof([R(2, 'b', ['failure', 1]), R(1, 'a', ['success', 1])]).ok);
t('a run that is still going is looked at, whatever its date says', !proofOf(GF, { sha: 'c'.repeat(40), runs: [{ ...R(2, 'b', ['x', 0]), status: 'in_progress', updated_at: day(9) }, R(1, 'a', ['success', 3])].sort((a, b) => (b.status !== 'completed') - (a.status !== 'completed')), jobsOf: (r) => [{ ...E(GF, r.id === 2 ? 'failure' : 'success'), run_attempt: 1, started_at: day(r.id === 2 ? 1 : 3) }], parts: () => 1, changed: () => [], now: NOW }).ok);

// ---- verdict ----
const WHY = Object.fromEntries(LONG.map((j) => [j, 'a reason']));
const needs = (jobs, results = {}, why = WHY) => {
  const n = { plan: { result: 'success', outputs: { jobs: JSON.stringify(jobs), why: JSON.stringify(why) } }, shared: { result: 'success', outputs: {} } };
  for (const j of JOBS) n[j] = { result: jobs[j] ? 'success' : 'skipped', outputs: {} };
  for (const [k, v] of Object.entries(results)) { if (v === null) delete n[k]; else n[k] = { ...(n[k] || {}), result: v, outputs: n[k]?.outputs || {} }; }
  return n;
};
const gf = plan({ files: ['skills/ground-fault/a'] }).jobs;
let v = verdict(needs(gf));
t('verdict: the short jobs and the due sweep passed, the rest skipped → pass, and the skipped are named with the reason', v.ok && v.skipped.join() === KITS && v.lines.includes('NOT RUN capped-cage-allowance: a reason') && !v.lines.some((l) => /^ok.*capped-cage-allowance/.test(l)), v.lines.join('|'));
t('verdict: a sweep skipped with no reason given → fail', !verdict(needs(gf, {}, {})).ok);
t('verdict: the due sweep failed → fail', !verdict(needs(gf, { 'ground-fault-sweep': 'failure' })).ok);
t('verdict: the due sweep was cancelled → fail', !verdict(needs(gf, { 'ground-fault-sweep': 'cancelled' })).ok);
t('verdict: the due sweep was skipped → fail (a skip must mean the plan said no)', !verdict(needs(gf, { 'ground-fault-sweep': 'skipped' })).ok);
t('verdict: a sweep that wasn\'t due ran → fail (workflow and plan disagree)', !verdict(needs(gf, { 'sealed-count-proof-goal': 'success' })).ok);
for (const r of ['failure', 'skipped', 'cancelled']) t(`verdict: a short job ended ${r} → fail, whatever the plan says`, !verdict(needs(gf, { light: r })).ok && !verdict(needs({ ...gf, light: false }, { light: r })).ok);
t('verdict: shared failed or skipped → fail', !verdict(needs(gf, { shared: 'failure' })).ok && !verdict(needs(gf, { shared: 'skipped' })).ok);
t('verdict: plan failed → fail, even with every sweep skipped', !verdict({ ...needs(gf), plan: { result: 'failure', outputs: {} } }).ok);
t('verdict: a plan with no jobs list → fail', !verdict({ ...needs(gf), plan: { result: 'success', outputs: {} } }).ok);
t('verdict: a plan whose list leaves a sweep out → fail', !verdict({ ...needs(gf), plan: { result: 'success', outputs: { jobs: JSON.stringify({ ...gf, [GF]: undefined }), why: JSON.stringify(WHY) } } }).ok);
t('verdict: a job missing from needs → fail', !verdict(needs(gf, { 'capped-cage': null })).ok);
t('verdict: a job the plan doesn\'t know in needs → fail', !verdict({ ...needs(gf), extra: { result: 'success' } }).ok);
t('verdict: no needs at all → fail', !verdict(null).ok && !verdict('x').ok);
const all = plan({ full: 'x' }).jobs;
t('verdict: every job due and passed → pass, nothing named as skipped', verdict(needs(all)).ok && !verdict(needs(all)).skipped.length);
t('verdict: every job due, one sweep failed → fail', !verdict(needs(all, { 'sealed-count-proof-goal': 'failure' })).ok);

// ---- the workflow reader ----
const wfText = fs.readFileSync(path.join(REPO, '.github/workflows/check.yml'), 'utf8');
const wj = workflowJobs(wfText);
t('the workflow reader finds every job, its if, its needs and its parts', LONG.every((j) => wj[j]?.needs.join() === 'plan') && SHORT.every((j) => wj[j]?.if === null) && LONG.map((j) => wj[j].parts).join() === '2,16,10' && wj.light.parts === 1 && wj.check.needs.length === JOBS.length + 2 && wj.check.if === '${{ always() }}');
t('the real workflow passes the self-check', selfCheck(REPO).length === 0, selfCheck(REPO).join(' | '));

// ---- the release job: it runs when `check` passed, whatever sweeps were skipped, and at no other time ----
// GitHub's rule (docs, "Using jobs in a workflow": a skip applies to all jobs in the chain after it; "Status check functions"):
// an `if:` with no status function in it gets success() added, and that asks every job further up, not only the ones in `needs:`.
// Here that rule is played on the workflow's own `if:` and `needs:` lines, and `check` ends as its own verdict says.
const above = (id, seen = new Set()) => { for (const n of wj[id].needs) if (!seen.has(n)) { seen.add(n); above(n, seen); } return [...seen]; };
const releases = (n, { ref = 'refs/tags/v1.2.3', cancelled = false, check = null, iff = wj.release.if } = {}) => {
  const res = { ...n, check: { result: check ?? (cancelled ? 'cancelled' : verdict(n).ok ? 'success' : 'failure') } };
  const good = !cancelled && above('release').every((j) => res[j]?.result === 'success'), bad = above('release').some((j) => res[j]?.result === 'failure');
  const expr = iff.replace(/^\$\{\{|\}\}$/g, ''), own = /\b(?:success|failure|always|cancelled)\(\)/.test(expr);
  const says = new Function('github', 'needs', 'startsWith', 'success', 'failure', 'always', 'cancelled', `return Boolean(${expr})`);
  return says({ ref }, Object.fromEntries(wj.release.needs.map((j) => [j, res[j]])), (a, b) => a.startsWith(b), () => good, () => bad, () => true, () => cancelled) && (own || good);
};
const none = plan({ files: [] }).jobs, OLD = "${{ startsWith(github.ref, 'refs/tags/v') }}";
t('release: every job ran and passed → the page is made', releases(needs(all)));
t('release: no sweep was due, all three skipped → the page is made', releases(needs(none)));
t('release: one sweep was due and passed, the others skipped → the page is made', releases(needs(gf)));
t('release: the condition of v0.20.2 made a page only when every sweep ran (run 69: the page never came)', releases(needs(all), { iff: OLD }) && !releases(needs(none), { iff: OLD }) && !releases(needs(gf), { iff: OLD }));
for (const j of ['plan', 'shared', ...JOBS]) for (const r of ['failure', 'cancelled', 'skipped']) if (!(r === 'skipped' && LONG.includes(j))) t(`release: ${j} ended ${r} → no page`, !releases(needs(none, { [j]: r })) && !releases(needs(all, { [j]: r })));
for (const j of LONG) t(`release: ${j} was due and ended skipped → no page`, !releases(needs(all, { [j]: 'skipped' })));
for (const r of ['failure', 'cancelled', 'skipped']) t(`release: check itself ended ${r} → no page`, !releases(needs(all), { check: r }) && !releases(needs(none), { check: r }));
t('release: the run was cancelled, before check ended or after it passed → no page', !releases(needs(all), { cancelled: true }) && !releases(needs(none), { cancelled: true, check: 'success' }));
t('release: a branch, main, a pull request or a tag that doesn\'t start with v → no page', ['refs/heads/x', 'refs/heads/main', 'refs/heads/v1', 'refs/tags/x', 'refs/pull/1/merge'].every((ref) => !releases(needs(all), { ref })));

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
  const IF = "if: ${{ fromJSON(needs.plan.outputs.jobs)['ground-fault-sweep'] }}";
  edit(IF, "if: ${{ fromJSON(needs.plan.outputs.jobs)['capped-cage-allowance'] }}");
  t('self-check: a sweep gated on another sweep\'s answer', finds(/job ground-fault-sweep must have exactly/));
  edit(`${IF}\n`, '');
  t('self-check: a sweep with no if at all', finds(/job ground-fault-sweep must have exactly/));
  edit("cron: '23 10 * * 0'", "cron: '23 10 1 * *'");
  t('self-check: the run of every job is no longer weekly', finds(/scheduled once a week/));
  edit('  release:\n    needs: check\n', '  release:\n    needs: shared\n');
  t('self-check: a release that doesn\'t wait for check', finds(/release job must need check/));
  for (const [what, line] of [['with no status function (v0.20.2: a skipped sweep skips the release too)', "startsWith(github.ref, 'refs/tags/v')"], ['that runs after a failed check', "!cancelled() && startsWith(github.ref, 'refs/tags/v')"], ['that runs in a cancelled run', "always() && needs.check.result == 'success' && startsWith(github.ref, 'refs/tags/v')"], ['that runs on a branch', "!cancelled() && needs.check.result == 'success'"]]) {
    edit(wj.release.if, `\${{ ${line} }}`); t(`self-check: a release ${what}`, finds(/release job must need check/));
  }
  for (const line of ['if: ${{ always() }}', '"if": ${{ always() }}', 'if : ${{ always() }}', 'needs: shared']) { fresh(); put('.github/workflows/check.yml', wfText.split('  release:\n').join(`  release:\n    ${line}\n`)); t(`self-check: a release with a second line  ${line}`, finds(/one if: and one needs: line/)); }
  for (const [what, more] of [['goes on in the next line', '\n      || always()'], ['goes on after an empty line', '\n\n      || always()'], ['stands under an odd key too', '\n    "i\\x66": ${{ always() }}'], ['stands under a "?" key too', '\n    ? if\n    : ${{ always() }}']]) { edit(wj.release.if, `$&${more}`); t(`self-check: a release whose if: ${what}`, finds(/must end on its own line/)); }
  edit('  workflow_dispatch:\n', '');
  t('self-check: no run by hand', finds(/no workflow_dispatch/));
  edit('  light:\n', '  light:\n    needs: plan\n    if: ${{ false }}\n');
  t('self-check: a short job with a gate (it could be skipped)', finds(/job light is a short one/));
  edit('      - name: safe-logs self-test (no network)\n', '      - name: safe-logs self-test (no network)\n        if: ${{ false }}\n');
  t('self-check: a step with a gate (its job would still pass)', finds(/"if: \$\{\{ false \}\}": no step may be skipped/));
  edit('      - name: safe-logs self-test (no network)\n', '      - name: safe-logs self-test (no network)\n        continue-on-error: true\n');
  t('self-check: a step that may fail unseen', finds(/continue-on-error: true": no step may be skipped or fail unseen/));
  edit('        run: node tools/ci-plan.mjs --strip ground-fault-sweep\n', '        run: echo\n');
  t('self-check: a sweep that doesn\'t first delete what it isn\'t supposed to read', finds(/must run  node tools\/ci-plan\.mjs --strip ground-fault-sweep  before/));
  edit('needs: [plan, shared, light, city-driver-starter,', 'needs: [plan, shared, city-driver-starter,');
  t('self-check: the check job doesn\'t wait for a job (its failure would not count)', finds(/check job must need exactly/));
  edit("    if: ${{ always() }}\n", "    if: ${{ !cancelled() }}\n");
  t('self-check: the check job\'s if is not always() (a cancelled run would leave a skipped check, which protection counts as passed)', finds(/must have  if: \$\{\{ always\(\) \}\}/));
  edit('  ground-fault-sweep:\n    needs: plan\n', '  ground-fault-sweep:\n    needs: [plan, shared]\n');
  t('self-check: a sweep that needs more than plan (a skip could then come from another job)', finds(/job ground-fault-sweep must need plan and nothing else/));
  edit('  ground-fault:\n', '  ground-fault-2:\n    needs: plan\n    runs-on: x\n  ground-fault:\n');
  t('self-check: a job the plan doesn\'t know', finds(/job ground-fault-2 isn't in tools\/ci-plan\.mjs/));
  edit('        run: node skills/safe-logs/scripts/selftest.mjs\n', '        run: "true"\n        # node skills/safe-logs/scripts/selftest.mjs\n');
  t('self-check: a skill the light job no longer tests (a comment doesn\'t count)', finds(/light job has no step for safe-logs/));
  edit('          npm run -s sweep:match\n', '          # npm run -s sweep:match\n');
  t('self-check: a sweep named only in a comment is not run', finds(/sweep:match \(part of sweep:example\) is not run/));
  edit('--script sweep:goal ', '--script sweep:tally ');
  t('self-check: a kit sweep the workflow no longer runs (goal)', finds(/sweep:goal \(part of sweep:example\) is not run/));
  edit('npm run -s sweep:match', 'npm run -s sweep:matchx');
  t('self-check: ... (match, by name)', finds(/sweep:match \(part of sweep:example\) is not run/));
  fresh(); fs.rmSync(path.join(tmp, '.github'), { recursive: true });
  t('self-check: no workflow', finds(/check\.yml: missing/));
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }

// ---- the command line in a made-up git repo, with a made-up GitHub ----
const g = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'ci-plan-git-'));
try {
  const git = (...a) => execFileSync('git', ['-C', g, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const w = (f, s) => { fs.mkdirSync(path.dirname(path.join(g, f)), { recursive: true }); fs.writeFileSync(path.join(g, f), s); };
  const commit = (m) => { git('add', '-A'); git('commit', '-qm', m); return git('rev-parse', 'HEAD'); };
  const hub = path.join(g, '.git/hub.json'), ghFile = path.join(g, '.git/gh');   // the stand-in gh: two addresses, from hub.json
  fs.mkdirSync(g, { recursive: true }); git('init', '-q', '-b', 'main'); git('config', 'user.email', '1+t@users.noreply.github.com'); git('config', 'user.name', 't');
  fs.writeFileSync(ghFile, `#!${process.execPath}\nconst h = JSON.parse(require('fs').readFileSync(${JSON.stringify(hub)}, 'utf8')), p = process.argv[3];\nif (h.down) { console.error('HTTP 502'); process.exit(1); }\nconst m = /runs\\/(\\d+)\\/jobs/.exec(p);\nconst q = new URL(p, 'http://x').searchParams, n = Number(q.get('page')), cut = (l) => l.slice((n - 1) * 100, n * 100);\nif (m) { if (q.get('filter') !== 'all') process.exit(3); const r = h.runs.find((x) => x.id === Number(m[1])), l = (h.jobs[m[1]] || []).map((j) => ({ run_attempt: 1, started_at: r.created_at, ...j })); console.log(JSON.stringify({ total_count: l.length + (h.more || 0), jobs: h.more && n > 1 ? null : cut(l) })); }\nelse { const l = h.runs.filter((r) => h.loose || r.event === q.get('event')); console.log(JSON.stringify({ total_count: l.length + (h.hole ? 1 : 0), workflow_runs: cut(l) })); }\n`, { mode: 0o755 });
  w('tools/ci-plan.mjs', fs.readFileSync(path.join(HERE, 'ci-plan.mjs'))); w('tools/check.mjs', 'x\n'); w('.github/workflows/check.yml', wfText); w('README.md', 'r\n');
  for (const s of ['ground-fault', 'capped-cage', 'sealed-count-proof', 'safe-logs']) { w(`skills/${s}/README.md`, 'r\n'); w(`skills/${s}/references/a.md`, 'a\n'); w(`skills/${s}/scripts/a.mjs`, `${s}\n`); w(`skills/${s}/scripts/b.mjs`, `${s} b\n`); }
  const base = commit('base');
  const PARTS = { 'ground-fault-sweep': 16, 'capped-cage-allowance': 2, 'sealed-count-proof-goal': 10 };
  const jobsList = (over = {}) => ['plan', 'shared', ...JOBS, 'check'].flatMap((j) => PARTS[j] && over[j] !== 'skipped' ? Array.from({ length: PARTS[j] }, (_, i) => E(`${j} (${i + 1})`, i ? 'success' : over[j] || 'success')) : [E(j, over[j] || 'success')]);
  const run = (id, sha, extra = {}) => ({ id, head_sha: sha, event: 'push', path: '.github/workflows/check.yml', head_repository: { full_name: 'o/r' }, status: 'completed', created_at: new Date(Date.now() - 864e5 + id * 1000).toISOString(), updated_at: new Date(Date.now() - 864e5 + id * 1000).toISOString(), ...extra });
  const github = (runs, jobs, extra = {}) => fs.writeFileSync(hub, JSON.stringify({ runs, jobs, ...extra }));
  const cli = (args, env = {}) => spawnSync(process.execPath, [path.join(g, 'tools/ci-plan.mjs'), ...args], { cwd: g, encoding: 'utf8', env: { ...process.env, GITHUB_OUTPUT: '', GITHUB_STEP_SUMMARY: '', GITHUB_ACTIONS: '', CI_PLAN_GH: ghFile, GITHUB_REPOSITORY: 'o/r', ...env } });
  const out = path.join(g, '.git/out');
  /** what CI's plan job writes for HEAD: the sweeps that are due, joined */
  const ci = (env = {}) => { fs.rmSync(out, { force: true }); const r = cli(['--github'], { GITHUB_EVENT_NAME: 'push', GITHUB_OUTPUT: out, ...env }); const o = r.status === 0 ? fs.readFileSync(out, 'utf8') : ''; const get = (k) => JSON.parse(new RegExp(`^${k}=(.*)$`, 'm').exec(o)?.[1] ?? 'null'); return { due: get('jobs') && LONG.filter((j) => get('jobs')[j]).join(), jobs: get('jobs'), why: get('why'), r }; };
  const FULL = { 1: jobsList() }, weekly = run(1, base, { event: 'schedule' });
  github([weekly], FULL);
  /** a made-up change on top of base: what does CI's plan call due? */
  const change = (name, fn, want) => { git('checkout', '-q', '--detach', base); fn(); commit(name); const c = ci(); t(`made-up change: ${name} → ${want || 'no sweep'}`, c.due === want && SHORT.every((j) => c.jobs[j]), JSON.stringify(c.why) + c.r.stderr); return c; };
  const at = (f) => path.join(g, f), mv = (a, b) => { fs.mkdirSync(path.dirname(at(b)), { recursive: true }); fs.renameSync(at(a), at(b)); };
  const GD = 'skills/ground-fault';
  let c = change('words only', () => { w(`${GD}/README.md`, 'new\n'); w(`${GD}/references/a.md`, 'new\n'); w('CHANGELOG.md', 'new\n'); }, '');
  t('... and the reason names the commit, the run and the day it passed', LONG.every((j) => /^nothing it reads changed since it passed on [0-9a-f]{7} \(run 1, \d{4}-\d\d-\d\d\)$/.test(c.why[j])), JSON.stringify(c.why));
  change('one skill\'s code', () => w(`${GD}/scripts/a.mjs`, 'new\n'), GF);
  change('another skill\'s code', () => w('skills/safe-logs/scripts/a.mjs', 'new\n'), '');
  change('a shared tool', () => w('tools/check.mjs', 'new\n'), EVERY);
  change('the test setup', () => w('.github/workflows/check.yml', `${wfText}\n# x\n`), EVERY);
  change('the rule itself', () => fs.appendFileSync(at('tools/ci-plan.mjs'), '\n// x\n'), EVERY);
  change('a deleted code file', () => fs.rmSync(at(`${GD}/scripts/b.mjs`)), GF);
  change('a deleted README', () => fs.rmSync(at(`${GD}/README.md`)), '');
  change('a renamed code file', () => mv(`${GD}/scripts/b.mjs`, `${GD}/scripts/c.mjs`), GF);
  change('code moved out to another skill', () => mv(`${GD}/scripts/b.mjs`, 'skills/safe-logs/scripts/c.mjs'), GF);
  change('code from another skill moved in', () => mv('skills/safe-logs/scripts/b.mjs', `${GD}/scripts/c.mjs`), GF);
  change('code renamed into a words name', () => mv(`${GD}/scripts/b.mjs`, `${GD}/references/b.md`), GF);
  change('words renamed into code', () => mv(`${GD}/references/a.md`, `${GD}/scripts/a.md`), GF);
  change('a file made executable', () => fs.chmodSync(at(`${GD}/scripts/a.mjs`), 0o755), GF);
  change('a code file turned into a link', () => { fs.rmSync(at(`${GD}/scripts/b.mjs`)); fs.symlinkSync('a.mjs', at(`${GD}/scripts/b.mjs`)); }, GF);
  change('a new file at the root', () => w('package.json', '{}\n'), EVERY);
  change('a name with a line break and an accent', () => w(`${GD}/scripts/é\nx.mjs`, 'x\n'), GF);

  // what GitHub says
  const words = () => { git('checkout', '-q', '--detach', base); w(`${GD}/README.md`, 'words\n'); return commit('words'); };
  const said = (name, want, re) => { const x = ci(); t(`GitHub: ${name}`, x.due === want && (!re || LONG.some((j) => re.test(x.why[j]))), JSON.stringify(x.why) + x.r.stderr); };
  words(); github([], {}); said('no run on record → every sweep', EVERY, /no run was found/);
  fs.writeFileSync(hub, JSON.stringify({ down: true })); said('doesn\'t answer → every sweep', EVERY, /can't tell.*502/);
  fs.writeFileSync(hub, 'not json'); said('answers something else → every sweep', EVERY, /can't tell/);
  github([weekly], FULL, { more: 5 }); said('doesn\'t give the whole list of jobs → every sweep', EVERY, /can't tell/);
  github([{ ...weekly, event: 'pull_request' }], FULL, { loose: true }); said('only a pull request\'s run passed → every sweep', EVERY);
  github([{ ...weekly, head_repository: { full_name: 'somebody/r' } }], FULL); said('only a run in somebody\'s copy passed → every sweep', EVERY);
  github([{ ...weekly, path: '.github/workflows/other.yml' }], FULL); said('only another workflow passed → every sweep', EVERY);
  github([...Array.from({ length: 150 }, (_, i) => run(1000 + i, '9'.repeat(40))), run(2, base)], { 2: jobsList() }); said('the run that counts is on the second page → it is found', '');
  github([weekly], FULL, { hole: true }); said('GitHub says there are more runs than it gives → every sweep', EVERY, /shorter than it says/);
  github([weekly], { 1: [...Array.from({ length: 130 }, (_, i) => E(`old ${i}`, 'success')), ...jobsList()] }); said('a run with more than 100 jobs is read to its end', '');
  github([run(2, base), weekly], { ...FULL, 2: jobsList({ 'ground-fault-sweep': 'failure' }) }); said('the newest run of one sweep failed → that sweep, whatever changed', GF, /newest result is failure/);
  github([run(2, base), weekly], { ...FULL, 2: jobsList({ 'ground-fault-sweep': 'failure' }).map((x) => ({ ...x, started_at: '2020-01-01T00:00:00Z' })) }); said('... newest by when the job ran, not by its number or its run', '');
  github([{ ...run(2, base), status: 'in_progress' }, weekly], { ...FULL, 2: [...jobsList({ 'ground-fault-sweep': 'failure' }), ...jobsList().map((x) => ({ ...x, run_attempt: 2, ...(x.name === 'ground-fault-sweep (1)' ? { status: 'in_progress', conclusion: null, started_at: new Date().toISOString() } : {}) }))] }); said('the failed part is being run again → that sweep is still due', GF, /newest result is failure/);
  github([run(2, base), weekly], { ...FULL, 2: jobsList({ 'ground-fault-sweep': 'skipped' }) }); said('a newer run that skipped it proves nothing, the older pass counts', '');
  { // landed past the checks: code goes to main without a run, then a words-only branch comes after it
    git('checkout', '-q', '--detach', base); w(`${GD}/scripts/a.mjs`, 'unseen\n'); const main = commit('unseen'); git('update-ref', 'refs/remotes/origin/main', main);
    w(`${GD}/README.md`, 'words\n'); commit('words on top'); github([weekly], FULL);
    said('code that reached main untested, then words on top → the sweep is still due', GF);
    git('checkout', '-q', '--detach', base); w(`${GD}/scripts/b.mjs`, 'side\n'); const side = commit('a branch beside this one'); words();
    github([run(2, side)], { 2: jobsList() }); said('it passed only on a branch beside this one → every sweep', EVERY, /no run was found/);
    github([run(2, '9'.repeat(40))], { 2: jobsList() }); said('it passed on a commit git doesn\'t have → every sweep', EVERY);
  }
  { const x = ci({ GITHUB_EVENT_NAME: 'pull_request' }); t('a pull request is planned like a push', x.due === EVERY); github([weekly], FULL); words(); t('... words only: no sweep', ci({ GITHUB_EVENT_NAME: 'pull_request' }).due === ''); }
  { const sha = words(); github([run(3, sha)], { 3: jobsList() }); }
  for (const [ev, why] of [['schedule', 'the weekly run'], ['workflow_dispatch', 'a run by hand']]) { const x = ci({ GITHUB_EVENT_NAME: ev }); t(`${why}: every job, also when every sweep passed on this commit`, x.due === EVERY && x.why[GF] === why); }
  { const sha = words(); github([run(3, sha)], { 3: jobsList() }); const x = ci({ GITHUB_REF: 'refs/tags/v1.2.3' }); t('a tag on a commit where every sweep passed: they don\'t run twice', x.due === '' && /^it passed on this commit, run 3$/.test(x.why[GF]), JSON.stringify(x.why)); }

  // --proof, for a release
  const head = words(), none = { 'ground-fault-sweep': 'skipped', 'capped-cage-allowance': 'skipped', 'sealed-count-proof-goal': 'skipped' };
  github([run(4, head), weekly], { ...FULL, 4: jobsList(none) });
  let r = cli(['--proof', head]);
  t('proof: passed jobs and skipped ones are told apart, by name', r.status === 0 && (r.stdout.match(/^passed /gm) || []).length === SHORT.length + 2 && (r.stdout.match(/^not run /gm) || []).length === 3 && /every job that was due passed$/.test(r.stdout.trim()), r.stdout + r.stderr);
  github([run(4, head), weekly], { ...FULL, 4: jobsList({ ...none, light: 'failure' }) }); r = cli(['--proof', head]);
  t('proof: a short job failed → missing', r.status === 1 && /^MISSING light: its newest result is failure/m.test(r.stdout));
  github([weekly], FULL); r = cli(['--proof', head]);
  t('proof: no run on this commit → its short jobs are missing', r.status === 1 && /^MISSING check: no result on this commit/m.test(r.stdout));
  fs.writeFileSync(hub, JSON.stringify({ down: true })); r = cli(['--proof', head]);
  t('proof: GitHub doesn\'t answer → no proof', r.status === 1 && /can't tell/.test(r.stdout) && !/passed/.test(r.stdout));
  t('proof: no commit named, or a flag in its place → usage', cli(['--proof']).status === 2 && cli(['--proof', '--repo']).status === 2 && cli(['--proof', head, '--repo']).status === 2);

  github([weekly], FULL);
  r = cli(['--due', head, '--repo', g]);
  t('--due: the plan for a commit by name, here with nothing due', r.status === 0 && (r.stdout.match(/^not run /gm) || []).length === 3, r.stdout + r.stderr);
  r = cli(['--due', 'nosuch']);
  { const a = cli([]); t('no arguments: the same plan for the commit that is checked out', a.status === 0 && a.stdout === cli(['--due', 'HEAD']).stdout && (a.stdout.match(/^not run /gm) || []).length === 3, a.stdout + a.stderr); }
  { git('checkout', '-q', '--detach', base); w(`${GD}/scripts/a.mjs`, 'n\n'); commit('code'); const a = cli(['--range', `${base}..HEAD`]), f = cli(['--files', `${GD}/scripts/a.mjs`]); t('--range and --files: the plan from the files alone', a.status === 0 && a.stdout === f.stdout && /^due +ground-fault-sweep:/m.test(a.stdout) && (a.stdout.match(/^not run /gm) || []).length === 2, a.stdout + a.stderr); git('checkout', '-q', head); }
  t('--due: a commit git can\'t read → every sweep, never none', (r.stdout.match(/^due /gm) || []).length === 3, r.stdout + r.stderr);

  // --strip deletes what the plan says a sweep doesn't read, in CI only
  r = cli(['--strip', GF]);
  t('strip: outside CI it deletes nothing', r.status === 2 && fs.existsSync(at(`${GD}/README.md`)), r.stderr);
  t('strip: a short job, or no name → usage', cli(['--strip', 'light'], { GITHUB_ACTIONS: 'true' }).status === 2 && cli(['--strip'], { GITHUB_ACTIONS: 'true' }).status === 2);
  r = cli(['--strip', GF], { GITHUB_ACTIONS: 'true' });
  const left = execFileSync('git', ['-C', g, 'ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter((f) => f && fs.existsSync(at(f)));
  t('strip: nothing is left that the plan says the sweep doesn\'t read, and its code and the tools are', r.status === 0 && left.length > 3 && left.every((f) => reads(GF, f)) && left.includes(`${GD}/scripts/a.mjs`) && left.includes('tools/check.mjs') && !fs.existsSync(at(`${GD}/README.md`)) && !fs.existsSync(at('skills/safe-logs/scripts/a.mjs')), left.join());
  git('checkout', '-q', '-f', head);
  r = cli(['--strip', 'sealed-count-proof-goal'], { GITHUB_ACTIONS: 'true' });
  t('strip: a sweep that uses another skill keeps that one\'s code, not its words', r.status === 0 && fs.existsSync(at('skills/capped-cage/scripts/a.mjs')) && fs.existsSync(at('skills/sealed-count-proof/scripts/a.mjs')) && !fs.existsSync(at('skills/capped-cage/README.md')) && !fs.existsSync(at(`${GD}/scripts/a.mjs`)));
  git('checkout', '-q', '-f', head);

  // the rest of the command line
  github([weekly], FULL);
  w('skills/zzz-new/SKILL.md', 'x\n'); commit('new skill');
  r = cli(['--range', 'HEAD~1..HEAD']);
  t('cli: a new skill folder the plan doesn\'t list stops the plan (exit 1)', r.status === 1 && /doesn't list/.test(r.stdout), r.stdout);
  r = cli(['--range', 'nosuchref..HEAD']);
  t('cli: a range git can\'t read is a usage error that says so (no stack trace)', r.status === 2 && /could not read the range nosuchref\.\.HEAD/.test(r.stderr) && !/at /.test(r.stderr), r.stderr);
  r = cli(['--range', 'HEAD~1...HEAD']);
  t('cli: a three-dot range is a usage error', r.status === 2);
  t('... and in CI every sweep is due then', ci().due === EVERY);
  r = cli(['--verdict'], { NEEDS: JSON.stringify(needs(gf)) });
  t('cli --verdict: passes, and its last line names what was not run', r.status === 0 && /check: passed, every job that was due; not run, so not passed here: capped-cage-allowance, sealed-count-proof-goal$/.test(r.stdout.trim()), r.stdout);
  r = cli(['--verdict'], { NEEDS: JSON.stringify(needs(gf, { 'ground-fault-sweep': 'failure' })) });
  t('cli --verdict: fails with exit 1 and names the job', r.status === 1 && /FAIL ground-fault-sweep: due, failure/.test(r.stdout));
  r = cli(['--verdict'], { NEEDS: '' });
  t('cli --verdict: no NEEDS → fails', r.status === 1);
} finally { fs.rmSync(g, { recursive: true, force: true }); }

console.log(`ci-plan test: ${ok} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
