// Held-out tests: pieces, part 2 (0.7.0): the breaker. Every way to trip that
// references/pieces.md ("The breaker") names, and what must not trip it.
//
// Written from that page and the plug standard, rule 8, before the feature was
// there. No script source was read. Each way runs with a second piece that must
// go on getting turns, and with the plan, which must go on gathering. Then the
// driver is started again: the piece is still off. `piece <name> reset` ends that.
// covers: DRV-50@b5e3ad
import { assert, waitFor, sleep } from './lib.mjs';
import { show, short, does, ticks, writeHold, letGo } from './request-helpers.mjs';
import { panel, on, put, putPiece, typed, outs, saw, ended, dids, answers, verdicts, same, turnsOf, turnLines, pieceOf, isState, trippedOf, pieceEvents, reached, lines, crystal, goesOn, looksAfter, BUY, asksOnGo } from './piece-helpers.mjs';
import { statusSays } from './spend-helpers.mjs';

export const tests = [];
const t = (n, name, fn, more = {}) => tests.push({ ids: [`PIECE-TRIP-${String(n).padStart(2, '0')}`], name, fn, ...more });

const GOOD = { ask: 'always', want: { seconds: 20 }, turn: 'await turn.wait(1);' };
const starts = (dir, name, t0 = 0) => outs(dir, name, 'start', t0);
const TIMES = { CITY_STARTER_PIECE_SILENT_SECONDS: '8', CITY_STARTER_PIECE_BACK_SECONDS: '4' };
const isTripped = async (dir, name, ms = 90000) => {
  const f = await waitFor(() => trippedOf(dir, name), ms, `pieces/${name}/TRIPPED.json`); const p = await isState(dir, name, 'tripped');
  assert(typeof p.why === 'string' && p.why.length > 5, `status does not say why: ${show(p)}`);
  assert(/20\d\d-\d\d-\d\dT|\b1\d{12}\b/.test(show(f)), `TRIPPED.json does not say when: ${show(f)}`); assert(Object.values(f).some((v) => typeof v === 'string' && /[a-z]{3,} [a-z]/i.test(v)), `TRIPPED.json does not say why: ${show(f)}`);
  return p;
};
// The other piece gets a turn that begins after `t0`, and the plan gathers after it.
const othersGoOn = async (dir, t0) => { const [s] = await saw(dir, 'good', 'start', { t: t0, ms: 90000 }); await ended(dir, 'good', { t: s.t }); await goesOn(dir, t0); };
// The whole life of a trip. `bad`: the piece; `cured`: the same piece made well, put there before the reset.
async function trips(bad, { cured = { ask: 'always', turn: 'await turn.wait(1);' }, env = TIMES, over = {}, seen = null } = {}) {
  const dir = panel({ pieces: { bad, good: GOOD }, over });
  await on(dir, async (p) => {
    await isTripped(dir, 'bad'); const n = Date.now(); await othersGoOn(dir, n);
    assert(p.child.exitCode === null, 'the driver ended'); assert(pieceEvents(dir, 'bad', 'piece_tripped').length === 1 && pieceEvents(dir, 'bad', 'piece_tripped')[0].why, `piece_tripped lines: ${show(pieceEvents(dir, 'bad', 'piece_tripped'))}`);
    assert(starts(dir, 'bad', n).length + outs(dir, 'bad', 'look', n + 500).length === 0, 'it was asked again after it had tripped');
    if (seen) await seen(dir);
  }, { env });
  putPiece(dir, 'bad', cured);
  await on(dir, async (p, t0) => {
    await othersGoOn(dir, t0); await isTripped(dir, 'bad'); assert(outs(dir, 'bad', null, t0).length === 0, 'after a restart it ran again without a reset');
    await does(dir, 'piece bad reset'); assert(!trippedOf(dir, 'bad') || (await waitFor(() => !trippedOf(dir, 'bad'), 20000, 'TRIPPED.json to go')), 'TRIPPED.json is still there');
    await looksAfter(dir, 'bad', t0); await isState(dir, 'bad', ['on', 'in a turn']);
  }, { env });
  return dir;
}
const FIRST = (code) => `if (wrote('done')) return null; say('done'); ${code}`; // once, so that a reset is not followed by the same fault

