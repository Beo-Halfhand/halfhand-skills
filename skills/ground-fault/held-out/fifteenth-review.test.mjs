// Held-out tests, fifteenth review (0.2.1): the promises 0.2.1 reworded or added.
//  - GF-14 (96ca31), new part: in a folder given with --contract it reads the .compact files, and nothing else;
//  - GF-39 (a948c5), new part: a table row without outer `|` is a row like any other;
//  - GF-65 (38841f): what midnight-shield's file shows going public; an opening that is published is named as one;
//  - GF-66 (83dd09): what neither the file nor the code settles is a LIMIT finding (GF-S04), never a pass;
//  - GF-68 (30ddfe): the opening of every persistentCommit and transientCommit is followed through the code
//    (first written against 9aae1a; 30ddfe moved one opening for two values from a LEAK to GF-S04, and added published hashes);
//  - GF-69 (1fe434): a public number, Counter or own type in a SPEC card is a finding unless the card says it is no amount;
//  - GF-70 (8db783): in_range beside a total, goal or cap is not fully counted; per_action with rounds gets a note.
// Written from README.md, SKILL.md and references/ alone; the checker is run as a black box. For every way in a promise
// names there is a bad case that must be reported and an honest neighbour, as close to it as I could make it, that must not.
// The contracts are inline and compile with compactc 0.38.0 (--skip-zk), except where a check is about code that can't
// be read. To compile them yourself: GF15_WRITE=<empty folder> node held-out/fifteenth-review.test.mjs writes them out.
// The maps are made by hand in midnight-shield 0.6.1's shape (see shield-contracts/*.json); no weak commitment is marked
// MS004 in them, so what is found about an opening was found in the code.
// Six checks are left failing, marked KNOWN FAILING: there the checker doesn't do what the README (or rules.md) says.
// covers: GF-14@96ca31
// covers: GF-39@a948c5
// covers: GF-65@38841f
// covers: GF-66@83dd09
// covers: GF-68@30ddfe
// covers: GF-69@1fe434
// covers: GF-70@8db783
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { base, run, check, file, tmp, ok, finish, L17 } from './_lib.mjs';

// ---- helpers
const HEAD = 'pragma language_version >= 0.28;\nimport CompactStandardLibrary;\n';
const DECL = `${HEAD}export ledger c: Bytes<32>;
export ledger d: Bytes<32>;
witness amount(): Uint<64>;
witness price(): Uint<64>;
witness opening(): Bytes<32>;
`;
/** Where the nth `needle` stands in the text, as midnight-shield gives it: line and column from 1, and the line. */
const at = (src, needle, nth = 1) => {
  let i = -1;
  for (let k = 0; k < nth; k++) i = src.indexOf(needle, i + 1);
  if (i < 0) throw new Error(`"${needle}" is not in the contract`);
  const line = src.slice(0, i).split('\n').length;
  return { loc: { line, col: i - src.lastIndexOf('\n', i - 1) }, snippet: src.split('\n')[line - 1] };
};
const D = (circuit, needle, sources, over = {}) => (src, name) => {
  const { nth, ...rest } = over;
  const e = { circuit, ...at(src, needle, nth), via: 'disclose', sources, protection: 'raw', secretBits: 64, file: name, findings: [], ...rest };
  if (e.protection === 'commit') delete e.secretBits;
  return e;
};
const W = (circuit, needle, target, sources, protection = 'commit', over = {}) => D(circuit, needle, sources, { via: 'ledger write', target, protection, ...over });
const mapOf = (files, entries) => ({ tool: 'midnight-shield', version: '0.6.1', disclosures: entries.map(([name, e]) => e(files[name], name)) });

const written = [];
/** Put files ({ path: text }) in a fresh folder and return it. */
const folder = (files, label) => {
  const d = tmp();
  for (const [p, text] of Object.entries(files)) { mkdirSync(dirname(join(d, p)), { recursive: true }); writeFileSync(join(d, p), text); }
  if (label && process.env.GF15_WRITE) written.push([label, files]);
  return d;
};
/** One design against a map and code: the JSON report, and the text report's last line. contract: paths, or none. */
const see = (map, contract, design = base()) => {
  const p = file(map, 'shield.json'), d = file(design), args = ['--shield', p, ...contract.flatMap(c => ['--contract', c])];
  const r = run(d, ['--format', 'json', ...args]), t = run(d, args);
  const findings = r.json?.findings ?? [];
  return { ...r, findings, find: c => findings.filter(f => f.code === c), text: t.stdout, textCode: t.code, last: t.stdout.trimEnd().split('\n').pop() };
};
/** One contract in one file, with its map. */
const one = (label, src, entries, design) => {
  const files = { 'rice.compact': src };
  return see(mapOf(files, entries.map(e => ['rice.compact', e])), [folder(files, label)], design);
};
const open = r => r.findings.filter(f => f.severity !== 'note' && !f.accepted);
const say = f => `${f.code}${f.variant ? ` ${f.variant}` : ''} ${f.about ?? ''}`;
const show = r => ({ code: r.code, open: open(r).map(say), unchecked: r.json?.shield_unchecked, last: r.last, err: r.stderr?.slice(0, 300) });
const NOTFULL = /NOT A FULL CHECK/;
const acc = (f, over = {}) => ({ rule: f.code, ...(f.variant ? { variant: f.variant } : {}), about: f.about, severity: f.severity, why: 'Our reviewer read that line and it is fine.', ...over });
const accepting = (...a) => base({ accept: [...L17, ...a] });

const quiet = (label, r) => {
  ok(r.code === 0 && r.textCode === 0 && open(r).length === 0, `${label} -> nothing open, exit 0`, show(r));
  ok(r.json?.shield_unchecked === false && !NOTFULL.test(r.last), `${label} -> a full check`, show(r));
};
const leak = (label, r, circuit) => {
  const f = r.find('GF-S03').filter(x => !x.accepted);
  ok(r.code === 1 && f.length > 0 && f.every(x => x.severity === 'leak'), `${label} -> GF-S03, a LEAK, exit 1`, show(r));
  if (circuit) ok(f.some(x => new RegExp(`\\b${circuit}\\b`).test(`${x.about} ${x.what} ${x.why}`)), `${label} -> the finding names ${circuit}`, f.map(x => [x.about, x.what]));
};
const limit = (label, r, kind) => {
  const f = r.find('GF-S04').filter(x => x.variant === kind);
  ok(r.code === 1 && f.length > 0 && f.every(x => x.severity === 'limit' && x.about), `${label} -> GF-S04 kind ${kind}, a LIMIT with an about, exit 1`, show(r));
  ok(r.json?.shield_unchecked === true && NOTFULL.test(r.last), `${label} -> "shield_unchecked": true, and the last line says NOT A FULL CHECK`, show(r));
};

