// Held-out tests: a job that stays closed to the agent (0.7.0, DRV-54): a focus ends, a block of the plan gives way.
//
// Written from README DRV-54, with DRV-20, DRV-28 and DRV-42 where they meet, references/requests.md and
// references/fake-city.md. No script source was read. CITY_STARTER_CLOSED_SECONDS takes the place of the 5 minutes; the 3
// minutes without a look have no test clock on any page and are real here. A spot closes and opens in the world of the
// fake City (`failureReason`), at one of the driver's own `context` calls, just before it reads `progression`. The blocks
// have parts of a minute, and the first one is far longer than any test, so only a block that gives way ends it.
// covers: DRV-54@ce5cf0
import fs from 'node:fs';
import path from 'node:path';
import { assert, waitFor, sleep, logOf, events } from './lib.mjs';
import { show, short, change, SOURCES, gathers, gathered, since, sentIn, fileRequest, HACK, requestOf, resultOf, resultIs, lasted, ms, between, writeHold, dropHold, letGo, writeWhole, connects } from './request-helpers.mjs';
import { folder, live, PLANKS, crafts } from './spend-helpers.mjs';

export const tests = [];
const t = (name, fn) => tests.push({ ids: ['DRV-54'], name, fn });

const WHY = 'spot_overgrown'; const NAMES_WHY = /spot[ _-]overgrown/i;
const closed = (ids, why = WHY) => SOURCES.map((s) => ([].concat(ids).includes(s.sourceId) ? { ...s, failureReason: why } : s));
// Closes just these (every other one is as in SOURCES). Returns the moment.
const close = async (dir, ids, why) => (await change(dir, { world: { sources: closed(ids, why) } })).t;
const secs = (n) => ({ CITY_STARTER_CLOSED_SECONDS: String(n) });
const A = { name: 'woods', mode: 'gather', jobs: ['pine_logs'], minutes: 60 }; const B = { name: 'stones', mode: 'gather', jobs: ['old_mine'], minutes: 0.5 };
const plan = (...schedule) => ({ jobs: [], schedule });
const blocks = (dir, t0 = 0) => events(dir, 'block_start').map((l) => ({ name: String(l.block), t: ms(l.t) })).filter((b) => b.t > t0);
const nextBlock = (dir, name, t0, ms1 = 60000) => waitFor(() => blocks(dir, t0).find((b) => b.name.includes(name)), ms1, `the block ${name} to begin`);
const started = (dir, id) => waitFor(() => events(dir, 'request_start').some((l) => l.id === id), 40000, 'the focus to start');
const side = async (list, fn) => { const bad = []; await Promise.all(list.map(async (x) => { try { await fn(x); } catch (e) { bad.push(`[${x}] ${e?.message || e}`); } })); assert(bad.length === 0, `${bad.length} of ${list.length}:\n       ${bad.join('\n       ')}`); };

// ---------- a focus ----------
t('the spot of a focus closes, or was closed when the focus began: after 12 s in a row (CITY_STARTER_CLOSED_SECONDS), not before, it ends as failed, its result names the City\'s reason, and the plan goes on; nothing is sent for it while it is closed', () => side(['closes', 'closed before'], async (how) => {
  const dir = folder({ over: how === 'closes' ? {} : { sources: closed('node_rack') } });
  await live(dir, async () => {
    const id = fileRequest(dir, HACK(10)); await started(dir, id); let c = Date.now() - 1000; if (how === 'closes') { await gathered(dir, 'node_rack'); c = await close(dir, 'node_rack'); }
    const r = await resultIs(dir, id, 'failed', { started: true, kind: 'focus' }); assert(NAMES_WHY.test(r.why), `its why does not name the City's reason (${WHY}): ${show(r)}`); between((ms(r.endedAt) - (how === 'closes' ? c : ms(r.startedAt))) / 1000, 11.5, 32, 'it ended, from the closing');
    await gathered(dir, 'pine_logs', ms(r.endedAt)); assert(gathers(dir, 'node_rack', c + 1500).length === 0, 'it sent a gather for the closed spot');
  }, { env: secs(12) });
}));
t('it opens again just before the 15 s are over and closes again: the time starts anew; opened once more in time, the focus runs to its end as done', () => side(['closes for good', 'opens again'], async (how) => {
  const dir = folder({}); await live(dir, async () => {
    const id = fileRequest(dir, HACK(how === 'opens again' ? 0.8 : 10)); await gathered(dir, 'node_rack'); const c = await close(dir, 'node_rack'); await sleep(Math.max(0, c + 9000 - Date.now()));
    const o = await close(dir, []); assert(o - c < 14000, `setup: it opened ${o - c} ms after it closed, too late`); await gathered(dir, 'node_rack', o); const c2 = await close(dir, 'node_rack');
    if (how === 'opens again') { await sleep(Math.max(0, c2 + 9000 - Date.now())); const o2 = await close(dir, []); assert(o2 - c2 < 14000, 'setup: it opened too late'); await resultIs(dir, id, 'done', { started: true }); return; }
    const r = await resultIs(dir, id, 'failed', { started: true }); between((ms(r.endedAt) - c2) / 1000, 14.5, 36, 'it ended, from the second closing');
  }, { env: secs(15) });
}));
t('a focus on a spot that progression does not list at all is not closed (DRV-20): it gathers there, and ends as done; one that is over before the 5 minutes ends as done too', () => side(['not listed', 'short'], async (how) => {
  const dir = folder({ over: how === 'short' ? { sources: closed('node_rack') } : { sources: SOURCES.filter((s) => s.sourceId !== 'node_rack'), hiddenSources: ['node_rack'] } });
  await live(dir, async () => { const id = fileRequest(dir, HACK(how === 'short' ? 0.2 : 0.4)); await resultIs(dir, id, 'done', { started: true }); if (how !== 'short') assert(gathers(dir, 'node_rack').length >= 2, 'it did not gather there'); }, { env: secs(how === 'short' ? 60 : 8) });
}));
t('the focus that gave up does not cost the plan its time: a block of 40 s goes on with the minutes it had left, and the next one begins after 40 s and the focus (about 70 s)', async () => {
  const dir = folder({ config: plan({ ...A, minutes: 40 / 60 }, B), over: { sources: closed('node_rack') } }); await live(dir, async () => {
    const [b] = blocks(dir); const r = await resultIs(dir, fileRequest(dir, HACK(10)), 'failed', { started: true }); const s = await nextBlock(dir, 'stones', b.t, 100000); between((s.t - b.t) / 1000, 40 + lasted(r) - 3, 40 + lasted(r) + 15, `the second block began, with a focus of ${lasted(r).toFixed(1)} s in the first`);
  }, { env: secs(10) });
});

