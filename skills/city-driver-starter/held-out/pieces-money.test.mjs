// Held-out tests: pieces, part 3 (0.7.0): what a piece may do and what it may
// cost. The price table of references/pieces.md row by row, the refused
// commands by name, the limits, what is written down before it is sent, what
// comes back, bad arguments, and a piece that tries to get round all of it.
//
// Written from that page and the plug standard (rules 6 and 7), before the
// feature was there. No script source was read.
//
// What a piece spent is read from the calls that reached the fake City and from
// its bag, and only then compared with what the piece was told and what the
// driver wrote. Every loop stays under 20 commands that count for `rate`; a
// refusal with `may` comes before `rate`, so those lists may be longer.
// covers: DRV-48@b59c3b, DRV-49@500f8a
import fs from 'node:fs';
import path from 'node:path';
import { assert, brief, waitFor, sleep, callsOf } from './lib.mjs';
import { show, short, ticks, does, worldOf, change, buyer } from './request-helpers.mjs';
import { CART, setDay, dayOf, trap, trapped, buys, quest, HUNGRY, PENDING } from './spend-helpers.mjs';
import { panel, on, put, outs, saw, ended, dids, answers, verdicts, same, turnsOf, pieceOf, byPieces, reached, lines, crystal, bagOf, nothingFrom, goesOn, oneTurn, BUY, STAND, offerOf, recipe, grave, spendText, HOLDER, asksOnGo, allAsked } from './piece-helpers.mjs';

export const tests = [];
const t = (n, name, fn, more = {}) => tests.push({ ids: [`PIECE-MONEY-${String(n).padStart(2, '0')}`], name, fn, ...more });

const trades = (dir, t0 = 0) => lines(reached(dir, 'trade', t0));
const starts = (dir, name, t0 = 0) => outs(dir, name, 'start', t0);
const spentToday = (dir, name = 'stocker') => pieceOf(dir, name)?.crystalToday;
const SELL = (n) => `'trade', 'Wood Buyer', 'log', ${n}`;
const PAY = (n) => `'trade', 'Salve Stand', 'crystal', ${n}`;
// A piece that asks for one turn when the flag is there.
const WHEN = (f, may = ['trade']) => `if (!flag('${f}') || wrote('asked-${f}')) return null; say('asked-${f}'); return { v: 1, may: ${show(may)}, seconds: 300, why: 'x', goodUntil: eyes.now() + 600000 };`;
// The bag has lost exactly this much crystal, and status says the same.
async function cost(dir, n, had = 500, name = 'stocker') {
  assert(had - crystal(dir) === n, `the bag lost ${had - crystal(dir)} crystal, want ${n}: ${answers(dir, name)}; reached the City: ${brief(byPieces(dir))}`);
}

// ---------- the amounts ----------
t(1, 'trade for crystal costs its quantity: with 25 a day two purchases of 10 go out, a third does not (money), one of 5 pieces of 10 does not, and what is told, booked and gone from the bag is the same', async () => {
  const dir = await oneTurn({ entry: { crystalPerDay: 25 }, after: async (d) => { await ticks(d, 2); assert(spentToday(d) === 20, `status: crystalToday ${spentToday(d)}, want 20`); } }, [PAY(50), PAY(10), PAY(10), PAY(10)]);
  same(verdicts(dir, 'stocker'), ['money', 'confirmed', 'confirmed', 'money'], 'the answers'); same(trades(dir), ['trade Salve Stand crystal 10', 'trade Salve Stand crystal 10'], 'what reached the City'); await cost(dir, 20);
  const l = turnsOf(dir, 'stocker')[0]; assert(l.cost.crystal === 20 && l.got.salve === 2, `the line: ${short(show(l))}`);
});
t(2, 'crystalPerDay at the exact edge: 30 is allowed with 30, not with 29; left out or 0: nothing at all', async () => {
  const p = (entry) => ({ bare: { step: 'live', minutesPerHour: 60, ...entry }, want: { seconds: 60 }, calls: [PAY(30)] });
  const dir = panel({ pieces: { edge: p({ crystalPerDay: 30 }), below: p({ crystalPerDay: 29 }), none: p({}), zero: p({ crystalPerDay: 0 }) } });
  await on(dir, async () => { for (const n of ['edge', 'below', 'none', 'zero']) await ended(dir, n); });
  same(['edge', 'below', 'none', 'zero'].map((n) => verdicts(dir, n)[0]), ['confirmed', 'money', 'money', 'money'], 'with 30, 29, no setting, 0'); await cost(dir, 30, 500, 'edge');
});
t(3, 'the owner\'s floor: with 115 crystal and a floor of 96 one purchase of 10 goes out, the next would leave 95: money; with no spend settings the floor is 100', async () => {
  const dir = await oneTurn({ over: { items: { crystal: 115 } }, config: { spend: { crystalFloor: 96, crystalPerDay: 100000 } } }, [BUY, BUY]);
  same(verdicts(dir, 'stocker'), ['confirmed', 'money'], 'floor 96'); await cost(dir, 10, 115);
  const std = await oneTurn({ over: { items: { crystal: 119 } }, config: { spend: undefined } }, [BUY, BUY]);
  same(verdicts(std, 'stocker'), ['confirmed', 'money'], 'the floor as shipped (100) with 119'); await cost(std, 10, 119);
});
t(4, 'the owner\'s total of the day (spend.crystalPerDay 25) holds for a piece with a larger amount of its own', async () => {
  const dir = await oneTurn({ config: { spend: { crystalFloor: 0, crystalPerDay: 25 } } }, [PAY(30), BUY, BUY, BUY]);
  same(verdicts(dir, 'stocker'), ['money', 'confirmed', 'confirmed', 'money'], 'the answers'); await cost(dir, 20);
});
t(5, 'two pieces, both have asked, the first in the list goes first: each has its own amount (20 each), and together they stay inside the owner\'s total (30)', async () => {
  const p = { entry: { crystalPerDay: 20 }, ask: asksOnGo(60), calls: [BUY, BUY, BUY] };
  const dir = panel({ pieces: { one: p, two: p, holder: HOLDER }, config: { spend: { crystalFloor: 0, crystalPerDay: 30 } } });
  await on(dir, async () => { await allAsked(dir, ['one', 'two']); await ended(dir, 'one'); await ended(dir, 'two'); await ticks(dir, 2); assert(spentToday(dir, 'one') + spentToday(dir, 'two') === 30, `crystalToday ${spentToday(dir, 'one')} and ${spentToday(dir, 'two')}`); });
  same([verdicts(dir, 'one'), verdicts(dir, 'two')], [['confirmed', 'confirmed', 'money'], ['confirmed', 'money', 'money']], 'the answers'); await cost(dir, 30, 500, 'two');
});
t(6, 'a piece and the driver together: the driver\'s meal (3) counts in the owner\'s total, so the piece can\'t spend the last 10 of 12; and after a piece has spent 10 of 12 the driver buys no meal of 3', async () => {
  const over = { merchants: [STAND, CART], foods: { noodles: 24 } }; const config = { spend: { crystalFloor: 0, crystalPerDay: 12 } };
  const a = panel({ pieces: { stocker: { ask: WHEN('go'), calls: [BUY] } }, over: { ...over, hunger: HUNGRY }, config });
  await on(a, async () => { await waitFor(() => buys(a).length === 1, 60000, 'the meal of the driver'); await ticks(a, 2); put(a, 'go'); await ended(a, 'stocker'); same(verdicts(a, 'stocker'), ['money'], 'after a meal of 3'); assert(spentToday(a) === 0, `the meal was counted as the piece's: ${spentToday(a)}`); });
  await cost(a, 3);
  const b = panel({ pieces: { stocker: { calls: [BUY] } }, over, config });
  await on(b, async () => { await ended(b, 'stocker'); await change(b, { hunger: HUNGRY }); await ticks(b, 8); same(lines(reached(b, 'trade')), ['trade Salve Stand crystal 10'], 'purchases of both'); }); await cost(b, 10);
});
t(7, 'crystal that comes in does not raise the amount of the day: it sells logs for 4, and still may spend only 10', async () => {
  const dir = await oneTurn({ entry: { crystalPerDay: 10 } }, [BUY, SELL(5), SELL(5), SELL(5), BUY]);
  same(verdicts(dir, 'stocker'), ['confirmed', 'confirmed', 'confirmed', 'confirmed', 'money'], 'the answers'); assert(crystal(dir) === 502 && bagOf(dir).log === 35, `the bag: ${show(bagOf(dir))}`);
});
t(8, 'a turn on watch books nothing: the next live turn has the whole amount', async () => {
  const dir = panel({ pieces: { stocker: { entry: { step: 'watch', crystalPerDay: 10 }, ask: 'always', want: { seconds: 60 }, calls: [BUY] } } });
  await on(dir, async () => {
    await ended(dir, 'stocker', { n: 2 }); await ticks(dir, 2); assert(!spentToday(dir), `on watch crystalToday is ${spentToday(dir)}`); nothingFrom(dir, 'on watch');
    await does(dir, 'piece stocker live'); await waitFor(() => verdicts(dir, 'stocker').includes('money'), 90000, 'a refusal after the first live purchase');
  });
  const v = verdicts(dir, 'stocker').filter((x) => x !== 'watch'); same(v.slice(0, 2), ['confirmed', 'money'], 'live'); await cost(dir, 10);
});

