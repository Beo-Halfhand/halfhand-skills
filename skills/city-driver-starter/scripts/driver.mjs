#!/usr/bin/env node
// driver.mjs: a first Midnight City driver. One loop: read the City, pick a job, act, respect PAUSE,
// log what really happened. It calls the City's own direct-control helper (mcity-control.mjs) and
// never talks to the City any other way. No dependencies; Node 20+.
//
//   node driver.mjs --config driver.json            run until Ctrl-C
//   node driver.mjs --config driver.json --once     one tick, then exit
//   node driver.mjs --config driver.json --dry-run  read and decide; no connect, no actions (needs agentId)
//     (a City that won't serve a read without control stops a dry run at once, with a plain sentence)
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

export const DRIVER_VERSION = '0.3.2';
/** The City direct-control skill version this release was checked against (the City's published bundle, read 2026-12-04; its helper is
 *  byte for byte the 2026-11-27T20:32:10Z one). */
export const TESTED_SKILL_VERSION = '2026-12-04T08:08:36Z';
/** What `context` says about the installed City skill, for a log line: the installed version, the City's newest, and ours. */
export function skillVersionLine(ctx) {
  const v = ctx?.latestSkillVersion;
  if (!v || typeof v !== 'object') return null;
  const s = (x) => (typeof x === 'string' ? x.slice(0, 40) : null);
  return { event: 'skill_version', installed: s(v.installedVersion), latest: s(v.version), updateAvailable: v.updateAvailable === true, testedWith: TESTED_SKILL_VERSION,
    ...(s(v.installedVersion) && s(v.installedVersion) !== TESTED_SKILL_VERSION ? { note: `this starter was checked against the City skill of ${TESTED_SKILL_VERSION}; yours is ${s(v.installedVersion)}. Reread references/the-city.md against the City's SKILL.md` } : {}) };
}
/**
 * When `context` says the City has a newer skill than the one installed: what to print once at start (stderr). The helper's own
 * update-skill needs the unzip program, which Windows doesn't have (an outside Windows user, 2026-12-07), so the PowerShell way is
 * printed too. Everything from the City is kept out of what an owner may paste (outside review of 2026-12-07, M1): a version is printed
 * only if it is a plain date-time, and the download address is printed only when it is a plain https .zip on midnight.city; otherwise
 * the fixed address the README gives. The folder goes in single quotes, so PowerShell expands nothing in it (L6).
 */
export const CITY_BUNDLE_URL = 'https://www.midnight.city/observer/api/skill/midnight-city-direct-control.zip';
export function updateSkillLines(sv, bundleUrl, skillFolder) {
  const url = typeof bundleUrl === 'string' && /^https:\/\/(?:www\.)?midnight\.city\/[A-Za-z0-9._~\/-]+\.zip$/.test(bundleUrl) ? bundleUrl : CITY_BUNDLE_URL;
  const ver = (v) => (typeof v === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]{2,15}(?:Z|[+-]\d\d:?\d\d)?$/.test(v) ? v : null);   // a date-time, or nothing
  const dir = String(skillFolder).replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
  return [
    `note: the City's skill in ${dir} is ${ver(sv.installed) ?? 'of unknown version'}; the City has ${ver(sv.latest) ?? 'a newer one'}. Update it before a real run (this starter was checked against ${TESTED_SKILL_VERSION}).`,
    '  macOS or Linux, in that folder:  node scripts/mcity-control.mjs update-skill',
    '  Windows (no unzip), in PowerShell, in the folder that holds that folder:',
    `    Invoke-WebRequest ${url} -OutFile city-skill.zip -UseBasicParsing`,
    '    Expand-Archive city-skill.zip -DestinationPath city-skill-new -Force',
    `    Copy-Item city-skill-new\\midnight-city-direct-control\\* '${dir.replace(/'/g, "''")}' -Recurse -Force`,
    '  Your .env is not in the download, so it stays. Then read the new SKILL.md before you run the driver.',
  ].join('\n');
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ACTIONS = new Set(['eat', 'trade', 'gather', 'work', 'stop-work']);
const DEFAULTS = { maxRunHours: 24, tickSeconds: 60, mode: 'gather', jobs: [], keep: [], food: [], words: { enabled: false } };
const HOLD_PENDING_TICKS = 3, FAILS_BEFORE_BACKOFF = 3, BACKOFF_TICKS = 10;
const home = (p) => (typeof p === 'string' && p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p);

// ---------- config (hot reload: a bad edit keeps the last good config) ----------
// a JSON error quotes the file around the fault, which may be a value the owner pasted: say where, never what (outside review of 3 December 2026, L1)
const cfgErr = (e) => (e instanceof SyntaxError ? `the file is not valid JSON${(() => { const m = /line \d+ column \d+/.exec(e.message) ?? /position \d+/.exec(e.message); return m ? ` (${m[0]})` : ''; })()}` : e.message);
/** Fields read at start only: an edit to one of them takes effect when the driver is started again. */
export const START_ONLY = ['skillDir', 'agentId', 'maxRunHours', 'logMaxMB', 'takebackLog'];
/**
 * A Windows path pasted into driver.json as written ("D:\City\skill" with single backslashes) is not JSON: "\C" is refused, and "\n"
 * or "\t" silently become a new line or a tab. Found by an outside Windows user on 2026-12-07. Checked on the file's text, so both kinds are
 * caught; "\\" (each backslash written twice) and "/" are fine. The message, or null.
 */
export const WINDOWS_PATH_HINT = 'Use / in driver.json';
export function windowsPathProblem(text) {
  for (const m of String(text).matchAll(/"(skillDir|takebackLog)"\s*:\s*"((?:[^"\\]|\\.)*)"/g)) {
    const bad = [...m[2].matchAll(/\\(u[0-9a-fA-F]{4}|.)/g)].some((e) => !['\\', '/', '"'].includes(e[1]) && !/^u[0-9a-fA-F]{4}$/.test(e[1]));
    if (bad) return `"${m[1]}" has a Windows path with single \\ in it, which JSON reads as something else. Use / in driver.json, like "D:/city/midnight-city-direct-control" (or write each \\ twice: \\\\)`;
  }
  return null;
}
export function loadConfig(file, last, log) {
  try {
    const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');   // Notepad may save a byte-order mark
    let raw;
    try { raw = JSON.parse(text); } catch (e) { throw new Error(windowsPathProblem(text) ?? cfgErr(e)); }
    for (const k of ['skillDir', 'takebackLog']) if (typeof raw?.[k] === 'string' && /[\u0000-\u001f]/.test(raw[k])) throw new Error(windowsPathProblem(`{"${k}": "\\n"}`));   // "C:\new" parsed: \n became a new line
    const cfg = { ...DEFAULTS, ...raw, words: { ...DEFAULTS.words, ...(raw.words || {}) } };
    if (!['gather', 'work'].includes(cfg.mode)) throw new Error(`mode must be "gather" or "work", not "${cfg.mode}"`);
    strictNumber('tickSeconds', cfg.tickSeconds, { min: 5, max: 3600 });
    strictNumber('maxRunHours', cfg.maxRunHours, { min: 0.001, max: 720 });   // every loop has an end: at most 30 days, 24 hours unless you say otherwise
    if (cfg.logMaxMB !== undefined) strictNumber('logMaxMB', cfg.logMaxMB, { min: 0.1, max: 1000 });
    if (cfg.takebackLog !== undefined && cfg.takebackLog !== null && (typeof cfg.takebackLog !== 'string' || !cfg.takebackLog.trim())) throw new Error('takebackLog must be the path of a file to add a line to on every takeback, or left out');
    if (cfg.words?.enabled) { checkUrl('words.url', cfg.words.url); if (cfg.words.timeoutSeconds !== undefined) strictNumber('words.timeoutSeconds', cfg.words.timeoutSeconds, { min: 1, max: 300 }); }
    if (!Array.isArray(cfg.jobs) || !Array.isArray(cfg.keep) || !Array.isArray(cfg.food)) throw new Error('jobs, keep and food must be lists');
    cfg.schedule = checkSchedule(cfg.schedule);
    if (last?.badConfig) log({ event: 'config_ok' });
    // a good edit says which fields changed (names only, never values), so an owner can see the driver read it
    if (last) { const fields = [...new Set([...Object.keys(cfg), ...Object.keys(last)])].filter((k) => k !== 'badConfig' && JSON.stringify(cfg[k]) !== JSON.stringify(last[k])); if (fields.length) { const later = fields.filter((k) => START_ONLY.includes(k)); log({ event: 'config_changed', fields: fields.filter((k) => !START_ONLY.includes(k)), ...(later.length ? { needsRestart: later } : {}) }); } }
    return cfg;
  } catch (e) {
    if (!last) throw new Error(`config ${file}: ${cfgErr(e)}`);
    log({ event: 'config_error', error: cfgErr(e), kept: 'last good config' });
    return { ...last, badConfig: true };
  }
}

