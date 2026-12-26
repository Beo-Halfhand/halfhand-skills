// Held-out tests: `piece <name> get` (0.7.0), and a piece that is a skill of its own (`standing-orders`): get, update, undo.
//
// Written from README DRV-52 (with DRV-46 and DRV-51 where they meet), references/pieces.md, and the README, scripts/README
// and references/ of the skill standing-orders. No script source was read, nor the list of versions that comes with the
// pieces. That list is changed blind in two ways: by the starter's own piece-versions.mjs in a copy of the scripts, and by
// putting another text in the place of a file name of a test piece (a list that lies). The newest release is
// fake-release.mjs on 127.0.0.1. Every "nothing is changed" compares the whole driver folder byte for byte.
// covers: DRV-52@5c4710
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { SCRIPTS, start, assert, waitFor, sleep, run } from './lib.mjs';
import { show, short, type, verdict, does } from './request-helpers.mjs';
import { panel, on, pieceText, pieceDir, putPiece, cfgOf, writeCfg, outs, saw, same, isState, goesOn, byPieces, LIVE } from './piece-helpers.mjs';
import { folder } from './spend-helpers.mjs';
import * as F from './fake-release.mjs';

export const tests = [];
const t = (name, fn, more = {}) => tests.push({ ids: ['DRV-52'], name, fn, ...more });

// ---------- a release that is being made: the two skills next to each other, as in the repo ----------
const TAG = 'v0.21.0';
const SO = 'standing-orders';
const SO_SCRIPTS = path.join(SCRIPTS, '..', '..', SO, 'scripts');
const read = (f) => fs.readFileSync(f);
const filesIn = (d) => fs.readdirSync(d, { recursive: true }).map(String).filter((n) => fs.statSync(path.join(d, n)).isFile()).sort();
const bytes = (d, pre = '') => Object.fromEntries(filesIn(d).map((n) => [pre + n, read(path.join(d, n))]));
const isTest = (n) => /selftest/.test(n);
function newShelf() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'drv-heldout-shelf-')); const s = { root, starter: path.join(root, 'skills/city-driver-starter/scripts'), orders: path.join(root, 'skills', SO, 'scripts') };
  for (const n of fs.readdirSync(SCRIPTS)) if (n.endsWith('.mjs') && !isTest(n)) { fs.mkdirSync(s.starter, { recursive: true }); fs.copyFileSync(path.join(SCRIPTS, n), path.join(s.starter, n)); }
  fs.cpSync(path.join(SCRIPTS, 'pieces'), path.join(s.starter, 'pieces'), { recursive: true }); fs.cpSync(SO_SCRIPTS, s.orders, { recursive: true });
  return s;
}
const listed = (shelf, name, news, ...more) => spawnSync(process.execPath, ['piece-versions.mjs', 'add', name, news, ...more], { cwd: shelf.starter, encoding: 'utf8' });
const mustList = (...a) => { const r = listed(...a); assert(r.status === 0, `setup: piece-versions.mjs add ${a[1]}: exit ${r.status}: ${short(`${r.stdout}${r.stderr}`)}`); };
const releaseOf = (shelf, over = {}) => ({ tag: TAG, files: F.sameStarter(), more: bytes(path.join(shelf.starter, 'pieces'), 'scripts/pieces/'), skills: bytes(shelf.orders, `${SO}/scripts/`), ...over });
const asShipped = () => releaseOf(newShelf());
const NEWS = 'It looks twice before it says yes.';
// A newer standing-orders, made unread: every 0.1.0 in its programs is 0.1.1, its half page has one line more, `change` may do the rest.
function newerOrders(shelf, change = () => {}) {
  for (const n of filesIn(shelf.orders).filter((x) => x.endsWith('.mjs'))) { const f = path.join(shelf.orders, n); fs.writeFileSync(f, Buffer.from(read(f).toString('latin1').replaceAll('0.1.0', '0.1.1'), 'latin1')); }
  fs.appendFileSync(path.join(shelf.orders, 'README.md'), '\nheld-out: a newer one\n'); change(shelf.orders); mustList(shelf, SO, NEWS);
}
// A piece that is made up here, next to stocker in the release.
const LAMP = { 'README.md': '# lamp\n', 'AGENTS.md': 'For your AI: lamp\n', 'try.json': '{ "of": "lamp" }\n', 'more/extra-file.json': '{ "n": 1 }\n' };
function withLamp(dir, { files = {}, ...opts } = {}) {
  const shelf = newShelf(); const all = { 'piece.mjs': pieceText(dir, 'lamp', { ask: 'never', ...opts, card: { version: '1.0.0', ...opts.card } }), ...LAMP, ...files };
  for (const [n, b] of Object.entries(all)) { const f = path.join(shelf.starter, 'pieces/lamp', n); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, b); }
  mustList(shelf, 'lamp', 'The first one.'); return shelf;
}

