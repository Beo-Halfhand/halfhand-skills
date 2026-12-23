// Held-out tests: guarantees added to the README later (finding kinds, revealed actors in the
// smallest round, whole-deposit removes, goal/cap values, in-range timing).
// covers: GF-15@379460
// covers: GF-16@25714f
// (ninth review, re-read against the round-9 text: GF-16 now lists GF-L17 too; the checks here are about GF-L04, L06 and L10 and are unchanged. Twelfth review: 25714f adds GF-L18 to the list; the same goes.)
// covers: GF-17@1569ce
// covers: GF-18@f7f22b
// covers: GF-19@12dbc9
// covers: GF-36@9984cc
// (third pass: GF-19 no longer has "without the value, a note asks for it"; that case is GF-36's DESIGN finding)
// covers: GF-43@20c582
// (GF-19's text changed in 0.2.0: "a goal equal to amounts.max counts"; GF-43 added what a member learns)
// covers: GF-49@ca0885
// (ninth review, re-read against the round-9 text: GF-49 now judges before any call; the goals and caps here are answered once, with no earlier answer needed: unchanged.)
// covers: GF-50@5c64a0
// (second pass of 0.2.0: an exact amount is a LEAK only when it is likely (GF-49), and a member's own amounts
//  over every round count as known (GF-50, GF-43); the GF-19/GF-43 block below was re-worked by hand for that)
// covers: GF-20@67fcdb
// covers: GF-21@1c39e3
import { check, base, run, file, ok, finish, brief, L17 } from './_lib.mjs';

const kinds = (r, code) => r.find(code).map(f => f.variant);
const noRounds = over => { const d = base(over); delete d.rounds; return d; };

// ---- GF-15: unshielded payments show the payer's wallet (GF-L10 kind payer)
{
  const r = check(base({ amounts: { max: 400, stored_as: 'unshielded' } }));
  ok(kinds(r, 'GF-L10').includes('payer'), 'GF-15 stored_as unshielded, per_round ids -> GF-L10 kind payer', r.findings);
  ok(r.find('GF-L10').some(f => f.variant === 'payer' && f.severity === 'leak'), 'GF-15 GF-L10 payer is a leak', r.find('GF-L10'));
}
{
  // amounts public on purpose, and the public-amount leak accepted: the payer finding stays
  const r = check(base({ amounts: { max: 400, stored_as: 'unshielded' }, public: [{ fact: 'total', when: 'round_end' }, { fact: 'amount', holders: 'all' }],
    accept: [...L17, { rule: 'GF-L07', severity: 'leak', why: 'Every buy-in is meant to be public.' }] }));
  ok(kinds(r, 'GF-L10').includes('payer') && r.code === 1, 'GF-15 amounts public on purpose (GF-L07 accepted) -> GF-L10 payer still open, exit 1', brief(r));
}
for (const stored_as of ['shielded_coin', 'commitment', 'counter']) {
  const r = check(base({ amounts: { max: 400, stored_as } }));
  ok(!kinds(r, 'GF-L10').includes('payer'), `GF-15 stored_as ${stored_as} -> no GF-L10 payer`, r.findings);
}

