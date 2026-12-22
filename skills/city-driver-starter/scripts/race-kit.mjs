// race-kit.mjs: the shared race layer for pig-chase-starter and pup-patrol-starter. Ships with city-driver-starter and sits next to
// driver.mjs. No dependencies; Node 20+. It holds what both race runners need and nothing about either race:
//
//   - the City's own live feed: the spectator socket (wss://midnight.city/observer/ws), one snapshot and then one change a tick,
//     with a snapshot read as the fallback when the socket is quiet, closed or refused;
//   - one loop for a race runner: a live run (--minutes), a dry run (read, decide, send nothing), and watch only (read the race,
//     never touch the agent), with the driver's pause, connect, lease and hand-back rules;
//   - replay: run a runner's own decide() over a recorded race, offline, and score it;
//   - small checks: freshness, text cleaning, capped JSON reads.
//
// The race runners give it their decide(); the numbers of each race stay in the race's own files.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import * as driver from './driver.mjs';

export const RACE_KIT_VERSION = '0.6.0';
export { driver };
export const CITY_SOCKET_URL = 'wss://midnight.city/observer/ws?space=central';
export const CITY_SNAPSHOT_URL = 'https://midnight.city/observer/api/spectator/bootstrap?space=central';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Text from outside on its way to the screen or the log: no control, zero-width or text-direction characters, and short. It is data. */
export const clean = (v, max = 80) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, ' ').slice(0, max);
export const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// ---------- tests never reach the internet ----------
/** In the self-test (CITY_STARTER_TEST=1) every address must be this computer. A test that would reach a real host is refused, loudly. */
export function testGuard(url) {
  if (process.env.CITY_STARTER_TEST !== '1') return;
  let h = ''; try { h = new URL(url).hostname; } catch { /* a bad address fails later anyway */ return; }
  if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(h)) throw new Error(`test mode: refusing to reach ${h} (tests use 127.0.0.1 only)`);
}

// ---------- capped JSON reads ----------
export const MAX_BODY_CHARS = 30_000_000;   // bigger than this (after decompression) is refused unparsed
export async function getJson(url, { fetchImpl = fetch, timeoutMs = 15_000, maxBytes = MAX_BODY_CHARS } = {}) {
  try {
    if (fetchImpl === fetch) testGuard(url);       // a test that passes its own fetch reaches no network
    const r = await fetchImpl(url, { signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' }, redirect: 'error' });
    if (!r.ok) return { error: `${new URL(url).host} answered HTTP ${r.status}`, status: r.status };
    const tooBig = { error: `${new URL(url).host} sent more than ${Math.round(maxBytes / 1e6)} MB; refusing to read it` };
    let text;
    const reader = r.body?.getReader?.();
    if (reader) {                    // count as it arrives and stop at the cap (a small compressed body can unpack to gigabytes)
      const parts = []; let n = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        n += value.byteLength;
        if (n > maxBytes) { await reader.cancel().catch(() => {}); return tooBig; }
        parts.push(value);
      }
      text = Buffer.concat(parts).toString('utf8');
    } else text = await r.text();
    if (text.length > maxBytes) return tooBig;
    return { json: JSON.parse(text) };
  } catch (e) {
    const where = (() => { try { const u = new URL(url); return u.origin + u.pathname; } catch { return 'a bad address'; } })();
    return { error: `could not read ${where}: ${e instanceof SyntaxError ? 'it is not JSON' : clean(e.message, 120)}` };
  }
}

// ---------- a WebSocket client with no dependencies ----------
// Why our own: Node's built-in WebSocket offers compression, the City's socket accepts it, and on 2026-11-24 Node 26 handed us those
// compressed messages as empty strings. This client offers no extension, so the City sends plain text frames (about 74 KB/s for Central,
// measured 2026-11-24; about 270 MB an hour). It only ever sends the handshake, pongs and a close: it has nothing else to say.
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
function clientFrame(op, payload = Buffer.alloc(0)) {
  const n = payload.length, mask = crypto.randomBytes(4);
  let head;
  if (n < 126) { head = Buffer.alloc(2); head[1] = 0x80 | n; }
  else if (n < 65536) { head = Buffer.alloc(4); head[1] = 0x80 | 126; head.writeUInt16BE(n, 2); }
  else { head = Buffer.alloc(10); head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(n), 2); }
  head[0] = 0x80 | op;
  const body = Buffer.from(payload); for (let i = 0; i < body.length; i++) body[i] ^= mask[i & 3];
  return Buffer.concat([head, mask, body]);
}
/** Open a socket. onMessage(text) per whole text message; onClose(why) exactly once. Returns { close() }. */
export function wsOpen(url, { onMessage = () => {}, onClose = () => {}, timeoutMs = 15_000, maxMessageBytes = 64 << 20 } = {}) {
  let closed = false, sock = null;
  const done = (why) => { if (closed) return; closed = true; try { sock?.destroy(); } catch { /* */ } try { req?.destroy(); } catch { /* */ } onClose(why); };
  let u, req = null;
  try { testGuard(url); u = new URL(url); if (!/^wss?:$/.test(u.protocol)) throw new Error('not a ws:// or wss:// address'); }
  catch (e) { queueMicrotask(() => done(clean(e.message, 120))); return { close: () => {} }; }
  const key = crypto.randomBytes(16).toString('base64');
  const lib = u.protocol === 'wss:' ? https : http;
  req = lib.request({ hostname: u.hostname.replace(/^\[|\]$/g, ''), port: u.port || (u.protocol === 'wss:' ? 443 : 80), path: u.pathname + u.search, method: 'GET', servername: u.hostname,
    headers: { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key, 'User-Agent': `city-race-kit/${RACE_KIT_VERSION}` } });
  const timer = setTimeout(() => done('the socket did not open in time'), timeoutMs); timer.unref?.();
  req.on('response', (res) => { clearTimeout(timer); res.resume(); done(`the server answered HTTP ${res.statusCode}, not a socket`); });
  req.on('error', (e) => { clearTimeout(timer); done(`socket error: ${clean(e.message, 100)}`); });
  req.on('upgrade', (res, s, head) => {
    clearTimeout(timer); sock = s;
    const accept = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
    if (res.headers['sec-websocket-accept'] !== accept) return done('the server sent a bad handshake');
    if (res.headers['sec-websocket-extensions']) return done('the server turned on an extension this client never offered');
    let chunks = [], have = 0, parts = [], partLen = 0, partOp = 0;
    const take = (n) => {
      const out = Buffer.allocUnsafe(n); let off = 0;
      while (off < n) { const c = chunks[0], k = Math.min(c.length, n - off); c.copy(out, off, 0, k); off += k; if (k === c.length) chunks.shift(); else chunks[0] = c.subarray(k); }
      have -= n; return out;
    };
    const headBuf = () => { if (chunks[0].length >= 14 || chunks.length === 1) return chunks[0]; const b = Buffer.concat(chunks); chunks = [b]; return b; };
    const pump = () => {
      while (!closed && have >= 2) {
        const h = headBuf(), b0 = h[0], b1 = h[1], fin = (b0 & 0x80) !== 0, op = b0 & 0x0f, masked = (b1 & 0x80) !== 0;
        let len = b1 & 0x7f, pos = 2;
        if (len === 126) { if (h.length < 4) { if (have < 4) return; continue; } len = h.readUInt16BE(2); pos = 4; }
        else if (len === 127) { if (h.length < 10) { if (have < 10) return; continue; } const big = h.readBigUInt64BE(2); if (big > BigInt(maxMessageBytes)) return done('a message far bigger than expected'); len = Number(big); pos = 10; }
        const need = pos + (masked ? 4 : 0) + len;
        if (have < need) return;
        const hdr = take(pos + (masked ? 4 : 0)), payload = take(len);
        if (masked) { const m = hdr.subarray(pos, pos + 4); for (let i = 0; i < payload.length; i++) payload[i] ^= m[i & 3]; }
        if (op === 8) { try { s.write(clientFrame(8)); } catch { /* */ } return done('closed by the server'); }
        if (op === 9) { try { s.write(clientFrame(10, payload)); } catch { /* */ } continue; }
        if (op === 10) continue;
        if (op === 0 && !partOp) return done('a continuation frame with no message open');
        if (op !== 0) { partOp = op; parts = []; partLen = 0; }
        parts.push(payload); partLen += payload.length;
        if (partLen > maxMessageBytes) return done('a message far bigger than expected');
        if (fin) { const whole = Buffer.concat(parts), was = partOp; parts = []; partLen = 0; partOp = 0; if (was === 1) { try { onMessage(whole.toString('utf8')); } catch (e) { return done(`handler error: ${clean(e.message, 80)}`); } } }
      }
    };
    s.on('data', (d) => { chunks.push(d); have += d.length; pump(); });
    s.on('close', () => done('closed'));
    s.on('error', (e) => done(`socket error: ${clean(e.message, 100)}`));
    if (head?.length) { chunks.push(head); have += head.length; pump(); }
  });
  req.end();
  return { close: () => { if (!closed && sock) { try { sock.write(clientFrame(8)); } catch { /* */ } } done('closed by us'); } };
}