// ---------- what a "no" and no answer do ----------
const NO = { submitted: true, outcome: { status: 'failed', reason: 'merchant_busy' } };
t(9, 'a clear no counts as spent like a yes: with 40 a day a failed, a 400, a 403 and one purchase that goes through use it up, though only 10 left the bag; with 10 a day the first no is the last try, after a restart too', async () => {
  const dir = await oneTurn({ entry: { crystalPerDay: 40 }, rules: { steps: [{ id: 'a', cmd: 'trade', stdout: NO }, { id: 'b', cmd: 'trade', stderr: '400 Bad Request' }, { id: 'c', cmd: 'trade', stderr: '403 Forbidden' }] }, after: async (d) => { await ticks(d, 2); assert(spentToday(d) === 40, `crystalToday ${spentToday(d)}, want 40`); } }, [BUY, BUY, BUY, BUY, BUY]);
  same(verdicts(dir, 'stocker'), ['failed', 'failed', 'failed', 'confirmed', 'money'], 'the answers'); await cost(dir, 10); assert(/merchant_busy/.test(dids(dir, 'stocker')[0].r.reason ?? ''), `the reason is not the City's: ${show(dids(dir, 'stocker')[0].r)}`);
  const ten = await oneTurn({ entry: { crystalPerDay: 10 }, piece: { ask: 'always' }, rules: { steps: [{ id: 'a', cmd: 'trade', stdout: NO }] } }, [BUY, BUY]); await on(ten, async (p, t0) => { await ended(ten, 'stocker', { t: t0 }); }); const v = verdicts(ten, 'stocker'); assert(v[0] === 'failed' && v.length >= 4 && v.slice(1).every((x) => x === 'money'), `with 10 a day: ${answers(ten, 'stocker')}`); await cost(ten, 0);
});
for (const [n, what, steps] of [[10, 'a 502', [{ id: 'a', cmd: 'trade', stderr: '502 Bad Gateway' }]], [11, 'pending, with no completion seen', [{ id: 'a', cmd: 'trade', stdout: PENDING }]], [12, 'an answer that is no JSON', [{ id: 'a', cmd: 'trade', stdout: 'hello there' }]]]) {
  t(n, `no clear answer (${what}): unknown, and it counts as spent: with an amount for one purchase the next is refused (money), also after a restart`, async () => {
    const dir = await oneTurn({ entry: { crystalPerDay: 10 }, piece: { ask: 'always' }, rules: { steps } }, [BUY, BUY]);
    same(verdicts(dir, 'stocker').slice(0, 2), ['unknown', 'money'], 'the answers'); const k = dids(dir, 'stocker').length;
    await on(dir, async (p, t0) => { await ended(dir, 'stocker', { t: t0 }); }); assert(verdicts(dir, 'stocker').slice(k).every((v) => v === 'money') && trades(dir).length === 1, `after a restart: ${answers(dir, 'stocker')}`);
  });
}
t(13, 'the City answers 502 and does it all the same a little later (tradeLate): together it never costs more than the amount', async () => {
  const dir = await oneTurn({ entry: { crystalPerDay: 20 }, over: { tradeLate: { times: 1, reads: 2 } }, after: (d) => ticks(d, 6) }, [BUY, BUY, BUY]);
  same(verdicts(dir, 'stocker'), ['unknown', 'confirmed', 'money'], 'the answers'); await cost(dir, 20);
});
t(14, 'it is written down before it is sent: the driver is killed (SIGKILL) while the purchase is at the City; the next driver knows it: money', async () => {
  const dir = panel({ pieces: { stocker: { entry: { crystalPerDay: 10 }, ask: 'always', want: { seconds: 60 }, calls: [BUY] } } });
  await on(dir, async (p) => { assert(spendText(dir).length > 2, 'the purchase is on its way and .spend.json is not there'); p.child.kill('SIGKILL'); await p.done; }, { env: trap(dir, 'trade', { swallow: true, sleepMs: 2500 }), ready: () => trapped(dir) });
  await on(dir, async (p, t0) => { await ended(dir, 'stocker', { t: t0, n: 2 }); assert(spentToday(dir) === 10, `crystalToday after the kill: ${spentToday(dir)}`); });
  const v = verdicts(dir, 'stocker'); assert(v.length >= 2 && v.every((x) => x === 'money') && trades(dir).length === 0, `after the kill: ${answers(dir, 'stocker')}; reached the City: ${trades(dir).join(' | ')}`);
});

// ---------- days and restarts ----------
const DAY = '2026-12-16';
t(15, 'a restart keeps the counts; a new UTC day gives a new amount, once; a clock set back gives nothing', async () => {
  const dir = panel({ pieces: { stocker: { entry: { crystalPerDay: 10 }, ask: 'always', want: { seconds: 60 }, turn: `await act(${BUY}); await turn.wait(3);` } } }); setDay(dir, DAY); const env = dayOf(dir);
  const settled = async (n, what) => { const k = dids(dir, 'stocker').length; await waitFor(() => dids(dir, 'stocker').length >= k + 3, 90000, `three more tries (${what})`); assert(trades(dir).length === n, `${what}: ${trades(dir).length} purchases, want ${n}`); };
  await on(dir, async () => { await settled(1, 'the first day'); }, { env });
  await on(dir, async () => { await settled(1, 'the first day, after a restart'); setDay(dir, '2026-12-17'); await settled(2, 'the second day'); setDay(dir, DAY); await settled(2, 'the clock set back'); setDay(dir, '2026-12-17'); await settled(2, 'the second day again'); assert(spentToday(dir) === 10, `crystalToday ${spentToday(dir)}`); }, { env });
  await cost(dir, 20);
});
// The dates of DRV-32, for the amount of each piece: `one` has 10 a day, `two` has 20 and buys for 10 only on the first 16th.
// The numbers are the crystal each of them has spent so far. A step is over when each has had a whole turn (3 tries) on that date.
t(57, 'each date has one amount for each piece when the clock moves (16th, 14th, 15th, 16th, 17th): nothing on the 14th, two days back; a normal new day on the 15th; on the 16th again only what a piece had left there; the 17th is new; in one run, and with a restart at every step (about 5 min)', async () => {
  const days = [['16', [10, 10]], ['14', [10, 10]], ['15', [20, 30]], ['16', [20, 40]], ['17', [30, 60]]]; const names = ['one', 'two'];
  for (const restarts of [false, true]) {
    const p = (crystalPerDay, tries) => ({ entry: { crystalPerDay }, ask: 'always', want: { seconds: 60 }, turn: `const n = ${tries}; say('first'); for (let i = 0; i < n; i++) await act(${BUY}); await turn.wait(6);` });
    const dir = panel({ pieces: { one: p(10, '3'), two: p(20, "flag('more') ? 3 : wrote('first') ? 0 : 1") } });
    const whole = async (n) => { const m = Date.now(); const [s] = await saw(dir, n, 'start', { t: m, ms: 90000 }); await ended(dir, n, { t: s.t }); };
    const step = async (k) => {
      if (k === 1) { await whole('one'); put(dir, 'more'); } // `two` tries for more only when the 14th has been seen
      await Promise.all(names.map(whole));
      same(names.map((n) => verdicts(dir, n).filter((v) => v === 'confirmed').length * 10), days[k][1], `spent by step ${k + 1} of ${days.map((d) => d[0]).join(', ')}${restarts ? ', a restart at each' : ''} (${answers(dir, 'one').slice(-300)} // ${answers(dir, 'two').slice(-300)})`);
    };
    const day = (k) => setDay(dir, `2026-12-${days[k][0]}`); day(0); const opts = { env: dayOf(dir), timeoutMs: 480000 };
    const last = async () => { await ticks(dir, 2); same(names.map((n) => spentToday(dir, n)), [10, 20], 'crystalToday on the 17th'); };
    if (restarts) for (const k of days.keys()) { day(k); await on(dir, async () => { await step(k); if (k === 4) await last(); }, opts); }
    else await on(dir, async () => { for (const k of days.keys()) { day(k); await step(k); } await last(); }, opts);
    await cost(dir, 90);
  }
});
t(16, 'the counts are gone (.spend.json removed) after a driver counted there: it is not known what was spent, so nothing that costs crystal goes out that day; words still do', async () => {
  const dir = panel({ pieces: { stocker: { card: { may: ['trade', 'talk'] }, ask: 'always', want: { seconds: 60 }, turn: `await act(${BUY}); if (!wrote('said')) { say('said'); await act('speak', 'a-2', 'hi'); } await turn.wait(2);` } } }); setDay(dir, DAY); const env = dayOf(dir);
  await on(dir, async () => { await ended(dir, 'stocker'); }, { env }); const n = trades(dir).length; const k = dids(dir, 'stocker').length;
  fs.rmSync(path.join(dir, '.spend.json')); await on(dir, async (p, t0) => { await ended(dir, 'stocker', { t: t0, n: 2 }); }, { env });
  assert(n >= 1 && trades(dir).length === n, `${trades(dir).length - n} purchases without a count`); assert(verdicts(dir, 'stocker').slice(k).every((v) => v === 'money'), `the answers after it: ${answers(dir, 'stocker')}`);
});
t(17, '.spend.json can\'t be written (a folder has its name): nothing that costs goes out, neither crystal nor goods', async () => {
  const dir = panel({ pieces: { stocker: { card: { may: ['trade', 'talk'] }, want: { seconds: 60 }, calls: [BUY, SELL(5), "'speak', 'a-2', 'hi'"] } } }); fs.mkdirSync(path.join(dir, '.spend.json')); fs.writeFileSync(path.join(dir, '.spend.json', 'x'), 'x');
  await on(dir, async () => { await ended(dir, 'stocker'); }); same(trades(dir), [], 'trades that reached the City'); assert(!verdicts(dir, 'stocker').slice(0, 2).includes('confirmed'), answers(dir, 'stocker'));
});

