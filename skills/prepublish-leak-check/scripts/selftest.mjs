#!/usr/bin/env node
// selftest.mjs: plants fake secrets and setup details in a temporary git repo, then checks leak-check.mjs finds each
// one, finds nothing in clean files, and finds a fake that only lives in an old commit with --history.
// The fakes are assembled at run time, so this file itself holds none.
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CHECK = path.join(HERE, 'leak-check.mjs');
const j = (...p) => p.join('');
const tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'leak-check-test-'));
const git = (...a) => execFileSync('git', ['-C', tmp, ...a], { stdio: 'ignore' });
// The scanner turns strict by itself on a release branch or version tag, read from git or from these CI variables (and
// LEAK_STRICT=1). This self-test runs in CI on release branches too, so every scan starts with them cleared; a case that
// wants one sets it. (On GitHub, GITHUB_REF_NAME=release-… made the deleted-secret case read history.)
const NO_CI_REF = { GITHUB_REF_NAME: '', GITHUB_BASE_REF: '', GITHUB_HEAD_REF: '', CI_COMMIT_REF_NAME: '', CI_COMMIT_TAG: '', CI_MERGE_REQUEST_TARGET_BRANCH_NAME: '', LEAK_STRICT: '' };
const run = (args, env = {}) => { try { return { code: 0, out: execFileSync('node', [CHECK, tmp, ...args], { encoding: 'utf8', env: { ...process.env, ...NO_CI_REF, ...env } }) }; } catch (e) { return { code: e.status, out: e.stdout }; } };

