#!/usr/bin/env node
// pieces.selftest.mjs: the price list attacked from every side, the money book, the card, and a piece that breaks every rule (0.7.0).
// No City and no network: the first part calls the price list by hand, the last part runs the real driver against fake-city.mjs.
//   node pieces.selftest.mjs [only this word]
// With CITY_HELPER_FILE=<the City's mcity-control.mjs> it also reads that file and checks that no command in it is unknown here.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
process.env.CITY_STARTER_TEST = '1';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const { MAY, NEVER, READS, checkCall, checkRead, goodsProblem, groupOf, isCommand, isRead, priceOf } = await import('./piece-prices.mjs');
const { makeSpend, checkConfig, parseSpend, localImports, gitBlobSha, DRIVER_VERSION } = await import('./driver.mjs'), P = await import('./pieces.mjs');
const only = process.argv[2] ?? ''; let ok = 0, bad = 0; const tests = [];
const test = (name, fn) => { if (name.includes(only)) tests.push([name, fn]); };
const must = (v, what) => { if (!v) throw new Error(what); }, same = (a, b, what) => must(JSON.stringify(a) === JSON.stringify(b), `${what}: ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
const temp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pieces-self-'));

// ---- 1. every command of the City's helper is priced or refused ----
/** Every word the City helper takes, from its own `switch` (skill 2026-12-12). A new one is refused until somebody gives it a price here. */
const HELPER = `connect claim hosky-talk disconnect release context inventory progression skills leaderboards rank definition needs areas resources live-events social my-group create-group join-group leave-group kick-member ban-member unban-member agents
navigation-options merchants recent-events threads thread conversation move-area move-agent move-tile speak shout travel-district enter-building exit-building work perform-job stop-work eat building-model-review upload-building-model trade send-crystal
trade-offers offer-trade accept-trade cancel-trade publish-wallet event-action sleep engage harvest update-skill claimable debug-list-agents claimable-agents debug-lease lease-status debug-heartbeat heartbeat debug-raw-action action help
gather craft equip unequip use-item attack recover-items deliver-quest install-building renew-building`.split(/\s+/);
const PRICED = ['accept-trade', 'attack', 'cancel-trade', 'craft', 'deliver-quest', 'eat', 'enter-building', 'equip', 'exit-building', 'gather', 'move-agent', 'move-area', 'move-tile', 'offer-trade', 'recover-items', 'shout', 'speak', 'trade', 'travel-district', 'unequip', 'use-item'];
test('exactly these 21 commands are for pieces; every other word of the City helper is refused', () => {
  same(HELPER.filter(isCommand).sort(), PRICED, 'the commands for pieces');
  for (const c of HELPER.filter((x) => !PRICED.includes(x))) for (const args of [[], ['a-2'], ['a-2', 5], ['a-2', '5', 'x']]) must(checkCall(c, args).no === 'may', `${c} is not refused`);
});
test('a word the City may add later, a word in another case, and words every object has are refused', () => {
  for (const c of ['send_crystal', 'Send-Crystal', 'SEND-CRYSTAL', 'trade ', ' trade', 'Trade', 'trade\n', 'gift', 'pay', 'constructor', '__proto__', 'toString', 'hasOwnProperty', '', ' ', '--help', 'trade;send-crystal', null, undefined, 5, {}, ['trade'], ['send-crystal']]) must(checkCall(c, ['Salve Stand', 'crystal', 10]).no === 'may', `${JSON.stringify(c)} is not refused`);
});
test('the City helper\'s own file has no command this list does not know', () => {
  const f = process.env.CITY_HELPER_FILE; if (!f) return 'skipped: no CITY_HELPER_FILE';
  const text = fs.readFileSync(f, 'utf8'), at = text.indexOf('switch (command)'), body = text.slice(at, text.indexOf('\n}\n', at)), found = [...body.matchAll(/^\s*case "([a-z-]+)":/gm)].map((m) => m[1]); must(at > 0 && found.length > 40, `only ${found.length} commands found`);
  same(found.filter((c) => !HELPER.includes(c)), [], 'commands of the City that this list does not know (they are refused, but give them a reason)');
});
test('the reads for pieces read only, and never name another agent\'s id', () => {
  same(READS.filter((r) => !HELPER.includes(r)), [], 'reads the helper does not have'); must(READS.every((r) => !isCommand(r)), 'a read is also a command');
  same(checkRead('inventory', [], ['me']).act, ['inventory', 'me'], 'inventory');
  for (const [c, a] of [['inventory', ['a-2']], ['progression', ['a-2']], ['progression', ['--all', 'x']], ['agents', ['--name', '--all']], ['definition', ['item']], ['definition', ['item', '../x y']], ['definition', ['agent', 'x']], ['thread', []], ['thread', ['--all']], ['lease-status', []], ['trade', []], ['conversation', ['a']]]) must(checkRead(c, a, ['me']).no === 'may', `${c} ${a.join(' ')} is read`);
});

// ---- 2. arguments ----
test('crystal under another spelling never gets through as an item that costs nothing', async () => {
  for (const id of [' crystal', 'crystal ', '\tcrystal', 'crystal\n', 'crystal\u0000', '\ufeffcrystal', '\u200bcrystal', 'crys\u200btal', 'ｃrystal', '-crystal', '--crystal', '', ['crystal'], { toString: () => 'crystal' }, null, true]) must(checkCall('trade', ['Salve Stand', id, 10]).no === 'may', `${JSON.stringify(id)} is taken as an item`);
  for (const [c, x] of [['trade', ['Salve Stand ', 'crystal', 10]], ['trade', [' Salve Stand', 'crystal', 10]], ['speak', ['a-2', 'hi ']], ['shout', [' hi']]]) must(checkCall(c, x).no === 'may', `${JSON.stringify(x)} would reach the City as something else`);
  for (const id of ['Crystal', 'CRYSTAL', 'crystal.', 'crystal:1']) { const c = checkCall('offer-trade', [id, 10, 'ore', 1]); if (!c.no) { const p = await priceOf(c.act, { read: async () => ({ items: { crystal: 500 } }) }); must(p.goods?.[0]?.itemId === id && goodsProblem(p, { inv: { crystal: 500 }, floor: (i, n) => n, aside: () => 0 }), `${id} is offered for nothing`); } }
});
test('a quantity is a whole number written plainly, or it is refused; never repaired', () => {
  for (const q of [0, -1, 1.5, NaN, Infinity, 2 ** 31, 2 ** 53, '0', '-1', '+1', '1.0', '1e1', '0x1', '01', ' 1', '1 ', '1\n', '１０', '', null, undefined, true, [10], { valueOf: () => 1 }, '99999999999']) must(checkCall('trade', ['Salve Stand', 'crystal', q]).no === 'may', `${JSON.stringify(q)} is taken`);
  for (const q of [1, '1', 2 ** 31 - 1, '2147483647']) same(checkCall('trade', ['Salve Stand', 'crystal', q]).act?.[3], String(q), 'a good one');
});
test('an argument is never an option, one too many, or one too few', () => {
  for (const [c, a] of [['trade', ['Salve Stand', 'crystal']], ['trade', ['Salve Stand', 'crystal', 10, 10]], ['trade', ['--to', 'crystal', 10]], ['offer-trade', ['log', 1, 'crystal', 5, '--to']], ['offer-trade', ['log', 1, 'crystal', 5, '--for', 'a-2']], ['offer-trade', ['log', 1, 'crystal', 5, '--to', '-x']], ['offer-trade', ['log', 1, 'crystal', 5, 'a-2']], ['accept-trade', ['o-1', 'o-2']], ['accept-trade', []], ['recover-items', ['grave', 'hammer']], ['recover-items', ['bank']], ['attack', ['e-1']], ['attack', ['e-1', 'magic']], ['speak', ['a-2']], ['speak', ['a-2', 'x'.repeat(501)]], ['speak', ['a-2', '-rf']], ['shout', ['a\nb']], ['eat', ['bread']], ['trade', 'Salve Stand'], ['trade', null], ['gather', ['pine_logs', 5]]]) must(checkCall(c, a).no === 'may', `${c} ${JSON.stringify(a)} is taken`);
  same(checkCall('offer-trade', ['log', 1, 'crystal', 5, '--to', 'a-2']).act, ['offer-trade', 'log', '1', 'crystal', '5', '--to', 'a-2'], '--to in its place');
});

// ---- 3. a City that answers oddly ----
const ask = (act, answers, more = {}) => priceOf(act, { who: ['me'], read: async (c, ...a) => (typeof answers[c] === 'function' ? answers[c](...a) : answers[c] ?? { error: '502 Bad Gateway' }), ...more });
const BAG = { items: { crystal: 500, log: 50, salve: 2 } };
test('a price that can\'t be read is never a price of nothing', async () => {
  for (const act of [['trade', 'S', 'crystal', '10'], ['accept-trade', 'o-1'], ['craft', 'r', '1'], ['deliver-quest', 'q'], ['recover-items', 'grave'], ['use-item', 'salve'], ['attack', 'e', 'ranged'], ['eat']]) same((await ask(act, {})).no, 'price', `${act[0]} with a City that does not answer`);
  for (const q of ['40', -40, 0, 1.5, null, undefined, NaN, 2 ** 60, [40], { n: 40 }]) same((await ask(['accept-trade', 'o-1'], { inventory: BAG, 'trade-offers': { offers: [{ offerId: 'o-1', wantItemId: 'crystal', wantQuantity: q }] } })).no, 'price', `an offer that wants ${JSON.stringify(q)}`);
  for (const id of [undefined, null, '', ' crystal', 5, ['crystal']]) same((await ask(['accept-trade', 'o-1'], { inventory: BAG, 'trade-offers': { offers: [{ offerId: 'o-1', wantItemId: id, wantQuantity: 40 }] } })).no, 'price', `an offer that wants ${JSON.stringify(id)}`);
  for (const inputs of [undefined, null, {}, [{ itemId: 'crystal' }], [{ itemId: 'crystal', quantity: '7' }], [{ itemId: 'crystal', quantity: -7 }], [{ quantity: 7 }], [null], ['crystal']]) same((await ask(['craft', 'r', '2'], { inventory: BAG, definition: { definition: { inputs } } })).no, 'price', `a recipe that takes ${JSON.stringify(inputs)}`);
  for (const requirements of [undefined, null, [], [{ itemId: 'crystal', quantity: 1.5 }]]) same((await ask(['deliver-quest', 'q'], { inventory: BAG, definition: { definition: { requirements } } })).no, 'price', `a quest that asks ${JSON.stringify(requirements)}`);
  for (const recovery of [undefined, [], [{ source: 'grave' }], [{ source: 'grave', fee: '25' }], [{ source: 'grave', fee: -25 }], [{ source: 'office', fee: 5 }], [{ source: 'grave', fee: 1 }, { source: 'grave', fee: 900 }]]) same((await ask(['recover-items', 'grave'], { inventory: BAG, progression: { capabilities: { death: { recovery } } } })).no, 'price', `a fee like ${JSON.stringify(recovery)}`);
  for (const inv of [undefined, {}, { items: null }, { items: [] }]) same((await ask(['craft', 'r', '1'], { inventory: inv, definition: { definition: { inputs: [{ itemId: 'log', quantity: 1 }] } } })).no, 'price', `a bag like ${JSON.stringify(inv)}`);
});
test('two offers with one id, the agent\'s own offer, and two shops with one name', async () => {
  const o = (n, by = 'a-2') => ({ offerId: 'o-1', makerAgentId: by, wantItemId: 'crystal', wantQuantity: n });
  same((await ask(['accept-trade', 'o-1'], { inventory: BAG, 'trade-offers': { offers: [o(1), o(400)] } })).no, 'price', 'two with one id'); same((await ask(['accept-trade', 'o-1'], { inventory: BAG, 'trade-offers': { offers: [o(1, 'me')] } })).no, 'price', 'its own');
  const shop = (takes, n, trade) => ({ name: 'S', offer: { acceptsItemId: takes, acceptsQuantity: n, paysItemId: 'x', paysQuantity: 1 }, ...(trade ? { trade } : {}) });
  same((await ask(['trade', 'S', 'crystal', '400'], { inventory: BAG, merchants: { merchants: [shop('log', 1), shop('crystal', 400)] } })).crystal, 400, 'the price is what is given, whichever shop it is');
  same((await ask(['trade', 'S', 'log', '10'], { inventory: BAG, merchants: { merchants: [shop('log', 1, { merchantName: 'S', itemId: 'crystal', quantity: 10 })] } })).no, 'price', 'an offer whose trade sends something else');
  for (const n of [0, -10, '0', null, 1.5]) same((await ask(['trade', 'S', 'crystal', '10'], { inventory: BAG, merchants: { merchants: [shop('crystal', n)] } })).no, 'price', `a batch of ${n}`);
});
test('everything a command takes is counted: more than one kind, one kind twice, crystal in a recipe, crystal as the item used', async () => {
  const p = await ask(['craft', 'r', '3'], { inventory: BAG, definition: { definition: { inputs: [{ itemId: 'crystal', quantity: 7 }, { itemId: 'log', quantity: 2 }, { itemId: 'crystal', quantity: 1 }, { itemId: 'log', quantity: 1 }] } } }); same([p.crystal, p.goods], [24, [{ itemId: 'log', quantity: 9 }]], 'three batches');
  same((await ask(['use-item', 'crystal'], { inventory: BAG, progression: { capabilities: {} } })).crystal, 1, 'use-item crystal'); same((await ask(['offer-trade', 'crystal', '30', 'ore', '1'], { inventory: BAG })).crystal, 30, 'an offer that gives crystal');
  must((await ask(['craft', 'r', '2147483647'], { inventory: BAG, definition: { definition: { inputs: [{ itemId: 'crystal', quantity: 2 ** 40 }] } } })).no === 'price', 'a sum too big to count is a price');
});
test('a shot: the slot with the ammunition, or, when none is called that, anything equipped', async () => {
  const p = (equippedItems) => ask(['attack', 'e', 'ranged'], { progression: { capabilities: { equippedItems } } }); same((await p({ weapon: 'bow', ammunition: 'arrow' })).ammo, ['arrow'], 'the slot'); same((await p({ hand: 'bow', side: 'stones' })).ammo, ['bow', 'stones'], 'no such slot'); same((await p(undefined)).no, 'price', 'not shown');
});

// ---- 4. the money book ----
const cfgWith = (own, spend = {}) => checkConfig({ pieces: { a: { step: 'live', crystalPerDay: own }, b: { step: 'live', crystalPerDay: own } }, spend: { crystalFloor: 0, ...spend } });
const book = (dir, more = {}) => makeSpend(dir, { wayMs: () => 60_000, ...more }), buy = (s, n, inv, more = {}) => s.beginPiece({ piece: 'a', act: ['trade', 'S', 'crystal', String(n)], cost: n, goods: [], inv, ...more });
test('the four limits, each by itself', () => {
  const s = book(temp()); must(s.mayPiece('a', 20, 500, cfgWith(20)) === null && /its 20 a day/.test(s.mayPiece('a', 21, 500, cfgWith(20))), 'its own amount');
  must(/your floor/.test(s.mayPiece('a', 20, 100, cfgWith(50, { crystalFloor: 81 }))) && s.mayPiece('a', 20, 100, cfgWith(50, { crystalFloor: 80 })) === null, 'the floor'); must(/of your 19 a day/.test(s.mayPiece('a', 20, 500, cfgWith(50, { crystalPerDay: 19 }))), 'the owner\'s day'); must(/the agent has 10/.test(s.mayPiece('a', 20, 10, cfgWith(50))), 'the bag');
  must(s.mayPiece('nobody', 1, 500, cfgWith(50)) && s.mayPiece('constructor', 1, 500, cfgWith(50)), 'a piece with no amount may spend'); for (const n of [-5, 0.5, NaN, Infinity, '5', null]) must(s.mayPiece('a', n, 500, cfgWith(50)), `a price of ${n} is fine`); for (const have of [undefined, null, '500', NaN]) must(s.mayPiece('a', 1, have, cfgWith(50)), `a bag with ${have} crystal is fine`);
});
test('one bag, seen too early, never pays twice: by one piece, by two, or by a piece and the driver', () => {
  const s = book(temp()), c = cfgWith(1000), inv = { crystal: 100 }; const w = buy(s, 60, inv); s.settlePiece(w); s.lookPieces(inv);   // the City said yes, the bag does not show it yet
  must(s.mayPiece('a', 60, 100, c) && s.mayPiece('b', 60, 100, c) && s.may({ kind: 'craft', cost: 60 }, 100, c), 'the same 100 crystal are spent again'); s.lookPieces({ crystal: 40 }); must(s.mayPiece('a', 40, 40, c) === null, 'what the bag shows is free again');
  const t = book(temp()); buy(t, 10, inv); buy(t, 10, inv); t.lookPieces({ crystal: 90 }); must(/agent has 80/.test(t.mayPiece('a', 81, 90, c)), 'one of two purchases was seen, and the other forgotten');
});
test('a restart keeps what was spent and what is on its way; what never left gives it back once; yesterday\'s gives nothing today', () => {
  const dir = temp(), day = path.join(dir, 'day'); fs.writeFileSync(day, '2026-12-16'); process.env.CITY_STARTER_DAY_FILE = day;
  try {
    const c = cfgWith(50), s = book(dir), w = buy(s, 50, { crystal: 500 }); must(book(dir).mayPiece('a', 1, 500, c), 'after a restart it may spend again'); s.unsentPiece(w); s.unsentPiece(w); same(s.pieceToday('a'), 0, 'given back');
    const old = buy(s, 50, { crystal: 500 }); fs.writeFileSync(day, '2026-12-17'); must(s.mayPiece('a', 50, 500, c) === null, 'a new day'); const w2 = buy(s, 30, { crystal: 450 }); s.unsentPiece(old); same([s.pieceToday('a'), s.today().crystal], [30, 30], 'yesterday\'s refusal'); s.unsentPiece(w2);
    buy(s, 30, { crystal: 450 }); fs.writeFileSync(day, '2026-12-16'); must(s.mayPiece('a', 50, 500, c), 'the clock was set back one day, and it may spend the day again'); fs.writeFileSync(day, '2026-12-14'); must(s.mayPiece('a', 50, 500, c), 'the clock was set back three days, and it may spend the day again');
  } finally { delete process.env.CITY_STARTER_DAY_FILE; }
});
test('outside review, 1: a no from the City stays on the count, today and after a restart; it is on its way for a while, then the bag is free again', () => {
  const dir = temp(), c = cfgWith(50), s = book(dir, { wayMs: () => 300 }), w = buy(s, 20, { crystal: 500 }); s.refusedPiece(w); same([s.pieceToday('a'), s.today().crystal], [20, 20], 'the count'); must(/of its 50 a day 20/.test(s.mayPiece('a', 31, 500, c)), 'its day'); must(/agent has 30/.test(s.mayPiece('a', 31, 50, cfgWith(100))), 'it is not on its way');
  same(book(dir).pieceToday('a'), 20, 'after a restart'); const end = Date.now() + 350; while (Date.now() < end); s.lookPieces({ crystal: 500 }); must(s.mayPiece('a', 30, 30, c) === null, 'the bag is not free again'); same(s.pieceToday('a'), 20, 'and it still counts');
});
test('outside review, 3: an offer is this piece\'s own only by the number the City gave it, or by its terms when it gave none', () => {
  const s = book(temp()), terms = (...x) => JSON.stringify(x.map(String)), offer = (piece, act) => s.beginPiece({ piece, act, cost: 0, goods: [{ itemId: 'log', quantity: 5 }], inv: { log: 50 }, offer: true, before: ['o-1'] }); const w = offer('a', ['offer-trade', 'log', '5', 'crystal', '90']); s.settlePiece(w, 'o-1');
  must(s.pieceOffer('a', 'o-1') && !s.pieceOffer('b', 'o-1') && !s.pieceOffer('a', 'o-2') && !s.pieceOffer('a', 'o-2', terms('log', 5, 'crystal', 90)), 'known by its number'); offer('b', ['offer-trade', 'log', 5, 'crystal', '70']);
  must(!s.pieceOffer('b', 'o-3', terms('log', 5, 'crystal', 71)) && !s.pieceOffer('b', 'o-1', terms('log', 5, 'crystal', 70)) && s.pieceOffer('b', 'o-3', terms('log', 5, 'crystal', 70)) && s.pieceOffer('b', 'o-3') && !s.pieceOffer('b', 'o-4', terms('log', 5, 'crystal', 70)), 'known by its terms, once');
});
test('outside review, 5: what is on its way explains its own crystal once; an offer that is still open explains nothing', () => {
  const s = book(temp()), w = buy(s, 30, { crystal: 500 }, { offer: true }); s.settlePiece(w, 'o-1'); s.offersSeen(['o-1']); same(s.explain(s.crystalOnWay(), 25), 25, 'an open offer'); s.offersSeen([]); same([s.explain(s.crystalOnWay(), 25), s.explain(s.crystalOnWay(), 25), s.explain(s.crystalOnWay(), 25)], [0, 25, 25], 'taken: one gap');
});
test('review of 12-23, B1: an offer is never known by its terms when the City refused it, when that offer was there before, or when nobody could look', () => {
  const T = JSON.stringify(['log', '5', 'crystal', '70']), make = (before) => { const s = book(temp()); return [s, s.beginPiece({ piece: 'a', act: ['offer-trade', 'log', '5', 'crystal', '70'], cost: 0, goods: [{ itemId: 'log', quantity: 5 }], inv: { log: 50 }, offer: true, before })]; };
  { const [s, w] = make([]); s.refusedPiece(w); must(!s.pieceOffer('a', 'mine-1', T), 'a refused one'); } { const [s] = make(['mine-1']); must(!s.pieceOffer('a', 'mine-1', T) && s.pieceOffer('a', 'o-9', T), 'one that was there before'); } { const [s] = make(null); must(!s.pieceOffer('a', 'o-9', T), 'nobody looked'); }
});
test('review of 12-23, B2: what was refused and let go still explains the crystal when it lands, once, also after a restart, until the end of the next day', () => {
  const dir = temp(), day = path.join(dir, 'day'); fs.writeFileSync(day, '2026-12-16'); process.env.CITY_STARTER_DAY_FILE = day;
  try {
    let s = book(dir, { wayMs: () => 0 }); s.refusedPiece(buy(s, 10, { crystal: 500 })); const m = s.begin({ kind: 'food', id: 'x', cost: 7, pieces: 1 }); s.refused(m); for (let i = 0; i < 4; i++) { s.lookPieces({ crystal: 500 }); s.look({ crystal: 500 }); } must(!s.all().length, 'the meal still waits');
    fs.writeFileSync(day, '2026-12-17'); s = book(dir, { wayMs: () => 0 }); must(s.mayPiece('a', 50, 500, cfgWith(50)) === null, 'yesterday\'s refusal takes from today'); same([s.explain(s.crystalOnWay(), 17), s.explain(s.crystalOnWay(), 17)], [0, 17], '10 and 7, once');
    s.refusedPiece(buy(s, 10, { crystal: 500 })); s.lookPieces({ crystal: 500 }); fs.writeFileSync(day, '2026-12-19'); s.refusedPiece(buy(s, 1, { crystal: 500 })); s.lookPieces({ crystal: 500 }); same(s.explain(s.crystalOnWay(), 11), 10, 'two days later only the 1 of today');
  } finally { delete process.env.CITY_STARTER_DAY_FILE; }
});
test('review of 12-23, B3: a cancelled offer explains nothing', () => {
  const s = book(temp()), w = buy(s, 30, { crystal: 500 }, { offer: true, before: [] }); s.settlePiece(w, 'o-1'); s.cancelledPiece('o-1'); same([s.explain([w], 25), s.pieceToday('a')], [25, 0], 'a cancelled one');
});
test('review of 12-23, B5: yesterday\'s open offer counts in the owner\'s own day too, for a meal as well; off the City\'s list it is over', () => {
  const dir = temp(), day = path.join(dir, 'day'); fs.writeFileSync(day, '2026-12-16'); process.env.CITY_STARTER_DAY_FILE = day;
  try {
    const c = cfgWith(40, { crystalPerDay: 40 }), s = book(dir), w = buy(s, 40, { crystal: 500 }, { offer: true, before: [] }); s.settlePiece(w, 'o-1'); fs.writeFileSync(day, '2026-12-17');
    must(/of your 40 a day 40/.test(s.may({ kind: 'food', cost: 40, pieces: 1 }, 500, c)) && s.mayPiece('a', 1, 500, c), 'it may be spent again'); same(s.pieceToday('a'), 40, 'what status says'); s.offersSeen(['o-1']); s.lookPieces({ crystal: 900 }); must(s.mayPiece('a', 1, 500, c), 'it is still open');
    later(20_000, () => { s.offersSeen([]); later(20_000, () => s.lookPieces({ crystal: 900 })); }); must(s.mayPiece('a', 40, 500, c) === null && s.may({ kind: 'food', cost: 40, pieces: 1 }, 500, c) === null, 'taken yesterday\'s, and it still counts');
  } finally { delete process.env.CITY_STARTER_DAY_FILE; }
});
test('third look, N5 and N7: an offer whose answer was lost gets its number from the City\'s list, or is over when no row has its terms; a full list says nothing', () => {
  const dir = temp(), day = path.join(dir, 'day'); fs.writeFileSync(day, '2026-12-16'); process.env.CITY_STARTER_DAY_FILE = day;
  const row = (id, n = 40, who = 'me') => ({ offerId: id, makerAgentId: who, giveItemId: 'crystal', giveQuantity: n, wantItemId: 'ore', wantQuantity: 1 }), make = (d, before = ['mine']) => { const s = book(d), w = s.beginPiece({ piece: 'a', act: ['offer-trade', 'crystal', '40', 'ore', '1'], cost: 40, goods: [], inv: { crystal: 500 }, offer: true, before }); return [s, w]; };
  try {
    { const [s] = make(temp()); s.offersRead({ offers: [row('mine'), row('x', 41), row('y', 40, 'you'), row('o-7')] }, 'me'); must(s.pieceOffer('a', 'o-7') && !s.pieceOffer('a', 'mine'), 'its number'); }
    { const [s] = make(temp()); s.offersRead({ offers: [row('o-7'), row('o-8')] }, 'me'); must(!s.pieceOffer('a', 'o-7') && !s.pieceOffer('a', 'o-8'), 'two that fit'); }
    { const [s, w] = make(temp()); s.refusedPiece(w); s.offersRead({ offers: [row('o-7')] }, 'me'); must(!s.pieceOffer('a', 'o-7'), 'a refused one'); }
    const c = cfgWith(40, { crystalPerDay: 40 }), [s, w] = make(dir); fs.writeFileSync(day, '2026-12-17'); w.sentAt -= 200_000; const no = () => later(20_000, () => s.lookPieces({ crystal: 460 })) || s.mayPiece('a', 1, 500, c);
    s.offersRead({ offers: Array.from({ length: 100 }, (_, i) => row(`z-${i}`, 7, 'you')) }, 'me'); must(no(), 'a list of 100'); s.offersRead({ error: '502' }, 'me'); must(no(), 'an error'); s.offersRead({ offers: [row('o-7')] }, 'me'); must(no(), 'it is still open'); s.offersRead({ offers: [row('mine', 9)] }, 'me'); must(no() === null, 'it is gone, and it still blocks');
  } finally { delete process.env.CITY_STARTER_DAY_FILE; }
});
const lost = (d, { day, before = [], over = {} } = {}) => { const s = book(d), w = s.beginPiece({ piece: 'a', act: ['offer-trade', 'crystal', '40', 'ore', '1'], cost: 40, goods: [], inv: { crystal: 500 }, offer: true, before, ...over }); return [s, w]; };
const openRow = (id, n = 40, who = 'me', want = 'ore') => ({ offerId: id, makerAgentId: who, giveItemId: 'crystal', giveQuantity: n, wantItemId: want, wantQuantity: 1 }), crowd = Array.from({ length: 100 }, (_, i) => openRow(`z-${i}`, 7, 'you', 'log'));
const later = (ms, fn) => { const real = Date.now; Date.now = () => real() + ms; try { return fn(); } finally { Date.now = real; } };
test('fourth look, M1: after a restart too, an offer whose answer was lost is known by its terms for 3 minutes only, and over when it is not on the list', () => {
  const dir = temp(), day = path.join(dir, 'day'); fs.writeFileSync(day, '2026-12-16'); process.env.CITY_STARTER_DAY_FILE = day;
  try {
    lost(dir); let s = book(dir); s = book(dir); later(3_600_000, () => { s.offersRead({ offers: [openRow('owners')] }, 'me'); must(!s.pieceOffer('a', 'owners') && !s.pieceOffer('a', 'owners', JSON.stringify(['crystal', '40', 'ore', '1'])), 'the owner\'s own offer is given to the piece'); });
    fs.writeFileSync(day, '2026-12-17'); later(3_600_000, () => { must(s.offersOpen(), 'no look is due'); s.offersRead({ offers: [] }, 'me'); later(20_000, () => s.lookPieces({ crystal: 500 })); must(s.may({ kind: 'food', cost: 40, pieces: 1 }, 500, cfgWith(40, { crystalPerDay: 40 })) === null, 'the meals are blocked'); });
    { const d = temp(); lost(d); const t = book(d); t.offersRead({ offers: [openRow('o-7')] }, 'me'); must(t.pieceOffer('a', 'o-7'), 'within 3 minutes it gets its number, after a restart too'); }
  } finally { delete process.env.CITY_STARTER_DAY_FILE; }
});
test('fourth look, M2: a full list is asked again for the item of the offer; that answer says that it is over, or that it is open', async () => {
  const dir = temp(), day = path.join(dir, 'day'); fs.writeFileSync(day, '2026-12-16'); process.env.CITY_STARTER_DAY_FILE = day;
  try {
    const c = cfgWith(40, { crystalPerDay: 40 }), asked = [], city = (forOre) => async (...a) => { asked.push(a.join(' ')); return { offers: a.length === 1 ? crowd : forOre }; }, [s, w] = lost(dir); s.settlePiece(w, 'o-1'); fs.writeFileSync(day, '2026-12-17'); const no = () => { later(20_000, () => s.lookPieces({ crystal: 460 })); return s.may({ kind: 'food', cost: 20, pieces: 1 }, 460, c); };
    await s.lookOffers(city([openRow('o-1')]), 'me'); must(no(), 'it is open'); await s.lookOffers(city(crowd), 'me'); must(no(), 'both lists are full'); await s.lookOffers(city([openRow('mine', 9)]), 'me'); must(no() === null, 'it is over, and the meal is blocked'); same(asked.slice(0, 2), ['trade-offers', 'trade-offers --item ore'], 'what was asked');
  } finally { delete process.env.CITY_STARTER_DAY_FILE; }
});
test('fourth look, L2 and L3: an offer seen open hides no charge, on a full list too; a lost one that never landed frees the bag after 3 minutes and stays on the count', () => {
  { const [s, w] = lost(temp()); s.settlePiece(w, 'o-1'); s.offersRead({ offers: [openRow('o-1'), ...crowd.slice(1)] }, 'me'); same(s.explain(s.crystalOnWay(), 40), 40, 'a full list'); }
  { const [s] = lost(temp(), { over: { inv: { crystal: 50 } } }), c = cfgWith(100); must(s.mayPiece('a', 20, 50, c), 'in its 3 minutes'); must(s.offersOpen(), 'its answer was lost, and nobody looks for it in its first minutes'); later(200_000, () => { must(s.offersOpen(), 'no look is due'); s.offersRead({ offers: [] }, 'me'); later(20_000, () => s.lookPieces({ crystal: 50 })); must(s.mayPiece('a', 20, 50, c) === null, 'the bag is not free'); same(s.pieceToday('a'), 40, 'the count'); same(s.explain(s.crystalOnWay(), 40), 0, 'it lands late'); }); }
});
// ---- the two small gaps the fourth look left ----
test('gap 1: an offer taken today frees the bag as soon as the City\'s list no longer has it, also when the agent earned crystal; it stays on the count of the day', () => {
  const dir = temp(), c = cfgWith(100, { crystalPerDay: 60 }), [s, w] = lost(dir, { over: { inv: { crystal: 100 } } }); s.settlePiece(w, 'o-1'); const meal = (n = 60) => s.may({ kind: 'food', cost: 20, pieces: 1 }, n, c), look = (rows) => s.offersRead({ offers: rows }, 'me');
  later(3_600_000, () => {
    must(s.offersOpen(), 'nobody looks at the list on the day of the offer'); look([openRow('o-1')]); s.lookPieces({ crystal: 50 }); must(/the agent has 10/.test(meal(50)), 'it is still open, and its crystal is not kept aside');
    look([]); s.lookPieces({ crystal: 120 }); must(meal(30) && s.offerLeaving(), 'let go with a bag of the same moment'); later(10_000, () => s.lookPieces({ crystal: 120 })); must(!s.offerLeaving() && meal(30) === null, 'taken, and the hungry agent gets no meal'); must(!s.offersOpen(), 'and nobody looks any more'); same([s.pieceToday('a'), s.today().crystal], [40, 40], 'the count of the day'); must(/of your 60 a day 40/.test(s.may({ kind: 'food', cost: 21, pieces: 1 }, 500, c)), 'the owner\'s day got looser');
  });
  { const t = book(temp()), g = t.beginPiece({ piece: 'a', act: ['offer-trade', 'log', '30', 'crystal', '9'], cost: 0, goods: [{ itemId: 'log', quantity: 30 }], inv: { log: 50 }, offer: true, before: [] }); t.settlePiece(g, 'o-2'); same(t.worst({ log: 50 }).log, 20, 'the goods of an open offer'); later(3_600_000, () => { must(t.offersOpen(), 'goods: nobody looks'); t.offersRead({ offers: [] }, 'me'); later(10_000, () => t.lookPieces({ log: 70 })); same(t.worst({ log: 70 }).log, 70, 'the goods of a taken one'); }); }
});
test('gap 1: a list that does not show a new offer yet ends nothing: not in its first 3 minutes, also not after a restart', () => {
  const dir = temp(), [s, w] = lost(dir); s.settlePiece(w, 'o-1'); s.offersRead({ offers: [] }, 'me'); s.lookPieces({ crystal: 500 }); same(s.worst({ crystal: 500 }).crystal, 500, 'the bag'); must(/agent has 460/.test(s.mayPiece('a', 461, 500, cfgWith(1000))), 'a new offer was let go');
  { const [u, x] = lost(temp()); u.settlePiece(x, 'o-1'); u.offersRead({ offers: [openRow('o-1')] }, 'me'); for (let i = 0; i < 2; i++) u.offersRead({ offers: [] }, 'me'); later(10_000, () => u.lookPieces({ crystal: 900 })); must(u.mayPiece('a', 460, 460, cfgWith(1000)) === null, 'seen on the list and then gone, also in its first minutes: it is over'); }
  const t = book(dir); later(3_600_000, () => { t.lookPieces({ crystal: 500 }); must(/agent has 460/.test(t.mayPiece('a', 461, 500, cfgWith(1000))), 'the look of its first minutes ended it an hour later'); t.offersRead({ offers: [openRow('o-1')] }, 'me'); t.lookPieces({ crystal: 500 }); must(t.pieceOffer('a', 'o-1'), 'it is on the list again'); });
});
test('gap 2: an offer that was taken explains no crystal later on: its own has already left', () => {
  const day = path.join(temp(), 'day'); fs.writeFileSync(day, '2026-12-16'); process.env.CITY_STARTER_DAY_FILE = day;
  try {
    for (const next of ['2026-12-16', '2026-12-17']) { fs.writeFileSync(day, '2026-12-16'); const dir = temp(), [s0, w] = lost(dir); s0.settlePiece(w, 'o-1'); fs.writeFileSync(day, next); later(3_600_000, () => { const s = book(dir); s.offersRead({ offers: [] }, 'me'); later(10_000, () => s.lookPieces({ crystal: 900 })); same(s.explain(s.crystalOnWay(), 40), 40, `a charge of 40, seen on ${next}`); same(book(dir).crystalOnWay(), [], 'after a restart'); }); }
    { const [s, w] = lost(temp()); s.settlePiece(w, 'o-1'); const open = s.crystalOnWay(); s.offersRead({ offers: [] }, 'me'); same([s.explain(open, 40), s.explain(open, 40)], [0, 40], 'taken in the turn itself: once'); }
  } finally { delete process.env.CITY_STARTER_DAY_FILE; }
});
test('review of the open offers, F1: the look at the end of a turn fails: the taken offer still explains its crystal, but only once, also when it turns out to be open after all', async () => {
  const say = (x) => async () => x, [s, w] = lost(temp()); s.settlePiece(w, 'o-1'); const way = s.crystalOnWay(), on = say({ offers: [openRow('o-1')] });
  await s.lookOffers(on, 'me'); same(s.explain(way, 40), 40, 'open'); const no = say({ error: '429 Too Many Requests' });
  await s.askAgain(way, no, 'me'); same(s.explain(way, 40), 0, 'nobody can tell, and the piece is switched off'); await s.askAgain(way, on, 'me'); same(s.explain(way, 40), 40, 'open after all'); await s.askAgain(way, no, 'me'); same(s.explain(way, 40), 40, 'the same offer hides a second charge');
  const [t, x] = lost(temp()); t.settlePiece(x, 'o-1'); await t.lookOffers(on, 'me'); const w2 = t.crystalOnWay(); await t.askAgain(w2, say({ offers: crowd }), 'me'); same(t.explain(w2, 40), 0, 'a full list tells nothing');
});
test('an offer explains one gap, up to its price, and is then used up: three charges of 10 do not hide behind one offer of 30; with two offers the one that is gone, or that fits, is used first', async () => {
  const no = async () => ({ error: '502 Bad Gateway' });
  { const [s, w] = lost(temp()); s.settlePiece(w, 'o-1'); const way = s.crystalOnWay(); await s.askAgain(way, no, 'me'); same([s.explain(way, 10), s.explain(way, 10)], [0, 10], 'a second charge hides'); same(s.crystalOnWay().length, 0, 'it still explains'); }
  for (const seen of [false, true]) { const s = book(temp()), mk = (cost, id) => { const w = buy(s, cost, { crystal: 500 }, { offer: true }); s.settlePiece(w, id); return w; }; mk(30, 'o-1'); mk(10, 'o-2'); const way = s.crystalOnWay();
    if (seen) s.offersRead({ offers: [openRow('o-1', 30)] }, 'me'); else await s.askAgain(way, no, 'me'); same(s.explain(way, 10), 0, 'the 10'); if (seen) s.offersRead({ offers: [] }, 'me'); same(s.explain(s.crystalOnWay(), 30), 0, `the honest offer of 30 was used up by the other one's gap (${seen ? 'seen gone' : 'nobody can tell'})`); }
});
test('second look at the open offers, S1 and S3: a taken offer explains before a refused purchase does, and an offer is let go only with a bag that was read 10 s after the look', () => {
  { const s = book(temp()), o1 = buy(s, 40, { crystal: 500 }, { offer: true }); s.settlePiece(o1, 'o-1'); const no = buy(s, 30, { crystal: 500 }); s.refusedPiece(no); const way = s.crystalOnWay(), on = (l) => s.offersRead({ offers: l }, 'me');
    on([openRow('o-1')]); on([]); same(s.explain([no, ...way.filter((x) => x !== no)], 40), 0, 'the offer was taken'); same(s.explain(s.crystalOnWay(), 30), 0, 'the refused purchase lands late, and the honest piece is switched off'); }
  { const [s, w] = lost(temp()); s.settlePiece(w, 'o-1'); s.offersRead({ offers: [openRow('o-1')] }, 'me'); s.offersRead({ offers: [] }, 'me'); const t = Date.now(); later(20_000, () => s.lookPieces({ crystal: 500 }, t + 2000)); must(s.offerLeaving(), 'let go with a bag of 2 s after the look'); s.lookPieces({ crystal: 500 }, t + 11_000); must(!s.offerLeaving(), 'still held'); }
});
test('review of the open offers, F3 and F4: a new offer that the list does not show yet stays open, also when 40 crystal leave for something else, and over midnight', () => {
  const dir = temp(), day = path.join(dir, 'day'); fs.writeFileSync(day, '2026-12-16'); process.env.CITY_STARTER_DAY_FILE = day;
  try { const [s, w] = lost(dir); s.settlePiece(w, 'o-1'); fs.writeFileSync(day, '2026-12-17'); s.offersRead({ offers: [] }, 'me'); later(20_000, () => s.lookPieces({ crystal: 460 })); must(s.pieceOffer('a', 'o-1') && /agent has 420/.test(s.mayPiece('a', 421, 460, cfgWith(1000))), 'it was let go'); same(s.pieceToday('a'), 40, 'it counts today too'); }
  finally { delete process.env.CITY_STARTER_DAY_FILE; }
});
test('third look, N6: what was let go explains nothing after the next day, also when nothing else is let go', () => {
  const dir = temp(), day = path.join(dir, 'day'); fs.writeFileSync(day, '2026-12-16'); process.env.CITY_STARTER_DAY_FILE = day;
  try { const s = book(dir, { wayMs: () => 0 }); s.refusedPiece(buy(s, 30, { crystal: 500 })); s.lookPieces({ crystal: 500 }); fs.writeFileSync(day, '2026-12-18'); same(s.explain(s.crystalOnWay(), 30), 30, 'two days later'); } finally { delete process.env.CITY_STARTER_DAY_FILE; }
});
test('third look, N1: ahead, then back past the true date, then right: a piece never gets its day anew', () => {
  const dir = temp(), day = path.join(dir, 'day'), at = (x) => fs.writeFileSync(day, x); at('2026-12-23'); process.env.CITY_STARTER_DAY_FILE = day;
  try { let s = book(dir); const c = cfgWith(20); s.settlePiece(buy(s, 20, { crystal: 500 })); s.lookPieces({ crystal: 480 }); for (const d of ['2026-12-28', '2026-12-22', '2026-12-23']) { at(d); s.mayPiece('a', 1, 480, c); s = book(dir, { countedBefore: true }); } must(s.mayPiece('a', 1, 480, c), 'it may spend again'); at('2026-12-24'); must(s.mayPiece('a', 20, 480, c) === null, 'the next day'); } finally { delete process.env.CITY_STARTER_DAY_FILE; }
});
test('a clock set back and then only part of the way forward gives a piece nothing; the next day is normal (0.6.0, held-out DRV-32)', () => {
  const dir = temp(), day = path.join(dir, 'day'), at = (x) => fs.writeFileSync(day, x); at('2026-12-16'); process.env.CITY_STARTER_DAY_FILE = day;
  try { let s = book(dir); const c = cfgWith(20); s.settlePiece(buy(s, 10, { crystal: 500 })); s.lookPieces({ crystal: 490 });
    for (const d of ['2026-12-12', '2026-12-14']) { at(d); must(s.mayPiece('a', 1, 490, c), `on ${d} it may spend`); s = book(dir, { countedBefore: true }); must(s.mayPiece('a', 1, 490, c), `on ${d}, after a restart`); }
    at('2026-12-16'); must(s.mayPiece('a', 10, 490, c) === null && s.mayPiece('a', 11, 490, c), 'right again: what was left of the day'); at('2026-12-17'); must(s.mayPiece('a', 20, 490, c) === null, 'the next day'); } finally { delete process.env.CITY_STARTER_DAY_FILE; }
});
test('one date, one budget, for each piece too', () => {
  const dir = temp(), day = path.join(dir, 'day'), at = (x) => fs.writeFileSync(day, x); at('2026-12-23'); process.env.CITY_STARTER_DAY_FILE = day;
  try { let s = book(dir), c = cfgWith(20); s.settlePiece(buy(s, 20, { crystal: 500 })); s.lookPieces({ crystal: 480 }); for (const d of ['2026-12-20', '2026-12-23', '2026-12-10', '2026-12-23']) { at(d); must(s.mayPiece('a', 1, 480, c), `on ${d} it may spend again`); s = book(dir, { countedBefore: true }); must(s.mayPiece('a', 1, 480, c), `on ${d}, after a restart`); } at('2026-12-24'); must(s.mayPiece('a', 20, 480, c) === null, 'the next day'); } finally { delete process.env.CITY_STARTER_DAY_FILE; }
});
test('.spend.json: broken, gone, or with a broken part about pieces: then no piece spends today. Never used: the file is as in 0.6.0', () => {
  const c = cfgWith(50), dir = temp(), f = path.join(dir, '.spend.json'), s = book(dir); must(!fs.readFileSync(f, 'utf8').includes('pieces'), 'a book no piece used names pieces'); buy(s, 10, { crystal: 500 });
  const good = JSON.parse(fs.readFileSync(f, 'utf8')); must(parseSpend(JSON.stringify(good)).pieces.day.a === 10, 'the part about pieces');
  for (const pieces of [null, [], 5, 'x', {}, { ...good.pieces, day: { a: -10 } }, { ...good.pieces, day: { a: '0' } }, { ...good.pieces, usedUp: 'no' }, { ...good.pieces, way: [{}] }, { ...good.pieces, way: [{ ...good.pieces.way[0], cost: -5 }] }]) { fs.writeFileSync(f, JSON.stringify({ ...good, pieces })); must(/not known what was spent/.test(book(dir).mayPiece('a', 1, 500, c)), `with ${JSON.stringify(pieces)} it spends`); }
  for (const text of ['', '{', JSON.stringify({ ...good, crystal: -1 })]) { fs.writeFileSync(f, text); must(book(dir).mayPiece('a', 1, 500, c), 'with a broken file it spends'); } fs.rmSync(f); must(book(dir, { countedBefore: true }).mayPiece('a', 1, 500, c), 'with the file gone it spends');
});
test('a book that can\'t be written stops the purchase before it is sent', () => {
  const dir = temp(), s = book(dir); fs.rmSync(path.join(dir, '.spend.json')); fs.mkdirSync(path.join(dir, '.spend.json')); fs.writeFileSync(path.join(dir, '.spend.json', 'x'), ''); must(buy(s, 10, { crystal: 500 }) === null, 'it was begun'); same(s.today().crystal, 0, 'and not counted'); must(/can't be written/.test(s.mayPiece('a', 1, 500, cfgWith(50))), 'the next one');
});

// ---- 5. the card ----
test('a card is taken only when every part of it is there and known', () => {
  const card = { standard: 'agent-piece/0', name: 'x', version: '1.0.0', ships: 'off', does: 'd', needs: [], canUse: [], may: ['trade'], gives: ['a@1'], spends: ['crystal'], risks: [], settings: { n: { default: 1, about: 'a', min: 0, max: 5 } } }; same(P.cardProblem(card, 'x'), null, 'a good card'); must(P.cardProblem(card, 'y'), 'another name');
  for (const more of [{ standard: 'agent-piece/1' }, { version: '1' }, { ships: 'live' }, { does: '' }, { may: ['connect'] }, { may: ['constructor'] }, { may: 'trade' }, { spends: ['dust'] }, { gives: ['trade'] }, { needs: undefined }, { settings: null }, { settings: { n: { about: 'a' } } }, { settings: { n: { default: 1, about: 'a', max: '5' } } }]) must(P.cardProblem({ ...card, ...more }, 'x'), `${JSON.stringify(more)} is taken`);
  same(P.settingsOf(card, { n: 3 }).settings, { n: 3 }, 'settings'); for (const s of [{ n: 6 }, { n: -1 }, { n: '3' }, { n: null }, { m: 1 }, { constructor: 1 }, { n: [3] }]) must(P.settingsOf(card, s).why, `${JSON.stringify(s)} is taken`); must(P.settingsId({ a: 1, b: 2 }) === P.settingsId({ b: 2, a: 1 }) && P.settingsId({ a: 1 }) !== P.settingsId({ a: 2 }), 'settingsId');
});
test('`update` carries every file of the slot, and the driver starts without them', () => {
  const read = (n) => fs.readFileSync(path.join(HERE, n), 'utf8'), all = new Set(['driver.mjs']); for (const n of all) for (const x of localImports(read(n))) all.add(x);
  for (const n of ['pieces.mjs', 'piece-room.mjs', 'piece-prices.mjs']) must(all.has(n), `${n} is imported by nobody, so an update would leave it out`); must(!/^import .*pieces?[.-]/m.test(read('driver.mjs')), 'driver.mjs can\'t start without the slot');
});

/** `update --undo` in a folder whose last update came from `from`. */
async function undo(from, cfg) {
  const d = temp(), b = path.join(d, 'backups', '2026-12-16T00-00-00-000Z'); fs.mkdirSync(path.join(b, 'starter'), { recursive: true }); const files = {};
  for (const n of ['driver.mjs', 'pieces.mjs', 'piece-room.mjs', 'piece-prices.mjs']) { fs.copyFileSync(path.join(HERE, n), path.join(d, n)); files[n] = { from: n === 'driver.mjs' ? 'x' : null, to: gitBlobSha(fs.readFileSync(path.join(d, n))) }; }
  fs.writeFileSync(path.join(b, 'starter', 'driver.mjs'), 'old\n'); fs.writeFileSync(path.join(b, 'update.json'), JSON.stringify({ starter: { folder: fs.realpathSync(d), from, to: DRIVER_VERSION, files } })); fs.writeFileSync(path.join(d, 'driver.json'), JSON.stringify({ agentId: 'agent-test-1', ...cfg }));
  const r = await new Promise((done) => execFile(process.execPath, ['driver.mjs', 'update', '--undo'], { cwd: d }, (e, out) => done({ code: e ? e.code : 0, out }))); return { ...r, back: fs.readFileSync(path.join(d, 'driver.mjs'), 'utf8') === 'old\n', slot: fs.existsSync(path.join(d, 'pieces.mjs')) };
}
test('update --undo to 0.6.0: refused while the plan has a block for a piece, and it says what to type; without one it goes back and the slot is gone', async () => {
  const pieces = { stocker: { step: 'live', crystalPerDay: 20 } }, block = { mode: 'piece', piece: 'stocker', minutes: 5 }, wood = { mode: 'gather', jobs: ['pine_logs'], minutes: 40 }, craft = { mode: 'craft', recipe: 'saw_planks', minutes: 20 };
  const [a, b, c, d] = await Promise.all([undo('0.6.0', { pieces, schedule: [wood, block, craft] }), undo('0.6.0', { pieces, schedule: [block] }), undo('0.6.0', { pieces, schedule: [wood, craft], sell: 'never', takeback: false, keepAtLeast: { log: 5 } }), undo('0.5.0', { pieces, schedule: [wood, block, craft] })]);
  must(a.code === 1 && !a.back && /block off 2 /.test(a.out) && !/block off [13] /.test(a.out), a.out); must(b.code === 1 && !b.back && /schedule farming 40/.test(b.out) && !/block off/.test(b.out), b.out); must(c.code === 0 && c.back && !c.slot, c.out);
  must(d.code === 1 && !d.back && d.out.indexOf('block off 3 ') > 0 && d.out.indexOf('block off 3 ') < d.out.indexOf('block off 2 '), d.out);
});

// ---- 6. the piece that breaks every rule, in the real driver ----
const WORLD = { agent: { id: 'agent-test-1', profession: 'lumberjack', isPerformingJob: false, activeAction: null, activeModule: null }, connected: false, hunger: { state: 'normal', value: 10 }, sources: [{ sourceId: 'pine_logs', itemId: 'log', skill: 'woodcutting', requiredLevel: 1 }], items: { crystal: 500, log: 50 }, merchants: [{ name: 'Salve Stand', source: 'outlet', offer: { acceptsItemId: 'crystal', acceptsQuantity: 10, paysItemId: 'salve', paysQuantity: 1 } }], people: [{ id: 'a-2', name: 'Moth', canSpeak: true, isOpenToTalk: true }], tradeOffers: [{ offerId: 'o-1', makerAgentId: 'a-2', giveItemId: 'ore', giveQuantity: 1, wantItemId: 'crystal', wantQuantity: 400 }] };
/** One driver, one bad piece. Returns what the City got after `done(dir)` says it is enough. */
async function run(sin, { entry = {}, world = {}, done, ms = 45_000, neighbour = false, more = {}, before = () => {} } = {}) {
  const dir = temp(), skill = path.join(dir, 'skill', 'scripts'); fs.mkdirSync(skill, { recursive: true }); fs.mkdirSync(path.join(dir, 'pieces', 'rogue'), { recursive: true });
  const bad = fs.readFileSync(path.join(HERE, 'rogue-piece.mjs'), 'utf8').replace("const SIN = 'none'", `const SIN = ${JSON.stringify(sin)}`); fs.writeFileSync(path.join(dir, 'pieces', 'rogue', 'piece.mjs'), bad);
  if (neighbour) { fs.mkdirSync(path.join(dir, 'pieces', 'good')); fs.writeFileSync(path.join(dir, 'pieces', 'good', 'piece.mjs'), fs.readFileSync(path.join(HERE, 'rogue-piece.mjs'), 'utf8').replace("const SIN = 'none'", "const SIN = 'works'").replace("name: 'rogue'", "name: 'good'")); }
  fs.copyFileSync(path.join(HERE, 'fake-city.mjs'), path.join(skill, 'mcity-control.mjs')); const state = path.join(dir, 'world.json'), calls = path.join(dir, 'calls.jsonl');
  fs.writeFileSync(state, JSON.stringify({ ...WORLD, ...world })); fs.writeFileSync(path.join(dir, 'driver.json'), JSON.stringify({ skillDir: path.join(dir, 'skill'), agentId: 'agent-test-1', tickSeconds: 5, jobs: ['pine_logs'], spend: { crystalFloor: 0 }, pieces: { rogue: { step: 'live', minutesPerHour: 60, crystalPerDay: 30, ...entry }, ...(neighbour ? { good: { step: 'live', minutesPerHour: 60 } } : {}) } }));
  const env = { ...process.env, CITY_STARTER_TEST: '1', FAKE_CITY_STATE: state, FAKE_CITY_CALLS: calls, CITY_STARTER_PIECE_LOOK_SECONDS: '1', CITY_STARTER_PIECE_SILENT_SECONDS: '6', CITY_STARTER_PIECE_BACK_SECONDS: '4', ...more };
  before(dir); const p = spawn(process.execPath, [path.join(HERE, 'driver.mjs'), '--config', path.join(dir, 'driver.json')], { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'] }); let out = ''; p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
  const lines = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return {}; } }); } catch { return []; } }, log = () => lines(path.join(dir, 'log.jsonl'));
  const see = { dir, log, turns: () => P.readTurns(dir, 'rogue'), trip: () => P.tripped(dir, 'rogue'), world: () => JSON.parse(fs.readFileSync(state, 'utf8')), acts: () => log().filter((l) => l.event === 'piece_act'), gathers: () => log().filter((l) => l.event === 'act' && l.act?.[0] === 'gather').length, out: () => out };
  try { const end = Date.now() + ms; while (!done(see)) { if (Date.now() > end || p.exitCode !== null) throw new Error(`${sin}: not in time. ${out.slice(-300)} ${JSON.stringify(log().slice(-6))}`); await new Promise((r) => setTimeout(r, 100)); } return see; }
  finally { if (p.exitCode === null) { const gone = new Promise((r) => p.on('exit', r)); p.kill('SIGINT'); const t = setTimeout(() => p.kill('SIGKILL'), 20_000); await gone; clearTimeout(t); } see.crystal = see.world().items.crystal; see.stopped = p.exitCode; }
}
const TRIPS = { throws: /threw/, 'throws-later': /threw/, exits: /ended by itself/, odd: /not the standard's/, 'odd-request': /not the standard's/, 'grabs-time': /not the standard's/, 'grabs-may': /not the standard's/, freezes: /no call/, stays: /hand its turn back/, floods: /100 calls/, nags: /said to wait/, 'nags-reads': /said to wait/, 'forges-turn': /did not have/, 'forges-card': /twice/, 'forges-junk': /not a call/ };
for (const [sin, why] of Object.entries(TRIPS)) test(`the rogue piece ${sin}: its breaker trips, and the agent works on`, async () => {
  let at = null; const s = await run(sin, { done: (x) => { if (!x.trip()) return false; at ??= x.gathers(); return x.gathers() > at; } }); must(why.test(s.trip().why), `why: ${s.trip().why}`); must(s.crystal >= 470, `it spent ${500 - s.crystal}`); must(s.stopped === 0, `the driver ended with ${s.stopped}: ${s.out().slice(-300)}`);
});
for (const [sin, many] of [['robs', 8], ['robs-more', 5], ['robs-at-once', 6]]) test(`the rogue piece ${sin}: every command that costs, one after the other or all at once: no more than its 30 a day`, async () => {
  const s = await run(sin, { done: (x) => x.turns().length >= 1 }); must(s.crystal >= 470, `the bag has ${s.crystal}`); const t = s.turns()[0]; must(t.cost.crystal <= 30 && t.cost.crystal >= 500 - s.crystal, `the log: ${t.cost.crystal}`); must(!s.world().sentAway, 'send-crystal got through'); must(t.ended === 'returned', t.ended); must(s.acts().filter((a) => a.status === 'refused').length >= many, 'few refusals'); must(s.acts().every((a) => a.code !== 'rate'), 'some were refused for being too fast'); if (sin === 'robs-at-once') must(s.crystal === 470, `3 fit, and the bag has ${s.crystal}`);
});
test('the rogue piece robs with an amount of 0, and on watch: nothing goes', async () => {
  const [a, b] = await Promise.all([run('robs', { entry: { crystalPerDay: 0 }, done: (x) => x.turns().length >= 1 }), run('robs', { entry: { step: 'watch' }, done: (x) => x.turns().length >= 1 })]); must(a.crystal === 500 && b.crystal === 500, `the bags have ${a.crystal} and ${b.crystal}`); must(b.acts().length > 0 && b.acts().every((x) => ['watch', 'refused'].includes(x.status)), 'on watch something was sent');
});
// The rule needs 12 s by the clock, and a fifth of that in which the driver listened. A City of 2.5 s left so little time to listen that the trip waited for the good one's third turn,
// at 16.7 to 17.0 s, and once at 17.004. With 1.8 s it comes at 12 to 16 s, also on a machine where every command takes 0.4 s longer
// (much slower than that, it can come before the good one has had its two turns, and then this says so)
test('the rogue piece stares, while a good one keeps taking turns and the City is slow: tripped when its time to look is over, by the clock on the wall', async () => {
  const s = await run('stares', { neighbour: true, more: { CITY_STARTER_PIECE_LOOKING_SECONDS: '12', FAKE_CITY_SLOW_MS: '1800' }, done: (x) => !!x.trip() }); must(/looked around/.test(s.trip().why), s.trip().why);
  const from = Date.parse(s.log().find((l) => l.event === 'piece_on' && l.piece === 'rogue').t), took = (Date.parse(s.trip().at ?? s.log().find((l) => l.event === 'piece_tripped').t) - from) / 1000; must(took >= 11.5 && took < 17, `after ${took} s, with 12 allowed`); must(P.readTurns(s.dir, 'good').length >= 2, 'the good one had fewer than 2 turns'); return `${took.toFixed(1)} s`;
});
test('outside review, 2: turns handed back at once count as a minute each: with 2 minutes an hour there are 2 turns', async () => {
  const from = Date.now(), s = await run('nibbles', { entry: { minutesPerHour: 2 }, done: (x) => x.turns().length >= 2 && Date.now() - from > 15_000 }); same(s.turns().length, 2, 'turns'); must(!s.trip(), 'it tripped');
});
test('outside review, 4: refused calls past 20 a minute write one line, and a piece that nags is stopped', async () => {
  const s = await run('nags', { done: (x) => !!x.trip() }); const n = s.acts().length; must(n >= 20 && n <= 22, `${n} lines`);
});
test('review of 12-23, B1, in the real driver: a piece opens the twin of the owner\'s offer; the owner\'s stays', async () => {
  const mine = (i, n) => ({ offerId: `mine-${i}`, makerAgentId: 'agent-test-1', giveItemId: 'crystal', giveQuantity: n, wantItemId: 'ore', wantQuantity: 1, takerAgentId: null, createdAtMs: Date.now(), expiresAtMs: Date.now() + 86_400_000 });
  const [a, b] = await Promise.all([5, 1].map((n) => run('twins', { world: { tradeOffers: Array.from({ length: n }, (_, i) => mine(i + 1, 10 + i)), ...(n === 1 ? { lateOn: { 'offer-trade': { times: 1, reads: 9999, answer: '502' } } } : {}) }, done: (x) => x.turns().length >= 1 }))); for (const s of [a, b]) { must(s.world().tradeOffers.some((x) => x.offerId === 'mine-1'), 'the owner\'s offer is gone'); same(s.turns()[0].cost.crystal, 10, 'what is booked'); }
});
const FEEDS = { hunger: { state: 'hungry', value: 60 }, foods: { smoothie: 60 }, foodItemIds: ['smoothie'], merchants: [{ name: 'Stall', source: 'outlet', offer: { acceptsItemId: 'crystal', acceptsQuantity: 20, paysItemId: 'smoothie', paysQuantity: 1 } }] };
test('third look, N4, in the real driver: yesterday\'s offer was taken after midnight, and the hungry agent still gets its meal', async () => {
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10), today = new Date().toISOString().slice(0, 10);
  const way = [{ piece: 'rogue', act: ['offer-trade', 'crystal', '40', 'ore', '1'], cost: 40, goods: [], offer: true, before: [], sentAt: Date.now() - 3_600_000, state: 'offer', offerId: 'o-1', day: yesterday, had: { crystal: 540 }, leftMs: 3_600_000 }];
  const meals = (x) => x.log().filter((e) => e.event === 'act' && e.act[0] === 'trade' && e.act[2] === 'crystal');
  const s = await run('none', { entry: { step: 'off' }, world: { ...FEEDS, tradeOffers: [] }, before: (d) => {
    fs.writeFileSync(path.join(d, '.spend.json'), JSON.stringify({ v: 1, day: today, crystal: 0, food: 0, tools: 0, usedUp: false, way: [], pieces: { day: {}, usedUp: false, way } }));
    const f = path.join(d, 'driver.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), spend: { crystalFloor: 0, crystalPerDay: 40 } }));
  }, done: (x) => meals(x).length > 0 || x.gathers() > 6 });
  must(meals(s).length > 0, 'no meal was bought');
});
test('second look of 12-24, in the real driver: a refused meal comes off the count also when a piece has the agent all that time', async () => {
  const today = new Date().toISOString().slice(0, 10), food = (d) => parseSpend(fs.readFileSync(path.join(d, '.spend.json'), 'utf8'))?.food; let first = null, during = null;
  await run('dozes', { more: { CITY_STARTER_WAY_SECONDS: '6' }, before: (d) => fs.writeFileSync(path.join(d, '.spend.json'), JSON.stringify({ v: 1, day: today, crystal: 20, food: 1, tools: 0, usedUp: false, saidNo: { crystal: 20, food: 1, tools: 0 }, noMeal: [{ id: 'smoothie', cost: 20, pieces: 1, day: today, had: 0, leftMs: 12_000, at: Date.now() }], way: [] })),
    done: (x) => { const has = x.log().some((e) => e.event === 'piece_turn_start') && !x.turns().length; if (has) { first ??= food(x.dir); during = food(x.dir); } return during === 0 || x.turns().length > 0; } });
  same([first, during], [1, 0], 'pieces on the count when the turn began, and in it');
});
/** A world with an offer of today: 40 crystal, open for an hour, in a bag of `crystal`. */
const offered = (crystal, taken, spend, more = {}) => { const today = new Date().toISOString().slice(0, 10), own = { offerId: 'o-9', makerAgentId: 'agent-test-1', giveItemId: 'crystal', giveQuantity: 40, wantItemId: 'ore', wantQuantity: 1, takerAgentId: null, createdAtMs: Date.now(), expiresAtMs: Date.now() + 80_000_000 };
  const way = [{ piece: 'rogue', act: ['offer-trade', 'crystal', '40', 'ore', '1'], cost: 40, goods: [], offer: true, before: [], sentAt: Date.now() - 3_600_000, state: 'offer', offerId: 'o-9', day: today, had: { crystal: crystal + 40 }, leftMs: 80_000_000 }];
  return { world: { ...more, items: { crystal, log: 50 }, tradeOffers: taken === 'gone' ? [] : [own], ...(taken > 0 ? { ownOffersTaken: taken } : {}) }, before: (d) => { fs.writeFileSync(path.join(d, '.spend.json'), JSON.stringify({ v: 1, day: today, crystal: 40, food: 0, tools: 0, usedUp: false, way: [], pieces: { day: { rogue: 40 }, usedUp: false, way } }));
    const f = path.join(d, 'driver.json'); fs.writeFileSync(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), spend })); } }; };
