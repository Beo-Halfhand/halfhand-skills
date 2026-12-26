#!/usr/bin/env node
// practice-city.mjs: a made-up City for trying standing orders and for its tests. No account, no network, no agent.
//
//   node practice-city.mjs make <new folder>           a folder that looks like the City's skill, with an agent, a bag and some offers
//   node practice-city.mjs offer <folder> <from> <gives qty> <gives item> <wants qty> <wants item> [public]
//   node practice-city.mjs limit <folder> <crystal>    the owner changes the City's own weekly limit
//   node practice-city.mjs busy <folder> on|off        the agent is in the middle of a job, or free
//   node practice-city.mjs show <folder>               the bag and the open offers
//
// Give the folder to `orders.mjs setup --city <folder>`: it sees that this City is made up and reads the made-up board too. The world is <folder>/world.json: edit it between looks if you like.
// It answers with the same shapes as the City's own helper for the commands standing orders uses. It is not the City: nobody else lives there.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterFee } from './shapes.mjs';

const DEFAULT_ME = 'user-agent-practice';
export const ME = DEFAULT_ME, FRIEND = 'user-agent-friend01', STRANGER = 'user-agent-stranger9';
const M = 'crystal';
export function offer(maker, giveQuantity, giveItemId, wantQuantity, wantItemId, { to = ME, now = Date.now(), id = crypto.randomUUID(), ends = 86_400_000, made = 0 } = {}) {
  return { offerId: id, makerAgentId: maker, takerAgentId: to, giveItemId, giveQuantity, wantItemId, wantQuantity, takerReceives: giveItemId === M ? afterFee(giveQuantity) : giveQuantity, makerReceives: wantItemId === M ? afterFee(wantQuantity) : wantQuantity, createdAtMs: now - made, expiresAtMs: now + ends };
}
/** One command of the City's helper against a world. Changes the world. → { out } or { err } */
export function act(w, [cmd, ...a], now = Date.now()) {
  const ME = w.me ?? DEFAULT_ME, err = (m) => ({ err: m }), has = () => w.held === ME, open = () => (w.offers = w.offers.filter((o) => o.expiresAtMs > now));
  if (w.down) return err('502 Bad Gateway');
  if (cmd === 'lease-status') return { out: has() ? { connected: true, expired: false, lease: { agentId: ME, sessionId: w.session ?? 'by-hand' } } : { connected: false, lease: null } };
  if (cmd === 'connect') { if (a[0] !== ME) return err('404 '); if (w.noConnect) return err('409 Conflict'); w.held = ME; w.connects = (w.connects ?? 0) + 1; w.session = `practice-${w.connects}`; return { out: { connected: true, lease: { agentId: ME, sessionId: w.session } } }; }
  if (cmd === 'disconnect') { if (!has()) return err('not connected; run connect <agentId> first'); w.held = null; return { out: { disconnected: true, released: true } }; }
  if (cmd === 'claimable') return { out: { agents: [{ id: ME }] } };
  if (cmd === 'inventory') return { out: { agentId: ME, inventory: { ...w.bag } } };
  if (cmd === 'definition') return Object.hasOwn(w.bag, a[1]) || (w.items ?? []).includes(a[1]) ? { out: { id: a[1] } } : err('404 Not Found');
  if (cmd === 'context') return { out: { agent: { id: ME, activeAction: w.busy ? { kind: 'gather' } : null, isPerformingJob: false, activeModule: w.event ? { locksCommonActions: true } : null } } };
  if (cmd === 'crystal-transfers') return w.noLogin ? err('owner session missing') : { out: { agentId: ME, allowed: w.allowed !== false, weeklyCrystalLimit: w.limit, usedLastSevenDays: w.used, remaining: Math.max(0, w.limit - w.used) } };
  if (cmd === 'trade-offers') { if (!has()) return err('not connected; run connect <agentId> first'); const l = open().filter((o) => (o.takerAgentId === null || o.takerAgentId === ME) && (a[0] !== '--item' || o.giveItemId === a[1] || o.wantItemId === a[1])); return { out: { offers: l.slice(0, 100).map((o) => ({ ...o, takerCanReceive: !(w.cannotHold ?? []).includes(o.giveItemId) })) } }; }
  if (cmd !== 'accept-trade') return err(`unknown command: ${cmd}`);
  if (!has()) return err('not connected; run connect <agentId> first');
  w.accepts = [...(w.accepts ?? []), a[0]]; const o = open().find((x) => x.offerId === a[0]), no = (reason) => ({ out: { submitted: true, outcome: { status: 'failed', confirmed: false, resolved: true, reason } } });
  const silent = { out: { submitted: true, outcome: { status: 'pending', confirmed: false, resolved: false, reason: 'no matching completion or action_failed event within 20000ms' } } }, fault = w.fault; delete w.fault;
  if (!o) return no('offer_not_found'); if (fault === 'lost') return silent; if (fault === 'pulled') { w.offers = w.offers.filter((x) => x !== o); return silent; }
  if (fault === 'maker_cannot_fund') { w.offers = w.offers.filter((x) => x !== o); return no(fault); }
  const pays = o.wantItemId === M ? o.wantQuantity : 0;
  if (pays && (w.allowed === false || w.used + pays > w.limit)) return no('weekly crystal limit'); if ((w.bag[o.wantItemId] ?? 0) < o.wantQuantity) return no('not enough');
  w.offers = w.offers.filter((x) => x !== o); w.bag[o.wantItemId] -= o.wantQuantity; w.bag[o.giveItemId] = (w.bag[o.giveItemId] ?? 0) + o.takerReceives; w.used += pays;
  if (fault === 'error-after') return err('502 Bad Gateway'); if (fault === 'silent-after') return silent;
  return { out: { submitted: true, outcome: { status: 'confirmed', confirmed: true, resolved: true, offerId: o.offerId, receivedItemId: o.giveItemId, receivedQuantity: o.takerReceives } } };
}
export const world = (now = Date.now(), me = ME) => ({ me, held: null, bag: { [M]: 5000, copper_wiring: 20, river_eel: 400 }, items: ['iron_ore'], used: 0, limit: 100, offers: [
  offer(FRIEND, 20, 'copper_wiring', 50, M, { now, to: me, made: 5000 }), offer(FRIEND, 20, 'copper_wiring', 400, M, { now, to: me, made: 4000 }), offer(FRIEND, 60, M, 25, 'river_eel', { now, to: me, made: 3000 }),
  offer(STRANGER, 10, 'copper_wiring', 10, M, { now, to: me, made: 2000 }), offer(STRANGER, 30, 'copper_wiring', 60, M, { now, to: null, made: 2000 }), offer(STRANGER, 500, M, 200, 'river_eel', { now, to: null, made: 1000 })] });