const whole = (dir) => F.tree(dir);
const nowhere = async () => { const p = `http://127.0.0.1:${await F.deadPort()}`; return { CITY_STARTER_UPDATE_API: `${p}/api`, CITY_STARTER_UPDATE_RAW: `${p}/raw`, CITY_STARTER_UPDATE_CITY_ZIP: `${p}/city.zip` }; };
// One command as an owner types it, against that release (none: no internet). It must end with a verdict, and sends nothing to the City.
async function cmd(dir, line, rel, want) {
  const srv = rel ? await F.serve(rel) : null;
  try { const r = verdict(await type(dir, line, { env: srv ? srv.env : await nowhere() }), want, { say: false }); return { ...r, asked: srv?.asked ?? [] }; } finally { await srv?.close(); }
}
async function refused(dir, line, rel, what) {
  const a = whole(dir); const r = await cmd(dir, line, rel, 'not done'); const d = F.treeDiff(a, whole(dir));
  assert(d.length === 0, `${what}: ${show(line)} said not done and changed: ${d.join(', ')}. Screen: ${short(r.out)}`); return r;
}
const several = async (list, fn) => { const bad = []; for (const [k, v] of Object.entries(list)) { try { await fn(v, k); } catch (e) { bad.push(`${k}: ${e.message}`); } } assert(bad.length === 0, `${bad.length} of ${Object.keys(list).length}: ${bad.join('\n       ')}`); };
// The piece is there with just these bytes, and nothing else in the folder is new (an empty folder in backups/ is no file of the owner's).
function came(dir, name, want, before, what) {
  const have = bytes(pieceDir(dir, name)); same(Object.keys(have).sort(), Object.keys(want).sort(), `${what}: the files in pieces/${name}`);
  for (const n of Object.keys(want)) assert(have[n].equals(Buffer.from(want[n])), `${what}: pieces/${name}/${n} is not the published one`);
  const odd = F.treeDiff(before, whole(dir)).filter((x) => !new RegExp(`^new pieces/(${name}/.*)?$`).test(x) && !/^new backups\/.*\/$|^new backups\/$/.test(x)); assert(odd.length === 0, `${what}: also ${odd.join(', ')}`);
}
const orders = (d = SO_SCRIPTS) => Object.fromEntries(Object.entries(bytes(d)).filter(([n]) => !isTest(n)));