// ---------- the City's live world: socket first, snapshot when the socket can't say ----------
// The City page's own rules for a change (read from its web bundle on 2026-11-24): `set` replaces keys, `merge` is one level deep, `unset`
// deletes keys; removed ids go first, and a patch for a removed id is dropped. Only agents and characters (npcs) are kept here.
const SAFE_KEY = (k) => k !== '__proto__' && k !== 'constructor' && k !== 'prototype';
export function patchItem(item, p) {
  const n = { ...item };
  for (const [k, v] of Object.entries(p?.set ?? {})) if (SAFE_KEY(k)) n[k] = v;
  for (const [k, v] of Object.entries(p?.merge ?? {})) if (SAFE_KEY(k)) n[k] = { ...(n[k] && typeof n[k] === 'object' ? n[k] : {}), ...(v && typeof v === 'object' ? v : {}) };
  for (const k of Array.isArray(p?.unset) ? p.unset : []) delete n[k];
  return n;
}
export function patchMap(map, patches, removed, key) {
  const gone = new Set(Array.isArray(removed) ? removed : []);
  for (const k of gone) map.delete(k);
  for (const p of Array.isArray(patches) ? patches : []) { const k = p?.[key]; if (k == null || gone.has(k)) continue; map.set(k, { ...patchItem(map.get(k) ?? { [key]: k }, p), [key]: k }); }   // the key's own id wins over one in the patch
}
const listOf = (v) => (Array.isArray(v) ? v : []);
export function worldFrom(dynamicWorld, source) {
  const w = dynamicWorld;
  if (!w || typeof w !== 'object') return null;
  if ((w.agents != null && !Array.isArray(w.agents)) || (w.npcs != null && !Array.isArray(w.npcs))) return null;
  return { source, tick: Number.isFinite(w.tick) ? w.tick : null, tickRateMs: Number.isFinite(w.tickRateMs) && w.tickRateMs > 0 && w.tickRateMs <= 5_000 ? w.tickRateMs : 500, timestampMs: Number.isFinite(w.timestamp) && w.timestamp > 0 ? w.timestamp : null,
    agents: new Map(listOf(w.agents).filter((a) => typeof a?.id === 'string').map((a) => [a.id, a])), npcs: new Map(listOf(w.npcs).filter((n) => typeof n?.name === 'string').map((n) => [n.name, n])) };
}
/**
 * One feed for a run. read() answers with the newest world it has: from the socket when the socket applied a change in the last
 * `quietMs`, else from one snapshot read (at most one per `snapshotEveryMs`). Never backwards: a world older than one already handed out
 * is refused (the City's snapshot comes from several copies that are not always in step; seen since 2026-11-22).
 */
/** A tick this far below the newest seen means the City started again, not an old copy (about 10 minutes of ticks). */
export const RESTART_TICKS = 1_200;
/** Race moves sent without waiting for the City's answer, at most this many at once. */
export const MAX_IN_FLIGHT = 4;
/** How long a move sent without waiting may wait for the City's answer. A confirmed move answered within about 8 s in live runs
 *  (2026-12-03); one the next move replaced never answers, and its helper would poll the City for the full 20 s. */
