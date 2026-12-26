// stocker: keeps a few of one item in the bag, and buys them when the price is right. The example piece: copy it to make your own.
// It looks at the bag and the shops about once a minute, remembers the lowest price of each hour, and asks for a turn only when the bag
// is short and the best price now is close to the lowest price of the last 24 hours. One turn = one purchase.
export const piece = {
  standard: 'agent-piece/0', name: 'stocker', version: '0.1.0', ships: 'off',
  does: 'keeps a few of one item in the bag, and buys them from a City shop when the price is close to the lowest it saw in a day',
  needs: ['inventory', 'merchants', 'trade'], canUse: [],
  may: ['trade'], gives: [], spends: ['crystal'],
  risks: ['the agent walks to the shop, so it does not work in that time', 'in its first hours it knows few prices, so it may pay a high one'],
  settings: {
    item: { default: 'aegis_reagent_salve', about: 'the item it keeps in the bag, by the City\'s own id' },
    carry: { default: 3, min: 1, max: 20, about: 'how many it wants in the bag' },
    patience: { default: 20, min: 0, max: 100, about: 'it pays at most this many percent above the lowest price it saw in the last 24 hours' },
  },
};
const HOUR = 3_600_000, MINUTE = 60_000;
export function checkSettings(s) {
  if (!Number.isInteger(s.carry)) return '"carry" must be a whole number';
  return /^[a-z0-9_]+$/.test(s.item) && s.item !== 'crystal' ? null : '"item" must be the id of an item, like aegis_reagent_salve';
}
/** The shops that sell the item for crystal, the cheapest for one item first: [{ shop, batch, gives, each }]. */
export function offersFor(item, merchants) {
  return merchants.map((m) => ({ shop: m.trade?.merchantName ?? m.name, takes: m.trade?.itemId ?? m.offer?.acceptsItemId, batch: Number(m.trade?.quantity ?? m.offer?.acceptsQuantity), gives: Number(m.offer?.paysQuantity), item: m.offer?.paysItemId }))
    .filter((o) => o.item === item && o.takes === 'crystal' && Number.isInteger(o.batch) && o.batch > 0 && Number.isInteger(o.gives) && o.gives > 0)
    .map((o) => ({ shop: o.shop, batch: o.batch, gives: o.gives, each: o.batch / o.gives })).sort((a, b) => a.each - b.each);
}
/** The lowest price of each hour, for the last 24 hours, with this one in it. */
export function noteDown(lows, each, now) {
  const hour = Math.floor(now / HOUR), kept = (Array.isArray(lows) ? lows : []).filter(([h]) => h > hour - 24 && h <= hour), last = kept.find(([h]) => h === hour);
  return [...kept.filter(([h]) => h !== hour), [hour, last ? Math.min(last[1], each) : each]];
}
/** What to buy now: { offer, batches, short } or { why }. The one place that decides; the look and the turn both ask it. */
export function plan({ have, offers, lows, settings, crystal }) {
  const short = settings.carry - have, offer = offers[0]; if (short <= 0) return { why: `the bag has ${have}` };
  if (!offer) return { why: `no shop sells ${settings.item} now` };
  const low = Math.min(...lows.map(([, p]) => p)), most = low * (1 + settings.patience / 100);
  if (offer.each > most) return { why: `the price is ${offer.each}, and it waits for ${Math.floor(most * 100) / 100} or less`, short };
  if (offer.gives > short && have > 0) return { why: `the shop sells ${offer.gives} at a time, more than it is short`, short };
  const batches = Math.min(Math.max(1, Math.floor(short / offer.gives)), Math.floor(crystal / offer.batch));
  return batches > 0 ? { offer, batches, short, low } : { why: `one costs ${offer.batch}, and it may spend ${crystal} crystal now`, short };
}
/** Read the bag and the shops, and write the price down. null: a read failed, so do nothing. */
async function look(io) {
  const bag = await io.read('inventory'), shops = await io.read('merchants'), items = bag.data?.items ?? bag.data?.inventory;
  if (!bag.ok || !shops.ok || !items || !Array.isArray(shops.data?.merchants)) return null;
  const { settings } = io, offers = offersFor(settings.item, shops.data.merchants), before = io.memory.item === settings.item ? io.memory : { item: settings.item };
  const lows = offers.length ? noteDown(before.lows, offers[0].each, io.now()) : before.lows ?? [];
  if (JSON.stringify(lows) !== JSON.stringify(before.lows)) await io.remember({ ...before, lows });
  // on watch it plans as if it had the crystal in the bag: the driver then says in the log whether a limit would have stopped it
  const crystal = io.watch ? items.crystal ?? 0 : Math.min(items.crystal ?? 0, (await io.left()).crystal);
  return { have: items[settings.item] ?? 0, offers, lows, settings, crystal };
}
export async function wantsTurn(eyes) {
  const seen = await look(eyes); if (!seen || eyes.now() < (eyes.memory.restUntil ?? 0)) return null;
  const p = plan(seen); return p.offer ? { v: 1, may: ['trade'], seconds: 120, why: `short of ${p.short} ${seen.settings.item}, and the price is ${p.offer.each}`, goodUntil: eyes.now() + 5 * MINUTE } : null;
}
export async function takeTurn(turn) {
  const seen = await look(turn); if (!seen) return { v: 1, done: false, why: 'the bag or the shops could not be read' };   // read again: the look may be minutes old
  const p = plan(seen); if (!p.offer) return { v: 1, done: true, why: `bought nothing: ${p.why}` };
  const pay = p.batches * p.offer.batch, r = await turn.do('trade', p.offer.shop, 'crystal', pay);
  // it may have worked after all: 10 minutes of rest, and then the bag says it. After a "no" the same rest, so it never asks again and again
  await turn.remember({ ...turn.memory, restUntil: turn.now() + (r.status === 'confirmed' ? MINUTE : 10 * MINUTE) });
  const what = `${p.batches * p.offer.gives} for ${pay} (${p.offer.each} each, the lowest of the day was ${p.low}); the bag had ${seen.have}`;
  return { v: 1, done: r.status === 'confirmed', why: { confirmed: `bought ${what}`, watch: `would buy ${what}`, refused: `not bought: ${r.reason}`, failed: `the City said no: ${r.reason}` }[r.status] ?? `not known if it bought ${what}` };
}
