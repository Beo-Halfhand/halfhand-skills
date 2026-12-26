// Held-out tests: what a piece remembers when its file is broken (0.7.0, DRV-53).
//
// Written from README DRV-53, with DRV-46 and DRV-47 where they meet, and references/pieces.md. No script source was read.
// The two file names are the ones on the page: `memory.json` and `memory.copy.json`, in the piece's folder. A test piece
// writes down what it is given as its memory at every look, and saves a number one higher, so a memory that was read as
// empty shows as a number that starts again at 1. A `memory.json` that is gone means nothing in its memory (`memory.old.json`).
// covers: DRV-53@7ea3e6
import fs from 'node:fs';
import path from 'node:path';
import { assert, waitFor, sleep, logOf } from './lib.mjs';
import { show, short, type, does, writeHold, dropHold, letGo, connects } from './request-helpers.mjs';
import { panel, on, pieceDir, outs, saw, same, pieceOf, isState, goesOn, trippedOf, put } from './piece-helpers.mjs';

export const tests = [];
const t = (name, fn) => tests.push({ ids: ['DRV-53'], name, fn });

const file = (dir, n = 'memory.json') => path.join(pieceDir(dir, 'stocker'), n);
const COPY = 'memory.copy.json'; const OLD = 'memory.old.json';
const text = (dir, n) => { try { return fs.readFileSync(file(dir, n), 'utf8'); } catch { return null; } };
const num = (dir, n) => { try { return JSON.parse(text(dir, n)).n; } catch { return null; } };
// Counts at every look, as long as the test has not put the flag `quiet`.
const COUNT = "say('memory', eyes.memory); if (!flag('quiet')) await eyes.remember({ n: Number((eyes.memory || {}).n || 0) + 1, words: 'keep me' }); return null;";
const counter = (more = {}) => panel({ pieces: { stocker: { ask: COUNT, ...more }, other: { ask: "say('look'); return null;" } } });
const mem = (dir, t0 = 0) => outs(dir, 'stocker', 'memory', t0).map((l) => l.v?.n ?? null);
// One run in which it counts to `n` at least; the driver has ended after it. Returns the number that was saved last.
async function counted(dir, n = 4) { await on(dir, async () => { await waitFor(() => (num(dir) ?? 0) >= n, 60000, `memory.json to say ${n}`); }); const k = num(dir); assert(k >= n && num(dir, COPY) !== null, `setup: memory.json ${show(text(dir))}, the copy ${show(text(dir, COPY))}`); return k; }
const drop = (f) => fs.rmSync(f, { recursive: true, force: true });
const BREAK = {
  'cut off': (f) => fs.writeFileSync(f, fs.readFileSync(f).subarray(0, 7)), empty: (f) => fs.writeFileSync(f, ''), zeros: (f) => fs.writeFileSync(f, Buffer.alloc(60)), 'not JSON': (f) => fs.writeFileSync(f, 'n = 5\n'),
  'two texts in one': (f) => fs.writeFileSync(f, `${fs.readFileSync(f)}${fs.readFileSync(f)}`), 'a file nobody may read': (f) => fs.chmodSync(f, 0o000),
};
const FOLDER = (f) => { drop(f); fs.mkdirSync(f); }; // a folder with its name
// JSON, but no memory: `remember` saves an object. Reading one of these as empty is what the line forbids.
const ODD = { null: (f) => fs.writeFileSync(f, 'null'), 'a list': (f) => fs.writeFileSync(f, '[]'), 'a text': (f) => fs.writeFileSync(f, '"n"'), 'a number': (f) => fs.writeFileSync(f, '5') };
const several = async (list, fn, wide = 4) => { const bad = []; const todo = Object.entries(list); await Promise.all(Array.from({ length: wide }, async () => { while (todo.length) { const [k, v] = todo.shift(); try { await fn(v, k); } catch (e) { bad.push(`${k}: ${e.message}`); } } })); assert(bad.length === 0, `${bad.length} of ${Object.keys(list).length}: ${bad.join('\n       ')}`); };

