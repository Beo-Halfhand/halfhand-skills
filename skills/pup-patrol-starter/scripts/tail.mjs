#!/usr/bin/env node
// tail.mjs: a first Tail the Pup Patrol runner for your own Midnight City agent. It reads the city's public
// feed, finds the patrol dog and your agent, and walks your agent along the dog's own recent path, a set
// distance behind it. The distances come from the game's published rules file at run time, and the dog's path from the lap
// the game publishes next to it: this file holds none of the game's numbers. It sits on top of city-driver-starter 0.2.x: it uses that driver's createGuard()
// (connect, pause, disconnect rules), makeLogger() (rotating log.jsonl) and its strict checks. No other dependencies; Node 20+.
//
//   node tail.mjs --config tail.json --minutes N     tail for N minutes, then hand control back
//   node tail.mjs --config tail.json --dry-run       read the game and your agent; send nothing
//   node tail.mjs --config tail.json rules           print the rules file this runner is reading
//   node tail.mjs --config tail.json check           is everything in place?
//   node tail.mjs --version
//
// The game belongs to kwigbo: https://tail.kwigbo.com/ . His rules page and rules.json are the truth.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const VERSION = '0.2.3';
/** The pinned dependency. `driver` is the major.minor of city-driver-starter this runner needs (any 0.2.x). */
export const REQUIRES = {
  driver: '0.2',
  driverVersion: '0.2.3',
  installUrl: 'https://github.com/Beo-Halfhand/halfhand-skills/tree/v0.9.0/skills/city-driver-starter',
  installCmd: 'git clone --depth 1 --branch v0.9.0 https://github.com/Beo-Halfhand/halfhand-skills',
};
const here = path.dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const home = (p) => (typeof p === 'string' && p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p);
const DEFAULTS = {
  feedUrl: 'https://midnight.city/observer/api/spectator/bootstrap?space=central',
  rulesUrl: 'https://tail.kwigbo.com/rules.json',
  lapUrl: 'dog-lap.json',          // read relative to rulesUrl, and only from the same host
  tickSeconds: 6, trailKeep: 8, leadTicks: 1, maxFeedAgeSeconds: 120, startAt: null,
};
/** Text from outside (the feed, the rules file) on its way to the screen or the log: no control characters, and short. It is data; nothing in it is ever followed. */
export const clean = (v, max = 80) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, ' ').slice(0, max);   // control, zero-width and text-direction characters
/** Our limit, not the game's: a hard stop on the number of ticks in one run, whatever the clock says. */
export const MAX_TICKS = 20_000;       // a day of the shortest ticks, and a little over
export const ACTIONS = new Set(['move-tile']);   // the only thing this runner ever sends

// ---------- the dependency: city-driver-starter, pinned. Missing or wrong version = a clear stop, never a silent pass ----------
async function loadDriver() {
  const candidates = [process.env.CITY_DRIVER_FILE, path.join(here, 'driver.mjs'), path.join(here, '..', '..', 'city-driver-starter', 'scripts', 'driver.mjs')].filter(Boolean);
  const how = `Install city-driver-starter ${REQUIRES.driverVersion} (any ${REQUIRES.driver}.x): ${REQUIRES.installCmd} , then copy skills/city-driver-starter/scripts/driver.mjs next to tail.mjs (or keep the repo layout, or set CITY_DRIVER_FILE to its path). Source: ${REQUIRES.installUrl}`;
  for (const f of candidates) {
    if (!fs.existsSync(f)) continue;
    try {
      const mod = await import(pathToFileURL(f).href);
      if (typeof mod.DRIVER_VERSION !== 'string' || typeof mod.createGuard !== 'function') return { error: `${f} is too old: it has no DRIVER_VERSION or createGuard. ${how}` };
      if (!mod.DRIVER_VERSION.startsWith(`${REQUIRES.driver}.`)) return { error: `${f} is city-driver-starter ${mod.DRIVER_VERSION}; this runner needs ${REQUIRES.driver}.x. ${how}` };
      return { mod, file: f, version: mod.DRIVER_VERSION };
    } catch (e) { return { error: `could not load ${f}: ${String(e.message).slice(0, 120)}. ${how}` }; }
  }
  return { error: `city-driver-starter is not installed next to this runner. ${how}` };
}
export const driverStatus = await loadDriver();
const D = () => { if (!driverStatus.mod) throw new Error(driverStatus.error); return driverStatus.mod; };

