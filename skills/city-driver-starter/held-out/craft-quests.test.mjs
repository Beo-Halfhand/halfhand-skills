// Held-out tests: DRV-33 (crafting: the `craft` command and a craft block) and
// DRV-34 (quests: ask, hand-in, auto), with DRV-32 and DRV-40 where they meet.
// City-driver 0.6.0, round 3.
// covers: DRV-33@c8d9a2
// covers: DRV-34@96808f
// covers: DRV-32@11e7aa
// covers: DRV-40@b9df24
//
// Written from those lines, the pages "Change the plan in one line" and "Do it
// now, then back to the plan", references/requests.md (the files) and
// references/fake-city.md (recipes, craftReads, quests, lateOn). No script
// source was read, and the tests were written without running the driver.
//
// What was made or handed in is read from the calls that reached the fake City,
// its bag, and focus/<id>.result.json. A request file written by the test stands
// for a command whose owner looked away: the driver must make the same checks.
import fs from 'node:fs';
import path from 'node:path';
import { callsOf, logOf, assert, brief, waitFor, sleep } from './lib.mjs';
import { HTML_502 } from './reset.test.mjs';
import { show, short, SOURCES, ms, PLAN, worldOf, change, ticks, since, sentIn, sales, gathers, gathered, planGoesOn, type, lastLine, verdict, does, requestIds, resultIds, resultOf, fileRequest, resultIs, lasted, connects, dropHold, letGo } from './request-helpers.mjs';
import { folder, live, buys, crafts, delivers, said, exactly, shop, CART, buyer, PENDING, PLANKS, quest, definitions, ask, trap, trapped, BACK, HOLD, statusSays, FAILED, LATE_NOS, lateNo, setDay } from './spend-helpers.mjs';

export const tests = [];
const t = (ids, name, fn) => tests.push({ ids, name, fn });

const cfgOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'driver.json'), 'utf8'));
// The plan gathers twigs; the recipe turns 2 log into 1 plank.
const shed = ({ items = { crystal: 9, log: 40 }, recipe = {}, config = {}, over = {}, rules = {} } = {}) => folder({ over: { items, recipes: [{ ...PLANKS, ...recipe }], ...over }, config, rules });
const MAKE = (batches, more = {}) => ({ kind: 'craft', recipe: 'saw_planks', batches, label: 'saw_planks', ...more });
const sizes = (dir) => crafts(dir).map((c) => c.n);
const bag = (dir) => worldOf(dir).items;

