// Held-out tests, sixteenth review (0.2.1): the promises whose text changed after the fifteenth review.
//  - GF-39 (2edf4d): a circuit's Effect that writes a field "Written by" the constructor alone; a number in a sentence outside the
//    tables that is called public, but not "never public" and not under a heading about private data;
//  - GF-66 (a78941): a private number, vote or list that an assert makes equal to a value that is fixed, public or published; an older
//    map that lost an argument;
//  - GF-68 (38f8de): one opening on two turns of any loop, unless something in it is sure to be new on each turn;
//  - GF-69 (8b12d4): bytes or text that "Why public" calls an amount, but not in a Boolean or a set of marks, and not a tree's root; a name that isn't
//    enough when the effect adds to the field;
//  - references/rules.md: the table under "How a seal is checked", "What an assert tells", and the SPEC-card section;
//  - README "Known limits": hash([secret, round]) before and after an increment, and the "two more honest shapes".
// Written from README.md, SKILL.md and references/ alone; the checker is run as a black box. Beside every bad case stands an honest
// neighbour, as close to it as I could make it, that must pass or be a note only.
// The contracts are inline and compile with compactc 0.38.0 (--skip-zk). To compile them yourself:
// GF16_WRITE=<empty folder> node held-out/sixteenth-review.test.mjs writes them out. One check is left failing, marked KNOWN
// FAILING: there the checker doesn't do what rules.md says. The maps are made by hand in midnight-shield
// 0.6.1's shape, as in fifteenth-review.test.mjs.
// covers: GF-39@2edf4d
// covers: GF-66@a78941
// covers: GF-68@38f8de
// covers: GF-69@8b12d4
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
  if (label && process.env.GF16_WRITE) written.push([label, files]);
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