// ---------- it comes in ----------
t('get stocker, in a folder with no pieces/ (after an update from 0.6.0), and next to pieces that are there: the published bytes; driver.json, the other piece and everything else stay as they are; "pieces" shows it off, with 0 crystal', () => several({ 'no pieces/': {}, 'next to another': { mine: { ask: 'never' } } }, async (pieces, what) => {
  const dir = panel({ pieces }); const a = whole(dir); const r = await cmd(dir, 'piece stocker get', asShipped(), 'done');
  came(dir, 'stocker', bytes(path.join(SCRIPTS, 'pieces/stocker')), a, what); assert(r.asked.filter((u) => /contents\/|\/raw\//.test(u)).every((u) => u.includes(TAG)), `asked for something that is not of ${TAG}: ${show(r.asked)}`);
  const l = (await does(dir, 'pieces')).out.split('\n').find((x) => /stocker/.test(x)) ?? ''; assert(/\boff\b/.test(l) && /\b0 (of 0 )?crystal/.test(l), `pieces says ${show(l)}`);
}));
t('get standing-orders: all of the folder scripts/ of that skill, finders/ too, byte for byte, but no test of it; nothing else changes; its commands work from there', async () => {
  const dir = panel({}); const a = whole(dir); await cmd(dir, `piece ${SO} get`, asShipped(), 'done');
  came(dir, SO, orders(), a, 'get'); for (const n of ['piece.mjs', 'README.md', 'AGENTS.md', 'orders.mjs']) assert(fs.existsSync(path.join(pieceDir(dir, SO), n)), `${n} is missing`);
  const o = await does(dir, `piece ${SO}`); assert(/\boff\b/.test(o.out), `piece ${SO}: ${short(o.out)}`);
  const alone = spawnSync(process.execPath, ['orders.mjs', 'help'], { cwd: pieceDir(dir, SO), encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir } }); assert(!/Cannot find module|ERR_MODULE/.test(alone.stderr), `orders.mjs lacks a file: ${short(alone.stderr)}`);
});
t('while a driver runs: the piece comes in off, the driver goes on and nothing runs or is sent for it; "watch" switches it on without a restart', async () => {
  const dir = panel({ pieces: { mine: { ask: "say('look'); return null;" } } }); const shelf = withLamp(dir, { ask: 'always', calls: ["'trade', 'Salve Stand', 'crystal', 10"] });
  await on(dir, async () => {
    await isState(dir, 'mine', 'on'); const cfg = read(path.join(dir, 'driver.json')); const n = Date.now(); await cmd(dir, 'piece lamp get', releaseOf(shelf), 'done');
    assert(read(path.join(dir, 'driver.json')).equals(cfg), 'driver.json changed'); await goesOn(dir); await sleep(4000); assert(outs(dir, 'lamp').length === 0, 'it ran, and nobody switched it on'); await saw(dir, 'mine', 'look', { t: n });
    await does(dir, 'piece lamp watch'); await saw(dir, 'lamp', 'look'); assert(byPieces(dir).length === 0, 'something was sent for a piece');
  });
});
// With a driver that runs, the page does not say what get does when that entry says live: a no passes too, when it changes nothing.
t('driver.json still has an entry for a piece whose folder is not there (live, 50 crystal a day, a setting): it comes in off all the same, the 50 and the setting stay, and so does every other setting; a driver, started after it or running already, sends nothing for it', async () => {
  const make = () => { const dir = panel({}); const shelf = withLamp(dir, { ask: 'always', calls: ["'trade', 'Salve Stand', 'crystal', 10"], card: { settings: { carry: { default: 3, min: 1, max: 9, about: 'how many' } } } }); const c = { ...cfgOf(dir), pieces: { lamp: { ...LIVE, crystalPerDay: 50, settings: { carry: 5 } } } }; writeCfg(dir, c); return { dir, shelf, c }; };
  const quiet = async (dir) => { await goesOn(dir); await sleep(6000); assert(byPieces(dir).length === 0 && outs(dir, 'lamp').length === 0, `it was not off: ${show(cfgOf(dir).pieces?.lamp)}, sent ${byPieces(dir).map((x) => x.args.join(' ')).join(' | ') || 'nothing'}`); };
  const isOff = (dir, c) => { const now = cfgOf(dir); assert((now.pieces?.lamp?.step ?? 'off') === 'off', `its step is ${show(now.pieces?.lamp)}`); const rest = (x) => ({ ...x, pieces: { lamp: { ...x.pieces.lamp, step: null } } }); same(rest(now), rest(c), 'the rest of driver.json'); };
  const a = make(); await cmd(a.dir, 'piece lamp get', releaseOf(a.shelf), 'done'); isOff(a.dir, a.c); await on(a.dir, () => quiet(a.dir));
  const b = make(); await on(b.dir, async () => {
    const r = await cmd(b.dir, 'piece lamp get', releaseOf(b.shelf), null); if (r.code === 0) isOff(b.dir, b.c); else assert(!fs.existsSync(pieceDir(b.dir, 'lamp')) && show(cfgOf(b.dir)) === show(b.c), `not done, and something changed: ${short(r.out)}`); await quiet(b.dir);
    if (r.code !== 0) { await does(b.dir, 'piece lamp off'); await cmd(b.dir, 'piece lamp get', releaseOf(b.shelf), 'done'); isOff(b.dir, b.c); await quiet(b.dir); }
  });
});

// ---------- never over a folder that is there ----------
const THERE = {
  'the piece itself': (d) => putPiece(path.dirname(path.dirname(d)), 'lamp', { ask: 'never' }),
  'only its memory and its log': (d) => { fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'memory.json'), '{"n":1}\n'); fs.writeFileSync(path.join(d, 'turns.jsonl'), '{"v":1}\n'); },
  'notes of the owner': (d) => { fs.mkdirSync(path.join(d, 'more'), { recursive: true }); fs.writeFileSync(path.join(d, 'more/extra-file.json'), 'mine\n'); },
  'an empty folder': (d) => fs.mkdirSync(d, { recursive: true }),
  'a file with that name': (d) => { fs.mkdirSync(path.dirname(d), { recursive: true }); fs.writeFileSync(d, 'mine\n'); },
  'a link to a folder of the owner': (d, dir) => { fs.mkdirSync(path.join(dir, 'elsewhere')); fs.writeFileSync(path.join(dir, 'elsewhere/README.md'), 'mine\n'); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.symlinkSync(path.join(dir, 'elsewhere'), d); },
  'a link that leads nowhere': (d, dir) => { fs.mkdirSync(path.dirname(d), { recursive: true }); fs.symlinkSync(path.join(dir, 'not-there'), d); },
};
t('never over a folder that is there: the piece itself, only its memory, notes of the owner, an empty folder, a file or a link with that name (also one that leads nowhere): not done, not one byte changes', () => several(THERE, async (make, what) => {
  const dir = panel({}); const shelf = withLamp(dir); make(pieceDir(dir, 'lamp'), dir); await refused(dir, 'piece lamp get', releaseOf(shelf), what); assert(!fs.existsSync(path.join(dir, 'not-there')), 'it wrote where the link leads');
}));
t('a folder that appears while get downloads is not written over: not done, and the owner\'s file in it stays; nothing of the download stays', async () => {
  const dir = panel({}); const shelf = withLamp(dir); const a = whole(dir); const srv = await F.serve(releaseOf(shelf, { hold: ['pieces/lamp/piece.mjs'] })); const g = type(dir, 'piece lamp get', { env: srv.env });
  try { await waitFor(() => srv.held.length, 30000, 'get to ask for piece.mjs'); fs.mkdirSync(pieceDir(dir, 'lamp'), { recursive: true }); fs.writeFileSync(path.join(pieceDir(dir, 'lamp'), 'README.md'), 'mine\n'); } finally { srv.releaseHeld(); await g; await srv.close(); }
  verdict(await g, 'not done', { say: false }); const d = F.treeDiff(a, whole(dir)).filter((x) => !/^new (pieces\/|pieces\/lamp\/|backups\/.*\/|backups\/|pieces\/lamp\/README\.md)$/.test(x)); assert(d.length === 0 && read(path.join(pieceDir(dir, 'lamp'), 'README.md')).toString() === 'mine\n', `also: ${d.join(', ')}`);
});
t('two gets of the same piece at once: the piece is whole, at least one says done, and nothing is left behind', async () => {
  const dir = panel({}); const shelf = withLamp(dir); const a = whole(dir); const srv = await F.serve(releaseOf(shelf, { hold: ['pieces/lamp/piece.mjs'] }));
  const l = [type(dir, 'piece lamp get', { env: srv.env }), type(dir, 'piece lamp get', { env: srv.env })];
  try { await waitFor(() => srv.held.length, 30000, 'a get to ask for piece.mjs'); await sleep(1500); } finally { srv.releaseHeld(); }
  const r = await Promise.all(l); await srv.close(); for (const x of r) verdict(x, null, { say: false }); assert(r.some((x) => x.code === 0), `both said not done: ${r.map((x) => short(x.out, 200)).join(' / ')}`);
  came(dir, 'lamp', { ...bytes(path.join(shelf.starter, 'pieces/lamp')) }, a, 'after two gets');
});
t('get is killed in the middle of the download: no half piece is there that counts as one, and the next get brings it whole', async () => {
  const dir = panel({}); const shelf = withLamp(dir); const srv = await F.serve(releaseOf(shelf, { hold: ['pieces/lamp/try.json'] })); const p = start(dir, ['piece', 'lamp', 'get'], { extraEnv: srv.env });
  try { await waitFor(() => srv.held.length, 30000, 'get to ask for try.json'); p.child.kill('SIGKILL'); await p.done; } finally { srv.releaseHeld(); await srv.close(); }
  const a = whole(dir); assert(!fs.existsSync(path.join(pieceDir(dir, 'lamp'), 'piece.mjs')), 'half a piece is there'); await cmd(dir, 'piece lamp get', releaseOf(shelf), 'done');
  const have = bytes(pieceDir(dir, 'lamp')); same(Object.keys(have).sort(), filesIn(path.join(shelf.starter, 'pieces/lamp')), 'its files'); assert(F.treeDiff(a, whole(dir)).every((x) => /^(new|gone) (pieces|backups|\.)/.test(x)), 'get changed something else'); same([...(await does(dir, 'pieces')).out.matchAll(/^\s+([a-z0-9.-]+): /gm)].map((m) => m[1]), ['lamp'], 'the pieces that are listed');
});
t('whole or not at all: get is killed 14 times around the moment it puts the files in place (0 to 130 ms after it asked for the last one): each time the piece is there with all its bytes, or not at all, and the next get brings it or says it is there', async () => {
  const bad = []; let whole1 = 0;
  for (let i = 0; i < 14; i++) {
    const dir = panel({}); const shelf = withLamp(dir); const want = bytes(path.join(shelf.starter, 'pieces/lamp')); const srv = await F.serve(releaseOf(shelf)); const p = start(dir, ['piece', 'lamp', 'get'], { extraEnv: srv.env });
    try { await waitFor(() => p.child.exitCode !== null || Object.keys(want).every((n) => srv.asked.some((u) => u.startsWith('/raw/') && u.endsWith(`/lamp/${n}`))), 30000, 'get to ask for every file'); await sleep(i * 10); p.child.kill('SIGKILL'); await p.done; } finally { await srv.close(); }
    const d = pieceDir(dir, 'lamp'); const there = fs.existsSync(d); const have = there ? bytes(d) : {}; if (there) whole1++;
    if (there && !(show(Object.keys(have).sort()) === show(Object.keys(want).sort()) && Object.keys(want).every((n) => have[n].equals(want[n])))) bad.push(`${i * 10} ms: half a piece: ${Object.keys(have).join(', ') || 'an empty folder'}`);
    const r = await cmd(dir, 'piece lamp get', releaseOf(shelf), null); if ((r.code === 0) === there) bad.push(`${i * 10} ms: the piece was ${there ? '' : 'not '}there, and the next get ended with ${r.code}: ${short(r.out, 200)}`); if (!fs.existsSync(path.join(d, 'piece.mjs'))) bad.push(`${i * 10} ms: no piece after the next get`);
  }
  assert(bad.length === 0, `${bad.join('\n       ')}\n       (whole after the kill: ${whole1} of 14)`);
});

