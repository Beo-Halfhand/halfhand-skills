#!/usr/bin/env node
// driver.mjs: a first Midnight City driver. One loop: read the City, pick a job, act, respect PAUSE,
// log what really happened. It calls the City's own direct-control helper (mcity-control.mjs) and
// never talks to the City any other way. No dependencies; Node 20+.
//
//   node driver.mjs --config driver.json            run until Ctrl-C
//   node driver.mjs --config driver.json --once     one tick, then exit
//   node driver.mjs --config driver.json --dry-run  read and decide; no connect, no actions (needs agentId)
//
// Files, all in the driver's own folder (the folder holding the config):
//   driver.json   your settings, re-read every tick       PAUSE     you write it to take the agent
//   log.jsonl     one line per decision and outcome         RELEASED  the driver writes it when hands-off
//   journal.md    optional lines written by a model, from facts only
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DRIVER_VERSION = '0.3.0';
/** The City direct-control skill version this release was checked against (read from the City's published bundle, 2026-11-29). */
export const TESTED_SKILL_VERSION = '2026-11-27T20:32:10Z';
/** What `context` says about the installed City skill, for a log line: the installed version, the City's newest, and ours. */
export function skillVersionLine(ctx) {
  const v = ctx?.latestSkillVersion;
  if (!v || typeof v !== 'object') return null;
  const s = (x) => (typeof x === 'string' ? x.slice(0, 40) : null);
  return { event: 'skill_version', installed: s(v.installedVersion), latest: s(v.version), updateAvailable: v.updateAvailable === true, testedWith: TESTED_SKILL_VERSION,
    ...(s(v.installedVersion) && s(v.installedVersion) !== TESTED_SKILL_VERSION ? { note: `this starter was checked against the City skill of ${TESTED_SKILL_VERSION}; yours is ${s(v.installedVersion)}. Reread references/the-city.md against the City's SKILL.md` } : {}) };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ACTIONS = new Set(['eat', 'trade', 'gather', 'work', 'stop-work']);
const DEFAULTS = { maxRunHours: 24, tickSeconds: 60, mode: 'gather', jobs: [], keep: [], food: [], words: { enabled: false } };
const HOLD_PENDING_TICKS = 3, FAILS_BEFORE_BACKOFF = 3, BACKOFF_TICKS = 10;
const home = (p) => (typeof p === 'string' && p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p);

// ---------- config (hot reload: a bad edit keeps the last good config) ----------
export function loadConfig(file, last, log) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    const cfg = { ...DEFAULTS, ...raw, words: { ...DEFAULTS.words, ...(raw.words || {}) } };
    if (!['gather', 'work'].includes(cfg.mode)) throw new Error(`mode must be "gather" or "work", not "${cfg.mode}"`);
    strictNumber('tickSeconds', cfg.tickSeconds, { min: 5, max: 3600 });
    strictNumber('maxRunHours', cfg.maxRunHours, { min: 0.001, max: 720 });   // every loop has an end: at most 30 days, 24 hours unless you say otherwise
    if (cfg.logMaxMB !== undefined) strictNumber('logMaxMB', cfg.logMaxMB, { min: 0.1, max: 1000 });
    if (cfg.words?.enabled) { checkUrl('words.url', cfg.words.url); if (cfg.words.timeoutSeconds !== undefined) strictNumber('words.timeoutSeconds', cfg.words.timeoutSeconds, { min: 1, max: 300 }); }
    if (!Array.isArray(cfg.jobs) || !Array.isArray(cfg.keep) || !Array.isArray(cfg.food)) throw new Error('jobs, keep and food must be lists');
    if (last?.badConfig) log({ event: 'config_ok' });
    return cfg;
  } catch (e) {
    if (!last) throw new Error(`config ${file}: ${e.message}`);
    log({ event: 'config_error', error: e.message, kept: 'last good config' });
    return { ...last, badConfig: true };
  }
}

// ---------- the City, through its own helper ----------
export function errorLine(stderr, fallback) {
  const lines = String(stderr).split('\n').map((l) => l.trim()).filter((l) => l && !/^Node\.js v\d/.test(l) && !/^at /.test(l));
  return (lines.find((l) => /^\d{3} [A-Z]/.test(l)) || lines.find((l) => /\b\w*Error\b|error:/.test(l)) || lines.at(-1) || fallback).slice(0, 300);   // an HTTP status line first (driver review 2, L4)
}
export function makeCity({ helper, cwd, timeoutMs = 120_000 }) {
  return (...args) => new Promise((resolve) => {
    execFile(process.execPath, [helper, ...args.map(String)], { cwd, timeout: timeoutMs, maxBuffer: 16 << 20 },
      (err, stdout, stderr) => {
        // `ambiguous`: we cannot tell what the helper did (it was killed on the time limit, overflowed, or printed junk). A connect that
        // comes back ambiguous may have taken control, so callers must try to hand it back.
        if (err) return resolve({ error: errorLine(stderr, err.message), ...((err.killed || err.signal || /maxBuffer/i.test(err.code || err.message)) ? { ambiguous: true } : {}) });
        try { resolve(JSON.parse(stdout)); } catch { resolve({ error: 'helper printed something that is not JSON', ambiguous: true }); }
      });
  });
}
// Two different things. "Lease expired / not connected": OUR hold ran out, so one reconnect is fair. "Control lost / session changed /
// another controller": someone else has the agent, so the only safe move is to stop, say so, and not connect again.
export const isControlLost = (r) => /control_lost|control session changed|another controller|control refused/i.test(r?.error || '');
/** A disconnect counts only if the helper gave no error AND said released:true. Silence (null, {}, no field) is not a release. */
export const disconnectOk = (r) => !!r && typeof r === 'object' && !r.error && r.released === true;
/**
 * The City's helper answers a disconnect with { disconnected, released }: `released: true` is the server's own acknowledgement of the
 * release (HTTP success from its release route); `disconnected: true, released: false` is the server saying it has no such session
 * (it expired, or was taken). The second is not a release, but it does mean THIS program holds nothing. Only that exact shape counts.
 */
