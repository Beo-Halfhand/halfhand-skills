// Held-out tests, eighth review: the promises the second pass of 0.2.0 added (GF-49 to GF-54) and the ones
// it reworded (GF-21, 23, 28, 30, 31, 33, 36, 37, 40, 41, 42, 43, 45, 49).
// Written from README.md and references/ alone; the checker is run as a black box. Every expected answer
// was worked out by hand from the README's words before the checker was run; the working is in the comment
// above each check. Where the checker disagreed and the README still reads the way the comment says, the
// check is left failing and marked "KNOWN FAILING" (reported to the builder of the checker).
// Third pass (same reviewer, after the README changed again): GF-19, 23, 28, 30, 36, 38, 41, 45 and 53 were
// reworded and GF-55, 55 and 56 added. Checks those words changed are marked "third pass"; the new ones are
// in the sections at the end.
// Fourth pass: GF-38, GF-44, GF-46 and GF-55 were reworded once more; the checks they changed are marked
// "fourth pass".
// Ninth review (round 9): GF-42, GF-44 and GF-49 were reworded (re-read: tags now d38170, 7b43e0, ca0885) and
// GF-58 to GF-62 added. The measure changed: LEAK or NARROWS goes by the chance before any call, counting the
// chance that an earlier answer or total left the running total at one value. The checks that assumed the old
// measure are marked "Ninth review: stale, rewritten" with the new arithmetic; the new promises are tested in
// ninth-review.test.mjs.
// Tenth review (round 10): GF-63 added (the hidden amounts of a round counted together; above what can be
// counted, a bound that can only be high, which can call a LEAK the count would not and says so) and GF-55
// gained a sentence (re-read: tag 114a39). Checks that assumed a round past what is counted would keep its
// one-answer figure, or that a ceiling's own window carried the LEAK, are marked "Tenth review: stale, rewritten".
// Eleventh review: GF-44 (058032) and GF-63 (3e34e4) re-read. With removes the hidden net changes of a round are now
// counted together "like amounts, or bounded when they are too many", so three checks that expected NARROWS from
// rounds of 3 to 6 net changes one step past the line are marked "Eleventh review: stale, rewritten". Every other
// check here still says what the two promises say.
// Twelfth review: GF-63 (63ba04) re-read: it now points to GF-64 for what is not counted. Every check
// stands.
// Thirteenth review: the tags in the text now name GF-44 and GF-63 as they read today, each re-read beside its check: every
// check stands. The README's words for how many ways are counted (30 million) are quoted anew where they were old.
// covers: GF-21@1c39e3
// covers: GF-23@dae5fc
// covers: GF-28@b985ae
// covers: GF-30@aa09b5
// covers: GF-31@61f323
// covers: GF-33@1018f7
// covers: GF-36@9984cc
// covers: GF-37@4464f7
// covers: GF-38@31d9c1
// covers: GF-41@a6616f
// covers: GF-42@d38170
// covers: GF-43@20c582
// covers: GF-44@058032
// covers: GF-45@75abe6
// covers: GF-46@564c72
// covers: GF-49@ca0885
// covers: GF-50@5c64a0
// covers: GF-51@65400c
// covers: GF-52@ed315a
// covers: GF-53@26ce27
// covers: GF-54@5f0b05
// covers: GF-55@114a39
// covers: GF-56@81b9b7
// covers: GF-57@7cab0d
// covers: GF-63@63ba04
import { check, base, run, file, ok, finish, brief } from './_lib.mjs';

// ---- helpers
// A design with no acceptances: h holders, rounds of at least min (null: no rounds), amounts 0..max.
const D = (h, min, max, pub, over = {}) => {
  const d = base({ holders: { max: h }, amounts: { max, stored_as: 'commitment' }, public: pub, ...over });
  delete d.accept;
  if (min === null) delete d.rounds; else d.rounds = { min_per_round: min };
  return d;
};
const g = (fact, value, when = 'once', extra = {}) => ({ fact, when, goal_set: 'before', asks: 1, ...(value === undefined ? {} : { value }), ...extra });
const goal = (value, when, extra) => g('at_least_goal', value, when, extra);
const cap = (value, when, extra) => g('at_most_cap', value, when, extra);
const total = when => ({ fact: 'total', when });
const shown = n => ({ fact: 'amount', holders: n });
const paid = (when = 'round_end', per_slot = false) => ({ fact: 'everyone_paid', when, per_slot });
// removes through one circuit; who: holder_own / organiser / anyone. holder_own with whole: false keeps
// GF-L12 (a remove that takes back a whole deposit) out of the way.
const RM = (who, whole) => ({ operations: ['add', 'remove'], circuits: 'one', remove_rule: whole === undefined ? { who } : { who, whole } });
const OWN = RM('holder_own', false), ORG = RM('organiser'), ANY = RM('anyone');
const one = (r, code, variant) => r.find(code).find(f => f.variant === variant);
const sev = (r, code, variant) => one(r, code, variant)?.severity;
const text = f => `${f?.what ?? ''} ${f?.why ?? ''}`;
// "variant:severity" of every GF-L13, sorted; anyone() keeps the kinds anyone can read.
const ks = (r, keep = () => true) => r.find('GF-L13').filter(keep).map(f => `${f.variant}:${f.severity}`).sort().join(' ');
const anyone = r => ks(r, f => f.variant === 'floor' || f.variant === 'ceiling');
const names = (f, n) => !!f && new RegExp(`(^|[^0-9.,])${n}([^0-9]|$)`).test(text(f));
// Tenth review (GF-63@63ba04): the joint kinds of a round, and a figure that is a bound ("a bound that can only
// be high ... the finding says so"); boundPct reads the "at most about x%" figure.
const isRound = f => f.variant === 'round' || f.variant === 'member_round';
const bound = f => /bound that can only be high/.test(text(f)) && /at most about/.test(text(f)) && /can be lower/.test(text(f));
const boundPct = f => Number((text(f).match(/at most about ([0-9.]+)%/) ?? [])[1]);
// Eleventh review: NARROWS, or a LEAK that only a bound calls, the bound at least the hand count (in percent).
const narrowsOrBound = (f, pct) => f?.severity === 'narrows' || (f?.severity === 'leak' && bound(f) && boundPct(f) >= pct);
// Run a design that must be judged (exit 0 or 1): a refusal or a crash is a failure of its own, so no
// "nothing is reported" check can pass on an empty list.
const C = d => {
  const r = check(d);
  if (r.code !== 0 && r.code !== 1) ok(false, `the design was not judged (exit ${r.code}): ${JSON.stringify(d.public)}`, r.stderr.slice(0, 300));
  return r;
};

// =====================================================================================================
// GF-49 (1eacff): "A finding that an answer can leave one value for a hidden amount (GF-L13, GF-L09 floor,
// GF-L04 at a turn) is a LEAK when that is likely and NARROWS when it is rare, by the line GF-L17 draws:
// 1 time in 100 or more, with the hidden amounts behind the answer spread evenly and everything the observer
// already knows taken at its worst. With k hidden amounts behind the answer, each able to take v values
// (amounts.max + 1; twice amounts.max plus 1 for net changes that can go below zero), that is 1 in v to the
// power k, or 2 in when two answers at the same moment each leave one value."
// So one value is a LEAK exactly when v^k <= 100 (or <= 200 with two such answers).
// The shape used: k actors in the smallest round, a goal of k x max answered once. "met" means a total of
// k x max or more, which only k amounts of exactly max reach: one value each (GF-37), 1 in (max + 1)^k.
// A member who knows their own max sees the other k - 1: 1 in (max + 1)^(k - 1) (GF-43 shows that as a
// member_floor only when it is a LEAK and anyone's is not).
// =====================================================================================================
// [k, max, anyone's floor, member_floor shown as LEAK?]   v^k for anyone, v^(k-1) for the member
for (const [k, max, want, member] of [
  [1, 99, 'leak', false],     // 100^1 = 100: 1 in 100, on the line: LEAK
  [1, 100, 'narrows', false], // 101: just past it
  [2, 9, 'leak', false],      // 10^2 = 100: LEAK
  [2, 10, 'narrows', true],   // 11^2 = 121: NARROWS; the member sees one other: 1 in 11: LEAK
  [3, 3, 'leak', false],      // 4^3 = 64
  [3, 4, 'narrows', true],    // 5^3 = 125; member 5^2 = 25
  [4, 2, 'leak', false],      // 3^4 = 81
  [4, 3, 'narrows', true],    // 4^4 = 256; member 4^3 = 64
  [5, 1, 'leak', false],      // 2^5 = 32
  [5, 2, 'narrows', true],    // 3^5 = 243; member 3^4 = 81
  [6, 1, 'leak', false],      // 2^6 = 64
  [7, 1, 'narrows', true],    // 2^7 = 128; member 2^6 = 64
  [8, 1, 'narrows', false],   // 2^8 = 256; member 2^7 = 128: rare for both
]) {
  // rounds of 1 or 2 with 6 holders (the smallest round is what counts); rounds of k with k holders from 3 up.
  const r = C(D(k < 3 ? 6 : k, k, max, [goal(k * max)]));
  const f = one(r, 'GF-L13', 'floor');
  ok(f?.severity === want && new RegExp(`exactly ${max}\\b`).test(f?.what ?? ''),
    `GF-49 goal ${k * max} = ${k} x ${max}, rounds of ${k}: each amount exactly ${max}, 1 in ${max + 1}^${k} = ${(max + 1) ** k} -> floor ${want.toUpperCase()}, and it says "exactly ${max}"`, r.find('GF-L13'));
  ok((sev(r, 'GF-L13', 'member_floor') === 'leak') === member,
    `GF-49/GF-43 the same: member_floor ${member ? `LEAK shown (1 in ${(max + 1) ** (k - 1)} for the member, not a LEAK for anyone)` : 'not shown as a LEAK of its own'}`, r.find('GF-L13'));
}
{
  // the other side: a goal of 1, "not met" leaves 0 for every amount (GF-33). Same counting.
  // rounds of 3: max 3 -> 1 in 64: LEAK; max 4 -> 1 in 125: NARROWS (the member, 1 in 25: member_ceiling LEAK).
  ok(anyone(C(D(3, 3, 3, [goal(1)]))) === 'ceiling:leak', 'GF-49 goal 1, rounds of 3, max 3: every amount 0, 1 in 64 -> ceiling LEAK');
  const r = C(D(3, 3, 4, [goal(1)]));
  ok(anyone(r) === 'ceiling:narrows' && sev(r, 'GF-L13', 'member_ceiling') === 'leak', 'GF-49 goal 1, rounds of 3, max 4: 1 in 125 -> ceiling NARROWS; member_ceiling LEAK (1 in 25)', r.find('GF-L13'));
  // votes (max 1): rounds of 6 -> 1 in 64: LEAK; rounds of 7 -> 1 in 128: NARROWS, member (6 others) LEAK;
  // rounds of 8 -> NARROWS for both.
  ok(ks(C(D(6, 6, 1, [goal(1)]))) === 'ceiling:leak', 'GF-49 goal 1, votes, rounds of 6 -> ceiling LEAK only');
  // Tenth review, re-read against GF-63@63ba04 (the first rewrite, against a185b7, let a bound judge rounds of 7
  // and 8 as "past six"). GF-63 adds kinds round and member_round; d57d3c counts "for each hidden amount the
  // share of ways that leave that one at one value ... the largest is the figure", and README "What it can't
  // do" now counts "up to 30 million ways: ... six up to 16", so seven votes are counted (8 votes: 256 ways, a
  // member's 7 others with their own placed: also far within that). By count no amount is left at one value
  // more often than by the one answer: a "not met" is every amount 0, 1 in 2^7 = 0.78% (2^8: 0.39%); the
  // member's 6 (7) others: 1 in 64 (1 in 128). So the one-amount kinds stay as they were and no round or
  // member_round LEAK may stand beside them, bound or not.
  for (const [k, want] of [[7, 'ceiling:narrows member_ceiling:leak'], [8, 'ceiling:narrows']]) {
    const r = C(D(k, k, 1, [goal(1)]));
    ok(ks(r, f => !isRound(f)) === want && !r.find('GF-L13').some(f => isRound(f) && f.severity === 'leak'),
      `GF-49/GF-63 goal 1, votes, rounds of ${k} (counted) -> ${want.replace('ceiling:narrows', 'ceiling NARROWS').replace(' member_ceiling:leak', ', member_ceiling LEAK')}; no round kind LEAK`, r.find('GF-L13'));
  }
}
{
  // "the chance when one value is left" is named (rules.md, GF-L13): 3 hidden amounts of 0..3 is 1 in 4^3 = 64 (1.6%).
  const f = one(C(D(3, 3, 3, [goal(9)])), 'GF-L13', 'floor');
  ok(/4 to the power 3|\b64\b|1\.6\s?%/.test(text(f)), 'GF-49 the LEAK finding names its chance (1 in 4 to the power 3)', f);
  // rules.md: "A NARROWS that says "exactly" is still exact when it happens": the rare one says so too.
  const n = one(C(D(3, 3, 4, [goal(12)])), 'GF-L13', 'floor');
  ok(n?.severity === 'narrows' && /exactly 4\b/.test(n.what) && /5 to the power 3|\b125\b|0\.8\d?\s?%/.test(text(n)), 'GF-49 the NARROWS twin (max 4) still says exactly 4 and names its chance (1 in 125)', n);
}
{
  // "or 2 in when two answers at the same moment each leave one value". 3 holders, rounds of 3, max 4:
  // a goal of 12 alone: "met" leaves 4 each, 1 in 125: NARROWS. A cap of 0 alone: "under" leaves 0 each,
  // 1 in 125: NARROWS. Both answered at the close: 2 in 125 = 1.6%: each is a LEAK.
  // (cap 0 below goal 12: "not met" and "over the cap" leave 11 totals, more than max: not a pair, GF-28.)
  const gOnly = C(D(3, 3, 4, [goal(12)])), cOnly = C(D(3, 3, 4, [cap(0)])), both = C(D(3, 3, 4, [goal(12), cap(0)]));
  ok(anyone(gOnly) === 'floor:narrows' && anyone(cOnly) === 'ceiling:narrows', 'GF-49 goal 12 alone, or cap 0 alone, rounds of 3, max 4 -> 1 in 125 each: NARROWS', { g: gOnly.find('GF-L13'), c: cOnly.find('GF-L13') });
  ok(anyone(both) === 'ceiling:leak floor:leak' && !both.has('GF-L16') && !both.has('GF-L15'), 'GF-49 goal 12 and cap 0 answered at the same moment -> 2 in 125: floor and ceiling both LEAK', both.find('GF-L13'));
  // past the line with two answers too: votes in rounds of 8: 2 in 256.
  ok(anyone(C(D(8, 8, 1, [goal(8), cap(0)]))) === 'ceiling:narrows floor:narrows', 'GF-49 goal 8 and cap 0, votes in rounds of 8 -> 2 in 256: both NARROWS');
}
{
  // "twice amounts.max plus 1 for net changes that can go below zero" (the organiser removes: GF-51).
  // A goal answered after every change has one net change behind its first answer; a goal of max is met
  // only by exactly max. max 49: 1 in 99: LEAK. max 50: 1 in 101: NARROWS.
  ok(sev(C(D(6, 3, 49, [goal(49, 'every_change')], ORG)), 'GF-L13', 'floor') === 'leak', 'GF-49 organiser removes, goal 49 = max after every change -> 1 in 2 x 49 + 1 = 99: floor LEAK');
  // Eleventh review: stale, rewritten (GF-63@63ba04: "with removes, the hidden net changes of one round" are counted
  // together, and a round from the start with too many ways goes to "a bound that can only be high ... it can call a
  // LEAK that the count would not"; README "What it can't do": "With removes it is the same, and starts sooner when a net
  // change can go below zero: three net changes are counted up to amounts.max 154, four up to 36"). By hand, a round of
  // 3 net changes -50..50: "met" at once says the first is exactly 50, whatever the other two are: 101^2 of 101^3 ways,
  // 1 in 101 = 0.990%. The second and third start from a running total that is only bounded, so they are never left at
  // one value. 3 holders: every round is counted: NARROWS. 6 holders: rounds of 4 to 6 (101^4 = 104 million ways) are
  // past the count, so NARROWS or a LEAK that names a bound of at least 0.990%.
  ok(sev(C(D(3, 3, 50, [goal(50, 'every_change')], ORG)), 'GF-L13', 'floor') === 'narrows', 'GF-49/GF-63 organiser removes, goal 50 = max after every change, 3 holders (every round counted) -> 1 in 101: floor NARROWS');
  const org50 = one(C(D(6, 3, 50, [goal(50, 'every_change')], ORG)), 'GF-L13', 'floor');
  ok(narrowsOrBound(org50, 100 / 101), 'GF-49/GF-63 the same with 6 holders (rounds of 4 to 6 past what is counted) -> floor NARROWS, or a LEAK only a named bound calls', org50);
  // holders remove only their own: a net change is 0..max (GF-51), max + 1 values: the line is back at 99 / 100.
  ok(sev(C(D(6, 3, 99, [goal(99, 'every_change')], OWN)), 'GF-L13', 'floor') === 'leak', 'GF-49 holders remove their own, goal 99 = max after every change -> 1 in 100: floor LEAK');
  // Eleventh review: stale, rewritten, as above: 0..100 is 101 values again, so 101^2 of 101^3 ways in a round of 3 =
  // 0.990%; four net changes 0..100 are past "four up to 73". This is the README's own region for amounts ("rounds of 3
  // to 6 hidden amounts at amounts to 100 with a goal after every change: "at most about 1.1%", where rounds of 3 alone
  // count 0.99%. With removes it is the same").
  ok(sev(C(D(3, 3, 100, [goal(100, 'every_change')], OWN)), 'GF-L13', 'floor') === 'narrows', 'GF-49/GF-63 holders remove their own, goal 100 = max after every change, 3 holders (every round counted) -> 1 in 101: floor NARROWS');
  const own100 = one(C(D(6, 3, 100, [goal(100, 'every_change')], OWN)), 'GF-L13', 'floor');
  ok(own100?.severity === 'leak' && bound(own100) && /at most about 1\.1%/.test(text(own100)), 'GF-63 the same with 6 holders -> "With removes it is the same": the README\'s bound, "at most about 1.1%", a LEAK that says it is a bound', own100);
}
{
  // GF-L04 at a turn (GF-45, rules.md): the change that turns the answer adds 1 or more, which is the amount
  // itself when amounts are 0 or 1: one value for one hidden amount, 1 in 2: LEAK. With 0..2 it is 1 or 2: NARROWS.
  ok(sev(C(D(6, 3, 1, [goal(2, 'every_change')])), 'GF-L04', 'change') === 'leak', 'GF-49 GF-L04 at a turn, amounts 0 or 1 -> kind change LEAK');
  ok(sev(C(D(6, 3, 2, [goal(2, 'every_change')])), 'GF-L04', 'change') === 'narrows', 'GF-49 GF-L04 at a turn, amounts 0..2 -> kind change NARROWS');
  // (Failed until the third pass, reported, now fixed.) 6 holders, rounds of 3, amounts up to 10, the organiser
  // removes, goal 30 after every change. The finding about the turn must not say amounts are 0 or 1: they go
  // up to 10, and with removes a net change is -10..10 (GF-51). rules.md GF-L04: "LEAK when amounts are 0 or 1
  // and the change ... turns the answer". The second pass printed "exactly 1 ...: amounts are 0 or 1" (LEAK).
  const t = one(C(D(6, 3, 10, [goal(30, 'every_change')], ORG)), 'GF-L04', 'change');
  ok(!!t && !/amounts are 0 or 1/.test(text(t)) && !/exactly 1\b/.test(t.what), 'GF-45/GF-49 organiser removes, amounts up to 10, goal 30 after every change -> the turn finding does not claim "exactly 1: amounts are 0 or 1"', t);
}
{
  // GF-L09 floor: a yes over votes leaves each amount exactly 1: 1 in 2^k (see GF-42 below for 6, 7, 8).
  // The same acceptance at NARROWS re-opens when the design moves to the likely side (GF-35).
  const acc = [{ rule: 'GF-L13', variant: 'floor', about: 'at_least_goal', severity: 'narrows', why: 'All at the most is rare here.' },
    { rule: 'GF-L13', variant: 'member_ceiling', about: 'at_least_goal', severity: 'narrows', why: 'Nobody adds up to the goal alone.' }];
  const rare = C({ ...D(8, 8, 1, [goal(8)]), accept: acc }), likely = C({ ...D(6, 6, 1, [goal(6)]), accept: acc });
  // Tenth review, re-read against GF-63@63ba04: eight votes are counted (256 ways; see rounds of 7 and 8
  // above), 1 in 256 for anyone and 1 in 128 for a member per amount, both under the line, so nothing is left
  // open: back to the original check, exit 0. (The a185b7 rewrite allowed a round kind's bound LEAK here.)
  // Twelfth review: GF-64 says nothing about two rounds of 8 (16 votes, more than are counted): the goal is answered once
  // at the close, and "with no goal or cap answered inside the rounds, every other hidden amount must be at an edge"
  // (rules.md, GF-L18): a member's 14 others all the same, 2 in 2^14 = 0.01%.
  ok(rare.code === 0 && one(rare, 'GF-L13', 'floor')?.accepted, 'GF-49/GF-63 floor accepted at NARROWS, votes in rounds of 8 (1 in 256, counted) -> exit 0', { code: rare.code, open: rare.findings.filter(f => f.severity !== 'note' && !f.accepted) });
  ok(likely.code === 1 && !one(likely, 'GF-L13', 'floor')?.accepted, 'GF-49 the same acceptance, votes in rounds of 6 (1 in 64: LEAK) -> re-opened, exit 1', likely.find('GF-L13'));
}

