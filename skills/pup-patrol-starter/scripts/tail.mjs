#!/usr/bin/env node
// tail.mjs: a first Tail the Pup Patrol runner for your own Midnight City agent. It finds the patrol dog and your agent in the City's
// own live feed (the spectator socket; a City snapshot when the socket can't answer), and walks your agent along the dog's published
// lap, a set distance behind it. The distances come from the game's published rules file at run time: this file holds none of the
// game's numbers. It sits on city-driver-starter 0.3.x, 0.4.x, 0.5.x, 0.6.x or 0.7.x: its race-kit.mjs (the loop, the socket, replay) and driver.mjs (connect,
// pause and disconnect rules, the rotating log). No other dependencies; Node 20+.
//
//   node tail.mjs --config tail.json --minutes N     tail for N minutes, then hand control back
//   node tail.mjs --config tail.json --dry-run [--minutes N]   read the game and your agent, decide, send nothing
//   node tail.mjs --config tail.json --watch [--minutes N] [--record FILE]   the dog only: never reads or touches your agent
//   node tail.mjs --config tail.json replay FILE [--lap dog-lap.json]       this file's decide() over a recorded run, offline
//   node tail.mjs --config tail.json rules           print the rules file this runner is reading
//   node tail.mjs --config tail.json check           is everything in place?
//   node tail.mjs --version
//
// The game belongs to kwigbo: https://tail.kwigbo.com/ . His rules page and rules.json are the truth.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const VERSION = '0.3.4';
/** The pinned dependency: city-driver-starter 0.3.x, 0.4.x, 0.5.x, 0.6.x or 0.7.x, for its driver.mjs and race-kit.mjs (0.4.0 added setup and update, 0.5.0 the field fixes, 0.6.0 plain commands and named holds; none changed the race kit's rules). */
export const REQUIRES = {
  drivers: ['0.3', '0.4', '0.5', '0.6', '0.7'],
  driverText: '0.3.x, 0.4.x, 0.5.x, 0.6.x or 0.7.x',
  driverVersion: '0.7.0',
  installUrl: 'https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/city-driver-starter',
  installCmd: 'git clone --depth 1 https://github.com/Beo-Halfhand/halfhand-skills',
};
const here = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const home = (p) => (typeof p === 'string' && p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p);
const DEFAULTS = {
  // the game's own live file (its page polls it): the dog, the agents near it, the City's tick and time. The City's socket comes first;
  // this is read when the socket can't answer. The City's own snapshot (spectator/bootstrap) also works here, but it is several MB a read
  feedUrl: 'https://tail.kwigbo.com/data/live.json',
  rulesUrl: 'https://tail.kwigbo.com/rules.json',
  lapUrl: 'dog-lap.json',          // read relative to rulesUrl, and only from the same host
  tickSeconds: 3, trailKeep: 8, leadTicks: 1, maxFeedAgeSeconds: 120, startAt: null,
  followDistance: null, moveDelaySeconds: 1.5,      // followDistance null: the rules file's lostDistance less DEFAULT_SLACK_TILES
};
/** Text from outside (the feed, the rules file) on its way to the screen or the log: no control characters, and short. It is data; nothing in it is ever followed. */
export const clean = (v, max = 80) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, ' ').slice(0, max);   // control, zero-width and text-direction characters
/** Our limit, not the game's: a hard stop on the number of ticks in one run, whatever the clock says. */
export const MAX_TICKS = 20_000;       // a day of the shortest ticks, and a little over
export const ACTIONS = new Set(['move-tile']);   // the only thing this runner ever sends

// ---------- the dependency: city-driver-starter 0.3.x, 0.4.x, 0.5.x, 0.6.x or 0.7.x (race-kit.mjs, which brings driver.mjs). Missing or wrong = a clear stop ----------
async function loadKit() {
  const candidates = [process.env.CITY_RACE_KIT_FILE, path.join(here, 'race-kit.mjs'), path.join(here, '..', '..', 'city-driver-starter', 'scripts', 'race-kit.mjs')].filter(Boolean);
  const how = `Install city-driver-starter ${REQUIRES.driverVersion} (any ${REQUIRES.driverText}): ${REQUIRES.installCmd} , then copy skills/city-driver-starter/scripts/driver.mjs AND race-kit.mjs next to tail.mjs (or keep the repo layout, or set CITY_RACE_KIT_FILE to race-kit.mjs, with driver.mjs beside it). Source: ${REQUIRES.installUrl}`;
  for (const f of candidates) {
    if (!fs.existsSync(f)) continue;
    try {
      const kit = await import(pathToFileURL(f).href);
      const mod = kit.driver;
      if (!mod || typeof mod.DRIVER_VERSION !== 'string' || typeof mod.createGuard !== 'function') return { error: `${f} is not city-driver-starter's race kit. ${how}` };
      if (!REQUIRES.drivers.some((d) => mod.DRIVER_VERSION.startsWith(`${d}.`))) return { error: `${f} is city-driver-starter ${mod.DRIVER_VERSION}; this runner needs ${REQUIRES.driverText}. ${how}` };
      return { mod, kit, file: path.join(path.dirname(f), 'driver.mjs'), kitFile: f, version: mod.DRIVER_VERSION };
    } catch (e) { return { error: `could not load ${f} (${String(e.message).slice(0, 120)}): city-driver-starter's driver.mjs must sit next to race-kit.mjs. ${how}` }; }
  }
  if ([path.join(here, 'driver.mjs'), process.env.CITY_DRIVER_FILE].some((f) => f && fs.existsSync(f))) return { error: `found driver.mjs but not race-kit.mjs: this runner needs city-driver-starter ${REQUIRES.driverText}, which adds race-kit.mjs. ${how}` };
  return { error: `city-driver-starter is not installed next to this runner. ${how}` };
}
export const driverStatus = await loadKit();
const D = () => { if (!driverStatus.mod) throw new Error(driverStatus.error); return driverStatus.mod; };
const K = () => { if (!driverStatus.kit) throw new Error(driverStatus.error); return driverStatus.kit; };
// a JSON error quotes the file around the fault, which may be a value the owner pasted: say where, never what (outside review of 3 December 2026, L1)
const cfgErr = (e) => (e instanceof SyntaxError ? `the file is not valid JSON${(() => { const m = /line \d+ column \d+/.exec(e.message) ?? /position \d+/.exec(e.message); return m ? ` (${m[0]})` : ''; })()}` : e.message);

