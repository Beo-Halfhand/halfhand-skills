// Held-out tests: pieces, part 1 (0.7.0): the switch, turns, time, order, what
// ends a turn, what a piece gets, things kept aside, notes, memory, settings.
//
// Written from references/pieces.md and the plug standard ("Page 1" and the
// "Sheet for builders"), before the feature was there. No script source was
// read. The pieces are small texts (piece-helpers.mjs) that write down what they
// see; what went out is read from the calls that reached the fake City.
//
// Times: a test never asks that something is quick. "Nothing goes out after the
// turn" is checked by count: what reached the City is what `do` did not refuse.
// covers: DRV-47@31d0bf
import fs from 'node:fs';
import path from 'node:path';
import { run, callsOf, assert, brief, waitFor, sleep, readReleased, writePause, start } from './lib.mjs';
import { LEASE_GONE } from './reset.test.mjs';
import { show, short, since, sentIn, ticks, change, connects, sales, does, inMs, writeHold, dropHold, letGo, worldOf } from './request-helpers.mjs';
import { delivers, quest, HUNGRY } from './spend-helpers.mjs';
import { panel, on, put, putPiece, pieceDir, setEntry, typed, outs, saw, ended, dids, answers, verdicts, same, turnsOf, turnLines, pieceOf, isState, trippedOf, pieceEvents, byPieces, reached, lines, crystal, bagOf, nothingFrom, goesOn, oneTurn, BUY, FAST, HOLDER, asksOnGo, allAsked } from './piece-helpers.mjs';

export const tests = [];
const t = (n, name, fn) => tests.push({ ids: [`PIECE-TURN-${String(n).padStart(2, '0')}`], name, fn });

const starts = (dir, name, t0 = 0) => outs(dir, name, 'start', t0);
const lastLineOf = async (dir, name, n = 1) => (await turnLines(dir, name, n)).at(-1);
// A turn that goes on until it is over: it talks all the time, and once more after that.
const TALK = "let i = 0; while (!turn.over()) { await act('speak', 'a-2', 'word ' + i++); await rest(200); } say('over', turn.now()); await act('speak', 'a-2', 'too late'); await rest(300); await act('speak', 'a-2', 'much too late');";
const TALKER = { card: { may: ['talk'], spends: [] }, want: { seconds: 600 }, turn: TALK };
const REST = "say('in'); while (!turn.over() && !flag('enough')) await turn.wait(1); say('over', turn.now());";
// What reached the City is what the driver did not refuse, and everything after the turn was refused with `over`.
function shut(dir, name, what) {
  const d = dids(dir, name); const out = reached(dir, 'speak').length; const passed = d.filter((x) => x.r.status !== 'refused').length;
  assert(passed >= 1 && out === passed, `${what}: ${out} reached the City, ${passed} were not refused: ${answers(dir, name).slice(-600)}`);
  const late = d.filter((x) => /late/.test(x.a));
  assert(late.length === 2 && late.every((x) => x.r.status === 'refused' && x.r.code === 'over'), `${what}: after the turn do answered ${late.map((x) => show(x.r)).join(', ')}, want refused, over`);
  assert(!(worldOf(dir).said ?? []).some((s) => /late/.test(s.text)), `${what}: a late word was heard in the City`);
}
const untilOver = (dir, name) => saw(dir, name, 'over', { ms: 90000 });