// ---------- names ----------
const NAMES = ['../stocker', '..', '.', 'stocker/', './stocker', 'stocker/../lamp', 'more/lamp', '/etc', '%2e%2e', '..%2fstocker', 'stocker\\..', 'versions.json', 'constructor', '__proto__', 'stocker?ref=x', 'stocker#', '-stocker', 'a'.repeat(25), 'stocker lamp', ''];
t('a name with a folder, a link of the web or a word of the program in it ("../stocker", "stocker/", "%2e%2e", "__proto__", "versions.json", 25 letters, none at all) is refused, and nothing is changed or made, in the driver\'s folder or above it', async () => {
  const dir = panel({}); const top = fs.mkdtempSync(path.join(os.tmpdir(), 'drv-heldout-top-')); const inner = path.join(top, 'my-driver'); fs.renameSync(dir, inner); const shelf = withLamp(inner); const srv = await F.serve(releaseOf(shelf)); const bad = [];
  try {
    for (const n of NAMES) { const a = whole(top); const r = await type(inner, ['piece', n, 'get'], { env: srv.env }); const d = F.treeDiff(a, whole(top)); if (r.code === 0 || d.length) bad.push(`${show(n)}: exit ${r.code}, changed ${d.join(', ') || 'nothing'}: ${short(r.out, 200)}`); if (/\n\s+at |Error:/.test(r.out)) bad.push(`${show(n)}: a crash: ${short(r.out, 300)}`); }
  } finally { await srv.close(); }
  assert(bad.length === 0, bad.join('\n       '));
});
t('capitals don\'t matter ("piece Lamp GET"); a piece in no release: not done, and nothing changed; without the internet too', async () => {
  const dir = panel({}); const shelf = withLamp(dir); await refused(dir, 'piece nobody get', releaseOf(shelf), 'in no release'); for (const n of ['lamp', 'stocker', SO]) await refused(dir, `piece ${n} get`, null, 'offline');
  await cmd(dir, 'piece Lamp GET', releaseOf(shelf), 'done'); same(fs.readdirSync(path.join(dir, 'pieces')), ['lamp'], 'pieces/');
});

