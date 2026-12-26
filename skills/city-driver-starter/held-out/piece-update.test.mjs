// Held-out tests: a piece has its own number (0.7.0): `piece <name> update`, `update check`, `update anyway`, `undo`.
//
// Written from README DRV-51, references/pieces.md ("A piece has its own number") and CHANGELOG 0.7.0 only. No script
// source was read, nor the list of versions that comes with the pieces: that one is made by running the starter's own
// piece-versions.mjs in a copy of the scripts, unread. The newest release is fake-release.mjs on 127.0.0.1, never the
// internet. The piece `lamp` is made up here, so a test decides what each of its versions may do; two tests take the
// real `stocker`. Every "nothing is changed" compares the whole driver folder byte for byte, folders included.
// covers: DRV-51@202b1b
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { SCRIPTS, assert, waitFor, sleep, run, start } from './lib.mjs';
import { show, short, type, verdict, does, end, LOOP } from './request-helpers.mjs';
import { panel, on, pieceText, pieceDir, put, cfgOf, writeCfg, outs, saw, ended, same, turnsOf, turnLines, pieceOf, isState, trippedOf, goesOn, LIVE } from './piece-helpers.mjs';
import * as F from './fake-release.mjs';

export const tests = [];
const t = (name, fn, more = {}) => tests.push({ ids: ['DRV-51'], name, fn, ...more });

// ---------- a shelf: the scripts folder of a release that is being made ----------
const TAG = 'v0.18.0';
const read = (f) => fs.readFileSync(f);
const filesIn = (d) => fs.readdirSync(d, { recursive: true }).map(String).filter((n) => fs.statSync(path.join(d, n)).isFile());
function newShelf() {
  const s = fs.mkdtempSync(path.join(os.tmpdir(), 'drv-heldout-shelf-'));
  for (const n of fs.readdirSync(SCRIPTS)) if (n.endsWith('.mjs') && !n.includes('selftest')) fs.copyFileSync(path.join(SCRIPTS, n), path.join(s, n));
  fs.cpSync(path.join(SCRIPTS, 'pieces'), path.join(s, 'pieces'), { recursive: true });
  return s;
}
const writeAll = (d, files) => { fs.rmSync(d, { recursive: true, force: true }); for (const [n, b] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(d, n)), { recursive: true }); fs.writeFileSync(path.join(d, n), b); } };
const addToList = (shelf, name, news) => spawnSync(process.execPath, ['piece-versions.mjs', 'add', name, news], { cwd: shelf, encoding: 'utf8' });
// Puts these files on the shelf as the piece `name`, and that version in the list.
function publish(shelf, name, files, news) {
  writeAll(path.join(shelf, 'pieces', name), files);
  const r = addToList(shelf, name, news);
  assert(r.status === 0, `setup: piece-versions.mjs add ${name}: exit ${r.status}: ${short(`${r.stdout}${r.stderr}`)}`);
}
const moreOf = (shelf) => Object.fromEntries(filesIn(path.join(shelf, 'pieces')).map((n) => [`scripts/pieces/${n}`, read(path.join(shelf, 'pieces', n))]));
const releaseOf = (shelf, over = {}) => ({ tag: TAG, files: F.sameStarter(), more: moreOf(shelf), ...over });

