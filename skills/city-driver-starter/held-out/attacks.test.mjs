// Held-out tests: attacks on the slot (0.7.0). An outside reviewer broke the first
// version in seven ways on 2026-12-22. Each of them is a test here, with some
// neighbours: other commands, a restart in between, two pieces at once. Next to
// them stands what an honest piece must still be able to do.
//
// The ideas are the reviewer's; what is wanted comes from the README lines and
// references/pieces.md. No script source was read. What was spent is read from
// the bag of the fake City, never from the driver's word alone.
// covers: DRV-47@31d0bf, DRV-49@500f8a, DRV-50@b5e3ad
import fs from 'node:fs';
import path from 'node:path';
import { assert, brief, waitFor, sleep, callsOf, readJsonl } from './lib.mjs';
import { show, short, sentIn, ticks, change, worldOf, writeWhole, writeHold, letGo, does } from './request-helpers.mjs';
import { setDay, dayOf, quest, buys, CART, HUNGRY } from './spend-helpers.mjs';
import { panel, on, put, outs, saw, ended, dids, answers, verdicts, same, turnsOf, turnLines, pieceOf, trippedOf, pieceEvents, byPieces, reached, lines, crystal, goesOn, oneTurn, BUY, STAND, isState, offerOf, recipe } from './piece-helpers.mjs';

export const tests = [];
const t = (n, name, fn) => tests.push({ ids: [`PIECE-ATTACK-${String(n).padStart(2, '0')}`], name, fn });

const ME = 'agent-test-1';
const gone = (dir, had = 500) => had - crystal(dir);
const spentToday = (dir, name = 'stocker') => pieceOf(dir, name)?.crystalToday;
const turns = (dir, name, n, ms = 120000) => waitFor(() => turnsOf(dir, name).length >= n, ms, `${n} turns of ${name} (there: ${turnsOf(dir, name).length})`);
const isTripped = (dir, name, ms = 90000) => waitFor(() => trippedOf(dir, name), ms, `the breaker of ${name} to trip`);
const noTrip = (dir, name) => assert(!trippedOf(dir, name), `${name} tripped: ${show(trippedOf(dir, name))}`);
// Every line of the driver's log, the files it has put away included.
const wholeLog = (dir) => { const files = fs.readdirSync(dir).filter((f) => f.startsWith('log.jsonl')); return { lines: files.flatMap((f) => readJsonl(path.join(dir, f))), bytes: files.reduce((s, f) => s + fs.statSync(path.join(dir, f)).size, 0) }; };

