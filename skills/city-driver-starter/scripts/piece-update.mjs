// piece-update.mjs: bring one piece to the version in the newest release, and go back one (0.7.0). `node driver.mjs piece <name> update`.
// A piece has its own number, so it can change without a new driver. The settings, the memory, the log of turns and a tripped breaker stay.
// The driver hands over what it needs (`h`), so this file knows no City and no token.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { MAY, isCommand, isRead } from './piece-prices.mjs';

const NAME = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,40}(?:\.[A-Za-z0-9_-]{1,20})?\.(?:mjs|md|json)$/, FOLDER = /^[a-z][a-z0-9-]{0,20}$/, PLACE = /^skills\/[a-z][a-z0-9-]{0,40}\/scripts$/, plainFile = (n) => NAME.test(n) && !/^(?:memory|turns|tripped)/i.test(n),
  FILE = { test: (n) => { const p = String(n).split('/'); return p.length === 1 ? plainFile(n) : p.length === 2 && FOLDER.test(p[0]) && NAME.test(p[1]); } },   // `finders/board.mjs`: one folder deep, no more
  SHA = /^[0-9a-f]{40}$/, KEPT = 5;
const writeIn = (dir, n, b, write = fs.writeFileSync) => { const f = path.join(dir, n); fs.mkdirSync(path.dirname(f), { recursive: true }); write(f, b); };
/** A folder of the piece that is a link leads into a folder of the owner's: nothing is written or taken away there. */
const noLinks = (h, names) => { for (const d of new Set(names.filter((n) => n.includes('/')).map((n) => n.split('/')[0]))) if (fs.lstatSync(path.join(folderOf(h), d), { throwIfNoEntry: false })?.isSymbolicLink()) throw new h.Refuse(`pieces/${h.name}/${d} is a link to another folder. Nothing was changed`); };
const isMap = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const folderOf = (h) => path.join(h.dir, 'pieces', h.name), oldOnes = (h) => path.join(h.dir, 'backups', 'pieces', h.name);
const shaOf = (h, f) => { try { return h.gitBlobSha(fs.readFileSync(f)); } catch { return null; } };
/** What the newer (or older) card may do or use up that this one does not. */
const more = (from, to) => [...to.may.filter((x) => !from.may.includes(x)).map((x) => `may ${x}`), ...to.spends.filter((x) => !from.spends.includes(x)).map((x) => `can use up ${x}`)];

