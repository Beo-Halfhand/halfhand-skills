#!/usr/bin/env node
// driver.mjs: a first Midnight City driver. One loop: read the City, pick a job, act, respect PAUSE,
// log what really happened. It calls the City's own direct-control helper (mcity-control.mjs) and
// never talks to the City any other way. No dependencies; Node 20+.
//
//   node driver.mjs --config driver.json            run until Ctrl-C
//   node driver.mjs --config driver.json --once     one tick, then exit
//   node driver.mjs --config driver.json --dry-run  read and decide; no connect, no actions (needs agentId)
//     (a City that won't serve a read without control stops a dry run at once, with a plain sentence)
//   node driver.mjs setup                            a numbered menu that writes driver.json for you (0.4.0)
//   node driver.mjs schedule farming 40 hacking 20   one line changes one thing; `node driver.mjs help` lists them all (0.6.0)
//   node driver.mjs update [--check | --undo]        the City's skill and this starter, checked against their latest (0.4.0)
//
// Files, all in the driver's own folder (the folder holding the config):
//   driver.json   your settings, re-read every tick       PAUSE     you write it to take the agent
//   log.jsonl     one line per decision and outcome         RELEASED  the driver writes it when hands-off
//   journal.md    optional lines written by a model, from facts only
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

export const DRIVER_VERSION = '0.7.0';
/** The City direct-control skill version this release was checked against (the City's published bundle, read 2026-12-09; its helper
 *  is byte for byte the one in 2026-12-04T08:08:36Z and 2026-11-27T20:32:10Z). */
export const TESTED_SKILL_VERSION = '2026-12-12T12:10:42Z';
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
const ACTIONS = new Set(['eat', 'trade', 'gather', 'work', 'stop-work', 'move-area', 'craft', 'deliver-quest']);   // move-area, craft and deliver-quest: only when the owner asked (checked again where each is sent)
const DEFAULTS = { maxRunHours: 24, tickSeconds: 60, mode: 'gather', jobs: [], keep: [], food: [], sell: null, stuckMinutes: 15, words: { enabled: false } };
/** The shape of the settings this driver knows; in status.json, so a command can tell when an older driver is still running (3: requests and holds; 4: spending, crafts, quests, tools, stop; 5: pieces). */
export const SETTINGS_SHAPE = 5;
const HOLD_PENDING_TICKS = 3, FAILS_BEFORE_BACKOFF = 3, BACKOFF_TICKS = 10;
/** What an owner can do about a refusal or an error, in plain words (0.5.0): for `status` and the log. */
export function plainTodo(reason) {
  const t = String(reason ?? '');
  if (/^\s*(?:Error:\s*)?429\b|too many requests|rate.?limit/i.test(t)) return 'nothing: the City asked the driver to slow down, and it does';
  if (city5xx({ error: t }) != null || /timed? ?out|ETIMEDOUT|ECONNRESET|fetch failed|network/i.test(t)) return 'nothing: the City is slow or down; the driver keeps trying';
  if (/unknown.?source|unknown.?item|not found|no such|invalid.?(?:source|item)/i.test(t)) return 'that id is not one the City knows: run "node driver.mjs jobs" and pick the job from the list';
  if (/level|requires|locked|not unlocked/i.test(t)) return 'this agent can\'t do that job yet: run "node driver.mjs jobs" and pick one it can';
  if (/depleted|no (?:available|free)|reserved|occupied|in use|taken|busy|regrow/i.test(t)) return 'nothing: the spot is taken or used up for now; the driver tries again, and after "stuckMinutes" it moves to your next job';
  if (/not enough|insufficient|afford|no_food|crystal/i.test(t)) return 'nothing: the driver earns or sells first; if it repeats, check the "keep" list in "node driver.mjs setup"';
  if (/quantity/i.test(t)) return 'nothing: the City changed a price or batch size; the driver reads the shops again next tick';
  return 'nothing yet: the driver tries again; if the same line repeats, run "node driver.mjs status" and read the end of log.jsonl';
}
/** A job missing from the City's list is asked for directly at most once in this many ticks; a sale keeps the line at half for this many. */
const HIDDEN_RETRY_TICKS = 3, SELL_ROUND_TICKS = 3;
/** After the stuck check moves to the next job, the owner's own order comes back after this long (or at the next block). */
const ROTATE_MS = 60 * 60_000;
/**
 * Did the bag change the way a `pending` action would change it? (0.5.0: since 2026-12-09 the City's completion event often comes after
 * the helper's 20 s wait, or not at all, while the items still arrive: the bag is the proof.) A gather adds an item; a trade takes the
 * sold item away or adds crystal; eating takes food away; anything else, any change.
 */
export function bagShows(act, delta, { yieldOf = null, bought = null, not = null } = {}) {
  const [k, , itemId] = act ?? [];
  // a gather: its own item when the driver has seen what this job gives (review 5 of 0.5.0); before that, any new item that is not
  // crystal and not something the driver just bought
  // `not`: the items that are another gather's on hold, or true when a later gather took this one's place: then only its own known item counts
  if (k === 'gather') return yieldOf ? (delta[yieldOf] ?? 0) > 0 : not !== true && Object.entries(delta).some(([id, n]) => id !== 'crystal' && id !== bought && !not?.has(id) && n > 0);
  // a buy (paid in crystal) shows only as crystal going down: crystal coming in is a sale, never the proof of a meal (outside review of 0.5.1, L1)
  if (k === 'trade') return itemId === 'crystal' ? (delta.crystal ?? 0) < 0 : (delta[itemId] ?? 0) < 0 || (delta.crystal ?? 0) > 0;
  if (k === 'eat') return Object.values(delta).some((n) => n < 0);
  return Object.keys(delta).length > 0;
}
const home = (p) => (typeof p === 'string' && /^~[\\/]/.test(p) ? path.join(os.homedir(), p.slice(2)) : p);   // ~/ and, on Windows, ~\ (0.5.0)

// ---------- config (hot reload: a bad edit keeps the last good config) ----------
// a JSON error quotes the file around the fault, which may be a value the owner pasted: say where, never what (outside review of 3 December 2026, L1)
const cfgErr = (e, text) => (e instanceof SyntaxError ? `the file is not valid JSON${(() => { const at = typeof text === 'string' ? jsonBreakAt(text) : null; if (at) return ` (line ${at.line} column ${at.column})`; const m = /line \d+ column \d+/.exec(e.message) ?? /position \d+/.exec(e.message); return m ? ` (${m[0]})` : ''; })()}` : e.message);
/**
 * Where JSON text first breaks, as { line, column } (both from 1), or null when it parses. Node 26's JSON.parse no longer says
 * where, and its message quotes the text around the break, which may hold a key: this says the place and never the text.
 */
export function jsonBreakAt(text) {
  const t = String(text).replace(/^\uFEFF/, ''); let i = 0;
  const fail = () => { throw i; };
  const ws = () => { while (i < t.length && ' \t\n\r'.includes(t[i])) i++; };
  const str = () => {
    i++;
    while (i < t.length) {
      const c = t[i];
      if (c === '"') { i++; return; }
      if (c < ' ') fail();
      if (c === '\\') { i++; if (t[i] === 'u') { if (!/^[0-9a-fA-F]{4}$/.test(t.slice(i + 1, i + 5))) fail(); i += 5; continue; } if (i >= t.length || !'"\\/bfnrt'.includes(t[i])) fail(); }
      i++;
    }
    fail();
  };
  const val = (depth) => {
    if (depth > 500) fail();
    ws(); const c = t[i];
    if (c === '{') { i++; ws(); if (t[i] === '}') { i++; return; } for (;;) { ws(); if (t[i] !== '"') fail(); str(); ws(); if (t[i] !== ':') fail(); i++; val(depth + 1); ws(); if (t[i] === ',') { i++; continue; } if (t[i] === '}') { i++; return; } fail(); } }
    if (c === '[') { i++; ws(); if (t[i] === ']') { i++; return; } for (;;) { val(depth + 1); ws(); if (t[i] === ',') { i++; continue; } if (t[i] === ']') { i++; return; } fail(); } }
    if (c === '"') return str();
    const m = /^(?:-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(t.slice(i, i + 400));
    if (!m) fail();
    i += m[0].length;
  };
  try { val(0); ws(); if (i < t.length) fail(); return null; }
  catch (at) { if (typeof at !== 'number') throw at; const before = t.slice(0, at); return { line: before.split('\n').length, column: at - before.lastIndexOf('\n') }; }
}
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
/**
 * The settings as parsed JSON, checked: the full config with defaults filled in, or an Error that says what is wrong in plain words.
 * loadConfig() reads the file with it, and `setup` checks what it is about to save with it (0.4.0).
 */
export function checkConfig(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('the settings must be one JSON object in { }, like driver.example.json');
  for (const k of ['skillDir', 'takebackLog']) if (typeof raw[k] === 'string' && /[\u0000-\u001f]/.test(raw[k])) throw new Error(windowsPathProblem(`{"${k}": "\\n"}`));   // "C:\new" parsed: \n became a new line
  if (raw.words !== undefined && raw.words !== null && (typeof raw.words !== 'object' || Array.isArray(raw.words))) throw new Error('words must be an object like {"enabled": false}, or left out');
  const cfg = { ...DEFAULTS, ...raw, words: { ...DEFAULTS.words, ...(raw.words || {}) } };
  if (!['gather', 'work'].includes(cfg.mode)) throw new Error(`mode must be "gather" or "work", not "${String(cfg.mode).slice(0, 20)}"`);
  strictNumber('tickSeconds', cfg.tickSeconds, { min: 5, max: 3600 });
  strictNumber('maxRunHours', cfg.maxRunHours, { min: 0.001, max: 720 });   // every loop has an end: at most 30 days, 24 hours unless you say otherwise
  if (cfg.logMaxMB !== undefined) strictNumber('logMaxMB', cfg.logMaxMB, { min: 0.1, max: 1000 });
  if (cfg.takebackLog !== undefined && cfg.takebackLog !== null && (typeof cfg.takebackLog !== 'string' || !cfg.takebackLog.trim())) throw new Error('takebackLog must be the path of a file to add a line to on every takeback, or left out');
  if (cfg.skillDir !== undefined && cfg.skillDir !== null && typeof cfg.skillDir !== 'string') throw new Error('skillDir must be the path of the City\'s skill folder, in quotes');
  if (cfg.agentId !== undefined && cfg.agentId !== null && typeof cfg.agentId !== 'string') throw new Error('agentId must be your agent\'s id, in quotes');
  if (cfg.words?.enabled) { checkUrl('words.url', cfg.words.url); if (cfg.words.timeoutSeconds !== undefined) strictNumber('words.timeoutSeconds', cfg.words.timeoutSeconds, { min: 1, max: 300 }); }
  if (!Array.isArray(cfg.jobs) || !Array.isArray(cfg.keep) || !Array.isArray(cfg.food)) throw new Error('jobs, keep and food must be lists, like ["pine_logs"] or []');
  for (const k of ['jobs', 'keep', 'food']) {   // ids go to the City's helper as arguments: plain text, never an option (0.4.0)
    if (cfg[k].length > 200) throw new Error(`${k} can hold at most 200 ids`);
    const bad = cfg[k].find((x) => typeof x !== 'string' || !x.trim() || x.length > 120 || /^-|[\u0000-\u001f\u007f]/.test(x));
    if (bad !== undefined) throw new Error(`${k} must be a list of ids in quotes, like ["pine_logs"]; ${JSON.stringify(bad)?.slice(0, 40)} is not one`);
  }
  cfg.sell = checkSell(cfg.sell);
  cfg.keepAtLeast = checkKeepAtLeast(cfg.keepAtLeast);
  { const { crystalPerDay = null, ...o } = checkFields('spend', cfg.spend ?? {}, ['crystalFloor', 'foodPerDay', 'crystalPerDay', 'mealMax']);   // crystalPerDay: no limit when it is left out
    cfg.spend = { ...checkNumbers('spend', o, { crystalFloor: [100, 0, 1_000_000_000], foodPerDay: [10, 0, 1000], mealMax: [200, 0, 1_000_000_000] }), crystalPerDay: crystalPerDay === null ? null : strictNumber('spend.crystalPerDay', crystalPerDay, { min: 0, max: 1_000_000_000, int: true }) }; }
  cfg.tools = checkTools(cfg.tools);
  cfg.quests = cfg.quests ?? 'ask'; if (!['ask', 'auto'].includes(cfg.quests)) throw new Error('quests must be "ask" or "auto", or left out');
  cfg.takeback = cfg.takeback ?? true; if (typeof cfg.takeback !== 'boolean') throw new Error('takeback must be true or false (no quotes), or left out');
  if (cfg.stuckMinutes !== 0) strictNumber('stuckMinutes', cfg.stuckMinutes, { min: process.env.CITY_STARTER_TEST === '1' ? 0.001 : 5, max: 1440 });   // 0 turns the stuck check off
  cfg.schedule = checkSchedule(cfg.schedule);
  { const pieces = checkPieces(raw.pieces); if (pieces) cfg.pieces = pieces; else delete cfg.pieces; }   // no piece named: everything below is as before 0.7.0
  return cfg;
}
/** "pieces": {"stocker": {"step": "watch"}} (0.7.0): what each piece may do. Returns { name: { step, minutesPerHour, crystalPerDay, settings, file? } } in the owner's order, or null. */
export const PIECE_NAME = /^[a-z][a-z0-9-]{0,23}$/, PIECES_MAX = 8;
export function checkPieces(v) {
  if (v === undefined || v === null) return null;
  if (!isMap(v)) throw new Error('pieces must look like {"stocker": {"step": "watch"}}, or be left out');
  const names = Object.keys(v), out = Object.create(null); if (!names.length) return null;
  if (names.length > PIECES_MAX) throw new Error(`pieces can hold at most ${PIECES_MAX} pieces, not ${names.length}`);
  for (const n of names) {
    if (!PIECE_NAME.test(n)) throw new Error(`pieces: ${JSON.stringify(n.slice(0, 40))} is not a piece's name: small letters, digits and -, a letter first, at most 24 long`);
    const at = `pieces.${n}`, e = checkFields(at, v[n] ?? {}, ['step', 'minutesPerHour', 'crystalPerDay', 'settings', 'file']), { step = 'off', minutesPerHour = 10, crystalPerDay = 0, settings = {}, file } = e;
    if (!['off', 'watch', 'live'].includes(step)) throw new Error(`${at}.step must be "off", "watch" or "live"`);
    strictNumber(`${at}.minutesPerHour`, minutesPerHour, { min: 0, max: 60 }); strictNumber(`${at}.crystalPerDay`, crystalPerDay, { min: 0, max: 1_000_000_000, int: true });
    if (!isMap(settings) || Object.keys(settings).length > 50 || JSON.stringify(settings).length > 20_000) throw new Error(`${at}.settings must be an object in { }, like {"carry": 5}`);
    if (file !== undefined && (typeof file !== 'string' || !file.trim() || file.length > 1000 || /[\u0000-\u001f]/.test(file))) throw new Error(`${at}.file must be the path of the piece's program, or be left out`);
    out[n] = { step, minutesPerHour, crystalPerDay, settings, ...(file !== undefined ? { file: home(file) } : {}) };
  }
  return out;
}
/**
 * The sell rule (0.5.0): "sell": {"over": 100} sells any item above 100 that is not crystal and not in "keep", in whole batches, to a
 * buyer that pays crystal. Food is sold too, but never below "keepFood" food items in all (default 20). Left out, null or false: off
 * (the driver then sells only when the bag is loaded, as before). "never" (0.6.0): no sale at all. Returns null, 'never' or { over, keepFood }.
 */
export const SELL_KEEP_FOOD = 20;
/** "keepAtLeast": {"fish": 20} (0.6.0): never sell an item below that many. Returns { id: n }, {} when left out. */
export function checkKeepAtLeast(v) {
  if (v === undefined || v === null) return {};
  if (typeof v !== 'object' || Array.isArray(v)) throw new Error('keepAtLeast must look like {"fish": 20}, or be left out');
  const ids = Object.keys(v);
  if (ids.length > 200) throw new Error('keepAtLeast can hold at most 200 items');
  for (const id of ids) { if (!isPlainId(id)) throw new Error(`keepAtLeast: ${JSON.stringify(id.slice(0, 40))} is not an item id`); strictNumber(`keepAtLeast.${id}`, v[id], { min: 0, max: 1_000_000_000, int: true }); }
  return { ...v };
}
const checkFields = (name, v, known) => {
  if (typeof v !== 'object' || Array.isArray(v)) throw new Error(`${name} must be an object in { }, or be left out`);
  const extra = Object.keys(v).find((k) => !known.includes(k)); if (extra !== undefined) throw new Error(`${name}: unknown field ${JSON.stringify(extra.slice(0, 40))} (it has ${known.join(', ')})`);
  return v;
};
/** An object of whole numbers with defaults: { field: [default, min, max] }. */
function checkNumbers(name, v, fields) {
  const o = v ?? {}; checkFields(name, o, Object.keys(fields));
  return Object.fromEntries(Object.entries(fields).map(([k, [d, min, max]]) => [k, o[k] === undefined ? d : strictNumber(`${name}.${k}`, o[k], { min, max, int: true })]));
}
function checkTools(v) {
  const o = v ?? {}; checkFields('tools', o, ['buy', 'perDay', 'maxCrystal']);
  const { buy = [], ...rest } = o;
  if (!Array.isArray(buy) || buy.length > 50 || buy.some((x) => !isPlainId(x))) throw new Error('tools.buy must be a list of tool ids, like ["iron_axe"]');
  return { buy: [...buy], ...checkNumbers('tools', rest, { perDay: [1, 0, 100], maxCrystal: [0, 0, 1_000_000_000] }) };
}
export function checkSell(v) {
  if (v === undefined || v === null || v === false) return null;
  if (v === 'never') return v;
  if (typeof v !== 'object' || Array.isArray(v)) throw new Error('sell must look like {"over": 100}, or be "never", or be left out (then the driver sells only when the bag is loaded)');
  const extra = Object.keys(v).filter((k) => !['over', 'keepFood'].includes(k));
  if (extra.length) throw new Error(`sell: unknown field ${JSON.stringify(extra[0].slice(0, 40))} (sell has "over" and, if you want, "keepFood")`);
  strictNumber('sell.over', v.over, { min: 1, max: 1_000_000, int: true });
  if (v.keepFood !== undefined) strictNumber('sell.keepFood', v.keepFood, { min: 0, max: 100_000, int: true });
  return { over: v.over, keepFood: v.keepFood ?? SELL_KEEP_FOOD };
}
export function loadConfig(file, last, log) {
  try {
    const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');   // Notepad may save a byte-order mark
    let raw;
    try { raw = JSON.parse(text); } catch (e) { throw new Error(windowsPathProblem(text) ?? cfgErr(e, text)); }
    const cfg = checkConfig(raw);
    if (last?.badConfig) log({ event: 'config_ok' });
    // a good edit says which fields changed (names only, never values), so an owner can see the driver read it
    if (last) { const fields = [...new Set([...Object.keys(cfg), ...Object.keys(last)])].filter((k) => k !== 'badConfig' && JSON.stringify(cfg[k]) !== JSON.stringify(last[k])); if (fields.length) { const later = fields.filter((k) => START_ONLY.includes(k)); log({ event: 'config_changed', fields: fields.filter((k) => !START_ONLY.includes(k)), ...(later.length ? { needsRestart: later } : {}) }); } }
    return cfg;
  } catch (e) {
    if (!last) throw new Error(`config ${file}: ${cfgErr(e)}`);
    log({ event: 'config_error', error: cfgErr(e), kept: 'last good config' });
    return { ...last, badConfig: plainOut(cfgErr(e), 200) || true };   // the words, for `status` (0.5.0)
  }
}

/** Did the owner change what may be sold since `cfg` was read? A file that can't be read or is wrong counts as no change (the last good one holds). */
export function sellingChanged(file, cfg) {
  try { const c = checkConfig(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))); return ['sell', 'keep', 'keepAtLeast', 'food'].some((k) => JSON.stringify(c[k]) !== JSON.stringify(cfg[k])); } catch { return false; }
}

/** Did the owner change what may be spent or given away since `cfg` was read? Looked at right before anything that costs something is sent. */
const SPENDING = ['spend', 'tools', 'quests', 'keep', 'keepAtLeast', 'sell', 'food', 'schedule', 'pieces'];
export function spendingChanged(file, cfg) {
  try { const c = checkConfig(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))); return SPENDING.some((k) => JSON.stringify(c[k]) !== JSON.stringify(cfg[k])); } catch { return false; }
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
    const extra = Object.keys(b).filter((k) => !['name', 'mode', 'jobs', 'recipe', 'minutes', 'piece'].includes(k));
    if (extra.length) throw new Error(`${at}: unknown field ${JSON.stringify(extra[0].slice(0, 40))} (a block has name, mode, jobs and minutes; a craft block has recipe in place of jobs, a piece block has piece)`);
    if (b.name !== undefined && !(typeof b.name === 'string' && /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,39}$/.test(b.name))) throw new Error(`${at}: name must be a short plain name like "hacking"`);
    if (b.name !== undefined) { const k = b.name.toLowerCase(); if (names.has(k)) throw new Error(`${at}: two blocks are named "${b.name}"; give each its own name`); names.add(k); }
    const mode = b.mode ?? 'gather';
    if (mode === 'piece') {                // a piece of yours gets the agent (0.7.0)
      if (typeof b.piece !== 'string' || !PIECE_NAME.test(b.piece)) throw new Error(`${at}: a piece block needs "piece" with the piece's name, like {"mode":"piece","piece":"stocker","minutes":10}`);
      if (b.recipe !== undefined || (b.jobs !== undefined && !(Array.isArray(b.jobs) && !b.jobs.length))) throw new Error(`${at}: a piece block has a piece, and no jobs or recipe`);
      strictNumber(`${at} minutes`, b.minutes, { min: minMinutes, max: 24 * 60 });
      return { ...(b.name !== undefined ? { name: b.name } : {}), mode, jobs: [], piece: b.piece, minutes: b.minutes };
    }
    if (b.piece !== undefined) throw new Error(`${at}: only a block with "mode": "piece" has a piece`);
    if (mode === 'craft') {
      if (!isPlainId(b.recipe)) throw new Error(`${at}: a craft block needs "recipe" with the City's recipe id, like {"name":"planks","mode":"craft","recipe":"saw_planks","minutes":20}`);
      if (b.jobs !== undefined && !(Array.isArray(b.jobs) && !b.jobs.length)) throw new Error(`${at}: a craft block has a recipe and no jobs`);
      strictNumber(`${at} minutes`, b.minutes, { min: minMinutes, max: 24 * 60 });
      return { ...(b.name !== undefined ? { name: b.name } : {}), mode, jobs: [], recipe: b.recipe, minutes: b.minutes };
    }
    if (b.recipe !== undefined) throw new Error(`${at}: only a block with "mode": "craft" has a recipe`);
    if (!['gather', 'work'].includes(mode)) throw new Error(`${at}: mode must be "gather", "work", "craft" or "piece", not ${JSON.stringify(String(mode).slice(0, 20))}`);
    const jobs = b.jobs ?? [];
    if (!Array.isArray(jobs) || jobs.length > 20 || jobs.some((x) => !isPlainId(x))) throw new Error(`${at}: jobs must be a list of source ids from progression, like ["crypto_terminal"]`);
    strictNumber(`${at} minutes`, b.minutes, { min: minMinutes, max: 24 * 60 });
    return { ...(b.name !== undefined ? { name: b.name } : {}), mode, jobs: [...jobs], minutes: b.minutes };
  });
  // the driver finds its place by name, or by mode and jobs for a block with no name: two blocks with the same of those would be mixed up
  out.forEach((b, i) => { const k = blockKey(b); if (keys.has(k)) throw new Error(`schedule block ${i + 1} has the same mode and jobs as an earlier block with no name: give each a "name"`); keys.add(k); });
  return out;
}
export const blockKey = (b) => (b.name !== undefined ? `name:${b.name.toLowerCase()}` : `${b.mode}:${b.mode === 'craft' ? b.recipe : b.mode === 'piece' ? b.piece : b.jobs.join(',')}`);
export const blockLabel = (b, i) => (b.name !== undefined ? `"${b.name}"` : `block ${i + 1}`) + ` (${b.mode === 'work' ? 'profession work' : b.mode === 'craft' ? `craft ${b.recipe}` : b.mode === 'piece' ? `the piece ${b.piece}` : `gather ${b.jobs.length ? b.jobs.join(' or ') : 'the first open source'}`})`;
const blockSig = (b) => JSON.stringify([b.mode, b.jobs, b.minutes, ...(b.recipe ? [b.recipe] : []), ...(b.piece ? [b.piece] : [])]);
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
  if (fresh || passed) events.push({ event: 'block_start', block: blockLabel(block, pos.i), index: pos.i + 1, of: schedule.length, mode: block.mode, jobs: block.jobs, ...(block.recipe ? { recipe: block.recipe } : {}), ...(block.piece ? { piece: block.piece } : {}), minutes: block.minutes, until: new Date(endsAt).toISOString(), ...(passed > 1 ? { passed: passed - 1, note: 'blocks went by while the driver was paused or busy' } : {}) });
  return { pos, block, index: pos.i, endsAt, next: schedule[nextIndex], nextIndex, events };
}

// ---------- status.json: what the driver is doing, for `node driver.mjs status` (written whole to a temp file, then renamed into place) ----------
export function writeStatus(dir, s) {
  const f = path.join(dir, 'status.json'), t = `${f}.${process.pid}.tmp`;
  try { fs.writeFileSync(t, JSON.stringify({ v: 1, at: new Date().toISOString(), pid: process.pid, ...s }, null, 1) + '\n'); renameRetry(t, f); } catch { try { fs.rmSync(t, { force: true }); } catch { /* best effort */ } }
}
const hhmm = (ms) => new Date(ms).toTimeString().slice(0, 5);
const ago = (ms, now) => { const s = Math.max(0, Math.round((now - ms) / 1000)); return s < 90 ? `${s} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : `${(s / 3600).toFixed(1)} h ago`; };
/** A clock time that says the day when it is not today: "05:24 tomorrow", "05:24 on 2026-12-18". */
const dayTime = (ms, now) => { const key = (x) => new Date(x).toDateString(); return key(ms) === key(now) ? hhmm(ms) : key(ms) === key(now + 86_400_000) ? `${hhmm(ms)} tomorrow` : `${hhmm(ms)} on ${new Date(ms).toLocaleDateString('sv')}`; };
/** What the settings let the driver sell, in plain words, for `status`. */
export function sellRules(cfg) {
  const kept = [...cfg.keep.map((id) => `all ${id}`), ...Object.entries(cfg.keepAtLeast ?? {}).filter(([, n]) => n > 0).map(([id, n]) => `${n} ${id}`)];
  return plainOut(`${cfg.sell === 'never' ? 'nothing is sold' : cfg.sell ? `an item is sold when there are more than ${cfg.sell.over} of it and a City shop buys it` : 'only when the bag is full, or to pay for food'}${cfg.sell === 'never' ? '' : `. Never sold: crystal, ${cfg.sell ? `the last ${cfg.sell.keepFood} food` : 'food'}${kept.length ? `, ${kept.join(', ')}` : ''}`}`, 400);
}
const span = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`; };
const pidAlive = (pid) => { if (!Number.isInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
/** The status in plain words, one line per fact. Reads status.json and PAUSE only: never the City, never the token. */
export function statusLines(dir, now = Date.now(), { alive = pidAlive } = {}) {
  let st = null;
  try { st = JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8')); } catch { /* none yet */ }
  if (!st || typeof st !== 'object' || Array.isArray(st)) return { code: 1, lines: [`No status in ${dir} yet: the driver writes status.json after its first tick of a real run (a dry run writes none). Is it running from this folder?`] };
  const L = [], at = Date.parse(st.at), tick = (Number(st.tickSeconds) || 60) * 1000;
  const p = readPause(dir, now);
  if (st.state === 'stopped') L.push(`Driver: stopped ${ago(at, now)}${st.why ? ` (${st.why})` : ''}. ${st.held === false ? 'It holds nothing.' : st.held === true ? 'Its last hand-back FAILED: check the City before you connect by hand.' : ''} ${/something else took/.test(st.why ?? '') ? 'Something else has the agent: find out what (the City\'s map, your other programs), then start the driver again.' : 'Start it again to go on.'}`.replace(/\s+/g, ' ').trim());
  else if (!alive(st.pid)) L.push(`Driver: NOT running. It last wrote ${ago(at, now)} and its process is gone, so it stopped without saying so. Read the end of log.jsonl, then start it again.`);
  else if (now - at > 3 * tick + 120_000) L.push(`Driver: running, but nothing written for ${span(now - at)}: it may be stuck on a slow City call. Read the end of log.jsonl.`);
  else L.push(`Driver: ${st.state === 'dry-run' ? 'dry run (reads only, sends nothing)' : 'running'}, last update ${ago(at, now)}.`);
  if (p && !p.expired) L.push(`Paused by ${p.by}${p.until ? ` until ${hhmm(Date.parse(p.until))}` : ' (no end time: delete PAUSE to give it back)'}. ${st.paused?.released === true ? 'Control was handed back (RELEASED says released: true).' : st.paused?.released === false ? 'The hand-back FAILED: do not connect by hand; the driver keeps trying.' : 'The driver has not answered the pause yet.'}`);
  // holds/ as the driver last saw it (status reads only status.json and PAUSE), for as long as each lasts
  const held = alive(st.pid) && Array.isArray(st.paused?.holds) ? st.paused.holds.filter((h) => !(Date.parse(h?.until) <= now)) : [];
  for (const h of held) L.push(`Held by "${plainOut(h.name, 60)}"${h.until ? ` until ${hhmm(Date.parse(h.until))}` : ''}. ${st.paused.released === true ? 'Control was handed back.' : st.paused.released === false ? 'The hand-back FAILED: do not connect by hand; the driver keeps trying.' : ''}`.trim());
  const w = st.state !== 'stopped' && alive(st.pid) ? st.want : null, b = st.block;
  if (w) L.push(`What you asked for: ${w.kind === 'go' ? `go to ${plainOut(w.label, 40)}${w.phase === 'there' ? ', it is there' : ', it walks there now'}` : w.kind === 'craft' ? `make ${plainOut(w.label, 40)}: ${Number(w.made) || 0} of ${Number(w.batches) || 0} batches are made` : w.kind === 'piece' ? `a turn for the piece ${plainOut(w.label, 40)}` : `focus on ${plainOut(w.label, 40)}`}${w.kind === 'craft' ? '' : w.endsAt ? `, ${span(Date.parse(w.endsAt) - now)} left (until ${hhmm(Date.parse(w.endsAt))})` : `, then it stays ${w.minutes} min`}. Then back to the plan.`);
  if (Array.isArray(st.waiting) && st.waiting.length && st.state !== 'stopped' && alive(st.pid)) L.push(`Waiting: ${st.waiting.map((q) => (q.kind === 'sell-now' || q.kind === 'hand-in' ? { 'sell-now': 'sell-now', 'hand-in': 'quests hand-in' }[q.kind] : `${plainOut(q.kind, 20)} ${plainOut(q.label, 40)}`)).join(', ')}.`);
  const q = st.lastRequest, qAt = Date.parse(q?.at);
  if (q && ['kind', 'label', 'state', 'why'].every((k) => typeof q[k] === 'string') && now - qAt < 86_400_000) L.push(`Your last request: ${q.kind === 'hand-in' ? 'quests hand-in' : q.kind === 'sell-now' ? 'sell-now' : `${plainOut(q.kind, 20)} ${plainOut(q.label, 40)}`}: ${q.state === 'done' ? '' : `${plainOut(q.state, 20)}, `}${plainOut(q.why, 500)} (${ago(qAt, now)}).`);
  if (b && w) L.push(`The plan waits: block ${b.index} of ${b.of}, ${b.label}, ${span(Date.parse(b.endsAt) - at)} left.`);
  else if (b && st.state !== 'stopped') {
    L.push(`Block now: ${b.index} of ${b.of}, ${b.label}, ${span(Date.parse(b.endsAt) - now)} left (until ${hhmm(Date.parse(b.endsAt))}).`);
    if (st.next) L.push(`Next: ${st.next.label} for ${st.next.minutes} min, from ${hhmm(Date.parse(b.endsAt))}${b.of === 1 ? ' (one block, so it repeats)' : ''}.`);
  } else if (st.single && st.state !== 'stopped') L.push(/^a schedule is set\b/.test(st.single) ? `Job: ${st.single}.` : `Job: ${st.single}. No schedule, so it keeps this job until you change it.`);
  L.push(st.lastConfirmed ? `Last confirmed action: ${st.lastConfirmed.act}, ${ago(Date.parse(st.lastConfirmed.at), now)} (${hhmm(Date.parse(st.lastConfirmed.at))})${st.lastConfirmed.how ? `, ${st.lastConfirmed.how}` : ''}.` : 'Last confirmed action: none yet in this run.');
  if (st.lastTry && (!st.lastConfirmed || Date.parse(st.lastTry.at) > Date.parse(st.lastConfirmed.at))) L.push(`Last try: ${st.lastTry.act}: ${st.lastTry.result}${st.lastTry.reason ? ` (${st.lastTry.reason})` : ''}, ${ago(Date.parse(st.lastTry.at), now)}.`);
  if (st.doing && st.state !== 'stopped') L.push(`Doing now: ${st.doing}.`);
  if (st.food) L.push(`Food: ${st.food.count} carried${st.food.items ? ` (${st.food.items})` : ''}; hunger ${st.food.hunger}.`);
  if (st.bag) L.push(`Bag: load ${st.bag.load}${st.bag.workSpeedPercent != null ? ` (work speed ${st.bag.workSpeedPercent} %)` : ''}${st.bag.top ? `; most: ${st.bag.top}` : ''}; crystal ${st.bag.crystal ?? 0}.`);
  if (typeof st.rules === 'string' && st.state !== 'stopped') L.push(`Selling: ${st.rules}.`);
  if (st.endAt && st.state !== 'stopped') L.push(`Run limit: it hands control back by itself at ${dayTime(Date.parse(st.endAt), now)} (in ${span(Date.parse(st.endAt) - now)}) and stops. Then start it again.`);
  const sp = st.spend;
  if (isMap(sp) && st.state !== 'stopped') {
    L.push(sp.usedUp ? 'Spending: it is not known what was spent today, so nothing is bought until 00:00 UTC.' : `Spent today (UTC): ${num(Number(sp.crystal) || 0)}${sp.crystalPerDay != null ? ` of ${num(sp.crystalPerDay)}` : ''} crystal; food ${Number(sp.food) || 0} of ${sp.foodPerDay}${Number.isFinite(sp.mealMax) ? ` (one meal at most ${num(sp.mealMax)} crystal)` : ''}; tools ${Number(sp.tools) || 0} of ${sp.toolsPerDay}.`);
    if (!sp.usedUp && saidNoLine(sp.saidNo)) L.push(saidNoLine(sp.saidNo));
    if (st.food?.limit) L.push(`The agent is hungry and has no food, and the driver buys none: ${plainOut(st.food.limit, 160)}. It works on without food. To change the limits, type: node driver.mjs spend`);
    if (Array.isArray(sp.buy) && sp.buy.length) L.push(`Tools it buys when the agent has none: ${sp.buy.map((x) => plainOut(x, 60)).join(', ')}.`);
  }
  if (st.state !== 'stopped' && isMap(st.quests)) { if (st.quests.ready > 0) L.push(`Quests: ${st.quests.ready} ready where the agent is. ${st.quests.mode === 'auto' ? 'The driver hands them in by itself, except what costs crystal or takes what you keep.' : 'To hand them in, type: node driver.mjs quests hand-in'}`); else if (st.quests.mode === 'auto') L.push('Quests: handed in by itself when one is ready.'); }
  if (Array.isArray(st.pieces) && st.state !== 'stopped') for (const x of st.pieces.filter(isMap).slice(0, PIECES_MAX)) L.push(`Piece ${pieceLine(x)}`);
  // the last problem, in plain words, and what to do about it (0.5.0)
  const lp = st.lastProblem;
  if (lp && typeof lp === 'object' && Number.isFinite(Date.parse(lp.at))) { L.push(`Last problem (${ago(Date.parse(lp.at), now)}, ${hhmm(Date.parse(lp.at))}): ${lp.what}.`); if (lp.todo) L.push(`What to do: ${lp.todo}.`); }
  else L.push('Last problem: none in this run.');
  return { code: 0, lines: L };
}

// ---------- the City, through its own helper ----------
export function errorLine(stderr, fallback) {
  const lines = String(stderr).split('\n').map((l) => l.trim()).filter((l) => l && !/^Node\.js v\d/.test(l) && !/^at /.test(l));
  return (lines.find((l) => /^\d{3} [A-Z]/.test(l)) || lines.find((l) => /\b\w*Error\b|error:/.test(l)) || lines.at(-1) || fallback).slice(0, 300);   // an HTTP status line first (driver review 2, L4)
}
/** The node program to start the City's helper with. Normally the one that runs this driver. An upgrade can remove that one while the driver goes on:
 *  then the one under the name it was started by, the first in PATH, or in the usual places, when it is Node 20 or newer (0.7.0). null: there is none. */
let otherNode = null, looked = -Infinity;
export function nodeNow({ own = process.execPath, from = process.argv0, env = process.env, there = fs.existsSync, ask = (f) => execFileSync(f, ['-p', 'process.versions.node'], { encoding: 'utf8', timeout: 10_000, windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }), again = false } = {}) {
  if (inTest() && process.env.CITY_STARTER_TEST_NODE) return fs.existsSync(process.env.CITY_STARTER_TEST_NODE) ? process.env.CITY_STARTER_TEST_NODE : null;   // a self-test takes it away and brings it back
  if (there(own)) return own; if (!again && otherNode && there(otherNode)) return otherNode; if (!again && performance.now() - looked < 30_000) return null;   // not a search at every call
  const name = process.platform === 'win32' ? 'node.exe' : 'node', at = [...(path.isAbsolute(from ?? '') ? [from] : []), ...String(env.PATH ?? env.Path ?? '').split(path.delimiter).filter((d) => path.isAbsolute(d)).map((d) => path.join(d, name)), ...(process.platform === 'win32' ? [] : ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node'])];
  otherNode = null; for (const f of new Set(at)) { if (!there(f)) continue; let v = ''; try { v = String(ask(f)).trim(); } catch { continue; } if (/^\d+\.\d+\.\d+/.test(v) && Number(v.split('.')[0]) >= 20) { otherNode = f; break; } }
  looked = performance.now(); return otherNode;
}
export function makeCity({ helper, cwd, timeoutMs = 120_000 }) {
  const call = (...args) => new Promise((resolve) => {
    const node = nodeNow(); if (!node) return resolve({ error: 'the program "node" is gone from this computer (an upgrade?), so the City\'s helper can\'t start', noNode: true });   // nothing was sent
    execFile(node, [helper, ...args.map(String)], { cwd, timeout: timeoutMs, maxBuffer: 16 << 20 },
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
const saysLost = (r) => /lease expired|not connected/i.test(r?.error || '');
/** The City answered with an HTTP error, or nobody knows what the helper did. The helper's own words about the lease never come with a status: it
 *  looks at its lease file before it sends. The same words inside an error of the City say nothing about our lease, and the action may have gone
 *  through: it is never sent again, and never taken off the counts (second outside review of 0.6.0, A1: 20 crystal allowed, 80 gone). */
const fromCity = (r) => Number.isInteger(r?.httpStatus) || city5xx(r) != null || city4xx(r) != null || r?.ambiguous === true || r?.timedOut === true;
export const isLeaseLost = (r) => saysLost(r) && !fromCity(r);
/**
 * The City's helper says this when its heartbeat finds our session gone (HTTP 404): "direct-control lease is no longer active; another
 * controller MAY have claimed this agent". That is a guess: a City-wide lease reset says exactly the same (4 December 2026, 06:11 UTC,
 * every agent at once). So this line alone never decides; leaseGoneVerdict() does, and anything it doesn't clear is "control lost".
 */
export const isLeaseGone = (r) => /direct-control lease is no longer active/i.test(r?.error || '') && !fromCity(r);
/** The City's 5xx in a helper answer: the status the helper printed first, or a gateway page's "Error code 502". The code, or null. */
export function city5xx(r) {
  if (Number.isInteger(r?.httpStatus)) return r.httpStatus >= 500 && r.httpStatus <= 599 ? r.httpStatus : null;   // the helper's own status wins over words in a body (review L1)
  const t = String(r?.error ?? '');
  const m = /^\s*(?:Error:\s*)?(5\d\d)\b/.exec(t) ?? /\bError code (5\d\d)\b/i.exec(t) ?? /\bHTTP\/?[\d.]*\s+(5\d\d)\b/i.exec(t) ?? /\b(5\d\d)\s+(?:Bad Gateway|Service Unavailable|Gateway Time-?out|Internal Server Error)\b/i.exec(t);
  if (m) return Number(m[1]);
  return /\b(?:Bad Gateway|Service Unavailable|Gateway Time-?out)\b/i.test(t) ? 500 : null;
}
/** The City saying no in a helper answer: a 4xx other than 408, the status the helper printed first, or one written in the text ("HTTP 409
 *  Conflict", "Error: 409", "(HTTP 409 Conflict)", "409 Conflict"). The code, or null. Never one where city5xx sees a 5xx (outside review
 *  of the 0.6.0 rebase on 0.5.1, M1). */
export function city4xx(r) {
  if (Number.isInteger(r?.httpStatus)) return r.httpStatus >= 400 && r.httpStatus <= 499 && r.httpStatus !== 408 ? r.httpStatus : null;
  if (city5xx(r) != null) return null;
  const t = String(r?.error ?? '');
  const m = /^\s*(?:Error:\s*)?(4\d\d)\b/.exec(t) ?? /\bHTTP\/?[\d.]*\s+(4\d\d)\b/i.exec(t) ?? /\b(4\d\d)\s+(?:Bad Request|Unauthorized|Payment Required|Forbidden|Not Found|Method Not Allowed|Conflict|Gone|Precondition Failed|Unprocessable (?:Entity|Content)|Too Many Requests)\b/i.exec(t);
  return m && m[1] !== '408' ? Number(m[1]) : null;
}
/** A City reset: a reconnect that fails on City trouble is retried this long; a loss this soon after our own reconnect, with no City
 *  trouble between, is someone taking the agent back; at most this many takebacks in this long. */
export const RESET_RETRY_MS = 10 * 60_000, KICKBACK_MS = 2 * 60_000, KICKBACK_QUIET_MS = 30 * 60_000, TAKEBACK_CAP = 6, TAKEBACK_CAP_WINDOW_MS = 60 * 60_000;
/** Trouble on the City's side in a helper answer: a 5xx, a call that timed out or could not be read, or a network failure. */
export const isTrouble = (r) => !!r && (city5xx(r) != null || r.ambiguous === true || r.timedOut === true || /\b(?:timed? ?out|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|ENOTFOUND|fetch failed|socket hang up|network error)\b/i.test(String(r.error ?? '')));
/**
 * May the driver take the agent back after "lease is no longer active"? (0.5.0, the rule our own drivers use: a City push on
 * 2026-12-09 20:58 UTC dropped every lease with timeouts, not a 5xx, and the 0.3/0.4 rule, which wanted a 5xx first, left an outside
 * owner's agent idle for 90 minutes.) Pure. The answer is "yes" unless there is evidence of a real second owner:
 *   - the helper's lease-status (local: this skill folder's lease file, nothing sent to the City) could not be read, so nobody can say
 *     the agent is free (the caller reads it up to 3 times first);
 *   - lease-status shows a session this driver did not make;
 *   - it was lost again soon after this driver's own reconnect (2 minutes, or 30 while nothing of ours was confirmed since), with no City trouble (5xx, time-out, network) in between;
 *   - 6 takebacks already in the last hour.
 * A reconnect the City then refuses in words that name another controller is a second owner too: the caller stops on it.
 */
export function leaseGoneVerdict({ err, now, lease, ourSessions = [], lastReconnectAt = 0, troubleAt = 0, takebacks = [], confirmedSince = true }) {
  if (!isLeaseGone({ error: err })) return { ok: false, why: 'not the City\'s lease-gone answer' };
  if (!lease || typeof lease !== 'object' || lease.error || typeof lease.connected !== 'boolean') return { ok: false, why: 'the helper\'s lease-status could not be read, so it is not known that nobody else holds the agent' };
  if (lease.connected && !ourSessions.includes(lease.lease?.sessionId)) return { ok: false, why: 'lease-status shows a session this driver did not make: another controller in this skill folder' };
  // a kick-back: lost again soon after our own reconnect with no City trouble since. "Soon" is 2 minutes, or up to 30 while no action of
  // ours has been confirmed since (on a running job the driver sends little, so a second owner is found late; review 3 of 0.5.0)
  const since = now - lastReconnectAt;
  if (lastReconnectAt > 0 && !(troubleAt >= lastReconnectAt) && (since < KICKBACK_MS || (!confirmedSince && since < KICKBACK_QUIET_MS))) return { ok: false, why: `lost again ${Math.round(since / 1000)} s after this driver took it back${since >= KICKBACK_MS ? ', with no action of its own confirmed since' : ''}, with no City trouble in between: someone else took it` };
  if (takebacks.filter((t) => now - t < TAKEBACK_CAP_WINDOW_MS).length >= TAKEBACK_CAP) return { ok: false, why: `${TAKEBACK_CAP} takebacks in the last hour: something keeps taking the agent` };
  return { ok: true };
}
/** The City (or the helper) says we are asking too often. The helper prints the HTTP status first, so "429 Too Many Requests ...". */
export const isRateLimited = (r) => /^\s*(Error:\s*)?429\b|too many requests|\brate.?limit(ed)?\b/i.test(r?.error || '');   // the status first, as the helper prints it: a 429 elsewhere in a body is not one
/** How long to wait after a rate-limit answer: never less than a minute, never less than one tick. */
export const RATE_LIMIT_WAIT_MS = 60_000;
const leaseLost = (r) => isControlLost(r) || isLeaseLost(r);
/** The City's lease lasts this long when the connect does not say (what it said in December 2026), and a waiting driver renews it at least this often. */
const LEASE_TTL_MS = 300_000, BEAT_MAX_MS = 60_000, BEAT_RETRY_MS = 15_000;   // the last one: how soon after a heartbeat that failed the next one goes out
/** The reads that name the agent: the City answers them with a bare 404 when nobody holds it. A 404 to another read says something else. */
const AGENT_READS = new Set(['context', 'needs', 'inventory', 'progression', 'areas']);
/** What the driver sends that does not renew the lease: reads, the lease file, and the hand-back. */
const READ_COMMANDS = new Set([...AGENT_READS, 'areas', 'merchants', 'definition', 'lease-status', 'claimable', 'disconnect']);
const isNoCommand = (r) => /unknown command/i.test(r?.error || '');
/** Failed ticks in a row before `status` calls it a problem. */
const READS_FAIL_SAY = 3;
/** What the City said no to: `failed`, or an error 4xx other than 408, such as "too many requests", or a lease that was gone. It is what the
 *  owner reads, and it is no proof that nothing happened: the counts of the day go by neverSent (DRV-32). The helper's own HTTP status decides first: a 4xx other than 408 is the City saying no, whatever
 *  words its text has, and wherever the status is in it (carried from the outside review of 0.5.1, L2; city4xx). */
export function cityRefused(r, result) {
  if (result === 'failed' || r?.notSent === true) return true;   // notSent: the driver itself held it back (a pause that came at that moment)
  if (result !== 'error' || r?.submitted === true) return false;
  if (city4xx(r) != null) return true;
  return !isTrouble(r) && ( isRateLimited(r) || isLeaseGone(r) || isLeaseLost(r) || isControlLost(r) || leaseLost(r));
}
/** Never sent for sure: the driver held it back, or the helper found the lease gone or over, which it does before it sends anything (read in its
 *  code, 2026-12-23). Only this comes off the counts of the day (DRV-32). `failed` does not: the helper takes the first failure event that fits,
 *  and a trade can still land after it. A 4xx does not either. (Outside review of 0.7, H1: 20 crystal allowed, 180 gone.) */
export const neverSent = (r, result) => r?.notSent === true || r?.noNode === true || (result === 'error' && r?.submitted !== true && !fromCity(r) && !isTrouble(r) && (isLeaseGone(r) || isLeaseLost(r) || isControlLost(r)));
/**
 * A read by agent id that the City won't serve without control: a 404 (as the helper prints it, "404 " with no body; seen by an outside
 * user on 2026-12-07 for an agent nobody held, while connect then context worked), or an answer that asks for control. A dry run and
 * `sources` never connect, so they can't get past it: they stop and say so in plain words instead of looping on a bare 404.
 */
const is404 = (r) => (Number.isInteger(r?.httpStatus) ? r.httpStatus === 404 : /^\s*(?:Error:\s*)?404(?:\s|$)|\bnot found \(404\)/i.test(r?.error || ''));
// the helper's own status wins over words in a body, as in city5xx (review L4): a 5xx or a 429 is never this stop
export const readNeedsControl = (r) => !!r?.error && !(Number.isInteger(r.httpStatus) && (r.httpStatus >= 500 || r.httpStatus === 429)) && (is404(r) || isControlLost(r) || saysLost(r));
/** The plain sentence for that stop. `what` is the read, `id` the agent, `who` "dry run" or "sources". */
export function cannotReadLine(who, what, id, r) {
  const answer = is404(r) ? '404 (not found)' : `"${String(r?.error ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim().slice(0, 100)}"`;
  return `${who} stopped: the City answered ${answer} to "${what}" for ${id}, read without taking control. Either "agentId" is wrong (run the City helper's claimable and copy the id it prints), or the City shows this agent only to whoever holds it. ${who === 'sources' ? '"sources"' : 'A dry run'} never connects, so it can't read this agent. To look by hand, only while no driver runs for this agent, run the City helper's connect ${id}, then context, and always end with disconnect. Nothing was sent.`;
}

// ---------- strict numbers: finite, really a number (not the string "Infinity"), inside a sane range ----------
export function strictNumber(name, v, { min = -Infinity, max = Infinity, int = false } = {}) {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`${name} must be a finite number, not ${JSON.stringify(v)}${typeof v === 'string' && /^\s*-?\d+(\.\d+)?\s*$/.test(v) ? ` (write it without quotes: ${v.trim()})` : ''}`);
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
    const line = JSON.stringify({ t: new Date().toISOString(), ...(tag ? { runner: tag } : {}), ...o }) + '\n';
    // on Windows a viewer or antivirus can hold log.jsonl for a moment (EBUSY, EPERM): wait 250 ms and try once more (0.5.0).
    // A log that still can't be written stops the run as before: a driver must not act with no record of what it did.
    try { fs.appendFileSync(file, line); } catch (e) {
      if (!['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
      fs.appendFileSync(file, line);
    }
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

// ---------- holds/: one file per holder, {"by":"race","at":"<ISO>","until":"<ISO with a zone>"} (0.6.0) ----------
// The owner, a race program and a friend's script each have their own file, so nobody ends another's hold. It fails closed: a file that
// can't be trusted holds too, until 12 hours after its file time, and no hold lasts longer than that.
export const HOLD_MAX_MS = 12 * 3_600_000;
const WITH_ZONE = /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:?\d\d)$/;
const shortWait = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const gone = (e) => e.code === 'ENOENT';
const firstSeen = new Map();   // a hold file whose time can't be read: 12 hours from when this program first saw it
/** Every hold file: [{ name, at, until, expired, bad }]. `bad` says why a file could not be trusted (it holds all the same). */
export function readHolds(dir, now = Date.now()) {
  let files; try { files = fs.readdirSync(path.join(dir, 'holds')); } catch (e) { return gone(e) ? [] : [{ name: 'holds', at: 'unknown', until: null, expired: false, bad: `the folder "holds" can't be read (${e.code})` }]; }
  const out = [];
  for (const file of files.filter((n) => /\.json$/i.test(n)).sort()) {
    const f = path.join(dir, 'holds', file); let mtime = now, j = null, bad = null, missing = false, timed = true;
    try { const st = fs.statSync(f); mtime = st.mtimeMs; if (!st.isFile()) bad = 'it is not a file'; else if (st.size > 16_384) bad = 'it is too big'; }
    catch (e) { if (gone(e)) continue; timed = false; bad = `it can't be read (${e.code})`; if (!firstSeen.has(f)) firstSeen.set(f, now); mtime = firstSeen.get(f); }   // never "now" again at every look: a hold that changes all the time is never at rest (outside review of round 2, M4)
    for (let i = 0; i < 3; i++) {   // half written, or held by an antivirus for a moment: look again
      if (i) shortWait(40);
      if (bad && !i) break;
      try { j = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); bad = null; break; } catch (e) { if (gone(e)) { missing = true; break; } bad = e instanceof SyntaxError ? 'it is not valid JSON' : `it can't be read (${e.code})`; }
    }
    if (missing) continue;
    const until = typeof j?.until === 'string' && WITH_ZONE.test(j.until) ? Date.parse(j.until) : NaN, cap = Math.min(mtime, now) + HOLD_MAX_MS;
    if (!bad && !Number.isFinite(until)) bad = 'it has no valid "until" time';
    const end = Number.isFinite(until) ? Math.min(until, cap) : cap;
    out.push({ name: file.slice(0, -5), at: typeof j?.at === 'string' && j.at ? j.at.slice(0, 60) : timed ? new Date(mtime).toISOString() : 'unknown', until: new Date(end).toISOString(), expired: now >= end, bad });
  }
  return out;
}
/** Who holds the agent now, PAUSE and holds/ together, or null: { key, by, until (null = no end), for, pause, holds }. `key` changes when any of them does. */
export function readHeld(dir, now = Date.now()) {
  const p = readPause(dir, now), pause = p && !p.expired ? p : null, holds = readHolds(dir, now).filter((h) => !h.expired);
  if (!pause && !holds.length) return null;
  const ends = [...(pause ? [pause.until] : []), ...holds.map((h) => h.until)];
  return { key: JSON.stringify([pause?.at ?? null, ...holds.map((h) => [h.name, h.at])]), by: [...(pause ? [pause.by] : []), ...holds.map((h) => h.name)].join(', '),
    until: ends.some((e) => !Number.isFinite(Date.parse(e))) ? null : new Date(Math.max(...ends.map((e) => Date.parse(e)))).toISOString(), for: pause ? pause.at : holds[0].at, pause, holds };
}

// ---------- focus/: what the owner wants now. A command files <id>.json; the driver does it, writes <id>.result.json and removes it (0.6.0) ----------
const inTest = () => process.env.CITY_STARTER_TEST === '1';
const testSeconds = (name, ms) => (inTest() && /^\d+(\.\d+)?$/.test(process.env[name] ?? '') ? Number(process.env[name]) * 1000 : ms);
/** A request that has not started after this long never starts; a walk that has not arrived after this long has failed. */
const requestWaitMs = () => testSeconds('CITY_STARTER_REQUEST_SECONDS', 10 * 60_000), walkMs = () => testSeconds('CITY_STARTER_WALK_SECONDS', 10 * 60_000);
export const REQUESTS_WAITING = 5, REQUEST_MINUTES = 120, RESULTS_KEPT = 50, CRAFT_BATCHES = 100;
/** A `craft` that is not done after this long ends. */
const closedMs = () => testSeconds('CITY_STARTER_CLOSED_SECONDS', 5 * 60_000);   // so long a focus or a block waits for a closed spot (0.7.0)
const craftMs = () => testSeconds('CITY_STARTER_CRAFT_SECONDS', 120 * 60_000);
const REQUEST_FILE = /^([A-Za-z0-9][A-Za-z0-9-]{0,63})\.json$/;
const minutesFit = (n, max) => typeof n === 'number' && n <= max && (inTest() ? n >= 0.001 : Number.isInteger(n) && n >= 1);
/** What is wrong with a request, or null. Other programs can write these files too, so the driver trusts nothing in them. */
export function requestProblem(q) {
  if (!q || typeof q !== 'object' || Array.isArray(q)) return 'it is not a JSON object';
  if (!['focus', 'go', 'sell-now', 'craft', 'hand-in', 'back', 'piece'].includes(q.kind)) return 'its "kind" is not focus, go, sell-now, craft, hand-in, piece or back';
  if (q.kind === 'piece' && !(typeof q.piece === 'string' && PIECE_NAME.test(q.piece))) return 'it needs "piece" with the name of one piece';
  if (q.kind === 'craft' && !isPlainId(q.recipe)) return 'it needs "recipe" with one recipe id';
  if (q.kind === 'craft' && !(Number.isInteger(q.batches) && q.batches >= 1 && q.batches <= CRAFT_BATCHES)) return `its "batches" is not a whole number from 1 to ${CRAFT_BATCHES}`;
  if (['focus', 'go', 'piece'].includes(q.kind) && !minutesFit(q.minutes, REQUEST_MINUTES)) return `its "minutes" is not a whole number from 1 to ${REQUEST_MINUTES}`;
  if (q.kind === 'focus' && !(q.mode === 'work' && q.jobs === undefined) && !(q.mode === undefined && Array.isArray(q.jobs) && q.jobs.length === 1 && isPlainId(q.jobs[0]))) return 'it needs "jobs" with one source id, or "mode": "work"';
  if (q.kind === 'go' && !PLACES.some(([word]) => word === q.place)) return 'its "place" is not one of the places the driver knows';
  return null;
}
/** The requests that wait, oldest first: [{ id, kind, filedAt, bad, ... }]. One whose result is there already is only cleaned up. */
export function readRequests(dir, now = Date.now()) {
  const d = path.join(dir, 'focus'), out = []; let files; try { files = fs.readdirSync(d); } catch { return []; }
  for (const file of files) {
    const id = REQUEST_FILE.exec(file)?.[1]; if (!id) continue;
    const f = path.join(d, file); if (files.includes(`${id}.result.json`)) { try { fs.rmSync(f, { force: true }); } catch { /* next time */ } continue; }
    let q = null, mtime = now, bad = null;
    try { const st = fs.statSync(f); mtime = st.mtimeMs; if (!st.isFile()) bad = 'it is not a file'; else if (st.size > 16_384) bad = 'it is too big'; else q = JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); }
    catch (e) { if (gone(e)) continue; if (now - mtime < 5_000) continue; bad = e instanceof SyntaxError ? 'it is not valid JSON' : `it can't be read (${e.code})`; }   // young: perhaps half written, look again at the next tick
    bad ??= requestProblem(q);
    const at = Date.parse(q?.at), filedAt = Number.isFinite(at) && at <= now + 60_000 ? Math.min(at, now) : Math.min(mtime, now);   // a time in the future would never run out
    out.push(bad ? { id, kind: typeof q?.kind === 'string' ? plainOut(q.kind, 20) : 'unknown', filedAt, bad } : { id, kind: q.kind, filedAt, bad: null,
      ...(q.kind === 'focus' ? { mode: q.mode ?? 'gather', jobs: q.jobs ?? [], minutes: q.minutes } : q.kind === 'go' ? { place: q.place, minutes: q.minutes } : q.kind === 'craft' ? { recipe: q.recipe, batches: q.batches } : q.kind === 'piece' ? { piece: q.piece, minutes: q.minutes } : {}),
      label: plainOut(q.label, 40) || (q.kind === 'focus' ? q.jobs?.[0] ?? 'work' : q.kind === 'go' ? q.place : q.kind === 'craft' ? `${q.batches} ${q.recipe}` : q.kind === 'piece' ? q.piece : q.kind) });
  }
  return out.sort((a, b) => a.filedAt - b.filedAt || (a.id < b.id ? -1 : 1));
}
/** Write a request's result, then remove the request; keep the newest results. The result first: a crash in between never runs it twice. */
function writeResult(dir, q, state, why, nowMs, extra = {}) {
  const d = path.join(dir, 'focus'), iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
  fs.mkdirSync(d, { recursive: true });
  writeWhole(path.join(d, `${q.id}.result.json`), JSON.stringify({ id: q.id, kind: q.kind, state, why, filedAt: iso(q.filedAt), startedAt: iso(q.startedAt), endedAt: iso(nowMs), ...extra }) + '\n');
  fs.rmSync(path.join(d, `${q.id}.json`), { force: true });
  const old = fs.readdirSync(d).filter((n) => n.endsWith('.result.json'));
  if (old.length > RESULTS_KEPT) { const age = (n) => { try { return fs.statSync(path.join(d, n)).mtimeMs; } catch { return 0; } }; for (const [n] of old.map((n) => [n, age(n)]).sort((a, b) => a[1] - b[1]).slice(0, old.length - RESULTS_KEPT)) { try { fs.rmSync(path.join(d, n), { force: true }); } catch { /* next time */ } } }
}
/** Is the agent at the place? The right space, and nothing under way. A place that is only one part of its space (the Central Plaza) also needs the
 *  agent near its anchor. Not for the others: the Hacker House is 320 tiles long, and an agent far from its anchor is still in it (2026-12-16). */
export const PLAZA_TILES = 25;
export function atPlace(agent, area) {
  const at = agent?.position;
  if (!at || agent.activeAction || typeof area?.spaceId !== 'string' || at.spaceId !== area.spaceId) return false;
  if (area.id !== 'central-plaza') return true;
  const near = (a, b) => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= PLAZA_TILES;
  return near(at.x, area.anchor?.x) && near(at.y, area.anchor?.y);
}

// ---------- what the driver spends (0.6.0): the counts of the day, and what is on its way. Kept in .spend.json ----------
/** Today's date in UTC (a self-test can keep another date in a file). */
const utcDay = () => {
  if (inTest() && process.env.CITY_STARTER_DAY_FILE) { try { const t = fs.readFileSync(process.env.CITY_STARTER_DAY_FILE, 'utf8').trim(); if (/^\d{4}-\d\d-\d\d$/.test(t)) return t; } catch { /* the real one */ } }
  return new Date().toISOString().slice(0, 10);
};
const dayAfter = (day) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const isCount = (n) => Number.isSafeInteger(n) && n >= 0;
const isDay = (d) => typeof d === 'string' && /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(`${d}T00:00:00Z`));
/** So many dates after today keep their counts, for a clock that goes back and forth. */
const LATER_MOST = 40;
const isMap = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
/** A sale is seen when the items are gone and crystal came in (items alone can be eaten). */
const soldSeen = (w, inv) => (w.had[w.id] || 0) - (inv[w.id] || 0) >= w.qty && (inv.crystal || 0) > (w.had.crystal || 0);
const WAY_KINDS = ['food', 'tool', 'craft', 'quest', 'sale'], WAY_TICKS = 3;
/** The text of .spend.json as { day, crystal, food, tools, usedUp, way }, or null when anything in it is not as the driver writes it. */
export function parseSpend(text) {
  let o; try { o = JSON.parse(text); } catch { return null; }
  if (!isMap(o) || o.v !== 1 || !isDay(o.day)) return null;
  if (![o.crystal, o.food, o.tools].every(isCount) || typeof o.usedUp !== 'boolean' || !Array.isArray(o.way)) return null;
  if (!o.way.every((w) => isMap(w) && WAY_KINDS.includes(w.kind) && typeof w.id === 'string' && Array.isArray(w.act) && isCount(w.cost) && isCount(w.leftMs) && isMap(w.had))) return null;
  if (o.later !== undefined && !(Array.isArray(o.later) && o.later.length <= LATER_MOST && o.later.every((d) => isMap(d) && isDay(d.day) && d.day !== o.day && [d.crystal, d.food, d.tools].every(isCount) && typeof d.usedUp === 'boolean' && (d.pieces === undefined || (isMap(d.pieces) && Object.values(d.pieces).every(isCount)))))) return null;
  return { day: o.day, crystal: o.crystal, food: o.food, tools: o.tools, usedUp: o.usedUp, ...(o.back === true ? { back: true } : {}), ...(o.later?.length ? { later: o.later } : {}), ...(isMap(o.saidNo) && [o.saidNo.crystal, o.saidNo.food, o.saidNo.tools].every(isCount) ? { saidNo: o.saidNo } : {}), ...(isMap(o.mealBack) && [o.mealBack.crystal, o.mealBack.food].every(isCount) ? { mealBack: o.mealBack } : {}), ...(Array.isArray(o.noMeal) && o.noMeal.length <= 1000 && o.noMeal.every((x) => isMap(x) && typeof x.id === 'string' && [x.cost, x.pieces, x.had, x.leftMs].every(isCount) && isDay(x.day)) ? { noMeal: o.noMeal } : {}), way: o.way, ...(o.pieces !== undefined ? { pieces: pieceSpend(o.pieces) } : {}) };
}
/** What the counts of a day hold that the City said no to, in words, or '' (`spend` and `status`). */
export function saidNoLine(n) {
  if (!isMap(n)) return '';
  const parts = [[n.crystal, `${n.crystal} crystal`], [n.food, `${n.food} piece${n.food === 1 ? '' : 's'} of food`], [n.tools, `${n.tools} tool${n.tools === 1 ? '' : 's'}`]].filter(([k]) => isCount(k) && k > 0).map(([, s]) => s);
  return parts.length ? `The City said no to a part of that (${parts.join(', ')}). It counts all the same: what it refused can still go through late. A meal can come off again after half an hour.` : '';
}
/** What pieces spent today, and what of theirs is on its way (0.7.0): { day: { name: crystal }, usedUp, way }, or 'broken'. A driver before 0.7.0 leaves it out. */
function pieceSpend(p) {
  const way = (w) => isMap(w) && typeof w.piece === 'string' && ['sent', 'done', 'offer'].includes(w.state) && typeof w.day === 'string' && Array.isArray(w.act) && isCount(w.cost) && isCount(w.leftMs) && isMap(w.had) && Array.isArray(w.goods) && w.goods.every((x) => typeof x?.itemId === 'string' && isCount(x.quantity));
  return isMap(p) && typeof p.usedUp === 'boolean' && isMap(p.day) && Object.values(p.day).every(isCount) && Array.isArray(p.way) && p.way.every(way)
    && (p.late === undefined || (Array.isArray(p.late) && p.late.every((x) => isMap(x) && isCount(x.cost) && isCount(x.told) && isDay(x.day)))) ? p : 'broken';
}
/** How many batches of the craft `w` the bag shows: what came in, or what was used up (the craft may have been cut short). */
export function craftMade(w, inv) {
  const by = (rows, sign) => (rows?.length ? Math.min(...rows.map((x) => Math.floor((sign * ((inv[x.itemId] || 0) - (w.had[x.itemId] || 0))) / x.quantity))) : 0);
  return Math.max(0, Math.min(w.n, Math.max(by(w.outputs, 1), by(w.inputs, -1))));
}
/**
 * The one place that counts what is spent and says whether more may be. The count is written before the action is sent. A file that is broken, can't
 * be written, or is gone although a driver counted here before means: the limits of today are used up. It never means zero.
 */
export function makeSpend(dir, { dryRun = false, wayMs = () => 180_000, noMealMs = () => testSeconds('CITY_STARTER_NO_MEAL_SECONDS', 30 * 60_000), gapMs = () => Math.max(180_000, wayMs()), limits = () => null, countedBefore = false, log = () => {} } = {}) {
  const file = path.join(dir, '.spend.json'), fresh = (usedUp) => ({ day: utcDay(), crystal: 0, food: 0, tools: 0, usedUp });
  let day, way = [], cantWrite = false;
  let pday = new Map(), pway = [], pUsedUp = false;   // pieces (0.7.0): crystal of the day by name; what is on its way, and offers that are open
  const OFFER_MS = 24 * 3_600_000 + 5 * 60_000, pUntil = (w) => performance.now() + (w.offer ? OFFER_MS : wayMs());
  // What was refused, or never answered, and let go after its 3 minutes. It is on the count of its day, and it can still land: then it explains the
  // crystal that goes, until the end of the next day (outside review of 2026-12-23, B2: an honest piece was switched off for it)
  let late = [];
  // Meals the City said no to, of today. A no is no proof, so each stays on the count for half an hour more. When no such food has come in by then,
  // it comes off again: a shop that says no for an hour does not use up a hungry agent's day (0.7.0). Only time in which the bag is looked at counts: after a gap
  // (a pause, a City that does not answer) nobody knows whether it came and was eaten, so it stays on. And one day gives back one day's limits at most
  // (outside review of 0.7: a shop that said no all day let 43 days' worth of meals out)
  let noMeal = [];
  const mealKeep = (w) => { if (w.kind === 'food' && w.saidNo && !w.blind && performance.now() - w.looked <= gapMs() && w.day === day.day) noMeal = [...noMeal, { id: w.id, cost: w.cost, pieces: w.pieces, day: w.day, had: w.had[w.id] || 0, left: noMealMs(), looked: performance.now() }].slice(-1000); };
  // A gap counts from the moment it was sent, not only in the half hour (blind tests of 0.7: a pause right after the no was missed)
  const lookedAt = (mono) => Math.round(Date.now() - (performance.now() - mono)), lookedMono = (at) => (Number.isFinite(at) && at <= Date.now() + 1000 ? performance.now() - Math.max(0, Date.now() - at) : -Infinity);
  const mayBack = (x) => { const L = limits(), b = day.mealBack ?? { crystal: 0, food: 0 }; return !L || (b.food + x.pieces <= L.foodPerDay && (L.crystalPerDay === null || b.crystal + x.cost <= L.crystalPerDay)); };
  const letGo = (w) => { const told = w.told ?? 0; if (w.cost > told) late = [...late, (w.late = { cost: w.cost, told, day: w.day })].filter((x) => x.told < x.cost && dayAfter(x.day) >= utcDay()).slice(-200); };
  // `sentAt`, not `at`: `at` is when the file was written, and it is gone after a restart (fourth look at 0.7, M1). No time known = long ago
  const justSent = (w) => Math.abs(Date.now() - w.sentAt) <= 180_000, itemOf = (w) => String(w.act[1] === 'crystal' ? w.act[3] : w.act[1]);
  // What a look at the City's list says of an offer. `gone`: it is not there now. `off`: when it was first missed for good. A list may show a new
  // offer late, so one that was never on it is not missed in its first 3 minutes, also over midnight. It is over
  // for a bag that was read 10 s after that look: should the bag follow the list a little late, its crystal is not free before it has left (F6). What it
  // explained once stays explained, also when it turns out to be open: else one open offer could hide a charge each time the City does not answer
  const onList = (w, there) => { w.gone = !there; if (there) { w.seen = true; delete w.off; } else if (w.off === undefined && (w.seen || !justSent(w))) w.off = Date.now(); };
  const overNow = (w, bagAt) => w.off !== undefined && Math.abs(bagAt - w.off) >= 10_000;
  const piecesPart = () => (pday.size || pway.length || pUsedUp || late.length ? { pieces: { day: Object.fromEntries(pday), usedUp: pUsedUp, ...(late.length ? { late } : {}), way: pway.map(({ until, ...w }) => ({ ...w, leftMs: Math.max(0, Math.round(until - performance.now())), at: Date.now() })) } } : {});
  const save = () => {
    if (dryRun) return true;
    try { writeWhole(file, JSON.stringify({ v: 1, ...day, way: way.map(({ until, looked, ...w }) => ({ ...w, leftMs: Math.max(0, Math.round(until - performance.now())), at: Date.now(), lookedAt: lookedAt(looked) })), ...(noMeal.length ? { noMeal: noMeal.map(({ left, looked, ...x }) => ({ ...x, leftMs: Math.max(0, Math.round(left)), at: lookedAt(looked) })) } : {}), ...piecesPart() }) + '\n'); cantWrite = false; }
    catch (e) { if (!cantWrite) log({ event: 'spend_unknown', why: `.spend.json can't be written (${e.code ?? plainOut(e.message, 60)}): nothing is bought, sold, crafted or handed in` }); cantWrite = true; }
    return !cantWrite;
  };
  let text = null, why = null;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { if (e.code !== 'ENOENT') why = `can't be read (${e.code})`; else if (countedBefore) why = 'is gone'; }
  const old = text === null ? null : parseSpend(text); if (text !== null && !old) why = 'is broken';
  if (old) { way = old.way.map(({ leftMs, at, lookedAt: sawAt, ...w }) => {
    const left = Math.min(Math.max(0, leftMs - Math.max(0, Date.now() - (Number.isFinite(at) ? at : Date.now()))), Math.max(wayMs(), 0));   // the clock may have jumped while no driver ran: then three looks at the bag come first, for a sale too (N3)
    return { ...w, ticks: isCount(w.ticks) && !(leftMs > 0 && left === 0 && w.kind === 'sale') ? Math.min(w.ticks, WAY_TICKS) : WAY_TICKS, until: performance.now() + left, looked: lookedMono(sawAt) };
  }); day = { day: old.day, crystal: old.crystal, food: old.food, tools: old.tools, usedUp: old.usedUp, ...(old.back ? { back: true } : {}), ...(old.later ? { later: old.later } : {}), ...(old.saidNo ? { saidNo: old.saidNo } : {}), ...(old.mealBack ? { mealBack: old.mealBack } : {}) }; noMeal = (old.noMeal ?? []).map(({ leftMs, at, ...x }) => ({ ...x, left: Math.min(leftMs, noMealMs()), looked: lookedMono(at) }));
    if (old.pieces === 'broken') { pUsedUp = true; log({ event: 'spend_unknown', why: 'the part of .spend.json about pieces is broken: today\'s amounts of every piece count as used up' }); }
    else if (old.pieces) { pday = new Map(Object.entries(old.pieces.day)); pUsedUp = old.pieces.usedUp; late = old.pieces.late ?? []; pway = old.pieces.way.map(({ leftMs, at, ...w }) => ({ ...w, until: performance.now() + Math.min(Math.max(0, leftMs - Math.max(0, Date.now() - (Number.isFinite(at) ? at : Date.now()))), w.offer ? OFFER_MS : wayMs()) })); } }
  else { day = fresh(why !== null); if (why) log({ event: 'spend_unknown', why: `.spend.json ${why}: today's limits count as used up` }); save(); }
  // One date, one budget, whatever the clock does (second outside review of 0.6.0, A2: a clock two days back and then right again gave the day anew).
  // A later date starts new counts, or goes on with the ones it had. Set back by one day: the counts of the later date go on. Further back: that
  // was a wrong clock, now or before, so today counts as used up. Every date
  // that was used keeps its counts, the earlier ones too (third look, N1: a clock ahead, then back past today, then right). The newest 40 are kept;
  // a date before all of them may be one that was let go, so it counts as used up.
  const roll = () => {
    const t = utcDay(), later = day.later ?? [], full = later.length >= LATER_MOST && later.every((x) => t < x.day);
    const keep = (d0) => { const d = { ...d0, usedUp: d0.usedUp || pUsedUp, ...(pday.size ? { pieces: Object.fromEntries(pday) } : {}) }; return { later: [...later.filter((x) => x.day !== t && x.day !== d.day), d].sort((a, b) => (a.day < b.day ? -1 : 1)).slice(-LATER_MOST).map(({ day: d1, crystal, food, tools, usedUp, pieces, mealBack }) => ({ day: d1, crystal, food, tools, usedUp, ...(pieces ? { pieces } : {}), ...(mealBack ? { mealBack } : {}) })) }; };
    if (t > day.day) {
      // More than one midnight at once, to a date with no counts, before one that has them: the clock was set again and may still be behind
      // (16th, 12th, 14th gave the 14th a whole budget). One midnight further is a normal new day. Only the first date after a step back (`back`):
      // else one start with the clock a year ahead would block the first day after every day off, for a year (0.6.0, third look, M1).
      const own = later.find((x) => x.day === t), again = !own && day.back === true && t > dayAfter(day.day) && later.some((x) => x.day > t);
      const { pieces, ...counts } = own ?? fresh(full || again); day = { ...counts, ...keep(day) }; pday = new Map(Object.entries(pieces ?? {})); pUsedUp = false;
      if (again) log({ event: 'spend_unknown', why: 'the clock was set back and then forward again, to a date before one that has counts: today\'s limits count as used up' }); save();
    }
    else if (day.day > dayAfter(t)) { day = { ...fresh(true), back: true, ...keep(day) }; pday = new Map(); pUsedUp = false; log({ event: 'spend_unknown', why: 'the date in .spend.json is far in the future: today\'s limits count as used up' }); save(); }
  };
  const count = (w, sign) => { day.crystal = Math.max(0, day.crystal + sign * w.cost); if (w.kind === 'food') day.food = Math.max(0, day.food + sign * w.pieces); if (w.kind === 'tool') day.tools = Math.max(0, day.tools + sign); };
  const drop = (w) => { way = way.filter((x) => x !== w); };
  // the part of the counts the City said no to: only words for the owner, no limit reads it
  const said = (w, sign) => { if (w.day !== day.day || !(w.cost > 0 || w.kind === 'food' || w.kind === 'tool')) return; const n = day.saidNo ?? { crystal: 0, food: 0, tools: 0 }; day.saidNo = { crystal: Math.max(0, n.crystal + sign * w.cost), food: Math.max(0, n.food + sign * (w.kind === 'food' ? w.pieces : 0)), tools: Math.max(0, n.tools + sign * (w.kind === 'tool' ? 1 : 0)) }; if (!day.saidNo.crystal && !day.saidNo.food && !day.saidNo.tools) delete day.saidNo; };
  const carried = (name = null) => pway.reduce((n, w) => n + (w.offer && w.day !== day.day && (name === null || w.piece === name) ? w.cost : 0), 0);   // an offer from yesterday that is still open may be taken today: it counts today too
  const pcount = (w, n) => { if (w.day !== day.day || !n) return; day.crystal = Math.max(0, day.crystal + n); pday.set(w.piece, Math.max(0, (pday.get(w.piece) ?? 0) + n)); }, pdrop = (w) => { pway = pway.filter((x) => x !== w); };
  const worst = (inv) => { const out = bagAtWorst(inv, way); for (const w of pway) for (const x of [...w.goods, { itemId: 'crystal', quantity: w.cost }]) if (out[x.itemId]) out[x.itemId] = Math.max(0, out[x.itemId] - x.quantity); return out; };
  return {
    // ---- pieces (0.7.0) ----
    /** The bag as if everything on its way had happened, the driver's own and the pieces'. */
    worst: (inv) => ({ ...worst(inv), ...(Number.isFinite(inv?.crystal) ? { crystal: inv.crystal } : {}) }),
    /** Why this piece may not spend `cost` crystal now, or null: its own day, the owner's floor and the owner's day, all at once. */
    mayPiece(name, cost, crystal, cfg) {
      roll(); const own = cfg.pieces?.[name]?.crystalPerDay ?? 0, spent = (pday.get(name) ?? 0) + carried(name), { crystalFloor, crystalPerDay } = cfg.spend, free = (Number.isFinite(crystal) ? crystal : 0) - way.reduce((n, w) => n + w.cost, 0) - pway.reduce((n, w) => n + w.cost, 0);
      if (!isCount(cost)) return 'its price is not a whole number';
      if (cantWrite && !save()) return 'what it spends can\'t be written down (.spend.json)';
      if (day.usedUp || pUsedUp) return 'it is not known what was spent today, so no piece spends before 00:00 UTC';
      if (spent + cost > own) return `it costs ${cost} crystal, and of its ${own} a day ${spent} are spent`;
      if (cost > free) return `it costs ${cost} crystal and the agent has ${Math.max(0, free)}`;
      if (free - cost < crystalFloor) return `it costs ${cost} crystal, and then the agent has less than ${crystalFloor} (your floor)`;
      if (crystalPerDay !== null && day.crystal + carried() + cost > crystalPerDay) return `it costs ${cost} crystal, and of your ${crystalPerDay} a day ${day.crystal + carried()} are spent`;
      return null;
    },
    /** Count it and write it down, before it is sent. null: it can't be written, so it is not sent. */
    beginPiece({ piece, act, cost, goods, inv, offer = false, before = null }) {
      roll(); const was = worst(inv); was.crystal = Math.max(0, (was.crystal || 0) - way.reduce((n, x) => n + x.cost, 0)); const w = { piece, act, cost, goods, offer, ...(offer ? { before, sentAt: Date.now() } : {}), state: 'sent', day: day.day, had: Object.fromEntries([['crystal', cost], ...goods.map((x) => [x.itemId, x.quantity])].filter(([, n]) => n > 0).map(([id]) => [id, was[id] || 0])) };
      w.until = pUntil(w); pcount(w, cost); pway.push(w); if (!save()) { pcount(w, -cost); pdrop(w); return null; } return w;
    },
    /** What was sent before now and may still take crystal out of the bag. */
    crystalOnWay: () => [...way, ...pway, ...late.filter((x) => dayAfter(x.day) >= utcDay())].filter((w) => w.cost > (w.told ?? 0)),
    /** `n` crystal left the bag: how much of it do these not explain? Each explains its own cost once, and an offer that is still open nothing. */
    explain(list, n) {
      const all = list.map((it) => it.late ?? it).filter((w) => w.cost > 0 && !(w.offer && w.gone === false)), isOffer = (w) => !!w.offer || late.includes(w);
      // An offer leaves the bag in one go, so it explains one gap, up to its price, and is used up by it. First what is sure: a
      // command the City confirmed, then an offer that was on the list and is gone. Then what may have happened: an exact fit first, an offer last
      const rank = (w) => (w.state === 'done' ? 0 : w.off !== undefined ? 1 : w.cost === n ? 2 : isOffer(w) ? 4 : 3);
      for (const w of [...all].sort((a, b) => rank(a) - rank(b))) { if (n <= 0) break; const x = Math.min(n, w.cost - (w.told ?? 0)); if (x > 0) { w.told = isOffer(w) ? w.cost : (w.told ?? 0) + x; n -= x; } }
      late = late.filter((x) => x.told < x.cost); save(); return n; },
    /** Is this open offer one this piece made? `terms`: what the City shows of an offer whose number it never told (then it gets that number). */
    pieceOffer(piece, id, terms = null) {
      if (terms === null) return pway.some((w) => w.offer && w.piece === piece && w.offerId === id);
      if (pway.some((w) => w.offer && w.offerId === id)) return false;
      // never one the City refused, never one that was open before this was sent, and only for 3 minutes: later it may be one the owner opened by hand (outside review of 2026-12-23, B1)
      const w = pway.find((x) => x.offer && x.piece === piece && !x.offerId && !x.refused && Array.isArray(x.before) && !x.before.includes(id) && justSent(x) && JSON.stringify(x.act.slice(1, 5).map(String)) === terms); if (!w) return false; w.offerId = id; w.state = 'offer'; onList(w, true); save(); return true;
    },
    /** Crystal that went in a piece's turn, and no price on the list explains it: counted all the same. */
    strayPiece(piece, n) { roll(); pcount({ piece, day: day.day }, n); save(); },
    /** It surely never left: off the count again. */
    unsentPiece(w) { pcount(w, -w.cost); pdrop(w); save(); },
    /** The City said no. It may still go through: it stays on the count, and on its way like an answer nobody saw. */
    refusedPiece(w) { w.refused = true; w.until = performance.now() + wayMs(); save(); },
    /** Confirmed. It stays on its way until the bag shows it; an offer stays booked until it is cancelled, or 24 hours are over. */
    settlePiece(w, offerId = null) { w.state = w.offer ? 'offer' : 'done'; if (typeof offerId === 'string') w.offerId = offerId; save(); },
    cancelledPiece(id) { const w = pway.find((x) => x.offer && x.offerId === id); if (w) { pcount(w, -w.cost); w.told = w.cost; pdrop(w); save(); } },   // told: it took nothing, so it explains nothing (B3)
    /** One look at the bag: what is seen to be gone is over. An open offer is over only when it is off the City's list as well. */
    lookPieces(inv, bagAt = Date.now()) {   // `bagAt`: when that bag was read
      if (!pway.length) return; const n = pway.length, need = (w) => [...w.goods, ...(w.cost ? [{ itemId: 'crystal', quantity: w.cost }] : [])];
      pway = pway.filter((w) => {
        if ((!w.offer || overNow(w, bagAt)) && need(w).every((x) => (inv[x.itemId] || 0) <= (w.had[x.itemId] || 0) - x.quantity)) return false;
        // Off the City's list: it is over, today's as well (it held its crystal until midnight, and a hungry agent got no meal). It stays on
        // the count of its day. This bag was read 10 s or more after that look at the list, so what a taken offer cost has left it: it explains nothing any more
        // (until then it could hide a charge until the end of the next day). One whose answer was lost may still land, and explains it then
        if (w.offer && overNow(w, bagAt)) { if (!w.offerId) letGo(w); return false; }
        if (performance.now() < w.until) return true; if (w.state === 'sent') letGo(w); return false;
      }); if (pway.length !== n) save();
    },
    /** What the City's list of open offers says of ours. `mine`: [{ id, terms }], this agent's own rows. An offer whose answer was lost gets its number
     *  here, in its first 3 minutes, when exactly one new row has its terms; later it is over when no row has them (third look at 0.7, N5). */
    offersSeen(ids, mine = null, item = null) {
      for (const w of pway) { if (!w.offer || (item !== null && ![w.act[1], w.act[3]].map(String).includes(item))) continue; if (w.offerId) { onList(w, ids.includes(w.offerId)); continue; } if (!mine) continue;
        const terms = JSON.stringify(w.act.slice(1, 5).map(String)), rows = mine.filter((x) => x.terms === terms && !(w.before ?? []).includes(x.id) && !pway.some((y) => y !== w && y.offerId === x.id));
        if (!justSent(w)) onList(w, rows.length > 0); else if (Array.isArray(w.before) && !w.refused && rows.length === 1) { w.offerId = rows[0].id; w.state = 'offer'; onList(w, true); } }
      save();
    },
    /** The answer to `trade-offers`, or to `trade-offers --item <item>`. The City lists 100 at most: a full list says what is open, not what is missing (N7). */
    offersRead(l, agent, item = null) {
      if (l?.error || !Array.isArray(l?.offers) || !pway.some((w) => w.offer)) return; const rows = l.offers.filter(isMap);
      if (l.offers.length >= 100) { const ids = rows.map((x) => String(x.offerId)); for (const w of pway) if (w.offerId && ids.includes(w.offerId)) onList(w, true); save(); return; }
      this.offersSeen(rows.map((x) => String(x.offerId)), rows.filter((x) => x.makerAgentId === agent).map((x) => ({ id: String(x.offerId), terms: JSON.stringify([x.giveItemId, x.giveQuantity, x.wantItemId, x.wantQuantity].map(String)) })), item);
    },
    /** Read the open offers, for the book. When the list is full, once more for each item ours are about (the City's own filter): a busy City must not hide that one is over (fourth look, M2). */
    async lookOffers(read, agent) {
      const l = await read('trade-offers'); this.offersRead(l, agent); if (l?.error || !(l?.offers?.length >= 100)) return;
      for (const item of [...new Set(pway.filter((w) => w.offer).map(itemOf))].slice(0, 10)) this.offersRead(await read('trade-offers', '--item', item), agent, item);
    },
    pieceToday: (name) => { roll(); return (pday.get(name) ?? 0) + carried(name); },
    /** An offer was missed on the list, and the bag that shows it is not in yet: no turn starts now, or that offer could hide a charge in it. */
    offerLeaving: () => pway.some((w) => w.offer && w.off !== undefined),
    /** The end of a turn: is each of these offers still open? Forget the last answer first. When nobody can tell now, it counts as taken: a City error
     *  never trips an honest piece. */
    async askAgain(list, read, agent) { for (const w of list) if (w.offer && w.gone === false) delete w.gone; await this.lookOffers(read, agent); },
    /** Is a look at the City's list due: for any offer that nobody saw end? While it is open, what it gives is kept aside in the bag. */
    offersOpen: () => pway.some((w) => w.offer),
    pieceLeft: (name, cfg) => { roll(); return day.usedUp || pUsedUp ? 0 : Math.max(0, Math.min((cfg.pieces?.[name]?.crystalPerDay ?? 0) - (pday.get(name) ?? 0) - carried(name), cfg.spend.crystalPerDay === null ? Infinity : cfg.spend.crystalPerDay - day.crystal - carried())); },
    /** Why this may not be sent now, or null. `crystal`: what the bag shows; what is still on its way is taken off it first. */
    may({ kind, cost = 0, pieces = 0 }, crystal, cfg) {
      roll(); const free = (Number.isFinite(crystal) ? crystal : 0) - way.reduce((n, w) => n + w.cost, 0) - pway.reduce((n, w) => n + w.cost, 0), { crystalFloor, crystalPerDay, foodPerDay, mealMax } = cfg.spend;
      if (cost > 0 || kind === 'food' || kind === 'tool') {
        if (cantWrite && !save()) return 'what it spends can\'t be written down (.spend.json), so it buys nothing';
        if (day.usedUp) return 'it is not known what was spent today, so nothing is bought before 00:00 UTC';
        if (kind === 'food' && cost > mealMax) return `it costs ${cost} crystal, more than your highest price for one meal (${mealMax}). To allow it, type: node driver.mjs spend meal ${cost}`;   // round 4 of 0.6.0
        if (cost > free) return `it costs ${cost} crystal and the agent has ${Math.max(0, free)}`;
        if (kind !== 'food' && free - cost < crystalFloor) return `it costs ${cost} crystal, and then the agent has less than ${crystalFloor} (your floor)`;
        if (crystalPerDay !== null && day.crystal + carried() + cost > crystalPerDay) return `it costs ${cost} crystal, and of your ${crystalPerDay} a day ${day.crystal + carried()} are spent`;
      }
      if (kind === 'food' && day.food + pieces > foodPerDay) return `your limit is ${foodPerDay} pieces of food a day, and ${day.food} are bought`;
      if (kind === 'tool' && day.tools + 1 > cfg.tools.perDay) return `your limit is ${cfg.tools.perDay} tool${cfg.tools.perDay === 1 ? '' : 's'} a day`;
      return null;
    },
    /** Count it and write it down, before it is sent. Returns the entry, or null when it can't be written: then it is not sent. */
    begin(x) {
      roll(); const w = { cost: 0, pieces: 0, had: {}, ...x, day: day.day, ticks: x.kind === 'sale' ? 0 : WAY_TICKS, until: performance.now() + wayMs(), looked: performance.now() };
      count(w, 1); way.push(w); if (!save()) { count(w, -1); drop(w); return null; }   // sales and quests too: a restart would not know of them (outside review of round 3, M3)
      return w;
    },
    /** It was never sent (neverSent): off the count again. */
    unsent(w) { if (w.day === day.day) count(w, -1); drop(w); save(); },
    /** The City said no to it. That is no proof: it stays on the count, and it waits like one whose end nobody saw (DRV-32, DRV-40). */
    refused(w) { if (w.saidNo) return; w.saidNo = true; said(w, 1); save(); },
    /** It is over (seen, or given up on): it stays on the count. */
    over(w, seen = false) { if (way.includes(w)) { if (seen && w.saidNo) said(w, -1); else if (w.saidNo) { letGo(w); mealKeep(w); } drop(w); save(); } },
    /** One look at the bag: what is seen to have happened is over (returned), what waited long enough is let go. A craft is looked at elsewhere. */
    look(inv, done = new Set(), only = null) {
      roll(); const seen = [], gone = [];
      for (const w of way) {
        if (only && w.kind !== only) continue;
        if (performance.now() - w.looked > gapMs()) w.blind = true; w.looked = performance.now();
        const had = (id) => w.had[id] || 0, has = (id) => inv[id] || 0;
        const there = w.kind === 'food' || w.kind === 'tool' ? has(w.id) > had(w.id) : w.kind === 'sale' ? soldSeen(w, inv)
          : w.kind === 'quest' ? done.has(w.id) || ((w.needs ?? []).length > 0 && w.needs.every((x) => had(x.itemId) - has(x.itemId) >= x.quantity)) : false;
        if (there) { if (w.saidNo) said(w, -1); seen.push(w); gone.push(w); } else if (--w.ticks <= 0 && performance.now() >= w.until && w.kind !== 'craft') { gone.push(w); letGo(w); mealKeep(w); }
      }
      if (noMeal.length) {
        const now = performance.now(); noMeal = noMeal.filter((x) => {
          const gap = now - x.looked; if (x.day !== day.day || (inv[x.id] || 0) > x.had || gap > gapMs()) return false; x.left -= gap; x.looked = now; if (x.left > 0) return true;
          if (mayBack(x)) { const b = day.mealBack ?? { crystal: 0, food: 0 }; day.mealBack = { crystal: b.crystal + x.cost, food: b.food + x.pieces }; count({ ...x, kind: 'food' }, -1); said({ ...x, kind: 'food' }, -1); } return false;
        }); save();   // each look is written down: after a restart the time without looks is known
      }
      if (way.length) { way = way.filter((w) => !gone.includes(w)); save(); }   // the looks count too, over a restart (`--once` again and again)
      return seen;
    },
    /** Does a refused meal wait to come off the count? Then the bag is looked at during a turn of a piece too: a long turn would be a gap, and the meal stayed on for the day (outside review of 0.7, second look). */
    mealWaits: () => noMeal.length > 0 || way.some((w) => w.kind === 'food' && w.saidNo),
    /** Can what is sent be written down? Tried again at every look. */
    writable: () => !cantWrite || save(),
    waited: (w) => w.ticks <= 0 && performance.now() >= w.until,
    still: (w) => { w.until = performance.now() + wayMs(); w.ticks = WAY_TICKS; },
    find: (kind, id = null) => way.find((w) => w.kind === kind && (id === null || w.id === id)) ?? null,
    all: () => way,
    today: () => { roll(); return { ...day, ...(cantWrite ? { usedUp: true } : {}) }; },
  };
}

// ---------- food, tools, crafts and quests: the rules, with no City in them (0.6.0) ----------
/** The shops that sell `id` for crystal, cheapest first: [{ name, itemId, batch, pieces }]. Only offers whose price and number are known. */
export function sellersOf(id, merchants) {
  return merchants.filter((m) => m.offer?.acceptsItemId === 'crystal' && m.offer.paysItemId === id).map((m) => { const t = tradeOf(m); return { name: t.name, itemId: t.itemId, batch: t.batch, pieces: t.pays }; })
    .filter((t) => t.itemId === 'crystal' && Number.isSafeInteger(t.batch) && t.batch > 0 && Number.isSafeInteger(t.pieces) && t.pieces > 0).sort((a, b) => a.batch - b.batch);
}
/** The meal to buy: the most hunger restored for each crystal among the offers that `may` allows; { offer, id } or { why } (why not), or null with no food on sale. */
export function bestMeal(merchants, food, restore, may = () => null) {
  const all = food.flatMap((id) => sellersOf(id, merchants).map((t) => ({ id, ...t, gives: restore.get(id) }))).filter((t) => !(t.gives !== undefined && !(t.gives > 0)));
  if (!all.length) return null;
  const known = all.filter((t) => t.gives > 0), from = known.length ? known : all, value = (t) => (known.length ? (t.gives * t.pieces) / t.batch : 0);
  let why = null; const ok = [...from].sort((a, b) => a.batch - b.batch).filter((t) => { const no = may({ kind: 'food', cost: t.batch, pieces: t.pieces }); if (no) why ??= no; return !no; }).sort((a, b) => value(b) - value(a) || a.batch - b.batch);   // why: the cheapest refused offer's

  return ok.length ? ok[0] : { why };
}
/** The sources of the plan (jobs, and the blocks of the schedule), or null: any source (a gather with no jobs takes what is open). */
export function planSources(cfg) {
  const parts = cfg.schedule?.some((b) => b.mode !== 'piece') ? cfg.schedule.filter((b) => b.mode === 'gather').map((b) => b.jobs) : [cfg.jobs];
  return parts.some((x) => !x.length) ? null : new Set(parts.flat());
}
/** The tool to buy now, or null. `rows`: the sources as the City listed them, with the tools each one can use ([id, bonus]). */
export function toolBuy({ rows, inv, merchants, cfg, may, notes = [] }) {
  const plan = planSources(cfg);
  for (const id of cfg.tools.buy) {
    if ((inv[id] || 0) > 0) continue;
    const no = (why) => { notes.push(`not buying ${id}: ${why}`); };
    const fit = rows.filter((r) => (!plan || plan.has(r.id)) && r.tools?.some(([t]) => t === id));
    if (!fit.length) { no('no place in the plan can use it'); continue; }
    if (!fit.some((r) => { const bonus = r.tools.find(([t]) => t === id)[1]; return !r.tools.some(([t, b]) => t !== id && (inv[t] || 0) > 0 && b >= bonus); })) { no('the agent carries one that is as good or better'); continue; }
    const [t] = sellersOf(id, merchants); if (!t) { no('no shop sells it now'); continue; }
    if (t.batch > cfg.tools.maxCrystal) { no(`it costs ${t.batch} crystal now, and your highest price is ${cfg.tools.maxCrystal}`); continue; }
    const stop = may({ kind: 'tool', cost: t.batch }); if (stop) { no(stop); continue; }
    return { act: ['trade', t.name, t.itemId, t.batch], why: `the agent has no ${id}: buying one for ${t.batch} crystal`, buys: id, spend: { kind: 'tool', id, cost: t.batch } };
  }
  return null;
}
const needRows = (a) => (Array.isArray(a) && a.every((x) => typeof x?.itemId === 'string' && x.itemId && Number.isSafeInteger(x.quantity) && x.quantity > 0) ? a.map((x) => ({ itemId: x.itemId, quantity: x.quantity })) : null);
const sumOf = (rows, id) => rows.filter((x) => x.itemId === id).reduce((n, x) => n + x.quantity, 0);
/** What one batch of a recipe takes and gives, from `definition recipe`; null when it can't be known. `most`: the batches that fit in 5 minutes. */
export function recipeNeeds(def) {
  const inputs = needRows(def?.inputs), outputs = needRows(def?.outputs) ?? []; if (!inputs) return null;
  return { inputs, outputs, crystal: sumOf(inputs, 'crystal'), most: Number.isFinite(def.workTicks) && def.workTicks > 0 ? Math.max(1, Math.floor(600 / def.workTicks)) : 1 };
}
/** How many batches to send now: { n } or { n: 0, why }. */
export function craftSize({ row, needs, left, may = () => null }) {
  if (!needs) return { n: 0, why: 'the City did not show what the recipe needs', unknown: true };
  if (!row || row.failureReason) return { n: 0, why: plainOut(row?.failureReason, 160) || 'the City does not offer it now' };
  let n = Math.min(left, Number.isInteger(row.craftableBatches) ? row.craftableBatches : 0, needs.most, CRAFT_BATCHES), why = 'the bag has not enough for one more';
  if (needs.crystal > 0) while (n > 0 && (why = may({ kind: 'craft', cost: n * needs.crystal }))) n--;
  return n > 0 ? { n } : { n: 0, why };
}
/** The ready quests in a `progression` answer. */
/** The bag as if everything on its way had happened already: what may still be sold or given away is counted on this one (DRV-40). */
export function bagAtWorst(inv, way) {
  const out = { ...inv };
  for (const w of way) for (const [id, n] of w.kind === 'sale' ? [[w.id, w.qty]] : (w.kind === 'quest' ? w.needs ?? [] : w.kind === 'craft' ? (w.inputs ?? []).map((x) => ({ ...x, quantity: x.quantity * w.n })) : []).map((x) => [x.itemId, x.quantity])) {
    if (out[id]) out[id] = Math.max(0, out[id] - n);   // all of it: a piece that is gone may have been eaten (outside review of round 3, L3)
  }
  return out;
}
export const readyQuests = (pr) => (Array.isArray(pr?.capabilities?.quests) ? pr.capabilities.quests.filter((q) => isPlainId(q?.questId) && !q.failureReason && q.completed !== true) : []);
/** May this quest take what it needs? { crystal, needs } or { no: why }. The owner's floors through spareOf, as in every sale. */
export function questTakes(def, inv, { cfg, food, inputs = new Set() }) {
  const needs = needRows(def?.requirements); if (!needs?.length) return { no: 'what it needs could not be read' };
  const keep = new Set(cfg.keep), rule = cfg.sell && cfg.sell !== 'never' ? cfg.sell : null, isFood = new Set(food); let foodSpare = rule ? Math.max(0, count(inv, food) - rule.keepFood) : 0;
  for (const id of new Set(needs.map((x) => x.itemId))) {
    const n = sumOf(needs, id), have = inv[id] || 0; if (id === 'crystal') continue;
    if (have < n) return { no: `it needs ${n} ${id} and the agent has ${have}` };
    if (keep.has(id)) return { no: `it takes ${n} ${id}, and you keep all of it` };
    if (inputs.has(id)) return { no: `it takes ${n} ${id}, and a craft block needs that` };
    if (spareOf(id, have, { keep, keepAtLeast: cfg.keepAtLeast }) < n) return { no: `it takes ${n} ${id}, and you keep ${cfg.keepAtLeast[id]}` };
    if (isFood.has(id)) { if (foodSpare < n) return { no: `it takes ${n} ${id}, and that is food you keep` }; foodSpare -= n; }
  }
  return { needs, crystal: sumOf(needs, 'crystal') };
}
/** The part of a City answer a decision needs is not there: its name, or null. Such an answer is unknown: never empty, zero or "not hungry". */
export function lacksPart(what, v) {
  if (what === 'context') return isMap(v?.agent) ? null : 'agent';
  if (what === 'needs') return typeof v?.hunger?.state === 'string' && v.hunger.state ? null : 'hunger.state';
  if (what === 'inventory') return isMap(v?.items ?? v?.inventory) ? null : 'the list of items';
  if (what === 'merchants') return Array.isArray(v?.merchants) ? null : 'the list of merchants';
  if (what === 'progression') return Array.isArray(v?.capabilities?.sources) ? null : 'capabilities.sources';
  return null;
}

// ---------- the pure part: given what the City said, what one thing do we do? ----------
const count = (inv, ids) => ids.reduce((n, id) => n + (inv[id] || 0), 0);
/** What counts as food: the owner's list when set; otherwise the City's own list (inventory's foodItemIds) and whatever food stalls sell. */
export function foodIds(cfg, merchants, invFood = []) {
  if (cfg.food.length) return cfg.food;
  const city = Array.isArray(invFood) ? invFood.filter(isPlainId) : [];
  // food outlets sell something for crystal; whatever they sell is food
  return [...new Set([...city, ...merchants.filter((m) => m.source === 'outlet' && m.offer?.acceptsItemId === 'crystal').map((m) => m.offer.paysItemId)])];
}
/** The City keeps 3 % of every sale (SALE_FEE_PERMILLE = 30 in its skill, from 2026-12-04): what `lots` batches really pay. */
export const SALE_FEE_PERMILLE = 30;
export const netAfterFee = (lots, pays) => Math.floor((lots * pays * (1000 - SALE_FEE_PERMILLE)) / 1000);
// the City says: copy merchantName, itemId and quantity from the offer's own `trade` object when it has one
const tradeOf = (m) => ({ name: m.trade?.merchantName ?? m.name, itemId: m.trade?.itemId ?? m.offer.acceptsItemId, batch: Number(m.trade?.quantity ?? m.offer.acceptsQuantity), pays: Number(m.offer?.paysQuantity) });
/**
 * One sale, or null: whole batches of one item, to a buyer that pays crystal, never an item in `keep`, never food below the reserve
 * (`foodSpare` food items may go), and never a sale that pays nothing after the fee. `first` is tried first (the heaviest item); `over`
 * (the sell rule) leaves alone any item with that many or fewer.
 */
/** The shop that pays the most crystal per item for `id` (ties: the City's order), or null. Only one whose price and batch are known. */
export function bestBuyer(id, merchants) {
  const rate = (m) => { const t = tradeOf(m); return t.pays / t.batch; };
  return merchants.filter((m) => { if (m.offer?.acceptsItemId !== id || m.offer.paysItemId !== 'crystal') return false; const t = tradeOf(m); return t.itemId === id && Number.isInteger(t.batch) && t.batch > 0 && Number.isFinite(t.pays) && t.pays > 0; })
    .reduce((b, m) => (!b || rate(m) > rate(b) ? m : b), null);
}
/** How many of `id` the settings leave free to go: none of a kept item or crystal, only what is above its floor. The one place that
 *  knows the owner's floors, for every sale (and for anything later that gives items away). Food has its own reserve on top. */
export const spareOf = (id, have, { keep, keepAtLeast = {} }) => (keep.has(id) ? 0 : Math.max(0, have - (Object.hasOwn(keepAtLeast, id) ? keepAtLeast[id] : 0)));
export function sale(inv, merchants, keep, first, { foodSet = new Set(), foodSpare = 0, over = 0, line = over, keepAtLeast = {} } = {}) {
  const order = [first, ...Object.keys(inv).sort((a, b) => inv[b] - inv[a] || a.localeCompare(b))].filter((id, i, xs) => id && !keep.has(id) && xs.indexOf(id) === i);
  for (const id of order) {
    const have = inv[id] || 0;
    if (have <= over) continue;
    // the buyer that pays the most crystal per item (the City's own sell behaviour picks the same way); ties keep the list's order
    // only a buyer whose price is known (review 6) and whose trade sends this very item (review 7: the item sent is the one checked)
    const buyer = bestBuyer(id, merchants);
    if (!buyer) continue;
    const t = tradeOf(buyer), free = spareOf(id, have, { keep, keepAtLeast }), may = foodSet.has(id) ? Math.min(free, foodSpare) : free;
    if (have <= line && may <= over) continue;   // the half line of the same trip: not for the few that came in above a floor since the last sale
    const lots = Math.floor(may / t.batch), qty = lots * t.batch;
    const net = netAfterFee(lots, t.pays);
    if (qty > 0 && net >= 1) return { act: ['trade', t.name, t.itemId, qty], qty, id, net };
  }
  return null;
}
/** The next sale of a `sell-now` round, or null: any item not tried yet, above what the settings keep, whatever the sell line says. */
export function sellNowSale(s, cfg, tried = new Set()) {
  if (cfg.sell === 'never') return null;
  const inv = s.inventory?.items || s.inventory?.inventory || {}, merchants = s.merchants?.merchants || [], food = foodIds(cfg, merchants, s.inventory?.foodItemIds), rule = cfg.sell ?? null;
  return sale(inv, merchants, new Set([...cfg.keep, 'crystal', ...tried, ...(rule ? [] : food)]), null, { keepAtLeast: cfg.keepAtLeast, foodSet: new Set(food), foodSpare: rule ? Math.max(0, count(inv, food) - rule.keepFood) : 0 });
}
export function decide(s, cfg) {
  const agent = s.context?.agent || {};
  const inv = s.inventory?.items || s.inventory?.inventory || {};
  const hunger = s.needs?.hunger?.state || 'normal';
  const load = s.inventory?.load || {};
  const merchants = s.merchants?.merchants || [];
  const food = foodIds(cfg, merchants, s.inventory?.foodItemIds);
  const never = cfg.sell === 'never', noSell = cfg.noSell || never, rule = never ? null : cfg.sell ?? null;
  // with no sell rule, food is never sold (as before 0.5.0); with one, food above the rule's reserve may be
  const keep = new Set([...cfg.keep, 'crystal', ...(rule ? [] : food)]);
  const sellOpts = { keepAtLeast: cfg.keepAtLeast, foodSet: new Set(food), foodSpare: rule ? Math.max(0, count(cfg.worst ?? inv, food) - rule.keepFood) : 0 };
  const bag = cfg.worst ?? inv;                // what is on its way counts as gone already: only for what may be sold
  const fee = (x) => ` for about ${x.net} crystal after the City's 3 % fee`;
  if (agent.activeModule?.locksCommonActions) return { wait: 'an event has the agent; only event actions are allowed' };
  const onJob = agent.isPerformingJob === true;
  // a gather block while profession work runs: the City may start each work cycle as soon as the last ends, so the agent is never seen
  // idle; stop the work (the cycle under way may be cut short), and the next tick gathers (review M3). Not when the job running is the
  // block's own gather: since 2026-12-09 a gather can show as a job, and stopping it would undo it every other tick (0.5.0)
  if (agent.activeAction && onJob && cfg.scheduled && ['gather', 'craft'].includes(cfg.mode) && !cfg.ownJob && !cfg.jobByUs) return { act: ['stop-work'], why: `${cfg.blockName} is a ${cfg.mode} block: stopping the profession work first` };
  // the stuck check (0.5.0) restarts a job that has brought nothing for a long time
  if (cfg.unstick && onJob) return { act: ['stop-work'], why: `stuck: ${cfg.unstick}; stopping the job so the next tick starts it again` };
  // mid-action (walking, one gather, a trade on its way): any new action would replace it, so wait for it to finish
  if (agent.activeAction && !onJob && !cfg.unstick && !(cfg.dropWalk && agent.activeAction.kind === 'move_to') && !(cfg.dropCraft && agent.activeAction.kind === 'craft')) return { wait: `mid-action (${agent.activeAction.kind || 'busy'})` };   // stuck, or the walk of a `go` that is over (0.6.0): the next job replaces it
  // from here on the agent is idle or on a profession job. Since 2026-12-08 a trade sells where the agent stands while its job keeps
  // running, so eating and selling no longer wait for a job to end (a job never ends by itself, so waiting would be for ever)
  if (hunger !== 'normal') {
    if (count(inv, food) > 0) return { act: ['eat'], why: `hunger ${hunger}, carrying food` };
    const crystal = inv.crystal || 0;
    // the most food for the crystal, inside the owner's limits for a day (0.6.0). `may` says why not; a meal may go below the crystal floor
    const poor = (x) => (x.cost > crystal ? 'poor' : null), may = cfg.may ?? (() => null), meal = cfg.mealOnWay ? null : bestMeal(merchants, food, cfg.restore ?? new Map(), (x) => poor(x) ?? may(x));
    if (meal?.batch && cfg.mealAsk) return { wait: cfg.mealAsk };
    if (meal?.batch) return { act: ['trade', meal.name, meal.itemId, meal.batch], why: `hunger ${hunger}, no food, buying ${meal.id}`, buys: meal.id, spend: { kind: 'food', id: meal.id, cost: meal.batch, pieces: meal.pieces } };
    const limit = cfg.mealOnWay ? 'a meal is on its way' : meal?.why && bestMeal(merchants, food, cfg.restore ?? new Map(), poor)?.batch ? meal.why : null;   // the crystal is there, the owner's limit is not
    if (limit) s.foodLimit = limit;
    if (cfg.mealHold) return { wait: cfg.mealHold };
    if (limit) s.notes.push(`hunger ${hunger} and no food: ${limit}`);
    const sell = noSell || limit ? null : sale(bag, merchants, keep, load.heaviestItem, sellOpts);
    if (sell) return { act: sell.act, why: `hunger ${hunger}, no food, selling ${sell.qty} ${sell.id}${fee(sell)} to pay for food` };
    if (!limit) s.notes.push(`hunger ${hunger} but no food, no affordable seller and ${never ? 'the settings say "sell": "never", so no crystal comes in: sell something by hand, or type node driver.mjs sell 100' : 'nothing to sell; working to earn'}`);
  }
  if (load.state === 'overburdened' && never) return { wait: 'overburdened, and the settings say "sell": "never": empty the bag by hand, or type node driver.mjs sell 100' };
  if (load.state && load.state !== 'normal' && !noSell) {
    const sell = sale(bag, merchants, keep, load.heaviestItem, sellOpts);
    if (sell) return { act: sell.act, why: `load ${load.state}, selling ${sell.qty} ${sell.id}${fee(sell)}` };
    if (load.state === 'overburdened') return { wait: 'overburdened and nothing sellable outside the keep list; not gathering more' };
    s.notes.push(`load ${load.state} but nothing sellable outside the keep list`);
  }
  // the sell rule: anything over the line goes, in one trip (a sale just made lowers the line to half, so the rest of the bag goes in
  // the same trip; fishers and scavengers walk to a buyer since 2026-12-09, loggers, miners and hackers sell at their job site)
  if (rule && !noSell) {
    const line = cfg.sellRound ? Math.max(1, Math.floor(rule.over / 2)) : rule.over;
    const sell = sale(bag, merchants, keep, null, { ...sellOpts, over: line, line: rule.over });
    if (sell) return { act: sell.act, why: `sell rule: ${inv[sell.id]} ${sell.id} is over ${line}${cfg.sellRound ? ' (half the line: same trip)' : ''}, selling ${sell.qty}${fee(sell)}` };
  }
  // profession work keeps going between cycles. With a schedule, a gather block replaces it (any other accepted action stops it, the City
  // says); without one, the driver leaves work it didn't start running, as before. A gather job this driver started is replaced when it is
  // no longer the plan: a work block, or jobs the owner changed (review 1 of 0.5.0)
  const replacing = onJob && !cfg.ownJob && ((cfg.scheduled && ['gather', 'craft'].includes(cfg.mode)) || cfg.jobByUs);
  if (onJob && !replacing) return { wait: 'already working', free: true };
  if (replacing && ['work', 'craft'].includes(cfg.mode)) return { act: ['stop-work'], why: `the gather job the driver started (${cfg.ownSource}) is not the plan now: stopping it, then profession work${cfg.scheduled ? ` (${cfg.blockName})` : ''}` };
  if (cfg.mode === 'craft') {            // a craft block, or the `craft` command: a few batches at a time, so the agent eats in between and `back` is quick
    if (cfg.craftOnWay) return { wait: `the last craft of ${cfg.recipe} may still be on its way` };
    const row = (s.progression?.capabilities?.recipes ?? []).find((r) => r?.recipeId === cfg.recipe), size = craftSize({ row, needs: cfg.needs, left: cfg.batchesLeft ?? CRAFT_BATCHES, may: cfg.may });
    if (!size.n) return { wait: `can't make ${cfg.recipe} now: ${size.why}`, free: true, noCraft: size.why, unknown: !!size.unknown, hiddenRow: !row };
    return { act: ['craft', cfg.recipe, size.n], why: `${size.n} batch${size.n === 1 ? '' : 'es'} of ${cfg.recipe} (${cfg.blockName})`, spend: { kind: 'craft', id: cfg.recipe, cost: size.n * cfg.needs.crystal, n: size.n, inputs: cfg.needs.inputs, outputs: cfg.needs.outputs } };
  }
  if (cfg.mode === 'work') return { act: ['work'], why: cfg.scheduled ? `profession work (${cfg.blockName})` : 'profession work' };
  const sources = s.progression?.capabilities?.sources || [];
  const open = sources.filter((x) => !x.failureReason);
  let pick = null, hidden = null, shutBy = [];
  if (!cfg.jobs.length) pick = open[0];
  for (const id of cfg.jobs) {
    const x = sources.find((y) => y.sourceId === id);
    if (x && !x.failureReason) { pick = x; break; }
    // not in the list at all: the City's progression leaves out rows it won't show (since 2026-12-09 each agent keeps its own spot, and a
    // spot can be missing for a while). Ask the City directly now and then, instead of giving the job up (0.5.0)
    if (!x && cfg.hiddenOk?.has(id)) { hidden = id; break; }
    if (x) shutBy.push(plainOut(x.failureReason, 80));
    s.notes.push(`skipped ${id}: ${x ? x.failureReason : 'not offered to this agent right now (the driver asks the City again every few ticks)'}`);
  }
  const tail = `${cfg.scheduled ? ` (${cfg.blockName})` : ''}${replacing ? '; this replaces the profession work the agent was doing' : ''}`;
  // the job the driver started is still the one to do (the list changed, not the pick): keep it, don't restart it
  if (replacing && cfg.jobByUs && (hidden ?? pick?.sourceId) === cfg.ownSource) return { wait: 'already working', adopt: true, free: true };
  if (hidden) return { act: ['gather', hidden], why: `job ${hidden}${tail}: not in the City's list just now, so asking the City directly`, hidden: true };
  return pick ? { act: ['gather', pick.sourceId], why: `job ${pick.sourceId}${tail}` } : { wait: 'no job is open to this agent right now', free: true, ...(cfg.jobs.length && shutBy.length === cfg.jobs.length ? { closed: shutBy[0] } : {}) };   // closed: every one of them, as the City says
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
  // the lease (0.6.0): a runner that waits (at a gate, for the feed) only reads, and reads don't renew it. When it was renewed, by both clocks
  let leaseWall = 0, leaseMono = 0, leaseTtl = LEASE_TTL_MS, noBeat = false, nextBeat = 0;
  const leaseAge = () => Math.max(Date.now() - leaseWall, performance.now() - leaseMono), renewed = (wall, mono) => { leaseWall = wall; leaseMono = mono; };
  g.requestStop = (why) => { g.stop ||= why; };
  g.lose = (r) => { g.stop = 'control'; g.connected = false; log({ event: 'control_lost', error: String(r?.error || '').slice(0, 200), note: 'not reconnecting: something else may be driving this agent' }); };
  const connectOnce = async () => {
    const wall = Date.now(), mono = performance.now(), c = await city('connect', agentId);
    if (c.error) {
      g.connectErr = c; log({ event: 'connect_failed', error: c.error }); if (isControlLost(c)) g.lose(c);
      else if (c.ambiguous && !dryRun) await unclearConnect(c);
      return false;
    }
    g.connected = true; g.unclear = g.leaseRanOut = false; log({ event: 'connected' });
    leaseTtl = c.lease?.leaseTtlMs > 0 && Number.isFinite(c.lease.leaseTtlMs) ? c.lease.leaseTtlMs : LEASE_TTL_MS; renewed(wall, mono);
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
    const wall = Date.now(), mono = performance.now();
    let r = await city(...args);
    if (!r.error) renewed(wall, mono);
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
    if (isLeaseLost(r)) { g.connected = false; g.leaseRanOut = true; log({ event: 'lease_lost', error: r.error, note: 'the next tick reconnects, once' }); }
    return r;
  };
  /** Ask the City to renew the lease. Our own lease that ran out only marks us disconnected: the caller's loop reconnects on its next tick, in order
   *  with its pause and its finish. "No longer active" before its time stops the runner, as on a move. */
  g.beat = async () => {
    if (dryRun || !g.connected || g.pausedFor || sendBlocked()) return;
    const wall = Date.now(), mono = performance.now(), r = await city('heartbeat');
    if (!r.error) { renewed(wall, mono); return; }
    if (g.pausedFor || g.stop) return;
    if (isLeaseLost(r) || (leaseAge() >= leaseTtl && (isLeaseGone(r) || isNoCommand(r)))) { g.connected = false; g.leaseRanOut = true; log({ event: 'lease_lost', error: r.error, note: 'the next tick reconnects, once' }); }
    else if (isControlLost(r)) g.lose(r);
    else if (isNoCommand(r)) noBeat = true;
    else { nextBeat = performance.now() + (isRateLimited(r) ? RATE_LIMIT_WAIT_MS : BEAT_RETRY_MS); log({ event: 'heartbeat_failed', error: String(r.error).slice(0, 200) }); }
  };
  /** Call often, also while waiting: it sends a heartbeat only when nothing has renewed the lease for a while. */
  g.keepLease = async () => { if (!noBeat && performance.now() >= nextBeat && leaseAge() >= Math.min(BEAT_MAX_MS, leaseTtl / 5)) await g.beat(); };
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

// ---------- owner commands (0.4.0): `setup` writes driver.json from a numbered menu; `update` checks and installs the latest ----------
// Both are for owners who don't edit code or JSON (an outside Windows user, 2026-12-09: "jobs": [] made his agent switch between two
// spots, and his City skill was two months old because the City's own update needs an unzip program Windows doesn't have).
// Plain ASCII on the console, so PowerShell and macOS Terminal show the same thing. Nothing here ever connects to the agent.
const plainOut = (v, n = 120) => String(v ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
/** A file or folder name as it can be typed in PowerShell, cmd and Terminal. */
const quoted = (s) => (/^[\w.\\/:~-]+$/.test(s) ? s : `"${s}"`);
const stampNow = () => new Date().toISOString().replace(/[:.]/g, '-');   // no ':' in a file name on Windows
/** progression's sources as plain rows { id, skill, level, open, why }: plain ids only, at most 300. */
const toolRows = (a) => (Array.isArray(a) ? a.filter((t) => isPlainId(t?.itemId)).slice(0, 10).map((t) => [t.itemId, Number.isFinite(t.outputBonusBasisPoints) ? t.outputBonusBasisPoints : 0]) : []);
export function sourceRows(pr) {
  const rows = [];
  for (const x of pr?.capabilities?.sources ?? []) {
    if (!isPlainId(x?.sourceId)) continue;
    rows.push({ id: x.sourceId, skill: typeof x.skill === 'string' && plainOut(x.skill, 30) ? plainOut(x.skill, 30) : 'other', level: Number.isFinite(x.requiredLevel) ? x.requiredLevel : null, open: !x.failureReason, ...(x.failureReason ? { why: plainOut(x.failureReason, 40) } : {}),
      ...(Number.isFinite(x.level) ? { have: x.level } : {}), ...(toolRows(x.usableTools).length ? { tools: toolRows(x.usableTools) } : {}) });   // for tools (0.6.0): the agent's level, and [tool id, bonus]
    if (rows.length >= 300) break;
  }
  return rows;
}
/** The rows by skill (skills sorted), open ones highest level first: the order `sources` prints and `setup` numbers. */
export function sourcesBySkill(rows) {
  const by = new Map();
  for (const r of rows) { if (!by.has(r.skill)) by.set(r.skill, []); by.get(r.skill).push(r); }
  return [...by].sort((a, b) => a[0].localeCompare(b[0])).map(([skill, xs]) => ({ skill, open: xs.filter((x) => x.open).sort((a, b) => (b.level ?? 0) - (a.level ?? 0)), shut: xs.filter((x) => !x.open) }));
}
/** The settings a new driver.json starts from: the same as scripts/driver.example.json. */
export const EXAMPLE_CONFIG = { skillDir: '../midnight-city-direct-control', agentId: '', mode: 'gather', jobs: [], keep: [], food: [], sell: { over: 100 }, tickSeconds: 60, maxRunHours: 24,
  words: { enabled: false, url: 'http://127.0.0.1:11434/api/chat', model: '', everyMinutes: 60, apiKeyEnv: '', timeoutSeconds: 30 } };
/** A folder as an owner pastes it: quotes off (PowerShell's "Copy as path" adds them), \ turned into /, a trailing / off. A path to the
 *  City's SKILL.md, or to its scripts folder or helper, means the skill folder. */
export function plainPath(text) {
  let p = String(text ?? '').trim().replace(/^(["'])(.*)\1$/, '$2').trim().replace(/\\/g, '/');
  p = p.replace(/\/scripts\/mcity-control\.mjs$/i, '').replace(/\/SKILL\.md$/i, '').replace(/\/scripts\/?$/i, '');
  p = p.length > 1 ? p.replace(/\/+$/, '') : p;
  return /^[A-Za-z]:$/.test(p) ? `${p}/` : p;   // C:\ is the drive's top folder; a bare C: would mean the current folder on C
}
const helperOf = (dir, skillDir) => path.join(path.resolve(dir, home(skillDir)), 'scripts', 'mcity-control.mjs');
/** The sell rule in plain words (from checkSell's answer). */
/** The food reserve the settings have now, to keep it when only the sell line changes. */
const foodReserve = (v) => { try { const s = checkSell(v); return s && s !== 'never' && v.keepFood !== undefined ? { keepFood: s.keepFood } : {}; } catch { return {}; } };
export const describeSell = (v) => (v === 'never' ? 'never: it sells nothing' : v ? `anything over ${v.over} (keeping at least ${v.keepFood ?? SELL_KEEP_FOOD} food)` : 'only when the bag is full');
/** What the driver will do, in one plain sentence, from a config (raw or checked). */
const blockDoes = (b) => ((b.mode ?? 'gather') === 'work' ? 'profession work' : b.mode === 'piece' ? `the piece ${plainOut(b.piece, 30)}` : b.mode === 'craft' ? `craft ${plainOut(b.recipe, 60)}` : `gather ${(b.jobs ?? []).join(' or ') || 'the first open source'}`);
export function describePlan(c) {
  if (Array.isArray(c?.schedule) && c.schedule.length) return `a schedule that loops: ${c.schedule.map((b, i) => `${b.name ? `"${b.name}"` : `block ${i + 1}`} ${blockDoes(b)} for ${b.minutes} min`).join(', then ')}`;
  if (c?.mode === 'work') return 'its profession work, all the time';
  const jobs = Array.isArray(c?.jobs) ? c.jobs : [];
  if (jobs.length) return `gather ${jobs[0]} all the time${jobs.length > 1 ? ` (if it is closed: ${jobs.slice(1).join(', then ')})` : ''}`;
  return 'no job chosen: it takes the first open source each tick, so it can switch between spots';
}
/** Was this lock made before the computer last started? Then its process number is another program's by now. status.json must be as old: a clock
 *  that was put right makes a lock look old too, but a driver that lives writes its status at every tick. */
function beforeBoot(dir, l) {
  const boot = Date.now() - os.uptime() * 1000 - 60_000, at = Date.parse(l?.at); if (!(at < boot)) return false;
  let st = null; try { st = JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8')); } catch { return true; }
  return !(Date.parse(st?.at) >= boot);
}
/** Is a driver running from this folder? Its pid, from status.json, when that process is alive and wrote lately; otherwise null. */
export function runningDriver(dir, now = Date.now(), { alive = pidAlive } = {}) {
  try { const l = JSON.parse(fs.readFileSync(path.join(dir, 'driver.lock'), 'utf8')); if (Number.isInteger(l?.pid) && alive(l.pid) && !beforeBoot(dir, l)) return l.pid; } catch { /* no lock */ }
  let st = null; try { st = JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8')); } catch { return null; }
  if (!st || typeof st !== 'object' || st.state === 'stopped' || !alive(st.pid) || beforeBoot(dir, st)) return null;
  const tick = (Number(st.tickSeconds) || 60) * 1000;
  return now - Date.parse(st.at) > 3 * tick + 120_000 ? null : st.pid;
}
/** Take driver.lock (create-only). Returns null when this process holds it, else the pid of the live driver that does. */
export function takeDriverLock(file, { pid = process.pid, alive = pidAlive, staleMs = Infinity, strict = false } = {}) {
  // strict (the settings lock): an error that is not "the lock is there" is never taken for "you have it"; it is returned as "error CODE"
  // staleMs: a lock older than this is left behind, whoever made it
  // the lock is written whole to a temp file first, then linked into place (a link fails if the lock exists), so a second driver never
  // reads a half-written lock and takes it for an old one (held-out DRV-25, 12-09: two started in the same millisecond both connected)
  const tmpLock = `${file}.${pid}.tmp`;
  try {
    for (let i = 0; i < 2; i++) {
      fs.writeFileSync(tmpLock, JSON.stringify({ pid, at: new Date().toISOString(), id: crypto.randomBytes(6).toString('hex') }) + '\n');
      try { fs.linkSync(tmpLock, file); return null; } catch (e) {
        if (e.code !== 'EEXIST') {   // no hard links here (some file systems): create-only instead
          try { fs.writeFileSync(file, fs.readFileSync(tmpLock), { flag: 'wx' }); return null; } catch (e2) { if (e2.code !== 'EEXIST') return strict ? `error ${e2.code}` : null; }   // a folder we can't lock in: the status.json check stands
        }
      }
      let l = null, young = false, old = false, text = null;
      try { const age = Date.now() - fs.statSync(file).mtimeMs; young = age < 10_000; old = age > staleMs; text = fs.readFileSync(file, 'utf8'); l = JSON.parse(text); } catch { /* unreadable */ }
      if (!old && l && Number.isInteger(l.pid) && l.pid !== pid && alive(l.pid) && !(path.basename(file) === 'driver.lock' && beforeBoot(path.dirname(file), l))) return l.pid;
      if (!l && young) return 'another driver';   // just made, not readable yet: someone else is starting now
      if (text === null) continue;   // gone meanwhile: try again
      const broke = breakLock(file, text); if (broke !== true) return broke;
    }
    return strict ? 'another command' : 'another driver';   // others were faster, twice
  } finally { try { fs.rmSync(tmpLock, { force: true }); } catch { /* best effort */ } }
}
/** Remove a lock that was left behind, when it still holds `text`. Only one process can: the marker's name comes from that text (each lock
 *  has its own random id), so a slow second process never removes the new lock of a fast first one (outside review of 0.6.0, H1). */
function breakLock(file, text) {
  const mark = `${file}.${crypto.createHash('sha256').update(text).digest('hex').slice(0, 12)}.old`;
  try { if (Date.now() - fs.statSync(mark).mtimeMs > 60_000) fs.rmSync(mark, { force: true }); } catch { /* no marker */ }   // its maker died at that very moment
  try { fs.writeFileSync(mark, '', { flag: 'wx' }); } catch { return 'another program'; }
  try { if (fs.readFileSync(file, 'utf8') === text) fs.rmSync(file, { force: true }); return true; } catch (e) { return e.code === 'ENOENT' ? true : 'another program'; } finally { try { fs.rmSync(mark, { force: true }); } catch { /* best effort */ } }
}
export function dropDriverLock(file, pid = process.pid) {
  try { const l = JSON.parse(fs.readFileSync(file, 'utf8')); if (l?.pid === pid) fs.rmSync(file, { force: true }); } catch { /* gone already */ }
}
/** Rename, retried for a few seconds: on Windows an antivirus or indexer can hold a file for a moment (EPERM, EBUSY, EACCES). */
/** Two names, one file? (Race.json and race.json on a disk where letter case does not count.) */
function sameFile(a, b) { try { const x = fs.statSync(a, { bigint: true }), y = fs.statSync(b, { bigint: true }); return x.ino === y.ino && x.dev === y.dev; } catch { return false; } }
export function renameRetry(from, to) {
  for (let i = 0; ; i++) {
    try { return fs.renameSync(from, to); } catch (e) {
      if (i >= 15 || !['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY'].includes(e.code)) throw e;
      const until = Date.now() + 200; while (Date.now() < until) { /* a short wait; renameSync has no async twin worth the change here */ }
    }
  }
}
/** Write a file whole: a temp file next to it, then a rename, so a crash leaves the old file or the new one, never half. */
function writeWhole(file, data) {
  const t = `${file}.${process.pid}.tmp`;
  try { fs.writeFileSync(t, data); renameRetry(t, file); } catch (e) { try { fs.rmSync(t, { force: true }); } catch { /* best effort */ } throw e; }
}
/** Keep the newest `keep` entries of backups/ that match re; delete older ones (best effort). */
function pruneBackups(dir, re, keep, never = null) {
  const b = path.join(dir, 'backups');
  let names = []; try { names = fs.readdirSync(b).filter((n) => re.test(n)).sort(); } catch { return; }
  for (const n of names.filter((x) => x !== never).slice(0, Math.max(0, names.length - keep))) { try { fs.rmSync(path.join(b, n), { recursive: true, force: true }); } catch { /* best effort */ } }
}
/** A dated copy in backups/ (the newest 3 stay), and the newest one that can be read (0.6.0). */
function saveCopy(dir, name, value) {
  try { fs.mkdirSync(path.join(dir, 'backups'), { recursive: true }); writeWhole(path.join(dir, 'backups', `${name}.${stampNow()}.json`), JSON.stringify(value) + '\n'); pruneBackups(dir, new RegExp(`^${name}\\.\\d{4}-.*\\.json$`), 3); } catch { /* best effort */ }
}
function newestCopy(dir, name, ok) {
  let names = []; try { names = fs.readdirSync(path.join(dir, 'backups')).filter((n) => new RegExp(`^${name}\\.\\d{4}-.*\\.json$`).test(n)).sort().reverse(); } catch { return null; }
  for (const n of names) { try { const v = JSON.parse(fs.readFileSync(path.join(dir, 'backups', n), 'utf8')); if (ok(v)) return v; } catch { /* the next one */ } }
  return null;
}
/** Where the driver keeps the places it saw: status.json, or the newest copy when that file is gone or can't be read. */
const oldPlaces = (dir) => oldStatus(dir) ?? newestCopy(dir, 'places', (v) => Array.isArray(v?.sources));
class Quit extends Error {}

// ---- setup ----
/** Lines in, one at a time. terminal:false reads the same from PowerShell, macOS Terminal and a pipe. The end of input is a quit. */
export function makeAsker(input = process.stdin, output = process.stdout) {
  const rl = readline.createInterface({ input, terminal: false });
  const it = rl[Symbol.asyncIterator]();
  return { ask: async (prompt) => { output.write(prompt); const r = await it.next(); if (r.done) throw new Quit('no answer (the input ended)'); return String(r.value).trim(); }, close: () => rl.close() };
}
/** The numbered-menu pieces `setup` and `jobs` share: choose(options) -> index, askUntil(prompt, parse) -> value; q quits. */
export function menuHelpers(ask, out) {
  const choose = async (opts, { allowEmpty = false, prompt = '> ', extra = null } = {}) => {
    opts.forEach((o, i) => out(`  ${i + 1}) ${o}`));
    for (let tries = 0; tries < 5; tries++) {
      const a = await ask(prompt);
      if (/^(q|quit|exit)$/i.test(a)) throw new Quit('you chose to quit');
      if (!a && allowEmpty) return -1;
      if (/^\d+$/.test(a) && Number(a) >= 1 && Number(a) <= opts.length) return Number(a) - 1;
      if (extra) { const v = extra(a); if (v !== undefined) return v; }
      out(`  Type a number from 1 to ${opts.length}${allowEmpty ? ', or just press Enter' : ''}. (q quits; nothing is saved.)`);
    }
    throw new Quit('five answers in a row were not on the list');
  };
  const askUntil = async (prompt, parse) => {
    for (let tries = 0; tries < 5; tries++) {
      const a = await ask(prompt);
      if (/^(q|quit|exit)$/i.test(a)) throw new Quit('you chose to quit');
      const r = parse(a);
      if (r.ok) return r.value;
      out(`  ${r.why}`);
    }
    throw new Quit('five answers in a row could not be used');
  };
  return { choose, askUntil };
}
/**
 * `node driver.mjs setup`: a numbered menu that writes driver.json. It reads the City (claimable, progression, inventory: reads only, never
 * connect), checks what it will save with checkConfig(), keeps the old file in backups/, and writes the new one whole. Returns the exit code.
 * ask(prompt) -> answer, out(line), city(...args) -> the helper's answer (made from the chosen skill folder when not given).
 */
export async function runSetup({ cfgFile, ask, out = (l) => console.log(l), env = process.env, city: cityIn = null, now = Date.now }) {
  const dir = path.dirname(cfgFile), name = path.basename(cfgFile);
  const { choose, askUntil } = menuHelpers(ask, out);
  try {
    out(`City driver setup (city-driver-starter ${DRIVER_VERSION})`);
    out(`Settings file: ${cfgFile}`);
    out('Answer with a number and Enter. Nothing is saved until you choose Save at the end; q quits without saving.');
    let original = null, start = null;
    if (fs.existsSync(cfgFile)) {
      original = fs.readFileSync(cfgFile, 'utf8');
      let parsed; try { parsed = JSON.parse(original.replace(/^\uFEFF/, '')); } catch (e) { parsed = undefined; out(`\n${name} can't be read: ${windowsPathProblem(original) ?? cfgErr(e, original)}.`); }
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) start = parsed;
      else {
        if (parsed !== undefined) out(`\n${name} is not a settings object (it holds ${Array.isArray(parsed) ? 'a list' : JSON.stringify(parsed)?.slice(0, 20)}).`);
        if ((await choose(['Start from the example settings (your old file is kept in backups/ when you save)', 'Quit and change nothing'])) === 1) throw new Quit('you chose to quit');
      }
    } else out(`\nThere is no ${name} here yet: setup makes one, starting from the example settings.`);
    const base = () => structuredClone(start ?? EXAMPLE_CONFIG);
    const viaEnv = home(env.MCITY_HELPER) || (env.MCITY_SKILL_DIR ? path.join(home(env.MCITY_SKILL_DIR), 'scripts', 'mcity-control.mjs') : null);
    for (let round = 0; round < 3; round++) {
      const c = base();
      // 1. the City's skill folder
      out('\nStep 1 of 7: the City\'s skill folder (the folder with the City\'s SKILL.md and scripts/mcity-control.mjs in it)');
      let helper;
      if (viaEnv) { helper = viaEnv; out(`  The City's helper comes from your environment (MCITY_HELPER or MCITY_SKILL_DIR): ${helper}. Setup keeps "skillDir" as it is.`); }
      else {
        const has = typeof c.skillDir === 'string' && c.skillDir && fs.existsSync(helperOf(dir, c.skillDir));
        let pick = 1;
        if (has) { out(`  Now: ${c.skillDir} (the City's helper is there)`); pick = await choose(['Keep it', 'Type a different folder']); }
        else out(`  Now: ${typeof c.skillDir === 'string' && c.skillDir ? `${c.skillDir}, but the City's helper is not there` : 'not set'}.`);
        if (pick === 1) {
          c.skillDir = await askUntil('  Paste the full path of the City\'s skill folder (quotes and \\ are fine): ', (a) => {
            const p = plainPath(a);
            if (!p) return { ok: false, why: 'Type or paste the folder\'s path, like D:/City/midnight-city-direct-control.' };
            if (!fs.existsSync(helperOf(dir, p))) return { ok: false, why: `The City's helper (scripts/mcity-control.mjs) is not in ${path.resolve(dir, home(p))}. Check the folder and try again.` };
            return { ok: true, value: p.startsWith('~/') ? p : path.resolve(dir, p).replace(/\\/g, '/') };
          });
        }
        helper = helperOf(dir, c.skillDir);
      }
      const city = cityIn ?? makeCity({ helper, cwd: path.dirname(path.dirname(helper)), timeoutMs: 60_000 });
      // 2. the agent
      out('\nStep 2 of 7: your agent');
      const idOk = (x) => { try { checkAgentId(x); return true; } catch { return false; } };
      const hasId = typeof c.agentId === 'string' && idOk(c.agentId);
      const agentOpts = [...(hasId ? ['Keep it'] : []), 'Pick from the agents your City token can drive (asks the City; your agent is not touched)', 'Type it'];
      if (hasId) out(`  Now: ${c.agentId}`); else out('  Now: not set.');
      let ai = await choose(agentOpts);
      if (!hasId) ai += 1;
      if (ai === 1) {
        const cl = await city('claimable');
        const ids = Array.isArray(cl?.agentIds) ? cl.agentIds.filter((x) => typeof x === 'string' && idOk(x)).slice(0, 30) : [];
        if (cl?.error) out(`  The City's helper could not list them: ${plainOut(cl.error, 160)}`);
        else if (!ids.length) out('  The City lists no agent your token can drive.');
        if (ids.length) { out('  Agents your token can drive:'); c.agentId = ids[await choose(ids)]; }
        else ai = 2;
      }
      if (ai === 2) c.agentId = await askUntil('  Your agent\'s id (the City helper\'s claimable prints it): ', (a) => (idOk(a) ? { ok: true, value: a } : { ok: false, why: 'An agent id is letters, digits and - _ . : only, like the ones claimable prints.' }));
      const agentId = env.MCITY_AGENT_ID || c.agentId;
      // 3. the job: sources from the City now, or from the driver's last run, or from the log
      out('\nStep 3 of 7: what your agent does');
      out('  Asking the City what your agent can gather now (a read: nothing is sent to your agent, and nothing driving it is interrupted)...');
      const numbered = await listSources({ city, agentId, dir, now, out });
      out(`  Now: ${describePlan(c)}.`);
      const pickJob = jobPicker(numbered, askUntil);
      const plan = await choose(['One job, all the time', 'A schedule that loops (like farming 40 minutes, then hacking 20)', 'Its profession work, all the time', 'Keep what is set now']);
      if (plan === 0) {
        const j = await pickJob('  Which job? ');
        const spare = await pickJob('  A spare job for when that one is closed? (a number, or just Enter for none): ', { allowEmpty: true, not: j.id });
        c.mode = 'gather'; c.jobs = [j.id, ...(spare ? [spare.id] : [])]; delete c.schedule;
        if (!spare) out('  With no spare, the agent waits when that job is closed, instead of going somewhere else.');
      } else if (plan === 1) {
        const blocks = [], names = new Set();
        for (let n = 1; n <= SCHEDULE_MAX_BLOCKS; n++) {
          const j = await pickJob(`  Block ${n}: which job? (a number${numbered.length ? '' : ' or an id'}, or w for profession work): `, { allowWork: true });
          const minutes = await askUntil('  How many minutes? (1 to 1440): ', (a) => { try { return { ok: true, value: parseCliNumber('minutes', a, { min: 1, max: 1440 }) }; } catch { return { ok: false, why: 'Type a number of minutes from 1 to 1440, like 40.' }; } });
          let nm = (j.work ? 'work' : j.skill && j.skill !== 'other' && j.skill !== 'gathered before' ? j.skill : j.id).replace(/[^A-Za-z0-9 _.-]/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 30) || `block ${n}`;
          for (let k = 2; names.has(nm.toLowerCase()); k++) nm = `${nm.replace(/ \d+$/, '')} ${k}`;
          names.add(nm.toLowerCase());
          blocks.push({ name: nm, mode: j.work ? 'work' : 'gather', jobs: j.work ? [] : [j.id], minutes });
          out(`  Block ${n} is "${nm}": ${j.work ? 'profession work' : `gather ${j.id}`} for ${minutes} min.`);
          if (n === SCHEDULE_MAX_BLOCKS) { out(`  That is the most a schedule holds (${SCHEDULE_MAX_BLOCKS}).`); break; }
          if ((await choose(['Add another block', 'Done: the schedule loops back to block 1 after the last'])) === 1) break;
        }
        if (blocks.length === 1) out('  One block repeats itself: the same as one job all the time.');
        c.schedule = blocks; delete c.jobs; delete c.mode;   // the blocks say what to do; a top-level list would only be ignored (and noted in the log)
      } else if (plan === 2) { c.mode = 'work'; delete c.schedule; }
      // 4. keep: never sold
      out('\nStep 4 of 7: items the driver must never sell');
      out('  The driver sells what is in the bag, but never crystal and never this list. Food is sold only with a sell line (step 5), and only above a reserve. Put here what you need for crafting or quests.');
      out('  (Crystal is never sold, but it is spent on food when the agent is hungry: this list doesn\'t stop that.)');
      const keep = Array.isArray(c.keep) ? c.keep.filter((x) => typeof x === 'string') : [];
      out(`  Now: ${keep.length ? keep.join(', ') : 'nothing'}`);
      const kp = await choose(['Keep the list as it is', 'Add items', 'Take items off', 'Empty the list']);
      if (kp === 1) {
        let known = [];
        const inv = await city('inventory', agentId);
        if (!inv?.error) known = Object.keys(inv.items || inv.inventory || {}).filter((id) => isPlainId(id) && id !== 'crystal');
        else { try { const st = JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8')); if (Array.isArray(st.bagIds)) known = st.bagIds.filter(isPlainId); } catch { /* none */ } }
        known = known.filter((id) => !keep.includes(id)).slice(0, 40);
        if (known.length) { out(`  In the bag${inv?.error ? ' when your driver last looked' : ' now'}:`); known.forEach((id, i) => out(`    ${i + 1}) ${id}`)); }
        const add = await askUntil(`  ${known.length ? 'Numbers or item ids' : 'Item ids'}, separated by commas: `, (a) => {
          const parts = a.split(',').map((x) => x.trim()).filter(Boolean);
          if (!parts.length) return { ok: false, why: 'Type at least one.' };
          const ids = [];
          for (const p of parts) { if (/^\d+$/.test(p) && known[Number(p) - 1]) ids.push(known[Number(p) - 1]); else if (isPlainId(p) && !/^\d+$/.test(p)) ids.push(p); else return { ok: false, why: `"${plainOut(p, 30)}" is not a number from the list or an item id.` }; }
          return { ok: true, value: ids };
        });
        c.keep = [...new Set([...keep, ...add])];
      } else if (kp === 2) {
        if (!keep.length) out('  The list is already empty.');
        else {
          keep.forEach((id, i) => out(`    ${i + 1}) ${id}`));
          const off = await askUntil('  Numbers to take off, separated by commas: ', (a) => { const ns = a.split(',').map((x) => x.trim()).filter(Boolean); return ns.length && ns.every((x) => /^\d+$/.test(x) && keep[Number(x) - 1]) ? { ok: true, value: new Set(ns.map((x) => keep[Number(x) - 1])) } : { ok: false, why: `Type numbers from 1 to ${keep.length}, like 1,3.` }; });
          c.keep = keep.filter((id) => !off.has(id));
        }
      } else if (kp === 3) c.keep = [];
      // 5. selling (0.5.0): crystal comes only from selling
      out('\nStep 5 of 7: selling for crystal');
      out('  Crystal comes from selling. With a sell line, once the agent has more of an item than the line, the driver sells all of it, in whole batches, to the buyer that pays the most (never crystal, never the never-sell list, never the last 20 food). The line is when it sells, not what it keeps. Without one, it sells only when the bag is full. The City keeps 3 % of each sale.');
      out('  Loggers, miners and hackers sell at their job site; fishers and scavengers walk to a buyer, so a higher line means fewer trips. With no line, it sells only when the bag is full.');
      let sellNow = null; try { sellNow = checkSell(c.sell); } catch { sellNow = undefined; }
      out(`  Now: ${describeSell(sellNow)}`);
      const sp = await choose([...(sellNow !== undefined ? ['Keep it'] : []), 'Sell anything over 100 (right for most agents)', 'Sell anything over a number I choose', 'Only when the bag is full']);
      const spi = sellNow !== undefined ? sp : sp + 1;
      if (spi === 1) c.sell = { over: 100 };
      else if (spi === 2) c.sell = { ...foodReserve(c.sell), over: await askUntil('  Sell what is over how many? (2 to 1000000, like 200): ', (a) => { try { return { ok: true, value: parseCliNumber('the line', a, { min: 2, max: 1_000_000, int: true }) }; } catch { return { ok: false, why: 'Type a whole number from 2 to 1000000, like 200.' }; } }) };
      else if (spi === 3) c.sell = null;
      // 6. food
      out('\nStep 6 of 7: food');
      out('  When the agent is hungry the driver eats, and buys food with crystal if the bag has none. That can\'t be turned off (a hungry agent stops working); you can only say which foods count.');
      const food = Array.isArray(c.food) ? c.food.filter((x) => typeof x === 'string') : [];
      out(`  Now: ${food.length ? `only ${food.join(', ')}` : 'automatic: the City\'s own food list and whatever its food stalls sell'}`);
      const fp = await choose(['Keep it', 'Automatic: the City\'s own food list and whatever its food stalls sell (right for most agents)', 'Only items I name']);
      if (fp === 1) c.food = [];
      else if (fp === 2) c.food = await askUntil('  Food item ids, separated by commas: ', (a) => { const ids = a.split(',').map((x) => x.trim()).filter(Boolean); return ids.length && ids.every((x) => isPlainId(x) && !/^\d+$/.test(x)) ? { ok: true, value: [...new Set(ids)] } : { ok: false, why: 'Type item ids like noodles, separated by commas.' }; });
      // 6. the run limit
      out('\nStep 7 of 7: how long one run lasts');
      const hours = typeof c.maxRunHours === 'number' && Number.isFinite(c.maxRunHours) ? c.maxRunHours : DEFAULTS.maxRunHours;
      out(`  Now: ${hours} hours. After this long the driver hands the agent back and stops; you start it again (or a scheduler does).`);
      if ((await choose(['Keep it', 'Change it'])) === 1) c.maxRunHours = await askUntil('  Hours (0.5 to 720): ', (a) => { try { return { ok: true, value: parseCliNumber('hours', a, { min: 0.5, max: 720 }) }; } catch { return { ok: false, why: 'Type a number of hours from 0.5 to 720, like 8.' }; } });
      // anything setup didn't ask about that is broken: say which field, and offer its default
      for (let k = 0; k < 20; k++) {
        let err = null; try { checkConfig(c); } catch (e) { err = e.message; }
        if (!err) break;
        const field = Object.keys(c).find((key) => new RegExp(`(^|[^A-Za-z0-9_])${key}([^A-Za-z0-9_]|$)`).test(err) && !['skillDir', 'agentId'].includes(key))   // the setting the check names
          ?? Object.keys(c).find((key) => { const t = { ...c }; delete t[key]; try { checkConfig(t); return true; } catch { return false; } });
        if (!field) throw new Quit(`the settings still don't pass the check (${plainOut(err, 160)}); edit ${name} by hand or start from the example`);
        out(`\nThe setting "${plainOut(field, 30)}" in your file is not valid: ${plainOut(err, 160)}.`);
        if ((await choose([`Set "${plainOut(field, 30)}" back to its default`, 'Quit and change nothing'])) === 1) throw new Quit('you chose to quit');
        delete c[field];
      }
      // the summary
      const before = start ?? {};
      const changed = [...new Set([...Object.keys(before), ...Object.keys(c)])].filter((k) => JSON.stringify(before[k]) !== JSON.stringify(c[k]));
      out('\nWhat will be saved:');
      out(`  City skill folder: ${viaEnv ? '(from your environment)' : c.skillDir}`);
      out(`  Agent: ${c.agentId}`);
      out(`  Job: ${describePlan(c)}`);
      { let r = null; try { r = checkSell(c.sell); } catch { /* said on the Selling line */ } const at = Object.entries(c.keepAtLeast ?? {}).map(([id, n]) => `the last ${n} ${id}`); out(`  Never sell: ${c.keep?.length || at.length ? plainOut([...(c.keep ?? []), ...at].join(', '), 400) : 'nothing on your list'}; ${r && r !== 'never' ? `crystal never, food only above the last ${r.keepFood}` : 'food and crystal never'}`); }
      out(`  Selling: ${(() => { try { return describeSell(checkSell(c.sell)); } catch { return 'not valid (see below)'; } })()}`);
      out(`  Food: ${c.food?.length ? `only ${c.food.join(', ')}` : 'automatic'}`);
      out(`  Run limit: ${c.maxRunHours ?? DEFAULTS.maxRunHours} hours`);
      out(`  Changed: ${original === null ? 'a new file' : changed.length ? changed.join(', ') : 'nothing'}`);
      const fin = await choose(['Save', 'Start over', 'Quit without saving']);
      if (fin === 2) throw new Quit('you chose to quit');
      if (fin === 1) { out('\nStarting over (nothing saved).'); continue; }
      return saveConfig({ cfgFile, original, changed, c, out });
    }
    out('\nStarted over three times: nothing saved. Run setup again when you are ready.');
    return 1;
  } catch (e) {
    if (e instanceof Quit) { out(`\nNothing was saved: ${e.message}.`); return 1; }
    throw e;
  }
}
// ---- jobs (0.5.0) ----
/**
 * `node driver.mjs jobs`: change what the agent does without touching JSON. Add a job, make one the first choice, add a block to the
 * schedule, change a block's minutes, take a job or block off, set the sell line. Reads the City (progression only, never connect);
 * saves like setup (only on Save, only settings the driver accepts, the old file in backups/). Returns the exit code.
 */
export async function runJobs({ cfgFile, ask, out = (l) => console.log(l), env = process.env, city: cityIn = null, now = Date.now }) {
  const dir = path.dirname(cfgFile), name = path.basename(cfgFile);
  const { choose, askUntil } = menuHelpers(ask, out);
  try {
    out(`City driver: change the job (city-driver-starter ${DRIVER_VERSION})`);
    out(`Settings file: ${cfgFile}`);
    if (!fs.existsSync(cfgFile)) { out(`\nThere is no ${name} here yet. Run "node driver.mjs setup" first: it makes one.`); return 1; }
    const original = fs.readFileSync(cfgFile, 'utf8');
    let start;
    try { start = JSON.parse(original.replace(/^﻿/, '')); } catch (e) { out(`\n${name} can't be read: ${windowsPathProblem(original) ?? cfgErr(e, original)}.`); out('Run "node driver.mjs setup": it shows what is wrong and can start again from the example settings (your old file is kept in backups/).'); return 1; }
    try { checkConfig(start); } catch (e) { out(`\n${name} has a setting the driver won't take: ${plainOut(e.message, 200)}.`); out('Run "node driver.mjs setup": it offers to set that one back to its default.'); return 1; }
    const c = structuredClone(start);
    const viaEnv = home(env.MCITY_HELPER) || (env.MCITY_SKILL_DIR ? path.join(home(env.MCITY_SKILL_DIR), 'scripts', 'mcity-control.mjs') : null);
    const helper = viaEnv || (typeof c.skillDir === 'string' && c.skillDir ? helperOf(dir, c.skillDir) : null);
    const agentId = env.MCITY_AGENT_ID || c.agentId;
    let numbered = [];
    if (cityIn || (helper && fs.existsSync(helper))) {
      if (agentId) {
        out('\nAsking the City what your agent can gather now (a read: nothing is sent to your agent)...');
        numbered = await listSources({ city: cityIn ?? makeCity({ helper, cwd: path.dirname(path.dirname(helper)), timeoutMs: 60_000 }), agentId, dir, now, out });
      } else out('\nNo agentId in the settings, so there is no list: you can type a source id. ("node driver.mjs setup" sets the agent.)');
    } else out(`\nThe City's helper is not where "skillDir" says (${plainOut(c.skillDir, 80) || 'not set'}), so there is no list: you can type a source id. ("node driver.mjs setup" fixes the folder.)`);
    const pick = jobPicker(numbered, askUntil);
    // the list is shown again before every pick, so a second "Add a job" doesn't ask "Which job?" with nothing on screen (cold start, 12-09)
    const pickJob = (q, o) => { numbered.forEach((r, n) => out(`    ${n + 1}) ${r.id}${r.skill ? ` (${r.skill})` : ''}`)); return pick(q, o); };
    const minutesQ = (q) => askUntil(q, (a) => { try { return { ok: true, value: parseCliNumber('minutes', a, { min: 1, max: 1440 }) }; } catch { return { ok: false, why: 'Type a number of minutes from 1 to 1440, like 40.' }; } });
    const blockName = (j, taken) => {
      let nm = (j.work ? 'work' : j.skill && !['other', 'gathered before'].includes(j.skill) ? j.skill : j.id).replace(/[^A-Za-z0-9 _.-]/g, '-').replace(/^[^A-Za-z0-9]+/, '').slice(0, 30) || 'block';
      for (let k = 2; taken.has(nm.toLowerCase()); k++) nm = `${nm.replace(/ \d+$/, '')} ${k}`;
      return nm;
    };
    const blockLine = (b, i) => `${i + 1}) ${b.name ? `"${b.name}": ` : ''}${blockDoes(b)}, ${b.minutes} min`;
    for (let round = 0; round < 50; round++) {
      const sch = Array.isArray(c.schedule) && c.schedule.length ? c.schedule : null;
      out(`\nNow: ${describePlan(c)}.`);
      out(`Selling: ${describeSell(checkSell(c.sell))}.`);
      const opts = sch
        ? ['Add a job to a block (the block does it when its first job is closed)', 'Add a block to the schedule', 'Change how long a block lasts', 'Take a block or a job off', 'Set the sell line', 'Save and quit', 'Quit without saving']
        : ['Add a job (the agent does it when the jobs before it are closed)', 'Make a job the first choice', 'Turn this into a schedule (blocks that loop)', 'Take a job off', 'Set the sell line', 'Save and quit', 'Quit without saving'];
      const i = await choose(opts);
      if (i === 6) throw new Quit('you chose to quit');
      if (i === 5) {
        try { checkConfig(c); } catch (e) { out(`  These settings would not pass the driver's check (${plainOut(e.message, 160)}); change that first.`); continue; }
        const changed = [...new Set([...Object.keys(start), ...Object.keys(c)])].filter((key) => JSON.stringify(start[key]) !== JSON.stringify(c[key]));
        if (!changed.length) { out('\nNothing changed, so nothing was saved.'); return 0; }
        return saveConfig({ cfgFile, original, changed, c, out, cmd: 'jobs' });
      }
      if (i === 4) {
        const sp = await choose(['Sell anything over 100 (right for most agents)', 'Sell anything over a number I choose', 'Only when the bag is full']);
        c.sell = sp === 0 ? { over: 100 } : sp === 1 ? { ...foodReserve(c.sell), over: await askUntil('  Sell what is over how many? (2 to 1000000): ', (a) => { try { return { ok: true, value: parseCliNumber('the line', a, { min: 2, max: 1_000_000, int: true }) }; } catch { return { ok: false, why: 'Type a whole number from 2 to 1000000, like 200.' }; } }) } : null;
        continue;
      }
      if (!sch) {
        const jobs = Array.isArray(c.jobs) ? [...c.jobs] : [];
        if (i === 0) {
          if (c.mode === 'work') { out('  The agent does its profession work now; adding a job switches it to gathering.'); }
          const j = await pickJob('  Which job? ');
          if (jobs.includes(j.id)) { out(`  ${j.id} is already on the list.`); continue; }
          c.mode = 'gather'; c.jobs = [...jobs, j.id]; out(`  Added ${j.id}${jobs.length ? ` after ${jobs.join(', ')}` : ''}.`);
        } else if (i === 1) {
          // a job not on the list yet can be made first in one go (cold start, 12-09: "add mining, make it first")
          const n = await choose([...jobs, 'Another job, not on the list yet'], { prompt: '  Which one first? ' });
          if (n === jobs.length) { const j = await pickJob('  Which job? '); c.jobs = [j.id, ...jobs.filter((id) => id !== j.id)]; }
          else c.jobs = [jobs[n], ...jobs.filter((_, k) => k !== n)];
          c.mode = 'gather'; out(`  First now: ${c.jobs[0]}.`);
        } else if (i === 2) {
          const blocks = [], taken = new Set();
          const firstJob = c.mode === 'work' ? { work: true } : jobs.length ? { id: jobs[0], skill: numbered.find((r) => r.id === jobs[0])?.skill ?? 'other' } : null;
          if (firstJob) { const nm = blockName(firstJob, taken); taken.add(nm.toLowerCase()); blocks.push({ name: nm, mode: firstJob.work ? 'work' : 'gather', jobs: firstJob.work ? [] : jobs, minutes: await minutesQ(`  What it does now becomes block 1 ("${nm}"). How many minutes? `) }); }
          const j = await pickJob(`  Block ${blocks.length + 1}: which job? (a number, an id, or w for profession work): `, { allowWork: true });
          const nm = blockName(j, taken);
          blocks.push({ name: nm, mode: j.work ? 'work' : 'gather', jobs: j.work ? [] : [j.id], minutes: await minutesQ('  How many minutes? (1 to 1440): ') });
          c.schedule = blocks; delete c.jobs; delete c.mode;
          out('  The schedule loops back to block 1 after the last.');
        } else if (i === 3) {
          if (!jobs.length) { out('  There are no jobs on the list.'); continue; }
          const n = await choose(jobs, { prompt: '  Which one comes off? ' });
          c.jobs = jobs.filter((_, k) => k !== n);
          if (!c.jobs.length) out('  The list is empty now: the agent takes the first open source each tick, so it can switch between spots. Add a job to stop that.');
        }
        continue;
      }
      // with a schedule
      sch.forEach((b, n) => out(`    ${blockLine(b, n)}`));
      if (i === 0) {
        const bi = await choose(sch.map((b, n) => blockLine(b, n).replace(/^\d+\) /, '')), { prompt: '  Which block? ' });
        const b = sch[bi];
        if (['work', 'craft', 'piece'].includes(b.mode)) { out(`  That block is ${b.mode === 'piece' ? 'a piece' : b.mode === 'craft' ? 'a craft' : 'profession work'}: it has no job list. Add a block instead.`); continue; }
        const j = await pickJob('  Which job? ');
        if ((b.jobs ?? []).includes(j.id)) { out(`  ${j.id} is already in that block.`); continue; }
        if ((b.jobs ?? []).length >= 20) { out('  A block holds at most 20 jobs.'); continue; }
        b.jobs = [...(b.jobs ?? []), j.id];
      } else if (i === 1) {
        if (sch.length >= SCHEDULE_MAX_BLOCKS) { out(`  A schedule holds at most ${SCHEDULE_MAX_BLOCKS} blocks.`); continue; }
        const j = await pickJob('  Which job? (a number, an id, or w for profession work): ', { allowWork: true });
        const taken = new Set(sch.filter((b) => b.name).map((b) => b.name.toLowerCase())), nm = blockName(j, taken);
        sch.push({ name: nm, mode: j.work ? 'work' : 'gather', jobs: j.work ? [] : [j.id], minutes: await minutesQ('  How many minutes? (1 to 1440): ') });
        out(`  Added block ${sch.length}, "${nm}".`);
      } else if (i === 2) {
        const bi = await choose(sch.map((b, n) => blockLine(b, n).replace(/^\d+\) /, '')), { prompt: '  Which block? ' });
        sch[bi].minutes = await minutesQ('  How many minutes now? (1 to 1440): ');
      } else if (i === 3) {
        const items = [];
        sch.forEach((b, n) => { items.push({ block: n }); if ((b.jobs ?? []).length > 1) for (const id of b.jobs) items.push({ block: n, id }); });
        const k = await choose(items.map((x) => (x.id ? `the job ${x.id} in block ${x.block + 1}` : `block ${x.block + 1} (${blockLine(sch[x.block], x.block).replace(/^\d+\) /, '')})`)), { prompt: '  Which one comes off? ' });
        const x = items[k];
        if (x.id) sch[x.block].jobs = sch[x.block].jobs.filter((id) => id !== x.id);
        else if (sch.length === 1) { out('  That is the only block: to stop using a schedule, take this block off and the agent goes back to one job list.'); if ((await choose(['Take it off (the block\'s jobs become the job list)', 'Leave it'])) === 0) { const b = sch[0]; c.mode = b.mode ?? 'gather'; c.jobs = [...(b.jobs ?? [])]; delete c.schedule; } }
        else sch.splice(x.block, 1);
      }
    }
    throw new Quit('fifty changes without a save');
  } catch (e) {
    if (e instanceof Quit) { out(`\nNothing was saved: ${e.message}.`); return 1; }
    throw e;
  }
}
/** What the agent can gather, numbered by skill, from the City now, else the driver's last read, else its log (reads only). Prints it. */
async function listSources({ city, agentId, dir, now = Date.now, out }) {
  let rows = [], from = null;
  const pr = await city('progression', agentId);
  if (!pr?.error) { rows = sourceRows(pr); from = 'the City, now'; }
  else {
    out(readNeedsControl(pr) ? '  The City would not show this agent to a reader that doesn\'t hold it (it answered 404). That is the City\'s rule, not a fault here.' : `  That read failed: ${plainOut(pr.error, 160)}`);
    let st = null; try { st = JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8')); } catch { /* none */ }
    if (Array.isArray(st?.sources) && st.sources.length) { rows = st.sources.filter((r) => r && isPlainId(r.id)).map((r) => ({ id: r.id, skill: plainOut(r.skill, 30) || 'other', level: Number.isFinite(r.level) ? r.level : null, open: r.open !== false, ...(r.why ? { why: plainOut(r.why, 40) } : {}) })); from = `your driver's last read${Number.isFinite(Date.parse(st.sourcesAt)) ? `, ${ago(Date.parse(st.sourcesAt), now())}` : ''}`; }
    else {
      const ids = gatheredIds(dir);
      if (ids.length) { rows = ids.map((id) => ({ id, skill: 'gathered before', level: null, open: true })); from = 'the jobs your driver gathered before (log.jsonl)'; }
    }
  }
  const numbered = [];
  if (rows.length) {
    out(`  What your agent can gather (from ${from}):`);
    for (const g of sourcesBySkill(rows)) {
      out(`    ${g.skill}:${g.open.length ? '' : ' none open now'}`);
      for (const r of g.open) { numbered.push({ ...r, skill: g.skill }); out(`      ${numbered.length}) ${r.id}${r.level != null ? ` (level ${r.level})` : ''}`); }
      if (g.shut.length) out(`      not now: ${g.shut.map((r) => `${r.id}${r.why ? ` (${r.why})` : ''}`).join(', ')}`);
    }
  } else out('  No list to pick from: you can type a source id (as the City writes it, like pine_logs).');
  return numbered;
}
/** Ask for one job: a number from the list, a source id, or (allowWork) w for profession work. */
function jobPicker(numbered, askUntil) {
  return async (prompt, { allowEmpty = false, allowWork = false, not = null } = {}) => askUntil(prompt, (a) => {
    if (!a && allowEmpty) return { ok: true, value: null };
    if (allowWork && /^w(ork)?$/i.test(a)) return { ok: true, value: { work: true } };
    if (/^\d+$/.test(a)) { const r = numbered[Number(a) - 1]; if (!r) return { ok: false, why: numbered.length ? `Type a number from 1 to ${numbered.length}${allowWork ? ', or w' : ''}${allowEmpty ? ', or just press Enter' : ''}.` : 'There is no list: type the source id.' }; if (r.id === not) return { ok: false, why: 'That is the job you already picked.' }; return { ok: true, value: r }; }
    if (isPlainId(a)) return a === not ? { ok: false, why: 'That is the job you already picked.' } : { ok: true, value: { id: a, skill: 'other' } };
    return { ok: false, why: 'Type a number from the list, or a source id (letters, digits and _ only).' };
  });
}
/** Copy the settings' old text to backups/<name>.<time>; keep the newest 10. Returns the path to print. */
function backupSettings(cfgFile, text) {
  const dir = path.dirname(cfgFile), name = path.basename(cfgFile);
  fs.mkdirSync(path.join(dir, 'backups'), { recursive: true });
  let backup = null;
  for (let i = 0; ; i++) {   // two saves in one millisecond: the second one waits for the next
    backup = path.join('backups', `${name}.${stampNow()}`);
    try { fs.writeFileSync(path.join(dir, backup), text, { flag: 'wx' }); break; } catch (e) { if (e.code !== 'EEXIST' || i >= 20) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 2); }
  }
  pruneBackups(dir, new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.\\d{4}-`), 10, path.basename(backup));
  return backup;
}
/** Save settings for `setup` and `jobs`: only if the file is as it was when read; the old one to backups/; written whole; read back. */
function saveConfig(o) {   // one program at a time changes the file: a plain command may run while a menu is open (0.6.0)
  try { return withSettingsLock(path.dirname(o.cfgFile), () => saveLocked(o)); } catch (e) { if (!(e instanceof Refuse)) throw e; o.out(`\nNothing was saved: ${e.message}.`); return 1; }
}
function saveLocked({ cfgFile, original, changed, c, out, cmd = 'setup' }) {
  const dir = path.dirname(cfgFile), name = path.basename(cfgFile);
  // save: the file must be as it was when setup read it; the old one goes to backups/; the new one is written whole and read back
  const nowText = fs.existsSync(cfgFile) ? fs.readFileSync(cfgFile, 'utf8') : null;
  if (nowText !== original) { out(`\n${name} was changed by something else while ${cmd} was open. Nothing was saved: run ${cmd} again.`); return 1; }
  const backup = original !== null ? backupSettings(cfgFile, original) : null;
  writeSettings(cfgFile, JSON.stringify(c, null, 2) + '\n');
  try { checkConfig(JSON.parse(fs.readFileSync(cfgFile, 'utf8'))); } catch (e) { out(`\nSaved, but reading it back failed (${plainOut(e.message, 120)}). ${backup ? `Your old file is ${backup}.` : ''}`); return 1; }
  out(`\nSaved ${name}.${backup ? ` Your old one is ${backup}.` : ''}`);
  const pid = runningDriver(dir);
  const later = changed.filter((k) => START_ONLY.includes(k));
  if (pid) {
    out(`Your driver is running (process ${pid}): it reads the new settings at its next tick, and log.jsonl then says config_changed. "node driver.mjs status" shows what it is doing.`);
    if (later.length) out(`${later.join(', ')} ${later.length > 1 ? 'are' : 'is'} read only at start: stop the driver (Ctrl+C in its window), then start it again.`);
  } else {
    out('Next:');
    out(`  node driver.mjs --config ${quoted(name)} --dry-run --once     look first: it reads and says what it would do, and sends nothing`);
    out(`  node driver.mjs --config ${quoted(name)}                      run it (Ctrl+C hands the agent back and stops)`);
  }
  return 0;
}
/** Source ids this driver sent `gather` for, newest last, from the end of log.jsonl (setup's last fallback when the City won't list them). */
function gatheredIds(dir) {
  let text = ''; try { const f = path.join(dir, 'log.jsonl'), size = fs.statSync(f).size, fd = fs.openSync(f, 'r'); const n = Math.min(size, 2 << 20), b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, size - n); fs.closeSync(fd); text = b.toString('utf8'); } catch { return []; }
  const seen = [];
  for (const line of text.split('\n')) { let o; try { o = JSON.parse(line); } catch { continue; } const a = o?.act; if ((o?.event === 'act' || o?.event === 'would') && Array.isArray(a) && a[0] === 'gather' && isPlainId(a[1]) && !seen.includes(a[1])) seen.push(a[1]); }
  return seen.slice(-20);
}

// ---- plain commands (0.6.0): one line changes one thing, for an owner's AI or an owner who types ----
// Every command ends with exactly one line, "done: ..." or "not done: ... <what to type>". Short plain English: the reader may be
// translating it. A command never connects and never sends an action; a running driver reads the new settings at its next tick.
/** A "no" with its reason and what to type. Nothing was changed. */
class Refuse extends Error {}
/** The places `go` will know (0.6.0): short word, the City's area id, the name to print. None of them has enemies. */
export const PLACES = [['central', 'central-plaza', 'Central Plaza'], ['hacker-house', 'hacker-house-interior', 'the Hacker House'], ['cipher-hacker-house', 'cipher-hacker-house-interior', 'the Cipher Hacker House'],
  ['forest', 'forest', 'the Forest'], ['miners-cave', 'miners-cave', 'the Miners Cave'], ['bison-valley', 'bison-valley', 'Bison Valley'], ['portside', 'portside', 'Portside']];
/** Short forms of the City's skill names. The skill's own name always works; anything else is refused, never guessed. */
export const SKILL_WORDS = { farm: 'farming', hack: 'hacking', fish: 'fishing', mine: 'mining', scavenge: 'scavenging', wood: 'woodcutting' };
const HELP = [
  ['Change the plan', [
    ['schedule farming 40 hacking 20', 'a plan that loops: farm 40 minutes, hack 20, again'], ['schedule mining', 'one job, all the time'], ['schedule work', 'the agent\'s own profession, all the time'],
    ['block hacking 30', 'that block is now 30 minutes (a name or a number)'], ['blocks 20 40', 'the minutes of every block, in order'],
    ['block add fishing 30', 'a new block at the end'], ['block add craft saw_planks 20', 'a block that makes something, again and again'], ['block off fishing', 'takes a block out']]],
  ['Keep and sell', [
    ['keep 20 fish', 'never sells below 20 fish'], ['keep all copper_ore', 'never sells that item'], ['keep off fish', 'ends the keep for that item'],
    ['sell 200', 'sells an item when there are more than 200'], ['sell full', 'sells only when the bag is full'], ['sell never', 'sells nothing']]],
  ['Spend crystal', [
    ['spend', 'what it spent today, and your limits'], ['spend day 50', 'at most 50 crystal a day for everything (spend day off: no limit)'], ['spend food 10', 'buys at most 10 pieces of food a day'], ['spend meal 200', 'one meal costs at most 200 crystal (200 when you set nothing)'],
    ['spend floor 100', 'tools, crafts and quests leave at least 100 crystal'],
    ['tools', 'the tools that fit your plan, with the price'], ['tools on iron_pickaxe', 'buys that tool when the agent has none'], ['tools off', 'buys no tools']]],
  ['Do it now, then back to the plan (the driver must run)', [
    ['focus hacking 30', 'hacks for 30 minutes now'], ['go central 10', 'walks to the Central Plaza and stays 10 minutes'],
    ['back', 'ends the focus or the walk now'], ['sell-now', 'sells once now, except what you keep'],
    ['craft', 'what the agent can make now (changes nothing)'], ['craft saw_planks 5', 'makes 5 batches now'],
    ['quests', 'the quests that are ready, and what they take (changes nothing)'], ['quests hand-in', 'hands in the ready ones now'], ['quests auto', 'always hands them in by itself (quests ask: only when you say so)']]],
  ['Pieces: extra skills, each on its own breaker (all off until you say so)', [
    ['pieces', 'the pieces you have, and what each may do'], ['piece stocker', 'one piece, with its settings'], ['piece stocker watch', 'it looks and says what it would do; nothing is sent (then: live, off)'],
    ['piece stocker crystal 50', 'at most 50 crystal a day for this piece (0 until you say so)'], ['piece stocker minutes 10', 'at most 10 minutes of every hour'], ['piece stocker set carry 5', 'changes one of its settings (set carry back: as shipped)'],
    ['piece stocker now 5', 'a turn of at most 5 minutes now'], ['piece stocker score', 'how it did, for each set of settings'], ['piece stocker reset', 'allows it again after its breaker tripped'], ['piece stocker update check', 'is there a newer one of this piece?'], ['piece stocker update', 'takes it; your settings stay'], ['piece stocker undo', 'back to the one before'],
    ['block add piece stocker 10', 'puts it in your plan']]],
  ['Take the agent yourself', [
    ['pause 60', 'the agent is yours for 60 minutes'], ['resume', 'ends your pause'],
    ['hold race 30', 'the same for a script or a second person, by name'], ['release race', 'ends that hold']]],
  ['Look (changes nothing)', [
    ['status', 'what it is doing, and the last problem'], ['prices', 'what the bag sells for now'], ['sources', 'the places it can work, by skill'], ['places', 'the places with a short name'],
    ['holds', 'who holds the agent'], ['--dry-run --once', 'says what it would do now, and sends nothing']]],
  ['Run', [
    ['--config driver.json', 'starts the driver, in a window of its own'], ['stop', 'stops the driver and hands the agent back, from any window'], ['run-hours 8', 'how long one run lasts'],
    ['setup', 'all settings, with numbered questions'], ['jobs', 'jobs and blocks, with numbered questions'], ['update --check', 'is there a newer version?'], ['update', 'installs it (stop the driver first)']]]];
export const PLAIN = ['schedule', 'block', 'blocks', 'keep', 'sell', 'run-hours', 'prices', 'places', 'holds', 'help', 'focus', 'go', 'back', 'sell-now', 'hold', 'release', 'pause', 'resume', 'craft', 'quests', 'tools', 'spend', 'stop', 'pieces', 'piece'];
const isVerb = (a) => PLAIN.includes(a.toLowerCase());
const num = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');
/** Run fn while this process alone may change the settings file: two commands at the same moment take turns (an AI may send both at once). */
let settingsLock = null;   // held by this process: mine() says whether the lock file is still ours (a computer that slept may have lost it)
function withSettingsLock(dir, fn) {
  const f = path.join(dir, '.settings.lock'), end = Date.now() + 10_000;
  for (let got; ;) {
    try { got = takeDriverLock(f, { strict: true, staleMs: 60_000 }); } catch (e) { got = `error ${e.code}`; }   // a save takes far less than a minute
    if (got === null) break;
    if (Date.now() >= end) throw new Refuse(/^error /.test(got) ? `this folder can't be written to (${got.slice(6)}): ${plainOut(dir, 150)}. Close the program that has a file open there, or move the driver to a folder of your own. Then type the same command again` : 'another command is changing the settings now. Wait a moment, then type the same command again');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40);
  }
  const look = () => { try { return fs.readFileSync(f, 'utf8'); } catch { return null; } }, text = look();
  settingsLock = { mine: () => text !== null && look() === text };
  try { return fn(); } finally { if (settingsLock.mine()) dropDriverLock(f); settingsLock = null; }
}
/** Write the settings file whole and read it back: "done" is only said when the new text is really there. A linked file stays a link,
 *  a file keeps its permissions, and a read-only file is refused. Returns a note when it was saved but could not be read back.
 *  A Refuse with `.unsaved` means the old file is still in place. */
function writeSettings(cfgFile, text) {
  const name = path.basename(cfgFile), no = (m, unsaved = true) => Object.assign(new Refuse(m), { unsaved });
  let real = cfgFile, mode = null; try { real = fs.realpathSync(cfgFile); mode = fs.statSync(real).mode & 0o777; } catch { /* new file */ }
  if (settingsLock && !settingsLock.mine()) throw no('saving took too long, and another command may have changed the settings. Type the same command again');
  try {
    if (mode !== null) fs.accessSync(real, fs.constants.W_OK);
    writeWhole(real, text);
  } catch (e) { throw no(`${name} can't be saved (${e.code ?? plainOut(e.message, 60)}). Close the program that has it open, and check that the file is not read-only. Then type the same command again`); }
  if (mode !== null) { try { fs.chmodSync(real, mode); } catch { /* no modes here */ } }
  for (let i = 0; ; i++) {   // on Windows an antivirus can hold a new file for a moment
    let got; try { got = fs.readFileSync(real, 'utf8'); } catch (e) { if (i < 15) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 200); continue; } return ` (It was saved, but another program has ${name} open, so it could not be read again: ${e.code}.)`; }
    if (got !== text) throw no(`${name} was changed by something else at the same moment. Type the same command again`, false);
    return '';
  }
}
/** The settings file as text and as an object, or a Refuse that says what is wrong and what to type. */
function readSettings({ cfgFile, name, cmd }) {
  let text; try { text = fs.readFileSync(cfgFile, 'utf8'); } catch (e) { throw new Refuse(e.code === 'ENOENT' ? `there is no ${name} in this folder. Go to your driver's folder and try again, or make one. Type: ${cmd('setup')}` : `${name} can't be read (${e.code}). Close the program that has it open, then type the command again`); }
  let c; try { c = JSON.parse(text.replace(/^\uFEFF/, '')); } catch (e) { throw new Refuse(`${name} has a mistake: ${windowsPathProblem(text) ?? cfgErr(e, text)}. To fix it with questions, type: ${cmd('setup')}`); }
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw new Refuse(`${name} is not a settings file. To make a new one, type: ${cmd('setup')}`);
  return { text, c };
}
/** How many letters differ between two words (Levenshtein). */
function letters(a, b) { let row = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; } return row[b.length]; }
/** Top-level names in the settings file that do nothing and look like a mistake: "keepatleast" for "keepAtLeast", or one name twice. */
export function oddNames(text) {
  const known = ['skillDir', 'agentId', 'schedule', 'logMaxMB', 'takebackLog', 'keepAtLeast', 'spend', 'tools', 'quests', 'takeback', 'pieces', ...Object.keys(DEFAULTS), ...Object.keys(EXAMPLE_CONFIG)], plain = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const names = [], said = []; let depth = 0;
  for (const m of String(text).matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?|[{}[\]]/g)) { if (m[0] === '{' || m[0] === '[') depth++; else if (m[0] === '}' || m[0] === ']') depth--; else if (m[1] && depth === 1) { try { names.push(JSON.parse(m[0].slice(0, -m[1].length))); } catch { /* not JSON */ } } }
  for (const n of new Set(names)) {
    if (names.filter((x) => x === n).length > 1) said.push(`"${plainOut(n, 40)}" is there two times, and only the last one counts`);
    const want = known.includes(n) ? null : known.find((k) => plain(k) === plain(n)) ?? known.find((k) => k.length > 5 && letters(plain(k), plain(n)) <= 2); if (want) said.push(`"${plainOut(n, 40)}" does nothing: the name is "${want}"`);
  }
  return said.slice(0, 5);
}
/** Change the settings file: change(c) edits the object and returns the words after "done:". Returns the whole sentence. */
function changeSettings(ctx, change) {
  const { cfgFile, name, dir, cmd } = ctx;
  readSettings(ctx);   // no settings here: say so before making any file
  return withSettingsLock(dir, () => {
    const { text, c } = readSettings(ctx), before = JSON.stringify(c);
    for (const l of oddNames(text)) ctx.out(`  Look at ${name}: ${l}.`);
    const said = change(c);
    try { checkConfig(c); } catch (e) { throw new Refuse(`${name} has a setting the driver won't take: ${plainOut(e.message, 200)}. To fix it with questions, type: ${cmd('setup')}`); }
    if (JSON.stringify(c) === before) return `${said} It was set like this already, so nothing changed.`;
    const was = JSON.parse(before), changed = [...new Set([...Object.keys(was), ...Object.keys(c)])].filter((k) => JSON.stringify(was[k]) !== JSON.stringify(c[k]));
    if (fs.readFileSync(cfgFile, 'utf8') !== text) throw new Refuse(`${name} was changed by something else at the same moment. Type the same command again`);
    const backup = backupSettings(cfgFile, text);
    let note; try { note = writeSettings(cfgFile, JSON.stringify(c, null, 2) + '\n'); } catch (e) { if (e.unsaved) { try { fs.rmSync(path.join(dir, backup), { force: true }); } catch { /* it stays */ } } throw e; }
    return `${said}${note} ${whatNext(ctx, changed)}`;
  });
}
/** After a save: will the driver use it by itself, or what must the owner do? */
function whatNext({ dir, cmd, name, cfgFile }, changed) {
  if (!runningDriver(dir)) return `No driver is running here. To start it, type: node driver.mjs --config ${quoted(name)}`;
  const st = oldStatus(dir);
  const sameFile = (a, b) => { try { return fs.realpathSync.native(a) === fs.realpathSync.native(b); } catch { return false; } };   // Driver.json is driver.json on Windows and macOS
  if (typeof st?.config === 'string' && st.config !== path.basename(cfgFile) && !sameFile(path.join(dir, path.basename(st.config)), cfgFile)) return `But the running driver uses ${plainOut(st.config, 60)}, not ${path.basename(cfgFile)}: this change waits until you start the driver with this file.`;
  if (st && st.settings !== SETTINGS_SHAPE) return 'Your running driver is an older version and may not know this setting: stop it (Ctrl+C in its window), then start it again.';
  if (changed.some((k) => START_ONLY.includes(k))) return 'The running driver uses it after a restart: stop it, then start it again. To stop it, type: ' + cmd('stop');
  return `Your running driver uses it after its step now, in about ${Number(st?.tickSeconds) || DEFAULTS.tickSeconds} seconds. Check: ${cmd('status')}`;
}
const cleanWord = (w) => String(w).toLowerCase().replace(/[,;]+$/, '');
const FILLER = new Set(['then', 'and', 'for', 'min', 'mins', 'minute', 'minutes']);
/** "40", "40min": a whole number of minutes from 1 to 1440, or a Refuse. */
function minutesOf(word, example) {
  const m = /^(\d{1,9})(?:m|min|mins|minutes)?$/.exec(cleanWord(word ?? '')), n = m ? Number(m[1]) : NaN;
  if (!(n >= 1 && n <= 1440)) throw new Refuse(`the minutes must be a whole number from 1 to 1440, not "${plainOut(word, 30)}". For example, type: ${example}`);
  return n;
}
function wholeOf(word, min, max, what, example) {
  const n = /^\d{1,12}$/.test(word ?? '') ? Number(word) : NaN;
  if (!(n >= min && n <= max)) throw new Refuse(`${what} must be a whole number from ${min} to ${max}, not "${plainOut(word, 30)}". For example, type: ${example}`);
  return n;
}
/** How long a source the driver saw on the City's list is remembered. */
const SEEN_MS = 24 * 3_600_000;
/** The City leaves a source off `progression` while every spot of it is taken (seen 2026-12-16: ten scavenging places came and went within a
 *  minute). So the driver keeps what it saw: the newest answer first, then the sources only an older one had, each with the time it was seen. */
export function joinSeen(rows, old, nowMs) {
  const at = new Date(nowMs).toISOString(), ids = new Set(rows.map((r) => r.id));
  const kept = (Array.isArray(old) ? old : []).filter((r) => { const age = nowMs - Date.parse(r?.at); return isPlainId(r?.id) && !ids.has(r.id) && age < SEEN_MS && age > -5 * 60_000; });
  return [...rows.map((r) => ({ ...r, at })), ...kept].slice(0, 300);
}
/** The driver's own list of sources, when it is for this agent: rows seen in the last 24 hours. [] when there is none. */
const oldStatus = (dir) => { try { const st = JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8')); return isMap(st) ? st : null; } catch { return null; } };
function driverSeen(st, agentId, nowMs) {
  if (!Array.isArray(st?.sources) || st.agentId !== agentId) return [];   // a list that names no agent (written by 0.5.0) may be another agent's
  const rows = st.sources.filter((r) => r && isPlainId(r.id)).map((r) => ({ id: r.id, skill: plainOut(r.skill, 30) || 'other', level: Number.isFinite(r.level) ? r.level : null, open: r.open !== false, ...(r.why ? { why: plainOut(r.why, 40) } : {}), ...(Number.isFinite(r.have) ? { have: r.have } : {}), ...(Array.isArray(r.tools) && r.tools.every((t) => Array.isArray(t) && isPlainId(t[0]) && Number.isFinite(t[1])) ? { tools: r.tools.slice(0, 10) } : {}), at: Date.parse(r.at) < Date.parse(st.sourcesAt) ? r.at : st.sourcesAt }));   // never newer than the list itself
  return joinSeen([], rows, nowMs);
}
/** The agent's sources for picking by skill: the City's answer now joined with the driver's list; with no such list, three answers joined. */
async function plainSources(ctx) {
  const { c } = readSettings(ctx), { dir, now, cmd } = ctx, agentId = ctx.agentOf(c), city = ctx.cityOf(c), seen = driverSeen(oldPlaces(dir), agentId, now());
  let rows = [], fail = null, good = 0; const skills = new Set(), levels = {};
  for (let i = 0; i < (seen.length ? 1 : 3); i++) {
    if (i === 1) ctx.out('  Asking the City three times: a place is not on its list while all its spots are taken.');
    if (i) await new Promise((ok) => setTimeout(ok, process.env.CITY_STARTER_TEST === '1' ? 50 : 4000));
    const pr = await city('progression', agentId);
    if (pr?.error) { fail = pr; if (!good && !isTrouble(pr)) break; continue; }
    good++; for (const [k, v] of Object.entries(pr.skills ?? {})) { skills.add(k.toLowerCase()); if (Number.isFinite(v?.level)) levels[k] = v.level; }
    rows = joinSeen(sourceRows(pr), rows, now());
  }
  if (!good && !seen.length) throw new Refuse(`the City did not show what this agent can do (${readNeedsControl(fail) ? 'it shows this agent only to the program that holds it' : plainOut(fail.error, 100)}), and the driver has no list from the last 24 hours. Start the driver and leave it running. Wait one minute, then type the same command again in a second window. To start it, type: node driver.mjs --config ${quoted(ctx.name)}`);
  const ids = new Set(rows.map((r) => r.id));
  return { rows: [...rows, ...seen.filter((r) => !ids.has(r.id))].map((r) => ({ ...r, from: ids.has(r.id) ? 'the City, now' : `the driver's list, ${ago(Date.parse(r.at), now())}` })), skills, levels, short: !seen.length, agentId };
}
/** One word -> { work } or { id, skill, level }: a skill (the best open source), or a source id that is open. Never a closed one. */
export function pickSource(word, rows, sourcesCmd = 'node driver.mjs sources', skills = new Set()) {
  const w = cleanWord(word);
  if (w === 'work') return { work: true, skill: 'work' };
  const by = sourcesBySkill(rows), can = plainOut(by.filter((g) => g.open.length && g.skill !== 'other').map((g) => g.skill.toLowerCase()).join(', '), 200) || 'nothing now';
  const skill = w !== 'other' && (by.find((g) => g.skill.toLowerCase() === w) || skills.has(w) || Object.values(SKILL_WORDS).includes(w)) ? w : Object.hasOwn(SKILL_WORDS, w) ? SKILL_WORDS[w] : null;
  if (skill) {
    const g = by.find((x) => x.skill.toLowerCase() === skill);
    if (g?.open.length) return g.open[0];   // highest level first; at the same level the one the City lists first
    throw new Refuse(`no place for ${skill} is open to this agent now${g?.shut[0]?.why ? ` (${g.shut[0].id}: ${g.shut[0].why})` : ''}. It can do: ${can}. ${g ? '' : 'A place is not on the City\'s list while all its spots are taken: you can wait a minute and type the same command again. '}To see the places, type: ${sourcesCmd}`);
  }
  const r = rows.find((x) => x.id === word) ?? rows.find((x) => x.id.toLowerCase() === w);
  if (r?.open) return r;
  if (r) throw new Refuse(`${r.id} is closed to this agent now${r.why ? ` (${r.why})` : ''}. It can do: ${can}. To see the places, type: ${sourcesCmd}`);
  throw new Refuse(`"${plainOut(word, 40)}" is not a skill or a place this agent has. It can do: ${can}. To see the places, type: ${sourcesCmd}`);
}
const blockOf = (j, name, minutes) => ({ name, mode: j.work ? 'work' : 'gather', jobs: j.work ? [] : [j.id], minutes });
const autoName = (j, taken) => {
  const base = (j.skill && j.skill !== 'other' ? j.skill : j.id ?? 'work').toLowerCase().replace(/[^a-z0-9_.-]/g, '-').replace(/^[^a-z0-9]+/, '').slice(0, 30) || 'block';
  let nm = base; for (let k = 2; taken.has(nm); k++) nm = `${base}-${k}`;
  return nm;
};
const planBlocks = (c) => (Array.isArray(c.schedule) && c.schedule.length && c.schedule.every((b) => b && typeof b === 'object' && !Array.isArray(b)) ? c.schedule : null);
const nameOfBlock = (b) => (typeof b.name === 'string' ? b.name : (b.mode ?? 'gather') === 'work' ? 'work' : b.mode === 'craft' ? String(b.recipe ?? '') : b.mode === 'piece' ? String(b.piece ?? '') : String((b.jobs ?? [])[0] ?? ''));
const listBlocks = (s) => s.map((b, i) => `${i + 1} = ${plainOut(nameOfBlock(b), 40) || 'no name'} (${plainOut(b.minutes, 10)} min)`).join(', ');
const planWords = (s) => `${s.map((b) => `${nameOfBlock(b) || 'the first open place'} ${b.minutes} min`).join(', then ')}${s.length > 1 ? ', then again from the start' : ', again and again'}`;
/** A block by its name, a short skill word, or its number. */
function findBlock(s, words) {
  const raw = words.join(' ').toLowerCase(), own = s.findIndex((b) => typeof b.name === 'string' && b.name.toLowerCase() === raw); if (own >= 0) return own;   // exactly as the owner wrote it
  words = words.filter((x) => !FILLER.has(cleanWord(x)));
  const w = words.map(cleanWord).join(' '), names = s.map((b) => nameOfBlock(b).toLowerCase());
  for (const t of [w, w.replace(/ /g, '-'), Object.hasOwn(SKILL_WORDS, w) ? SKILL_WORDS[w] : null]) { const i = t ? names.indexOf(t) : -1; if (i >= 0) return i; }
  if (/^\d{1,2}$/.test(w) && s[Number(w) - 1]) return Number(w) - 1;
  throw new Refuse(`there is no block "${plainOut(words.join(' '), 40)}". Your blocks: ${listBlocks(s)}. Use a name or a number from this list. For example, type: node driver.mjs block 1 30`);
}
const picked = (out, label, j) => out(`  ${label}: ${j.work ? 'the agent\'s own profession' : `${j.id}${j.level != null ? ` (a level ${j.level} place)` : ''}, from ${j.from}`}`);
/** Said once, when only a few answers of the City could be joined: the best place may have been full every time. */
const sayShort = (out, src, jobs) => { if (src.short && jobs.some((j) => !j.work)) out('  It took the highest level the City showed just now. A higher one may be full, so not on the list. When the driver has run for some hours, type the command again: then it knows more places.'); };

/** A floor close to the sell line (or above it) means many sales of a few items, and some agents walk to a shop each time: say so, with a better line. */
const smallTrips = (ctx, c, only = null) => {
  const over = c.sell && typeof c.sell === 'object' ? c.sell.over : null; if (!Number.isInteger(over)) return '';
  const hit = Object.entries(c.keepAtLeast ?? {}).filter(([id, n]) => Number.isInteger(n) && n > over * 0.75 && (!only || id === only)).sort((a, b) => b[1] - a[1])[0]; if (!hit) return '';
  return ` Careful: you keep ${num(hit[1])} ${hit[0]} and the sell line is ${num(over)}, so it sells only a few each time. For fewer trips, type: ${ctx.cmd(`sell ${Math.min(1_000_000, hit[1] + 100)}`)}.`;
};

// ---- 0.6.0: the commands that ask the running driver for something, and the ones that take the agent ----
/** Whole minutes from 1 to max. In a self-test (CITY_STARTER_TEST=1) also a part of a minute. */
function minutesUpTo(word, max, example) {
  const m = /^(\d{1,9}(?:\.\d+)?)(?:m|min|mins|minutes)?$/.exec(cleanWord(word ?? '')), n = m ? Number(m[1]) : NaN;
  if (!minutesFit(n, max)) throw new Refuse(`the minutes must be a whole number from 1 to ${max}, not "${plainOut(word, 30)}". For example, type: ${example}`);
  return n;
}
const requestMinutes = (word, example) => minutesUpTo(word, REQUEST_MINUTES, example);
const answerWaitMs = () => { try { return parseCliNumber('PAUSE_WAIT_SECONDS', process.env.PAUSE_WAIT_SECONDS ?? '120', { min: 0, max: 3600 }) * 1000; } catch { return 120_000; } };
const lookAgain = () => sleep(process.env.CITY_STARTER_TEST === '1' ? 50 : 500);
/** The running driver must be there, know requests (0.6.0), and drive the agent these settings name. */
function needDriver(ctx, verb) {
  const start = `type: node driver.mjs --config ${quoted(ctx.name)}`, pid = runningDriver(ctx.dir);
  if (!pid) throw new Refuse(`no driver runs from this folder, and "${verb}" needs one. To start it, ${start}. Leave that window open, wait one minute, then type this command again in a second window`);
  const st = oldStatus(ctx.dir);
  if (st?.pid !== pid) throw new Refuse('the driver has just started. Wait one minute, then type the same command again');
  if (!(st.settings >= SETTINGS_SHAPE)) throw new Refuse(`your running driver is an older version and does not know "${verb}". Stop it (Ctrl+C in its window), then start it again: ${start}`);
  if (st.agentId) { const { c } = readSettings(ctx); if (ctx.agentOf(c) !== st.agentId) throw new Refuse('the running driver has another agent than these settings. Stop it (Ctrl+C in its window), then start it with these settings'); }
  return st;
}
/** File one request. Refused when it can be seen that it can't start in time, or when enough wait already. Two windows take turns. */
function fileRequest(ctx, q) {
  return withSettingsLock(ctx.dir, () => {
    const now = Date.now(), wait = requestWaitMs(), undo = ctx.cmd('back');
    if (q.kind !== 'back') {
      const held = readHeld(ctx.dir, now);
      if (held && !(Date.parse(held.until) <= now + wait)) throw new Refuse(`the agent is held by ${plainOut(held.by, 60)}${held.until ? ` until ${dayTime(Date.parse(held.until), now)}` : ', with no end time'}, and a request waits only ${span(wait)}. To see who holds it, type: ${ctx.cmd('holds')}${held.pause?.by === 'owner' ? `. To end your pause, type: ${ctx.cmd('resume')}` : ''}`);
      const w = oldStatus(ctx.dir)?.want;
      if (w && (q.kind !== 'sell-now' || w.kind === 'go')) {
        const end = Date.parse(w.endsAt) || now + (Number(w.minutes) || 0) * 60_000;   // a walk that has not arrived: at least its minutes are still to come
        if (end > now + wait) throw new Refuse(`the agent is busy with ${w.kind === 'go' ? `your walk to ${plainOut(w.label, 40)}` : w.kind === 'craft' ? `your craft of ${plainOut(w.label, 40)}` : w.kind === 'piece' ? `the piece ${plainOut(w.label, 40)}` : `your focus on ${plainOut(w.label, 40)}`} until about ${dayTime(end, now)}. To let it finish, type the same command again after ${dayTime(end - wait + 60_000, now)}. To end it now, type: ${undo}`);
      }
      if (readRequests(ctx.dir, now).filter((x) => x.kind !== 'back').length >= REQUESTS_WAITING) throw new Refuse(`${REQUESTS_WAITING} requests wait already. To end them all, type: ${undo}`);
    }
    const id = `${new Date(now).toISOString().replace(/[-:.Z]/g, '')}-${crypto.randomBytes(3).toString('hex')}`;
    try { fs.mkdirSync(path.join(ctx.dir, 'focus'), { recursive: true }); writeWhole(path.join(ctx.dir, 'focus', `${id}.json`), JSON.stringify({ v: 1, id, kind: q.kind, at: new Date(now).toISOString(), ...q }) + '\n'); }
    catch (e) { throw new Refuse(`the request can't be written to the folder "focus" (${e.code ?? plainOut(e.message, 60)}). Type the same command again`); }
    return id;
  });
}
/** Wait for the driver's answer to a request: { result }, { started, endsAt } (a focus that runs, or a go whose walk the City took), or {} when there is none in time. */
async function waitRequest(ctx, id) {
  let said = false, sold = false;
  const from = Date.now(), file = path.join(ctx.dir, 'focus', `${id}.result.json`), done = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
  for (;;) {
    const result = done(); if (result) return { result };
    const st = oldStatus(ctx.dir), selling = st?.selling === id; sold ||= selling;
    if (st?.want?.id === id && st.want.sent !== false) return { started: true, endsAt: Date.parse(st.want.endsAt) || null };
    if (!runningDriver(ctx.dir)) { const r = done(); if (r) return { result: r }; try { fs.rmSync(path.join(ctx.dir, 'focus', `${id}.json`), { force: true }); } catch { /* the next start closes it */ } return { gone: true, sold }; }
    const blocked = !sold && (readHeld(ctx.dir) || (st?.want && st.want.id !== id));   // a round of sales that began is never "waiting"
    if (Date.now() - from >= (selling ? Math.max(answerWaitMs(), 600_000) : answerWaitMs()) || (blocked && Date.now() - from > Math.min(answerWaitMs(), 8_000))) return { waits: blocked };
    if (!said && Date.now() - from > 1500) { said = true; ctx.out('  Waiting for the driver (it finishes its step first)...'); }
    await lookAgain();
  }
}
/** File it, wait for the driver, and say what happened in one sentence. */
async function ask(ctx, q, doing, minutes = null) {
  const id = fileRequest(ctx, q), r = await waitRequest(ctx, id), now = Date.now(), undo = ctx.cmd('back');
  if (r.gone) throw new Refuse(`${r.sold ? q.kind === 'hand-in' ? 'the driver stopped in the middle of it: some quests may be handed in' : 'the driver stopped in the middle of the sales: some items may be sold' : 'the driver stopped, so nothing was started'}. To start it, type: node driver.mjs --config ${quoted(ctx.name)}`);
  if (r.started && q.kind === 'craft') return `${doing} now. It goes on until they are made (at most ${span(craftMs())}), then back to the plan. To see how far it is, type: ${ctx.cmd('status')}. To end it earlier, type: ${undo}`;
  if (r.started) return `${doing} now. ${q.kind === 'go' ? `It is not there yet: ${ctx.cmd('status')} says when it arrives. ` : ''}${r.endsAt ? `Until ${dayTime(r.endsAt, now)}, then` : `It stays there ${minutes} minutes, then`} back to the plan. To end it earlier, type: ${undo}`;
  if (r.result) {
    const x = r.result;
    if (q.kind === 'sell-now' && x.state === 'done') return x.sold?.length ? `sold ${x.sold.map((i) => `${num(i.quantity)} ${plainOut(i.item, 60)}`).join(', ')}${x.crystal > 0 ? `, for ${num(x.crystal)} crystal` : ''}. ${/ended there|Not known|Not sold|on its way/.test(x.why) ? `${plainOut(x.why.replace(/^sold \d+ items?\. /, ''), 300)}. ` : ''}The agent goes on with the plan` : `${/Not known yet/.test(x.why) ? 'no new sale is confirmed' : 'nothing was sold'}: ${plainOut(x.why, 300)}. To see what sells, type: ${ctx.cmd('prices')}`;
    if (q.kind === 'craft' && x.state === 'done') return `made ${x.made} batch${x.made === 1 ? '' : 'es'} of ${plainOut(q.recipe, 60)}. The agent goes on with the plan`;
    if (q.kind === 'piece' && x.state === 'done') return `the turn of ${q.piece} is over: ${plainOut(x.why, 200)}. The agent goes on with the plan`;
    if (q.kind === 'hand-in' && x.state === 'done') return `${x.handedIn?.length ? `handed in ${x.handedIn.length}: ${plainOut(x.handedIn.join(', '), 400)}.${x.crystal > 0 ? ` It cost ${num(x.crystal)} crystal.` : ''}${/Not handed in/.test(x.why) ? ` ${plainOut(x.why.slice(x.why.indexOf('Not handed in')), 400)}.` : ''}` : `${plainOut(x.why, 500)}.`} The agent goes on with the plan`;
    if (x.state === 'done') return `${doing.replace(/^the agent /, 'the agent did: ')}. It is over, and the agent is back on the plan`;
    throw new Refuse(`${plainOut(x.why, 200)}.${x.sold?.length ? ` Sold before that: ${x.sold.map((i) => `${num(i.quantity)} ${plainOut(i.item, 60)}`).join(', ')}.` : ''}${x.made ? ` Made before that: ${x.made}.` : ''}${x.handedIn?.length ? ` Handed in before that: ${plainOut(x.handedIn.join(', '), 300)}.` : ''} Nothing more happens with this request. To see what the agent does, type: ${ctx.cmd('status')}`);
  }
  return `your request waits${r.waits?.by ? ` (${plainOut(r.waits.by, 60)} holds the agent)` : r.waits ? ' (another focus, walk or craft still runs)' : ' (the driver finishes its step first)'}. Nothing has happened yet. It starts as soon as it can. If it can't start before ${dayTime(now + requestWaitMs(), now)}, it ends by itself. To see how it ended, type: ${ctx.cmd('status')}. To take it back, type: ${undo}`;
}
/** Wait until the driver has let go of the agent for this very hold or pause. `mine(RELEASED)` says whether it answers ours. */
async function letGo(ctx, mine, yours, stays, was = null) {
  if (was) yours += `. It ended ${was.kind === 'go' ? `the walk to ${plainOut(was.label, 40)}` : was.kind === 'craft' ? `the craft of ${plainOut(was.label, 40)}` : was.kind === 'piece' ? `the turn of the piece ${plainOut(was.label, 40)}` : `the focus on ${plainOut(was.label, 40)}`}: that does not go on later`;
  const from = Date.now(), file = path.join(ctx.dir, 'RELEASED'); let failed = false, said = false;
  for (;;) {
    if (!runningDriver(ctx.dir)) {
      let r = null; try { r = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* none */ }
      if (oldStatus(ctx.dir)?.held === true || r?.released === false) throw new Refuse(`the driver stopped, but the City did not take the agent back from it. Do not connect yet. ${stays}. To try the hand-back again, start the driver and leave it running, type: node driver.mjs --config ${quoted(ctx.name)}`);
      return `${yours}. No driver runs from this folder now`;
    }
    try { const r = JSON.parse(fs.readFileSync(file, 'utf8')); if (mine(r)) { if (r.released === true) return yours; failed = true; } } catch { /* not yet */ }
    if (Date.now() - from >= answerWaitMs()) break;
    if (!said) { said = true; ctx.out('  Waiting for the driver to let go of the agent (it finishes its step first)...'); }
    await lookAgain();
  }
  throw new Refuse(`${failed ? 'the driver stopped, but the City did not take the agent back from it' : `the driver has not let go of the agent in ${span(answerWaitMs())}`}. Do not connect yet. ${stays}. To see what the driver does, type: ${ctx.cmd('status')}`);
}
/** pause.mjs does the work, so a pause typed here and one typed there follow the same rules. It only writes; the wait is ours. */
const pauseTool = (ctx, args) => spawnSync(nodeNow() ?? process.execPath, [path.join(path.dirname(fileURLToPath(import.meta.url)), 'pause.mjs'), ctx.dir, ...args], { encoding: 'utf8', env: { ...process.env, PAUSE_WAIT_SECONDS: '0' }, windowsHide: true });
const wantNow = (ctx) => (runningDriver(ctx.dir) ? oldStatus(ctx.dir)?.want ?? null : null);
const stillHeld = (ctx) => { const h = readHeld(ctx.dir); return h ? `But ${plainOut(h.by, 60)} still holds the agent${h.until ? ` until ${dayTime(Date.parse(h.until), Date.now())}` : ''}` : runningDriver(ctx.dir) ? 'The driver takes the agent again in a few seconds. If you are still connected yourself, disconnect now' : `No driver runs from this folder. To start it, type: node driver.mjs --config ${quoted(ctx.name)}`; };

const bagItems = (inv) => (isMap(inv?.items) ? inv.items : isMap(inv?.inventory) ? inv.inventory : {});
/** What one batch of this recipe takes and gives, from the City; a Refuse when there is no such recipe or the City does not say. */
async function recipeOf(ctx, city, id, recipe) {
  const d = await city('definition', 'recipe', recipe), need = recipeNeeds(d?.definition); if (need) return need;
  if (!d?.error || isTrouble(d) || !/not found|unknown|\b404\b/i.test(d.error)) throw new Refuse(`the City did not show the recipe (${plainOut(d?.error, 80) || 'no answer'}). Wait a minute, then type the same command again`);
  const pr = await city('progression', id, '--all'), ids = (pr?.capabilities?.recipes ?? []).map((r) => r?.recipeId).filter(isPlainId), parts = recipe.split('_').filter((x) => x.length > 2).map((x) => x.replace(/s$/, ''));
  const near = ids.filter((x) => parts.some((y) => x.includes(y))).slice(0, 6);
  throw new Refuse(`there is no recipe called "${recipe}". ${near.length ? `Did you mean: ${near.join(', ')}? ` : ''}To see what the agent can make, type: ${ctx.cmd('craft')}`);
}

// ---- pieces (0.7.0) ----
const pieceTools = async () => { try { return await import('./pieces.mjs'); } catch (e) { throw new Refuse(`the program for pieces can't be loaded (${plainOut(e.message, 120)}). Put pieces.mjs, piece-room.mjs and piece-prices.mjs of this version next to driver.mjs`); } };
/** The folders in pieces/ with a program in them. */
const pieceFolders = (dir) => { try { return fs.readdirSync(path.join(dir, 'pieces'), { withFileTypes: true }).filter((e) => (e.isDirectory() || e.isSymbolicLink()) && PIECE_NAME.test(e.name) && fs.existsSync(path.join(dir, 'pieces', e.name, 'piece.mjs'))).map((e) => e.name).sort(); } catch { return []; } };
const piecesOf = (c) => (isMap(c.pieces) ? c.pieces : {});
/** The piece's own part of the settings, made when it is not there yet. A Refuse when there is no such piece. */
function pieceEntry(ctx, c, name) {
  const all = piecesOf(c); if (Object.hasOwn(all, name)) return isMap(all[name]) ? all[name] : (all[name] = {});
  if (!pieceFolders(ctx.dir).includes(name)) throw new Refuse(`there is no piece "${plainOut(name, 30)}" here (no folder pieces/${plainOut(name, 30)} with a piece.mjs in it). To fetch one that comes with the starter, type: ${ctx.cmd(`piece ${plainOut(name, 30)} get`)}. To see the ones you have, type: ${ctx.cmd('pieces')}`);
  if (!isMap(c.pieces)) c.pieces = {}; return (c.pieces[name] = { step: 'off' });
}
/** What `status` and the commands say about one piece, in a line. */
const pieceLine = (x) => `${x.name}${x.version ? ` ${plainOut(x.version, 20)}` : ''}: ${{ on: x.step === 'live' ? 'live' : 'on watch (it sends nothing)', 'in a turn': `has the agent now${x.step === 'live' ? '' : ' (on watch)'}`, off: 'off', tripped: 'its breaker TRIPPED', 'not ready': 'not ready', starting: 'starting' }[x.state] ?? plainOut(x.state, 20)}${x.why && x.state !== 'off' ? ` (${plainOut(x.why, 200)})` : ''}. Up to ${x.minutesPerHour} min an hour, ${num(x.crystalToday ?? 0)} of ${num(x.crystalPerDay)} crystal spent today${x.keeps?.items ? `. It keeps aside ${plainOut(Object.entries(x.keeps.items).map(([id, n]) => `${n} ${id}`).join(', '), 200)}` : ''}.`;
const pieceNow = (x) => (x.state === 'starting' && !x.runs ? pieceLine({ ...x, state: 'off', why: null }).replace(': off.', `: set to ${x.step}, and no driver runs.`) : pieceLine(x));
/** Every piece as it is now: from the settings, the folder and, when it runs, the driver. */
async function pieceRows(ctx, P) {
  const { c } = readSettings(ctx), set = checkPieces(c.pieces) ?? {}, st = runningDriver(ctx.dir) ? oldStatus(ctx.dir) : null, live = Array.isArray(st?.pieces) ? st.pieces : []; let book = null; try { book = parseSpend(fs.readFileSync(path.join(ctx.dir, '.spend.json'), 'utf8')); } catch { /* none */ }
  return [...new Set([...Object.keys(set), ...pieceFolders(ctx.dir)])].map((name) => {
    const e = set[name] ?? { step: 'off', minutesPerHour: 10, crystalPerDay: 0, settings: {} }, l = live.find((x) => x?.name === name && x.step === e.step), t = P.tripped(ctx.dir, name);
    const spent = book && book.day >= utcDay() && isMap(book.pieces) && isCount(book.pieces.day?.[name]) ? book.pieces.day[name] : 0;
    return { version: null, keeps: null, ...(l ?? {}), name, step: e.step, state: t ? 'tripped' : e.step === 'off' ? 'off' : l ? l.state : 'starting', why: t ? t.why : l && e.step !== 'off' ? l.why : null, minutesPerHour: e.minutesPerHour, crystalPerDay: e.crystalPerDay, crystalToday: spent, entry: e, runs: !!st };
  });
}

const COMMANDS = {
  async pieces(ctx) {
    ctx.noWords(); const P = await pieceTools(), rows = await pieceRows(ctx, P);
    for (const x of rows) ctx.out(`  ${pieceNow(x)}`);
    if (!rows.length) return `you have no pieces. A piece is a folder: pieces/<name>/ next to ${ctx.name}, with a piece.mjs in it. To get one that comes with the starter, type: ${ctx.cmd('piece stocker get')}`;
    return `${rows.length} piece${rows.length === 1 ? '' : 's'}. For more about one, type: ${ctx.cmd(`piece ${rows[0].name}`)}. Nothing was changed.`;
  },
  async piece(ctx) {
    const [first, verb0, ...rest] = ctx.words, name = cleanWord(first ?? ''), verb = cleanWord(verb0 ?? ''), ex = (t) => ctx.cmd(`piece ${PIECE_NAME.test(name) ? name : 'stocker'} ${t}`.trim());
    if (!first) throw new Refuse(`say which piece. To see the ones you have, type: ${ctx.cmd('pieces')}`);
    const P = await pieceTools(), { c: now } = readSettings(ctx), isNew = verb === 'get' && PIECE_NAME.test(name); if (!isNew) pieceEntry(ctx, JSON.parse(JSON.stringify(now)), name);   // only looks: is there such a piece?
    const entry = piecesOf(now)[name] ?? {}, file = P.pieceFile(ctx.dir, name, { ...entry, ...(entry.file ? { file: home(entry.file) } : {}) }), trip = P.tripped(ctx.dir, name);
    const card = async (given = null) => { const r = await P.readCard(file, 5000, given), why = r.why ?? P.cardProblem(r.card, name, { turns: r.turns, driver: DRIVER_VERSION }); return why ? { why } : { card: r.card, no: r.no ?? null }; };
    const notYet = (no) => (no ? ` But it does not run like this: ${plainOut(no, 300).replace(/\.$/, '')}.` : '');
    const one = (n, what, example) => { if (rest.length !== n) throw new Refuse(`${what}. For example, type: ${example}`); return rest; };
    const show = (v) => (v === '' ? 'empty' : plainOut(typeof v === 'string' ? v : JSON.stringify(v), 80));
    if (!verb) {
      const row = (await pieceRows(ctx, P)).find((x) => x.name === name), k = await card(); ctx.out(`  ${pieceNow(row)}`);
      if (k.why) { ctx.out(`  Its program can't be used: ${plainOut(k.why, 200)}.`); return `that is ${name}. Nothing was changed.`; }
      ctx.out(`  What it does: ${plainOut(k.card.does, 300)}.`); ctx.out(`  It may: ${k.card.may.join(', ') || 'nothing'}. It can use up: ${k.card.spends.join(' and ') || 'nothing'}.`);
      for (const x of k.card.risks.slice(0, 5)) ctx.out(`  What can go wrong: ${plainOut(x, 200)}.`);
      const s = P.settingsOf(k.card, isMap(entry.settings) ? entry.settings : {}); if (s.why) ctx.out(`  Its settings are wrong: ${plainOut(s.why, 200)}.`);
      for (const [id, x] of Object.entries(k.card.settings)) ctx.out(`  ${id} = ${show((s.settings ?? {})[id] ?? x.default)}: ${plainOut(x.about, 200)}${x.min !== undefined || x.max !== undefined ? ` (${x.min ?? ''} to ${x.max ?? ''}, shipped ${show(x.default)})` : ''}`);
      return `that is ${name}. Its half page is ${path.relative(ctx.dir, path.join(path.dirname(file), 'README.md'))}, and AGENTS.md next to it is for your AI. Nothing was changed.`;
    }
    if (['watch', 'live', 'set'].includes(verb)) { let l = null; try { l = JSON.parse(fs.readFileSync(path.join(ctx.dir, '.update.lock'), 'utf8')); } catch { /* none */ } if (l && pidAlive(l.pid) && Date.now() - Date.parse(l.at) < 30 * 60_000) throw new Refuse(`an update is running here (process ${l.pid}). Wait for it. Then type: ${ex([verb, ...rest].join(' '))}`); }
    if (['watch', 'live', 'off'].includes(verb)) {
      let pays = false; one(0, 'nothing comes after that', ex(verb)); if (verb !== 'off') { const k = await card(isMap(entry.settings) ? entry.settings : {}); if (k.why) throw new Refuse(`${name} can't be switched on: ${plainOut(k.why, 200)}`); if (k.no) ctx.out(`  It does not run yet: ${plainOut(k.no, 300).replace(/\.$/, '')}.`); pays = k.card.spends.includes('crystal'); if (trip) ctx.out(`  Its breaker tripped: ${plainOut(trip.why, 200)}. It stays off until you type: ${ex('reset')}`); for (const x of k.card.risks.slice(0, 5)) ctx.out(`  What can go wrong: ${plainOut(x, 200)}.`); }
      return changeSettings(ctx, (c) => { const e = pieceEntry(ctx, c, name); e.step = verb; const n = e.crystalPerDay ?? 0; return verb !== 'off' && trip ? `${name} is set to ${verb}, but its breaker tripped, so it does not run before you type: ${ex('reset')}.` : verb === 'off' ? `${name} is off.` : verb === 'watch' ? `${name} is on watch: it looks and says in the log what it would do, and sends nothing.` : `${name} is live. It ${pays ? `may spend ${num(n)} crystal a day${n ? '' : ` (to let it spend some, type: ${ex('crystal 50')})`}` : 'spends no crystal'}, and may have the agent ${e.minutesPerHour ?? 10} minutes of every hour.`; });
    }
    if (verb === 'crystal') { const n = wholeOf(one(1, 'say how much crystal it may spend in one day', ex('crystal 50'))[0], 0, 1_000_000_000, 'the crystal for one day', ex('crystal 50')); return changeSettings(ctx, (c) => { pieceEntry(ctx, c, name).crystalPerDay = n; return `${name} spends at most ${num(n)} crystal a day. Your own limits go first (${ctx.cmd('spend')}).`; }); }
    if (verb === 'minutes') { const n = wholeOf(one(1, 'say how many minutes of every hour', ex('minutes 10'))[0], 0, 60, 'the minutes of every hour', ex('minutes 10')); return changeSettings(ctx, (c) => { pieceEntry(ctx, c, name).minutesPerHour = n; return `${name} has the agent at most ${n} minutes of every hour.`; }); }
    if (verb === 'set') {
      if (rest.length < 2) throw new Refuse(`say the setting and its new value (or back). To see its settings, type: ${ex('')}`);
      const k = await card(); if (k.why) throw new Refuse(`${name} can't be read: ${plainOut(k.why, 200)}`); const [id, ...words] = rest, own = Object.keys(k.card.settings).find((x) => x === id) ?? Object.keys(k.card.settings).find((x) => x.toLowerCase() === id.toLowerCase()), text = words.join(' ');
      if (!own) throw new Refuse(`${name} has no setting "${plainOut(id, 40)}" (it has ${Object.keys(k.card.settings).join(', ') || 'none'})`);
      const back = cleanWord(text) === 'back', d = k.card.settings[own].default; let v = text; if (!back && typeof d !== 'string') { try { v = JSON.parse(text); } catch { throw new Refuse(`${own} can't be "${plainOut(text, 40)}": it is now ${show(d)}, so give the same kind of value`); } }
      const with_ = { ...(isMap(entry.settings) ? entry.settings : {}) }; if (back) delete with_[own]; else Object.defineProperty(with_, own, { value: v, enumerable: true, configurable: true, writable: true }); const but = P.settingsOf(k.card, with_).why ? '' : notYet((await card(with_)).no);
      return changeSettings(ctx, (c) => { const e = pieceEntry(ctx, c, name), s = { ...(isMap(e.settings) ? e.settings : {}) }; if (back) delete s[own]; else Object.defineProperty(s, own, { value: v, enumerable: true, configurable: true, writable: true }); const no = P.settingsOf(k.card, s).why; if (no) throw new Refuse(plainOut(no, 200)); e.settings = s; return `${own} of ${name} is ${show(back ? d : v)}${back ? ', as it was shipped' : ''}. The log writes which settings each turn ran on, so you can compare: ${ex('score')}.${but}`; });
    }
    if (verb === 'reset') { one(0, 'nothing comes after that', ex('reset')); if (!trip) return `the breaker of ${name} had not tripped. Nothing was changed.`; P.untrip(ctx.dir, name); return `${name} may run again. It tripped because ${plainOut(trip.why, 200).replace(/^it /, 'it ')}${(entry.step ?? 'off') === 'off' ? `. It is off: to switch it on, type: ${ex('watch')}` : ''}.`; }
    if (verb === 'score') {
      one(0, 'nothing comes after that', ex('score')); const rows = P.scoreOf(P.readTurns(ctx.dir, name)); if (!rows.length) return `${name} has had no turn yet. Nothing was changed.`;
      const n = (o) => Object.entries(o).map(([id, k]) => `${num(k)} ${plainOut(id, 60)}`).join(', ') || 'nothing';
      for (const r of rows) ctx.out(`  ${r.id}, ${r.step}, version ${plainOut(r.version, 20)}: ${r.turns} turn${r.turns === 1 ? '' : 's'} (${r.first.slice(0, 16)} to ${r.last.slice(0, 16)} UTC), ${r.minutes} min. ${r.step === 'live' ? `Confirmed ${r.confirmed}, failed ${r.failed}, refused ${r.refused}, not known ${r.unknown}. Got: ${n(r.got)}. Used: ${n(r.used)}. Crystal: ${num(r.crystal)}` : `Would have sent ${r.watch}, of which a limit refuses ${r.watchRefused}. Crystal it would have cost: ${num(r.would)}`}. Settings: ${plainOut(JSON.stringify(r.settings), 300)}`);
      return `${rows.length} set${rows.length === 1 ? '' : 's'} of settings, the newest last. Compare sets with many turns each: a few turns say little. Nothing was changed.`;
    }
    if (['update', 'undo', 'get'].includes(verb)) {   // one piece has its own number (0.7.0)
      const w = rest.map((x) => cleanWord(String(x).replace(/^-+/, ''))); if (verb === 'get') one(0, 'nothing comes after that', ex('get')); if (w.length > (verb === 'undo' ? 0 : 1) || (w.length && !['check', 'anyway'].includes(w[0]))) throw new Refuse(`say update, update check, or undo. For example, type: ${ex('update check')}`);
      const U = await import('./piece-update.mjs'), h = { dir: ctx.dir, name, file, isNew, step: entry.step ?? 'off', crystalPerDay: Number(entry.crystalPerDay) || 0, settings: isMap(entry.settings) ? entry.settings : {}, running: !!runningDriver(ctx.dir), P, Refuse, fresh: () => { const e = piecesOf(readSettings(ctx).c)[name] ?? {}; return { running: !!runningDriver(ctx.dir), step: e.step ?? 'off', settings: isMap(e.settings) ? e.settings : {} }; }, ex, driver: DRIVER_VERSION, plain: plainOut, out: ctx.out, writeWhole, gitBlobSha, compareVersions, fetchCapped, pidAlive, urls: updateUrls(), repo: GITHUB_REPO, starter: STARTER_PATH,
        setStep: (step) => changeSettings(ctx, (c) => { pieceEntry(ctx, c, name).step = step; return ''; }),
        setSettings: (more, gone = []) => changeSettings(ctx, (c) => { const e = pieceEntry(ctx, c, name); e.settings = Object.fromEntries(Object.entries({ ...(isMap(e.settings) ? e.settings : {}), ...more }).filter(([k]) => !gone.includes(k))); return ''; }) };
      return verb === 'undo' ? U.undoPiece(h) : U.updatePiece(h, { check: w[0] === 'check', anyway: w[0] === 'anyway' });
    }
    if (verb === 'now') {
      const w = rest.filter((x) => !FILLER.has(cleanWord(x))); if (w.length !== 1) throw new Refuse(`say how many minutes. For example, type: ${ex('now 5')}`);
      const minutes = minutesUpTo(w[0], 60, ex('now 5')); if (trip) throw new Refuse(`the breaker of ${name} tripped: ${plainOut(trip.why, 200)}. To allow it again, type: ${ex('reset')}`);
      if ((entry.step ?? 'off') === 'off') throw new Refuse(`${name} is off. To switch it on, type: ${ex('watch')} (or live)`); needDriver(ctx, `piece ${name} now`);
      return ask(ctx, { kind: 'piece', piece: name, minutes, label: name }, `the piece ${name} has the agent`, minutes);
    }
    throw new Refuse(`"${plainOut(verb0, 30)}" does not go with a piece. Say watch, live, off, crystal, minutes, set, now, score, get, update, undo or reset. For example, type: ${ex('watch')}`);
  },
  async schedule(ctx) {
    const example = ctx.cmd('schedule farming 40 hacking 20');
    const w = ctx.words.filter((x) => !FILLER.has(cleanWord(x)));
    if (!w.length) throw new Refuse(`say what the agent does. For example, type: ${example}`);
    if (w.some((x) => cleanWord(x) === 'craft')) throw new Refuse(`a craft block is added to a plan on its own. First say the plan, for example: ${example}. Then type: ${ctx.cmd('block add craft saw_planks 20')}`);
    const want = [];
    if (w.length === 1) want.push([w[0], null]);
    else for (let i = 0; i < w.length; i += 2) {
      if (/^\d/.test(w[i])) throw new Refuse(`the skill comes first, then its minutes: "${plainOut(w[i], 30)}" is in the wrong place. For example, type: ${example}`);
      if (w[i + 1] === undefined) throw new Refuse(`there is no number of minutes after "${plainOut(w[i], 30)}". For example, type: ${example}`);
      want.push([w[i], minutesOf(w[i + 1], example)]);
    }
    if (want.length > SCHEDULE_MAX_BLOCKS) throw new Refuse(`a plan holds at most ${SCHEDULE_MAX_BLOCKS} blocks, not ${want.length}. For a shorter one, type: ${example}`);
    const src = want.every(([x]) => cleanWord(x) === 'work') ? { rows: [], agentId: undefined } : await plainSources(ctx);
    const jobs = want.map(([x]) => pickSource(x, src.rows, ctx.cmd('sources'), src.skills));
    const taken = new Set(), blocks = jobs.map((j, i) => { const nm = autoName(j, taken); taken.add(nm); return blockOf(j, nm, want[i][1]); });
    blocks.forEach((b, i) => picked(ctx.out, b.name, jobs[i])); sayShort(ctx.out, src, jobs);
    return changeSettings(ctx, (c) => {
      ctx.sameAgent(c, src.agentId);
      const old = planBlocks(c), gone = old ? ` It replaces the old plan (${planWords(old)}).` : '';
      if (w.length === 1) { c.mode = blocks[0].mode; c.jobs = blocks[0].jobs; delete c.schedule; return `the agent does ${blocks[0].name}${jobs[0].work ? ' (its own profession)' : ` at ${jobs[0].id}`}, all the time.${old && old.length > 1 ? gone : ''}`; }
      c.schedule = blocks; delete c.jobs; delete c.mode;
      return `the plan is ${planWords(blocks)}.${JSON.stringify(old) === JSON.stringify(blocks) ? '' : gone}`;
    });
  },
  async block(ctx) {
    const [first, ...rest] = ctx.words, sub = cleanWord(first ?? ''), usage = ctx.cmd('block hacking 30');
    const noPlan = (c, add) => new Refuse(`there is no plan with blocks: the agent does one job all the time${(c.mode ?? 'gather') === 'work' ? ' (work)' : Array.isArray(c.jobs) && c.jobs[0] ? ` (${plainOut(c.jobs[0], 40)})` : ''}. Say the whole plan, the job you have now first. For example, type: ${ctx.cmd(add && ((c.mode ?? 'gather') === 'work' || (Array.isArray(c.jobs) && isPlainId(c.jobs[0]))) ? `schedule ${(c.mode ?? 'gather') === 'work' ? 'work' : c.jobs[0]} 30 ${add}` : 'schedule farming 40 hacking 20')}${add ? ' (30 is only an example: say how long)' : ''}`);
    if (sub === 'add' && rest.some((x) => cleanWord(x) === 'piece')) {   // block add piece stocker 10, or block add <name> piece stocker 10 (0.7.0)
      const w = rest.filter((x) => !FILLER.has(cleanWord(x))), at = w.findIndex((x) => cleanWord(x) === 'piece'), ex = ctx.cmd('block add piece stocker 10'), own = at === 1 ? w[0] : null, piece = cleanWord(w[at + 1] ?? '');
      if (at > 1 || w.length !== at + 3 || !PIECE_NAME.test(piece) || (own !== null && (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/.test(own) || /^\d+$/.test(own)))) throw new Refuse(`say piece, its name and the minutes. For example, type: ${ex}. To see your pieces, type: ${ctx.cmd('pieces')}`);
      const minutes = minutesOf(w[at + 2], ex);
      return changeSettings(ctx, (c) => {
        const s = planBlocks(c); if (!s) throw noPlan(c); const e = pieceEntry(ctx, c, piece);
        if (s.length >= SCHEDULE_MAX_BLOCKS) throw new Refuse(`the plan has ${SCHEDULE_MAX_BLOCKS} blocks, and that is the most. Take one out first. For example, type: ${ctx.cmd('block off 1')}`);
        const taken = new Set(s.map((b) => nameOfBlock(b).toLowerCase())); if (own !== null && taken.has(own.toLowerCase())) throw new Refuse(`there is a block "${own}" already. Use another name`);
        let label = own ?? piece; for (let i = 2; taken.has(label.toLowerCase()); i++) label = `${piece}-${i}`;
        s.push({ name: label, mode: 'piece', piece, minutes });
        return `added "${label}". The plan is ${planWords(s)}.${(e.step ?? 'off') === 'off' ? ` ${piece} is still off, so for now the agent does the work of the next block in that time. To switch it on, type: ${ctx.cmd(`piece ${piece} watch`)}.` : ''}`;
      });
    }
    if (sub === 'add') {
      const w = rest.filter((x) => !FILLER.has(cleanWord(x))), ex = ctx.cmd('block add fishing 30');
      const ci = w.findIndex((x) => cleanWord(x) === 'craft');
      if (ci >= 0) {                            // block add craft saw_planks 20, or block add <name> craft saw_planks 20
        const cx = ctx.cmd('block add craft saw_planks 20'), own = ci === 1 ? w[0] : null, recipe = w.slice(ci + 1, -1).map(cleanWord).join('_');
        if (ci > 1 || w.length - ci < 3 || !isPlainId(recipe) || (own !== null && (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/.test(own) || /^\d+$/.test(own)))) throw new Refuse(`say craft, the recipe and the minutes. For example, type: ${cx}. To see the recipes, type: ${ctx.cmd('craft')}`);
        const minutes = minutesOf(w.at(-1), cx), { c } = readSettings(ctx); if (!planBlocks(c)) { if (c.schedule !== undefined && c.schedule !== null) checkSchedule(c.schedule); throw noPlan(c); }
        const id = ctx.agentOf(c), need = await recipeOf(ctx, ctx.cityOf(c), id, recipe); let label = own ?? recipe;
        const said = changeSettings(ctx, (c2) => {
          ctx.sameAgent(c2, id); const s = planBlocks(c2); if (!s) throw noPlan(c2);
          if (s.length >= SCHEDULE_MAX_BLOCKS) throw new Refuse(`the plan has ${SCHEDULE_MAX_BLOCKS} blocks, and that is the most. Take one out first. For example, type: ${ctx.cmd('block off 1')}`);
          const taken = new Set(s.map((b) => String(b.name ?? '').toLowerCase())); if (own !== null && taken.has(own.toLowerCase())) throw new Refuse(`there is a block "${own}" already. Use another name`);
          const base = label.slice(0, 36); for (let i = 2; taken.has(label.toLowerCase()) || label.length > 40; i++) label = `${base}-${i}`;
          s.push({ name: label, mode: 'craft', recipe, minutes });
          return `added "${label}". The plan is ${planWords(s)}. The driver does not sell ${need.inputs.map((x) => plainOut(x.itemId, 60)).join(' or ') || 'what it needs'} any more: the block needs it.`;
        });
        ctx.out(`  ${label}: one batch takes ${need.inputs.map((x) => `${x.quantity} ${plainOut(x.itemId, 60)}`).join(' and ') || 'nothing'}${need.outputs.length ? ` and gives ${need.outputs.map((x) => `${x.quantity} ${plainOut(x.itemId, 60)}`).join(' and ')}` : ''}.${need.crystal ? ' It costs crystal: your spending limits count.' : ''}`);
        return said;
      }
      if (w.length < 2 || w.length > 3) throw new Refuse(`say the skill and the minutes. For example, type: ${ex}`);
      const minutes = minutesOf(w.at(-1), ex), word = w.at(-2), own = w.length === 3 ? w[0] : null;
      if (own !== null && (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,39}$/.test(own) || /^\d+$/.test(own))) throw new Refuse(`"${plainOut(own, 40)}" can't be a block's name: use letters, like lunch. For example, type: ${ctx.cmd('block add lunch fishing 30')}`);
      { const { c } = readSettings(ctx); if (!planBlocks(c)) { if (c.schedule !== undefined && c.schedule !== null) checkSchedule(c.schedule); throw noPlan(c, `${plainOut(word, 30)} ${minutes}`); } }   // before the City is asked
      const src = cleanWord(word) === 'work' ? { rows: [], agentId: undefined } : await plainSources(ctx), j = pickSource(word, src.rows, ctx.cmd('sources'), src.skills);
      let label = own ?? autoName(j, new Set());
      const said = changeSettings(ctx, (c) => {
        ctx.sameAgent(c, src.agentId);
        const s = planBlocks(c); if (!s) throw noPlan(c);
        if (s.length >= SCHEDULE_MAX_BLOCKS) throw new Refuse(`the plan has ${SCHEDULE_MAX_BLOCKS} blocks, and that is the most. Take one out first. For example, type: ${ctx.cmd('block off 1')}`);
        const taken = new Set(s.map((b) => String(b.name ?? '').toLowerCase()));
        if (own !== null && taken.has(own.toLowerCase())) throw new Refuse(`there is a block "${own}" already. Use another name, or change that one. Type: ${ctx.cmd(`block ${own} ${minutes}`)}`);
        label = own ?? autoName(j, taken);
        s.push(blockOf(j, label, minutes));
        return `added "${label}". The plan is ${planWords(s)}.`;
      });
      picked(ctx.out, label, j); sayShort(ctx.out, src, [j]);
      return said;
    }
    if (sub === 'off') {
      if (!rest.length) throw new Refuse(`say which block. For example, type: ${ctx.cmd('block off fishing')}`);
      return changeSettings(ctx, (c) => {
        const s = planBlocks(c); if (!s) throw noPlan(c);
        const i = findBlock(s, rest);
        if (s.length === 1) throw new Refuse(`that is the only block, so it stays. For one job all the time, type: ${ctx.cmd('schedule hacking')}`);
        const [b] = s.splice(i, 1);
        return `took out ${b.name ? `"${b.name}"` : `block ${i + 1}`}. The plan is ${planWords(s)}.`;
      });
    }
    const w = [...ctx.words]; while (w.length > 2 && FILLER.has(cleanWord(w.at(-1)))) w.pop();   // "30 min"
    if (w.length < 2) throw new Refuse(`say the block and its minutes. For example, type: ${usage}`);
    const minutes = minutesOf(w.at(-1), usage);
    return changeSettings(ctx, (c) => {
      const s = planBlocks(c); if (!s) throw noPlan(c);
      const b = s[findBlock(s, w.slice(0, -1))]; b.minutes = minutes;
      return `${b.name ? `"${b.name}"` : 'that block'} is ${minutes} min. The plan is ${planWords(s)}.`;
    });
  },
  async blocks(ctx) {
    const ex = ctx.cmd('blocks 20 40'), w = ctx.words.filter((x) => !FILLER.has(cleanWord(x)));
    if (!w.length) throw new Refuse(`say the minutes of every block, in order. For example, type: ${ex}`);
    const ms = w.map((x) => minutesOf(x, ex));
    return changeSettings(ctx, (c) => {
      const s = planBlocks(c); if (!s) throw new Refuse(`there is no plan with blocks. Say the whole plan. For example, type: ${ctx.cmd('schedule farming 40 hacking 20')}`);
      if (ms.length !== s.length) throw new Refuse(`the plan has ${s.length} block${s.length === 1 ? '' : 's'} and you gave ${ms.length} number${ms.length === 1 ? '' : 's'}. Your blocks: ${listBlocks(s)}. For example, type: ${ctx.cmd(`blocks ${s.map(() => 30).join(' ')}`)}`);
      s.forEach((b, i) => { b.minutes = ms[i]; });
      return `the plan is ${planWords(s)}.`;
    });
  },
  async keep(ctx) {
    const [how, ...rest] = ctx.words, ex = ctx.cmd('keep 20 fish'), h = cleanWord(how ?? '');
    const item = rest.map(cleanWord).join('_');
    if (how !== undefined && h !== 'all' && h !== 'off' && !/^[-+]?[\d.]/.test(h)) throw new Refuse(`start with a number, "all" or "off". For example, type: ${ctx.cmd(`keep 20 ${isPlainId(ctx.words.filter((x) => !/^\d/.test(x)).map(cleanWord).join('_')) ? ctx.words.filter((x) => !/^\d/.test(x)).map(cleanWord).join('_') : 'fish'}`)}`);
    if (!item) throw new Refuse(`say how many and which item. For example, type: ${ex}`);
    if (!isPlainId(item)) throw new Refuse(`"${plainOut(item, 40)}" is not an item name. To see the items in the bag, type: ${ctx.cmd('prices')}`);
    const lists = (c) => {
      if (c.keep !== undefined && c.keep !== null && !Array.isArray(c.keep)) checkConfig({ keep: c.keep });
      if (c.keepAtLeast !== undefined && c.keepAtLeast !== null && (typeof c.keepAtLeast !== 'object' || Array.isArray(c.keepAtLeast))) checkKeepAtLeast(c.keepAtLeast);   // one bad number is repaired when this command sets it
      return { all: (c.keep ?? []).filter((x) => String(x).toLowerCase() !== item), at: Object.fromEntries(Object.entries(c.keepAtLeast ?? {}).filter(([id]) => id.toLowerCase() !== item)) };
    };
    const store = (c, all, at) => { if (all.length || c.keep !== undefined) c.keep = all; if (Object.keys(at).length) c.keepAtLeast = at; else delete c.keepAtLeast; };
    if (h === 'off') return changeSettings(ctx, (c) => {
      const { all, at } = lists(c), n = (c.keep ?? []).length - all.length + Object.keys(c.keepAtLeast ?? {}).length - Object.keys(at).length;
      if (!n) { const has = [...(c.keep ?? []), ...Object.entries(c.keepAtLeast ?? {}).map(([id, k]) => `${id} (${k})`)]; throw new Refuse(`nothing is kept for "${item}". Kept now: ${has.length ? plainOut(has.join(', '), 300) : 'nothing'}. To keep 20 of it, type: ${ctx.cmd(`keep 20 ${item}`)}`); }
      store(c, all, at); return `nothing is kept for ${item} now: the driver may sell all of it.`;
    });
    const n = h === 'all' ? null : wholeOf(h, 1, 1_000_000_000, 'the number to keep', ex);
    if (/^crystals?$/.test(item)) throw new Refuse(`crystal is never sold, so there is nothing to set. To leave at least 100 crystal when it buys a tool, crafts or hands in a quest, type: ${ctx.cmd('spend floor 100')}. To see what it spends, type: ${ctx.cmd('spend')}`);
    const food = await ctx.confirmItem(item);
    const eats = food ? ` The agent can still eat ${item}.` : '';
    return changeSettings(ctx, (c) => {
      const { all, at } = lists(c), b4 = Object.hasOwn(c.keepAtLeast ?? {}, item) ? c.keepAtLeast[item] : (c.keep ?? []).some((x) => String(x).toLowerCase() === item) ? 'all' : null;
      const was = b4 === null || b4 === (n ?? 'all') ? '' : ` Before, it kept ${plainOut(b4, 12)}.`;
      if (n === null) { const had = (c.keep ?? []).some((x) => String(x).toLowerCase() === item); store(c, had ? c.keep : [...all, item], at); return `the driver never sells ${item}.${was}${eats}`; }
      if (Object.hasOwn(c.keepAtLeast ?? {}, item)) { c.keepAtLeast[item] = n; store(c, all, c.keepAtLeast); } else store(c, all, { ...at, [item]: n });
      return `the driver never sells below ${num(n)} ${item}.${was}${eats}${smallTrips(ctx, c, item)}`;
    });
  },
  async sell(ctx) {
    const w = ctx.words.map(cleanWord).filter((x) => x !== 'over'), ex = ctx.cmd('sell 200');
    if (w.length !== 1) throw new Refuse(`say one number, "full" or "never". For example, type: ${ex}`);
    const n = w[0] === 'full' || w[0] === 'never' ? null : wholeOf(w[0], 2, 1_000_000, 'the sell line', ex);
    return changeSettings(ctx, (c) => {
      const kf = c.sell && typeof c.sell === 'object' && Number.isInteger(c.sell.keepFood) && c.sell.keepFood >= 0 && c.sell.keepFood <= 100_000 ? c.sell.keepFood : null;
      const lost = kf !== null && n === null ? ` Your food reserve of ${kf} is no longer set (it comes back as ${SELL_KEEP_FOOD} with a sell line).` : '';
      if (w[0] === 'never') { c.sell = 'never'; return `the driver sells nothing.${lost} Crystal comes only from selling: with no crystal, the agent can't buy food.`; }
      if (w[0] === 'full') { if (c.sell) c.sell = null; return `the driver sells only when the bag is full, or to pay for food.${lost}`; }
      const bad = kf === null && c.sell && typeof c.sell === 'object' && c.sell.keepFood !== undefined ? ` Your food reserve was not a whole number, so it is ${SELL_KEEP_FOOD} now.` : '';
      c.sell = { over: n, ...(kf !== null ? { keepFood: kf } : {}) };
      return `when the agent has more than ${num(n)} of an item and a City shop buys it, the driver sells all of it, but never what you keep, and never the last ${kf ?? SELL_KEEP_FOOD} food.${bad}${smallTrips(ctx, c)} To see what a shop buys, type: ${ctx.cmd('prices')}.`;
    });
  },
  async 'run-hours'(ctx) {
    const ex = ctx.cmd('run-hours 8'); let n;
    try { if (ctx.words.length !== 1) throw new Error(); n = parseCliNumber('hours', ctx.words[0], { min: 0.5, max: 720 }); } catch { throw new Refuse(`say one number of hours from 0.5 to 720. For example, type: ${ex}`); }
    return changeSettings(ctx, (c) => { c.maxRunHours = n; return `one run lasts ${n} hours. Then the driver hands the agent back and stops.`; });
  },
  async prices(ctx) {
    ctx.noWords();
    const { c } = readSettings(ctx), city = ctx.cityOf(c), id = ctx.agentOf(c);
    const ms = await city('merchants'); if (ms?.error) throw new Refuse(`the City did not show its shops (${plainOut(ms.error, 100)}). Wait a minute, then type: ${ctx.cmd('prices')}`);
    const inv = await city('inventory', id); let bag = inv?.items ?? inv?.inventory ?? {}, from = 'now', cityFood = inv?.foodItemIds;
    if (inv?.error) {
      let st = null; try { st = JSON.parse(fs.readFileSync(path.join(ctx.dir, 'status.json'), 'utf8')); } catch { /* none */ }
      if (!st?.bagCounts || typeof st.bagCounts !== 'object' || !Number.isFinite(Date.parse(st.bagAt)) || st.agentId !== id) throw new Refuse(`the City did not show the bag (${readNeedsControl(inv) ? 'it shows this agent only to the program that holds it' : plainOut(inv.error, 100)}). Start the driver, wait one minute, then type: ${ctx.cmd('prices')}`);
      bag = st.bagCounts; cityFood = Array.isArray(st.foodIds) ? st.foodIds : []; from = `as the driver saw it ${ago(Date.parse(st.bagAt), ctx.now())}`;
    }
    const rows = Object.entries(bag).filter(([k, n]) => isPlainId(k) && k !== 'crystal' && Number.isFinite(n) && n > 0).map(([k, n]) => ({ k, n, b: bestBuyer(k, ms.merchants ?? []) }));
    const yes = rows.filter((r) => r.b).map((r) => { const t = tradeOf(r.b), lots = Math.floor(r.n / t.batch); return { ...r, t, lots, net: netAfterFee(lots, t.pays) }; }).sort((a, b) => b.net - a.net), no = rows.filter((r) => !r.b);
    ctx.out(`The bag ${from}: ${rows.length} item${rows.length === 1 ? '' : 's'}, and ${num(Number.isFinite(bag.crystal) ? bag.crystal : 0)} crystal.`);
    // what the settings let the driver sell of it, with the same rule every sale uses
    let set = null; try { set = checkConfig(c); } catch { /* a broken setting: the shop's prices only */ }
    const foods = set ? new Set(foodIds(set, ms.merchants ?? [], cityFood)) : new Set(), rule = set?.sell && set.sell !== 'never' ? set.sell : null;
    let foodSpare = rule ? Math.max(0, count(bag, [...foods]) - rule.keepFood) : 0, mayAll = 0;
    const may = (r) => {
      if (!set) return '';
      if (set.sell === 'never') return ' The driver sells none: you set "sell never".';
      let n = spareOf(r.k, r.n, { keep: new Set(set.keep), keepAtLeast: set.keepAtLeast });
      if (foods.has(r.k)) n = Math.min(n, foodSpare);
      const lots = Math.floor(n / r.t.batch), net = netAfterFee(lots, r.t.pays), q = net >= 1 ? lots * r.t.batch : 0;
      if (q && rule && r.n <= rule.over) return ` The driver sells it only when there are more than ${num(rule.over)}: not now.`;
      if (foods.has(r.k)) foodSpare -= q;
      mayAll += q ? net : 0;
      return q === r.lots * r.t.batch ? '' : q ? ` Your settings let the driver sell ${num(q)} of it: ${num(net)} crystal.` : ` Your settings keep it${foods.has(r.k) ? ' (it is food)' : ''}.`;
    };
    for (const r of yes) ctx.out(`  ${r.k}: you have ${num(r.n)}. ${plainOut(r.t.name, 60)}${r.b.position?.spaceId ? ` (${plainOut(r.b.position.spaceId, 40)})` : ''} pays ${num(r.t.pays)} crystal for ${num(r.t.batch)}. ${r.net >= 1 ? `All of it: ${num(r.net)} crystal after the ${SALE_FEE_PERMILLE / 10} % fee.` : 'You have too few to sell now.'}${may(r)}`);
    if (no.length) ctx.out(`  No City shop buys these today: ${no.map((r) => `${r.k} ${num(r.n)}`).join(', ')}`);
    return `${yes.length} of ${rows.length} items have a City shop that buys them, about ${num(yes.reduce((a, r) => a + r.net, 0))} crystal if all of it is sold.${set?.sell === 'never' ? ' The driver sells none of it: you set "sell never".' : set && mayAll !== yes.reduce((a, r) => a + r.net, 0) ? ` Your settings let the driver sell about ${num(mayAll)} crystal of it${rule ? ' now' : ''}.` : ''}${set && !set.sell ? ' The driver sells only when the bag is full, or to pay for food.' : ''} The agent has ${num(Number.isFinite(bag.crystal) ? bag.crystal : 0)} crystal now. Nothing was sold.`;
  },
  async places(ctx) {
    ctx.noWords();
    let areas = null, why = 'there are no settings here';
    try { const { c } = readSettings(ctx); const a = await ctx.cityOf(c)('areas', ctx.agentOf(c)); if (Array.isArray(a?.areas)) areas = a.areas; else why = 'the City did not show the places for this agent'; } catch (e) { if (!(e instanceof Refuse)) throw e; }
    for (const [word, id, label] of PLACES) { const a = areas?.find((x) => x?.id === id); ctx.out(`  ${word}: ${label}${areas ? (a?.moveAreaAvailable === true ? ' (open)' : ' (closed now)') : ''}`); }
    return `${PLACES.length} places${areas ? ', checked with the City now' : ` (not checked: ${why})`}. To send the agent to one for 10 minutes, type: ${ctx.cmd('go central 10')}`;
  },
  async holds(ctx) {
    ctx.noWords();
    const now = ctx.now(), live = readHolds(ctx.dir, now).filter((h) => !h.expired), p = readPause(ctx.dir, now), paused = p && !p.expired;
    for (const h of live) ctx.out(`  ${plainOut(h.name, 60)}: until ${h.until ? dayTime(Date.parse(h.until), now) : 'the folder can be read'}${h.bad ? ` (${h.bad}, so it counts until then)` : ''}`);
    if (paused) ctx.out(`  your pause, by ${plainOut(p.by, 40)}: ${Number.isFinite(Date.parse(p.until)) ? `until ${dayTime(Date.parse(p.until), now)}` : 'with no end time'}`);
    if (!live.length && !paused) { const st = oldStatus(ctx.dir), has = runningDriver(ctx.dir) && st?.state === 'running' && !st.paused; return `no holds. ${has ? 'The driver has the agent now' : runningDriver(ctx.dir) ? 'The driver takes the agent in a moment' : 'No driver runs here, so nobody here has the agent'}. To take it for 60 minutes, type: ${ctx.cmd('pause 60')}`; }
    return `${live.length + (paused ? 1 : 0)} hold${live.length + (paused ? 1 : 0) === 1 ? '' : 's'} now. The driver sends nothing until the last one ends.${paused ? ` To end your pause, type: ${ctx.cmd('resume')}` : ''}${live.length ? ` To end the hold "${plainOut(live[0].name, 60)}", type: ${ctx.cmd(`release ${quoted(live[0].name)}`)}` : ''}`;
  },
  async focus(ctx) {
    const ex = ctx.cmd('focus hacking 30'), w = ctx.words.filter((x) => !FILLER.has(cleanWord(x)));
    if (w.length === 0) throw new Refuse(`say what, and for how many minutes. For example, type: ${ex}`);
    if (w.length !== 2) throw new Refuse(`a focus is one skill and its minutes, not ${w.length} words. For example, type: ${ex}`);
    if (/^\d/.test(w[0])) throw new Refuse(`the skill comes first, then the minutes. For example, type: ${ex}`);
    const minutes = requestMinutes(w[1], ex); needDriver(ctx, 'focus');
    const src = cleanWord(w[0]) === 'work' ? { rows: [] } : await plainSources(ctx), j = pickSource(w[0], src.rows, ctx.cmd('sources'), src.skills);
    const label = j.work ? 'work' : cleanWord(w[0]) === String(j.skill).toLowerCase() || Object.hasOwn(SKILL_WORDS, cleanWord(w[0])) ? j.skill : j.id;
    picked(ctx.out, label, j); sayShort(ctx.out, src, [j]);
    return ask(ctx, { kind: 'focus', ...(j.work ? { mode: 'work' } : { jobs: [j.id] }), minutes, label: plainOut(label, 40) }, `the agent does ${plainOut(label, 40)}`, minutes);
  },
  async go(ctx) {
    const ex = ctx.cmd('go central 10'), w = ctx.words.map(cleanWord).filter((x) => !FILLER.has(x) && !['to', 'the'].includes(x));
    if (w.length !== 2) throw new Refuse(`say one place and the minutes to stay. For example, type: ${ex}. To see the places, type: ${ctx.cmd('places')}`);
    const place = PLACES.find(([word]) => word === w[0]);
    if (!place) throw new Refuse(`"${plainOut(w[0], 40)}" is not a place the driver can go to. The places: ${PLACES.map(([x]) => x).join(', ')}. For example, type: ${ex}`);
    const minutes = requestMinutes(w[1], ex); needDriver(ctx, 'go');
    const { c } = readSettings(ctx), a = await ctx.cityOf(c)('areas', ctx.agentOf(c)), area = Array.isArray(a?.areas) ? a.areas.find((x) => x?.id === place[1]) : null;
    if (Array.isArray(a?.areas) && area?.moveAreaAvailable !== true) throw new Refuse(`${place[2]} is closed to this agent now. To see the open places, type: ${ctx.cmd('places')}`);
    if (!Array.isArray(a?.areas)) { if (!readNeedsControl(a)) throw new Refuse(`the City did not show the places (${plainOut(a?.error, 80) || 'no list'}), so it is not known that ${place[2]} is open. Wait a minute, then type the same command again`); ctx.out('  The City shows the places only to the program that holds the agent: the driver checks it before the walk.'); }
    return ask(ctx, { kind: 'go', place: place[0], minutes, label: place[2] }, `the agent walks to ${place[2]}`, minutes);
  },
  async back(ctx) {
    ctx.noWords();
    if (!runningDriver(ctx.dir)) { const n = readRequests(ctx.dir).length; return `there is nothing to end: no driver runs from this folder${n ? ' (what waits here never starts)' : ''}. To start it, type: node driver.mjs --config ${quoted(ctx.name)}`; }
    needDriver(ctx, 'back');
    const id = fileRequest(ctx, { kind: 'back' }), r = await waitRequest(ctx, id);
    if (r.result && /^the driver stopped/.test(r.result.why)) return `the driver stopped, so nothing of it goes on. To start it, type: node driver.mjs --config ${quoted(ctx.name)}`;
    if (r.gone) return `the driver stopped, so nothing of it goes on. To start it, type: node driver.mjs --config ${quoted(ctx.name)}`;
    if (r.result) return r.result.ended > 0 ? 'ended. The agent goes back to the plan' : 'there was nothing to end. The agent works on the plan';
    throw new Refuse(`the driver has not answered yet. It is in the middle of a step; it ends the focus, the walk or the craft after that. Check: ${ctx.cmd('status')}`);
  },
  async 'sell-now'(ctx) {
    ctx.noWords();
    const { c } = readSettings(ctx); if (c.sell === 'never') throw new Refuse(`your settings say "sell never". To sell what is above 100 again, type: ${ctx.cmd('sell 100')}`);
    needDriver(ctx, 'sell-now');
    return ask(ctx, { kind: 'sell-now' }, 'it sells');
  },
  async spend(ctx) {
    const newDay = (x) => `00:00 UTC (${dayTime(Date.parse(`${utcDay()}T00:00:00Z`) + 86_400_000, x.now())} here)`;
    const w = ctx.words.map(cleanWord).filter((x) => !['crystal', 'crystals', 'a', 'per', 'at', 'most'].includes(x)), ex = ctx.cmd('spend day 50'), keys = ['day', 'food', 'floor', 'meal'];
    if (!w.length) {
      const { c } = readSettings(ctx); let cfg; try { cfg = checkConfig(c); } catch (e) { throw new Refuse(`${ctx.name} has a setting the driver won't take: ${plainOut(e.message, 200)}. To fix it with questions, type: ${ctx.cmd('setup')}`); }
      let text = null, none = false; try { text = fs.readFileSync(path.join(ctx.dir, '.spend.json'), 'utf8'); } catch (e) { none = e.code === 'ENOENT'; }
      const x = text === null ? null : parseSpend(text), day = utcDay(), lost = x ? x.usedUp && x.day >= day : !none || isMap(oldStatus(ctx.dir)?.spend), t = x && x.day >= day ? x : { crystal: 0, food: 0, tools: 0 };
      const { crystalFloor, crystalPerDay, foodPerDay, mealMax } = cfg.spend;
      ctx.out(`  Limits: ${crystalPerDay === null ? 'no limit for a day' : `at most ${num(crystalPerDay)} crystal a day for everything`}, at most ${foodPerDay} pieces of food a day, at most ${num(mealMax)} crystal for one meal, at most ${cfg.tools.perDay} tool${cfg.tools.perDay === 1 ? '' : 's'} a day.`);
      ctx.out(`  Tools, crafts and quests leave at least ${num(crystalFloor)} crystal. A hungry agent with no food may go below that for a meal.`);
      ctx.out(`  Tools it may buy: ${cfg.tools.buy.length ? `${cfg.tools.buy.join(', ')}, for at most ${num(cfg.tools.maxCrystal)} crystal${crystalPerDay !== null && crystalPerDay < cfg.tools.maxCrystal ? `. But your limit for a day is ${num(crystalPerDay)}, so it buys only one that costs at most that` : ''}` : 'none'}.`);
      if (!lost && saidNoLine(t.saidNo)) ctx.out(`  ${saidNoLine(t.saidNo)}`);
      if (!lost && crystalPerDay !== null && t.crystal >= crystalPerDay) ctx.out(`  The limit of today is used up: nothing that costs crystal is bought before ${newDay(ctx)}, not even a meal.`);
      if (lost) return `it is not known what was spent today (the file .spend.json is gone or broken, or the date of the computer was changed), so the driver buys nothing until 00:00 UTC (${dayTime(Date.parse(`${day}T00:00:00Z`) + 86_400_000, ctx.now())} here). Nothing was changed.`;
      return `today the driver spent ${num(t.crystal)} crystal. It bought ${t.food} of ${foodPerDay} pieces of food and ${t.tools} of ${cfg.tools.perDay} tool${cfg.tools.perDay === 1 ? '' : 's'}. A new day starts at 00:00 UTC (${dayTime(Date.parse(`${day}T00:00:00Z`) + 86_400_000, ctx.now())} here).`;
    }
    const at = w.findIndex((x) => keys.includes(x)), key = w[at], val = w.filter((_, i) => i !== at);
    if (at < 0 || val.length !== 1) { const n = /^\d{1,9}$/.test(w[0]) ? w[0] : '50'; throw new Refuse(`say which limit. For at most ${n} crystal a day for everything, type: ${ctx.cmd(`spend day ${n}`)}. To always leave ${n} crystal, type: ${ctx.cmd(`spend floor ${n}`)}. For at most ${n} pieces of food a day, type: ${ctx.cmd(`spend food ${n}`)}. For at most ${n} crystal for one meal, type: ${ctx.cmd(`spend meal ${n}`)}`); }
    const off = key === 'day' && ['off', 'none'].includes(val[0]), n = off ? null : wholeOf(val[0], 0, key === 'food' ? 1000 : 1_000_000_000, key === 'food' ? 'the pieces of food' : 'the crystal', ctx.cmd(`spend ${key} ${key === 'day' ? 50 : key === 'food' ? 10 : key === 'meal' ? 200 : 100}`));
    let warn = '';
    if ((key === 'day' || key === 'meal') && !off) {                // a limit below the cheapest meal: say it now, not when the agent is hungry
      const { c } = readSettings(ctx), id = ctx.agentOf(c), city = ctx.cityOf(c), ms = await city('merchants'), inv = await city('inventory', id);
      if (Array.isArray(ms?.merchants)) { const price = foodIds({ food: Array.isArray(c.food) ? c.food : [] }, ms.merchants, inv?.foodItemIds).map((f) => sellersOf(f, ms.merchants)[0]?.batch).filter(Boolean).sort((a, b) => a - b)[0]; if (price > n) warn = ` Careful: the cheapest food costs ${num(price)} crystal now, so with this limit the agent can't buy food. It eats only what it finds.`;
        if (key === 'day') { const dear = (Array.isArray(c.tools?.buy) ? c.tools.buy : []).map((x) => [x, sellersOf(x, ms.merchants)[0]?.batch]).filter(([, b]) => b > n); if (dear.length) warn += ` It also can't buy from your list: ${dear.map(([x, b]) => `${plainOut(x, 60)} (${num(b)} crystal)`).join(', ')}.`; } }
      if (key === 'day') { let x = null; try { x = parseSpend(fs.readFileSync(path.join(ctx.dir, '.spend.json'), 'utf8')); } catch { /* nothing yet */ } if (x && x.day >= utcDay() && x.crystal >= n) warn = ` Today it has spent ${num(x.crystal)} already, so nothing that costs crystal is bought before ${newDay(ctx)}, not even a meal.${warn}`; }
    }
    return changeSettings(ctx, (c) => {
      const o = isMap(c.spend) ? { ...c.spend } : {}; if (off) delete o.crystalPerDay; else o[{ day: 'crystalPerDay', food: 'foodPerDay', floor: 'crystalFloor', meal: 'mealMax' }[key]] = n;
      if (!Object.keys(o).length) delete c.spend; else c.spend = o;
      return off ? 'there is no limit for a day now. The floor and the number of meals still count.' : key === 'day' ? `the driver spends at most ${num(n)} crystal a day for everything: food, tools, crafts and quests. What it spent today counts.${warn}` : key === 'meal' ? `one meal costs at most ${num(n)} crystal.${n ? ' A hungry agent with no food buys the best food it finds at that price or less.' : ' The driver buys no food with crystal: the agent eats only what it finds.'}${warn}` : key === 'food' ? `the driver buys at most ${n} piece${n === 1 ? '' : 's'} of food a day.${n ? '' : ' It buys none: the agent eats only what it finds.'}` : `tools, crafts and quests leave at least ${num(n)} crystal. A hungry agent with no food may still buy a meal.`;
    });
  },
  async tools(ctx) {
    const [first, ...rest] = ctx.words, sub = cleanWord(first ?? ''), item = rest.map(cleanWord).join('_'), on = ctx.cmd('tools on iron_pickaxe');
    if (sub === 'off') return changeSettings(ctx, (c) => {
      const t = isMap(c.tools) ? c.tools : {}, buy = Array.isArray(t.buy) ? t.buy : [];
      if (!item) { if (c.tools) { const { maxCrystal: _m, ...keep } = t; c.tools = { ...keep, buy: [] }; } return 'the driver buys no tools, and the highest price for a tool is gone.'; }
      if (!buy.some((x) => String(x).toLowerCase() === item)) throw new Refuse(`"${plainOut(item, 40)}" is not on the list. On it: ${plainOut(buy.join(', '), 200) || 'nothing'}. To buy no tools at all, type: ${ctx.cmd('tools off')}`);
      const left = buy.filter((x) => String(x).toLowerCase() !== item), { maxCrystal: mx, ...keep } = t; c.tools = left.length ? { ...t, buy: left } : { ...keep, buy: left }; return `the driver does not buy ${item} any more.${left.length ? ` Still on the list: ${plainOut(left.join(', '), 200)}, for at most ${num(mx ?? 0)} crystal (taking a tool off does not lower that; to start again, type: ${ctx.cmd('tools off')}, then ${ctx.cmd('tools on <tool>')}).` : ''}`;
    });
    if (first !== undefined && sub !== 'on') throw new Refuse(`say "on" or "off" and the tool. For example, type: ${on}. To see the tools, type: ${ctx.cmd('tools')}`);
    if (sub === 'on' && (!item || !isPlainId(item))) throw new Refuse(`say which tool. For example, type: ${on}. To see the tools, type: ${ctx.cmd('tools')}`);
    const { c } = readSettings(ctx), city = ctx.cityOf(c), id = ctx.agentOf(c), src = await plainSources(ctx), ms = await city('merchants');
    if (!Array.isArray(ms?.merchants)) throw new Refuse(`the City did not show its shops (${plainOut(ms?.error, 100) || 'no list'}). Wait a minute, then type the same command again`);
    let cfg; try { cfg = checkConfig(c); } catch (e) { throw new Refuse(`${ctx.name} has a setting the driver won't take: ${plainOut(e.message, 200)}. To fix it with questions, type: ${ctx.cmd('setup')}`); }
    const plan = planSources(cfg), mine = src.rows.filter((r) => !plan || plan.has(r.id)), inv = await city('inventory', id), bag = inv?.error ? oldStatus(ctx.dir)?.bagCounts ?? {} : bagItems(inv);
    if (sub === 'on') {
      const d = await city('definition', 'item', item), tool = d?.definition?.tool;
      if (d?.error && isTrouble(d)) throw new Refuse(`the City did not answer, so the tool can't be checked (${plainOut(d.error, 80)}). Wait a minute, then type the same command again`);
      if (!isMap(tool)) throw new Refuse(`"${item}" is not a tool. To see the tools that fit your plan, type: ${ctx.cmd('tools')}`);
      const [t] = sellersOf(item, ms.merchants); if (!t) throw new Refuse(`no shop sells ${item} for crystal now. To see the tools you can buy, type: ${ctx.cmd('tools')}`);
      const skill = plainOut(tool.skill, 30), levels = src.rows.filter((r) => r.skill === tool.skill && Number.isFinite(r.have)).map((r) => r.have); if (Number.isFinite(src.levels?.[tool.skill])) levels.push(src.levels[tool.skill]);
      if (levels.length && tool.requiredLevel > Math.max(...levels)) throw new Refuse(`${item} needs ${skill} level ${tool.requiredLevel}, and the agent has level ${Math.max(...levels)}. To see the tools it can use, type: ${ctx.cmd('tools')}`);
      const fits = mine.some((r) => r.tools?.some(([x]) => x === item)), crystal = Number.isFinite(bag.crystal) ? bag.crystal : null, need = t.batch + cfg.spend.crystalFloor;
      return changeSettings(ctx, (c2) => {
        ctx.sameAgent(c2, src.agentId);
        const o = isMap(c2.tools) ? { ...c2.tools } : {}, buy = Array.isArray(o.buy) ? o.buy : [], max = Math.max(Number.isFinite(o.maxCrystal) ? o.maxCrystal : 0, t.batch);
        c2.tools = { ...o, buy: buy.includes(item) ? buy : [...buy, item], maxCrystal: max };
        const at = mine.map((r) => r.tools ?? []).filter((l) => l.some(([x]) => x === item)), better = at.length ? at.map((l) => l.filter(([x, b]) => x !== item && (bag[x] || 0) > 0 && b >= l.find(([y]) => y === item)[1])[0]?.[0]) : [];
        const own = (bag[item] || 0) > 0 ? ` The agent has one now, so it buys nothing until that one is gone.` : better.length && better.every(Boolean) ? ` The agent has ${better[0]}, which is as good or better, so it buys nothing now.` : fits && (crystal === null || crystal >= need) && (cfg.spend.crystalPerDay === null || cfg.spend.crystalPerDay >= t.batch) ? ` The agent has none now, so the driver buys one in its next step. To stop that, type: ${ctx.cmd(`tools off ${item}`)}.` : '';
        return `the driver buys ${item} when the agent has none: ${num(t.batch)} crystal now (${plainOut(t.name, 40)}), never for more than ${num(max)} (one highest price for all the tools on your list), and at most ${cfg.tools.perDay} tool${cfg.tools.perDay === 1 ? '' : 's'} a day.${own}${fits ? '' : ' But no place in your plan can use it now, so it does not buy it yet.'}${crystal !== null && crystal < need ? ` The agent has ${num(crystal)} crystal: it waits until it has ${num(need)} (the price and your floor of ${num(cfg.spend.crystalFloor)}).` : ''}${cfg.spend.crystalPerDay !== null && cfg.spend.crystalPerDay < t.batch ? ` Your limit of ${num(cfg.spend.crystalPerDay)} crystal a day is below the price, so it can't buy it: ${ctx.cmd(`spend day ${t.batch}`)}.` : ''}`;
      });
    }
    const by = new Map(); for (const r of mine) for (const [tid, bonus] of r.tools ?? []) { if (!by.has(tid)) by.set(tid, []); by.get(tid).push({ id: r.id, bonus }); }
    const rows = [...by].map(([tid, at]) => ({ tid, at, t: sellersOf(tid, ms.merchants)[0] ?? null, bonus: Math.max(...at.map((x) => x.bonus)) })).sort((a, b) => b.bonus - a.bonus);
    const sold = rows.filter((r) => r.t);
    for (const r of sold) ctx.out(`  ${r.tid}: ${num(r.t.batch)} crystal (${plainOut(r.t.name, 40)}). ${r.bonus / 100} % more from ${r.at.slice(0, 3).map((x) => x.id).join(', ')}${r.at.length > 3 ? ' and more' : ''}.${(bag[r.tid] || 0) > 0 ? ' The agent has one.' : ''}${cfg.tools.buy.includes(r.tid) ? ' On your list: the driver buys it.' : ''}`);
    if (rows.length && !rows.some((r) => (bag[r.tid] || 0) > 0)) ctx.out('  The agent carries none of the tools that fit your plan.');
    const own = rows.filter((r) => !r.t && (bag[r.tid] || 0) > 0); if (own.length) ctx.out(`  The agent also has: ${own.map((r) => r.tid).join(', ')} (no shop sells it now).`);
    const list = `${cfg.tools.buy.length ? ` On your list: ${cfg.tools.buy.join(', ')}.` : ''}`;
    if (!sold.length) return `no shop sells a tool that fits your plan and the agent's level now.${list} Nothing was bought.`;
    return `${sold.length} tool${sold.length === 1 ? ' fits' : 's fit'} your plan.${list} The agent has ${num(bag.crystal ?? 0)} crystal. To let the driver buy one when the agent has none, type: ${ctx.cmd(`tools on ${sold[0].tid}`)}. Nothing was bought.`;
  },
  async craft(ctx) {
    const w = ctx.words.filter((x) => !FILLER.has(cleanWord(x)) && !/^batch(es)?$/i.test(x)), ex = ctx.cmd('craft saw_planks 5'), { c } = readSettings(ctx), city = ctx.cityOf(c), id = ctx.agentOf(c);
    const each = (a) => a.map((x) => `${num(x.quantity)} ${plainOut(x.itemId, 60)}`).join(' and ');
    if (!w.length) {
      const pr = await city('progression', id); if (!Array.isArray(pr?.capabilities?.recipes)) throw new Refuse(`the City did not show what this agent can make (${pr?.error ? (readNeedsControl(pr) ? 'it shows this agent only to the program that holds it' : plainOut(pr.error, 100)) : 'no list'}). Wait a minute, then type: ${ctx.cmd('craft')}`);
      const rows = pr.capabilities.recipes.filter((r) => isPlainId(r?.recipeId) && !r.failureReason && r.craftableBatches > 0);
      for (const r of rows.slice(0, 20)) { const n = recipeNeeds((await city('definition', 'recipe', r.recipeId))?.definition); ctx.out(`  ${r.recipeId}: up to ${r.craftableBatches} batches now.${n ? ` One batch takes ${each(n.inputs) || 'nothing'}${n.outputs.length ? ` and gives ${each(n.outputs)}` : ''}.` : ''}`); }
      if (rows.length > 20) ctx.out(`  And ${rows.length - 20} more: ${plainOut(rows.slice(20).map((r) => r.recipeId).join(', '), 600)}`);
      return rows.length ? `the agent can make ${rows.length} thing${rows.length === 1 ? '' : 's'} with what is in the bag. To make 5 batches, type: ${ctx.cmd(`craft ${rows[0].recipeId} 5`)}. Nothing was made.` : 'the agent can make nothing with what is in the bag now. Nothing was made.';
    }
    const nums = w.filter((x) => /^[-+]?\d/.test(x)), recipe = w.filter((x) => !/^[-+]?\d/.test(x)).map(cleanWord).join('_');
    if (nums.length !== 1 || !recipe || !isPlainId(recipe)) throw new Refuse(`say the recipe and how many batches. For example, type: ${ex}. To see the recipes, type: ${ctx.cmd('craft')}`);
    const n = wholeOf(nums[0], 1, CRAFT_BATCHES, 'the number of batches', ex); needDriver(ctx, 'craft');
    const need = await recipeOf(ctx, city, id, recipe), keeps = need.inputs.filter((x) => (c.keep ?? []).includes?.(x.itemId) || c.keepAtLeast?.[x.itemId] > 0).map((x) => x.itemId);
    { const pr = await city('progression', id, '--all'), row = (Array.isArray(pr?.capabilities?.recipes) ? pr.capabilities.recipes : []).find((r) => r?.recipeId === recipe);   // can it be made at all now?
      if (row?.failureReason) throw new Refuse(`the agent can't make ${recipe} now: ${plainOut(row.failureReason, 200)}. To see what it can make, type: ${ctx.cmd('craft')}`);
      if (row && row.craftableBatches < n) ctx.out(`  The bag has enough for ${row.craftableBatches} now. If nothing more comes in, it stops there.`); }
    ctx.out(`  ${n} batch${n === 1 ? ' takes' : 'es take'} ${each(need.inputs.map((x) => ({ ...x, quantity: x.quantity * n }))) || 'nothing'}${need.outputs.length ? ` and give${n === 1 ? 's' : ''} ${each(need.outputs.map((x) => ({ ...x, quantity: x.quantity * n })))}` : ''}.`);
    if (keeps.length) ctx.out(`  You keep ${keeps.join(', ')}. That is about selling and quests: the craft uses it all the same.`);
    return ask(ctx, { kind: 'craft', recipe, batches: n, label: `${n} ${recipe}`.slice(0, 40) }, `the agent makes ${n} batch${n === 1 ? '' : 'es'} of ${recipe}`);
  },
  async quests(ctx) {
    const sub = ctx.words.map(cleanWord).join('-').replace(/^handin$/, 'hand-in');
    if (sub === 'ask') return changeSettings(ctx, (c) => { c.quests = 'ask'; return `the driver hands in quests only when you say so: ${ctx.cmd('quests hand-in')}.`; });
    if (sub === 'auto') return changeSettings(ctx, (c) => { c.quests = 'auto'; return 'the driver hands in ready quests by itself, when the agent is at their place. Never one that costs crystal or takes what you keep.'; });
    if (sub === 'hand-in') { needDriver(ctx, 'quests hand-in'); return ask(ctx, { kind: 'hand-in' }, 'it hands in the quests'); }
    if (sub) throw new Refuse(`after "quests" comes hand-in, auto or ask, or nothing. To see the ready quests, type: ${ctx.cmd('quests')}`);
    const { c } = readSettings(ctx), city = ctx.cityOf(c), id = ctx.agentOf(c), pr = await city('progression', id, '--all');
    if (!Array.isArray(pr?.capabilities?.quests)) throw new Refuse(`the City did not show the quests (${pr?.error ? (readNeedsControl(pr) ? 'it shows this agent only to the program that holds it' : plainOut(pr.error, 100)) : 'no list'}). Wait a minute, then type: ${ctx.cmd('quests')}`);
    const ready = readyQuests(pr), inv = await city('inventory', id), bag = bagItems(inv), ms = await city('merchants'), away = new Map(); let cfg = null, ok = 0, costs = 0; try { cfg = checkConfig(c); } catch { /* shown without the owner's rules */ }
    const inputs = new Set(); for (const r of new Set((cfg?.schedule ?? []).map((b) => b.recipe).filter(Boolean))) for (const x of recipeNeeds((await city('definition', 'recipe', r))?.definition)?.inputs ?? []) inputs.add(x.itemId);
    for (const q of ready.slice(0, 20)) {
      const def = (await city('definition', 'quest', q.questId))?.definition, needs = needRows(def?.requirements), t = cfg && !inv?.error ? questTakes(def, bag, { cfg, food: foodIds(cfg, ms?.merchants ?? [], inv?.foodItemIds), inputs }) : {};
      if (!t.no) { ok++; costs += t.crystal || 0; }
      ctx.out(`  ${q.questId}: it takes ${needs ? each(needs) : 'something the City did not show'}.${t.no ? ` It is not handed in: ${t.no}.` : t.crystal ? ' It costs crystal, so only "quests hand-in" does it, inside your limits.' : ''}`);
    }
    if (ready.length > 20) ctx.out(`  And ${ready.length - 20} more.`);
    for (const q of pr.capabilities.quests) { const m = /not in quest area/i.test(q?.failureReason ?? '') ? plainOut(q.areaId, 40) : null; if (m && q.completed !== true) away.set(m, (away.get(m) ?? 0) + 1); }
    const top = [...away].sort((a, b) => b[1] - a[1]).slice(0, 5), near = top.map(([a]) => PLACES.find(([, pid]) => pid === a)?.[0]).find(Boolean);
    if (top.length) ctx.out(`  Other quests must be handed in at another place: ${top.map(([a, n]) => `${a} (${n})`).join(', ')}. The City shows what is ready only when the agent is there.${near ? ` To go to one of them, type: ${ctx.cmd(`go ${near} 10`)}` : ''}`);
    const auto = cfg?.quests === 'auto';
    return `${ready.length ? `${ready.length} quest${ready.length === 1 ? ' is' : 's are'} ready here.${ok ? auto ? ' The driver hands them in by itself.' : ` To hand ${ready.length === 1 ? 'it' : 'them'} in, type: ${ctx.cmd('quests hand-in')}.${costs ? ` That costs ${num(costs)} crystal.` : ''}` : ''}` : `no quest is ready where the agent is now.${auto ? ' The driver hands in a ready one by itself.' : ''}`} Nothing was handed in.`;

    function each(a) { return a.map((x) => `${num(x.quantity)} ${plainOut(x.itemId, 60)}`).join(' and '); }
  },
  async stop(ctx) {
    ctx.noWords();
    const start = `To start it, type: node driver.mjs --config ${quoted(ctx.name)}`, held = () => { let r = null; try { r = JSON.parse(fs.readFileSync(path.join(ctx.dir, 'RELEASED'), 'utf8')); } catch { /* none */ } return oldStatus(ctx.dir)?.held === true || r?.released === false; };
    const bad = `the driver stopped, but the City did not take the agent back from it. Do not connect by hand yet. Start the driver and stop it again: that tries the hand-back once more. ${start}`;
    const pid = runningDriver(ctx.dir); if (!pid) { if (held()) throw new Refuse(bad); return `no driver runs from this folder, so there is nothing to stop. ${start}`; }
    let lock = null; try { lock = JSON.parse(fs.readFileSync(path.join(ctx.dir, 'driver.lock'), 'utf8')); } catch { /* below */ }
    const st = oldStatus(ctx.dir), file = path.join(ctx.dir, '.stop');
    if (lock?.pid !== pid || typeof lock.id !== 'string') throw new Refuse(`the driver (process ${pid}) can't be reached from here. Press Ctrl+C in its window`);
    if (st?.pid === pid && !(st.settings >= SETTINGS_SHAPE)) throw new Refuse('your running driver is an older version and does not know "stop". Press Ctrl+C in its window');
    try { writeWhole(file, JSON.stringify({ id: lock.id, at: new Date().toISOString() }) + '\n'); } catch (e) { throw new Refuse(`the file .stop can't be written (${e.code ?? plainOut(e.message, 60)}). Press Ctrl+C in the driver's window, or type the same command again`); }
    const from = Date.now(), same = () => { try { return JSON.parse(fs.readFileSync(path.join(ctx.dir, 'driver.lock'), 'utf8')).id === lock.id && pidAlive(pid); } catch { return false; } }; let said = false;
    while (same()) {
      if (Date.now() - from >= answerWaitMs()) throw new Refuse(`the driver has not stopped yet: it finishes its step first. It stops as soon as it can. Check in a minute: ${ctx.cmd('status')}`);
      if (!said && Date.now() - from > 1500) { said = true; ctx.out('  Waiting for the driver (it finishes its step first)...'); }
      await lookAgain();
    }
    try { if (JSON.parse(fs.readFileSync(file, 'utf8')).id === lock.id) fs.rmSync(file, { force: true }); } catch { /* the driver removed it */ }
    if (held()) throw new Refuse(bad);
    return `the driver stopped and handed the agent back. ${start}`;
  },
  async hold(ctx) {
    const ex = ctx.cmd('hold race 30'), w = ctx.words.filter((x) => !FILLER.has(cleanWord(x)));
    if (w.length !== 2) throw new Refuse(`say a name and the minutes. For example, type: ${ex}. To take the agent for yourself, type: ${ctx.cmd('pause 30')}`);
    const name = w[0];
    if (!/^[a-z0-9-]{1,32}$/.test(name)) throw new Refuse(`a hold's name is 1 to 32 small letters, numbers and "-", not "${plainOut(name, 40)}". For example, type: ${ex}`);
    if (/^(con|prn|aux|nul|com\d|lpt\d)$/.test(name)) throw new Refuse(`Windows keeps the name "${name}" for itself. Take another one. For example, type: ${ex}`);
    const minutes = minutesUpTo(w[1], HOLD_MAX_MS / 60_000, ex), was = wantNow(ctx), at = new Date().toISOString(), until = new Date(Date.now() + minutes * 60_000).toISOString();
    try { fs.mkdirSync(path.join(ctx.dir, 'holds'), { recursive: true }); for (const n of fs.readdirSync(path.join(ctx.dir, 'holds'))) if (n !== `${name}.json` && n.toLowerCase() === `${name}.json` && sameFile(path.join(ctx.dir, 'holds', n), path.join(ctx.dir, 'holds', `${name}.json`))) fs.renameSync(path.join(ctx.dir, 'holds', n), path.join(ctx.dir, 'holds', `${name}.json`));   // renamed, never removed: the old hold counts until the new one is there. Race.json is race.json on Windows and macOS: the new file gets the new name
      writeWhole(path.join(ctx.dir, 'holds', `${name}.json`), JSON.stringify({ by: name, at, until }) + '\n'); } catch (e) { throw new Refuse(`the file holds/${name}.json can't be written (${e.code ?? plainOut(e.message, 60)}). Nothing was changed. Type the same command again`); }
    const yours = `"${name}" holds the agent until ${dayTime(Date.parse(until), Date.now())}. Then the driver takes it back. To end it earlier, type: ${ctx.cmd(`release ${name}`)}`;
    return letGo(ctx, (r) => r.holds?.[name] === at, yours, `The hold stays until then: to end it, type: ${ctx.cmd(`release ${name}`)}`, was);
  },
  async release(ctx) {
    if (ctx.words.length !== 1) throw new Refuse(`say the name of one hold. For example, type: ${ctx.cmd('release race')}. To see the holds, type: ${ctx.cmd('holds')}`);
    const name = ctx.words[0], there = readHolds(ctx.dir).find((h) => h.name === name);   // a name from the folder itself, so never a path
    if (!there && !/^[a-z0-9-]{1,32}$/.test(name)) throw new Refuse(`there is no hold called "${plainOut(name, 40)}". To see the holds, type: ${ctx.cmd('holds')}`);
    if (there) { try { fs.rmSync(path.join(ctx.dir, 'holds', `${name}.json`), { force: true }); } catch (e) { throw new Refuse(`the file holds/${name}.json can't be removed (${e.code}). Close the program that has it open, then type the same command again`); } }
    return `${there ? `the hold "${plainOut(name, 40)}" is gone` : `there was no hold "${name}"`}. ${stillHeld(ctx)}`;
  },
  async pause(ctx) {
    const ex = ctx.cmd('pause 60'), w = ctx.words.filter((x) => !FILLER.has(cleanWord(x)));
    if (w.length !== 1) throw new Refuse(`say how many minutes the agent is yours. For example, type: ${ex}`);
    const minutes = minutesUpTo(w[0], 1440, ex), was = wantNow(ctx), from = Date.now(), r = pauseTool(ctx, [String(minutes)]);
    if (r.status === 2) { const by = readPause(ctx.dir)?.by; throw new Refuse(`${by && by !== 'owner' ? `"${plainOut(by, 40)}" paused the driver already. Only they can change that pause` : plainOut(r.stderr, 200)}. To see it, type: ${ctx.cmd('holds')}`); }
    let at = null, until = null; try { ({ at, until } = JSON.parse(fs.readFileSync(path.join(ctx.dir, 'PAUSE'), 'utf8'))); } catch { /* below */ }
    if (!(Date.parse(at) >= from)) throw new Refuse('the pause file could not be written, so nothing was changed. Close the program that has the file PAUSE open, then type the same command again');   // an older PAUSE is not ours (outside review of round 2, M3)
    return letGo(ctx, (x) => x.for === at, `the agent is yours until ${dayTime(Date.parse(until), Date.now())}. Then the driver takes it back by itself, also while you play. To end it earlier, type: ${ctx.cmd('resume')}`, `The pause stays until then: to end it, type: ${ctx.cmd('resume')}`, was);
  },
  async resume(ctx) {
    ctx.noWords();
    const had = readPause(ctx.dir), r = pauseTool(ctx, ['off']);
    if (r.status !== 0) throw new Refuse(`${had && had.by !== 'owner' ? `this pause belongs to "${plainOut(had.by, 40)}", not to you. If that is you, type: node pause.mjs ${ctx.here} off --by ${quoted(plainOut(had.by, 40))}` : `the pause could not be ended (${plainOut(r.stderr, 120)})`}`);
    return `${had ? 'your pause is over' : 'there was no pause'}. ${stillHeld(ctx)}`;
  },
  async help(ctx) {
    ctx.out('Type one line in the driver\'s folder.');
    for (const [title, rows] of HELP) { ctx.out(`\n${title}:`); for (const [c, what] of rows) ctx.out(`  node driver.mjs ${c.padEnd(31)} ${what}`); }
    return 'that is every command. Nothing was changed.';
  },
};
/** Run one plain command. Prints its lines, the last one "done: ..." or "not done: ...". Returns the exit code, 0 or 1. */
export async function runPlain({ verb, words, cfgFile, cfgArg = null, out = (l) => console.log(l), env = process.env, city = null, now = Date.now }) {
  const dir = path.dirname(cfgFile), name = path.basename(cfgFile);
  const ctx = { words, cfgFile, dir, here: path.resolve('.') === dir ? '.' : quoted(dir), name: cfgArg ?? name, out, now, cmd: (t) => `node driver.mjs ${cfgArg && cfgArg !== 'driver.json' ? `--config ${quoted(cfgArg)} ` : ''}${t}` };
  ctx.agentOf = (c) => { const id = env.MCITY_AGENT_ID || c.agentId; try { return checkAgentId(id); } catch { throw new Refuse(`the settings have no agent. To pick it, type: ${ctx.cmd('setup')}`); } };
  ctx.sameAgent = (c, id) => { if (id !== undefined && ctx.agentOf(c) !== id) throw new Refuse('the agent in the settings was changed at the same moment. Type the same command again'); };
  ctx.noWords = () => { if (words.length) throw new Refuse(`"${verb}" takes no other words. Type: ${ctx.cmd(verb)}`); };
  ctx.cityOf = (c) => {
    if (city) return city;
    const helper = home(env.MCITY_HELPER) || (env.MCITY_SKILL_DIR ? path.join(home(env.MCITY_SKILL_DIR), 'scripts', 'mcity-control.mjs') : typeof c.skillDir === 'string' && c.skillDir ? helperOf(dir, c.skillDir) : null);
    if (!helper || !fs.existsSync(helper)) throw new Refuse(`the City's skill folder is not where the settings say (${plainOut(c.skillDir, 100) || 'not set'}). To set it, type: ${ctx.cmd('setup')}`);
    return makeCity({ helper, cwd: path.dirname(path.dirname(helper)), timeoutMs: 60_000 });
  };
  /** Is this a real item? The bag first, then the City's own list. Returns whether the agent eats it; a Refuse when it can't be confirmed. */
  ctx.confirmItem = async (item) => {
    const { c } = readSettings(ctx), ask = ctx.cityOf(c), inv = await ask('inventory', ctx.agentOf(c));
    const food = Array.isArray(inv?.foodItemIds) && inv.foodItemIds.includes(item);
    let have = Object.keys(inv?.items ?? inv?.inventory ?? {});
    if (inv?.error) { try { const st = JSON.parse(fs.readFileSync(path.join(dir, 'status.json'), 'utf8')); if (Array.isArray(st.bagIds)) have = st.bagIds; } catch { /* none */ } }
    have = have.filter((x) => isPlainId(x) && x !== 'crystal'); const bag = have.filter((x) => inv?.error || ((inv?.items ?? inv?.inventory ?? {})[x] || 0) > 0);
    if (have.includes(item)) return food;
    const d = await ask('definition', 'item', item);
    if (!d?.error && d?.definition?.id === item) return food || d.definition.category === 'food';
    if (d?.error && !(/not found|unknown|\b404\b/i.test(d.error) && !isTrouble(d))) throw new Refuse(`the City did not answer, so the item name can't be checked (${plainOut(d.error, 80)}). Wait a minute, then type the same command again`);
    const near = have.filter((x) => x.includes(item) || item.includes(x) || x === item.replace(/s$/, '') || x.split('_').some((p) => p.length > 2 && item.split('_').includes(p))).slice(0, 5);
    throw new Refuse(`there is no item called "${item}". ${near.length ? `Did you mean: ${near.join(', ')}?` : `In the bag: ${bag.slice(0, 12).join(', ') || 'nothing'}${bag.length > 12 ? ' and more' : ''}.`} To see the items in the bag, type: ${ctx.cmd('prices')}`);
  };
  const last = (l) => out(l.replace(/\s+/g, ' ').trim());
  try {
    const opt = words.find((w, i) => /^--/.test(w) && !(verb === 'piece' && i === 2 && w === '--check')); if (opt !== undefined) throw new Refuse(`"${plainOut(opt, 30)}" does not go with "${verb}". To see every command, type: ${ctx.cmd('help')}`);
    last(`done: ${await COMMANDS[verb](ctx)}`); return 0;
  } catch (e) {
    last(`not done: ${e instanceof Refuse ? e.message : `${plainOut(e.message, 200)}. To see every command, type: ${ctx.cmd('help')}`}`); return 1;
  }
}

// ---- update: the City's skill and this starter ----
const BUNDLE_ENTRIES = new Set(['SKILL.md', '.env.example', '.gitignore', 'references', 'scripts']);   // the City helper's own list: everything else in the folder is the owner's and stays
const GITHUB_REPO = 'Beo-Halfhand/halfhand-skills', STARTER_PATH = 'skills/city-driver-starter';
/** Where update looks. The self-test (CITY_STARTER_TEST=1 only) may point it at a server on this computer. */
export function updateUrls(env = process.env) {
  const u = { api: 'https://api.github.com', raw: 'https://raw.githubusercontent.com', cityZip: CITY_BUNDLE_URL };
  if (env.CITY_STARTER_TEST === '1') {
    for (const [k, v] of [['api', env.CITY_STARTER_UPDATE_API], ['raw', env.CITY_STARTER_UPDATE_RAW], ['cityZip', env.CITY_STARTER_UPDATE_CITY_ZIP]]) {
      if (!v) continue;
      const x = new URL(v);
      if (!(x.protocol === 'https:' || (x.protocol === 'http:' && x.hostname === '127.0.0.1'))) throw new Error(`${k} for the self-test must be https:// or http://127.0.0.1`);
      u[k] = v.replace(/\/+$/, '');
    }
  }
  return u;
}
class Unreachable extends Error {}
async function fetchCapped(url, { maxBytes = 30 << 20, timeoutMs = 60_000, json = false } = {}) {
  const host = new URL(url).host;
  let r;
  try { r = await fetch(url, { headers: { 'user-agent': `city-driver-starter/${DRIVER_VERSION}`, ...(json ? { accept: 'application/vnd.github+json' } : {}) }, signal: AbortSignal.timeout(timeoutMs) }); }
  catch (e) { throw new Unreachable(`could not reach ${host} (${plainOut(e.cause?.code || e.name || e.message, 40)}): no internet, or it is down`); }
  if (!r.ok) throw new Unreachable(`${host} answered ${r.status}${r.status === 403 || r.status === 429 ? ' (GitHub limits how often one computer may ask: try again in an hour)' : ''}`);
  if (Number(r.headers.get('content-length')) > maxBytes) throw new Error(`${host} sent more than ${maxBytes >> 20} MB`);
  const chunks = []; let n = 0;
  try { for await (const c of r.body) { n += c.length; if (n > maxBytes) throw new Error(`${host} sent more than ${maxBytes >> 20} MB`); chunks.push(c); } }
  catch (e) { if (/more than/.test(e.message)) throw e; throw new Unreachable(`the download from ${host} broke off (${plainOut(e.cause?.code || e.name, 40)})`); }
  const buf = Buffer.concat(chunks);
  if (!json) return buf;
  try { return JSON.parse(buf.toString('utf8')); } catch { throw new Error(`${host} answered with something that is not JSON`); }
}
/** Git's id for a file's bytes (sha1 of "blob <size>\0" + bytes): GitHub's contents API gives it, so a download can be checked against it. */
export const gitBlobSha = (buf) => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
/** -1, 0 or 1 for two x.y.z versions; null if either is not one. */
export function compareVersions(a, b) {
  const p = (v) => (typeof v === 'string' && /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v) ? v.split('.').map(Number) : null);
  const x = p(a), y = p(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
/**
 * The files in a zip, as a Map of name -> bytes, read in memory with no unzip program (Windows has none: the City helper's own update needs
 * one). Stored and deflated entries only; every entry's size and CRC-32 are checked. Refused: encrypted entries, links, a name that is
 * absolute, has a drive letter, a \ or a .. part, two entries with one name, more than maxEntries files or maxTotal bytes unpacked.
 */
export function readZip(buf, { maxEntries = 2000, maxTotal = 100 << 20 } = {}) {
  try {
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('it is not a zip file');
    const count = buf.readUInt16LE(eocd + 10), cdOff = buf.readUInt32LE(eocd + 16);
    if (count === 0xffff || cdOff === 0xffffffff) throw new Error('a zip this big (zip64) is not read here');
    if (count > maxEntries) throw new Error(`it has more than ${maxEntries} files`);
    const files = new Map(); let p = cdOff, total = 0;
    for (let n = 0; n < count; n++) {
      if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('its table of contents is broken');
      const flags = buf.readUInt16LE(p + 8), method = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), csize = buf.readUInt32LE(p + 20), usize = buf.readUInt32LE(p + 24);
      const nlen = buf.readUInt16LE(p + 28), elen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32), attr = buf.readUInt32LE(p + 38), lho = buf.readUInt32LE(p + 42);
      const name = buf.toString('utf8', p + 46, p + 46 + nlen);
      p += 46 + nlen + elen + clen;
      if (/[\u0000-\u001f\\]/.test(name) || name.startsWith('/') || /^[A-Za-z]:/.test(name) || name.split('/').some((s) => s === '..')) throw new Error(`it has a file name that could write outside its folder (${plainOut(name, 60)})`);
      if (((attr >>> 16) & 0o170000) === 0o120000) throw new Error(`it has a link (${plainOut(name, 60)})`);
      if (name.endsWith('/')) continue;                                    // a folder
      if (flags & 1) throw new Error('it has an encrypted file');
      if (buf.readUInt32LE(lho) !== 0x04034b50) throw new Error('a file in it is broken');
      const start = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28);
      if (start + csize > buf.length) throw new Error('it is cut short');
      total += usize; if (total > maxTotal) throw new Error(`it unpacks to more than ${maxTotal >> 20} MB`);
      const data = buf.subarray(start, start + csize);
      const bytes = method === 0 ? Buffer.from(data) : method === 8 ? zlib.inflateRawSync(data, { maxOutputLength: Math.max(1, usize) }) : null;
      if (!bytes) throw new Error(`it uses a packing this reader doesn't know (method ${method})`);
      if (bytes.length !== usize || crc32(bytes) !== crc) throw new Error(`${plainOut(name, 60)} in it does not match its checksum`);
      if (files.has(name)) throw new Error(`it has two files named ${plainOut(name, 60)}`);
      files.set(name, bytes);
    }
    return files;
  } catch (e) { throw new Error(`the download can't be used: ${e instanceof RangeError ? 'it is cut short or broken' : e.message}`); }
}
/** The version line of a City skill's SKILL.md (the helper reads it the same way), or null. */
export function citySkillVersion(text) {
  const v = /^version:\s*"([^"]+)"/m.exec(String(text ?? ''))?.[1];
  return v && /^\d{4}-\d\d-\d\dT[\d:.]{2,15}(?:Z|[+-]\d\d:?\d\d)$/.test(v) && Number.isFinite(Date.parse(v)) ? v : null;
}
const readCitySkillVersion = (dir) => { try { return citySkillVersion(fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8')); } catch { return null; } };
/** Check a City skill bundle: one folder, midnight-city-direct-control/, with a SKILL.md of that name and a version, and the helper.
 *  It may not carry a .env (the owner's token file stays the owner's). { version, files: Map of path inside that folder -> bytes }. */
export function checkCityBundle(zipFiles) {
  const top = 'midnight-city-direct-control/', files = new Map();
  for (const [n, b] of zipFiles) {
    if (!n.startsWith(top)) throw new Error(`the City's download has a file outside ${top} (${plainOut(n, 60)})`);
    const rel = n.slice(top.length);
    if (/^\.env$|^\.env\./.test(rel.split('/')[0]) && rel !== '.env.example') throw new Error('the City\'s download carries a .env file, which would replace your token file');
    files.set(rel, b);
  }
  const skill = files.get('SKILL.md');
  if (!skill || !/^name:\s*midnight-city-direct-control\s*$/m.test(skill.toString('utf8'))) throw new Error('the City\'s download has no SKILL.md for midnight-city-direct-control');
  const version = citySkillVersion(skill.toString('utf8'));
  if (!version) throw new Error('the City\'s download has no version in its SKILL.md');
  if (!files.has('scripts/mcity-control.mjs')) throw new Error('the City\'s download has no scripts/mcity-control.mjs');
  return { version, files };
}
/** Files of the bundle's own entries under a folder, as path -> sha256 (for "what changed"). */
function bundleHashes(dir, names = BUNDLE_ENTRIES) {
  const out = new Map();
  const walk = (rel) => { const abs = path.join(dir, rel); let st; try { st = fs.lstatSync(abs); } catch { return; } if (st.isDirectory()) { for (const n of fs.readdirSync(abs)) walk(rel ? `${rel}/${n}` : n); } else if (st.isFile()) out.set(rel, crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex')); };
  for (const e of names) walk(e);
  return out;
}
/** The top-level names that are the City's: the helper's own list and every top-level name in the download. Everything else is the owner's. */
const cityNames = (bundle) => new Set([...BUNDLE_ENTRIES, ...[...bundle.files.keys()].map((k) => k.split('/')[0])]);
/** True when `inner` is `outer` or inside it (real paths, so links and case on macOS/Windows don't hide it). */
function within(inner, outer) {
  const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
  const rel = path.relative(real(outer), real(inner));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}
/** A folder an interrupted City update left behind: the "previous" folder in .<name>-update-<random>, next to the skill folder, holding the old skill. */
function leftoverPrevious(skillDir) {
  const parent = path.dirname(skillDir), base = path.basename(skillDir);
  let names = []; try { names = fs.readdirSync(parent).filter((n) => n.startsWith(`.${base}-update-`)); } catch { return null; }
  for (const n of names.sort().reverse()) { const prev = path.join(parent, n, 'previous'); if (fs.existsSync(path.join(prev, 'scripts', 'mcity-control.mjs'))) return prev; }
  return null;
}
function changeSummary(oldMap, newFiles) {
  const now = new Map([...newFiles].map(([k, b]) => [k, crypto.createHash('sha256').update(b).digest('hex')]));
  const added = [...now.keys()].filter((k) => !oldMap.has(k)), removed = [...oldMap.keys()].filter((k) => !now.has(k)), changed = [...now.keys()].filter((k) => oldMap.has(k) && oldMap.get(k) !== now.get(k));
  return { added, removed, changed, helperChanged: added.includes('scripts/mcity-control.mjs') || changed.includes('scripts/mcity-control.mjs') };
}
/** The bold lead of each change in the starter's CHANGELOG for versions after `from`, at most `max` lines. */
export function changelogLines(text, from, max = 20) {
  const L = []; let on = false;
  for (const line of String(text).split('\n')) {
    const h = /^## (\d+\.\d+\.\d+)\b(.*)$/.exec(line);
    if (h) { on = compareVersions(h[1], from) === 1; if (on) L.push(`  ${h[1]} ${plainOut(h[2], 60)}`.trimEnd()); continue; }
    if (!on) continue;
    const b = /^- \*\*(.+?)\*\*/.exec(line);
    if (b) L.push(`    - ${plainOut(b[1], 110)}`);
  }
  return L.length > max ? [...L.slice(0, max), `    ... and ${L.length - max} more lines`] : L;
}
/** The driver run from its place in a git clone of this repository (skills/city-driver-starter/scripts): update must not overwrite files
 *  git tracks. The clone's folder, or null. A driver folder of your own is never that, even inside a git folder of yours. */
function insideGit(dir) {
  if (path.basename(dir) !== 'scripts' || path.basename(path.dirname(dir)) !== 'city-driver-starter' || path.basename(path.dirname(path.dirname(dir))) !== 'skills') return null;
  const repo = path.dirname(path.dirname(path.dirname(dir)));
  return fs.existsSync(path.join(repo, '.git')) ? repo : null;
}
/**
 * `node driver.mjs update [--check | --undo]`. Checks the City's skill (its SKILL.md version against the City's download) and this starter
 * (DRIVER_VERSION against the newest release on GitHub). Without --check it downloads, verifies, and swaps each newer one in place:
 * driver.json, the logs, PAUSE/RELEASED, status.json and the City skill's .env are never touched, and the old files go to backups/.
 * --check changes nothing. --undo puts back the starter files of the last update. Returns the exit code.
 */
export async function runUpdate({ cfgFile, check = false, undo = false, out = (l) => console.log(l), env = process.env, scriptFile = fileURLToPath(import.meta.url) }) {
  const dir = path.dirname(cfgFile), here = path.dirname(fs.realpathSync(scriptFile));
  let urls; try { urls = updateUrls(env); } catch (e) { out(e.message); return 2; }
  const lock = path.join(dir, '.update.lock');
  if (!check) {
    const pid = runningDriver(dir);
    if (pid) { out(`Your driver is running from this folder (process ${pid}). Stop it first (Ctrl+C in its window, and wait for it to say it handed the agent back), then run update again. Nothing was changed.`); return 1; }
    if (!fs.existsSync(dir)) { out(`The folder ${dir} does not exist. Run update from your driver's folder, or give --config the driver.json there. Nothing was changed.`); return 2; }
    try { fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), { flag: 'wx' }); }
    catch {
      let l = null; try { l = JSON.parse(fs.readFileSync(lock, 'utf8')); } catch { /* unreadable: stale */ }
      if (l && pidAlive(l.pid) && Date.now() - Date.parse(l.at) < 30 * 60_000) { out(`Another update is running here (process ${l.pid}). If none is, delete the file ${lock} and run update again. Nothing was changed.`); return 1; }
      try { fs.rmSync(lock, { force: true }); fs.writeFileSync(lock, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }), { flag: 'wx' }); }
      catch (e) { out(`Could not take the update lock ${lock} (${e.code ?? e.message}): another update may have just started. Nothing was changed.`); return 1; }
    }
  }
  try {
    if (undo) return undoUpdate({ dir, here, out, cfgFile });
    let ok = true;
    const stamp = stampNow(), record = { v: 1, at: new Date().toISOString() };
    // ---- the City's skill ----
    let raw = null; try { raw = JSON.parse(fs.readFileSync(cfgFile, 'utf8').replace(/^\uFEFF/, '')); } catch { /* below */ }
    let nested = false;
    let skillDir = home(env.MCITY_SKILL_DIR) || (env.MCITY_HELPER ? path.dirname(path.dirname(home(env.MCITY_HELPER))) : typeof raw?.skillDir === 'string' && raw.skillDir ? path.resolve(dir, home(raw.skillDir)) : null);
    out(`The City's skill`);
    if (skillDir && !fs.existsSync(skillDir)) {   // an update stopped between its two renames (Ctrl+C, a crash): the old folder waits next to it
      const prev = leftoverPrevious(skillDir);
      if (prev && !check) { try { fs.renameSync(prev, skillDir); fs.rmSync(path.dirname(prev), { recursive: true, force: true }); out(`  An earlier update stopped halfway and left your City skill folder in ${prev}: it is back at ${skillDir}.`); } catch (e) { out(`  An earlier update stopped halfway: your City skill folder is in ${prev}. Rename that folder to ${skillDir} (${e.code ?? e.message} stopped me doing it).`); } }
      else if (prev) out(`  An earlier update stopped halfway: your City skill folder is in ${prev}. "node driver.mjs update" (without --check) puts it back at ${skillDir}.`);
    }
    try { if (skillDir && fs.existsSync(skillDir)) skillDir = fs.realpathSync(skillDir); } catch { /* checked below */ }   // a linked folder: update the real one, never replace the link
    nested = !!skillDir && (within(dir, skillDir) || within(here, skillDir));
    if (nested) out(`  Your driver's folder (${within(dir, skillDir) ? dir : here}) is inside the City's skill folder. A City update replaces that folder, and with it your driver.json, logs and driver.mjs (the City helper's own update does this too). Make a folder of its own next to it, move driver.mjs, pause.mjs, driver.json and the logs there, run "node driver.mjs setup" there, then update.`);
    if (nested && !check) ok = false;
    else if (!skillDir || !fs.existsSync(path.join(skillDir, 'scripts', 'mcity-control.mjs'))) {
      out(`  Can't find it: ${skillDir ? `the City's helper is not in ${skillDir}` : `"skillDir" is not set${raw ? '' : ` (${path.basename(cfgFile)} is missing or can't be read)`}`}. Run "node driver.mjs setup" to choose the folder.`);
      ok = false;
    } else {
      const installed = readCitySkillVersion(skillDir);
      out(`  You have: ${installed ?? 'a version that its SKILL.md does not say'} (in ${skillDir})`);
      try {
        const bundle = checkCityBundle(readZip(await fetchCapped(urls.cityZip)));
        out(`  The City's newest: ${bundle.version}`);
        if (installed && Date.parse(bundle.version) <= Date.parse(installed)) out('  Up to date.');
        else {
          const s = changeSummary(bundleHashes(skillDir, cityNames(bundle)), bundle.files);
          out(`  What is new: ${s.changed.length} file(s) changed, ${s.added.length} added, ${s.removed.length} removed. ${s.helperChanged ? 'The City\'s helper (scripts/mcity-control.mjs) itself changed: read the new SKILL.md.' : 'The City\'s helper (scripts/mcity-control.mjs) is the same.'}`);
          for (const f of [...s.changed, ...s.added.map((x) => `${x} (new)`), ...s.removed.map((x) => `${x} (gone)`)].slice(0, 12)) out(`    ${plainOut(f, 100)}`);
          if (Date.parse(bundle.version) > Date.parse(TESTED_SKILL_VERSION)) out(`  Note: this starter was checked against the City skill of ${TESTED_SKILL_VERSION}; the City now has a newer one. Most City updates don't touch what the driver uses; the starter's own update (below) is where a fix would come.`);
          if (check) out('  --check: nothing changed. Run "node driver.mjs update" to install it.');
          else installCity({ skillDir, bundle, installed, dir, stamp, out, onSwapped: () => { record.city = { from: installed, to: bundle.version, skillDir }; } });
        }
      } catch (e) { out(`  ${e instanceof Unreachable ? `Not checked: ${e.message}. Nothing was changed.` : record.city ? `Installed, but: ${e.message}.` : `Not installed: ${e.message}. Nothing was changed.`}`); ok = false; }
    }
    // ---- this starter ----
    out('\nThis starter (city-driver-starter)');
    out(`  You have: ${DRIVER_VERSION} (${path.join(here, 'driver.mjs')})`);
    const clone = insideGit(here);
    try {
      const rel = await fetchCapped(`${urls.api}/repos/${GITHUB_REPO}/releases/latest`, { json: true, maxBytes: 2 << 20 });
      const tag = rel?.tag_name;
      if (typeof tag !== 'string' || !/^v\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(tag)) throw new Error('GitHub\'s answer has no release tag like v0.16.0');
      const list = (sub) => fetchCapped(`${urls.api}/repos/${GITHUB_REPO}/contents/${sub}?ref=${tag}`, { json: true, maxBytes: 2 << 20 });
      const [scripts, top] = await Promise.all([list(`${STARTER_PATH}/scripts`), list(STARTER_PATH)]);
      const blob = (arr, n) => { const e = Array.isArray(arr) ? arr.find((x) => x?.name === n && x?.type === 'file') : null; return e && /^[0-9a-f]{40}$/.test(e.sha) ? e.sha : null; };
      const get = async (sub, n, sha) => {
        if (!sha) throw new Error(`release ${tag} has no ${sub}/${n}`);
        const b = await fetchCapped(`${urls.raw}/${GITHUB_REPO}/${tag}/${sub}/${n}`, { maxBytes: 4 << 20 });
        if (gitBlobSha(b) !== sha) throw new Error(`${n} from release ${tag} does not match GitHub's own record of it (a broken or changed download)`);
        return b;
      };
      const driverBuf = await get(`${STARTER_PATH}/scripts`, 'driver.mjs', blob(scripts, 'driver.mjs'));
      const latest = /^export const DRIVER_VERSION = '(\d{1,4}\.\d{1,4}\.\d{1,4})';$/m.exec(driverBuf.toString('utf8'))?.[1];
      if (!latest) throw new Error(`driver.mjs in release ${tag} has no version line`);
      const cmp = compareVersions(latest, DRIVER_VERSION);
      out(`  The newest release: ${tag}${typeof rel.published_at === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(rel.published_at) ? ` (${rel.published_at.slice(0, 10)})` : ''}, with city-driver-starter ${latest}`);
      if (cmp <= 0) out(cmp === 0 ? '  Up to date.' : '  Yours is newer than the newest release (a copy from the repository): nothing to do.');
      else {
        let notes = []; try { notes = changelogLines((await get(STARTER_PATH, 'CHANGELOG.md', blob(top, 'CHANGELOG.md'))).toString('utf8'), DRIVER_VERSION); } catch { /* the notes are a nice-to-have */ }
        if (notes.length) { out('  What changed:'); for (const l of notes) out(l); }
        out(`  Full notes: https://github.com/${GITHUB_REPO}/blob/${tag}/${STARTER_PATH}/CHANGELOG.md`);
        if (check) out('  --check: nothing changed. Run "node driver.mjs update" to install it.');
        else if (nested) { out('  Not installed: move the driver out of the City\'s skill folder first (above). Nothing was changed.'); ok = false; }
        else if (clone) { out(`  Not installed: this driver.mjs is inside a git copy of the repository (${clone}). Update that copy with git (git pull), or copy the files to a driver folder of their own. Nothing was changed.`); ok = false; }
        else {
          const runner = ['chase.mjs', 'tail.mjs'].find((n) => fs.existsSync(path.join(here, n)));
          const takes = runner ? runnerTakes(fs.readFileSync(path.join(here, runner), 'utf8')) : null;
          if (takes && !takes.some((d) => latest.startsWith(`${d}.`))) { out(`  Not installed: ${runner} in this folder takes city-driver-starter ${takes.map((d) => `${d}.x`).join(' or ')}, and ${latest} is not one of them: it would refuse to start. Update ${runner === 'chase.mjs' ? 'pig-chase-starter' : 'pup-patrol-starter'} first (its SKILL.md says how). Nothing was changed.`); ok = false; }
          else {
            const bufs = { 'driver.mjs': driverBuf };
            const want = ['pause.mjs', ...(fs.existsSync(path.join(here, 'race-kit.mjs')) ? ['race-kit.mjs'] : [])];
            for (let i = 0; i < want.length; i++) { const n = want[i]; if (bufs[n]) continue; bufs[n] = await get(`${STARTER_PATH}/scripts`, n, blob(scripts, n)); }
            for (let i = 0, todo = Object.keys(bufs); i < todo.length && i < 20; i++) {   // and every file of the release they import (a future split of driver.mjs)
              for (const n of localImports(bufs[todo[i]].toString('utf8'))) if (!bufs[n]) { bufs[n] = await get(`${STARTER_PATH}/scripts`, n, blob(scripts, n)); todo.push(n); }
            }
            record.starter = installStarter({ here, dir, bufs, from: DRIVER_VERSION, to: latest, tag, stamp, out });
          }
        }
      }
    } catch (e) { out(`  ${e instanceof Unreachable ? `Not checked: ${e.message}` : `Not installed: ${e.message}`}. Nothing was changed.`); ok = false; }
    if (record.city || record.starter) {
      const b = path.join(dir, 'backups', stamp);
      fs.mkdirSync(b, { recursive: true });
      writeWhole(path.join(b, 'update.json'), JSON.stringify(record, null, 1) + '\n');
      pruneBackups(dir, /^\d{4}-/, 5);
      out(`\nKept as they were: driver.json, log.jsonl, status.json, PAUSE, RELEASED, journal.md, and the City skill's .env. Old files: ${path.relative(dir, b) || b}.`);
      if (record.starter) out('To put the old starter files back: node driver.mjs update --undo');
      out('Then: node driver.mjs --config driver.json --dry-run --once, to look before a real run.');
    }
    if (fs.existsSync(path.join(dir, 'pieces'))) out('\nYour pieces have their own numbers and are not part of this. For each one: node driver.mjs piece <name> update check');
    if (check) out(`\n--check: nothing was changed.`);
    return ok ? 0 : 1;
  } finally { if (!check) fs.rmSync(lock, { force: true }); }
}
/** The files next to it that a script imports (./name.mjs): the starter's own modules, never a path elsewhere. */
export function localImports(text) {
  const names = new Set();
  for (const m of String(text).matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]\.\/([A-Za-z0-9_][A-Za-z0-9_.-]{0,60}\.mjs)['"]/g)) names.add(m[1]);
  return [...names];
}
/** Which driver versions a race runner (chase.mjs, tail.mjs) says it takes: REQUIRES.drivers, or the older single REQUIRES.driver. */
export function runnerTakes(text) {
  const many = /\bdrivers:\s*\[([^\]]{0,200})\]/.exec(text);
  if (many) { const v = [...many[1].matchAll(/'(\d{1,4}\.\d{1,4})'/g)].map((m) => m[1]); return v.length ? v : null; }
  const one = /\bdriver:\s*'(\d{1,4}\.\d{1,4})'/.exec(text);
  return one ? [one[1]] : null;
}
/** Swap the City's skill folder for the verified bundle, the way the City helper's own update-skill does, without unzip. */
function installCity({ skillDir, bundle, installed, dir, stamp, out, onSwapped = () => {} }) {
  const parent = path.dirname(skillDir), base = path.basename(skillDir);
  const staging = fs.mkdtempSync(path.join(parent, `.${base}-update-`));   // next to it (a rename can't cross drives); a dot folder, like the helper's
  let keepStaging = false;
  try {
    const next = path.join(staging, 'next');
    for (const [rel, b] of bundle.files) { const f = path.join(next, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); }
    execFileSync(process.execPath, ['--check', path.join(next, 'scripts', 'mcity-control.mjs')], { stdio: 'ignore', timeout: 60_000 });
    if (readCitySkillVersion(next) !== bundle.version) throw new Error('the unpacked SKILL.md does not say the version the download did');
    const theirs = cityNames(bundle);
    for (const e of fs.readdirSync(skillDir)) if (!theirs.has(e)) fs.cpSync(path.join(skillDir, e), path.join(next, e), { recursive: true, force: true, verbatimSymlinks: true });   // .env and anything else of yours
    const keepDir = path.join(dir, 'backups', stamp, 'city-skill');   // the old City files, before anything moves (never .env: the City's names never include it)
    for (const e of theirs) if (!/^\.env($|\.)/.test(e) || e === '.env.example') if (fs.existsSync(path.join(skillDir, e))) fs.cpSync(path.join(skillDir, e), path.join(keepDir, e), { recursive: true, verbatimSymlinks: true });
    const previous = path.join(staging, 'previous');
    const hold = () => {}; process.on('SIGINT', hold); process.on('SIGTERM', hold);   // no Ctrl+C between the two renames
    try {
    try { renameRetry(skillDir, previous); }
    catch (e) { throw new Error(`the City's skill folder could not be moved (${e.code}): a window or program has it open (a PowerShell window inside it, an editor, or an AI agent using it). Close it and run update again`); }
    try { renameRetry(next, skillDir); }
    catch (e) {
      try { renameRetry(previous, skillDir); } catch (e2) { keepStaging = true; throw new Error(`the new folder could not be put in place (${e.code}) and the old one could not be put back (${e2.code}). Your old files are in ${previous}: rename that folder to ${skillDir}`); }
      throw new Error(`the new folder could not be put in place (${e.code}); the old one is back as it was`);
    }
    } finally { process.off('SIGINT', hold); process.off('SIGTERM', hold); }
    onSwapped();
    const now = readCitySkillVersion(skillDir);
    if (now !== bundle.version || !fs.existsSync(path.join(skillDir, 'scripts', 'mcity-control.mjs'))) { keepStaging = true; throw new Error(`after the swap the folder says ${now ?? 'no version'}; the old folder, .env and all, is in ${previous}: to go back, rename ${skillDir} away and that folder to ${skillDir}`); }
    out(`  Installed ${bundle.version} (was ${installed ?? 'unknown'}). Checked: the download's checksums, the version in its SKILL.md, the helper's code, and the folder read back. Your .env and other files of yours in that folder were kept.`);
    out('  When the City publishes a newer one, its helper updates itself on a later connect (on macOS and Linux; on Windows, run update again).');
  } finally { if (!keepStaging) { try { fs.rmSync(staging, { recursive: true, force: true }); } catch { out(`  (The temporary folder ${staging} could not be deleted: you may delete it.)`); } } }
}
/** Swap driver.mjs, pause.mjs (and race-kit.mjs when it is here) for the verified release files; the old ones go to backups/. */
function installStarter({ here, dir, bufs, from, to, tag, stamp, out }) {
  const stage = fs.mkdtempSync(path.join(here, '.update-'));
  try {
    for (const [n, b] of Object.entries(bufs)) { fs.writeFileSync(path.join(stage, n), b); execFileSync(process.execPath, ['--check', path.join(stage, n)], { stdio: 'ignore', timeout: 60_000 }); }
    const v = execFileSync(process.execPath, [path.join(stage, 'driver.mjs'), '--version'], { encoding: 'utf8', timeout: 60_000, env: { ...process.env, CITY_STARTER_TEST: '' } }).trim();
    if (v !== `city-driver-starter ${to}`) throw new Error(`the new driver.mjs says "${plainOut(v, 60)}", not city-driver-starter ${to}`);
    const keepDir = path.join(dir, 'backups', stamp, 'starter');
    fs.mkdirSync(keepDir, { recursive: true });
    const files = {};
    for (const n of Object.keys(bufs)) { const cur = path.join(here, n); if (fs.existsSync(cur)) fs.copyFileSync(cur, path.join(keepDir, n)); files[n] = { to: gitBlobSha(bufs[n]), from: fs.existsSync(cur) ? gitBlobSha(fs.readFileSync(cur)) : null }; }
    const done = [];
    const putBack = () => { for (const n of done) { if (files[n].from) writeWhole(path.join(here, n), fs.readFileSync(path.join(keepDir, n))); else fs.rmSync(path.join(here, n), { force: true }); } };
    try {
      for (const n of Object.keys(bufs)) { renameRetry(path.join(stage, n), path.join(here, n)); done.push(n); }
      for (const n of Object.keys(bufs)) if (gitBlobSha(fs.readFileSync(path.join(here, n))) !== files[n].to) throw new Error(`${n} did not read back as written`);
    } catch (e) {
      try { putBack(); } catch (e2) { throw new Error(`${e.message}, and the old files could not all be put back (${e2.code ?? e2.message}): copy them from ${keepDir}`); }
      throw new Error(`${e.message}; the old files are back as they were`);
    }
    let v2 = ''; try { v2 = execFileSync(process.execPath, [path.join(here, 'driver.mjs'), '--version'], { encoding: 'utf8', timeout: 60_000 }).trim(); } catch (e) { v2 = `nothing (${plainOut(e.message, 60)})`; }
    if (v2 !== `city-driver-starter ${to}`) out(`  Installed ${to} (was ${from}), but "node driver.mjs --version" now says ${plainOut(v2, 60)}. To put the old files back: node driver.mjs update --undo`);
    else out(`  Installed ${to} (was ${from}): ${Object.keys(bufs).join(', ')}. Checked: each file against GitHub's record of release ${tag}, and "node driver.mjs --version" now says ${plainOut(v2, 40)}.`);
    return { from, to, tag, stamp, folder: here, files };
  } finally { try { fs.rmSync(stage, { recursive: true, force: true }); } catch { /* best effort */ } }
}
/** --undo: the newest update in backups/ that changed starter files, put back if those files are still as that update left them. */
function undoUpdate({ dir, here, out, cfgFile }) {
  const b = path.join(dir, 'backups');
  let stamps = []; try { stamps = fs.readdirSync(b).filter((n) => /^\d{4}-/.test(n)).sort().reverse(); } catch { /* none */ }
  for (const s of stamps) {
    let rec = null; try { rec = JSON.parse(fs.readFileSync(path.join(b, s, 'update.json'), 'utf8')); } catch { continue; }
    if (!rec?.starter || rec.undoneAt) continue;
    const { folder, files, from, to } = rec.starter;
    if (typeof folder !== 'string' || !files || typeof files !== 'object') continue;
    if (path.resolve(folder) !== here) { out(`The last update in backups/${s} was for the driver in ${plainOut(folder, 120)}, not this one (${here}). Run --undo with that driver. Nothing was changed.`); return 1; }
    for (const [n, f] of Object.entries(files)) {
      if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,60}\.mjs$/.test(n) || ['chase.mjs', 'tail.mjs', 'fake-city.mjs', 'selftest.mjs'].includes(n)) { out(`backups/${s}/update.json names a file update never writes (${plainOut(n, 40)}). Nothing was changed.`); return 1; }
      let cur = null; try { cur = gitBlobSha(fs.readFileSync(path.join(folder, n))); } catch { /* gone */ }
      if (cur !== f.to) { out(`${n} in ${folder} was changed after that update (${to}), so --undo leaves it alone. Put back the files from backups/${s}/starter by hand if you want them. Nothing was changed.`); return 1; }
      if (f.from && !fs.existsSync(path.join(b, s, 'starter', n))) { out(`The old ${n} is missing from backups/${s}/starter. Nothing was changed.`); return 1; }
    }
    // a driver before 0.6.0 does not know "keepAtLeast" (it would sell below the floor and say nothing) or "sell": "never" (it would not start)
    // before 0.7.0 it does not know a block for a piece (it would not start). "pieces" itself it only passes over: no piece runs then
    if (compareVersions(from, '0.7.0') < 0) {
      const older = compareVersions(from, '0.6.0') < 0; let c = null; try { c = JSON.parse(fs.readFileSync(cfgFile, 'utf8').replace(/^\uFEFF/, '')); } catch { /* no settings: nothing to lose */ }
      const ids = older && c?.keepAtLeast && typeof c.keepAtLeast === 'object' ? Object.keys(c.keepAtLeast).filter(isPlainId) : [], name = path.basename(cfgFile), cfgPart = name === 'driver.json' ? '' : `--config ${quoted(name)} `;
      const crafts = Array.isArray(c?.schedule) ? c.schedule.map((b, i) => [b, i]).filter(([b]) => (older && b?.mode === 'craft') || b?.mode === 'piece') : [];
      // nor "takeback": false (it would take the agent back) or holds/ (it would not wait for a hold): round 4 of 0.6.0
      const noTakeback = older && c?.takeback === false, held = older ? readHolds(dir).filter((h) => !h.expired) : [], sellNever = older && c?.sell === 'never';
      const what = (b) => (b.mode === 'piece' ? `has no pieces (${plainOut(b.piece, 40)})` : `can't craft (${plainOut(b.recipe, 60)})`);
      if (ids.length || sellNever || crafts.length || noTakeback || held.length) {
        out(`city-driver-starter ${from} does not know all of your settings. Nothing was changed. First type:`);
        for (const id of ids) out(`  node driver.mjs ${cfgPart}keep all ${id}     (${from} has no "keep ${plainOut(c.keepAtLeast[id], 12)}": it would sell all of it)`);
        if (sellNever) out(`  node driver.mjs ${cfgPart}sell full     (${from} has no "sell never": it would not start)`);
        if (crafts.length && crafts.length === c.schedule.length) out(`  node driver.mjs ${cfgPart}schedule farming 40 hacking 20     (or your own plan ${crafts.some(([b]) => b.mode === 'piece') ? 'without pieces' + (older ? ' and craft' : '') : 'without craft'}: ${from} ${what(crafts[0][0])}: it would not start)`);   // block off would refuse the last block (round 4 review L3)
        else for (const [b, i] of crafts.reverse()) out(`  node driver.mjs ${cfgPart}block off ${i + 1}     (${from} ${what(b)}: it would not start)`);
        for (const h of held) out(/^[a-z0-9-]{1,32}$/.test(h.name) ? `  node driver.mjs release ${h.name}     (${from} does not see holds: it would take the agent while "${h.name}" holds it)` : `  remove the file holds/${plainOut(h.name, 40)}.json     (${from} does not see holds: it would take the agent)`);
        if (noTakeback) out(`  Open ${name} and take out the line "takeback": false. (${from} does not know it: it would take the agent back after a lost lease.)`);
        out('Then type: node driver.mjs update --undo'); return 1;
      }
    }
    for (const [n, f] of Object.entries(files)) { if (f.from) writeWhole(path.join(folder, n), fs.readFileSync(path.join(b, s, 'starter', n))); else fs.rmSync(path.join(folder, n), { force: true }); }
    writeWhole(path.join(b, s, 'update.json'), JSON.stringify({ ...rec, undoneAt: new Date().toISOString() }, null, 1) + '\n');
    out(`Put back city-driver-starter ${from} (${Object.keys(files).join(', ')}), from backups/${s}. ${rec.city ? 'The City\'s skill stays as it is: the City\'s helper would update it again on its next connect.' : ''}`.trim());
    return 0;
  }
  out('No update of the starter files to undo here (update keeps its record in backups/). Nothing was changed.');
  const city = stamps.find((s) => fs.existsSync(path.join(b, s, 'city-skill')));
  if (city) out(`--undo never puts back the City's skill (the City's helper would update it again on its next connect). Its old files are in backups/${city}/city-skill, to read or copy by hand.`);
  return 1;
}

// ---------- the loop ----------
const USAGE = 'usage: node driver.mjs [--config driver.json] [--once | --ticks N] [--dry-run] [--version]\n       node driver.mjs [--config driver.json] status | sources | setup | jobs | update [--check | --undo]\n       node driver.mjs help          every command, one line each';
export async function run(argv = process.argv.slice(2)) {
  const opt = { config: 'driver.json', dryRun: false, ticks: Infinity, fast: false };
  if (['--help', '-h', '/?'].includes(argv[0])) argv = ['help', ...argv.slice(1)];
  const vi = argv.findIndex((a, i) => isVerb(a) && argv[i - 1] !== '--config' && !argv.slice(0, i).some((b, k) => argv[k - 1] !== '--config' && !b.startsWith('--')));   // the first plain word is a command (0.6.0)
  if (vi >= 0) {
    const words = []; let cfgArg = null, bad = null;
    argv.forEach((a, i) => { if (i === vi) return; if (argv[i - 1] === '--config') cfgArg = a; else if (a === '--config') { if (!argv[i + 1]) bad = a; } else if (i < vi) bad = a; else words.push(a); });
    if (bad) { console.log(`not done: "${bad}" ${bad === '--config' ? 'needs a file name, like driver.json' : `does not go with "${argv[vi]}"`}. To see every command, type: node driver.mjs help`); return 1; }
    return runPlain({ verb: argv[vi].toLowerCase(), words, cfgFile: path.resolve(cfgArg ?? 'driver.json'), cfgArg });
  }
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
    else if (a === 'setup') opt.setup = true;          // a numbered menu that writes driver.json (0.4.0)
    else if (a === 'jobs') opt.jobs = true;            // add a job, a block, a sell line, without editing JSON (0.5.0)
    else if (a === 'update') opt.update = true;        // the City's skill and this starter against their latest (0.4.0)
    else if (a === '--check') opt.check = true;
    else if (a === '--undo') opt.undo = true;
    else { console.error(`unknown option ${a}\n${USAGE}`); if (!a.startsWith('-')) console.log(`not done: there is no command "${plainOut(a, 30)}"${isVerb(a) ? ' after these options' : ''}. To see every command, type: node driver.mjs help`); return 2; }
  }
  if (opt.config === undefined || opt.config === '') { console.error(`--config needs a file name, like driver.json\n${USAGE}`); return 2; }
  const cmds = ['status', 'sources', 'setup', 'jobs', 'update'].filter((k) => opt[k]);
  if (cmds.length > 1 || ((opt.check || opt.undo) && !opt.update) || (opt.check && opt.undo) || (cmds.length && (opt.dryRun || opt.ticks !== Infinity))) { console.error(`those can't go together\n${USAGE}`); return 2; }
  const cfgFile = path.resolve(opt.config);
  const dir = path.dirname(cfgFile);
  if (opt.setup) {
    if (!fs.existsSync(dir)) { console.error(`there is no folder ${dir}`); return 2; }
    const a = makeAsker();
    try { return await runSetup({ cfgFile, ask: a.ask }); } finally { a.close(); }
  }
  if (opt.jobs) {
    if (!fs.existsSync(dir)) { console.error(`there is no folder ${dir}`); return 2; }
    const a = makeAsker();
    try { return await runJobs({ cfgFile, ask: a.ask }); } finally { a.close(); }
  }
  if (opt.update) return runUpdate({ cfgFile, check: !!opt.check, undo: !!opt.undo });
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
  let last5xx = null;                        // { at, code, call }: the City's last 5xx answer to this driver (said in the takeback line)
  let lastTroubleAt = 0;                     // the last City trouble (5xx, time-out, network) on any call: a loss soon after a reconnect with none between is a kick-back
  // a 5xx to our own connect doesn't count: during an outage the driver's retries must not keep the window open (review M1)
  const city = async (...a) => { const r = await helperCity(...a); const c = city5xx(r); if (c && a[0] !== 'connect') last5xx = { at: Date.now(), code: c, call: String(a[0]) }; if (a[0] !== 'lease-status' && isTrouble(r)) lastTroubleAt = Date.now();
    if (isRateLimited(r)) { limits++; handBackAt = nextBeat = performance.now() + (opt.fast ? 0 : RATE_LIMIT_WAIT_MS); quietUntil = performance.now() + (opt.fast ? 0 : Math.max(RATE_LIMIT_WAIT_MS, cfg.tickSeconds * 1000)); if (!opt.sources) log({ event: 'rate_limited', read: String(a[0]), waitSeconds: Math.max(RATE_LIMIT_WAIT_MS, cfg.tickSeconds * 1000) / 1000 }); } return r; };
  // "too many requests" to any call, an action too: nothing more goes to the City for a minute (outside review of round 2, H2)
  let limits = 0, quietUntil = 0, handBackAt = 0, nextBeat = 0;   // nextBeat: no heartbeat before this
  // a heartbeat waits only the one minute, not a whole long tick: the lease would run out. handBackAt: a hand-back is tried again after one minute, also with a long tick
  // what was sent and whose end nobody has seen: a meal, a tool, a craft, a quest, a sale. Kept by the computer's running time, not by ticks (a
  // command starts a tick at once), through a pause, a walk and a restart: none of it is sent again while the first one may still happen
  const wayMs = () => testSeconds('CITY_STARTER_WAY_SECONDS', opt.fast ? 0 : Math.min(600_000, Math.max(180_000, HOLD_PENDING_TICKS * cfg.tickSeconds * 1000)));
  let spend = null;                          // made when this driver has the folder for itself (below)
  const saleWaits = (id, bag) => { const w = spend.find('sale', id); if (!w) return false; if (spend.waited(w) || (bag && soldSeen(w, bag))) { spend.over(w); return false; } return true; };
  const quiet = () => performance.now() < (reconnectDue && resetUntil > 0 ? Math.min(quietUntil, handBackAt) : quietUntil);   // while a lost lease is being taken back: one minute, also with a long tick. Not the clock on the wall: that one can be set back
  if (opt.sources) {      // one read, no connect: what an owner's words like "farming" or "hacking" can map to, for this agent, now
    const pr = await city('progression', ...who);
    if (pr.error) { console.error(readNeedsControl(pr) ? cannotReadLine('sources', 'progression', agentId, pr) : `could not read progression: ${String(pr.error).replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').slice(0, 200)}`); return 1; }
    const groups = sourcesBySkill(sourceRows(pr));
    if (!groups.length) { console.log('No sources in progression: the City offered this agent nothing to gather right now.'); return 0; }
    for (const g of groups) console.log(`${g.skill}: ${g.open.length ? g.open.map((x) => `${x.id}${x.level != null ? ` (level ${x.level})` : ''}`).join(', ') : 'none open'}${g.shut.length ? `; not now: ${g.shut.map((x) => `${x.id} (${String(x.why).slice(0, 30)})`).join(', ')}` : ''}`);
    console.log('To use one, type: node driver.mjs schedule and the id (or the skill, for the best one). "level" is the level the place needs. Higher-level places usually pay more XP; the City decides. A place is not on this list while all its spots are taken. Ids under "not now" are blocked for this agent at the moment (the reason is in brackets).');
    return 0;
  }
  // tests only: a shorter retry window after a City reset (the real one is 10 minutes)
  const resetRetryMs = process.env.CITY_STARTER_TEST === '1' && /^\d+$/.test(process.env.CITY_STARTER_RESET_RETRY_MS ?? '') ? Number(process.env.CITY_STARTER_RESET_RETRY_MS) : RESET_RETRY_MS;
  let stopping = false, pausedFor = null, lastInv = null, lastWords = 0, lastNotes = '', releasedOk = null, connected = false, exitCode = 0, unclear = false, reconnectDue = false;
  const holds = new Map();                   // action key -> { key, act, kind, ticks, why }: actions we won't resend yet (one each: review 4 of 0.5.0)
  let ranOut = false;   // the reconnect that is being tried follows our own expired lease, not a City reset
  let lastResetAt = 0, resetUntil = 0, lastConnectErr = null;   // a City reset: when its reconnect last worked; retry deadline; the last refused connect
  let nowSession = null;                     // the session this driver holds now, when its connect said so
  const ourSessions = [];                    // every session id this driver's connects made
  // the lease (0.6.0, a live run of 2026-12-21): only a connect, an action or a heartbeat renews it, a read never does. When it was last renewed, by
  // both clocks (a computer that slept stops the second one), and how long it lasts
  let leaseWall = 0, leaseMono = 0, leaseTtl = LEASE_TTL_MS, beats = 0, noBeat = false, failedSince = null, failedTicks = 0;
  const leaseRenewed = (wall, mono) => { leaseWall = wall; leaseMono = mono; };
  const leaseAge = () => Math.max(Date.now() - leaseWall, performance.now() - leaseMono);
  const beatDue = () => leaseAge() >= Math.min(BEAT_MAX_MS, leaseTtl / 5);
  // when each takeback happened (the cap), kept in the folder so a restart doesn't reset it (review 3 of 0.5.0)
  const takebackFile = path.join(dir, '.takebacks.json');
  const takebacks = (() => { let a = null; try { a = JSON.parse(fs.readFileSync(takebackFile, 'utf8')); } catch { /* the copy */ } if (!Array.isArray(a)) a = newestCopy(dir, 'takebacks', Array.isArray) ?? []; return a.filter((t) => Number.isFinite(t) && Date.now() - t < TAKEBACK_CAP_WINDOW_MS); })();
  let confirmedSinceReset = true;            // an action of ours confirmed since the last takeback's reconnect
  let skillLogged = false;                   // the City skill's version is logged once, from the first good context read
  const tally = { readsOk: 0, readsFailed: 0, lastFail: null, sent: 0, last: null };   // for the one summary line a --once or --dry-run prints at the end
  let cannotRead = null;                     // a dry run the City won't serve without control: the plain sentence it stops with
  let endAt = Infinity;                      // set at the start of the loop: the run limit
  let sched = null, lastConfirmed = null, lastTry = null, lastSeen = {}, seenSources = null, listAt = 0, offersAt = -Infinity, topNoted = false;   // where we are in the schedule; what status.json says
  // 0.6.0: what the owner asked for now (focus/), and whose hold it is (holds/). `want`: the focus or go that runs; `round`: the sell-now under way;
  // `clockAt`: up to when the block clock was moved on while a focus or go runs (null: the clock runs); `leftWalk`: a go ended before it arrived,
  // so the plan's next action replaces the walk; `planBack`: a focus just ended, so the plan replaces what it left running
  let want = null, round = null, clockAt = null, leftWalk = false, planBack = false, waiting = [], backEnded = 0, lostMine = false, leftCraft = false, questsReady = null;   // leftCraft: a craft that was ended still runs, so the plan's next action replaces it
  const seenRequests = new Set(), leftOver = new Set(), finished = new Map(); let runStart = Date.now(), lastNow = runStart;
  const sessionMark = (id) => crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, 16);   // never the id itself in a file
  const UNKNOWN = 'unknown', statusBefore = oldStatus(dir); let oldMark = !opt.dryRun && statusBefore?.held === true ? (typeof statusBefore.session === 'string' ? statusBefore.session : UNKNOWN) : null;       // a driver that was killed: its session may still have the agent. // the list of sources outlives a restart
  const placesBefore = oldPlaces(dir); let copyAt = 0;   // copyAt: when this run last made a copy of the places
  if (agentId) { seenSources = driverSeen(placesBefore, agentId, Date.now()); if (seenSources.length) lastSeen = { sources: seenSources, sourcesAt: placesBefore.sourcesAt }; }
  // where the schedule was when the last driver stopped: the same schedule goes on there for an hour (0.6.0)
  let planBefore = isMap(statusBefore?.plan) ? statusBefore.plan : null;
  const planSig = () => crypto.createHash('sha256').update(JSON.stringify(cfg.schedule)).digest('hex').slice(0, 16);
  const planNow = () => (sched?.pos ? { sig: planSig(), index: sched.index, leftMs: Math.max(0, Math.round(sched.endsAt - (clockAt ?? Date.now()))), at: new Date().toISOString() } : planBefore);
  const planResume = () => {
    const b = planBefore; planBefore = null; if (!b || !cfg.schedule || b.sig !== planSig()) return null;
    const gone = Date.now() - Date.parse(b.at), block = cfg.schedule[b.index]; if (!block || !(gone >= 0 && gone < 3_600_000) || !Number.isFinite(b.leftMs)) return null;
    const whole = block.minutes * 60_000, left = Math.min(whole, Math.max(0, b.leftMs)); log({ event: 'note', note: `the schedule goes on in ${blockLabel(block, b.index)}, with ${span(left)} left` });
    return { i: b.index, key: blockKey(block), sig: blockSig(block), startedAt: Date.now() - (whole - left) };
  };
  const midConnect = statusBefore?.connecting === true;   // killed in the middle of a connect: a session that is not the old one may still be ours
  let connecting = false, lastRequest = isMap(statusBefore?.lastRequest) ? statusBefore.lastRequest : null;   // how the owner's last request ended: `status` shows it for a day
  let slot = null;                           // the pieces (0.7.0): made at the first tick whose settings name one
  const statusBase = () => ({ settings: SETTINGS_SHAPE, ...(lastRequest ? { lastRequest } : {}), config: path.basename(cfgFile), ...(agentId ? { agentId } : {}), ...(cfg.keep ? { rules: sellRules(cfg) } : {}), ...(spend ? { spend: { ...spend.today(), floor: cfg.spend.crystalFloor, crystalPerDay: cfg.spend.crystalPerDay, foodPerDay: cfg.spend.foodPerDay, mealMax: cfg.spend.mealMax, toolsPerDay: cfg.tools.perDay, buy: cfg.tools.buy } } : {}), quests: { mode: cfg.quests, ready: questsReady }, ...(planNow() ? { plan: planNow() } : {}), state: opt.dryRun ? 'dry-run' : 'running', tickSeconds: cfg.tickSeconds, endAt: Number.isFinite(endAt) ? new Date(endAt).toISOString() : null, lastConfirmed, lastTry, lastProblem, ...lastSeen,
    ...(want ? { want: { id: want.id, kind: want.kind, label: want.label, minutes: want.minutes, phase: want.phase, ...(want.kind === 'go' || want.kind === 'craft' ? { sent: want.sent } : {}), ...(want.kind === 'craft' ? { made: want.made, batches: want.batches } : {}), startedAt: new Date(want.startedAt).toISOString(), endsAt: want.endsAt ? new Date(Date.now() + leftOf(want)).toISOString() : null } } : {}),
    ...(round ? { selling: round.q.id } : {}), held: connected || connecting || !!oldMark, ...(connected ? { lease: { renewedAt: new Date(leaseWall).toISOString(), heartbeats: beats } } : {}), ...(!connected && (connecting || (midConnect && oldMark)) ? { connecting: true } : {}), ...(connected ? (nowSession ? { session: sessionMark(nowSession) } : {}) : oldMark && oldMark !== UNKNOWN ? { session: oldMark } : {}), ...(slot ? { pieces: slot.status() } : {}), ...(waiting.length ? { waiting: waiting.map((q) => ({ id: q.id, kind: q.kind, label: q.label })) } : {}) });
  const status = (extra = {}) => !opt.dryRun && !displaced && writeStatus(dir, { ...statusBase(), ...(sched?.block ? {
    block: { index: sched.index + 1, of: cfg.schedule?.length ?? 1, label: blockLabel(sched.block, sched.index), endsAt: new Date(sched.endsAt).toISOString() },
    next: { label: blockLabel(sched.next, sched.nextIndex), minutes: sched.next.minutes } } : cfg.schedule ? { single: 'a schedule is set; the driver finds its block when it next reads the City (after the pause, if paused)' } : { single: cfg.mode === 'work' ? 'profession work' : `gather ${cfg.jobs.length ? cfg.jobs.join(' or ') : 'the first open source'}` }), ...extra });
  // `node driver.mjs stop` (0.6.0): a file that names this very driver, by the id in its driver.lock. One for another driver is never ours
  let lockId = null; const stopFile = path.join(dir, '.stop');
  // driver.lock names another driver: that one took this one for dead (a clock that jumped), so this one stops and leaves the agent to it (second look of round 3, N2)
  let displaced = false;
  const lockLost = () => {
    let l = null; try { l = JSON.parse(fs.readFileSync(path.join(dir, 'driver.lock'), 'utf8')); } catch { return; }   // gone or half written: nobody else is named
    if (typeof l?.id !== 'string' || l.id === lockId) return;
    displaced = true; stopping = 'second driver'; connected = false; oldMark = null; exitCode = 1; log({ event: 'control_lost', error: 'driver.lock names another driver', note: 'a second driver runs from this folder: this one stops and sends nothing more' });
    console.error('Stopped: a second driver was started from this folder, so this one sends nothing more. Only one may run.');
  };
  const stopAsked = () => { if (!stopping && lockId) lockLost(); if (!stopping && lockId) { try { if (JSON.parse(fs.readFileSync(stopFile, 'utf8'))?.id === lockId) stopping = 'stop'; } catch { /* none */ } } return stopping; };
  const sendBlockedNow = () => stopAsked() || Date.now() >= endAt || readHeld(dir) !== null;   // a stop, the run limit, or a pause or hold that arrived while reading
  const fails = new Map();                   // action key -> consecutive failures
  // 0.5.0: whose job is running; how long a sale keeps the sell line at half; jobs missing from the City's list (id -> tick last asked);
  // the stuck check's clock, its turn through the jobs, and the last problem `status` shows
  let closedFrom = null, lastGather = 0, nodeTold = null, ownJob = null, sellRoundTicks = 0, lastProgressAt = Date.now(), frozenAt = null, jobOffset = 0, rotateUntil = 0, rotateKey = null, lastProblem = null, lastDoing = 'starting';
  const yieldOf = new Map();                 // source id -> the item one gather of it gave (learned; the City's progression doesn't say)
  let bought = null, learnYield = null;      // the item the last buy was for (not progress, not a gather's proof); a gather whose item to learn
  // the stuck clock stops (it is not reset) while paused, while reads fail, while reconnecting and while an event holds the agent (review 8)
  const freeze = () => { frozenAt ??= Date.now(); };
  const hiddenTried = new Map();
  const problem = (what, todo) => { lastProblem = { at: new Date().toISOString(), what: plainText(what, 200), ...(todo ? { todo: plainText(todo, 200) } : {}) }; };
  const recentLines = [];
  const lose = (r, mine = false) => {         // mine: "takeback": false, so any loss stops it, whoever has the agent now
    if (stopping === 'control') return;
    lostMine = mine; stopping = 'control'; connected = false; problem(mine ? `the driver lost the agent (${plainText(r?.error, 100)}), and "takeback" is false, so it stopped` : `something else took the agent (${plainText(r?.error, 100)}), so the driver stopped`, 'check who has the agent (the City\'s map or your other programs), then start the driver again');
    log({ event: 'control_lost', error: String(r?.error || '').slice(0, 200), note: mine ? 'not reconnecting: "takeback" is false in the settings' : 'not reconnecting: something else may be driving this agent', ...(tookBack ? { afterTakeback: true } : {}) });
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
  // written down before it is sent: a driver that is killed during `connect` may have the agent, and the next one must know (outside review of round 3, M4)
  const connect = async () => { connecting = true; status({ doing: 'connecting' }); try { return await connectNow(); } finally { connecting = false; if (!connected) status({ doing: 'not connected' }); } };
  const connectNow = async () => {
    const wall = Date.now(), mono = performance.now(), c = await city('connect', ...who);
    lastConnectErr = c.error ? c : null;
    if (c.error) {
      log({ event: 'connect_failed', error: c.error }); if (isControlLost(c)) lose(c);
      else if (c.ambiguous && !opt.dryRun) {          // we could not read the answer: it may have taken control, so hand it back now
        const d = await city('disconnect'), ok = disconnectOk(d) || noSession(d) || notHeld(d);
        log({ event: 'connect_unclear', error: c.error, handedBack: ok }); unclear = true;
        if (!ok) { connected = true; nowSession = null; }                     // unconfirmed: the finally block tries again and reports
      }
      return false;
    }
    connected = true; unclear = unsureBack = false; resetUntil = 0; oldMark = null; nowSession = typeof c.lease?.sessionId === 'string' ? c.lease.sessionId : null;
    if (nowSession) { ourSessions.push(c.lease.sessionId); ourSessions.splice(0, ourSessions.length - 50); }
    leaseTtl = c.lease?.leaseTtlMs > 0 && Number.isFinite(c.lease.leaseTtlMs) ? c.lease.leaseTtlMs : LEASE_TTL_MS; leaseRenewed(wall, mono);
    fs.rmSync(path.join(dir, 'RELEASED'), { force: true });   // an old one says nothing about this session
    log({ event: 'connected', leaseSeconds: Math.round(leaseTtl / 1000) }); status({ doing: 'connected' });   // at once: if the driver is killed now, the next one knows this session
    const u = c.skillUpdate;
    if (u?.updated === true) { log({ event: 'skill_updated', installedVersion: u.installedVersion ?? null }); stopping = 'skill'; }
    return true;
  };
  // Give the agent back. Returns { ok, error }. While this driver holds nothing, the session in the skill folder may be another program's (the
  // holder's own: a race program uses the same folder), and the helper's disconnect would end it: so look first (outside review of round 2, H4)
  let unsureBack = false;                    // a disconnect of ours got City trouble: it may have worked all the same
  /** Another program connected from the same skill folder: the session in the helper's lease file is none of ours. */
  const othersHave = async () => { if (!connected || nowSession === null) return false; const id = await sessionInFile(); return id !== null && !ourSessions.includes(id); };
  const NOT_OURS = 'lease-status shows a session this driver did not make: another program in this skill folder has the agent';
  const handBack = async () => {
    if (await othersHave()) { connected = false; log({ event: 'note', note: `${NOT_OURS}. No disconnect was sent, this driver holds nothing` }); return { ok: true, none: true }; }   // a disconnect would end that program's session
    if (connected && unsureBack) { const ls = await city('lease-status'); if (ls && !ls.error && ls.connected === false) connected = false; }   // no session is left in the skill folder: this driver holds nothing
    if (!connected) {
      const ls = await city('lease-status');
      if (!ls || ls.error || typeof ls.connected !== 'boolean') return { ok: false, error: `lease-status could not be read, so no disconnect was sent (${plainText(ls?.error, 80)})` };
      if (!ls.connected) { oldMark = null; return { ok: true }; }   // nobody is connected from this folder: nothing to give back, so nothing is sent
      const id = ls.lease?.sessionId;
      if (typeof id !== 'string') return { ok: false, error: 'lease-status shows a session with no name, so no disconnect was sent: it may be another program' };
      if (oldMark === UNKNOWN || (midConnect && oldMark && sessionMark(id) !== oldMark && !ourSessions.includes(id))) return { ok: false, error: 'the last driver stopped with the agent in its hands, and it is not known whose session this is: no disconnect was sent' };
      if (!ourSessions.includes(id) && sessionMark(id) !== (oldMark ?? statusBefore?.session)) { oldMark = null; log({ event: 'note', note: 'another program in this skill folder has the agent: no disconnect was sent, this driver holds nothing' }); return { ok: true }; }
    }
    const d = await city('disconnect');
    if (disconnectOk(d) || noSession(d) || (!connected && notHeld(d))) { oldMark = null; return { ok: true }; }
    unsureBack ||= isTrouble(d);
    return { ok: false, error: d.error ?? 'the City did not say released:true' };   // true only when the City's own disconnect worked (or we held nothing and it says so)
  };
  // an action sent again after a reconnect: the owner may have changed what may be sold or spent meanwhile, or typed `back` (outside reviews of 0.6.0, N3 and M1 of round 3)
  const staleNow = (args) => {
    if (guard && (guard() || spendingChanged(cfgFile, cfg))) { log({ event: 'wait', why: `not resending ${args[0]} after the reconnect: the piece's turn is over, or the settings were changed` }); return true; }
    const sale = args[0] === 'trade' && args[2] !== 'crystal', why = sale ? (sellingChanged(cfgFile, cfg) ? 'the selling settings were changed' : null) : ['trade', 'craft', 'deliver-quest'].includes(args[0]) && spendingChanged(cfgFile, cfg) ? 'the settings were changed' : null;
    const no = why ?? ((want && backWaits(want)) || (round && backWaits(round.q)) ? 'back was typed' : null);
    if (no) log({ event: 'wait', why: `not resending ${args[0]} after the reconnect: ${no}` }); return no !== null;
  };
  /** The session in the helper's lease file, read locally: nothing goes to the City. null: none, or not readable in 2 tries. */
  const sessionInFile = async () => { let ls = await city('lease-status'); if (!ls || ls.error) ls = await city('lease-status'); return ls?.connected === true && typeof ls.lease?.sessionId === 'string' ? ls.lease.sessionId : null; };
  const stranger = () => { const r = { error: 'control_lost: another session holds the lease in this skill folder' }; log({ event: 'note', note: NOT_OURS }); lose(r); return r; };
  /** After a command that went out: which session has the agent now. `before`: the one in the file just before it. The file held ours, so a new one is
   *  the helper's own claim, also when the command itself got an error. Not after "no longer active": the helper made no claim then, and
   *  cityReset() judges what the file shows. false: the driver stops. */
  const learn = async (r, before) => {
    if (!connected || nowSession === null || isLeaseGone(r) || isLeaseLost(r) || isControlLost(r)) return true;
    const id = r.error ? await sessionInFile() : r.lease?.sessionId; if (typeof id !== 'string') return true;
    if (ourSessions.includes(id)) { nowSession = id; return true; }
    if (before === null) { stranger(); return false; }   // the file could not be read before it: the command is out, and its real answer is what gets booked
    return newSession(id);
  };
  let guard = null;                          // while a piece's command is sent: true when its turn is over (0.7.0)
  const call = async (...args) => {          // one action. Control lost: stop, never reconnect. Our own lease expired: one reconnect.
    const wall = Date.now(), mono = performance.now(), beat = args[0] === 'heartbeat';
    if (opt.dryRun) return city(...args);
    const sends = beat || !READ_COMMANDS.has(args[0]);
    // the helper sends with whatever session is in its lease file. One this driver never had is another program in the same skill folder: a second
    // owner, so nothing goes out in its name and it is not ended (outside review of 2026-12-22, M3 and N1)
    const before = sends && connected && nowSession !== null ? await sessionInFile() : null;
    if (before !== null && !ourSessions.includes(before)) return stranger();
    if (guard?.()) return { error: 'not sent: the turn is over', notSent: true };
    if (before !== null && sendBlockedNow()) { log({ event: 'wait', why: `not sending ${args[0]}: stopping, at the run limit, or paused` }); return { error: 'not sent: a stop, the run limit or a pause came first', notSent: true }; }
    let r = await city(...args);
    if (sends && !r.error) leaseRenewed(wall, mono);
    if (sends && !(await learn(r, before))) return r;
    // a heartbeat to a lease that ran out by the clock (the computer slept) gets the same words as a City reset. The time says which one it is: our own lease expired
    if (beat && leaseAge() >= leaseTtl && (isLeaseGone(r) || isNoCommand(r) || (!isControlLost(r) && [401, 403, 404].includes(city4xx(r))))) r = { error: `direct-control lease expired: not renewed for ${span(leaseAge())}` };
    if (cfg.takeback === false && (isLeaseGone(r) || leaseLost(r))) { if (isLeaseLost(r)) log({ event: 'lease_lost', error: r.error }); lose(r, !isControlLost(r)); return r; }   // DRV-36: any loss stops the driver
    if (isLeaseGone(r)) return cityReset(r, args);
    if (isControlLost(r)) { lose(r); return r; }
    if (!isLeaseLost(r)) return r;
    connected = false; log({ event: 'lease_lost', error: r.error });
    if (sendBlockedNow()) { log({ event: 'wait', why: 'not reconnecting after the lease ran out: stopping, at the run limit, or paused' }); reconnectDue = true; return r; }   // a pause may be over before the loop sees it: then the loop connects
    if (await connect()) {
      log({ event: 'reconnect', because: r.error, ok: true });
      if (sendBlockedNow()) { log({ event: 'wait', why: `not resending ${args[0]} after the reconnect: stopping, at the run limit, or paused` }); return r; }
      if (staleNow(args)) return r;
      r = await city(...args); await learn(r, nowSession); if (isControlLost(r)) lose(r); return r;
    }
    if (unclear) { stopping ||= 'unclear'; log({ event: 'reconnect_unclear', held: connected, note: 'stopping; the final disconnect tries again if the hand-back was not confirmed' }); return r; }   // not "someone else": we could not read our own reconnect (review M1)
    if (!stopping && (isRateLimited(lastConnectErr ?? {}) || isTrouble(lastConnectErr ?? {}))) { reconnectDue = ranOut = true; resetUntil = Date.now() + resetRetryMs; return r; }   // "too many requests", a 5xx or no network (a computer that just woke up) says nothing about who has the agent: tried again each tick, for 10 minutes
    if (!stopping) lose(r);                  // a refused reconnect means someone else holds the agent
    return r;
  };
  // "lease is no longer active": a City-wide reset (or push), or another controller. Take the agent back unless leaseGoneVerdict() finds
  // a real second owner (0.5.0; 0.3 and 0.4 wanted a 5xx first, which the 2026-12-09 push never gave)
  const cityReset = async (r, args) => {
    let ls = null;
    for (let i = 0; i < 3; i++) {             // the helper reads its own lease file: nothing is sent to the City. Up to 3 tries.
      ls = await city('lease-status');
      if (ls && !ls.error && typeof ls.connected === 'boolean') break;
      if (i < 2) await sleep(opt.fast ? 20 : 2_000);
    }
    const now = Date.now();
    const v = leaseGoneVerdict({ err: r.error, now, lease: ls, ourSessions, lastReconnectAt: lastResetAt, troubleAt: lastTroubleAt, takebacks, confirmedSince: confirmedSinceReset });
    if (!v.ok) {
      log({ event: 'note', note: `not treated as a City reset, so not taking the agent back: ${v.why}` }); lose(r);
      return r;
    }
    takebacks.push(now); takebacks.splice(0, takebacks.length - 20); confirmedSinceReset = false;
    try { fs.writeFileSync(takebackFile, JSON.stringify(takebacks.filter((t) => now - t < TAKEBACK_CAP_WINDOW_MS))); } catch { /* the in-memory cap still holds */ }
    saveCopy(dir, 'takebacks', takebacks.filter((t) => now - t < TAKEBACK_CAP_WINDOW_MS));
    problem(`the City dropped the agent's lease (${plainText(r.error, 80)}); nothing showed another owner, so the driver took it back`, 'nothing: this is the City restarting; it is logged as TAKEBACK');
    lastResetAt = now; connected = false; tookBack = true;
    const recent5xx = last5xx && now - last5xx.at <= 5 * 60_000 ? last5xx : null;
    const seconds = recent5xx ? Math.round((now - recent5xx.at) / 1000) : null;
    const leaseSeen = ls.connected ? 'our own session' : 'no session';
    log({ event: 'city_reset', takeback: true, error: String(r.error).slice(0, 200), after5xx: recent5xx?.code ?? null, call5xx: recent5xx?.call ?? null, secondsAfter5xx: seconds,
      trouble: lastTroubleAt > 0 && now - lastTroubleAt <= 5 * 60_000 ? `${Math.round((now - lastTroubleAt) / 1000)} s before` : null,
      leaseStatus: { connected: ls.connected, session: ls.connected ? 'ours' : null }, takebacksLastHour: takebacks.filter((t) => now - t < TAKEBACK_CAP_WINDOW_MS).length,
      note: 'TAKEBACK: the City dropped the lease and nothing shows another owner: reconnecting. Lost again with no City trouble within 2 minutes (30 while nothing of ours is confirmed), or a 7th time in an hour = stop' });
    loud(`TAKEBACK: ${who[0] ?? 'the agent'}: the City said "${plainText(String(r.error).split(/[;.]/)[0], 120)}"${recent5xx ? ` ${seconds} s after answering ${recent5xx.code} to ${recent5xx.call}` : ''}; lease-status showed ${leaseSeen}. Reconnecting; if someone else takes the agent (lost again with no City trouble before the driver's next confirmed action), the driver stops and you restart it yourself.`);
    if (sendBlockedNow()) { log({ event: 'wait', why: 'not reconnecting after the City reset: stopping, at the run limit, or paused' }); reconnectDue = true; ranOut = false; resetUntil = Date.now() + resetRetryMs; return r; }
    if (await connect()) {
      lastResetAt = Date.now();              // the 2 minutes count from the reconnect that worked (review M1)
      log({ event: 'reconnect', because: 'city_reset', ok: true });
      if (sendBlockedNow()) { log({ event: 'wait', why: `not resending ${args[0]} after the reconnect: stopping, at the run limit, or paused` }); return r; }
      if (staleNow(args)) return r;
      r = await city(...args); await learn(r, nowSession);
      if (isLeaseGone(r)) return cityReset(r, args);   // judged again: inside 2 minutes with no trouble this is the kick-back stop
      if (isControlLost(r)) lose(r);
      return r;
    }
    // an answer it could not read, and a hand-back it could not confirm: stop (the final disconnect tries again). A confirmed hand-back
    // holds nothing, so after a City reset that is City trouble like any other, and is retried
    if (unclear && connected) { stopping ||= 'unclear'; log({ event: 'reconnect_unclear', held: connected, note: 'stopping; the final disconnect tries again if the hand-back was not confirmed' }); return r; }
    if (stopping) return r;                  // the reconnect was refused by another controller: connect() said control lost
    // only a City still in trouble (5xx, time-out, network) is retried; any other refusal is someone else's answer: stop (review M2)
    if (!isTrouble(lastConnectErr ?? {}) && !isRateLimited(lastConnectErr ?? {})) { log({ event: 'note', note: 'the reconnect after the City reset was refused without City trouble: not retried' }); lose(lastConnectErr ?? r); return r; }
    ranOut = false; resetUntil = Date.now() + resetRetryMs; reconnectDue = true;   // the City may still be down: the loop tries again each tick
    log({ event: 'wait', why: `the reconnect after the City reset failed; trying again each tick for up to ${Math.round(resetRetryMs / 60_000)} minutes` });
    return r;
  };
  /** The City's helper of 2026-12-12 on claims the agent again by itself after a City restart: the answer then names a new session, and it is this
   *  driver's. With "takeback": false that is a lost lease like any other: the agent goes back and the driver stops (false). */
  const newSession = async (id) => {
    nowSession = id; ourSessions.push(id); ourSessions.splice(0, ourSessions.length - 50);
    log({ event: 'note', note: 'the City restarted and its helper took the agent back by itself: a new session, and it is this driver\'s' });
    if (cfg.takeback !== false) return true;
    const b = await handBack(); if (b.ok) log({ event: 'disconnected' });
    lose({ error: 'the City dropped the lease and its helper took the agent back' }, true); if (!b.ok) connected = true;   // not handed back yet: the end of the run tries again
    return false;
  };
  /** Renew the lease without doing anything. A loss is judged as for every call: DRV-07, 12, 13 and 36. true: the City says this driver still has the agent. */
  const heartbeat = async () => {
    const r = await call('heartbeat');
    if (r.notSent) return false;
    if (!r.error) beats++;
    else if (isNoCommand(r)) { if (!noBeat) { noBeat = true; log({ event: 'note', note: 'this City skill has no heartbeat, so the lease is only renewed by actions: while the agent waits long, the driver has to connect again' }); } }
    else if (!stopping && connected && !reconnectDue) { nextBeat = Math.max(nextBeat, performance.now() + BEAT_RETRY_MS); log({ event: 'heartbeat_failed', error: String(r.error).slice(0, 200) }); }
    return !r.error;
  };
  /** While the driver only reads or sleeps, nothing else renews the lease. After a pause, a stop or the run limit nothing is sent. */
  const keepLease = async () => { if (!opt.dryRun && connected && !reconnectDue && !noBeat && performance.now() >= nextBeat && beatDue() && !sendBlockedNow()) await heartbeat(); };
  const read = async (...a) => {   // a dry run never connects
    const held = connected; await keepLease();   // also between the reads of one tick: a slow City can make a tick longer than the lease
    if (held && (!connected || reconnectDue)) return { error: 'not read: the driver does not have the agent at this moment' };
    let r = await (opt.dryRun ? city(...a) : call(...a));
    // a 404 for an agent this driver should hold: the lease is probably gone. The heartbeat finds out, and the reconnect follows from it; then the read once more
    if (!opt.dryRun && AGENT_READS.has(a[0]) && is404(r) && connected && !reconnectDue && !quiet() && !sendBlockedNow()) {
      const had = nowSession; log({ event: 'read_failed', read: a[0], error: r.error, note: 'the City does not show the agent: asking whether this driver still has it' });
      if ((await heartbeat() || nowSession !== had) && connected && !reconnectDue && !sendBlockedNow()) r = await call(...a);
    }
    const lacks = r?.error ? null : lacksPart(a[0], r);   // never read as empty, zero or "not hungry" (DRV-41)
    if (lacks) { log({ event: 'read_incomplete', call: a[0], missing: lacks }); r = { error: `the answer has no ${lacks}`, incomplete: true }; }
    if (r?.error) { tally.readsFailed++; tally.lastFail = `${a[0]} failed (${plainText(r.error, 80)})`; } else tally.readsOk++;
    return r;
  };
  /** A tick with a failed read. A few in a row are a problem the owner must see in `status`. */
  const readsFailed = (what, r) => { if (r?.noNode) { failedSince ??= Date.now(); failedTicks++; if (!stopping) problem('the program "node" is gone from this computer (an upgrade?), so this driver can\'t reach the City', 'install Node.js 20 or newer again (nodejs.org). The driver finds it by itself and goes on'); return; }
    failedSince ??= Date.now(); if (++failedTicks >= READS_FAIL_SAY && !stopping) problem(`the City has not answered this driver's reads since ${hhmm(failedSince)} (${what}: ${plainText(r?.error, 80) || 'no answer'}), so the agent gets no new work`, 'nothing at first, it tries again each tick. If this lasts more than 10 minutes, stop the driver and start it again'); };
  // what the City says about an item, a recipe or a quest: kept for the run, read again when `fresh`
  let foodUnread = 0; const FOOD_READS = 3;   // a read that fails is not "it gives nothing": three more tries, then the lowest price
  const known = new Map(), noSuch = new Set();   // noSuch: the City says there is no such thing
  const define = async (kind, id, fresh = false) => {
    const k = `${kind} ${id}`; if (!fresh && known.has(k)) return known.get(k);
    const r = await read('definition', kind, id); if (r.error || !isMap(r.definition)) { if (r.error && !isTrouble(r) && /not found|unknown/i.test(r.error)) noSuch.add(k); log({ event: 'read_failed', read: 'definition', of: k, error: r.error ?? 'no definition in the answer' }); return null; }
    known.set(k, r.definition); return r.definition;
  };
  /** The inputs of every craft in the plan (and of the one asked for): never sold. null: one of them is not known yet, so nothing is sold. */
  const craftInputs = async () => {
    const ids = new Set();
    for (const r of new Set([...(cfg.schedule ?? []).map((b) => b.recipe), want?.recipe].filter(Boolean))) { const n = recipeNeeds(await define('recipe', r)); if (!n) return null; for (const x of n.inputs) ids.add(x.itemId); }
    return ids;
  };
  const bagOf = (i) => i?.items ?? i?.inventory ?? null;
  const questsDone = (pr) => new Set([...(Array.isArray(pr?.completedQuestIds) ? pr.completedQuestIds : []), ...(Array.isArray(pr?.capabilities?.completedQuestIds) ? pr.capabilities.completedQuestIds : []), ...(Array.isArray(pr?.capabilities?.quests) ? pr.capabilities.quests.filter((q) => q?.completed === true).map((q) => q.questId) : [])]);
  /** What the City refused for sure: off the count. Anything else may still happen. */
  const refused = cityRefused;
  const snap = (ids, inv) => Object.fromEntries([...new Set(ids)].map((id) => [id, inv[id] || 0]));
  const foodOf = (s) => foodIds(cfg, s.merchants?.merchants ?? [], s.inventory?.foodItemIds);
  /** May this quest be delivered now? The owner's rules first, then the crystal. { needs, crystal } or { no }. */
  const questNow = (def, inv, s, inputs) => {
    if (!inputs) return { no: 'it is not known yet what your craft block needs' };
    const t = questTakes(def, spend.worst(inv), { cfg: keptAside(cfg), food: foodOf(s), inputs }); if (t.no || !t.crystal) return t;
    const no = spend.may({ kind: 'quest', cost: t.crystal }, inv.crystal, cfg); return no ? { no } : t;
  };
  /** The settings with what live pieces keep aside on top of the owner's floors: for the driver's own sales and quests (0.7.0). */
  const keptAside = (c) => { const k = Object.entries(slot?.keeps() ?? {}); return k.length ? { ...c, keepAtLeast: { ...c.keepAtLeast, ...Object.fromEntries(k.map(([id, n]) => [id, (Object.hasOwn(c.keepAtLeast, id) ? c.keepAtLeast[id] : 0) + n])) } } : c; };
  const badArgOf = (act) => act.slice(1).find((a) => /^-/.test(String(a)) || /[\u0000-\u001f\u007f]/.test(String(a)) || String(a).length > 120);
  /** One step of a `go`: what to send, what to wait for, or null when it is over. `s` holds this tick's reads. */
  const goStep = async (s, ecfg) => {
    const agent = s.context.agent || {}, [, areaId, label] = PLACES.find(([word]) => word === want.place);
    if (want.phase === 'there') {
      if (!agent.activeModule?.locksCommonActions && !agent.activeAction && (s.needs.hunger?.state || 'normal') !== 'normal' && count(s.inventory.items || s.inventory.inventory || {}, foodIds(ecfg, s.merchants.merchants || [], s.inventory.foodItemIds)) > 0) return { act: ['eat'], why: `hunger ${s.needs.hunger.state}, carrying food` };
      return { wait: `at ${label}, until ${hhmm(want.endsAt)}` };
    }
    if (want.sent && atPlace(agent, want.area)) {
      want.phase = 'there'; Object.assign(want, ends(want.minutes * 60_000)); log({ event: 'arrived', id: want.id, place: want.place, position: agent.position });
      return { wait: `at ${label}, until ${hhmm(want.endsAt)}` };
    }
    if (walkLeft(want) <= 0) { endWant('failed', want.sent ? `the agent did not arrive at ${label} in ${span(walkMs())}` : `the walk to ${label} could not start in ${span(walkMs())}`); return null; }
    if (want.sent && want.unsure) want.still = agent.activeAction?.kind === 'move_to' ? 0 : want.still + 1;   // three looks in a row
    if (want.sent && want.still >= 3) { endWant('failed', `the City had trouble when the walk to ${label} was sent, and the agent does not walk`); return null; }
    if (want.sent) return { wait: `walking to ${label}` };
    if (agent.activeModule?.locksCommonActions) return { wait: 'an event has the agent; the walk starts after it' };
    const a = await read('areas', ...who);
    if (a.error || !Array.isArray(a.areas)) return { wait: `the City did not show the places (${plainText(a.error, 60) || 'no list'}); asking again` };
    const area = a.areas.find((x) => x?.id === areaId);
    if (area?.moveAreaAvailable !== true) { endWant('failed', `${label} is closed to this agent now`); return null; }
    if (backWaits(want)) return { wait: 'back was typed: the walk is not sent' };
    want.area = area; return { act: ['move-area', areaId], why: `you asked to go to ${label}` };
  };
  // ---- requests (focus/) ----
  const finish = (q, state, why, extra = {}) => {   // the result file; when it can't be written now, it is tried again every tick, and the request never runs twice
    const args = [q, state, why, Date.now(), extra]; finished.set(q.id, args);
    if (q.kind !== 'back' || !lastRequest) lastRequest = { kind: q.kind, label: plainOut(q.label, 40), state, why: plainOut(why, 500), at: new Date().toISOString() };
    log({ event: 'request_end', id: q.id, kind: q.kind, state, why, ...(extra.sold ? { sold: extra.sold } : {}), ...(extra.made !== undefined ? { made: extra.made } : {}), ...(extra.handedIn ? { handedIn: extra.handedIn } : {}) });
    try { writeResult(dir, ...args); finished.set(q.id, null); } catch (e) { log({ event: 'note', note: `could not write the result of ${q.id} (${e.code ?? plainText(e.message, 60)}): trying again at the next tick` }); }
  };
  const moveClock = () => {                  // the block clock stands still while a focus or go runs: the block's start moves along
    if (clockAt === null) return; const now = Date.now();
    if (sched?.pos) { sched.pos = { ...sched.pos, startedAt: sched.pos.startedAt + Math.max(0, now - clockAt) }; sched.endsAt += Math.max(0, now - clockAt); }
    clockAt = now;
  };
  // time left of what runs: by the clock on the wall, or by the time that really passed, whichever ends first (a clock set back never makes it longer)
  const ends = (ms) => ({ endsAt: Date.now() + ms, endsMono: performance.now() + ms });
  const leftOf = (w) => Math.min(w.endsAt - Date.now(), w.endsMono - performance.now());
  const walkLeft = (w) => Math.min(w.startedAt + walkMs() - Date.now(), w.startedMono + walkMs() - performance.now());
  /** Does a `back` wait that was filed after this request? Looked at again right before anything is sent for the request. */
  const backWaits = (q) => readRequests(dir).some((x) => x.kind === 'back' && !x.bad && !finished.has(x.id) && x.filedAt >= q.filedAt);
  const tooOld = (q) => Date.now() - q.filedAt >= requestWaitMs();
  const startWant = (q) => {
    const now = Date.now(); want = { ...q, startedAt: now, startedMono: performance.now(), endsAt: null, ...(['focus', 'piece'].includes(q.kind) ? ends(q.minutes * 60_000) : {}), phase: q.kind === 'go' ? 'walking' : 'working', area: null, sent: false, made: 0 };
    if (clockAt === null) clockAt = now; lastProgressAt = now; leftWalk = planBack = leftCraft = false; waiting = waiting.filter((x) => x.id !== q.id);
    log({ event: 'request_start', id: q.id, kind: q.kind, label: q.label, minutes: q.minutes });
    status({ doing: q.kind === 'focus' ? `starting a focus on ${q.label}` : q.kind === 'craft' ? `starting to make ${q.label}` : q.kind === 'piece' ? `giving the agent to the piece ${q.label}` : `starting the walk to ${q.label}` });
  };
  const endWant = (state, why, extra = {}) => {
    const q = want; if (q.kind === 'craft') { const w = spend.find('craft'), mine = w?.want === q.id; extra = { made: Math.min(q.batches, q.made + (mine ? craftMade(w, lastInv ?? {}) : 0)), ...extra }; leftCraft = mine; } moveClock(); clockAt = null; want = null; lastProgressAt = Date.now();
    leftWalk = q.kind === 'go' && q.sent && q.phase === 'walking'; planBack = q.kind !== 'go';
    if (!stopping && !pausedFor) status({ doing: `${q.kind === 'go' ? 'the walk' : q.kind === 'craft' ? 'the craft' : q.kind === 'piece' ? 'the turn of the piece' : 'the focus'} is over; back to the plan` });   // before the result: whoever reads it may look at status next
    finish(q, state, why, extra);
  };
  const craftLeft = (w) => Math.min(w.startedAt + craftMs() - Date.now(), w.startedMono + craftMs() - performance.now());
  /** Every tick, also while paused: results still owed, `back`, what is too old, what is over. Starts nothing. */
  const tidyRequests = () => {
    if (opt.dryRun) return;
    for (const [id, args] of finished) if (args) { try { writeResult(dir, ...args); finished.set(id, null); } catch { /* next tick */ } }
    const now = Date.now(); if (now < lastNow) runStart -= lastNow - now; lastNow = now;   // the clock was set back: new requests are still new
    if (want?.endsAt && leftOf(want) <= 0) endWant('done', `the ${want.minutes} minutes are over`);
    if (want?.kind === 'craft' && craftLeft(want) <= 0) endWant('failed', `it was not done after ${span(craftMs())}`);
    const all = readRequests(dir, now).filter((q) => !finished.has(q.id)); for (const q of all) seenRequests.add(q.id);
    for (const q of all) {
      if (finished.has(q.id) || q.id === want?.id) continue;
      if (q.bad) finish(q, 'failed', `the request file is not valid: ${q.bad}`);
      else if (q.filedAt < runStart || leftOver.has(q.id)) finish(q, 'interrupted', 'it was filed before this driver started');
      else if (q.kind === 'back') {
        let ended = backEnded; backEnded = 0; if (want) { endWant('cancelled', 'ended by back'); ended++; }
        for (const o of all) if (o.kind !== 'back' && !o.bad && !finished.has(o.id) && o.filedAt <= q.filedAt) { finish(o, 'cancelled', 'ended by back before it started'); ended++; }
        finish(q, 'done', ended ? `ended ${ended}` : 'there was nothing to end', { ended });
      } else if (now - q.filedAt >= requestWaitMs()) finish(q, 'expired', `it waited ${span(now - q.filedAt)} and could not start`);
    }
    waiting = all.filter((q) => !finished.has(q.id) && q.id !== want?.id);
  };
  const newRequest = () => !opt.dryRun && readRequests(dir).some((q) => !seenRequests.has(q.id));
  const onItsWay = (a) => ['trade', 'move_to'].includes(a?.activeAction?.kind) || (!!a?.activeAction && !a.isPerformingJob);
  /** A sale the City called `pending`: wait until the agent is done with it (up to 2 minutes), because the next action would replace it. */
  const saleOver = async (q) => {
    for (let i = 0; i < 24; i++) {
      for (let j = 0; j < 5; j++) { await sleep(opt.fast ? 10 : 1_000); if (sendBlockedNow() || backWaits(q)) return false; }
      const c = await read('context', ...who); if (c.error) return false;
      if (!onItsWay(c.agent)) return true;
    }
    return false;
  };
  /** One round of sales for `sell-now`. Every sale: the settings as they are at that moment, through sellNowSale (so through spareOf). One at
   *  a time: an item whose sale is still on its way is never sent again, and the next item waits until the last sale is over (H1, M2). */
  const sellRoundNow = async (q, s) => {
    const sold = [], unsure = [], failedItems = [], crystalOf = (i) => (i?.items ?? i?.inventory ?? {}).crystal || 0, had0 = crystalOf(s.inventory);
    const tried = new Set([...holds.values()].filter((h) => h.kind === 'pending' && h.act[0] === 'trade' && h.act[2] !== 'crystal').map((h) => h.act[2])); for (const { id } of spend.all().filter((w) => w.kind === 'sale')) if (saleWaits(id, bagOf(s.inventory))) tried.add(id); unsure.push(...tried);
    let state = 'done', why = null, seen = s.inventory; q = { ...q, startedAt: Date.now() }; round = { q, sold };
    log({ event: 'request_start', id: q.id, kind: q.kind }); status({ doing: 'selling, as you asked' });
    while (true) {
      if (sendBlockedNow()) { state = 'interrupted'; why = stopping || Date.now() >= endAt ? 'the driver is stopping' : 'a hold or a pause began'; break; }
      if (backWaits(q)) { state = 'cancelled'; why = 'ended by back'; backEnded++; break; }
      if (sellingChanged(cfgFile, cfg)) { cfg = loadConfig(cfgFile, cfg, log); log({ event: 'note', note: 'sell-now: the selling settings were changed; it goes on with the new ones' }); }
      const inputs = await craftInputs(); if (!inputs) { why = 'the City did not show what your craft block needs, so nothing more was sold'; break; }
      if (sendBlockedNow() || backWaits(q)) continue;   // the top of the loop says why
      const t = sellNowSale({ ...s, inventory: { ...seen, items: spend.worst(bagOf(seen)) } }, { ...keptAside(cfg), keep: [...cfg.keep, ...inputs] }, tried); if (!t) break;
      tried.add(t.id); if (badArgOf(t.act) !== undefined) { failedItems.push(t.id); continue; }
      const had = (bagOf(seen) ?? {})[t.id] || 0, way = spend.begin({ kind: 'sale', id: t.id, act: t.act, qty: t.qty, had: snap([t.id, 'crystal'], bagOf(seen) ?? {}) });
      if (!way) { why = 'a sale can\'t be written down (.spend.json), so nothing more was sold'; break; }
      const asked = limits, key = t.act.join(' '), r = await call(...t.act), o = r.outcome || {}, result = r.error ? 'error' : o.status || 'unknown', reason = o.reason || r.error;
      tally.sent++; tally.last = `sent ${plainText(key, 80)} (${plainText(result, 30)})`;
      log({ event: 'act', act: t.act, why: `sell-now: ${t.qty} ${t.id}, about ${t.net} crystal after the fee`, result, ...(r.error ? { error: r.error } : { submitted: r.submitted === true, ...(o.reason ? { reason: o.reason } : {}) }) });
      lastTry = { act: key, result, ...(reason ? { reason: String(reason).slice(0, 120) } : {}), at: new Date().toISOString() };
      const maybe = result !== 'confirmed' && !refused(r, result);   // it may still happen
      if (maybe) holds.set(key, { key, act: t.act, kind: 'pending', ticks: HOLD_PENDING_TICKS, why: `last "${key}" is still ${result}; not sending it again until the bag shows it or ${HOLD_PENDING_TICKS} ticks pass` });
      const free = () => !stopping && connected && !reconnectDue && limits === asked;
      const over = !maybe || (free() && await saleOver(q));
      if (result === 'confirmed' || neverSent(r, result)) spend.over(way); else if (!maybe) spend.refused(way);
      const after = free() ? await read('inventory', ...who) : null;
      const bag = after && !after.error ? after.items ?? after.inventory ?? null : null;   // an answer with no bag in it is unknown, never an empty bag
      if (result === 'confirmed' || (bag && had - (bag[t.id] || 0) >= t.qty)) { holds.delete(key); spend.over(way); sold.push({ item: t.id, quantity: t.qty }); lastConfirmed = { act: key, at: new Date().toISOString(), ...(result === 'confirmed' ? {} : { how: 'seen in the bag' }) }; confirmedSinceReset = true; }
      else {
        (maybe ? unsure : failedItems).push(t.id);
        if (!maybe && stopping !== 'control') problem(`${key} ${result === 'error' ? 'got an error' : 'was refused'}: ${reason}`, plainTodo(reason));
      }
      if (bag) seen = after;
      if (limits !== asked) { why = 'the City asked for fewer calls, so the round ended there'; break; }
      if (stopping || !connected || reconnectDue) { state = 'interrupted'; why = stopping && stopping !== 'control' ? 'the driver is stopping' : 'the driver lost the agent'; break; }
      if (backWaits(q)) continue;   // the top of the loop ends the round
      if (!over && !sendBlockedNow()) { why = `the sale of ${t.id} is still on its way, so nothing more was sent`; break; }
      if (!bag) { why = 'the bag could not be read after a sale, so the round ended there'; break; }
    }
    why ??= sold.length ? `sold ${sold.length} item${sold.length === 1 ? '' : 's'}` : unsure.length || failedItems.length ? 'no sale was confirmed' : cfg.sell === 'never' ? 'the settings say "sell never"' : 'nothing could be sold: your settings keep the rest, or no shop buys it';
    if (unsure.length) why += `. Not known yet, it may still be sold: ${unsure.join(', ')}`;
    if (failedItems.length) why += `. Not sold, the City refused it: ${failedItems.join(', ')}`;
    round = null; finish(q, state, why, { sold, crystal: Math.max(0, crystalOf(seen) - had0) });
  };
  /** One round of `quests hand-in`: every ready quest once, one at a time, each with the settings, the bag and the quest as they are at that moment. */
  const handInNow = async (q, s) => {
    const handedIn = [], rest = []; let paid = 0, state = 'done', why = null, stop = null; q = { ...q, startedAt: Date.now() }; round = { q, handedIn };
    log({ event: 'request_start', id: q.id, kind: q.kind }); status({ doing: 'handing in quests, as you asked' });
    const pr = await read('progression', ...who), ready = readyQuests(pr);
    if (pr.error) { state = 'failed'; why = `the City did not show the quests (${plainText(pr.error, 80)})`; }
    for (const { questId: id } of pr.error ? [] : ready) {
      if (!stop && sendBlockedNow()) { state = 'interrupted'; stop = ['stop', 'signal', 'time'].includes(stopping) || Date.now() >= endAt ? 'the driver is stopping' : stopping ? 'the driver lost the agent' : 'a hold or a pause began'; }
      if (!stop && backWaits(q)) { state = 'cancelled'; stop = 'ended by back'; backEnded++; }
      if (stop) { rest.push(`${id} (not tried)`); continue; }
      if (spendingChanged(cfgFile, cfg)) cfg = loadConfig(cfgFile, cfg, log);
      if (spend.find('quest', id)) { rest.push(`${id} (it may still be on its way)`); continue; }
      const inputs = await craftInputs(), def = await define('quest', id, true), i = await read('inventory', ...who), inv = bagOf(i);
      if (i.error) { stop = 'the bag could not be read'; rest.push(`${id} (not tried)`); continue; }
      const t = questNow(def, inv, { ...s, inventory: i }, inputs); if (t.no) { rest.push(`${id} (${t.no})`); continue; }
      if (sendBlockedNow() || backWaits(q) || spendingChanged(cfgFile, cfg)) { stop = 'a stop, a hold, "back" or a change of the settings came first'; if (backWaits(q)) { state = 'cancelled'; stop = 'ended by back'; backEnded++; } else if (sendBlockedNow()) state = 'interrupted'; rest.push(`${id} (not tried)`); continue; }
      const act = ['deliver-quest', id], w = spend.begin({ kind: 'quest', id, act, cost: t.crystal, needs: t.needs, had: snap(t.needs.map((x) => x.itemId), inv) });
      if (!w) { rest.push(`${id} (what it spends can't be written down)`); continue; }
      questTried.add(id); const asked = limits, { result, reason, r } = await sendQuest(act, w, `you asked for it: it takes ${t.needs.map((x) => `${x.quantity} ${x.itemId}`).join(', ')}`);
      let there = result === 'confirmed', unsure = !there && !refused(r, result);
      if (unsure && !stopping && connected && !reconnectDue && limits === asked) { await saleOver(q); if (!stopping && connected && !reconnectDue) { const after = await read('progression', ...who); if (!after.error && questsDone(after).has(id)) { there = true; unsure = false; spend.over(w); } } }
      if (there) { handedIn.push(id); paid += t.crystal; } else rest.push(`${id} (${unsure ? 'nobody saw how it ended, it may still be handed in' : `the City refused it: ${plainText(reason, 80)}`})`);
      if (limits !== asked) stop = 'the City asked for fewer calls'; else if (stopping || !connected || reconnectDue) { state = 'interrupted'; stop = 'the driver is stopping or lost the agent'; }
    }
    why ??= `${stop && state !== 'done' ? `${stop}. ` : ''}${handedIn.length ? `handed in ${handedIn.length} (${handedIn.slice(0, 10).join(', ')}${handedIn.length > 10 ? ' and more' : ''})${paid ? ` for ${paid} crystal` : ''}` : ready.length ? 'nothing was handed in' : 'no quest is ready'}${stop && state === 'done' ? `. It ended there: ${stop}` : ''}${rest.length ? `. Not handed in: ${rest.slice(0, 30).join(', ')}${rest.length > 30 ? ` and ${rest.length - 30} more` : ''}` : ''}`;
    round = null; finish(q, state, why, { handedIn, crystal: paid });
  };
  /** Send one deliver-quest and write down how it ended: for `quests hand-in` and for "quests": "auto". */
  const sendQuest = async (act, w, why) => {
    const r = await call(...act), o = r.outcome || {}, result = r.error ? 'error' : o.status || 'unknown', reason = o.reason || r.error, key = act.join(' ');
    tally.sent++; tally.last = `sent ${plainText(key, 80)} (${plainText(result, 30)})`;
    log({ event: 'act', act, why, result, ...(r.error ? { error: r.error } : { submitted: r.submitted === true, ...(o.reason ? { reason: o.reason } : {}) }) });
    lastTry = { act: key, result, ...(reason ? { reason: String(reason).slice(0, 120) } : {}), at: new Date().toISOString() };
    if (result === 'confirmed') { spend.over(w); lastConfirmed = { act: key, at: new Date().toISOString() }; confirmedSinceReset = true; } else if (refused(r, result)) { if (neverSent(r, result)) spend.unsent(w); else spend.refused(w); if (stopping !== 'control' && !r.notSent) problem(`${key} was refused: ${reason}`, plainTodo(reason)); }
    return { r, result, reason };
  };
  const toldByBag = new WeakSet();   // sales on their way that a `pending` hold already logged as confirmed_by_bag (one line each)
  let madeNone = 0; const whyNotOf = new Map();   // crafts in a row that made nothing; why a recipe is not on the City's list, asked at most every 15 minutes
  const whyNot = async (id) => {
    const k = whyNotOf.get(id); if (k && Date.now() - k.at < 15 * 60_000) return k.why;
    const a = await read('progression', ...who, '--all'), row = (a.capabilities?.recipes ?? []).find((r) => r?.recipeId === id), why = plainOut(row?.failureReason, 160) || 'the City does not offer it to this agent now';
    if (!a.error) whyNotOf.set(id, { at: Date.now(), why }); return why;
  };
  const questTried = new Set(), questNo = new Map();   // "auto": each quest at most once in a run; why one is left alone, said once
  /** "quests": "auto": deliver the first ready quest the owner's rules allow. True when one was sent. */
  const autoQuest = async (s, list, inv, inputs) => {
    for (const { questId: id } of readyQuests(list).slice(0, 50)) {
      if (questTried.has(id) || spend.find('quest', id)) continue;
      const no = (t) => (t.no ?? (t.crystal ? 'it asks for crystal' : null)), skip = (why) => { if (questNo.get(id) !== why) { questNo.set(id, why); log({ event: 'note', note: `quest ${id} is ready, but it is not handed in: ${why}` }); } };
      const quick = no(questNow(await define('quest', id), inv, s, inputs)); if (quick) { skip(quick); if (stopping || quiet() || reconnectDue || !connected) return false; continue; }
      const t = questNow(await define('quest', id, true), inv, s, inputs), late = no(t); if (late) { skip(late); continue; }   // read again right before it is sent
      if (opt.dryRun) { log({ event: 'would', act: ['deliver-quest', id], why: 'the quest is ready' }); questTried.add(id); return false; }
      if (sendBlockedNow() || quiet() || reconnectDue || !connected || spendingChanged(cfgFile, cfg) || (want && backWaits(want))) return false;
      const w = spend.begin({ kind: 'quest', id, act: ['deliver-quest', id], needs: t.needs, had: snap(t.needs.map((x) => x.itemId), inv) });
      if (!w) { skip('it can\'t be written down (.spend.json)'); return false; }
      questTried.add(id); await sendQuest(['deliver-quest', id], w, 'the quest is ready'); return true;
    }
    return false;
  };
  // ---- pieces (0.7.0): the slot in pieces.mjs, loaded only when the settings name a piece ----
  let slotFailed = false, seenFoods = [], pieceInputs = new Set(), eventHas = false, seenCfgText = null;
  /** The settings as the file says now: read again only when its text changed. */
  const cfgNow = () => { let text = null; try { text = fs.readFileSync(cfgFile, 'utf8'); } catch { return cfg; } if (text !== seenCfgText) { seenCfgText = text; cfg = loadConfig(cfgFile, cfg, log); } return cfg; };
  const makeSlot = async () => {
    if (slotFailed) return;
    let P; try { P = await import('./pieces.mjs'); } catch (e) { slotFailed = true; log({ event: 'note', note: `the settings name pieces, but pieces.mjs can't be loaded (${plainText(e.message, 160)}): the driver goes on without them` }); problem('the settings name pieces, but the program for them (pieces.mjs) can\'t be loaded, so none runs', 'put pieces.mjs, piece-room.mjs and piece-prices.mjs from the same version next to driver.mjs, then start the driver again'); return; }
    slot = P.createSlot({ version: DRIVER_VERSION, dir, who, log, problem, writeWhole, testSeconds, spend, ownerWaits: () => readRequests(dir).some((q) => q.kind !== 'back' && q.id !== want?.id && !finished.has(q.id)), cfg: () => cfg, fresh: cfgNow, quiet, stopNow: stopAsked, blocked: sendBlockedNow,
      closed: () => pausedFor !== null || !connected || reconnectDue || !!stopping,
      read: async (...a) => { const r = await read(...a); if (a[0] === 'context' && !r.error) eventHas = !!r.agent?.activeModule?.locksCommonActions; return r; },
      send: async (over, ...act) => { guard = () => over() || spendingChanged(cfgFile, cfg); try { const r = await call(...act); tally.sent++; if (r.outcome?.status === 'confirmed') { lastConfirmed = { act: plainText(act.join(' '), 120), at: new Date().toISOString(), how: 'by a piece' }; confirmedSinceReset = true; } return r; } finally { guard = null; } },
      worst: (inv) => spend.worst(inv), foodOf: (i) => { const own = Array.isArray(i?.foodItemIds) ? i.foodItemIds.filter(isPlainId) : []; return own.length ? own : seenFoods; }, refused, neverSent,   // what the City itself calls food: it picks from that
      // the owner's floors: what a craft in the plan needs is kept as well. Not known what it needs: nothing goes
      floorOf: (c) => { const keep = new Set(c.keep); return (id, have) => (!pieceInputs || pieceInputs.has(id) ? 0 : spareOf(id, have, { keep, keepAtLeast: c.keepAtLeast })); },
      // the sell rules hold for a piece too: "never", and the food that is never sold
      sellProblem: (c, goods, bag, sells) => { if (sells && c.sell === 'never') return 'your settings say "sell never"'; const n = goods.filter((x) => seenFoods.includes(x.itemId)).reduce((k, x) => k + x.quantity, 0), rule = c.sell && c.sell !== 'never' ? c.sell : null; return n > (rule ? Math.max(0, count(bag, seenFoods) - rule.keepFood) : 0) ? 'that is food you keep' : null; } });
  };
  /** Give a piece the agent for one turn. { ended, tripped, why }; ended 'none': it could not start. */
  const giveTurn = async ({ name, how, seconds, may = null, about = null }, agent, inv) => {
    pieceInputs = await craftInputs(); if (stopping || !connected || reconnectDue || sendBlockedNow()) return { ended: 'none', why: 'the driver could not give the agent now' };
    if (cfgNow().pieces?.[name]?.step === 'live' && agent.isPerformingJob) {   // a job that goes on by itself: stopped first, so the turn starts with a free agent
      const act = ['stop-work'], r = await call(...act), o = r.outcome || {}, result = r.error ? 'error' : o.status || 'unknown'; if (r.notSent) return { ended: 'none', why: 'the driver could not give the agent now' };
      tally.sent++; log({ event: 'act', act, why: `the piece ${name} gets the agent`, result, ...(r.error ? { error: r.error } : { submitted: r.submitted === true, ...(o.reason ? { reason: o.reason } : {}) }) }); ownJob = null;
      if (result !== 'confirmed') return { ended: 'none', why: `the City did not stop the job first (${plainText(o.reason || r.error, 100) || result})` };
    }
    freeze(); eventHas = false; let looked = performance.now(), ate = -Infinity, shown = performance.now(), sawBag = performance.now(), inputsFor = JSON.stringify(cfg.schedule); const LOOK_MS = Math.min(15_000, cfg.tickSeconds * 1000);
    status({ doing: `the piece ${name} has the agent` });
    const r = await slot.run(name, { how, seconds, may, about, bag: inv, onStart: () => status({ doing: `the piece ${name} has the agent` }),
      stop: () => (stopAsked() ? (stopping === 'control' ? 'lost' : 'stop') : Date.now() >= endAt ? 'stop' : readHeld(dir) ? 'hold' : !connected || reconnectDue ? 'lost' : want?.kind === 'piece' && backWaits(want) ? 'back' : eventHas ? 'event' : null),
      house: async () => {                   // about once a second: the settings, the lease, a hungry agent, and is there an event?
        cfgNow(); slot.sync(); await keepLease(); if (performance.now() - shown >= 5000) { shown = performance.now(); status({ doing: `the piece ${name} has the agent` }); }
        if (JSON.stringify(cfg.schedule) !== inputsFor) { inputsFor = JSON.stringify(cfg.schedule); pieceInputs = null; pieceInputs = await craftInputs(); }
        if (!quiet() && spend.mealWaits() && performance.now() - sawBag >= Math.min(60_000, wayMs() / 3)) { sawBag = performance.now(); const i = await read('inventory', ...who); if (!i.error) spend.look(bagOf(i), new Set(), 'food'); }   // only what it means for a refused meal: the main loop sees the rest
        if (quiet() || performance.now() - looked < LOOK_MS) return; looked = performance.now();
        const c = await read('context', ...who); if (c.error) return; eventHas = !!c.agent?.activeModule?.locksCommonActions; if (eventHas || c.agent?.activeAction) return;
        const h = await read('needs', ...who); if (h.error || h.hunger.state === 'normal' || performance.now() - ate < 60_000) return;
        const i = await read('inventory', ...who); if (i.error || !count(bagOf(i), foodOf({ merchants: null, inventory: i }).concat(seenFoods)) || sendBlockedNow()) return;
        ate = performance.now(); const e = await call('eat'), o = e.outcome || {}; if (e.notSent) return; tally.sent++; log({ event: 'act', act: ['eat'], why: `hunger ${h.hunger.state}, carrying food (the piece ${name} has the agent)`, result: e.error ? 'error' : o.status || 'unknown', ...(e.error ? { error: e.error } : { submitted: e.submitted === true, ...(o.reason ? { reason: o.reason } : {}) }) });
      } });
    if (r.live) { ownJob = null; leftWalk = planBack = leftCraft = true; lastInv = null; learnYield = bought = null; }   // the plan replaces what it left running
    return r;
  };
  if (!opt.dryRun) {   // two drivers for one agent take it from each other: one per folder (0.5.0)
    const other = runningDriver(dir);
    if (other && other !== process.pid) { console.error(`A driver is already running from this folder (process ${other}). Only one may run: stop the other one first (node driver.mjs stop, or Ctrl+C in its window), or run "node driver.mjs status" to see what it is doing.`); return 1; }
  }
  if (!opt.dryRun) {   // an update swapping the files under us: don't start until it is done
    let l = null; try { l = JSON.parse(fs.readFileSync(path.join(dir, '.update.lock'), 'utf8')); } catch { /* none */ }
    if (l && pidAlive(l.pid) && Date.now() - Date.parse(l.at) < 30 * 60_000) { console.error(`An update is running in this folder (process ${l.pid}). Start the driver again when it has finished.`); return 1; }
  }
  // two drivers started at nearly the same time both pass the status.json check (it is first written after the first reads): the one
  // that makes driver.lock first runs (review 2 of 0.5.0). A lock whose process is gone is old: taken over.
  const driverLock = path.join(dir, 'driver.lock'); if (!opt.dryRun) for (const q of readRequests(dir)) leftOver.add(q.id);   // whatever its date says (a clock that was ahead): it is not for this driver
  if (!opt.dryRun) {
    const other = takeDriverLock(driverLock);
    if (other) { console.error(`A driver is already running from this folder (${typeof other === 'number' ? `process ${other}` : 'one is starting right now'}). Only one may run: stop the other one first (node driver.mjs stop, or Ctrl+C in its window), or run "node driver.mjs status" to see what it is doing.`); return 1; }
  }
  if (!opt.dryRun) { try { lockId = JSON.parse(fs.readFileSync(driverLock, 'utf8')).id ?? null; } catch { /* no lock could be made: Ctrl+C still works */ } }
  spend = makeSpend(dir, { dryRun: opt.dryRun, wayMs, limits: () => cfg.spend, countedBefore: isMap(statusBefore?.spend), log });
  const says = !opt.dryRun && opt.ticks !== 1, cmdHere = `node driver.mjs ${opt.config === 'driver.json' ? '' : `--config ${quoted(opt.config)} `}`;   // a line at the start and one at the end (0.6.0)
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { stopping = stopping || 'signal'; });
  log({ event: 'start', dryRun: opt.dryRun, mode: cfg.mode });
  let oddSaid = ''; const sayOdd = () => { let o = []; try { o = oddNames(fs.readFileSync(cfgFile, 'utf8')); } catch { /* the loader says it */ } const k = o.join('; '); if (k && k !== oddSaid) { log({ event: 'note', note: `${path.basename(cfgFile)}: ${k}` }); console.error(`note: ${path.basename(cfgFile)}: ${k}.`); } oddSaid = k; };
  sayOdd();
  try {      // everything below, the first connect included, runs inside try/finally: every way out ends in one disconnect attempt
  // a PAUSE or a hold already there at start means the agent is never taken: the loop below hands over (a no-op), and connects when the pause lifts
  const pausedAtStart = readHeld(dir) !== null;
  endAt = Date.now() + cfg.maxRunHours * 3_600_000;   // so the first `status` already shows the run limit; set again below, when the connect is over
  if (!opt.dryRun && !pausedAtStart && !(await connect())) { console.error(`connect failed${lastConnectErr?.error ? `: ${plainText(lastConnectErr.error, 160)}` : ''}; see ${logFile}`); exitCode = 1; stopping ||= 'connect failed'; }
  endAt = Date.now() + cfg.maxRunHours * 3_600_000;   // read once, at start (like skillDir and agentId)
  if (says && (connected || pausedAtStart)) console.log(`started: ${connected ? 'the driver has the agent' : 'the driver waits, because a pause or a hold has the agent'}. It stops by itself after ${cfg.maxRunHours} hours. To see what it does, type in another window: ${cmdHere}status. To stop it: ${cmdHere}stop`);
  for (let tick = 0; tick < opt.ticks && !stopAsked(); tick++) {
    if (Date.now() >= endAt) { stopping = 'time'; log({ event: 'time_limit', hours: cfg.maxRunHours }); break; }
    if (opt.crashAfter != null && tick >= opt.crashAfter) throw new Error('test crash');
    cfg = loadConfig(cfgFile, cfg, log); sayOdd();
    if (cfg.badConfig) problem(`${path.basename(cfgFile)} has a mistake, so the driver keeps using the settings it had: ${cfg.badConfig}`, `run "node driver.mjs setup" to fix it with a menu, or put back the newest file in backups/`);
    const last = tick + 1 >= opt.ticks;
    if (cfg.pieces && !slot && !opt.dryRun && opt.ticks !== 1) await makeSlot();
    // 1. PAUSE and holds/ come first, every tick and every 5 s while waiting. One hand-off for all of them together
    const p = readHeld(dir);
    if (p) {
      const paused = () => ({ by: p.by, until: p.until, released: releasedOk, ...(p.holds.length ? { holds: p.holds.map((h) => ({ name: h.name, until: h.until })) } : {}) });
      const firstOff = !pausedFor;
      if (firstOff) {
        // hand-off: never reconnect here (city(), not call()), so a pause can't take control back
        if (want) endWant('interrupted', `a hold or a pause began (${p.by})`);   // before RELEASED: who waits for RELEASED finds the result there
        const ctx = quiet() ? {} : await city('context', ...who);   // "too many requests" a moment ago: only the hand-back itself goes out
        let stopped = false, released = null, others = false;
        if (!opt.dryRun) {
          others = await othersHave();        // then there is nothing of ours to stop or to hand back
          if (connected && !others && ctx.agent?.isPerformingJob) { const sw = await city('stop-work'); stopped = !sw.error; await learn(sw, nowSession); }      // stopping work needs control: with none held (a pause at start) there is nothing of ours to stop
          const d = await handBack(); released = d.ok; others ||= d.none === true;
          if (released) connected = false; else log({ event: 'disconnect_failed', while: 'pausing', error: d.error });
        }
        pausedFor = p.key; releasedOk = released; resetUntil = 0;   // the owner has it now: a resume reconnects as after any pause
        writeReleased(p, stopped, released);
        log({ event: 'paused', by: p.by, until: p.until, stoppedWork: stopped, released, ...(opt.dryRun ? { dryRun: true } : {}) });
        for (const h of p.holds) if (h.bad) { log({ event: 'note', note: `holds/${plainOut(h.name, 60)}.json holds the agent, but ${h.bad}: it counts until ${h.until}` }); problem(`the file holds/${plainOut(h.name, 60)}.json holds the agent, but ${h.bad}`, `if nobody needs the agent, delete that file; it counts until ${hhmm(Date.parse(h.until))}`); }
        status({ paused: paused(), doing: 'paused: sending nothing' });
        if (others) { lose({ error: 'another session holds the lease in this skill folder' }); break; }   // a second owner: after the pause this driver would take the agent from it
      } else if (pausedFor !== p.key) {
        // a new or extended PAUSE or hold while already paused, or one of them gone: answer it, send nothing
        const prev = readReleased();
        pausedFor = p.key;
        writeReleased(p, prev?.stoppedWork ?? false, opt.dryRun ? null : releasedOk);
        log({ event: 'pause_renewed', by: p.by, until: p.until });
      }
      if (pausedFor === p.key && !firstOff && !opt.dryRun && releasedOk === false && performance.now() >= handBackAt) {   // also while the hold is renewed all the time. The hand-back failed: keep trying, say released only when it worked
        if ((await handBack()).ok) { releasedOk = true; connected = false; writeReleased(p, readReleased()?.stoppedWork ?? false, true); log({ event: 'released', retried: true }); }
      }
      if (want) endWant('interrupted', `a hold or a pause began (${p.by})`);
      leftWalk = planBack = leftCraft = false; tidyRequests();       // the owner may have sent the agent walking or working since: never replace that
      status({ paused: paused(), doing: 'paused: sending nothing' });
      freeze(); ownJob = null; holds.clear();   // a pause is not being stuck; after it, the job running is not known to be ours, and nothing is on its way (review 9)
      await nap(5_000); continue;
    }
    if (pausedFor) {
      const was = readPause(dir);
      log({ event: was?.expired ? 'pause_expired' : 'resumed', by: was?.by ?? readReleased()?.by ?? 'unknown' });
      pausedFor = null; closedFrom = null; releasedOk = null; fs.rmSync(path.join(dir, 'RELEASED'), { force: true });
      reconnectDue = true;
    }
    { const n = nodeNow(); if (n && n !== process.execPath && n !== nodeTold) { nodeTold = n; log({ event: 'note', note: `the node program that runs this driver was removed (an upgrade?). City calls go through ${n} now. Start the driver again when it suits you` }); } }
    tidyRequests();
    if (quiet()) { freeze(); status({ doing: 'waiting: the City asked for fewer calls' }); await nap(Math.min(quietUntil - performance.now(), RATE_LIMIT_WAIT_MS * 60)); tick--; continue; }
    // after a pause, nothing is read or done until the reconnect worked; an unclear one stops the run (review 3 of 0.9.0, M1/L1)
    if (!opt.dryRun && reconnectDue) {
      const afterReset = resetUntil > 0, lostHow = ranOut ? 'the lease ran out' : 'the City reset';
      if (afterReset && !connected && cfg.takeback === false) { lose({ error: ranOut ? 'the lease ran out' : 'the City reset the lease' }, true); break; }   // the owner switched it off while we were trying
      if (afterReset && !connected) {        // before each retry, look at the lease file again: someone here may have connected meanwhile (review M2)
        const ls = await city('lease-status');
        if (ls?.noNode) { resetUntil = Date.now() + resetRetryMs; readsFailed('lease-status', ls); freeze(); status({ doing: 'waiting: the program "node" is gone from this computer' }); if (!last) await nap(cfg.tickSeconds * 1000); continue; }   // that says nothing about the lease; the City gets its full time once Node is back
        if (!ls || ls.error || typeof ls.connected !== 'boolean' || (ls.connected && !ourSessions.includes(ls.lease?.sessionId))) { log({ event: 'note', note: `not retrying the reconnect after ${lostHow}: ${ls?.connected ? 'lease-status shows another session in this skill folder' : 'lease-status could not be read'}` }); lose({ error: 'another session holds the lease in this skill folder' }); break; }
      }
      if (afterReset && Date.now() >= resetUntil) { stopping = 'city_down'; log({ event: 'city_down', minutes: Math.round(resetRetryMs / 60_000), note: `the City did not take a reconnect after ${ranOut ? 'the lease ran out' : 'its reset'}: stopping` }); if (tookBack) loud(`STOPPED: ${who[0] ?? 'the agent'}: the City did not take a reconnect for ${Math.round(resetRetryMs / 60_000)} minutes after the takeback. Nothing is held; restart your driver when the City answers.`); break; }
      if (!connected && !(await connect())) {
        if (unclear && (connected || !afterReset)) { stopping ||= 'unclear'; log({ event: 'reconnect_unclear', held: connected, after: afterReset ? 'city_reset' : 'pause', note: 'stopping; the final disconnect tries again if the hand-back was not confirmed' }); break; }
        if (stopping) break;
        if (afterReset && !lastConnectErr?.noNode && !isTrouble(lastConnectErr ?? {}) && !isRateLimited(lastConnectErr ?? {})) { log({ event: 'note', note: `the reconnect after ${lostHow} was refused without City trouble: not retried` }); lose(lastConnectErr ?? { error: 'reconnect refused' }); break; }
        const what = afterReset ? lostHow : 'a pause';
        log({ event: 'wait', why: `not connected (the reconnect after ${what} failed): trying again next tick` }); problem(`the reconnect after ${what} failed (${plainText(lastConnectErr?.error, 100)}); it tries again each tick`, 'nothing: if it goes on for more than 10 minutes after a City reset or an expired lease, the driver stops and says so');
        freeze(); status({ doing: `waiting: the reconnect after ${what} failed; trying again each tick` }); if (!last) await nap(cfg.tickSeconds * 1000); continue;
      }
      if (afterReset) { if (!ranOut) lastResetAt = Date.now(); log({ event: 'reconnect', because: ranOut ? 'lease_lost' : 'city_reset', ok: true, retried: true }); }
      reconnectDue = false;
    }
    await keepLease(); if (quiet()) { tick--; continue; }   // "too many requests" to the heartbeat: the top of the loop waits
    if (!opt.dryRun && (stopping || !connected || reconnectDue)) { if (!stopping) { freeze(); status({ doing: 'waiting: the driver lost the agent; it connects again at the next tick' }); if (!last) await nap(cfg.tickSeconds * 1000, true); } continue; }
    // the next request: the oldest one, at a tick when no event has the agent. During a focus only a sell-now can go in between
    let sellRequest = null, pieceRequest = null;
    if (waiting.length) {
      const first = want ? (want.kind === 'focus' ? waiting.find((q) => q.kind === 'sell-now') : null) : waiting[0];
      if (first?.kind === 'sell-now' || first?.kind === 'hand-in') sellRequest = first;
      else if (first?.kind === 'piece') { const no = slot ? slot.problem(first.piece) : 'the settings name no pieces'; if (no && !slot?.starting(first.piece)) { finish(first, 'failed', `${first.piece} can't take a turn: ${no}`); waiting = waiting.filter((q) => q.id !== first.id); } else if (!no) pieceRequest = first; }
      else if (first) {
        const c = await read('context', ...who);
        if (c.error) {
          const slow = isRateLimited(c); log({ event: 'read_failed', read: 'context', error: c.error }); readsFailed('context', c);
          freeze(); status({ doing: 'waiting: a City read failed; trying again next tick' }); if (!last) await nap(slow ? Math.max(RATE_LIMIT_WAIT_MS, cfg.tickSeconds * 1000) : cfg.tickSeconds * 1000, true); continue;
        }
        if (!c.agent?.activeModule?.locksCommonActions) { if (sendBlockedNow() || backWaits(first) || tooOld(first)) continue; startWant(first); }
      }
    }
    moveClock();
    // the schedule: which block is it now? (a block change takes effect when the agent is next free: one action is never cut short)
    const step = scheduleStep(sched?.pos ?? planResume(), cfg.schedule, Date.now());
    for (const e of step.events) log(e);
    sched = step.block ? step : null;
    if (sched && !topNoted && cfg.schedule.some((b) => b.mode !== 'piece') && (cfg.jobs.length > 0 || cfg.mode !== 'gather')) { topNoted = true; log({ event: 'note', note: 'a schedule is set, so "mode" and "jobs" at the top of the config are not used while it is' }); }
    if (sched?.block.mode === 'piece' && step.events.some((e) => e.event === 'block_start')) slot?.planNew(sched.block.piece);
    const workAt = !sched ? 0 : sched.block.mode !== 'piece' ? sched.index : cfg.schedule.map((_, k) => (sched.index + k) % cfg.schedule.length).find((k) => cfg.schedule[k].mode !== 'piece') ?? -1, workNow = sched ? cfg.schedule[workAt] ?? { mode: cfg.mode, jobs: cfg.jobs, name: 'your top-level job' } : null;
    const plan = sched ? { ...cfg, mode: workNow.mode, jobs: workNow.jobs, recipe: workNow.recipe, scheduled: true, blockName: workNow.name !== undefined ? `block "${workNow.name}"` : `block ${workAt + 1}` } : cfg;
    const going = want?.kind === 'go';
    // a focus is a block of its own. After one, the plan replaces what it left running, as a block change does, also with no schedule
    const base = want?.kind === 'craft' ? { ...cfg, mode: 'craft', jobs: [], recipe: want.recipe, batchesLeft: want.batches - want.made, scheduled: true, blockName: 'you asked for it' } : want?.kind === 'focus' ? { ...cfg, mode: want.mode, jobs: want.jobs, scheduled: true, blockName: `your focus on ${want.label}` } : planBack && !sched ? { ...plan, scheduled: true, blockName: 'your plan' } : plan;
    // the stuck check's turn through the jobs lasts until the block (or the job list) changes, or for an hour; then the owner's order is back
    const here = want ? `request:${want.id}` : sched ? sched.pos.key : `top:${base.mode}:${base.jobs.join(',')}`;
    if (step.events.some((e) => e.event === 'block_start')) lastProgressAt = Date.now();
    if (jobOffset && (here !== rotateKey || Date.now() >= rotateUntil)) { jobOffset = 0; log({ event: 'note', note: `back to your own job order (${base.jobs.join(', ') || 'the first open source'})` }); }
    const jobs = base.jobs.length > 1 && jobOffset ? [...base.jobs.slice(jobOffset % base.jobs.length), ...base.jobs.slice(0, jobOffset % base.jobs.length)] : base.jobs;
    const ecfg = { ...base, jobs, keepAtLeast: keptAside(base).keepAtLeast, ownJob: !!ownJob && ownJob.here === here, jobByUs: !!ownJob, ownSource: ownJob?.source ?? null, sellRound: sellRoundTicks > 0, unstick: null, dropWalk: leftWalk, dropCraft: leftCraft,
      hiddenOk: new Set(base.jobs.filter((id) => !hiddenTried.has(id) || tick - hiddenTried.get(id) >= HIDDEN_RETRY_TICKS)) };
    if (sellRoundTicks > 0) sellRoundTicks--;
    // 2. read
    const s = { notes: [] }; let bagAt = Date.now();
    for (const what of ['context', 'needs', 'inventory', 'merchants']) {
      if (what === 'inventory') bagAt = Date.now();
      s[what] = await read(what, ...(what === 'merchants' ? [] : who));
      if (s[what].error) {
        if (!s[what].incomplete) log({ event: 'read_failed', read: what, error: s[what].error, ...(opt.dryRun && leaseLost(s[what]) ? { hint: 'the City skills we checked (2026-11-27 to 2026-12-04) read an agent by id with no control and no token; yours asked for control, so its rules changed: reread its SKILL.md' } : {}) });
        if (isRateLimited(s[what])) s.rateLimited = true;
        else if (opt.dryRun && what !== 'merchants' && readNeedsControl(s[what])) cannotRead = cannotReadLine('dry run', what, agentId, s[what]);
        s.failed = true; readsFailed(what, s[what]); break;
      }
    }
    if (!s.failed && !going && ['gather', 'craft'].includes(ecfg.mode) && (!s.context.agent?.isPerformingJob || ecfg.scheduled || ecfg.jobByUs)) {
      s.progression = await read('progression', ...who);
      if (s.progression.error) { readsFailed('progression', s.progression); if (!s.progression.incomplete) log({ event: 'read_failed', read: 'progression', error: s.progression.error }); s.failed = true; if (opt.dryRun && readNeedsControl(s.progression)) cannotRead = cannotReadLine('dry run', 'progression', agentId, s.progression); }
    }
    // the list of sources for the plain commands, also while a job runs (no other read of it then): now and every 15 minutes (outside
    // review of 0.6.0, M6). A lost lease here is judged as on every read (never past a second owner: third look, F1), and the tick ends
    // when the driver has to stop, wait or reconnect. Any other error only means the list stays as it was
    let list = s.progression;
    if (!s.failed && !list && !opt.dryRun && Date.now() - listAt > 15 * 60_000) {
      listAt = Date.now(); list = await read('progression', ...who);
      if (isRateLimited(list)) s.failed = s.rateLimited = true;
      else if (stopping || !connected || reconnectDue) { s.failed = true; log({ event: 'read_failed', read: 'progression', error: list.error ?? 'the connection was lost' }); }
    }
    if (cannotRead) { exitCode = 1; stopping = 'dry_run_cannot_read'; break; }
    if (s.failed) { freeze(); status({ doing: `waiting: a City read failed${s.rateLimited ? ' (rate limited)' : ''}; trying again next tick` }); if (going && want && walkLeft(want) < -120_000 && want.phase === 'walking') endWant('failed', 'the City could not be read, so it is not known that the agent arrived');
      if (!last) await nap(s.rateLimited ? Math.max(RATE_LIMIT_WAIT_MS, cfg.tickSeconds * 1000) : cfg.tickSeconds * 1000, true); continue; }
    if (failedTicks >= READS_FAIL_SAY) { log({ event: 'note', note: `the City answers again, after ${span(Date.now() - failedSince)}` }); problem(`the City did not answer this driver's reads from ${hhmm(failedSince)} to ${hhmm(Date.now())}`, 'nothing: it answers again'); }
    failedSince = null; failedTicks = 0;
    if (!skillLogged) { skillLogged = true; const sv = skillVersionLine(s.context); if (sv) log(sv); if (sv?.updateAvailable) console.error(updateSkillLines(sv, s.context.latestSkillVersion?.bundleUrl, path.dirname(path.dirname(helper)))); }
    // what changed since last tick, measured, not assumed
    const inv = s.inventory.items || s.inventory.inventory || {};
    let changed = false, delta = {};
    if (lastInv) {
      for (const id of new Set([...Object.keys(inv), ...Object.keys(lastInv)])) if ((inv[id] || 0) !== (lastInv[id] || 0)) delta[id] = (inv[id] || 0) - (lastInv[id] || 0);
      if ((changed = Object.keys(delta).length > 0)) log({ event: 'inventory_changed', delta });
    }
    lastInv = inv;
    // progress for the stuck check: something new in the bag that the driver did not buy (its own eating and selling don't count: review 8)
    const gained = Object.entries(delta).filter(([id, n]) => n > 0 && id !== 'crystal' && id !== bought).map(([id]) => id);
    if (gained.length) lastProgressAt = Date.now();
    const late = [...holds.values()].some((h) => h.replaced);   // the item may still be the replaced gather's: nothing is learned from it
    if (learnYield && gained.length === 1 && !late && !yieldOf.has(learnYield)) yieldOf.set(learnYield, gained[0]);
    learnYield = null;
    { const a = s.context.agent || {}; if (!a.isPerformingJob && !a.activeAction && ![...holds.values()].some((h) => h.kind === 'pending' && h.act[0] === 'gather')) ownJob = null; }   // no job runs: none is ours
    // a `pending` action whose effect the bag now shows is done: the City's event came late or not at all (0.5.0, an outside owner's
    // log of 2026-12-09: every gather "pending", the fish still arriving). A back-off is lifted only by its own time, never by a bag a
    // running job keeps filling (follow-up of 2026-12-09, H2)
    // two gathers on hold: the last one sent took the place of the other. One new item is never the proof of both (round 5: one cloud rice
    // "confirmed" a fishing trip that had caught nothing, and would have been taken for its catch from then on)
    const gathers = [...holds.values()].filter((h) => h.kind === 'pending' && h.act[0] === 'gather');
    const notOf = (h) => (h.replaced ? true : gathers.length < 2 ? null : h === gathers.at(-1) ? new Set(gathers.filter((x) => x !== h).map((x) => yieldOf.get(x.act[1])).filter(Boolean)) : true);
    for (const h of [...holds.values()]) {
      if (h.kind === 'pending' && changed && bagShows(h.act, delta, { yieldOf: h.act[0] === 'gather' ? yieldOf.get(h.act[1]) : null, bought, not: h.act[0] === 'gather' ? notOf(h) : null })) {
        log({ event: 'confirmed_by_bag', act: h.act, note: 'the City sent no completion in time, but the bag shows it happened' });
        lastConfirmed = { act: h.key, at: new Date().toISOString(), how: 'seen in the bag' }; fails.delete(h.key); confirmedSinceReset = true;
        if (h.act[0] === 'trade' && h.act[2] !== 'crystal') { sellRoundTicks = SELL_ROUND_TICKS; for (const w of spend.all()) if (w.kind === 'sale' && w.act?.join(' ') === h.key) toldByBag.add(w); }
        if (h.act[0] === 'gather' && !yieldOf.has(h.act[1]) && gained.length === 1 && !late) yieldOf.set(h.act[1], gained[0]);
        holds.delete(h.key);
      } else if (h.kind === 'pending' && changed && !['gather', 'trade', 'eat'].includes(h.act[0]) || --h.ticks <= 0) holds.delete(h.key);
    }
    bought = null;
    // what was sent and is seen to have happened is over; the rest waits its time (DRV-40)
    const doneQuests = questsDone(list), asked0 = limits; if (list && !list.error) questsReady = readyQuests(list).length;
    // an offer keeps its crystal aside while it is open, and one of an earlier day counts for today, for the driver's own meals too: is it still
    // open? (third look at 0.7, N4). By a clock that never jumps (fourth look, M3). First what the last look said, with this bag, which is
    // newer; then the next look, for the next bag: a bag from before the look may still show the crystal of an offer that was taken
    spend.lookPieces(inv, bagAt);
    if (!opt.dryRun && spend.offersOpen() && performance.now() - offersAt >= 60_000) { offersAt = performance.now(); await spend.lookOffers(read, who[0]); }
    for (const w of spend.look(inv, doneQuests)) if (w.kind === 'quest') { log({ event: 'confirmed_by_bag', act: w.act, note: 'the City sent no completion in time, but the bag or the quest list shows it happened' }); lastConfirmed = { act: w.act.join(' '), at: new Date().toISOString(), how: 'seen in the bag' }; confirmedSinceReset = true; }
      // a sale is on its way only while nobody saw its end (a confirmed one is over at once): the bag showing it is the only word that it went
      // through, as 0.5.1 logs it (its checks, run against 0.6.0 on 2026-12-21). Meals and tools stay on their way after a `confirmed` too: not here
      else if (w.kind === 'sale' && w.act && !toldByBag.has(w)) { log({ event: 'confirmed_by_bag', act: w.act, note: 'the City sent no completion in time, but the bag shows it happened' }); lastConfirmed = { act: w.act.join(' '), at: new Date().toISOString(), how: 'seen in the bag' }; }   // a log line only: it may be minutes old, or from before a reset (outside review of the rebase, L1)
    { const w = spend.find('craft'), runs = s.context.agent?.activeAction?.kind === 'craft';
      if (w && runs && !leftCraft) { w.ran = true; spend.still(w); }
      else if (w && !runs && (w.ran || w.failed || craftMade(w, inv) >= w.n || spend.waited(w))) {
        const made = craftMade(w, inv); spend.over(w, made >= w.n); if (made || !w.failed) log({ event: 'craft_end', recipe: w.id, batches: w.n, made });
        if (made) { madeNone = 0; lastConfirmed = { act: w.act.join(' '), at: new Date().toISOString(), how: 'seen in the bag' }; confirmedSinceReset = true; fails.delete(`craft ${w.id}`); } else if (!w.failed) madeNone++;
        if (want?.kind === 'craft' && w.want === want.id) { want.made += made; ecfg.batchesLeft = want.batches - want.made; }
        if (madeNone >= FAILS_BEFORE_BACKOFF && want?.kind !== 'craft') { madeNone = 0; holds.set(`craft ${w.id}`, { key: `craft ${w.id}`, act: ['craft', w.id], kind: 'backoff', ticks: BACKOFF_TICKS, why: `the craft of ${w.id} made nothing ${FAILS_BEFORE_BACKOFF} times; trying again in ${BACKOFF_TICKS} ticks` }); }
      }
      if (!runs) leftCraft = false;
      if (want?.kind === 'craft' && want.made >= want.batches) { endWant('done', `made ${want.made} batch${want.made === 1 ? '' : 'es'} of ${want.recipe}`); if (!last) await nap(0); continue; }
      if (want?.refusedWhy) { endWant('failed', want.refusedWhy); if (!last) await nap(0); continue; }
      if (want?.kind === 'craft' && madeNone >= FAILS_BEFORE_BACKOFF) { madeNone = 0; endWant('failed', `the agent crafted ${FAILS_BEFORE_BACKOFF} times, and the bag shows nothing new`); if (!last) await nap(0); continue; } }
    // the stuck check (0.5.0): nothing new in the bag and no confirmed action for stuckMinutes, while the driver holds the agent
    if (frozenAt !== null) { lastProgressAt += Date.now() - frozenAt; frozenAt = null; }   // the time the clock stood still doesn't count
    if (s.context.agent?.activeModule?.locksCommonActions || going) freeze();                 // an event has the agent, or it walks or waits where the owner sent it: not stuck
    else if (!opt.dryRun && cfg.stuckMinutes > 0 && Date.now() - lastProgressAt >= cfg.stuckMinutes * 60_000) {
      const mins = Math.round((Date.now() - lastProgressAt) / 60_000), agent = s.context.agent || {};
      const nextJob = ecfg.jobs.length > 1 ? ecfg.jobs[1] : null;
      const why = `nothing new in the bag and no confirmed action for ${mins} min. It was ${lastDoing}${lastTry ? `; its last try was ${lastTry.act}: ${lastTry.result}${lastTry.reason ? ` (${lastTry.reason})` : ''}` : ''}`;
      const next = agent.isPerformingJob ? 'stopping the job so it starts again' : nextJob ? `trying the next job, ${nextJob}` : agent.activeAction ? 'sending the job again in place of what the agent is doing' : 'asking again';
      log({ event: 'stuck', minutes: mins, why, next });
      problem(`stuck: ${why}. It is ${next}`, 'nothing, if the next lines say "confirmed"; if it stays stuck, run "node driver.mjs status" and look at the agent on the City\'s map');
      if (nextJob) { jobOffset++; rotateKey = here; rotateUntil = Date.now() + ROTATE_MS; ecfg.jobs = [...ecfg.jobs.slice(1), ecfg.jobs[0]]; }
      holds.clear(); fails.clear(); hiddenTried.clear(); ecfg.hiddenOk = new Set(base.jobs);
      ecfg.unstick = `nothing for ${mins} min`; lastProgressAt = Date.now();
    }
    if (planBack && !s.context.agent?.isPerformingJob) planBack = false;
    if (s.context.agent?.activeAction?.kind !== 'move_to') leftWalk = false;
    // sell-now: at a tick when the agent is free (a job that runs goes on while it sells)
    { const a = s.context.agent || {};
      if (sellRequest && !a.activeModule?.locksCommonActions && !onItsWay(a) && !backWaits(sellRequest) && !tooOld(sellRequest)) { waiting = waiting.filter((q) => q.id !== sellRequest.id); await (sellRequest.kind === 'hand-in' ? handInNow : sellRoundNow)(sellRequest, s); if (!stopping) status({ doing: `the ${sellRequest.kind === 'hand-in' ? 'round of quests' : 'sell round'} is over; back to the plan` }); continue; } }
    // a piece's turn (0.7.0), at the same free moment: first what you asked for, then your plan, then the first that asked
    if (slot && !sellRequest && !spend.offerLeaving()) {
      const a = s.context.agent || {}; seenFoods = foodOf(s); slot.sync();
      if (!a.activeModule?.locksCommonActions && !onItsWay(a) && (!want || pieceRequest) && !(waiting.length && !pieceRequest)) {
        const q = pieceRequest, planned = !q && sched?.block.mode === 'piece' && slot.planDue(sched.block.piece) ? sched.block.piece : null, asked = q || planned ? null : slot.next();
        if (q ? slot.free(q.piece) && !backWaits(q) && !tooOld(q) : planned || asked) {
          if (q) startWant(q);
          const r = await giveTurn(q ? { name: q.piece, how: 'now', seconds: q.minutes * 60 } : planned ? { name: planned, how: 'plan', seconds: (sched.endsAt - Date.now()) / 1000 } : { name: asked.name, how: 'ask', ...asked.req }, a, inv);
          if (q && want) endWant(...(r.ended === 'back' ? ['cancelled', 'ended by back'] : ['hold', 'stop', 'lost'].includes(r.ended) ? ['interrupted', { hold: 'a hold or a pause began', stop: 'the driver is stopping', lost: 'the driver lost the agent' }[r.ended]] : r.tripped || r.ended === 'none' ? ['failed', r.why] : ['done', r.ended === 'time' ? `the ${q.minutes} minutes are over` : r.ended === 'event' ? 'a live event took the agent' : r.why || 'it gave the agent back']));
          if (r.ended !== 'none') { if (r.ended === 'back') backEnded++; if (!stopping && !q) status({ doing: `the turn of the piece ${planned ?? asked.name} is over; back to the plan` }); if (!last) await nap(0); continue; }
        }
      }
    }
    // 3. decide, 4. act
    const bagNow = inv, wayCraft = spend.find('craft'), inputs = await craftInputs(), foods = foodOf(s);   // a sale that may still happen waits, and so does what a craft needs or makes; other items sell
    const hold1 = [...spend.all().filter((w) => w.kind === 'sale').map((w) => w.id).filter((id) => saleWaits(id, bagNow)), ...(inputs ?? []), ...(wayCraft ? [...wayCraft.inputs, ...(wayCraft.outputs ?? [])].map((x) => x.itemId) : [])];
    if (hold1.length) ecfg.keep = [...ecfg.keep, ...hold1];
    if (!spend.writable()) { ecfg.noSell = true; s.notes.push('.spend.json can\'t be written, so nothing is sold or bought: the agent works on'); }
    if (!inputs) { ecfg.noSell = true; s.notes.push('the City did not show what your craft block needs: nothing is sold until it does'); }
    ecfg.may = (x) => spend.may(x, inv.crystal, cfg); ecfg.mealOnWay = !!spend.find('food'); ecfg.craftOnWay = !!wayCraft; ecfg.worst = spend.worst(inv); ecfg.restore = new Map();
    ecfg.mealHold = [...holds.values()].find((h) => h.kind === 'pending' && h.act[0] === 'trade' && h.act[2] === 'crystal')?.why;
    let unread = false;
    if (ecfg.recipe) ecfg.needs = recipeNeeds(await define('recipe', ecfg.recipe));
    if ((s.needs.hunger?.state || 'normal') !== 'normal' && !count(inv, foods) && !ecfg.mealOnWay && !going) for (const id of foods) {
      if (!sellersOf(id, s.merchants.merchants).length) continue;
      const def = await define('item', id); if (Number.isFinite(def?.consumable?.hungerRestore)) ecfg.restore.set(id, def.consumable.hungerRestore);
      if (!def && !noSuch.has(`item ${id}`)) unread = true;
    }
    if (!unread) foodUnread = 0; else if (++foodUnread <= FOOD_READS) ecfg.mealAsk = 'the City did not show how much the foods give: asking again before a meal is bought';
    const lostNow = () => !opt.dryRun && (stopping || !connected || reconnectDue || limits !== asked0);   // one of these reads lost the agent, or the City asked for fewer calls
    if (lostNow()) { freeze(); if (!stopping) status({ doing: 'waiting: a City read failed; trying again next tick' }); if (!last) await nap(cfg.tickSeconds * 1000, true); continue; }
    let d = going ? await goStep(s, ecfg) : decide(s, ecfg);
    if (!d) { if (!last) await nap(0); continue; }   // the go is over: the plan goes on at once
    // every spot of this focus or block is closed: 5 minutes of that, then a focus ends and says why, and a block gives way to the next one (0.7.0)
    if (d.closed && !opt.dryRun) {
      const seen = performance.now(), gap = Math.max(closedMs() * 0.6, 3 * cfg.tickSeconds * 1000 * (opt.fast ? 0 : 1)); if (closedFrom?.here !== here || seen - closedFrom.seen > gap) closedFrom = { here, at: seen }; closedFrom.seen = seen;   // a gap (the City was away, a piece had the agent) is no time in which it was closed
      if (performance.now() - closedFrom.at >= closedMs() && !lostNow()) {
        if (want?.kind === 'focus') { closedFrom = null; endWant('failed', `${plainOut(want.label, 40)} is closed to this agent now (${d.closed}), so it goes back to your plan`); if (!last) await nap(0); continue; }
        if (!want && sched?.block.mode === 'gather' && cfg.schedule.length > 1) { closedFrom = null; log({ event: 'note', note: `block ${sched.index + 1} is closed to this agent (${d.closed}): on to the next block` }); sched.pos = { ...sched.pos, startedAt: Date.now() - sched.block.minutes * 60_000 }; sched.endsAt = Date.now(); if (!last) await nap(cfg.tickSeconds * 1000); continue; }
      }
    } else if (closedFrom && (closedFrom.here !== here || (d.act && !d.hidden && ['gather', 'work', 'craft'].includes(d.act[0])) || lastGather > closedFrom.at)) closedFrom = null;
    if (d.noCraft && d.unknown && noSuch.has(`recipe ${ecfg.recipe}`)) { d.unknown = false; d.hiddenRow = false; d.noCraft = 'the City knows no recipe with this name'; }
    if (d.noCraft && !d.unknown) {          // the recipe can't be made: a request ends with the reason, a block waits and says it
      const why = d.hiddenRow ? await whyNot(ecfg.recipe) : d.noCraft; d.wait = `can't make ${ecfg.recipe} now: ${why}`;
      if (want?.kind === 'craft' && !lostNow()) { endWant('failed', `it can't be made ${want.made ? 'any more' : 'now'}: ${why}`); if (!last) await nap(0); continue; }
    }
    if (!going && (d.free || ['gather', 'work', 'craft'].includes(d.act?.[0]))) {   // the agent has a hand free: a ready quest, then a tool
      if (cfg.quests === 'auto' && list && !list.error) { const sent = await autoQuest(s, list, inv, inputs); if (sent || lostNow()) { if (sent) status({ doing: 'handed in a quest' }); if (!last) await nap(cfg.tickSeconds * 1000); continue; } }
      const t = cfg.tools.buy.length && !spend.find('tool') ? toolBuy({ rows: list && !list.error ? joinSeen(sourceRows(list), seenSources ?? [], Date.now()) : seenSources ?? [], inv, merchants: s.merchants.merchants, cfg, may: ecfg.may, notes: s.notes }) : null;
      if (t) d = t;
    }
    {   // what status.json shows: food and bag, from this tick's reads
      if (list && !list.error) seenSources = joinSeen(sourceRows(list), seenSources ?? driverSeen(placesBefore, agentId, Date.now()), Date.now());
      if (list && !list.error && agentId && !opt.dryRun && Date.now() - copyAt > 3_600_000) { copyAt = Date.now(); saveCopy(dir, 'places', { agentId, sources: seenSources, sourcesAt: new Date().toISOString() }); }
      const fids = foodIds(ecfg, s.merchants.merchants || [], s.inventory.foodItemIds), load = s.inventory.load || {};
      const fh = fids.filter((id) => (inv[id] || 0) > 0).map((id) => `${id} ${inv[id]}`).join(', ');
      const top = Object.entries(inv).filter(([id, n]) => id !== 'crystal' && n > 0).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([id, n]) => `${id} ${n}`).join(', ');
      lastSeen = { ...lastSeen, food: { count: count(inv, fids), items: fh || null, hunger: s.needs.hunger?.state || 'normal', ...(s.foodLimit ? { limit: plainText(s.foodLimit, 160) } : {}) }, bag: { load: load.state || 'unknown', workSpeedPercent: Number.isFinite(load.workSpeedPercent) ? load.workSpeedPercent : null, top: top || null, crystal: inv.crystal ?? 0 },
        // for `setup` (0.4.0): the item ids in the bag, and the sources this agent could gather when last read, so setup can offer them as a
        // numbered list even when the City won't show the agent to a reader that doesn't hold it (DRV-14)
        bagIds: Object.keys(inv).filter((id) => isPlainId(id) && id !== 'crystal' && inv[id] > 0).slice(0, 300),
        foodIds: fids.filter(isPlainId).slice(0, 100), bagCounts: Object.fromEntries(Object.entries(inv).filter(([id, n]) => isPlainId(id) && Number.isFinite(n) && n > 0).slice(0, 300)), bagAt: new Date().toISOString(),   // for `prices` (0.6.0)
        ...(list && !list.error ? { sources: seenSources, sourcesAt: new Date().toISOString() } : {}) };
    }
    const notes = JSON.stringify(s.notes);
    if (notes !== lastNotes) for (const n of s.notes) log({ event: 'note', note: n });   // a note is logged when it changes, not every tick
    lastNotes = notes;
    let key = d.act?.join(' ');
    const held = key ? holds.get(key) ?? (d.act[0] === 'craft' ? holds.get(`craft ${d.act[1]}`) : null) : null;
    if (held) {
      // a sale on hold never keeps the agent off its job (follow-up of 2026-12-09, H2): decide again without selling
      const d2 = d.act[0] === 'trade' ? decide({ ...s, notes: [] }, { ...ecfg, noSell: true }) : null;
      d = d2?.act && d2.act.join(' ') !== key && !holds.has(d2.act.join(' ')) ? { ...d2, why: `${d2.why} (the sale waits: ${held.why})` } : { wait: held.why };
      key = d.act?.join(' ');
    }
    if (d.adopt && ownJob) ownJob.here = here;   // the job running is still the plan: it is this block's (or this list's) own now
    lastDoing = d.wait ? `waiting (${plainText(d.wait, 80)})` : `doing ${plainText(key, 60)}`;
    if (d.wait) { log({ event: 'wait', why: d.wait }); tally.last = `${opt.dryRun ? 'would wait' : 'waited'}: ${plainText(d.wait, 100)}`; }
    else if (opt.dryRun) { log({ event: 'would', act: d.act, why: d.why }); tally.last = `would ${plainText(d.act.join(' '), 80)}`; }
    else {
      if (!ACTIONS.has(d.act[0])) throw new Error(`refusing unknown action ${d.act[0]}`);
      // names and ids come from the City's feed and go to the helper as plain arguments: refuse anything that could be read as an option or holds control characters
      const badArg = badArgOf(d.act);
      if (d.act[0] === 'move-area' && !(going && PLACES.some(([, id]) => id === d.act[1]))) throw new Error('refusing move-area: only a go to a place on the list may send it');
      if (d.act[0] === 'deliver-quest' || (d.act[0] === 'craft' && (ecfg.mode !== 'craft' || d.act[1] !== ecfg.recipe))) throw new Error(`refusing ${d.act[0]}: nobody asked for it`);
      if (badArg !== undefined) { log({ event: 'note', note: `refused to send ${d.act[0]}: an argument from the City's feed is not a plain name or id (${JSON.stringify(String(badArg).slice(0, 40))})` }); status({ doing: `waiting: refused to send ${d.act[0]} (an argument from the City is not a plain id)` }); tally.last = `refused to send ${d.act[0]} (an argument from the City is not a plain id)`; if (!last) await nap(cfg.tickSeconds * 1000); continue; }
      if (d.act[0] === 'move-area' && (!connected || reconnectDue)) { if (!last) await nap(cfg.tickSeconds * 1000); continue; }   // the areas read lost the agent
      if (!stopping && Date.now() >= endAt) { stopping = 'time'; log({ event: 'time_limit', hours: cfg.maxRunHours }); }
      if (stopAsked()) { log({ event: 'wait', why: `not sending ${d.act[0]}: ${stopping === 'time' ? 'the run limit' : 'a stop'} came up while reading` }); break; }
      if (readHeld(dir)) { log({ event: 'wait', why: `not sending ${d.act[0]}: a pause or a hold arrived while reading` }); status({ doing: 'waiting: a pause or a hold arrived; handing back next tick' }); tally.last = `did not send ${d.act[0]}: a pause arrived`; continue; }
      if (d.act[0] === 'trade' && !d.buys && sellingChanged(cfgFile, cfg)) {   // "done: the driver sells nothing" must hold for the tick under way too (outside review of 0.6.0, M1)
        log({ event: 'wait', why: 'not sending trade: the selling settings were changed while reading' }); status({ doing: 'waiting: the selling settings changed; looking again at the next tick' }); tally.last = 'did not send trade: the settings changed'; if (!last) await nap(cfg.tickSeconds * 1000); continue;
      }
      if (want && backWaits(want)) { log({ event: 'wait', why: `not sending ${d.act[0]}: back was typed` }); continue; }
      if (d.spend && spendingChanged(cfgFile, cfg)) {
        log({ event: 'wait', why: `not sending ${d.act[0]}: the settings were changed while reading` }); status({ doing: 'waiting: the settings changed; looking again at the next tick' }); tally.last = `did not send ${d.act[0]}: the settings changed`; if (!last) await nap(cfg.tickSeconds * 1000); continue;
      }
      let way = null;                        // written down before it is sent: what it costs, and that it is on its way
      if (d.spend) {
        const no = spend.may(d.spend, inv.crystal, cfg); if (!no) way = spend.begin({ ...d.spend, act: d.act, ...(want ? { want: want.id } : {}), had: snap([d.spend.id, 'crystal', ...(d.spend.inputs ?? []).map((x) => x.itemId), ...(d.spend.outputs ?? []).map((x) => x.itemId)], inv) });
        if (!way) { const w = no ?? 'what it spends can\'t be written down'; log({ event: 'wait', why: `not sending ${d.act[0]}: ${w}` }); status({ doing: `waiting: ${w}` }); if (!last) await nap(cfg.tickSeconds * 1000); continue; }
      } else if (d.act[0] === 'trade') way = spend.begin({ kind: 'sale', id: d.act[2], act: d.act, qty: Number(d.act[3]), had: snap([d.act[2], 'crystal'], inv) });
      if (!way && d.act[0] === 'trade') { const w = 'a sale can\'t be written down (.spend.json), so nothing is sold'; log({ event: 'wait', why: `not sending trade: ${w}` }); status({ doing: `waiting: ${w}` }); if (!last) await nap(cfg.tickSeconds * 1000); continue; }
      const r = await call(...d.act);
      if (r.notSent) { if (way) spend.unsent(way); continue; }   // a pause, a stop or the run limit came first: the top of the loop deals with it
      const o = r.outcome || {};
      const result = r.error ? 'error' : o.status || 'unknown';
      tally.sent++; tally.last = `sent ${plainText(d.act.join(' '), 80)} (${r.error ? `error: ${plainText(r.error, 80)}` : plainText(result, 30)})`;
      log(r.error
        ? { event: 'act', act: d.act, why: d.why, result, error: r.error }
        : { event: 'act', act: d.act, why: d.why, submitted: r.submitted === true, result, ...(o.reason ? { reason: o.reason } : {}) });
      if (way) { if (neverSent(r, result)) spend.unsent(way);
        else if (way.kind === 'craft' && result === 'failed' && !way.cost) way.failed = true;   // it may have made a part: the next look at the bag says how much. One that costs crystal waits its time first
        else if (refused(r, result)) spend.refused(way); else if (way.kind === 'sale' && result === 'confirmed') spend.over(way); }
      if (['gather', 'work', 'trade', 'craft'].includes(d.act[0])) leftWalk = false;
      if (['gather', 'craft'].includes(d.act[0])) planBack = false;
      if (d.act[0] === 'craft' && want?.kind === 'craft' && !refused(r, result)) want.sent = true;
      if (d.act[0] === 'move-area') {        // never proof of arrival: only `context` is. It is sent once, and again only when the City dropped the lease at this very call
        ownJob = null; lastTry = { act: key, result: result === 'pending' ? 'on its way' : result, ...(result !== 'pending' && (o.reason || r.error) ? { reason: String(o.reason || r.error).slice(0, 120) } : {}), at: new Date().toISOString() };
        if (isLeaseGone(r) || leaseLost(r)) { if (!stopping) status({ doing: 'waiting: the City dropped the agent; the walk starts again after the reconnect' }); if (!last) await nap(cfg.tickSeconds * 1000); continue; }
        want.sent = true; want.unsure = result === 'error'; want.still = 0; holds.clear();
        if (result === 'failed' || (result === 'error' && (!isTrouble(r) || city4xx(r) != null))) { const why = plainText(o.reason || r.error, 120) || 'no reason given'; problem(`the City refused the walk to ${want.label}: ${why}`, plainTodo(why)); want.sent = false; endWant('failed', `the City refused the walk: ${why}`); if (!last) await nap(0); continue; }
        status({ doing: d.why }); if (!last) await nap(cfg.tickSeconds * 1000); continue;
      }
      if (d.buys && result !== 'failed' && result !== 'error') bought = d.buys;
      // it took the place of every gather still on hold, and that stays so when this one is over first (third look at round 5's finding)
      if (d.act[0] === 'gather' && result !== 'failed' && !neverSent(r, result)) for (const h of holds.values()) if (h.act[0] === 'gather' && h.key !== key) h.replaced = true;
      if ((result === 'pending' || result === 'unknown') && d.act[0] !== 'craft') holds.delete(key), holds.set(key, { key, act: d.act, kind: 'pending', ticks: HOLD_PENDING_TICKS, why: `last "${key}" is still ${result}; not sending it again until the bag shows it or ${HOLD_PENDING_TICKS} ticks pass` });
      if (result === 'confirmed') { fails.delete(key); lastConfirmed = { act: key, at: new Date().toISOString() }; confirmedSinceReset = true; if (['gather', 'work', 'craft'].includes(d.act[0])) lastProgressAt = Date.now(); if (d.act[0] === 'gather') { learnYield = d.act[1]; lastGather = performance.now(); } if (d.act[0] === 'trade' && d.act[2] !== 'crystal') sellRoundTicks = SELL_ROUND_TICKS; }
      lastTry = { act: key, result, ...(o.reason || r.error ? { reason: String(o.reason || r.error).slice(0, 120) } : {}), at: new Date().toISOString() };
      // whose job runs now: a gather this driver sent (a gather can show as a job since 2026-12-09); a stop-work ends it
      if (d.act[0] === 'gather') { ownJob = result === 'failed' || result === 'error' ? null : { here, source: d.act[1] }; if (d.hidden) hiddenTried.set(d.act[1], tick); }   // an unlisted job, taken or not, is asked for at most once every 3 ticks (DRV-20; held-out, 12-09)
      if (['stop-work', 'work', 'craft'].includes(d.act[0])) ownJob = null;
      if (d.hidden && (result === 'failed' || result === 'error')) log({ event: 'note', note: `asked the City directly for ${d.act[1]}: it said ${plainText(o.reason || r.error, 120)}; asking again in ${HIDDEN_RETRY_TICKS} ticks` });
      if (result === 'failed' || result === 'error') {
        if (stopping !== 'control') problem(`${key} ${result === 'error' ? 'got an error' : 'was refused'}: ${o.reason || r.error}`, plainTodo(o.reason || r.error));   // "something else took the agent" stays the last problem (cold start, 12-09)
        if (d.act[0] === 'craft') key = `craft ${d.act[1]}`;   // whatever the number of batches
        const n = (fails.get(key) || 0) + 1; fails.set(key, n);
        if (n >= FAILS_BEFORE_BACKOFF && want?.kind === 'craft' && d.act[0] === 'craft') { fails.delete(key); want.refusedWhy = `the City refused it ${n} times: ${plainText(o.reason || r.error, 120)}`; if (!last) await nap(0); continue; }   // ended at the next look at the bag, which shows what was made
        if (n >= FAILS_BEFORE_BACKOFF) { fails.delete(key); holds.set(key, { key, act: d.act, kind: 'backoff', ticks: BACKOFF_TICKS, why: `"${key}" failed ${n} times in a row (${o.reason || r.error}); trying again in ${BACKOFF_TICKS} ticks` }); log({ event: 'backoff', act: d.act, ticks: BACKOFF_TICKS }); }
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
    try { slot?.stop(); } catch (e) { log({ event: 'note', note: `the pieces could not all be ended (${plainText(e.message, 80)})` }); }
    if (lockId && !displaced) lockLost();   // also when it was already stopping (Ctrl+C before the 5-second look): then the agent is the second driver's
    if (!opt.dryRun && connected) {
      let r = await handBack(); if (!r.ok && unsureBack) r = { ...(await handBack()), first: r.error };   // the first one may have worked: look, and try once more
      if (!r.ok) notBack(r.first ?? r.error); else { connected = false; if (!r.none) log({ event: 'disconnected' }); settleReleased(); }
    } else if (oldMark) { const r = await handBack(); if (r.ok) settleReleased(); else notBack(r.error); }   // the session of a driver that was killed before this one: one more try
  }
  if (!opt.dryRun) {   // what was asked for and is not done: said now, after the agent was handed back, so no command waits for a driver that is gone
    const why = `the driver stopped${typeof stopping === 'string' ? ` (${stopping === 'time' ? 'the run limit' : stopping === 'signal' ? 'Ctrl+C or the system' : stopping === 'stop' ? 'you typed stop' : stopping === 'control' ? 'it lost the agent' : stopping})` : ''}`;
    try { if (round) { const { q, ...got } = round; round = null; finish(q, 'interrupted', why, got); } if (want) endWant('interrupted', why); if (!displaced) for (const q of readRequests(dir)) if (!finished.has(q.id)) finish(q, q.kind === 'back' ? 'done' : 'interrupted', why); } catch (e) { log({ event: 'note', note: `the requests that wait could not be closed (${plainText(e.message, 80)}); the next start does it` }); }
    waiting = [];
  }
  if (stopping === 'time') console.error(`The driver ran for its time limit (${cfg.maxRunHours} hours, "maxRunHours" in driver.json) and handed control back. Start it again, or run it from a scheduler.`);
  if (stopping === 'skill') console.error("The City's skill updated itself. Re-read its SKILL.md, check the fields in references/the-city.md still exist, then start the driver again.");
  if (stopping === 'control' && lostMine) console.error(`Stopped: the driver lost the agent, and "takeback" is false in the settings, so it did not reconnect. If nobody else uses the agent, start the driver again. See ${logFile}.`);
  else if (stopping === 'control') console.error(`Stopped: something else has this agent, so the driver did not reconnect. See ${logFile}.${tookBack ? ' It had taken the agent back after a City reset earlier in this run. Restart it yourself once you know who has the agent.' : ''}`);
  if (stopping === 'city_down') console.error(`Stopped: ${ranOut ? 'the lease ran out, and the City' : 'the City reset every lease and'} would not take a reconnect for ${Math.round(resetRetryMs / 60_000)} minutes. Start the driver again when the City is back. See ${logFile}.`);
  if (stopping === 'unclear') console.error(`Stopped: the City's answer to a reconnect could not be read, so the driver stopped rather than guess who has the agent. See ${logFile}.`);
  if (cannotRead) console.error(cannotRead);
  if (opt.dryRun || opt.ticks === 1) {      // one line on the console, so a run that sent nothing doesn't look like nothing happened (Windows user, 12-07)
    const reads = `${tally.readsOk} read${tally.readsOk === 1 ? '' : 's'} ok${tally.readsFailed ? `, ${tally.lastFail}` : ''}`;
    const end = opt.dryRun ? '' : connected || oldMark ? ', control NOT handed back' : stopping === 'control' ? ', another controller has the agent' : ', nothing held now';
    console.log(`${opt.dryRun ? 'dry run' : 'once'}: ${reads}, ${tally.last ?? (cannotRead ? 'stopped before deciding' : 'nothing decided')}, ${opt.dryRun ? 0 : tally.sent} sent${end}. See ${logFile}`);
  }
  log({ event: 'stop', ...(typeof stopping === 'string' ? { why: stopping } : {}) });
  status({ state: 'stopped', why: { time: 'the run limit', signal: 'stopped by a signal (Ctrl-C or the system)', stop: 'you typed stop', control: lostMine ? 'it lost the agent, and "takeback" is false' : 'something else took the agent', city_down: ranOut ? 'the lease ran out and the City did not take a reconnect' : 'the City stayed down after a reset', skill: "the City's skill updated itself", unclear: 'a reconnect it could not read' }[stopping] ?? (exitCode ? 'an error: see log.jsonl' : stopping ? String(stopping) : 'the run ended'), held: opt.dryRun ? false : connected || !!oldMark, doing: null });
  if (!opt.dryRun) dropDriverLock(driverLock);
  try { if (lockId && JSON.parse(fs.readFileSync(stopFile, 'utf8'))?.id === lockId) fs.rmSync(stopFile, { force: true }); } catch { /* none */ }
  if (says) console.log(`stopped: ${{ time: `the run time is over (${cfg.maxRunHours} hours)`, signal: 'Ctrl+C, or the system ended it', stop: 'you typed stop', control: lostMine ? 'it lost the agent, and "takeback" is false' : 'something else has the agent', skill: "the City's skill updated itself", 'second driver': 'a second driver runs from this folder' }[stopping] ?? (exitCode ? 'an error, see above' : 'the run ended')}. ${connected || oldMark ? 'The City did NOT take the agent back: do not connect by hand yet' : 'The driver holds nothing now'}. To start it again, type: node driver.mjs --config ${quoted(opt.config)}`);
  return exitCode || (stopping === 'skill' ? 3 : stopping === 'control' || stopping === 'unclear' || stopping === 'city_down' ? 1 : 0);

  function notBack(error) { exitCode = 1; log({ event: 'disconnect_failed', while: 'finishing', error }); console.error(`Could NOT hand control back (${error}). Don't connect by hand until you have checked the City.`); }
  /** The last hand-back worked after one that failed: RELEASED must not go on saying false. */
  function settleReleased() { if (readReleased()?.released !== false) return; const p = readHeld(dir); if (p) writeReleased(p, readReleased().stoppedWork ?? false, true); else fs.rmSync(path.join(dir, 'RELEASED'), { force: true }); }
  function readReleased() { try { return JSON.parse(fs.readFileSync(path.join(dir, 'RELEASED'), 'utf8')); } catch { return null; } }
  function writeReleased(p, stoppedWork, released) {
    fs.writeFileSync(path.join(dir, 'RELEASED'), JSON.stringify({ at: new Date().toISOString(), for: p.for, by: p.by, stoppedWork, released, ...(p.holds.length ? { holds: Object.fromEntries(p.holds.map((h) => [h.name, h.at])) } : {}), ...(opt.dryRun ? { dryRun: true } : {}) }) + '\n');
  }
  async function nap(ms, slow = false) {   // sleep in 5 s slices so a PAUSE, a hold, a request or Ctrl-C is seen quickly. slow: the City asked for quiet or fails, so a request does not cut it short
    if (!slow && want) { const left = want.endsAt ? leftOf(want) : want.kind === 'craft' ? craftLeft(want) : walkLeft(want); if (left > 0) ms = Math.min(ms, left); if (want.phase === 'walking') ms = Math.min(ms, 20_000); }
    // the 10 minutes of tries after a lost lease must hold more than one, also with a long tick
    if (reconnectDue && resetUntil > 0 && !stopping) { ms = Math.min(ms, 60_000); if (!quiet()) status({ doing: `waiting: the reconnect after ${ranOut ? 'the lease ran out' : 'the City reset'} failed; trying again each tick` }); }
    if (opt.fast) ms = 50;
    ms = Math.min(ms, Math.max(0, endAt - Date.now()));   // never past the run limit (driver review 3, L3)
    const first = opt.fast ? 10 : 250; await sleep(first); ms -= first;   // always a short rest, so Ctrl+C is heard whatever the files say (outside review of round 2, M4)
    let end = performance.now() + ms;        // the time the City takes to answer a heartbeat counts too, so a long tick never runs past the run limit
    for (let left = ms; left > 0 && !stopAsked(); left = end - performance.now()) {
      const p = readHeld(dir);
      if ((p?.key ?? null) !== pausedFor) return;
      if (!slow && newRequest()) return;
      if (pausedFor === null) { const held = connected; await keepLease(); if (stopping || (held && !connected && !(reconnectDue && resetUntil > 0))) return; if (held && !connected) end = Math.min(end, performance.now() + 60_000); }   // a tick may be an hour long, and the lease is much shorter. A loss found right here ends the sleep; when its reconnect was already tried and met City trouble, the next try waits for the tick, a minute at most
      const slice = Math.max(0, Math.min(5_000, Math.max(250, leaseTtl / 10), end - performance.now()));   // a short lease is looked at more often
      if (!slot) await sleep(slice); else if (await slot.tend(slice, !slow && pausedFor === null && !want)) return;   // a piece asks for a turn
    }
  }
}

// started directly, by any path: a symlinked folder (macOS /var is /private/var) must not make it exit 0 doing nothing (held-out writer, 12-04)
let startedDirectly = false;
try { startedDirectly = !!process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url)); } catch { /* not a file */ }
if (startedDirectly) {
  run().then((code) => { process.exitCode = code; }, (e) => { console.error(e.stack || e.message); process.exitCode = 1; });
}