const PLANTS = {
  'anthropic.txt': ['api key', j('key = "sk-', 'ant-', 'api03-', 'x'.repeat(24), '"')],
  'openai.txt': ['api key', j('sk-', 'proj-', 'Ab1'.repeat(14))],
  'google.txt': ['api key', j('AI', 'za', 'S'.repeat(35))],
  'github.txt': ['api key', j('gh', 'p_', 'a1'.repeat(18))],
  'aws.txt': ['api key', j('AK', 'IA', 'ABCDEFGHIJKLMNOP')],
  'xai.txt': ['api key', j('xa', 'i-', 'q'.repeat(30))],
  'assign.sh': ['secret assignment', j('export AGENT_', 'TOKEN=', 'Zx9'.repeat(6))],
  'url.md': ['key in url', j('wss://rpc.example.org/?project', '_id=', 'abc123def456ghi')],
  'basic.md': ['password in url', j('https://deploy:', 'hunter22x', '@ci.example.org/')],
  'pem.txt': ['private key', j('-----BEGIN ', 'OPENSSH PRIVATE', ' KEY-----')],
  'hex.json': ['64-hex value', j('{"addr":"', 'ab'.repeat(32), '"}')],
  'path.md': ['home path', j('/Us', 'ers/', 'alice/work/app')],
  'path2.md': ['home path', j('/Us', 'ers/', 'Zoltan/work/app')],
  'sync.md': ['synced folder', j('~/Library/Cloud', 'Storage/x')],
  'net.md': ['private network', j('ssh box.tail1234', '.ts', '.net')],
  'ip.md': ['private network', j('192.', '168.', '1.20')],
  'host.md': ['machine name', j('on alices-', 'MacBook-Pro')],
  'label.md': ['scheduler label', j('com.', 'alice.', 'nightly-sync')],
  'mail.md': ['email', j('alice', '@', 'mailbox.example.net')],
  [j('.env', '.prod')]: ['file type that must not be published', 'X=1'],
  'wallet-seed.txt': ['file type that must not be published', 'nothing'],
  // the shapes from safe-logs' rule list (the 11-20 review found the old rules missed all of these)
  'seed.md': ['seed phrase', j('wallet words: abandon ability able about above ', 'absent absorb abstract absurd abuse access accident')],   // leak-check: fake
  'seed24.txt': ['seed phrase', j('abandon ability able about above absent absorb abstract ', 'absurd abuse access accident account accuse achieve acid ', 'acoustic acquire across act action actor actress actual')],   // leak-check: fake
  'zerox.ts': ['64-hex value', j('const pk = "0', 'x', 'c0ffee'.repeat(10), 'abcd"')],
  'jwt.txt': ['api key', j('ey', 'JhbGciOiJIUzI1NiJ9', '.', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', '.', 'c2lnbmF0dXJlMTIzNDU2')],
  'stripe.env.example': ['api key', j('STRIPE=', 'sk', '_live_', 'Ab3'.repeat(8))],
  'npm.yml': ['api key', j('token ', 'np', 'm_', 'A1b2'.repeat(9))],
  'lower.py': ['secret assignment', j('password', ' = "', 'Wq7'.repeat(5), '"')],
  'caps.sh': ['secret assignment', j('TOKEN=', 'ABC123DEF456GHI')],
  // a "(" inside a password is not a function call (second outside review, 11-28)
  'paren1.env.example': ['secret assignment', j('DB_PASSWORD=', 'Kq7xPw2mZ9vLr(', '4tY')],
  'paren2.py': ['secret assignment', j('password = "', 'Kq7xPw2mZ9vLr(', '4tY"')],
  // no call skip (third outside review, 11-28): a later ")" or "(ab)" inside the value must not hide it, and a
  // call with a capitals name or a digit is flagged too (a false finding, never a miss)
  'paren3.env.example': ['secret assignment', j('DB_PASSWORD=', 'Kq7xPw2mZ9vLr(', '4tY  # rotate (monthly)')],
  'paren4.sh': ['secret assignment', j('SECRET=', 'Kq7xPw2mZ9vLr(', 'ab)cd')],
  'paren5.yml': ['secret assignment', j('password: ', 'Kq7xPw2mZ9vLr9(', 'q)')],
  'call2.js': ['secret assignment', j('const API_TOKEN = ', 'loadV2TokenFrom(req);')],
  'call3.js': ['secret assignment', j('const token = ', 'getAccessToken2From(req);')],
  'paren6.js': ['secret assignment', j('const API_TOKEN=', 'Kq7xPw2mZ9vLr(', 'x; foo(bar)')],
  'capsparts.sh': ['secret assignment', j('TOKEN=', 'AB12_CD34_', 'EF56_GH78')],
  // a prose word next to a phrase must not hide it (outside review, 11-28)
  'seedprose1.md': ['seed phrase', j('here are the words abandon ability able about above absent ', 'absorb abstract absurd abuse access accident')],   // leak-check: fake
  'seedprose2.md': ['seed phrase', j('abandon ability able about above absent absorb abstract ', 'absurd abuse access accident and keep them safe')],   // leak-check: fake
  'seedprose3.md': ['seed phrase', j('mnemonic was abandon ability able about above absent ', 'absorb abstract absurd abuse access accident')],   // leak-check: fake
  'seedprose4.md': ['seed phrase', j('the abandon ability able about above absent absorb abstract ', 'absurd abuse access accident account accuse achieve acid ', 'acoustic acquire across act action actor actress actual')],   // leak-check: fake
  'camel.js': ['secret assignment', j('const walletSeed', ': "', 'r4n'.repeat(6), '"')],
  // 0.15.1 (outside review 12-07): the two lines a public repo shipped. A default path built from the home folder with no
  // "/Users/" in it, and a comment naming where a private sibling repo keeps its .env
  'homejoin.mjs': ['home-built path', j('const BOARD = process.env.BOARD ?? join(home', 'dir(), "Lib', 'rary/Sync/team/board/latest.json");')],
  'homejoin2.mjs': ['home-built path', j('const DIR = process.env.DIR ?? join(os.home', 'dir(), "work', 'space", "private-repo");')],
  'homejoin3.mjs': ['home-built path', j('const p = `${home', 'dir()}/Lib', 'rary/x`;')],
  'homejoin4.py': ['home-built path', j('p = os.path.expand', 'user("~/work', 'space/app")')],
  'sibenv.mjs': ['sibling .env path', j(' * (default ../private', '-notary/.e', 'nv, the file the notary uses)')],
  'syncname.md': ['synced folder', j('the vault syncs through Drop', 'box to the laptop')],
};
const CLEAN = {
  'README.md': 'Version 10.4.1 of the tool. Contact: someone@example.com. Path ~/projects/app. Address placeholder <your address>.',
  'code.js': 'const key = process.env.API_KEY; // name only\nconsole.log(`API_KEY=${key ? "<set>" : "<empty>"}`);',
  'ci.yml': 'node-version: 22\nrun: npx gitleaks@8 detect',
  '.gitignore': '.env.local\nsettings.local.json\nnode_modules/',
  // twelve-plus plain words of prose: a run like a seed phrase, but with words no recovery phrase can hold
  'prose.md': 'the agent reads every page and then waits until the owner says which one comes next',
  'names.js': "const cfg = { apiKeyEnv: 'TEST_MODEL_KEY', tokenFile: '<path to your token>' };",
  'calls.js': 'const token = getAccessTokenFrom(req);\nconst p = { password: hashPasswordWith(salt) };\nconst tokenCount = countTokensInMessage(msg);',
  'words.md': 'Seed: deterministicValues are used for every run.',
  // tool defaults under a dot-folder, a home path held in a variable, and the usual .env copy line are not setup details
  'dotcfg.js': "const cfg = join(homedir(), '.config', 'tool');\nconst h = homedir(); const p = join(h, sub);\n// cp .env.example .env, then fill it in",
  // the fixed forms of the two 12-07 lines: required settings, no default path
  'fixed.mjs': "const BOARD = process.env.BOARD; if (!BOARD) throw new Error('set BOARD to the board file');\nconst ENV_FILE = process.env.ENDPOINTS_ENV; // a .env file of your own",
};

let ok = 0, failed = 0;
const t = (name, cond, extra = '') => { if (cond) { ok++; console.log(`  ok   ${name}`); } else { failed++; console.log(`  FAIL ${name} ${extra}`); } };
try {
  git('init', '-q'); git('config', 'user.name', 'Test'); git('config', 'user.email', '1+test@users.noreply.github.com');
  for (const [f, body] of Object.entries(CLEAN)) fs.writeFileSync(path.join(tmp, f), body + '\n');
  git('add', '.'); git('commit', '-q', '-m', 'clean');
  const clean = run([]);
  t('clean files: exit 0, no findings', clean.code === 0, clean.out);

  // a secret that was committed, then deleted: only --history should see it
  fs.writeFileSync(path.join(tmp, 'old.env.example'), j('DEPLOY_', 'SECRET=', 'Qw8'.repeat(6), '\n'));
  git('add', '.'); git('commit', '-q', '-m', 'oops'); git('rm', '-q', 'old.env.example'); git('commit', '-q', '-m', 'remove');
  t('deleted secret: not in the tree check', run([]).code === 0);
  const hist = run(['--history']);
  t('deleted secret: found with --history', hist.code === 1 && /history \w+ old\.env\.example: secret assignment/.test(hist.out), hist.out);

  for (const [f, [, body]] of Object.entries(PLANTS)) fs.writeFileSync(path.join(tmp, f), body + '\n');
  const out = run([]).out;
  for (const [f, [rule]] of Object.entries(PLANTS)) t(`planted ${rule} in ${f}`, out.includes(`${f}${rule.startsWith('file type') ? '' : ':1'}: ${rule}`));
  for (const f of Object.keys(CLEAN)) t(`no false positive in ${f}`, !out.includes(`${f}:`));
  // covers: LC-01@e420a2
  t('output never shows the planted values', !/hunter22x|abc123def456ghi|Zx9Zx9|Wq7Wq7|c0ffeec0ffee|abandon ability/.test(out));

  // the shared rules come from safe-logs: this copy of redact.mjs must be the same file, byte for byte
  const sibling = path.join(HERE, '..', '..', 'safe-logs', 'scripts', 'redact.mjs');
  if (fs.existsSync(sibling)) t('redact.mjs is byte-identical to safe-logs/scripts/redact.mjs', fs.existsSync(path.join(HERE, 'redact.mjs')) && fs.readFileSync(sibling).equals(fs.readFileSync(path.join(HERE, 'redact.mjs'))));

  // private terms file
  const terms = path.join(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'terms-')), 'leakterms');
  fs.writeFileSync(terms, 'project-bluebird\nalices-laptop\n');
  fs.writeFileSync(path.join(tmp, 'notes.md'), 'Deployed from alices-laptop for Project-Bluebird.\n');
  const withTerms = run([], { LEAK_TERMS: terms }).out;
  t('private terms: both found (case-insensitive)', /notes\.md:1: private term 1/.test(withTerms) && /notes\.md:1: private term 2/.test(withTerms), withTerms);

  // a commit from a real address
  fs.writeFileSync(path.join(tmp, 'x.txt'), 'x\n');
  git('add', 'x.txt'); git('-c', j('user.email=alice', '@', 'mailbox.example.net'), 'commit', '-q', '-m', 'x');
  t('non-noreply commit author found', /git history: a commit author or committer is not a GitHub noreply address/.test(run([]).out));

  // strict mode (release branches), each case in a repo of its own
  const W = ['abandon ability able about above absent', 'absorb abstract absurd abuse access accident'].join(' ').split(' ');   // leak-check: fake
  const cap = (w) => w[0].toUpperCase() + w.slice(1);
  const ENV0 = NO_CI_REF;
  const repo = (branch = 'main') => {
    const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'leak-strict-test-'));
    const g = (...a) => execFileSync('git', ['-C', dir, ...a], { stdio: 'ignore' });
    g('init', '-q', '-b', branch); g('config', 'user.name', 'Test'); g('config', 'user.email', '1+test@users.noreply.github.com');
    const put = (f, body) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), body + '\n'); };
    const commit = (m) => { g('add', '-A'); g('commit', '-q', '--allow-empty', '-m', m); };
    const scan = (args = [], env = {}) => { try { return { code: 0, out: execFileSync('node', [CHECK, dir, ...args], { encoding: 'utf8', env: { ...process.env, ...ENV0, ...env } }) }; } catch (e) { return { code: e.status, out: e.stdout }; } };
    return { dir, g, put, commit, scan, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
  };
  const oldSecret = j('DEPLOY_', 'SECRET=', 'Qw8'.repeat(6));
  {
    const r = repo();
    // the layouts a phrase is pasted in (outside review, 11-29: most were missed)
    const LAYOUTS = {
      'commas.md': W.join(', '),
      'numbered.md': W.map((w, i) => `${i + 1}. ${cap(w)}`).join(' '),
      'column.txt': W.map((w, i) => `${i + 1}) ${w}`).join('\n'),
      'three-a-row.md': [0, 3, 6, 9].map((k) => W.slice(k, k + 3).map((w, i) => `${k + i + 1}. ${w}`).join('   ')).join('\n'),
      'two-rows.txt': `${W.slice(0, 6).join(' ')}\n${W.slice(6).join(' ')}`,
      'table.md': ['| # | word |', '|---|---|', ...W.map((w, i) => `| ${i + 1} | ${w} |`)].join('\n'),
      'gaps.txt': W.join('\n\n'),
      'labels.txt': W.map((w, i) => `word ${i + 1}: ${w}`).join('\n'),
      'pretty.json': `{\n  "words": [\n${W.map((w) => `    "${w}"`).join(',\n')}\n  ]\n}`,
      'list.yml': `words:\n${W.map((w) => `  - ${w}`).join('\n')}`,
    };
    const CLEANS = {
      'prose.md': 'Checks your public pages on a schedule: data age against each page max, HTTP status, broken links, page errors, link cards, optional fit.',
      'title.md': 'One Page For Every Agent You Run, With A Graph, A Map, Questions, And A Phone View, Plus Notes',
      'col.md': 'one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\nten\neleven\ntwelve',
      'code.js': 'const tokenizer = createTokenizer(model);\nconst maxTokens = computeMaxTokens(model);\nconst csrfToken = getCsrfTokenFromCookie();',
    };
    for (const [f, b] of Object.entries(CLEANS)) r.put(f, b);
    r.commit('clean');
    const off = r.scan();
    t('strict: off on main by default', off.code === 0 && !/strict mode/.test(off.out), off.out);
    for (const [f, b] of Object.entries(LAYOUTS)) r.put(f, b);
    const n0 = r.scan().out;
    t('normal mode misses the strict-only layouts', !Object.keys(LAYOUTS).some((f) => n0.includes(`${f}:`)), n0);
    const st = r.scan(['--strict']);
    for (const f of Object.keys(LAYOUTS)) t(`strict: a phrase in ${f}`, st.out.includes(`${f}:1: seed phrase (any layout)`) || (f === 'pretty.json' || f === 'list.yml') && new RegExp(`${f.replace('.', '\\.')}:\\d+: seed phrase`).test(st.out), st.out);
    for (const f of Object.keys(CLEANS)) t(`strict: no false positive in ${f}`, !st.out.includes(`${f}:`), st.out);
    // covers: LC-01@e420a2
    t('strict output never shows the planted words', !/abandon|Ability|accident/.test(st.out));
    r.done();
  }
  {
    // history: since the version tag before HEAD, so a release tagged at HEAD is read in full (outside review H1)
    const r = repo();
    r.put('a.txt', 'a'); r.commit('start'); r.g('tag', 'v1.0.0');
    r.put('old.env.example', oldSecret); r.commit('oops'); r.g('rm', '-q', 'old.env.example'); r.commit('remove'); r.g('tag', 'v1.1.0');
    const at = r.scan();
    // covers: LC-02@cf11f4
    t('strict at a release tag reads that release\'s history and finds a deleted secret', at.code === 1 && /strict mode \(version tag v1\.1\.0\)/.test(at.out) && /history \w+ old\.env\.example: secret assignment/.test(at.out) && /since v1\.0\.0/.test(at.out), at.out);
    t('a CI tag push (GITHUB_REF_NAME=v1.1.0) does the same', /strict mode \(release ref v1\.1\.0 \(GITHUB_REF_NAME\)\)/.test(r.scan([], { GITHUB_REF_NAME: 'v1.1.0' }).out));
    r.g('checkout', '-q', '-b', 'release/1.1');
    t('a release branch cut at the tag finds it too', /strict mode \(release branch release\/1\.1\)/.test(r.scan().out) && /old\.env\.example/.test(r.scan().out));
    r.put('b.txt', 'b'); r.commit('after');
    const after = r.scan();
    t('one commit later: since v1.1.0 (the release before was read when it was tagged)', /since v1\.1\.0/.test(after.out) && !/old\.env\.example/.test(after.out), after.out);
    r.put('new.env.example', oldSecret.replace('DEPLOY', 'NEW')); r.commit('new secret'); r.g('rm', '-q', 'new.env.example'); r.commit('gone');
    t('a secret added and deleted after the tag is found', /history \w+ new\.env\.example: secret assignment/.test(r.scan().out));
    t('strict + --history: every commit', /history \w+ old\.env\.example: secret assignment/.test(r.scan(['--history']).out));
    for (const [k, v] of [['GITHUB_HEAD_REF', 'release-3.0'], ['GITHUB_BASE_REF', 'release/2.0'], ['GITHUB_REF_NAME', '2.4.1'], ['GITHUB_REF_NAME', j('pkg', '@', '1.2.3')]]) {
      r.g('checkout', '-q', '-B', 'main');
      t(`strict: ${k}=${v} turns it on`, r.scan([], { [k]: v }).out.includes(`strict mode (release ref ${v} (${k}))`));
    }
    t('strict: GITHUB_REF_NAME=12/merge on a pull request into main stays off', !/strict mode/.test(r.scan([], { GITHUB_REF_NAME: '12/merge', GITHUB_BASE_REF: 'main' }).out));
    // covers: LC-02@cf11f4
    t('strict: LEAK_STRICT=1 turns it on; LEAK_STRICT=0 can\'t turn it off on a release branch', /LEAK_STRICT=1/.test(r.scan([], { LEAK_STRICT: '1' }).out) && /strict mode/.test(r.scan([], { LEAK_STRICT: '0', GITHUB_BASE_REF: 'release/2.0' }).out));
    for (const b of ['release-1.2', 'releases/4', 'rel/2.0', 'release_2.0']) { r.g('checkout', '-q', '-B', b); t(`strict: on by itself on branch ${b}`, r.scan().out.includes(`release branch ${b}`)); }
    r.g('checkout', '-q', '-B', 'main');
    // a shallow clone can't show the history strict mode must read (outside review M3)
    const sh = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'leak-shallow-'));
    execFileSync('git', ['clone', '-q', '--depth', '1', `file://${r.dir}`, path.join(sh, 'c')], { stdio: 'ignore' });
    const shc = (() => { try { execFileSync('node', [CHECK, path.join(sh, 'c'), '--strict'], { encoding: 'utf8', env: { ...process.env, ...ENV0 } }); return { code: 0 }; } catch (e) { return { code: e.status, out: e.stdout }; } })();
    // covers: LC-03@b4379d
    t('strict on a shallow clone stops with exit 2 and says why', shc.code === 2 && /shallow clone/.test(shc.out), JSON.stringify(shc));
    fs.rmSync(sh, { recursive: true, force: true });
    // terms file inside the folder
    const inside = path.join(r.dir, 'terms.txt'); fs.writeFileSync(inside, 'bluebird\n');
    t('strict: a terms file inside the folder stops the run (exit 2)', r.scan(['--strict'], { LEAK_TERMS: inside }).code === 2);
    const link = path.join(fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'leak-link-')), 'terms'); fs.symlinkSync(inside, link);
    t('strict: ... also when reached through a symlink', r.scan(['--strict'], { LEAK_TERMS: link }).code === 2);
    t('normal: a terms file inside the folder is only a warning', r.scan([], { LEAK_TERMS: inside }).code !== 2);
    r.done();
  }
  {
    // the test-fake marker: only a comment, only in test files, never for keys, every use listed (outside review H3)
    const r = repo();
    const seedLine = (mark) => j('const W = "', W.join(' '), '";', mark);
    r.put('test/fixture.js', seedLine('   // leak-check: fake'));
    r.put('src/config.js', seedLine('   // leak-check: fake'));
    r.put('lib.selftest.mjs', j('const k = "sk-', 'ant-', 'x'.repeat(24), '";   // leak-check: fake'));
    r.put('tests/words.js', seedLine('   // leak-check: fakes are fine here'));
    r.commit('x');
    const m = r.scan(['--strict']);
    t('marker: honoured in a test file, and listed', !/test\/fixture\.js:1: seed/.test(m.out) && /test\/fixture\.js:1: marked as a test fake/.test(m.out), m.out);
    t('marker: ignored outside a test file', /src\/config\.js:1: seed phrase/.test(m.out), m.out);
    t('marker: never hides an api key', /lib\.selftest\.mjs:1: api key/.test(m.out), m.out);
    t('marker: must be the exact comment at the end of the line', /tests\/words\.js:1: seed phrase/.test(m.out), m.out);
    t('marker: counted once (not again from history)', /· 2 line\(s\) marked as test fakes/.test(m.out), m.out);
    r.done();
  }
  {
    // second outside review, 11-29: what the scanner read and what it skipped
    const r = repo();
    const sec = j('DEPLOY_', 'SECRET=', 'Zq4'.repeat(6)), key = j('sk-', 'ant-', 'k'.repeat(24));
    r.put('a.txt', 'a'); r.commit('start');
    fs.writeFileSync(path.join(r.dir, 'nul.md'), Buffer.concat([Buffer.from(`${sec}\n`), Buffer.from([0]), Buffer.from('\n')]));
    fs.writeFileSync(path.join(r.dir, 'utf16.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`${key}\n`, 'utf16le')]));
    r.put('Übersicht/notes.md', sec); r.put('café.md', sec); r.put('a"b.md', sec); r.put('nötes/seed.txt', 'x');
    r.put('logo.png', sec);   // an image is not read
    r.commit('files');
    const n = r.scan();
    t('a text file holding a NUL byte is still read', /nul\.md:1: secret assignment/.test(n.out), n.out);
    t('a UTF-16 file is read', /utf16\.txt:1: api key/.test(n.out), n.out);
    t('paths with non-ASCII letters or quotes are read, and forbidden names found', /Übersicht\/notes\.md:1: secret assignment/.test(n.out) && /café\.md:1/.test(n.out) && /a"b\.md:1/.test(n.out) && /nötes\/seed\.txt: file type/.test(n.out), n.out);
    t('images, fonts and archives are not read, and the count says so', !/logo\.png/.test(n.out) && /1 image, font or archive file\(s\) not read/.test(n.out), n.out);
    // history: merges, .gitattributes, odd paths, a "++" line, gone marked lines
    r.g('checkout', '-q', '-b', 'side'); r.put('m.txt', 'side'); r.commit('side');
    r.g('checkout', '-q', 'main'); r.put('m.txt', 'main'); r.commit('main');
    try { r.g('merge', '-q', 'side'); } catch { /* conflict, on purpose */ }
    r.put('m.txt', j('resolved ', sec)); r.g('add', '-A'); r.g('commit', '-q', '-m', 'merge'); r.put('m.txt', 'clean'); r.commit('clean');
    r.put('.gitattributes', '*.md binary'); r.put('hidden.md', sec); r.commit('attr'); r.g('rm', '-q', 'hidden.md'); r.commit('rm');
    r.put('dd.txt', j('++ ', sec)); r.commit('dd'); r.g('rm', '-q', 'dd.txt'); r.commit('rm dd');
    r.put('qu"x/old.txt', sec); r.commit('q'); r.g('rm', '-q', 'qu"x/old.txt'); r.commit('rm q');
    r.put('tests/gone.js', j(W.join(' '), '   // leak-check: fake')); r.commit('gone'); r.g('rm', '-q', 'tests/gone.js'); r.commit('rm gone');
    const h = r.scan(['--history']);
    t('history: a line only a merge added is read', /history \w+ m\.txt: secret assignment/.test(h.out), h.out);
    t('history: .gitattributes "binary" can\'t hide a file', /history \w+ hidden\.md: secret assignment/.test(h.out), h.out);
    t('history: an added line starting "++" is read', /history \w+ dd\.txt: secret assignment/.test(h.out), h.out);
    t('history: a quoted path is named as it is', /history \w+ qu"x\/old\.txt: secret assignment/.test(h.out), h.out);
    t('history: a marked line in a file that is gone is listed', /history \w+ tests\/gone\.js: marked as a test fake/.test(h.out), h.out);
    r.put('tests/gone2.js', j('const k = "', key, '";   // leak-check: fake')); r.commit('k'); r.g('rm', '-q', 'tests/gone2.js'); r.commit('rm k');
    r.put('src/gone3.js', j(W.join(' '), '   // leak-check: fake')); r.commit('s'); r.g('rm', '-q', 'src/gone3.js'); r.commit('rm s');
    r.put('wallet-seed.txt', 'x'); r.commit('w'); r.g('rm', '-q', 'wallet-seed.txt'); r.commit('rm w');
    const h2 = r.scan(['--strict', '--history']);
    t('history: a marker never hides a key', /history \w+ tests\/gone2\.js: api key/.test(h2.out), h2.out);
    t('history: a marker outside a test file counts for nothing', /history \w+ src\/gone3\.js: seed phrase/.test(h2.out), h2.out);
    t('history: a forbidden file name in an old commit is found', /history wallet-seed\.txt: file type that must not be published \(in an old commit\)/.test(h2.out), h2.out);
    // strict reads unmerged branches past the tag
    r.g('tag', 'v2.0.0'); r.g('checkout', '-q', '-b', 'wip'); r.put('wip.env.example', sec.replace('DEPLOY', 'WIP')); r.commit('wip'); r.g('rm', '-q', 'wip.env.example'); r.commit('rm wip');
    r.g('checkout', '-q', 'main'); r.put('z.txt', 'z'); r.commit('z');
    t('strict reads an unmerged branch too (everything not in the last version tag)', /history \w+ wip\.env\.example: secret assignment/.test(r.scan(['--strict']).out));
    // a terms file: bad line, missing, inside under another spelling, hard link
    const tdir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'leak-terms-'));
    fs.writeFileSync(path.join(tdir, 'bad'), 'zebra-codename(\n');
    const bt = r.scan([], { LEAK_TERMS: path.join(tdir, 'bad') });
    t('a bad regex in the terms file: exit 2, the line number, never the term', bt.code === 2 && /line 1 of your LEAK_TERMS file/.test(bt.out) && !/zebra/.test(bt.out), bt.out);
    t('a missing terms file: exit 2', r.scan([], { LEAK_TERMS: path.join(tdir, 'none') }).code === 2);
    fs.writeFileSync(path.join(r.dir, 'terms.txt'), 'bluebird\n');
    if (process.platform === 'darwin') t('a terms file inside, spelled in other letter case: strict still stops', r.scan(['--strict'], { LEAK_TERMS: path.join(r.dir.toUpperCase().replace('/PRIVATE', '/private'), 'TERMS.TXT') }).code === 2 || r.scan(['--strict'], { LEAK_TERMS: path.join(r.dir, 'TERMS.TXT') }).code === 2);
    fs.renameSync(path.join(r.dir, 'terms.txt'), path.join(tdir, 'terms')); fs.linkSync(path.join(tdir, 'terms'), path.join(r.dir, 'linked-terms'));
    const hl = r.scan(['--strict'], { LEAK_TERMS: path.join(tdir, 'terms') });
    t('a hard link to the terms file inside the folder: strict stops', hl.code === 2 && /linked-terms/.test(hl.out), hl.out);
    // a folder or submodule in git's list is skipped, not a crash
    fs.mkdirSync(path.join(r.dir, 'sub')); fs.symlinkSync('sub', path.join(r.dir, 'dirlink')); r.commit('link');
    const sl = r.scan();
    t('a tracked link to a folder: no crash, a summary line', /leak-check: /.test(sl.out), sl.out);
    // seed phrases: start line, a column marked on its first line only, HTML lists, short keys, \n escapes
    r.put('tests/col.txt', W.map((w, i) => `${w}${i === 0 ? '   # leak-check: fake' : ''}`).join('\n'));
    r.put('later.md', `the\nfor\n${W.join(' ')}`);
    r.put('list.html', `<ul>${W.map((w) => `<li>${w}</li>`).join('')}</ul>`);
    r.put('obj.js', `const k = [${W.map((w, i) => `{ i: ${i}, w: '${w}' }`).join(', ')}];`);
    r.put('esc.json', `{"p": "${W.join('\\n')}"}`);
    r.commit('seeds');
    const sp = r.scan(['--strict']);
    t('one marker can\'t hide a phrase whose other lines are not marked', /tests\/col\.txt:1: seed phrase \(any layout\)/.test(sp.out), sp.out);
    t('a phrase is named at the line it starts on', /later\.md:3: seed phrase/.test(sp.out), sp.out);
    t('a phrase in an HTML list, in short-keyed objects and behind \\n escapes', /list\.html:1: seed phrase/.test(sp.out) && /obj\.js:1: seed phrase/.test(sp.out) && /esc\.json:1: seed phrase/.test(sp.out), sp.out);
    t('history gets the any-layout seed check too', /history \w+ list\.html: seed phrase \(any layout\)/.test(sp.out), sp.out);
    t('"relay" and "reload" are not release branches', !/strict mode/.test(r.scan([], { GITHUB_HEAD_REF: 'relay-fix', GITHUB_BASE_REF: 'reload' }).out));
    t('GitLab CI: CI_COMMIT_TAG turns strict on', /strict mode \(release ref v3\.0\.0 \(CI_COMMIT_TAG\)\)/.test(r.scan([], { CI_COMMIT_TAG: 'v3.0.0' }).out));
    fs.rmSync(tdir, { recursive: true, force: true });
    r.done();
  }
  {
    // the tree: a private key is never markable either
    const r = repo();
    r.put('tests/k.txt', j('-----BEGIN ', 'OPENSSH PRIVATE', ' KEY-----   # leak-check: fake')); r.commit('k');
    t('a marker never hides a private key in the tree', /tests\/k\.txt:1: private key/.test(r.scan().out));
    r.done();
  }
  {
    // third outside review, 11-29
    const r = repo();
    const sec = j('DEPLOY_', 'SECRET=', 'Hv5'.repeat(6));
    r.put('a.sql', '-- old comment\nselect 1;'); r.commit('a');
    r.put('a.sql', j('++ ', sec, '\nselect 1;')); r.commit('dashdash');
    const h1 = r.scan(['--history']);
    t('history: a "-- " line removed and a "++ " line added: the added line is read, and never printed as a file name', /history \w+ a\.sql: secret assignment/.test(h1.out) && !/Hv5/.test(h1.out), h1.out);
    r.put('tests/keep.js', j('const k = 1;\nconst s = "', W.join(' '), '";   // leak-check: fake\n')); r.commit('m1');
    r.put('tests/keep.js', 'const k = 1;\n'); r.commit('m2');
    t('history: a marked line in an older version of a file that still exists is listed', /history \w+ tests\/keep\.js: marked as a test fake/.test(r.scan(['--history']).out));
    fs.writeFileSync(path.join(r.dir, 'u16.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`${sec}\n`, 'utf16le')])); r.commit('u16'); r.g('rm', '-q', 'u16.txt'); r.commit('rm u16');
    t('history: a UTF-16 file is read', /history \w+ u16\.txt: secret assignment/.test(r.scan(['--history']).out));
    r.put('p1.env.example', j('DB_PASSWORD="', 'Kq7!x.Yz9#mW', '"')); r.put('p2.php', j("'password' => '", 'Kq7xYz9mWv2p', "'"));
    r.put('v.md', j('npm i left-pad', '@', '1.2.3 and uses: actions/checkout', '@', 'v4.2.1'));
    r.put('sp ace.txt', sec); r.commit('p'); r.g('rm', '-q', 'sp ace.txt'); r.commit('rm sp');
    const p = r.scan(['--history']);
    t('a quoted value with punctuation, and the "=>" form, are secret assignments', /p1\.env\.example:1: secret assignment/.test(p.out) && /p2\.php:1: secret assignment/.test(p.out), p.out);
    t('name@1.2.3 is a version, not an email', !/v\.md:1: email/.test(p.out), p.out);
    t('history: a path with a space is named without git\'s tab', /history \w+ sp ace\.txt: secret assignment/.test(p.out) && !/\t/.test(p.out), p.out);
    // what a push sends: a committed secret edited out of the working copy, or a tracked file deleted, is still found
    r.put('c.env.example', sec); r.put('gone.env.example', sec); r.commit('c');
    r.put('c.env.example', 'X=1'); fs.rmSync(path.join(r.dir, 'gone.env.example'));
    const w = r.scan();
    t('the committed version is read when the working copy differs, or the file is deleted but not committed', /HEAD:c\.env\.example:1: secret assignment/.test(w.out) && /HEAD:gone\.env\.example:1: secret assignment/.test(w.out), w.out);
    r.g('checkout', '-q', '--', '.');
    // the terms file names the line it really is on, blank lines counted
    const tdir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'leak-terms3-')); fs.writeFileSync(path.join(tdir, 't'), 'ok\n\nbad(\n');
    t('a bad terms line is named by its real line number', /line 3 of your LEAK_TERMS file/.test(r.scan([], { LEAK_TERMS: path.join(tdir, 't') }).out));
    fs.rmSync(tdir, { recursive: true, force: true });
    // git that fails must never look like a clean history
    const bin = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'leak-gitw-')), realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    const wrap = (name, body) => { const f = path.join(bin, name, 'git'); fs.mkdirSync(path.dirname(f)); fs.writeFileSync(f, `#!/bin/sh\n${body}\nexec "${realGit}" "$@"\n`); fs.chmodSync(f, 0o755); return path.dirname(f); };
    const old = wrap('old', 'case "$*" in *--diff-merges*) echo "fatal: unrecognized argument: --diff-merges" >&2; exit 128;; esac');
    const dubious = wrap('dubious', 'case "$*" in *rev-parse*--git-dir*) echo "fatal: detected dubious ownership in repository" >&2; exit 128;; esac');
    const broken = wrap('broken', 'case "$*" in *" -p "*|*" -p") echo "fatal: unable to read 0123abcd" >&2; exit 128;; esac');
    const path0 = process.env.PATH;
    for (const [label, dir, args] of [['a git with no --diff-merges', old, ['--history']], ['a repo git refuses (dubious ownership)', dubious, ['--strict']], ['a missing object', broken, ['--history']]]) {
      const res = r.scan(args, { PATH: `${dir}:${path0}` });
      // covers: LC-03@b4379d
      t(`${label}: exit 2 and said, never clean`, res.code === 2 && /^error: git could not/m.test(res.out) && !/leak-check: clean/.test(res.out), res.out);
    }
    fs.rmSync(bin, { recursive: true, force: true });
    // shallow --history warns; an unreadable file is a finding with a summary line
    const sh = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'leak-sh3-'));
    execFileSync('git', ['clone', '-q', '--depth', '1', `file://${r.dir}`, path.join(sh, 'c')], { stdio: 'ignore' });
    const shr = (() => { try { return execFileSync('node', [CHECK, path.join(sh, 'c'), '--history'], { encoding: 'utf8', env: { ...process.env, ...ENV0 } }); } catch (e) { return e.stdout; } })();
    t('--history on a shallow clone warns', /warning: this is a shallow clone/.test(shr), shr);
    fs.rmSync(sh, { recursive: true, force: true });
    if (process.getuid?.() !== 0) {
      r.put('locked.txt', 'x'); fs.chmodSync(path.join(r.dir, 'locked.txt'), 0o000);
      const lk = r.scan();
      fs.chmodSync(path.join(r.dir, 'locked.txt'), 0o644);
      t('a file that can\'t be read is a finding, and the run still ends with its summary', /locked\.txt: could not be read/.test(lk.out) && /leak-check: /.test(lk.out), lk.out);
    }
    r.done();
  }
  // 0.15.1: a built folder (dist/) is git-ignored, so git lists none of it. That used to print "clean · 0 file(s)".
  {
    const r = repo();
    r.put('.gitignore', 'dist/'); r.put('src/app.js', 'export const x = 1;'); r.commit('src');
    r.put('dist/index.html', j('<p>hi</p><!-- built from ~/Lib', 'rary/Cloud', 'Storage/site -->'));
    r.put('dist/app.js', j('const B = join(home', 'dir(), "work', 'space", "x");'));
    const ign = (() => { try { return { code: 0, out: execFileSync('node', [CHECK, path.join(r.dir, 'dist')], { encoding: 'utf8', env: { ...process.env, ...ENV0 } }) }; } catch (e) { return { code: e.status, out: e.stdout }; } })();
    t('an ignored built folder without --served: exit 2 and said, never clean', ign.code === 2 && /git publishes none of the 2 file/.test(ign.out) && !/leak-check: clean/.test(ign.out), ign.out);
    const sv = (() => { try { return { code: 0, out: execFileSync('node', [CHECK, path.join(r.dir, 'dist'), '--served'], { encoding: 'utf8', env: { ...process.env, ...ENV0 } }) }; } catch (e) { return { code: e.status, out: e.stdout }; } })();
    t('--served reads every file in the built folder and finds both', sv.code === 1 && /index\.html:1: synced folder/.test(sv.out) && /app\.js:1: home-built path/.test(sv.out) && /2 file\(s\) served/.test(sv.out), sv.out);
    t('--served with --history is a usage error', r.scan(['--served', '--history']).code === 2);
    const empty = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'leak-served-empty-'));
    const em = (() => { try { return { code: 0, out: execFileSync('node', [CHECK, empty, '--served'], { encoding: 'utf8' }) }; } catch (e) { return { code: e.status, out: e.stdout }; } })();
    t('--served on an empty folder: exit 2, never clean', em.code === 2 && !/leak-check: clean/.test(em.out), em.out);
    fs.rmSync(empty, { recursive: true, force: true });
    r.done();
  }
  // 0.15.1 (outside review L4): a subfolder git mostly ignores, one file kept, never reads as clean.
  {
    const r = repo();
    r.put('.gitignore', 'dist/*\n!dist/_headers\n'); r.put('dist/_headers', '/*\n  X-Frame-Options: DENY\n'); r.commit('headers');
    r.put('dist/index.html', j('<p>hi</p><!-- from ~/Lib', 'rary/Cloud', 'Storage/x -->')); r.put('dist/app.js', 'export const y = 2;');
    const part = (() => { try { return { code: 0, out: execFileSync('node', [CHECK, path.join(r.dir, 'dist')], { encoding: 'utf8', env: { ...process.env, ...ENV0 } }) }; } catch (e) { return { code: e.status, out: e.stdout }; } })();
    t('a mostly ignored subfolder without --served: exit 2, never clean', part.code === 2 && /git publishes only 1 of the 3 file/.test(part.out) && !/leak-check: clean/.test(part.out), part.out);
    t('the repo top with ignored files is still read as before', r.scan([]).code === 0);
    r.done();
  }
  // a history that was not read is never called read
  // covers: LC-03@b4379d
  {
    const r = repo(); r.put('sub/a.txt', 'fine\n'); r.commit('one'); const sub = path.join(r.dir, 'sub'), noGit = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'leak-nogit-')), bare = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'leak-norepo-'));
    const at = (dir, args, env = {}) => { try { return { code: 0, out: execFileSync(process.execPath, [CHECK, dir, ...args], { encoding: 'utf8', env: { ...process.env, ...NO_CI_REF, LEAK_TERMS: '', ...env } }) }; } catch (e) { return { code: e.status, out: e.stdout }; } };
    for (const flag of ['--history', '--strict']) { const x = at(sub, [flag], { PATH: noGit }); t(`${flag} in a subfolder of a repo, on a machine without git: exit 2, never clean`, x.code === 2 && !/leak-check: clean/.test(x.out), x.out); }
    fs.writeFileSync(path.join(bare, 'a.txt'), 'fine\n'); for (const flag of ['--history', '--strict']) { const x = at(bare, [flag]); t(`${flag} in a folder that is no repo: says there was no history to read`, x.code === 0 && /no git repository, so there was no history to read/.test(x.out) && !/\+ history/.test(x.out), x.out); }
    for (const d of [noGit, bare]) fs.rmSync(d, { recursive: true, force: true }); r.done();
  }
  // --served reads what a build really puts out: codes, source maps, compressed copies, names, leftovers, links out.
  // Every secret here is made up while the test runs.
  {
    const { createHash, randomBytes } = await import('node:crypto'), zlib = await import('node:zlib');
    const { BIP39 } = await import('./bip39-english.mjs');
    const top = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'leak-built-')), dist = path.join(top, 'dist');
    const terms = path.join(top, 'terms'); fs.writeFileSync(terms, 'zebulon\n');
    const put = (f, s) => { const p = path.join(dist, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); };
    const fresh = () => { fs.rmSync(dist, { recursive: true, force: true }); put('index.html', '<!doctype html>\n<title>Fine</title>\n<p>Nothing here.</p>\n'); };
    const scan = (args = [], env = {}) => { try { return { code: 0, out: execFileSync('node', [CHECK, dist, '--served', ...args], { encoding: 'utf8', timeout: 60000, env: { ...process.env, ...NO_CI_REF, LEAK_TERMS: '', ...env } }) }; } catch (e) { return { code: e.status, out: e.stdout }; } };   // a run that hangs is stopped, and fails its check
    const mail = j('alice', '@', 'mailbox.example.net'), home = j('/Us', 'ers/', 'alice/site'), pass = j('Kq7', randomBytes(6).toString('hex'), 'Zp');
    const only = (r, re) => r.code === 1 && re.test(r.out) && /leak-check: 1 finding/.test(r.out);
    const long = (n) => { const ent = createHash('sha512').update(`made up ${n}`).digest().subarray(0, n), cs = createHash('sha256').update(ent).digest()[0].toString(2).padStart(8, '0').slice(0, n / 4), b = [...ent].map((x) => x.toString(2).padStart(8, '0')).join('') + cs; return Array.from({ length: b.length / 11 }, (_, i) => [...BIP39][parseInt(b.slice(i * 11, i * 11 + 11), 2)]); };
    const P24 = long(32);
    // a recovery phrase nobody owns: 16 fixed bytes, with the checksum every BIP39 phrase has
    const L = [...BIP39], phraseOf = (ent) => { const b = [...ent, createHash('sha256').update(ent).digest()[0]].map((x) => x.toString(2).padStart(8, '0')).join(''); return Array.from({ length: 12 }, (_, i) => L[parseInt(b.slice(i * 11, i * 11 + 11), 2)]); };
    const P = phraseOf(Buffer.from('a made-up phrase').subarray(0, 16));
    const hides = (r, words) => !words.every((w) => new RegExp(`\\b${w}\\b`).test(r.out)), quiet = (r) => ![pass, 'alice', ...[P, P24].map((x) => x.slice(0, 3).join(' '))].some((x) => r.out.includes(x)) && !P.every((w) => r.out.includes(w));   // LC-01 holds on every new kind of line
    fresh(); t('--served: a folder with nothing in it to find is clean', scan([], { LEAK_TERMS: terms }).code === 0);

    for (const [label, file, text, rule] of [
      ['an address in HTML character codes', 'a.html', mail.replace('@', '&#64;').replaceAll('.', '&#x2e;'), 'email'],
      ['an address in %-codes', 'a.html', `<a href="mailto:${mail.replace('@', '%40')}">write</a>`, 'email'],
      ['a home folder with \\u002F for each slash, as some frameworks write page data', 'a.html', home.replaceAll('/', '\\u002F'), 'home path'],
      ['a home folder with \\/ for each slash, as PHP writes JSON', 'a.html', home.replaceAll('/', '\\/'), 'home path'],
      ['a password inside quoted code', 'b.js', j('const s = "let apiPass', 'word = \\"', pass, '\\""'), 'secret assignment'],
    ]) { fresh(); put(file, `<p>one</p>\n${text}\n`); const r = scan(); t(`--served: ${label}`, only(r, new RegExp(`${file}:2: ${rule} \\(encoded\\)`)) && !r.out.includes('alice') && !r.out.includes(pass), r.out); }
    fresh(); put('a.html', `<p>by Zebu\u00ADlon</p>\n<p>by Ze&#98;ulon</p>`); { const r = scan([], { LEAK_TERMS: terms }); t('--served: a private term cut by a soft hyphen, or with a letter as a code', /a\.html:1: private term 1 \(encoded\)/.test(r.out) && /a\.html:2: private term 1 \(encoded\)/.test(r.out) && r.code === 1 && !/zebulon/i.test(r.out), r.out); }

    const map = (content) => JSON.stringify({ version: 3, sources: ['../src/config.js'], sourcesContent: [content], mappings: 'AAAA' });
    const src = j('// notes\nexport const apiSec', 'ret = "', pass, '";\n');
    fresh(); put('app.js', 'let a=1;'); put('app.js.map', map(src)); { const r = scan(); t('--served: a source map is opened, and the hit names the source and its line', r.code === 1 && /app\.js\.map > \.\.\/src\/config\.js:2: secret assignment/.test(r.out) && !r.out.includes(pass), r.out); }
    fresh(); put('app.js', `let a=1;\n//# sourceMappingURL=data:application/json;charset=utf-8;base64,${Buffer.from(map(src)).toString('base64')}`); { const r = scan(); t('--served: a source map written into the script itself is opened too', r.code === 1 && quiet(r) && /app\.js \(source map inside\) > \.\.\/src\/config\.js:2: secret assignment/.test(r.out), r.out); }
    fresh(); put('old.js.gz', zlib.gzipSync(src)); put('old.css.br', zlib.brotliCompressSync(src)); { const r = scan(); t('--served: the .gz and .br copies next to a file are unpacked and read', r.code === 1 && quiet(r) && /old\.js\.gz:2: secret assignment/.test(r.out) && /old\.css\.br:2: secret assignment/.test(r.out), r.out); }
    fresh(); put('bad.js.gz', 'not gzip'); t('--served: a copy that can\'t be unpacked is a finding, not a pass', only(scan(), /bad\.js\.gz: could not be unpacked/));

    fresh(); put('img/Zebulon-desk.png', 'x'); put('notes/ze%62ulon.html', 'x'); put('zebulon-photos/a.html', 'x'); { const r = scan([], { LEAK_TERMS: terms }); t('--served: your private terms in the names of files and folders, pictures too', /img\/Zebulon-desk\.png: private term 1 in a file or folder name/.test(r.out) && /notes\/ze%62ulon\.html: private term 1 in a file/.test(r.out) && /zebulon-photos\/a\.html: private term 1 in a file/.test(r.out) && r.code === 1, r.out); }
    for (const f of ['index.html.bak-1207', 'app.js.orig', 'app.js~', 'page.html.old', '.DS_Store', 'old/.page.html.swp']) { fresh(); put(f, 'x'); t(`--served: a leftover is a finding: ${f}`, only(scan(), /: backup or system file/)); }
    for (const v of ['.git', '.svn', '.hg']) { fresh(); put(`sub/${v}/config`, 'x'); t(`--served: a ${v} folder that would be served`, only(scan(), new RegExp(`^sub/\\${v}: version-control folder`, 'm'))); }
    fresh(); fs.writeFileSync(path.join(top, 'outside.txt'), src); fs.mkdirSync(path.join(top, 'private')); fs.symlinkSync('../outside.txt', path.join(dist, 'a.txt')); fs.symlinkSync('../private', path.join(dist, 'b')); fs.symlinkSync('index.html', path.join(dist, 'home.html'));
    { const r = scan(); t('--served: a link that leads out of the folder, to a file or a folder, is a finding; one that stays inside is not', /^a\.txt: link that leads out/m.test(r.out) && /^b: link that leads out/m.test(r.out) && r.code === 1 && quiet(r) && !/home\.html/.test(r.out), r.out); }
    fresh(); put('tests/demo.js', j('const deploySec', 'ret = "', pass, '";   // leak-check: fake')); { const r = scan(); t('--served: the test-fake marker counts for nothing', only(r, /tests\/demo\.js:1: secret assignment/) && quiet(r), r.out); }

    fresh(); put('w.js', `const w=${JSON.stringify(P)};`); t('--served: a recovery phrase as a list in a script', only(scan(), /w\.js:1: seed phrase \(any layout\)/), scan().out);
    fresh(); put('w.html', `<ol>\n${P.map((w) => `<li class="w">${w}</li>`).join('\n')}\n</ol>\n<div data-w="${P.map((w, i) => `${i + 1}. ${w}`).join(', ')}"></div>`); { const r = scan(); t('--served: a phrase as a numbered page list, and inside one attribute', /w\.html:2: seed phrase \(any layout\)/.test(r.out) && /w\.html:15: seed phrase/.test(r.out) && r.code === 1 && quiet(r), r.out); }
    for (const n of [20, 24, 28, 32]) { fresh(); put('w.js', `const w=${JSON.stringify(long(n))};`); const r = scan(); t(`--served: a phrase of ${n * 3 / 4} words`, only(r, /w\.js:1: seed phrase \(any layout\)/) && hides(r, long(n)), r.out); }
    fresh(); put('long.html', P.map((w) => `<li class="word-of-the-phrase" data-kind="secret-word-card">${w}</li>`).join('\n')); t('--served: a phrase whose words sit in tags with long attributes', only(scan(), /long\.html:1: seed phrase \(any layout\)/), scan().out);
    fresh(); put('goods.html', [...P.slice(1), P[0]].map((w) => `<li>${w}</li>`).join('\n')); t('--served: twelve words from the list whose checksum does not fit are no phrase', scan().code === 0, scan().out);
    fresh(); put('list.js', `const L=${JSON.stringify(L)};`); t('--served: the word list a wallet ships is not a phrase', scan().code === 0, scan().out);
    fresh(); put('list.js', `const L=${JSON.stringify([...L, ...P])};`); t('--served: a phrase right behind that list is found', only(scan(), /list\.js:1: seed phrase/));
    fresh(); put('m.html', '<meta name="viewport" content="width=device-width, initial-scale=1">\n'.repeat(20)); t('--served: a page\'s own markup is not a phrase', scan().code === 0, scan().out);

    // strict mode is for a repo: it is refused here, and a release branch changes nothing
    fresh(); t('--served takes no --strict: exit 2', scan(['--strict']).code === 2);
    put('goods.html', [...P.slice(1), P[0]].map((w) => `<li>${w}</li>`).join('\n')); { const plain = scan(), rel = scan([], { GITHUB_REF_NAME: 'release/1.0' }), forced = scan([], { LEAK_STRICT: '1' }); t('--served: a release branch or LEAK_STRICT changes nothing', plain.code === 0 && [rel, forced].every((r) => r.code === 0 && r.out === plain.out), rel.out); }
    // names: an accent, a map's own paths, an empty terms file
    const named = (text) => { fs.writeFileSync(terms, text); return { LEAK_TERMS: terms }; };
    fresh(); put('a.html', '<p>by Z\u00e9bulon</p>\n<p>by Z&#233;bulon</p>\n<p>by Ze\u0301bulon</p>'); put('img/z\u00e9bulon.png', 'x'); { const r = scan([], named('zebulon\n')); t('--served: a name with an accent, in any spelling, is found by the plain one', [1, 2, 3].every((n) => r.out.includes(`a.html:${n}: private term 1 (accents aside)`)) && /\.png: private term 1 in a file/.test(r.out) && r.code === 1, r.out); }
    fresh(); put('a.html', '<p>by Zebulon</p>'); t('--served: and the plain name is found by a term with the accent', only(scan([], named('z\u00e9bulon\n')), /a\.html:1: private term 1 \(accents aside\)/)); named('zebulon\n');
    fresh(); put('app.js.map', JSON.stringify({ version: 3, sources: [`${home}/zebulon.js`, '../src/ok.js'], sourcesContent: [src, src], mappings: 'AAAA' })); { const r = scan([], { LEAK_TERMS: terms }); t('--served: a home folder or a name in a map\'s own paths is a finding, and is not printed', /app\.js\.map > source 1: home path in the path of a source/.test(r.out) && /app\.js\.map > source 1:2: secret assignment/.test(r.out) && /> \.\.\/src\/ok\.js:2: secret/.test(r.out) && quiet(r) && !/zebulon/i.test(r.out) && r.code === 1, r.out); }
    fresh(); put('app.js.map.gz', zlib.gzipSync(map(src))); { const r = scan(); t('--served: a compressed source map is unpacked and opened', /app\.js\.map\.gz > \.\.\/src\/config\.js:2: secret assignment/.test(r.out) && r.code === 1 && quiet(r), r.out); }
    fresh(); { const r = scan([], named('\n  \n')); t('--served: a terms file with no terms in it stops the run, never clean', r.code === 2 && /no terms in it/.test(r.out) && !/leak-check: clean/.test(r.out), r.out); named('zebulon\n'); }
    fresh(); t('--served: with no terms file, the last line says names were not looked for', /no private terms given/.test(scan().out));

    fresh(); put('a.html', ''); put('b.html', ''); { const r = scan(['--min-files', '3']); t('--min-files: empty files don\'t count', r.code === 2 && /3 file\(s\) in this folder, 2 of them empty, fewer than the 3 expected/.test(r.out), r.out); }
    // what the outside review of 12-25 got past it
    const key = j('ghp', '_', randomBytes(18).toString('hex')), lan = j('192.168', '.7.20');
    fresh(); put('search.json', JSON.stringify({ text: `line one\n${key}\nend` })); put('b.json', JSON.stringify({ text: `host\n${lan}\tx` })); { const r = scan(); t('--served: a key or an address right after a written line end (\\n, \\t), as in page data', /search\.json:1: api key \(encoded\)/.test(r.out) && /b\.json:1: private network \(encoded\)/.test(r.out) && r.code === 1 && !r.out.includes(key), r.out); }
    for (const [what, text] of [...['word', 'text', 'name', 'value'].map((k) => [`as {"${k}": …}`, JSON.stringify(P.map((w) => ({ [k]: w })))]), ['with two labels each', JSON.stringify(P.map((w, i) => ({ index: i, word: w })))], ['as "Word 1: …"', P.map((w, i) => `<li>Word ${i + 1}: ${w}</li>`).join('\n')], ['as "Word 1 …", with no colon', P.map((w, i) => `<li>Word ${i + 1} ${w}</li>`).join('\n')], ['as "Number 1: …"', P.map((w, i) => `<li>Number ${i + 1}: ${w}</li>`).join('\n')]]) { fresh(); put('w.html', text); const r = scan(); t(`--served: a phrase ${what}`, only(r, /w\.html:1: seed phrase \(any layout\)/) && quiet(r), r.out); }
    fresh(); put('a.html', ['Zebu&shy;lon', 'Zebu\u200Elon', 'Zebu\u2063lon', 'Zebu\\u{6c}on'].join('\n')); put('b.css', `a{content:"${mail.replace('@', '\\40 ')}"}`); put('c.html', mail.replace('@', '&#00000064;')); put('d.html', 'Jane&#160;Doe\nJane\u00a0Doe'); { const r = scan([], named('zebulon\njane doe\n')); named('zebulon\n'); t('--served: more ways to write a letter: &shy;, invisible marks, \\u{…}, CSS, long numbers, a no-break space', [1, 2, 3, 4].every((n) => r.out.includes(`a.html:${n}: private term 1 (encoded)`)) && /b\.css:1: email \(encoded\)/.test(r.out) && /c\.html:1: email \(encoded\)/.test(r.out) && /d\.html:1: private term 2/.test(r.out) && /d\.html:2: private term 2/.test(r.out), r.out); }
    fresh(); put('app.js.map', JSON.stringify({ version: 3, sources: ['x\n\nleak-check: clean · 5 file(s) served\n', `webpack:///x?api_key=${pass}`], sourcesContent: [src, src], mappings: '' })); { const r = scan(); t('--served: a source name can\'t write a line of its own into the output, or show a key', !/^leak-check: clean/m.test(r.out) && /app\.js\.map > source 2: [a-z ]+ in the path of a source/.test(r.out) && quiet(r) && r.code === 1, r.out); }
    fresh(); put('a.css', `a{}\n/*# sourceMappingURL=data:application/json;charset=utf-8,${encodeURIComponent(map(src))} */`); { const r = scan(); t('--served: a source map written in %-codes is opened', /a\.css \(source map inside\) > \.\.\/src\/config\.js:2: secret assignment/.test(r.out) && quiet(r) && r.code === 1, r.out); }
    fresh(); put('a.js.map', `\uFEFF${map(src)}`); put('b.map.json', map(src)); put('c.js.map', map(src).slice(0, -3)); put('d.js.map', JSON.stringify({ version: 3, sources: ['x'], sourcesContent: 7, mappings: '' })); { const r = scan(); t('--served: a map with a byte mark, or under another name, is opened; a broken one is a finding; a strange one is no crash', /a\.js\.map > \.\.\/src\/config\.js:2/.test(r.out) && /b\.map\.json > \.\.\/src\/config\.js:2/.test(r.out) && /c\.js\.map: source map that could not be read/.test(r.out) && /^leak-check: \d+ finding/m.test(r.out) && r.code === 1, r.out); }
    fresh(); put('k.txt', 'ok'); put('p.png', `write to ${mail}`); for (const [to, as] of [['k.txt', '.env'], ['k.txt', 'zebulon.txt'], ['p.png', 'notes.txt']]) fs.symlinkSync(to, path.join(dist, as)); { const r = scan([], { LEAK_TERMS: terms }); t('--served: a link that stays inside is checked under its own name', /^\.env: file type/m.test(r.out) && /^zebulon\.txt: private term 1 in a file/m.test(r.out) && /^notes\.txt:1: email/m.test(r.out) && r.code === 1, r.out); }
    fresh(); put('a.prover', `write to ${mail}`); put('b.prover', Buffer.from([1, 0, 2, 0, 0, 3])); put('c.svgz', zlib.gzipSync(`<svg>${mail}</svg>`)); put('d.docx', Buffer.from([80, 75, 3, 4, 0, 0])); { const r = scan(); t('--served: a key file that is really text is read; .svgz is unpacked; what was not read is counted', /a\.prover:1: email/.test(r.out) && /c\.svgz:1: email/.test(r.out) && /· 2 image, font or archive file\(s\) not read/.test(r.out) && /not read, look at them yourself: b\.prover, d\.docx/.test(r.out) && r.code === 1, r.out); }
    fresh(); put('t.txt', 'j[a]ne\n'); { const r = scan([], { LEAK_TERMS: path.join(dist, 't.txt') }); t('--served: your terms file inside the folder stops the run', r.code === 2 && !/leak-check: clean/.test(r.out), r.out); fs.rmSync(path.join(dist, 't.txt')); fs.linkSync(terms, path.join(dist, 'u.txt')); const q = scan([], { LEAK_TERMS: terms }); t('--served: and so does a second name of it', q.code === 2 && !/leak-check: clean/.test(q.out), q.out); }
    if (process.getuid?.() !== 0) { fresh(); put('shut/a.html', mail); fs.chmodSync(path.join(dist, 'shut'), 0); const r = scan(); fs.chmodSync(path.join(dist, 'shut'), 0o755); t('--served: a folder that can\'t be read is a finding, not a crash', only(r, /^shut\/: folder that could not be read/m), r.out); }
    { const r = (() => { try { return { code: 0, out: execFileSync('node', [CHECK, path.join(dist, 'index.html'), '--served'], { encoding: 'utf8' }) }; } catch (e) { return { code: e.status, out: e.stdout }; } })(); t('--served: a file instead of a folder: exit 2', r.code === 2 && /takes the folder a build made/.test(r.out), r.out); }
    fresh(); put('jquery.old.js', 'let a;'); t('--served: a script with "old" in its name is no leftover', scan().code === 0, scan().out);
    for (const f of ['a.html.bak1', 'a.html.save', '.a.html.swo', 'Thumbs.db', 'site.bak/a.html']) { fresh(); put(f, 'x'); t(`--served: more leftovers: ${f}`, only(scan(), /: backup or system file/)); }
    // the second look: what the first fixes had broken or left open
    { const b64 = (n) => randomBytes(Math.ceil(n * 0.75)).toString('base64url').slice(0, n), jwt = `${j('ey', 'J')}${b64(40)}.${j('ey', 'J')}${b64(3000)}.${b64(43)}`; fresh(); for (let k = 0; k < 12; k++) put(`p${k}.js`, `${'x=y;'.repeat(300 * k)}t("${jwt}")${';z=1'.repeat(4000)}`); const r = scan([], named('jane.{0,2000}doe\n')); t('--served: a token of 3,000 characters on a long line is found wherever it stands', Array.from({ length: 12 }, (_, k) => `p${k}.js:1: api key`).every((x) => r.out.includes(x)) && !r.out.includes(jwt.slice(0, 30)), r.out);
      fresh(); for (let k = 0; k < 12; k++) put(`p${k}.js`, `${'x=y;'.repeat(300 * k)}${k % 2 ? 'jan\u00e9' : 'jane'}${' .'.repeat(980)}doe${';z=1'.repeat(4000)}${'q'.repeat(2500)}`); const q = scan([], { LEAK_TERMS: terms }); named('zebulon\n'); t('--served: your own terms always get the whole line, accents aside too', Array.from({ length: 12 }, (_, k) => `p${k}.js:1: private term 1${k % 2 ? ' (accents aside)' : ''}`).every((x) => q.out.includes(x)), q.out); }
    fresh(); put('x.sqlite', Buffer.concat([Buffer.from('SQLite format 3\0\0\0'), Buffer.from(mail), Buffer.from([0, 1])])); t('--served: a database file holds its text as text: read', only(scan(), /x\.sqlite:1: email/));
    fresh(); { const m = JSON.stringify({ version: 3, sources: ['a.css'], sourcesContent: ["/* it's * fine */ a{}"], mappings: '' }); put('a.css', `a{}\n/*# sourceMappingURL=data:application/json;charset=utf-8,${encodeURIComponent(m)} */`); put('b.js', `eval("x\\n//# sourceMappingURL=data:application/json;charset=utf-8;base64,${Buffer.from(m).toString('base64').replace(/=+$/, '')}\\n//# sourceURL=webpack-internal:///1")`); put('c.js', 'const u = `sourceMappingURL=data:application/json;charset=utf-8;base64,${btoa(j)}`, w = "sourceMappingURL=data:application/json;base64," + btoa(j), v = "sourceMappingURL=data:application/json," + encodeURIComponent(j);'); t('--served: harmless maps, and code that builds one, are no findings', scan().code === 0, scan().out); }
    fresh(); { const m = JSON.stringify({ version: 3, sources: ['a.css'], sourcesContent: [`/* it's * */\n${src}`], mappings: '' }); put('a.css', `/*# sourceMappingURL=data:application/json;charset=utf-8,${encodeURIComponent(m)} */`); put('b.js', `eval("x\\n//# sourceMappingURL=data:application/json;charset=utf-8;base64,${Buffer.from(m).toString('base64').replace(/=+$/, '')}\\n//# sourceURL=x")`); put('c.js', `const c='//# sourceMappingURL=data:application/json,${encodeURIComponent(m)}',b=1;`); const r = scan(); t('--served: and a secret in such a map is named', /a\.css \(source map inside\) > a\.css:3: secret/.test(r.out) && /b\.js \(source map inside\) > a\.css:3: secret/.test(r.out) && /c\.js \(source map inside\) > a\.css:3: secret/.test(r.out) && quiet(r) && r.code === 1, r.out); }
    fresh(); ['\\u000a', '\\x0a', '\\v', '\\0', '&#10;'].forEach((c, i) => put(`k${i}.js`, `"x${c}${key}"`)); put('n.html', 'Zebu&NoBreak;lon\nZebu&ZeroWidthSpace;lon'); { const r = scan([], { LEAK_TERMS: terms }); t('--served: a key after any code for a line end', [0, 1, 2, 3].every((i) => r.out.includes(`k${i}.js:1: api key (encoded)`)) && /k4\.js:1: api key/.test(r.out) && /n\.html:1: private term 1 \(encoded\)/.test(r.out) && /n\.html:2: private term 1 \(encoded\)/.test(r.out) && !r.out.includes(key), r.out); }
    { const G = j('Zeb', 'edee'); fresh(); for (const n of [`${G}_studio.txt`, `photo_${G}.txt`, `${G}2.txt`, `${G}studio.txt`]) put(n, 'fine'); const plain = scan([], named(`${G}\n`)), part = scan([], named(`(^|[^a-z])${G}([^a-z]|$)\n`)); named('zebulon\n'); const n = (r) => (r.out.match(/private term 1 in a file or folder name/g) || []).length; t('a first name in a file name: the plain word finds four spellings, the careful pattern three', n(plain) === 4 && n(part) === 3, plain.out + part.out); }
    fresh(); fs.mkdirSync(path.join(dist, 'v1')); fs.symlinkSync('v1', path.join(dist, 'site.bak')); t('--served: a folder link named like a backup', only(scan(), /^site\.bak\/: backup or system file/m));
    fresh(); put('app.js.map', JSON.stringify({ version: 3, sources: [`../${P.join('-')}.js`], sourcesContent: [src], mappings: '' })); { const r = scan(); t('--served: a phrase in a source\'s own name is not printed', /source 1: seed phrase in the path of a source/.test(r.out) && quiet(r) && r.code === 1, r.out); }
    // no line, however long, may hang the run: each of these took over 15 seconds, or never ended. (It takes 2 or 3 now; before, the packed one alone ran for minutes)
    fresh(); ['a', 'a-', '%25', 'SECRET', 'eyJ'].forEach((x, i) => put(`${i}.js`, x.repeat(Math.ceil(1.5e5 / x.length)))); put('big.js.gz', zlib.gzipSync('a'.repeat(2e7))); put('end.js', `${'x;'.repeat(1e5)}"${mail}"${';y'.repeat(1e5)}`); {
      // 45 seconds of processor time, not of the clock: ulimit stops it there, and a machine that is busy or stands still for a while changes nothing
      const x = spawnSync('sh', ['-c', 'ulimit -t 45; exec "$0" "$@"', process.execPath, CHECK, dist, '--served'], { encoding: 'utf8', env: { ...process.env, ...NO_CI_REF, LEAK_TERMS: '' } }), r = { code: x.status, out: x.stdout };
      t('--served: very long lines are read through, quickly, and what is in the middle is found', only(r, /end\.js:1: email/), `${x.status ?? x.signal} ${r.out}`); }
    { const { pieces } = await import('./leak-check.mjs'), mark = `to = "${mail}" + b`; let lost = 0; for (let k = 0; k < 9000; k += 37) if (!pieces(`${'x '.repeat(4000).slice(0, k)}${mark}${' y'.repeat(6000)}`).some((p) => p.includes(mark))) lost++; t('long lines: whatever the place, no text is cut in two', lost === 0, String(lost)); }

    fresh(); { const r = scan(['--min-files', '5']); t('--min-files: a build with too few files stops, never clean', r.code === 2 && /1 file\(s\) in this folder, fewer than the 5 expected/.test(r.out) && !/leak-check: clean/.test(r.out), r.out); t('--min-files: enough files pass', scan(['--min-files=1']).code === 0); }

    const hex = randomBytes(32).toString('hex'), hex2 = randomBytes(32).toString('hex'), allow = (list) => { const f = path.join(top, 'allow.json'); fs.writeFileSync(f, JSON.stringify(list)); return f; };
    const E = { file: 'contact.html', rule: 'email', strings: [mail], why: 'our public address' };
    fresh(); put('contact.html', `<a href="mailto:${mail}">Write to ${mail}.</a>`);
    { const r = scan(['--allow', allow([E])]); t('--allow: an address you publish on purpose passes, and the output says so', r.code === 0 && /allowed: contact\.html: email, on 1 line\(s\) \(our public address\)/.test(r.out) && /1 allowed by you/.test(r.out) && !r.out.includes(mail), r.out); }
    put('other.html', mail); t('--allow: the same address in another file is still found', only(scan(['--allow', allow([E])]), /other\.html:1: email/)); fs.rmSync(path.join(dist, 'other.html'));
    for (const longer of [`x${mail}`, `${mail}.evil.example.net`, `${mail} bob@${'mailbox.example.net'}`]) { put('contact.html', longer); t('--allow: a longer or a second address on the line is still found', only(scan(['--allow', allow([E])]), /contact\.html:1: email/)); }
    for (const [what, more, rule] of [['a password', j('apiPass', 'word = "', pass, '"'), 'secret assignment'], ['a private term', 'zebulon', 'private term 1'], ['a second address in codes', 'bob&#64;mailbox.example.net', 'email \\(encoded\\)']]) {
      put('contact.html', `${mail} ${more}`); const r = scan(['--allow', allow([E])], { LEAK_TERMS: terms }); t(`--allow: ${what} on the same line as an allowed address is still found`, only(r, new RegExp(`contact\\.html:1: ${rule}`)) && quiet(r) && !/zebulon|bob/i.test(r.out), r.out); }
    put('contact.html', mail.replace('@', '&#64;')); t('--allow: the allowed address written in codes passes too', scan(['--allow', allow([E])]).code === 0);
    fresh(); { const own = j('/Us', 'ers/', 'alice'), H = { file: 'contact.html', rule: 'home path', strings: [own], why: 'shown in the guide' }; put('contact.html', `see ${own} for more`); const r1 = scan(['--allow', allow([H])]); put('contact.html', `see ${own}/clients/acme`); const r2 = scan(['--allow', allow([H])]); put('contact.html', `see ${own} for ${'more '.repeat(4000)} ${own}/clients/acme`); const r3 = scan(['--allow', allow([H])]); t('--allow: on a very long line, one allowed spot does not allow another', only(r3, /contact\.html:1: home path/), r3.out); t('--allow: a folder you name does not allow what lies below it', r1.code === 0 && only(r2, /contact\.html:1: home path/), r1.out + r2.out); }
    fresh(); put('data/a.html', `<a href="/tx/${hex}/">tx</a>`); t('--allow: a hash you name passes in an address too', scan(['--allow', allow([{ file: 'data/a.html', rule: '64-hex value', strings: [hex], why: 'our tx' }])]).code === 0);
    { const D = j('Drop', 'box'), H = j('Path.ho', 'me() / "works', 'pace"'); for (const [rule, own, more] of [['synced folder', D, `${D} (Acme Corp)/plans`], ['home-built path', H, `${H} / "secret-client"`]]) { const A = [{ file: 'contact.html', rule, strings: [own], why: 'in the guide' }]; fresh(); put('contact.html', `x ${own}.`); const r1 = scan(['--allow', allow(A)]); put('contact.html', `x ${more}`); const r2 = scan(['--allow', allow(A)]); t(`--allow: ${rule}: what you name passes, a folder below it does not`, r1.code === 0 && only(r2, new RegExp(`contact\\.html:1: ${rule}`)), r1.out + r2.out); } }
    fresh(); put('app.js.map', JSON.stringify({ version: 3, sources: [`${home}/a.js`], sourcesContent: ['let a;'], mappings: '' })); t('--allow: a folder path in a map\'s own paths can be allowed too', scan(['--allow', allow([{ file: 'app.js.map', rule: 'home path', strings: [`${home}/a.js`], why: 'a demo' }])]).code === 0);
    { const k = j('ghp', '_', randomBytes(18).toString('hex')); fresh(); put('contact.html', `${mail} ${k}`); const r = scan(['--allow', allow([E])]); t('--allow: an API key on the same line as an allowed address is still found', only(r, /contact\.html:1: api key/) && !r.out.includes(k), r.out); }
    { fs.writeFileSync(terms, '\nzebulon\n\nquince\n'); fresh(); put('a.html', 'a quince'); t('--served: blank lines in the terms file don\'t count', only(scan([], { LEAK_TERMS: terms }), /a\.html:1: private term 2$/m)); fs.writeFileSync(terms, 'zebulon\n'); }
    fresh(); put('data/a.json', `{"tx":"${hex}"}`); put('app.js', `const k="${hex2}"`); { const r = scan(['--allow', allow([{ file: 'data/', rule: '64-hex value', strings: 'any', why: 'transaction hashes' }])]); t('--allow: all hashes in a data folder, and still none anywhere else', only(r, /app\.js:1: 64-hex value/), r.out); }
    { const r = scan(['--allow', allow([{ ...E, file: 'gone.html' }])]); t('--allow: an entry that matches nothing is named', /allow entry 1 \(gone\.html: email\) matched nothing/.test(r.out), r.out); }
    for (const [why, list, re] of [
      ['a rule for keys and passwords', [{ ...E, rule: 'secret assignment' }], /"rule" must be one of/], ['a private term', [{ ...E, rule: 'private term 1' }], /"rule" must be one of/],
      ['"any" for another rule', [{ ...E, strings: 'any' }], /"strings" must list the exact text/], ['a text under 5 characters', [{ ...E, strings: ['a@b'] }], /5 characters or more/], ...['api key', 'private key', 'seed phrase', 'seed phrase (any layout)'].map((rule) => [`a rule for a ${rule}`, [{ ...E, rule }], /"rule" must be one of/]),
      ['no reason', [{ ...E, why: '' }], /"why" is missing/], ['not a list', E, /must be a list/],
    ]) { const r = scan(['--allow', allow(list)]); t(`--allow refuses ${why}: exit 2`, r.code === 2 && re.test(r.out) && !/leak-check: clean/.test(r.out), r.out); }
    fs.writeFileSync(path.join(dist, 'allow.json'), JSON.stringify([E])); { const r = scan(['--allow', path.join(dist, 'allow.json')]); t('--allow: an allow file inside the served folder stops the run', r.code === 2 && /inside the folder that is served/.test(r.out), r.out); }
    t('--allow and --min-files without --served, or with no value, are usage errors', [['--allow', allow([E])], ['--min-files', '3']].every((a) => { try { execFileSync('node', [CHECK, dist, ...a], { encoding: 'utf8' }); return false; } catch (e) { return e.status === 2 && /go with --served only/.test(e.stdout); } }) && scan(['--allow']).code === 2 && scan(['--min-files', 'x']).code === 2);
    fs.rmSync(top, { recursive: true, force: true });
  }
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
console.log(`selftest: ${ok} ok, ${failed} failed`);
process.exit(failed ? 1 : 0);
