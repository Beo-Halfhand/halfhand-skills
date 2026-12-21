// Held-out tests: DRV-44 (one meal never costs more than spend.mealMax, 200 when
// nobody set it; `spend meal <n>` sets it). City-driver 0.6.0, round 4.
// covers: DRV-44@09ba36
//
// Written from DRV-44, with DRV-26 (what a setting command does), DRV-32 and
// DRV-39 (the meal and its limits), the README's `spend meal 200` row,
// references/strict-mode.md ("A meal has a highest price") and tell-your-ai.md
// ("Never pay more than 100 for food."), and references/fake-city.md (`foods`,
// outlets). No script source was read.
//
// Every shop here is an outlet, so what it sells is food (DRV-39), and `foods`
// gives each item its hungerRestore: the feast is the most food for each crystal
// (40 at 250, 50 at 200), bread next (10 at 150), noodles last (8 at 3). So
// without a highest price the feast would always be the meal: when it is not
// bought, the price is why. What was paid is read from the trades that reached
// the fake City, never from `.spend.json`.
import fs from 'node:fs';
import path from 'node:path';
import { assert, brief, run, callsOf, READS } from './lib.mjs';
import { show, short, worldOf, ticks, gathered, does, type, sentIn, lastLine } from './request-helpers.mjs';
import { folder, live, buys, said, exactly, shop, CART, STARVE, HUNGRY, statusSays } from './spend-helpers.mjs';

export const tests = [];
const t = (ids, name, fn) => tests.push({ ids, name, fn });

const FOODS = { noodles: 24, bread: 1500, feast: 10000 };
const feast = (price, n = 1) => shop('Feast Hall', 'feast', price, n, 'outlet');
const BAKERY = shop('Bakery', 'bread', 150, 1, 'outlet');
// A hungry agent with 1000 crystal and no food. `starve`: hungry again at every tick; otherwise hungry once (it eats, then it is not).
const hungry = ({ merchants, spend = null, starve = false, crystal = 1000 } = {}) => folder({
  over: { items: { crystal }, hunger: HUNGRY, merchants, foods: FOODS },
  config: spend ? { spend } : {},
  rules: starve ? { steps: [STARVE] } : {},
});
const cfgOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'driver.json'), 'utf8'));
const backups = (dir) => { try { return fs.readdirSync(path.join(dir, 'backups')).filter((n) => n.startsWith('driver.json')); } catch { return []; } };
const none = async (dir, what, n = 8) => { await ticks(dir, n); assert(buys(dir).length === 0, `${what}: it bought ${said(buys(dir))}`); };
// status says why (a meal costs more than the highest price, which it names) and what to type (a `spend` command:
// DRV-44 does not say which; `spend` shows the limits, `spend meal <n>` changes this one).
const saysWhy = (s, cap, what) => assert(s.split(/\r?\n/).some((l) => /meal|food/i.test(l) && /highest price|more than|costs more/i.test(l) && new RegExp(`\\b${cap}\\b`).test(l)) && /driver\.mjs spend|spend meal/.test(s), `${what}: status does not say that every meal costs more than the highest price (${cap}) and what to type (a spend command): ${short(s, 1500)}`);

