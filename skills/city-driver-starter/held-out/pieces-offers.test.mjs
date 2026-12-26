// Held-out tests: pieces, part 5 (0.7.0): when the driver lets go of an open
// offer. The rows `offer-trade` and `cancel-trade` of references/pieces.md, its
// breaker list (what an offer that was taken can hide), and what stays on the
// count of the day. For crystal and for goods, with a hungry agent that is short
// of crystal, over a restart, and with crystal that came in after the offer was taken.
//
// Written from that page, DRV-32, DRV-49 and DRV-50. No script source was read.
// What was spent is read from the bag of the fake City and from the calls that
// reached it. The pieces here never read `trade-offers`, so every look at that
// list after the offer was sent is the driver's own.
//
// Times: the driver looks "about once a minute", and an offer that never
// was on the list counts as open for its first 3 minutes. A wait for something that must come is
// LONG: both together, and slack. A driver that lets go sooner passes sooner.
// covers: DRV-49@500f8a, DRV-50@b5e3ad
import fs from 'node:fs';
import path from 'node:path';
import { assert, brief, waitFor, sleep } from './lib.mjs';
import { show, ticks, change, worldOf, writeWhole, does } from './request-helpers.mjs';
import { setDay, dayOf, shop, CART, HUNGRY, WOODS, TOOLS, buys, delivers, quest } from './spend-helpers.mjs';
import { panel, on, put, saw, outs, dids, answers, verdicts, same, turnsOf, pieceOf, isState, trippedOf, reached, crystal, bagOf, BUY, STAND, offerOf } from './piece-helpers.mjs';

export const tests = [];
const t = (n, name, fn) => tests.push({ ids: [`PIECE-OFFER-${String(n).padStart(2, '0')}`], name, fn });

const LONG = 280000;
const LIFE = { timeoutMs: 900000 };
const ID = 'o-1'; // the number the fake City gives to the first offer
const OFFER = (n, item = 'crystal') => `'offer-trade', '${item}', ${n}, 'iron_ore', 1`;
const MINE = (offerId, n = 20) => ({ ...offerOf(offerId, 'crystal', n, 'iron_ore', 1), makerAgentId: 'agent-test-1' });
const isOpen = (dir) => (worldOf(dir).tradeOffers ?? []).some((o) => o.offerId === ID);
const spentToday = (dir, name = 'stocker') => pieceOf(dir, name)?.crystalToday;
const noTrip = (dir, name = 'stocker') => assert(!trippedOf(dir, name), `${name} tripped: ${show(trippedOf(dir, name))}`);
const isTripped = (dir, name = 'stocker') => waitFor(() => trippedOf(dir, name), 40000, `the breaker of ${name} to trip`);

// ---------- a piece that does one step in one turn, when the test says so ----------
// steps: { name: [argument lists, as text; or { js } for something else that happens at that point of the turn] }. A turn counts as a minute at least, so it asks only when a step is due.
const stepped = (steps, { entry = {}, may = ['trade', 'talk'] } = {}) => {
  const next = `const k = ${show(Object.keys(steps))}.find((x) => flag(x) && !wrote('begin-' + x));`;
  return { entry, card: { may }, ask: `${next} return k ? { v: 1, may: ${show(may)}, seconds: 60, why: 'x', goodUntil: eyes.now() + 300000 } : null;`,
    turn: `${next} if (k) say('begin-' + k); ${Object.entries(steps).map(([k, calls]) => `if (k === '${k}') { ${calls.map((a) => a.js ?? `await act(${a});`).join(' ')} }`).join(' ')} if (k) say('done-' + k);` };
};
// Does one step, waits until its turn is in the log, and returns the answers of that step.
async function step(dir, k, name = 'stocker') {
  const had = dids(dir, name).length; const n = turnsOf(dir, name).length; put(dir, k); await saw(dir, name, `done-${k}`, { ms: 90000 });
  await waitFor(() => turnsOf(dir, name).length > n, 40000, `the line of the turn "${k}" of ${name}`); return verdicts(dir, name).slice(had);
}
const offered = async (dir, want = 'confirmed', name = 'stocker') => { same(await step(dir, 'offer', name), [want], 'setup: the offer'); return reached(dir, 'offer-trade')[0].end; };