// ---- GF-16: acceptance is per kind; a note can't be accepted
{
  // goal set after (L04 after, a leak) and published every round (L04 round, narrows)
  const d = base({ public: [{ fact: 'at_least_goal', when: 'round_end', goal_set: 'after', asks: 1, value: 900 }], amounts: { max: 500, stored_as: 'commitment' } });
  const r0 = check(d);
  ok(kinds(r0, 'GF-L04').includes('after') && kinds(r0, 'GF-L04').includes('round'), '(setup) GF-16 design opens GF-L04 kinds after and round', r0.findings);
  const r = check({ ...d, accept: [...L17, { rule: 'GF-L04', variant: 'round', about: 'at_least_goal', severity: 'narrows', why: 'Which round crossed is fine.' }], /* GF-24: names the fact */ });
  ok(r.code === 1 && r.find('GF-L04').some(f => f.variant === 'after' && !f.accepted), 'GF-16 accepting GF-L04 round leaves GF-L04 after (the leak) open, exit 1', r.findings);
  ok(r.find('GF-L04').some(f => f.variant === 'round' && f.accepted), 'GF-16 GF-L04 round is marked accepted', r.find('GF-L04'));
}
{
  const d = base({ ids: 'named' });
  const r = check({ ...d, accept: [...L17, { rule: 'GF-L10', variant: 'linked', severity: 'narrows', why: 'Linking is fine.' }] });
  ok(r.code !== 0 && !r.find('GF-L10').some(f => f.variant === 'named' && f.accepted), 'GF-16 accepting GF-L10 linked does not accept GF-L10 named', brief(r));
}
{
  const r = run(file({ ...base({ ids: 'per_contract' }), accept: [...L17, { rule: 'GF-L10', severity: 'narrows', why: 'Linking is fine.' }] }), []);
  ok(r.code === 2 && /variant/.test(r.stderr), 'GF-16 GF-L10 accepted without "variant" -> exit 2 naming variant', { code: r.code, stderr: r.stderr });
}
{
  const r = run(file({ ...base({ ids: 'per_contract' }), accept: [...L17, { rule: 'GF-L10', variant: 'sideways', severity: 'narrows', why: 'x' }] }), []);
  ok(r.code === 2 && /sideways|variant/.test(r.stderr), 'GF-16 GF-L10 with an unknown kind -> exit 2 naming it', { code: r.code, stderr: r.stderr });
}
{
  const r = check({ ...base({ ids: 'per_contract' }), accept: [...L17, { rule: 'GF-L10', variant: 'linked', severity: 'narrows', why: 'Linking one pseudonym is fine here.' }] });
  ok(r.code === 0, 'GF-16 GF-L10 linked accepted by kind -> exit 0', brief(r));
}
{
  const r = check({ ...base({ operations: ['add', 'remove'], circuits: 'separate', remove_rule: { who: 'organiser' } }),
    accept: [...L17, { rule: 'GF-L06', severity: 'narrows', why: 'Direction may be public.' }] });
  ok(r.code === 0, 'GF-16 a one-kind rule (GF-L06) is still accepted without "variant"', brief(r));
}
{
  // a note can't be accepted; settings.md now says such an entry is refused (exit 2)
  const r = check({ ...base(), accept: [...L17, { rule: 'GF-N01', severity: 'narrows', why: 'We know about timing.' }] });
  ok(r.code === 2, 'GF-16 accepting a note (GF-N01) is refused, exit 2', { code: r.code, stderr: r.stderr });
}

// ---- GF-17: revealed amounts sit in the smallest round
const rev = (holders, min, shown) => base({ holders: { max: holders }, rounds: { min_per_round: min },
  public: [{ fact: 'total', when: 'round_end' }, { fact: 'amount', holders: shown }] });
for (const [h, m, s] of [[12, 3, 2], [20, 4, 3], [9, 5, 7]]) {
  const r = check(rev(h, m, s));
  ok(r.has('GF-L03'), `GF-17 ${h} holders, rounds of ${m}, ${s} revealed -> one hidden among revealed in the smallest round -> GF-L03`, brief(r));
}
for (const [h, m, s] of [[12, 3, 1], [20, 4, 2]]) {
  const r = check(rev(h, m, s));
  ok(r.has('GF-L11') && !r.has('GF-L03'), `GF-17 ${h} holders, rounds of ${m}, ${s} revealed -> two hidden in the smallest round -> GF-L11, not GF-L03`, brief(r));
}
{
  const r = check(rev(20, 5, 2));
  ok(!r.has('GF-L03') && !r.has('GF-L11'), 'GF-17 rounds of 5 with 2 revealed -> three hidden -> neither GF-L03 nor GF-L11', brief(r));
}

