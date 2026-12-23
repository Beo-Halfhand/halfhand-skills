// Held-out tests: guarantees from the fifth outside review (severity in acceptances, goal/cap values at
// 1-2 hidden seats, floors at amounts.max, per-holder range answers).
// covers: GF-35@021114
// covers: GF-36@9984cc
// covers: GF-37@4464f7
// covers: GF-49@ca0885
// (ninth review, re-read against the round-9 text: GF-49 now judges before any call; every check here has its answer once at the close with no earlier answer or total needed, so the chances are unchanged.)
// covers: GF-50@5c64a0
// (0.2.0, second pass: GF-37 is a LEAK only when the exact amount is likely (GF-49); GF-50 checks a goal or cap
//  over every number of rounds, which adds two documented GF-L13 findings to the GF-35 design. See the comments there.)
// covers: GF-38@31d9c1
// (third pass: GF-36 now reports a goal or cap without a value as a DESIGN finding whatever the rounds are;
//  GF-38 added the range's `low` and `high`, and without them is a LEAK up to amounts.max 2. See below.)
import { check, base, run, file, ok, finish, brief, L17 } from './_lib.mjs';

const sev = (r, code, variant) => r.find(code).find(f => variant === undefined || f.variant === variant)?.severity;
const g = (fact, value) => ({ fact, when: 'once', goal_set: 'before', asks: 1, ...(value === undefined ? {} : { value }) });
const noAccept = over => { const d = base(over); if (!('accept' in over)) delete d.accept; return d; };  // drop the baseline's GF-L17 accepts unless the test gives its own
const l17at = severity => [
  { rule: 'GF-L17', variant: 'all', severity, why: 'Extremes of the total are rare enough for this co-op.' },
  { rule: 'GF-L17', variant: 'member', severity, why: 'Extremes of the total are rare enough for this co-op.' },
];

