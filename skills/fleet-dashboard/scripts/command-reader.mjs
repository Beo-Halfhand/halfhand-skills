// command-reader.mjs: the agent's side of the command box, for an agent of your own. Copy it next to your agent and call it once per
// loop. (city-driver-starter's driver reads the same files by itself.) No dependencies, Node 20+.
//
//   import { takeRequest, finish } from './command-reader.mjs';
//   const req = takeRequest('./commands', { kinds: { rest: (r) => Number.isInteger(r.minutes) && r.minutes >= 1 && r.minutes <= 60, back: () => true } });
//   if (req) { …do it…; finish('./commands', req, 'done', 'rested 10 minutes'); }
// Something that takes a while: don't wait for it in the loop, or a "back" pressed meanwhile is read too late. Remember the request and
// pass it as `running`: takeRequest then leaves it alone and gives you the next one (references/commands.md has the whole loop).
//
// Any program that runs as you can write into that folder, so trust nothing in a file: `kinds` is YOUR list of what the agent will do,
// each with a check of its values. Any other request is refused with a result. A .json file that doesn't carry its own
// name as "id" is no request: it is left alone (still, give the requests a folder of their own). A request older than 10 minutes never starts, so what
// was pressed while the agent was off is not done hours later. takeRequest returns the oldest good one, or null; it does not remove it.
import fs from 'node:fs';
import path from 'node:path';

export const EXPIRY_MS = 600_000;
const FILE = /^([A-Za-z0-9][A-Za-z0-9-]{0,63})\.json$/;

const allowed = (kinds, r) => { try { return Object.hasOwn(kinds, r.kind) && kinds[r.kind](r) === true; } catch { return false; } };   // a check that throws says no

export function takeRequest(dir, { kinds, running = null, now = Date.now() }) {
  let files; try { files = fs.readdirSync(dir); } catch { return null; }
  const good = [];
  for (const f of files) {
    const id = FILE.exec(f)?.[1]; if (!id || id === running?.id) continue;
    const file = path.join(dir, f);
    let r = null, at = NaN;
    try { const st = fs.lstatSync(file); if (st.isFile() && st.size <= 16_384) r = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* not JSON, or just gone */ }
    if (!r || typeof r !== 'object' || r.id !== id) continue;
    if (files.includes(`${id}.result.json`)) { fs.rmSync(file, { force: true }); continue; }   // answered already: only tidy up
    at = Date.parse(r.at);
    const say = (state, why) => finish(dir, { id, kind: typeof r.kind === 'string' ? r.kind.slice(0, 30) : 'unknown' }, state, why, now);
    if (!Number.isFinite(at) || at > now + 60_000) say('refused', 'not a request this agent can read');
    else if (now - at > EXPIRY_MS) say('expired', 'it waited 10 minutes and never started');
    else if (!allowed(kinds, r)) say('refused', 'not something this agent does on request');
    else good.push({ ...r, t: at });
  }
  return good.sort((x, y) => x.t - y.t || (x.id < y.id ? -1 : 1))[0] ?? null;
}

// The result first, then the request goes: a crash in between never runs it twice.
export function finish(dir, req, state, why = '', now = Date.now()) {
  const out = path.join(dir, `${req.id}.result.json`), tmp = `${out}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ id: req.id, kind: req.kind, state, why: String(why).slice(0, 200), endedAt: new Date(now).toISOString() }) + '\n', { mode: 0o600 });
  fs.renameSync(tmp, out);
  fs.rmSync(path.join(dir, `${req.id}.json`), { force: true });
}