export const noSession = (r) => !!r && typeof r === 'object' && !r.error && r.disconnected === true && r.released === false;
/** "not connected" from a disconnect, when our own state says we hold nothing: the agent is not ours, so it is free from our side. */
export const notHeld = (r) => /not connected/i.test(r?.error || '');
export const isLeaseLost = (r) => /lease expired|not connected/i.test(r?.error || '');
/** The City (or the helper) says we are asking too often. The helper prints the HTTP status first, so "429 Too Many Requests ...". */
export const isRateLimited = (r) => /^\s*(Error:\s*)?429\b|too many requests|\brate.?limit(ed)?\b/i.test(r?.error || '');   // the status first, as the helper prints it: a 429 elsewhere in a body is not one
/** How long to wait after a rate-limit answer: never less than a minute, never less than one tick. */
export const RATE_LIMIT_WAIT_MS = 60_000;
const leaseLost = (r) => isControlLost(r) || isLeaseLost(r);

// ---------- strict numbers: finite, really a number (not the string "Infinity"), inside a sane range ----------
export function strictNumber(name, v, { min = -Infinity, max = Infinity, int = false } = {}) {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${name} must be a finite number, not ${JSON.stringify(v)}`);
  if (v < min || v > max) throw new Error(`${name} must be between ${min} and ${max}, not ${v}`);
  if (int && !Number.isInteger(v)) throw new Error(`${name} must be a whole number, not ${v}`);
  return v;
}
/** A command-line number such as --minutes: plain digits only ("Infinity", "1e999", "0x10", "" are refused). */
export function parseCliNumber(name, text, { min = 0, max = Infinity, int = false, exclusiveMin = false } = {}) {
  if (typeof text !== 'string' || !/^\d+(\.\d+)?$/.test(text)) throw new Error(`${name} must be a plain number like 30 or 0.5, not "${text ?? ''}"`);
  const v = Number(text);
  strictNumber(name, v, { min, max, int });
  if (exclusiveMin && v <= min) throw new Error(`${name} must be more than ${min}, not ${v}`);
  return v;
}
/** A web address from config: https, or plain http only for this computer (tests, a local model). No other scheme, no credentials in the address. */
export function checkUrl(name, u) {
  let x; try { x = new URL(u); } catch { throw new Error(`${name} must be a web address, not ${JSON.stringify(String(u).slice(0, 60))}`); }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(x.hostname);
  if (!(x.protocol === 'https:' || (x.protocol === 'http:' && local))) throw new Error(`${name} must start with https:// (http:// is only for this computer): ${x.protocol}//${x.host}`);
  if (x.username || x.password) throw new Error(`${name} must not carry a user name or password in the address`);
  return x;
}
/** An agent id goes to the City's helper as one argument; refuse anything that could be read as an option or isn't a plain id. */
export function checkAgentId(id) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(id)) throw new Error('agentId must be the plain id from the City (letters, digits, - _ . :), not "' + String(id).slice(0, 40) + '"');
  return id;
}
/** A tile from a feed or the City: finite numbers in a sane range, and a space name that is a plain word or null. Anything else is not a tile. */
export function validTile(p, { limit = 100_000 } = {}) {
  if (!p || typeof p !== 'object') return null;
  const { x, y } = p;
  if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > limit || Math.abs(y) > limit) return null;
  const sp = p.spaceId ?? null;
  if (sp !== null && !(typeof sp === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(sp))) return null;
  return { x, y, space: sp };
}
export const validSpace = (s) => (typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(s) ? s : null);

// ---------- PAUSE and RELEASED: one pair of files per program, so pausing one never pauses or resumes another ----------
// The base driver uses PAUSE / RELEASED. A runner on top of it (such as the chase) passes its own name and gets PAUSE-chase / RELEASED-chase.
export const pauseNames = (runner = '') => {
  if (runner !== '' && !/^[a-z][a-z0-9-]{0,31}$/.test(runner)) throw new Error('runner name must be lower-case words like "chase"');
  return { pause: runner ? `PAUSE-${runner}` : 'PAUSE', released: runner ? `RELEASED-${runner}` : 'RELEASED' };
};

// ---------- the log: one JSON line per event, rotated so it can't grow without end ----------
// log.jsonl is renamed to log.jsonl.1 (and .1 to .2, ...) when it passes maxBytes; `keep` old files are kept, older ones deleted.
export function makeLogger(dir, { maxBytes = 5 * 1024 * 1024, keep = 3, tag = null } = {}) {
  const file = path.join(dir, 'log.jsonl');
  return (o) => {
    try {
      if (fs.existsSync(file) && fs.statSync(file).size >= maxBytes) {
        for (let i = keep - 1; i >= 1; i--) if (fs.existsSync(`${file}.${i}`)) fs.renameSync(`${file}.${i}`, `${file}.${i + 1}`);
        fs.renameSync(file, `${file}.1`);
        fs.rmSync(`${file}.${keep + 1}`, { force: true });
      }
    } catch { /* rotation is best effort: never stop a run for it */ }
    fs.appendFileSync(file, JSON.stringify({ t: new Date().toISOString(), ...(tag ? { runner: tag } : {}), ...o }) + '\n');
  };
}

