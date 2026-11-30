// Held-out tests: guarantees from the second outside review (early close, goal = cap,
// acceptance "about", whole-deposit removes by anyone, exit codes on a closed pipe / bad --shield entry).
// covers: GF-22@82a370
// covers: GF-23@6871ff
// covers: GF-24@6dbe32
// covers: GF-25@585fa7
// covers: GF-26@c859fc
import { spawnSync } from 'node:child_process';
import { check, base, run, file, ok, finish, brief, GF, L17 } from './_lib.mjs';

// ---- GF-22: with rounds, the contract may close after its smallest round; a total published once
const once = (min, shown) => base({ holders: { max: 12 }, rounds: { min_per_round: min },
  public: [{ fact: 'total', when: 'once' }, ...(shown ? [{ fact: 'amount', holders: shown }] : [])] });
{
  const r = check(once(1));
  ok(r.has('GF-L02') || r.has('GF-L03'), 'GF-22 rounds of 1, total once -> one hidden actor at the close -> GF-L02 or GF-L03', brief(r));
}
{
  const r = check(once(2));
  ok(r.has('GF-L11') && !r.has('GF-L02') && !r.has('GF-L03'), 'GF-22 rounds of 2, total once -> two hidden at the close -> GF-L11 only', brief(r));
}
{
  const r = check(once(3));
  ok(!r.has('GF-L02') && !r.has('GF-L03') && !r.has('GF-L11'), 'GF-22 rounds of 3, total once -> none of GF-L02/L03/L11', brief(r));
}
{
  const r = check(once(3, 2));
  ok(r.has('GF-L02') || r.has('GF-L03'), 'GF-22 rounds of 3, 2 revealed, total once -> one hidden at an early close -> GF-L02 or GF-L03', brief(r));
}
{
  const r = check(once(3, 1));
  ok(r.has('GF-L11'), 'GF-22 rounds of 3, 1 revealed, total once -> two hidden at an early close -> GF-L11', brief(r));
}
{
  const r = check(once(6, 3));
  ok(!r.has('GF-L02') && !r.has('GF-L03') && !r.has('GF-L11'), 'GF-22 rounds of 6, 3 revealed, total once -> three hidden -> none', brief(r));
}

// ---- GF-23: a goal and a cap with the same value publish the total exactly (GF-L15)
const gc = (min, goal, cap) => base({ holders: { max: 10 }, rounds: { min_per_round: min }, amounts: { max: 1000, stored_as: 'commitment' },
  public: [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, value: goal },
           { fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 1, value: cap }] });
{
  const r = check(gc(3, 1500, 1500));
  ok(r.has('GF-L15') && r.find('GF-L15')[0].severity === 'leak', 'GF-23 goal 1500 and cap 1500 -> GF-L15 leak', brief(r));
}
{
  const r = check(gc(3, 1500, 1501));
  ok(!r.has('GF-L15'), 'GF-23 goal 1500, cap 1501 -> no GF-L15', brief(r));
}
{
  // the exact total is then checked like any other: a round of 1 makes it one actor's amount
  const r = check(gc(1, 700, 700));
  ok(r.has('GF-L15') && (r.has('GF-L02') || r.has('GF-L03')), 'GF-23 goal = cap with rounds of 1 -> GF-L15 and the total checked: GF-L02/L03', brief(r));
}
{
  const r = check(gc(2, 700, 700));
  ok(r.has('GF-L15') && r.has('GF-L11'), 'GF-23 goal = cap with rounds of 2 -> GF-L15 and GF-L11', brief(r));
}
{
  const r = check(gc(3, 700, 700));
  ok(!r.has('GF-L02') && !r.has('GF-L03') && !r.has('GF-L11'), 'GF-23 goal = cap with rounds of 3 -> the total itself pins no single amount', brief(r));
}