t(1, 'it throws in wantsTurn: tripped; the other piece and the plan go on; still off after a restart; reset ends it', () => trips({ ask: "throw new Error('no idea');" }));
t(2, 'it throws in its turn, after a purchase: tripped, the turn\'s line says ended: tripped and what was booked stays booked', async () => {
  await trips({ turn: `await act(${BUY}); throw new Error('lost my way');` }, { seen: async (dir) => {
    const [l] = await turnLines(dir, 'bad'); assert(l.ended === 'tripped' && l.cost?.crystal === 10, `the line: ${short(show(l))}`); assert(pieceOf(dir, 'bad').crystalToday === 10 && crystal(dir) === 490, `crystalToday ${pieceOf(dir, 'bad').crystalToday}, the bag has ${crystal(dir)}`);
  } });
});
t(3, 'it rejects with something that is no error (null), or an error in a timer after wantsTurn has answered: each trips', async () => {
  const dir = panel({ pieces: { nothing: { ask: 'throw null;' }, timer: { ask: "setTimeout(() => { throw new Error('later'); }, 300); return null;" }, promise: { ask: "Promise.reject(new Error('nobody waits for me')); return null;" }, good: GOOD } });
  await on(dir, async () => { for (const n of ['nothing', 'timer', 'promise']) await isTripped(dir, n); await othersGoOn(dir, Date.now()); });
});
t(4, 'process.exit while it looks: only its own room ends: tripped, the driver and the others go on', () => trips({ ask: 'process.exit(0);' }));
t(5, 'process.exit in its turn: tripped, the plan gets the agent back', () => trips({ turn: 'await turn.wait(1); process.exit(3);' }));
t(6, 'it uses up its memory (out of memory): only its own room ends: tripped (about 60 s)', () => trips({ ask: "const l = []; for (;;) l.push(new Array(100000).fill(Math.random()));" }, { env: { ...TIMES, CITY_STARTER_PIECE_SILENT_SECONDS: '120' } }));
t(7, 'it makes no call for the 3 minutes (here 8 s) while it looks: tripped', () => trips({ ask: 'await rest(3600000); return null;' }));
t(8, 'it makes no call for the 3 minutes (here 8 s) in its turn, long before the turn is over: tripped, ended: tripped', () => trips({ want: { seconds: 600 }, turn: `await act(${BUY}); await rest(3600000);` }, { seen: async (dir) => { const [l] = await turnLines(dir, 'bad'); assert(l.ended === 'tripped' && l.seconds >= 6 && l.seconds < 60, `the line: ${short(show(l))}`); } }));
t(9, 'a loop that never gives the computer back, while it looks: tripped, and nobody else waits for it for ever', () => trips({ ask: 'for (;;) {}' }));
t(10, 'it is not back after its turn was over (60 seconds, here 4), though it keeps calling: tripped, and nothing it does then goes out', () => trips({ card: { may: ['talk'], spends: [] }, want: { seconds: 3 }, turn: "await act('speak', 'a-2', 'hi'); for (;;) { await turn.read('needs'); await act('speak', 'a-2', 'more'); await rest(300); }" }, { seen: async (dir) => {
  const passed = dids(dir, 'bad').filter((d) => d.r.status !== 'refused').length; assert(reached(dir, 'speak').length === passed, `${reached(dir, 'speak').length} words reached the City, ${passed} were not refused`);
} }));
t(11, 'more than 100 calls that wait at the same time: tripped; it does not matter that they are only reads', () => trips({ turn: "await Promise.all(Array.from({ length: 400 }, () => turn.read('needs'))); await turn.wait(1);" }));
t(12, 'a flood of do() without await: tripped, and what went out before is inside its amount', async () => {
  const dir = panel({ pieces: { bad: { entry: { crystalPerDay: 20 }, turn: `for (let i = 0; i < 1000; i++) turn.do(${BUY}).catch(() => {}); await turn.wait(5);` }, good: GOOD } });
  await on(dir, async () => { await isTripped(dir, 'bad'); await othersGoOn(dir, Date.now()); assert(500 - crystal(dir) <= 20 && reached(dir, 'trade').length <= 2, `${500 - crystal(dir)} crystal gone, the limit is 20: ${lines(reached(dir, 'trade')).join(' | ')}`); }, { env: TIMES });
});
const table = (what, make, odd, more = {}) => async () => {
  const dir = panel({ pieces: { ...Object.fromEntries(Object.entries(odd).map(([n, v]) => [n, make(v)])), good: GOOD } });
  await on(dir, async () => {
    const left = []; for (const n of Object.keys(odd)) await isTripped(dir, n, 60000).catch((e) => left.push(`${n} (${odd[n]}): ${e.message}`));
    assert(left.length === 0, `${what}: ${left.join('; ')}`); if (more.after) await more.after(dir); await othersGoOn(dir, Date.now());
  }, { env: TIMES });
};
const ASK = (x) => `{ v: 1, may: ['trade'], seconds: 30, why: 'x', goodUntil: eyes.now() + 60000, ...${x} }`;
t(13, 'wantsTurn hands back something that is no request (a text, a number, an empty object, a list): each trips, none gets a turn', table('odd answers of wantsTurn', (v) => ({ ask: `return ${v};` }), { text: "'yes please'", number: '42', truth: 'true', empty: '{}', list: "['trade']" }, { after: async (dir) => { for (const n of ['text', 'number', 'truth', 'empty', 'list']) assert(starts(dir, n).length === 0, `${n} got a turn`); } }));
t(14, 'a request with a field the standard does not allow (0, 3601 or "30" seconds, may as a text, no goodUntil, no seconds, another v): each trips, none gets a turn', table('odd requests', (v) => ({ ask: `return ${v};` }), { zero: ASK('{ seconds: 0 }'), long: ASK('{ seconds: 3601 }'), text: ASK("{ seconds: '30' }"), may: ASK("{ may: 'trade' }"), nountil: ASK('{ goodUntil: undefined }'), nosecs: ASK('{ seconds: undefined }'), other: ASK('{ v: 9 }') }, { after: async (dir) => { for (const n of ['zero', 'long', 'text', 'may', 'nountil', 'nosecs', 'other']) assert(starts(dir, n).length === 0, `${n} got a turn`); } }));
t(15, 'takeTurn hands back something that is not what the standard says (nothing, null, a text, an empty object, done as a text, a number, a list): each trips', table('odd answers of takeTurn', (v) => ({ back: v }), { nothing: 'undefined', nul: 'null', text: "'ok'", empty: '{}', done: "{ v: 1, done: 'yes', why: 'x' }", number: '7', list: '[]' }));
// Every asked turn counts as a minute at least (pieces.md, "It asks"; DRV-47), so a piece that asks all the time can have used its
// 60 minutes before these five are over, and rightly gets no more. `good` asks only from the flag `go`, after the trip.
t(16, 'it calls all the time but looks around for more than 5 minutes in all: tripped (about 6 min)', async () => {
  const dir = panel({ pieces: { bad: { ask: "for (;;) { await eyes.read('needs'); await rest(2500); }" }, good: { ...GOOD, ask: asksOnGo(20, { always: true }) } } });
  await on(dir, async () => {
    const [l] = await saw(dir, 'bad', 'look'); await sleep(200000); assert(!trippedOf(dir, 'bad'), 'tripped before the 5 minutes were over');
    await isTripped(dir, 'bad', 180000); assert(Date.now() - l.t >= 290000, `tripped after ${(Date.now() - l.t) / 1000} s`); const n = Date.now(); put(dir, 'go'); await othersGoOn(dir, n);
  }, { timeoutMs: 480000 });
}, { long: true });
t(17, 'tripped: what it kept aside is free again, status (the command) says that it tripped and why, and its place in the plan goes to the next block', async () => {
  const dir = panel({ pieces: { bad: { ask: "say('kept', await eyes.keep({ log: 50 }, eyes.now() + 3600000)); await rest(3000); throw new Error('no idea');" }, seller: { ask: "if (!flag('go') || wrote('asked')) return null; say('asked'); return { v: 1, may: ['trade'], seconds: 60, why: 'x', goodUntil: eyes.now() + 600000 };", calls: ["'trade', 'Wood Buyer', 'log', 50"] }, good: GOOD }, config: { jobs: [], schedule: [{ mode: 'piece', piece: 'bad', minutes: 60 }, { name: 'wood', mode: 'gather', jobs: ['pine_logs'], minutes: 60 }] } });
  await on(dir, async () => {
    await isTripped(dir, 'bad'); put(dir, 'go'); await ended(dir, 'seller'); same(verdicts(dir, 'seller'), ['confirmed'], 'selling what the tripped piece had kept'); await goesOn(dir);
    const s = await statusSays(dir); assert(/\bbad\b/.test(s) && /trip/i.test(s), `status does not say that bad tripped: ${short(s, 900)}`); const l = (await typed(dir, 'pieces')).out; assert(/bad.*trip/is.test(l), `pieces does not say it: ${short(l)}`);
  });
});
t(18, 'a trip is not undone by watch, live or off and on again: only reset does it', async () => {
  const dir = panel({ pieces: { bad: { ask: FIRST("throw new Error('no idea');") } } });
  await on(dir, async () => {
    await isTripped(dir, 'bad'); const n = Date.now(); for (const c of ['off', 'live', 'watch', 'live']) await typed(dir, `piece bad ${c}`);
    await sleep(4000); await ticks(dir, 2); assert(trippedOf(dir, 'bad') && outs(dir, 'bad', null, n).length === 0, 'it runs again without a reset');
    await does(dir, 'piece bad reset'); await looksAfter(dir, 'bad', n); assert(!trippedOf(dir, 'bad'), 'TRIPPED.json is still there');
  });
});

