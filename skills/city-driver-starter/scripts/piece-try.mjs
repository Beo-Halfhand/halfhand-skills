#!/usr/bin/env node
// piece-try.mjs: try a piece on a made-up City, as it is set now, and with one change next to it (0.7.0). Your agent is not touched: this
// program knows no City, reads no token and uses a folder of its own. The piece runs in the same slot, with the same price list and the same
// money book as in the driver. Only the City is made up (try.json in the piece's folder), and the days go by in seconds.
//   node piece-try.mjs stocker                      as it is set now
//   node piece-try.mjs stocker --set patience=10    the same days again, with this one change
//   node piece-try.mjs stocker --against new.mjs    the same days again, with another version of the program
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const say = (l) => console.log(l), USAGE = 'usage: node piece-try.mjs <piece> [--set name=value | --against <changed piece.mjs>] [--days 4] [--worlds 5] [--config driver.json]';
const isMap = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const opt = { name: null, set: null, against: null, days: 4, worlds: 5, config: 'driver.json' }; let bad = null;
{ const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === '--set') { if (opt.set || opt.against) bad = 'one change at a time: with two you can\'t tell which one did it'; const m = /^([A-Za-z][A-Za-z0-9_]*)=(.+)$/.exec(a[++i] ?? ''); if (!m) bad ??= '--set wants name=value, like patience=10'; else opt.set = [m[1], m[2]]; }
    else if (a[i] === '--against') { if (opt.set || opt.against) bad = 'one change at a time: with two you can\'t tell which one did it'; opt.against = a[++i] ?? ''; }
    else if (a[i] === '--config') opt.config = a[++i] ?? '';
    else if (a[i] === '--days' || a[i] === '--worlds') { const n = Number(a[++i]); if (!Number.isInteger(n) || n < 1 || n > 30) bad ??= `${a[i - 1]} wants a whole number from 1 to 30`; else opt[a[i - 1].slice(2)] = n; }
    else if (a[i].startsWith('-') || opt.name) bad ??= `"${a[i]}" is not known here`; else opt.name = a[i];
  } }
if (!opt.name || bad) { say(`${bad ? `not done: ${bad}. ` : ''}${USAGE}`); process.exit(bad ? 1 : 2); }

// a clock of our own: everything the slot does by the clock goes by this one. Set before the slot is loaded
const real = { now: Date.now.bind(Date), mono: performance.now.bind(performance) }; let ahead = 0;
Date.now = () => real.now() + ahead; performance.now = () => real.mono() + ahead;
process.env.CITY_STARTER_TEST = '1';
const { makeSpend, checkConfig } = await import('./driver.mjs'), P = await import('./pieces.mjs');

const dir = path.dirname(path.resolve(opt.config)); let set = {};
try { set = checkConfig(JSON.parse(fs.readFileSync(path.resolve(opt.config), 'utf8').replace(/^\uFEFF/, ''))).pieces?.[opt.name] ?? {}; } catch (e) { if (e.code !== 'ENOENT') { say(`not done: ${path.basename(opt.config)} can't be used: ${e.message}`); process.exit(1); } }
const file = P.pieceFile(dir, opt.name, set), k = await P.readCard(file), wrong = k.why ?? P.cardProblem(k.card, opt.name, { turns: k.turns });
if (wrong) { say(`not done: ${opt.name} can't be used: ${wrong}`); process.exit(1); }
let world; try { world = JSON.parse(fs.readFileSync(path.join(path.dirname(file), 'try.json'), 'utf8')); } catch (e) { say(`not done: there is no made-up City for ${opt.name} (${path.join(path.dirname(file), 'try.json')}: ${e.code ?? 'not valid JSON'})`); process.exit(1); }
const now = { ...(set.settings ?? {}) }, sets = [['now', now, file, k.card]];
if (opt.set) {
  const [id, text] = opt.set, card = Object.hasOwn(k.card.settings, id) ? k.card.settings[id] : null; if (!card) { say(`not done: ${opt.name} has no setting "${id}" (it has ${Object.keys(k.card.settings).join(', ')}). What it may spend is the owner's to change, not a setting`); process.exit(1); }
  let v = text; if (typeof card.default !== 'string') { try { v = JSON.parse(text); } catch { /* refused below */ } } sets.push([`${id}=${text}`, { ...now, [id]: v }, file, k.card]);
}
if (opt.against) { const f = path.resolve(opt.against), c = await P.readCard(f), no = c.why ?? P.cardProblem(c.card, opt.name, { turns: c.turns }); if (no) { say(`not done: ${opt.against} can't be used: ${no}`); process.exit(1); } sets.push([path.basename(opt.against), now, f, c.card]); }
for (const [, s, , card] of sets) { const no = P.settingsOf(card, s).why; if (no) { say(`not done: ${no}`); process.exit(1); } }

