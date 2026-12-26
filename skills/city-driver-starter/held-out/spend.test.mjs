// Held-out tests: DRV-32 (what it may spend, and the day's counts), DRV-35
// (tools), DRV-39 (meals), DRV-40 (an action whose end nobody saw).
// City-driver 0.6.0, round 3; the tests at the end are for the CHANGELOG's "On 0.5.1" (0.6.0 rebased on 0.5.1).
// covers: DRV-32@11e7aa
// covers: DRV-35@dbfd85
// covers: DRV-39@4f9fc4
// covers: DRV-40@b9df24
//
// Written from those lines, the page "Change the plan in one line", SKILL.md's
// rows for `spend` and `tools`, and references/fake-city.md (foods, tools,
// lateOn, the test-only variables). No script source was read, and the tests
// were written without running the driver. The "On 0.5.1" tests were run once
// before they were settled: their sale wanted 5 log left, and the driver sells
// all of it over the line, as the CHANGELOG says of `sell 200`.
//
// What was spent is read from the trades that reached the fake City and its bag,
// never from `.spend.json`: its fields are not promised, only that it is there.
// `--fast` makes the 3 minutes of DRV-40 0, so a test of that wait sets
// CITY_STARTER_WAY_SECONDS or uses real 5 s ticks. The half hour after which a refused meal comes off the count
// (0.7.0) stays half an hour, unless a test sets CITY_STARTER_NO_MEAL_SECONDS. "Now" is a date in a file
// (CITY_STARTER_DAY_FILE) where a test needs another day. Crafts and quests that
// cost crystal have their own edges in craft-quests.test.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { callsOf, logOf, assert, brief, waitFor, sleep } from './lib.mjs';
import { HTML_502, LEASE_GONE } from './reset.test.mjs';
import { show, short, REAL, SOURCES, worldOf, change, ticks, gathers, gathered, does, sentIn, since, sales, connects, type, writeWhole, fileRequest, resultIs, writeHold, dropHold, letGo } from './request-helpers.mjs';
import { folder, live, buys, crafts, delivers, said, exactly, shop, CART, buyer, STARVE, HUNGRY, PENDING, fits, MINE, WOODS, TOOLS, SMITH, PLANKS, quest, definitions, setDay, dayOf, trap, trapped, BACK, HOLD, statusSays, good, FAILED, NOS, LATE_NOS, lateNo, SAYS_NO } from './spend-helpers.mjs';

export const tests = [];
const t = (ids, name, fn) => tests.push({ ids, name, fn });

const DAY = '2026-12-16';
const spendFile = (dir) => path.join(dir, '.spend.json');
const eats = (dir, t0 = 0) => since(dir, t0).filter((c) => c.cmd === 'eat');
// An agent that is hungry at every tick and carries no food; every meal is one noodle for 3 crystal unless a test says otherwise.
const starving = ({ spend, items = { crystal: 500 }, merchants = [CART], foods = { noodles: 24 }, config = {}, over = {}, steps = [], rules = {} } = {}) => folder({ over: { items, merchants, foods, ...over }, config: { ...(spend ? { spend } : {}), ...config }, rules: { ...rules, steps: [STARVE, ...steps] } });
// An agent with a mine in its plan, a smith who sells iron pickaxes for 379, and one on its list.
const miner = ({ crystal = 1000, items = {}, merchants = [SMITH], buy = ['iron_pickaxe'], tools = {}, config = {}, over = {}, rules = {} } = {}) => folder({ over: { items: { crystal, ...items }, merchants, sources: [MINE, WOODS], tools: TOOLS, ...over }, config: { jobs: ['old_mine'], tools: { buy, perDay: 1, maxCrystal: 379, ...tools }, ...config }, rules });
const none = async (dir, what, n = 8) => { await ticks(dir, n); assert(buys(dir).length === 0, `${what}: it bought ${said(buys(dir))}`); };

// ---------- DRV-39: which meal ----------
const BAKERY = shop('Bakery', 'bread', 10); // 100 for 10: 10 for each crystal
const BERRIES = shop('Berry Stall', 'berries', 10, 5); // 5 x 30 for 10: 15 for each crystal, and 3 for a single berry
const FOODS = { noodles: 24, bread: 100, berries: 30 }; // noodles: 8 for each crystal
for (const [how, config, over] of [['a food list', { food: ['noodles', 'bread', 'berries'] }, {}], ['no food list, the City\'s foodItemIds', {}, { foodItemIds: ['noodles', 'bread', 'berries'] }]]) {
  t(['DRV-39'], `the meal is the offer with the most hungerRestore for each crystal, also from a merchant that is no outlet and when the offer gives five pieces (${how}); it reads definition item for each food; a thing that is no food is not bought, though it is cheap and filling; one offer, then it eats`, async () => {
    const dir = folder({ over: { items: { crystal: 50 }, hunger: HUNGRY, merchants: [CART, BAKERY, shop('Candy Man', 'candy', 1), BERRIES], foods: { ...FOODS, candy: 500 }, ...over }, config });
    await live(dir, async () => {
      const [b] = await exactly(dir, buys, 1, 'meals');
      assert(b.to === 'Berry Stall' && b.n === 10, `it bought ${b.raw}, want Berry Stall crystal 10`);
      for (const id of ['noodles', 'bread', 'berries']) assert(definitions(dir, 'item').some((c) => c.args[2] === id && c.t < b.t), `definition item ${id} was not read before the meal was bought`);
      assert(eats(dir).length === 1 && worldOf(dir).items.crystal === 40 && worldOf(dir).items.berries === 4, `after the meal: ${eats(dir).length} eat, the bag ${show(worldOf(dir).items)}`);
    });
  });
}
t(['DRV-39'], 'two offers that give the same for each crystal: the lower price, whichever is first on the list', async () => {
  const dear = shop('Big Grill', 'stew', 6); const cheap = shop('Small Grill', 'soup', 3);
  for (const merchants of [[dear, cheap], [cheap, dear]]) {
    const dir = folder({ over: { items: { crystal: 50 }, hunger: HUNGRY, merchants, foods: { stew: 48, soup: 24 } }, config: { food: ['stew', 'soup'] } });
    await live(dir, async () => { const [b] = await exactly(dir, buys, 1, 'meals'); assert(b.to === 'Small Grill', `it bought ${b.raw}, want the one for 3 crystal`); });
  }
});
// The best offer is not always one it can pay within its limits (what it has, crystalPerDay, foodPerDay): then the best of the others.
t(['DRV-39', 'DRV-32'], 'the best offer (bread for 30, or five berries for 10) is too dear, or past a limit of the day: it buys the best of the offers it can pay within its limits; at the exact edge it takes the best one: 30 and 29 crystal, crystalPerDay 30 and 29, foodPerDay 5 and 4', async () => {
  const bread = [CART, shop('Bakery', 'bread', 30), shop('Candle Bar', 'soup', 5)]; // for each crystal: bread 20, noodles 8, soup 6
  const berries = [CART, BERRIES];
  const foods = { noodles: 24, bread: 600, soup: 30, berries: 30 };
  for (const [crystal, spend, merchants, want] of [
    [30, {}, bread, 'Bakery'], [29, {}, bread, 'Noodle Cart'],
    [500, { crystalPerDay: 30 }, bread, 'Bakery'], [500, { crystalPerDay: 29 }, bread, 'Noodle Cart'],
    [500, { foodPerDay: 5 }, berries, 'Berry Stall'], [500, { foodPerDay: 4 }, berries, 'Noodle Cart'],
  ]) {
    const dir = folder({ over: { items: { crystal }, hunger: HUNGRY, merchants, foods }, config: { food: ['noodles', 'bread', 'soup', 'berries'], spend } });
    await live(dir, async () => { const [b] = await exactly(dir, buys, 1, `meals with ${crystal} crystal and spend ${show(spend)}`); assert(b.to === want, `${crystal} crystal, spend ${show(spend)}: it bought ${b.raw}, want one from ${want}`); });
  }
});
t(['DRV-39'], 'an item that restores no hunger is never bought: not when it is the cheapest, and not when it is the only one the agent can pay; the agent works on', async () => {
  const merchants = [shop('Gum Cart', 'gum', 1, 1, 'outlet'), shop('Bakery', 'bread', 30, 1, 'outlet')];
  for (const [crystal, want] of [[50, 1], [9, 0]]) {
    const dir = folder({ over: { items: { crystal }, hunger: HUNGRY, merchants, foods: { bread: 24 } } });
    await live(dir, async () => {
      const l = await exactly(dir, buys, want, `meals with ${crystal} crystal`);
      assert(l.every((b) => b.to === 'Bakery'), `it bought ${said(l)}`);
      await gathered(dir, 'pine_logs');
    });
  }
});
t(['DRV-39'], 'the City shows hungerRestore for none of them: the lowest price; with too little crystal for it, nothing is bought and the agent works on', async () => {
  const merchants = [shop('A', 'stew', 5, 1, 'outlet'), shop('B', 'soup', 3, 1, 'outlet'), shop('C', 'cake', 8, 1, 'outlet')];
  for (const [crystal, want] of [[9, 1], [3, 1], [2, 0]]) {
    const dir = folder({ over: { items: { crystal }, hunger: HUNGRY, merchants } });
    await live(dir, async () => { const l = await exactly(dir, buys, want, `meals with ${crystal} crystal`); assert(l.every((b) => b.to === 'B'), `it bought ${said(l)}, want B (3 crystal)`); await gathered(dir, 'pine_logs'); });
  }
});
t(['DRV-39'], 'a read of a food fails: it asks again before it takes the lowest price: with the first one or two reads failed (a 502) it still buys the better meal; when they all fail it asks in the 3 ticks after the first too, and only then buys the cheapest', async () => {
  const merchants = [CART, BAKERY]; const foods = { noodles: 24, bread: 100 };
  for (const times of [1, 2]) {
    const dir = folder({ over: { items: { crystal: 50 }, hunger: HUNGRY, merchants, foods }, config: { food: ['noodles', 'bread'] }, rules: { steps: [{ id: 'no', cmd: 'definition', times, stderr: HTML_502 }] } });
    await live(dir, async () => { const [b] = await exactly(dir, buys, 1, `meals after ${times} failed reads`); assert(b.to === 'Bakery', `${times} failed reads: it bought ${b.raw}, want Bakery`); });
  }
  const dir = folder({ over: { items: { crystal: 50 }, hunger: HUNGRY, merchants, foods, definitionFails: true }, config: { food: ['noodles', 'bread'] } });
  await live(dir, async () => {
    const [b] = await exactly(dir, buys, 1, 'meals when every read fails');
    const looks = callsOf(dir).filter((c) => c.cmd === 'context').map((c) => c.t);
    const asked = new Set(definitions(dir, 'item').filter((c) => c.t < b.t).map((c) => looks.filter((x) => x <= c.t).length));
    assert(b.to === 'Noodle Cart' && asked.size >= 4, `it bought ${b.raw} after it had asked in ${asked.size} ticks; want Noodle Cart, after the first tick and 3 more`);
  });
});
t(['DRV-39'], 'no meal is bought when the agent is not hungry, or is hungry and carries food (it eats that)', async () => {
  for (const [items, hunger] of [[{ crystal: 50 }, { state: 'normal', value: 0 }], [{ crystal: 50, noodles: 2 }, HUNGRY]]) {
    const dir = folder({ over: { items, hunger, foods: { noodles: 24 } } });
    await live(dir, async () => { await none(dir, `bag ${show(items)}, ${hunger.state}`); assert(eats(dir).length === (hunger === HUNGRY ? 1 : 0), `${eats(dir).length} eat`); });
  }
});

// ---------- DRV-39 and DRV-32: the limits of a meal ----------
t(['DRV-39'], 'spend.foodPerDay is never passed, at the exact edge: 3 pieces a day: 3 meals of one piece; meals of two pieces: one at a limit of 3 or 2, none at 1; 0: none; no setting: 10. Then the agent works on and status says so', async () => {
  const two = [shop('Twin Cart', 'noodles', 3, 2, 'outlet')];
  for (const [spend, merchants, want] of [[{ foodPerDay: 3 }, [CART], 3], [{ foodPerDay: 3 }, two, 1], [{ foodPerDay: 2 }, two, 1], [{ foodPerDay: 1 }, two, 0], [{ foodPerDay: 0 }, [CART], 0], [null, [CART], 10]]) {
    const dir = starving({ spend, merchants });
    await live(dir, async () => {
      const l = await exactly(dir, buys, want, `meals with spend ${show(spend)} and ${merchants[0].offer.paysQuantity} a meal`);
      const s = await statusSays(dir);
      assert(/food|meal/i.test(s) && /limit|today|a day|per day|used up|foodPerDay/i.test(s), `status does not say that the food limit is used up: ${short(s, 1200)}`);
      await gathered(dir, 'pine_logs', l.at(-1)?.t ?? 0);
    });
  }
});
t(['DRV-39'], 'an offer of 2 counts as 2 pieces: two noodles for 3 and one for 3, hungry at every tick: with foodPerDay 3 it buys the pair, then the single one (a second pair would be 4), then nothing; with foodPerDay 4 two pairs', async () => {
  const pair = shop('Twin Cart', 'noodles', 3, 2, 'outlet');
  for (const [foodPerDay, want] of [[3, ['Twin Cart', 'Noodle Cart']], [4, ['Twin Cart', 'Twin Cart']]]) {
    const dir = starving({ spend: { foodPerDay }, merchants: [CART, pair] });
    await live(dir, async () => { const l = await exactly(dir, buys, 2, `meals with foodPerDay ${foodPerDay}`); assert(show(l.map((b) => b.to)) === show(want), `foodPerDay ${foodPerDay}: it bought ${said(l)}, want ${want.join(', then ')}`); });
  }
});
t(['DRV-39'], 'when the food of the day is used up, the agent still eats what it carries', async () => {
  const dir = starving({ spend: { foodPerDay: 0 } });
  await live(dir, async () => {
    await none(dir, 'foodPerDay 0', 3);
    await change(dir, { items: { noodles: 1 } });
    await waitFor(() => eats(dir).length >= 1, 20000, 'the agent to eat the noodles it carries');
    await none(dir, 'foodPerDay 0, after eating', 3);
  });
});
t(['DRV-39', 'DRV-32'], 'a meal may take the crystal below spend.crystalFloor (9 crystal, floor 1000000), but not past spend.crystalPerDay: meals of 3 with a limit of 9 (three), 8 (two), 3 (one) and 2 (none)', async () => {
  const low = starving({ spend: { crystalFloor: 1000000, foodPerDay: 2 }, items: { crystal: 9 } });
  await live(low, async () => { await exactly(low, buys, 2, 'meals below the floor'); });
  for (const [crystalPerDay, want] of [[9, 3], [8, 2], [3, 1], [2, 0]]) {
    const dir = starving({ spend: { crystalPerDay } });
    await live(dir, async () => { await exactly(dir, buys, want, `meals of 3 crystal with crystalPerDay ${crystalPerDay}`); await gathered(dir, 'pine_logs', buys(dir).at(-1)?.t ?? 0); });
  }
});

