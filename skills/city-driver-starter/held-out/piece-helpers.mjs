// Shared helpers for the pieces-*.test.mjs files (0.7.0): test pieces written as
// small texts, a folder with every program next to driver.mjs, and what a piece
// was told, what the driver wrote and what reached the City. No script source was read.
//
// A test piece writes what it saw to out-<name>.jsonl in the driver's folder by
// itself (a piece is a program, not a prisoner), so no test leans on the
// driver's own words about it. What was spent is always read from the calls that
// reached the fake City and from its bag.
import fs from 'node:fs';
import path from 'node:path';
import { SCRIPTS, readJsonl, logOf, assert, brief, waitFor, sleep } from './lib.mjs';
import { show, short, buyer, since, sentIn, type, writeWhole, worldOf } from './request-helpers.mjs';
import { folder, live, shop } from './spend-helpers.mjs';

// ---------- the City of these tests ----------
export const STAND = shop('Salve Stand', 'salve', 10);
export const WOOD = buyer('Wood Buyer', 'log', 5, 4);
export const MOTH = { id: 'a-2', name: 'Moth', canSpeak: true, isOpenToTalk: true };
export const offerOf = (offerId, give, n, want, m) => ({ offerId, makerAgentId: 'a-2', giveItemId: give, giveQuantity: n, wantItemId: want, wantQuantity: m });
export const recipe = (recipeId, needs, makes = { plank: 1 }) => ({ recipeId, skill: 'crafting', requiredLevel: 1, inputs: Object.entries(needs).map(([itemId, quantity]) => ({ itemId, quantity })), outputs: Object.entries(makes).map(([itemId, quantity]) => ({ itemId, quantity })), workTicks: 8 });
export const grave = (fee, source = 'grave') => ({ death: { recovery: [{ source, position: { spaceId: 'forest', x: 34, y: 60 }, fee, remainingMs: 900000, items: [{ itemId: 'hammer', quantity: 1, unitValue: 1 }], recoverableItemIds: ['hammer'], failureReason: null }] }, graveFee: fee });

// ---------- a test piece ----------
// ask:   'once' (at the first look), 'always', 'never', or the body of wantsTurn(eyes).
// want:  fields laid over the request (seconds, may, about, ...).
// turn:  the body of takeTurn(turn). `calls`: argument lists as text, done one after the other.
// Inside both bodies: say(key, value) writes a line, rest(ms) sleeps without a call to the driver, city(fn) changes the
// fake City's world, flag(name) is there when the test put it; inside takeTurn also act(...args) = turn.do, told and written down.
const DONE = "{ v: 1, done: true, why: 'nothing left to do' }";
export function pieceText(dir, name, { card = {}, ask = 'once', want = {}, turn = '', calls = null, back = DONE, check = null, top = '' } = {}) {
  const c = { standard: 'agent-piece/0', name, version: '0.1.0', ships: 'off', does: 'a test piece', needs: [], canUse: [], may: ['trade'], gives: [], spends: ['crystal', 'items'], risks: [], settings: {}, ...card };
  const request = `{ v: 1, may: ${show(c.may)}, seconds: 60, why: 'a test', goodUntil: eyes.now() + 300000, ...${show(want)} }`;
  const looks = { never: 'return null;', always: `return ${request};`, once: `if (wrote('asked')) return null; say('asked'); return ${request};` }[ask] ?? ask;
  const body = calls ? calls.map((a) => `await act(${a});`).join('\n    ') : turn;
  return `import fs from 'node:fs';
const DIR = ${show(dir)}; const OUT = DIR + '/out-${name}.jsonl';
const plain = (v) => { try { const s = JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? x + 'n' : typeof x === 'function' ? 'function' : typeof x === 'symbol' ? 'symbol' : x)); return s === undefined ? null : JSON.parse(s); } catch (e) { return 'not plain: ' + e.message; } };
const say = (k, v) => fs.appendFileSync(OUT, JSON.stringify({ t: Date.now(), k, v: plain(v) }) + '\\n');
const wrote = (k) => { try { return fs.readFileSync(OUT, 'utf8').split('\\n').filter(Boolean).some((l) => JSON.parse(l).k === k); } catch { return false; } };
const rest = (ms) => new Promise((r) => setTimeout(r, ms));
const flag = (n) => fs.existsSync(DIR + '/flag-' + n);
const city = (fn) => { const f = DIR + '/world.json'; for (let i = 0; ; i++) { try { const w = JSON.parse(fs.readFileSync(f, 'utf8')); fn(w); fs.writeFileSync(f + '.p', JSON.stringify(w)); fs.renameSync(f + '.p', f); return; } catch (e) { if (i > 50) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10); } } };
const word = (x) => { try { return typeof x === 'string' ? JSON.stringify(x) : Array.isArray(x) || (x && typeof x === 'object') ? JSON.stringify(x) : String(x); } catch { return typeof x; } };
${top}
export const piece = ${show(c)};
${check ? `export function checkSettings(settings) { ${check} }\n` : ''}export async function wantsTurn(eyes) {
  say('look');
  ${looks}
}
export async function takeTurn(turn) {
  say('start', { until: turn.until, may: turn.may, about: turn.about, watch: turn.watch, me: turn.me, settings: turn.settings, memory: turn.memory });
  const act = async (...a) => { let r; try { r = await turn.do(...a); } catch (e) { r = { threw: String(e && e.message || e) }; } say('did', { a: a.map(word).join(' '), r }); return r; };
  try {
    ${body}
  } finally { say('end'); }
  return ${back};
}
`;
}

