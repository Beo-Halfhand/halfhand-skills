// Held-out tests: DRV-18 (a `pending` action confirmed by the bag), DRV-19 (eat
// and sell during a job; a gather job the driver started), DRV-20 (a job the
// City's `progression` leaves out), DRV-22 (the `sell` rule). City-driver 0.5.0.
// covers: DRV-18@1b581a
// covers: DRV-19@1d121e
// covers: DRV-20@79c173
// covers: DRV-22@07bca6
//
// Written from README DRV-18 to DRV-22, SKILL.md (settings table: `sell`,
// `keep`, `food`; "Since 2026-12-08 and 2026-12-09"; "How the schedule runs"),
// references/the-city.md (the action table, "trade <merchant> <item> <n>",
// "It doesn't send the same action again until the bag shows it or 3 ticks
// pass"), references/log-format.md (`confirmed_by_bag`, `act`, `wait`, `note`)
// and references/fake-city.md (`next`, `pendingDoes`, `alwaysPending`,
// `hiddenSources`, `foodItemIds`). No script source was read.
//
// The fake City runs as a black box through wrap-helper.mjs. Where the docs
// describe the City moving on its own (a gather that shows as a job, an item
// that reaches the bag late), wrap-helper edits the fake City's world file as
// an owner could (`patch`, `gatherSetsJob`). "Every 3 ticks" is counted in
// ticks: each tick starts with one `context` read (the call log shows it), so a
// tick is a `context` call; runs that count ticks use the test-only --fast.
import fs from 'node:fs';
import path from 'node:path';
import { setup, world, run, start, callsOf, logOf, events, assert, brief, ACTIONS, waitFor, sleep } from './lib.mjs';
import { change, ticks } from './request-helpers.mjs';
import { folder, live, trap } from './spend-helpers.mjs';

export const tests = [];
const t = (ids, name, fn, extra = {}) => tests.push({ ids, name, fn, ...extra });

const FAST = (n) => ['--config', 'driver.json', '--ticks', String(n), '--fast'];
const fast = (dir, n) => run(dir, FAST(n), { timeoutMs: 90000 });
const show = (x) => JSON.stringify(x).slice(0, 700);
const worldOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'world.json'), 'utf8'));
const sent = (dir, verb) => callsOf(dir).filter((c) => c.cmd === verb);
const verbs = (dir) => callsOf(dir).filter((c) => ACTIONS.includes(c.cmd)).map((c) => c.args.join(' '));
const ticksBetween = (calls, a, b) => calls.filter((c) => c.cmd === 'context' && c.t > a.end && c.t < b.t).length;
const byHow = (calls, how) => calls.find((c) => c.how === how);
const actVerb = (l) => (Array.isArray(l.act) ? l.act[0] : String(l.act || '').split(' ')[0]);
const PENDING = { submitted: true, outcome: { status: 'pending', reason: 'no matching completion or action_failed event within 20000ms' } };

// Two consecutive sends of the same action at least `n` ticks apart (DRV-18 / DRV-20: "3 ticks").
function assertSpaced(calls, list, n, what) {
  for (let i = 1; i < list.length; i++) {
    const k = ticksBetween(calls, list[i - 1], list[i]);
    assert(k >= n, `${what}: sent again after ${k} tick(s) (${new Date(list[i - 1].t).toISOString()} then ${new Date(list[i].t).toISOString()}), want at least ${n}`);
  }
}

// ---------- DRV-18: pending, then the bag ----------
t(['DRV-18'], 'a gather the City answers pending whose log still arrives (pendingDoes): confirmed_by_bag with the gather, and no gather sent between the pending answer and that line', async () => {
  const dir = setup({ w: world({ next: { gather: 'pending' }, pendingDoes: true }), config: { jobs: ['pine_logs'] } });
  const r = await fast(dir, 6);
  assert(r.code === 0, `exit ${r.code}: ${r.out.slice(0, 300)}`);
  const log = logOf(dir);
  const iP = log.findIndex((l) => l.event === 'act' && actVerb(l) === 'gather' && l.result === 'pending');
  assert(iP >= 0, `setup: no pending gather: ${log.map((l) => l.event + (l.result ? ':' + l.result : '')).join(' ')}`);
  const iB = log.findIndex((l, i) => i > iP && l.event === 'confirmed_by_bag');
  assert(iB > iP, `no confirmed_by_bag after the pending gather whose log arrived: ${show(log.slice(iP, iP + 5))}`);
  assert(actVerb(log[iB]) === 'gather', `confirmed_by_bag.act = ${show(log[iB].act)}, expected the gather`);
  const between = log.slice(iP + 1, iB).filter((l) => l.event === 'act' && actVerb(l) === 'gather');
  assert(between.length === 0, `gather sent again before the bag showed it: ${show(between)}`);
});