// ---------- which meal, under the highest price ----------
t(['DRV-44', 'DRV-39'], 'with no setting a meal costs at most 200: of a feast for 250, bread for 150 and noodles for 3 it takes the bread (the best under 200, not the cheapest); a feast for 200 is taken, one for 201 not; with only the feast for 250 and the noodles: the noodles; mealMax 250 takes the feast for 250, mealMax 149 not the bread', async () => {
  for (const [merchants, spend, want] of [
    [[feast(250), BAKERY, CART], null, 'Bakery'],
    [[feast(200), BAKERY, CART], null, 'Feast Hall'],
    [[feast(201), BAKERY, CART], null, 'Bakery'],
    [[feast(250), CART], null, 'Noodle Cart'],
    [[feast(250), BAKERY, CART], { mealMax: 250 }, 'Feast Hall'],
    [[BAKERY, CART], { mealMax: 149 }, 'Noodle Cart'],
  ]) {
    const what = `${merchants.map((m) => `${m.offer.paysItemId} for ${m.offer.acceptsQuantity}`).join(', ')}, spend ${show(spend)}`;
    const dir = hungry({ merchants, spend });
    await live(dir, async () => {
      const [b] = await exactly(dir, buys, 1, `meals (${what})`);
      assert(b.to === want, `${what}: it bought ${b.raw}, want one from ${want}`);
    });
  }
});
t(['DRV-44'], 'every offer costs more than 200 (a feast for 250, a stew for 300) and the agent has 1000 crystal: no food is bought, the agent works on without it, and status says why and what to type', async () => {
  const dir = hungry({ merchants: [feast(250), shop('Big Grill', 'stew', 300, 1, 'outlet')], starve: true });
  await live(dir, async (p, t0) => {
    await none(dir, 'every meal over 200');
    await gathered(dir, 'pine_logs', t0);
    saysWhy(await statusSays(dir), 200, 'every meal over 200');
    assert(worldOf(dir).items.crystal === 1000, `crystal is ${worldOf(dir).items.crystal}, want 1000`);
  });
});
t(['DRV-44', 'DRV-26'], '"spend meal 250" typed while the driver runs, with only a feast for 250 for sale: before it nothing is bought, after it the running driver buys the feast, once; spend.mealMax is 250 and the other spend settings stay', async () => {
  const dir = hungry({ merchants: [feast(250)], spend: { crystalFloor: 7, foodPerDay: 8 } });
  await live(dir, async () => {
    await none(dir, 'before "spend meal 250"', 4);
    await does(dir, 'spend meal 250');
    const s = cfgOf(dir).spend;
    assert(s?.mealMax === 250 && s.crystalFloor === 7 && s.foodPerDay === 8, `after "spend meal 250" spend is ${show(s)}`);
    const [b] = await exactly(dir, buys, 1, 'meals after "spend meal 250"');
    assert(b.to === 'Feast Hall' && worldOf(dir).items.crystal === 750, `it bought ${b.raw}, crystal now ${worldOf(dir).items.crystal}; want the feast for 250 and 750 left`);
  });
});
t(['DRV-44', 'DRV-39'], 'an offer of 2 pieces counts its whole price: two feasts for 260 (130 each) are not bought with no setting (noodles are), they are with mealMax 260; two for 200 are bought with no setting', async () => {
  for (const [price, spend, want] of [[260, null, 'Noodle Cart'], [260, { mealMax: 260 }, 'Feast Hall'], [200, null, 'Feast Hall']]) {
    const dir = hungry({ merchants: [feast(price, 2), CART], spend });
    await live(dir, async () => {
      const [b] = await exactly(dir, buys, 1, `meals with two feasts for ${price} and spend ${show(spend)}`);
      assert(b.to === want, `two feasts for ${price}, spend ${show(spend)}: it bought ${b.raw}, want one from ${want}`);
    });
  }
});
t(['DRV-44'], 'mealMax 0: no food is bought with crystal, not even noodles for 3 (and with 1000 crystal); the agent works on, and status says why and what to type', async () => {
  const dir = hungry({ merchants: [CART, BAKERY], spend: { mealMax: 0 }, starve: true });
  await live(dir, async (p, t0) => {
    await none(dir, 'mealMax 0');
    await gathered(dir, 'pine_logs', t0);
    saysWhy(await statusSays(dir), 0, 'mealMax 0');
  });
});