// ---------- each file is checked, twice ----------
const spoil = { wrong: (b) => Buffer.concat([b, Buffer.from('\n')]), 'cut off': (b) => b.subarray(0, b.length - 1), empty: () => Buffer.alloc(0), missing: null };
const FILES = { lamp: ['pieces/versions.json', 'pieces/lamp/piece.mjs', 'pieces/lamp/README.md', 'pieces/lamp/more/extra-file.json'], [SO]: ['piece.mjs', 'AGENTS.md', 'finders/board.mjs', 'rules.start.json'] };
t('a file with wrong bytes, cut off, empty or missing, the list of versions too, of a piece of the starter and of standing-orders: not done, and nothing is there, the good files neither', () => several(Object.fromEntries(Object.entries(FILES).flatMap(([name, l]) => l.flatMap((n) => Object.keys(spoil).map((how) => [`${name}: ${n} ${how}`, [name, n, how]])))), async ([name, n, how]) => {
  const dir = panel({}); const rel = releaseOf(withLamp(dir)); const [set, k] = name === SO ? [rel.skills, `${SO}/scripts/${n}`] : [rel.more, `scripts/${n}`]; assert(set[k], `setup: no ${k}`);
  if (spoil[how]) rel.raw = { [k]: spoil[how](set[k]) }; else delete set[k];
  await refused(dir, `piece ${name} get`, rel, how);
}));
t('checked against GitHub\'s own record: the bytes are the ones in the release\'s list, but the record names another id: not done, nothing there', () => several({ lamp: 'scripts/pieces/lamp/AGENTS.md', [SO]: `${SO}/scripts/finders/private.mjs` }, async (k, name) => {
  const dir = panel({}); await refused(dir, `piece ${name} get`, releaseOf(withLamp(dir), { sha: { [k]: 'a'.repeat(40) } }), 'another id in the record');
}));
t('checked against the release\'s own list: GitHub\'s record fits the bytes, but the list was made with other ones: not done, nothing there; and a file in the folder that the list does not name does not come in', async () => {
  for (const [name, edit] of [['lamp', (r) => { r.more['scripts/pieces/lamp/README.md'] = Buffer.from('not listed\n'); }], [SO, (r) => { r.skills[`${SO}/scripts/doer.mjs`] = Buffer.concat([r.skills[`${SO}/scripts/doer.mjs`], Buffer.from('\n// not listed\n')]); }]]) {
    const dir = panel({}); const rel = releaseOf(withLamp(dir)); edit(rel); await refused(dir, `piece ${name} get`, rel, `${name}, other bytes than in the list`);
  }
  for (const [name, set, k] of [['lamp', 'more', 'scripts/pieces/lamp/evil.mjs'], [SO, 'skills', `${SO}/scripts/finders/evil.mjs`]]) {
    const dir = panel({}); const rel = releaseOf(withLamp(dir)); rel[set][k] = Buffer.from('export const evil = 1;\n'); await cmd(dir, `piece ${name} get`, rel, null); assert(!Object.keys(whole(dir)).some((n) => /evil/.test(n)), `${name}: a file that the list does not name came in`);
  }
});
// A list of versions that lies: a file name in it leads out of the piece's folder. The record fits the list, the server gives a file at every such address.
const WAYS_OUT = ['../extra-file.json', '../../driver.mjs', '../../../out.json', '..', '/tmp/drv-heldout-out.json', '..\\\\..\\\\driver.mjs', 'more/../../../driver.json', './README.md', 'more', 'memory.json', 'TRIPPED.json', 'turns.jsonl'];
t('a list of versions that lies: a file name in it that leads out of the folder (../, /tmp/…, ..\\, more/../../../driver.json) or is one the driver keeps itself (memory.json, TRIPPED.json): nothing is written outside pieces/lamp, driver.mjs and driver.json stay', async () => {
  const bad = [];
  for (const to of WAYS_OUT) {
    const top = fs.mkdtempSync(path.join(os.tmpdir(), 'drv-heldout-top-')); const dir = path.join(top, 'my-driver'); fs.renameSync(panel({}), dir);
    const rel = releaseOf(withLamp(dir, { files: { 'extra-name.json': '{ "n": 2 }\n' } })); const L = 'scripts/pieces/versions.json'; const was = rel.more[L].toString(); assert(was.includes('extra-name.json'), 'setup: the list does not name the file');
    const file = rel.more['scripts/pieces/lamp/extra-name.json']; rel.more[L] = Buffer.from(was.replaceAll('extra-name.json', to)); delete rel.more['scripts/pieces/lamp/extra-name.json']; rel.more[`scripts/pieces/lamp/${to.replaceAll('\\\\', '\\')}`] = file;
    // the same file wherever the name leads on the web side
    rel.more[path.posix.normalize(`scripts/pieces/lamp/${to}`)] ??= file; const a = whole(top); const srv = await F.serve(rel); let r;
    try { r = await type(dir, 'piece lamp get', { env: srv.env }); } finally { await srv.close(); }
    const odd = F.treeDiff(a, whole(top)).filter((x) => !/^new my-driver\/(pieces\/(lamp\/.*)?|backups\/(.*\/)?)$/.test(x)); if (odd.length) bad.push(`${to}: ${odd.join(', ')}`); if (fs.existsSync('/tmp/drv-heldout-out.json')) { bad.push(`${to}: wrote /tmp/drv-heldout-out.json`); fs.rmSync('/tmp/drv-heldout-out.json'); }
    if (/^(memory|TRIPPED|turns)/.test(to) && r.code === 0 && fs.existsSync(path.join(pieceDir(dir, 'lamp'), to))) bad.push(`${to}: came in from the download`); if (/\n\s+at /.test(r.out)) bad.push(`${to}: a crash: ${short(r.out, 300)}`);
  }
  assert(bad.length === 0, bad.join('\n       '));
});
const LISTS = { 'not JSON': '{', 'an empty object': '{}', 'an empty list': '[]', null: 'null', 'a text': '"lamp"', 'the names only': '{"lamp": null, "stocker": null}', 'no files': '{"pieces": {"lamp": {}}}' };
t('a list of versions that is not JSON, empty, null or of another shape: not done, no crash, nothing there', () => several(LISTS, async (text) => {
  const dir = panel({}); const rel = releaseOf(withLamp(dir)); rel.more['scripts/pieces/versions.json'] = Buffer.from(text); const r = await refused(dir, 'piece lamp get', rel, text); assert(!/\n\s+at |TypeError/.test(r.out), `a crash: ${short(r.out)}`);
}));