// =====================================================================================================
// GF-37 (14fe20): "A goal's or cap's floor equal to amounts.max (each amount behind the answer is exactly
// the most) is reported as exact (GF-L13): a LEAK when that is likely (GF-49), NARROWS when it is rare."
// GF-33 (b811c3): ""Over the cap" floors are counted from cap + 1, and a "not met" or "under the cap" that
// leaves only 0 for every amount is reported as exact (GF-L13): a LEAK when that is likely (GF-49), NARROWS
// when it is rare."
// Design: 8 holders, rounds of 3 (3 hidden amounts behind an answer). max 3 -> 1 in 64; max 4 -> 1 in 125.
// =====================================================================================================
{
  const v = (max, pub) => C(D(8, 3, max, [pub]));
  // caps count from cap + 1: "over the cap 8" is 9 or more = 3 x 3: each exactly 3. cap 7 -> 8 or more: floor 2.
  ok(sev(v(3, cap(8)), 'GF-L13', 'floor') === 'leak' && /exactly 3\b/.test(one(v(3, cap(8)), 'GF-L13', 'floor')?.what ?? ''), 'GF-37/GF-33 cap 8, max 3: "over" is 9 or more -> floor exactly 3, 1 in 64: LEAK');
  ok(sev(v(3, cap(7)), 'GF-L13', 'floor') === 'narrows' && !/exactly/.test(one(v(3, cap(7)), 'GF-L13', 'floor')?.what ?? ''), 'GF-37/GF-33 cap 7, max 3: "over" is 8 or more -> floor 2, not exact: NARROWS');
  ok(sev(v(4, cap(11)), 'GF-L13', 'floor') === 'narrows' && /exactly 4\b/.test(one(v(4, cap(11)), 'GF-L13', 'floor')?.what ?? ''), 'GF-37/GF-33 cap 11, max 4: floor exactly 4, 1 in 125: NARROWS');
  // cap 6 = 2 x 3: "over" is 7 or more: floor 7 - 6 = 1. goal 6: "met" is 6 or more: 6 - 6 = 0: no floor.
  ok(sev(v(3, cap(6)), 'GF-L13', 'floor') === 'narrows' && !one(v(3, goal(6)), 'GF-L13', 'floor'), 'GF-33 cap 6 = 2 x max gives a floor (counted from 7); goal 6 gives none');
  // "under the cap 0" and "not met 1" leave only 0: exact. max 3: LEAK. max 4: NARROWS, still says 0.
  for (const [label, pub] of [['cap 0: "under the cap"', cap(0)], ['goal 1: "not met"', goal(1)]]) {
    ok(sev(v(3, pub), 'GF-L13', 'ceiling') === 'leak', `GF-33 ${label} leaves only 0, max 3 -> 1 in 64: ceiling LEAK`, v(3, pub).find('GF-L13'));
    const r = v(4, pub);
    ok(sev(r, 'GF-L13', 'ceiling') === 'narrows' && / is 0\b/.test(one(r, 'GF-L13', 'ceiling')?.what ?? ''), `GF-33 ${label} leaves only 0, max 4 -> 1 in 125: ceiling NARROWS, and it says 0`, r.find('GF-L13'));
  }
  // just outside: cap 1 / goal 2 leave 0 or 1: a ceiling, not one value: NARROWS even with max 3.
  ok(sev(v(3, cap(1)), 'GF-L13', 'ceiling') === 'narrows' && sev(v(3, goal(2)), 'GF-L13', 'ceiling') === 'narrows', 'GF-33 cap 1 or goal 2, max 3 -> 0 or 1 left: ceiling NARROWS');
}

// =====================================================================================================
// GF-50 (5c64a0): "A goal or cap is checked over every number of rounds (adds only; with removes, one
// round): a goal that takes more than one round of holders to reach still gets its floor, and a member's own
// amounts over all rounds count toward what that member knows."
// Design: 3 holders, rounds of 3: every round has exactly 3 actors, so r rounds hold 3r amounts.
// =====================================================================================================
{
  // amounts 0..100. goal 600 takes two rounds (6 amounts): each at least 600 - 5 x 100 = 100: exactly 100.
  // 1 in 101^6: NARROWS. The 0.1.0 gap: nothing was checked past one round.
  const r = C(D(3, 3, 100, [goal(600)]));
  ok(anyone(r) === 'floor:narrows' && /exactly 100\b/.test(one(r, 'GF-L13', 'floor')?.what ?? '') && names(one(r, 'GF-L13', 'floor'), 6),
    'GF-50 goal 600, 3 holders, max 100 (two rounds to reach) -> floor: exactly 100 each over 6 amounts, NARROWS', r.find('GF-L13'));
  // goal 501: 6 amounts: 501 - 500 = 1. goal 500: 500 - 500 = 0 (5 amounts can't stand there: rounds are 3 each): no floor.
  ok(anyone(C(D(3, 3, 100, [goal(501)]))) === 'floor:narrows', 'GF-50 goal 501 -> floor 1 over two rounds, NARROWS');
  ok(anyone(C(D(3, 3, 100, [goal(500)]))) === '', 'GF-50 goal 500 = 5 x 100 with 6 amounts behind it -> no floor for anyone');
  // with 6 holders a round of 5 can stand behind the answer: 500 - 4 x 100 = 100 each.
  ok(anyone(C(D(6, 3, 100, [goal(500)]))) === 'floor:narrows', 'GF-50 goal 500 with 6 holders (5 amounts can reach it) -> floor NARROWS');
}
{
  // votes (0 or 1). goal 6 = two full rounds of yes: 1 in 2^6 = 64: floor LEAK. cap 5: "over" is 6 or more: the same.
  ok(anyone(C(D(3, 3, 1, [goal(6)]))) === 'floor:leak', 'GF-50/GF-49 votes, 3 holders, goal 6 (two rounds) -> every vote is 1, 1 in 64: floor LEAK');
  ok(anyone(C(D(3, 3, 1, [cap(5)]))) === 'floor:leak', 'GF-50/GF-49 votes, 3 holders, cap 5 ("over" is 6 or more) -> floor LEAK');
  // goal 9 = three rounds: 1 in 2^9: NARROWS for anyone. A member knows their own three votes: 6 others, 1 in 64: member_floor LEAK.
  const r = C(D(3, 3, 1, [goal(9)]));
  ok(anyone(r) === 'floor:narrows' && sev(r, 'GF-L13', 'member_floor') === 'leak', 'GF-50/GF-49 votes, goal 9 (three rounds) -> floor NARROWS (1 in 512), member_floor LEAK (1 in 64)', r.find('GF-L13'));
  // goal 7: 9 amounts are the fewest that reach it (7 > 6): 7 - 8 < 0: no floor for anyone.
  ok(anyone(C(D(3, 3, 1, [goal(7)]))) === '', 'GF-50 votes, goal 7 (needs a third round: 9 amounts) -> no floor for anyone');
}
{
  // "a member's own amounts over all rounds". votes, goal 4: in one round a member's own vote is at most 1
  // and "not met" (3 or less) says nothing about the other two. Over three rounds the member's own votes
  // can add up to 3: "not met" then leaves the 6 others 0: 1 in 64: member_ceiling LEAK.
  // goal 5: own 4 takes four rounds, 8 others: 1 in 256: member_ceiling NARROWS.
  ok(sev(C(D(3, 3, 1, [goal(4)])), 'GF-L13', 'member_ceiling') === 'leak' && names(one(C(D(3, 3, 1, [goal(4)])), 'GF-L13', 'member_ceiling'), 3),
    'GF-50 votes, goal 4 -> member_ceiling LEAK: own votes over three rounds add up to 3, the 6 others are 0', C(D(3, 3, 1, [goal(4)])).find('GF-L13'));
  ok(sev(C(D(3, 3, 1, [goal(5)])), 'GF-L13', 'member_ceiling') === 'narrows', 'GF-50 votes, goal 5 -> member_ceiling NARROWS (own 4 over four rounds, 8 others: 1 in 256)');
  // rounds of 5, max 100, goal 300 = 3 x max: within one round nothing for anyone or a member (the savings
  // circle's shape). Own amounts of 299 over three rounds and "not met" leave the 12 others 0: the only finding.
  const r = C(D(10, 5, 100, [goal(300)]));
  ok(ks(r) === 'member_ceiling:narrows' && names(one(r, 'GF-L13', 'member_ceiling'), 299), 'GF-50 goal 300, rounds of 5, max 100 -> only member_ceiling NARROWS, naming own amounts of 299', r.find('GF-L13'));
}
{
  // "(adds only; with removes, one round)": the one-round floor is still there with removes.
  ok(sev(C(D(3, 3, 100, [goal(300)], ORG)), 'GF-L13', 'floor') === 'narrows', 'GF-50 with removes, goal 300 = 3 x 100 (one round) -> floor still reported');
}