/** The lock of a dead update. One at a time may look at it again and put its own in its place, in one step: the lock is never away, so nobody slips in between. */
function takeOver(h, lock, old, text) {
  const door = `${lock}.take`, mine = `${lock}.${process.pid}`, busy = () => new h.Refuse('another update has just started here. Wait for it, then type the same command again'), read = () => { try { return fs.readFileSync(lock, 'utf8'); } catch { return null; } };
  if (old === null) { try { return fs.writeFileSync(lock, text, { flag: 'wx' }); } catch { throw busy(); } }   // it went away by itself: that update is done
  try { fs.writeFileSync(door, '', { flag: 'wx' }); } catch { try { if (Date.now() - fs.statSync(door).mtimeMs > 60_000) fs.rmSync(door, { force: true }); } catch { /* gone */ } throw busy(); }   // left by one that was killed right here: gone for the next try
  try { if (read() !== old) throw busy(); fs.writeFileSync(mine, text); fs.renameSync(mine, lock); } finally { fs.rmSync(mine, { force: true }); fs.rmSync(door, { force: true }); }
}
/** One at a time, and never while a driver has this piece in its hands. */
function hold(h) {
  if (h.running && h.step !== 'off') throw new h.Refuse(`${h.name} is on, and a driver runs. Switch it off first: type: ${h.ex('off')}. Then type this again, and switch it back on`);
  const where = folderOf(h); if (h.file !== path.join(where, 'piece.mjs')) throw new h.Refuse(`the settings say that ${h.name} is your own file, so there is nothing to update. Without "file" in its settings it is pieces/${h.name}/`);
  const there = fs.lstatSync(where, { throwIfNoEntry: false }); if (h.isNew && there) throw new h.Refuse(fs.existsSync(path.join(where, 'piece.mjs')) ? `there is a folder pieces/${h.name} already. For a newer version, type: ${h.ex('update')}` : `there is a folder pieces/${h.name} already, with no program in it. Look at what is in it and give it another name, then type: ${h.ex('get')}`);
  if (!h.isNew && there.isSymbolicLink()) throw new h.Refuse(`pieces/${h.name} is a link to another folder: update that one`);
  const lock = path.join(h.dir, '.update.lock'), text = JSON.stringify({ pid: process.pid, at: new Date().toISOString() });
  try { fs.writeFileSync(lock, text, { flag: 'wx' }); } catch {
    let l = null, old = null; try { old = fs.readFileSync(lock, 'utf8'); l = JSON.parse(old); } catch { /* stale */ }
    if (l && h.pidAlive(l.pid) && Date.now() - Date.parse(l.at) < 30 * 60_000) throw new h.Refuse(`another update is running here (process ${l.pid}). Wait for it, then type the same command again`);
    if (old === '' && Date.now() - (fs.statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? 0) < 10_000) throw new h.Refuse('another update has just started here. Wait for it, then type the same command again');   // made, and not written yet
    takeOver(h, lock, old, text);
  }
  return () => fs.rmSync(lock, { force: true });
}
/** The download took a while. Did somebody switch the piece on in a running driver, or change its settings? Asked right before the first change. */
function still(h, was) {
  const n = h.fresh(); if (n.running && n.step !== 'off') throw new h.Refuse(`${h.name} was switched on while this ran, and a driver runs. Nothing was changed. Switch it off first: type: ${h.ex('off')}. Then type the same command again`);
  if (JSON.stringify([n.step, n.settings]) !== was) throw new h.Refuse(`the settings of ${h.name} were changed while this ran. Nothing was changed. Type the same command again`);
}
/** What the new card needs and nobody here has: a read, a command, a right, a note (`trade@1` comes from another piece, and may come later) or a piece. */
const lacking = (h, card, was) => card.needs.find((x) => !was.includes(x) && !isRead(x) && !isCommand(x) && !MAY.includes(x) && !x.includes('@') && !(NAME.test(`${x}.md`) && fs.existsSync(path.join(h.dir, 'pieces', x, 'piece.mjs'))));
/** Is this program good, and do the owner's settings fit it? Its card, or a refusal. */
async function look(h, file, what) {
  const r = await h.P.readCard(file), no = r.why ?? h.P.cardProblem(r.card, h.name, { turns: r.turns, driver: h.driver }); if (no) throw new h.Refuse(`${what} can't be used here: ${h.plain(no, 200)}. Nothing was changed. To see ${h.name} as it is, type: ${h.ex('')}`);
  const s = h.P.settingsOf(r.card, h.settings).why; if (s) throw new h.Refuse(`your settings don't fit ${what}: ${h.plain(s, 200)}. Nothing was changed. To put a setting back as it was shipped, type: ${h.ex('set <setting> back')}`); return r.card;
}
/** Put these files in place, all or none. `files`: { name: bytes, or null to take it away }. The old ones go to backups/ first. */
function swap(h, files, { from, to, back = false, gone = {} }) {   // `back`: an undo. Its own copy has a name that no undo looks at
  const where = folderOf(h), stamp = `${back ? 'undo-' : ''}${new Date().toISOString().replace(/[:.]/g, '-')}`, keep = path.join(oldOnes(h), stamp), row = {}; fs.mkdirSync(keep, { recursive: true });
  for (const [n, b] of Object.entries(files)) { const f = path.join(where, n), was = shaOf(h, f); if (was) writeIn(keep, n, fs.readFileSync(f)); row[n] = { from: was, to: b ? h.gitBlobSha(b) : null }; }
  h.writeWhole(path.join(keep, 'update.json'), JSON.stringify({ v: 1, piece: h.name, from, to, files: row, ...(Object.keys(gone).length ? { gone } : {}) }, null, 1) + '\n');
  const put = (n, b) => { const f = path.join(where, n); if (b) writeIn(where, n, b, h.writeWhole); else fs.rmSync(f, { force: true }); }, quiet = () => {}; process.on('SIGINT', quiet); process.on('SIGTERM', quiet);   // no Ctrl+C in the middle
  try { for (const [n, b] of Object.entries(files)) { put(n, b); if (shaOf(h, path.join(where, n)) !== row[n].to) throw new Error(`${n} did not read back as written`); } } catch (e) {
    for (const [n, x] of Object.entries(row)) put(n, x.from ? fs.readFileSync(path.join(keep, n)) : null); fs.rmSync(keep, { recursive: true, force: true }); throw new h.Refuse(`the files could not be put in place (${h.plain(e.message, 100)}), so the old ones are back. Type the same command again`);
  } finally { process.off('SIGINT', quiet); process.off('SIGTERM', quiet); }
  if (!back) for (const old of fs.readdirSync(oldOnes(h)).filter((n) => /^\d{4}-/.test(n)).sort().slice(0, -KEPT)) fs.rmSync(path.join(oldOnes(h), old), { recursive: true, force: true }); return path.relative(h.dir, keep);
}
/** A version that may do more starts on watch: the owner said yes to the old one. Before the files change, so it is never live by accident. */
async function toWatch(h, was, card) { const m = more(was, card); if (!m.length) return ''; if (h.step === 'live') await h.setStep('watch'); return ` New in it: it ${m.join(', ')}.${h.step === 'live' ? ` So it is on watch now. When you have seen what it would do, type: ${h.ex('live')}` : ''}`; }