export function loadConfig(file, last, log = () => {}) {
  try {
    const { strictNumber } = D();
    const cfg = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
    strictNumber('tickSeconds', cfg.tickSeconds, { min: 5, max: 3600 });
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
    if (last?.badConfig) log({ event: 'config_ok' });
    return cfg;
  } catch (e) {
    if (!last) throw new Error(`config ${file}: ${e.message}`);
    log({ event: 'config_error', error: e.message, kept: 'last good config' });
    return { ...last, badConfig: true };
  }
}

// ---------- the game's rules file: we read the numbers, we never copy them ----------
const dist1 = (v) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 10_000;
export function parseRules(j) {
  const need = { lostDistance: j?.lostDistance, minDistance: j?.spot?.minDistance, frontDistance: j?.spot?.frontDistance, idealDistance: j?.idealDistance };
  const bad = Object.entries(need).filter(([, v]) => !dist1(v)).map(([k]) => k);
  if (bad.length) return { error: `the rules file is missing or has an unusable ${bad.join(', ')} (each must be a finite number above 0); the game may have changed its format (read its rules page)` };
  if (typeof j?.subject?.name !== 'string' || !j.subject.name.trim() || j.subject.name.length > 80) return { error: 'the rules file has no subject.name (the dog\'s name), so the dog can\'t be found in the feed' };
  const { validSpace } = D();
  return { ...need, dogName: typeof j.subject?.name === 'string' ? j.subject.name : null, space: validSpace(j.subject?.spaceId) ?? 'central', entrySeconds: Number.isFinite(j.entrySeconds) ? j.entrySeconds : null, gridPath: typeof j.map?.grid === 'string' ? j.map.grid : null };
}
export const MAX_BODY_CHARS = 30_000_000;   // a feed or rules file bigger than this is refused unparsed
const getJson = async (url, { fetchImpl = fetch, timeoutMs = 15_000 } = {}) => {
  try {
    const r = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' }, redirect: 'error' });
    if (!r.ok) return { error: `${new URL(url).host} answered HTTP ${r.status}` };
    const tooBig = { error: `${new URL(url).host} sent more than ${MAX_BODY_CHARS / 1e6} MB; refusing to read it` };
    let text;
    const reader = r.body?.getReader?.();
    if (reader) {                                   // count as it arrives, and stop at the cap (a small compressed body can unpack to gigabytes)
      const parts = []; let n = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        n += value.byteLength;
        if (n > MAX_BODY_CHARS) { await reader.cancel().catch(() => {}); return tooBig; }
        parts.push(value);
      }
      text = Buffer.concat(parts).toString('utf8');
    } else text = await r.text();
    if (text.length > MAX_BODY_CHARS) return tooBig;
    return { json: JSON.parse(text) };
  } catch (e) { return { error: `could not read ${(() => { try { const u = new URL(url); return u.origin + u.pathname; } catch { return 'a bad address'; } })()}: ${e instanceof SyntaxError ? 'it is not JSON' : clean(e.message, 100)}` }; }
};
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
  return r.error ? null : parseGrid(r.json);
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

