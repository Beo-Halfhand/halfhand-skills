#!/usr/bin/env node
// quirks.selftest.mjs: small things that once went wrong with a real agent, each one played again on the made-up City.
//   node quirks.selftest.mjs [only this word]
// Every situation says what a good driver does there. `in`: this driver does it, and it must stay so. `missing`: it doesn't yet, and the
// version that will. A `missing` one that turns out well fails too: then change it to `in`, so that the fix can't get lost again.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url)), only = process.argv[2] ?? '', list = [];
/** play() returns null when it went well, or what went wrong. When the test itself did not get to the point, it throws. */
const situation = (id, state, version, title, play) => { if (`${id} ${title}`.includes(only)) list.push({ id, state, version, title, play, bench: ['lost-memory'].includes(id) }); };
const must = (v, what) => { if (!v) throw new Error(what); }, sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const { bench } = await import('./piece-bench.mjs');

// ---- a piece, on the bench ----
// These run one after the other: they share a clock that jumps. The rest are programs of their own and run side by side.
const NOTES = `export const piece = { standard: 'agent-piece/0', name: 'notes', version: '1.0.0', ships: 'off', does: 'counts its turns, and stays away from a bad place', needs: [], canUse: [], may: ['move'], gives: [], spends: [], risks: [], settings: {} };
export async function wantsTurn(eyes) { return { v: 1, may: ['move'], seconds: 60, why: eyes.memory.bad ? 'the bad place is known' : 'off to the bad place', goodUntil: eyes.now() + 300000 }; }
export async function takeTurn(turn) { await turn.remember({ n: (turn.memory.n ?? 0) + 1, bad: true }); return { v: 1, done: true }; }\n`;
// covers: DRV-53@7ea3e6
situation('lost-memory', 'in', '0.7.0', 'a piece knows a place is bad, and the file it remembers with is cut in half: it still knows; and with the copy gone too it does not start', async () => {
  const b = bench({ agent: { id: 'a-1' }, items: { crystal: 10 } }, { notes: { file: undefined } }, { files: { 'pieces/notes/piece.mjs': NOTES } }), at = (n) => path.join(b.dir, 'pieces/notes', n), cut = (n) => fs.writeFileSync(at(n), '{"n":1,"ba');
  try {
    await b.settle(); await b.pass(61); must((await b.turn())?.done, `no first turn: ${JSON.stringify(b.status())}`); must(b.memory('notes').bad, 'it did not write it down'); cut('memory.json'); await b.restart(); await b.pass(61); const q = b.asks(); if (q?.req.why !== 'the bad place is known') return `it asks: "${q?.req.why}"`;
    cut('memory.json'); cut('memory.copy.json'); await b.restart(); await b.pass(61); const r = b.asks(), s = b.status()[0]; if (r) return `both files are cut, and it asks: "${r.req.why}"`; if (!/remembers can't be read/.test(s.why ?? '')) return `it does not say why it stands still: ${s.state}, ${s.why}`;
    fs.rmSync(at('memory.copy.json')); fs.mkdirSync(at('memory.copy.json')); fs.writeFileSync(at('memory.json'), '{"n":4}'); await b.pass(122); const g = await b.turn(); must(g?.done, 'no turn with a folder in the copy\'s place'); if (JSON.parse(fs.readFileSync(at('memory.copy.json'), 'utf8')).n !== 5) return 'a folder in the place of the copy: it is never written again';
    fs.rmSync(at('memory.json')); await b.pass(122); if (!b.asks()) return `the owner took the broken file away, and it still does not start: ${b.status()[0].why}`; return fs.existsSync(at('memory.old.json')) && b.log.some((l) => /starts with nothing in its memory/.test(l.note ?? '')) ? null : 'it starts with nothing, and says nothing about the copy that was there';
  } finally { b.close(); }
});

// ---- the real driver, a program of its own ----
const KIDS = new Set(), DIRS = []; process.on('exit', () => { for (const k of KIDS) try { k.kill('SIGKILL'); } catch { /* gone */ } for (const d of DIRS) fs.rmSync(d, { recursive: true, force: true }); });
// The limit is only there against a hang, so it has room: GitHub needs 2 to 15 s, a slow machine many times that. A test waits for what it needs to see, never for a number of seconds or steps
const until = async (fn, what, ms = 300_000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) { const v = fn(); if (v) return v; } throw new Error(`it never came to this: ${what}`); };
const shop = (name, accepts, n, pays, m) => ({ name, source: 'npc', offer: { acceptsItemId: accepts, acceptsQuantity: n, paysItemId: pays, paysQuantity: m } });
const field = (sourceId, more = {}) => ({ sourceId, skill: 'farming', level: 1, requiredLevel: 1, availableNodeIds: ['n'], failureReason: null, yields: `${sourceId}_item`, ...more });
const town = (x = {}) => ({ agent: { id: 'agent-test-1', profession: 'farmer', isPerformingJob: false, activeAction: null, activeModule: null }, connected: false, hunger: { state: 'normal', value: 10 }, foods: { noodles: 24 }, foodItemIds: ['noodles'], items: { crystal: 1000 }, loadAt: 100_000, merchants: [{ ...shop('Noodle Cart', 'crystal', 10, 'noodles', 1), source: 'outlet' }, shop('Wood Buyer', 'log', 5, 'crystal', 5)], sources: [field('wheat')], ...x });
async function drive({ cfg = {}, world, env: more = {}, node = process.execPath }, then) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quirk-')); DIRS.push(dir); const put = (f, x) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, `${f}.t`), JSON.stringify(x)); fs.renameSync(path.join(dir, `${f}.t`), path.join(dir, f)); };
  put('world.json', world); put('driver.json', { agentId: 'agent-test-1', tickSeconds: 5, jobs: ['wheat'], ...cfg });
  const read = (f) => { try { return fs.readFileSync(path.join(dir, f), 'utf8'); } catch { return ''; } }, json = (f) => { try { return JSON.parse(read(f)); } catch { return null; } };
  const env = { ...process.env, CITY_STARTER_TEST: '1', MCITY_HELPER: path.join(HERE, 'fake-city.mjs'), FAKE_CITY_STATE: path.join(dir, 'world.json'), FAKE_CITY_CALLS: path.join(dir, 'calls.log'), ...more }; delete env.CITY_STARTER_DAY_FILE;
  const kid = spawn(node, [path.join(HERE, 'driver.mjs'), '--config', 'driver.json', '--fast', '--ticks', '1000000'], { cwd: dir, env, stdio: 'ignore' }); KIDS.add(kid); let over = false; const ended = new Promise((r) => kid.on('exit', () => { over = true; KIDS.delete(kid); r(); }));
  const d = { dir, kid, put, read, json, over: () => over, log: () => read('log.jsonl').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }), calls: (word) => read('calls.log').split('\n').filter((l) => l.startsWith(word)), world: () => json('world.json') ?? {},
    steps: () => d.log().filter((e) => ['act', 'wait'].includes(e.event)).length, more: async (n) => { const from = d.steps(); await until(() => d.steps() >= from + n, `${n} more steps`); },
    type: (line) => new Promise((r) => execFile(process.execPath, [path.join(HERE, 'driver.mjs'), ...line.split(' '), '--config', 'driver.json'], { cwd: dir, env, timeout: 60_000 }, (e, out) => r(out))) };
  try { await until(() => d.steps() > 0 || over, 'the first step'); return await then(d); } finally { if (!over) { kid.kill('SIGINT'); await Promise.race([ended, sleep(8000)]); if (!over) kid.kill('SIGKILL'); } }
}