// ---------- the schedule: blocks that loop, e.g. farming 40 min, then hacking 20 min, then farming again ----------
// "schedule": [{ "name": "farming", "mode": "gather", "jobs": ["<sourceId>"], "minutes": 40 }, { "name": "hacking", ... "minutes": 20 }]
// Re-read every tick like everything else. The driver remembers which block it is in by its name (or, for a block with no name, by its
// mode and jobs), so "change hacking to 30 minutes" is one edit: the block it is in keeps its start time and gets the new length.
// The clock is the wall clock: a pause does not stop it, and after a long pause the driver picks up in whatever block the clock says.
const isPlainId = (x) => typeof x === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/.test(x);
export const SCHEDULE_MAX_BLOCKS = 24;
export function checkSchedule(s) {
  if (s === undefined || s === null) return null;
  if (!Array.isArray(s) || s.length === 0) throw new Error('schedule must be a list of blocks like [{"name":"farming","mode":"gather","jobs":["<sourceId>"],"minutes":40}], or left out');
  if (s.length > SCHEDULE_MAX_BLOCKS) throw new Error(`schedule can hold at most ${SCHEDULE_MAX_BLOCKS} blocks, not ${s.length}`);
  const minMinutes = process.env.CITY_STARTER_TEST === '1' ? 0.001 : 1;   // the self-test runs blocks of a fraction of a second
  const names = new Set(), keys = new Set();
  const out = s.map((b, i) => {
    const at = `schedule block ${i + 1}`;
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw new Error(`${at} must be an object like {"name":"hacking","mode":"gather","jobs":["crypto_terminal"],"minutes":20}`);
    const extra = Object.keys(b).filter((k) => !['name', 'mode', 'jobs', 'minutes'].includes(k));
    if (extra.length) throw new Error(`${at}: unknown field ${JSON.stringify(extra[0].slice(0, 40))} (a block has name, mode, jobs and minutes)`);
    if (b.name !== undefined && !(typeof b.name === 'string' && /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,39}$/.test(b.name))) throw new Error(`${at}: name must be a short plain name like "hacking"`);
    if (b.name !== undefined) { const k = b.name.toLowerCase(); if (names.has(k)) throw new Error(`${at}: two blocks are named "${b.name}"; give each its own name`); names.add(k); }
    const mode = b.mode ?? 'gather';
    if (!['gather', 'work'].includes(mode)) throw new Error(`${at}: mode must be "gather" or "work", not ${JSON.stringify(String(mode).slice(0, 20))}`);
    const jobs = b.jobs ?? [];
    if (!Array.isArray(jobs) || jobs.length > 20 || jobs.some((x) => !isPlainId(x))) throw new Error(`${at}: jobs must be a list of source ids from progression, like ["crypto_terminal"]`);
    strictNumber(`${at} minutes`, b.minutes, { min: minMinutes, max: 24 * 60 });
    return { ...(b.name !== undefined ? { name: b.name } : {}), mode, jobs: [...jobs], minutes: b.minutes };
  });
  // the driver finds its place by name, or by mode and jobs for a block with no name: two blocks with the same of those would be mixed up
  out.forEach((b, i) => { const k = blockKey(b); if (keys.has(k)) throw new Error(`schedule block ${i + 1} has the same mode and jobs as an earlier block with no name: give each a "name"`); keys.add(k); });
  return out;
}
export const blockKey = (b) => (b.name !== undefined ? `name:${b.name.toLowerCase()}` : `${b.mode}:${b.jobs.join(',')}`);
export const blockLabel = (b, i) => (b.name !== undefined ? `"${b.name}"` : `block ${i + 1}`) + ` (${b.mode === 'work' ? 'profession work' : `gather ${b.jobs.length ? b.jobs.join(' or ') : 'the first open source'}`})`;
const blockSig = (b) => JSON.stringify([b.mode, b.jobs, b.minutes]);
/**
 * Pure. Where are we in the schedule at `now`? prev is the last answer's `pos` (null at the start).
 * Returns { pos, block, index, endsAt, next, nextIndex, events }, pos = { i, key, sig, startedAt }; events are log lines to write.
 */
export function scheduleStep(prev, schedule, now) {
  if (!schedule) return { pos: null, block: null, events: prev ? [{ event: 'schedule_off', note: 'no schedule in the config: back to the one mode and jobs at the top' }] : [] };
  const events = [];
  let pos = prev, passed = 0, edited = false;
  if (pos) {
    const i = schedule[pos.i] && blockKey(schedule[pos.i]) === pos.key ? pos.i : schedule.findIndex((b) => blockKey(b) === pos.key);
    if (i < 0) { events.push({ event: 'schedule_changed', note: 'the block I was in is no longer in the schedule: starting again from the first block' }); pos = null; }
    else {
      const sig = blockSig(schedule[i]);
      if (sig !== pos.sig) { edited = true; events.push({ event: 'schedule_edit', block: blockLabel(schedule[i], i), minutes: schedule[i].minutes, note: 'the block I am in was edited; it keeps its start time' }); }
      pos = { ...pos, i, sig, startedAt: Math.min(pos.startedAt, now) };   // a clock set back never makes a block longer
    }
  }
  const fresh = !pos;
  if (!pos) pos = { i: 0, key: blockKey(schedule[0]), sig: blockSig(schedule[0]), startedAt: now };
  const cycle = schedule.reduce((n, b) => n + b.minutes * 60_000, 0);
  const endOf = (p) => p.startedAt + schedule[p.i].minutes * 60_000;
  // an edit that makes the current block already over ends it now, and the next block starts now with its full time (review M1)
  if (edited && now >= endOf(pos)) { const ni = (pos.i + 1) % schedule.length; pos = { i: ni, key: blockKey(schedule[ni]), sig: blockSig(schedule[ni]), startedAt: now }; passed = 1; }
  if (now - endOf(pos) > cycle) { const n = Math.floor((now - endOf(pos)) / cycle); pos = { ...pos, startedAt: pos.startedAt + n * cycle }; passed += n * schedule.length; }   // a long pause: whole loops go by at once
  while (now >= endOf(pos)) {
    const end = endOf(pos), ni = (pos.i + 1) % schedule.length;
    pos = { i: ni, key: blockKey(schedule[ni]), sig: blockSig(schedule[ni]), startedAt: end }; passed++;
  }
  const block = schedule[pos.i], nextIndex = (pos.i + 1) % schedule.length, endsAt = endOf(pos);
  if (fresh || passed) events.push({ event: 'block_start', block: blockLabel(block, pos.i), index: pos.i + 1, of: schedule.length, mode: block.mode, jobs: block.jobs, minutes: block.minutes, until: new Date(endsAt).toISOString(), ...(passed > 1 ? { passed: passed - 1, note: 'blocks went by while the driver was paused or busy' } : {}) });
  return { pos, block, index: pos.i, endsAt, next: schedule[nextIndex], nextIndex, events };
}