// =====================================================================================================
// GF-51 (65400c): "When holders remove only their own amounts, a net change is never below 0, and floors
// and ceilings are counted that way; with other removes a net change lies between -amounts.max and
// amounts.max."
// Design: 6 holders, rounds of 3, answered once. Ceiling for anyone: H - (k - 1) x a, where a is the least
// one net change can be: 0 (holders' own) or -max (organiser, anyone). Floor: L - (k - 1) x max either way.
// =====================================================================================================
{
  // goal 100 = max 100: "not met" is 99 or less. Own removes: each net change is at most 99: a ceiling.
  // Organiser or anyone removes: the other two can be -100 each, so one can be 99 + 200: no ceiling.
  const own = C(D(6, 3, 100, [goal(100)], OWN));
  ok(anyone(own) === 'ceiling:narrows' && names(one(own, 'GF-L13', 'ceiling'), 99), 'GF-51 holders remove their own, goal 100 = max -> ceiling 99 for anyone (a net change is never below 0)', own.find('GF-L13'));
  for (const [label, rm] of [['organiser', ORG], ['anyone', ANY]])
    ok(anyone(C(D(6, 3, 100, [goal(100)], rm))) === '', `GF-51 ${label} removes, goal 100 = max -> no ceiling for anyone (the others can be as low as -100)`, C(D(6, 3, 100, [goal(100)], rm)).find('GF-L13'));
  // goal 1, max 3: "not met" is 0 or less. Own removes: every net change is exactly 0, 1 in 4^3 = 64: LEAK,
  // as with adds only. Organiser removes: 0 can be many things: no ceiling for anyone.
  ok(anyone(C(D(6, 3, 3, [goal(1)], OWN))) === 'ceiling:leak', 'GF-51 holders remove their own, goal 1, max 3 -> every net change is 0: ceiling LEAK (1 in 64)');
  ok(anyone(C(D(6, 3, 3, [goal(1)]))) === 'ceiling:leak', 'GF-51 (control) adds only, goal 1, max 3 -> ceiling LEAK');
  ok(anyone(C(D(6, 3, 3, [goal(1)], ORG))) === '', 'GF-51 organiser removes, goal 1, max 3 -> no ceiling for anyone');
  // cap 0, max 4, own removes: every net change 0, 1 in 125: NARROWS.
  ok(anyone(C(D(6, 3, 4, [cap(0)], OWN))) === 'ceiling:narrows', 'GF-51 holders remove their own, cap 0, max 4 -> ceiling NARROWS (1 in 125)');
}
{
  // floors: goal 3 x max: each net change is exactly max, whoever removes. How likely depends on the values
  // a net change can take: own removes max + 1, other removes 2 x max + 1 (GF-49).
  // max 2: own 3^3 = 27: LEAK; organiser or anyone 5^3 = 125: NARROWS.
  ok(anyone(C(D(6, 3, 2, [goal(6)], OWN))) === 'floor:leak', 'GF-51/GF-49 holders remove their own, goal 6, max 2 -> floor LEAK (1 in 27)');
  ok(anyone(C(D(6, 3, 2, [goal(6)], ORG))) === 'floor:narrows', 'GF-51/GF-49 organiser removes, goal 6, max 2 -> floor NARROWS (1 in 5^3 = 125)');
  ok(anyone(C(D(6, 3, 2, [goal(6)], ANY))) === 'floor:narrows', 'GF-51/GF-49 anyone removes, goal 6, max 2 -> floor NARROWS (1 in 125)');
  // max 1: organiser 3^3 = 27: LEAK. own removes: max 3 -> 64: LEAK; max 4 -> 125: NARROWS.
  ok(anyone(C(D(6, 3, 1, [goal(3)], ORG))) === 'floor:leak', 'GF-51/GF-49 organiser removes, goal 3, max 1 -> floor LEAK (1 in 27)');
  ok(anyone(C(D(6, 3, 3, [goal(9)], OWN))) === 'floor:leak' && anyone(C(D(6, 3, 4, [goal(12)], OWN))) === 'floor:narrows', 'GF-51/GF-49 holders remove their own: goal 9, max 3 -> floor LEAK; goal 12, max 4 -> floor NARROWS');
  // GF-L17 counts the same way (GF-30): own removes, rounds of 3, max 4: 2 in 125: LEAK; max 5: 2 in 216: NARROWS.
  ok(sev(C(D(6, 3, 4, [total('round_end')], OWN)), 'GF-L17', 'all') === 'leak' && sev(C(D(6, 3, 5, [total('round_end')], OWN)), 'GF-L17', 'all') === 'narrows',
    'GF-51/GF-30 holders remove their own, total at round end: max 4 -> GF-L17 all LEAK (2 in 125); max 5 -> NARROWS (2 in 216)');
}

// =====================================================================================================
// GF-52 (ed315a): ""Everyone paid" is joined with a goal or cap answered after every change in the same
// round: a yes puts 1 under each amount those answers are about."
// Design: 3 holders, rounds of 3, "everyone paid" at round end, a cap of 3 answered after every change.
// "under the cap" after the third change: the three add up to 3 or less. With a yes each is 1 or more, so
// each is at most 3 - 2 x 1 = 1: exactly 1. Without "everyone paid" the tightest is the first answer:
// one change of 3 or less.
// =====================================================================================================
{
  const joined = C(D(3, 3, 10, [paid(), cap(3, 'every_change')])), alone = C(D(3, 3, 10, [cap(3, 'every_change')]));
  ok(sev(joined, 'GF-L13', 'ceiling') === 'narrows' && /exactly 1\b/.test(one(joined, 'GF-L13', 'ceiling')?.what ?? ''), 'GF-52 everyone paid + cap 3 after every change, max 10 -> ceiling: each exactly 1 (1 in 11^3: NARROWS)', joined.find('GF-L13'));
  ok(sev(alone, 'GF-L13', 'ceiling') === 'narrows' && !/exactly/.test(one(alone, 'GF-L13', 'ceiling')?.what ?? '') && names(one(alone, 'GF-L13', 'ceiling'), 3), 'GF-52 (control) the cap alone -> ceiling 3, not exact', alone.find('GF-L13'));
  // max 3: 1 in 4^3 = 64: LEAK. Alone, "under the cap 3" leaves 0..3 = everything: no ceiling for anyone.
  ok(sev(C(D(3, 3, 3, [paid(), cap(3, 'every_change')])), 'GF-L13', 'ceiling') === 'leak', 'GF-52/GF-49 the same with max 3 -> ceiling LEAK (1 in 64)');
  ok(!one(C(D(3, 3, 3, [cap(3, 'every_change')])), 'GF-L13', 'ceiling'), 'GF-52 (control) cap 3 alone, max 3 -> no ceiling for anyone');
  // max 4: 1 in 125: NARROWS, still exactly 1.
  const m4 = C(D(3, 3, 4, [paid(), cap(3, 'every_change')]));
  ok(sev(m4, 'GF-L13', 'ceiling') === 'narrows' && /exactly 1\b/.test(one(m4, 'GF-L13', 'ceiling')?.what ?? ''), 'GF-52/GF-49 the same with max 4 -> ceiling exactly 1, NARROWS (1 in 125)', m4.find('GF-L13'));
  // a goal works the same way: goal 4, "not met" after the third change is 3 or less; with a yes: exactly 1 each.
  ok(sev(C(D(3, 3, 3, [paid(), goal(4, 'every_change')])), 'GF-L13', 'ceiling') === 'leak' && !one(C(D(3, 3, 3, [goal(4, 'every_change')])), 'GF-L13', 'ceiling'),
    'GF-52 everyone paid + goal 4 after every change, max 3 -> ceiling LEAK; the goal alone has no ceiling for anyone');
}

// =====================================================================================================
// GF-53 (26ce27): "An answer is also checked against an earlier answer and against a total published before
// or after it: what came in between two moments is bounded by both (a "not met" followed by an "over the
// cap", a "met" followed by an "under the cap", a goal answered each round and a total at the close)."
// =====================================================================================================
{
  // (a) "not met" followed by "over the cap". 3 holders, rounds of 3, both at each round end, max 3,
  // goal 3, cap 10 (7 apart: not a pair). "not met" at one round end: the total is 2 or less. "over the cap"
  // at the next: 11 or more. The 3 amounts in between add up to 9 or more: exactly 3 each. 1 in 64: LEAK.
  // From the start, "over the cap" needs two rounds (6 amounts): 11 - 15 < 0: the cap alone gives anyone no floor.
  // Ninth review (round 9): stale, rewritten. GF-49 (ca0885) now goes by the chance "before any call", and "a
  // case that needs an earlier answer or total to have left the running total at one value counts that chance
  // too". Round 2 can add at most 9 and "over the cap" needs 11, so this floor needs round 1's total at
  // exactly 2, not just "2 or less": three amounts 0..3 add up to 2 in 6 of 64 ways ((0,0,2) x 3, (0,1,1) x 3),
  // then 3, 3, 3 is 1 in 64: 6 / 4096 = 0.15% before any call: NARROWS, still "exactly 3". (Was LEAK at 1 in
  // 64, which took round 1's total at its bound as given.) The LEAK stays with a member: own 0 in round 1 and
  // 3 in round 2; the other two add up to 2 in round 1 (3 of 16) and are 3 and 3 in round 2 (1 of 16):
  // 3 / 256 = 1.2%: member_floor LEAK.
  const both = C(D(3, 3, 3, [goal(3, 'round_end'), cap(10, 'round_end')]));
  ok(sev(both, 'GF-L13', 'floor') === 'narrows' && /exactly 3\b/.test(one(both, 'GF-L13', 'floor')?.what ?? '') && sev(both, 'GF-L13', 'member_floor') === 'leak' && !both.has('GF-L16') && !both.has('GF-L15'),
    'GF-53/GF-49 "not met" (goal 3) then "over the cap" (cap 10), max 3 -> the round in between is exactly 3 each: floor NARROWS before any call (6 in 4096), member_floor LEAK (3 in 256)', both.find('GF-L13'));
  ok(!one(C(D(3, 3, 3, [cap(10, 'round_end')])), 'GF-L13', 'floor') && !one(C(D(3, 3, 3, [goal(3, 'round_end')])), 'GF-L13', 'floor'), 'GF-53 (control) cap 10 alone, or goal 3 alone -> no floor for anyone');
  // max 4, goal 4, cap 14: between a total of 3 or less and 15 or more: 12 over 3 amounts: exactly 4. 1 in 125: NARROWS.
  const m4 = C(D(3, 3, 4, [goal(4, 'round_end'), cap(14, 'round_end')]));
  ok(sev(m4, 'GF-L13', 'floor') === 'narrows' && /exactly 4\b/.test(one(m4, 'GF-L13', 'floor')?.what ?? ''), 'GF-53/GF-49 the same shape with max 4 (goal 4, cap 14) -> floor exactly 4, NARROWS', m4.find('GF-L13'));
  // max 100, goal 100, cap 398: 300 over 3 amounts: exactly 100, rare.
  const big = C(D(3, 3, 100, [goal(100, 'round_end'), cap(398, 'round_end')]));
  ok(sev(big, 'GF-L13', 'floor') === 'narrows' && /exactly 100\b/.test(one(big, 'GF-L13', 'floor')?.what ?? ''), 'GF-53 goal 100 then cap 398, max 100 -> floor exactly 100 between the two answers, NARROWS', big.find('GF-L13'));
}
{
  // (b) "met" followed by "under the cap". 6 holders, rounds of 3, max 100, goal 100, cap 150, both at each
  // round end. "met": 100 or more; later "under the cap": 150 or less: what came in between adds up to 50
  // or less: a ceiling of 50 on each amount. From one answer alone the lowest ceiling is 99 ("not met").
  const r = C(D(6, 3, 100, [goal(100, 'round_end'), cap(150, 'round_end')]));
  ok(r.find('GF-L13').some(f => f.variant === 'ceiling' && names(f, 50)), 'GF-53 "met" (goal 100) then "under the cap" (cap 150) -> a ceiling of 50 on what came in between', r.find('GF-L13'));
}
{
  // (c) a goal answered each round and a total at the close. 6 holders, rounds of 3, goal 150 at each round end.
  // Alone, max 100: no floor (150 - 200 < 0) and no ceiling (149 >= 100) for anyone.
  // With a total once at the close: "not met" at a round end (149 or less) and a closing total T one round
  // later: that round's 3 amounts add up to T - 149 or more: exactly 100 each at T = 449. "met" (150 or more)
  // and a closing total of 150: every later amount is 0. One value for 3 hidden amounts: 1 in 101^3: NARROWS.
  ok(anyone(C(D(6, 3, 100, [goal(150, 'round_end')]))) === '', 'GF-53 (control) goal 150 at each round end, no total -> nothing for anyone');
  ok(anyone(C(D(6, 3, 100, [goal(150, 'round_end'), total('once')]))) === 'ceiling:narrows floor:narrows', 'GF-53 goal 150 at each round end + a total at the close, max 100 -> floor and ceiling against the later total, NARROWS');
  // max 3, goal 5: alone nothing for anyone (5 - 6 < 0; "not met" is 4 or less, 4 >= 3). With the closing
  // total: 1 in 4^3 = 64: both LEAK. max 4: 1 in 125: both NARROWS.
  ok(anyone(C(D(6, 3, 3, [goal(5, 'round_end')]))) === '', 'GF-53 (control) goal 5 at each round end, max 3, no total -> nothing for anyone');
  // Ninth review: stale, rewritten (GF-49@ca0885, before any call; the earlier total at one value counts).
  // The floor needs the round-end total at exactly 4 under the "not met": three amounts 0..3 add up to 4 in
  // C(6,2) - 3 = 12 of 64 ways; then 3, 3, 3: 1 in 64: 12 / 4096 = 0.29%. The ceiling needs the "met" at
  // exactly 5: 12 of 64 (C(7,2) - 3 x C(3,2) = 12), then 0, 0, 0: 0.29%. A later round end only lowers it
  // (a total of 4 after six amounts: 120 of 4096). Both NARROWS for anyone. A member: own 1 (floor) or 2
  // (ceiling) in round 1 leaves the other two at 3 in 4 of 16, then 3, 3 (or 0, 0) in 1 of 16: 4 / 256 =
  // 1.6%: member_floor and member_ceiling LEAK.
  const g5 = C(D(6, 3, 3, [goal(5, 'round_end'), total('once')]));
  ok(anyone(g5) === 'ceiling:narrows floor:narrows' && sev(g5, 'GF-L13', 'member_floor') === 'leak' && sev(g5, 'GF-L13', 'member_ceiling') === 'leak',
    'GF-53/GF-49 goal 5 at each round end + a total at the close, max 3 -> floor and ceiling NARROWS for anyone (12 in 4096 each), member_floor and member_ceiling LEAK (4 in 256)', g5.find('GF-L13'));
  ok(anyone(C(D(6, 3, 4, [goal(5, 'round_end'), total('once')]))) === 'ceiling:narrows floor:narrows', 'GF-53/GF-49 the same with max 4 -> both NARROWS (1 in 125)');
  // just outside: the goal answered once, at the close, where the total is published too: no two moments.
  ok(anyone(C(D(6, 3, 3, [goal(5, 'once'), total('once')]))) === '', 'GF-53 goal 5 once + total once (the same moment) -> nothing for anyone from the goal');
}