// ---------- PAUSE: a JSON file {"by":"you","until":"<ISO>"}; until is optional, but a script must set it ----------
export function readPause(dir, now = Date.now(), runner = '') {
  const f = path.join(dir, pauseNames(runner).pause);
  let p = {}, mtime;
  try { mtime = fs.statSync(f).mtime.toISOString(); } catch { return null; }      // no file (or it was removed this instant): no pause
  try { p = JSON.parse(fs.readFileSync(f, 'utf8') || '{}'); } catch { p = { by: 'unknown (PAUSE is not JSON)' }; }
  if (!p || typeof p !== 'object' || Array.isArray(p)) p = { by: 'unknown (PAUSE is not a JSON object)' };      // `null`, a number or a list is still a pause
  const at = typeof p.at === 'string' && p.at ? p.at : mtime;
  const expired = p.until ? now > Date.parse(p.until) : false;
  return { by: typeof p.by === 'string' && p.by ? p.by : 'unknown', at, until: p.until || null, expired };
}

// ---------- the pure part: given what the City said, what one thing do we do? ----------
const count = (inv, ids) => ids.reduce((n, id) => n + (inv[id] || 0), 0);
export function foodIds(cfg, merchants) {
  if (cfg.food.length) return cfg.food;
  // food outlets sell something for crystal; whatever they sell is food
  return [...new Set(merchants.filter((m) => m.source === 'outlet' && m.offer?.acceptsItemId === 'crystal').map((m) => m.offer.paysItemId))];
}
// the City says: copy merchantName, itemId and quantity from the offer's own `trade` object when it has one
const tradeOf = (m) => ({ name: m.trade?.merchantName ?? m.name, itemId: m.trade?.itemId ?? m.offer.acceptsItemId, batch: Number(m.trade?.quantity ?? m.offer.acceptsQuantity) });
function sale(inv, merchants, keep, first) {
  const order = [first, ...Object.keys(inv).sort((a, b) => inv[b] - inv[a])].filter((id) => id && !keep.has(id));
  for (const id of order) {
    const buyer = merchants.find((m) => m.offer?.acceptsItemId === id && m.offer.paysItemId === 'crystal');
    if (!buyer) continue;
    const t = tradeOf(buyer), qty = t.batch > 0 ? Math.floor((inv[id] || 0) / t.batch) * t.batch : 0;
    if (qty > 0) return { act: ['trade', t.name, t.itemId, qty], qty, id };
  }
  return null;
}
export function decide(s, cfg) {
  const agent = s.context?.agent || {};
  const inv = s.inventory?.items || s.inventory?.inventory || {};
  const hunger = s.needs?.hunger?.state || 'normal';
  const load = s.inventory?.load || {};
  const merchants = s.merchants?.merchants || [];
  const food = foodIds(cfg, merchants);
  const keep = new Set([...cfg.keep, 'crystal', ...food]);
  if (agent.activeModule?.locksCommonActions) return { wait: 'an event has the agent; only event actions are allowed' };
  // mid-action (walking, gathering, trading): any new action would replace it, so wait for it to finish
  if (agent.activeAction) return { wait: `mid-action (${agent.activeAction.kind || 'busy'})` };
  // from here on the agent is idle or on a profession job; eating or selling may interrupt the job, which is wanted
  if (hunger !== 'normal') {
    if (count(inv, food) > 0) return { act: ['eat'], why: `hunger ${hunger}, carrying food` };
    const crystal = inv.crystal || 0;
    const offer = merchants.filter((m) => m.source === 'outlet' && m.offer?.acceptsItemId === 'crystal' && Number.isInteger(tradeOf(m).batch) && tradeOf(m).batch > 0 && tradeOf(m).batch <= crystal)
      .sort((a, b) => tradeOf(a).batch - tradeOf(b).batch)[0];
    if (offer) { const t = tradeOf(offer); return { act: ['trade', t.name, t.itemId, t.batch], why: `hunger ${hunger}, no food, buying ${offer.offer.paysItemId}` }; }
    const sell = sale(inv, merchants, keep, load.heaviestItem);
    if (sell) return { act: sell.act, why: `hunger ${hunger}, no food, selling ${sell.qty} ${sell.id} to pay for food` };
    s.notes.push(`hunger ${hunger} but no food, no affordable seller and nothing to sell; working to earn`);
  }
  if (load.state && load.state !== 'normal') {
    const sell = sale(inv, merchants, keep, load.heaviestItem);
    if (sell) return { act: sell.act, why: `load ${load.state}, selling ${sell.qty} ${sell.id}` };
    if (load.state === 'overburdened') return { wait: 'overburdened and nothing sellable outside the keep list; not gathering more' };
    s.notes.push(`load ${load.state} but nothing sellable outside the keep list`);
  }
  if (agent.isPerformingJob) return { wait: 'already working' };
  if (cfg.mode === 'work') return { act: ['work'], why: 'profession work' };
  const sources = s.progression?.capabilities?.sources || [];
  const open = sources.filter((x) => !x.failureReason);
  const pick = cfg.jobs.length ? cfg.jobs.map((id) => open.find((x) => x.sourceId === id)).find(Boolean) : open[0];
  for (const id of cfg.jobs) {
    if (pick && id === pick.sourceId) break;
    const x = sources.find((y) => y.sourceId === id);
    s.notes.push(`skipped ${id}: ${x ? x.failureReason : 'not offered to this agent'}`);
  }
  return pick ? { act: ['gather', pick.sourceId], why: `job ${pick.sourceId}` } : { wait: 'no job is open to this agent right now' };
}