// ---------- DRV-32: four ways only, the floor, the day ----------
t(['DRV-32', 'DRV-35'], 'with no settings and 100000 crystal, a tool that fits, a gem for 1 crystal, a recipe and a quest that take crystal: it spends nothing', async () => {
  const dir = folder({ over: { items: { crystal: 100000, log: 20 }, sources: [MINE, WOODS], tools: TOOLS, merchants: [SMITH, shop('Gem Stall', 'gem', 1), CART], foods: { noodles: 24 }, recipes: [{ ...PLANKS, inputs: [{ itemId: 'crystal', quantity: 1 }, { itemId: 'log', quantity: 1 }] }], quests: [quest('tithe', { crystal: 5 })] }, config: { jobs: ['old_mine'] } });
  await live(dir, async () => {
    await none(dir, 'nothing asked for');
    assert(crafts(dir).length + delivers(dir).length === 0 && worldOf(dir).items.crystal === 100000, `sent ${brief(sentIn(callsOf(dir)))}; crystal ${worldOf(dir).items.crystal}`);
  });
});
t(['DRV-32', 'DRV-35'], 'a tool leaves the crystal at or above spend.crystalFloor: price 379, no setting (100): bought with 479, not with 478; floor 0: with 379; floor 621: with 1000; floor 622: not', async () => {
  for (const [crystal, spend, want] of [[479, null, 1], [478, null, 0], [379, { crystalFloor: 0 }, 1], [1000, { crystalFloor: 621 }, 1], [1000, { crystalFloor: 622 }, 0]]) {
    const dir = miner({ crystal, config: spend ? { spend } : {} });
    await live(dir, async () => { await exactly(dir, buys, want, `tools with ${crystal} crystal and spend ${show(spend)}`); });
  }
});
t(['DRV-32'], 'spend.crystalPerDay is for everything together: a tool for 30, then 3 batches of 10 asked for and a limit of 50: two are made; then not even a quest for 1 crystal, a meal for 3 or a second tool; on the next UTC day all goes on', async () => {
  const dir = folder({
    over: { items: { crystal: 5000, log: 100 }, sources: [MINE, WOODS], tools: TOOLS, merchants: [shop('Cheap Smith', 'iron_pickaxe', 30), CART], foods: { noodles: 24 }, recipes: [{ ...PLANKS, inputs: [{ itemId: 'crystal', quantity: 10 }, { itemId: 'log', quantity: 1 }] }], quests: [quest('tithe', { crystal: 1 })] },
    config: { jobs: ['old_mine'], spend: { crystalPerDay: 50 }, tools: { buy: ['iron_pickaxe'], perDay: 5, maxCrystal: 30 } },
  });
  setDay(dir, DAY);
  await live(dir, async () => {
    await exactly(dir, buys, 1, 'tools');
    const r = await resultIs(dir, fileRequest(dir, { kind: 'craft', recipe: 'saw_planks', batches: 3, label: 'saw_planks' }), 'failed', { kind: 'craft' });
    assert(r.made === 2 && worldOf(dir).items.plank === 2, `30 of 50 were spent, a batch takes 10: ${show(r)}, the bag ${show(worldOf(dir).items)}`);
    const q = await resultIs(dir, fileRequest(dir, { kind: 'hand-in', label: 'quests' }), 'done', { kind: 'hand-in' });
    assert(show(q.handedIn) === '[]' && delivers(dir).length === 0, `the 50 are used up, the quest takes 1: ${show(q)}`);
    const bag = { ...worldOf(dir).items }; delete bag.iron_pickaxe;
    await change(dir, { hunger: HUNGRY, world: { items: bag } });
    await exactly(dir, buys, 1, 'purchases with the 50 crystal used up (a tool, then a meal and a tool it needs)');
    assert(worldOf(dir).items.crystal === 4950, `${worldOf(dir).items.crystal} crystal left of 5000, want 4950`);
    setDay(dir, '2026-12-17');
    await exactly(dir, buys, 3, 'purchases after the new day began (the tool, the meal, the tool)');
  }, { env: dayOf(dir) });
});
// Only what surely never left comes off the count: here the helper found the lease gone before it sent anything.
const NOBODY = { id: 'ls', cmd: 'lease-status', times: null, nobody: true };
t(['DRV-32', 'DRV-40'], 'a lease that was gone, or had run out, before the action was sent: it never left, so it is off the count and over at once: at a limit of just that one (a meal, a tool, a craft and a quest that take crystal) it is sent again, and not only after the 60 s of CITY_STARTER_WAY_SECONDS; it is paid once', async () => {
  const gone = (cmd) => ({ rules: { steps: [{ id: 'no', cmd, stderr: LEASE_GONE }, NOBODY] } });
  const expired = (cmd) => ({ over: { expireOn: cmd } });
  for (const [how, by] of [['the lease is gone', gone], ['the lease has run out', expired]]) {
    for (const [what, cmd, list, price, make, request] of [
      ['a meal', 'trade', buys, 3, ({ over, rules }) => starving({ spend: { foodPerDay: 1, crystalPerDay: 3 }, over, steps: rules?.steps }), null],
      ['a tool', 'trade', buys, 379, ({ over, rules }) => miner({ config: { spend: { crystalPerDay: 379 } }, over, rules }), null],
      ['a craft', 'craft', crafts, 20, ({ over, rules }) => folder({ over: { items: { crystal: 500, log: 40 }, recipes: [CUT], ...over }, config: { spend: { crystalPerDay: 20 } }, rules }), { kind: 'craft', recipe: 'saw_planks', batches: 2, label: 'saw_planks' }],
      ['a quest', 'deliver-quest', delivers, 20, ({ over, rules }) => folder({ over: { items: { crystal: 500 }, quests: [quest('tithe', { crystal: 20 })], ...over }, config: { spend: { crystalPerDay: 20 } }, rules }), { kind: 'hand-in', label: 'quests' }],
    ]) {
      const dir = make(by(cmd)); const had = worldOf(dir).items.crystal;
      await live(dir, async () => {
        if (request) fileRequest(dir, request);
        const l = await exactly(dir, list, 2, `${cmd} calls for ${what} (${how} at the first)`);
        const paid = had - worldOf(dir).items.crystal;
        assert(l[1].t - l[0].t < 45000 && paid === price, `${what}, ${how}: the second came ${((l[1].t - l[0].t) / 1000).toFixed(1)} s later; ${paid} crystal paid, want ${price}`);
      }, { env: { CITY_STARTER_WAY_SECONDS: '60' } });
    }
  }
});
t(['DRV-32'], 'a meal the driver itself held back never left: a hold that comes in the middle of the tick that would buy it (at the read of the shops, of the food, and of the lease just before the trade): when it is over the one meal of the day (foodPerDay 1) is still bought, once', async () => {
  for (const cmd of ['merchants', 'definition', 'lease-status']) {
    const dir = folder({ over: { items: { crystal: 500 }, foods: { noodles: 24 } }, config: { jobs: [], spend: { foodPerDay: 1, crystalPerDay: 3 } } });
    const flag = path.join(dir, 'trapped.json');
    fs.writeFileSync(flag, '{}'); // the trap is set off below, when the agent gets hungry; with no job, nothing else is sent
    await live(dir, async () => {
      fs.rmSync(flag);
      await change(dir, { hunger: HUNGRY });
      await waitFor(() => trapped(dir)?.t, 60000, `a ${cmd} read after the agent got hungry`);
      await letGo(dir, 'race');
      const before = buys(dir).length;
      dropHold(dir, 'race');
      await exactly(dir, buys, 1, `meals, one held back at ${cmd}`);
      assert(before === 0 || cmd === 'lease-status', `setup: the meal had gone out before the hold (${cmd})`);
      assert(worldOf(dir).items.crystal === 497, `${cmd}: ${500 - worldOf(dir).items.crystal} crystal paid, want 3`);
    }, { env: { CITY_STARTER_WAY_SECONDS: '60', ...trap(dir, cmd, { write: HOLD(dir) }) } });
  }
});
// A no comes off the count after half an hour (0.7.0): that is real here, so 6 s after its way it is still on it. The tests of the half hour are at the end of this file.
t(['DRV-32', 'DRV-40'], 'every other end stays on the count, also after its way, and a no too while its half hour runs: one meal at foodPerDay 1, or at 5 crystal a day, that comes back pending, unknown, as a 502, as a 408, as a time-out, as an answer that broke off, or as a no (failed, a 409, 422, 429, 403 or 400), and never happens: no second meal that day; the next day there is one', async () => {
  const ends = [['pending', { stdout: PENDING }], ['unknown', { stdout: { submitted: true, outcome: { status: 'unknown' } } }], ['a 502', { stderr: HTML_502 }], ['a 408', { stderr: 'HTTP 408 Request Timeout' }], ['408 alone', { stderr: '408 Request Timeout' }], ['a time-out', { stderr: 'The operation was aborted due to timeout' }], ['an answer that broke off', { stdout: '{"submitted": true, "outcome": {"sta' }], ['an empty answer', { stdout: '' }], ...NOS];
  for (const [k, [what, answer]] of ends.entries()) {
    const spend = k % 2 ? { crystalPerDay: 5 } : { foodPerDay: 1 };
    const dir = starving({ spend, steps: [{ id: 'lost', cmd: 'trade', ...answer }] });
    setDay(dir, DAY);
    await live(dir, async () => {
      const [b] = await exactly(dir, buys, 1, `meals after ${what}`);
      await sleep(Math.max(0, b.t + 6000 - Date.now())); // the way is 1 s
      await exactly(dir, buys, 1, `meals 6 s after ${what}`);
      setDay(dir, '2026-12-17');
      await exactly(dir, buys, 2, `meals after ${what}, on the next day`);
    }, { env: dayOf(dir, { CITY_STARTER_WAY_SECONDS: '1' }) });
  }
});
t(['DRV-32', 'DRV-39', 'DRV-35'], 'a restart does not set the counts back: two meals of three, then a stop and a start: one more; a tool bought and broken, then a restart: none that day', async () => {
  const dir = starving({ spend: { foodPerDay: 2 } });
  setDay(dir, DAY);
  const opts = { env: dayOf(dir) };
  await live(dir, async () => { await exactly(dir, buys, 2, 'meals in the first run'); }, opts);
  const c = JSON.parse(fs.readFileSync(path.join(dir, 'driver.json'), 'utf8'));
  fs.writeFileSync(path.join(dir, 'driver.json'), JSON.stringify({ ...c, spend: { foodPerDay: 3 } }, null, 2));
  for (const run of ['second', 'third']) await live(dir, async () => { await exactly(dir, buys, 3, `meals by the end of the ${run} run`); }, opts);
  const m = miner();
  setDay(m, DAY);
  await live(m, async () => { await exactly(m, buys, 1, 'tools in the first run'); }, { env: dayOf(m) });
  const w = worldOf(m); delete w.items.iron_pickaxe;
  fs.writeFileSync(path.join(m, 'world.json'), JSON.stringify(w));
  await live(m, async () => { await exactly(m, buys, 1, 'tools after the restart'); setDay(m, '2026-12-17'); await exactly(m, buys, 2, 'tools on the next day'); }, { env: dayOf(m) });
});
t(['DRV-32', 'DRV-40'], 'the count is written before the action is sent: the driver is killed (SIGKILL) while its meal is at the City, which never gets it; the next driver knows: none at foodPerDay 1, and at 2 one more, but not before the 8 s (CITY_STARTER_WAY_SECONDS) of the first are over', async () => {
  for (const [foodPerDay, want] of [[1, 0], [2, 1]]) {
    const dir = starving({ spend: { foodPerDay } });
    const way = { CITY_STARTER_WAY_SECONDS: '8' };
    await live(dir, async (p) => { assert(fs.existsSync(spendFile(dir)), 'the meal is on its way and .spend.json is not there'); p.child.kill('SIGKILL'); await p.done; }, { env: { ...way, ...trap(dir, 'trade', { swallow: true, sleepMs: 1500 }) }, ready: () => trapped(dir) });
    const at = trapped(dir).t;
    await live(dir, async () => {
      await sleep(Math.max(0, at + 10000 - Date.now()));
      const l = await exactly(dir, buys, want, `meals after the kill, foodPerDay ${foodPerDay}`);
      assert(l.every((b) => b.t - at >= 7500), `a second meal ${l[0] ? ((l[0].t - at) / 1000).toFixed(1) : ''} s after the first, want 8 s`);
    }, { env: way });
  }
});
// The lease is gone when the action arrives; at that same moment the owner changes driver.json, or types back.
const GONE = (cmd) => ({ steps: [{ id: 'no', cmd, stderr: LEASE_GONE }, { id: 'ls', cmd: 'lease-status', times: null, nobody: true }] });
const newSpend = (dir, spend) => ({ file: path.join(dir, 'driver.json'), json: { ...JSON.parse(fs.readFileSync(path.join(dir, 'driver.json'), 'utf8')), spend } });
const CUT = { ...PLANKS, inputs: [{ itemId: 'log', quantity: 2 }, { itemId: 'crystal', quantity: 10 }] };
for (const [what, cmd, list, make, write, request] of [
  ['a meal, and foodPerDay is now 0', 'trade', buys, () => starving({ spend: { foodPerDay: 5 }, steps: GONE('trade').steps }), (dir) => newSpend(dir, { foodPerDay: 0 }), null],
  ['a tool (379 of 479 crystal), and the floor is now 101', 'trade', buys, () => miner({ crystal: 479, rules: GONE('trade') }), (dir) => newSpend(dir, { crystalFloor: 101 }), null],
  ['a craft that takes crystal, and back', 'craft', crafts, () => folder({ over: { items: { crystal: 500, log: 40 }, recipes: [CUT] }, rules: GONE('craft') }), BACK, { kind: 'craft', recipe: 'saw_planks', batches: 2, label: 'saw_planks' }],
  ['a quest that takes crystal, and back', 'deliver-quest', delivers, () => folder({ over: { items: { crystal: 500 }, quests: [quest('tithe', { crystal: 20 })] }, rules: GONE('deliver-quest') }), BACK, { kind: 'hand-in', label: 'quests' }],
]) {
  t(['DRV-32', 'DRV-12'], `the agent was lost and taken back, and the action does not go out again when the owner changed something in between: ${what}`, async () => {
    const dir = make(); const had = worldOf(dir).items.crystal;
    await live(dir, async () => {
      if (request) fileRequest(dir, request);
      await waitFor(() => list(dir).length >= 1 && connects(dir).length >= 2, 40000, `the ${cmd} that was refused, and the second connect`);
      await exactly(dir, list, 1, `${cmd} calls`, { more: 8 });
      assert(worldOf(dir).items.crystal === had, `${had - worldOf(dir).items.crystal} crystal spent: ${brief(sentIn(callsOf(dir)))}`);
      await gathered(dir, null, list(dir)[0].t);
    }, { env: trap(dir, cmd, { write: write(dir) }) });
  });
}
t(['DRV-32'], 'a clock that is set back gives nothing back: one meal on the 16th, none on the 15th, one on the 17th, then none on the 16th and none on the 17th again, one on the 18th; the same over restarts', async () => {
  const days = [[DAY, 1], ['2026-12-15', 1], ['2026-12-17', 2], [DAY, 2], ['2026-12-17', 2], ['2026-12-18', 3]];
  const dir = starving({ spend: { foodPerDay: 1 } });
  setDay(dir, DAY);
  await live(dir, async () => { for (const [day, n] of days) { setDay(dir, day); await exactly(dir, buys, n, `meals by ${day}`, { more: 4 }); } }, { env: dayOf(dir) });
  const again = starving({ spend: { crystalPerDay: 3 } });
  for (const [day, n] of days) { setDay(again, day); await live(again, async () => { await exactly(again, buys, n, `meals by ${day} (a new run for each day)`, { more: 4 }); }, { env: dayOf(again) }); }
});