export const MOVE_ANSWER_WAIT_MS = 9_000;
/** How long one socket is kept before it is opened again for a fresh snapshot (its time is the City's own again). */
export const REFRESH_MS = 30 * 60_000;
export function openCityFeed({ socketUrl = CITY_SOCKET_URL, snapshotUrl = CITY_SNAPSHOT_URL, log = () => {}, now = Date.now, quietMs = 3_000,
  resyncAfterMs = 10_000, snapshotEveryMs = 5_000, firstWaitMs = 12_000, open = wsOpen, getJsonImpl = getJson, onChange = null } = {}) {
  // onChange(world): optional, called after every snapshot and change the socket applies (one a City tick), for a runner that wants
  // every tick (the pig runner learns the pig's loop this way). It must be quick and must not throw; an error in it is ignored.
  const changed = (w) => { if (onChange) try { onChange(w); } catch { /* the runner's hook is not allowed to break the feed */ } };
  const f = { state: null, appliedAt: 0, openedAt: 0, sock: null, token: 0, retryAt: 0, backoff: 1_000, closed: false, newestTick: Number.MIN_SAFE_INTEGER, lastSnapAt: 0, why: null, lastStatic: null,
    n: { snapshots: 0, changes: 0, resyncs: 0, closes: 0, snapshotReads: 0, restarts: 0 } };
  const connect = () => {
    if (f.closed || f.sock || !socketUrl || now() < f.retryAt) return;
    const t = ++f.token; f.openedAt = now();
    f.sock = open(socketUrl, {
      onMessage: (text) => { if (t === f.token) onMessage(text); },
      onClose: (why) => { if (t !== f.token) return; f.sock = null; f.state = null; f.n.closes++; f.why = `the City's socket closed (${clean(why, 80)})`; f.retryAt = now() + f.backoff; f.backoff = Math.min(f.backoff * 2, 30_000); },
    });
  };
  const resync = (why) => { f.n.resyncs++; f.why = `resync: ${why}`; f.state = null; const s = f.sock; f.sock = null; f.token++; try { s?.close(); } catch { /* */ } f.retryAt = now() + f.backoff; f.backoff = Math.min(f.backoff * 2, 30_000); };
  function onMessage(text) {
    if (!text) return;
    let j; try { j = JSON.parse(text); } catch { return resync('a message that is not JSON'); }
    if (j?.type === 'snapshot') {
      const w = worldFrom(j.dynamicWorld, 'socket');
      if (!w || j.sequence == null) return resync('a snapshot without a world');
      // a new world version, or a tick far below the newest seen: the City restarted. Start counting again (driver review M1)
      if (w.tick != null && (j.staticVersion !== f.lastStatic && f.lastStatic != null || w.tick < f.newestTick - RESTART_TICKS)) { f.newestTick = Number.MIN_SAFE_INTEGER; f.n.restarts++; log({ event: 'note', note: 'the City\'s world started again (a new version or a much lower tick): counting ticks from here' }); }
      f.lastStatic = j.staticVersion;
      f.state = { ...w, staticVersion: j.staticVersion, sequence: j.sequence }; f.appliedAt = now(); f.n.snapshots++; changed(f.state); return;
    }
    if (j?.type === 'spectator_delta') {
      const s = f.state; if (!s) return;
      if (j.staticVersion !== s.staticVersion || j.fromSequence !== s.sequence) return resync(j.staticVersion !== s.staticVersion ? 'the world version changed' : 'a change was missed');
      const b = j.batch ?? {};
      if (!(Number.isFinite(b.tick) && b.tick > s.tick)) return resync('the tick did not go up');
      patchMap(s.agents, b.agentPatches, b.removedAgentIds, 'id');
      patchMap(s.npcs, b.npcPatches, b.removedNpcNames, 'name');
      // no timestamp in the change: the time moves on by the ticks that passed (pup review M2)
      const dt = s.tick != null ? (b.tick - s.tick) * s.tickRateMs : NaN;
      s.sequence = j.toSequence; s.tick = b.tick; s.timestampMs = Number.isFinite(b.timestamp) ? b.timestamp : s.timestampMs != null && Number.isFinite(dt) ? s.timestampMs + dt : null;
      f.appliedAt = now(); f.n.changes++; f.backoff = 1_000;   // only an applied change proves the socket works (driver review L1)
      changed(s);
    }
  }
  const fromSocket = () => {
    const s = f.state;
    if (s && f.sock && now() - f.openedAt > REFRESH_MS) { resync('a fresh snapshot every half hour keeps the City\'s own time'); return { error: 'the City\'s socket is starting again for a fresh snapshot (every half hour)' }; }
    if (!s) return { error: f.sock ? 'the City\'s socket has not sent its first snapshot yet' : (f.why || (socketUrl ? 'the City\'s socket is not open' : 'the socket is off')) };
    if (now() - f.appliedAt > quietMs) {
      if (now() - f.appliedAt > resyncAfterMs) resync(`no change for ${Math.round(resyncAfterMs / 1000)} s`);
      return { error: `the City's socket has sent no change for ${Math.round((now() - f.appliedAt) / 1000)} s` };
    }
    return { world: s };
  };
  const hand = (w) => {
    if (w.tick != null && w.tick < f.newestTick - RESTART_TICKS) { f.newestTick = Number.MIN_SAFE_INTEGER; f.n.restarts++; }
    if (w.tick != null && w.tick < f.newestTick) return { error: `the ${w.source} is older (tick ${w.tick}) than a reading already used (tick ${f.newestTick})`, older: true };
    if (w.tick != null) f.newestTick = w.tick;
    return w;
  };
  return {
    stats: () => ({ ...f.n, socketOpen: !!f.sock, why: f.why }),
    /** { world } | { error }. `snapshot: false` asks the socket only. */
    async read({ snapshot = true, stop = () => false } = {}) {
      connect();
      if (f.sock && !f.state && now() - f.openedAt < firstWaitMs) {      // just opened: the first snapshot is several MB, give it a moment
        const until = f.openedAt + firstWaitMs;
        while (f.sock && !f.state && now() < until && !stop()) await sleep(100);
      }
      const s = fromSocket();
      if (s.world) { const w = hand({ ...s.world, source: 'socket' }); return w.error ? w : { world: w }; }
      if (!snapshot || !snapshotUrl) return { error: s.error };
      if (now() - f.lastSnapAt < snapshotEveryMs) return { error: `${s.error}; the last snapshot read was under ${Math.round(snapshotEveryMs / 1000)} s ago` };
      f.lastSnapAt = now(); f.n.snapshotReads++;
      const r = await getJsonImpl(snapshotUrl, { timeoutMs: 20_000 });
      if (r.error) return { error: `${s.error}; the snapshot: ${r.error}` };
      const w = worldFrom(r.json?.dynamicWorld, 'snapshot');
      if (!w) return { error: `${s.error}; the snapshot has no dynamicWorld (the City may have changed its format)` };
      const h = hand(w); return h.error ? h : { world: h, socketWhy: s.error };
    },
    close() { f.closed = true; const s = f.sock; f.sock = null; f.token++; try { s?.close(); } catch { /* */ } },
  };
}
/** The tile of a character (npc) or an agent in a world from openCityFeed. */
export function tileOf(entry) {
  const t = driver.validTile(entry?.position);
  return t && t.space ? t : null;
}
export function agentsOf(world) {
  const out = [];
  for (const a of world.agents.values()) { const t = tileOf(a); if (t) out.push({ id: a.id, ...t }); }
  return out;
}

/**
 * Which socket to use, from the runner's config and the environment. Off when:
 *   - the config says "citySocket": null (or false), or CITY_SOCKET_URL=off;
 *   - the runner's own feed address was overridden in the environment (a fake feed, a test, a copy) and CITY_SOCKET_URL was not:
 *     a fake race must never be mixed with the real City's agents.
 */