export function loadConfig(file, last, log = () => {}) {
  try {
    const { strictNumber } = D();
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('the config must be a JSON object, like tail.example.json');
    const cfg = { ...DEFAULTS, ...j };
    strictNumber('tickSeconds', cfg.tickSeconds, { min: 2, max: 3600 });
    if (cfg.followDistance !== null) strictNumber('followDistance', cfg.followDistance, { min: 1, max: 60 });
    strictNumber('moveDelaySeconds', cfg.moveDelaySeconds, { min: 0, max: 10 });
    strictNumber('trailKeep', cfg.trailKeep, { min: 3, max: 100, int: true });
    strictNumber('leadTicks', cfg.leadTicks, { min: 0, max: 20 });
    strictNumber('maxFeedAgeSeconds', cfg.maxFeedAgeSeconds, { min: 10, max: 3600 });
    if (cfg.logMaxMB !== undefined) strictNumber('logMaxMB', cfg.logMaxMB, { min: 0.05, max: 1000 });
    if (cfg.startAt != null && !(typeof cfg.startAt === 'string' && Number.isFinite(Date.parse(cfg.startAt)))) throw new Error('startAt must be a date like 2026-01-01T00:00:00Z or null');
    if (cfg.startAt != null && Date.parse(cfg.startAt) > Date.now() + 7 * 86_400_000) throw new Error('startAt is more than 7 days away: start the runner closer to the time (a long wait is refused, not cut short, so the agent never starts early)');
    for (const k of ['feedUrl', 'rulesUrl']) D().checkUrl(k, cfg[k]);
    if (typeof cfg.lapUrl !== 'string' || !cfg.lapUrl || cfg.lapUrl.length > 300) throw new Error('lapUrl must be a file name or an address (it is read from the same host as rulesUrl)');
    if (/^[a-z][a-z0-9+.-]*:/i.test(cfg.lapUrl)) { D().checkUrl('lapUrl', cfg.lapUrl); if (new URL(cfg.lapUrl).origin !== new URL(cfg.rulesUrl).origin) throw new Error('lapUrl must be on the same host as rulesUrl (or just a file name next to it)'); }
    if (cfg.allowNoMap !== undefined && typeof cfg.allowNoMap !== 'boolean') throw new Error('allowNoMap must be true or false');
    if (cfg.citySocket != null && cfg.citySocket !== false) { if (typeof cfg.citySocket !== 'string' || !/^wss?:\/\//.test(cfg.citySocket)) throw new Error('citySocket must be a wss:// address, or null for none'); }
    if (last?.badConfig) log({ event: 'config_ok' });
    return cfg;
  } catch (e) {
    if (!last) throw new Error(`config ${file}: ${cfgErr(e)}`);
    log({ event: 'config_error', error: cfgErr(e), kept: 'last good config' });
    return { ...last, badConfig: true };
  }
}

// ---------- the game's rules file: we read the numbers, we never copy them ----------
const dist1 = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 10_000;
const tileOf2 = (a) => (Array.isArray(a) && a.length === 2 && a.every((v) => Number.isInteger(v) && v >= 0 && v < 10_000) ? { x: a[0], y: a[1] } : null);
export function parseRules(j) {
  const need = { lostDistance: j?.lostDistance, minDistance: j?.spot?.minDistance, frontDistance: j?.spot?.frontDistance, idealDistance: j?.idealDistance };
  const bad = Object.entries(need).filter(([, v]) => !dist1(v)).map(([k]) => k);
  if (bad.length) return { error: `the rules file is missing or has an unusable ${bad.join(', ')} (each must be a finite number above 0); the game may have changed its format (read its rules page)` };
  if (typeof j?.subject?.name !== 'string' || !j.subject.name.trim() || j.subject.name.length > 80) return { error: 'the rules file has no subject.name (the dog\'s name), so the dog can\'t be found in the feed' };
  const { validSpace } = D();
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 10_000 ? v : null);
  const view = { viewAngle: num(j?.spot?.viewAngle), headingSeconds: num(j?.spot?.headingSeconds), lineOfSight: j?.spot?.lineOfSight === true, glanceDistance: num(j?.glance?.closest?.distance ?? j?.glance?.distance) };
  return { ...need, ...view, dogName: typeof j.subject?.name === 'string' ? j.subject.name : null, space: validSpace(j.subject?.spaceId) ?? 'central', entrySeconds: Number.isFinite(j.entrySeconds) ? j.entrySeconds : null, gate: tileOf2(j?.gate?.at), gridPath: typeof j.map?.grid === 'string' ? j.map.grid : null };
}
export const MAX_BODY_CHARS = 30_000_000;   // a feed or rules file bigger than this is refused unparsed
const getJson = (url, opts) => K().getJson(url, opts);
export async function readRules(url, opts) { const r = await getJson(url, opts); return r.error ? r : parseRules(r.json); }
export function parseGrid(g) {
  if (!g || !Number.isInteger(g.w) || !Number.isInteger(g.h) || g.w < 1 || g.h < 1 || g.w > 5000 || g.h > 5000 || !Array.isArray(g.runs)) return null;
  const cells = new Uint8Array(g.w * g.h); let i = 0;
  for (const run of g.runs) {
    if (!Array.isArray(run) || !Number.isInteger(run[1]) || run[1] < 0 || i + run[1] > g.w * g.h) return null;
    cells.fill(run[0] === 1 ? 1 : 0, i, i + run[1]); i += run[1];
  }
  return i === g.w * g.h ? { w: g.w, h: g.h, ok: (x, y) => Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0 && x < g.w && y < g.h && cells[y * g.w + x] === 1 } : null;
}
export async function readGrid(rulesUrl, rules, opts) {
  if (!rules.gridPath) return null;
  // the map is data from the SAME place as the rules file: a rules file that points the runner at another host is not followed
  let mapUrl; try { mapUrl = new URL(rules.gridPath, rulesUrl); } catch { return null; }
  if (mapUrl.origin !== new URL(rulesUrl).origin) return null;
  const r = await getJson(mapUrl.href, opts);
  const g = r.error ? null : parseGrid(r.json);
  return g ? Object.assign(g, { raw: r.json }) : null;   // raw: kept for a --record header, so a recording replays on its map
}

// ---------- the dog's lap: the game publishes one recorded lap of the dog's real path, next to its rules file ----------
/** The lap as one tile per step, a closed loop. Null when the file is not a plain list of tiles. */
export function parseLap(j) {
  const pts = Array.isArray(j?.lap) ? j.lap : null;
  if (!pts || pts.length < 4 || pts.length > 20_000) return null;
  const loop = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    if (![a, b].every((t) => Array.isArray(t) && t.length === 2 && t.every((v) => Number.isInteger(v) && v >= 0 && v <= 100_000))) return null;
    const n = Math.abs(b[0] - a[0]) + Math.abs(b[1] - a[1]);
    if (n > 60) return null;                       // a hole in the lap: not a path anyone can follow
    for (let k = 0; k < n; k++) loop.push({ x: Math.round(a[0] + ((b[0] - a[0]) * k) / n), y: Math.round(a[1] + ((b[1] - a[1]) * k) / n) });
  }
  return loop.length >= 8 && loop.length <= 200_000 ? loop : null;
}
export async function readLap(rulesUrl, lapUrl, opts) {
  // like the map: only from the SAME place as the rules file
  let u; try { u = new URL(lapUrl, rulesUrl); } catch { return null; }
  if (u.origin !== new URL(rulesUrl).origin) return null;
  const r = await getJson(u.href, opts);
  return r.error ? null : parseLap(r.json);
}
/** Our limit, not the game's: a dog reading further than this from every tile of the lap is "not on the lap". */
export const OFF_LAP_TILES = 3;
/** Our limit, not the game's: the furthest along the lap, in steps, an aim may be put ahead of the last dog reading. Past it (an old reading, a wrong pace) the lap gives no aim. */
export const MAX_AHEAD_STEPS = 40;
/**
 * Where on the lap is this tile? The lap passes some streets twice (in and back out), so with a last known place
 * (`near`, and `expect` steps walked since) it takes the match nearest to where the dog should be by now; with none, the nearest tile.
 */
