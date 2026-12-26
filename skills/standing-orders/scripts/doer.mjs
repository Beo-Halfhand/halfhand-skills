// doer.mjs: takes one trade, once, and reads it back.
// It writes down what it is about to do before anything leaves this machine. After the accept it only reads: the bag and the list
// of offers decide what happened, not an error message. It never sends the same offer twice.
import { MONEY, cityCode, held, holdsFrom, itemWords, num, offerFromCity, sameOffer, sideOf } from './shapes.mjs';

const THEIRS = /maker|cancel|expire|not.?found|not.?open|taken|closed|no.longer|gone/i;   // the offer's own trouble, not ours
const LATE_MS = 100_000;   // without an answer the bag is read this long
const READ_MS = 10_000, LONGEST_MS = 125_000, FRESH_MS = 10 * 60_000;   // after a "failed" the bag is read this long; nobody waits longer than LONGEST_MS

const partsOf = (o) => { const side = sideOf(o); return { side, item: side === 'buy' ? o.get.item : o.give.item, qty: side === 'buy' ? o.get.qty : o.give.qty, crystal: side === 'buy' ? o.give.qty : o.get.qty }; };
export { partsOf };
const words = (t) => `${num(t.qty)} ${itemWords(t.item)} for ${num(t.crystal)} crystal`;

/** → { sent: false, why } (nothing left this machine) or { sent: true, trade }. trade null = no time left, the next look reads it back */
export async function take({ offer, city, rec, agent, check, may, now, sleep, day, stop, tag = null }) {
  const P = partsOf(offer), id = offer.offerId, nothing = (why) => ({ sent: false, why });
  const list = await city.offers(P.item); if (!list.ok) return nothing('the offers could not be read again');
  const raw = list.offers.find((x) => x?.offerId === id); if (!raw) return nothing('the offer is gone');
  const fresh = offerFromCity(raw, { agent, by: offer.found[0].by, how: offer.found[0].how }); if (!fresh || !sameOffer(fresh, offer)) return nothing('the offer changed while I was looking at it');
  const used = P.side === 'buy' && city.allowance ? (await city.allowance())?.used ?? null : null;
  const bag = await city.bag(), holds = bag.ok ? holdsFrom(bag.items, now()) : null; if (!holds) return nothing('my bag could not be read again');
  const again = check({ ...fresh, found: offer.found }, holds); if (!again.yes) return nothing(again.why);
  const at = now(), open = { v: 1, phase: 'sent', pid: process.pid, at, day: day(at), under: again.under, ...(tag ? { tag } : {}), offer, before: { goods: held(holds, P.item), crystal: held(holds, MONEY), used } };
  if (!rec.claimOpen(open)) return nothing('another trade is still open');   // on the disk before the accept, and only one can be there: a crash from here on is found and read back
  const twice = check({ ...fresh, found: offer.found }, holds), no = twice.yes ? await may() : twice.why;   // once more, now that nobody else can trade
  if (no) { rec.dropOpen(id); return nothing(no); }
  let answer; try { answer = await city.accept(id); } catch { answer = null; }
  if (answer?.sent === false) { rec.dropOpen(id); return nothing(cityCode(answer.reason)); }
  if (answer && rec.open()?.offer?.offerId === id) rec.setOpen({ ...open, answer });   // what the City said outlives this program too
  return { sent: true, trade: await finish({ open, answer, city, rec, now, sleep, stop }) };
}

/** Reads back what became of an accept, and writes it down. Also used for one that a crash left behind.
 *  "It happened": the City said so for this offer, or the bag moved by the amount, or the City's own weekly count rose by it.
 *  "failed": the City said so, or it said nothing for LATE_MS, and the bag shows nothing of it. That is no proof that it did not happen: the City's "failed" names no
 *  offer, its helper can fail after the accept went out (also with a 4xx), and a trade can land later. So it COUNTS AS SPENT, and trading goes on. Only an offer
 *  that is still up half an hour later gives the count back (stillUp in record.mjs). A trade that lands late counts twice: too much, never too little.
 *  "unclear": no answer, and the bag can't settle it: something moved that doesn't fit, or it was closed in between. It counts, and everything stops until the owner has looked.
 *  stop() true = no time left: null comes back, the note stays on the disk, and the next look goes on from it. */
