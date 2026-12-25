// Held-out tests: --shield comparison and SPEC card reading.
// covers: GF-12@8ae732
// covers: GF-13@823a7d
// covers: GF-24@6dbe32
// covers: GF-29@ef68c6
// covers: GF-32@5e8389
// covers: GF-66@a78941
//
// The --shield input follows midnight-shield's `--print disclosures --format json` output:
// { "tool": "midnight-shield", "disclosures": [ { file, circuit, loc, via, target, sources, protection, snippet, findings } ] }
// where sources are "param:<name>" (a circuit argument) or "witness:<name>", protection is
// raw | hash | commit | public | constant, and a ledger method call has target "<field>.<method>()".
//
// Fourteenth review: GF-12 (8ae732) now adds that midnight-shield names a field only for a value that didn't pass through
// disclose(). Read again: every entry here names its field and has via "ledger write", so each one is that case and the
// checks stand. Values that did go through disclose() (GF-65) are in fourteenth-review.test.mjs.
// Fifteenth review: GF-66 (83dd09) makes --shield without --contract never a pass. The checks here ask which GF-S01/S02 a map
// gives, so they stand without code; the one that asks for exit 0 now has a contract behind it (shield-contracts/bare), and
// one more says that the made-up map alone never passes. Read again at b4db9c and a78941: bare.compact has no assert and no disclose(), so
// what that text adds changes nothing here.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, base, run, file, ok, finish, brief, L17, SKILL } from './_lib.mjs';

const entry = (circuit, target, sources, protection = 'raw', line = 7) => ({
  file: 'rice.compact', circuit, loc: { line, column: 3 }, via: 'ledger write', target, sources, protection, snippet: '', findings: [],
});
const shield = (...disclosures) => file({ tool: 'midnight-shield', version: '0.0.0', disclosures }, 'shield.json');
const withShield = (design, ...d) => check(design, ['--shield', shield(...d)]);

const design = base({ ledger_fields: { riceTotal: 'total', ownerHash: 'other: hash of the organiser key' } });