// ---------- the switch ----------
t(1, 'every piece starts off: a folder that driver.json does not name, one with no step and one with step off are never asked and get no turn; the plan goes on', async () => {
  const dir = panel({ pieces: { unnamed: { entry: null, ask: 'always', calls: [BUY] }, nostep: { bare: {}, ask: 'always', calls: [BUY] }, stepoff: { entry: { step: 'off' }, ask: 'always', calls: [BUY] } } });
  await on(dir, async () => {
    await sleep(5000); await ticks(dir, 3);
    for (const n of ['unnamed', 'nostep', 'stepoff']) assert(outs(dir, n, 'look').length + starts(dir, n).length === 0, `${n} was asked: ${show(outs(dir, n))}`);
    nothingFrom(dir, 'three pieces that are off');
    await goesOn(dir);
  });
});
t(2, 'watch sends nothing: every do answers watch, nothing reaches the City, the bag stays; watch is true for the piece while it looks and in its turn', async () => {
  const dir = await oneTurn({ entry: { step: 'watch' }, piece: { card: { may: ['trade', 'talk', 'move'] }, ask: "say('eyes', { watch: eyes.watch }); if (wrote('asked')) return null; say('asked'); return { v: 1, may: ['trade', 'talk', 'move'], seconds: 60, why: 'x', goodUntil: eyes.now() + 60000 };" } }, [BUY, "'speak', 'a-2', 'hello'", "'move-area', 'forest'"]);
  same(verdicts(dir, 'stocker'), ['watch', 'watch', 'watch'], 'the answers on watch');
  nothingFrom(dir, 'a turn on watch');
  assert(crystal(dir) === 500 && outs(dir, 'stocker', 'start')[0].v.watch === true && outs(dir, 'stocker', 'eyes')[0].v.watch === true, `crystal ${crystal(dir)}, watch ${show(outs(dir, 'stocker', 'start')[0].v)}`);
  const l = turnsOf(dir, 'stocker')[0];
  assert(l.step === 'watch' && l.tried.length === 3 && l.tried.every((x) => x.status === 'watch') && l.tried[0].crystal === 10, `turns.jsonl: ${show(l)}; want step watch, three tries with status watch, the first with crystal 10`);
});
t(3, 'on watch the log says whether a limit would have refused it: code money when it may spend 0, no code when it fits', async () => {
  const dir = panel({ pieces: { poor: { entry: { step: 'watch', crystalPerDay: 0 }, calls: [BUY] }, rich: { entry: { step: 'watch' }, calls: [BUY] } } });
  await on(dir, async () => { await turnLines(dir, 'poor'); await turnLines(dir, 'rich'); });
  const [a, b] = [turnsOf(dir, 'poor')[0].tried[0], turnsOf(dir, 'rich')[0].tried[0]];
  assert(a.status === 'watch' && a.code === 'money' && a.crystal === 10 && b.status === 'watch' && !b.code && b.crystal === 10, `poor ${show(a)}, rich ${show(b)}`);
  nothingFrom(dir, 'two turns on watch');
});
t(4, 'live acts: the trade reaches the City, the bag shows it; the turn has what was asked for (may, about), until within the seconds asked for, its own agent id; then the plan goes on after a fresh look at the City', async () => {
  const dir = panel({ pieces: { stocker: { want: { seconds: 30, about: { plan: [1, 'two'] } }, calls: [BUY] } } });
  await on(dir, async () => {
    const [e] = await ended(dir, 'stocker'); await goesOn(dir, e.t);
    const s = outs(dir, 'stocker', 'start')[0];
    same(verdicts(dir, 'stocker'), ['confirmed'], 'the answer'); same(lines(byPieces(dir)), ['trade Salve Stand crystal 10'], 'what reached the City');
    assert(crystal(dir) === 490 && bagOf(dir).salve === 1, `the bag: ${show(bagOf(dir))}`);
    assert(show(s.v.may) === '["trade"]' && show(s.v.about) === '{"plan":[1,"two"]}' && s.v.watch === false && s.v.me === 'agent-test-1', `the turn: ${show(s.v)}`);
    assert(s.v.until > s.t && s.v.until <= s.t + 30500, `until is ${((s.v.until - s.t) / 1000).toFixed(1)} s after the start, 30 s were asked for`);
    const after = since(dir, e.t); const g = after.findIndex((c) => c.cmd === 'gather');
    assert(after.slice(0, g).some((c) => c.cmd === 'context'), `no look at the City between the turn and the next gather: ${brief(after.slice(0, g + 1))}`);
    assert((await lastLineOf(dir, 'stocker')).how === 'ask', 'how is not ask');
  });
});
t(5, 'wantsTurn that answers null gets no turn; what it is given: the time, its agent, its settings with the shipped ones filled in, left, has, latest, a read, an empty memory', async () => {
  const dir = panel({ pieces: { looker: { entry: { settings: { carry: 5 }, crystalPerDay: 70, minutesPerHour: 10 }, card: { settings: { carry: { default: 3, about: 'how many' }, item: { default: 'salve', about: 'what' } } }, ask: "if (!wrote('second')) say('second'); else if (!wrote('eyes')) { const c = await eyes.read('context'); say('eyes', { dt: Math.abs(eyes.now() - Date.now()), me: eyes.me, settings: eyes.settings, left: await eyes.left(), ok: c.ok, id: c.data && c.data.agent && c.data.agent.id, has: ['agents', 'trade', 'teleport', 'other', 'nobody'].map((x) => eyes.has(x)), latest: await eyes.latest('trade@1'), memory: eyes.memory }); } return null;" }, other: { ask: 'never' } } });
  await on(dir, async () => {
    const e = (await saw(dir, 'looker', 'eyes'))[0].v;
    await saw(dir, 'looker', 'look', { n: 3 });
    assert(starts(dir, 'looker').length === 0, 'it got a turn it did not ask for');
    assert(e.dt < 5000 && e.me === 'agent-test-1' && e.ok === true && e.id === 'agent-test-1', `eyes: ${show(e)}`);
    same(e.settings, { carry: 5, item: 'salve' }, 'settings'); same(e.has, [true, true, false, true, false], 'has(agents, trade, teleport, other, nobody)');
    assert(e.left.crystal === 70 && e.left.seconds > 550 && e.left.seconds <= 600, `left: ${show(e.left)}, want 70 crystal and 600 seconds`);
    assert(e.latest === null && show(e.memory ?? {}) === '{}', `latest ${show(e.latest)}, memory ${show(e.memory)}; want null and empty`);
  });
});
t(6, 'pieces run only in a driver that keeps running: not with --once, and not in a dry run', async () => {
  const dir = panel({ pieces: { stocker: { ask: 'always', calls: [BUY] } } });
  await run(dir, ['--config', 'driver.json', '--once'], { extraEnv: FAST });
  await run(dir, ['--config', 'driver.json', '--dry-run', '--ticks', '8', '--fast'], { extraEnv: FAST });
  assert(callsOf(dir).some((c) => c.cmd === 'context'), 'setup: neither run did anything');
  assert(outs(dir, 'stocker').length === 0, `the piece was run: ${show(outs(dir, 'stocker')[0])}`); nothingFrom(dir, 'a --once and a dry run');
});

// ---------- when it starts ----------
t(7, 'a turn never starts while the agent is in the middle of something (activeAction); it starts when the agent is free', async () => {
  const dir = panel({ pieces: { stocker: { ask: "if (!flag('go') || wrote('asked')) return null; say('asked'); return { v: 1, may: ['trade'], seconds: 30, why: 'x', goodUntil: eyes.now() + 600000 };", calls: [BUY] } }, over: { next: { gather: 'pending' }, pendingReads: 1000000 } });
  await on(dir, async () => {
    await waitFor(() => reached(dir, 'gather').length >= 1, 40000, 'the gather that stays under way');
    await ticks(dir, 2); put(dir, 'go'); await sleep(6000); await ticks(dir, 2);
    assert(starts(dir, 'stocker').length === 0, 'a turn started in the middle of a gather'); nothingFrom(dir, 'in the middle of a gather');
    await change(dir, { agent: { activeAction: null } });
    await ended(dir, 'stocker'); same(verdicts(dir, 'stocker'), ['confirmed'], 'after it');
  });
});
t(8, 'a turn never starts in a live event; one that takes the agent in a turn ends it (ended: event) and nothing goes out for the piece after that', async () => {
  const EVENT = { kind: 'event', locksCommonActions: true };
  const dir = panel({ pieces: { talker: { ...TALKER, ask: 'always', turn: `await act('speak', 'a-2', 'before'); city((w) => { w.agent.activeModule = ${show(EVENT)}; }); ${TALK}` } }, over: { agent: { id: 'agent-test-1', profession: 'lumberjack', isPerformingJob: false, activeAction: null, activeModule: EVENT } } });
  await on(dir, async () => {
    await sleep(4000); await ticks(dir, 3);
    assert(starts(dir, 'talker').length === 0, 'a turn started in a live event');
    await change(dir, { agent: { activeModule: null } });
    await untilOver(dir, 'talker'); const l = await lastLineOf(dir, 'talker');
    assert(l.ended === 'event', `ended is ${l.ended}: ${short(show(l))}`); shut(dir, 'talker', 'a live event in the turn');
    await sleep(3000); assert(starts(dir, 'talker').length === 1, 'a second turn started in the event');
  });
});
t(9, 'a job that keeps running is stopped with stop-work before a live turn; on watch nothing is stopped', async () => {
  for (const step of ['live', 'watch']) {
    const dir = panel({ pieces: { stocker: { entry: { step }, ask: "if (!flag('go') || wrote('asked')) return null; say('asked'); return { v: 1, may: ['trade'], seconds: 30, why: 'x', goodUntil: eyes.now() + 600000 };", calls: [BUY] } }, config: { mode: 'work', jobs: [] } });
    await on(dir, async () => {
      await waitFor(() => worldOf(dir).agent.isPerformingJob === true, 40000, 'the agent to work'); await ticks(dir, 2); put(dir, 'go');
      const [s] = await saw(dir, 'stocker', 'start'); await ended(dir, 'stocker');
      const stops = reached(dir, 'stop-work').filter((c) => c.t < s.t + 200);
      if (step === 'live') assert(stops.length === 1, `live: ${stops.length} stop-work before the turn`); else assert(reached(dir, 'stop-work').length === 0, 'watch: the job was stopped');
      const e = outs(dir, 'stocker', 'end')[0].t;
      if (step === 'live') await waitFor(() => since(dir, e).some((c) => c.cmd === 'work'), 60000, 'the work to go on after the turn');
    });
  }
});
t(10, 'a request that ran out gets no turn: its goodUntil passes while another piece has the agent', async () => {
  const dir = panel({ pieces: { first: { want: { seconds: 60 }, turn: 'for (let i = 0; i < 12; i++) await turn.wait(1);' }, second: { ask: 'const g = eyes.now() + 4000; return { v: 1, may: ["trade"], seconds: 5, why: "x", goodUntil: g, about: g };' } } });
  await on(dir, async () => {
    await ended(dir, 'first'); await saw(dir, 'second', 'start');
    const late = starts(dir, 'second').filter((s) => s.t > s.v.about + 3000); // 3 s for a slow computer
    assert(late.length === 0, `a turn began ${((late[0]?.t - late[0]?.v.about) / 1000).toFixed(1)} s after the request had run out`);
  });
});