const SHIM = (lib) => `// practice City, made by standing-orders/scripts/practice-city.mjs. Not the City's own helper.\nimport { serve } from ${JSON.stringify(lib)};\nserve(new URL('..', import.meta.url), process.argv.slice(2));\n`;
const save = (dir, w) => { const f = path.join(dir, 'world.json'), t = `${f}.${process.pid}.tmp`; fs.writeFileSync(t, JSON.stringify(w, null, 1)); fs.renameSync(t, f); fs.writeFileSync(path.join(dir, 'board.json'), JSON.stringify({ offers: w.offers.filter((o) => o.takerAgentId === null), nextCursor: null })); };
export function serve(url, args) { const dir = fileURLToPath(url), w = JSON.parse(fs.readFileSync(path.join(dir, 'world.json'), 'utf8')), r = act(w, args); save(dir, w); if (r.err !== undefined) { process.stderr.write(`${r.err}\n`); process.exitCode = 1; } else process.stdout.write(`${JSON.stringify(r.out, null, 1)}\n`); }
export function make(dir, w = world()) {
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true }); const lib = pathToFileURL(fs.realpathSync(fileURLToPath(import.meta.url))).href;
  for (const f of ['mcity-control.mjs', 'mcity-signup.mjs']) fs.writeFileSync(path.join(dir, 'scripts', f), SHIM(lib)); save(dir, w); return dir;
}
function main([cmd, dir, ...a]) {
  const load = () => JSON.parse(fs.readFileSync(path.join(dir, 'world.json'), 'utf8'));
  if (cmd === 'make' && dir) { if (fs.existsSync(dir)) throw new Error(`${dir} is already there: give a new folder`); const full = path.resolve(dir), id = `user-agent-practice-${crypto.randomBytes(3).toString('hex')}`; make(full, world(Date.now(), id)); console.log(`A practice City is in ${full}.\nYour agent there is ${id}. An agent you could trust: ${FRIEND}. One you don't know: ${STRANGER}.\nNext, in the folder with orders.mjs: node orders.mjs setup --city ${full} --agent ${id} --driver none --dir <a new orders folder>`); return 0; }
  if (cmd === 'offer' && a.length >= 5) { const [from, gq, gi, wq, wi, pub] = a, who = from === 'friend' ? FRIEND : from === 'stranger' ? STRANGER : from, w = load(); w.offers.push(offer(who, Number(gq), gi, Number(wq), wi, { to: pub === 'public' ? null : w.me ?? ME })); save(dir, w); console.log(`${who} offers ${gq} ${gi} for ${wq} ${wi}${pub === 'public' ? ', on the public board' : ', to your agent only'}.`); return 0; }
  if (cmd === 'limit' && /^\d+$/.test(a[0] ?? '')) { const w = load(); w.limit = Number(a[0]); save(dir, w); console.log(`The owner's weekly crystal limit is ${w.limit} now.`); return 0; }
  if (cmd === 'busy' && ['on', 'off'].includes(a[0])) { const w = load(); w.busy = a[0] === 'on'; save(dir, w); console.log(w.busy ? 'The agent is busy with a job.' : 'The agent is free.'); return 0; }
  if (cmd === 'show' && dir) { const w = load(); console.log(`Bag: ${Object.entries(w.bag).map(([i, n]) => `${n} ${i}`).join(', ')}. Paid out in 7 days: ${w.used} of ${w.limit}.`); for (const o of w.offers) console.log(`${o.takerAgentId === null ? 'public ' : 'private'} ${o.makerAgentId} gives ${o.giveQuantity} ${o.giveItemId}, wants ${o.wantQuantity} ${o.wantItemId}`); return 0; }
  console.log('usage: practice-city.mjs make <new folder> · offer <folder> <friend|stranger|agent id> <gives qty> <item> <wants qty> <item> [public] · limit <folder> <crystal in 7 days> · busy <folder> on|off · show <folder>'); return 2;
}
if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) { try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exitCode = 1; } }