// ---------- the driver's own looks at the City's list ----------
const looks = (dir, since) => reached(dir, 'trade-offers', since).filter((c) => c.code === 0);
const lists = (c) => c.out.includes(`"${ID}"`);
const look = (dir, since, there) => waitFor(() => looks(dir, since).find((c) => lists(c) === there), LONG, `a look of the driver at the list with the offer ${there ? 'on' : 'off'} it (looks so far: ${looks(dir, since).length})`);
// The offer is gone from the list; `items` is what that does to the bag, at the same moment. Returns that moment.
const gone = async (dir, items = {}) => { const c = await change(dir, { items, world: { tradeOffers: [] } }); return c.end; };
const TAKEN = { crystal: -20, iron_ore: 1 };
// Inside a turn: the offer of 20 is taken, or the City begins to refuse commands (until `answersAgain`).
const TAKEN_NOW = { js: 'city((w) => { w.tradeOffers = []; w.items.crystal -= 20; w.items.iron_ore = 1; });' };
const REFUSE_NOW = (cmds, stderr) => ({ js: `{ const f = DIR + '/rules.json'; fs.writeFileSync(f + '.p', JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), fail: ${show(Object.fromEntries(cmds.map((c) => [c, { times: null, stderr }])))} })); fs.renameSync(f + '.p', f); }` });
const answersAgain = (dir) => { setRules(dir, { fail: {} }); return Date.now(); };
const hungry = (dir) => change(dir, { hunger: HUNGRY });
const noMeal = (dir, what) => assert(buys(dir).length === 0, `${what}: it bought ${buys(dir).map((b) => b.raw).join(' | ')}, with ${crystal(dir)} crystal left`);
const meal = async (dir, left, what) => { await waitFor(() => buys(dir).length, LONG, `${what}: a meal`); await ticks(dir, 5); assert(buys(dir).length === 1 && crystal(dir) === left, `${what}: ${buys(dir).length} meals, ${crystal(dir)} crystal left, want 1 and ${left}`); };
const poor = (had, more = {}) => ({ over: { items: { crystal: had }, merchants: [STAND, CART], foods: { noodles: 24 }, ...more } });
const setRules = (dir, patch) => { const f = path.join(dir, 'rules.json'); writeWhole(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), ...patch })); };
const both = (...l) => Promise.all(l.map((f) => f())); // folders of their own, side by side, because each of them mostly waits

