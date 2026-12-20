#!/usr/bin/env node
// selftest.mjs: a planted leak for every rule, clean designs that must pass, and bad input that must be refused.
// No network. Writes small design files in one temporary folder, removed at the end. Exit 0 all pass, 1 any failure.
//   GF_DIR=<folder> node selftest.mjs   runs the same checks against another copy of the checker (the mutant sweep)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = process.env.GF_DIR ? path.resolve(process.env.GF_DIR) : here;
const gf = await import(pathToFileURL(path.join(dir, 'ground-fault.mjs')));
const { Span, determined } = await import(pathToFileURL(path.join(dir, 'span.mjs')));
const CLI = path.join(dir, 'ground-fault.mjs');
const EXAMPLES = path.join(here, '..', 'examples');

let pass = 0, fail = 0;
const t = (name, ok) => { if (ok) pass++; else { fail++; console.log(`FAIL ${name}`); } };

const base = () => ({
  settings: 'disclosure-kit/0', name: 'clean base', unit: 'cans',
  holders: { max: 10 }, rounds: { min_per_round: 3 }, operations: ['add', 'remove'], circuits: 'one',
  amounts: { max: 1000, stored_as: 'commitment' }, ids: 'per_round',
  public: [{ fact: 'total', when: 'round_end' }], sees_amounts: 'organiser', remove_rule: { who: 'organiser' },
});
// Most designs below publish a total, which GF-L17 reports (an extreme total gives every amount away). The checks
// that aren't about GF-L17 accept it, so they test their own rule; runRaw leaves it open for the GF-L17 checks.
const L17 = [{ rule: 'GF-L17', severity: 'leak', variant: 'all', why: 'rare at these amounts; checked in its own tests' }, { rule: 'GF-L17', severity: 'leak', variant: 'member', why: 'rare at these amounts; checked in its own tests' }];
const runRaw = (patch, opts) => { const s = base(); patch && patch(s); return gf.check(s, opts); };
const run = (patch, opts) => { const s = base(); patch && patch(s); s.accept = [...(s.accept || []), ...L17]; return gf.check(s, opts); };
const has = (r, code, sev) => r.findings.some((f) => f.code === code && (!sev || f.severity === sev) && !f.accepted);
const codes = (r) => r.findings.filter((f) => f.severity !== 'note' && !f.accepted).map((f) => f.code);
const setFact = (s, f) => { s.public = s.public.filter((x) => x.fact !== f.fact); s.public.push(f); };
const cli = (args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: {} });
const TMP = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TMPDIR || '/tmp'), 'gf-selftest-'));
process.on('exit', () => fs.rmSync(TMP, { recursive: true, force: true }));
let nTmp = 0;
const tmp = (name, text) => { const f = path.join(TMP, `${++nTmp}-${name}`); fs.writeFileSync(f, text); return f; };

// ── the solver itself ──
{
  const s = new Span(3);
  t('span: a sum of two does not fix either', (s.add([1, 1, 0]), !s.contains([1, 0, 0])));
  t('span: adding the first fixes the second', (s.add([1, 0, 0]), s.contains([0, 1, 0])));
  t('span: the third stays free', !s.contains([0, 0, 1]));
  t('span: rank counts independent rows only', (s.add([2, 2, 0]), s.rank === 2));
  t('determined: prefix sums fix each step', determined(3, [[1, 0, 0], [1, 1, 0], [1, 1, 1]], 2));
  t('determined: a total of three fixes none', !determined(3, [[1, 1, 1]], 0));
  t('span: exact with large coefficients', (() => { const x = new Span(2); x.add([3, 7]); x.add([6, 15]); return x.contains([0, 1]); })());
}

// ── clean design ──
{
  const r = run();
  t('clean base: exit 0', r.exit === 0);
  t('clean base: only notes', codes(r).length === 0);
  t('clean base: timing note present', has(r, 'GF-N01', 'note'));
}

// covers: GF-01@46eb36
{
  const r = run((s) => setFact(s, { fact: 'total', when: 'every_change' }));
  t('GF-01 total every change → L01 leak', has(r, 'GF-L01', 'leak') && r.exit === 1);
  const r2 = run((s) => { s.rounds = null; s.operations = ['add']; delete s.circuits; delete s.remove_rule; setFact(s, { fact: 'total', when: 'every_change' }); });
  t('GF-01 add-only pool, total every change → L01', has(r2, 'GF-L01', 'leak'));
  t('GF-01 round-end total with 3 actors → no L01', !has(run(), 'GF-L01'));
  const pool = gf.validate({ ...base(), rounds: null, operations: ['add'], circuits: undefined, remove_rule: undefined, holders: { max: 4 }, public: [{ fact: 'total', when: 'every_change' }] });
  t('GF-01 every change is found, the last one included', gf.solve(pool).length === 4);
  const lone = run((s) => { s.holders.max = 1; s.rounds = null; s.operations = ['add']; delete s.circuits; delete s.remove_rule; setFact(s, { fact: 'total', when: 'every_change' }); });
  t('GF-01 a single change published as a total → L01', has(lone, 'GF-L01', 'leak'));
}

// covers: GF-02@283852
{
  const r1 = run((s) => { s.rounds.min_per_round = 1; });
  t('GF-02 round of one → L02 leak', has(r1, 'GF-L02', 'leak'));
  t('GF-02 round of one → not reported as L01', !has(r1, 'GF-L01'));
  const r2 = run((s) => { s.rounds.min_per_round = 2; });
  t('GF-02 round of two → L11 (member)', has(r2, 'GF-L11', 'leak'));
  t('GF-02 round of two → no outsider L02', !has(r2, 'GF-L02'));
  const r3 = run((s) => { s.rounds.min_per_round = 3; });
  t('GF-02 round of three → neither', !has(r3, 'GF-L02') && !has(r3, 'GF-L11'));
  const r4 = run((s) => { s.holders.max = 1; s.rounds = null; setFact(s, { fact: 'total', when: 'once' }); });
  t('GF-02 a single holder, total once → L02', has(r4, 'GF-L02', 'leak'));
  const r5 = run((s) => { s.rounds.min_per_round = 1; s.operations = ['add']; delete s.circuits; delete s.remove_rule; });
  t('GF-02 add-only round of one → L02', has(r5, 'GF-L02', 'leak'));
}

// covers: GF-03@47dad6
{
  const rev = (n, max) => (s) => { s.holders.max = max; s.rounds = null; setFact(s, { fact: 'total', when: 'once' }); setFact(s, { fact: 'amount', holders: n }); };
  t('GF-03 total + 3 of 4 revealed → L03', has(run(rev(3, 4)), 'GF-L03', 'leak'));
  t('GF-03 total + 2 of 4 revealed → no L03', !has(run(rev(2, 4)), 'GF-L03'));
  t('GF-03 total + 3 of 5 revealed → no L03', !has(run(rev(3, 5)), 'GF-L03'));
  t('GF-03 total + 99 of 100 revealed → L03', has(run(rev(99, 100)), 'GF-L03', 'leak'));
  t('GF-03 total + 98 of 100 revealed → no L03', !has(run(rev(98, 100)), 'GF-L03'));
  const both = gf.validate({ ...base(), holders: { max: 4 }, rounds: { min_per_round: 4 }, operations: ['add'], circuits: undefined, remove_rule: undefined, public: [{ fact: 'total', when: 'round_end' }, { fact: 'amount', holders: 3 }] });
  t('GF-03 the last hidden amount is found in every round', gf.solve(both).filter((r) => r.target.kind === 'change').length === 2);
  t('GF-03 all revealed → nothing solved (it is on purpose)', !has(run(rev('all', 4)), 'GF-L03'));
  t('GF-03 reveals without a total → no L03', !has(run((s) => { s.holders.max = 4; s.public = [{ fact: 'amount', holders: 3 }]; }), 'GF-L03'));
}

// covers: GF-04@a46bb1
{
  for (const st of ['counter', 'public_value', 'shielded_coin', 'unshielded']) t(`GF-04 stored_as ${st} → L07`, has(run((s) => { s.amounts.stored_as = st; }), 'GF-L07', 'leak'));
  for (const st of ['commitment', 'ciphertext']) t(`GF-04 stored_as ${st} → no L07`, !has(run((s) => { s.amounts.stored_as = st; }), 'GF-L07'));
  t('GF-04 unshielded says who paid', run((s) => { s.amounts.stored_as = 'unshielded'; }).findings.some((f) => f.code === 'GF-L07' && /who paid/.test(f.what)));
  t('GF-04 public storage with no public facts still → L07', has(run((s) => { s.amounts.stored_as = 'counter'; s.public = []; }), 'GF-L07'));
  t('GF-04 counter above 65535 → L08 limit', has(run((s) => { s.amounts = { max: 65536, stored_as: 'counter' }; }), 'GF-L08', 'limit'));
  t('GF-04 counter at 65535 → no L08', !has(run((s) => { s.amounts = { max: 65535, stored_as: 'counter' }; }), 'GF-L08'));
  t('GF-04 commitment above 65535 → no L08', !has(run((s) => { s.amounts.max = 1e6; }), 'GF-L08'));
}

// covers: GF-05@a03d56
{
  for (const name of ['at_least_goal', 'at_most_cap']) {
    const g = (o) => (s) => setFact(s, { fact: name, when: 'once', goal_set: 'before', asks: 1, ...o });
    t(`GF-05 ${name} set after → L04 leak`, has(run(g({ goal_set: 'after' })), 'GF-L04', 'leak'));
    t(`GF-05 ${name} asked twice → L04 narrows`, has(run(g({ asks: 2 })), 'GF-L04', 'narrows'));
    t(`GF-05 ${name} every change → L04 narrows`, has(run(g({ when: 'every_change' })), 'GF-L04', 'narrows'));
    t(`GF-05 ${name} every round → L04 narrows`, has(run(g({ when: 'round_end' })), 'GF-L04', 'narrows'));
    t(`GF-05 ${name} once, fixed, one ask → no L04`, !has(run(g({})), 'GF-L04'));
  }
  const rg = (o) => (s) => setFact(s, { fact: 'in_range', when: 'once', bounds_set: 'before', asks: 1, ...o });
  t('GF-05 range bounds after → L05 leak', has(run(rg({ bounds_set: 'after' })), 'GF-L05', 'leak'));
  t('GF-05 range asked 3 times → L05 asks (narrows)', run(rg({ asks: 3 })).findings.some((f) => f.code === 'GF-L05' && f.variant === 'asks' && f.severity === 'narrows'));
  t('GF-05 range fixed, one ask → only the per-holder bound', run(rg({})).findings.filter((f) => f.code === 'GF-L05').every((f) => f.variant === 'bound'));
}