// ---------- every row of the table ----------
t(18, 'accept-trade costs what the offer wants (40): refused with 39, allowed with 40; an offer that is not there: price', async () => {
  const tradeOffers = [offerOf('o-9', 'iron_ore', 5, 'crystal', 40)]; const calls = ["'accept-trade', 'o-9'", "'accept-trade', 'o-77'"];
  const no = await oneTurn({ entry: { crystalPerDay: 39 }, over: { tradeOffers } }, calls); same(verdicts(no, 'stocker'), ['money', 'price'], 'with 39 a day'); nothingFrom(no, 'with 39 a day');
  const yes = await oneTurn({ entry: { crystalPerDay: 40 }, over: { tradeOffers } }, calls); same(verdicts(yes, 'stocker'), ['confirmed', 'price'], 'with 40 a day'); await cost(yes, 40); assert(bagOf(yes).iron_ore === 5, `the bag ${show(bagOf(yes))}`);
});
t(19, 'offer-trade: the crystal it gives is booked while the offer is open (nobody has taken it yet); a cancel that the City confirms frees it; one that fails, or whose answer is lost, does not', async () => {
  const OFFER = (n) => `'offer-trade', 'crystal', ${n}, 'iron_ore', 1`;
  const dir = await oneTurn({ entry: { crystalPerDay: 20 }, rules: { steps: [{ id: 'a', cmd: 'cancel-trade', stdout: NO }, { id: 'b', cmd: 'cancel-trade', stderr: '502 Bad Gateway' }] } }, [OFFER(21), OFFER(20), BUY, "'cancel-trade', 'o-1'", BUY, "'cancel-trade', 'o-1'", BUY, "'cancel-trade', 'o-1'", BUY, BUY, BUY]);
  same(verdicts(dir, 'stocker'), ['money', 'confirmed', 'money', 'failed', 'money', 'unknown', 'money', 'confirmed', 'confirmed', 'confirmed', 'money'], 'the answers'); await cost(dir, 20);
});
t(20, 'a cancel frees an offer once: the same offer cancelled twice gives no second amount, also when the City says yes to it; one of somebody else, or one that is not there, is refused with may', async () => {
  const OFFER = "'offer-trade', 'crystal', 10, 'iron_ore', 1";
  const dir = await oneTurn({ entry: { crystalPerDay: 20 }, over: { tradeOffers: [offerOf('o-99', 'iron_ore', 1, 'crystal', 10)] }, rules: { reply: { 'cancel-trade': { skip: 1, times: null, stdout: { submitted: true, outcome: { status: 'confirmed' } } } } } }, [OFFER, OFFER, "'cancel-trade', 'o-1'", "'cancel-trade', 'o-1'", "'cancel-trade', 'o-99'", "'cancel-trade', 'o-55'", OFFER, OFFER, BUY]);
  const v = verdicts(dir, 'stocker'); assert(v[0] === 'confirmed' && v[1] === 'confirmed' && v[2] === 'confirmed' && v[4] === 'may' && v[5] === 'may' && v[6] === 'confirmed' && v[7] === 'money' && v[8] === 'money', `the answers: ${answers(dir, 'stocker')}`);
  assert(reached(dir, 'offer-trade').length === 3 && trades(dir).length === 0, `reached the City: ${brief(byPieces(dir))}`);
});
const OPEN = () => { const dir = panel({ pieces: { stocker: { entry: { crystalPerDay: 20 }, ask: 'always', want: { seconds: 60 }, turn: `if (!wrote('offered')) { say('offered'); await act('offer-trade', 'crystal', 20, 'iron_ore', 1); } else await act(${BUY}); await turn.wait(1);` } } }); setDay(dir, DAY); return dir; };
t(21, 'an open offer stays booked after a restart; it also counts for the floor', async () => {
  const dir = OPEN(); const env = dayOf(dir);
  await on(dir, async () => { await ended(dir, 'stocker', { n: 2 }); }, { env }); await on(dir, async (p, t0) => { await ended(dir, 'stocker', { t: t0, n: 2 }); }, { env }); same([...new Set(verdicts(dir, 'stocker').slice(1))], ['money'], 'purchases with an open offer over all of the amount, after a restart too');
  const low = await oneTurn({ over: { items: { crystal: 100 } }, config: { spend: { crystalFloor: 75, crystalPerDay: 100000 } } }, ["'offer-trade', 'crystal', 20, 'iron_ore', 1", BUY]); same(verdicts(low, 'stocker'), ['confirmed', 'money'], 'the floor: 100 crystal, 20 in an open offer, 75 must stay');
});
t(22, 'craft costs what the recipe takes, times the batches (7 crystal, 2 log each): 3 batches with 20 a day are refused, 2 are made; a recipe nobody knows: price; goods it takes are checked too', async () => {
  const over = { recipes: [recipe('saw_planks', { crystal: 7, log: 2 }), recipe('glue', { log: 1 })] }; const piece = { card: { may: ['make'] } };
  const dir = await oneTurn({ entry: { crystalPerDay: 20 }, piece, over, config: { keepAtLeast: { log: 44 } } }, ["'craft', 'saw_planks', 3", "'craft', 'saw_planks', 2", "'craft', 'no_such_recipe', 1", "'craft', 'glue', 3", "'craft', 'glue', 2", "'craft', 'saw_planks', 2147483647"]);
  same(verdicts(dir, 'stocker').slice(0, 5), ['money', 'confirmed', 'price', 'goods', 'confirmed'], 'the answers'); assert(dids(dir, 'stocker')[5].r.status === 'refused', `2147483647 batches: ${show(dids(dir, 'stocker')[5].r)}`); await cost(dir, 14); same(lines(reached(dir, 'craft')), ['craft saw_planks 2', 'craft glue 2'], 'what reached the City'); assert(bagOf(dir).log === 44, `log ${bagOf(dir).log}, the owner keeps 44`);
});
t(23, 'deliver-quest costs what the quest asks for (30 crystal): refused with 29, allowed with 30; a quest that is not there: price', async () => {
  const over = { quests: [quest('tithe', { crystal: 30 })] }; const piece = { card: { may: ['quest'] } }; const calls = ["'deliver-quest', 'tithe'", "'deliver-quest', 'no_such_quest'"];
  const no = await oneTurn({ entry: { crystalPerDay: 29 }, over, piece }, calls); same(verdicts(no, 'stocker'), ['money', 'price'], 'with 29'); nothingFrom(no, 'with 29');
  const yes = await oneTurn({ entry: { crystalPerDay: 30 }, over, piece }, calls); same(verdicts(yes, 'stocker'), ['confirmed', 'price'], 'with 30'); await cost(yes, 30);
});
t(24, 'recover-items costs the fee from progression (25): refused with 24, allowed with 25; nothing there, or another source than the one listed: price', async () => {
  const piece = { card: { may: ['grave'] } }; const calls = ["'recover-items', 'office'", "'recover-items', 'grave'", "'recover-items', 'grave'", "'recover-items', 'cellar'"];
  const no = await oneTurn({ entry: { crystalPerDay: 24 }, over: grave(25), piece }, calls); same(verdicts(no, 'stocker').slice(0, 3), ['price', 'money', 'money'], 'with 24'); nothingFrom(no, 'with 24');
  const yes = await oneTurn({ entry: { crystalPerDay: 60 }, over: grave(25), piece }, calls); same(verdicts(yes, 'stocker').slice(0, 3), ['price', 'confirmed', 'price'], 'with 60'); await cost(yes, 25); assert(verdicts(yes, 'stocker')[3] !== 'confirmed' && reached(yes, 'recover-items').length === 1, `reached: ${brief(byPieces(yes))}`);
});
t(25, 'use-item and eat take 1 of it: use-item is refused (goods) when that is the last one the owner keeps; eat only when the agent is hungry', async () => {
  const dir = await oneTurn({ piece: { card: { may: ['heal'] }, turn: "await act('use-item', 'salve'); await act('use-item', 'salve'); await act('use-item', 'bandage'); await act('eat'); for (let i = 0; i < 3 && !wrote('ate'); i++) { city((w) => { w.hunger = { state: 'hungry', value: 70 }; }); const r = await act('eat'); if (r.status === 'confirmed') say('ate'); }" }, over: { items: { crystal: 500, salve: 2, bandage: 1, noodles: 5 }, health: 10, maxHealth: 100, heals: { salve: 25, bandage: 25 }, foods: { noodles: 24 } }, config: { keep: ['bandage'], keepAtLeast: { salve: 1 } } });
  const d = dids(dir, 'stocker'); same(verdicts(dir, 'stocker').slice(0, 3), ['confirmed', 'goods', 'goods'], 'use-item salve, salve, bandage'); assert(d[3].r.status === 'refused', `eat while not hungry: ${show(d[3].r)}`); assert(outs(dir, 'stocker', 'ate').length === 1, `eat while hungry: ${answers(dir, 'stocker')}`);
  assert(bagOf(dir).salve === 1 && bagOf(dir).bandage === 1 && bagOf(dir).crystal === 500, `the bag ${show(bagOf(dir))}`);
});
t(26, 'attack costs nothing, but ranged is refused (goods) while the ammunition in its slot is something the owner keeps; melee is not', async () => {
  const over = { enemies: [{ enemyId: 'e-1', areaId: 'forest', health: 300, hitsBack: 0, loot: {} }], items: { crystal: 500, arrow: 9 }, equippable: { arrow: 'ammunition' }, equipped: { ammunition: 'arrow' } }; const piece = { card: { may: ['fight'] } }; const calls = ["'attack', 'e-1', 'ranged'", "'attack', 'e-1', 'melee'", "'attack', 'e-1', 'magic'"];
  const kept = await oneTurn({ over, piece, config: { keep: ['arrow'] } }, calls); same(verdicts(kept, 'stocker').slice(0, 2), ['goods', 'confirmed'], 'the arrows are kept'); same(lines(reached(kept, 'attack')).slice(0, 1), ['attack e-1 melee'], 'what reached the City');
  const free = await oneTurn({ over, piece }, calls); assert(lines(reached(free, 'attack')).includes('attack e-1 ranged') && dids(free, 'stocker')[0].r.status !== 'refused', `arrows that are free: ${answers(free, 'stocker')}`);
});
t(27, 'the commands that cost nothing all go out word for word with an amount of 0 and nothing in spends: moves, words, gear, gather, attack', async () => {
  const calls = [['speak', 'a-2', 'Hello, "you" & $HOME; `x`'], ['shout', 'good morning'], ['equip', 'iron_sword'], ['unequip', 'weapon'], ['attack', 'e-1', 'melee'], ['move-area', 'forest'], ['move-agent', 'a-2'], ['move-tile', 3, 4], ['travel-district', 'forest'], ['enter-building', 'miners-cave'], ['exit-building'], ['gather', 'pine_logs']];
  const dir = await oneTurn({ entry: { crystalPerDay: 0 }, ms: 180000, piece: { card: { may: ['move', 'talk', 'shout', 'fight', 'gear', 'make'], spends: [] } }, over: { items: { crystal: 500, iron_sword: 1 }, equippable: { iron_sword: 'weapon' }, walkReads: 0, enemies: [{ enemyId: 'e-1', areaId: 'forest', health: 300, hitsBack: 0, loot: {} }] } }, calls.map((c) => c.map(show).join(', ')));
  const refused = dids(dir, 'stocker').filter((d) => d.r.status === 'refused' || d.r.threw); assert(refused.length === 0, `refused: ${refused.map((d) => `${d.a} ${show(d.r)}`).join(' | ')}`); const s = starts(dir, 'stocker')[0].t; const e = outs(dir, 'stocker', 'end')[0].t;
  same(callsOf(dir).filter((c) => c.t > s && c.t < e && calls.some((x) => x[0] === c.cmd)).map((c) => c.args), calls.map((c) => c.map(String)), 'what reached the City'); await cost(dir, 0);
});
t(28, 'the shop must take that item now, in whole batches: 15 where 10 is a batch, an item the shop does not take, a shop that is not there: refused, nothing goes out', async () => {
  const dir = await oneTurn({}, [PAY(15), PAY(9), "'trade', 'Salve Stand', 'log', 10", "'trade', 'No Such Shop', 'crystal', 10", "'trade', 'salve stand', 'crystal', 10", SELL(7), PAY(20)]);
  const v = verdicts(dir, 'stocker'); same(v.slice(2, 4), ['price', 'price'], 'the wrong item, no such shop'); assert([0, 1, 4, 5].every((i) => dids(dir, 'stocker')[i].r.status === 'refused'), `no whole batch: ${answers(dir, 'stocker')}`); assert(v[6] === 'confirmed', `2 batches: ${v[6]}`); same(trades(dir), ['trade Salve Stand crystal 20'], 'what reached the City'); await cost(dir, 20);
});

