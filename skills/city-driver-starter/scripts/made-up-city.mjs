// made-up-city.mjs: fake-city.mjs inside this program instead of as a program of its own, so a made-up day takes seconds (0.7.0).
// For piece-try.mjs and the self-tests only: the driver never uses it. It reads fake-city.mjs and gives it a disk with one file on it, the world.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const text = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'fake-city.mjs'), 'utf8').replace(/^#!.*\n/, '').replace(/^import fs from 'node:fs';$/m, '');
const AsyncFunction = (async () => {}).constructor, body = new AsyncFunction('fs', 'process', text), END = Symbol('the program ended');
/** A City around `world`. `call('attack', id, 'melee')` answers what the helper would print, or { error }. `world` is the state itself, to look at and to change. */
export function madeUpCity(world) {
  const added = new Map(), city = { world: structuredClone(world), calls: [], async call(cmd, ...args) {
    let out = '', err = ''; const disk = { text: JSON.stringify(city.world) }, write = (t) => { disk.text = t; };
    const io = { readFileSync: () => disk.text, writeFileSync: (f, t) => write(t), renameSync: () => {}, rmSync: () => {}, appendFileSync: (f, t) => { added.set(f, (added.get(f) ?? 0) + String(t).length); }, statSync: (f) => (added.has(f) ? { size: added.get(f) } : undefined) };
    const program = { env: { FAKE_CITY_STATE: 'world.json' }, argv: ['node', 'fake-city.mjs', cmd, ...args.map(String)], pid: 1, stdout: { write: (t) => { out += t; } }, stderr: { write: (t) => { err += t; } }, exit: () => { throw END; } };
    city.calls.push([cmd, ...args.map(String)]);
    try { await body(io, program); } catch (e) { if (e !== END) throw e; }
    city.world = JSON.parse(disk.text); if (err) return { error: err.trim() }; try { return JSON.parse(out); } catch { return { error: 'not JSON' }; }
  } };
  return city;
}