// ---------- the folder ----------
export const pieceDir = (dir, name) => path.join(dir, 'pieces', name);
export const putPiece = (dir, name, opts = {}) => writeWhole(path.join(pieceDir(dir, name), 'piece.mjs'), opts.raw ?? pieceText(dir, name, opts));
// Every program next to driver.mjs, the way an owner gets them; not the self-tests and not the fake City.
export function copyPrograms(dir) {
  for (const n of fs.readdirSync(SCRIPTS)) if (n.endsWith('.mjs') && !/selftest|^fake-city/.test(n)) fs.copyFileSync(path.join(SCRIPTS, n), path.join(dir, n));
}
export const LIVE = { step: 'live', minutesPerHour: 60, crystalPerDay: 1000 };
export const PLENTY = { crystalFloor: 0, crystalPerDay: 100000 };
// pieces: { name: { entry, ...opts of pieceText } }. `entry` is laid over LIVE; `entry: null` = not named in driver.json.
export function panel({ pieces = {}, over = {}, config = {}, rules = {} } = {}) {
  const dir = folder({
    over: { items: { crystal: 500, log: 50 }, merchants: [STAND, WOOD], people: [MOTH], foodItemIds: ['noodles'], ...over },
    config: { spend: PLENTY, ...config, pieces: Object.fromEntries(Object.entries(pieces).filter(([, p]) => p.entry !== null).map(([n, p]) => [n, p.bare ?? { ...LIVE, ...p.entry }])) },
    rules,
  });
  copyPrograms(dir);
  for (const [n, p] of Object.entries(pieces)) putPiece(dir, n, p);
  return dir;
}
export const FAST = { CITY_STARTER_PIECE_LOOK_SECONDS: '1', CITY_STARTER_PIECE_AGAIN_SECONDS: '2' };
// A driver that keeps running in `dir`, with short waits for pieces. Always ends it. A failure shows what the pieces saw.
export async function on(dir, fn, { env = {}, ...opts } = {}) {
  try { return await live(dir, fn, { env: { ...FAST, ...env }, ...opts }); } catch (e) {
    const names = fs.readdirSync(dir).map((n) => /^out-(.*)\.jsonl$/.exec(n)?.[1]).filter(Boolean);
    const told = names.map((n) => `${n}: ${outs(dir, n).slice(-4).map((l) => `${l.k} ${short(show(l.v), 160)}`).join(', ')}`).join(' / ') || 'no piece wrote a line';
    throw new Error(`${e.message}\n       pieces: ${short(show(piecesOf(dir)), 500)}\n       ${told}`);
  }
}
// Pieces that have surely asked before one of them is chosen (pieces.md: "Of those that have asked, the first one in your
// list goes first"). HOLDER stands last in the list and has its turn while the others ask; allAsked lets it go after that.
// asksOnGo is the ask of the others: nothing before the flag `go`, then a request at every look, for one turn or for ever.
export const asksOnGo = (seconds, { always = false } = {}) => `if (!flag('go')${always ? '' : " || wrote('start')"}) return null; say('asked'); return { v: 1, may: ['trade'], seconds: ${seconds}, why: 'x', goodUntil: eyes.now() + 300000 };`;
export const HOLDER = { card: { may: ['talk'], spends: [] }, want: { seconds: 240 }, turn: "say('in'); while (!turn.over() && !flag('free')) await turn.wait(1);" };
export async function allAsked(dir, names) {
  await saw(dir, 'holder', 'in'); put(dir, 'go');
  for (const n of names) await saw(dir, n, 'asked');
  await sleep(2500); // the answer is on its way to the driver when the piece has written its line
  assert(names.every((n) => outs(dir, n, 'start').length === 0) && outs(dir, 'holder', 'end').length === 0, 'setup: a turn began, or the holder let go, before all had asked');
  put(dir, 'free');
}
export const put = (dir, name) => fs.writeFileSync(path.join(dir, `flag-${name}`), '');
export const cfgOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'driver.json'), 'utf8'));
export const writeCfg = (dir, c) => writeWhole(path.join(dir, 'driver.json'), JSON.stringify(c, null, 2));
export const setEntry = (dir, name, patch) => { const c = cfgOf(dir); c.pieces[name] = { ...c.pieces[name], ...patch }; writeCfg(dir, c); };