// ---------- DRV-33: the command, from start to end ----------
t(['DRV-33'], 'craft saw_planks 5: it says first what it uses (10 log), reads definition recipe before the craft, makes 5 batches, the result is done with made 5, and the plan goes on', async () => {
  const dir = shed();
  await live(dir, async () => {
    const { r, res } = await ask(dir, 'craft saw_planks 5', 'craft');
    assert(/\blog\b/.test(r.out) && /\b10\b/.test(r.out), `the command does not say that it uses 10 log: ${short(r.out)}`);
    assert(res.made === 5 && sizes(dir).reduce((a, b) => a + b, 0) === 5 && bag(dir).plank === 5 && bag(dir).log === 30, `${show(res)}; sent ${said(crafts(dir))}; the bag ${show(bag(dir))}`);
    const first = crafts(dir)[0];
    assert(definitions(dir, 'recipe').some((c) => c.args[2] === 'saw_planks' && c.t < first.t), `the driver sent craft before it read definition recipe saw_planks: ${brief(callsOf(dir).slice(-12))}`);
    await planGoesOn(dir, ms(res.endedAt));
    await exactly(dir, crafts, crafts(dir).length, 'crafts after the result');
  });
});
t(['DRV-33'], 'made is a number of batches, not of pieces: a recipe that gives 4 planks for a batch, 3 batches: made 3, 12 planks', async () => {
  const dir = shed({ recipe: { outputs: [{ itemId: 'plank', quantity: 4 }] } });
  await live(dir, async () => { const { res } = await ask(dir, 'craft saw_planks 3', 'craft'); assert(res.made === 3 && bag(dir).plank === 12, `${show(res)}; the bag ${show(bag(dir))}`); });
});
t(['DRV-33'], 'how many one craft asks for: as many as fit in 5 minutes (600 ticks): 100 a batch: 6, 6, 1 of 13; 300: 2, 1 of 3; 301, 600 and 601: one at a time; and at most craftableBatches (2: 2, 2, 1 of 5)', async () => {
  for (const [batches, recipe, want] of [[13, { workTicks: 100 }, [6, 6, 1]], [3, { workTicks: 300 }, [2, 1]], [2, { workTicks: 301 }, [1, 1]], [2, { workTicks: 600 }, [1, 1]], [2, { workTicks: 601 }, [1, 1]], [5, { craftableBatches: 2 }, [2, 2, 1]]]) {
    const dir = shed({ recipe });
    await live(dir, async () => {
      const r = await resultIs(dir, fileRequest(dir, MAKE(batches)), 'done', { started: true, kind: 'craft' });
      assert(r.made === batches && show(sizes(dir)) === show(want), `${batches} batches, ${show(recipe)}: sent ${said(crafts(dir))}, want ${want.join(', ')}; made ${r.made}`);
    });
  }
});
t(['DRV-33'], 'the next craft goes out only when the agent has finished the one before (3 context reads for each batch), with nothing else sent in between; each is sent once', async () => {
  const dir = shed({ recipe: { workTicks: 300 }, over: { craftReads: 3 } });
  await live(dir, async () => {
    const r = await resultIs(dir, fileRequest(dir, MAKE(4)), 'done', { started: true, kind: 'craft' });
    const l = crafts(dir);
    assert(r.made === 4 && show(sizes(dir)) === '[2,2]' && bag(dir).plank === 4, `sent ${said(l)}; ${show(r)}; the bag ${show(bag(dir))}`);
    const mid = since(dir, l[0].t).filter((c) => c.t < l[1].t);
    assert(mid.filter((c) => c.cmd === 'context').length >= 6, `the second craft came after ${mid.filter((c) => c.cmd === 'context').length} looks at context, the first took 6`);
    assert(sentIn(mid).length === 0, `sent while the first craft was under way: ${brief(sentIn(mid))}`);
  }); // no CITY_STARTER_WAY_SECONDS: --fast makes that wait 0, so only the agent's own action holds the next craft back
});
t(['DRV-33'], 'a long craft goes on after the command has answered: done: while it is under way, and status shows it', async () => {
  const dir = shed({ over: { craftReads: 60 } });
  await live(dir, async () => {
    await does(dir, 'craft saw_planks 1', { wait: 2 });
    assert(requestIds(dir).length === 1 && resultIds(dir).length === 0, 'the craft was over, or not filed, when the command answered');
    await waitFor(() => crafts(dir).length === 1, 20000, 'the craft'); await ticks(dir, 2);
    const s = await statusSays(dir);
    assert(/saw_planks/.test(s), `status does not show the craft: ${short(s, 1000)}`);
    const r = await resultIs(dir, [...requestIds(dir), ...resultIds(dir)][0], 'done', { started: true });
    assert(r.made === 1, show(r));
  });
});
t(['DRV-33'], 'it fails with made and a why when it can\'t be made any more: log for 3 of 5 batches; the recipe closes after the first craft; the recipe is closed, or not there, from the start (no craft is sent)', async () => {
  const short3 = shed({ items: { crystal: 9, log: 7 } });
  await live(short3, async () => { const r = await resultIs(short3, fileRequest(short3, MAKE(5)), 'failed', { kind: 'craft' }); assert(r.made === 3 && bag(short3).plank === 3 && bag(short3).log === 1, `${show(r)}; the bag ${show(bag(short3))}`); await planGoesOn(short3, ms(r.endedAt)); });
  const closes = shed({ recipe: { workTicks: 600 }, over: { craftReads: 8 } });
  await live(closes, async () => {
    const id = fileRequest(closes, MAKE(5));
    await waitFor(() => crafts(closes).length >= 1, 40000, 'the first craft');
    await change(closes, { world: { recipes: [{ ...PLANKS, workTicks: 600, failureReason: 'level_too_low' }] } });
    const r = await resultIs(closes, id, 'failed', { kind: 'craft' });
    assert(r.made < 5 && r.made === (bag(closes).plank || 0), `the recipe closed: ${show(r)}; ${bag(closes).plank} planks`);
  });
  for (const over of [{ recipes: [{ ...PLANKS, failureReason: 'level_too_low' }] }, { recipes: [] }]) {
    const dir = shed({ over });
    await live(dir, async () => { const r = await resultIs(dir, fileRequest(dir, MAKE(2)), 'failed', { kind: 'craft' }); assert((r.made || 0) === 0 && crafts(dir).length === 0, `${show(over)}: ${show(r)}, sent ${said(crafts(dir))}`); });
  }
});
t(['DRV-33'], 'the recipe can\'t be read (definition fails): no craft is sent', async () => {
  const dir = shed({ rules: { fail: { definition: { stderr: '503 Service Unavailable' } } } });
  await live(dir, async () => { const id = fileRequest(dir, MAKE(2)); await ticks(dir, 10); assert(crafts(dir).length === 0, `sent ${said(crafts(dir))}; ${show(resultOf(dir, id))}`); });
});
t(['DRV-33'], 'a craft that never ends fails after its time (CITY_STARTER_CRAFT_SECONDS 6 in place of 120 minutes), counted from its start, with made 0', async () => {
  const dir = shed({ over: { craftReads: 1, craftNeverEnds: true } });
  await live(dir, async () => {
    const r = await resultIs(dir, fileRequest(dir, MAKE(2)), 'failed', { started: true, kind: 'craft' });
    assert(r.made === 0 && lasted(r) >= 5.5 && lasted(r) <= 20 && crafts(dir).length === 1, `${show(r)}, ${lasted(r)} s; sent ${said(crafts(dir))}`);
  }, { env: { CITY_STARTER_CRAFT_SECONDS: '6', CITY_STARTER_WAY_SECONDS: '60' } });
});
t(['DRV-33', 'DRV-26'], 'refused at the command, nothing filed or sent: 0, 101, -1, 1.5, ten and no batches, a recipe the City does not know, a closed one; with no driver also a good one; 1 and 100 are taken', async () => {
  const bad = ['craft saw_planks 0', 'craft saw_planks 101', 'craft saw_planks -1', 'craft saw_planks 1.5', 'craft saw_planks ten', 'craft saw_planks', 'craft juggle 2', 'craft shut_one 2'];
  const dir = shed({ items: { crystal: 9, log: 500 }, over: { recipes: [PLANKS, { ...PLANKS, recipeId: 'shut_one', failureReason: 'level_too_low' }] } });
  const refused = async (lines) => { for (const line of lines) { verdict(await type(dir, line, { test: false, wait: 5 }), 'not done'); assert(requestIds(dir).length + resultIds(dir).length === 0, `"${line}" filed a request`); } };
  await refused(['craft saw_planks 2']);
  await live(dir, async () => {
    await refused(bad);
    assert(crafts(dir).length === 0, `sent ${said(crafts(dir))}`);
    for (const n of [1, 100]) { const { res } = await ask(dir, `craft saw_planks ${n}`, 'craft'); assert(res.made === n, show(res)); }
    assert(bag(dir).plank === 101 && bag(dir).log === 298, `the bag ${show(bag(dir))}`);
  });
});
t(['DRV-33'], 'a request file the driver can\'t use is failed and nothing is sent: 0, 101, 2.5 and "5" batches, no batches, no recipe', async () => {
  const dir = shed({ items: { crystal: 9, log: 500 } });
  await live(dir, async () => {
    for (const q of [MAKE(0), MAKE(101), MAKE(2.5), MAKE('5'), MAKE(undefined), MAKE(2, { recipe: undefined })]) await resultIs(dir, fileRequest(dir, q), 'failed').catch((e) => { throw new Error(`${show(q)}: ${e.message}`); });
    assert(crafts(dir).length === 0, `sent ${said(crafts(dir))}`);
  });
});
t(['DRV-33'], 'craft uses what I keep (keep all log, and a floor of 39 log), and the command says so; with nothing kept it does not', async () => {
  for (const [config, kept] of [[{ keep: ['log'] }, true], [{ keepAtLeast: { log: 39 } }, true], [{}, false]]) {
    const dir = shed({ config });
    await live(dir, async () => {
      const { r, res } = await ask(dir, 'craft saw_planks 2', 'craft');
      assert(res.made === 2 && bag(dir).log === 36, `${show(config)}: ${show(res)}; the bag ${show(bag(dir))}`);
      assert(/\b(keep|kept|keeps|keepAtLeast)\b/i.test(r.out) === kept, `${show(config)}: the command ${kept ? 'does not say' : 'says'} that it uses something you keep: ${short(r.out)}`);
    });
  }
});
t(['DRV-33', 'DRV-28'], 'two windows at once: craft 2 and craft 3 typed at the same moment are both made, one after the other: 5 planks, two results done', async () => {
  const dir = shed({ over: { craftReads: 2 } });
  await live(dir, async () => {
    const rs = await Promise.all([type(dir, 'craft saw_planks 2'), type(dir, 'craft saw_planks 3')]);
    for (const r of rs) verdict(r, 'done');
    await waitFor(() => requestIds(dir).length === 0 && resultIds(dir).length === 2, 40000, 'two results');
    const made = resultIds(dir).map((id) => resultOf(dir, id)).map((r) => `${r.state} ${r.made}`).sort();
    assert(show(made) === '["done 2","done 3"]' && bag(dir).plank === 5 && bag(dir).log === 30, `${show(made)}; the bag ${show(bag(dir))}`);
  });
});
t(['DRV-33', 'DRV-28'], 'back, and a hold, while the first of three crafts is at the City: cancelled, and interrupted; the next craft is not sent, not after the hold either', async () => {
  for (const [what, state] of [[BACK, 'cancelled'], [HOLD, 'interrupted']]) {
    const dir = shed({ recipe: { workTicks: 600 } });
    await live(dir, async () => {
      const r = await resultIs(dir, fileRequest(dir, MAKE(3)), state, { started: true, kind: 'craft' });
      assert(trapped(dir), 'setup: no craft reached the City');
      // `interrupted` can be written before the agent is handed back: wait for RELEASED, or the hold is gone before the driver acted on it.
      if (what === HOLD) { await letGo(dir, 'race'); const n = connects(dir).length; dropHold(dir, 'race'); await waitFor(() => connects(dir).length > n, 40000, 'the agent taken again'); }
      await exactly(dir, crafts, 1, `crafts after ${state}`);
      assert((r.made ?? 1) <= 1, show(r));
    }, { env: trap(dir, 'craft', { write: what(dir) }) });
  }
});

