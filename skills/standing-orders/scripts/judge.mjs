// judge.mjs: rules + one offer + what the agent holds + what was spent -> yes or no, and one line why.
// Plain code and nothing else: no file, no clock, no network, no model. It works alone:
//
//   import { judge } from './judge.mjs';
//   judge({ rules, offer, holds, spent, now })   ->   { v: 1, yes, code, why, under }
//
// `why` is made from the owner's own words and checked numbers only. It never holds text from an offer or a chat, and never
// the owner's price limit (a log gets read by more than the owner).
import { MONEY, afterFee, held, isMap, itemWords, num, offerProblem, sideOf } from './shapes.mjs';

export const LAST_MINUTE_MS = 60_000;   // an offer with less time left than this is too late
const DAY = 86_400_000;
export const NOTHING_SPENT = Object.freeze({ day: { trades: 0, buys: 0, crystal: 0, units: {}, paid: {}, under: {} }, week: { crystal: 0, units: {} }, tried: [] });

/** Prices may have up to three decimals; amounts are whole. Compared as whole thousandths, so nothing is rounded. */
const milli = (p) => BigInt(Math.round(p * 1000));
const dearer = (crystal, qty, each) => BigInt(crystal) * 1000n > milli(each) * BigInt(qty);
const cheaper = (crystal, qty, each) => BigInt(crystal) * 1000n < milli(each) * BigInt(qty);

/** What a caller may say, and which of two values is the stricter one. */
export const STRICTER = { highestPriceEach: Math.min, lowestPriceEach: Math.max, holdAtMost: Math.min, alwaysKeep: Math.max, mostPerTrade: Math.min, mostPerDay: Math.min, mostPerWeek: Math.min, neverUnder: Math.max };

/** "2026-12-31" in the owner's time zone. */
export const dayOf = (timeZone, at) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at));

/** How much of the day's crystal one item may take, in percent: its own number, else the one for every item, else all of it. */
export const shareOf = (rules, row) => row.shareOfDay ?? rules.crystal.shareOfDay ?? 100;