// ---------- DRV-32: a .spend.json that is broken, gone or can't be written ----------
const oneMeal = async () => {
  const dir = starving({ spend: { foodPerDay: 5 } });
  setDay(dir, DAY);
  await live(dir, async () => { await waitFor(() => buys(dir).length >= 1, 40000, 'a first meal'); await ticks(dir, 2); }, { env: dayOf(dir) });
  assert(fs.existsSync(spendFile(dir)) && fs.existsSync(path.join(dir, 'status.json')), 'after a meal there is no .spend.json or no status.json');
  return { dir, n: buys(dir).length };
};
for (const [what, spoil] of [
  ['gone', (f) => fs.rmSync(f)],
  ['half a file', (f) => fs.writeFileSync(f, fs.readFileSync(f, 'utf8').slice(0, 20))],
  ['empty', (f) => fs.writeFileSync(f, '')],
  ['a list', (f) => fs.writeFileSync(f, '[]')],
]) {
  t(['DRV-32'], `.spend.json ${what} after a driver counted here: the limits of today are used up, no meal that day, not after one more restart either; the next UTC day it buys again`, async () => {
    const { dir, n } = await oneMeal();
    assert(n < 5, `setup: ${n} meals already, the limit is 5`);
    spoil(spendFile(dir));
    for (const run of ['first', 'second']) await live(dir, async () => { await exactly(dir, buys, n, `meals by the end of the ${run} run after it was spoiled`); await gathered(dir, 'pine_logs'); }, { env: dayOf(dir) });
    setDay(dir, '2026-12-17');
    await live(dir, async () => { await waitFor(() => buys(dir).length > n, 40000, 'a meal on the next day'); }, { env: dayOf(dir) });
  });
}
t(['DRV-32'], '.spend.json is gone: the field spend in status.json is the sign that a driver counted here: with it nothing is bought that day; with that field taken out of the same file, the agent gets its meal', async () => {
  for (const counted of [true, false]) {
    const { dir, n } = await oneMeal();
    const f = path.join(dir, 'status.json'); const s = JSON.parse(fs.readFileSync(f, 'utf8'));
    assert('spend' in s, `status.json has no field spend after a meal: ${short(show(Object.keys(s)))}`);
    if (!counted) { delete s.spend; fs.writeFileSync(f, JSON.stringify(s)); }
    fs.rmSync(spendFile(dir));
    await live(dir, async () => { if (counted) await exactly(dir, buys, n, 'meals with the field spend there'); else await waitFor(() => buys(dir).length > n, 40000, 'a meal in a folder where status.json has no field spend'); }, { env: dayOf(dir) });
  }
});
t(['DRV-32'], '.spend.json that can\'t be read or written (a folder has its name): no meal, no tool, no quest and no craft that cost crystal; the agent works on and eats what it carries', async () => {
  const dir = folder({
    over: { items: { crystal: 5000, log: 100 }, sources: [MINE, WOODS], tools: TOOLS, merchants: [SMITH, CART], foods: { noodles: 24 }, recipes: [{ ...PLANKS, inputs: [{ itemId: 'crystal', quantity: 10 }] }], quests: [quest('tithe', { crystal: 1 })] },
    config: { jobs: ['old_mine'], tools: { buy: ['iron_pickaxe'], perDay: 1, maxCrystal: 379 } }, rules: { steps: [STARVE] },
  });
  fs.mkdirSync(spendFile(dir));
  fs.writeFileSync(path.join(spendFile(dir), 'x'), 'x');
  await live(dir, async () => {
    await none(dir, 'a .spend.json that is a folder');
    await resultIs(dir, fileRequest(dir, { kind: 'craft', recipe: 'saw_planks', batches: 1, label: 'saw_planks' }), 'failed', { kind: 'craft' });
    await resultIs(dir, fileRequest(dir, { kind: 'hand-in', label: 'quests' }), 'done', { kind: 'hand-in' });
    assert(worldOf(dir).items.crystal === 5000, `it spent ${5000 - worldOf(dir).items.crystal} crystal: ${brief(sentIn(callsOf(dir)))}`);
    await change(dir, { items: { noodles: 1 } });
    await waitFor(() => eats(dir).length >= 1, 20000, 'the agent to eat');
    await gathered(dir, 'old_mine');
  });
});
t(['DRV-40', 'DRV-32'], '.spend.json that can\'t be written (a folder has its name): what can\'t be kept there is not sent, also when it costs no crystal: no sale by the sell line or a sell-now, no craft of logs, no quest for logs; the agent keeps gathering', async () => {
  const dir = folder({ over: { items: { crystal: 500, log: 100 }, recipes: [PLANKS], quests: [quest('wood_gift', { log: 3 })] }, config: { sell: { over: 5 }, quests: 'auto' } });
  fs.mkdirSync(spendFile(dir)); fs.writeFileSync(path.join(spendFile(dir), 'x'), 'x');
  await live(dir, async () => {
    await ticks(dir, 4);
    fileRequest(dir, { kind: 'craft', recipe: 'saw_planks', batches: 1, label: 'saw_planks' });
    await ticks(dir, 6); await type(dir, 'back');
    await type(dir, 'sell-now', { wait: 3 }); await ticks(dir, 6);
    const sent = sentIn(callsOf(dir)).filter((c) => ['trade', 'craft', 'deliver-quest'].includes(c.cmd));
    assert(sent.length === 0 && worldOf(dir).items.log === 100, `sent ${brief(sent)}; ${worldOf(dir).items.log} log of 100`);
    await type(dir, 'back'); await gathered(dir, 'pine_logs', Date.now()); // the sell line still wants to sell the log
  });
});
t(['DRV-32'], '.spend.json that can be read but not written (a locked file; only on macOS): nothing more is bought', async () => {
  if (process.platform !== 'darwin') return;
  const { execFileSync } = await import('node:child_process');
  const { dir, n } = await oneMeal();
  execFileSync('/usr/bin/chflags', ['uchg', spendFile(dir)]);
  try { await live(dir, async () => { await exactly(dir, buys, n, 'meals with a locked .spend.json'); }, { env: dayOf(dir) }); } finally { execFileSync('/usr/bin/chflags', ['nouchg', spendFile(dir)]); }
});
t(['DRV-32'], 'a folder where no driver counted before (no .spend.json; with no status.json, or one from an older version) is no broken one: the hungry agent gets its meal', async () => {
  for (const old of [null, { state: 'stopped', held: false }]) {
    const dir = starving({ spend: { foodPerDay: 1 } });
    if (old) fs.writeFileSync(path.join(dir, 'status.json'), JSON.stringify(old));
    await live(dir, async () => { await exactly(dir, buys, 1, `meals with status.json ${show(old)}`); });
  }
});