// ==== GF-68: where an opening comes from ====
// [label, contract after DECL, what must come out]. The amount is always amount(), a private Uint<64>.
const seal = (circuit = 'add', needle = 'c = ') => W(circuit, needle, 'c', ['witness:amount']);
const LEAK = 'leak', QUIET = 'quiet', OPENING = 'opening';
const add = body => `export circuit add(): [] {\n${body}\n}\n`;
const CASES = [
  // a fixed value
  ['a fixed opening', add('  c = persistentCommit<Uint<64>>(amount(), pad(32, "rice"));'), LEAK],
  ['its neighbour: an opening from a witness', add('  c = persistentCommit<Uint<64>>(amount(), opening());'), QUIET],
  ['a fixed opening whose text reads like a witness call', add('  c = persistentCommit<Uint<64>>(amount(), pad(32, "opening()"));'), LEAK],
  ['a fixed opening beside a comment that names the witness', add('  c = persistentCommit<Uint<64>>(amount(), /* opening() */ pad(32, "rice")); // opening()'), LEAK],
  ['a witness opening beside a comment that names a fixed one', add('  // c = persistentCommit<Uint<64>>(amount(), pad(32, "rice"));\n  c = persistentCommit<Uint<64>>(amount(), /* not pad(32, "x") */ opening());'), QUIET, seal('add', 'c = persistentCommit<Uint<64>>(amount(), /*')],
  ['transientCommit with a number', 'export ledger t: Field;\n' + add('  t = transientCommit<Uint<64>>(amount(), 7 as Field);'), LEAK, W('add', 't = ', 't', ['witness:amount'])],
  ['transientCommit with a private Field', 'export ledger t: Field;\nwitness salt(): Field;\n' + add('  t = transientCommit<Uint<64>>(amount(), salt());'), QUIET, W('add', 't = ', 't', ['witness:amount', 'witness:salt'])],
  ['a fixed opening hashed', add('  c = persistentCommit<Uint<64>>(amount(), persistentHash<Bytes<32>>(pad(32, "rice")));'), LEAK],
  ['a private opening hashed', add('  c = persistentCommit<Uint<64>>(amount(), persistentHash<Bytes<32>>(opening()));'), QUIET],
  ['a private opening hashed together with a fixed tag', add('  c = persistentCommit<Uint<64>>(amount(), persistentHash<Vector<2, Bytes<32>>>([pad(32, "rice:v1"), opening()]));'), QUIET],
  // the default
  ['default<Bytes<32>>', add('  c = persistentCommit<Uint<64>>(amount(), default<Bytes<32>>);'), LEAK],
  // public data
  ['an opening read from the ledger', 'export ledger salt: Bytes<32>;\n' + add('  c = persistentCommit<Uint<64>>(amount(), salt);'), LEAK],
  ['an opening read from a ledger field that isn\'t exported', 'ledger salt: Bytes<32>;\n' + add('  c = persistentCommit<Uint<64>>(amount(), salt);'), LEAK],
  ['an opening looked up in a public Map by a private key', 'export ledger salts: Map<Bytes<32>, Bytes<32>>;\nwitness who(): Bytes<32>;\n' + add('  const k = disclose(who());\n  c = persistentCommit<Uint<64>>(amount(), salts.lookup(k));'), LEAK, seal(), D('add', 'disclose(who', ['witness:who'], { secretBits: 256 })],
  ['the round number as the opening', 'export ledger round: Counter;\n' + add('  c = persistentCommit<Uint<64>>(amount(), (round as Field) as Bytes<32>);'), LEAK],
  ['a private opening hashed with the round number', 'export ledger round: Counter;\n' + add('  c = persistentCommit<Uint<64>>(amount(), persistentHash<Vector<2, Bytes<32>>>([(round as Field) as Bytes<32>, opening()]));'), QUIET],
  ['the contract\'s own address as the opening', add('  c = persistentCommit<Uint<64>>(amount(), kernel.self().bytes);'), LEAK],
  // under 16 bytes
  ['the amount itself as its opening', add('  const v = amount();\n  c = persistentCommit<Uint<64>>(v, (v as Field) as Bytes<32>);'), LEAK],
  ['another amount as the opening', add('  c = persistentCommit<Uint<64>>(amount(), (price() as Field) as Bytes<32>);'), LEAK],
  ['a hash of an amount as the opening', add('  c = persistentCommit<Uint<64>>(amount(), persistentHash<Uint<64>>(price()));'), LEAK],
  ['a private 15-byte opening', 'witness short(): Bytes<15>;\n' + add('  c = persistentCommit<Uint<64>>(amount(), persistentHash<Bytes<15>>(short()));'), LEAK],
  ['a private 16-byte opening', 'witness long(): Bytes<16>;\n' + add('  c = persistentCommit<Uint<64>>(amount(), persistentHash<Bytes<16>>(long()));'), QUIET],
  ['a private Boolean hashed with a fixed tag', 'witness paid(): Boolean;\n' + add('  c = persistentCommit<Uint<64>>(amount(), persistentHash<[Bytes<32>, Boolean]>([pad(32, "t"), paid()]));'), LEAK],
  // published
  ['an opening that the same circuit publishes', 'export ledger o: Bytes<32>;\n' + add('  const r = opening();\n  c = persistentCommit<Uint<64>>(amount(), r);\n  o = disclose(r);'), LEAK, seal(), D('add', 'disclose(r)', ['witness:opening'], { secretBits: 256 })],
  ['an opening the circuit only returns to its caller', 'export circuit add(r: Bytes<32>): Bytes<32> {\n  c = persistentCommit<Uint<64>>(amount(), r);\n  return r;\n}\n', QUIET, W('add', 'c = ', 'c', ['witness:amount', 'param:r']), D('add', 'return r', ['param:r'], { via: 'return', secretBits: 256 })],
  // a guess among a few fixed values
  ['a private choice between two fixed openings', 'witness side(): Boolean;\n' + add('  c = persistentCommit<Uint<64>>(amount(), side() ? pad(32, "a") : pad(32, "b"));'), LEAK],
  ['a public choice between two private openings', 'export ledger side: Boolean;\nwitness other(): Bytes<32>;\n' + add('  c = persistentCommit<Uint<64>>(amount(), side ? opening() : other());'), QUIET],
  // "when it seals two values": GF-S04, kind opening
  ['one opening for two amounts', add('  const r = opening();\n  c = persistentCommit<Uint<64>>(amount(), r);\n  d = persistentCommit<Uint<64>>(price(), r);'), OPENING, seal(), W('add', 'd = ', 'd', ['witness:price', 'witness:opening'])],
  ['two openings for two amounts', 'witness other(): Bytes<32>;\n' + add('  c = persistentCommit<Uint<64>>(amount(), opening());\n  d = persistentCommit<Uint<64>>(price(), other());'), QUIET, seal(), W('add', 'd = ', 'd', ['witness:price', 'witness:other'])],
  ['one opening for an amount and the amount plus one', add('  const r = opening();\n  const v = amount();\n  c = persistentCommit<Uint<64>>(v, r);\n  d = persistentCommit<Uint<64>>((v + 1) as Uint<64>, r);'), OPENING, seal(), W('add', 'd = ', 'd', ['witness:amount', 'witness:opening'])],
  // the way a sealed amount is checked before it is spent: the same value under the same opening is one value
  ['the same amount sealed again with its own opening, to compare', add('  const r = opening();\n  const v = amount();\n  assert(d == persistentCommit<Uint<64>>(v, r), "not yours");\n  c = persistentCommit<Uint<64>>(v, r);'), QUIET],
  ['two openings made from one secret with two tags', 'circuit sub(tag: Bytes<32>, r: Bytes<32>): Bytes<32> { return persistentHash<Vector<2, Bytes<32>>>([tag, r]); }\n' + add('  const r = opening();\n  c = persistentCommit<Uint<64>>(amount(), sub(pad(32, "a"), r));\n  d = persistentCommit<Uint<64>>(price(), sub(pad(32, "b"), r));'), QUIET, seal(), W('add', 'd = ', 'd', ['witness:price', 'witness:opening'])],
  // "a hash that it publishes": a marker, in the same circuit or another; its neighbour has a fixed text of its own in the hash
  ['the opening is the marker the circuit publishes', 'export ledger acted: Set<Bytes<32>>;\nwitness sk(): Bytes<32>;\n' + add('  const m = persistentHash<Vector<2, Bytes<32>>>([pad(32, "acted"), sk()]);\n  acted.insert(disclose(m));\n  c = persistentCommit<Uint<64>>(amount(), m);'), LEAK, seal(), D('add', 'disclose(m)', ['witness:sk'], { protection: 'hash', secretBits: 256 })],
  ['the opening is the marker another circuit publishes', 'export ledger acted: Set<Bytes<32>>;\nwitness sk(): Bytes<32>;\nexport circuit join(): [] { acted.insert(disclose(persistentHash<Vector<2, Bytes<32>>>([pad(32, "acted"), sk()]))); }\n' + add('  c = persistentCommit<Uint<64>>(amount(), persistentHash<Vector<2, Bytes<32>>>([pad(32, "acted"), sk()]));'), LEAK, seal(), D('join', 'disclose(', ['witness:sk'], { protection: 'hash', secretBits: 256 })],
  ['the marker and the opening from one helper, called with the same tag', 'export ledger acted: Set<Bytes<32>>;\nwitness sk(): Bytes<32>;\ncircuit tagged(t: Bytes<32>): Bytes<32> { return persistentHash<Vector<2, Bytes<32>>>([t, sk()]); }\n' + add('  acted.insert(disclose(tagged(pad(32, "acted"))));\n  c = persistentCommit<Uint<64>>(amount(), tagged(pad(32, "acted")));'), LEAK, seal(), D('add', 'disclose(', ['witness:sk'], { protection: 'hash', secretBits: 256 })],
  ['an opening that could be the published marker: its tag is read from the ledger', 'export ledger acted: Set<Bytes<32>>;\nexport ledger tag: Bytes<32>;\nwitness sk(): Bytes<32>;\n' + add('  acted.insert(disclose(persistentHash<Vector<2, Bytes<32>>>([pad(32, "acted"), sk()])));\n  c = persistentCommit<Uint<64>>(amount(), persistentHash<Vector<2, Bytes<32>>>([tag, sk()]));'), OPENING, seal(), D('add', 'disclose(', ['witness:sk'], { protection: 'hash', secretBits: 256 })],
  ['an opening that could be the published marker: its tag is one of two', 'export ledger acted: Set<Bytes<32>>;\nwitness sk(): Bytes<32>;\nwitness side(): Boolean;\n' + add('  acted.insert(disclose(persistentHash<Vector<2, Bytes<32>>>([pad(32, "acted"), sk()])));\n  c = persistentCommit<Uint<64>>(amount(), persistentHash<Vector<2, Bytes<32>>>([side() ? pad(32, "acted") : pad(32, "seal"), sk()]));'), OPENING, seal(), D('add', 'disclose(', ['witness:sk'], { protection: 'hash', secretBits: 256 })],
  ['a hash made only of values the contract publishes', 'export ledger o: Bytes<32>;\n' + add('  const r = opening();\n  o = disclose(r);\n  c = persistentCommit<Uint<64>>(amount(), persistentHash<Vector<2, Bytes<32>>>([pad(32, "rice"), r]));'), LEAK, seal(), D('add', 'disclose(r)', ['witness:opening'], { secretBits: 256 })],
  // helpers
  ['a fixed opening two helpers down', 'circuit salt(): Bytes<32> { return pad(32, "rice"); }\ncircuit hide(v: Uint<64>): Bytes<32> { return persistentCommit<Uint<64>>(v, salt()); }\n' + add('  c = hide(amount());'), LEAK],
  ['a private opening two helpers down', 'circuit salt(): Bytes<32> { return opening(); }\ncircuit hide(v: Uint<64>): Bytes<32> { return persistentCommit<Uint<64>>(v, salt()); }\n' + add('  c = hide(amount());'), QUIET],
  ['a helper that gets a private opening from one circuit and a fixed one from the other', 'circuit hide(v: Uint<64>, r: Bytes<32>): Bytes<32> { return persistentCommit<Uint<64>>(v, r); }\nexport circuit sub(): [] { d = hide(price(), pad(32, "rice")); }\n' + add('  c = hide(amount(), opening());'), LEAK, seal(), W('sub', 'd = ', 'd', ['witness:price'])],
  ['a helper whose argument has the name of the witness', 'circuit hide(v: Uint<64>, r: Bytes<32>): Bytes<32> { return persistentCommit<Uint<64>>(v, r); }\n' + add('  const amountOpening = pad(32, "rice");\n  c = hide(amount(), amountOpening);'), LEAK],
  // a module of the contract's own, and the standard library under another name
  ['a fixed opening inside a module', 'module Seals {\n  import CompactStandardLibrary;\n  export circuit hide(v: Uint<64>): Bytes<32> { return persistentCommit<Uint<64>>(v, pad(32, "rice")); }\n}\nimport Seals prefix S_;\n' + add('  c = S_hide(amount());'), LEAK],
  ['a private opening passed to a module', 'module Seals {\n  import CompactStandardLibrary;\n  export circuit hide(v: Uint<64>, r: Bytes<32>): Bytes<32> { return persistentCommit<Uint<64>>(v, r); }\n}\nimport Seals prefix S_;\n' + add('  c = S_hide(amount(), opening());'), QUIET],
  ['the standard library under a prefix, a fixed opening', 'import CompactStandardLibrary prefix Std_;\n' + add('  c = Std_persistentCommit<Uint<64>>(amount(), pad(32, "rice"));'), LEAK],
  ['the standard library under a prefix, a private opening', 'import CompactStandardLibrary prefix Std_;\n' + add('  c = Std_persistentCommit<Uint<64>>(amount(), opening());'), QUIET],
  // structs
  ['a struct whose opening is fixed', 'struct Note { v: Uint<64>, r: Bytes<32> }\n' + add('  const n = Note { v: amount(), r: pad(32, "rice") };\n  c = persistentCommit<Uint<64>>(n.v, n.r);'), LEAK],
  ['a struct whose opening is private', 'struct Note { v: Uint<64>, r: Bytes<32> }\n' + add('  const n = Note { v: amount(), r: opening() };\n  c = persistentCommit<Uint<64>>(n.v, n.r);'), QUIET],
  ['a struct from a witness, its opening used', 'struct Note { v: Uint<64>, tag: Uint<8>, r: Bytes<32> }\nwitness note(): Note;\n' + add('  const n = note();\n  c = persistentCommit<Uint<64>>(n.v, n.r);'), QUIET, W('add', 'c = ', 'c', ['witness:note'])],
  ['a struct from a witness, its one-byte tag used as the opening', 'struct Note { v: Uint<64>, tag: Uint<8>, r: Bytes<32> }\nwitness note(): Note;\n' + add('  const n = note();\n  c = persistentCommit<Uint<64>>(n.v, (n.tag as Field) as Bytes<32>);'), LEAK, W('add', 'c = ', 'c', ['witness:note'])],
  // loops, map and fold
  ['a loop with one opening for every turn', 'export ledger s: Set<Bytes<32>>;\nwitness amounts(): Vector<3, Uint<64>>;\n' + add('  const r = opening();\n  for (const v of amounts()) { s.insert(persistentCommit<Uint<64>>(v, r)); }'), OPENING, W('add', 's.insert', 's.insert()', ['witness:amounts', 'witness:opening'])],
  ['a loop over amounts that carry their own opening', 'struct Note { v: Uint<64>, r: Bytes<32> }\nexport ledger s: Set<Bytes<32>>;\nwitness notes(): Vector<3, Note>;\n' + add('  for (const n of notes()) { s.insert(persistentCommit<Uint<64>>(n.v, n.r)); }'), QUIET, W('add', 's.insert', 's.insert()', ['witness:notes'])],
  ['map with one opening for every amount', 'export ledger v3: Vector<3, Bytes<32>>;\nwitness amounts(): Vector<3, Uint<64>>;\n' + add('  const r = opening();\n  v3 = map((v) => persistentCommit<Uint<64>>(v, r), amounts());'), OPENING, W('add', 'v3 = ', 'v3', ['witness:amounts', 'witness:opening'])],
  ['map over amounts and as many openings', 'export ledger v3: Vector<3, Bytes<32>>;\nwitness amounts(): Vector<3, Uint<64>>;\nwitness openings(): Vector<3, Bytes<32>>;\n' + add('  v3 = map((v, r) => persistentCommit<Uint<64>>(v, r), amounts(), openings());'), QUIET, W('add', 'v3 = ', 'v3', ['witness:amounts', 'witness:openings'])],
  ['fold that ends on a fixed opening', 'witness amounts(): Vector<3, Uint<64>>;\n' + add('  c = fold((a, v) => persistentHash<Vector<2, Bytes<32>>>([a, persistentCommit<Uint<64>>(v, pad(32, "rice"))]), pad(32, ""), amounts());'), LEAK, W('add', 'c = ', 'c', ['witness:amounts'])],
  // published as part of something bigger, or by a helper; and one opening that reaches two values through one line
  ['an opening published inside its struct', 'struct Note { v: Uint<8>, r: Bytes<32> }\nexport ledger n1: Note;\nwitness note(): Note;\n' + add('  const n = note();\n  c = persistentCommit<Uint<64>>(amount(), n.r);\n  n1 = disclose(n);'), LEAK, W('add', 'c = ', 'c', ['witness:amount', 'witness:note']), D('add', 'disclose(n)', ['witness:note'], { secretBits: 264 })],
  ['a struct\'s other field published, not its opening', 'struct Note { v: Uint<8>, r: Bytes<32> }\nwitness note(): Note;\n' + add('  const n = note();\n  c = persistentCommit<Uint<64>>(amount(), n.r);\n  assert(n.v > 0, "empty");'), QUIET, W('add', 'c = ', 'c', ['witness:amount', 'witness:note'])],
  ['a coin\'s nonce as the opening, and the coin received in public', 'export circuit add(coin: ShieldedCoinInfo): [] {\n  c = persistentCommit<Uint<64>>(amount(), coin.nonce);\n  receiveShielded(disclose(coin));\n}\n', LEAK, W('add', 'c = ', 'c', ['witness:amount', 'param:coin']), D('add', 'disclose(coin)', ['param:coin'], { secretBits: undefined })],
  ['one opening for two amounts through one helper', 'circuit hide(v: Uint<64>, r: Bytes<32>): Bytes<32> { return persistentCommit<Uint<64>>(v, r); }\n' + add('  const r = opening();\n  c = hide(amount(), r);\n  d = hide(price(), r);'), OPENING, seal(), W('add', 'd = ', 'd', ['witness:price', 'witness:opening'])],
  ['two openings for two amounts through one helper', 'witness other(): Bytes<32>;\ncircuit hide(v: Uint<64>, r: Bytes<32>): Bytes<32> { return persistentCommit<Uint<64>>(v, r); }\n' + add('  c = hide(amount(), opening());\n  d = hide(price(), other());'), QUIET, seal(), W('add', 'd = ', 'd', ['witness:price', 'witness:other'])],
  ['one place of a list of openings for two amounts', 'witness openings(): Vector<2, Bytes<32>>;\n' + add('  const rs = openings();\n  c = persistentCommit<Uint<64>>(amount(), rs[0]);\n  d = persistentCommit<Uint<64>>(price(), rs[0]);'), OPENING, seal(), W('add', 'd = ', 'd', ['witness:price', 'witness:openings'])],
  ['two places of a list of openings for two amounts', 'witness openings(): Vector<2, Bytes<32>>;\n' + add('  const rs = openings();\n  c = persistentCommit<Uint<64>>(amount(), rs[0]);\n  d = persistentCommit<Uint<64>>(price(), rs[1]);'), QUIET, seal(), W('add', 'd = ', 'd', ['witness:price', 'witness:openings'])],
  // names: an inner const that hides an outer one, a type parameter, a pair taken apart
  ['an inner fixed opening with the name of a private one', add('  const r = opening();\n  if (true) {\n    const r = pad(32, "rice");\n    c = persistentCommit<Uint<64>>(amount(), r);\n  }'), LEAK],
  ['a generic helper with a fixed opening', 'circuit hide<T>(v: T): Bytes<32> { return persistentCommit<T>(v, pad(32, "rice")); }\n' + add('  c = hide<Uint<64>>(amount());'), LEAK],
  ['a generic helper with a private opening', 'circuit hide<T>(v: T, r: Bytes<32>): Bytes<32> { return persistentCommit<T>(v, r); }\n' + add('  c = hide<Uint<64>>(amount(), opening());'), QUIET],
  ['an amount and its opening from one witness, taken apart', 'witness pair(): [Uint<64>, Bytes<32>];\n' + add('  const [v, r] = pair();\n  c = persistentCommit<Uint<64>>(v, r);'), QUIET, W('add', 'c = ', 'c', ['witness:pair'])],
  ['the same function under a name of the contract\'s own, a fixed opening', 'import { persistentCommit as lock } from CompactStandardLibrary;\n' + add('  c = lock<Uint<64>>(amount(), pad(32, "rice"));'), LEAK],
  // the constructor: "every persistentCommit", so also this one
  ['a fixed opening in the constructor', 'constructor() { c = persistentCommit<Uint<64>>(amount(), pad(32, "rice")); }\nexport circuit look(): [] { assert(true, "fine"); }\n', LEAK, seal('constructor')],
  ['a private opening in the constructor', 'constructor() { c = persistentCommit<Uint<64>>(amount(), opening()); }\nexport circuit look(): [] { assert(true, "fine"); }\n', QUIET, seal('constructor')],
  // "that seals something private"
  ['a commitment to public data under a fixed opening', 'export ledger t: Uint<64>;\n' + add('  c = persistentCommit<Uint<64>>(t, pad(32, "rice"));'), QUIET, W('add', 'c = ', 'c', [], 'public')],
  // an argument of an exported circuit, and a coin's nonce, are private; a coin's colour isn't
  ['an opening the caller gives as an argument', 'export circuit add(r: Bytes<32>): [] {\n  c = persistentCommit<Uint<64>>(amount(), r);\n}\n', QUIET, W('add', 'c = ', 'c', ['witness:amount', 'param:r'])],
  ['a coin\'s nonce as the opening', 'export circuit add(coin: ShieldedCoinInfo): [] {\n  c = persistentCommit<Uint<64>>(amount(), coin.nonce);\n}\n', QUIET, W('add', 'c = ', 'c', ['witness:amount', 'param:coin'])],
  // KNOWN FAILING: rules.md lists "public data (a round number, a coin's colour)" as a LEAK; the checker says GF-S04
  ['a coin\'s colour as the opening', 'export circuit add(coin: ShieldedCoinInfo): [] {\n  c = persistentCommit<Uint<64>>(amount(), coin.color);\n}\n', LEAK, W('add', 'c = ', 'c', ['witness:amount', 'param:coin'])],
  // can't be followed to one private value: "a value put together from pieces"
  ['an opening added up from two private numbers', 'export ledger t: Field;\nwitness salt(): Field;\nwitness pepper(): Field;\n' + add('  t = transientCommit<Uint<64>>(amount(), salt() + pepper());'), OPENING, W('add', 't = ', 't', ['witness:amount', 'witness:salt', 'witness:pepper'])],
];
for (const [label, body, want, ...entries] of CASES) {
  const r = one(label, DECL + body, entries.length ? entries : [seal()]);
  if (want === LEAK) {
    leak(`GF-68 ${label}`, r);
    // what the contract discloses is a GF-S03 of its own; the seal must be one too
    if (entries.some(e => e(DECL + body, 'x').via === 'disclose')) ok(r.find('GF-S03').some(f => /: opening |\(an opening\)/.test(f.about)), `GF-68 ${label} -> a finding about the opening itself`, show(r));
  }
  else if (want === QUIET) quiet(`GF-68 ${label}`, r);
  else if (entries.some(e => e(DECL + body, 'x').via === 'disclose')) ok(r.code === 1 && r.find('GF-S04').some(f => f.variant === OPENING && f.severity === 'limit') && r.json?.shield_unchecked === true && NOTFULL.test(r.last), `GF-68 ${label} -> GF-S04 kind opening`, show(r));
  else limit(`GF-68 ${label}`, r, OPENING);
}
{
  // The neighbour of the published markers: another fixed text inside the hash, "so the two differ". The marker is a disclosed
  // hash (GF-65), so it is accepted; nothing else may be open.
  const src = `${DECL}export ledger acted: Set<Bytes<32>>;\nwitness sk(): Bytes<32>;\n${add('  acted.insert(disclose(persistentHash<Vector<2, Bytes<32>>>([pad(32, "acted"), sk()])));\n  c = persistentCommit<Uint<64>>(amount(), persistentHash<Vector<2, Bytes<32>>>([pad(32, "seal"), sk()]));')}`;
  const e = [D('add', 'disclose(', ['witness:sk'], { protection: 'hash', secretBits: 256 }), seal()];
  const r = one('a marker with a text of its own', src, e);
  ok(open(r).length === 1 && open(r)[0].about === 'rice.compact: witness:sk (hash) in add', 'GF-68 a published marker and an opening with another fixed text -> only the marker is reported', show(r));
  quiet('GF-68 the same, the marker accepted', one(null, src, e, accepting(...open(r).map(f => acc(f)))));
}
{
  // A choice between a private opening and a fixed one: the promise names neither, but it can't be a pass
  const r = one('a private or a fixed opening', `${DECL}witness side(): Boolean;\n${add('  c = persistentCommit<Uint<64>>(amount(), side() ? opening() : pad(32, "rice"));')}`, [seal()]);
  ok(r.code === 1 && open(r).some(f => f.code === 'GF-S03' || (f.code === 'GF-S04' && f.variant === 'opening')), 'GF-68 an opening that is sometimes fixed -> GF-S03 or GF-S04 opening, never a pass', show(r));
  // A private choice between two private openings: honest, but "chosen in a way it can't follow" (What it can't do) allows a
  // GF-S04 here, so all that is asked is that it is not called a LEAK
  const p = one('a private choice between two private openings', `${DECL}witness side(): Boolean;\nwitness other(): Bytes<32>;\n${add('  c = persistentCommit<Uint<64>>(amount(), side() ? opening() : other());')}`, [seal()]);
  ok(p.find('GF-S03').length === 0 && open(p).every(f => f.code === 'GF-S04' && f.variant === 'opening'), 'GF-68 a private choice between two private openings -> no LEAK', show(p));
}
{
  // Through an import and an include: the opening is in another file
  const main = `${HEAD}import "lib/Seals" prefix S_;\nexport ledger c: Bytes<32>;\nwitness amount(): Uint<64>;\nwitness opening(): Bytes<32>;\nexport circuit add(): [] { c = S_hide(amount(), opening()); }\n`;
  const lib = body => `pragma language_version >= 0.28;\nmodule Seals {\n  import CompactStandardLibrary;\n  export circuit hide(v: Uint<64>, r: Bytes<32>): Bytes<32> { return ${body}; }\n}\n`;
  for (const [label, body, want] of [['drops the opening it gets', 'persistentCommit<Uint<64>>(v, pad(32, "rice"))', LEAK], ['uses the opening it gets', 'persistentCommit<Uint<64>>(v, r)', QUIET]]) {
    const files = { 'rice.compact': main, 'lib/Seals.compact': lib(body) };
    const r = see(mapOf(files, [['rice.compact', W('add', 'c = ', 'c', ['witness:amount', 'witness:opening'])]]), [folder(files, `import ${label}`)]);
    (want === LEAK ? leak : quiet)(`GF-68 an imported helper that ${label}`, r);
  }
  for (const [label, salt, want] of [['fixed', 'pad(32, "rice")', LEAK], ['private', 'opening()', QUIET]]) {
    const files = {
      'rice.compact': `${DECL}include "salt";\n${add('  c = persistentCommit<Uint<64>>(amount(), salt());')}`,
      'salt.compact': `circuit salt(): Bytes<32> { return ${salt}; }\n`,
    };
    const r = see(mapOf(files, [['rice.compact', seal()]]), [folder(files, `include ${label}`)]);
    (want === LEAK ? leak : quiet)(`GF-68 an included file that gives a ${label} opening`, r);
  }
}

