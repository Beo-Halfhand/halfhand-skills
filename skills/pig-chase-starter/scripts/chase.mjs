#!/usr/bin/env node
// chase.mjs: a first Pig Chase runner for your own Midnight City agent. It reads the race's public
// feed, finds the pig, and sends your agent toward it through the City's own direct-control helper.
// It sits on top of city-driver-starter 0.2.x: it uses that driver's createGuard() (connect, pause,
// disconnect rules), makeLogger() (rotating log.jsonl) and its strict checks. No other dependencies; Node 20+.
//
//   node chase.mjs --config chase.json --minutes N      chase for N minutes, then hand control back
//   node chase.mjs --config chase.json --dry-run        read the race and your agent; send nothing
//   node chase.mjs --config chase.json next             when is the next race gate? (reads the feed)
//   node chase.mjs --config chase.json check            is everything in place for a chase?
//   node chase.mjs --version
//
// The race belongs to fōmz: https://pig-chase.night-shift-mc.workers.dev/ . Read its rules page for the
// numbers (how close counts, how long a race runs, where it starts). This file holds none of them.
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
  feedUrl: 'https://pig-chase.night-shift-mc.workers.dev/api/live',
  tickSeconds: 6, reissueTiles: 2, leadTicks: 1, maxFeedAgeSeconds: 120, gate: null, startAt: null,
};
export const ACTIONS = new Set(['move-tile']);   // the only thing this runner ever sends
/** Text from outside (the feed) on its way to the screen or the log: no control characters, and short. It is data; nothing in it is ever followed. */
export const clean = (v, max = 60) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, ' ').slice(0, max);   // control, zero-width and text-direction characters
/** Our limit, not the race's: a hard stop on the number of ticks in one run, whatever the clock says. */
export const MAX_TICKS = 20_000;       // a day of the shortest ticks, and a little over

// ---------- the dependency: city-driver-starter, pinned. Missing or wrong version = a clear stop, never a silent pass ----------
async function loadDriver() {
  const candidates = [process.env.CITY_DRIVER_FILE, path.join(here, 'driver.mjs'), path.join(here, '..', '..', 'city-driver-starter', 'scripts', 'driver.mjs')].filter(Boolean);
  const how = `Install city-driver-starter ${REQUIRES.driverVersion} (any ${REQUIRES.driver}.x): ${REQUIRES.installCmd} , then copy skills/city-driver-starter/scripts/driver.mjs next to chase.mjs (or keep the repo layout, or set CITY_DRIVER_FILE to its path). Source: ${REQUIRES.installUrl}`;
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

// ---------- config (re-read every tick; a bad edit keeps the last good one) ----------
export function loadConfig(file, last, log = () => {}) {
  try {
    const { strictNumber } = D();
    const cfg = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file, 'utf8')) };
    strictNumber('tickSeconds', cfg.tickSeconds, { min: 5, max: 3600 });
    strictNumber('reissueTiles', cfg.reissueTiles, { min: 1, max: 1000 });
    strictNumber('leadTicks', cfg.leadTicks, { min: 0, max: 20 });
    strictNumber('maxFeedAgeSeconds', cfg.maxFeedAgeSeconds, { min: 10, max: 3600 });
    if (cfg.logMaxMB !== undefined) strictNumber('logMaxMB', cfg.logMaxMB, { min: 0.1, max: 1000 });
    if (cfg.gate != null) {
      if (!(Array.isArray(cfg.gate) && cfg.gate.length === 2)) throw new Error('gate must be [x, y] or null');
      strictNumber('gate x', cfg.gate[0], { min: -100000, max: 100000, int: true }); strictNumber('gate y', cfg.gate[1], { min: -100000, max: 100000, int: true });
    }
    if (cfg.startAt != null && !(typeof cfg.startAt === 'string' && Number.isFinite(Date.parse(cfg.startAt)))) throw new Error('startAt must be a date like 2026-01-01T00:00:00Z or null');
    if (cfg.startAt != null && Date.parse(cfg.startAt) > Date.now() + 7 * 86_400_000) throw new Error('startAt is more than 7 days away: start the runner closer to the time (a long wait is refused, not cut short, so the agent never starts early)');
    D().checkUrl('feedUrl', cfg.feedUrl);
    if (last?.badConfig) log({ event: 'config_ok' });
    return cfg;
  } catch (e) {
    if (!last) throw new Error(`config ${file}: ${e.message}`);
    log({ event: 'config_error', error: e.message, kept: 'last good config' });
    return { ...last, badConfig: true };
  }
}