// ---------- DRV-33: a craft that costs crystal, or whose end nobody saw ----------
const GLASS = { inputs: [{ itemId: 'crystal', quantity: 10 }, { itemId: 'log', quantity: 1 }] };
t(['DRV-33', 'DRV-32'], 'a recipe that takes 10 crystal a batch asks for at most what the floor of 100 allows: 130 crystal, 5 batches: 3 are made, then failed with made 3; 129: 2; 110: 1; 109: none; with crystalPerDay 20: 2', async () => {
  for (const [crystal, spend, want] of [[130, {}, 3], [129, {}, 2], [110, {}, 1], [109, {}, 0], [1000, { crystalPerDay: 20 }, 2], [1000, { crystalPerDay: 19 }, 1]]) {
    const dir = shed({ items: { crystal, log: 40 }, recipe: GLASS, config: { spend } });
    await live(dir, async () => {
      const r = await resultIs(dir, fileRequest(dir, MAKE(5)), 'failed', { kind: 'craft' });
      assert((r.made || 0) === want && bag(dir).crystal === crystal - 10 * want, `${crystal} crystal, spend ${show(spend)}: ${show(r)}; ${bag(dir).crystal} crystal left; sent ${said(crafts(dir))}`);
    });
  }
});
t(['DRV-40', 'DRV-33', 'DRV-32'], 'a craft answered 502, with a time-out or pending that happens some reads later: no other craft in that time; made and the crystal are right at the end', async () => {
  for (const answer of ['502', 'timeout', 'pending']) {
    const dir = shed({ items: { crystal: 500, log: 40 }, recipe: { ...GLASS, workTicks: 300 }, over: { lateOn: { craft: { times: 1, reads: 6, answer } } } });
    await live(dir, async () => {
      const r = await resultIs(dir, fileRequest(dir, MAKE(4)), 'done', { started: true, kind: 'craft' });
      assert(r.made === 4 && show(sizes(dir)) === '[2,2]' && bag(dir).plank === 4 && bag(dir).crystal === 460, `${answer}: ${show(r)}; sent ${said(crafts(dir))}; the bag ${show(bag(dir))}`);
    }, { env: { CITY_STARTER_WAY_SECONDS: '60' } });
  }
});
t(['DRV-40', 'DRV-33'], 'a craft that is lost for good (502, never in the bag): no other craft for the 10 s of CITY_STARTER_WAY_SECONDS, not for a new request either and not after a restart', async () => {
  const lost = { steps: [{ id: 'lost', cmd: 'craft', stderr: HTML_502 }] };
  const env = { CITY_STARTER_WAY_SECONDS: '10' };
  const wait = async (dir, what) => { const l = await waitFor(() => crafts(dir).length >= 2 && crafts(dir), 40000, `the second craft (${what})`); assert(l[1].t - l[0].t >= 9500, `${what}: the second craft came ${((l[1].t - l[0].t) / 1000).toFixed(1)} s after the lost one, want 10`); };
  const dir = shed({ rules: lost });
  await live(dir, async () => { fileRequest(dir, MAKE(1)); await waitFor(() => crafts(dir).length >= 1, 40000, 'the first craft'); await does(dir, 'back'); fileRequest(dir, MAKE(1)); await wait(dir, 'a new request after back'); }, { env });
  const again = shed({ rules: lost });
  await live(again, async () => { fileRequest(again, MAKE(1)); await waitFor(() => crafts(again).length >= 1, 40000, 'the first craft'); }, { env });
  await live(again, async () => { fileRequest(again, MAKE(1)); await wait(again, 'a restart'); }, { env });
});