// ---------- what the piece saw ----------
export const outs = (dir, name, k = null, t = 0) => readJsonl(path.join(dir, `out-${name}.jsonl`)).filter((l) => l.t > t && (!k || l.k === k));
export const saw = (dir, name, k, { n = 1, t = 0, ms = 60000 } = {}) => waitFor(() => { const l = outs(dir, name, k, t); return l.length >= n && l; }, ms, `${n} line(s) "${k}" of the piece ${name}`);
export const ended = (dir, name, opts) => saw(dir, name, 'end', { ms: 90000, ...opts });
export const dids = (dir, name, t = 0) => outs(dir, name, 'did', t).map((l) => ({ t: l.t, a: l.v.a, r: l.v.r ?? {} }));
export const answers = (dir, name) => dids(dir, name).map((d) => `${d.a} -> ${d.r.threw ? `threw ${d.r.threw}` : `${d.r.status}${d.r.code ? ` ${d.r.code}` : ''}`}`).join(' | ') || 'nothing done';
// The answers one by one: 'confirmed', 'failed', 'unknown', 'watch', or the code of a refusal.
export const verdicts = (dir, name) => dids(dir, name).map((d) => (d.r.status === 'refused' ? d.r.code : d.r.status ?? `threw ${d.r.threw}`));
export const same = (got, want, what) => assert(show(got) === show(want), `${what}: ${show(got)}, want ${show(want)}`);

// ---------- what the driver wrote ----------
export const turnsOf = (dir, name) => readJsonl(path.join(pieceDir(dir, name), 'turns.jsonl'));
export const turnLines = (dir, name, n = 1, ms = 30000) => waitFor(() => { const l = turnsOf(dir, name); return l.length >= n && l; }, ms, `${n} line(s) in pieces/${name}/turns.jsonl (there: ${turnsOf(dir, name).length})`);
const jsonOf = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
export const statusOf = (dir) => jsonOf(path.join(dir, 'status.json'));
export const piecesOf = (dir) => statusOf(dir)?.pieces ?? null;
export const pieceOf = (dir, name) => { const l = piecesOf(dir); return Array.isArray(l) ? l.find((p) => p.name === name) ?? null : null; };
export const isState = (dir, name, state, ms = 60000) => waitFor(() => { const p = pieceOf(dir, name); return p && [].concat(state).includes(p.state) && p; }, ms, `status.json to show ${name} as "${state}"`);
export const trippedOf = (dir, name) => jsonOf(path.join(pieceDir(dir, name), 'TRIPPED.json'));
export const pieceEvents = (dir, name, event) => logOf(dir).filter((l) => l.event === event && l.piece === name);
export const spendText = (dir) => { try { return fs.readFileSync(path.join(dir, '.spend.json'), 'utf8'); } catch { return ''; } };

// ---------- what reached the City ----------
// The plan of these tests only gathers, so everything but this comes from a piece.
const DRIVERS_OWN = ['connect', 'disconnect', 'heartbeat', 'stop-work', 'gather', 'eat', 'work'];
export const byPieces = (dir, t = 0) => sentIn(since(dir, t)).filter((c) => !DRIVERS_OWN.includes(c.cmd) && !['agents', 'navigation-options', 'resources', 'trade-offers', 'threads', 'thread', 'recent-events', 'live-events'].includes(c.cmd));
export const reached = (dir, cmd, t = 0) => since(dir, t).filter((c) => c.cmd === cmd);
export const lines = (calls) => calls.map((c) => c.args.join(' '));
export const crystal = (dir) => worldOf(dir).items.crystal;
export const bagOf = (dir) => worldOf(dir).items;
export const nothingFrom = (dir, what, t = 0) => { const s = byPieces(dir, t); assert(s.length === 0, `${what}: reached the City: ${brief(s)}`); };
// The plan goes on: a gather that starts after `t`.
export const goesOn = (dir, t = Date.now()) => waitFor(() => since(dir, t).some((c) => c.cmd === 'gather'), 60000, 'the plan to go on (a gather)');
export const looksAfter = async (dir, name, t, ms = 60000) => saw(dir, name, 'look', { t, ms });

// One piece, one turn, a list of calls: the usual shape of a money test. Returns the folder after the turn; the driver has ended.
export async function oneTurn({ name = 'stocker', piece = {}, entry = {}, env = {}, after = null, ms = 120000, ...rest }, calls = null) {
  const dir = panel({ pieces: { [name]: { entry, ...(calls ? { calls } : {}), ...piece, want: { seconds: 300, ...piece.want } } }, ...rest });
  await on(dir, async (p) => { await ended(dir, name, { ms }); await turnLines(dir, name); if (after) await after(dir, p); }, { env });
  return dir;
}
export const BUY = "'trade', 'Salve Stand', 'crystal', 10";
export const typed = (dir, line, opts) => type(dir, line, opts);
export { show, short, sleep, waitFor, assert };