// ---------- optional words: a model writes one journal line from facts; code checks it ----------
export function checkLine(line, facts, recent) {
  const t = String(line || '').trim().replace(/\s+/g, ' ').replace(/^["'“”]+|["'“”]+$/g, '').trim();
  if (!t) return { ok: false, why: 'empty reply' };
  if (t.length > 200) return { ok: false, why: 'longer than 200 characters' };
  const known = new Set(facts.join(' ').match(/\d+(\.\d+)?/g) || []);      // whole numbers only: "2" is not in "12"
  const bad = (t.match(/\d+(\.\d+)?/g) || []).find((n) => !known.has(n));
  if (bad) return { ok: false, why: `number ${bad} is not in the facts` };
  if (recent.some((r) => r.toLowerCase() === t.toLowerCase())) return { ok: false, why: 'repeats a recent line' };
  return { ok: true, line: t };
}
export async function askModel(w, facts) {
  const prompt = `Write ONE short first-person journal line (under 200 characters) for a Midnight City agent. Say only what these facts say. Add no feelings, times of day, places, people, numbers, plans or results that are not in the facts. No quotation marks.\n${facts.map((f) => `- ${f}`).join('\n')}`;
  const ollama = /\/api\/chat\/?$/.test(w.url);
  const body = ollama
    ? { model: w.model, messages: [{ role: 'user', content: prompt }], stream: false, think: false }
    : { model: w.model, messages: [{ role: 'user', content: prompt }], max_tokens: 120 };
  const headers = { 'content-type': 'application/json' };
  if (w.apiKeyEnv && process.env[w.apiKeyEnv]) headers.authorization = `Bearer ${process.env[w.apiKeyEnv]}`;
  const r = await fetch(w.url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout((w.timeoutSeconds ?? 30) * 1000) });
  if (!r.ok) throw new Error(`model answered HTTP ${r.status}`);
  const j = await r.json();
  return ollama ? j.message?.content : j.choices?.[0]?.message?.content;
}

// ---------- a guard for programs built on this driver (such as the chase): connect, act, pause and disconnect, done safely ----------
// One place for the rules that must never be forgotten:
//   - RELEASED says released:true only when the City's own disconnect really succeeded; a failed one says false and is retried;
//   - control lost (another controller has the agent): stop, say so, never reconnect, never disconnect (we hold nothing);
//   - our own lease expiring gets one reconnect; if that is refused, that is "control lost" too;
//   - finish() is for a `finally`: every way out of the program ends in one disconnect attempt.
//
// Two OPTIONAL hooks, for a caller that knows more than the defaults do (both default to today's behaviour):
//   readPause(dir, now, runner) -> pause | null     where to read a PAUSE from (the default reads PAUSE-<runner> in `dir`)
//   verifyReleased() -> Promise<boolean>              a real-state check run after a disconnect the City accepted; false = not released
//                                                     (released:false, retried). Default: none, the City's own answer is trusted.
export function createGuard({ dir, runner = '', city, log, dryRun = false, agentId, readPause: readPauseHook = null, verifyReleased = null, canSend = null }) {
  const names = pauseNames(runner);
  const g = { connected: false, stop: null, pausedFor: null, releasedOk: null };
  const releasedFile = path.join(dir, names.released);
  const writeReleased = (p, released) => fs.writeFileSync(releasedFile, JSON.stringify({ at: new Date().toISOString(), for: p.at, by: p.by, stoppedWork: false, released, ...(dryRun ? { dryRun: true } : {}) }) + '\n');
  const pauseNow = () => (readPauseHook ? readPauseHook(dir, Date.now(), runner) : readPause(dir, Date.now(), runner));
  // a disconnect counts when the City accepted it AND (if the caller gave a verifier) the verifier says the agent is really free
  const released_ = async (r) => {
    if (noSession(r)) return { ok: true, how: 'no-session' };         // the server has no such session: we hold nothing
    if (!disconnectOk(r)) {
      if (!g.connected && notHeld(r)) return { ok: true };         // our own state says we hold nothing and the City agrees
      return { ok: false, why: r?.error ?? 'the City did not say released:true' };
    }
    if (!verifyReleased) return { ok: true };
    let v = false; try { v = await verifyReleased(); } catch { v = false; }
    return v ? { ok: true } : { ok: false, why: 'the City accepted the disconnect but the check that the agent is free said no' };
  };
  // a connect we could not read (time limit, junk output) may still have taken control: hand it back now; if that cannot be confirmed, keep `connected` so finish() retries and reports
  const unclearConnect = async (c) => {
    const d = await city('disconnect');
    const ok = disconnectOk(d) || noSession(d) || notHeld(d);
    log({ event: 'connect_unclear', error: c.error, handedBack: ok });
    g.unclear = true;
    if (!ok) g.connected = true;
  };
  g.requestStop = (why) => { g.stop ||= why; };
  g.lose = (r) => { g.stop = 'control'; g.connected = false; log({ event: 'control_lost', error: String(r?.error || '').slice(0, 200), note: 'not reconnecting: something else may be driving this agent' }); };
  g.connect = async () => {
    const c = await city('connect', agentId);
    if (c.error) {
      log({ event: 'connect_failed', error: c.error }); if (isControlLost(c)) g.lose(c);
      else if (c.ambiguous && !dryRun) await unclearConnect(c);
      return false;
    }
    g.connected = true; g.unclear = false; log({ event: 'connected' });
    if (c.skillUpdate?.updated === true) { log({ event: 'skill_updated', installedVersion: c.skillUpdate.installedVersion ?? null }); g.stop ||= 'skill'; }
    return true;
  };
  // the one gate in front of every send, the resend after a reconnect included: a stop (signal, control lost) or the caller's own
  // condition (its time limit, a pause that just arrived) may have come up while the caller was reading. Not sending is the safe answer.
  const sendBlocked = () => (g.stop ? `stopping (${typeof g.stop === 'string' ? g.stop : 'stop'})` : canSend && !canSend() ? 'the caller\'s send check said no (time limit or a pause)' : null);
  g.act = async (...args) => {
    const b0 = sendBlocked();
    if (b0) { log({ event: 'wait', why: `not sending ${args[0]}: ${b0}` }); return { skipped: b0 }; }
    let r = await city(...args);
    if (isControlLost(r)) { g.lose(r); return r; }
    if (isLeaseLost(r)) {
      g.connected = false; log({ event: 'lease_lost', error: r.error });
      const b2 = sendBlocked();      // a reconnect takes control too: not while stopping, past the time limit, or paused
      if (b2) { log({ event: 'wait', why: `not reconnecting after the lease ran out: ${b2}` }); return { skipped: b2 }; }
      if (await g.connect()) {
        log({ event: 'reconnect', ok: true });
        const b1 = sendBlocked();
        if (b1) { log({ event: 'wait', why: `not resending ${args[0]} after the reconnect: ${b1}` }); return { skipped: b1 }; }
        r = await city(...args); if (isControlLost(r)) g.lose(r);
      }
      // a reconnect whose answer could not be read is not "someone else has it": stop, and if the hand-back was not confirmed
      // keep `connected`, so finish() tries the disconnect again and reports a failure (outside review of 0.9.0, M1)
      else if (g.unclear) { g.stop ||= 'unclear'; log({ event: 'reconnect_unclear', held: g.connected, note: 'stopping; the final disconnect tries again if the hand-back was not confirmed' }); }
      else if (!g.stop) g.lose(r);
    }
    return r;
  };
  /** Call at the top of every tick. 'run' go on; 'paused' sleep and skip the tick; 'resumed' go on (state was reset); 'resume-failed' skip the tick. */
  g.pauseStep = async () => {
    const p = await pauseNow();
    if (p && !p.expired) {
      if (!g.pausedFor) {
        let released = null;
        if (!dryRun) {
          const d = await released_(await city('disconnect'));
          released = d.ok;
          if (released) { g.connected = false; if (d.how) log({ event: 'note', note: 'the City has no such session, so nothing is held', how: d.how }); } else log({ event: 'disconnect_failed', while: 'pausing', error: d.why });
        }
        g.pausedFor = p.at; g.releasedOk = released;
        writeReleased(p, released);
        log({ event: 'paused', by: p.by, until: p.until, released, ...(dryRun ? { dryRun: true } : {}) });
      } else if (g.pausedFor !== p.at) {
        g.pausedFor = p.at; writeReleased(p, g.releasedOk);
        log({ event: 'pause_renewed', by: p.by, until: p.until });
      } else if (!dryRun && g.releasedOk === false) {      // the hand-back failed: keep trying, and only say released when it worked
        if ((await released_(await city('disconnect'))).ok) { g.releasedOk = true; g.connected = false; writeReleased(p, true); log({ event: 'released', retried: true }); }
      }
      return 'paused';
    }
    if (g.pausedFor) {
      log({ event: p?.expired ? 'pause_expired' : 'resumed' });
      g.pausedFor = null; g.releasedOk = null;
      fs.rmSync(releasedFile, { force: true });
      if (!dryRun && !g.connected && !(await g.connect())) {
        if (g.unclear) { g.stop ||= 'unclear'; log({ event: 'reconnect_unclear', held: g.connected, after: 'pause', note: 'stopping; the final disconnect tries again if the hand-back was not confirmed' }); }
        return 'resume-failed';     // the caller must not act until it is connected again (review 3 of 0.9.0, M1)
      }
      return 'resumed';
    }
    return 'run';
  };
  /** For a `finally`: hand control back once if we still hold it. true = nothing left held (or nothing was held). */
  g.finish = async () => {
    if (dryRun || !g.connected) return true;
    const d = await released_(await city('disconnect'));
    if (!d.ok) { log({ event: 'disconnect_failed', while: 'finishing', error: d.why }); return false; }
    g.connected = false; log({ event: 'disconnected' });
    return true;
  };
  return g;
}

// ---------- the loop ----------
export async function run(argv = process.argv.slice(2)) {
  const opt = { config: 'driver.json', dryRun: false, ticks: Infinity, fast: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--config') opt.config = argv[++i];
    else if (a === '--once') opt.ticks = 1;
    else if (a === '--ticks') { try { opt.ticks = parseCliNumber('--ticks', argv[++i], { min: 1, max: 1_000_000, int: true }); } catch (e) { console.error(e.message); return 2; } }
    else if (a === '--version') { console.log(`city-driver-starter ${DRIVER_VERSION}`); return 0; }
    else if ((a === '--fast' || a === '--crash-after') && process.env.CITY_STARTER_TEST !== '1') { console.error(`${a} is for the self-test only`); return 2; }
    else if (a === '--crash-after') opt.crashAfter = Number(argv[++i]);   // tests only: throw after N ticks, to prove the disconnect still happens
    else if (a === '--dry-run') opt.dryRun = true;
    else if (a === '--fast') opt.fast = true;          // tests only: 0.05 s between ticks
    else { console.error(`unknown option ${a}\nusage: node driver.mjs [--config driver.json] [--once | --ticks N] [--dry-run] [--version]`); return 2; }
  }
  const cfgFile = path.resolve(opt.config);
  const dir = path.dirname(cfgFile);
  const logFile = path.join(dir, 'log.jsonl');
  let logMax = 5;
  const log = (o) => makeLogger(dir, { maxBytes: logMax * 1024 * 1024 })(o);
  let cfg;
  try { cfg = loadConfig(cfgFile, null, log); } catch (e) { console.error(e.message); return 2; }
  logMax = cfg.logMaxMB ?? 5;
  // skillDir and agentId are read once, at start; everything else in driver.json is re-read every tick
  const skillDir = home(process.env.MCITY_SKILL_DIR) || (cfg.skillDir && path.resolve(dir, home(cfg.skillDir)));
  const helper = home(process.env.MCITY_HELPER) || (skillDir && path.join(skillDir, 'scripts', 'mcity-control.mjs'));
  if (!helper || !fs.existsSync(helper)) {
    console.error(`can't find the City's helper (${helper || 'no skillDir set'}). Set "skillDir" in ${path.basename(cfgFile)} to the full path of the City's direct-control skill folder.`);
    return 2;
  }
  const agentId = process.env.MCITY_AGENT_ID || cfg.agentId || '';
  if (agentId) { try { checkAgentId(agentId); } catch (e) { console.error(e.message); return 2; } }
  if (opt.dryRun && !agentId) { console.error('--dry-run reads without taking control, so it needs "agentId" in the config (or MCITY_AGENT_ID)'); return 2; }
  const who = agentId ? [agentId] : [];      // reads name the agent; they don't need control
  const city = makeCity({ helper, cwd: path.dirname(path.dirname(helper)) });
  let stopping = false, pausedFor = null, lastInv = null, lastWords = 0, lastNotes = '', releasedOk = null, connected = false, exitCode = 0, unclear = false, reconnectDue = false;
  let held = null;                           // { key, ticks, why }: an action we won't resend yet
  let skillLogged = false;                   // the City skill's version is logged once, from the first good context read
  let endAt = Infinity;                      // set at the start of the loop: the run limit
  const sendBlockedNow = () => stopping || Date.now() >= endAt || readPause(dir)?.expired === false;   // a stop, the run limit, or a pause that arrived while reading
  const fails = new Map();                   // action key -> consecutive failures
  const recentLines = [];
  const lose = (r) => { stopping = 'control'; connected = false; log({ event: 'control_lost', error: String(r?.error || '').slice(0, 200), note: 'not reconnecting: something else may be driving this agent' }); };
  const connect = async () => {
    const c = await city('connect', ...who);
    if (c.error) {
      log({ event: 'connect_failed', error: c.error }); if (isControlLost(c)) lose(c);
      else if (c.ambiguous && !opt.dryRun) {          // we could not read the answer: it may have taken control, so hand it back now
        const d = await city('disconnect'), ok = disconnectOk(d) || noSession(d) || notHeld(d);
        log({ event: 'connect_unclear', error: c.error, handedBack: ok }); unclear = true;
        if (!ok) connected = true;                     // unconfirmed: the finally block tries again and reports
      }
      return false;
    }
    connected = true; unclear = false;
    log({ event: 'connected' });
    const u = c.skillUpdate;
    if (u?.updated === true) { log({ event: 'skill_updated', installedVersion: u.installedVersion ?? null }); stopping = 'skill'; }
    return true;
  };
  const tryRelease = async () => { const d = await city('disconnect'); return disconnectOk(d) || noSession(d) || (!connected && notHeld(d)); };
  const call = async (...args) => {          // one action. Control lost: stop, never reconnect. Our own lease expired: one reconnect.
    let r = await city(...args);
    if (opt.dryRun) return r;
    if (isControlLost(r)) { lose(r); return r; }
    if (!isLeaseLost(r)) return r;
    connected = false; log({ event: 'lease_lost', error: r.error });
    if (sendBlockedNow()) { log({ event: 'wait', why: 'not reconnecting after the lease ran out: stopping, at the run limit, or paused' }); return r; }
    if (await connect()) {
      log({ event: 'reconnect', because: r.error, ok: true });
      if (sendBlockedNow()) { log({ event: 'wait', why: `not resending ${args[0]} after the reconnect: stopping, at the run limit, or paused` }); return r; }
      r = await city(...args); if (isControlLost(r)) lose(r); return r;
    }
    if (unclear) { stopping ||= 'unclear'; log({ event: 'reconnect_unclear', held: connected, note: 'stopping; the final disconnect tries again if the hand-back was not confirmed' }); return r; }   // not "someone else": we could not read our own reconnect (review M1)
    if (!stopping) lose(r);                  // a refused reconnect means someone else holds the agent
    return r;
  };
  const read = (...a) => (opt.dryRun ? city(...a) : call(...a));   // a dry run never connects
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { stopping = stopping || 'signal'; });
  log({ event: 'start', dryRun: opt.dryRun, mode: cfg.mode });
  try {      // everything below, the first connect included, runs inside try/finally: every way out ends in one disconnect attempt
  // a PAUSE already there at start means the agent is never taken: the loop below hands over (a no-op), and connects when the pause lifts
  const pausedAtStart = readPause(dir)?.expired === false;
  if (!opt.dryRun && !pausedAtStart && !(await connect())) { console.error(`connect failed; see ${logFile}`); exitCode = 1; stopping ||= 'connect failed'; }
  endAt = Date.now() + cfg.maxRunHours * 3_600_000;   // read once, at start (like skillDir and agentId)
  for (let tick = 0; tick < opt.ticks && !stopping; tick++) {
    if (Date.now() >= endAt) { stopping = 'time'; log({ event: 'time_limit', hours: cfg.maxRunHours }); break; }
    if (opt.crashAfter != null && tick >= opt.crashAfter) throw new Error('test crash');
    cfg = loadConfig(cfgFile, cfg, log);
    const last = tick + 1 >= opt.ticks;
    // 1. PAUSE comes first, every tick and every 5 s while waiting
    const p = readPause(dir);
    if (p && !p.expired) {
      if (!pausedFor) {
        // hand-off: never reconnect here (city(), not call()), so a pause can't take control back
        const ctx = await city('context', ...who);
        let stopped = false, released = null;
        if (!opt.dryRun) {
          if (connected && ctx.agent?.isPerformingJob) stopped = !(await city('stop-work')).error;      // stopping work needs control: with none held (a pause at start) there is nothing of ours to stop
          const d = await city('disconnect');
          released = disconnectOk(d) || noSession(d) || (!connected && notHeld(d));   // true only when the City's own disconnect worked (or we held nothing and it says so)
          if (released) connected = false; else log({ event: 'disconnect_failed', while: 'pausing', error: d.error ?? 'the City did not say released:true' });
        }
        pausedFor = p.at; releasedOk = released;
        writeReleased(p, stopped, released);
        log({ event: 'paused', by: p.by, until: p.until, stoppedWork: stopped, released, ...(opt.dryRun ? { dryRun: true } : {}) });
      } else if (pausedFor !== p.at) {
        // a new or extended PAUSE while already paused: answer it, send nothing
        const prev = readReleased();
        pausedFor = p.at;
        writeReleased(p, prev?.stoppedWork ?? false, prev?.released ?? null);
        log({ event: 'pause_renewed', by: p.by, until: p.until });
      } else if (!opt.dryRun && releasedOk === false) {          // the hand-back failed: keep trying, say released only when it worked
        if (await tryRelease()) { releasedOk = true; connected = false; writeReleased(p, readReleased()?.stoppedWork ?? false, true); log({ event: 'released', retried: true }); }
      }
      await nap(5_000); continue;
    }
    if (pausedFor) {
      log({ event: p?.expired ? 'pause_expired' : 'resumed', by: p?.by ?? readReleased()?.by ?? 'unknown' });
      pausedFor = null; releasedOk = null; fs.rmSync(path.join(dir, 'RELEASED'), { force: true });
      reconnectDue = true;
    }
    // after a pause, nothing is read or done until the reconnect worked; an unclear one stops the run (review 3 of 0.9.0, M1/L1)
    if (!opt.dryRun && reconnectDue) {
      if (!connected && !(await connect())) {
        if (unclear) { stopping ||= 'unclear'; log({ event: 'reconnect_unclear', held: connected, after: 'pause', note: 'stopping; the final disconnect tries again if the hand-back was not confirmed' }); break; }
        if (stopping) break;
        log({ event: 'wait', why: 'not connected (the reconnect after a pause failed): trying again next tick' }); if (!last) await nap(cfg.tickSeconds * 1000); continue;
      }
      reconnectDue = false;
    }
    // 2. read
    const s = { notes: [] };
    for (const what of ['context', 'needs', 'inventory', 'merchants']) {
      s[what] = await read(what, ...(what === 'merchants' ? [] : who));
      if (s[what].error) {
        log({ event: 'read_failed', read: what, error: s[what].error, ...(opt.dryRun && leaseLost(s[what]) ? { hint: 'the City skill we checked (2026-11-27) reads an agent by id with no control and no token; yours asked for control, so its rules changed: reread its SKILL.md' } : {}) });
        if (isRateLimited(s[what])) { s.rateLimited = true; log({ event: 'rate_limited', read: what, waitSeconds: Math.max(RATE_LIMIT_WAIT_MS, cfg.tickSeconds * 1000) / 1000 }); }
        s.failed = true; break;
      }
    }
    if (!s.failed && cfg.mode === 'gather' && !s.context.agent?.isPerformingJob) {
      s.progression = await read('progression', ...who);
      if (s.progression.error) { log({ event: 'read_failed', read: 'progression', error: s.progression.error }); s.failed = true; }
    }
    if (s.failed) { if (!last) await nap(s.rateLimited ? Math.max(RATE_LIMIT_WAIT_MS, cfg.tickSeconds * 1000) : cfg.tickSeconds * 1000); continue; }
    if (!skillLogged) { skillLogged = true; const sv = skillVersionLine(s.context); if (sv) log(sv); }
    // what changed since last tick, measured, not assumed
    const inv = s.inventory.items || s.inventory.inventory || {};
    let changed = false;
    if (lastInv) {
      const delta = {};
      for (const id of new Set([...Object.keys(inv), ...Object.keys(lastInv)])) if ((inv[id] || 0) !== (lastInv[id] || 0)) delta[id] = (inv[id] || 0) - (lastInv[id] || 0);
      if ((changed = Object.keys(delta).length > 0)) log({ event: 'inventory_changed', delta });
    }
    lastInv = inv;
    if (held && (changed || --held.ticks <= 0)) held = null;
    // 3. decide, 4. act
    let d = decide(s, cfg);
    const notes = JSON.stringify(s.notes);
    if (notes !== lastNotes) for (const n of s.notes) log({ event: 'note', note: n });   // a note is logged when it changes, not every tick
    lastNotes = notes;
    const key = d.act?.join(' ');
    if (key && held?.key === key) d = { wait: held.why };
    if (d.wait) log({ event: 'wait', why: d.wait });
    else if (opt.dryRun) log({ event: 'would', act: d.act, why: d.why });
    else {
      if (!ACTIONS.has(d.act[0])) throw new Error(`refusing unknown action ${d.act[0]}`);
      // names and ids come from the City's feed and go to the helper as plain arguments: refuse anything that could be read as an option or holds control characters
      const badArg = d.act.slice(1).find((a) => /^-/.test(String(a)) || /[\u0000-\u001f\u007f]/.test(String(a)) || String(a).length > 120);
      if (badArg !== undefined) { log({ event: 'note', note: `refused to send ${d.act[0]}: an argument from the City's feed is not a plain name or id (${JSON.stringify(String(badArg).slice(0, 40))})` }); if (!last) await nap(cfg.tickSeconds * 1000); continue; }
      if (!stopping && Date.now() >= endAt) { stopping = 'time'; log({ event: 'time_limit', hours: cfg.maxRunHours }); }
      if (stopping) { log({ event: 'wait', why: `not sending ${d.act[0]}: ${stopping === 'time' ? 'the run limit' : 'a stop'} came up while reading` }); break; }
      if (readPause(dir)?.expired === false) { log({ event: 'wait', why: `not sending ${d.act[0]}: a pause arrived while reading` }); continue; }
      const r = await call(...d.act);
      const o = r.outcome || {};
      const result = r.error ? 'error' : o.status || 'unknown';
      log(r.error
        ? { event: 'act', act: d.act, why: d.why, result, error: r.error }
        : { event: 'act', act: d.act, why: d.why, submitted: r.submitted === true, result, ...(o.reason ? { reason: o.reason } : {}) });
      if (result === 'pending' || result === 'unknown') held = { key, ticks: HOLD_PENDING_TICKS, why: `last "${key}" is still ${result}; not sending it again until something changes` };
      if (result === 'confirmed') fails.delete(key);
      if (result === 'failed' || result === 'error') {
        const n = (fails.get(key) || 0) + 1; fails.set(key, n);
        if (n >= FAILS_BEFORE_BACKOFF) { fails.delete(key); held = { key, ticks: BACKOFF_TICKS, why: `"${key}" failed ${n} times in a row (${o.reason || r.error}); trying again in ${BACKOFF_TICKS} ticks` }; log({ event: 'backoff', act: d.act, ticks: BACKOFF_TICKS }); }
      }
    }
    // 5. optional words, never actions
    const w = cfg.words;
    if (w.enabled && w.url && w.model && Date.now() - lastWords >= (w.everyMinutes ?? 60) * 60_000) {
      lastWords = Date.now();
      const h = s.needs.hunger?.state, l = s.inventory.load?.state;
      const facts = [h === 'normal' ? 'I am not hungry' : `I am ${h || 'of unknown hunger'}`, l === 'normal' ? 'my load is light' : `my load is ${l || 'unknown'}`,
        ...Object.entries(inv).filter(([, n]) => n > 0).slice(0, 8).map(([id, n]) => `I carry ${n} ${id}`),
        d.act ? `I just chose this, and it is not finished yet: ${d.why}` : `I am waiting: ${d.wait}`];
      try {
        const c = checkLine(await askModel(w, facts), facts, recentLines);
        if (c.ok) { fs.appendFileSync(path.join(dir, 'journal.md'), `- ${new Date().toISOString()} ${c.line}\n`); recentLines.push(c.line); recentLines.splice(0, recentLines.length - 20); }
        log(c.ok ? { event: 'journal' } : { event: 'journal_rejected', why: c.why });
      } catch (e) { log({ event: 'journal_failed', error: String(e.message).slice(0, 200) }); }
    }
    if (!last) await nap(cfg.tickSeconds * 1000);
  }
  } catch (e) {
    exitCode = 1; log({ event: 'crashed', error: String(e.message).slice(0, 200) }); console.error(`The driver crashed: ${e.message}. It will now hand control back.`);
  } finally {
    if (!opt.dryRun && connected) {
      const r = await city('disconnect');
      if (!disconnectOk(r) && !noSession(r)) { exitCode = 1; log({ event: 'disconnect_failed', while: 'finishing', error: r.error ?? 'the City did not say released:true' }); console.error(`Could NOT hand control back (${r.error ?? 'the City did not say released:true'}). Don't connect by hand until you have checked the City.`); }
      else { connected = false; log({ event: 'disconnected' }); }
    }
  }
  if (stopping === 'time') console.error(`The driver ran for its time limit (${cfg.maxRunHours} hours, "maxRunHours" in driver.json) and handed control back. Start it again, or run it from a scheduler.`);
  if (stopping === 'skill') console.error("The City's skill updated itself. Re-read its SKILL.md, check the fields in references/the-city.md still exist, then start the driver again.");
  if (stopping === 'control') console.error(`Stopped: something else has this agent, so the driver did not reconnect. See ${logFile}.`);
  if (stopping === 'unclear') console.error(`Stopped: the City's answer to a reconnect could not be read, so the driver stopped rather than guess who has the agent. See ${logFile}.`);
  log({ event: 'stop', ...(typeof stopping === 'string' ? { why: stopping } : {}) });
  return exitCode || (stopping === 'skill' ? 3 : stopping === 'control' || stopping === 'unclear' ? 1 : 0);

  function readReleased() { try { return JSON.parse(fs.readFileSync(path.join(dir, 'RELEASED'), 'utf8')); } catch { return null; } }
  function writeReleased(p, stoppedWork, released) {
    fs.writeFileSync(path.join(dir, 'RELEASED'), JSON.stringify({ at: new Date().toISOString(), for: p.at, by: p.by, stoppedWork, released, ...(opt.dryRun ? { dryRun: true } : {}) }) + '\n');
  }
  async function nap(ms) {        // sleep in 5 s slices so a PAUSE or Ctrl-C is seen quickly
    if (opt.fast) ms = 50;
    ms = Math.min(ms, Math.max(0, endAt - Date.now()));   // never past the run limit (driver review 3, L3)
    for (let left = ms; left > 0 && !stopping; left -= 5_000) {
      const p = readPause(dir);
      if (!pausedFor && p && !p.expired) return;
      if (pausedFor && (!p || p.expired || p.at !== pausedFor)) return;
      await sleep(Math.min(5_000, left));
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().then((code) => { process.exitCode = code; }, (e) => { console.error(e.stack || e.message); process.exitCode = 1; });
}