// ---------- the race's public feed (what each field means is in references/the-race.md) ----------
export const MAX_BODY_CHARS = 30_000_000;   // a feed bigger than this (bytes, after decompression) is refused unparsed, without reading the rest
export async function readFeed(url, { fetchImpl = fetch, timeoutMs = 10_000 } = {}) {
  try {
    const r = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' }, redirect: 'error' });
    if (!r.ok) return { error: `the race feed answered HTTP ${r.status}` };
    const tooBig = { error: 'the race feed sent far more than expected; refusing to read it' };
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
    return parseFeed(JSON.parse(text));
  } catch (e) { return { error: `the race feed could not be read: ${e instanceof SyntaxError ? 'it is not JSON' : String(e.message).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, 120)}` }; }
}
const ms = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null);
export function parseFeed(j) {
  const { validTile } = D();
  const l = j?.latest;
  const pig = validTile(l?.pig);
  if (!l || !pig || !pig.space) return { error: 'the feed has no valid pig reading (latest.pig is missing, or its x, y or spaceId is not a plain tile, or it names no space); the race may be down or its format changed' };
  const agents = (Array.isArray(l.agents) ? l.agents : []).map((a) => ({ id: typeof a?.id === 'string' ? a.id : null, ...(validTile(a?.position) ?? {}) })).filter((a) => a.id && a.x != null);   // ids and tiles only: names are outside text this runner has no use for
  return {
    pig, agents, sequence: String(l.sequence ?? ''), sourceMs: ms(l.sourceMs), nowMs: ms(j.nowMs),
    phase: j.phase ?? null, mode: j.mode ?? null,
    race: j.race ? { gateMs: ms(j.race.gateMs), startMs: ms(j.race.startMs), id: j.race.id ?? null } : null,
  };
}
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
/** Safety limits of ours, not the race's: how far ahead of the pig a target may be aimed, and how big a pig jump (a teleport, a respawn) resets the aim. */
export const MAX_LEAD_TILES = 10, JUMP_TILES = 30;

/**
 * Is the feed's pig reading recent enough to act on? Three clocks, all must agree:
 *   - the reading's own age on the feed's clock (nowMs - sourceMs),
 *   - the feed's clock against this computer's (a cached copy of the feed is old by the time you get it),
 *   - and the reading not claiming to be from the future.
 * With no timestamps at all it cannot tell, so it says no. `now` and `maxAgeMs` are arguments so a test can set them.
 */
export function feedFreshness(feed, { now = Date.now(), maxAgeMs }) {
  if (feed.sourceMs == null || feed.nowMs == null) return { fresh: false, why: 'the feed carries no timestamps (sourceMs, nowMs), so I cannot tell if the pig reading is current' };
  const readingAge = feed.nowMs - feed.sourceMs;
  if (readingAge > maxAgeMs) return { fresh: false, why: `the pig reading is ${Math.round(readingAge / 1000)} s old on the feed's own clock (limit ${Math.round(maxAgeMs / 1000)} s)` };
  if (readingAge < -maxAgeMs) return { fresh: false, why: 'the pig reading is dated in the future of the feed\'s own clock' };
  const lag = now - feed.nowMs;
  if (lag > maxAgeMs) return { fresh: false, why: `the feed's own time is ${Math.round(lag / 1000)} s behind this computer's clock: a cached copy, or the clocks disagree (limit ${Math.round(maxAgeMs / 1000)} s)` };
  return { fresh: true };
}