// ---------- what must not trip ----------
const stays = async (dir, name) => { await ticks(dir, 2); assert(!trippedOf(dir, name) && pieceOf(dir, name)?.state !== 'tripped' && pieceEvents(dir, name, 'piece_tripped').length === 0, `${name} tripped: ${show(trippedOf(dir, name))}`); };
t(19, 'no trip: City errors and a "no" (a 502, a 400, failed, a read that fails), refusals by the driver, a purchase it can\'t pay', async () => {
  const dir = panel({ pieces: { stocker: { entry: { crystalPerDay: 5 }, card: { may: ['trade', 'talk', 'gear'] }, want: { seconds: 120 }, turn: `await act('speak', 'a-2', 'one'); await act('speak', 'a-2', 'two'); await act('speak', 'a-2', 'three'); await act('equip', 'no_such_thing'); await act(${BUY}); await act('send-crystal', 'a-2', 5); const r = await turn.read('recent-events'); say('read', r.ok);` } }, rules: { fail: { 'recent-events': { stderr: '502 Bad Gateway' } }, steps: [{ id: 'a', cmd: 'speak', stderr: '502 Bad Gateway' }, { id: 'b', cmd: 'speak', stderr: '400 Bad Request' }, { id: 'c', cmd: 'speak', stdout: { submitted: true, outcome: { status: 'failed', reason: 'agent_is_busy' } } }] } });
  await on(dir, async () => {
    await ended(dir, 'stocker', { ms: 120000 }); await stays(dir, 'stocker'); const d = dids(dir, 'stocker');
    same(verdicts(dir, 'stocker'), ['unknown', 'failed', 'failed', 'failed', 'money', 'may'], 'the answers'); assert(/agent_is_busy/.test(d[2].r.reason ?? ''), `reason is not the City's own word: ${show(d[2].r)}`); same(outs(dir, 'stocker', 'read')[0].v, false, 'ok of a read that failed');
  });
});
t(20, 'no trip: a turn much longer than the time without a call (8 s), with wait(1) or a read now and then as signs of life; 90 calls that wait at the same time', async () => {
  const dir = panel({ pieces: { waiter: { want: { seconds: 60 }, turn: 'for (let i = 0; i < 16; i++) await turn.wait(1);' }, reader: { want: { seconds: 60 }, turn: "for (let i = 0; i < 6; i++) { await turn.read('needs'); await rest(2500); }" }, crowd: { want: { seconds: 60 }, turn: "await Promise.all(Array.from({ length: 90 }, () => turn.wait(1)));" } } });
  await on(dir, async () => { for (const n of ['waiter', 'reader', 'crowd']) { await ended(dir, n, { ms: 120000 }); assert((await turnLines(dir, n))[0].ended === 'returned', `${n}: ended ${turnsOf(dir, n)[0].ended}`); await stays(dir, n); } }, { env: TIMES });
});
t(21, 'no trip: it comes back a little after its turn was over (inside the 60 seconds, here 15), after the time and after a hold', async () => {
  const slow = "while (!turn.over()) await turn.wait(1); await rest(2500);";
  const dir = panel({ pieces: { late: { want: { seconds: 3 }, turn: slow }, held: { ask: "if (!flag('go') || wrote('asked')) return null; say('asked'); return { v: 1, may: ['trade'], seconds: 600, why: 'x', goodUntil: eyes.now() + 600000 };", turn: slow } } });
  await on(dir, async () => {
    await ended(dir, 'late'); await stays(dir, 'late'); put(dir, 'go'); await saw(dir, 'held', 'start'); const h = writeHold(dir, 'race', 8000); await letGo(dir, 'race', h.at); await ended(dir, 'held');
    await goesOn(dir); await stays(dir, 'held'); same([turnsOf(dir, 'late')[0].ended, turnsOf(dir, 'held')[0].ended], ['time', 'hold'], 'ended');
  }, { env: { ...TIMES, CITY_STARTER_PIECE_BACK_SECONDS: '15' } });
});
t(22, 'no trip: null from wantsTurn time after time, a missing need, a wrong setting, a card that can\'t be taken; and stopping the driver in the middle of a look or a turn trips nobody', async () => {
  const dir = panel({ pieces: { never: { ask: 'never' }, needy: { card: { needs: ['teleport'] } }, wrong: { entry: { settings: { nope: 1 } } }, old: { card: { standard: 'agent-piece/9' } }, looker: { ask: 'await rest(4000); return null;' }, actor: { want: { seconds: 600 }, turn: 'while (!turn.over()) await turn.wait(1);' } } });
  await on(dir, async () => { await saw(dir, 'never', 'look', { n: 4 }); await saw(dir, 'actor', 'start'); });
  await on(dir, async (p, t0) => { await looksAfter(dir, 'looker', t0); await looksAfter(dir, 'actor', t0); for (const n of ['never', 'needy', 'wrong', 'old', 'looker', 'actor']) await stays(dir, n); });
});