/** The newest update that was not undone: { at, rec } or null. */
function lastOne(h) {
  try { for (const s of fs.readdirSync(oldOnes(h)).filter((n) => /^\d{4}-/.test(n)).sort().reverse()) { let r = null; try { r = JSON.parse(fs.readFileSync(path.join(oldOnes(h), s, 'update.json'), 'utf8')); } catch { continue; } if (r?.piece === h.name && isMap(r.files) && !r.undoneAt) return { at: path.join(oldOnes(h), s), rec: r }; } } catch { /* no backups */ } return null;
}
/** Was the last update killed half way? Then some files are the new ones and some still the old ones. */
function halfDone(h) { const rows = Object.entries(lastOne(h)?.rec.files ?? {}).filter(([, x]) => isMap(x) && x.from !== x.to).map(([n, x]) => { const s = shaOf(h, path.join(folderOf(h), n)); return s === x.to ? 'new' : s === x.from ? 'old' : '?'; }); return rows.includes('new') && rows.includes('old'); }
/** Values that an update wrote down for the owner (see below), for as long as the owner has not changed them: { setting: value }. */
const keptFile = (h) => path.join(oldOnes(h), 'kept.json');
function keptOf(h) { let k = null; try { k = JSON.parse(fs.readFileSync(keptFile(h), 'utf8')); } catch { /* none */ } return Object.fromEntries(Object.entries(isMap(k) ? k : {}).filter(([n, v]) => Object.hasOwn(h.settings, n) && JSON.stringify(h.settings[n]) === JSON.stringify(v))); }
/** Shipped values that are other ones now, of settings the owner never touched: the old values stay until the owner says otherwise. { more, says } */
function sameAsBefore(h, was, card) {
  const more = {}, says = [], shown = (v) => (v === '' ? 'empty' : h.plain(typeof v === 'string' ? v : JSON.stringify(v), 60)); for (const [k, s] of Object.entries(card.settings)) {
    const old = isMap(was?.settings) && Object.hasOwn(was.settings, k) ? was.settings[k]?.default : undefined; if (old === undefined || Object.hasOwn(h.settings, k) || JSON.stringify(old) === JSON.stringify(s.default)) continue;
    if (h.P.settingsOf(card, { ...h.settings, [k]: old }).why) { says.push({ k, text: `${k} is ${shown(s.default)} now: the old ${shown(old)} is no longer possible`, watch: true }); continue; }
    more[k] = old; says.push({ k, text: `${k} ships as ${shown(s.default)} now, and yours stays ${shown(old)}. To take the new one, type: ${h.ex(`set ${k} back`)}` });
  } return { more, says };
}

