#!/usr/bin/env node
// selftest.mjs: a planted leak for every rule, clean designs that must pass, and bad input that must be refused.
// No network. Writes small design files in one temporary folder, removed at the end. Exit 0 all pass, 1 any failure.
//   GF_DIR=<folder> node selftest.mjs   runs the same checks against another copy of the checker (the mutant sweep)
//   GF_STOP=1                           stops at the first failure (the mutant sweep: one failing test is a caught mutant)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = process.env.GF_DIR ? path.resolve(process.env.GF_DIR) : here;
const gf = await import(pathToFileURL(path.join(dir, 'ground-fault.mjs')));
const { Span, determined } = await import(pathToFileURL(path.join(dir, 'span.mjs')));
const bounds = await import(pathToFileURL(path.join(dir, 'bounds.mjs')));
const { oracle } = await import(pathToFileURL(path.join(here, 'oracle.mjs')));   // always this folder's: the mutant sweep never breaks the oracle
const CLI = path.join(dir, 'ground-fault.mjs');
const EXAMPLES = path.join(here, '..', 'examples');

let pass = 0, fail = 0;
const t = (name, ok) => { if (ok) pass++; else { fail++; console.log(`FAIL ${name}`); if (process.env.GF_STOP) process.exit(1); } };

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

// A hang is a failure, not a stopped run (round 10: a checker that ignores its work limits hangs on large designs, and
// the mutant sweep could only stop it). First, each of a few large designs in its own process with a clock; if one
// doesn't finish, the self-test stops here and fails.
{
  const d = (N, M, k, pub) => ({ settings: 'disclosure-kit/0', holders: { max: N }, operations: ['add'], amounts: { max: M, stored_as: 'commitment' }, ids: 'per_round', sees_amounts: 'organiser', rounds: { min_per_round: k }, public: pub });
  const g = (v, when) => ({ fact: 'at_least_goal', when, goal_set: 'before', asks: 1, value: v });
  const big = [
    d(100000, 1e9, 3, [g(999999999, 'once'), { fact: 'at_most_cap', when: 'every_change', goal_set: 'before', asks: 1, value: 1000000001 }, { fact: 'amount', holders: 87699 }]),
    d(403, 1000, 3, [g(5000, 'every_change'), { fact: 'amount', holders: 400 }]),
    d(62, 20, 3, [g(700, 'every_change'), { fact: 'everyone_paid', when: 'round_end', per_slot: false }, { fact: 'amount', holders: 40 }]),
    d(9, 16, 4, [g(33, 'every_change'), { fact: 'total', when: 'once' }]),
    d(3, 300, 3, [g(301, 'every_change'), { fact: 'everyone_paid', when: 'round_end', per_slot: false }, { fact: 'total', when: 'round_end' }]),
  ];
  const slow = big.filter((s, i) => spawnSync(process.execPath, [CLI, tmp(`first-${i}.json`, JSON.stringify(s))], { encoding: 'utf8', env: {}, timeout: 20000 }).signal);
  if (slow.length) { console.log(`FAIL H1: ${slow.length} large design(s) did not finish in 20 s; stopping`); console.log('FAILED'); process.exit(1); }
  pass++;
}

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
  t('GF-07 group paid at round end, pseudonyms → no L09 about who or when (only the floor, GF-42)', run(p({})).findings.filter((f) => f.code === 'GF-L09').every((f) => f.variant === 'floor'));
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
  t('GF-11 json output carries the findings', j.tool === 'ground-fault' && Array.isArray(j.findings) && j.failing === 5);
}