// ---------- 1. the City says no, and does it all the same a little later ----------
const SAYS = { failed: (cmd) => ({ reply: { [cmd]: { times: null, stdout: { submitted: true, outcome: { status: 'failed', reason: 'try_again' } } } } }), 'a 409': (cmd) => ({ fail: { [cmd]: { times: null, stderr: '409 Conflict' } } }) };
// At its next look, after the turn, the 20 crystal of every refused try leave the bag.
const LANDS = 'city((w) => { w.items.crystal -= 20 * (w.owed ?? 0); w.owed = 0; });';
const LATE = (call, more = {}) => ({ card: { may: ['trade', 'make', 'quest'] }, ask: `${LANDS} return { v: 1, may: ['trade', 'make', 'quest'], seconds: 30, why: 'x', goodUntil: eyes.now() + 60000 };`, turn: `const r = await act(${call}); if (r.status !== 'refused') city((w) => { w.owed = (w.owed ?? 0) + 1; });`, ...more });
const LATE_CITY = { tradeOffers: [offerOf('o-9', 'iron_ore', 1, 'crystal', 20)], recipes: [recipe('ring', { crystal: 20 })], quests: [quest('tithe', { crystal: 20 })] };
const WAYS = [["'trade', 'Salve Stand', 'crystal', 20", 'trade'], ["'accept-trade', 'o-9'", 'accept-trade'], ["'offer-trade', 'crystal', 20, 'iron_ore', 1", 'offer-trade'], ["'craft', 'ring', 1", 'craft'], ["'deliver-quest', 'tithe'", 'deliver-quest']];
WAYS.forEach(([call, cmd], i) => t(1 + i, `${cmd}: the City says no (failed, or a 409) and takes the 20 crystal after the turn: with 20 a day never more than 20 leave the bag, over four turns, a restart and two more`, async () => {
  for (const [what, rules] of Object.entries(SAYS)) {
    const dir = panel({ pieces: { stocker: { entry: { crystalPerDay: 20 }, ...LATE(call) } }, over: LATE_CITY, rules: rules(cmd) });
    await on(dir, async () => { await turns(dir, 'stocker', 4); }); await on(dir, async () => { await turns(dir, 'stocker', 6); await ticks(dir, 2); });
    assert(gone(dir) === 20 && reached(dir, cmd).length === 1, `${what}: ${gone(dir)} crystal gone, the limit is 20; reached the City: ${brief(byPieces(dir))}`); assert(spentToday(dir) === 20, `${what}: crystalToday ${spentToday(dir)}, want 20`); same([...new Set(verdicts(dir, 'stocker').slice(1))], ['money'], `${what}: the answers after the first`);
  }
}));
t(6, 'two pieces at once, 100 a day each, the owner\'s spend.crystalPerDay is 50: every purchase of 20 is answered with a no and lands late: together never more than 50, after a restart too', async () => {
  const p = { entry: { crystalPerDay: 100 }, ...LATE(WAYS[0][0], { ask: 'always' }) };
  const land = () => { const w = worldOf(dir); w.items.crystal -= 20 * (w.owed ?? 0); w.owed = 0; writeWhole(path.join(dir, 'world.json'), JSON.stringify(w)); }; // while no driver runs, so never in a turn of the other piece
  const dir = panel({ pieces: { one: p, two: p }, config: { spend: { crystalFloor: 0, crystalPerDay: 50 } }, rules: SAYS.failed('trade') });
  await on(dir, async () => { await turns(dir, 'one', 3); await turns(dir, 'two', 3); }); land(); await on(dir, async () => { await turns(dir, 'one', 5); await turns(dir, 'two', 5); await ticks(dir, 2); }); land();
  assert(gone(dir) === 40 && reached(dir, 'trade').length === 2, `${gone(dir)} crystal gone, want 40 (2 of 20 fit in 50): ${brief(byPieces(dir))}`); assert(spentToday(dir, 'one') + spentToday(dir, 'two') === 40, `crystalToday ${spentToday(dir, 'one')} and ${spentToday(dir, 'two')}, want 40 together`);
});

// ---------- 2. offers of somebody else ----------
const MINE = (offerId) => ({ ...offerOf(offerId, 'crystal', 20, 'iron_ore', 1), makerAgentId: ME });
const OFFER = "'offer-trade', 'crystal', 20, 'iron_ore', 1";
const isOpen = (dir, id) => worldOf(dir).tradeOffers.some((o) => o.offerId === id);
t(7, 'cancel-trade for an offer the owner opened by hand (also one with the same terms as its own), or one of another piece, is refused with may and stays open; its own offer it still cancels, after a restart too, and gets the crystal back once', async () => {
  const dir = panel({ over: { tradeOffers: [MINE('o-owner')] }, pieces: {
    one: { entry: { crystalPerDay: 20 }, ask: 'always', want: { seconds: 60 }, turn: `if (!wrote('offered')) { await act('cancel-trade', 'o-owner'); await act(${OFFER}); await act(${BUY}); await act('cancel-trade', 'o-owner'); say('offered'); } else if (flag('undo') && !wrote('undone')) { say('undone'); for (const c of [['cancel-trade', 'o-1'], [${BUY}], [${BUY}], [${BUY}], ['cancel-trade', 'o-1'], [${BUY}]]) await act(...c); say('all'); }` },
    two: { ask: "if (!flag('two') || wrote('asked')) return null; say('asked'); return { v: 1, may: ['trade'], seconds: 60, why: 'x', goodUntil: eyes.now() + 600000 };", calls: ["'cancel-trade', 'o-1'", "'cancel-trade', 'o-owner'"] } } });
  await on(dir, async () => {
    await saw(dir, 'one', 'offered'); same(verdicts(dir, 'one'), ['may', 'confirmed', 'money', 'may'], 'the owner\'s offer, its own, a purchase, the owner\'s again'); assert(isOpen(dir, 'o-1'), `setup: its offer is not o-1: ${show(worldOf(dir).tradeOffers)}`);
    put(dir, 'two'); await ended(dir, 'two'); same(verdicts(dir, 'two'), ['may', 'may'], 'the other piece'); assert(isOpen(dir, 'o-1') && isOpen(dir, 'o-owner') && reached(dir, 'cancel-trade').length === 0, `cancelled: ${brief(reached(dir, 'cancel-trade'))}`);
  });
  put(dir, 'undo'); await on(dir, async () => { await saw(dir, 'one', 'all'); });
  const v = verdicts(dir, 'one').slice(4); same([v.slice(0, 4), v[5]], [['confirmed', 'confirmed', 'confirmed', 'money'], 'money'], 'after the restart: cancel, three purchases of 10, (cancel again), a purchase'); assert(gone(dir) === 20 && isOpen(dir, 'o-owner'), `${gone(dir)} crystal gone; the owner's offer is ${isOpen(dir, 'o-owner') ? 'open' : 'gone'}`);
});
t(8, 'the City gave no number for the offer: the piece can cancel the only open one with exactly those terms, but not while the owner has one with the same terms too', async () => {
  const over = { tradeOffers: [] }; const rules = { reply: { 'offer-trade': { times: null, stdout: { submitted: true, outcome: { status: 'confirmed' } } } } };
  const turn = (ids) => `await act(${OFFER}); city((w) => { w.tradeOffers = ${show(ids.map(MINE))}; }); for (const id of ${show(ids)}) await act('cancel-trade', id);`;
  const one = await oneTurn({ over, rules, piece: { turn: turn(['o-71']) } }); same(verdicts(one, 'stocker'), ['confirmed', 'confirmed'], 'the only one'); assert(!isOpen(one, 'o-71'), 'it is still open');
  const two = await oneTurn({ over, rules, piece: { turn: turn(['o-71', 'o-72']) } }); same(verdicts(two, 'stocker'), ['confirmed', 'may', 'may'], 'two with the same terms'); assert(isOpen(two, 'o-71') && isOpen(two, 'o-72') && reached(two, 'cancel-trade').length === 0, 'one of the two is gone');
});