// ==== GF-65: what the file shows going public ====
{
  const PUB = `${HEAD}export ledger a: Uint<64>;
export ledger f: Boolean;
export ledger h: Bytes<32>;
witness amount(): Uint<64>;
witness opening(): Bytes<32>;
`;
  for (const [label, body, form, ...entries] of [
    ['in the clear', 'export circuit add(): [] { a = disclose(amount()); }\n', '64-bit', D('add', 'disclose(', ['witness:amount'])],
    ['as a hash', 'export circuit add(): [] { h = disclose(persistentHash<Uint<64>>(amount())); }\n', 'hash', D('add', 'disclose(', ['witness:amount'], { protection: 'hash' })],
    ['as a yes/no', 'export circuit add(): [] { f = disclose(amount() > 9); }\n', 'yes/no', D('add', 'disclose(', ['witness:amount'], { secretBits: 1 })],
  ]) {
    const about = `rice.compact: witness:amount (${form}) in add`;
    const r = one(`GF-65 ${label}`, PUB + body, entries);
    leak(`GF-65 an amount ${label}`, r, 'add');
    ok(open(r).length === 1 && open(r)[0].about === about, `GF-65 an amount ${label} -> one finding, "${about}"`, show(r));
    ok(r.text.includes(`"${about}"`), `README: the text report prints that about in quotes (${label})`, r.text);
    quiet(`GF-65 an amount ${label}, accepted by its about`, one(null, PUB + body, entries, accepting(acc({ code: 'GF-S03', about, severity: 'leak' }))));
  }
  // the neighbours: a commitment the file doesn't mark and whose opening is private; a value that is only returned
  quiet('GF-65 a commitment through disclose() with a private opening', one('sealed through disclose()', `${PUB}export circuit add(): [] { h = disclose(persistentCommit<Uint<64>>(amount(), opening())); }\n`, [D('add', 'disclose(', ['witness:amount', 'witness:opening'], { protection: 'commit' })]));
  quiet('GF-65 an amount that is only returned', one('returned', `${PUB}export circuit add(n: Uint<64>): Uint<64> { return n; }\n`, [D('add', 'return', ['param:n'], { via: 'return' })]));
  {
    // "in a commitment the file marks as weak (MS004)": reported also when it is the file that says so
    const src = `${PUB}export circuit add(): [] { h = disclose(persistentCommit<Uint<64>>(amount(), pad(32, "x"))); }\n`;
    const r = one('marked weak', src, [D('add', 'disclose(', ['witness:amount'], { protection: 'commit', findings: ['MS004'] })]);
    // rules.md: named by the input "or, for S03 and S04, the input or opening": with the code it is the opening that is named
    ok(r.code === 1 && open(r).length === 1 && /^rice\.compact: (witness:amount \(weak commitment\)|opening .+) in add$/.test(open(r)[0].about), 'GF-65 a commitment marked MS004, with the code -> one GF-S03', show(r));
    const map = mapOf({ 'rice.compact': src }, [['rice.compact', D('add', 'disclose(', ['witness:amount'], { protection: 'commit', findings: ['MS004'] })]]);
    const n = see(map, []);
    ok(n.code === 1 && n.find('GF-S03').some(f => f.about === 'rice.compact: witness:amount (weak commitment) in add') && n.find('GF-S04').some(f => f.variant === 'code'), 'GF-65 a commitment marked MS004, without the code -> (weak commitment), beside the GF-S04', show(n));
  }
  {
    // "An opening that is published is named as one": rules.md, `(an opening)` in place of the width
    const src = `${PUB}export ledger o: Bytes<32>;\nexport circuit add(): [] {\n  const r = opening();\n  h = persistentCommit<Uint<64>>(amount(), r);\n  o = disclose(r);\n}\n`;
    const r = one('published opening', src, [W('add', 'h = ', 'h', ['witness:amount', 'witness:opening']), D('add', 'disclose(', ['witness:opening'], { secretBits: 256 })]);
    ok(r.code === 1 && r.find('GF-S03').some(f => f.about === 'rice.compact: witness:opening (an opening) in add'), 'GF-65 a published opening -> "(an opening)", not "(256-bit)"', show(r));
  }
  {
    // The same bytes published where nothing is sealed with them are an ordinary value
    const src = `${PUB}export ledger o: Bytes<32>;\nexport circuit add(): [] { o = disclose(opening()); }\n`;
    const r = one('published, no opening', src, [D('add', 'disclose(', ['witness:opening'], { secretBits: 256 })]);
    ok(r.code === 1 && r.find('GF-S03').some(f => f.about === 'rice.compact: witness:opening (256-bit) in add'), 'GF-65 the same witness published where it seals nothing -> "(256-bit)"', show(r));
  }
  {
    // What the constructor discloses is a note
    const r = one('constructor', `${PUB}constructor(g: Uint<64>) { a = disclose(g); }\nexport circuit look(): [] { assert(a > 0, "no"); }\n`, [D('constructor', 'disclose(', ['param:g'])]);
    quiet('GF-65 a value the constructor discloses', r);
    ok(r.find('GF-N10').some(f => f.severity === 'note' && f.what.includes('param:g')), 'GF-65 a value the constructor discloses -> note GF-N10 naming it', r.findings.map(say));
  }
}