t(['DRV-18'], 'a gather that stays pending and never shows in the bag (alwaysPending): no confirmed_by_bag, and the gather is not sent again before 3 ticks pass', async () => {
  const dir = setup({ w: world({ alwaysPending: ['pine_logs'] }), config: { jobs: ['pine_logs'] } });
  const r = await fast(dir, 13);
  assert(r.code === 0, `exit ${r.code}`);
  const calls = callsOf(dir);
  const g = calls.filter((c) => c.cmd === 'gather');
  assert(g.length >= 2, `setup: fewer than 2 gathers in 13 ticks: ${brief(g)}`);
  assertSpaced(calls, g, 3, 'a pending gather');
  assert(events(dir, 'confirmed_by_bag').length === 0, `confirmed_by_bag with nothing in the bag: ${show(events(dir, 'confirmed_by_bag'))}`);
});

t(['DRV-18', 'DRV-22'], 'a sale the City answers pending, the item gone from the bag (pendingDoes): confirmed_by_bag with the trade, not sent again before that', async () => {
  const dir = setup({ w: world({ items: { crystal: 9, log: 140 }, loadAt: 1000, next: { trade: 'pending' }, pendingDoes: true }), config: { jobs: ['pine_logs'], sell: { over: 100 } } });
  const r = await fast(dir, 6);
  assert(r.code === 0, `exit ${r.code}`);
  const log = logOf(dir);
  const iP = log.findIndex((l) => l.event === 'act' && actVerb(l) === 'trade' && l.result === 'pending');
  assert(iP >= 0, `setup: no pending trade: ${log.map((l) => l.event + (l.result ? ':' + l.result : '')).join(' ')}`);
  const iB = log.findIndex((l, i) => i > iP && l.event === 'confirmed_by_bag');
  assert(iB > iP && actVerb(log[iB]) === 'trade', `no confirmed_by_bag for the trade after the log went from the bag: ${show(log.slice(iP, iP + 5))}`);
  const again = log.slice(iP + 1, iB).filter((l) => l.event === 'act' && actVerb(l) === 'trade');
  assert(again.length === 0, `trade sent again before the bag showed it: ${show(again)}`);
});

t(['DRV-18'], 'eating that the City answers pending, the food gone from the bag (pendingDoes): confirmed_by_bag with eat, not sent again before that', async () => {
  const dir = setup({ w: world({ hunger: { state: 'hungry', value: 70 }, items: { crystal: 9, log: 2, noodles: 3 }, next: { eat: 'pending' }, pendingDoes: true }), config: { jobs: ['pine_logs'] } });
  const r = await fast(dir, 6);
  assert(r.code === 0, `exit ${r.code}`);
  const log = logOf(dir);
  const iP = log.findIndex((l) => l.event === 'act' && actVerb(l) === 'eat' && l.result === 'pending');
  assert(iP >= 0, `setup: no pending eat: ${log.map((l) => l.event + (l.result ? ':' + l.result : '')).join(' ')}`);
  const iB = log.findIndex((l, i) => i > iP && l.event === 'confirmed_by_bag');
  assert(iB > iP && actVerb(log[iB]) === 'eat', `no confirmed_by_bag for eat after the noodles went: ${show(log.slice(iP, iP + 5))}`);
  const again = log.slice(iP + 1, iB).filter((l) => l.event === 'act' && actVerb(l) === 'eat');
  assert(again.length === 0, `eat sent again before the bag showed it: ${show(again)}`);
});