// ---------- DRV-33: a craft block ----------
const BLOCK = (minutes = 60) => ({ name: 'planks', mode: 'craft', recipe: 'saw_planks', minutes });
const WOODS_BLOCK = (minutes = 60) => ({ name: 'woods', mode: 'gather', jobs: ['pine_logs'], minutes });
t(['DRV-33', 'DRV-26'], 'block add craft saw_planks 1 adds {"mode": "craft", "recipe": "saw_planks"}; the driver crafts again and again for that minute, asks for at most 5 minutes of work each time, then goes to the next block and crafts no more (about 80 s)', async () => {
  const dir = shed({ items: { crystal: 9, log: 100000 }, recipe: { workTicks: 300 }, config: { jobs: [], schedule: [WOODS_BLOCK(1)] } });
  await does(dir, 'block add craft saw_planks 1');
  const b = cfgOf(dir).schedule[1];
  assert(b?.mode === 'craft' && b.recipe === 'saw_planks' && b.minutes === 1, `the new block is ${show(b)}`);
  fs.writeFileSync(path.join(dir, 'driver.json'), JSON.stringify({ ...cfgOf(dir), schedule: [b, WOODS_BLOCK(5)] }, null, 2));
  await live(dir, async () => {
    await waitFor(() => crafts(dir).length >= 3, 40000, 'three crafts');
    assert(sizes(dir).every((n) => n >= 1 && n <= 2), `sent ${said(crafts(dir))}, want at most 2 batches of 300 ticks`);
    const g = await waitFor(() => gathers(dir, 'pine_logs')[0], 80000, 'the next block');
    const first = crafts(dir)[0];
    assert(g.t - first.t >= 50000 && g.t - first.t <= 80000, `the block lasted ${((g.t - first.t) / 1000).toFixed(1)} s, want 60`);
    await ticks(dir, 5);
    assert(crafts(dir, g.t).length === 0, `crafts after its minutes: ${said(crafts(dir, g.t))}`);
  });
});
for (const [what, opts] of [
  ['the recipe is closed', { over: { recipes: [{ ...PLANKS, failureReason: 'level_too_low' }] } }],
  ['the bag has no input', { items: { crystal: 9 } }],
  ['the recipe can\'t be read', { rules: { fail: { definition: { stderr: '503 Service Unavailable' } } } }],
  ['the recipe takes crystal and the floor is reached', { items: { crystal: 109, log: 40 }, recipe: GLASS }],
]) {
  t(['DRV-33', 'DRV-32'], `a craft block that can't craft logs why and sends no craft: ${what}`, async () => {
    const dir = shed({ ...opts, config: { jobs: [], schedule: [BLOCK()] } });
    await live(dir, async () => {
      await ticks(dir, 8);
      assert(crafts(dir).length === 0, `sent ${said(crafts(dir))}`);
      assert(logOf(dir).some((l) => ['note', 'wait'].includes(l.event) && /saw_planks|recipe|craft/i.test(show(l))), `log.jsonl does not say why: ${show(logOf(dir).slice(-6))}`);
    });
  });
}
const SHOPS = [buyer('Wood Buyer', 'log', 5, 4), buyer('Stone Buyer', 'stone', 5, 4)];
t(['DRV-33', 'DRV-22', 'DRV-38'], 'while a craft block is in the schedule no sale takes an input of its recipe, also when another block runs: over the sell line, with a full bag, and by sell-now the stone goes and the log stays; after "block off planks" the log is sold', async () => {
  for (const [sell, over] of [[{ over: 20 }, {}], [undefined, { loadAt: 10 }]]) {
    const dir = shed({ items: { crystal: 9, log: 100, stone: 60 }, over: { merchants: SHOPS, ...over }, config: { jobs: [], schedule: [WOODS_BLOCK(), BLOCK()], ...(sell ? { sell } : {}) } });
    await live(dir, async () => {
      await waitFor(() => sales(dir).length >= 1, 40000, 'a sale of stone');
      await ticks(dir, 5);
      await does(dir, 'sell-now');
      assert(sales(dir).every((s) => s.item === 'stone') && bag(dir).log === 100, `sales: ${sales(dir).map((s) => s.raw).join(' | ')}; ${bag(dir).log} log of 100`);
      if (sell) { await does(dir, 'block off planks'); await waitFor(() => sales(dir).some((s) => s.item === 'log'), 40000, 'a sale of log after the block was taken out'); }
    });
  }
});
t(['DRV-33'], 'until the driver has read the recipe\'s inputs it sells nothing at all, not by sell-now either; when the read works again the stone goes and the log stays', async () => {
  const dir = shed({ items: { crystal: 9, log: 100, stone: 60 }, over: { merchants: SHOPS }, config: { jobs: [], schedule: [WOODS_BLOCK(), BLOCK()], sell: { over: 20 } }, rules: { fail: { definition: { stderr: '503 Service Unavailable' } } } });
  await live(dir, async () => {
    await ticks(dir, 8);
    await type(dir, 'sell-now', { wait: 5 });
    await ticks(dir, 2);
    assert(sales(dir).length === 0, `sold before it knew the inputs: ${sales(dir).map((s) => s.raw).join(' | ')}`);
    fs.writeFileSync(path.join(dir, 'rules.json'), '{}');
    await waitFor(() => sales(dir).length >= 1, 60000, 'a sale of stone after the recipe was read');
    await ticks(dir, 5);
    assert(sales(dir).every((s) => s.item === 'stone') && bag(dir).log === 100, `sales: ${sales(dir).map((s) => s.raw).join(' | ')}`);
  });
});