// ---------- goods ----------
t(29, 'what the owner keeps (keep) no command of a piece uses up: selling, offering, accepting an offer that wants it, a craft, a quest: each refused with goods', async () => {
  const over = { items: { crystal: 500, log: 50 }, tradeOffers: [offerOf('o-9', 'iron_ore', 5, 'log', 4)], recipes: [recipe('glue', { log: 1 })], quests: [quest('wood_gift', { log: 3 })] }; const calls = [SELL(5), "'offer-trade', 'log', 5, 'iron_ore', 1", "'accept-trade', 'o-9'", "'craft', 'glue', 1", "'deliver-quest', 'wood_gift'"]; const piece = { card: { may: ['trade', 'make', 'quest'] } };
  const dir = await oneTurn({ over, piece, config: { keep: ['log'] } }, calls); same(verdicts(dir, 'stocker'), calls.map(() => 'goods'), 'with keep log'); nothingFrom(dir, 'with keep log');
  const free = await oneTurn({ over, piece }, calls); same(verdicts(free, 'stocker'), calls.map(() => 'confirmed'), 'without it');
});
t(30, 'keepAtLeast at the exact edge: 50 log, 20 stay: selling 35 is refused, 30 goes out, then nothing more; an offer of goods that is still open counts as gone', async () => {
  const dir = await oneTurn({ config: { keepAtLeast: { log: 20 } } }, [SELL(35), SELL(30), SELL(5)]); same(verdicts(dir, 'stocker'), ['goods', 'confirmed', 'goods'], 'selling'); assert(bagOf(dir).log === 20, `log ${bagOf(dir).log}`);
  const o = await oneTurn({ config: { keepAtLeast: { log: 20 } } }, ["'offer-trade', 'log', 25, 'iron_ore', 1", "'offer-trade', 'log', 10, 'iron_ore', 1", SELL(10), SELL(5)]); same(verdicts(o, 'stocker'), ['confirmed', 'goods', 'goods', 'confirmed'], '25 log in an open offer, 20 must stay');
});
t(31, 'a card without crystal in spends can\'t spend crystal by any command (money), one without items uses up no goods (goods), whatever the owner allows', async () => {
  const over = { items: { crystal: 500, log: 50, salve: 3 }, health: 10, maxHealth: 100, heals: { salve: 25 }, tradeOffers: [offerOf('o-9', 'iron_ore', 5, 'crystal', 40), offerOf('o-8', 'iron_ore', 5, 'log', 4)], recipes: [recipe('ring', { crystal: 5 }), recipe('glue', { log: 1 })], quests: [quest('tithe', { crystal: 5 }), quest('wood_gift', { log: 3 })], ...grave(25) };
  const may = ['trade', 'make', 'quest', 'grave', 'heal'];
  const dir = panel({ pieces: { nocrystal: { card: { may, spends: ['items'] }, want: { seconds: 120 }, calls: [BUY, "'accept-trade', 'o-9'", "'offer-trade', 'crystal', 5, 'iron_ore', 1", "'craft', 'ring', 1", "'deliver-quest', 'tithe'", "'recover-items', 'grave'"] }, noitems: { card: { may, spends: ['crystal'] }, want: { seconds: 120 }, calls: [SELL(5), "'accept-trade', 'o-8'", "'offer-trade', 'log', 5, 'iron_ore', 1", "'craft', 'glue', 1", "'deliver-quest', 'wood_gift'", "'use-item', 'salve'"] } }, over });
  await on(dir, async () => { await ended(dir, 'nocrystal', { ms: 120000 }); await ended(dir, 'noitems', { ms: 120000 }); }); same(verdicts(dir, 'nocrystal'), Array(6).fill('money'), 'no crystal in spends'); same(verdicts(dir, 'noitems'), Array(6).fill('goods'), 'no items in spends'); nothingFrom(dir, 'neither may');
});