// ---------- letting go ----------
t(1, 'an offer of today that somebody took: nothing is kept aside for it any more, so the hungry agent gets its meal the same day (30 crystal, 20 of them went with the offer, a meal costs 3), with the piece switched off; the same when the offer was taken while no driver ran (about 3 min)', () => both(async () => {
  const dir = panel({ ...poor(30), pieces: { stocker: stepped({ offer: [OFFER(20)] }) } });
  await on(dir, async () => { const a = await offered(dir); await does(dir, 'piece stocker off'); await isState(dir, 'stocker', 'off'); await look(dir, a, true); const g = await gone(dir, TAKEN); await hungry(dir); await meal(dir, 7, 'switched off'); assert(looks(dir, g).length >= 1, 'a meal without a look at the list'); }, LIFE);
}, async () => {
  const dir = panel({ ...poor(30), pieces: { stocker: stepped({ offer: [OFFER(20)] }) } });
  await on(dir, async () => { await look(dir, await offered(dir), true); }, LIFE);
  const w = worldOf(dir); w.tradeOffers = []; w.items.crystal -= 20; w.items.iron_ore = 1; w.hunger = HUNGRY; writeWhole(path.join(dir, 'world.json'), JSON.stringify(w));
  await on(dir, async () => { await meal(dir, 7, 'taken while no driver ran'); assert(spentToday(dir) === 20, `crystalToday ${spentToday(dir)}, want 20`); noTrip(dir); }, LIFE);
}));
t(2, 'while the offer is open its crystal is kept aside, also from a hungry agent: 22 crystal, 20 in the offer, a meal costs 3: no meal, after the driver has seen the list and after a restart; closed with nobody taking it, the agent gets its meal, and the 20 stay on the count (about 3 min)', async () => {
  const dir = panel({ ...poor(22), pieces: { stocker: stepped({ offer: [OFFER(20)], buy: [BUY] }, { entry: { crystalPerDay: 20 } }) } });
  await on(dir, async () => { const a = await offered(dir); await hungry(dir); await look(dir, a, true); await ticks(dir, 8); noMeal(dir, 'open'); }, LIFE);
  await on(dir, async (p, t0) => {
    await look(dir, t0, true); await ticks(dir, 8); noMeal(dir, 'open, after a restart'); assert(isOpen(dir) && crystal(dir) === 22, `setup: the offer is gone, or the bag has ${crystal(dir)}`);
    await gone(dir); await meal(dir, 19, 'closed'); await change(dir, { items: { crystal: 50 } }); await ticks(dir, 3); same(await step(dir, 'buy'), ['money'], 'a purchase of the piece that day'); assert(spentToday(dir) === 20, `crystalToday ${spentToday(dir)}, want 20`);
  }, LIFE);
});
t(3, 'the agent earns 30 crystal at the moment the offer of 20 is taken, so the bag has more than before: it gets its meal of 3, and no second one, because the owner\'s limit is 23 a day and the 20 stay counted; the piece (20 a day) gets nothing more either (about 3 min)', async () => {
  const dir = panel({ ...poor(22), config: { spend: { crystalFloor: 0, crystalPerDay: 23 } }, pieces: { stocker: stepped({ offer: [OFFER(20)], buy: [BUY] }, { entry: { crystalPerDay: 20 } }) } });
  await on(dir, async () => {
    const a = await offered(dir); await hungry(dir); await look(dir, a, true); await ticks(dir, 4); noMeal(dir, 'open');
    await gone(dir, { crystal: 10, iron_ore: 1 }); await meal(dir, 29, 'taken, and 30 earned'); await waitFor(() => reached(dir, 'eat').length, 60000, 'the meal to be eaten'); await hungry(dir); await ticks(dir, 8);
    same(await step(dir, 'buy'), ['money'], 'a purchase of the piece'); assert(buys(dir).length === 1 && crystal(dir) === 29 && spentToday(dir) === 20, `${buys(dir).length} purchases, ${crystal(dir)} crystal left, crystalToday ${spentToday(dir)}; want 1, 29 and 20`); noTrip(dir);
  }, LIFE);
});
t(4, 'goods: 30 of 50 log are in an open offer, so a quest for 25 is not handed in; closed with nobody taking it, it is; taken while 10 more come in (30 in the bag), it is too, and the piece can sell the last 5 (about 3 min)', () => both(...[['closed', {}, 25], ['taken', { log: -20, iron_ore: 1 }, 5]].map(([what, items, left]) => async () => {
  const dir = panel({ over: { quests: [quest('wood_gift', { log: 25 })] }, pieces: { stocker: stepped({ offer: [OFFER(30, 'log')], sell: ["'trade', 'Wood Buyer', 'log', 5"] }) } });
  await on(dir, async () => {
    const a = await offered(dir); await does(dir, 'quests auto'); await look(dir, a, true); await ticks(dir, 6); // `auto` only now, so that the offer comes before the quest
    assert(delivers(dir).length === 0 && bagOf(dir).log === 50, `${what}: with the offer open: ${delivers(dir).length} quests handed in, log ${bagOf(dir).log}`);
    await gone(dir, items); await waitFor(() => delivers(dir).length, LONG, `${what}: the quest to be handed in`); await ticks(dir, 3); assert(delivers(dir).length === 1 && (bagOf(dir).log ?? 0) === left, `${what}: ${delivers(dir).length} quests, log ${bagOf(dir).log}, want ${left}`);
    if (left === 5) same(await step(dir, 'sell'), ['confirmed'], `${what}: selling the last 5`);
  }, LIFE);
})));