// ---------- the command ----------
// One verdict line, the last one; exit 0 with done:, 1 with not done: (which says why and what to type); the command connects to nothing.
function ending(r, want) {
  const last = lastLine(r);
  const n = r.out.split(/\r?\n/).filter((l) => /^(not )?done:/.test(l.trim())).length;
  const bad = [];
  if (!last.startsWith(`${want}:`)) bad.push(`the last line is ${short(last)}, want it to start with "${want}:"`);
  if (n !== 1) bad.push(`${n} lines start with done: or not done:, want 1`);
  if (r.code !== (want === 'done' ? 0 : 1)) bad.push(`exit ${r.code}${r.signal ? ` (${r.signal})` : ''}, want ${want === 'done' ? 0 : 1}`);
  if (want === 'not done' && !(last.length > 'not done:'.length + 10 && /spend meal|driver\.mjs|\b(type|try|use|give)\b/i.test(last.slice(9)))) bad.push(`it does not say why and what to type: ${short(last)}`);
  const sent = sentIn(r.calls);
  if (sent.length) bad.push(`the command sent ${brief(sent)}`);
  return bad.length ? `"${r.cmd}": ${bad.join('; ')}. Screen: ${short(r.out)}` : '';
}
t(['DRV-44', 'DRV-26'], 'spend meal 0, 1000000000 and 200 each save spend.mealMax and leave the other spend settings; the old file is in backups/; the driver starts with each', async () => {
  const dir = folder({ config: { spend: { crystalFloor: 7, foodPerDay: 8, crystalPerDay: 9 } } });
  for (const n of [0, 1000000000, 200]) {
    const before = fs.readFileSync(path.join(dir, 'driver.json'), 'utf8'); const had = backups(dir);
    const r = await type(dir, `spend meal ${n}`);
    const p = ending(r, 'done'); assert(!p, p);
    const s = cfgOf(dir).spend;
    assert(s?.mealMax === n && s.crystalFloor === 7 && s.foodPerDay === 8 && s.crystalPerDay === 9, `after "spend meal ${n}" spend is ${show(s)}`);
    const fresh = backups(dir).filter((b) => !had.includes(b));
    assert(fresh.length === 1 && fs.readFileSync(path.join(dir, 'backups', fresh[0]), 'utf8') === before, `"spend meal ${n}": ${fresh.length} new backups, want 1 holding the old file`);
    await live(dir, async () => {});
  }
  const again = await type(dir, 'spend meal 200');
  const p = ending(again, 'done'); assert(!p, p);
  assert(backups(dir).length === 3, `"spend meal 200" when the file already says 200 wrote a backup (${backups(dir).length}, want 3)`);
});
t(['DRV-44', 'DRV-26'], 'bad values are refused with not done: (exit 1, says why and what to type): -1, 1000000001, 1.5, a word, off, Infinity, nothing; driver.json byte for byte, no backup, nothing sent', async () => {
  const dir = folder({ config: { spend: { mealMax: 120 } } });
  const before = fs.readFileSync(path.join(dir, 'driver.json'), 'utf8');
  const bad = [];
  for (const line of ['spend meal -1', 'spend meal 1000000001', 'spend meal 1.5', 'spend meal lots', 'spend meal off', 'spend meal Infinity', 'spend meal']) {
    const r = await type(dir, line);
    const p = ending(r, 'not done'); if (p) bad.push(p);
    if (fs.readFileSync(path.join(dir, 'driver.json'), 'utf8') !== before) { bad.push(`"${line}" changed driver.json`); break; }
    if (backups(dir).length) { bad.push(`"${line}" made a backup`); break; }
  }
  assert(bad.length === 0, bad.join('\n       '));
});
t(['DRV-44', 'DRV-10'], 'a bad spend.mealMax in driver.json is refused at start with exit 2 before anything connects, naming the setting: "200", -1, 1000000001, 1.5', async () => {
  const bad = [];
  for (const mealMax of ['200', -1, 1000000001, 1.5]) {
    const dir = folder({ config: { spend: { mealMax } } });
    const r = await run(dir, ['--config', 'driver.json', '--once'], { test: false, timeoutMs: 30000 });
    if (r.code !== 2 || !/spend|mealMax/.test(r.out)) bad.push(`mealMax ${show(mealMax)}: exit ${r.code}, ${short(r.out, 200)}`);
    const sent = callsOf(dir).filter((c) => !READS.includes(c.cmd));
    if (sent.length) bad.push(`mealMax ${show(mealMax)}: sent ${brief(sent)}`);
  }
  assert(bad.length === 0, bad.join('; '));
});

// ---------- a setting: it holds across a restart ----------
t(['DRV-44'], 'it is a setting: "spend meal 120" typed with no driver running, then a start: of bread for 150 and noodles it buys the noodles; stopped, "spend meal 150", started hungry again: the bread; stopped and started once more: the bread again', async () => {
  const dir = hungry({ merchants: [BAKERY, CART] });
  await does(dir, 'spend meal 120');
  const hungryAgain = () => { const w = worldOf(dir); w.hunger = { ...HUNGRY }; delete w.items.noodles; delete w.items.bread; fs.writeFileSync(path.join(dir, 'world.json'), JSON.stringify(w)); };
  await live(dir, async () => { const [b] = await exactly(dir, buys, 1, 'meals at mealMax 120'); assert(b.to === 'Noodle Cart', `mealMax 120: it bought ${b.raw}, want the noodles`); });
  await does(dir, 'spend meal 150');
  for (const run of ['second', 'third']) {
    hungryAgain();
    const n = buys(dir).length;
    await live(dir, async () => { const l = await exactly(dir, buys, n + 1, `meals by the end of the ${run} run`); assert(l.at(-1).to === 'Bakery', `${run} run, mealMax 150: it bought ${l.at(-1).raw}, want the bread`); });
  }
});