// ==== GF-68: one secret on every turn, and what makes the opening new ====
const add = body => `export circuit add(): [] {\n${body}\n}\n`;
const seal = (needle = 'c = ', target = 'c', sources = ['witness:amount']) => W('add', needle, target, sources);
const LEAK = 'leak', QUIET = 'quiet', OPENING = 'opening';
const LISTS = `${DECL}export ledger seals: List<Bytes<32>>;
export ledger round: Counter;
export ledger turn: Uint<64>;
export ledger flag: Boolean;
witness amounts(): Vector<8, Uint<64>>;
witness ids(): Vector<8, Bytes<32>>;
witness id(): Bytes<32>;
`;
const push = (v, r) => `seals.pushFront(persistentCommit<Uint<64>>(${v}, ${r}));`;
const num = x => `(${x} as Field) as Bytes<32>`;
const two = x => `persistentHash<Vector<2, Bytes<32>>>([${x}, r])`;
const START = '  const v = amounts();\n  const r = opening();\n';
const loop = body => `${START}  for (const i of 0..4) {\n    ${body}\n  }`;
const nested = body => `${START}  for (const i of 0..2) {\n    for (const j of 0..2) {\n      ${body}\n    }\n  }`;
const pushed = [seal('seals.', 'seals', ['witness:amounts', 'witness:opening'])];
const BOTH = `circuit putBoth(v: Vector<8, Uint<64>>, k: Vector<2, Bytes<32>>): [] {\n  ${push('v[0]', 'k[0]')}\n  ${push('v[1]', 'k[1]')}\n}\n`;
const TURNS = [
  // new on each turn: a place in the loop worked out as a number, a witness asked again, a ledger number moved one way
  ['the place in the loop', loop(push('v[i]', two(num('i')))), QUIET],
  ['the place in the loop, times two', loop(push('v[i]', two(num('(2 * i)')))), QUIET],
  ['the place in a loop in a loop, 2 * i + j', nested(push('v[2 * i + j]', two(num('(2 * i + j)')))), QUIET],
  ['a sum of places that meet, i + j', nested(push('v[2 * i + j]', two(num('(i + j)')))), OPENING],
  ['the outer place only', nested(push('v[2 * i + j]', two(num('i')))), OPENING],
  ['a witness of 32 bytes asked again', loop(push('v[i]', two('id()'))), QUIET],
  ['that witness asked once, before the loop', `  const w = id();\n${loop(push('v[i]', two('w')))}`, OPENING],
  ['a witness of 8 bytes asked again', loop(push('v[i]', two(num('price()')))), OPENING],
  ['a counter that goes up on every turn', loop(`round.increment(1);\n    ${push('v[i]', two(num('round')))}`), QUIET],
  ['a counter that goes down on every turn', loop(`round.decrement(1);\n    ${push('v[i]', two(num('round')))}`), QUIET],
  ['a counter that goes up after the seal', loop(`${push('v[i]', two(num('round')))}\n    round.increment(1);`), QUIET],
  ['a number that goes up on every turn', loop(`turn = (turn + 1) as Uint<64>;\n    ${push('v[i]', two(num('turn')))}`), QUIET],
  // and what doesn't
  ['the amount', loop(push('v[i]', two(num('v[i]')))), OPENING],
  ['a person\'s id in a list', `  const w = ids();\n${loop(push('v[i]', two('w[i]')))}`, OPENING],
  ['a person\'s id in a list, and the place', `  const w = ids();\n${loop(push('v[i]', `persistentHash<Vector<3, Bytes<32>>>([w[i], ${num('i')}, r])`))}`, QUIET],
  ['nothing but a fixed text', loop(push('v[i]', two('pad(32, "seal")'))), OPENING],
  ['a counter moved under an if', loop(`if (flag) { round.increment(1); }\n    ${push('v[i]', two(num('round')))}`), OPENING],
  ['a counter moved by 0', loop(`round.increment(0);\n    ${push('v[i]', two(num('round')))}`), OPENING],
  ['a counter moved up and back down', loop(`round.increment(1);\n    ${push('v[i]', two(num('round')))}\n    round.decrement(1);`), OPENING],
  ['a number moved and set back', loop(`turn = (turn + 1) as Uint<64>;\n    ${push('v[i]', two(num('turn')))}\n    turn = 0;`), OPENING],
  ['a number set to the same on every turn', loop(`turn = 7;\n    ${push('v[i]', two(num('turn')))}`), OPENING],
  ['a counter that goes up by a public number, which can be 0', loop(`round.increment(step);\n    ${push('v[i]', two(num('round')))}`), OPENING, 'export ledger step: Uint<16>;\n'],
  ['a counter set to 0 before the loop, and moved in it', `  round.resetToDefault();\n${loop(`round.increment(1);\n    ${push('v[i]', two(num('round')))}`)}`, QUIET],
  // rules.md: "not set back, reset or written in another way". resetToDefault() puts the counter at 0 again, so every turn seals
  // with hash([1, r])
  ['a counter moved and set back', loop(`round.increment(1);\n    ${push('v[i]', two(num('round')))}\n    round.resetToDefault();`), OPENING],
  ['a counter set back, then moved', loop(`round.resetToDefault();\n    round.increment(1);\n    ${push('v[i]', two(num('round')))}`), OPENING],
  ['a counter moved, and set back under an if', loop(`round.increment(1);\n    ${push('v[i]', two(num('round')))}\n    if (flag) { round.resetToDefault(); }`), OPENING],
  ['a counter moved, and set back in a helper', loop(`round.increment(1);\n    ${push('v[i]', two(num('round')))}\n    back();`), OPENING, 'circuit back(): [] { round.resetToDefault(); }\n'],
  ['a counter set back on every turn, never moved', loop(`round.resetToDefault();\n    ${push('v[i]', two(num('round')))}`), OPENING],
  // a list made by map
  ['a list made by map from as many keys', `  const v = amounts();\n  const k = map((x) => persistentHash<Vector<2, Bytes<32>>>([pad(32, "seal"), x]), ids());\n  for (const i of 0..8) { ${push('v[i]', 'k[i]')} }`, QUIET],
  ['a list made by map, always its first place', `  const v = amounts();\n  const k = map((x) => persistentHash<Vector<2, Bytes<32>>>([pad(32, "seal"), x]), ids());\n  for (const i of 0..8) { ${push('v[i]', 'k[0]')} }`, OPENING],
  ['a list made by map that forgets its places', `${START}  const k = map((x) => ${two('pad(32, "seal")')}, ids());\n  for (const i of 0..8) { ${push('v[i]', 'k[i]')} }`, OPENING],
  // rules.md: "In a list made by `map` that goes for a loop over it; two places written out (`k[0]`, `k[1]`) are asked about"
  ['two places of a list made by map, no loop', `  const v = amounts();\n  const k = map((x) => x, ids());\n  ${push('v[0]', 'k[0]')}\n  ${push('v[1]', 'k[1]')}`, OPENING],
  ['a list made by map from one secret and three texts', `${START}  const k = map((t) => ${two('t')}, [pad(32, "a"), pad(32, "b"), pad(32, "c")]);\n  ${push('v[0]', 'k[0]')}\n  ${push('v[1]', 'k[1]')}`, OPENING],
  ['two places of that list without the map', `  const v = amounts();\n  const k = ids();\n  ${push('v[0]', 'k[0]')}\n  ${push('v[1]', 'k[1]')}`, QUIET],
  ['one place of it for two amounts', `${START}  const k = map((t) => ${two('t')}, [pad(32, "a"), pad(32, "b"), pad(32, "c")]);\n  ${push('v[0]', 'k[1]')}\n  ${push('v[1]', 'k[1]')}`, OPENING],
  // two hashes with one secret in one loop
  ['two hashes, places 2 * i and 2 * i + 1', loop(`${push('v[2 * i]', two(num('(2 * i)')))}\n    ${push('v[2 * i + 1]', two(num('(2 * i + 1)')))}`), QUIET],
  ['two hashes, places i and i + 1', loop(`${push('v[2 * i]', two(num('i')))}\n    ${push('v[2 * i + 1]', two(num('(i + 1)')))}`), OPENING],
  // README, Known limits: "Two more honest shapes that `--shield` asks about", each beside the way out
  ['a list of nonces beside a key read once before the loop (a known limit)', `  const n = ids();\n${loop(push('v[i]', two('n[i]')))}`, OPENING],
  ['the same, the key read inside the loop', `  const v = amounts();\n  const n = ids();\n  for (const i of 0..4) { ${push('v[i]', 'persistentHash<Vector<2, Bytes<32>>>([opening(), n[i]])')} }`, QUIET],
  ['two openings swapped by one yes/no (a known limit)', `${START}  const q = id();\n  const f = side();\n  ${push('v[0]', 'f ? r : q')}\n  ${push('v[1]', 'f ? q : r')}`, OPENING, 'witness side(): Boolean;\n'],
  ['the same two openings, not swapped', `${START}  const q = id();\n  ${push('v[0]', 'r')}\n  ${push('v[1]', 'q')}`, QUIET],
  // a list written out and given to a helper
  ['[o, o] given to a helper that seals two amounts', `  const o = opening();\n  putBoth(amounts(), [o, o]);`, OPENING, BOTH],
  ['[o, p] given to that helper', `  const o = opening();\n  const p = id();\n  putBoth(amounts(), [o, p]);`, QUIET, BOTH],
  // README, Known limits: "One finding too many"
  ['a counter before and after it goes up, no loop (a known limit)', `${START}  ${push('v[0]', two(num('round')))}\n  round.increment(1);\n  ${push('v[1]', two(num('round')))}`, OPENING],
  ['the same with a second secret', `${START}  ${push('v[0]', two(num('round')))}\n  round.increment(1);\n  ${push('v[1]', 'id()')}`, QUIET],
].map(([label, body, want, more = '']) => [`on every turn: ${label}`, LISTS + more + add(body), want, pushed]);
// "hash([secret, slot1]) and hash([secret, slot2]) can be the same, unless the circuit asserts slot1 != slot2"
const slots = (body, more = '') => `${DECL}${more}export circuit add(slot1: Uint<8>, slot2: Uint<8>): [] {\n  const r = opening();\n${body}\n}\n`;
const both = [seal('c = ', 'c', ['witness:amount', 'param:slot1', 'witness:opening']), seal('d = ', 'd', ['witness:price', 'param:slot2', 'witness:opening'])];
const pair = (a = 'slot1', b = 'slot2') => `  c = persistentCommit<Uint<64>>(amount(), ${two(num(a))});\n  d = persistentCommit<Uint<64>>(price(), ${two(num(b))});`;
const SLOTS = [
  ['two slots, nothing said about them', slots(pair()), OPENING],
  ['two slots, assert(slot1 != slot2)', slots(`  assert(slot1 != slot2, "two slots");\n${pair()}`), QUIET],
  ['two slots, assert(slot2 != slot1)', slots(`  assert(slot2 != slot1, "two slots");\n${pair()}`), QUIET],
  ['two slots, the assert after the seals', slots(`${pair()}\n  assert(slot1 != slot2, "two slots");`), QUIET],
  ['two slots, assert(slot1 < slot2)', slots(`  assert(slot1 < slot2, "in order");\n${pair()}`), QUIET],
  ['two slots, assert(slot1 > slot2)', slots(`  assert(slot1 > slot2, "in order");\n${pair()}`), QUIET],
  ['two slots, assert(slot1 <= slot2)', slots(`  assert(slot1 <= slot2, "in order");\n${pair()}`), OPENING],
  // "asserts on every call"
  ['two slots, the assert after an early return', slots(`${pair()}\n  if (flag) { return; }\n  assert(slot1 != slot2, "two slots");`, 'export ledger flag: Boolean;\n'), OPENING],
  ['two slots, the assert before the seals, and a return at the end', slots(`  assert(slot1 != slot2, "two slots");\n${pair()}\n  return;`), QUIET],
  // rules.md: "an assert that comes after an early `return` isn't made on every call"; one that comes before it is
  ['two slots, an early return, then the assert and the seals', slots(`  if (flag) { return; }\n  assert(slot1 != slot2, "two slots");\n${pair()}`, 'export ledger flag: Boolean;\n'), OPENING],
  ['two slots, the assert, an early return, then the seals', slots(`  assert(slot1 != slot2, "two slots");\n  if (flag) { return; }\n${pair()}`, 'export ledger flag: Boolean;\n'), QUIET],
  ['two slots, the assert before an early return', slots(`  assert(slot1 != slot2, "two slots");\n${pair()}\n  if (flag) { return; }\n  c = d;`, 'export ledger flag: Boolean;\n'), QUIET],
  ['two slots, the assert under an if', slots(`  if (flag) { assert(slot1 != slot2, "two slots"); }\n${pair()}`, 'export ledger flag: Boolean;\n'), OPENING],
  ['two slots, one of two ways in the assert', slots(`  assert(flag || slot1 != slot2, "two slots");\n${pair()}`, 'export ledger flag: Boolean;\n'), OPENING],
  ['two slots, each only not 0', slots(`  assert(slot1 != 0, "no");\n  assert(slot2 != 0, "no");\n${pair()}`), OPENING],
  ['two slots, assert(slot1 == slot2)', slots(`  assert(slot1 == slot2, "one slot");\n${pair()}`), OPENING],
  ['slot 1 for both, assert(slot1 != slot2)', slots(`  assert(slot1 != slot2, "two slots");\n${pair('slot1', 'slot1')}`), OPENING],
  ['two fixed slots', slots(pair('1', '2')), QUIET],
].map(([label, src, want]) => [label, src, want, both]);
const CASES = [
  ...TURNS, ...SLOTS,
  // "The two sides of one `if` count as one seal, unless the loop can change the answer"
  ['the two sides of an if that the loop can turn', LISTS + add(loop(`if (i == 0) { ${push('v[i]', 'r')} } else { d = persistentCommit<Uint<64>>(price(), r); }`)), OPENING, [seal('seals.', 'seals', ['witness:amounts', 'witness:opening']), seal('d = ', 'd', ['witness:price', 'witness:opening'])]],
  // "compares with a public, published, fixed or short value"
  ['an opening under 1000', `${DECL}export ledger t: Field;\nwitness salt(): Field;\n${add('  const s = salt();\n  assert((s as Uint<128>) < 1000, "no");\n  t = transientCommit<Uint<64>>(amount(), s);')}`, OPENING, [seal('t = ', 't', ['witness:amount', 'witness:salt'])]],
];
// Helpers one in the next: the last one seals. Whatever the depth, an open seal is never a pass
const chain = (n, salt) => `${DECL}circuit h${n}(v: Uint<64>): Bytes<32> { return persistentCommit<Uint<64>>(v, ${salt}); }\n${Array.from({ length: n - 1 }, (_, i) => n - 1 - i).map(k => `circuit h${k}(v: Uint<64>): Bytes<32> { return h${k + 1}(v); }\n`).join('')}${add('  c = h1(amount());')}`;
leak('GF-68 5 helpers one in the next, a fixed opening', one('5 helpers fixed', chain(5, 'pad(32, "rice")'), [seal()]));
quiet('GF-68 5 helpers one in the next, a private opening', one('5 helpers private', chain(5, 'opening()'), [seal()]));
for (const [label, salt] of [['a fixed opening', 'pad(32, "rice")'], ['a private opening', 'opening()']]) {
  const r = one(`45 helpers ${label}`, chain(45, salt), [seal()]);
  ok(r.code === 1 && open(r).some(f => f.code === 'GF-S03' || f.code === 'GF-S04'), `GF-68 45 helpers one in the next, ${label} -> never a pass`, show(r));
}
for (const [label, src, want, entries] of CASES) {
  const r = one(label, src, entries);
  if (want === LEAK) leak(`GF-68 ${label}`, r);
  else if (want === QUIET) quiet(`GF-68 ${label}`, r);
  else limit(`GF-68 ${label}`, r, OPENING);
}
/** Exactly these are open, one finding for each pattern ("GF-S03 rice.compact: witness:cost ..."), exit 1. */
const only = (label, r, ...res) => {
  const o = open(r).map(say);
  ok(r.code === 1 && o.length === res.length && res.every(x => o.some(y => x.test(y))), `${label} -> open: ${res.map(x => x.source).join(', ')}, and nothing else`, show(r));
  const unsure = o.some(x => x.startsWith('GF-S04'));
  ok(r.json?.shield_unchecked === unsure && NOTFULL.test(r.last) === unsure, `${label} -> ${unsure ? 'not ' : ''}a full check`, show(r));
};

