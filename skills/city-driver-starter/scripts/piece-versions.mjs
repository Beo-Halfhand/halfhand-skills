#!/usr/bin/env node
// piece-versions.mjs: writes pieces/versions.json, the list `piece <name> update` goes by: what each version of each piece looked like (0.7.0).
// For the maintainer, before a release. A version that came out never changes: a piece with other files needs a new number.
//   node piece-versions.mjs check                       are all pieces in the list, as they are now? exit 1 if not
//   node piece-versions.mjs add stocker "what is new"   put the version on its card in the list
//   node piece-versions.mjs add stocker "…" --again     the same number again, only while it has not been released
// A piece that is a skill of its own has a `from` in the list, the folder it stays in: "from": "skills/standing-orders/scripts". Its tests are not part of it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitBlobSha } from './driver.mjs';
import { cardProblem, readCard } from './pieces.mjs';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'pieces'), BOOK = path.join(DIR, 'versions.json'), ROOT = path.resolve(DIR, '../../../..');
const NAME = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,40}(?:\.[A-Za-z0-9_-]{1,20})?\.(?:mjs|md|json)$/;   // as in piece-update.mjs
/** Its files, and those one folder deep: { name: hash }. */
export const filesIn = (dir) => Object.fromEntries(fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (/^[a-z][a-z0-9-]*$/.test(e.name) ? fs.readdirSync(path.join(dir, e.name)).filter((n) => NAME.test(n)).map((n) => `${e.name}/${n}`) : []) : NAME.test(e.name) ? [e.name] : [])).filter((n) => !/(^|\.)selftest\.mjs$/.test(n)).sort().map((n) => [n, gitBlobSha(fs.readFileSync(path.join(dir, n)))]));
export const folderIn = (book, name) => (book[name]?.from ? path.join(ROOT, book[name].from) : path.join(DIR, name));
export const filesOf = (name, dir = DIR) => filesIn(path.join(dir, name));
export const readBook = () => { try { return JSON.parse(fs.readFileSync(BOOK, 'utf8')); } catch { return {}; } };
/** What is not right in the list, one sentence each. */
export async function wrongIn(book = readBook()) {
  const L = []; for (const name of new Set([...fs.readdirSync(DIR), ...Object.keys(book)])) {
    const at = folderIn(book, name); if (!fs.existsSync(path.join(at, 'piece.mjs'))) { if (!book[name]?.from && book[name]) L.push(`${name} is in the list and has no folder`); continue; }   // the starter without the other skills next to it
    const r = await readCard(path.join(at, 'piece.mjs')), no = r.why ?? cardProblem(r.card, name, { turns: r.turns }); if (no) { L.push(`${name}: ${no}`); continue; }
    const row = book[name]?.[r.card.version]; if (!row) L.push(`${name} ${r.card.version} is not in the list`); else if (JSON.stringify(row.files) !== JSON.stringify(filesIn(at))) L.push(`${name} is not what ${r.card.version} is in the list: give it a new number`);
  } return L;
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  const [verb, name, note, again] = process.argv.slice(2);
  if (verb === 'check') { const L = await wrongIn(); for (const l of L) console.log(l); console.log(L.length ? 'not right' : 'every piece is in the list as it is'); process.exit(L.length ? 1 : 0); }
  if (verb !== 'add' || !name || !note) { console.log('usage: node piece-versions.mjs check | add <piece> "what is new" [--again]'); process.exit(2); }
  const book = readBook(), at = folderIn(book, name), r = await readCard(path.join(at, 'piece.mjs')), v = r.card?.version; if (!v) { console.log(`not done: ${r.why}`); process.exit(1); }
  if (book[name]?.[v] && again !== '--again') { console.log(`not done: ${name} ${v} is in the list. If it was released, give it a new number`); process.exit(1); }
  (book[name] ??= {})[v] = { note, files: filesIn(at) }; fs.writeFileSync(BOOK, JSON.stringify(book, null, 1) + '\n'); console.log(`${name} ${v} is in the list`);
}