t(['DRV-32', 'DRV-33'], 'a craft that failed half-way: all its batches stay on the count, also those the bag does not show: 5 of 10 crystal each, failed after 2: no more that day at crystalPerDay 50, and two more at 70', async () => {
  for (const [crystalPerDay, planks] of [[50, 2], [70, 4]]) {
    const dir = shed({ items: { crystal: 1000, log: 40 }, recipe: { inputs: [{ itemId: 'log', quantity: 2 }, { itemId: 'crystal', quantity: 10 }] }, config: { spend: { crystalPerDay } }, rules: { steps: [{ id: 'half', cmd: 'craft', stdout: { submitted: true, outcome: { status: 'failed', reason: 'craft_interrupted' } } }] } });
    const half = { file: path.join(dir, 'world.json'), json: { ...worldOf(dir), connected: true, connects: 1 /* the driver's own session, s-1, for lease-status */, items: { crystal: 980, log: 36, plank: 2 } } };
    await live(dir, async () => {
      for (const batches of [5, 10]) { const id = fileRequest(dir, MAKE(batches)); await waitFor(() => resultOf(dir, id), 60000, `the result of ${batches} batches`); }
      await ticks(dir, 4);
      assert(crafts(dir)[0].n === 5 && trapped(dir), `setup: the first craft was ${said(crafts(dir))}, want 5 batches`);
      assert(bag(dir).plank === planks && bag(dir).crystal === 1000 - 10 * planks, `crystalPerDay ${crystalPerDay}: ${bag(dir).plank} planks and ${1000 - bag(dir).crystal} crystal spent, want ${planks} and ${10 * planks}; sent ${said(crafts(dir))}`);
    }, { env: trap(dir, 'craft', { write: half }) });
  }
});

// The City says no and does it all the same, some context reads later (DRV-32 `11e7aa`, DRV-40 `b9df24`; `lateOn`).
// The way is 1 s where the limits alone must hold. What counts is the crystal that left the bag.
const way = (n) => ({ CITY_STARTER_WAY_SECONDS: String(n) });
t(['DRV-32', 'DRV-33', 'DRV-40'], 'a no that lands late: every craft of 10 crystal a batch is refused (failed, 409, 422, 429, 403) and still happens 10 reads later: 4 batches asked for at crystalPerDay 20: 20 crystal leave the bag, also after a new request in a new run; the next day 20 more', async () => {
  for (const answer of LATE_NOS) {
    const dir = shed({ items: { crystal: 1000, log: 40 }, recipe: GLASS, config: { spend: { crystalPerDay: 20 } }, over: lateNo('craft', answer, 10) });
    setDay(dir, '2026-12-16');
    const opts = { env: { CITY_STARTER_DAY_FILE: path.join(dir, 'day.txt'), ...way(1) } };
    const gone = () => 1000 - bag(dir).crystal;
    const holds = (n, what) => assert(gone() === n && sizes(dir).reduce((x, y) => x + y, 0) * 10 === n, `${answer}, ${what}: ${gone()} crystal left the bag, want ${n}; sent ${said(crafts(dir))}`);
    await live(dir, async () => { fileRequest(dir, MAKE(4)); await waitFor(() => gone() >= 20, 60000, `the late craft (${answer})`); await ticks(dir, 14); holds(20, 'the first run'); }, opts);
    if (answer !== LATE_NOS[0]) continue;
    await live(dir, async () => {
      fileRequest(dir, MAKE(2)); await ticks(dir, 14); holds(20, 'after a restart');
      setDay(dir, '2026-12-17');
      fileRequest(dir, MAKE(4)); await waitFor(() => gone() >= 40, 60000, 'the craft of the next day'); await ticks(dir, 14); holds(40, 'the next day');
    }, opts);
  }
});
t(['DRV-32', 'DRV-34', 'DRV-40'], 'a no that lands late: two quests of 20 crystal each, every delivery refused (failed, 409, 422, 429, 403) and still taken 8 reads later: at crystalPerDay 20 one is sent and 20 crystal leave the bag, over two hand-ins and a restart; why names the other one', async () => {
  for (const answer of LATE_NOS) {
    const dir = folder({ over: { items: { crystal: 1000 }, quests: [quest('tithe_a', { crystal: 20 }), quest('tithe_b', { crystal: 20 })], ...lateNo('deliver-quest', answer, 8) }, config: { spend: { crystalPerDay: 20 } } });
    const handIn = (timeoutMs = 150000) => resultIs(dir, fileRequest(dir, { kind: 'hand-in', label: 'quests' }), 'done', { kind: 'hand-in', timeoutMs });
    const holds = (what) => assert(delivers(dir).length === 1 && bag(dir).crystal === 980, `${answer}, ${what}: ${1000 - bag(dir).crystal} crystal left the bag, want 20; sent ${said(delivers(dir))}`);
    await live(dir, async () => {
      const r = await handIn();
      const other = delivers(dir)[0]?.quest === 'tithe_a' ? 'tithe_b' : 'tithe_a';
      assert(r.why.includes(other) && !r.handedIn.includes(other), `${answer}: ${show(r)}, want why to name ${other}`);
      await waitFor(() => bag(dir).crystal < 1000, 60000, `the late quest (${answer})`); await ticks(dir, 10); holds('the first round');
      await handIn(); await ticks(dir, 10); holds('a second hand-in');
    }, { env: way(1) });
    if (answer === LATE_NOS[0]) await live(dir, async () => { await handIn(); await ticks(dir, 10); holds('a hand-in after a restart'); }, { env: way(1) });
  }
});
t(['DRV-40', 'DRV-33'], 'a craft that takes no crystal and that the City answered failed is over at once: the next one goes out long before the 60 s of CITY_STARTER_WAY_SECONDS; one answered 409, or a failed one that takes crystal, only after them (12 s here)', async () => {
  for (const [what, recipe, answer, seconds] of [
    ['failed, no crystal', {}, { stdout: FAILED }, 60],
    ['a 409, no crystal', {}, { stderr: 'HTTP 409 Conflict' }, 12],
    ['failed, takes crystal', GLASS, { stdout: FAILED }, 12],
    ['a 409, takes crystal', GLASS, { stderr: 'HTTP 409 Conflict' }, 12],
  ]) {
    const dir = shed({ items: { crystal: 1000, log: 40 }, recipe, rules: { steps: [{ id: 'no', cmd: 'craft', ...answer }] } });
    await live(dir, async () => {
      fileRequest(dir, MAKE(1)); await waitFor(() => crafts(dir).length >= 1, 40000, 'the first craft');
      await ticks(dir, 2);
      if (crafts(dir).length < 2) { await does(dir, 'back'); fileRequest(dir, MAKE(1)); }
      const l = await waitFor(() => crafts(dir).length >= 2 && crafts(dir), 100000, `the second craft (${what})`);
      const s = (l[1].t - l[0].t) / 1000;
      assert(seconds === 60 ? s < 45 : s >= 11.5, `${what}: the second craft came ${s.toFixed(1)} s after the first, want ${seconds === 60 ? 'at once' : '12 s or more'}`);
    }, { env: way(seconds) });
  }
});
t(['DRV-40', 'DRV-34'], 'a refused delivery (failed, or a 429) waits like a lost one: hand-in again at once, and after a restart, does not send it in the 25 s of CITY_STARTER_WAY_SECONDS; a hand-in after them does', async () => {
  for (const answer of [{ stdout: FAILED }, { stderr: 'HTTP 429 Too Many Requests' }]) {
    const dir = folder({ over: { items: { crystal: 9, log: 40 }, quests: [quest('wood_gift', { log: 3 })] }, rules: { steps: [{ id: 'no', cmd: 'deliver-quest', ...answer }] } });
    const first = () => delivers(dir)[0].t;
    const file = () => fileRequest(dir, { kind: 'hand-in', label: 'quests' });
    const early = () => { const l = delivers(dir); if (l.length >= 2) assert(l[1].t - l[0].t >= 24500, `${show(answer)}: sent again ${((l[1].t - l[0].t) / 1000).toFixed(1)} s after the no, want 25`); };
    await live(dir, async () => { file(); await waitFor(() => delivers(dir).length >= 1, 40000, 'the delivery'); file(); await ticks(dir, 5); early(); }, { env: way(25) });
    await live(dir, async () => {
      assert(Date.now() - first() < 22000, 'setup: the restart took too long to show anything');
      file(); await sleep(Math.max(0, first() + 27000 - Date.now())); early();
      if (delivers(dir).length < 2) file();
      await waitFor(() => delivers(dir).length >= 2, 60000, 'the delivery after its 25 s'); early();
      await ticks(dir, 4);
      assert(bag(dir).medal === 1 && bag(dir).log === 37 && delivers(dir).length === 2, `sent ${said(delivers(dir))}; the bag ${show(bag(dir))}`);
    }, { env: way(25) });
  }
});

