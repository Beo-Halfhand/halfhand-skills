// seals.mjs: reads Compact source and follows the opening of every commitment back to where it comes from.
//
// A sealed amount (persistentCommit, transientCommit) is hidden only if its opening is secret. In a contract that
// compiles, a private value gets out in three ways only: through disclose(), inside one of those two functions, or by an
// assert(): a call that breaks one never lands, so assert(amount == price) tells everybody the amount, and the compiler
// asks for no disclose() there (compiled probes, 0.37.0 and 0.38.0). midnight-shield's file lists the first; this reads
// the other two, and says which disclose() calls there are, so that a place midnight-shield left out can be named.
//
// The rule here: an opening is good only when it is followed, step by step, to a private value of 16 bytes or more (a
// witness, or an argument of an exported circuit), or to a hash of one. Whatever can't be followed is "unsure", and
// code this reader can't parse is a gap. Neither is ever taken for good.
// Text in, plain objects out: no files, no network, no processes.

const COMMITS = new Set(['persistentCommit', 'transientCommit']);
const HASHES = new Set(['persistentHash', 'transientHash', 'keccak256', 'sha512']);
const MAX_CONTEXTS = 4000;   // call paths followed for one commitment
const MAX_ALTS = 200;        // different values one expression can have
const MAX_STEPS = 400000;    // steps for one contract: past that the rest is unsure

// ── words ───────────────────────────────────────────────────────────────────
class ReadError extends Error { constructor(msg, line) { super(msg); this.line = line; } }
const PUNCT = ['...', '..', '=>', '&&', '||', '<=', '==', '!=', '+=', '-='];   // ">" stays alone, so Vector<2, Bytes<32>> closes
function lex(src) {
  // The compiler ends a "//" comment at these too, so what follows is code there and a comment here (compiled, 0.38.0).
  const end = /\r(?!\n)|\u0085|\u2028/.exec(src);
  if (end) throw new ReadError('a line ends in a sign that many programs don\'t show as a line end, so code can hide behind a comment', src.slice(0, end.index).split('\n').length);
  const out = [];
  let i = 0, line = 1, start = 0;
  const push = (k, v, at, l, c) => out.push({ k, v, line: l, col: c, at });
  const lines = (from, to) => { for (let j = from; j < to; j++) if (src[j] === '\n') { line++; start = j + 1; } };
  while (i < src.length) {
    const c = src[i];
    if (c === '\n') { line++; start = ++i; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2);
      if (e < 0) throw new ReadError('a comment that is never closed', line);
      lines(i, e + 2); i = e + 2; continue;
    }
    const l = line, col = i - start + 1;
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      if (src[j] !== c) throw new ReadError('a text that is never closed', l);
      push('str', src.slice(i, j + 1), i, l, col); i = j + 1; continue;
    }
    if (/[0-9]/.test(c)) { const m = /^(?:0[xX][0-9a-fA-F_]+|0[bBoO][0-9_]+|[0-9][0-9_]*)/.exec(src.slice(i, i + 200)); push('num', m[0], i, l, col); i += m[0].length; continue; }
    if (/[A-Za-z_$]/.test(c)) { let j = i + 1; while (j < src.length && /[\w$]/.test(src[j])) j++; push('id', src.slice(i, j), i, l, col); i = j; continue; }
    const p = PUNCT.find((x) => src.startsWith(x, i)) || c;
    if (!/^[{}()[\]<>;,.:?=+\-*!#&|]+$/.test(p)) throw new ReadError(`a sign this reader doesn't know (${JSON.stringify(p)})`, l);
    push('p', p, i, l, col); i += p.length;
  }
  out.push({ k: 'end', v: '', line, col: 1, at: src.length });
  return out;
}

// ── grammar ─────────────────────────────────────────────────────────────────
// Strict: anything unexpected stops the reading of the whole file, and the file is then a gap.
const RESERVED = new Set(['const', 'if', 'else', 'for', 'return', 'circuit', 'witness', 'ledger', 'struct', 'enum', 'module', 'import', 'include', 'export', 'constructor']);
class Reader {
  constructor(tokens, file = 0) { this.t = tokens; this.i = 0; this.ifs = file * 1e7; }   // file: so that no two files number an "if" alike
  get cur() { return this.t[this.i]; }
  is(v, n = 0) { const t = this.t[Math.min(this.i + n, this.t.length - 1)]; return (t.k === 'p' || t.k === 'id') && t.v === v; }
  eat(v) { if (!this.is(v)) return false; this.i++; return true; }
  need(v) { if (!this.eat(v)) this.fail(`"${v}"`); }
  fail(want) { throw new ReadError(`expected ${want}, found ${this.cur.k === 'end' ? 'the end of the file' : JSON.stringify(this.cur.v)}`, this.cur.line); }
  id() { if (this.cur.k !== 'id' || RESERVED.has(this.cur.v)) this.fail('a name'); return this.t[this.i++].v; }
  list(close, item) { const out = []; while (!this.is(close)) { out.push(item()); if (!this.eat(',')) break; } this.need(close); return out; }

  program(inner = false) {
    const out = [];
    while (this.cur.k !== 'end' && !(inner && this.is('}'))) { const d = this.decl(); if (d) out.push(d); }
    return out;
  }
  decl() {
    const line = this.cur.line;
    if (this.eat(';')) return null;
    if (this.eat('pragma')) { while (!this.is(';')) { if (this.cur.k === 'end') this.fail('";"'); this.i++; } this.i++; return null; }
    if (this.eat('include')) { const s = this.cur; if (s.k !== 'str') this.fail('a path'); this.i++; this.need(';'); return { d: 'include', path: s.v.slice(1, -1), line }; }
    if (this.eat('import')) {
      let only = null;
      if (this.eat('{')) { only = this.list('}', () => { const from = this.id(); return { from, to: this.eat('as') ? this.id() : from }; }); this.need('from'); }
      const s = this.cur, str = s.k === 'str';
      if (str) this.i++; else this.id();
      if (this.is('<')) this.typeArgs();
      const prefix = this.eat('prefix') ? this.id() : '';
      this.need(';');
      return { d: 'import', [str ? 'path' : 'name']: str ? s.v.slice(1, -1) : s.v, prefix, only, line };
    }
    if (this.is('export') && this.is('{', 1)) { this.i += 2; const names = this.list('}', () => { const n = this.id(); if (this.eat('as')) this.id(); return n; }); this.eat(';'); return { d: 'export', names }; }
    const mods = new Set(), pure = this.is('pure') || (this.is('export') && this.is('pure', 1));
    while (this.is('export') || this.is('sealed') || this.is('pure')) { mods.add(this.cur.v); this.i++; }
    const exported = mods.has('export');
    if (this.eat('ledger')) { const name = this.id(); this.need(':'); const type = this.type(); this.need(';'); return { d: 'ledger', name, type, line, exported }; }
    if (this.eat('witness')) { const name = this.id(); this.generics(); this.params(); this.need(':'); const type = this.type(); this.need(';'); return { d: 'witness', name, type, line, exported }; }
    if (this.eat('circuit')) {
      const name = this.id(), generic = this.generics(), params = this.params();
      this.need(':');
      const type = this.type();
      return { d: 'circuit', name, params, type, generic, body: this.block(), exported, pure, line };
    }
    if (this.eat('constructor')) { const params = this.params(); this.eat(':') && this.type(); return { d: 'circuit', name: 'constructor', params, type: null, generic: [], body: this.block(), exported: true, line }; }
    if (this.eat('struct')) {
      const name = this.id(), generic = this.generics(), fields = [];
      this.need('{');
      while (!this.is('}')) { const n = this.id(); this.need(':'); fields.push({ name: n, type: this.type() }); if (!this.eat(',') && !this.eat(';')) break; }
      this.need('}'); this.eat(';');
      return { d: 'struct', name, generic, fields, exported };
    }
    if (this.eat('enum')) { const name = this.id(); this.need('{'); this.list('}', () => this.id()); this.eat(';'); return { d: 'enum', name, exported }; }
    if (this.eat('module')) { const name = this.id(), generic = this.generics(); this.need('{'); const decls = this.program(true); this.need('}'); this.eat(';'); return { d: 'module', name, generic, decls }; }
    if (this.is('type') || (this.is('new') && this.is('type', 1))) { this.eat('new'); this.i++; const name = this.id(), generic = this.generics(); this.need('='); const type = this.type(); this.need(';'); return { d: 'alias', name, generic, type, exported }; }
    if (this.eat('contract')) { this.id(); this.need('{'); for (let depth = 1; depth;) { if (this.cur.k === 'end') this.fail('"}"'); if (this.is('{')) depth++; else if (this.is('}')) depth--; this.i++; } this.eat(';'); return null; }
    return this.fail('a declaration');
  }
  generics() { if (!this.eat('<')) return []; return this.list('>', () => { this.eat('#'); return this.id(); }); }
  params() { this.need('('); return this.list(')', () => { const p = this.pattern(); return { ...p, type: this.eat(':') ? this.type() : null }; }); }
  // A name, or names taken out of a struct ({ a, b: c }) or a list ([a, , b]).
  pattern() {
    if (this.eat('{')) return { fields: this.list('}', () => { const from = this.id(); return { from, to: this.eat(':') ? (this.is('[') || this.is('{') ? this.pattern() : this.id()) : from }; }) };
    if (this.eat('[')) {
      const items = [];
      while (!this.is(']')) { if (this.is(',')) items.push(null); else items.push(this.is('[') || this.is('{') ? this.pattern() : this.id()); if (!this.eat(',')) break; }
      this.need(']');
      return { items };
    }
    return { name: this.id() };
  }
  type() {
    if (this.eat('[')) return { name: '[]', args: this.list(']', () => this.type()) };
    let name = this.id();
    while (this.is('.')) { this.i++; name += `.${this.id()}`; }
    return { name, args: this.is('<') ? this.typeArgs() : [] };
  }
  typeArgs() {
    this.need('<');
    const size = () => { if (this.eat('#')) return { name: `#${this.id()}`, args: [] }; const v = this.cur.v; this.i++; return { name: v, args: [], num: true }; };
    return this.list('>', () => {
      if (this.cur.k === 'str') return { name: this.t[this.i++].v, args: [] };
      if (this.cur.k !== 'num' && !this.is('#')) { const t = this.type(); return this.eat('..') ? { name: '..', args: [t, size()] } : t; }
      const a = size();
      return this.eat('..') ? { name: '..', args: [a, this.cur.k === 'id' ? this.type() : size()] } : a;
    });
  }
  // "<" after a name: type arguments when what follows can't be the right side of a comparison.
  tryTypeArgs() {
    const save = this.i;
    try { const args = this.typeArgs(); if (this.is('(') || this.is('{') || this.is(')') || this.is(',') || this.is(';') || this.is(']') || this.is('}') || this.is('=') || this.is('!=') || this.is('==') || this.is('.') || this.is('as') || this.is('?') || this.is(':') || this.is('&&') || this.is('||')) return args; } catch (e) { if (!(e instanceof ReadError)) throw e; }
    this.i = save;
    return null;
  }
  block() { this.need('{'); const out = []; while (!this.is('}')) { if (this.cur.k === 'end') this.fail('"}"'); out.push(...this.stmt()); } this.i++; return out; }
  body() { return this.is('{') ? this.block() : this.stmt(); }
  stmt() {
    if (this.eat(';')) return [];
    if (this.is('{')) return [{ s: 'block', body: this.block() }];
    if (this.eat('const')) {
      const out = [];
      do { const p = this.pattern(), type = this.eat(':') ? this.type() : null; this.need('='); out.push({ s: 'const', p, type, e: this.expr() }); } while (this.eat(','));
      this.need(';');
      return out;
    }
    if (this.eat('if')) { this.need('('); const test = this.expr(); this.need(')'); const then = this.body(); return [{ s: 'if', id: ++this.ifs, test, then, other: this.eat('else') ? this.body() : [] }]; }
    if (this.eat('for')) { this.need('('); this.need('const'); const name = this.id(); this.need('of'); const e = this.expr(); this.need(')'); return [{ s: 'for', name, e, body: this.body() }]; }
    if (this.eat('return')) { const e = this.is(';') ? null : this.several(); this.need(';'); return [{ s: 'return', e }]; }
    if (this.is('emit') && !this.is('(', 1)) this.i++;
    const e = this.several();
    if (this.is('=') || this.is('+=') || this.is('-=')) { this.i++; const v = this.expr(); this.need(';'); return [{ s: 'set', target: e, e: v }]; }
    this.need(';');
    return [{ s: 'expr', e }];
  }
  several() {   // a, b: all are worked out, the last one is the value
    const e = this.expr();
    if (!this.is(',')) return e;
    const items = [e];
    while (this.eat(',')) items.push(this.expr());
    return { e: 'several', items, line: e.line, col: e.col };
  }
  expr() {
    const e = this.binary(0);
    if (!this.is('?')) return e;
    this.i++;
    const a = this.expr();
    this.need(':');
    return { e: 'cond', id: ++this.ifs, test: e, a, b: this.expr(), line: e.line, col: e.col };
  }
  op(level) {
    const t = this.cur;
    if (t.k !== 'p') return null;
    if (t.v === '>') { const n = this.t[this.i + 1], ge = n.v === '=' && n.at === t.at + 1; return level === 3 ? [ge ? '>=' : '>', ge ? 2 : 1] : null; }
    return [['||'], ['&&'], ['==', '!='], ['<', '<='], ['..'], ['+', '-'], ['*']][level].includes(t.v) ? [t.v, 1] : null;
  }
  binary(level) {
    if (level > 6) return this.unary();
    let l = this.binary(level + 1);
    for (let o; (o = this.op(level));) { this.i += o[1]; l = { e: 'binary', op: o[0], l, r: this.binary(level + 1), line: l.line, col: l.col }; }
    return l;
  }
  unary() {
    const { line, col } = this.cur;
    if (this.eat('...')) return { e: 'spread', x: this.unary(), line, col };
    if (this.is('!') || this.is('-')) { this.i++; return { e: 'unary', op: this.t[this.i - 1].v, x: this.unary(), line, col }; }
    let e = this.postfix();
    while (this.eat('as')) e = { e: 'cast', x: e, type: this.type(), line, col };
    return e;
  }
  postfix() {
    let e = this.primary();
    for (;;) {
      const at = { line: e.line, col: e.col };
      if (this.is('.')) { this.i++; e = { e: 'member', x: e, name: this.id(), ...at }; }
      else if (this.is('[')) { this.i++; const n = this.expr(); this.need(']'); e = { e: 'index', x: e, n, ...at }; }
      else if (this.is('(')) { this.i++; e = { e: 'call', f: e, args: this.list(')', () => this.expr()), ...at }; }
      else if (this.is('<') && (e.e === 'id' || e.e === 'member')) {
        const args = this.tryTypeArgs();
        if (!args) return e;
        if (this.is('{') && e.e === 'id') e = this.structure(e, args);
        else e = { ...e, targs: args };
      } else if (this.is('{') && e.e === 'id') e = this.structure(e, []);
      else return e;
    }
  }
  structure(id, targs) {
    this.need('{');
    return { e: 'struct', type: { name: id.name, args: targs }, fields: this.list('}', () => {
      if (this.eat('...')) return { spread: true, e: this.expr() };
      if (this.cur.k === 'id' && this.is(':', 1)) { const name = this.id(); this.i++; return { name, e: this.expr() }; }
      return { e: this.expr() };   // by position
    }), line: id.line, col: id.col };
  }
  primary() {
    const t = this.cur, at = { line: t.line, col: t.col };
    if (t.k === 'num' || t.k === 'str') { this.i++; return { e: t.k, v: t.v, ...at }; }
    if (this.is('[')) { this.i++; return { e: 'list', items: this.list(']', () => this.expr()), ...at }; }
    if (this.is('(')) {
      if (this.lambdaAhead()) { const params = this.params(); if (this.eat(':')) this.type(); this.need('=>'); return this.lambda(params, at); }
      this.i++; const e = this.several(); this.need(')'); return { ...e, ...(e.e === 'id' ? { targs: e.targs } : {}), paren: true };
    }
    if (t.k === 'id') {
      if (this.is('=>', 1)) { const name = this.id(); this.i++; return this.lambda([{ name, type: null }], at); }
      const name = this.id();
      if (name === 'Bytes' && this.is('[')) { this.i++; return { e: 'list', items: this.list(']', () => this.expr()), ...at }; }
      return { e: 'id', name, ...at };
    }
    return this.fail('an expression');
  }
  lambda(params, at) { return { e: 'lambda', params, body: this.is('{') ? this.block() : [{ s: 'return', e: this.expr() }], ...at }; }
  lambdaAhead() {   // "(...) =>" or "(...): Type =>"
    let d = 0, j = this.i;
    for (; j < this.t.length; j++) { const v = this.t[j].k === 'str' ? '' : this.t[j].v; if (v === '(') d++; else if (v === ')' && --d === 0) break; }
    const v = (n) => (this.t[j + n] ? this.t[j + n].v : '');
    if (v(1) === '=>') return true;
    if (v(1) !== ':') return false;
    const save = this.i;
    this.i = j + 2;
    try { this.type(); return this.is('=>'); } catch (e) { if (!(e instanceof ReadError)) throw e; return false; } finally { this.i = save; }
  }
}

