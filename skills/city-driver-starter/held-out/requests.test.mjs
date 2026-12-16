// Held-out tests: DRV-28 (`focus`, requests, results, `back`, the block clock),
// DRV-29 (`go`), DRV-38 (`sell-now`), and DRV-37's promise about `move-area`.
// City-driver 0.6.0, round 2.
// covers: DRV-28@ec56e5
// covers: DRV-29@705ce3
// covers: DRV-38@ef18b8
// covers: DRV-37@9bfdc7
//
// Written from those lines, the page "Do it now, then back to the plan",
// references/requests.md (file shapes) and references/fake-city.md (the walk
// fields and the test-only variables). No script source was read, and the tests
// were written without running the driver.
//
// What the driver did is read from the calls that reached the fake City, the
// result files and the fake City's bag, not from log.jsonl (its docs name no
// line for a request). Only the block clock uses the log (`block_start`).
// Minutes below 1 and the short waits work only with CITY_STARTER_TEST=1. `--fast`
// makes the minute after "too many requests" and the 3 minutes of a sale on its
// way 0 (fake-city.md), so those tests run with real 5 s ticks.
import fs from 'node:fs';
import path from 'node:path';
import { setup, start, callsOf, events, assert, brief, WRAP, waitFor, sleep, readReleased, writePause } from './lib.mjs';
import { HTML_502, LEASE_GONE } from './reset.test.mjs';
import {
  show, short, sentIn, LOOP, REAL, writeWhole, SOURCES, buyer, cityWorld, PLAN, EVENT_ON, EVENT_OFF, worldOf, drive, end, change, ticks, ms, since,
  gathers, moves, connects, sales, gathered, planGoesOn, type, lastLine, verdict, does, waits, requestIds, resultIds, requestOf, resultOf, newId, fileRequest,
  HACK, GO, resultIs, lasted, between, writeHold, dropHold, letGo, inMs, snapshot, diffOf, seven,
} from './request-helpers.mjs';

export const tests = [];
const t = (ids, name, fn) => tests.push({ ids, name, fn });
const other = (dir, t0, t1, ok) => sentIn(since(dir, t0)).filter((c) => c.t < t1 && !ok(c));

// ---------- DRV-28: a focus, from start to end ----------
t(['DRV-28'], 'focus hacking 0.2 (12 s): the command files the request and sends nothing; it answers done: once the driver has started; the driver gathers only hacking\'s best source for 12 s, writes done, removes the request and goes back to its plan', async () => {
  await drive({}, async (dir) => {
    const r = await does(dir, 'focus hacking 0.2');
    assert(r.out.includes('node_rack'), `the source it picked is not printed: ${short(r.out)}`);
    const id = await waitFor(() => requestIds(dir)[0], 5000, 'the request file in focus/ (the focus should still be running)');
    const q = requestOf(dir, id);
    assert(q.kind === 'focus' && q.id === id && show(q.jobs) === '["node_rack"]' && q.minutes === 0.2 && ms(q.at) >= r.t0 - 1000, `the request file is ${show(q)}`);
    await gathered(dir, 'node_rack', r.t0);
    const res = await resultIs(dir, id, 'done', { started: true, kind: 'focus' });
    between(lasted(res), 11.5, 30, 'the focus lasted');
    assert(ms(res.startedAt) <= r.t1 + 500, `the command said done: ${ms(res.startedAt) - r.t1} ms before the driver started the focus`);
    assert(res.filedAt && Math.abs(ms(res.filedAt) - ms(q.at)) < 1000, `filedAt ${res.filedAt}, the request says ${q.at}`);
    const wrong = other(dir, ms(res.startedAt), ms(res.endedAt), (c) => c.cmd === 'gather' && c.args[1] === 'node_rack');
    assert(wrong.length === 0, `sent during the focus: ${brief(wrong)}`);
    assert(gathers(dir, 'node_rack').length >= 2, 'the focus gathered fewer than 2 times in 12 s');
    await planGoesOn(dir, ms(res.endedAt));
    await ticks(dir, 3);
    assert(gathers(dir, 'node_rack', ms(res.endedAt)).length === 0, 'it still gathers node_rack after the focus');
    assert(connects(dir).length === 1, `connects: ${connects(dir).length}, want 1`);
  });
});
t(['DRV-28', 'DRV-27'], 'the source is picked as in DRV-27: a skill\'s best open one, a source id as typed, and one the driver saw that progression leaves out now; a closed id, a skill with nothing open and an unknown word are refused and nothing is filed', async () => {
  await drive({}, async (dir) => {
    const bag = requestIds(dir).length;
    for (const w of ['sky_orchard', 'smithing', 'juggling']) verdict(await type(dir, `focus ${w} 5`), 'not done');
    assert(requestIds(dir).length === bag && resultIds(dir).length === 0, `a refused focus filed something: ${requestIds(dir)} ${resultIds(dir)}`);
    for (const [line, id] of [['focus farming 0.03', 'roof_tomato'], ['focus rain_wheat 0.03', 'rain_wheat']]) {
      const r = await does(dir, line);
      assert(r.out.includes(id), `"${line}" does not print ${id}: ${short(r.out)}`);
      await gathered(dir, id, r.t0);
      await waitFor(() => requestIds(dir).length === 0, 30000, `the end of "${line}"`);
    }
    const gone = SOURCES.filter((s) => s.sourceId === 'node_rack');
    await change(dir, { world: { sources: SOURCES.filter((s) => s.sourceId !== 'node_rack'), hiddenSources: gone } });
    await ticks(dir, 2);
    const r = await does(dir, 'focus hack 0.05');
    assert(r.out.includes('node_rack'), `node_rack (seen by the driver, not on progression now) was not picked: ${short(r.out)}`);
    await gathered(dir, 'node_rack', r.t0);
  });
});
t(['DRV-28'], 'the minutes: 0, 121, -5, 1.5, ten, Infinity and none are refused and nothing is filed; 1 and 120 are taken (typed without the test switch)', async () => {
  await drive({}, async (dir) => {
    for (const line of ['focus hacking 0', 'focus hacking 121', 'focus hacking -5', 'focus hacking 1.5', 'focus hacking ten', 'focus hacking Infinity', 'focus hacking']) verdict(await type(dir, line, { test: false }), 'not done');
    assert(requestIds(dir).length === 0 && resultIds(dir).length === 0 && gathers(dir, 'node_rack').length === 0, `a refused focus was filed: ${requestIds(dir)} ${resultIds(dir)}`);
    for (const n of [1, 120]) {
      await does(dir, `focus hacking ${n}`, { test: false });
      const id = requestIds(dir).find((x) => requestOf(dir, x)?.kind === 'focus');
      assert(id && requestOf(dir, id).minutes === n, `focus hacking ${n}: the request is ${show(requestOf(dir, id))}`);
      await does(dir, 'back');
      await resultIs(dir, id, 'cancelled', { started: true });
    }
  });
});
t(['DRV-28'], 'a focus works like a block: during it the agent eats when hungry and sells over the sell line', async () => {
  await drive({ config: { food: ['noodles'], sell: { over: 20 } } }, async (dir) => {
    const id = fileRequest(dir, HACK(0.5));
    const g = await gathered(dir, 'node_rack');
    await change(dir, { hunger: { state: 'hungry', value: 70 }, world: { items: { crystal: 9, noodles: 2, log: 40 } } });
    const res = await resultIs(dir, id, 'done', { started: true });
    const during = since(dir, g.t).filter((c) => c.t < ms(res.endedAt));
    assert(during.some((c) => c.cmd === 'eat' && c.code === 0), `it did not eat during the focus: ${brief(sentIn(during))}`);
    assert(sales(dir).some((s) => s.item === 'log' && s.t < ms(res.endedAt)), `it did not sell 40 log over a line of 20 during the focus: ${brief(sentIn(during))}`);
    assert(gathers(dir, 'pine_logs', g.t).every((c) => c.t >= ms(res.endedAt)), 'it gathered the plan\'s source during the focus');
  });
});
t(['DRV-28'], 'a focus on the agent\'s own profession ("mode": "work" in the file): work is sent during it, and the plan gathers again after it', async () => {
  await drive({}, async (dir) => {
    const id = fileRequest(dir, { kind: 'focus', mode: 'work', minutes: 0.15, label: 'work' });
    const res = await resultIs(dir, id, 'done', { started: true });
    const w = callsOf(dir).filter((c) => c.cmd === 'work');
    assert(w.length >= 1 && w.every((c) => c.t >= ms(res.startedAt) - 50 && c.t < ms(res.endedAt)), `work was sent ${w.length} times, in or out of the focus: ${show(w.map((c) => c.t))}, ${show(res)}`);
    await planGoesOn(dir, ms(res.endedAt));
  });
});