// covers: GF-06@8f86e7
{
  t('GF-06 separate add/remove circuits → L06', has(run((s) => { s.circuits = 'separate'; }), 'GF-L06', 'narrows'));
  t('GF-06 one circuit → no L06', !has(run(), 'GF-L06'));
  t('GF-06 add only, separate → no L06', !has(run((s) => { s.operations = ['add']; s.circuits = 'separate'; delete s.remove_rule; }), 'GF-L06'));
}

// covers: GF-07@e520be
{
  const p = (o) => (s) => setFact(s, { fact: 'everyone_paid', when: 'round_end', per_slot: false, ...o });
  t('GF-07 per-slot paid → L09 leak', has(run(p({ per_slot: true })), 'GF-L09', 'leak'));
  t('GF-07 named holders, group paid → L09 leak', has(run((s) => { p({})(s); s.ids = 'named'; }), 'GF-L09', 'leak'));
  t('GF-07 group paid every change → L09 narrows', has(run(p({ when: 'every_change' })), 'GF-L09', 'narrows'));
  t('GF-07 group paid at round end, pseudonyms → no L09', !has(run(p({})), 'GF-L09'));
  t('GF-07 named holders → L10 leak', has(run((s) => { s.ids = 'named'; }), 'GF-L10', 'leak'));
  t('GF-07 named holders with an accept for the linked kind → still open', run((s) => { s.ids = 'named'; s.accept = [{ rule: 'GF-L10', severity: 'narrows', variant: 'linked', why: 'one key per member' }]; }).exit === 1);
  t('GF-07 per-contract pseudonyms → L10 narrows', has(run((s) => { s.ids = 'per_contract'; }), 'GF-L10', 'narrows'));
  t('GF-07 per-contract + holder removes own → says it ties removes to adds',
    run((s) => { s.ids = 'per_contract'; s.remove_rule.who = 'holder_own'; }).findings.some((f) => f.code === 'GF-L10' && /ties each remove/.test(f.why)));
  for (const id of ['per_round', 'per_action']) t(`GF-07 ids ${id} → no L10`, !has(run((s) => { s.ids = id; }), 'GF-L10'));
}

// covers: GF-08@d76a3d
{
  t('GF-08 nobody + total → D01', has(run((s) => { s.sees_amounts = 'nobody'; }), 'GF-D01', 'design'));
  t('GF-08 nobody + goal only → D01', has(run((s) => { s.sees_amounts = 'nobody'; s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1 }]; }), 'GF-D01'));
  t('GF-08 nobody + ciphertext + total → D01', has(run((s) => { s.sees_amounts = 'nobody'; s.amounts.stored_as = 'ciphertext'; }), 'GF-D01'));
  t('GF-08 nobody + only per-holder range → no D01', !has(run((s) => { s.sees_amounts = 'nobody'; s.public = [{ fact: 'in_range', when: 'once', bounds_set: 'before', asks: 1 }]; }), 'GF-D01'));
  t('GF-08 organiser + total → no D01', !has(run(), 'GF-D01'));
}

// covers: GF-09@7c34ab
{
  const s = gf.validate(base()), m = gf.buildModel(s);
  const fake = [{ target: { round: 0, holder: m.insider, kind: 'change', op: 'add' }, need: ['amounts'], audience: 'outsider' }];
  const out = gf.linearFindings(s, m, fake);
  t('GF-09 a solved amount with no named rule → L00 leak', out.some((f) => f.code === 'GF-L00' && f.severity === 'leak'));
  t('GF-09 nothing solved → no linear finding', gf.linearFindings(s, m, []).length === 0);
}

// covers: GF-10@3e9ebd
{
  t('GF-10 clean example exits 0', cli([path.join(EXAMPLES, 'savings-circle.json')]).status === 0);
  t('GF-10 leaky example exits 1', cli([path.join(EXAMPLES, 'warehouse-counts.json')]).status === 1);
  t('GF-10 fixed example exits 0', cli([path.join(EXAMPLES, 'warehouse-counts-fixed.json')]).status === 0);
  const typo = { ...base(), min_per_rnd: 3 };
  const r = cli([tmp('typo.json', JSON.stringify(typo))]);
  t('GF-10 unknown key → exit 2 naming it', r.status === 2 && /min_per_rnd/.test(r.stderr) && r.stdout === '');
  const nested = base(); nested.rounds.minimum = 3;
  t('GF-10 unknown nested key → exit 2', cli([tmp('n.json', JSON.stringify(nested))]).status === 2);
  t('GF-10 bad value → exit 2', (() => { const x = base(); x.amounts.stored_as = 'plain'; const q = cli([tmp('v.json', JSON.stringify(x))]); return q.status === 2 && /stored_as/.test(q.stderr); })());
  t('GF-10 not JSON → exit 2', cli([tmp('bad.json', '{ nope')]).status === 2);
  t('GF-10 missing file → exit 2', cli([path.join(EXAMPLES, 'no-such.json')]).status === 2);
  t('GF-10 no arguments → exit 2', cli([]).status === 2);
  t('GF-10 unknown option → exit 2', cli(['--frobnicate', path.join(EXAMPLES, 'savings-circle.json')]).status === 2);
  t('GF-10 wrong format tag → exit 2', (() => { const x = base(); x.settings = 'disclosure-kit/9'; return cli([tmp('f.json', JSON.stringify(x))]).status === 2; })());
  t('GF-10 round_end without rounds → exit 2', (() => { const x = base(); x.rounds = null; return cli([tmp('r.json', JSON.stringify(x))]).status === 2; })());
  t('GF-10 remove without remove_rule → exit 2', (() => { const x = base(); delete x.remove_rule; return cli([tmp('rr.json', JSON.stringify(x))]).status === 2; })());
  t('GF-10 fact listed twice → exit 2', (() => { const x = base(); x.public.push({ fact: 'total', when: 'once' }); return cli([tmp('d.json', JSON.stringify(x))]).status === 2; })());
  t('GF-10 accept without a reason → exit 2', (() => { const x = base(); x.accept = [{ rule: 'GF-L06', severity: 'narrows', why: '' }]; return cli([tmp('a.json', JSON.stringify(x))]).status === 2; })());
  t('GF-10 accept of an unknown rule → exit 2', (() => { const x = base(); x.accept = [{ rule: 'GF-L99', why: 'because' }]; return cli([tmp('a2.json', JSON.stringify(x))]).status === 2; })());
  const acc = run((s) => { s.circuits = 'separate'; s.accept = [{ rule: 'GF-L06', severity: 'narrows', why: 'members want to see in and out' }]; });
  t('GF-10 accepting a rule with several kinds needs the kind → exit 2', (() => { const x = base(); x.ids = 'named'; x.accept = [{ rule: 'GF-L10', severity: 'narrows', why: 'roster is public' }]; return cli([tmp('v1.json', JSON.stringify(x))]).status === 2; })());
  t('GF-10 accepting a note → exit 2', (() => { const x = base(); x.accept = [{ rule: 'GF-N01', severity: 'narrows', why: 'fine' }]; return cli([tmp('v2.json', JSON.stringify(x))]).status === 2; })());
  t('GF-10 a design file with a byte-order mark is read', cli([tmp('bom.json', '\uFEFF' + JSON.stringify({ ...base(), accept: L17 }))]).status === 0);
  t('GF-10 control characters in the name are not printed', !/\u001b/.test(cli([tmp('esc.json', JSON.stringify({ ...base(), name: 'x\u001b[2Jy' }))]).stdout));
  t('GF-10 accepted finding → exit 0', acc.exit === 0);
  t('GF-10 accepted finding keeps its reason', acc.findings.some((f) => f.code === 'GF-L06' && f.accepted === 'members want to see in and out'));
  const two = run((s) => { s.circuits = 'separate'; s.ids = 'named'; s.accept = [{ rule: 'GF-L06', severity: 'narrows', why: 'members want it' }]; });
  t('GF-10 accepting one rule leaves the other failing', two.exit === 1 && two.failing === 1);
  const stale = run((s) => { s.accept = [{ rule: 'GF-L06', severity: 'narrows', why: 'members want it' }]; });
  t('GF-10 stale accept → note, exit 0', stale.exit === 0 && stale.findings.some((f) => f.code === 'GF-N04'));
  t('GF-10 notes alone never fail', run().exit === 0);
}