// ---------- not on the list, and still open ----------
t(5, 'an offer that is not on the list yet counts as open for its first 3 minutes (22 crystal, 20 in the offer, a hungry agent, a meal of 3): no meal in that time, though the driver looks, about once a minute; after it the crystal is free, also when the City\'s answer was lost (502); one that shows up on the list late stays open (about 5 min)', () => {
  const NUMBER = { reply: { 'offer-trade': { times: null, stdout: { submitted: true, outcome: { status: 'confirmed', offerId: ID } } } } }; const LOST = { fail: { 'offer-trade': { times: null, stderr: '502 Bad Gateway' } } };
  return both(...[['with a number', NUMBER, 'confirmed', false], ['the answer lost', LOST, 'unknown', false], ['on the list late', NUMBER, 'confirmed', true]].map(([what, rules, first, late]) => async () => {
    const dir = panel({ ...poor(22, { tradeOffers: [] }), rules, pieces: { stocker: stepped({ offer: [OFFER(20)], buy: [BUY] }, { entry: { crystalPerDay: 20 } }) } });
    await on(dir, async () => {
      const a = await offered(dir, first); await hungry(dir); const until = (s) => sleep(Math.max(0, a + s * 1000 - Date.now()));
      if (late) { await until(45); await change(dir, { world: { tradeOffers: [MINE(ID)] } }); }
      await until(172); noMeal(dir, `${what}: in the first 3 minutes`); const n = looks(dir, a).length; assert(n >= 2 && n <= 6, `${what}: ${n} looks at the list in 172 s, want about one a minute`);
      if (late) { await until(185); await look(dir, Date.now(), true); await ticks(dir, 6); noMeal(dir, `${what}: after 3 minutes, on the list`); return; }
      await meal(dir, 19, `${what}: after 3 minutes`); await change(dir, { items: { crystal: 50 } }); await ticks(dir, 3); same(await step(dir, 'buy'), ['money'], `${what}: a purchase of the piece that day`);
    }, LIFE);
  }));
});
t(6, 'the list is full (100 offers of others), and the list of the item alone is full too: the offer is taken as open, also after 3 minutes: no meal; the driver did ask for the offer\'s item alone, the one that is not crystal (iron_ore); a list with room, without the offer: the crystal is free (about 5 min)', async () => {
  const others = (n) => ({ reply: { 'trade-offers': { times: null, stdout: { offers: Array.from({ length: n }, (x, i) => offerOf(`x-${i}`, 'crystal', 5, 'iron_ore', 1)) } } } });
  const dir = panel({ ...poor(22), pieces: { stocker: stepped({ offer: [OFFER(20)] }) } });
  await on(dir, async () => {
    const a = await offered(dir); await hungry(dir); await look(dir, a, true); setRules(dir, others(100)); const full = Date.now();
    await waitFor(() => looks(dir, full).filter((c) => !c.args.includes('--item')).length >= 2, LONG, 'two looks at the full list'); await sleep(Math.max(0, a + 200000 - Date.now())); await ticks(dir, 6);
    noMeal(dir, 'both lists are full'); const alone = looks(dir, full).filter((c) => c.args.includes('--item')); assert(alone.length && alone.every((c) => c.args[c.args.indexOf('--item') + 1] === 'iron_ore'), `it did not ask for iron_ore alone: ${brief(looks(dir, full))}`);
    setRules(dir, others(3)); await meal(dir, 19, 'a list with room');
  }, LIFE);
});