// ---------- DRV-28: refusals at the command ----------
t(['DRV-28', 'DRV-29', 'DRV-38'], 'no driver runs (never started here; stopped a moment ago): focus, go and sell-now say not done:, back says done: and that there is nothing to end, and no file changes; with a driver, the same focus starts', async () => {
  const lines = ['focus hacking 5', 'go central 5', 'sell-now'];
  const over = { items: { crystal: 9, log: 30 } };
  const none = async (dir, what) => {
    const before = snapshot(dir);
    for (const line of lines) {
      verdict(await type(dir, line), 'not done');
      const d = diffOf(before, snapshot(dir));
      assert(d.length === 0, `${what}: "${line}" changed ${d.join(', ')}`);
    }
    const b = await does(dir, 'back');
    assert(/nothing/i.test(lastLine(b)), `${what}: back does not say that there is nothing to end: ${short(b.out)}`);
    const d = diffOf(before, snapshot(dir));
    assert(d.length === 0, `${what}: "back" changed ${d.join(', ')}`);
  };
  await none(setup({ w: cityWorld(over), config: PLAN }), 'never started');
  let kept;
  await drive({ over }, async (dir) => {
    kept = dir;
    const r = await does(dir, 'focus hacking 0.03');
    await gathered(dir, 'node_rack', r.t0);
    await waitFor(() => requestIds(dir).length === 0, 30000, 'the end of the focus');
  });
  await none(kept, 'stopped');
});
t(['DRV-28', 'DRV-29', 'DRV-38'], 'five requests wait (an event has the agent): a fifth is filed and its command says done:, that it waits and how to take it back; a sixth focus, go or sell-now is refused; back ends all five (cancelled, never started); then there is room again and the next one starts when the event ends', async () => {
  await drive({ over: { items: { crystal: 9, log: 30 } } }, async (dir) => {
    const ev = await change(dir, EVENT_ON);
    const ids = [HACK(1), GO(1), { kind: 'sell-now' }, HACK(1)].map((q) => fileRequest(dir, q));
    await waits(dir, 'focus farming 1');
    const all = requestIds(dir);
    assert(all.length === 5 && ids.every((i) => all.includes(i)), `with 4 waiting, the fifth was not filed beside them: ${all.join(', ')}`);
    for (const line of ['focus farming 1', 'go central 1', 'sell-now']) verdict(await type(dir, line, { wait: 1 }), 'not done');
    assert(show(requestIds(dir)) === show(all), `with 5 waiting: ${requestIds(dir).join(', ')}, want ${all.join(', ')}`);
    await does(dir, 'back');
    for (const id of all) await resultIs(dir, id, 'cancelled', { started: false });
    await waits(dir, 'focus farming 0.1');
    const id = await waitFor(() => requestIds(dir).find((x) => requestOf(dir, x)?.kind === 'focus'), 3000, 'the focus filed after back');
    const sent = sentIn(since(dir, ev.t));
    assert(sent.length === 0, `sent while the event had the agent: ${brief(sent)}`);
    await change(dir, EVENT_OFF);
    await gathered(dir, 'roof_tomato');
    await resultIs(dir, id, 'done', { started: true });
    assert(gathers(dir, 'node_rack').length === 0 && moves(dir).length === 0, 'a cancelled request ran');
  });
});
t(['DRV-28', 'DRV-29', 'DRV-38', 'DRV-30'], 'a hold or a PAUSE that ends in 11 minutes, and a PAUSE with no end: focus, go and sell-now are refused and nothing is filed; one that ends in 8 minutes: the request is filed and waits, and back, typed during the hold or the PAUSE, ends it', async () => {
  await drive({ over: { items: { crystal: 9, log: 30 } } }, async (dir) => {
    const pause = (untilMs) => { const p = { by: 'bob', at: new Date().toISOString(), ...(untilMs ? { until: inMs(untilMs) } : {}) }; writePause(dir, p); return waitFor(() => { const r = readReleased(dir); return r?.for === p.at && r.released === true; }, 40000, 'RELEASED for the pause'); };
    const hold = (untilMs) => letGo(dir, 'race', writeHold(dir, 'race', untilMs).at);
    const unpause = () => fs.rmSync(path.join(dir, 'PAUSE'), { force: true });
    const sweep = async () => {
      const [id] = requestIds(dir); const t1 = Date.now();
      await does(dir, 'back');
      await resultIs(dir, id, 'cancelled', { started: false });
      await waitFor(() => requestIds(dir).length === 0, 10000, 'focus/ to hold no request after back');
      assert(sentIn(since(dir, t1)).length === 0 && readReleased(dir)?.released === true, `back during a hold or a PAUSE: sent ${brief(sentIn(since(dir, t1)))}, RELEASED ${show(readReleased(dir))}`);
    };
    for (const [what, begin, stop, lines] of [
      ['a hold of 11 minutes', () => hold(11 * 60e3), null, ['focus hacking 5', 'go central 5', 'sell-now']],
      ['a hold of 8 minutes', () => hold(8 * 60e3), () => dropHold(dir, 'race'), null],
      ['a PAUSE of 11 minutes', () => pause(11 * 60e3), null, ['focus hacking 5', 'sell-now']],
      ['a PAUSE with no end', () => pause(0), null, ['focus hacking 5', 'go central 5']],
      ['a PAUSE of 8 minutes', () => pause(8 * 60e3), unpause, null],
    ]) {
      await begin();
      if (lines) for (const line of lines) {
        verdict(await type(dir, line, { wait: 1 }), 'not done');
        assert(requestIds(dir).length === 0, `${what}: "${line}" filed ${requestIds(dir).join(', ')}`);
      } else {
        await waits(dir, 'focus hacking 5');
        assert(requestIds(dir).length === 1, `${what}: ${requestIds(dir).length} requests in focus/, want 1 that waits`);
        assert(gathers(dir, 'node_rack').length === 0, `${what}: the focus started during it`);
        await sweep();
      }
      if (stop) stop();
    }
  });
});
t(['DRV-28', 'DRV-29', 'DRV-38'], 'a running focus or go that ends in 15 minutes: a second focus or go is refused, with the command that ends the first (back), and the first runs on; sell-now is refused during such a go; with 8 minutes to go, the second is filed', async () => {
  await drive({ over: { items: { crystal: 9 } } }, async (dir) => {
    const refused = async (id, lines) => {
      for (const line of lines) {
        const r = verdict(await type(dir, line, { wait: 1 }), 'not done');
        if (line !== 'sell-now') assert(/\bback\b/.test(r.out), `"${line}" does not say how to end the first (back): ${short(r.out)}`);
        assert(show(requestIds(dir)) === show([id]) && !resultOf(dir, id), `"${line}": focus/ holds ${requestIds(dir).join(', ')} (want only ${id}, still running); its result: ${show(resultOf(dir, id))}`);
      }
      await does(dir, 'back');
      await resultIs(dir, id, 'cancelled', { started: true });
    };
    const a = fileRequest(dir, HACK(15)); await gathered(dir, 'node_rack');
    await refused(a, ['focus farming 5', 'go central 5']);
    const b = fileRequest(dir, GO(15)); await waitFor(() => moves(dir)[0], 40000, 'the walk');
    await refused(b, ['focus farming 5', 'go central 5', 'sell-now']);
    const c = fileRequest(dir, HACK(8)); await gathered(dir, 'node_rack', Date.now());
    await waits(dir, 'focus farming 1');
    assert(requestIds(dir).length === 2 && requestIds(dir).includes(c), `with 8 minutes to go, the second focus was not filed: ${requestIds(dir).join(', ')}`);
    assert(gathers(dir, 'roof_tomato').length === 0, 'two focuses ran at once');
  });
});

// ---------- DRV-28: which one starts, and when ----------
t(['DRV-28'], 'nothing starts while an event has the agent; when it ends, the oldest by its filed time starts first, whatever the file names say, and the next one only after it', async () => {
  await drive({}, async (dir) => {
    const ev = await change(dir, EVENT_ON);
    const first = fileRequest(dir, { ...HACK(0.08) }, { id: newId('zzzz').replace(/^2/, '9') });
    await sleep(30);
    const second = fileRequest(dir, { kind: 'focus', jobs: ['roof_tomato'], minutes: 0.08, label: 'farming' });
    assert(requestIds(dir)[0] === second, 'setup: the younger one should sort first by name');
    await ticks(dir, 4);
    const early = sentIn(since(dir, ev.t));
    assert(early.length === 0 && !resultOf(dir, first) && !resultOf(dir, second), `during the event: sent ${brief(early)}`);
    const off = await change(dir, EVENT_OFF);
    const a = await resultIs(dir, first, 'done', { started: true });
    const b = await resultIs(dir, second, 'done', { started: true });
    assert(ms(a.startedAt) >= off.t - 3000, `the first started at ${a.startedAt}, before the event ended (${new Date(off.t).toISOString()})`);
    assert(ms(b.startedAt) >= ms(a.endedAt) - 50, `the second started (${b.startedAt}) before the first ended (${a.endedAt})`);
    assert(gathers(dir, 'node_rack')[0] && gathers(dir, 'roof_tomato')[0] && gathers(dir, 'node_rack')[0].t < gathers(dir, 'roof_tomato')[0].t, 'they did not run in the order they were filed');
  });
});
t(['DRV-28', 'DRV-30'], 'a focus filed during a short hold waits for its end, then starts, and the command then says done:', async () => {
  await drive({}, async (dir) => {
    const h = writeHold(dir, 'race', 9000);
    await letGo(dir, 'race', h.at);
    const t0 = Date.now();
    await does(dir, 'focus hacking 0.05');
    const g = await gathered(dir, 'node_rack', t0);
    assert(g.t >= ms(h.until), `node_rack was gathered ${ms(h.until) - g.t} ms before the hold ended`);
  });
});
t(['DRV-28', 'DRV-29', 'DRV-38'], 'a request that waited its time (here 6 s in place of 10 minutes) never starts: focus, go and sell-now filed during an event end as expired, startedAt null; one filed after it starts', async () => {
  await drive({ over: { items: { crystal: 9, log: 30 } }, env: { CITY_STARTER_REQUEST_SECONDS: '6' } }, async (dir) => {
    await change(dir, EVENT_ON);
    const ids = [HACK(0.1), GO(0.1), { kind: 'sell-now' }].map((q) => fileRequest(dir, q));
    await sleep(8000);
    await change(dir, EVENT_OFF);
    for (const id of ids) await resultIs(dir, id, 'expired', { started: false });
    await ticks(dir, 3);
    assert(gathers(dir, 'node_rack').length === 0 && moves(dir).length === 0 && sales(dir).length === 0, `an expired request ran: ${brief(sentIn(callsOf(dir)).slice(-8))}`);
    const id = fileRequest(dir, HACK(0.05));
    await resultIs(dir, id, 'done', { started: true });
    assert(gathers(dir, 'node_rack').length >= 1, 'the fresh one did not run');
  });
});
t(['DRV-28'], 'requests filed before the driver was started never start (interrupted, startedAt null); one filed after the start does', async () => {
  let ids;
  await drive({
    over: { items: { crystal: 9, log: 30 } },
    before: async (dir) => { ids = [HACK(0.1), GO(0.1), { kind: 'sell-now' }].map((q) => fileRequest(dir, q, { at: inMs(-5000) })); },
  }, async (dir) => {
    for (const id of ids) await resultIs(dir, id, 'interrupted', { started: false });
    await ticks(dir, 3);
    assert(gathers(dir, 'node_rack').length === 0 && moves(dir).length === 0 && sales(dir).length === 0, `a request from before the start ran: ${brief(sentIn(callsOf(dir)))}`);
    await does(dir, 'focus hacking 0.03');
    await gathered(dir, 'node_rack');
  });
});
t(['DRV-28'], 'a focus whose driver was killed (SIGKILL) is not taken up by the next driver: interrupted, and the plan runs', async () => {
  const dir = setup({ w: cityWorld(), config: PLAN });
  const a = start(dir, LOOP, { timeoutMs: 120000 });
  let id;
  try {
    await gathered(dir, 'pine_logs');
    id = fileRequest(dir, HACK(5));
    await gathered(dir, 'node_rack');
  } finally { a.child.kill('SIGKILL'); await a.done; }
  assert(requestIds(dir).includes(id), 'setup: SIGKILL left no request file');
  const t1 = Date.now();
  const b = start(dir, LOOP, { timeoutMs: 120000 });
  try {
    await resultIs(dir, id, 'interrupted');
    await planGoesOn(dir, t1);
    await ticks(dir, 2);
    assert(gathers(dir, 'node_rack', t1).length === 0, 'the new driver went on with the old focus');
  } finally { await end(b); }
});
t(['DRV-28'], 'a request the driver can\'t use is failed and removed: not JSON, a kind that is none, 0 and 500 minutes, a focus with no job, a go to a place that is none; a good one after them runs', async () => {
  await drive({}, async (dir) => {
    const bad = ['{"kind": "focus", ', { kind: 'dance', minutes: 1 }, { kind: 'focus', jobs: ['node_rack'], minutes: 0 }, { kind: 'focus', jobs: ['node_rack'], minutes: 500 }, { kind: 'focus', minutes: 1 }, { kind: 'go', place: 'moon', minutes: 1 }];
    for (const q of bad) { const id = fileRequest(dir, q); await resultIs(dir, id, 'failed').catch((e) => { throw new Error(`${show(q)}: ${e.message}`); }); }
    assert(gathers(dir, 'node_rack').length === 0 && moves(dir).length === 0, 'a bad request ran');
    await resultIs(dir, fileRequest(dir, HACK(0.03)), 'done', { started: true });
  });
});