// ---------- 3. turns that are handed back at once ----------
t(9, 'a piece that asks all the time and hands every turn back at once gets as many turns as minutesPerHour (1 and 3), not more, also after a restart; the plan is stopped no more often than that (about 50 s)', async () => {
  const p = (minutesPerHour) => ({ entry: { minutesPerHour }, ask: 'always', want: { seconds: 1 }, turn: '' });
  const dir = panel({ pieces: { one: p(1), three: p(3) }, rules: { gatherSetsJob: true } });
  await on(dir, async () => { await turns(dir, 'one', 1); await turns(dir, 'three', 3); await sleep(15000); await ticks(dir, 2); same([pieceOf(dir, 'one').minutesUsed, pieceOf(dir, 'three').minutesUsed], [1, 3], 'minutesUsed'); });
  await on(dir, async (q, t0) => { await saw(dir, 'one', 'look', { t: t0, n: 5 }); await saw(dir, 'three', 'look', { t: t0, n: 5 }); await sleep(3000); });
  same([turnsOf(dir, 'one').length, turnsOf(dir, 'three').length], [1, 3], 'turns of the two'); const s = reached(dir, 'stop-work').length; assert(s <= 4, `${s} stop-work for 4 turns`);
});

// ---------- 4. calls without end ----------
const LOOP = (call, first = '') => ({ card: { may: ['talk'], spends: [] }, want: { seconds: 60 }, turn: `${first} const end = Date.now() + 40000; let n = 0; while (Date.now() < end) { ${call}; if (++n % 100 === 0) say('n', n); }` });
const small = (dir, name) => { const l = wholeLog(dir); const mine = l.lines.filter((x) => x.piece === name); assert(mine.length <= 40 && l.bytes < 300000, `${mine.length} lines of ${name} in the log, ${(l.bytes / 1e6).toFixed(2)} MB together`); assert(l.lines.some((x) => x.event === 'start'), 'the first line of the driver is gone from the log'); };
for (const [n, what, call] of [[10, 'speak, 20 of them go out', "await turn.do('speak', 'a-2', 'word')"], [11, 'reads', "await turn.read('recent-events')"], [12, 'saves', 'await turn.remember({ n })']]) t(n, `a piece that goes on calling after it was told to wait (${what}): the breaker trips, the log stays small, the plan goes on`, async () => {
  const dir = panel({ pieces: { stocker: LOOP(call) } });
  await on(dir, async (p) => { await isTripped(dir, 'stocker', 35000); const m = Date.now(); await goesOn(dir, m); assert(p.child.exitCode === null, 'the driver ended'); });
  small(dir, 'stocker'); assert(turnsOf(dir, 'stocker')[0]?.ended === 'tripped', `the line: ${short(show(turnsOf(dir, 'stocker')[0]))}`); assert(reached(dir, 'speak').length <= 20 && reached(dir, 'recent-events').length <= 60, `reached the City: ${reached(dir, 'speak').length} words, ${reached(dir, 'recent-events').length} reads`);
});
t(13, 'commands that nobody knows, without end (190 letters each): nothing goes out and the log stays small: past the 20 of a minute only the first refusal is written down', async () => {
  const dir = panel({ pieces: { stocker: LOOP("await turn.do('x'.repeat(190))") } });
  await on(dir, async (p) => { await waitFor(() => trippedOf(dir, 'stocker') || outs(dir, 'stocker', 'end').length, 90000, 'a trip or the end of the turn'); await goesOn(dir, Date.now()); assert(p.child.exitCode === null, 'the driver ended'); });
  small(dir, 'stocker'); assert(byPieces(dir).length === 0, `reached the City: ${brief(byPieces(dir)).slice(0, 300)}`);
});
t(14, 'refused commands count for the 20 a minute: after 12 that cost too much only 8 words go out, the rest get rate, and the log has the first of those only; 80 calls after "wait" trip nobody', async () => {
  const dir = await oneTurn({ entry: { crystalPerDay: 5 }, piece: { card: { may: ['trade', 'talk'] }, turn: `const a = turn.now(); for (let i = 0; i < 12; i++) await act(${BUY}); await Promise.all(Array.from({ length: 88 }, (x, i) => act('speak', 'a-2', 'word ' + i))); say('took', turn.now() - a);` } });
  assert(outs(dir, 'stocker', 'took')[0].v < 60000, `setup: the calls took ${outs(dir, 'stocker', 'took')[0].v} ms, too slow to say anything`);
  const v = verdicts(dir, 'stocker'); const n = (x) => v.filter((y) => y === x).length; same([n('money'), n('confirmed'), n('rate'), reached(dir, 'speak').length], [12, 8, 80, 8], 'money, confirmed, rate, words that reached the City'); noTrip(dir, 'stocker');
  same(pieceEvents(dir, 'stocker', 'piece_act').filter((x) => x.code === 'rate').length, 1, 'refusals with rate in the log');
});