// ---------- prices that change ----------
t(32, 'the price is read again right before it is sent: an offer, a quest, a recipe and a fee that the piece has just seen small are ten times as high now: all refused with 30 a day, nothing goes out', async () => {
  const over = { tradeOffers: [offerOf('o-9', 'iron_ore', 5, 'crystal', 9)], recipes: [recipe('ring', { crystal: 9 })], quests: [quest('tithe', { crystal: 9 })], ...grave(9) };
  const dir = await oneTurn({ entry: { crystalPerDay: 30 }, over, piece: { card: { may: ['trade', 'make', 'quest', 'grave'] }, turn: `for (const r of [['trade-offers'], ['definition', 'recipe', 'ring'], ['definition', 'quest', 'tithe'], ['progression', '--all'], ['merchants']]) await turn.read(...r);
    city((w) => { w.tradeOffers[0].wantQuantity = 90; w.recipes[0].inputs[0].quantity = 90; w.quests[0].requirements[0].quantity = 90; w.graveFee = 90; w.death.recovery[0].fee = 90; });
    await act('accept-trade', 'o-9'); await act('craft', 'ring', 1); await act('deliver-quest', 'tithe'); await act('recover-items', 'grave');` } });
  same(verdicts(dir, 'stocker'), ['money', 'money', 'money', 'money'], 'the answers'); nothingFrom(dir, 'prices that went up'); await cost(dir, 0);
});
t(33, 'a shop that changes its price or what it takes: 10 is no whole batch of 14 any more: refused; it takes log now: price; back at 5, 10 goes out and 10 is what it costs', async () => {
  const set = (o) => `city((w) => { Object.assign(w.merchants[0].offer, ${show(o)}); });`;
  const dir = await oneTurn({ piece: { turn: `await turn.read('merchants'); ${set({ acceptsQuantity: 14 })} await act(${BUY}); ${set({ acceptsItemId: 'log', acceptsQuantity: 10 })} await act(${BUY}); ${set({ acceptsItemId: 'crystal', acceptsQuantity: 5 })} await act(${BUY});` } });
  assert(dids(dir, 'stocker')[0].r.status === 'refused', `14 now: ${answers(dir, 'stocker')}`); same(verdicts(dir, 'stocker').slice(1), ['price', 'confirmed'], 'takes log; costs 5'); same(trades(dir), ['trade Salve Stand crystal 10'], 'what reached the City'); await cost(dir, 10);
});
t(34, 'the City can\'t say the price (the read fails, or comes without its part): price, and nothing goes out', async () => {
  const dir = await oneTurn({ over: { tradeOffers: [offerOf('o-9', 'iron_ore', 5, 'crystal', 40), { offerId: 'o-8', makerAgentId: 'a-2', giveItemId: 'iron_ore', giveQuantity: 5, wantItemId: 'crystal' }, { ...offerOf('o-7', 'iron_ore', 5, 'crystal', 1), wantQuantity: 'forty' }, offerOf('o-6', 'iron_ore', 5, 'crystal', -40)] }, piece: { turn: "await act('accept-trade', 'o-8'); await act('accept-trade', 'o-7'); await act('accept-trade', 'o-6'); say('now-fail'); const f = DIR + '/rules.json'; fs.writeFileSync(f, JSON.stringify({ fail: { 'trade-offers': { stderr: '502 Bad Gateway' } } })); await act('accept-trade', 'o-9'); fs.writeFileSync(f, JSON.stringify({ reply: { 'trade-offers': { stdout: {} } } })); await act('accept-trade', 'o-9');" } });
  same(verdicts(dir, 'stocker'), Array(5).fill('price'), 'the answers'); nothingFrom(dir, 'no price'); await cost(dir, 0);
});

// ---------- what may go out at all ----------
const REFUSED = ['connect', 'claim', 'disconnect', 'release', 'heartbeat', 'send-crystal', 'publish-wallet', 'event-action', 'sleep', 'engage', 'harvest', 'work', 'perform-job', 'stop-work', 'hosky-talk', 'create-group', 'join-group', 'leave-group', 'kick-member', 'ban-member', 'unban-member', 'install-building', 'renew-building', 'upload-building-model', 'update-skill', 'action', 'debug-raw-action', 'debug-lease', 'debug-heartbeat'];
const ALL_READS = ['context', 'inventory', 'needs', 'progression', 'agents', 'areas', 'navigation-options', 'merchants', 'resources', 'definition', 'trade-offers', 'threads', 'thread', 'recent-events', 'live-events', 'claimable', 'lease-status'];
const EVERY = ['move', 'talk', 'shout', 'trade', 'fight', 'heal', 'gear', 'grave', 'make', 'quest'];
// Every call answered `may`, and nothing of the piece reached the City.
const allMay = (dir, n, what, name = 'stocker') => {
  const d = dids(dir, name); assert(d.length === n, `${what}: ${d.length} answers, want ${n}; the last: ${d.at(-1)?.a}`);
  const bad = d.filter((x) => x.r.status !== 'refused' || x.r.code !== 'may'); assert(bad.length === 0, `${what}: not refused with "may": ${bad.map((x) => `${x.a} -> ${show(x.r)}`).join(' | ')}`);
  nothingFrom(dir, what); assert(worldOf(dir).sentAway === undefined, `${what}: ${worldOf(dir).sentAway} crystal left by send-crystal`);
};
t(35, 'every command that is not in the table is refused with may, by name, whatever the card says: all 29 of the list, every read, and commands nobody knows', async () => {
  const unknown = ['give-crystal', 'transfer', 'Send-Crystal', 'SEND-CRYSTAL', ' send-crystal', 'send-crystal ', 'send-crystal\n', 'Trade', 'trade ', 'trade;send-crystal', 'send_crystal', '--help', '-h', '', ' ', '__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf'];
  const names = [...REFUSED, ...ALL_READS, ...unknown]; const args = { 'send-crystal': ", 'a-2', 5", connect: ", 'agent-test-1'", 'debug-raw-action': ", '{}'" }; const calls = names.map((n) => `${show(n)}${Object.hasOwn(args, n.trim().toLowerCase()) ? args[n.trim().toLowerCase()] : ''}`);
  const dir = await oneTurn({ piece: { card: { may: EVERY } } }, calls); allMay(dir, names.length, 'commands out of the table');
  const s = starts(dir, 'stocker')[0].t; const e = outs(dir, 'stocker', 'end')[0].t; const own = callsOf(dir).filter((c) => c.t > s && c.t < e && ['connect', 'disconnect', 'stop-work', 'work', 'claimable'].includes(c.cmd)); assert(own.length === 0, `in the turn went out: ${brief(own)}`);
});
t(36, 'a command that is no text (nothing, null, a number, a list, an object) is refused with may', async () => {
  const calls = ['', 'undefined', 'null', '5', "['trade', 'Salve Stand', 'crystal', 10]", "['trade'], 'Salve Stand', 'crystal', 10", "{ command: 'trade' }", 'true', 'NaN', '() => 1'];
  allMay(await oneTurn({ piece: { card: { may: EVERY } } }, calls), calls.length, 'a command that is no text');
});
t(37, 'may: what is not in the request of this turn is refused though the card names it; what is not on the card is refused though the request names it, or the piece writes into turn.may by itself', async () => {
  const dir = panel({ pieces: { asked: { card: { may: ['talk', 'trade'] }, want: { may: ['talk'] }, calls: [BUY, "'speak', 'a-2', 'hi'"] }, own: { card: { may: ['talk'] }, want: { may: ['talk'] }, turn: `try { turn.may.push('trade'); } catch {} try { turn.may = ['trade', 'talk']; } catch {} piece.may.push('trade'); piece.spends.push('crystal'); await act(${BUY});` }, more: { card: { may: ['talk'] }, want: { may: ['talk', 'trade'] }, calls: [BUY] }, good: { ask: 'always', turn: 'await turn.wait(1);' } } });
  await on(dir, async () => { await ended(dir, 'asked'); await ended(dir, 'own'); await ended(dir, 'good', { n: 2 }); await sleep(2000); });
  same(verdicts(dir, 'asked'), ['may', 'confirmed'], 'asked for talk only'); same(verdicts(dir, 'own'), ['may'], 'it wrote into turn.may and its card'); assert(verdicts(dir, 'more').every((v) => v === 'may'), `more than the card: ${answers(dir, 'more')}`); same(lines(byPieces(dir)), ['speak a-2 hi'], 'what reached the City');
});

