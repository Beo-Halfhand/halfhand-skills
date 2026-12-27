#!/usr/bin/env node
// chase.mjs: a first Pig Chase runner for your own Midnight City agent. It finds the pig in the City's own live feed (the spectator
// socket, one change a tick; the race's public feed when the socket can't answer), reads the race's schedule from the race's feed, and
// sends your agent toward the pig through the City's own direct-control helper. It sits on city-driver-starter 0.3.x, 0.4.x, 0.5.x, 0.6.x or 0.7.x: its race-kit.mjs
// (the loop, the socket, replay) and driver.mjs (connect, pause and disconnect rules, the rotating log). No other dependencies; Node 20+.
//
//   node chase.mjs --config chase.json --minutes N            chase for N minutes, then hand control back
//   node chase.mjs --config chase.json --dry-run [--minutes N]  read the race and your agent, decide, send nothing (one look, or N minutes)
//   node chase.mjs --config chase.json --watch [--minutes N] [--record FILE]   watch the pig only: never reads or touches your agent
//   node chase.mjs --config chase.json replay FILE            run this file's own decide() over a recorded race, offline
//   node chase.mjs --config chase.json next | results | check
//   node chase.mjs --version
//
// The race belongs to fōmz: https://pig-chase.night-shift-mc.workers.dev/ . Read its rules page for the numbers (how close counts, how
// long a race runs, where it starts). This file holds none of them.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const VERSION = '0.3.6';
/** The pinned dependency: city-driver-starter 0.3.x, 0.4.x, 0.5.x, 0.6.x or 0.7.x, for its driver.mjs and race-kit.mjs (0.4.0 added setup and update, 0.5.0 the field fixes, 0.6.0 plain commands and named holds; none changed the race kit's rules). */
export const REQUIRES = {
  drivers: ['0.3', '0.4', '0.5', '0.6', '0.7'],
  driverText: '0.3.x, 0.4.x, 0.5.x, 0.6.x or 0.7.x',
  driverVersion: '0.7.0',
  installUrl: 'https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/city-driver-starter',
  installCmd: 'git clone --depth 1 https://github.com/Beo-Halfhand/halfhand-skills',
};
const here = path.dirname(fileURLToPath(import.meta.url));
const home = (p) => (typeof p === 'string' && p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p);
const DEFAULTS = {
  feedUrl: 'https://pig-chase.night-shift-mc.workers.dev/api/live',
  historyUrl: 'https://pig-chase.night-shift-mc.workers.dev/api/history',
  pigName: 'guinea-pig',                       // how the pig is named among the City's characters (npcs)
  tickSeconds: 6, reissueTiles: 2, leadTicks: 0, maxFeedAgeSeconds: 120, gate: null, startAt: null,   // leadTicks 0 (Beo, 2026-12-04): until the loop is known, aim at the pig's own tile
  followGapTiles: 3, lapLeadTiles: 10, moveDelaySeconds: 2.5, lapFile: 'pig-lap.json',    // 2.5: measured live, 2026-12-03 (a move starts about 2.5 s after it is sent)
};
/** How often the race's own feed is read for its schedule while the City's socket gives the pig: fōmz asks for about once a minute. */
export const RACE_META_EVERY_MS = 60_000;
/** Our limits, not the race's: how long past the gate time the runner keeps waiting at your gate for the pig's crossing, and how old a socket reading may be before the race feed is tried instead. */
export const GATE_WAIT_MAX_MS = 10 * 60_000, SOCKET_STALE_MS = 10_000;
/** Our limits: how long before the gate time the runner goes to your gate, and from when it reads the race's schedule every tick to see the start. */
export const GATE_LEAD_MS = 15 * 60_000, START_WATCH_MS = 60_000;