t(['DRV-28', 'DRV-29'], 'an event that takes the agent during a focus, and during the stay of a go, does not stop the minutes: each is done on time while the event still has the agent, and nothing is sent in it; after it the plan goes on', async () => {
  await drive({ over: { walkReads: 0 } }, async (dir) => {
    for (const [q, going] of [[HACK(0.2), () => gathered(dir, 'node_rack')], [GO(0.2), () => waitFor(() => events(dir, 'arrived')[0], 40000, 'the arrived line (log-format.md)')]]) {
      const id = fileRequest(dir, q);
      await going();
      const ev = await change(dir, EVENT_ON);
      assert(!resultOf(dir, id), `setup: the ${q.kind} was over before the event`);
      const r = await resultIs(dir, id, 'done', { started: true }).catch((e) => { throw new Error(`${q.kind}: ${e.message}`); });
      between(lasted(r), 11.5, 30, `the ${q.kind} lasted`);
      const sent = sentIn(since(dir, ev.end));
      assert(sent.length === 0, `${q.kind}: sent during the event: ${brief(sent)}`);
      const off = await change(dir, EVENT_OFF);
      await planGoesOn(dir, off.t);
    }
  });
});

// ---------- DRV-28: back, a hold, a pause, the driver stops ----------
t(['DRV-28'], 'back ends the running focus and the two that wait (cancelled; the waiting ones never started), and the plan goes on; back with nothing to end says done: and changes nothing', async () => {
  await drive({}, async (dir) => {
    const run = fileRequest(dir, HACK(5));
    await gathered(dir, 'node_rack');
    const wait = [fileRequest(dir, GO(1)), fileRequest(dir, { kind: 'focus', jobs: ['roof_tomato'], minutes: 1, label: 'farming' })];
    await does(dir, 'back');
    const r = await resultIs(dir, run, 'cancelled', { started: true });
    assert(lasted(r) < 60, `cancelled after ${lasted(r)} s`);
    for (const id of wait) await resultIs(dir, id, 'cancelled', { started: false });
    await planGoesOn(dir, ms(r.endedAt));
    const t1 = Date.now();
    await does(dir, 'back');
    await ticks(dir, 3);
    const wrong = other(dir, t1, Infinity, (c) => c.cmd === 'gather' && c.args[1] === 'pine_logs');
    assert(wrong.length === 0 && moves(dir).length === 0 && gathers(dir, 'roof_tomato').length === 0, `after back: ${brief(wrong)}`);
    assert(gathers(dir, 'pine_logs', t1).length >= 1, 'the plan stopped after a back with nothing to end');
  });
});
// A helper that files a `back` (requests.md) while the driver waits for one of its calls: the call named in arm.json,
// after letting `skip` of them pass. backed.json then has the moment, which is before that call reaches the fake City.
function backer(dir) {
  const f = path.join(dir, 'back-helper.mjs');
  fs.writeFileSync(f, `import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
const a = process.argv.slice(2); const d = ${show(dir)}; let arm = null;
try { arm = JSON.parse(fs.readFileSync(d + '/arm.json', 'utf8')); } catch {}
if (arm && a[0] === arm.on) {
  if (arm.skip > 0) fs.writeFileSync(d + '/arm.json', JSON.stringify({ ...arm, skip: arm.skip - 1 }));
  else {
    fs.rmSync(d + '/arm.json');
    const at = new Date().toISOString(); const id = at.replace(/[-:.Z]/g, '') + '-bacc'; const b = d + '/focus/' + id;
    fs.writeFileSync(b + '.tmp', JSON.stringify({ v: 1, id, kind: 'back', at })); fs.renameSync(b + '.tmp', b + '.json');
    fs.writeFileSync(d + '/backed.tmp', JSON.stringify({ t: Date.now() })); fs.renameSync(d + '/backed.tmp', d + '/backed.json');
  }
}
const r = spawnSync(process.execPath, [${show(WRAP)}, ...a], { encoding: 'utf8' });
process.stdout.write(r.stdout || ''); process.stderr.write(r.stderr || ''); process.exitCode = r.status ?? 1;
`);
  return f;
}
const arm = (dir, on, skip = 0) => { fs.rmSync(path.join(dir, 'backed.json'), { force: true }); writeWhole(path.join(dir, 'arm.json'), JSON.stringify({ on, skip })); };
const backed = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'backed.json'), 'utf8')); } catch { return null; } };
const LOGS = { world: { items: { crystal: 9, log: 33 } } };
for (const [ids, what, q, on, isIt, over, fresh] of [
  [['DRV-28'], 'a focus', HACK(5), ['context', 'needs', 'inventory', 'progression'], (c) => c.cmd === 'gather' && c.args[1] === 'node_rack', {}, null],
  [['DRV-28', 'DRV-29'], 'a walk', GO(5), ['areas', 'context'], (c) => c.cmd === 'move-area', {}, null],
  [['DRV-28', 'DRV-38'], 'a sale', { kind: 'sell-now' }, ['context', 'inventory', 'merchants'], (c) => c.cmd === 'trade', { items: { crystal: 9, log: 33 } }, LOGS],
]) {
  t(ids, `a back typed before ${what} was sent stops it, also one typed while the driver makes its last read before it (${on.join(', ')}): nothing of it is sent after the back, the result is cancelled; with no back the same request is sent`, async () => {
    await drive({ over, env: (dir) => ({ MCITY_HELPER: backer(dir) }) }, async (dir) => {
      const empty = () => waitFor(() => requestIds(dir).length === 0, 20000, 'focus/ to hold no request');
      const stopped = [];
      for (const cmd of on) for (const skip of [0, 1]) {
        if (fresh) await change(dir, fresh);
        const t0 = Date.now();
        const id = fileRequest(dir, q);
        arm(dir, cmd, skip);
        const b = await waitFor(() => backed(dir), 12000).catch(() => null);
        if (!b) { fs.rmSync(path.join(dir, 'arm.json'), { force: true }); await does(dir, 'back'); await empty(); continue; } // the driver does not make that read now
        await waitFor(() => resultOf(dir, id), 40000, `focus/${id}.result.json after the back`);
        await ticks(dir, 1);
        const its = since(dir, t0).filter(isIt);
        const late = its.filter((c) => c.t >= b.t);
        assert(late.length === 0, `back was filed during the read "${cmd}" (number ${skip + 1} after the request), and ${late[0]?.t - b.t} ms later the driver sent ${brief(late)}`);
        if (its.length === 0) { await resultIs(dir, id, 'cancelled'); stopped.push(cmd); }
        await empty();
      }
      assert(stopped.length >= 2 && (what !== 'a walk' || stopped.includes('areas')), `setup: back came before ${what} was sent only during: ${stopped.join(', ') || 'no read'}`);
      if (fresh) await change(dir, fresh);
      const t1 = Date.now();
      fileRequest(dir, q);
      await waitFor(() => since(dir, t1).find(isIt), 40000, `${what} with no back`);
    });
  });
}

