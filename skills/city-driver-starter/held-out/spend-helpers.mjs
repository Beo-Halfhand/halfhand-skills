// Shared helpers for spend.test.mjs, craft-quests.test.mjs and stop-restart.test.mjs
// (0.6.0, round 3): a driver started again in a folder that has run before, the
// trades, crafts and quests that reached the fake City, its day (fake-city.md,
// CITY_STARTER_DAY_FILE), and a helper that does something at the moment a given
// call arrives. No script source was read.
import fs from 'node:fs';
import path from 'node:path';
import { setup, start, callsOf, logOf, assert, brief, WRAP, waitFor } from './lib.mjs';
import { show, short, LOOP, PLAN, CART, buyer, cityWorld, src, since, sentIn, ticks, end, type, does, writeWhole, requestIds, resultIds, requestOf, resultOf, resultIs } from './request-helpers.mjs';

// ---------- folders and runs ----------
export const folder = ({ over = {}, config = {}, rules = {} } = {}) => setup({ w: cityWorld(over), config: { ...PLAN, ...config }, rules });
const contexts = (dir, t = 0) => since(dir, t).filter((c) => c.cmd === 'context').length;
// Starts a driver in `dir` (new, or one where a driver ran before), waits until it has begun its second tick (or for
// `ready`), runs fn, and always ends the driver. Returns what fn returns.
export async function live(dir, fn, { env = {}, args = LOOP, ready = null, timeoutMs = 290000 } = {}) {
  const t0 = Date.now() - 1;
  const p = start(dir, args, { timeoutMs, extraEnv: env });
  try {
    await waitFor(() => (ready ? ready(t0) : contexts(dir, t0) >= 2), 40000, 'the driver to get going');
    return await fn(p, t0);
  } catch (e) {
    const ev = logOf(dir).slice(-12).map((l) => l.event + (l.act ? `(${[].concat(l.act).join(' ')}${l.result ? ' ' + l.result : ''})` : '')).join(' ');
    const dead = p.child.exitCode != null ? `\n       the driver had ended by itself, exit ${p.child.exitCode}: ${short((await p.done).out, 700)}` : '';
    throw new Error(`${e?.message || e}\n       driver log, last lines: ${ev}${dead}`);
  } finally { await end(p); }
}

// ---------- what reached the City ----------
const of = (cmd, f) => (dir, t = 0) => since(dir, t).filter((c) => c.cmd === cmd && f(c));
const buyCalls = of('trade', (c) => c.args[2] === 'crystal');
// Every purchase: crystal given to a shop.
export const buys = (dir, t = 0) => buyCalls(dir, t).map((c) => ({ t: c.t, to: c.args[1], n: Number(c.args[3]), raw: c.args.join(' ') }));
export const crafts = (dir, t = 0) => of('craft', () => true)(dir, t).map((c) => ({ t: c.t, recipe: c.args[1], n: Number(c.args[2]), raw: c.args.join(' ') }));
export const delivers = (dir, t = 0) => of('deliver-quest', () => true)(dir, t).map((c) => ({ t: c.t, quest: c.args[1], raw: c.args.join(' ') }));
export const said = (list) => list.map((x) => x.raw).join(' | ') || 'none';
// Exactly n of them: they come, and 6 whole ticks later there are no more.
export async function exactly(dir, list, n, what, { more = 6, t = 0 } = {}) {
  await waitFor(() => list(dir, t).length >= n, 60000, `${n} of ${what}; so far: ${said(list(dir, t))}`).catch((e) => { throw new Error(`${e.message}; at the end: ${said(list(dir, t))}`); });
  await ticks(dir, more);
  const l = list(dir, t);
  assert(l.length === n, `${what}: ${l.length}, want ${n}: ${said(l)}`);
  return l;
}