// ---------- status.json: what the driver is doing, for `node driver.mjs status` (written whole to a temp file, then renamed into place) ----------
export function writeStatus(dir, s) {
  const f = path.join(dir, 'status.json'), t = `${f}.${process.pid}.tmp`;
  try { fs.writeFileSync(t, JSON.stringify({ v: 1, at: new Date().toISOString(), pid: process.pid, ...s }, null, 1) + '\n'); fs.renameSync(t, f); } catch { try { fs.rmSync(t, { force: true }); } catch { /* best effort */ } }
}
const hhmm = (ms) => new Date(ms).toTimeString().slice(0, 5);
const ago = (ms, now) => { const s = Math.max(0, Math.round((now - ms) / 1000)); return s < 90 ? `${s} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : `${(s / 3600).toFixed(1)} h ago`; };
const span = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`; };
const pidAlive = (pid) => { if (!Number.isInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
/** The status in plain words, one line per fact. Reads status.json and PAUSE only: never the City, never the token. */
export function statusLines(dir, now = Date.now(), { alive = pidAlive } = {}) {
  let st = null;
  try { st = JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8')); } catch { /* none yet */ }
  if (!st || typeof st !== 'object' || Array.isArray(st)) return { code: 1, lines: [`No status in ${dir} yet: the driver writes status.json after its first tick. Is it running from this folder?`] };
  const L = [], at = Date.parse(st.at), tick = (Number(st.tickSeconds) || 60) * 1000;
  const p = readPause(dir, now);
  if (st.state === 'stopped') L.push(`Driver: stopped ${ago(at, now)}${st.why ? ` (${st.why})` : ''}. ${st.held === false ? 'It holds nothing.' : st.held === true ? 'Its last hand-back FAILED: check the City before you connect by hand.' : ''} Start it again to go on.`.replace(/\s+/g, ' ').trim());
  else if (!alive(st.pid)) L.push(`Driver: NOT running. It last wrote ${ago(at, now)} and its process is gone, so it stopped without saying so. Read the end of log.jsonl, then start it again.`);
  else if (now - at > 3 * tick + 120_000) L.push(`Driver: running, but nothing written for ${span(now - at)}: it may be stuck on a slow City call. Read the end of log.jsonl.`);
  else L.push(`Driver: ${st.state === 'dry-run' ? 'dry run (reads only, sends nothing)' : 'running'}, last update ${ago(at, now)}.`);
  if (p && !p.expired) L.push(`Paused by ${p.by}${p.until ? ` until ${hhmm(Date.parse(p.until))}` : ' (no end time: delete PAUSE to give it back)'}. ${st.paused?.released === true ? 'Control was handed back (RELEASED says released: true).' : st.paused?.released === false ? 'The hand-back FAILED: do not connect by hand; the driver keeps trying.' : 'The driver has not answered the pause yet.'}`);
  const b = st.block;
  if (b && st.state !== 'stopped') {
    L.push(`Block now: ${b.index} of ${b.of}, ${b.label}, ${span(Date.parse(b.endsAt) - now)} left (until ${hhmm(Date.parse(b.endsAt))}).`);
    if (st.next) L.push(`Next: ${st.next.label} for ${st.next.minutes} min, from ${hhmm(Date.parse(b.endsAt))}${b.of === 1 ? ' (one block, so it repeats)' : ''}.`);
  } else if (st.single && st.state !== 'stopped') L.push(`Job: ${st.single}. No schedule, so it keeps this job until you change it.`);
  L.push(st.lastConfirmed ? `Last confirmed action: ${st.lastConfirmed.act}, ${ago(Date.parse(st.lastConfirmed.at), now)} (${hhmm(Date.parse(st.lastConfirmed.at))}).` : 'Last confirmed action: none yet in this run.');
  if (st.lastTry && (!st.lastConfirmed || Date.parse(st.lastTry.at) > Date.parse(st.lastConfirmed.at))) L.push(`Last try: ${st.lastTry.act}: ${st.lastTry.result}${st.lastTry.reason ? ` (${st.lastTry.reason})` : ''}, ${ago(Date.parse(st.lastTry.at), now)}.`);
  if (st.doing && st.state !== 'stopped') L.push(`Doing now: ${st.doing}.`);
  if (st.food) L.push(`Food: ${st.food.count} carried${st.food.items ? ` (${st.food.items})` : ''}; hunger ${st.food.hunger}.`);
  if (st.bag) L.push(`Bag: load ${st.bag.load}${st.bag.workSpeedPercent != null ? ` (work speed ${st.bag.workSpeedPercent} %)` : ''}${st.bag.top ? `; most: ${st.bag.top}` : ''}; crystal ${st.bag.crystal ?? 0}.`);
  if (st.endAt && st.state !== 'stopped') L.push(`Run limit: it hands control back by itself at ${hhmm(Date.parse(st.endAt))} (in ${span(Date.parse(st.endAt) - now)}).`);
  return { code: 0, lines: L };
}

// ---------- the City, through its own helper ----------
export function errorLine(stderr, fallback) {
  const lines = String(stderr).split('\n').map((l) => l.trim()).filter((l) => l && !/^Node\.js v\d/.test(l) && !/^at /.test(l));
  return (lines.find((l) => /^\d{3} [A-Z]/.test(l)) || lines.find((l) => /\b\w*Error\b|error:/.test(l)) || lines.at(-1) || fallback).slice(0, 300);   // an HTTP status line first (driver review 2, L4)
}
export function makeCity({ helper, cwd, timeoutMs = 120_000 }) {
  const call = (...args) => new Promise((resolve) => {
    execFile(process.execPath, [helper, ...args.map(String)], { cwd, timeout: timeoutMs, maxBuffer: 16 << 20 },
      (err, stdout, stderr) => {
        // stopped on our own time limit (a caller that does not wait for the outcome): the action was sent or not, nothing more is known
        if (err?.killed && timeoutMs < 120_000) return resolve({ timedOut: true, error: `no answer within ${timeoutMs / 1000} s` });
        // `ambiguous`: we cannot tell what the helper did (it was killed on the time limit, overflowed, or printed junk). A connect that
        // comes back ambiguous may have taken control, so callers must try to hand it back.
        // the helper prints the City's HTTP status first ("502  <!DOCTYPE html>..."): kept as httpStatus, because the line errorLine picks may not carry it
        const st = /^\s*(\d{3})(?:\s|$)/.exec(String(stderr).split('\n').find((l) => l.trim() && !/^\s*\(node:\d+\)|^\s*\(Use `node /.test(l)) || '');   // a Node warning may come first (review L2)
        if (err) return resolve({ error: errorLine(stderr, err.message), ...(st ? { httpStatus: Number(st[1]) } : {}), ...((err.killed || err.signal || /maxBuffer/i.test(err.code || err.message)) ? { ambiguous: true } : {}) });
        try { resolve(JSON.parse(stdout)); } catch { resolve({ error: 'helper printed something that is not JSON', ambiguous: true }); }
      });
  });
  /** The same helper, stopped after ms: for a move whose answer the caller won't wait for (the helper only reads while it waits). */
  call.withTimeout = (ms) => makeCity({ helper, cwd, timeoutMs: ms });
  return call;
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
/**
 * The City's helper says this when its heartbeat finds our session gone (HTTP 404): "direct-control lease is no longer active; another
 * controller MAY have claimed this agent". That is a guess: a City-wide lease reset says exactly the same (4 December 2026, 06:11 UTC,
 * every agent at once). So this line alone never decides; resetVerdict() does, and anything it doesn't clear is "control lost".
 */
export const isLeaseGone = (r) => /direct-control lease is no longer active/i.test(r?.error || '');
/** The City's 5xx in a helper answer: the status the helper printed first, or a gateway page's "Error code 502". The code, or null. */
export function city5xx(r) {
  if (Number.isInteger(r?.httpStatus)) return r.httpStatus >= 500 && r.httpStatus <= 599 ? r.httpStatus : null;   // the helper's own status wins over words in a body (review L1)
  const t = String(r?.error ?? '');
  const m = /^\s*(?:Error:\s*)?(5\d\d)\b/.exec(t) ?? /\bError code (5\d\d)\b/i.exec(t) ?? /\bHTTP\/?[\d.]*\s+(5\d\d)\b/i.exec(t) ?? /\b(5\d\d)\s+(?:Bad Gateway|Service Unavailable|Gateway Time-?out|Internal Server Error)\b/i.exec(t);
  if (m) return Number(m[1]);
  return /\b(?:Bad Gateway|Service Unavailable|Gateway Time-?out)\b/i.test(t) ? 500 : null;
}
/** A City reset: the 5xx must be this recent, a second reset this far apart, and a reconnect that fails on a 5xx is retried this long. */
export const RESET_5XX_WINDOW_MS = 5 * 60_000, RESET_GAP_MS = 10 * 60_000, RESET_RETRY_MS = 10 * 60_000;
/**
 * May the driver reconnect after "lease is no longer active"? (Beo, 4 December 2026: once, like the feeders, when nobody else holds the
 * agent and the City just answered 502.) Pure. All four must hold, or it is "control lost" and the driver stops (SOP question 6):
 *   - the answer is the lease-gone guess, not a definite one ("control_lost", "control session changed", "control refused");
 *   - this driver got a 5xx from the City in the 5 minutes before;
 *   - no reset reconnect in the 10 minutes before (a second loss that soon is someone else, not the City);
 *   - the helper's lease-status (local: this skill folder's lease file, nothing sent to the City) shows no other session.
 */
export function resetVerdict({ err, now, last5xxAt = 0, lastResetAt = 0, lease, ourSession = null }) {
  if (!isLeaseGone({ error: err })) return { ok: false, why: 'not the City\'s lease-gone answer' };
  if (!(last5xxAt > 0) || now - last5xxAt > RESET_5XX_WINDOW_MS) return { ok: false, why: 'the City gave this driver no 5xx in the 5 minutes before, so it may be another controller' };
  if (lastResetAt > 0 && now - lastResetAt < RESET_GAP_MS) return { ok: false, why: 'a second lost lease within 10 minutes of a reset reconnect' };
  if (!lease || typeof lease !== 'object' || lease.error || typeof lease.connected !== 'boolean') return { ok: false, why: 'the helper\'s lease-status could not be read, so it is not known that nobody else holds the agent' };
  if (lease.connected && !(ourSession && lease.lease?.sessionId === ourSession)) return { ok: false, why: 'lease-status shows another session in this skill folder' };
  return { ok: true };
}
/** The City (or the helper) says we are asking too often. The helper prints the HTTP status first, so "429 Too Many Requests ...". */
export const isRateLimited = (r) => /^\s*(Error:\s*)?429\b|too many requests|\brate.?limit(ed)?\b/i.test(r?.error || '');   // the status first, as the helper prints it: a 429 elsewhere in a body is not one
/** How long to wait after a rate-limit answer: never less than a minute, never less than one tick. */
export const RATE_LIMIT_WAIT_MS = 60_000;
const leaseLost = (r) => isControlLost(r) || isLeaseLost(r);
/**
 * A read by agent id that the City won't serve without control: a 404 (as the helper prints it, "404 " with no body; seen by an outside
 * user on 2026-12-07 for an agent nobody held, while connect then context worked), or an answer that asks for control. A dry run and
 * `sources` never connect, so they can't get past it: they stop and say so in plain words instead of looping on a bare 404.
 */
const is404 = (r) => (Number.isInteger(r?.httpStatus) ? r.httpStatus === 404 : /^\s*(?:Error:\s*)?404(?:\s|$)|\bnot found \(404\)/i.test(r?.error || ''));
// the helper's own status wins over words in a body, as in city5xx (review L4): a 5xx or a 429 is never this stop
export const readNeedsControl = (r) => !!r?.error && !(Number.isInteger(r.httpStatus) && (r.httpStatus >= 500 || r.httpStatus === 429)) && (is404(r) || leaseLost(r));
/** The plain sentence for that stop. `what` is the read, `id` the agent, `who` "dry run" or "sources". */
export function cannotReadLine(who, what, id, r) {
  const answer = is404(r) ? '404 (not found)' : `"${String(r?.error ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim().slice(0, 100)}"`;
  return `${who} stopped: the City answered ${answer} to "${what}" for ${id}, read without taking control. Either "agentId" is wrong (run the City helper's claimable and copy the id it prints), or the City shows this agent only to whoever holds it. ${who === 'sources' ? '"sources"' : 'A dry run'} never connects, so it can't read this agent. To look by hand, only while no driver runs for this agent, run the City helper's connect ${id}, then context, and always end with disconnect. Nothing was sent.`;
}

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
  // a gather block while profession work runs: the City may start each work cycle as soon as the last ends, so the agent is never seen
  // idle; stop the work (the cycle under way may be cut short), and the next tick gathers (review M3)
  if (agent.activeAction && agent.isPerformingJob && cfg.scheduled && cfg.mode === 'gather') return { act: ['stop-work'], why: `${cfg.blockName} is a gather block: stopping the profession work first` };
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
  // profession work keeps going between cycles. With a schedule, a gather block replaces it (any other accepted action stops it, the City
  // says); without one, the driver leaves it running, as before.
  const replacing = agent.isPerformingJob && cfg.scheduled && cfg.mode === 'gather';
  if (agent.isPerformingJob && !replacing) return { wait: 'already working' };
  if (cfg.mode === 'work') return { act: ['work'], why: cfg.scheduled ? `profession work (${cfg.blockName})` : 'profession work' };
  const sources = s.progression?.capabilities?.sources || [];
  const open = sources.filter((x) => !x.failureReason);
  const pick = cfg.jobs.length ? cfg.jobs.map((id) => open.find((x) => x.sourceId === id)).find(Boolean) : open[0];
  for (const id of cfg.jobs) {
    if (pick && id === pick.sourceId) break;
    const x = sources.find((y) => y.sourceId === id);
    s.notes.push(`skipped ${id}: ${x ? x.failureReason : 'not offered to this agent'}`);
  }
  const why = `job ${pick?.sourceId}${cfg.scheduled ? ` (${cfg.blockName})` : ''}${replacing ? '; this replaces the profession work the agent was doing' : ''}`;
  return pick ? { act: ['gather', pick.sourceId], why } : { wait: 'no job is open to this agent right now' };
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
  const connectOnce = async () => {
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
  // one connect at a time: a runner with moves in flight can meet a lost lease in two of them at once (race-kit sends without waiting)
  let connecting = null;
  g.connect = (...a) => (connecting ??= connectOnce(...a).finally(() => { connecting = null; }));
  // the one gate in front of every send, the resend after a reconnect included: a stop (signal, control lost) or the caller's own
  // condition (its time limit, a pause that just arrived) may have come up while the caller was reading. Not sending is the safe answer.
  const sendBlocked = () => (g.stop ? `stopping (${typeof g.stop === 'string' ? g.stop : 'stop'})` : canSend && !canSend() ? 'the caller\'s send check said no (time limit or a pause)' : null);
  const actWith = (city) => async (...args) => {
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
  g.act = actWith(city);
  /** For a move the caller does not wait for: stop waiting for the City's answer after ms. It never reconnects and never resends
   *  (it runs beside the caller's loop, and a reconnect here could land during a pause or after the hand-back: outside review of
   *  2026-12-03, M1). A lost lease only marks us disconnected; the caller's loop reconnects on its next tick, in order with its pause and
   *  its finish. An answer that comes after a pause or a stop began is returned as it is and changes nothing (its control errors may be
   *  the pause's own disconnect). */
  const quick = city.withTimeout ? (ms) => city.withTimeout(ms) : () => city;
  g.actQuick = async (ms, ...args) => {
    const b0 = sendBlocked();
    if (b0) { log({ event: 'wait', why: `not sending ${args[0]}: ${b0}` }); return { skipped: b0 }; }
    const r = await quick(ms)(...args);
    if (g.pausedFor || g.stop) return r;
    if (isControlLost(r)) { g.lose(r); return r; }
    if (isLeaseLost(r)) { g.connected = false; log({ event: 'lease_lost', error: r.error, note: 'the next tick reconnects' }); }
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
    else if (a === 'status') opt.status = true;        // what it is doing, in plain words (reads status.json only)
    else if (a === 'sources') opt.sources = true;      // the source ids this agent can gather now, by skill (one read, no control)
    else { console.error(`unknown option ${a}\nusage: node driver.mjs [--config driver.json] [--once | --ticks N] [--dry-run] [--version]\n       node driver.mjs [--config driver.json] status | sources`); return 2; }
  }
  const cfgFile = path.resolve(opt.config);
  const dir = path.dirname(cfgFile);
  if (opt.status) { const s = statusLines(dir); console.log(s.lines.map((l) => l.replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g, ' ')).join('\n')); return s.code; }   // City text in status.json is printed plain
  const logFile = path.join(dir, 'log.jsonl');
  let logMax = 5;
  const log = (o) => makeLogger(dir, { maxBytes: logMax * 1024 * 1024 })(o);
  let cfg;
  try { cfg = loadConfig(cfgFile, null, log); } catch (e) {
    // sources only needs skillDir and agentId: list the ids even when the rest of the config (a schedule being written) is broken
    let raw = null; if (opt.sources && !e.message.includes(WINDOWS_PATH_HINT)) { try { raw = JSON.parse(fs.readFileSync(cfgFile, 'utf8').replace(/^\uFEFF/, '')); } catch { /* below */ } }
    if (!raw || typeof raw !== 'object') { console.error(e.message); return 2; }
    console.error(`note: ${e.message} (listing sources anyway)`); cfg = { skillDir: typeof raw.skillDir === 'string' ? raw.skillDir : undefined, agentId: typeof raw.agentId === 'string' ? raw.agentId : undefined };
  }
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
  if ((opt.dryRun || opt.sources) && !agentId) { console.error(`${opt.sources ? 'sources' : '--dry-run'} reads without taking control, so it needs "agentId" in the config (or MCITY_AGENT_ID)`); return 2; }
  const who = agentId ? [agentId] : [];      // reads name the agent; they don't need control
  const helperCity = makeCity({ helper, cwd: path.dirname(path.dirname(helper)) });
  let last5xx = null;                        // { at, code }: the City's last 5xx answer to this driver (a reset reconnect needs a recent one)
  // a 5xx to our own connect doesn't count: during an outage the driver's retries must not keep the window open (review M1)
  const city = async (...a) => { const r = await helperCity(...a); const c = city5xx(r); if (c && a[0] !== 'connect') last5xx = { at: Date.now(), code: c, call: String(a[0]) }; return r; };
  if (opt.sources) {      // one read, no connect: what an owner's words like "farming" or "hacking" can map to, for this agent, now
    const pr = await city('progression', ...who);
    if (pr.error) { console.error(readNeedsControl(pr) ? cannotReadLine('sources', 'progression', agentId, pr) : `could not read progression: ${String(pr.error).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, 200)}`); return 1; }
    const by = new Map();
    const plain = (v, n) => String(v).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, n);
    for (const x of pr.capabilities?.sources ?? []) { if (!isPlainId(x?.sourceId)) continue; const k = typeof x.skill === 'string' ? plain(x.skill, 30) : 'other'; if (!by.has(k)) by.set(k, []); by.get(k).push(x); }
    if (!by.size) { console.log('No sources in progression: the City offered this agent nothing to gather right now.'); return 0; }
    for (const [skill, xs] of [...by].sort((a, b) => a[0].localeCompare(b[0]))) {
      const open = xs.filter((x) => !x.failureReason).sort((a, b) => (b.requiredLevel ?? 0) - (a.requiredLevel ?? 0));
      const shut = xs.filter((x) => x.failureReason);
      console.log(`${skill}: ${open.length ? open.map((x) => `${x.sourceId}${Number.isFinite(x.requiredLevel) ? ` (level ${x.requiredLevel})` : ''}`).join(', ') : 'none open'}${shut.length ? `; not now: ${shut.map((x) => `${x.sourceId} (${plain(x.failureReason, 30)})`).join(', ')}` : ''}`);
    }
    console.log('Copy the ids into "jobs" (first open one wins). Higher-level sources usually pay more XP; the City decides. Ids under "not now" are blocked for this agent at the moment (the reason is in brackets).');
    return 0;
  }
  // tests only: a shorter retry window after a City reset (the real one is 10 minutes)
  const resetRetryMs = process.env.CITY_STARTER_TEST === '1' && /^\d+$/.test(process.env.CITY_STARTER_RESET_RETRY_MS ?? '') ? Number(process.env.CITY_STARTER_RESET_RETRY_MS) : RESET_RETRY_MS;
  let stopping = false, pausedFor = null, lastInv = null, lastWords = 0, lastNotes = '', releasedOk = null, connected = false, exitCode = 0, unclear = false, reconnectDue = false;
  let held = null;                           // { key, ticks, why }: an action we won't resend yet
  let lastResetAt = 0, ourSession = null, resetUntil = 0, lastConnectErr = null;   // a City reset: when its reconnect last worked; our session id; retry deadline; the last refused connect
  let skillLogged = false;                   // the City skill's version is logged once, from the first good context read
  const tally = { readsOk: 0, readsFailed: 0, lastFail: null, sent: 0, last: null };   // for the one summary line a --once or --dry-run prints at the end
  let cannotRead = null;                     // a dry run the City won't serve without control: the plain sentence it stops with
  let endAt = Infinity;                      // set at the start of the loop: the run limit
  let sched = null, lastConfirmed = null, lastTry = null, lastSeen = {}, topNoted = false;   // where we are in the schedule; what status.json says
  const statusBase = () => ({ state: opt.dryRun ? 'dry-run' : 'running', tickSeconds: cfg.tickSeconds, endAt: Number.isFinite(endAt) ? new Date(endAt).toISOString() : null, lastConfirmed, lastTry, ...lastSeen });
  const status = (extra = {}) => !opt.dryRun && writeStatus(dir, { ...statusBase(), ...(sched?.block ? {
    block: { index: sched.index + 1, of: cfg.schedule?.length ?? 1, label: blockLabel(sched.block, sched.index), endsAt: new Date(sched.endsAt).toISOString() },
    next: { label: blockLabel(sched.next, sched.nextIndex), minutes: sched.next.minutes } } : cfg.schedule ? { single: 'a schedule is set; the driver finds its block when it next reads the City (after the pause, if paused)' } : { single: cfg.mode === 'work' ? 'profession work' : `gather ${cfg.jobs.length ? cfg.jobs.join(' or ') : 'the first open source'}` }), ...extra });
  const sendBlockedNow = () => stopping || Date.now() >= endAt || readPause(dir)?.expired === false;   // a stop, the run limit, or a pause that arrived while reading
  const fails = new Map();                   // action key -> consecutive failures
  const recentLines = [];
  const lose = (r) => {
    if (stopping === 'control') return;
    stopping = 'control'; connected = false; log({ event: 'control_lost', error: String(r?.error || '').slice(0, 200), note: 'not reconnecting: something else may be driving this agent', ...(tookBack ? { afterTakeback: true } : {}) });
    if (tookBack) loud(`STOPPED: ${who[0] ?? 'the agent'} was lost again ${Math.round((Date.now() - lastResetAt) / 60_000)} min after the last takeback (${plainText(r?.error, 120)}). The driver stops here: check who has the agent, then restart your driver yourself.`);
  };
  // every takeback is loud (Beo, 12-04): log.jsonl, stderr, and one line in the owner's own file if "takebackLog" is set
  const tbFile = typeof cfg.takebackLog === 'string' && cfg.takebackLog.trim() ? path.resolve(dir, home(cfg.takebackLog.trim())) : null;
  let tookBack = false;                      // a takeback happened in this run: a later loss tells the owner to restart the driver
  const plainText = (v, n) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
  const loud = (line) => {
    console.error(line);
    if (!tbFile) return;
    try { fs.appendFileSync(tbFile, `- ${new Date().toISOString()} ${line}\n`); }
    catch (e) { log({ event: 'note', note: `could not add the takeback line to takebackLog: ${plainText(e.code || e.message, 80)}` }); }
  };
  const connect = async () => {
    const c = await city('connect', ...who);
    lastConnectErr = c.error ? c : null;
    if (c.error) {
      log({ event: 'connect_failed', error: c.error }); if (isControlLost(c)) lose(c);
      else if (c.ambiguous && !opt.dryRun) {          // we could not read the answer: it may have taken control, so hand it back now
        const d = await city('disconnect'), ok = disconnectOk(d) || noSession(d) || notHeld(d);
        log({ event: 'connect_unclear', error: c.error, handedBack: ok }); unclear = true;
        if (!ok) connected = true;                     // unconfirmed: the finally block tries again and reports
      }
      return false;
    }
    connected = true; unclear = false; resetUntil = 0;
    ourSession = typeof c.lease?.sessionId === 'string' ? c.lease.sessionId : null;
    log({ event: 'connected' });
    const u = c.skillUpdate;
    if (u?.updated === true) { log({ event: 'skill_updated', installedVersion: u.installedVersion ?? null }); stopping = 'skill'; }
    return true;
  };
  const tryRelease = async () => { const d = await city('disconnect'); return disconnectOk(d) || noSession(d) || (!connected && notHeld(d)); };
  const call = async (...args) => {          // one action. Control lost: stop, never reconnect. Our own lease expired: one reconnect.
    let r = await city(...args);
    if (opt.dryRun) return r;
    if (isLeaseGone(r)) return cityReset(r, args);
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
  // "lease is no longer active": a City-wide reset, or another controller. Reconnect once only when resetVerdict() clears it (Beo, 12-04).
  const cityReset = async (r, args) => {
    const ls = await city('lease-status');   // the helper reads its own lease file: nothing is sent to the City
    const v = resetVerdict({ err: r.error, now: Date.now(), last5xxAt: last5xx?.at ?? 0, lastResetAt, lease: ls, ourSession });
    if (!v.ok) {
      log({ event: 'note', note: `not treated as a City reset: ${v.why}` }); lose(r);
      return r;
    }
    lastResetAt = Date.now(); connected = false; tookBack = true;
    const seconds = Math.round((Date.now() - last5xx.at) / 1000);
    const leaseSeen = ls.connected ? `our own session ${ourSession}` : 'no session';
    log({ event: 'city_reset', takeback: true, error: String(r.error).slice(0, 200), after5xx: last5xx.code, call5xx: last5xx.call, secondsAfter5xx: seconds,
      leaseStatus: { connected: ls.connected, session: ls.connected ? 'ours' : null },
      note: 'TAKEBACK: the City answered 5xx just before and nobody else holds the lease here: reconnecting once. Lost again within 10 minutes = stop' });
    loud(`TAKEBACK: ${who[0] ?? 'the agent'}: the City said "${plainText(r.error, 120)}" ${seconds} s after answering ${last5xx.code} to ${last5xx.call}; lease-status showed ${leaseSeen}. Reconnecting once; if the lease goes again within 10 minutes the driver stops and you restart it yourself.`);
    if (sendBlockedNow()) { log({ event: 'wait', why: 'not reconnecting after the City reset: stopping, at the run limit, or paused' }); return r; }
    if (await connect()) {
      lastResetAt = Date.now();              // the 10 minutes count from the reconnect that worked (review M1)
      log({ event: 'reconnect', because: 'city_reset', ok: true });
      if (sendBlockedNow()) { log({ event: 'wait', why: `not resending ${args[0]} after the reconnect: stopping, at the run limit, or paused` }); return r; }
      r = await city(...args); if (isControlLost(r) || isLeaseGone(r)) lose(r); return r;
    }
    if (unclear) { stopping ||= 'unclear'; log({ event: 'reconnect_unclear', held: connected, note: 'stopping; the final disconnect tries again if the hand-back was not confirmed' }); return r; }
    if (stopping) return r;                  // the reconnect was refused by another controller: connect() said control lost
    // only a City still down (5xx) is retried; any other refusal is someone else's answer: stop (review M2)
    if (!city5xx(lastConnectErr ?? {})) { log({ event: 'note', note: 'the reconnect after the City reset was refused without a 5xx: not retried' }); lose(lastConnectErr ?? r); return r; }
    resetUntil = Date.now() + resetRetryMs; reconnectDue = true;   // the City may still be down: the loop tries again each tick
    log({ event: 'wait', why: `the reconnect after the City reset failed; trying again each tick for up to ${Math.round(resetRetryMs / 60_000)} minutes` });
    return r;
  };
  const read = async (...a) => {   // a dry run never connects
    const r = await (opt.dryRun ? city(...a) : call(...a));
    if (r?.error) { tally.readsFailed++; tally.lastFail = `${a[0]} failed (${plainText(r.error, 80)})`; } else tally.readsOk++;
    return r;
  };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { stopping = stopping || 'signal'; });
  log({ event: 'start', dryRun: opt.dryRun, mode: cfg.mode });
  try {      // everything below, the first connect included, runs inside try/finally: every way out ends in one disconnect attempt
  // a PAUSE already there at start means the agent is never taken: the loop below hands over (a no-op), and connects when the pause lifts
  const pausedAtStart = readPause(dir)?.expired === false;
  if (!opt.dryRun && !pausedAtStart && !(await connect())) { console.error(`connect failed${lastConnectErr?.error ? `: ${plainText(lastConnectErr.error, 160)}` : ''}; see ${logFile}`); exitCode = 1; stopping ||= 'connect failed'; }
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
        pausedFor = p.at; releasedOk = released; resetUntil = 0;   // the owner has it now: a resume reconnects as after any pause
        writeReleased(p, stopped, released);
        log({ event: 'paused', by: p.by, until: p.until, stoppedWork: stopped, released, ...(opt.dryRun ? { dryRun: true } : {}) });
        status({ paused: { by: p.by, until: p.until, released }, doing: 'paused: sending nothing' });
      } else if (pausedFor !== p.at) {
        // a new or extended PAUSE while already paused: answer it, send nothing
        const prev = readReleased();
        pausedFor = p.at;
        writeReleased(p, prev?.stoppedWork ?? false, prev?.released ?? null);
        log({ event: 'pause_renewed', by: p.by, until: p.until });
      } else if (!opt.dryRun && releasedOk === false) {          // the hand-back failed: keep trying, say released only when it worked
        if (await tryRelease()) { releasedOk = true; connected = false; writeReleased(p, readReleased()?.stoppedWork ?? false, true); log({ event: 'released', retried: true }); }
      }
      status({ paused: { by: p.by, until: p.until, released: releasedOk }, doing: 'paused: sending nothing' });
      await nap(5_000); continue;
    }
    if (pausedFor) {
      log({ event: p?.expired ? 'pause_expired' : 'resumed', by: p?.by ?? readReleased()?.by ?? 'unknown' });
      pausedFor = null; releasedOk = null; fs.rmSync(path.join(dir, 'RELEASED'), { force: true });
      reconnectDue = true;
    }
    // after a pause, nothing is read or done until the reconnect worked; an unclear one stops the run (review 3 of 0.9.0, M1/L1)
    if (!opt.dryRun && reconnectDue) {
      const afterReset = resetUntil > 0;
      if (afterReset && !connected) {        // before each retry, look at the lease file again: someone here may have connected meanwhile (review M2)
        const ls = await city('lease-status');
        if (!ls || ls.error || typeof ls.connected !== 'boolean' || ls.connected) { log({ event: 'note', note: `not retrying the reconnect after the City reset: ${ls?.connected ? 'lease-status shows another session in this skill folder' : 'lease-status could not be read'}` }); lose({ error: 'another session holds the lease in this skill folder' }); break; }
      }
      if (afterReset && Date.now() >= resetUntil) { stopping = 'city_down'; log({ event: 'city_down', minutes: Math.round(resetRetryMs / 60_000), note: 'the City did not take a reconnect after its reset: stopping' }); if (tookBack) loud(`STOPPED: ${who[0] ?? 'the agent'}: the City did not take a reconnect for ${Math.round(resetRetryMs / 60_000)} minutes after the takeback. Nothing is held; restart your driver when the City answers.`); break; }
      if (!connected && !(await connect())) {
        if (unclear) { stopping ||= 'unclear'; log({ event: 'reconnect_unclear', held: connected, after: afterReset ? 'city_reset' : 'pause', note: 'stopping; the final disconnect tries again if the hand-back was not confirmed' }); break; }
        if (stopping) break;
        if (afterReset && !city5xx(lastConnectErr ?? {})) { log({ event: 'note', note: 'the reconnect after the City reset was refused without a 5xx: not retried' }); lose(lastConnectErr ?? { error: 'reconnect refused' }); break; }
        const what = afterReset ? 'the City reset' : 'a pause';
        log({ event: 'wait', why: `not connected (the reconnect after ${what} failed): trying again next tick` }); status({ doing: `waiting: the reconnect after ${what} failed; trying again each tick` }); if (!last) await nap(cfg.tickSeconds * 1000); continue;
      }
      if (afterReset) { lastResetAt = Date.now(); log({ event: 'reconnect', because: 'city_reset', ok: true, retried: true }); }
      reconnectDue = false;
    }
    // the schedule: which block is it now? (a block change takes effect when the agent is next free: one action is never cut short)
    const step = scheduleStep(sched?.pos ?? null, cfg.schedule, Date.now());
    for (const e of step.events) log(e);
    sched = step.block ? step : null;
    if (sched && !topNoted && (cfg.jobs.length > 0 || cfg.mode !== 'gather')) { topNoted = true; log({ event: 'note', note: 'a schedule is set, so "mode" and "jobs" at the top of the config are not used while it is' }); }
    const ecfg = sched ? { ...cfg, mode: sched.block.mode, jobs: sched.block.jobs, scheduled: true, blockName: sched.block.name !== undefined ? `block "${sched.block.name}"` : `block ${sched.index + 1}` } : cfg;
    // 2. read
    const s = { notes: [] };
    for (const what of ['context', 'needs', 'inventory', 'merchants']) {
      s[what] = await read(what, ...(what === 'merchants' ? [] : who));
      if (s[what].error) {
        log({ event: 'read_failed', read: what, error: s[what].error, ...(opt.dryRun && leaseLost(s[what]) ? { hint: 'the City skills we checked (2026-11-27 to 2026-12-04) read an agent by id with no control and no token; yours asked for control, so its rules changed: reread its SKILL.md' } : {}) });
        if (isRateLimited(s[what])) { s.rateLimited = true; log({ event: 'rate_limited', read: what, waitSeconds: Math.max(RATE_LIMIT_WAIT_MS, cfg.tickSeconds * 1000) / 1000 }); }
        else if (opt.dryRun && what !== 'merchants' && readNeedsControl(s[what])) cannotRead = cannotReadLine('dry run', what, agentId, s[what]);
        s.failed = true; break;
      }
    }
    if (!s.failed && ecfg.mode === 'gather' && (!s.context.agent?.isPerformingJob || ecfg.scheduled)) {
      s.progression = await read('progression', ...who);
      if (s.progression.error) { log({ event: 'read_failed', read: 'progression', error: s.progression.error }); s.failed = true; if (opt.dryRun && readNeedsControl(s.progression)) cannotRead = cannotReadLine('dry run', 'progression', agentId, s.progression); }
    }
    if (cannotRead) { exitCode = 1; stopping = 'dry_run_cannot_read'; break; }
    if (s.failed) { status({ doing: `waiting: a City read failed${s.rateLimited ? ' (rate limited)' : ''}; trying again next tick` }); if (!last) await nap(s.rateLimited ? Math.max(RATE_LIMIT_WAIT_MS, cfg.tickSeconds * 1000) : cfg.tickSeconds * 1000); continue; }
    if (!skillLogged) { skillLogged = true; const sv = skillVersionLine(s.context); if (sv) log(sv); if (sv?.updateAvailable) console.error(updateSkillLines(sv, s.context.latestSkillVersion?.bundleUrl, path.dirname(path.dirname(helper)))); }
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
    let d = decide(s, ecfg);
    {   // what status.json shows: food and bag, from this tick's reads
      const fids = foodIds(ecfg, s.merchants.merchants || []), load = s.inventory.load || {};
      const fh = fids.filter((id) => (inv[id] || 0) > 0).map((id) => `${id} ${inv[id]}`).join(', ');
      const top = Object.entries(inv).filter(([id, n]) => id !== 'crystal' && n > 0).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([id, n]) => `${id} ${n}`).join(', ');
      lastSeen = { food: { count: count(inv, fids), items: fh || null, hunger: s.needs.hunger?.state || 'normal' }, bag: { load: load.state || 'unknown', workSpeedPercent: Number.isFinite(load.workSpeedPercent) ? load.workSpeedPercent : null, top: top || null, crystal: inv.crystal ?? 0 } };
    }
    const notes = JSON.stringify(s.notes);
    if (notes !== lastNotes) for (const n of s.notes) log({ event: 'note', note: n });   // a note is logged when it changes, not every tick
    lastNotes = notes;
    const key = d.act?.join(' ');
    if (key && held?.key === key) d = { wait: held.why };
    if (d.wait) { log({ event: 'wait', why: d.wait }); tally.last = `${opt.dryRun ? 'would wait' : 'waited'}: ${plainText(d.wait, 100)}`; }
    else if (opt.dryRun) { log({ event: 'would', act: d.act, why: d.why }); tally.last = `would ${plainText(d.act.join(' '), 80)}`; }
    else {
      if (!ACTIONS.has(d.act[0])) throw new Error(`refusing unknown action ${d.act[0]}`);
      // names and ids come from the City's feed and go to the helper as plain arguments: refuse anything that could be read as an option or holds control characters
      const badArg = d.act.slice(1).find((a) => /^-/.test(String(a)) || /[\u0000-\u001f\u007f]/.test(String(a)) || String(a).length > 120);
      if (badArg !== undefined) { log({ event: 'note', note: `refused to send ${d.act[0]}: an argument from the City's feed is not a plain name or id (${JSON.stringify(String(badArg).slice(0, 40))})` }); status({ doing: `waiting: refused to send ${d.act[0]} (an argument from the City is not a plain id)` }); tally.last = `refused to send ${d.act[0]} (an argument from the City is not a plain id)`; if (!last) await nap(cfg.tickSeconds * 1000); continue; }
      if (!stopping && Date.now() >= endAt) { stopping = 'time'; log({ event: 'time_limit', hours: cfg.maxRunHours }); }
      if (stopping) { log({ event: 'wait', why: `not sending ${d.act[0]}: ${stopping === 'time' ? 'the run limit' : 'a stop'} came up while reading` }); break; }
      if (readPause(dir)?.expired === false) { log({ event: 'wait', why: `not sending ${d.act[0]}: a pause arrived while reading` }); status({ doing: 'waiting: a pause arrived; handing back next tick' }); tally.last = `did not send ${d.act[0]}: a pause arrived`; continue; }
      const r = await call(...d.act);
      const o = r.outcome || {};
      const result = r.error ? 'error' : o.status || 'unknown';
      tally.sent++; tally.last = `sent ${plainText(d.act.join(' '), 80)} (${r.error ? `error: ${plainText(r.error, 80)}` : plainText(result, 30)})`;
      log(r.error
        ? { event: 'act', act: d.act, why: d.why, result, error: r.error }
        : { event: 'act', act: d.act, why: d.why, submitted: r.submitted === true, result, ...(o.reason ? { reason: o.reason } : {}) });
      if (result === 'pending' || result === 'unknown') held = { key, ticks: HOLD_PENDING_TICKS, why: `last "${key}" is still ${result}; not sending it again until something changes` };
      if (result === 'confirmed') { fails.delete(key); lastConfirmed = { act: key, at: new Date().toISOString() }; }
      lastTry = { act: key, result, ...(o.reason || r.error ? { reason: String(o.reason || r.error).slice(0, 120) } : {}), at: new Date().toISOString() };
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
    status({ doing: d.wait ? `waiting: ${d.wait}` : opt.dryRun ? `would ${key}: ${d.why}` : d.why });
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
  if (stopping === 'control') console.error(`Stopped: something else has this agent, so the driver did not reconnect. See ${logFile}.${tookBack ? ' It had taken the agent back after a City reset earlier in this run. Restart it yourself once you know who has the agent.' : ''}`);
  if (stopping === 'city_down') console.error(`Stopped: the City reset every lease and would not take a reconnect for ${Math.round(resetRetryMs / 60_000)} minutes. Start the driver again when the City is back. See ${logFile}.`);
  if (stopping === 'unclear') console.error(`Stopped: the City's answer to a reconnect could not be read, so the driver stopped rather than guess who has the agent. See ${logFile}.`);
  if (cannotRead) console.error(cannotRead);
  if (opt.dryRun || opt.ticks === 1) {      // one line on the console, so a run that sent nothing doesn't look like nothing happened (Windows user, 12-07)
    const reads = `${tally.readsOk} read${tally.readsOk === 1 ? '' : 's'} ok${tally.readsFailed ? `, ${tally.lastFail}` : ''}`;
    const end = opt.dryRun ? '' : connected ? ', control NOT handed back' : stopping === 'control' ? ', another controller has the agent' : ', nothing held now';
    console.log(`${opt.dryRun ? 'dry run' : 'once'}: ${reads}, ${tally.last ?? (cannotRead ? 'stopped before deciding' : 'nothing decided')}, ${opt.dryRun ? 0 : tally.sent} sent${end}. See ${logFile}`);
  }
  log({ event: 'stop', ...(typeof stopping === 'string' ? { why: stopping } : {}) });
  status({ state: 'stopped', why: { time: 'the run limit', signal: 'stopped by a signal (Ctrl-C or the system)', control: 'something else took the agent', city_down: 'the City stayed down after a reset', skill: "the City's skill updated itself", unclear: 'a reconnect it could not read' }[stopping] ?? (exitCode ? 'an error: see log.jsonl' : stopping ? String(stopping) : 'the run ended'), held: opt.dryRun ? false : connected, doing: null });
  return exitCode || (stopping === 'skill' ? 3 : stopping === 'control' || stopping === 'unclear' || stopping === 'city_down' ? 1 : 0);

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

// started directly, by any path: a symlinked folder (macOS /var is /private/var) must not make it exit 0 doing nothing (held-out writer, 12-04)
let startedDirectly = false;
try { startedDirectly = !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { /* not a file */ }
if (startedDirectly) {
  run().then((code) => { process.exitCode = code; }, (e) => { console.error(e.stack || e.message); process.exitCode = 1; });
}