// ---------- DRV-35: tools ----------
t(['DRV-35'], 'a tool on the list: one trade, to the shop that sells it for the fewest crystal; then the agent has it and no more are bought, also with perDay 5; the agent works on', async () => {
  const dir = miner({ merchants: [SMITH, shop('Low Smith', 'iron_pickaxe', 300), shop('Swap Smith', 'iron_pickaxe', 301)], tools: { perDay: 5 } });
  await live(dir, async () => {
    const [b] = await exactly(dir, buys, 1, 'tools');
    assert(b.to === 'Low Smith' && b.n === 300 && worldOf(dir).items.iron_pickaxe === 1, `it bought ${b.raw}; the bag ${show(worldOf(dir).items)}`);
    await gathered(dir, 'old_mine', b.t);
  });
});
for (const [what, want, opts] of [
  ['the list is empty', 0, { buy: [] }],
  ['the list names another tool, which no shop sells', 0, { buy: ['stone_pickaxe'] }],
  ['the agent carries one', 0, { items: { iron_pickaxe: 1 } }],
  ['no source of the plan names it (only a closed or an open one outside the plan does)', 0, { config: { jobs: ['pine_logs'] } }],
  ['the plan\'s source does not list it for this agent\'s level', 0, { over: { sources: [{ ...MINE, usableTools: [fits('stone_pickaxe', 800)] }, WOODS] } }],
  ['the agent carries one that this source lists with the same bonus', 0, { items: { steel_pickaxe: 1 } }],
  ['the agent carries one that this source lists with a higher bonus', 0, { items: { stone_pickaxe: 1 }, over: { sources: [{ ...MINE, usableTools: [fits('iron_pickaxe', 1667), fits('stone_pickaxe', 1668)] }, WOODS] } }],
  ['the price is one above maxCrystal', 0, { tools: { maxCrystal: 378 } }],
  ['maxCrystal was never set', 0, { tools: { maxCrystal: undefined } }],
  ['maxCrystal is 0', 0, { tools: { maxCrystal: 0 } }],
  ['a shop gives it for logs, not for crystal', 0, { items: { log: 500 }, merchants: [{ name: 'Swap Smith', source: 'npc', offer: { acceptsItemId: 'log', acceptsQuantity: 5, paysItemId: 'iron_pickaxe', paysQuantity: 1 } }] }],
  ['the price is maxCrystal', 1, {}],
  ['the agent carries one with a lower bonus', 1, { items: { stone_pickaxe: 1 } }],
  ['the agent carries one that this source does not list', 1, { items: { gold_pickaxe: 1 } }],
  ['there are no jobs at all, and any source names it', 1, { config: { jobs: [] } }],
  ['a later block of the schedule has the source', 1, { config: { jobs: [], schedule: [{ name: 'woods', mode: 'gather', jobs: ['pine_logs'], minutes: 60 }, { name: 'mine', mode: 'gather', jobs: ['old_mine'], minutes: 60 }] } }],
]) {
  t(['DRV-35'], `${want ? 'bought' : 'not bought'}: ${what}`, async () => {
    const dir = miner(opts);
    await live(dir, async () => { await exactly(dir, (d, t0) => sentIn(since(d, t0)).filter((c) => c.cmd === 'trade').map((c) => ({ t: c.t, raw: c.args.join(' ') })), want, `tools (${what})`, { more: 8 }); });
  });
}
t(['DRV-35'], 'tools.perDay: it breaks twice: at 1 (also when not set) one tool that day, at 2 two, also of two kinds; the next UTC day one more', async () => {
  for (const [perDay, kinds, want] of [[1, 1, 1], [undefined, 1, 1], [2, 1, 2], [1, 2, 1]]) {
    const two = kinds === 2;
    const dir = miner({ crystal: 5000, buy: two ? ['iron_pickaxe', 'iron_axe'] : ['iron_pickaxe'], merchants: [SMITH, shop('Axe Smith', 'iron_axe', 50)], tools: { perDay }, config: two ? { jobs: ['old_mine', 'pine_logs'] } : {} });
    setDay(dir, DAY);
    const broken = () => { const it = { ...worldOf(dir).items }; delete it.iron_pickaxe; delete it.iron_axe; return change(dir, { world: { items: it } }); };
    await live(dir, async () => {
      for (let k = 1; k <= 3; k++) { await exactly(dir, buys, Math.min(k, want), `tools on one day with perDay ${perDay} (${kinds} on the list), round ${k}`); await broken(); }
      await exactly(dir, buys, want, `tools on one day with perDay ${perDay}, at its end`);
      setDay(dir, '2026-12-17');
      await waitFor(() => buys(dir).length > want, 40000, 'a tool on the next day');
    }, { env: dayOf(dir) });
  }
});
t(['DRV-35', 'DRV-26'], 'typed while the driver runs: "tools on iron_pickaxe" at 379, and it buys one; the pickaxe breaks and the price is now 380: none is bought; at 379 again it is; after "tools off iron_pickaxe" a broken one is not replaced', async () => {
  const dir = miner({ crystal: 5000, buy: [], tools: { perDay: 9, maxCrystal: 0 } });
  const breaks = (price) => { const it = { ...worldOf(dir).items }; delete it.iron_pickaxe; return change(dir, { world: { items: it, merchants: [shop('Iron Smith', 'iron_pickaxe', price)] } }); };
  await live(dir, async () => {
    await none(dir, 'before "tools on"', 4);
    await does(dir, 'tools on iron_pickaxe');
    await exactly(dir, buys, 1, 'tools after "tools on"');
    await breaks(380);
    await exactly(dir, buys, 1, 'tools after the price went from 379 to 380');
    await change(dir, { world: { merchants: [SMITH] } });
    await exactly(dir, buys, 2, 'tools at 379 again');
    await does(dir, 'tools off iron_pickaxe');
    await ticks(dir, 2);
    await breaks(379);
    await exactly(dir, buys, 2, 'tools after "tools off"');
  });
});

// ---------- DRV-40: a purchase whose end nobody saw ----------
const OTHER_CART = shop('Other Cart', 'noodles', 4, 1, 'outlet');
t(['DRV-40', 'DRV-39'], 'a meal answered 502, with a time-out or pending that still happens some reads later: in that time no other meal, not from the other shop either; then the bag shows it, the agent eats, and one meal was paid', async () => {
  for (const answer of ['502', 'timeout', 'pending']) {
    const dir = folder({ over: { items: { crystal: 100 }, hunger: HUNGRY, merchants: [CART, OTHER_CART], foods: { noodles: 24 }, lateOn: { trade: { times: 1, reads: 6, answer } } } });
    await live(dir, async () => {
      await waitFor(() => eats(dir).length >= 1, 60000, `the agent to eat the meal that came late (${answer})`);
      await exactly(dir, buys, 1, `meals (${answer}, late)`);
      assert(worldOf(dir).items.crystal === 97, `${answer}: ${worldOf(dir).items.crystal} crystal left of 100, want 97`);
    }, { env: { CITY_STARTER_WAY_SECONDS: '60' } });
  }
});
t(['DRV-40', 'DRV-35'], 'a tool answered 502 that still comes some reads later: no second one, and not the other tool of the list in that time; then the other one is bought too, once', async () => {
  const dir = miner({ crystal: 5000, buy: ['iron_pickaxe', 'iron_axe'], merchants: [SMITH, shop('Axe Smith', 'iron_axe', 50)], tools: { perDay: 5 }, config: { jobs: ['old_mine', 'pine_logs'] }, over: { lateOn: { trade: { times: 1, reads: 8, answer: '502' } } } });
  await live(dir, async () => {
    const l = await exactly(dir, buys, 2, 'tools');
    const between = callsOf(dir).filter((c) => c.cmd === 'context' && c.t > l[0].t && c.t < l[1].t).length;
    assert(between >= 8, `the second tool was sent ${between} context reads after the first, which came after 8`);
    assert(l[0].to !== l[1].to && worldOf(dir).items.crystal === 5000 - 429, `bought ${said(l)}; crystal ${worldOf(dir).items.crystal}`);
  }, { env: { CITY_STARTER_WAY_SECONDS: '60' } });
});
// What is on its way takes its items with it: two sales, or a sale and a quest, or a craft and a sale, must not both
// count on the same items. The first one happens late, so a driver that forgot it ends below what must stay.
const LATE = (cmd) => ({ [cmd]: { times: 1, reads: 12, answer: '502' } });
const FISH = buyer('Fish Buyer', 'fish', 5, 4); const RICE = buyer('Rice Buyer', 'ricebowl', 5, 4); const WOOD = buyer('Wood Buyer', 'log', 5, 4);
const foodIn = (dir) => { const it = worldOf(dir).items; return (it.fish || 0) + (it.ricebowl || 0); };
const way60 = { env: { CITY_STARTER_WAY_SECONDS: '60' } };
t(['DRV-40', 'DRV-22', 'DRV-38'], 'a sale on its way (a 502, it happens 12 reads later) counts as gone for other sales: 30 fish and 20 ricebowl, keepFood 20: not more than 30 food is sent by the plan and by a sell-now typed meanwhile, and 20 stay', async () => {
  for (const typed of [false, true]) {
    const dir = folder({ over: { items: { crystal: 9, fish: 30, ricebowl: 20 }, merchants: [FISH, RICE], lateOn: LATE('trade') }, config: { food: ['fish', 'ricebowl'], sell: { over: 5, keepFood: 20 } } });
    await live(dir, async () => {
      if (typed) await type(dir, 'sell-now', { wait: 3 });
      await waitFor(() => foodIn(dir) < 50, 60000, 'the late sale'); await ticks(dir, 6);
      const l = sales(dir);
      assert(l.reduce((n, s) => n + s.n, 0) <= 30 && foodIn(dir) >= 20, `${typed ? 'with a sell-now' : 'the plan alone'}: sent ${said(l)}; ${foodIn(dir)} food left, want 20 or more`);
    }, { ...way60, ready: () => sales(dir).length >= 1 });
  }
});
t(['DRV-40', 'DRV-31', 'DRV-34'], 'the same between a sale and a quest, whichever is first (40 log, floor 30, the quest takes 10): the log never goes below 30; and food on sale is not handed in (30 noodles, keepFood 20, the quest takes 10)', async () => {
  for (const [items, needs, config, keep, item] of [[{ crystal: 9, log: 40 }, { log: 10 }, { keepAtLeast: { log: 30 }, sell: { over: 5 } }, 30, 'log'], [{ crystal: 9, noodles: 30 }, { noodles: 10 }, { food: ['noodles'], sell: { over: 5, keepFood: 20 } }, 20, 'noodles']]) {
    const dir = folder({ over: { items, merchants: [WOOD, buyer('Food Buyer', 'noodles', 5, 4)], quests: [quest('the_one', needs)], lateOn: { ...LATE('trade'), ...LATE('deliver-quest') } }, config: { quests: 'auto', ...config } });
    await live(dir, async () => {
      await waitFor(() => worldOf(dir).items[item] < items[item], 60000, 'the late sale or the late quest'); await ticks(dir, 15);
      assert(worldOf(dir).items[item] >= keep, `${worldOf(dir).items[item] || 0} ${item} left, ${keep} must stay; sent ${said(sales(dir))} and ${said(delivers(dir))}`);
    }, { ...way60, ready: () => sales(dir).length + delivers(dir).length >= 1 });
  }
});
t(['DRV-40', 'DRV-31', 'DRV-33'], 'the same for a craft on its way: 40 log, floor 30, a craft that takes 10 is answered 502 and ends late; a sell line typed meanwhile sells no log', async () => {
  const dir = folder({ over: { items: { crystal: 9, log: 40 }, merchants: [WOOD], recipes: [PLANKS], lateOn: { craft: { times: 1, reads: 40, answer: '502' } } }, config: { keepAtLeast: { log: 30 } } });
  await live(dir, async () => {
    const id = fileRequest(dir, { kind: 'craft', recipe: 'saw_planks', batches: 5, label: 'saw_planks' });
    await waitFor(() => crafts(dir).length >= 1, 40000, 'the craft');
    await does(dir, 'back'); await does(dir, 'sell 5');
    assert(!worldOf(dir).items.plank, 'setup: the craft ended before the sell line was typed');
    await waitFor(() => worldOf(dir).items.plank === 5, 60000, 'the late craft'); await ticks(dir, 6);
    assert(worldOf(dir).items.log === 30 && sales(dir).length === 0, `${worldOf(dir).items.log} log left, 30 must stay; sent ${said(sales(dir))}; the request ${id}`);
  }, way60);
});
t(['DRV-40', 'DRV-22'], 'all that is on its way counts, not only the last: 20 fish, 20 ricebowl and 20 bread, keepFood 20, the first two sales are answered 502 and happen late: no more than 40 food is sent and 20 stay', async () => {
  const dir = folder({ over: { items: { crystal: 9, fish: 20, ricebowl: 20, bread: 20 }, merchants: [FISH, RICE, buyer('Bread Buyer', 'bread', 5, 4)], lateOn: { trade: { times: 2, reads: 14, answer: '502' } } }, config: { food: ['fish', 'ricebowl', 'bread'], sell: { over: 5, keepFood: 20 } } });
  const left = () => foodIn(dir) + (worldOf(dir).items.bread || 0);
  await live(dir, async () => {
    await waitFor(() => left() <= 20, 60000, 'the two late sales'); await ticks(dir, 16);
    const l = sales(dir);
    assert(l.reduce((n, s) => n + s.n, 0) <= 40 && left() >= 20, `sent ${said(l)}; ${left()} food left, want 20`);
  }, way60);
});
t(['DRV-40', 'DRV-31', 'DRV-34'], 'every item a quest on its way takes counts as gone: it takes 10 log and 10 stone (40 of each, floor 30 each) and is answered 502; a sell line typed meanwhile sells neither', async () => {
  const dir = folder({ over: { items: { crystal: 9, log: 40, stone: 40 }, merchants: [WOOD, buyer('Stone Buyer', 'stone', 5, 4)], quests: [quest('the_one', { log: 10, stone: 10 })], lateOn: { 'deliver-quest': { times: 1, reads: 40, answer: '502' } } }, config: { quests: 'auto', keepAtLeast: { log: 30, stone: 30 } } });
  await live(dir, async () => {
    await does(dir, 'sell 5');
    assert(worldOf(dir).items.log === 40, 'setup: the quest ended before the sell line was typed');
    await waitFor(() => worldOf(dir).items.medal === 1, 60000, 'the late quest'); await ticks(dir, 6);
    const { log, stone } = worldOf(dir).items;
    assert(log === 30 && stone === 30 && sales(dir).length === 0, `${log} log and ${stone} stone left, 30 of each must stay; sent ${said(sales(dir))}`);
  }, { ...way60, ready: () => delivers(dir).length >= 1 });
});
// The first purchase never reaches the City and nobody says how it ended.
const LOST = { id: 'lost', cmd: 'trade', stderr: HTML_502 };
const after = (l) => (l[1].t - l[0].t) / 1000;
t(['DRV-40', 'DRV-39', 'DRV-35'], 'never seen, 10 s (CITY_STARTER_WAY_SECONDS): a meal is sent again only after them, a tool too, and in them no other meal and no other tool is sent; the agent works on meanwhile', async () => {
  const meal = folder({ over: { items: { crystal: 100 }, hunger: HUNGRY, merchants: [CART, OTHER_CART], foods: { noodles: 24 } }, rules: { steps: [LOST] } });
  const tool = miner({ crystal: 5000, buy: ['iron_pickaxe', 'iron_axe'], merchants: [SMITH, shop('Axe Smith', 'iron_axe', 50)], tools: { perDay: 9 }, config: { jobs: ['old_mine', 'pine_logs'] }, rules: { steps: [LOST] } });
  for (const [dir, what, job] of [[meal, 'meal', 'pine_logs'], [tool, 'tool', 'old_mine']]) {
    await live(dir, async () => {
      const l = await waitFor(() => buys(dir).length >= 2 && buys(dir), 40000, `the second ${what}`);
      assert(after(l) >= 9.5 && after(l) <= 25, `the second ${what} came ${after(l).toFixed(1)} s after the first, want 10: ${said(l)}`);
      assert(gathers(dir, job, l[0].t).some((c) => c.t < l[1].t), `it did not work while the ${what} was on its way`);
    }, { env: { CITY_STARTER_WAY_SECONDS: '10' }, ready: () => buys(dir).length >= 1 });
  }
});
t(['DRV-40'], 'also after a hold and after a restart: a lost meal is not sent again before its 20 s are over, though the driver let go of the agent, or is a new one', async () => {
  const env = { CITY_STARTER_WAY_SECONDS: '20' };
  const make = () => folder({ over: { items: { crystal: 100 }, hunger: HUNGRY, merchants: [CART, OTHER_CART], foods: { noodles: 24 } }, rules: { steps: [LOST] } });
  const second = async (dir, what) => { const l = await waitFor(() => buys(dir).length >= 2 && buys(dir), 45000, `the second meal after ${what}`); assert(after(l) >= 19.5 && after(l) <= 40, `after ${what} the second meal came ${after(l).toFixed(1)} s after the first, want 20`); };
  const held = make();
  await live(held, async () => {
    await letGo(held, 'race', writeHold(held, 'race', 600000).at);
    dropHold(held, 'race');
    await waitFor(() => connects(held).length >= 2, 40000, 'the agent taken again after the hold');
    assert(Date.now() - buys(held)[0].t < 15000, 'setup: the hold took too long to show anything');
    await second(held, 'a hold');
  }, { env, ready: () => buys(held).length >= 1 });
  const dir = make();
  await live(dir, async () => {}, { env, ready: () => buys(dir).length >= 1 });
  await live(dir, async () => { assert(Date.now() - buys(dir)[0].t < 15000, 'setup: the restart took too long to show anything'); await second(dir, 'a restart'); }, { env });
});
t(['DRV-40'], '3 ticks count when they are longer: with CITY_STARTER_WAY_SECONDS 1 and real 5 s ticks a lost meal is sent again after 15 s or more (about 30 s)', async () => {
  const dir = folder({ over: { items: { crystal: 100 }, hunger: HUNGRY, foods: { noodles: 24 } }, rules: { steps: [LOST] } });
  await live(dir, async () => { const l = await waitFor(() => buys(dir).length >= 2 && buys(dir), 60000, 'the second meal'); assert(after(l) >= 14, `the second meal came ${after(l).toFixed(1)} s after the first, want 3 ticks of 5 s`); }, { env: { CITY_STARTER_WAY_SECONDS: '1' }, args: REAL, ready: () => buys(dir).length >= 1 });
});
t(['DRV-40', 'DRV-39', 'DRV-35'], 'the real 3 minutes: of a meal and a tool one is lost (a 502) and the other gets a no (failed); each is sent again after 180 s and not before (real ticks, about 215 s)', async () => {
  const dir = miner({ crystal: 5000, merchants: [SMITH, CART], tools: { perDay: 9 }, over: { hunger: HUNGRY, foods: { noodles: 24 } }, rules: { steps: [{ id: 'lost', cmd: 'trade', stderr: HTML_502 }, { id: 'no', cmd: 'trade', after: 'lost', stdout: FAILED }] } });
  await live(dir, async () => {
    for (const to of ['Noodle Cart', 'Iron Smith']) {
      const l = await waitFor(() => { const x = buys(dir).filter((b) => b.to === to); return x.length >= 2 && x; }, 240000, `the second trade with ${to}`);
      assert(after(l) >= 178 && after(l) <= 215, `the second trade with ${to} came ${after(l).toFixed(1)} s after the first, want 180`);
    }
  }, { args: REAL, ready: () => new Set(buys(dir).map((b) => b.to)).size === 2 });
});