// covers: GF-11@c5bcc8
{
  const leaky = path.join(EXAMPLES, 'warehouse-counts.json');
  const r = cli([leaky, '--format', 'spec']);
  t('GF-11 spec output has the heading', /^### Accepted leaks/m.test(r.stdout));
  t('GF-11 spec output omits open findings', !/GF-L01|GF-L06/.test(r.stdout));
  t('GF-11 spec output says on stderr that some were left out', /not accepted/.test(r.stderr) && r.status === 1);
  const ok = cli([path.join(EXAMPLES, 'warehouse-counts-fixed.json'), '--format', 'spec']);
  t('GF-11 spec output lists the accepted finding with its reason', /GF-L04/.test(ok.stdout) && /shift lead/.test(ok.stdout) && ok.status === 0);
  t('GF-11 spec output lists notes', /GF-N01/.test(ok.stdout));
  t('GF-11 every listed line is a bullet', ok.stdout.split('\n').filter((l) => /\(GF-/.test(l)).every((l) => l.startsWith('- ')));
  const j = JSON.parse(cli([leaky, '--format', 'json']).stdout);
  t('GF-11 json output carries the findings', j.tool === 'ground-fault' && Array.isArray(j.findings) && j.failing === 4);
}

// covers: GF-12@2f3265
{
  const map = (d) => ({ tool: 'midnight-shield', version: '0.6.1', disclosures: d });
  const w = (target, sources, protection = 'raw', circuit = 'deposit') => ({ circuit, via: 'ledger write', target, sources, protection, loc: { line: 12 }, file: 'c.compact' });
  const withFields = (f) => (s) => { s.ledger_fields = f; };
  t('GF-12 unlisted raw field → S01', has(run(withFields({}), { shield: map([w('secretSum', ['param:amount'])]) }), 'GF-S01', 'leak'));
  t('GF-12 a hash of public data → no S01', !has(run(withFields({}), { shield: map([w('tag', ['ledger:round'], 'hash')]) }), 'GF-S01'));
  t('GF-12 field mapped to a fact not public → S01', has(run(withFields({ cnt: 'count' }), { shield: map([w('cnt', ['param:n'])]) }), 'GF-S01'));
  t('GF-12 round-end total written from an argument → S02', has(run(withFields({ roundTotal: 'total' }), { shield: map([w('roundTotal', ['param:amount'])]) }), 'GF-S02', 'leak'));
  t('GF-12 round-end total written from ledger values → no S02', !has(run(withFields({ roundTotal: 'total' }), { shield: map([w('roundTotal', ['ledger:pending'], 'public', 'closeRound')]) }), 'GF-S02'));
  t('GF-12 every-change total written from an argument → no S02', !has(run((s) => { s.ledger_fields = { t: 'total' }; setFact(s, { fact: 'total', when: 'every_change' }); }, { shield: map([w('t', ['param:amount'])]) }), 'GF-S02'));
  t('GF-12 "other:" field is listed → no S01', !has(run(withFields({ owner: 'other: a hash of the organiser key' }), { shield: map([w('owner', ['witness:sk'])]) }), 'GF-S01'));
  for (const k of ['constructor', 'toString', '__proto__', 'hasOwnProperty']) t(`GF-12 a field named ${k} is still checked`, has(run(withFields({}), { shield: map([w(k, ['param:amount'])]) }), 'GF-S01'));
  t('GF-12 a Counter write named "field.increment()" is the field', has(run(withFields({ riceTotal: 'total' }), { shield: map([w('riceTotal.increment()', ['param:sacks'])]) }), 'GF-S02', 'leak'));
  t('GF-12 a listed field written through a method is not "unlisted"', !has(run(withFields({ riceTotal: 'total' }), { shield: map([w('riceTotal.increment()', ['param:sacks'])]) }), 'GF-S01'));
  t('GF-12 an unknown protection value counts as in the clear', has(run(withFields({}), { shield: map([w('x', ['param:amount'], 'disclosed')]) }), 'GF-S01'));
  t('GF-12 not a midnight-shield file → exit 2', cli([path.join(EXAMPLES, 'savings-circle.json'), '--shield', tmp('s.json', '{"tool":"other","disclosures":[]}')]).status === 2);
  t('GF-12 a clean shield map passes', cli([path.join(EXAMPLES, 'savings-circle.json'), '--shield', tmp('s2.json', JSON.stringify(map([])))]).status === 0);
}

// covers: GF-13@823a7d
{
  const card = (fields, circuits, accepted = '- Timing is public.') => `# SPEC — Test\n\n## Public ledger fields\n\n| Field | Type | Written by | Why public |\n|---|---|---|---|\n${fields}\n\n## Circuits\n\n| Circuit | Caller | Args | Effect | Asserts |\n|---|---|---|---|---|\n${circuits}\n\n## Accepted leaks\n\n${accepted}\n`;
  const C = (text) => gf.check(text);
  const deposit = '| `deposit` | anyone | `amount: Uint<64>` | adds to the stock | — |';
  t('GF-13 Counter written from a number → L07', has(C(card('| `stock` | `Counter` | `deposit` | shown |', deposit)), 'GF-L07', 'leak'));
  t('GF-13 Counter written with no number → no L07', !has(C(card('| `calls` | `Counter` | `ping` | shown |', '| `ping` | anyone | — | increments `calls` | — |')), 'GF-L07'));
  t('GF-13 Map of numbers written from a number → L07', has(C(card('| `balances` | `Map<Bytes<32>, Uint<64>>` | `deposit` | shown |', deposit)), 'GF-L07'));
  t('GF-13 Map of Opaque (contains "Uint" in a string) → no L07', !has(C(card('| `blobs` | `Map<Bytes<32>, Opaque<"Uint8Array">>` | `deposit` | shown |', deposit)), 'GF-L07'));
  t('GF-13 running total written from a number → L01', has(C(card('| `totalRaised` | `Uint<64>` | `deposit` | shown |', deposit)), 'GF-L01'));
  t('GF-13 coin-holding field written from a coin → L07', has(C(card('| `pot` | `Map<Bytes<32>, QualifiedShieldedCoinInfo>` | `tip` | spend later |', '| `tip` | anyone | `coin: ShieldedCoinInfo` | stores it | — |')), 'GF-L07'));
  const both = '| `deposit` | anyone | `amount: Uint<64>` | adds | — |\n| `withdraw` | owner | `amount: Uint<64>` | removes | — |';
  t('GF-13 add and remove circuits → L06', has(C(card('| `owner` | `Bytes<32>` | constructor | auth |', both)), 'GF-L06', 'narrows'));
  t('GF-13 add circuits only → no L06', !has(C(card('| `owner` | `Bytes<32>` | constructor | auth |', '| `deposit` | anyone | `amount: Uint<64>` | adds | — |\n| `topUp` | anyone | `amount: Uint<64>` | adds | — |')), 'GF-L06'));
  t('GF-13 "transferOwnership" is not a remove', !has(C(card('| `owner` | `Bytes<32>` | constructor | auth |', deposit + '\n| `transferOwnership` | owner | `pk: Bytes<32>` | sets owner | — |')), 'GF-L06'));
  t('GF-13 "payout" is a remove, not an add', has(C(card('| `owner` | `Bytes<32>` | constructor | auth |', deposit + '\n| `payout` | owner | — | pays | — |')), 'GF-L06'));
  t('GF-13 "withdraw_all" is a remove', has(C(card('| `owner` | `Bytes<32>` | constructor | auth |', deposit + '\n| `withdraw_all` | owner | — | empties | — |')), 'GF-L06'));
  t('GF-13 Accepted leaks naming both circuits → accepted', C(card('| `owner` | `Bytes<32>` | constructor | auth |', both, '- When `deposit` and `withdraw` calls happen is public.')).exit === 0);
  t('GF-13 naming only one of them → still open', C(card('| `owner` | `Bytes<32>` | constructor | auth |', both, '- Deposits are public.')).exit === 1);
  t('GF-13 "potential" does not name `pot`', has(C(card('| `pot` | `Counter` | `deposit` | shown |', deposit, '- No potential leaks beyond timing.')), 'GF-L07'));
  t('GF-13 "summary" does not name `sum`', has(C(card('| `sum` | `Counter` | `deposit` | shown |', deposit, '- See the summary.')), 'GF-L07'));
  t('GF-13 "withdrawals" names `withdraw`, "deposits" names `deposit`', C(card('| `owner` | `Bytes<32>` | constructor | auth |', both, '- The timing of deposits and withdrawals is public.')).exit === 0);
  t('GF-13 a Counter moved by a circuit with no number → a note, not silence', C(card('| `pot` | `Counter` | `tip` | shown |', '| `tip` | anyone | `d: Deposit` | adds | — |')).findings.some((f) => f.code === 'GF-N06'));
  t('GF-13 "pot-luck" does not name `pot`', has(C(card('| `pot` | `Counter` | `deposit` | shown |', deposit, '- A pot-luck of leaks.')), 'GF-L07'));
  t('GF-13 a plain number field written from a number → a note', C(card('| `highestBid` | `Uint<64>` | `bid` | shown |', '| `bid` | anyone | `amount: Uint<64>` | sets it | — |')).findings.some((f) => f.code === 'GF-N07'));
  t('GF-13 "Written by" without backticks still counts', has(C(card('| `stock` | `Counter` | deposit, withdraw | shown |', deposit)), 'GF-L07'));
  t('GF-13 a 2-letter name in prose does not accept', has(C(card('| `no` | `Counter` | `deposit` | shown |', deposit, '- There is no secret here.')), 'GF-L07'));
  t('GF-13 a 2-letter name in backticks accepts', !has(C(card('| `no` | `Counter` | `deposit` | shown |', deposit, '- `no` shows each amount.')), 'GF-L07'));
  t('GF-13 card without the sections → exit 2', cli([tmp('x.md', '# Not a card\n\nhello\n')]).status === 2);
  t('GF-13 --shield with a card → exit 2', cli([tmp('c.md', card('| `owner` | `Bytes<32>` | constructor | auth |', deposit)), '--shield', tmp('m.json', '{"tool":"midnight-shield","disclosures":[]}')]).status === 2);
}

// covers: GF-15@379460
{
  t('GF-15 unshielded payments → payer leak (L10 payer)', run((s) => { s.amounts.stored_as = 'unshielded'; }).findings.some((f) => f.code === 'GF-L10' && f.variant === 'payer' && f.severity === 'leak'));
  t('GF-15 payer leak even when every amount is public on purpose', run((s) => { s.amounts.stored_as = 'unshielded'; s.public = [{ fact: 'amount', holders: 'all' }]; }).findings.some((f) => f.code === 'GF-L10' && f.variant === 'payer'));
  t('GF-15 shielded coins → no payer leak', !run((s) => { s.amounts.stored_as = 'shielded_coin'; }).findings.some((f) => f.variant === 'payer'));
}

// covers: GF-16@ac5bee
{
  const wh = JSON.parse(fs.readFileSync(path.join(EXAMPLES, 'warehouse-counts-fixed.json'), 'utf8'));
  const cap = wh.public.find((f) => f.fact === 'at_most_cap');
  Object.assign(cap, { goal_set: 'after', asks: 20 });
  const r = gf.check(wh);
  t('GF-16 accepting the round bound does not accept "cap set after"', r.exit === 1 && has(r, 'GF-L04', 'leak'));
  const wh2 = JSON.parse(fs.readFileSync(path.join(EXAMPLES, 'warehouse-counts-fixed.json'), 'utf8'));
  wh2.public.find((f) => f.fact === 'at_most_cap').when = 'every_change';
  t('GF-16 accepting the round bound does not accept the every-change bound', gf.check(wh2).exit === 1);
  t('GF-16 an accept names the kind it covers', gf.check(JSON.parse(fs.readFileSync(path.join(EXAMPLES, 'warehouse-counts-fixed.json'), 'utf8'))).exit === 0);
}

// covers: GF-17@1569ce
{
  const d = (max, k, rev, ops = ['add']) => (s) => { s.holders.max = max; s.rounds.min_per_round = k; s.operations = ops; if (ops.length === 1) { delete s.circuits; delete s.remove_rule; } setFact(s, { fact: 'amount', holders: rev }); };
  t('GF-17 a round of 3 with 2 revealed → L03', has(run(d(5, 3, 2)), 'GF-L03', 'leak'));
  t('GF-17 a round of 3 with 1 revealed → L11 (member)', has(run(d(6, 3, 1, ['add', 'remove'])), 'GF-L11', 'leak'));
  t('GF-17 a round of 6 with 5 revealed among 20 → L03', has(run(d(20, 6, 5)), 'GF-L03', 'leak'));
  t('GF-17 a round of 6 with 3 revealed among 20 → clean', run(d(20, 6, 3)).exit === 0);
  t('GF-17 a round of 4 with 1 revealed → clean', run(d(10, 4, 1)).exit === 0);
}

// covers: GF-18@f7f22b
{
  t('GF-18 holders take back their own adds, total public → L12', has(run((s) => { s.remove_rule.who = 'holder_own'; }), 'GF-L12', 'leak'));
  t('GF-18 removes never a whole deposit → no L12', !has(run((s) => { s.remove_rule = { who: 'holder_own', whole: false }; }), 'GF-L12'));
  t('GF-18 organiser removes → no L12', !has(run(), 'GF-L12'));
  t('GF-18 no total, goal or cap → no L12', !has(run((s) => { s.remove_rule.who = 'holder_own'; s.public = []; }), 'GF-L12'));
}

// covers: GF-19@1739be
{
  const g = (v, k, max, extra = {}) => (s) => { s.rounds.min_per_round = k; s.amounts.max = max; s.operations = ['add']; delete s.circuits; delete s.remove_rule; s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, value: v, ...extra }]; };
  t('GF-19 goal 3000, 3 actors of at most 1000 → floor of 1000 (L13 floor)', run(g(3000, 3, 1000)).findings.some((f) => f.code === 'GF-L13' && f.variant === 'floor' && /1000/.test(f.what)));
  t('GF-19 never a floor above amounts.max', run(g(2500, 1, 1000)).findings.filter((f) => f.variant === 'floor').every((f) => /at least 500 /.test(f.what)));
  t('GF-19 goal 2000 with 1-actor rounds and max 1000 → each brought exactly 1000 (LEAK)', run(g(2000, 1, 1000)).findings.some((f) => f.variant === 'floor' && f.severity === 'leak' && /exactly 1000 /.test(f.what)));
  t('GF-19 goal 2000, 3 actors of at most 1000 → no floor', !run(g(2000, 3, 1000)).findings.some((f) => f.variant === 'floor'));
  t('GF-19 goal 500 under a 1000 limit → ceiling (L13 ceiling)', run(g(500, 3, 1000)).findings.some((f) => f.code === 'GF-L13' && f.variant === 'ceiling'));
  t('GF-19 goal 1000 at the 1000 limit → no ceiling', !run(g(1000, 3, 1000)).findings.some((f) => f.variant === 'ceiling'));
  t('GF-19 no value → a note asking for it', run((s) => { s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1 }]; }).findings.some((f) => f.code === 'GF-N05'));
  t('GF-19 cap value under the limit → ceiling', run((s) => { s.operations = ['add']; delete s.circuits; delete s.remove_rule; s.public = [{ fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 1, value: 10 }]; }).findings.some((f) => f.code === 'GF-L13' && f.variant === 'ceiling'));
}