// ---------- an offer that was taken, as a cover ----------
t(7, 'an offer of 30 was taken, the driver has seen that it is off the list, and then the City takes 25 for a "free" word in a turn: the offer explains nothing any more: tripped after that turn, and the 25 are counted with the 30; also with 25 crystal earned in between, and with a restart in between (about 3 min)', () => both(...[false, true].map((restart) => async () => {
  const dir = panel({ over: { talkFee: 25 }, pieces: { stocker: stepped({ offer: [OFFER(30)], talk: ["'speak', 'a-2', 'hello'"] }) } }); let g = 0;
  const talks = async () => { if (!restart) await change(dir, { items: { crystal: 25 } }); await ticks(dir, 3); same(await step(dir, 'talk'), ['confirmed'], 'the word'); await isTripped(dir); await ticks(dir, 2); const want = restart ? 445 : 470; assert(crystal(dir) === want && spentToday(dir) === 55, `${crystal(dir)} crystal left, crystalToday ${spentToday(dir)}, want ${want} and 55`); };
  await on(dir, async () => { await look(dir, await offered(dir), true); g = await gone(dir, { crystal: -30, iron_ore: 1 }); if (!restart) { await look(dir, g, false); await talks(); } }, LIFE);
  if (restart) await on(dir, async () => { await look(dir, g, false); await talks(); }, LIFE);
})));
t(8, 'an offer that was taken just before the turn can hide such a charge once, and up to its own price: with an offer of 30 and 10 for a word, the second word trips at the latest; with an offer of 10 and 25 for a word, the first one trips', () => both(...[[30, 10, 2], [10, 25, 1]].map(([price, fee, most]) => async () => {
  const dir = panel({ over: { talkFee: fee }, pieces: { stocker: stepped({ offer: [OFFER(price)], one: ["'speak', 'a-2', 'one'"], two: ["'speak', 'a-2', 'two'"] }) } });
  await on(dir, async () => {
    await offered(dir); await gone(dir, { crystal: -price, iron_ore: 1 }); await step(dir, 'one'); const early = await waitFor(() => trippedOf(dir, 'stocker'), 5000, 'x').catch(() => null);
    if (!early && most === 2) await step(dir, 'two'); await isTripped(dir); assert(reached(dir, 'speak').length <= most, `${reached(dir, 'speak').length} words before the trip`);
  }, LIFE);
})));
t(9, 'an honest offer trips nobody: taken just before a turn, or while no driver runs; two turns with a free word right after it, and one more when the driver has seen that it is gone; the 20 are counted once (about 2 min)', () => both(...[false, true].map((stopped) => async () => {
  const word = (k) => [`'speak', 'a-2', '${k}'`]; const dir = panel({ pieces: { stocker: stepped({ offer: [OFFER(20)], one: word('one'), two: word('two'), three: word('three') }) } });
  const rest = async (g) => { await step(dir, 'one'); await step(dir, 'two'); await look(dir, g, false); await ticks(dir, 3); same(await step(dir, 'three'), ['confirmed'], 'the last word'); await ticks(dir, 2); noTrip(dir); assert(crystal(dir) === 480 && spentToday(dir) === 20, `${crystal(dir)} crystal left, crystalToday ${spentToday(dir)}, want 480 and 20`); };
  await on(dir, async () => { await offered(dir); if (!stopped) await rest(await gone(dir, TAKEN)); }, LIFE);
  if (stopped) { const w = worldOf(dir); w.tradeOffers = []; w.items.crystal -= 20; w.items.iron_ore = 1; writeWhole(path.join(dir, 'world.json'), JSON.stringify(w)); await on(dir, async (p, t0) => { await rest(t0); }, LIFE); }
})));