// ---------- a block of the plan ----------
t('a gather block whose jobs are both closed, one 6 s after the other, gives way 12 s after the second closed; the next block gets its full 30 s; the log says why; when its turn comes again it gives way again, and once it is open it is worked on', async () => {
  const dir = folder({ config: plan({ ...A, jobs: ['pine_logs', 'rain_wheat'] }, B) }); await live(dir, async () => {
    await gathered(dir, 'pine_logs'); const c1 = await close(dir, 'pine_logs'); await gathered(dir, 'rain_wheat', c1); await sleep(6000); const c = await close(dir, ['pine_logs', 'rain_wheat']);
    const s = await nextBlock(dir, 'stones', c1); between((s.t - c) / 1000, 11.5, 32, 'it gave way, from the closing of the second job'); await gathered(dir, 'old_mine', s.t - 1000);
    assert(logOf(dir).some((l) => ms(l.t) >= c && ms(l.t) <= s.t + 3000 && l.event !== 'act' && NAMES_WHY.test(show(l))), `the log does not say why: ${short(show(logOf(dir).filter((l) => ms(l.t) >= c && ms(l.t) <= s.t + 3000).map((l) => ({ ...l, t: undefined })).slice(-8)), 1200)}`);
    const w = await nextBlock(dir, 'woods', s.t); between((w.t - s.t) / 1000, 29, 45, 'the next block lasted'); const s2 = await nextBlock(dir, 'stones', w.t); assert(s2.t - w.t <= 32000, `the second time it gave way after ${(s2.t - w.t) / 1000} s`);
    await close(dir, []); const w2 = await nextBlock(dir, 'woods', s2.t); between((w2.t - s2.t) / 1000, 29, 45, 'the next block lasted, the second time'); await gathered(dir, 'pine_logs', w2.t - 1000); await sleep(16000); assert(blocks(dir, w2.t).length === 0, 'an open block gave way');
  }, { env: secs(12), timeoutMs: 280000 });
});
t('a block with one open job of two does not give way; nor one whose job opens again in time; 25 s with 8 s of CITY_STARTER_CLOSED_SECONDS', async () => {
  const dir = folder({ config: plan({ ...A, jobs: ['pine_logs', 'rain_wheat'] }, B), over: { sources: closed('pine_logs') } });
  await live(dir, async () => { const n = Date.now(); await sleep(25000); assert(blocks(dir).length === 1 && gathers(dir, 'rain_wheat', n).length >= 2 && gathers(dir, 'pine_logs').length === 0, `blocks: ${blocks(dir).map((b) => b.name).join(', ')}; ${gathers(dir, 'rain_wheat', n).length} gathers of the open job`); }, { env: secs(8) });
});
t('it gives way to a block that crafts, and to one of profession work', () => side(['craft', 'work'], async (mode) => {
  const next = mode === 'craft' ? { name: 'bench', mode, recipe: 'saw_planks', minutes: 1 } : { name: 'bench', mode, minutes: 1 };
  const dir = folder({ config: plan(A, next), over: { items: { crystal: 9, log: 40 }, recipes: [PLANKS] } }); await live(dir, async () => { const c = await close(dir, 'pine_logs'); const b = await nextBlock(dir, 'bench', c); assert(b.t - c >= 7500, `after ${b.t - c} ms`); await waitFor(() => (mode === 'craft' ? crafts(dir, c).length : since(dir, c).some((x) => x.cmd === 'work')), 30000, `a ${mode}`); }, { env: secs(8) });
}));
t('every block is closed: each one gives way after its 6 s at the soonest, so the plan does not spin: in 45 s 9 blocks at most and no flood in the log; nothing is sent, the driver goes on, and works as soon as one is open', async () => {
  const dir = folder({ config: plan(A, { ...B, minutes: 60 }) }); await live(dir, async (p) => {
    const c = await close(dir, ['pine_logs', 'old_mine']); const n0 = logOf(dir).length; await sleep(45000); const b = blocks(dir, c); assert(b.length >= 2 && b.length <= 9, `${b.length} blocks in 45 s`); assert(p.child.exitCode === null, 'the driver ended');
    assert(sentIn(since(dir, c + 1500)).every((x) => x.cmd === 'heartbeat'), 'it sent something'); assert(logOf(dir).length - n0 < 500, `${logOf(dir).length - n0} lines in the log`); const o = await close(dir, []); await waitFor(() => gathers(dir, null, o).length, 30000, 'a gather');
  }, { env: secs(6) });
});
t('with no schedule, or one block, it waits as before: 25 s with 6 s of CITY_STARTER_CLOSED_SECONDS: nothing is sent, no new block, the driver goes on; open again it gathers', () => side(['no schedule', 'one block'], async (how) => {
  const dir = folder({ config: how === 'one block' ? plan(A) : {} }); await live(dir, async (p) => {
    const c = await close(dir, 'pine_logs'); await sleep(25000); assert(p.child.exitCode === null && gathers(dir, null, c + 1500).length === 0 && blocks(dir).length === (how === 'one block' ? 1 : 0), `${gathers(dir, null, c + 1500).length} gathers, ${blocks(dir).length} blocks, exit ${p.child.exitCode}`); await gathered(dir, 'pine_logs', await close(dir, []));
  }, { env: secs(6) });
}));