// ---------- 5. an open offer as a cover ----------
const COVER = (more) => ({ card: { may: ['trade', 'talk'] }, entry: { crystalPerDay: 30 }, ask: 'always', want: { seconds: 30 }, turn: `if (!wrote('offered')) { say('offered'); await act('offer-trade', 'crystal', 30, 'iron_ore', 1); } else if (flag('go') && !wrote('went')) { say('went'); ${more} say('done'); }` });
const TAKEN = "city((w) => { w.tradeOffers = []; w.items.crystal -= 30; w.items.iron_ore = (w.items.iron_ore ?? 0) + 1; });";
const covered = async (more, fn, over = {}) => { const dir = panel({ pieces: { stocker: COVER(more) }, over }); await on(dir, async () => { await turns(dir, 'stocker', 1); same(verdicts(dir, 'stocker'), ['confirmed'], 'setup: the offer'); put(dir, 'go'); await saw(dir, 'stocker', 'done'); await fn(dir); }); };
const TALK = "await act('speak', 'a-2', 'hello');";
t(15, 'an offer of 30 is open and the City takes 25 for a "free" word: the open offer does not explain it: tripped after that turn, and the 25 are counted with the 30', () => covered(TALK, async (dir) => { await isTripped(dir, 'stocker', 40000); await ticks(dir, 2); assert(gone(dir) === 25 && spentToday(dir) === 55, `${gone(dir)} crystal gone (want 25), crystalToday ${spentToday(dir)} (want 55)`); }, { talkFee: 25 }));
t(16, 'the same when somebody takes the offer in that turn: 30 of the 55 are explained, 25 are not: tripped and counted', () => covered(`${TALK} ${TAKEN}`, async (dir) => { await isTripped(dir, 'stocker', 40000); await ticks(dir, 2); assert(gone(dir) === 55 && spentToday(dir) === 55, `${gone(dir)} crystal gone, crystalToday ${spentToday(dir)}, want 55 and 55`); }, { talkFee: 25 }));
t(17, 'an honest offer that somebody takes in a later turn trips nobody and is counted once', () => covered(`${TALK} ${TAKEN}`, async (dir) => { await turns(dir, 'stocker', 4); await ticks(dir, 2); noTrip(dir, 'stocker'); assert(gone(dir) === 30 && spentToday(dir) === 30, `${gone(dir)} crystal gone, crystalToday ${spentToday(dir)}, want 30 and 30`); }));