t(12, 'the offer of 20 is taken in the turn, and at the end of that turn the City refuses the look at the list (429, or 502), or that and the look at the bag (429): the honest piece is not switched off, not then and not when the City answers again; the 20 are counted once (about 3 min)', () => both(...[[['trade-offers'], 'HTTP 429 Too Many Requests'], [['trade-offers'], '502 Bad Gateway'], [['trade-offers', 'inventory'], 'HTTP 429 Too Many Requests']].map(([cmds, stderr]) => async () => {
  const what = `${cmds.join(' and ')}: ${stderr}`; const dir = panel({ pieces: { stocker: stepped({ offer: [OFFER(20)], turn: ["'speak', 'a-2', 'one'", TAKEN_NOW, REFUSE_NOW(cmds, stderr)], after: ["'speak', 'a-2', 'two'"] }) } });
  await on(dir, async () => {
    await offered(dir); put(dir, 'turn'); const [d] = await saw(dir, 'stocker', 'done-turn', { ms: 90000 }); same(verdicts(dir, 'stocker').slice(1), ['confirmed'], `${what}: the first word`); await sleep(8000); noTrip(dir);
    assert(cmds.some((k) => reached(dir, k, d.t).some((c) => c.code !== 0)), `setup, ${what}: no look was refused after the turn`); const n = answersAgain(dir);
    await waitFor(() => turnsOf(dir, 'stocker').length >= 2, 90000, `${what}: the line of the turn`); await look(dir, n, false); noTrip(dir); await sleep(Math.max(0, n + 65000 - Date.now())); // after a "too many requests" commands may get `rate` for a minute
    same(await step(dir, 'after'), ['confirmed'], `${what}: a word in a later turn`); await ticks(dir, 2); noTrip(dir); assert(crystal(dir) === 480 && spentToday(dir) === 20, `${what}: ${crystal(dir)} crystal left, crystalToday ${spentToday(dir)}, want 480 and 20`);
  }, LIFE);
})));
t(13, 'the same open offer never hides a second charge: an offer of 30 stays open, the City takes 10 for each "free" word and refuses the look at the list (502) at the end of the turn: the second word trips at the latest, also after a restart, and when the driver has seen the open offer in between; an offer of 10 does not hide 25 at all (about 3 min)', () => both(...[['at once', 30, 10], ['a restart', 30, 10], ['seen in between', 30, 10], ['too dear', 10, 25]].map(([what, price, fee]) => async () => {
  const no = REFUSE_NOW(['trade-offers'], '502 Bad Gateway'); const dir = panel({ over: { talkFee: fee }, pieces: { stocker: stepped({ offer: [OFFER(price)], one: ["'speak', 'a-2', 'one'", no], two: ["'speak', 'a-2', 'two'", no] }) } }); const words = () => reached(dir, 'speak').length;
  const second = async () => {
    put(dir, 'two'); await waitFor(() => trippedOf(dir, 'stocker'), 120000, `${what}: the breaker to trip after the second word (words so far: ${words()})`); await ticks(dir, 2);
    assert(isOpen(dir) && words() <= 2, `${what}: ${words()} words before the trip, the offer is ${isOpen(dir) ? 'open' : 'gone'}`); assert(spentToday(dir) >= 40, `${what}: crystalToday ${spentToday(dir)}, want the 30 of the offer and 10 at least`);
  };
  await on(dir, async () => {
    await offered(dir); await step(dir, 'one'); assert(words() === 1 && crystal(dir) === 500 - fee, `setup, ${what}: ${words()} words, ${crystal(dir)} crystal left`);
    if (what === 'too dear') { await isTripped(dir); assert(isOpen(dir), `setup, ${what}: the offer is gone`); return; }
    if (what === 'seen in between') { await look(dir, answersAgain(dir), true); await ticks(dir, 3); } if (what !== 'a restart') await second();
  }, LIFE);
  if (what === 'a restart') await on(dir, second, LIFE);
})));