// ---------- DRV-28: "too many requests" ----------
const TOO_MANY = 'HTTP 429 Too Many Requests';
async function aMinuteOfNothing(dir, cmd) {
  const hit = await waitFor(() => callsOf(dir).find((c) => c.cmd === cmd && c.how === 'fail'), 60000, `the ${cmd} that is answered 429`);
  const next = await waitFor(() => since(dir, hit.t)[0], 130000, `any call after the 429 to ${cmd}`);
  assert(next.t - hit.end >= 60000, `${((next.t - hit.end) / 1000).toFixed(1)} s after "too many requests" to ${hit.args.join(' ')} the driver called ${next.args.join(' ')}, want nothing for 60 s`);
  assert(events(dir, 'rate_limited').some((l) => String(l.read).includes(cmd)), `no rate_limited line that names ${cmd} (log-format.md): ${show(events(dir, 'rate_limited'))}`);
  return hit;
}
const tooMany = (cmd, skip = 0) => ({ fail: { [cmd]: { skip, times: 1, stderr: TOO_MANY } } });
t(['DRV-28'], '"too many requests" to a gather of the plan: nothing reaches the City for a minute, though a focus is filed in it; then the focus starts (real ticks, about 75 s)', async () => {
  await drive({ args: REAL, rules: tooMany('gather') }, async (dir) => {
    await waitFor(() => callsOf(dir).find((c) => c.how === 'fail'), 20000, 'the 429');
    const id = fileRequest(dir, HACK(1));
    const hit = await aMinuteOfNothing(dir, 'gather');
    const g = await gathered(dir, 'node_rack', hit.t);
    const r = resultOf(dir, id);
    assert(!r || r.state === 'done', `the focus filed in that minute: ${show(r)}; it gathered at ${new Date(g.t).toISOString()}`);
  });
});
t(['DRV-28'], '"too many requests" to an eat: nothing reaches the City for a minute, then the driver works on (real ticks, about 75 s)', async () => {
  await drive({ args: REAL, config: { food: ['noodles'] }, over: { items: { crystal: 9, noodles: 3 }, hunger: { state: 'hungry', value: 70 } }, rules: tooMany('eat'), ready: (dir) => callsOf(dir).some((c) => c.cmd === 'eat') }, async (dir) => {
    const hit = await aMinuteOfNothing(dir, 'eat');
    await planGoesOn(dir, hit.t);
  });
});
t(['DRV-28', 'DRV-29'], '"too many requests" to the move-area of a go: nothing reaches the City for a minute, the walk is not sent again, the go is failed (real ticks, about 80 s)', async () => {
  await drive({ args: REAL, rules: tooMany('move-area') }, async (dir) => {
    const id = fileRequest(dir, GO(1));
    const hit = await aMinuteOfNothing(dir, 'move-area');
    const r = await resultIs(dir, id, 'failed', { started: true });
    await planGoesOn(dir, Math.max(hit.t, ms(r.endedAt)));
    assert(moves(dir).length === 1, `${moves(dir).length} move-area, want 1`);
  });
});
t(['DRV-28', 'DRV-38'], '"too many requests" to the first sale of a sell-now with two items: nothing reaches the City for a minute, not the second sale either; the first is named in why, is not in sold and is not sent twice (real ticks, about 80 s)', async () => {
  await drive({ args: REAL, over: { items: { crystal: 9, log: 33, stone: 20 }, merchants: MARKET }, rules: tooMany('trade') }, async (dir) => {
    const id = fileRequest(dir, { kind: 'sell-now' });
    const hit = await aMinuteOfNothing(dir, 'trade');
    const r = await resultIs(dir, id, 'done', { started: true });
    await planGoesOn(dir, Math.max(hit.t, ms(r.endedAt)));
    const first = hit.args[2];
    const s = sales(dir);
    assert(s.filter((x) => x.item === first).length === 1, `${first} was sent again: ${s.map((x) => x.raw).join(' | ')}`);
    assert(!(first in asMap(r.sold)) && new RegExp(`\\b${first}\\b`).test(r.why), `the sale of ${first} was answered 429: ${show(r)}`);
  });
});
t(['DRV-28', 'DRV-30'], '"too many requests" to the connect after a hold: no call for a minute, then the driver takes the agent and works (real ticks, about 85 s)', async () => {
  await drive({ args: REAL, rules: tooMany('connect', 1) }, async (dir) => {
    await does(dir, 'hold race 5');
    await does(dir, 'release race');
    const hit = await aMinuteOfNothing(dir, 'connect');
    await planGoesOn(dir, hit.t);
    assert(connects(dir).length === 3, `${connects(dir).length} connects, want 3: the first, the one answered 429, and one after the minute`);
  });
});
t(['DRV-28', 'DRV-30', 'DRV-04'], 'in the minute after "too many requests" a hold and Ctrl-C still give the agent back: one disconnect, and nothing else but the local lease-status; a hold released in that minute brings no call before the minute is over (real ticks, about 85 s)', async () => {
  const handBack = (dir, hit, what, until = Infinity) => {
    const c = since(dir, hit.t).filter((x) => x.t < until && x.cmd !== 'lease-status');
    assert(c.length === 1 && c[0].cmd === 'disconnect' && c[0].code === 0, `${what}: in the minute after the 429 the driver called ${brief(c) || 'nothing'}, want one disconnect`);
    assert(c[0].t - hit.end < 50000, `setup: ${what}: the hand-back came ${c[0].t - hit.end} ms after the 429, too late to show anything`);
  };
  const limited = (dir) => waitFor(() => callsOf(dir).find((c) => c.how === 'fail'), 30000, 'the 429');
  await drive({ args: REAL, rules: tooMany('gather') }, async (dir, p) => {
    const hit = await limited(dir);
    const r = await end(p);
    handBack(dir, hit, 'Ctrl-C');
    assert(r.code === 0, `Ctrl-C in that minute: exit ${r.code}, want 0`);
  });
  await drive({ args: REAL, rules: tooMany('gather') }, async (dir) => {
    const hit = await limited(dir);
    await does(dir, 'hold race 5', { wait: 40 });
    await does(dir, 'release race');
    const c = await waitFor(() => connects(dir, hit.t)[0], 100000, 'the agent taken again');
    assert(c.t - hit.end >= 60000, `it connected ${((c.t - hit.end) / 1000).toFixed(1)} s after the 429, want 60 s or more`);
    handBack(dir, hit, 'a hold', c.t);
    await planGoesOn(dir, c.t);
  });
});
for (const [what, begin, finish] of [['a hold', 'hold race 5', 'release race'], ['a pause', 'pause 5', 'resume']]) {
  t(['DRV-28', 'DRV-30'], `${what} that begins during a focus ends it (interrupted): the agent is let go, nothing is sent; after it the plan goes on, not the focus`, async () => {
    await drive({}, async (dir) => {
      const id = fileRequest(dir, HACK(5));
      await gathered(dir, 'node_rack');
      const r = await does(dir, begin);
      const res = await resultIs(dir, id, 'interrupted', { started: true });
      await sleep(2500);
      const sent = sentIn(since(dir, r.t1));
      assert(sent.length === 0, `sent during ${what}: ${brief(sent)}`);
      await does(dir, finish);
      await waitFor(() => connects(dir, r.t1).length === 1, 40000, 'the driver to take the agent again');
      await planGoesOn(dir, r.t1);
      await ticks(dir, 2);
      assert(gathers(dir, 'node_rack', Math.max(ms(res.endedAt), r.t1)).length === 0, `the focus went on after ${what}`);
    });
  });
}
t(['DRV-28', 'DRV-29', 'DRV-04'], 'the driver is stopped (SIGINT) during a focus, and during a walk: interrupted, the request removed, one disconnect', async () => {
  for (const [q, over, going] of [[HACK(5), {}, (dir) => gathered(dir, 'node_rack')], [GO(5), { walkNeverArrives: true }, (dir) => waitFor(() => moves(dir)[0], 40000, 'the walk')]]) {
    const dir = setup({ w: cityWorld(over), config: PLAN });
    const p = start(dir, LOOP, { timeoutMs: 120000 });
    let id;
    try { await gathered(dir, 'pine_logs'); id = fileRequest(dir, q); await going(dir); assert(!resultOf(dir, id), `setup: it ended already: ${show(resultOf(dir, id))}`); } finally { await end(p); }
    await resultIs(dir, id, 'interrupted', { started: true, timeoutMs: 2000 });
    const d = callsOf(dir).filter((c) => c.cmd === 'disconnect');
    assert(d.length === 1, `${d.length} disconnects, want 1`);
  }
});

// ---------- DRV-28: the block clock ----------
const TWO = { jobs: [], schedule: [{ name: 'woods', mode: 'gather', jobs: ['pine_logs'], minutes: 1 }, { name: 'stones', mode: 'gather', jobs: ['old_mine'], minutes: 1 }] };
const blocks = (dir) => events(dir, 'block_start').map((l) => ({ name: l.block, t: ms(l.t) }));
// `block` is a label: the block's name in quotes, then what it does in brackets.
async function firstBlock(dir) { const b = await waitFor(() => blocks(dir)[0], 20000, 'block_start'); assert(/\bwoods\b/.test(b.name), `setup: the first block is ${b.name}`); return b.t; }
const stonesAfter = (dir, t0) => waitFor(() => gathers(dir, 'old_mine', t0)[0], 130000, 'the second block\'s gather');
t(['DRV-28'], 'the block clock stands still during a focus: a 1-minute block interrupted by a 30 s focus goes on with what it had left, then the whole plan runs on (about 160 s)', async () => {
  await drive({ config: TWO }, async (dir) => {
    const t0 = await firstBlock(dir);
    await sleep(Math.max(0, t0 + 8000 - Date.now()));
    await does(dir, 'focus hacking 0.5');
    const id = requestIds(dir)[0];
    const f = await resultIs(dir, id, 'done', { started: true });
    const back = await planGoesOn(dir, ms(f.endedAt));
    const s = await stonesAfter(dir, t0);
    assert(back.t < s.t, 'after the focus it did not go back to the block it was in');
    between((s.t - t0) / 1000, 60 + lasted(f) - 3, 60 + lasted(f) + 20, `the second block began after the first one's 60 s and the focus of ${lasted(f).toFixed(1)} s`);
    const again = await waitFor(() => gathers(dir, 'pine_logs', s.t)[0], 100000, 'the first block to come round again');
    between((again.t - s.t) / 1000, 56, 80, 'the second block lasted');
    const wrong = other(dir, s.t, again.t, (c) => c.cmd === 'gather' && c.args[1] === 'old_mine');
    assert(wrong.length === 0, `sent in the second block: ${brief(wrong)}`);
  });
});
t(['DRV-28', 'DRV-30'], 'the block clock does not stop for a hold or a PAUSE: with 12 s of each in a 1-minute block, the next block still begins at 60 s (about 75 s)', async () => {
  await drive({ config: TWO }, async (dir) => {
    const t0 = await firstBlock(dir);
    await letGo(dir, 'race', writeHold(dir, 'race', 12000).at);
    await waitFor(() => connects(dir).length === 2, 40000, 'the agent taken again after the hold');
    const at = new Date().toISOString();
    writePause(dir, { by: 'bob', at, until: inMs(12000) });
    await waitFor(() => readReleased(dir)?.for === at, 30000, 'RELEASED for the pause');
    await waitFor(() => connects(dir).length === 3, 40000, 'the agent taken again after the pause');
    const s = await stonesAfter(dir, t0);
    between((s.t - t0) / 1000, 58, 73, 'the second block began (24 s held in all)');
  });
});
t(['DRV-29', 'DRV-28'], 'the block clock stands still during a go, its walk and its stay (about 90 s)', async () => {
  await drive({ config: TWO, over: { walkReads: 3 } }, async (dir) => {
    const t0 = await firstBlock(dir);
    await sleep(Math.max(0, t0 + 5000 - Date.now()));
    const g = await resultIs(dir, fileRequest(dir, GO(0.35)), 'done', { started: true });
    const s = await stonesAfter(dir, t0);
    between((s.t - t0) / 1000, 60 + lasted(g) - 3, 60 + lasted(g) + 20, `the second block began after the first one's 60 s and the go of ${lasted(g).toFixed(1)} s`);
    assert(gathers(dir, 'pine_logs', ms(g.endedAt))[0]?.t < s.t, 'after the go it did not go back to the block it was in');
  });
});

