// piece-bench.mjs: a piece in the real slot, on the made-up City, with a clock that jumps over every wait (0.7.0). For piece-try.mjs and the self-tests.
// Import it before anything else that looks at the clock: Date.now and performance.now go by the made-up one from then on.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const real = { now: Date.now.bind(Date), mono: performance.now.bind(performance) }; let ahead = 0;
Date.now = () => real.now() + ahead; performance.now = () => real.mono() + ahead;
process.env.CITY_STARTER_TEST = '1';
export const skip = (ms) => { ahead += ms; }, clock = () => ahead;
const { makeSpend, checkConfig, DRIVER_VERSION } = await import('./driver.mjs'), P = await import('./pieces.mjs'), { madeUpCity } = await import('./made-up-city.mjs');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const READ_MS = 400, SEND_MS = 1200;   // about what the real City takes

/** One agent, its pieces and a world. pieces: { stocker: { step, settings, crystalPerDay, minutesPerHour, file } }. Returns hands to play it with.
 *  `file: undefined` = pieces/<name>/piece.mjs from `files`. `instant` in the world: the City takes no time. `read`/`send`: answer for the City (null = let it answer). */
export function bench(world, pieces, { spend: rules = {}, read = null, send = null, files = {}, tidy = true, more = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'piece-bench-')), city = madeUpCity({ connected: true, ...world }), log = [], id = world.agent.id;
  const entries = Object.fromEntries(Object.entries(pieces).map(([n, e]) => [n, { step: 'live', minutesPerHour: 60, crystalPerDay: 0, ...e, file: 'file' in e ? e.file : path.join(HERE, 'pieces', n, 'piece.mjs') }]));
  let cfg = { ...checkConfig({ pieces: entries, spend: { crystalFloor: 0, ...rules }, ...more }) }; const dayFile = path.join(dir, 'day'), today = () => fs.writeFileSync(dayFile, new Date(Date.now()).toISOString().slice(0, 10)); process.env.CITY_STARTER_DAY_FILE = dayFile; today();
  for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); }
  const b = { dir, city, log, get world() { return city.world; }, blocked: false, stop: null, sent: [], P,
    says: (piece = null) => log.filter((l) => l.event === 'piece_says' && (!piece || l.piece === piece)).map((l) => l.line), trips: () => log.filter((l) => l.event === 'piece_tripped').map((l) => l.why), turns: (n) => P.readTurns(dir, n),
    memory: (n, step = 'live') => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'pieces', n, step === 'live' ? 'memory.json' : 'memory-watch.json'), 'utf8')); } catch { return {}; } },
    set(n, e) { cfg = { ...checkConfig({ pieces: { ...cfg.pieces, [n]: { ...cfg.pieces[n], ...e } }, spend: { crystalFloor: 0, ...rules }, ...more }) }; } };
  const spend = makeSpend(dir, { wayMs: () => 180_000 });
  const make = () => P.createSlot({ version: DRIVER_VERSION, dir, who: [id], log: (l) => log.push({ t: Date.now(), ...l }), problem: () => {}, writeWhole: (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); }, testSeconds: (n, ms) => ms, spend, ahead: () => ahead, skip,
    cfg: () => cfg, fresh: () => cfg, quiet: () => !!b.quiet, stopNow: () => false, blocked: () => b.blocked, closed: () => false, ownerWaits: () => !!b.ownerWaits,
    read: async (...a) => { if (!world.instant) skip(READ_MS); const own = await read?.(b, a); return own ?? city.call(...a); }, send: async (over, ...a) => { if (!world.instant) skip(SEND_MS); b.sent.push(a); const own = await send?.(b, a); return own ?? city.call(...a); },
    worst: (i) => spend.worst(i), foodOf: () => [], refused: (r, result) => result === 'failed' || !!r.error, neverSent: () => false, floorOf: (c) => (item, have) => (c.keep?.includes(item) ? 0 : Math.max(0, have - (c.keepAtLeast?.[item] ?? 0))), sellProblem: () => null });
  let slot = make(); const bag = () => city.world.items;
  /** Serve the pieces until none of them is loading or looking. */
  b.settle = async () => { for (let i = 0; i < 50_000; i++) { today(); slot.sync(); await slot.pump(); b.between?.(b); if (!slot.busy()) return; await new Promise((ok) => setImmediate(ok)); } throw new Error('the pieces do not come to rest'); };
  /** `seconds` later on, one look at the pieces for every minute of it. */
  b.pass = async (seconds) => { for (let s = 0; s < seconds; s += 61) { skip(Math.min(61, seconds - s || 61) * 1000); await b.settle(); } };
  /** Give the agent to whoever asked, or to `name` out of the plan. What the turn came to, or null when nobody asked. */
  b.turn = async (name = null, minutes = 20) => { await b.settle(); const q = name ? null : slot.next(); if (!q && !name) return null; const n = name ?? q.name;
    const no = slot.problem(n); if (no) return { name: n, how: q ? 'ask' : 'plan', notReady: true, done: false, why: no, seconds: 0, got: {}, used: {}, cost: { crystal: 0 } };   // the driver gives it no turn either
    await slot.run(n, { ...(q ? { how: 'ask', ...q.req } : { how: 'plan', seconds: minutes * 60 }), bag: { ...bag() }, stop: () => (typeof b.stop === 'function' ? b.stop(b) : b.stop), house: async () => { today(); slot.sync(); await b.house?.(b); } }); await b.settle(); return { name: n, how: q ? 'ask' : 'plan', ...b.turns(n).at(-1) }; };
  b.asks = () => slot.next(); b.planDue = (n) => slot.planDue(n); b.status = () => slot.status(); b.keeps = () => slot.keeps();
  b.restart = async () => { slot.stop(); slot = make(); await b.settle(); };
  b.close = () => { slot.stop(); if (tidy) fs.rmSync(dir, { recursive: true, force: true }); };
  return b;
}