export async function finish({ open, answer = null, city, rec, now, sleep, stop = null }) {
  answer ??= open.answer ?? null;
  const P = partsOf(open.offer), id = open.offer.offerId, said = answer?.status, start = now(), want = open.offer.get, got = answer?.received, before = open.before;
  const sure = said === 'confirmed' && (got?.item == null || got?.qty == null || (got.item === want.item && got.qty === want.qty));   // figures left out are not another amount
  let result = null, why = null, moved = null, same = 0, last = null, quiet = start - open.at < 30_000;
  const noWay = said === 'failed' ? `the City said failed: ${cityCode(answer.reason)}` : 'no answer from the City, and the bag shows nothing of it';
  const settle = (r, w = null) => { result = r; why = w; };
  for (let i = 0; !result; i++) {
    if (i) { if (stop?.()) return null; try { await sleep(i < 6 ? 2_500 : 6_000); } catch { return null; } }
    const [b, l] = [await city.bag().catch(() => ({ ok: false })), await city.offers(P.item).catch(() => ({ ok: false }))], h = b.ok ? holdsFrom(b.items, now()) : null;
    if (h) {
      const dg = held(h, P.item) - before.goods, dc = held(h, MONEY) - before.crystal, goods = P.side === 'buy' ? dg : -dg, crystal = P.side === 'buy' ? -dc : dc;   // both count up when the trade went through
      moved = { goods: [before.goods, held(h, P.item)], crystal: [before.crystal, held(h, MONEY)] };
      const u = !sure && Number.isSafeInteger(before.used) && city.allowance ? (await city.allowance().catch(() => null))?.used : null, paid = Number.isSafeInteger(u) ? u - before.used : null;
      const went = (goods === P.qty) || (crystal === P.crystal && goods > 0) || (goods >= P.qty && crystal >= P.crystal) || (paid !== null && paid >= P.crystal);
      const up = l.ok && l.offers.some((x) => x?.offerId === id), gone = l.ok && !up && l.offers.length < 100, age = now() - open.at;
      if (goods > 0 || crystal > 0) quiet = false;
      const not = !went && (up || (gone && age < FRESH_MS && (goods <= 0 || crystal <= 0) && (paid === 0 || quiet)));
      const more = said === 'failed' && (goods > P.qty || crystal > P.crystal);   // more than this trade: a buy by hand, or both. Then this one counts, and the next look counts the other
      const now1 = sure ? (went ? 'done' : 'wait') : went && gone && !more ? 'done' : (said === 'failed' ? age >= READ_MS : not && age >= LATE_MS) ? 'failed' : 'wait';
      same = now1 !== 'wait' && now1 === last ? same + 1 : 1; last = now1;
      if (now1 === 'done' && (sure || same >= 2)) settle('done');
      else if (now1 === 'failed' && same >= 2) settle('failed', noWay);
    } else { same = 0; last = null; }
    if (!result && sure && i >= 5) settle('done', 'the City confirmed it; the bag moved for other reasons too');
    if (!result && said === 'failed' && now() - start >= LONGEST_MS) settle('failed', noWay);   // the bag could not be read
    if (!result && now() - start >= LONGEST_MS) settle('unclear', `${said === 'confirmed' ? 'the City said yes, but not to this amount' : 'no clear answer from the City'}, and the bag doesn't settle it`);
    if (!result && i > 60) return null;   // no time went by at all: the next look goes on
  }
  const was = rec.trades()?.find((t) => t.offerId === id && t.result === 'done'); if (was) { rec.dropOpen(id); return was; }   // another program read it back already
  const trade = { v: 1, offerId: id, at: open.at, day: open.day, ...P, maker: open.offer.maker, under: open.under, ...(open.tag ? { tag: open.tag } : {}), result, ...(why ? { why } : {}), ...(moved ? { moved } : {}), ...(result === 'failed' && said === 'failed' && !THEIRS.test(answer.reason ?? '') ? { ourSide: true } : {}) };
  if (result === 'unclear') rec.stop({ at: now(), offerId: id, trade, why: `I tried to ${P.side} ${words(P)} and can't tell whether it happened (${why})` });   // the stop first: a crash between the two must not leave trading on
  rec.addTrade(trade); rec.dropOpen(id);
  return trade;
}
export { words as tradeWords };