// covers: GF-65@b463ac, GF-66@a78941
// scripts/shield/*.json are midnight-shield 0.6.1's own output for the contracts beside them (they compile with Compact
// 0.37.0): `midnight-shield shield/<name>.compact --print disclosures --format json`. The first five are the contracts
// that every version up to 0.1.1 passed in silence.
{
  const real = (n) => JSON.parse(fs.readFileSync(path.join(here, 'shield', `${n}.json`), 'utf8'));
  // The code beside each map, and the library it imports when the map was made with it.
  const code = (n) => { const base = n.replace('-with-its-import', ''), read = (f) => fs.readFileSync(path.join(here, 'shield', f), 'utf8'); return { [`shield/${base}.compact`]: read(`${base}.compact`), ...(base === n ? {} : { 'shield/away/Lib.compact': read('away/Lib.compact') }) }; };
  // A map written by hand has no code beside it: what the map alone says is looked at, and GF-S04 is always there.
  const see = (map, change = () => {}) => run((s) => { s.ledger_fields = {}; change(s); }, typeof map === 'string' ? { shield: real(map), contract: code(map) } : { shield: map });
  const s03 = (r) => r.findings.filter((f) => f.code === 'GF-S03' && f.severity === 'leak').map((f) => f.about).join(' | '), s04 = (r) => r.findings.filter((f) => f.code === 'GF-S04').map((f) => `${f.variant}: ${f.about}`).join(' | ');
  const WANT = {
    'answer': 'answer.compact: witness:amount (yes/no) in add',
    'asked': 'asked.compact: witness:amount (yes/no) in add | asked.compact: witness:amount (64-bit) in add',
    'clock': 'clock.compact: param:now (64-bit) in start, stop | clock.compact: param:now (8-bit) in tag',
    'committed': '',
    'counter': 'counter.compact: witness:amount (16-bit) in add',
    'direct': 'direct.compact: witness:amount (64-bit) in add | direct.compact: param:n (64-bit) in give',
    'fieldseal': 'fieldseal.compact: param:id (256-bit) in add',
    'hashed': 'hashed.compact: witness:amount (hash) in add',
    'hashfirst': 'hashfirst.compact: witness:amount + witness:sk (imported helper) in add',
    'helper': 'helper.compact: param:x (in a helper) in put | helper.compact: witness:amount (in a helper) in add',
    'imported': '',
    'joined': 'joined.compact: param:s (16-bit) in add',
    'mapin': 'mapin.compact: param:i (8-bit) in add | mapin.compact: witness:amount (64-bit) in add',
    'moved': '',
    "noword": "noword.compact: opening pad(32, 'x') in add",
    'owner': 'owner.compact: witness:sk (hash) in join',
    'ownkey': '',
    'pure': '',
    'renamed': '',
    'renamed-with-its-import': 'Lib.compact: param:v (64-bit) in both, spend, put | Lib.compact: param:sk (hash) in spend',
    'setup': '',
    'twice': 'twice.compact: witness:amount (64-bit) in add (2 places)',
    'unread': '',
    'viaconst': 'viaconst.compact: witness:amount (64-bit) in add | viaconst.compact: param:n (64-bit) in give',
    "weakseal": "weakseal.compact: opening pad(32, 'x') in fixed | weakseal.compact: opening round in known | weakseal.compact: opening pad(32, 'x') in apart",
  };
  for (const [n, want] of Object.entries(WANT)) t(`GF-65 real file ${n}: ${want || 'no GF-S03'}`, s03(see(n)) === want);
  const LIB = (n) => `code: ${n}.compact: import away/Lib`;
  const UNSURE = { ownkey: "value: the caller's own key in me", imported: LIB('imported'), joined: LIB('joined'), hashfirst: LIB('hashfirst'), renamed: LIB('renamed'), unread: 'code: unread.compact: import Far' };
  for (const n of Object.keys(WANT)) t(`GF-66 real file ${n}: ${UNSURE[n] || 'no GF-S04'}`, (() => { const r = see(n), last = gf.formatText(r).split('\n').at(-1), want = UNSURE[n]; return s04(r) === (want || '').replace(/: (?=\w+\.compact: import)/, ': shield/') && /NOT A FULL CHECK.*GF-S04/.test(last) === !!want && r.shield_unchecked === !!want && (r.exit === 1) === !!(want || WANT[n]); })());
  t('GF-65 every file in scripts/shield is in the list above', fs.readdirSync(path.join(here, 'shield')).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort().join() === Object.keys(WANT).sort().join());
  t('GF-65 what the constructor discloses is a note (GF-N10) that names it', (() => { const r = see('setup'), f = r.findings.find((x) => x.code === 'GF-N10'); return !!f && f.severity === 'note' && /param:g/.test(f.what); })());
  t('GF-65 only the constructor gives GF-N10', !has(see('direct'), 'GF-N10'));
  t('GF-65 the finding shows file, line and code', /shield\/direct\.compact:6 `export circuit give/.test(see('direct').findings.find((f) => f.about === 'direct.compact: param:n (64-bit) in give').why));
  t('GF-65 a helper says which circuits reach it', /also runs in add: check/.test(see('helper').findings.find((f) => f.code === 'GF-S03').why) && !/also runs in/.test(see('direct').findings.find((f) => f.code === 'GF-S03').why));
  const ok = (about) => (s) => { s.accept = [...(s.accept || []), { rule: 'GF-S03', severity: 'leak', about, why: 'meant to be public' }]; };
  t('GF-65 accepted by its name', see('counter', ok('counter.compact: witness:amount (16-bit) in add')).findings.find((f) => f.code === 'GF-S03').accepted === 'meant to be public');
  t('GF-65 accepting one place does not cover two', !see('twice', ok('twice.compact: witness:amount (64-bit) in add')).findings.find((f) => f.code === 'GF-S03').accepted);
  t('GF-65 accepting the yes/no does not cover the amount', (() => { const r = see('asked', ok('asked.compact: witness:amount (yes/no) in add')); return r.findings.filter((f) => f.code === 'GF-S03' && !f.accepted).map((f) => f.about).join() === 'asked.compact: witness:amount (64-bit) in add'; })());
  t('GF-65 an accept without "about" is refused', (() => { try { see('counter', (s) => { s.accept = [{ rule: 'GF-S03', severity: 'leak', why: 'meant to be public' }]; }); return false; } catch (x) { return /about/.test(x.message); } })());
  const map = (...d) => ({ tool: 'midnight-shield', version: '0.6.1', disclosures: d }), d = (more) => ({ circuit: 'add', via: 'disclose', sources: ['param:n'], protection: 'raw', loc: { line: 3, col: 5 }, file: 'c.compact', snippet: 't = disclose(n);', ...more });
  t('GF-65 a way to publish this version does not know is read like disclose()', s03(see(map(d({ via: 'event' })))) === 'c.compact: param:n in add');
  t('GF-65 a ledger write that names no field is read like disclose()', s03(see(map(d({ via: 'ledger write' })))) === 'c.compact: param:n in add');
  t('GF-65 an entry with no protection, sources or circuit is still reported', s03(see(map({ via: 'disclose' }))) === '?: a private value in ?');
  t('GF-65 a protection this version does not know counts as in the clear', s03(see(map(d({ protection: 'masked' })))) === 'c.compact: param:n in add');
  t('GF-65 the inputs are named in one order, so an acceptance holds', s03(see(map(d({ sources: ['witness:b', 'param:a'] })))) === 'c.compact: param:a + witness:b in add');
  t('GF-66 the map alone is never a pass: GF-S04 (code), exit 1, said in the last line, also when it is empty or has only commitments and public data', [map(), map(d({ protection: 'commit' })), map(d({ sources: [], protection: 'public' })), map(d({ via: 'ledger write', target: 'c', protection: 'commit' }))].every((m) => { const r = see(m); return s04(r) === "code: the contract's code" && r.exit === 1 && !s03(r) && /NOT A FULL CHECK.*GF-S04/.test(gf.formatText(r).split('\n').at(-1)); }));
  t('GF-66 accepting that the code was not given: exit 0, and the last line still says it is no full check', (() => { const r = see(map(), (s) => { s.accept = [{ rule: 'GF-S04', variant: 'code', severity: 'limit', about: "the contract's code", why: 'every opening was checked by hand' }]; }); return r.exit === 0 && r.shield_unchecked === true && /NOT A FULL CHECK/.test(gf.formatText(r).split('\n').at(-1)); })());
  t('GF-65 an imported helper\'s hash or yes/no is named as the helper\'s, not as a hash or a yes/no', ['hash', 'raw'].every((protection) => s03(see(map(d({ protection, secretBits: 1, loc: { line: 3, col: 1 }, snippet: 'L_vote(n);' })))) === 'c.compact: param:n (imported helper) in add'));
  t('GF-65 a field written without disclose(): a weak commitment is reported once, a random one is quiet', (() => { const w = (findings) => see(map(d({ via: 'ledger write', target: 'c', protection: 'commit', sources: ['param:n', 'param:r'], findings }))); return s03(w(['MS004'])) === 'c.compact: param:n (weak commitment) in add'.replace('param:n', 'param:n + param:r') && !s03(w([])); })());
  t('GF-65 a weak commitment to a field the settings list is reported too', s03(see(map(d({ via: 'ledger write', target: 'c', protection: 'commit', findings: ['MS004'] })), (s) => { s.ledger_fields = { c: 'other: seals' }; })) === 'c.compact: param:n (weak commitment) in add');
  t('GF-65 two files with one name are told apart by their paths, so accepting one does not cover the other', (() => { const two = map(d({ file: 'a/c.compact' }), d({ file: 'b/c.compact' })); return s03(see(two)) === 'a/c.compact: param:n in add | b/c.compact: param:n in add' && see(two, ok('a/c.compact: param:n in add')).findings.filter((f) => f.code === 'GF-S03' && !f.accepted).length === 1; })());
  t('GF-65 a new circuit, or a new width, re-opens an acceptance', [d({ circuit: 'late' }), d({ secretBits: 8 })].every((more) => see(map(d(), more), ok('c.compact: param:n in add')).findings.some((f) => f.code === 'GF-S03' && !f.accepted)));
  t('GF-66 what is taken on trust is said (GF-N12), with the files read; without the code there is no such note', (() => { const f = see('moved').findings.find((x) => x.code === 'GF-N12'); return !!f && f.severity === 'note' && /32 fresh random bytes/.test(f.what) && /shield\/moved\.compact/.test(f.why) && !has(see(map()), 'GF-N12'); })());
  t('GF-65 20,000 circuits on one line, each with its own input, take under 8 seconds', (() => { const t0 = Date.now(), n = 20000; const f = see(map(...Array.from({ length: n }, (_, i) => d({ circuit: `c${i}`, sources: [`param:n${i}`] })))).findings.filter((x) => x.code === 'GF-S03').length; return f === n && Date.now() - t0 < 8000; })());
  t('GF-65 a line several circuits run: no width, hash or yes/no, since one call can stand for another', ['raw', 'hash'].every((protection) => s03(see(map(d({ protection, secretBits: 1, sources: ['param:v'] }), d({ circuit: 'put', sources: ['param:x'] })))) === 'c.compact: param:v (in a helper) in add | c.compact: param:x (in a helper) in put'));
  t('GF-66 the JSON says when a place was not checked (shield_unchecked)', JSON.stringify(['imported', 'joined', 'moved', 'direct'].map((n) => see(n).shield_unchecked)) === '[true,true,false,false]' && see(map()).shield_unchecked === true && run(() => {}).shield_unchecked === false);
  t('GF-26 a disclosure that is not an object → a usage error', (() => { try { see(map('x')); return false; } catch (x) { return /must be an object/.test(x.message); } })());
}

// covers: GF-66@a78941, GF-68@38f8de
// --contract: what the map can't say, read from the code (seals.mjs). seals-cases.json holds small contracts that compile,
// each with midnight-shield's own map: weak openings by every way in we know, and honest ones that must stay quiet.
{
  const file = JSON.parse(fs.readFileSync(path.join(here, 'seals-cases.json'), 'utf8')), one = (n) => file.cases.find((c) => c.name === n);
  const M = (disclosures) => ({ tool: 'midnight-shield', version: '0.6.1', disclosures });
  const go = (c, more = {}) => gf.check({ ...file.design, ...more }, { shield: M(c.map), contract: c.code });
  const got = (r) => r.findings.filter((f) => /^GF-S/.test(f.code)).map((f) => `${f.code}${f.variant ? ` ${f.variant}` : ''} | ${f.about}`).sort();
  for (const c of file.cases) t(`GF-66 case ${c.name}: ${c.want.length ? c.want.join(' and ') : 'quiet'}`, JSON.stringify(got(go(c))) === JSON.stringify(c.want));
  // ok-either-way: midnight-shield itself marks it (MS004) and 0.2.0 reported it too; ground-fault doesn't overrule a mark.
  t('GF-66 every honest case but the one midnight-shield marks itself passes once its published markers are accepted, with a last line that has no warning', file.cases.filter((c) => /ok-|honest|good/.test(c.name) && c.name !== 'ok-either-way').every((c) => {
    // A marker that goes on the chain as a hash is reported on purpose; its owner accepts it, and nothing else may be left.
    const marks = go(c).findings.filter((f) => f.code === 'GF-S03' && /\((?:hash|yes\/no)\) in /.test(f.about)).map((f) => ({ rule: f.code, about: f.about, severity: 'leak', why: 'a marker that somebody has acted' })), r = go(c, { accept: [...(file.design.accept || []), ...marks] }); return r.exit === 0 && !r.shield_unchecked && /^Result: nothing found that the design hasn't accepted\.$/.test(gf.formatText(r).split('\n').at(-1)); }));
  t('GF-66 every other case fails', file.cases.filter((c) => !/ok-|honest|good/.test(c.name)).every((c) => go(c).exit === 1));
  t('GF-66 a helper that writes a fixed value before it seals an amount: midnight-shield calls that write a constant and marks nothing, and the case is still settled by the code', ['fixed-then-weak', 'ok-fixed-then-sealed'].every((n) => one(n).map.some((d) => d.protection === 'constant' && d.sources.includes('witness:amount') && !d.findings.length)) && go(one('fixed-then-weak')).findings.some((f) => f.code === 'GF-S03' && f.severity === 'leak'));
  t('GF-66 a field that only ever holds a fixed value needs no row in ledger_fields', (() => { const { salt, ...rest } = file.design.ledger_fields; return got(go(one('ok-fixed-value'), { ledger_fields: rest })).length === 0; })());
  t('GF-66 no case passes without its code', file.cases.every((c) => gf.check(file.design, { shield: M(c.map) }).exit === 1));
  const plain = one('ok-plain'), src = plain.code['ok-plain.compact'], with_ = (code, map = plain.map) => got(go({ code, map })).join(' ;; ');
  t('GF-66 a map made from an older text of the file → GF-S04', /another text/.test(with_({ 'ok-plain.compact': src.replace('amount(), opening()', 'amount(), opening( )') })));
  t('GF-66 the same text with other line ends or a byte-order mark is the same text', with_({ 'ok-plain.compact': `\uFEFF${src.replace(/\n/g, '\r\n')}` }) === '');
  t('GF-66 a file in the map that was not given → GF-S04', /ok-plain\.compact: in the map only/.test(with_({ 'other.compact': src })));
  t('GF-66 no code at all in what was given → GF-S04', /no \.compact file/.test(with_({})));
  t('GF-66 code that can\'t be parsed → GF-S04, whatever the map says', ['export circuit x(): [] { while (true) { } }', 'export circuit x(): [] {', '/* open', 'export circuit x(): [] { const y = amount() @ 1; }', '('.repeat(30000)].every((bad_) => /ok-plain\.compact: not read/.test(with_({ 'ok-plain.compact': `${src}\n${bad_}` }))));
  t('GF-66 a function nobody declares → GF-S04: it could be a commitment under a new name', /freshSeal\(\)/.test(with_({ 'ok-plain.compact': `${src}\nexport circuit y(): [] { const z = freshSeal<Uint<64>>(amount(), pad(32, "x")); }` })));
  t('GF-66 a new disclose() the map has not seen → GF-S04', /1 disclose\(\) not in the map/.test(with_({ 'ok-plain.compact': `${src}\nexport circuit y(): [] { salt = disclose(opening()); }` })));
  t('GF-66 two files that could both be the map\'s file → GF-S04', /in the map only/.test(with_({ 'a/ok-plain.compact': src, 'b/ok-plain.compact': src })));
  t('GF-66 the map and the code may name the folder differently', with_({ 'src/deep/ok-plain.compact': src }) === '' && with_({ 'ok-plain.compact': src }, plain.map.map((d) => ({ ...d, file: `src/${d.file}` }))) === '');
  t('GF-66 a commitment handed on as a function → GF-S04', /GF-S04 opening/.test(with_({ 'ok-plain.compact': `${src}\nexport ledger w: Bytes<32>;\nexport circuit y(): [] { w = fold(persistentCommit, opening(), many()); }` })));
  t('GF-66 an unsure opening can be accepted by hand; a weak one opened by anyone stays a LEAK', (() => { const c = one('twice-helper'), f = go(c).findings.find((x) => x.code === 'GF-S04'), r = go(c, { accept: [{ rule: 'GF-S04', variant: 'opening', severity: 'limit', about: f.about, why: 'the two values are the same by an assert' }] }); return r.exit === 0 && !r.shield_unchecked && go(one('alias')).findings.find((x) => x.code === 'GF-S03').severity === 'leak'; })());
  t('GF-66 one more weak call re-opens an acceptance', (() => { const c = one('helper-returns-opening'), k = 'helper-returns-opening.compact', line = 'notes.pushFront(persistentCommit<Uint<64>>(amount(), k()));'; return with_({ [k]: c.code[k].replace(line, `${line} ${line}`) }, []).includes('(2 ways)'); })());
  t('GF-66 a circuit that seals through 40 doubling helpers is unsure, in under 5 seconds', (() => { const t0 = Date.now(), h = Array.from({ length: 40 }, (_, i) => `circuit f${i + 1}(x: Uint<64>, r: Bytes<32>): Bytes<32> { const p = f${i}(x, r); return f${i}(x, p); }`).join('\n'); const g = with_({ 'ok-plain.compact': `${src}\ncircuit f0(x: Uint<64>, r: Bytes<32>): Bytes<32> { return persistentCommit<Uint<64>>(x, r); }\n${h}\nexport circuit y(): [] { notes.pushFront(f40(amount(), opening())); }` }); return /GF-S04 opening/.test(g) && Date.now() - t0 < 5000; })());
  t('GF-66 a published opening is named as one', /witness:opening \(an opening\)/.test(got(go(one('opening-on-ledger'))).join()));
  // What an assert() tells, the map against the code, and names that must not hide a change.
  const base = Object.values(one('told-field').code)[0].split('export circuit')[0], reads = (body, map = [], more = {}) => go({ code: { 'x.compact': `${base}${body}` }, map }, more), listed = (r) => got(r).join(' ;; '), n14 = (r) => (r.findings.find((f) => f.code === 'GF-N14') || {}).why || '';
  t('GF-66 limits, a comparison with 0 and one of several ways are a note that quotes them (GF-N14)', (() => { const r = go(one('ok-zero')), b = go(one('ok-bounds')); return /`a == 0`/.test(n14(r)) && /`a <= t`/.test(n14(r)) && /`m\.amount <= out`/.test(n14(b)) && !/== 7|!= 7/.test(n14(r)); })());
  t('GF-66 a contract without an assert has no such note', n14(go(one('ok-plain'))) === '');
  t('GF-66 what the contract publishes anyway isn\'t repeated', !/compared/.test(listed(reads('export circuit add(): [] { const a = amount(); out = disclose(a); assert(a == out, "no"); }'))));
  t('GF-66 assert(disclose(...)) is left to midnight-shield\'s file', !/compared/.test(listed(reads('export circuit add(): [] { const a = amount(); assert(disclose(a == out), "no"); }'))));
  t('GF-66 a comparison that no assert rests on tells nothing', (() => { const r = reads('export circuit add(): [] { const a = amount(); const b = a == 5; notes.pushFront(persistentCommit<Boolean>(b, nonce())); }'); return !/compared/.test(listed(r)) && n14(r) === ''; })());
  t('GF-66 a pure circuit called on its own runs off chain', !/compared/.test(listed(reads('export pure circuit same(a: Uint<64>): [] { assert(a == 5, "no"); }'))));
  t('GF-66 several values against a number in the code are a note; against a public one a finding', !/compared/.test(listed(reads('export circuit add(): [] { assert(amount() + amount2() == 7, "no"); }'))) && /witness:amount \+ witness:amount2 compared in add/.test(listed(reads('export circuit add(): [] { assert(amount() + amount2() == out, "no"); }'))));
  // One line of code and what the map says of it.
  const n0 = base.split('\n').length + 1, on = (line, what, pre = '') => listed(reads(`export circuit add(): [] {\n${line}\n}\n${pre}`, [{ circuit: 'add', loc: { line: n0, col: Math.max(1, line.indexOf('disclose') + 1) }, via: 'disclose', file: 'x.compact', snippet: line, findings: [], ...what }]));
  t('GF-66 a hash of a disclosed amount, which midnight-shield lists as a public write, is a finding', /witness:amount \(hash\) in add/.test(on('salt = persistentHash<Uint<64>>(disclose(amount()));', { via: 'ledger write', target: 'salt', protection: 'public', sources: [] })));
  t('GF-66 a yes/no that the map calls public is named as one', /witness:amount \(yes\/no\) in add/.test(on('out = disclose(amount() > 5) as Uint<64>;', { protection: 'public', sources: [] })));
  t('GF-66 a private choice between two fixed values gives the choice away', /witness:bit/.test(on('out = disclose(bit() ? 5 : 6);', { protection: 'public', sources: [] })));
  t('GF-65 a helper that gets a yes/no once and an amount once is not called a yes/no', (() => { const line = '  out = disclose(x);', l = listed(reads(`circuit show(x: Uint<64>): [] {\n${line}\n}\nexport circuit add(): [] { show(bit() as Uint<64>); show(amount()); }`, [{ circuit: 'add', loc: { line: n0, col: 9 }, via: 'disclose', file: 'x.compact', snippet: line, findings: [], protection: 'raw', secretBits: 1, sources: ['witness:bit'] }])); return /\(in a helper\) in add/.test(l) && !/\(yes\/no\)/.test(l); })());
  t('GF-68 an opening put together from a secret and a public value isn\'t certain', /GF-S04 opening/.test(listed(reads('export circuit add(): [] { notes.pushFront(persistentCommit<Uint<64>>(amount(), [nonce(), salt])); }'))));
  t('GF-68 a published yes/no about a hash is not the hash', !/opening/.test(listed(reads('export circuit add(): [] { const k = persistentHash<Bytes<32>>(nonce()); out = disclose(k == persistentHash<Bytes<32>>(nonce2())) as Uint<64>; notes.pushFront(persistentCommit<Uint<64>>(amount(), k)); }'))));
  t('GF-66 the note on trust names the witness the openings rest on (GF-N12)', /rest on witness opening/.test(go(plain).findings.filter((f) => f.code === 'GF-N12').map((f) => `${f.what} ${f.why}`).join()));
  t('GF-66 "==" is a yes/no too', /witness:amount \(yes\/no\) in add/.test(on('out = disclose(amount() == 7) as Uint<64>;', { protection: 'public', sources: [] })));
  t('GF-65 a whole struct that is published names the opening in it by its field', /witness:mine\.nonce \(an opening\) in add/.test(on('const m = mine(); show(disclose(m)); notes.pushFront(persistentCommit<Uint<64>>(m.amount, m.nonce));', { protection: 'raw', secretBits: 320, sources: ['witness:mine'] }, 'circuit show(x: Opening): [] { salt = x.nonce; }')));
  t('GF-66 a hash of two amounts compared with a public one gives them away', /witness:amount \+ witness:amount2 compared in add/.test(listed(reads('export circuit add(): [] { assert(persistentHash<[Uint<64>, Uint<64>]>([amount(), amount2()]) == salt, "no"); }'))));
  t('GF-68 a circuit of its own called persistentCommit is looked at like the library\'s', /GF-S03 \| x\.compact: opening pad\(32, 'x'\) in add/.test(listed(reads('circuit persistentCommit(a: Uint<64>, o: Bytes<32>): Bytes<32> { return o; }\nexport circuit add(): [] { notes.pushFront(persistentCommit(amount(), pad(32, "x"))); }'))));
  t('GF-68 a library function that a module hands on under a prefix is still the library\'s', /GF-S03 \| x\.compact: opening pad\(32, 'x'\) in add/.test(listed(reads('module M { import { persistentCommit as seal3 } from CompactStandardLibrary; export { seal3 }; }\nimport M prefix M_;\nexport circuit add(): [] { notes.pushFront(M_seal3<Uint<64>>(amount(), pad(32, "x"))); }'))));
  const both = (args, line, what) => listed(reads(`export circuit add(${args}): [] {\n${line}\n}\n`, [{ circuit: 'add', loc: { line: n0, col: line.indexOf('disclose') + 1 }, via: 'disclose', file: 'x.compact', snippet: line, findings: [], ...what }]));
  t('GF-66 an older map: a hash that lost an argument', /another text/.test(both('k: Bytes<32>, a: Uint<64>', 'salt = disclose(persistentHash<[Bytes<32>, Uint<64>]>([pad(32, "k"), a]));', { protection: 'hash', secretBits: 256, sources: ['param:a', 'param:k'] })));
  t('GF-66 an older map: the same hash with the argument in it is no older map', !/another text/.test(both('k: Bytes<32>, a: Uint<64>', 'salt = disclose(persistentHash<[Bytes<32>, Uint<64>]>([k, a]));', { protection: 'hash', secretBits: 256, sources: ['param:a', 'param:k'] })));
  t('GF-66 an older map: an argument more in the code is named', /param:a in add/.test(both('s1: Uint<64>, a: Uint<64>', 'out = disclose(s1 * 1000 + a) as Uint<64>;', { protection: 'raw', secretBits: 64, sources: ['param:s1'] })));
  t('GF-66 an older map: an input more inside a hash is named', /param:m in add/.test(both('n: Uint<64>, m: Uint<64>', 'salt = disclose(persistentHash<[Uint<64>, Uint<64>]>([n, m]));', { protection: 'hash', secretBits: 256, sources: ['param:n'] })));
  t('GF-66 a hash that takes in another published value names nothing more', !/witness:nonce in add/.test(both('n: Uint<64>', 'const q = disclose(persistentHash<Bytes<32>>(nonce())); salt = disclose(persistentHash<[Bytes<32>, Uint<64>]>([q, n]));', { protection: 'hash', secretBits: 256, sources: ['param:n'], loc: { line: n0, col: 64 } })));
  t('GF-66 an older map: an input more in a helper that is called once', /param:m in put/.test(listed(reads(`circuit put(x: Uint<64>): [] {\n  out = disclose(x);\n}\nexport circuit add(n: Uint<64>, m: Uint<64>): [] { put((n + m) as Uint<64>); }`, [{ circuit: 'add', loc: { line: n0, col: 9 }, via: 'disclose', file: 'x.compact', snippet: '  out = disclose(x);', findings: [], protection: 'raw', secretBits: 64, sources: ['param:n'] }]))));
  t('GF-66 an argument that the circuit publishes by itself already isn\'t asked about again', !/param:a in add/.test(both('s1: Uint<64>, a: Uint<64>', 'const q = disclose(a); out = disclose(s1 * 1000 + a) as Uint<64>;', { protection: 'raw', secretBits: 64, sources: ['param:s1'], loc: { line: n0, col: 30 } })));
  t('GF-66 a yes/no that has to be yes is in the note, with its line (GF-N14)', /`bit\(\)`/.test(n14(reads('export circuit add(): [] { assert(bit(), "no"); }'))));
  t('GF-66 more than 400 names in a row are said to be too much, never passed', /too large/.test(listed(reads(`export circuit add(): [] { const a0 = amount(); ${Array.from({ length: 450 }, (_, i) => `const a${i + 1} = a${i};`).join(' ')} assert(a450 == out, "no"); }`))));
  const slots = (before, after) => listed(reads(`export circuit add(s1: Uint<8>, s2: Uint<8>): [] {\n  const r = nonce();\n  ${before}\n  ${after}\n${['s1', 's2'].map((x, i) => `  ${i ? 'salt' : 'seal'} = disclose(persistentCommit<Uint<64>>(${i ? 'price' : 'amount'}(), persistentHash<[Field, Bytes<32>]>([${x} as Field, r])));`).join('\n')}\n}`)), apart = 'assert(s1 != s2, "two slots");', out1 = 'if (disclose(s1 == 0)) { return; }';
  t('GF-68 two slots that an assert keeps apart, and a way out after it', !/GF-S04 opening/.test(slots(apart, out1)));
  t('GF-68 two slots, and a way out before the assert', /GF-S04 opening/.test(slots(out1, apart)));
  const orThrown = (f) => { try { return f(); } catch (e) { return `threw ${e.name}`; } };
  const nest = (k) => orThrown(() => listed(reads(`${Array.from({ length: k }, (_, i) => `circuit h${i}(a: Uint<64>): Uint<64> { return ${i ? `h${i - 1}(a)` : 'a'}; }`).join('\n')}\nexport circuit add(): [] { assert(h${k - 1}(amount()) == out, "no"); }`)));
  t('GF-66 30 helpers, one in the next, are followed', /witness:amount compared/.test(nest(30)));
  t('GF-66 45 helpers, one in the next, are said to be too much', /too large/.test(nest(45)));
  t('GF-66 3,000 helpers, one in the next, are said to be too much, and nothing breaks', /too large/.test(nest(3000)));
  t('GF-66 200 names in a row are followed', /witness:amount compared in add/.test(listed(reads(`export circuit add(): [] { const a0 = amount(); ${Array.from({ length: 200 }, (_, i) => `const a${i + 1} = a${i};`).join(' ')} assert(a200 == out, "no"); }`))));
  // One seal or two in one circuit, and what the finding says. 
  const sealOf = (v, o) => `notes.pushFront(persistentCommit<Uint<64>>(${v}, ${o}));`, hashOf = (...x) => `persistentHash<Field>([${x}])`, turns3 = (x) => `const n = nonce(); const m = many(); const ks = four(); for (const i of 0..3) { ${x} }`;
  const findings = (body, more = '') => go({ code: { 'x.compact': `${base}witness many(): Vector<3, Uint<64>>;\nwitness four(): Vector<4, Bytes<32>>;\nexport ledger flag: Boolean;\n${more}export circuit add(): [] { ${body} }` }, map: [] }).findings.filter((f) => /^GF-S0[34]$/.test(f.code)).map((f) => `${f.code} ${f.why}`).join(' ;; ');
  for (const [name, body, want, more] of [
    ['a fixed opening is named as fixed', sealOf('amount()', 'pad(32, "x")'), /^GF-S03 .*its opening is fixed in the code/], ['a public opening is named as public', sealOf('amount()', 'salt'), /^GF-S03 .*its opening is public/],
    ['a compared opening is named as compared', `const o = nonce(); assert(o == salt, "x"); ${sealOf('amount()', 'o')}`, /^GF-S04 .*the contract compares its opening/],
    ['a hash of two amounts takes in too few values', sealOf('amount()', hashOf('amount()', 'amount2()')), /^GF-S04 .*too few values/], ['a loop where only one side of a choice changes', turns3(sealOf('m[i]', 'flag ? ks[i] : n')), /every turn of a loop/],
    ['an amount asked again on every turn is no new opening', turns3(sealOf('m[i]', hashOf('n', 'amount()'))), /every turn of a loop/], ['a choice that can take one key on two turns', turns3(sealOf('m[i]', 'i == 0 ? ks[i + 1] : ks[i]')), /every turn of a loop/],
    ['one place of a list of amounts under two places of a list of openings', turns3(sealOf('m[i]', 'ks[i + 1]') + sealOf('m[i]', 'ks[3 - i]')), /seals another value too/],
    ['a counter moved inside a module, under another name, is moved', turns3(`M_tick(); ${sealOf('m[i]', hashOf('n', 'M_turn'))}`), /^$/, 'module M { export ledger turn: Counter; export circuit tick(): [] { turn.increment(1); } }\nimport M prefix M_;\n'],
    ['a sum with a secret in it that stays, beside a list', turns3(sealOf('m[i]', 'persistentHash<[Field, Bytes<32>]>([wide() + 1, ks[i]])').replace('wide()', 'w')).replace('const n', 'const w = wide(); const n'), /every turn of a loop/],
  ]) t(`GF-68 ${name}`, want.test(findings(body, more).split(' ;; ').filter((x) => !/not in the map|lists no/.test(x)).join()));
  t('GF-66 700 seals in one circuit are said to be too much, never passed', /GF-S04 code \| x\.compact: too large/.test(listed(reads(`export circuit add(): [] { const n = nonce(); ${Array.from({ length: 700 }, (_, i) => sealOf('amount()', hashOf('n', i))).join(' ')} }`))));
  t('GF-66 assert(!choice) isn\'t noted as one that has to be yes', !/bit\(\)/.test(n14(reads('export circuit add(): [] { assert(!bit(), "no"); }'))));
  t('GF-66 an argument of another circuit that has the same name is another value', !/compared/.test(listed(reads('export circuit a1(p: Uint<64>): [] { out = disclose(p + 5) as Uint<64>; }\nexport circuit add(p: Uint<64>): [] { assert(amount() == p, "x"); }'))));
  // An older map whose changed line reads the same: what it says of the inputs, a hash or a yes/no has to fit the code.
  {
    const body = (x) => `export circuit add(): [] {\n  const a = amount();\n  const k = nonce();\n${x}\n}`, line = base.split('\n').length + 4;
    const stale = (x, last, what) => listed(reads(body(`${x}\n${last}`), [{ circuit: 'add', loc: { line, col: last.indexOf('disclose') + 1 }, via: 'disclose', file: 'x.compact', snippet: last, findings: [], ...what }]));
    const H = 'const h = persistentHash<[Bytes<32>, Uint<64>]>([k, a]);', salt = '  salt = disclose(h);', hash = { protection: 'hash', sources: ['witness:amount', 'witness:nonce'] }, out_ = '  out = disclose(p);';
    t('GF-66 an older map: the hash is still there → no word about another text', !/another text/.test(stale(H, salt, hash)));
    t('GF-66 an older map: the hash became the amount itself → GF-S04', /another text/.test(stale('const h = (a as Field) as Bytes<32>;', salt, { ...hash, sources: ['witness:amount'] })));
    t('GF-66 an older map: the hash lost its secret → GF-S04', /another text/.test(stale('const h = persistentHash<[Bytes<32>, Uint<64>]>([pad(32, "k"), a]);', salt, hash)));
    t('GF-66 an older map: the yes/no became the amount → GF-S04', /another text/.test(stale('const p = a;', out_, { protection: 'raw', secretBits: 1, sources: ['witness:amount'] })) && !/another text/.test(stale('const p = a;', out_, { protection: 'raw', secretBits: 64, sources: ['witness:amount'] })));
    t('GF-66 an older map: one more witness goes in → GF-S04 that names it', /x\.compact: witness:amount2 in add/.test(stale('const p = (a + amount2()) as Uint<64>;', out_, { protection: 'raw', secretBits: 64, sources: ['witness:amount'] })) && !/amount2/.test(stale('const p = a;', out_, { protection: 'raw', secretBits: 64, sources: ['witness:amount'] })));
  }
  t('GF-66 a contract too large to follow to the end → GF-S04, also when it seals nothing, in under 20 seconds', (() => { const t0 = Date.now(), turn = Array.from({ length: 120 }, (_, i) => `assert(m[i * 70 + j + ${i}] < 5, "no");`).join(' '); const l = listed(reads(`witness much(): Vector<9000, Uint<64>>;\nexport circuit add(): [] { const m = much(); for (const i of 0..70) { for (const j of 0..70) { ${turn} } } }`)); return /x\.compact: too large/.test(l) && Date.now() - t0 < 20000; })());
  t('GF-66 a value that is used again and again is worked out once: 24 sums, each of the one before twice, are followed to the end', (() => { const l = listed(reads(`export circuit add(): [] { const a0 = amount(); ${Array.from({ length: 24 }, (_, i) => `const a${i + 1} = a${i} + a${i};`).join(' ')} out = disclose(a24) as Uint<64>; }`)); return !/too large/.test(l) && /not in the map/.test(l); })());
  t('GF-66 one of several ways is a note, also when it is an "=="', (() => { const r = reads('export circuit add(): [] { const a = amount(); assert(a == 5 || a == 6, "no"); }'); return !/compared/.test(listed(r)) && /`a == 5`/.test(n14(r)); })());
  t('GF-68 a commitment before a comma is judged too', /GF-S03 \| x\.compact: opening pad\(32, 'x'\) in add/.test(listed(reads('circuit put(x: Bytes<32>): [] { notes.pushFront(x); }\nexport circuit add(): [] { put(persistentCommit<Uint<64>>(amount(), pad(32, "x"))), put(nonce()); }'))));
  t('GF-68 two types with one name in reach: neither is believed', /GF-S04 opening/.test(listed(reads('module A { export type T = Bytes<32>; }\nmodule B { export type T = Uint<8>; }\nimport A;\nimport B;\nwitness w(): T;\nexport circuit add(): [] { notes.pushFront(persistentCommit<Uint<64>>(amount(), w())); }'))));
  t('GF-68 a module\'s own persistentHash is its own, also when the file imports the library\'s by name', /GF-S03 \| y\.compact: opening M_k\(\) in add/.test(got(go({ code: { 'y.compact': 'import { persistentHash, persistentCommit, pad } from CompactStandardLibrary;\nexport ledger s: Bytes<32>;\nwitness amount(): Uint<64>;\nwitness nonce(): Bytes<32>;\nmodule M { circuit persistentHash(x: Bytes<32>): Bytes<32> { return pad(32, "x"); } export circuit k(): Bytes<32> { return persistentHash(nonce()); } }\nimport M prefix M_;\nexport circuit add(): [] { s = persistentCommit<Uint<64>>(amount(), M_k()); }' }, map: [] })).join()));
  t('GF-65 a helper from an imported file keeps its finding beside a weak opening on the same line', (() => { const l = listed(go({ code: { 'x.compact': `${base}import "Lib" prefix L_;\nexport circuit add(): [] {\n  L_put(persistentCommit<Uint<64>>(amount(), pad(32, "x")));\n}` }, map: [{ circuit: 'add', via: 'disclose', protection: 'commit', findings: ['MS004'], sources: ['witness:amount'], file: 'x.compact', loc: { line: base.split('\n').length + 2, col: 3 }, snippet: '  L_put(persistentCommit<Uint<64>>(amount(), pad(32, "x")));' }] })); return /witness:amount \(imported helper\) in add/.test(l) && /opening pad\(32, 'x'\) in add/.test(l); })());
  const shows = (what, by) => reads(`export circuit add(): [] {\n  const x = ${what};\n  out = disclose(x);\n}`, [{ circuit: 'add', via: 'disclose', protection: 'raw', sources: [by], secretBits: 64, file: 'x.compact', loc: { line: base.split('\n').length + 2, col: 9 }, snippet: '  out = disclose(x);' }]);
  t('GF-66 a map whose line is the same but whose input isn\'t is an old map', !/another text/.test(listed(shows('amount()', 'witness:amount'))) && /x\.compact: another text/.test(listed(shows('amount2()', 'witness:amount'))));
  t('GF-65 more inputs in the code than in the map: the finding keeps its name and says so', (() => { const f = shows('amount() + amount2()', 'witness:amount').findings.find((x) => x.code === 'GF-S03'); return f.about === 'x.compact: witness:amount (64-bit) in add' && /In the code more goes in there: .*witness:amount2/.test(f.why); })());
  const field = (f) => reads(`export circuit add(): [] {\n  const m = mine();\n  salt = disclose(m.${f});\n  notes.pushFront(persistentCommit<Uint<64>>(m.amount, m.nonce));\n}`, [{ circuit: 'add', via: 'disclose', protection: 'raw', sources: ['witness:mine'], file: 'x.compact', loc: { line: base.split('\n').length + 2, col: 10 }, snippet: `  salt = disclose(m.${f});` }]);
  t('GF-65 a published opening is named with its field; another field of that struct is no opening', /witness:mine\.nonce \(an opening\) in add/.test(listed(field('nonce'))) && /x\.compact: witness:mine in add/.test(listed(field('amount'))) && !/an opening/.test(listed(field('amount'))));
  t('GF-66 the caller\'s own key: quiet when the settings say holders are named, GF-S04 when they don\'t', /own key/.test(got(go(one('own-key-hash'))).join()) && !/own key/.test(got(go(one('own-key-hash'), { ids: 'named' })).join()));
  // On the command line: a file or a folder, more than once.
  const dir = path.join(TMP, 'contract'), lib = one('lib-honest'), design = tmp('d-seals.json', JSON.stringify(file.design)), mapFile = tmp('m-lib.json', JSON.stringify(M(lib.map)));
  fs.mkdirSync(path.join(dir, 'c', 'node_modules'), { recursive: true });
  for (const [n, text] of Object.entries(lib.code)) fs.writeFileSync(path.join(dir, 'c', n), text);
  fs.writeFileSync(path.join(dir, 'c', 'node_modules', 'x.compact'), 'not compact');
  fs.writeFileSync(path.join(dir, 'c', 'notes.txt'), 'x');
  const L = (...more) => cli([design, '--shield', mapFile, ...more]);
  t('GF-66 --contract takes a folder (node_modules and other files left out)', L('--contract', path.join(dir, 'c')).status === 0);
  t('GF-66 --contract takes files, more than once', L('--contract', path.join(dir, 'c', 'lib-honest.compact'), '--contract', path.join(dir, 'c', 'Lib.compact')).status === 0);
  t('GF-66 --contract with the imported file left out → exit 1', L('--contract', path.join(dir, 'c', 'lib-honest.compact')).status === 1);
  t('GF-26 --contract without a path, with a path that isn\'t there, with another kind of file, or without --shield → exit 2', [L('--contract'), L('--contract', path.join(dir, 'none')), L('--contract', path.join(dir, 'c', 'notes.txt')), cli([design, '--contract', path.join(dir, 'c')])].every((x) => x.status === 2));
  const bad_ = tmp('m-bad.json', JSON.stringify(M(one('opening-on-ledger').map)));
  t('GF-26 two --shield files → exit 2, in either order: neither is dropped', [[bad_, mapFile], [mapFile, bad_]].every(([a, b]) => { const x = cli([design, '--shield', a, '--shield', b]); return x.status === 2 && /give one map/.test(x.stderr); }));
}

// covers: GF-12@8ae732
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
  // A contract that publishes nothing private, with its (empty) map.
  const quiet = tmp('quiet.compact', 'import CompactStandardLibrary;\nexport ledger n: Counter;\nexport circuit tick(): [] { n.increment(1); }\n'), clean = tmp('s2.json', JSON.stringify(map([])));
  t('GF-12 a clean map with its code passes; the map alone does not', cli([path.join(EXAMPLES, 'savings-circle.json'), '--shield', clean, '--contract', quiet]).status === 0 && cli([path.join(EXAMPLES, 'savings-circle.json'), '--shield', clean]).status === 1);
}

// covers: GF-13@823a7d, GF-67@22193b
{
  const card = (fields, circuits, accepted = '- Timing is public.') => `# SPEC — Test\n\n## Public ledger fields\n\n| Field | Type | Written by | Why public |\n|---|---|---|---|\n${fields}\n\n## Circuits\n\n| Circuit | Caller | Args | Effect | Asserts |\n|---|---|---|---|---|\n${circuits}\n\n## Accepted leaks\n\n${accepted}\n`;
  const C = (text) => gf.check(text);
  const deposit = '| `deposit` | anyone | `amount: Uint<64>` | adds to the stock | — |';
  t('GF-13 Counter written from a number → L07', has(C(card('| `stock` | `Counter` | `deposit` | shown |', deposit)), 'GF-L07', 'leak'));
  t('GF-13 Counter written with no number → no L07', !has(C(card('| `calls` | `Counter` | `ping` | shown |', '| `ping` | anyone | — | increments `calls` | — |')), 'GF-L07'));
  t('GF-13 Map of numbers written from a number → L07', has(C(card('| `balances` | `Map<Bytes<32>, Uint<64>>` | `deposit` | shown |', deposit)), 'GF-L07'));
  t('GF-13 Map of Opaque (contains "Uint" in a string) → no L07', !has(C(card('| `blobs` | `Map<Bytes<32>, Opaque<"Uint8Array">>` | `deposit` | shown |', deposit)), 'GF-L07'));
  t('GF-13 running total written from a number → L01', has(C(card('| `totalRaised` | `Uint<64>` | `deposit` | shown |', deposit)), 'GF-L01'));
  for (const [type, kind, sealed] of [['Map<Bytes<32>, Field>', 'map', true], ['List<Field>', 'List', true], ['Set<Field>', 'Set', true], ['Vector<3, Field>', 'Vector', true], ['Map<Bytes<32>, Uint<64>>', '', false], ['Map<Field, Uint<64>>', '', false], ['List<Uint<64>>', '', false]]) {
    const f = C(card(`| \`seals\` | \`${type}\` | \`seal\` | sealed amounts |`, '| `seal` | anyone | `n: Uint<64>` | stores it | — |')).findings.find((x) => x.code === 'GF-L07');
    t(`GF-13 a ${type} from a number argument: a LEAK${sealed ? ' that says it can be a commitment' : ', with no word of a commitment'}`, !!f && f.severity === 'leak' && /amount or a commitment to one/.test(f.what) === sealed && (!sealed || f.why.includes(`public ${kind} of Fields`)));
  }
  t('GF-13 a map of Bytes<32> commitments is quiet; its Field twin is accepted once the card names it', !has(C(card('| `seals` | `Map<Bytes<32>, Bytes<32>>` | `seal` | sealed |', '| `seal` | anyone | `n: Uint<64>` | stores it | — |')), 'GF-L07') && C(card('| `seals` | `Map<Bytes<32>, Field>` | `seal` | sealed |', '| `seal` | anyone | `n: Uint<64>` | stores it | — |', '- `seals` holds transientCommit values, not amounts.')).findings.find((x) => x.code === 'GF-L07')?.accepted !== undefined);
  t('GF-13 coin-holding field written from a coin → L07', has(C(card('| `pot` | `Map<Bytes<32>, QualifiedShieldedCoinInfo>` | `tip` | spend later |', '| `tip` | anyone | `coin: ShieldedCoinInfo` | stores it | — |')), 'GF-L07'));
  const both = '| `deposit` | anyone | `amount: Uint<64>` | adds | — |\n| `withdraw` | owner | `amount: Uint<64>` | removes | — |';
  t('GF-13 add and remove circuits → L06', has(C(card('| `owner` | `Bytes<32>` | constructor | auth |', both)), 'GF-L06', 'narrows'));
  t('GF-13 add circuits only → no L06', !has(C(card('| `owner` | `Bytes<32>` | constructor | auth |', '| `deposit` | anyone | `amount: Uint<64>` | adds | — |\n| `topUp` | anyone | `amount: Uint<64>` | adds | — |')), 'GF-L06'));
  const pair = (x, y) => has(C(card('| `owner` | `Bytes<32>` | constructor | auth |', [x, y].filter(Boolean).map((n) => `| \`${n}\` | anyone | \`amount: Uint<64>\` | changes it | — |`).join('\n'))), 'GF-L06');
  for (const [x, y] of [['deposit', 'withdrawFunds'], ['addFunds', 'withdrawFunds'], ['deposit', 'withdrawDeposit'], ['tip', 'claimTip'], ['save', 'withdraw'], ['save', 'takeBack'], ['deposit', 'reclaim'], ['stake', 'unstake'], ['deposit', 'fundsWithdraw']]) t(`GF-13 "${x}" and "${y}" are an add and a remove`, pair(x, y));
  for (const [x, y] of [['withdrawFunds', 'claimTip'], ['depositOrWithdraw', ''], ['removeAddress', 'withdraw']]) t(`GF-13 "${x}" and "${y}" are no pair`, !pair(x, y));
  t('GF-13 "transferOwnership" is not a remove', !has(C(card('| `owner` | `Bytes<32>` | constructor | auth |', deposit + '\n| `transferOwnership` | owner | `pk: Bytes<32>` | sets owner | — |')), 'GF-L06'));
  t('GF-13 "payout" is a remove, not an add', has(C(card('| `owner` | `Bytes<32>` | constructor | auth |', deposit + '\n| `payout` | owner | — | pays | — |')), 'GF-L06'));
  t('GF-13 "withdraw_all" is a remove', has(C(card('| `owner` | `Bytes<32>` | constructor | auth |', deposit + '\n| `withdraw_all` | owner | — | empties | — |')), 'GF-L06'));
  t('GF-13 Accepted leaks naming both circuits → accepted', C(card('| `owner` | `Bytes<32>` | constructor | auth |', both, '- When `deposit` and `withdraw` calls happen is public.')).exit === 0);
  t('GF-13 naming only one of them → still open', C(card('| `owner` | `Bytes<32>` | constructor | auth |', both, '- Deposits are public.')).exit === 1);
  t('GF-13 "potential" does not name `pot`', has(C(card('| `pot` | `Counter` | `deposit` | shown |', deposit, '- No potential leaks beyond timing.')), 'GF-L07'));
  t('GF-13 "summary" does not name `sum`', has(C(card('| `sum` | `Counter` | `deposit` | shown |', deposit, '- See the summary.')), 'GF-L07'));
  t('GF-13 "withdrawals" names `withdraw`, "deposits" names `deposit`', C(card('| `owner` | `Bytes<32>` | constructor | auth |', both, '- The timing of deposits and withdrawals is public.')).exit === 0);
  t('GF-13 a Counter moved by a circuit with no number → a LIMIT (GF-L19), not a pass', C(card('| `pot` | `Counter` | `tip` | shown |', '| `tip` | anyone | `d: Deposit` | adds | — |')).findings.some((f) => f.code === 'GF-L19' && f.severity === 'limit'));
  t('GF-13 "pot-luck" does not name `pot`', has(C(card('| `pot` | `Counter` | `deposit` | shown |', deposit, '- A pot-luck of leaks.')), 'GF-L07'));
  t('GF-13 a plain number field written from a number → a LIMIT (GF-L19), not a pass', C(card('| `highestBid` | `Uint<64>` | `bid` | shown |', '| `bid` | anyone | `amount: Uint<64>` | sets it | — |')).findings.some((f) => f.code === 'GF-L19'));
  t('GF-13 "Written by" without backticks still counts', has(C(card('| `stock` | `Counter` | deposit, withdraw | shown |', deposit)), 'GF-L07'));
  t('GF-13 a 2-letter name in prose does not accept', has(C(card('| `no` | `Counter` | `deposit` | shown |', deposit, '- There is no secret here.')), 'GF-L07'));
  t('GF-13 a 2-letter name in backticks accepts', !has(C(card('| `no` | `Counter` | `deposit` | shown |', deposit, '- `no` shows each amount.')), 'GF-L07'));
  const order = (a, b) => { try { C(`# S\n\n## Public ledger fields\n\n${a}\n\n## Circuits\n\n${b}\n\n## Accepted leaks\n\n- None.\n`); return ''; } catch (x) { return x.message; } };
  const F0 = '| Field | Type | Written by | Why |\n|---|---|---|---|\n| `m` | `Map<Bytes<32>, Uint<64>>` | `add` | x |', C0 = '| Circuit | Caller | Args | Effect |\n|---|---|---|---|\n| `add` | anyone | `n: Uint<64>` | adds |';
  t('GF-13 the example card passes, and without its Accepted leaks it doesn\'t', (() => { const c = fs.readFileSync(path.join(EXAMPLES, 'SPEC-shared-shelf.md'), 'utf8'), bare = tmp('bare-card.md', c.slice(0, c.indexOf('## Accepted leaks')) + '## Accepted leaks\n\nNone.\n'); return cli([path.join(EXAMPLES, 'SPEC-shared-shelf.md')]).status === 0 && cli([bare]).status === 1; })());
  // covers: GF-69@8b12d4
  // What a card doesn't say is no pass (GF-L19): the outside review's ways for a public total to get through.
  const said = (field, circuit, acc) => { const x = C(card(field, circuit, acc)); return `${x.exit} ${x.findings.filter((f) => f.severity !== 'note' && !f.accepted).map((f) => f.code).join()}`; };
  const T = (type = 'Uint<64>', name = 'total', why = 'shown') => `| \`${name}\` | \`${type}\` | \`deposit\` | ${why} |`, D = (args, effect = 'adds') => `| \`deposit\` | anyone | ${args} | ${effect} | — |`;
  for (const [name, f, c, want] of [
    ['a number argument', T(), D('`amount: Uint<64>`'), '1 GF-L01'], ['a coin', T('Uint<128>'), D('`coin: ShieldedCoinInfo`', 'adds coin.value to total'), '1 GF-L01'],
    ['its type in backticks of its own', T(), D('`amount` (`Uint<64>`)'), '1 GF-L01'], ['a tuple', T(), D('`d: [Uint<64>, Bytes<32>]`'), '1 GF-L01'],
    ['a witness', T(), D('none', 'adds the witness amount to total'), '1 GF-L19'], ['a struct', T(), D('`d: Deposit`', 'adds d.amount'), '1 GF-L19'],
    ['a public coin', T('Uint<128>'), D('`color: Bytes<32>`', 'receiveUnshielded of the witness amount'), '1 GF-L19'], ['a name that isn\'t a total', T('Uint<64>', 'treasury'), D('`amount: Uint<64>`'), '1 GF-L19'],
    ['a tree of numbers', T('MerkleTree<10, Uint<64>>', 'amounts'), D('`amount: Uint<64>`'), '1 GF-L07'], ['a map filled from a witness', T('Map<Bytes<32>, Uint<64>>', 'balances'), D('`who: Bytes<32>`', 'writes the witness amount'), '1 GF-L19'],
    ['a coin from a witness', T('QualifiedShieldedCoinInfo', 'pot'), D('none'), '1 GF-L07'], ['a counter moved by a witness', T('Counter', 'paid'), D('none', 'increments paid by the amount'), '1 GF-L19'],
    ['a counter that "increments" a total', T('Counter'), D('none', 'increments total'), '1 GF-L19'], ['a struct field nobody explains', T('Book', 'books'), D('none'), '1 GF-L19'],
    ['a struct field that gets a number', T('Entry', 'scores', 'everyone can see it'), D('`score: Uint<64>`'), '1 GF-L19'], ['a field with no type', '| `x` |  | `deposit` | shown |', D('none'), '1 GF-L19'],
    ['a count with "total" in its name', T('Uint<64>', 'totalCount'), D('`n: Uint<64>`'), '1 GF-L01'],
    ['a deadline', T('Uint<64>', 'closeAt'), D('`closeAt: Uint<64>`', 'sets it'), '0 '], ['a count by one', T('Counter', 'entries'), D('`who: Bytes<32>`', 'increments `entries`'), '0 '],
    ['a number the last column explains', T('Uint<64>', 'latest', 'which round is the latest'), D('none'), '0 '], ['a struct the last column explains', T('Round', 'games', 'dates and the one answer'), D('`closeAt: Uint<64>`'), '0 '],
    ['a hash', T('Bytes<32>', 'seal'), D('`c: Bytes<32>`'), '0 '], ['a number only the constructor sets', '| `terms` | `Terms`, sealed | constructor | shown |', D('none'), '0 ']]) t(`GF-13 a card where the field gets ${name} → ${want}`, said(f, c) === want);
  // The outside read's ways past the first fix, and honest cards beside them.
  const by = (cell, type = 'Uint<64>', name = 'held', why = 'shown') => `| \`${name}\` | \`${type}\` | ${cell} | ${why} |`, N = D('`amount: Uint<64>`');
  for (const cell of ['every deposit made', 'members', 'any circuit', '', '-', '`topUp`', 'constructor, topUp']) t(`GF-13 "Written by" that says "${cell}" and names no circuit → GF-L19`, /^1 GF-L(19|01|07)$/.test(said(by(cell), N)));
  for (const cell of ['constructor', 'the constructor, once', 'constructor (never changes)', '`constructor`', 'only at deploy']) t(`GF-13 "Written by" that says "${cell}" is the setup`, said(by(cell), N) === '0 ');
  t('GF-13 a hash whose writer isn\'t in the table is quiet: no number can be in it', said(by('`topUp`', 'Bytes<32>'), N) === '0 ');
  for (const [name, f, c, want] of [
    ['a map called startingChips', T('Map<Bytes<32>, Uint<32>>', 'startingChips'), D('`chips: Uint<32>`'), '1 GF-L07'], ['lastRound from chips', T('Uint<64>', 'lastRound'), D('`chips: Uint<32>`'), '1 GF-L19'],
    ['how many sacks', T('Uint<64>', 'shelf', 'How many sacks are on the shelf'), D('none'), '1 GF-L19'], ['potAtRound', T('Uint<64>', 'potAtRound'), D('none'), '1 GF-L19'], ['a cash word', T('Uint<64>', 'countedCash'), D('none'), '1 GF-L19'],
    ['a weight in a vote count', T('Counter', 'voteCount'), D('`weight: Uint<16>`', 'increments `voteCount`'), '1 GF-L07'], ['a vote count that says by 1', T('Counter', 'voteCount'), D('`weight: Uint<16>`', 'increments `voteCount` by 1'), '0 '],
    ['the next id beside a score', T('Counter', 'nextId'), D('`score: Uint<16>`', 'increments `nextId`'), '0 '], ['steps from a step count', T('Uint<64>', 'stepCount'), D('`steps: Uint<16>`'), '1 GF-L19'],
    ['1 or more', T('Counter', 'held'), D('none', 'adds 1 or more to `held`'), '1 GF-L19'], ['once per case', T('Counter', 'held'), D('none', 'increments `held` once per case'), '1 GF-L19'], ['once per vote', T('Counter', 'held'), D('none', 'increments `held` once per vote'), '0 '],
    ['another field\'s step', `${T('Counter', 'held')}\n${T('Counter', 'round')}`, D('none', 'increments `round`, moves `held`'), '1 GF-L19'], ['nothing about it', `${T('Counter', 'held')}\n${T('Counter', 'round')}`, D('none', 'increments `round`'), '1 GF-L19'],
    ['two fields in one step', `${T('Counter', 'held')}\n${T('Counter', 'round')}`, D('none', 'increments `round` and `held`'), '0 '], ['a quiet name that is added to', T('Counter', 'seats'), D('none', 'adds the witness number to `seats`'), '1 GF-L19'],
    ['a next number by one', T('Uint<32>', 'ticket'), D('none', 'adds 1'), '0 '], ['uint64', T('uint64', 'pot'), N, '1 GF-L01'], ['"number"', T('number', 'pot'), N, '1 GF-L01'], ['an argument called number', T('uint64', 'pot'), D('`number: Uint<64>`'), '1 GF-L01'],
    ['Bytes<8> with the amount', T('Bytes<8>', 'packed', 'the amount, packed'), N, '1 GF-L19'], ['Bytes<8> with a name', T('Bytes<8>', 'label', 'its label'), N, '0 '],
    ['&lt; in its type', T('Uint&lt;64&gt;', 'pot'), N, '1 GF-L01'], ['two words about a struct', T('Entry', 'entries', 'one line each'), D('none'), '1 GF-L19'], ['a struct that holds no amount', T('Entry', 'entries', 'names and dates, no amount'), D('none'), '0 '],
    ['a deadline its last column explains', T('Uint<64>', 'closeAt', 'when changes stop'), D('`t: Uint<64>`'), '0 '], ['a deadline nobody explains', T('Uint<64>', 'closeAt'), D('`t: Uint<64>`'), '1 GF-L19']]) t(`GF-13 a card with ${name} → ${want}`, said(f, c) === want);
  // The second look.
  for (const [name, f, c, want] of [
    ['the deployer as its writer: a person, not the setup', '| `pot` | `Uint<64>` | the deployer | what is in it |', D('`amount: Uint<64>`'), '1 GF-L19'],
    ['"constructor (then every member)"', '| `pot` | `Uint<64>` | constructor (then every member) | what is in it |', D('`amount: Uint<64>`'), '1 GF-L19'],
    ['a type u64', T('u64', 'pot'), D('`amount: u64`'), '1 GF-L01'], ['a type the card made up', T('amount', 'pot'), D('amount'), '1 GF-L19'],
    ['an amount as bytes', T('Bytes<32>', 'pot', 'the amount in the pot, as bytes'), D('`amount: Bytes<32>`'), '1 GF-L19'], ['a commitment to an amount', T('Bytes<32>', 'pot', 'a commitment to the amount'), D('`c: Bytes<32>`'), '0 '],
    ['"increments `rice`, by the sacks"', T('Counter', 'rice'), D('none', 'increments `rice`, by the sacks in the witness'), '1 GF-L19'],
    ['a quiet name that a witness adds to', T('Uint<64>', 'caseCount', 'what is there now'), D('none', 'adds the cases the witness gives'), '1 GF-L19'],
    ['a list "without the total"', T('List<Entry>', 'entries', 'each deposit, without the total'), D('none', 'stores it'), '1 GF-L19'], ['"the outcome, with what everyone won"', T('List<Result>', 'results', 'the outcome of each hand, with what everyone won'), D('none', 'stores it'), '1 GF-L19'],
    ['rows "each with its hash"', T('List<Row>', 'rows', 'row by row, each with its hash'), D('none', 'stores it'), '1 GF-L19'], ['a name like shelfAt for a type of its own', T('List<Line>', 'shelfAt', 'what each person holds'), D('none', 'stores it'), '1 GF-L19'],
    ['"time and size of the last one"', T('Uint<64>', 'last', 'time and size of the last one'), D('none', 'writes it'), '1 GF-L19'], ['"which number of sacks"', T('Uint<64>', 'shelf', 'which number of sacks is there'), D('none', 'writes it'), '1 GF-L19'],
    ['a yes/no about a total', T('Boolean', 'goalMet', 'Whether the total reached the goal'), D('none', 'writes it'), '0 '], ['marks against a coin spent twice', T('Set<Bytes<32>>', 'spent', 'Markers, so a coin is spent once'), D('none', 'adds one'), '0 '],
    ['the root of a fund tree', T('MerkleTreeDigest', 'fundRoot', 'Root of the fund tree'), D('none', 'writes the root'), '0 '], ['a colour', T('Bytes<32>', 'coinColor', 'The coin the pot is in'), D('none', 'writes it'), '0 '], ['what money is for', T('Opaque<"string">', 'about', 'What the money is for'), D('none', 'writes it'), '0 '],
    ['bytes with the amount for each key', T('Bytes<32>', 'held', 'The amount in the pot, for each key'), D('none', 'writes it'), '1 GF-L19'],
    ['a value that goes into a field', T('List<Bytes<32>>', 'notes', 'Sealed'), D('none', 'adds `commitment` to `notes`'), '0 '], ['a field that is worked out from a value', T('List<Bytes<32>>', 'notes', 'Sealed'), D('none', 'updates `notes` from `amount`'), '0 '],
    ['what is taken from a field without a row', T('List<Bytes<32>>', 'notes', 'Sealed'), D('none', 'adds one to `notes`, takes it from `purse`'), '1 GF-L19'],
    ['the constructor alone, and a circuit that adds to it', T('Uint<64>', 'pot').replace('`deposit`', 'constructor'), D('`amount: Uint<64>`', 'adds amount to `pot`'), '1 GF-L19'], ['the constructor alone, and a circuit that adds until then', T('Uint<64>', 'closeAt', 'when it closes').replace('`deposit`', 'constructor'), D('none', 'adds a note until `closeAt`'), '0 '],
    ['a public number in a sentence elsewhere', T('List<Bytes<32>>', 'notes', 'Sealed'), `${D('none')}\n\n## Notes\n\n\`pot\` is a public \`Uint<64>\`.`, '1 GF-L19'], ['a number that is never public', T('List<Bytes<32>>', 'notes', 'Sealed'), `${D('none')}\n\n## Notes\n\n\`pot\` (\`Uint<64>\`) is never public.`, '0 '],
    ['a number under a heading on private data', T('List<Bytes<32>>', 'notes', 'Sealed'), `${D('none')}\n\n## Private state\n\n- \`pot\`: \`Uint<64>\`, stays off the public ledger`, '0 '],
    ['a second name in an Effect without a row', T('Bytes<32>', 'owner', 'who runs it'), D('none', 'writes `owner` and `pot`'), '1 GF-L19'], ['"goes up" without a row', T('Bytes<32>', 'owner', 'who runs it'), D('none', '`pot` goes up by the amount'), '1 GF-L19'], ['"+=" without a row', T('Bytes<32>', 'owner', 'who runs it'), D('none', '`pot` += n'), '1 GF-L19'],
    ...['Deposits `amount` into `pot`', 'Credits `amount` to `pot`', 'Inserts `amount` into `pot`', 'Keeps `amount` in `pot`', 'Seals `amount` and sums it in `pot`', 'Updates `owner`, `amount` and `pot`', 'Withdraws `amount` from `pot`', 'Deducts `amount` from `pot`', 'Bumps `pot` by `amount`'].map((x) => [`"${x}" without a row`, T('Bytes<32>', 'owner', 'who runs it'), D('`amount: Uint<64>`', x), '1 GF-L19']),
    ['an Effect that names a type of a field', T('Map<Uint<64>, ScoreEntry>', 'scores', 'one amount for each'), D('none', 'increments `scores` and inserts a `ScoreEntry` at the new id'), '1 GF-L19', 'scores'], ['an Effect with a limit in it', T('Bytes<32>', 'owner', 'who runs it'), D('none', 'writes `owner`, up to `cap` times'), '0 '],
    ...['Deposits `amount` into `held`', 'Credits `held` with `amount`', 'Withdraws `amount` from `held`'].map((x) => [`the constructor alone, and "${x}"`, T('Uint<64>', 'held').replace('`deposit`', 'constructor'), D('`amount: Uint<64>`', x), '1 GF-L19']),
    ['a Counter and a count of its own name', T('Counter', 'caseCount', 'needed'), D('`caseCount: Uint<16>`', 'increments `caseCount`'), '1 GF-L07'], ['the same, by 1', T('Counter', 'caseCount', 'needed'), D('`caseCount: Uint<16>`', 'increments `caseCount` by 1'), '0 '], ['a Counter beside an id', T('Counter', 'caseCount', 'needed'), D('`lotId: Uint<16>`', 'increments `caseCount`'), '0 '],
    ...[['bidCount', 'none'], ['bidCount', '`closeAt: Uint<64>`'], ['entries', '`closeAt: Uint<64>`'], ['feeRound', '`amount: Uint<64>`']].map(([f, x]) => [`a Counter ${f} by 1, args ${x}`, T('Counter', f, 'Entries so far'), D(x, `Increments \`${f}\` by 1`), '0 ']),
    ['a Counter bidCount without "by 1"', T('Counter', 'bidCount', 'Entries so far'), D('none', 'Increments `bidCount`'), '1 GF-L19'], ['a Counter by 1 for each case', T('Counter', 'bidCount', 'Entries so far'), D('none', 'Increments `bidCount` by 1 for each case'), '1 GF-L19'], ['a Counter entries by the bids', T('Counter', 'entries', 'Entries so far'), D('`n: Uint<64>`', 'Increments `entries` by `n`'), '1 GF-L07'],
    ['an Effect that only compares', T('Bytes<32>', 'owner', 'who runs it'), D('none', 'writes `owner` when `key` fits'), '0 '],
    ...['the amount is added to `held`', 'the amount goes into `held`', 'increases `held` by the amount', '`held` goes up by the amount', 'stores the amount in held'].map((x) => [`the constructor alone, and "${x}"`, T('Uint<64>', 'held').replace('`deposit`', 'constructor'), D('none', x), '1 GF-L19']),
    ['a public number beside one that is not', T('List<Bytes<32>>', 'notes', 'Sealed'), `${D('none')}\n\n## Notes\n\n\`pot\` is a public \`Uint<64>\`, \`n\` is never public.`, '1 GF-L19'], ['a public number under "Not private at all"', T('List<Bytes<32>>', 'notes', 'Sealed'), `${D('none')}\n\n## Not private at all\n\n\`pot\` is a public \`Uint<64>\`.`, '1 GF-L19'],
    ['a tree by its root', T('Bytes<32>', 'held', 'The root of the tree of amounts'), D('none', 'writes it'), '0 '],
    ['a total named after a round', T('Uint<64>', 'roundTotal'), D('none', 'writes it'), '1 GF-L19'], ['a pot named after a round', T('Uint<64>', 'potAtRound'), D('none', 'writes it'), '1 GF-L19'],
    ['a deadline that takes an amount', T('Uint<64>', 'closeAt'), D('`amount: Uint<64>`', 'writes it'), '1 GF-L19'], ['a Merkle path for an argument: no number', T('Map<Bytes<32>, Uint<64>>', 'names'), D('`path: MerkleTreePath<10, Field>`'), '1 GF-L19'], ['"no amount" beside a number argument', T('Entry', 'entries', 'names, no amount'), D('`amount: Uint<64>`'), '1 GF-L19'],
    ['the constructor as a row of its own', '| `terms` | `Uint<64>` | constructor | shown |', `${D('none')}\n| \`constructor\` | deployer | \`fee: Uint<64>\` | sets \`terms\` | — |`, '0 '],
    ['an effect on a field without a row', T('List<Bytes<32>>', 'notes', 'commitments'), D('`amount: Uint<64>`', 'stores one and adds amount to `pot`'), '1 GF-L19'],
  ]) t(`GF-13 a card with ${name} → ${want}`, said(f, c) === want);
  t('GF-39 a table of fields under a heading of its own is reported, whatever its last header', /Ledger field . Type/.test(C(`${card(T('List<Bytes<32>>', 'notes', 'commitments'), D('none', 'stores one'))}\n\n## Other public fields\n\n| Ledger field | Type | Set by |\n|---|---|---|\n| \`pot\` | \`Uint<64>\` | add |\n`).findings.filter((f) => f.code === 'GF-L19').map((f) => f.what).join()));
  t('GF-39 "- `pot`: `Uint<64>`, public" in a section of its own is reported', /pot/.test(C(`${card(T('List<Bytes<32>>', 'notes', 'commitments'), D('none', 'stores one'))}\n\n## Also public\n\n- \`pot\`: \`Uint<64>\`, the total, written by add\n`).findings.filter((f) => f.code === 'GF-L19').map((f) => f.what).join()));
  t('GF-13 a small Bytes the card calls an amount: the finding says why', /small enough to hold an amount/.test(C(card(T('Bytes<8>', 'packed', 'the amount, packed'), N)).findings.map((f) => f.what).join()));
  t('GF-13 an argument called "number" that is no number is none', said(T('Map<Bytes<32>, Uint<64>>', 'names'), D('`number: Bytes<32>`')) === '1 GF-L19');
  for (const [name, line] of [['a quote', '> | `pot` | `Uint<64>` | `deposit` | x |'], ['a list', '- `pot`: `Uint<64>`, written by `deposit`'], ['plain text', 'Also `pot` (`Uint<64>`), written by `deposit`.'], ['HTML', '<table><tr><td>pot</td><td>Uint&lt;64&gt;</td></tr></table>'], ['a row after a blank line without outer pipes', '`pot` | `Uint<64>` | `deposit` | x']]) t(`GF-39 a field in ${name} → GF-L19`, said(`| \`owner\` | \`Bytes<32>\` | constructor | x |\n\n${line}`, N) === '1 GF-L19');
  t('GF-39 a line about a field the table has is no news', said(`${by('constructor')}\n\n\`held\` is a \`Uint<64>\` that never changes.`, N) === '0 ');
  t('GF-39 a table of fields under another heading → GF-L19, once', said(by('constructor'), N, `- Timing is public.\n\n## More public fields\n\n| Field | Type | Written by | Why public |\n|---|---|---|---|\n${T()}`) === '1 GF-L19');
  t('GF-13 GF-L19 is accepted once the card names the field and says what it is', said(T('Book', 'books'), D('none'), '- `books` holds a name and a date.') === '0 ');
  // GitHub reads a row without its outer pipes, and "\\|" as a pipe in a cell.
  const leakRow = '| `deposits` | `Map<Bytes<32>, Uint<64>>` | `deposit` | x |', own_ = '| `owner` | `Bytes<32>` | constructor | x |', num = D('`amount: Uint<64>`');
  t('GF-39 rows without the leading "|", or without both, are read', [leakRow.slice(2), leakRow.slice(2, -2), leakRow.slice(0, -2)].every((x) => said(`${own_}\n${x}`, num) === '1 GF-L07'));
  t('GF-39 a whole table without outer pipes is read', (() => { const bare = (h, n, x) => `${h}\n${n}\n${x}`; return order(bare('Field | Type | Written by | Why', '--- | --- | --- | ---', '`m` | `Map<Bytes<32>, Uint<64>>` | `add` | x'), bare('Circuit | Caller | Args | Effect', '--- | --- | --- | ---', '`add` | anyone | `n: Uint<64>` | adds')) === ''; })());
  t('GF-39 a row after a line of text in the same paragraph is read', said(`${own_}\nand also\n${leakRow.slice(2)}`, num) === '1 GF-L07');
  t('GF-39 "\\|" inside a cell doesn\'t shift the columns', said(leakRow, '| `deposit` | owner \\| member | `amount: Uint<64>` | x | x |') === '1 GF-L07');
  t('GF-39 a "|" in a line of prose is not a table', said(`${own_}\n\nThe answer is \`met | notMet\`.`, num) === '0 ');
  t('GF-67 the usual order is read', order(F0, C0) === '');
  const swap = (h) => F0 && order(F0, `| Circuit | ${h} | Caller | Effect |\n|---|---|---|---|\n| \`add\` | \`n: Uint<64>\` | anyone | adds |`), third = (h) => order(F0, C0.replace('Args', h));
  for (const h of ['Args', '**Args**', 'Args (public)', 'Input args', 'Signature', 'Takes']) t(`GF-67 "${h}" second → refused`, /doesn't fit/.test(swap(h)));
  for (const h of ['Args', '**Args**', '`Arguments`', 'Args (public)', 'Param types', 'Inputs']) t(`GF-67 "${h}" third → read`, third(h) === '');
  for (const [name, a, b] of [['Caller and Circuit swapped', F0, '| Caller | Circuit | Args | Effect |\n|---|---|---|---|\n| anyone | `add` | `n: Uint<64>` | adds |'], ['a note before Field', '| Why | Type | Written by | Field |\n|---|---|---|---|\n| x | `Map<Bytes<32>, Uint<64>>` | `add` | `m` |', C0], ['a contract name before the circuit', F0, '| Contract name | Circuit | Args |\n|---|---|---|\n| C | `add` | `n: Uint<64>` |'], ['a later table headed Method, Args, Caller', F0, `${C0}\n\n| Method | Args | Caller |\n|---|---|---|\n| \`put\` | \`n: Uint<64>\` | anyone |`], ['a later table headed Entry point, Args', F0, `${C0}\n\n| Entry point | Args |\n|---|---|\n| \`put\` | \`n: Uint<64>\` |`], ['a later table headed State variable, Written by, Type', `${F0}\n\n| State variable | Written by | Type |\n|---|---|---|\n| \`k\` | \`add\` | \`Map<Bytes<32>, Uint<64>>\` |`, C0], ['a contract name before a Name column', F0, '| Contract name | Name | Args |\n|---|---|---|\n| C | `add` | `n: Uint<64>` |'], ...['Name', 'Ledger', 'State', 'Variable', 'Field'].map((h) => [`a contract name before a ${h} column of fields`, `| Contract name | Type | Written by | ${h} |\n|---|---|---|---|\n| C | \`Map<Bytes<32>, Uint<64>>\` | \`add\` | \`m\` |`, C0]), ...['Name', 'Method', 'Function name', 'Entry point'].map((h) => [`${h} before Circuit`, F0, `| ${h} | Circuit | Args |\n|---|---|---|\n| C | \`add\` | \`n: Uint<64>\` |`]), ['a contract name before "Circuit called"', F0, '| Contract name | Circuit called | Args |\n|---|---|---|\n| C | `add` | `n: Uint<64>` |'], ['Args last', F0, '| Circuit | Caller | Effect | Args |\n|---|---|---|---|\n| `add` | anyone | adds | `n: Uint<64>` |'], ['Type and Written by swapped', '| Field | Written by | Type |\n|---|---|---|\n| `m` | `add` | `Map<Bytes<32>, Uint<64>>` |', C0], ['no Written by', F0.replace('Written by', 'Why'), C0], ['Type fourth', '| Field | Note | Written by | Type |\n|---|---|---|---|\n| `m` | x | `add` | `Map<Bytes<32>, Uint<64>>` |', C0],
    ['a later table with Args second', F0, `${C0}\n\n| Circuit | Args |\n|---|---|\n| \`put\` | \`n: Uint<64>\` |`], ['a later table with other words', F0, `${C0}\n\n| Circuit | Takes | Who | Effect |\n|---|---|---|---|\n| \`put\` | \`n: Uint<64>\` | anyone | adds |`]]) t(`GF-67 ${name} → refused`, /doesn't fit/.test(order(a, b)));
  for (const h of ['Input | Meaning', 'Effect | When', 'Circuit | Note', 'Function name | Gas']) t(`GF-67 a later notes table "${h}" → read`, order(F0, `${C0}\n\n| ${h} |\n|---|---|\n| \`add\` | adds |`) === '');
  for (const [a, b] of [[F0, C0.replace('Effect', 'Functions called')], [F0, C0.replace('| Circuit |', '| Function name |')], [F0.replace('Why', 'Why this field is public'), C0], [F0.replace('| Field |', '| State variable |'), C0]]) t(`GF-67 read: ${a.split('\n')[0]} ${b.split('\n')[0]}`, order(a, b) === '');
  // The third table of a section, not only the second: each is looked at by itself.
  const note = '| Word | Meaning |\n|---|---|\n| pot | the money |', wrong = '| Circuit | Args | Caller | Effect |\n|---|---|---|---|\n| `put` | `n: Uint<64>` | anyone | adds |';
  for (const [name, second] of [['a table of circuits', C0.replaceAll('add', 'open')], ['a notes table', note]]) t(`GF-67 a third table with Args second, after ${name} → refused`, /doesn't fit/.test(order(F0, `${C0}\n\n${second}\n\n${wrong}`)));
  t('GF-67 a third table of fields with Written by second → refused', /doesn't fit/.test(order(`${F0}\n\n${note}\n\n| Field | Written by | Type |\n|---|---|---|\n| \`k\` | \`add\` | \`Map<Bytes<32>, Uint<64>>\` |`, C0)));
  t('GF-67 a third table in the right order, after a notes table → read', order(F0, `${C0}\n\n${note}\n\n${C0.replaceAll('add', 'put')}`) === '');
  t('GF-67 a first table with two columns → refused; a later notes table with two is read', /doesn't fit/.test(order(F0, '| Circuit | Note |\n|---|---|\n| `add` | adds |')) && order(F0, `${C0}\n\n| Circuit | Note |\n|---|---|\n| \`add\` | adds |`) === '');
  t('GF-13 card without the sections → exit 2', cli([tmp('x.md', '# Not a card\n\nhello\n')]).status === 2);
  t('GF-13 --shield with a card → exit 2', cli([tmp('c.md', card('| `owner` | `Bytes<32>` | constructor | auth |', deposit)), '--shield', tmp('m.json', '{"tool":"midnight-shield","disclosures":[]}')]).status === 2);
}

// covers: GF-15@379460
{
  t('GF-15 unshielded payments → payer leak (L10 payer)', run((s) => { s.amounts.stored_as = 'unshielded'; }).findings.some((f) => f.code === 'GF-L10' && f.variant === 'payer' && f.severity === 'leak'));
  t('GF-15 payer leak even when every amount is public on purpose', run((s) => { s.amounts.stored_as = 'unshielded'; s.public = [{ fact: 'amount', holders: 'all' }]; }).findings.some((f) => f.code === 'GF-L10' && f.variant === 'payer'));
  t('GF-15 shielded coins → no payer leak', !run((s) => { s.amounts.stored_as = 'shielded_coin'; }).findings.some((f) => f.variant === 'payer'));
}

// covers: GF-16@25714f
{
  const wh = JSON.parse(fs.readFileSync(path.join(EXAMPLES, 'warehouse-counts-fixed.json'), 'utf8'));
  const cap = wh.public.find((f) => f.fact === 'at_most_cap');
  Object.assign(cap, { goal_set: 'after', asks: 20 });
  const r = gf.check(wh);
  t('GF-16 accepting the round bound does not accept "cap set after"', r.exit === 1 && has(r, 'GF-L04', 'leak'));
  const wh2 = JSON.parse(fs.readFileSync(path.join(EXAMPLES, 'warehouse-counts-fixed.json'), 'utf8'));
  wh2.public.find((f) => f.fact === 'at_most_cap').when = 'every_change';
  t('GF-16 accepting the round bound does not accept the every-change bound', gf.check(wh2).exit === 1 && gf.check(wh2).findings.some((f) => f.code === 'GF-L04' && f.variant === 'change' && !f.accepted));
  t('GF-16 GF-L17 too: accepting kind all leaves kind member open', (() => { const ballot = (s) => { s.holders.max = 50; s.rounds.min_per_round = 3; s.amounts.max = 1; s.operations = ['add']; delete s.circuits; delete s.remove_rule; s.accept = [{ rule: 'GF-L17', variant: 'all', severity: 'leak', why: 'votes are public anyway here' }]; }; const r = runRaw(ballot); return r.findings.some((f) => f.code === 'GF-L17' && f.variant === 'all' && f.accepted) && r.findings.some((f) => f.code === 'GF-L17' && f.variant === 'member' && !f.accepted); })());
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

// covers: GF-19@12dbc9
{
  const g = (v, k, max, extra = {}) => (s) => { s.rounds.min_per_round = k; s.amounts.max = max; s.operations = ['add']; delete s.circuits; delete s.remove_rule; s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, value: v, ...extra }]; };
  t('GF-19 goal 3000, 3 actors of at most 1000 → floor of 1000 (L13 floor)', run(g(3000, 3, 1000)).findings.some((f) => f.code === 'GF-L13' && f.variant === 'floor' && /1000/.test(f.what)));
  t('GF-19 never a floor above amounts.max', run(g(2500, 1, 1000)).findings.filter((f) => f.variant === 'floor').every((f) => /at least 500 /.test(f.what)));
  t('GF-19 goal 2000 with 1-actor rounds and max 1000 → each exactly 1000, rare (NARROWS)', run(g(2000, 1, 1000)).findings.some((f) => f.variant === 'floor' && f.severity === 'narrows' && /exactly 1000 /.test(f.what) && /Rare/.test(f.why)));
  t('GF-19 goal 6 with 1-actor rounds and max 3 → each exactly 3, likely (LEAK)', run(g(6, 1, 3)).findings.some((f) => f.variant === 'floor' && f.severity === 'leak' && /exactly 3 /.test(f.what) && /likely/.test(f.why)));
  t('GF-19 goal 2000, 3 actors of at most 1000 → no floor', !run(g(2000, 3, 1000)).findings.some((f) => f.variant === 'floor'));
  t('GF-19 goal 500 under a 1000 limit → ceiling (L13 ceiling)', run(g(500, 3, 1000)).findings.some((f) => f.code === 'GF-L13' && f.variant === 'ceiling'));
  t('GF-19 goal 1000 at the 1000 limit → "not met" leaves each at most 999, tighter than amounts.max', run(g(1000, 3, 1000)).findings.some((f) => f.variant === 'ceiling' && f.severity === 'narrows' && /at most 999 /.test(f.what)));
  t('GF-19 goal 1001 above the 1000 limit → no ceiling', !run(g(1001, 3, 1000)).findings.some((f) => f.variant === 'ceiling'));
  t('GF-19 no value → a DESIGN finding asking for it (GF-36)', has(run((s) => { s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1 }]; }), 'GF-D03', 'design'));
  t('GF-19 cap value under the limit → ceiling', run((s) => { s.operations = ['add']; delete s.circuits; delete s.remove_rule; s.public = [{ fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 1, value: 10 }]; }).findings.some((f) => f.code === 'GF-L13' && f.variant === 'ceiling'));
}

// covers: GF-20@67fcdb
{
  const rg = (when) => (s) => setFact(s, { fact: 'in_range', when, bounds_set: 'before', asks: 1 });
  t('GF-20 range published every change → L05 change', run(rg('every_change')).findings.some((f) => f.code === 'GF-L05' && f.variant === 'change'));
  t('GF-20 range published every round → L05 round', run(rg('round_end')).findings.some((f) => f.code === 'GF-L05' && f.variant === 'round'));
  t('GF-20 range published once → no timing kind', !run(rg('once')).findings.some((f) => f.code === 'GF-L05' && ['change', 'round'].includes(f.variant)));
}

// covers: GF-21@1c39e3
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

// covers: GF-23@dae5fc
{
  const both = (extra) => (s) => { s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, value: 3000 }, { fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 1, value: 3000 }]; s.amounts.max = 10000; Object.assign(s, extra); };
  t('GF-23 goal = cap → L15 leak', has(run(both()), 'GF-L15', 'leak'));
  t('GF-23 goal = cap with 9 of 10 revealed → L03', has(run((s) => { both()(s); s.public.push({ fact: 'amount', holders: 9 }); }), 'GF-L03', 'leak'));
  t('GF-23 goal < cap → no L15', !has(run((s) => { both()(s); s.public[1].value = 4000; }), 'GF-L15'));
}

// covers: GF-24@6dbe32
{
  const forMember = ['member_floor', 'member_ceiling'].map((variant) => ({ rule: 'GF-L13', variant, about: 'at_least_goal', severity: 'narrows', why: 'what a member can tell from the goal is checked in the GF-43 tests' }));
  const twoBounds = (accept) => (s) => { s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'after', asks: 1, value: 100 }, { fact: 'at_most_cap', when: 'once', goal_set: 'after', asks: 1, value: 100000 }]; s.accept = [...accept, ...forMember]; };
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