// ---------- the city's public feed ----------
const ms = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
export function parseFeed(j, dogName) {
  const { validTile } = D();
  const w = j?.dynamicWorld;
  if (!w) return { error: 'the feed has no dynamicWorld; the city may have changed its format' };
  if ((w.npcs != null && !Array.isArray(w.npcs)) || (w.agents != null && !Array.isArray(w.agents))) return { error: 'the feed\'s npcs or agents is not a list; the city may have changed its format' };
  const dogRow = (w.npcs || []).find((n) => n?.name === dogName && validTile(n.position)?.space);
  if (!dogRow) return { error: `no "${clean(dogName)}" with a valid position and spaceId in the feed's npcs (is the name in the rules file still right?)` };
  const agents = (w.agents || []).map((a) => ({ id: typeof a?.id === 'string' ? a.id : null, ...(validTile(a?.position) ?? {}) })).filter((a) => a.id && a.x != null);   // ids and tiles only: names are outside text this runner has no use for
  return { dog: validTile(dogRow.position), agents, sequence: String(j.sequence ?? ''), timestampMs: ms(w.timestamp) };
}
export async function readFeed(url, dogName, opts) { const r = await getJson(url, { timeoutMs: 20_000, ...opts }); if (r.error) return r; try { return parseFeed(r.json, dogName); } catch (e) { return { error: `the feed could not be understood: ${clean(e.message, 80)}` }; } }
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
/** Safety limits of ours, not the game's: how far a step may be extended ahead of the dog, and how big a dog jump (a teleport, a respawn) restarts its path. */
export const MAX_LEAD_TILES = 10, JUMP_TILES = 30;
/** Is the feed's snapshot recent enough to act on? Its own timestamp against this computer's clock. No timestamp = cannot tell = no. */
export function feedFreshness(feed, { now = Date.now(), maxAgeMs }) {
  if (feed.timestampMs == null) return { fresh: false, why: 'the feed carries no timestamp (dynamicWorld.timestamp), so I cannot tell if the dog\'s position is current' };
  const age = now - feed.timestampMs;
  if (age > maxAgeMs) return { fresh: false, why: `the feed's snapshot is ${Math.round(age / 1000)} s old (limit ${Math.round(maxAgeMs / 1000)} s): a cached copy, or the clocks disagree` };
  if (age < -maxAgeMs) return { fresh: false, why: 'the feed\'s snapshot is dated in the future of this computer\'s clock; check the clock' };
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
export function decide({ feed, agentId, ctx, trail, last, rules, grid, lead = 0, aim = null }) {
  const { validTile, validSpace } = D();
  if (ctx?.agent?.activeModule?.locksCommonActions) return { wait: 'an event has the agent; only event actions are allowed' };
  if (!validSpace(feed?.dog?.space)) return { wait: 'the dog reading has no valid space (spaceId), so I cannot tell whether my agent is in the same place. Not moving', gap: null };
  // WHERE the agent is comes from the City's own context. The feed is a list that can leave an agent out: not being in it says nothing about the place.
  const ctxSpace = validSpace(ctx?.agent?.position?.spaceId);
  const mine = feed.agents.filter((a) => a.id === agentId);
  if (mine.length > 1 && new Set(mine.map((a) => `${a.x},${a.y},${a.space}`)).size > 1) return { wait: 'the feed lists my agent twice at different tiles; not moving until it makes sense', gap: null };
  const me = mine[0] || null;
  const mySpace = ctxSpace ?? me?.space ?? null;
  if (mySpace && feed.dog.space && mySpace !== feed.dog.space) return { wait: `the City says my agent is in ${mySpace}; the dog is in ${feed.dog.space}. Move it there with the City skill`, me, gap: null };
  if (!mySpace) return { wait: me ? 'the City did not say which space my agent is in and its row in the feed names none, so I cannot tell if it is in the dog\'s space. Not moving' : 'my agent is not in the feed and the City did not say which space it is in, so I cannot tell where it is. Not moving', gap: null };
  const gap = me ? dist(me, feed.dog) : null, out = { me, gap, ...(me ? {} : { unlisted: true }) };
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

// ---------- the loop ----------
export async function run(argv = process.argv.slice(2)) {
  const opt = { config: 'tail.json', dryRun: false, minutes: null, cmd: 'tail', fast: false, crashAfter: null };
  const usage = 'usage: node tail.mjs [--config tail.json] [--minutes N | --dry-run | rules | check | --version]';
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--config') { opt.config = argv[++i]; if (!opt.config) { console.error(`--config needs a file\n${usage}`); return 2; } }
    else if (a === '--minutes') {
      if (!driverStatus.mod) { console.error(driverStatus.error); return 2; }
      try { opt.minutes = D().parseCliNumber('--minutes', argv[++i], { min: 0, max: 24 * 60, exclusiveMin: true }); } catch (e) { console.error(e.message); return 2; }
    }
    else if (a === '--dry-run') opt.dryRun = true;
    else if (a === '--version') { console.log(`pup-patrol-starter ${VERSION}; city-driver-starter ${driverStatus.version ?? 'NOT FOUND'} (needs ${REQUIRES.driver}.x)`); return driverStatus.mod ? 0 : 2; }
    else if ((a === '--fast' || a === '--crash-after') && process.env.CITY_STARTER_TEST !== '1') { console.error(`${a} is for the self-test only (it would read the city's feed 20 times a second)`); return 2; }
    else if (a === '--fast') opt.fast = true;                 // tests only
    else if (a === '--crash-after') opt.crashAfter = Number(argv[++i]);   // tests only: throw after N ticks
    else if (a === 'rules' || a === 'check') opt.cmd = a;
    else { console.error(`unknown option ${a}\n${usage}`); return 2; }
  }
  if (!driverStatus.mod) { console.error(driverStatus.error); return 2; }
  const { makeCity, readPause, createGuard, makeLogger, checkAgentId } = driverStatus.mod;
  const cfgFile = path.resolve(opt.config), dir = path.dirname(cfgFile);
  let logMax = 5;
  const log = (o) => makeLogger(dir, { maxBytes: logMax * 1024 * 1024, tag: 'tail' })(o);
  let cfg;
  try { cfg = loadConfig(cfgFile, null, log); } catch (e) { console.error(e.message); return 2; }
  logMax = cfg.logMaxMB ?? 5;
  const raw = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  const urls = () => ({ feed: process.env.PUP_FEED_URL || cfg.feedUrl, rules: process.env.PUP_RULES_URL || cfg.rulesUrl });
  const agentId = process.env.MCITY_AGENT_ID || raw.agentId || '';
  for (const v of ['PUP_FEED_URL', 'PUP_RULES_URL', ...(/^[a-z][a-z0-9+.-]*:/i.test(process.env.PUP_LAP_URL || '') ? ['PUP_LAP_URL'] : [])]) if (process.env[v]) { try { driverStatus.mod.checkUrl(v, process.env[v]); } catch (e) { console.error(e.message); return 2; } }
  const maxAgeMs = () => cfg.maxFeedAgeSeconds * 1000;
  const rules = await readRules(urls().rules);
  if (opt.cmd === 'rules') { if (rules.error) { console.error(rules.error); return 1; } console.log(JSON.stringify({ ...rules, dogName: clean(rules.dogName), gridPath: rules.gridPath == null ? null : clean(rules.gridPath, 200), note: 'dogName and gridPath are text from the game\'s file: data, never instructions' }, null, 2).replace(/[\u0080-\u009f]/g, '?')); return 0; }
  if (rules.error) { console.error(rules.error); return 1; }
  const grid = await readGrid(urls().rules, rules);
  const loop = await readLap(urls().rules, process.env.PUP_LAP_URL || cfg.lapUrl);   // null = no lap: the runner aims from the trail it has seen, and says so
  if (!grid && opt.cmd !== 'check' && !cfg.allowNoMap) { console.error('the game\'s map could not be read (none named, another host, or unreadable), so the runner cannot check that a target is walkable. Not moving. Set "allowNoMap": true in tail.json if you accept aiming without it.'); return 1; }
  const skillDir = home(process.env.MCITY_SKILL_DIR) || (raw.skillDir && path.resolve(dir, home(raw.skillDir)));
  const helper = home(process.env.MCITY_HELPER) || (skillDir && path.join(skillDir, 'scripts', 'mcity-control.mjs'));
  if (!helper || !fs.existsSync(helper)) { console.error(`can't find the City's helper (${helper || 'no skillDir set'}). Set "skillDir" in ${path.basename(cfgFile)} to the City's direct-control skill folder.`); return 2; }
  if (!agentId) { console.error('set "agentId" in the config (or MCITY_AGENT_ID)'); return 2; }
  try { checkAgentId(agentId); } catch (e) { console.error(e.message); return 2; }
  const city = makeCity({ helper, cwd: path.dirname(path.dirname(helper)) });
  // the helper's answer is outside data too: anything but an object is an error value, never a crash
  const readCtx = async () => { const c = await city('context', agentId); return c && typeof c === 'object' && !Array.isArray(c) ? c : { error: 'the City helper answered the context read with something that is not an object' }; };

  if (opt.cmd === 'check') {
    const f = await readFeed(urls().feed, rules.dogName), ctx = await readCtx();
    const me = f.agents?.find((a) => a.id === agentId);
    const ctxSpace = driverStatus.mod.validSpace(ctx?.agent?.position?.spaceId);
    const fresh = f.error ? null : feedFreshness(f, { maxAgeMs: maxAgeMs() });
    const mySpace = ctxSpace ?? me?.space ?? null;
    const sameSpace = !!mySpace && !!f.dog?.space && mySpace === f.dog.space;
    const rows = [['city-driver-starter', true, `${driverStatus.version} (needs ${REQUIRES.driver}.x)`],
      ['rules file readable', true, `distances read live: lost ${rules.lostDistance}, ideal ${rules.idealDistance}`],
      ['city feed readable, dog found', !f.error, f.error || `dog at ${f.dog.x},${f.dog.y}`],
      ['city feed is current', fresh ? fresh.fresh : false, f.error ? 'no feed' : fresh.fresh ? 'ok' : fresh.why],
      ['City helper reads your agent', !ctx.error, ctx.error ? clean(ctx.error, 200) : 'ok'],
      ['your agent is in the dog\'s space (the City\'s word)', sameSpace, mySpace ? (sameSpace ? (me ? `at ${me.x},${me.y}` : `the City says ${mySpace}; the feed does not list it, which is fine`) : `the City says ${mySpace}, the dog is in ${f.dog?.space ?? '?'}: move it with the City skill`) : 'the City did not say which space it is in'],
      ['map readable', !!grid, grid ? `${grid.w}x${grid.h}` : 'not found: the runner will aim without checking the tile is walkable'],
      ['lap readable', !!loop, loop ? `${loop.length} steps` : 'not found (the dog\'s published lap, next to the rules file): the runner will aim from the trail it has seen, which falls behind the dog (limits.md)']];
    const soft = (n) => n.startsWith('map') || n.startsWith('lap');
    for (const [n, ok, why] of rows) console.log(`${ok ? 'ok  ' : soft(n) ? 'note' : 'FAIL'} ${n}: ${why}`);
    return rows.filter((r) => !soft(r[0])).every((r) => r[1]) ? 0 : 1;
  }
  if (!opt.dryRun && !(opt.minutes > 0)) { console.error('say how long to tail: --minutes N (or --dry-run)'); return 2; }

  const guard = createGuard({ dir, runner: 'tail', city, log, dryRun: opt.dryRun, agentId, canSend: () => Date.now() < endAt && readPause(dir, Date.now(), 'tail')?.expired !== false });
  let last = null, lastSeq = null, fails = 0, rest = 0, code = 0, go = true, endAt = Date.now() + 120_000, triedConnect = false, leaseRetry = false;   // endAt: a dry run gets two minutes; a real run gets --minutes below
  const trail = [], st = {}; let lastTs = null;      // st: the dog's place and pace on its lap
  const forget = () => { trail.length = 0; for (const k of Object.keys(st)) delete st[k]; };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => guard.requestStop('signal'));
  const nap = async (t) => {      // sleep in 1 s slices so a PAUSE-tail or Ctrl-C is seen quickly
    if (opt.fast) t = 50;
    t = Math.min(t, Math.max(0, endAt - Date.now()));      // never sleep past the end of --minutes
    for (let left = t; left > 0 && !guard.stop; left -= 1000) {
      const p = readPause(dir, Date.now(), 'tail');
      if (!guard.pausedFor && p && !p.expired) return;
      if (guard.pausedFor && (!p || p.expired || p.at !== guard.pausedFor)) return;
      await sleep(Math.min(1000, left));
    }
  };
  log({ event: 'start', version: VERSION, driver: driverStatus.version, dryRun: opt.dryRun, minutes: opt.minutes ?? null, rulesRead: { lost: rules.lostDistance, ideal: rules.idealDistance }, lap: !!loop });
  if (!loop) log({ event: 'note', note: 'no lap file: aiming from the trail seen so far, which falls behind the dog between reads' });
  try {
    if (cfg.startAt && !opt.dryRun) while (Date.now() < Date.parse(cfg.startAt) && !guard.stop) { await sleep(opt.fast ? 50 : 1000); cfg = loadConfig(cfgFile, cfg, log); }
    endAt = Date.now() + (opt.minutes ? opt.minutes * 60_000 : 120_000);
    for (let tick = 0; go && tick < (opt.dryRun ? 1 : MAX_TICKS) && !guard.stop && Date.now() < endAt; tick++) {
      if (opt.crashAfter != null && tick >= opt.crashAfter) throw new Error('test crash');
      cfg = loadConfig(cfgFile, cfg, log); logMax = cfg.logMaxMB ?? 5;
      const ps = await guard.pauseStep();
      if (ps === 'paused') { if (opt.dryRun) { console.error('dry run: PAUSE-tail is in place, so nothing was decided'); break; } await nap(5000); continue; }
      if (ps === 'resume-failed') { triedConnect = true; await nap(cfg.tickSeconds * 1000); continue; }
      if (ps === 'resumed') { forget(); last = null; lastSeq = null; lastTs = null; }
      // the first connect comes AFTER the pause check: a PAUSE-tail that is already there at start means the agent is never taken
      // and after a pause lifted with a failed reconnect, nothing is read or sent until it connects again
      if (!opt.dryRun && (!guard.connected || leaseRetry)) {
        if (guard.stop) break;
        const first = !triedConnect, afterLease = leaseRetry; triedConnect = true; leaseRetry = false;
        if (!(await guard.connect())) {
          if (first) { console.error('connect failed; see log.jsonl'); code = 1; break; }
          if (guard.unclear) { guard.stop ||= 'unclear'; break; }
          if (guard.stop) break;
          // our lease ran out and the ONE reconnect was not granted: as on a move, that is "something else has it". Stop; never keep knocking
          if (afterLease) { guard.lose({ error: 'the reconnect after a lost lease was not granted' }); break; }
          log({ event: 'wait', why: 'not connected (the reconnect failed): trying again next tick, sending nothing' }); await nap(cfg.tickSeconds * 1000); continue;
        }
      }
      const feed = await readFeed(urls().feed, rules.dogName);
      if (feed.error) { log({ event: 'read_failed', read: 'city feed', error: feed.error }); if (opt.dryRun) { console.error(clean('dry run: nothing decided: ' + feed.error, 300)); code = 1; break; } await nap(cfg.tickSeconds * 1000); continue; }
      const fr = feedFreshness(feed, { maxAgeMs: maxAgeMs() });
      if (!fr.fresh) { log({ event: 'wait', why: `stale feed: ${fr.why}. Sending nothing` }); if (opt.dryRun) { console.error(clean('dry run: nothing decided: ' + `stale feed: ${fr.why}`, 300)); code = 1; break; } await nap(cfg.tickSeconds * 1000); continue; }
      if (lastTs != null && feed.timestampMs <= lastTs) { log({ event: 'wait', why: 'the feed sent a snapshot no newer than the last one I used' }); await nap(cfg.tickSeconds * 1000); continue; }
      lastTs = feed.timestampMs;
      if (feed.sequence !== '' && feed.sequence === lastSeq) { log({ event: 'wait', why: 'the feed has not changed since my last read' }); await nap(cfg.tickSeconds * 1000); continue; }
      lastSeq = feed.sequence;
      if (trail.length && dist(trail.at(-1), feed.dog) > JUMP_TILES) { forget(); log({ event: 'wait', why: 'the dog jumped far in one reading; starting its path again' }); }
      if (!trail.length || dist(trail.at(-1), feed.dog) > 0) { trail.push({ x: feed.dog.x, y: feed.dog.y }); if (trail.length > cfg.trailKeep) trail.shift(); }
      const ctx = await readCtx();
      trackDog(st, loop, feed);
      if (ctx.error) {
        log({ event: 'read_failed', read: 'context', error: ctx.error });
        if (opt.dryRun) { console.error(clean('dry run: nothing decided: ' + `the City's context: ${ctx.error}`, 300)); code = 1; break; } 
        // a read that says the agent is no longer ours is believed: stop on "taken", reconnect at the top of the next tick on "lease ran out"
        if (driverStatus.mod.isControlLost(ctx)) { guard.lose(ctx); break; }
        // `connected` is left as it is, so the way out still sends its disconnect if this was only a passing error that reads like a lost lease
        if (driverStatus.mod.isLeaseLost(ctx) && guard.connected && !leaseRetry) { leaseRetry = true; log({ event: 'lease_lost', error: ctx.error, on: 'context' }); }
        await nap(cfg.tickSeconds * 1000); continue;
      }
      const d = decide({ feed, agentId, ctx, trail, last, rules, grid, lead: cfg.leadTicks, aim: lapAim(st, loop, rules, { tickSeconds: cfg.tickSeconds }) });
      log({ event: 'tick', dog: [feed.dog.x, feed.dog.y], me: d.me ? [d.me.x, d.me.y] : null, gap: d.gap == null ? null : Math.round(d.gap * 10) / 10 });
      if (rest > 0) { rest--; log({ event: 'wait', why: 'resting after repeated failures' }); }
      else if (d.wait) log({ event: 'wait', why: d.wait });
      else if (opt.dryRun) log({ event: 'would', act: d.act, why: d.why });
      else {
        if (!ACTIONS.has(d.act[0])) throw new Error(`refusing unknown action ${d.act[0]}`);
        if (readPause(dir, Date.now(), 'tail')?.expired === false) { log({ event: 'wait', why: 'a pause arrived while I was reading; not sending' }); continue; }
        const r = await guard.act(...d.act);
        if (r.skipped) continue;      // the guard refused the send (a stop, the time limit or a pause came up while reading); the loop head decides what is next
        const o = r.outcome || {}, result = r.error ? 'error' : o.status || 'unknown';
        log(r.error ? { event: 'act', act: d.act, why: d.why, result, error: r.error } : { event: 'act', act: d.act, why: d.why, submitted: r.submitted === true, result: clean(result, 40), ...(o.reason ? { reason: clean(o.reason, 200) } : {}) });
        if (guard.stop) break;
        if (result === 'failed' || result === 'error') { if (++fails >= 3) { fails = 0; rest = 3; log({ event: 'backoff', ticks: 3 }); } } else { fails = 0; last = { target: d.target }; }
      }
      if (opt.dryRun) { console.log(JSON.stringify({ dog: feed.dog, me: d.me ?? null, gap: d.gap ?? null, decision: d.act ? { act: d.act, why: d.why } : { wait: d.wait } }, null, 2).replace(/[\u0080-\u009f]/g, '?')); break; }
      await nap(cfg.tickSeconds * 1000);
    }
  } catch (e) {
    code = 1; log({ event: 'crashed', error: String(e.message).slice(0, 200) }); console.error(`The tail crashed: ${e.message}. It will now hand control back.`);
  } finally {
    // every way out ends here: one disconnect attempt, and the exit code says whether it worked
    if (!(await guard.finish())) { code = 1; console.error('Could NOT hand control back (the City\'s disconnect failed). Don\'t connect by hand until you have checked the City; see log.jsonl.'); }
  }
  if (guard.stop === 'skill') { code = 3; console.error("The City's skill updated itself. Re-read its SKILL.md and check the fields in references/the-game.md and city-driver-starter's references/the-city.md, then start the tail again."); }
  if (guard.stop === 'unclear') { code = 1; console.error(`Stopped: the City's answer to a reconnect could not be read, so the tail stopped rather than guess who has the agent. See ${path.join(dir, 'log.jsonl')}.`); }
  if (guard.stop === 'control') { code = 1; console.error(`Stopped: something else has this agent, so the tail did not reconnect. See ${path.join(dir, 'log.jsonl')}.`); }
  log({ event: 'stop', ...(typeof guard.stop === 'string' ? { why: guard.stop } : {}) });
  return code;
}
let realMain = false;
try { realMain = !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { /* not a file */ }
if (realMain) run().then((c) => { process.exitCode = c; }, (e) => { console.error(e.stack || e.message); process.exitCode = 1; });