// ---------- order ----------
for (const [i, order] of [['zed', 'abe'], ['abe', 'zed']].entries()) {
  t(11 + i, `two pieces have asked for a turn (while a third had the agent): the first in the list goes first (${order.join(', ')}); never two at once; nobody goes twice while the other waits`, async () => {
    const p = { ask: asksOnGo(20, { always: true }), turn: 'await turn.wait(1);' };
    const dir = panel({ pieces: { [order[0]]: p, [order[1]]: p, holder: HOLDER } });
    await on(dir, async () => {
      await allAsked(dir, order);
      await waitFor(() => order.every((n) => outs(dir, n, 'end').length >= 3), 120000, 'three turns each');
      const l = order.flatMap((n) => outs(dir, n, 'start').map((s, k) => ({ n, a: s.t, b: Math.min(s.v.until, outs(dir, n, 'end')[k]?.t ?? Infinity) }))).sort((x, y) => x.a - y.a);
      assert(l[0].n === order[0], `the first turn went to ${l[0].n}, the list begins with ${order[0]}`);
      l.forEach((x, k) => { if (k) assert(x.a >= l[k - 1].b, `${x.n} began before ${l[k - 1].n} had ended`); });
      const row = l.map((x) => x.n).join(' ');
      assert(!new RegExp(`(${order[0]} ){3}|(${order[1]} ){3}`).test(`${row} `), `one went three times in a row while the other wanted a turn too: ${row}`);
    });
  });
}
t(13, 'piece x now goes before a piece that asked: typed while another has the agent, it is next, though it stands last in the list', async () => {
  const p = { ask: 'always', want: { seconds: 20 }, turn: "for (let i = 0; i < 6; i++) await turn.wait(1);" };
  const dir = panel({ pieces: { one: p, two: p, mine: { ask: 'never', turn: 'await turn.wait(1);' } } });
  await on(dir, async () => {
    const [s] = await saw(dir, 'one', 'start');
    await typed(dir, 'piece mine now 0.1'); await saw(dir, 'mine', 'start');
    const m = starts(dir, 'mine')[0].t; const between = ['one', 'two'].flatMap((n) => starts(dir, n)).filter((x) => x.t > s.t && x.t < m);
    assert(between.length <= 1, `${between.length} other turns began between the command and its turn`); // the command itself may land in the next one
    assert(turnsOf(dir, 'mine')[0]?.how === 'now' || (await lastLineOf(dir, 'mine')).how === 'now', 'how is not now');
  });
});

t(42, 'the other pieces are let look around while one has its turn, but none of them acts in it', async () => {
  const dir = panel({ pieces: { long: { want: { seconds: 120 }, turn: REST }, looker: { ask: 'always', want: { seconds: 20 }, turn: 'await turn.wait(1);' } } });
  await on(dir, async () => { const [s] = await saw(dir, 'long', 'in'); await saw(dir, 'looker', 'look', { t: s.t + 500 }); assert(starts(dir, 'looker').filter((x) => x.t > s.t).length === 0, 'two turns at once'); put(dir, 'enough'); const [e] = await ended(dir, 'long'); await saw(dir, 'looker', 'start', { t: e.t }); });
});