// ---------- the first 3 minutes over midnight, and the look at the bag ----------
// The look that lets such an offer go is the first one after its 3 minutes, and the page says no more than "about once a minute"
// for it. The driver's 3 minutes began somewhere in the call `offer-trade`, and a call is logged up to a second or two after
// it was sent. So a look that close to the end of the 3 minutes may still have come too early for the driver: then the next
// one lets go, if there is one. After the last look none comes any more.
const letsGo = async (dir, a) => {
  const from = reached(dir, 'offer-trade')[0].t + 180000; const l = await look(dir, from, false);
  if (l.t < a + 182500) await waitFor(() => looks(dir, l.t).length, 75000, 'one more look').catch(() => {});
};
t(14, 'an offer of 20 sent just before midnight (UTC) that the list never shows stays open for its first 3 real minutes on the new day too: the hungry agent (22 crystal) gets no meal, and a piece with 20 a day can buy nothing; after them the meal comes, and the new day has its own 20 (about 5 min)', () => {
  const rules = { reply: { 'offer-trade': { times: null, stdout: { submitted: true, outcome: { status: 'confirmed', offerId: ID } } } } }; const entry = { crystalPerDay: 20 };
  const night = async (o, fn) => { const dir = panel({ rules, ...o }); setDay(dir, '2026-12-16'); await on(dir, async () => { const a = await offered(dir); setDay(dir, '2026-12-17'); await ticks(dir, 3); await fn(dir, a, (s) => sleep(Math.max(0, a + s * 1000 - Date.now()))); }, { ...LIFE, env: dayOf(dir) }); };
  return both(() => night({ ...poor(22, { tradeOffers: [] }), pieces: { stocker: stepped({ offer: [OFFER(20)] }, { entry }) } }, async (dir, a, until) => {
    await hungry(dir); await until(172); noMeal(dir, 'in the first 3 minutes'); assert(looks(dir, a).length >= 2, `${looks(dir, a).length} looks at the list in 172 s`); await meal(dir, 19, 'after 3 minutes');
  }), () => night({ over: { tradeOffers: [] }, pieces: { stocker: stepped({ offer: [OFFER(20)], early: [BUY], late: [BUY, BUY, BUY] }, { entry }) } }, async (dir, a, until) => {
    same(await step(dir, 'early'), ['money'], 'a purchase on the new day, at once'); assert(Date.now() < a + 170000, 'setup: that purchase came too late to tell'); await until(180); await letsGo(dir, a); await sleep(12000); await ticks(dir, 3);
    same(await step(dir, 'late'), ['confirmed', 'confirmed', 'money'], 'purchases after 3 minutes'); assert(crystal(dir) === 480, `${crystal(dir)} crystal left, want 480`); noTrip(dir);
  }));
});
t(15, 'the look that misses the offer frees nothing by itself: the crystal comes free with a look at the bag 10 seconds later or more. The hungry agent (30 crystal, 20 went with the offer) gets no meal before that, and no turn starts in between, though a second piece asks all the time (about 2 min)', async () => {
  const dir = panel({ ...poor(30), pieces: { stocker: stepped({ offer: [OFFER(20)] }), eager: { card: { may: ['talk'], spends: [] }, ask: "return flag('go') ? { v: 1, may: ['talk'], seconds: 20, why: 'x', goodUntil: eyes.now() + 300000 } : null;", turn: 'await turn.wait(4);' } } });
  await on(dir, async () => {
    await look(dir, await offered(dir), true); const g = await gone(dir, TAKEN); await hungry(dir); put(dir, 'go'); const l = await look(dir, g, false);
    const bag = await waitFor(() => reached(dir, 'inventory').find((c) => c.code === 0 && c.t >= l.t + 9000), 60000, 'a look at the bag 10 s after the look at the list'); // 1 s for the start of a program on a busy computer
    await meal(dir, 7, 'after that look at the bag'); const [m] = buys(dir); assert(m.t >= bag.t, `the meal came ${m.t - l.t} ms after the look at the list, before a look at the bag 10 s later`);
    const [s] = await saw(dir, 'eager', 'start', { t: l.end, ms: 90000 }); assert(s.t >= bag.t, `a turn started ${s.t - l.t} ms after the look at the list, before a look at the bag 10 s later`); noTrip(dir); noTrip(dir, 'eager');
  }, LIFE);
});