// ── names ───────────────────────────────────────────────────────────────────
// What each file can call, by the name it uses: its own declarations and what it imports, prefix and new names included.
const STD = 'CompactStandardLibrary';
// Its functions, and the words that work like one. A call to any other name that no file declares is a gap: it could be
// a commitment under a name this reader hasn't followed.
const STD_NAMES = new Set(('persistentCommit transientCommit persistentHash transientHash keccak256 degradeToTransient upgradeFromTransient '
  + 'disclose assert pad default slice map fold some none left right ownPublicKey emit '
  + 'merkleTreePathRoot merkleTreePathRootNoLeafHash merkleTreePathEntryRoot '
  + 'nativeToken shieldedToken unshieldedToken tokenType evolveNonce createZswapInput createZswapOutput receiveShielded sendShielded sendImmediateShielded shieldedBurnAddress '
  + 'mergeCoin mergeCoinImmediate mintShieldedToken mintUnshieldedToken sendUnshielded receiveUnshielded '
  + 'unshieldedBalance unshieldedBalanceLt unshieldedBalanceGte unshieldedBalanceGt unshieldedBalanceLte blockTimeLt blockTimeGte blockTimeGt blockTimeLte '
  + 'serialize deserialize sha512 jubjubSchnorrVerify ed25519Verify secp256k1EcdsaVerify secp256r1EcdsaVerify secp256r1EcdsaRecover '
  + 'secp256k1PointX secp256k1PointY secp256k1EthereumAddress secp256r1PointX secp256r1PointY curve25519PointX curve25519PointY neg inv '
  + 'verifyProof prepareVerification accumulate verifyAccumulator '
  + 'hashToCurve ecAdd ecNeg ecMul ecMulGenerator constructJubjubPoint jubjubPointX jubjubPointY').split(' '));
const slash = (p) => String(p).replace(/\\/g, '/').replace(/^\.\//, '');
function join(dir, rel) {
  const out = dir ? dir.split('/') : [];
  if (rel.startsWith('/')) out.length = 0;
  rel.split('/').forEach((p, i) => { if (p === '..') { if (out.length && out.at(-1) !== '..') out.pop(); else out.push('..'); } else if (p && p !== '.') out.push(p); else if (!p && !i) out.push(''); });
  return out.join('/');
}
function resolve(files, from, rel) {
  const dir = from.includes('/') ? from.slice(0, from.lastIndexOf('/')) : '';
  const want = [join(dir, rel), join('', rel)].flatMap((p) => [`${p}.compact`, p]);
  for (const w of want) if (files.has(w)) return w;
  // A folder on the compiler's own path (COMPACT_PATH): taken when one file only can be meant.
  const tail = `/${join('', rel).replace(/^(\.\.\/)+/, '')}.compact`, hits = [...files.keys()].filter((f) => `/${f}`.endsWith(tail));
  return hits.length === 1 ? hits[0] : null;
}
const flat = (decls) => decls.flatMap((d) => (d.d === 'module' ? flat(d.decls) : [d]));
// A name means what is declared nearest: in the same module, then in the one around it. Each module has its own view of
// the file's names: { file, names, std, mod, generics }. An entry: { decl, home (the view it was declared in), at (the module it can be used in) }.
const view = (scope, mod) => {
  if (!mod) return scope;
  if (!scope.views.has(mod)) { const generics = new Set(); for (let m = mod; m; m = m.up) for (const g of m.generic || []) generics.add(g); scope.views.set(mod, { ...scope, mod, generics }); }
  return scope.views.get(mod);
};
// What a name means where it is used: { hits (declarations) } or { std (a function of the standard library) }. The nearest module
// decides, for new names and prefixes of the library too: a second name given in one module says nothing about the next.
// A commitment is looked at in any case, also when a declaration has its name.
const mean = (scope, name) => {
  const all = scope.names.get(name) || [];
  for (let m = scope.mod; ; m = m.up) {
    const own = all.filter((x) => x.at === m), std = scope.stds.get(m), real = std && std.as.get(name);
    if (real && (COMMITS.has(real) || !own.length)) return { std: real, hits: own };
    if (own.length) return { std: COMMITS.has(name) ? name : null, hits: own };
    for (const p of std ? std.prefixes : []) if (name.startsWith(p) && (STD_NAMES.has(name.slice(p.length)) || name.slice(p.length) === 'kernel')) return { std: name.slice(p.length), hits: [] };
    if (!m) return { std: name, hits: [] };
  }
};
function namesIn(files, file, gaps, done = new Map()) {
  if (done.has(file)) return done.get(file);
  const names = new Map(), stds = new Map(), stdOf = (mod) => { if (!stds.has(mod)) stds.set(mod, { prefixes: [], as: new Map() }); return stds.get(mod); };
  const own = files.get(file).decls, add = (n, decl, home, at) => { const l = names.get(n) || []; if (!l.some((x) => x.decl === decl && x.at === at)) l.push({ decl, home, at }); names.set(n, l); };
  const scope = { file, names, stds, mod: null, generics: new Set(), views: new Map(), modules: [], lists: new Map() };
  done.set(file, scope);
  const mark = (list, mod) => { for (const d of list) { d.mod = mod; if (d.d === 'module') { d.up = mod; scope.modules.push(d); mark(d.decls, d); } } };
  mark(own, null);
  const all = flat(own);
  for (const d of all) if (d.name && d.d !== 'import') add(d.name, d, view(scope, d.mod), d.mod);
  for (const d of all) if (d.d === 'export') scope.lists.set(d.mod, [...(scope.lists.get(d.mod) || []), ...d.names]);
  // What a module gives to whoever imports it: what it marks "export", and what it lists.
  const gives = (sc, mod) => { const list = new Set(sc.lists.get(mod) || []); return [...sc.names].flatMap(([n, l]) => l.filter((x) => x.at === mod && (list.has(n) || (x.decl.exported && x.decl.mod === mod))).map((x) => [n, x.decl, x.home])); };
  // "export { persistentCommit };" in a module hands the library's function on.
  const handed = (sc, mod) => (sc.lists.get(mod) || []).map((n) => [n, mean(view(sc, mod), n)]).filter(([, x]) => !x.hits.length && STD_NAMES.has(x.std)).map(([n, x]) => [n, x.std]);   // the library's functions it hands on
  const filled = new Set(), fill = (mod) => {
    if (filled.has(mod)) return;
    filled.add(mod);
    const std = stdOf(mod);
    for (const d of all.filter((x) => x.d === 'import' && x.mod === mod).sort((x, y) => (y.name === STD) - (x.name === STD))) {
      if (d.name === STD) { if (!d.only) std.prefixes.push(d.prefix); else for (const o of d.only) std.as.set(d.prefix + o.to, o.from); continue; }
      let from, theirs = [], mine = [];   // from: [name, decl, home] of what comes in; theirs: the standard library's functions under other names
      if (d.name) { const same = scope.modules.filter((m) => m.name === d.name && m !== mod); for (let m = mod; !mine.length; m = m.up) { mine = same.filter((x) => x.up === m); if (!m) break; } if (!mine.length) mine = same; }
      if (mine.length) { mine.forEach(fill); from = mine.flatMap((m) => gives(scope, m)); theirs = mine.flatMap((m) => handed(scope, m)); }
      else {
        const target = resolve(files, file, d.path ?? d.name);
        if (!target) { if (!gaps.some((g) => g.kind === 'missing' && g.file === file && g.name === (d.path ?? d.name))) gaps.push({ kind: 'missing', file, line: d.line, name: d.path ?? d.name }); continue; }
        const other = namesIn(files, target, gaps, done);
        from = [null, ...other.modules.filter((m) => !m.up)].flatMap((m) => gives(other, m));
        theirs = [null, ...other.modules.filter((m) => !m.up)].flatMap((m) => handed(other, m));
      }
      const pick = d.only ? new Map(d.only.map((o) => [o.from, o.to])) : null;
      for (const [n, real] of theirs) if (!pick || pick.has(n)) std.as.set(d.prefix + (pick ? pick.get(n) : n), real);
      if (pick) for (const [n, to] of pick) if (STD_NAMES.has(n) && !from.some((x) => x[0] === n)) std.as.set(d.prefix + to, n);
      for (const [n, decl, home] of from) if (!pick || pick.has(n)) add(d.prefix + (pick ? pick.get(n) : n), decl, home, mod);
    }
  };
  [...scope.modules, null].forEach(fill);
  return scope;
}

// ── values ──────────────────────────────────────────────────────────────────
// A value is a list of alternatives, each one of:
//   const   fixed in the code            public  on the ledger, or anyone can know it (own: the caller's own key)
//   private one private value, with its type; from: "witness:x" or "param:x"     good  made from private values wide enough
//   parts   several values side by side (a list or a struct)        other   can't be followed (why)
//   shown   private, and through disclose(): in a hash it counts as public, alone it is never a secret
const isNum = (t, i = 0) => t && t.args[i] && t.args[i].num ? Number(t.args[i].name.replace(/_/g, '')) : NaN;
const STRUCTS = {   // the standard library's. A colour is one of a few known tokens and an index one of a few places: never a secret.
  ShieldedCoinInfo: { nonce: 'Bytes', color: 'Colour', value: 'Amount' }, QualifiedShieldedCoinInfo: { nonce: 'Bytes', color: 'Colour', value: 'Amount', mt_index: 'Colour' },
};
const text = (e) => {
  switch (e.e) {
    case 'num': case 'str': return e.v; case 'id': return e.name; case 'member': return `${text(e.x)}.${e.name}`; case 'index': return `${text(e.x)}[${text(e.n)}]`;
    case 'call': return `${text(e.f)}(${e.args.map(text).join(', ')})`; case 'cast': return `${text(e.x)} as ${e.type.name}`; case 'binary': return `${text(e.l)} ${e.op} ${text(e.r)}`;
    case 'list': return `[${e.items.map(text).join(', ')}]`; case 'cond': return `${text(e.test)} ? ${text(e.a)} : ${text(e.b)}`; case 'unary': return text(e.x);
    case 'struct': return `${e.type.name} { ${e.fields.map((f) => text(f.e)).join(', ')} }`; case 'several': return text(e.items.at(-1)); case 'spread': return `...${text(e.x)}`; default: return '(...)';
  }
};
const short = (e) => { const t = text(e); return t.length > 60 ? `${t.slice(0, 57)}...` : t; };

// Two inputs written with their fields ("witness:mine.amount"): can they be, or hold, the same value?
const overlap = (x, y) => { const [a, b] = [x, y].map((z) => z.split(/(?=[.[])/)); for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i] && ![a[i], b[i]].some((z) => /\*/.test(z))) return false; return true; };
// What only reads a ledger field. Anything else that is called on one can change it.
const READS = new Set('read lessThan lookup member isEmpty isFull size length head root checkRoot firstFree findPathForLeaf pathForLeaf history'.split(' '));
// What holds when a comparison doesn't.
const SIGNS = { '==': '!=', '!=': '==', '<': '>=', '<=': '>', '>': '<=', '>=': '<' };
class Follower {
  constructor(scopes) { this.scopes = scopes; this.steps = 0; this.compares = []; this.asserts = []; this.ties = null; this.commits = []; this.discloses = []; this.calls = new Map(); this.refs = new Map(); this.ownKey = []; this.moves = []; this.out = []; this.done = new WeakMap(); this.told = new WeakMap(); this.busy = new Set(); this.strange = []; this.serial = 0; this.apartBy = []; }