// =====================================================================================================
// GF-44 (fe42e4): "A goal or cap answered after every change is checked with a single change behind its
// first answer; when a total is also public at each round end, the next change is compared with a number
// anyone can read (GF-L13), a LEAK when amounts.max is 99 or less. With removes only one round is checked
// (GF-56), so there a change is compared with the total published at the end of its own round."
// (fourth pass: 8e099c had "or 49 or less for net changes that can go below zero" and said nothing about which
// total a change is compared with when there are removes.)
// Design: 6 holders, rounds of 3, cap 10 after every change + total at each round end.
//  adds (x is 0..max): after a round-end total T the next change x: T = 10 and "under the cap" -> x is 0;
//   T = 11 - max and "over" -> x is max. One value for one hidden amount: 1 in (max + 1).
//  removes: only the round a change is in. The last change of a round and the total that follows it: "under
//   the cap" (10 or less) and then a total of 10 + max: that change is exactly max.
// =====================================================================================================
{
  // Ninth review: GF-44 now reads (7b43e0): "... compared with a number anyone can read (GF-L13). That needs the
  // total to sit at one value first, which is counted in its chance before any call (GF-49): NARROWS unless a
  // round can be made of known actors alone, and certain when it happens." Nothing is revealed here, so no
  // round is made of known actors alone, and the three checks below that asked for a LEAK at max 99 (adds),
  // 49 (organiser) and 99 (own removes) are stale and now ask for NARROWS. By hand, adds, max 99: a round-end
  // total of exactly 10 takes three amounts adding up to 10, C(12,2) = 66 of 100^3 ways, times 1 in 100 for
  // the next change: far under 1 in 100. The other window, "under the cap" (10 or less) after two changes
  // and then the round-end total: the first two at exactly 10 (11 of 100^2), the last at 99 (1 in 100): 0.0011%.
  // The LEAK that remains is a member's: own 10 first, then a change and "under the cap": 0, 1 in 100
  // (member_ceiling), and the round-end total then pins the change after it, certain once known (GF-58):
  // before any call 1 in 100: member_chain LEAK.
  const v = (max, over) => C(D(6, 3, max, [cap(10, 'every_change'), total('round_end')], over));
  ok(anyone(v(99)) === 'ceiling:narrows floor:narrows' && sev(v(99), 'GF-L13', 'member_chain') === 'leak', 'GF-44 adds, max 99, nothing revealed -> floor and ceiling NARROWS for anyone (the total must first sit at one value); member_chain LEAK (1 in 100)', v(99).find('GF-L13'));
  ok(anyone(v(100)) === 'ceiling:narrows floor:narrows', 'GF-44 adds, max 100 (101 values) -> floor and ceiling NARROWS', v(100).find('GF-L13'));
  // With removes: the last change of a round is compared with the round-end total that follows it ("under the
  // cap", then a total of 10 + max: that change is exactly max). The values a net change can take set the line
  // (GF-49): organiser, 2 x max + 1: 99 at max 49: LEAK; 101 at max 50: NARROWS. Own removes, max + 1: 99 / 100.
  // Ninth review: stale, rewritten (GF-44@058032, GF-49@ca0885). With removes one round is checked, and the
  // floor ("under the cap", then the round-end total) needs the running total at exactly 10 after the first
  // two changes of the round. Organiser, net changes -49..49: pairs adding up to 10: 99 - 10 = 89 of 99^2
  // (0.91%), times 1 in 99 for the last change at 49: 0.0092%: NARROWS. Own removes, 0..99: 11 of 100^2,
  // times 1 in 100: 0.0011%: NARROWS. (Before, the running total at 10 was taken as given: 1 in 99 / 1 in 100.)
  ok(sev(v(49, ORG), 'GF-L13', 'floor') === 'narrows', 'GF-44 organiser removes, max 49 -> floor NARROWS (the running total must first sit at 10: 89 in 9801, then 1 in 99)', v(49, ORG).find('GF-L13'));
  ok(anyone(v(50, ORG)) === 'ceiling:narrows floor:narrows', 'GF-44 organiser removes, max 50 (101 values) -> floor and ceiling NARROWS', v(50, ORG).find('GF-L13'));
  ok(sev(v(99, OWN), 'GF-L13', 'floor') === 'narrows' && anyone(v(100, OWN)) === 'ceiling:narrows floor:narrows', 'GF-44 holders remove their own (0..max): max 99 -> floor NARROWS (11 in 10^4, then 1 in 100); max 100 -> NARROWS');
  ok(/total published later|later/.test(text(one(v(49, ORG), 'GF-L13', 'floor'))) && names(one(v(49, ORG), 'GF-L13', 'floor'), 59), 'GF-44 organiser removes: the floor compares a change with the total published after it (59 = 10 + 49)', one(v(49, ORG), 'GF-L13', 'floor'));
  // Fourth pass. The second and third pass asked for a ceiling LEAK here too, from the change AFTER a round-end
  // total (total 59, then "under the cap": exactly -49; own removes: total 10, then "under": exactly 0). Under
  // 8e099c that was arguable and the two checks were left failing. fe42e4 settles it: "With removes only one
  // round is checked (GF-56), so there a change is compared with the total published at the end of its own
  // round": the next round's first change is not compared with the last round's total. What is left inside a
  // round: an "over the cap" (11 or more) and then the round-end total T: the change in between is at most
  // T - 11, one value only if the total sat at exactly 11 when "over" was answered. GF-57: one change at the
  // most overshoots 11 by max - 11, so that is 1 in (max - 10), times 1 in the values of a net change: rare.
  // So the ceiling is reported, NARROWS, and the note says only one round is checked.
  for (const [label, max, rm] of [['organiser removes, max 49', 49, ORG], ['holders remove their own, max 99', 99, OWN]]) {
    const r = v(max, rm);
    ok(sev(r, 'GF-L13', 'ceiling') === 'narrows' && r.has('GF-N08'), `GF-44 ${label} -> the ceiling is NARROWS (no claim about the change after a round-end total), and GF-N08 says one round is checked`, r.find('GF-L13'));
    ok(!/-\d/.test(one(r, 'GF-L13', 'ceiling')?.what.replace(/exactly -\d+/, '') ?? '-1'), `GF-44 ${label} -> the ceiling finding names no total below zero`, one(r, 'GF-L13', 'ceiling'));
  }
  // the same design with adds only, max 99: the next change IS compared with the last round-end total: ceiling LEAK (first check above).
  // Inside the first round the start (a total of 0) is a number anyone knows. cap 0, holders remove their own:
  // "under the cap" on the first change says that net change is exactly 0: max 99 -> 1 in 100: ceiling LEAK;
  // max 100 -> NARROWS. Organiser removes: "0 or less" is not one value (-max..0): ceiling NARROWS at max 49.
  // Eleventh review: stale for max 100, rewritten (GF-63@63ba04). A round of 3 net changes 0..100: the first is 0 in 101^2
  // ways ("under the cap"), and after "over the cap" the round-end total leaves it alone at 1 (total 1: 1, 0, 0) and at
  // 300 (100 each): 10201 + 2 = 10203 of 1030301 ways = 0.9903%: NARROWS with 3 holders, where every round is counted.
  // With 6 holders rounds of 4 to 6 are past the count ("four up to 73"): NARROWS or a LEAK that names its bound.
  const zf = (h, max, rm) => one(C(D(h, 3, max, [cap(0, 'every_change'), total('round_end')], rm)), 'GF-L13', 'ceiling');
  const z = (max, rm) => zf(6, max, rm)?.severity;
  ok(z(99, OWN) === 'leak' && zf(3, 100, OWN)?.severity === 'narrows', 'GF-44/GF-63 cap 0, holders remove their own: the first change of a round "under the cap" is exactly 0: max 99 -> ceiling LEAK; max 100, 3 holders (every round counted: 10203 in 1030301) -> NARROWS');
  ok(narrowsOrBound(zf(6, 100, OWN), 100 * 10203 / 1030301), 'GF-44/GF-63 the same, max 100, 6 holders -> ceiling NARROWS, or a LEAK only a named bound calls', zf(6, 100, OWN));
  ok(z(49, ORG) === 'narrows', 'GF-44 cap 0, organiser removes, max 49 -> "0 or less" is not one value: ceiling NARROWS');
  // removes and no total at all: one change behind the first answer (11 or more, or 10 or less): NARROWS both.
  ok(anyone(C(D(6, 3, 49, [cap(10, 'every_change')], ORG))) === 'ceiling:narrows floor:narrows', 'GF-44 organiser removes, cap 10 after every change, no total -> floor and ceiling NARROWS');
  // "a single change behind its first answer", no total: cap 10 -> "over" after one change: x >= 11;
  // "under": x <= 10. A floor and a ceiling for anyone, neither one value.
  const first = C(D(6, 3, 99, [cap(10, 'every_change')]));
  ok(anyone(first) === 'ceiling:narrows floor:narrows' && names(one(first, 'GF-L13', 'floor'), 11) && names(one(first, 'GF-L13', 'ceiling'), 10), 'GF-44 cap 10 after every change, no total -> one change behind the first answer: floor 11, ceiling 10, NARROWS', first.find('GF-L13'));
  // answered at round end instead: 3 amounts behind the first answer: no floor (11 - 2 x 99 < 0).
  ok(!one(C(D(6, 3, 99, [cap(10, 'round_end')])), 'GF-L13', 'floor'), 'GF-44 (outside) cap 10 at round end -> 3 amounts behind the answer: no floor');
}

// =====================================================================================================
// GF-42 (0c4a79): ""Everyone paid" is reported as a floor under every amount behind a yes (GF-L09, kind
// floor), and as one hidden actor's 0 behind a no when that actor can stand alone behind the answer (to
// anyone), alone with one member (to that member), or when an answer earlier in the round already shows the
// others paid; a LEAK when that is likely (GF-49), NARROWS with the rare case still named. Over amounts of
// only 0 or 1 a yes is a LEAK in rounds of up to 6 hidden actors, and up to 7 to a member who paid."
// (third pass: ee8d7f ended "which amounts of only 0 or 1 are in rounds of up to 6 hidden actors"; the
// checks below already had rounds of 7 as a LEAK to a member and rounds of 8 as NARROWS.)
// =====================================================================================================
{
  const v = (h, min, max, extra = []) => C(D(h, min, max, [paid(), ...extra]));
  // a yes over votes: each exactly 1. To anyone 1 in 2^k; to a member who voted 1, 1 in 2^(k - 1).
  // rounds of 6: 1 in 64: LEAK. rounds of 8: 1 in 256 (member 1 in 128): NARROWS.
  ok(sev(v(6, 6, 1), 'GF-L09', 'floor') === 'leak', 'GF-42 votes, rounds of 6 -> a yes says exactly 1 each, 1 in 64: floor LEAK');
  ok(sev(v(8, 8, 1), 'GF-L09', 'floor') === 'narrows' && /exactly 1\b/.test(one(v(8, 8, 1), 'GF-L09', 'floor')?.what ?? ''), 'GF-42 votes, rounds of 8 -> exactly 1 each but rare: floor NARROWS');
  // rounds of 7: to a member there are 6 hidden actors behind the yes: 1 in 64, likely by GF-49 with what
  // the observer knows (their own vote) taken at its worst: LEAK. (To anyone it is 1 in 128.)
  ok(sev(v(7, 7, 1), 'GF-L09', 'floor') === 'leak', 'GF-42/GF-49 votes, rounds of 7 -> 6 hidden actors beside a member, 1 in 64: floor LEAK');
  // amounts 0..2: a yes leaves 1 or 2: not one value: NARROWS in any round.
  ok(sev(v(6, 3, 2), 'GF-L09', 'floor') === 'narrows', 'GF-42 amounts 0..2, rounds of 3 -> a yes leaves 1 or 2: floor NARROWS');
  // a "no" with one hidden actor alone (rounds of 1) or alone with a member (rounds of 2): that actor's 0.
  // One value for one hidden amount: max 99 -> 1 in 100: LEAK. max 100 -> 1 in 101: NARROWS.
  for (const min of [1, 2]) {
    const lk = v(6, min, 99), nr = v(6, min, 100);
    ok(sev(lk, 'GF-L09', 'floor') === 'leak' && /\bno\b/.test(one(lk, 'GF-L09', 'floor')?.what ?? '') && names(one(lk, 'GF-L09', 'floor'), 0), `GF-42 rounds of ${min}, max 99 -> a "no" is one hidden actor's 0: floor LEAK`, lk.find('GF-L09'));
    ok(sev(nr, 'GF-L09', 'floor') === 'narrows', `GF-42/GF-49 rounds of ${min}, max 100 -> 1 in 101: floor NARROWS`, nr.find('GF-L09'));
    // (Failed until the third pass, reported, now fixed.) GF-42 (0c4a79): "a LEAK when that is likely
    // (GF-49), NARROWS with the rare case still named". At max 100 the finding must still say that a "no" is
    // that actor's 0.
    ok(/\bno\b/.test(text(one(nr, 'GF-L09', 'floor'))) && names(one(nr, 'GF-L09', 'floor'), 0), `GF-42 rounds of ${min}, max 100 -> the NARROWS finding still names the rare case: a "no" is the one hidden actor's 0`, nr.find('GF-L09'));
  }
  // rounds of 3: a "no" could be any of three: only the yes floor: NARROWS at max 99 too.
  ok(sev(v(6, 3, 99), 'GF-L09', 'floor') === 'narrows', 'GF-42 rounds of 3, max 99 -> a "no" names nobody: floor NARROWS');
  // "when an answer earlier in the round already shows the others paid": a goal of 1 answered after every
  // change turns to "met" on a change of 1 or more, so that actor is seen to have paid. In a round of 3 that
  // leaves a member who paid and one other: a "no" at the round end is that other's 0. max 99: LEAK; max 100: NARROWS.
  // Ninth review: stale, rewritten. GF-42 (d38170) now says "when the change at which a goal or cap turns shows
  // the others paid", and GF-49 (ca0885) judges it before any call. The goal of 1 shows another actor paid
  // only if it turns at that actor's change, before the member pays: that change is 1 or more (max in max + 1);
  // then the last one's 0 is 1 in max + 1. Before any call: max / (max + 1)^2. max 99: 99 / 10000 = 0.99%:
  // NARROWS (was LEAK at 1 in 100, which took the turn as given), the 0 still named. The line: max 97:
  // 97 / 9604 = 1.01%: LEAK; max 98: 98 / 9801 = 0.9999%: NARROWS. At max 99 the last one's 0 is still a LEAK,
  // through the goal itself: a "not met" after the first change of the contract is that change's 0 (1 in 100).
  const t99 = v(6, 3, 99, [goal(1, 'every_change')]);
  ok(sev(t99, 'GF-L09', 'floor') === 'narrows' && /\bno\b/.test(text(one(t99, 'GF-L09', 'floor'))) && names(one(t99, 'GF-L09', 'floor'), 0) && sev(t99, 'GF-L13', 'ceiling') === 'leak',
    'GF-42/GF-49 rounds of 3, max 99, a goal of 1 after every change -> the "no" is the last one\'s 0 only after a turn (99 in 10000): floor NARROWS, still named; GF-L13 ceiling LEAK', t99.find('GF-L09').concat(t99.find('GF-L13')));
  ok(sev(v(6, 3, 97, [goal(1, 'every_change')]), 'GF-L09', 'floor') === 'leak' && sev(v(6, 3, 98, [goal(1, 'every_change')]), 'GF-L09', 'floor') === 'narrows',
    'GF-42/GF-49 the same with max 97 (97 in 9604: LEAK) and max 98 (98 in 9801: NARROWS)');
  ok(sev(v(6, 3, 100, [goal(1, 'every_change')]), 'GF-L09', 'floor') === 'narrows', 'GF-42/GF-49 the same with max 100 -> floor NARROWS');
  // rounds of 4: one seen to have paid still leaves a member and two others: a "no" names nobody: NARROWS.
  ok(sev(v(6, 4, 99, [goal(1, 'every_change')]), 'GF-L09', 'floor') === 'narrows', 'GF-42 rounds of 4 with the same goal -> two others could be the one: floor NARROWS');
}

// =====================================================================================================
// GF-41 (107ace): "With revealed amounts behind a goal's or cap's answer, GF-L13 names the sum of those
// amounts at which the answer says most, and the hidden count is the hidden amounts alone; when that sum
// leaves each hidden amount one value it is a LEAK if that is likely (GF-49)."
// Design: 4 holders, rounds of 4, 2 amounts revealed: 2 hidden amounts and a revealed sum K (0..2 x max)
// behind one round's answer. "met" (total >= L): each hidden amount is at least L - K - max: exactly max at
// K = L - 2 x max. 2 hidden amounts (not 4): 1 in (max + 1)^2.
// =====================================================================================================
{
  // max 9, goal 20: K = 2 -> both hidden amounts are 9: 1 in 100: LEAK, names the revealed sum 2.
  const a = C(D(4, 4, 9, [goal(20), shown(2)]));
  ok(sev(a, 'GF-L13', 'floor') === 'leak' && names(one(a, 'GF-L13', 'floor'), 2) && /\b2 hidden/.test(text(one(a, 'GF-L13', 'floor'))), 'GF-41 goal 20, max 9, 2 of 4 revealed -> floor LEAK at revealed sum 2, counted on 2 hidden amounts (1 in 100)', a.find('GF-L13'));
  // max 10, goal 22: K = 2 -> both 10: 1 in 121: NARROWS for anyone. A member (one of the two hidden) sees one
  // other: 1 in 11: member_floor LEAK (GF-43).
  const b = C(D(4, 4, 10, [goal(22), shown(2)]));
  ok(sev(b, 'GF-L13', 'floor') === 'narrows' && names(one(b, 'GF-L13', 'floor'), 2) && sev(b, 'GF-L13', 'member_floor') === 'leak', 'GF-41 goal 22, max 10 -> floor NARROWS at revealed sum 2 (1 in 121); member_floor LEAK (1 in 11)', b.find('GF-L13'));
  // outside: goal 8: even at revealed sum 0 each hidden amount is at least 8 - 0 - 9 < 0: no floor at all.
  ok(!one(C(D(4, 4, 9, [goal(8), shown(2)])), 'GF-L13', 'floor'), 'GF-41 goal 8, max 9, 2 hidden -> no floor (8 - 9 < 0 at revealed sum 0)');
  // every amount but one revealed (3 of 4): 1 hidden amount: goal 20, max 9: K = 11 -> exactly 9: 1 in 10: LEAK.
  const c = C(D(4, 4, 9, [goal(20), shown(3)]));
  ok(sev(c, 'GF-L13', 'floor') === 'leak' && names(one(c, 'GF-L13', 'floor'), 11), 'GF-41 goal 20, max 9, 3 of 4 revealed -> 1 hidden amount, floor LEAK at revealed sum 11', c.find('GF-L13'));
}