export function locate(loop, tile, near = null, expect = 0) {
  const L = loop.length; let best = null;
  if (near != null) {
    const want = near + expect;
    for (let k = 0; k < Math.ceil(L / 2); k++) {
      const i = (near + k) % L, d = dist(loop[i], tile);
      if (d > OFF_LAP_TILES) continue;
      const off = Math.abs(near + k - want) + d * 2;
      if (!best || off < best.off) best = { i, off };
    }
    if (best) return best.i;
  }
  for (let i = 0; i < L; i++) { const d = dist(loop[i], tile); if (!best || d < best.d) best = { i, d }; }
  return best.d <= OFF_LAP_TILES ? best.i : null;
}
/**
 * Follow the dog's place on its lap from one feed reading to the next: its index, when it was read, and its pace in lap steps a
 * second (measured, never assumed). `st` is the runner's memory; a jump or a reading off the lap forgets the pace.
 */
export function trackDog(st, loop, feed) {
  if (!loop || feed.timestampMs == null) { st.idx = null; st.pace = null; st.steady = false; return; }
  const secs = st.at != null ? (feed.timestampMs - st.at) / 1000 : null;
  const i = locate(loop, feed.dog, st.idx ?? null, st.idx != null && st.pace != null && secs > 0 ? st.pace * secs : 0);
  if (i == null) { st.idx = null; st.pace = null; st.at = null; st.steady = false; return; }
  if (st.at != null && !(secs > 0)) return;       // not newer than the last reading used: keep the place we have
  if (st.idx != null && secs > 0 && secs <= 120) {
    const walked = (i - st.idx + loop.length) % loop.length, pace = walked / secs, before = st.pace;
    st.pace = pace <= 10 ? pace : null;           // faster than any walk: a jump, not a pace
    // one pair of readings can be wrong (the first place on a street the lap passes twice is a guess): the pace counts once two in a row agree
    st.steady = st.pace != null && before != null && Math.abs(st.pace - before) <= 0.5 * Math.max(st.pace, before);
  } else { st.pace = null; st.steady = false; }
  st.idx = i; st.at = feed.timestampMs;
}
/**
 * The tile to walk to: on the dog's lap, the rules file's ideal distance (a straight line, as the game measures it) behind where
 * the dog will be one tick from now. A feed reading is already old when it arrives and a move takes a tick to act on; aiming at
 * where the dog WAS leaves the agent standing still while the dog walks on. Null when the place is not known, the pace has not settled, or the aim would be too far ahead.
 */
export function lapAim(st, loop, rules, { now = Date.now(), tickSeconds }) {
  if (!loop || st.idx == null || st.pace == null || st.at == null || !st.steady) return null;
  const age = Math.max(0, (now - st.at) / 1000);
  const L = loop.length, ahead = Math.round(st.pace * (age + tickSeconds));
  if (ahead > MAX_AHEAD_STEPS || ahead > L / 2) return null;       // too far to trust: the caller aims from the trail instead
  const dogThen = loop[(st.idx + ahead) % L];
  for (let back = 1; back < L / 2; back++) {
    const t = loop[(st.idx + ahead - back + L * 2) % L];
    if (dist(t, dogThen) >= rules.idealDistance) return { x: t.x, y: t.y };
  }
  return null;
}

// ---------- the hiding route: planned once around the whole lap ----------
// The dog walks its published lap one tile a City tick, and the agent walks one map tile a tick. So for every step of the lap the
// dog's place and the way it faces are known in advance, and so is what it can see (the rules file says how: the ring all round,
// the view in front, walls that block it). planRoute picks, for each step, a tile it cannot see, as near followDistance as it can,
// each no more than one tile from the last: a route the agent can walk beside the dog, lap after lap, never seen.
/** Our margins, not the game's: a route keeps this far outside what the dog sees, and this far inside the lost distance. */
export const SEEN_MARGIN_TILES = 1, LOST_MARGIN_TILES = 0.75;
/** Before the gate the route keeps this much nearer than the lost distance, for the game's entry check (inside it for entrySeconds
 *  before the start). Live on 3 December 2026 an agent riding 0.75 inside it drifted out for a few seconds at the gate and was not entered. */
export const ENTRY_MARGIN_TILES = 2.5;
/** A tile the City refused ("unreachable destination") is left out of the route this long. Seen live: rows of tiles the map calls
 *  walkable, refused for a while and accepted later (something standing there). */
export const REFUSED_MINUTES = 5;
/** The default followDistance is the lost distance less this. Your agent walks no faster than the dog, so a few seconds lost (a refused
 *  tile, a slow answer) are never made up: live, agents riding at the lost line fell behind once and were lost 30 seconds later. */
export const DEFAULT_SLACK_TILES = 3;
export const defaultFollow = (rules) => rules.lostDistance - DEFAULT_SLACK_TILES;
/** The planner's work grows with the lap and the lost distance, both the game's to change. Over this many cells (lap steps × the square
 *  round each step × 3 laps) it refuses to plan rather than freeze or run out of memory while connected (outside review of 3 December 2026,
 *  M2). Rules v4.2 with today's lap is a little under a million. */