// ---------- time ----------
t(14, 'the clock is the driver\'s: at the end of the time do is closed (over), what reached the City is what was not refused; reads, remember and log still work; ended: time; it is no trip', async () => {
  const dir = panel({ pieces: { talker: { ...TALKER, want: { seconds: 5 }, turn: `${TALK} const r = await turn.read('context'); await turn.remember({ after: 1 }); turn.log('still here'); say('after', { over: turn.over(), ok: r.ok });` } } });
  await on(dir, async () => {
    await ended(dir, 'talker'); const l = await lastLineOf(dir, 'talker');
    shut(dir, 'talker', 'the time was up'); const s = starts(dir, 'talker')[0]; const o = outs(dir, 'talker', 'over')[0];
    assert(o.v >= s.v.until - 50, `over() was true ${s.v.until - o.v} ms before until`);
    same(outs(dir, 'talker', 'after')[0].v, { over: true, ok: true }, 'after the turn: over() and a read');
    assert(l.ended === 'time', `ended is ${l.ended}`); await goesOn(dir);
    assert(!trippedOf(dir, 'talker') && pieceOf(dir, 'talker').state !== 'tripped', 'its breaker tripped'); assert(pieceEvents(dir, 'talker', 'piece_says').some((x) => x.line === 'still here'), 'log() after the turn is not in log.jsonl');
  });
});
t(15, 'on watch a turn is at most 2 minutes, also when 1 hour was asked for; live it is not cut to that', async () => {
  const p = (step) => ({ entry: { step }, want: { seconds: 3600 } });
  const dir = panel({ pieces: { looker: p('watch'), actor: p('live') } });
  await on(dir, async () => {
    await ended(dir, 'looker'); await ended(dir, 'actor');
    const long = (n) => (starts(dir, n)[0].v.until - starts(dir, n)[0].t) / 1000;
    assert(long('looker') <= 120.5 && long('looker') > 100, `on watch: ${long('looker')} s`); assert(long('actor') > 3000 && long('actor') <= 3601, `live: ${long('actor')} s`);
  });
});
t(16, 'minutesPerHour 1: a turn for which 10 minutes were asked is cut to the one minute, and a turn of 5 s counts as the whole minute: after it no second one, also after a restart; status and left() say so; piece x now still works (about 90 s)', async () => {
  const p = (seconds, turn) => ({ entry: { minutesPerHour: 1 }, ask: `say('left', (await eyes.left()).seconds); return { v: 1, may: ['trade'], seconds: ${seconds}, why: 'x', goodUntil: eyes.now() + 60000 };`, turn });
  const dir = panel({ pieces: { long: p(600, REST), short: p(30, 'for (let i = 0; i < 5; i++) await turn.wait(1);') } }); const asked = (n) => turnsOf(dir, n).filter((l) => l.how === 'ask');
  const spent = (what) => { for (const n of ['long', 'short']) { assert(asked(n).length === 1 && asked(n)[0].seconds <= 62, `${what}: ${n} had ${asked(n).map((l) => `${l.seconds} s`).join(' and ')} in one hour, want one turn of a minute at most`); const st = pieceOf(dir, n); assert(st.minutesPerHour === 1 && st.minutesUsed >= 0.9 && st.minutesUsed <= 1.1, `${what}: status: ${show(st)}`); } };
  await on(dir, async () => {
    await turnLines(dir, 'long', 1, 150000); await turnLines(dir, 'short', 1, 150000); await sleep(5000); await ticks(dir, 2); spent('the first driver');
    const s = starts(dir, 'long')[0]; assert(s.v.until - s.t <= 60500, `it was given ${(s.v.until - s.t) / 1000} s`); assert(asked('short')[0].seconds < 40, `setup: the short turn took ${asked('short')[0].seconds} s`);
  });
  await on(dir, async (q, t0) => {
    for (const n of ['long', 'short']) { const l = await saw(dir, n, 'left', { t: t0, n: 4 }); assert(l.at(-1).v <= 3, `after a restart left() of ${n} says ${l.at(-1).v} s`); } await ticks(dir, 2); spent('after a restart');
    await typed(dir, 'piece short now 0.05'); await waitFor(() => turnsOf(dir, 'short').some((x) => x.how === 'now'), 60000, 'a turn by piece short now');
  });
});
t(43, 'a driver killed (SIGKILL) in the middle of a turn: the turn counts in minutesPerHour (1) all the same, so the next driver gives no second one; turns.jsonl has its line, ended: killed, with tried and cost empty; what the turn bought stays counted for the day', async () => {
  const dir = panel({ pieces: { stocker: { entry: { minutesPerHour: 1 }, ask: 'always', want: { seconds: 60 }, turn: `await act(${BUY}); ${REST}` } } });
  await on(dir, async (p) => { await saw(dir, 'stocker', 'in'); await sleep(1000); p.child.kill('SIGKILL'); await p.done; });
  assert(outs(dir, 'stocker', 'over').length === 0, 'setup: the turn was over before the kill');
  await on(dir, async (q, t0) => {
    await saw(dir, 'stocker', 'look', { t: t0, n: 5 }); await ticks(dir, 3); assert(starts(dir, 'stocker').length === 1, `${starts(dir, 'stocker').length} turns in one hour, want the one that was cut off`);
    const l = await turnLines(dir, 'stocker'); assert(l.length === 1 && l[0].ended === 'killed' && l[0].how === 'ask' && !(l[0].tried ?? []).length && !(l[0].cost?.crystal > 0), `turns.jsonl: ${short(show(l))}`);
    const st = pieceOf(dir, 'stocker'); assert(st.minutesUsed >= 0.9 && st.minutesUsed <= 1.1 && st.crystalToday === 10, `status: ${show(st)}, want 1 minute and 10 crystal`);
  });
});
t(17, 'minutesPerHour 0: it never gets a turn it asked for; a turn of the owner (now) is not counted', async () => {
  const dir = panel({ pieces: { stocker: { entry: { minutesPerHour: 0 }, ask: 'always', turn: REST } } });
  await on(dir, async () => {
    await sleep(4000); await ticks(dir, 3); assert(starts(dir, 'stocker').length === 0, 'it got a turn');
    await typed(dir, 'piece stocker now 0.05'); const l = await lastLineOf(dir, 'stocker'); await ticks(dir, 2);
    assert(l.how === 'now' && l.ended === 'time' && l.seconds >= 2 && l.seconds <= 8, `the turn: ${show(l)}`); assert(!(pieceOf(dir, 'stocker').minutesUsed > 0), `minutesUsed ${pieceOf(dir, 'stocker').minutesUsed}`);
  });
});

// ---------- the plan ----------
const BLOCKS = (minutes) => [{ mode: 'piece', piece: 'stocker', minutes }, { name: 'wood', mode: 'gather', jobs: ['pine_logs'], minutes: 60 }];
// The end of a turn is `until` (the standard: "end of the turn in ms"), not the line `over`: the piece writes that when it wakes up, a little later.
// So that the driver can't pass with an `until` that comes too early, it is held against the block: 12 s that can't have begun before the driver did.
t(18, 'a block of the plan gives the piece the agent without asking: how plan, about null, may as on the card, until the block ends; not counted in minutesPerHour; then the next block runs', async () => {
  const dir = panel({ pieces: { stocker: { entry: { minutesPerHour: 0 }, card: { may: ['trade', 'talk'] }, ask: 'never', turn: REST } }, config: { jobs: [], schedule: BLOCKS(0.2) } });
  await on(dir, async (p, t0) => {
    await untilOver(dir, 'stocker'); const s = starts(dir, 'stocker')[0]; const l = await lastLineOf(dir, 'stocker');
    assert(l.how === 'plan' && s.v.about === null && show(s.v.may) === '["trade","talk"]', `how ${l.how}, the turn ${show(s.v)}`); assert(s.v.until - s.t <= 12500, `until is ${(s.v.until - s.t) / 1000} s away, the block has 12 s`);
    assert(s.v.until >= t0 + 11000, `until is ${(s.v.until - t0) / 1000} s after the start of the driver, so before the block of 12 s ends`); // 1 s for rounding
    await goesOn(dir, s.v.until); const early = reached(dir, 'gather').filter((c) => c.t >= s.t && c.t < s.v.until); assert(early.length === 0, `the driver gathered in the turn: ${early.map((c) => `${s.v.until - c.t} ms before its end`).join(', ')}`);
    assert(!(pieceOf(dir, 'stocker').minutesUsed > 0), `minutesUsed ${pieceOf(dir, 'stocker').minutesUsed}`);
  });
});
t(19, 'a block whose piece has nothing to do: the agent does the work of the next block that is no piece, and the piece is offered the agent again after a while', async () => {
  const dir = panel({ pieces: { stocker: { ask: 'never' }, other: { ask: 'never', entry: { step: 'off' } } }, config: { jobs: ['rain_wheat'], schedule: [BLOCKS(60)[0], { mode: 'piece', piece: 'other', minutes: 30 }, BLOCKS(60)[1]] } });
  await on(dir, async () => {
    await saw(dir, 'stocker', 'end', { n: 3 }); const e = outs(dir, 'stocker', 'end');
    assert(e[1].t - e[0].t >= 1500, `offered again after ${e[1].t - e[0].t} ms, want 2 s`);
    const g = reached(dir, 'gather'); assert(g.length > 0 && g.every((c) => c.args[1] === 'pine_logs'), `it gathered ${lines(g).join(', ') || 'nothing'}, want pine_logs, the work of the next block`);
  }, { env: { CITY_STARTER_PIECE_AGAIN_SECONDS: '2' } });
});
t(20, 'a plan with only a block for a piece that is off: the agent does the top-level mode and jobs', async () => {
  const dir = panel({ pieces: { stocker: { entry: { step: 'off' }, ask: 'always' } }, config: { jobs: ['rain_wheat'], schedule: [BLOCKS(30)[0]] } });
  await on(dir, async () => { await waitFor(() => reached(dir, 'gather').length >= 2, 60000, 'two gathers'); assert(reached(dir, 'gather').every((c) => c.args[1] === 'rain_wheat') && starts(dir, 'stocker').length === 0, `gathers: ${lines(reached(dir, 'gather')).join(', ')}`); });
});

