// shapes.mjs: the written shapes the parts of standing-orders hand each other, and the checks on them.
// Plain data only. Nothing here reads a file, the clock or the network.

export const MONEY = 'crystal';
export const STEPS = ['off', 'watch', 'live'];
export const lowest = (...steps) => STEPS[Math.min(...steps.map((s) => Math.max(0, STEPS.indexOf(s))))];

const AGENT = /^user-agent-[a-z0-9-]{4,64}$/, ITEM = /^[a-z0-9_]{1,64}$/, OFFER = /^[A-Za-z0-9-]{8,64}$/, FINDER = /^[a-z][a-z0-9-]{0,31}$/;
export const isAgent = (x) => typeof x === 'string' && AGENT.test(x);
export const isItem = (x) => typeof x === 'string' && ITEM.test(x);
export const isOfferId = (x) => typeof x === 'string' && OFFER.test(x);
export const isFinder = (x) => typeof x === 'string' && FINDER.test(x);
export const MOST = 1_000_000_000;   // no amount above this is believed
export const whole = (x, min = 1) => Number.isSafeInteger(x) && x >= min && x <= MOST;
export const isMap = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

/** What is left of `n` crystal for whoever receives it. The City keeps 3 % and rounds what lands down: 50 -> 48. */
export const afterFee = (n) => Math.floor((n * 97) / 100);

/** Item ids in words. Only ever called on something that passed isItem. */
export const itemWords = (id) => (isItem(id) ? id.replace(/_/g, ' ') : 'something with a bad name');
export const num = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');

/** Words that came from outside, made safe for one log line. Used for the City's reason codes only, never for chat. */
export const cityCode = (s) => (typeof s === 'string' && /^[A-Za-z0-9_ .-]{1,60}$/.test(s) ? s : 'a reason I can\'t read');

/** One row of the City's offer list -> an Offer for this agent, or null when it isn't one it could take. */
export function offerFromCity(raw, { agent, by, how }) {
  if (!isMap(raw) || !isOfferId(raw.offerId) || !isAgent(raw.makerAgentId) || raw.makerAgentId === agent) return null;
  const to = raw.takerAgentId === agent ? 'me' : raw.takerAgentId == null ? 'public' : null;
  if (!to) return null;
  const o = {
    v: 1, offerId: raw.offerId, maker: raw.makerAgentId, to,
    get: { item: raw.giveItemId, qty: raw.takerReceives },
    give: { item: raw.wantItemId, qty: raw.wantQuantity },
    gross: { item: raw.giveItemId, qty: raw.giveQuantity },
    makerGets: raw.makerReceives,
    fits: typeof raw.takerCanReceive === 'boolean' ? raw.takerCanReceive : null,
    madeAt: raw.createdAtMs, endsAt: raw.expiresAtMs,
    found: [{ by, how }],
  };
  return offerProblem(o) ? null : o;
}

/** null = a well-formed Offer, else what is wrong with it. A finder's offer that fails this is dropped and counted. */
export function offerProblem(o) {
  if (!isMap(o) || o.v !== 1) return 'it is not an offer of version 1';
  if (!isOfferId(o.offerId)) return 'offerId';
  if (!isAgent(o.maker)) return 'maker';
  if (o.to !== 'me' && o.to !== 'public') return 'to';
  for (const k of ['get', 'give', 'gross']) if (!isMap(o[k]) || !isItem(o[k].item) || !whole(o[k].qty, k === 'get' ? 0 : 1)) return k;
  if (o.gross.item !== o.get.item) return 'gross';
  if (!whole(o.makerGets, 0)) return 'makerGets';
  if (o.fits !== true && o.fits !== false && o.fits !== null) return 'fits';
  if (!Number.isSafeInteger(o.madeAt) || !Number.isSafeInteger(o.endsAt)) return 'madeAt or endsAt';
  if (!Array.isArray(o.found) || !o.found.length || !o.found.every((f) => isMap(f) && isFinder(f.by) && typeof f.how === 'string')) return 'found';
  return null;
}

/** The same offer, apart from who found it. */
export const sameOffer = (a, b) => {
  const key = (o) => JSON.stringify([o.offerId, o.maker, o.to, o.get.item, o.get.qty, o.give.item, o.give.qty, o.gross.qty, o.makerGets, o.endsAt]);
  return key(a) === key(b);
};

/** 'buy' (crystal goes out), 'sell' (crystal comes in) or null (goods for goods). */
export const sideOf = (o) => (o.give.item === MONEY && o.get.item !== MONEY ? 'buy' : o.get.item === MONEY && o.give.item !== MONEY ? 'sell' : null);

/** One offer from two finders is one offer with two entries in `found`. Two that differ under one id: both are dropped. */
export function mergeOffers(lists) {
  const by = new Map(), odd = new Set();
  for (const o of lists.flat()) {
    const was = by.get(o.offerId);
    if (!was) by.set(o.offerId, { ...o, found: [...o.found] });
    else if (!sameOffer(was, o)) odd.add(o.offerId);
    else for (const f of o.found) if (!was.found.some((x) => x.by === f.by)) was.found.push(f);
  }
  for (const id of odd) by.delete(id);
  return { offers: [...by.values()], odd: odd.size };
}

/** A bag as the City sends it -> Holds, or null when it can't be trusted. No entry = 0. */
export function holdsFrom(items, at) {
  if (!isMap(items) || !whole(items[MONEY] ?? 0, 0)) return null;
  const out = {};
  for (const [k, n] of Object.entries(items)) { if (!isItem(k)) continue; if (!Number.isSafeInteger(n) || n < 0) return null; out[k] = n; }
  if (out[MONEY] === undefined) out[MONEY] = 0;
  return { v: 1, at, items: out };
}
export const held = (holds, item) => (Object.hasOwn(holds.items, item) ? holds.items[item] : 0);

/** A request for a turn (finder -> driver). null = well formed. */
export function turnAskProblem(a) {
  if (!isMap(a) || a.v !== 1) return 'v';
  if (typeof a.by !== 'string' || !a.by) return 'by';
  if (!Array.isArray(a.may) || !a.may.length || !a.may.every((x) => x === 'move' || x === 'talk')) return 'may';
  if (!whole(a.seconds) || a.seconds > 3600) return 'seconds';
  if (typeof a.why !== 'string' || !a.why || a.why.length > 200) return 'why';
  if (!Number.isSafeInteger(a.goodUntil)) return 'goodUntil';
  return null;
}