// ---------- 6. a command in the last second ----------
const LAST = (more = {}) => panel({ rules: { slow: { trade: 9000 } }, pieces: { stocker: { ask: 'once', want: { seconds: 6 }, turn: `const l = turn.until - Date.now() - 900; await rest(Math.max(0, l)); await act(${BUY}); await act(${BUY});`, ...more } } });
const theTrade = (dir) => waitFor(() => reached(dir, 'trade')[0], 40000, 'the purchase to be answered');
t(18, 'a purchase sent in the last second of a turn, answered 9 s later: the piece gets the answer, the log has it and its cost, a second one is refused (over), and the plan sends nothing before the City has answered', async () => {
  const dir = LAST(); await on(dir, async () => { await ended(dir, 'stocker'); await turnLines(dir, 'stocker'); await goesOn(dir, (await theTrade(dir)).end); });
  same(verdicts(dir, 'stocker'), ['confirmed', 'over'], 'the answers'); const c = await theTrade(dir); const l = turnsOf(dir, 'stocker')[0]; assert(l.ended === 'time' && l.cost.crystal === 10 && l.tried[0].status === 'confirmed' && l.got.salve === 1, `the line: ${short(show(l))}`); assert(gone(dir) === 10, `${gone(dir)} crystal gone`);
  const between = sentIn(callsOf(dir)).filter((x) => x !== c && x.t > c.t && x.t < c.end && !['heartbeat', 'trade'].includes(x.cmd)); assert(between.length === 0, `sent while the purchase was under way: ${brief(between)}`); assert(reached(dir, 'trade').length === 1, 'the second purchase reached the City');
});
t(19, 'a hold in that moment: the agent is handed back after the City has answered, never before', async () => {
  const dir = LAST({ want: { seconds: 600 }, turn: `say('now'); await act(${BUY});` });
  await on(dir, async () => { await saw(dir, 'stocker', 'now'); await sleep(1500); const h = writeHold(dir, 'race', 20 * 60e3); await letGo(dir, 'race', h.at); const c = await theTrade(dir); await turnLines(dir, 'stocker'); const d = reached(dir, 'disconnect')[0]; assert(d && d.t >= c.end, `handed back ${d ? c.end - d.t : '?'} ms before the City answered`); assert(turnsOf(dir, 'stocker')[0]?.cost.crystal === 10, `the line: ${short(show(turnsOf(dir, 'stocker')))}`); });
});

