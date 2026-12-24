#!/usr/bin/env node
// leak-check.mjs: look for secrets and setup details in a folder before it leaves the machine.
// The same rules run in this repo's CI (tools/check.mjs imports them from here).
//
//   node leak-check.mjs [folder]            files git would publish (tracked + untracked, not ignored), or every file if not a repo
//   node leak-check.mjs [folder] --history  also every line ever added in the git history (all branches)
//   node leak-check.mjs [folder] --strict   release mode: history too, seed phrases in any layout
//   node leak-check.mjs <folder> --served   a built folder as it will be served (dist/, a bundle): every file in it, git ignored
//                                           or not, and no git checks. Use it on the output of a site's build, not its repo.
//   LEAK_TERMS=<file> node leak-check.mjs   add your own terms: one case-insensitive regex per line, file kept OUTSIDE the folder
//
// Strict mode also turns on by itself on a release branch (release/…, release-…, release_…, releases/…, rel/…) or at
// a version tag (v1.2.3, 1.2.3, pkg@1.2.3), read from git or from CI's GITHUB_REF_NAME / GITHUB_BASE_REF /
// GITHUB_HEAD_REF; LEAK_STRICT=1 forces it. It can't be turned off on a release branch. A shallow clone stops it
// (exit 2): the history it must read isn't there.
//
// Prints file:line and the rule name. Never prints the matching text. Exit 0 clean, 1 findings, 2 usage error.
//
// The key shapes, the seed-phrase shape and the private-key header come from safe-logs' rule list: redact.mjs
// next to this file is a byte-identical copy of skills/safe-logs/scripts/redact.mjs (one list, two tools).
import { execFileSync, spawn } from 'node:child_process';
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHAPES, shapeRe, seedLike, BEGIN_KEY } from './redact.mjs';
import { BIP39 } from './bip39-english.mjs';

// safe-logs masks every 64-hex run as a key shape; here it gets its own name, because most hits are hashes to read.
const HEX = SHAPES[SHAPES.length - 1];
const KEY_SHAPES = shapeRe(SHAPES.slice(0, -1), ''), HEX64 = shapeRe([HEX], '');
// Plain English words that are NOT in the BIP39 English list (each one checked against the 2048 words), so
// a run of words that holds one is prose, never a recovery phrase. Without this, ordinary sentences match.
const NOT_BIP39 = new Set('the and for with from not are but was has its them your our his her would should each does how why who which than here were been these those may uses out per via let get set see runs ran yet nor him she their whom whose after every most some many well'.split(' '));
// safe-logs' seed shape (12+ words of 3 to 8 lower-case letters, at least 10 different), found inside any run of
// such words: the run is cut at every NOT_BIP39 word first, so "here are the words <phrase>" still shows the phrase.
const WORD_RUN = /\b[a-z]{3,8}(?: [a-z]{3,8})*\b/g;
const seedPhrase = { test: (line) => (line.match(WORD_RUN) ?? []).some((run) => {
  let piece = [];
  for (const w of [...run.split(' '), 'the']) {                 // 'the' ends the last piece
    if (!NOT_BIP39.has(w)) { piece.push(w); continue; }
    if (piece.length >= 12 && seedLike(piece.join(' '))) return true;
    piece = [];
  }
  return false;
}) };