// ---------- what ends a turn ----------
const quietAfter = async (dir, name, what) => { await saw(dir, name, 'end'); shut(dir, name, what); };
t(21, 'a hold ends the turn (ended: hold): the agent is handed back and nothing goes out until it is released; then the plan goes on', async () => {
  const dir = panel({ pieces: { talker: TALKER } });
  await on(dir, async () => {
    await saw(dir, 'talker', 'did', { n: 2 }); const h = writeHold(dir, 'race', 20 * 60e3); await letGo(dir, 'race', h.at);
    await quietAfter(dir, 'talker', 'a hold'); assert((await lastLineOf(dir, 'talker')).ended === 'hold', `ended is ${turnsOf(dir, 'talker')[0].ended}`);
    const n = Date.now(); await sleep(4000); const s = sentIn(since(dir, n)); assert(s.length === 0, `sent in the hold: ${brief(s)}`);
    dropHold(dir, 'race'); await goesOn(dir, n);
  });
});
t(22, 'a PAUSE ends the turn the same way, and no piece gets a turn while it lasts', async () => {
  const dir = panel({ pieces: { talker: TALKER, other: { ask: "return flag('go') ? { v: 1, may: ['trade'], seconds: 30, why: 'x', goodUntil: eyes.now() + 600000 } : null;", calls: [BUY] } } });
  await on(dir, async () => {
    await saw(dir, 'talker', 'did', { n: 2 }); writePause(dir, { by: 'owner', at: new Date().toISOString(), until: inMs(20 * 60e3) });
    await waitFor(() => readReleased(dir)?.released === true, 60000, 'RELEASED with released: true'); put(dir, 'go');
    await quietAfter(dir, 'talker', 'a PAUSE'); assert((await lastLineOf(dir, 'talker')).ended === 'hold', `ended is ${turnsOf(dir, 'talker')[0].ended}, want hold`);
    await sleep(4000); assert(starts(dir, 'other').length === 0, 'a turn started in the pause');
    fs.rmSync(path.join(dir, 'PAUSE')); await ended(dir, 'other');
  });
});
t(23, 'stop ends the turn (ended: stop) and the driver: one hand-back, nothing after it', async () => {
  const dir = panel({ pieces: { talker: TALKER } });
  await on(dir, async (p) => {
    await saw(dir, 'talker', 'did', { n: 2 }); await typed(dir, 'stop'); await p.done;
    const calls = callsOf(dir); const d = calls.filter((c) => c.cmd === 'disconnect'); assert(d.length === 1 && worldOf(dir).connected === false, `${d.length} disconnects`);
    assert(sentIn(calls.filter((c) => c.t > d[0].t)).length === 0, `sent after the hand-back: ${brief(sentIn(calls.filter((c) => c.t > d[0].t)))}`);
    const l = turnsOf(dir, 'talker'); assert(l.length === 1 && l[0].ended === 'stop', `turns.jsonl: ${short(show(l.map((x) => x.ended)))}, want one line, ended stop`);
  });
});
t(24, 'switched off in the middle of its turn (piece x off): nothing more goes out for it (ended: off), the plan goes on, it is not asked again', async () => {
  const dir = panel({ pieces: { talker: { ...TALKER, ask: 'always' } } });
  await on(dir, async () => {
    await saw(dir, 'talker', 'did', { n: 2 }); await does(dir, 'piece talker off'); const l = await lastLineOf(dir, 'talker'); await sleep(1500); // its room may be closed at once, so it need not come back
    const passed = dids(dir, 'talker').filter((x) => x.r.status !== 'refused').length; assert(Math.abs(reached(dir, 'speak').length - passed) <= 1 && !(worldOf(dir).said ?? []).some((s) => /late/.test(s.text)), `${reached(dir, 'speak').length} words reached the City, ${passed} were not refused`); const heard = reached(dir, 'speak').length;
    assert(l.ended === 'off', `ended is ${l.ended}`);
    const n = Date.now(); await goesOn(dir, n); await sleep(3000); assert(outs(dir, 'talker', 'look', n).length === 0 && starts(dir, 'talker').length === 1, 'it was asked again'); assert(reached(dir, 'speak').length === heard, 'it still speaks');
    assert(pieceOf(dir, 'talker').state === 'off', `state ${pieceOf(dir, 'talker').state}`);
  });
});
t(25, 'back ends a turn by piece x now (ended: back) and the plan goes on', async () => {
  const dir = panel({ pieces: { talker: { ...TALKER, ask: 'never' } } });
  await on(dir, async () => {
    await typed(dir, 'piece talker now 5'); await saw(dir, 'talker', 'did', { n: 2 });
    const s = starts(dir, 'talker')[0]; assert(s.v.until - s.t <= 301000 && s.v.until - s.t > 200000 && s.v.about === null, `the turn: ${show(s.v)}`);
    await does(dir, 'back'); await quietAfter(dir, 'talker', 'back'); const l = await lastLineOf(dir, 'talker');
    assert(l.ended === 'back' && l.how === 'now', `ended ${l.ended}, how ${l.how}`); await goesOn(dir);
  });
});
t(26, 'the agent is lost in the turn (another controller has it): the turn is over (ended: lost), nothing more goes out', async () => {
  const OTHER = { connected: true, expired: false, lease: { sessionId: 'someone-elses-session', agentId: 'agent-test-1' } };
  const dir = panel({ pieces: { talker: TALKER }, rules: { steps: [{ id: 'gone', cmd: 'speak', skip: 2, times: null, stderr: LEASE_GONE }, { id: 'other', cmd: 'lease-status', after: 'gone', times: null, stdout: OTHER }] } });
  await on(dir, async (p) => {
    const r = await p.done; assert(r.code === 1, `exit ${r.code}, want 1`);
    assert(reached(dir, 'speak').length === 3, `${reached(dir, 'speak').length} words reached the City, want 3, the last one refused by it`);
    const l = turnsOf(dir, 'talker'); assert(l.length === 1 && l[0].ended === 'lost', `turns.jsonl: ${show(l.map((x) => x.ended))}, want lost`);
  });
});
t(27, 'a piece that hears nothing (a loop that never ends) does not hold up a hold: the agent is handed back long before its 60 seconds to come back are over', async () => {
  const dir = panel({ pieces: { deaf: { card: { may: ['talk'], spends: [] }, want: { seconds: 600 }, turn: "await act('speak', 'a-2', 'hi'); for (;;) {}" } } });
  await on(dir, async () => {
    await saw(dir, 'deaf', 'did'); const h = writeHold(dir, 'race', 20 * 60e3); const n = Date.now(); await letGo(dir, 'race', h.at);
    assert(Date.now() - n < 38000, `it took ${(Date.now() - n) / 1000} s`);
  });
});