// ---------- On 0.5.1 (CHANGELOG 0.6.0, "On 0.5.1"): the words of an answer, and a lost sale the bag shows ----------
// These answers say "request timed out" too, and one has its status not at the start of the text. Until 2026-12-23 a
// 4xx among them was taken off the count and sent again at once. Now a no waits and counts like an answer nobody saw
// (DRV-32 `11e7aa`, DRV-40 `b9df24`), so all six end the same way, whatever their words. The City never gets them (the
// wrap answers alone).
const TIMED_OUT = [
  ['a 409 that says timed out', 'HTTP 409 Conflict: request timed out'],
  ['a 422 that says timed out', '422 Unprocessable Entity: request timed out'],
  ['a 409 not at the start', 'trade failed: request timed out (HTTP 409 Conflict)'],
  ['a plain 409', 'HTTP 409 Conflict'],
  ['a 502 that says timed out', '502 Bad Gateway: request timed out'],
  ['a 408 that says timed out', 'HTTP 408 Request Timeout: request timed out'],
];
const way12 = { CITY_STARTER_WAY_SECONDS: '12' };
// Every case runs, and all that went wrong is said at the end, not only the first, with what the driver logged for the
// first trade of that case.
const firstTrade = (dir) => { const a = logOf(dir).find((l) => l.event === 'act' && [].concat(l.act).join(' ').startsWith('trade')); return `\n         the driver logged the first trade as: ${short(show(a ?? null), 400)}`; };
const eachCase = async (fn) => {
  const bad = [];
  for (const [what, stderr] of TIMED_OUT) { const seen = { note: '' }; try { await fn(what, stderr, seen); } catch (e) { bad.push(`[${what}] ${e?.message || e}${seen.note}`); } }
  assert(bad.length === 0, `${bad.length} of ${TIMED_OUT.length} cases:\n       ${bad.join('\n       ')}`);
};
t(['DRV-32', 'DRV-40'], 'on 0.5.1: a meal answered 409, 422, 502 or 408 whose text says "request timed out" (also with the status not at the start, and a plain 409) stays on the count and on its way: at foodPerDay 2 the second meal goes only after the 12 s, and there is no third', async () => {
  await eachCase(async (what, stderr, seen) => {
    const dir = starving({ spend: { foodPerDay: 2 }, steps: [{ id: 'no', cmd: 'trade', stderr }] });
    await live(dir, async () => {
      await waitFor(() => buys(dir).length >= 1, 40000, 'the first meal'); await ticks(dir, 2); seen.note = firstTrade(dir);
      const l = await exactly(dir, buys, 2, `meals sent (the first answered ${what})`, { more: 10 });
      const crystal = worldOf(dir).items.crystal;
      assert(after(l) >= 11.5 && crystal === 497, `${what}: the second meal came ${after(l).toFixed(1)} s after the first, want 12 s or more; crystal ${crystal}, want 497`);
    }, { env: way12 });
  });
});
t(['DRV-40', 'DRV-22'], 'on 0.5.1: a sale answered 409, 422, 502 or 408 whose text says "request timed out" is on its way: 10 log over a sell line of 5, the sale goes again only after the 12 s; the log is sold once', async () => {
  await eachCase(async (what, stderr, seen) => {
    const dir = folder({ over: { items: { crystal: 9, log: 10 } }, config: { sell: { over: 5 } }, rules: { steps: [{ id: 'no', cmd: 'trade', stderr }] } });
    await live(dir, async () => {
      await waitFor(() => sales(dir).length >= 1, 40000, 'the first sale'); await ticks(dir, 2); seen.note = firstTrade(dir);
      const l = await exactly(dir, sales, 2, `sales sent (the first answered ${what})`, { more: 10 });
      const { log = 0, crystal } = worldOf(dir).items;
      assert(after(l) >= 11.5, `${what}: the second sale came ${after(l).toFixed(1)} s after the first, want 12 s or more: ${said(l)}`);
      assert(l[1].n === 10 && log === 0 && crystal === 17, `${what}: ${said(l)}; ${log} log and ${crystal} crystal, want 0 and 17 (one sale of the 10 reached the City)`);
    }, { env: way12 });
  });
});
// The sale reaches the City, but its answer is lost (the 502 page); the bag shows it some reads later. Over the sell
// line the driver sells all of the item, in whole batches (CHANGELOG round 4: "`sell 200` sells all of it"), and
// twigs, which the plan gathers, sell nowhere: so 10 log over a sell line of 5 is one sale of 10 and no more.
const confirmedSales = (dir) => logOf(dir).filter((l) => l.event === 'confirmed_by_bag' && (Array.isArray(l.act) ? l.act[0] : String(l.act || '').split(' ')[0]) === 'trade');
for (const [knob, late] of [['tradeLate', { tradeLate: { times: 1, reads: 3 } }], ['lateOn 502', { lateOn: { trade: { times: 1, reads: 6, answer: '502' } } }]]) {
  t(['DRV-40', 'DRV-18', 'DRV-22'], `on 0.5.1: a sale whose answer was lost (${knob}) and that the bag shows later is logged confirmed_by_bag once, and is not sent again: one sale, 0 log and 17 crystal, also 10 ticks later (60 s of CITY_STARTER_WAY_SECONDS)`, async () => {
    const dir = folder({ over: { items: { crystal: 9, log: 10 }, ...late }, config: { sell: { over: 5 } } });
    await live(dir, async () => {
      await waitFor(() => confirmedSales(dir).length >= 1, 40000, 'confirmed_by_bag for the sale');
      await ticks(dir, 10);
      const { log = 0, crystal } = worldOf(dir).items;
      assert(sales(dir).length === 1 && log === 0 && crystal === 17, `${knob}: sent ${said(sales(dir))}; ${log} log and ${crystal} crystal, want one sale, 0 and 17`);
      assert(confirmedSales(dir).length === 1, `${knob}: confirmed_by_bag for the trade ${confirmedSales(dir).length} times, want once: ${short(show(confirmedSales(dir)), 700)}`);
    }, { env: { CITY_STARTER_WAY_SECONDS: '60' } });
  });
}
t(['DRV-40', 'DRV-24', 'DRV-18'], 'on 0.5.1: status shows the lost sale the bag showed later as the last thing done, "seen in the bag" (every gather comes back pending, so nothing else is confirmed)', async () => {
  const steps = [{ id: 'pend', cmd: 'gather', times: null, stdout: PENDING }];
  const dir = folder({ over: { items: { crystal: 9, log: 10 }, tradeLate: { times: 1, reads: 3 } }, config: { sell: { over: 5 } }, rules: { steps } });
  await live(dir, async () => {
    await waitFor(() => confirmedSales(dir).length >= 1, 40000, 'confirmed_by_bag for the sale');
    await ticks(dir, 2);
    const s = await statusSays(dir);
    const line = s.split('\n').find((x) => /Last confirmed action/i.test(x)) || '';
    assert(/seen in the bag/i.test(line) && /trade|sale|sold|sell|Wood Buyer/i.test(line), `status's last confirmed action: ${show(line)}, want the sale, "seen in the bag"; the screen: ${short(s, 900)}`);
  }, { env: { CITY_STARTER_WAY_SECONDS: '60' } });
});