// ---------- DRV-34: ask ----------
const three = { items: { crystal: 9, log: 40, shell: 5 }, quests: [quest('wood_gift', { log: 3 }), quest('sea_gift', { shell: 2 }), quest('shut_gift', { log: 1 })].map((q, i) => (i === 2 ? { ...q, failureReason: 'level_too_low' } : q)) };
const desk = ({ over = {}, config = {}, rules = {} } = {}) => folder({ over: { ...three, ...over }, config, rules });
const HAND_IN = { kind: 'hand-in', label: 'quests' };
t(['DRV-34'], 'with no setting, and with "ask", it delivers nothing by itself and status says that 2 quests are ready (a third is closed); quests hand-in delivers each ready one once, reads definition quest before each, says which, and the plan goes on', async () => {
  for (const config of [{}, { quests: 'ask' }]) {
    const dir = desk({ config });
    await live(dir, async () => {
      await ticks(dir, 6);
      assert(delivers(dir).length === 0, `by itself: ${said(delivers(dir))}`);
      const s = await statusSays(dir);
      assert(s.split('\n').some((l) => /quest/i.test(l) && /\b(2|two)\b/i.test(l)), `status does not say that 2 quests are ready: ${short(s, 1200)}`);
      const { r, res } = await ask(dir, 'quests hand-in', 'hand-in');
      const l = delivers(dir);
      assert(show(l.map((d) => d.quest).sort()) === '["sea_gift","wood_gift"]' && show([...res.handedIn].sort()) === '["sea_gift","wood_gift"]', `sent ${said(l)}; ${show(res)}`);
      for (const d of l) assert(definitions(dir, 'quest').some((c) => c.args[2] === d.quest && c.t < d.t), `definition quest ${d.quest} was not read before it was delivered`);
      assert(/wood_gift/.test(r.out) && /sea_gift/.test(r.out), `the command does not say which quests: ${short(r.out)}`);
      assert(bag(dir).log === 37 && bag(dir).shell === 3 && bag(dir).medal === 2, `the bag ${show(bag(dir))}`);
      await planGoesOn(dir, ms(res.endedAt));
      await exactly(dir, delivers, 2, 'deliveries after the round');
      const again = await ask(dir, 'quests hand-in', 'hand-in');
      assert(show(again.res.handedIn) === '[]' && delivers(dir).length === 2, `a second hand-in: ${show(again.res)}; sent ${said(delivers(dir))}`);
    });
  }
});
t(['DRV-34', 'DRV-26'], 'quests hand-in with no driver: not done:, nothing filed; two typed at the same moment: each quest is delivered once', async () => {
  const dir = desk();
  verdict(await type(dir, 'quests hand-in'), 'not done');
  assert(requestIds(dir).length === 0, 'it filed a request with no driver');
  await live(dir, async () => {
    for (const r of await Promise.all([type(dir, 'quests hand-in'), type(dir, 'quests hand-in')])) verdict(r, null);
    await waitFor(() => requestIds(dir).length === 0, 40000, 'the end of both');
    await exactly(dir, delivers, 2, 'deliveries');
  });
});
t(['DRV-34'], '"quests": "auto" delivers each ready quest by itself, at most once in a run, though the City lists it again; a closed one never; quests ask, typed while it runs, ends it', async () => {
  const dir = desk({ config: { quests: 'auto' } });
  await live(dir, async () => {
    await exactly(dir, delivers, 2, 'deliveries by auto');
    assert(!delivers(dir).some((d) => d.quest === 'shut_gift') && bag(dir).medal === 2, `sent ${said(delivers(dir))}`);
    await change(dir, { world: { completedQuestIds: [] } });
    await exactly(dir, delivers, 2, 'deliveries after the City listed them again');
    await does(dir, 'quests ask');
    await ticks(dir, 2);
    await change(dir, { world: { completedQuestIds: [], quests: [...three.quests, quest('new_gift', { log: 1 })] } });
    await exactly(dir, delivers, 2, 'deliveries after "quests ask"');
  });
});