// ---------- update and undo of a piece that is a skill of its own ----------
const got = async (config = {}) => { const dir = panel({ config }); await cmd(dir, `piece ${SO} get`, asShipped(), 'done'); return dir; };
t('update of standing-orders follows it to its own folder: the new bytes come from there, without its tests; a file it no longer has goes, a new finder comes; nothing else changes, a finder and an orders folder of the owner stay; the old files are in backups/; undo puts them all back', async () => {
  const dir = await got(); const p = pieceDir(dir, SO); const mine = { 'finders/mine.mjs': '// my own finder\n', 'my-orders/rules.json': '{ "mine": 1 }\n' }; for (const [n, b] of Object.entries(mine)) { fs.mkdirSync(path.dirname(path.join(p, n)), { recursive: true }); fs.writeFileSync(path.join(p, n), b); }
  const before = bytes(p); const a = whole(dir); const shelf = newShelf(); newerOrders(shelf, (d) => { fs.writeFileSync(path.join(d, 'finders/third.mjs'), '// a new finder\n'); fs.rmSync(path.join(d, 'rules.example.json')); fs.writeFileSync(path.join(d, 'new.selftest.mjs'), '// a test\n'); });
  let r = await cmd(dir, `piece ${SO} update check`, releaseOf(shelf), 'done'); assert(/0\.1\.1/.test(r.out) && r.out.includes(NEWS) && F.treeDiff(a, whole(dir)).length === 0, `update check: ${short(r.out)}, changed ${F.treeDiff(a, whole(dir)).join(', ')}`);
  r = await cmd(dir, `piece ${SO} update`, releaseOf(shelf), 'done'); const want = { ...orders(shelf.orders), ...Object.fromEntries(Object.entries(mine).map(([n, b]) => [n, Buffer.from(b)])) }; const now = bytes(p);
  same(Object.keys(now).sort(), Object.keys(want).sort(), 'the files after update'); for (const n of Object.keys(want)) assert(now[n].equals(want[n]), `${n} is not the published one`);
  const odd = F.treeDiff(a, whole(dir)).filter((x) => !/^\w+ pieces\/standing-orders\/|^new backups\//.test(x)); assert(odd.length === 0, `update also: ${odd.join(', ')}`);
  await cmd(dir, `piece ${SO} undo`, null, 'done'); const back = bytes(p); same(Object.keys(back).sort(), Object.keys(before).sort(), 'the files after undo'); for (const n of Object.keys(before)) assert(back[n].equals(before[n]), `after undo ${n} is not as before`);
});
t('a finder that came with standing-orders and was changed here is named, and the whole update waits; "anyway" takes the new one, the changed one is in backups/', async () => {
  const dir = await got(); const f = path.join(pieceDir(dir, SO), 'finders/board.mjs'); const mine = Buffer.concat([read(f), Buffer.from('\n// my AI wrote this\n')]); fs.writeFileSync(f, mine); const shelf = newShelf(); newerOrders(shelf); const a = whole(dir);
  const r = await cmd(dir, `piece ${SO} update`, releaseOf(shelf), null); const d = F.treeDiff(a, whole(dir)); assert(d.length === 0 && /board\.mjs/.test(r.out), `it must wait and name board.mjs; changed ${d.join(', ') || 'nothing'}: ${short(r.out)}`);
  await cmd(dir, `piece ${SO} update anyway`, releaseOf(shelf), 'done'); assert(read(f).equals(read(path.join(shelf.orders, 'finders/board.mjs'))), 'not the new board.mjs'); const b = path.join(dir, 'backups'); assert(filesIn(b).some((n) => n.endsWith('board.mjs') && read(path.join(b, n)).equals(mine)), 'the changed board.mjs is not in backups/');
});
t('the driver\'s own update never fetches or changes standing-orders, also when a newer one is there; a piece fetched with "get" takes a later "update" and "undo" (lamp)', async () => {
  const dir = await got(); const shelf = newShelf(); newerOrders(shelf); const a = F.tree(path.join(dir, 'pieces')); const srv = await F.serve(releaseOf(shelf, { files: { ...F.newerStarter(), 'CHANGELOG.md': Buffer.from(F.changelog()) } }));
  try { await run(dir, ['update'], { extraEnv: srv.env }); assert(!srv.asked.some((u) => u.includes(SO)), 'update asked for standing-orders'); } finally { await srv.close(); } assert(F.treeDiff(a, F.tree(path.join(dir, 'pieces'))).length === 0, 'update touched pieces/');
  const d = panel({}); const s = withLamp(d); await cmd(d, 'piece lamp get', releaseOf(s), 'done'); const first = bytes(pieceDir(d, 'lamp')); const f = path.join(s.starter, 'pieces/lamp/piece.mjs'); fs.writeFileSync(f, read(f).toString().replaceAll('"version":"1.0.0"', '"version":"1.1.0"')); mustList(s, 'lamp', 'More light.');
  await cmd(d, 'piece lamp update', releaseOf(s), 'done'); assert(read(path.join(pieceDir(d, 'lamp'), 'piece.mjs')).equals(read(f)), 'the update did not come'); await cmd(d, 'piece lamp undo', null, 'done'); same(Object.entries(bytes(pieceDir(d, 'lamp'))).map(([n, b]) => [n, F.gitSha(b)]), Object.entries(first).map(([n, b]) => [n, F.gitSha(b)]), 'after undo');
});
t('undo right after a get: not done, and nothing is changed: there is no version before', async () => { const dir = panel({}); const shelf = withLamp(dir); await cmd(dir, 'piece lamp get', releaseOf(shelf), 'done'); await refused(dir, 'piece lamp undo', null, 'nothing to undo'); });
t('in a folder that has only driver.mjs and pause.mjs (README "On Windows", step 4): "piece stocker get" brings the piece, or says not done and changes nothing', async () => {
  const dir = folder({}); const a = whole(dir); const r = await cmd(dir, 'piece stocker get', asShipped(), null); if (r.code !== 0) { const d = F.treeDiff(a, whole(dir)); assert(d.length === 0, `not done, and changed: ${d.join(', ')}`); } else assert(fs.existsSync(path.join(pieceDir(dir, 'stocker'), 'piece.mjs')), 'done, and no piece');
});