t(['DRV-18'], 'a pending gather while the driver buys food: the noodles it just bought do not count as the gather done (no confirmed_by_bag), and the gather waits its 3 ticks', async () => {
  const steps = [
    { id: 'pend', cmd: 'gather', stdout: PENDING },
    { id: 'hungry', cmd: 'needs', after: 'pend', stdout: { hunger: { state: 'hungry', value: 70 } } },
  ];
  const dir = setup({ w: world({ items: { crystal: 9 } }), config: { jobs: ['pine_logs'] }, rules: { steps } });
  const r = await fast(dir, 8);
  assert(r.code === 0, `exit ${r.code}`);
  const calls = callsOf(dir);
  const pend = byHow(calls, 'step:pend');
  assert(pend && byHow(calls, 'step:hungry'), `setup: steps not reached: ${brief(calls.slice(0, 12))}`);
  const buy = calls.find((c) => c.cmd === 'trade' && c.t > pend.t && c.args.includes('crystal'));
  assert(buy, `setup: no food bought while the gather was pending: ${verbs(dir).join(' | ')}`);
  const proved = events(dir, 'confirmed_by_bag').filter((l) => actVerb(l) === 'gather');
  assert(proved.length === 0, `the bought noodles were taken as the gather done: ${show(proved)}`);
  const next = calls.find((c) => c.cmd === 'gather' && c.t > pend.end);
  if (next) assertSpaced(calls, [pend, next], 3, 'the pending gather');
});

t(['DRV-18'], 'a pending gather while crystal arrives in the bag: crystal does not count as the gather done', async () => {
  const steps = [
    { id: 'pend', cmd: 'gather', stdout: PENDING },
    { id: 'gem', cmd: 'context', after: 'pend', patch: { items: { crystal: 50 } } },
  ];
  const dir = setup({ config: { jobs: ['pine_logs'] }, rules: { steps } });
  const r = await fast(dir, 5);
  assert(r.code === 0, `exit ${r.code}`);
  assert(byHow(callsOf(dir), 'pass:gem'), 'setup: the crystal never arrived');
  const proved = events(dir, 'confirmed_by_bag').filter((l) => actVerb(l) === 'gather');
  assert(proved.length === 0, `crystal taken as the gather done: ${show(proved)}`);
});

t(['DRV-18'], 'once a gather of the job has given log, a later pending gather is shown only by log: a pearl arriving proves nothing, log arriving gives confirmed_by_bag', async () => {
  const steps = [
    { id: 'pend', cmd: 'gather', skip: 1, stdout: PENDING },
    { id: 'pearl', cmd: 'context', after: 'pend', patch: { items: { pearl: 1 } } },
    { id: 'logp', cmd: 'context', after: 'pearl', patch: { items: { log: 1 } } },
  ];
  const dir = setup({ config: { jobs: ['pine_logs'] }, rules: { steps } });
  const r = await fast(dir, 6);
  assert(r.code === 0, `exit ${r.code}`);
  const calls = callsOf(dir);
  const pearl = byHow(calls, 'pass:pearl'); const logp = byHow(calls, 'pass:logp');
  assert(pearl && logp, `setup: steps not reached: ${brief(calls.slice(0, 20))}`);
  const first = events(dir, 'inventory_changed')[0];
  assert(first && first.delta && first.delta.log === 1, `setup: the first gather did not give log: ${show(first)}`);
  const bag = events(dir, 'confirmed_by_bag');
  const early = bag.filter((l) => Date.parse(l.t) < logp.t);
  assert(early.length === 0, `confirmed_by_bag when only a pearl arrived (not the job's own item): ${show(early)}`);
  const late = bag.filter((l) => Date.parse(l.t) >= logp.t && actVerb(l) === 'gather');
  assert(late.length >= 1, `no confirmed_by_bag when the job's log arrived: ${show(logOf(dir).slice(-8))}`);
});