export function socketUrlFor(cfg, { feedOverridden = false } = {}) {
  const env = process.env.CITY_SOCKET_URL;
  if (env === 'off') return null;
  if (env) return env;
  if (feedOverridden) return null;
  if (cfg.citySocket === null || cfg.citySocket === false) return null;
  return cfg.citySocket ?? CITY_SOCKET_URL;
}

// ---------- where is my agent? (both races ask the same questions first) ----------
/**
 * The space comes from the City's own context; the feed is a list that can leave an agent out. Returns { wait } or { me, gap, mySpace, out }.
 */
export function whereAmI({ subject, agents, agentId, ctx, word }) {
  const { validSpace } = driver;
  if (ctx?.agent?.activeModule?.locksCommonActions) return { wait: 'an event has the agent; only event actions are allowed' };
  if (!validSpace(subject?.space)) return { wait: `the ${word} reading has no valid space (spaceId), so I cannot tell whether my agent is in the same place. Not moving`, gap: null };
  const rawSpace = ctx?.agent?.position?.spaceId;
  if (typeof rawSpace === 'string' && /^agent-room:/.test(rawSpace)) return { wait: `my agent is in its private room; move it to ${subject.space} with the City skill`, gap: null };
  if (rawSpace != null && !validSpace(rawSpace)) return { wait: 'the City named a space for my agent that is not a plain name, so I cannot tell where it is. Not moving', gap: null };   // never fall back to a feed's row when the City did answer (held-out PIG-12)
  const ctxSpace = validSpace(rawSpace);
  const mine = agents.filter((a) => a.id === agentId);
  if (mine.length > 1 && new Set(mine.map((a) => `${a.x},${a.y},${a.space}`)).size > 1) return { wait: 'the feed lists my agent twice at different tiles; not moving until it makes sense', gap: null };
  const me = mine[0] || null;
  const mySpace = ctxSpace ?? me?.space ?? null;
  if (mySpace && subject.space && mySpace !== subject.space) return { wait: `the City says my agent is in ${mySpace}; the ${word} is in ${subject.space}. Move it there with the City skill`, me, gap: null };
  if (!mySpace) return { wait: me ? `the City did not say which space my agent is in and its row in the feed names none, so I cannot tell if it is in the ${word}'s space. Not moving` : 'my agent is not in the feed (which is a filtered list) and the City did not say which space it is in, so I cannot tell where it is. Not moving', gap: null };
  const gap = me ? dist(me, subject) : null;
  return { me, gap, mySpace, out: { me, gap, ...(me ? {} : { unlisted: true }) } };
}

// ---------- the command line every race runner shares ----------
export const COMMON_USAGE = '[--config FILE] [--minutes N | --dry-run [--minutes N] | --watch [--minutes N] [--record FILE] | replay FILE [--start X,Y] [--tick S] [--feed-age S] [--act-delay S] [--out FILE] [--lap FILE] [--map FILE] [--score-within TILES --finish-share SHARE] | check | --version]';
export function parseArgs(argv, { config, extraCommands = [], usage }) {
  const { parseCliNumber } = driver;
  const opt = { config, dryRun: false, watch: false, minutes: null, cmd: 'run', fast: false, crashAfter: null, record: null, replayFile: null, replay: {} };
  const num = (name, v, o) => parseCliNumber(name, v, o);
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--config') { opt.config = argv[++i]; if (!opt.config) return { error: `--config needs a file\n${usage}` }; }
    else if (a === '--minutes') { try { opt.minutes = num('--minutes', argv[++i], { min: 0, max: 24 * 60, exclusiveMin: true }); } catch (e) { return { error: e.message }; } }
    else if (a === '--dry-run') opt.dryRun = true;
    else if (a === '--watch') opt.watch = true;
    else if (a === '--record') { opt.record = argv[++i]; if (!opt.record) return { error: `--record needs a file\n${usage}` }; }
    else if (a === '--version') opt.cmd = 'version';
    else if ((a === '--fast' || a === '--crash-after') && process.env.CITY_STARTER_TEST !== '1') return { error: `${a} is for the self-test only (it would read the feed 20 times a second)` };
    else if (a === '--fast') opt.fast = true;
    else if (a === '--crash-after') opt.crashAfter = Number(argv[++i]);
    else if (a === 'replay') { opt.cmd = 'replay'; opt.replayFile = argv[++i]; if (!opt.replayFile) return { error: `replay needs a recorded race file\n${usage}` }; }
    else if (a === '--start') { const m = /^(\d{1,6}),(\d{1,6})$/.exec(argv[++i] ?? ''); if (!m) return { error: '--start takes a tile like 12,34' }; opt.replay.start = { x: Number(m[1]), y: Number(m[2]) }; }
    else if (['--tick', '--feed-age', '--act-delay'].includes(a)) {
      try { opt.replay[{ '--tick': 'tickSeconds', '--feed-age': 'feedAgeSeconds', '--act-delay': 'actDelaySeconds' }[a]] = num(a, argv[++i], { min: 0, max: 3600 }); } catch (e) { return { error: e.message }; }
    }
    else if (a === '--out') { opt.replay.out = argv[++i]; if (!opt.replay.out) return { error: `--out needs a file\n${usage}` }; }
    else if (a === '--lap') { opt.replay.lap = argv[++i]; if (!opt.replay.lap) return { error: `--lap needs a file\n${usage}` }; }
    else if (a === '--map') { opt.replay.map = argv[++i]; if (!opt.replay.map) return { error: `--map needs a file\n${usage}` }; }
    // plain numbers only, as for --minutes: "1e1", "0x5", "Infinity" are refused (outside review of 3 December 2026, L10)
    else if (a === '--score-within') { let v; try { v = num(a, argv[++i], { min: 0, max: 999.999, exclusiveMin: true }); } catch (e) { return { error: `${e.message}: --score-within is a number of tiles, like 17 (from the race's rules page)\n${usage}` }; } opt.replay.scoreWithin = v; }
    else if (a === '--finish-share') { let v; try { v = num(a, argv[++i], { min: 0, max: 1, exclusiveMin: true }); } catch (e) { return { error: `${e.message}: --finish-share is a share between 0 and 1, like 0.7 (from the race's rules page)\n${usage}` }; } opt.replay.finishShare = v; }
    else if (a === 'check' || extraCommands.includes(a)) opt.cmd = a;
    else return { error: `unknown option ${a}\n${usage}` };
  }
  if (opt.dryRun && opt.watch) return { error: '--dry-run and --watch are two different things: pick one (--watch never reads your agent at all)' };
  if (opt.record && !opt.watch) return { error: '--record works with --watch only' };
  if (opt.replay.tickSeconds !== undefined && opt.replay.tickSeconds < 0.5) return { error: '--tick must be at least 0.5 (one City tick)' };
  return { opt };
}

