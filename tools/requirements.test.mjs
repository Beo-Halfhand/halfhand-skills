#!/usr/bin/env node
// tools/requirements.test.mjs: requirement ids on a made-up repo. No network.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkRepo, hashOf, guarantees, covers } from './requirements.mjs';

let ok = 0, failed = 0;
const t = (name, cond, extra = '') => { if (cond) { ok++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'req-test-'));
const put = (f, s) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), s); };
const A = 'It never prints the text that matched.', B = 'It stops on a shallow clone.';
const readme = (a = A, ha = hashOf(A)) => `# x\n\n## What it guarantees\n\n- **XY-01** \`${ha}\` ${a}\n- **XY-02** \`${hashOf(B)}\` ${B}\n\n## Files\n- not a guarantee\n`;
try {
  t('the hash ignores spacing, not words', hashOf('a  b\n c') === hashOf('a b c') && hashOf('a b') !== hashOf('a c'));
  t('guarantees() reads the section and nothing after it', guarantees(readme()).lines.map((r) => r.id).join() === 'XY-01,XY-02');
  t('covers() reads several ids on one line', covers(`// covers: XY-01@${hashOf(A)}, XY-02@${hashOf(B)}`).length === 2);
  put('skills/x/README.md', readme());
  put('skills/x/scripts/selftest.mjs', `// covers: XY-01@${hashOf(A)}\nt('a', 1);\n`);
  let r = checkRepo(root);
  t('clean: hashes match, one test names XY-01; XY-02 is listed as untested, not refused', r.problems.length === 0 && r.untested.length === 1 && /XY-02/.test(r.untested[0]), JSON.stringify(r));
  put('skills/x/README.md', readme('It never prints the text that matched, except in debug mode.', hashOf(A)));
  r = checkRepo(root);
  t('a promise edited without its hash is refused', r.problems.some((p) => /XY-01's text changed; its hash is now/.test(p)), JSON.stringify(r.problems));
  const A2 = 'It never prints the text that matched, except in debug mode.';
  put('skills/x/README.md', readme(A2, hashOf(A2)));
  r = checkRepo(root);
  t('... and once the hash is updated, the test that covered the old text is flagged', r.problems.length === 1 && /selftest\.mjs:1: covers XY-01 as it read at/.test(r.problems[0]), JSON.stringify(r.problems));
  put('skills/x/scripts/selftest.mjs', `// covers: XY-01@${hashOf(A2)}\n// covers: ZZ-09@abcdef\n`);
  r = checkRepo(root);
  t('a test naming an id no README lists is refused', r.problems.length === 1 && /covers ZZ-09, which no README lists/.test(r.problems[0]), JSON.stringify(r.problems));
  put('skills/x/scripts/selftest.mjs', `// covers: XY-01@${hashOf(A2)}\n`);
  put('skills/y/README.md', `## What it guarantees\n- **XY-01** \`${hashOf(A)}\` ${A}\n- XY-03 without the shape\n`);
  r = checkRepo(root);
  t('an id used twice, and a line without the shape, are refused', r.problems.some((p) => /XY-01 is used twice/.test(p)) && r.problems.some((p) => /isn't "- \*\*ID\*\*/.test(p)), JSON.stringify(r.problems));
  // first outside review, 11-29
  const W1 = 'It never prints the text that matched,', W2 = 'only the file.';
  put('skills/y/README.md', `## What it guarantees\n- **WR-01** \`${hashOf(`${W1} ${W2}`)}\` ${W1}\n  ${W2}\n`);
  put('skills/x/README.md', readme(A2, hashOf(A2)));
  r = checkRepo(root);
  t('a promise wrapped onto a second line is hashed whole', !r.problems.some((p) => /WR-01/.test(p)), JSON.stringify(r.problems));
  put('skills/y/README.md', `## What it guarantees\n- **WR-01** \`${hashOf(`${W1} ${W2}`)}\` ${W1}\n  except in debug mode.\n`);
  t('... so changing only the second line is caught', checkRepo(root).problems.some((p) => /WR-01's text changed/.test(p)));
  put('skills/y/README.md', `## What it guarantees\n* **WR-02** \`abcdef\` star bullet\n1. **WR-03** \`abcdef\` numbered\n`);
  t('a promise in another list style is reported, not skipped', checkRepo(root).problems.filter((p) => /isn't "- \*\*ID\*\*/.test(p)).length === 2);
  fs.rmSync(path.join(root, 'skills/y'), { recursive: true });
  put('skills/x/scripts/t.py', `# covers: XY-01@000000\n`); put('skills/x/scripts/u.mjs', `// covers XY-01@${hashOf(A2)}\n// covers: XY-01@${hashOf(A2).toUpperCase()}\n`);
  r = checkRepo(root);
  t('a stale citation in a .py file is caught', r.problems.some((p) => /t\.py:1: covers XY-01 as it read at 000000/.test(p)), JSON.stringify(r.problems));
  t('malformed citations (no colon, capitals in the hash) are reported', r.problems.filter((p) => /u\.mjs:\d: looks like a "covers:" citation/.test(p)).length === 2, JSON.stringify(r.problems));
  // second outside review
  fs.rmSync(path.join(root, 'skills/x/scripts'), { recursive: true });
  put('skills/z/README.md', `### What it guarantees\n\nAn intro paragraph.\n\n- **ZQ-01** \`${hashOf(B)}\` ${B}\n> a quote\n`);
  const zr = checkRepo(root);
  t('a ### heading counts; an intro paragraph does not end the list; a quote inside it is reported', zr.untested.some((u) => /ZQ-01/.test(u)) && zr.problems.some((p) => /z\/README\.md:6/.test(p)), JSON.stringify(zr));
  put('skills/z/t.mjs', `// covers: ZQ-01@${hashOf(B)}, ZQ-02@ABCDEF, ZQ-03\n`);
  t('a bad second citation on a line is reported', checkRepo(root).problems.some((p) => /t\.mjs:1: looks like a "covers:" citation/.test(p)));
} finally { fs.rmSync(root, { recursive: true, force: true }); }
console.log(`requirements test: ${ok} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