// ---------- The City says no and does it all the same (DRV-32 `11e7aa`, DRV-40 `b9df24`; CHANGELOG, "Round 5, second run") ----------
// Every one of these trades is refused, and every one happens some context reads later (`lateOn`). What counts is what
// left the bag. The way is 1 s where the limits alone must hold: then a refused trade is no longer on its way when it lands.
const way1 = { CITY_STARTER_WAY_SECONDS: '1' };
// Longer than any landing takes, also on a busy computer: a trade that lands 25 to 40 reads later is still on its way then.
const wayLong = { env: { CITY_STARTER_WAY_SECONDS: '240' } };
const paid = (dir, had) => had - worldOf(dir).items.crystal;
t(['DRV-32', 'DRV-40'], 'a no that lands late: every meal is refused (failed, 409, 422, 429, 403) and still happens 10 reads later: at foodPerDay 3, or 9 crystal a day, three meals are sent and 9 crystal leave the bag, not more', async () => {
  for (const [k, answer] of LATE_NOS.entries()) {
    const spend = k % 2 ? { crystalPerDay: 9 } : { foodPerDay: 3 };
    const dir = starving({ spend, over: lateNo('trade', answer, 10) });
    await live(dir, async () => {
      await waitFor(() => paid(dir, 500) >= 9, 90000, `9 crystal to leave the bag (${answer})`);
      await exactly(dir, buys, 3, `meals, each answered ${answer}, with spend ${show(spend)}`, { more: 14 });
      assert(paid(dir, 500) === 9, `${answer}, spend ${show(spend)}: ${paid(dir, 500)} crystal left the bag, want 9`);
    }, { env: way1 });
  }
});
t(['DRV-32', 'DRV-35', 'DRV-40'], 'a no that lands late: every pickaxe for 379 is refused and still comes 12 reads later: one that day at perDay 1, and one at perDay 9 with 400 crystal a day; none for one that breaks, nor after a restart; the next day one more', async () => {
  for (const [answer, tools, spend] of [['failed:merchant_busy', { perDay: 1 }, {}], ['409 Conflict', { perDay: 9 }, { crystalPerDay: 400 }]]) {
    const dir = miner({ crystal: 5000, tools, config: { spend }, over: lateNo('trade', answer, 12) });
    setDay(dir, DAY);
    const env = dayOf(dir, way1);
    await live(dir, async () => {
      await waitFor(() => worldOf(dir).items.iron_pickaxe >= 1, 90000, `the pickaxe that came late (${answer})`);
      await exactly(dir, buys, 1, `tools (${answer})`, { more: 14 });
      assert(paid(dir, 5000) === 379, `${answer}: ${paid(dir, 5000)} crystal left the bag, want 379`);
      const it = { ...worldOf(dir).items }; delete it.iron_pickaxe;
      await change(dir, { world: { items: it } });
      await exactly(dir, buys, 1, `tools after it broke (${answer})`);
    }, { env });
    await live(dir, async () => {
      await exactly(dir, buys, 1, `tools after a restart (${answer})`);
      setDay(dir, '2026-12-17');
      await exactly(dir, buys, 2, `tools by the next day (${answer})`, { more: 14 });
      assert(paid(dir, 5000) === 758, `${answer}: ${paid(dir, 5000)} crystal left the bag in two days, want 758`);
    }, { env });
  }
});
t(['DRV-32', 'DRV-40'], 'a no that lands late, over a restart: two meals a day, the driver is stopped right after the first no; in the next run one more, and 6 crystal leave the bag', async () => {
  for (const answer of ['failed:merchant_busy', '422 Unprocessable Entity']) {
    const dir = starving({ spend: { foodPerDay: 2 }, over: lateNo('trade', answer, 16) });
    await live(dir, async () => {}, { env: way1, ready: () => buys(dir).length >= 1 });
    assert(paid(dir, 500) === 0, `setup: the first meal had landed before the restart (${answer})`);
    await live(dir, async () => {
      await waitFor(() => paid(dir, 500) >= 6, 90000, `both meals to land (${answer}); sent ${said(buys(dir))}`);
      await exactly(dir, buys, 2, `meals over two runs (${answer})`, { more: 18 });
      assert(paid(dir, 500) === 6, `${answer}: ${paid(dir, 500)} crystal left the bag, want 6`);
    }, { env: way1 });
  }
});
t(['DRV-32', 'DRV-40'], 'a no over midnight UTC, one meal a day: it counts for the day it was sent and stays on its way: on the new day the meal goes again only after the 15 s of CITY_STARTER_WAY_SECONDS, then no more, not after a restart and not with the clock set back; 6 crystal for two days', async () => {
  const dir = starving({ spend: { foodPerDay: 1 }, over: lateNo('trade', 'failed:merchant_busy', 60) });
  setDay(dir, DAY);
  const env = dayOf(dir, { CITY_STARTER_WAY_SECONDS: '15' });
  await live(dir, async () => {
    setDay(dir, '2026-12-17');
    const l = await waitFor(() => buys(dir).length >= 2 && buys(dir), 60000, 'the meal of the new day');
    assert(paid(dir, 500) === 0 ? after(l) >= 14.5 : true, `the second meal came ${after(l).toFixed(1)} s after the first, which had not landed, want 15`);
    await waitFor(() => paid(dir, 500) >= 6, 120000, 'both meals to land');
    await exactly(dir, buys, 2, 'meals by the 17th');
  }, { env, ready: () => buys(dir).length >= 1 });
  await live(dir, async () => { await exactly(dir, buys, 2, 'meals by the 17th, after a restart'); setDay(dir, DAY); await exactly(dir, buys, 2, 'meals with the clock back on the 16th'); }, { env });
  assert(paid(dir, 500) === 6, `${paid(dir, 500)} crystal left the bag, want 6`);
});
t(['DRV-40', 'DRV-39', 'DRV-35'], 'a no that stays a no waits like a lost answer, 10 s here (failed, 409, 422, 429, 403): the meal is sent again only after them, the tool too, and in them no meal from the other shop and no other tool; the agent works on meanwhile', async () => {
  for (const [k, [what, answer]] of NOS.slice(0, 5).entries()) {
    const step = [{ id: 'no', cmd: 'trade', ...answer }];
    const meal = k % 2 === 0;
    const dir = meal ? folder({ over: { items: { crystal: 100 }, hunger: HUNGRY, merchants: [CART, OTHER_CART], foods: { noodles: 24 } }, rules: { steps: step } })
      : miner({ crystal: 5000, buy: ['iron_pickaxe', 'iron_axe'], merchants: [SMITH, shop('Axe Smith', 'iron_axe', 50)], tools: { perDay: 9 }, config: { jobs: ['old_mine', 'pine_logs'] }, rules: { steps: step } });
    await live(dir, async () => {
      const l = await waitFor(() => buys(dir).length >= 2 && buys(dir), 60000, `the second ${meal ? 'meal' : 'tool'} after ${what}`);
      assert(after(l) >= 9.5 && after(l) <= 40, `${what}: the second ${meal ? 'meal' : 'tool'} came ${after(l).toFixed(1)} s after the first, want 10: ${said(l)}`);
      assert(gathers(dir, meal ? 'pine_logs' : 'old_mine', l[0].t).some((c) => c.t < l[1].t), `${what}: it did not work while it waited`);
    }, { env: { CITY_STARTER_WAY_SECONDS: '10' }, ready: () => buys(dir).length >= 1 });
  }
});
t(['DRV-40'], 'a no also waits over a hold and over a restart: a refused meal is not sent again before its 25 s are over', async () => {
  const env = { CITY_STARTER_WAY_SECONDS: '25' };
  for (const how of ['a hold', 'a restart']) {
    const dir = folder({ over: { items: { crystal: 100 }, hunger: HUNGRY, merchants: [CART, OTHER_CART], foods: { noodles: 24 } }, rules: { steps: [{ id: 'no', cmd: 'trade', stdout: FAILED }] } });
    const second = async () => {
      const seen = Date.now() - buys(dir)[0].t;
      assert(seen < 20000, `setup: ${how} took ${seen} ms, too long to show anything`);
      const l = await waitFor(() => buys(dir).length >= 2 && buys(dir), 60000, `the second meal after ${how}`);
      assert(after(l) >= 24.5, `after ${how} the second meal came ${after(l).toFixed(1)} s after the first, want 25`);
    };
    await live(dir, async () => {
      if (how === 'a restart') return;
      await letGo(dir, 'race', writeHold(dir, 'race', 600000).at); dropHold(dir, 'race');
      await waitFor(() => connects(dir).length >= 2, 40000, 'the agent taken again after the hold');
      await second();
    }, { env, ready: () => buys(dir).length >= 1 });
    if (how === 'a restart') await live(dir, second, { env });
  }
});
t(['DRV-40', 'DRV-31', 'DRV-22'], 'a refused sale that lands 12 reads later (failed, 409, 422, 429, 403) does not break keepAtLeast: 40 log, floor 30, a sell line of 5: one sale of 10, and 30 log stay', async () => {
  for (const answer of LATE_NOS) {
    const dir = folder({ over: { items: { crystal: 9, log: 40 }, merchants: [WOOD], ...lateNo('trade', answer, 12) }, config: { keepAtLeast: { log: 30 }, sell: { over: 5 } } });
    await live(dir, async () => {
      await waitFor(() => worldOf(dir).items.log < 40, 90000, `the late sale (${answer})`); await ticks(dir, 15);
      assert(worldOf(dir).items.log === 30 && sales(dir).length === 1, `${answer}: ${worldOf(dir).items.log || 0} log left, 30 must stay; sent ${said(sales(dir))}`);
    }, way60);
  }
});
t(['DRV-40', 'DRV-31', 'DRV-38'], 'the same with a sell-now typed before the refused sale lands, and over a restart: 30 log stay', async () => {
  for (const how of ['a sell-now', 'a restart']) {
    const dir = folder({ over: { items: { crystal: 9, log: 40 }, merchants: [WOOD], ...lateNo('trade', 'failed:not_enough_items', 25) }, config: { keepAtLeast: { log: 30 }, sell: { over: 5 } } });
    const land = async () => { await waitFor(() => worldOf(dir).items.log < 40, 90000, `the late sale (${how})`); await ticks(dir, 28); };
    const opts = { ...wayLong, ready: () => sales(dir).length >= 1 };
    await live(dir, async () => { if (how === 'a sell-now') { await type(dir, 'sell-now', { wait: 2 }); await land(); } }, opts);
    if (how === 'a restart') { assert(worldOf(dir).items.log === 40, 'setup: the sale had landed before the restart'); await live(dir, land, wayLong); }
    assert(worldOf(dir).items.log === 30, `${how}: ${worldOf(dir).items.log || 0} log left, 30 must stay; sent ${said(sales(dir))}`);
  }
});
t(['DRV-40', 'DRV-31', 'DRV-33', 'DRV-34'], 'what a refused quest (failed) or a refused craft (409) takes counts as gone while it is on its way: 40 log, floor 30, it takes 10 and lands 40 reads later; a sell line typed meanwhile sells no log', async () => {
  for (const [what, list, made, over, config] of [
    ['quest', delivers, 'medal', { quests: [quest('the_one', { log: 10 })], ...lateNo('deliver-quest', 'failed:not_at_place', 40) }, { quests: 'auto' }],
    ['craft', crafts, 'plank', { recipes: [PLANKS], ...lateNo('craft', '409 Conflict', 40) }, {}],
  ]) {
    const dir = folder({ over: { items: { crystal: 9, log: 40 }, merchants: [WOOD], ...over }, config: { keepAtLeast: { log: 30 }, ...config } });
    await live(dir, async () => {
      if (what === 'craft') fileRequest(dir, { kind: 'craft', recipe: 'saw_planks', batches: 5, label: 'saw_planks' });
      await waitFor(() => list(dir).length >= 1, 40000, `the ${what}`);
      if (what === 'craft') await does(dir, 'back');
      await does(dir, 'sell 5');
      assert(!worldOf(dir).items[made], `setup: the ${what} landed before the sell line was typed`);
      await waitFor(() => worldOf(dir).items[made] >= 1, 90000, `the late ${what}`); await ticks(dir, 6);
      assert(worldOf(dir).items.log === 30 && sales(dir).length === 0, `${what}: ${worldOf(dir).items.log} log left, 30 must stay; sent ${said(sales(dir))}`);
    }, wayLong);
  }
});
t(['DRV-32', 'DRV-40', 'DRV-34'], 'a no that lands late and the floor: 600 crystal, floor 100, a pickaxe for 379 is refused and comes 30 reads later; a quest for 200 crystal handed in meanwhile is not sent (it would leave 21): 221 crystal stay', async () => {
  for (const answer of ['failed:merchant_busy', '409 Conflict']) {
    const dir = miner({ crystal: 600, over: { quests: [quest('tithe', { crystal: 200 })], ...lateNo('trade', answer, 30) } });
    await live(dir, async () => {
      fileRequest(dir, { kind: 'hand-in', label: 'quests' });
      await waitFor(() => worldOf(dir).items.iron_pickaxe >= 1, 90000, `the pickaxe that came late (${answer})`); await ticks(dir, 6);
      assert(worldOf(dir).items.crystal === 221 && delivers(dir).length === 0, `${answer}: ${worldOf(dir).items.crystal} crystal left, want 221; sent ${said(delivers(dir))}`);
    }, { ...wayLong, ready: () => buys(dir).length >= 1 });
  }
});
// The City's own error (it has an HTTP status) with words that sound like a lost lease or a lost connection. The action
// reached the City, so it did not "surely never leave": it stays on the count, and it happens some reads later.
const SOUNDS_LOST = ['502 Bad Gateway: not connected', '409 Conflict: direct-control lease expired', '500 Internal Server Error: direct-control lease is no longer active', '503 Service Unavailable: not connected; run connect agent-test-1 first', '403 Forbidden: direct-control lease is no longer active'];
t(['DRV-32', 'DRV-40'], 'a City error with a status whose words sound like a lost lease (502 not connected, 409 lease expired, 500 and 403 lease no longer active, 503 not connected), and the meal still comes 10 reads later: sent once at foodPerDay 1 or 3 crystal a day, though its way is 1 s; at foodPerDay 5 no second one before it comes, in its way', async () => {
  for (const [k, answer] of SOUNDS_LOST.entries()) {
    const dir = starving({ spend: k % 2 ? { crystalPerDay: 5 } : { foodPerDay: 1 }, over: lateNo('trade', answer, 10) });
    await live(dir, async () => {
      await waitFor(() => paid(dir, 500) >= 3, 90000, `the late meal (${answer})`);
      await exactly(dir, buys, 1, `meals (${answer})`, { more: 12 });
      assert(paid(dir, 500) === 3, `${answer}: ${paid(dir, 500)} crystal left the bag, want 3`);
    }, { env: way1, ready: () => buys(dir).length >= 1 });
    const open = starving({ spend: { foodPerDay: 5 }, over: lateNo('trade', answer, 10, 1) });
    await live(open, async () => {
      await waitFor(() => paid(open, 500) >= 3, 90000, `the late meal at foodPerDay 5 (${answer})`);
      const looks = callsOf(open).filter((c) => c.cmd === 'context' && c.t > buys(open)[0].t).map((c) => c.t);
      const early = buys(open).slice(1).filter((b) => looks.filter((x) => x < b.t).length < 10);
      assert(early.length === 0, `${answer}: ${early.length} more meals sent before the first one came: ${said(buys(open))}`);
    }, { ...wayLong, ready: () => buys(open).length >= 1 });
  }
});
t(['DRV-32', 'DRV-35', 'DRV-33', 'DRV-34'], 'a City error with a status whose words sound like a lost lease (502, 409, 500), for a tool, a craft and a quest that still happen 10 reads later, each at a limit of just that one: sent once and paid once (after the 502 also over a restart)', async () => {
  for (const answer of SOUNDS_LOST.slice(0, 3)) {
    for (const [what, cmd, list, price, make, request] of [
      ['a tool', 'trade', buys, 379, (over) => miner({ crystal: 5000, config: { spend: { crystalPerDay: 400 } }, tools: { perDay: 9 }, over }), null],
      ['a craft', 'craft', crafts, 20, (over) => folder({ over: { items: { crystal: 5000, log: 40 }, recipes: [CUT], ...over }, config: { spend: { crystalPerDay: 20 } } }), { kind: 'craft', recipe: 'saw_planks', batches: 2, label: 'saw_planks' }],
      ['a quest', 'deliver-quest', delivers, 20, (over) => folder({ over: { items: { crystal: 5000 }, quests: [quest('tithe', { crystal: 20 }), quest('tithe_two', { crystal: 20 })], ...over }, config: { spend: { crystalPerDay: 20 } } }), { kind: 'hand-in', label: 'quests' }],
    ]) {
      const dir = make(lateNo(cmd, answer, 10));
      for (const run of answer === SOUNDS_LOST[0] ? ['first', 'second'] : ['first']) {
        await live(dir, async () => {
          if (request) fileRequest(dir, request);
          await waitFor(() => paid(dir, 5000) >= price, 90000, `${what} to come late (${answer})`);
          await exactly(dir, list, 1, `${cmd} calls for ${what} by the end of the ${run} run (${answer})`, { more: 12 });
          assert(paid(dir, 5000) === price, `${what}, ${answer}: ${paid(dir, 5000)} crystal left the bag, want ${price}`);
        }, { env: way1 });
      }
    }
  }
});
t(['DRV-32', 'DRV-35'], 'a clock set back by days gives nothing back: on the 16th two of three meals and the one pickaxe are bought; then it is the 12th and the 14th: nothing; and the 16th again: the third meal, and no pickaxe for the one that broke; the 17th is a new day: three meals, one pickaxe; in one run, and with a restart at every step', async () => {
  const meals = (dir) => buys(dir).filter((b) => b.to === 'Noodle Cart'); const picks = (dir) => buys(dir).filter((b) => b.to === 'Iron Smith');
  for (const restarts of [false, true]) {
    const dir = miner({ crystal: 5000, merchants: [SMITH, CART], over: { foods: { noodles: 24 } }, config: { spend: { foodPerDay: 2 } }, rules: { steps: [STARVE] } });
    const more = () => { const f = path.join(dir, 'driver.json'); writeWhole(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), spend: { foodPerDay: 3 } }, null, 2)); };
    const broken = async () => { const it = { ...worldOf(dir).items }; delete it.iron_pickaxe; await change(dir, { world: { items: it } }); };
    const steps = [
      [DAY, async () => { await waitFor(() => meals(dir).length >= 2 && picks(dir).length >= 1, 60000, `two meals and a pickaxe on the 16th; so far ${said(buys(dir))}`); await exactly(dir, buys, 3, 'purchases on the 16th'); }],
      ...['2026-12-12', '2026-12-14', DAY].map((day) => [day, async () => {
        if (day === '2026-12-12') { if (!restarts) { await ticks(dir, 3); more(); } await broken(); }
        await ticks(dir, 12);
        const n = day === DAY ? 3 : 2; // the 12th (four days back) and the 14th (right after that step back, two days further, before the 16th) count as used up; the 16th goes on with its two meals
        assert(meals(dir).length === n && picks(dir).length === 1, `the clock says ${day}${restarts ? ', after a restart' : ''}: ${meals(dir).length} meals and ${picks(dir).length} pickaxes, want ${n} and 1: ${said(buys(dir))}`);
      }]),
      ['2026-12-17', async () => {
        const n = had.n + 3;
        await waitFor(() => meals(dir).length >= n && picks(dir).length >= 2, 60000, `three meals and a pickaxe on the 17th; so far ${said(buys(dir))}`);
        await ticks(dir, 8);
        assert(meals(dir).length === n && picks(dir).length === 2, `on the 17th: ${meals(dir).length - had.n} meals and ${picks(dir).length - 1} pickaxes, want 3 and 1`);
      }],
    ];
    const had = { n: 0 };
    const step = async ([day, fn]) => { had.n = meals(dir).length; setDay(dir, day); await fn(); };
    setDay(dir, DAY);
    const opts = { env: dayOf(dir) };
    if (!restarts) await live(dir, async () => { for (const s of steps) await step(s); }, opts);
    else for (const [day, fn] of steps) { had.n = meals(dir).length; setDay(dir, day); if (day === '2026-12-12') more(); await live(dir, fn, opts); }
  }
});
// The other sentences about the date. Two meals a day; from the first step back on, three: so a date that goes on with
// its two meals gives one more, a new day three, and a date that counts as used up none. The numbers are all meals so far.
t(['DRV-32'], 'each date has one budget: a date reached by going back two days counts as used up, also with counts of its own; one midnight further, still behind, is a normal new day; the date ahead goes on with its own counts (in one run, and with a restart at every step); one day back goes on with the counts of the later day', async () => {
  const behind = [['2026-12-14', 2], ['2026-12-16', 4], ['2026-12-14', 4], ['2026-12-15', 7], ['2026-12-16', 8], ['2026-12-17', 11]];
  const oneBack = [['2026-12-16', 2], ['2026-12-15', 3], ['2026-12-16', 3], ['2026-12-17', 6]];
  for (const [days, back, restarts] of [[behind, 2, false], [behind, 2, true], [oneBack, 1, false]]) {
    const dir = starving({ spend: { foodPerDay: 2 } });
    const f = path.join(dir, 'driver.json');
    const three = () => writeWhole(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), spend: { foodPerDay: 3 } }, null, 2));
    const check = (k) => exactly(dir, buys, days[k][1], `meals by step ${k + 1} of ${days.map((d) => d[0].slice(8)).join(', ')}${restarts ? ', a restart at each' : ''}`);
    setDay(dir, days[0][0]);
    const opts = { env: dayOf(dir) };
    if (restarts) for (const [k, [day]] of days.entries()) { setDay(dir, day); if (k === back) three(); await live(dir, () => check(k), opts); }
    else await live(dir, async () => { for (const [k, [day]] of days.entries()) { setDay(dir, day); if (k === back) { await ticks(dir, 3); three(); } await check(k); } }, opts);
  }
});
// A clock that was a year ahead once leaves a date with counts far in the future. That may cost the date the clock is
// put right on, and the next one when it is two days or more further; after that every day is a normal new day, also
// the first one after days off. Two meals a day, a new run for each date; the numbers are all meals so far.
t(['DRV-32'], 'a clock a year ahead once, then right: nothing on that date; the next day, and the first day after two days off, are normal new days; with days off right after the step back that next date counts as used up too, and the one after it is normal', async () => {
  for (const days of [
    [['2027-12-16', 2], ['2026-12-16', 2], ['2026-12-17', 4], ['2026-12-20', 6]],
    [['2027-12-16', 2], ['2026-12-16', 2], ['2026-12-20', 2], ['2026-12-23', 4]],
  ]) {
    const dir = starving({ spend: { foodPerDay: 2 } });
    for (const [day, n] of days) {
      setDay(dir, day);
      await live(dir, () => exactly(dir, buys, n, `meals by ${day} (the dates: ${days.map((d) => d[0]).join(', ')})`), { env: dayOf(dir) });
    }
  }
});