// CHANGELOG 0.6.0, "Round 5, second run": one new item is never the proof of two gathers. DRV-18 `1b581a`: before a job's
// own item is known, a new item is proof "only when no other gather went out after it". Here the gather of the new job
// went out after the one it replaced; back at the old job, its new gather is the last one, so its pebble is the proof.
for (const [how, waiting] of [['the new gather is confirmed', ['old_mine']], ['the new gather is pending too', ['old_mine', 'pine_logs']]]) {
  t(['DRV-18'], `a change of job while a gather is pending (${how}): the first item of the new job is not logged as confirmed_by_bag for the gather it replaced, nor taken for what the old job gives: back at the old job, its own item still is the proof`, async () => {
    const dir = folder({ over: { alwaysPending: waiting }, config: { jobs: ['old_mine'] } }); // old_mine gives pebbles, pine_logs twigs
    const file = path.join(dir, 'driver.json');
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
    const proofs = (source) => events(dir, 'confirmed_by_bag').filter((l) => [].concat(l.act).join(' ').includes(source));
    const gathersOf = (source) => sent(dir, 'gather').filter((c) => c.args[1] === source);
    await live(dir, async () => {
      await waitFor(() => gathersOf('pine_logs').length >= 1, 40000, `a gather of the new job (${how})`);
      if (waiting.length === 2) await change(dir, { items: { twig: 1 } });
      await waitFor(() => (worldOf(dir).items.twig || 0) >= 1 && events(dir, 'inventory_changed').some((l) => l.delta?.twig), 40000, 'the first twig in the bag');
      await ticks(dir, 3);
      assert(proofs('old_mine').length === 0, `${how}: the twig was taken as the proof of the replaced gather: ${show(proofs('old_mine'))}`);
      if (waiting.length === 2) assert(proofs('pine_logs').length === 1, `${how}: one twig, and confirmed_by_bag for pine_logs ${proofs('pine_logs').length} times, want 1`);
      const before = gathersOf('old_mine').length;
      fs.writeFileSync(file + '.tmp', JSON.stringify(cfg)); fs.renameSync(file + '.tmp', file);
      await waitFor(() => gathersOf('old_mine').length > before, 40000, 'a gather of the old job again');
      await change(dir, { items: { pebble: 1 } });
      await waitFor(() => proofs('old_mine').length >= 1, 40000, `confirmed_by_bag for old_mine when its own pebble came (${how})`);
    }, { env: trap(dir, 'gather', { write: { file, json: { ...cfg, jobs: ['pine_logs'] } } }) });
  });
}