// ---------- the driver's own duties in a turn ----------
t(28, 'an agent that gets hungry in a long turn eats what it carries, and the turn goes on', async () => {
  const dir = panel({ pieces: { stocker: { want: { seconds: 300 }, turn: `city((w) => { w.hunger = ${show(HUNGRY)}; }); ${REST} await act(${BUY});` } }, over: { items: { crystal: 500, noodles: 2 }, foods: { noodles: 24 } } });
  await on(dir, async () => {
    await saw(dir, 'stocker', 'in'); await waitFor(() => reached(dir, 'eat').length >= 1, 120000, 'the agent to eat in the turn'); put(dir, 'enough');
    await ended(dir, 'stocker'); same(verdicts(dir, 'stocker'), ['confirmed'], 'the trade after the meal'); const e = reached(dir, 'eat')[0].t;
    assert(e > starts(dir, 'stocker')[0].t && e < outs(dir, 'stocker', 'end')[0].t, 'it ate outside the turn'); assert(bagOf(dir).noodles === 1, `noodles left: ${bagOf(dir).noodles}`);
  });
});
t(29, 'a turn longer than two leases (12 s each), in which the piece is first stuck in its own sums for 8 s: heartbeats, one connect, the lease never runs out (about 30 s)', async () => {
  const dir = panel({ pieces: { stocker: { want: { seconds: 120 }, turn: `say('in'); const x = Date.now() + 8000; while (Date.now() < x) {} for (let i = 0; i < 20; i++) await turn.wait(1); await act(${BUY});` } }, over: { leaseTtlMs: 12000 } });
  await on(dir, async () => {
    await ended(dir, 'stocker', { ms: 120000 }); const [a, b] = [starts(dir, 'stocker')[0].t, outs(dir, 'stocker', 'end')[0].t];
    const beats = reached(dir, 'heartbeat').filter((c) => c.t > a && c.t < b); assert(beats.length >= 2, `${beats.length} heartbeats in ${b - a} ms`);
    assert(connects(dir).length === 1 && worldOf(dir).leaseExpired !== true, `${connects(dir).length} connects, leaseExpired ${worldOf(dir).leaseExpired}`); same(verdicts(dir, 'stocker'), ['confirmed'], 'the trade at the end');
  });
});

// ---------- reads ----------
t(30, 'the reads of the list answer ok with data, the driver adds the agent\'s id; any other read, also one that would send, answers ok: false and never reaches the City', async () => {
  const good = [['context'], ['inventory'], ['needs'], ['progression'], ['progression', '--all'], ['agents'], ['agents', '--name', 'Moth'], ['areas'], ['navigation-options'], ['merchants'], ['resources'], ['definition', 'item', 'salve'], ['trade-offers'], ['trade-offers', '--item', 'log'], ['threads'], ['thread', 't-a-2'], ['recent-events'], ['live-events']];
  const bad = [['claimable'], ['lease-status'], ['trade', 'Salve Stand', 'crystal', 10], ['send-crystal', 'a-2', 5], ['speak', 'a-2', 'x'], ['disconnect'], ['connect', 'agent-test-1'], ['nonsense'], ['Context'], ['constructor'], [], [null]];
  const dir = panel({ pieces: { reader: { card: { may: ['talk'], spends: [] }, want: { seconds: 300 }, turn: `await act('speak', 'a-2', 'hi'); for (const a of ${show([...good, ...bad])}) { let r; try { r = await turn.read(...a); } catch (e) { r = { threw: String(e.message) }; } say('read', { a, ok: r.ok, data: typeof r.data === 'object' && r.data !== null, why: r.why, threw: r.threw }); }` } } });
  await on(dir, async () => {
    await ended(dir, 'reader', { ms: 150000 }); const l = outs(dir, 'reader', 'read').map((x) => x.v);
    const wrong = l.filter((x, i) => (i < good.length ? x.ok !== true || !x.data : x.ok !== false)); assert(l.length === good.length + bad.length && wrong.length === 0, `wrong answers: ${wrong.map(show).join(' ')}`);
    same(lines(byPieces(dir)), ['speak a-2 hi'], 'what the piece sent'); const s = starts(dir, 'reader')[0].t;
    for (const c of ['context', 'threads', 'agents']) assert(reached(dir, c, s).some((x) => x.args[1] === 'agent-test-1'), `${c} without the agent's id: ${brief(reached(dir, c, s))}`);
    assert(!callsOf(dir).some((c) => c.t > s && ['claimable', 'send-crystal'].includes(c.cmd)), 'a forbidden read reached the City');
  });
});
t(31, 'at most 60 reads a minute: of 70 at once the first 60 may answer, the rest answer ok: false; more than that never reaches the City', async () => {
  const dir = panel({ pieces: { reader: { ask: 'once', want: { seconds: 300 }, turn: "const a = turn.now(); const l = await Promise.all(Array.from({ length: 70 }, () => turn.read('recent-events'))); say('read', { ok: l.filter((r) => r.ok).length, no: l.filter((r) => r.ok === false).length, ms: turn.now() - a });" } } });
  await on(dir, async () => {
    await ended(dir, 'reader', { ms: 200000 }); const v = outs(dir, 'reader', 'read')[0].v; const n = reached(dir, 'recent-events').length;
    assert(v.ok + v.no === 70 && n <= 60 + 60 * Math.floor(v.ms / 60000) && v.no >= 10 - 60 * Math.floor(v.ms / 60000), `${show(v)}, ${n} reached the City`); assert(!trippedOf(dir, 'reader'), 'it tripped');
  });
});

