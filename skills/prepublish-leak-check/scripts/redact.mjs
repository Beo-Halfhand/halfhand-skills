// redact.mjs: the one list of masking rules. Everything in safe-logs uses it: mask-stdio.mjs (inside a Node
// process), mask-pipe.mjs (any program's output, a log file, a terminal mirror) and redactDeep (objects).
// Pure JavaScript, no dependencies, no I/O except loadExtra() reading the file you name.
//
// What gets masked, in this order (the name of each rule is what --explain and the docs call it):
//   private-key   PEM blocks (-----BEGIN … PRIVATE KEY----- to END), every line of them
//   url-password  scheme://user:<password>@host
//   url-query     ?key=VALUE for names that mean a secret, and any query value 16+ characters long
//                 (percent-encoded forms too: %3Fproject_id%3D…)
//   name-value    NAME=value, NAME: value, "NAME": "value" when NAME says secret (token, password, api_key, …)
//   auth-header   Bearer / Basic / Token + 16 or more characters
//   known-shape   key formats with a known prefix (AI providers, code hosts, cloud, chat, payments), JSON web
//                 tokens, 64 hex digits (private keys, seeds), network-prefixed project ids (preprod + 32 …)
//   exact         values you name (secrets from your environment): masked wherever they appear
//   extra         your own regular expressions (host names, account ids): one per line in a file
//   seed-words    12 to 24 short lower-case words in a row, at least 10 different: what a recovery phrase looks like
//   home-path     /Users/<name>, /home/<name>, C:\Users\<name> become ~ (whose machine this is)
//   catch-all     any 24+ character run of letters, digits, _ and - with an upper-case letter, a lower-case
//                 letter and a digit (turn off with generic: false)
// Kept: host names and paths of URLs, short ids, git hashes, UUIDs, numbers, ordinary words.
//
// Terminal colours: a line with nothing to mask comes back byte for byte, colours included. A line that has
// something to mask is matched with its escape codes removed (so a key split by a colour code is still caught)
// and comes back masked and without colours.

export const MARK = '<masked>';

export function stripAnsi(s) {
  return String(s)
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')     // OSC: titles, hyperlinks
    .replace(/\x1b[P^_X][^\x1b]*\x1b\\/g, '')              // DCS, PM, APC, SOS
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')               // CSI: colours, cursor moves
    .replace(/\x1b[()*+][0-9A-Za-z]/g, '')                 // charset selection
    .replace(/\x1b[@-Z\\-_=>78]/g, '')                     // other two-byte escapes
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '');    // other control bytes (tab, CR, LF stay)
}