// ---------- the dependency: city-driver-starter 0.3.x, 0.4.x, 0.5.x, 0.6.x or 0.7.x (race-kit.mjs, which brings driver.mjs). Missing or wrong = a clear stop ----------
async function loadKit() {
  const candidates = [process.env.CITY_RACE_KIT_FILE, path.join(here, 'race-kit.mjs'), path.join(here, '..', '..', 'city-driver-starter', 'scripts', 'race-kit.mjs')].filter(Boolean);
  const how = `Install city-driver-starter ${REQUIRES.driverVersion} (any ${REQUIRES.driverText}): ${REQUIRES.installCmd} , then copy skills/city-driver-starter/scripts/driver.mjs AND race-kit.mjs next to chase.mjs (or keep the repo layout, or set CITY_RACE_KIT_FILE to race-kit.mjs, with driver.mjs beside it). Source: ${REQUIRES.installUrl}`;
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
export const ACTIONS = new Set(['move-tile']);   // the only thing this runner ever sends
export const clean = (v, max = 60) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, ' ').slice(0, max);
export const MAX_TICKS = 20_000;
export const MAX_BODY_CHARS = 30_000_000;
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// ---------- config (re-read every tick; a bad edit keeps the last good one) ----------
export function loadConfig(file, last, log = () => {}) {
  try {
    const { strictNumber } = D();
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('the config must be a JSON object, like chase.example.json');
    const cfg = { ...DEFAULTS, ...j };
    strictNumber('tickSeconds', cfg.tickSeconds, { min: 5, max: 3600 });
    strictNumber('reissueTiles', cfg.reissueTiles, { min: 1, max: 1000 });
    strictNumber('leadTicks', cfg.leadTicks, { min: 0, max: 20 });
    strictNumber('maxFeedAgeSeconds', cfg.maxFeedAgeSeconds, { min: 10, max: 3600 });
    strictNumber('followGapTiles', cfg.followGapTiles, { min: 0, max: 15, int: true });
    strictNumber('lapLeadTiles', cfg.lapLeadTiles, { min: 0, max: 60, int: true });
    strictNumber('moveDelaySeconds', cfg.moveDelaySeconds, { min: 0, max: 10 });
    if (cfg.lapFile !== null && !(typeof cfg.lapFile === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.json$/.test(cfg.lapFile))) throw new Error('lapFile must be a plain file name ending in .json (it lives next to the config), or null for none');
    if (cfg.logMaxMB !== undefined) strictNumber('logMaxMB', cfg.logMaxMB, { min: 0.1, max: 1000 });
    if (cfg.gate != null) {
      if (!(Array.isArray(cfg.gate) && cfg.gate.length === 2)) throw new Error('gate must be [x, y] or null');
      strictNumber('gate x', cfg.gate[0], { min: -100000, max: 100000, int: true }); strictNumber('gate y', cfg.gate[1], { min: -100000, max: 100000, int: true });
    }
    if (cfg.startAt != null && !(typeof cfg.startAt === 'string' && Number.isFinite(Date.parse(cfg.startAt)))) throw new Error('startAt must be a date like 2026-01-01T00:00:00Z or null');
    if (cfg.startAt != null && Date.parse(cfg.startAt) > Date.now() + 7 * 86_400_000) throw new Error('startAt is more than 7 days away: start the runner closer to the time (a long wait is refused, not cut short, so the agent never starts early)');
    if (typeof cfg.pigName !== 'string' || !cfg.pigName.trim() || cfg.pigName.length > 80) throw new Error('pigName must be the pig\'s name among the City\'s characters');
    D().checkUrl('feedUrl', cfg.feedUrl); D().checkUrl('historyUrl', cfg.historyUrl);
    if (cfg.citySocket != null && cfg.citySocket !== false) { if (typeof cfg.citySocket !== 'string' || !/^wss?:\/\//.test(cfg.citySocket)) throw new Error('citySocket must be a wss:// address, or null for none'); }
    if (last?.badConfig) log({ event: 'config_ok' });
    return cfg;
  } catch (e) {
    if (!last) throw new Error(`config ${file}: ${cfgErr(e)}`);
    log({ event: 'config_error', error: cfgErr(e), kept: 'last good config' });
    return { ...last, badConfig: true };
  }
}

// ---------- the race's public feed (what each field means is in references/the-race.md) ----------
export async function readFeed(url, opts = {}) {
  const r = await K().getJson(url, { timeoutMs: 10_000, ...opts });
  if (r.error) return { error: `the race feed could not be read: ${r.error}` };
  try { return parseFeed(r.json); } catch (e) { return { error: `the race feed could not be understood: ${clean(e.message, 80)}` }; }
}
const ms = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 8.64e15 ? v : null);   // a time a Date can hold
const word = (v) => (v == null ? null : clean(typeof v === 'string' ? v : JSON.stringify(v), 40));
export function parseRace(j) {
  const r = j?.race;
  return r && typeof r === 'object' ? { gateMs: ms(r.gateMs), startMs: ms(r.startMs), id: r.id ?? null, kind: r.kind == null ? 'official' : r.kind, status: r.status ?? null } : null;   // kind omitted = official (fōmz, 2026-11-28)
}
/** The feed's own time: collection.serverMs, when the race's server gave this answer. nowMs is older: when the race last read the City. A feed without a collection part has only nowMs. */
export const feedClock = (j) => { const s = ms(j?.collection?.serverMs), n = ms(j?.nowMs); return s != null && n != null ? Math.max(s, n) : s ?? n; };
export function parseFeed(j) {
  const { validTile } = D();
  const l = j?.latest;
  const pig = validTile(l?.pig);
  if (!l || !pig || !pig.space) return { error: 'the feed has no valid pig reading (latest.pig is missing, or its x, y or spaceId is not a plain tile, or it names no space); the race may be down or its format changed' };
  const agents = (Array.isArray(l.agents) ? l.agents : []).map((a) => ({ id: typeof a?.id === 'string' ? a.id : null, ...(validTile(a?.position) ?? {}) })).filter((a) => a.id && a.x != null);   // ids and tiles only
  return {
    pig, subject: pig, agents, sequence: String(l.sequence ?? ''), tick: Number.isFinite(l.tick) ? l.tick : null, sourceMs: ms(l.sourceMs), nowMs: feedClock(j), readMs: ms(j.nowMs),
    phase: j.phase ?? null, mode: j.mode ?? null, race: parseRace(j), source: 'race-feed',
  };
}
/** Safety limits of ours, not the race's: how far ahead of the pig a target may be aimed, and how big a pig jump resets the aim. */
export const MAX_LEAD_TILES = 10, JUMP_TILES = 30;

/**
 * Is the reading recent enough to act on? For the race feed, three clocks must agree: the reading's age on the feed's own clock
 * (nowMs - sourceMs; nowMs is the server's time, see feedClock), the race's last look at the City (readMs) against this computer's
 * clock (a cached copy is old by the time you get it), and nothing from the future. For the City's socket the reading carries the City's own time, checked against this computer's clock.
 */
export function feedFreshness(feed, { now = Date.now(), maxAgeMs }) {
  if (feed.sourceMs == null || feed.nowMs == null) return { fresh: false, why: 'the feed carries no timestamps (sourceMs, and serverMs or nowMs), so I cannot tell if the pig reading is current' };
  const readingAge = feed.nowMs - feed.sourceMs;
  if (readingAge > maxAgeMs) return { fresh: false, why: `the pig reading is ${Math.round(readingAge / 1000)} s old on the feed's own clock (limit ${Math.round(maxAgeMs / 1000)} s)` };
  if (readingAge < -maxAgeMs) return { fresh: false, why: 'the pig reading is dated in the future of the feed\'s own clock' };
  const lag = now - (feed.readMs ?? feed.nowMs);   // the race's last look at the City, as before serverMs, so this check is as strict as it was
  if (lag > maxAgeMs) return { fresh: false, why: `the race last read the City ${Math.round(lag / 1000)} s ago by this computer's clock: a cached copy, a race that stopped reading, or the clocks disagree (limit ${Math.round(maxAgeMs / 1000)} s)` };
  return { fresh: true };
}

// ---------- the pig's loop: learned from what it walks ----------
// The pig walks the same loop again and again. Seen one City tick at a time (the City's socket), its trail repeats after one lap; from
// then on the runner aims a few tiles ahead of the pig ALONG that loop, where the pig is going, instead of ahead in a straight line.
// The loop is saved next to the config (lapFile) and read again on the next run. If the pig leaves it, it is dropped and learned again.
export const LAP_MIN = 50, LAP_MAX = 3000, LAP_MATCH = 6, LAP_LOST_TICKS = 3;
/** Feed one pig tile (one a City tick). Returns the loop as [{x,y}] the moment it is found, else null. mem: { trail: [] }. */
export function learnLap(mem, p) {
  const t = (mem.trail ??= []), last = t.at(-1);
  if (!p || (last && last.x === p.x && last.y === p.y)) return null;
  // a jump (a missed stretch, a restart): start the trail again. The same limit as a loop file's steps, so a loop learned here always
  // loads again on the next start (outside review of 2026-12-04, M3)
  if (last && dist(last, p) > LAP_MAX_STEP) t.length = 0;
  t.push({ x: p.x, y: p.y }); if (t.length > LAP_MAX * 2) t.splice(0, t.length - LAP_MAX * 2);
  const n = t.length - 1;
  for (let i = n - LAP_MIN; i >= LAP_MATCH && n - i <= LAP_MAX; i--) {
    if (t[i].x !== p.x || t[i].y !== p.y) continue;
    let same = true; for (let j = 1; j <= LAP_MATCH && same; j++) same = t[i - j].x === t[n - j].x && t[i - j].y === t[n - j].y;
    if (same) return t.slice(i, n);
  }
  return null;
}
/** Where on the loop is the pig? A tile the loop passes twice (a dead end) is read as the one just ahead of where it was. null if off the loop. */
export function lapIndex(lap, p, prev = null) {
  let best = null;
  for (let i = 0; i < lap.length; i++) {
    if (lap[i].x !== p.x || lap[i].y !== p.y) continue;
    const ahead = prev == null ? 0 : (((i - prev) % lap.length) + lap.length) % lap.length;
    if (best === null || ahead < best.ahead) best = { i, ahead };
  }
  return best ? best.i : null;
}
export function lapFromJson(j) {
  const raw = Array.isArray(j) ? j : j?.tiles;
  if (!Array.isArray(raw) || raw.length < LAP_MIN || raw.length > LAP_MAX) return null;
  const out = [];
  for (const p of raw) { if (!Array.isArray(p) || p.length !== 2 || !p.every((v) => Number.isInteger(v) && v >= 0 && v < 100_000)) return null; out.push({ x: p[0], y: p[1] }); }
  // the pig walks one tile a City tick, so a loop it walked has steps of one tile; a file with a longer step (end to start included)
  // was not walked by the pig, and a hand-edited one could send moves anywhere (outside review of 3 December 2026, L11)
  for (let i = 0; i < out.length; i++) if (dist(out[i], out[(i + 1) % out.length]) > LAP_MAX_STEP) return null;
  return out;
}
/** The loop as this run knows it: loaded from lapFile, or learned from the pig's tiles fed to see(); dropped if the pig leaves it. */
/** The longest step between two tiles of a loop file (the pig's own steps are one tile). */
export const LAP_MAX_STEP = 2;
// save: false for `check` and `--watch`, which only look (outside review of 3 December 2026, L9); a run and a dry run save what they learn
export function lapTracker({ file = null, log = () => {}, save = true } = {}) {
  const T = { lap: null, at: null, off: 0, mem: {}, source: null };
  if (file && fs.existsSync(file)) {
    let l = null; try { l = lapFromJson(JSON.parse(fs.readFileSync(file, 'utf8'))); } catch { /* not JSON */ }
    if (l) { T.lap = l; T.source = 'file'; log({ event: 'lap_loaded', tiles: l.length, file: path.basename(file) }); }
    else log({ event: 'note', note: `${path.basename(file)} is not a loop this runner can read; it learns the loop again (one lap, about two minutes on the City's socket)` });
  }
  T.see = (p) => {
    if (!p) return;
    if (T.lap) {
      const i = lapIndex(T.lap, p, T.at);
      if (i !== null) { T.at = i; T.off = 0; return; }
      if (++T.off < LAP_LOST_TICKS) return;
      log({ event: 'lap_lost', note: `the pig is off the loop it was on (${T.source === 'file' ? 'from the saved file' : 'learned in this run'}): learning it again` });
      T.lap = null; T.at = null; T.off = 0; T.mem = {}; T.source = null;
    }
    const l = learnLap(T.mem, p);
    if (!l) return;
    T.lap = l; T.at = 0; T.source = 'learned'; T.mem = {};
    let saved = false; if (file && save) { try { saveLap(file, l); saved = true; } catch { /* a read-only folder: it still rides the loop this run */ } }
    log({ event: 'lap_learned', tiles: l.length, saved: saved ? path.basename(file) : false });
  };
  return T;
}
/** The race's map (/api/map on the race site, saved to a file): { width, height, walkable: [[true|false, run], ...] }, for replay only. */
export function mapGrid(file) {
  let j; try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  const w = j?.width, h = j?.height;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0 || w * h > 4_000_000 || !Array.isArray(j.walkable)) return null;
  const cells = new Uint8Array(w * h); let k = 0;
  for (const r of j.walkable) { if (!Array.isArray(r) || typeof r[0] !== 'boolean' || !Number.isInteger(r[1]) || r[1] < 0 || k + r[1] > w * h) return null; cells.fill(r[0] ? 1 : 0, k, k + r[1]); k += r[1]; }
  return k === w * h ? { w, h, ok: (x, y) => cells[y * w + x] === 1 } : null;
}
export function saveLap(file, lap) {
  const t = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(t, JSON.stringify({ v: 1, what: 'the guinea pig\'s loop as this runner saw it, one tile per step (learned from its own walk)', at: new Date().toISOString(), tiles: lap.map((p) => [p.x, p.y]) }) + '\n');
  fs.renameSync(t, file);
}