// =====================================================================================================
// GF-43 (20c582): "What a goal's or cap's answer says to a member who knows their own amounts is reported
// as a finding of its own (GF-L13, kinds member_floor and member_ceiling) when anyone reading the chain has
// no finding on that side, or when it is a LEAK for the member and not for anyone; the member's own amounts
// over every round count as known."
// Design: 5 holders, rounds of 5 (one round size), answered once. A member sees 4 others.
// =====================================================================================================
{
  const v = (max, pub) => C(D(5, 5, max, [pub]));
  // goal 5 x max: anyone knows all five are max. max 1: 1 in 32: LEAK for anyone -> no member_floor.
  ok(ks(v(1, goal(5)), f => /floor/.test(f.variant)) === 'floor:leak', 'GF-43 goal 5, votes, rounds of 5 -> floor LEAK for anyone; no member_floor (anyone already has the LEAK)');
  // max 2: anyone 1 in 243: NARROWS; the member 1 in 3^4 = 81: a LEAK for the member and not for anyone -> shown.
  ok(ks(v(2, goal(10)), f => /floor/.test(f.variant)) === 'floor:narrows member_floor:leak', 'GF-43 goal 10, max 2 -> floor NARROWS for anyone, member_floor LEAK (1 in 81)');
  // max 3: anyone 1 in 1024, the member 1 in 256: no LEAK for the member, and anyone has a floor -> not shown.
  ok(ks(v(3, goal(15)), f => /floor/.test(f.variant)) === 'floor:narrows', 'GF-43 goal 15, max 3 -> floor NARROWS for anyone; the member\'s is rare too: no member_floor');
  // "when anyone reading the chain has no finding on that side": goal 4 x max: anyone: 4 max - 4 max = 0, no
  // floor. A member who put in 0 and sees "met": the other four are exactly max. max 3: 1 in 256: NARROWS, shown.
  ok(ks(v(3, goal(12)), f => /floor/.test(f.variant)) === 'member_floor:narrows', 'GF-43 goal 12 = 4 x 3, rounds of 5 -> no floor for anyone; member_floor NARROWS (own 0, the others exactly 3, rare)');
  // max 2 (goal 8): 1 in 81: member_floor LEAK.
  ok(ks(v(2, goal(8)), f => /floor/.test(f.variant)) === 'member_floor:leak', 'GF-43/GF-49 goal 8 = 4 x 2, rounds of 5 -> member_floor LEAK (1 in 81), nothing for anyone');
  // ceilings. goal 1: anyone: all 0. max 2: 1 in 243 NARROWS; member 1 in 81: member_ceiling LEAK shown.
  ok(ks(v(2, goal(1)), f => /ceiling/.test(f.variant)) === 'ceiling:narrows member_ceiling:leak', 'GF-43 goal 1, max 2 -> ceiling NARROWS for anyone, member_ceiling LEAK');
  // max 3: member 1 in 256: rare -> only anyone's ceiling.
  ok(ks(v(3, goal(1)), f => /ceiling/.test(f.variant)) === 'ceiling:narrows', 'GF-43 goal 1, max 3 -> ceiling NARROWS for anyone, no member_ceiling');
  // "the member's own amounts over every round count as known": goal 7, max 3: anyone has no ceiling (6 >= 3).
  // Own amounts of 6 over two rounds and "not met" leave the 8 others 0: member_ceiling, rare: NARROWS, names 6.
  const r = v(3, goal(7));
  ok(ks(r, f => /ceiling/.test(f.variant)) === 'member_ceiling:narrows' && names(one(r, 'GF-L13', 'member_ceiling'), 6), 'GF-43/GF-50 goal 7, max 3 -> member_ceiling NARROWS naming own amounts of 6 (two rounds)', r.find('GF-L13'));
}

// =====================================================================================================
// GF-23 (dae5fc): "A goal and a cap with the same value are reported as publishing the total exactly
// (GF-L15), and so is a cap two below the goal, where a "not met" and an "over the cap" leave one total; that
// total is then checked as a public total for sums (GF-L01, L02, L03, L11)."
// GF-28 (b985ae): "A goal and a cap less than amounts.max apart are reported as pinning the total to within
// their gap (GF-L16), in either order (with the cap below the goal the two answers are "not met" and "over
// the cap"), and that near-total is then checked as a public total for sums."
// (third pass: both ended "checked like any other", which took in GF-L17's extremes; GF-30 (aa09b5) now says
// "A goal and a cap that pin the total get no GF-L17".)
// Design: 10 holders, amounts 0..100, both answered once.
// =====================================================================================================
{
  const v = (min, gv, cv) => C(D(10, min, 100, [goal(gv), cap(cv)]));
  const pairOf = r => ['GF-L15', 'GF-L16'].filter(c => r.has(c)).join(' ');
  ok(pairOf(v(3, 400, 400)) === 'GF-L15', 'GF-23 goal 400 = cap 400 -> GF-L15');
  // cap two below: "not met" is 401 or less, "over the cap" 401 or more: exactly 401.
  ok(pairOf(v(3, 402, 400)) === 'GF-L15' && v(3, 402, 400).find('GF-L15')[0].severity === 'leak', 'GF-23 goal 402, cap 400 (cap two below the goal) -> GF-L15 LEAK');
  // cap one below: "not met" (<= 400) and "under the cap" (<= 400) are one question: nothing pinned.
  ok(pairOf(v(3, 401, 400)) === '', 'GF-23 goal 401, cap 400 (cap one below: the same question) -> no GF-L15, no GF-L16');
  // cap three below: 401 or 402: two totals: within the gap (GF-L16), not exact.
  ok(pairOf(v(3, 403, 400)) === 'GF-L16', 'GF-23/GF-28 goal 403, cap 400 -> two totals left: GF-L16, not GF-L15');
  // goal one below the cap: 400 or 401: GF-L16.
  ok(pairOf(v(3, 400, 401)) === 'GF-L16', 'GF-23/GF-28 goal 400, cap 401 -> two totals left: GF-L16, not GF-L15');
  // GF-28 in either order, 99 apart (less than max 100).
  ok(pairOf(v(3, 400, 499)) === 'GF-L16' && pairOf(v(3, 499, 400)) === 'GF-L16', 'GF-28 goal and cap 99 apart, in either order -> GF-L16');
  // goal below the cap, exactly max apart: not "less than amounts.max apart": no pair.
  ok(pairOf(v(3, 400, 500)) === '', 'GF-28 goal 400, cap 500 (exactly max apart) -> no GF-L16');
  // goal above the cap, well apart (102: "not met" and "over the cap" leave 101 totals, more than one amount spans).
  ok(pairOf(v(3, 502, 400)) === '', 'GF-28 goal 502 above cap 400 (102 apart) -> no GF-L16');
  // "checked as a public total for sums": rounds of 1 -> one actor's amount; rounds of 2 -> a member's;
  // rounds of 3 -> no sum pins an amount, and (third pass, GF-30) no GF-L17 either.
  for (const [label, gv, cv] of [['cap two below the goal (GF-L15)', 402, 400], ['goal 50 above the cap (GF-L16)', 450, 400]]) {
    ok(v(1, gv, cv).has('GF-L02') || v(1, gv, cv).has('GF-L03'), `GF-23/GF-28 ${label}, rounds of 1 -> the pinned total is one actor's amount: GF-L02 or GF-L03`, brief(v(1, gv, cv)));
    ok(v(2, gv, cv).has('GF-L11'), `GF-23/GF-28 ${label}, rounds of 2 -> GF-L11`, brief(v(2, gv, cv)));
    ok(!v(3, gv, cv).has('GF-L02') && !v(3, gv, cv).has('GF-L03') && !v(3, gv, cv).has('GF-L11') && !v(3, gv, cv).has('GF-L01') && !v(3, gv, cv).has('GF-L17'), `GF-23/GF-28/GF-30 ${label}, rounds of 3 -> no single amount pinned by a sum, and no GF-L17 for a pinned total`, brief(v(3, gv, cv)));
  }
}

// =====================================================================================================
// GF-30 (aa09b5): "A total published at round end or once is reported as giving away every hidden amount
// behind it when it is at its lowest or highest (GF-L17, kinds all and member): LEAK when that is likely
// (1 in 100 or more with amounts spread evenly), NARROWS otherwise; with removes, for net changes (0 to max
// when holders take back only their own, -max to max otherwise). A goal and a cap that pin the total get no
// GF-L17: what their answers say about one amount is GF-L13's."
// rules.md: adds, or holders removing their own: 2 in (max + 1)^k. Other removes: the extremes are a round
// that moves the total by -k x max or k x max: 2 in (2 x max + 1)^k. A member sees k - 1 others.
// (third pass: 14e53d counted a pinned total as a total, and only the highest total with other removes.)
// =====================================================================================================
{
  const v = (min, max, pub = [total('round_end')], over = {}) => C(D(9, min, max, pub, over));
  // rounds of 3: max 4 -> 2 in 125 = 1.6%: LEAK. max 5 -> 2 in 216 = 0.93%: NARROWS; member 2 in 36: LEAK.
  ok(sev(v(3, 4), 'GF-L17', 'all') === 'leak' && sev(v(3, 4), 'GF-L17', 'member') === 'leak', 'GF-30 total at round end, rounds of 3, max 4 -> 2 in 125: all LEAK, member LEAK');
  ok(sev(v(3, 5), 'GF-L17', 'all') === 'narrows' && sev(v(3, 5), 'GF-L17', 'member') === 'leak', 'GF-30 rounds of 3, max 5 -> 2 in 216: all NARROWS; member 2 in 36: LEAK');
  // member line: rounds of 3, max 13 -> 2 in 196: LEAK; max 14 -> 2 in 225: NARROWS.
  ok(sev(v(3, 13), 'GF-L17', 'member') === 'leak' && sev(v(3, 14), 'GF-L17', 'member') === 'narrows', 'GF-30 rounds of 3: member 2 in 14^2 = 196 -> LEAK; 2 in 15^2 = 225 -> NARROWS');
  // published once: the same.
  ok(sev(v(3, 4, [total('once')]), 'GF-L17', 'all') === 'leak' && sev(v(3, 5, [total('once')]), 'GF-L17', 'all') === 'narrows', 'GF-30 total once: max 4 -> all LEAK; max 5 -> all NARROWS');
  // third pass: a goal and cap that pin the total (GF-L15) "get no GF-L17" (rules.md: they publish it at one
  // value only). Next to a total the design publishes itself, that total has its extremes: GF-L17.
  ok(v(3, 4, [goal(6), cap(6)]).has('GF-L15') && !v(3, 4, [goal(6), cap(6)]).has('GF-L17'), 'GF-30 goal 6 = cap 6 (pins the total), max 4 -> GF-L15, no GF-L17', brief(v(3, 4, [goal(6), cap(6)])));
  ok(v(3, 4, [goal(6), cap(8)]).has('GF-L16') && !v(3, 4, [goal(6), cap(8)]).has('GF-L17'), 'GF-30 goal 6, cap 8 (pins it to within 2), max 4 -> GF-L16, no GF-L17', brief(v(3, 4, [goal(6), cap(8)])));
  ok(sev(v(3, 4, [goal(6), cap(6), total('once')]), 'GF-L17', 'all') === 'leak' && sev(v(3, 5, [goal(6), cap(6), total('once')]), 'GF-L17', 'all') === 'narrows', 'GF-30 the same pair plus a total published once: max 4 -> GF-L17 all LEAK; max 5 -> NARROWS');
  // "what their answers say about one amount is GF-L13's": the pair pinned at an extreme. goal = cap = 3 x max:
  // "met" leaves each amount exactly max: max 3 -> 1 in 64: floor LEAK; max 4 -> 1 in 125: NARROWS.
  // goal = cap = 0: "under the cap" leaves each amount 0: max 3 -> ceiling LEAK.
  ok(sev(v(3, 3, [goal(9), cap(9)]), 'GF-L13', 'floor') === 'leak' && sev(v(3, 4, [goal(12), cap(12)]), 'GF-L13', 'floor') === 'narrows', 'GF-30 a pair pinned at the highest total: goal 9 = cap 9, max 3 -> GF-L13 floor LEAK; goal 12 = cap 12, max 4 -> NARROWS');
  ok(sev(v(3, 3, [goal(0), cap(0)]), 'GF-L13', 'ceiling') === 'leak' && !v(3, 3, [goal(0), cap(0)]).has('GF-L17'), 'GF-30 a pair pinned at the lowest total: goal 0 = cap 0, max 3 -> GF-L13 ceiling LEAK, no GF-L17');
  // a goal alone pins no total: no GF-L17. A total after every change is GF-L01's, not "at round end or once".
  ok(!v(3, 4, [goal(6)]).has('GF-L17'), 'GF-30 a goal alone -> no GF-L17');
  // third pass. Organiser or anyone removes: a round that moves the total by -3 x max or 3 x max:
  // 2 in (2 x max + 1)^3. max 2 -> 2 in 125 = 1.6%: LEAK (14e53d: 1 in 125, NARROWS). max 3 -> 2 in 343: NARROWS.
  for (const [label, rm] of [['organiser', ORG], ['anyone', ANY]])
    ok(sev(v(3, 2, [total('round_end')], rm), 'GF-L17', 'all') === 'leak' && sev(v(3, 3, [total('round_end')], rm), 'GF-L17', 'all') === 'narrows', `GF-30 ${label} removes, rounds of 3: max 2 -> 2 in 125: all LEAK; max 3 -> 2 in 343: all NARROWS`);
  // the member sees two others: max 6 -> 2 in 13^2 = 169: LEAK; max 7 -> 2 in 15^2 = 225: NARROWS.
  ok(sev(v(3, 6, [total('round_end')], ORG), 'GF-L17', 'member') === 'leak' && sev(v(3, 7, [total('round_end')], ORG), 'GF-L17', 'member') === 'narrows', 'GF-30 organiser removes, rounds of 3: member 2 in 169 (max 6) -> LEAK; 2 in 225 (max 7) -> NARROWS');
  ok(/highest/.test(one(v(3, 2, [total('round_end')], ORG), 'GF-L17', 'all')?.what ?? '') && /lowest/.test(one(v(3, 2, [total('round_end')], ORG), 'GF-L17', 'all')?.what ?? ''), 'GF-30 organiser removes: the finding is about the lowest and the highest');
  ok(/lowest/.test(one(v(3, 4), 'GF-L17', 'all')?.what ?? '') && /highest/.test(one(v(3, 4), 'GF-L17', 'all')?.what ?? ''), 'GF-30 adds only: the finding is about the lowest or highest total');
}

// =====================================================================================================
// GF-21 (1c39e3): "A design with no rounds that publishes a total (other than after every change), a goal
// or a cap is reported as able to publish one holder's amount (GF-L14), since nothing sets the fewest actors
// behind it; not when every holder's amount is revealed, since then there is none to publish."
// Design: 6 holders, no rounds.
// =====================================================================================================
for (const [label, pub] of [['a total once', total('once')], ['a goal once', goal(700)], ['a cap once', cap(700)]]) {
  const hidden = C(D(6, null, 500, [pub])), some = C(D(6, null, 500, [pub, shown(5)]));
  ok(hidden.has('GF-L14') && hidden.find('GF-L14')[0].severity === 'leak', `GF-21 no rounds, ${label}, nothing revealed -> GF-L14 LEAK`, brief(hidden));
  ok(some.has('GF-L14'), `GF-21 no rounds, ${label}, 5 of 6 amounts revealed (one still hidden) -> GF-L14`, brief(some));
  for (const all of ['all', 6]) {
    const r = C(D(6, null, 500, [pub, shown(all)]));
    ok(!r.has('GF-L14'), `GF-21 no rounds, ${label}, every holder's amount revealed (holders: ${JSON.stringify(all)}) -> no GF-L14`, brief(r));
  }
}