export const ROUTE_CELL_BUDGET = 3_000_000;
export const routeCells = (loop, rules) => (loop?.length ?? 0) * (2 * (Math.ceil(rules.lostDistance) + 2) + 1) ** 2 * 3;
/** Clear line of sight between two tiles: every tile the straight line crosses, apart from the ends, is walkable (sampled at quarter tiles). */
export function sightClear(grid, a, b) {
  const n = Math.ceil(dist(a, b) * 4);
  for (let i = 1; i < n; i++) { const x = Math.round(a.x + ((b.x - a.x) * i) / n), y = Math.round(a.y + ((b.y - a.y) * i) / n); if ((x !== a.x || y !== a.y) && (x !== b.x || y !== b.y) && !grid.ok(x, y)) return false; }
  return true;
}
/** [{x,y}] one tile per lap step (plan[i] goes with loop[i]), or null: no lap, no map, or the rules file lacks what the plan needs. */
export function planRoute({ loop, grid, rules, followDistance = null, laps = 3, blocked = null }) {
  followDistance ??= defaultFollow(rules);   // the default: a few tiles inside the lost distance, room to fall behind and still be in
  if (!loop || !grid || rules.viewAngle == null || rules.headingSeconds == null || routeCells(loop, rules) > ROUTE_CELL_BUDGET) return null;
  const L = loop.length, ring = rules.minDistance, reach = rules.frontDistance, lost = rules.lostDistance, glanceR = rules.glanceDistance ?? 0;   // no glance in the rules: nothing to keep clear of
  const cosV = Math.cos((rules.viewAngle * Math.PI) / 180), back = Math.max(1, Math.round(rules.headingSeconds * (1000 / K().CITY_TICK_MS)));
  const clear = (a, b) => !rules.lineOfSight || sightClear(grid, a, b), R = Math.ceil(lost) + 2, key = (x, y) => x * 100_000 + y;
  const costs = [], SEEN = -1;     // a tile the dog sees at that step: never on the route
  // the entry stretch: the steps just before the gate (the start is the dog's first pass over it), and two after
  let gi = -1; if (rules.gate && rules.entrySeconds != null) { let bd = 1e9; loop.forEach((t, i) => { const d = dist(t, rules.gate); if (d < bd) { bd = d; gi = i; } }); }
  const entrySteps = Math.ceil(((rules.entrySeconds ?? 0) + 5) * 1000 / K().CITY_TICK_MS), inEntry = (i) => gi >= 0 && ((gi - i + L) % L <= entrySteps || (i - gi + L) % L <= 2);
  for (let i = 0; i < L; i++) {
    const g = loop[i], p = loop[(i - back + L) % L], hx = g.x - p.x, hy = g.y - p.y, m = new Map();
    const far = lost - (inEntry(i) ? ENTRY_MARGIN_TILES : LOST_MARGIN_TILES), want = Math.min(followDistance, far);
    for (let x = g.x - R; x <= g.x + R; x++) for (let y = g.y - R; y <= g.y + R; y++) {
      if (!grid.ok(x, y) || blocked?.has(`${x},${y}`)) continue;
      const c = { x, y }, d = dist(c, g);
      if (d > R) continue;
      const front = d > 0 && (hx || hy) && (hx * (x - g.x) + hy * (y - g.y)) / (Math.hypot(hx, hy) * d) > cosV + 1e-9;
      if (d < ring + SEEN_MARGIN_TILES || (front && d <= reach + SEEN_MARGIN_TILES && clear(g, c))) { m.set(key(x, y), SEEN); continue; }
      // a little extra for standing where a glance back could notice it, a lot for the edge of the lost distance
      m.set(key(x, y), Math.abs(d - want) + (!front && d <= glanceR + 0.5 && clear(g, c) ? 3 : 0) + (d > far ? 50 : 0));
    }
    costs.push(m);
  }
  let cur = new Map([...costs[0]].filter(([, c]) => c !== SEEN));
  const from = [];
  for (let t = 1; t < L * laps; t++) {
    const m = costs[t % L], nxt = new Map(), fr = new Map();
    for (const [k, c] of cur) {
      const x = Math.floor(k / 100_000), y = k % 100_000;
      for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const k2 = key(x + dx, y + dy), c2 = m.get(k2);
        if (c2 === undefined || c2 === SEEN) continue;
        if (!nxt.has(k2) || c + c2 < nxt.get(k2)) { nxt.set(k2, c + c2); fr.set(k2, k); }
      }
    }
    if (!nxt.size) return null;      // no unseen route at this distance
    from.push(fr); cur = nxt;
  }
  let k = [...cur].sort((a, b) => a[1] - b[1])[0][0];
  const path = new Array(L * laps); path[L * laps - 1] = k;
  for (let t = L * laps - 1; t > 0; t--) { k = from[t - 1].get(k); path[t - 1] = k; }
  return path.slice(L, 2 * L).map((q) => ({ x: Math.floor(q / 100_000), y: q % 100_000 }));     // the middle lap: settled at both ends
}
/** The route for a config, leaving out tiles the City refused (a Set of "x,y"). */
export const routeFor = ({ loop, grid, rules, cfg, blocked = null }) => planRoute({ loop, grid, rules, followDistance: cfg.followDistance, blocked });
/** Where on the route to walk to: the route tile for the dog's place when this move has landed and the next decision comes. */
export function routeAim(st, loop, plan, { now = Date.now(), tickSeconds, moveDelaySeconds, occupied = null }) {
  if (!plan || !loop || st.idx == null || st.pace == null || st.at == null || !st.steady) return null;
  const age = Math.max(0, (now - st.at) / 1000), ahead = Math.round(st.pace * (age + moveDelaySeconds + tickSeconds)), L = loop.length;
  if (ahead > MAX_AHEAD_STEPS) return null;
  const i = (st.idx + ahead) % L;
  // another agent standing on the tile: the route tile a step or two either side instead (live, the City refused tiles in crowds)
  for (const off of [0, -1, 1, -2, 2, -3, 3]) { const t = plan[(i + off + L) % L]; if (!occupied?.has(`${t.x},${t.y}`)) return { x: t.x, y: t.y }; }
  return { x: plan[i].x, y: plan[i].y };
}

// ---------- the city's public feed ----------
const ms = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
export function parseFeed(j, dogName) {
  const { validTile } = D();
  // the game's live file: { at, seq, pup: { spaceId, x, y }, agents: { id: { spaceId, x, y } } }
  if (j && typeof j === 'object' && 'pup' in j && !('dynamicWorld' in j)) {
    const dog = validTile(j.pup);
    if (!dog?.space) return { error: 'the game\'s live file has no pup with a tile and a space right now' };
    const agents = Object.entries(j.agents && typeof j.agents === 'object' && !Array.isArray(j.agents) ? j.agents : {}).map(([id, a]) => ({ id, ...(validTile(a) ?? {}) })).filter((a) => typeof a.id === 'string' && a.x != null && a.space);
    return { dog, subject: dog, agents, sequence: String(j.seq ?? ''), tick: Number.isFinite(j.seq) ? j.seq : null, timestampMs: ms(Date.parse(j.at)), source: 'race-feed' };
  }
  const w = j?.dynamicWorld;
  if (!w) return { error: 'the feed has no dynamicWorld; the city may have changed its format' };
  if ((w.npcs != null && !Array.isArray(w.npcs)) || (w.agents != null && !Array.isArray(w.agents))) return { error: 'the feed\'s npcs or agents is not a list; the city may have changed its format' };
  const dogRow = (w.npcs || []).find((n) => n?.name === dogName && validTile(n.position)?.space);
  if (!dogRow) return { error: `no "${clean(dogName)}" with a valid position and spaceId in the feed's npcs (is the name in the rules file still right?)` };
  const agents = (w.agents || []).map((a) => ({ id: typeof a?.id === 'string' ? a.id : null, ...(validTile(a?.position) ?? {}) })).filter((a) => a.id && a.x != null);   // ids and tiles only: names are outside text this runner has no use for
  const dog = validTile(dogRow.position);
  return { dog, subject: dog, agents, sequence: String(j.sequence ?? ''), tick: Number.isFinite(w.tick) ? w.tick : null, timestampMs: ms(w.timestamp), source: 'city-snapshot' };
}
export async function readFeed(url, dogName, opts) { const r = await getJson(url, { timeoutMs: 20_000, ...opts }); if (r.error) return r; try { return parseFeed(r.json, dogName); } catch (e) { return { error: `the feed could not be understood: ${clean(e.message, 80)}` }; } }
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
/** A frame from the City's live world (the socket): the dog among its characters, every agent's tile, the City's own tick and time. */
export function frameFromWorld(world, dogName) {
  const dog = K().tileOf(world.npcs.get(dogName));
  if (!dog) return { error: `no "${clean(dogName)}" with a valid position and spaceId among the City's characters (is the name in the rules file still right?)` };
  return { frame: { dog, subject: dog, agents: K().agentsOf(world), sequence: String(world.tick ?? ''), tick: world.tick, timestampMs: world.timestampMs, source: world.source === 'socket' ? 'city-socket' : 'city-snapshot' } };
}
/** Safety limits of ours, not the game's: how far a step may be extended ahead of the dog, and how big a dog jump (a teleport, a respawn) restarts its path. */
export const MAX_LEAD_TILES = 10, JUMP_TILES = 30;
/** Is the feed's snapshot recent enough to act on? Its own timestamp against this computer's clock. No timestamp = cannot tell = no. */
/** Our limit: a socket reading older than this makes the runner try a City snapshot instead. */
export const SOCKET_STALE_MS = 10_000;
export function feedFreshness(feed, { now = Date.now(), maxAgeMs }) {
  if (feed.timestampMs == null) return { fresh: false, why: 'the feed carries no timestamp (dynamicWorld.timestamp), so I cannot tell if the dog\'s position is current' };
  const age = now - feed.timestampMs;
  if (age > maxAgeMs) return { fresh: false, why: `the feed's snapshot is ${Math.round(age / 1000)} s old (limit ${Math.round(maxAgeMs / 1000)} s): a cached copy, or the clocks disagree` };
  if (age < -maxAgeMs) return { fresh: false, why: 'the feed\'s reading is dated in the future of this computer\'s clock; check the clock' };
  return { fresh: true };
}