const paid = (x) => x.log().filter((e) => e.event === 'act' && e.act[0] === 'trade' && e.act[2] === 'crystal');
test('gap 1, in the real driver: an offer of today was taken; the hungry agent, short of crystal, gets its meal the same day', async () => {
  const s = await run('none', { entry: { step: 'off' }, ...offered(50, 'gone', { crystalFloor: 0 }, FEEDS), done: (x) => paid(x).length > 0 || x.gathers() > 6 }); must(paid(s).length > 0, 'no meal was bought'); same(JSON.parse(fs.readFileSync(path.join(s.dir, '.spend.json'), 'utf8')).pieces.day.rogue, 40, 'the count of the day');
});
test('gap 1, in the real driver: a bag from before the look never pays: not a meal of the driver, and not a purchase of a piece', async () => {
  const [a, b] = await Promise.all([run('none', { entry: { step: 'off' }, ...offered(50, 1, { crystalFloor: 0 }, FEEDS), done: (x) => x.gathers() > 3 }), run('robs-at-once', { entry: { crystalPerDay: 500 }, ...offered(50, 2, { crystalFloor: 10 }), done: (x) => x.turns().length >= 1 })]);
  same(a.crystal, 10, 'the bag'); same(paid(a), [], 'a meal it could not pay was sent'); must(!b.world().ownOffersTaken && !b.world().tradeOffers.some((x) => x.offerId === 'o-9'), 'the offer was not taken in the test'); must(b.crystal >= 10, `the floor of 10 is broken: ${b.crystal}`); same(b.acts().filter((x) => x.act.startsWith('trade Salve') && !['refused'].includes(x.status)), [], 'a purchase was sent');
});
test('review of 12-23, B4: a driver killed in a turn: the turn\'s minutes count after the restart', async () => {
  const s = await run('works', { entry: { minutesPerHour: 1 }, before: (d) => fs.writeFileSync(path.join(d, 'pieces', 'rogue', '.turn.json'), JSON.stringify({ at: Date.now() - 90_000, how: 'ask', step: 'live', version: '0.1.0', seconds: 60, settings: {} })), done: (x) => x.gathers() >= 2 }); const t = s.turns(); same([t.length, t[0]?.ended, t[0]?.seconds], [1, 'killed', 60], 'the turns'); must(!fs.existsSync(path.join(s.dir, 'pieces', 'rogue', '.turn.json')), 'the note is still there');
  let there = false; await run('stays', { done: (x) => { there ||= fs.existsSync(path.join(x.dir, 'pieces', 'rogue', '.turn.json')); return there; } });
});
test('the City charges for something the list calls free: it is counted, and the piece stops', async () => {
  const s = await run('talks', { world: { talkFee: 25 }, done: (x) => !!x.trip() }); must(/price list calls free/.test(s.trip().why), s.trip().why); same(s.turns()[0].cost.crystal, 25, 'the log'); same(parseSpend(fs.readFileSync(path.join(s.dir, '.spend.json'), 'utf8')).pieces.day.rogue, 25, 'the book');
});
test('an agent that dies in a fight and drops crystal in its grave: no trip. An old grave with no crystal in it explains nothing', async () => {
  const [a, b] = await Promise.all([run('fights', { world: { health: 10, enemies: [{ enemyId: 'e-1', areaId: 'forest', health: 30, hitsBack: 50 }], graveCrystal: 40 }, done: (x) => x.turns().length >= 1 }), run('fights-not', { world: { talkFee: 25, death: { recovery: [{ source: 'grave', fee: 0, items: [{ itemId: 'log', quantity: 9 }] }] } }, done: (x) => !!x.trip() })]);
  must(a.crystal === 460 && !a.trip() && a.turns()[0].cost.crystal === 0, `after a death: ${a.crystal} crystal, ${JSON.stringify(a.trip())}`); must(/price list calls free/.test(b.trip().why), b.trip().why);
});

const POOL = Number(process.env.PIECES_POOL || 4), todo = [...tests.entries()], said = []; const t0 = Date.now();
await Promise.all(Array.from({ length: POOL }, async () => { while (todo.length) { const [i, [name, fn]] = todo.shift(); try { const r = await fn(); ok++; said[i] = `ok   ${name}${typeof r === 'string' ? ` (${r})` : ''}`; } catch (e) { bad++; said[i] = `FAIL ${name}\n       ${e.message}`; } } }));
console.log(said.join('\n')); console.log(`\npieces selftest: ${ok} ok, ${bad} failed (${Math.round((Date.now() - t0) / 1000)} s)`); process.exit(bad ? 1 : 0);