// ---------- in a row, and seen ----------
t('a hold in between: the spot opened while nobody looked, so the block does not give way after it (closed 5 s, a hold of 14 s, 12 s of CITY_STARTER_CLOSED_SECONDS)', async () => {
  const dir = folder({ config: plan(A, B) }); await live(dir, async () => {
    await close(dir, 'pine_logs'); await sleep(4000); const n = connects(dir).length; await letGo(dir, 'race', writeHold(dir, 'race', 600000).at); assert(blocks(dir).length === 1, 'setup: it had given way before the hold'); const w = path.join(dir, 'world.json'); writeWhole(w, JSON.stringify({ ...JSON.parse(fs.readFileSync(w, 'utf8')), sources: SOURCES })); await sleep(14000); dropHold(dir, 'race');
    await waitFor(() => connects(dir).length > n, 40000, 'the agent taken again'); const b = Date.now(); await gathered(dir, 'pine_logs', b); await sleep(5000); assert(blocks(dir).length === 1, `it gave way: ${blocks(dir).map((x) => x.name).join(', ')}`);
  }, { env: secs(12) });
});
t('a restart in the middle: the spot closed 8 s before the stop: the plan goes on in that block and gives way, not before 25 s from the closing and at most 25 s (and slack) after the restart', async () => {
  const dir = folder({ config: plan(A, B) }); const env = secs(25); let c; await live(dir, async () => { c = await close(dir, 'pine_logs'); await sleep(8000); }, { env });
  assert(Date.now() - c < 22000, 'setup: the stop took too long'); await live(dir, async (_, t0) => { const s = await nextBlock(dir, 'stones', t0); assert(s.t - c >= 24500 && s.t - t0 <= 47000, `it gave way ${(s.t - c) / 1000} s after the closing, ${(s.t - t0) / 1000} s after the restart`); }, { env });
});
t('more than 3 minutes without a look (the City refuses progression for 195 s): neither a focus nor a block ends in that time, and after it both need the whole 20 s again (about 4.5 min)', () => side(['focus', 'block'], async (how) => {
  const dir = folder({ config: how === 'block' ? plan(A, B) : {} }); await live(dir, async () => {
    const fails = (fail) => { const f = path.join(dir, 'rules.json'); writeWhole(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), fail })); return Date.now(); }; const over = (id) => (how === 'block' ? blocks(dir).find((b) => b.name.includes('stones'))?.t : resultOf(dir, id) && ms(resultOf(dir, id).endedAt));
    const id = how === 'focus' ? fileRequest(dir, HACK(20)) : null; if (id) await gathered(dir, 'node_rack'); await close(dir, how === 'focus' ? 'node_rack' : 'pine_logs'); await sleep(4000); fails({ progression: { times: null, stderr: '502 Bad Gateway' } }); await sleep(195000);
    assert(!over(id), 'it ended while nobody could see the list'); const b = fails({}); const e = await waitFor(() => over(id), 60000, 'it to end after that'); between((e - b) / 1000, 19.5, 45, 'it ended, from the first look'); if (id) assert(resultOf(dir, id).state === 'failed' && !requestOf(dir, id), show(resultOf(dir, id)));
  }, { env: secs(20) });
}));