  // What a name means in a file: "commit", "hash", ... for the standard library, or the declarations.
  look(scope, name) { const x = mean(scope, name); return x.hits.length ? x.hits : STD_NAMES.has(x.std) ? null : scope.names.get(name) || null; }
  std(scope, name) { return mean(scope, name).std; }
  // ---- one pass over a circuit: its names, its calls, its commitments, its disclose() calls
  walk(circuit, scope) {
    if (circuit.generic.length) scope = { ...scope, generics: new Set([...scope.generics, ...circuit.generic]) };
    const root = { vars: new Map(), up: null, loops: [], path: [], tests: [], circuit, scope };
    circuit.params.forEach((p, i) => this.bind(root, p, { b: 'param', i, type: p.type }));
    this.stmts(circuit.body, root);
    circuit.root = root;
  }
  bind(sc, p, base) {
    const set = (name, b) => sc.vars.set(name, { ...b, id: ++this.serial, sc });
    const inside = (q, how) => { const b = { ...base, take: [...(base.take || []), how] }; if (typeof q === 'string') set(q, b); else this.bind(sc, q, b); };
    if (p.name) set(p.name, base);
    else if (p.fields) for (const f of p.fields) inside(f.to, { field: f.from });
    else p.items.forEach((n, i) => { if (n) inside(n, { index: i }); });
  }
  inner(sc, more = {}) { return { vars: new Map(), up: sc, loops: sc.loops, path: sc.path, tests: sc.tests, circuit: sc.circuit, scope: sc.scope, lambda: sc.lambda, ...more }; }
  find(sc, name) { for (let s = sc; s; s = s.up) if (s.vars.has(name)) return s.vars.get(name); return null; }
  stmts(list, sc) {
    let here = sc;
    for (const s of list) {
      if (s.s === 'const') { this.expr(s.e, here); here = this.inner(here); this.bind(here, s.p, { b: 'expr', e: s.e, at: here.up, type: s.type }); }
      else if (s.s === 'block') this.stmts(s.body, this.inner(here));
      else if (s.s === 'if') { this.expr(s.test, here); const t = { e: s.test, sc: here }, tests = [0, 1].map((side) => [...here.tests, { ...t, side }]); this.stmts(s.then, this.inner(here, { tests: tests[0], path: [...here.path, [s.id, 0, t]] })); this.stmts(s.other, this.inner(here, { tests: tests[1], path: [...here.path, [s.id, 1, t]] })); }
      else if (s.s === 'for') { this.expr(s.e, here); const range = s.e.e === 'binary' && s.e.op === '..', ends = range && [s.e.l, s.e.r].map((x) => (x.e === 'num' ? Number(x.v) : NaN));
        const loop = { from: ends ? ends[0] : NaN, to: ends ? ends[1] : NaN }, n = this.inner(here, { loops: [...here.loops, loop] }); this.bind(n, { name: s.name }, range ? { b: 'count', loop } : { b: 'each', e: s.e, at: here, loop }); this.stmts(s.body, n); }
      else if (s.s === 'return') { if (here.path.length && !here.lambda) sc.circuit.leaves = true; if (s.e) { this.expr(s.e, here); if (here.lambda) here.lambda.rets.push({ e: s.e, sc: here }); else (sc.circuit.returns ||= []).push({ e: s.e, sc: here }); } }
      else if (s.s === 'set') { this.expr(s.target, here); this.expr(s.e, here); if (this.isLedger(s.target, here)) { this.moves.push({ field: this.field(s.target, here), sc: here, e: s.e }); this.ownKey.push({ e: s.e, sc: here, line: s.target.line }); } }
      else this.expr(s.e, here);
    }
  }
  rootName(e) { while (e.e === 'member' || e.e === 'index' || e.e === 'call') e = e.e === 'call' ? e.f : e.x; return e.e === 'id' ? e.name : null; }
  isLedger(e, sc) { const n = this.rootName(e); return !!n && !this.find(sc, n) && (this.look(sc.scope, n) || []).some((x) => x.decl.d === 'ledger'); }
  field(e, sc) { const x = (this.look(sc.scope, this.rootName(e)) || []).find((y) => y.decl.d === 'ledger'); return x && x.decl; }
  expr(e, sc, inHash = null) {
    switch (e.e) {
      case 'id': {
        if (this.find(sc, e.name)) return;
        for (const x of this.look(sc.scope, e.name) || []) if (x.decl.d === 'circuit') this.push(this.refs, x.decl, { sc });
        if (COMMITS.has(this.std(sc.scope, e.name))) this.commits.push({ e, sc, bare: true });   // handed on, not called
        return;
      }
      case 'member': this.expr(e.x, sc); return;
      case 'index': this.expr(e.x, sc); this.expr(e.n, sc); return;
      case 'cast':   // "(a - p) as Boolean" asks whether it is 0
        if (e.type.name === 'Boolean') { e.zero = { e: 'binary', op: '!=', l: e.x, r: { e: 'num', v: '0', line: e.line, col: e.col }, line: e.line, col: e.col }; this.compares.push({ e: e.zero, sc }); }
        this.expr(e.x, sc); return;
      case 'unary': case 'spread': this.expr(e.x, sc); return;
      case 'several': e.items.forEach((x) => this.expr(x, sc)); return;
      case 'binary': if (['==', '<', '<=', '>', '>='].includes(e.op) || (e.op === '!=' && !e.plain)) this.compares.push({ e, sc }); this.expr(e.l, sc); this.expr(e.r, e.op === '&&' || e.op === '||' ? this.inner(sc, { path: [...sc.path, [`&${++this.serial}`, 0, { e: e.l, sc }]] }) : sc); return;
      case 'cond': this.expr(e.test, sc); e.sa = this.inner(sc, { path: [...sc.path, [e.id, 0, { e: e.test, sc }]] }); e.sb = this.inner(sc, { path: [...sc.path, [e.id, 1, { e: e.test, sc }]] }); this.expr(e.a, e.sa); this.expr(e.b, e.sb); return;
      case 'list': e.items.forEach((x) => this.expr(x, sc)); return;
      case 'struct': e.fields.forEach((f) => this.expr(f.e, sc)); return;
      case 'lambda': this.lambda(e, sc, null); return;
      case 'call': {
        const name = e.f.e === 'id' && !this.find(sc, e.f.name) ? e.f.name : null, std = name && this.std(sc.scope, name);
        if (std === 'disclose') { this.discloses.push({ e, sc, inHash }); }
        // assert(a != b): that two values differ gives nothing away. Anywhere else a "!=" can be turned round.
        if (std === 'assert') { this.asserts.push({ e: e.args[0], sc }); const side = (x) => { if (x && ['call', 'id', 'member', 'index'].includes(x.e) && text(x) !== 'false') { x.must = { e: 'binary', op: '==', l: x, r: { e: 'id', name: 'true', line: x.line, col: x.col }, line: x.line, col: x.col, bare: true }; this.compares.push({ e: x.must, sc }); } if (x && x.e === 'binary' && x.op === '&&') { side(x.l); side(x.r); } else if (x && x.e === 'binary' && ['!=', '<', '>'].includes(x.op)) { if (x.op === '!=') x.plain = true; this.apartBy.push({ e: x, sc, late: sc.circuit.leaves }); } else if (x && x.e === 'unary' && x.op === '!' && x.x.e === 'binary' && x.x.op === '==') this.apartBy.push({ e: x.x, sc, late: sc.circuit.leaves }); }; side(e.args[0]); }
        if (COMMITS.has(std)) this.commits.push({ e, sc });
        if (name) for (const x of this.look(sc.scope, name) || []) if (x.decl.d === 'circuit') this.push(this.calls, x.decl, { args: e.args.map((a) => ({ e: a, sc })), sc, at: this.where(e, sc) });
        if (!name && e.f.e === 'lambda') this.lambda(e.f, sc, e.args.map((x) => ({ b: 'expr', e: x, at: sc })));
        else if (!name) this.expr(e.f, sc);
        else if (std !== null && !STD_NAMES.has(std) && !(this.look(sc.scope, name) || []).length) this.strange.push({ e, sc, name });
        const walker = std === 'map' ? 0 : std === 'fold' ? 1 : -1;
        e.args.forEach((a, i) => {
          const each = i === 0 && walker >= 0 ? e.args.slice(1).map((x, j) => (walker && j === 0 ? { b: 'run', es: e.args.slice(1), at: sc } : { b: 'each', e: x, at: sc })) : null;
          if (a.e === 'lambda') this.lambda(a, sc, each);
          else if (each && a.e === 'id' && !this.find(sc, a.name) && (this.look(sc.scope, a.name) || []).length) { for (const x of this.look(sc.scope, a.name)) if (x.decl.d === 'circuit') { const loop = {}; this.push(this.calls, x.decl, { args: each.map((b) => ({ bind: { ...b, loop } })), sc: this.inner(sc, { loops: [...sc.loops, loop] }), at: this.where(e, sc) }); } }
          else this.expr(a, sc, HASHES.has(std) || COMMITS.has(std) ? std : null);
        });
        if (e.f.e === 'member' && this.isLedger(e.f, sc) && !READS.has(e.f.name)) this.moves.push({ field: this.field(e.f, sc), sc, by: e.f.name, arg: e.args[0], on: e.f.x });
        if (e.f.e === 'member' && this.isLedger(e.f, sc)) for (const a of e.args) this.ownKey.push({ e: a, sc, line: e.line });
        return;
      }
      default:
    }
  }
  where(e, sc) { return `${sc.circuit.file}:${e.line}:${e.col}`; }
  site(e, sc, ctx) { let k = this.where(e, sc); for (let c = ctx; c; c = c.up) k += `<${c.at || '?'}`; return k; }   // one place in the code, reached one way
  lambda(e, sc, each) {
    e.rets = [];
    const loop = {}, n = this.inner(sc, { loops: [...sc.loops, loop], lambda: e });
    e.params.forEach((p, i) => this.bind(n, p, each && each[i] ? { ...each[i], type: p.type, loop } : { b: 'other' }));
    e.at = n;
    this.stmts(e.body, n);
  }
  push(map, k, v) { map.set(k, [...(map.get(k) || []), v]); }

  // ---- types
  typed(t, scope, depth = 0) {   // follows type names to a built-in one
    if (!t || depth > 8 || (scope.generics && scope.generics.has(t.name))) return null;   // a generic's own name says nothing here
    const hits = (this.look(scope, t.name) || []).filter((x) => ['alias', 'struct', 'enum'].includes(x.decl.d)), hit = hits[0];
    if (hits.length > 1) return null;   // two modules, one name: which one is meant isn't known
    if (!hit) return { t, scope };
    if (hit.decl.d === 'alias') return hit.decl.generic.length ? null : this.typed(hit.decl.type, hit.home, depth + 1);
    return { t, scope: hit.home, decl: hit.decl };
  }
  width(t, scope) {   // "wide": 16 bytes or more and not a number; "short": few enough values to try; null: not known
    if (t === 'Bytes') return 'wide';
    if (t === 'Amount' || t === 'Colour') return 'short';
    if (!t || typeof t === 'string') return null;
    const x = this.typed(t, scope);
    if (!x) return null;
    if (x.decl) return x.decl.d === 'enum' ? 'short' : null;
    if (x.t.name === 'Field') return 'wide';
    if (x.t.name === 'Bytes') return isNum(x.t) >= 16 ? 'wide' : isNum(x.t) < 16 ? 'short' : null;
    // Never "wide": coin values are Uint<128>, so a wide number can still be an amount.
    if (x.t.name === 'Uint') { const a = x.t.args[0], top = a && a.name === '..' ? Number(String(a.args[1].num ? a.args[1].name : NaN).replace(/_/g, '')) : 2 ** isNum(x.t); return top < 2 ** 128 ? 'short' : null; }
    return x.t.name === 'Boolean' ? 'short' : null;
  }