// ---- GF-18: holders taking back their own adds (GF-L12)
const rm = (who, extra = {}, pub = [{ fact: 'total', when: 'round_end' }]) => base({ holders: { max: 10 }, operations: ['add', 'remove'], circuits: 'one',
  remove_rule: { who, ...extra }, public: pub });
{
  const r = check(rm('holder_own'));
  ok(r.has('GF-L12') && r.find('GF-L12')[0].severity === 'leak', 'GF-18 holder_own removes, total round_end -> GF-L12 leak', brief(r));
}
for (const fact of [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1 }, { fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 1 }]) {
  const r = check(rm('holder_own', {}, [fact]));
  ok(r.has('GF-L12'), `GF-18 holder_own removes, ${fact.fact} public -> GF-L12`, brief(r));
}
{
  const r = check(rm('holder_own', { whole: false }));
  ok(!r.has('GF-L12'), 'GF-18 holder_own with remove_rule.whole false -> no GF-L12', brief(r));
}
{
  const r = check(rm('holder_own', { whole: true }));
  ok(r.has('GF-L12'), 'GF-18 holder_own with remove_rule.whole true -> GF-L12', brief(r));
}
{
  const r = check(rm('organiser'));
  ok(!r.has('GF-L12'), 'GF-18 organiser removes -> no GF-L12', brief(r));
}
{
  const r = check(rm('holder_own', {}, []));
  ok(!r.has('GF-L12'), 'GF-18 holder_own removes, nothing public -> no GF-L12', brief(r));
}
{
  const r = run(file(rm('holder_own', { whole: 'sometimes' })), []);
  ok(r.code === 2 && /whole|sometimes/.test(r.stderr), 'GF-18 remove_rule.whole not true/false -> exit 2 naming it', { code: r.code, stderr: r.stderr });
}

// ---- GF-19: a goal's or cap's value (GF-L13), k = 3 actors, amounts.max 1000
const gv = (fact, value) => base({ holders: { max: 8 }, amounts: { max: 1000, stored_as: 'commitment' },
  public: [value === undefined ? { fact, when: 'once', goal_set: 'before', asks: 1 } : { fact, when: 'once', goal_set: 'before', asks: 1, value }] });