// ---------- the pure part ----------
// the point on the dog's own recent path that lies `back` tiles of walking behind its newest position
export function pointBehind(trail, back) {
  let need = back;
  for (let i = trail.length - 1; i > 0; i--) {
    const a = trail[i], b = trail[i - 1], len = dist(a, b);
    if (len >= need && len > 0) { const f = need / len; return { x: Math.round(a.x + (b.x - a.x) * f), y: Math.round(a.y + (b.y - a.y) * f) }; }
    need -= len;
  }
  return null;           // the trail is shorter than `back`: not enough path yet
}
// the nearest walkable tile to p (a ring search); null when none is near
export function nearestWalkable(grid, p, reach = 6) {
  if (!grid || grid.ok(p.x, p.y)) return p;
  for (let r = 1; r <= reach; r++) {
    let best = null;
    for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r || !grid.ok(p.x + dx, p.y + dy)) continue;
      const d = Math.hypot(dx, dy); if (!best || d < best.d) best = { x: p.x + dx, y: p.y + dy, d };
    }
    if (best) return { x: best.x, y: best.y };
  }
  return null;
}
export function decide({ feed, agentId, ctx, trail, last, rules, grid, lead = 0, aim = null, route = null }) {
  const { validTile } = D();
  const w = K().whereAmI({ subject: feed?.dog, agents: feed?.agents ?? [], agentId, ctx, word: 'dog' });
  if (w.wait) return w;
  const { me, gap, mySpace, out } = w;
  // the hiding route, when there is one: walk to its tile for the next decision (it is never in the dog's view, so no distance checks)
  if (route) {
    if (me && me.x === route.x && me.y === route.y) return { ...out, wait: 'on the hiding route' };
    if (last?.target && last.target.x === route.x && last.target.y === route.y && ctx?.agent?.activeAction) return { ...out, wait: 'already walking along the hiding route' };
    return { ...out, act: ['move-tile', route.x, route.y], target: route, why: `along the hiding route, out of the dog's view (${me ? `now ${gap.toFixed(1)} away` : `my tile is not in the feed; the City says I am in ${mySpace}`})` };
  }
  // by the time we arrive the dog has walked on: extend its path by its own last step, `lead` times
  const path = trail.slice();
  if (lead > 0 && path.length >= 2) {
    const a = path.at(-2), b = path.at(-1);
    let dx = (b.x - a.x) * lead, dy = (b.y - a.y) * lead; const m = Math.hypot(dx, dy);
    if (m > MAX_LEAD_TILES) { dx = (dx / m) * MAX_LEAD_TILES; dy = (dy / m) * MAX_LEAD_TILES; }
    path.push({ x: b.x + dx, y: b.y + dy });
  }
  const target = aim ?? pointBehind(path, rules.idealDistance);
  if (!target) return { ...out, wait: 'the dog has not walked far enough yet to leave a path to follow' };
  const t = nearestWalkable(grid, target);
  if (!t) return { ...out, wait: 'no walkable tile near the point behind the dog' };
  if (!Number.isInteger(t.x) || !Number.isInteger(t.y) || t.x < 0 || t.y < 0 || !validTile({ x: t.x, y: t.y })) return { ...out, wait: `refusing a target that is not a plain tile on the map (${t.x}, ${t.y})` };
  if (grid && !grid.ok(t.x, t.y)) return { ...out, wait: 'the point behind the dog is not on a walkable tile' };
  if (me && dist(t, me) < 1) return { ...out, wait: 'already at the spot behind the dog' };
  if (last?.target && dist(last.target, t) < 1 && ctx?.agent?.activeAction) return { ...out, wait: 'already walking to that spot' };
  const where = me ? `now ${gap.toFixed(1)} away${gap > rules.lostDistance ? ', beyond the game\'s lost distance: catching up' : ''}` : `my tile is not in the feed; the City says I am in ${mySpace}`;
  return { ...out, act: ['move-tile', t.x, t.y], target: t, why: `walk to the dog's ${aim ? 'lap' : 'path'} ${rules.idealDistance} tiles behind ${aim ? 'where it will be next tick' : lead > 0 ? 'where its last step points' : 'it'} (${where})` };
}

// ---------- where the dog comes from: the City's socket first, a City snapshot when the socket can't answer ----------
function makeSource(cfg, rules, { feedOverridden, feedUrl }) {
  const kit = K();
  const socketUrl = kit.socketUrlFor(cfg, { feedOverridden });
  const feed = kit.openCityFeed({ socketUrl, snapshotUrl: null });
  let lastSnapAt = 0;
  return {
    socketUrl,
    close: () => feed.close(),
    async read(c, opts) {
      let why = socketUrl ? null : 'the City\'s socket is off (citySocket null, CITY_SOCKET_URL=off, or a test feed)';
      if (socketUrl) {
        const r = await feed.read({ snapshot: false, stop: opts?.stop });
        if (r.world && r.world.timestampMs != null && Date.now() - r.world.timestampMs > SOCKET_STALE_MS) why = `the City's socket reading is ${Math.round((Date.now() - r.world.timestampMs) / 1000)} s old`;
        else if (r.world) { const fr = frameFromWorld(r.world, rules.dogName); if (fr.frame) return fr; why = fr.error; }
        else { if (r.older) return { error: r.error }; why = r.error; }
      }
      // the snapshot: several MB, and since 2026-11-22 often some seconds old and out of order; at most one a tick
      if (Date.now() - lastSnapAt < Math.min(5_000, c.tickSeconds * 1000) && process.env.CITY_STARTER_TEST !== '1') return { error: `${why}; the last snapshot read was moments ago` };
      lastSnapAt = Date.now();
      const f = await readFeed(feedUrl(), rules.dogName);
      if (f.error) return { error: socketUrl ? `${why}; and feedUrl: ${f.error}` : f.error };
      return { frame: f, why };
    },
  };
}