// ---------- DRV-29: go ----------
const idle = (c) => c.cmd === 'context' && c.code === 0 && /"activeAction":\s*null/.test(c.out);
const at = (spaceId) => (c) => idle(c) && new RegExp(`"spaceId":\\s*"${spaceId}"`).test(c.out);
const arrived = (dir, spaceId, t0) => waitFor(() => since(dir, t0).find(at(spaceId)), 60000, `the agent to stand in ${spaceId}`);
const AWAY = { agent: { position: { spaceId: 'plaza' } } };
t(['DRV-29', 'DRV-37'], 'go central 0.15: the command sends nothing, the driver sends move-area central-plaza once, waits for the walk (6 reads), stays 9 s from the arrival and sends nothing, then done and back to the plan', async () => {
  await drive({ over: { walkReads: 6 } }, async (dir) => {
    const r = await does(dir, 'go central 0.15');
    const m = await waitFor(() => moves(dir)[0], 40000, 'move-area');
    assert(m.args[1] === 'central-plaza', `it sent ${m.args.join(' ')}`);
    const a = await arrived(dir, 'central', m.t);
    const id = requestIds(dir)[0] || resultIds(dir)[0];
    const res = await resultIs(dir, id, 'done', { started: true, kind: 'go' });
    assert(ms(res.startedAt) >= r.t0 - 100, `startedAt ${res.startedAt}`);
    between((ms(res.endedAt) - a.end) / 1000, 7.5, 26, 'it stayed, from the arrival');
    const sent = sentIn(since(dir, m.t)).filter((c) => c.t < ms(res.endedAt));
    assert(sent.length === 0, `sent on the walk or the stay: ${brief(sent)}`);
    await planGoesOn(dir, ms(res.endedAt));
    assert(moves(dir).length === 1, `${moves(dir).length} move-area, want 1`);
  });
});
t(['DRV-29', 'DRV-37'], 'each of the seven places: move-area goes out once, with the id of that place (hacker-house: the inside, hacker-house-interior, not the door); a made-up place is refused', async () => {
  const list = await seven();
  await drive({ over: { walkReads: 0 } }, async (dir) => {
    verdict(await type(dir, 'go moon 1'), 'not done');
    assert(requestIds(dir).length === 0 && moves(dir).length === 0, 'a refused place was filed or walked to');
    for (const p of list) {
      const r = await does(dir, `go ${p.word} 0.02`);
      await waitFor(() => requestIds(dir).length === 0, 30000, `the end of go ${p.word}`);
      const m = moves(dir, r.t0);
      assert(m.length === 1 && m[0].args[1] === p.id, `go ${p.word} (${p.name}): sent ${brief(m) || 'nothing'}, want one move-area ${p.id}`);
    }
    const states = resultIds(dir).map((i) => resultOf(dir, i).state);
    assert(states.length === 7 && states.every((s) => s === 'done'), `results: ${states.join(', ')}`);
  });
});
t(['DRV-29'], 'the minutes of a go: 0, 121, 1.5 and none are refused, 1 and 120 are taken; a place that is closed now, and a failing areas read: refused, nothing filed, no walk', async () => {
  const shut = (await seven()).find((p) => p.word !== 'central');
  await drive({ over: { closedAreas: [shut.id], walkReads: 0 } }, async (dir) => {
    for (const line of ['go central 0', 'go central 121', 'go central 1.5', 'go central', `go ${shut.word} 5`]) verdict(await type(dir, line, { test: false }), 'not done');
    assert(requestIds(dir).length === 0 && moves(dir).length === 0, `a refused go was filed: ${requestIds(dir).join(', ')}`);
    for (const n of [1, 120]) {
      await does(dir, `go central ${n}`, { test: false });
      const id = requestIds(dir).find((x) => requestOf(dir, x)?.kind === 'go');
      assert(id && requestOf(dir, id).minutes === n && requestOf(dir, id).place === 'central', `go central ${n}: the request is ${show(requestOf(dir, id))}`);
      await does(dir, 'back');
      await resultIs(dir, id, 'cancelled', { started: true });
    }
    const n = moves(dir).length;
    await change(dir, { world: { areasFail: true } });
    verdict(await type(dir, 'go central 5', { wait: 1 }), 'not done');
    assert(requestIds(dir).length === 0 && moves(dir).length === n, 'with the areas read failing, go was filed');
  });
});
t(['DRV-29'], 'a place that closes between the command and the walk: the driver reads areas again, so it is failed at once and no move-area is sent; back to the plan', async () => {
  const p = (await seven()).find((x) => x.word !== 'central');
  await drive({}, async (dir) => {
    await change(dir, EVENT_ON);
    await waits(dir, `go ${p.word} 1`);
    const id = requestIds(dir)[0];
    assert(id, `go ${p.word} was not filed while the place was open`);
    await change(dir, { world: { closedAreas: [p.id] } });
    const off = await change(dir, EVENT_OFF);
    const r = await resultIs(dir, id, 'failed', { timeoutMs: 40000 });
    assert(moves(dir).length === 0, `${moves(dir).length} move-area to a closed place`);
    await planGoesOn(dir, Math.max(off.t, ms(r.endedAt)));
  });
});
t(['DRV-29'], 'a walk the City refuses is failed at once, is not sent again, and the plan goes on', async () => {
  await drive({ rules: { reply: { 'move-area': { stdout: { submitted: true, outcome: { status: 'failed', reason: 'path_blocked' } } } } } }, async (dir) => {
    const id = fileRequest(dir, GO(5));
    const m = await waitFor(() => moves(dir)[0], 40000, 'move-area');
    const r = await resultIs(dir, id, 'failed', { started: true, timeoutMs: 40000 });
    between((ms(r.endedAt) - m.end) / 1000, -1, 20, 'from the refusal to the result');
    await planGoesOn(dir, ms(r.endedAt));
    await ticks(dir, 2);
    assert(moves(dir).length === 1, `${moves(dir).length} move-area, want 1`);
  });
});
t(['DRV-29'], 'a walk that never arrives: failed when the walk time is over (here 6 s in place of 10 minutes), not before; move-area is not sent again, and the plan\'s next action replaces the walk that is still under way', async () => {
  await drive({ over: { walkNeverArrives: true }, env: { CITY_STARTER_WALK_SECONDS: '6' } }, async (dir) => {
    const r = await resultIs(dir, fileRequest(dir, GO(1)), 'failed', { started: true });
    between(lasted(r), 5.5, 25, 'the walk was given');
    await planGoesOn(dir, ms(r.endedAt));
    await ticks(dir, 2);
    assert(moves(dir).length === 1, `${moves(dir).length} move-area, want 1`);
  });
});
const NOBODY = { connected: false, lease: null };
t(['DRV-29', 'DRV-12'], 'the City drops the lease at the move-area itself: the driver takes the agent back and sends that walk once more, not a third time, and the go is done', async () => {
  const steps = [{ id: 'gone', cmd: 'move-area', stderr: LEASE_GONE }, { id: 'ls', cmd: 'lease-status', times: null, stdout: NOBODY }];
  await drive({ over: { walkReads: 1 }, rules: { steps } }, async (dir) => {
    const r = await resultIs(dir, fileRequest(dir, GO(0.05)), 'done', { started: true });
    const m = moves(dir);
    assert(m.length === 2 && m[0].code !== 0 && m.every((c) => c.args[1] === 'central-plaza') && connects(dir).length === 2, `move-area: ${brief(m)}; connects: ${connects(dir).length}, want 2 and 2`);
    await planGoesOn(dir, ms(r.endedAt));
  });
});
const FIVE = { id: 'm502', cmd: 'move-area', stderr: HTML_502 };
const looks = (dir, from, to = Infinity) => since(dir, from).filter((c) => c.cmd === 'context' && c.t < to);
t(['DRV-29'], 'a 502 to the move-area is no refusal: when context then shows the agent there, the go is done; the walk is not sent again', async () => {
  const there = { id: 'there', cmd: 'context', after: 'm502', patch: { agent: { position: { spaceId: 'central', x: 71, y: 62 } } } };
  await drive({ rules: { steps: [FIVE, there] } }, async (dir) => {
    const r = await resultIs(dir, fileRequest(dir, GO(0.05)), 'done', { started: true });
    await planGoesOn(dir, ms(r.endedAt));
    assert(moves(dir).length === 1, `${moves(dir).length} move-area after a 502, want 1`);
  });
});
t(['DRV-29'], 'a 502 to the move-area and the agent does not walk: failed after three looks at context, not before and not after the 10 minutes of a walk (the real ones here); the walk is not sent again, and the plan goes on', async () => {
  await drive({ rules: { steps: [FIVE] } }, async (dir) => {
    const id = fileRequest(dir, GO(1));
    const m = await waitFor(() => moves(dir)[0], 40000, 'move-area');
    const r = await resultIs(dir, id, 'failed', { started: true, timeoutMs: 100000 });
    const n = looks(dir, m.t, ms(r.endedAt)).length;
    assert(n >= 3, `failed after ${n} looks at context, want three`);
    await planGoesOn(dir, ms(r.endedAt));
    assert(moves(dir).length === 1, `${moves(dir).length} move-area after a 502, want 1`);
  });
});
// A context answer of this very fake City with other values for some of its fields, at any depth.
function contextWith(dir, over) {
  const j = JSON.parse(callsOf(dir).filter((c) => c.cmd === 'context' && c.code === 0).pop().out);
  let n = 0;
  const walk = (o) => { for (const k of Object.keys(o || {})) if (k in over) { o[k] = over[k]; n++; } else if (o[k] && typeof o[k] === 'object') walk(o[k]); };
  walk(j);
  assert(n >= 1, `setup: context shows none of ${Object.keys(over)}`);
  return j;
}
t(['DRV-29'], 'after a 502 the three looks must be in a row: standing, standing, walking, standing, standing, there: the go is done, not failed, with one move-area', async () => {
  await drive({}, async (dir) => {
    const walking = contextWith(dir, { activeAction: { kind: 'move_to' } });
    const there = { agent: { position: { spaceId: 'central', x: 71, y: 62 } } };
    writeWhole(path.join(dir, 'rules.json'), JSON.stringify({ steps: [FIVE, { id: 'walks', cmd: 'context', after: 'm502', skip: 2, stdout: walking }, { id: 'there', cmd: 'context', after: 'walks', skip: 2, patch: there }] }));
    const id = fileRequest(dir, GO(0.05));
    const r = await resultIs(dir, id, 'done', { started: true });
    const how = looks(dir, moves(dir)[0].t).map((c) => c.how);
    assert(how.includes('step:walks') && how.includes('pass:there'), `setup: the looks were ${how.slice(0, 8).join(', ')}`);
    await planGoesOn(dir, ms(r.endedAt));
    assert(moves(dir).length === 1, `${moves(dir).length} move-area after a 502, want 1`);
  });
});
t(['DRV-29'], 'a walk that ends in another space is no arrival: failed after the walk time (8 s here), then back to the plan', async () => {
  await drive({ over: { walkReads: 1, walkEndsAt: { spaceId: 'elsewhere', x: 71, y: 62 } }, env: { CITY_STARTER_WALK_SECONDS: '8' } }, async (dir) => {
    const id = fileRequest(dir, GO(0.02));
    const m = await waitFor(() => moves(dir)[0], 40000, 'move-area');
    const a = await arrived(dir, 'elsewhere', m.t);
    const r = await resultIs(dir, id, 'failed', { started: true });
    assert(a.end < ms(r.endedAt), 'setup: the walk had not ended before the time was over');
    between(lasted(r), 7.5, 27, 'the walk was given');
    await planGoesOn(dir, ms(r.endedAt));
    assert(moves(dir).length === 1, `${moves(dir).length} move-area, want 1`);
  });
});
const spot = (dx, dy) => ({ ...AWAY, world: { walkEndsAt: { spaceId: 'central', x: 71 + dx, y: 62 + dy } } });
t(['DRV-29'], 'Central Plaza, 25 tiles from the anchor counts as arrived: to the east, to the north, and 25 in both x and y', async () => {
  await drive({ over: { walkReads: 1 }, env: { CITY_STARTER_WALK_SECONDS: '60' } }, async (dir) => {
    for (const [dx, dy] of [[25, 0], [0, -25], [-25, 25]]) {
      await change(dir, spot(dx, dy));
      await resultIs(dir, fileRequest(dir, GO(0.02)), 'done', { started: true, timeoutMs: 90000 }).catch((e) => { throw new Error(`${dx}, ${dy} tiles from the anchor: ${e.message}`); });
    }
    assert(moves(dir).length === 3, `${moves(dir).length} move-area, want 3`);
  });
});
t(['DRV-29'], 'Central Plaza, 26 tiles from the anchor (in x, or in y) is still in central but no arrival: failed', async () => {
  await drive({ over: { walkReads: 1 }, env: { CITY_STARTER_WALK_SECONDS: '8' } }, async (dir) => {
    for (const [dx, dy] of [[26, 0], [0, -26]]) {
      await change(dir, spot(dx, dy));
      const n = moves(dir).length;
      const id = fileRequest(dir, GO(0.02));
      const m = await waitFor(() => moves(dir)[n], 40000, 'move-area');
      const a = await arrived(dir, 'central', m.t);
      const r = await resultIs(dir, id, 'failed', { started: true }).catch((e) => { throw new Error(`${dx}, ${dy} tiles from the anchor: ${e.message}`); });
      assert(a.end < ms(r.endedAt), 'setup: the walk had not ended before the time was over');
    }
  });
});
t(['DRV-29'], 'a place with a space of its own: standing 80 tiles from its anchor (a long house) counts as arrived', async () => {
  const p = (await seven()).find((x) => x.spaceId !== 'central' && x.anchor);
  assert(p, 'setup: the fake City has no place with a space of its own');
  await drive({ over: { walkReads: 1, walkEndsAt: { spaceId: p.spaceId, x: p.anchor.x + 80, y: p.anchor.y + 80 } }, env: { CITY_STARTER_WALK_SECONDS: '30' } }, async (dir) => {
    await resultIs(dir, fileRequest(dir, GO(0.02, p.word)), 'done', { started: true });
    assert(moves(dir).length === 1 && moves(dir)[0].args[1] === p.id, `sent ${brief(moves(dir))}`);
  });
});
t(['DRV-29'], 'hungry during the stay: with food it eats and sends nothing else (40 log over the sell line wait); with no food it sends nothing, though it has crystal; both are done after the stay', async () => {
  const hungry = (items) => ({ hunger: { state: 'hungry', value: 70 }, world: { items } });
  for (const [items, food, after] of [[{ crystal: 9, noodles: 3, log: 40 }, true, (c) => c.cmd === 'trade' && c.args[2] === 'log'], [{ crystal: 9 }, false, (c) => c.cmd === 'trade' && c.args[2] === 'crystal']]) {
    await drive({ config: { food: ['noodles'], sell: { over: 20 } }, over: { walkReads: 1 } }, async (dir) => {
      const id = fileRequest(dir, GO(0.3));
      const m = await waitFor(() => moves(dir)[0], 40000, 'move-area');
      await arrived(dir, 'central', m.t);
      const c = await change(dir, hungry(items));
      assert(!resultOf(dir, id), 'setup: the stay was over before the agent was hungry');
      const r = await resultIs(dir, id, 'done', { started: true });
      const sent = sentIn(since(dir, m.t)).filter((x) => x.t < ms(r.endedAt));
      assert(food ? sent.length >= 1 && sent.every((x) => x.cmd === 'eat') : sent.length === 0, `hungry ${food ? 'with' : 'without'} food, sent during the stay: ${brief(sent) || 'nothing'}`);
      await waitFor(() => since(dir, c.t).find(after), 40000, 'after the stay, the trade the plan wanted all along');
    });
  }
});
t(['DRV-29', 'DRV-28'], 'back during the walk and during the stay: cancelled; after the stay the plan goes on at once', async () => {
  await drive({ over: { walkReads: 1 } }, async (dir) => {
    const a = fileRequest(dir, GO(5));
    const m = await waitFor(() => moves(dir)[0], 40000, 'move-area');
    await arrived(dir, 'central', m.t);
    await does(dir, 'back');
    const r = await resultIs(dir, a, 'cancelled', { started: true });
    await planGoesOn(dir, ms(r.endedAt));
    await change(dir, { ...AWAY, world: { walkNeverArrives: true } });
    const b = fileRequest(dir, GO(5));
    await waitFor(() => moves(dir).length === 2, 40000, 'the second move-area');
    await does(dir, 'back');
    await resultIs(dir, b, 'cancelled', { started: true });
  });
});
t(['DRV-29', 'DRV-30'], 'a hold that begins during the walk, and a pause that begins during the stay: interrupted, the agent let go, nothing sent; after it, taken again, with no second walk', async () => {
  for (const [begin, finish, over] of [['hold race 5', 'release race', { walkNeverArrives: true }], ['pause 5', 'resume', { walkReads: 1 }]]) {
    await drive({ over }, async (dir) => {
      const id = fileRequest(dir, GO(5));
      const m = await waitFor(() => moves(dir)[0], 40000, 'move-area');
      if (begin.startsWith('pause')) await arrived(dir, 'central', m.t);
      const r = await does(dir, begin);
      await resultIs(dir, id, 'interrupted', { started: true });
      await sleep(2000);
      assert(sentIn(since(dir, r.t1)).length === 0, `sent after "${begin}": ${brief(sentIn(since(dir, r.t1)))}`);
      await does(dir, finish);
      await waitFor(() => connects(dir, r.t1).length === 1, 40000, 'the agent taken again');
      await ticks(dir, 2);
      assert(moves(dir).length === 1, `"${begin}": the walk was sent again`);
    });
  }
});
t(['DRV-37', 'DRV-28', 'DRV-38'], 'move-area is sent for a go and for nothing else: a focus, a sell-now, a hold, a pause and back send none (nor craft or deliver-quest); the go after them sends one, central-plaza', async () => {
  await drive({ over: { items: { crystal: 9, log: 30 }, walkReads: 0 } }, async (dir) => {
    await does(dir, 'focus hacking 0.03');
    await gathered(dir, 'node_rack');
    for (const line of ['sell-now', 'hold race 5', 'release race', 'pause 5', 'resume', 'focus farming 5', 'back']) await does(dir, line);
    await ticks(dir, 2);
    const seen = callsOf(dir);
    assert(gathers(dir, 'node_rack').length && sales(dir).length && connects(dir).length >= 2, `setup: not all of them did their work: ${brief(sentIn(seen))}`);
    const bad = sentIn(seen).filter((c) => !['connect', 'disconnect', 'eat', 'trade', 'gather', 'work', 'stop-work'].includes(c.cmd));
    assert(bad.length === 0, `sent with no go asked for: ${brief(bad)}`);
    await does(dir, 'go central 0.02');
    await waitFor(() => requestIds(dir).length === 0, 30000, 'the end of the go');
    assert(moves(dir).length === 1 && moves(dir)[0].args[1] === 'central-plaza', `for the go: ${brief(moves(dir))}`);
  });
});