// GF-33 (b811c3): "over the cap" counts from cap + 1, so the cap's boundary sits one lower than the goal's.
for (const [fact, o, a] of [['at_least_goal', 2001, 2000], ['at_most_cap', 2000, 1999]]) {
  const over = check(gv(fact, o)), at = check(gv(fact, a)), max = check(gv(fact, 1000)), under = check(gv(fact, 999)), none = check(gv(fact));
  ok(kinds(over, 'GF-L13').includes('floor'), `GF-19 ${fact} value ${o} -> first answer above (3-1)x1000 -> GF-L13 floor`, over.findings);
  ok(!kinds(at, 'GF-L13').includes('floor'), `GF-19 ${fact} value ${a} -> answer at (3-1)x1000 -> no floor`, at.findings);
  // 0.1.0 expected no GF-L13 at all for the value at (3-1)x1000 and for the value 1000 (= amounts.max).
  // 0.2.0, worked by hand (3 hidden actors behind an answer, each 0..1000; a member sees the other 2):
  //  value at (3-1)x1000: still nothing for anyone (floor 0, ceiling 1000). GF-43 (first pass, since reworded): a member who
  //   put in 0 and sees "met"/"over the cap" (total >= 2000) knows the other two put in 2000 - 1000 = 1000
  //   each: one value, member_floor LEAK. A member who put in 1000 and sees the other answer (total <=
  //   1999) knows each other amount is at most 999: member_ceiling NARROWS.
  //  value 1000, goal: GF-19 (12dbc9) "a goal equal to amounts.max counts, since a 'not met' then leaves
  //   each amount under it": ceiling 999 for anyone, NARROWS. A member who put in 999 and sees "not met"
  //   (total <= 999) knows the others put in 0: member_ceiling LEAK. No floor (1000 - 1000 = 0).
  //  value 1000, cap: "under the cap" is total <= 1000, so each amount is at most 1000 = amounts.max: not a
  //   ceiling tighter than amounts.max, nothing for anyone ("over" is >= 1001, floor 1001 - 2000 < 0).
  //   A member who put in 1000 and sees "under" knows the others put in 0: member_ceiling LEAK; one who
  //   put in 0 and sees "over" knows each other put in at least 1001 - 1000 = 1: member_floor NARROWS.
  // Second pass of 0.2.0. The amounts worked out above are unchanged, but GF-49 (1eacff) calls one value a
  // LEAK only when it is likely (1 time in 100 or more: 1 in (max + 1)^k for k hidden amounts), and GF-43
  // (20c582) shows a member kind "when anyone reading the chain has no finding on that side, or when it is a
  // LEAK for the member and not for anyone; the member's own amounts over every round count as known".
  // With max 1000 and the 2 other actors of a round of 3 every one-value case is 1 in 1001^2: NARROWS.
  //  value at (3-1)x1000: member_floor (the other two are exactly 1000 each, own 0): NARROWS. member_ceiling:
  //   over two rounds a member's own amounts can add up to 1999 (GF-50), and "not met"/"under" then says the
  //   4 others put in 0: one value, rare: NARROWS.
  //  value 1000, goal: ceiling 999 for anyone, NARROWS. The member with 999 who sees "not met" knows the
  //   other two put in 0, but that is rare (not a LEAK) and anyone already has a ceiling: no member kind.
  //  value 1000, cap: member_ceiling (own 1000, the others 0): NARROWS; member_floor (at least 1): NARROWS.
  const ks = r => r.find('GF-L13').map(f => `${f.variant}:${f.severity}`).sort().join(' ');
  ok(ks(at) === 'member_ceiling:narrows member_floor:narrows', `GF-19/GF-43 ${fact} value ${a} -> nothing for anyone; member_floor (exactly 1000, rare) and member_ceiling, both NARROWS`, at.find('GF-L13'));
  ok(/exactly 1000\b/.test(at.find('GF-L13').find(f => f.variant === 'member_floor')?.what ?? ''), `GF-19/GF-43 ${fact} value ${a}: the member_floor finding still says exactly 1000`, at.find('GF-L13'));
  ok(ks(max) === (fact === 'at_least_goal' ? 'ceiling:narrows' : 'member_ceiling:narrows member_floor:narrows'),
    `GF-19/GF-43 ${fact} value 1000 (= amounts.max) -> ${fact === 'at_least_goal' ? 'ceiling NARROWS for anyone (a goal equal to amounts.max counts); no member kind (rare, and anyone has a ceiling)' : 'nothing for anyone (under the cap leaves 0..1000); member_ceiling and member_floor NARROWS'}`, max.find('GF-L13'));
  // The same shapes with small amounts, on both sides of 1 in 100. A member of a round of 3 sees 2 others:
  // max 9 -> 1 in 10^2 = 100: likely, LEAK.  max 10 -> 1 in 11^2 = 121: rare, NARROWS.
  const small = (m, value) => check(base({ holders: { max: 8 }, amounts: { max: m, stored_as: 'commitment' }, public: [{ fact, when: 'once', goal_set: 'before', asks: 1, value }] }));
  const off = fact === 'at_most_cap' ? 1 : 0;   // "over the cap" counts from cap + 1
  ok(ks(small(9, 18 - off)) === 'member_ceiling:narrows member_floor:leak', `GF-43/GF-49 ${fact} ${18 - off}, max 9 -> member_floor LEAK (own 0, the other two exactly 9: 1 in 100); member_ceiling NARROWS (own ${17}, 4 others over two rounds)`, small(9, 18 - off).find('GF-L13'));
  ok(ks(small(10, 20 - off)) === 'member_ceiling:narrows member_floor:narrows', `GF-43/GF-49 ${fact} ${20 - off}, max 10 -> member_floor NARROWS (1 in 121)`, small(10, 20 - off).find('GF-L13'));
  ok(ks(small(9, 9)) === (fact === 'at_least_goal' ? 'ceiling:narrows member_ceiling:leak' : 'member_ceiling:leak member_floor:narrows'),
    `GF-43/GF-49 ${fact} 9 = amounts.max 9 -> member_ceiling LEAK (the other two put in 0: 1 in 100)${fact === 'at_least_goal' ? ', shown next to the ceiling anyone has because it is a LEAK only for the member' : ''}`, small(9, 9).find('GF-L13'));
  ok(ks(small(10, 10)) === (fact === 'at_least_goal' ? 'ceiling:narrows' : 'member_ceiling:narrows member_floor:narrows'),
    `GF-43/GF-49 ${fact} 10 = amounts.max 10 -> no LEAK (1 in 121)`, small(10, 10).find('GF-L13'));
  ok(kinds(under, 'GF-L13').includes('ceiling'), `GF-19 ${fact} value 999 < amounts.max 1000 -> GF-L13 ceiling`, under.findings);
  // was: "without value -> note GF-N05, no GF-L13" (GF-19 used to end "without the value, a note asks for it"; GF-19@12dbc9 has no such clause).
  // GF-36 (9984cc): "A goal or cap without a value is reported as a DESIGN
  // finding until the value is given (GF-D03), whatever the rounds are". Still no GF-L13: nothing can be said.
  ok(none.find('GF-D03')[0]?.severity === 'design' && none.find('GF-D03')[0]?.about === fact && !none.has('GF-L13') && !none.has('GF-N05') && none.code === 1,
    `GF-19/GF-36 ${fact} without value -> GF-D03 (design), no GF-L13, no GF-N05, exit 1`, none.codes);
}
// No rounds: nothing sets a fewest number of actors, so the worst case is the fewest that can reach
// the goal at all, ceil(value / amounts.max). A floor can never exceed amounts.max.
const poolFloor = value => {
  const r = check(noRounds({ holders: { max: 3 }, amounts: { max: 1000, stored_as: 'commitment' },
    public: [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 1, value }] }));
  return { r, nums: r.find('GF-L13').filter(f => f.variant === 'floor').map(f => Number((f.what.match(/(?:at least|exactly) (\d+)/) ?? [])[1])) };
};
{
  const { r, nums } = poolFloor(2500); // 3 actors at least -> 2500 - 2 x 1000 = 500
  ok(nums.length === 1 && nums[0] === 500, 'GF-19 one pool, max 1000, goal 2500 -> floor 500 (needs 3 actors), never above amounts.max', r.find('GF-L13'));
}
{
  const { r, nums } = poolFloor(2000); // 2 actors at least -> 2000 - 1 x 1000 = 1000
  ok(nums.length === 1 && nums[0] === 1000, 'GF-19 one pool, max 1000, goal 2000 -> floor 1000 (needs 2 actors), never above amounts.max', r.find('GF-L13'));
}