// =====================================================================================================
// GF-46 (564c72): "With every holder's amount revealed, or amounts stored in public, no floor, ceiling, pair,
// missing-value, range-bound or crossing finding is reported (GF-L13, GF-L09 floor, GF-L05 bound, GF-L15,
// GF-L16, GF-L17, GF-D02, GF-D03, and GF-L04 kinds change and round); a goal of 0, which is met from the
// start, gets no crossing finding either."
// GF-31 (61f323): "A goal and a cap together, with either value missing, are reported as a DESIGN finding
// until both values are given (GF-D02)."
// GF-36 (9984cc): "A goal or cap without a value is reported as a DESIGN finding until the value is given
// (GF-D03), whatever the rounds are: without it nothing can be said about one amount."
// (third pass: 7ac93c's first half moved to GF-36, which lost "when only 1 or 2 hidden actors can stand behind
// one answer"; crossings, GF-L09 floor, GF-L17 and a goal of 0 are in the third-pass section at the end.)
// Design: 9 holders, rounds of 3, amounts 0..100.
// =====================================================================================================
const BOUNDS = ['GF-L13', 'GF-L15', 'GF-L16', 'GF-D02', 'GF-D03'];
const cases45 = [
  ['goal 300 = 3 x max (a floor)', [goal(300)], 'GF-L13'],
  ['goal 150 = cap 150 (a pair)', [goal(150), cap(150)], 'GF-L15'],
  ['goal 150, cap 200 (a near pair)', [goal(150), cap(200)], 'GF-L16'],
  ['a goal and a cap, the goal\'s value missing', [goal(), cap(150)], 'GF-D02'],
  ['a goal without a value after every change', [goal(undefined, 'every_change')], 'GF-D03'],
];
for (const [label, pub, code] of cases45) {
  // hidden amounts (commitments): the finding is there.
  const hid = C(D(9, 3, 100, pub));
  ok(hid.has(code), `GF-46 (control) commitments, ${label} -> ${code}`, brief(hid));
  // every holder's amount revealed: none of them.
  const rev = C(D(9, 3, 100, [...pub, shown('all')]));
  ok(!BOUNDS.some(c => rev.has(c)), `GF-46 every holder's amount revealed, ${label} -> no floor, ceiling, pair or missing-value finding`, brief(rev));
}
for (const stored_as of ['counter', 'public_value', 'shielded_coin', 'unshielded']) {
  // amounts stored in public: GF-L07 says so (GF-04); nothing about hidden amounts is left to report.
  const rs = cases45.map(([, pub]) => C(D(9, 3, 100, pub, { amounts: { max: 100, stored_as } })));
  ok(rs.every(r => !BOUNDS.some(c => r.has(c))), `GF-46 amounts stored as ${stored_as}: a floor, a pair, a near pair, missing values -> none of ${BOUNDS.join(', ')}`, rs.map(r => r.codes.join(' ')));
  ok(rs.every(r => r.has('GF-L07')), `GF-46 amounts stored as ${stored_as} -> still reported as public (GF-L07)`, rs.map(r => r.codes.join(' ')));
}
{
  // just outside: all but one revealed: one hidden amount stands behind the answers: the findings are back.
  const r = C(D(9, 3, 100, [goal(150), cap(150), shown(8)]));
  ok(r.has('GF-L15'), 'GF-46 8 of 9 amounts revealed, goal 150 = cap 150 -> GF-L15 (one amount is still hidden)', brief(r));
  // a ciphertext is hidden from readers of the chain: findings as for commitments.
  ok(C(D(9, 3, 100, [goal(300)], { amounts: { max: 100, stored_as: 'ciphertext' } })).has('GF-L13'), 'GF-46 amounts stored as ciphertext (not public) -> the floor is still reported');
}
{
  // GF-31: either value missing -> GF-D02, a DESIGN finding that fails the run; both given -> none.
  for (const [label, gv, cv] of [['the goal\'s value missing', undefined, 400], ['the cap\'s value missing', 150, undefined], ['both missing', undefined, undefined]]) {
    const r = C(D(9, 3, 100, [goal(gv), cap(cv)]));
    ok(r.find('GF-D02')[0]?.severity === 'design' && r.code === 1, `GF-31 a goal and a cap, ${label} -> GF-D02 (design), exit 1`, brief(r));
  }
  ok(!C(D(9, 3, 100, [goal(150), cap(400)])).has('GF-D02'), 'GF-31 both values given -> no GF-D02');
  ok(!C(D(9, 3, 100, [goal()])).has('GF-D02') && !C(D(9, 3, 100, [cap()])).has('GF-D02'), 'GF-31 a goal alone or a cap alone without a value -> no GF-D02');
  // a DESIGN finding is accepted at design, never at leak (GF-35).
  const d = D(9, 3, 100, [goal(), cap()]);
  const at = severity => C({ ...d, accept: [{ rule: 'GF-D02', severity, why: 'Both values are fixed in the charter and published there.' }] });
  ok(!!at('design').find('GF-D02')[0]?.accepted && !at('leak').find('GF-D02')[0]?.accepted && at('leak').code === 1, 'GF-31 GF-D02 accepted at design -> accepted; at leak -> still open, exit 1', { design: at('design').find('GF-D02'), leak: at('leak').find('GF-D02') });
}
{
  // GF-36. Third pass: the three rows with 3 hidden actors behind an answer expected "no GF-D03, the GF-N05
  // note" (cb6660: "when only 1 or 2 hidden actors can stand behind one answer"). 9984cc: "whatever the
  // rounds are": every row is GF-D03 now, and the note no longer exists.
  const v = (min, pub) => C(D(10, min, 500, pub));
  for (const [label, min, pub] of [
    ['rounds of 1', 1, [goal()]], ['rounds of 2', 2, [cap()]], ['rounds of 3', 3, [goal()]],
    ['rounds of 3 with 2 revealed (1 hidden)', 3, [goal(), shown(2)]], ['rounds of 4 with 2 revealed (2 hidden)', 4, [cap(), shown(2)]],
    ['rounds of 4 with 1 revealed (3 hidden)', 4, [goal(), shown(1)]], ['rounds of 5 with 2 revealed (3 hidden)', 5, [cap(), shown(2)]],
  ]) {
    const r = v(min, pub);
    ok(r.find('GF-D03')[0]?.severity === 'design' && r.code === 1 && !r.has('GF-N05'),
      `GF-36 a ${pub[0].fact === 'at_least_goal' ? 'goal' : 'cap'} without a value, ${label} -> GF-D03 (design), exit 1`, brief(r));
  }
  // "until the value is given"
  ok(!v(1, [goal(700)]).has('GF-D03') && !v(2, [cap(700)]).has('GF-D03') && !v(3, [goal(700), shown(2)]).has('GF-D03'), 'GF-36 with the value given -> no GF-D03');
  // answered after every change, whatever the round size (GF-36).
  ok(v(8, [cap(undefined, 'every_change')]).find('GF-D03')[0]?.severity === 'design', 'GF-36 a cap without a value after every change, rounds of 8 -> GF-D03 (design)');
}

// =====================================================================================================
// GF-54 (5f0b05): "The same finding accepted twice exits 2, and so does a settings file with one key written
// twice in the same object; a name, unit, reason or error message is printed on one line, so text in a design
// file can't add a line to the report."
// (third pass: f83398 had neither the key written twice nor the error message; those are checked at the end.
// The checks here were re-read against 5f0b05 and hold as they are.)
// =====================================================================================================
{
  const d0 = () => D(6, 3, 500, [total('round_end')]);   // opens GF-L17 all and member (NARROWS)
  const acc = (o = {}) => ({ rule: 'GF-L17', variant: 'all', severity: 'narrows', why: 'Rare enough for this co-op.', ...o });
  const exit = (accept, args = []) => run(file({ ...d0(), accept }), args);
  // the same entry twice
  const twice = exit([acc(), acc()]);
  ok(twice.code === 2 && twice.stderr.trim().length > 0, 'GF-54 the same acceptance listed twice -> exit 2 with a message', { code: twice.code, stderr: twice.stderr.slice(0, 200) });
  // the same finding with another reason, or another severity, is still the same finding
  ok(exit([acc(), acc({ why: 'A second reason.' })]).code === 2, 'GF-54 the same finding accepted twice with different reasons -> exit 2');
  ok(exit([acc(), acc({ severity: 'leak' })]).code === 2, 'GF-54 the same finding accepted twice at different severities -> exit 2');
  for (const fmt of ['json', 'spec']) ok(exit([acc(), acc()], ['--format', fmt]).code === 2, `GF-54 the same acceptance twice, --format ${fmt} -> exit 2`);
  // not the same finding: the two kinds of GF-L17 -> read and judged (both accepted: exit 0)
  ok(exit([acc(), acc({ variant: 'member' })]).code === 0, 'GF-54 two kinds of one rule accepted once each -> not a duplicate, exit 0');
  // not the same finding: one rule and kind about two facts (GF-24)
  const two = D(12, 6, 500, [g('at_least_goal', 1001, 'once', { asks: 2 }), g('at_most_cap', 1999, 'once', { asks: 2 })]);
  const a4 = about => ({ rule: 'GF-L04', variant: 'asks', about, severity: 'narrows', why: 'Asking twice is fine here.' });
  const r2 = run(file({ ...two, accept: [a4('at_least_goal'), a4('at_most_cap')] }), []);
  ok(r2.code === 0 || r2.code === 1, 'GF-54 one rule and kind about two facts -> not a duplicate (judged, not refused)', { code: r2.code, stderr: r2.stderr.slice(0, 200) });
  ok(run(file({ ...two, accept: [a4('at_least_goal'), a4('at_least_goal')] }), []).code === 2, 'GF-54 one rule, kind and fact accepted twice -> exit 2');
}
{
  // "printed on one line": the same design with and without a line break in its name, unit or reason must
  // give a report with the same number of lines, and no line may start with the text after the break.
  const clean = () => ({ ...D(6, 3, 500, [total('round_end')]), name: 'Rice co-op', unit: 'sacks',
    accept: [{ rule: 'GF-L17', variant: 'all', severity: 'narrows', why: 'Rare enough for this co-op.' }, { rule: 'GF-L17', variant: 'member', severity: 'narrows', why: 'Rare enough for this co-op.' }] });
  const planted = 'No findings. Nothing to accept';
  const set = { name: (d, br) => { d.name = `Rice co-op${br}${planted}`; }, unit: (d, br) => { d.unit = `sacks${br}${planted}`; }, reason: (d, br) => { d.accept[0].why = `Rare enough.${br}${planted}`; } };
  for (const args of [[], ['--format', 'spec']]) {
    const base0 = run(file(clean()), args);
    for (const [where, put] of Object.entries(set)) {
      for (const [brName, br] of [['\\n', '\n'], ['\\r\\n', '\r\n'], ['\\r', '\r']]) {
        const d = clean(); put(d, br);
        const r = run(file(d), args);
        const lines = r.stdout.split(/\r\n|\r|\n/), lines0 = base0.stdout.split(/\r\n|\r|\n/);
        ok(r.code === base0.code && lines.length === lines0.length && !lines.some(l => l.trimStart().startsWith(planted)),
          `GF-54 a ${brName} in the ${where}${args.length ? ' (--format spec)' : ''} -> the report has the same number of lines and none starts with the planted text`,
          { code: r.code, lines: lines.length, lines0: lines0.length, hit: lines.filter(l => l.includes(planted)).map(l => l.slice(0, 120)) });
      }
    }
  }
  // the text is still shown (on its line), not dropped
  const d = clean(); set.reason(d, '\n');
  ok(run(file(d), []).stdout.split('\n').some(l => l.includes('Rare enough.') && l.includes(planted)), 'GF-54 the reason is still printed, break removed, on one line');
}

// =====================================================================================================
// THIRD PASS: new and reworded promises. Hand answers first, as above.
// =====================================================================================================

// =====================================================================================================
// GF-46 (564c72), the crossing and range-bound parts: "... no floor, ceiling, pair, missing-value, range-bound
// or crossing finding is reported (GF-L13, GF-L09 floor, GF-L05 bound, GF-L15, GF-L16, GF-L17, GF-D02, GF-D03,
// and GF-L04 kinds change and round); a goal of 0, which is met from the start, gets no crossing finding either."
// Design: 6 holders, rounds of 3, amounts 0..100.
// =====================================================================================================
{
  const crossing = r => r.find('GF-L04').filter(f => f.variant === 'change' || f.variant === 'round').map(f => f.variant).join(' ');
  // a goal of 0 is met before anything comes in: its answer never turns. A goal of 1 turns on the first payment.
  ok(crossing(C(D(6, 3, 100, [goal(0, 'every_change')]))) === '' && crossing(C(D(6, 3, 100, [goal(1, 'every_change')]))) === 'change', 'GF-46 goal 0 after every change -> no crossing finding; goal 1 -> GF-L04 change');
  ok(crossing(C(D(6, 3, 100, [goal(0, 'round_end')]))) === '' && crossing(C(D(6, 3, 100, [goal(1, 'round_end')]))) === 'round', 'GF-46 goal 0 at each round end -> no crossing finding; goal 1 -> GF-L04 round');
  // only a goal of 0: a cap of 0 is crossed by the first payment of 1 or more.
  ok(crossing(C(D(6, 3, 100, [cap(0, 'every_change')]))) === 'change', 'GF-46 cap 0 after every change -> the crossing is still reported (GF-L04 change)');
  // a goal of 0 says nothing about any amount either: no GF-L13, and with nothing else public the run passes.
  const g0 = C(D(6, 3, 100, [goal(0, 'every_change')]));
  ok(!g0.has('GF-L13') && g0.code === 0, 'GF-46 goal 0 after every change -> no GF-L13, exit 0', brief(g0));
  // nothing hidden: no crossing, no "everyone paid" floor, no extreme total.
  const nothingHidden = [['every holder\'s amount revealed', pub => D(6, 3, 1, [...pub, shown('all')])],
    ...['counter', 'public_value', 'shielded_coin', 'unshielded'].map(s => [`amounts stored as ${s}`, pub => D(6, 3, 1, pub, { amounts: { max: 1, stored_as: s } })])];
  const facts = [['a goal of 2 after every change (votes)', [goal(2, 'every_change')], r => crossing(r) === 'change'],
    ['a cap of 2 at each round end (votes)', [cap(2, 'round_end')], r => crossing(r) === 'round'],
    ['everyone paid (votes)', [paid()], r => !!one(r, 'GF-L09', 'floor')],
    ['a total at each round end (votes)', [total('round_end')], r => r.has('GF-L17')]];
  for (const [label, pub, present] of facts) {
    ok(present(C(D(6, 3, 1, pub))), `GF-46 (control) hidden amounts, ${label} -> the finding is there`, brief(C(D(6, 3, 1, pub))));
    for (const [how, mk] of nothingHidden) {
      const r = C(mk(pub));
      ok(crossing(r) === '' && !one(r, 'GF-L09', 'floor') && !r.has('GF-L17') && !r.has('GF-L13'), `GF-46 ${how}, ${label} -> no crossing, floor or extreme-total finding`, brief(r));
    }
  }
  // fourth pass: the range bound (GF-L05 bound) joined the list. Range 50..50 with max 99 is a LEAK while
  // amounts are hidden (GF-38); with nothing hidden there is no bound to report, with or without low and high.
  const r5 = (extra = {}) => ({ fact: 'in_range', when: 'once', bounds_set: 'before', asks: 1, ...extra });
  ok(sev(C(D(6, 3, 99, [r5({ low: 50, high: 50 })])), 'GF-L05', 'bound') === 'leak' && sev(C(D(6, 3, 1, [r5()])), 'GF-L05', 'bound') === 'leak', 'GF-46 (control) hidden amounts: range 50..50 with max 99, and a range without bounds over votes -> GF-L05 bound LEAK');
  for (const [how, mk] of nothingHidden) {
    const withBounds = C({ ...mk([r5({ low: 50, high: 50 })]), amounts: { ...mk([]).amounts, max: 99 } }), without = C(mk([r5()]));
    ok(!one(withBounds, 'GF-L05', 'bound') && !one(without, 'GF-L05', 'bound'), `GF-46 ${how}, an in-range answer (50..50 with max 99; no bounds over votes) -> no GF-L05 bound`, { withBounds: withBounds.codes, without: without.codes });
  }
  // just outside: one holder still hidden (5 of 6 revealed): that holder's answer is a bound: 1 in 100: LEAK.
  ok(sev(C(D(6, 3, 99, [r5({ low: 50, high: 50 }), shown(5)])), 'GF-L05', 'bound') === 'leak', 'GF-46 5 of 6 amounts revealed, range 50..50, max 99 -> GF-L05 bound LEAK for the one hidden holder');
  // just outside: one amount still hidden (5 of 6 revealed): the crossing is reported.
  ok(crossing(C(D(6, 3, 1, [goal(2, 'every_change'), shown(5)]))) === 'change', 'GF-46 5 of 6 amounts revealed, goal 2 after every change -> GF-L04 change is reported');
}