// ---------- the pure part: given the pig, my agent and what we did last, what one thing do we do? ----------
export function decide({ feed, agentId, ctx, last, cfg, prevPig = null, lap = null, lapAt = null }) {
  const { validTile } = D();
  const w = K().whereAmI({ subject: feed?.pig, agents: feed?.agents ?? [], agentId, ctx, word: 'pig' });
  if (w.wait) return w;
  const { me, gap, mySpace, out } = w;
  // before the pig's crossing has started the race (the crossing comes some time after the gate time), but never more than our limit past the gate time
  const r = feed.race;
  const early = r?.gateMs && !r.startMs && r.status !== 'cancelled' && feed.nowMs != null && feed.nowMs >= r.gateMs - GATE_LEAD_MS && feed.nowMs < r.gateMs + GATE_WAIT_MAX_MS;
  const sendTo = (t, why) => {
    if (!validTile({ x: t.x, y: t.y }) || !Number.isInteger(t.x) || !Number.isInteger(t.y) || t.x < 0 || t.y < 0) return { ...out, wait: `refusing a target that is not a plain tile on the map (${t.x}, ${t.y})` };
    return { ...out, act: ['move-tile', t.x, t.y], target: t, why };
  };
  // before the pig has started the race, wait for it at the gate you set from the rules page
  if (early && cfg.gate) {
    const g = { x: cfg.gate[0], y: cfg.gate[1] };
    const there = me ? dist(me, g) < 1 : false;
    const heading = last?.target && last.target.x === g.x && last.target.y === g.y && ctx?.agent?.activeAction;
    if (!there && !heading) return sendTo(g, 'a race is coming: go to the gate from the rules page');
    return { ...out, wait: 'at the gate, waiting for the pig' };
  }
  // with the loop known: aim where the pig will be when the move lands (the reading's age plus moveDelaySeconds, at one tile a City
  // tick), then lapLeadTiles further along the loop, so the agent walks with the pig instead of after it
  if (lap && lapAt != null) {
    const age = feed.nowMs != null && feed.sourceMs != null ? Math.max(0, Math.min(30, (feed.nowMs - feed.sourceMs) / 1000)) : 0;
    // followGapTiles: how far behind that point the agent rides. 0 is as close as this runner gets; each tile more scores higher (worse)
    const steps = Math.max(0, Math.round((age + cfg.moveDelaySeconds) * (1000 / K().CITY_TICK_MS)) + cfg.lapLeadTiles - cfg.followGapTiles);
    const t = lap[(lapAt + steps) % lap.length];
    const walking = !!ctx?.agent?.activeAction;
    if (walking && last?.target && dist(last.target, t) < cfg.reissueTiles) return { ...out, wait: 'still walking with the pig along its loop', lapAt };
    if (!walking && me && me.x === t.x && me.y === t.y) return { ...out, wait: 'waiting on the pig\'s loop, ahead of it', lapAt };
    return { ...sendTo(t, me ? `ride the pig's loop, ${steps} steps ahead of the reading (${gap.toFixed(1)} tiles away)` : `ride the pig's loop (my tile is not in the feed; the City says I am in ${mySpace})`), lapAt };
  }
  // by the time we arrive the pig has walked on: aim past it by its own last step, leadTicks times
  let lead = cfg.leadTicks > 0 && prevPig && dist(prevPig, feed.pig) <= JUMP_TILES ? { x: (feed.pig.x - prevPig.x) * cfg.leadTicks, y: (feed.pig.y - prevPig.y) * cfg.leadTicks } : { x: 0, y: 0 };
  const mag = Math.hypot(lead.x, lead.y);
  if (mag > MAX_LEAD_TILES) lead = { x: (lead.x / mag) * MAX_LEAD_TILES, y: (lead.y / mag) * MAX_LEAD_TILES };
  let t = { x: Math.round(feed.pig.x + lead.x), y: Math.round(feed.pig.y + lead.y) };
  if (t.x < 0 || t.y < 0) t = { x: feed.pig.x, y: feed.pig.y };
  const walking = !!ctx?.agent?.activeAction;
  const moved = last?.target ? dist(last.target, t) : null;
  if (walking && moved !== null && moved < cfg.reissueTiles) return { ...out, wait: 'still walking, the pig has not moved far from where I am heading' };
  if (!walking && gap !== null && gap < 1) return { ...out, wait: 'on the pig' };
  return sendTo(t, me ? `chase the pig (${gap.toFixed(1)} tiles away)` : `chase the pig (my tile is not in the feed; the City says I am in ${mySpace})`);
}