// ==== GF-66: what neither settles ====
const PLAIN = `${DECL}export circuit add(): [] {\n  c = disclose(persistentCommit<Uint<64>>(amount(), opening()));\n}\n`;
const PLAINMAP = mapOf({ 'rice.compact': PLAIN }, [['rice.compact', D('add', 'disclose(', ['witness:amount', 'witness:opening'], { protection: 'commit' })]]);
{
  // the honest one all the others stand beside
  const f = folder({ 'rice.compact': PLAIN }, 'plain');
  const r = see(PLAINMAP, [f]);
  quiet('GF-66 the map, and the code it was made from', r);
  const n = r.find('GF-N12');
  ok(n.length === 1 && n[0].severity === 'note' && `${n[0].what} ${n[0].why}`.includes('rice.compact') && /witness/i.test(`${n[0].what} ${n[0].why}`) && /deploy/i.test(`${n[0].what} ${n[0].why}`), 'GF-66 GF-N12 lists the file and says what stays on trust: the witness, and the deployed code', n);
  ok(/\bopening\b/.test(`${n[0]?.what} ${n[0]?.why}`.replace(/gives an opening|an opening|the openings?/g, '')), 'rules.md: GF-N12 names the witness the opening rests on, opening()', n);
  quiet('GF-66 the file instead of the folder', see(PLAINMAP, [join(f, 'rice.compact')]));

  limit('GF-66 no --contract', see(PLAINMAP, []), 'code');
  limit('GF-66 no --contract, and a map with nothing in it', see({ ...PLAINMAP, disclosures: [] }, []), 'code');
  limit('GF-66 a folder without the file the map lists', see(PLAINMAP, [folder({ 'other.compact': `${HEAD}export circuit look(): [] { assert(true, "fine"); }\n` })]), 'code');
  limit('GF-66 a folder with no .compact file at all', see(PLAINMAP, [folder({ 'readme.txt': 'nothing here\n' })]), 'code');
}
{
  // a file it imports is missing; the neighbour gives it
  const files = { 'rice.compact': `${HEAD}import "Seals" prefix S_;\nexport ledger c: Bytes<32>;\nwitness amount(): Uint<64>;\nwitness opening(): Bytes<32>;\nexport circuit add(): [] {\n  c = S_hide(amount(), opening());\n}\n`,
    'Seals.compact': 'pragma language_version >= 0.28;\nmodule Seals {\n  import CompactStandardLibrary;\n  export circuit hide(v: Uint<64>, r: Bytes<32>): Bytes<32> { return persistentCommit<Uint<64>>(v, r); }\n}\n' };
  const map = mapOf(files, [['rice.compact', W('add', 'c = ', 'c', ['witness:amount', 'witness:opening'])]]);
  const f = folder(files, 'import');
  const r = see(map, [join(f, 'rice.compact')]);
  limit('GF-66 an import that wasn\'t given', r, 'code');
  ok(/Seals/.test(r.text), 'GF-66 an import that wasn\'t given is named', r.text);
  quiet('GF-66 the import given as a second --contract', see(map, [join(f, 'rice.compact'), join(f, 'Seals.compact')]));
}
{
  // code that can't be read (these don't compile, on purpose), and a call to a function no given file declares
  limit('GF-66 code that ends in the middle of a circuit', see(PLAINMAP, [folder({ 'rice.compact': PLAIN.slice(0, PLAIN.lastIndexOf('}')) })]), 'code');
  const src = PLAIN.replace('opening());\n', 'opening());\n').replace('export circuit add(): [] {\n', 'export circuit add(): [] {\n  helpMe(amount());\n');
  limit('GF-66 a call to a circuit nobody declares', see(mapOf({ 'rice.compact': src }, [['rice.compact', D('add', 'disclose(', ['witness:amount', 'witness:opening'], { protection: 'commit' })]]), [folder({ 'rice.compact': src })]), 'code');
}
{
  // the map was made from another text of the code
  const moved = PLAIN.replace('witness price(): Uint<64>;\n', '');
  limit('GF-66 the code lost a line since the map was made', see(PLAINMAP, [folder({ 'rice.compact': moved }, 'moved')]), 'code');
  const changed = PLAIN.replace('persistentCommit<Uint<64>>(amount()', 'persistentCommit<Uint<64>>(price()');
  limit('GF-66 the same line now seals another witness', see(PLAINMAP, [folder({ 'rice.compact': changed }, 'changed')]), 'code');
}
{
  // a disclose() the map leaves out
  const src = PLAIN.replace('opening()));\n', 'opening()));\n  d = disclose(persistentHash<Uint<64>>(price()));\n');
  const files = { 'rice.compact': src }, f = folder(files, 'left out');
  const C1 = D('add', 'disclose(', ['witness:amount', 'witness:opening'], { protection: 'commit' }), C2 = D('add', 'disclose(', ['witness:price'], { protection: 'hash', nth: 2 });
  limit('GF-66 a disclose() the map leaves out', see(mapOf(files, [['rice.compact', C1]]), [f]), 'code');
  const full = see(mapOf(files, [['rice.compact', C1], ['rice.compact', C2]]), [f]);
  ok(full.code === 1 && open(full).every(x => x.code === 'GF-S03') && full.json?.shield_unchecked === false, 'GF-66 the same with the whole map: only the hash is open, and it is a full check', show(full));
  // a word in a comment or a text isn't a disclose()
  const talk = PLAIN.replace('export circuit', '// we never disclose(price()) here\n/* nor\n disclose(amount()) */\nexport circuit').replace('opening()));\n', 'opening()));\n  assert(true, "disclose(price())");\n');
  quiet('GF-66 "disclose(" in comments and in a text', see(mapOf({ 'rice.compact': talk }, [['rice.compact', D('add', 'disclose(persistent', ['witness:amount', 'witness:opening'], { protection: 'commit' })]]), [folder({ 'rice.compact': talk }, 'talk')]));
}
{
  // kind value: made from the caller's own key while ids isn't named
  const src = `${HEAD}export ledger who: ZswapCoinPublicKey;\nexport circuit join(): [] { who = disclose(ownPublicKey()); }\n`;
  const e = D('join', 'disclose(', [], { protection: 'public', secretBits: undefined });
  const r = one('own key', src, [e]);
  limit('GF-66 the caller\'s own key published, ids per_round', r, 'value');
  const v = r.find('GF-S04').filter(f => f.variant === 'value');
  const named = base({ ids: 'named' });
  const n = one(null, src, [e], named);
  ok(!n.find('GF-S04').some(f => f.variant === 'value') && n.json?.shield_unchecked === false, 'GF-66 the same with ids "named" -> no GF-S04 value', show(n));
  // accepted: exit 0, and the kind value isn't left unchecked ("for the kind `code` also when it is accepted")
  const a = one(null, src, [e], accepting(...v.map(x => acc(x))));
  ok(v.length > 0 && a.code === 0 && a.json?.shield_unchecked === false && !NOTFULL.test(a.last), 'GF-66 GF-S04 value accepted -> exit 0 and a full check', show(a));
  // public data through disclose() is public already
  quiet('GF-66 a public field put through disclose()', one('public data', `${HEAD}export ledger t: Uint<64>;\nexport circuit look(): Uint<64> { return disclose(t); }\n`, [D('look', 'disclose(', [], { protection: 'public', secretBits: undefined })]));
}
{
  // accepting: by kind and about; `code` stays unchecked, `opening` doesn't
  const r = see(PLAINMAP, []), f = r.find('GF-S04').filter(x => x.variant === 'code');
  const a = see(PLAINMAP, [], accepting(...f.map(x => acc(x))));
  ok(f.length > 0 && a.code === 0 && a.json?.shield_unchecked === true && NOTFULL.test(a.last), 'GF-66 GF-S04 code accepted -> exit 0, but the last line and shield_unchecked still say so', show(a));
  const src = `${DECL}export ledger t: Field;\nwitness salt(): Field;\nwitness pepper(): Field;\n${add('  t = transientCommit<Uint<64>>(amount(), salt() + pepper());')}`;
  const e = [W('add', 't = ', 't', ['witness:amount', 'witness:salt', 'witness:pepper'])];
  const o = one(null, src, e).find('GF-S04').filter(x => x.variant === 'opening');
  const b = one(null, src, e, accepting(...o.map(x => acc(x))));
  ok(o.length > 0 && b.code === 0 && b.json?.shield_unchecked === false && !NOTFULL.test(b.last), 'GF-66 GF-S04 opening accepted -> exit 0 and a full check', show(b));
  if (o.length) {
    ok(one(null, src, e, accepting(acc(o[0], { about: `${o[0].about} or so` }))).code === 1, 'GF-66 an acceptance about something else doesn\'t cover it');
    ok(one(null, src, e, accepting(acc(o[0], { variant: 'code' }))).code === 1, 'GF-66 an acceptance of another kind doesn\'t cover it');
    for (const k of ['variant', 'about']) {
      const x = acc(o[0]); delete x[k];
      const q = one(null, src, e, accepting(x));
      ok(q.code === 2 && new RegExp(k === 'variant' ? 'variant|kind' : 'about').test(q.stderr), `GF-66 an acceptance of GF-S04 without its ${k} -> exit 2 naming it`, { code: q.code, err: q.stderr });
    }
  }
}
{
  // a second --shield, and --contract without --shield, are refused
  const d = file(base()), s = file(PLAINMAP, 'shield.json'), f = folder({ 'rice.compact': PLAIN });
  for (const [label, args, word] of [['a second --shield', ['--shield', s, '--shield', s, '--contract', f], /--shield/], ['--contract without --shield', ['--contract', f], /--contract/]]) {
    const r = run(d, args);
    ok(r.code === 2 && r.stdout === '' && word.test(r.stderr), `GF-66 ${label} -> exit 2, naming it, nothing on stdout`, { code: r.code, out: r.stdout.slice(0, 200), err: r.stderr });
  }
}