// ---- GF-35: every acceptance names its severity; rising above it re-opens
{
  const r = run(file({ ...noAccept({}), accept: [{ rule: 'GF-L17', variant: 'all', why: 'Extremes are rare enough here.' }] }), []);
  ok(r.code === 2 && /severity/.test(r.stderr), 'GF-35 accept without "severity" -> exit 2 naming severity', { code: r.code, stderr: r.stderr });
}
{
  const r = run(file({ ...noAccept({}), accept: [{ rule: 'GF-L17', variant: 'all', severity: 'huge', why: 'Extremes are rare enough here.' }] }), []);
  ok(r.code === 2 && /huge|severity/.test(r.stderr), 'GF-35 accept with an unknown severity -> exit 2 naming it', { code: r.code, stderr: r.stderr });
}
{
  // max 500, rounds of 3: GF-L17 all and member are NARROWS; accepted at narrows -> exit 0
  const d = noAccept({ holders: { max: 10 }, accept: l17at('narrows') });
  const r = check(d);
  ok(r.code === 0, 'GF-35 GF-L17 NARROWS accepted at narrows -> exit 0', brief(r));
  // the same acceptance after max drops to 4: both kinds become LEAK and re-open
  const worse = { ...d, amounts: { max: 4, stored_as: 'commitment' } };
  const j = check(worse);
  ok(j.code === 1 && j.find('GF-L17').every(f => f.severity === 'leak' && !f.accepted), 'GF-35 the finding rises to LEAK -> re-opened, not accepted, exit 1', j.find('GF-L17'));
  const t = run(file(worse), []);
  ok(t.code === 1 && /Re-opened:/.test(t.stdout), 'GF-35 the text report has a "Re-opened:" line', t.stdout.slice(0, 1500));
  const lk = check({ ...worse, accept: l17at('leak') });
  // Twelfth review: only a total at each round end is public, so nothing but its lowest and highest leaves one value
  // (GF-L17, accepted here), and GF-64 says nothing about the round of 10 that is too big to count: "with no goal or cap
  // answered inside the rounds, every other hidden amount must be at an edge" (rules.md, GF-L18): 2 in 5^9 for a member.
  ok(lk.code === 0, 'GF-35 the same LEAK accepted at leak -> exit 0', brief(lk));
}
{
  // a leak acceptance covers NARROWS (max 500) and LIMIT (GF-L08)
  const r = check(noAccept({ holders: { max: 10 }, accept: l17at('leak') }));
  ok(r.code === 0 && r.find('GF-L17').every(f => f.accepted), 'GF-35 NARROWS accepted at leak -> covered, exit 0', brief(r));
  const c = check(noAccept({ amounts: { max: 70000, stored_as: 'counter' }, public: [], accept: [
    { rule: 'GF-L07', severity: 'leak', why: 'Buy-ins are meant to be public in this game.' },
    { rule: 'GF-L08', severity: 'leak', why: 'The client splits big buy-ins into several steps.' }] }));
  ok(c.code === 0, 'GF-35 a LIMIT (GF-L08) accepted at leak -> covered, exit 0', brief(c));
}
{
  // a leak acceptance never covers a DESIGN finding
  const d = noAccept({ sees_amounts: 'nobody', public: [g('at_most_cap', 5000)] });
  const r = check({ ...d, accept: [{ rule: 'GF-D01', severity: 'leak', why: 'We will use a masking protocol for the cap.' }] });
  ok(r.code !== 0 && !r.find('GF-D01').some(f => f.accepted), 'GF-35 GF-D01 accepted at leak -> not covered, the run fails', { code: r.code, f: r.find('GF-D01'), stderr: r.stderr });
  // Before GF-50 this design (6 holders, rounds of 3, amounts 0..500, cap 5000 answered once) had no finding
  // but GF-D01, so accepting GF-D01 at design gave exit 0. GF-50 (5c64a0): "A goal or cap is checked over
  // every number of rounds ... a goal that takes more than one round of holders to reach still gets its
  // floor, and a member's own amounts over all rounds count toward what that member knows." By hand:
  //  floor: "over the cap" is a total of 5001 or more. 11 amounts (two rounds, 6 + 5) are the fewest that can
  //   reach it: each is at least 5001 - 10 x 500 = 1. NARROWS (not one value).
  //  member_ceiling: a member whose own amounts over 10 rounds add up to 5000 and who sees "under the cap"
  //   knows every other amount was 0: one value, 20 or more hidden amounts, 1 in 501^20: rare, NARROWS (GF-49).
  //  no ceiling for anyone (5000 >= 500), no member_floor shown (anyone already has the floor, no LEAK).
  // So GF-D01 accepted at design leaves exactly those two open; accepting them too gives exit 0.
  const ok2 = check({ ...d, accept: [{ rule: 'GF-D01', severity: 'design', why: 'We will use a masking protocol for the cap.' }] });
  const open2 = ok2.findings.filter(f => f.severity !== 'note' && !f.accepted).map(f => `${f.code}:${f.variant}:${f.severity}`).sort().join(' ');
  ok(ok2.find('GF-D01').every(f => f.accepted) && ok2.find('GF-D01').length === 1 && open2 === 'GF-L13:floor:narrows GF-L13:member_ceiling:narrows',
    'GF-35 GF-D01 accepted at design -> accepted; only the two GF-L13 of GF-50 stay open (floor 1 over 11 amounts, member_ceiling)', { code: ok2.code, open2, f: ok2.find('GF-D01') });
  const l13 = variant => ({ rule: 'GF-L13', variant, about: 'at_most_cap', severity: 'narrows', why: 'A bound this loose is fine for this co-op.' });
  const ok3 = check({ ...d, accept: [{ rule: 'GF-D01', severity: 'design', why: 'We will use a masking protocol for the cap.' }, l13('floor'), l13('member_ceiling')] });
  ok(ok3.code === 0, 'GF-35 GF-D01 accepted at design, and the two GF-L13 at narrows -> exit 0', brief(ok3));
  // a design acceptance is still needed: the same list with GF-D01 at leak fails
  const ok4 = check({ ...d, accept: [{ rule: 'GF-D01', severity: 'leak', why: 'We will use a masking protocol for the cap.' }, l13('floor'), l13('member_ceiling')] });
  ok(ok4.code === 1 && !ok4.find('GF-D01').some(f => f.accepted), 'GF-35 the same list with GF-D01 at leak -> GF-D01 stays open, exit 1', brief(ok4));
}