// ---------- the pure part: given the feed and what we did last, what one thing do we do? ----------
export function decide({ feed, agentId, ctx, last, cfg, prevPig = null }) {
  const { validTile, validSpace } = D();
  if (ctx?.agent?.activeModule?.locksCommonActions) return { wait: 'an event has the agent; only event actions are allowed' };
  if (!validSpace(feed?.pig?.space)) return { wait: 'the pig reading has no valid space (spaceId), so I cannot tell whether my agent is in the same place. Not moving', gap: null };
  // WHERE the agent is comes from the City's own context. The race feed is a filtered list: not being in it says nothing about the place.
  const ctxSpace = validSpace(ctx?.agent?.position?.spaceId);
  const mine = feed.agents.filter((a) => a.id === agentId);
  if (mine.length > 1 && new Set(mine.map((a) => `${a.x},${a.y},${a.space}`)).size > 1) return { wait: 'the feed lists my agent twice at different tiles; not moving until it makes sense', gap: null };
  const me = mine[0] || null;
  const mySpace = ctxSpace ?? me?.space ?? null;
  if (mySpace && feed.pig.space && mySpace !== feed.pig.space) return { wait: `the City says my agent is in ${mySpace}; the pig is in ${feed.pig.space}. Move it there with the City skill`, me, gap: null };
  if (!mySpace) return { wait: me ? 'the City did not say which space my agent is in and its row in the race feed names none, so I cannot tell if it is in the pig\'s space. Not moving' : 'my agent is not in the race feed (which is a filtered list) and the City did not say which space it is in, so I cannot tell where it is. Not moving', gap: null };
  const gap = me ? dist(me, feed.pig) : null;       // no feed row: the tile is unknown, the space is the City's word for it
  const out = { me, gap, ...(me ? {} : { unlisted: true }) };
  const early = feed.race?.gateMs && !feed.race.startMs && feed.nowMs != null && feed.nowMs < feed.race.gateMs;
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
  // by the time we arrive the pig has walked on: aim past it by its own last step, leadTicks times
  let lead = cfg.leadTicks > 0 && prevPig && dist(prevPig, feed.pig) <= JUMP_TILES ? { x: (feed.pig.x - prevPig.x) * cfg.leadTicks, y: (feed.pig.y - prevPig.y) * cfg.leadTicks } : { x: 0, y: 0 };
  const mag = Math.hypot(lead.x, lead.y);
  if (mag > MAX_LEAD_TILES) lead = { x: (lead.x / mag) * MAX_LEAD_TILES, y: (lead.y / mag) * MAX_LEAD_TILES };
  let t = { x: Math.round(feed.pig.x + lead.x), y: Math.round(feed.pig.y + lead.y) };
  if (t.x < 0 || t.y < 0) t = { x: feed.pig.x, y: feed.pig.y };   // a lead past the map's edge: aim at the pig itself
  const walking = !!ctx?.agent?.activeAction;
  const moved = last?.target ? dist(last.target, t) : null;       // null: no target yet
  if (walking && moved !== null && moved < cfg.reissueTiles) return { ...out, wait: 'still walking, the pig has not moved far from where I am heading' };
  if (!walking && gap !== null && gap < 1) return { ...out, wait: 'on the pig' };
  return sendTo(t, me ? `chase the pig (${gap.toFixed(1)} tiles away)` : `chase the pig (my tile is not in the feed; the City says I am in ${mySpace})`);
}

