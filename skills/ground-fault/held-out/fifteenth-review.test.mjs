// Held-out tests, fifteenth review (0.2.1): the promises 0.2.1 reworded or added.
//  - GF-14 (96ca31), new part: in a folder given with --contract it reads the .compact files, and nothing else;
//  - GF-39 (2f7449), new parts: a table row without outer `|` is a row like any other; a line outside the table that names a
//    number type, a table of fields under another heading, a "Written by" that names no circuit, and a name an Effect writes that has
//    no row are reported;
//  - GF-65 (b463ac): what midnight-shield's file shows going public; an opening that is published is named as one, also when the
//    constructor publishes it;
//  - GF-66 (b4db9c): what neither the file nor the code settles is a LIMIT finding (GF-S04), never a pass; so is a private number
//    that an assert compares for equality with a public or fixed one (rules.md, "What an assert tells"; limits are GF-N14);
//  - GF-68 (7af20c): the opening of every persistentCommit and transientCommit is followed through the code
//    (first written against 9aae1a; the later text moved one opening for two values from a LEAK to GF-S04, and added published hashes,
//    numbers cut down to a small range, and openings compared with a public value);
//  - GF-69 (1b2ebe): a public number, Counter or own type in a SPEC card is a finding unless the card says it is no amount, and
//    where a number argument goes in, that argument's name must say so too;
//  - GF-70 (8db783): in_range beside a total, goal or cap is not fully counted; per_action with rounds gets a note.
// Written from README.md, SKILL.md and references/ alone; the checker is run as a black box. For every way in a promise
// names there is a bad case that must be reported and an honest neighbour, as close to it as I could make it, that must not.
// The contracts are inline and compile with compactc 0.38.0 (--skip-zk), except where a check is about code that can't
// be read. To compile them yourself: GF15_WRITE=<empty folder> node held-out/fifteenth-review.test.mjs writes them out.
// The maps are made by hand in midnight-shield 0.6.1's shape (see shield-contracts/*.json); no weak commitment is marked
// MS004 in them, so what is found about an opening was found in the code.
// Eight checks are left failing, marked KNOWN FAILING: there the checker doesn't do what the README (or rules.md) says.
// covers: GF-14@96ca31
// covers: GF-39@2f7449
// covers: GF-65@b463ac
// covers: GF-66@b4db9c
// covers: GF-68@7af20c
// covers: GF-69@1b2ebe
// covers: GF-70@8db783
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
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
// Loops around a seal. amounts(), keys(): eight of each. rules.md: "Places in a list are worked out (`k[2 * i]` and
// `k[2 * i + 1]` never meet, `k[i]` and `k[i + 1]` do), also in a loop in a loop; an opening made with a ledger number is new on
// each turn only if the loop moves that number".
const ROWS = 'export ledger seals: List<Bytes<32>>;\nexport ledger round: Counter;\nexport ledger step: Counter;\nwitness amounts(): Vector<8, Uint<64>>;\nwitness keys(): Vector<8, Bytes<32>>;\n';
const push = (v, r) => `seals.pushFront(persistentCommit<Uint<64>>(${v}, ${r}));`;
const VK = '  const v = amounts();\n  const k = keys();\n', withRound = 'persistentHash<Vector<2, Bytes<32>>>([(round as Field) as Bytes<32>, r])';
const twice = body => `  for (const i of 0..2) {\n    for (const j of 0..2) {\n      ${body}\n    }\n  }`;
const LOOPS = [
  ['one opening on every turn of a loop', `  const v = amounts();\n  const r = opening();\n  for (const i of 0..4) { ${push('v[i]', 'r')} }`, 'opening'],
  ['a new opening on every turn', `  const v = amounts();\n  for (const i of 0..4) { ${push('v[i]', 'opening()')} }`, 'quiet'],
  ['a new opening on every turn, kept in a const', `  const v = amounts();\n  for (const i of 0..4) {\n    const r = opening();\n    ${push('v[i]', 'r')}\n  }`, 'quiet'],
  ['one opening for each outer turn, on every inner turn', `  const v = amounts();\n  for (const i of 0..2) {\n    const r = opening();\n    for (const j of 0..2) { ${push('v[2 * i + j]', 'r')} }\n  }`, 'opening'],
  ['an opening by the inner place only', VK + twice(push('v[2 * i + j]', 'k[j]')), 'opening'],
  ['an opening by the outer place only', VK + twice(push('v[2 * i + j]', 'k[i]')), 'opening'],
  ['places i + j, which meet', VK + twice(push('v[2 * i + j]', 'k[i + j]')), 'opening'],
  ['places 2 * i + j, which don\'t meet', VK + twice(push('v[2 * i + j]', 'k[2 * i + j]')), 'quiet'],
  ['a new opening on every inner turn', `  const v = amounts();\n${twice(push('v[2 * i + j]', 'opening()'))}`, 'quiet'],
  ['the opening at its own place', `${VK}  for (const i of 0..8) { ${push('v[i]', 'k[i]')} }`, 'quiet'],
  ['the opening always at place 0', `${VK}  for (const i of 0..8) { ${push('v[i]', 'k[0]')} }`, 'opening'],
  ['places 2 * i and 2 * i + 1', `${VK}  for (const i of 0..4) {\n    ${push('v[2 * i]', 'k[2 * i]')}\n    ${push('v[2 * i + 1]', 'k[2 * i + 1]')}\n  }`, 'quiet'],
  ['places i and i + 1, the amounts from two witnesses', `${VK}  for (const i of 0..4) {\n    ${push('v[i]', 'k[i]')}\n    ${push('price()', 'k[i + 1]')}\n  }`, 'opening'],
  ['places i and i + 1, each place with its own amount', `${VK}  for (const i of 0..4) {\n    ${push('v[i]', 'k[i]')}\n    ${push('v[i + 1]', 'k[i + 1]')}\n  }`, 'quiet'],
  // KNOWN FAILING (these two, two checks each): turn 0 seals v[1] with k[1] and turn 1 seals v[2] with k[1] (in the second v[0] and
  // v[1]). The checker finds this when the amounts come from two witnesses (above), not when both are places in one list
  ['v[i] under k[i] and under k[i + 1]', `${VK}  for (const i of 0..4) {\n    ${push('v[i]', 'k[i]')}\n    ${push('v[i]', 'k[i + 1]')}\n  }`, 'opening'],
  ['places i and i + 1', `${VK}  for (const i of 0..4) {\n    ${push('v[2 * i]', 'k[i]')}\n    ${push('v[2 * i + 1]', 'k[i + 1]')}\n  }`, 'opening'],
  ['places 0 and 1, no loop', `${VK}  ${push('v[0]', 'k[0]')}\n  ${push('v[1]', 'k[1]')}`, 'quiet'],
  ['place 1 twice, no loop', `${VK}  ${push('v[0]', 'k[1]')}\n  ${push('v[1]', 'k[1]')}`, 'opening'],
  ['a hash with a ledger number that the loop moves', `  const v = amounts();\n  const r = opening();\n  for (const i of 0..4) {\n    round.increment(1);\n    ${push('v[i]', withRound)}\n  }`, 'quiet'],
  ['a hash with a ledger number that nothing moves', `  const v = amounts();\n  const r = opening();\n  for (const i of 0..4) { ${push('v[i]', withRound)} }`, 'opening'],
  ['a hash with a ledger number moved before the loop', `  const v = amounts();\n  const r = opening();\n  round.increment(1);\n  for (const i of 0..4) { ${push('v[i]', withRound)} }`, 'opening'],
  ['a hash with a ledger number, and the loop moves another one', `  const v = amounts();\n  const r = opening();\n  for (const i of 0..4) {\n    step.increment(1);\n    ${push('v[i]', withRound)}\n  }`, 'opening'],
  ['a hash with a ledger number that only the outer loop moves', `  const v = amounts();\n  const r = opening();\n  for (const i of 0..2) {\n    round.increment(1);\n    for (const j of 0..2) { ${push('v[2 * i + j]', withRound)} }\n  }`, 'opening'],
];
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
  // "a hash that takes in one of these, whatever else is in it"; "a hash with no secret of 16 bytes among its parts"
  ['a hash of an amount and a private 32 bytes', add('  c = persistentCommit<Uint<64>>(amount(), persistentHash<[Uint<64>, Bytes<32>]>([price(), opening()]));'), QUIET],
  ['a hash of an amount and a private 8 bytes', 'witness short(): Bytes<8>;\n' + add('  c = persistentCommit<Uint<64>>(amount(), persistentHash<[Uint<64>, Bytes<8>]>([price(), short()]));'), OPENING],
  ['evolveNonce of a private nonce', add('  c = persistentCommit<Uint<64>>(amount(), evolveNonce(5, opening()));'), QUIET],
  ['evolveNonce of a nonce read from the ledger', 'export ledger salt: Bytes<32>;\n' + add('  c = persistentCommit<Uint<64>>(amount(), evolveNonce(5, salt));'), LEAK],
  ['a commitment as the opening of another', add('  c = persistentCommit<Uint<64>>(amount(), persistentCommit<Uint<64>>(price(), opening()));'), OPENING],
  // "a number cut down to a small range": the witness gives a whole Field, the cast leaves a thousand values
  ['a private Field cast to Uint<0..1000>', 'export ledger t: Field;\nwitness salt(): Field;\n' + add('  t = transientCommit<Uint<64>>(amount(), (salt() as Uint<0..1000>) as Field);'), LEAK, W('add', 't = ', 't', ['witness:amount', 'witness:salt'])],
  ['a private Field cast to Uint<64>, by way of a const', 'export ledger t: Field;\nwitness salt(): Field;\n' + add('  const s = salt() as Uint<64>;\n  t = transientCommit<Uint<64>>(amount(), s as Field);'), LEAK, W('add', 't = ', 't', ['witness:amount', 'witness:salt'])],
  ['a private Field cast in a helper', 'export ledger t: Field;\nwitness salt(): Field;\ncircuit tidy(x: Field): Field { return (x as Uint<0..1000>) as Field; }\n' + add('  t = transientCommit<Uint<64>>(amount(), tidy(salt()));'), LEAK, W('add', 't = ', 't', ['witness:amount', 'witness:salt'])],
  ['the amount cast, its opening left whole', 'export ledger t: Field;\nwitness salt(): Field;\nwitness big(): Field;\n' + add('  t = transientCommit<Uint<0..1000>>(big() as Uint<0..1000>, salt());'), QUIET, W('add', 't = ', 't', ['witness:big', 'witness:salt'])],
  // "when the contract compares it with a public, fixed or short value"
  ['an opening compared with a public value', 'export ledger salt: Bytes<32>;\n' + add('  const r = opening();\n  assert(r == salt, "no");\n  c = persistentCommit<Uint<64>>(amount(), r);'), OPENING],
  ['an opening compared with a fixed value, the fixed one first', add('  const r = opening();\n  assert(pad(32, "rice") == r, "no");\n  c = persistentCommit<Uint<64>>(amount(), r);'), OPENING],
  ['an opening compared with a public value in a helper', 'export ledger salt: Bytes<32>;\ncircuit same(a: Bytes<32>, b: Bytes<32>): Boolean { return a == b; }\n' + add('  const r = opening();\n  assert(same(r, salt), "no");\n  c = persistentCommit<Uint<64>>(amount(), r);'), OPENING],
  ['an opening passed to a helper that asserts it', 'export ledger salt: Bytes<32>;\ncircuit must(a: Bytes<32>): [] { assert(a == salt, "no"); }\n' + add('  const r = opening();\n  must(r);\n  c = persistentCommit<Uint<64>>(amount(), r);'), OPENING],
  ['an opening equal to another private value, and that one to a public', 'export ledger salt: Bytes<32>;\nwitness other(): Bytes<32>;\n' + add('  const r = opening();\n  const o = other();\n  assert(r == o, "no");\n  assert(o == salt, "no");\n  c = persistentCommit<Uint<64>>(amount(), r);'), OPENING],
  ['an opening that is a hash, and the hash compared with a public one', 'export ledger h: Bytes<32>;\n' + add('  const r = persistentHash<Bytes<32>>(opening());\n  assert(r == h, "no");\n  c = persistentCommit<Uint<64>>(amount(), r);'), OPENING],
  ['a hash of the opening compared with a public one', 'export ledger h: Bytes<32>;\n' + add('  const r = opening();\n  assert(persistentHash<Bytes<32>>(r) == h, "no");\n  c = persistentCommit<Uint<64>>(amount(), r);'), QUIET],
  ['an opening that must differ from a public value', 'export ledger salt: Bytes<32>;\n' + add('  const r = opening();\n  assert(r != salt, "no");\n  c = persistentCommit<Uint<64>>(amount(), r);'), QUIET],
  ['an opening compared with another private value only', 'witness other(): Bytes<32>;\n' + add('  const r = opening();\n  assert(r == other(), "no");\n  c = persistentCommit<Uint<64>>(amount(), r);'), QUIET],
  // the same goes for every secret in a hash
  ['a hash whose secret is compared with a public value', 'export ledger salt: Bytes<32>;\n' + add('  const r = opening();\n  assert(r == salt, "no");\n  c = persistentCommit<Uint<64>>(amount(), persistentHash<Vector<2, Bytes<32>>>([pad(32, "seal"), r]));'), OPENING],
  ['a hash whose secret is compared with nothing', 'export ledger salt: Bytes<32>;\n' + add('  const r = opening();\n  assert(d == salt, "no");\n  c = persistentCommit<Uint<64>>(amount(), persistentHash<Vector<2, Bytes<32>>>([pad(32, "seal"), r]));'), QUIET],
  // one opening on two turns of a loop: outer, inner, map
  ...LOOPS.map(([label, body, want]) => [label, ROWS + add(body), want, W('add', 'seals.', 'seals', ['witness:amounts', 'witness:opening'])]),
  ['one opening for a whole list, by map', `witness amounts(): Vector<4, Uint<64>>;\nexport ledger all: Vector<4, Bytes<32>>;\n${add('  const r = opening();\n  all = map((v) => persistentCommit<Uint<64>>(v, r), amounts());')}`, OPENING, W('add', 'all = ', 'all', ['witness:amounts', 'witness:opening'])],
  ['a list of openings for a list, by map', `witness amounts(): Vector<4, Uint<64>>;\nwitness keys(): Vector<4, Bytes<32>>;\nexport ledger all: Vector<4, Bytes<32>>;\n${add('  all = map((v, r) => persistentCommit<Uint<64>>(v, r), amounts(), keys());')}`, QUIET, W('add', 'all = ', 'all', ['witness:amounts', 'witness:keys'])],
  // "The two sides of one `if` count as one seal"
  ['one opening on the two sides of one if', 'export ledger flag: Boolean;\n' + add('  const r = opening();\n  if (flag) { c = persistentCommit<Uint<64>>(amount(), r); } else { c = persistentCommit<Uint<64>>(price(), r); }'), QUIET, seal()],
  ['one opening in two ifs', 'export ledger flag: Boolean;\nexport ledger late: Boolean;\n' + add('  const r = opening();\n  if (flag) { c = persistentCommit<Uint<64>>(amount(), r); }\n  if (late) { d = persistentCommit<Uint<64>>(price(), r); }'), OPENING, seal(), W('add', 'd = ', 'd', ['witness:price', 'witness:opening'])],
  ['one opening on one side of an if and after it', 'export ledger flag: Boolean;\n' + add('  const r = opening();\n  if (flag) { c = persistentCommit<Uint<64>>(amount(), r); } else { }\n  d = persistentCommit<Uint<64>>(price(), r);'), OPENING, seal(), W('add', 'd = ', 'd', ['witness:price', 'witness:opening'])],
  // the constructor: "every persistentCommit", so also this one
  ['a fixed opening in the constructor', 'constructor() { c = persistentCommit<Uint<64>>(amount(), pad(32, "rice")); }\nexport circuit look(): [] { assert(true, "fine"); }\n', LEAK, seal('constructor')],
  ['a private opening in the constructor', 'constructor() { c = persistentCommit<Uint<64>>(amount(), opening()); }\nexport circuit look(): [] { assert(true, "fine"); }\n', QUIET, seal('constructor')],
  // "that seals something private"
  ['a commitment to public data under a fixed opening', 'export ledger t: Uint<64>;\n' + add('  c = persistentCommit<Uint<64>>(t, pad(32, "rice"));'), QUIET, W('add', 'c = ', 'c', [], 'public')],
  // an argument of an exported circuit, and a coin's nonce, are private; a coin's colour isn't
  ['an opening the caller gives as an argument', 'export circuit add(r: Bytes<32>): [] {\n  c = persistentCommit<Uint<64>>(amount(), r);\n}\n', QUIET, W('add', 'c = ', 'c', ['witness:amount', 'param:r'])],
  ['a coin\'s nonce as the opening', 'export circuit add(coin: ShieldedCoinInfo): [] {\n  c = persistentCommit<Uint<64>>(amount(), coin.nonce);\n}\n', QUIET, W('add', 'c = ', 'c', ['witness:amount', 'param:coin'])],
  // rules.md: "public data (a round number, a coin's colour)"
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
  // its neighbour: rules.md, "a choice between such values" is good
  quiet('GF-68 a private choice between two private openings', one('a private choice between two private openings', `${DECL}witness side(): Boolean;\nwitness other(): Bytes<32>;\n${add('  c = persistentCommit<Uint<64>>(amount(), side() ? opening() : other());')}`, [seal()]));
}
{
  // "a hash made only of values it publishes and numbers that can be tried (`hash([id, amount])` with a public `id`)"
  const PID = `${DECL}export ledger id: Bytes<32>;\nwitness who(): Bytes<32>;\n`;
  const pub = (circuit, needle = 'disclose(') => D(circuit, needle, ['witness:who'], { secretBits: 256 });
  const mix = 'persistentHash<[Bytes<32>, Uint<64>]>([w, price()])', mix3 = 'persistentHash<[Bytes<32>, Uint<64>, Bytes<32>]>([w, price(), opening()])';
  const body = (h, more = '') => add(`  const w = who();\n${more}  c = persistentCommit<Uint<64>>(amount(), ${h});`);
  const bad = one('hash of a published id and an amount', PID + body(mix, '  id = disclose(w);\n'), [pub('add'), seal()]);
  leak('GF-68 a hash of an id the contract publishes and an amount', bad);
  ok(bad.find('GF-S03').some(f => /: opening /.test(f.about)), 'GF-68 a hash of an id the contract publishes and an amount -> a finding about the opening itself', show(bad));
  const src = PID + body(mix3, '  id = disclose(w);\n'), e = [pub('add'), seal()], good = one('hash of a published id, an amount and a secret', src, e);
  ok(good.code === 1 && open(good).length === 1 && /witness:who \(256-bit\)/.test(open(good)[0].about), 'GF-68 the same with a private 32 bytes in the hash -> only the id is reported', show(good));
  quiet('GF-68 the same, the id accepted', one(null, src, e, accepting(...open(good).map(f => acc(f)))));
  quiet('GF-68 a hash of an id nobody publishes and an amount', one('hash of a private id and an amount', PID + body(mix), [seal()]));
  // the seal's own secret published elsewhere: rules.md, good only "when the contract publishes neither that hash nor the secret in it"
  const far = one('hash of an id the constructor publishes', `${DECL}export ledger id: Bytes<32>;\nconstructor(w: Bytes<32>) {\n  id = disclose(w);\n  c = persistentCommit<Uint<64>>(amount(), persistentHash<[Bytes<32>, Uint<64>]>([w, price()]));\n}\nexport circuit look(): [] { assert(true, "fine"); }\n`, [D('constructor', 'disclose(', ['param:w'], { secretBits: 256 }), seal('constructor')]);
  leak('GF-68 the same, published by the constructor', far);
}
{
  // Library functions under another name, in one module only
  const main = more => `${HEAD}import "Seals" prefix S_;\n${more}export ledger c: Bytes<32>;\nwitness amount(): Uint<64>;\nwitness opening(): Bytes<32>;\n`;
  const lib = (names, body) => `pragma language_version >= 0.28;\nmodule Seals {\n  import { ${names} } from CompactStandardLibrary;\n  export circuit hide(v: Uint<64>, r: Bytes<32>): Bytes<32> { return ${body}; }\n}\n`;
  const own = 'circuit seal(v: Uint<64>, r: Bytes<32>): Bytes<32> { return persistentHash<Bytes<32>>(r); }\n';
  const S = '  c = S_hide(amount(), opening());';
  for (const [label, files, want] of [
    ['persistentCommit renamed in a module, a fixed opening', { 'rice.compact': main('') + add(S), 'Seals.compact': lib('persistentCommit as seal', 'seal<Uint<64>>(v, pad(32, "rice"))') }, LEAK],
    ['persistentCommit renamed in a module, the opening it gets', { 'rice.compact': main('') + add(S), 'Seals.compact': lib('persistentCommit as seal', 'seal<Uint<64>>(v, r)') }, QUIET],
    ['persistentCommit under the name persistentHash in a module, a fixed opening', { 'rice.compact': main('') + add(S), 'Seals.compact': lib('persistentCommit as persistentHash', 'persistentHash<Uint<64>>(v, pad(32, "rice"))') }, LEAK],
    ['the module\'s name for it is a harmless circuit in the main file', { 'rice.compact': main(own) + add(`${S}\n  assert(seal(3, pad(32, "x")) != c, "no");`), 'Seals.compact': lib('persistentCommit as seal', 'seal<Uint<64>>(v, r)') }, QUIET],
    ['renamed in a module, and the main file seals under the old name with a fixed opening', { 'rice.compact': main('export ledger d: Bytes<32>;\nwitness price(): Uint<64>;\n') + add(`${S}\n  d = persistentCommit<Uint<64>>(price(), pad(32, "rice"));`), 'Seals.compact': lib('persistentCommit as seal', 'seal<Uint<64>>(v, r)') }, LEAK],
  ]) {
    const r = see(mapOf(files, [['rice.compact', W('add', 'c = ', 'c', ['witness:amount', 'witness:opening'])]]), [folder(files, label)]);
    (want === LEAK ? leak : quiet)(`GF-68 ${label}`, r);
  }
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
    // "with its field": the opening is one field of a struct, published alone or with the whole struct
    const NOTE = `${PUB}struct Note { v: Uint<8>, r: Bytes<32> }\nexport ledger o: Bytes<32>;\nexport ledger all: Note;\nwitness note(): Note;\n`;
    const body = x => `export circuit add(): [] {\n  const n = note();\n  h = persistentCommit<Uint<64>>(amount(), n.r);\n  ${x}\n}\n`;
    const w = W('add', 'h = ', 'h', ['witness:amount', 'witness:note']);
    const r = one('published field', NOTE + body('o = disclose(n.r);'), [w, D('add', 'disclose(', ['witness:note'], { secretBits: 256 })]);
    ok(r.code === 1 && r.find('GF-S03').some(f => f.about === 'rice.compact: witness:note.r (an opening) in add'), 'GF-65 an opening published, a field of a struct -> "witness:note.r (an opening)"', show(r));
    const a = one('published struct', NOTE + body('all = disclose(n);'), [w, D('add', 'disclose(', ['witness:note'], { secretBits: 264 })]);
    ok(a.code === 1 && a.find('GF-S03').some(f => /^rice\.compact: witness:note\b.*\(an opening\) in add$/.test(f.about)), 'GF-65 an opening published inside its struct -> "(an opening)"', show(a));
    // "named as one, with its field", also when the whole struct goes public
    ok(a.find('GF-S03').some(f => /\br\b/.test(f.about.replace('rice.compact', ''))), 'GF-65 an opening published inside its struct -> named with its field r', show(a));
    // its neighbour: the other field published is an ordinary value
    const v = one('published other field', NOTE + body('a = disclose(n.v);'), [w, D('add', 'disclose(', ['witness:note'], { secretBits: 8 })]);
    ok(v.code === 1 && open(v).length === 1 && open(v)[0].code === 'GF-S03' && !/an opening/.test(open(v)[0].about), 'GF-65 the struct\'s other field published -> not called an opening', show(v));
  }
  {
    // "also when the constructor publishes it": a LEAK, not the note GF-N10. First sealed there, then in a circuit
    const own = `${PUB}export ledger o: Bytes<32>;\nconstructor() {\n  const r = opening();\n  h = persistentCommit<Uint<64>>(amount(), r);\n  o = disclose(r);\n}\nexport circuit look(): [] { assert(true, "fine"); }\n`;
    const far = `${PUB}export ledger o: Bytes<32>;\nconstructor() { o = disclose(opening()); }\nexport circuit add(): [] { h = persistentCommit<Uint<64>>(amount(), opening()); }\n`;
    const pub = D('constructor', 'disclose(', ['witness:opening'], { secretBits: 256 });
    for (const [label, src, w] of [['that it sealed with', own, W('constructor', 'h = ', 'h', ['witness:amount', 'witness:opening'])], ['that a circuit seals with', far, W('add', 'h = ', 'h', ['witness:amount', 'witness:opening'])]]) {
      const r = one(`constructor publishes an opening ${label}`, src, [pub, w]);
      ok(r.code === 1 && r.find('GF-S03').some(f => f.severity === 'leak' && /witness:opening \(an opening\) in constructor/.test(f.about)), `GF-65 the constructor publishes an opening ${label} -> GF-S03 "(an opening)"`, show(r));
    }
    // its neighbour: the constructor publishes a price beside a private opening
    const r = one('constructor publishes a price', `${PUB}constructor(g: Uint<64>) {\n  a = disclose(g);\n  h = persistentCommit<Uint<64>>(amount(), opening());\n}\nexport circuit look(): [] { assert(true, "fine"); }\n`, [D('constructor', 'disclose(', ['param:g']), W('constructor', 'h = ', 'h', ['witness:amount', 'witness:opening'])]);
    quiet('GF-65 the constructor publishes a price and keeps the opening', r);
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

// ==== GF-66 and rules.md "What an assert tells" ====
{
  const A = `${HEAD}export ledger price: Uint<64>;
export ledger h: Bytes<32>;
export ledger a: Uint<64>;
export ledger f: Boolean;
witness amount(): Uint<64>;
witness extra(): Uint<64>;
witness sk(): Bytes<32>;
witness side(): Boolean;
`;
  const VALUE = 'value', NOTE = 'note', SILENT = 'silent';
  for (const [label, body, want, names = ['amount'], ...entries] of [
    // "compares for equality with a public or fixed value other than 0"
    ['amount == a public price', add('  assert(amount() == price, "no");'), VALUE],
    ['a public price == amount', add('  assert(price == amount(), "no");'), VALUE],
    ['amount == a fixed number', add('  assert(amount() == 500, "no");'), VALUE],
    ['amount == price, through a const and a cast', add('  const v = amount() as Field;\n  assert(v == (price as Field), "no");'), VALUE],
    ['amount == price as one part of an &&', add('  const v = amount();\n  const p = price;\n  assert(v > 0 && v == p, "no");'), VALUE],
    ['not (amount != price)', add('  assert(!(amount() != price), "no");'), VALUE],
    ['the comparison made in a helper', 'circuit same(x: Uint<64>, y: Uint<64>): Boolean { return x == y; }\n' + add('  assert(same(amount(), price), "no");'), VALUE],
    ['the assert made in a helper', 'circuit must(x: Uint<64>): [] { assert(x == price, "no"); }\n' + add('  must(amount());'), VALUE],
    ['an argument of the circuit == price', 'export circuit add(n: Uint<64>): [] { assert(n == price, "no"); }\n', VALUE, ['n']],
    ['a field of a struct == price', 'struct Note { v: Uint<64>, r: Bytes<32> }\nwitness note(): Note;\n' + add('  assert(note().v == price, "no");'), VALUE, ['note']],
    ['the sum of two amounts == price', add('  assert(amount() + extra() == price, "no");'), VALUE, ['amount', 'extra']],
    ['amount <= price and amount >= price', add('  const v = amount();\n  assert(v <= price, "no");\n  assert(v >= price, "no");'), VALUE],
    ['the same in one assert', add('  const v = amount();\n  const p = price;\n  assert(v <= p && p <= v, "no");'), VALUE],
    // other ways to write it: each can only hold when amount is price
    ['neither less than price nor more', add('  const v = amount();\n  assert(!(v < price), "no");\n  assert(!(v > price), "no");'), VALUE],
    ['amount == price ? true : false', add('  assert(amount() == price ? true : false, "no");'), VALUE],
    ['(amount == price) == true', add('  assert((amount() == price) == true, "no");'), VALUE],
    ['the comparison kept in a const first', add('  const same = amount() == price;\n  assert(same, "no");'), VALUE],
    ['a hash of the amount == a public hash', add('  assert(persistentHash<Uint<64>>(amount()) == h, "no");'), VALUE],
    ['amount equal to another amount, and that one to price', add('  const v = amount();\n  const w = extra();\n  assert(v == w, "no");\n  assert(w == price, "no");'), VALUE, ['extra']],
    // "0", but as a difference: rules.md, `amount - price == 0`; and "if (amount != price) { assert(false, ...); }"
    ['amount - price == 0', add('  assert((amount() as Field) - (price as Field) == (0 as Field), "no");'), VALUE],
    ['if amount isn\'t price, assert(false)', add('  if (amount() != price) { assert(false, "no"); }'), VALUE],
    ['if a isn\'t price, assert(false)', add('  if (a != price) { assert(false, "no"); }'), SILENT],
    // "A vote (`choice == flag`), a list, and a `Field` or `Bytes` under 16 bytes count like a number"
    ['a vote == a public yes/no', 'witness choice(): Boolean;\n' + add('  assert(choice() == f, "no");'), VALUE, ['choice']],
    ['a vote == another vote', 'witness choice(): Boolean;\n' + add('  assert(choice() == side(), "no");'), SILENT],
    ['a vote == true', 'witness choice(): Boolean;\n' + add('  assert(choice() == true, "no");'), NOTE],
    // KNOWN FAILING: rules.md lists "a yes/no that has to be yes" in the note; written like this there is no note
    ['a vote that has to be yes', 'witness choice(): Boolean;\n' + add('  assert(choice(), "no");'), NOTE],
    ['a vote == one fixed answer of an enum', 'enum Answer { yes, no }\nwitness choice(): Answer;\n' + add('  assert(choice() == Answer.yes, "no");'), VALUE, ['choice']],
    ['a list of amounts == a public list', 'export ledger wanted: Vector<3, Uint<8>>;\nwitness list(): Vector<3, Uint<8>>;\n' + add('  assert(list() == wanted, "no");'), VALUE, ['list']],
    ['a list of amounts == a private list', 'witness list(): Vector<3, Uint<8>>;\nwitness other(): Vector<3, Uint<8>>;\n' + add('  assert(list() == other(), "no");'), SILENT],
    ['one place of a list == a public price', 'witness list(): Vector<3, Uint<64>>;\n' + add('  assert(list()[1] == price, "no");'), VALUE, ['list']],
    ['one place of a list <= a public price', 'witness list(): Vector<3, Uint<64>>;\n' + add('  assert(list()[1] <= price, "no");'), NOTE],
    ['a private Field == a public one', 'export ledger t: Field;\nwitness num(): Field;\n' + add('  assert(num() == t, "no");'), VALUE, ['num']],
    ['a private Bytes<8> == a public one', 'export ledger t: Bytes<8>;\nwitness num(): Bytes<8>;\n' + add('  assert(num() == t, "no");'), VALUE, ['num']],
    ['strict limits that meet (documented as a note)', add('  const v = amount();\n  const p = price;\n  assert(v < p + 1, "no");\n  assert(v + 1 > p, "no");'), NOTE],
    // limits, 0, one of several ways, several values against a fixed number: the note
    ['amount <= price', add('  assert(amount() <= price, "no");'), NOTE],
    ['amount < a fixed number', add('  assert(amount() < 1000, "no");'), NOTE],
    ['the sum of two amounts >= price', add('  assert(amount() + extra() >= price, "no");'), NOTE],
    ['amount > 0', add('  assert(amount() > 0, "no");'), NOTE],
    ['amount == 0', add('  assert(amount() == 0, "no");'), NOTE],
    ['amount == price, or something else', add('  assert(amount() == price || side(), "no");'), NOTE],
    ['two amounts together == a fixed number', add('  assert(amount() + extra() == 100, "no");'), NOTE],
    ['a limit in a helper', 'circuit must(x: Uint<64>): [] { assert(x <= price, "no"); }\n' + add('  must(amount());'), NOTE],
    ['a limit from above, and one from below by another number', add('  const v = amount();\n  assert(v <= price, "no");\n  assert(v >= 1, "no");'), NOTE],
    // nothing to say: no private number, no public side, or a secret of 32 bytes behind its hash
    ['two public values', add('  assert(price == a, "no");'), SILENT],
    ['two private amounts', add('  assert(amount() == extra(), "no");'), SILENT],
    ['a hash of a secret key == the owner', add('  assert(persistentHash<Bytes<32>>(sk()) == h, "no");'), SILENT],
    ['"assert(amount() == price)" in a comment and a text', add('  // assert(amount() == price, "no");\n  assert(price > 0, "assert(amount() == price)");'), SILENT],
  ]) {
    const r = one(`assert ${label}`, A + body, entries), v = r.find('GF-S04').filter(f => f.variant === 'value'), n = r.find('GF-N14');
    if (want === VALUE) {
      limit(`GF-66 assert: ${label}`, r, 'value');
      ok(v.length > 0 && names.every(x => v.some(f => new RegExp(`\\b${x}\\b`).test(f.about))) && v.some(f => / in (add|same|must)( \(\d+ places\))?$/.test(f.about)), `rules.md assert: ${label} -> named by ${names.join(' and ')} and the circuit`, v.map(f => f.about));
    } else {
      quiet(`GF-66 assert: ${label}`, r);
      ok(want === NOTE ? n.length === 1 && n[0].severity === 'note' && /rice\.compact:\d+/.test(n[0].why) : n.length === 0, `GF-N14 assert: ${label} -> ${want === NOTE ? 'the note, with the line' : 'no note'}`, n.map(f => [f.what, f.why]));
    }
  }
  {
    // != can't give an amount away: rules.md, "`!=` isn't listed"
    const ne = one('assert differs', `${A}${add('  assert(amount() != price, "no");')}`, []);
    quiet('GF-66 assert: amount != price', ne);
    ok(ne.find('GF-N14').length === 0, 'GF-N14 assert: amount != price -> no note', ne.find('GF-N14').map(f => f.why));
    // "or that the contract publishes anywhere": the other side is private, but goes public in this circuit or in another
    const E = `${A}witness cost(): Uint<64>;\n`, cost = c => D(c, 'disclose(', ['witness:cost']);
    const value = r => r.find('GF-S04').filter(f => f.variant === 'value' && /witness:amount/.test(f.about));
    for (const [label, src, e, want] of [
      ['published in the same circuit', E + add('  const p = cost();\n  a = disclose(p);\n  assert(amount() == p, "no");'), [cost('add')], true],
      ['published after the assert, by a helper', `${E}circuit tell(p: Uint<64>): [] { a = disclose(p); }\n${add('  const p = cost();\n  assert(amount() == p, "no");\n  tell(p);')}`, [cost('add')], true],
      // KNOWN FAILING: "or that the contract publishes anywhere". The docs also say that a witness asked for twice is taken to give
      // two values, which would make this a pass; for an opening the checker does take the two calls as one (GF-65 above)
      ['published by another circuit', `${E}export circuit post(p: Uint<64>): [] { a = disclose(cost()); }\n${add('  assert(amount() == cost(), "no");')}`, [cost('post')], true],
      ['published by nobody, while another value is', `${E}witness fee(): Uint<64>;\n${add('  a = disclose(fee());\n  assert(amount() == cost(), "no");')}`, [D('add', 'disclose(', ['witness:fee'])], false],
    ]) {
      const r = one(`assert against a value ${label}`, src, e);
      if (want) ok(r.code === 1 && value(r).length > 0 && value(r).every(f => f.severity === 'limit') && r.json?.shield_unchecked === true, `GF-66 assert: amount == a value ${label} -> GF-S04 value naming amount`, show(r));
      else {
        ok(r.code === 1 && open(r).length === 1 && open(r)[0].code === 'GF-S03' && /witness:fee/.test(open(r)[0].about), `GF-66 assert: amount == a value ${label} -> only the published one is reported`, show(r));
        quiet(`GF-66 assert: amount == a value ${label}, that one accepted`, one(null, src, e, accepting(...open(r).map(f => acc(f)))));
      }
    }
    // "What the contract publishes anyway isn't repeated"
    const d = one('assert published anyway', `${A}${add('  const v = amount();\n  a = disclose(v);\n  assert(v == price, "no");')}`, [D('add', 'disclose(', ['witness:amount'])]);
    ok(d.code === 1 && open(d).length === 1 && open(d)[0].code === 'GF-S03' && d.find('GF-N14').length === 0, 'rules.md assert: an amount the contract publishes anyway -> only its GF-S03', show(d));
    // "an assert(disclose(...)) is in midnight-shield's file"
    const e = one('assert disclosed', `${A}${add('  assert(disclose(amount() == price), "no");')}`, [D('add', 'disclose(', ['witness:amount'], { secretBits: 1 })]);
    ok(e.code === 1 && e.find('GF-S03').some(f => f.about === 'rice.compact: witness:amount (yes/no) in add'), 'rules.md assert(disclose(...)) -> the GF-S03 for the yes/no', show(e));
    // accepted by hand: a full check again
    const src = A + add('  assert(amount() == price, "no");'), v = one(null, src, []).find('GF-S04');
    quiet('GF-66 a GF-S04 value about an assert, accepted', one(null, src, [], accepting(...v.map(x => acc(x)))));
  }
  {
    // An older map: "doesn't fit the code at a disclose() (other inputs, one witness more in the code, a hash or a yes/no that isn't
    // one any more)". The map is what an earlier text of that line would have given; beside each, the map of the line as it is
    const now = (label, line, old, entry, form) => {
      const src = `${A}export ledger k: Bytes<32>;\n${add(`  ${line}`)}`;
      limit(`GF-66 an older map: ${label}`, one(`older map ${label}`, src, [old]), 'code');
      const r = one(null, src, [entry]);
      ok(r.code === 1 && open(r).length > 0 && open(r).every(f => f.code === 'GF-S03' && f.about.includes(`(${form})`)) && r.json?.shield_unchecked === false, `GF-66 an older map: ${label}, its neighbour: the map of this text -> only GF-S03 (${form})`, show(r));
    };
    const raw = D('add', 'disclose(', ['witness:amount']), hash = D('add', 'disclose(', ['witness:amount'], { protection: 'hash' }), yes = D('add', 'disclose(', ['witness:amount'], { secretBits: 1 });
    now('a hash that is the amount itself now', 'a = disclose(amount());', hash, raw, '64-bit');
    now('a yes/no that is the amount itself now', 'a = disclose(amount());', yes, raw, '64-bit');
    now('one witness more in the code', 'a = disclose((amount() + extra()) as Uint<64>);', raw, D('add', 'disclose(', ['witness:amount', 'witness:extra']), '64-bit');
    for (const [label, line, e, form] of [['a hash that still is one', 'k = disclose(persistentHash<Uint<64>>(amount()));', hash, 'hash'], ['a yes/no that still is one', 'f = disclose(amount() > 9);', yes, 'yes/no']]) {
      const r = one(`older map ${label}`, `${A}export ledger k: Bytes<32>;\n${add(`  ${line}`)}`, [e]);
      ok(r.code === 1 && open(r).length === 1 && open(r)[0].about === `rice.compact: witness:amount (${form}) in add` && r.json?.shield_unchecked === false, `GF-66 ${label} -> only its GF-S03`, show(r));
    }
  }
  {
    // "or names other inputs for a disclose() than the code does"
    const src = `${A}${add('  a = disclose(amount());')}`;
    limit('GF-66 the map names another input for a disclose()', one('other inputs', src, [D('add', 'disclose(', ['witness:extra'])]), 'code');
    const r = one(null, src, [D('add', 'disclose(', ['witness:amount'])]);
    ok(r.find('GF-S04').length === 0 && r.json?.shield_unchecked === false, 'GF-66 the same with the right input -> no GF-S04', show(r));
  }
}
{
  // rules.md: "A line that ends in a lone carriage return, U+0085 or U+2028 is refused on purpose". What follows it on the
  // screen looks like the comment, and the compiler runs it. CRLF is an ordinary line end.
  for (const [n, c] of [['a lone carriage return', '\r'], ['U+0085', '\u0085'], ['U+2028', '\u2028']]) {
    limit(`rules.md: ${n} in a comment`, one(`line end ${n}`, `${DECL}${add(`  // tidy${c}  c = persistentCommit<Uint<64>>(amount(), opening());`)}`, [seal()]), 'code');
  }
  // "wherever it stands": no comment in sight
  limit('rules.md: a lone carriage return between two lines of code', one('line end in code', `${DECL}${add('  const r = opening();\r  c = persistentCommit<Uint<64>>(amount(), r);')}`, [seal('add', 'c = ')]), 'code');
  limit('rules.md: U+2028 in a text', one('line end in a text', `${DECL}${add('  assert(d != c, "no\u2028");\n  c = persistentCommit<Uint<64>>(amount(), opening());')}`, [seal('add', 'c = p')]), 'code');
  const crlf = body => one(`crlf ${body.length}`, (DECL + add(`  // tidy\n  c = persistentCommit<Uint<64>>(amount(), ${body});`)).replace(/\n/g, '\r\n'), []);
  quiet('rules.md: CRLF line ends', crlf('opening()'));
  leak('rules.md: CRLF line ends, a fixed opening', crlf('pad(32, "rice")'));
}

// ==== GF-14, new part: which files of a --contract folder are read ====
{
  // Each file that must not be read holds a contract with an open seal: read, it would be a finding, and GF-N12 lists what was read.
  const bad = `${DECL}${add('  c = persistentCommit<Uint<64>>(amount(), pad(32, "rice"));')}`;
  const r = see(PLAINMAP, [folder({ 'rice.compact': PLAIN, 'node_modules/dep/dep.compact': bad, '.old/old.compact': bad, 'deep/node_modules/inner.compact': bad, 'deep/.git/x.compact': bad, 'notes.txt': bad, 'draft.compact.bak': bad, 'compact': bad })]);
  quiet('GF-14 files under node_modules and dot folders, and files that don\'t end in .compact, are left alone', r);
  const n = r.find('GF-N12').map(f => `${f.what} ${f.why}`).join(' ');
  ok(/rice\.compact/.test(n) && !/dep\.compact|old\.compact|inner\.compact|x\.compact|notes|draft/.test(n), 'GF-14 GF-N12 lists the one file that was read', n);
  // rules.md: "A link to a file or folder is followed": what it leads to is part of what was given, and is listed
  const outside = folder({ 'far.compact': bad }), linked = folder({ 'rice.compact': PLAIN });
  symlinkSync(outside, join(linked, 'link'));
  const l = see(PLAINMAP, [linked]);
  ok(l.code === 1 && l.find('GF-S03').some(f => /far\.compact/.test(f.about)) && l.find('GF-N12').some(f => /far\.compact/.test(f.why)), 'rules.md: a linked folder is read, and GF-N12 lists its file', show(l));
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
  for (const [label, extra] of [['a rule row', '---|---|---|---'], ['an empty row', ' | | | '], ['a line of text with a |, on its own', '\nWrite owner | key | store as you like.'], ['the header again, with its rule row', '\nField | Type | Written by | Why public\n---|---|---|---']]) {
    const r = onCard({ fields: `${F4}\n${OWNER}\n${extra}`, circuits: `${C5}\n${STORE}` });
    ok(r.code === 0 && open(r).length === 0, `GF-39 ${label} without outer | is no item`, show(r));
  }
}

// ==== GF-39, new part: what stands outside the table, and a writer that is no circuit ====
{
  const OWNER = `${F4}\n| \`owner\` | \`Bytes<32>\` | constructor | needed |`, STORE = `${C5}\n| \`store\` | anyone | none | writes it | none |`;
  const l19 = (label, r, word) => ok(r.code === 1 && open(r).length === 1 && open(r)[0].code === 'GF-L19' && open(r)[0].severity === 'limit' && open(r)[0].what.includes(word), `GF-39 ${label} -> one GF-L19, a LIMIT, naming it`, show(r));
  const clean = (label, r) => ok(r.code === 0 && open(r).length === 0, `GF-39 ${label} -> nothing open`, show(r));
  // "A line there that is no table row and names a number type (in a quote, a list, HTML or plain text)"
  for (const [label, line] of [
    ['a quote', t => `> \`held\`: \`${t}\`, written by \`store\``], ['a table row in a quote', t => `> | \`held\` | \`${t}\` | \`store\` | needed |`], ['a list', t => `- \`held\`: \`${t}\``], ['a numbered list', t => `1. \`held\`, \`${t}\``],
    ['HTML', t => `<p>held <code>${t.replace('<', '&lt;').replace('>', '&gt;')}</code></p>`], ['plain text', t => `The contract also keeps held (${t}).`],
  ]) {
    for (const t of ['Uint<64>', 'Counter']) l19(`held, a ${t}, in ${label}`, onCard({ fields: `${OWNER}\n\n${line(t)}`, circuits: STORE }), 'held');
    clean(`held, a Bytes<32>, in ${label}`, onCard({ fields: `${OWNER}\n\n${line('Bytes<32>')}`, circuits: STORE }));
  }
  l19('held in a list before the table', onCard({ fields: `- \`held\`: \`Uint<64>\`\n\n${OWNER}`, circuits: STORE }), 'held');
  clean('held, a Uint<64>, in an HTML comment', onCard({ fields: `${OWNER}\n\n<!-- - \`held\`: \`Uint<64>\` -->`, circuits: STORE }));
  clean('a line of text that names no type', onCard({ fields: `${OWNER}\n\n> Every field is public.`, circuits: STORE }));
  for (const t of ['Field', 'uint64', 'u64']) l19(`held, a ${t}, in a list`, onCard({ fields: `${OWNER}\n\n- \`held\`: \`${t}\``, circuits: STORE }), 'held');
  clean('that line, held named under Accepted leaks', onCard({ fields: `${OWNER}\n\n- \`held\`: \`Uint<64>\``, circuits: STORE, accepted: '- `held` is public on purpose.' }));
  // "an Effect cell that writes a backticked name without a row of its own"; its neighbours have the row, or write no name
  const effect = (e, rows = OWNER) => onCard({ fields: rows, circuits: `${C5}\n| \`store\` | anyone | \`k: Bytes<32>\` | ${e} | none |` });
  for (const e of ['adds the amount to `pot`', 'writes `pot`']) l19(`the Effect "${e}", and no row for pot`, effect(e), 'pot');
  clean('the Effect writes a field that has a row', effect('writes `label`', `${OWNER}\n| \`label\` | \`Bytes<32>\` | \`store\` | needed |`));
  clean('the Effect names nothing', effect('adds the amount to the pot'));
  // "a line elsewhere that gives a name in backticks with a number type and calls it public"
  const elsewhere = line => onCard({ fields: OWNER, circuits: STORE, accepted: `- Nothing yet.\n\n## Notes\n\n${line}` });
  for (const line of ['- `pot`: `Uint<64>`, public', '- `pot` (`Counter`): public']) l19(`"${line}" under "## Notes"`, elsewhere(line), 'pot');
  // KNOWN FAILING (both): the name, the type and "public" are there, in another order
  for (const t of ['Uint<64>', 'Counter']) l19(`"\`pot\` is a public \`${t}\`" under "## Notes"`, elsewhere(`\`pot\` is a public \`${t}\`.`), 'pot');
  clean('a public `Bytes<32>` under "## Notes"', elsewhere('`mark` is a public `Bytes<32>`.'));
  clean('a number under "## Notes" that isn\'t called public', elsewhere('`weigh` returns a `Uint<64>` to its caller.'));
  // "a table of fields under another heading"
  const other = body => onCard({ fields: OWNER, circuits: STORE, accepted: `- Nothing yet.\n\n## State\n\n${body}` });
  ok(open(other(`${F4}\n| \`held\` | \`Counter\` | \`store\` | needed |`)).some(f => f.code === 'GF-L19'), 'GF-39 a table of fields under "## State" -> GF-L19');
  clean('a table about something else under "## State"', other('| Step | What |\n|---|---|\n| one | open the shelf |'));
  // "whose "Written by" names no circuit of the card and isn't the constructor alone"
  const by = (w, t = 'Uint<64>', name = 'held', why = 'needed') => onCard({ fields: `${F4}\n| \`${name}\` | \`${t}\` | ${w} | ${why} |`, circuits: STORE });
  for (const w of ['the app', 'the deployer', '`restock`', '', '—', 'constructor and the app']) for (const t of ['Uint<64>', 'Counter', 'Slot']) l19(`a ${t} written by "${w}"`, by(w, t), 'held');
  l19('a Counter called round written by "the app": its name doesn\'t help', by('the app', 'Counter', 'round'), 'round');
  l19('"Why public" doesn\'t help either', by('the app', 'Uint<64>', 'held', 'When the shelf closes'), 'held');
  for (const w of ['constructor', '`constructor`', 'the constructor']) clean(`a Uint<64> written by "${w}"`, by(w));
  for (const t of ['Bytes<32>', 'Boolean']) clean(`a ${t} written by "the app"`, by('the app', t));
}

// ==== GF-69: a public number, a Counter or an own type in a card ====
{
  const field = (name, type, why = 'needed') => `${F4}\n| \`${name}\` | \`${type}\` | \`store\` | ${why} |`;
  const store = (args = 'none', effect = 'writes it') => `${C5}\n| \`store\` | anyone | ${args} | ${effect} | none |`;
  // [label, field, circuits, codes that may be open on it (none: only a note, or nothing)]
  const WITH = ['GF-L07', 'GF-L01'], WITHOUT = ['GF-L19'];
  for (const [label, name, fields, circuits, want] of [
    // a number or a coin argument goes in: GF-L07 or GF-L01 for a Counter, a map or list of numbers, or a running total's name
    ['a running total written from a number argument', 'riceStock', field('riceStock', 'Uint<64>'), store('`n: Uint<64>`'), WITH],
    ['a running total written from a coin argument', 'riceStock', field('riceStock', 'Uint<128>'), store('`coin: ShieldedCoinInfo`'), WITH],
    ['a map of numbers written from a coin argument', 'held', field('held', 'Map<Bytes<32>, Uint<128>>'), store('`coin: ShieldedCoinInfo`'), WITH],
    ['a list of numbers written from a number argument', 'held', field('held', 'List<Uint<64>>'), store('`n: Uint<64>`'), WITH],
    ['a public number of another name, from a number argument', 'held', field('held', 'Uint<64>'), store('`n: Uint<64>`'), WITHOUT],
    ['a public number of another name, from a coin argument', 'held', field('held', 'Uint<128>'), store('`coin: ShieldedCoinInfo`'), WITHOUT],
    ['a uint64', 'held', field('held', 'uint64'), store(), WITHOUT],
    ['a u64', 'held', field('held', 'u64'), store(), WITHOUT],
    ['a bigint', 'held', field('held', 'bigint'), store(), WITHOUT],
    ['32 bytes that are an amount', 'held', field('held', 'Bytes<32>', 'The amount on the shelf'), store(), WITHOUT],
    ['32 bytes that are a commitment to an amount', 'held', field('held', 'Bytes<32>', 'A commitment to the amount on the shelf'), store(), []],
    ['text that is an amount', 'held', field('held', 'Opaque<"string">', 'The amount on the shelf'), store(), WITHOUT],
    ['text that is a label', 'held', field('held', 'Opaque<"string">', 'The name of the shelf'), store(), []],
    // "a name alone isn't enough when the effect adds to the field"
    ['a count that the effect adds cases to', 'caseCount', field('caseCount', 'Uint<64>'), store('none', 'adds the cases the witness gives to `caseCount`'), WITHOUT],
    ['a count that goes up by 1', 'caseCount', field('caseCount', 'Uint<64>'), store('none', 'adds 1 to `caseCount`'), []],
    ['a Bytes<8> that is an amount', 'held', field('held', 'Bytes<8>', 'The amount on the shelf'), store(), WITHOUT],
    ['a Bytes<8> that is a label', 'held', field('held', 'Bytes<8>', 'A short label'), store(), []],
    // "Where a number argument goes in, that argument's name must say so too"
    ['a deadline from an argument n', 'closeDeadline', field('closeDeadline', 'Uint<64>'), store('`n: Uint<64>`'), WITHOUT],
    ['a deadline from an argument amount', 'closeDeadline', field('closeDeadline', 'Uint<64>'), store('`amount: Uint<64>`'), WITHOUT],
    ['a deadline from an argument closeAt', 'closeDeadline', field('closeDeadline', 'Uint<64>'), store('`closeAt: Uint<64>`'), []],
    ['a deadline from an argument deadline', 'closeDeadline', field('closeDeadline', 'Uint<64>'), store('`deadline: Uint<64>`'), []],
    ['a deadline from a deadline and an amount', 'closeDeadline', field('closeDeadline', 'Uint<64>'), store('`deadline: Uint<64>`, `amount: Uint<64>`'), WITHOUT],
    ['a deadline from n, and "Why public" says when', 'closeDeadline', field('closeDeadline', 'Uint<64>', 'When the shelf closes'), store('`n: Uint<64>`'), []],
    ['a deadline from a coin', 'closeDeadline', field('closeDeadline', 'Uint<64>'), store('`coin: ShieldedCoinInfo`'), WITHOUT],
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
    ['the pot at a round is a pot', 'potAtRound', field('potAtRound', 'Uint<64>'), store(), WITHOUT],
    ['the price at the deadline is a price', 'deadlinePrice', field('deadlinePrice', 'Uint<64>'), store(), WITHOUT],
    // "by the start of its Why public cell"
    ['"Why public" starts with "When"', 'held', field('held', 'Uint<64>', 'When the shelf closes'), store(), []],
    // rules.md: "not "how many": how many sacks are on a shelf is an amount"
    ['"Why public" starts with "How many"', 'held', field('held', 'Uint<64>', 'How many sacks are on the shelf'), store(), WITHOUT],
    // "(an answer, a phase, a commitment; not "state" or "outcome", which can hold anything, and not "without the total")"
    ['an own type that is a phase', 'phase', field('phase', 'Phase', 'A phase: open or closed'), store(), []],
    ['an own type that is an answer', 'vote', field('vote', 'Vote', 'An answer: yes or no'), store(), []],
    ['an own type that is a state', 'shelf', field('shelf', 'Shelf', 'The state of the shelf'), store(), WITHOUT],
    ['an own type that is an outcome', 'shelf', field('shelf', 'Shelf', 'The outcome of the shift'), store(), WITHOUT],
    ['an own type "without the total"', 'shelf', field('shelf', 'Shelf', 'Each slot, without the total'), store(), WITHOUT],
    ['an own type with no amount in it', 'shelf', field('shelf', 'Shelf', 'No amount is in it, only who sealed it'), store(), []],
    ['an own type with amounts in it', 'shelf', field('shelf', 'Shelf', 'The amount in each slot'), store(), WITHOUT],
    ['"Why public" has "when" further on', 'held', field('held', 'Uint<64>', 'Cases on the shelf when it closes'), store(), WITHOUT],
    // "for a Counter by an effect that moves it by one"
    ['a Counter the effect increments', 'held', field('held', 'Counter'), store('none', 'increments `held`'), []],
    ['a Counter the effect moves by 1', 'held', field('held', 'Counter'), store('none', 'adds 1 to `held`'), []],
    // rules.md: "adds 1 or more" and "once per case" don't say that it goes up by one
    ['a Counter that goes up once per case', 'held', field('held', 'Counter'), store('none', 'increments `held` once per case'), WITHOUT],
    ['a Counter that goes up by 1 or more', 'held', field('held', 'Counter'), store('none', 'adds 1 or more cases to `held`'), WITHOUT],
    // "an effect that moves that field by one"
    ['the effect names only another Counter', 'held', `${field('held', 'Counter')}\n| \`round\` | \`Counter\` | \`store\` | Which shift is open |`, store('none', 'increments `round`'), WITHOUT],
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