t('each save writes memory.json and the same text to memory.copy.json; after a restart the piece goes on from it', async () => {
  const dir = counter(); const k = await counted(dir); assert(text(dir) === text(dir, COPY), `memory.json ${show(text(dir))}, the copy ${show(text(dir, COPY))}`); same(JSON.parse(text(dir)), { n: k, words: 'keep me' }, 'memory.json');
  const n = Date.now(); await on(dir, async () => { const [l] = await saw(dir, 'stocker', 'memory', { t: n }); same(l.v, { n: k, words: 'keep me' }, 'its memory after a restart'); });
});
t('memory.json is broken between two runs (cut off, empty, zeros, not JSON, two texts in one, a file nobody may read, JSON that is no memory): the piece gets the copy, never an empty memory, and memory.json is whole again', () => several({ ...BREAK, ...ODD }, async (spoil) => {
  const dir = counter(); const k = await counted(dir); put(dir, 'quiet'); spoil(file(dir)); const n = Date.now();
  await on(dir, async () => { await saw(dir, 'stocker', 'memory', { t: n, n: 2 }); assert(mem(dir, n).every((x) => x === k), `it was given ${show(outs(dir, 'stocker', 'memory', n).map((l) => l.v))}, want n ${k}`); await waitFor(() => num(dir) === k, 20000, `the copy to be put in the place of memory.json (now ${show(text(dir))})`); });
}));
t('only the copy is broken or gone, or older than the first: memory.json is used, not the copy; the next save makes the copy whole', () => several({ ...BREAK, gone: drop, older: (f) => fs.writeFileSync(f, '{"n":1,"words":"old"}\n') }, async (spoil) => {
  const dir = counter(); const k = await counted(dir); spoil(file(dir, COPY)); const n = Date.now();
  await on(dir, async () => { await saw(dir, 'stocker', 'memory', { t: n, n: 3 }); assert(mem(dir, n)[0] === k, `it was given ${show(outs(dir, 'stocker', 'memory', n)[0].v)}, want n ${k}`); assert(mem(dir, n).every((x, i, l) => !i || x >= l[i - 1]), `its memory went back: ${mem(dir, n).join(', ')}`); });
  assert(text(dir) === text(dir, COPY), `the copy is now ${show(text(dir, COPY))}, memory.json ${show(text(dir))}`);
}));
t('a folder stands where memory.json, or the copy, should be: the piece gets what it saved last, never an empty memory; new saves are remembered over a restart', () => several({ first: 'memory.json', copy: COPY }, async (which) => {
  const dir = counter(); const k = await counted(dir); FOLDER(file(dir, which)); let n = Date.now(); await on(dir, async () => { await saw(dir, 'stocker', 'memory', { t: n, n: 5 }); }); const l = mem(dir, n); assert(l[0] === k && l.at(-1) >= k + 3, `it was given ${show(l)}, want ${k} and then more`);
  n = Date.now(); await on(dir, async () => { await saw(dir, 'stocker', 'memory', { t: n }); }); assert(mem(dir, n)[0] >= l.at(-1), `after a restart it was given ${mem(dir, n)[0]}, and it had been at ${l.at(-1)}`);
}));
t('a folder stands where memory.json, or the copy, should be: the copy is put in its place, and each save writes both files again', () => several({ first: 'memory.json', copy: COPY }, async (which) => {
  const dir = counter(); await counted(dir); FOLDER(file(dir, which)); const n = Date.now(); await on(dir, async () => { await saw(dir, 'stocker', 'memory', { t: n, n: 4 }); }); assert(text(dir) !== null && text(dir) === text(dir, COPY), `memory.json is ${show(text(dir))}, the copy ${show(text(dir, COPY))} (null: still a folder)`);
}));
t('neither can be read: no look and no turn, status says why, the plan and the other piece go on, no trip, and both files stay as they are, also over a restart; "piece stocker now" and a block of the plan give no turn either; the owner deletes memory.json: it starts with nothing in its memory', () => several({ 'cut off': [BREAK['cut off'], BREAK['cut off']], 'empty and not JSON': [BREAK.empty, BREAK['not JSON']], 'the copy is gone': [BREAK['not JSON'], drop], 'null and a list': [ODD.null, ODD['a list']] }, async ([one, two], what) => {
  const dir = counter({ turn: "say('turn');" }); await counted(dir); one(file(dir)); two(file(dir, COPY)); const was = [text(dir), text(dir, COPY)]; const n = Date.now();
  if (what === 'cut off') { const f = path.join(dir, 'driver.json'); const c = JSON.parse(fs.readFileSync(f)); fs.writeFileSync(f, JSON.stringify({ ...c, schedule: [{ name: 'shop', mode: 'piece', piece: 'stocker', minutes: 0.3 }, { name: 'woods', mode: 'gather', jobs: ['pine_logs'], minutes: 0.3 }] })); }
  for (const run of ['first', 'second']) await on(dir, async (_, t0) => {
    await saw(dir, 'other', 'look', { t: t0, n: 3 }); await goesOn(dir, t0); const p = pieceOf(dir, 'stocker'); assert(p && !['on', 'in a turn'].includes(p.state) && /memory/i.test(p.why ?? ''), `the ${run} run: its state is ${show(p)}, want one that is not on, with a why that names its memory`);
    if (run === 'first') { await type(dir, 'piece stocker now 0.05', { wait: 3 }); await does(dir, 'back'); }
    const s = (await type(dir, 'status')).out; assert(/memory\.json/.test(s), `status does not say why, and which file: ${short(s, 900)}`);
    assert(outs(dir, 'stocker', null, n).length === 0, `it ran: ${show(outs(dir, 'stocker', null, n)[0])}`); assert(!trippedOf(dir, 'stocker'), 'it tripped'); same([text(dir), text(dir, COPY)], was, 'the two files');
    if (run === 'second') { drop(file(dir)); const [l] = await saw(dir, 'stocker', 'memory', { t: n }); same(l.v ?? {}, {}, 'its memory after memory.json was deleted'); if (was[1] !== null) assert(text(dir, OLD) === was[1], `memory.old.json is ${show(text(dir, OLD))}, want what the copy was`); await waitFor(() => num(dir) >= 2 && text(dir) === text(dir, COPY), 30000, 'both files to be written again'); }
  });
}));
t('the owner deletes the broken memory.json while no driver runs, and the broken copy stays: it starts with nothing in its memory, and saves again', async () => {
  const dir = counter(); await counted(dir); BREAK['cut off'](file(dir, COPY)); drop(file(dir)); const n = Date.now();
  await on(dir, async () => { const [l] = await saw(dir, 'stocker', 'memory', { t: n }); same(l.v ?? {}, {}, 'its memory'); await waitFor(() => num(dir) >= 2 && num(dir, COPY) >= 1, 30000, 'both files to be written again'); });
});
t('memory.json is gone and the copy is good (thrown away between two runs, or while the piece is off): it starts with nothing in its memory, the log says so, and the copy is kept as memory.old.json; a second time too; a new piece has no memory.old.json', () => several({ 'between two runs': 0, 'while it is off': 0 }, async (_, how) => {
  const dir = counter(); await counted(dir); assert(text(dir, OLD) === null, 'a memory.old.json without a reason');
  for (const turn of ['once', 'twice']) {
    const was = text(dir, COPY); const check = async (n) => { const [l] = await saw(dir, 'stocker', 'memory', { t: n }); same(l.v ?? {}, {}, `its memory (${turn})`); assert(text(dir, OLD) === was, `memory.old.json is ${show(text(dir, OLD))}, want ${show(was)} (${turn})`); assert(logOf(dir).some((x) => Date.parse(x.t) >= n && /stocker/.test(show(x)) && /memory/i.test(show(x))), `the log does not say it (${turn})`); await waitFor(() => num(dir) >= 4, 60000, 'new saves'); };
    if (how === 'between two runs') { drop(file(dir)); const n = Date.now() - 1; await on(dir, () => check(n)); }
    else await on(dir, async () => { await saw(dir, 'other', 'look'); await does(dir, 'piece stocker off'); await isState(dir, 'stocker', 'off'); await sleep(1500); const w = text(dir, COPY); assert(w, 'setup: no copy'); drop(file(dir)); const n = Date.now() - 1; await does(dir, 'piece stocker live'); const [l] = await saw(dir, 'stocker', 'memory', { t: n }); same(l.v ?? {}, {}, `its memory (${turn})`); assert(text(dir, OLD) === w, `memory.old.json is ${show(text(dir, OLD))}, want ${show(w)} (${turn})`); await waitFor(() => num(dir) >= 4, 60000, 'new saves'); });
  }
}));
t('both break while the piece is off in a running driver (with a hold, and without): switched on again it gets no look and status says why; when only the copy was broken it goes on from memory.json', () => several({ off: 0, hold: 0 }, async (_, how) => {
  const dir = counter(); await on(dir, async () => {
    const off = async () => { await does(dir, 'piece stocker off'); await isState(dir, 'stocker', 'off'); await sleep(1500); };
    await waitFor(() => num(dir) >= 3, 60000, 'memory.json to say 3'); await off(); const k = num(dir);
    BREAK['not JSON'](file(dir, COPY)); let n = Date.now(); await does(dir, 'piece stocker live'); const [l] = await saw(dir, 'stocker', 'memory', { t: n }); assert(l.v?.n === k, `with only the copy broken it was given ${show(l.v)}, want n ${k}`);
    await off(); if (how === 'hold') await letGo(dir, 'race', writeHold(dir, 'race', 600000).at);
    BREAK['cut off'](file(dir)); BREAK.empty(file(dir, COPY)); n = Date.now(); const c = connects(dir).length; await does(dir, 'piece stocker live'); if (how === 'hold') { dropHold(dir, 'race'); await waitFor(() => connects(dir).length > c, 40000, 'the agent taken again'); }
    await goesOn(dir); await sleep(4000); assert(outs(dir, 'stocker', null, n).length === 0, `it ran with ${show(outs(dir, 'stocker', 'memory', n)[0]?.v)}`); assert(/memory\.json/.test((await type(dir, 'status')).out), 'status does not say why');
  });
}));
t('the driver is killed (SIGKILL) while the piece saves all the time, ten times over: the next driver never gives it an empty memory, or one older than the last save it was told of', async () => {
  const BUSY = "say('memory', eyes.memory); let n = Number((eyes.memory || {}).n || 0); for (let i = 0; i < 25; i++) { n += 1; await eyes.remember({ n, pad: 'x'.repeat(40000) }); say('saved', n); await rest(20 + Math.random() * 30); } return null;";
  const dir = panel({ pieces: { stocker: { ask: BUSY } } }); let last = 0;
  for (let i = 0; i < 10; i++) {
    const n = Date.now(); await on(dir, async (p) => { await saw(dir, 'stocker', 'saved', { t: n, n: 3 + i }); p.child.kill('SIGKILL'); await p.done; }, { ready: (t0) => outs(dir, 'stocker', 'saved', t0).length >= 1 });
    const got = outs(dir, 'stocker', 'memory', n)[0].v?.n ?? 0; if (i) assert(got >= last, `after kill ${i} it was given n ${got}; it had been told that ${last} was saved`); last = outs(dir, 'stocker', 'saved', n).at(-1).v;
  }
});
// The page does not name the file of `watch`: the test takes the one that is there.
t('on watch it has a memory of its own, and that one is never read as empty either when its file is broken: the copy, or no look', async () => {
  const dir = panel({ pieces: { stocker: { entry: { step: 'watch' }, ask: COUNT } } }); await on(dir, async () => { await saw(dir, 'stocker', 'memory', { n: 5 }); }); const k = Math.max(...mem(dir)); assert(k >= 3, 'setup: it did not count on watch');
  const l = fs.readdirSync(pieceDir(dir, 'stocker')).filter((n) => /memory/.test(n)); const first = l.filter((n) => !/copy/.test(n)); assert(first.length === 1, `setup: its files are ${l.join(', ')}`); BREAK['cut off'](file(dir, first[0])); put(dir, 'quiet'); const n = Date.now();
  await on(dir, async () => { await goesOn(dir); await sleep(5000); }); assert(mem(dir, n).every((x) => x >= k), `with ${first[0]} broken it was given ${show(outs(dir, 'stocker', 'memory', n).map((x) => x.v))}, want n ${k} or more, or no look`);
});
t('memory.json breaks while the piece is on: nothing goes back, and its next save makes both files whole with the new numbers', async () => {
  const dir = counter(); await on(dir, async () => { await waitFor(() => num(dir) >= 3, 60000, 'memory.json to say 3'); const k = Math.max(...mem(dir)); const n = Date.now(); BREAK['cut off'](file(dir)); await saw(dir, 'stocker', 'memory', { t: n, n: 3 }); assert(mem(dir, n).every((x) => x >= k), `its memory went back or was empty: ${mem(dir, n).join(', ')}, it was at ${k}`); });
  assert(num(dir) !== null && text(dir) === text(dir, COPY), `at the end memory.json is ${show(text(dir))}, the copy ${show(text(dir, COPY))}`);
});