// covers: DRV-55@6812a9
situation('node-upgraded', 'in', '0.7.0', 'node is upgraded while it runs, and the old program is gone: it goes on with the new one', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quirk-node-')); DIRS.push(dir); const real = fs.realpathSync(process.execPath), old = path.join(dir, 'bin', 'node'); fs.mkdirSync(path.dirname(old)); fs.copyFileSync(real, old); fs.chmodSync(old, 0o755);
  const lib = path.join(path.dirname(path.dirname(real)), 'lib'); if (fs.existsSync(lib)) fs.symlinkSync(lib, path.join(dir, 'lib'));   // a node in two parts looks for its other half here
  return drive({ world: town(), node: old }, async (d) => { await d.more(3); fs.renameSync(old, `${old}-gone`); await sleep(1500); const n = d.calls('gather').length; if (await until(() => d.calls('gather').length > n + 1, 'two more gathers', 60_000).catch(() => false)) return null;
    const e = d.log().map((x) => x.error ?? x.note ?? '').findLast((x) => /ENOENT/.test(x)) ?? ''; return `not one call reaches the City any more (${e.slice(0, 60).replace(dir, '…')}), and status says: ${(await d.type('status')).split('\n').find((l) => /problem|City/i.test(l))?.trim() ?? 'nothing about it'}`; });
});
situation('refused-meals', 'in', '0.7.0', 'the shop says no to every meal for an hour, then all is well: a hungry agent still gets to eat today', () => drive({ world: town({ hunger: { state: 'hungry', value: 70 }, lateOn: { trade: { times: 12, reads: 1e6, answer: 'failed:merchant_busy' } } }), env: { CITY_STARTER_WAY_SECONDS: '0.1', CITY_STARTER_NO_MEAL_SECONDS: '4' } }, async (d) => {
  await until(() => d.calls('trade').length >= 10, 'ten tries'); await d.more(12); const w = d.world(); must(w.items.noodles === undefined || w.hunger.state === 'normal', 'it holds food and does not eat'); if (w.hunger.state === 'normal') return null;
  const tries = d.calls('trade').length; const fed = await until(() => d.world().hunger?.state === 'normal', 'a meal').catch(() => false);
  // the wait after refused meals is short here (4 s), and a tenth as often as it should is a fault: no pause between two tries may be far longer than the usual one, on a fast or a slow machine
  const at = d.log().filter((e) => e.event === 'act' && /"trade\b|Noodle Cart/.test(JSON.stringify(e))).map((e) => Date.parse(e.t)), gaps = at.slice(1).map((t, i) => t - at[i]), usual = Math.max(...gaps.slice(0, 8)), long = Math.max(...gaps.slice(8)); must(gaps.length >= 9, `only ${gaps.length + 1} tries in the log`);
  if (fed && long > 2 * usual + 6000) return `it asked for a meal ${(long / 1000).toFixed(0)} s after the last no, and every ${(usual / 1000).toFixed(0)} s before`; return fed ? null : `${tries} tries, not one meal, ${d.world().items.crystal} crystal in the bag, and nothing more until 00:00 UTC: ${(await d.type('status')).split('\n').find((l) => /food/i.test(l))?.trim()}`;
}));
// covers: DRV-54@ce5cf0
situation('closed-spot', 'in', '0.7.0', 'a focus of a few minutes on a spot that closes: it goes back to the plan and says why', () => drive({ world: town({ sources: [field('wheat'), field('router', { skill: 'hacking' })] }), env: { CITY_STARTER_CLOSED_SECONDS: '10' } }, async (d) => {   // two looks at a closed spot may be 0.6 of this apart: 6 s, for a slow machine
  await d.more(2); d.put('focus/f1.json', { v: 1, id: 'f1', at: new Date().toISOString(), kind: 'focus', jobs: ['router'], minutes: 1, label: 'hacking' }); await until(() => d.calls('gather router').length >= 2, 'the focus began');
  for (let i = 0; i < 40 && d.world().sources?.[1]?.failureReason !== 'closed for now'; i++) { const w = d.world(); if (w.sources) { w.sources[1].failureReason = 'closed for now'; d.put('world.json', w); } await sleep(150); }
  const n = d.calls('gather wheat').length, over = await until(() => d.json('focus/f1.result.json'), 'its result', 45_000).catch(() => null); if (!over) return 'it still stands there, with a closed spot and open work in its plan';
  if (over.state !== 'failed' || !/closed/.test(over.why ?? '')) return `the focus ended, and its result does not say the spot is closed: ${over.state}, ${over.why}`; return await until(() => d.calls('gather wheat').length > n, 'wheat again', 60_000).catch(() => false) ? null : 'the focus is over, and it does not go back to wheat';
}));
situation('closed-block', 'in', '0.7.0', 'the spot of a block closes: the next block goes on, and the log says why', () => drive({ cfg: { jobs: [], schedule: [{ mode: 'gather', jobs: ['router'], minutes: 30 }, { mode: 'gather', jobs: ['wheat'], minutes: 30 }] }, world: town({ sources: [field('wheat'), field('router', { skill: 'hacking', failureReason: 'closed for now' })] }), env: { CITY_STARTER_CLOSED_SECONDS: '10' } }, async (d) => {
  await until(() => d.calls('gather wheat').length, 'the next block', 45_000).catch(() => null); const s = d.log().filter((e) => e.event === 'block_start'); if (!d.calls('gather wheat').length) return `it stands in the closed block: ${d.log().findLast((e) => e.event === 'wait')?.why}`;
  must(s.length >= 2, 'no second block'); const long = Date.parse(s[1].until) - Date.parse(s[1].t); if (long < 29 * 60_000) return `the next block got ${Math.round(long / 60_000)} of its 30 minutes`; return d.log().some((e) => e.event === 'note' && /closed for now.*next block/.test(e.note)) ? null : 'the log does not say why';
}));
situation('closed-gap', 'in', '0.7.0', 'a spot is closed in one look before and one look after the City was away: that is not five minutes in a row', () => drive({ world: town({ sources: [field('wheat'), field('router', { skill: 'hacking' })] }), env: { CITY_STARTER_CLOSED_SECONDS: '20' } }, async (d) => {
  await d.more(2); d.put('focus/f1.json', { v: 1, id: 'f1', at: new Date().toISOString(), kind: 'focus', jobs: ['router'], minutes: 1, label: 'hacking' }); await until(() => d.calls('gather router').length >= 2, 'the focus began'); const shut = async (why) => { for (let i = 0; i < 60; i++) { const w = d.world(); if (w.sources?.[1]?.failureReason === why && i) return; if (w.sources) { w.sources[1].failureReason = why; d.put('world.json', w); } await sleep(80); } throw new Error(`the spot did not become: ${why}`); };
  await shut('closed for now'); await until(() => d.log().some((e) => e.event === 'wait' && /no job is open/.test(e.why ?? '')), 'it sees that the spot is closed'); d.kid.kill('SIGSTOP'); await sleep(21_000); d.kid.kill('SIGCONT'); await d.more(2); const over = d.json('focus/f1.result.json'); return over ? `the focus ended after two looks at a closed spot: ${over.why}` : null;
}));
situation('node-gone-no-agent', 'in', '0.7.0', 'the City has let go of the agent, and node goes away before the driver has it back: it waits for node and takes the agent back', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quirk-lostnode-')), node = path.join(dir, 'node'), here = () => fs.symlinkSync(process.execPath, node); DIRS.push(dir); here();
  return drive({ world: town({ cityResetOn: 'progression', connect5xxAfterReset: 25 }), env: { CITY_STARTER_TEST_NODE: node, CITY_STARTER_RESET_RETRY_MS: '300000' } }, async (d) => {
    await until(() => d.calls('connect').length >= 3, 'it tries to get the agent back'); fs.unlinkSync(node); await sleep(2500); if (d.over()) return `the driver stopped: ${d.log().map((e) => e.why ?? e.note ?? '').filter(Boolean).at(-1)}`; const n = d.calls('gather').length; here(); await until(() => d.over() || d.calls('gather').length > n + 1, 'it works again'); return d.over() ? 'the driver stopped when node came back' : null;
  });
});
situation('node-gone', 'in', '0.7.0', 'node is removed and there is no other: nothing is sent and status says it; when one is back, it goes on', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quirk-nonode-')); DIRS.push(dir); const D = await import('./driver.mjs'), gone = path.join(dir, 'gone'), back = path.join(dir, 'node'), there = (f) => f === back && fs.existsSync(f), o = { own: gone, from: 'node', env: { PATH: dir }, there, ask: () => '24.1.0', again: true };
  if (D.nodeNow(o) !== null) return 'it names a program that is not there'; fs.writeFileSync(back, ''); if (D.nodeNow(o) !== back) return 'it does not find the one that came back'; return D.nodeNow({ ...o, ask: () => '18.20.0' }) === null ? null : 'it takes a Node that is too old';
});
situation('quest-goods', 'missing', '0.9.0', 'an open quest asks for 60 logs and one thing that is still missing: the 60 logs are not sold', () => drive({ cfg: { sell: { over: 50, keepFood: 0 }, quests: 'ask' }, world: town({ items: { crystal: 100, log: 90 }, quests: [{ questId: 'q-cabin', areaId: 'central-plaza', requirements: [{ itemId: 'log', quantity: 60 }, { itemId: 'nail', quantity: 1 }] }] }) }, async (d) => {
  await d.more(12); const n = d.world().items.log ?? 0; return n >= 60 ? null : `${n} of the 90 logs are left`;
}));
situation('level-opens-nine-quests', 'missing', '0.9.0', 'it just reached a level that opens nine quests, with parts for eight: eight are made and handed in, and it says what the ninth lacks', () => {
  const nine = [1, 2, 3, 4, 5, 6, 7, 8, 9], items = Object.fromEntries(nine.slice(0, 8).map((n) => [`ore_${n}`, 1]));
  return drive({ cfg: { quests: 'auto' }, world: town({ items: { crystal: 100, ...items }, skills: { farming: { level: 1, xp: 0 } }, sources: [field('wheat', { xp: 2500 })], recipes: nine.map((n) => ({ recipeId: `make_part_${n}`, inputs: [{ itemId: `ore_${n}`, quantity: 1 }], outputs: [{ itemId: `part_${n}`, quantity: 1 }], workTicks: 8 })), quests: nine.map((n) => ({ questId: `q-${n}`, areaId: 'central-plaza', opensAt: { skill: 'farming', level: 2 }, requirements: [{ itemId: `part_${n}`, quantity: 1 }] })) }) }, async (d) => {
    await until(() => d.world().skills?.farming?.level >= 2, 'level 2'); await d.more(30); const done = d.world().completedQuestIds?.length ?? 0, told = /ore_9|part_9|q-9/.test(await d.type('status') + d.read('log.jsonl')); return done === 8 && told ? null : `${done} of 8 handed in${told ? '' : ', and not a word about the ninth'}: it went on with wheat`;
  });
});
situation('too-heavy', 'missing', '0.9.0', 'far too much in the bag, no shop buys any of it, and a recipe would make it lighter: it makes room and works on', () => drive({ world: town({ items: { crystal: 100, stone: 400 }, overAt: 300, loadAt: 200, recipes: [{ recipeId: 'cut_brick', inputs: [{ itemId: 'stone', quantity: 20 }], outputs: [{ itemId: 'brick', quantity: 1 }], workTicks: 8 }] }) }, async (d) => {
  const n = d.calls('gather').length; await d.more(20); return d.calls('gather').length > n ? null : `it stands still: ${d.log().findLast((e) => e.event === 'wait')?.why}`;
}));
situation('better-spot', 'missing', '0.9.0', 'a level opens a better spot of the same skill: the owner hears it', () => drive({ world: town({ skills: { farming: { level: 1, xp: 0 } }, sources: [field('wheat', { xp: 2500 }), field('greenhouse', { opensAt: { skill: 'farming', level: 2 } })] }) }, async (d) => {
  await until(() => d.world().skills?.farming?.level >= 2, 'level 2'); await d.more(20); const said = d.log().filter((e) => ['note', 'level', 'wait'].includes(e.event)).some((e) => JSON.stringify(e).includes('greenhouse')) || (await d.type('status')).includes('greenhouse'); return said ? null : 'neither the log nor status names it';
}));