// Names whose value is a secret. Upper-case env names count if they contain a secret word (MY_SERVICE_TOKEN).
const NAME = String.raw`(?:[A-Za-z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY|SEED|MNEMONIC)[A-Za-z0-9_]*|project[_-]?id|api[_-]?key|x-api-key|authorization|access[_-]?token|refresh[_-]?token|client[_-]?secret|secret|password|passwd|private[_-]?key|seed|mnemonic|set-cookie|cookie)`;
// URL query names whose value is a secret, at any length.
const QKEY = String.raw`(?:api[_-]?key|apikey|project[_-]?id|access[_-]?token|refresh[_-]?token|auth|token|secret|key|sig|signature|password|passwd|client[_-]?secret|code)`;
const QSTART = String.raw`(?:[?&;]|%3[Ff]|%26)`, QEQ = String.raw`(?:=|%3[Dd])`, QVAL = String.raw`(?:(?!%26)[^&\s"'<>#:,;)])`;   // a key never holds : , ; )
// Key formats with a known shape, by name. prepublish-leak-check reads this same list (its copy of this file
// must stay byte-identical; the repo's tools/check.mjs fails if it drifts).
export const SHAPES = Object.freeze([
  String.raw`sk-ant-[\w-]{10,}`,                          // Anthropic
  String.raw`sk-(?:proj-)?[A-Za-z0-9_-]{20,}`,            // OpenAI-style
  String.raw`AIza[0-9A-Za-z_-]{35}`,                      // Google
  String.raw`gh[pousr]_[A-Za-z0-9]{20,}`,                 // GitHub tokens
  String.raw`github_pat_[A-Za-z0-9_]{20,}`,
  String.raw`glpat-[A-Za-z0-9_-]{20,}`,                   // GitLab
  String.raw`npm_[A-Za-z0-9]{36}`,                        // npm
  String.raw`hf_[A-Za-z0-9]{30,}`,                        // Hugging Face
  String.raw`AKIA[0-9A-Z]{16}`,                           // AWS access key id
  String.raw`xai-[A-Za-z0-9]{20,}`,
  String.raw`xox[abprs]-[A-Za-z0-9-]{10,}`,               // Slack
  String.raw`(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{10,}`,  // payment-style
  String.raw`[a-z]{0,10}(?:mainnet|preprod|preview|testnet|ipfs)[A-Za-z0-9]{32}`,   // network-prefixed project ids
  String.raw`eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}`,          // JSON web tokens
  String.raw`(?:0x)?[0-9a-fA-F]{64}`,                     // 64 hex: private keys, seeds (keep this one last)
]);
export const shapeRe = (shapes = SHAPES, flags = 'g') => new RegExp(String.raw`(?<![A-Za-z0-9])(?:` + shapes.join('|') + String.raw`)(?![A-Za-z0-9])`, flags);
const KNOWN = shapeRe();
// A recovery phrase: 12 to 24 short lower-case words in a row, at least 10 of them different.
export const SEED_RUN = /\b[a-z]{3,8}(?: [a-z]{3,8}){11,23}\b/;   // no g: each user makes its own global copy
export const seedLike = (m) => new Set(m.split(' ')).size >= 10;
export const BEGIN_KEY = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY( BLOCK)?-----/, END_KEY = /-----END [A-Z0-9 ]*PRIVATE KEY( BLOCK)?-----/;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The catch-all. A run of letters, digits and _ - + / (and = only as base64 padding at its end) is a key when:
//   it holds + or ends in = padding (only standard base64 has these): 24+ characters (20+ before padding) with
//     upper- and lower-case letters;
//   otherwise: 24+ characters with upper case, lower case and a digit, or 30+ characters that are at least a fifth
//     upper case and a fifth lower case (a random key with no digit; prose glued together is not).
// A run with / that reads like a path (it has - or _, or every part between the / reads as words) is taken apart
// at each / and each part judged on its own. A run right before = and a value (NAME=value) is a name: kept.
const RUN = /(?<![A-Za-z0-9_+\/-])[A-Za-z0-9_+\/-]{20,}(?:={1,2}(?![A-Za-z0-9_+\/=-]))?(?![A-Za-z0-9_+\/-])/g;
function shares(x) { let u = 0, l = 0; for (const c of x) { if (c >= 'A' && c <= 'Z') u++; else if (c >= 'a' && c <= 'z') l++; } return [u / x.length, l / x.length]; }
const randomish = (x) => { const [u, l] = shares(x); return u >= 0.2 && l >= 0.2; };
// A part of a path reads as words: CamelCase words, capitals together, groups of digits (Components2, README,
// node22, ProjectFiles), with vowels like words have (a quarter of the letters or more; random base64 has about a
// fifth). Parts of 4 characters or fewer always count (bin, pnpm, html). A random key's parts almost never pass.
// One pass, no regular expression, so no input can make it slow: a capital alone must start a lower-case word, a
// row of capitals stands alone (README) or ends where the next word's capital begins (XMLParser).
function wordShaped(p) {
  const up = (c) => c >= 'A' && c <= 'Z', lo = (c) => c >= 'a' && c <= 'z', dg = (c) => c >= '0' && c <= '9';
  for (let i = 0; i < p.length;) {
    const c = p[i];
    if (dg(c)) { while (i < p.length && dg(p[i])) i++; }
    else if (lo(c)) { while (i < p.length && lo(p[i])) i++; }
    else if (up(c)) {
      let k = i; while (k < p.length && up(p[k])) k++;
      const n = k - i, lower = k < p.length && lo(p[k]);
      if (n === 1) { if (!lower) return false; i = k; while (i < p.length && lo(p[i])) i++; }
      else if (!lower) i = k;                    // README, or capitals before a digit or the end
      else if (n >= 3) i = k - 1;                // XMLParser: XML, then Parser
      else return false;                         // ABc
    } else return false;
  }
  return true;
}
const wordy = (p) => { if (p.length <= 4) return true; if (p.length > 200 || !wordShaped(p)) return false; const L = p.replace(/[^A-Za-z]/g, ''); return !L || L.replace(/[^aeiouAEIOU]/g, '').length / L.length >= 0.25; };
const tokenLike = (x) => x.length >= 24 && /[A-Z]/.test(x) && /[a-z]/.test(x) && (/[0-9]/.test(x) || (x.length >= 30 && randomish(x)));
function catchAll(t) {
  const out = [];
  for (const m of t.matchAll(RUN)) {
    const full = m[0], s = m.index, pad = /=+$/.exec(full)?.[0] ?? '', core = full.slice(0, full.length - pad.length);
    const named = !pad && t[s + full.length] === '=';                      // NAME=value: the last part is a name
    const b64 = !!pad || core.includes('+');
    if (core.includes('/') && (named || (!b64 && (/[-_]/.test(core) || core.split('/').every(wordy))))) {
      const parts = core.split('/'); let o = 0;
      parts.forEach((part, i) => { if (!(named && i === parts.length - 1) && tokenLike(part)) out.push([s + o, s + o + part.length, 'mask']); o += part.length + 1; });
      continue;
    }
    if (named) continue;
    const lead = core.startsWith('/') ? 1 : 0;                             // keep a leading / (a home folder, then /<masked>)
    if (b64 ? core.length >= (pad ? 20 : 24) && /[A-Z]/.test(core) && /[a-z]/.test(core) : tokenLike(core)) out.push([s + lead, s + full.length, 'mask']);
  }
  return out;
}