// ---- GF-12 S01: a field written in the clear that the settings don't list
{
  const r = withShield(design, entry('deposit', 'lastSack', ['param:sacks']));
  ok(r.has('GF-S01'), 'GF-12 raw write to an unlisted field -> GF-S01', brief(r));
  ok(r.code === 1, 'GF-12 open GF-S01 -> exit 1', brief(r));
}
{
  const r = withShield(design, entry('deposit', 'lastSack', ['witness:sacks']));
  ok(r.has('GF-S01'), 'GF-12 raw write of a witness value to an unlisted field -> GF-S01', brief(r));
}
{
  // GF-32 (5e8389): only a commitment hides an input; a hash of an argument or witness counts as clear
  const r = withShield(design, entry('deposit', 'lastSack', ['witness:sacks'], 'commit'));
  ok(!r.has('GF-S01'), 'GF-12 commit write to an unlisted field -> no GF-S01', brief(r));
}
for (const src of ['witness:sacks', 'param:sacks']) {
  const r = withShield(design, entry('deposit', 'lastSack', [src], 'hash'));
  ok(r.has('GF-S01'), `GF-32 hash of ${src} written to an unlisted field -> GF-S01`, brief(r));
}
{
  const r = withShield(design, entry('deposit', 'riceTotal', ['param:sacks'], 'hash'));
  ok(r.has('GF-S02'), 'GF-32 round-end total written as a hash of a call argument -> GF-S02', brief(r));
}
{
  const r = withShield(design, entry('deposit', 'riceTotal', ['witness:sacks'], 'commit'));
  ok(!r.has('GF-S02') && !r.has('GF-S01'), 'GF-32 round-end total written as a commitment of a witness -> neither S01 nor S02', brief(r));
}
{
  // GF-29 (ef68c6): a total written from a witness is treated like one from an argument
  const r = withShield(design, entry('deposit', 'riceTotal', ['witness:amt'], 'raw'));
  ok(r.has('GF-S02'), 'GF-29 round-end total written from a witness -> GF-S02', brief(r));
}
{
  const r = withShield(design, entry('setup', 'ownerHash', ['witness:sk'], 'hash'), entry('closeRound', 'riceTotal', [], 'public'));
  ok(!r.has('GF-S01') && !r.has('GF-S02'), 'GF-12 listed fields, total written at close from no argument -> no GF-S01/S02', brief(r));
}
{
  // rules.md: "or mapped to a fact that isn't public"
  const d = base({ public: [], ledger_fields: { riceTotal: 'total' } });
  const r = withShield(d, entry('deposit', 'riceTotal', ['witness:sacks']));
  ok(r.has('GF-S01'), 'GF-12 raw write to a field mapped to a fact that is not public -> GF-S01', brief(r));
}
{
  const r = withShield({ ...design, accept: [...L17, { rule: 'GF-S01', about: 'lastSack', severity: 'leak', why: 'lastSack is a demo field we will drop.' }], /* GF-24: names the field */ }, entry('deposit', 'lastSack', ['param:sacks']));
  const left = r.findings.filter(f => f.severity !== 'note' && !f.accepted);
  ok(r.code === 1 && left.length === 1 && left[0].code === 'GF-S04' && left[0].variant === 'code' && r.json?.shield_unchecked === true, 'GF-66 GF-S01 accepted, no --contract -> only the GF-S04 for the missing code is open, exit 1', left);
  // bare.compact writes its argument to three fields; the design lists two of them as other things, and accepts the third
  const bare = join(SKILL, 'held-out', 'shield-contracts', 'bare.compact');
  const d = base({ ledger_fields: { riceTotal: 'other: a demo field', target: 'other: a demo field' } });
  const args = ['--shield', file(JSON.parse(readFileSync(bare.replace(/compact$/, 'json'), 'utf8')), 'shield.json'), '--contract', bare];
  ok(check(d, args).code === 1 && check(d, args).has('GF-S01'), 'GF-12 with the code: GF-S01 open -> exit 1', brief(check(d, args)));
  const a = check({ ...d, accept: [...L17, { rule: 'GF-S01', about: 'last', severity: 'leak', why: 'last is a demo field we will drop.' }] }, args);
  ok(a.code === 0 && a.json?.shield_unchecked === false && a.find('GF-S01').every(f => f.accepted), 'GF-12 GF-S01 accepted with a reason -> exit 0', brief(a));
}

// ---- GF-12 S02: a total written from a call's own argument while public only at round end or once
{
  const r = withShield(design, entry('deposit', 'riceTotal', ['param:sacks']));
  ok(r.has('GF-S02'), 'GF-12 total (round_end) written from a circuit argument -> GF-S02', brief(r));
  ok(!r.has('GF-S01'), 'GF-12 that listed field is not also GF-S01', brief(r));
}
{
  const d = base({ public: [{ fact: 'total', when: 'once' }], ledger_fields: { riceTotal: 'total' } });
  const r = withShield(d, entry('deposit', 'riceTotal', ['param:sacks']));
  ok(r.has('GF-S02'), 'GF-12 total (once) written from a circuit argument -> GF-S02', brief(r));
}
{
  const d = base({ rounds: undefined, public: [{ fact: 'total', when: 'every_change' }], ledger_fields: { riceTotal: 'total' } });
  delete d.rounds;
  const r = withShield(d, entry('deposit', 'riceTotal', ['param:sacks']));
  ok(!r.has('GF-S02'), 'GF-12 total (every_change) written from an argument -> no GF-S02 (the settings already say so)', brief(r));
}
{
  // midnight-shield's own form for a ledger method call: "<field>.<method>()"
  const r = withShield(design, entry('deposit', 'riceTotal.increment()', ['param:sacks']));
  ok(r.has('GF-S02'), 'GF-12 riceTotal.increment() from a circuit argument (round_end total) -> GF-S02', brief(r));
  ok(!r.has('GF-S01'), 'GF-12 riceTotal.increment(): riceTotal is listed, so not GF-S01', brief(r));
}
{
  const r = run(file({ tool: 'something-else', disclosures: [] }, 'not-shield.json'), []);
  const r2 = run(file(design), ['--shield', file({ tool: 'something-else', disclosures: [] }, 'not-shield.json')]);
  ok(r2.code === 2 && /--shield/.test(r2.stderr), 'GF-12 a --shield file not from midnight-shield -> exit 2 naming --shield', { code: r2.code, stderr: r2.stderr });
  ok(r.code === 2, '(GF-10) a JSON file that is neither settings nor a card -> exit 2', { code: r.code, stderr: r.stderr });
}

