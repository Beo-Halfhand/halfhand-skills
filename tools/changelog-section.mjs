#!/usr/bin/env node
// tools/changelog-section.mjs: print one version's section of CHANGELOG.md, as release notes.
//
//   node tools/changelog-section.mjs <version> [--file <CHANGELOG.md> | --file -] [--plugin <plugin.json>]
//
// The section is everything under the heading "## <version> (YYYY-MM-DD)" up to the next "## " heading, without the heading
// and without blank lines at either end. It refuses (exit 1) when the version has no such heading, has two, or its section
// is empty; with --plugin, also when that plugin.json's "version" is not <version>. --file - reads the CHANGELOG from
// standard input (tools/release.sh passes the branch's copy that way). Default file: CHANGELOG.md at the repo root.
// The CI release job and tools/release.sh both use it, so the notes on GitHub are the CHANGELOG's own words.
// Exit 0 printed, 1 refused, 2 usage error.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const VERSION = /^\d+\.\d+\.\d+$/;

/** section(text, version) -> { notes } or { error } */
export function section(text, version) {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const esc = version.replace(/\./g, '\\.');
  const head = new RegExp(`^## ${esc} \\(\\d{4}-\\d{2}-\\d{2}\\)\\s*$`);
  const at = lines.flatMap((l, i) => (head.test(l) ? [i] : []));
  if (!at.length) return { error: `CHANGELOG.md has no heading "## ${version} (YYYY-MM-DD)"` };
  if (at.length > 1) return { error: `CHANGELOG.md has ${at.length} headings for ${version}` };
  let end = lines.findIndex((l, i) => i > at[0] && /^## /.test(l));
  if (end < 0) end = lines.length;
  const body = lines.slice(at[0] + 1, end);
  while (body.length && !body[0].trim()) body.shift();
  while (body.length && !body[body.length - 1].trim()) body.pop();
  if (!body.length) return { error: `the ${version} section of CHANGELOG.md is empty` };
  return { notes: body.join('\n') + '\n' };
}

function main(argv) {
  const usage = () => { console.error('usage: node tools/changelog-section.mjs <version> [--file <CHANGELOG.md> | --file -] [--plugin <plugin.json>]'); process.exit(2); };
  let version = '', file = path.join(ROOT, 'CHANGELOG.md'), plugin = '';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--file') { file = argv[++i]; if (!file) usage(); }
    else if (argv[i] === '--plugin') { plugin = argv[++i]; if (!plugin) usage(); }
    else if (!version && VERSION.test(argv[i])) version = argv[i];
    else usage();
  }
  if (!version) usage();
  let text;
  try { text = fs.readFileSync(file === '-' ? 0 : file, 'utf8'); } catch (e) { console.error(`changelog-section: can't read ${file === '-' ? 'standard input' : file}: ${e.message}`); process.exit(1); }
  if (plugin) {
    let v = null;
    try { v = JSON.parse(fs.readFileSync(plugin, 'utf8')).version; } catch (e) { console.error(`changelog-section: can't read ${plugin}: ${e.message}`); process.exit(1); }
    if (v !== version) { console.error(`changelog-section: ${plugin} says version ${JSON.stringify(v)}, not ${version}`); process.exit(1); }
  }
  const r = section(text, version);
  if (r.error) { console.error(`changelog-section: ${r.error}`); process.exit(1); }
  process.stdout.write(r.notes);
}

if (process.argv[1] && fs.realpathSync(path.resolve(process.argv[1])) === fs.realpathSync(fileURLToPath(import.meta.url))) main(process.argv.slice(2));