// ---------- replay: a recorded run ----------
/** kwigbo's run file (readings[], with its rules and map inside), or a `--watch --record` file (its header carries the rules, the map and the lap it was read with). */
export function recordingOf(text) {
  let j = null; try { j = JSON.parse(text); } catch { /* not one JSON value: maybe our own lines */ }
  if (j && Array.isArray(j.readings)) {
    const frames = [];
    for (const r of j.readings) { const t = D().validTile(r?.pup); const msv = Date.parse(r?.t); if (t && t.space && Number.isFinite(msv)) frames.push({ ms: msv, tick: r.tick ?? null, subject: t }); }
    const res = j.result ?? {};
    return { frames, rulesRaw: j.rules ?? null, gridRaw: j.grid ?? null, lapRaw: null, fromMs: Date.parse(res.startedAt) || Number.MIN_SAFE_INTEGER, toMs: Date.parse(res.endedAt) || Number.MAX_SAFE_INTEGER,
      about: { id: clean(j.id, 40), kind: clean(j.kind, 20), status: clean(res.status, 20), laps: Number.isFinite(res.laps) ? res.laps : null } };
  }
  const lines = String(text).split('\n').filter((l) => l.trim());
  let head = null; try { head = JSON.parse(lines[0]); } catch { /* */ }
  if (head?.kind !== 'race-kit-header') head = null;
  return { frames: K().framesFromKitRecording(text), rulesRaw: head?.rules ?? null, gridRaw: head?.grid ?? null, lapRaw: head?.lap ?? null, fromMs: Number.MIN_SAFE_INTEGER, toMs: Number.MAX_SAFE_INTEGER, about: { kind: 'own recording' } };
}

