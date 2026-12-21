#!/usr/bin/env node
// tools/changelog-section.test.mjs: one version's CHANGELOG section, as release notes. No network.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { section } from './changelog-section.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
let ok = 0, failed = 0;
const t = (name, cond, extra = '') => { if (cond) { ok++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const CL = '# Changelog\n\nIntro.\n\n## 0.3.0 (2026-12-21)\n\n**x** changed.\n\n### Fixed\n\n- a.\n\n## 0.2.10 (2026-12-01)\n\nOld.\n';
let r = section(CL, '0.3.0');
t('the section without its heading, up to the next "## ", blank lines at the ends trimmed', r.notes === '**x** changed.\n\n### Fixed\n\n- a.\n', JSON.stringify(r));
t('the last section runs to the end', section(CL, '0.2.10').notes === 'Old.\n');
t('"### " headings stay inside the section', /### Fixed/.test(r.notes));
t('0.2.1 doesn\'t match 0.2.10 (the dots are literal, the heading exact)', /no heading/.test(section(CL, '0.2.1').error) && /no heading/.test(section(CL.replace('0.3.0', '0x3x0'), '0.3.0').error));
t('a missing version → error', /no heading "## 0.4.0/.test(section(CL, '0.4.0').error));
t('two headings for one version → error', /2 headings/.test(section(CL + '\n## 0.3.0 (2026-12-22)\n\nAgain.\n', '0.3.0').error));
t('an empty section → error', /is empty/.test(section('## 0.3.0 (2026-12-21)\n\n\n## 0.2.0 (2026-12-01)\nx\n', '0.3.0').error));
t('a heading without its date doesn\'t count', /no heading/.test(section('## 0.3.0\n\nx\n', '0.3.0').error));
t('CRLF line ends read the same', section(CL.replace(/\n/g, '\r\n'), '0.3.0').notes === r.notes);
const real = fs.readFileSync(path.join(HERE, '..', 'CHANGELOG.md'), 'utf8');
const v = JSON.parse(fs.readFileSync(path.join(HERE, '..', '.claude-plugin', 'plugin.json'), 'utf8')).version;
t(`the repo's CHANGELOG has a section for plugin.json's version (${v})`, Boolean(section(real, v).notes));

const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'changelog-test-'));
try {
  fs.writeFileSync(path.join(tmp, 'CHANGELOG.md'), CL);
  fs.writeFileSync(path.join(tmp, 'plugin.json'), '{"version":"0.3.0"}');
  fs.writeFileSync(path.join(tmp, 'old.json'), '{"version":"0.2.10"}');
  const cli = (args, input) => spawnSync(process.execPath, [path.join(HERE, 'changelog-section.mjs'), ...args], { encoding: 'utf8', input });
  r = cli(['0.3.0', '--file', path.join(tmp, 'CHANGELOG.md'), '--plugin', path.join(tmp, 'plugin.json')]);
  t('cli: prints the notes, exit 0', r.status === 0 && r.stdout === '**x** changed.\n\n### Fixed\n\n- a.\n', r.stderr);
  r = cli(['0.3.0', '--file', '-'], CL);
  t('cli: --file - reads standard input', r.status === 0 && r.stdout.startsWith('**x**'));
  r = cli(['0.3.0', '--file', path.join(tmp, 'CHANGELOG.md'), '--plugin', path.join(tmp, 'old.json')]);
  t('cli: plugin.json says another version → exit 1, nothing printed', r.status === 1 && r.stdout === '' && /says version "0.2.10", not 0.3.0/.test(r.stderr));
  r = cli(['0.9.0', '--file', path.join(tmp, 'CHANGELOG.md')]);
  t('cli: no section → exit 1, nothing printed', r.status === 1 && r.stdout === '');
  r = cli(['v0.3.0']); t('cli: "v0.3.0" is a usage error (give the bare version)', r.status === 2);
  r = cli([]); t('cli: no version → usage error', r.status === 2);
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`changelog-section test: ${ok} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