// covers: GF-20@67fcdb
{
  const rg = (when) => (s) => setFact(s, { fact: 'in_range', when, bounds_set: 'before', asks: 1 });
  t('GF-20 range published every change → L05 change', run(rg('every_change')).findings.some((f) => f.code === 'GF-L05' && f.variant === 'change'));
  t('GF-20 range published every round → L05 round', run(rg('round_end')).findings.some((f) => f.code === 'GF-L05' && f.variant === 'round'));
  t('GF-20 range published once → no timing kind', !run(rg('once')).findings.some((f) => f.code === 'GF-L05' && ['change', 'round'].includes(f.variant)));
}

// covers: GF-21@be78ad
{
  const pool = (pub, extra = {}) => (s) => { s.rounds = null; s.operations = ['add']; delete s.circuits; delete s.remove_rule; s.public = pub; Object.assign(s, extra); };
  t('GF-21 a pool with no rounds and a total once → L14', has(run(pool([{ fact: 'total', when: 'once' }])), 'GF-L14', 'leak'));
  t('GF-21 a pool with no rounds and a goal → L14', has(run(pool([{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1 }])), 'GF-L14'));
  t('GF-21 one round with a minimum → no L14', !has(run((s) => { s.public = [{ fact: 'total', when: 'once' }]; }), 'GF-L14'));
  t('GF-21 no rounds, nothing about the total public → no L14', !has(run(pool([{ fact: 'count', when: 'once' }])), 'GF-L14'));
  t('GF-21 every-change total is reported as L01, not L14', !has(run(pool([{ fact: 'total', when: 'every_change' }])), 'GF-L14'));
}

// covers: GF-22@82a370
{
  const once = (max, k, rev) => (s) => { s.holders.max = max; s.rounds.min_per_round = k; s.operations = ['add']; delete s.circuits; delete s.remove_rule; s.public = [{ fact: 'total', when: 'once' }, ...(rev ? [{ fact: 'amount', holders: rev }] : [])]; };
  t('GF-22 total once, 9 of 10 revealed, rounds of 3 → L03', has(run(once(10, 3, 9)), 'GF-L03', 'leak'));
  t('GF-22 total once, one holder, rounds of 1 → L02', has(run(once(1, 1)), 'GF-L02', 'leak'));
  t('GF-22 total once, two holders, rounds of 2 → L11', has(run(once(2, 2)), 'GF-L11', 'leak'));
  t('GF-22 total once, 10 holders, rounds of 1 → L02 (may close after one)', has(run(once(10, 1)), 'GF-L02', 'leak'));
  t('GF-22 total once, 10 holders, rounds of 2 → L11', has(run(once(10, 2)), 'GF-L11', 'leak'));
  t('GF-22 total once, 10 holders, rounds of 3 → clean', run(once(10, 3)).exit === 0);
  t('GF-22 a lifetime total is a target', gf.solve(gf.validate({ ...base(), holders: { max: 2 }, rounds: { min_per_round: 2 }, operations: ['add'], circuits: undefined, remove_rule: undefined, public: [{ fact: 'total', when: 'once' }] })).some((r) => r.target.kind === 'lifetime'));
}

// covers: GF-23@6871ff
{
  const both = (extra) => (s) => { s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, value: 3000 }, { fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 1, value: 3000 }]; s.amounts.max = 10000; Object.assign(s, extra); };
  t('GF-23 goal = cap → L15 leak', has(run(both()), 'GF-L15', 'leak'));
  t('GF-23 goal = cap with 9 of 10 revealed → L03', has(run((s) => { both()(s); s.public.push({ fact: 'amount', holders: 9 }); }), 'GF-L03', 'leak'));
  t('GF-23 goal < cap → no L15', !has(run((s) => { both()(s); s.public[1].value = 4000; }), 'GF-L15'));
}

// covers: GF-24@6dbe32
{
  const twoBounds = (accept) => (s) => { s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'after', asks: 1, value: 100 }, { fact: 'at_most_cap', when: 'once', goal_set: 'after', asks: 1, value: 100000 }]; s.accept = accept; };
  t('GF-24 accepting L04 for the goal leaves the cap open', run(twoBounds([{ rule: 'GF-L04', severity: 'leak', variant: 'after', about: 'at_least_goal', why: 'goal is chosen late on purpose' }])).exit === 1);
  t('GF-24 accepting both by name → exit 0', run(twoBounds([{ rule: 'GF-L04', severity: 'leak', variant: 'after', about: 'at_least_goal', why: 'late goal' }, { rule: 'GF-L04', severity: 'leak', variant: 'after', about: 'at_most_cap', why: 'late cap' }])).exit === 0);
  t('GF-24 L04 accept without "about" → exit 2', (() => { const x = base(); x.accept = [{ rule: 'GF-L04', severity: 'leak', variant: 'after', why: 'late goal' }]; return cli([tmp('ab.json', JSON.stringify(x))]).status === 2; })());
  t('GF-24 "about" on a whole-design rule → exit 2', (() => { const x = base(); x.accept = [{ rule: 'GF-L06', severity: 'narrows', about: 'x', why: 'fine' }]; return cli([tmp('ab2.json', JSON.stringify(x))]).status === 2; })());
  const map = (d) => ({ tool: 'midnight-shield', disclosures: d });
  const w = (target, sources) => ({ circuit: 'deposit', via: 'ledger write', target, sources, protection: 'raw' });
  const r = run((s) => { s.ledger_fields = {}; s.accept = [{ rule: 'GF-S01', severity: 'leak', about: 'ownerTag', why: 'a hash of the organiser key' }]; }, { shield: map([w('ownerTag', ['witness:sk']), w('secretBalance', ['param:amount'])]) });
  t('GF-24 accepting S01 for one field leaves another open', r.exit === 1 && r.findings.some((f) => f.code === 'GF-S01' && f.about === 'secretBalance' && !f.accepted));
}

// covers: GF-25@585fa7
{
  t('GF-25 organiser removes with whole: true → L12', has(run((s) => { s.remove_rule = { who: 'organiser', whole: true }; }), 'GF-L12', 'leak'));
  t('GF-25 anyone removes with whole: true → L12', has(run((s) => { s.remove_rule = { who: 'anyone', whole: true }; }), 'GF-L12'));
  t('GF-25 organiser removes, whole left out → no L12', !has(run(), 'GF-L12'));
  t('GF-25 holder removes, goal only → L12', has(run((s) => { s.remove_rule.who = 'holder_own'; s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1 }]; }), 'GF-L12'));
  t('GF-25 holder removes, public Counter → no L12 (L07 covers it)', !has(run((s) => { s.remove_rule.who = 'holder_own'; s.amounts.stored_as = 'counter'; }), 'GF-L12'));
}