  // ---- where a value comes from. ctx: how this circuit was reached ({ args, up }), or null when it is called from outside
  one(o) { return [o]; }
  other(why, src = []) { return [{ o: 'other', why, src }]; }
  srcOf(leaves) { return [...new Set(leaves.filter((a) => !a.sealed).flatMap((a) => (a.from ? [`${a.from}${a.path || ''}`] : a.src || [])))].sort(); }   // the private inputs that show in it, with the field
  merge(lists) {
    const out = [], seen = new Map();
    for (const l of lists) for (const a of l) { const k = a.o === 'parts' ? null : `${a.o}|${a.why || ''}|${a.from || ''}|${a.width || ''}|${!!a.sealed}|${!!a.own}|${(a.src || []).join()}|${a.path || ''}|${a.site || ''}|${a.form ? a.form.key : ''}`; if (k && seen.has(k)) { const at = seen.get(k), b = out[at]; if (a.turn !== b.turn || a.again) out[at] = { ...b, again: true }; if (a.spots && a.spots !== b.spots) out[at] = { ...out[at], spots: null }; if (a.turns && a.spot !== b.spot) out[at] = { ...out[at], spot: null }; continue; } if (k) seen.set(k, out.length); out.push(a); if (out.length > MAX_ALTS) return this.other('too many possibilities to follow', this.srcOf(lists.flat().flatMap((x) => this.leaves([x])))); }
    return out;
  }
  // A value picked by a private yes/no says that yes/no, also when every choice is fixed.
  picked(list, tests, ctx, depth) {
    const open = tests.map((t) => this.value(t.e, t.sc, ctx, depth + 1)).filter((v) => !this.known(v));
    return open.length ? this.merge([list, this.other('a private yes/no decides which one it is', this.srcOf(open.flatMap((v) => this.leaves(v)))).map((a) => ({ ...a, pick: true }))]) : list;
  }
  // The same question about the same expression, reached the same way, is answered once.
  once(what, e, sc, ctx, make) {
    const way = ctx || this;
    if (!this.told.has(way)) this.told.set(way, new Map());
    const at = this.told.get(way), had = at.get(sc) || new Map(), mine = had.get(e) || {};
    if (!(what in mine)) { mine[what] = make(); had.set(e, mine); at.set(sc, had); }
    return mine[what];
  }
  // The same expression, reached the same way, is worked out once.
  value(e, sc, ctx, depth = 0) {
    const way = ctx || this;
    if (!this.done.has(way)) this.done.set(way, new Map());
    const at = this.done.get(way), had = at.get(sc) || new Map();
    if (had.has(e)) return had.get(e);
    if (++this.steps > MAX_STEPS || depth > 400) { this.deep ||= this.where(e, sc); return this.other('too long a way to follow'); }
    const v = this.worth(e, sc, ctx, depth);
    had.set(e, v); at.set(sc, had);
    return v;
  }
  worth(e, sc, ctx, depth) {
    const go = (x, s = sc) => this.value(x, s, ctx, depth + 1);
    switch (e.e) {
      case 'num': case 'str': return this.one({ o: 'const', what: e.v });
      case 'id': {
        const b = this.find(sc, e.name);
        if (b) return this.binding(b, ctx, depth + 1);
        if (e.name === 'true' || e.name === 'false' || e.name === 'default') return this.one({ o: 'const', what: e.name });
        const l = this.look(sc.scope, e.name) || [];
        if (l.some((x) => x.decl.d === 'ledger')) return this.one({ o: 'public', what: e.name });
        if (l.some((x) => x.decl.d === 'enum')) return this.one({ o: 'const', what: e.name });
        if (this.std(sc.scope, e.name) === 'kernel') return this.one({ o: 'public', what: 'kernel' });
        return this.other(`"${e.name}" is not a name this reader knows`);
      }
      case 'member': return this.take(go(e.x), { field: e.name });
      case 'index': return e.n.e === 'num' ? this.take(go(e.x), { index: Number(e.n.v) }) : this.picked(this.take(go(e.x), { index: null, spot: this.spots(e.n, sc, ctx) }), [{ e: e.n, sc }], ctx, depth);
      case 'several': return go(e.items.at(-1));
      case 'cast': return go(e.x).map((a) => (a.o === 'private' && this.width(e.type, sc.scope) !== 'wide' ? { ...a, width: a.width === 'short' ? 'short' : this.width(e.type, sc.scope), cut: true } : a.o === 'shown' && this.width(e.type, sc.scope) !== 'wide' ? { ...a, cut: true } : a.o === 'good' && this.width(e.type, sc.scope) !== 'wide' ? { ...a, o: 'other', why: `"${short(e)}" keeps only part of it` } : a));
      case 'cond': return this.picked(this.merge([go(e.a, e.sa), go(e.b, e.sb)]), [{ e: e.test, sc }], ctx, depth);
      case 'unary': return this.mix([go(e.x)], e);
      case 'binary': {
        const sum = this.count(e, sc, ctx);
        if (sum && sum.vars.size) { const v = this.values(sum); return this.one({ o: 'const', what: 'a loop number', spot: v ? new Set(v) : null, turns: true }); }
        return this.mix([go(e.l), go(e.r)], e);
      }
      case 'list': return this.one({ o: 'parts', items: e.items.map((x) => (x.e === 'spread' ? { v: go(x.x), spread: true } : { v: go(x) })) });
      case 'struct': return this.one({ o: 'parts', type: this.typed(e.type, sc.scope), items: e.fields.map((f, i) => ({ name: f.name ?? null, i, v: go(f.e), spread: f.spread })) });
      case 'call': return this.call(e, sc, ctx, depth + 1);
      default: return this.other(`"${short(e)}" can't be followed`);
    }
  }
  spots(e, sc, ctx) { const sum = this.count(e, sc, ctx), v = sum && this.values(sum); return v ? new Set(v) : null; }   // the places in a list an index can mean
  binding(b, ctx, depth) {
    let v;
    if (b.b === 'count') { const l = this.values({ vars: new Set([b.loop]), at: (t) => t.get(b.loop) }); v = this.one({ o: 'const', what: 'a loop number', spot: l ? new Set(l) : null, turns: true }); }
    else if (b.b === 'other') v = this.other('it is a name inside a small function');
    else if (b.b === 'run') v = this.running(b.es.map((x) => this.value(x, b.at, ctx, depth)));
    else if (b.b === 'expr') v = this.value(b.e, b.at, ctx, depth);
    else if (b.b === 'each') v = this.take(this.value(b.e, b.at, ctx, depth), { index: null });
    else if (ctx) { const a = ctx.args[b.i]; v = !a ? this.other('it is called with fewer values than it takes') : a.bind ? this.binding(a.bind, ctx.up, depth) : this.value(a.e, a.sc, ctx.up, depth); }
    else { const c = b.sc.circuit, name = c.params[b.i].name; v = this.one({ o: 'private', from: `param:${name || '?'}`, of: c, type: b.type, scope: b.sc.scope, width: this.width(b.type, b.sc.scope) }); }
    for (const t of b.take || []) v = this.take(v, t);
    return v;
  }
  // Which comparisons an assert() makes sure of: "sure" when each must hold, "maybe" when it is one of several ways
  // ("||", a part of a sum). Followed through names, helpers and what is passed to them. The answer: comparison -> what
  // holds (its sign, turned round under a "!"), or "maybe". not: this has to be false.
  held() {
    const out = new Map(), seen = new Set(), ids = new Map(), id = (x) => { if (!ids.has(x)) ids.set(x, ids.size); return ids.get(x); };
    const put = (e, x) => out.set(e, (out.get(e) || new Set()).add(x));
    const lit = (e) => (e && e.e === 'id' && ['true', 'false'].includes(e.name) ? e.name === 'true' : null);
    // A yes/no fixed in the code: "1 == 2", "!true".
    const fixed = (e, sc) => {
      if (!e || lit(e) !== null) return lit(e);
      if (e.e === 'num' || e.e === 'str') return e.e === 'num' ? Number(e.v.replace(/_/g, '')) : e.v;
      if (e.e === 'cast') return e.type.name === 'Boolean' ? (fixed(e.x, sc) === null ? null : !!fixed(e.x, sc)) : fixed(e.x, sc);
      if (e.e === 'id') { const b = this.find(sc, e.name); return b && b.b === 'expr' && !b.take ? fixed(b.e, b.at) : null; }
      if (e.e === 'unary' && e.op === '!') { const x = fixed(e.x, sc); return x === null ? null : !x; }
      if (e.e !== 'binary') return null;
      const n = [e.l, e.r].map((x) => fixed(x, sc));
      if (e.op === '&&') return n.includes(false) ? false : n[0] && n[1] ? true : null;
      if (e.op === '||') return n.includes(true) ? true : n[0] === false && n[1] === false ? false : null;
      return n.includes(null) ? null : { '==': n[0] === n[1], '!=': n[0] !== n[1], '<': n[0] < n[1], '<=': n[0] <= n[1], '>': n[0] > n[1], '>=': n[0] >= n[1] }[e.op] ?? null;
    };
    const go = (e, sc, how, not) => {
      const k = e && `${how}|${not}|${id(e)}|${id(sc.circuit)}`;
      if (!e || lit(e) !== null || seen.has(k) || seen.size > 20000) return;
      seen.add(k);
      if (e.must) put(e.must, how === 'sure' ? '==' : 'maybe');
      const all = (l, h = how, n = false) => l.forEach((x) => go(x, sc, h, n));
      // Of the ways to come to this answer, the one that is left has to be it.
      const ways = (l) => { const can = l.filter((x) => lit(x.e) !== not); for (const x of can) { for (const t of x.tests) go(t.e, t.sc, can.length === 1 ? how : 'maybe', t.side === 1); go(x.e, x.sc, x.soft && can.length > 1 ? 'maybe' : how, not); } };
      const returns = (d) => ways((d.returns || []).map((x) => ({ e: x.e, sc: x.sc, tests: x.sc.tests })));
      if (e.e === 'binary' && SIGNS[e.op]) {
        const sides = [e.l, e.r].map(lit), at = sides.findIndex((x) => x !== null), same = e.op === '==' || e.op === '!=';
        if (same && at >= 0) go(at ? e.l : e.r, sc, how, not !== ((e.op === '!=') !== (sides[at] === false)));
        put(e, how === 'sure' ? (not ? SIGNS[e.op] : e.op) : 'maybe');
        // (a == p) == flag: everybody knows the flag.
        if (at < 0) [[e.l, e.r], [e.r, e.l]].forEach(([x, y]) => go(x, sc, same && this.known(this.value(y, sc, null)) ? how : 'maybe', false));
        return;
      }
      if (e.e === 'binary') return ['&&', '||'].includes(e.op) ? all([e.l, e.r], (e.op === '&&') !== not ? how : 'maybe', not) : all([e.l, e.r], 'maybe');
      if (e.e === 'unary') return go(e.x, sc, how, e.op === '!' ? !not : not);
      if (e.e === 'several') return go(e.items.at(-1), sc, how, not);
      if (e.zero) put(e.zero, how === 'sure' ? (not ? '==' : '!=') : 'maybe');
      if (e.e === 'id') {
        const b = this.find(sc, e.name);
        if (b && (b.b === 'expr' || b.b === 'each')) return go(b.e, b.at, how, not);
        if (b && b.b === 'param') { for (const c of this.calls.get(sc.circuit) || []) if (c.args[b.i] && c.args[b.i].e) go(c.args[b.i].e, c.args[b.i].sc, how, not); }
        if (!b) for (const x of this.look(sc.scope, e.name) || []) if (x.decl.d === 'circuit') returns(x.decl);   // handed to map or fold
        return;
      }
      if (e.e === 'call' && e.f.e === 'id' && this.std(sc.scope, e.f.name) === 'disclose') return;   // midnight-shield has an entry for it
      if (e.e === 'call') { for (const x of e.f.e === 'id' ? this.look(sc.scope, e.f.name) || [] : []) if (x.decl.d === 'circuit') returns(x.decl); return all([...e.args, ...(e.f.e === 'id' ? [] : [e.f])], how, not); }
      if (e.e === 'lambda') return (e.rets || []).forEach((x) => go(x.e, x.sc, how, not));
      if (e.e === 'cond') return ways([{ e: e.a, sc, soft: true, tests: [{ e: e.test, sc, side: 0 }] }, { e: e.b, sc, soft: true, tests: [{ e: e.test, sc, side: 1 }] }]);
      return all([e.x, e.n, ...(e.items || []), ...(e.fields || []).map((f) => f.e)]);
    };
    // if (a != p) { assert(false, ...); } makes sure of a == p, also when the assert stands in a helper that the "if" calls.
    const stop = (sc, more, inIt) => {
      const tests = [...sc.tests, ...more];
      for (const t of sc.tests) go(t.e, t.sc, tests.length === 1 ? 'sure' : 'maybe', t.side === 0);
      if (!inIt.has(sc.circuit)) for (const c of this.calls.get(sc.circuit) || []) stop(c.sc, tests, new Set(inIt).add(sc.circuit));
    };
    for (const a of this.asserts) { if (fixed(a.e, a.sc) === false) stop(a.sc, [], new Set()); else go(a.e, a.sc, 'sure', false); }
    if (seen.size > 20000) this.steps = MAX_STEPS + 1;   // not followed to the end
    return out;
  }
  fresh(l) { const all = l.flatMap((a) => (a.sealed ? [] : a.o === 'private' && this.number(a) ? [a] : a.fresh || [])); return all.length > 64 ? [...new Set(all)] : all; }   // the private numbers in it
  number(a) {   // an amount, a vote, or something that can hold one. A type that can't be found out counts
    const can = (t, scope, n = 0) => {
      if (t === 'Amount') return true;
      if (!t || t === 'Bytes' || t === 'Colour' || n > 8) return false;
      const x = this.typed(t, scope);
      if (!x) return true;
      if (x.decl) return true;   // a struct, or one of a few names
      if (x.t.name === 'Vector' || x.t.name === '[]') return x.t.args.some((y) => !y.num && can(y, x.scope, n + 1));
      return ['Uint', 'Field', 'Boolean'].includes(x.t.name) || (x.t.name === 'Bytes' && isNum(x.t) < 16);
    };
    return can(a.type, a.scope);
  }
  named(a) { const x = typeof a.type !== 'string' && this.typed(a.type, a.scope); return !x || (x.decl && x.decl.d === 'enum'); }   // one of a few names, or not known
  bit(a) { const x = a.o === 'private' && a.type && typeof a.type !== 'string' && this.typed(a.type, a.scope); return !!x && !x.decl && x.t.name === 'Boolean'; }
  running(lists) {   // what a fold carries along: made of everything that goes in
    const l = lists.flatMap((x) => this.leaves(x));
    if (l.every((a) => a.o === 'const' || a.o === 'public')) return this.one({ o: 'public', what: 'a running value', own: l.some((a) => a.own) });
    return [{ ...this.other('it is a running value', this.srcOf(l))[0], own: l.some((a) => a.own), sealed: l.every((a) => a.o === 'const' || a.o === 'public' || a.sealed) }];
  }
  take(list, how) {   // .field or [index] of each alternative. turn: which item of a list it is, for a loop over that list
    return this.merge(list.map((a) => { const v = this.taken(a, how); return a.turn === undefined ? v : v.map((x) => ({ ...x, turn: a.turn })); }));
  }
  taken(a, how) {
    {
      if (a.o === 'const' || a.o === 'public') return this.one(how.field === undefined ? a : { ...a, what: `${a.what}.${how.field}` });
      if (a.o === 'parts') {
        if (a.many) return a.items[0].v;
        if (a.items.some((x) => x.spread)) return this.other('it is taken out of a value copied with "..."');
        if (how.field !== undefined) {
          const fields = a.type && a.type.decl && a.type.decl.fields, at = fields ? fields.findIndex((f) => f.name === how.field) : -1;
          const hit = a.items.find((x) => x.name === how.field) || (at >= 0 && a.items[at] && a.items[at].name === null ? a.items[at] : null);
          return hit ? hit.v : this.other(`field "${how.field}" can't be found`);
        }
        if (how.index !== null) return a.items[how.index] ? a.items[how.index].v : this.other('an index outside the list');
        return this.merge(a.items.map((x, i) => x.v.map((y) => ({ ...y, turn: `${y.turn ?? ''}/${i}` }))));
      }
      if (a.o === 'shown') return this.one(a);
      if (a.o !== 'private') return this.one({ ...a, o: 'other', why: a.why || 'it is part of a hash' });
      a = { ...a, path: `${a.path || ''}${how.field !== undefined ? `.${how.field}` : `[${how.index ?? '*'}]`}`, spots: how.field !== undefined ? a.spots : [...(a.spots || []), how.spot || null] };
      const holds = how.field !== undefined && a.type && a.type.args && ['Maybe', 'Either'].includes(a.type.name) && !this.look(a.scope, a.type.name) && { value: a.type.args[0], left: a.type.args[0], right: a.type.args[1], is_some: { name: 'Boolean', args: [] }, is_left: { name: 'Boolean', args: [] } }[how.field];
      if (holds) return this.one({ ...a, type: holds, width: this.width(holds, a.scope) });
      const builtin = a.type && STRUCTS[a.type.name];
      if (how.field !== undefined && builtin && !this.look(a.scope, a.type.name)) return builtin[how.field] ? this.one({ ...a, type: builtin[how.field], width: this.width(builtin[how.field]) }) : this.other(`field "${how.field}" can't be found`, [a.from]);
      const x = a.type && typeof a.type !== 'string' ? this.typed(a.type, a.scope) : null;
      if (!x) return this.other(`the type of ${a.from} isn't known here`, [a.from]);
      let t = null, home = x.scope;
      if (how.field !== undefined) { if (x.decl && x.decl.fields && !x.decl.generic.length) t = (x.decl.fields.find((f) => f.name === how.field) || {}).type; }
      else if (x.t.name === 'Vector') t = x.t.args[1];
      else if (x.t.name === '[]') { if (how.index === null) return this.merge(x.t.args.map((y) => this.one({ ...a, type: y, scope: home, width: this.width(y, home) }))); t = x.t.args[how.index]; }
      return t ? this.one({ ...a, type: t, scope: home, width: this.width(t, home) }) : this.other(`what is taken out of ${a.from} can't be followed`, [a.from]);
    }
  }
  leaves(list) { return list.flatMap((a) => (a.o === 'parts' ? a.items.flatMap((x) => this.leaves(x.v)) : [a])); }
  known(list) { const l = this.leaves(list); return l.every((a) => a.o === 'const' || a.o === 'public'); }
  mix(lists, e) {   // arithmetic, a comparison, or a function this reader doesn't know
    const l = lists.flatMap((x) => this.leaves(x));
    if (l.every((a) => a.o === 'const')) return this.one({ o: 'const', what: short(e) });
    if (l.every((a) => a.o === 'const' || a.o === 'public')) return this.one({ o: 'public', what: short(e), own: l.some((a) => a.own) });
    return [{ o: 'other', why: `"${short(e)}" can't be followed`, src: this.srcOf(l), sealed: l.every((a) => a.o === 'const' || a.o === 'public' || a.sealed), own: l.some((a) => a.own), sum: e.e === 'binary' && ['+', '-', '*'].includes(e.op), minus: (e.e === 'binary' && e.op === '-') || l.some((a) => a.minus), fresh: this.fresh(l), yesNo: (e.e === 'binary' && !['+', '-', '*'].includes(e.op)) || (e.e === 'unary' && l.every((a) => a.yesNo)) }];
  }
  // What a hash or a commitment was made from, so that two of them can be compared (alike, below). key: the same as text.
  form(fn, lists) {
    const group = (a) => (a.many ? { o: 'other', why: 'it is a list made by a small function', src: this.srcOf(this.leaves([a])) } : { o: 'group', form: this.form('', a.items.map((x) => x.v)) });
    const seq = lists.flatMap((l) => {   // [a, [b, c]] and a struct of the three hash alike
      const only = l.length === 1 && l[0].o === 'parts' ? group(l[0]) : null;
      return only && only.form && only.form.seq ? only.form.seq : [l.map((a) => (a.o === 'parts' ? group(a) : a))];
    });
    const key = `${fn}(${seq.map((alts) => alts.map((a) => (a.form ? a.form.key : `${a.o}:${a.from || a.what || (a.src || []).join('+')}${a.path || ''}${a.turns && a.spot ? `#${[...a.spot]}` : ''}`)).join('|')).join()})`;
    return key.length > 3000 ? { fn, seq: null, key: `${fn}(…${++this.serial})` } : { fn, seq, key };
  }
  hashed(lists, e, fn) { const form = this.form(fn, lists); return this.judged(lists, e, form).map((a) => (a.o === 'good' || a.o === 'other' || a.o === 'private' ? { ...a, form } : a)); }
  judged(lists, e, form) {   // good when one of the values in it is a secret whatever way it is reached: then nobody can try them all
    const l = lists.flatMap((x) => this.leaves(x));
    if (l.every((a) => a.o === 'const' || a.o === 'public')) return this.mix(lists, e);
    if (!l.some((a) => a.o === 'private' || a.o === 'good' || a.o === 'other')) return this.other('it is a hash of values that went through disclose()', this.srcOf(l));
    const hiding = l.filter((a) => a.o !== 'const' && a.o !== 'public');
    if (hiding.length === 1 && hiding[0].o === 'private' && hiding[0].width === 'short') return this.one({ ...hiding[0] });   // a hash of one small number: as easy to guess as the number
    if (form.seq && form.seq.some((alts) => alts.some((a) => !a.pick) && alts.every((a) => a.pick || a.o === 'good' || (a.o === 'private' && a.width === 'wide')))) return this.one({ o: 'good', src: this.srcOf(l) });
    const bad = l.find((a) => a.o === 'other') || l.find((a) => a.o === 'private' && a.width !== 'wide');
    if (bad) return this.other(bad.o === 'other' ? `it is a hash, and ${bad.why}` : `it is a hash that takes in ${bad.from}, which has too few values to be a secret`, this.srcOf(l)).map((a) => ({ ...a, few: hiding.every((h) => h.o === 'private' && h.width === 'short'), fresh: this.fresh(l) }));
    return this.one({ o: 'good', src: this.srcOf(l) });
  }
  call(e, sc, ctx, depth) {
    const args = (f = e.args) => f.map((a) => this.value(a, sc, ctx, depth));
    if (e.f.e !== 'id' || this.find(sc, e.f.name)) {
      if (this.isLedger(e.f, sc)) return this.one({ o: 'public', what: short(e) });
      const n = this.rootName(e.f);
      if (n && !this.find(sc, n) && this.std(sc.scope, n) === 'kernel') return this.one({ o: 'public', what: short(e) });
      return this.other(`"${short(e)}" can't be followed`);
    }
    const hits = this.look(sc.scope, e.f.name) || [];
    // When a name can mean several declarations, all of them count, so the worst one decides.
    if (hits.length && !COMMITS.has(this.std(sc.scope, e.f.name))) {
      for (let c = ctx, n = 0; c; c = c.up) if (++n > 40) { this.deep ||= this.where(e, sc); return this.other('circuits that call each other too deep'); }
      return this.merge(hits.map(({ decl: d, home }) => {
        if (d.d === 'witness') return this.one({ o: 'private', from: `witness:${e.f.name}`, who: `${d.file}:${d.line}:${d.name}`, site: this.site(e, sc, ctx), type: d.type, scope: home, width: this.width(d.type, home) });
        if (d.d !== 'circuit' || d.params.length !== e.args.length) return this.other(`"${e.f.name}" is called in a way this reader can't match`);
        const next = { args: e.args.map((a) => ({ e: a, sc })), up: ctx, at: this.where(e, sc) };
        return this.merge((d.returns || []).map((r) => this.picked(this.value(r.e, r.sc, next, depth), r.sc.tests, next, depth)));
      }));
    }
    const std = this.std(sc.scope, e.f.name);
    if (std === 'pad' || std === 'default') return this.one({ o: 'const', what: short(e) });
    if (std === 'ownPublicKey') return this.one({ o: 'public', what: 'ownPublicKey()', own: true });
    if (/^blockTime/.test(std)) return this.one({ o: 'public', what: short(e) });
    if (std === 'disclose') return args().flatMap((l) => l.map((a) => (a.o === 'const' || a.o === 'public' ? a : { o: 'shown', src: this.srcOf([a]), sealed: a.sealed, why: 'it goes through disclose(), so it may be public' })));
    if (std === 'degradeToTransient' || std === 'upgradeFromTransient') return args()[0] || this.other('nothing is given');
    if (HASHES.has(std) || std === 'evolveNonce') return this.hashed(args(), e, std);   // evolveNonce(index, nonce) is a hash of the two
    if ((std === 'map' || std === 'fold') && e.args.length > 1) {
      const f = e.args[0], lists = args(e.args.slice(1)), each = e.args.slice(1).map((x, j) => (std === 'fold' && j === 0 ? { b: 'run', es: e.args.slice(1), at: sc } : { b: 'each', e: x, at: sc }));
      const back = f.e === 'lambda' ? (f.rets || []).map((r) => this.picked(this.value(r.e, r.sc, ctx, depth), r.sc.tests, ctx, depth))
        : f.e === 'id' && !this.find(sc, f.name) ? (this.look(sc.scope, f.name) || []).filter((x) => x.decl.d === 'circuit').flatMap((x) => (x.decl.returns || []).map((r) => this.value(r.e, r.sc, { args: each.map((b) => ({ bind: b })), up: ctx, at: this.where(e, sc) }, depth))) : [];
      if (!back.length) return this.other(`"${short(e)}" can't be followed`, this.srcOf(lists.flatMap((x) => this.leaves(x))));
      return std === 'fold' ? this.running([...lists, ...back]) : this.one({ o: 'parts', many: true, items: [{ v: this.merge(back) }] });
    }
    if (COMMITS.has(std)) {   // sealed: a commitment, good or not. Whether it is good is judged where it is made.
      const l = args();
      if (this.known(l.flat()) && !this.leaves(l.flat()).some((a) => a.own)) return this.mix(l, e);
      return this.hashed(l, e, std).map((a) => (a.o === 'good' ? { ...a, src: [], sealed: true } : { o: 'other', src: [], sealed: true, form: a.form, why: a.why || (a.from ? `it is a commitment that takes in ${a.from}, which has too few values to be a secret` : 'it is a commitment to the caller\'s own key') }));
    }
    return this.mix(args(), e);
  }

