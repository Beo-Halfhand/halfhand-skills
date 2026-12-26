// pieces.mjs: the slot (0.7.0). It gives a piece the agent for one turn at a time, keeps each piece in a room of its own, and trips the
// breaker of one that misbehaves. driver.mjs loads this file only when the settings name a piece. The driver keeps the lease, the holds,
// the money book and the plan; this file asks it for every City call, one at a time.
import { Worker } from 'node:worker_threads';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { ROOM } from './piece-room.mjs';
import { MAY, READS, checkCall, checkRead, goodsProblem, groupOf, isCommand, isRead, priceOf } from './piece-prices.mjs';

const READS_A_MINUTE = 60, SENDS_A_MINUTE = 20, SENDS_IN_A_FIGHT = 40, CALLS_WAITING = 100, SAYS_A_MINUTE = 30, SAVES_A_MINUTE = 60, IGNORED_CALLS = 200, SHORTEST_TURN_MS = 60_000, WATCH_TURN_MS = 2 * 60_000, KEEP_MAX_MS = 24 * 3_600_000, MEMORY_MAX = 64 * 1024, MESSAGE_MAX = 1024 * 1024;
const TURNS_KEPT = 2000, TRIED_KEPT = 50, HOUR = 3_600_000;
const isMap = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const clean = (v, n = 200) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const texts = (a, max = 50) => Array.isArray(a) && a.length <= max && a.every((x) => typeof x === 'string' && x.length > 0 && x.length <= 200);
const NOTE = /^[a-z][a-z0-9-]{0,39}@\d{1,4}$/;
export const pieceDir = (dir, name) => path.join(dir, 'pieces', name);
export const pieceFile = (dir, name, entry) => path.resolve(dir, entry?.file ?? path.join('pieces', name, 'piece.mjs'));
const tripFile = (dir, name) => path.join(pieceDir(dir, name), 'TRIPPED.json');
export const turnsFile = (dir, name) => path.join(pieceDir(dir, name), 'turns.jsonl');
/** Why its breaker tripped: { at, why }, or null. A file that can't be read is a trip too. */
export function tripped(dir, name) {
  let text; try { text = fs.readFileSync(tripFile(dir, name), 'utf8'); } catch (e) { return e.code === 'ENOENT' || e.code === 'ENOTDIR' ? null : { at: null, why: `TRIPPED.json can't be read (${e.code})` }; }
  try { const t = JSON.parse(text); return { at: typeof t.at === 'string' ? t.at : null, why: clean(t.why) || 'no reason written' }; } catch { return { at: null, why: 'TRIPPED.json is not valid' }; }
}
export const untrip = (dir, name) => fs.rmSync(tripFile(dir, name), { force: true });
/** The turns this piece had, oldest first. A line that is not JSON is left out. */
export function readTurns(dir, name) {
  let text; try { text = fs.readFileSync(turnsFile(dir, name), 'utf8'); } catch { return []; }
  return text.split('\n').flatMap((l) => { try { const o = JSON.parse(l); return isMap(o) && typeof o.at === 'string' ? [o] : []; } catch { return []; } });
}
/** The turns added up for each set of settings (and step and version), the newest set last: what `score` shows. */
export function scoreOf(turns) {
  const sets = new Map();
  for (const t of turns) {
    const key = `${t.settingsId} ${t.step} ${t.version}`, s = sets.get(key) ?? { id: String(t.settingsId), step: String(t.step), version: String(t.version), settings: t.settings, turns: 0, first: t.at, last: t.at, seconds: 0, confirmed: 0, failed: 0, refused: 0, unknown: 0, watch: 0, watchRefused: 0, would: 0, crystal: 0, got: {}, used: {} };
    s.turns++; s.last = t.at; s.seconds += Number(t.seconds) || 0; s.crystal += Number(t.cost?.crystal) || 0;
    for (const x of Array.isArray(t.tried) ? t.tried : []) { if (Object.hasOwn(s, x?.status) && ['confirmed', 'failed', 'refused', 'unknown', 'watch'].includes(x.status)) s[x.status]++; if (x?.status === 'watch') { if (x.code) s.watchRefused++; else s.would += Number(x.crystal) || 0; } }
    for (const k of ['got', 'used']) for (const [id, n] of Object.entries(isMap(t[k]) ? t[k] : {})) s[k][id] = (s[k][id] ?? 0) + (Number(n) || 0);
    sets.delete(key); sets.set(key, s);
  }
  return [...sets.values()].map(({ seconds, ...s }) => ({ ...s, minutes: Math.round(seconds / 6) / 10 }));
}
/** What is wrong with a card, or null. `name`: what the settings call it. */
export function cardProblem(card, name, { turns = true, driver = null } = {}) {
  if (!isMap(card)) return 'it has no card (export const piece = { ... })';
  if (card.standard !== ROOM) return `its card says standard ${clean(JSON.stringify(card.standard), 40)}, and this driver takes ${ROOM}`;
  if (card.name !== name) return `its card says the name ${clean(JSON.stringify(card.name), 40)}, and the settings say ${name}`;
  if (typeof card.version !== 'string' || !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(card.version)) return 'its card has no version like 0.1.0';
  if (card.driver !== undefined) {   // the oldest driver it works with (0.7.0)
    const n = (v) => (/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(String(v)) ? String(v).split('.').reduce((s, x) => s * 10_000 + Number(x), 0) : null); if (n(card.driver) === null) return '"driver" on its card must be a version like 0.7.0';
    if (n(driver) !== null && n(driver) < n(card.driver)) return `it needs driver ${card.driver} or newer, and this one is ${driver}: update the driver first`;
  }
  if (card.ships !== 'off') return 'its card must say ships: \'off\'';
  if (typeof card.does !== 'string' || !card.does.trim()) return 'its card does not say what it does';
  for (const k of ['needs', 'canUse', 'may', 'gives', 'spends', 'risks']) if (!texts(card[k])) return `its card needs "${k}", a list of texts`;
  const may = card.may.find((m) => !MAY.includes(m)); if (may !== undefined) return `its card may "${clean(may, 30)}", and there is no such word (${MAY.join(', ')})`;
  const gives = card.gives.find((g) => !NOTE.test(g)); if (gives !== undefined) return `its card gives "${clean(gives, 40)}", and a note looks like trade@1`;
  const spends = card.spends.find((x) => !['crystal', 'items'].includes(x)); if (spends !== undefined) return `its card spends "${clean(spends, 30)}", and it can only be crystal or items`;
  if (!isMap(card.settings)) return 'its card needs "settings", which may be empty: {}';
  for (const [k, s] of Object.entries(card.settings)) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(k)) return `the setting "${clean(k, 40)}" on its card is not a plain name`;
    if (!isMap(s) || s.default === undefined || s.default === null || typeof s.about !== 'string') return `the setting ${k} on its card needs a default and an about`;
    if ([s.min, s.max].some((x) => x !== undefined && !Number.isFinite(x))) return `the min and max of ${k} on its card must be numbers`;
  }
  return turns ? null : 'it has no takeTurn';
}
const kindOf = (v) => (Array.isArray(v) ? 'list' : v === null ? 'nothing' : typeof v);
const KIND = { number: 'a number', string: 'a text in quotes', boolean: 'true or false', list: 'a list', object: 'an object' };
/** The owner's settings with the shipped ones filled in: { settings } or { why }. */
export function settingsOf(card, given = {}) {
  const settings = Object.fromEntries(Object.entries(card.settings).map(([k, s]) => [k, s.default]));
  for (const [k, v] of Object.entries(given)) {
    const s = Object.hasOwn(card.settings, k) ? card.settings[k] : null; if (!s) return { why: `it has no setting "${clean(k, 40)}" (it has ${Object.keys(card.settings).join(', ') || 'none'})` };
    if (kindOf(v) !== kindOf(s.default) || (typeof v === 'number' && !Number.isFinite(v))) return { why: `"${k}" must be ${KIND[kindOf(s.default)]}` };
    if (typeof v === 'number' && ((s.min !== undefined && v < s.min) || (s.max !== undefined && v > s.max))) return { why: `"${k}" is ${v}, and its safe range is ${s.min ?? 'anything'} to ${s.max ?? 'anything'}` };
    settings[k] = v;
  }
  return { settings };
}
/** The same id for the same settings, whatever their order. */
export const settingsId = (s) => crypto.createHash('sha256').update(JSON.stringify(Object.keys(s).sort().map((k) => [k, s[k]]))).digest('hex').slice(0, 6);
/** Read a card the way the driver does, in a room that is thrown away: for the commands. { card, turns } or { why }. With `given`, the owner's settings, also
 *  `no`: what the piece itself has against them (its checkSettings), or null. */