// ---- GF-13: SPEC cards
function card({ fields, circuits, accepted = ['- Nothing yet.'] }) {
  return [
    '# SPEC — Held-out Rice Store', '', '## Purpose', '', 'Farmers store rice with a co-op.', '',
    '## Public ledger fields', '', '| Field | Type | Written by | Why public |', '|---|---|---|---|',
    ...fields.map(([n, t, w]) => `| \`${n}\` | \`${t}\` | ${w} | needed |`), '',
    '## Circuits', '', '| Circuit | Caller | Args | Effect | Asserts |', '|---|---|---|---|---|',
    ...circuits.map(([n, a, e]) => `| \`${n}\` | anyone | ${a} | ${e} | — |`), '',
    '## Accepted leaks', '', ...accepted, '',
  ].join('\n');
}
const runCard = c => { const r = run(file(c, 'SPEC.md'), ['--format', 'json']); const f = r.json?.findings ?? [];
  return { ...r, findings: f, open: f.filter(x => x.severity !== 'note' && !x.accepted) }; };
const mentions = (r, name) => r.findings.filter(f => f.severity !== 'note' &&
  ((f.fields ?? []).includes(name) || new RegExp(`\\b${name}\\b`).test(`${f.what} ${f.why}`)));

{
  const r = runCard(card({ fields: [['tally', 'Counter', '`store` (increment)']], circuits: [['store', '`sacks: Uint<16>`', 'adds to `tally`']] }));
  ok(mentions(r, 'tally').length > 0 && r.code === 1, 'GF-13 Counter written from a Uint argument -> reported, exit 1', { code: r.code, f: r.findings });
}
{
  const r = runCard(card({ fields: [['ballots', 'Counter', '`vote` (increment by 1)']], circuits: [['vote', '`choice: Bytes<32>`', 'adds 1 to `ballots`']] }));
  ok(r.open.length === 0 && r.code === 0, 'GF-13 Counter written by a circuit with no number argument -> nothing reported', { code: r.code, f: r.findings });
}
{
  const r = runCard(card({ fields: [['held', 'Map<Bytes<32>, Uint<64>>', '`lodge`']], circuits: [['lodge', '`who: Bytes<32>`, `qty: Uint<64>`', 'records qty']] }));
  ok(mentions(r, 'held').length > 0, 'GF-13 Map with number values written from a Uint argument -> reported', r.findings);
}
{
  const r = runCard(card({ fields: [['grainStock', 'Uint<64>', '`deliver`']], circuits: [['deliver', '`q: Field`', 'adds q']] }));
  ok(mentions(r, 'grainStock').length > 0, 'GF-13 running-total field (…Stock) written from a Field argument -> reported', r.findings);
}
{
  const r = runCard(card({ fields: [['owner', 'Bytes<32>', 'constructor']], circuits: [['setLabel', '`label: Uint<8>`', 'sets nothing on the ledger']] }));
  ok(r.open.length === 0, 'GF-13 only an owner hash field -> nothing reported', r.findings);
}
{
  const r = runCard(card({ fields: [['vault', 'Map<Bytes<32>, QualifiedShieldedCoinInfo>', '`stash` (insert)']], circuits: [['stash', '`coin: ShieldedCoinInfo`', 'stores the coin']] }));
  ok(mentions(r, 'vault').length > 0, 'GF-13 coin-holding field written by a circuit taking a coin -> reported', r.findings);
}
const addRm = [['addSacks', '`k: Bytes<32>`', 'stores'], ['remove_sacks', '`k: Bytes<32>`', 'removes']];
{
  const r = runCard(card({ fields: [['owner', 'Bytes<32>', 'constructor']], circuits: addRm }));
  ok(r.findings.some(f => f.code === 'GF-L06'), 'GF-13 separate addSacks and remove_sacks circuits -> GF-L06', r.findings);
}
{
  const r = runCard(card({ fields: [['owner', 'Bytes<32>', 'constructor']], circuits: [['addSacks', '`k: Bytes<32>`', 'stores'], ['transferOwnership', '`k: Bytes<32>`', 'moves owner']] }));
  ok(!r.findings.some(f => f.code === 'GF-L06'), 'GF-13 addSacks with transferOwnership -> no GF-L06', r.findings);
}