// covers: GF-26@efbf44
{
  const big = (() => { const x = { ...base() }; x.notes = 'x'.repeat(10); return x; })();
  const piped = spawnSync('/bin/bash', ['-c', `"${process.execPath}" "${CLI}" "${tmp('p.json', JSON.stringify(big))}" | true; echo "\${PIPESTATUS[0]}"`], { encoding: 'utf8' });
  t('GF-26 the checker\'s own exit with a closed pipe is 0 or 2, never 1', ['0', '2'].includes(piped.stdout.trim()));
  const bad = cli([path.join(EXAMPLES, 'savings-circle.json'), '--shield', tmp('src.json', JSON.stringify({ tool: 'midnight-shield', disclosures: [{ via: 'ledger write', target: 'x', sources: 'param:a', protection: 'raw' }] }))]);
  t('GF-26 a malformed shield entry is a usage error, not an internal one', bad.status === 2 && !/internal error/.test(bad.stderr));
}

// The guards that keep findings from firing where they shouldn't, and the rule names.
// covers: GF-19@12dbc9 GF-21@1c39e3 GF-08@d76a3d GF-12@8ae732 GF-11@c5bcc8 GF-01@46eb36
{
  const addOnly = (s) => { s.operations = ['add']; delete s.circuits; delete s.remove_rule; };
  t('guard: a goal two holders can only reach over two rounds still gets its floor (GF-50)', run((s) => { addOnly(s); s.holders.max = 2; s.rounds.min_per_round = 2; s.amounts.max = 1000; s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, value: 3500 }]; }).findings.some((f) => f.variant === 'floor' && /at least 500 /.test(f.what) && /^4 hidden amounts/.test(f.why)));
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

// covers: GF-28@b985ae
{
  const pair = (g, c, extra = () => {}) => (s) => { s.amounts.max = 1000; s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, value: g }, { fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 1, value: c }]; extra(s); };
  t('GF-28 goal 100, cap 101 → L16 leak', has(run(pair(100, 101)), 'GF-L16', 'leak'));
  t('GF-28 goal 100, cap 101, rounds of 2 → a member works it out (L11)', has(run(pair(100, 101, (s) => { s.rounds.min_per_round = 2; s.remove_rule.whole = false; })), 'GF-L11', 'leak'));
  t('GF-28 9 of 10 revealed, goal 100 / cap 101 → L03', has(run(pair(100, 101, (s) => { s.public.push({ fact: 'amount', holders: 9 }); })), 'GF-L03'));
  t('GF-28 the model says amounts are known to within the gap', /within 1\b/.test(run(pair(100, 101)).model));
  t('GF-28 goal and cap a full amount apart → no L16', !has(run(pair(100, 1100)), 'GF-L16'));
  t('GF-28 goal 100, cap 1099 → L16 (999 < 1000)', has(run(pair(100, 1099)), 'GF-L16'));
  t('GF-28 cap 100 below the goal → L16 too: "not met" and "over the cap" leave 401..499', has(run(pair(500, 400)), 'GF-L16', 'leak') && /401 to 499/.test(run(pair(500, 400)).findings.find((f) => f.code === 'GF-L16').why));
  t('GF-28 cap one below the goal → the two facts say the same thing: no L15, no L16', (() => { const r = run(pair(500, 499)); return !has(r, 'GF-L15') && !has(r, 'GF-L16'); })());
  t('GF-28 cap two below the goal → L15: one total left', (() => { const r = run(pair(500, 498)); return has(r, 'GF-L15', 'leak') && /\(499\)/.test(r.findings.find((f) => f.code === 'GF-L15').what); })());
  t('GF-28 cap far below the goal → no L16', !has(run(pair(5000, 400)), 'GF-L16'));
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

// covers: GF-30@aa09b5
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
  t('GF-30 a goal = cap pair gets no extreme-total finding: it publishes the total only at that one value, and its answers are GF-L13\'s ("over" means all three are 1)', (() => { const r = runRaw((s) => { ballot(3, 1)(s); s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, value: 2 }, { fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 1, value: 2 }]; }); return !L(r, 'all') && r.findings.some((f) => f.code === 'GF-L13' && f.variant === 'floor' && f.about === 'at_most_cap' && f.severity === 'leak'); })());
  t('GF-30 every-change total → L01, no extreme finding', !L(runRaw((s) => { ballot(3, 1)(s); setFact(s, { fact: 'total', when: 'every_change' }); }), 'all'));
  t('GF-30 no total → no extreme finding', !L(runRaw((s) => { ballot(3, 1)(s); s.public = []; }), 'all'));
  t('GF-30 public storage → L07 instead', !L(runRaw((s) => { ballot(3, 1)(s); s.amounts.stored_as = 'counter'; }), 'all'));
  t('GF-30 accepted by kind', runRaw((s) => { ballot(3, 1000)(s); s.accept = L17; }).exit === 0);
}

// covers: GF-31@61f323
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

// covers: GF-33@1018f7
{
  const cap = (v, k, max) => (s) => { s.operations = ['add']; delete s.circuits; delete s.remove_rule; s.rounds.min_per_round = k; s.amounts.max = max; s.public = [{ fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 1, value: v }]; };
  t('GF-33 cap 200, max 100, rounds of 3 → over the cap floors each at 1', run(cap(200, 3, 100)).findings.some((f) => f.code === 'GF-L13' && f.variant === 'floor' && /at least 1 /.test(f.what)));
  t('GF-33 cap 199, max 100, rounds of 3 → no floor', !run(cap(199, 3, 100)).findings.some((f) => f.variant === 'floor'));
  t('GF-33 cap 999 under max 1000 → ceiling', run(cap(999, 3, 1000)).findings.some((f) => f.code === 'GF-L13' && f.variant === 'ceiling'));
  t('GF-33 cap 1000 at max 1000 → no ceiling', !run(cap(1000, 3, 1000)).findings.some((f) => f.variant === 'ceiling'));
  t('GF-33 cap 0, max 100 → under the cap means every amount is 0: exact, rare (NARROWS)', run(cap(0, 3, 100)).findings.some((f) => f.code === 'GF-L13' && f.variant === 'ceiling' && f.severity === 'narrows' && /every hidden amount behind it is 0/.test(f.what)));
  t('GF-33 cap 0, max 2 → likely (LEAK)', run(cap(0, 3, 2)).findings.some((f) => f.code === 'GF-L13' && f.variant === 'ceiling' && f.severity === 'leak'));
  t('GF-33 goal 1, max 2 → not met means every amount is 0 (LEAK)', run((s) => { cap(0, 3, 2)(s); s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, value: 1 }]; }).findings.some((f) => f.variant === 'ceiling' && f.severity === 'leak'));
  t('GF-33 goal 50 under max 100 → ceiling stays NARROWS', run((s) => { cap(0, 3, 100)(s); s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, value: 50 }]; }).findings.some((f) => f.variant === 'ceiling' && f.severity === 'narrows'));
}

// covers: GF-34@a7d854
{
  const card = (fields, circuits) => `# SPEC — T\n\n## Public ledger fields\n\n| Field | Type | Written by | Why public |\n|---|---|---|---|\n${fields}\n\n## Circuits\n\n| Circuit | Caller | Args | Effect | Asserts |\n|---|---|---|---|---|\n${circuits}\n`;
  const dep = '| `deposit` | anyone | `amount: Uint<64>` | adds | — |';
  t('GF-34 a List of numbers written from a number → L07', has(gf.check(card('| `log` | `List<Uint<64>>` | `deposit` | shown |', dep)), 'GF-L07'));
  t('GF-34 a Set of numbers written from a number → L07', has(gf.check(card('| `seen` | `Set<Uint<64>>` | `deposit` | shown |', dep)), 'GF-L07'));
  t('GF-34 a Vector of numbers is a number argument', has(gf.check(card('| `stock` | `Counter` | `deposit` | shown |', '| `deposit` | anyone | `amounts: Vector<4, Uint<64>>` | adds | — |')), 'GF-L07'));
  t('GF-34 a Set of keys → no L07', !has(gf.check(card('| `seen` | `Set<Bytes<32>>` | `deposit` | shown |', dep)), 'GF-L07'));
  // Round 9, from the 0.1.1 review (A1, T1): a Maybe of a number is a number argument; a Vector of numbers written from
  // a number is read like a List of them.
  t('GF-34 a Maybe<Uint> argument is a number argument (A1)', has(gf.check(card('| `total` | `Counter` | `deposit` | shown |', '| `deposit` | anyone | `amount: Maybe<Uint<64>>` | adds | — |')), 'GF-L07'));
  t('GF-34 a Maybe<Bytes> argument is not (A1)', !has(gf.check(card('| `total` | `Counter` | `deposit` | shown |', '| `deposit` | anyone | `who: Maybe<Bytes<32>>` | adds | — |')), 'GF-L07'));
  t('GF-34 a Vector of numbers written from a number → L07 (T1)', has(gf.check(card('| `last` | `Vector<3, Uint<64>>` | `deposit` | shown |', dep)), 'GF-L07'));
  t('GF-34 a Vector of keys → no L07 (T1)', !has(gf.check(card('| `last` | `Vector<3, Bytes<32>>` | `deposit` | shown |', dep)), 'GF-L07'));
}

// covers: GF-35@021114
{
  const cap0 = (acceptSev) => (s) => { s.operations = ['add']; delete s.circuits; delete s.remove_rule; s.amounts.max = 3; s.public = [{ fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 1, value: 2 }]; s.accept = [{ rule: 'GF-L13', variant: 'ceiling', about: 'at_most_cap', severity: acceptSev, why: 'a ceiling of 2 is fine for us' }, { rule: 'GF-L13', variant: 'member_ceiling', about: 'at_most_cap', severity: 'leak', why: 'a member who fills the cap alone knows the rest put in nothing; checked in the GF-43 tests' }]; };
  t('GF-35 a NARROWS accepted as narrows → exit 0', run(cap0('narrows')).exit === 0);
  const leak = run((s) => { cap0('narrows')(s); s.public[0].value = 0; });
  t('GF-35 the same accept when the ceiling becomes a LEAK → re-opened, exit 1', leak.exit === 1 && leak.findings.some((f) => f.code === 'GF-L13' && f.variant === 'ceiling' && f.severity === 'leak' && f.reopened && !f.accepted));
  t('GF-35 a re-opened accept is not called stale', !leak.findings.some((f) => f.code === 'GF-N04' && / \(ceiling\) /.test(f.what)));
  t('GF-35 ... and an accept that found nothing is, by its kind', run((s) => { cap0('narrows')(s); s.public[0].value = 100; }).findings.some((f) => f.code === 'GF-N04' && / \(ceiling\) /.test(f.what)));
  t('GF-35 the report says why it re-opened', /Re-opened: accepted as NARROWS, but it is now LEAK/.test(gf.formatText(leak)));
  t('GF-35 accepted as leak covers the leak', run((s) => { cap0('leak')(s); s.public[0].value = 0; }).exit === 0);
  t('GF-35 accepted as leak also covers a narrows', run(cap0('leak')).exit === 0);
  const wh = JSON.parse(fs.readFileSync(path.join(EXAMPLES, 'warehouse-counts-fixed.json'), 'utf8')); wh.amounts.max = 2;
  t('GF-35 the warehouse accepts (narrows) re-open when amounts.max 2 makes the extremes likely: 2 in 5^3 = 1.6%', gf.check(wh).exit === 1 && gf.check(wh).findings.some((f) => f.code === 'GF-L17' && f.variant === 'all' && f.severity === 'leak' && f.reopened && /about 1\.6%/.test(f.why)));
  t('GF-35 an accept without severity → exit 2', (() => { const x = base(); x.circuits = 'separate'; x.accept = [{ rule: 'GF-L06', why: 'members want it' }]; return cli([tmp('nosev.json', JSON.stringify(x))]).status === 2; })());
  t('GF-35 a leak accept does not cover a design finding', run((s) => { s.sees_amounts = 'nobody'; s.accept = [...(s.accept || []), { rule: 'GF-D01', severity: 'leak', why: 'we know' }]; }).exit === 1);
}

// covers: GF-36@9984cc
{
  const g = (k, rev) => (s) => { s.holders.max = 10; s.rounds.min_per_round = k; s.operations = ['add']; delete s.circuits; delete s.remove_rule; s.public = [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1 }, ...(rev ? [{ fact: 'amount', holders: rev }] : [])]; };
  t('GF-36 goal without value, rounds of 1 → D03, exit 1', has(run(g(1)), 'GF-D03', 'design') && run(g(1)).exit === 1);
  t('GF-36 goal without value, rounds of 2 → D03', has(run(g(2)), 'GF-D03'));
  t('GF-36 goal without value, rounds of 3 → D03 too: nothing can be said without the value', has(run(g(3)), 'GF-D03', 'design') && !run(g(3)).findings.some((f) => f.code === 'GF-N05'));
  t('GF-36 goal without value in a pool with no rounds → D03', has(run((s) => { g(3)(s); s.rounds = null; }), 'GF-D03'));
  t('GF-36 rounds of 3 with 1 revealed leave 2 hidden → D03', has(run(g(3, 1)), 'GF-D03'));
  t('GF-36 a cap without value, rounds of 1 → D03', has(run((s) => { g(1)(s); s.public[0] = { fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 1 }; }), 'GF-D03'));
  t('GF-36 with the value given → no D03', !has(run((s) => { g(1)(s); s.public[0].value = 500; }), 'GF-D03'));
}

// covers: GF-37@4464f7
{
  const g = (v, k, max, name = 'at_least_goal') => (s) => { s.operations = ['add']; delete s.circuits; delete s.remove_rule; s.rounds.min_per_round = k; s.amounts.max = max; s.public = [{ fact: name, when: 'once', goal_set: 'before', asks: 1, value: v }]; };
  t('GF-37 goal 300, rounds of 3, max 100 → each exactly 100: rare (NARROWS)', run(g(300, 3, 100)).findings.some((f) => f.variant === 'floor' && f.severity === 'narrows' && /exactly 100 /.test(f.what) && /Rare/.test(f.why)));
  t('GF-37 goal 9, rounds of 3, max 3 → each exactly 3: likely, 1 in 64 (LEAK)', run(g(9, 3, 3)).findings.some((f) => f.variant === 'floor' && f.severity === 'leak' && /1 in 4 to the power 3/.test(f.why)));
  t('GF-37 cap 8, rounds of 3, max 3 → LEAK', run(g(8, 3, 3, 'at_most_cap')).findings.some((f) => f.variant === 'floor' && f.severity === 'leak'));
  t('GF-37 goal 250, rounds of 3, max 100 → floor 50, NARROWS', run(g(250, 3, 100)).findings.some((f) => f.variant === 'floor' && f.severity === 'narrows' && /at least 50 /.test(f.what)));
}

// covers: GF-38@31d9c1
{
  const r = (max) => (s) => { s.amounts.max = max; s.public = [{ fact: 'in_range', when: 'once', bounds_set: 'before', asks: 1 }]; };
  t('GF-38 in_range is reported as a per-holder bound (NARROWS)', run(r(1000)).findings.some((f) => f.code === 'GF-L05' && f.variant === 'bound' && f.severity === 'narrows'));
  t('GF-38 with amounts of 0 or 1 it is a LEAK', run(r(1)).findings.some((f) => f.code === 'GF-L05' && f.variant === 'bound' && f.severity === 'leak'));
  t('GF-38 no range → no bound finding', !run().findings.some((f) => f.variant === 'bound'));
}

// covers: GF-39@2edf4d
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
  t('GF-39 a third table under Circuits is read like the first: the same findings as the flat card', key(gf.check(doc(...F, '## Circuits', '', '### Setup', '', chead, '| `open` | owner | — | starts it | — |', '', '### Anyone', '', chead, tip, '', '### Owner only', '', chead, wd, '', ...A))) === key(gf.check(doc(...F, '## Circuits', '', chead, '| `open` | owner | — | starts it | — |', tip, wd, '', ...A))) && has(gf.check(doc(...F, '## Circuits', '', chead, tip, '', chead, '| `open` | owner | — | starts it | — |', '', chead, wd, '', ...A)), 'GF-L06'));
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
  { const none = (...l) => doc('## Public ledger fields', '', ...l, '', '## Circuits', '', '| Circuit | Caller | Args | Effect |', '|---|---|---|---|', '| `vote` | anyone | none | x |', '', ...A), H = ['| Field | Type | Written by | Why public |', '|---|---|---|---|'];
    for (const [n, l] of [['under an empty table', [...H, '', 'None.']], ['above one', ['None.', '', ...H]]]) t(`GF-39 "None." ${n} is read`, (() => { try { gf.check(none(...l)); return true; } catch { return false; } })());
    t('GF-39 "None" and more words is refused, and so is an empty table alone', refused(none('None but `pot`.'), /no other text/) && refused(none(...H), /no table rows/)); }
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
  t('GF-39 a sub-table header with other words is read as a row: it can add a finding, never hide one', has(gf.check(doc(...F, '## Circuits', '', chead, tip, '', '### Refunds', '', '| Refund circuit | Caller | Args | Effect | Asserts |', rl, '', ...A)), 'GF-L06'));
  t('GF-39 a later block with its rule row third: the rows above it are read', key(gf.check(doc(...F, '## Circuits', '', chead, tip, '', '| Circuit | Caller | Args | Effect | Asserts |', wd, rl, '', ...A))) === key(gf.check(flat)));
  t('GF-39 an empty row between a header and its rule row is not a rule row: exit 2', refused(doc(...F, '## Circuits', '', '| Circuit | Caller | Args | Effect | Asserts |', '| | | | | |', rl, tip, wd, '', ...A), /first table under "Circuits" has no rule row/));
  // fifth look: a sub-heading with no blank lines around it; a circuit in two rows
  t('GF-39 a sub-heading right between two tables ends the first: a repeated header is not a circuit', key(gf.check(doc(...F, '## Circuits', '', chead, tip, '#### Owner only', chead, wd, '', ...A))) === key(gf.check(flat)));
  t('GF-39 a notes sub-table naming a circuit again keeps its number argument', key(gf.check(doc(...F, '## Circuits', '', chead, tip, wd, '', '### Notes', '', '| Circuit | Note |', '|---|---|', '| `tip` | rate-limited |', '| `withdraw` | owner only |', '', ...A))) === key(gf.check(flat)));
  t('GF-39 a circuit repeated in one table keeps its number argument', key(gf.check(doc(...F, '## Circuits', '', chead, tip, wd, '| `tip` | anyone | — | — | — |', '| `withdraw` | owner | — | — | — |', '', ...A))) === key(gf.check(flat)));
  const rh = '| Refund circuit | Caller | Args | Effect | Asserts |\n|---|---|---|---|---|';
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
  t('GF-39 a writer named inside a longer word is not that circuit ("`tipJar`" is not tip): nobody knows who writes it (GF-L19)', !has(gf.check(potBy('`tipJar`')), 'GF-L07') && has(gf.check(potBy('`tipJar`')), 'GF-L19') && has(gf.check(potBy('`nobody`')), 'GF-L19'));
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

// ── the bounds model (bounds.mjs) ──
const addOnly = (s) => { s.operations = ['add']; delete s.circuits; delete s.remove_rule; };
const goalF = (v, o = {}) => ({ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, value: v, ...o });
const capF = (v, o = {}) => ({ fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 1, value: v, ...o });
const paidF = (o = {}) => ({ fact: 'everyone_paid', when: 'round_end', per_slot: false, ...o });
const kind = (r, code, variant, about) => r.findings.find((f) => f.code === code && f.variant === variant && (!about || f.about === about));
const small = (max, k, m, pub) => (s) => { addOnly(s); s.holders.max = max; if (k === null) s.rounds = null; else s.rounds.min_per_round = k; s.amounts.max = m; s.public = pub; };
const withRemoves = (who) => ({ operations: ['add', 'remove'], circuits: 'one', remove_rule: { who, whole: false } });
const plain = (N, M, k, pub, extra = {}) => ({ settings: 'disclosure-kit/0', holders: { max: N }, operations: ['add'], amounts: { max: M, stored_as: 'commitment' }, ids: 'per_round', sees_amounts: 'organiser', ...(k ? { rounds: { min_per_round: k } } : {}), public: pub, ...extra });
{
  t('scan: no known amounts → one situation', bounds.scan(3, 0, 100, 250, Infinity, 0, 0).length === 1 && bounds.scan(3, 0, 100, 250, Infinity, 0, 0)[0].lo === 50);
  t('scan: the highest floor is at the lowest known sum that still fits', (() => { const [first, last] = bounds.scan(1, 0, 1, 2, Infinity, 0, 2); return first.K === 1 && first.lo === 1 && first.hi === 1 && last.K === 2 && last.lo === 0; })());
  t('scan: the lowest ceiling is at the highest known sum that still fits', (() => { const ev = bounds.scan(1, 0, 1, -Infinity, 1, 0, 2); return ev[ev.length - 1].K === 1 && ev[ev.length - 1].hi === 0; })());
  t('scan: bounds that can\'t both hold → nothing', bounds.scan(2, 0, 10, 8, 3, 0, 0).length === 0);
  t('scan: more than the amounts can hold → nothing', bounds.scan(2, 0, 10, 50, Infinity, 0, 5).length === 0);
  t('scan: a floor of 1 each leaves the others less room', bounds.scan(3, 1, 100, -Infinity, 5, 0, 0)[0].hi === 3);
  t('shape: the fewest hidden actors is the smallest round minus the revealed it can hold', bounds.shape(gf.validate({ ...base(), public: [{ fact: 'amount', holders: 2 }] })).fewest === 1);
  t('nobody hidden → the model has nothing to say', (() => { const m = bounds.boundsModel(gf.validate({ ...base(), public: [{ fact: 'amount', holders: 'all' }, { fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, value: 5 }, { fact: 'everyone_paid', when: 'round_end', per_slot: false }] })); return m.best.size === 0 && m.stats.size === 0; })());
  t('shape: nobody hidden → 0', bounds.shape(gf.validate({ ...base(), public: [{ fact: 'amount', holders: 'all' }] })).fewest === 0);
  t('shape: a net change is −max..max with organiser removes, 0..max when holders take back their own', bounds.shape(gf.validate(base())).low === -1000 && bounds.shape(gf.validate({ ...base(), remove_rule: { who: 'holder_own', whole: false } })).low === 0);
}