// ---------- DRV-34: what a quest may not take ----------
// Each quest alone in the bag's way; `ok` says whether it may go.
const TAKES = [
  ['an item in keep', { log: 1 }, { keep: ['log'] }, false],
  ['an item in keep beside a free one', { shell: 1, log: 1 }, { keep: ['log'] }, false],
  ['40 log to 36, floor 37', { log: 4 }, { keepAtLeast: { log: 37 } }, false],
  ['40 log to 36, floor 36', { log: 4 }, { keepAtLeast: { log: 36 } }, true],
  ['food, no sell line', { noodles: 1 }, { food: ['noodles'] }, false],
  ['food the outlet sells, no sell line and no food list', { noodles: 1 }, {}, false],
  ['30 noodles to 19, keepFood left out (20)', { noodles: 11 }, { food: ['noodles'], sell: { over: 1000 } }, false],
  ['30 noodles to 20, keepFood left out (20)', { noodles: 10 }, { food: ['noodles'], sell: { over: 1000 } }, true],
  ['30 noodles to 25, keepFood 26', { noodles: 5 }, { food: ['noodles'], sell: { over: 1000, keepFood: 26 } }, false],
  ['an input of a craft block', { log: 1 }, { jobs: [], schedule: [WOODS_BLOCK(), BLOCK()] }, false],
];
for (const [how, config] of [['hand-in', {}], ['auto', { quests: 'auto' }]]) {
  t(['DRV-34'], `what ${how === 'auto' ? '"quests": "auto"' : 'quests hand-in'} may not take, at the exact edge: an item in keep, below keepAtLeast, an input of a craft block, food below keepFood, any food with no sell line; a quest beside it that takes only shells goes${how === 'auto' ? '' : ', and why names the one that stays'}`, async () => {
    for (const [what, needs, settings, ok] of TAKES) {
      const dir = desk({ over: { items: { crystal: 9, log: 40, shell: 9, noodles: 30 }, merchants: [CART], recipes: [PLANKS], quests: [quest('the_one', needs), quest('shells', { shell: 1 })] }, config: { ...config, ...settings } });
      await live(dir, async () => {
        const want = ok ? ['shells', 'the_one'] : ['shells'];
        if (how === 'hand-in') {
          const r = await resultIs(dir, fileRequest(dir, HAND_IN), 'done', { started: true, kind: 'hand-in' });
          assert(show([...r.handedIn].sort()) === show(want), `${what}: ${show(r)}`);
          if (!ok) assert(r.why.includes('the_one'), `${what}: why does not name the quest that stays: ${show(r.why)}`);
        } else await waitFor(() => delivers(dir).length >= want.length, 40000, `${want.length} deliveries (${what})`);
        await ticks(dir, 4);
        assert(show(delivers(dir).map((d) => d.quest).sort()) === show(want), `${what}: sent ${said(delivers(dir))}, want ${want.join(', ')}`);
      });
    }
  });
}
t(['DRV-34'], 'two quests that each leave the floor alone but not together (40 log, floor 34, 4 log each): one is delivered, by hand-in and by auto', async () => {
  for (const config of [{}, { quests: 'auto' }]) {
    const dir = desk({ over: { items: { crystal: 9, log: 40 }, quests: [quest('one', { log: 4 }), quest('two', { log: 4 })] }, config: { ...config, keepAtLeast: { log: 34 } } });
    await live(dir, async () => {
      if (!config.quests) await resultIs(dir, fileRequest(dir, HAND_IN), 'done', { kind: 'hand-in' });
      await exactly(dir, delivers, 1, `deliveries with ${show(config)}`);
      assert(bag(dir).log === 36, `${bag(dir).log} log`);
    });
  }
});
t(['DRV-34'], 'a quest whose needs can\'t be read (definition fails) is not delivered, by hand-in (named in why) or by auto', async () => {
  const dir = desk({ config: { quests: 'auto' }, rules: { fail: { definition: { stderr: '503 Service Unavailable' } } } });
  await live(dir, async () => {
    const r = await resultIs(dir, fileRequest(dir, HAND_IN), 'done', { kind: 'hand-in' });
    assert(show(r.handedIn) === '[]' && /wood_gift/.test(r.why) && /sea_gift/.test(r.why), show(r));
    await exactly(dir, delivers, 0, 'deliveries');
  });
});
t(['DRV-34', 'DRV-32'], 'a quest that asks for crystal: never by auto, though the agent has 100000; by hand-in only as the floor and the day allow: it takes 20: 120 crystal (floor 100) yes, 119 no; crystalPerDay 20 yes, 19 no', async () => {
  const tithe = [quest('tithe', { crystal: 20, log: 1 })];
  const rich = desk({ over: { items: { crystal: 100000, log: 40 }, quests: tithe }, config: { quests: 'auto' } });
  await live(rich, async () => { await exactly(rich, delivers, 0, 'deliveries by auto', { more: 8 }); });
  for (const [crystal, spend, ok] of [[120, {}, true], [119, {}, false], [1000, { crystalPerDay: 20 }, true], [1000, { crystalPerDay: 19 }, false], [20, { crystalFloor: 0 }, true]]) {
    const dir = desk({ over: { items: { crystal, log: 40 }, quests: tithe }, config: { spend } });
    await live(dir, async () => {
      const r = await resultIs(dir, fileRequest(dir, HAND_IN), 'done', { kind: 'hand-in' });
      assert(show(r.handedIn) === (ok ? '["tithe"]' : '[]') && delivers(dir).length === (ok ? 1 : 0) && (bag(dir).crystal || 0) === crystal - (ok ? 20 : 0), `${crystal} crystal, spend ${show(spend)}: ${show(r)}; ${bag(dir).crystal} crystal left`);
      if (!ok) assert(/tithe/.test(r.why), `why does not name the quest: ${show(r.why)}`);
    });
  }
});

