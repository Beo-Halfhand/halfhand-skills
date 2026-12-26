// record.mjs: what was answered, what was traded, what was spent. Files in <orders folder>/state/.
//   trades.json    every accept that was tried and how it ended: done, refused (it did not happen), failed (nobody saw it happen: it counts), unclear (it counts). The day's and the week's totals come from here. Missing or unreadable = no trading.
//   open.json      exists from just before an accept until its result is written down
//   stopped.json   a trade nobody could make sense of: no trading until the owner has looked ("clear")
//   answers.json   the last answers, each with the offer it was about
//   look.json      the bag and the private offers at the last look, to notice trades the owner makes by hand
//   log.txt        one line per thing that happened (and log.1.txt, the older half)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { MONEY, held, isMap, isOfferId, whole } from './shapes.mjs';
import { DAY, dayOf } from './judge.mjs';

const STILL_UP_MS = 30 * 60_000;     // an offer that is still up this long after the accept was never taken
const COUNT_LATE_MS = 10 * 60_000;   // the City's weekly count may follow a trade this late
const KEEP_MS = 60 * DAY, KEEP_ANSWERS = 1000, LOG_MAX = 1 << 20;

export function writeWhole(file, data) {   // the old file or the new one, never half of one
  const t = `${file}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`, fd = fs.openSync(t, 'w', 0o600);
  try { fs.writeFileSync(fd, typeof data === 'string' ? data : `${JSON.stringify(data, null, 1)}\n`); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  for (let i = 0; ; i++) { try { fs.renameSync(t, file); return; } catch (e) { if (i >= 5 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { try { fs.unlinkSync(t); } catch { /* gone */ } throw e; } Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40); } }
}
export const readJson = (file) => { let t; try { t = fs.readFileSync(file, 'utf8'); } catch (e) { return e.code === 'ENOENT' ? undefined : null; } try { return JSON.parse(t); } catch { return null; } };   // undefined = not there, null = can't be read

export function makeRecord(dir) {
  const S = path.join(dir, 'state'), f = (n) => path.join(S, n);
  const okTrade = (t) => isMap(t) && Number.isSafeInteger(t.at) && ['buy', 'sell'].includes(t.side) && ['done', 'refused', 'failed', 'unclear'].includes(t.result) && Number.isSafeInteger(t.crystal) && t.crystal >= 0 && Number.isSafeInteger(t.qty) && t.qty >= 0;
  const rec = {
    dir: S, file: f,
    /** an empty record. Only setup and the owner's own "new-record yes" call this: a record that went missing must never quietly start at nothing spent */
    start() { fs.mkdirSync(S, { recursive: true, mode: 0o700 }); if (rec.trades() === null) writeWhole(f('trades.json'), { v: 1, trades: [] }); },
    /** every trade on record, or null when the record can't be trusted */
    trades() { const j = readJson(f('trades.json')); return isMap(j) && j.v === 1 && Array.isArray(j.trades) && j.trades.every(okTrade) ? j.trades : null; },
    addTrade(t) {   // replaces an entry of the same offer, so writing twice counts once
      const all = rec.trades(); if (!all) throw new Error('the record of trades can\'t be read');
      writeWhole(f('trades.json'), { v: 1, trades: [...all.filter((x) => (t.offerId ? x.offerId !== t.offerId : true) && x.at > t.at - KEEP_MS), { v: 1, ...t }] });
    },
    /** what the judge needs to know: today and the last 7 days. `plus`: the yes answers of today in watch, counted as if they had happened */
    spent({ timeZone, now, plus = [], cityUsed = null, all = rec.trades() }) {
      if (!all) return null;
      const day = dayOf(timeZone, now), out = { day: { trades: 0, buys: 0, crystal: 0, units: {}, paid: {}, under: {} }, week: { crystal: 0, units: {} }, tried: all.map((t) => t.offerId).filter(Boolean) };
      const refused = all.filter((t) => ['refused', 'failed'].includes(t.result) && t.day === day); out.day.refused = refused.length; out.day.failed = refused.filter((t) => t.result === 'failed').length; out.day.cityNo = refused.some((t) => t.ourSide);
      for (const t of [...all, ...plus]) {
        if (t.result === 'refused') continue;   // failed and unclear count as spent
        const today = t.day === day || t.at > now + 60_000, week = t.at > now - 7 * DAY, k = `${t.side}:${t.item}`;
        if (week) { if (t.item) out.week.units[k] = (out.week.units[k] ?? 0) + t.qty; if (t.side === 'buy' && !t.unnamed) out.week.crystal += t.crystal; }
        if (!today) continue;
        if (t.item) out.day.units[k] = (out.day.units[k] ?? 0) + t.qty;
        if (t.side === 'buy') { out.day.crystal += t.crystal; if (t.item) out.day.paid[t.item] = (out.day.paid[t.item] ?? 0) + t.crystal; }
        if (t.byHand) continue;
        out.day.trades++; if (t.side === 'buy') out.day.buys++;
        if (t.under) { const u = (out.day.under[t.under] ??= { trades: 0, crystal: 0 }); u.trades++; if (t.side === 'buy') u.crystal += t.crystal; }
      }
      // The City's own count: it may not hold the newest buys yet, nor the ones nobody is sure of. Those are added, so for some minutes it can be too much.
      const notYet = all.filter((t) => t.side === 'buy' && t.at > now - 7 * DAY && (t.result === 'failed' || t.result === 'unclear' || (t.result === 'done' && t.at > now - COUNT_LATE_MS))).reduce((n, t) => n + t.crystal, 0);
      if (cityUsed !== null) out.week.crystal = Math.max(out.week.crystal, cityUsed + notYet);   // the City also counts what the owner sent or bought by hand
      return out;
    },
    open: () => readJson(f('open.json')),
    setOpen(o) { writeWhole(f('open.json'), o); },
    /** only when no other trade is open. false = one is */
    claimOpen(o) { try { fs.writeFileSync(f('open.json'), JSON.stringify(o), { flag: 'wx', mode: 0o600, flush: true }); return true; } catch (e) { if (e.code === 'EEXIST') return false; throw e; } },
    dropOpen(id = null) { if (id && rec.open()?.offer?.offerId !== id) return; try { fs.unlinkSync(f('open.json')); } catch (e) { if (e.code !== 'ENOENT') throw e; } },
    stopped: () => readJson(f('stopped.json')),
    stop(o) { writeWhole(f('stopped.json'), { v: 1, ...o }); },
    unstop() { try { fs.unlinkSync(f('stopped.json')); } catch (e) { if (e.code !== 'ENOENT') throw e; } },
    answers() { const j = readJson(f('answers.json')); return isMap(j) && Array.isArray(j.answers) ? j.answers.filter((a) => isMap(a) && isOfferId(a.offerId)) : []; },   // losing these costs nothing but a repeated line
    saveAnswers(list) { writeWhole(f('answers.json'), { v: 1, answers: list.slice(-KEEP_ANSWERS) }); },
    look() { const j = readJson(f('look.json')); return isMap(j) && j.v === 1 ? j : null; },
    saveLook(o) { writeWhole(f('look.json'), { v: 1, ...o }); },
    note(name, value) { if (value === undefined) { const j = readJson(f(`note-${name}.json`)); return j === undefined ? null : j; } writeWhole(f(`note-${name}.json`), value); return value; },
    log(line, at = Date.now()) {
      const l = `${new Date(at).toISOString()} ${String(line).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').slice(0, 500)}`;
      try { if (fs.statSync(f('log.txt')).size > LOG_MAX) fs.renameSync(f('log.txt'), f('log.1.txt')); } catch { /* no log yet */ }
      try { fs.appendFileSync(f('log.txt'), `${l}\n`, { mode: 0o600 }); } catch { /* a full disk must not stop a trade from being read back */ }
      return l;
    },
  };
  return rec;
}

/** Did it really move goods and crystal, as far as we know? A "failed" one counts as spent, but nobody saw it. */
export const seen = (t) => t.result === 'done' || t.result === 'unclear';

/** The only thing that gives a "failed" trade back: its offer is still up half an hour later, so nobody took it. That it seems to have arrived is not looked for:
 *  a buy by hand of the same thing looks just like it. → the entries that change */
export const stillUp = ({ offersNow, trades, now }) => { const up = new Set(offersNow.map((o) => o?.offerId)); return trades.filter((t) => t.result === 'failed' && up.has(t.offerId) && now - t.at >= STILL_UP_MS).map((t) => ({ ...t, result: 'refused', why: 'the offer is still up half an hour later' })); };

/** Trades the owner made by hand since the last look, also when that look was yesterday. Works from two bags, the private offers that were up, and the City's own
 *  weekly count when it can be read. → entries for the record. In doubt it counts too much. What it can't see: without the City's count, crystal that came in
 *  during the same minutes hides crystal that went out. */
export function byHand({ last, holds, offersNow, trades, rules, now, used }) {
  if (!last || !holds || !isMap(last.items) || !Array.isArray(last.offers)) return [];
  const known = new Set(Array.isArray(last.known) ? last.known : []), ours = trades.filter((t) => t.offerId && !known.has(t.offerId) && !t.byHand && seen(t)), up = new Set(offersNow.map((o) => o.offerId)), done = new Set(trades.map((t) => t.offerId)), list = new Set(rules.tradeWith.map((m) => m.id));
  // offers of agents on the list that are gone: the likely ones. Anybody else's offer is not believed (it could name any amount), only the crystal that really left
  const gone = last.offers.filter((o) => isMap(o) && !up.has(o.offerId) && !done.has(o.offerId) && o.endsAt > last.at), out = [];
  const net = (item, side) => ours.filter((t) => t.item === item && t.side === side).reduce((n, t) => n + t.qty, 0), day = dayOf(rules.timeZone, now);
  const add = (e) => out.push({ at: now, day, result: 'done', byHand: true, ...e });
  let named = 0; const rest = [];
  for (const r of rules.buy) {
    const came = Math.max(0, held(holds, r.item) - (last.items[r.item] ?? 0) - net(r.item, 'buy')), was = gone.filter((o) => o.side === 'buy' && o.item === r.item && list.has(o.maker));
    const qty = Math.min(came, was.reduce((n, o) => n + o.qty, 0)); let left = qty, crystal = 0;
    for (const o of was.sort((a, b) => b.crystal / b.qty - a.crystal / a.qty)) { if (o.qty > left) continue; left -= o.qty; crystal += o.crystal; }   // several could fit: the dearest are counted
    if (crystal) { add({ side: 'buy', item: r.item, qty: qty - left, crystal }); named += crystal; }
    if (came > (crystal ? qty - left : 0)) rest.push({ item: r.item, qty: came - (crystal ? qty - left : 0) });
  }
  for (const r of rules.sell) {
    const went = (last.items[r.item] ?? 0) - held(holds, r.item) - net(r.item, 'sell'), was = gone.filter((o) => o.side === 'sell' && o.item === r.item);
    const qty = Math.min(Math.max(0, went), was.reduce((n, o) => n + o.qty, 0)); if (qty) add({ side: 'sell', item: r.item, qty, crystal: 0 });
  }
  const paid = ours.filter((t) => t.side === 'buy').reduce((n, t) => n + t.crystal, 0), earned = ours.filter((t) => t.side === 'sell').reduce((n, t) => n + t.crystal, 0);
  const fell = (last.items[MONEY] ?? 0) - held(holds, MONEY) - paid + earned, count = used !== null && Number.isSafeInteger(last.used);
  // What the City's count says was paid. Payments that ran out of its 7 days since the last look hide new ones, so they are added back: our own in full, because we know
  // their minute. Of a buy by hand we only know when we noticed it, so that one never adds more than the bag shows. More ran out than we know of? Then the bag decides.
  const ranOut = (own) => trades.filter((t) => t.side === 'buy' && !t.unnamed && seen(t) && own === (t.result === 'done' && !t.byHand && t.at <= now - 7 * DAY - 30_000) && t.at > last.at - 7 * DAY && t.at <= now - 7 * DAY).reduce((n, t) => n + t.crystal, 0);
  const past = ranOut(false), delta = count ? used - last.used - paid + ranOut(true) : 0; let real = !count || delta + past < 0 ? fell : Math.max(delta, Math.min(delta + past, fell));
  if (count) { let over = named - Math.max(0, real, fell); for (const e of out) if (e.crystal && over > 0) { const cut = Math.min(over, e.crystal); e.crystal -= cut; named -= cut; over -= cut; } }   // an offer that was only pulled again was not paid
  if (real > named) {   // crystal left and we don't know for what: things you buy that came in meanwhile count as bought
    for (const x of rest) add({ side: 'buy', ...x, crystal: 0 });
    add({ side: 'buy', item: null, qty: 0, crystal: real - named, unnamed: !count });
  }
  return out.filter((e) => e.side === 'sell' || e.crystal || (e.item && real > 0));
}