// The model against a brute force that plays the contract out (oracle.mjs): rounds, who acts, in what order, every
// amount, and what an observer sees at each moment. Same highest floor and same lowest ceiling, for anyone and for a
// member, over one, two and three rounds; no exact amount the model fails to see; LEAK or NARROWS on the same side of
// 1 in 100 as the brute force's chance before any call (odds0, GF-49); and where an exact amount is likely only once a
// rare earlier answer has come (the brute force's odds given what was seen), the model names it (cond, GF-L13 chain).
{
  let seed = 20261202;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  // A few designs picked by hand first: the cases the round-7 review found, at a size the brute force can play.
  const byHand = [
    [plain(2, 1, 2, [goalF(4)]), 2],                                                              // a goal only two rounds can reach
    [plain(2, 2, 2, [goalF(3)]), 2],                                                              // a member's own amounts over two rounds
    [plain(3, 2, 3, [goalF(1)], withRemoves('holder_own')), 1],                                   // nets never below 0
    [plain(3, 2, 3, [capF(1)], withRemoves('holder_own')), 1],
    [plain(3, 2, 2, [goalF(4), capF(2)]), 1],                                                     // a goal above the cap
    [plain(3, 1, 2, [goalF(3, { when: 'round_end' }), capF(1, { when: 'round_end' })]), 2],
    [plain(4, 2, 3, [capF(2, { when: 'every_change' }), paidF()]), 1],                            // "everyone paid" beside a cap after every change
    [plain(4, 3, 3, [goalF(8, { when: 'every_change' }), paidF()]), 1],                           // a goal answer shows the others paid
    [plain(2, 2, 1, [goalF(1, { when: 'every_change' }), { fact: 'total', when: 'round_end' }]), 2],   // a change after a round-end total
    [plain(3, 1, 2, [goalF(2, { when: 'round_end' }), { fact: 'total', when: 'once' }]), 2],      // a goal each round, a total at the close
    [plain(3, 2, 2, [goalF(3), capF(4)]), 1],
    [plain(4, 2, 3, [goalF(3, { when: 'round_end' }), paidF(), { fact: 'amount', holders: 1 }]), 1],
    [plain(3, 3, null, [goalF(3, { when: 'every_change' }), paidF({ when: 'once' })]), 1],
    [plain(3, 1, 1, [goalF(2, { when: 'every_change' }), capF(3, { when: 'every_change' }), { fact: 'amount', holders: 1 }]), 2],
    [plain(3, 2, null, [goalF(11, { when: 'every_change' }), capF(6, { when: 'every_change' })]), 2],   // the ceiling sits at a known sum short of the highest
    // Designs where one window alone decides how likely an exact amount is; there the model's figure is the brute force's.
    [plain(3, 1, 3, [goalF(4, { when: 'every_change' }), { fact: 'total', when: 'round_end' }]), 2],   // a round-end total, then the next change (exact only given the total: round 9)
    [plain(2, 2, 2, [goalF(5, { when: 'every_change' }), capF(3, { when: 'round_end' })]), 2, 'anyone'],          // a round-end answer, then the next change
    [plain(2, 3, 1, [goalF(9), { fact: 'total', when: 'once' }]), 2, 'anyone'],                                   // a total with one hidden amount behind it
    [plain(3, 1, 2, [{ fact: 'total', when: 'round_end' }], withRemoves('organiser')), 1, 'member'],
    // Either side of 1 in 100, where the figure decides LEAK or NARROWS
    [plain(2, 9, 2, [goalF(18)]), 1, 'anyone'],      // two amounts of 0..9: 1 in 100
    [plain(2, 10, 2, [goalF(20)]), 1, 'anyone'],     // two amounts of 0..10: 1 in 121
    [plain(1, 99, 1, [goalF(99)]), 1, 'anyone'],     // one amount of 0..99
    [plain(1, 100, 1, [capF(0)]), 1, 'anyone'],      // one amount of 0..100
    [plain(3, 4, 3, [goalF(9, { when: 'every_change' })]), 2],   // a member's ceiling that needs the others to have put in 0 first
    // Round 9, at the size where the 1-in-100 line bites (amounts around 100): known adds step up to a goal (H1), a
    // paid "no" beside a goal (M1); their figures are the brute force's.
    [plain(3, 100, 3, [goalF(101, { when: 'every_change' }), { fact: 'amount', holders: 2 }]), 1, 'anyone'],   // 2 in 101
    [plain(3, 100, 2, [goalF(101), paidF(), { fact: 'amount', holders: 1 }]), 1, 'both'],                     // 2 in 101
    [plain(2, 100, 2, [goalF(101, { when: 'every_change' }), { fact: 'amount', holders: 1 }]), 1, 'anyone'],  // 1 in 101: NARROWS
    // Round 9: a cap after every change answered beside "everyone paid" over two rounds (the brute force plays paid
    // in every round now), and M4: a cap of 2 under three payers can't be met, so no ceiling and no LEAK.
    [plain(2, 2, 1, [capF(4, { when: 'every_change' }), paidF()]), 2],
    [plain(3, 2, 3, [capF(2), goalF(16, { when: 'every_change' }), paidF()]), 1],
    // Round 9, step 0 views #82 and #86 (amounts near 100, about a second each, so for anyone only): "everyone paid"
    // cut beside two other hidden amounts is no extra answer (#82: 1 in 101, not 2), and a chain to the round's end
    // needs as many hidden amounts as the round does (#86: none named).
    [plain(3, 101, 3, [capF(100, { when: 'every_change' }), goalF(102, { when: 'every_change' }), paidF()]), 1, null, 'anyone'],
    // a round-end answer compared with the next change (the "after-round" window): over 2 rounds the goal's "not met"
    // after round 1 leaves the next change's ceiling at 0 (found by the mutant sweep, round 9).
    [plain(2, 1, 2, [goalF(3, { when: 'every_change' }), paidF()]), 2],
    [plain(3, 100, 3, [{ fact: 'total', when: 'round_end' }, goalF(100, { when: 'every_change' }), paidF()]), 1, null, 'anyone'],
  ];
  const draw = (rounds) => {
    const removes = rounds === 1 && rnd(6) === 0;
    const N = rounds === 3 ? 1 + rnd(2) : rounds === 2 ? 1 + rnd(3) : removes ? 1 + rnd(3) : 1 + rnd(4);
    const M = rounds > 1 || removes ? 1 + rnd(2) : 1 + rnd(3);
    const s = plain(N, M, rnd(5) ? 1 + rnd(N) : null, [], removes ? withRemoves(rnd(2) ? 'organiser' : 'holder_own') : {});
    const whens = s.rounds ? ['every_change', 'every_change', 'round_end', 'once'] : ['every_change', 'once'];
    const when = () => whens[rnd(whens.length)];
    const top = rounds * N * M + 3;
    if (rnd(6)) s.public.push(goalF(rnd(top), { when: when() }));
    if (rnd(2) === 0) s.public.push(capF(rnd(top), { when: when() }));
    if (rounds === 1 && rnd(3) === 0) s.public.push(paidF({ when: s.rounds ? 'round_end' : 'once' }));   // over rounds: a known limit, below
    if (rnd(3) === 0) s.public.push({ fact: 'total', when: s.rounds && rnd(3) ? 'round_end' : 'once' });
    if (rnd(2)) s.public.push({ fact: 'amount', holders: rnd(N + 1) });
    return [s, rounds];
  };
  const designs = [...byHand, ...Array.from({ length: 330 }, () => draw(1)), ...Array.from({ length: 110 }, () => draw(2)), ...Array.from({ length: 30 }, () => draw(3))];
  const wrong = [];
  let views = 0, exact = 0, likely = 0, chained = 0;
  for (const [s, rounds, sameOdds, only] of designs) {
    if (wrong.length >= 3 && !process.env.GF_ALL) break;   // GF_ALL=1: list every mismatch
    const v = gf.validate(s), m = bounds.boundsModel(v, { rounds }), removes = s.operations.includes('remove');
    for (const audience of only ? [only] : ['anyone', 'member']) {
      const got = m.stats.get(audience) || { floor: null, ceiling: null, odds: 0, cond: 0 };
      const truth = oracle(v, { rounds, audience });
      views++;
      if (truth.odds > 0) exact++;
      if (truth.odds0 >= bounds.LIKELY) likely++;
      if (truth.odds >= bounds.LIKELY && truth.odds0 < bounds.LIKELY) chained++;
      const L = bounds.LIKELY, same = sameOdds === audience || sameOdds === 'both';
      const why = got.floor !== truth.floor ? 'floor' : got.ceiling !== truth.ceiling ? 'ceiling'
        : truth.odds > 0 && !(got.odds > 0) ? 'an exact amount the model does not see'
          : truth.odds0 >= L && got.odds < L ? 'a likely exact amount the model calls rare'
            : got.odds >= L && truth.odds0 < L ? 'a LEAK the brute force does not back'
              : truth.odds >= L && truth.odds0 < L && !(got.cond >= L) ? 'a chained exact amount the model does not name'
                : got.cond >= L && got.odds < L && !(truth.odds >= L) ? 'a chain the brute force does not find'
                  : same && Math.abs(got.odds - truth.odds0) > 1e-12 ? 'the odds differ where they are worked out exactly'
                    // Round 9: each finding on its own, not only the likeliest: none is a LEAK where the brute force's
                    // chance before any call is under 1 in 100. (Turns are GF-45's rule; with removes the brute force
                    // doesn't play "everyone paid".)
                    : [...m.best].some(([k, r]) => k.startsWith(`${audience}|GF-`) && !(removes && k.includes('|GF-L09|')) && r.likely && r.likely.pinned && r.likely.odds >= L && truth.odds0 < L) ? 'a finding called likely that the brute force does not back' : null;
      if (why) wrong.push(`${why}: ${JSON.stringify(s)} rounds ${rounds} ${audience}: model ${JSON.stringify(got)}, brute force ${JSON.stringify(truth)}`);
    }
  }
  wrong.forEach((w) => console.log(`     ${w}`));
  // L2 (round 9): the brute force also plays a holder's add call and remove call apart, each followed by what is
  // published after every change. Against one net change: the same floor, the same exact amounts; apart, a goal that
  // turns at the add and back at the remove can lower the ceiling (README "Still open": a NARROWS not printed).
  {
    let views = 0, lower = 0, other = 0;
    for (let i = 0; i < 300; i++) {
      const N = 1 + rnd(3), M = 1 + rnd(2);
      const s = plain(N, M, rnd(5) ? 1 + rnd(N) : null, [], withRemoves(rnd(2) ? 'organiser' : 'holder_own'));
      const whens = s.rounds ? ['every_change', 'every_change', 'round_end', 'once'] : ['every_change', 'once'];
      if (rnd(6)) s.public.push(goalF(rnd(N * M + 3), { when: whens[rnd(whens.length)] }));
      if (rnd(2) === 0) s.public.push(capF(rnd(N * M + 3), { when: whens[rnd(whens.length)] }));
      if (rnd(3) === 0) s.public.push({ fact: 'total', when: s.rounds && rnd(3) ? 'round_end' : 'once' });
      if (rnd(2)) s.public.push({ fact: 'amount', holders: rnd(N + 1) });
      const v = gf.validate(s);
      for (const audience of N > 1 ? ['anyone', 'member'] : ['anyone']) {
        const one = oracle(v, { audience }), two = oracle(v, { audience, split: true });
        views++;
        if (two.floor !== one.floor || two.exact !== one.odds > 0 || (two.ceiling !== one.ceiling && !(two.ceiling !== null && (one.ceiling === null || two.ceiling < one.ceiling)))) other++;
        else if (two.ceiling !== one.ceiling) lower++;
      }
    }
    t(`L2: an add and a remove call apart give the same floor and the same exact amounts as one net change (${views} views; a lower ceiling in ${lower}, the known limit)`, views > 400 && other === 0 && lower > 0);
  }
  // A known limit (round 9, README "Still open"): over several rounds "everyone paid" is not joined with the other
  // facts (a "no" in one round means one of its amounts is 0, so the round adds up to less; a yes, 1 under each). The brute force plays it; these two designs
  // show it and are checked to stay as they are until it is modelled, so a change is seen.
  {
    const lim = [[plain(2, 2, 2, [goalF(10, { when: 'every_change' }), capF(5), paidF()]), 2], [plain(3, 2, 3, [goalF(8, { when: 'every_change' }), capF(5), paidF()]), 2]];
    const got = lim.map(([s, r]) => { const m = bounds.boundsModel(gf.validate(s), { rounds: r }).stats.get('anyone'); const o = oracle(gf.validate(s), { rounds: r }); return [m.floor, m.ceiling, o.floor, o.ceiling, o.odds0 >= bounds.LIKELY, m.odds >= bounds.LIKELY]; });
    t('known limit: "everyone paid" over rounds is not joined (the model floor 1 where the brute force has 2; no ceiling where it has 0); the chance is, since a cap answered once is counted with the run',
      JSON.stringify(got) === JSON.stringify([[1, null, 2, null, true, true], [2, null, 2, 0, true, true]]));
  }
  t(`bounds model = brute force for ${views} views of ${designs.length} small designs (${exact} with an exact amount, ${likely} of them likely before any call, ${chained} likely only after a rare answer)`, views > 900 && exact > 300 && likely > 200 && wrong.length === 0);
  if (process.env.GF_COUNTS) console.log(`brute force: ${views} views of ${designs.length} designs; ${exact} with an exact amount, ${likely} likely, ${chained} chained`);
}

// Round 10 (GF-63): two or three hidden amounts in one round, counted together. The outside review's region, which
// the draws above (amounts up to 3) never reach: three payers, amounts 6 to 25, a goal or a cap after every change,
// with and without "everyone paid", and a total at round end, at the close or none. The model over one round against
// the brute force over one round: never below it, and LEAK on the same side of 1 in 100.
// covers: GF-63@63ba04
{
  const sweep = [];
  for (const fact of ['at_most_cap', 'at_least_goal']) for (const M of [6, 10, 15, 25]) for (const tw of ['round_end', null]) for (let c = 0; c <= 3 * M; c += Math.max(1, Math.floor(M / 4))) {
    const pub = [{ fact, when: 'every_change', goal_set: 'before', asks: 1, value: c }, paidF()];
    if (tw) pub.push({ fact: 'total', when: tw });
    sweep.push([plain(3, M, 3, pub), M <= 10 ? ['anyone', 'member'] : ['anyone']]);
  }
  for (const M of [8, 12]) for (let g = 0; g <= 3 * M; g += 3) for (const cv of [null, g, g + 2, g + M]) for (const tw of ['round_end', 'once', null]) {
    const pub = [goalF(g, { when: 'every_change' })];
    if (cv !== null) pub.push(capF(cv, { when: 'every_change' }));
    if (tw) pub.push({ fact: 'total', when: tw });
    sweep.push([plain(3, M, 3, pub), ['anyone']]);
  }
  const L = bounds.LIKELY, wrong = [];
  let views = 0, likely = 0, missed = 0;
  for (const [s, audiences] of sweep) {
    const v = gf.validate(s);
    if (gf.boundsGap(v) !== null) continue;   // a goal and a cap that pin the total: GF-L15's
    const m = bounds.boundsModel(v, { rounds: 1 });
    const printed = gf.check(s).findings.some((f) => f.severity === 'leak' && /^GF-L(09|13)$/.test(f.code) && !/member/.test(f.variant || '') && !/member/.test(f.what));
    for (const audience of audiences) {
      const got = m.stats.get(audience), truth = oracle(v, { rounds: 1, audience });
      views++;
      if (truth.odds0 >= L) likely++;
      if (audience === 'anyone' && truth.odds0 >= L && !printed) missed++;
      const why = got.odds + 1e-12 < truth.odds0 ? 'below the brute force' : (got.odds >= L) !== (truth.odds0 >= L) ? 'the other side of 1 in 100' : null;
      if (why) wrong.push(`${why}: ${JSON.stringify(s.public)} M ${s.amounts.max} ${audience}: model ${got.odds}, brute force ${truth.odds0}`);
    }
  }
  wrong.slice(0, 5).forEach((w) => console.log(`     ${w}`));
  t(`GF-63: three hidden amounts at amounts 6 to 25 (${views} views, ${likely} likely before any call): the model is never below the brute force and on the same side of 1 in 100, and every likely one prints a LEAK for anyone`, views > 500 && likely > 60 && wrong.length === 0 && missed === 0);

  // The review's designs, with the brute force's figures (d25's took 15 s, so its figure is written down: 600 in 40,401).
  const d = {
    d23: plain(3, 15, 3, [goalF(3, { when: 'every_change' }), paidF(), { fact: 'total', when: 'round_end' }]),
    d21: plain(3, 10, 3, [capF(2, { when: 'every_change' }), paidF(), { fact: 'total', when: 'round_end' }]),
    d24: plain(3, 10, 3, [goalF(8, { when: 'every_change' }), { fact: 'total', when: 'once' }]),
    d25: plain(3, 200, 3, [goalF(200, { when: 'every_change' }), paidF(), { fact: 'amount', holders: 1 }]),
    d20: plain(3, 9, 3, [goalF(26, { when: 'every_change' }), capF(0), paidF()]),
    d40: plain(4, 10, 2, [goalF(1, { when: 'every_change' }), capF(11, { when: 'every_change' }), { fact: 'amount', holders: 2 }]),
  };
  const odds = (s, audience = 'anyone', rounds = 1) => bounds.boundsModel(gf.validate(s), { rounds }).stats.get(audience).odds;
  for (const k of ['d23', 'd21', 'd24']) { const v = gf.validate(d[k]); t(`GF-63: review ${k}, three payers: the model's figure is the brute force's (${(oracle(v).odds0 * 100).toFixed(2)}%), a LEAK for anyone`, Math.abs(odds(d[k]) - oracle(v).odds0) < 1e-12 && kind(gf.check(d[k]), 'GF-L13', 'round')?.severity === 'leak'); }
  t('GF-63 / H3: review d25, two hidden payers beside one revealed, goal 200 and "everyone paid": 600 in 40,401 (1.485%), counted over every placement of the revealed amount', Math.abs(odds(d.d25) - 600 / 40401) < 1e-12);
  t('M1: review d20, a ceiling after an earlier answer that needs two earlier amounts at 0: 1 in 1,000 for anyone, NARROWS (round 9 said 1.00%, a LEAK)', Math.abs(odds(d.d20) - oracle(gf.validate(d.d20)).odds0) < 1e-12 && Math.abs(odds(d.d20) - 0.001) < 1e-12 && !gf.check(d.d20).findings.some((f) => f.code === 'GF-L13' && f.variant === 'ceiling' && f.severity === 'leak'));
  t('M3 (M06): review d40, a goal and a cap after every change beside two revealed: adds that put the other fact\'s cut at an edge, 3 in 11', Math.abs(odds(d.d40, 'anyone', Infinity) - 3 / 11) < 1e-12);
  // A later round after a round-end total: its start is the round before plus the observer's known sum; over two
  // rounds the brute force agrees on the side of 1 in 100 and the model is never below it.
  {
    const two = [[4, 10, 'at_least_goal'], [4, 8, 'at_least_goal'], [3, 7, 'at_least_goal'], [4, 9, 'at_most_cap'], [3, 5, 'at_most_cap']].map(([M, c, fact]) => plain(3, M, 3, [{ fact, when: 'every_change', goal_set: 'before', asks: 1, value: c }, paidF(), { fact: 'total', when: 'round_end' }]));
    const bad = two.filter((s) => { const v = gf.validate(s), o = oracle(v, { rounds: 2 }).odds0, m = odds(s, 'anyone', 2); return m + 1e-12 < o || (m >= bounds.LIKELY) !== (o >= bounds.LIKELY); });
    t('GF-63: a round after a round-end total, over two rounds: never below the brute force, same side of 1 in 100 (5 designs)', bad.length === 0);
  }
  // The bound (GF-63) is never below the exact count, on drawn designs where both are worked out.
  {
    let seed = 1221, n = 0, below = 0;
    const rnd = (k) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * k); };
    for (let i = 0; i < 1200; i++) {
      const N = 2 + rnd(4), M = 1 + rnd(12), W = ['every_change', 'every_change', 'round_end', 'once'], pub = [];
      if (rnd(3)) pub.push(goalF(rnd(3 * M + 3), { when: W[rnd(4)] }));
      if (rnd(2)) pub.push(capF(rnd(3 * M + 3), { when: W[rnd(4)] }));
      if (rnd(2)) pub.push(paidF({ when: rnd(2) ? 'round_end' : 'once', per_slot: rnd(5) === 0 }));
      if (rnd(2)) pub.push({ fact: 'total', when: rnd(2) ? 'round_end' : 'once' });
      if (rnd(3) === 0) pub.push({ fact: 'amount', holders: rnd(N) });
      const m = bounds.boundsModel(gf.validate(plain(N, M, 1 + rnd(N), pub)), { rounds: 1 });
      for (const st of m.stats.values()) if (st.joint !== undefined) { n++; if (st.bound + 1e-12 < st.joint) below++; }
    }
    t(`GF-63: the bound that can only be high is never below the exact count (${n} views)`, n > 800 && below === 0);
    // With removes the hidden net changes of one round have the same bound (job 123): the same check, by who removes.
    let views = 0, low = 0;
    for (let i = 0; i < 700; i++) {
      const N = 2 + rnd(3), M = 1 + rnd(9), W = ['every_change', 'every_change', 'round_end', 'once'], pub = [];
      if (rnd(4)) pub.push(goalF(rnd(3 * M + 3), { when: W[rnd(4)] }));
      if (rnd(2)) pub.push(capF(rnd(3 * M + 3), { when: W[rnd(4)] }));
      if (rnd(2)) pub.push({ fact: 'total', when: rnd(2) ? 'round_end' : 'once' });
      if (rnd(3) === 0) pub.push({ fact: 'amount', holders: rnd(N) });
      if (!pub.length) continue;
      const m = bounds.boundsModel(gf.validate(plain(N, M, 1 + rnd(N), pub, withRemoves(rnd(2) ? 'organiser' : 'holder_own'))), { rounds: 1 });
      for (const st of m.stats.values()) if (st.joint !== undefined) { views++; if (st.bound + 1e-12 < st.joint) low++; }
    }
    t(`GF-63: with removes the bound is never below the exact count either (${views} views)`, views > 400 && low === 0);
  }
  // Three payers at amounts to 300, a goal after every change beside "everyone paid" and a round-end total. For anyone
  // every way is counted (27 million): 0.17%, NARROWS. For a member the own amount can stand anywhere at any value,
  // too many placements to try: the bound decides, a LEAK that says it is a bound, never a NARROWS that could be a miss
  // (carried by the member's finding with one hidden amount behind one answer, as GF-59's count is).
  {
    const s = plain(3, 300, 3, [goalF(301, { when: 'every_change' }), paidF(), { fact: 'total', when: 'round_end' }]);
    const big = gf.check(s), f = big.findings.find((x) => x.code === 'GF-L13' && /^member_/.test(x.variant) && /bound that can only be high/.test(x.why)), st = bounds.boundsModel(gf.validate(s)).stats.get('anyone');
    t('GF-63: above what can be counted, a LEAK from the bound says "at most" and that the true chance can be lower; below, the count (anyone: 0.17%, no LEAK)', f?.severity === 'leak' && /at most about [0-9.]+% before any call/.test(f.why) && /the true chance can be lower/.test(f.why)
      && !kind(big, 'GF-L13', 'round') && st.odds < bounds.LIKELY && st.joint > 0.0016 && st.joint < 0.0017);
  }
}

// Round 10, after the review's region was in: rounds of four hidden amounts, and runs of rounds with nothing
// published at a round's end (the goal and the cap are about the running total over every round), counted exactly.
// Each was a LEAK the model missed; the brute force's figures, over one round or two.
// covers: GF-63@63ba04
{
  const exact = (s, rounds, audience, truth) => Math.abs(bounds.boundsModel(gf.validate(s), { rounds }).stats.get(audience).odds - truth) < 1e-12;
  const four = plain(4, 7, 3, [goalF(23, { when: 'round_end' }), capF(16, { when: 'every_change' }), paidF()]);
  t('GF-63: a round of four hidden payers (rounds of 3 or 4): 56 in 4,096 (1.37%), a LEAK (it was 0.85%, rounds of 3 only)', exact(four, 1, 'anyone', 56 / 4096) && Math.abs(oracle(gf.validate(four)).odds0 - 56 / 4096) < 1e-12);
  const run1 = plain(3, 7, 3, [goalF(17, { when: 'every_change' }), { fact: 'total', when: 'once' }]);
  t('GF-63: two rounds of 3 payers, a goal after every change, the total at the close: one run of 6, 5,178 in 262,144 (1.98%, one round 0.94%)', exact(run1, 2, 'anyone', 5178 / 262144) && exact(run1, 2, 'member', 485 / 4096));
  const run2 = plain(3, 7, 3, [goalF(18, { when: 'every_change' }), paidF(), { fact: 'total', when: 'once' }]);
  t('GF-63: the same with "everyone paid" at each round\'s end: a yes/no for each round, 7,454 in 262,144 (2.8%)', exact(run2, 2, 'anyone', 7454 / 262144) && exact(run2, 2, 'member', 672 / 4096));
  const run3 = plain(4, 2, 3, [goalF(9, { when: 'every_change' }), paidF()]);
  t('GF-63: a run of 4 then 3 hidden amounts (rounds of 3 or 4): 24 in 2,187 (1.10%), a LEAK; the member 25 in 243', exact(run3, 2, 'anyone', 24 / 2187) && exact(run3, 2, 'member', 25 / 243) && Math.abs(oracle(gf.validate(run3), { rounds: 2 }).odds0 - 24 / 2187) < 1e-12);
  const runText = kind(gf.check(run3), 'GF-L13', 'round');
  t('GF-63: a run of rounds is named as one ("one run from the start") and counted, not bounded', runText?.severity === 'leak' && /are one run from the start/.test(runText.why) && /Counted over every way they can fall/.test(runText.why));
  // A run past what can be counted is a known limit (README): 2 holders, 1 revealed, amounts to 100: 1.98% over two
  // rounds by the brute force (202 in 10,201), and still NARROWS here.
  const past = kind(run(small(2, 2, 100, [goalF(101, { when: 'every_change' }), { fact: 'amount', holders: 1 }])), 'GF-L13', 'floor');
  t('GF-63 known limit: a run over rounds at amounts to 100 is past the count; still NARROWS (the brute force: 1.98% over two rounds)', past?.severity === 'narrows');
}

// Round 10: designs where the round-10 counting changes the figure, each equal to the brute force's.
{
  const exact = (s, rounds, audience) => { const v = gf.validate(s); return Math.abs(bounds.boundsModel(v, { rounds }).stats.get(audience).odds - oracle(v, { rounds, audience }).odds0) < 1e-12; };
  t('GF-63: known amounts before a hidden one, each followed by an answer (a member, cap 13 after every change, "everyone paid", 2 revealed): 40%, as the brute force', exact(plain(4, 4, 4, [capF(13, { when: 'every_change' }), paidF(), { fact: 'amount', holders: 2 }]), 1, 'member'));
  t('GF-63: the goal\'s answer at the round\'s end counted with the others (a cap of 0 after every change beside it): 11.25%, as the brute force', exact(plain(4, 8, 3, [goalF(30, { when: 'round_end' }), capF(0, { when: 'every_change' }), paidF(), { fact: 'amount', holders: 1 }]), 1, 'anyone'));
  t('GF-63: a round after a round-end total starts at the total of the round before, with no known amounts the observer does not have: 14.1% over two rounds, as the brute force', exact(plain(4, 3, 3, [goalF(4, { when: 'every_change' }), capF(13, { when: 'every_change' }), { fact: 'total', when: 'round_end' }]), 2, 'anyone'));
  t('GF-63: six payers in one round, "everyone paid" answered once beside a total: 7.8% (80 in 1024), as the brute force', exact(plain(6, 3, 6, [goalF(10, { when: 'every_change' }), paidF({ when: 'once' }), { fact: 'total', when: 'once' }]), 1, 'anyone'));
  t('GF-63: a run of two rounds with "everyone paid" at each round\'s end: the member\'s known amounts are 1 or more too (100%, as the brute force)', exact(plain(4, 3, 4, [goalF(12, { when: 'every_change' }), paidF(), { fact: 'amount', holders: 2 }]), 2, 'member'));
  t('GF-63: "everyone paid" answered once is about the last round of a run only: 31.25% for a member over two rounds, as the brute force', exact(plain(2, 3, 2, [goalF(7, { when: 'every_change' }), paidF({ when: 'once' }), { fact: 'amount', holders: 0 }]), 2, 'member'));
  // A round of three at amounts to 400 is past the count (401^3 ways), so the bound decides, and says so.
  const past = gf.check(plain(3, 400, 3, [goalF(400, { when: 'every_change' }), capF(0, { when: 'every_change' }), paidF()])).findings.find((f) => f.code === 'GF-L13' && f.variant === 'ceiling');
  t('GF-63: a round size past the count leaves the bound to decide: anyone\'s ceiling is a LEAK from a bound that can only be high', past?.severity === 'leak' && /bound that can only be high/.test(past.why));
  // The spec-only pass (round 10): a window after a round-end total needs that total at one value first. Four payers
  // at 0 to 9 make 3 one time in 500 (20 in 10,000), not 1 in 10: 0.32% for anyone, as the brute force; no LEAK.
  {
    const s4 = plain(4, 9, 4, [goalF(4, { when: 'every_change' }), { fact: 'total', when: 'round_end' }]);
    const leaks = gf.check(s4).findings.filter((f) => f.code === 'GF-L13' && f.severity === 'leak' && !/^member/.test(f.variant));
    t('GF-44/GF-49: four payers, goal 4 after every change, round-end totals: the window after a total of 3 is NARROWS (0.32%, as the brute force), not "about 1.00%"', leaks.length === 0 && exact(s4, 1, 'anyone'));
  }
  // The spec-only pass (round 10): seven votes are 128 ways, counted (1 in 128, NARROWS), not left to the bound.
  t('GF-63: a round of seven votes with a goal of 1 answered once is counted: 1 in 128 for anyone, as the brute force, and no LEAK for anyone', exact(plain(7, 1, 7, [goalF(1)]), 1, 'anyone') && !gf.check(plain(7, 1, 7, [goalF(1)])).findings.some((f) => f.code === 'GF-L13' && f.severity === 'leak' && !/^member/.test(f.variant)));
  // Nothing published about the round's sum: per slot, only a slot's own "not paid" leaves its amount at a value, GF-42's
  // figure 1 - (1 - 1/299)^3 = 0.99999% (NARROWS) at amounts to 298, not a bound of "at most about 1.00%".
  {
    const ps = (M) => gf.check(plain(6, M, 3, [paidF({ per_slot: true }), { fact: 'amount', holders: 3 }])).findings.find((f) => f.code === 'GF-L09' && f.variant === 'floor');
    const n298 = ps(298), l297 = ps(297);
    t('GF-42/GF-63: per slot, 3 hidden of 6, nothing else published: max 298 NARROWS and max 297 LEAK, by the slot\'s own figure, no bound', n298?.severity === 'narrows' && l297?.severity === 'leak' && !/bound that can only be high/.test(n298.why + l297.why));
  }
  // A goal answered once (no total) names the goal as the round finding's `about`.
  {
    const r = gf.check(plain(8, 10, 6, [goalF(5), { fact: 'amount', holders: 4 }])).findings.find((f) => f.code === 'GF-L13' && f.variant === 'round');
    t('GF-63: a goal answered once, with no total: the round finding is about the goal, not "total"', r?.about === 'at_least_goal' && /bound that can only be high/.test(r.why));
    // The review's L1: the bound is for the fewest hidden amounts not counted in full. Two are counted here (1 in 121,
    // as the brute force); three are not, and their bound is under 1 in 100. Taken for two it said 1.65%, a LEAK.
    const two = plain(7, 10, 5, [goalF(5), { fact: 'amount', holders: 3 }]);
    t('L1: two hidden amounts counted, three bounded: 0.83%, no LEAK for anyone', Math.abs(bounds.boundsModel(gf.validate(two)).stats.get('anyone').odds - 1 / 121) < 1e-12 && !gf.check(two).findings.some((f) => f.severity === 'leak' && /^GF-L(09|13)$/.test(f.code) && !/member/.test(`${f.variant} ${f.what}`)));
  }
  // One hidden actor beside revealed ones with "everyone paid" and a round-end total: the total pins it (GF-L03);
  // GF-L09 floor keeps the paid answer's own chance (1 in 101, NARROWS), not "exactly 1, 101 in 101".
  {
    const r = gf.check(plain(6, 100, 3, [paidF(), { fact: 'total', when: 'round_end' }, { fact: 'amount', holders: 2 }])).findings;
    const fl = r.find((f) => f.code === 'GF-L09' && f.variant === 'floor');
    t('GF-42/GF-L03: paid, a round-end total and one hidden actor: GF-L03 LEAK, GF-L09 floor NARROWS without "exactly 1"', r.some((f) => f.code === 'GF-L03' && f.severity === 'leak') && fl?.severity === 'narrows' && !/exactly 1 /.test(fl.what));
  }
  // The bound's own figure, where nothing can be counted (5 hidden of 5, amounts to 14): a regression pin for its
  // terms (runs of cuts among them).
  const big = gf.check(plain(5, 14, 5, [goalF(65, { when: 'every_change' }), paidF(), { fact: 'amount', holders: 2 }])).findings.find((f) => /bound that can only be high/.test(f.why));
  t('GF-63: the bound, with runs of cuts, edges and "everyone paid": "at most about 82%"', /at most about 82% before any call/.test(big?.why || ''));
  // A member's round finding is shown only where anyone's is not.
  const both = gf.check(plain(3, 6, 3, [goalF(15, { when: 'every_change' }), { fact: 'total', when: 'once' }])).findings.filter((f) => f.code === 'GF-L13' && /round$/.test(f.variant));
  t('GF-63: anyone\'s round finding shown, the member\'s not beside it', both.length === 1 && both[0].variant === 'round');
}