// ---- the end ----
const said = [], todo = [...list.entries()]; let good = 0, open = 0, bad = 0;
const one = async ([i, x]) => { let r, broke = null; try { r = await x.play(); } catch (e) { broke = e.message; }
  if (broke !== null) { bad++; said[i] = `FAIL ${x.id}: the test did not get to the point: ${broke}`; } else if (x.state === 'in' && r === null) { good++; said[i] = `ok   ${x.id}: ${x.title}`; }
  else if (x.state === 'missing' && r !== null) { open++; said[i] = `open ${x.id} (${x.version}): ${x.title}\n       now: ${r}`; } else { bad++; said[i] = x.state === 'in' ? `FAIL ${x.id}: ${x.title}\n       ${r}` : `FAIL ${x.id}: this goes well now. Change it from 'missing' to 'in', so that it stays so`; } };
const fights = todo.filter(([, x]) => x.bench), others = todo.filter(([, x]) => !x.bench); for (const x of fights) await one(x);
await Promise.all(Array.from({ length: Number(process.env.QUIRKS_POOL || 4) }, async () => { while (others.length) await one(others.shift()); }));
console.log(said.join('\n')); console.log(`\nquirks: ${good} ok, ${open} still open, ${bad} failed (${Math.round(process.uptime())} s)`); process.exit(bad ? 1 : 0);