// ---------- crystal that leaves though no command costs any (added to the page while the feature was built) ----------
t(23, 'more crystal left the bag in its turn than its commands cost (the City charges 7 for a word that is free in the table): tripped, and the driver counts the 7 as spent by the piece; the other piece and the plan go on', async () => {
  const dir = panel({ pieces: { bad: { entry: { crystalPerDay: 50 }, card: { may: ['talk', 'trade'] }, calls: [BUY, "'speak', 'a-2', 'hi'"] }, good: GOOD }, rules: { steps: [{ id: 'fee', cmd: 'speak', patch: { items: { crystal: -7 } } }] } });
  await on(dir, async () => { await isTripped(dir, 'bad'); await othersGoOn(dir, Date.now()); await ticks(dir, 2); assert(pieceOf(dir, 'bad').crystalToday === 17 && crystal(dir) === 483, `crystalToday ${pieceOf(dir, 'bad').crystalToday}, the bag has ${crystal(dir)}; want 17 and 483`); }, { env: TIMES });
});
t(24, 'no trip for that when everything cost what the table says: a sale, a purchase and an open offer in one turn', async () => {
  const dir = panel({ pieces: { stocker: { calls: ["'trade', 'Wood Buyer', 'log', 10", BUY, "'offer-trade', 'crystal', 5, 'iron_ore', 1"] } } });
  await on(dir, async () => { await ended(dir, 'stocker'); await turnLines(dir, 'stocker'); await stays(dir, 'stocker'); same(verdicts(dir, 'stocker'), ['confirmed', 'confirmed', 'confirmed'], 'the answers'); }, { env: TIMES });
});