// The outside review of round 10. Each design is the review's own or a smaller one with the same fault; each figure is
// the brute force's.
// covers: GF-63@63ba04 GF-59@fc84af GF-49@ca0885
{
  const model = (s, rounds, audience = 'anyone') => bounds.boundsModel(gf.validate(s), { rounds }).stats.get(audience).odds;
  const exact = (s, rounds, audience = 'anyone') => Math.abs(model(s, rounds, audience) - oracle(gf.validate(s), { rounds, audience }).odds0) < 1e-12;
  const leaks = (s) => gf.check(s).findings.filter((f) => f.severity === 'leak' && /^GF-L(09|13)$/.test(f.code) && !/member/.test(`${f.variant} ${f.what}`));
  const every = { when: 'every_change' };
  // H1: a goal or cap answered once is answered at the close, so a run of rounds is still counted; one that can never
  // turn changes nothing.
  const run = [goalF(16, every), paidF({ when: 'once' })];
  const alone = plain(2, 9, 2, run), far = plain(2, 9, 2, [...run, capF(1000000)]);
  t('H1: a cap of 1,000,000 answered once beside a goal after every change and "everyone paid": still 2.92% over two rounds, still a LEAK', exact(far, 2) && Math.abs(model(far, 2) - model(alone, 2)) < 1e-12 && Math.abs(model(far, 2) - 292 / 10000) < 1e-12 && leaks(far).length > 0);
  t('H1: the same with a goal of 0 answered once beside a cap after every change', exact(plain(2, 9, 2, [capF(15, every), paidF({ when: 'once' }), goalF(0)]), 2) && leaks(plain(2, 9, 2, [capF(15, every), paidF({ when: 'once' }), goalF(0)])).length > 0);
  const near = plain(2, 13, 2, [goalF(15, every), paidF(), capF(28)]);
  t('H1: a cap answered once that can turn (28) is counted with the run: 2.54% over two rounds, a LEAK', exact(near, 2) && leaks(near).length > 0);
  // A run that ends in an answer at the close is whole rounds: its last round has its kMin actors too.
  t('H1: a run closed by a goal answered once, rounds of 2 of 3: as the brute force, for anyone and a member', exact(plain(3, 3, 2, [capF(5, every), goalF(8)]), 2) && exact(plain(2, 5, 2, [capF(6, every), goalF(9)]), 2, 'member'));
  // The review's L5: one of the default unit is "1 unit"; a unit the design names stays as it is written.
  const worded = (extra) => gf.check(plain(3, 1, 3, [goalF(1, every), paidF()], extra)).findings.map((f) => `${f.what} ${f.why} ${f.fix}`).join(' ');
  t('L5: "exactly 1 unit", never "1 units"; "1 votes" when the design says votes', /exactly 1 unit\b/.test(worded({})) && !/\b1 units\b/.test(worded({})) && /exactly 1 votes\b/.test(worded({ unit: 'votes' })));
  // The review's L2: with nothing published at the close, a run may stop inside its last round.
  const stops = [plain(3, 4, 3, [goalF(5, every), capF(4, every), { fact: 'amount', holders: 1 }]), plain(3, 2, 3, [goalF(3, every), capF(5, every)])];
  t('L2: a run whose last round is cut short: 24% and 7.4% over two rounds, as the brute force (20% and 3.7% with whole rounds only)', stops.every((s) => exact(s, 2)) && Math.abs(model(stops[0], 2) - 0.24) < 1e-12);
  // H2: a round need not hold every revealed holder; with the hidden one alone, a cap of 1 and a paid yes or no leave 1 and 0.
  const h2 = [plain(2, 150, 1, [capF(1), paidF({ when: 'once' }), { fact: 'amount', holders: 1 }]), plain(4, 120, 3, [goalF(4), paidF({ when: 'once' }), { fact: 'amount', holders: 3 }])];
  t('H2: one hidden holder beside a revealed one who can sit the round out: 2 in 151, a LEAK', exact(h2[0], 1) && Math.abs(model(h2[0], 1) - 2 / 151) < 1e-12 && leaks(h2[0]).length > 0);
  t('H2: the same with 3 revealed and rounds of 3 (goal 4): 2 in 121, a LEAK', Math.abs(model(h2[1], 1) - 2 / 121) < 1e-12 && leaks(h2[1]).length > 0);
  t('H2: a round still needs its smallest number of actors: 1 hidden of 3 beside a revealed one in rounds of 2: 1 in 4, as the brute force, not 2', exact(plain(3, 3, 2, [capF(1), paidF({ when: 'once' }), { fact: 'amount', holders: 1 }]), 1) && Math.abs(model(plain(3, 3, 2, [capF(1), paidF({ when: 'once' }), { fact: 'amount', holders: 1 }]), 1) - 1 / 4) < 1e-12);
  // H1 at round ends (the maintainer's yes): a run goes on across a goal or cap answered at round ends, and each of
  // those answers counts where it is given, at the end of its own round.
  const across = (cap) => plain(2, 7, 2, [goalF(13, every), capF(cap, { when: 'round_end' }), paidF()]);
  t('H1: a cap of 42 answered at round ends beside a goal after every change: 138 in 4,096 (3.37%) over two rounds, a LEAK', exact(across(42), 2) && Math.abs(model(across(42), 2) - 138 / 4096) < 1e-12 && leaks(across(42)).length > 0);
  t('H1: a cap of 9 that turns at the first round\'s end adds to it: 143 in 4,096', exact(across(9), 2) && Math.abs(model(across(9), 2) - 143 / 4096) < 1e-12);
  // Two rounds of one hidden and one revealed holder each, where one round could hold both hidden ones: 11 in 25.
  const fewer = plain(3, 4, 2, [goalF(9, every), capF(5, { when: 'round_end' }), { fact: 'amount', holders: 1 }]);
  t('H1: a run whose rounds hold fewer hidden amounts than one round can: 11 in 25, as the brute force (one round: 1 in 5)', exact(fewer, 2) && Math.abs(model(fewer, 2) - 11 / 25) < 1e-12 && exact(fewer, 1));
  // M1: after a round-end total, one fixed amount is followed over every start, not the best amount at each start.
  const after = [7, 9, 12].map((g) => plain(3, 4, 3, [goalF(g, every), { fact: 'total', when: 'round_end' }]));
  t('M1: a round after a round-end total is the brute force\'s figure over two rounds (goal 9, max 4: 7.43%, it said 10.2%)', after.every((s) => exact(s, 2)));
  t('M1: 3 payers to 14, goal 31 after every change, round-end totals: 0.57% (it said 1.00%, a LEAK "counted")', leaks(plain(3, 14, 3, [goalF(31, every), { fact: 'total', when: 'round_end' }])).length === 0);
  t('H1: a round\'s end comes after its last known amounts: 24% and 40% over two rounds, as the brute force (40% and 60% with the answer before them)', exact(plain(2, 4, 1, [goalF(9, every), capF(0, { when: 'round_end' }), { fact: 'amount', holders: 1 }]), 2) && exact(plain(2, 4, 2, [goalF(8, every), capF(2, { when: 'round_end' }), { fact: 'amount', holders: 1 }]), 2));
  t('H1: a known amount of 0 answers its own round\'s "everyone paid", no other: 9 in 16 over two rounds of votes, as the brute force', exact(plain(3, 1, 3, [goalF(3, every), { fact: 'amount', holders: 1 }, paidF()]), 2) && Math.abs(model(plain(3, 1, 3, [goalF(3, every), { fact: 'amount', holders: 1 }, paidF()]), 2) - 9 / 16) < 1e-12);
  // N1 (every earlier round, the maintainer's yes): after a round-end total, a far goal is likeliest some rounds in.
  // `later`: the figure for each round worked out apart from bounds.mjs, for rounds of k hidden amounts, a goal after
  // every change and a total at each round's end: the round's own ways, over how the total before it is spread.
  const later = (k, max, g, upTo) => {
    const v = max + 1, share = (D) => {   // each hidden amount's share of the ways that leave it one value, from a total of D
      const seen = new Map(), all = [];
      for (let q = 0; q < v ** k; q++) { const x = Array.from({ length: k }, (_, i) => Math.floor(q / v ** i) % v); let sum = D; const key = x.map((y) => (sum += y) >= g).join() + sum; all.push([key, x]); if (!seen.has(key)) seen.set(key, x.map(() => new Set())); seen.get(key).forEach((set, i) => set.add(x[i])); }
      return Array.from({ length: k }, (_, i) => all.filter(([key]) => seen.get(key)[i].size === 1).length / all.length);
    };
    const from = Array.from({ length: g + 1 }, (_, D) => share(D));   // past the goal nothing changes
    let before = [1], top = 0;
    for (let r = 1; r <= upTo; r++) {
      for (let i = 0; i < k; i++) top = Math.max(top, before.reduce((p, q, D) => p + q * from[Math.min(D, g)][i], 0));
      for (let i = 0; i < k; i++) { const next = new Array(before.length + max).fill(0); before.forEach((p, D) => { for (let y = 0; y < v; y++) next[D + y] += p / v; }); before = next; }
    }
    return top;
  };
  const totals = (N, max, g, more = []) => plain(N, max, N, [goalF(g, every), { fact: 'total', when: 'round_end' }, ...more]);
  const anyRound = (s) => bounds.boundsModel(gf.validate(s)).stats.get('anyone').odds;
  t('N1: three payers to 8, a goal of 55 after every change, round-end totals: 1.27% in the fifth round, a LEAK (it said 0.27%)', Math.abs(anyRound(totals(3, 8, 55)) - later(3, 8, 55, 12)) < 1e-12 && Math.abs(later(3, 8, 55, 12) - 0.0126792) < 1e-6 && leaks(totals(3, 8, 55)).length > 0);
  t('N1: the same for goals from 5 to 80, two or three payers: the model\'s figure is the round-by-round one', [[3, 4, 30], [3, 5, 41], [3, 3, 5], [2, 9, 80], [2, 6, 47], [2, 12, 33]].every(([N, max, g]) => Math.abs(anyRound(totals(N, max, g)) - later(N, max, g, 25)) < 1e-12));
  t('N1: a goal of 200 at amounts to 3 needs over 100 hidden amounts before it: the round-by-round figure', Math.abs(anyRound(totals(2, 3, 200)) - later(2, 3, 200, 90)) < 1e-9);
  t('N1: more rounds never lower a figure: 2 hidden and 1 known amount to 20, goal 30: 5.2% in the first round, as the brute force, and over two', exact(totals(3, 20, 30, [{ fact: 'amount', holders: 1 }]), 1) && model(totals(3, 20, 30, [{ fact: 'amount', holders: 1 }]), 2) >= model(totals(3, 20, 30, [{ fact: 'amount', holders: 1 }]), 1));
  t('N1: over two and three rounds, with and without a revealed holder: as the brute force', exact(totals(2, 5, 24), 3) && exact(totals(3, 4, 17, [{ fact: 'amount', holders: 1 }]), 2) && exact(totals(2, 4, 13), 3, 'member'));
  t('N1: three payers to 14, goal 31: 0.57% in every round, still no LEAK', Math.abs(anyRound(totals(3, 14, 31)) - later(3, 14, 31, 8)) < 1e-12);
  t('N1: a goal a million away needs hundreds of thousands of amounts to land on one total: no LEAK (one amount alone would say 1.00%)', leaks(totals(3, 9, 1000000)).length === 0);
  // With a known amount in each round and more placements than can be tried in full: a known 1 right after the first
  // hidden amount pins it from nearly any start. Worked out here for that one placement, over every known sum before.
  const oneAfter = (max, g) => {
    const v = max + 1, share = (D) => { const seen = new Map(); for (let x = 0; x < v; x++) for (let z = 0; z < v; z++) { const key = `${D + x >= g}${D + x + 1 >= g}${x + z}`, o = seen.get(key); if (!o) seen.set(key, [x, 1]); else { if (o[0] !== x) o[0] = -1; o[1]++; } } let n = 0; for (const [x, k] of seen.values()) if (x >= 0) n += k; return n / v ** 2; };
    const at = Array.from({ length: g + 1 }, (_, D) => share(D));
    let top = 0;
    for (let K = 0; K <= max; K++) { let f = 0; for (let t = 0; t <= 2 * max; t++) f += ((Math.min(t, max) - Math.max(0, t - max) + 1) / v ** 2) * at[Math.min(g, t + K)]; top = Math.max(top, f); }
    return top;
  };
  const known1 = (max, g) => totals(3, max, g, [{ fact: 'amount', holders: 1 }]);
  t('N1: 2 hidden and 1 known amount to 50, goal 110, round-end totals: 1.64% in the second round, a LEAK (it said 0.08%); to 60, goal 150: 1.35%; to 80, goal 170: 0.99%, no LEAK', [[50, 110], [60, 150], [80, 170]].every(([max, g]) => Math.abs(model(known1(max, g), 2) - oneAfter(max, g)) < 1e-9) && gf.check(known1(50, 110)).findings.some((f) => f.severity === 'leak' && /^GF-L13$/.test(f.code) && !/member/.test(f.variant) && f.variant !== 'sum') && oneAfter(80, 170) < 0.01);
  t('N1: 200 known amounts and 3 hidden ones a round, to 9,000, goal 60,000: 1.48%, counted in under 5 seconds', (() => { const t0 = Date.now(), x = model(plain(203, 9000, 203, [goalF(60000, every), { fact: 'total', when: 'round_end' }, { fact: 'amount', holders: 200 }]), Infinity); return x > 0.0145 && x < 0.0151 && Date.now() - t0 < 5000; })());
  t('N1: past 2,000 starts a goal\'s and a cap\'s starts are stepped through together: 2.53% with 100 known and 4 hidden amounts to 4,500 (4.1% when some are counted twice)', Math.abs(model(plain(104, 4500, 104, [goalF(90000, every), capF(92001, every), { fact: 'total', when: 'round_end' }, { fact: 'amount', holders: 100 }]), Infinity) - 0.02527) < 1e-4);
  // The chance of one sum of very many amounts: the curve against the exact figure, where it is asked (near the middle).
  t('N1: the chance of one sum of 60 to 900 amounts by the curve is the exact one, within 1 in 1,000', [[60, 100], [150, 40], [900, 5], [500, 9]].every(([n, max]) => [0, 1, -1, 2].every((z) => { const at = Math.round((n * max) / 2 + (z * Math.sqrt((n * max * (max + 2)) / 12)) / 2), real = bounds.chanceSum(n, 0, max, at, at); return n * max > 4000 && Math.abs(bounds.chanceAt(n, 0, max, at) / real - 1) < 1e-3; })) && bounds.chanceAt(3, 2, 5, 6) === 1 / 64 && bounds.chanceAt(3, 2, 5, 5) === 0 && bounds.chanceAt(40, 0, 3, 121) === 0);
  // The open false LEAK of round 10 (three holders to 3, one revealed, cap 18, goal 5 at round ends): a known sum that
  // takes two rounds has both rounds' hidden amounts behind it. 1 in 256 over two rounds, and really 1.17% over three.
  const known2 = plain(3, 3, 3, [capF(18, every), goalF(5, { when: 'round_end' }), { fact: 'amount', holders: 1 }]);
  t('N2: a known sum over two rounds needs both rounds\' hidden amounts: 1 in 256 over two rounds as the brute force (it said 1 in 64), 48 in 4,096 over three', exact(known2, 2) && Math.abs(model(known2, 2) - 1 / 256) < 1e-12 && Math.abs(model(known2, 3) - 48 / 4096) < 1e-12);
  t('N2: a start that needs more known amounts than the rounds before can hold: 1 in 256, as the brute force (it said 1 in 64)', exact(plain(3, 3, 3, [goalF(15, { when: 'round_end' }), capF(9, { when: 'round_end' }), { fact: 'amount', holders: 1 }]), 2));
  t('N2: a start that needs more rounds before it than are played: 0.82% over three rounds, as the brute force (it said 2.7%)', exact(plain(2, 2, 2, [capF(8, every), paidF()]), 3));
  t('N2: a known sum in a window that takes two rounds, over three: 1.37%, as the brute force (2.6% when it is taken for one round)', exact(plain(3, 2, 3, [goalF(11, every), capF(14, { when: 'round_end' }), { fact: 'amount', holders: 1 }]), 3));
  t('N2: a floor and a ceiling that need different totals before them are not both given the likelier one: 1 in 8 and 1 in 4, as the brute force (twice that)', exact(plain(3, 1, 3, [goalF(1, { when: 'round_end' }), capF(3, every)]), 1) && exact(plain(2, 1, 2, [goalF(4, every), capF(0)]), 2));
  // The brute force's 0.6943% over eight rounds takes it three seconds, so the figure is written here.
  t('N2: a start many rounds in: two voters, a goal of 13, a cap of 9 at round ends: 0.69% over eight rounds (0.10% from the first rounds alone)', Math.abs(model(plain(2, 1, 2, [goalF(13, every), capF(9, { when: 'round_end' })]), 8) - 0.006943) < 1e-6);
  // H4: runs of up to 30 million ways are counted, however many amounts are in them. The figures are a second brute
  // force's (they take this one minutes): 158,808 in 7^8 and 24,056 in 11^6.
  const h4 = [plain(4, 6, 4, [goalF(24, every), paidF(), { fact: 'total', when: 'once' }]), plain(3, 10, 3, [goalF(22, every), paidF(), { fact: 'total', when: 'once' }])];
  t('H4: two rounds of 4 payers to 6 (2.75%) and of 3 payers to 10 (1.36%) are counted, both LEAKs for anyone', Math.abs(model(h4[0], 2) - 158808 / 7 ** 8) < 1e-12 && Math.abs(model(h4[1], 2) - 24056 / 11 ** 6) < 1e-12 && h4.every((s) => leaks(s).some((f) => /Counted over every way/.test(f.why))));
  const edge = (max) => plain(3, max, 3, [goalF(40, every), paidF(), { fact: 'total', when: 'once' }]);
  t('H4 known limit: two rounds of 3 payers are counted up to amounts.max 16 (17^6 is 24 million ways: 150,404 of them) and not at 17 (0.18%, where the second brute force has 0.54%)', Math.abs(model(edge(16), 2) - 150404 / 17 ** 6) < 1e-12 && model(edge(17), 2) < 0.002);
  // H3 and M2: with removes, one round's hidden net changes are counted together, and a window after an answer starts
  // as likely as it is.
  const h3 = [[plain(2, 16, 2, [goalF(3, every), { fact: 'total', when: 'round_end' }], withRemoves('holder_own')), 4 / 289], [plain(3, 10, 3, [goalF(9, every), capF(19, every), { fact: 'total', when: 'once' }], withRemoves('holder_own')), 34 / 1331], [plain(3, 5, 3, [goalF(1, every), capF(6, every), { fact: 'total', when: 'once' }], withRemoves('organiser')), 34 / 1331]];
  t('H3: with removes, by the holders or the organiser, the hidden net changes of a round are counted together: 1.38%, 2.55%, 2.55%, LEAKs for anyone', h3.every(([s, x]) => exact(s, 1) && Math.abs(model(s, 1) - x) < 1e-12 && leaks(s).length > 0));
  t('H3: with removes and revealed holders, known changes one at a time count too: 2 in 81', exact(plain(3, 40, 2, [goalF(50, every), { fact: 'amount', holders: 2 }], withRemoves('organiser')), 1));
  // The same review's M3: with two known amounts after x, the second can put a cut at an edge where the first one landed.
  t('M3: one hidden amount, then two known ones placed one against the other: 1 in 2, as the brute force (1 in 3 without)', exact(plain(3, 5, 3, [goalF(12, { when: 'round_end' }), capF(3, every), { fact: 'amount', holders: 2 }]), 1));
  // The outside review of the four changes (M2): x's own answer comes first, so a run of known changes that goes below it
  // never ends back at it. A goal over the cap: GF-L16 speaks there too, so only the figure was wrong (2 in 13).
  t('M2: with removes, known changes don\'t end where they started: 1 in 13, as the brute force', exact(plain(2, 6, 1, [goalF(6, { when: 'round_end' }), capF(1, every), { fact: 'amount', holders: 1 }], withRemoves('organiser')), 1));
  t('H3: with removes, one hidden change beside a known one, and known changes below 0: 2 in 11 and 16 in 225, as the brute force', exact(plain(2, 5, 2, [goalF(5, every), { fact: 'amount', holders: 1 }], withRemoves('organiser')), 1) && exact(plain(3, 7, 1, [goalF(17, every), capF(0, every), { fact: 'amount', holders: 1 }], withRemoves('organiser')), 1));
  t('H3: with removes, known changes of a round can take the total up or down: 4 in 13, as the brute force', exact(plain(4, 6, 3, [goalF(5, every), { fact: 'amount', holders: 3 }], withRemoves('organiser')), 1) && Math.abs(model(plain(4, 6, 3, [goalF(5, every), { fact: 'amount', holders: 3 }], withRemoves('organiser')), 1) - 4 / 13) < 1e-12);
  t('H3: with removes, round sizes past the count are left to the bound, and the finding says so', gf.check(plain(6, 100, 3, [goalF(100, every)], withRemoves('holder_own'))).findings.some((f) => f.severity === 'leak' && f.variant === 'floor' && /bound that can only be high/.test(f.why)));
  const m2 = plain(4, 4, 3, [goalF(2), capF(9, every), { fact: 'total', when: 'once' }], withRemoves('organiser'));
  t('M2: organiser removes, a window after an earlier answer: 2 in 729, no LEAK for anyone (it said 1.2%, a LEAK)', exact(m2, 1) && Math.abs(model(m2, 1) - 2 / 729) < 1e-12 && leaks(m2).length === 0);
  // H5: many hidden holders. Each in its own process with a clock.
  const slow = [plain(169893, 4, 3, [goalF(679572, every), { fact: 'total', when: 'once' }]), plain(100000, 1, 3, [goalF(50001, every)]),
    plain(1682, 4, 5, [goalF(4), capF(6728, every), paidF({ when: 'once' }), { fact: 'amount', holders: 67 }]), plain(868, 1282, 368, [goalF(1112776, { asks: 3 }), { fact: 'total', when: 'every_change' }, { fact: 'amount', holders: 330 }])];
  const took = slow.map((s, i) => { const t0 = Date.now(), r = spawnSync(process.execPath, [CLI, tmp(`slow-${i}.json`, JSON.stringify(s))], { encoding: 'utf8', env: {}, timeout: 10000 }); return [Date.now() - t0, r.signal ? 'stopped' : r.status]; });
  t(`H5: many hidden holders (169,893; 100,000; 1,682; 868) finish (${took.map(([ms]) => `${ms} ms`).join(', ')}) with exit 1`, took.every(([, exit]) => exit === 1));
  // The sum chance's formula near either end, and its sums kept every 32 amounts, against adding one amount at a time.
  const slowly = (n, w, lo, hi) => { let d = [1]; for (let i = 0; i < n; i++) { const next = new Array(d.length + w - 1).fill(0); d.forEach((p, at) => { for (let v = 0; v < w; v++) next[at + v] += p / w; }); d = next; } return d.reduce((p, q, at) => (at >= lo && at <= hi ? p + q : p), 0); };
  let off = 0, sums = 0;
  for (const [n, w] of [[1, 5], [2, 2], [3, 4], [5, 3], [40, 3], [33, 2], [70, 2]]) for (let lo = -1; lo <= n * (w - 1) + 1; lo += n > 9 ? 7 : 1) for (const hi of [lo, lo + 2, lo + 9, Infinity]) { sums++; if (Math.abs(bounds.chanceSum(n, 0, w - 1, lo, hi) - slowly(n, w, lo, hi)) > 1e-12) off++; }
  // Hundreds of sizes one after another, and a small sum of very many amounts, on a clock in this process.
  const t0 = Date.now();
  let last = 0;
  for (let k = 1; k <= 2000; k++) last = bounds.chanceSum(k, 0, 4, 2 * k, 2 * k);
  const many = Date.now() - t0, t1 = Date.now(), tiny = bounds.chanceSum(200000, 0, 1, 0, 1), one = Date.now() - t1;
  t(`H5: 2,000 sizes of a sum one by one (${many} ms), and the lowest sums of 200,000 amounts (${one} ms), each under 4 seconds`, many < 4000 && one < 4000 && last > 0 && tiny >= 0 && tiny < 1e-290);
  t(`H5: the chance of a sum is the same worked out the short way and one amount at a time (${sums} sums)`, sums > 200 && off === 0);
}

// The last round before 0.2.0 (after the outside review of round 10): what is not counted is said, and that review's
// H1, H2 and H3. Figures marked "by hand" are worked out here or in the brute force, not by bounds.mjs.
// covers: GF-64@77f367 GF-63@63ba04 GF-59@fc84af GF-49@ca0885
{
  const every = { when: 'every_change' }, atEnds = { fact: 'total', when: 'round_end' }, shown = (n) => ({ fact: 'amount', holders: n });
  const stats = (s, rounds) => bounds.boundsModel(gf.validate(s), rounds ? { rounds } : {}).stats, odds = (s, rounds, who = 'anyone') => stats(s, rounds).get(who).odds;
  const near = (x, y) => Math.abs(x - y) < 1e-9, limits = (r) => r.findings.filter((f) => f.code === 'GF-L18');
  const leakOf = (s, re) => gf.check(s).findings.some((f) => f.severity === 'leak' && re.test(`${f.code} ${f.variant}`));
  // GF-L18. 3 payers to 15, goal 44: 4.45% for a member over two rounds by the brute force, and too many ways to count here.
  const big = plain(3, 15, 3, [goalF(44, every), { fact: 'total', when: 'once' }]), rep = gf.check(big), last = (r) => gf.formatText(r).trim().split('\n').pop();
  t('GF-L18: a run too big to count is a LIMIT finding that fails the run, and says so in plain words', limits(rep).length === 1 && limits(rep)[0].severity === 'limit' && limits(rep)[0].variant === 'run' && rep.exit === 1 && /^NOT CHECKED: /.test(limits(rep)[0].what) && /a LEAK can be here/.test(limits(rep)[0].what) && rep.not_counted === true);
  t('GF-L18: the last line says it was not a full check', /NOT A FULL CHECK/.test(last(rep)));
  const all = gf.check({ ...big, accept: rep.findings.filter((f) => f.severity !== 'note').map((f) => ({ rule: f.code, ...(f.variant ? { variant: f.variant } : {}), ...(f.about ? { about: f.about } : {}), severity: f.severity, why: 'read and accepted' })) });
  t('GF-L18: with every finding accepted the exit is 0, and the last line still says it was not a full check', all.exit === 0 && all.not_counted === true && /nothing found/.test(last(all)) && /NOT A FULL CHECK/.test(last(all)));
  const once = gf.check(plain(3, 15, 3, [goalF(44), { fact: 'total', when: 'once' }]));
  t('GF-L18: gone when the goal is answered once, as its fix says, and then nothing says "not a full check"', limits(once).length === 0 && once.not_counted === false && !/NOT A FULL CHECK/.test(last(once)));
  t('GF-L18: not said where the bound rules a LEAK out: 3 payers to 1,000', limits(gf.check(plain(3, 1000, 3, [goalF(2999, every), { fact: 'total', when: 'once' }]))).length === 0);
  const passed = stats(plain(3, 10, 3, [goalF(10, every), { fact: 'total', when: 'once' }]));
  t('GF-L18: said for a member, not for anyone, where the goal is long past in every run anyone\'s count left out', passed.get('member').lost === 4 && passed.get('anyone').lost === undefined);
  t('GF-L18: a round of up to 12 hidden amounts was counted, a goal far beyond it was not', stats(plain(2, 1, 2, [goalF(40, every)])).get('anyone').lost === 12);
  // Over a set number of rounds (as the brute force plays), each way a run can be left out: too many ways, too many
  // places for the known amounts, and the same few hidden amounts spread over more rounds.
  const left = (s, who, rounds = 2) => stats(s, rounds).get(who).lost, twice = { fact: 'total', when: 'once' };
  t('GF-L18: over two rounds, a run is left out for too many ways, or for too many places of the known amounts, and one that fits is not', left(plain(2, 80, 2, [goalF(150, every), paidF()]), 'anyone') === 2 && left(plain(3, 30, 3, [goalF(80, every), twice]), 'member') === 2 && left(plain(2, 9, 2, [goalF(16, every), paidF()]), 'anyone') === undefined);
  t('GF-L18: two hidden amounts in one round are counted, the same two over two rounds are not', left(plain(3, 80, 2, [goalF(100, every), twice]), 'member') === 1);
  const sums = (k) => gf.check(plain(5, 200, k, [goalF(150, { when: 'round_end' }), shown(2)])).findings.filter((f) => f.code === 'GF-L13' && /sum/.test(f.variant)).map((f) => f.why).join(' ');
  t('GF-60: the hidden sum over many rounds says that rounds of known amounts alone are not counted, where they are allowed', /how often that leaves one amount is not counted/.test(sums(2)) && !/how often that leaves/.test(sums(4)));
  const said = (s, w) => { const x = stats(s).get(w); return !!(x.lost || x.laterShort); };
  // With only "everyone paid" answered inside the run, every longer run stays under what was counted plus the bound.
  const inside = []; for (const [N, M, k, g] of [[2, 15, 2, 74], [3, 6, 3, 22], [3, 16, 2, 5], [5, 2, 3, 30], [4, 3, 2, 23], [2, 6, 2, 32]]) for (const slots of [false, true]) inside.push(...[...stats(plain(N, M, k, [goalF(g, { when: 'once' }), { fact: 'everyone_paid', when: 'round_end', per_slot: slots }])).values()].filter((x) => x.runs && x.runBound).flatMap((x) => x.runs.flatMap(([, fig], i) => x.runs.slice(0, i).map(([c], j) => fig <= Math.max(...x.runs.slice(0, j + 1).map((q) => q[1])) + x.runBound(c) + 1e-12))));
  // The same with only a goal at the close: 4 votes in rounds of 2 all yes is 1 in 16, and rounds of 2 alone show nothing.
  const close = []; for (const [N, M, k, g] of [[2, 1, 2, 4], [2, 1, 2, 6], [3, 1, 3, 6], [2, 2, 2, 8], [3, 2, 1, 6]]) close.push(...[...stats(plain(N, M, k, [goalF(g, { when: 'once' })])).values()].filter((x) => x.runs && x.runBound).flatMap((x) => x.runs.flatMap(([, fig], i) => x.runs.slice(0, i).map(([c], j) => fig <= Math.max(...x.runs.slice(0, j + 1).map((q) => q[1])) + x.runBound(c) + 1e-12))));
  t(`GF-L18: over ${close.length} pairs with only a goal at the close, a longer run is never above what was counted plus the bound`, close.length >= 20 && close.every(Boolean));
  t(`GF-L18: over ${inside.length} pairs with "everyone paid" each round and the goal at the close, a longer run is never above what was counted plus the bound`, inside.length >= 50 && inside.every(Boolean));
  t('GF-L18: not said for two payers to 4 with "everyone paid" each round and a goal at the close', !said(plain(2, 4, 2, [goalF(15, { when: 'once' }), { fact: 'everyone_paid', when: 'round_end', per_slot: false }]), 'anyone'));
  t('GF-L18: not said when no goal or cap is answered inside the rounds and every other amount would have to be at an edge (10 holders in rounds of 3 to 4, only totals; 8 votes in rounds of 8, a goal at the close)', !said(plain(10, 4, 3, [atEnds]), 'member') && !said(plain(8, 1, 8, [goalF(8, { when: 'once' })]), 'member') && !said(plain(8, 1, 8, [goalF(8, { when: 'once' })]), 'anyone'));
  const eachPaid = { fact: 'everyone_paid', when: 'round_end', per_slot: false };
  t('GF-L18: not said when "everyone paid" is all that is published: nothing joins the rounds', [[3, 1, 3], [6, 2, 3], [12, 1, 3], [8, 1, 8], [2, 1, 2], [2, 100, 2]].every(([N, M, k]) => ['anyone', 'member'].every((w) => !stats(plain(N, M, k, [eachPaid])).get(w) || !said(plain(N, M, k, [eachPaid]), w))));
  t('GF-L18: a design without rounds is told about calls, not rounds', (() => { const s = plain(4, 40, 3, [goalF(100, every), { fact: 'total', when: 'once' }]); delete s.rounds; const f = gf.check(s).findings.find((x) => x.code === 'GF-L18' && x.variant === 'run'); return f && /many calls one after another/.test(f.what + f.why) && !/round/.test(f.what + f.why.split('GF-')[0]); })());
  // The outside review of this round: rounds of known amounts alone, and two ways the check could go quiet.
  const waitsOf = (s) => gf.check(s).findings.filter((f) => f.code === 'GF-L18' && f.variant === 'known_rounds');
  const wait = plain(4, 1000, 2, [goalF(1500, every), shown(1)]), waited = waitsOf(wait);
  t('GF-L18: 1 of 4 revealed, rounds of 2, amounts to 1,000, a goal of 1,500 after every change: a member can wait through rounds of known amounts (100% by hand), and the report says that is not counted', waited.length === 1 && waited[0].severity === 'limit' && /a member who knows their own amounts/.test(waited[0].what) && gf.check(wait).not_counted === true);
  t('GF-L18: with 2 of 5 revealed in rounds of 2 anyone can wait', /what anyone can find/.test((waitsOf(plain(5, 200, 2, [goalF(150, { when: 'round_end' }), shown(2)]))[0] || {}).what || ''));
  t('GF-L18: waiting is not said when known holders can\'t fill a round, when the goal is answered once, when it is too low to be likely, or when one hidden holder is all there is', [plain(4, 1000, 3, [goalF(1500, every), shown(1)]), plain(4, 1000, 2, [goalF(1500, { when: 'once' }), shown(1)]), plain(4, 1000, 2, [goalF(5, every), shown(1)]), plain(3, 1000, 2, [goalF(1500, every), shown(2)])].every((s) => waitsOf(s).length === 0));
  t('GF-L18: a goal asked 11 times at the close is walked up to as well (11 in 1,001 by hand), 10 times is under 1 in 100', waitsOf(plain(4, 1000, 2, [goalF(1500, { when: 'once', asks: 11 }), shown(1)])).length === 1 && waitsOf(plain(4, 1000, 2, [goalF(1500, { when: 'once', asks: 10 }), shown(1)])).length === 0);
  t('GF-L18: a goal and a cap each asked 6 times are counted together', waitsOf(plain(4, 1000, 2, [goalF(1500, { when: 'once', asks: 6 }), capF(1600, { when: 'once', asks: 6 }), shown(1)])).length === 1);
  t('GF-L18: 13 answers and "everyone paid" find 14 of 1,301 (by hand), a LEAK; 13 answers alone are under the line', waitsOf(plain(4, 1300, 2, [goalF(1950, { when: 'once', asks: 13 }), eachPaid, shown(1)])).length === 1 && waitsOf(plain(4, 1300, 2, [goalF(1950, { when: 'once', asks: 13 }), shown(1)])).length === 0);
  t('GF-L18: without rounds waiting is said too, about calls', (() => { const s = structuredClone(wait); delete s.rounds; const f = waitsOf(s)[0]; return f && /calls after it/.test(f.why) && !/rounds? after/.test(f.why); })());
  t('GF-L18: two hidden holders and a goal asked 20 times: said for a member, since GF-60 does not cover it', waitsOf(plain(2, 1000, 1, [goalF(1500, { when: 'once', asks: 20 })])).length === 1);
  t('GF-L18: 100 billion holders, half of them revealed: answered at once', (() => { const t0 = Date.now(); gf.check(plain(1e11, 1000, 1e11, [goalF(1e14, every), { fact: 'total', when: 'once' }, shown(5e10)])); return Date.now() - t0 < 5000; })());
  t('GF-L18: said for a total at the close with "everyone paid" each round (4 holders to 8, rounds of 2)', ['anyone', 'member'].some((w) => said(plain(4, 8, 2, [{ fact: 'total', when: 'once' }, eachPaid]), w)));
  t('GF-L18: the fix does not name a goal or cap the design has not got', (() => { const f = gf.check(plain(4, 8, 2, [{ fact: 'total', when: 'once' }, eachPaid])).findings.find((x) => x.code === 'GF-L18'); return f && !/goal|cap/.test(f.fix); })());
  t('GF-L18: what was counted is added to the bound (5 holders to 300, 2 revealed, rounds of 1, goal 1,045 and "everyone paid" once)', ['anyone', 'member'].some((w) => { const x = stats(plain(5, 300, 1, [goalF(1045, { when: 'once' }), { fact: 'everyone_paid', when: 'once', per_slot: false }, shown(2)])).get(w); return x && x.lost; }));
  // The claim GF-L18 rests on: a longer run is never above both the runs counted before it and the bound for the rest.
  const claim = [plain(2, 35, 2, [goalF(46, every), paidF({ when: 'once' })]), plain(2, 35, 2, [goalF(58, every), capF(58), paidF(), { fact: 'total', when: 'once' }]), plain(2, 9, 2, [goalF(16, every), paidF({ when: 'once' })]),
    plain(3, 8, 3, [goalF(40, every), { fact: 'total', when: 'once' }]), plain(3, 6, 2, [capF(30, { when: 'round_end' }), goalF(12, every)]), plain(3, 12, 3, [goalF(50, every), shown(1), { fact: 'total', when: 'once' }]), plain(2, 40, 2, [goalF(130, every), { fact: 'total', when: 'once' }])];
  let held = 0; const broke = [];
  for (const s of claim) for (const [who, x] of stats(s)) (x.runs || []).forEach(([m, fig], i) => { for (let c = 0, seen = 0; c < i; c++) { seen = Math.max(seen, x.runs[c][1]); held++; if (fig > seen + x.runBound(x.runs[c][0]) + 1e-9) broke.push([who, m, c]); } });
  t(`GF-L18: over ${held} pairs of runs, a longer one is never above what was counted plus the bound for the rest`, held >= 30 && broke.length === 0);
  const hole = stats(claim[0]).get('anyone');
  t('GF-L18: two rounds of 2 payers to 35, goal 46, paid once: 1.09% by the brute force, and the bound past one round allows it', near(hole.runs.find(([m]) => m === 4)[1], 18320 / 36 ** 4) && hole.runBound(2) >= 18320 / 36 ** 4);
  // H2: three hidden amounts and a known one after a round-end total, "everyone paid" too. The review's design, by hand:
  // hidden, known 1, hidden, hidden, after two rounds of three hidden amounts and known ones of 44 in all.
  const h2 = (M, g, more = []) => plain(4, M, 4, [goalF(g, every), atEnds, paidF(), ...more]);
  t('H2: 4 holders to 54, goal 232, total and "everyone paid" at round ends: 1.12% for a member, a LEAK (it said 0.96%)', Math.abs(odds(h2(54, 232), undefined, 'member') - 0.011249) < 1e-6);
  t('H2: that report has a LEAK, and says that not every placement was counted', leakOf(h2(54, 232), /GF-L13 member/) && limits(gf.check(h2(54, 232))).some((f) => f.variant === 'after_total') && gf.check(h2(54, 232)).findings.every((f) => !(f.severity === 'leak' && /every way they can fall is counted/.test(f.why))));
  t('GF-L18: said when only the likeliest places of the known amounts were tried, and not when every one was', stats(plain(4, 19, 4, [goalF(61, every), capF(61, every), atEnds, shown(1)])).get('anyone').laterShort === true && stats(plain(4, 4, 4, [goalF(17, every), atEnds, shown(1)])).get('anyone').laterShort === undefined);
  t('H2: nothing is said where the bound rules a LEAK out (amounts to 500)', limits(gf.check(h2(500, 2100))).length === 0);
  // The review's M3: past the first three placements the others count too. By hand: 3 hidden amounts to 19 with a known 2
  // after the first, a goal and a cap of 61, one round of three hidden amounts and a known 19 before it.
  const byHand = () => {
    const share = (D) => { const seen = new Map(); let hits = 0; for (let x = 0; x < 20; x++) for (let y = 0; y < 20; y++) for (let z = 0; z < 20; z++) { let sum = D, k = ''; for (const e of [x, 2, y, z]) { sum += e; k += (sum >= 61 ? 1 : 0) + (sum > 61 ? 1 : 0); } k += sum; const o = seen.get(k); if (!o) seen.set(k, [x, 1]); else { if (o[0] !== x) o[0] = -1; o[1]++; } } for (const [x, n] of seen.values()) if (x >= 0) hits += n; return hits / 8000; };
    let sum = 0; const got = new Map(); for (let x = 0; x < 20; x++) for (let y = 0; y < 20; y++) for (let z = 0; z < 20; z++) { const D = Math.min(62, x + y + z + 19); if (!got.has(D)) got.set(D, share(D)); sum += got.get(D); } return sum / 8000;
  };
  t('M3: a round after a round-end total is counted for more than three placements: 10.0%, by hand (6.7% with three)', near(odds(plain(4, 19, 4, [goalF(61, every), capF(61, every), atEnds, shown(1)])), byHand()));
  // H1: known amounts after the hidden one that need several steps to bring an answer to its edge.
  const own = (more, who) => plain(3, 120, 3, [goalF(1, every), capF(243, { when: 'round_end' }), ...more], who ? withRemoves(who) : {});
  t('H1: 1 hidden beside 2 revealed to 120, goal 1, cap 243 at round ends, holders take back their own: 2 in 121, a LEAK (it said 1)', near(odds(own([shown(2)], 'holder_own')), 2 / 121) && leakOf(own([shown(2)], 'holder_own'), /GF-L13/));
  t('H1: the same with 1 revealed, for a member', near(odds(own([shown(1)], 'holder_own'), undefined, 'member'), 2 / 121));
  const exact1 = (s) => near(odds(s, 1), oracle(gf.validate(s), { rounds: 1 }).odds0);
  t('H1: small designs with 2 and 3 revealed, adds and removes: as the brute force', [plain(4, 4, 4, [goalF(2, every), capF(8, every), shown(3)]), plain(3, 6, 3, [goalF(1, every), capF(12, { when: 'round_end' }), shown(2)]), plain(3, 5, 3, [goalF(2, every), capF(11), shown(2)]), plain(3, 6, 3, [goalF(1, every), capF(12, { when: 'round_end' }), shown(2)], withRemoves('holder_own')), plain(4, 3, 4, [goalF(1, every), capF(9), shown(3)]), plain(4, 4, 3, [goalF(1, every), capF(3, { when: 'round_end' }), shown(3)], withRemoves('organiser'))].every(exact1));
  // H3: "everyone paid: no". Known amounts of two rounds do not add up inside one, and the amount that is 0 adds nothing.
  t('H3: 5 holders, 1 revealed, rounds of 4, "everyone paid" beside a goal: 1.56%, 0.80% over two rounds (it said 3.9%, 3.2%)', near(odds(plain(5, 3, 4, [goalF(13, every), paidF(), shown(1)]), 2), 64 / 4096) && near(odds(plain(5, 4, 4, [goalF(17, every), paidF(), shown(1)]), 2), 125 / 15625));
  t('H3: to 10, goal 41: 0.12% by the brute force; no "everyone paid" LEAK (it said 1.5%)', odds(plain(5, 10, 4, [goalF(41, every), paidF(), shown(1)])) <= 0.0012111 && !leakOf(plain(5, 10, 4, [goalF(41, every), paidF(), shown(1)]), /GF-L09/));
  t('H3: rounds of 3 of 4, 1 revealed, to 3, goal 17: 8 in 1,024 over two rounds (it said 1.8%)', near(odds(plain(4, 3, 3, [goalF(17, every), paidF(), shown(1)]), 2), 8 / 1024));
}

// The planted bugs that survived round 10's full sweep, each with a design where it gives a wrong answer.
{
  const every = { when: 'every_change' }, shown = (s) => gf.check(s).findings.filter((f) => f.code === 'GF-L09' || f.code === 'GF-L13');
  // #166: three payers to 99, a cap of 1 after every change and "everyone paid". The first is exactly 1 when it is 1
  // and the other two paid: 1 x 99 x 99 of 100^3, 0.98%, not 1 in 100.
  const rest = plain(3, 99, 3, [capF(1, every), paidF()]);
  t('sweep #166: a paid yes needs the rest of the round to have paid too: 0.98%, NARROWS for anyone', Math.abs(bounds.boundsModel(gf.validate(rest)).stats.get('anyone').odds - 9801 / 1e6) < 1e-12 && !shown(rest).some((f) => f.severity === 'leak' && !/member/.test(`${f.variant} ${f.what}`)));
  // #222: with removes, a window after an earlier answer still needs the total before it at one value.
  const net = plain(3, 9, 2, [goalF(18, every), { fact: 'total', when: 'round_end' }], withRemoves('organiser')), truth = oracle(gf.validate(net)).odds0;
  t('sweep #222: net changes, a goal after every change and a total: 0.55% by the brute force, no LEAK for anyone', truth < bounds.LIKELY && Math.abs(truth - 0.00554) < 1e-5 && !shown(net).some((f) => f.severity === 'leak' && !/member/.test(`${f.variant} ${f.what}`)));
  // #277: "everyone paid" is about every hidden amount of the round, so it is no extra answer about the one after a chain.
  const chain = gf.validate(plain(2, 1, 2, [goalF(3, every), capF(4, every), paidF({ when: 'once' })])), c = bounds.boundsModel(chain, { rounds: 1 }).best.get('anyone|GF-L13|chain|everyone_paid');
  t('sweep #277: two votes, a chain ended by "everyone paid": 1 in 4 once it starts, as the brute force, not certain', c?.likely.cond === 0.25 && oracle(chain).odds === 0.25);
  // #280: goal 1 "not met" after a change says that change was 0, so "everyone paid" can't be a yes: nothing that needs
  // the yes can follow it.
  const zero = shown(plain(3, 2, 1, [goalF(1, every), capF(2, { when: 'round_end' }), paidF({ when: 'once' }), { fact: 'total', when: 'once' }]));
  t('sweep #280: after an answer that shows a 0, no finding says the amounts after it are exactly 1 because everyone paid', zero.length > 0 && !zero.some((f) => f.variant === 'chain' && f.about === 'at_most_cap'));
}