// ---------- DRV-19: eat and sell during a job ----------
const WORKING = { agent: { id: 'agent-test-1', profession: 'lumberjack', isPerformingJob: true, activeAction: null, activeModule: null } };
function assertNoJobChange(dir, what) {
  const bad = callsOf(dir).filter((c) => c.cmd === 'stop-work' || c.cmd === 'work');
  assert(bad.length === 0, `${what}: sent ${brief(bad)} (DRV-19: never stop-work or work to eat or sell)`);
}
t(['DRV-19'], 'a profession job running (isPerformingJob) and hungry with food in the bag: it eats, and never sends stop-work or work', async () => {
  const dir = setup({ w: world({ ...WORKING, hunger: { state: 'hungry', value: 70 }, items: { crystal: 9, noodles: 2 } }), config: { mode: 'work' } });
  const r = await fast(dir, 5);
  assert(r.code === 0, `exit ${r.code}`);
  assert(sent(dir, 'eat').length >= 1, `did not eat during the job: ${verbs(dir).join(' | ')}`);
  assertNoJobChange(dir, 'eating during a job');
});
t(['DRV-19'], 'a job running, hungry with no food but crystal: it buys food and eats, and never sends stop-work or work', async () => {
  const dir = setup({ w: world({ ...WORKING, hunger: { state: 'hungry', value: 70 }, items: { crystal: 9 } }), config: { mode: 'work' } });
  const r = await fast(dir, 6);
  assert(r.code === 0, `exit ${r.code}`);
  assert(sent(dir, 'trade').some((c) => c.args.includes('crystal')) && sent(dir, 'eat').length >= 1, `did not buy and eat during the job: ${verbs(dir).join(' | ')}`);
  assertNoJobChange(dir, 'buying food during a job');
});
t(['DRV-19', 'DRV-22'], 'a job running and 140 log over a sell line of 100: it sells, and never sends stop-work or work', async () => {
  const dir = setup({ w: world({ ...WORKING, items: { crystal: 9, log: 140 }, loadAt: 1000 }), config: { mode: 'work', sell: { over: 100 } } });
  const r = await fast(dir, 5);
  assert(r.code === 0, `exit ${r.code}`);
  assert(sent(dir, 'trade').some((c) => c.args.includes('log')), `did not sell during the job: ${verbs(dir).join(' | ')}`);
  assertNoJobChange(dir, 'selling during a job');
});
t(['DRV-19'], 'a job running, not hungry, nothing over the line: it waits and sends nothing but connect and disconnect', async () => {
  const dir = setup({ w: world({ ...WORKING, items: { crystal: 9, log: 20 }, loadAt: 1000 }), config: { mode: 'work', sell: { over: 100 } } });
  const r = await fast(dir, 5);
  assert(r.code === 0, `exit ${r.code}`);
  const acts = callsOf(dir).filter((c) => ACTIONS.includes(c.cmd) && c.cmd !== 'connect' && c.cmd !== 'disconnect');
  assert(acts.length === 0, `sent during a job with nothing to do: ${brief(acts)}`);
  assert(events(dir, 'wait').length >= 1, 'no wait line');
});
t(['DRV-19'], 'a schedule\'s gather block does not stop a job that its own gather started (the gather shows as a job): no stop-work', async () => {
  const dir = setup({ config: { schedule: [{ name: 'logs', mode: 'gather', jobs: ['pine_logs'], minutes: 30 }] }, rules: { gatherSetsJob: true } });
  const r = await fast(dir, 10);
  assert(r.code === 0, `exit ${r.code}`);
  const g = sent(dir, 'gather');
  assert(g.length >= 1, `setup: no gather: ${verbs(dir).join(' | ')}`);
  assert(worldOf(dir).agent.isPerformingJob === true || sent(dir, 'stop-work').length > 0, 'setup: the gather did not show as a job');
  const sw = sent(dir, 'stop-work');
  assert(sw.length === 0, `the gather block stopped the job its own gather started: ${verbs(dir).join(' | ')}`);
});
t(['DRV-19'], 'a work block replaces a gather job the driver started: stop-work first, then work (1-minute blocks, real 5 s tick, about 80 s)', async () => {
  const dir = setup({ config: { schedule: [{ name: 'logs', mode: 'gather', jobs: ['pine_logs'], minutes: 1 }, { name: 'craft', mode: 'work', minutes: 1 }] }, rules: { gatherSetsJob: true } });
  const r = await run(dir, ['--config', 'driver.json', '--ticks', '17'], { test: false, timeoutMs: 150000 });
  assert(r.code === 0, `exit ${r.code}: ${r.out.slice(0, 300)}`);
  const bs = events(dir, 'block_start').find((l) => l.mode === 'work' || l.block === 'craft');
  assert(bs, `setup: the work block never started: ${logOf(dir).map((l) => l.event).join(' ')}`);
  const calls = callsOf(dir);
  const g = calls.find((c) => c.cmd === 'gather');
  assert(g && g.t < Date.parse(bs.t), 'setup: no gather in the first block');
  const after = calls.filter((c) => c.t >= Date.parse(bs.t) - 50 && ACTIONS.includes(c.cmd)).map((c) => c.cmd);
  const iS = after.indexOf('stop-work'); const iW = after.indexOf('work');
  assert(iS >= 0, `the work block did not stop the gather job the driver started: ${after.join(' ')}`);
  assert(iW > iS, `no work after the stop-work: ${after.join(' ')}`);
});
function jobsWorld() {
  return world({ sources: [{ sourceId: 'pine_logs', failureReason: null, yields: 'log' }, { sourceId: 'oak_logs', failureReason: null, yields: 'oak_log' }] });
}
async function editWhileJob(newJobs) {
  const dir = setup({ w: jobsWorld(), config: { jobs: ['pine_logs'] }, rules: { gatherSetsJob: true } });
  const p = start(dir, ['--config', 'driver.json', '--ticks', '8'], { test: false, timeoutMs: 90000 });
  await waitFor(() => sent(dir, 'gather').length >= 1 && events(dir, 'wait').length >= 1, 30000, 'a gather and then a wait while its job runs');
  const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'driver.json'), 'utf8'));
  fs.writeFileSync(path.join(dir, 'driver.json'), JSON.stringify({ ...cfg, jobs: newJobs }, null, 2));
  const editAt = Date.now();
  const r = await p.done;
  return { dir, r, editAt };
}
t(['DRV-19'], 'a changed job list replaces a gather job the driver started: the new first open job is gathered (real 5 s tick, about 40 s)', async () => {
  const { dir, r, editAt } = await editWhileJob(['oak_logs', 'pine_logs']);
  assert(r.code === 0, `exit ${r.code}`);
  assert(events(dir, 'config_changed').some((l) => (l.fields || []).includes('jobs')), 'setup: the edit was not read (no config_changed with jobs)');
  const oak = sent(dir, 'gather').filter((c) => c.t > editAt && c.args.includes('oak_logs'));
  assert(oak.length >= 1, `the new first job was not gathered after the edit: ${verbs(dir).join(' | ')}`);
});
t(['DRV-19'], 'a changed job list whose first open job is the one already running: no stop-work and no new gather (real 5 s tick, about 40 s)', async () => {
  const { dir, r, editAt } = await editWhileJob(['pine_logs', 'oak_logs']);
  assert(r.code === 0, `exit ${r.code}`);
  assert(events(dir, 'config_changed').some((l) => (l.fields || []).includes('jobs')), 'setup: the edit was not read (no config_changed with jobs)');
  const after = callsOf(dir).filter((c) => c.t > editAt && (c.cmd === 'gather' || c.cmd === 'stop-work' || c.cmd === 'work'));
  assert(after.length === 0, `replaced the job that was already running: ${brief(after)}`);
});