// ---------- shops, tools, recipes, quests ----------
export const shop = (name, item, price, n = 1, source = 'npc') => ({ name, source, offer: { acceptsItemId: 'crystal', acceptsQuantity: price, paysItemId: item, paysQuantity: n } });
export { CART, buyer };
// The agent is hungry again at every tick (the fake City's own `eat` sets it back to normal).
export const STARVE = { id: 'starve', cmd: 'needs', times: null, patch: { hunger: { state: 'hungry', value: 70 } } };
export const HUNGRY = { state: 'hungry', value: 70 };
export const PENDING = { submitted: true, outcome: { status: 'pending', reason: 'no matching completion or action_failed event within 20000ms' } };
// The City says no (DRV-32: `failed`, or an error 4xx), and never does it: what the wrap answers in place of the City.
export const FAILED = { submitted: true, outcome: { status: 'failed', reason: 'merchant_busy' } };
export const NOS = [['failed', { stdout: FAILED }], ['a 409', { stderr: 'HTTP 409 Conflict' }], ['a 422', { stderr: '422 Unprocessable Entity' }], ['a 429', { stderr: 'HTTP 429 Too Many Requests' }], ['a 403', { stderr: '403 Forbidden' }], ['a 400', { stderr: '400 Bad Request' }]];
// The City says no and does it all the same, `reads` context reads later (fake-city.md, `lateOn`): every time, up to 99 times.
export const LATE_NOS = ['failed:merchant_busy', '409 Conflict', '422 Unprocessable Entity', '429 Too Many Requests', '403 Forbidden'];
export const lateNo = (cmd, answer, reads, times = 99) => ({ lateOn: { [cmd]: { times, reads, answer } } });
// How a screen says that the City said no (DRV-32: "say which part of the count the City said no to"). Not "refused": `status` also says that of the last problem.
export const SAYS_NO = /\b(said|says|answered|answers)\s+["'\u201c]?no\b/i;
export const fits = (itemId, outputBonusBasisPoints) => ({ itemId, outputBonusBasisPoints });
// The plan's mine: it takes three pickaxes; iron and steel give the same, stone less.
export const MINE = { ...src('old_mine', 'mining', 1, 'pebble'), level: 5, usableTools: [fits('iron_pickaxe', 1667), fits('steel_pickaxe', 1667), fits('stone_pickaxe', 800)] };
export const WOODS = { ...src('pine_logs', 'woodcutting', 1, 'twig'), level: 5, usableTools: [fits('iron_axe', 1667)] };
export const TOOLS = { iron_pickaxe: { skill: 'mining', requiredLevel: 1 }, steel_pickaxe: { skill: 'mining', requiredLevel: 3 }, stone_pickaxe: { skill: 'mining', requiredLevel: 1 }, gold_pickaxe: { skill: 'mining', requiredLevel: 40 }, iron_axe: { skill: 'woodcutting', requiredLevel: 1 } };
export const SMITH = shop('Iron Smith', 'iron_pickaxe', 379);
export const PLANKS = { recipeId: 'saw_planks', skill: 'crafting', requiredLevel: 1, inputs: [{ itemId: 'log', quantity: 2 }], outputs: [{ itemId: 'plank', quantity: 1 }], workTicks: 8 };
export const quest = (questId, needs, rewards = { medal: 1 }) => ({ questId, areaId: 'central-plaza', requirements: Object.entries(needs).map(([itemId, quantity]) => ({ itemId, quantity })), rewards: Object.entries(rewards).map(([itemId, quantity]) => ({ itemId, quantity })) });
// Every definition read of one kind (`recipe`, `quest`, `item`), with its id.
export const definitions = (dir, kind, t = 0) => since(dir, t).filter((c) => c.cmd === 'definition' && c.args[1] === kind);

// ---------- a command that files a request, and its result ----------
export async function ask(dir, line, kind, state = 'done', opts = {}) {
  const had = new Set([...resultIds(dir), ...requestIds(dir)]);
  const r = await does(dir, line, opts);
  const id = await waitFor(() => [...requestIds(dir), ...resultIds(dir)].find((i) => !had.has(i) && (requestOf(dir, i) || resultOf(dir, i))?.kind === kind), 20000, `a ${kind} in focus/`);
  return { r, id, res: await resultIs(dir, id, state, { started: true, kind }) };
}

// ---------- the day (UTC) ----------
export const setDay = (dir, day) => writeWhole(path.join(dir, 'day.txt'), `${day}\n`);
export const dayOf = (dir, more = {}) => ({ CITY_STARTER_DAY_FILE: path.join(dir, 'day.txt'), ...more });

// ---------- something happens at the very moment a call arrives ----------
// The City helper the driver gets: the first call of `cmd` writes `trapped.json`, then `write` ({ file, json }: NOW and
// LATER in the JSON become times), then goes to the City (unless `swallow`), and waits `sleepMs` before it answers.
export function trap(dir, cmd, { write = null, swallow = false, sleepMs = 0 } = {}) {
  const f = path.join(dir, 'trap-helper.mjs');
  fs.writeFileSync(f, `import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const a = process.argv.slice(2); const flag = ${show(path.join(dir, 'trapped.json'))}; const w = ${show(write)};
let mine = false;
if (a[0] === ${show(cmd)} && !fs.existsSync(flag)) {
  mine = true;
  if (w) {
    fs.mkdirSync(path.dirname(w.file), { recursive: true });
    const text = JSON.stringify(w.json).replaceAll('NOW', new Date().toISOString()).replaceAll('LATER', new Date(Date.now() + 1200e3).toISOString());
    fs.writeFileSync(w.file + '.tmp', text); fs.renameSync(w.file + '.tmp', w.file);
  }
  fs.writeFileSync(flag + '.tmp', JSON.stringify({ t: Date.now(), args: a })); fs.renameSync(flag + '.tmp', flag);
}
const r = mine && ${swallow} ? { status: 1, stderr: '502 Bad Gateway\\n' } : spawnSync(process.execPath, [${show(WRAP)}, ...a], { encoding: 'utf8' });
if (mine) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ${sleepMs});
process.stdout.write(r.stdout || ''); process.stderr.write(r.stderr || ''); process.exitCode = r.status ?? 1;
`);
  return { MCITY_HELPER: f };
}
export const trapped = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'trapped.json'), 'utf8')); } catch { return null; } };
export const BACK = (dir) => ({ file: path.join(dir, 'focus', '20261216T000000000-bacc.json'), json: { v: 1, id: '20261216T000000000-bacc', kind: 'back', at: 'NOW' } });
export const HOLD = (dir) => ({ file: path.join(dir, 'holds', 'race.json'), json: { by: 'race', at: 'NOW', until: 'LATER' } });

export const statusSays = async (dir) => (await type(dir, 'status')).out;
export const nothingSent = (dir, t, what) => { const s = sentIn(since(dir, t)); assert(s.length === 0, `${what}: sent ${brief(s)}`); };
export const good = (dir, cmd) => callsOf(dir).filter((c) => c.cmd === cmd && c.code === 0);