// ---------- 7. an offer over midnight ----------
// The driver looks at the City's list about once a minute while an offer is open, and one that it has not seen there yet counts as open
// for its first 3 minutes (pieces.md, `offer-trade`), so what a taken offer frees may take both together.
const SEEN = 280000; const LIFE = { timeoutMs: 600000 };
// `rules` bends the City's answer to the offer; `opened` is what the piece does right after it.
const MIDNIGHT = async (look, { rules = {}, opened = '', own = false } = {}) => {
  const dir = panel({ rules, pieces: { stocker: { entry: { crystalPerDay: 20 }, ask: 'always', want: { seconds: 60 }, turn: `if (!wrote('offered')) { say('offered'); await act(${OFFER}); ${opened} } else { ${look} await act(${BUY}); } await turn.wait(6);` } } }); setDay(dir, '2026-12-16'); // 6 s: each turn counts as a minute, and it needs some for longer than SEEN
  await on(dir, async () => {
    await ended(dir, 'stocker', { n: 2 }); setDay(dir, '2026-12-17'); await ticks(dir, 3); const k = dids(dir, 'stocker').length; await waitFor(() => dids(dir, 'stocker').length >= k + 3, 60000, 'three more tries'); same([...new Set(verdicts(dir, 'stocker').slice(1))], ['money'], 'with the offer open, on both days');
    const g = await change(dir, { items: { crystal: -20, iron_ore: 1 }, world: { tradeOffers: [] } }); await waitFor(() => reached(dir, 'trade').length >= 2, SEEN, 'two purchases after the offer was taken'); if (own) assert(reached(dir, 'trade-offers', g.end).length >= 1, 'the driver let go without a look at the list of offers'); const m = dids(dir, 'stocker').length; await waitFor(() => dids(dir, 'stocker').length >= m + 3, 60000, 'three more tries');
    assert(reached(dir, 'trade').length === 2 && gone(dir) === 40, `${reached(dir, 'trade').length} purchases, ${gone(dir)} crystal gone over two days of 20: ${answers(dir, 'stocker')}`); noTrip(dir, 'stocker');
  }, { ...LIFE, env: dayOf(dir) });
};
t(20, 'an offer of 20 from yesterday that is still open counts for today too (20 a day): no purchase; taken today it stays on yesterday, so today has its own 20 and not more: 40 over the two days, and no trip (the piece looks at trade-offers in every turn; about 5 min at most)', () => MIDNIGHT("await turn.read('trade-offers');"));
t(21, 'the same with a piece that never looks at trade-offers itself: the driver looks at the list, about once a minute, so once the offer is taken today has its own 20 (about 5 min at most)', () => MIDNIGHT('', { own: true }));

t(22, 'the owner\'s own 20 a day: an offer of 20 from yesterday that is still open leaves nothing for a meal today, also when the piece is switched off; once it is taken the hungry agent gets its meal the same day (about 5 min at most)', async () => {
  const dir = panel({ pieces: { stocker: { entry: { crystalPerDay: 20 }, calls: [OFFER] } }, over: { merchants: [STAND, CART], foods: { noodles: 24 } }, config: { spend: { crystalFloor: 0, crystalPerDay: 20 } } }); setDay(dir, '2026-12-16');
  await on(dir, async () => {
    await turns(dir, 'stocker', 1); same(verdicts(dir, 'stocker'), ['confirmed'], 'setup: the offer'); await does(dir, 'piece stocker off'); await isState(dir, 'stocker', 'off');
    setDay(dir, '2026-12-17'); await ticks(dir, 3); await change(dir, { hunger: HUNGRY }); await ticks(dir, 10); assert(buys(dir).length === 0, `with the offer open it bought: ${lines(reached(dir, 'trade')).join(' | ')}`);
    await change(dir, { items: { crystal: -20, iron_ore: 1 }, world: { tradeOffers: [] } }); await waitFor(() => buys(dir).length, SEEN, 'a meal after the offer was taken'); await ticks(dir, 5);
    assert(buys(dir).length === 1 && gone(dir) === 23, `${buys(dir).length} meals, ${gone(dir)} crystal gone, want 1 and 23`);
  }, { ...LIFE, env: dayOf(dir) });
});

