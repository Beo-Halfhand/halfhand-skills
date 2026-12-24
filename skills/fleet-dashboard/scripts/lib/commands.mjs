// commands.mjs: the command box. A few buttons per agent, each one a request YOU wrote in fleet.json. Off unless you set it up.
//
// The dashboard never controls an agent. A press writes one small file into a folder of the agent's; the agent's own driver reads it,
// checks it by its own rules, does it or refuses, and writes the result next to it. One controller per agent stays true.
//
//   the dashboard writes  <dir>/<id>.json          { "v": 1, "id", "kind", "at", …the rest of the button's "send" }
//   the agent writes      <dir>/<id>.result.json   { "id", "state": "done" | "failed" | …, "why"? } and removes the request
// That is the format of city-driver-starter's focus/ folder, so its driver needs nothing extra. For your own agent: command-reader.mjs.
//
//   "commands": { "dir": "~/my-driver/focus", "buttons": [
//     { "label": "Mine for 30 minutes", "send": { "kind": "focus", "jobs": ["ore_vein"], "minutes": 30 } },
//     { "label": "Back to the plan", "send": { "kind": "back" }, "ends": true } ] }
//
// What keeps it small: the browser sends only "agent" and "which button"; there is no text field and no value to change. A switch that
// starts OFF. One press per 10 seconds and 30 per hour for each agent. Nothing while the agent is paused, silent, or still busy with
// the request before (a button with "ends": true may stop that one). Words for trading, spending, making, giving, talking and raw
// actions are refused when the config is read. Every press is one line in <dataDir>/commands.jsonl.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { clean } from './jobs.mjs';

export const LIMITS = Object.freeze({ gapMs: 10_000, perHour: 30, expiryMs: 600_000, buttons: 8 });
// Word beginnings, so "selling" and "trading" are caught with "sell" and "trade".
export const NEVER = Object.freeze(['trad', 'offer', 'accept', 'buy', 'sell', 'sale', 'sold', 'purchas', 'pay', 'spend', 'giv', 'gift', 'send', 'transfer', 'withdr', 'deposit', 'swap', 'bid', 'craft', 'build', 'mak', 'hand', 'deliver', 'speak',
  'say', 'chat', 'shout', 'tell', 'messag', 'post', 'publish', 'attack', 'raw', 'debug', 'exec', 'eval', 'run', 'shell', 'delet', 'remov', 'sign', 'wallet']);
const neverIn = (text) => String(text).toLowerCase().split(/[^a-z]+/).find((w) => NEVER.some((n) => w.startsWith(n)));
const VERBS = /^(?:action|act|do|op|type|command|cmd|verb|task)$/i;   // other fields that could say what to do
const KIND_RE = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/, ID_FILE = /^([A-Za-z0-9][A-Za-z0-9-]{0,63})\.json$/;
const plain = (v) => (typeof v === 'string' && v.length <= 80) || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v));

export function parseCommands(raw, at, expand) {
  if (raw === undefined || raw === null) return { commands: null, errors: [] };
  if (typeof raw !== 'object' || Array.isArray(raw)) return { commands: null, errors: [`${at} must be an object like { "dir": "…", "buttons": [ … ] }`] };
  const errors = [], buttons = [];
  if (typeof raw.dir !== 'string' || !raw.dir) errors.push(`${at}.dir must be the folder the agent reads its requests from`);
  if (!Array.isArray(raw.buttons) || !raw.buttons.length || raw.buttons.length > LIMITS.buttons) errors.push(`${at}.buttons must be a list of 1 to ${LIMITS.buttons} buttons`);
  for (const [i, b] of (Array.isArray(raw.buttons) ? raw.buttons.slice(0, LIMITS.buttons) : []).entries()) {
    const where = `${at}.buttons[${i}]`, label = clean(b?.label, 40), send = b?.send;
    if (!label) { errors.push(`${where}.label must be the words on the button`); continue; }
    if (!send || typeof send !== 'object' || Array.isArray(send)) { errors.push(`${where}.send must be the request, like { "kind": "focus", "minutes": 30 }`); continue; }
    const kind = String(send.kind ?? ''), never = neverIn(kind) ?? Object.entries(send).filter(([k]) => VERBS.test(k)).map(([, v]) => neverIn(v)).find(Boolean);
    if (kind.length > 30 || !KIND_RE.test(kind)) { errors.push(`${where}.send.kind must be a short lowercase word`); continue; }
    if (never) { errors.push(`${where}: this is never sent from a button (${never}). Use the agent's own command for it`); continue; }
    const extra = Object.entries(send).filter(([k]) => k !== 'kind'), reserved = extra.find(([k]) => ['v', 'id', 'at', 'by'].includes(k));
    if (reserved) { errors.push(`${where}.send.${reserved[0]} is filled in by the dashboard`); continue; }
    if (extra.length > 10 || extra.some(([k, v]) => !/^[a-zA-Z][a-zA-Z0-9_]{0,30}$/.test(k) || !(plain(v) || (Array.isArray(v) && v.length <= 10 && v.every(plain))))) { errors.push(`${where}.send may hold up to 10 short values or lists of them`); continue; }
    if (b.ends !== undefined && typeof b.ends !== 'boolean') { errors.push(`${where}.ends must be true or false`); continue; }
    // the id names this exact request: a page that was open before an edit can't press a button that now means something else
    buttons.push({ id: crypto.createHash('sha256').update(JSON.stringify([i, label, send])).digest('hex').slice(0, 12), label, kind, send, ends: b.ends === true });
  }
  return errors.length ? { commands: null, errors } : { commands: { dir: expand(raw.dir), buttons }, errors };
}