// ---------- DRV-20: a job progression does not list ----------
function hiddenWorld(over = {}) {
  return world({
    sources: [
      { sourceId: 'pine_logs', failureReason: null, yields: 'log' },
      { sourceId: 'ore_vein', failureReason: 'level_too_low', yields: 'copper_ore' },
    ],
    // fake-city.md: "sources gather accepts but progression leaves out"; running the fake City shows
    // it takes whole source rows here (a bare id is refused as unknown_source).
    hiddenSources: [{ sourceId: 'secret_dock', failureReason: null, yields: 'carp' }],
    ...over,
  });
}
t(['DRV-20'], 'precondition: the fake City\'s progression leaves the hidden source out (hiddenSources)', async () => {
  const dir = setup({ w: hiddenWorld() });
  const r = await run(dir, ['--config', 'driver.json', 'sources'], { test: true, timeoutMs: 30000 });
  assert(!/secret_dock/.test(r.out), `sources lists secret_dock, so the scenario is not "not listed at all": ${r.out.slice(0, 400)}`);
});
t(['DRV-20'], 'the only job is one progression does not list at all: it sends gather for it, at most once every 3 ticks, and logs the City\'s answer', async () => {
  const dir = setup({ w: hiddenWorld(), config: { jobs: ['secret_dock'] } });
  const r = await fast(dir, 13);
  assert(r.code === 0, `exit ${r.code}`);
  const calls = callsOf(dir);
  const g = calls.filter((c) => c.cmd === 'gather');
  assert(g.length >= 2 && g.every((c) => c.args.includes('secret_dock')), `gathers: ${brief(g)} (DRV-20: not given up, asked again)`);
  assertSpaced(calls, g, 3, 'a job missing from progression');
  const acts = events(dir, 'act').filter((l) => actVerb(l) === 'gather');
  assert(acts.length === g.length && acts.every((l) => typeof l.result === 'string'), `act lines with the City's answer: ${show(acts)}`);
});
t(['DRV-20'], 'an id the City refuses (unknown source, not in progression): still asked at most once every 3 ticks, each answer logged', async () => {
  const dir = setup({ w: hiddenWorld(), config: { jobs: ['no_such_spot'] } });
  const r = await fast(dir, 13);
  assert(r.code === 0, `exit ${r.code}`);
  const calls = callsOf(dir);
  const g = calls.filter((c) => c.cmd === 'gather');
  assert(g.length >= 1, `never asked the City for the job: ${verbs(dir).join(' | ')}`);
  assertSpaced(calls, g, 3, 'an id progression does not list');
  const acts = events(dir, 'act').filter((l) => actVerb(l) === 'gather');
  assert(acts.length === g.length && acts.every((l) => l.result === 'failed' && /unknown/.test(String(l.reason ?? l.error ?? ''))), `the City's answer not logged: ${show(acts)}`);
});
t(['DRV-20'], 'an open listed job before the missing one: only the open one is gathered', async () => {
  const dir = setup({ w: hiddenWorld(), config: { jobs: ['pine_logs', 'secret_dock'] } });
  const r = await fast(dir, 8);
  assert(r.code === 0, `exit ${r.code}`);
  const g = sent(dir, 'gather');
  assert(g.length >= 1 && g.every((c) => c.args.includes('pine_logs')), `gathers: ${brief(g)}`);
});
t(['DRV-20'], 'a job listed as closed (level_too_low) before the missing one: the closed one is skipped (never sent), the missing one is asked for', async () => {
  const dir = setup({ w: hiddenWorld(), config: { jobs: ['ore_vein', 'secret_dock'] } });
  const r = await fast(dir, 8);
  assert(r.code === 0, `exit ${r.code}`);
  const g = sent(dir, 'gather');
  assert(!g.some((c) => c.args.includes('ore_vein')), `sent gather for the closed job: ${brief(g)}`);
  assert(g.some((c) => c.args.includes('secret_dock')), `never asked for the missing job: ${brief(g)}`);
});
t(['DRV-20'], 'a job listed as closed is skipped: alone it is never sent; before an open one, the open one is gathered', async () => {
  const a = setup({ w: hiddenWorld(), config: { jobs: ['ore_vein'] } });
  const ra = await fast(a, 8);
  assert(ra.code === 0, `exit ${ra.code}`);
  assert(sent(a, 'gather').length === 0, `sent gather for a closed job: ${brief(sent(a, 'gather'))}`);
  const b = setup({ w: hiddenWorld(), config: { jobs: ['ore_vein', 'pine_logs'] } });
  const rb = await fast(b, 6);
  assert(rb.code === 0, `exit ${rb.code}`);
  const g = sent(b, 'gather');
  assert(g.length >= 1 && g.every((c) => c.args.includes('pine_logs')), `gathers: ${brief(g)}`);
});