// ---------- lamp ----------
const CARRY = { carry: { default: 3, min: 1, max: 9, about: 'how many it carries' }, item: { default: 'salve', about: 'what it buys' } };
const lamp = (dir, version, { card = {}, files = {}, ...opts } = {}) => ({
  'piece.mjs': opts.raw ?? pieceText(dir, 'lamp', { ask: 'never', ...opts, card: { version, settings: CARRY, ...card } }),
  'README.md': `# lamp ${version}\n`, 'AGENTS.md': `For your AI: lamp ${version}\n`, 'try.json': `{ "of": "${version}" }\n`, ...files,
});
const SECOND = 'It looks twice before it buys.';
// A driver folder with lamp 1.0.0 installed as an owner gets it (the whole folder pieces/ copied), and lamp `to` in the newest release.
function bench({ entry = {}, first = {}, next = {}, to = '1.1.0', pieces = {}, config = {} } = {}) {
  const dir = panel({ pieces, config });
  const shelf = newShelf();
  publish(shelf, 'lamp', lamp(dir, '1.0.0', first), 'The first one.');
  fs.cpSync(path.join(shelf, 'pieces'), path.join(dir, 'pieces'), { recursive: true });
  const c = cfgOf(dir); c.pieces = { lamp: { ...LIVE, crystalPerDay: 50, ...entry }, ...c.pieces }; writeCfg(dir, c);
  if (to) publish(shelf, 'lamp', lamp(dir, to, next), SECOND);
  return { dir, shelf };
}
const PF = ['piece.mjs', 'README.md', 'AGENTS.md', 'try.json'];
const text = (dir, n = 'piece.mjs', name = 'lamp') => read(path.join(pieceDir(dir, name), n)).toString();
const isVersion = (dir, shelf, what, files = PF) => { for (const n of files) assert(text(dir, n) === read(path.join(shelf, 'pieces', 'lamp', n)).toString(), `${what}: pieces/lamp/${n} is not the published bytes`); };
const whole = (dir) => F.tree(dir);
// One command as an owner types it, against that release. Its line must be a verdict, and the command itself sends nothing to the City.
async function cmd(dir, line, rel, want) {
  const srv = rel ? await F.serve(rel) : null;
  try { const r = verdict(await type(dir, line, { env: srv ? srv.env : await nowhere() }), want, { say: false }); return { ...r, asked: srv?.asked ?? [] }; } finally { await srv?.close(); }
}
const nowhere = async () => { const p = `http://127.0.0.1:${await F.deadPort()}`; return { CITY_STARTER_UPDATE_API: `${p}/api`, CITY_STARTER_UPDATE_RAW: `${p}/raw`, CITY_STARTER_UPDATE_CITY_ZIP: `${p}/city.zip` }; };
async function refused(dir, line, rel, what) {
  const a = whole(dir); const r = await cmd(dir, line, rel, 'not done'); const d = F.treeDiff(a, whole(dir));
  assert(d.length === 0, `${what}: "${line}" said not done and changed: ${d.join(', ')}. Screen: ${short(r.out)}`);
  return r;
}
// What a good update may touch: this piece's own published files, and new files in backups/.
const own = (name, files) => new RegExp(`^(changed|new) pieces/${name}/(${files.map((f) => f.replaceAll('.', '\\.')).join('|')})$`);
function onlyThisPiece(a, b, what, { name = 'lamp', files = PF, also = [] } = {}) {
  const odd = F.treeDiff(a, b).filter((x) => !own(name, files).test(x) && !/^new backups\//.test(x) && !also.includes(x));
  assert(odd.length === 0, `${what}: also ${odd.join(', ')}`);
}
// The bytes of each old file are somewhere in backups/ (pieces.md: `backups/pieces/<name>/`).
function inBackups(dir, olds, what, name = 'lamp') {
  const d = path.join(dir, 'backups', 'pieces', name); const have = fs.existsSync(d) ? filesIn(d) : [];
  for (const [n, b] of Object.entries(olds)) assert(have.some((h) => path.basename(h) === n && read(path.join(d, h)).equals(Buffer.from(b))), `${what}: the old ${n} is not in backups/pieces/${name}/ (there: ${have.join(', ') || 'nothing'})`);
}
const oldFiles = (dir, name = 'lamp') => Object.fromEntries(PF.map((n) => [n, text(dir, n, name)]));
const several = async (list, fn) => { const bad = []; for (const [k, v] of Object.entries(list)) { try { await fn(v, k); } catch (e) { bad.push(`${k}: ${e.message}`); } } assert(bad.length === 0, `${bad.length} of ${Object.keys(list).length}: ${bad.join('\n       ')}`); };

// ---------- update check, and what an update changes ----------
t('update check with a newer version: names it and says what is new; not one byte in the driver folder changes', async () => {
  const { dir, shelf } = bench(); const a = whole(dir);
  const r = await cmd(dir, 'piece lamp update check', releaseOf(shelf), 'done');
  assert(r.out.includes('1.1.0') && r.out.includes(SECOND), `it does not name 1.1.0 and what is new: ${short(r.out)}`);
  const d = F.treeDiff(a, whole(dir)); assert(d.length === 0, `update check changed: ${d.join(', ')}`);
});
t('update: the piece has the published bytes; nothing else in the whole folder changes (other pieces, driver, driver.json); the old files are in backups/pieces/lamp/; it says what is new', async () => {
  const { dir, shelf } = bench({ entry: { settings: { carry: 5 } } }); const a = whole(dir); const olds = oldFiles(dir);
  const r = await cmd(dir, 'piece lamp update', releaseOf(shelf), 'done');
  isVersion(dir, shelf, 'after update'); onlyThisPiece(a, whole(dir), 'update changed more than the files of lamp'); inBackups(dir, olds, 'after update');
  assert(r.out.includes('1.1.0') && r.out.includes(SECOND), `it does not name 1.1.0 and what is new: ${short(r.out)}`);
  assert((await cmd(dir, 'piece lamp update', releaseOf(shelf), 'done')) && !F.treeDiff(a, whole(dir)).some((x) => /driver\.json/.test(x)), 'a second update changed driver.json');
});
t('update of the real stocker, a newer one made from it unread: only its files change, its settings stay, everything else stays byte for byte', async () => {
  const dir = panel({}); const shelf = newShelf(); fs.cpSync(path.join(shelf, 'pieces'), path.join(dir, 'pieces'), { recursive: true });
  const shown = await does(dir, 'pieces'); assert(/stocker/.test(shown.out), `precondition: pieces does not show stocker: ${short(shown.out)}`);
  writeCfg(dir, { ...cfgOf(dir), pieces: { stocker: { step: 'live', crystalPerDay: 20, settings: { carry: 7 } } } });
  const now = Object.fromEntries(filesIn(path.join(shelf, 'pieces', 'stocker')).map((n) => [n, read(path.join(shelf, 'pieces', 'stocker', n))]));
  const src = now['piece.mjs'].toString('latin1'); const v = /version: '(\d+)\.(\d+)\.(\d+)'/.exec(src); assert(v, 'precondition: no version on the card of stocker');
  const next = `${v[1]}.${v[2]}.${Number(v[3]) + 1}`;
  publish(shelf, 'stocker', { ...now, 'piece.mjs': Buffer.from(`${src.replace(v[0], `version: '${next}'`)}\n// held-out: newer\n`, 'latin1') }, SECOND);
  const a = whole(dir); const olds = { 'piece.mjs': now['piece.mjs'] };
  await cmd(dir, 'piece stocker update', releaseOf(shelf), 'done');
  assert(read(path.join(dir, 'pieces/stocker/piece.mjs')).equals(read(path.join(shelf, 'pieces/stocker/piece.mjs'))), 'stocker is not the published one');
  onlyThisPiece(a, whole(dir), 'update of stocker', { name: 'stocker' }); inBackups(dir, olds, 'after update', 'stocker');
});
t('two pieces have a newer version: update of one leaves the other one as it is', async () => {
  const { dir, shelf } = bench(); const f = 'pieces/stocker/README.md';
  const now = Object.fromEntries(filesIn(path.join(shelf, 'pieces', 'stocker')).map((n) => [n, read(path.join(shelf, 'pieces', 'stocker', n))]));
  publish(shelf, 'stocker', { ...now, 'piece.mjs': Buffer.from(now['piece.mjs'].toString('latin1').replace(/version: '\d+\.\d+\.\d+'/, "version: '7.0.0'"), 'latin1'), 'README.md': 'new\n' }, SECOND);
  const a = whole(dir); await cmd(dir, 'piece lamp update', releaseOf(shelf), 'done');
  onlyThisPiece(a, whole(dir), 'update of lamp'); assert(read(path.join(dir, f)).toString() !== 'new\n', 'stocker was updated too');
});
t('only from the newest release: every file is asked at its tag; the same version again, and a release with an older one, change nothing', async () => {
  const { dir, shelf } = bench({ to: null }); const same1 = releaseOf(shelf); const old = lamp(dir, '1.0.0');
  publish(shelf, 'lamp', lamp(dir, '1.1.0'), SECOND); const next = releaseOf(shelf);
  let a = whole(dir); await cmd(dir, 'piece lamp update', same1, 'done'); let d = F.treeDiff(a, whole(dir)); assert(d.length === 0, `nothing newer, and it changed: ${d.join(', ')}`);
  const r = await cmd(dir, 'piece lamp update', next, 'done');
  const at = r.asked.filter((u) => /contents\/|\/raw\//.test(u)); assert(at.length > 0 && at.every((u) => u.includes(TAG)), `asked for something that is not of ${TAG}: ${show(at)}`);
  isVersion(dir, shelf, 'the newest release');
  a = whole(dir); const srv = await F.serve(same1); let o;
  try { o = await type(dir, 'piece lamp update', { env: srv.env }); } finally { await srv.close(); }
  verdict(o, null); d = F.treeDiff(a, whole(dir)); assert(d.length === 0 && text(dir) !== old['piece.mjs'], `the newest release has the older 1.0.0, and it changed: ${d.join(', ')}`);
});
t('node driver.mjs update (the driver\'s own) installs a newer driver and never touches a piece that is newer too', async () => {
  const { dir, shelf } = bench(); const a = whole(dir);
  const files = { ...F.newerStarter(), 'CHANGELOG.md': Buffer.from(F.changelog()) }; const srv = await F.serve(releaseOf(shelf, { files }));
  try { await run(dir, ['update'], { extraEnv: srv.env }); } finally { await srv.close(); }
  const d = F.treeDiff(a, whole(dir)); assert(d.includes('changed driver.mjs'), `precondition: the driver was not updated: ${d.join(', ')}`);
  assert(!d.some((x) => /^\w+ pieces\//.test(x)), `it touched a piece: ${d.filter((x) => /pieces/.test(x)).join(', ')}`);
});

// ---------- what stays ----------
t('its memory, its log of turns, its tripped breaker and its settings stay byte for byte; after a restart it is still tripped; after a reset the new version runs with the old memory', async () => {
  const LOOK = "if (flag('bad')) throw new Error('held-out: it breaks'); if (wrote('start')) return null; return { v: 1, may: ['trade'], seconds: 30, why: 'x', goodUntil: eyes.now() + 300000 };";
  const { dir, shelf } = bench({ entry: { settings: { carry: 5 } }, first: { ask: LOOK, turn: 'await turn.remember({ n: 41, words: "keep me" });' }, next: { ask: "say('v2', { memory: eyes.memory, settings: eyes.settings }); return null;" } });
  await on(dir, async () => { await ended(dir, 'lamp'); await turnLines(dir, 'lamp'); put(dir, 'bad'); await isState(dir, 'lamp', 'tripped'); });
  assert(trippedOf(dir, 'lamp') && turnsOf(dir, 'lamp').length === 1, 'precondition: no TRIPPED.json or no line in turns.jsonl');
  const a = whole(dir); const cfg = read(path.join(dir, 'driver.json'));
  await cmd(dir, 'piece lamp update', releaseOf(shelf), 'done');
  isVersion(dir, shelf, 'after update'); onlyThisPiece(a, whole(dir), 'its memory, turns, breaker or settings changed'); assert(read(path.join(dir, 'driver.json')).equals(cfg), 'driver.json changed');
  await on(dir, async (p, t0) => {
    await isState(dir, 'lamp', 'tripped'); await goesOn(dir, t0); assert(outs(dir, 'lamp', 'v2').length === 0, 'the update took its breaker away: it ran after the restart');
    await does(dir, 'piece lamp reset'); const [l] = await saw(dir, 'lamp', 'v2');
    same(l.v.memory, { n: 41, words: 'keep me' }, 'the memory that the new version got'); same(l.v.settings, { carry: 5, item: 'salve' }, 'its settings');
    await waitFor(() => pieceOf(dir, 'lamp')?.version === '1.1.0', 30000, 'status.json to show 1.1.0'); // written a moment after the first look
  });
  assert(turnsOf(dir, 'lamp').length === 1, 'turns.jsonl lost its line');
});
t('a setting the owner never touched keeps its value when the new version ships another one, it says so, and "set carry back" takes the new one; the touched one stays', async () => {
  const { dir, shelf } = bench({ entry: { settings: { item: 'bread' } }, next: { card: { settings: { ...CARRY, carry: { ...CARRY.carry, default: 7 }, item: { ...CARRY.item, default: 'soup' } } } } });
  const r = await cmd(dir, 'piece lamp update', releaseOf(shelf), 'done'); isVersion(dir, shelf, 'after update');
  assert(/\bcarry\b/.test(r.out), `it does not say that carry keeps its value: ${short(r.out)}`);
  const has = async () => /\bcarry = (\S+?):/.exec((await does(dir, 'piece lamp')).out)?.[1]; assert(await has() === '3', `carry is now ${await has()}, want 3 as before`);
  assert(cfgOf(dir).pieces.lamp.settings.item === 'bread', `item is now ${show(cfgOf(dir).pieces.lamp)}`);
  await does(dir, 'piece lamp set carry back'); assert(await has() === '7', `after "set carry back" it is ${await has()}, want the new 7`);
});
t('an untouched setting whose old value the new version no longer allows takes the new one, it says so, and the piece goes to watch; the touched one stays', async () => {
  const { dir, shelf } = bench({ entry: { settings: { item: 'bread' } }, next: { card: { settings: { ...CARRY, carry: { ...CARRY.carry, default: 7, min: 5 } } } } }); const c = cfgOf(dir);
  const r = await cmd(dir, 'piece lamp update', releaseOf(shelf), 'done'); isVersion(dir, shelf, 'after update'); assert(/\bcarry\b/.test(r.out) && /\b7\b/.test(r.out) && /\bwatch\b/.test(r.out), `it does not say carry, 7 and watch: ${short(r.out)}`);
  const now = cfgOf(dir).pieces.lamp; assert(now.step === 'watch' && now.settings.item === 'bread' && now.crystalPerDay === c.pieces.lamp.crystalPerDay, `the entry is now ${show(now)}`);
  const shown = (await does(dir, 'piece lamp')).out; assert(/\bcarry = 7:/.test(shown), `carry is not 7: ${short(shown)}`);
});
t('everything else in the owner\'s entry stays: crystalPerDay, minutesPerHour and step live, watch and off, when the new version does no more than before', () => several({ live: 0, watch: 0, off: 0 }, async (_, step) => {
  const { dir, shelf } = bench({ entry: { step, crystalPerDay: 17, minutesPerHour: 23, settings: { carry: 4 } } }); const a = read(path.join(dir, 'driver.json'));
  await cmd(dir, 'piece lamp update', releaseOf(shelf), 'done'); isVersion(dir, shelf, step); assert(read(path.join(dir, 'driver.json')).equals(a), `driver.json changed: ${show(cfgOf(dir).pieces)}`);
}));

// ---------- files that were changed here ----------
t('a file changed here (its program, or only its page for the AI) is named and the whole update waits: not one byte changes, also with "update check"; "update anyway" takes the new ones, and the changed file is in backups/', () => several({ program: 'piece.mjs', page: 'AGENTS.md', numbers: 'try.json' }, async (n) => {
  const { dir, shelf } = bench(); const f = path.join(pieceDir(dir, 'lamp'), n); const mine = `${text(dir, n)}${n.endsWith('.mjs') ? '// my AI wrote this\n' : ' '}`; fs.writeFileSync(f, mine);
  const a = whole(dir); const srv = await F.serve(releaseOf(shelf)); let r;
  try { await type(dir, 'piece lamp update check', { env: srv.env }); let d = F.treeDiff(a, whole(dir)); assert(d.length === 0, `update check changed: ${d.join(', ')}`); r = await type(dir, 'piece lamp update', { env: srv.env }); } finally { await srv.close(); }
  verdict(r, null, { say: false }); assert(text(dir, n) === mine, `the file changed here was replaced: ${short(r.out)}`);
  assert(r.out.includes(n), `it does not name ${n}: ${short(r.out)}`); const w = F.treeDiff(a, whole(dir)); assert(w.length === 0, `the whole update must wait, and it changed: ${w.join(', ')}`);
  const olds = oldFiles(dir); const b = whole(dir); await cmd(dir, 'piece lamp update anyway', releaseOf(shelf), 'done');
  isVersion(dir, shelf, 'update anyway'); onlyThisPiece(b, whole(dir), 'update anyway'); inBackups(dir, { [n]: olds[n] }, 'update anyway');
}));
t('an AI changed the program and gave it a number of its own (1.0.7, in no list): not replaced without "anyway"', async () => {
  const { dir, shelf } = bench(); const f = path.join(pieceDir(dir, 'lamp'), 'piece.mjs'); const mine = text(dir).replace('"version":"1.0.0"', '"version":"1.0.7"'); assert(mine !== text(dir), 'setup'); fs.writeFileSync(f, mine); const a = whole(dir);
  const srv = await F.serve(releaseOf(shelf)); let r; try { r = await type(dir, 'piece lamp update', { env: srv.env }); } finally { await srv.close(); }
  verdict(r, null, { say: false }); const w = F.treeDiff(a, whole(dir)); assert(w.length === 0 && r.out.includes('piece.mjs'), `the whole update must wait and name piece.mjs; it changed: ${w.join(', ') || 'nothing'}. Screen: ${short(r.out)}`);
  await cmd(dir, 'piece lamp update anyway', releaseOf(shelf), 'done'); isVersion(dir, shelf, 'update anyway'); inBackups(dir, { 'piece.mjs': mine }, 'update anyway');
});
t('a file of the owner in the piece\'s folder that is in no version (notes.txt) stays, with update, update anyway and undo', async () => {
  const { dir, shelf } = bench(); const f = path.join(pieceDir(dir, 'lamp'), 'notes.txt'); fs.writeFileSync(f, 'mine\n');
  for (const line of ['piece lamp update', 'piece lamp undo', 'piece lamp update anyway']) { await cmd(dir, line, line.includes('undo') ? null : releaseOf(shelf), 'done'); assert(fs.existsSync(f) && read(f).toString() === 'mine\n', `"${line}" took notes.txt`); }
  isVersion(dir, shelf, 'at the end');
});
t('a file that is new in the version and that the owner already has under that name, with other words, is not replaced without "anyway"', async () => {
  const { dir, shelf } = bench({ next: { files: { 'extra.json': '{ "theirs": 1 }\n' } } }); const f = path.join(pieceDir(dir, 'lamp'), 'extra.json'); fs.writeFileSync(f, '{ "mine": 1 }\n');
  const srv = await F.serve(releaseOf(shelf)); let r; try { r = await type(dir, 'piece lamp update', { env: srv.env }); } finally { await srv.close(); }
  assert(read(f).toString() === '{ "mine": 1 }\n', `the owner's extra.json was replaced: ${short(r.out)}`);
  await cmd(dir, 'piece lamp update anyway', releaseOf(shelf), 'done'); inBackups(dir, { 'extra.json': '{ "mine": 1 }\n' }, 'update anyway'); assert(/theirs/.test(read(f)), 'update anyway did not take the new extra.json');
});

// ---------- a version that may do or use up more ----------
const MORE = { may: { may: ['trade', 'fight'] }, spends: { spends: ['crystal', 'items'] }, both: { may: ['trade', 'talk'], spends: ['crystal', 'items'] } };
const BEFORE = { card: { may: ['trade'], spends: ['crystal'] } };
t('a version whose card has more in `may`, more in `spends`, or both, goes from live to watch and says what is new; nothing else in driver.json changes', () => several(MORE, async (card) => {
  const { dir, shelf } = bench({ entry: { settings: { carry: 5 } }, first: BEFORE, next: { card } }); const c = cfgOf(dir); const a = whole(dir);
  const r = await cmd(dir, 'piece lamp update', releaseOf(shelf), 'done'); isVersion(dir, shelf, 'after update');
  c.pieces.lamp.step = 'watch'; same(cfgOf(dir), c, 'driver.json'); onlyThisPiece(a, whole(dir), 'update', { also: ['changed driver.json'] });
  const word = card.may?.[1] ?? card.spends[1]; assert(/\bwatch\b/.test(r.out) && r.out.toLowerCase().includes(word), `it does not say watch and ${word}: ${short(r.out)}`);
}));
t('the same with "update anyway" over a changed file: watch, not live', async () => {
  const { dir, shelf } = bench({ first: BEFORE, next: { card: MORE.may } }); fs.appendFileSync(path.join(pieceDir(dir, 'lamp'), 'piece.mjs'), '// mine\n');
  await cmd(dir, 'piece lamp update anyway', releaseOf(shelf), 'done'); isVersion(dir, shelf, 'update anyway'); assert(cfgOf(dir).pieces.lamp.step === 'watch', `step ${cfgOf(dir).pieces.lamp.step}`);
});
t('two versions further, where only the one in between asked for more: it still goes to watch', async () => {
  const { dir, shelf } = bench({ first: BEFORE, to: '1.1.0', next: { card: MORE.may } }); publish(shelf, 'lamp', lamp(dir, '1.2.0', { card: MORE.may }), 'A third.');
  await cmd(dir, 'piece lamp update', releaseOf(shelf), 'done'); isVersion(dir, shelf, 'after update'); assert(cfgOf(dir).pieces.lamp.step === 'watch', `step ${cfgOf(dir).pieces.lamp.step}`);
});
t('a piece that was off is never switched to live by a version that may do more; one on watch stays on watch', () => several({ off: 0, watch: 0 }, async (_, step) => {
  const { dir, shelf } = bench({ entry: { step }, first: BEFORE, next: { card: MORE.both } }); await cmd(dir, 'piece lamp update', releaseOf(shelf), 'done');
  isVersion(dir, shelf, step); const now = cfgOf(dir).pieces.lamp.step; assert(step === 'watch' ? now === 'watch' : now !== 'live', `it was ${step} and is ${now}`);
}));

// ---------- undo ----------
t('undo puts every file of the version before back byte for byte, offline too; settings, memory and turns stay; a second undo changes nothing', async () => {
  const { dir, shelf } = bench({ entry: { settings: { carry: 5 } } }); const olds = oldFiles(dir); const cfg = read(path.join(dir, 'driver.json'));
  await cmd(dir, 'piece lamp update', releaseOf(shelf), 'done'); fs.writeFileSync(path.join(pieceDir(dir, 'lamp'), 'turns.jsonl'), '{"v":1}\n');
  const a = whole(dir); await cmd(dir, 'piece lamp undo', null, 'done');
  same(oldFiles(dir), olds, 'the files after undo'); assert(read(path.join(dir, 'driver.json')).equals(cfg), 'undo changed driver.json'); assert(text(dir, 'turns.jsonl') === '{"v":1}\n', 'undo touched turns.jsonl');
  const odd = F.treeDiff(a, whole(dir)).filter((x) => !own('lamp', PF).test(x) && !/^\w+ backups\//.test(x)); assert(odd.length === 0, `undo also: ${odd.join(', ')}`);
  await refused(dir, 'piece lamp undo', null, 'a second undo');
});
t('undo after "update anyway" puts the owner\'s changed file back', async () => {
  const { dir, shelf } = bench(); fs.appendFileSync(path.join(pieceDir(dir, 'lamp'), 'piece.mjs'), '// mine\n'); const olds = oldFiles(dir);
  await cmd(dir, 'piece lamp update anyway', releaseOf(shelf), 'done'); isVersion(dir, shelf, 'update anyway'); await cmd(dir, 'piece lamp undo', null, 'done'); same(oldFiles(dir), olds, 'the files after undo');
});
t('undo when a file was changed after the update (the program, or only a page), also after "update anyway": not done, nothing changed', () => several({ program: ['piece.mjs', ''], page: ['README.md', ''], 'after anyway': ['AGENTS.md', ' anyway'] }, async ([n, word]) => {
  const { dir, shelf } = bench(); await cmd(dir, `piece lamp update${word}`, releaseOf(shelf), 'done'); isVersion(dir, shelf, 'after update');
  fs.appendFileSync(path.join(pieceDir(dir, 'lamp'), n), n.endsWith('.mjs') ? '// after the update\n' : 'after the update\n'); await refused(dir, 'piece lamp undo', null, `${n} was changed after the update`);
}));
t('undo takes away a file that only the new version has, and brings back one that it no longer had', async () => {
  const { dir, shelf } = bench({ first: { files: { 'old.json': '1\n' } }, next: { files: { 'new.json': '2\n' } } }); const before = F.tree(pieceDir(dir, 'lamp'));
  await cmd(dir, 'piece lamp update', releaseOf(shelf), 'done'); assert(text(dir, 'new.json') === '2\n', 'precondition: new.json did not come'); inBackups(dir, { 'old.json': '1\n' }, 'after update');
  await cmd(dir, 'piece lamp undo', null, 'done'); const d = F.treeDiff(before, F.tree(pieceDir(dir, 'lamp'))); assert(d.length === 0, `after undo the folder differs from before: ${d.join(', ')}`);
});
t('after an undo the same update can be taken again; an undo never raises the step: watch after a version that may do more stays watch', async () => {
  const { dir, shelf } = bench({ first: BEFORE, next: { card: MORE.may } }); const olds = oldFiles(dir);
  await cmd(dir, 'piece lamp update', releaseOf(shelf), 'done'); await cmd(dir, 'piece lamp undo', null, 'done');
  same(oldFiles(dir), olds, 'after undo'); assert(cfgOf(dir).pieces.lamp.step !== 'live', 'undo switched it to live');
  await cmd(dir, 'piece lamp update', releaseOf(shelf), 'done'); isVersion(dir, shelf, 'the second update');
});

t('six updates: undo goes back one version at a time, and the newest five are kept in backups/', async () => {
  const { dir, shelf } = bench({ to: null }); const had = [];
  for (let i = 1; i <= 6; i++) { had.push(oldFiles(dir)); publish(shelf, 'lamp', lamp(dir, `1.0.${i}`), `Number ${i}.`); await cmd(dir, 'piece lamp update', releaseOf(shelf), 'done'); }
  for (let i = 5; i >= 1; i--) { await cmd(dir, 'piece lamp undo', null, 'done'); same(oldFiles(dir), had[i], `after undo number ${6 - i}`); }
});
t('undo to a version that may do more than the one now: watch, not live; undo to one that the owner\'s settings do not fit: not done, nothing changed', async () => {
  const a = bench({ first: { card: MORE.may }, next: BEFORE }); await cmd(a.dir, 'piece lamp update', releaseOf(a.shelf), 'done'); assert(cfgOf(a.dir).pieces.lamp.step === 'live', 'precondition: a version that may do less stays live');
  await cmd(a.dir, 'piece lamp undo', null, 'done'); assert(cfgOf(a.dir).pieces.lamp.step === 'watch', `step ${cfgOf(a.dir).pieces.lamp.step} after an undo to a version that may do more`);
  const { dir, shelf } = bench({ next: { card: { settings: { ...CARRY, speed: { default: 1, min: 1, max: 9, about: 'how fast' } } } } }); await cmd(dir, 'piece lamp update', releaseOf(shelf), 'done'); await does(dir, 'piece lamp set speed 4');
  await refused(dir, 'piece lamp undo', null, 'the version before has no speed');
});

// ---------- nothing is changed when anything is wrong ----------
t('the download: each file of the piece, and the list of versions, with wrong bytes, cut off or missing: not done and nothing changed, the good files neither', () => several(Object.fromEntries(['lamp/piece.mjs', 'lamp/README.md', 'lamp/AGENTS.md', 'lamp/try.json', 'versions.json'].flatMap((n) => [[`${n} wrong`, [n, (b) => Buffer.concat([b, Buffer.from('\n')])]], [`${n} cut off`, [n, (b) => b.subarray(0, b.length - 1)]], ...(/piece\.mjs|versions/.test(n) ? [[`${n} missing`, [n, null]]] : [])])), async ([n, spoil]) => {
  const { dir, shelf } = bench(); const rel = releaseOf(shelf); const k = `scripts/pieces/${n}`; if (spoil) rel.raw = { [k]: spoil(rel.more[k]) }; else delete rel.more[k];
  await refused(dir, 'piece lamp update', rel, 'wrong bytes'); await refused(dir, 'piece lamp update anyway', rel, 'wrong bytes');
}));
t('GitHub\'s record names another id for one file: not done, nothing changed; and offline: update, update check and update anyway change nothing', async () => {
  const { dir, shelf } = bench(); await refused(dir, 'piece lamp update', releaseOf(shelf, { sha: { 'scripts/pieces/lamp/AGENTS.md': 'a'.repeat(40) } }), 'another id');
  for (const l of ['piece lamp update', 'piece lamp update check', 'piece lamp update anyway']) await refused(dir, l, null, 'offline');
});
t('a piece of the owner\'s own that is in no release, and a name that is not there: nothing changed', async () => {
  const { dir, shelf } = bench({ pieces: { mine: { ask: 'never' } } });
  // "`update` says so and changes nothing": the page does not say whether that is done: or not done:, so any verdict will do.
  for (const l of ['piece mine update', 'piece mine update anyway']) { const a = whole(dir); const r = await cmd(dir, l, releaseOf(shelf), null); const d = F.treeDiff(a, whole(dir)); assert(d.length === 0, `"${l}" changed: ${d.join(', ')}`); assert(/\bown\b/i.test(r.out), `it does not say that the piece is your own: ${short(r.out)}`); }
  for (const l of ['piece mine undo', 'piece nobody update', 'piece nobody undo']) await refused(dir, l, releaseOf(shelf), 'no such piece');
});
const PROGRAMS = {
  'not a program': (s) => `${s}\nexport const = ;\n`,
  'throws when it is loaded': (s) => `${s}\nthrow new Error('held-out');\n`,
  'the card of another piece': (s) => s.replace('"name":"lamp"', '"name":"torch"'),
  'another number on its card than in the list': (s) => s.replace('"version":"1.1.0"', '"version":"1.0.5"'),
  'no card': (s) => s.replace('export const piece =', 'const piece ='),
  'no takeTurn': (s) => s.replace('export async function takeTurn', 'async function takeTurn'),
  'needs a file that is not there': (s) => `import './nowhere.mjs';\n${s}`,
};
t('the program: a new version that does not load, has no card, another name or number, or lacks a file is refused, with GitHub\'s ids right; nothing changed', () => several(PROGRAMS, async (spoil) => {
  const { dir, shelf } = bench(); const good = text(shelf); const bad = spoil(good); assert(bad !== good, 'setup: the program was not spoiled');
  // First the list with the bad program in it, if the starter's own tool takes it; else the good list and the bad program.
  const f = path.join(shelf, 'pieces', 'lamp', 'piece.mjs'); fs.writeFileSync(f, bad); spawnSync(process.execPath, ['piece-versions.mjs', 'add', 'lamp', SECOND, '--again'], { cwd: shelf });
  fs.writeFileSync(f, bad); await refused(dir, 'piece lamp update', releaseOf(shelf), 'a bad program'); await refused(dir, 'piece lamp update anyway', releaseOf(shelf), 'a bad program');
}));
const SETTINGS = {
  'the setting is gone': { card: { settings: { item: CARRY.item } } },
  'out of its new range': { card: { settings: { ...CARRY, carry: { ...CARRY.carry, max: 4 } } } },
  'another kind': { card: { settings: { ...CARRY, carry: { default: 'many', about: 'x' } } } },
  'its own check says no': { check: "return settings.carry === 5 ? 'carry 5 is too many' : null;" },
};
t('the settings: a version that the owner\'s carry = 5 does not fit is refused, names carry, and changes nothing', () => several(SETTINGS, async (next) => {
  const { dir, shelf } = bench({ entry: { settings: { carry: 5 } }, next }); const r = await refused(dir, 'piece lamp update', releaseOf(shelf), 'settings'); assert(/carry/.test(r.out), `it does not name carry: ${short(r.out)}`);
  await refused(dir, 'piece lamp update anyway', releaseOf(shelf), 'settings');
}));
const newerDriver = async (card) => {
  const { dir, shelf } = bench(); const files = lamp(dir, '1.1.0', { card }); fs.writeFileSync(path.join(shelf, 'pieces/lamp/piece.mjs'), files['piece.mjs']);
  spawnSync(process.execPath, ['piece-versions.mjs', 'add', 'lamp', SECOND, '--again'], { cwd: shelf }); fs.writeFileSync(path.join(shelf, 'pieces/lamp/piece.mjs'), files['piece.mjs']);
  await refused(dir, 'piece lamp update', releaseOf(shelf), 'a newer driver');
  await refused(dir, 'piece lamp update anyway', releaseOf(shelf), 'a newer driver');
};
t('a version that needs a newer driver (a newer plug standard, or a word in `may` that this driver does not know) is refused, and nothing changes', () => several({ standard: { standard: 'agent-piece/9' }, may: { may: ['trade', 'teleport'] } }, newerDriver));
t('the same for a `needs` on its card that is not here: a word that is no read or command of this driver, a piece that is not here, also next to a note', () => several({ word: { needs: ['teleport'] }, piece: { needs: ['torch'] }, 'next to a note': { needs: ['trade@1', 'teleport'] } }, newerDriver));
t('a note from another piece in `needs` (trade@1), which nobody here gives, is no reason to refuse; nor are a read and a command that the driver has', () => several({ note: ['trade@1'], here: ['agents', 'trade'] }, async (needs) => {
  const { dir, shelf } = bench({ next: { card: { needs } } }); const a = whole(dir); await cmd(dir, 'piece lamp update', releaseOf(shelf), 'done'); isVersion(dir, shelf, show(needs)); onlyThisPiece(a, whole(dir), 'update');
}));

// ---------- a driver that runs ----------
const still = (dir) => ({ piece: F.tree(pieceDir(dir, 'lamp')), cfg: read(path.join(dir, 'driver.json')).toString(), old: F.tree(path.join(dir, 'backups')) });
t('while a driver runs with the piece live, or on watch: update, update anyway and undo are refused and change nothing; update check still answers; after "piece lamp off" the update goes in and the new version runs without a restart', () => several({ live: 0, watch: 0 }, async (_, step) => {
  const { dir, shelf } = bench({ entry: { step }, to: '1.0.1' });
  // One update before the driver starts, so that there is something to undo.
  await cmd(dir, 'piece lamp update', releaseOf(shelf), 'done'); isVersion(dir, shelf, 'precondition'); publish(shelf, 'lamp', lamp(dir, '1.1.0', { ask: "say('v2'); return null;" }), 'The next one.');
  await on(dir, async () => {
    await isState(dir, 'lamp', 'on'); const a = still(dir);
    for (const l of ['piece lamp update', 'piece lamp update anyway', 'piece lamp undo']) { const r = await cmd(dir, l, releaseOf(shelf), 'not done'); same(still(dir), a, `"${l}" while it is ${step}`); assert(/\boff\b/.test(r.out), `it does not say to switch it off: ${short(r.out)}`); }
    await cmd(dir, 'piece lamp update check', releaseOf(shelf), 'done'); same(still(dir), a, 'update check');
    await does(dir, 'piece lamp off'); await isState(dir, 'lamp', 'off'); await cmd(dir, 'piece lamp update', releaseOf(shelf), 'done'); isVersion(dir, shelf, 'with the piece off');
    await does(dir, `piece lamp ${step}`); await saw(dir, 'lamp', 'v2'); await waitFor(() => pieceOf(dir, 'lamp')?.version === '1.1.0', 30000, 'status.json to show 1.1.0');
  });
}));
// The piece is off, or no driver runs, when the update begins; its last file is on the way; then the piece is on in a running
// driver. Refusing the switch or the start instead would keep the promise as well, and passes.
const inTheMiddle = async (dir, shelf, turnOn) => {
  const srv = await F.serve(releaseOf(shelf, { hold: ['pieces/lamp/piece.mjs'] })); const u = type(dir, 'piece lamp update', { env: srv.env });
  try {
    await waitFor(() => srv.held.length > 0, 30000, 'the update to ask for piece.mjs');
    if (await turnOn()) { const a = still(dir); srv.releaseHeld(); const r = await u; const b = still(dir); assert(show(a) === show(b), `the piece is on in a running driver, and the update went in (${F.treeDiff(a.piece, b.piece).join(', ')}): ${short(r.out)}`); verdict(r, 'not done', { say: false }); }
  } finally { srv.releaseHeld(); await u; await srv.close(); }
};
t('the piece is switched on while the update downloads (a driver runs, the piece was off): it is on now, so nothing is changed', async () => {
  const { dir, shelf } = bench({ entry: { step: 'off' } });
  await on(dir, async () => { await isState(dir, 'lamp', 'off'); await inTheMiddle(dir, shelf, async () => { const r = await type(dir, 'piece lamp live'); if (r.code !== 0) return false; await isState(dir, 'lamp', 'on'); return true; }); });
});
t('a driver is started with the piece live while the update downloads: nothing is changed', async () => {
  const { dir, shelf } = bench(); let p = null;
  try {
    await inTheMiddle(dir, shelf, async () => { p = start(dir, LOOP, { timeoutMs: 120000 }); return waitFor(() => (p.child.exitCode !== null ? 'ended' : pieceOf(dir, 'lamp')?.state === 'on' && 'on'), 40000, 'the driver to have the piece on, or to refuse to start').then((x) => x === 'on'); });
  } finally { if (p) await end(p); }
});
// "while an update runs, `watch`, `live` and `set` say no and ask you to type them again after it" (references/pieces.md; an
// older text let them wait). So: not done, with driver.json as it was; the update goes in; afterwards the command works.
const WAITS = { live: ['off', 'piece lamp live', (e) => e.step === 'live'], watch: ['off', 'piece lamp watch', (e) => e.step === 'watch'], 'from live to watch': ['live', 'piece lamp watch', (e) => e.step === 'watch'], set: ['off', 'piece lamp set carry 5', (e) => e.settings?.carry === 5] };
t('watch, live and set say no while an update downloads, and ask to type them again after it: driver.json does not change, the update goes in, and the same command works after it', () => several(WAITS, async ([step, line, has]) => {
  const { dir, shelf } = bench({ entry: { step } }); const f = path.join(dir, 'driver.json'); const cfg = read(f).toString();
  const srv = await F.serve(releaseOf(shelf, { hold: ['pieces/lamp/piece.mjs'] })); const u = type(dir, 'piece lamp update', { env: srv.env }); let c = null;
  try {
    await waitFor(() => srv.held.length > 0, 30000, 'the update to ask for piece.mjs'); let ended = false; c = type(dir, line).then((r) => { ended = true; return r; });
    await waitFor(() => ended, 30000, `"${line}" to answer while the update runs`); const r = verdict(await c, 'not done', { say: false });
    assert(/update/i.test(r.out) && r.out.includes(`driver.mjs ${line}`), `it does not name the update and ask to type the same line after it: ${short(r.out)}`); assert(read(f).toString() === cfg, `"${line}" said not done and changed driver.json`);
  } finally { srv.releaseHeld(); await u; await c; await srv.close(); }
  verdict(await u, 'done'); isVersion(dir, shelf, 'the update'); await does(dir, line);
  assert(has(cfgOf(dir).pieces.lamp), `after "${line}": ${show(cfgOf(dir).pieces.lamp)}`);
}));