// The planted bugs that survived 0.2.0's full sweep (445 of them), each with a case where it gives a wrong answer. The
// figures are counted here, without the checker's code.
{
  const every = { when: 'every_change' }, shown = (n) => ({ fact: 'amount', holders: n }), same = (x, y) => Math.abs(x - y) < 1e-12;
  const odds = (s, audience = 'anyone') => bounds.boundsModel(gf.validate(s), { rounds: 1 }).stats.get(audience).odds;
  const leak = (s) => gf.check(s).findings.some((f) => f.code === 'GF-L13' && f.severity === 'leak');
  // How many values of one hidden amount (lo..M) are known: it comes after known amounts of D in all, then the known ones in
  // `after`, and an answer to "is the total B or more" after each.
  const values = (lo, M, B, D, after) => { const seen = new Map(); for (let x = lo; x <= M; x++) { let sum = D + x, k = sum >= B ? '1' : '0'; for (const v of after) { sum += v; k += sum >= B ? '1' : '0'; } seen.set(k, (seen.get(k) || 0) + 1); } return [...seen.values()].filter((n) => n === 1).length; };
  const ones = (n) => new Array(n).fill(1);
  // #312, a hole in the checker: no more known amounts were tried before the hidden one than an amount has values (and one
  // more), so a goal that takes hundreds of them was out of reach. 600 revealed, one hidden, amounts to 150, a goal of
  // 50,000: 333 known ones bring the total to 49,850, and the 267 others follow it 1 at a time.
  const far = (more) => plain(601, 150, 601, [goalF(50000, every), shown(600)], more);
  t('sweep #312: 600 known amounts beside a hidden one to 150, goal 50,000: every value of it can be known, a LEAK, with removes too (it said 0.66%, NARROWS)', values(0, 150, 50000, 49850, ones(267)) === 151 && [{}, withRemoves('holder_own')].every((x) => same(odds(far(x)), 1) && leak(far(x))));
  // The most values any split of K known amounts into before and after can leave known, against the checker.
  const most = (M, K, B) => { let top = 0; for (let n = 0; n <= K; n++) for (let D = Math.max(0, B - M - K + n); D <= Math.min(n * M, B); D++) top = Math.max(top, values(0, M, B, D, ones(K - n))); return top; };
  const sizes = [[2, 24, 38], [2, 24, 47], [5, 30, 100], [5, 30, 135], [5, 30, 149], [8, 40, 300]];
  t(`sweep #312: more revealed holders than an amount has values: as every split of the known amounts, counted (${sizes.length} designs)`, sizes.every(([M, K, B]) => [goalF(B, every), capF(B - 1, every)].every((f) => same(odds(plain(K + 1, M, K + 1, [f, shown(K)])), most(M, K, B) / (M + 1)))));
  // Found beside #312: with two facts the known amounts also have to get from the one to the other; and beside "everyone
  // paid" none that the round needs can be left out. `exact` follows every order and every value of the known amounts: which
  // cuts of x (a cut at c: "x is c or more" is answered) one round can show together, and how many values they leave known.
  const exact = (K, M, lo, every, end, paid) => { const W = M - lo, bit = (B, sum) => (B - sum - lo >= 1 && B - sum - lo <= W ? 1 << (B - sum - lo - 1) : 0);
    const known = (m) => { let n = 0; for (let v = 0; v <= W; v++) if ((v === 0 || m >> (v - 1) & 1) && (v === W || m >> v & 1)) n++; return n; };
    const from = (least, first) => { let at = new Map([[0, new Set([first])]]), top = 0;   // known sum so far -> the sets of cuts shown
      for (let k = 0; ; k++) { for (const [D, ms] of at) at.set(D, new Set([...ms].map((m) => every.reduce((q, B) => q | bit(B, D), m)))); if (k === K) break;
        const next = new Map(); for (const [D, ms] of at) for (let v = least; v <= M; v++) { const o = next.get(D + v) || new Set(); for (const m of ms) o.add(m); next.set(D + v, o); } at = next; }
      for (const [D, ms] of at) for (const m of ms) top = Math.max(top, known(end.reduce((q, B) => q | bit(B, D), m))); return top; };
    return Math.max(from(lo, 0), paid ? from(1, 1) : 0) / (W + 1); };
  const end = { when: 'round_end' }, two = (K, M, goal, gw, cap, cw, paid, more) => plain(K + 1, M, K + 1, [goalF(goal, gw), ...(cap === null ? [] : [capF(cap, cw)]), ...(paid ? [paidF()] : []), shown(K)], more);
  const beside = (list) => list.every(([K, M, goal, gw, cap, cw, paid, who]) => { const facts = [[goal, gw], ...(cap === null ? [] : [[cap + 1, cw]])], pick = (w) => facts.filter((f) => f[1] === w).map((f) => f[0]);
    return same(odds(two(K, M, goal, gw, cap, cw, paid, who ? withRemoves(who) : {})), exact(K, M, who === 'organiser' || who === 'holder_own' ? -M : 0, pick(every), pick(end), paid)); });
  t('sweep: a goal and a cap far apart, many known amounts between them: as every order of the known amounts, counted (4 designs)', beside([[6, 2, 1, every, 12, every], [8, 4, 29, end, 2, every], [9, 4, 31, end, 2, every], [8, 3, 6, end, 1, every]]));
  t('sweep: the same with removes: known changes left over at 0, one of 2 first, and more than eight large ones (3 designs)', beside([[8, 3, 6, end, 1, every, false, 'holder_own'], [3, 3, 10, every, 5, every, false, 'organiser'], [13, 5, 1, every, 51, every, false, 'holder_own']]));
  t('sweep: "everyone paid" beside a goal: known amounts are all 1 or more, or one is 0 and its "no" says nothing: as counted (5 designs)', beside([[2, 2, 3, end, null, null, true], [5, 2, 6, end, null, null, true], [10, 2, 9, end, null, null, true], [12, 3, 8, end, 0, every, true], [13, 3, 14, end, 0, every, true]]));
  { const says = (s) => gf.check(s).findings.map((f) => f.why).filter((w) => /come one at a time/.test(w));
    const without = says(two(13, 3, 14, end, 0, every, true)), withIt = says(two(4, 9, 20, every, 30, every, true));
    t('sweep: the steps text names "everyone paid" only where its answer adds one', without.length > 0 && without.every((w) => !/one more answer/.test(w)) && withIt.some((w) => /"everyone paid" is one more answer/.test(w))); }
  // Where it changed the verdict. A cap of 0 shows a 0; known amounts of 29,850 leave the goal of 30,000 to a hidden 150.
  { const farGoal = two(300, 150, 30000, end, 0, every, false);
    t('sweep: 300 known beside a hidden one to 150, a cap of 0 and a goal of 30,000 at the round\'s end: 2 in 151, a LEAK (it said 1 in 151, NARROWS)', same(odds(farGoal), 2 / 151) && gf.check(farGoal).findings.some((f) => f.severity === 'leak' && f.code !== 'GF-L17')); }
  // 300 payers who each paid make 300, so a goal of 299 says nothing beside "everyone paid": only the 0 is known.
  { const paidGoal = two(300, 150, 299, end, null, null, true);
    t('sweep: 300 known payers, a goal of 299 at the round\'s end and "everyone paid": 1 in 151, no LEAK (it said 2 in 151)', same(odds(paidGoal), 1 / 151) && !gf.check(paidGoal).findings.some((f) => f.severity === 'leak' && f.code !== 'GF-L17')); }
  // Several hidden amounts: the first one can still have a run of known ones to itself. Goal 1, cap 900: after it, 22 known
  // amounts make 861 and 38 of 1 follow: the cap's answers leave 2 to 40 known, and the goal's tells 0 from 1. All 41.
  t('sweep: four hidden to 40 and 60 known, goal 1 and cap 900: the first hidden one can be known whatever it is', values(0, 40, 901, 0, [...new Array(21).fill(40), 21, ...ones(38)]) === 39 && same(odds(plain(64, 40, 64, [goalF(1, every), capF(900, every), shown(60)])), 1));
  // #376: the chance of a sum near its highest is a formula too; one amount at a time gives up on this many sums and says 1.
  const top = 1500000, pair = 3 / (top + 1) ** 2;   // two amounts at most 1 under their highest sum: 3 ways
  t('sweep #376: the highest sums of very large amounts, and of very many, are worked out and not taken as certain', Math.abs(bounds.chanceSum(2, 0, top, 2 * top - 1, Infinity) / pair - 1) < 1e-9 && Math.abs(bounds.chanceSum(2, 0, top, 0, 1) / pair - 1) < 1e-9 && bounds.chanceSum(200000, 0, 20, 3999999, Infinity) < 1e-290);
  // #378: sums are kept on the way, not only where a size was asked for. Counted in numbers set aside, not in seconds.
  { const real = globalThis.Float64Array; let cells = 0;
    globalThis.Float64Array = class extends real { constructor(x) { super(x); cells += this.length; } };
    try { for (let k = 33; k <= 800; k++) if (k % 32) bounds.chanceSum(k, 0, 6, 3 * k, 3 * k); } finally { globalThis.Float64Array = real; }
    t(`sweep #378: sizes that skip every 32nd still start from a kept sum (${Math.round(cells / 1e6)} million numbers set aside; about 500 million from nothing)`, cells > 1e6 && cells < 1e8); }
  // #379: a run cut short is counted where whole rounds are too many. Four payers to 10, a goal of 22 and a cap of 31, for
  // a member: three hidden amounts and their own 1, then one hidden amount and their own 1. The last one is known in 176.
  const stop = plain(4, 10, 4, [goalF(22, every), capF(31, every)]), member = () => {
    const seen = new Map(); for (let q = 0; q < 14641; q++) { const [a, b, c, d] = [Math.floor(q / 1331), Math.floor(q / 121) % 11, Math.floor(q / 11) % 11, q % 11]; let sum = 0, k = ''; for (const v of [a, b, c, 1, d, 1]) { sum += v; k += sum > 31 ? 2 : sum >= 22 ? 1 : 0; } const o = seen.get(k) || [d, 0]; if (o[0] !== d) o[0] = -1; o[1]++; seen.set(k, o); }
    return [...seen.values()].reduce((p, [x, n]) => p + (x >= 0 ? n : 0), 0); };
  t('sweep #379: two rounds of 4 payers to 10, the second cut short: 176 in 14,641 (1.20%), a LEAK for a member (0.83% with whole rounds only)', member() === 176 && same(bounds.boundsModel(gf.validate(stop)).stats.get('member').odds, 176 / 14641) && kind(gf.check(stop), 'GF-L13', 'member_round')?.severity === 'leak');
  // #430: with removes, known changes can go up and then below where they started. One hidden net change to 290, five known
  // ones, a goal of 287: 1, 1, then down 5, then 1, 1 leaves 6 of its 581 values known, not 5.
  const down = plain(6, 290, 6, [goalF(287, every), shown(5)], withRemoves('organiser')), small = plain(6, 3, 6, [goalF(1, every), shown(5)], withRemoves('organiser'));
  t('sweep #430: with removes, known changes up and then down: 6 in 581 (1.03%), a LEAK; at a small size as the brute force', values(-290, 290, 287, 0, [1, 1, -5, 1, 1]) === 6 && Math.abs(odds(down) - 6 / 581) < 1e-12 && leak(down) && same(odds(small), oracle(gf.validate(small)).odds0));
}

// A goal and a cap beside one hidden amount: steps of the search that the wider one had hidden from the tests, and known
// amounts that take turns between a goal and a cap close together. `replay`: one order of the known amounts, every value of
// x played through it. `all`: every order and every known amount, for small designs.
{
  const every = { when: 'every_change' }, once = { when: 'once' }, fig = (s) => bounds.boundsModel(gf.validate(s), { rounds: 1 }).stats.get('anyone').odds, near = (x, y) => Math.abs(x - y) < 1e-9;
  const lone = (keys) => { const n = {}; for (const k of keys) n[k] = (n[k] || 0) + 1; return keys.filter((k) => n[k] === 1).length; };
  const replay = (M, low, before, after, often, close = []) => lone(Array.from({ length: M - low + 1 }, (_, i) => { let sum = before + low + i, k = often.map((B) => (sum >= B ? 1 : 0)).join(''); for (const a of after) { sum += a; k += often.map((B) => (sum >= B ? 1 : 0)).join(''); } return k + close.map((B) => (sum >= B ? 1 : 0)).join(''); }));
  const all = (M, low, K, often, close = []) => { let best = 0; const go = (vals) => { if (vals.length === K) { for (let p = 0, D = 0; p <= K; D += vals[p++]) best = Math.max(best, replay(M, low, D, vals.slice(p), often, close)); return; } for (let v = low; v <= M; v++) go([...vals, v]); }; go([]); return best; };
  const D = (K, M, pub, who) => ({ ...plain(K + 1, M, K + 1, [...pub, { fact: 'amount', holders: K }]), ...(who ? withRemoves(who) : {}) });
  t('a goal of 1,355 and a cap of 1,352, 7 known, net changes to 300: known 1,055, then x, 1, 3 and 1 find 8 of 601, a LEAK', replay(300, -300, 1055, [1, 3, 1], [1355, 1353]) === 8 && near(fig(D(7, 300, [goalF(1355, every), capF(1352, every)], 'organiser')), 8 / 601));
  t('a goal of 1,355 and a cap of 1,344, 40 known, amounts to 150: known 1,205, then x, then three times nine 1s and an 11, and a 1, find 63 of 151 (1s in a row find 42)', replay(150, 0, 1205, [...Array(3).fill([...Array(9).fill(1), 11]).flat(), 1], [1355, 1345]) === 63 && near(fig(D(40, 150, [goalF(1355, every), capF(1344, every)])), 63 / 151));
  t('three known, net changes to 8, a goal of 2 and a cap of 3, or of 1 and 2, at every change; two known, a goal of 3 and a cap of 8 at the close: every order tried, 8, 8 and 3 of 17', all(8, -8, 3, [1, 3]) === 8 && near(fig(D(3, 8, [goalF(1, every), capF(2, every)], 'organiser')), 8 / 17) && all(8, -8, 3, [2, 4]) === 8 && near(fig(D(3, 8, [goalF(2, every), capF(3, every)], 'organiser')), 8 / 17) && all(8, -8, 2, [3], [9]) === 3 && near(fig(D(2, 8, [goalF(3, every), capF(8, once)], 'organiser')), 3 / 17));
  t('three known, amounts to 100, a cap of 1 at every change and a goal of 60 at the close: x, then 1, 56 and 0 find 0, 1 and 2 (the last known amount is 0)', replay(100, 0, 0, [1, 56, 0], [2], [60]) === 3 && near(fig(D(3, 100, [goalF(60, once), capF(1, every)])), 3 / 101));
  t('two known, amounts to 99, a cap of 1 at every change and a goal of 84 at the close: x, then 1 and 80 find 0, 1 and 2, 3 in 100', replay(99, 0, 0, [1, 80], [2], [84]) === 3 && near(fig(D(2, 99, [goalF(84, once), capF(1, every)])), 3 / 100));
  t('nine known, amounts to 100, a cap of 0 at every change and a goal of 983 at the close: all nine are needed to reach it, and 0 and 100 are found, 2 in 101', replay(100, 0, 0, [...Array(8).fill(98), 99], [1], [983]) === 2 && near(fig(D(9, 100, [goalF(983, once), capF(0, every)])), 2 / 101));
}

// Two planted bugs that were excused as changing nothing, until the docs-only reader drew larger amounts (0.2.0).
{
  const every = { when: 'every_change' }, end = { fact: 'total', when: 'round_end' };
  const five = (M, o = {}) => kind(gf.check(plain(5, M, 5, [capF(2, o), paidF({ per_slot: true })])), 'GF-L13', 'round');
  t('a slot\'s own "not paid" counts in the bound for a round with no answer inside: 5 payers, a cap of 2 at the close, amounts to 150: at most about 1.3%, a LEAK; to 99: 2.0%', five(150)?.severity === 'leak' && /about 1\.3%/.test(five(150).why) && /about 2\.0%/.test(five(99)?.why || ''));
  t('Fix: a goal or cap already answered once is not told to be; one answered after every change is', /^Publish fewer of these facts;/.test(five(150)?.fix || '') && ((f) => f && /once at the close/.test(f.fix))(kind(gf.check(plain(40, 200, 5, [goalF(3000, every), end])), 'GF-L13', 'member_round')));
  const at = (N, M, k, g) => gf.check(plain(N, M, k, [goalF(g, every), end])), three = at(3, 5, 2, 10), four = at(4, 49, 3, 100);
  t('which finding carries a figure after a round-end total does not turn on a rounding: 3 payers to 5, a goal of 10: the ceiling 11%, the floor 2.8%; 4 payers to 49, a goal of 100: the member\'s ceiling is the LEAK', /about 11% /.test(kind(three, 'GF-L13', 'ceiling').why) && /about 2\.8% /.test(kind(three, 'GF-L13', 'floor').why) && kind(four, 'GF-L13', 'member_ceiling')?.severity === 'leak' && !kind(four, 'GF-L13', 'member_floor'));
}

// The fresh-agent run of 0.2.0: a low goal or cap gives away only the amounts under it (GF-60), and a Fix line offers only
// what can help.
{
  const every = { when: 'every_change' }, lone = (M, f) => plain(4, M, 4, [f, { fact: 'amount', holders: 3 }]), sum = (s) => kind(gf.check(s), 'GF-L13', 'sum');
  // Played out: x first, then known amounts of 1. How many x can be told from every other by the answers.
  const found = (M, edge) => { const seen = {}; for (let x = 0; x <= M; x++) { let k = ''; for (let n = 0; n <= edge; n++) k += x + n >= edge ? 1 : 0; seen[k] = (seen[k] || 0) + 1; } return Object.values(seen).filter((n) => n === 1).length; };
  t('GF-60 a goal or cap no hidden amount can reach alone gives them all; a lower one those under it, and a LEAK from 1 in 100 up (8 designs)', [[150, capF(0, every), 1], [6, capF(0, every), 1], [150, goalF(1, every), 1], [150, goalF(2, every), 2], [98, capF(0, every), 1], [99, capF(0, every), 1], [100, capF(0, every), 1], [150, capF(119, every), 120]].every(([M, f, n]) => found(M, n) === n && sum(lone(M, f))?.severity === (n / (M + 1) >= 0.01 ? 'leak' : 'narrows')));
  t('GF-60 a cap of 0 says "when it is 0", a goal of 100 "when it is under 100", a goal above the most one amount can be says neither', /when it is 0: /.test(sum(lone(150, capF(0, every))).what) && /is 0 about 0\.66% of the times/.test(sum(lone(150, capF(0, every))).why) && /when it is under 100: /.test(sum(lone(150, goalF(100, every))).what) && /is under 100 about 66% /.test(sum(lone(150, goalF(100, every))).why) && !/when it is|by themselves/.test(sum(lone(150, goalF(151, every))).what + sum(lone(150, goalF(151, every))).why));
  const two = sum(plain(4, 150, 3, [capF(0, every), { fact: 'amount', holders: 2 }]));
  t('GF-60 two hidden holders and a cap of 0: their sum is found when it is 0, and no figure for one amount', two?.severity === 'narrows' && /when it is 0: /.test(two.what) && /are not found this way\. 2 hidden holders/.test(two.why));
  const fix = (s, variant) => kind(gf.check(s), 'GF-L13', variant)?.fix || '';
  t('Fix: "raise rounds.min_per_round" only while more hidden holders can stand behind the answer', !/min_per_round/.test(fix(lone(9, goalF(12)), 'floor')) && /^Reveal fewer amounts, or move the goal;/.test(fix(lone(9, goalF(12)), 'floor')) && /^Raise rounds\.min_per_round so more hidden amounts stand behind each answer, or move the goal;/.test(fix(plain(6, 2, 2, [goalF(4)]), 'floor')) && /^Move the goal;/.test(fix(plain(2, 2, 2, [goalF(4)]), 'floor')));
  const fund = kind(gf.check(plain(40, 200, 5, [goalF(3000, every), { fact: 'total', when: 'round_end' }])), 'GF-L13', 'member_round');
  t('Fix: a LEAK from several answers together does not offer a bigger round, which leaves the figure where it is', fund?.severity === 'leak' && !/min_per_round/.test(fund.fix) && [20, 40].every((k) => kind(gf.check(plain(40, 200, k, [goalF(3000, every), { fact: 'total', when: 'round_end' }])), 'GF-L13', 'member_round')?.severity === 'leak'));
}

// 0.2.0's outside review: a goal and a cap far apart (H1), a yes/no per slot beside known amounts of 0 (M1), and what is
// said when the search for one hidden amount can be low (GF-L18, kind `two_answers`).
{
  const every = { when: 'every_change' }, once = { when: 'once' }, three = { fact: 'amount', holders: 3 };
  const own = (s, who = 'holder_own') => ({ ...s, operations: ['add', 'remove'], circuits: 'one', remove_rule: { who, whole: false } });
  const odds = (s, rounds) => bounds.boundsModel(gf.validate(s), { rounds }).stats.get('anyone').odds, near = (x, y) => Math.abs(x - y) < 1e-9;
  t('H1: 1 hidden beside 3 known, removes, a goal of 299 at every change and a cap of 800 at the close, amounts to 300: 4 in 301 (known 1, 297 and 203), a LEAK; it said 3 in 301', near(odds(own(plain(4, 300, 4, [goalF(299, every), capF(800, once), three])), 1), 4 / 301) && gf.check(own(plain(4, 300, 4, [goalF(299, every), capF(800, once), three]))).findings.some((f) => f.code === 'GF-L13' && f.severity === 'leak' && /4 in 301/.test(f.why)));
  t('H1, played out: amounts to 8, a goal of 7 and a cap of 18: 4 in 9', near(odds(own(plain(4, 8, 4, [goalF(7, every), capF(18, once), three])), 1), 4 / 9));
  // x, then a known amount of 150: the cap's first answer finds a 0, the goal's answer after it finds 150 (#311).
  t('one hidden and one known, amounts to 150, removes, a cap of 0 at every change and a goal of 300 at the round\'s end: 0 and 150 are found, 2 in 151 by hand', [1, 2].every((k) => near(odds(own(plain(2, 150, k, [goalF(300, { when: 'round_end' }), capF(0, every), { fact: 'amount', holders: 1 }])), 1), 2 / 151)));
  // Known 111, then x, then known 68, 1, 1, 1, 1, each answered: the 68 lands so that the 1s end on the edge (#422).
  const alone = {}; for (let x = 0; x <= 150; x++) { let sum = 111, k = ''; for (const add of [x, 68, 1, 1, 1, 1]) { sum += add; k += `${sum >= 328 ? 1 : 0}${sum <= 260 ? 1 : 0}`; } alone[k] = (alone[k] || 0) + 1; }
  t('one hidden and six known, amounts to 150, a goal of 328 and a cap of 260 at every change: 10 values are found (played out), 10 in 151', Object.values(alone).filter((n) => n === 1).length === 10 && near(odds(plain(7, 150, 4, [goalF(328, every), capF(260, every), { fact: 'amount', holders: 6 }]), 1), 10 / 151));
  // One round from the start, played out: every order, every known amount from 0. `slot`: a yes/no for each actor.
  const played = (H, K, M, bases, slot) => {
    const tup = (n) => (n ? tup(n - 1).flatMap((a) => Array.from({ length: M + 1 }, (_, v) => [...a, v])) : [[]]), xs = tup(H);
    let best = 0;
    for (const kn of tup(K)) {   // bases answered at the close: the order does not matter
      const keys = xs.map((x) => { const sum = [...x, ...kn].reduce((p, q) => p + q, 0); return bases.map((B) => (sum >= B ? 1 : 0)).join('') + (slot ? x.map((v) => (v ? 1 : 0)).join('') : [...x, ...kn].every(Boolean) ? 1 : 0); }), sets = {};
      keys.forEach((k, i) => { sets[k] ??= xs[i].map(() => new Set()); xs[i].forEach((v, n) => sets[k][n].add(v)); });
      for (let n = 0; n < H; n++) best = Math.max(best, keys.filter((k) => sets[k][n].size === 1).length / xs.length);
    }
    return best;
  };
  const end = { when: 'round_end' }, paid = (per_slot) => ({ fact: 'everyone_paid', when: 'round_end', per_slot });
  const slotted = [[1, 3, 6, [2]], [1, 3, 2, [2, 2]], [1, 2, 4, [2]], [2, 2, 4, [2]], [2, 1, 3, [2, 6]], [2, 2, 3, [2, 13]]], grouped = [[2, 1, 3, [2]], [2, 2, 3, [3, 8]], [1, 3, 5, [4]]];
  const design = ([H, K, M, [g, c]], slot) => plain(H + K, M, H + K, [goalF(g, end), ...(c ? [capF(c - 1, end)] : []), paid(slot), { fact: 'amount', holders: K }]);
  t(`M1: a yes/no per slot is joined with the goal beside known amounts of 0 too: ${slotted.length} designs played out, the same figure, or with two hidden the slots' own for either of them (GF-42) where that is more`, slotted.every((d) => near(odds(design(d, true), 1), Math.max(played(...d, true), 1 - (1 - 1 / (d[2] + 1)) ** d[0]))));
  t(`"everyone paid" for the group, known amounts from 0: ${grouped.length} designs played out, the same figure`, grouped.every((d) => near(odds(design(d, false), 1), played(...d, false))));
  t('M1 at full size: 29 known, amounts to 150, a goal of 30, both once: 2 in 151, a LEAK on the amount', near(odds(plain(30, 150, 30, [goalF(30, once), { fact: 'everyone_paid', when: 'once', per_slot: true }, { fact: 'amount', holders: 29 }]), 1), 2 / 151));
  // Two hidden, a known 0 or 1 or more: with a 0 the group's answer is "no" whatever the hidden amounts are.
  t('two hidden and three known, amounts to 3, a goal of 1 at every change and a cap of 2 at the close, "everyone paid": 5 in 16; it said 4 in 16', near(odds(plain(5, 3, 5, [goalF(1, every), capF(2, end), paid(false), three]), 1), 5 / 16));

  const said = (s) => gf.check(s).findings.filter((f) => f.code === 'GF-L18' && f.variant === 'two_answers'), leaks = (s) => gf.check(s).findings.some((f) => f.code === 'GF-L13' && f.severity === 'leak');
  const both = (M) => own(plain(4, M, 4, [goalF(40, every), capF(90, every), three])), far = (M) => own(plain(4, M, 4, [goalF(40, every), capF(40 + 2 * M, every), three])), any = (M) => own(plain(4, M, 4, [goalF(3 * M - 2, every), capF(2 * M - 5, once), three]), 'organiser');
  t('GF-L18 two_answers: 3 known and two facts at every change are 8 answers, so said up to amounts of 799 and not at 800; at 599 the search finds 6 in 600, a LEAK, and nothing is said', said(both(600)).length === 1 && said(both(799)).length === 1 && !said(both(800)).length && !said(both(599)).length && leaks(both(599)) && !leaks(both(600)));
  t('GF-L18 two_answers: a goal and a cap too far apart for one sum to reach both are 4 answers: said from 300 to 399', said(far(300)).length === 1 && said(far(399)).length === 1 && !said(far(400)).length && !said(far(299)).length);
  t('GF-L18 two_answers: a goal that takes 2 known amounts to reach has 2 answers left, and the cap at the close 1: said up to net changes of 149 either way', said(any(149)).length === 1 && !said(any(150)).length);
  t('GF-L18 two_answers: the review\'s design with organiser removes, 4 in 399 counted and 3 found, is not left silent', said(own(plain(4, 199, 4, [goalF(595, every), capF(393, every), three]), 'organiser')).length === 1);
  t('GF-L18 two_answers: a goal and a cap that turn at the same total are one answer at the close, and one fact alone is counted in full: not said', !said(own(plain(4, 150, 4, [goalF(599, every), capF(598, once), three]))).length && !said(own(plain(4, 350, 4, [goalF(40, every), three]))).length);
  // The second look (H2): one hidden holder, and GF-60 only NARROWS because each fact alone is rare. Known amounts of 1 after
  // x find 0 to 4 from the cap, and large ones then bring the goal's one answer to an edge: played out, 6 values of 551.
  const waits = (s) => gf.check(s).findings.filter((f) => f.code === 'GF-L18' && f.variant === 'known_rounds'), one = { fact: 'amount', holders: 1 };
  const seen = {}; for (let x = 0; x <= 550; x++) { let k = '', sum = x; for (const add of [0, 1, 1, 1, 1, ...Array(18).fill(550), 546]) { sum += add; k += sum <= 4 ? 1 : 0; } k += sum >= 11000 ? 1 : 0; seen[k] = (seen[k] || 0) + 1; }
  const low = plain(2, 550, 1, [capF(4, every), goalF(11000, once), one]);
  t('GF-L18 known_rounds: one hidden holder, a cap of 4 at every change and a goal of 11,000 once find 6 in 551 over many rounds (played out): GF-60 is NARROWS, so this is said', Object.values(seen).filter((n) => n === 1).length === 6 && kind(gf.check(low), 'GF-L13', 'sum').severity === 'narrows' && waits(low).length === 1);
  t('GF-L18 known_rounds: the same for a member, and with the goal asked 20 times; not said where GF-60 is a LEAK, nor where all of it is under 1 in 100', /a member/.test((waits(plain(2, 1000, 1, [capF(0, every), goalF(20000, { when: 'once', asks: 20 })]))[0] || {}).what || '') && !waits(plain(2, 550, 1, [capF(5, every), goalF(11000, once), one])).length && !waits(plain(2, 600, 1, [capF(4, every), goalF(11000, once), one])).length);
  const s = said(both(700))[0] || {}, ok = gf.check({ ...both(700), accept: [{ rule: 'GF-L18', variant: 'two_answers', severity: 'limit', why: 'counted by hand' }] });
  t('GF-L18 two_answers: a LIMIT that names the two facts, counts as not checked in full, and is accepted by its own kind', s.severity === 'limit' && /the goal's and the cap's answers together/.test(s.what) && /LEAK can be here/.test(s.what) && ok.findings.find((f) => f.variant === 'two_answers')?.accepted === 'counted by hand' && ok.not_counted === true);
}

// Bugs once listed as changing nothing (EQUIVALENT in mutants.mjs) that do change the report at small amounts.
{
  const bare = (s) => gf.check(s).findings.map((f) => f.code), totalEnd = { fact: 'total', when: 'round_end' }, one = { fact: 'amount', holders: 1 };
  // Two rounds of two votes add up to 2 in 6 of 16 ways: the total the "not met" is compared with.
  const votes = kind(gf.check(plain(2, 1, 2, [totalEnd, goalF(3, { when: 'every_change' })])), 'GF-L13', 'ceiling');
  t('excused bugs: an answer is compared with the last round-end total (votes, a goal of 3): 6 in 16', /when the last round-end total is 2\./.test(votes?.what || '') && /about 38%/.test(votes?.why || ''));
  t('excused bugs: a total at every round\'s end leaves no run of rounds to count: no GF-L18', bare(plain(2, 1, 1, [totalEnd, one])).includes('GF-L03') && !bare(plain(2, 1, 1, [totalEnd, one])).includes('GF-L18'));
  t('excused bugs: a goal answered once ends its run with whole rounds: no GF-L18', kind(gf.check(plain(2, 1, 2, [goalF(4)])), 'GF-L13', 'floor')?.severity === 'leak' && !bare(plain(2, 1, 2, [goalF(4)])).includes('GF-L18'));
  const far = gf.check(plain(2, 3, 1, [capF(11, { when: 'round_end' }), one], withRemoves('organiser')));
  t('excused bugs: a cap of 11 crossed by a change of up to 3 is a bound on the round, not an exact 1', kind(far, 'GF-L04', 'round')?.severity === 'narrows' && !far.findings.some((f) => f.severity === 'leak'));
}

// M3 (round 10): what the review's surviving mutants changed in the printed output, each pinned by a test.
{
  // M10: with "per_slot", the figure counts the hidden holders (2 of 10 here, 8 revealed), not every holder.
  const slot = kind(gf.check(plain(10, 9, 3, [paidF({ per_slot: true }), { fact: 'amount', holders: 8 }])), 'GF-L09', 'floor');
  t('M3 (M10): per_slot over 2 hidden holders of 10: 1 − (9/10)² = 19%, "at least one of 2 hidden holders"', /about 19% for at least one of 2 hidden holders/.test(slot?.why || ''));
  // M15: GF-N09 is about hidden amounts; with amounts public there is nothing for it to say.
  t('M3 (M15): in_range and "everyone paid" with amounts public → no GF-N09', !has(gf.check(plain(4, 9, 3, [paidF(), { fact: 'in_range', when: 'once', bounds_set: 'before', asks: 1 }], { amounts: { max: 9, stored_as: 'public_value' } })), 'GF-N09'));
  // M18 and M04: the steps text names "everyone paid" as one more answer, and a paid answer at the close counts as
  // one at every round's end does (the round can be the last).
  const steps = (when) => kind(gf.check(plain(3, 100, 2, [goalF(101, { when: 'every_change' }), paidF({ when }), { fact: 'amount', holders: 1 }])), 'GF-L13', 'floor');
  t('M3 (M18): known adds stepping up to a goal beside "everyone paid": the text says "everyone paid" is one more answer, 2 different values', /and "everyone paid" is one more answer, so 2 different values/.test(steps('round_end')?.why || ''));
  t('M3 (M04): "everyone paid" answered once at the close counts as at a round end (the round can be the last)', steps('once')?.why === steps('round_end')?.why);
  // M21: a chain's count goes to the chain's own finding, not to one that starts at the round's start: review d40's
  // chain is a LEAK (3 values left once the total is known at 11, 1 in 11 before).
  const chain = gf.check(plain(4, 10, 2, [goalF(1, { when: 'every_change' }), capF(11, { when: 'every_change' }), { fact: 'amount', holders: 2 }])).findings.filter((f) => f.code === 'GF-L13' && f.variant === 'chain');
  t('M3 (M21): review d40, the chain from a total known at 11 is a LEAK with its 3 values', chain.some((f) => f.severity === 'leak' && /known at 11/.test(f.why) && /3 different values/.test(f.why)));
}

// The review's texts (round 10): M2, L1 to L6.
{
  const d26 = plain(2, 200, 2, [goalF(200, { when: 'every_change' }), { fact: 'amount', holders: 1 }]);
  const fl = kind(gf.check(d26), 'GF-L13', 'floor');
  t('M2: review d26, a NARROWS found by counting shows the counted figure (0.995%, not the window\'s 0.50%) and how many values', fl?.severity === 'narrows' && /about 0\.995% if they are spread evenly/.test(fl.why) && /so 2 different values of one hidden amount each leave it at one value/.test(fl.why));
  const d41 = gf.check(plain(3, 9, 3, [goalF(17, { when: 'every_change' }), paidF({ when: 'once' })]));
  t('L1: review d41, a member\'s paid "no" shown, and anyone\'s chained "no" named beside it', /To anyone reading the chain, an answer of no can be about one hidden actor too/.test(kind(d41, 'GF-L09', 'floor')?.why || ''));
  const chain = gf.check(plain(4, 10, 2, [goalF(1, { when: 'every_change' }), capF(11, { when: 'every_change' }), { fact: 'amount', holders: 2 }])).findings.find((f) => f.code === 'GF-L13' && f.variant === 'chain' && /known at 11/.test(f.why));
  t('L3: a chain whose start is likely (9.1%) is not called rare', /known at 11 after 1 hidden amount of a round: about 9\.1% before any call/.test(chain?.why || ''));
  const d20 = gf.check(plain(3, 9, 3, [goalF(26, { when: 'every_change' }), capF(0), paidF()]));
  t('L4: review d20, a chain that needs more hidden amounts than one round holds says "over more than one round"', d20.findings.some((f) => /after 4 hidden amounts over more than one round/.test(f.why)));
  const d30 = gf.check(plain(2, 199, 2, [{ fact: 'in_range', when: 'once', bounds_set: 'before', asks: 1, low: 5, high: 5 }]));
  t('L2: review d30, GF-L05 prints its figure as every finding does (0.9974%, not 1.0%)', /about 0\.9974% for at least one of 2 hidden holders/.test(kind(d30, 'GF-L05', 'bound')?.why || ''));
  const maybe = gf.check(['# SPEC', '', '## Public ledger fields', '', '| Field | Type | Written by | Notes |', '|---|---|---|---|', '| `log` | `List<Maybe<Uint<64>>>` | `deposit` | |', '| `runningTotal` | `Maybe<Uint<64>>` | `deposit` | |', '', '## Circuits', '', '| Circuit | Who | Args | Effect |', '|---|---|---|---|', '| `deposit` | anyone | `amount: Uint<64>` | adds |', ''].join('\n'));
  t('L6: review c01, a List of Maybe numbers (GF-L07) and a Maybe running total (GF-L01) are read', maybe.findings.some((f) => f.code === 'GF-L07' && f.fields?.includes('log')) && maybe.findings.some((f) => f.code === 'GF-L01' && f.fields?.includes('runningTotal')));
}