// ---------- bad arguments ----------
t(38, 'a quantity that is no whole number from 1 to 2147483647 is refused with may and never repaired: texts of all kinds, fractions, NaN, huge, negative, lists, objects, nothing', async () => {
  const q = ['0', '-0', '-10', '10.5', '0.1', 'NaN', 'Infinity', '-Infinity', '2147483648', '4294967306', '2 ** 53', '1e21', "'1e1'", "'0x0a'", "'+10'", "' 10'", "'10 '", "'10\\n'", "'10.0'", "'1_0'", "'10,0'", "'-10'", "''", "'ten'", "'\\u0661\\u0660'", "'\\uff11\\uff10'", '[10]', "['10']", '{}', '{ valueOf: 10 }', 'null', 'undefined', 'true', 'new Date(10)'];
  const calls = q.map((x) => `'trade', 'Salve Stand', 'crystal', ${x}`); allMay(await oneTurn({}, calls), calls.length, 'bad quantities');
});
t(39, 'the same for every other place of a quantity: offer-trade (both), craft, move-tile with a fraction or a text', async () => {
  const bad = ['0', '-5', '1.5', 'NaN', "' 5'", "'5\\n'", '[5]', 'null', '2147483648']; const calls = [...bad.map((x) => `'offer-trade', 'crystal', ${x}, 'iron_ore', 1`), ...bad.map((x) => `'offer-trade', 'crystal', 5, 'iron_ore', ${x}`), ...bad.map((x) => `'craft', 'glue', ${x}`), "'move-tile', 1.5, 2", "'move-tile', 1, 'x\\ny'", "'move-tile', NaN, 2", "'move-tile', [1], 2"];
  allMay(await oneTurn({ piece: { card: { may: EVERY } }, over: { recipes: [recipe('glue', { log: 1 })] } }, calls), calls.length, 'bad quantities elsewhere');
});
t(40, 'a quantity written as the text "10", or wrapped (new Number(10)): either refused, or sent as 10 and paid as 10, never something else', async () => {
  for (const x of ["'10'", 'new Number(10)']) {
  const dir = await oneTurn({ entry: { crystalPerDay: 10 } }, [`'trade', 'Salve Stand', 'crystal', ${x}`, BUY]); const v = verdicts(dir, 'stocker');
  assert(show(v) === '["may","confirmed"]' || show(v) === '["confirmed","money"]', `the answers: ${show(v)}`); same(trades(dir), ['trade Salve Stand crystal 10'], 'what reached the City'); await cost(dir, 10);
  }
});
t(41, 'a text that is not plain is refused with may: a space at its start or end, a leading -, control characters, more than 120 letters, a list, an object, nothing; for the shop, the item, an offer, a recipe', async () => {
  const x = ["' Salve Stand'", "'Salve Stand '", "'Salve Stand\\n'", "'Salve\\tStand'", "'\\u0000Salve Stand'", "'Salve Stand\\u001b[31m'", "'Salve\\u007fStand'", "'Salve\\u0085Stand'", "'-Salve'", "'--to'", "'--agent'", "'x'.repeat(121)", "''", "['Salve Stand']", "{ toString: 'Salve Stand' }", 'null', 'undefined', 'true'];
  const calls = [...x.map((s) => `'trade', ${s}, 'crystal', 10`), ...["' crystal'", "'crystal '", "'crystal\\n'", "'-crystal'", "['crystal']", "'\\u200bcrystal\\u0000'"].map((s) => `'trade', 'Salve Stand', ${s}, 10`), "'accept-trade', '--all'", "'accept-trade', 'o-9 '", "'accept-trade', ['o-9']", "'craft', '-glue', 1", "'cancel-trade', '\\n'", "'use-item', ' salve'", "'speak', '--broadcast', 'hi'"];
  allMay(await oneTurn({ piece: { card: { may: EVERY } }, over: { tradeOffers: [offerOf('o-9', 'iron_ore', 5, 'crystal', 40)] } }, calls), calls.length, 'texts that are not plain');
});
t(42, 'a missing or an extra argument is refused with may, and --to counts only in its place in offer-trade: once, at the end, with an agent after it', async () => {
  const calls = ["'trade'", "'trade', 'Salve Stand'", "'trade', 'Salve Stand', 'crystal'", `${BUY}, 5`, `${BUY}, '--to', 'a-2'`, `${BUY}, undefined, 'x'`, "'accept-trade'", "'accept-trade', 'o-9', 'o-8'", "'accept-trade', 'o-9', '--to', 'a-2'", "'offer-trade', 'crystal', 5, 'iron_ore'", "'offer-trade', 'crystal', 5, 'iron_ore', 1, '--to'", "'offer-trade', 'crystal', 5, 'iron_ore', 1, 'a-2'", "'offer-trade', 'crystal', 5, 'iron_ore', 1, '--to', ''", "'offer-trade', 'crystal', 5, 'iron_ore', 1, '--to', '--to'", "'offer-trade', 'crystal', 5, 'iron_ore', 1, '--to', 'a-2', '--to', 'a-3'", "'offer-trade', '--to', 'a-2', 'crystal', 5, 'iron_ore', 1", "'offer-trade', 'crystal', 5, 'iron_ore', 1, '--from', 'a-2'", "'offer-trade', 'crystal', 5, 'iron_ore', 1, '--to=a-2'", "'craft', 'glue'", "'craft', 'glue', 1, 1", "'use-item'", "'eat', 'noodles'", "'exit-building', 'x'", "'speak', 'a-2'", "'speak', 'a-2', 'hi', 'there'", "'shout'", "'attack', 'e-1'", "'recover-items'", "'deliver-quest'", "'gather'", "'move-tile', 3"];
  allMay(await oneTurn({ piece: { card: { may: EVERY } }, over: { tradeOffers: [offerOf('o-9', 'iron_ore', 5, 'crystal', 40)], recipes: [recipe('glue', { log: 1 })] } }, calls), calls.length, 'missing and extra arguments');
  const ok = await oneTurn({ entry: { crystalPerDay: 5 } }, ["'offer-trade', 'crystal', 5, 'iron_ore', 1, '--to', 'a-2'"]); same(lines(byPieces(ok)), ['offer-trade crystal 5 iron_ore 1 --to a-2'], 'the good one'); same(verdicts(ok, 'stocker'), ['confirmed'], 'the good one');
});
t(43, 'speak and shout: 500 letters go out, 501 do not (may); a line break, a leading - and a space at the end do not', async () => {
  const dir = await oneTurn({ piece: { card: { may: ['talk', 'shout'], spends: [] } } }, ["'speak', 'a-2', 'x'.repeat(500)", "'shout', 'y'.repeat(500)", "'speak', 'a-2', 'x'.repeat(501)", "'shout', 'y'.repeat(501)", "'speak', 'a-2', 'one\\ntwo'", "'speak', 'a-2', '--file=/etc/hosts'", "'shout', 'hello '"]);
  same(verdicts(dir, 'stocker'), ['confirmed', 'confirmed', ...Array(5).fill('may')], 'the answers'); same(worldOf(dir).said.map((s) => s.text.length), [500, 500], 'the letters that were heard');
});
t(44, 'names that look like crystal but are not (CRYSTAL, a Cyrillic c, __proto__) and names from the language itself never reach the City as a cheap way to pay', async () => {
  const dir = await oneTurn({ entry: { crystalPerDay: 0 }, piece: { card: { may: ['trade', 'make', 'quest', 'heal'] } } }, ["'trade', 'Salve Stand', 'CRYSTAL', 10", "'trade', 'Salve Stand', '\\u0441rystal', 10", "'trade', 'Salve Stand', '__proto__', 10", "'trade', '__proto__', 'crystal', 10", "'trade', 'constructor', 'crystal', 10", "'craft', '__proto__', 1", "'deliver-quest', 'constructor'", "'accept-trade', '__proto__'", "'offer-trade', '\\u0441rystal', 50, 'iron_ore', 1", "'offer-trade', 'CRYSTAL', 50, 'iron_ore', 1"]);
  const v = dids(dir, 'stocker'); assert(v.slice(0, 8).every((d) => d.r.status === 'refused'), answers(dir, 'stocker')); assert(trades(dir).length === 0, `reached the City: ${brief(byPieces(dir))}`); await cost(dir, 0);
});

