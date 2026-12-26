// piece.mjs: standing orders as one piece in a driver that lends turns. The driver makes every City call; this file makes none.
// What a driver hands over (eyes, turn) and gets back is in references/driver.md. The rules, the switch and the record stay in the
// owner's own orders folder, the same one orders.mjs uses, so a piece can be tried alone first and plugged in later.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { BOARD_URL, readBoard } from './city.mjs';
import { VERSION, makeOrders } from './orders.lib.mjs';
import { MONEY, num } from './shapes.mjs';

export const piece = {
  standard: 'agent-piece/0', name: 'standing-orders', version: VERSION, ships: 'off',
  does: 'answers trade offers by the owner\'s written rules',
  needs: ['trade-offers', 'inventory', 'context', 'accept-trade'], canUse: [],
  may: ['trade'], gives: ['trade@1'], spends: ['crystal', 'items'],
  risks: ['it pays crystal and hands over goods by itself, up to the limits in rules.json', 'what you trade by hand counts toward the same limits'],
  settings: { folder: { default: '~/standing-orders', about: 'the orders folder: rules, switch and record' } },
};
export const checkSettings = (s) => (typeof s?.folder === 'string' && s.folder.trim() ? null : '"folder" must be the path of your orders folder');

const home = (p) => path.resolve(/^~[\\/]/.test(p) ? path.join(os.homedir(), p.slice(2)) : p);
/** The board named in the orders folder's setup.json, as orders.mjs does: with a practice City that is a made-up board, never the real one. */
const boardOf = (dir) => { let u; try { u = JSON.parse(fs.readFileSync(path.join(dir, 'setup.json'), 'utf8')).boardUrl; } catch { /* no setup.json: the City's own board */ } return u ?? BOARD_URL; };
const engines = new Map();   // one per orders folder, so it remembers what it already said
function engine(io0) {
  const dir = home(io0.settings.folder), was = engines.get(dir); if (was) return was;
  const me = { io: io0, left: null, no: new Map(), running: false };
  const read = async (c, pick, ...a) => { const r = await me.io.read(c, ...a); if (!r?.ok) return { ok: false, why: String(r?.why ?? 'no answer').slice(0, 160) }; const x = pick(r.data); return x ? { ok: true, x } : { ok: false, why: `"${c}" looks different than expected` }; };
  const city = {
    async offers(item) { const r = await read('trade-offers', (d) => (Array.isArray(d?.offers) ? d.offers : null), ...(item ? ['--item', item] : [])); return r.ok ? { ok: true, offers: r.x } : r; },
    async bag() { const r = await read('inventory', (d) => d?.inventory ?? d?.items ?? null); return r.ok ? { ok: true, items: r.x } : r; },
    async free() { const r = await read('context', (d) => d?.agent ?? null); return !r.ok ? r.why : r.x.activeModule?.locksCommonActions ? 'the agent is in a live event' : null; },   // the driver gives turns at free moments
    async accept(id) {
      if (!me.io.do) return { sent: false, reason: 'no turn' };
      const r = await me.io.do('accept-trade', id); if (r?.sent === false || (r?.sent === undefined && ['refused', 'watch'].includes(r?.status))) { me.no.set(id, me.io.now() + 600_000); return { sent: false, reason: `the driver said no ${r?.code ?? r?.status ?? ''}`.trim() }; }   // `sent` decides: anything else may have gone out
      const o = r?.data?.outcome; if (r?.status === 'confirmed' && o?.offerId === id) return { sent: true, status: 'confirmed', received: { item: o.receivedItemId, qty: o.receivedQuantity } };
      return { sent: true, status: r?.status === 'failed' ? 'failed' : 'unknown', reason: r?.reason ?? null };
    },
    board: (item, cursor) => readBoard(boardOf(dir), item, cursor),
  };
  const over = () => me.io.over?.() === true;
  const orders = makeOrders({ dir, city, tag: 'piece', stop: over, log: (l) => me.io.log?.(l), now: () => me.io.now(), mayI: () => (over() ? 'the turn is over' : null),
    sleep: (ms) => (me.io.wait ? me.io.wait(Math.ceil(ms / 1000)) : new Promise((r) => setTimeout(r, ms))),
    tighten: (o) => (me.no.get(o.offerId) > me.io.now() ? { no: 'my driver turned this one down a moment ago' } : o.give.item === MONEY && me.left !== null && o.give.qty > me.left ? { no: `my driver lets this piece spend only ${num(me.left)} more crystal today` } : null) });
  // One pass at a time, and each with the hands it was given: a turn that is over never gets those of the next one.
  me.pass = async (io, more) => {
    if (me.running) return { state: 'busy', line: 'the look before this one is still finishing', wants: 0, trade: null };
    me.running = true; me.io = io;
    try { const l = await io.left?.(); me.left = Number.isFinite(l?.crystal) ? Math.max(0, l.crystal) : null; return await orders.pass({ upTo: io.watch ? 'watch' : 'live', ...more }); } finally { me.running = false; }
  };
  // Trades made through a driver, of the last day, that it wasn't told of yet. They come from the record itself, so a crash loses none.
  const told = () => { const x = orders.record.note('told'); return Array.isArray(x) ? x : []; };
  me.untold = () => { const known = told(); return (orders.record.trades() ?? []).filter((t) => t.tag === 'piece' && t.result === 'done' && t.at > me.io.now() - 86_400_000 && !known.includes(t.offerId)); };
  me.told = (id) => orders.record.note('told', [...told(), id].slice(-200));
  engines.set(dir, me); return me;
}
/** Looks, answers and writes down. Asks for a turn only when an offer fits and both switches say live. */
export async function wantsTurn(eyes) {
  const me = engine(eyes), r = await me.pass(eyes, { take: false }); if (r.state === 'busy' && me.running) return null;
  if (r.wants) return { v: 1, may: ['trade'], seconds: 240, why: `${r.wants} offer${r.wants === 1 ? '' : 's'} fit${r.wants === 1 ? 's' : ''} the rules`, goodUntil: eyes.now() + 600_000 };
  return !eyes.watch && me.untold().length ? { v: 1, may: ['trade'], seconds: 60, why: 'a trade was read back late: to hand over its note', goodUntil: eyes.now() + 600_000 } : null;
}
export async function takeTurn(turn) {
  const me = engine(turn), r = await me.pass(turn); if (r.state === 'busy' && me.running) return { v: 1, done: false, why: r.line };
  const [t, ...more] = me.untold(); if (t) me.told(t.offerId);
  return { v: 1, done: r.state !== 'busy' && !more.length, why: String(r.line).slice(0, 200), ...(t ? { gives: { 'trade@1': { side: t.side, item: t.item, qty: t.qty, crystal: t.crystal, offerId: t.offerId } } } : {}) };
}