// covers: GF-26@c859fc
{
  const big = (() => { const x = { ...base() }; x.notes = 'x'.repeat(10); return x; })();
  const piped = spawnSync('/bin/bash', ['-c', `"${process.execPath}" "${CLI}" "${tmp('p.json', JSON.stringify(big))}" | true; echo "\${PIPESTATUS[0]}"`], { encoding: 'utf8' });
  t('GF-26 the checker\'s own exit with a closed pipe is 0 or 2, never 1', ['0', '2'].includes(piped.stdout.trim()));
  const bad = cli([path.join(EXAMPLES, 'savings-circle.json'), '--shield', tmp('src.json', JSON.stringify({ tool: 'midnight-shield', disclosures: [{ via: 'ledger write', target: 'x', sources: 'param:a', protection: 'raw' }] }))]);
  t('GF-26 a malformed shield entry is a usage error, not an internal one', bad.status === 2 && !/internal error/.test(bad.stderr));
}

// The guards that keep findings from firing where they shouldn't, and the rule names.
// covers: GF-19@1739be GF-21@be78ad GF-08@d76a3d GF-12@2f3265 GF-11@c5bcc8 GF-01@46eb36
{
  const addOnly = (s) => { s.operations = ['add']; delete s.circuits; delete s.remove_rule; };
  t('guard: an impossible goal (more than all holders can bring) → no floor', !run((s) => { addOnly(s); s.holders.max = 2; s.rounds.min_per_round = 2; s.amounts.max = 1000; s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, value: 3500 }]; }).findings.some((f) => f.variant === 'floor'));
  t('guard: rounds larger than holders.max use holders.max', run((s) => { addOnly(s); s.holders.max = 4; s.rounds.min_per_round = 10; s.amounts.max = 1000; s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, value: 3500 }]; }).findings.some((f) => f.variant === 'floor' && /at least 500 /.test(f.what)));
  t('guard: no ceiling when removes exist', !run((s) => { s.amounts.max = 1000; s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, value: 500 }]; }).findings.some((f) => f.variant === 'ceiling'));
  t('guard: a public Counter pool with no rounds → L07, not L14', (() => { const r = run((s) => { addOnly(s); s.rounds = null; s.amounts.stored_as = 'counter'; s.public = [{ fact: 'total', when: 'once' }]; }); return has(r, 'GF-L07') && !has(r, 'GF-L14'); })());
  t('guard: nobody + public Counter → no D01', !has(run((s) => { s.sees_amounts = 'nobody'; s.amounts.stored_as = 'counter'; }), 'GF-D01'));
  const map = (d) => ({ tool: 'midnight-shield', disclosures: d });
  t('guard: a committed write from an argument → no S02', !has(run((s) => { s.ledger_fields = { t: 'total' }; }, { shield: map([{ circuit: 'deposit', via: 'ledger write', target: 't', sources: ['param:amount'], protection: 'commit' }]) }), 'GF-S02'));
  t('guard: mixed sources with one argument → S02', has(run((s) => { s.ledger_fields = { t: 'total' }; }, { shield: map([{ circuit: 'deposit', via: 'ledger write', target: 't', sources: ['ledger:t', 'param:amount'], protection: 'raw' }]) }), 'GF-S02'));
  t('naming: every-change total with one revealed holder is L01, not L03', (() => { const r = run((s) => { setFact(s, { fact: 'total', when: 'every_change' }); setFact(s, { fact: 'amount', holders: 1 }); }); return has(r, 'GF-L01') && !has(r, 'GF-L03'); })());
  const stale = gf.check({ ...base(), accept: [{ rule: 'GF-L06', severity: 'narrows', why: 'members want it' }] });
  t('spec output never lists a stale accept', !/found nothing/.test(gf.formatSpec(stale)));
  const esc = run((s) => { s.circuits = 'separate'; s.accept = [{ rule: 'GF-L06', severity: 'narrows', why: 'ok \u001b[2J now' }]; });
  t('control characters in an accept reason are not printed', !/\u001b/.test(gf.formatText(esc)) && !/\u001b/.test(gf.formatSpec(esc)));
}

// covers: GF-27@13cc00
{
  const d = (pub, rev, k = 3) => (s) => { s.holders.max = 10; s.rounds.min_per_round = k; s.operations = ['add']; delete s.circuits; delete s.remove_rule; s.amounts.max = 100; s.public = [...pub, { fact: 'amount', holders: rev }]; };
  const goal = (v) => ({ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, value: v });
  t('GF-27 goal 200, rounds of 3, 1 revealed → floor on the hidden actors', run(d([goal(200)], 1)).findings.some((f) => f.code === 'GF-L13' && f.variant === 'floor' && /hidden/.test(f.what)));
  t('GF-27 goal 200, rounds of 3, none revealed → no floor', !run((s) => { d([goal(200)], 0)(s); s.public = [goal(200)]; }).findings.some((f) => f.variant === 'floor'));
  t('GF-27 goal 150 above max, 2 revealed → ceiling on the hidden actor', run(d([goal(150)], 2)).findings.some((f) => f.code === 'GF-L13' && f.variant === 'ceiling'));
  t('GF-27 goal 150 above max, none revealed → no ceiling', !run((s) => { d([goal(150)], 0)(s); s.public = [goal(150)]; }).findings.some((f) => f.variant === 'ceiling'));
  t('GF-27 a cap with revealed amounts → ceiling too', run(d([{ fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 1, value: 150 }], 2)).findings.some((f) => f.code === 'GF-L13' && f.variant === 'ceiling' && f.about === 'at_most_cap'));
  t('GF-27 no rounds, 3 revealed → ceiling (an answer can sit on them and one hidden actor)', run((s) => { d([goal(150)], 3)(s); s.rounds = null; }).findings.some((f) => f.variant === 'ceiling'));
}

// covers: GF-28@1517b7
{
  const pair = (g, c, extra = () => {}) => (s) => { s.amounts.max = 1000; s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, value: g }, { fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 1, value: c }]; extra(s); };
  t('GF-28 goal 100, cap 101 → L16 leak', has(run(pair(100, 101)), 'GF-L16', 'leak'));
  t('GF-28 goal 100, cap 101, rounds of 2 → a member works it out (L11)', has(run(pair(100, 101, (s) => { s.rounds.min_per_round = 2; s.remove_rule.whole = false; })), 'GF-L11', 'leak'));
  t('GF-28 9 of 10 revealed, goal 100 / cap 101 → L03', has(run(pair(100, 101, (s) => { s.public.push({ fact: 'amount', holders: 9 }); })), 'GF-L03'));
  t('GF-28 the model says amounts are known to within the gap', /within 1\b/.test(run(pair(100, 101)).model));
  t('GF-28 goal and cap a full amount apart → no L16', !has(run(pair(100, 1100)), 'GF-L16'));
  t('GF-28 goal 100, cap 1099 → L16 (999 < 1000)', has(run(pair(100, 1099)), 'GF-L16'));
  t('GF-28 cap below the goal → no L16', !has(run(pair(500, 400)), 'GF-L16'));
  t('GF-28 equal values → L15, not L16', (() => { const r = run(pair(300, 300)); return has(r, 'GF-L15') && !has(r, 'GF-L16'); })());
}

// covers: GF-29@ef68c6
{
  const map = (d) => ({ tool: 'midnight-shield', disclosures: d });
  const w = (sources, protection = 'raw') => ({ circuit: 'deposit', via: 'ledger write', target: 'total.increment()', sources, protection });
  t('GF-29 a round-end total written from a witness → S02', has(run((s) => { s.ledger_fields = { total: 'total' }; }, { shield: map([w(['witness:myAmount'])]) }), 'GF-S02', 'leak'));
  t('GF-29 written from a committed witness → no S02', !has(run((s) => { s.ledger_fields = { total: 'total' }; }, { shield: map([w(['witness:myAmount'], 'commit')]) }), 'GF-S02'));
  t('GF-29 written from ledger values only → no S02', !has(run((s) => { s.ledger_fields = { total: 'total' }; }, { shield: map([w(['ledger:pending'])]) }), 'GF-S02'));
}

// covers: GF-30@906642
{
  const ballot = (k, max, ops = ['add']) => (s) => { s.holders.max = 50; s.rounds.min_per_round = k; s.amounts.max = max; s.operations = ops; if (ops.length === 1) { delete s.circuits; delete s.remove_rule; } };
  const L = (r, v, sev) => r.findings.some((f) => f.code === 'GF-L17' && f.variant === v && (!sev || f.severity === sev) && !f.accepted);
  t('GF-30 yes/no ballot, rounds of 3 → extreme total leaks every vote (all, LEAK)', L(runRaw(ballot(3, 1)), 'all', 'leak') && runRaw(ballot(3, 1)).exit === 1);
  t('GF-30 yes/no ballot, rounds of 3 → member version (LEAK)', L(runRaw(ballot(3, 1)), 'member', 'leak'));
  t('GF-30 amounts up to 1000, rounds of 3 → NARROWS, not LEAK', L(runRaw(ballot(3, 1000)), 'all', 'narrows'));
  t('GF-30 rounds of 2 → no member version (L11 covers it)', !L(runRaw(ballot(2, 1)), 'member'));
  t('GF-30 rounds of 1 → no extreme finding (L02 covers it)', !L(runRaw(ballot(1, 1)), 'all'));
  t('GF-30 with removes the odds use nets (max 1, rounds of 5: NARROWS, not LEAK)', L(runRaw(ballot(5, 1, ['add', 'remove'])), 'all', 'narrows'));
  t('GF-30 with removes the extremes are nets', runRaw(ballot(3, 1, ['add', 'remove'])).findings.some((f) => f.code === 'GF-L17' && /net/.test(f.why)));
  t('GF-30 a revealed amount in the round leaves fewer hidden seats', runRaw((s) => { ballot(4, 1)(s); s.public.push({ fact: 'amount', holders: 1 }); }).findings.some((f) => f.code === 'GF-L17' && f.variant === 'all' && /3 hidden/.test(f.why)));
  t('GF-30 a goal = cap pair counts as a total', L(runRaw((s) => { ballot(3, 1)(s); s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, value: 2 }, { fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 1, value: 2 }]; }), 'all'));
  t('GF-30 every-change total → L01, no extreme finding', !L(runRaw((s) => { ballot(3, 1)(s); setFact(s, { fact: 'total', when: 'every_change' }); }), 'all'));
  t('GF-30 no total → no extreme finding', !L(runRaw((s) => { ballot(3, 1)(s); s.public = []; }), 'all'));
  t('GF-30 public storage → L07 instead', !L(runRaw((s) => { ballot(3, 1)(s); s.amounts.stored_as = 'counter'; }), 'all'));
  t('GF-30 accepted by kind', runRaw((s) => { ballot(3, 1000)(s); s.accept = L17; }).exit === 0);
}