export function judge({ rules, offer, holds, spent = NOTHING_SPENT, now, cityLeft = null, tighten = null }) {
  const no = (code, why) => ({ v: 1, yes: false, code, why, under: null });
  if (offerProblem(offer)) return no('shape', 'the offer is badly formed');
  const side = sideOf(offer);
  if (!side) return no('no-crystal', 'it is goods for goods, and I only trade for crystal');
  const thing = side === 'buy' ? offer.get : offer.give, crystal = side === 'buy' ? offer.give.qty : offer.get.qty, name = itemWords(thing.item);
  let row = rules[side].find((r) => r.item === thing.item);
  if (!row) return no('item', 'it is not in my rules');
  if (rules.lastDay && dayOf(rules.timeZone, now) > rules.lastDay) return no('over', 'my rules have ended');
  if (offer.endsAt <= now + LAST_MINUTE_MS) return no('late', 'the offer has ended or is about to');
  // The fee: whoever gets crystal gets 3 % less, rounded down. The City's own figures must say the same.
  const fair = side === 'buy' ? offer.get.qty === offer.gross.qty && offer.makerGets === afterFee(crystal)
    : crystal === afterFee(offer.gross.qty) && offer.makerGets === offer.give.qty;
  if (!fair) return no('fee', 'the City\'s own figures don\'t fit its 3 % fee');

  // A caller may make a rule stricter, never looser.
  let floor = rules.crystal.neverUnder;
  if (typeof tighten === 'function') {
    const odd = no('tighten', 'the program that calls me gave a limit I can\'t read');
    let t; try { t = tighten(structuredClone(offer), holds ? structuredClone(holds) : null); } catch { return no('tighten', 'the program that calls me could not say its own limit'); }
    if (typeof t?.then === 'function') { t.then(() => {}, () => {}); return odd; }   // an answer that comes later is no answer
    if (t != null) {
      if (!isMap(t) || Object.keys(t).some((k) => k !== 'no' && !STRICTER[k])) return odd;   // a word that isn't known is never skipped over
      if (t.no) return no('tighten', typeof t.no === 'string' ? t.no.slice(0, 120) : 'the program that calls me said no');
      row = { ...row };
      for (const [k, v0] of Object.entries(t)) {
        if (k === 'no') continue; if (typeof v0 !== 'number' || !Number.isFinite(v0) || v0 < 0) return odd;
        const v = k === 'highestPriceEach' ? Math.floor(v0 * 1000 + 1e-6) / 1000 : k === 'lowestPriceEach' ? Math.ceil(v0 * 1000 - 1e-6) / 1000 : v0;
        if (k === 'neverUnder') floor = Math.max(floor, v); else row[k] = row[k] === undefined ? v : STRICTER[k](row[k], v);
      }
    }
  }

  const sum = `${num(crystal)} crystal${side === 'sell' ? ' after the fee' : ''} for ${num(thing.qty)}`;
  if (side === 'buy' && dearer(crystal, thing.qty, row.highestPriceEach)) return no('price', `too dear: ${sum}`);
  if (side === 'sell' && cheaper(crystal, thing.qty, row.lowestPriceEach)) return no('price', `too cheap: ${sum}`);
  if (row.mostPerTrade !== undefined && thing.qty > row.mostPerTrade) return no('too-many', `${num(thing.qty)} is more than I ${side} at once (${num(row.mostPerTrade)}), and an offer is taken whole or not at all`);
  if (offer.fits === false) return no('full', 'the City says my bag can\'t take it');
  if (spent?.tried?.includes(offer.offerId)) return no('tried', 'I already tried this one, and I never try twice');

  // Somebody no finder may trade with: said before any limit, because raising a limit would not help.
  const known = new Set((rules.tradeWith ?? []).map((m) => m.id)), stranger = 'I don\'t know this agent: it is not on my list';
  if (offer.found.every((f) => rules.finders?.[f.by]?.who === 'my list') && !known.has(offer.maker)) return no('who', stranger);

  if (!spent) return no('record', 'I can\'t read my own record, so I don\'t know what was spent');
  if ((spent.day.refused ?? 0) >= 5) return no('refusals', '5 of my tries today came to nothing, so no more today');
  if (side === 'buy' && spent.day.cityNo) return no('city-said-no', 'the City turned down a buy today and it may be your weekly crystal limit, so no more buying today. Look in the agent room: Weekly crystal limit');
  const units = (w) => w.units?.[`${side}:${thing.item}`] ?? 0;
  if (units(spent.day) + thing.qty > row.mostPerDay) return no('day-units', `it would go over the ${num(row.mostPerDay)} ${name} I ${side} in a day (${num(units(spent.day))} so far today)`);
  if (row.mostPerWeek !== undefined && units(spent.week) + thing.qty > row.mostPerWeek) return no('week-units', `it would go over the ${num(row.mostPerWeek)} ${name} I ${side} in a week`);
  if (side === 'buy') {
    if (spent.day.crystal + crystal > rules.crystal.mostPerDay) return no('day-crystal', `it would go over what I may spend in a day (${num(spent.day.crystal)} of ${num(rules.crystal.mostPerDay)} is used)`);
    const share = shareOf(rules, row);   // one item can't use up the day, so there is something left for the others
    if (share < 100) {
      const paid = spent.day.paid?.[thing.item] ?? (spent.day.paid ? 0 : NaN), top = Math.floor((rules.crystal.mostPerDay * share) / 100);
      if (!(paid + crystal <= top)) return no('day-share', Number.isNaN(paid) ? 'I can\'t read what this item took of the day' : `it would go over ${name}'s share of the day (${num(paid)} of ${num(top)} crystal is used)`);
    }
    if (spent.week.crystal + crystal > rules.crystal.mostPerWeek) return no('week-crystal', `it would go over what I may spend in 7 days (${num(spent.week.crystal)} of ${num(rules.crystal.mostPerWeek)} is used)`);
    if (cityLeft !== null && crystal > cityLeft) return no('city-limit', `the City itself lets me pay out only ${num(cityLeft)} more crystal this week. You can change that in the agent room: Weekly crystal limit`);
  }

  // Who found it, and the limits the owner gave that finder. One finder that says yes is enough.
  let under = null, first = null;
  for (const f of offer.found) {
    const L = rules.finders?.[f.by], used = spent.day.under?.[f.by] ?? { trades: 0, crystal: 0 };
    const say = !L ? ['finder', `the finder "${f.by}" is not in my rules`]
      : L.who === 'my list' && !known.has(offer.maker) ? ['who', stranger]
        : L.mostTradesPerDay !== undefined && used.trades + 1 > L.mostTradesPerDay ? ['finder-trades', `"${f.by}" has used up its ${num(L.mostTradesPerDay)} trades for today`]
          : side === 'buy' && L.mostCrystalPerTrade !== undefined && crystal > L.mostCrystalPerTrade ? ['finder-trade', `it is more than "${f.by}" may spend at once`]
            : side === 'buy' && L.mostCrystalPerDay !== undefined && used.crystal + crystal > L.mostCrystalPerDay ? ['finder-day', `it would go over what "${f.by}" may spend in a day`]
              : null;
    if (!say) { under = f.by; break; }
    first ??= say;
  }
  if (!under) return no(...first);

  if (!holds) return no('bag', 'I can\'t read my bag');
  if (side === 'buy') {
    if (held(holds, thing.item) + thing.qty > row.holdAtMost) return no('enough', `I'd hold more ${name} than I want (I have ${num(held(holds, thing.item))})`);
    if (held(holds, MONEY) - crystal < floor) return no('floor', `it would leave me under the ${num(floor)} crystal I always keep`);
  } else if (held(holds, thing.item) - thing.qty < row.alwaysKeep) return no('keep', `it would leave me with fewer than the ${num(row.alwaysKeep)} ${name} I always keep (I have ${num(held(holds, thing.item))})`);
  return { v: 1, yes: true, code: 'yes', why: 'it fits every rule', under };
}

/** Which yes first: the best price against the owner's own limit, then the oldest. */
export function better(rules) {
  const score = (o) => { const s = sideOf(o), t = s === 'buy' ? o.get : o.give, c = s === 'buy' ? o.give.qty : o.get.qty, r = rules[s].find((x) => x.item === t.item);
    const each = c / t.qty; return s === 'buy' ? r.highestPriceEach / Math.max(each, 1e-9) : each / Math.max(r.lowestPriceEach, 1e-9); };
  return (a, b) => score(b) - score(a) || a.madeAt - b.madeAt || (a.offerId < b.offerId ? -1 : 1);
}

/** How many more of each item the rules leave room for right now. This is all a finder is told: never a price. */
export function room({ rules, holds, spent }) {
  if (!holds || !spent) return { buy: [], sell: [] };
  const left = (side, r) => r.mostPerDay - (spent.day.units[`${side}:${r.item}`] ?? 0);
  const row = (side, r, n) => ({ item: r.item, upTo: Math.max(0, Math.min(n, left(side, r), r.mostPerTrade ?? Infinity)) });
  return { buy: rules.buy.map((r) => row('buy', r, r.holdAtMost - held(holds, r.item))), sell: rules.sell.map((r) => row('sell', r, held(holds, r.item) - r.alwaysKeep)) };
}
export { DAY };