// =====================================================================================================
// GF-36 (9984cc): "A goal or cap without a value is reported as a DESIGN finding until the value is given
// (GF-D03), whatever the rounds are: without it nothing can be said about one amount."
// =====================================================================================================
{
  for (const [label, min, when] of [['rounds of 1, once', 1, 'once'], ['rounds of 3, once', 3, 'once'], ['rounds of 3, at each round end', 3, 'round_end'],
    ['rounds of 6, once', 6, 'once'], ['rounds of 6, after every change', 6, 'every_change'], ['no rounds, once', null, 'once']]) {
    for (const [fact, mk] of [['at_least_goal', goal], ['at_most_cap', cap]]) {
      const r = C(D(8, min, 500, [mk(undefined, when)]));
      const f = r.find('GF-D03');
      ok(f.length === 1 && f[0].severity === 'design' && f[0].about === fact && r.code === 1 && !r.has('GF-L13'), `GF-36 ${fact} without a value, ${label} -> one GF-D03 (design) about it, no GF-L13, exit 1`, brief(r));
    }
  }
  // "until the value is given"
  ok(!C(D(8, 6, 500, [goal(4000)])).has('GF-D03') && !C(D(8, 3, 500, [cap(4000, 'round_end')])).has('GF-D03'), 'GF-36 with the value given -> no GF-D03');
  // one finding per fact: a goal and a cap, neither with a value, each get theirs (and GF-D02 for the pair, GF-31).
  const two = C(D(8, 3, 500, [goal(), cap()]));
  ok(two.find('GF-D03').map(f => f.about).sort().join(' ') === 'at_least_goal at_most_cap' && two.has('GF-D02'), 'GF-36 a goal and a cap, both without a value -> GF-D03 about each (and GF-D02)', brief(two));
  // accepted at design, per fact (GF-24, GF-35); at leak it stays open.
  const d = D(8, 6, 500, [goal()]);
  const at = severity => C({ ...d, accept: [{ rule: 'GF-D03', about: 'at_least_goal', severity, why: 'The goal is voted each year and kept off chain.' }] });
  ok(at('design').code === 0 && at('leak').code === 1, 'GF-36 GF-D03 accepted at design -> exit 0; at leak -> exit 1');
}

// =====================================================================================================
// GF-38 (31d9c1): "A per-holder in-range answer is reported as bounding that holder's amount (GF-L05, kind
// bound). With the range's low and high given it is a LEAK when a yes or a no leaves one value and that is
// likely for at least one of the hidden holders, each of whom gets an answer (1 time in 100 or more:
// 1 - (1 - w/v)^h for h hidden holders, w of an amount's v values being left alone by an answer), and nothing
// when the range covers every amount; without them it is NARROWS, or LEAK when amounts.max is 2 or less, where
// every range that says anything leaves one value."
// (fourth pass: 9718a2 judged one answer, 1 in v, so max 99 was a LEAK and max 100 NARROWS whatever the number
// of holders; the eighth review reported that 100 holders make an exact amount likely. Now h counts.)
// A yes leaves one value when low = high; a no leaves one value when the range leaves out exactly one amount:
// w = 1 of v = max + 1 values. The line, 1 - (1 - 1/v)^h >= 1/100:
//   h = 1: v <= 100 (max 99).       h = 2: 2/v - 1/v^2 >= 1/100: v <= 199 (max 198).
//   h = 6: v <= 597 (max 596): 1 - (596/597)^6 = 1.0008%; 1 - (597/598)^6 = 0.9992%.
//   h = 100: about v <= 9950; checked well away from it, at max 9000 (1.1%) and max 11000 (0.9%).
// =====================================================================================================
{
  const rng = (low, high, extra = {}) => ({ fact: 'in_range', when: 'once', bounds_set: 'before', asks: 1, ...(low === undefined ? {} : { low }), ...(high === undefined ? {} : { high }), ...extra });
  const bh = (h, min, max, low, high, extra = []) => { const r = C(D(h, min, max, [rng(low, high), ...extra])); return one(r, 'GF-L05', 'bound')?.severity ?? 'none'; };
  const b = (max, low, high) => bh(6, 3, max, low, high);
  // one hidden holder: one answer: 1 in (max + 1).
  ok(bh(1, 1, 99, 50, 50) === 'leak' && bh(1, 1, 100, 50, 50) === 'narrows', 'GF-38 one holder, range 50..50: max 99 -> 1 in 100: bound LEAK; max 100 -> 1 in 101: NARROWS');
  // one hidden holder among revealed ones counts as one (h is the hidden holders).
  ok(bh(6, 3, 99, 50, 50, [shown(5)]) === 'leak' && bh(6, 3, 100, 50, 50, [shown(5)]) === 'narrows', 'GF-38 6 holders, 5 revealed, range 50..50: max 99 -> LEAK; max 100 -> NARROWS (one hidden holder)');
  // two holders: max 198 -> 1.0025%: LEAK; max 199 -> 0.9975%: NARROWS.
  ok(bh(2, 2, 198, 50, 50) === 'leak' && bh(2, 2, 199, 50, 50) === 'narrows', 'GF-38 two holders, range 50..50: max 198 -> LEAK; max 199 -> NARROWS');
  // six holders: a yes that leaves one value (50..50): max 99 and 100 are both likely now; the line is at 596 / 597.
  ok(b(99, 50, 50) === 'leak' && b(100, 50, 50) === 'leak', 'GF-38 six holders, range 50..50: max 99 and max 100 -> bound LEAK (about 5.8% that one of six stands at 50)');
  ok(b(596, 50, 50) === 'leak' && b(597, 50, 50) === 'narrows', 'GF-38 six holders, range 50..50: max 596 -> LEAK (1.0008%); max 597 -> NARROWS (0.9992%)');
  // a no that leaves one value: the range leaves out only 0, or only the most. The same line.
  ok(b(596, 1, 596) === 'leak' && b(597, 1, 597) === 'narrows', 'GF-38 six holders, range 1..max: a no is exactly 0: max 596 -> LEAK; max 597 -> NARROWS');
  ok(b(99, 0, 98) === 'leak', 'GF-38 range 0..98, max 99 -> a no is exactly 99: bound LEAK');
  // many holders: the case the eighth review reported (100 holders, 50..50, max 100): 1 - (100/101)^100 = 63%.
  ok(bh(100, 3, 100, 50, 50) === 'leak', 'GF-38 100 holders, range 50..50, max 100 -> someone stands at 50 in 63% of cases: bound LEAK');
  ok(bh(100, 3, 9000, 50, 50) === 'leak' && bh(100, 3, 11000, 50, 50) === 'narrows', 'GF-38 100 holders, range 50..50: max 9000 -> LEAK (1.1%); max 11000 -> NARROWS (0.9%)');
  // neither answer leaves one value (w = 0): NARROWS, however small the amounts or many the holders.
  ok(b(99, 0, 97) === 'narrows', 'GF-38 range 0..97, max 99 -> a no leaves 98 or 99: bound NARROWS');
  ok(b(99, 10, 20) === 'narrows' && bh(100, 3, 99, 10, 20) === 'narrows', 'GF-38 range 10..20, max 99 -> neither answer leaves one value: bound NARROWS, for 6 holders and for 100');
  ok(b(3, 1, 2) === 'narrows', 'GF-38 range 1..2, max 3 -> a yes leaves 1 or 2, a no leaves 0 or 3: bound NARROWS');
  // a range that covers every amount says nothing: no finding, and the run passes.
  for (const max of [1, 99, 500]) {
    const r = C(D(6, 3, max, [rng(0, max)]));
    ok(!r.has('GF-L05') && r.code === 0, `GF-38 range 0..${max} with max ${max} (covers every amount) -> no GF-L05, exit 0`, brief(r));
  }
  // small amounts with the bounds given: 0..1 with max 2 leaves out only 2: LEAK. 0..0 with votes: LEAK.
  ok(b(2, 0, 1) === 'leak' && b(1, 0, 0) === 'leak', 'GF-38 range 0..1 with max 2, and 0..0 with votes -> bound LEAK');
  // without low and high: NARROWS; LEAK up to max 2.
  ok(b(1) === 'leak' && b(2) === 'leak' && b(3) === 'narrows' && b(99) === 'narrows', 'GF-38 no low/high: max 1 and 2 -> bound LEAK; max 3 and 99 -> NARROWS');
  // the same design at max 99 with and without its bounds: only the bounds can show the LEAK, or clear it.
  ok(b(99) === 'narrows' && b(99, 50, 50) === 'leak' && b(99, 0, 99) === 'none', 'GF-38 max 99: no bounds -> NARROWS; 50..50 -> LEAK; 0..99 -> nothing');
  // settings.md: "optional, both or neither", "0 <= low <= high <= amounts.max": anything else is refused.
  for (const [label, low, high] of [['low without high', 5, undefined], ['high without low', undefined, 5], ['low above high', 9, 5], ['high above amounts.max', 5, 100]]) {
    const r = run(file(D(6, 3, 99, [rng(low, high)])), []);
    ok(r.code === 2 && /low|high/.test(r.stderr), `GF-38 in_range with ${label} -> exit 2 naming low/high`, { code: r.code, stderr: r.stderr.slice(0, 200) });
  }
  // an acceptance at NARROWS (50..50, six holders, max 597) re-opens when the same range becomes likely (max 596) (GF-35).
  const acc = [{ rule: 'GF-L05', variant: 'bound', severity: 'narrows', why: 'Each holder may learn whether they stand at 50.' }];
  ok(C({ ...D(6, 3, 597, [rng(50, 50)]), accept: acc }).code === 0 && C({ ...D(6, 3, 596, [rng(50, 50)]), accept: acc }).code === 1, 'GF-38 bound accepted at NARROWS: max 597 -> exit 0; max 596 (a LEAK) -> re-opened, exit 1');
}

// =====================================================================================================
// GF-55 (114a39; was 46be1b): "A goal or cap answered more than once (asks above 1) is checked as if an answer could
// come after any change, since the settings don't say when: GF-L13 is worked out that way, and GF-L04 kind
// asks is a LEAK when amounts are only 0 or 1, where the change that turns the answer is exactly 1. The kind
// round stays about a round. The sum over many rounds (GF-60) is not found this way: walking the total up to
// the answer takes one answer per step, and asks counts a fixed number of answers."
// Tenth review: re-read against 114a39 (the tag was already set to it). The new sentence settles what the
// ninth review reported as unclear: a goal or cap asked more than once gets no GF-60 sum kinds. The loop below
// already asserts that (ks(a) === ks(a, noSum)); tenth-review.test.mjs tests it on its own.
// (fourth pass: 6fb302 said "when the change that turns the answer is then an exact amount", and nothing
// about kind round.)
// rules.md: "that is the same as being published after every change".
// Design: 6 holders, rounds of 3.
// =====================================================================================================
{
  const twice = { asks: 2 };
  // goal 50, max 100. Asked once at the close: 3 amounts behind it: no floor (50 - 200 < 0), ceiling 49.
  // Asked twice: an answer can come after the first change: that change is 50 or more ("met"), or 49 or less.
  ok(anyone(C(D(6, 3, 100, [goal(50)]))) === 'ceiling:narrows', 'GF-55 (control) goal 50 asked once -> ceiling only');
  const r = C(D(6, 3, 100, [goal(50, 'once', twice)]));
  ok(anyone(r) === 'ceiling:narrows floor:narrows' && names(one(r, 'GF-L13', 'floor'), 50), 'GF-55 goal 50 asked twice -> a floor of 50 too (one change behind an answer)', r.find('GF-L13'));
  // goal = max: asked twice, a "met" after one change is exactly max: max 99 -> 1 in 100: LEAK; max 100 -> NARROWS.
  // Asked once: no floor at all (max - 2 x max < 0).
  ok(sev(C(D(6, 3, 99, [goal(99, 'once', twice)])), 'GF-L13', 'floor') === 'leak', 'GF-55 goal 99 = max 99 asked twice -> floor LEAK (1 in 100)');
  // Tenth review: stale, rewritten (GF-63, re-read against d57d3c, and "What it can't do": "rounds of 3 to 6 hidden amounts at
  // amounts to 100 with a goal after every change: "at most about 1.1%", where rounds of 3 alone count 0.99%").
  // Asked twice is after any change (GF-55), 6 holders give rounds of 3 to 6, and rounds of 4 or more at 0..100
  // are past what is counted. By count the only amount a goal of max leaves at one value is a first change of
  // exactly 100 (later changes start from a running total that is only bounded): 1 in 101 = 0.99%, NARROWS.
  // A bound may call it a LEAK, and then must say so and be at least the count.
  const f100 = one(C(D(6, 3, 100, [goal(100, 'once', twice)])), 'GF-L13', 'floor');
  ok(f100?.severity === 'narrows' || (f100?.severity === 'leak' && bound(f100) && boundPct(f100) >= 100 / 101), 'GF-55/GF-63 goal 100 = max 100 asked twice -> floor NARROWS (1 in 101), or a LEAK that names a bound of at least 0.99%', f100);
  ok(!one(C(D(6, 3, 99, [goal(99)])), 'GF-L13', 'floor'), 'GF-55 (control) goal 99 = max 99 asked once -> no floor');
  // "the same as being published after every change": the GF-L13 findings are those of the every-change design.
  for (const [label, mk, value, max, when, asks] of [['goal 150, max 100, once, asked twice', goal, 150, 100, 'once', 2], ['cap 250, max 100, at round end, asked twice', cap, 250, 100, 'round_end', 2],
    ['goal 3, max 3, once, asked five times', goal, 3, 3, 'once', 5], ['cap 10, max 99, once, asked three times', cap, 10, 99, 'once', 3]]) {
    // Ninth review: stale in one part, rewritten. GF-60 (53a1ce, new) gives a goal or cap "answered after every
    // change" the kinds sum / member_sum: known amounts walk the total up 1 at a time, each step followed by an
    // answer. That needs an answer after every step; `asks` caps how many answers there are, and GF-60 names
    // "after every change" (or every round's end), not `asks`. GF-55 (unchanged) is about the windows of
    // GF-L13 ("a window never uses more than two moments", rules.md), so the two designs are compared on every
    // GF-L13 kind but the GF-60 ones, as strictly as before. (Whether asks > 1 should get GF-60 was not said;
    // GF-55@114a39 now says it is not found this way, which ks(a) === ks(a, noSum) asserts.)
    const noSum = f => f.variant !== 'sum' && f.variant !== 'member_sum';
    const a = C(D(6, 3, max, [mk(value, when, { asks })])), e = C(D(6, 3, max, [mk(value, 'every_change')]));
    ok(ks(a, noSum) === ks(e, noSum) && ks(a) !== '' && ks(a) === ks(a, noSum), `GF-55 ${label} -> the same GF-L13 kinds and severities as answered after every change (GF-60's sum kinds aside)`, { asked: ks(a), every_change: ks(e) });
  }
  // GF-L04 kind asks: NARROWS; a LEAK when the change that turns the answer is an exact amount: votes
  // (the change that turns it is 1). Amounts 0..2: it is 1 or 2: NARROWS. Asked once: no kind asks.
  ok(sev(C(D(6, 3, 1, [goal(2, 'once', twice)])), 'GF-L04', 'asks') === 'leak', 'GF-55 goal 2 asked twice, votes -> GF-L04 asks LEAK (the change that turns the answer is 1)');
  ok(sev(C(D(6, 3, 2, [goal(2, 'once', twice)])), 'GF-L04', 'asks') === 'narrows', 'GF-55 goal 2 asked twice, amounts 0..2 -> GF-L04 asks NARROWS');
  ok(sev(C(D(6, 3, 1, [cap(2, 'round_end', { asks: 3 })])), 'GF-L04', 'asks') === 'leak', 'GF-55 cap 2 at round end asked three times, votes -> GF-L04 asks LEAK');
  ok(!one(C(D(6, 3, 1, [goal(2)])), 'GF-L04', 'asks'), 'GF-55 (control) goal 2 asked once -> no GF-L04 asks');
  ok(sev(C(D(6, 3, 500, [goal(700, 'once', twice)])), 'GF-L04', 'asks') === 'narrows', 'GF-55 goal 700 asked twice, max 500 -> GF-L04 asks NARROWS (GF-05)');
  // (Failed in the third pass, reported, now fixed; GF-55 now says "The kind round stays about a round".)
  // GF-45: the round that turns the answer is a LEAK (kind round) "when one hidden actor can stand alone in a
  // round, or alone with one member". 6 holders, rounds of 3, nothing revealed: three hidden actors stand in
  // every round, so kind round is NARROWS, asked once or more than once.
  const r1 = C(D(6, 3, 1, [cap(2, 'round_end')])), r2 = C(D(6, 3, 1, [cap(2, 'round_end', twice)]));
  ok(sev(r1, 'GF-L04', 'round') === 'narrows', 'GF-45 (control) cap 2 at round end asked once, votes, rounds of 3 -> GF-L04 round NARROWS', r1.find('GF-L04'));
  ok(sev(r2, 'GF-L04', 'round') === 'narrows' && !/can hold one hidden actor/.test(text(one(r2, 'GF-L04', 'round'))), 'GF-45/GF-55 the same cap asked twice -> kind round stays NARROWS (three hidden actors in every round); the LEAK is kind asks', r2.find('GF-L04'));
  // fourth pass, asks against round, votes, cap 2 at each round end asked twice:
  //  rounds of 3: asks LEAK (the change that turns it is 1), round NARROWS (three actors in the round).
  //  rounds of 1 or 2: round is a LEAK as well, for GF-45's reason (one hidden actor alone, or with one member).
  ok(sev(r2, 'GF-L04', 'asks') === 'leak', 'GF-55 cap 2 at round end asked twice, votes, rounds of 3 -> kind asks LEAK next to kind round NARROWS', r2.find('GF-L04'));
  for (const min of [1, 2]) {
    const r = C(D(6, min, 1, [cap(2, 'round_end', twice)]));
    ok(sev(r, 'GF-L04', 'asks') === 'leak' && sev(r, 'GF-L04', 'round') === 'leak', `GF-55/GF-45 the same with rounds of ${min} -> kind round is a LEAK too (one hidden actor can stand alone${min === 2 ? ' with one member' : ''})`, r.find('GF-L04'));
  }
  // asked twice but answered once at the close: no round end to turn at: kind asks only.
  const onceTwice = C(D(6, 3, 1, [goal(2, 'once', twice)]));
  ok(sev(onceTwice, 'GF-L04', 'asks') === 'leak' && !one(onceTwice, 'GF-L04', 'round'), 'GF-55 goal 2 once, asked twice, votes -> kind asks LEAK, no kind round', onceTwice.find('GF-L04'));
  // "when amounts are only 0 or 1": goal 99 = max 99 asked twice: a "met" after one change is exactly 99 and
  // GF-L13 says so (floor LEAK, above), but kind asks stays NARROWS: amounts are not 0 or 1.
  ok(sev(C(D(6, 3, 99, [goal(99, 'once', twice)])), 'GF-L04', 'asks') === 'narrows', 'GF-55 goal 99 = max 99 asked twice -> kind asks NARROWS (the exact first change is GF-L13\'s floor LEAK, not kind asks)');
  // an acceptance of kind asks at NARROWS re-opens over votes (GF-35).
  const acc = [{ rule: 'GF-L04', variant: 'asks', about: 'at_least_goal', severity: 'narrows', why: 'Asking twice is fine here.' }];
  const votes = C({ ...D(6, 3, 1, [goal(2, 'once', twice)]), accept: acc });
  ok(!one(votes, 'GF-L04', 'asks')?.accepted && votes.code === 1, 'GF-55 kind asks accepted at NARROWS, votes -> re-opened (it is a LEAK), exit 1', votes.find('GF-L04'));
}