/** Numbers that look random and are the same every time for the same seed: both settings get the same days. */
const dice = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const MIN = 60_000, STEP = 5 * MIN, DAY = 86_400_000;
/** One made-up City: shops whose price moves every hour, an agent that uses things up and earns crystal, and `trade`. */
function makeWorld(seed) {
  const roll = dice(seed), items = { ...world.items }, shops = (world.shops ?? []).map((s) => ({ takes: 'crystal', batch: 1, ...s })), uses = (world.uses ?? []).map((u) => ({ ...u, due: u.everyHours * (0.5 + roll()) })); let hour = 0; const empty = {};
  const offers = () => shops.map((s) => ({ name: s.name, offer: { acceptsItemId: s.takes, acceptsQuantity: s.price, paysItemId: s.gives, paysQuantity: s.batch } }));
  return { items, empty,
    /** `hours` later. The dice fall the same way whatever the piece did. */
    pass(hours) {
      hour += hours; items.crystal = (items.crystal ?? 0) + ((world.crystalPerDay ?? 0) * hours) / 24;
      for (const u of uses) { while (hour >= u.due) { u.due += u.everyHours * (0.5 + roll()); if (items[u.item] > 0) items[u.item]--; } if (!(items[u.item] > 0)) empty[u.item] = (empty[u.item] ?? 0) + hours; }
      if (Math.floor(hour) !== Math.floor(hour - hours)) for (const s of shops) { const mid = (s.lowest + s.highest) / 2; s.price = Math.round(Math.min(s.highest, Math.max(s.lowest, s.price + (mid - s.price) * 0.12 + (roll() - 0.5) * (s.highest - s.lowest) * 0.5))); }
    },
    city(cmd, ...a) {
      const bag = Object.fromEntries(Object.entries(items).map(([id, n]) => [id, Math.floor(n)]));
      if (cmd === 'inventory') return { items: bag }; if (cmd === 'merchants') return { merchants: offers() }; if (cmd === 'needs') return { hunger: { state: 'normal' } };
      if (cmd === 'context') return { agent: { id: 'try-1', position: { spaceId: 'central', x: 1, y: 1 }, activeAction: null } }; if (cmd === 'progression') return { skills: {}, capabilities: { sources: [], recipes: [], quests: [], equippedItems: {}, enemies: [] } };
      if (cmd !== 'trade') return { error: `the made-up City has no ${cmd}` };
      const s = shops.find((x) => x.name === a[0] && x.takes === a[1]), lots = s ? Number(a[2]) / s.price : 0; if (!s || !Number.isInteger(lots) || lots < 1 || bag[s.takes] < Number(a[2])) return { submitted: true, outcome: { status: 'failed', reason: 'the shop did not take it' } };
      items[s.takes] -= Number(a[2]); items[s.gives] = (items[s.gives] ?? 0) + lots * s.batch; ahead += 2 * MIN; return { submitted: true, outcome: { status: 'confirmed' } };
    } };
}
/** All the made-up days of one world, with these settings. Returns the turns and how long the bag was empty. */
async function live(settings, seed, file) {
  ahead += DAY - (Date.now() % DAY);          // every world starts at 00:00, so a try-out says the same at any time of the day
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'piece-try-')), w = makeWorld(seed), dayFile = path.join(home, 'day'), today = () => fs.writeFileSync(dayFile, new Date(Date.now()).toISOString().slice(0, 10));
  process.env.CITY_STARTER_DAY_FILE = dayFile; process.env.CITY_STARTER_PIECE_LOOK_SECONDS = '240'; today();
  const cfg = { ...checkConfig({ pieces: { [opt.name]: { step: 'live', minutesPerHour: set.minutesPerHour ?? 10, crystalPerDay: set.crystalPerDay || world.crystalForPiece || 50, settings, file } }, spend: { crystalFloor: 0 } }) };
  const spend = makeSpend(home, { wayMs: () => 180_000 }), trips = [];
  const slot = P.createSlot({ dir: home, who: ['try-1'], log: (l) => { if (['piece_tripped', 'piece_off'].includes(l.event) && l.why !== 'switched off') trips.push(l.why); }, problem: () => {}, writeWhole: (f, t) => fs.writeFileSync(f, t), testSeconds: (n, ms) => (process.env[n] ? Number(process.env[n]) * 1000 : ms), spend,
    cfg: () => cfg, fresh: () => cfg, quiet: () => false, stopNow: () => false, blocked: () => false, closed: () => false, ahead: () => ahead, read: async (...a) => w.city(a[0], ...a.slice(1)), send: async (over, ...a) => w.city(...a), worst: (i) => spend.worst(i), foodOf: () => [], refused: (r, result) => result === 'failed' || !!r.error, floorOf: () => (id, have) => have, sellProblem: () => null });
  const settle = async () => { for (let i = 0; i < 20_000; i++) { slot.sync(); await slot.pump(); if (!slot.busy()) return; await new Promise((ok) => setImmediate(ok)); } throw new Error('the piece does not come to rest'); };
  try {
    for (let t = 0; t < opt.days * DAY && !trips.length; t += STEP) {
      ahead += STEP; w.pass(STEP / 3_600_000); today(); await settle(); const q = slot.next();
      if (q) await slot.run(q.name, { how: 'ask', ...q.req, bag: w.city('inventory').items, stop: () => null, house: async () => {} });
    }
    return { turns: P.readTurns(home, opt.name), empty: w.empty, trips, left: w.items };
  } finally { slot.stop(); fs.rmSync(home, { recursive: true, force: true }); }
}
const rows = [], limit = set.crystalPerDay || world.crystalForPiece || 50;
for (const [label, settings, program, card] of sets) {
  const all = { label, settings: P.settingsOf(card, settings).settings, worlds: [], left: {}, full: 0, turns: 0, crystal: 0, got: {}, empty: {}, refused: 0, trips: [], last: '' };
  for (let i = 1; i <= opt.worlds; i++) { const r = await live(settings, 1000 + i, program), byDay = {}, bought = {}; let paid = 0; all.turns += r.turns.length; all.trips.push(...r.trips); for (const t of r.turns) { all.crystal += t.cost?.crystal ?? 0; paid += t.cost?.crystal ?? 0; const d = String(t.at).slice(0, 10); byDay[d] = (byDay[d] ?? 0) + (t.cost?.crystal ?? 0); all.refused += t.tried.filter((x) => x.status === 'refused').length; for (const [id, n] of Object.entries(t.got)) { all.got[id] = (all.got[id] ?? 0) + n; bought[id] = (bought[id] ?? 0) + n; } all.last = t.why; } for (const [id, h] of Object.entries(r.empty)) all.empty[id] = (all.empty[id] ?? 0) + h;
    for (const id of Object.keys(bought)) all.left[id] = (all.left[id] ?? 0) + (r.left[id] ?? 0); const cheapest = Math.min(...(world.shops ?? []).map((s) => s.lowest)); all.full += Object.values(byDay).filter((n) => limit - n < cheapest).length;
    all.worlds.push({ each: Object.fromEntries(Object.entries(bought).map(([id, n]) => [id, paid / n])), empty: r.empty }); }
  rows.push(all); if (all.trips.length) break;
}
const days = opt.days * opt.worlds, one = (n) => Math.round(n * 100) / 100;
say(`${opt.name} ${k.card.version} on a made-up City: ${opt.worlds} different worlds of ${opt.days} days each, at most ${limit} crystal a day${set.crystalPerDay ? '' : ' (made up too: your own setting is 0)'}`);
for (const r of rows) {
  say(`\n${r.label === 'now' ? 'as it is set now' : `with ${r.label}`}: ${JSON.stringify(r.settings)}`);
  if (r.trips.length) { say(`  its breaker tripped: ${r.trips[0]}`); continue; }
  say(`  ${r.turns} turns (${one(r.turns / days)} a day), ${r.crystal} crystal (${one(r.crystal / days)} a day)${r.refused ? `, ${r.refused} refused by a limit` : ''}`);
  for (const [id, n] of Object.entries(r.got)) say(`  got ${n} ${id}, ${one(r.crystal / n)} crystal each; ${Math.floor(r.left[id] ?? 0)} still in the bag at the end`);
  for (const u of world.uses ?? []) say(`  the bag had no ${u.item} for ${one((r.empty[u.item] ?? 0) / days)} of every 24 hours`);
  if (r.full) say(`  the limit of ${limit} a day was used up on ${r.full} of ${days} days, so the limit decides a part of this`);
}
if (rows.length > 1 && !rows.some((r) => r.trips.length)) {
  const [a, b] = rows, count = (f) => a.worlds.filter((x, i) => { const p = f(x), q = f(b.worlds[i]); return p !== undefined && q !== undefined && q < p; }).length; say('');
  for (const id of Object.keys(a.got)) say(`with the change ${id} was cheaper in ${count((x) => x.each[id])} of ${opt.worlds} worlds`);
  for (const u of world.uses ?? []) say(`with the change the bag had no ${u.item} for less time in ${count((x) => x.empty[u.item] ?? 0)} of ${opt.worlds} worlds`);
  say(`About half of the worlds, or a small difference, can be luck. ${opt.worlds < 20 ? 'Try it with --worlds 20 before you believe it.' : ''}`.trim());
}
say(`\n${rows.length > 1 ? 'Both ran over the same days. ' : ''}The prices are invented, so this shows whether a change does what you expect, not what it earns in the real City. Your settings and your agent were not touched.`);
if (rows.some((r) => r.trips.length)) process.exitCode = 1;