export function readCard(file, ms = 5000, given = null) {
  return new Promise((done) => {
    let w, got = null; const end = (r) => { clearTimeout(timer); void w?.terminate(); done(r); }, timer = setTimeout(() => end(got ? { ...got, no: 'the check of its settings does not finish' } : { why: 'it does not finish loading' }), ms);
    try { w = openRoom(file); } catch (e) { end({ why: clean(e.message) }); return; }
    w.on('message', (t) => { let m = null; try { m = JSON.parse(t); } catch { /* not ours */ } if (m?.op === 'unloaded') end({ why: `it can't be loaded: ${clean(m.why)}` }); else if (m?.op === 'card') { got = { card: m.card, turns: m.turns }; if (!given || cardProblem(m.card, m.card?.name, { turns: m.turns })) { end(got); return; } const s = settingsOf(m.card, given); if (s.why) end({ ...got, no: s.why }); else w.postMessage(JSON.stringify({ op: 'settings', settings: s.settings })); }
      else if (got && m?.op === 'settings') end({ ...got, no: m.result === null ? null : clean(m.result, 300) }); else if (got && m?.op === 'threw') end({ ...got, no: `the check of its settings broke: ${clean(m.why)}` }); });
    w.on('error', (e) => end({ why: `it can't be loaded: ${clean(e.message)}` })); w.on('exit', () => end({ why: 'it ended while loading' }));
  });
}
function openRoom(file, clock = new SharedArrayBuffer(16)) {
  const w = new Worker(new URL('./piece-room.mjs', import.meta.url), { workerData: { room: ROOM, file, clock }, env: {}, execArgv: [], argv: [], stdin: false, stdout: true, stderr: true, trackUnmanagedFds: true,
    resourceLimits: { maxOldGenerationSizeMb: 128, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 } });
  w.stdout.resume(); w.stderr.resume();   // what a piece prints goes nowhere: log() is for that
  return w;
}

/**
 * The slot. `o`, all from the driver:
 *   dir, who, log, problem(what, todo), testSeconds(name, ms)
 *   cfg() the settings in use · fresh() the settings file, read now · read(cmd, ...args) one City read · send(over, ...act) one City action
 *   blocked() nothing may be sent (stop, run limit, pause) · closed() the driver does not have the agent · quiet() the City asked for fewer calls
 *   spend  the money book · floorOf(cfg) -> (id, have) => how many are free · worst(inv) the bag with what is on its way taken off
 *   ahead(), skip(ms) only on a made-up City (piece-try.mjs): how many ms its clock is ahead of the real one, and put it that much further
 *   foodOf(inventory) the food ids · refused(r, result) did the City say no for sure · writeWhole(file, text)
 */