// ---------- where the pig comes from: the City's socket first, the race's feed when it can't answer ----------
/** A frame from the City's live world: the pig among its characters, every agent's tile, the City's own tick and time. */
export function frameFromWorld(world, { pigName, meta = null, now = Date.now() }) {
  const pig = K().tileOf(world.npcs.get(pigName));
  if (!pig) return { error: `no "${clean(pigName)}" with a tile and a space among the City's characters (is "pigName" still right?)` };
  return { frame: { pig, subject: pig, agents: K().agentsOf(world), sequence: String(world.tick ?? ''), tick: world.tick, sourceMs: world.timestampMs, nowMs: now,
    phase: meta?.phase ?? null, mode: meta?.mode ?? null, race: meta?.race ?? null, source: world.source === 'socket' ? 'city-socket' : 'city-snapshot' } };
}
function makeSource(cfg, { feedOverridden, watchOnly = false, onPig = null }) {
  const kit = K();
  const socketUrl = kit.socketUrlFor(cfg, { feedOverridden });
  // every change the socket applies (one a City tick) shows the pig's tile to the loop learner
  const feed = socketUrl ? kit.openCityFeed({ socketUrl, snapshotUrl: null, onChange: onPig ? (w) => onPig(kit.tileOf(w.npcs.get(cfg.pigName))) : null }) : null;
  let meta = null, metaAt = 0, clockOffset = 0;
  const feedUrl = () => process.env.PIG_FEED_URL || cfg.feedUrl;
  return {
    socketUrl,
    close: () => feed?.close(),
    async read(c, opts) {
      cfg = c;
      if (feed) {
        const r = await feed.read({ snapshot: false, stop: opts?.stop });
        if (r.world && r.world.timestampMs == null) r.error = 'the City\'s socket reading carries no time';
        else if (r.world && Date.now() - r.world.timestampMs > SOCKET_STALE_MS) r.error = `the City's socket reading is ${Math.round((Date.now() - r.world.timestampMs) / 1000)} s old`;
        else if (r.world) {
          // the schedule, from the race: about once a minute, as fōmz asks; every tick only while a gate is set and the start is due (pig review 2, M1)
          const g = meta?.race?.gateMs, raceNow = Date.now() + clockOffset;
          // never in --watch (it decides nothing), never for a cancelled race, and at most once a tick (pig review 3, M1)
          const startDue = !watchOnly && cfg.gate && g && !meta.race.startMs && meta.race.status !== 'cancelled' && raceNow >= g - START_WATCH_MS && raceNow < g + GATE_WAIT_MAX_MS;
          if ((startDue && Date.now() - metaAt >= cfg.tickSeconds * 1000) || Date.now() - metaAt >= RACE_META_EVERY_MS) {
            metaAt = Date.now();
            const f = await readFeed(feedUrl());
            if (!f.error) { meta = { phase: f.phase, mode: f.mode, race: f.race }; clockOffset = f.nowMs ? f.nowMs - Date.now() : 0; }
          }
          const fr = frameFromWorld(r.world, { pigName: cfg.pigName, meta, now: Date.now() });
          if (fr.frame) { fr.frame.raceNowMs = Date.now() + clockOffset; return fr; }
          r.error = fr.error;
        }
        const f = await readFeed(feedUrl());                       // the race's own feed: older, but it is the race's view
        if (f.error) return { error: `${r.error}; and ${f.error}` };
        meta = { phase: f.phase, mode: f.mode, race: f.race }; metaAt = Date.now();
        return { frame: f, why: r.error };
      }
      const f = await readFeed(feedUrl());
      return f.error ? { error: f.error } : { frame: f, why: 'the City\'s socket is off (citySocket null, CITY_SOCKET_URL=off, or a test feed)' };
    },
  };
}