// ---- GF-36 (9984cc): "A goal or cap without a value is reported as a DESIGN finding until the value is given
// (GF-D03), whatever the rounds are: without it nothing can be said about one amount."
// (cb6660 and before: only with 1 or 2 hidden seats behind an answer; with 3 or more it was a note, GF-N05.
// The note is gone: rounds of 3 and of 6 are GF-D03 too.)
for (const fact of ['at_least_goal', 'at_most_cap']) {
  for (const min of [1, 2, 3, 6]) {
    const r = check(base({ holders: { max: 10 }, rounds: { min_per_round: min }, public: [g(fact)] }));
    ok(r.has('GF-D03') && sev(r, 'GF-D03') === 'design' && r.find('GF-D03')[0].about === fact && r.code === 1 && !r.has('GF-N05'), `GF-36 ${fact} without value, rounds of ${min} -> GF-D03 (design, about ${fact}), exit 1, no GF-N05`, brief(r));
  }
  {
    // "until the value is given": the same design with a value has no GF-D03.
    const r = check(base({ holders: { max: 10 }, rounds: { min_per_round: 3 }, public: [g(fact, 5000)] }));
    ok(!r.has('GF-D03'), `GF-36 ${fact} with its value, rounds of 3 -> no GF-D03`, brief(r));
  }
  {
    const r = check(base({ holders: { max: 10 }, rounds: { min_per_round: 3 }, public: [g(fact), { fact: 'amount', holders: 2 }] }));
    ok(r.has('GF-D03'), `GF-36 ${fact} without value, rounds of 3 with 2 revealed (1 hidden seat) -> GF-D03`, brief(r));
  }
}
{
  const r = check(base({ holders: { max: 10 }, rounds: { min_per_round: 2 }, amounts: { max: 1000, stored_as: 'commitment' }, public: [g('at_most_cap', 1000)] }));
  ok(!r.has('GF-D03'), 'GF-36 cap with its value, rounds of 2 -> no GF-D03', brief(r));
}
{
  const d = base({ holders: { max: 10 }, rounds: { min_per_round: 2 }, public: [g('at_most_cap')] });
  const yes = check({ ...d, accept: [...L17, { rule: 'GF-D03', about: 'at_most_cap', severity: 'design', why: 'The cap is set by law and published separately.' }] });
  ok(!yes.find('GF-D03').some(f => !f.accepted), 'GF-36 GF-D03 accepted with about and severity design -> accepted', yes.find('GF-D03'));
  const no = run(file({ ...d, accept: [...L17, { rule: 'GF-D03', severity: 'design', why: 'The cap is set by law and published separately.' }] }), []);
  ok(no.code !== 0, 'GF-36 GF-D03 accepted without "about" -> not exit 0', { code: no.code, stderr: no.stderr });
}