// ==== GF-14, new part: which files of a --contract folder are read ====
{
  // Each file that must not be read holds a contract with an open seal: read, it would be a finding, and GF-N12 lists what was read.
  const bad = `${DECL}${add('  c = persistentCommit<Uint<64>>(amount(), pad(32, "rice"));')}`;
  const r = see(PLAINMAP, [folder({ 'rice.compact': PLAIN, 'node_modules/dep/dep.compact': bad, '.old/old.compact': bad, 'deep/node_modules/inner.compact': bad, 'deep/.git/x.compact': bad, 'notes.txt': bad, 'draft.compact.bak': bad, 'compact': bad })]);
  quiet('GF-14 files under node_modules and dot folders, and files that don\'t end in .compact, are left alone', r);
  const n = r.find('GF-N12').map(f => `${f.what} ${f.why}`).join(' ');
  ok(/rice\.compact/.test(n) && !/dep\.compact|old\.compact|inner\.compact|x\.compact|notes|draft/.test(n), 'GF-14 GF-N12 lists the one file that was read', n);
  // the neighbour: a .compact file two folders down is in the folder, so it is read
  const deep = see(PLAINMAP, [folder({ 'rice.compact': PLAIN, 'a/b/other.compact': bad })]);
  ok(deep.code === 1 && open(deep).length > 0 && /other\.compact/.test(deep.text), 'GF-14 a .compact file two folders down is read', show(deep));
}

