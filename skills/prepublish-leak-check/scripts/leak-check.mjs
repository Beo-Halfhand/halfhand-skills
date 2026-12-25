#!/usr/bin/env node
// leak-check.mjs: look for secrets and setup details in a folder before it leaves the machine.
// The same rules run in this repo's CI (tools/check.mjs imports them from here).
//
//   node leak-check.mjs [folder]            files git would publish (tracked + untracked, not ignored), or every file if not a repo
//   node leak-check.mjs [folder] --history  also every line ever added in the git history (all branches)
//   node leak-check.mjs [folder] --strict   release mode: history too, seed phrases in any layout
//   node leak-check.mjs <folder> --served   a built folder as it will be served (dist/, a bundle): every file in it, git ignored
//                                           or not, and no git checks. Use it on the output of a site's build, not its repo.
//                                           Also there: text written in codes (&#64;, %40, \u002F), source maps, .gz and .br copies,
//                                           names of files and folders, backups, a .git folder, links that lead out of the folder
//     --min-files <n>                       with --served: fewer files than this is a broken build (exit 2), never clean
//     --allow <file>                        with --served: what you publish on purpose, as exact text (readAllow below)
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
import zlib from 'node:zlib';
import { createHash } from 'node:crypto';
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
export function seedStream(text, isPhrase = (run) => run.length >= 12 && seedLike(run.join(' '))) {
  const t = String(text).replace(/<\/?[A-Za-z][^<>\n]{0,40}>/g, ' ').replace(/\\[nrt]/g, ' ');
  const spans = [], re = /[A-Za-z]+/g;
  let run = [], from = 0, to = 0, line = 1, last = 0, m;
  const end = () => { if (isPhrase(run)) spans.push({ from, to }); run = []; };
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

// ---------- a built folder, as it is served (--served)
// A build doesn't only copy text. It writes characters as codes, keeps the whole source inside a source map, puts a compressed
// copy next to a file, and carries along whatever lay in the folder. A visitor's browser, or a curious visitor, undoes all of that.
// Seed phrases in any layout, in a served folder. A page is full of words that are on the BIP39 list too ("content", "width",
// "device", "initial"), and a wallet's bundle holds the whole list, so here 12 to 24 words in a row must also pass the checksum
// every BIP39 phrase carries: a real one always does, 15 of 16 chance runs don't. (Electrum's own phrases have another checksum:
// those are found only when they stand in one line, by the "seed phrase" rule.) HTML tags are looked at apart from the text.
const WORD_AT = new Map([...BIP39].map((w, i) => [w, i.toString(2).padStart(11, '0')]));
const checksumFits = (words) => {
  const bits = words.map((w) => WORD_AT.get(w)).join(''), cut = words.length * 11 - words.length / 3;
  const sum = createHash('sha256').update(Buffer.from(bits.slice(0, cut).match(/.{8}/g).map((x) => parseInt(x, 2)))).digest()[0].toString(2).padStart(8, '0');
  return sum.startsWith(bits.slice(cut));
};
const realPhrase = (run) => {
  for (const n of [12, 15, 18, 21, 24]) for (let i = 0; i + n <= run.length; i++) { const w = run.slice(i, i + n); if (seedLike(w.join(' ')) && !w.every((x, k) => !k || x > w[k - 1]) && checksumFits(w)) return true; }   // words in alphabetical order are a piece of the list itself
  return false;
};
// Built data often names each word: {"word":"…"}, "Word 1: …". Such a label can be on the list itself, so it is taken out: once
// by its colon, and once as the word that comes back every time.
const LABEL = /["']?[A-Za-z_$][\w$-]{0,30}["']?(?:\s+#?\d{1,2})?\s*[:=]/g;
const phraseIn = (run) => {
  if (realPhrase(run)) return true;
  if (run.length < 22) return false;
  const n = new Map(); for (const w of run) n.set(w, (n.get(w) ?? 0) + 1);
  const rest = run.filter((w) => n.get(w) < 11);
  return rest.length >= 12 && rest.length < run.length && realPhrase(rest);
};
const phraseLines = (text) => { const out = seedStream(text, phraseIn).map((x) => x.from); if (!out.length) { const t = text.replace(LABEL, (m) => m.replace(/[^\n]/g, ' ')); if (t !== text) out.push(...seedStream(t, phraseIn).map((x) => x.from)); } return out; };
const TAG = /<\/?[A-Za-z][\w:-]*(?:\s+[\w:@.-]+(?:\s*=\s*(?:"[^"<]*"|'[^'<]*'|[^\s"'<>=]+))?)*\s*\/?>/g;
/** The lines (1, 2, …) where a phrase starts, in a page's text or inside one attribute of a tag. */
function servedPhrases(text) {
  const at = phraseLines(text.replace(TAG, (m) => m.replace(/[^\n]/g, ' ')));
  for (const m of text.matchAll(TAG)) for (const v of m[0].matchAll(/"[^"]{40,}"|'[^']{40,}'/g)) if (phraseLines(v[0]).length) at.push(text.slice(0, m.index + v.index).split('\n').length);
  return at;
}
const INVISIBLE = /\p{Cf}/gu, ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ', commat: '@', sol: '/', bsol: '\\', colon: ':', period: '.', comma: ',', lowbar: '_', equals: '=', num: '#', percnt: '%', plus: '+', dash: '-', hyphen: '-', shy: '', zwj: '', zwnj: '', tab: ' ', newline: ' ', nobreak: '', zerowidthspace: '' };
const char = (m, c) => (c > 0x10ffff ? m : c < 32 ? ' ' : String.fromCodePoint(c));
/** One line as a reader gets it: HTML character codes, \u, \x and CSS escapes, escaped quotes, slashes and line ends, %-codes; invisible characters dropped. */
export function decoded(line) {
  return line
    .replace(/&#x0*([0-9a-f]{1,6});?/gi, (m, h) => char(m, parseInt(h, 16))).replace(/&#0*(\d{1,7});?/g, (m, d) => char(m, Number(d)))
    .replace(/&([a-z]{2,16});/gi, (m, n) => ENTITY[n.toLowerCase()] ?? m)
    .replace(/\\u\{0*([0-9a-f]{1,6})\}|\\u([0-9a-f]{4})|\\x([0-9a-f]{2})/gi, (m, b, u, x) => char(m, parseInt(b ?? u ?? x, 16)))
    .replace(/\\0{0,4}([2-7][0-9a-f])(?![0-9a-f]) ?/gi, (m, h) => char(m, parseInt(h, 16)))   // CSS: \40 is @
    .replace(/\\(?:[nrtbfv]|0(?!\d))/g, ' ').replace(/\\(["'/])/g, '$1')                                    // a line end written in a string separates words
    .replace(/(?:%[0-9a-f]{2})+/gi, (m) => { try { return decodeURIComponent(m).replace(/[\r\n]/g, ' '); } catch { return m; } })
    .replace(INVISIBLE, '').replace(/[\u00a0\u2000-\u200a\u202f]/g, ' ');
}
// Three rules take four times as long on a run of letters twice as long, and one small .gz can hold a run of millions. So on a
// line with such a run, those three (and only those) look at pieces that overlap, cut where a word ends. NEEDS: a piece without
// this can't match, which is quick to see. Every other rule, and your own terms, always get the whole line.
const RUN = /[\w.%+-]{2000}/, NEEDS = { email: /@/, 'machine name': /s-Mac|\.local/i, 'secret assignment': /[=:]/ };
const PIECE = 4096, OVER = 512, CUT = /[\s"'`,;<>(){}|]/;
export function pieces(line) {
  if (line.length <= PIECE * 2 || !RUN.test(line)) return [line];
  const out = []; let s = 0;
  for (;;) {
    let e = Math.min(s + PIECE, line.length);
    if (e < line.length) { let k = e; while (k > e - 1024 && !CUT.test(line[k])) k--; if (k > e - 1024) e = k + 1; }
    out.push(line.slice(s, e)); if (e >= line.length) return out;
    let k = e - OVER; while (k > e - 1536 && !CUT.test(line[k - 1])) k--; s = k > e - 1536 ? k : e - OVER;
  }
}
/** A line without its accents: é → e, ł → l. A name in your terms file is found however the page spells it. */
export const bare = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/[łŁøØđĐıßæÆœŒ]/g, (c) => ({ ł: 'l', Ł: 'L', ø: 'o', Ø: 'O', đ: 'd', Đ: 'D', ı: 'i', ß: 'ss', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE' })[c]);
export const BACKUP = /(?:^|\/)(?:[^/]*\.(?:bak\d*(?:[-._][^/]*)?|(?:orig|old|save)\d*(?:[-._]\d[^/]*)?|sw[a-p])|[^/]*~|\.DS_Store|Thumbs\.db)$|\.(?:bak|orig|old)\//i;
const VCS = /^\.(?:git|svn|hg)$/;
const SERVED_BINARY = /\.(?:zst|prover|verifier|bzkir|docx|xlsx|pptx|odt|ods|odp|epub|apk|ipa)$/i;   // + zstd, offices' zipped files, and the key and circuit files a Midnight page serves; only when the content is binary too
const PACKED = /\.(?:gz|br|svgz)$/i, UNPACK_MAX = 1 << 26;

/** Everything in a served folder: files (dot-folders and node_modules too), links that lead out of it, version-control folders. */
export function walkServed(root) {
  const files = [], links = [], vcs = [], names = [], shut = [], top = fs.realpathSync(root);
  const inside = (p) => { try { const t = fs.realpathSync(path.join(root, p)); return t === top || t.startsWith(top + path.sep); } catch { return false; } };
  const walk = (d) => { let list; try { list = fs.readdirSync(path.join(root, d), { withFileTypes: true }); } catch { shut.push(d); return; } for (const e of list) {
    const p = d ? `${d}/${e.name}` : e.name;
    if (VCS.test(e.name)) vcs.push(p);
    else if (e.isSymbolicLink()) {   // one that stays inside is served under its own name, so it is checked under that name
      if (!inside(p)) links.push(p); else if (fs.statSync(path.join(root, p)).isFile()) files.push(p); else names.push(`${p}/`);
    }
    else if (e.isDirectory()) walk(p); else if (e.isFile()) files.push(p);
  } };
  walk('');
  return { files, links, vcs, names, shut };
}

// The allow file: a JSON list of what a site shows on purpose, such as its contact address. One entry:
//   { "file": "contact.html", "rule": "email", "strings": ["hello@…"], "why": "our public address" }
// "file" is one file, or a folder ending in "/". A line passes only if the rule stops matching once those exact strings are cut
// out, each where it stands alone. "strings": "any" is for "64-hex value" only (a data file full of transaction hashes). Keys,
// seed phrases, passwords, tokens and your private terms can't be allowed. The entry names a rule, never a pattern.
const ALLOWABLE = ['email', '64-hex value', 'home path', 'home-built path', 'synced folder', 'sibling .env path', 'private network', 'machine name', 'scheduler label'];
export function readAllow(file) {
  const no = (m) => { throw Object.assign(new Error(`the allow file ${m}`), { usage: true }); };
  let list; try { list = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { no(e.code ? `could not be read (${e.code})` : 'is not JSON'); }
  if (!Array.isArray(list)) no('must be a list: [{ "file", "rule", "strings", "why" }]');
  return list.map((a, i) => {
    const w = `entry ${i + 1}`;
    if (!a || typeof a !== 'object') no(`${w}: must be an object`);
    for (const k of Object.keys(a)) if (!['file', 'rule', 'strings', 'why'].includes(k)) no(`${w}: unknown field "${k}"`);
    for (const k of ['file', 'why']) if (typeof a[k] !== 'string' || !a[k].trim()) no(`${w}: "${k}" is missing`);
    if (!ALLOWABLE.includes(a.rule)) no(`${w}: "rule" must be one of: ${ALLOWABLE.join(', ')}. Nothing else can be allowed`);
    if (a.strings === 'any' ? a.rule !== '64-hex value' : !(Array.isArray(a.strings) && a.strings.length && a.strings.every((x) => typeof x === 'string' && x.length >= 5))) no(`${w}: "strings" must list the exact text, 5 characters or more each ("any" is for "64-hex value" only)`);
    return { ...a, n: i + 1, at: new Set() };
  });
}
// "Alone": nothing before or after it that would make it a longer address. For a path or a host, a longer path is another one too.
const LONGER = { email: '', '64-hex value': '', 'home-built path': '|["\'`]?\\s*(?:[/\\\\]|[,+]\\s*["\'`])', 'synced folder': '|\\s*[/\\\\]|\\s\\(' };
const cutAlone = (rule) => (line, s) => line.replace(new RegExp(`(?<![A-Za-z0-9._%+-])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![A-Za-z0-9_%+-]|\\.[A-Za-z0-9]${LONGER[rule] ?? '|[/\\\\]'})`, 'g'), ' ');
const allows = (allow, rel, rule, re, line, at) => allow.some((a) => {
  if (a.rule !== rule || !(a.file === rel || (a.file.endsWith('/') && rel.startsWith(a.file)))) return false;
  if (a.strings !== 'any' && re.test(a.strings.reduce(cutAlone(rule), line))) return false;
  a.at.add(at); return true;
});

/** The sources a source map carries: [{ name, text }], or null when this isn't one. */
function mapSources(text) {
  let m; try { m = JSON.parse(text.replace(/^\uFEFF/, '').replace(/^\)\]\}'[^\n]*\n/, '')); } catch { return null; }
  const maps = Array.isArray(m?.sections) ? m.sections.map((x) => x?.map) : [m];
  if (!maps.some((x) => Array.isArray(x?.sources))) return null;
  return maps.flatMap((x) => (Array.isArray(x?.sourcesContent) ? x.sourcesContent : []).map((t, i) => ({ name: String(x.sources?.[i] ?? `source ${i + 1}`), text: t }))).filter((x) => typeof x.text === 'string');
}
const INLINE_MAP = /sourceMappingURL=data:application\/json[^,\s]{0,100}?(?:;base64,([A-Za-z0-9+/=]+)|,((?:%7B|\{)(?:(?!\*\/)[^\s"])+))/gi;   // not one that code puts together: `…;base64,${x}`
const inlineMap = (b64, codes) => {
  const read = (c) => { try { return mapSources(b64 ? Buffer.from(b64, 'base64').toString('utf8') : decodeURIComponent(c)); } catch { return null; } };
  return read(codes) ?? (b64 ? null : read(codes.replace(/^([^]*(?:%7D|\})).*$/i, '$1')));   // the code after a map in a string: up to its last bracket
};
const LIKE_A_MAP = /"mappings"\s*:/;

/** The check on a built folder. The test-fake marker counts for nothing here: what is served is never a test file. */
export function checkServed(root, { terms = [], allow = [], minFiles = 1, skip = [], termsFile = null } = {}) {
  const { files, links, vcs, names, shut } = walkServed(root), rules = [...RULES, ...terms], hits = [];
  const bareTerms = terms.map(([n, re]) => { try { return [n, new RegExp(bare(re.source), 'i')]; } catch { return [n, re]; } });
  const stats = { marked: [], markedHistory: [], since: '', shallow: false, termsInside: '', binary: 0, unread: [], noCommits: false, allowed: 0 }, passed = new Set();
  const stop = (m) => { throw Object.assign(new Error(m), { usage: true }); };
  if (termsFile && !terms.length) stop('your LEAK_TERMS file has no terms in it, so your names would not be looked for');
  const full = files.filter((f) => { try { return fs.statSync(path.join(root, f)).size > 0; } catch { return true; } }).length, none = files.length - full;
  if (full < minFiles && files.length + links.length + vcs.length) stop(`${files.length} file(s) in this folder${none ? `, ${none} of them empty` : ''}, fewer than the ${minFiles} expected: the build looks broken, so nothing was passed`);
  for (const l of links) hits.push({ where: l, rule: 'link that leads out of the served folder (what it points to was not read)' });
  for (const v of vcs) hits.push({ where: v, rule: 'version-control folder (it holds every old version of your files)' });
  for (const d of shut) hits.push({ where: `${d}/`, rule: 'folder that could not be read, so it was not checked' });
  const nameHits = (f) => { for (const [k, [n, re]] of terms.entries()) if (re.test(f) || bareTerms[k][1].test(bare(decoded(f)))) hits.push({ where: f, rule: `${n} in a file or folder name` }); };
  for (const n of names) { nameHits(n); if (BACKUP.test(n)) hits.push({ where: n, rule: 'backup or system file (an old copy, or a list of file names)' }); }
  const id = (f) => { try { const st = fs.statSync(f); return `${st.dev}:${st.ino}`; } catch { return null; } }, tf = termsFile ? id(termsFile) : null;
  const scan = (rel, where, text) => {
    const lines = text.split('\n');
    lines.forEach((line, i) => {
      const plain = decoded(line), at = `${where}:${i + 1}`, raw = [line], read = plain === line ? null : [plain], cutRaw = pieces(line), cutRead = read && pieces(plain);
      const look = (rule, re, list, tag) => {
        const need = NEEDS[rule], hit = list.filter((p) => (!need || need.test(p)) && re.test(p)); if (!hit.length) return false;
        if (hit.every((p) => allows(allow, rel, rule, re, p, at))) { passed.add(`${at} ${rule}`); return false; }
        hits.push({ where: at, rule: rule + tag }); return true;
      };
      for (const [rule, re] of rules) { const slow = rule in NEEDS; if (!look(rule, re, slow ? cutRaw : raw, '') && read) look(rule, re, slow ? cutRead : read, ' (encoded)'); }
      const odd = /[^\x00-\x7f]/.test(plain), b = odd ? [bare(plain)] : read ?? raw, has = (re, list) => list?.some((p) => re.test(p));
      terms.forEach(([n, re], k) => { if ((odd || bareTerms[k][1].source !== re.source) && !has(re, raw) && !has(re, read) && has(bareTerms[k][1], b)) hits.push({ where: at, rule: `${n} (accents aside)` }); });
    });
    for (const n of servedPhrases(lines.map(decoded).join('\n'))) hits.push({ where: `${where}:${n}`, rule: 'seed phrase (any layout)' });
  };
  const sources = (rel, where, list) => { list.forEach((x, i) => {   // a source's own path can hold a home folder or a name: then it is a finding, and is not printed
    const own = rules.find(([, re]) => re.test(x.name) || re.test(decoded(x.name))) ?? terms.find((t, k) => bareTerms[k][1].test(bare(decoded(x.name)))) ?? (servedPhrases(decoded(x.name)).length ? ['seed phrase'] : undefined);
    if (own?.[1] && allows(allow, rel, own[0], own[1], x.name, `${where} > ${i + 1}`)) passed.add(`${where} > ${i + 1}`);
    else if (own) hits.push({ where: `${where} > source ${i + 1}`, rule: `${own[0]} in the path of a source` });
    scan(rel, `${where} > ${own ? `source ${i + 1}` : x.name.replace(/[^\x20-\x7e]/g, '?').slice(0, 200)}`, x.text);
  }); };
  for (const f of files) {
    if (FORBIDDEN.test(f)) hits.push({ where: f, rule: 'file type that must not be published' });
    if (BACKUP.test(f)) hits.push({ where: f, rule: 'backup or system file (an old copy, or a list of file names)' });
    nameHits(f);
    if (tf && id(path.join(root, f)) === tf) stats.termsInside = f;
    if (skip.includes(f)) continue;
    const packed = PACKED.test(f), inner = f.replace(PACKED, '');
    if (BINARY.test(inner)) { stats.binary++; stats.unread.push(f); continue; }
    let buf; try { buf = fs.readFileSync(path.join(root, f)); if (packed) buf = (/\.br$/i.test(f) ? zlib.brotliDecompressSync : zlib.gunzipSync)(buf, { maxOutputLength: UNPACK_MAX }); } catch (e) { hits.push({ where: f, rule: `could not be ${packed ? 'unpacked' : 'read'} (${e.code ?? 'damaged'}), so it was not checked` }); continue; }
    if (SERVED_BINARY.test(inner) && buf.includes(0)) { stats.binary++; stats.unread.push(f); continue; }
    const text = readText(buf), carried = LIKE_A_MAP.test(text) || /\.map$/i.test(inner) ? mapSources(text) : null;
    if (!carried && /\.map$/i.test(inner) && LIKE_A_MAP.test(text)) hits.push({ where: f, rule: 'source map that could not be read, so what it carries was not checked' });
    scan(f, f, text);
    if (carried) sources(f, f, carried);
    for (const m of text.matchAll(INLINE_MAP)) { const got = inlineMap(m[1], m[2]); if (got) sources(f, `${f} (source map inside)`, got); else hits.push({ where: f, rule: 'source map inside that could not be read, so it was not checked' }); }
  }
  stats.allowed = passed.size;
  return { files: files.length, hits, stats };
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

/** Files to scan: what git would publish, or every file when the folder is not a git checkout. Files only. */
export function filesIn(root) {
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
export async function check(root, { history = false, strict = false, terms = [], skip = [], termsFile = null, served = false, allow = [], minFiles = 1 } = {}) {
  if (served) return checkServed(root, { terms, allow, minFiles, skip, termsFile });   // what is served is the files; commits and history belong to the repo check
  const stats = { marked: [], markedHistory: [], since: '', shallow: false, termsInside: '', binary: 0, noCommits: false };
  const rules = [...RULES, ...terms];
  const hits = [];
  const files = filesIn(root);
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
  try { git = gitIn(root); git('rev-parse', '--git-dir'); } catch {
    git = null;
    let up = path.resolve(root), inRepo = false; for (;;) { if (fs.existsSync(path.join(up, '.git'))) { inRepo = true; break; } const p = path.dirname(up); if (p === up) break; up = p; }   // a folder inside a repo has its history too
    stats.noRepo = true;
    if ((history || strict) && inRepo) throw Object.assign(new Error('git could not read this repository (ownership, safe.directory or a damaged .git?), so its history was not checked'), { usage: true });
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
  const usage = (m) => { console.log(`${m ? `${m}\n` : ''}usage: leak-check.mjs [folder] [--history] [--strict] | leak-check.mjs <built folder> --served [--min-files <n>] [--allow <file>]`); process.exit(2); };
  const args = process.argv.slice(2).flatMap((a) => { const m = /^(--min-files|--allow)=(.*)$/.exec(a); return m ? [m[1], m[2]] : [a]; }), opt = {};
  for (const k of ['--min-files', '--allow']) { const i = args.indexOf(k); if (i < 0) continue; const v = args[i + 1]; if (!v || v.startsWith('--')) usage(`${k} needs a value`); opt[k] = v; args.splice(i, 2); if (args.includes(k)) usage(`${k} is there twice`); }
  const history = args.includes('--history'), served = args.includes('--served');
  const pos = args.filter((a) => !a.startsWith('--'));
  if (args.some((a) => a.startsWith('--') && !['--history', '--strict', '--served'].includes(a)) || pos.length > 1) usage();
  if (!served && Object.keys(opt).length) usage(`${Object.keys(opt).join(' and ')} go with --served only`);
  if (opt['--min-files'] && !/^[1-9]\d*$/.test(opt['--min-files'])) usage('--min-files needs a whole number above 0');
  if (served && (history || args.includes('--strict') || !pos.length)) { console.log('usage: --served takes a folder and no --history or --strict (a built folder has no history of its own)'); process.exit(2); }
  const root = path.resolve(pos[0] ?? '.');
  if (!fs.existsSync(root)) { console.log(`no folder ${pos[0]}`); process.exit(2); }
  if (served && !fs.statSync(root).isDirectory()) { console.log(`${pos[0]} is a file: --served takes the folder a build made`); process.exit(2); }
  const why = served ? '' : strictReason(root, { flag: args.includes('--strict') });
  if (why) console.log(`strict mode (${why}): history, seed phrases in any layout`);
  let terms; try { terms = termsFrom(process.env.LEAK_TERMS); } catch (e) { console.log(`error: ${e.message}`); process.exit(2); }
  let allow = []; try { if (opt['--allow']) allow = readAllow(opt['--allow']); } catch (e) { if (!e.usage) throw e; console.log(`error: ${e.message}`); process.exit(2); }
  const real = (p) => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
  const fold = (p) => (process.platform === 'darwin' || process.platform === 'win32' ? p.toLowerCase() : p);   // case-blind file systems
  if (process.env.LEAK_TERMS && fold(real(process.env.LEAK_TERMS)).startsWith(fold(real(root)) + path.sep)) {
    if (served) { console.log('error: your LEAK_TERMS file is inside the folder that is served, so it would be published. Move it out'); process.exit(2); }
    if (why) { console.log('error: your LEAK_TERMS file is inside the folder you are checking; strict mode stops here. Move it out'); process.exit(2); }
    console.log('warning: your LEAK_TERMS file is inside the folder you are checking; move it out');
  }
  if (opt['--allow'] && fold(real(opt['--allow'])).startsWith(fold(real(root)) + path.sep)) { console.log('error: the allow file is inside the folder that is served, so it would be published. Move it out'); process.exit(2); }
  // this script and its word list hold rule text and BIP39 words by design
  const own = [fileURLToPath(import.meta.url), fileURLToPath(new URL('./bip39-english.mjs', import.meta.url))].map((f) => path.relative(root, f)).filter((f) => !f.startsWith('..'));
  let res; try { res = await check(root, { history, strict: !!why, terms, skip: own, termsFile: process.env.LEAK_TERMS || null, served, allow, minFiles: Number(opt['--min-files'] ?? 1) }); } catch (e) { if (!e.usage) throw e; console.log(`error: ${e.message}`); process.exit(2); }
  const { files, hits, stats } = res;
  if (served && stats.termsInside) { console.log(`error: your LEAK_TERMS file is also in the folder that is served (as ${stats.termsInside}, a link to it), so it would be published. Move it out`); process.exit(2); }
  if (stats.termsInside) { console.log(`${why ? 'error' : 'warning'}: your LEAK_TERMS file is also in the folder you are checking (as ${stats.termsInside}, a link to it)${why ? '; strict mode stops here' : ''}. Move it out`); if (why) process.exit(2); }
  if (why && stats.shallow) { console.log('error: this is a shallow clone, so strict mode can\'t read the history. Fetch it all (git fetch --unshallow, or fetch-depth: 0 in CI) and run again'); process.exit(2); }
  if (history && stats.shallow) console.log('warning: this is a shallow clone, so --history sees only the commits it has; fetch it all (git fetch --unshallow, or fetch-depth: 0 in CI) for the whole history');
  const mh = [...new Set(stats.markedHistory)];
  for (const m of [...stats.marked, ...mh]) console.log(`${m}: marked as a test fake, not checked (keys are checked anyway)`);
  const seen = new Set();
  for (const h of hits) { const k = `${h.where}: ${h.rule}`; if (!seen.has(k)) { seen.add(k); console.log(k); } }
  const hist = stats.noRepo && (history || why) ? ' · this is no git repository, so there was no history to read' : history ? ' + history' : why ? ` + history${stats.since ? ` since ${stats.since}` : ''}` : '';
  for (const a of allow) console.log(a.at.size ? `allowed: ${a.file}: ${a.rule}, on ${a.at.size} line(s) (${a.why})` : `allow entry ${a.n} (${a.file}: ${a.rule}) matched nothing: take it out, or check its text (a line that holds more of its kind than you allowed is not let through)`);
  if (stats.unread?.length) console.log(`not read, look at them yourself: ${stats.unread.slice(0, 12).map((f) => f.replace(/[\x00-\x1f]/g, '?')).join(', ')}${stats.unread.length > 12 ? ` and ${stats.unread.length - 12} more` : ''}`);
  if (served && !files && !seen.size) { console.log('error: the folder holds no files, so nothing was checked'); process.exit(2); }
  console.log(`\nleak-check: ${seen.size ? `${seen.size} finding(s)` : 'clean'} · ${files} file(s)${served ? ' served' : ''}${hist}${why ? ' · strict' : ''}${terms.length ? ` · ${terms.length} private term(s)` : served ? ' · no private terms given, so your names were not looked for' : ''}${stats.marked.length ? ` · ${stats.marked.length} line(s) marked as test fakes` : ''}${mh.length ? ` · ${new Set(mh.map((m) => m.split(' ')[1])).size} commit(s) added marked lines` : ''}${stats.binary ? ` · ${stats.binary} image, font or archive file(s) not read` : ''}${stats.allowed ? ` · ${stats.allowed} allowed by you` : ''}`);
  process.exit(seen.size ? 1 : 0);
}