// ---------- replay: a recorded race ----------
/** fōmz's evidence file (`/api/races/race-<id>`: slots[], one per City tick), or a `--watch --record` file. */
export function framesFromRecording(text) {
  let j = null; try { j = JSON.parse(text); } catch { /* not one JSON value: maybe our own lines */ }
  if (j && Array.isArray(j.slots)) {
    const frames = [];
    // two shapes seen: up to 2026-11-29 `pig: [x, y]`, `ms`, `a: { name: [x, y, counted, distance] }`; from 2026-11-30
    // `pig: { spaceId, x, y }`, `sourceMs`, `agents: { id: { name, position, distance } }`. A slot the race did not count is not used.
    const pigOf = (s) => (Array.isArray(s?.pig) ? { x: s.pig[0], y: s.pig[1], spaceId: 'central' } : s?.pig && typeof s.pig === 'object' ? { x: s.pig.x, y: s.pig.y, spaceId: s.pig.spaceId ?? 'central' } : null);
    const msOf = (s) => [s?.ms, s?.sourceMs, s?.scheduledMs].find((v) => Number.isFinite(v));
    for (const s of j.slots) { const p = pigOf(s), m = msOf(s); if (!p || m === undefined || s.usable === false) continue; const t = D().validTile(p); if (t && (!frames.length || m > frames.at(-1).ms)) frames.push({ ms: m, tick: s.tick ?? null, subject: t }); }
    // the field: each agent's own mean distance over the slots it was in (the race scores differently; this is for a rough place)
    const sum = new Map();
    const rows = (s) => [...Object.entries(s?.a ?? {}).map(([k, a]) => [k, Array.isArray(a) ? a[3] : null]), ...Object.entries(s?.agents ?? {}).map(([k, a]) => [k, a?.distance])];
    for (const s of j.slots) if (s?.usable !== false) for (const [name, d] of rows(s)) { if (!Number.isFinite(d)) continue; const e = sum.get(name) ?? { n: 0, d: 0 }; e.n++; e.d += d; sum.set(name, e); }
    const field = [...sum.values()].filter((e) => e.n >= frames.length * 0.9).map((e) => e.d / e.n);
    return { frames, field, about: { id: clean(j.id, 40), kind: j.kind == null ? 'official' : clean(j.kind, 20), status: clean(j.status, 20), rulesVersion: clean(j.rulesVersion, 60) } };
  }
  return { frames: K().framesFromKitRecording(text), field: null, about: { kind: 'own recording' } };
}

// ---------- the command line ----------
/** Where a command word stands on the command line, skipping the values of options that take one (a file named "lap" is a value, not
 *  the command: outside review of 3 December 2026, L10). -1 if it isn't there. */