// ---------- the loop ----------
export async function run(argv = process.argv.slice(2)) {
  const opt = { config: 'chase.json', dryRun: false, minutes: null, cmd: 'chase', fast: false, crashAfter: null };
  const usage = 'usage: node chase.mjs [--config chase.json] [--minutes N | --dry-run | next | check | --version]';
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--config') { opt.config = argv[++i]; if (!opt.config) { console.error(`--config needs a file\n${usage}`); return 2; } }
    else if (a === '--minutes') {
      if (!driverStatus.mod) { console.error(driverStatus.error); return 2; }
      try { opt.minutes = D().parseCliNumber('--minutes', argv[++i], { min: 0, max: 24 * 60, exclusiveMin: true }); } catch (e) { console.error(e.message); return 2; }
    }
    else if (a === '--dry-run') opt.dryRun = true;
    else if (a === '--version') { console.log(`pig-chase-starter ${VERSION}; city-driver-starter ${driverStatus.version ?? 'NOT FOUND'} (needs ${REQUIRES.driver}.x)`); return driverStatus.mod ? 0 : 2; }
    else if ((a === '--fast' || a === '--crash-after') && process.env.CITY_STARTER_TEST !== '1') { console.error(`${a} is for the self-test only (it would hit the race's feed 20 times a second)`); return 2; }
    else if (a === '--fast') opt.fast = true;                 // tests only
    else if (a === '--crash-after') opt.crashAfter = Number(argv[++i]);   // tests only: throw after N ticks
    else if (a === 'next' || a === 'check') opt.cmd = a;
    else { console.error(`unknown option ${a}\n${usage}`); return 2; }
  }
  if (!driverStatus.mod) { console.error(driverStatus.error); return 2; }
  const { makeCity, readPause, createGuard, makeLogger, checkAgentId } = driverStatus.mod;
  const cfgFile = path.resolve(opt.config), dir = path.dirname(cfgFile);
  let logMax = 5;
  const log = (o) => makeLogger(dir, { maxBytes: logMax * 1024 * 1024, tag: 'chase' })(o);
  let cfg;
  try { cfg = loadConfig(cfgFile, null, log); } catch (e) { console.error(e.message); return 2; }
  logMax = cfg.logMaxMB ?? 5;
  const feedUrl = () => process.env.PIG_FEED_URL || cfg.feedUrl;
  const raw = JSON.parse(fs.readFileSync(cfgFile, 'utf8'));
  const agentId = process.env.MCITY_AGENT_ID || raw.agentId || '';
  if (process.env.PIG_FEED_URL) { try { driverStatus.mod.checkUrl('PIG_FEED_URL', process.env.PIG_FEED_URL); } catch (e) { console.error(e.message); return 2; } }
  const maxAgeMs = () => cfg.maxFeedAgeSeconds * 1000;

  if (opt.cmd === 'next') {
    const f = await readFeed(feedUrl());
    if (f.error) { console.error(f.error); return 1; }
    const g = f.race?.gateMs;
    const txt = (v) => (v == null ? null : clean(typeof v === 'string' ? v : JSON.stringify(v)));   // the feed's own words: cleaned and cut, and they are data
    console.log(JSON.stringify({ phase: txt(f.phase), mode: txt(f.mode), raceId: txt(f.race?.id), gateUtc: g ? new Date(g).toISOString() : null, minutesToGate: g && f.nowMs ? Math.round((g - f.nowMs) / 60000) : null, started: !!f.race?.startMs }, null, 2).replace(/[\u0080-\u009f]/g, '?'));
    return 0;
  }
  const skillDir = home(process.env.MCITY_SKILL_DIR) || (raw.skillDir && path.resolve(dir, home(raw.skillDir)));
  const helper = home(process.env.MCITY_HELPER) || (skillDir && path.join(skillDir, 'scripts', 'mcity-control.mjs'));
  if (!helper || !fs.existsSync(helper)) { console.error(`can't find the City's helper (${helper || 'no skillDir set'}). Set "skillDir" in ${path.basename(cfgFile)} to the City's direct-control skill folder.`); return 2; }
  if (!agentId) { console.error('set "agentId" in the config (or MCITY_AGENT_ID)'); return 2; }
  try { checkAgentId(agentId); } catch (e) { console.error(e.message); return 2; }
  const city = makeCity({ helper, cwd: path.dirname(path.dirname(helper)) });
  // the helper's answer is outside data too: anything but an object is an error value, never a crash
  const readCtx = async () => { const c = await city('context', agentId); return c && typeof c === 'object' && !Array.isArray(c) ? c : { error: 'the City helper answered the context read with something that is not an object' }; };

  if (opt.cmd === 'check') {
    const f = await readFeed(feedUrl()), ctx = await readCtx();
    const me = f.agents?.find((a) => a.id === agentId);
    const ctxSpace = driverStatus.mod.validSpace(ctx?.agent?.position?.spaceId);
    const fresh = f.error ? null : feedFreshness(f, { maxAgeMs: maxAgeMs() });
    const mySpace = ctxSpace ?? me?.space ?? null;
    const sameSpace = !!mySpace && !!f.pig?.space && mySpace === f.pig.space;
    const rows = [['city-driver-starter', true, `${driverStatus.version} (needs ${REQUIRES.driver}.x)`],
      ['race feed readable', !f.error, f.error || `pig at ${f.pig.x},${f.pig.y}`],
      ['race feed is current', fresh ? fresh.fresh : false, f.error ? 'no feed' : fresh.fresh ? 'ok' : fresh.why],
      ['City helper reads your agent', !ctx.error, ctx.error ? clean(ctx.error, 200) : 'ok'],
      ['your agent is in the pig\'s space (the City\'s word)', sameSpace, mySpace ? (sameSpace ? (me ? `at ${me.x},${me.y}` : `the City says ${mySpace}; the race feed does not list it (it is a filtered list), which is fine`) : `the City says ${mySpace}, the pig is in ${f.pig?.space ?? '?'}: move it with the City skill`) : 'the City did not say which space it is in'],
      ['gate set (optional)', cfg.gate != null, cfg.gate ? 'yes' : 'not set: fine for practice; set it from the rules page for a race']];
    for (const [n, ok, why] of rows) console.log(`${ok ? 'ok  ' : n.includes('optional') ? 'note' : 'FAIL'} ${n}: ${why}`);
    return rows.slice(0, 5).every((r) => r[1]) ? 0 : 1;
  }
  if (!opt.dryRun && !(opt.minutes > 0)) { console.error('say how long to chase: --minutes N (or --dry-run)'); return 2; }

  const guard = createGuard({ dir, runner: 'chase', city, log, dryRun: opt.dryRun, agentId, canSend: () => Date.now() < endAt && readPause(dir, Date.now(), 'chase')?.expired !== false });
  let last = null, prevPig = null, lastSeq = null, fails = 0, rest = 0, code = 0, go = true, endAt = Date.now() + 120_000, triedConnect = false, leaseRetry = false;   // endAt: a dry run gets two minutes; a real run gets --minutes below
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => guard.requestStop('signal'));
  const nap = async (t) => {      // sleep in 1 s slices so a PAUSE-chase or Ctrl-C is seen quickly
    if (opt.fast) t = 50;
    t = Math.min(t, Math.max(0, endAt - Date.now()));      // never sleep past the end of --minutes
    for (let left = t; left > 0 && !guard.stop; left -= 1000) {
      const p = readPause(dir, Date.now(), 'chase');
      if (!guard.pausedFor && p && !p.expired) return;
      if (guard.pausedFor && (!p || p.expired || p.at !== guard.pausedFor)) return;
      await sleep(Math.min(1000, left));
    }
  };
  log({ event: 'start', version: VERSION, driver: driverStatus.version, dryRun: opt.dryRun, minutes: opt.minutes ?? null });
  try {
    if (cfg.startAt && !opt.dryRun) { while (Date.now() < Date.parse(cfg.startAt) && !guard.stop) { await sleep(opt.fast ? 50 : 1000); cfg = loadConfig(cfgFile, cfg, log); } }
    endAt = Date.now() + (opt.minutes ? opt.minutes * 60_000 : 120_000);
    for (let tick = 0; go && tick < (opt.dryRun ? 1 : MAX_TICKS) && !guard.stop && Date.now() < endAt; tick++) {
      if (opt.crashAfter != null && tick >= opt.crashAfter) throw new Error('test crash');
      cfg = loadConfig(cfgFile, cfg, log); logMax = cfg.logMaxMB ?? 5;
      const ps = await guard.pauseStep();
      if (ps === 'paused') { if (opt.dryRun) { console.error('dry run: PAUSE-chase is in place, so nothing was decided'); break; } await nap(5000); continue; }
      if (ps === 'resume-failed') { triedConnect = true; await nap(cfg.tickSeconds * 1000); continue; }
      if (ps === 'resumed') { last = null; prevPig = null; lastSeq = null; }
      // the first connect comes AFTER the pause check: a PAUSE-chase that is already there at start means the agent is never taken
      // and after a pause lifted with a failed reconnect, nothing is read or sent until it connects again (review 3 of 0.9.0, M1/L1)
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
      const feed = await readFeed(feedUrl());
      if (feed.error) { log({ event: 'read_failed', read: 'race feed', error: feed.error }); if (opt.dryRun) { console.error(('dry run: nothing decided: ' + feed.error).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')); code = 1; break; } await nap(cfg.tickSeconds * 1000); continue; }
      const fr = feedFreshness(feed, { maxAgeMs: maxAgeMs() });
      if (!fr.fresh) { log({ event: 'wait', why: `stale feed: ${fr.why}. Sending nothing` }); if (opt.dryRun) { console.error(('dry run: nothing decided: ' + `stale feed: ${fr.why}`).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')); code = 1; break; } await nap(cfg.tickSeconds * 1000); continue; }
      if (feed.sequence !== '' && feed.sequence === lastSeq) { log({ event: 'wait', why: 'the feed has not changed since my last read' }); await nap(cfg.tickSeconds * 1000); continue; }
      lastSeq = feed.sequence;
      const ctx = await readCtx();
      if (ctx.error) {
        log({ event: 'read_failed', read: 'context', error: ctx.error });
        if (opt.dryRun) { console.error(('dry run: nothing decided: ' + `the City's context: ${ctx.error}`).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')); code = 1; break; } 
        // a read that says the agent is no longer ours is believed: stop on "taken", reconnect at the top of the next tick on "lease ran out"
        if (driverStatus.mod.isControlLost(ctx)) { guard.lose(ctx); break; }
        // `connected` is left as it is, so the way out still sends its disconnect if this was only a passing error that reads like a lost lease
        if (driverStatus.mod.isLeaseLost(ctx) && guard.connected && !leaseRetry) { leaseRetry = true; log({ event: 'lease_lost', error: ctx.error, on: 'context' }); }
        await nap(cfg.tickSeconds * 1000); continue;
      }
      const d = decide({ feed, agentId, ctx, last, cfg, prevPig });
      prevPig = { x: feed.pig.x, y: feed.pig.y };
      log({ event: 'tick', pig: [feed.pig.x, feed.pig.y], me: d.me ? [d.me.x, d.me.y] : null, gap: d.gap == null ? null : Math.round(d.gap * 10) / 10, phase: feed.phase == null ? null : clean(typeof feed.phase === 'string' ? feed.phase : JSON.stringify(feed.phase), 40) });
      if (rest > 0) { rest--; log({ event: 'wait', why: 'resting after repeated failures' }); }
      else if (d.wait) log({ event: 'wait', why: d.wait });
      else if (opt.dryRun) log({ event: 'would', act: d.act, why: d.why });
      else {
        if (!ACTIONS.has(d.act[0])) throw new Error(`refusing unknown action ${d.act[0]}`);
        if (readPause(dir, Date.now(), 'chase')?.expired === false) { log({ event: 'wait', why: 'a pause arrived while I was reading; not sending' }); continue; }
        const r = await guard.act(...d.act);
        if (r.skipped) continue;      // the guard refused the send (a stop, the time limit or a pause came up while reading); the loop head decides what is next
        const o = r.outcome || {}, result = r.error ? 'error' : o.status || 'unknown';
        log(r.error ? { event: 'act', act: d.act, why: d.why, result, error: r.error } : { event: 'act', act: d.act, why: d.why, submitted: r.submitted === true, result: clean(result, 40), ...(o.reason ? { reason: clean(o.reason, 200) } : {}) });
        if (guard.stop) break;
        if (result === 'failed' || result === 'error') { if (++fails >= 3) { fails = 0; rest = 3; log({ event: 'backoff', ticks: 3 }); } } else fails = 0;
        if (result !== 'failed' && result !== 'error') last = { target: d.target };
      }
      if (opt.dryRun) { console.log(JSON.stringify({ pig: feed.pig, me: d.me ?? null, gap: d.gap ?? null, decision: d.act ? { act: d.act, why: d.why } : { wait: d.wait } }, null, 2).replace(/[\u0080-\u009f]/g, '?')); break; }
      await nap(cfg.tickSeconds * 1000);
    }
  } catch (e) {
    code = 1; log({ event: 'crashed', error: String(e.message).slice(0, 200) }); console.error(`The chase crashed: ${e.message}. It will now hand control back.`);
  } finally {
    // every way out ends here: one disconnect attempt, and the exit code says whether it worked
    if (!(await guard.finish())) { code = 1; console.error('Could NOT hand control back (the City\'s disconnect failed). Don\'t connect by hand until you have checked the City; see log.jsonl.'); }
  }
  if (guard.stop === 'skill') { code = 3; console.error("The City's skill updated itself. Re-read its SKILL.md and check the fields in references/the-race.md and city-driver-starter's references/the-city.md, then start the chase again."); }
  if (guard.stop === 'unclear') { code = 1; console.error(`Stopped: the City's answer to a reconnect could not be read, so the chase stopped rather than guess who has the agent. See ${path.join(dir, 'log.jsonl')}.`); }
  if (guard.stop === 'control') { code = 1; console.error(`Stopped: something else has this agent, so the chase did not reconnect. See ${path.join(dir, 'log.jsonl')}.`); }
  log({ event: 'stop', ...(typeof guard.stop === 'string' ? { why: guard.stop } : {}) });
  return code;
}
let realMain = false;
try { realMain = !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { /* not a file */ }
if (realMain) run().then((c) => { process.exitCode = c; }, (e) => { console.error(e.stack || e.message); process.exitCode = 1; });