const readJson = (f) => { try { const st = fs.lstatSync(f); return st.isFile() && st.size <= 16_384 ? JSON.parse(fs.readFileSync(f, 'utf8')) : null; } catch { return null; } };
const writeWhole = (file, text) => { const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' }); fs.renameSync(tmp, file); };
const switchFile = (dataDir) => path.join(dataDir, 'commands-switch.json'), ledger = (dataDir) => path.join(dataDir, 'commands.jsonl');

// On only when the file says exactly so. Missing, unreadable, half written: off.
export const readSwitch = (dataDir) => readJson(switchFile(dataDir))?.on === true;
export function setSwitch(dataDir, on, now = Date.now()) {
  if (typeof on !== 'boolean') return [400, { error: 'on must be true or false' }];
  fs.rmSync(`${switchFile(dataDir)}.${process.pid}.tmp`, { force: true });
  writeWhole(switchFile(dataDir), JSON.stringify({ on, at: new Date(now).toISOString() }) + '\n');
  return [200, { ok: true, on }];
}

// The newest presses, oldest first: at most the last 256 KB of the ledger. null = it is there but can't be read (then nothing is sent).
function presses(dataDir) {
  let fd; try { fd = fs.openSync(ledger(dataDir), 'r'); } catch (e) { return e.code === 'ENOENT' ? [] : null; }
  try {
    const size = fs.fstatSync(fd).size, n = Math.min(size, 256 * 1024), b = Buffer.alloc(n); fs.readSync(fd, b, 0, n, size - n);
    return b.toString('utf8').split('\n').flatMap((l) => { try { const j = JSON.parse(l); return j && ID_FILE.test(`${j.id}.json`) && Number.isFinite(j.t) ? [j] : []; } catch { return []; } });
  } catch { return null; } finally { fs.closeSync(fd); }
}
// Requests in the folder with no result yet, whoever wrote them. null = the folder can't be read.
function waiting(dir) {
  let files; try { files = fs.readdirSync(dir); } catch { return null; }
  // a request names itself: any other .json file in there is not one
  return files.flatMap((f) => { const id = ID_FILE.exec(f)?.[1]; return id && !files.includes(`${id}.result.json`) && readJson(path.join(dir, f))?.id === id ? [id] : []; });
}

const STATES = { done: 'done', failed: 'failed', refused: 'refused', cancelled: 'ended early', interrupted: 'interrupted', expired: 'expired: never started' };
export function recent(a, dataDir, now = Date.now(), max = 5) {
  const open = waiting(a.commands.dir) ?? [];
  return (presses(dataDir) ?? []).filter((p) => p.agent === a.key).slice(-max).reverse().map((p) => {
    const r = readJson(path.join(a.commands.dir, `${p.id}.result.json`)), isOpen = !r && open.includes(p.id);
    return { id: p.id, label: clean(p.label, 40), t: p.t, open: isOpen, why: r?.why ? clean(r.why, 160) : null,
      state: r ? (Object.hasOwn(STATES, r.state) ? STATES[r.state] : 'answered') : isOpen ? (now - p.t > LIMITS.expiryMs ? 'no answer yet: still running, or never picked up' : 'waiting or running') : 'gone, with no result' };
  });
}

// Why nothing can be sent to this agent now, or null. status: { paused, light, why } of its card.
export function blocked(a, button, { dataDir, status, now = Date.now() }) {
  if (!readSwitch(dataDir)) return 'commands are switched off';
  if (status.paused) return `${a.name} is paused`;
  if (status.light === 'red') return `${a.name} is not reporting, so nobody would pick it up`;
  const list = presses(dataDir); if (!list) return "the list of earlier presses can't be read";
  const open = waiting(a.commands.dir); if (!open) return "the agent's request folder isn't there";
  if (open.length && !button?.ends) return `${a.name} has a request that is not finished`;
  const times = list.filter((p) => p.agent === a.key).map((p) => Math.min(p.t, now));
  if (times.some((t) => now - t < LIMITS.gapMs)) return 'one press per 10 seconds';
  if (times.filter((t) => now - t < 3_600_000).length >= LIMITS.perHour) return `${LIMITS.perHour} presses an hour, no more`;
  return null;
}

// body: { agent, button } and nothing else → [http code, answer]
export function press(a, body, { dataDir, status, by = 'here', now = Date.now() }) {
  if (Object.keys(body).some((k) => !['agent', 'button'].includes(k))) return [400, { error: 'only "agent" and "button" can be sent' }];
  const b = a.commands.buttons.find((x) => x.id === body.button); if (!b) return [409, { error: 'this button has changed: reload the page' }];
  const why = blocked(a, b, { dataDir, status, now }); if (why) return [409, { error: why }];
  const id = `deck-${now.toString(36)}-${crypto.randomBytes(4).toString('hex')}`;
  // the ledger line first: if the request then can't be written, the press still counts and nothing ran unseen
  fs.appendFileSync(ledger(dataDir), JSON.stringify({ t: now, id, agent: a.key, label: b.label, kind: b.kind, by }) + '\n', { mode: 0o600 });
  try { writeWhole(path.join(a.commands.dir, `${id}.json`), JSON.stringify({ v: 1, id, ...b.send, at: new Date(now).toISOString() }) + '\n'); }
  catch (e) { return [500, { error: `the request could not be written (${e.code ?? 'error'})` }]; }
  return [200, { ok: true, id }];
}

export function commandsView(a, { dataDir, status, allowed = true, now = Date.now() }) {
  return { on: readSwitch(dataDir), allowed, buttons: a.commands.buttons.map((b) => ({ id: b.id, label: b.label, blocked: blocked(a, b, { dataDir, status, now }) })), recent: recent(a, dataDir, now) };
}