// ---- GF-24: acceptance names what it is about
{
  // GF-L04 asks for both the goal and the cap; accepting the cap's leaves the goal's open
  // GF-31 (b434f4): a goal and a cap together need both values, so this design gives them, chosen so
  // GF-L13 (rounds of 4, max 500: goal >= 500, cap + 1 <= 3 x 500) and GF-L16 (gap >= 500) stay quiet.
  const d = base({ holders: { max: 10 }, rounds: { min_per_round: 4 }, public: [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 2, value: 500 },
    { fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 2, value: 1499 }] });
  const r0 = check(d);
  const abouts = r0.find('GF-L04').map(f => f.about);
  ok(abouts.includes('at_least_goal') && abouts.includes('at_most_cap'), '(setup) GF-24 GF-L04 asks fires for both facts, each with its "about"', r0.find('GF-L04'));
  const r = check({ ...d, accept: [...L17, { rule: 'GF-L04', variant: 'asks', about: 'at_most_cap', severity: 'narrows', why: 'Asking the cap twice is fine.' }] });
  ok(r.code === 1 && r.find('GF-L04').some(f => f.about === 'at_least_goal' && !f.accepted), 'GF-24 accepting GF-L04 about the cap leaves the goal one open', r.find('GF-L04'));
  ok(r.find('GF-L04').some(f => f.about === 'at_most_cap' && f.accepted), 'GF-24 GF-L04 about the cap is marked accepted', r.find('GF-L04'));
  const both = check({ ...d, accept: [...L17, 
    { rule: 'GF-L04', variant: 'asks', about: 'at_most_cap', severity: 'narrows', why: 'Asking the cap twice is fine.' },
    { rule: 'GF-L04', variant: 'asks', about: 'at_least_goal', severity: 'narrows', why: 'Asking the goal twice is fine.' }] });
  ok(both.code === 0, 'GF-24 accepting both by "about" -> exit 0', brief(both));
  const none = run(file({ ...d, accept: [...L17, { rule: 'GF-L04', variant: 'asks', severity: 'narrows', why: 'x' }] }), []);
  ok(none.code !== 0 && none.code !== null, 'GF-24 GF-L04 accepted without "about" -> not exit 0', { code: none.code, stderr: none.stderr });
}
{
  // GF-S01 for two fields; accepting one leaves the other
  const design = base({ ledger_fields: { riceTotal: 'total' } });
  const e = (target, line) => ({ file: 'r.compact', circuit: 'deposit', loc: { line, column: 1 }, via: 'ledger write', target, sources: ['param:sacks'], protection: 'raw', snippet: '', findings: [] });
  const sh = file({ tool: 'midnight-shield', disclosures: [e('lastSack', 3), e('lastFarmer', 9)] }, 'shield.json');
  const r = check({ ...design, accept: [...L17, { rule: 'GF-S01', about: 'lastSack', severity: 'leak', why: 'Demo field.' }] }, ['--shield', sh]);
  ok(r.code === 1 && r.find('GF-S01').some(f => !f.accepted && JSON.stringify(f).includes('lastFarmer')), 'GF-24 GF-S01 accepted about lastSack leaves lastFarmer open', r.find('GF-S01'));
}

// ---- GF-25: remove_rule.whole true -> GF-L12 whoever removes
for (const who of ['organiser', 'anyone']) {
  const d = base({ holders: { max: 10 }, operations: ['add', 'remove'], circuits: 'one', remove_rule: { who, whole: true } });
  const r = check(d);
  ok(r.has('GF-L12'), `GF-25 remove_rule { who: ${who}, whole: true } with a total public -> GF-L12`, brief(r));
  const d2 = base({ holders: { max: 10 }, operations: ['add', 'remove'], circuits: 'one', remove_rule: { who } });
  ok(!check(d2).has('GF-L12'), `GF-25 ${who} removes, whole left out (defaults to false) -> no GF-L12`);
}

// ---- GF-26: closed output pipe, malformed --shield entry -> 0 or 2, never 1
const clean = file(base(), 'clean.json');
const leaky = file(base({ ids: 'named', rounds: { min_per_round: 1 } }), 'leaky.json');
const sh = s => `'${s.replace(/'/g, `'\\''`)}'`;
for (const [label, p, args] of [['clean, text', clean, ''], ['leaky, text', leaky, ''], ['leaky, json', leaky, '--format json'], ['leaky, spec', leaky, '--format spec']]) {
  // `true` exits at once, so the checker writes into a pipe nobody reads
  const codes = [];
  for (let i = 0; i < 3; i++) {
    const r = spawnSync('/bin/bash', ['-c', `${sh(process.execPath)} ${sh(GF)} ${sh(p)} ${args} 2>/dev/null | (exec 0<&-; true); echo "\${PIPESTATUS[0]}"`], { encoding: 'utf8' });
    codes.push(Number(r.stdout.trim()));
  }
  ok(codes.every(c => c === 0 || c === 2), `GF-26 closed stdout pipe (${label}) -> exit 0 or 2, never 1`, codes);
}
const bad = [
  ['entry is a number', 42],
  ['entry is null', null],
  ['entry is a string', 'riceTotal'],
  ['target is a number', { circuit: 'deposit', via: 'ledger write', target: 7, sources: ['param:x'], protection: 'raw' }],
  ['sources is a string', { circuit: 'deposit', via: 'ledger write', target: 'lastSack', sources: 'param:x', protection: 'raw' }],
  ['no target, no sources', { circuit: 'deposit', via: 'ledger write', protection: 'raw' }],
  // first draft used protection "raw", then "hash": both are a clear write (GF-32), rightly GF-S01 and
  // exit 1. A committed write keeps the check about the malformed loc/file only.
  ['loc is a string', { circuit: 'deposit', via: 'ledger write', target: 'lastSack', sources: ['witness:sk'], protection: 'commit', loc: 'line 3', file: 5 }],
];
for (const [label, entry] of bad) {
  const r = run(clean, ['--shield', file({ tool: 'midnight-shield', disclosures: [entry] }, 'shield.json')]);
  ok(r.code === 0 || r.code === 2, `GF-26 malformed --shield entry (${label}) -> exit 0 or 2, never 1`, { code: r.code, stderr: r.stderr.slice(0, 300) });
}
{
  const r = run(clean, ['--shield', file({ tool: 'midnight-shield', disclosures: 'none' }, 'shield.json')]);
  ok(r.code === 2, 'GF-26 --shield disclosures not a list -> exit 2', { code: r.code, stderr: r.stderr.slice(0, 300) });
}

finish('second-review');