// ---- GF-37 (14fe20): "A goal's or cap's floor equal to amounts.max (each amount behind the answer is
// exactly the most) is reported as exact (GF-L13): a LEAK when that is likely (GF-49), NARROWS when it is
// rare." Before, it was a LEAK whenever it could happen. GF-49 (1eacff): likely is 1 time in 100 or more,
// 1 in (amounts.max + 1)^k with k hidden amounts behind the answer. Rounds of 3: k = 3.
//  max 1000: 1 in 1001^3: rare -> NARROWS, and the finding still says "exactly 1000".
//  max 3:    1 in 4^3 = 64: likely -> LEAK.      max 4: 1 in 5^3 = 125: rare -> NARROWS.
const fl = (fact, value, max = 1000) => base({ holders: { max: 10 }, rounds: { min_per_round: 3 }, amounts: { max, stored_as: 'commitment' }, public: [g(fact, value)] });
const what = (r, variant) => r.find('GF-L13').find(f => f.variant === variant)?.what ?? '';
for (const [fact, atMax, below] of [['at_least_goal', 3000, 2999], ['at_most_cap', 2999, 2998]]) {
  const a = check(fl(fact, atMax)), b = check(fl(fact, below));
  ok(sev(a, 'GF-L13', 'floor') === 'narrows' && /exactly 1000\b/.test(what(a, 'floor')), `GF-37 ${fact} ${atMax}, rounds of 3, max 1000 -> floor of exactly 1000, reported as exact; 1 in 1001^3 is rare -> NARROWS`, a.find('GF-L13'));
  ok(sev(b, 'GF-L13', 'floor') === 'narrows' && !/exactly/.test(what(b, 'floor')) && /\b999\b/.test(what(b, 'floor')), `GF-37 ${fact} ${below} -> floor of 999, not exact -> NARROWS`, b.find('GF-L13'));
}
for (const [fact, at3, at4] of [['at_least_goal', 9, 12], ['at_most_cap', 8, 11]]) {
  // the same shape on both sides of 1 in 100: 3 x max is the goal ("over the cap" counts from cap + 1)
  const likely = check(fl(fact, at3, 3)), rare = check(fl(fact, at4, 4)), under = check(fl(fact, at3 - 1, 3));
  ok(sev(likely, 'GF-L13', 'floor') === 'leak' && /exactly 3\b/.test(what(likely, 'floor')), `GF-37 ${fact} ${at3}, rounds of 3, max 3 -> floor of exactly 3, 1 in 64 -> LEAK`, likely.find('GF-L13'));
  ok(sev(rare, 'GF-L13', 'floor') === 'narrows' && /exactly 4\b/.test(what(rare, 'floor')), `GF-37 ${fact} ${at4}, rounds of 3, max 4 -> floor of exactly 4, 1 in 125 -> NARROWS`, rare.find('GF-L13'));
  ok(sev(under, 'GF-L13', 'floor') === 'narrows', `GF-37 ${fact} ${at3 - 1}, max 3 -> floor of 2, not exact -> NARROWS even with small amounts`, under.find('GF-L13'));
}

// ---- GF-38: every per-holder in-range answer bounds that holder's amount (GF-L05 kind bound)
const rng = (max, extra = {}) => base({ amounts: { max, stored_as: 'commitment' }, public: [{ fact: 'in_range', when: 'once', bounds_set: 'before', asks: 1 }], ...extra });
{
  const r = check(rng(500));
  ok(sev(r, 'GF-L05', 'bound') === 'narrows' && r.code === 1, 'GF-38 in_range (once, before, asked once) -> GF-L05 bound NARROWS, exit 1', r.find('GF-L05'));
}
{
  const r = check(rng(1));
  ok(sev(r, 'GF-L05', 'bound') === 'leak', 'GF-38 in_range with amounts only 0 or 1 -> GF-L05 bound LEAK', r.find('GF-L05'));
  // GF-38 (31d9c1; the fourth pass changed only the part with `low` and `high`): without `low` and `high` it is "NARROWS, or LEAK when amounts.max is 2 or less, where
  // every range that says anything leaves one value" (0..2: [0,0], [1,1], [2,2] leave one value on a yes,
  // [0,1] and [1,2] on a no). With 0..3 the range [1,2] leaves two values either way: NARROWS.
  ok(sev(check(rng(2)), 'GF-L05', 'bound') === 'leak', 'GF-38 in_range without bounds, amounts.max 2 -> GF-L05 bound LEAK', check(rng(2)).find('GF-L05'));
  ok(sev(check(rng(3)), 'GF-L05', 'bound') === 'narrows', 'GF-38 in_range without bounds, amounts.max 3 -> GF-L05 bound NARROWS', check(rng(3)).find('GF-L05'));
}
{
  const r = check(rng(500, { accept: [...L17, { rule: 'GF-L05', variant: 'bound', severity: 'narrows', why: 'Each holder may learn only that they are in range.' }] }));
  ok(r.code === 0, 'GF-38 GF-L05 bound accepted at narrows -> exit 0', brief(r));
  const up = check(rng(1, { accept: [...L17, { rule: 'GF-L05', variant: 'bound', severity: 'narrows', why: 'Each holder may learn only that they are in range.' }] }));
  ok(up.code === 1, 'GF-38 + GF-35 the same acceptance at amounts.max 1 (now LEAK) -> re-opened, exit 1', brief(up));
}
{
  const r = check(base());
  ok(!r.has('GF-L05'), 'GF-38 no in_range fact -> no GF-L05', brief(r));
}

finish('fifth-review');