export async function updatePiece(h, { check = false, anyway = false } = {}) {
  const let_go = check ? () => {} : hold(h), began = JSON.stringify([h.step, h.settings]); let stage = null;
  try {
    if (!anyway && halfDone(h)) throw new h.Refuse(`the last update of ${h.name} was cut off half way, so it is part old and part new. To put the old one back, type: ${h.ex('undo')}`);
    const where = folderOf(h), mine = await h.P.readCard(h.file), have = mine.card?.version ?? null, base = `${h.starter}/scripts/pieces`;
    const rel = await h.fetchCapped(`${h.urls.api}/repos/${h.repo}/releases/latest`, { json: true, maxBytes: 2 << 20 }), tag = rel?.tag_name; if (typeof tag !== 'string' || !/^v\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(tag)) throw new Error('GitHub\'s answer has no release tag like v0.16.0');
    const list = async (sub) => { const l = await h.fetchCapped(`${h.urls.api}/repos/${h.repo}/contents/${sub}?ref=${tag}`, { json: true, maxBytes: 2 << 20 }); if (!Array.isArray(l)) throw new Error(`release ${tag} has no ${sub}`); return l; };
    const get = async (sub, n, sha) => { const b = await h.fetchCapped(`${h.urls.raw}/${h.repo}/${tag}/${sub}/${n}`, { maxBytes: 1 << 20 }); if (h.gitBlobSha(b) !== sha) throw new Error(`${n} from release ${tag} does not match GitHub's own record of it (a broken or changed download)`); return b; };
    const own = () => { if (h.isNew) throw new h.Refuse(`the newest release (${tag}) has no piece ${h.name}. Nothing was changed`); return `the newest release (${tag}) has no piece ${h.name}: it is your own. Nothing was changed.`; };
    const all = await list(base), inIt = all.some((x) => x?.type === 'dir' && x.name === h.name), book = all.find((x) => x?.type === 'file' && x.name === 'versions.json' && SHA.test(x.sha)); if (!book) { if (!inIt) return own(); throw new Error(`release ${tag} has no list of versions`); }
    let rows; { const text = (await get(base, 'versions.json', book.sha)).toString('utf8'); try { rows = JSON.parse(text)[h.name]; } catch { throw new Error(`the list of versions in release ${tag} can't be read`); } }
    // a piece that is a skill of its own stays in that skill's folder, and the list says which one (`from`) and which of its files belong to the piece
    const from = isMap(rows) ? rows.from : undefined; if (!inIt && from === undefined) return own(); if (from !== undefined && !PLACE.test(from)) throw new Error(`the list of versions in release ${tag} names a place for ${h.name} that is no skill`); if (!isMap(rows)) throw new Error(`the list of versions in release ${tag} does not know ${h.name}`);
    const at = from ?? `${base}/${h.name}`, latest = Object.keys(rows).filter((v) => h.compareVersions(v, v) === 0).sort(h.compareVersions).at(-1), named = isMap(rows[latest]?.files) ? rows[latest].files : {}, folders = [...new Set(Object.keys(named).filter((n) => n.includes('/') && FILE.test(n)).map((n) => n.split('/')[0]))].slice(0, 5);
    const found = [...await list(at)]; for (const d of folders) for (const x of await list(`${at}/${d}`)) if (x?.type === 'file') found.push({ ...x, name: `${d}/${x.name}` });
    const there = found.filter((x) => x?.type === 'file' && FILE.test(x.name) && SHA.test(x.sha) && Object.hasOwn(named, x.name)); if (there.length > 60) throw new Error(`release ${tag} has more than 60 files of ${h.name}`);
    for (const [n, sha] of Object.entries(named)) if (there.find((x) => x.name === n)?.sha !== sha) throw new Error(`${h.plain(n, 60)} of ${h.name} in release ${tag} is not the one in its list of versions`);
    if (new Set(there.map((x) => x.name.toLowerCase())).size !== there.length) throw new Error(`release ${tag} has two files of ${h.name} with the same name`); const main = there.find((x) => x.name === 'piece.mjs'); if (!main) throw new Error(`release ${tag} has no program for ${h.name}`);
    const cmp = latest ? h.compareVersions(latest, have ?? '0.0.0') : null; if (cmp === null) throw new Error(`the list of versions in release ${tag} can't be read`);
    const others = cmp === 0 ? there.filter((x) => shaOf(h, path.join(where, x.name)) !== x.sha).map((x) => x.name) : [];   // the same number, and other files: changed here, or copied by hand from another place
    if (cmp < 0 || (cmp === 0 && !(others.length && anyway))) return `${h.name} ${have} is ${cmp ? 'newer than the newest release' : 'the newest'} (${tag}).${others.length ? ` But ${others.length} of its files ${others.length === 1 ? 'is not the one' : 'are not the ones'} in the release: ${others.slice(0, 5).join(', ')}${others.length > 5 ? ' and more' : ''}. If you or your AI changed them, all is well. To take the ones from the release (the old files go to backups/), type: ${h.ex('update anyway')}.` : ''} Nothing was changed.`;
    if (!h.isNew) h.out(`  You have ${h.name} ${have ?? '(no number)'}, and release ${tag} has ${latest}.`); if (!h.isNew) for (const v of Object.keys(rows).filter((x) => h.compareVersions(x, have ?? '0.0.0') === 1).sort(h.compareVersions)) if (typeof rows[v]?.note === 'string') h.out(`  ${v}: ${h.plain(rows[v].note, 300)}`);
    // did somebody work on the files here? The list knows what each version looked like
    const shipped = isMap(rows[have]?.files) ? rows[have].files : null, touched = there.map((x) => x.name).filter((n) => { const s = shaOf(h, path.join(where, n)); return s !== null && s !== shipped?.[n]; });
    if (touched.length && !anyway) { const l = `${touched.join(' and ')} ${touched.length === 1 ? 'was' : 'were'} changed here since ${h.name} ${have} came out`; if (check) return `${l}, so an update would leave it as it is. Nothing was changed.`; throw new h.Refuse(`${l}, by you or your AI. An update would replace that. To take the new one all the same (the old files go to backups/), type: ${h.ex('update anyway')}`); }
    if (check) return `there is a newer ${h.name}. To take it, type: ${h.ex('update')}. Nothing was changed.`;
    noLinks(h, [...there.map((x) => x.name), ...Object.keys(shipped ?? {})]); const files = {}; for (const x of there) files[x.name] = await get(at, x.name, x.sha); for (const n of Object.keys(shipped ?? {})) if (FILE.test(n) && !Object.keys(files).some((f) => f.toLowerCase() === n.toLowerCase()) && shaOf(h, path.join(where, n)) === shipped[n]) files[n] = null;   // a file the new one no longer has
    fs.mkdirSync(path.join(h.dir, 'pieces'), { recursive: true }); stage = fs.mkdtempSync(path.join(h.dir, 'pieces', '.update-')); for (const [n, b] of Object.entries(files)) if (b) { writeIn(stage, n, b); if (n.endsWith('.mjs')) try { execFileSync(process.execPath, ['--check', path.join(stage, n)], { stdio: 'ignore', timeout: 60_000 }); } catch { throw new h.Refuse(`${n} of ${h.name} ${latest} is not a good program (Node can't read it), so it stays out. Nothing was changed. To see ${h.name} as it is, type: ${h.ex('')}`); } }
    // a value an earlier update wrote down, for a setting that is gone now: it goes too
    const kept_ = keptOf(h), next = (await h.P.readCard(path.join(stage, 'piece.mjs'))).card, gone = isMap(next?.settings) ? Object.keys(kept_).filter((k) => !Object.hasOwn(next.settings, k)) : [], were = Object.fromEntries(gone.map((k) => [k, kept_[k]])); for (const k of gone) { delete kept_[k]; h.settings = Object.fromEntries(Object.entries(h.settings).filter(([n]) => n !== k)); }
    const card = await look(h, path.join(stage, 'piece.mjs'), `${h.name} ${latest}`); if (card.version !== latest) throw new Error(`the program in release ${tag} says ${h.plain(card.version, 20)}, and its list says ${latest}`);
    const lacks = lacking(h, card, mine.card?.needs ?? []); if (lacks !== undefined) throw new h.Refuse(`${h.name} ${latest} needs ${h.plain(lacks, 60)}, and that is not here. Nothing was changed. Perhaps it needs a newer driver: to look for one, type: ${h.ex('').replace(/ piece .*$/, ' update --check')}`);
    const same = sameAsBefore(h, mine.card, card); const no = (await h.P.readCard(path.join(stage, 'piece.mjs'), 5000, { ...h.settings, ...same.more })).no;
    if (no && !(await h.P.readCard(h.file, 5000, h.settings)).no) throw new h.Refuse(`your settings don't fit ${h.name} ${latest}: ${h.plain(no, 200)}. Nothing was changed`);
    still(h, began); if (gone.length || Object.keys(same.more).length) { await h.setSettings(same.more, gone); fs.mkdirSync(oldOnes(h), { recursive: true }); h.writeWhole(keptFile(h), JSON.stringify({ ...kept_, ...same.more }, null, 1) + '\n'); } for (const x of same.says) h.out(`  ${x.text}.`);
    if (h.isNew) {   // nothing was here before, so there is nothing to go back to
      for (const [n, b] of Object.entries(files)) if (b && shaOf(h, path.join(stage, n)) !== h.gitBlobSha(b)) throw new Error(`${n} did not read back as written`);
      if (h.step !== 'off') await h.setStep('off'); fs.chmodSync(stage, 0o755); fs.renameSync(stage, where); stage = null;   // the whole folder in one step: cut off before it, there is none, and `get` works again
      return `${h.name} ${latest} is here, in pieces/${h.name}/. It is off, and may spend ${h.crystalPerDay} crystal a day${h.crystalPerDay ? ' once it is on (that is still in your settings)' : ''}. What it does and what it needs first is in pieces/${h.name}/README.md. To see its settings, type: ${h.ex('')}`;
    }
    let extra = await toWatch(h, mine.card ?? { may: [], spends: [] }, card); if (!extra && h.step === 'live' && same.says.some((x) => x.watch)) { await h.setStep('watch'); extra = ` It is on watch now. When you have seen what it would do, type: ${h.ex('live')}`; }
    const kept = swap(h, files, { from: have, to: latest, gone: were });
    return `${h.name} is ${latest} now (it was ${have ?? 'without a number'}). ${same.says.some((x) => x.watch) ? 'A setting changed, see above. What it remembers is as it was' : 'Your settings and what it remembers are as they were'}. The old files are in ${kept}. To go back, type: ${h.ex('undo')}.${extra}`;
  } catch (e) { if (e instanceof h.Refuse) throw e; throw new h.Refuse(`${h.plain(e.message, 240)}. Nothing was changed. Wait a while, then type: ${h.ex(h.isNew ? 'get' : 'update')}`); } finally { if (stage) fs.rmSync(stage, { recursive: true, force: true }); let_go(); }
}
export async function undoPiece(h) {
  const let_go = hold(h), began = JSON.stringify([h.step, h.settings]); let stage = null;
  try {
    const where = folderOf(h), { at = null, rec = null } = lastOne(h) ?? {};
    if (!rec) throw new h.Refuse(`there is no update of ${h.name} to undo. To see it, type: ${h.ex('')}`);
    noLinks(h, Object.keys(rec.files)); for (const [n, x] of Object.entries(rec.files)) { if (!FILE.test(n) || !isMap(x)) throw new h.Refuse(`the note of the last update names a file that no update writes (${h.plain(n, 40)}). To see ${h.name}, type: ${h.ex('')}`); if (![x.to, x.from].includes(shaOf(h, path.join(where, n)))) throw new h.Refuse(`${n} was changed after that update, so going back would lose the change. The old files are in ${path.relative(h.dir, at)}. To see ${h.name}, type: ${h.ex('')}`); if (x.from && shaOf(h, path.join(at, n)) !== x.from) throw new h.Refuse(`the old ${n} in ${path.relative(h.dir, at)} is not as it was. To see ${h.name}, type: ${h.ex('')}`); }
    stage = fs.mkdtempSync(path.join(h.dir, 'pieces', '.update-')); const files = {}; for (const [n, x] of Object.entries(rec.files)) { files[n] = x.from ? fs.readFileSync(path.join(at, n)) : null; if (files[n]) writeIn(stage, n, files[n]); }
    const now = await h.P.readCard(h.file), card = await look(h, path.join(stage, 'piece.mjs'), `${h.name} ${h.plain(rec.from ?? '', 20)}`.trim()); still(h, began);
    // what that update took out of the settings comes back, unless the owner has set it since
    const again = Object.fromEntries(Object.entries(isMap(rec.gone) ? rec.gone : {}).filter(([k]) => Object.hasOwn(card.settings, k) && !Object.hasOwn(h.settings, k)));
    if (Object.keys(again).length && !h.P.settingsOf(card, { ...h.settings, ...again }).why) { const kept_ = keptOf(h); await h.setSettings(again); h.writeWhole(keptFile(h), JSON.stringify({ ...kept_, ...again }, null, 1) + '\n'); }
    const extra = await toWatch(h, now.card ?? { may: [], spends: [] }, card);
    const quiet = swap(h, files, { from: rec.to, to: rec.from, back: true }); fs.rmSync(path.join(h.dir, quiet), { recursive: true, force: true });   // going back is not one more step to undo
    h.writeWhole(path.join(at, 'update.json'), JSON.stringify({ ...rec, undoneAt: new Date().toISOString() }, null, 1) + '\n'); return `${h.name} is ${rec.from ?? 'as it was'} again (it was ${rec.to}). Your settings and what it remembers are as they were.${extra}`;
  } finally { if (stage) fs.rmSync(stage, { recursive: true, force: true }); let_go(); }
}