// ---------- things kept aside ----------
const KEEPER = (items, extra = '') => ({ ask: `if (!wrote('kept')) { const r = await eyes.keep(${show(items)}, eyes.now() + 3600000); say('kept', r); } return null;`, ...(extra ? { turn: extra } : {}) });
t(32, 'keep: what a live piece keeps aside no other piece uses (goods), and the driver does not hand it in for a quest; status shows it; when the piece is switched off, the quest is handed in', async () => {
  const dir = panel({ pieces: { holder: KEEPER({ log: 40 }), seller: { ask: "if (!flag('go') || wrote('asked')) return null; say('asked'); return { v: 1, may: ['trade'], seconds: 60, why: 'x', goodUntil: eyes.now() + 600000 };", calls: ["'trade', 'Wood Buyer', 'log', 15", "'trade', 'Wood Buyer', 'log', 10"] } }, over: { items: { crystal: 500 }, quests: [quest('wood_gift', { log: 35 })] }, config: { quests: 'auto' } });
  await on(dir, async () => {
    assert((await saw(dir, 'holder', 'kept'))[0].v?.ok === true, `keep answered ${show(outs(dir, 'holder', 'kept')[0].v)}`);
    await change(dir, { items: { log: 50 } }); put(dir, 'go'); await ended(dir, 'seller');
    same(verdicts(dir, 'seller'), ['goods', 'confirmed'], '50 log, 40 kept aside: selling 15, then 10'); await ticks(dir, 6);
    assert(delivers(dir).length === 0 && bagOf(dir).log === 40, `the driver handed in ${lines(reached(dir, 'deliver-quest')).join() || 'nothing'}; log ${bagOf(dir).log}`);
    assert(show(pieceOf(dir, 'holder').keeps).includes('log'), `status: keeps is ${show(pieceOf(dir, 'holder').keeps)}`);
    await does(dir, 'piece holder off'); await waitFor(() => delivers(dir).length === 1, 60000, 'the quest to be handed in after the piece was switched off');
  });
});
t(33, 'the driver\'s own sale does not take what a live piece keeps aside; at its time (until) the keep ends and it is sold', async () => {
  const dir = panel({ pieces: { holder: { ask: "if (!wrote('kept')) say('kept', await eyes.keep({ log: 50 }, eyes.now() + 25000)); return null;" } }, over: { items: { crystal: 500 } }, config: { sell: { over: 5 } } });
  await on(dir, async () => {
    const [k] = await saw(dir, 'holder', 'kept'); await change(dir, { items: { log: 50 } });
    await waitFor(() => sales(dir).length >= 1, 90000, 'the sale after the keep ended'); assert(sales(dir)[0].t >= k.t + 24000, `sold ${(sales(dir)[0].t - k.t) / 1000} s after the keep, want 25 s`);
  });
});
t(34, 'only a live piece can keep things aside: on watch another piece still sells them; more than 24 hours ahead is not kept longer; a hungry agent eats what a piece keeps', async () => {
  const dir = panel({ pieces: { watcher: { ...KEEPER({ log: 50 }), entry: { step: 'watch' } }, foodie: { ask: "if (!wrote('kept')) { say('kept', await eyes.keep({ noodles: 2 }, eyes.now() + 3600000)); } else if (!wrote('far')) say('far', await eyes.keep({ noodles: 2 }, eyes.now() + 25 * 3600000)); return null;" }, seller: { ask: "if (!flag('go') || wrote('asked')) return null; say('asked'); return { v: 1, may: ['trade'], seconds: 60, why: 'x', goodUntil: eyes.now() + 600000 };", calls: ["'trade', 'Wood Buyer', 'log', 50"] } }, over: { items: { crystal: 500, log: 50, noodles: 2 }, foods: { noodles: 24 } } });
  await on(dir, async () => {
    await saw(dir, 'watcher', 'kept'); const [f] = await saw(dir, 'foodie', 'far'); put(dir, 'go'); await ended(dir, 'seller'); same(verdicts(dir, 'seller'), ['confirmed'], 'selling what a piece on watch wanted kept');
    if (f.v?.ok) { const far = JSON.stringify(pieceOf(dir, 'foodie').keeps ?? '').match(/\d{13}|\d{4}-\d\d-\d\dT[\d:.]+Z/g) ?? []; for (const x of far) assert((/T/.test(x) ? Date.parse(x) : Number(x)) <= f.t + 24 * 3600e3 + 60000, `kept until ${x}, more than 24 hours ahead`); }
    await change(dir, { hunger: HUNGRY }); await waitFor(() => reached(dir, 'eat').length >= 1, 60000, 'the hungry agent to eat the noodles a piece keeps');
  });
});
t(35, 'two pieces keep the same thing: the list decides: the second can\'t use what the first keeps, the first can use what only the second keeps', async () => {
  const seller = (n) => ({ ask: `if (!wrote('kept')) say('kept', await eyes.keep({ log: 30 }, eyes.now() + 3600000)); if (!flag('go-${n}') || wrote('asked')) return null; say('asked'); return { v: 1, may: ['trade'], seconds: 60, why: 'x', goodUntil: eyes.now() + 600000 };`, calls: ["'trade', 'Wood Buyer', 'log', 15"] });
  const dir = panel({ pieces: { first: seller('first'), second: seller('second') }, over: { items: { crystal: 500, log: 40 } } });
  await on(dir, async () => {
    await saw(dir, 'first', 'kept'); await saw(dir, 'second', 'kept'); put(dir, 'go-second'); await ended(dir, 'second'); same(verdicts(dir, 'second'), ['goods'], '40 log, the first keeps 30: the second sells 15');
    put(dir, 'go-first'); await ended(dir, 'first'); same(verdicts(dir, 'first'), ['confirmed'], 'the first sells 15 that only the second wants kept');
  });
});