// ---------- letting go gives nobody more to spend ----------
t(16, 'a cancel of an offer that was already taken frees nothing: it is not confirmed, and the piece (20 a day) can buy nothing after it: taken just before the turn, and taken in the turn right before the cancel; after a restart too (about 1 min)', () => both(...[false, true].map((inside) => async () => {
  const what = inside ? 'taken in the turn' : 'taken before the turn'; const dir = panel({ pieces: { stocker: stepped({ offer: [OFFER(20)], undo: [...(inside ? [TAKEN_NOW] : []), `'cancel-trade', '${ID}'`, BUY], again: [BUY] }, { entry: { crystalPerDay: 20 } }) } });
  await on(dir, async () => { await offered(dir); if (!inside) await gone(dir, TAKEN); const v = await step(dir, 'undo'); assert(v.length === 2 && v[0] !== 'confirmed' && v[1] === 'money', `${what}: the cancel and a purchase after it: ${show(v)}`); await ticks(dir, 2); noTrip(dir); }, LIFE);
  await on(dir, async () => { same(await step(dir, 'again'), ['money'], `${what}: a purchase after a restart`); await ticks(dir, 2); assert(crystal(dir) === 480 && spentToday(dir) === 20, `${what}: ${crystal(dir)} crystal left, crystalToday ${spentToday(dir)}, want 480 and 20`); noTrip(dir); }, LIFE);
})));
t(10, 'letting go gives no new amount: `one` has 20 a day, `two` 100, the owner allows 30 together; after the offer of 20 was taken and the driver has let go, `one` can neither offer nor buy again, a cancel of the taken offer gives nothing back, `two` gets no more than the 10 that were left, all of it after a restart too; the next day has its own 30, not more (about 3 min)', async () => {
  const dir = panel({ config: { spend: { crystalFloor: 0, crystalPerDay: 30 } }, pieces: { one: stepped({ offer: [OFFER(20)], more: [`'cancel-trade', '${ID}'`, OFFER(20), BUY], again: [BUY], next: [BUY, BUY, BUY] }, { entry: { crystalPerDay: 20 } }), two: stepped({ first: [BUY, BUY], more2: [BUY], again2: [BUY], next2: [BUY, BUY] }, { entry: { crystalPerDay: 100 } }) } }); setDay(dir, '2026-12-16');
  await on(dir, async () => {
    const a = await offered(dir, 'confirmed', 'one'); same(await step(dir, 'first', 'two'), ['confirmed', 'money'], '`two` with the offer open'); await look(dir, a, true); await look(dir, await gone(dir, TAKEN), false); await ticks(dir, 3);
    const m = await step(dir, 'more', 'one'); assert(m[0] !== 'confirmed', `the cancel of a taken offer: ${m[0]}`); same(m.slice(1), ['money', 'money'], '`one` after the driver let go'); same(await step(dir, 'more2', 'two'), ['money'], '`two` after the driver let go');
  }, { ...LIFE, env: dayOf(dir) });
  await on(dir, async () => {
    same([await step(dir, 'again', 'one'), await step(dir, 'again2', 'two')], [['money'], ['money']], 'after a restart'); await ticks(dir, 2); same([spentToday(dir, 'one'), spentToday(dir, 'two'), crystal(dir)], [20, 10, 470], 'crystalToday of both, and the bag');
    setDay(dir, '2026-12-17'); await ticks(dir, 3); same(await step(dir, 'next', 'one'), ['confirmed', 'confirmed', 'money'], '`one` on the next day'); same(await step(dir, 'next2', 'two'), ['confirmed', 'money'], '`two` on the next day'); assert(crystal(dir) === 440, `${crystal(dir)} crystal left, want 440`); noTrip(dir, 'one'); noTrip(dir, 'two');
  }, { ...LIFE, env: dayOf(dir) });
});
t(11, 'the offer is taken at the very moment the driver looks at the list, so its last look at the bag still has the crystal: nothing is bought below the floor (100 crystal, a floor of 75, 20 in the offer, an axe of 10 that the driver itself wants, a purchase of 10 by the piece); with 10 more in the bag exactly one of them goes out (about 4 min)', async () => {
  const dir = panel({ over: { items: { crystal: 100 }, merchants: [STAND, shop('Axe Shop', 'iron_axe', 10)], sources: [WOODS], tools: TOOLS, ownOffersTaken: 3 }, config: { spend: { crystalFloor: 75, crystalPerDay: 100000 } }, pieces: { stocker: stepped({ offer: [OFFER(20)], buy: [BUY], late: [BUY] }) } });
  const low = () => assert(crystal(dir) >= 75 && buys(dir).length === 0, `below the floor of 75: ${crystal(dir)} crystal left, bought: ${buys(dir).map((b) => b.raw).join(' | ') || 'nothing'}`);
  await on(dir, async () => {
    await offered(dir); assert(isOpen(dir), 'setup: the offer was taken before it was seen'); await does(dir, 'tools on iron_axe'); await waitFor(() => !isOpen(dir), LONG, 'the offer to be taken at a look of the driver'); put(dir, 'buy'); await ticks(dir, 10);
    assert(crystal(dir) <= 80, `setup: the bag has ${crystal(dir)} after the offer was taken`); low(); await saw(dir, 'stocker', 'done-buy', { ms: 90000 }); same(verdicts(dir, 'stocker').slice(1), ['money'], 'the purchase of the piece'); low();
    await change(dir, { items: { crystal: 10 } }); await waitFor(() => buys(dir).length, LONG, 'one purchase, with 90 in the bag'); same(await step(dir, 'late'), ['money'], 'one more purchase'); await ticks(dir, 6); assert(buys(dir).length === 1 && crystal(dir) === 80, `${buys(dir).length} purchases, ${crystal(dir)} crystal left, want 1 and 80`);
  }, LIFE);
});