// ---------- DRV-22: the sell rule ----------
const buyer = (name, item, n, pays, pi = 'crystal') => ({ name, source: 'npc', offer: { acceptsItemId: item, acceptsQuantity: n, paysItemId: pi, paysQuantity: pays } });
const CART = { name: 'Noodle Cart', source: 'outlet', offer: { acceptsItemId: 'crystal', acceptsQuantity: 3, paysItemId: 'noodles', paysQuantity: 1 } };
const trades = (dir) => sent(dir, 'trade').map((c) => ({ merchant: c.args[1], item: c.args[2], n: Number(c.args[3]), raw: c.args.join(' ') }));
const sold = (dir, item) => trades(dir).filter((x) => x.item === item);

t(['DRV-22'], 'over 100: 130 carp go to the buyer that pays the most crystal per item (not the first listed, not the biggest batch), in whole batches', async () => {
  const merchants = [CART, buyer('Fish Buyer Big', 'carp', 10, 6), buyer('Fish Buyer Best', 'carp', 4, 3), buyer('Fish Buyer Small', 'carp', 2, 1)];
  const dir = setup({ w: world({ items: { crystal: 9, carp: 130 }, loadAt: 1000, merchants }), config: { sell: { over: 100 } } });
  const r = await fast(dir, 4);
  assert(r.code === 0, `exit ${r.code}`);
  const s = sold(dir, 'carp');
  assert(s.length >= 1, `no carp sold: ${verbs(dir).join(' | ')}`);
  assert(s.every((x) => x.merchant === 'Fish Buyer Best'), `sold to ${s.map((x) => x.merchant).join(', ')}, expected Fish Buyer Best (0.75 crystal an item, against 0.6 and 0.5)`);
  assert(s.every((x) => x.n > 0 && x.n % 4 === 0), `not whole batches of 4: ${s.map((x) => x.raw).join(' | ')}`);
});
t(['DRV-22'], 'never crystal: 500 crystal over a line of 100, and a merchant who takes crystal for gems: nothing is sold', async () => {
  const merchants = [CART, buyer('Gem Stall', 'crystal', 10, 1, 'gem')];
  const dir = setup({ w: world({ items: { crystal: 500, log: 2 }, loadAt: 1000, merchants }), config: { sell: { over: 100 } } });
  const r = await fast(dir, 5);
  assert(r.code === 0, `exit ${r.code}`);
  assert(trades(dir).length === 0, `traded: ${trades(dir).map((x) => x.raw).join(' | ')}`);
});
t(['DRV-22'], 'never an item in keep: 300 carp in keep stay, 150 eel over the line are sold', async () => {
  const merchants = [CART, buyer('Fish Buyer', 'carp', 10, 5), buyer('Eel Buyer', 'eel', 10, 5)];
  const dir = setup({ w: world({ items: { crystal: 9, carp: 300, eel: 150 }, loadAt: 1000, merchants }), config: { keep: ['carp'], sell: { over: 100 } } });
  const r = await fast(dir, 6);
  assert(r.code === 0, `exit ${r.code}`);
  assert(sold(dir, 'carp').length === 0, `sold a kept item: ${trades(dir).map((x) => x.raw).join(' | ')}`);
  assert(sold(dir, 'eel').length >= 1, `the eel over the line was not sold: ${verbs(dir).join(' | ')}`);
  assert(worldOf(dir).items.carp === 300, `carp now ${worldOf(dir).items.carp}`);
});
const FOOD_BUYERS = [CART, buyer('Food Buyer', 'noodles', 1, 2), buyer('Bread Buyer', 'bread', 1, 2)];
const foodLeft = (dir, ids) => ids.reduce((n, id) => n + (worldOf(dir).items[id] || 0), 0);
t(['DRV-22'], 'food on the owner\'s food list is never sold below keepFood (20 by default): 30 noodles, a line of 5', async () => {
  const dir = setup({ w: world({ items: { crystal: 9, noodles: 30 }, loadAt: 1000, merchants: FOOD_BUYERS }), config: { food: ['noodles'], sell: { over: 5 } } });
  const r = await fast(dir, 8);
  assert(r.code === 0, `exit ${r.code}`);
  assert(foodLeft(dir, ['noodles']) >= 20, `noodles left: ${foodLeft(dir, ['noodles'])} (sold ${sold(dir, 'noodles').map((x) => x.n).join('+')}), want at least 20`);
});
t(['DRV-22'], 'keepFood 25 counts food items in all: 15 noodles and 15 bread (the City\'s foodItemIds), a line of 5: at least 25 food left', async () => {
  const dir = setup({ w: world({ items: { crystal: 9, noodles: 15, bread: 15 }, foodItemIds: ['noodles', 'bread'], loadAt: 1000, merchants: FOOD_BUYERS }), config: { sell: { over: 5, keepFood: 25 } } });
  const r = await fast(dir, 8);
  assert(r.code === 0, `exit ${r.code}`);
  assert(foodLeft(dir, ['noodles', 'bread']) >= 25, `food left: ${foodLeft(dir, ['noodles', 'bread'])} (trades ${trades(dir).map((x) => x.raw).join(' | ')}), want at least 25`);
});
t(['DRV-22'], 'with no food list, what the food stalls sell is food: 24 noodles (the outlet sells noodles), a line of 5: at least 20 left', async () => {
  const dir = setup({ w: world({ items: { crystal: 9, noodles: 24 }, loadAt: 1000, merchants: FOOD_BUYERS }), config: { food: [], sell: { over: 5 } } });
  const r = await fast(dir, 8);
  assert(r.code === 0, `exit ${r.code}`);
  assert(foodLeft(dir, ['noodles']) >= 20, `noodles left: ${foodLeft(dir, ['noodles'])}, want at least 20`);
});
t(['DRV-22'], 'never a sale that pays under 1 crystal after the 3 % fee: 101 junk, a buyer paying 1 crystal for 60 (0.97 after the fee): not sold; at 2 crystal (1.94) it is', async () => {
  const mk = (pays) => setup({ w: world({ items: { crystal: 9, junk: 101 }, loadAt: 1000, merchants: [CART, buyer('Junk Buyer', 'junk', 60, pays)] }), config: { sell: { over: 100 } } });
  const a = mk(1);
  const ra = await fast(a, 5);
  assert(ra.code === 0, `exit ${ra.code}`);
  assert(sold(a, 'junk').length === 0, `sold for under 1 crystal after the fee: ${trades(a).map((x) => x.raw).join(' | ')}`);
  const b = mk(2);
  const rb = await fast(b, 5);
  assert(rb.code === 0, `exit ${rb.code}`);
  assert(sold(b, 'junk').length >= 1, `control: a sale paying 1.94 after the fee was not made: ${verbs(b).join(' | ')}`);
});
t(['DRV-22'], 'without sell: 500 carp at load normal are not sold', async () => {
  const dir = setup({ w: world({ items: { crystal: 9, carp: 500 }, loadAt: 1000, merchants: [CART, buyer('Fish Buyer', 'carp', 10, 5)] }) });
  const r = await fast(dir, 5);
  assert(r.code === 0, `exit ${r.code}`);
  assert(trades(dir).length === 0, `sold without sell at load normal: ${trades(dir).map((x) => x.raw).join(' | ')}`);
});
t(['DRV-22'], 'without sell, loaded: it sells, but never food (50 noodles on the food list stay)', async () => {
  const merchants = [CART, buyer('Fish Buyer', 'carp', 10, 5), buyer('Food Buyer', 'noodles', 1, 2)];
  const dir = setup({ w: world({ items: { crystal: 9, carp: 50, noodles: 50 }, loadAt: 10, merchants }), config: { food: ['noodles'] } });
  const r = await fast(dir, 6);
  assert(r.code === 0, `exit ${r.code}`);
  assert(sold(dir, 'carp').length >= 1, `did not sell when loaded: ${verbs(dir).join(' | ')}`);
  assert(sold(dir, 'noodles').length === 0, `sold food without a sell rule: ${trades(dir).map((x) => x.raw).join(' | ')}`);
});