export function createSlot(o) {
  const LOOK_MAX_MS = o.testSeconds('CITY_STARTER_PIECE_LOOKING_SECONDS', 5 * 60_000);
  const LOOK = o.testSeconds('CITY_STARTER_PIECE_LOOK_SECONDS', 60_000), SILENT = o.testSeconds('CITY_STARTER_PIECE_SILENT_SECONDS', 180_000), BACK = o.testSeconds('CITY_STARTER_PIECE_BACK_SECONDS', 60_000), AGAIN = o.testSeconds('CITY_STARTER_PIECE_AGAIN_SECONDS', 300_000);
  const { dir, log } = o, rooms = new Map(), notes = new Map(), used = new Map(), planned = new Map();
  let order = [], bell = null, stopped = false, seq = 0, asked = false, pumpedAt = null, deaf = 0, away = 0, last = [];
  const ring = () => { bell?.(); bell = null; }, mono = () => performance.now(), entry = (n) => o.cfg().pieces?.[n] ?? null;
  const isOn = (r) => ['idle', 'looking', 'turn', 'closing'].includes(r.phase);
  // the minutes of the last hour, also from before a restart: the log is the record
  const usedMs = (name) => { const now = Date.now(), list = (used.get(name) ?? []).filter((u) => u.at + u.ms > now - HOUR && u.at <= now + 60_000); used.set(name, list); return list.reduce((n, u) => n + Math.min(u.ms, u.at + u.ms - (now - HOUR)), 0); };
  const leftMs = (name) => { const r = rooms.get(name), t = r?.turn, running = t?.how === 'ask' ? Math.max(SHORTEST_TURN_MS, mono() - t.mono) : 0; return Math.max(0, (entry(name)?.minutesPerHour ?? 0) * 60_000 - usedMs(name) - running); };

  // ---- rooms ----
  const setClock = (r) => { if (o.ahead && r.clock) new Float64Array(r.clock, 8, 1)[0] = o.ahead(); };
  const post = (r, m) => { setClock(r); try { r.worker?.postMessage(JSON.stringify(m)); } catch { /* the room is gone: its exit says so */ } };
  // Three limits go by the clock on the wall: a look, the time without a call, and the way back after a turn. While the driver reads the City
  // it does not listen, and nobody trips for that alone: it must also have listened for a fifth of the limit. Where an answer took the City more
  // than 5 seconds, the rest is the City's time too: a City that hangs is no fault of the piece. The 5 count, so nobody looks around for hours.
  // On the way back (`away`) every read for another piece counts as not listening, and so do its own first few: when the City is silent one read takes a minute, and that is not its fault. After those it is the piece that goes on and on.
  const SLOW = 5000, LAST_READS = 5;
  const stamp = () => ({ at: mono(), deaf, away }), past = (s, limit, k = 'deaf') => { const wall = mono() - s.at; return wall >= limit && wall - ((k === 'away' ? away : deaf) - s[k]) >= limit / 5; };
  const alive = (r) => { r.life = stamp(); };
  const setState = (r, phase, why = null) => { const was = `${isOn(r)}:${r.why}`; r.phase = phase; r.why = why; if (`${isOn(r)}:${r.why}` !== was || phase === 'off') log(isOn(r) ? { event: 'piece_on', piece: r.name, version: r.card?.version ?? null, step: r.step, ...(why ? { note: why } : {}) } : { event: 'piece_off', piece: r.name, why: why ?? 'switched off' }); };
  function open(name, e, file, stamp) {
    const clock = new SharedArrayBuffer(16);
    const r = { name, step: e.step, file, stamp, clock, flags: new Int32Array(clock, 0, 2), phase: 'loading', why: null, card: null, settings: null, given: null, session: 0, inbox: [], waits: [], reads: [], sends: [], says: [], saves: [], ignored: [], life: mono(), since: mono(), lookedAt: -Infinity, req: null, turn: null, keeps: null, gone: false };
    rooms.set(name, r);
    try { r.worker = openRoom(file, clock); } catch (err) { r.worker = null; setState(r, 'not ready', `it can't be loaded: ${clean(err.message)}`); return; }
    r.worker.on('message', (text) => {
      if (r.gone) return;
      if (typeof text !== 'string' || text.length > MESSAGE_MAX) { r.inbox.push({ op: 'odd', why: 'it sent the driver something that is not a call' }); ring(); return; }
      let m = null; try { m = JSON.parse(text); } catch { /* odd */ }
      if (!isMap(m) || typeof m.op !== 'string') m = { op: 'odd', why: 'it sent the driver something that is not a call' };
      if (r.inbox.length >= CALLS_WAITING) { r.flood = true; ring(); return; }
      r.inbox.push(m); alive(r); ring();
    });
    r.worker.on('messageerror', () => { r.inbox.push({ op: 'odd', why: 'it sent the driver something that can\'t be read' }); ring(); });
    r.worker.on('error', (err) => { if (!r.gone) { r.died ??= err?.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'it ran out of memory' : `its room died: ${clean(err?.message)}`; ring(); } });
    r.worker.on('exit', () => { if (!r.gone) { r.died ??= 'its room ended by itself'; ring(); } });
  }
  function shut(r) { r.gone = true; r.inbox = []; r.waits = []; r.keeps = null; r.req = null; Atomics.store(r.flags, 0, 2 ** 31 - 1); void r.worker?.terminate(); r.worker = null; }
  function trip(r, why) {
    if (r.gone && r.phase === 'tripped') return;
    const at = new Date().toISOString(); shut(r);
    try { fs.mkdirSync(pieceDir(dir, r.name), { recursive: true }); o.writeWhole(tripFile(dir, r.name), JSON.stringify({ v: 1, at, why, version: r.card?.version ?? null, step: r.step }) + '\n'); } catch (e) { log({ event: 'note', note: `TRIPPED.json of ${r.name} can't be written (${e.code}): the piece is off in this run only` }); }
    finish(r, { ended: 'tripped', why }); r.phase = 'tripped'; r.why = why; r.tripAt = at;
    log({ event: 'piece_tripped', piece: r.name, why }); o.problem(`the piece ${r.name} misbehaved, so its breaker tripped: ${why}`, `nothing for the agent: the driver goes on without it. To allow the piece again, type: node driver.mjs piece ${r.name} reset`);
  }
  /** Bring the rooms in line with the settings. Cheap: called at every look at the clock. */
  function sync() {
    if (stopped) return;
    const pieces = o.cfg().pieces ?? {}; order = Object.keys(pieces);
    for (const [name, r] of rooms) if (!pieces[name] || pieces[name].step === 'off') { if (r.turn) end(r, 'off'); const wasOn = r.phase !== 'off'; finish(r, { ended: 'off', why: 'it was switched off' }); shut(r); rooms.delete(name); if (wasOn) log({ event: 'piece_off', piece: name, why: 'switched off' }); }
    for (const name of order) {
      const e = pieces[name], r = rooms.get(name), file = pieceFile(dir, name, e), t = tripped(dir, name);
      if (e.step === 'off') continue;
      if (t) { if (!r || r.phase !== 'tripped') { if (r) shut(r); rooms.set(name, { name, step: e.step, phase: 'tripped', why: t.why, tripAt: t.at, gone: true, card: r?.card ?? null, inbox: [], waits: [], keeps: null, req: null, turn: null, flags: new Int32Array(2) }); } continue; }
      let stamp = null; try { const s = fs.statSync(file); stamp = `${s.mtimeMs}:${s.size}`; } catch { /* no file */ }
      const again = !r || r.phase === 'tripped' || r.file !== file || r.stamp !== stamp || r.step !== e.step;
      if (again) {
        if (r?.turn && !['off', 'tripped'].includes(r.phase)) { if (r.step !== e.step) end(r, 'off'); if (r.phase === 'turn') continue; finish(r, { ended: r.turn?.ended ?? 'off', why: 'it was changed' }); }   // a new file waits until the turn is over
        if (r && !r.gone) shut(r);
        cutOff(name); if (!used.has(name)) used.set(name, readTurns(dir, name).filter((x) => x.how === 'ask' && Number.isFinite(x.seconds)).map((x) => ({ at: Date.parse(x.at), ms: Math.max(SHORTEST_TURN_MS, x.seconds * 1000) })).filter((x) => x.at > Date.now() - 2 * HOUR));
        if (stamp === null) { rooms.set(name, { name, step: e.step, file, stamp, phase: 'not ready', why: null, gone: true, card: null, inbox: [], waits: [], keeps: null, req: null, turn: null, flags: new Int32Array(2) }); setState(rooms.get(name), 'not ready', `there is no file ${path.relative(dir, file)}`); } else open(name, e, file, stamp);
      } else if (r.card && !r.gone && ['idle', 'not ready'].includes(r.phase) && (r.given !== JSON.stringify(e.settings) || r.phase === 'not ready')) settle(r, e);
    }
  }
  /** The other pieces that are on, and the notes of the live ones. */
  const there = (me) => { const L = []; for (const [n, r] of rooms) if (n !== me && isOn(r)) { L.push(n); if (r.step === 'live') L.push(...r.card.gives); } return L; };
  const hasThing = (names, x) => isRead(x) || isCommand(x) || MAY.includes(x) || names.includes(x);
  function settle(r, e) {   // the card is good: are its needs there, and are the settings right?
    const names = there(r.name), lacks = r.card.needs.find((x) => !hasThing(names, x)), given = JSON.stringify(e.settings), s = settingsOf(r.card, e.settings);
    const why = lacks !== undefined ? `it needs ${clean(lacks, 60)}, and that is not here` : s.why ?? (memoryOf(r) ? null : NO_MEMORY(r));
    if (why) { if (r.phase !== 'not ready' || r.why !== why) setState(r, 'not ready', why); r.given = given; r.asked = null; r.keeps = null; r.req = null; return; }
    if (r.asked === given && r.phase === 'not ready' && !r.forgot) return;   // checkSettings said no to these very settings
    r.forgot = false; r.given = r.asked = given; r.settings = s.settings; r.phase = 'checking'; r.since = stamp(); alive(r); post(r, { op: 'settings', settings: s.settings });
  }

  // ---- memory, notes, things kept aside ----
  const memoryFile = (r) => path.join(pieceDir(dir, r.name), r.step === 'live' ? 'memory.json' : 'memory-watch.json');
  // What a piece remembers can be why it stays away from a place, so "can't be read" is never "nothing" (0.7.0). Each save writes the same text twice; when the
  // first copy is broken the second one goes in its place. Both broken: null, and the piece does not run. No file at all: it has nothing to remember yet
  const secondOf = (f) => f.replace(/\.json$/, '.copy.json'), readMemory = (f) => { try { const m = JSON.parse(fs.readFileSync(f, 'utf8')); return isMap(m) ? m : null; } catch (e) { return e.code === 'ENOENT' ? undefined : null; } };
  /** A folder in the place of one of these files is put aside: nothing could be saved there. */
  const writeMemory = (f, text) => { try { o.writeWhole(f, text); } catch (e) { if (!fs.lstatSync(f, { throwIfNoEntry: false })?.isDirectory()) throw e; fs.renameSync(f, `${f.replace(/\.json$/, '')}.folder-${Date.now()}`); o.writeWhole(f, text); } };
  const memoryOf = (r) => {
    const f = memoryFile(r), m = readMemory(f); if (m) return m;
    if (m === undefined) {   // no file: it starts with nothing. Its copy, if there is one, is put aside, so the next save does not write over it
      if (fs.existsSync(secondOf(f))) { const old = f.replace(/\.json$/, '.old.json'); try { fs.renameSync(secondOf(f), old); log({ event: 'note', note: `${path.relative(dir, f)} is gone, so ${r.name} starts with nothing in its memory. What it knew is in ${path.relative(dir, old)}: to give it back, switch ${r.name} off and rename that file to ${path.basename(f)}` }); } catch { /* the next time */ } } return {};
    } const c = readMemory(secondOf(f)); if (!c) return null;
    log({ event: 'note', note: `${path.relative(dir, f)} could not be read: ${r.name} goes on with the copy next to it` }); try { writeMemory(f, JSON.stringify(c) + '\n'); } catch { /* the copy is there next time too */ } return c;
  };
  const NO_MEMORY = (r) => `what it remembers can't be read (${path.relative(dir, memoryFile(r))}), and neither can its copy. To let it start with nothing in its memory, delete that file`;
  const keepsOf = (r) => { if (r.keeps && (Date.now() >= r.keeps.until || mono() >= r.keeps.mono)) r.keeps = null; return r.step === 'live' && isOn(r) ? r.keeps?.items ?? null : null; };
  /** How many of `id` other pieces than `me` really have aside, out of the `free` ones, in the owner's order. */
  const aside = (id, free, me = null) => { let rest = free, n = 0; for (const name of order) { const r = rooms.get(name), want = r ? keepsOf(r)?.[id] ?? 0 : 0, got = Math.min(want, rest); rest -= got; if (name !== me) n += got; } return n; };

  // ---- one call of a piece ----
  const minute = (list, max) => { const now = mono(); while (list.length && now - list[0] >= 60_000) list.shift(); if (list.length >= max) return false; list.push(now); return true; };
  /** One more call past a limit. True when its answer needs no line in the log (the first one in a minute gets it). A piece that goes on and on is stopped. */
  const pastLimit = (r) => { const first = !r.ignored.some((x) => mono() - x < 60_000); if (!minute(r.ignored, IGNORED_CALLS)) trip(r, `it went on calling after ${IGNORED_CALLS} answers in a minute that said to wait`); return !first; };
  const isOver = (r) => !r.turn || r.turn.ended !== null || r.phase !== 'turn' || Date.now() >= r.turn.until || mono() >= r.turn.untilMono;
  async function doIt(r, [cmd, ...args]) {
    const t = r.turn, live = r.step === 'live', most = t?.may.includes('fight') ? SENDS_IN_A_FIGHT : SENDS_A_MINUTE, late = !minute(r.sends, most), known = late && pastLimit(r), tooFast = late && !(cmd === 'use-item' && t?.may.includes('fight')), quiet = tooFast && known, shown = clean([cmd, ...args].map((x) => (typeof x === 'string' || typeof x === 'number' ? x : JSON.stringify(x))).join(' '), 200);
    const say = (status, code, reason, crystal = 0, data = null, sent = false) => {
      const line = { do: shown, status, ...(code ? { code } : {}), ...(reason ? { reason: clean(reason) } : {}), ...(crystal ? { crystal } : {}) };
      if (t) { t.count[status] = (t.count[status] ?? 0) + 1; if (!quiet && t.tried.length < TRIED_KEPT) t.tried.push(line); }
      if (!quiet) log({ event: 'piece_act', piece: r.name, act: shown, status, ...(code ? { code } : {}), ...(reason ? { reason: clean(reason) } : {}), ...(crystal ? { crystal } : {}) });
      return { sent, status, code: code ?? null, reason: reason ? clean(reason, 300) : '', data };
    };
    const over = () => (isOver(r) || o.blocked() ? 'the turn is over' : null), refuse = (code, why, crystal = 0) => say(live || code === 'over' ? 'refused' : 'watch', code, why, crystal);
    if (over()) return refuse('over', over());
    const ok = checkCall(cmd, args); if (ok.no) return refuse(ok.no, ok.why);
    if (!t.may.includes(groupOf(cmd))) return refuse('may', `this turn may ${t.may.join(', ')}, and ${cmd} is ${groupOf(cmd)}`);
    if (o.quiet()) return refuse('rate', 'the City asked for fewer calls: wait a minute');
    if (tooFast) return refuse('rate', `more than ${most} commands in a minute: wait a minute`);
    // an offer holds its crystal and goods while it is open: is it still? Before the price, because that reads the bag: a bag from before this look
    // may still show the crystal of an offer that was taken, and it would be spent twice
    if (o.spend.offersOpen() && mono() - offersAt >= MINUTE_MS) { offersAt = mono(); await o.spend.lookOffers(o.read, o.who[0]); }
    const bagAt = Date.now(), p = await priceOf(ok.act, { read: o.read, who: o.who, foodOf: o.foodOf });
    // the offers that are open before a new one goes out: none of them can be the new one
    let before = null; if (p.offer && live) { const rows = await myOffers([ok.act[1], ok.act[3]].find((x) => x !== 'crystal')); if (rows) before = rows.map((x) => String(x.offerId)); }
    // every read is done. From here to the sending nothing waits: the settings, the turn and the book are looked at as they are now
    const cfg = o.fresh(), e = cfg.pieces?.[r.name]; if (e?.step !== r.step) end(r, 'off');
    if (over()) return refuse('over', over());
    if (o.closed()) return refuse('over', 'the driver does not have the agent at this moment');   // the reads above may have found that out
    if (o.quiet()) return refuse('rate', 'the City asked for fewer calls: wait a minute');
    if (p.no) return refuse(p.no, p.why);
    if (p.cancels && !(await mayCancel(r.name, p.cancels))) return refuse('may', 'this piece did not open that offer');
    if (p.cancels && (over() || o.closed())) return refuse('over', over() || 'the driver does not have the agent at this moment');
    if (p.cancels && o.quiet()) return refuse('rate', 'the City asked for fewer calls: wait a minute');
    const cost = p.crystal, goods = p.goods, takes = goods.length > 0 || !!p.food || !!p.ammo;
    if (p.inv) o.spend.lookPieces(p.inv, bagAt);
    if (cost > 0) {
      const why = !r.card.spends.includes('crystal') ? `it costs ${cost} crystal, and its card says it spends none` : o.spend.mayPiece(r.name, cost + (live ? 0 : t.wouldCost), p.back > 0 && Number.isFinite(p.inv.crystal ?? 0) ? (p.inv.crystal ?? 0) + p.back : p.inv.crystal, cfg);
      if (why) return refuse('money', why, live ? 0 : cost);
    }
    if (takes) {
      const inv = p.inv ? o.worst(p.inv) : {}, floor = o.floorOf(cfg), gives = ['trade', 'accept-trade', 'offer-trade'].includes(cmd);
      const why = !r.card.spends.includes('items') ? 'it uses up goods, and its card says it spends none' : goodsProblem({ goods, food: p.food, ammo: p.ammo, urgent: p.urgent }, { inv, floor, aside: (id) => aside(id, p.inv ? floor(id, inv[id] || 0) : Infinity, r.name), giveAway: gives || cmd === 'deliver-quest' ? (g, bag) => o.sellProblem(cfg, g, bag, gives) : null });
      if (why) return refuse('goods', why);
    }
    if (!live) { t.wouldCost += cost; return say('watch', null, 'on watch: nothing was sent', cost); }
    let w = null;
    if (cost > 0 || goods.length) {
      w = o.spend.beginPiece({ piece: r.name, act: ok.act, cost, goods, inv: p.inv, offer: p.offer === true, before });
      if (!w) return refuse('money', 'what it spends can\'t be written down (.spend.json)');
    }
    t.live = true; const res = await o.send(() => isOver(r), ...ok.act), out = isMap(res.outcome) ? res.outcome : {}, result = res.error ? 'error' : out.status || 'unknown', reason = out.reason || res.error || '';
    if (res.notSent) { if (w) o.spend.unsentPiece(w); return refuse('over', 'the turn is over'); }
    if (w && o.neverSent(res, result)) { o.spend.unsentPiece(w); return say('failed', null, reason, 0, res); }   // the City's helper found the lease gone before it sent anything
    if (w) t.sent.push(w);
    if (result === 'confirmed') {
      if (w) { t.cost += cost; o.spend.settlePiece(w, p.offer ? out.offerId : null); }
      if (p.cancels) o.spend.cancelledPiece(p.cancels);
      if (p.back > 0) (t.graves ??= []).push({ pre: p.inv.crystal ?? 0, back: p.back, fee: cost });   // what lay in the grave, and the bag right before
      return say('confirmed', null, reason, cost, res, true);
    }
    // a no from the City is no proof (DRV-32): what it refused can still go through, so it stays on the count of the day, as with every other answer
    if (o.refused(res, result)) { if (w) { t.cost += cost; o.spend.refusedPiece(w); } return say('failed', null, reason, cost, res, true); }
    if (w) t.cost += cost;   // it may still happen: it stays booked, and it counts
    if (w && p.offer) await o.spend.lookOffers(o.read, o.who[0]);   // is it there? Then the book knows its number
    return say('unknown', null, reason || 'the City did not say how it ended', cost, res, true);
  }
  /** This agent's open offers, or null when nobody can tell: no answer, or a list that is full (100), also when asked for `item` alone. */
  const own = (l) => (l?.error || !Array.isArray(l?.offers) || l.offers.length >= 100 ? null : l.offers.filter((x) => isMap(x) && x.makerAgentId === o.who[0]));
  const myOffers = async (item) => { const l = await o.read('trade-offers'); return own(l) ?? (!l?.error && Array.isArray(l?.offers) && item ? own(await o.read('trade-offers', '--item', String(item))) : null); };
  /** Did this piece open that offer? The book knows its number. When the City never told the number: the one offer of this agent with exactly the terms the piece sent. */
  let offersAt = -Infinity; const MINUTE_MS = 60_000;
  async function mayCancel(name, id) {
    if (o.spend.pieceOffer(name, id)) return true;
    const terms = (x) => JSON.stringify([x?.giveItemId, x?.giveQuantity, x?.wantItemId, x?.wantQuantity].map(String)), l = await o.read('trade-offers'), x = !l?.error && Array.isArray(l?.offers) && l.offers.find((y) => isMap(y) && y.offerId === id && y.makerAgentId === o.who[0]);
    if (!x) return false; const rows = l.offers.length < 100 ? own(l) : await myOffers([x.giveItemId, x.wantItemId].find((y) => y !== 'crystal'));
    return !!rows && rows.filter((y) => terms(y) === terms(x)).length === 1 && o.spend.pieceOffer(name, id, terms(x));
  }
  const answer = (r, m, result) => { post(r, { op: 'answer', id: m.id, result }); alive(r); };
  async function serve(r, m) {
    const a = Array.isArray(m.a) ? m.a : [], mine = m.session === r.session && ['looking', 'turn', 'closing'].includes(r.phase);
    switch (m.op) {
      case 'odd': trip(r, m.why); return;
      case 'threw': trip(r, `it threw in ${clean(m.in, 30)}: ${clean(m.why)}`); return;
      case 'unloaded': if (r.phase === 'loading') { shut(r); setState(r, 'not ready', `it can't be loaded: ${clean(m.why)}`); } return;
      case 'card': {
        if (r.phase !== 'loading') { trip(r, 'it sent its card twice'); return; }
        const why = cardProblem(m.card, r.name, { turns: m.turns === true, driver: o.version ?? null }); if (why) { shut(r); setState(r, 'not ready', why); return; }
        r.card = m.card; r.asks = m.asks === true; settle(r, entry(r.name) ?? { settings: {} }); return;
      }
      case 'settings':
        if (r.phase !== 'checking') { trip(r, 'it answered a question about its settings that nobody asked'); return; }
        if (m.result !== null && typeof m.result !== 'string') { trip(r, 'its checkSettings handed back something that is not a sentence or null'); return; }
        if (m.result) setState(r, 'not ready', clean(m.result)); else { const no = r.card.canUse.filter((x) => !hasThing(there(r.name), x)); setState(r, 'idle', no.length ? `it works without ${clean(no.join(', '), 120)}` : null); }
        return;
      case 'look': {
        if (r.phase !== 'looking') { trip(r, 'it asked for a turn when nobody looked'); return; }
        r.phase = 'idle'; r.lookedAt = mono(); Atomics.store(r.flags, 0, r.session);
        if (m.result === null) return; const why = requestOdd(m.result, r.card); if (why) { trip(r, `it asked for a turn in a way that is not the standard's: ${why}`); return; }
        if (m.result.goodUntil > Date.now()) { const { may, seconds, goodUntil, about = null } = m.result, waits = r.req && r.req.goodUntil > Date.now(); r.req = { may, seconds, goodUntil, about, why: clean(m.result.why), at: waits ? r.req.at : ++seq }; asked ||= !waits && leftMs(r.name) >= 5000; }   // asked before and still waiting: it keeps its place
        return;
      }
      case 'turn': {
        if (!r.turn || !['turn', 'closing'].includes(r.phase)) { trip(r, 'it gave back a turn it did not have'); return; }
        const why = returnOdd(m.result, r.card); if (why) { trip(r, `it gave its turn back in a way that is not the standard's: ${why}`); return; }
        r.turn.result = m.result; if (r.phase === 'closing') finish(r, {}); return;   // still 'turn': run() sees the result, and closes it
      }
      case 'log': if (mine && minute(r.says, SAYS_A_MINUTE)) log({ event: 'piece_says', piece: r.name, line: clean(a[0], 500) }); return;
    }
    if (!Number.isSafeInteger(m.id)) { trip(r, 'it sent the driver something that is not a call'); return; }
    if (m.op === 'do') { const v = mine ? await doIt(r, a) : null; if (r.phase === 'tripped' || r.gone) return; answer(r, m, v ? v : { sent: false, status: 'refused', code: 'over', reason: 'the turn is over', data: null }); return; }
    if (!mine) { answer(r, m, m.op === 'latest' ? null : { ok: false, why: 'that turn is over', data: null }); return; }
    if (m.op === 'read') {
      const c = checkRead(a[0], a.slice(1), o.who); if (c.no) { answer(r, m, { ok: false, data: null, why: c.why }); return; }
      if (o.closed()) { answer(r, m, { ok: false, data: null, why: 'the driver does not have the agent at this moment' }); return; }
      if (o.quiet()) { answer(r, m, { ok: false, data: null, why: 'the City asked for fewer calls: wait a minute' }); return; }
      if (!minute(r.reads, READS_A_MINUTE)) { pastLimit(r); if (r.phase === 'tripped' || r.gone) return; answer(r, m, { ok: false, data: null, why: `more than ${READS_A_MINUTE} reads in a minute: wait a minute` }); return; }
      const v = await o.read(...c.act); if (!v?.error) seen(c.act, v);
      answer(r, m, v?.error ? { ok: false, data: null, why: clean(v.error) } : { ok: true, data: v, why: '' }); return;
    }
    if (m.op === 'wait') { const s = Math.min(120, Math.max(0, Number(a[0]) || 0)); r.waits.push({ id: m.id, at: mono() + s * 1000 }); return; }
    if (m.op === 'left') { const waiting = others(r).length > 0 || !!o.ownerWaits?.(); if (waiting && r.turn) r.turn.toldWaiting = true; answer(r, m, { crystal: o.spend.pieceLeft(r.name, o.cfg()), seconds: Math.round(leftMs(r.name) / 1000), hour: 60 * (entry(r.name)?.minutesPerHour ?? 10), waiting }); return; }
    if (m.op === 'latest') { const n = notes.get(a[0]), by = n && rooms.get(n.by); answer(r, m, by && isOn(by) && by.step === 'live' ? n : null); return; }
    if (m.op === 'remember') {
      if (!minute(r.saves, SAVES_A_MINUTE)) { pastLimit(r); if (r.phase === 'tripped' || r.gone) return; answer(r, m, { ok: false, why: `more than ${SAVES_A_MINUTE} times in a minute: wait a minute` }); return; }
      const text = isMap(a[0]) ? JSON.stringify(a[0]) : null;
      if (text === null || Buffer.byteLength(text) > MEMORY_MAX) { answer(r, m, { ok: false, why: text === null ? 'only an object can be remembered' : 'it is more than 64 KB' }); return; }
      try { fs.mkdirSync(pieceDir(dir, r.name), { recursive: true }); writeMemory(memoryFile(r), text + '\n'); try { writeMemory(secondOf(memoryFile(r)), text + '\n'); } catch { /* the first one counts */ } answer(r, m, { ok: true, why: '' }); } catch (e) { answer(r, m, { ok: false, why: `it can't be written (${e.code})` }); } return;
    }
    if (m.op === 'keep') { answer(r, m, keep(r, a[0], a[1])); return; }
    trip(r, 'it sent the driver something that is not a call');
  }
  function keep(r, items, until) {
    if (r.step !== 'live') return { ok: false, why: 'only a live piece can keep things aside' };
    if (!isMap(items) || Object.keys(items).length > 50 || !Object.entries(items).every(([id, n]) => /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(id) && id !== 'crystal' && Number.isSafeInteger(n) && n >= 0)) return { ok: false, why: 'it must be up to 50 items like { iron_ore: 50 }, and not crystal' };
    const ms = until - Date.now(); if (typeof until !== 'number' || !(ms > 0) || ms > KEEP_MAX_MS) return { ok: false, why: 'the time must be in the next 24 hours' };
    const some = Object.fromEntries(Object.entries(items).filter(([, n]) => n > 0)); r.keeps = Object.keys(some).length ? { items: some, until, mono: mono() + ms } : null; return { ok: true, why: '' };
  }
  const seen = (act, v) => { if (act[0] === 'trade-offers' && act.length === 1) o.spend.offersRead(v, o.who[0]); };
  function requestOdd(q, card) {
    if (!isMap(q) || q.v !== 1) return 'no v: 1';
    if (!texts(q.may) || !q.may.length || q.may.some((m) => !card.may.includes(m))) return '"may" is not a part of what its card may do';
    if (!Number.isFinite(q.seconds) || q.seconds < 1 || q.seconds > 3600) return '"seconds" is not a number from 1 to 3600';
    if (typeof q.why !== 'string' || !Number.isFinite(q.goodUntil)) return 'it needs "why", a text, and "goodUntil", a time in ms';
    return JSON.stringify(q.about ?? null).length > MEMORY_MAX ? '"about" is too big' : null;
  }
  function returnOdd(x, card) {
    if (!isMap(x) || x.v !== 1 || typeof x.done !== 'boolean') return 'it must be { v: 1, done: true or false, why }';
    if (x.why !== undefined && x.why !== null && typeof x.why !== 'string') return '"why" is not a text';
    if (x.gives !== undefined && x.gives !== null && (!isMap(x.gives) || Object.keys(x.gives).some((k) => !card.gives.includes(k)))) return '"gives" has a note that is not on its card';
    return JSON.stringify(x.gives ?? null).length > MEMORY_MAX ? '"gives" is too big' : null;
  }

  // ---- the turn ----
  /** Close `do`, now. The piece has BACK ms to hand back. */
  function end(r, why) { const t = r.turn; if (!t || t.ended !== null) return; t.ended = why; t.end = stamp(); t.ms = t.end.at - t.mono; Atomics.store(r.flags, 0, r.session); for (const w of r.waits) w.at = 0; if (r.phase === 'turn') r.phase = 'closing'; }
  const startFile = (name) => path.join(pieceDir(dir, name), '.turn.json');
  /** A turn that began, and a driver that was killed in the middle of it: its line, so its minutes count (outside review of 2026-12-23, B4). */
  function cutOff(name) {
    let x; try { x = JSON.parse(fs.readFileSync(startFile(name), 'utf8')); } catch { return; } if (used.has(name)) return;
    try {
      if (isMap(x) && Number.isFinite(x.at) && Number.isFinite(x.seconds)) fs.appendFileSync(turnsFile(dir, name), JSON.stringify({ v: 1, at: new Date(x.at).toISOString(), piece: name, version: x.version ?? null, step: x.step, how: x.how, seconds: Math.round(10 * Math.max(0, Math.min(x.seconds, (Date.now() - x.at) / 1000))) / 10, tried: [], got: {}, used: {}, cost: { crystal: 0 }, settings: isMap(x.settings) ? x.settings : {}, settingsId: settingsId(isMap(x.settings) ? x.settings : {}), done: false, why: 'the driver was killed in the middle of this turn: what it did and cost is not known here', ended: 'killed' }) + '\n');
      fs.rmSync(startFile(name), { force: true });
    } catch (e) { log({ event: 'note', note: `a turn of ${name} that was cut off can't be written down (${e.code})` }); }
  }
  /** The turn is all over (it came back, tripped, or its room was closed): write its line. */
  function finish(r, { ended = null, why = null }) {
    const t = r.turn; if (!t) return; if (t.ended === null) end(r, ended ?? 'returned'); if (ended === 'tripped') t.ended = 'tripped'; r.turn = null; r.waits = []; if (r.phase === 'closing' || r.phase === 'turn') r.phase = 'idle';
    if (t.how === 'ask') { const list = used.get(r.name) ?? []; list.push({ at: t.at, ms: Math.max(SHORTEST_TURN_MS, t.ms) }); used.set(r.name, list); } r.lookedAt = Math.max(r.lookedAt, mono() - LOOK / 2); r.lastTurn = ++seq;
    const got = {}, less = {}; if (t.live && t.bagAfter) for (const id of new Set([...Object.keys(t.bag), ...Object.keys(t.bagAfter)])) { const d = (t.bagAfter[id] || 0) - (t.bag[id] || 0); if (id !== 'crystal' && d) (d > 0 ? got : less)[id] = Math.abs(d); }
    const x = t.result, line = { v: 1, at: new Date(t.at).toISOString(), piece: r.name, version: r.card?.version ?? null, step: r.step, how: t.how, seconds: Math.round(t.ms / 100) / 10, tried: t.tried, got, used: less, cost: { crystal: t.cost }, settings: t.settings, settingsId: settingsId(t.settings), done: x?.done === true, why: clean(x?.why ?? why ?? ''), ended: t.ended };
    if (x?.gives && r.step === 'live') for (const [k, data] of Object.entries(x.gives)) notes.set(k, { at: Date.now(), by: r.name, data });
    if (t.how === 'plan') { r.gaveWay = t.toldWaiting === true && t.ended === 'returned' && x?.done === false; planned.set(r.name, mono()); }
    const { settings, ...short } = line; log({ event: 'piece_turn', ...short });
    try {
      const f = turnsFile(dir, r.name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.appendFileSync(f, JSON.stringify(line) + '\n'); fs.rmSync(startFile(r.name), { force: true });
      if (fs.statSync(f).size > 256 * 1024) { const all = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean); if (all.length > TURNS_KEPT) o.writeWhole(f, all.slice(-TURNS_KEPT).join('\n') + '\n'); }
    } catch (e) { log({ event: 'note', note: `the turn of ${r.name} can't be written to turns.jsonl (${e.code})` }); }
  }
  const startSession = (r, phase) => { r.session = ++r.count || (r.count = 1); r.phase = phase; r.since = stamp(); r.waits = []; alive(r); };
  const base = (r) => ({ session: r.session, me: o.who[0] ?? null, settings: r.settings, watch: r.step !== 'live', memory: memoryOf(r), has: [...there(r.name), ...READS, ...MAY.flatMap(commandsOf)] });
  const forgot = (r) => { r.forgot = true; r.req = null; setState(r, 'not ready', NO_MEMORY(r)); };
  const commandsOf = (g) => ALL.filter((c) => groupOf(c) === g);
  /** Give this piece the agent, until it hands it back, its time is up, or `stop()` names a reason. `house()` runs meanwhile, about once a second. */
  async function run(name, { how, seconds, may = null, about = null, bag, stop, house, onStart = () => {} }) {
    const r = rooms.get(name); let ms = Math.min(seconds, 3600) * 1000; if (how === 'ask') ms = Math.min(ms, leftMs(name)); if (r.step !== 'live') ms = Math.min(ms, WATCH_TURN_MS);
    if (!memoryOf(r)) { forgot(r); return { ended: 'returned', tripped: false, why: r.why, live: false }; }
    r.req = null; startSession(r, 'turn'); const until = Math.floor(Date.now() + ms);
    const open = o.spend.crystalOnWay();     // crystal already on its way before this turn: it may leave the bag now, once
    r.turn = { how, at: Date.now(), mono: mono(), until, untilMono: mono() + ms, may: may ?? [...r.card.may], tried: [], count: {}, cost: 0, wouldCost: 0, sent: [], live: false, bag: { ...bag }, bagAfter: null, settings: r.settings, ended: null, ms: 0, result: null };
    const t = r.turn; log({ event: 'piece_turn_start', piece: name, step: r.step, how, may: t.may, until: new Date(until).toISOString() });
    post(r, { op: 'turn', ...base(r), until, may: t.may, about });
    try { o.writeWhole(startFile(name), JSON.stringify({ at: t.at, how, step: r.step, version: r.card?.version ?? null, seconds: ms / 1000, settings: t.settings }) + '\n'); } catch (e) { log({ event: 'note', note: `the start of the turn of ${name} can't be written down (${e.code})` }); }
    onStart(); let housed = mono();
    while (r.turn === t && t.ended === null) {
      const why = stop(); if (why) { end(r, why); break; }
      if (isOver(r) && r.phase === 'turn') { end(r, 'time'); break; }
      if (t.result) break;
      if (mono() - housed >= 1000) { housed = mono(); await house(); if (stop()) continue; }
      if (r.turn === t && t.ended === null && !t.result) await pump(r);
      if (r.turn === t && t.ended === null && !t.result && !r.inbox.length) await rest(250);
    }
    const early = ['hold', 'stop', 'lost'].includes(t.ended);
    if (t.live && !early && !o.blocked() && !o.quiet()) { const i = await o.read('inventory', ...o.who), inv = i?.items ?? i?.inventory; if (!i?.error && isMap(inv)) t.bagAfter = inv; }
    // the last net under the price list: more crystal left the bag than this turn's commands and what was on its way explain. Then the City
    // charged for something the list calls free. It is counted as spent, and the piece stops until the owner has looked
    const coins = (b) => b.crystal ?? 0;   // a bag without crystal may not name it
    if (t.bagAfter && Number.isFinite(coins(t.bag)) && Number.isFinite(coins(t.bagAfter))) {
      // what came out of a grave: did it fall out of the bag in this turn (then it only came back), or before (then the bag must have grown by it)?
      const missing = () => { let n = coins(t.bag) - coins(t.bagAfter), had = coins(t.bag); for (const g of t.graves ?? []) { if (had - g.pre < g.back) n += g.back; had = g.pre + g.back - g.fee; } return n; };
      const may = [...new Set([...t.sent, ...open])]; let gone = missing();
      if (gone > 0 && may.some((w) => w.offer)) await o.spend.askAgain(may, o.read, o.who[0]);   // an offer that is still open took nothing yet
      // right after a grave the City may still show the bag from before: look again, twice at most
      for (let i = 0; t.graves && i < 2 && gone > may.reduce((n, w) => n + (w.cost ?? 0), 0); i++) { await rest(2000); const v = await o.read('inventory', ...o.who), inv = v?.items ?? v?.inventory; if (!v?.error && isMap(inv)) { t.bagAfter = inv; gone = missing(); } }
      const stray = gone > 0 ? o.spend.explain(may, gone) : 0, old = stray > 0 && (t.graves ?? []).some((g) => stray === g.back || stray === g.back - g.fee);   // exactly what lay in the grave, so it is the old bag. Any other sum is not explained by it
      let died = old; if (stray > 0 && !died) { let g = await o.read('progression', ...o.who); if (g?.error) g = await o.read('progression', ...o.who); const graves = g?.capabilities?.death?.recovery; died = Array.isArray(graves) && graves.reduce((n, x) => n + (Array.isArray(x?.items) ? x.items : []).reduce((k, i) => k + (i?.itemId === 'crystal' && Number.isSafeInteger(i.quantity) ? i.quantity : 0), 0), 0) >= stray; }   // crystal a dead agent dropped lies in its grave: nobody charged it. Not seen there = not explained
      if (stray > 0 && died) log({ event: 'note', note: `${stray} crystal left the bag in the turn of ${name}, and as much ${old ? 'came out of its grave: the City shows the bag from before' : 'lies in its grave: the agent died'}` });
      else if (stray > 0) { o.spend.strayPiece(name, stray); t.cost += stray; trip(r, `${stray} crystal more left the bag than its commands cost, so something costs crystal that the price list calls free`); }
    }
    if (r.turn === t && t.result) finish(r, {});
    return { ended: t.ended, tripped: r.phase === 'tripped', why: t.result?.why ? clean(t.result.why) : '', live: t.live };
  }
  /** Serve what the pieces asked, start the looks that are due, trip who has to be tripped. `first`: the piece that has the agent. */
  async function pump(first = null) {
    const gap = pumpedAt === null ? 0 : mono() - pumpedAt; if (gap > 1000) { deaf += gap; away += gap; }
    try { await pumpNow(first); } finally { pumpedAt = mono(); }
  }
  async function pumpNow(first) {
    const list = [...(first ? [first] : []), ...order.map((n) => rooms.get(n)).filter((r) => r && r !== first)];
    for (const r of list) {
      if (r.gone) continue;
      if (r.flood) { trip(r, `it sent more than ${CALLS_WAITING} calls at the same time`); continue; }
      // these two before its next call: a piece that always has one more waiting would never be looked at
      if (r.phase === 'closing' && past(r.turn.end, BACK, 'away')) { trip(r, `it did not hand its turn back in ${Math.round(BACK / 1000)} seconds after it was over`); continue; }
      if (r.phase === 'looking' && past(r.since, LOOK_MAX_MS)) { trip(r, 'it looked around for more than 5 minutes'); continue; }
      const m = r.inbox.shift(); if (m) { const from = mono(); await serve(r, m); const took = mono() - from; if (r.phase !== 'closing' || (r.turn.lastReads = (r.turn.lastReads ?? 0) + 1) <= LAST_READS) away += took; if (took > SLOW) deaf += took - SLOW; if (r === first) return; continue; }
      if (r.died) { trip(r, r.died); continue; }
      for (const w of r.waits.filter((x) => mono() >= x.at || r.phase === 'closing')) { r.waits.splice(r.waits.indexOf(w), 1); answer(r, w, { ok: true }); }
      const busy = ['loading', 'checking', 'looking', 'turn'].includes(r.phase);
      if (busy && !r.waits.length && past(r.life, SILENT)) { trip(r, `it made no call for ${Math.round(SILENT / 1000)} seconds`); continue; }
      if (r.phase === 'idle' && !o.closed() && r.asks && mono() - r.lookedAt >= LOOK && !o.blocked() && !o.quiet()) { if (!memoryOf(r)) { forgot(r); continue; } startSession(r, 'looking'); post(r, { op: 'look', ...base(r) }); }
    }
  }
  /** On a made-up City (piece-try.mjs) nobody sits out a wait: the clock jumps to the end of it. */
  const jump = () => { const due = o.skip ? [...rooms.values()].flatMap((r) => r.waits.map((w) => w.at)) : []; if (!due.length || [...rooms.values()].some((r) => r.inbox.length)) return false; o.skip(Math.max(1, Math.min(...due) - mono())); return true; };
  const rest = (ms) => (jump() ? new Promise((ok) => setImmediate(ok)) : new Promise((ok) => { const t = setTimeout(() => { bell = null; ok(); }, ms); bell = () => { clearTimeout(t); ok(); }; if ([...rooms.values()].some((r) => r.inbox.length || r.died || r.flood)) ring(); }));
  const usable = (r) => r && r.phase === 'idle' && r.card && !r.gone;
  /** Who goes next, of the pieces that asked: the owner's order, and nobody twice while another waits. { name, req } or null. */
  const asks = (r) => usable(r) && !!r.req && r.req.goodUntil > Date.now() && leftMs(r.name) >= Math.min(5000, r.req.seconds * 1000);
  const others = (me) => order.map((n) => rooms.get(n)).filter((r) => r !== me && asks(r));
  /** It gave the agent back because somebody waited: again when nobody does any more, or when another piece has had its turn. */
  const again = (r) => r.gaveWay && (!others(r).length || [...rooms.values()].some((x) => x !== r && (x.lastTurn ?? 0) > r.lastTurn));
  function next() {
    const all = order.map((n) => rooms.get(n)).filter(asks);
    const r = all.find((x) => !all.some((y) => y !== x && (x.lastTurn ?? 0) > y.req.at)); return r ? { name: r.name, req: r.req } : null;
  }
  return {
    sync, pump, run, next, keeps: () => { const m = {}; for (const r of rooms.values()) for (const [id, n] of Object.entries(keepsOf(r) ?? {})) m[id] = (m[id] ?? 0) + n; return m; },
    /** Can this piece take a turn now? null, or why not. `busy`: it is there, but not free this moment. */
    problem: (name) => { const e = entry(name), r = rooms.get(name); return !e ? 'there is no such piece in the settings' : e.step === 'off' ? 'it is off' : !r ? 'it is starting' : r.phase === 'tripped' ? `its breaker tripped: ${r.why}` : r.phase === 'not ready' ? r.why : null; },
    free: (name) => usable(rooms.get(name)),
    /** Is a piece loading, looking or ending a turn? */
    busy: () => [...rooms.values()].some((r) => !r.gone && (r.inbox.length > 0 || ['loading', 'checking', 'looking', 'closing'].includes(r.phase))),
    /** It is loading, or checking its settings: ask again in a moment. */
    starting: (name) => { const r = rooms.get(name); return !!entry(name) && entry(name).step !== 'off' && (!r || ['loading', 'checking'].includes(r.phase)); },
    planDue: (name) => { const r = rooms.get(name); return usable(r) && (again(r) || mono() - (planned.get(name) ?? -Infinity) >= AGAIN); }, planNew: (name) => planned.delete(name),
    /** For at most `ms`: serve the pieces. True when `wake` and one of them just asked for a turn. */
    async tend(ms, wake) { const to = mono() + ms; do { o.fresh(); sync(); await pump(); if (asked) { asked = false; if (wake) return true; } if (o.stopNow()) return false; const left = to - mono(); if (left > 0) await rest(Math.min(left, 250)); } while (mono() < to); return false; },
    status: () => (stopped ? last : order.map((name) => { const e = entry(name), r = rooms.get(name), k = r ? keepsOf(r) : null;
      return { name, step: e.step, version: r?.card?.version ?? null, state: e.step === 'off' ? 'off' : !r || ['loading', 'checking'].includes(r.phase) ? 'starting' : r.phase === 'turn' ? 'in a turn' : isOn(r) ? 'on' : r.phase, why: r?.why ?? (e.step === 'off' ? 'it is switched off' : null), minutesPerHour: e.minutesPerHour, minutesUsed: Math.ceil(((e.minutesPerHour * 60_000 - leftMs(name)) / 60_000) * 100) / 100, crystalPerDay: e.crystalPerDay, crystalToday: o.spend.pieceToday(name), keeps: k ? { items: k, until: new Date(r.keeps.until).toISOString() } : null }; })),
    stop() { last = this.status().map((x) => ({ ...x, ...(x.state === 'tripped' ? {} : { state: 'off', why: 'the driver is stopped' }), keeps: null })); stopped = true; for (const r of rooms.values()) { if (r.turn) finish(r, { ended: 'stop', why: 'the driver stopped' }); if (!r.gone) shut(r); } rooms.clear(); },
  };
}
const ALL = ['move-area', 'move-agent', 'move-tile', 'travel-district', 'enter-building', 'exit-building', 'speak', 'shout', 'trade', 'accept-trade', 'offer-trade', 'cancel-trade', 'attack', 'use-item', 'eat', 'equip', 'unequip', 'recover-items', 'gather', 'craft', 'deliver-quest'];