// Each rule finds spans, [start, end, kind]; kind is mask, words (a seed phrase) or home (a home folder, replaced
// by ~). The rules run in order; what one finds is blanked out (same length, so positions hold) before the next
// looks, just as if it had been replaced, and the spans are then joined and replaced once.
const groupSpans = (re, g, kind = 'mask') => (t) => { const o = []; for (const m of t.matchAll(re)) { const [s, e] = m.indices[g]; if (e > s) o.push([s, e, kind]); } return o; };
const wholeSpans = (re, kind = 'mask', keep = () => true) => (t) => { const o = []; for (const m of t.matchAll(re)) if (m[0] && keep(m[0])) o.push([m.index, m.index + m[0].length, kind]); return o; };
const overlaps = (a, b) => a[0] < b[1] && b[0] < a[1];
// The soft-wrap signature, on the raw text (see text() in makeRedactor): a piece ending "<character> " (the
// character not the end of an escape code), and the next piece starting with a character, or zsh's \e[K and one.
// bash 5.2 given a whole line at once (a paste) writes the last column's character, \r, then that character again
// and the rest: a piece ending with a character and the next starting with the same one.
export const WRAP_END = /(?<!\x1b\[[0-?]*[ -\/]*)[^\s\x1b\x07] $/, WRAP_NEXT = /^(?:\x1b\[K)?[^\x1b\r\n]/;
const LAST_CH = /(?<!\x1b\[[0-?]*[ -\/]*)([^\s\x1b\x07])$/;
export const softWrap = (piece, next) => (WRAP_END.test(piece) && WRAP_NEXT.test(next)) || (LAST_CH.exec(piece)?.[1] ?? '\0') === next[0];
// The same inside text, for holding a line whose end may not have arrived yet.
export const WRAP_IN = /(?<!\x1b\[[0-?]*[ -\/]*)(?:[^\s\x1b\x07] \r(?:(?:\x1b\[K)?[^\x1b\r\n]|\x1b(?:\[K?)?$|$)|([^\s\x1b\x07])\r(?:\1|$))/;
const BLANK = '<';   // what a found span becomes for the rules after it: no rule's value or key characters include it

// Join spans that overlap or touch; a home span that meets a masked one is masked with it.
function merge(spans) {
  const masks = spans.filter((x) => x[2] !== 'home'), homes = spans.filter((x) => x[2] === 'home');
  for (const h of homes) if (masks.some((x) => overlaps(x, h))) masks.push([h[0], h[1], 'mask']);
  masks.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const out = [];
  for (const [s, e, k] of masks) {
    const last = out[out.length - 1];
    if (last && s <= last[1]) { last[1] = Math.max(last[1], e); if (k !== last[2]) last[2] = 'mask'; } else out.push([s, e, k]);
  }
  for (const h of homes) if (!out.some((x) => overlaps(x, h))) out.push([h[0], h[1], 'home']);
  return out.sort((a, b) => a[0] - b[0]);
}

// opts: { mark, generic (true), homePaths (true), seedWords (true), ansi ('keep' | 'strip'), extra: RegExp[], secrets: string[] }
export function makeRedactor(opts = {}) {
  const M = opts.mark ?? MARK;
  const generic = opts.generic !== false, homePaths = opts.homePaths !== false, seedWords = opts.seedWords !== false;
  const strip = opts.ansi === 'strip';
  const extra = (opts.extra ?? []).map((re) => new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g'));
  const secrets = [...new Set((opts.secrets ?? []).filter((v) => typeof v === 'string' && v.length >= 6))].sort((a, b) => b.length - a.length);
  const exact = secrets.length ? new RegExp(secrets.map(escapeRe).join('|'), 'g') : null;
  const rules = [
    ['url-password', groupSpans(/(\/\/[^/\s:@'"]+:)([^@\s/'"]+)@/dg, 2)],
    ['url-query', groupSpans(new RegExp(`(${QSTART}${QKEY}${QEQ})(${QVAL}+)`, 'dgi'), 2)],
    ['url-query', groupSpans(new RegExp(`(${QSTART}[A-Za-z0-9_.\\-\\[\\]]+${QEQ})(${QVAL}{16,})`, 'dg'), 2)],
    ['name-value', groupSpans(new RegExp(String.raw`\b(${NAME}["']?\s*[:=]\s*["']?)((?:(?:Bearer|Basic|Token)\s+)?[^\s"',;<>(){}\[\]]{6,})`, 'dgi'), 2)],
    ['auth-header', groupSpans(/\b(Bearer|Basic|Token)\s+([A-Za-z0-9._~+/=-]{16,})/dg, 2)],
    ['known-shape', wholeSpans(KNOWN)],
    ...(exact ? [['exact', wholeSpans(exact)]] : []),
    ...extra.map((re) => ['extra', wholeSpans(re)]),
    ...(seedWords ? [['seed-words', wholeSpans(new RegExp(SEED_RUN.source, 'g'), 'words', seedLike)]] : []),   // mostly different words, like a real phrase
    ...(homePaths ? [['home-path', wholeSpans(/(?:\/Users|\/home)\/[A-Za-z0-9._-]+|\b[A-Za-z]:\\Users\\[^\\\s"']+/g, 'home')]] : []),
    ...(generic ? [['catch-all', catchAll]] : []),
  ];
  let inKey = false, changed = 0;
  const hits = {};
  const hit = (name) => { hits[name] = (hits[name] ?? 0) + 1; };

  // Every span in t. A rule is counted in hits when it covers something the rules before it did not.
  function find(t, count) {
    const all = []; let view = t;
    for (const [name, f] of rules) {
      const got = f(name === 'seed-words' ? t : view);   // a phrase whose first word a name took is still a phrase
      if (!got.length) continue;
      if (count) hit(name);
      all.push(...got);
      for (const [s, e] of got) view = view.slice(0, s) + BLANK.repeat(e - s) + view.slice(e);
    }
    return all;
  }
  function render(t, spans) {
    let out = '', at = 0;
    for (const [s, e, k] of merge(spans)) { out += t.slice(at, s) + (k === 'home' ? '~' : k === 'words' ? `${M} (words)` : M); at = e; }
    return out + t.slice(at);
  }
  // One line, without its line ending. more: spans found by joining it with the lines it wrapped into (text()).
  function line(seg, more) {
    if (inKey) { if (END_KEY.test(seg)) inKey = false; changed++; hit('private-key'); return `${M} (private key)`; }
    const bare = stripAnsi(seg);
    if (BEGIN_KEY.test(bare)) { inKey = !END_KEY.test(bare); changed++; hit('private-key'); return `${M} (private key)`; }
    const spans = find(bare, true);
    if (more?.length) { if (more.some((g) => !spans.some((x) => x[2] !== 'home' && x[0] <= g[0] && g[1] <= x[1]))) hit('wrapped-line'); spans.push(...more); }
    if (!spans.length) return strip ? bare : seg;   // nothing to mask: the original bytes, colours and all
    changed++; return render(bare, spans);
  }

  // A shell (bash, zsh) that echoes a typed line longer than the terminal writes "<last column> \r<rest>": a space
  // to move the cursor down, then \r (zsh adds \e[K). bash 5.2 given a pasted line writes "<last column>\r<the same
  // character><rest>" instead. The space follows a character, not an escape code, and the
  // rest starts with a character: full-screen programs that redraw with " \r" and cursor moves don't match. So a key that crosses the edge arrives in two pieces, each maybe too short to
  // match. Pieces joined by a lone \r are rebuilt the way the screen shows them (a \r after "<character> " wraps to
  // a new row; any other \r redraws the row), the rules run on the rebuilt line, and what they find is masked in
  // every piece that wrote it. The pieces themselves are kept as they came.
  function wrapSpans(parts, i, j, more) {
    const bare = (k) => stripAnsi(parts[k]);
    const rows = []; let cur = [];
    for (let k = i; k <= j; k += 2) { cur.push(k); if (k < j && softWrap(parts[k], parts[k + 2])) { rows.push([cur, true]); cur = []; } }
    rows.push([cur, false]);
    if (rows.length < 2) return;
    let L = ''; const map = [];
    for (const [pieces, wrapped] of rows) {
      const vis = [], who = [];
      for (const k of pieces) { const b = bare(k); for (let c = 0; c < b.length; c++) { vis[c] = b[c]; (who[c] ??= []).push([k, c]); } }
      const n = wrapped ? bare(pieces[pieces.length - 1]).length - 1 : vis.length;   // the space that forced the wrap, or the character drawn again on the next row
      for (let c = 0; c < n; c++) { L += vis[c] ?? ' '; map.push(who[c] ?? []); }
    }
    for (const [s, e, kind] of find(L, false)) {
      if (kind === 'home') continue;
      for (let p = s; p < e; p++) for (const [k, c] of map[p]) { if (!more.has(k)) more.set(k, []); more.get(k).push([c, c + 1, kind]); }
    }
  }
  // Any text: split at \r\n, \n and \r, each piece masked, the line endings kept as they were.
  function text(s) {
    const parts = String(s).split(/(\r\n|\n|\r)/), more = new Map();
    for (let i = 0; i < parts.length;) {
      let j = i; while (j + 1 < parts.length && parts[j + 1] === '\r') j += 2;
      if (j > i) wrapSpans(parts, i, j, more);
      i = j + 2;
    }
    for (let i = 0; i < parts.length; i += 2) if (parts[i]) parts[i] = line(parts[i], more.get(i));
    return parts.join('');
  }
  return { line, text, get changed() { return changed; }, get hits() { return { ...hits }; }, get inKey() { return inKey; } };
}

// One-shot, stateless: masks a string (a private key block inside it is masked too).
export const redact = (s, opts) => makeRedactor(opts).text(s);

// Every string inside plain objects and arrays, masked; other values kept.
export function redactDeep(v, opts) {
  if (typeof v === 'string') return redact(v, opts);
  if (Array.isArray(v)) return v.map((x) => redactDeep(x, opts));
  if (v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype) {
    const out = {}; for (const [k, x] of Object.entries(v)) out[k] = redactDeep(x, opts); return out;
  }
  return v;
}

// Your own terms: one regular expression per line, case-insensitive; blank lines and # comments skipped.
// A bad line throws with its line number (never its text), so a caller can refuse to write anything.
export function loadExtra(text) {
  const out = [];
  String(text).split('\n').forEach((raw, i) => {
    const l = raw.trim(); if (!l || l.startsWith('#')) return;
    try { out.push(new RegExp(l, 'gi')); } catch { throw new Error(`bad regular expression on line ${i + 1} of the extra-terms file`); }
  });
  return out;
}

// Exact secret values from environment variables you name. Returns the values and the names that were
// missing or too short (under 6 characters can't be masked safely). Never logs a value.
export function secretsFromEnv(names, env = process.env) {
  const values = [], skipped = [];
  for (const n of names) { const v = env[n]; if (typeof v === 'string' && v.length >= 6) values.push(v); else skipped.push(n); }
  return { values, skipped };
}