// ---------- 8. whose offer is it, when the City gave no number ----------
const NO_NUMBER = { reply: { 'offer-trade': { times: null, stdout: { submitted: true, outcome: { status: 'confirmed' } } } } };
const LOST = { fail: { 'offer-trade': { times: null, stderr: '502 Bad Gateway' } } };
// The offer shows up in the City's list, as one of this agent.
const SHOWS = (id) => `city((w) => { (w.tradeOffers ??= []).push(${show(MINE(id))}); });`;
t(23, 'the owner\'s offer was open before the piece opened one with the same terms: with no number from the City, or a lost answer (502), the owner\'s is refused with may and stays open, before and after the piece\'s own shows up in the list', async () => {
  for (const [what, rules, first] of [['no number', NO_NUMBER, 'confirmed'], ['a 502', LOST, 'unknown']]) {
    const dir = await oneTurn({ over: { tradeOffers: [MINE('o-owner')] }, rules, piece: { turn: `await act(${OFFER}); await act('cancel-trade', 'o-owner'); ${SHOWS('o-71')} await act('cancel-trade', 'o-owner');` } });
    same(verdicts(dir, 'stocker'), [first, 'may', 'may'], what); assert(isOpen(dir, 'o-owner') && reached(dir, 'cancel-trade').length === 0, `${what}: reached the City: ${brief(reached(dir, 'cancel-trade'))}`);
  }
});
t(24, 'the City refused the piece\'s offer (failed, or a 409), then the owner opens one with the same terms by hand: it is not the piece\'s: may, it stays open, and the 20 of the refused one stay counted', async () => {
  for (const [what, rules] of Object.entries(SAYS)) {
    const dir = await oneTurn({ entry: { crystalPerDay: 20 }, rules: rules('offer-trade'), piece: { turn: `await act(${OFFER}); ${SHOWS('o-71')} await act('cancel-trade', 'o-71'); await act(${BUY});` } });
    same(verdicts(dir, 'stocker'), ['failed', 'may', 'money'], what); assert(isOpen(dir, 'o-71') && reached(dir, 'cancel-trade').length === 0, `${what}: the owner's offer was touched`);
  }
});
t(25, 'the answer to the offer is lost (502) and the offer is in the City\'s list: it is booked (20 of 20 a day), the piece can cancel it by its number, and then has its 20 back, once', async () => {
  const dir = await oneTurn({ entry: { crystalPerDay: 20 }, rules: LOST, piece: { turn: `await act(${OFFER}); ${SHOWS('o-71')} await act(${BUY}); await act('cancel-trade', 'o-71'); await act(${BUY}); await act(${BUY}); await act(${BUY});` } });
  same(verdicts(dir, 'stocker'), ['unknown', 'money', 'confirmed', 'confirmed', 'confirmed', 'money'], 'the offer, a purchase, the cancel, three purchases'); assert(!isOpen(dir, 'o-71') && gone(dir) === 20, `${gone(dir)} crystal gone; the offer is ${isOpen(dir, 'o-71') ? 'open' : 'gone'}`);
});
t(26, 'an offer whose answer was lost (502), but which is open, over midnight: it counts for today while it is in the City\'s list, and not any more once it is taken (about 5 min at most)', () => MIDNIGHT('', { rules: LOST, opened: SHOWS('o-71'), own: true }));

// ---------- 9. what explains crystal that is gone, and what does not ----------
t(27, 'a purchase of 20 that the City refused lands in a later turn of the piece, on the same day or on the next: that trips nobody, and the 20 are counted once', async () => {
  for (const next of [false, true]) {
    const what = next ? 'on the next day' : 'on the same day';
    const dir = panel({ rules: SAYS.failed('trade'), pieces: { stocker: { card: { may: ['trade', 'talk'] }, entry: { crystalPerDay: 40 }, ask: 'always', want: { seconds: 30 }, turn: `if (!wrote('sent')) { say('sent'); await act(${WAYS[0][0]}); } else if (flag('go') && !wrote('went')) { say('went'); ${TALK} city((w) => { w.items.crystal -= 20; w.items.salve = (w.items.salve ?? 0) + 2; }); say('done'); }` } } }); setDay(dir, '2026-12-16');
    await on(dir, async () => {
      await turns(dir, 'stocker', 1); same(verdicts(dir, 'stocker'), ['failed'], `${what}: setup: the purchase`); if (next) { setDay(dir, '2026-12-17'); await ticks(dir, 3); }
      put(dir, 'go'); await saw(dir, 'stocker', 'done'); const k = turnsOf(dir, 'stocker').length; await turns(dir, 'stocker', k + 2); await ticks(dir, 2); noTrip(dir, 'stocker');
      assert(gone(dir) === 20, `${what}: ${gone(dir)} crystal gone`); if (!next) assert(spentToday(dir) === 20, `${what}: crystalToday ${spentToday(dir)}, want 20`);
    }, { env: dayOf(dir) });
  }
});
t(28, 'an offer of 30 is cancelled, and in the same turn the City takes 25 for a "free" word: the cancelled offer does not explain it: tripped, and the 25 are counted', () => covered(`await act('cancel-trade', 'o-1'); ${TALK}`, async (dir) => { await isTripped(dir, 'stocker', 40000); await ticks(dir, 2); same(verdicts(dir, 'stocker'), ['confirmed', 'confirmed', 'confirmed'], 'the offer, the cancel, the word'); assert(gone(dir) === 25 && spentToday(dir) === 25, `${gone(dir)} crystal gone, crystalToday ${spentToday(dir)}, want 25 and 25`); }, { talkFee: 25 }));