// acceptance by backticked or word-start names
const tallyCard = accepted => card({ fields: [['tally', 'Counter', '`store`']], circuits: [['store', '`sacks: Uint<16>`', 'adds']], accepted });
{
  const r = runCard(tallyCard(['- Every deposit amount on `tally` is public.']));
  ok(r.code === 0 && r.open.length === 0, 'GF-13 field named in backticks in Accepted leaks -> accepted, exit 0', { code: r.code, f: r.findings });
}
{
  // (first draft used "tallies", which does not start with "tally"; my mistake, not the tool's)
  const r = runCard(tallyCard(['- The tally shows every deposit.']));
  ok(r.code === 0, 'GF-13 field named as a plain word without backticks ("tally") -> accepted', { code: r.code, f: r.findings });
}
{
  const c = card({ fields: [['bag', 'Counter', '`store`']], circuits: [['store', '`sacks: Uint<16>`', 'adds']], accepted: ['- The bags show every deposit.'] });
  const r = runCard(c);
  ok(r.code === 0, 'GF-13 3-letter field named as the start of a word ("bags" names bag) -> accepted', { code: r.code, f: r.findings });
}
{
  const r = runCard(tallyCard(['- The contally shows every deposit.']));
  ok(r.code === 1, 'GF-13 name only in the middle of a word ("contally") -> not accepted', { code: r.code, f: r.findings });
}
{
  const r = runCard(tallyCard(['- Nothing about the counter.']));
  ok(r.code === 1, 'GF-13 field not named in Accepted leaks -> not accepted, exit 1', { code: r.code });
}
const ctCard = accepted => card({ fields: [['ct', 'Counter', '`store`']], circuits: [['store', '`sacks: Uint<16>`', 'adds']], accepted });
{
  const r = runCard(ctCard(['- The ct counter shows each deposit.']));
  ok(mentions(r, 'ct').length > 0 && r.code === 1, 'GF-13 2-letter field named without backticks -> not accepted', { code: r.code, f: r.findings });
}
{
  const r = runCard(ctCard(['- The `ct` counter shows each deposit.']));
  ok(r.code === 0, 'GF-13 2-letter field named in backticks -> accepted', { code: r.code, f: r.findings });
}
{
  const c = card({ fields: [['owner', 'Bytes<32>', 'constructor']], circuits: addRm, accepted: ['- Whether a farmer is adding (`addSacks`) is public.'] });
  const r = runCard(c);
  ok(r.code === 1, 'GF-13 GF-L06 with only one of its two circuits named -> not accepted', { code: r.code, f: r.findings });
}
{
  const c = card({ fields: [['owner', 'Bytes<32>', 'constructor']], circuits: addRm, accepted: ['- Whether a farmer calls `addSacks` or `remove_sacks` is public.'] });
  const r = runCard(c);
  ok(r.code === 0, 'GF-13 GF-L06 with both circuits named -> accepted, exit 0', { code: r.code, f: r.findings });
}
{
  const c = card({ fields: [['tally', 'Counter', '`store`']], circuits: [['store', '`sacks: Uint<16>`', 'adds']], accepted: ['- Every deposit on `tally` is public.'] });
  const r = run(file(c, 'SPEC.md'), ['--format', 'spec']);
  ok(r.code === 0 && /### Accepted leaks/.test(r.stdout), '(GF-11) a SPEC card with everything accepted prints an Accepted leaks section', { code: r.code, out: r.stdout });
}
{
  const r = run(file('# SPEC — nothing\n\n## Purpose\n\nNo tables here.\n', 'SPEC.md'), []);
  ok(r.code === 2, 'GF-13 a card without the needed sections -> exit 2', { code: r.code, stderr: r.stderr });
}

finish('shield-card');
