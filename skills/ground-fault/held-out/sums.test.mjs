// Held-out tests: the exact (sum) part of the checker, and the impossible-design rule.
// covers: GF-01@46eb36
// covers: GF-02@283852
// covers: GF-03@47dad6
// covers: GF-08@d76a3d
// covers: GF-09@7c34ab
import { check, base, ok, finish, brief } from './_lib.mjs';

const noRounds = over => { const d = base(over); delete d.rounds; return d; };

// ---- GF-01: a total published after every change leaks each change (GF-L01)
{
  const r = check(noRounds({ public: [{ fact: 'total', when: 'every_change' }] }));
  ok(r.has('GF-L01'), 'GF-01 total every_change (one ongoing pool, adds) -> GF-L01', brief(r));
  ok(r.find('GF-L01')[0]?.severity === 'leak', 'GF-01 GF-L01 is a leak', r.find('GF-L01'));
  ok(r.code === 1, 'GF-01 open GF-L01 -> exit 1', brief(r));
}
{
  // even with rounds of 4 and one circuit for adds and removes, every_change still leaks each change
  const r = check(base({
    holders: { max: 9 }, rounds: { min_per_round: 4 }, operations: ['add', 'remove'], circuits: 'one',
    remove_rule: { who: 'holder_own' }, public: [{ fact: 'total', when: 'every_change' }],
  }));
  ok(r.has('GF-L01'), 'GF-01 total every_change with rounds of 4, add+remove one circuit -> GF-L01', brief(r));
}
{
  const r = check(noRounds({ holders: { max: 10 }, public: [{ fact: 'total', when: 'once' }] }));
  ok(!r.has('GF-L01'), 'GF-01 total published once -> no GF-L01', brief(r));
}
{
  const r = check(base({ public: [{ fact: 'total', when: 'round_end' }] }));
  ok(!r.has('GF-L01'), 'GF-01 total at round end (rounds of 3) -> no GF-L01', brief(r));
}

// ---- GF-02: rounds of 1, 2, 3+ actors with the total public
{
  const r = check(base({ rounds: { min_per_round: 1 } }));
  ok(r.has('GF-L02'), 'GF-02 rounds of 1, total round_end -> GF-L02', brief(r));
  ok(r.code === 1, 'GF-02 rounds of 1 -> exit 1', brief(r));
}
{
  const r = check(base({ rounds: { min_per_round: 2 } }));
  ok(r.has('GF-L11'), 'GF-02 rounds of 2, total round_end -> GF-L11', brief(r));
  ok(!r.has('GF-L02'), 'GF-02 rounds of 2 -> not GF-L02', brief(r));
}
{
  const r = check(base({ rounds: { min_per_round: 3 } }));
  ok(!r.has('GF-L02') && !r.has('GF-L11'), 'GF-02 rounds of 3 -> neither GF-L02 nor GF-L11', brief(r));
}
{
  const r = check(base({ holders: { max: 20 }, rounds: { min_per_round: 7 }, operations: ['add', 'remove'], circuits: 'one', remove_rule: { who: 'organiser' } }));
  ok(!r.has('GF-L02') && !r.has('GF-L11'), 'GF-02 rounds of 7, add+remove one circuit -> neither GF-L02 nor GF-L11', brief(r));
}
{
  // a design with one holder: the round always closes with one actor
  const r = check(noRounds({ holders: { max: 1 }, public: [{ fact: 'total', when: 'once' }] }));
  ok(r.has('GF-L02'), 'GF-02 one holder, total once -> GF-L02', brief(r));
}
{
  // no public total: a round of 1 has nothing to give away
  const r = check(base({ rounds: { min_per_round: 1 }, public: [] }));
  ok(!r.has('GF-L02') && !r.has('GF-L11'), 'GF-02 rounds of 1 but nothing public -> no GF-L02/L11', brief(r));
}

// ---- GF-03: total + all amounts but one revealed -> GF-L03; two or more hidden -> not
for (const [max, shown] of [[5, 4], [12, 11], [2, 1]]) {
  const r = check(noRounds({ holders: { max }, public: [{ fact: 'total', when: 'once' }, { fact: 'amount', holders: shown }] }));
  ok(r.has('GF-L03'), `GF-03 ${max} holders, ${shown} revealed, total once -> GF-L03`, brief(r));
}
for (const [max, shown] of [[5, 3], [12, 10], [12, 2]]) {
  const r = check(noRounds({ holders: { max }, public: [{ fact: 'total', when: 'once' }, { fact: 'amount', holders: shown }] }));
  ok(!r.has('GF-L03'), `GF-03 ${max} holders, ${shown} revealed (two or more hidden) -> no GF-L03`, brief(r));
}
{
  // all but one revealed, but no total public: nothing to subtract from
  const r = check(noRounds({ holders: { max: 5 }, public: [{ fact: 'amount', holders: 4 }] }));
  ok(!r.has('GF-L03'), 'GF-03 4 of 5 revealed, no total -> no GF-L03', brief(r));
}

// ---- GF-08: a public total, goal or cap when nobody may see amounts -> GF-D01
for (const fact of [
  { fact: 'total', when: 'round_end' },
  { fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1 },
  { fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 1 },
]) {
  const r = check(base({ sees_amounts: 'nobody', public: [fact] }));
  ok(r.has('GF-D01'), `GF-08 ${fact.fact} public, sees_amounts nobody -> GF-D01`, brief(r));
  ok(r.find('GF-D01')[0]?.severity === 'design', `GF-08 ${fact.fact}: GF-D01 has severity design`, r.find('GF-D01'));
}
for (const who of ['organiser', 'auditor']) {
  const r = check(base({ sees_amounts: who }));
  ok(!r.has('GF-D01'), `GF-08 total public, sees_amounts ${who} -> no GF-D01`, brief(r));
}
{
  const r = check(base({ sees_amounts: 'nobody', public: [] }));
  ok(!r.has('GF-D01'), 'GF-08 nothing public, sees_amounts nobody -> no GF-D01', brief(r));
}

// ---- GF-09: an amount pinned down that no other named rule explains is still reported
{
  // 3 holders, rounds of at least 3 (so every round has all three), 2 amounts revealed on purpose,
  // total public at each round end: round total minus the two revealed amounts is the third.
  const r = check(base({ holders: { max: 3 }, public: [{ fact: 'total', when: 'round_end' }, { fact: 'amount', holders: 2 }] }));
  ok(r.has('GF-L00') || r.has('GF-L03'), 'GF-09 3 holders, 2 revealed, round totals -> the third amount is reported (GF-L00 or GF-L03)', brief(r));
}
{
  // 12 holders, rounds may close with 3 actors, 2 amounts revealed on purpose, total at round end.
  // A round can close with the two revealed holders plus one other: that round's total minus the
  // two public amounts is the third actor's amount. No other rule names this; GF-L00 must catch it.
  const r = check(base({ holders: { max: 12 }, public: [{ fact: 'total', when: 'round_end' }, { fact: 'amount', holders: 2 }] }));
  ok(r.has('GF-L00') || r.has('GF-L03'), 'GF-09 12 holders, rounds of 3, 2 revealed, round totals -> a pinned amount is reported', brief(r));
  ok(r.code === 1, 'GF-09 that design exits 1', brief(r));
}

finish('sums');