// ---------- DRV-32: `spend` and `status` say which part of the count the City said no to ----------
const STEW = shop('Stew House', 'stew', 37, 1, 'outlet');
const stewAgent = (more) => starving({ spend: { foodPerDay: 1, crystalPerDay: 50 }, merchants: [STEW], foods: { stew: 24 }, ...more });
const lines = (out) => out.split(/\r?\n/).filter((l) => SAYS_NO.test(l));
async function bothSay(dir, want, what, cmds = ['spend', 'status']) {
  for (const cmd of cmds) {
    const { out } = await type(dir, cmd);
    const l = lines(out);
    if (want) assert(l.some((x) => /\b37\b/.test(x)), `${what}: ${cmd} has no line that says the City said no to 37 crystal: ${short(out, 1500)}`);
    else assert(l.length === 0, `${what}: ${cmd} speaks of a no: ${show(l)}`);
  }
}
t(['DRV-32'], 'a stew for 37 crystal is refused (failed, or a 409): spend and status both have a line that says the City said no to 37 (spend also after the driver has stopped); after a stew that was bought, one lost with a 502, or one that never left, neither speaks of a no', async () => {
  for (const [what, steps, want] of [['failed', [{ id: 'no', cmd: 'trade', stdout: FAILED }], true], ['a 409', [{ id: 'no', cmd: 'trade', stderr: 'HTTP 409 Conflict' }], true], ['bought', [], false], ['a 502', [{ id: 'no', cmd: 'trade', stderr: HTML_502 }], false], ['never left', [{ id: 'no', cmd: 'trade', stderr: LEASE_GONE }, NOBODY], false]]) {
    const dir = stewAgent({ steps });
    await live(dir, async () => { await exactly(dir, buys, what === 'never left' ? 2 : 1, `meals (${what})`); await bothSay(dir, want, what); }, { env: way1 });
    await bothSay(dir, want, `${what}, the driver stopped`, ['spend']); // status of a stopped driver shows no count at all
  }
});
t(['DRV-32'], 'they say it only as long as the bag does not show that it went through: the refused stew lands 40 reads later, while it is still on its way: before that spend and status say no, after it neither does; it stays on the count', async () => {
  const dir = stewAgent({ over: lateNo('trade', 'failed:merchant_busy', 40) });
  await live(dir, async () => {
    await ticks(dir, 2);
    await bothSay(dir, true, 'before it landed');
    assert(paid(dir, 500) === 0, 'setup: the stew had landed before the screens were read');
    await waitFor(() => paid(dir, 500) >= 37, 120000, 'the late stew');
    await ticks(dir, 4);
    await bothSay(dir, false, 'after the bag showed it');
    await exactly(dir, buys, 1, 'meals');
  }, { ...wayLong, ready: () => buys(dir).length >= 1 });
});