// covers: GF-31@b434f4
{
  const pair = (gv, cv) => (s) => { s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, ...(gv === undefined ? {} : { value: gv }) }, { fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 1, ...(cv === undefined ? {} : { value: cv }) }]; };
  t('GF-31 goal and cap, no values → D02, exit 1', has(run(pair()), 'GF-D02', 'design') && run(pair()).exit === 1);
  t('GF-31 goal and cap, one value → D02', has(run(pair(100)), 'GF-D02'));
  t('GF-31 both values → no D02', !has(run(pair(100, 100000)), 'GF-D02'));
  t('GF-31 a goal alone without value → only the note', !has(run((s) => { s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1 }]; }), 'GF-D02'));
}

// covers: GF-32@5e8389
{
  const map = (d) => ({ tool: 'midnight-shield', disclosures: d });
  const w = (target, sources, protection) => ({ circuit: 'deposit', via: 'ledger write', target, sources, protection });
  t('GF-32 a hash of an argument, unlisted → S01', has(run((s) => { s.ledger_fields = {}; }, { shield: map([w('lastAmountHash', ['param:amount'], 'hash')]) }), 'GF-S01'));
  t('GF-32 a hash of a witness, unlisted → S01', has(run((s) => { s.ledger_fields = {}; }, { shield: map([w('h', ['witness:amount'], 'hash')]) }), 'GF-S01'));
  t('GF-32 a hashed round-end total from an argument → S02', has(run((s) => { s.ledger_fields = { total: 'total' }; }, { shield: map([w('total', ['param:amount'], 'hash')]) }), 'GF-S02'));
  t('GF-32 a commitment from an argument → no S01', !has(run((s) => { s.ledger_fields = {}; }, { shield: map([w('c', ['param:amount'], 'commit')]) }), 'GF-S01'));
  t('GF-32 a sources entry that is not a string → usage error', (() => { const r = cli([path.join(EXAMPLES, 'savings-circle.json'), '--shield', tmp('so.json', JSON.stringify(map([w('x', [{}], 'raw')])))]); return r.status === 2 && !/internal error/.test(r.stderr); })());
}

// covers: GF-33@60f387
{
  const cap = (v, k, max) => (s) => { s.operations = ['add']; delete s.circuits; delete s.remove_rule; s.rounds.min_per_round = k; s.amounts.max = max; s.public = [{ fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 1, value: v }]; };
  t('GF-33 cap 200, max 100, rounds of 3 → over the cap floors each at 1', run(cap(200, 3, 100)).findings.some((f) => f.code === 'GF-L13' && f.variant === 'floor' && /at least 1 /.test(f.what)));
  t('GF-33 cap 199, max 100, rounds of 3 → no floor', !run(cap(199, 3, 100)).findings.some((f) => f.variant === 'floor'));
  t('GF-33 cap 999 under max 1000 → ceiling', run(cap(999, 3, 1000)).findings.some((f) => f.code === 'GF-L13' && f.variant === 'ceiling'));
  t('GF-33 cap 1000 at max 1000 → no ceiling', !run(cap(1000, 3, 1000)).findings.some((f) => f.variant === 'ceiling'));
  t('GF-33 cap 0 → under the cap means every amount is 0 (LEAK)', run(cap(0, 3, 100)).findings.some((f) => f.code === 'GF-L13' && f.variant === 'ceiling' && f.severity === 'leak'));
  t('GF-33 goal 1 → not met means every amount is 0 (LEAK)', run((s) => { cap(0, 3, 100)(s); s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, value: 1 }]; }).findings.some((f) => f.variant === 'ceiling' && f.severity === 'leak'));
  t('GF-33 goal 50 under max 100 → ceiling stays NARROWS', run((s) => { cap(0, 3, 100)(s); s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, value: 50 }]; }).findings.some((f) => f.variant === 'ceiling' && f.severity === 'narrows'));
}

// covers: GF-34@679f6d
{
  const card = (fields, circuits) => `# SPEC — T\n\n## Public ledger fields\n\n| Field | Type | Written by | Why public |\n|---|---|---|---|\n${fields}\n\n## Circuits\n\n| Circuit | Caller | Args | Effect | Asserts |\n|---|---|---|---|---|\n${circuits}\n`;
  const dep = '| `deposit` | anyone | `amount: Uint<64>` | adds | — |';
  t('GF-34 a List of numbers written from a number → L07', has(gf.check(card('| `log` | `List<Uint<64>>` | `deposit` | shown |', dep)), 'GF-L07'));
  t('GF-34 a Set of numbers written from a number → L07', has(gf.check(card('| `seen` | `Set<Uint<64>>` | `deposit` | shown |', dep)), 'GF-L07'));
  t('GF-34 a Vector of numbers is a number argument', has(gf.check(card('| `stock` | `Counter` | `deposit` | shown |', '| `deposit` | anyone | `amounts: Vector<4, Uint<64>>` | adds | — |')), 'GF-L07'));
  t('GF-34 a Set of keys → no L07', !has(gf.check(card('| `seen` | `Set<Bytes<32>>` | `deposit` | shown |', dep)), 'GF-L07'));
}

// covers: GF-35@021114
{
  const cap0 = (acceptSev) => (s) => { s.operations = ['add']; delete s.circuits; delete s.remove_rule; s.amounts.max = 100; s.public = [{ fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 1, value: 50 }]; s.accept = [{ rule: 'GF-L13', variant: 'ceiling', about: 'at_most_cap', severity: acceptSev, why: 'a ceiling of 50 is fine for us' }]; };
  t('GF-35 a NARROWS accepted as narrows → exit 0', run(cap0('narrows')).exit === 0);
  const leak = run((s) => { cap0('narrows')(s); s.public[0].value = 0; });
  t('GF-35 the same accept when the ceiling becomes a LEAK → re-opened, exit 1', leak.exit === 1 && leak.findings.some((f) => f.code === 'GF-L13' && f.severity === 'leak' && f.reopened && !f.accepted));
  t('GF-35 a re-opened accept is not called stale', !leak.findings.some((f) => f.code === 'GF-N04' && f.stale === 'GF-L13'));
  t('GF-35 the report says why it re-opened', /Re-opened: accepted as NARROWS, but it is now LEAK/.test(gf.formatText(leak)));
  t('GF-35 accepted as leak covers the leak', run((s) => { cap0('leak')(s); s.public[0].value = 0; }).exit === 0);
  t('GF-35 accepted as leak also covers a narrows', run(cap0('leak')).exit === 0);
  const wh = JSON.parse(fs.readFileSync(path.join(EXAMPLES, 'warehouse-counts-fixed.json'), 'utf8')); wh.amounts.max = 2;
  t('GF-35 the warehouse accepts (narrows) re-open when amounts.max 2 makes extremes likely', gf.check(wh).exit === 1);
  t('GF-35 an accept without severity → exit 2', (() => { const x = base(); x.circuits = 'separate'; x.accept = [{ rule: 'GF-L06', why: 'members want it' }]; return cli([tmp('nosev.json', JSON.stringify(x))]).status === 2; })());
  t('GF-35 a leak accept does not cover a design finding', run((s) => { s.sees_amounts = 'nobody'; s.accept = [...(s.accept || []), { rule: 'GF-D01', severity: 'leak', why: 'we know' }]; }).exit === 1);
}

// covers: GF-36@4c0063
{
  const g = (k, rev) => (s) => { s.holders.max = 10; s.rounds.min_per_round = k; s.operations = ['add']; delete s.circuits; delete s.remove_rule; s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1 }, ...(rev ? [{ fact: 'amount', holders: rev }] : [])]; };
  t('GF-36 goal without value, rounds of 1 → D03, exit 1', has(run(g(1)), 'GF-D03', 'design') && run(g(1)).exit === 1);
  t('GF-36 goal without value, rounds of 2 → D03', has(run(g(2)), 'GF-D03'));
  t('GF-36 goal without value, rounds of 3 → only the note', !has(run(g(3)), 'GF-D03') && run(g(3)).findings.some((f) => f.code === 'GF-N05'));
  t('GF-36 rounds of 3 with 1 revealed leave 2 hidden → D03', has(run(g(3, 1)), 'GF-D03'));
  t('GF-36 a cap without value, rounds of 1 → D03', has(run((s) => { g(1)(s); s.public[0] = { fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 1 }; }), 'GF-D03'));
  t('GF-36 with the value given → no D03', !has(run((s) => { g(1)(s); s.public[0].value = 500; }), 'GF-D03'));
}

// covers: GF-37@c93688
{
  const g = (v, k, max, name = 'at_least_goal') => (s) => { s.operations = ['add']; delete s.circuits; delete s.remove_rule; s.rounds.min_per_round = k; s.amounts.max = max; s.public = [{ fact: name, when: 'once', goal_set: 'before', asks: 1, value: v }]; };
  t('GF-37 goal 300, rounds of 3, max 100 → each brought exactly 100 (LEAK)', run(g(300, 3, 100)).findings.some((f) => f.variant === 'floor' && f.severity === 'leak'));
  t('GF-37 cap 299, rounds of 3, max 100 → LEAK', run(g(299, 3, 100, 'at_most_cap')).findings.some((f) => f.variant === 'floor' && f.severity === 'leak'));
  t('GF-37 goal 250, rounds of 3, max 100 → floor 50, NARROWS', run(g(250, 3, 100)).findings.some((f) => f.variant === 'floor' && f.severity === 'narrows' && /at least 50 /.test(f.what)));
}

// covers: GF-38@a745e9
{
  const r = (max) => (s) => { s.amounts.max = max; s.public = [{ fact: 'in_range', when: 'once', bounds_set: 'before', asks: 1 }]; };
  t('GF-38 in_range is reported as a per-holder bound (NARROWS)', run(r(1000)).findings.some((f) => f.code === 'GF-L05' && f.variant === 'bound' && f.severity === 'narrows'));
  t('GF-38 with amounts of 0 or 1 it is a LEAK', run(r(1)).findings.some((f) => f.code === 'GF-L05' && f.variant === 'bound' && f.severity === 'leak'));
  t('GF-38 no range → no bound finding', !run().findings.some((f) => f.variant === 'bound'));
}