// API_KEY=, password = "…", walletSeed:, privateKey: … in any case. Skipped on purpose:
//  - a value that is an environment variable's name: capitals in parts joined by _, no digits (apiKeyEnv: 'MY_MODEL_KEY');
//  - for a name in lower or mixed case, an unquoted value with no digit: a word (Seed: deterministicValues).
// A NAME in capitals keeps the old rule: any 12+ character value.
// A quoted value may hold any punctuation (Kq7!x.…); an unquoted one is letters, digits and + / _ - only. "=>" counts.
const ASSIGN = /\b([A-Za-z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|PRIVATE_?KEY|SEED|MNEMONIC)[A-Za-z0-9_]*)(["']?\s*(?:=>|[=:])\s*)(["']?)((?<=["'])[^"'\s]{12,}|(?<!["'])[A-Za-z0-9+/_-]{12,})/gi;
const secretAssignment = { test: (line) => [...line.matchAll(ASSIGN)].some((m) => {
  const [, name, , quote, value] = m;
  if (/^[A-Z]+(?:_[A-Z]+)+$/.test(value)) return false;
  if (/[a-z]/.test(name) && !quote && !/\d/.test(value)) return false;
  return true;
}) };

// Strict: a recovery phrase in any layout. The whole file is read as one stream of words (numbers, punctuation,
// line breaks, table bars, list dashes and capitals dropped), and 12 or more words in a row that are ALL on the BIP39
// English list, at least 10 different, are a phrase: "1. Abandon, 2. Ability", a column, a table, three to a row, a
// JSON or YAML list. Prose almost never holds 12 list words in a row. Returns the line each phrase starts on.
// Words of one or two letters (an HTML tag name, a key like "w:") neither count nor break a run; tags and \n escapes
// are taken out first. Returns [{ from, to }]: the first and last line of each phrase.
export function seedStream(text) {
  const t = String(text).replace(/<\/?[A-Za-z][^<>\n]{0,40}>/g, ' ').replace(/\\[nrt]/g, ' ');
  const spans = [], re = /[A-Za-z]+/g;
  let run = [], from = 0, to = 0, line = 1, last = 0, m;
  const end = () => { if (run.length >= 12 && seedLike(run.join(' '))) spans.push({ from, to }); run = []; };
  while ((m = re.exec(t))) {
    for (let k = last; k < m.index; k++) if (t.charCodeAt(k) === 10) line++;
    last = m.index;
    const w = m[0].toLowerCase();
    if (w.length < 3) continue;
    if (BIP39.has(w)) { if (!run.length) from = line; to = line; run.push(w); } else end();
  }
  end();
  return spans;
}

/** Strict mode on? A flag or LEAK_STRICT=1, or a release branch or version tag (git or CI). Returns the reason or ''. */
export const RELEASE_BRANCH = /^(?:refs\/heads\/)?(?:release|releases|rel)(?:[/_-]|$|(?=\d))/i;
export const VERSION_TAG = /^(?:refs\/tags\/)?(?:[@\w./-]+@)?v?\d+(?:\.\d+){1,2}(?:[-+][\w.-]+)?$/i;
const RELEASE_REF = { test: (r) => RELEASE_BRANCH.test(r) || VERSION_TAG.test(r) };
export function strictReason(root, { flag = false, env = process.env } = {}) {
  if (flag) return '--strict';
  if (env.LEAK_STRICT === '1') return 'LEAK_STRICT=1';
  for (const k of ['GITHUB_REF_NAME', 'GITHUB_BASE_REF', 'GITHUB_HEAD_REF', 'CI_COMMIT_REF_NAME', 'CI_COMMIT_TAG', 'CI_MERGE_REQUEST_TARGET_BRANCH_NAME']) if (env[k] && RELEASE_REF.test(env[k])) return `release ref ${env[k]} (${k})`;
  const git = gitIn(root);
  try { const b = git('rev-parse', '--abbrev-ref', 'HEAD').trim(); if (RELEASE_REF.test(b)) return `release branch ${b}`; } catch { /* not a repo */ }
  try { const tags = git('tag', '--points-at', 'HEAD').split('\n').filter((t) => VERSION_TAG.test(t)); if (tags.length) return `version tag ${tags[0]}`; } catch { /* none */ }
  return '';
}

// home-built path: the first literal after the home folder. Skipped: dot-folders (.config, .local: tool defaults) and the
// standard macOS folders every tool writes to (Library/LaunchAgents, Caches, Logs, Preferences, Application Support).
// Misses: a home path held in a variable first (const h = homedir(); join(h, "x")), and shell's $HOME/~ (docs use them).
const STD_HOME = String.raw`(?!\.|Library\/(?:LaunchAgents|LaunchDaemons|Caches|Logs|Preferences|Application Support)\b)[\w-]`;   // a word or folder name next ("~" alone is a replacement string, not a path)
const HOME_BUILT = new RegExp([
  String.raw`\b(?:os\.)?homedir\(\)\s*(?:,\s*["'\`]|\+\s*["'\`]\/)`,   // join(homedir(), "x") · homedir() + "/x"
  String.raw`\$\{\s*(?:os\.)?homedir\(\)\s*\}\/`,                     // `${homedir()}/x`
  String.raw`\bprocess\.env\.HOME\s*(?:,\s*["'\`]|\+\s*["'\`]\/)`,    // join(process.env.HOME, "x") · HOME + "/x"
  String.raw`\$\{\s*process\.env\.HOME\s*\}\/`,                      // `${process.env.HOME}/x`
  String.raw`\bPath\.home\(\)\s*\/\s*["']`,                           // Python: Path.home() / "x"
  String.raw`expanduser\(\s*["']~\/`,                                  // Python: os.path.expanduser("~/x")
].map((a) => `(?:${a})${STD_HOME}`).join('|'));

export const RULES = [
  ['private key', new RegExp(BEGIN_KEY.source.replace(/-----$/, ''))],
  ['api key', KEY_SHAPES],
  ['seed phrase', seedPhrase],
  ['secret assignment', secretAssignment],
  ['key in url', /[?&](api[_-]?key|apikey|project_id|access_token|auth|token|secret|key)=[^&\s"'<$]{8,}/i],
  ['password in url', /\/\/[^/\s:@'"]+:[^@\s/'"<$]{6,}@/],
  ['bearer token', /Bearer\s+[A-Za-z0-9._~+/-]{20,}/],
  ['64-hex value', HEX64],
  ['home path', /\/Users\/[A-Za-z]|\/home\/[A-Za-z][\w-]*\//],
  ['synced folder', /Cloud[S]torage|\bDropbox\b/i],
  // 0.15.1 (outside review 12-07): a path built from the home folder in code names your layout even with no "/Users/":
  // homedir() / os.homedir() / Path.home() / expanduser("~/…") / process.env.HOME joined with a literal
  // (join(homedir(), "workspace", …), `${homedir()}/Projects/…`, HOME + "/Projects/…"). See HOME_BUILT below for what it skips.
  ['home-built path', HOME_BUILT],
  // 0.15.1: a path to another project's .env beside this one (../other-repo/.env) names a private repo and where its secrets sit
  ['sibling .env path', /\.\.[\\/][\w.-]+[\\/]\.env\b/],
  ['private network', /\.ts\.net\b|\btailscale\b|\b(10\.\d+|192\.168|172\.(1[6-9]|2\d|3[01]))\.\d+\.\d+\b/i],
  ['machine name', /\b[\w-]+s-(Mac|MacBook)[\w-]*|(?<![\w.-])[\w-]+\.local\b(?![.\w-])/],
  ['scheduler label', /\bcom\.(?!example\b)[a-z0-9-]+\.[a-z0-9-]+-?(sync|watch|digest|agent)\b|LaunchAgents\//],
  ['email', /[A-Za-z0-9._%+-]+@(?!users\.noreply\.github\.com|example\.(com|org)|anthropic\.com)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![\w.-]*\d)/],   // the last part a word: name@1.2.3 is a version
];
// Files that must not be published whatever is inside them.
export const FORBIDDEN = /(^|\/)(\.env[^/]*|\.dev\.vars|[^/]*\.plist|[^/]*\.(pem|key|p12)|[^/]*(seed|mnemonic|wallet)[^/]*\.(txt|json|hex)|seed|[^/]*\.seed|id_(rsa|ed25519|ecdsa))$/i;

// Your terms file: one case-insensitive regex per line. A bad line is named by its number, never its text (the file is
// a list of what you are hiding), and stops the run with exit 2, as a missing file does.
export function termsFrom(file) {
  if (!file) return [];
  let raw; try { raw = fs.readFileSync(file, 'utf8'); } catch { throw Object.assign(new Error('your LEAK_TERMS file could not be read'), { usage: true }); }
  return raw.split('\n').map((s, i) => [s.trim(), i + 1]).filter(([s]) => s).map(([s, n], k) => {
    try { return [`private term ${k + 1}`, new RegExp(s, 'i')]; } catch { throw Object.assign(new Error(`line ${n} of your LEAK_TERMS file is not a valid regular expression`), { usage: true }); }
  });
}

// Every git call: paths as they are (no octal quoting), no pager, no external diff or textconv, output up to 1 GB.
// A history too large even for that stops the run (exit 2): it never counts as clean.
function gitIn(root) { return (...a) => execFileSync('git', ['-C', root, '-c', 'core.quotePath=false', '--no-pager', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 30 }); }
const tooBig = (e) => { if (e?.code === 'ENOBUFS' || /ENOBUFS|maxBuffer/i.test(String(e?.message))) throw Object.assign(new Error('the git history is too large to read in one go (over 1 GB of diff), so it was not checked'), { usage: true }); };
// Binary formats worth no text scan; anything else holding a NUL byte is read anyway (UTF-16 decoded, NULs dropped).
const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|icns|bmp|tiff?|pdf|zip|gz|tgz|bz2|xz|7z|rar|jar|woff2?|ttf|otf|eot|mp[34]|m4a|mov|webm|wav|ogg|flac|wasm|so|dylib|dll|exe|o|a|class|pyc)$/i;
export function readText(buf) {
  if (!buf.includes(0)) return buf.toString('utf8');
  if (buf[0] === 0xff && buf[1] === 0xfe) return buf.subarray(2).toString('utf16le');
  if (buf[0] === 0xfe && buf[1] === 0xff) { const b = Buffer.from(buf.subarray(2)); b.swap16(); return b.toString('utf16le'); }
  const even = buf.filter((_, i) => i % 2 === 1 && buf[i] === 0).length, half = buf.length / 2;
  if (even > half * 0.6) return buf.toString('utf16le');   // UTF-16 with no BOM: every other byte is NUL
  return buf.toString('latin1').replace(/\0/g, '');
}
// git's quoting of an unusual path in a diff header: "b/caf\303\251 \"x\".md" → b/café "x".md
function unquote(p) {
  if (!p.startsWith('"')) return p;
  const bytes = []; const s = p.slice(1, -1);
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== '\\') { bytes.push(...Buffer.from(s[i])); continue; }
    const c = s[++i];
    if (/[0-7]/.test(c)) { bytes.push(parseInt(s.slice(i, i + 3), 8)); i += 2; }
    else bytes.push({ n: 10, t: 9, r: 13, '"': 34, '\\': 92, a: 7, b: 8, f: 12, v: 11 }[c] ?? c.charCodeAt(0));
  }
  return Buffer.from(bytes).toString('utf8');
}

/** Every file on disk under root (not .git; node_modules too unless skipModules). */
export function walkFiles(root, { skipModules = true } = {}) {
  const isFile = (f) => { try { return fs.statSync(path.join(root, f)).isFile(); } catch { return false; } };   // not a folder, submodule or broken link
  const out = [];
  const walk = (d) => { for (const e of fs.readdirSync(path.join(root, d), { withFileTypes: true })) {
    if (e.name === '.git' || (skipModules && e.name === 'node_modules')) continue;
    const p = path.join(d, e.name); e.isDirectory() ? walk(p) : out.push(p);
  } };
  walk('');
  return out.filter(isFile);
}

/** Files to scan: what git would publish, or every file when the folder is not a git checkout. Files only.
 *  served: every file in the folder whatever git says (a build output is usually git-ignored, and git would list none). */
export function filesIn(root, { served = false } = {}) {
  if (served) return walkFiles(root, { skipModules: false });
  const isFile = (f) => { try { return fs.statSync(path.join(root, f)).isFile(); } catch { return false; } };   // not a folder, submodule or broken link
  let listed;
  try { listed = gitIn(root)('ls-files', '-z', '-co', '--exclude-standard').split('\0').filter(Boolean).filter(isFile); }
  catch { return walkFiles(root); }
  // 0.15.1: a git-ignored folder (a site's dist/) lists no files, which used to read as "clean · 0 file(s)". Never clean by default.
  if (!listed.length) { const n = walkFiles(root).length; if (n) throw Object.assign(new Error(`git publishes none of the ${n} file(s) in this folder (it is ignored), so nothing was checked. For a built folder that is served as it is, run again with --served`), { usage: true }); }
  // A subfolder git mostly ignores (dist/* with one file kept) is a built folder too: reading only what git lists
  // would print "clean" over files that are served. At the repo's top, ignored files are normal (node_modules, builds).
  let top = null; try { top = fs.realpathSync(gitIn(root)('rev-parse', '--show-toplevel').trim()); } catch { /* not a repo: walked above */ }
  if (top && top !== fs.realpathSync(root)) {
    const n = walkFiles(root).length;
    if (n - listed.length > listed.length) throw Object.assign(new Error(`git publishes only ${listed.length} of the ${n} file(s) in this folder (the rest is ignored), so most of it would go unchecked. For a built folder that is served as it is, run again with --served`), { usage: true });
  }
  return listed;
}

// A planted test fake can carry this marker as a comment at the end of its line ("// leak-check: fake",
// "# leak-check: fake", "<!-- leak-check: fake -->"). It counts only in a test file (a test/, tests/, __tests__/,
// spec/ or fixtures/ folder, or a selftest, .test. or .spec. file), and never for a private key or an api key: those
// are reported anyway. Every marked line is listed in the output, so a marker can't hide anything quietly.
const MARK_WORD = ['leak-check', 'fake'].join(': ');
export const FAKE_MARK = new RegExp(String.raw`(?:\/\/|#|<!--|\/\*)\s*${MARK_WORD}\s*(?:-->|\*\/)?\s*$`);
export const TEST_FILE = /(?:^|\/)(?:tests?|__tests__|spec|fixtures?)\/|(?:^|\/)[^/]*(?:selftest|self-test|\.test\.|\.spec\.|_test\.)[^/]*$/i;
const UNMARKABLE = new Set(['private key', 'api key']);

/** Scan text line by line. Returns [{ where, rule }]; marked lines in test files go to stats.marked. */
export function scanText(text, where, rules, stats = {}) {
  const hits = [], markable = TEST_FILE.test(where);
  text.split('\n').forEach((line, i) => {
    const marked = markable && FAKE_MARK.test(line);
    if (marked) (stats.marked ??= []).push(`${where}:${i + 1}`);
    for (const [rule, re] of rules) if ((!marked || UNMARKABLE.has(rule)) && re.test(line)) hits.push({ where: `${where}:${i + 1}`, rule });
  });
  return hits;
}

const marksAll = (L, { from, to }) => { for (let n = from; n <= to; n++) if (L[n - 1].trim() && !FAKE_MARK.test(L[n - 1])) return false; return true; };

// git's output, one line at a time, as it comes (no size limit). Any failure stops the run: a history that git
// could not show is never reported as clean.
function gitLines(root, args, onLine) {
  return new Promise((resolve, reject) => {
    const p = spawn('git', ['-C', root, '-c', 'core.quotePath=false', '--no-pager', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = ''; p.stderr.on('data', (d) => { if (err.length < 4000) err += d; });
    readline.createInterface({ input: p.stdout, crlfDelay: Infinity }).on('line', (l) => onLine(l.replace(/\0/g, '')));   // NULs dropped: UTF-16 text reads as its letters
    p.on('error', (e) => reject(Object.assign(new Error(`git could not be run (${e.code})`), { usage: true })));
    p.on('close', (code) => (code ? reject(Object.assign(new Error(`git could not read the history (${err.split('\n')[0].slice(0, 160) || `exit ${code}`}), so it was not checked`), { usage: true })) : resolve()));
  });
}

/** The whole check on one folder. skip: files not to scan (e.g. this script). termsFile: its dev and inode, so a link to it inside the folder is found. */
export async function check(root, { history = false, strict = false, terms = [], skip = [], termsFile = null, served = false } = {}) {
  const stats = { marked: [], markedHistory: [], since: '', shallow: false, termsInside: '', binary: 0, noCommits: false };
  const rules = [...RULES, ...terms];
  const hits = [];
  const files = filesIn(root, { served });
  const tf = termsFile ? (() => { try { const st = fs.statSync(termsFile); return `${st.dev}:${st.ino}`; } catch { return null; } })() : null;
  const scanFile = (where, text) => {
    hits.push(...scanText(text, where, rules, stats));
    if (strict) {
      const L = text.split('\n'), markable = TEST_FILE.test(where.replace(/^HEAD:/, ''));
      for (const sp of seedStream(L.map((l) => l.replace(FAKE_MARK, '')).join('\n'))) if (!(markable && marksAll(L, sp))) hits.push({ where: `${where}:${sp.from}`, rule: 'seed phrase (any layout)' });   // a marker hides a phrase only if every line of it is marked
    }
  };
  for (const f of files) {
    if (FORBIDDEN.test(f)) hits.push({ where: f, rule: 'file type that must not be published' });
    if (tf) { try { const st = fs.statSync(path.join(root, f)); if (`${st.dev}:${st.ino}` === tf) stats.termsInside = f; } catch { /* gone */ } }
    if (skip.includes(f)) continue;
    if (BINARY.test(f)) { stats.binary++; continue; }
    let buf; try { buf = fs.readFileSync(path.join(root, f)); } catch (e) { hits.push({ where: f, rule: `could not be read (${e.code}), so it was not checked` }); continue; }
    scanFile(f, readText(buf));
  }
  let git = null;
  if (served) return { files: files.length, hits, stats };   // what is served is the files; commits and history belong to the repo check
  try { git = gitIn(root); git('rev-parse', '--git-dir'); } catch {
    git = null;
    if ((history || strict) && fs.existsSync(path.join(root, '.git'))) throw Object.assign(new Error('git could not read this repository (ownership, safe.directory or a damaged .git?), so its history was not checked'), { usage: true });
  }
  if (git) {
    try { git('rev-parse', '--verify', '--quiet', 'HEAD'); } catch { stats.noCommits = true; }
  }
  if (git && !stats.noCommits) {
    // what a push sends is what is committed: a tracked file changed or deleted since the last commit is read as committed too
    let changed = []; try { changed = git('diff', '--name-only', '-z', 'HEAD').split('\0').filter(Boolean); } catch { /* none */ }
    for (const f of changed) {
      if (skip.includes(f) || BINARY.test(f)) continue;
      let buf; try { buf = execFileSync('git', ['-C', root, 'show', `HEAD:${f}`], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1 << 29 }); } catch { continue; }
      scanFile(`HEAD:${f}`, readText(buf));
    }
    const ids = new Set();
    await gitLines(root, ['log', '--all', '--format=%ae%n%ce'], (l) => { if (l) ids.add(l); });
    for (const e of ids) if (!/@users\.noreply\.github\.com$/.test(e)) hits.push({ where: 'git history', rule: 'a commit author or committer is not a GitHub noreply address' });
    // Strict without --history reads every commit on every branch and tag that isn't in the version tag before this
    // commit (so a release tagged at HEAD, and unmerged branches, are read in full); with --history, every commit.
    let range = ['--all'];
    try { stats.shallow = git('rev-parse', '--is-shallow-repository').trim() === 'true'; } catch { /* old git */ }
    if (strict && !history) {
      try {
        git('rev-parse', '--verify', '--quiet', 'HEAD^');
        const tag = git('describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*', '--match', '[0-9]*', '--match', '*@[0-9]*', '--match', '*@v[0-9]*', 'HEAD^').trim();   // the nearest one, by history
        if (tag && VERSION_TAG.test(tag)) { range = ['--all', '--not', tag]; stats.since = tag; }
      } catch { /* the first commit, or no tag */ }
    }
    if (history || strict) {
      const exclude = ['--', '.', ...BINARY.source.match(/\(([^)]*)\)/)[1].split('|').flatMap((e) => (e.includes('?') ? [e.replace(/(.)\?/, '$1'), e.replace(/(.)\?/, '')] : [e])).map((e) => `:(exclude,icase)*.${e}`)];
      // Read as a stream and parsed by state: "commit", then per file "diff --git" and its header (---/+++) up to the
      // first "@@"; inside a hunk every line is content (+ added, - removed), whatever it starts with after that sign.
      let commit = '?', file = '?', state = 'none', added = [];
      const flush = () => {   // added: [{ text, marked }]; a phrase is hidden only if every line of it is marked
        if (strict && added.length && seedStream(added.map((a) => a.text.replace(FAKE_MARK, '')).join('\n')).some((sp) => added.slice(sp.from - 1, sp.to).some((a) => a.text.trim() && !a.marked))) hits.push({ where: `history ${commit} ${file}`, rule: 'seed phrase (any layout)' });
        added = [];
      };
      const onLine = (line) => {
        if (state === 'hunk' && /^[-+ \\]/.test(line)) {
          if (line[0] !== '+' || skip.includes(file)) return;
          const text = line.slice(1), marked = TEST_FILE.test(file) && FAKE_MARK.test(text);
          if (marked) stats.markedHistory.push(`history ${commit} ${file}`);   // every marked line ever added is listed
          added.push({ text, marked });
          for (const [rule, re] of rules) if ((!marked || UNMARKABLE.has(rule)) && re.test(text)) hits.push({ where: `history ${commit} ${file}`, rule });
          return;
        }
        if (line.startsWith('commit ')) { flush(); commit = line.slice(7); state = 'none'; return; }
        if (line.startsWith('diff --git ')) { flush(); state = 'header'; file = '?'; return; }
        if (state === 'header' && line.startsWith('+++ ')) { const q = unquote(line.slice(4).replace(/\t$/, '')); file = q === '/dev/null' ? q : q.replace(/^b\//, ''); return; }
        if (line.startsWith('@@')) { state = 'hunk'; return; }
      };
      // --text and --no-textconv: a .gitattributes "binary" or "-diff" line can't hide a file's history;
      // --diff-merges=first-parent: lines that only a merge (a conflict fix) added are read too
      await gitLines(root, ['log', '-p', '--text', '--no-textconv', '--no-ext-diff', '--diff-merges=first-parent', ...range, '--format=commit %h', '--no-color', '--unified=0', ...exclude], onLine);
      flush();
      const names = new Set();
      await gitLines(root, ['log', ...range, '--diff-merges=first-parent', '--name-only', '--format='], (l) => { if (l) names.add(l); });
      for (const f of names) if (FORBIDDEN.test(f)) hits.push({ where: `history ${f}`, rule: 'file type that must not be published (in an old commit)' });
    }
  }
  return { files: files.length, hits, stats };
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const history = args.includes('--history'), served = args.includes('--served');
  const pos = args.filter((a) => !a.startsWith('--'));
  if (args.some((a) => a.startsWith('--') && !['--history', '--strict', '--served'].includes(a)) || pos.length > 1) { console.log('usage: leak-check.mjs [folder] [--history] [--strict] | leak-check.mjs <built folder> --served'); process.exit(2); }
  if (served && (history || args.includes('--strict') || !pos.length)) { console.log('usage: --served takes a folder and no --history or --strict (a built folder has no history of its own)'); process.exit(2); }
  const root = path.resolve(pos[0] ?? '.');
  if (!fs.existsSync(root)) { console.log(`no folder ${pos[0]}`); process.exit(2); }
  const why = served ? '' : strictReason(root, { flag: args.includes('--strict') });
  if (why) console.log(`strict mode (${why}): history, seed phrases in any layout`);
  let terms; try { terms = termsFrom(process.env.LEAK_TERMS); } catch (e) { console.log(`error: ${e.message}`); process.exit(2); }
  const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
  const fold = (p) => (process.platform === 'darwin' || process.platform === 'win32' ? p.toLowerCase() : p);   // case-blind file systems
  if (process.env.LEAK_TERMS && fold(real(process.env.LEAK_TERMS)).startsWith(fold(real(root)) + path.sep)) {
    if (why) { console.log('error: your LEAK_TERMS file is inside the folder you are checking; strict mode stops here. Move it out'); process.exit(2); }
    console.log('warning: your LEAK_TERMS file is inside the folder you are checking; move it out');
  }
  // this script and its word list hold rule text and BIP39 words by design
  const own = [fileURLToPath(import.meta.url), fileURLToPath(new URL('./bip39-english.mjs', import.meta.url))].map((f) => path.relative(root, f)).filter((f) => !f.startsWith('..'));
  let res; try { res = await check(root, { history, strict: !!why, terms, skip: own, termsFile: process.env.LEAK_TERMS || null, served }); } catch (e) { if (!e.usage) throw e; console.log(`error: ${e.message}`); process.exit(2); }
  const { files, hits, stats } = res;
  if (stats.termsInside) { console.log(`${why ? 'error' : 'warning'}: your LEAK_TERMS file is also in the folder you are checking (as ${stats.termsInside}, a link to it)${why ? '; strict mode stops here' : ''}. Move it out`); if (why) process.exit(2); }
  if (why && stats.shallow) { console.log('error: this is a shallow clone, so strict mode can\'t read the history. Fetch it all (git fetch --unshallow, or fetch-depth: 0 in CI) and run again'); process.exit(2); }
  if (history && stats.shallow) console.log('warning: this is a shallow clone, so --history sees only the commits it has; fetch it all (git fetch --unshallow, or fetch-depth: 0 in CI) for the whole history');
  const mh = [...new Set(stats.markedHistory)];
  for (const m of [...stats.marked, ...mh]) console.log(`${m}: marked as a test fake, not checked (keys are checked anyway)`);
  const seen = new Set();
  for (const h of hits) { const k = `${h.where}: ${h.rule}`; if (!seen.has(k)) { seen.add(k); console.log(k); } }
  const hist = history ? ' + history' : why ? ` + history${stats.since ? ` since ${stats.since}` : ''}` : '';
  if (served && !files) { console.log('error: the folder holds no files, so nothing was checked'); process.exit(2); }
  console.log(`\nleak-check: ${seen.size ? `${seen.size} finding(s)` : 'clean'} · ${files} file(s)${served ? ' served' : ''}${hist}${why ? ' · strict' : ''}${terms.length ? ` · ${terms.length} private term(s)` : ''}${stats.marked.length ? ` · ${stats.marked.length} line(s) marked as test fakes` : ''}${mh.length ? ` · ${new Set(mh.map((m) => m.split(' ')[1])).size} commit(s) added marked lines` : ''}${stats.binary ? ` · ${stats.binary} image, font or archive file(s) not read` : ''}`);
  process.exit(seen.size ? 1 : 0);
}