// ---------- DRV-32 `11e7aa`: a refused meal comes off the count after half an hour ----------
// "One thing comes off again: a meal the City said no to, when the bag has shown no more of that food than before for
// half an hour after the 3 minutes of DRV-40." Both times are short here. A day of its own for each folder, so that
// midnight UTC can't give a meal. The "more than 3 minutes" without a look at the bag have no test clock on any page: a
// gap that must not count is shorter than 3 minutes and than CITY_STARTER_WAY_SECONDS, one that must count is longer than both.
const half = (dir, wayS, noS) => { setDay(dir, DAY); return { env: dayOf(dir, { CITY_STARTER_WAY_SECONDS: String(wayS), CITY_STARTER_NO_MEAL_SECONDS: String(noS) }), timeoutMs: 290000 }; };
const gaps = (dir) => buys(dir).map((b, i, l) => (i ? ((b.t - l[i - 1].t) / 1000).toFixed(1) : '0')).join(', ');
// All of them run, side by side, because each of them mostly waits; what went wrong is said for each.
const side = async (list, fn) => { const bad = []; await Promise.all(list.map(async (x) => { try { await fn(x); } catch (e) { bad.push(`[${Array.isArray(x) ? x[0] : x}] ${e?.message || e}`); } })); assert(bad.length === 0, `${bad.length} of ${list.length}:\n       ${bad.join('\n       ')}`); };
t(['DRV-32', 'DRV-40'], 'a refused meal (failed, 409, 422, 429, 403, 400) comes off the count: its pieces (foodPerDay 1) and its crystal (5 a day) are free again after the 2 s of its way and the 8 s of the half hour, not before; the second meal is bought and counts: no third, not after a restart either', () => side(NOS, async ([what, answer]) => {
  const dir = starving({ spend: /409|429|400/.test(what) ? { crystalPerDay: 5 } : { foodPerDay: 1 }, steps: [{ id: 'no', cmd: 'trade', ...answer }] }); const opts = half(dir, 2, 8);
  await live(dir, async () => {
    const l = await waitFor(() => buys(dir).length >= 2 && buys(dir), 60000, `the second meal after ${what}`);
    assert(after(l) >= 9.5, `the second meal came ${after(l).toFixed(1)} s after the no, want 2 and 8 s`);
    await sleep(14000); await exactly(dir, buys, 2, 'meals');
  }, opts);
  await live(dir, async () => { await sleep(12000); await exactly(dir, buys, 2, 'meals after a restart'); }, opts);
  assert(paid(dir, 500) === 3, `${paid(dir, 500)} crystal left the bag, want 3`);
}));
t(['DRV-32', 'DRV-40'], 'only a no comes off: a meal that ended pending, unknown, as a 502, as a time-out, broken off or empty stays on the count, 20 s after a way of 1 s and a half hour of 3 s, and over a restart', () => side([['pending', { stdout: PENDING }], ['unknown', { stdout: { submitted: true, outcome: { status: 'unknown' } } }], ['a 502', { stderr: HTML_502 }], ['a time-out', { stderr: 'The operation was aborted due to timeout' }], ['broken off', { stdout: '{"submitted": true, "outcome": {"sta' }], ['empty', { stdout: '' }]], async ([what, answer]) => {
  const dir = starving({ spend: { foodPerDay: 1 }, steps: [{ id: 'lost', cmd: 'trade', ...answer }] }); const opts = half(dir, 1, 3);
  await live(dir, async () => { await sleep(20000); await exactly(dir, buys, 1, `meals after ${what}`); }, { ...opts, ready: () => buys(dir).length >= 1 });
  await live(dir, async () => { await sleep(6000); await exactly(dir, buys, 1, `meals after ${what} and a restart`); }, opts);
}));
t(['DRV-32', 'DRV-35', 'DRV-33', 'DRV-34'], 'only a meal comes off: a refused tool, craft or quest stays on the count of that day (at a limit of just that one), 18 s after a way of 1 s and a half hour of 3 s; the next day there is one again', () => side([
  ['a tool, perDay 1', 'trade', buys, (rules) => miner({ crystal: 5000, tools: { perDay: 1 }, rules }), null],
  ['a tool, crystalPerDay 400', 'trade', buys, (rules) => miner({ crystal: 5000, tools: { perDay: 9 }, config: { spend: { crystalPerDay: 400 } }, rules }), null],
  ['a craft', 'craft', crafts, (rules) => folder({ over: { items: { crystal: 5000, log: 40 }, recipes: [CUT] }, config: { spend: { crystalPerDay: 20 } }, rules }), { kind: 'craft', recipe: 'saw_planks', batches: 2, label: 'saw_planks' }],
  ['a quest', 'deliver-quest', delivers, (rules) => folder({ over: { items: { crystal: 5000 }, quests: [quest('tithe', { crystal: 20 })] }, config: { spend: { crystalPerDay: 20 } }, rules }), { kind: 'hand-in', label: 'quests' }],
], async ([what, cmd, list, make, request]) => {
  const dir = make({ steps: [{ id: 'no', cmd, stderr: 'HTTP 409 Conflict' }] });
  await live(dir, async () => {
    const file = () => { if (request) fileRequest(dir, request); };
    file(); await waitFor(() => list(dir).length >= 1, 40000, `the ${cmd}`); await sleep(18000);
    file(); await ticks(dir, 8); assert(list(dir).length === 1, `${what} was sent again the same day: ${said(list(dir))}`);
    setDay(dir, '2026-12-17'); await ticks(dir, 2); file(); await waitFor(() => list(dir).length >= 2, 60000, `${what} on the next day`);
  }, half(dir, 1, 3));
}));
t(['DRV-32'], 'the bag shows more of that food before the half hour is over: the meal stays on the count: the refused meal lands late, after its way and in the half hour (failed, 409); or the agent is given one such noodle meanwhile', () => side([['failed:merchant_busy'], ['409 Conflict'], ['a gift']], async ([what]) => {
  const gift = what === 'a gift'; const dir = starving({ spend: { foodPerDay: 1 }, ...(gift ? { steps: [{ id: 'no', cmd: 'trade', stdout: FAILED }] } : { over: lateNo('trade', what, 4, 1) }) });
  await live(dir, async () => {
    const [b] = buys(dir); await sleep(1500);
    if (gift) await change(dir, { items: { noodles: 1 } }); else await waitFor(() => paid(dir, 500) >= 3, 20000, 'the refused meal to land');
    assert(Date.now() - b.t < 27000, `setup: it came ${((Date.now() - b.t) / 1000).toFixed(1)} s after the no, too late to show anything`);
    await sleep(Math.max(0, b.t + 46000 - Date.now())); await exactly(dir, buys, 1, 'meals'); assert(eats(dir).length === 1, `${eats(dir).length} times eaten, want 1`);
  }, { ...half(dir, 1, 30), ready: () => buys(dir).length >= 1 });
}));
t(['DRV-32'], 'a refused meal that lands after it came off is not on the count: one more meal was bought meanwhile, both are paid, and there is no third that day', async () => {
  const dir = starving({ spend: { foodPerDay: 1 }, over: lateNo('trade', 'failed:merchant_busy', 60, 1) });
  await live(dir, async () => {
    await waitFor(() => buys(dir).length >= 2, 60000, 'the second meal'); assert(paid(dir, 500) === 3, `setup: ${paid(dir, 500)} crystal had left the bag at the second meal, want 3 (the first had landed already)`);
    await waitFor(() => paid(dir, 500) >= 6, 120000, 'the refused meal to land'); await sleep(8000); await exactly(dir, buys, 2, 'meals'); assert(paid(dir, 500) === 6, `${paid(dir, 500)} crystal left the bag, want 6`);
  }, half(dir, 1, 4));
});
// The no has reached the driver: its log has the end of that trade, and it has gone on to a next call. `buys` alone is too early for a test that
// ends the driver: the wrap logs a trade before it prints the answer, and a meal whose answer the driver never got is no meal the City said no to.
const knowsNo = (dir) => { const l = logOf(dir).find((x) => x.event === 'act' && [].concat(x.act).join(' ').startsWith('trade') && x.result === 'failed'); return Boolean(l) && callsOf(dir).some((c) => c.t > Date.parse(l.t)); };
t(['DRV-32', 'DRV-40'], 'killed (SIGKILL) before the answer came: the City said no, but no driver ever saw it, so nobody saw the end of that meal and it stays on the count of the day: no other one in 25 s after the restart (a way of 2 s, a half hour of 5 s), and one on the next day', async () => {
  const dir = starving({ spend: { foodPerDay: 1 }, steps: [{ id: 'no', cmd: 'trade', stdout: FAILED }] }); const opts = half(dir, 2, 5);
  await live(dir, async (p) => { p.child.kill('SIGKILL'); await p.done; assert(!logOf(dir).some((x) => x.event === 'act' && [].concat(x.act).join(' ').startsWith('trade') && x.result), 'setup: the driver had the answer before it was killed'); }, { env: { ...opts.env, ...trap(dir, 'trade', { sleepMs: 5000 }) }, ready: () => buys(dir).length >= 1 });
  await live(dir, async () => { await sleep(25000); await exactly(dir, buys, 1, 'meals that day'); setDay(dir, '2026-12-17'); await waitFor(() => buys(dir).length >= 2, 40000, 'the meal of the next day'); }, opts);
});
t(['DRV-32'], 'a short time without a look at the bag (a stop, a kill or a hold of 10 s, a way of 30 s) keeps nothing on the count: the refused meal comes off after its 30 s and the 20 s of the half hour, not before (about 70 s)', () => side(['stop', 'kill', 'hold'], async (how) => {
  const dir = starving({ spend: { foodPerDay: 1 }, steps: [{ id: 'no', cmd: 'trade', stdout: FAILED }] }); const opts = half(dir, 30, 20);
  const second = async () => { const l = await waitFor(() => buys(dir).length >= 2 && buys(dir), 100000, 'the second meal'); assert(after(l) >= 49.5, `the second meal came ${after(l).toFixed(1)} s after the no, want 50`); };
  await live(dir, async (p) => {
    if (how === 'kill') { p.child.kill('SIGKILL'); await p.done; }
    if (how === 'hold') { await letGo(dir, 'race', writeHold(dir, 'race', 600000).at); await sleep(10000); dropHold(dir, 'race'); await second(); }
  }, { ...opts, env: { ...opts.env, ...trap(dir, 'trade', { sleepMs: 700 }) }, ready: () => knowsNo(dir) }); // the answer always comes 0.7 s after the trade is in the log of the calls
  if (how !== 'hold') { await sleep(10000); await live(dir, second, opts); }
}));
t(['DRV-32'], 'more than 3 minutes (200 s) without a look at the bag: the refused meal stays on the count, because it may have come and been eaten: a hold, a stop, a kill, and an inventory the City refuses to show; there is no second meal that day, and one on the next (about 5 min)', () => side(['hold', 'stop', 'kill', 'no inventory'], async (how) => {
  const dir = starving({ spend: { foodPerDay: 1 }, steps: [{ id: 'no', cmd: 'trade', stdout: FAILED }] }); const opts = half(dir, 4, 12); const GAP = 200000;
  const fails = (fail) => { const f = path.join(dir, 'rules.json'); writeWhole(f, JSON.stringify({ ...JSON.parse(fs.readFileSync(f, 'utf8')), fail })); };
  const none2 = async () => { await sleep(30000); assert(buys(dir).length === 1, `a second meal the same day; seconds between the meals: ${gaps(dir)}`); setDay(dir, '2026-12-17'); await exactly(dir, buys, 2, 'meals by the next day'); };
  await live(dir, async (p) => {
    if (how === 'kill') { p.child.kill('SIGKILL'); await p.done; }
    if (how === 'hold') { await letGo(dir, 'race', writeHold(dir, 'race', 600000).at); await sleep(GAP); dropHold(dir, 'race'); await none2(); }
    if (how === 'no inventory') { fails({ inventory: { times: null, stderr: '502 Bad Gateway' } }); await sleep(GAP); assert(buys(dir).length === 1, 'a meal without a look at the bag'); fails({}); await none2(); }
  }, { ...opts, ready: () => knowsNo(dir) });
  if (how === 'stop' || how === 'kill') { await sleep(GAP); await live(dir, none2, opts); }
}));
t(['DRV-32'], 'the same 200 s without a look at the bag, but they are over before the half hour is (240 s here): the refused meal stays on the count when the half hour ends too (about 5 min)', () => side(['hold', 'stop'], async (how) => {
  const dir = starving({ spend: { foodPerDay: 1 }, steps: [{ id: 'no', cmd: 'trade', stdout: FAILED }] }); const opts = { ...half(dir, 4, 240), timeoutMs: 340000 };
  const none2 = async () => { await sleep(Math.max(0, buys(dir)[0].t + 275000 - Date.now())); await exactly(dir, buys, 1, `meals after ${how}`); };
  await live(dir, async () => { if (how === 'hold') { await letGo(dir, 'race', writeHold(dir, 'race', 600000).at); await sleep(200000); dropHold(dir, 'race'); await none2(); } }, { ...opts, ready: () => knowsNo(dir) });
  if (how === 'stop') { await sleep(200000); await live(dir, none2, opts); }
}));
t(['DRV-32', 'DRV-39'], 'all refused meals of one day together give back one day\'s limit at most: with every meal refused, foodPerDay 2: four are sent that day, never more than two in one half hour (8 s, a way of 2 s), over a restart too, and four on the next day; crystalPerDay 7 (a meal is 3): not more than 14 crystal in all', () => side(['food', 'crystal'], async (how) => {
  const food = how === 'food'; const dir = starving({ spend: food ? { foodPerDay: 2 } : { crystalPerDay: 7 }, steps: [{ id: 'no', cmd: 'trade', times: null, stdout: FAILED }] }); const opts = half(dir, 2, 8);
  await live(dir, async () => { await waitFor(() => buys(dir).length >= 3, 90000, 'three meals'); }, opts);
  await live(dir, async () => {
    if (!food) { await sleep(45000); const n = buys(dir).length; assert(n * 3 <= 14, `${n} meals sent, ${n * 3} crystal, want 14 at most`); return; }
    await waitFor(() => buys(dir).length >= 4, 90000, 'the fourth meal'); await sleep(25000); await exactly(dir, buys, 4, 'meals on the first day'); setDay(dir, '2026-12-17');
    await waitFor(() => buys(dir).length >= 8, 120000, 'four meals on the next day'); await sleep(25000); await exactly(dir, buys, 8, 'meals by the end of the next day');
  }, opts);
  const l = buys(dir); for (let i = 2; i < l.length; i++) assert(l[i].t - l[i - 2].t >= 9500 || i === 4 || i === 5, `meals ${i - 1} to ${i + 1} are ${((l[i].t - l[i - 2].t) / 1000).toFixed(1)} s apart, want 10 or more (all gaps: ${gaps(dir)})`); // 4 and 5: the day changed in between
}));
t(['DRV-32'], 'it comes off the day it was counted on: a meal refused on the 16th, one bought on the 17th (one a day): when the half hour is over the 17th gets no second one', async () => {
  const dir = starving({ spend: { foodPerDay: 1 }, steps: [{ id: 'no', cmd: 'trade', stdout: FAILED }] });
  await live(dir, async () => {
    setDay(dir, '2026-12-17'); const l = await waitFor(() => buys(dir).length >= 2 && buys(dir), 40000, 'the meal of the 17th'); assert(after(l) < 11, `setup: it came ${after(l).toFixed(1)} s after the no, so the half hour was over`);
    await sleep(22000); await exactly(dir, buys, 2, 'meals by the 17th'); assert(paid(dir, 500) === 3, `${paid(dir, 500)} crystal left the bag, want 3`);
  }, { ...half(dir, 1, 12), ready: () => buys(dir).length >= 1 });
});
t(['DRV-32'], 'spend and status speak of the no while the refused stew for 37 is on the count, and not any more when it came off (the shop is gone, so nothing else is bought)', async () => {
  const dir = stewAgent({ steps: [{ id: 'no', cmd: 'trade', stdout: FAILED }] });
  await live(dir, async () => {
    const [b] = buys(dir); await change(dir, { world: { merchants: [] } }); await bothSay(dir, true, 'in the half hour'); assert(Date.now() - b.t < 21000, 'setup: the screens came too late to show anything'); // no day of its own: a typed command does not know that file
    await sleep(Math.max(0, b.t + 30000 - Date.now())); await ticks(dir, 3); await bothSay(dir, false, 'after the half hour'); await exactly(dir, buys, 1, 'meals');
  }, { env: { CITY_STARTER_WAY_SECONDS: '1', CITY_STARTER_NO_MEAL_SECONDS: '20' }, ready: () => buys(dir).length >= 1 });
});