// ---- GF-20: in-range answer published again every change or every round (GF-L05 narrows)
for (const when of ['every_change', 'round_end']) {
  const r = check(base({ public: [{ fact: 'in_range', when, bounds_set: 'before', asks: 1 }] }));
  ok(r.find('GF-L05').some(f => f.severity === 'narrows' && f.variant === (when === 'every_change' ? 'change' : 'round')), `GF-20 in_range published ${when} -> GF-L05 kind ${when === 'every_change' ? 'change' : 'round'} narrows`, r.findings);
}
{
  const r = check(base({ public: [{ fact: 'in_range', when: 'once', bounds_set: 'before', asks: 1 }] }));
  // GF-38 (31d9c1): every in-range answer is GF-L05 kind bound; once/before/asked once adds no other kind
  ok(r.find('GF-L05').every(f => f.variant === 'bound'), 'GF-20 in_range once, bounds before, asked once -> no GF-L05 beyond kind bound', r.find('GF-L05'));
}

// ---- GF-19: the highest floor anyone can read. 0.1.0's rules.md gave a k rule: k = max(min_per_round
// (1 without rounds), ceil(value / max)), floor = value - (k - 1) x max, reported only when above 0 and
// never above amounts.max. 0.2.0's rules.md gives max(a, L - K - (kh - 1) x b) over every group size the
// settings allow; with nothing revealed (K = 0) the highest floor is at the smallest group that can
// reach L at all, which is the same k. Re-read against GF-19@12dbc9 ("a floor under a hidden amount"): unchanged expectations.
const floorOf = (min, fact, value) => {
  const d = min === null ? noRounds({ holders: { max: 8 }, amounts: { max: 1000, stored_as: 'commitment' }, public: [] })
    : base({ holders: { max: 8 }, rounds: { min_per_round: min }, amounts: { max: 1000, stored_as: 'commitment' } });
  d.public = [{ fact, when: 'once', goal_set: 'before', asks: 1, value }];
  const r = check(d);
  const f = r.find('GF-L13').filter(x => x.variant === 'floor');
  return { r, n: f.length ? Number((f[0].what.match(/(?:at least|exactly) (\d+)/) ?? [])[1]) : null };
};
// GF-33: a cap's "over" answer means total >= cap + 1
const expectFloor = (min, value, fact) => { const t = fact === 'at_most_cap' ? value + 1 : value; const k = Math.max(min ?? 1, Math.ceil(t / 1000)); const v = t - (k - 1) * 1000; return v > 0 ? Math.min(v, 1000) : null; };
for (const fact of ['at_least_goal', 'at_most_cap']) {
  for (const [min, value] of [[1, 2500], [2, 2500], [4, 3500], [5, 3500], [null, 2500], [1, 1000], [3, 2999]]) {
    const { r, n } = floorOf(min, fact, value);
    const want = expectFloor(min, value, fact);
    ok(n === want, `GF-19 k rule: ${fact} value ${value}, max 1000, ${min === null ? 'no rounds' : 'rounds of ' + min} -> floor ${want ?? 'none'}`, { got: n, f: r.find('GF-L13') });
    ok(n === null || n <= 1000, `GF-19 ${fact} value ${value}, ${min === null ? 'no rounds' : 'rounds of ' + min}: floor never above amounts.max`, { got: n });
  }
}