// ==== GF-68 and GF-66: an opening or an amount published in a sum ====
{
  const T = `${DECL}export ledger t: Field;\nexport ledger o: Field;\nexport ledger step: Field;\nwitness salt(): Field;\nwitness pepper(): Field;\n`;
  const t = seal('t = ', 't', ['witness:amount', 'witness:salt']);
  const sum = (what, ...from) => D('add', `disclose(${what}`, from, { secretBits: 255 });
  const sealed = '  t = transientCommit<Uint<64>>(amount(), s);';
  // what is added is fixed or public, so anyone can take it off again: the opening itself is a LEAK, beside the disclosed input
  for (const [label, what] of [['plus 1', 's + 1'], ['plus a public number', 's + step'], ['less a public number', 's - step']]) {
    only(`GF-68 an opening published ${label}`, one(`opening published ${label}`, `${T}${add(`  const s = salt();\n  o = disclose(${what});\n${sealed}`)}`, [t, sum(what, 'witness:salt')]), /^GF-S03 .*: opening /, /^GF-S03 .*: witness:salt \(/);
  }
  only('GF-68 an opening published as it is', one('opening published as it is', `${T}${add(`  const s = salt();\n  o = disclose(s);\n${sealed}`)}`, [t, sum('s', 'witness:salt')]), /^GF-S03 .*: witness:salt \(an opening\)/);
  {
    // with another secret in the sum nobody can take it apart, but the opening isn't "published nowhere" either: never a pass
    const r = one('opening published plus a secret', `${T}${add(`  const s = salt();\n  o = disclose(s + pepper());\n${sealed}`)}`, [t, sum('s + pepper()', 'witness:salt', 'witness:pepper')]);
    ok(r.code === 1 && !open(r).some(f => f.code === 'GF-S03' && /: opening |\(an opening\)/.test(f.about)), 'GF-68 an opening published in a sum with another secret -> not called an open seal', show(r));
  }
  // the neighbour: another secret is in the sum, the opening isn't
  only('GF-68 another secret published plus 1', one('another secret published plus 1', `${T}${add('  o = disclose(pepper() + 1);\n  t = transientCommit<Uint<64>>(amount(), salt());')}`, [t, sum('pepper() + 1', 'witness:pepper')]), /^GF-S03 .*: witness:pepper \(255-bit\)/);
}
const A = `${HEAD}export ledger price: Uint<64>;
export ledger h: Bytes<32>;
export ledger a: Uint<128>;
export ledger flag: Boolean;
witness amount(): Uint<64>;
witness cost(): Uint<64>;
witness fee(): Uint<64>;
witness opening(): Bytes<32>;
`;
const AMOUNT = /^GF-S04 value .*witness:amount\b/;
{
  // rules.md: "a `price` that ... the contract publishes anywhere (alone, or in a sum with nothing else that is private ...)"
  const pub = (what, ...from) => D('add', `disclose(${what}`, from, { secretBits: 65 });
  const COST = /^GF-S03 .*: witness:cost \(/, FEE = /^GF-S03 .*: witness:fee \(/, BOTH = /^GF-S03 .*: witness:cost \+ witness:fee \(/;
  for (const [label, body, entries, ...want] of [
    ['p + 5', '  const p = cost();\n  a = disclose(p + 5);\n  assert(amount() == p, "no");', [pub('p + 5', 'witness:cost')], COST, AMOUNT],
    ['p + a public number', '  const p = cost();\n  a = disclose(p + price);\n  assert(amount() == p, "no");', [pub('p + price', 'witness:cost')], COST, AMOUNT],
    ['p + a private fee', '  const p = cost();\n  a = disclose(p + fee());\n  assert(amount() == p, "no");', [pub('p + fee()', 'witness:cost', 'witness:fee')], BOTH],
    ['p + a fee that is published too', '  const p = cost();\n  const q = fee();\n  a = disclose(p + q);\n  price = disclose(q);\n  assert(amount() == p, "no");', [pub('p + q', 'witness:cost', 'witness:fee'), pub('q)', 'witness:fee')], BOTH, FEE, AMOUNT],
  ]) only(`GF-66 assert(amount == p), published: ${label}`, one(`assert published ${label}`, A + add(body), entries), ...want);
}
// ==== GF-66: hashes on the two sides of an assert, and an assert(false) in a helper ====
{
  const mix = (v, r) => `persistentHash<[Uint<64>, Bytes<32>]>([${v}, ${r}])`;
  const stop = 'circuit stop(): [] { assert(false, "no"); }\n';
  const VALUE = 'value', NOTE = 'note', SILENT = 'silent';
  for (const [label, src, want] of [
    // "comparing a hash of the amount with a public one, when the rest of the hash is known or stands on both sides"
    ['a hash of the amount and a fixed text == a public hash', add(`  assert(${mix('amount()', 'pad(32, "x")')} == h, "no");`), VALUE],
    ['a hash of the amount and a secret == a public hash', add(`  assert(${mix('amount()', 'opening()')} == h, "no");`), SILENT],
    ['the same secret in both hashes, the amount and the price', add(`  const r = opening();\n  assert(${mix('amount()', 'r')} == ${mix('price', 'r')}, "no");`), VALUE],
    ['the same secret in both hashes, two private amounts', add(`  const r = opening();\n  assert(${mix('amount()', 'r')} == ${mix('cost()', 'r')}, "no");`), SILENT],
    ['amount + 5 == price', add('  assert(amount() + 5 == price, "no");'), VALUE],
    // after an early return: a call that gets there and lands still says that it held
    ['amount == price, after an early return', add('  if (flag) { return; }\n  assert(amount() == price, "no");'), VALUE],
    ['amount <= price, after an early return', add('  if (flag) { return; }\n  assert(amount() <= price, "no");'), NOTE],
    // "`if (amount != price) { assert(false, ...); }` (also when the `assert` stands in a helper)"
    ['stop() if amount isn\'t price', stop + add('  if (amount() != price) { stop(); }'), VALUE],
    ['stop() in the else of amount == price', stop + add('  if (amount() == price) { } else { stop(); }'), VALUE],
    ['stop() two helpers down', `${stop}circuit halt(): [] { stop(); }\n${add('  if (amount() != price) { halt(); }')}`, VALUE],
    ['stop() if amount is over price', stop + add('  if (amount() > price) { stop(); }'), NOTE],
    ['stop() if a public number isn\'t price', stop + add('  if (a != price) { stop(); }'), SILENT],
    ['stop() if amount is price: != can\'t give it away', stop + add('  if (amount() == price) { stop(); }'), SILENT],
    ['a helper that never stops, if amount isn\'t price', `circuit fine(): [] { assert(true, "no"); }\n${add('  if (amount() != price) { fine(); }')}`, SILENT],
  ]) {
    const r = one(`assert ${label}`, A + src, []), n = r.find('GF-N14');
    if (want === VALUE) only(`GF-66 assert: ${label}`, r, AMOUNT);
    else {
      quiet(`GF-66 assert: ${label}`, r);
      ok(want === NOTE ? n.length === 1 && /rice\.compact:\d+/.test(n[0].why) : n.length === 0, `GF-N14 assert: ${label} -> ${want === NOTE ? 'the note, with the line' : 'no note'}`, n.map(f => f.why));
    }
  }
}

// ==== GF-68: two contracts that include one file ====
{
  // An included file is part of each contract: `opening` in it is whatever that contract calls so.
  const main = `${DECL}include "salt";\n${add('  c = persistentCommit<Uint<64>>(amount(), salt());')}`;
  const fixed = main.replace('witness opening(): Bytes<32>;', 'circuit opening(): Bytes<32> { return pad(32, "beans"); }');
  const salt = body => `circuit salt(): Bytes<32> { return ${body}; }\n`;
  const both2 = files => see(mapOf(files, [['rice.compact', seal()], ['beans.compact', seal()]]), [folder(files, `two contracts include ${files['salt.compact'].length} ${files['beans.compact'].length}`)]);
  const good = both2({ 'rice.compact': main, 'beans.compact': main, 'salt.compact': salt('opening()') });
  quiet('GF-68 two contracts include one file, and each has a witness for the opening', good);
  ok(['rice.compact', 'beans.compact', 'salt.compact'].every(f => good.find('GF-N12').some(n => n.why.includes(f))), 'GF-66 GF-N12 lists all three files', good.find('GF-N12').map(n => n.why));
  only('GF-68 two contracts include one file that gives a fixed opening', both2({ 'rice.compact': main, 'beans.compact': main, 'salt.compact': salt('pad(32, "rice")') }), /^GF-S03 rice\.compact: opening /, /^GF-S03 beans\.compact: opening /);
  only('GF-68 two contracts include one file, and in one of them its opening() is fixed', both2({ 'rice.compact': main, 'beans.compact': fixed, 'salt.compact': salt('opening()') }), /^GF-S03 beans\.compact: opening /);
  // the circuit itself stands in the shared file; it is listed once, under that file
  for (const [label, body, over, from] of [['commitment', 'persistentCommit<Uint<64>>(amount(), opening())', { protection: 'commit' }, ['witness:amount', 'witness:opening']], ['hash', 'persistentHash<Uint<64>>(amount())', { protection: 'hash' }, ['witness:amount']]]) {
    const files = { 'rice.compact': `${DECL}include "put";\n`, 'beans.compact': `${DECL}include "put";\n`, 'put.compact': `export circuit put(): [] {\n  c = disclose(${body});\n}\n` };
    const r = see(mapOf(files, [['put.compact', D('put', 'disclose(', from, over)]]), [folder(files, `two contracts include a ${label}`)]);
    if (label === 'commitment') quiet('GF-66 two contracts include one circuit that publishes a commitment', r);
    else only('GF-66 two contracts include one circuit that publishes a hash of the amount', r, /^GF-S03 put\.compact: witness:amount \(hash\) in put$/);
  }
}

// ==== GF-66: an older map that lost an argument ====
{
  // The code publishes one argument (or witness) more than the map says; beside it, the map of the text as it is.
  const L = `${HEAD}export ledger a: Uint<64>;\nexport ledger k: Bytes<32>;\nwitness amount(): Uint<64>;\nwitness extra(): Uint<64>;\n`;
  const args = 'n: Uint<64>, m: Uint<64>', add2 = (body, more = '', head = args) => `${L}${more}export circuit add(${head}): [] {\n${body}\n}\n`;
  const H2 = (x, y) => `  k = disclose(persistentHash<Vector<2, Uint<64>>>([${x}, ${y}]));`;
  const hash = { protection: 'hash' };
  for (const [label, src, over, now, old] of [
    ['a sum of two arguments, the first', add2('  a = disclose((n + m) as Uint<64>);'), {}, ['param:n', 'param:m'], ['param:n']],
    ['a sum of two arguments, the second', add2('  a = disclose((n + m) as Uint<64>);'), {}, ['param:n', 'param:m'], ['param:m']],
    ['a sum kept in a const', add2('  const s = (n + m) as Uint<64>;\n  a = disclose(s);'), {}, ['param:n', 'param:m'], ['param:n']],
    ['an argument and a witness, the witness', add2('  a = disclose((n + amount()) as Uint<64>);', '', 'n: Uint<64>'), {}, ['param:n', 'witness:amount'], ['witness:amount']],
    ['an argument and a witness, the argument', add2('  a = disclose((n + amount()) as Uint<64>);', '', 'n: Uint<64>'), {}, ['param:n', 'witness:amount'], ['param:n']],
    // GF-66: "one witness or argument more in the code", also inside a hash
    ['a hash of two arguments, one of them', add2(H2('n', 'm')), hash, ['param:n', 'param:m'], ['param:n']],
    ['a hash of two witnesses, one of them', add2(H2('amount()', 'extra()')), hash, ['witness:amount', 'witness:extra'], ['witness:amount']],
    // README, Known limits, leaves out only "a helper that is called from more than one place"; this one is called once
    ['a sum passed to a helper called once', add2('  put((n + m) as Uint<64>);', 'circuit put(x: Uint<64>): [] { a = disclose(x); }\n'), {}, ['param:n', 'param:m'], ['param:n']],
  ]) {
    const e = from => D('add', 'disclose(', from, over);
    const o = one(null, src, [e(old)]);
    ok(o.code === 1 && o.find('GF-S04').some(f => f.variant === 'code' && f.severity === 'limit') && o.json?.shield_unchecked === true && NOTFULL.test(o.last), `GF-66 an older map: ${label} -> GF-S04 kind code`, show(o));
    const r = one(`older map ${label}`, src, [e(now)]);
    ok(r.code === 1 && open(r).length === 1 && open(r)[0].code === 'GF-S03' && now.every(x => open(r)[0].about.includes(x)) && r.json?.shield_unchecked === false, `GF-66 an older map: ${label}, its neighbour: the map of this text -> one GF-S03, a full check`, show(r));
  }
}

// ==== SPEC cards: GF-39 and GF-69 ====
const F4 = '| Field | Type | Written by | Why public |\n|---|---|---|---|', C5 = '| Circuit | Caller | Args | Effect | Asserts |\n|---|---|---|---|---|';
const row = (name, type, why = 'needed', by = '`store`') => `| \`${name}\` | \`${type}\` | ${by} | ${why} |`;
/** A card with an owner's hash, the given rows, one circuit, and a tail after the Accepted leaks. */
const card = ({ rows = [], args = 'none', effect = 'writes it', tail = '', accepted = '- Nothing yet.' }) => {
  const text = ['# SPEC: Held-out Rice Store', '## Public ledger fields', [F4, row('owner', 'Bytes<32>', 'A hash of the organiser\'s secret', 'constructor'), ...rows].join('\n'), '## Circuits', `${C5}\n| \`store\` | anyone | ${args} | ${effect} | none |`, '## Accepted leaks', accepted, tail, ''].join('\n\n');
  const r = run(file(text, 'SPEC.md'), ['--format', 'json']), findings = r.json?.findings ?? [];
  return { ...r, findings, find: c => findings.filter(f => f.code === c) };
};
const saw = r => ({ code: r.code, open: open(r).map(f => `${f.code} ${f.what}`), err: r.stderr.slice(0, 300) });
/** One GF-L19, a LIMIT that names the field; and named under Accepted leaks, it is accepted. */
const asks = (label, name, c) => {
  const r = card(c), o = open(r);
  ok(r.code === 1 && o.length === 1 && o[0].code === 'GF-L19' && o[0].severity === 'limit' && new RegExp(`\\b${name}\\b`).test(o[0].what), `${label} -> one GF-L19, a LIMIT, naming ${name}`, saw(r));
};
const passes = (label, c, note) => {
  const r = card(c);
  ok(r.code === 0 && open(r).length === 0 && (!note || r.find(note).length === 1), `${label} -> nothing open${note ? `, the note ${note}` : ''}`, { ...saw(r), codes: r.findings.map(f => f.code) });
};
{
  // GF-69: "bytes or text that "Why public" calls an amount (not a yes/no, a set of marks or a tree's root)"
  const why = (type, text, effect) => ({ rows: [row('held', type, text)], effect });
  for (const t of ['Bytes<32>', 'Bytes<16>', 'Opaque<"string">']) for (const w of ['The amount on the shelf', 'The balance of the shelf', 'The total on the shelf']) asks(`GF-69 a ${t}, "${w}"`, 'held', why(t, w));
  for (const t of ['Bytes<32>', 'Opaque<"string">']) for (const w of ['A commitment to the amount on the shelf', 'needed', 'The name of the shelf']) passes(`GF-69 a ${t}, "${w}"`, why(t, w));
  asks('GF-69 a map of bytes, "The amount of every coin"', 'held', why('Map<Bytes<32>, Bytes<32>>', 'The amount of every coin'));
  // a yes/no that speaks of a total
  for (const w of ['Whether the total reached the goal', 'The total is above the goal']) {
    passes(`GF-69 a yes/no, "${w}"`, why('Boolean', w));
    // "not in a `Boolean`": the type says that it is a yes/no, not the words
    for (const t of ['Uint<64>', 'Bytes<32>', 'Opaque<"string">']) asks(`GF-69 a ${t}, "${w}"`, 'held', why(t, w));
  }
  passes('GF-69 a map of yes/noes, "Whether each total reached its goal"', why('Map<Bytes<32>, Boolean>', 'Whether each total reached its goal'));
  // a set of marks about coins
  for (const w of ['A mark for each coin that was spent', 'Marks of spent coins, so no coin counts twice', 'One nullifier per coin']) passes(`GF-69 a set of bytes, "${w}"`, why('Set<Bytes<32>>', w));
  for (const w of ['The amount of every coin', 'The value of each coin']) asks(`GF-69 a set of bytes, "${w}"`, 'held', why('Set<Bytes<32>>', w));
  asks('GF-69 a set of numbers, "A mark for each coin that was spent"', 'held', why('Set<Uint<64>>', 'A mark for each coin that was spent'));
  // a tree's root
  passes('GF-69 a field called root, "The root of the tree of amounts"', { rows: [row('root', 'Bytes<32>', 'The root of the tree of amounts')] });
  passes('GF-69 a MerkleTreeDigest, "The root of the tree of amounts"', why('MerkleTreeDigest', 'The root of the tree of amounts'));
  passes('GF-69 a tree, "A tree of commitments to amounts"', why('MerkleTree<10, Bytes<32>>', 'A tree of commitments to amounts'));
  asks('GF-69 a tree of numbers', 'held', why('MerkleTree<10, Uint<64>>', 'needed'));
  // the card says it is a tree's root, whatever the field is called
  passes('GF-69 32 bytes, "The root of the tree of amounts"', why('Bytes<32>', 'The root of the tree of amounts'));
  passes('GF-69 a tree, "The tree\'s root: members prove their amount is in it"', why('HistoricMerkleTree<10, Bytes<32>>', 'The tree\'s root: members prove their amount is in it'));
  asks('GF-69 32 bytes, "The amount at the root of the shelf"', 'held', why('Bytes<32>', 'The amount at the root of the shelf'));
}
{
  // GF-69: "a name alone isn't enough when the effect adds to the field"
  for (const [name, type, note] of [['caseCount', 'Uint<64>', 'GF-N07'], ['closeDeadline', 'Uint<64>', 'GF-N07'], ['round', 'Counter', 'GF-N06']]) {
    const rows = [row(name, type)];
    asks(`GF-69 ${name}, "adds the cases to it"`, name, { rows, effect: `adds the cases to \`${name}\`` });
    passes(`GF-69 ${name}, "adds 1 to it"`, { rows, effect: `adds 1 to \`${name}\`` }, note);
  }
  // rules.md: "a Counter that a number argument goes into needs "by 1""
  for (const name of ['round', 'step']) passes(`GF-69 a Counter called ${name}, "writes it"`, { rows: [row(name, 'Counter')] }, 'GF-N06');
  passes('GF-69 a Counter called caseCount, "adds 1 to it"', { rows: [row('caseCount', 'Counter')], effect: 'adds 1 to `caseCount`' }, 'GF-N06');
  passes('GF-69 a Counter called caseCount, "writes it", no arguments: its name says it', { rows: [row('caseCount', 'Counter')] }, 'GF-N06');
  for (const args of ['`n: Uint<16>`', '`count: Uint<16>`']) {
    const r = card({ rows: [row('caseCount', 'Counter')], args });
    ok(r.code === 1 && open(r).length === 1 && /caseCount/.test(open(r)[0].what), `GF-69 a Counter called caseCount that ${args} goes into, no "by 1" -> a finding`, saw(r));
  }
  passes('GF-69 a Uint<64> called round that `round: Uint<64>` goes into', { rows: [row('round', 'Uint<64>')], args: '`round: Uint<64>`' }, 'GF-N07');
  passes('GF-69 that Counter, "increments it by 1"', { rows: [row('caseCount', 'Counter')], args: '`count: Uint<16>`', effect: 'increments `caseCount` by 1' }, 'GF-N06');
  // "for one that is named as an id, a round or a step, "increments" is enough"; "writes it" isn't, and for a count "increments" isn't.
  // KNOWN FAILING (caseCount, "increments `caseCount`"): a note. With an argument called n it is a GF-L07
  for (const [name, effect, note] of [['round', 'writes it', false], ['round', 'increments `round`', true], ['step', 'increments `step`', true], ['caseCount', 'increments `caseCount`', false], ['caseCount', 'increments `caseCount` by 1', true]]) {
    const c = { rows: [row(name, 'Counter')], args: `\`${name}: Uint<16>\``, effect }, r = card(c), label = `GF-69 a Counter called ${name} that a number argument goes into, "${effect}"`;
    if (note) passes(label, c, 'GF-N06');
    else ok(r.code === 1 && open(r).length === 1 && open(r)[0].what.includes(name), `${label} -> a finding`, saw(r));
  }
  asks('GF-69 closeDeadline, "increases it by the amount"', 'closeDeadline', { rows: [row('closeDeadline', 'Uint<64>')], effect: 'increases `closeDeadline` by the amount' });
  passes('GF-69 closeDeadline, "sets it"', { rows: [row('closeDeadline', 'Uint<64>')], effect: 'sets `closeDeadline`' }, 'GF-N07');
  // README, Known limits: "is a note (GF-N06, GF-N07), not a finding: read those notes"
  passes('README, Known limits: caseCount, "Stores the new number of cases"', { rows: [row('caseCount', 'Uint<64>')], effect: 'Stores the new number of cases' }, 'GF-N07');
  passes('README, Known limits: an own type, "The terms of each deposit, with what it holds"', { rows: [row('book', 'Line', 'The terms of each deposit, with what it holds')] }, 'GF-N07');
  asks('GF-69 an own type, "One line for each deposit, with what it holds"', 'book', { rows: [row('book', 'Line', 'One line for each deposit, with what it holds')] });
}
{
  // GF-39: "an Effect cell that writes a backticked name without a row of its own"
  const effect = (e, args) => ({ effect: e, args });
  for (const e of ['adds the amount to `pot`', 'adds `amount` to `pot`', 'the amount is added to `pot`', 'the amount goes into `pot`', 'stores the amount in `pot`', 'increments `pot`', 'takes 1 from `owner`, sets `pot`']) asks(`GF-39 the Effect "${e}", and no row for pot`, 'pot', effect(e, e.includes('`amount`') ? '`amount: Bytes<32>`' : 'none'));
  // each says that `pot` is written
  for (const e of ['writes `owner` and `pot`', '`pot` goes up by the amount', '`pot` += n', 'overwrites `pot`']) asks(`GF-39 the Effect "${e}", and no row for pot`, 'pot', effect(e));
  // "any backticked name after to, into or in", and a list of names; what goes in is an argument
  for (const e of ['Deposits `amount` into `pot`', 'Updates `owner`, `amount` and `pot`']) asks(`GF-39 the Effect "${e}", and no row for pot`, 'pot', effect(e, '`amount: Bytes<32>`'));
  for (const e of ['Deposits `amount` into `label`', 'Updates `owner`, `amount` and `label`']) passes(`GF-39 the Effect "${e}", and a row for label`, { rows: [row('label', 'Bytes<32>')], effect: e, args: '`amount: Bytes<32>`' });
  // "unless it is a type named in a Type cell"
  const book = e => ({ rows: [row('book', 'Map<Bytes<32>, Line>', 'The terms of each deposit')], effect: e });
  for (const e of ['Inserts a `Line` into `book`', 'Inserts into `book` a `Line`']) passes(`GF-39 the Effect "${e}": Line is the type of book`, book(e), 'GF-N07');
  asks('GF-39 the Effect "Inserts a `Line` into `pot`": Line is a type, pot has no row', 'pot', book('Inserts a `Line` into `pot`'));
  passes('GF-39 the Effect "Writes a `Line`": Line is the type of book', book('Writes a `Line`'), 'GF-N07');
  asks('GF-39 the Effect "Writes a `Slip`": no Type cell names Slip', 'Slip', book('Writes a `Slip`'));
  for (const e of ['reads `pot`', 'returns `pot`', 'checks the caller against `pot`', 'reads `pot`, writes `owner`', 'writes `owner` after it reads `pot`']) passes(`GF-39 the Effect "${e}": pot isn't written`, effect(e));
  passes('GF-39 the Effect "adds `amount` to `owner`": amount is what is added', effect('adds `amount` to `owner`', '`amount: Bytes<32>`'));
  for (const e of ['adds the amount to `held`', 'adds the amount to held']) asks(`GF-69 the Effect "${e}", and a row for held that says nothing`, 'held', { rows: [row('held', 'Uint<64>')], effect: e });
  // GF-39: "or says the constructor while a circuit's Effect writes it"
  const setup = (e, type = 'Uint<64>') => ({ rows: [row('held', type, 'needed', 'constructor')], effect: e });
  for (const t of ['Uint<64>', 'Counter', 'Slot']) {
    for (const e of ['adds the amount to `held`', 'writes `held`']) asks(`GF-39 a ${t} "written by" the constructor, and the Effect "${e}"`, 'held', setup(e, t));
    for (const e of ['writes it', 'reads `held`', 'checks the amount against `held`', 'writes `owner` when `held` allows it']) passes(`GF-39 a ${t} "written by" the constructor, and the Effect "${e}"`, setup(e, t));
  }
  // the same ways to say it as for a name without a row (above)
  for (const e of ['the amount is added to `held`', 'the amount goes into `held`', 'increases `held` by the amount', '`held` goes up by the amount']) asks(`GF-39 a Uint<64> "written by" the constructor, and the Effect "${e}"`, 'held', setup(e));
}
{
  // GF-39: "a line elsewhere that gives a name in backticks with a number type and calls it public (not under a heading about private
  // data, and not "never public")"
  const under = (head, line) => ({ tail: `## ${head}\n\n${line}` });
  for (const line of ['`pot` is a public `Uint<64>`.', 'The public `pot` is a `Uint<64>`.', 'The contract keeps `pot`, a `Counter`. It is public.', 'The sum is kept in `pot` (`Uint<64>`); this field is public by design.', 'The public can read `pot` (`Uint<64>`).', '`n` (`Uint<64>`) is never public.\n`pot` is a public `Uint<64>`.']) asks(`GF-39 "${line.replace('\n', ' / ')}" under "## Notes"`, 'pot', under('Notes', line));
  // the line calls `pot` public and `n` not; and a line of a table is a line
  for (const line of ['`pot` is a public `Uint<64>`, `n` is never public.', '`pot` is a public `Uint<64>`. The amount `n` is not public.', '| Name | Note |\n|---|---|\n| `pot` | a public `Uint<64>` |']) asks(`GF-39 "${line.replaceAll('\n', ' / ')}" under "## Notes"`, 'pot', under('Notes', line));
  for (const line of ['`pot` is a `Uint<64>`, never public.', '`pot` (`Uint<64>`) must never be public.', '`pot` is a `Uint<64>` that is not public.', '`pot` is a `Uint<64>`; it stays private.', '`pot` is a `Uint<64>`.', '`pot` is a public `Bytes<32>`.']) passes(`GF-39 "${line}" under "## Notes"`, under('Notes', line));
  for (const head of ['Private data', 'Private state', 'What stays private']) passes(`GF-39 "\`pot\`: \`Uint<64>\`, public" under "## ${head}"`, under(head, '- `pot`: `Uint<64>`, public'));
  passes('GF-39 a public number under "## Notes" that has a row', { rows: [row('closeDeadline', 'Uint<64>')], tail: '## Notes\n\n`closeDeadline` is a public `Uint<64>`.' }, 'GF-N07');
}

if (process.env.GF16_WRITE) for (const [i, [label, files]] of written.entries()) for (const [p, text] of Object.entries(files)) {
  const f = join(process.env.GF16_WRITE, `${String(i + 1).padStart(2, '0')}-${label.replace(/[^a-z0-9]+/gi, '-').slice(0, 60)}`, p);
  mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text);
}
finish('sixteenth-review');