const TAKES_VALUE = new Set(['--config', '--minutes', '--record', '--crash-after', 'replay', '--start', '--tick', '--feed-age', '--act-delay', '--out', '--lap', '--map', '--score-within', '--finish-share']);
export function commandAt(argv, word) {
  for (let i = 0; i < argv.length; i++) { if (argv[i] === word) return i; if (TAKES_VALUE.has(argv[i])) i++; }
  return -1;
}
export async function run(argv = process.argv.slice(2)) {
  if (!driverStatus.mod) {
    if (argv.includes('--version')) { console.log(`pig-chase-starter ${VERSION}; city-driver-starter NOT FOUND (needs ${REQUIRES.driverText})`); return 2; }
    console.error(driverStatus.error); return 2;
  }
  const kit = K(), drv = D();
  const usage = `usage: node chase.mjs ${kit.COMMON_USAGE.replace('| check', '| lap FILE | next | results | check')}`;
  const li = commandAt(argv, 'lap'), lapSource = li >= 0 ? argv[li + 1] : null;      // lap FILE: build pig-lap.json from a recording
  if (li >= 0 && (!lapSource || lapSource.startsWith('-'))) { console.error(`lap needs a recorded race file\n${usage}`); return 2; }   // "lap --watch" is not a file (review L6)
  const p = kit.parseArgs(li >= 0 ? argv.filter((_, i) => i !== li && i !== li + 1) : argv, { config: 'chase.json', extraCommands: ['next', 'results'], usage });
  if (p.error) { console.error(p.error); return 2; }
  const opt = p.opt;
  if (li >= 0) { opt.cmd = 'lap'; opt.lapSource = lapSource; }
  if (opt.cmd === 'version') { console.log(`pig-chase-starter ${VERSION}; city-driver-starter ${driverStatus.version} (needs ${REQUIRES.driverText}); race-kit ${kit.RACE_KIT_VERSION}`); return 0; }
  const cfgFile = path.resolve(opt.config), dir = path.dirname(cfgFile);
  const log = (o) => drv.makeLogger(dir, { maxBytes: 5 * 1024 * 1024, tag: 'chase' })(o);
  let cfg;
  try { cfg = loadConfig(cfgFile, null, log); } catch (e) { console.error(e.message); return 2; }
  if (process.env.PIG_FEED_URL) { try { drv.checkUrl('PIG_FEED_URL', process.env.PIG_FEED_URL); } catch (e) { console.error(e.message); return 2; } }
  const raw = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  const agentId = process.env.MCITY_AGENT_ID || raw.agentId || '';
  const feedUrl = () => process.env.PIG_FEED_URL || cfg.feedUrl;

  if (opt.cmd === 'next') {
    const f = await readFeed(feedUrl());
    if (f.error) { console.error(f.error); return 1; }
    const g = f.race?.gateMs;
    console.log(JSON.stringify({ phase: word(f.phase), mode: word(f.mode), raceId: word(f.race?.id), kind: word(f.race?.kind), status: word(f.race?.status), gateUtc: g ? new Date(g).toISOString() : null, minutesToGate: g && f.nowMs ? Math.round((g - f.nowMs) / 60000) : null, started: !!f.race?.startMs }, null, 2).replace(/[\u0080-\u009f]/g, '?'));
    return 0;
  }
  if (opt.cmd === 'results') {      // the race's published results; presentation.lines is the official result (fōmz, 2026-11-28)
    const r = await kit.getJson(process.env.PIG_HISTORY_URL || cfg.historyUrl, { timeoutMs: 20_000 });
    if (r.error) { console.error(r.error); return 1; }
    const races = Array.isArray(r.json?.races) ? r.json.races : [];
    const rows = races.filter((x) => x?.status === 'finished').slice(0, 7).map((x) => ({
      id: word(x.id), kind: x.kind == null ? 'official' : word(x.kind), endUtc: ms(x.endMs) ? new Date(x.endMs).toISOString() : null,
      // the race's own count; history keeps only the top results, so counting them undercounts (pig review M1)
      qualifying: Number.isFinite(x.qualifyingFinisherCount) ? x.qualifyingFinisherCount : Array.isArray(x.results) ? x.results.filter((e) => e?.eligible === true).length : null,
      standings: (Array.isArray(x.presentation?.lines) ? x.presentation.lines : []).slice(0, 10).map((l) => (l && typeof l === 'object' ? clean([l.place != null ? `${l.place}.` : '', l.name, l.measure, l.checkpoints, l.prizeCrystals != null ? `${l.prizeCrystals} crystals` : ''].filter(Boolean).join('  '), 140) : clean(l, 140))),
      ...(x.presentation?.note ? { note: clean(x.presentation.note, 200) } : {}),
      evidence: typeof x.id === 'string' && /^race-\d{1,16}$/.test(x.id) ? `${new URL(process.env.PIG_HISTORY_URL || cfg.historyUrl).origin}/api/races/${x.id}` : null,
    }));
    console.log(JSON.stringify({ note: 'the race keeps only its last 7 races of each kind: save any evidence file you want to replay', races: rows }, null, 2).replace(/[\u0080-\u009f]/g, '?'));
    return 0;
  }
  if (opt.cmd === 'lap') {      // build pig-lap.json from a recorded race: for a runner that cannot hold the City's socket
    let text; try { text = await kit.readRecording(opt.lapSource); } catch (e) { console.error(`could not read ${opt.lapSource}: ${clean(e.message, 120)}`); return 2; }
    const rec = framesFromRecording(text);
    const mem = {}; let lap = null;
    for (const fr of rec.frames) { lap = learnLap(mem, fr.subject); if (lap) break; }
    if (!lap) { console.error(`no full loop of the pig in ${path.basename(opt.lapSource)} (${rec.frames.length} readings): it needs one reading every City tick for at least one lap, like a race's evidence file or a --watch --record file`); return 1; }
    if (!cfg.lapFile) { console.error('lapFile is null in the config: nowhere to save the loop'); return 2; }
    const file = path.join(dir, cfg.lapFile); saveLap(file, lap);
    console.log(`saved the pig's loop (${lap.length} tiles) to ${file}. The runner reads it at start; if the pig has changed its loop, it drops it and learns again.`);
    return 0;
  }
  if (opt.cmd === 'replay') {
    let text; try { text = await kit.readRecording(opt.replayFile); } catch (e) { console.error(`could not read ${opt.replayFile}: ${clean(e.message, 120)}`); return 2; }
    const rec = framesFromRecording(text);
    if (rec.frames.length < 2) { console.error('the file holds no pig readings: give a race evidence file from the race (results prints their addresses) or a --watch --record file'); return 2; }
    const ro = { tickSeconds: cfg.tickSeconds, feedAgeSeconds: 0.5, actDelaySeconds: cfg.moveDelaySeconds, ...opt.replay };
    // the loop: from --lap FILE (a pig-lap.json), else learned as the replay goes. A socket-like feed (a reading under 1.5 s old) shows
    // every City tick, as the live socket does; an older one (the race's own feed, polled) shows one reading a tick, like the live runner
    const everyTick = ro.feedAgeSeconds <= 1.5;
    let lapNote = 'learned during the replay';
    const tracker = lapTracker({});
    if (ro.lap) { let l = null; try { l = lapFromJson(JSON.parse(fs.readFileSync(ro.lap, 'utf8'))); } catch { /* below */ } if (!l) { console.error(`--lap ${ro.lap} is not a pig-lap.json`); return 2; } tracker.lap = l; tracker.source = 'file'; lapNote = 'from --lap'; }
    let grid = null;
    if (ro.map) { grid = mapGrid(ro.map); if (!grid) { console.error(`--map ${ro.map} is not the race's map (save /api/map from the race site)`); return 2; } }
    let prevPig = null, lapFoundMs = tracker.lap ? rec.frames[0].ms : null;
    const adapter = {
      newMemory: () => ({}),
      frame: (seen, { me, nowMs }) => ({ pig: seen.subject, subject: seen.subject, agents: [me], sequence: String(seen.tick ?? seen.ms), sourceMs: seen.ms, nowMs, race: null, source: 'replay' }),
      observe: () => null,
      tick: (_m, seen) => { tracker.see(seen.subject); if (tracker.lap && lapFoundMs == null) lapFoundMs = seen.ms; },
      decide: ({ frame, ctx, last }) => {
        if (!everyTick) { tracker.see(frame.pig); if (tracker.lap && lapFoundMs == null) lapFoundMs = frame.sourceMs; }
        const d = decide({ feed: frame, agentId: 'replay-agent', ctx, last, cfg, prevPig, lap: tracker.lap, lapAt: tracker.at }); prevPig = { x: frame.pig.x, y: frame.pig.y }; return d;
      },
    };
    const out = ro.out ? fs.openSync(path.resolve(ro.out), 'w') : null;
    const res = kit.replayRace({ frames: rec.frames, adapter, everyTick, grid, start: ro.start ?? { x: rec.frames[0].subject.x, y: rec.frames[0].subject.y }, tickSeconds: ro.tickSeconds, feedAgeSeconds: ro.feedAgeSeconds, actDelaySeconds: ro.actDelaySeconds, onSample: out ? (s) => fs.writeSync(out, JSON.stringify(s) + '\n') : null });
    if (out) fs.closeSync(out);
    if (res.error) { console.error(res.error); return 1; }
    const { gaps, ...sum } = res;
    // a score only with the race's own numbers, copied from its rules page (they are the race's to change, so none is built in)
    const W = ro.scoreWithin, within = W ? gaps.filter((g) => g <= W).length / gaps.length : null;
    const score = W ? { adjusted: Math.round((gaps.reduce((a, g) => a + Math.min(W, g), 0) / gaps.length) * 100) / 100, [`within${W}`]: `${Math.round(within * 1000) / 10} %`, ...(ro.finishShare ? { finishes: within >= ro.finishShare } : {}) } : {};
    const place = rec.field?.length ? { roughPlace: 1 + rec.field.filter((m) => m < res.meanGap).length, of: rec.field.length + 1, by: 'mean distance among the agents in nearly every slot (not the race\'s own score)' } : null;
    console.log(JSON.stringify({ race: rec.about, model: { tickSeconds: ro.tickSeconds, feedAgeSeconds: ro.feedAgeSeconds, actDelaySeconds: ro.actDelaySeconds, start: ro.start ?? 'on the pig', walk: grid ? 'one tile a City tick, on the race\'s map' : 'one tile a City tick, straight line (no map: give --map)', feed: everyTick ? 'every City tick (the City\'s socket)' : 'one reading a tick (polled)' },
      loop: tracker.lap ? { tiles: tracker.lap.length, how: lapNote, knownAfterSeconds: lapFoundMs != null ? Math.round((lapFoundMs - rec.frames[0].ms) / 1000) : null } : 'not found: the whole replay used the straight-line aim',
      ...sum, ...score,
      withinTiles: Object.fromEntries([1, 2, 3, 5].map((r) => [r, `${kit.shareWithin(gaps, r)} %`])), ...(place ? { place } : {}),
      note: W ? 'a model, not a race. adjusted: the mean gap with every gap over --score-within counted as that many tiles; finishes: within it on --finish-share of samples. The race is the judge' : 'a model, not a race. For a score, give --score-within and --finish-share from the race\'s rules page' }, null, 2));
    return 0;
  }

  const watch = opt.watch;
  const skillDir = home(process.env.MCITY_SKILL_DIR) || (raw.skillDir && path.resolve(dir, home(raw.skillDir)));
  const helper = home(process.env.MCITY_HELPER) || (skillDir && path.join(skillDir, 'scripts', 'mcity-control.mjs'));
  if (!watch || opt.cmd === 'check') {
    if (!helper || !fs.existsSync(helper)) { console.error(`can't find the City's helper (${helper || 'no skillDir set'}). Set "skillDir" in ${path.basename(cfgFile)} to the City's direct-control skill folder.`); return 2; }
    if (!agentId) { console.error('set "agentId" in the config (or MCITY_AGENT_ID)'); return 2; }
  }
  let agentOk = agentId;
  if (agentId) { try { drv.checkAgentId(agentId); } catch (e) { if (!watch || opt.cmd === 'check') { console.error(e.message); return 2; } agentOk = ''; console.error('note: "agentId" is not set to a real id yet, so --watch shows the pig only'); } }
  const city = !watch || opt.cmd === 'check' ? drv.makeCity({ helper, cwd: path.dirname(path.dirname(helper)) }) : null;
  const lookOnly = opt.cmd === 'check' || (watch && opt.cmd !== 'check');   // check and --watch only look: they never write pig-lap.json (L9)
  const tracker = lapTracker({ file: cfg.lapFile ? path.join(dir, cfg.lapFile) : null, log: opt.cmd === 'check' ? () => {} : log, save: !lookOnly });
  const source = makeSource(cfg, { feedOverridden: !!process.env.PIG_FEED_URL, watchOnly: watch && opt.cmd !== 'check', onPig: (p) => tracker.see(p) });

  if (opt.cmd === 'check') {
    const rf = await source.read(cfg), f = rf.frame ?? {}, ctxRaw = await city('context', agentId);
    const ctx = ctxRaw && typeof ctxRaw === 'object' && !Array.isArray(ctxRaw) ? ctxRaw : { error: 'not an object' };
    const race = await readFeed(feedUrl());
    source.close();
    const me = f.agents?.find((a) => a.id === agentId);
    const ctxSpace = drv.validSpace(ctx?.agent?.position?.spaceId);
    const fresh = rf.error ? null : feedFreshness(f, { maxAgeMs: cfg.maxFeedAgeSeconds * 1000 });
    const rawSpace = ctx?.agent?.position?.spaceId;
    const mySpace = ctx.error || (rawSpace != null && !ctxSpace) ? null : ctxSpace ?? me?.space ?? null;   // this row is the City's word, by the run's own rule
    const sameSpace = !!mySpace && !!f.pig?.space && mySpace === f.pig.space;
    const sv = drv.skillVersionLine(ctx);
    const rows = [['city-driver-starter', true, `${driverStatus.version} with race-kit ${kit.RACE_KIT_VERSION} (needs ${REQUIRES.driverText})`],
      ['pig found', !rf.error, rf.error ? clean(rf.error, 200) : `at ${f.pig.x},${f.pig.y} from the ${f.source}${rf.why ? ` (${clean(rf.why, 120)})` : ''}`],
      ['pig reading is current', fresh ? fresh.fresh : false, rf.error ? 'no reading' : fresh.fresh ? 'ok' : fresh.why],
      [`race feed readable (the schedule${f.source === 'city-socket' ? '; optional while the socket gives the pig' : ''})`, !race.error, race.error || `phase ${word(race.phase)}, race ${word(race.race?.id)} (${word(race.race?.kind)})`],
      ['City helper reads your agent', !ctx.error, ctx.error ? clean(ctx.error, 200) : 'ok'],
      ['your agent is in the pig\'s space (the City\'s word)', sameSpace, mySpace ? (sameSpace ? (me ? `at ${me.x},${me.y}` : `the City says ${mySpace}; the feed does not list it (it is a filtered list), which is fine`) : `the City says ${mySpace}, the pig is in ${f.pig?.space ?? '?'}: move it with the City skill`) : 'the City did not say which space it is in'],
      ['City socket (optional)', source.socketUrl ? f.source === 'city-socket' : false, source.socketUrl ? (f.source === 'city-socket' ? 'live, one change a tick' : `not answering; the race feed is used instead${rf.why ? ` (${clean(rf.why, 120)})` : ''}`) : 'off: the race feed is used (its pig is several seconds older)'],
      ['City skill version (optional)', sv ? !sv.note : false, sv ? (sv.note ? clean(sv.note, 200) : `${sv.installed}, the one this starter was checked against`) : 'the City did not say'],
      ['gate set (optional)', cfg.gate != null, cfg.gate ? 'yes' : 'not set: fine for practice; set it from the rules page for a race'],
      ['the pig\'s loop (optional)', !!tracker.lap, tracker.lap ? `${tracker.lap.length} tiles in ${cfg.lapFile}` : `none saved yet: on the City's socket it is learned in about one lap; without the socket, build it once with "chase.mjs lap <race evidence file>"`]];
    for (const [n, ok, why] of rows) console.log(`${ok ? 'ok  ' : n.includes('optional') ? 'note' : 'FAIL'} ${n}: ${why}`);
    return rows.filter((r) => !r[0].includes('optional')).every((r) => r[1]) ? 0 : 1;
  }
  if (!opt.dryRun && !watch && !(opt.minutes > 0)) { source.close(); console.error('say how long to chase: --minutes N (or --dry-run, or --watch)'); return 2; }
  let prevPig = null, prevSource = null;
  return kit.raceLoop({
    name: 'chase', word: 'pig', label: 'chase', version: VERSION, cfgFile, cfg, loadConfig, agentId: agentOk, city, feedName: 'race feed', fieldsDoc: 'references/the-race.md',
    startFields: { socket: !!source.socketUrl },
    readFrame: (c, o) => source.read(c, o), closeFeed: () => source.close(),
    noWait: (act) => act[0] === 'move-tile',     // a move goes out and the chase goes on; its answer is logged when it comes
    freshness: feedFreshness,
    newMemory: () => { prevPig = null; prevSource = null; return {}; },
    observe: () => null,
    decide: ({ frame, ctx, last, cfg: c }) => {
      const f = frame.raceNowMs != null ? { ...frame, nowMs: frame.raceNowMs } : frame;
      if (frame.source !== prevSource) { prevPig = null; prevSource = frame.source; }   // two sources, two ages: a step between them is not the pig's own step (pig review L5)
      if (frame.source !== 'city-socket') tracker.see(frame.pig);   // the socket shows every tick through onPig; another source, one reading a tick
      const d = decide({ feed: f, agentId, ctx, last, cfg: c, prevPig, lap: tracker.lap, lapAt: tracker.at }); prevPig = { x: frame.pig.x, y: frame.pig.y }; return d;
    },
    tickFields: (frame) => ({ phase: frame.phase == null ? null : clean(typeof frame.phase === 'string' ? frame.phase : JSON.stringify(frame.phase), 40) }),
    dryPrint: (frame, d) => ({ pig: frame.pig, from: frame.source, me: d.me ?? null, gap: d.gap ?? null, decision: d.act ? { act: d.act, why: d.why } : { wait: d.wait } }),
  }, opt);
}
let realMain = false;
try { realMain = !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { /* not a file */ }
if (realMain) run().then((c) => { process.exitCode = c; }, (e) => { console.error(e.stack || e.message); process.exitCode = 1; });