// ---------- DRV-34 and DRV-40: how a delivery ended ----------
t(['DRV-34'], 'a quest the City refused is named in why and not in handedIn, the other one goes; nothing to hand in: done, handedIn empty', async () => {
  const dir = desk({ rules: { steps: [{ id: 'no', cmd: 'deliver-quest', stdout: { submitted: true, outcome: { status: 'failed', reason: 'not_at_place' } } }] } });
  await live(dir, async () => {
    const r = await resultIs(dir, fileRequest(dir, HAND_IN), 'done', { kind: 'hand-in' });
    const l = delivers(dir);
    assert(l.length === 2 && show(r.handedIn) === show([l[1].quest]) && r.why.includes(l[0].quest), `sent ${said(l)}, the first was refused: ${show(r)}`);
  });
  const empty = desk({ over: { quests: [] } });
  await live(empty, async () => { const { res } = await ask(empty, 'quests hand-in', 'hand-in'); assert(show(res.handedIn) === '[]' && delivers(empty).length === 0, show(res)); });
});
t(['DRV-34', 'DRV-40'], 'a delivery answered 502 that happens 3 reads later: sent once, by hand-in and by auto; handedIn has it only if progression shows it as completed, and then the bag agrees', async () => {
  for (const config of [{}, { quests: 'auto' }]) {
    const dir = desk({ over: { items: { crystal: 9, log: 40 }, quests: [quest('wood_gift', { log: 3 })], lateOn: { 'deliver-quest': { times: 1, reads: 3, answer: '502' } } }, config });
    await live(dir, async () => {
      if (!config.quests) {
        const r = await resultIs(dir, fileRequest(dir, HAND_IN), 'done', { kind: 'hand-in' });
        assert(r.handedIn.includes('wood_gift') || /wood_gift/.test(r.why), `it is neither in handedIn nor named in why: ${show(r)}`);
      }
      await waitFor(() => bag(dir).medal === 1, 40000, 'the late delivery');
      await exactly(dir, delivers, 1, `deliveries with ${show(config)}`);
      assert(bag(dir).log === 37, `the bag ${show(bag(dir))}`);
    }, { env: { CITY_STARTER_WAY_SECONDS: '60' } });
  }
});
t(['DRV-34', 'DRV-40', 'DRV-32'], 'a delivery that is lost for good (pending, and progression never shows it): named in why, not in handedIn; a second hand-in does not send it in the 12 s of CITY_STARTER_WAY_SECONDS, not after a restart either; its 20 crystal stay on the day\'s count', async () => {
  const dir = desk({ over: { items: { crystal: 1000, log: 40 }, quests: [quest('tithe', { crystal: 20 })] }, config: { spend: { crystalPerDay: 39 } }, rules: { steps: [{ id: 'lost', cmd: 'deliver-quest', stdout: PENDING }] } });
  const env = { CITY_STARTER_WAY_SECONDS: '12' };
  await live(dir, async () => {
    const id = fileRequest(dir, HAND_IN);
    await waitFor(() => delivers(dir).length === 1, 40000, 'the delivery');
    const r = await resultIs(dir, id, 'done', { kind: 'hand-in', timeoutMs: 150000 });
    assert(show(r.handedIn) === '[]' && /tithe/.test(r.why), show(r));
  }, { env });
  await live(dir, async () => {
    const r = await resultIs(dir, fileRequest(dir, HAND_IN), 'done', { kind: 'hand-in', timeoutMs: 150000 });
    await sleep(Math.max(0, delivers(dir)[0].t + 14000 - Date.now()));
    const s = await resultIs(dir, fileRequest(dir, HAND_IN), 'done', { kind: 'hand-in', timeoutMs: 150000 });
    assert(delivers(dir).length === 1 && show([r.handedIn, s.handedIn]) === '[[],[]]', `20 of 39 crystal are counted and the quest takes 20: sent ${said(delivers(dir))}; ${show([r, s])}`);
  }, { env });
});
t(['DRV-34', 'DRV-28'], 'back, and a hold, while the first of two quests is at the City: the round stops before the next one (cancelled, interrupted), which is not sent after the hold either', async () => {
  for (const [what, state] of [[BACK, 'cancelled'], [HOLD, 'interrupted']]) {
    const dir = desk();
    await live(dir, async () => {
      const r = await resultIs(dir, fileRequest(dir, HAND_IN), state, { started: true, kind: 'hand-in' });
      assert(trapped(dir), 'setup: no delivery reached the City');
      // `interrupted` can be written before the agent is handed back: wait for RELEASED, or the hold is gone before the driver acted on it.
      if (what === HOLD) { await letGo(dir, 'race'); const n = connects(dir).length; dropHold(dir, 'race'); await waitFor(() => connects(dir).length > n, 40000, 'the agent taken again'); }
      const [d] = await exactly(dir, delivers, 1, `deliveries after ${state}`);
      assert((r.handedIn || []).every((q) => q === d.quest), `${show(r)}; sent ${d.raw}`);
    }, { env: trap(dir, 'deliver-quest', { write: what(dir) }) });
  }
});