// ==== GF-39, new part: rows without outer | ====
const cardOf = ({ fields, circuits, accepted = '- Nothing yet.' }) => ['# SPEC: Held-out Rice Store', '## Public ledger fields', fields, '## Circuits', circuits, '## Accepted leaks', accepted, ''].join('\n\n');
const onCard = c => { const r = run(file(cardOf(c), 'SPEC.md'), ['--format', 'json']); const f = r.json?.findings ?? []; return { ...r, findings: f, find: x => f.filter(y => y.code === x) }; };
const naming = (r, name) => open(r).filter(f => new RegExp(`\\b${name}\\b`).test(`${f.what} ${f.why} ${(f.fields ?? []).join(' ')}`));
const F4 = '| Field | Type | Written by | Why public |\n|---|---|---|---|', C5 = '| Circuit | Caller | Args | Effect | Asserts |\n|---|---|---|---|---|';
{
  const OWNER = '| `owner` | `Bytes<32>` | constructor | needed |', STORE = '| `store` | anyone | `n: Uint<16>` | adds n | none |';
  const TALLY = '`tally` | `Counter` | `store` | needed';
  for (const [label, row] of [['no outer |', TALLY], ['no first |', `${TALLY} |`], ['no last |', `| ${TALLY}`]]) {
    const r = onCard({ fields: `${F4}\n${OWNER}\n${row}`, circuits: `${C5}\n${STORE}` });
    ok(r.code === 1 && naming(r, 'tally').some(f => f.code === 'GF-L07' || f.code === 'GF-L01'), `GF-39 a field row with ${label} is read: its Counter is reported`, show(r));
  }
  {
    const r = onCard({ fields: `Field | Type | Written by | Why public\n---|---|---|---\nowner | Bytes<32> | constructor | needed\ntally | Counter | store | needed`, circuits: `Circuit | Caller | Args | Effect | Asserts\n:--|---|---|---|--:\nstore | anyone | \`n: Uint<16>\` | adds n | none` });
    ok(r.code === 1 && naming(r, 'tally').length > 0, 'GF-39 both tables without a single outer | are read', show(r));
  }
  {
    const r = onCard({ fields: `${F4}\n${OWNER}`, circuits: `${C5}\n| \`addSacks\` | anyone | \`k: Bytes<32>\` | stores | none |\n\`remove_sacks\` | anyone | \`k: Bytes<32>\` | removes | none` });
    ok(r.code === 1 && r.find('GF-L06').length === 1, 'GF-39 a circuit row without outer | is read (GF-L06)', show(r));
  }
  // rules.md: "rule rows, empty rows and a repeated header are not items", also without outer |; a line of text with a | in it,
  // standing alone, isn't a row
  for (const [label, extra] of [['a rule row', '---|---|---|---'], ['an empty row', ' | | | '], ['a line of text with a |, on its own', '\nWrite tally | Counter | store as you like.'], ['the header again, with its rule row', '\nField | Type | Written by | Why public\n---|---|---|---']]) {
    const r = onCard({ fields: `${F4}\n${OWNER}\n${extra}`, circuits: `${C5}\n${STORE}` });
    ok(r.code === 0 && open(r).length === 0, `GF-39 ${label} without outer | is no item`, show(r));
  }
}