// ---------- the loop every race runner shares ----------
/**
 * spec (from the runner):
 *   name: 'chase' | 'tail'   (its own PAUSE-<name> / RELEASED-<name>)    word: 'pig' | 'dog'    label: for messages
 *   cfgFile, loadConfig(file, last, log), agentId, city (a helper from driver.makeCity, or null for --watch)
 *   readFrame(cfg) → { frame } | { error }   frame: { subject:{x,y,space}, agents:[{id,x,y,space}], tick, sequence, source, ... }
 *   freshness(frame, { maxAgeMs }) → { fresh, why }
 *   observe(mem, frame) → optional { wait } (logged, not fatal)   newMemory() → mem
 *   decide({ frame, ctx, last, cfg, mem }) → { act, target, why, me, gap } | { wait, me, gap }
 *   tickFields(frame, d) → extra fields for the tick line     dryPrint(frame, d) → what a one-tick dry run prints
 *   startFields → extra fields for the start line             mode: 'live' | 'dry' | 'watch'
 */
export const MAX_TICKS = 20_000;       // our limit on ticks in one run, unless --minutes asks for more (then minutes at the config's tick, and a little over)
export const ACTIONS = new Set(['move-tile']);   // the only thing a race runner ever sends
export async function raceLoop(spec, opt) {
  const { readPause, createGuard, makeLogger, isControlLost, isLeaseLost, isTrouble, isRateLimited, readNeedsControl, RATE_LIMIT_WAIT_MS, skillVersionLine } = driver;
  const { name, word, label, cfgFile, agentId, city } = spec;
  const dir = path.dirname(cfgFile);
  const mode = opt.watch ? 'watch' : opt.dryRun ? 'dry' : 'live';
  const oneLook = mode === 'dry' && !opt.minutes;           // a plain --dry-run: one look, print it, exit
  let logMax = 5;
  // a log that can't be written (disk full, folder moved) stops the run and hands control back; it never throws out of a handler
  // that nothing awaits, which would end the process still holding the agent (outside review of 3 December 2026, H1)
  let logBroken = false, stopRef = null;
  const log = (o) => {
    try { makeLogger(dir, { maxBytes: logMax * 1024 * 1024, tag: name })(o); }
    catch (e) { if (!logBroken) { logBroken = true; console.error(`${label}: could not write log.jsonl (${clean(e?.message, 200)}); stopping and handing control back`); } stopRef?.requestStop('log'); }
  };
  let cfg = spec.cfg;
  logMax = cfg.logMaxMB ?? 5;
  const maxAgeMs = () => cfg.maxFeedAgeSeconds * 1000;
  let endAt = Date.now() + 120_000;
  const guard = mode === 'watch' ? null : createGuard({ dir, runner: name, city, log, dryRun: mode !== 'live', agentId, canSend: () => Date.now() < endAt && readPause(dir, Date.now(), name)?.expired !== false });
  const G = guard ?? { stop: null, connected: false, pausedFor: null, requestStop(w) { this.stop ||= w; }, async finish() { return true; } };
  stopRef = G;
  const onRejection = (e) => { console.error(`${label}: ${clean(e?.message ?? String(e), 200)}; stopping and handing control back`); G.requestStop('error'); };
  process.on('unhandledRejection', onRejection);
  let last = null, lastSeq = null, fails = 0, rest = 0, code = 0, triedConnect = false, leaseRetry = false, lastSource = null, skillLogged = false, lastWatchPrint = 0, restUntil = 0;
  // The City's helper waits for each action's outcome before it exits: for a walk, until the agent arrives (up to about 20 s). A runner
  // that waited would decide once a walk. With spec.noWait(act) true (the race runners' moves), the move goes out and the loop goes
  // on: the next move replaces it in the City, and each outcome is logged when its helper ends. At most MAX_IN_FLIGHT at once.
  const inFlight = new Set();
  const settle = (r, d) => {
    if (r.timedOut) { log({ event: 'act', act: d.act, why: d.why, result: 'not_awaited', reason: `no answer within ${MOVE_ANSWER_WAIT_MS / 1000} s; a later move replaces it` }); return; }
    const o = r.outcome || {}, result = r.error ? 'error' : o.status || 'unknown';
    log(r.error ? { event: 'act', act: d.act, why: d.why, result, error: clean(r.error, 300) } : { event: 'act', act: d.act, why: d.why, submitted: r.submitted === true, result: clean(result, 40), ...(o.reason ? { reason: clean(o.reason, 200) } : {}) });
    spec.onOutcome?.(d.act, result, o.reason ?? r.error ?? null);      // the runner may learn from it (pup: a tile the City refused)
    if (result === 'failed' || result === 'error') { if (++fails >= 3) { fails = 0; rest = 3; log({ event: 'backoff', ticks: 3 }); } } else fails = 0;
    if (isRateLimited(r)) { log({ event: 'rate_limited', read: d.act[0], waitSeconds: RATE_LIMIT_WAIT_MS / 1000 }); restUntil = Date.now() + RATE_LIMIT_WAIT_MS; }
  };
  let mem = spec.newMemory();
  const recordTo = opt.record ? path.resolve(opt.record) : null;
  if (recordTo && fs.existsSync(recordTo) && fs.statSync(recordTo).size > 0) { console.error(`--record: ${recordTo} already exists; give a new file (one recording per file)`); return 2; }
  if (recordTo && spec.recordHeader) fs.appendFileSync(recordTo, JSON.stringify({ kind: 'race-kit-header', v: 1, at: new Date().toISOString(), ...spec.recordHeader }) + '\n');
  const onSig = () => G.requestStop('signal');
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, onSig);
  const nap = async (t) => {      // 1 s slices, so a PAUSE-<name> or Ctrl-C is seen quickly
    if (opt.fast) t = 50;
    t = Math.min(t, Math.max(0, endAt - Date.now()));
    for (let left = t; left > 0 && !G.stop; left -= 1000) {
      if (guard) {
        const p = readPause(dir, Date.now(), name);
        if (!G.pausedFor && p && !p.expired) return;
        if (G.pausedFor && (!p || p.expired || p.at !== G.pausedFor)) return;
        if (mode === 'live' && Date.now() >= restUntil) await guard.keepLease();   // a tick may be an hour long, and the City's lease lasts 5 minutes
      }
      await sleep(Math.min(1000, left));
    }
  };
  const say = (m) => console.error(clean(m, 400));
  log({ event: 'start', version: spec.version, driver: driver.DRIVER_VERSION, kit: RACE_KIT_VERSION, mode, dryRun: mode === 'dry', minutes: opt.minutes ?? null, ...(spec.startFields ?? {}) });
  for (const note of spec.startNotes ?? []) log({ event: 'note', note });
  try {
    if (cfg.startAt && mode === 'live') { while (Date.now() < Date.parse(cfg.startAt) && !G.stop) { await sleep(opt.fast ? 50 : 1000); cfg = spec.loadConfig(cfgFile, cfg, log); } }
    endAt = Date.now() + (opt.minutes ? opt.minutes * 60_000 : mode === 'watch' ? 5 * 60_000 : 120_000);
    const tickCap = oneLook ? 1 : mode === 'watch' ? Number.MAX_SAFE_INTEGER : Math.max(MAX_TICKS, Math.ceil(((opt.minutes ?? 0) * 60) / Math.max(1, cfg.tickSeconds)) + 100);   // watch only is bounded by its minutes alone (it can poll every half tick while recording)
    for (let tick = 0; tick < tickCap && !G.stop && Date.now() < endAt; tick++) {
      if (tick === tickCap - 1 && mode !== 'watch') log({ event: 'note', note: `this is the last tick our limit of ${tickCap} allows in one run` });
      if (opt.crashAfter != null && tick >= opt.crashAfter) throw new Error('test crash');
      cfg = spec.loadConfig(cfgFile, cfg, log); logMax = cfg.logMaxMB ?? 5;
      if (guard) {
        const ps = await guard.pauseStep();
        if (ps === 'paused') { if (oneLook) { say(`dry run: PAUSE-${name} is in place, so nothing was decided`); break; } await nap(5000); continue; }
        if (ps === 'resume-failed') { triedConnect = true; await nap(cfg.tickSeconds * 1000); continue; }
        if (ps === 'resumed') { last = null; lastSeq = null; mem = spec.newMemory(); }
      }
      // the first connect comes AFTER the pause check: a pause already there at start means the agent is never taken
      if (mode === 'live' && (!guard.connected || leaseRetry)) {
        if (G.stop) break;
        const first = !triedConnect, ranOut = guard.leaseRanOut === true, afterLease = leaseRetry || ranOut; triedConnect = true; leaseRetry = guard.leaseRanOut = false;
        if (!(await guard.connect())) {
          if (first) { say('connect failed; see log.jsonl'); code = 1; break; }
          if (guard.unclear) { guard.stop ||= 'unclear'; break; }
          if (G.stop) break;
          const busy = isRateLimited(guard.connectErr ?? {}), trouble = busy || isTrouble(guard.connectErr ?? {});   // City trouble says nothing about who has the agent: a loss found by a heartbeat or a move is tried again each tick, until the time limit. One found by a read gets one try (0.2.3, review L1)
          if (ranOut && trouble) { guard.leaseRanOut = true; log({ event: 'wait', why: 'not connected (City trouble at the reconnect): trying again, sending nothing' }); await nap(Math.max(busy ? RATE_LIMIT_WAIT_MS : 0, cfg.tickSeconds * 1000)); continue; }
          if (afterLease) { guard.lose({ error: 'the reconnect after a lost lease was not granted' }); break; }   // never keep knocking
          log({ event: 'wait', why: 'not connected (the reconnect failed): trying again next tick, sending nothing' }); await nap(cfg.tickSeconds * 1000); continue;
        }
      }
      if (mode === 'live' && Date.now() >= restUntil) { await guard.keepLease(); if (G.stop) break; if (!guard.connected) continue; }   // waiting for the feed or at a gate sends nothing, and only what is sent renews the lease
      const rf = await spec.readFrame(cfg, { stop: () => !!G.stop });
      if (rf.error) {
        log({ event: 'read_failed', read: spec.feedName, error: clean(rf.error, 300) });
        if (oneLook) { say(`dry run: nothing decided: ${rf.error}`); code = 1; break; }
        await nap(cfg.tickSeconds * 1000); continue;
      }
      const frame = rf.frame;
      if (frame.source !== lastSource) { log({ event: 'feed_source', source: frame.source, ...(rf.why ? { why: clean(rf.why, 200) } : {}) }); lastSource = frame.source; }
      const fr = spec.freshness(frame, { maxAgeMs: maxAgeMs() });
      if (!fr.fresh) { log({ event: 'wait', why: `stale feed: ${fr.why}. Sending nothing` }); if (oneLook) { say(`dry run: nothing decided: stale feed: ${fr.why}`); code = 1; break; } await nap(cfg.tickSeconds * 1000); continue; }
      const fastRec = mode === 'watch' && recordTo && frame.source === 'city-socket';   // recording one frame a City tick (driver review 2, M1)
      if (frame.sequence !== '' && frame.sequence === lastSeq) { if (!fastRec) log({ event: 'wait', why: 'the feed has not changed since my last read' }); await nap(fastRec ? CITY_TICK_MS / 2 : cfg.tickSeconds * 1000); continue; }
      const ob = spec.observe(mem, frame);
      if (ob?.skip) { if (!fastRec) log({ event: 'wait', why: ob.skip }); await nap(fastRec ? CITY_TICK_MS / 2 : cfg.tickSeconds * 1000); continue; }
      lastSeq = frame.sequence;
      if (ob?.wait) log({ event: 'wait', why: ob.wait });
      if (mode === 'watch') {
        const me = agentId ? frame.agents.find((a) => a.id === agentId) ?? null : null;
        const t = frame.timestampMs ?? frame.sourceMs ?? null, ageMs = t != null ? Date.now() - t : null;
        if (fastRec && !opt.fast && lastWatchPrint && Date.now() - lastWatchPrint < cfg.tickSeconds * 1000) { if (t != null) fs.appendFileSync(recordTo, JSON.stringify({ kind: 'race-kit-frame', v: 1, ms: t, tick: frame.tick ?? null, subject: [frame.subject.x, frame.subject.y], space: frame.subject.space, ...(me ? { me: [me.x, me.y] } : {}) }) + '\n'); await nap(CITY_TICK_MS / 2); continue; }
        lastWatchPrint = Date.now();
        const line = { event: 'watch', [word]: [frame.subject.x, frame.subject.y], source: frame.source, ...(ageMs != null ? { ageMs: Math.round(ageMs) } : {}), ...(me ? { me: [me.x, me.y], gap: Math.round(dist(me, frame.subject) * 10) / 10 } : {}), ...(spec.tickFields?.(frame, {}) ?? {}) };
        log(line); console.log(JSON.stringify(line));
        // the City's own time only (a frame without it is not recorded), and one frame a City tick while the socket gives them (driver review M2)
        if (recordTo && t != null) fs.appendFileSync(recordTo, JSON.stringify({ kind: 'race-kit-frame', v: 1, ms: t, tick: frame.tick ?? null, subject: [frame.subject.x, frame.subject.y], space: frame.subject.space, ...(me ? { me: [me.x, me.y] } : {}) }) + '\n');
        await nap(fastRec ? CITY_TICK_MS / 2 : cfg.tickSeconds * 1000); continue;
      }
      const ctxRaw = await city('context', agentId);
      const ctx = ctxRaw && typeof ctxRaw === 'object' && !Array.isArray(ctxRaw) ? ctxRaw : { error: 'the City helper answered the context read with something that is not an object' };
      if (ctx.error) {
        log({ event: 'read_failed', read: 'context', error: clean(ctx.error, 300) });
        if (oneLook) { say(`dry run: nothing decided: the City's context: ${ctx.error}`); code = 1; break; }
        if (mode === 'live' && isControlLost(ctx)) { guard.lose(ctx); break; }
        if (mode === 'live' && isLeaseLost(ctx) && guard.connected && !leaseRetry) { leaseRetry = true; log({ event: 'lease_lost', error: ctx.error, on: 'context' }); }
        else if (mode === 'live' && guard.connected && readNeedsControl(ctx)) await guard.beat();   // a 404 for an agent we should hold: the lease is probably gone
        if (isRateLimited(ctx)) { log({ event: 'rate_limited', read: 'context', waitSeconds: Math.max(RATE_LIMIT_WAIT_MS, cfg.tickSeconds * 1000) / 1000 }); await nap(Math.max(RATE_LIMIT_WAIT_MS, cfg.tickSeconds * 1000)); continue; }
        await nap(cfg.tickSeconds * 1000); continue;
      }
      if (!skillLogged) { skillLogged = true; const sv = skillVersionLine(ctx); if (sv) log(sv); }
      const d = spec.decide({ frame, ctx, last, cfg, mem });
      log({ event: 'tick', [word]: [frame.subject.x, frame.subject.y], me: d.me ? [d.me.x, d.me.y] : null, gap: d.gap == null ? null : Math.round(d.gap * 10) / 10, source: frame.source, ...(spec.tickFields?.(frame, d) ?? {}) });
      if (rest > 0) { rest--; log({ event: 'wait', why: 'resting after repeated failures' }); }
      else if (d.wait) log({ event: 'wait', why: d.wait });
      else if (mode === 'dry') log({ event: 'would', act: d.act, why: d.why });
      else {
        if (!ACTIONS.has(d.act[0])) throw new Error(`refusing unknown action ${d.act[0]}`);
        if (readPause(dir, Date.now(), name)?.expired === false) { log({ event: 'wait', why: 'a pause arrived while I was reading; not sending' }); continue; }
        if (Date.now() < restUntil) { log({ event: 'wait', why: 'rate limited: waiting before sending again' }); await nap(cfg.tickSeconds * 1000); continue; }
        if (spec.noWait?.(d.act)) {
          if (inFlight.size >= MAX_IN_FLIGHT) log({ event: 'wait', why: `${inFlight.size} moves still waiting for the City's answer; not sending more yet` });
          else {
            log({ event: 'sent', act: d.act, why: d.why });
            const p = (guard.actQuick ? guard.actQuick(MOVE_ANSWER_WAIT_MS, ...d.act) : guard.act(...d.act)).then((r) => { if (!r.skipped) settle(r, d); }, (e) => log({ event: 'act', act: d.act, result: 'error', error: clean(e?.message, 200) }))
              .catch((e) => { console.error(`${label}: handling a move's answer failed: ${clean(e?.message, 200)}`); G.requestStop('error'); })   // nothing awaits p: it must never reject
              .finally(() => inFlight.delete(p));
            inFlight.add(p); last = { target: d.target };
            if (opt.fast) await p;   // tests only: the fake world moves in steps, one a feed read, so a move must land before the next read
          }
          if (oneLook) break;
          await nap(cfg.tickSeconds * 1000); continue;
        }
        const r = await guard.act(...d.act);
        if (r.skipped) continue;
        const o = r.outcome || {}, result = r.error ? 'error' : o.status || 'unknown';
        log(r.error ? { event: 'act', act: d.act, why: d.why, result, error: clean(r.error, 300) } : { event: 'act', act: d.act, why: d.why, submitted: r.submitted === true, result: clean(result, 40), ...(o.reason ? { reason: clean(o.reason, 200) } : {}) });
        spec.onOutcome?.(d.act, result, o.reason ?? r.error ?? null);
        if (guard.stop) break;
        if (result === 'failed' || result === 'error') { if (++fails >= 3) { fails = 0; rest = 3; log({ event: 'backoff', ticks: 3 }); } } else { fails = 0; last = { target: d.target }; }
        if (isRateLimited(r)) { log({ event: 'rate_limited', read: d.act[0], waitSeconds: RATE_LIMIT_WAIT_MS / 1000 }); await nap(RATE_LIMIT_WAIT_MS); continue; }
      }
      if (oneLook) { console.log(JSON.stringify(spec.dryPrint(frame, d), null, 2).replace(/[\u0080-\u009f]/g, '?')); break; }
      await nap(cfg.tickSeconds * 1000);
    }
  } catch (e) {
    code = 1; log({ event: 'crashed', error: clean(e.message, 200) }); say(`The ${name} crashed: ${e.message}. It will now hand control back.`);
  } finally {
    spec.closeFeed?.();
    if (inFlight.size) { let t; await Promise.race([Promise.allSettled([...inFlight]), new Promise((r) => { t = setTimeout(r, 25_000); })]); clearTimeout(t); }   // their answers, before the hand-back
    if (!(await G.finish())) { code = 1; say('Could NOT hand control back (the City\'s disconnect failed). Don\'t connect by hand until you have checked the City; see log.jsonl.'); }
    for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.off(sig, onSig);
    process.off('unhandledRejection', onRejection);
  }
  if (G.stop === 'log') { code = 1; say(`Stopped: log.jsonl could not be written, so the ${name} stopped and handed control back. Check the folder and the disk.`); }
  if (G.stop === 'error') { code = 1; say(`Stopped after an error handling a move's answer (printed above); control was handed back.`); }
  if (G.stop === 'skill') { code = 3; say(`The City's skill updated itself. Re-read its SKILL.md and check the fields in ${spec.fieldsDoc} and city-driver-starter's references/the-city.md, then start the ${name} again.`); }
  if (G.stop === 'unclear') { code = 1; say(`Stopped: the City's answer to a reconnect could not be read, so the ${name} stopped rather than guess who has the agent. See ${path.join(dir, 'log.jsonl')}.`); }
  if (G.stop === 'control') { code = 1; say(`Stopped: something else has this agent, so the ${name} did not reconnect. See ${path.join(dir, 'log.jsonl')}.`); }
  log({ event: 'stop', ...(typeof G.stop === 'string' ? { why: G.stop } : {}) });
  return code;
}