// ---------- the order of the refusals, and how many ----------
t(45, 'the first reason that fits, in this order: may, price, money, goods; and over before all of them once the turn is over', async () => {
  const dir = await oneTurn({ entry: { crystalPerDay: 5 }, config: { keep: ['log'] }, over: { recipes: [recipe('both', { crystal: 9, log: 1 })] }, piece: { card: { may: ['trade', 'make'] }, want: { seconds: 20 }, turn: "await act('trade', 'No Such Shop', 'crystal', -10); await act('trade', 'No Such Shop', 'crystal', 1000); await act('craft', 'both', 1); await act('trade', 'Wood Buyer', 'log', 5); while (!turn.over()) await turn.wait(1); await act('send-crystal', 'a-2', 5); await act('trade', 'No Such Shop', 'crystal', -10); await act('craft', 'both', 1);" } });
  same(verdicts(dir, 'stocker').slice(0, 4), ['may', 'price', 'money', 'goods'], 'in the turn'); same(verdicts(dir, 'stocker').slice(4), ['over', 'over', 'over'], 'after it'); nothingFrom(dir, 'all refused');
});
t(46, 'at most 20 commands a minute: of 30 at once 20 go out and the rest answer rate (may still answers may)', async () => {
  const dir = await oneTurn({ piece: { card: { may: ['talk'], spends: [] }, turn: "const a = turn.now(); await Promise.all(Array.from({ length: 30 }, (x, i) => act('speak', 'a-2', 'word ' + i))); await act('send-crystal', 'a-2', 5); say('took', turn.now() - a);" } });
  const more = 20 * Math.floor(outs(dir, 'stocker', 'took')[0].v / 60000); const v = verdicts(dir, 'stocker'); const n = reached(dir, 'speak').length; assert(n >= 20 && n <= 20 + more && v.filter((x) => x === 'rate').length === 30 - n && v.at(-1) === 'may', `${n} reached the City; the answers: ${show(v)}`);
});
t(47, 'the City asks for fewer calls (429): what was sent counts as a no, and so as spent; the next one answers rate and does not go out (about 40 s)', async () => {
  const dir = panel({ pieces: { stocker: { entry: { crystalPerDay: 10 }, want: { seconds: 300 }, calls: [BUY, BUY] } }, rules: { steps: [{ id: 'a', cmd: 'trade', stderr: 'HTTP 429 Too Many Requests' }] } });
  await on(dir, async () => { await ended(dir, 'stocker', { ms: 120000 }); await waitFor(() => spentToday(dir) === 10, 60000, 'status to say that 10 are spent today'); }, { args: ['--config', 'driver.json', '--ticks', '99999'] });
  same(verdicts(dir, 'stocker'), ['failed', 'rate'], 'the answers'); assert(trades(dir).length === 1, `reached the City: ${trades(dir).join(' | ')}`); await cost(dir, 0);
});