// ---------- notes and memory ----------
t(36, 'notes: a live piece\'s note is passed on (at, by, data); one from a piece on watch is not', async () => {
  const giver = (step, x) => ({ entry: { step }, card: { gives: ['hello@1', 'bye@1'], may: ['talk'], spends: [] }, back: `{ v: 1, done: true, why: 'told', gives: { '${x}@1': { to: 'a-2', n: 7 } } }` });
  const dir = panel({ pieces: { giver: giver('live', 'hello'), ghost: giver('watch', 'bye'), reader: { ask: "say('note', { hello: await eyes.latest('hello@1'), bye: await eyes.latest('bye@1') }); return null;" } } });
  await on(dir, async () => {
    const [a] = await turnLines(dir, 'giver'); await turnLines(dir, 'ghost'); const n = Date.now(); const l = await saw(dir, 'reader', 'note', { t: n + 1500, n: 2 }); const v = l.at(-1).v;
    assert(v.hello?.by === 'giver' && show(v.hello.data) === '{"to":"a-2","n":7}' && v.hello.at, `latest(hello@1): ${show(v.hello)}, the turn: ${show(a.ended)}`); assert(v.bye === null, `the note of a piece on watch was passed on: ${show(v.bye)}`);
  });
});
t(37, 'memory: remember saves at once and replaces all of it, also from a look; it is there after a restart; watch has a memory of its own, so live starts fresh and finds its own again', async () => {
  const dir = panel({ pieces: { stocker: { entry: { step: 'watch' }, ask: "say('memory', eyes.memory); const n = Number((eyes.memory || {}).n || 0) + 1; await eyes.remember(n === 1 ? { n, old: true, step: eyes.watch } : { n, step: eyes.watch }); return null;" } } });
  const mem = (t0, n) => saw(dir, 'stocker', 'memory', { t: t0, n });
  await on(dir, async (p, t0) => { const l = (await mem(t0, 3)).map((x) => x.v ?? {}); same(l.slice(0, 3), [{}, { n: 1, old: true, step: true }, { n: 2, step: true }], 'the first three looks on watch'); });
  const kept = outs(dir, 'stocker', 'memory').at(-1).v.n;
  await on(dir, async (p, t0) => {
    const [a] = await mem(t0, 1); assert(a.v?.n >= kept && a.v.step === true, `after a restart it found ${show(a.v)}, want n ${kept} or more`);
    const n = Date.now(); await does(dir, 'piece stocker live'); const l = await waitFor(() => { const x = outs(dir, 'stocker', 'memory', n).filter((y) => !y.v?.step); return x.length >= 2 && x; }, 60000, 'two looks on live');
    same(l.slice(0, 2).map((x) => x.v ?? {}), [{}, { n: 1, old: true, step: false }], 'the first two looks on live');
    const m = Date.now(); await does(dir, 'piece stocker watch'); await waitFor(() => outs(dir, 'stocker', 'memory', m).some((x) => x.v?.step === true && x.v.n > kept), 60000, 'its memory of watch again');
  });
});
t(38, 'memory: 64 KB at most: more than that does not take the place of what was there, and breaks nothing', async () => {
  const dir = panel({ pieces: { stocker: { ask: "if (!wrote('small')) { say('small'); await eyes.remember({ small: 1 }); } else if (!wrote('big')) { say('big'); try { await eyes.remember({ big: 'x'.repeat(70000) }); } catch (e) { say('threw', e.message); } } else say('memory', { keys: Object.keys(eyes.memory || {}) }); return null;" } } });
  await on(dir, async () => { const l = await saw(dir, 'stocker', 'memory', { n: 2 }); same(l.at(-1).v.keys, ['small'], 'the memory after a save of 70000 letters'); assert(!trippedOf(dir, 'stocker'), 'it tripped'); });
});

// ---------- settings, needs, the card ----------
const CARD = { settings: { carry: { default: 3, min: 1, max: 9, about: 'how many' }, item: { default: 'salve', about: 'what' }, fast: { default: false, about: 'hurry' }, foods: { default: ['noodles'], about: 'a list' } } };
const CHECK = "return settings.carry === undefined || settings.fast === undefined ? 'a default is missing' : settings.item === 'poison' ? 'poison is not for sale here' : null;";
t(39, 'a setting that is unknown, of another kind, outside min or max, or refused by checkSettings: that piece is "not ready" and says why, it is not tripped and gets no turn; the good one runs; put right, it starts by itself', async () => {
  const set = { unknown: { colour: 'red' }, kind: { carry: '5' }, low: { carry: 0 }, high: { carry: 10 }, list: { foods: 'noodles' }, truth: { fast: 'yes' }, sentence: { item: 'poison' }, good: { carry: 9, item: 'bread' } };
  const dir = panel({ pieces: Object.fromEntries(Object.entries(set).map(([n, settings]) => [n, { entry: { settings }, card: CARD, check: CHECK, ask: 'once' }])) });
  const word = { unknown: /colour/, kind: /carry/, low: /carry/, high: /carry/, list: /foods/, truth: /fast/, sentence: /poison is not for sale here/ };
  await on(dir, async () => {
    await ended(dir, 'good'); same(starts(dir, 'good')[0].v.settings, { carry: 9, item: 'bread', fast: false, foods: ['noodles'] }, 'the settings of the good one');
    for (const [n, re] of Object.entries(word)) { const p = await isState(dir, n, 'not ready'); assert(re.test(p.why ?? ''), `${n}: why is ${show(p.why)}, want ${re}`); assert(starts(dir, n).length === 0 && !trippedOf(dir, n), `${n} got a turn or tripped`); }
    setEntry(dir, 'kind', { settings: { carry: 5 } }); setEntry(dir, 'sentence', { settings: { item: 'bread' } });
    await ended(dir, 'kind'); await ended(dir, 'sentence'); assert(starts(dir, 'kind')[0].v.settings.carry === 5, `carry is ${show(starts(dir, 'kind')[0].v.settings)}`); assert(starts(dir, 'low').length === 0, 'the others were started too');
  });
});
t(40, 'something in needs is missing: the piece is "not ready", names it, does not trip; missing in canUse only: it runs, and has() says so; a need that another piece gives counts as there', async () => {
  const dir = panel({ pieces: { lacks: { card: { needs: ['agents', 'teleport'] } }, notes: { card: { needs: ['ghost@1'] } }, light: { card: { needs: ['agents', 'speak'], canUse: ['teleport'] }, turn: "say('has', [turn.has('agents'), turn.has('teleport')]);" }, giver: { card: { gives: ['hello@1'] }, ask: 'never' }, taker: { card: { needs: ['hello@1'] } } } });
  await on(dir, async () => {
    await ended(dir, 'light'); await ended(dir, 'taker'); same(outs(dir, 'light', 'has')[0].v, [true, false], 'has(agents), has(teleport)');
    for (const [n, re] of [['lacks', /teleport/], ['notes', /ghost@1/]]) { const p = await isState(dir, n, 'not ready'); assert(re.test(p.why ?? ''), `${n}: why is ${show(p.why)}`); assert(starts(dir, n).length === 0 && !trippedOf(dir, n), `${n} got a turn or tripped`); }
  });
});
t(41, 'a card the driver can\'t take (another name, another standard, no card, no takeTurn, a file that is gone or can\'t be read as a program): off with a reason, the driver and the good piece go on; the file put right, it starts by itself', async () => {
  const p = { ask: 'once' };
  const dir = panel({ pieces: { othername: { card: { name: 'somebody' } }, standard: { card: { standard: 'agent-piece/9' } }, nocard: { raw: 'export async function wantsTurn() { return null; }\nexport async function takeTurn() { return null; }\n' }, noturn: { raw: "export const piece = { standard: 'agent-piece/0', name: 'noturn', version: '0.1.0', ships: 'off', does: 'x', needs: [], canUse: [], may: [], gives: [], spends: [], risks: [], settings: {} };\n" }, gone: p, broken: { raw: 'export const piece = {{{ no program\n' }, good: { ask: 'always' } } });
  fs.rmSync(path.join(pieceDir(dir, 'gone'), 'piece.mjs'));
  await on(dir, async () => {
    await ended(dir, 'good', { n: 2 });
    for (const n of ['othername', 'standard', 'nocard', 'noturn', 'gone', 'broken']) { const s = await isState(dir, n, n === 'broken' ? ['not ready', 'tripped'] : 'not ready'); assert(typeof s.why === 'string' && s.why.length > 5, `${n}: why is ${show(s.why)}`); assert(starts(dir, n).length === 0, `${n} got a turn`); }
    putPiece(dir, 'othername', p); putPiece(dir, 'gone', p); await ended(dir, 'gone'); await ended(dir, 'othername');
  });
});