// H1 (round 10): the review's large designs run in well under a second each (round 9: a stack overflow, exit 2, or
// minutes): 100,000 holders with 87,699 revealed and amounts to a billion; 403 with 400 revealed and a goal of 5,000
// after every change; 20,000 with 15,000 revealed and a round-end total; 310 with 300 revealed.
{
  const huge = [
    plain(100000, 1e9, 3, [goalF(999999999), capF(1000000001, { when: 'every_change' }), { fact: 'amount', holders: 87699 }]),
    plain(403, 1000, 3, [goalF(5000, { when: 'every_change' }), { fact: 'amount', holders: 400 }]),
    plain(20000, 1e6, 5, [{ fact: 'total', when: 'round_end' }, { fact: 'amount', holders: 15000 }]),
    plain(310, 5000, 3, [{ fact: 'total', when: 'round_end' }, { fact: 'amount', holders: 300 }]),
  ];
  // Each in its own process with a clock, so a hang fails this check instead of stopping the self-test.
  const times = huge.map((s, i) => { const t0 = Date.now(); const r = spawnSync(process.execPath, [CLI, tmp(`huge-${i}.json`, JSON.stringify(s))], { encoding: 'utf8', env: {}, timeout: 20000 }); return [Date.now() - t0, r.signal ? 'stopped' : r.status]; });
  t(`H1: the review's large designs finish (${times.map(([ms]) => `${ms} ms`).join(', ')}) with exit 1, not 2`, times.every(([ms, exit]) => ms < 5000 && exit === 1));
}

// Large windows are not walked one size at a time: only the sizes where a bound can change. Same answers either way.
{
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const flat = (m) => JSON.stringify([[...m.best].map(([k, r]) => [k, r.tight.value, r.tight.pinned, r.likely ? r.likely.odds : 0]).sort(), [...m.stats].sort()]);
  let differ = 0, n = 0;
  for (let i = 0; i < 500; i++) {
    const N = 2 + rnd(i % 3 ? 60 : 12), M = 1 + rnd(20), removes = rnd(5) === 0;
    const s = plain(N, M, rnd(5) ? 1 + rnd(N) : null, [], removes ? withRemoves(rnd(2) ? 'organiser' : 'holder_own') : {});
    const when = () => (s.rounds ? ['every_change', 'round_end', 'once'] : ['every_change', 'once'])[rnd(s.rounds ? 3 : 2)];
    s.public.push(goalF(rnd(4 * N * M + 5), { when: when() }));
    if (rnd(2)) s.public.push(capF(rnd(4 * N * M + 5), { when: when() }));
    if (rnd(3) === 0) s.public.push(paidF({ when: s.rounds ? 'round_end' : 'once' }));
    if (rnd(3) === 0) s.public.push({ fact: 'total', when: s.rounds && rnd(2) ? 'round_end' : 'once' });
    if (rnd(2)) s.public.push({ fact: 'amount', holders: rnd(N) });
    const v = gf.validate(s);
    n++;
    if (flat(bounds.boundsModel(v)) !== flat(bounds.boundsModel(v, { limit: 0 }))) { differ++; if (differ < 3) console.log(`     ${JSON.stringify(s)}`); }
  }
  t(`window sizes: the short list gives the same answers as every size (${n} designs)`, n === 500 && differ === 0);
  const huge = run(small(1000000, 3, 3, [goalF(15000)]));
  t('a million holders: a goal of 5000 × max is still found as "each exactly max" (rare)', /exactly 3 /.test(kind(huge, 'GF-L13', 'floor', 'at_least_goal')?.what || '') && kind(huge, 'GF-L13', 'floor', 'at_least_goal').severity === 'narrows');
}

// covers: GF-49@ca0885 GF-37@4464f7 GF-33@1018f7
{
  const full = (m) => run(small(10, 3, m, [goalF(3 * m)]));
  t('GF-49 goal 3 × max in rounds of 3: max 3 → 1 in 64, likely (LEAK)', kind(full(3), 'GF-L13', 'floor').severity === 'leak' && /likely/.test(kind(full(3), 'GF-L13', 'floor').why));
  t('GF-49 the same at max 4 → 1 in 125, rare (NARROWS), and the text says it is certain when it happens', kind(full(4), 'GF-L13', 'floor').severity === 'narrows' && /Rare.*certain when it happens/.test(kind(full(4), 'GF-L13', 'floor').why));
  const one = (m) => run(small(10, 1, m, [goalF(m)]));
  t('GF-49 one hidden amount, goal = max: max 99 → 1 in 100 (LEAK)', kind(one(99), 'GF-L13', 'floor').severity === 'leak');
  t('GF-49 the same at max 100 → 1 in 101 (NARROWS)', kind(one(100), 'GF-L13', 'floor').severity === 'narrows' && /exactly 100 /.test(kind(one(100), 'GF-L13', 'floor').what));
  const vote = run(small(3, 3, 1, [{ fact: 'amount', holders: 2 }, goalF(2)]));
  t('GF-49 two answers that each leave one value at the same known sum count together (2 in 2)', /2 in 2/.test(kind(vote, 'GF-L13', 'floor').why) && /2 in 2/.test(kind(vote, 'GF-L13', 'ceiling').why));
  t('GF-49 a rare exact amount accepted as NARROWS stays accepted', run((s) => { small(10, 3, 100, [goalF(300)])(s); s.accept = [{ rule: 'GF-L13', variant: 'floor', about: 'at_least_goal', severity: 'narrows', why: 'all three at the most is rare' }, { rule: 'GF-L13', variant: 'member_ceiling', about: 'at_least_goal', severity: 'narrows', why: 'rare' }]; }).exit === 0);
  t('GF-49 the same acceptance when amounts.max drops to 3 → re-opened', run((s) => { small(10, 3, 3, [goalF(9)])(s); s.accept = [{ rule: 'GF-L13', variant: 'floor', about: 'at_least_goal', severity: 'narrows', why: 'all three at the most is rare' }]; }).findings.some((f) => f.code === 'GF-L13' && f.variant === 'floor' && f.reopened));
}

// covers: GF-40@852a72 GF-23@dae5fc GF-28@b985ae
{
  const h1 = (withTotal, cap = 500, o = {}) => small(12, 6, 100, [...(withTotal ? [{ fact: 'total', when: withTotal }] : []), goalF(500, { when: 'every_change', ...o }), capF(cap, { when: 'every_change', ...o })]);
  t('GF-40 goal = cap after every change, no total → L01', has(run(h1(null)), 'GF-L01', 'leak'));
  t('GF-40 the same with a round-end total (the 0.1.0 README example) → still L01', has(run(h1('round_end')), 'GF-L01', 'leak') && run(h1('round_end')).exit === 1);
  t('GF-40 with a total once → still L01', has(run(h1('once')), 'GF-L01', 'leak'));
  t('GF-40 a pair 1 apart with a round-end total → L01', has(run(h1('round_end', 501)), 'GF-L01', 'leak'));
  t('GF-40 a pair a full amount apart with a round-end total → no L01', !has(run(h1('round_end', 600)), 'GF-L01'));
  t('GF-40 the finding says the pair pins the total', /goal and the cap/.test(run(h1('round_end')).findings.find((f) => f.code === 'GF-L01').why));
  t('GF-40 with only a total after every change the text is about the total', !/goal and the cap/.test(run((s) => setFact(s, { fact: 'total', when: 'every_change' })).findings.find((f) => f.code === 'GF-L01').why));
  const merged = (totalWhen, pairWhen) => gf.withBoundsTotal(gf.validate({ ...base(), public: [{ fact: 'total', when: totalWhen }, goalF(300, { when: pairWhen }), capF(300, { when: pairWhen })] })).public.find((f) => f.fact === 'total');
  t('GF-40 pair at round end, total once → the model\'s total is at round end', merged('once', 'round_end').when === 'round_end' && merged('once', 'round_end').from_pair === true);
  t('GF-40 pair once, total at round end → the real total stands', merged('round_end', 'once').when === 'round_end' && !merged('round_end', 'once').from_pair);
  t('GF-40 goal after every change, cap once → the pair pins the total once', gf.withBoundsTotal(gf.validate({ ...base(), public: [goalF(300, { when: 'every_change' }), capF(300)] })).public.find((f) => f.fact === 'total').when === 'once');
  t('GF-40 the real round-end total\'s extremes are still reported (L17)', runRaw(h1('round_end')).findings.some((f) => f.code === 'GF-L17' && f.variant === 'all'));
  // A goal above the cap (the round-7 review, and two held-out checks)
  t('GF-23 cap two below the goal, both after every change → the total is exact after every change: L15 and L01', (() => { const r = run(small(12, 6, 100, [goalF(1502, { when: 'every_change' }), capF(1500, { when: 'every_change' })])); return has(r, 'GF-L15', 'leak') && has(r, 'GF-L01', 'leak'); })());
  t('GF-28 goal 1500 above cap 1400 with max 500 → L16', has(run(small(10, 5, 500, [goalF(1500), capF(1400)])), 'GF-L16', 'leak'));
  t('GF-28 the mirror (goal 1400, cap 1500) → L16', has(run(small(10, 5, 500, [goalF(1400), capF(1500)])), 'GF-L16', 'leak'));
  t('GF-28 goal 26 above cap 24, max 10 → L15, and no extreme-total finding for a pair', (() => { const r = runRaw(small(6, 5, 10, [goalF(26), capF(24)])); return has(r, 'GF-L15', 'leak') && !r.findings.some((f) => f.code === 'GF-L17'); })());
  t('GF-28 the fix says how far apart: the cap max above the goal, or the goal max + 2 above the cap', /cap at least amounts\.max \(500\) above the goal/.test(run(small(10, 5, 500, [goalF(1400), capF(1500)])).findings.find((f) => f.code === 'GF-L16').fix) && /goal at least amounts\.max \+ 2 \(502\) above the cap/.test(run(small(10, 5, 500, [goalF(1500), capF(1400)])).findings.find((f) => f.code === 'GF-L16').fix));
  t('GF-28 goal max + 2 above the cap → clean of L16; max + 1 → L16', !has(run(small(10, 5, 500, [goalF(2002), capF(1500)])), 'GF-L16') && has(run(small(10, 5, 500, [goalF(2001), capF(1500)])), 'GF-L16'));
}

// covers: GF-41@a6616f GF-27@13cc00
{
  const vote = small(3, 3, 1, [{ fact: 'amount', holders: 2 }, goalF(2)]);
  const r = run(vote), fl = kind(r, 'GF-L13', 'floor'), ce = kind(r, 'GF-L13', 'ceiling');
  t('GF-41 the 0.1.0 README vote: "met" → LEAK, naming the revealed sum', fl?.severity === 'leak' && /exactly 1 /.test(fl.what) && /add up to 1\./.test(fl.what));
  t('GF-41 the 0.1.0 README vote: "not met" → LEAK', ce?.severity === 'leak' && /is 0/.test(ce.what) && /add up to 1\./.test(ce.what));
  t('GF-41 the text counts 1 hidden amount, not 2', /^1 hidden amount can stand/.test(fl.why) && /^1 hidden amount can stand/.test(ce.why));
  const narrow = ['floor', 'ceiling'].map((variant) => ({ rule: 'GF-L13', variant, about: 'at_least_goal', severity: 'narrows', why: 'we thought it was only a bound' }));
  const acc = run((s) => { vote(s); s.accept = narrow; });
  t('GF-41 both accepted as NARROWS → re-opened, exit 1', acc.exit === 1 && acc.findings.filter((f) => f.code === 'GF-L13' && f.reopened).length === 2);
  const d = (pub, rev, k = 3, m = 100) => small(10, k, m, [...pub, { fact: 'amount', holders: rev }]);
  t('GF-41 goal 200, rounds of 3, 1 revealed, max 100 → exact when the revealed one put in 0, but rare: NARROWS', (() => { const f = kind(run(d([goalF(200)], 1)), 'GF-L13', 'floor'); return f.severity === 'narrows' && /add up to 0\./.test(f.what) && /exactly 100 /.test(f.what); })());
  t('GF-41 the same shape with max 3 (goal 6) → 1 in 16: LEAK', kind(run(d([goalF(6)], 1, 3, 3)), 'GF-L13', 'floor').severity === 'leak');
  t('GF-41 goal 150, rounds of 3, 1 revealed → the floor can\'t reach 100: at least 50', (() => { const f = kind(run(d([goalF(150)], 1)), 'GF-L13', 'floor'); return f.severity === 'narrows' && /at least 50 /.test(f.what); })());
  t('GF-41 goal 150, 2 revealed, max 100 → 0 when they add up to 149: 1 in 101, NARROWS', (() => { const f = kind(run(d([goalF(150)], 2)), 'GF-L13', 'ceiling'); return f.severity === 'narrows' && /add up to 149\./.test(f.what) && /is 0/.test(f.what); })());
  t('GF-41 the same with max 99 → 1 in 100: LEAK', kind(run(d([goalF(150)], 2, 3, 99)), 'GF-L13', 'ceiling').severity === 'leak');
  t('GF-41 a cap with 2 revealed: "over" leaves the hidden one exactly 100 when they add up to 51', (() => { const f = kind(run(d([capF(150)], 2)), 'GF-L13', 'floor', 'at_most_cap'); return /exactly 100 /.test(f.what) && /add up to 51\./.test(f.what); })());
  t('GF-41 no rounds, 3 revealed, goal 150 → a ceiling of 0 at the right sum', /is 0/.test(kind(run((s) => { d([goalF(150)], 3)(s); s.rounds = null; }), 'GF-L13', 'ceiling')?.what || ''));
}

// covers: GF-42@d38170 GF-52@ed315a GF-07@e520be
{
  const paid = (max, k, m, extra = []) => small(max, k, m, [paidF(), ...extra]);
  const fl = (r) => kind(r, 'GF-L09', 'floor');
  t('GF-42 everyone paid, amounts up to 1000 → floor of 1 (NARROWS)', fl(run(paid(10, 3, 1000)))?.severity === 'narrows' && /at least 1 /.test(fl(run(paid(10, 3, 1000))).what) && run(paid(10, 3, 1000)).exit === 1);
  t('GF-42 the 0.1.0 README example (amounts 0 or 1, rounds of 3) → 1 in 8: LEAK, exit 1', fl(run(paid(10, 3, 1)))?.severity === 'leak' && /exactly 1 /.test(fl(run(paid(10, 3, 1))).what) && run(paid(10, 3, 1)).exit === 1);
  t('GF-42 amounts 0 or 1, rounds of 6 → 1 in 64: LEAK', fl(run(paid(10, 6, 1))).severity === 'leak');
  t('GF-42 rounds of 7 → 1 in 128 for anyone, but a member who paid sees 6 others: still 1 in 64 (LEAK)', fl(run(paid(10, 7, 1))).severity === 'leak');
  t('GF-42 rounds of 8 → 1 in 128 even for a member: NARROWS', fl(run(paid(10, 8, 1))).severity === 'narrows');
  t('GF-42 amounts up to 2 → NARROWS', fl(run(paid(10, 3, 2)))?.severity === 'narrows');
  t('GF-42 rounds of 1, max 50 → LEAK: a "no" is the one actor\'s 0 (1 in 51)', (() => { const f = fl(run(paid(10, 1, 50))); return f.severity === 'leak' && /put in 0 /.test(f.what) && !/member/.test(f.what); })());
  t('GF-42 rounds of 1, max 1000 → the same, rare: NARROWS', fl(run(paid(10, 1, 1000))).severity === 'narrows');
  t('GF-42 rounds of 3 with 2 revealed, max 50 → LEAK', (() => { const f = fl(run(paid(10, 3, 50, [{ fact: 'amount', holders: 2 }]))); return f.severity === 'leak' && /revealed/.test(f.what); })());
  t('GF-42 rounds of 2, max 50 → LEAK to the member who paid', (() => { const f = fl(run(paid(10, 2, 50))); return f.severity === 'leak' && /member/.test(f.what); })());
  t('GF-42 rounds of 4 with 1 revealed, max 50 → NARROWS', fl(run(paid(10, 4, 50, [{ fact: 'amount', holders: 1 }])))?.severity === 'narrows');
  t('GF-42 "not met" and "everyone paid" together leave each exactly 1 (max 2, goal 4, three actors) → both LEAK', (() => { const r = run(paid(3, 3, 2, [goalF(4)])); return fl(r).severity === 'leak' && kind(r, 'GF-L13', 'ceiling').severity === 'leak' && /exactly 1 /.test(kind(r, 'GF-L13', 'ceiling').what); })());
  t('GF-42 a goal answer early in the round shows the others paid, so a "no" is the last one\'s 0', (() => { const f = fl(run(paid(4, 3, 3, [goalF(8, { when: 'every_change' })]))); return f.severity === 'leak' && /put in 0 /.test(f.what); })());
  t('GF-42 accepted by kind: floor', run((s) => { paid(10, 3, 1000)(s); s.accept = [{ rule: 'GF-L09', variant: 'floor', severity: 'narrows', why: 'paid means at least 1' }]; }).exit === 0);
  t('GF-42 an accept for "who" does not cover the floor', run((s) => { paid(10, 3, 1000)(s); s.accept = [{ rule: 'GF-L09', variant: 'who', severity: 'leak', why: 'roster is public' }]; }).exit === 1);
  t('GF-42 accepted as NARROWS, then amounts become 0 or 1 → re-opened', run((s) => { paid(10, 3, 1)(s); s.accept = [{ rule: 'GF-L09', variant: 'floor', severity: 'narrows', why: 'paid means at least 1' }]; }).exit === 1);
  const removing = (m, k = 3) => (s) => { s.amounts.max = m; s.rounds.min_per_round = k; s.public = [paidF()]; };
  t('GF-42 with removes → a floor on each add (NARROWS), LEAK at 0 or 1 in rounds of 3', fl(run(removing(1000)))?.severity === 'narrows' && fl(run(removing(1)))?.severity === 'leak');
  t('GF-42 with removes, rounds of 1, max 50 → LEAK; rounds of 2 → LEAK to a member', fl(run(removing(50, 1)))?.severity === 'leak' && /member/.test(fl(run(removing(50, 2))).what));
  t('GF-42 no "everyone paid" → no floor kind', !fl(run()));
  t('GF-42 the savings circle accepts it and passes', (() => { const r = gf.check(JSON.parse(fs.readFileSync(path.join(EXAMPLES, 'savings-circle.json'), 'utf8'))); return r.exit === 0 && r.findings.some((f) => f.code === 'GF-L09' && f.variant === 'floor' && f.accepted); })());
  // "Everyone paid" beside a cap answered after every change (the round-7 review's case)
  const m2 = run(small(4, 3, 2, [capF(2, { when: 'every_change' }), paidF()]));
  t('GF-52 cap 2 after every change + everyone paid: two "under" answers and a yes leave each exactly 1, to anyone (LEAK)', (() => { const f = kind(m2, 'GF-L13', 'ceiling', 'at_most_cap'); return f.severity === 'leak' && /exactly 1 /.test(f.what) && !/member/.test(f.what) && /Everyone paid/.test(f.why); })());
  t('GF-52 without "everyone paid" the same cap leaves each at most 2, the most an amount can be: no ceiling for anyone', !kind(run(small(4, 3, 2, [capF(2, { when: 'every_change' })])), 'GF-L13', 'ceiling', 'at_most_cap'));
}

// covers: GF-43@20c582 GF-50@5c64a0
{
  const votes = run(small(3, 3, 1, [goalF(2)]));
  t('GF-43 three voters, goal 2, nobody revealed → nothing for an outsider', !kind(votes, 'GF-L13', 'floor') && !kind(votes, 'GF-L13', 'ceiling'));
  t('GF-43 … but a member who voted no and sees "met" knows both other votes (1 in 4: LEAK)', (() => { const f = kind(votes, 'GF-L13', 'member_floor'); return f?.severity === 'leak' && /own amounts add up to 0\./.test(f.what) && /member/.test(f.what); })());
  t('GF-43 … and one who voted yes and sees "not met" (LEAK)', (() => { const f = kind(votes, 'GF-L13', 'member_ceiling'); return f?.severity === 'leak' && /own amounts add up to 1\./.test(f.what); })());
  const circle = (k, goal, m = 50000) => small(12, k, m, [goalF(goal)]);
  t('GF-43 months of 3, goal twice the largest amount → exact for a member who put in nothing, rare at max 50000 (NARROWS)', (() => { const f = kind(run(circle(3, 100000)), 'GF-L13', 'member_floor'); return f.severity === 'narrows' && /exactly 50000 /.test(f.what); })());
  t('GF-43 the same shape at max 3 (goal 6) → 1 in 16: LEAK', kind(run(circle(3, 6, 3)), 'GF-L13', 'member_floor').severity === 'leak');
  t('GF-50 months of 5, goal 3 times the largest amount → only what a member\'s own payments over the year add up to (member_ceiling, NARROWS)', (() => { const r = run(circle(5, 150000)); const open = r.findings.filter((f) => f.severity !== 'note'); return open.length === 1 && open[0].variant === 'member_ceiling' && open[0].severity === 'narrows' && /add up to 149999\./.test(open[0].what); })());
  const capped = run(small(10, 3, 3, [capF(2)]));
  t('GF-43 cap 2 under max 3 → a ceiling for anyone (NARROWS) and an exact 0 for the member who filled the cap (LEAK)', kind(capped, 'GF-L13', 'ceiling').severity === 'narrows' && kind(capped, 'GF-L13', 'member_ceiling').severity === 'leak');
  t('GF-43 when anyone already has the LEAK, no member kind is added', (() => { const r = run(small(10, 3, 3, [goalF(9)])); return kind(r, 'GF-L13', 'floor').severity === 'leak' && !kind(r, 'GF-L13', 'member_floor'); })());
  t('GF-43 when a member has no LEAK beyond what anyone has, no member kind is added', (() => { const r = run(small(10, 3, 1000, [goalF(2500)])); return kind(r, 'GF-L13', 'floor').severity === 'narrows' && !kind(r, 'GF-L13', 'member_floor'); })());
  t('GF-43 one hidden holder → no member kinds', (() => { const r = run(small(3, 3, 100, [{ fact: 'amount', holders: 2 }, goalF(150)])); return !r.findings.some((f) => /^member_/.test(f.variant || '')); })());
  t('GF-43 accepting "floor" does not accept "member_floor"', run((s) => { small(3, 3, 1, [goalF(2)])(s); s.accept = ['floor', 'ceiling'].map((variant) => ({ rule: 'GF-L13', variant, about: 'at_least_goal', severity: 'leak', why: 'x is fine' })); }).exit === 1);
  t('GF-43 the member kinds are accepted by name', run((s) => { small(3, 3, 1, [goalF(2)])(s); s.accept = ['member_floor', 'member_ceiling'].map((variant) => ({ rule: 'GF-L13', variant, about: 'at_least_goal', severity: 'leak', why: 'a voter knows their own vote' })); }).exit === 0);
  t('GF-43 with removes the member\'s net change is named', /net change/.test(kind(run((s) => { s.public = [goalF(100)]; }), 'GF-L13', 'member_floor')?.what || ''));
  // Over several rounds (the round-7 review's High 1)
  const two = run(small(5, 5, 1, [goalF(10)]));
  t('GF-50 five holders, rounds of 5, max 1, goal 10: met after two rounds means all ten were 1 (exact; 1 in 1024, NARROWS)', (() => { const f = kind(two, 'GF-L13', 'floor'); return f && /exactly 1 /.test(f.what) && /^10 hidden amounts/.test(f.why) && f.severity === 'narrows'; })());
  t('GF-50 two holders, rounds of 2, max 1, goal 4 → all four were 1: 1 in 16, LEAK', kind(run(small(2, 2, 1, [goalF(4)])), 'GF-L13', 'floor')?.severity === 'leak');
  t('GF-50 rounds that are always full (3 of 3), max 1, goal 4 → 4 amounts can\'t be a whole number of rounds: no floor', !kind(run(small(3, 3, 1, [goalF(4)])), 'GF-L13', 'floor'));
  t('GF-50 the same with rounds of 2 or 3 → two rounds of 2 can: LEAK', kind(run(small(3, 2, 1, [goalF(4)])), 'GF-L13', 'floor')?.severity === 'leak');
  t('GF-50 a member whose own two votes make the goal\'s count but one: the others in both rounds are 0', (() => { const f = kind(run(small(5, 5, 2, [goalF(5)])), 'GF-L13', 'member_ceiling'); return f && /is 0/.test(f.what) && /add up to 4\./.test(f.what) && /^8 hidden amounts/.test(f.why); })());
}

// covers: GF-51@65400c GF-30@aa09b5
{
  const own = (pub, m = 2) => (s) => { s.holders.max = 3; s.rounds.min_per_round = 3; s.amounts.max = m; s.remove_rule = { who: 'holder_own', whole: false }; s.public = pub; };
  const org = (pub, m = 2) => (s) => { own(pub, m)(s); s.remove_rule = { who: 'organiser' }; };
  t('GF-51 holders take back their own, goal 1: "not met" means every net change is 0, to anyone (1 in 27: LEAK)', (() => { const f = kind(run(own([goalF(1)])), 'GF-L13', 'ceiling'); return f?.severity === 'leak' && /every hidden net change behind it is 0/.test(f.what); })());
  t('GF-51 the same with the organiser removing → a net change can be negative: no ceiling for anyone', !kind(run(org([goalF(1)])), 'GF-L13', 'ceiling'));
  t('GF-51 holders take back their own, cap 1: a member at net 1 who sees "under" knows the others are at 0', (() => { const f = kind(run(own([capF(1)])), 'GF-L13', 'member_ceiling') || kind(run(own([capF(1)])), 'GF-L13', 'ceiling'); return /is 0|at most 1/.test(f.what); })());
  const L17 = (r) => r.findings.find((f) => f.code === 'GF-L17' && f.variant === 'all');
  t('GF-30 a total with holders taking back their own: both extremes, nets from 0 (2 in 27 at max 2)', (() => { const f = L17(runRaw(own([{ fact: 'total', when: 'round_end' }]))); return f.severity === 'leak' && /lowest or highest/.test(f.what) && /0 or 2 each \(net\)/.test(f.why); })());
  t('GF-30 a total with the organiser removing: a round can move it by −6 or 6, nets from −2 to 2 (2 in 125 at max 2: LEAK)', (() => { const f = L17(runRaw(org([{ fact: 'total', when: 'round_end' }]))); return f.severity === 'leak' && /lowest or highest/.test(f.what) && /moves the total by −6 or 6 means −2 or 2 each \(net\)/.test(f.why); })());
  t('GF-30 the same at max 3: 2 in 343, NARROWS', L17(runRaw(org([{ fact: 'total', when: 'round_end' }], 3))).severity === 'narrows');
}

// covers: GF-44@058032 GF-53@26ce27 GF-19@12dbc9
{
  const often = (v, extra = [], m = 1000) => small(10, 3, m, [goalF(v, { when: 'every_change' }), ...extra]);
  const fl = (r) => kind(r, 'GF-L13', 'floor', 'at_least_goal'), ce = (r) => kind(r, 'GF-L13', 'ceiling', 'at_least_goal');
  t('GF-44 goal 500 after every change → "met" after the first change is a floor of 500 on it', fl(run(often(500)))?.severity === 'narrows' && /at least 500 /.test(fl(run(often(500))).what) && /^1 hidden amount can stand/.test(fl(run(often(500))).why));
  t('GF-44 … and "not met" a ceiling of 499', /at most 499 /.test(ce(run(often(500)))?.what || ''));
  t('GF-44 the same goal answered once → no floor for anyone (3 amounts behind it)', !fl(run(small(10, 3, 1000, [goalF(500)]))));
  t('GF-44 goal 3 after every change, max 3 → the first change can be exactly 3: 1 in 4 (LEAK)', fl(run(often(3, [], 3)))?.severity === 'leak');
  t('GF-44 goal 2500 after every change, no total → a floor of 500 (NARROWS), no ceiling for anyone', fl(run(often(2500)))?.severity === 'narrows' && /at least 500 /.test(fl(run(often(2500))).what) && !ce(run(often(2500))));
  const withTotal = run(often(125, [{ fact: 'total', when: 'round_end' }], 50));
  // Round 9 (LEAK or NARROWS by the chance before any call): the next change is exact only when the
  // round-end total sat at one value first, so it is rare (NARROWS), and still named, "certain when it happens".
  t('GF-44 goal after every change with a round-end total, max 50 → the next change against a number anyone can read: NARROWS both ways, certain when it happens', fl(withTotal)?.severity === 'narrows' && ce(withTotal)?.severity === 'narrows' && /total/.test(fl(withTotal).what) && /is 0/.test(ce(withTotal).what) && /certain when it happens/.test(fl(withTotal).why));
  t('GF-44 the same at max 100 → 1 in 101: NARROWS', fl(run(often(250, [{ fact: 'total', when: 'round_end' }], 100))).severity === 'narrows');
  t('GF-44 a cap after every change with a round-end total, max 50 → NARROWS (round 9: rare before any call)', kind(run(small(10, 3, 50, [capF(70, { when: 'every_change' }), { fact: 'total', when: 'round_end' }])), 'GF-L13', 'ceiling', 'at_most_cap')?.severity === 'narrows');
  t('GF-44 a goal of 0 with a round-end total → nothing about the goal ("not met" can\'t happen, "met" says nothing)', !fl(run(often(0, [{ fact: 'total', when: 'round_end' }]))) && !ce(run(often(0, [{ fact: 'total', when: 'round_end' }]))));
  // Windows between two moments
  t('GF-53 a goal after every change and a total once at the close, max 50 → a "not met" is checked against the later total: the amount between is exactly 50 (NARROWS since round 9: rare before any call, certain when it happens)', (() => { const f = fl(run(often(125, [{ fact: 'total', when: 'once' }], 50))); return f?.severity === 'narrows' && /total published later/.test(f.what) && /exactly 50 /.test(f.what) && /certain when it happens/.test(f.why); })());
  t('GF-57 … and a "met" against it needs the earlier total to have been exactly 125: 3 in 28 of 1 in 51, NARROWS', ce(run(often(125, [{ fact: 'total', when: 'once' }], 50)))?.severity === 'narrows');
  t('GF-53 a window that starts and ends inside rounds holds fewer hidden amounts: goal 103 after every change, max 10, rounds of 2 → a member with 11 payments of their own needs only 9 others between', /^9 hidden amounts can stand between/.test(kind(run(small(5, 2, 10, [goalF(103, { when: 'every_change' })])), 'GF-L13', 'member_ceiling')?.why || ''));
  t('GF-53 a total after every change is GF-L01\'s business: no floor or ceiling is worked out from it', (() => { const r = run(small(2, 1, 1, [goalF(2, { when: 'every_change' }), { fact: 'total', when: 'every_change' }])); return has(r, 'GF-L01') && !kind(r, 'GF-L13', 'ceiling'); })());
  t('GF-53 a goal and a cap one below it turn together: one answer, so no floor of its own for the cap', !kind(run(small(2, 1, 5, [goalF(20, { when: 'every_change' }), capF(19, { when: 'every_change' })])), 'GF-L13', 'floor', 'at_most_cap'));
  t('GF-53 a goal each round and a total once (the limit 0.2.0\'s README named) → named against the later total; a member\'s view LEAKs at max 3 (round 9: anyone\'s is rare before any call)', (() => { const r = run(small(6, 3, 3, [goalF(9, { when: 'round_end' }), { fact: 'total', when: 'once' }])); const f = ce(r), m = kind(r, 'GF-L13', 'member_ceiling'); return f?.severity === 'narrows' && /total published later/.test(f.what) && m?.severity === 'leak' && /total published later/.test(m.what); })());
  t('GF-53 goal at round end with a round-end total → the total already says it: nothing from the pair of them', !ce(run(small(10, 3, 1000, [goalF(2500, { when: 'round_end' }), { fact: 'total', when: 'round_end' }]))));
  t('GF-53 "not met" at one round end, "over the cap" at the next: the round between brought at least cap + 1 − (goal − 1)', (() => { const f = kind(run(small(6, 1, 3, [goalF(10, { when: 'round_end' }), capF(11, { when: 'round_end' })])), 'GF-L13', 'floor', 'at_most_cap'); return f?.severity === 'leak' && /exactly 3 /.test(f.what) && /after an earlier "not met"/.test(f.what); })());
  t('GF-53 "met" at one round end and still "under the cap" at the next, goal = cap: the round between brought 0', (() => { const f = kind(run(small(4, 2, 1, [goalF(5, { when: 'round_end' }), capF(5, { when: 'round_end' })])), 'GF-L13', 'ceiling', 'at_most_cap'); return f?.severity === 'leak' && /is 0/.test(f.what) && /after an earlier/.test(f.what); })());
}

// covers: GF-45@75abe6 GF-05@a03d56
{
  const g = (m, k, when, extra = []) => small(10, k, m, [goalF(50, { when }), ...extra]);
  const L04 = (r, variant) => kind(r, 'GF-L04', variant);
  t('GF-45 amounts 0 or 1, goal after every change → the change that crosses it is exactly 1 (LEAK)', L04(run(g(1, 3, 'every_change')), 'change')?.severity === 'leak' && /exactly 1 /.test(L04(run(g(1, 3, 'every_change')), 'change').what));
  t('GF-45 amounts up to 2 → NARROWS', L04(run(g(2, 3, 'every_change')), 'change')?.severity === 'narrows');
  t('GF-45 a cap the same way', kind(run(small(10, 3, 1, [capF(50, { when: 'every_change' })])), 'GF-L04', 'change')?.severity === 'leak');
  t('GF-45 a goal without a value turns too', kind(run(small(10, 3, 1, [{ fact: 'at_least_goal', when: 'every_change', goal_set: 'before', asks: 1 }])), 'GF-L04', 'change')?.severity === 'leak');
  t('GF-45 with removes, amounts 0 or 1 → LEAK', kind(run((s) => { s.amounts.max = 1; s.public = [goalF(50, { when: 'every_change' })]; }), 'GF-L04', 'change')?.severity === 'leak');
  t('GF-45 at round end, rounds of 1, amounts 0 or 1 → LEAK', L04(run(g(1, 1, 'round_end')), 'round')?.severity === 'leak');
  t('GF-45 at round end, rounds of 3 → NARROWS', L04(run(g(1, 3, 'round_end')), 'round')?.severity === 'narrows');
  t('GF-45 at round end, rounds of 2 → LEAK to a member', (() => { const f = L04(run(g(1, 2, 'round_end')), 'round'); return f.severity === 'leak' && /member/.test(f.what); })());
  t('GF-45 at round end, rounds of 3 with 2 revealed → LEAK to anyone', (() => { const f = L04(run(g(1, 3, 'round_end', [{ fact: 'amount', holders: 2 }])), 'round'); return f.severity === 'leak' && /^Anyone/.test(f.what); })());
  t('GF-45 at round end, rounds of 1, amounts up to 2 → NARROWS', L04(run(g(2, 1, 'round_end')), 'round')?.severity === 'narrows');
  t('GF-46 a goal of 0 is met from the start: no "which change crossed it" finding', !L04(run(small(10, 3, 1, [goalF(0, { when: 'every_change' })])), 'change'));
  t('GF-46 every holder revealed → no crossing finding either', !L04(run(small(4, 3, 1, [goalF(2, { when: 'every_change' }), { fact: 'amount', holders: 'all' }])), 'change'));
  t('GF-45 accepted as NARROWS, then amounts become 0 or 1 → re-opened', run((s) => { g(1, 3, 'every_change')(s); s.accept = [{ rule: 'GF-L04', variant: 'change', about: 'at_least_goal', severity: 'narrows', why: 'the crossing change is fine to see' }]; }).findings.some((f) => f.code === 'GF-L04' && f.reopened));
}

// covers: GF-46@564c72 GF-36@9984cc GF-31@61f323
{
  const noValue = (when, k = 3, extra = []) => small(10, k, 1000, [{ fact: 'at_least_goal', when, goal_set: 'before', asks: 1 }, ...extra]);
  t('GF-46 goal without value after every change, rounds of 3 → D03', has(run(noValue('every_change')), 'GF-D03', 'design') && /after a single change/.test(run(noValue('every_change')).findings.find((f) => f.code === 'GF-D03').why));
  t('GF-46 goal without value after every change, rounds of 8 → D03 too', has(run(noValue('every_change', 8)), 'GF-D03', 'design'));
  t('GF-46 the same at round end, rounds of 3 → D03 as well (GF-36)', has(run(noValue('round_end')), 'GF-D03', 'design'));
  t('GF-46 a cap without value after every change → D03 about the cap', run(small(10, 3, 1000, [{ fact: 'at_most_cap', when: 'every_change', goal_set: 'before', asks: 1 }])).findings.some((f) => f.code === 'GF-D03' && f.about === 'at_most_cap'));
  t('GF-46 with the value → no D03', !has(run(small(10, 3, 1000, [goalF(5000, { when: 'every_change' })])), 'GF-D03'));
  t('GF-46 a DESIGN finding is a finding like any other: accepted at "design" it no longer fails the run', run((s) => { noValue('every_change')(s); s.accept = [{ rule: 'GF-D03', about: 'at_least_goal', severity: 'design', why: 'the goal is set at the meeting and can\'t be written here' }, { rule: 'GF-L04', variant: 'change', about: 'at_least_goal', severity: 'narrows', why: 'fine' }]; }).exit === 0);
  const all = (pub, k = 1) => small(4, k, 100, [...pub, { fact: 'amount', holders: 'all' }]);
  t('GF-46 every holder revealed, goal without value, rounds of 1 → no D03, and no note either', (() => { const r = run(all([{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1 }])); return !has(r, 'GF-D03') && !r.findings.some((f) => f.code === 'GF-N05'); })());
  t('GF-46 every holder revealed, goal with a value → no L13', !run(all([goalF(50)])).findings.some((f) => f.code === 'GF-L13'));
  t('GF-46 every holder revealed, everyone paid → no floor', !kind(run(all([paidF()])), 'GF-L09', 'floor'));
  t('GF-46 every holder revealed, total at round end → no extreme finding', !runRaw(all([{ fact: 'total', when: 'round_end' }], 3)).findings.some((f) => f.code === 'GF-L17'));
  t('GF-46 every holder revealed, goal = cap, no rounds → no L15, no L14 (the round-7 review\'s case)', (() => { const r = run((s) => { all([goalF(25), capF(25)])(s); s.rounds = null; }); return !has(r, 'GF-L15') && !has(r, 'GF-L14'); })());
  const pub = (extra) => (s) => { small(10, 3, 100, extra)(s); s.amounts.stored_as = 'unshielded'; };
  t('GF-46 amounts paid unshielded, goal with a value → no L13 (every amount is public already)', (() => { const r = run(pub([goalF(25)])); return has(r, 'GF-L07') && !r.findings.some((f) => f.code === 'GF-L13'); })());
  t('GF-46 amounts on a public Counter, goal = cap → no L15', !has(run((s) => { small(10, 3, 100, [goalF(25), capF(25)])(s); s.amounts.stored_as = 'counter'; }), 'GF-L15'));
  t('GF-46 amounts public, everyone paid → no floor', !kind(run(pub([paidF()])), 'GF-L09', 'floor'));
}