// ==== GF-69: a public number, a Counter or an own type in a card ====
{
  const field = (name, type, why = 'needed') => `${F4}\n| \`${name}\` | \`${type}\` | \`store\` | ${why} |`;
  const store = (args = 'none', effect = 'writes it') => `${C5}\n| \`store\` | anyone | ${args} | ${effect} | none |`;
  // [label, field, circuits, codes that may be open on it (none: only a note, or nothing)]
  const WITH = ['GF-L07', 'GF-L01'], WITHOUT = ['GF-L19'];
  for (const [label, name, fields, circuits, want] of [
    // a number or a coin argument goes in. KNOWN FAILING (the first two): "GF-L07 or GF-L01 when a number or coin argument goes
    // in"; the checker says GF-L19 unless the field's name is a running total's
    ['a public number written from a number argument', 'held', field('held', 'Uint<64>'), store('`n: Uint<64>`'), WITH],
    ['a public number written from a coin argument', 'held', field('held', 'Uint<128>'), store('`coin: ShieldedCoinInfo`'), WITH],
    ['a Counter written from a number in its own backticks', 'held', field('held', 'Counter'), store('`n`: `Uint<16>`'), WITH],
    // nothing in the arguments: the number can come from a witness
    ['a public number, no arguments', 'held', field('held', 'Uint<64>'), store(), WITHOUT],
    ['a public Field, no arguments', 'held', field('held', 'Field'), store('`id: Bytes<32>`'), WITHOUT],
    ['a Counter that goes up by the amount', 'held', field('held', 'Counter'), store('none', 'increments `held` by the amount'), WITHOUT],
    ['a Counter, no word about its step', 'held', field('held', 'Counter'), store(), WITHOUT],
    ['a type of the card\'s own', 'held', field('held', 'ShelfState'), store(), WITHOUT],
    ['a Map to a type of the card\'s own', 'held', field('held', 'Map<Bytes<32>, Slot>'), store(), WITHOUT],
    // "by the field's name (a deadline, a round, a count)", as a word, and none like total, balance, price or fee
    ['a deadline by its name', 'closeDeadline', field('closeDeadline', 'Uint<64>'), store(), []],
    ['a count by its name', 'move_count', field('move_count', 'Uint<32>'), store(), []],
    ['a round by its name', 'round', field('round', 'Counter'), store(), []],
    ['"discount" is not a count', 'discount', field('discount', 'Uint<64>'), store(), WITHOUT],
    ['a round\'s total is a total', 'roundTotal', field('roundTotal', 'Uint<64>'), store(), WITHOUT],
    // KNOWN FAILING: rules.md lists "pot" among the running totals, beside total and balance; the checker takes "round"
    ['the pot at a round is a pot', 'potAtRound', field('potAtRound', 'Uint<64>'), store(), WITHOUT],
    ['the price at the deadline is a price', 'deadlinePrice', field('deadlinePrice', 'Uint<64>'), store(), WITHOUT],
    // "by the start of its Why public cell"
    ['"Why public" starts with "When"', 'held', field('held', 'Uint<64>', 'When the shelf closes'), store(), []],
    ['"Why public" starts with "How many"', 'held', field('held', 'Uint<64>', 'How many moves there were'), store(), []],
    ['"Why public" has "when" further on', 'held', field('held', 'Uint<64>', 'Cases on the shelf when it closes'), store(), WITHOUT],
    // "for a Counter by an effect that moves it by one"
    ['a Counter the effect increments', 'held', field('held', 'Counter'), store('none', 'increments `held`'), []],
    ['a Counter the effect moves by 1', 'held', field('held', 'Counter'), store('none', 'adds 1 to `held`'), []],
    // KNOWN FAILING: "adds 1 or more" isn't "moves it by one"
    ['a Counter that goes up by 1 or more', 'held', field('held', 'Counter'), store('none', 'adds 1 or more cases to `held`'), WITHOUT],
    // KNOWN FAILING: the words are about round, but held passes as "a public count, by the card's own words"
    ['the effect increments another Counter', 'held', `${field('held', 'Counter')}\n| \`round\` | \`Counter\` | \`store\` | Which shift is open |`, store('none', 'increments `round`, moves `held`'), WITHOUT],
    // never asked about
    ['a commitment', 'held', field('held', 'Bytes<32>'), store(), []],
    ['a yes/no', 'held', field('held', 'Boolean'), store(), []],
    ['a number only the constructor writes', 'held', `${F4}\n| \`held\` | \`Uint<64>\` | constructor | needed |`, store(), []],
  ]) {
    const r = onCard({ fields, circuits });
    const got = naming(r, name);
    if (want.length) ok(r.code === 1 && got.length > 0 && got.every(f => want.includes(f.code)) && got.every(f => f.severity === (want === WITH ? 'leak' : 'limit')), `GF-69 ${label} -> ${want.join(' or ')}`, show(r));
    else ok(r.code === 0 && open(r).length === 0, `GF-69 ${label} -> nothing open`, show(r));
    if (want.length) ok(onCard({ fields, circuits, accepted: `- \`${name}\` is public on purpose.` }).code === 0, `GF-69 ${label}, named under Accepted leaks -> exit 0`);
  }
  // "Then it is a note": rules.md GF-N07 for a number, GF-N06 for a Counter
  for (const [label, code, f, c] of [['a deadline', 'GF-N07', field('closeDeadline', 'Uint<64>'), store()], ['a Counter that goes up by one', 'GF-N06', field('held', 'Counter'), store('none', 'increments `held`')]]) {
    const r = onCard({ fields: f, circuits: c });
    ok(r.find(code).length === 1 && r.find(code)[0].severity === 'note', `GF-69 ${label} -> the note ${code}`, r.findings.map(x => x.code));
  }
}