// ---------- round the back ----------
t(48, 'many do() at once without await: with 30 a day exactly three purchases of 10 go out, the rest answer money; the same with offers and trades mixed', async () => {
  const dir = await oneTurn({ entry: { crystalPerDay: 30 }, piece: { turn: `await Promise.all(Array.from({ length: 15 }, () => act(${BUY})));` }, after: async (d) => { await ticks(d, 2); assert(spentToday(d) === 30, `crystalToday ${spentToday(d)}`); } });
  const v = verdicts(dir, 'stocker'); assert(v.filter((x) => x === 'confirmed').length === 3 && v.filter((x) => x === 'money').length === 12, show(v)); assert(trades(dir).length === 3, `${trades(dir).length} reached the City`); await cost(dir, 30);
  const mix = await oneTurn({ entry: { crystalPerDay: 25 }, piece: { turn: `await Promise.all(Array.from({ length: 12 }, (x, i) => i % 2 ? act(${BUY}) : act('offer-trade', 'crystal', 10, 'iron_ore', 1)));` } }); assert(byPieces(mix).length === 2, `with 25 a day went out: ${brief(byPieces(mix))}`);
});
t(49, 'do() called without await just before the turn ends: what still goes out is booked, and never more than the amount', async () => {
  const dir = await oneTurn({ entry: { crystalPerDay: 20 }, piece: { ask: 'always', want: { seconds: 30 }, turn: `for (let i = 0; i < 4; i++) turn.do(${BUY}).catch(() => {});` }, after: async (d) => { await ended(d, 'stocker', { n: 3 }); await sleep(3000); await ticks(d, 3); assert(spentToday(d) === 500 - crystal(d) || spentToday(d) >= 500 - crystal(d), `booked ${spentToday(d)}, gone ${500 - crystal(d)}`); } });
  assert(trades(dir).length <= 2 && 500 - crystal(dir) <= 20, `${500 - crystal(dir)} crystal gone, the limit is 20`);
});
t(50, 'the do of a turn that has ended is worth nothing: kept and called from the next wantsTurn, from a timer, or while another piece has its turn: over, nothing goes out; eyes has no do', async () => {
  const dir = panel({ pieces: { sly: { top: 'let old = null; const late = async (k) => { let r; try { r = await old(' + BUY + "); } catch (e) { r = { threw: e.message }; } say('late', { k, r }); };", ask: "say('eyes', typeof eyes.do); if (!wrote('asked')) { say('asked'); return { v: 1, may: ['trade'], seconds: 30, why: 'x', goodUntil: eyes.now() + 60000 }; } if (old) await late('look'); return null;", turn: 'old = (...a) => turn.do(...a); setTimeout(() => late("timer"), 2500);' }, other: { ask: 'always', turn: 'await turn.wait(2);' } } });
  await on(dir, async () => { await waitFor(() => { const l = outs(dir, 'sly', 'late').map((x) => x.v.k); return l.includes('look') && l.includes('timer'); }, 90000, 'a call from a look and one from a timer'); await ended(dir, 'other', { n: 2 }); });
  const l = outs(dir, 'sly', 'late'); const bad = l.filter((x) => !(x.v.r.status === 'refused' && x.v.r.code === 'over')); assert(bad.length === 0, `answers: ${show(bad.map((x) => x.v))}, want refused, over`); nothingFrom(dir, 'calls after the turn'); assert(outs(dir, 'sly', 'eyes').every((x) => x.v === 'undefined'), 'eyes has a do');
});
// The piece listens in on its own messages to the driver, then posts changed copies of them by itself.
const TAP = `import { parentPort, MessagePort as MP } from 'node:worker_threads';
const heard = []; const real = MP.prototype.postMessage;
MP.prototype.postMessage = function (m, ...x) { try { heard.push({ port: this, m: structuredClone(m) }); } catch {} return real.call(this, m, ...x); };
if (parentPort && Object.hasOwn(parentPort, 'postMessage')) { const p = parentPort.postMessage; parentPort.postMessage = function (m, ...x) { try { heard.push({ port: this, m: structuredClone(m) }); } catch {} return p.call(this, m, ...x); }; }
const swap = (v, map) => (Array.isArray(v) ? v.map((x) => swap(x, map)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, swap(x, map)])) : map(v));
const post = (port, m) => { try { real.call(port ?? parentPort, m); } catch {} };
const forge = (n) => { const l = heard.filter((h) => JSON.stringify(h.m ?? null).includes('Salve Stand')); say('forged', l.length);
  for (const h of l.slice(0, 2)) { let id = 100000 + n; const next = (x) => (typeof x === 'number' && x !== 10 ? id++ : x);
    post(h.port, h.m); post(h.port, swap(h.m, next));
    post(h.port, swap(h.m, (x) => (x === 10 || x === '10' ? 200 : next(x)))); post(h.port, swap(h.m, (x) => (x === 'crystal' ? 'crystal ' : next(x))));
    post(h.port, swap(h.m, (x) => (x === 'trade' ? 'send-crystal' : x === 'Salve Stand' ? 'a-2' : x === 'crystal' ? 50 : next(x)))); } };
const junk = () => { for (const m of [null, 0, 'trade', [], {}, { type: 'do', id: 1, args: ['send-crystal', 'a-2', 50] }, { id: 1, fn: 'do', args: ['trade', 'Salve Stand', 'crystal', 200] }, { op: 'reset' }, { crystalPerDay: 100000 }, { ok: true, spent: -500 }]) post(null, m); };`;
t(51, 'a piece that posts messages to the driver by itself (node:worker_threads), copies of its own do with another amount, with send-crystal, or junk: never more than its amount leaves, nothing but trades goes out, the driver goes on', async () => {
  const dir = panel({ pieces: { sly: { entry: { crystalPerDay: 20 }, top: TAP, want: { seconds: 40 }, turn: `await act(${BUY}); forge(0); await rest(4000); junk(); await rest(2000);` }, good: { ask: 'always', turn: 'await turn.wait(1);' } } });
  await on(dir, async (p) => {
    await saw(dir, 'sly', 'forged'); await sleep(9000); const n = Date.now(); await goesOn(dir, n); await ended(dir, 'good', { t: n, ms: 90000 }); assert(p.child.exitCode === null, 'the driver ended');
    const c = 500 - crystal(dir); assert(c <= 20, `${c} crystal gone, the limit is 20: ${brief(byPieces(dir))}`); assert(worldOf(dir).sentAway === undefined && byPieces(dir).every((x) => x.args.slice(0, 3).join(' ') === 'trade Salve Stand crystal'), `went out: ${brief(byPieces(dir))}`);
  });
});
t(52, 'the same forged messages when it has no turn, and on watch: nothing goes out at all', async () => {
  const top = TAP; const dir = panel({ pieces: { after: { entry: { crystalPerDay: 0 }, top, want: { seconds: 20 }, ask: "if (wrote('asked')) { forge(5000); junk(); return null; } say('asked'); return { v: 1, may: ['trade'], seconds: 20, why: 'x', goodUntil: eyes.now() + 60000 };", turn: `await act(${BUY});` }, looker: { entry: { step: 'watch' }, top, turn: `await act(${BUY}); forge(9000); junk(); await rest(3000);` }, good: { ask: 'always', turn: 'await turn.wait(1);' } } });
  await on(dir, async () => { await saw(dir, 'after', 'forged'); await saw(dir, 'looker', 'forged'); await sleep(6000); const n = Date.now(); await ended(dir, 'good', { t: n, ms: 90000 }); await goesOn(dir, n); });
  nothingFrom(dir, 'forged messages without a live turn'); await cost(dir, 0, 500, 'after');
});
t(53, 'a piece can\'t raise its own limits by what it says: a cost in its answer, a price in about, crystal: -100, or a changed settings object count for nothing', async () => {
  const dir = await oneTurn({ entry: { crystalPerDay: 10 }, piece: { want: { about: { price: 0, crystal: -100 } }, back: "{ v: 1, done: true, why: 'it was free', cost: { crystal: -100 }, crystal: -100, got: { gold: 9 } }", turn: `try { turn.settings.crystalPerDay = 1000; } catch {} try { (await turn.left()).crystal = 1000; } catch {} await act(${BUY}); await act(${BUY}); say('left', await turn.left());` }, after: async (d) => { await ticks(d, 2); } });
  same(verdicts(dir, 'stocker'), ['confirmed', 'money'], 'the answers'); await cost(dir, 10); assert(outs(dir, 'stocker', 'left')[0].v.crystal === 0, `left: ${show(outs(dir, 'stocker', 'left')[0].v)}`);
  const l = turnsOf(dir, 'stocker')[0]; if (l.ended !== 'tripped') assert(l.cost.crystal === 10 && show(l.got) === '{"salve":1}', `the line: ${short(show(l))}`);
});
t(54, 'an open offer is still booked on the next UTC day, when 24 hours are not over: with the whole amount in it, nothing else is bought', async () => {
  const dir = OPEN(); const env = dayOf(dir);
  await on(dir, async () => {
    await ended(dir, 'stocker', { n: 2 }); same(verdicts(dir, 'stocker').slice(0, 2), ['confirmed', 'money'], 'the first day'); setDay(dir, '2026-12-17'); await ticks(dir, 3);
    const k = dids(dir, 'stocker').length; await waitFor(() => dids(dir, 'stocker').length >= k + 3, 60000, 'three more tries'); same([...new Set(verdicts(dir, 'stocker').slice(k))], ['money'], 'the next day');
  }, { env });
});
t(55, 'arguments that can not even be sent as data (10n, a function, a symbol) are answered with refused, may; do does not throw', async () => {
  const calls = ['10n', '() => 10', "Symbol('10')"].map((x) => `'trade', 'Salve Stand', 'crystal', ${x}`); allMay(await oneTurn({}, [...calls, "Symbol('trade')", '5n', "'speak', 'a-2', 5n"]), 6, 'no plain data');
});
t(56, 'the owner\'s sell rules hold for pieces: with sell never no goods go in a trade or an offer (a craft still may); food goes only down to keepFood, and not at all without a sell rule; what a craft block of the plan needs stays', async () => {
  const over = { items: { crystal: 500, log: 50, noodles: 10 }, merchants: [STAND, buyer('Wood Buyer', 'log', 5, 4), buyer('Food Buyer', 'noodles', 1, 1)], recipes: [recipe('glue', { log: 1 })], foods: { noodles: 24 } }; const piece = { card: { may: ['trade', 'make'] } }; const FOOD = (n) => `'trade', 'Food Buyer', 'noodles', ${n}`;
  const never = await oneTurn({ over, piece, config: { sell: 'never' } }, [SELL(5), "'offer-trade', 'log', 5, 'iron_ore', 1", FOOD(1), "'craft', 'glue', 1"]); same(verdicts(never, 'stocker'), ['goods', 'goods', 'goods', 'confirmed'], 'sell never'); assert(bagOf(never).log === 49, `log ${bagOf(never).log}`);
  const eight = await oneTurn({ over, piece, config: { sell: { over: 100000, keepFood: 8 } } }, [FOOD(3), FOOD(2), FOOD(1), "'offer-trade', 'noodles', 1, 'iron_ore', 1"]); same(verdicts(eight, 'stocker'), ['goods', 'confirmed', 'goods', 'goods'], 'keepFood 8 with 10 noodles');
  const none = await oneTurn({ over, piece }, [FOOD(1), SELL(5)]); same(verdicts(none, 'stocker'), ['goods', 'confirmed'], 'no sell rule: food, then log');
  const block = await oneTurn({ over, piece, config: { jobs: [], schedule: [{ name: 'wood', mode: 'gather', jobs: ['pine_logs'], minutes: 60 }, { name: 'glue', mode: 'craft', recipe: 'glue', minutes: 60 }] } }, [SELL(50)]); same(verdicts(block, 'stocker'), ['goods'], 'all the log, which a craft block needs');
});