// ---- GF-21: no rounds + a total (not every change), goal or cap -> GF-L14
const pool = pub => noRounds({ holders: { max: 10 }, public: pub });
const g1 = fact => ({ fact, when: 'once', goal_set: 'before', asks: 1 });
for (const [label, pub] of [['total once', [{ fact: 'total', when: 'once' }]], ['at_least_goal once', [g1('at_least_goal')]], ['at_most_cap once', [g1('at_most_cap')]]]) {
  const r = check(pool(pub));
  ok(r.has('GF-L14') && r.find('GF-L14')[0].severity === 'leak' && r.code === 1, `GF-21 no rounds, ${label} -> GF-L14 leak, exit 1`, brief(r));
}
{
  const r = check(pool([{ fact: 'total', when: 'every_change' }]));
  ok(!r.has('GF-L14') && r.has('GF-L01'), 'GF-21 no rounds, total every change -> GF-L01, not GF-L14', brief(r));
}
{
  const r = check(pool([]));
  ok(!r.has('GF-L14'), 'GF-21 no rounds, nothing public -> no GF-L14', brief(r));
}
for (const min of [1, 3]) {
  const d = base({ holders: { max: 10 }, rounds: { min_per_round: min }, public: [{ fact: 'total', when: 'once' }, g1('at_most_cap')] });
  const r = check(d);
  ok(!r.has('GF-L14'), `GF-21 rounds of ${min} with a total and cap once -> no GF-L14 (rounds set the fewest actors)`, brief(r));
}
{
  const r = check({ ...pool([{ fact: 'total', when: 'once' }]), accept: [...L17, { rule: 'GF-L14', severity: 'leak', why: 'The contract refuses to close with fewer than 3 holders.' }] });
  ok(r.code === 0, 'GF-21 GF-L14 accepted with a reason -> exit 0', brief(r));
}

finish('kinds-rounds');