// ==== GF-70 ====
{
  const range = { fact: 'in_range', when: 'once', bounds_set: 'before', asks: 1, low: 100, high: 400 };
  const total = { fact: 'total', when: 'round_end' };
  const goal = (fact, value) => ({ fact, when: 'once', goal_set: 'before', asks: 1, value });
  const L18 = r => r.find('GF-L18').filter(f => f.variant === 'range');
  const acceptAll = r => r.findings.filter(f => f.severity !== 'note').map(f => ({ rule: f.code, ...(f.variant ? { variant: f.variant } : {}), ...(f.about && ['GF-L04', 'GF-L13', 'GF-D03'].includes(f.code) ? { about: f.about } : {}), severity: f.severity, why: 'Our co-op talked it over.' }));
  for (const [label, other] of [['a total at round end', total], ['a total once', { ...total, when: 'once' }], ['a goal', goal('at_least_goal', 700)], ['a cap', goal('at_most_cap', 2400)]]) {
    const d = base({ public: [range, other], accept: [] });
    const r = check(d);
    ok(r.code === 1 && L18(r).length === 1 && L18(r)[0].severity === 'limit', `GF-70 in_range beside ${label} -> one GF-L18 kind range, a LIMIT`, r.codes);
    ok(r.json?.not_counted === true && NOTFULL.test(run(file(d)).stdout.trimEnd().split('\n').pop()), `GF-70 in_range beside ${label} -> not_counted, and the last line says NOT A FULL CHECK`, r.json?.not_counted);
    const a = check({ ...d, accept: acceptAll(r) });
    ok(a.code === 0 && a.json?.not_counted === true, `GF-70 in_range beside ${label}, all accepted -> exit 0, still not a full check`, { code: a.code, codes: a.codes, err: a.stderr });
    const alone = check(base({ public: [other], accept: [] }));
    ok(L18(alone).length === 0, `GF-70 ${label} without in_range -> no GF-L18 range`, alone.codes);
  }
  for (const [label, pub] of [['alone', [range]], ['beside a count', [range, { fact: 'count', when: 'round_end' }]], ['beside "everyone paid"', [range, { fact: 'everyone_paid', when: 'round_end', per_slot: false }]]]) {
    const r = check(base({ public: pub }));
    ok(L18(r).length === 0 && r.json?.not_counted === false, `GF-70 in_range ${label} -> no GF-L18 range`, r.codes);
  }
  const n13 = d => check(d).find('GF-N13');
  ok(n13(base({ ids: 'per_action' })).length === 1 && n13(base({ ids: 'per_action' }))[0].severity === 'note', 'GF-70 per_action with rounds -> the note GF-N13');
  ok(check(base({ ids: 'per_action' })).code === 0, 'GF-70 the note fails nothing');
  const pool = base({ ids: 'per_action', public: [] }); delete pool.rounds;
  ok(n13(pool).length === 0, 'GF-70 per_action without rounds -> no GF-N13');
  for (const ids of ['per_round', 'per_contract', 'named']) ok(n13(base({ ids })).length === 0, `GF-70 ${ids} with rounds -> no GF-N13`);
}

if (process.env.GF15_WRITE) for (const [i, [label, files]] of written.entries()) for (const [p, text] of Object.entries(files)) {
  const f = join(process.env.GF15_WRITE, `${String(i + 1).padStart(2, '0')}-${label.replace(/[^a-z0-9]+/gi, '-').slice(0, 60)}`, p);
  mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text);
}
finish('fifteenth-review');
