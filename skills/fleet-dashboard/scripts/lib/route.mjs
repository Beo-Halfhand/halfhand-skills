// route.mjs: the Route page. An agent's route is a list of stops you wrote: skills to bring to a level or to an XP total, in order.
// The page shows how far each stop is and how long it takes at the agent's own pace. It only looks: nothing is sent to an agent.
//
//   in fleet.json, per agent   "route": [ { "skill": "mining", "level": 20 }, { "skill": "smithing", "xp": 50000, "note": "opens the forge" } ]
//   or a file of its own       top level "routesFile": "./routes.json" = { "agents": { "<key>": [ …stops… ] } }, re-read every minute
import fs from 'node:fs';
import { clean } from './jobs.mjs';

const SKILL_RE = /^[a-z0-9][a-z0-9_ -]{0,39}$/i, KEY_RE = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const HOUR = 3_600_000;
export const STOPS_MAX = 30;

export function parseRoute(raw, at) {
  if (raw === undefined || raw === null) return { route: null, errors: [] };
  if (!Array.isArray(raw) || !raw.length || raw.length > STOPS_MAX) return { route: null, errors: [`${at} must be a list of 1 to ${STOPS_MAX} stops like { "skill": "mining", "level": 20 }`] };
  const route = [], errors = [];
  for (const [i, s] of raw.entries()) {
    const where = `${at}[${i}]`, goals = ['level', 'xp'].filter((k) => s?.[k] !== undefined);
    if (!s || typeof s !== 'object' || !SKILL_RE.test(String(s.skill ?? ''))) errors.push(`${where}.skill must be a skill name`);
    else if (goals.length !== 1) errors.push(`${where} needs exactly one of level or xp`);
    else if (goals[0] === 'level' && !(Number.isInteger(s.level) && s.level >= 1 && s.level <= 1000)) errors.push(`${where}.level must be a whole number from 1 to 1000`);
    else if (goals[0] === 'xp' && !(Number.isFinite(s.xp) && s.xp > 0)) errors.push(`${where}.xp must be a number above 0`);
    else route.push({ skill: String(s.skill).toLowerCase().replace(/[ -]+/g, '_'), [goals[0]]: s[goals[0]], note: s.note ? clean(s.note, 80) : null });
  }
  return errors.length ? { route: null, errors } : { route, errors };
}

// rows: skills.mjs' rows for this agent. starts: skills.mjs' startsFor(). → { stops, done, here } ; here = the index of the first stop not reached
export function routeView(route, rows, starts) {
  const goal = (s) => s.xp ?? starts(s.skill, s.level);
  const stops = route.map((s, i) => {
    const r = rows.find((x) => x.skill === s.skill) ?? null, target = goal(s), xp = r?.xp ?? null;
    const reached = s.level !== undefined && r?.level != null ? r.level >= s.level : target !== null && xp !== null && xp >= target;
    const toGo = !reached && target !== null && xp !== null && target > xp ? target - xp : null;
    // where this stop begins: the stop before it for the same skill; else, for the very next level, where the level of now begins; else 0
    const before = route.slice(0, i).filter((x) => x.skill === s.skill).map(goal).filter((x) => x !== null && xp !== null && x <= xp), base = before.length ? Math.max(...before) : s.level !== undefined && s.level === r?.level + 1 && r.start !== null && r.start <= xp ? r.start : 0;
    return { ...s, now: { level: r?.level ?? null, xp }, reached, toGo, pct: reached ? 100 : toGo !== null ? Math.min(99, Math.floor((100 * (xp - base)) / (target - base))) : null,
      rate: r?.rate ?? null, etaMs: toGo !== null && r?.rate ? Math.round((toGo / r.rate) * HOUR) : null, working: r?.state === 'now' };
  });
  const i = stops.findIndex((s) => !s.reached);
  return { stops, done: stops.filter((s) => s.reached).length, here: i < 0 ? null : i };
}

function readFile(file) {
  const routes = {}, errors = []; let raw;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { return { routes, errors: [e.code === 'ENOENT' ? "no file there yet (fleet.json's own routes show until it exists)" : `not valid JSON (${String(e.message).slice(0, 80)}); fleet.json's own routes show until it is fixed`] }; }
  if (!raw?.agents || typeof raw.agents !== 'object' || Array.isArray(raw.agents)) return { routes, errors: ['must be { "agents": { "<key>": [ { "skill": "…", "level": 20 } ] } }'] };
  for (const [k, v] of Object.entries(raw.agents)) {
    if (!KEY_RE.test(k)) { errors.push(`"${clean(k, 40)}" is not an agent key`); continue; }
    const p = parseRoute(v, `agents.${k}`); if (p.route) routes[k] = p.route; errors.push(...p.errors);
  }
  return { routes, errors };
}
export const routesFileReport = (file) => (file ? readFile(file) : null);
const cache = new Map();   // file → { at, mtime, routes }
export function routeFor(a, file, now = Date.now()) {
  if (!file) return a.route ?? null;
  let c = cache.get(file);
  if (!c || now - c.at >= 60_000 || now < c.at) {
    let mtime = null; try { mtime = fs.statSync(file).mtimeMs; } catch { /* no file */ }
    c = c && c.mtime === mtime ? { ...c, at: now } : { at: now, mtime, routes: readFile(file).routes }; cache.set(file, c);
  }
  return (Object.hasOwn(c.routes, a.key) ? c.routes[a.key] : a.route) ?? null;
}