  // ---- is a derived value (a hash) one that the contract publishes? 2: yes, 1: it could be, 0: no
  alike(x, y) {   // two values
    const kindOf = (a) => (a.form && a.o !== 'group' ? 'hash' : a.o), a = kindOf(x), b = kindOf(y), from = (v) => (v.form ? this.sources(v.form) : v.from ? [`${v.from}${v.path || ''}`] : v.src || []);
    if (a === 'group' || b === 'group') return a === b ? this.sameForm(x.form, y.form) : 1;
    if (a === 'hash' && b === 'hash') return this.sameForm(x.form, y.form);
    const vague = (v, k) => k === 'other' || k === 'shown' || (k === 'hash' && !v.form.seq);
    if (vague(x, a) || vague(y, b)) { const f = from(x), g = from(y); return !f.length || !g.length || f.some((z) => g.some((w) => overlap(z, w))) ? 1 : 0; }
    if (a === 'private' && b === 'private') {
      if ((x.who || x.from) !== (y.who || y.from)) return 0;
      const p = x.path || '', q = y.path || '';
      if (p === q) return !this.meet(x, y) ? 0 : x.site === y.site ? 2 : 1;
      return p.includes('*') || q.includes('*') || p.startsWith(q) || q.startsWith(p) ? 1 : 0;
    }
    if (a === 'const' && b === 'const') {
      if (x.what === y.what) return x.what === 'a loop number' ? 1 : 2;
      const text = (w) => { const m = /^pad\(\s*\d+\s*,\s*(["'])(.+)\1\s*\)$/.exec(w) || /^(["'])(.+)\1$/.exec(w); return m && m[2]; }, name = (w) => (/^[A-Za-z_]\w*\.\w+$/.test(w) ? w.split('.') : null);
      const [t, u] = [text(String(x.what)), text(String(y.what))], [n, m] = [name(String(x.what)), name(String(y.what))];
      return (t && u && t !== u) || (/^\d+$/.test(x.what) && /^\d+$/.test(y.what)) || (n && m && n[0] === m[0]) ? 0 : 1;
    }
    if ((a === 'const' || a === 'public') && (b === 'const' || b === 'public')) return a === b && x.what === y.what ? 2 : 1;
    return 0;   // a secret is no public value, and a hash is neither
  }
  sources(form, fresh = false) { return form.seq ? [...new Set(form.seq.flat().flatMap((a) => (fresh && a.o === 'shown' ? [] : a.form ? this.sources(a.form, fresh) : a.from ? [`${a.from}${a.path || ''}`] : a.src || [])))] : []; }
  sameForm(f, g) {
    if (f.key === g.key) return f.seq ? 2 : 1;
    if (++this.steps > MAX_STEPS) return 1;
    if (f.fn !== g.fn) return 0;
    if (!f.seq || !g.seq) return 1;
    if (f.seq.length !== g.seq.length) {   // a whole list or struct can stand for several values
      const whole = (z, w) => z.seq.flat().some((a) => a.o === 'group' || a.o === 'other' || (a.o === 'const' && /^default/.test(a.what)) || (a.o === 'private' && !a.width && this.sources(w).some((z) => overlap(z, `${a.from}${a.path || ''}`))));
      return whole(f, g) || whole(g, f) ? 1 : 0;
    }
    let all = 2;
    for (let i = 0; i < f.seq.length && all; i++) all = Math.min(all, Math.max(0, ...f.seq[i].flatMap((a) => g.seq[i].map((b) => this.alike(a, b)))));
    return all;
  }
  // A comparison ties a private value to what it is compared with: assert(o == salt) makes o public, without a disclose().
  // A call that breaks an assert never lands, so whoever sees it land knows that it held.
  compared() {
    if (this.ties) return this.ties;
    this.ties = [];
    // A pure circuit called on its own runs off chain: nobody sees what holds there.
    for (const c of this.compares) for (const w of this.reached(c.sc.circuit) || [{ ctx: null }]) if (w.ctx || !c.sc.circuit.pure) {
      const [l, r] = [c.e.l, c.e.r].map((x) => this.leaves(this.value(x, c.sc, w.ctx)));
      if (l.length && r.length && ![l, r].every((v) => v.every((a) => a.o === 'const' || a.o === 'public'))) this.ties.push({ l, r, c });
    }
    return this.ties;
  }
  // Everybody can know it: fixed, public, or published somewhere in the contract.
  open(a, seen = new Set()) {
    if (a.o === 'const' || a.o === 'public' || a.o === 'shown') return true;
    if (a.o === 'private' || a.o === 'good') return this.out.some((y) => (y.o === 'private' || y.form ? this.alike(a, y) === 2 : this.insum(a, y, seen)));
    return a.o === 'other' && !!a.sum && a.fresh.length > 0 && (a.src || []).length <= a.fresh.length && a.fresh.every((x) => this.open(x, seen));
  }
  // Published with nothing else that is private added to it: "p + 5" gives p away.
  insum(a, y, seen) { const it = (x) => this.alike(a, x) === 2 && a.of === x.of; if (y.o !== 'other' || !y.sum || seen.has(y) || (y.src || []).length > y.fresh.length || !y.fresh.some(it)) return false; const next = new Set(seen).add(y); return y.fresh.every((x) => it(x) || this.open(x, next)); }
  tied(a, seen = new Set()) {
    if (seen.size > 6) return true;   // a longer chain isn't followed, so it isn't good
    const it = (x) => x.o !== 'const' && x.o !== 'public' && x.o !== 'shown' && !x.yesNo && !x.pick && (x.o !== 'other' || x.form || (x.src || []).length > 0) && this.alike(a, x) > 0;
    return this.compared().some((t) => {
      if (seen.has(t)) return false;
      for (const [p, q] of [[t.l, t.r], [t.r, t.l]]) if (p.some(it) && q.some((y) => this.open(y) || (y.o === 'private' && y.width === 'short') || (y.o !== 'other' && this.tied(y, new Set(seen).add(t))))) return true;
      return false;
    });
  }
  // Can somebody who reads the chain work this value out? out: what the contract publishes, as values.
  readable(a, out) {
    if (a.o === 'const' || a.o === 'public' || a.o === 'shown') return 2;
    if (a.o !== 'group' && !a.form) return a.from && out.some((y) => y.from && !y.form && this.alike(a, y)) ? 2 : a.from && out.some((y) => !y.form && !y.sealed && !y.yesNo && !y.pick && ['other', 'shown'].includes(y.o) && (y.src || []).length > 0 && this.alike(a, y)) ? (this.open(a) ? 2 : 1) : a.o === 'private' && a.width === 'short' ? 2 : (a.o === 'other' && !a.pick) || (a.o === 'private' && a.width !== 'wide') || this.tied(a) ? 1 : 0;   // few enough to try is as good as readable
    let best = this.tied(a) ? 1 : 0;
    if (a.o !== 'group') {
      if (COMMITS.has(a.form.fn)) best = 1;   // a commitment is made to be published, and needs no disclose() for it
      for (const y of out) { if (y.form || y.o === 'other') best = Math.max(best, y.yesNo ? 0 : this.alike(a, y)); if (best === 2) return 2; }
    }
    if (!a.form.seq) return Math.max(best, 1);
    // Every value that goes into it is readable: then so is the hash.
    return Math.max(best, Math.min(2, ...a.form.seq.map((alts) => Math.max(...alts.map((x) => this.readable(x, out))))));
  }

  // ---- every way a circuit is reached. Each is { ctx, via: [names], root }
  reached(circuit, seen = new Set()) {
    if (circuit.ways) return circuit.ways;
    if (seen.has(circuit)) return null;
    const next = new Set(seen).add(circuit), calls = this.calls.get(circuit) || [], refs = this.refs.get(circuit) || [];
    const out = circuit.exported || (!calls.length && !refs.length) ? [{ ctx: null, via: [], root: circuit.name }] : [];
    for (const c of calls) {
      const ways = this.reached(c.sc.circuit, next);
      if (!ways) return null;
      for (const w of ways) { out.push({ ctx: { args: c.args, up: w.ctx, at: c.at, loops: c.sc.loops }, via: [c.sc.circuit.name, ...w.via], root: w.root, call: c, more: w }); if (out.length > MAX_CONTEXTS) return null; }
    }
    if (refs.length) out.push({ ctx: { args: [], up: null }, via: ['a place that hands it on'], root: '?' });
    circuit.ways = out;
    return out;
  }
  // The same value written the same way: used to see one opening on two seals.
  same(e, sc, ctx, n = 0) {
    if (n > 40 || ++this.steps > MAX_STEPS) return `?${++this.serial}`;
    const go = (x, s = sc) => this.same(x, s, ctx, n + 1);
    switch (e.e) {
      case 'num': case 'str': return e.v;
      case 'id': {
        const b = this.find(sc, e.name);
        if (!b) return e.name;
        const take = (b.take || []).map((t) => (t.field ? `.${t.field}` : `[${t.index}]`)).join('');
        if (b.b === 'expr') return ['id', 'member', 'index'].includes(b.e.e) ? go(b.e, b.at) + take : `#${b.id}${this.key(ctx)}`;
        if (b.b === 'param' && ctx && ctx.args[b.i] && ctx.args[b.i].e) { const a = ctx.args[b.i], direct = ['id', 'member', 'index', 'num', 'str', 'cast'].includes(a.e.e); return (direct ? this.same(a.e, a.sc, ctx.up, n + 1) : `(${this.same(a.e, a.sc, ctx.up, n + 1)}@${this.key(ctx)})`) + take; }
        return `#${b.id}${this.key(ctx)}`;
      }
      case 'member': return `${go(e.x)}.${e.name}`; case 'index': return `${go(e.x)}[${go(e.n)}]`;
      case 'cond': return `(${go(e.test)}?${go(e.a, e.sa)}:${go(e.b, e.sb)})`;
      case 'cast': return go(e.x); case 'several': return go(e.items.at(-1));
      case 'call': return `${e.f.e === 'id' ? e.f.name : go(e.f)}(${e.args.map((a) => go(a)).join()})${e.f.e === 'id' && (this.look(sc.scope, e.f.name) || []).some((x) => x.decl.d === 'witness') ? `!${e.line}:${e.col}${this.key(ctx)}` : ''}`;
      case 'list': return `[${e.items.map((x) => go(x)).join()}]`; case 'struct': return `{${e.fields.map((f) => go(f.e)).join()}}`;
      case 'binary': return `(${go(e.l)}${e.op}${go(e.r)})`; case 'unary': case 'spread': return go(e.x);
      default: return `?${++this.serial}`;
    }
  }
  key(ctx) { if (!ctx) return ''; ctx.key ??= ++this.serial; return `@${ctx.key}`; }
  // ---- loops. Every loop around a place: its own, and those around the calls that lead to it.
  around(sc, ctx) { const l = [...sc.loops]; for (let c = ctx; c; c = c.up) l.push(...(c.loops || [])); return l; }
  // The loops in which a value can be another one from turn to turn: everything that isn't sure to stay.
  changes(e, sc, ctx, n = 0) { return !e ? new Set() : new Set(this.once('changes', e, sc, ctx, () => this.changed(e, sc, ctx, n))); }
  changed(e, sc, ctx, n) {
    const out = new Set(), add = (l) => { for (const x of l) out.add(x); return out; }, go = (x, s = sc, c = ctx) => add(this.changes(x, s, c, n + 1));
    if (!e) return out;
    if (n > 200 || ++this.steps > MAX_STEPS) return add(this.around(sc, ctx));
    const held = (b, c) => {
      if (b.loop) out.add(b.loop);
      if (b.b === 'expr' || b.b === 'each') go(b.e, b.at, c);
      else if (b.b === 'run') b.es.forEach((x) => go(x, b.at, c));
      else if (b.b === 'other') add(this.around(sc, ctx));
      else if (b.b === 'param' && c && c.args[b.i]) { const a = c.args[b.i]; if (a.bind) held(a.bind, c.up); else go(a.e, a.sc, c.up); }
    };
    if (e.e === 'id') { const b = this.find(sc, e.name); if (b) held(b, ctx); else if (this.isLedger(e, sc)) add(this.written(this.field(e, sc), sc, ctx)); return out; }
    if (e.e === 'lambda') { (e.rets || []).forEach((x) => { go(x.e, x.sc); x.sc.tests.forEach((t) => go(t.e, t.sc)); }); return out; }
    if (e.e === 'call') {
      if (this.isLedger(e.f, sc)) add(this.written(this.field(e.f, sc), sc, ctx));
      else if (e.f.e !== 'id' || this.find(sc, e.f.name)) go(e.f);
      else for (const { decl: d } of this.look(sc.scope, e.f.name) || []) {
        if (d.d === 'witness') add(this.around(sc, ctx));   // asked again on every turn
        else if (d.d === 'circuit') { const c = this.into(e, sc, ctx); for (const x of d.returns || []) { go(x.e, x.sc, c); x.sc.tests.forEach((t) => go(t.e, t.sc, c)); } }
      }
      e.args.forEach((x) => go(x));
      return out;
    }
    [e.x, e.n, e.l, e.r, e.test, ...(e.items || []), ...(e.fields || []).map((f) => f.e)].forEach((x) => go(x));
    go(e.a, e.sa || sc); go(e.b, e.sb || sc);
    return out;
  }
  into(e, sc, ctx) { return { args: e.args.map((a) => ({ e: a, sc })), up: ctx, at: this.where(e, sc), loops: sc.loops }; }
  written(field, sc, ctx) { const l = this.moves.filter((m) => m.field === field); return this.around(sc, ctx).filter((x) => l.some((m) => this.within(m.sc, x).length)); }
  // How a place is reached inside a loop: for each way, true when it is passed on every turn.
  within(sc, loop, seen = new Set()) {
    const i = sc.loops.indexOf(loop), runs = (l) => l.every((x) => x.to - x.from >= 1);
    if (i >= 0) return [runs(sc.loops.slice(i + 1)) && !sc.path.some(([, , t]) => t.sc.loops.includes(loop))];
    if (seen.has(sc.circuit)) return [];
    const mine = !sc.path.length && runs(sc.loops) && !sc.circuit.leaves;
    return (this.calls.get(sc.circuit) || []).flatMap((c) => this.within(c.sc, loop, new Set(seen).add(sc.circuit)).map((x) => x && mine));
  }

  // The loops on whose every turn a value is sure to be a new one: loop -> 'sure' or 'soft'. An opening must have a new one on
  // each turn of every loop its seal is in. That a value can change isn't enough: two amounts can be equal, one person can stand
  // in a list twice. Sure: a place in a loop, worked out as a number; a witness asked again for 16 bytes or more; a ledger
  // number that the loop moves one way. Soft: another place in a list of secrets, which counts when no other secret beside it stays.
  // take: what is taken out of the value, from the outside in: { field }, { index } or { over } (another place on every turn of these loops).
  turns(e, sc, ctx, take = [], n = 0) {
    const none = new Map();
    if (!e || n > 200 || ++this.steps > MAX_STEPS) return none;
    const go = (x, s = sc, c = ctx, t = take) => this.turns(x, s, c, t, n + 1), first = take[0], rest = take.slice(1);
    const soft = (l) => new Map([...l].map((x) => [x, 'soft'])), wide = (v) => this.leaves(this.takes(v, take)).some((a) => a.o === 'good' || (a.o === 'private' && a.width === 'wide'));
    const both = (l) => { const x = l.map((y) => y.t); return new Map(!x.length ? [] : [...x[0]].filter(([k]) => x.every((y) => y.has(k)) && !l.some((y) => y.tests.has(k) && l.some((z) => z !== y && this.meets(y.v, z.v)))).map(([k]) => [k, x.every((y) => y.get(k) === 'sure') ? 'sure' : 'soft'])); };
    const bound = (b, c) => {
      if (b.b === 'param') { const a = c && c.args[b.i]; return !a ? none : a.bind ? bound({ ...a.bind, take: [...(a.bind.take || []), ...(b.take || [])] }, c.up) : go(a.e, a.sc, c.up, [...(b.take || []), ...take]); }
      if (b.b === 'expr') return go(b.e, b.at, c, [...(b.take || []), ...take]);
      if (b.b === 'each') return go(b.e, b.at, c, [{ over: [b.loop] }, ...(b.take || []), ...take]);
      return none;
    };
    if (!take.length && ['num', 'binary', 'cast', 'id'].includes(e.e)) {
      const sum = this.count(e, sc, ctx, 0, true);
      if (sum) return new Map(sum.vars.size && this.each(sum) ? [...sum.vars].map((x) => [x, 'sure']) : []);
    }
    switch (e.e) {
      case 'id': { const b = this.find(sc, e.name); return b ? bound(b, ctx) : this.isLedger(e, sc) && !take.length ? this.moved(this.field(e, sc), 'read', sc, ctx) : none; }
      case 'member': return go(e.x, sc, ctx, [{ field: e.name }, ...take]);
      case 'index': {
        const sum = this.count(e.n, sc, ctx), t = sum ? none : this.turns(e.n, sc, ctx, [], n + 1), one = [...t.keys()];
        if (one.length === 1 && t.get(one[0]) === 'sure' && this.changes(e.n, sc, ctx).size === 1) return go(e.x, sc, ctx, [{ over: one }, ...take]);
        return go(e.x, sc, ctx, [e.n.e === 'num' ? { index: Number(e.n.v) } : sum && sum.vars.size && this.each(sum) ? { over: [...sum.vars] } : { index: null }, ...take]); }
      case 'cast': return this.width(e.type, sc.scope) === 'wide' ? go(e.x) : none;
      case 'several': return go(e.items.at(-1));
      case 'cond': { const t = this.changes(e.test, sc, ctx); return both([[e.a, e.sa], [e.b, e.sb]].map(([x, s]) => ({ t: go(x, s || sc), v: this.takes(this.value(x, s || sc, ctx), take), tests: t }))); }
      case 'list': {
        if (!first) return this.beside(e.items, sc, ctx, n);
        if (e.items.some((x) => x.e === 'spread')) return none;
        if (first.index !== undefined && first.index !== null) return e.items[first.index] ? go(e.items[first.index], sc, ctx, rest) : none;
        const v = e.items.map((x) => this.takes(this.value(x, sc, ctx), rest)), t = both(e.items.map((x, i) => ({ t: go(x, sc, ctx, rest), v: v[i], tests: none })));
        // Another item on every turn is another value when no two of them can be the same.
        if (first.over && v.every((x, i) => v.every((y, j) => j <= i || !this.meets(x, y)))) for (const l of first.over) t.set(l, v.every((x) => x.every((a) => a.o === 'const')) ? 'sure' : 'soft');
        return t;
      }
      case 'struct': {
        if (!first) return this.beside(e.fields.map((f) => f.e), sc, ctx, n);
        const x = this.typed(e.type, sc.scope), at = x && x.decl && x.decl.fields ? x.decl.fields.findIndex((f) => f.name === first.field) : -1, f = e.fields.some((y) => y.spread) ? null : e.fields.find((y) => y.name === first.field) || (e.fields[at] && !e.fields[at].name ? e.fields[at] : null);
        return f ? go(f.e, sc, ctx, rest) : none;
      }
      case 'call': {
        if (e.f.e !== 'id' || this.find(sc, e.f.name)) return this.isLedger(e.f, sc) && e.f.e === 'member' && !take.length ? this.moved(this.field(e.f, sc), e.f.x.e === 'id' ? e.f.name : '', sc, ctx) : none;
        const std = this.std(sc.scope, e.f.name), hits = COMMITS.has(std) ? [] : this.look(sc.scope, e.f.name) || [];
        if (hits.length) return both(hits.flatMap(({ decl: d }) => {
          if (d.d === 'witness') { const t = wide(this.value(e, sc, ctx)) ? new Map([...soft(take.flatMap((x) => x.over || [])), ...this.around(sc, ctx).map((l) => [l, 'sure'])]) : none; return [{ t, v: [], tests: none }]; }
          const c = d.d === 'circuit' && this.into(e, sc, ctx);
          return c ? (d.returns || []).map((x) => ({ t: go(x.e, x.sc, c), v: this.takes(this.value(x.e, x.sc, c), take), tests: new Set(x.sc.tests.flatMap((t) => [...this.changes(t.e, t.sc, c)])) })) : [{ t: none, v: [], tests: none }];
        }));
        if (HASHES.has(std) || COMMITS.has(std) || std === 'evolveNonce') return take.length ? none : this.beside(e.args, sc, ctx, n);
        if (std === 'degradeToTransient' || std === 'upgradeFromTransient' || std === 'disclose') return go(e.args[0]);
        // A list made by a small function: another place in it is another value when the function gives a new one for each item.
        if (std === 'map' && first) {
          const f = e.args[0], at = f && this.where(e, sc), made = !f ? [] : f.e === 'lambda' ? (f.rets || []).map((x) => ({ x, c: ctx, loop: f.at.loops.at(-1) }))
            : f.e === 'id' ? (this.look(sc.scope, f.name) || []).flatMap((h) => (this.calls.get(h.decl) || []).filter((c) => c.at === at && c.args.some((a) => a.bind)).flatMap((c) => (h.decl.returns || []).map((x) => ({ x, c: { args: c.args, up: ctx, at, loops: c.sc.loops }, loop: c.args.find((a) => a.bind).bind.loop })))) : [];
          return both(made.map(({ x, c, loop }) => { const t = go(x.e, x.sc, c, rest), own = t.get(loop); t.delete(loop); if (own && first.over) for (const l of first.over) t.set(l, own); return { t, v: this.takes(this.value(x.e, x.sc, c), rest), tests: new Set(x.sc.tests.flatMap((y) => [...this.changes(y.e, y.sc, c)])) }; }));
        }
        return none;
      }
      default: return none;
    }
  }
  takes(v, take) { for (const t of take) v = this.take(v, t.over ? { index: null } : t); return v; }
  // Values side by side, in a hash or a list: new when one of them surely is. Another place in a list of secrets counts only when no
  // other secret stays: beside one that does, it may be a name or a mark that comes twice.
  beside(list, sc, ctx, n) {
    const all = list.map((x) => ({ t: this.turns(x, sc, ctx, [], n + 1), secret: this.leaves(this.value(x, sc, ctx)).some((a) => a.o === 'good' || [a, ...(a.fresh || [])].some((y) => y.o === 'private' && y.width === 'wide')) })), out = new Map();
    for (const { t } of all) for (const [l, how] of t) if (how === 'sure' || (!out.has(l) && all.every((x) => !x.secret || x.t.has(l)))) out.set(l, how);
    return out;
  }
  meets(v, w) { return v.some((x) => w.some((y) => this.share(x, y))); }
  // The loops that move a ledger number one way only, on every turn. read: how it is read.
  moved(field, read, sc, ctx) {
    if (!field || this.busy.has(field)) return new Map();
    this.busy.add(field);
    const step = (e, s) => { const c = e && this.count(e, s, null); return !!c && !c.vars.size && c.at(new Map()) >= 1; }, bare = (e) => (e.e === 'cast' ? bare(e.x) : e);
    const me = (e, s) => { const x = bare(e); return x.e === 'id' ? !this.find(s, x.name) && this.field(x, s) === field : x.e === 'call' && x.f.e === 'member' && x.f.name === 'read' && me(x.f.x, s); };
    const kind = (m, loop) => {
      if (m.by) return m.on.e !== 'id' ? '' : read === 'read' && ['increment', 'decrement'].includes(m.by) && step(m.arg, m.sc) ? m.by : read === 'length' && /^pushFront/.test(m.by) ? 'increment' : read === 'firstFree' && ['insert', 'insertHash'].includes(m.by) ? 'increment' : '';
      const e = bare(m.e);
      if (read !== 'read') return '';
      if (e.e === 'binary' && e.op === '+') return (me(e.l, m.sc) && step(e.r, m.sc)) || (me(e.r, m.sc) && step(e.l, m.sc)) ? 'increment' : '';
      if (e.e === 'binary' && e.op === '-') return me(e.l, m.sc) && step(e.r, m.sc) ? 'decrement' : '';
      if (e.e === 'call' && e.f.e === 'id' && (HASHES.has(this.std(m.sc.scope, e.f.name)) || this.std(m.sc.scope, e.f.name) === 'evolveNonce') && e.args.some((x) => me(x, m.sc) || (x.e === 'list' && x.items.some((y) => me(y, m.sc))))) return 'new';   // a chain of hashes
      return this.turns(m.e, m.sc, null).get(loop) === 'sure' ? 'new' : '';
    };
    const moves = this.moves.filter((m) => m.field === field), out = new Map();
    for (const l of this.around(sc, ctx)) {
      const here = moves.map((m) => ({ m, at: this.within(m.sc, l) })).filter((x) => x.at.length), kinds = here.map((x) => kind(x.m, l));
      if (here.some((x) => x.at.includes(true)) && kinds[0] && kinds.every((k) => k === kinds[0]) && (kinds[0] !== 'new' || (here.length === 1 && here[0].at.length === 1))) out.set(l, 'sure');
    }
    this.busy.delete(field);
    return out;
  }
  // Arithmetic on loop numbers and fixed numbers alone: { vars, at (its value on one turn) }, or null for anything else.
  // loose: something that stays the same through every loop may be added to them; only what differs from turn to turn is told then.
  count(e, sc, ctx, n = 0, loose = false) { return this.once(`count${loose}${!n}`, e, sc, ctx, () => this.counted(e, sc, ctx, n, loose)); }
  counted(e, sc, ctx, n, loose) {
    if (n > 40 || ++this.steps > MAX_STEPS) return null;
    if (e.e === 'num') { const v = Number(String(e.v).replace(/_/g, '')); return { vars: new Set(), at: () => v }; }
    if (e.e === 'cast') { const c = this.count(e.x, sc, ctx, n + 1, loose), x = this.typed(e.type, sc.scope); return c && x && !x.decl && x.t.name === 'Boolean' ? (c.plus ? null : { ...c, at: (t) => (c.at(t) ? 1 : 0) }) : c; }
    const stays = () => (loose && n && !this.changes(e, sc, ctx).size ? { vars: new Set(), at: () => 0, plus: true } : null);
    if (e.e === 'binary' && ['+', '-', '*'].includes(e.op)) {
      const [l, r] = [this.count(e.l, sc, ctx, n + 1, loose), this.count(e.r, sc, ctx, n + 1, loose)];
      return l && r && !(e.op === '*' && (l.plus || r.plus)) ? { vars: new Set([...l.vars, ...r.vars]), plus: l.plus || r.plus, at: (t) => (e.op === '+' ? l.at(t) + r.at(t) : e.op === '-' ? l.at(t) - r.at(t) : l.at(t) * r.at(t)) } : stays();
    }
    let b = e.e === 'id' ? this.find(sc, e.name) : null, c = ctx;
    if (b && b.b === 'param' && c && c.args[b.i] && !b.take) { const a = c.args[b.i]; if (a.e) return this.count(a.e, a.sc, c.up, n + 1, loose) || stays(); b = a.bind; }
    if (b && b.b === 'expr' && !b.take) return this.count(b.e, b.at, c, n + 1, loose) || stays();
    if (!b || b.b !== 'count') return stays();
    const { loop } = b;
    return { vars: new Set([loop]), at: (t) => t.get(loop) };
  }
  // Every value it takes, or null when a loop's length isn't written as a number.
  values(sum) {
    let turns = [new Map()];
    for (const l of sum.vars) { if (!(l.to >= l.from) || turns.length * (l.to - l.from) > 5000) return null; turns = turns.flatMap((t) => Array.from({ length: l.to - l.from }, (_, i) => new Map(t).set(l, l.from + i))); }
    this.steps += turns.length;
    return turns.map((t) => sum.at(t));
  }
  each(sum) {   // another value on every turn? With lengths that aren't numbers: one loop, or places like row * width + column
    const all = this.values(sum);
    if (all) return new Set(all).size === all.length;
    const l = [...sum.vars], at = (a, b) => sum.at(new Map(l.map((x, i) => [x, i ? b : a])));
    return l.length === 1 ? at(1) !== at(2) : l.length === 2 && at(1, 2) !== at(2, 1) && at(0, 1) !== at(0, 2) && at(1, 0) !== at(2, 0);
  }
  text(list) { return this.leaves(list).map((a) => (a.form ? a.form.key : `${a.o}:${a.from || a.what || a.why}${a.path || ''}@${a.site || ''}`)).join('|'); }
  // Can two openings be one and the same? A secret of its own (another witness, another argument, another place in a list) is another one.
  share(x, y) {
    if (x.form && y.form) return this.alikeForms(x.form, y.form);
    if (x.form || y.form) return false;
    if (x.o === 'const' && y.o === 'const') return !this.apart(x, y);
    if (x.o !== y.o) return false;
    if (x.o !== 'private') return this.alike(x, y) === 2;
    return (x.who || x.from) === (y.who || y.from) && x.site === y.site && this.meet(x, y);
  }
  // Two hashes can be the same unless something in them is surely different.
  alikeForms(f, g) {
    if (f.fn !== g.fn) return false;
    if (++this.steps > MAX_STEPS || !f.seq || !g.seq) return true;
    if (f.seq.length !== g.seq.length) return this.sameForm(f, g) > 0;
    const secret = (a) => a.o === 'good' || (a.o === 'private' && a.width === 'wide') || (!!a.form && a.o === 'group' && !!a.form.seq && a.form.seq.flat().some(secret));
    // With one secret the same in both, another one beside it may be a name or a mark: only a witness asked again is new for sure.
    const one = f.seq.some((l, i) => l.some(secret) && l.some((a) => g.seq[i].some((b) => secret(a) && secret(b) && this.share(a, b))));
    return f.seq.every((l, i) => l.some((a) => g.seq[i].some((b) => !this.apart(a, b, one))));
  }
  // Surely two different values, side by side in a hash? one: another secret is the same in both.
  apart(x, y, one = false) {
    if (this.differ(x, y)) return true;
    if (x.form && y.form) return !this.alikeForms(x.form, y.form);
    if (x.o === 'const' && y.o === 'const') {
      const v = [x, y].map((a) => a.spot || (/^\d+$/.test(a.what || '') ? new Set([Number(a.what)]) : null));
      return x.turns || y.turns ? !!v[0] && !!v[1] && ![...v[0]].some((z) => v[1].has(z)) : this.alike(x, y) === 0;
    }
    if (x.form || y.form) return (x.form ? y : x).o === 'const';
    if (x.o !== 'private' || y.o !== 'private' || x.width !== 'wide' || y.width !== 'wide' || this.share(x, y)) return false;
    return !one || ((x.who || '') !== (y.who || '') || x.site !== y.site ? !!(x.who && y.who) : false);
  }
  // assert(a != b), on every call: the two differ.
  differ(x, y) {
    const it = (a) => (a.cut ? null : a.o === 'private' && !a.form ? `${a.who || a.from}${a.path || ''}@${a.site || ''}` : a.o === 'shown' && (a.src || []).length === 1 && a.src[0].startsWith('param:') ? `${a.src[0]}@` : null), [p, q] = [it(x), it(y)];
    return !!p && !!q && p !== q && !/\*/.test(p + q) && (this.unlike || []).some(([a, b]) => (a === p && b === q) || (a === q && b === p));
  }
  // What the asserts of one exported circuit say to be different, when they are passed on every call.
  enter(circuit, w) {
    const root = (c, x) => { while (x && x.call) { c = x.call.sc.circuit; x = x.more; } return c; }, top = root(circuit, w), plain = (sc, late) => !sc.path.length && !sc.loops.length && !late;
    const always = (sc, x, late) => { if (!plain(sc, late)) return false;   // a way out after the assert doesn't matter
      for (; x && x.call; x = x.more) if (!plain(x.call.sc, x.call.sc.circuit.leaves)) return false; return true; };
    const it = (l) => (l.length === 1 && !l[0].form && !l[0].cut && ['private', 'shown'].includes(l[0].o) ? `${l[0].o === 'private' ? `${l[0].who || l[0].from}${l[0].path || ''}` : (l[0].src || []).join()}@${l[0].site || ''}` : null);
    top.unlike ||= this.apartBy.flatMap(({ e, sc, late }) => (this.reached(sc.circuit) || []).filter((x) => root(sc.circuit, x) === top && always(sc, x, late)).map((x) => [e.l, e.r].map((y) => it(this.leaves(this.value(y, sc, x.ctx)))))).filter(([a, b]) => a && b);
    this.unlike = top.unlike;
  }
  meet(x, y) {
    const [a, b] = [x, y].map((v) => { let k = 0; return (v.path || '').split(/(?=[.[])/).filter(Boolean).map((p) => (p[0] !== '[' ? p : [(v.spots || [])[k++], p])); });
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      if (typeof a[i] === 'string' || typeof b[i] === 'string') { if (a[i] !== b[i]) return false; continue; }
      const [p, q] = [a[i], b[i]].map(([set, t]) => (t === '[*]' ? set || null : new Set([Number(t.slice(1, -1))])));
      if (p && q && ![...p].some((z) => q.has(z))) return false;
    }
    return true;
  }
}

/** Reads Compact files together. files: Map of path (with "/") -> text.
 *  Returns { gaps, seals, discloses, openings, ownKey }:
 *  gaps      what couldn't be read: { kind: 'unread' | 'missing' | 'strange', file, line, why | name }
 *  seals     each commitment: { file, line, circuit, opening, verdict: 'good' | 'weak' | 'unsure', why, via }
 *  discloses each disclose(): { file, line, col, circuit, text, inHash, known (nothing private), sealed (only commitments),
 *            own (the caller's own key), src (the private inputs in it), ways (how many ways it is reached), yesNo (by its form) }
 *  ownKey    where the caller's own key is written to the ledger
 *  openings  the inputs that open a commitment, as midnight-shield names them ("witness:nonce") */
export function readContract(files) {
  try { return follow(files); }
  catch (e) { if (!(e instanceof RangeError)) throw e; return { gaps: [{ kind: 'large', file: slash([...files.keys()][0]), line: 1 }], seals: [], discloses: [], openings: [], ownKey: [], writes: [], told: [] }; }   // nested deeper than this program can go
}
function follow(files) {
  const read = new Map(), gaps = [];
  for (const [name, src] of files) {
    const file = slash(name);
    try { read.set(file, { decls: new Reader(lex(String(src).replace(/^\uFEFF/, '')), read.size).program() }); }
    catch (e) { if (!(e instanceof ReadError) && !(e instanceof RangeError)) throw e; read.set(file, { decls: [], broken: true }); gaps.push({ kind: 'unread', file, line: e.line || 1, why: e instanceof RangeError ? 'it is nested too deep' : e.message }); }
  }
  // "include" puts another file's text in place, so what is included is read as part of the file that includes it.
  const inside = new Set(), missing = (file, d) => { if (!gaps.some((g) => g.kind === 'missing' && g.file === file && g.name === d.path)) gaps.push({ kind: 'missing', file, line: d.line, name: d.path }); };
  const own = (decls, file) => { for (const d of decls) { d.file = file; if (d.d === 'module') own(d.decls, file); } };
  for (const [f, x] of read) own(x.decls, f);
  const spread = (decls, stack) => decls.flatMap((d) => {
    if (d.d === 'module') return [{ ...d, decls: spread(d.decls, stack) }];
    if (d.d !== 'include') return [{ ...d }];
    const target = resolve(read, d.file, d.path) || resolve(read, stack[0], d.path);
    if (!target) { missing(d.file, d); return []; }
    if (stack.includes(target)) return [];
    inside.add(target);
    return spread(structuredClone(read.get(target).decls), [...stack, target]);   // a copy: what a name in it means depends on who includes it
  });
  const whole = new Map([...read].map(([f, x]) => [f, { decls: spread(x.decls, [f]) }]));
  for (const f of inside) if (!whole.has(f)) continue; else whole.get(f).part = true;
  const done = new Map();
  for (const [f, x] of whole) if (!x.part) namesIn(whole, f, gaps, done);
  const fo = new Follower(done);
  for (const [f, scope] of done) {
    const decls = flat(whole.get(f).decls), exported = new Set(decls.filter((d) => d.d === 'export').flatMap((d) => d.names));
    for (const d of decls) if (d.d === 'circuit' && exported.has(d.name)) d.exported = true;
    for (const d of decls) if (d.d === 'circuit') fo.walk(d, view(scope, d.mod));
  }
  // With a file missing, its names are unknown too: the missing file is what to fix, so it is the only thing said.
  if (!gaps.length) for (const x of fo.strange) if (!gaps.some((g) => g.kind === 'strange' && g.file === x.sc.circuit.file && g.name === x.name)) gaps.push({ kind: 'strange', file: x.sc.circuit.file, line: x.e.line, name: x.name });
  const at = (x) => ({ file: x.sc.circuit.file, line: x.e.line, col: x.e.col, circuit: x.sc.circuit.name });
  const out = fo.discloses.flatMap((d) => (fo.reached(d.sc.circuit) || [{ ctx: null }]).flatMap((w) => d.e.args.flatMap((a) => fo.leaves(fo.value(a, d.sc, w.ctx)))));
  fo.out = out;
  const seals = [], openings = [], uses = new Map();
  // The same private values, reached the same way: used to see two values under one opening.
  const which = (list, e, sc, ctx) => fo.text(list) + (fo.leaves(list).some((a) => a.o === 'other' || /\*/.test(a.path || '')) || several(list) ? fo.same(e, sc, ctx) : ''), several = (l) => l.length > 1 || l.some((a) => a.o === 'parts' && a.items.some((x) => several(x.v)));
  // Of two seals on the two sides of one "if" only one is made: when it is the same "if" in the same call, and its answer doesn't
  // change while the opening stays.
  const either = (u, v) => u.path.some(([k, side, ways]) => v.path.some(([k2, s2]) => k2 === k && s2 !== side) && [...ways].every((l) => u.fresh.has(l) && v.fresh.has(l)));
  // v[place] under k[place]: whatever the place is, one opening goes with one value. The two lists, when they stay the same.
  // list itself: [o, o] holds one opening at two places.
  const paired = (what, opening, sc, ctx) => {
    const one = (v) => v.length === 1 && (v[0].o === 'private' || v[0].o === 'public');
    const l = [what, opening].map((e) => {
      let s = sc, c = ctx;
      for (let n = 0; e.e === 'id' && n < 40; n++) { const b = fo.find(s, e.name), a = b && b.b === 'param' && !b.take && c && c.args[b.i]; if (b && b.b === 'expr' && !b.take) [e, s] = [b.e, b.at]; else if (a && a.e) [e, s, c] = [a.e, a.sc, c.up]; else return null; }
      return e.e === 'index' && fo.changes(e.n, s, c).size && !fo.changes(e.x, s, c).size && one(fo.value(e.x, s, c)) ? { list: fo.same(e.x, s, c), place: fo.same(e.n, s, c) } : null;
    });
    return l[0] && l[1] && l[0].place === l[1].place ? l.map((x) => `${x.list}[=]`) : null;
  };
  for (const c of fo.commits) {
    const place = { ...at(c), opening: c.bare || c.e.args.length !== 2 ? '?' : short(c.e.args[1]) };
    if (c.bare || c.e.args.length !== 2) { seals.push({ ...place, verdict: 'unsure', why: 'the function is handed on instead of called, so its opening can\'t be seen', via: [] }); continue; }
    const ways = fo.reached(c.sc.circuit);
    if (!ways) { seals.push({ ...place, verdict: 'unsure', why: 'it is reached in too many ways to follow', via: [] }); continue; }
    const [what, opening] = c.e.args, found = [];
    for (const w of ways) {
      fo.enter(c.sc.circuit, w);
      const inside = fo.value(what, c.sc, w.ctx), known = fo.known(inside) && !fo.leaves(inside).some((a) => a.own);
      // Put together from pieces: public if every piece is, else not something this reader can judge.
      const v = fo.value(opening, c.sc, w.ctx).map((a) => { if (a.o !== 'parts') return a; const l = fo.leaves([a]); return l.length && l.every((x) => x.o === 'const' || x.o === 'public') ? { o: 'const', what: short(opening) } : { o: 'other', why: 'it is put together from pieces' }; }), via = w.via;
      const say = (verdict, why) => found.push({ verdict, why, via });
      // One opening for two values, also when one of them is known: whoever compares the two seals can tell which it is.
      const [val, by] = paired(what, opening, c.sc, w.ctx) || [which(inside, what, c.sc, w.ctx), fo.same(opening, c.sc, w.ctx)], loops = fo.around(c.sc, w.ctx), fresh = fo.turns(opening, c.sc, w.ctx), path = [];
      for (let sc = c.sc, x = w; sc; sc = x && x.call && x.call.sc, x = x && x.more) {
        let at = ''; for (let k = x && x.ctx; k; k = k.up) at += `<${k.at}`;
        for (const [id, side, t] of sc.path) path.push([`${id}${at}`, side, new Set([...fo.changes(t.e, t.sc, x && x.ctx)].filter((l) => loops.includes(l)))]);
      }
      const k = `${c.sc.circuit.file}|${w.root}`, list = uses.get(k) || [], secret = v.filter((a) => a.o === 'private' || a.o === 'good'), use = { val, by, path, fresh, known, secret, line: c.e.line, moves: fo.changes(what, c.sc, w.ctx).size > 0 };
      const twice = list.find((u) => (u.val !== val || (u.by !== by && u.moves && use.moves)) && !(known && u.known) && !either(u, use) && u.secret.some((x) => secret.some((y) => fo.alike(x, y) === 2 || fo.share(x, y))));
      if (twice) say('unsure', `the same opening (${short(opening)}) seals another value too${twice.line === c.e.line ? '' : `, on line ${twice.line}`}: equal values then look equal`);
      list.push(use); uses.set(k, list);
      if (known) continue;   // nothing private is sealed here
      const real = v.some((a) => !a.pick) ? v.filter((a) => !a.pick) : v;   // which of several secrets it is, is no matter
      const fixed = v.find((a) => a.o === 'const'), pub = v.find((a) => a.o === 'public'), few = v.find((a) => a.o === 'private' && a.width === 'short'), odd = real.find((a) => a.o === 'other' || a.o === 'shown' || (a.o === 'private' && a.width !== 'wide'));
      if (fixed) say('weak', `its opening is fixed in the code (${fixed.what})`);
      else if (pub) say('weak', `its opening is public (${pub.what})`);
      else if (few) say('weak', `its opening has too few values to be a secret (${few.from}${few.path || ''}${few.cut ? ', cut down to a small number' : ''})`);
      else if (!v.length || odd) say('unsure', odd && odd.o !== 'private' ? odd.why : odd ? `the type of ${odd.from}${odd.path || ''} doesn't say that it is a 32-byte secret` : 'its opening can\'t be found');
      else {
        openings.push(...real);
        // An opening worked out from a secret is no secret when the contract publishes it, or all it is made from.
        const seen = Math.max(...real.map((a) => fo.readable(a, a.form ? out : out.filter((y) => y.o !== 'private'))));   // published as it is: midnight-shield's entry says it
        if (seen === 2) say('weak', `its opening (${short(opening)}) is a value the contract publishes, or is made only from such values and ones with few possibilities`);
        else if (real.some((a) => fo.tied(a))) say('unsure', `the contract compares its opening (${short(opening)}) with a value others know or can try, so a call that lands can give it away`);
        else if (seen) say('unsure', `its opening (${short(opening)}) could be a value the contract publishes`);
        const secrets = fo.leaves(inside).filter((a) => a.o !== 'const' && a.o !== 'public');
        if (secrets.length && secrets.every((a) => real.some((y) => fo.alike(a, y) === 2))) say('unsure', 'its opening is the same value that is sealed');
        if (fo.steps > MAX_STEPS) say('unsure', 'the contract is too large to follow it to the end');
        const other = fo.changes(what, c.sc, w.ctx);
        if (real.some((a) => a.again) || loops.some((l) => !(l.to - l.from <= 1) && !fresh.has(l) && other.has(l))) say('unsure', `the same opening (${short(opening)}) is used on every turn of a loop: equal values then look equal`);
      }
    }
    const worst = ['weak', 'unsure'].find((x) => found.some((f) => f.verdict === x));
    if (!worst) { seals.push({ ...place, verdict: 'good', why: '', via: [] }); continue; }
    const seen = new Set();
    for (const f of found.filter((x) => x.verdict === worst)) { const k = `${f.why}|${f.via[0] || ''}`; if (!seen.has(k)) { seen.add(k); seals.push({ ...place, ...f }); } }
  }
  const yesNo = (e, sc) => {   // is it a yes/no whatever is passed in?
    if (e.e === 'binary') return ['==', '!=', '<', '<=', '>', '>=', '&&', '||'].includes(e.op);
    if (e.e === 'cast') return e.type.name === 'Boolean';
    const b = e.e === 'id' ? fo.find(sc, e.name) : null;
    if (b) return b.type ? b.type.name === 'Boolean' && !b.take : b.b === 'expr' && !b.take && yesNo(b.e, b.at);
    if (e.e === 'call' && e.f.e === 'id') { const l = fo.look(sc.scope, e.f.name) || []; return l.length > 0 && l.every((x) => x.decl.type && x.decl.type.name === 'Boolean'); }
    return (e.e === 'unary' && yesNo(e.x, sc)) || ['true', 'false'].includes(e.name);
  };
  const discloses = fo.discloses.map((d) => {
    const reached = fo.reached(d.sc.circuit), ways = reached || [{ ctx: null }];
    const v = ways.flatMap((w) => d.e.args.flatMap((a) => fo.leaves(fo.value(a, d.sc, w.ctx)))), open = (a) => a.o !== 'const' && a.o !== 'public';
    // The openings in it, each with its field: "witness:note.r" also when the whole note is published.
    const opens = [...new Set(v.flatMap((a) => (a.o === 'private' && !a.form ? openings.filter((y) => y.o === 'private' && !y.form && fo.alike(a, y) > 0).map((y) => `${a.from}${(y.path || '').length > (a.path || '').length ? y.path : a.path || ''}`) : [])))].sort();
    return { ...at(d), opens: opens.length ? opens : null, text: short(d.e), inHash: d.inHash, known: !!reached && v.length > 0 && !v.some(open), sealed: !!reached && v.length > 0 && v.every((a) => !open(a) || a.sealed),
      own: v.some((a) => a.own), src: fo.srcOf(v), all: [...new Set([...fo.srcOf(v), ...v.flatMap((a) => (a.form ? fo.sources(a.form) : []))])], fresh: [...new Set(v.flatMap((a) => (a.o === 'shown' ? [] : a.form ? fo.sources(a.form, true) : fo.srcOf([a]))))], ways: ways.length, top: ways.every((w) => !w.call),
      // For the map: is it, as far as the code shows, the input itself (no hash), and is it a number?
      plain: v.length > 0 && v.every((a) => !open(a) || (a.o === 'private' && !a.form)), wide: v.some((a) => a.o === 'private' && !a.form && fo.number(a) && !fo.bit(a) && !fo.named(a)), yesNo: d.e.args.length === 1 && yesNo(d.e.args[0], d.sc) };
  });
  // assert(amount == price): a call that lands says so to everybody, and the compiler asks for no disclose().
  // Compared with 0 it says "nothing yet", which is a note like a limit (<=, >=).
  const told = [], nought = (a) => a.o === 'const' && /^(0|0x0+|false|default\b.*)$/.test(String(a.what));
  const held = fo.held(), turned = { '<': '>', '<=': '>=', '>': '<', '>=': '<=' }, count = (l) => new Set(fo.fresh(l).filter((a) => !fo.open(a)).map((a) => `${a.from}${a.path}`)).size;
  // What is left of the two sides without what stands on both: "a + x == p + x", and two hashes that differ in one place.
  const bare = (l, r) => {
    const [x, y] = [l[0], r[0]];
    if (l.length !== 1 || r.length !== 1) return [l, r];
    if (x.form && y.form && x.form.fn === y.form.fn && x.form.seq && y.form.seq && x.form.seq.length === y.form.seq.length) {
      const left = x.form.seq.map((a, i) => [a, y.form.seq[i]]).filter(([a, b]) => !(a.length === 1 && b.length === 1 && fo.alike(a[0], b[0]) === 2));
      return left.length ? [left.flatMap(([a]) => a), left.flatMap(([, b]) => b)] : [l, r];
    }
    if (![x, y].every((a) => a.o === 'other' && a.sum && (a.src || []).length <= a.fresh.length)) return [l, r];
    const b = [...y.fresh], a = x.fresh.filter((z) => { const i = b.findIndex((w) => fo.alike(z, w) === 2); if (i >= 0) b.splice(i, 1); return i < 0; });
    return a.length < x.fresh.length ? [a, b.length ? b : [{ o: 'public', what: 'the other side' }]] : [l, r];
  };
  // A hash that others can make, all but a number: they try the numbers.
  const hidden = (a) => (a.form && a.form.seq ? a.form.seq.flat().flatMap(hidden) : fo.fresh([a]));
  // Another call of a witness whose answer the contract publishes: it may well give the same answer.
  const again = (a) => a.o === 'private' && !a.form && !!a.who && out.some((y) => y.o === 'private' && !y.form && y.who === a.who && (y.path || '') === (a.path || ''));
  const tryable = (a) => !!a.form && !!a.form.seq && a.form.seq.every((alts) => alts.every((x) => fo.open(x) || (x.o === 'private' && x.width === 'short') || tryable(x)));
  for (const { l: whole, r: right, c } of fo.compared()) for (const op of held.get(c.e) || []) if (op !== '!=') for (const [l, r] of [bare(whole, right)]) for (const [p, q] of [[l, r], [r, l]]) if (q.every((a) => fo.open(a) || again(a))) {
    // A number, or worked out from numbers alone. What the contract publishes anyway is no news.
    const news = p.filter((a) => !a.sealed && !a.pick && !a.yesNo && (a.o === 'private' ? fo.number(a) && !fo.open(a) : a.form && a.form.seq && !a.few ? tryable(a) && hidden(a).some((x) => !fo.open(x)) : a.o === 'other' && (a.sum || a.few) && (a.fresh || []).some((x) => !fo.open(x))));
    if (!news.length) continue;
    const sign = op === 'maybe' ? c.e.op : op, fixed = q.every((a) => a.o === 'const');
    // Nothing yet, or a yes/no that has to be yes: no amount. "a - price == 0" is one.
    const none = (q.every(nought) && !news.some((a) => a.minus && count([a]) === 1)) || (fixed && news.every((a) => fo.bit(a)));
    told.push({ ...at(c), sure: op !== 'maybe' && !(fixed && news.every((a) => count([a]) > 1)), text: short(c.e.bare ? c.e.l : c.e), side: p === l ? sign : turned[sign] || sign, with: short(p === l ? c.e.r : c.e.l), nought: none, names: [...new Set(fo.srcOf(news).map((x) => x.replace(/\[(\d+|\*)\]/g, '[]')))] });
  }
  // Held from both sides by the same value it is that value.
  for (const t of told) t.exact = !t.nought && t.sure && (t.side === '==' || told.some((u) => u !== t && u.circuit === t.circuit && u.with === t.with && u.names.join() === t.names.join() && u.sure && u.side[0] !== t.side[0] && /^[<>]/.test(u.side)));
  const ownKey = fo.ownKey.filter((x) => (fo.reached(x.sc.circuit) || [{ ctx: null }]).some((w) => fo.leaves(fo.value(x.e, x.sc, w.ctx)).some((a) => a.own))).map(at);
  // What each ledger write puts there: only seals and public data, or something else?
  const writes = fo.ownKey.map((x) => ({ file: x.sc.circuit.file, line: x.line, sealed: (fo.reached(x.sc.circuit) || [{ ctx: null }]).every((w) => fo.leaves(fo.value(x.e, x.sc, w.ctx)).every((a) => a.o === 'const' || a.o === 'public' || a.sealed)) }));
  const rest = [...new Set(openings.flatMap((a) => (a.form ? fo.sources(a.form) : [`${a.from}${a.path || ''}`])))].sort();
  // Past the limit the rest wasn't looked at, also where there is no seal to say so.
  if (fo.steps > MAX_STEPS || fo.deep) gaps.push({ kind: 'large', file: [...done.keys()][0], line: 1 });
  return { gaps, seals, discloses, openings: rest, ownKey, writes, told };
}