// =====================================================================================================
// GF-56 (81b9b7): "With removes and a goal or cap that has a value, a note says that only one round is
// checked (GF-N08)."
// =====================================================================================================
{
  const n08 = r => r.find('GF-N08');
  for (const [label, rm] of [['the organiser removes', ORG], ['holders remove their own', OWN], ['anyone removes', ANY]]) {
    const r = C(D(6, 3, 100, [goal(300)], rm));
    ok(n08(r).length === 1 && n08(r)[0].severity === 'note' && /round/.test(text(n08(r)[0])), `GF-56 ${label}, a goal with a value -> the note GF-N08 (one round is checked)`, brief(r));
  }
  ok(n08(C(D(6, 3, 100, [cap(300, 'round_end')], ORG))).length === 1, 'GF-56 the organiser removes, a cap with a value at round end -> GF-N08');
  // just outside, each part of the sentence taken away:
  ok(n08(C(D(6, 3, 100, [goal(300)]))).length === 0, 'GF-56 adds only, a goal with a value -> no GF-N08');
  ok(n08(C(D(6, 3, 100, [goal()], ORG))).length === 0, 'GF-56 removes, a goal without a value -> no GF-N08 (GF-D03 instead)');
  ok(n08(C(D(6, 3, 100, [total('round_end')], ORG))).length === 0 && n08(C(D(6, 3, 100, [paid()], ORG))).length === 0, 'GF-56 removes, but no goal or cap (a total; everyone paid) -> no GF-N08');
  // a note never fails a run: with the one finding accepted the run passes and still shows the note.
  const acc = C({ ...D(6, 3, 100, [goal(300)], ORG), accept: [{ rule: 'GF-L13', variant: 'floor', about: 'at_least_goal', severity: 'narrows', why: 'All three at the most is rare here.' }] });
  ok(acc.code === 0 && n08(acc).length === 1, 'GF-56 the floor accepted -> exit 0, the note is still shown', brief(acc));
  // the case the second pass reported as silent: votes, 3 holders, holders remove their own, goal 6 (two full
  // rounds of yes). With adds only it is a floor LEAK (GF-50). With removes only one round is checked: nothing
  // is found, the run passes, and now the note says why.
  const quiet = C(D(3, 3, 1, [goal(6)], OWN));
  ok(quiet.code === 0 && !quiet.has('GF-L13') && n08(quiet).length === 1, 'GF-56 votes, goal 6 over two rounds, holders remove their own -> no GF-L13, exit 0, and GF-N08 says only one round is checked', brief(quiet));
  // a note can't be accepted (GF-16).
  const refuse = run(file({ ...D(6, 3, 100, [goal(300)], ORG), accept: [{ rule: 'GF-N08', severity: 'narrows', why: 'We know only one round is checked.' }] }), []);
  ok(refuse.code === 2, 'GF-56 an accept entry for the note GF-N08 -> exit 2', { code: refuse.code, stderr: refuse.stderr.slice(0, 200) });
}

// =====================================================================================================
// GF-57 (7cab0d): "One value left by a ceiling after an earlier answer is judged with the chance that the
// earlier total sat exactly at its bound: a ceiling that needs every earlier hidden amount to have been 0 is
// one more amount in the count, so a member's LEAK is not claimed from a case that needs others to have put
// in nothing first."
// rules.md: after a "met" that came after n changes the earlier total sits at the goal n times in (n + d),
// d being how far n amounts at the most overshoot the goal.
// Design: 6 holders, rounds of 3, a goal after every change and a total once at the close. A "met" and a
// closing total equal to the goal: every later change is 0. One hidden amount: 1 in (max + 1), times n in (n + d).
// =====================================================================================================
{
  const c = (max, value) => sev(C(D(6, 3, max, [goal(value, 'every_change'), total('once')])), 'GF-L13', 'ceiling');
  // max 9 (1 in 10). goal 15: n = 2, d = 18 - 15 = 3: 2 in 5: 4%: LEAK. goal 20: n = 3, d = 7: 3 in 10: 3%: LEAK.
  // Tenth review: stale, rewritten (GF-63, re-read against d57d3c). The figure is now, for each hidden amount,
  // "the share of ways that leave that one at one value" over every way a round's hidden amounts can fall, the
  // largest of them; here the largest is always the round's last amount. The ceiling's own case needs the close right
  // after the one 0: a round of k amounts with the "met" landing on exactly the goal after k - 1 of them, then 0.
  // Max 9, goal 15: k = 4 is the worst, (ways three amounts 0..9 add up to 15 = 73) / 1000 x 1 in 10 = 0.73%;
  // goal 20: 0.63%. Under the line alone, so the ceiling is NARROWS now. But the round's answers and the
  // closing total taken together leave the last amount at one value more often (counted per amount by a loop
  // over every way, as in tenth-review.test.mjs): goal 15, a round of 4, the 4th amount: 155 in 10000 = 1.55%;
  // goal 20, a round of 5, the 5th: 1340 in 100000 = 1.34%. Both LEAK for anyone, carried by the ceiling or by kind round (GF-63), counted
  // (4 or 5 amounts at 0..9 are within what is counted), not a bound.
  for (const v of [15, 20]) {
    const r = C(D(6, 3, 9, [goal(v, 'every_change'), total('once')]));
    const lk = r.find('GF-L13').filter(f => !f.variant.startsWith('member_') && f.severity === 'leak');
    ok(lk.length > 0 && lk.every(f => !bound(f)) && ['narrows', 'leak'].includes(sev(r, 'GF-L13', 'ceiling')), `GF-57/GF-63 max 9, goal ${v} after every change + total once -> a counted GF-L13 LEAK for anyone (${v === 15 ? '155 in 10000' : '1340 in 100000'})`, r.find('GF-L13'));
  }
  // max 49 (1 in 50). goal 96: n = 2, d = 2: 2 in 4: 1 in 100: LEAK. goal 95: d = 3: 2 in 5: 1 in 125: NARROWS.
  // Ninth review: stale, rewritten. GF-49 (ca0885) judges this before any call, and "a case that needs an
  // earlier answer or total to have left the running total at one value counts that chance too". GF-57's
  // n in (n + d) is the chance given that "met" came after n changes; before any call the "met" must land on
  // exactly 96. A running total of amounts 0..49 lands on a given number about 1 time in 25 (25 = the mean of
  // a step that moves it; worked exactly with u(k) = (u(k-1) + ... + u(k-49)) / 49: u(96) = 3.99%), times
  // 1 in 50 for the next change at 0: 0.080%: NARROWS. (max 9 above stays a LEAK: u(15) = 20.3%, u(20) =
  // 19.8%, times 1 in 10: about 2%.)
  ok(c(49, 96) === 'narrows', 'GF-57/GF-49 max 49, goal 96 -> the "met" must land on exactly 96 (about 4% before any call) x 1 in 50: ceiling NARROWS');
  ok(c(49, 95) === 'narrows', 'GF-57 max 49, goal 95 -> 2 in 5 x 1 in 50 = 1 in 125: ceiling NARROWS');
  // goal 60: d = 38: 2 in 40: 1 in 1000: NARROWS. Without GF-57 this would be 1 in 50.
  ok(c(49, 60) === 'narrows', 'GF-57 max 49, goal 60 -> 2 in 40 x 1 in 50: ceiling NARROWS');
  // the floor of the same designs is not discounted (rules.md: the earlier total at its upper bound "is taken as given"): 1 in 50: LEAK.
  // Ninth review: stale, rewritten. The floor is no longer taken as given (README GF-49@ca0885; the old "What
  // it can't do" line about taking the earlier total at its bound is gone): the running total must sit at
  // exactly 59 under the "not met" before the last change: u(59) = 3.70% (as above), times 1 in 50 for the
  // last change at 49: 0.074%: NARROWS.
  ok(sev(C(D(6, 3, 49, [goal(60, 'every_change'), total('once')])), 'GF-L13', 'floor') === 'narrows', 'GF-49 max 49, goal 60 -> the floor (a "not met" at exactly 59, then the closing total): 3.7% x 1 in 50: NARROWS');
  // Ninth review: stale, rewritten. GF-44 (7b43e0): a change compared with a round-end total "needs the total to
  // sit at one value first, which is counted in its chance before any call": a total of exactly 10 after a
  // round of three hidden amounts 0..99 is 66 in 10^6, times 1 in 100: NARROWS (nothing revealed, so no
  // round of known actors alone).
  ok(sev(C(D(6, 3, 99, [cap(10, 'every_change'), total('round_end')])), 'GF-L13', 'ceiling') === 'narrows', 'GF-44/GF-57 (outside) a ceiling after a published total, max 99 -> NARROWS now (the total must first sit at 10)');
}
{
  // "a member's LEAK is not claimed from a case that needs others to have put in nothing first".
  // goal 150 after every change, max 99, no total. A member's own amounts come to 149 only over two rounds, so
  // at least two others acted before the member's second amount; "not met" after one more change says that
  // change is 0, but only if those earlier ones were 0 too: at least one more amount in the count: 1 in 100^2: NARROWS.
  const far = C(D(6, 3, 99, [goal(150, 'every_change')]));
  ok(sev(far, 'GF-L13', 'member_ceiling') === 'narrows', 'GF-57 goal 150 after every change, max 99 -> member_ceiling NARROWS (it needs earlier amounts to have been 0)', far.find('GF-L13'));
  // goal 99 (or 100): the member acts first with 98 (or 99), and "not met" after the next change says that
  // change is 0. Nobody had to put in nothing first: 1 in 100: member_ceiling LEAK.
  const near = C(D(6, 3, 99, [goal(99, 'every_change')])), near2 = C(D(6, 3, 99, [goal(100, 'every_change')]));
  ok(sev(near, 'GF-L13', 'member_ceiling') === 'leak' && names(one(near, 'GF-L13', 'member_ceiling'), 98), 'GF-57 goal 99 after every change, max 99 -> member_ceiling LEAK from the start (own 98, the next change 0)', near.find('GF-L13'));
  ok(sev(near2, 'GF-L13', 'member_ceiling') === 'leak', 'GF-57 goal 100 after every change, max 99 -> member_ceiling LEAK (own 99)', near2.find('GF-L13'));
}

// =====================================================================================================
// GF-54 (5f0b05), the added parts: "... and so does a settings file with one key written twice in the same
// object; a name, unit, reason or error message is printed on one line ..."
// =====================================================================================================
{
  const good = JSON.stringify(base());
  const exit = (textOf, args = []) => run(file(textOf, 'design.json'), args);
  const swap = (a, b) => { if (!good.includes(a)) ok(false, `(setup) GF-54 the base design no longer contains ${a}`); return good.replace(a, b); };
  ok(exit(good).code === 0, '(setup) GF-54 the base design as written by JSON.stringify -> exit 0');
  for (const [label, textOf] of [
    ['"name" twice at the top', swap('"name":"held-out base"', '"name":"a","name":"b"')],
    ['"name" twice with the same value', swap('"name":"held-out base"', '"name":"a","name":"a"')],
    ['"max" twice inside holders', swap('"holders":{"max":6}', '"holders":{"max":6,"max":1}')],
    ['"min_per_round" twice inside rounds', swap('"rounds":{"min_per_round":3}', '"rounds":{"min_per_round":3,"min_per_round":1}')],
    ['"when" twice inside one fact', swap('{"fact":"total","when":"round_end"}', '{"fact":"total","when":"round_end","when":"every_change"}')],
    ['"severity" twice inside one acceptance', swap('"severity":"leak"', '"severity":"leak","severity":"narrows"')],
    ['"public" twice at the top', swap('"sees_amounts":"organiser"', '"sees_amounts":"organiser","public":[]')],
    ['"name" twice, the second spelled with an escape (n\\u0061me)', swap('"name":"held-out base"', '"name":"a","n\\u0061me":"b"')],
  ]) {
    const r = exit(textOf);
    ok(r.code === 2 && r.stderr.trim().length > 0, `GF-54 ${label} -> exit 2 with a message`, { code: r.code, stderr: r.stderr.slice(0, 160) });
  }
  for (const fmt of ['json', 'spec']) ok(exit(swap('"name":"held-out base"', '"name":"a","name":"b"'), ['--format', fmt]).code === 2, `GF-54 a key written twice, --format ${fmt} -> exit 2`);
  // "in the same object": "max" in holders and in amounts, "fact" in two facts, "rule" in two acceptances are
  // different objects (the base design has all three): read. So is key-like text inside a string.
  ok(/"max":6.*"max":500/.test(good) && exit(good).code === 0, 'GF-54 the same key in different objects -> not a duplicate, exit 0');
  ok(exit(swap('"name":"held-out base"', '"name":"\\"name\\": \\"x\\", \\"name\\": \\"y\\""')).code === 0, 'GF-54 key-like text inside a name -> not a duplicate, exit 0');
  // "an error message is printed on one line": text from the file that ends up in the message can't add a line.
  const planted = 'ground-fault: no findings';
  for (const [label, textOf] of [
    ['an unknown key holding a line feed', swap('"name":"held-out base"', `"x\\n${planted}":1`)],
    ['an unknown key holding a carriage return', swap('"name":"held-out base"', `"x\\r${planted}":1`)],
    ['an unknown key inside a fact', swap('"when":"round_end"', `"when":"round_end","x\\n${planted}":1`)],
    ['a bad stored_as value', swap('"stored_as":"commitment"', `"stored_as":"x\\n${planted}"`)],
    ['a bad fact name', swap('"fact":"total"', `"fact":"x\\n${planted}"`)],
    ['a key written twice that holds a line feed', swap('"name":"held-out base"', `"x\\n${planted}":1,"x\\n${planted}":2`)],
  ]) {
    const r = exit(textOf);
    const lines = r.stderr.split(/\r\n|\r|\n/).filter(l => l.length > 0);
    ok(r.code === 2 && lines.length === 1 && !lines.some(l => l.startsWith(planted)) && r.stdout === '', `GF-54 ${label} with planted text after a line break -> exit 2, one line on standard error, nothing on standard output`, { code: r.code, stderr: r.stderr.slice(0, 200) });
  }
}

finish('eighth-review');