// ---------- DRV-38: sell-now ----------
const WOOD_LOW = buyer('Wood Low', 'log', 5, 2);    // 0.4 each, listed first
const WOOD_HIGH = buyer('Wood High', 'log', 4, 3);  // 0.75 each
const STONE = buyer('Stone Buyer', 'stone', 10, 6);
const SHELL = buyer('Shell Buyer', 'shell', 7, 1);  // 1 crystal a batch, less after the fee
const FOOD = buyer('Food Buyer', 'noodles', 5, 10);
const MARKET = [{ name: 'Gem Stall', source: 'npc', offer: { acceptsItemId: 'crystal', acceptsQuantity: 2, paysItemId: 'gem', paysQuantity: 1 } }, { name: 'Noodle Cart', source: 'outlet', offer: { acceptsItemId: 'crystal', acceptsQuantity: 3, paysItemId: 'noodles', paysQuantity: 1 } }, WOOD_LOW, WOOD_HIGH, STONE, SHELL, FOOD];
const asMap = (sold) => { const m = {}; for (const s of sold) m[s.item] = (m[s.item] || 0) + s.quantity; return m; };
const same = (a, b) => show(Object.entries(a).sort()) === show(Object.entries(b).sort());
async function sellNow(dir, opts) { const had = new Set(resultIds(dir)); const r = await does(dir, 'sell-now', opts); const id = await waitFor(() => resultIds(dir).find((i) => !had.has(i) && resultOf(dir, i)?.kind === 'sell-now'), 40000, 'a sell-now result'); return { r, id, res: await resultIs(dir, id, 'done', { started: true, kind: 'sell-now' }) }; }
// What was sold, told three ways that must agree: the trades sent, the result's `sold`, and `want`.
function soldIs(dir, res, want, t0 = 0) {
  const s = sales(dir, t0);
  assert(Array.isArray(res.sold), `the result has no list sold: ${show(res)}`);
  const sent = {}; for (const x of s) sent[x.item] = (sent[x.item] || 0) + x.n;
  assert(new Set(s.map((x) => x.item)).size === s.length, `more than one sale of an item: ${s.map((x) => x.raw).join(' | ')}`);
  assert(same(sent, want), `sales sent: ${s.map((x) => x.raw).join(' | ') || 'none'}; want ${show(want)}`);
  assert(same(asMap(res.sold), want), `sold in the result: ${show(res.sold)}, want ${show(want)}`);
}
t(['DRV-38'], 'sell-now sells once each, in whole batches, to the best payer per item: 33 log (32 to the one that pays 0.75, not 0.4) and 20 stone; not crystal, not an item no one buys, not 7 shells for under 1 crystal; the command says what it sold; then the plan goes on and sells no more', async () => {
  await drive({ over: { items: { crystal: 9, log: 33, stone: 20, shell: 7, pearl: 3 }, merchants: MARKET } }, async (dir) => {
    await ticks(dir, 2);
    assert(sales(dir).length === 0, 'setup: the plan itself sells');
    const { r, res } = await sellNow(dir);
    soldIs(dir, res, { log: 32, stone: 20 });
    assert(sales(dir).find((s) => s.item === 'log').to === 'Wood High', `the log went to ${sales(dir).find((s) => s.item === 'log').to}`);
    assert(/\blog\b/.test(r.out) && /\bstone\b/.test(r.out), `the command does not say what it sold: ${short(r.out)}`);
    const it = worldOf(dir).items;
    assert(it.log === 1 && !it.stone && it.shell === 7 && it.pearl === 3, `the bag after it: ${show(it)}`);
    assert(!callsOf(dir).some((c) => c.cmd === 'trade' && c.args[2] === 'crystal'), 'it traded crystal away');
    await planGoesOn(dir, ms(res.endedAt));
    await ticks(dir, 3);
    assert(sales(dir).length === 2, `sales after the round: ${sales(dir).map((s) => s.raw).join(' | ')}`);
  });
});
t(['DRV-38', 'DRV-31', 'DRV-22'], 'what I keep stays: 33 log with a floor of 10 sells 20, an item in keep sells none, 33 noodles with keepFood 20 sells 10; with no sell line, no food at all', async () => {
  const items = { crystal: 9, log: 33, stone: 20, noodles: 33 };
  const base = { keepAtLeast: { log: 10 }, keep: ['stone'], food: ['noodles'] };
  for (const [sell, want] of [[{ over: 1000000, keepFood: 20 }, { log: 20, noodles: 10 }], [undefined, { log: 20 }]]) {
    await drive({ over: { items, merchants: MARKET }, config: { ...base, ...(sell ? { sell } : {}) } }, async (dir) => {
      const { res } = await sellNow(dir);
      soldIs(dir, res, want);
      assert(worldOf(dir).items.stone === 20, `stone is in keep, ${worldOf(dir).items.stone} left of 20`);
    });
  }
});
t(['DRV-38', 'DRV-31'], 'exactly one batch above the floor is sold (33 log, floor 29, batch 4); one item less than a batch above it is not (20 stone, floor 11, batch 10)', async () => {
  await drive({ over: { items: { crystal: 9, log: 33, stone: 20 }, merchants: MARKET }, config: { keepAtLeast: { log: 29, stone: 11 } } }, async (dir) => {
    const { res } = await sellNow(dir);
    soldIs(dir, res, { log: 4 });
  });
});
t(['DRV-38'], 'nothing to sell (only crystal, shells worth under 1 crystal, and log at its floor): done:, sold is empty and why says so, no trade; after the floor is lifted the same command sells', async () => {
  await drive({ over: { items: { crystal: 9, log: 33, shell: 7 }, merchants: MARKET }, config: { keepAtLeast: { log: 33 } } }, async (dir) => {
    const { res } = await sellNow(dir);
    soldIs(dir, res, {});
    await does(dir, 'keep off log');
    soldIs(dir, (await sellNow(dir)).res, { log: 32 });
  });
});
t(['DRV-38', 'DRV-31'], '"sell": "never": sell-now says not done:, files nothing and nothing is sold; after "sell full" the same command sells', async () => {
  await drive({ over: { items: { crystal: 9, log: 33 }, merchants: MARKET }, config: { sell: 'never' } }, async (dir) => {
    verdict(await type(dir, 'sell-now'), 'not done');
    assert(requestIds(dir).length === 0 && resultIds(dir).length === 0, `it filed ${[...requestIds(dir), ...resultIds(dir)].join(', ')}`);
    await ticks(dir, 3);
    assert(sales(dir).length === 0, `sold with "never": ${sales(dir).map((s) => s.raw).join(' | ')}`);
    await does(dir, 'sell full');
    soldIs(dir, (await sellNow(dir)).res, { log: 32 });
  });
});
t(['DRV-38'], 'the best payer per item takes 50 at a time and the agent has 33: that item is not sold, not to the next buyer either; the other item is', async () => {
  await drive({ over: { items: { crystal: 9, log: 33, stone: 20 }, merchants: [buyer('Wood Bulk', 'log', 50, 45), ...MARKET] } }, async (dir) => {
    soldIs(dir, (await sellNow(dir)).res, { stone: 20 });
  });
});
const TWO_ITEMS = { items: { crystal: 9, log: 33, stone: 20 }, merchants: MARKET };
const ALL_SOLD = { log: 32, stone: 20 };
const otherOf = (item) => (item === 'log' ? 'stone' : 'log');
t(['DRV-38'], 'sold lists only what the City confirmed or the bag shows: a sale answered failed is named in why, not in sold, and not sent twice, and the other item is sold; a pending one that the bag shows is in sold', async () => {
  await drive({ over: TWO_ITEMS, rules: { steps: [{ id: 'first', cmd: 'trade', stdout: { submitted: true, outcome: { status: 'failed', reason: 'not_enough_items' } } }] } }, async (dir) => {
    const r = await resultIs(dir, fileRequest(dir, { kind: 'sell-now' }), 'done', { started: true });
    const s = sales(dir);
    const second = otherOf(s[0]?.item);
    assert(s.length === 2 && s[1].item === second, `the first sale failed; sales: ${s.map((x) => x.raw).join(' | ')}; want one for each item`);
    assert(same(asMap(r.sold), { [second]: ALL_SOLD[second] }), `the first sale (${s[0].item}) failed: sold is ${show(r.sold)}, want only ${second}`);
    assert(new RegExp(`\\b${s[0].item}\\b`).test(r.why), `the first sale (${s[0].item}) failed: why does not name it: ${show(r.why)}`);
  });
  await drive({ over: { ...TWO_ITEMS, next: { trade: 'pending' }, pendingDoes: true } }, async (dir) => {
    const r = await resultIs(dir, fileRequest(dir, { kind: 'sell-now' }), 'done', { started: true });
    soldIs(dir, r, ALL_SOLD);
  });
});
t(['DRV-38'], 'a sale that comes back pending while the agent is idle and the bag never shows it: named in why, not in sold, never sent twice; the round ends within the 2 minutes, with or without the other item (about 125 s at most)', async () => {
  await drive({ over: TWO_ITEMS, rules: { steps: [{ id: 'first', cmd: 'trade', stdout: { submitted: true, outcome: { status: 'pending', reason: 'no matching completion or action_failed event within 20000ms' } } }] } }, async (dir) => {
    const r = await resultIs(dir, fileRequest(dir, { kind: 'sell-now' }), 'done', { started: true, timeoutMs: 170000 });
    await ticks(dir, 2);
    const s = sales(dir);
    const second = otherOf(s[0]?.item);
    assert(s.length >= 1 && s.length <= 2 && s.slice(1).every((x) => x.item === second), `sales: ${s.map((x) => x.raw).join(' | ')}; want ${s[0]?.item} once, and at most one of ${second}`);
    assert(same(asMap(r.sold), s.length === 2 ? { [second]: ALL_SOLD[second] } : {}), `the first sale (${s[0].item}) never showed: sold is ${show(r.sold)}, sales: ${s.map((x) => x.raw).join(' | ')}`);
    assert(new RegExp(`\\b${s[0].item}\\b`).test(r.why), `why does not name the first sale (${s[0].item}): ${show(r.why)}`);
    assert(lasted(r) < 140, `the round took ${lasted(r)} s`);
  });
});
// The first sale stays on its way: `activeAction` for as many reads as a test can make (fake-city.md, `pendingReads`).
const ON_ITS_WAY = { ...TWO_ITEMS, next: { trade: 'pending' }, pendingReads: 1000000 };
const firstSale = (dir) => waitFor(() => sales(dir)[0], 60000, 'the first sale');
t(['DRV-38'], 'the next item waits until a sale that is on its way is over: for 20 s nothing is sent; then the bag shows the first sale, and the second one is sent; both are in sold, each sent once (real ticks, about 60 s)', async () => {
  await drive({ args: REAL, over: ON_ITS_WAY }, async (dir) => {
    const id = fileRequest(dir, { kind: 'sell-now' });
    const f = await firstSale(dir);
    await sleep(20000);
    const sent = sentIn(since(dir, f.t));
    assert(sent.length === 0 && !resultOf(dir, id), `while the sale of ${f.item} was on its way: sent ${brief(sent) || 'nothing'}, result ${show(resultOf(dir, id))}`);
    const items = f.item === 'log' ? { crystal: 33, log: 1, stone: 20 } : { crystal: 21, log: 33 };
    const over = Date.now();
    const patch = { agent: { activeAction: null }, world: { items } };
    // The driver may look at the agent or at the bag first; whichever it is, the sale is over then.
    writeWhole(path.join(dir, 'rules.json'), JSON.stringify({ steps: [{ id: 'over-c', cmd: 'context', patch }, { id: 'over-i', cmd: 'inventory', patch }] }));
    const r = await resultIs(dir, id, 'done', { started: true, timeoutMs: 110000 });
    soldIs(dir, r, ALL_SOLD);
    assert(sales(dir)[1].t >= over, 'the second sale went out before the first was over');
  });
});
t(['DRV-38'], 'a sale that stays on its way: the round waits 2 minutes, then ends (done), and the next item is never sent; the sale is named in why, not in sold, and not sent again (real ticks, about 145 s)', async () => {
  await drive({ args: REAL, over: ON_ITS_WAY }, async (dir) => {
    const id = fileRequest(dir, { kind: 'sell-now' });
    const f = await firstSale(dir);
    const r = await resultIs(dir, id, 'done', { started: true, timeoutMs: 170000 });
    between((ms(r.endedAt) - f.t) / 1000, 110, 145, 'from the sale to the end of the round');
    await ticks(dir, 2);
    assert(sales(dir).length === 1, `sales: ${sales(dir).map((x) => x.raw).join(' | ')}; want only the first`);
    assert(Array.isArray(r.sold) && r.sold.length === 0 && new RegExp(`\\b${f.item}\\b`).test(r.why), `the sale of ${f.item} never showed: ${show(r)}`);
  });
});
t(['DRV-38', 'DRV-28'], 'back ends the round before its next sale: a back filed while the first sale is at the City, and one typed while it is on its way: cancelled, the second item is not sent, not later either', async () => {
  const onlyFirst = async (dir, id, f) => {
    const r = await resultIs(dir, id, 'cancelled', { started: true });
    await ticks(dir, 2);
    assert(sales(dir).length === 1, `after back: ${sales(dir).map((x) => x.raw).join(' | ')}; want only the first sale`);
    assert(Object.keys(asMap(r.sold || [])).every((k) => k === f.item), `sold in the result: ${show(r.sold)}, only ${f.item} was sent`);
    return r;
  };
  await drive({ over: TWO_ITEMS, env: (dir) => ({ MCITY_HELPER: backer(dir) }) }, async (dir) => {
    arm(dir, 'trade');
    const id = fileRequest(dir, { kind: 'sell-now' });
    const r = await onlyFirst(dir, id, await firstSale(dir));
    assert(backed(dir), 'setup: no back was filed');
    await planGoesOn(dir, ms(r.endedAt));
  });
  await drive({ args: REAL, over: ON_ITS_WAY }, async (dir) => {
    const id = fileRequest(dir, { kind: 'sell-now' });
    const f = await firstSale(dir);
    await does(dir, 'back');
    await onlyFirst(dir, id, f);
  });
});
t(['DRV-38', 'DRV-30'], 'a hold that begins while a sale is on its way: the agent is let go, the result is interrupted, the second item is not sent, not after the hold either', async () => {
  await drive({ args: REAL, over: ON_ITS_WAY }, async (dir) => {
    const id = fileRequest(dir, { kind: 'sell-now' });
    await firstSale(dir);
    await does(dir, 'hold race 5');
    await resultIs(dir, id, 'interrupted', { started: true });
    const n = connects(dir).length;
    await does(dir, 'release race');
    await waitFor(() => connects(dir).length > n, 40000, 'the agent taken again');
    await ticks(dir, 2);
    assert(sales(dir).length === 1, `sales: ${sales(dir).map((x) => x.raw).join(' | ')}; want only the first`);
  });
});
// One item, and its first sale comes back pending with the agent idle: the bag never shows it, so nobody sees how it ended.
const NEVER_SEEN = { args: REAL, over: { items: { crystal: 9, log: 33 }, merchants: MARKET }, rules: { steps: [{ id: 'first', cmd: 'trade', stdout: { submitted: true, outcome: { status: 'pending', reason: 'no matching completion or action_failed event within 20000ms' } } }] } };
t(['DRV-38', 'DRV-30'], 'a sale whose end nobody has seen: after a hold a new sell-now does not sell that item again (done, sold empty, a why); 3 minutes after the sale the same command sells it (real ticks, about 215 s)', async () => {
  await drive(NEVER_SEEN, async (dir) => {
    const id = fileRequest(dir, { kind: 'sell-now' });
    const f = await firstSale(dir);
    await does(dir, 'hold race 5');
    await waitFor(() => resultOf(dir, id), 10000, 'the result of the first round');
    const n = connects(dir).length;
    await does(dir, 'release race');
    await waitFor(() => connects(dir).length > n, 40000, 'the agent taken again');
    const again = await sellNow(dir);
    soldIs(dir, again.res, {}, f.t);
    await sleep(Math.max(0, f.t + 190000 - Date.now()));
    soldIs(dir, (await sellNow(dir)).res, { log: 32 }, f.t);
  });
});
t(['DRV-38'], 'a sale whose end nobody has seen: the plan does not sell that item again for 3 minutes, though a sell line typed after it asks for it; then it does (real ticks, about 215 s)', async () => {
  await drive(NEVER_SEEN, async (dir) => {
    const id = fileRequest(dir, { kind: 'sell-now' });
    const f = await firstSale(dir);
    await does(dir, 'back');
    await waitFor(() => resultOf(dir, id), 10000, 'the result of the round');
    await does(dir, 'sell 20');
    assert(Date.now() - f.t < 120000, 'setup: the sell line came too late to show anything');
    const t1 = Date.now();
    const s = await waitFor(() => sales(dir, f.t)[0], 235000 - (Date.now() - f.t), 'the plan to sell log after the 3 minutes');
    assert(s.item === 'log' && s.t - f.t >= 178000, `the plan sent ${s.raw} ${((s.t - f.t) / 1000).toFixed(1)} s after the sale nobody saw the end of, want 180 s`);
    assert(gathers(dir, 'pine_logs', t1).some((c) => c.t < s.t), 'setup: the plan did not run in those 3 minutes');
  });
});
t(['DRV-38'], "the plan's own sale answered with a 502 counts as not seen: for 3 minutes log is not sold again, not by the plan and not by a sell-now in that time; the stone is sold meanwhile; then the plan sells the log (real ticks, about 215 s)", async () => {
  await drive({ args: REAL, over: TWO_ITEMS, config: { sell: { over: 20 } }, rules: { fail: { trade: { times: 1, stderr: HTML_502 } } }, ready: (dir) => sales(dir).length >= 1 }, async (dir) => {
    const f = sales(dir)[0];
    assert(f.item === 'log' && callsOf(dir).some((c) => c.cmd === 'trade' && c.how === 'fail'), `setup: the first sale was ${f.raw}, want the plan's sale of log, answered 502`);
    await sleep(Math.max(0, f.t + 30000 - Date.now())); // more than 3 ticks
    const { res } = await sellNow(dir);
    assert(!('log' in asMap(res.sold)), `sell-now says it sold log: ${show(res)}`);
    // The plan may have sold the stone by itself before (strict-mode.md: the sell line is half for 3 ticks after a sale).
    assert(sales(dir, f.t).some((x) => x.item === 'stone'), `the stone, another item, was not sold: ${sales(dir).map((x) => x.raw).join(' | ')}; ${show(res)}`);
    const s = await waitFor(() => sales(dir, f.t).find((x) => x.item === 'log'), 235000 - (Date.now() - f.t), 'the plan to sell log after the 3 minutes');
    assert(s.t - f.t >= 178000, `log was sold again ${((s.t - f.t) / 1000).toFixed(1)} s after the sale that was answered 502, want 180 s`);
  });
});
// A helper that, when the first sale reaches the City, writes new settings into driver.json: between sale 1 and sale 2.
function meddler(dir, edit) {
  const f = path.join(dir, 'meddling-helper.mjs');
  fs.writeFileSync(f, `import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
const a = process.argv.slice(2); const flag = ${show(path.join(dir, 'meddled'))}; const cfg = ${show(path.join(dir, 'driver.json'))};
if (a[0] === 'trade' && !fs.existsSync(flag)) {
  fs.writeFileSync(flag, a[2]);
  const other = a[2] === 'log' ? 'stone' : 'log';
  const c = { ...JSON.parse(fs.readFileSync(cfg, 'utf8')), ...JSON.parse(${show(show(edit))}.replaceAll('OTHER', other)) };
  fs.writeFileSync(cfg + '.tmp', JSON.stringify(c, null, 2)); fs.renameSync(cfg + '.tmp', cfg);
}
const r = spawnSync(process.execPath, [${show(WRAP)}, ...a], { encoding: 'utf8' });
process.stdout.write(r.stdout || ''); process.stderr.write(r.stderr || ''); process.exitCode = r.status ?? 1;
`);
  return f;
}
t(['DRV-38'], 'the settings are read again right before each sale: the second item put in keep, given a floor, or "sell": "never", while the first sale is on its way: the second is not sent, and the result lists only the first', async () => {
  const full = { log: 32, stone: 20 };
  for (const edit of [{ keep: ['OTHER'] }, { keepAtLeast: { OTHER: 1000 } }, { sell: 'never' }]) {
    const dir = setup({ w: cityWorld({ items: { crystal: 9, log: 33, stone: 20 }, merchants: MARKET }), config: PLAN });
    const p = start(dir, LOOP, { timeoutMs: 120000, extraEnv: { MCITY_HELPER: meddler(dir, edit) } });
    try {
      await gathered(dir, 'pine_logs');
      const res = await resultIs(dir, fileRequest(dir, { kind: 'sell-now' }), 'done', { started: true });
      const first = fs.readFileSync(path.join(dir, 'meddled'), 'utf8');
      await ticks(dir, 2);
      soldIs(dir, res, { [first]: full[first] });
    } catch (e) { throw new Error(`${show(edit)} after the first sale: ${e.message}`); } finally { await end(p); }
  }
});
t(['DRV-38'], 'settings changed after the request was filed and before it started count: "keep all log" typed while the request waits, and the log stays, the stone goes', async () => {
  await drive({ over: { items: { crystal: 9, log: 33, stone: 20 }, merchants: MARKET } }, async (dir) => {
    await change(dir, EVENT_ON);
    const id = fileRequest(dir, { kind: 'sell-now' });
    await does(dir, 'keep all log');
    await change(dir, EVENT_OFF);
    soldIs(dir, await resultIs(dir, id, 'done', { started: true }), { stone: 20 });
  });
});
t(['DRV-38', 'DRV-28'], 'sell-now runs during a focus of 15 minutes: it sells, the focus is not ended and goes on after it', async () => {
  await drive({ over: { items: { crystal: 9, log: 33 }, merchants: MARKET } }, async (dir) => {
    const f = fileRequest(dir, HACK(15));
    await gathered(dir, 'node_rack');
    const { res } = await sellNow(dir);
    soldIs(dir, res, { log: 32 });
    assert(!resultOf(dir, f), `the focus ended: ${show(resultOf(dir, f))}`);
    await gathered(dir, 'node_rack', ms(res.endedAt));
    await ticks(dir, 2);
    assert(gathers(dir, 'pine_logs', ms(res.endedAt)).length === 0, 'after the sale it went to the plan, not to the focus');
    await does(dir, 'back');
    await resultIs(dir, f, 'cancelled', { started: true });
  });
});
t(['DRV-38', 'DRV-29'], 'sell-now filed during a short go waits until the go is over, then sells', async () => {
  await drive({ over: { items: { crystal: 9, log: 33 }, merchants: MARKET, walkReads: 1 } }, async (dir) => {
    const g = fileRequest(dir, GO(0.2));
    await waitFor(() => moves(dir)[0], 40000, 'move-area');
    const { res } = await sellNow(dir);
    const go = await resultIs(dir, g, 'done', { started: true });
    soldIs(dir, res, { log: 32 });
    assert(sales(dir)[0].t >= ms(go.endedAt) && ms(res.startedAt) >= ms(go.endedAt) - 50, `it sold at ${new Date(sales(dir)[0].t).toISOString()}, the go ended at ${go.endedAt}`);
  });
});