// covers: GF-39@5031f7
{
  const head = '| Field | Type | Written by | Why public |\n|---|---|---|---|';
  const chead = '| Circuit | Caller | Args | Effect | Asserts |\n|---|---|---|---|---|';
  const pot = '| `pot` | `Counter` | `tip`, `withdraw` | shown |';
  const tip = '| `tip` | anyone | `amount: Uint<64>` | adds to pot | — |', wd = '| `withdraw` | owner | `amount: Uint<64>` | takes from pot | — |';
  const doc = (...parts) => ['# SPEC — Sections', '', ...parts].join('\n') + '\n';
  const F = ['## Public ledger fields', '', head, pot, ''], A = ['## Accepted leaks', '', '- Timing is public.', ''];
  const flat = doc(...F, '## Circuits', '', chead, tip, wd, '', ...A);
  const sub = doc(...F, '## Circuits', '', '### Anyone', '', chead, tip, '', '### Owner only', '', chead, wd, '', ...A);
  const key = (r) => r.findings.map((f) => `${f.code}|${f.severity}|${f.what}`).sort().join('\n');
  const refused = (text, re) => { const r = cli([tmp('card.md', text)]); return r.status === 2 && re.test(r.stderr) && r.stdout === ''; };
  t('GF-39 the flat card fails with L07 and L06', gf.check(flat).exit === 1 && has(gf.check(flat), 'GF-L07') && has(gf.check(flat), 'GF-L06'));
  t('GF-39 sub-headings under Circuits give the same findings as the flat card', key(gf.check(sub)) === key(gf.check(flat)));
  t('GF-39 sub-headings under Circuits: the CLI exits 1, not 0', cli([tmp('sub.md', sub)]).status === 1);
  t('GF-39 #### sub-headings stay in the section too', key(gf.check(doc(...F, '## Circuits', '', '#### Anyone', '', chead, tip, '', '#### Owner', '', chead, wd, '', ...A))) === key(gf.check(flat)));
  t('GF-39 sub-headings with CRLF line ends', key(gf.check(sub.replace(/\n/g, '\r\n'))) === key(gf.check(flat)));
  t('GF-39 a second table\'s header row, the first one in other case, is not read as a circuit', !has(gf.check(doc(...F, '## Circuits', '', chead, tip, '', '### More', '', '| CIRCUIT | caller | args | effect | asserts |\n|---|---|---|---|---|', '| `topUp` | anyone | — | adds | — |', '', ...A)), 'GF-L06'));
  t('GF-39 a level-2 heading ends the section: a later table is not read as circuits', !has(gf.check(doc(...F, '## Circuits', '', chead, tip, '', '## Notes', '', chead, wd, '', ...A)), 'GF-L06'));
  t('GF-39 sub-headings under Accepted leaks still accept', gf.check(doc(...F, '## Circuits', '', chead, tip, wd, '', '## Accepted leaks', '', '### Amounts', '', '- Each `pot` amount, `tip` and `withdraw`, is public.', '')).exit === 0);
  t('GF-39 sub-headings under Public ledger fields: both tables read', has(gf.check(doc('## Public ledger fields', '', '### Money', '', head, pot, '', '### Other', '', head, '| `owner` | `Bytes<32>` | constructor | auth |', '', '## Circuits', '', chead, tip, '', ...A)), 'GF-L07'));
  t('GF-39 a second "## Circuits" exits 2', refused(doc(...F, '## Circuits', '', chead, tip, wd, '', ...A, '## Circuits', '', 'None yet.'), /second "Circuits" heading/));
  t('GF-39 "### Circuits" under another section exits 2', refused(doc(...F, '## Circuits', '', chead, tip, wd, '', ...A, '## Appendix: second contract', '', '### Circuits', '', 'None yet.'), /second "Circuits" heading/));
  t('GF-39 "## Circuits (owner)" after "## Circuits" exits 2', refused(doc(...F, '## Circuits', '', chead, tip, '', '## Circuits (owner)', '', chead, wd, '', ...A), /second "Circuits" heading/));
  t('GF-39 a second "Public ledger fields" exits 2', refused(doc(...F, '## Circuits', '', chead, tip, '', ...F, ...A), /second "Public ledger fields" heading/));
  t('GF-39 a second "Accepted leaks" exits 2', refused(doc(...F, '## Circuits', '', chead, tip, wd, '', ...A, ...A), /second "Accepted leaks" heading/));
  t('GF-39 an empty Circuits table exits 2', refused(doc(...F, '## Circuits', '', chead, '', ...A), /"Circuits" section has no table rows/));
  t('GF-39 Circuits with "None." exits 2', refused(doc(...F, '## Circuits', '', 'None.', '', ...A), /"Circuits" section has no table rows/));
  t('GF-39 an empty Public ledger fields table exits 2', refused(doc('## Public ledger fields', '', head, '', '## Circuits', '', chead, tip, '', ...A), /"Public ledger fields" section has no table rows/));
  t('GF-39 Public ledger fields "None." is read: add and remove circuits still fail', (() => { const r = gf.check(doc('## Public ledger fields', '', 'None.', '', '## Circuits', '', chead, tip, wd, '', ...A)); return r.exit === 1 && has(r, 'GF-L06'); })());
  t('GF-39 a table row inside an HTML comment is not read', !has(gf.check(doc('## Public ledger fields', '', '<!--', head, pot, '-->', head, '| `owner` | `Bytes<32>` | constructor | auth |', '', '## Circuits', '', chead, tip, '', ...A)), 'GF-L07'));
  t('GF-39 a heading inside an HTML comment is not a second one', gf.check(doc(...F, '## Circuits', '', chead, tip, wd, '', '<!-- ## Circuits -->', ...A)).exit === 1);
  t('GF-39 an unfilled card template exits 2', refused(doc('<!-- Keep every heading. -->', '', '## Public ledger fields', '', '<!-- Every field. -->', '', head, '', '## Circuits', '', '<!-- One row per circuit. -->', '', chead, '', '## Accepted leaks', '', '-', ''), /no table rows/));
  const clean = doc('## Public ledger fields', '', head, '| `owner` | `Bytes<32>` | constructor | auth |', '', '## Circuits', '', '### Anyone', '', chead, '| `ping` | anyone | — | logs a call | — |', '', '### Owner only', '', chead, '| `setOwner` | owner | `pk: Bytes<32>` | sets owner | — |', '', ...A);
  t('GF-39 a card that really is clean, with sub-headings, exits 0', cli([tmp('clean.md', clean)]).status === 0 && gf.check(clean).findings.every((f) => f.severity === 'note'));
  // outside review of 0.1.1: a split table, one-dash rule rows, one section nested in another, slow inputs
  t('GF-39 a blank line inside Circuits: the row after it is still read', key(gf.check(doc(...F, '## Circuits', '', chead, tip, '', wd, '', ...A))) === key(gf.check(flat)));
  t('GF-39 a comment line inside Circuits: the row after it is still read', key(gf.check(doc(...F, '## Circuits', '', chead, tip, '<!-- owner only -->', wd, '', ...A))) === key(gf.check(flat)));
  t('GF-39 a blank line inside Public ledger fields: the row after it is still read', has(gf.check(doc('## Public ledger fields', '', head, '| `owner` | `Bytes<32>` | constructor | auth |', '', pot, '', '## Circuits', '', chead, tip, '', ...A)), 'GF-L07'));
  t('GF-39 rule rows of one dash count as rules: an empty table exits 2', refused(doc(...F, '## Circuits', '', '| Circuit | Caller | Args |', '|-|-|-|', '', ...A), /"Circuits" section has no table rows/));
  t('GF-39 rule rows of one dash: the rows below are read', key(gf.check(doc('## Public ledger fields', '', '| Field | Type | Written by |', '|-|-|-|', pot, '', '## Circuits', '', '| Circuit | Caller | Args | Effect |', '|:-|-|-|-:|', tip, wd, '', ...A))) === key(gf.check(flat)));
  t('GF-39 a "### Public ledger fields" inside Circuits exits 2', refused(doc('## Public ledger fields', '', head, '| `owner` | `Bytes<32>` | constructor | auth |', '', '## Circuits', '', chead, '| `ping` | anyone | — | logs | — |', '', '### Public ledger fields (token)', '', head, pot, '', ...A), /"Public ledger fields" heading inside "Circuits"/));
  t('GF-39 a "### Circuits" inside Accepted leaks exits 2', refused(doc(...F, '## Circuits', '', chead, tip, wd, '', '## Accepted leaks', '', '- Timing.', '', '### Circuits (token)', '', chead, tip, ''), /"Circuits" heading inside "Accepted leaks"/));
  t('GF-39 a "### Circuits (owner only)" inside Circuits stays in it', key(gf.check(doc(...F, '## Circuits', '', chead, tip, '', '### Circuits (owner only)', '', chead, wd, '', ...A))) === key(gf.check(flat)));
  t('GF-39 an unclosed "<!--" hides nothing after it', key(gf.check(doc(...F, '## Circuits', '', chead, tip, '<!-- note', wd, '', ...A))) === key(gf.check(flat)));
  // second look at 0.1.1: rows that look like rules or are empty, a non-breaking space, a table with no rule row
  t('GF-39 an empty row after a circuit: the circuit is still read', key(gf.check(doc(...F, '## Circuits', '', chead, tip, wd, '| | | | | |', '', ...A))) === key(gf.check(flat)));
  t('GF-39 a row of "-" after a circuit: the circuit is still read', key(gf.check(doc(...F, '## Circuits', '', chead, tip, wd, '| - | - | - | - | - |', '', ...A))) === key(gf.check(flat)));
  t('GF-39 a lone "|" after a circuit: the circuit is still read', key(gf.check(doc(...F, '## Circuits', '', chead, tip, wd, '|', '', ...A))) === key(gf.check(flat)));
  t('GF-39 a rule row inside a table: the row above it is still read', key(gf.check(doc(...F, '## Circuits', '', chead, tip, wd, '|---|---|---|---|---|', '', ...A))) === key(gf.check(flat)));
  t('GF-39 a table with a header and no rule row exits 2', refused(doc(...F, '## Circuits', '', chead.split('\n')[0], '', ...A), /first table under "Circuits" has no rule row/));
  t('GF-39 "##" and a non-breaking space start a heading', refused(doc(...F, '## Circuits', '', chead, tip, wd, '', ...A, '##\u00a0Circuits', '', chead, tip, ''), /a second "Circuits" heading/));
  t('GF-39 a split table whose rows end in a rule row: none of them is a header', key(gf.check(doc(...F, '## Circuits', '', chead, tip, '', wd, wd, '|---|---|---|---|---|', '', ...A))) === key(gf.check(flat)));
  t('GF-39 a split table with an empty row second: its first row is still read', key(gf.check(doc(...F, '## Circuits', '', chead, tip, '', wd, '| | | | | |', '', ...A))) === key(gf.check(flat)));
  t('GF-39 a Circuits table with only an empty row exits 2', refused(doc(...F, '## Circuits', '', chead, '| | | | | |', '', ...A), /"Circuits" section has no table rows/));
  // third look: a later block whose data row has a rule row under it
  t('GF-39 a split table: a data row with "|---|" under it is still read', key(gf.check(doc(...F, '## Circuits', '', chead, tip, '', wd, '|---|---|---|---|---|', '', ...A))) === key(gf.check(flat)));
  t('GF-39 a sub-table: a data row with "| - |" under it is still read', key(gf.check(doc(...F, '## Circuits', '', chead, tip, '', '### Owner only', '', wd, '| - | - | - | - | - |', '', ...A))) === key(gf.check(flat)));
  t('GF-39 a sub-table that repeats the header: the header is not read as a circuit', key(gf.check(doc(...F, '## Circuits', '', chead, tip, '', '### Owner only', '', '| `Circuit` | Caller | Args | Effect | Asserts |'.replace('`Circuit`', 'Circuit'), '|---|---|---|---|---|', wd, '', ...A))) === key(gf.check(flat)));
  t('GF-39 a sub-table whose header repeats the first one with backticks is still a header', key(gf.check(doc('## Public ledger fields', '', '| `Field` | Type | Written by | Why public |', '|---|---|---|---|', '| `owner` | `Bytes<32>` | constructor | auth |', pot, '', '### More', '', '| `Field` | Type | Written by | Why public |', '|---|---|---|---|', '', '## Circuits', '', chead, tip, wd, '', ...A))) === key(gf.check(flat)));
  const bh = '| `Circuit` | `Caller` | Args | Effect | Asserts |', rl = '|---|---|---|---|---|';
  t('GF-39 a repeated header with backticks is not an item: an empty table still exits 2', refused(doc(...F, '## Circuits', '', bh, rl, '', '### More', '', bh, rl, '', ...A), /"Circuits" section has no table rows/));
  t('GF-39 a sub-table header with other words is read as a row: it can add a finding, never hide one', has(gf.check(doc(...F, '## Circuits', '', chead, tip, '', '### Refunds', '', '| Refund | Caller | Args | Effect | Asserts |', rl, '', ...A)), 'GF-L06'));
  t('GF-39 a later block with its rule row third: the rows above it are read', key(gf.check(doc(...F, '## Circuits', '', chead, tip, '', '| Circuit | Caller | Args | Effect | Asserts |', wd, rl, '', ...A))) === key(gf.check(flat)));
  t('GF-39 an empty row between a header and its rule row is not a rule row: exit 2', refused(doc(...F, '## Circuits', '', '| Circuit | Caller | Args | Effect | Asserts |', '| | | | | |', rl, tip, wd, '', ...A), /first table under "Circuits" has no rule row/));
  // fifth look: a sub-heading with no blank lines around it; a circuit in two rows
  t('GF-39 a sub-heading right between two tables ends the first: a repeated header is not a circuit', key(gf.check(doc(...F, '## Circuits', '', chead, tip, '#### Owner only', chead, wd, '', ...A))) === key(gf.check(flat)));
  t('GF-39 a notes sub-table naming a circuit again keeps its number argument', key(gf.check(doc(...F, '## Circuits', '', chead, tip, wd, '', '### Notes', '', '| Circuit | Note |', '|---|---|', '| `tip` | rate-limited |', '| `withdraw` | owner only |', '', ...A))) === key(gf.check(flat)));
  t('GF-39 a circuit repeated in one table keeps its number argument', key(gf.check(doc(...F, '## Circuits', '', chead, tip, wd, '| `tip` | anyone | — | — | — |', '| `withdraw` | owner | — | — | — |', '', ...A))) === key(gf.check(flat)));
  const rh = '| Refund | Caller | Args | Effect | Asserts |\n|---|---|---|---|---|';
  t('GF-39 a sub-heading right between two tables: a repeated header that reads like a circuit is not one', key(gf.check(doc(...F, '## Circuits', '', rh, tip, '#### Owner only', rh, wd, '', ...A))) === key(gf.check(flat)));
  t('GF-39 a circuit first listed without its number argument keeps the one a later row gives', key(gf.check(doc(...F, '## Circuits', '', chead, '| `tip` | anyone | — | — | — |', '| `withdraw` | owner | — | — | — |', tip, wd, '', ...A))) === key(gf.check(flat)));
  // sixth look: how a circuit cell is read
  t('GF-39 a circuit cell with a note in brackets names the circuit', key(gf.check(doc(...F, '## Circuits', '', chead, '| `tip` (anyone) | anyone | `amount: Uint<64>` | adds to pot | — |', '| `withdraw` (owner) | owner | `amount: Uint<64>` | takes from pot | — |', '', ...A))) === key(gf.check(flat)));
  t('GF-39 a circuit cell with two names names both', key(gf.check(doc(...F, '## Circuits', '', chead, '| `tip`, `withdraw` | anyone | `amount: Uint<64>` | moves the pot | — |', '', ...A))) === key(gf.check(flat)));
  // seventh look: wordy "Written by" cells
  const potBy = (cell) => doc('## Public ledger fields', '', head, `| \`pot\` | \`Counter\` | ${cell} | shown |`, '', '## Circuits', '', chead, tip, wd, '', ...A);
  t('GF-39 "Written by" in words ("constructor and tip") still names tip', key(gf.check(potBy('constructor and tip'))) === key(gf.check(potBy('`tip`'))) && has(gf.check(potBy('`tip`')), 'GF-L07'));
  t('GF-39 "Written by" with a backticked note ("tip (via `increment`)") still names tip', key(gf.check(potBy('tip (via `increment`)'))) === key(gf.check(potBy('`tip`'))));
  t('GF-39 "Written by" split by "/" names both', key(gf.check(potBy('constructor / tip'))) === key(gf.check(potBy('`tip`'))));
  t('GF-39 a bold circuit name is the name', key(gf.check(doc(...F, '## Circuits', '', chead, '| **tip** | anyone | `amount: Uint<64>` | adds to pot | — |', '| **withdraw** | owner | `amount: Uint<64>` | takes from pot | — |', '', ...A))) === key(gf.check(flat)));
  t('GF-39 a circuit cell "tip/withdraw" names both', key(gf.check(doc(...F, '## Circuits', '', chead, '| tip/withdraw | anyone | `amount: Uint<64>` | moves the pot | — |', '', ...A))) === key(gf.check(flat)));
  t('GF-39 a writer named inside a longer word is not that circuit ("`tipJar`" is not tip)', key(gf.check(potBy('`tipJar`'))) === key(gf.check(potBy('`nobody`'))));
  // eighth look: case, endings, punctuation, size
  t('GF-39 "Written by" with the name capitalised ("Tip (anyone)") still names tip', key(gf.check(potBy('Tip (anyone)'))) === key(gf.check(potBy('`tip`'))));
  t('GF-39 "Written by" with the name as a plural ("tips") still names tip', key(gf.check(potBy('tips from anyone'))) === key(gf.check(potBy('`tip`'))));
  t('GF-39 a circuit cell "tip: anyone" names tip', key(gf.check(doc(...F, '## Circuits', '', chead, '| tip: anyone | anyone | `amount: Uint<64>` | adds to pot | — |', wd, '', ...A))) === key(gf.check(flat)));
  const time = (text) => { const t0 = Date.now(); try { gf.check(text); } catch { /* refused is fine */ } return Date.now() - t0; };
  const jarBy = (cell) => doc('## Public ledger fields', '', head, `| \`pot\` | \`Counter\` | ${cell} | shown |`, '', '## Circuits', '', chead, '| `tipJar` | anyone | `amount: Uint<64>` | adds to pot | — |', '', ...A);
  t('GF-39 "Written by" with a camelCase name in other case ("TipJar daily") still names tipJar', key(gf.check(jarBy('TipJar daily'))) === key(gf.check(jarBy('`tipJar`'))) && has(gf.check(jarBy('`tipJar`')), 'GF-L07'));
  t('GF-39 two circuits alike but for case: a writer cell naming them reaches both', has(gf.check(doc('## Public ledger fields', '', head, '| `pot` | `Counter` | DEPOSIT | shown |', '', '## Circuits', '', chead, '| `deposit` | anyone | `amount: Uint<64>` | adds | — |', '| `Deposit` | owner | — | resets | — |', '', ...A)), 'GF-L07'));
  const many = doc('## Public ledger fields', '', head, ...Array.from({ length: 4000 }, (_, i) => `| \`f${i}\` | \`Counter\` | c${i} and c${i + 1} | shown |`), '', '## Circuits', '', chead, ...Array.from({ length: 4000 }, (_, i) => `| \`c${i}\` | anyone | \`a: Uint<8>\` | adds | — |`), '', ...A);
  t('GF-39 a card of 4,000 fields and 4,000 circuits read in under 2 seconds', time(many) < 2000);
  t('GF-39 50,000 unclosed "<!--" read in under a second', time(flat + '<!--\n'.repeat(50000)) < 1000);
  t('GF-39 a heading with 60,000 spaces inside it read in under a second', time(flat + `## a${' '.repeat(60000)}b\n`) < 1000);
}

// covers: GF-14@f354d3
{
  const src = ['ground-fault.mjs', 'span.mjs'].map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  const imports = [...src.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]).sort();
  t('GF-14 imports only fs, url and the solver', JSON.stringify([...new Set(imports)]) === JSON.stringify(['./span.mjs', 'node:fs', 'node:url']));
  t('GF-14 no dynamic import, require, fetch or process spawning', !/\bimport\s*\(|\brequire\s*\(|\bfetch\s*\(|child_process|node:net|node:http|\bspawn|(?<![.\w])exec(?:File)?(?:Sync)?\s*\(/.test(src));
  t('GF-14 no file writes', !/\b(?:writeFile|appendFile|createWriteStream|mkdir|rm|unlink|rename)(?:Sync)?\s*\(/.test(src));
  t('GF-14 reads no environment', !/process\.env/.test(src));
}

console.log(`${fail ? 'FAILED' : 'ok'}: ${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