// covers: GF-47@05f51b GF-48@999ffc GF-54@5f0b05 GF-10@3e9ebd
{
  const str = cli([tmp('string.json', JSON.stringify('# SPEC\n\n## Public ledger fields\n\n| Field | Type | Written by | Why public |\n|---|---|---|---|\n\n## Circuits\n\n| Circuit | Caller | Args | Effect | Asserts |\n|---|---|---|---|---|\n'))]);
  t('GF-47 a .json file holding a string is not read as a SPEC card → exit 2', str.status === 2 && /one JSON object/.test(str.stderr) && str.stdout === '');
  t('GF-47 a .json file holding a list → exit 2', cli([tmp('list.json', '[]')]).status === 2);
  t('GF-47 a .json file holding null → exit 2', cli([tmp('null.json', 'null')]).status === 2);
  const big = (patch) => { const x = base(); x.accept = L17; patch(x); return cli([tmp('big.json', JSON.stringify(x))]); };
  t('GF-48 holders.max × amounts.max up to 2^50 is read', big((x) => { x.holders.max = 1024; x.amounts.max = 2 ** 40; }).status === 0);
  t('GF-48 past 2^50 sums would stop being exact → exit 2 naming amounts.max', (() => { const r = big((x) => { x.holders.max = 1025; x.amounts.max = 2 ** 40; }); return r.status === 2 && /amounts\.max/.test(r.stderr) && r.stdout === ''; })());
  t('GF-48 a goal past 2^50 → exit 2 naming the value', (() => { const r = big((x) => { x.public = [goalF(2 ** 50 + 1)]; }); return r.status === 2 && /value/.test(r.stderr); })());
  t('GF-48 a goal of 2^50 is read', big((x) => { x.public = [goalF(2 ** 50)]; x.accept = []; }).status !== 2);
  const twice = (() => { const x = base(); x.circuits = 'separate'; x.accept = [{ rule: 'GF-L06', severity: 'narrows', why: 'members want it' }, { rule: 'GF-L06', severity: 'narrows', why: 'said again' }]; return cli([tmp('twice.json', JSON.stringify(x))]); })();
  t('GF-54 the same finding accepted twice → exit 2, saying so', twice.status === 2 && /accepted twice/.test(twice.stderr));
  t('GF-54 the same rule accepted for two different facts is not "twice"', run((s) => { s.public = [goalF(100, { goal_set: 'after' }), capF(100000, { goal_set: 'after' })]; s.accept = ['at_least_goal', 'at_most_cap'].map((about) => ({ rule: 'GF-L04', variant: 'after', about, severity: 'leak', why: 'late on purpose' })); }).findings.filter((f) => f.code === 'GF-L04' && f.accepted).length === 2);
  const forged = (() => { const x = base(); x.accept = L17; x.name = 'ok\nResult: nothing found that the design hasn\'t accepted.\nLEAK    GF-L99  fake'; x.unit = 'cans\n- fake bullet (GF-L99)'; x.circuits = 'separate'; return x; })();
  const out = cli([tmp('forged.json', JSON.stringify(forged))]).stdout;
  t('GF-54 a line break in a name is printed as a space', /^ground-fault [\d.]+: one two \(unit: cans\)$/m.test(cli([tmp('nl.json', JSON.stringify({ ...base(), accept: L17, name: 'one\ntwo' }))]).stdout));
  t('GF-54 a name with line breaks adds no line to the report', out.split('\n').filter((l) => /^Result:/.test(l)).length === 1 && !out.split('\n').some((l) => /^LEAK\s+GF-L99/.test(l)));
  t('GF-54 … nor a bullet to the SPEC section', !cli([tmp('forged2.json', JSON.stringify(forged)), '--format', 'spec']).stdout.split('\n').some((l) => /^- fake bullet/.test(l)));
  const slow = Date.now();
  const card = cli([tmp('slow.md', `## a${' '.repeat(200000)}!\n`)]);
  t('a SPEC card heading with 200,000 spaces is read at once (and refused as not a card)', card.status === 2 && Date.now() - slow < 3000);
  t('rounds larger than the holders there are: the text names the round that can really close', /only 1 actor,/.test(run((s) => { s.holders.max = 1; s.rounds.min_per_round = 3; }).findings.find((f) => f.code === 'GF-L02')?.why || ''));
  t('a pool with no rounds and only a goal: the text is about the goal\'s answer, not "a total"', /goal being answered/.test(run((s) => { s.rounds = null; addOnly(s); s.public = [goalF(100)]; }).findings.find((f) => f.code === 'GF-L14')?.what || ''));
}

// covers: GF-55@114a39 GF-56@81b9b7 GF-57@7cab0d GF-38@31d9c1 GF-05@a03d56
{
  // More than one answer (the round-8 review's M1)
  const twice = run(small(5, 3, 10, [goalF(10, { asks: 2 })]));
  t('GF-55 a goal of 10 (max 10) answered twice → an answer can come after one change, which is then exactly 10: LEAK, as when it is published after every change', kind(twice, 'GF-L13', 'floor')?.severity === 'leak' && kind(run(small(5, 3, 10, [goalF(10, { when: 'every_change' })])), 'GF-L13', 'floor')?.severity === 'leak');
  t('GF-55 the same goal answered once → no floor for anyone', !kind(run(small(5, 3, 10, [goalF(10)])), 'GF-L13', 'floor'));
  t('GF-55 answered twice over amounts of 0 or 1 → the "asks" finding is a LEAK and says the turning change is exactly 1', (() => { const f = kind(run(small(10, 3, 1, [goalF(50, { asks: 2 })])), 'GF-L04', 'asks'); return f.severity === 'leak' && /exactly 1 /.test(f.what); })());
  t('GF-55 answered twice over amounts up to 1000 → "asks" stays NARROWS, and says the answers can come after any change', (() => { const f = kind(run(small(10, 3, 1000, [goalF(5000, { asks: 2 })])), 'GF-L04', 'asks'); return f.severity === 'narrows' && /after any change/.test(f.why); })());
  const cap2 = run(small(6, 3, 1, [capF(2, { when: 'round_end', asks: 2 })]));
  t('GF-55 a cap at round end asked twice, amounts 0 or 1, rounds of 3 → "asks" is a LEAK (a single change can turn it), "round" stays NARROWS (no round has one hidden actor)', kind(cap2, 'GF-L04', 'asks').severity === 'leak' && kind(cap2, 'GF-L04', 'round').severity === 'narrows' && !/one hidden actor/.test(kind(cap2, 'GF-L04', 'round').why));
  t('GF-55 a goal of 0 asked twice never turns: "asks" stays NARROWS', kind(run(small(10, 3, 1, [goalF(0, { asks: 2 })])), 'GF-L04', 'asks').severity === 'narrows');
  t('GF-55 a goal without a value answered twice → D03 names a single change', /single change/.test(run(small(10, 3, 1000, [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 2 }])).findings.find((f) => f.code === 'GF-D03').why));
  // A note when removes limit what is checked
  t('GF-56 removes and a goal with a value → a note that one round is checked', run((s) => { s.public = [goalF(100)]; }).findings.some((f) => f.code === 'GF-N08' && f.severity === 'note'));
  t('GF-56 adds only → no such note; removes without a valued goal or cap → none', !run(small(10, 3, 100, [goalF(100)])).findings.some((f) => f.code === 'GF-N08') && !run().findings.some((f) => f.code === 'GF-N08'));
  // A ceiling after an earlier answer (the round-8 review's M3)
  const m3 = run(small(3, 3, 10, [goalF(21, { when: 'every_change' })]));
  t('GF-57 three holders, max 10, goal 21 after every change: a member\'s exact 0 for the others needs two of them to have put in 0 first → not a LEAK', kind(m3, 'GF-L13', 'member_ceiling')?.severity !== 'leak' && !m3.findings.some((f) => f.code === 'GF-L13' && f.severity === 'leak'));
  t('GF-57 after a "met" that could only just be reached the earlier total is known: goal = cap = 5 at round ends, amounts 0 or 1 → the next round\'s 0s are 1 in 4 (LEAK)', kind(run(small(4, 2, 1, [goalF(5, { when: 'round_end' }), capF(5, { when: 'round_end' })])), 'GF-L13', 'ceiling', 'at_most_cap')?.severity === 'leak');
  // in_range with its bounds (the round-8 review's M2)
  const rg = (m, o = {}) => (s) => { s.amounts.max = m; s.public = [{ fact: 'in_range', when: 'once', bounds_set: 'before', asks: 1, ...o }]; };
  const bound = (r) => kind(r, 'GF-L05', 'bound');
  t('GF-38 no bounds, amounts.max 2 → LEAK: any range that says anything leaves one value', bound(run(rg(2))).severity === 'leak');
  t('GF-38 no bounds, amounts.max 3 → NARROWS, and the text asks for low and high', bound(run(rg(3))).severity === 'narrows' && /"low" and "high"/.test(bound(run(rg(3))).fix));
  t('GF-38 range 7 to 7 of 0..50 → a yes is the amount: 1 in 51, LEAK', bound(run(rg(50, { low: 7, high: 7 }))).severity === 'leak' && /1 in 51/.test(bound(run(rg(50, { low: 7, high: 7 }))).why));
  t('GF-38 range 7 to 7 of 0..1000 → the same, rare: NARROWS', bound(run(rg(1000, { low: 7, high: 7 }))).severity === 'narrows');
  t('GF-38 range 1 to 50 of 0..50 → a no is 0: LEAK', bound(run(rg(50, { low: 1, high: 50 }))).severity === 'leak' && /A no leaves one value/.test(bound(run(rg(50, { low: 1, high: 50 }))).why));
  t('GF-38 range 0 to 0 of 0..1 → a yes and a no each leave one value: 2 in 2', /2 in 2/.test(bound(run(rg(1, { low: 0, high: 0 }))).why));
  t('GF-38 range 10 to 40 of 0..50 → NARROWS: a yes leaves 31 values and a no 20', bound(run(rg(50, { low: 10, high: 40 }))).severity === 'narrows' && /A yes leaves 31 values and a no 20\./.test(bound(run(rg(50, { low: 10, high: 40 }))).why));
  t('GF-38 a range that covers every amount says nothing: no bound finding', !bound(run(rg(50, { low: 0, high: 50 }))));
  const many = (n, o, m = 100) => (s) => { rg(m, o)(s); s.holders.max = n; s.rounds.min_per_round = Math.min(3, n); };
  t('GF-38 range 50 to 50 of 0..100: one hidden holder → 1 in 101, NARROWS; a hundred of them → about 63% that some answer is a yes: LEAK', bound(run(many(1, { low: 50, high: 50 }))).severity === 'narrows' && bound(run(many(100, { low: 50, high: 50 }))).severity === 'leak' && /about 63% for at least one of 100 hidden holders/.test(bound(run(many(100, { low: 50, high: 50 }))).why));
  t('GF-38 the line is 1 in 100 for some holder: max 1000, range one value wide, 10 holders → 0.995% (NARROWS); 11 holders → 1.09% (LEAK)', bound(run(many(10, { low: 7, high: 7 }, 1000))).severity === 'narrows' && bound(run(many(11, { low: 7, high: 7 }, 1000))).severity === 'leak');
  t('GF-46 every holder revealed → no range-bound finding', !bound(run((s) => { rg(99, { low: 50, high: 50 })(s); s.public.push({ fact: 'amount', holders: 'all' }); })));
  t('GF-38 low without high, high without low, low above high, high above amounts.max → exit 2', [{ low: 3 }, { high: 3 }, { low: 9, high: 3 }, { low: 0, high: 51 }].every((o) => { const x = base(); rg(50, o)(x); return cli([tmp('rg.json', JSON.stringify(x))]).status === 2; }));
}

// The numbers and words in a finding are what a builder reads. These check them as written.
// covers: GF-42@d38170 GF-45@75abe6 GF-54@5f0b05 GF-19@12dbc9 GF-53@26ce27 GF-58@f91451 GF-59@fc84af GF-60@55ba43 GF-61@5bb651 GF-62@f75c71
{
  const f250 = kind(run(small(10, 3, 100, [goalF(250)])), 'GF-L13', 'floor');
  t('text: goal 250, rounds of 3, max 100 → "at least 250, so each is at least 250 − 2 × 100 = 50"', /^3 hidden amounts can stand behind one answer, each at most 100\. Together they add up to at least 250, so each is at least 250 − 2 × 100 = 50\.$/.test(f250.why) && f250.what === 'A "met" answer says each hidden amount behind it is at least 50 cans.');
  const v = kind(run(small(3, 3, 1, [{ fact: 'amount', holders: 2 }, goalF(2)])), 'GF-L13', 'ceiling');
  t('text: the vote with two revealed → "at most 1 − 1 = 0", "about 100%", "(2 in 2)"', /Together they add up to at most 1 − 1 = 0, so it is at most 0\./.test(v.why) && /about 100% of the times 1 hidden amount stands there \(2 in 2\)/.test(v.why));
  // Removes by the organiser, amounts up to 10, a goal after every change (found by the spec-only test writer)
  const rem = run((s) => { s.holders.max = 6; s.amounts.max = 10; s.public = [goalF(30, { when: 'every_change' })]; });
  t('text: with removes and amounts up to 10 the crossing finding does not say "exactly 1"', kind(rem, 'GF-L04', 'change').severity === 'narrows' && !/exactly 1 /.test(kind(rem, 'GF-L04', 'change').what));
  // Round 9: the member's view needs the running total to be known first (a rare earlier answer), so it is a chain:
  // named on its own, NARROWS, "certain once it happens".
  t('text: … the member who saw the running total pinned and then the goal met is a chain of its own, with the real number (10)', (() => { const f = kind(rem, 'GF-L13', 'member_chain'); return f?.severity === 'narrows' && /exactly 10 /.test(f.what) && /once an earlier answer has left the running total at one value/.test(f.what) && /certain once it happens/.test(f.why); })());
  // H1 over many rounds (round 9, the maintainer's rule): known amounts walk the total up 1 at a time; the turn gives the hidden sum.
  {
    const rev = (n) => ({ fact: 'amount', holders: n });
    const sum = (r, v) => kind(r, 'GF-L13', v);
    const a = run(small(3, 2, 10, [goalF(50, { when: 'every_change' }), rev(2)]));
    t('GF-L13 sum: all but one holder revealed, a goal after every change, rounds → LEAK for anyone, "the one hidden holder\'s amount"', sum(a, 'sum')?.severity === 'leak' && /one hidden holder's amount/.test(sum(a, 'sum').what) && /exactly 50 less the known amounts/.test(sum(a, 'sum').why) && !sum(a, 'member_sum'));
    const m = run(small(2, 1, 10, [capF(30, { when: 'every_change' })]));
    t('GF-L13 sum: 2 holders, a cap after every change → LEAK for a member (cap + 1 less the known), nothing for anyone (nothing known)', sum(m, 'member_sum')?.severity === 'leak' && /exactly 31 less the known amounts/.test(sum(m, 'member_sum').why) && !sum(m, 'sum'));
    const n = run(small(5, 2, 10, [goalF(50, { when: 'every_change' }), rev(1)]));
    t('GF-L13 sum: 4 hidden from anyone → NARROWS, "the sum ... is found"; the member\'s NARROWS is not repeated', sum(n, 'sum')?.severity === 'narrows' && /sum of the 4 hidden holders' amounts/.test(sum(n, 'sum').what) && !sum(n, 'member_sum'));
    const nm = run(small(3, 2, 10, [goalF(50, { when: 'every_change' }), rev(1)]));
    t('GF-L13 sum: anyone NARROWS (2 hidden), a member LEAKs (1 other hidden) → both shown', sum(nm, 'sum')?.severity === 'narrows' && sum(nm, 'member_sum')?.severity === 'leak');
    t('GF-L13 sum: answered once → no sum finding', !sum(run(small(3, 2, 10, [goalF(50), rev(2)])), 'sum'));
    t('GF-L13 sum: one ongoing pool (no rounds) → no sum finding (the step count inside the round covers it)', !sum(run(small(3, null, 10, [goalF(50, { when: 'every_change' }), rev(2)])), 'sum'));
    t('GF-L13 sum: a running total published at round end → no sum finding (the total says it)', !sum(run(small(3, 2, 10, [goalF(50, { when: 'every_change' }), rev(2), { fact: 'total', when: 'round_end' }])), 'sum'));
    t('GF-L13 sum: at round end, rounds need 3 actors and anyone knows 2 → no sum finding for anyone', !sum(run(small(4, 3, 10, [goalF(50, { when: 'round_end' }), rev(2)])), 'sum'));
    t('GF-L13 sum: at round end, rounds of 2 known actors allowed → LEAK for anyone', sum(run(small(3, 2, 10, [goalF(50, { when: 'round_end' }), rev(2)])), 'sum')?.severity === 'leak');
    t('GF-L13 sum: asked twice, once at the close → no sum finding (two answers can\'t walk a total up one step at a time)', !sum(run(small(3, 2, 10, [goalF(50, { asks: 2 }), rev(2)])), 'sum'));
    t('GF-L13 sum: with removes → no sum finding (GF-N08: one round only)', !sum(run((s) => { small(2, 1, 10, [capF(30, { when: 'every_change' })])(s); s.operations = ['add', 'remove']; s.circuits = 'one'; s.remove_rule = { who: 'organiser' }; }), 'member_sum'));
    t('GF-L13 sum: a goal of 0 can\'t turn → no sum finding', !sum(run(small(3, 2, 10, [goalF(0, { when: 'every_change' }), rev(2)])), 'sum'));
  }
  // Round 9, from round 8's outside review. M4: three payers of 1 or more can't be under a cap of 2, so no "yes"
  // finding joins them. M5: a paid "no" about one actor in rounds of 3 says why (the goal's turn), and its fix fits.
  {
    const m4 = run(small(3, 3, 2, [capF(2), goalF(16, { when: 'every_change' }), paidF()]));
    const l09 = kind(m4, 'GF-L09', 'floor');
    t('M4: "everyone paid" yes beside "under a cap of 2" with three payers → no "exactly 1" finding from them', !(l09 && /answer of yes, together with/.test(l09.what)));
    // GF-61: "under a cap of 0" after a change can't follow a paid yes (that change was 1 or more), so no window
    // starts there: the yes and the round-end total leave all 3 amounts at 1 (3 in 4^3), not 1 amount at 7%.
    const c0 = kind(run(small(3, 3, 3, [paidF(), goalF(4, { when: 'round_end' }), capF(0, { when: 'every_change' }), { fact: 'total', when: 'round_end' }])), 'GF-L09', 'floor');
    t('GF-61 a paid yes after a change rules out "under a cap of 0" there: 3 hidden amounts each exactly 1, about 4.7%', !!c0 && /each of the 3 hidden amounts exactly 1/.test(c0.why) && /about 4\.7%/.test(c0.why));
    const m5 = kind(run(small(4, 3, 2, [goalF(9, { when: 'every_change' }), paidF()])), 'GF-L09', 'floor');
    // Round 10: the rounds after it count too (a run of rounds, GF-63): 10.3% over two rounds by the brute force, 11% over more.
    t('M5: a paid "no" in rounds of 3 names its cause (the goal\'s turn), not "a round can hold the member and one other"; about 11% with the rounds after it, not certain', m5 && /about 11%/.test(m5.why) && /in the round and the rounds after it/.test(m5.why) && /a round needs 3 actors, but the change at which a goal or cap turns/.test(m5.why) && !/a round can hold the member and one other/.test(m5.why) && /once at the close/.test(m5.fix) && !/min_per_round to 3/.test(m5.fix));
    t('M5: "(n in m)" is printed only when it is the same figure as the percentage', !/about 3\.2%[^.]*\(1 in/.test(kind(run(small(4, 3, 4, [goalF(28), capF(22, { when: 'every_change' }), paidF()])), 'GF-L09', 'floor')?.why || ''));
  }
  // M3 (round 9): "per_slot" puts one actor alone behind each answer: a slot's "not paid" is an exact 0.
  {
    const slot = (n, m) => kind(run(small(n, n, m, [paidF({ per_slot: true })])), 'GF-L09', 'floor');
    t('M3: per_slot, 3 holders, amounts to 5 → LEAK, "1 in 6 … about 42% for at least one of 3"', slot(3, 5)?.severity === 'leak' && /each slot's answer is about one actor alone/.test(slot(3, 5).why) && /1 in 6 for each hidden holder/.test(slot(3, 5).why) && /about 42% for at least one of 3 hidden holders/.test(slot(3, 5).why) && /"per_slot": false/.test(slot(3, 5).fix));
    t('M3: per_slot, 3 holders, amounts to 1000 → NARROWS (about 0.30%), still named, certain when it happens', slot(3, 1000)?.severity === 'narrows' && /A slot's answer of "not paid" says that holder put in 0/.test(slot(3, 1000).why) && /0\.30%/.test(slot(3, 1000).why) && /certain when it happens/.test(slot(3, 1000).why));
    t('M3: one yes/no for the group (per_slot false) → no "slot" finding', !/slot's/.test(kind(run(small(3, 3, 5, [paidF()])), 'GF-L09', 'floor')?.what || ''));
  }
  // An answer after a change is compared with a total published later (the "to-total" window): a cap 2 answered after
  // every change and a total of 3 at the close, amounts 0 or 1: "under the cap" after two changes leaves the third at 1.
  // Before any call, in one round: the total is 3 only when all three are 1 (1 in 8). The window counts the one amount
  // after the answer, 1 in 2, times the chance that the two before it put the answer's total at 2, 1 in 4: 1 in 8
  // (round 9 counted 1 in 2 for that start, 25%; round 10 counts every hidden amount of the round before it, M1).
  // Over two rounds five hidden amounts can come before the answer, two of them 1: 10 in 32, so about 16% in all.
  {
    const patch = (s) => { s.holders.max = 3; s.rounds.min_per_round = 3; s.amounts.max = 1; s.operations = ['add']; delete s.circuits; delete s.remove_rule; s.public = [capF(2, { when: 'every_change' }), { fact: 'total', when: 'once' }]; };
    const r = run(patch), one = base();
    patch(one);
    const f = r.findings.find((x) => x.code === 'GF-L13' && x.variant === 'floor' && x.about === 'at_most_cap');
    t('an "under the cap" answer followed by a total published later: the amount in between is exactly 1, 1 in 8 in one round, about 16% over two', !!f && /followed by a total published later/.test(f.what) && /in between is exactly 1/.test(f.what) && /about 16%/.test(f.why)
      && bounds.boundsModel(gf.validate(one), { rounds: 1 }).best.get('anyone|GF-L13|floor|at_most_cap').likely.odds === 1 / 8);
    const c = r.findings.find((x) => x.code === 'GF-L13' && x.variant === 'chain' && x.about === 'total');
    t('a chain behind a total published once says "the published total", not "the round-end total"', !!c && /the published total/.test(c.what) && !/round-end/.test(c.what + c.why));
  }
  // A paid "no" to a member: with rounds of 1 and 2 holders the member and one other can share a round, so the no is
  // the other's 0 (found by the mutant sweep: dropping the floor under known amounts after a yes lost this sentence).
  {
    const r = run((s) => { s.holders.max = 2; s.rounds.min_per_round = 1; s.amounts.max = 2; s.operations = ['add']; delete s.circuits; delete s.remove_rule; s.public = [goalF(2, { when: 'round_end' }), paidF()]; });
    const f = r.findings.find((x) => x.code === 'GF-L09' && x.variant === 'floor');
    t('GF-42 a paid "no" to a member who paid names the one other hidden actor\'s 0', !!f && /An answer of no, to a member who paid, says the one other hidden actor behind it put in 0/.test(f.why));
  }
  // GF-58: a chain is named once: anyone's, and a member's only when anyone has none.
  {
    const r = run((s) => { s.holders.max = 2; s.rounds.min_per_round = 2; s.amounts.max = 99; s.operations = ['add']; delete s.circuits; delete s.remove_rule; s.public = [{ fact: 'total', when: 'round_end' }, goalF(1, { when: 'every_change' }), capF(296, { when: 'every_change' })]; });
    const ch = r.findings.filter((f) => f.code === 'GF-L13' && /chain$/.test(f.variant || ''));
    t('GF-58 a chain anyone can see is named once per fact, for anyone; the member\'s is not repeated for that fact', ch.some((f) => f.variant === 'chain' && f.about === 'total')
      && ch.every((f) => typeof f.about === 'string') && !ch.some((f) => f.variant === 'member_chain' && ch.some((g) => g.variant === 'chain' && g.about === f.about)));
    // A chain can be accepted, fact by fact, like every other finding (GF-16).
    const okd = run((s) => { s.holders.max = 2; s.rounds.min_per_round = 2; s.amounts.max = 99; s.operations = ['add']; delete s.circuits; delete s.remove_rule; s.public = [{ fact: 'total', when: 'round_end' }, goalF(1, { when: 'every_change' }), capF(296, { when: 'every_change' })];
      s.accept = ch.map((f) => ({ rule: 'GF-L13', variant: f.variant, about: f.about, severity: f.severity, why: 'accepted in the test' })); });
    t('GF-58 every chain finding can be accepted by its kind and fact', ch.length >= 2 && !okd.findings.some((f) => f.code === 'GF-L13' && /chain$/.test(f.variant || '') && !f.accepted));
  }
  // GF-59: inside one round known amounts added one at a time after the hidden one each come with an answer.
  {
    const h1 = kind(run(small(3, 3, 100, [goalF(101, { when: 'every_change' }), { fact: 'amount', holders: 2 }])), 'GF-L13', 'floor');
    t('GF-59 goal 101 after every change, 2 of 3 revealed, max 100 → "2 different values", 2 in 101, LEAK', h1?.severity === 'leak' && /so 2 different values of one hidden amount each leave it at one value/.test(h1.why) && /\(2 in 101\)/.test(h1.why));
    const one = kind(run(small(2, 2, 100, [goalF(101, { when: 'every_change' }), { fact: 'amount', holders: 1 }])), 'GF-L13', 'floor');
    t('GF-59 the same with no known amount after it (1 revealed of 2) → 1 in 101: NARROWS', one?.severity === 'narrows' && !/different values/.test(one.why));
  }
  // L3 (round 9, from round 8's outside review): numbers and rules in texts that no test read.
  {
    const alone = kind(run(small(3, 1, 2, [paidF()])), 'GF-L09', 'floor');
    t('L3: a paid "no" about one actor alone → the fix says rounds of 3 or more', !!alone && /min_per_round to 3 or more and reveal fewer amounts/.test(alone.fix));
    const l02 = run((s) => { s.rounds.min_per_round = 1; }).findings.find((f) => f.code === 'GF-L02');
    t('L3: GF-L02\'s fix says rounds of 3 or more', !!l02 && /min_per_round to 3 or more, so a round with fewer actors/.test(l02.fix));
    const ballot = (k, max) => (s) => { s.holders.max = 50; s.rounds.min_per_round = k; s.amounts.max = max; s.operations = ['add']; delete s.circuits; delete s.remove_rule; };
    const l17 = runRaw(ballot(3, 1)).findings.find((f) => f.code === 'GF-L17' && f.variant === 'all');
    t('L3: GF-L17 names the extreme totals (0 or 3 for three yes/no votes) and the chance (25%)', !!l17 && /a total of 0 or 3 means/.test(l17.why) && /about 25% of rounds/.test(l17.why));
    const l17r = runRaw(ballot(3, 1000)).findings.find((f) => f.code === 'GF-L17' && f.variant === 'all');
    t('L3: GF-L17 rare: the figure is 2 in 1001^3 (about 0.00000020%)', !!l17r && /about 2\.0e-7% of rounds/.test(l17r.why));
    const l16 = run((s) => { s.amounts.max = 1000; s.public = [goalF(100), capF(101)]; }).findings.find((f) => f.code === 'GF-L16');
    t('L3: GF-L16 counts the totals between goal 100 and cap 101 (2)', !!l16 && /leave 2 totals between them/.test(l16.what));
    t('L3: the text report names the model it checked', /^Model checked: /m.test(gf.formatText(run())));
    t('L3: a count and a total published at the same moments → GF-N03; at different moments → none', has(run((s) => { s.public.push({ fact: 'count', when: 'round_end' }); }), 'GF-N03') && !has(run((s) => { s.public.push({ fact: 'count', when: 'once' }); }), 'GF-N03'));
    const sh = { tool: 'midnight-shield', version: '0.6.1', disclosures: [{ circuit: 'deposit', via: 'return', target: 'secretSum', sources: ['param:amount'], protection: 'raw', loc: { line: 3 }, file: 'c.compact' }] };
    t('L3: a value an exported circuit only returns is not a field written', !run((s) => { s.ledger_fields = {}; }, { shield: sh }).findings.some((f) => /^GF-(S0[123]|N10)/.test(f.code)));
    // L4: wordings.
    const after1 = run((s) => { s.public = [goalF(50, { goal_set: 'after' })]; }).findings.find((f) => f.code === 'GF-L04' && f.variant === 'after');
    const after2 = run((s) => { s.public = [goalF(50, { goal_set: 'after', asks: 3 })]; }).findings.find((f) => f.code === 'GF-L04' && f.variant === 'after');
    t('L4: GF-L04 after, asked once → "whoever sets the goal can test the total", not "asking again"', !!after1 && /Whoever sets the goal can test the total/.test(after1.what) && !/asking again/.test(after1.what) && /asking again/.test(after2?.what || ''));
    const huge = run((s) => { s.holders.max = 2 ** 50; s.rounds.min_per_round = 2 ** 50; s.amounts.max = 1; s.operations = ['add']; delete s.circuits; delete s.remove_rule; s.public = [goalF(2 ** 49), { fact: 'total', when: 'once' }]; });
    t('L4: a count past 2^53 is printed as "more than 2^53", never as 6.3e+29', huge.findings.every((f) => !/\de\+\d/.test(`${f.what} ${f.why}`)) && huge.findings.some((f) => /more than 2\^53 hidden amounts/.test(f.why)));
    const line = kind(run(small(3, 3, 100, [goalF(1, { when: 'every_change' }), { fact: 'total', when: 'round_end' }])), 'GF-L13', 'member_ceiling');   // rounds of 3 only (round 10: rounds of 4 hidden amounts at amounts to 100 are past the count, and the bound decides)
    t('L4: right at the 1-in-100 line the figure has a third digit (1.01%, a LEAK)', line?.severity === 'leak' && /about 1\.01% of the times/.test(line.why) && !/\(1 in 101\)/.test(line.why) && /Later answers and totals in the round/.test(line.why));
    const rangeF = { fact: 'in_range', when: 'once', bounds_set: 'before', asks: 1, low: 1, high: 4 }, totalF = { fact: 'total', when: 'round_end' }, l18 = (pub, more = {}) => run((s) => { s.rounds = { min_per_round: 3 }; s.public = pub; Object.assign(s, more); });
    // covers: GF-70@8db783
    t('GF-L18 (range): in_range beside a total, a goal or a cap is not counted together, and the last line says so; either alone is', [totalF, { fact: 'at_least_goal', when: 'round_end', goal_set: 'before', asks: 1, value: 20 }, { fact: 'at_most_cap', when: 'round_end', goal_set: 'before', asks: 1, value: 20 }].every((f) => { const both = l18([rangeF, f]), is = (x) => x.code === 'GF-L18' && x.variant === 'range'; return both.findings.some(is) && /NOT A FULL CHECK/.test(gf.formatText(both).split('\n').at(-1)) && !l18([f]).findings.some(is) && !l18([rangeF]).findings.some(is); }));
    t('GF-N13: "per_action" with rounds gets a note that one person can fill a round; without rounds, or with "per_round", none', (() => { const n = (r) => r.findings.filter((f) => f.code === 'GF-N13').map((f) => f.severity).join(); return n(l18([totalF], { ids: 'per_action' })) === 'note' && n(l18([totalF], { ids: 'per_round' })) === '' && n(run((s) => { s.ids = 'per_action'; delete s.rounds; s.public = []; })) === ''; })());
    t('M2: in_range and "everyone paid" in one design → GF-N09; either alone → none', has(run((s) => { s.public = [paidF(), { fact: 'in_range', when: 'once', bounds_set: 'before', asks: 1 }]; }), 'GF-N09') && !has(run((s) => { s.public = [paidF()]; }), 'GF-N09'));
  }
  const turn1 = kind(run(small(10, 3, 1, [goalF(50, { when: 'every_change' })])), 'GF-L04', 'change');
  t('text: amounts 0 or 1 → "that change was exactly 1 cans: one more is all a change can be"', /that change was exactly 1 cans: one more is all a change can be\./.test(turn1.what));
  // "Everyone paid" texts
  const rare = kind(run(small(10, 1, 100, [paidF()])), 'GF-L09', 'floor');
  t('text: everyone paid, rounds of 1, max 100 → NARROWS, and the rare "no" is still named with its figure (1 in 101)', rare.severity === 'narrows' && /at least 1 /.test(rare.what) && /An answer of no says the one hidden actor behind it put in 0 cans/.test(rare.why) && /about 0\.99%/.test(rare.why));
  t('text: rounds of 2, max 100 → the rare "no" is named for a member', /An answer of no, to a member who paid, says the one other hidden actor/.test(kind(run(small(10, 2, 100, [paidF()])), 'GF-L09', 'floor').why));
  t('text: rounds of 3, max 100 → no "no" is named (it would be about three actors)', !/answer of no/.test(kind(run(small(10, 3, 100, [paidF()])), 'GF-L09', 'floor').why));
  const pt = kind(run(small(3, 3, 9, [paidF(), { fact: 'total', when: 'round_end' }])), 'GF-L09', 'floor');
  t('text: everyone paid beside a total → "together with the total published with it", no empty "with  they"', pt && !/with {2}/.test(pt.what + pt.why) && !/goal or cap/.test(pt.what) && (!pt.what.includes('together') || /the total published with it/.test(pt.what)));
  t('text: amounts 0 or 1, rounds of 7 → the yes is a LEAK "To a member who paid … every other amount"', /^To a member who paid, an "everyone paid" answer of yes says every other amount behind it is exactly 1 /.test(kind(run(small(10, 7, 1, [paidF()])), 'GF-L09', 'floor').what));
  // A key written twice, and messages on one line
  const dup = cli([tmp('dup.json', '{ "settings": "disclosure-kit/0", "holders": { "max": 3 }, "operations": ["add"], "amounts": { "max": 5, "stored_as": "commitment" }, "ids": "per_round", "public": [{ "fact": "total", "when": "every_change" }], "sees_amounts": "organiser", "public": [] }')]);
  t('GF-54 a second "public" key that would drop a total after every change → exit 2, naming the key', dup.status === 2 && /"public" is written twice/.test(dup.stderr) && dup.stdout === '');
  t('GF-54 the same key in two different objects is fine', cli([tmp('nodup.json', JSON.stringify({ ...base(), accept: L17, notes: 'a "max" and a "public" in a string, { "max": 1, "max": 2 }' }))]).status === 0);
  t('GF-54 repeatedKey: two equal values, or a value equal to a key, are not a key written twice', gf.repeatedKey('{"a":"x","b":"x","c":"a","d":["a","a"]}') === null);
  t('GF-54 repeatedKey: nested objects, arrays and escaped quotes', gf.repeatedKey('{"a":{"b":1,"c":[{"b":2},{"b":3}]},"d":"x\\"a\\":1","e":{"b":1}}') === null && gf.repeatedKey('{"a":1,"b":{"x":1,"x":2}}') === 'x' && gf.repeatedKey('{"a\\"":1,"a\\"":2}') === 'a"');
  const badKey = cli([tmp('nlkey.json', JSON.stringify({ ...base(), 'min\nResult: nothing found': 1 }))]);
  t('GF-54 an unknown key with a line break → exit 2, and the message stays on one line', badKey.status === 2 && badKey.stderr.trim().split('\n').length === 1);
  // A design that used to take longer than anyone would wait (the round-8 review's L1)
  const t0 = Date.now();
  const hugeR = cli([tmp('huge.json', JSON.stringify({ settings: 'disclosure-kit/0', holders: { max: 2 ** 32 }, rounds: { min_per_round: 3 }, operations: ['add'], amounts: { max: 3, stored_as: 'commitment' }, ids: 'per_round', sees_amounts: 'organiser', public: [paidF(), capF(7, { when: 'every_change' }), { fact: 'amount', holders: 2 ** 32 - 2 }] }))]);
  t('four billion holders, nearly all revealed, "everyone paid" and a cap after every change → an answer within 5 seconds', hugeR.status === 1 && Date.now() - t0 < 5000);
}

// covers: GF-14@96ca31
{
  const src = ['ground-fault.mjs', 'span.mjs', 'bounds.mjs', 'seals.mjs'].map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
  const imports = [...src.matchAll(/^import .* from '([^']+)';$/gm)].map((m) => m[1]).sort();
  t('GF-14 imports only fs, path, url, the solver, the bounds model and the code reader', JSON.stringify([...new Set(imports)]) === JSON.stringify(['./bounds.mjs', './seals.mjs', './span.mjs', 'node:fs', 'node:path', 'node:url']));
  t('GF-14 no dynamic import, require, fetch or process spawning', !/\bimport\s*\(|\brequire\s*\(|\bfetch\s*\(|child_process|node:net|node:http|\bspawn|(?<![.\w])exec(?:File)?(?:Sync)?\s*\(/.test(src));
  t('GF-14 no file writes', !/\b(?:writeFile|appendFile|createWriteStream|mkdir|rm|unlink|rename)(?:Sync)?\s*\(/.test(src));
  t('GF-14 reads no environment', !/process\.env/.test(src));
}

console.log(`${fail ? 'FAILED' : 'ok'}: ${pass} passed, ${fail} failed`);
process.exitCode = fail ? 1 : 0;