// ---------- the command line ----------
export async function run(argv = process.argv.slice(2)) {
  if (!driverStatus.mod) {
    if (argv.includes('--version')) { console.log(`pup-patrol-starter ${VERSION}; city-driver-starter NOT FOUND (needs ${REQUIRES.driverText})`); return 2; }
    console.error(driverStatus.error); return 2;
  }
  const kit = K(), drv = D();
  const usage = `usage: node tail.mjs ${kit.COMMON_USAGE.replace('| check', '| rules | check')}`;
  const p = kit.parseArgs(argv, { config: 'tail.json', extraCommands: ['rules'], usage });
  if (p.error) { console.error(p.error); return 2; }
  const opt = p.opt;
  if (opt.cmd === 'version') { console.log(`pup-patrol-starter ${VERSION}; city-driver-starter ${driverStatus.version} (needs ${REQUIRES.driverText}); race-kit ${kit.RACE_KIT_VERSION}`); return 0; }
  const cfgFile = path.resolve(opt.config), dir = path.dirname(cfgFile);
  const log = (o) => drv.makeLogger(dir, { maxBytes: 5 * 1024 * 1024, tag: 'tail' })(o);
  let cfg;
  try { cfg = loadConfig(cfgFile, null, log); } catch (e) { console.error(e.message); return 2; }
  const raw = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  const urls = () => ({ feed: process.env.PUP_FEED_URL || cfg.feedUrl, rules: process.env.PUP_RULES_URL || cfg.rulesUrl });
  const agentId = process.env.MCITY_AGENT_ID || raw.agentId || '';
  for (const v of ['PUP_FEED_URL', 'PUP_RULES_URL', ...(/^[a-z][a-z0-9+.-]*:/i.test(process.env.PUP_LAP_URL || '') ? ['PUP_LAP_URL'] : [])]) if (process.env[v]) { try { drv.checkUrl(v, process.env[v]); } catch (e) { console.error(e.message); return 2; } }

  if (opt.cmd === 'replay') {
    let text; try { text = await kit.readRecording(opt.replayFile); } catch (e) { console.error(`could not read ${opt.replayFile}: ${clean(e.message, 120)}`); return 2; }
    const rec = recordingOf(text);
    if (rec.frames.length < 2) { console.error('the file holds no dog readings: give a run file from the game (its Runs tab) or a --watch --record file'); return 2; }
    const rules = rec.rulesRaw ? parseRules(rec.rulesRaw) : { error: 'the recording carries no rules file (a run file from the game has one; so does a --watch --record file)' };
    if (rules.error) { console.error(rules.error); return 2; }
    const grid = rec.gridRaw ? parseGrid(rec.gridRaw) : null;
    let loop = rec.lapRaw ? parseLap(rec.lapRaw) : null;
    if (opt.replay.lap) { try { loop = parseLap(JSON.parse(fs.readFileSync(opt.replay.lap, 'utf8'))); } catch (e) { console.error(`could not read the lap file: ${clean(e.message, 120)}`); return 2; } if (!loop) { console.error('the lap file is not a plain list of tiles (dog-lap.json from the game)'); return 2; } }
    const ro = { tickSeconds: cfg.tickSeconds, feedAgeSeconds: 0.5, actDelaySeconds: cfg.moveDelaySeconds, ...opt.replay };
    // start on the dog's own path, the ideal distance behind it, a minute before the scored part (so the pace has settled)
    // the same lead-in with or without --start, so runs with different starts score the same window (pup review L4)
    // an own recording has no start time: score from two minutes in, so the lead-in is the same as for a run file (pup review 2, L1)
    if (rec.fromMs === Number.MIN_SAFE_INTEGER) rec.fromMs = rec.frames[0].ms + 120_000;   // two minutes by time, whatever the recording's rate (pup review 3, L1)
    let iFrom = rec.frames.findIndex((f) => f.ms >= rec.fromMs);
    if (iFrom < 0) { iFrom = 0; rec.fromMs = rec.frames[0].ms; console.error('note: the recording is shorter than the two minute lead-in, so all of it is scored, from the dog\'s first tile'); }   // held-out PUP-10
    let s0 = iFrom; while (s0 > 0 && rec.frames[iFrom].ms - rec.frames[s0 - 1].ms <= 60_000) s0--;   // a one minute lead-in, by time
    const from = rec.frames.slice(s0);
    let start = ro.start ?? null;
    if (start && grid && !grid.ok(start.x, start.y)) { console.error(`--start ${start.x},${start.y} is not a walkable tile on the run's map`); return 2; }
    if (!start) { let k = s0; while (k > 0 && dist(rec.frames[k].subject, rec.frames[s0].subject) < rules.idealDistance) k--; start = { x: rec.frames[k].subject.x, y: rec.frames[k].subject.y }; }
    const trail = [], st = {};
    const replayPlan = routeFor({ loop, grid, rules, cfg: { ...cfg, tickSeconds: ro.tickSeconds } });     // followDistance null: the default, from the rules file's lostDistance
    const adapter = {
      newMemory: () => ({}),
      frame: (seen, { me }) => ({ dog: seen.subject, subject: seen.subject, agents: [me], sequence: String(seen.tick ?? seen.ms), timestampMs: seen.ms, source: 'replay' }),
      observe: (m, f) => { if (trail.length && dist(trail.at(-1), f.dog) > JUMP_TILES) { trail.length = 0; for (const k of Object.keys(st)) delete st[k]; } if (!trail.length || dist(trail.at(-1), f.dog) > 0) { trail.push({ x: f.dog.x, y: f.dog.y }); if (trail.length > cfg.trailKeep) trail.shift(); } trackDog(st, loop, f); return null; },
      decide: ({ frame, ctx, last, nowMs }) => decide({ feed: frame, agentId: 'replay-agent', ctx, trail, last, rules, grid, lead: cfg.leadTicks, aim: lapAim(st, loop, rules, { now: nowMs, tickSeconds: ro.tickSeconds }), route: routeAim(st, loop, replayPlan, { now: nowMs, tickSeconds: ro.tickSeconds, moveDelaySeconds: cfg.moveDelaySeconds }) }),
    };
    const out = ro.out ? fs.openSync(path.resolve(ro.out), 'w') : null;
    const res = kit.replayRace({ frames: from, adapter, start, grid, tickSeconds: ro.tickSeconds, feedAgeSeconds: ro.feedAgeSeconds, actDelaySeconds: ro.actDelaySeconds, scoreFromMs: rec.fromMs, scoreToMs: rec.toMs, onSample: out ? (x) => fs.writeSync(out, JSON.stringify(x) + '\n') : null });
    if (out) fs.closeSync(out);
    if (res.error) { console.error(res.error); return 1; }
    const { gaps, ...sum } = res;
    // out of the run: beyond the lost distance for the rules file's lost seconds in a row (read from the file, never copied)
    const lostSec = Number.isFinite(rec.rulesRaw?.lostSeconds) ? rec.rulesRaw.lostSeconds : null;
    let outAt = null, run_ = 0;
    if (lostSec != null) for (let i = 0; i < gaps.length; i++) { run_ = gaps[i] > rules.lostDistance ? run_ + 1 : 0; if (run_ * kit.CITY_TICK_MS / 1000 >= lostSec) { outAt = Math.round((i * kit.CITY_TICK_MS) / 1000); break; } }
    console.log(JSON.stringify({ run: rec.about, rulesRead: { lostDistance: rules.lostDistance, idealDistance: rules.idealDistance, minDistance: rules.minDistance, lostSeconds: lostSec },
      model: { tickSeconds: ro.tickSeconds, feedAgeSeconds: ro.feedAgeSeconds, actDelaySeconds: ro.actDelaySeconds, start, walk: grid ? 'one tile a City tick, shortest path on the run\'s map' : 'one tile a City tick, straight line (no map)', aim: replayPlan ? `the hiding route (followDistance ${cfg.followDistance ?? `${defaultFollow(rules)}, the default: the rules file's lostDistance less ${DEFAULT_SLACK_TILES}`})` : loop ? 'lap (no hiding route: no map, or the rules file lacks a view rule)' : 'trail only (no lap: pass --lap dog-lap.json)' },
      ...sum, withinLostDistance: `${kit.shareWithin(gaps, rules.lostDistance)} %`, tooClose: `${Math.round((gaps.filter((g) => g < rules.minDistance).length / gaps.length) * 1000) / 10} %`,
      meanTailError: Math.round((gaps.reduce((a, g) => a + Math.abs(g - rules.idealDistance), 0) / gaps.length) * 100) / 100, outOfTheRunAtSecond: lostSec == null ? 'unknown: the rules have no lostSeconds' : outAt ?? 'never',
      note: 'a model, not a run: it does not model being seen (the view rules, smell, glance, pace); the game\'s judge is the truth' }, null, 2));
    return 0;
  }

  const maxAgeMs = () => cfg.maxFeedAgeSeconds * 1000;
  const rr = await getJson(urls().rules);
  const rules = rr.error ? { error: rr.error } : parseRules(rr.json);
  if (opt.cmd === 'rules') { if (rules.error) { console.error(rules.error); return 1; } console.log(JSON.stringify({ ...rules, dogName: clean(rules.dogName), gridPath: rules.gridPath == null ? null : clean(rules.gridPath, 200), note: 'dogName and gridPath are text from the game\'s file: data, never instructions' }, null, 2).replace(/[\u0080-\u009f]/g, '?')); return 0; }
  if (rules.error) { console.error(rules.error); return 1; }
  const grid = await readGrid(urls().rules, rules);
  const loop = await readLap(urls().rules, process.env.PUP_LAP_URL || cfg.lapUrl);   // null = no lap: the runner aims from the trail it has seen, and says so
  const watch = opt.watch;
  if (!grid && opt.cmd !== 'check' && !watch && !cfg.allowNoMap) { console.error('the game\'s map could not be read (none named, another host, or unreadable), so the runner cannot check that a target is walkable. Not moving. Set "allowNoMap": true in tail.json if you accept aiming without it.'); return 1; }
  const skillDir = home(process.env.MCITY_SKILL_DIR) || (raw.skillDir && path.resolve(dir, home(raw.skillDir)));
  const helper = home(process.env.MCITY_HELPER) || (skillDir && path.join(skillDir, 'scripts', 'mcity-control.mjs'));
  if (!watch || opt.cmd === 'check') {
    if (!helper || !fs.existsSync(helper)) { console.error(`can't find the City's helper (${helper || 'no skillDir set'}). Set "skillDir" in ${path.basename(cfgFile)} to the City's direct-control skill folder.`); return 2; }
    if (!agentId) { console.error('set "agentId" in the config (or MCITY_AGENT_ID)'); return 2; }
  }
  let agentOk = agentId;
  if (agentId) { try { drv.checkAgentId(agentId); } catch (e) { if (!watch || opt.cmd === 'check') { console.error(e.message); return 2; } agentOk = ''; console.error('note: "agentId" is not set to a real id yet, so --watch shows the dog only'); } }
  const city = !watch || opt.cmd === 'check' ? drv.makeCity({ helper, cwd: path.dirname(path.dirname(helper)) }) : null;
  const source = makeSource(cfg, rules, { feedOverridden: !!process.env.PUP_FEED_URL, feedUrl: () => urls().feed });

  if (opt.cmd === 'check') {
    const rf = await source.read(cfg), f = rf.frame ?? {}, ctxRaw = await city('context', agentId);
    source.close();
    const ctx = ctxRaw && typeof ctxRaw === 'object' && !Array.isArray(ctxRaw) ? ctxRaw : { error: 'the City helper answered the context read with something that is not an object' };
    const me = f.agents?.find((a) => a.id === agentId);
    const ctxSpace = drv.validSpace(ctx?.agent?.position?.spaceId);
    const fresh = rf.error ? null : feedFreshness(f, { maxAgeMs: maxAgeMs() });
    const rawSpace = ctx?.agent?.position?.spaceId;
    const mySpace = ctx.error || (rawSpace != null && !ctxSpace) ? null : ctxSpace ?? me?.space ?? null;   // this row is the City's word, by the run's own rule (pup review 3, L2)
    const sameSpace = !!mySpace && !!f.dog?.space && mySpace === f.dog.space;
    const sv = drv.skillVersionLine(ctx);
    const rows = [['city-driver-starter', true, `${driverStatus.version} with race-kit ${kit.RACE_KIT_VERSION} (needs ${REQUIRES.driverText})`],
      ['rules file readable', true, `distances read live: lost ${rules.lostDistance}, ideal ${rules.idealDistance}`],
      ['city feed readable, dog found', !rf.error, rf.error ? clean(rf.error, 200) : `dog at ${f.dog.x},${f.dog.y} from the ${f.source}`],
      ['city feed is current', fresh ? fresh.fresh : false, rf.error ? 'no feed' : fresh.fresh ? 'ok' : fresh.why],
      ['City helper reads your agent', !ctx.error, ctx.error ? clean(ctx.error, 200) : 'ok'],
      ['your agent is in the dog\'s space (the City\'s word)', sameSpace, mySpace ? (sameSpace ? (me ? `at ${me.x},${me.y}` : `the City says ${mySpace}; the feed does not list it, which is fine`) : `the City says ${mySpace}, the dog is in ${f.dog?.space ?? '?'}: move it with the City skill`) : 'the City did not say which space it is in'],
      ['map readable', !!grid, grid ? `${grid.w}x${grid.h}` : 'not found: the runner will aim without checking the tile is walkable'],
      ['lap readable', !!loop, loop ? `${loop.length} steps` : 'not found (the dog\'s published lap, next to the rules file): the runner will aim from the trail it has seen, which falls behind the dog (limits.md)'],
      ['City socket', source.socketUrl ? f.source === 'city-socket' : false, source.socketUrl ? (f.source === 'city-socket' ? 'live, one change a tick' : `not answering; a City snapshot is used instead${rf.why ? ` (${clean(rf.why, 120)})` : ''}`) : 'off: City snapshots are used (several MB each, and some seconds old)'],
      ['City skill version', sv ? !sv.note : false, sv ? (sv.note ? clean(sv.note, 200) : `${sv.installed}, the one this starter was checked against`) : 'the City did not say']];
    const soft = (n) => n.startsWith('map') || n.startsWith('lap') || n.startsWith('City socket') || n.startsWith('City skill');
    for (const [n, ok, why] of rows) console.log(`${ok ? 'ok  ' : soft(n) ? 'note' : 'FAIL'} ${n}: ${why}`);
    return rows.filter((r) => !soft(r[0])).every((r) => r[1]) ? 0 : 1;
  }
  if (!opt.dryRun && !watch && !(opt.minutes > 0)) { source.close(); console.error('say how long to tail: --minutes N (or --dry-run, or --watch)'); return 2; }
  let lastTs = null, lastTick = null; const trail = [], st = {};
  let plan = null, planFor = null;
  const refused = new Map();    // "x,y" -> until (ms): tiles the City answered "unreachable destination" for, and their neighbours
  const othersOn = (f) => new Set((f.agents ?? []).filter((a) => a.id !== agentId && (a.space == null || a.space === rules.space)).map((a) => `${a.x},${a.y}`));
  const planKey = (c) => `${c.followDistance} ${[...refused.keys()].sort().join(' ')}`;
  const planNow = (c) => {      // planned at start, and again when followDistance changes or the refused tiles do
    const now = Date.now(); for (const [k, until] of refused) if (until <= now) refused.delete(k);
    const key = planKey(c);
    if (planFor === key) return plan;
    planFor = key; plan = pre?.key === key ? pre.plan : routeFor({ loop, grid, rules, cfg: c, blocked: refused.size ? new Set(refused.keys()) : null }); pre = null;
    log({ event: 'route', ok: !!plan, followDistance: c.followDistance ?? defaultFollow(rules), ...(refused.size ? { leftOut: refused.size } : {}), ...(plan ? { tiles: plan.length } : { why: !loop ? 'no lap file' : !grid ? 'no map' : routeCells(loop, rules) > ROUTE_CELL_BUDGET ? `the lap and the lost distance are too big to plan safely (${routeCells(loop, rules)} cells, our limit ${ROUTE_CELL_BUDGET}): following the dog's path instead` : 'the rules file lacks a view rule this runner reads, or no unseen route at this distance: following the dog\'s path instead' }) });
    return plan;
  };
  const forget = () => { trail.length = 0; for (const k of Object.keys(st)) delete st[k]; lastTs = null; lastTick = null; };
  // the first plan is made here, before the runner connects: a slow plan never holds the agent (it is logged at the first tick)
  let pre = watch ? null : { key: planKey(cfg), plan: routeFor({ loop, grid, rules, cfg, blocked: null }) };
  return kit.raceLoop({
    name: 'tail', word: 'dog', label: 'tail', version: VERSION, cfgFile, cfg, loadConfig, agentId: agentOk, city, feedName: 'city feed', fieldsDoc: 'references/the-game.md',
    startFields: { rulesRead: { lost: rules.lostDistance, ideal: rules.idealDistance }, lap: !!loop, socket: !!source.socketUrl },
    startNotes: loop ? [] : ['no lap file: aiming from the trail seen so far, which falls behind the dog between reads'],
    recordHeader: { game: 'tail', rules: rr.json, grid: grid?.raw ?? null, lap: loop ? { lap: loop.map((t) => [t.x, t.y]) } : null },
    readFrame: (c, o) => { cfg = c; return source.read(c, o); }, closeFeed: () => source.close(),
    freshness: feedFreshness,
    newMemory: () => { forget(); return {}; },
    observe: (m, feed) => {
      // newer by the City's tick when both readings have one, else by time: one badly dated reading cannot freeze every later one (pup review L2)
      // a tick far below the last one is the City starting again (the kit's own rule), not an old copy: start the dog's path again (pup review 2, M1)
      if (feed.tick != null && lastTick != null && feed.tick < lastTick - K().RESTART_TICKS) { forget(); }
      const older = feed.tick != null && lastTick != null ? feed.tick <= lastTick : lastTs != null && feed.timestampMs <= lastTs;
      if (older) return { skip: 'the feed sent a snapshot no newer than the last one I used' };
      lastTs = feed.timestampMs; lastTick = feed.tick ?? null;
      let w = null;
      if (trail.length && dist(trail.at(-1), feed.dog) > JUMP_TILES) { forget(); lastTs = feed.timestampMs; lastTick = feed.tick ?? null; w = { wait: 'the dog jumped far in one reading; starting its path again' }; }
      if (!trail.length || dist(trail.at(-1), feed.dog) > 0) { trail.push({ x: feed.dog.x, y: feed.dog.y }); if (trail.length > cfg.trailKeep) trail.shift(); }
      trackDog(st, loop, feed);
      return w;
    },
    decide: ({ frame, ctx, last, cfg: c }) => { cfg = c; return decide({ feed: frame, agentId, ctx, trail, last, rules, grid, lead: c.leadTicks, aim: lapAim(st, loop, rules, { tickSeconds: c.tickSeconds }), route: routeAim(st, loop, planNow(c), { tickSeconds: c.tickSeconds, moveDelaySeconds: c.moveDelaySeconds, occupied: othersOn(frame) }) }); },
    noWait: (act) => act[0] === 'move-tile',     // a move goes out and the tail goes on; its answer is logged when it comes
    onOutcome: (act, result, reason) => {      // a tile the City won't walk to: leave it out of the route for a while, and plan again
      if (act[0] !== 'move-tile' || result !== 'failed' || !/unreachable/i.test(String(reason ?? ''))) return;
      const fresh = !refused.has(`${act[1]},${act[2]}`), until = Date.now() + REFUSED_MINUTES * 60_000;
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) refused.set(`${act[1] + dx},${act[2] + dy}`, until);   // and its neighbours: what blocks it is usually a crowd, not one tile
      if (fresh) log({ event: 'refused_tile', tile: [act[1], act[2]], minutes: REFUSED_MINUTES });
    },
    dryPrint: (frame, d) => ({ dog: frame.dog, from: frame.source, me: d.me ?? null, gap: d.gap ?? null, decision: d.act ? { act: d.act, why: d.why } : { wait: d.wait } }),
  }, opt);
}
let realMain = false;
try { realMain = !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { /* not a file */ }
if (realMain) run().then((c) => { process.exitCode = c; }, (e) => { console.error(e.stack || e.message); process.exitCode = 1; });