// ---------- replay: the runner's own decide() over a recorded race, offline ----------
/**
 * frames: [{ ms, tick, subject: { x, y, space } }] in time order (one per City tick is best).
 * The agent is modelled, not measured: it walks one tile per City tick (500 ms) toward its target, on the map when there is one (shortest
 * path, four directions) and in a straight line when there isn't; a move lands `actDelaySeconds` after it is decided; each decision sees
 * the race as it was `feedAgeSeconds` earlier. It never reads the network and never runs the City's helper.
 */
export const CITY_TICK_MS = 500, MAX_REPLAY_MS = 6 * 3_600_000;
export function replayRace({ frames, adapter, start, tickSeconds = 6, feedAgeSeconds = 0.5, actDelaySeconds = 0.5, grid = null, agentId = 'replay-agent', onSample = null, scoreFromMs = Number.MIN_SAFE_INTEGER, scoreToMs = Number.MAX_SAFE_INTEGER, everyTick = false }) {
  if (!Array.isArray(frames) || frames.length < 2) return { error: 'the recording has fewer than two readings' };
  const t0 = frames[0].ms, tEnd = frames.at(-1).ms;
  if (!(tEnd > t0) || tEnd - t0 > MAX_REPLAY_MS) return { error: `the recording spans ${Math.round((tEnd - t0) / 60000)} minutes; replay takes up to ${MAX_REPLAY_MS / 3_600_000} hours, in time order` };
  const me = { x: start.x, y: start.y, space: frames[0].subject.space };
  let target = null, pending = null, last = null, nextDecide = t0, fi = 0, decisions = 0, moves = 0, waits = 0, path = null;
  const mem = adapter.newMemory();
  const at = (ms) => { while (fi + 1 < frames.length && frames[fi + 1].ms <= ms) fi++; return frames[fi]; };
  const seenAt = (ms) => { let lo = 0, hi = frames.length - 1, best = 0; while (lo <= hi) { const m = (lo + hi) >> 1; if (frames[m].ms <= ms) { best = m; lo = m + 1; } else hi = m - 1; } return frames[best]; };
  const samples = [];
  for (let t = t0; t <= tEnd; t += CITY_TICK_MS) {
    if (pending && t >= pending.at) { target = pending.target; pending = null; path = grid ? bfsPath(grid, me, target) : null; }
    if (target && (me.x !== target.x || me.y !== target.y)) {     // one tile a City tick
      if (path && path.length) { const n = path.shift(); me.x = n.x; me.y = n.y; }
      else { const dx = Math.sign(target.x - me.x), dy = Math.sign(target.y - me.y); if (Math.abs(target.x - me.x) >= Math.abs(target.y - me.y)) me.x += dx; else me.y += dy; }
    }
    if (target && me.x === target.x && me.y === target.y) target = null;
    const real = at(t);
    if (everyTick && adapter.tick) adapter.tick(mem, seenAt(t - feedAgeSeconds * 1000));   // what a socket shows each City tick (onChange)
    if (t >= nextDecide) {
      nextDecide += tickSeconds * 1000;
      const seen = seenAt(t - feedAgeSeconds * 1000);
      const frame = adapter.frame(seen, { me: { id: agentId, x: me.x, y: me.y, space: me.space }, nowMs: t });
      const ob = adapter.observe(mem, frame);
      if (!ob?.skip) {
        const ctx = { agent: { activeAction: target || pending ? { kind: 'move-tile' } : null, position: { spaceId: me.space } } };
        const d = adapter.decide({ frame, ctx, last, mem, nowMs: t });
        decisions++;
        if (d.act) { moves++; pending = { at: t + actDelaySeconds * 1000, target: { x: d.act[1], y: d.act[2] } }; last = { target: d.target ?? pending.target }; }
        else waits++;
      }
    }
    const gap = dist(me, real.subject);
    if (t >= scoreFromMs && t <= scoreToMs) samples.push(gap);
    onSample?.({ ms: t, subject: [real.subject.x, real.subject.y], me: [me.x, me.y], gap: Math.round(gap * 10) / 10 });
  }
  if (!samples.length) return { error: 'no readings fall inside the scored part of the recording' };
  const sorted = [...samples].sort((a, b) => a - b), q = (p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  return { seconds: Math.round((tEnd - t0) / 1000), samples: samples.length, decisions, moves, waits, meanGap: round1(samples.reduce((a, b) => a + b, 0) / samples.length), p50Gap: round1(q(0.5)), p90Gap: round1(q(0.9)), worstGap: round1(sorted.at(-1)), gaps: samples };
}
const round1 = (v) => Math.round(v * 10) / 10;
export const shareWithin = (gaps, r) => Math.round((gaps.filter((g) => g <= r).length / gaps.length) * 1000) / 10;
/** Shortest walk on the map, four directions; null when there is none within reach. The target tile itself may be unwalkable (the City stops next to it). */
export function bfsPath(grid, from, to, limit = 40_000) {
  const key = (x, y) => y * grid.w + x, goal = key(to.x, to.y);
  if (key(from.x, from.y) === goal) return [];
  const prev = new Map([[key(from.x, from.y), -1]]), q = [[from.x, from.y]];
  for (let h = 0; h < q.length && h < limit; h++) {
    const [x, y] = q[h];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy, k = key(nx, ny);
      if (nx < 0 || ny < 0 || nx >= grid.w || ny >= grid.h || prev.has(k)) continue;
      if (k !== goal && !grid.ok(nx, ny)) continue;
      prev.set(k, key(x, y));
      if (k === goal) { const out = []; for (let c = k; c !== key(from.x, from.y); c = prev.get(c)) out.push({ x: c % grid.w, y: Math.floor(c / grid.w) }); return out.reverse(); }
      q.push([nx, ny]);
    }
  }
  return null;
}
/** A recording made by `--watch --record FILE`: one JSON line per reading. */
export function framesFromKitRecording(text) {
  const frames = [];
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (j?.kind !== 'race-kit-frame' || !Array.isArray(j.subject) || !Number.isFinite(j.ms)) continue;
    const t = driver.validTile({ x: j.subject[0], y: j.subject[1], spaceId: j.space ?? 'central' });
    if (t && (!frames.length || j.ms > frames.at(-1).ms)) frames.push({ ms: j.ms, tick: j.tick ?? null, subject: t });   // time only goes forward; a line out of order is dropped
  }
  return frames;
}
/** Read a recording file (plain or .gz), as text. */
export async function readRecording(file) {
  const buf = fs.readFileSync(file);
  if (buf[0] === 0x1f && buf[1] === 0x8b) { const { gunzipSync } = await import('node:zlib'); return gunzipSync(buf, { maxOutputLength: MAX_BODY_CHARS * 4 }).toString('utf8'); }
  return buf.toString('utf8');
}
