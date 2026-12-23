// Held-out tests: the promises 0.2.0 added or reworded (the bounds model: goals, caps and
// "everyone paid" as floors and ceilings on one hidden amount, for anyone and for a member).
// Written from README.md and references/ alone; the checker is run as a black box. Every expected
// answer below was worked out by hand from the README's words before the checker was run, and the
// working is in the comment above the check.
// covers: GF-19@12dbc9
// covers: GF-23@dae5fc
// covers: GF-28@b985ae
// covers: GF-36@9984cc
// covers: GF-37@4464f7
// covers: GF-40@852a72
// covers: GF-41@a6616f
// covers: GF-42@d38170
// covers: GF-43@20c582
// covers: GF-44@058032
// covers: GF-45@75abe6
// covers: GF-46@564c72
// covers: GF-49@ca0885
// covers: GF-50@5c64a0
// covers: GF-53@26ce27
// covers: GF-57@7cab0d
// Ninth review (round 9): GF-42, GF-44 and GF-49 were reworded (re-read; tags now d38170, 7b43e0, ca0885). One
// value left is now judged before any call, counting the chance that an earlier answer or total first left the
// running total at one value (GF-49, GF-44), and inside one round every answer and the round-end total count
// together (GF-59). Checks written for the old measure are marked "Ninth review: stale, rewritten".
// Third pass (the eighth review again): a goal or cap without a value is always a DESIGN finding now (GF-36;
// the GF-N05 note is gone, and GF-19 and GF-46 lost their clauses about it), and a ceiling after an earlier
// answer counts the chance that the earlier total sat at its bound (GF-57). The checks those words changed
// are marked "third pass" below.
// Second pass of 0.2.0 (the eighth review re-read every check here against the new words). What changed:
//  - GF-49: one value left for a hidden amount is a LEAK only when that is likely, 1 time in 100 or more
//    (1 in (amounts.max + 1)^k for k hidden amounts), and NARROWS when it is rare. The first pass called it a
//    LEAK whenever it could happen. Every check that expected such a LEAK with amounts up to 100 or more now
//    expects NARROWS (the finding still says "exactly"), and has a twin with small amounts where the same
//    shape is likely and must be a LEAK.
//  - GF-50 / GF-43: a member's own amounts over every round count as known, so any goal or cap with a value
//    has a member_ceiling (own amounts one short of the goal, or equal to the cap, leave the others 0).
//  - GF-53: an answer is also checked against a total published later.
//  - GF-23 / GF-28: a goal above the cap is a pair too (the two checks that failed on purpose now pass).
// covers: GF-47@05f51b
// covers: GF-48@999ffc
// covers: GF-63@63ba04
// Tenth review (round 10): GF-63 added. A round's hidden amounts are counted together, and where a round can
// hold more of them than are counted (6 holders, rounds of 3: up to 6 hidden amounts, at 0..100 past four),
// "a bound that can only be high decides and the finding says so: it can call a LEAK that the count would not"
// (README "What it can't do" names this very region: "rounds of 3 to 6 hidden amounts at amounts to 100 with a
// goal after every change: "at most about 1.1%", where rounds of 3 alone count 0.99%"). Checks that assumed
// the count's NARROWS there, or a ceiling's own window as the LEAK's carrier, are marked "Tenth review: stale,
// rewritten". Re-read against d57d3c (the figure is the largest per-amount share): every count used below is the
// share of one named amount (the first change, or a round's last amount), so the numbers stand.
// Eleventh review: GF-44 (058032) and GF-63 (3e34e4) re-read; every check stands. GF-44 now says a change compared with a
// round-end total is "a LEAK when that is still likely, else NARROWS", "over every number of rounds before it": here, at
// amounts to 99, a total lands on one given number at most about 1 time in 50 (the mean step is 50) whatever the number
// of rounds, times 1 in 100: 0.02% at most, so NARROWS as before. A bound LEAK these checks allow is one from the start
// (goal 1 or 100, cap 0 or 150), never from a round after a total: goal 5000 and cap 1000000 must have none.
// Twelfth review: GF-63 (63ba04) re-read: it now points to GF-64 for what is not counted; no check
// here reads an exit code of a design with such rounds, so every check stands.
// Thirteenth review: the tags in the text now name GF-44 and GF-63 as they read today, each re-read beside its check: every
// check stands (a total of one given number is about 1 in 50 over any number of rounds, times 1 in 100: NARROWS).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { check, base, run, file, ok, finish, brief, SKILL } from './_lib.mjs';

// ---- helpers
// A design with no acceptances: h holders, rounds of at least min (null: no rounds), amounts 0..max.
const D = (h, min, max, pub, over = {}) => {
  const d = base({ holders: { max: h }, amounts: { max, stored_as: 'commitment' }, public: pub, ...over });
  delete d.accept;
  if (min === null) delete d.rounds; else d.rounds = { min_per_round: min };
  return d;
};
const g = (fact, value, when = 'once', extra = {}) => ({ fact, when, goal_set: 'before', asks: 1, ...(value === undefined ? {} : { value }), ...extra });
const goal = (value, when) => g('at_least_goal', value, when);
const cap = (value, when) => g('at_most_cap', value, when);
const total = when => ({ fact: 'total', when });
const shown = n => ({ fact: 'amount', holders: n });
const paid = (when = 'round_end', per_slot = false) => ({ fact: 'everyone_paid', when, per_slot });
// Tenth review (GF-63@63ba04): a figure that is a bound, as the finding says; boundPct reads "at most about x%".
const btext = f => `${f?.what ?? ''} ${f?.why ?? ''}`;
const bound = f => /bound that can only be high/.test(btext(f)) && /at most about/.test(btext(f)) && /can be lower/.test(btext(f));
const boundPct = f => Number((btext(f).match(/at most about ([0-9.]+)%/) ?? [])[1]);
const narrowsOrBound = (f, pct) => f?.severity === 'narrows' || (f?.severity === 'leak' && bound(f) && boundPct(f) >= pct);
// "variant:severity" of every finding of one rule, sorted; anyone() keeps the kinds anyone can read.
const ks = (r, code = 'GF-L13', keep = () => true) => r.find(code).filter(keep).map(f => `${f.variant}:${f.severity}`).sort().join(' ');
const anyone = r => ks(r, 'GF-L13', f => f.variant === 'floor' || f.variant === 'ceiling');
const one = (r, code, variant) => r.find(code).find(f => f.variant === variant);
const sev = (r, code, variant) => one(r, code, variant)?.severity;
// does the finding's text name the whole number n?
const names = (f, n) => !!f && new RegExp(`(^|[^0-9.,])${n}([^0-9]|$)`).test(`${f.what} ${f.why}`);
const open = r => r.findings.filter(f => f.severity !== 'note' && !f.accepted);
// Run a design that must be judged (exit 0 or 1). A refusal or a crash is a failure of its own, so that
// no "nothing is reported" check below can pass on an empty findings list.
const C = d => {
  const r = check(d);
  if (r.code !== 0 && r.code !== 1) ok(false, `the design was not judged (exit ${r.code}): ${d.public.map(f => f.fact + (f.value === undefined ? '' : ' ' + f.value)).join(', ')}`, r.stderr.slice(0, 300));
  return r;
};

// =====================================================================================================
// GF-19 (12dbc9): "With a goal's or cap's value, a yes/no that puts a floor under a hidden amount, or a
// ceiling tighter than amounts.max, is reported (GF-L13); a goal equal to amounts.max counts, since a "not
// met" then leaves each amount under it." (83e9a3 ended "without the value, a note asks for it": see GF-36.)
// Design: 9 holders, rounds of 3, amounts 0..100, the question answered once. The fewest hidden actors
// behind an answer is 3, so (rules.md) floor = L - 2 x 100 and ceiling = H, where "met" is total >= goal,
// "not met" total <= goal - 1, "under the cap" total <= cap, "over the cap" total >= cap + 1.
// Only the kinds anyone can read (floor, ceiling) are compared here; member kinds are GF-43's.
// =====================================================================================================
const v19 = pub => C(D(9, 3, 100, [pub]));
{
  // goal 100 = amounts.max: "not met" is total <= 99, so each amount is at most 99 < 100: a ceiling,
  // NARROWS (99 values left, not one). No floor: 100 - 200 < 0.
  const r = v19(goal(100));
  ok(anyone(r) === 'ceiling:narrows', 'GF-19 goal 100 = amounts.max -> GF-L13 ceiling NARROWS (the named case), no floor', r.find('GF-L13'));
  ok(names(one(r, 'GF-L13', 'ceiling'), 99), 'GF-19 goal 100: the ceiling finding says at most 99', one(r, 'GF-L13', 'ceiling'));
  ok(one(r, 'GF-L13', 'ceiling')?.about === 'at_least_goal', 'GF-19 the ceiling finding is about at_least_goal', one(r, 'GF-L13', 'ceiling'));
  ok(r.code === 1, 'GF-19 goal 100: the ceiling fails the run (exit 1)', brief(r));
}
{
  // goal 101: "not met" is total <= 100, each amount still 0..100: not tighter than amounts.max. Nothing.
  const r = v19(goal(101));
  ok(anyone(r) === '', 'GF-19 goal 101 (one above amounts.max) -> no floor or ceiling for anyone', r.find('GF-L13'));
}
{
  // goal 99: "not met" is total <= 98: ceiling 98, NARROWS.
  const r = v19(goal(99));
  ok(anyone(r) === 'ceiling:narrows' && names(one(r, 'GF-L13', 'ceiling'), 98), 'GF-19 goal 99 -> ceiling NARROWS, at most 98', r.find('GF-L13'));
}
{
  // cap 100: "under the cap" is total <= 100: each amount 0..100, no ceiling tighter than amounts.max.
  // "over" is total >= 101: floor 101 - 200 < 0. Nothing for anyone. (Only a GOAL equal to amounts.max counts.)
  const r = v19(cap(100));
  ok(anyone(r) === '', 'GF-19 cap 100 = amounts.max -> no floor or ceiling for anyone', r.find('GF-L13'));
}
{
  // cap 99: "under the cap" is total <= 99: ceiling 99 < 100, NARROWS.
  const r = v19(cap(99));
  ok(anyone(r) === 'ceiling:narrows' && names(one(r, 'GF-L13', 'ceiling'), 99), 'GF-19 cap 99 -> ceiling NARROWS, at most 99', r.find('GF-L13'));
}
{
  // floors: goal 200 -> 200 - 200 = 0, none. goal 201 -> floor 1, NARROWS. goal 300 -> floor 100 =
  // amounts.max, one value (GF-37). cap 199 -> over is >= 200 -> none; cap 200 -> over is >= 201 -> floor 1.
  ok(anyone(v19(goal(200))) === '', 'GF-19 goal 200 = (3-1) x 100 -> no floor, no ceiling for anyone');
  const r201 = v19(goal(201));
  ok(anyone(r201) === 'floor:narrows' && names(one(r201, 'GF-L13', 'floor'), 1), 'GF-19 goal 201 -> floor 1, NARROWS', r201.find('GF-L13'));
  // goal 300: was "LEAK". GF-37 (14fe20): "reported as exact (GF-L13): a LEAK when that is likely (GF-49),
  // NARROWS when it is rare". 3 hidden amounts, 101 values each: 1 in 101^3. Rare: NARROWS, still "exactly".
  const r300 = v19(goal(300));
  ok(anyone(r300) === 'floor:narrows' && /exactly 100\b/.test(one(r300, 'GF-L13', 'floor')?.what ?? ''), 'GF-19/GF-37 goal 300 = 3 x 100 -> floor at amounts.max, reported as exactly 100; 1 in 101^3 is rare: NARROWS', r300.find('GF-L13'));
  // the same shape on both sides of 1 in 100: max 3, goal 9 -> 1 in 4^3 = 64: LEAK. max 4, goal 12 -> 1 in 125: NARROWS.
  ok(anyone(C(D(9, 3, 3, [goal(9)]))) === 'floor:leak', 'GF-37/GF-49 goal 9 = 3 x 3, rounds of 3, max 3 -> exactly 3 each, 1 in 64: floor LEAK');
  ok(anyone(C(D(9, 3, 4, [goal(12)]))) === 'floor:narrows', 'GF-37/GF-49 goal 12 = 3 x 4, rounds of 3, max 4 -> exactly 4 each, 1 in 125: floor NARROWS');
  ok(anyone(v19(cap(199))) === '', 'GF-19 cap 199 -> "over" is 200 or more -> no floor; no ceiling');
  ok(anyone(v19(cap(200))) === 'floor:narrows', 'GF-19 cap 200 -> "over" is 201 or more -> floor 1, NARROWS');
}
for (const fact of ['at_least_goal', 'at_most_cap']) {
  // third pass. Was: without the value a note (GF-N05) and exit 0, since 3 hidden actors stand behind the
  // answer. GF-36 (9984cc): "A goal or cap without a value is reported as a DESIGN finding until the value is
  // given (GF-D03), whatever the rounds are: without it nothing can be said about one amount."
  const r = v19(g(fact));
  ok(r.find('GF-D03')[0]?.severity === 'design' && r.find('GF-D03')[0]?.about === fact && !r.has('GF-L13') && !r.has('GF-N05') && r.code === 1, `GF-19/GF-36 ${fact} without a value, rounds of 3 -> GF-D03 (design), no GF-L13, no note in its place, exit 1`, brief(r));
}

// =====================================================================================================
// GF-40 (852a72): "A goal and a cap that pin the total are checked as a total published as often as both
// are answered, also when the design publishes a total of its own less often: answered after every change
// they are reported as GF-L01, with or without that total."
// Design: 8 holders, rounds of 3, amounts 0..500. Goal 700 and cap 700: two yes answers say the total is
// exactly 700 (GF-L15).
// =====================================================================================================
const v39 = (pub, min = 3, over = {}) => C(D(8, min, 500, pub, over));
{
  // both answered after every change, no total in the design: the pair is a total after every change -> GF-L01.
  const r = v39([goal(700, 'every_change'), cap(700, 'every_change')]);
  ok(r.has('GF-L15') && r.has('GF-L01'), 'GF-40 goal = cap, both after every change, no total -> GF-L15 and GF-L01', brief(r));
  ok(r.find('GF-L01')[0]?.severity === 'leak' && r.code === 1, 'GF-40 that GF-L01 is a LEAK and the run fails', brief(r));
}
for (const when of ['round_end', 'once']) {
  // the 0.1.0 gap: the design's own total is published less often. "with or without that total" -> GF-L01.
  const r = v39([goal(700, 'every_change'), cap(700, 'every_change'), total(when)]);
  ok(r.has('GF-L01') && r.find('GF-L01')[0].severity === 'leak', `GF-40 goal = cap after every change, plus a total ${when} -> still GF-L01 LEAK`, brief(r));
}
{
  // goal 700, cap 900: 200 apart, less than amounts.max 500 -> they pin the total to within the gap
  // (GF-L16), "checked as a total the same way" (rules.md) -> after every change: GF-L01.
  const r = v39([goal(700, 'every_change'), cap(900, 'every_change'), total('round_end')]);
  ok(r.has('GF-L16') && r.has('GF-L01'), 'GF-40 goal 700, cap 900 (gap 200 < max 500) after every change -> GF-L16 and GF-L01', brief(r));
}
{
  // just outside: goal 700, cap 1200 are exactly amounts.max apart: no GF-L15, no GF-L16, the pair does
  // not pin the total, and the design's own total is only at round end (rounds of 3) -> no GF-L01.
  const r = v39([goal(700, 'every_change'), cap(1200, 'every_change'), total('round_end')]);
  ok(!r.has('GF-L15') && !r.has('GF-L16') && !r.has('GF-L01'), 'GF-40 goal 700, cap 1200 (gap = max) after every change -> no GF-L15/L16 and no GF-L01', brief(r));
}
{
  // "as often as both are answered": the goal after every change but the cap only at round end -> both
  // are answered together only at round end -> the pair is a round-end total -> GF-L15, but not GF-L01.
  const r = v39([goal(700, 'every_change'), cap(700, 'round_end'), total('round_end')]);
  ok(r.has('GF-L15') && !r.has('GF-L01'), 'GF-40 goal after every change, cap = goal at round end -> GF-L15, no GF-L01 (both answered only at round end)', brief(r));
}
{
  // the cap after every change but the goal once: both are answered together once -> no GF-L01.
  const r = v39([goal(700, 'once'), cap(700, 'every_change')]);
  ok(r.has('GF-L15') && !r.has('GF-L01'), 'GF-40 goal once, cap = goal after every change -> GF-L15, no GF-L01', brief(r));
}
{
  // both at round end, the design's total once, rounds of 3: a round-end total over 3 hidden actors pins
  // no single amount (GF-02) and is not after every change -> none of GF-L01, L02, L03, L11.
  const r = v39([goal(700, 'round_end'), cap(700, 'round_end'), total('once')]);
  ok(r.has('GF-L15') && !r.has('GF-L01') && !r.has('GF-L02') && !r.has('GF-L03') && !r.has('GF-L11'),
    'GF-40 goal = cap at round end, total once, rounds of 3 -> GF-L15 only: no GF-L01, L02, L03 or L11', brief(r));
}
{
  // one fact alone never pins the total: a goal after every change next to a round-end total is not GF-L01.
  const r = v39([goal(700, 'every_change'), total('round_end')]);
  ok(!r.has('GF-L01') && !r.has('GF-L15') && !r.has('GF-L16'), 'GF-40 a goal alone after every change, total at round end -> no GF-L01', brief(r));
}
{
  // no rounds at all: the pair after every change is still a total after every change -> GF-L01.
  const r = v39([goal(700, 'every_change'), cap(700, 'every_change')], null);
  ok(r.has('GF-L01'), 'GF-40 goal = cap after every change, no rounds -> GF-L01', brief(r));
}
{
  // adds and removes (one circuit, the organiser removes): each net change is still the difference of two totals.
  const r = v39([goal(700, 'every_change'), cap(700, 'every_change'), total('round_end')], 3,
    { operations: ['add', 'remove'], circuits: 'one', remove_rule: { who: 'organiser' } });
  ok(r.has('GF-L01'), 'GF-40 goal = cap after every change, with removes, total at round end -> GF-L01', brief(r));
}

// ---- GF-40 / GF-28 / GF-23: a goal ABOVE the cap. The first pass of 0.2.0 missed these (two checks here
// failed on purpose and were reported). GF-28 (b985ae) says "in either order (with the cap below the goal
// the two answers are "not met" and "over the cap")", and GF-23 (dae5fc) "and so is a cap two below the goal,
// where a "not met" and an "over the cap" leave one total". "not met" is total <= goal - 1, "over the cap" is
// total >= cap + 1.
// Design: 10 holders, rounds of 5, amounts 0..500.
{
  // control, goal below cap: goal 1400, cap 1500, 100 apart -> two yes answers: 1400..1500 -> GF-L16.
  const lo = C(D(10, 5, 500, [goal(1400), cap(1500)]));
  ok(lo.has('GF-L16'), 'GF-28 (control) goal 1400, cap 1500, 100 apart -> GF-L16', brief(lo));
  // the mirror: goal 1500, cap 1400, also 100 apart: "not met" and "over the cap" together say the total
  // is 1401..1499. More than one total, so GF-L16 and not GF-L15.
  const hi = C(D(10, 5, 500, [goal(1500), cap(1400)]));
  ok(hi.has('GF-L16') && !hi.has('GF-L15'), 'GF-28 goal 1500 ABOVE cap 1400, 100 apart (two "no" answers pin the total to 1401..1499) -> GF-L16', brief(hi));
  // far outside: goal 2100 above cap 1400, 700 apart (max 500): 699 totals left -> no pair finding.
  const far = C(D(10, 5, 500, [goal(2100), cap(1400)]));
  ok(!far.has('GF-L16') && !far.has('GF-L15'), 'GF-28 goal 2100 above cap 1400 (700 apart, max 500) -> no GF-L16, no GF-L15', brief(far));
}
{
  // control: goal 1500 = cap 1500 after every change -> GF-L15 and GF-L01 (GF-40).
  const eq = C(D(10, 5, 500, [goal(1500, 'every_change'), cap(1500, 'every_change')]));
  ok(eq.has('GF-L01'), 'GF-40 (control) goal 1500 = cap 1500 after every change, rounds of 5 -> GF-L01', brief(eq));
  // goal 1502, cap 1500, the cap two below the goal, after every change: "not met" and "over the cap"
  // together say the total is exactly 1501 -> GF-L15 (GF-23); a pair that pins the total, answered after
  // every change -> GF-L01 (GF-40).
  const x = C(D(10, 5, 500, [goal(1502, 'every_change'), cap(1500, 'every_change')]));
  ok(x.has('GF-L01') && x.has('GF-L15'), 'GF-23/GF-40 goal 1502 ABOVE cap 1500 after every change (two "no" answers: the total is exactly 1501) -> GF-L15 and GF-L01', brief(x));
  // goal 1501, cap 1500: "not met" (<= 1500) and "under the cap" (<= 1500) are the same answer: no pair, no GF-L01.
  const same = C(D(10, 5, 500, [goal(1501, 'every_change'), cap(1500, 'every_change')]));
  ok(!same.has('GF-L15') && !same.has('GF-L16') && !same.has('GF-L01'), 'GF-23 goal 1501, cap 1500 (the same question twice) -> no GF-L15, GF-L16 or GF-L01', brief(same));
}

// =====================================================================================================
// GF-41 (107ace): "With revealed amounts behind a goal's or cap's answer, GF-L13 names the sum of those
// amounts at which the answer says most, and the hidden count is the hidden amounts alone; when that sum
// leaves each hidden amount one value it is a LEAK if that is likely (GF-49)."
// (175bfe said: a LEAK when some sum leaves one value. Now that is a LEAK only when likely.)
// Design A: 3 holders, rounds of 3, amounts 0..M, 2 amounts revealed. Behind one round's answer stand 1
// hidden amount x and a revealed sum K (0..2M); behind r rounds, r hidden amounts (the hidden holder adds
// again every round, rules.md) and K up to 2rM.
//   floor ("met" / "over" is total >= L): one round: x >= L - K; one value (M) at K = L - M, when M <= L <= 3M.
//   ceiling ("not met" / "under" is total <= H): every hidden amount is 0 at K = H. That takes one round
//    (1 hidden amount) when H <= 2M, else two or more (2 hidden amounts when H <= 4M).
//   GF-49: one value for 1 hidden amount is 1 in (M + 1): M = 99 -> 1 in 100: LEAK. M = 100 -> 1 in 101:
//    NARROWS. For 2 hidden amounts, 1 in (M + 1)^2: NARROWS for both.
// Every case is checked at M = 100 (rare: NARROWS, still exact) and at M = 99 (likely: LEAK).
// =====================================================================================================
const v40 = (fact, value, nShown = 2, h = 3, min = 3, max = 100) => C(D(h, min, max, [g(fact, value), shown(nShown)]));
const v99 = (fact, value, nShown = 2) => v40(fact, value, nShown, 3, 3, 99);
const says = (f, re) => re.test(f?.what ?? '');
{
  // M = 100, goal 250: met with K = 150 -> x is exactly 100: one value, 1 in 101: floor NARROWS, names 150.
  // not met is total <= 249: one round's revealed sum reaches only 200 (x <= 49), but over two rounds it can
  // be 249, which leaves both hidden amounts 0: the answer says most there. 1 in 101^2: ceiling NARROWS.
  const r = v40('at_least_goal', 250);
  ok(anyone(r) === 'ceiling:narrows floor:narrows', 'GF-41 goal 250, 2 of 3 revealed, max 100 -> floor (exactly 100, 1 in 101) and ceiling both NARROWS', r.find('GF-L13'));
  ok(names(one(r, 'GF-L13', 'floor'), 150) && says(one(r, 'GF-L13', 'floor'), /exactly 100\b/), 'GF-41 goal 250: the floor finding names the revealed sum 150 and says exactly 100', one(r, 'GF-L13', 'floor'));
  ok(names(one(r, 'GF-L13', 'ceiling'), 249), 'GF-41 goal 250: the ceiling finding names the revealed sum 249 (over two rounds), where the answer says most', one(r, 'GF-L13', 'ceiling'));
  // M = 99, goal 248: met with K = 149 -> x is exactly 99: 1 in 100: floor LEAK. Ceiling: K = 247 needs two rounds: NARROWS.
  const s = v99('at_least_goal', 248);
  ok(anyone(s) === 'ceiling:narrows floor:leak' && names(one(s, 'GF-L13', 'floor'), 149), 'GF-41/GF-49 goal 248, max 99 -> floor LEAK naming the revealed sum 149 (1 in 100); ceiling NARROWS (two hidden amounts)', s.find('GF-L13'));
}
{
  // goal = M: met with K = 0 -> x is M; not met (<= M - 1) with K = M - 1 -> x is 0. Both one value, one hidden amount.
  const r = v40('at_least_goal', 100);
  ok(anyone(r) === 'ceiling:narrows floor:narrows' && names(one(r, 'GF-L13', 'ceiling'), 99), 'GF-41 goal 100, max 100 -> floor (revealed sum 0) and ceiling (revealed sum 99) exact but 1 in 101: NARROWS', r.find('GF-L13'));
  const s = v99('at_least_goal', 99);
  ok(anyone(s) === 'ceiling:leak floor:leak', 'GF-41/GF-49 goal 99, max 99 -> floor LEAK (revealed sum 0) and ceiling LEAK (revealed sum 98)', s.find('GF-L13'));
  ok(names(one(s, 'GF-L13', 'ceiling'), 98), 'GF-41 goal 99, max 99: the ceiling finding names 98, one short of the goal', one(s, 'GF-L13', 'ceiling'));
}
{
  // just outside for the floor: goal M - 1 -> the highest floor is M - 1 at K = 0, never M: not one value,
  // NARROWS at any M. (the ceiling: K = M - 2 -> x is 0: LEAK at M = 99.)
  const s = v99('at_least_goal', 98);
  ok(anyone(s) === 'ceiling:leak floor:narrows' && !says(one(s, 'GF-L13', 'floor'), /exactly/), 'GF-41 goal 98, max 99 -> floor NARROWS (98 at most, never 99), ceiling LEAK', s.find('GF-L13'));
}
{
  // ceiling boundary at M = 99: goal 199 -> not met is <= 198 = 2M, K = 198 -> x is 0: LEAK, names 198.
  // goal 200 -> not met is <= 199: one round's K only reaches 198 (x <= 1); K = 199 over two rounds leaves two
  // hidden amounts 0: 1 in 100^2: NARROWS. (floors: K = 100, 101 -> x is 99: LEAK.)
  const in_ = v99('at_least_goal', 199), out = v99('at_least_goal', 200);
  ok(sev(in_, 'GF-L13', 'ceiling') === 'leak' && names(one(in_, 'GF-L13', 'ceiling'), 198), 'GF-41/GF-49 goal 199, max 99 -> ceiling LEAK when the revealed add up to 198', in_.find('GF-L13'));
  ok(sev(out, 'GF-L13', 'ceiling') === 'narrows' && sev(out, 'GF-L13', 'floor') === 'leak', 'GF-41/GF-49 goal 200, max 99 -> ceiling NARROWS (0 only over two rounds), floor still LEAK (sum 101)', out.find('GF-L13'));
  // the same boundary at M = 100 (goal 201: K = 200): one value but 1 in 101: NARROWS.
  const r = v40('at_least_goal', 201);
  ok(sev(r, 'GF-L13', 'ceiling') === 'narrows' && names(one(r, 'GF-L13', 'ceiling'), 200), 'GF-41 goal 201, max 100 -> ceiling exact at revealed sum 200, 1 in 101: NARROWS', r.find('GF-L13'));
}
{
  // caps: over is >= cap + 1, under is <= cap.
  // M = 100, cap 249: over is >= 250, K = 150 -> x is 100: floor NARROWS (1 in 101), names 150.
  const r = v40('at_most_cap', 249);
  ok(anyone(r) === 'ceiling:narrows floor:narrows' && names(one(r, 'GF-L13', 'floor'), 150), 'GF-41 cap 249, max 100 -> floor naming 150 (over the cap is 250 or more), NARROWS; ceiling NARROWS', r.find('GF-L13'));
  // M = 99, cap 247: over is >= 248, K = 149 -> x is 99: floor LEAK names 149; under (<= 247) is 0 only over two rounds: NARROWS.
  const s = v99('at_most_cap', 247);
  ok(anyone(s) === 'ceiling:narrows floor:leak' && names(one(s, 'GF-L13', 'floor'), 149), 'GF-41/GF-49 cap 247, max 99 -> floor LEAK naming 149, ceiling NARROWS', s.find('GF-L13'));
}
{
  // M = 99. cap 198 = 2M: under with K = 198 -> x is 0: ceiling LEAK. cap 199: 0 only over two rounds: NARROWS.
  ok(sev(v99('at_most_cap', 198), 'GF-L13', 'ceiling') === 'leak', 'GF-41/GF-49 cap 198, max 99 -> ceiling LEAK (revealed sum 198 leaves 0)');
  ok(sev(v99('at_most_cap', 199), 'GF-L13', 'ceiling') === 'narrows', 'GF-41/GF-49 cap 199, max 99 -> ceiling NARROWS');
  // cap 98: over is >= 99, K = 0 -> x is 99: floor LEAK. cap 97: over is >= 98 -> floor 98, not one value: NARROWS.
  ok(sev(v99('at_most_cap', 98), 'GF-L13', 'floor') === 'leak', 'GF-41/GF-49 cap 98, max 99 -> floor LEAK (over the cap is 99 or more, revealed sum 0)');
  ok(sev(v99('at_most_cap', 97), 'GF-L13', 'floor') === 'narrows', 'GF-41 cap 97, max 99 -> floor NARROWS (98 at most)');
  // M = 100: the same exact cases are 1 in 101: NARROWS.
  ok(sev(v40('at_most_cap', 200), 'GF-L13', 'ceiling') === 'narrows', 'GF-41 cap 200, max 100 -> ceiling exact (revealed sum 200) but 1 in 101: NARROWS');
  ok(sev(v40('at_most_cap', 99), 'GF-L13', 'floor') === 'narrows', 'GF-41 cap 99, max 100 -> floor exact (100) but 1 in 101: NARROWS');
}
{
  // Design B: 3 holders, rounds of 3, 1 revealed: 2 hidden amounts behind one round's answer, K is 0..M.
  //   floor = L - K - M, one value when K = L - 2M (L between 2M and 3M); ceiling 0 when K = H <= M.
  //   GF-49: 2 hidden amounts: 1 in (M + 1)^2. M = 9 -> 1 in 100: LEAK. M = 10 -> 1 in 121: NARROWS.
  // "the hidden count is the hidden amounts alone": 2, not 3.
  // M = 100, goal 150: floor at most 50 (K = 0); ceiling: 0 only over two rounds (K = 149): both NARROWS.
  const r = v40('at_least_goal', 150, 1);
  ok(anyone(r) === 'ceiling:narrows floor:narrows', 'GF-41 goal 150, 1 of 3 revealed (2 hidden), max 100 -> floor and ceiling both NARROWS for anyone', r.find('GF-L13'));
  // M = 100: goal 200 (K = 0, both hidden at 100) and goal 101 (K = 100, both 0) are exact, 1 in 101^2: NARROWS.
  ok(sev(v40('at_least_goal', 200, 1), 'GF-L13', 'floor') === 'narrows' && says(one(v40('at_least_goal', 200, 1), 'GF-L13', 'floor'), /exactly 100\b/), 'GF-41 goal 200, 2 hidden, max 100 -> floor exactly 100 each, 1 in 101^2: NARROWS');
  ok(sev(v40('at_least_goal', 101, 1), 'GF-L13', 'ceiling') === 'narrows', 'GF-41 goal 101, 2 hidden, max 100 -> ceiling exact, 1 in 101^2: NARROWS');
  // M = 9: goal 18 -> K = 0, both hidden 9: 1 in 100: floor LEAK. goal 17 -> floor 8, not one value: NARROWS.
  const b = (M, value) => v40('at_least_goal', value, 1, 3, 3, M);
  ok(sev(b(9, 18), 'GF-L13', 'floor') === 'leak', 'GF-41/GF-49 goal 18, 2 hidden, max 9 -> floor LEAK (revealed sum 0, both at 9: 1 in 100)', b(9, 18).find('GF-L13'));
  ok(sev(b(9, 17), 'GF-L13', 'floor') === 'narrows', 'GF-41 goal 17, 2 hidden, max 9 -> floor NARROWS (8, not one value)');
  // M = 10: goal 20 -> both hidden 10: 1 in 121: NARROWS.
  ok(sev(b(10, 20), 'GF-L13', 'floor') === 'narrows', 'GF-41/GF-49 goal 20, 2 hidden, max 10 -> floor exact but 1 in 121: NARROWS', b(10, 20).find('GF-L13'));
  // M = 9: goal 10 -> not met is <= 9, K = 9 -> both hidden 0: ceiling LEAK. goal 11 -> K = 10 needs two rounds (4 hidden): NARROWS.
  ok(sev(b(9, 10), 'GF-L13', 'ceiling') === 'leak', 'GF-41/GF-49 goal 10, 2 hidden, max 9 -> ceiling LEAK (revealed sum 9: 1 in 100)', b(9, 10).find('GF-L13'));
  ok(sev(b(9, 11), 'GF-L13', 'ceiling') === 'narrows', 'GF-41/GF-49 goal 11, 2 hidden, max 9 -> ceiling NARROWS');
  ok(sev(b(10, 11), 'GF-L13', 'ceiling') === 'narrows', 'GF-41/GF-49 goal 11, 2 hidden, max 10 -> ceiling exact (revealed sum 10) but 1 in 121: NARROWS');
}
{
  // The first review's gap example ("a revealed sum that lands one short of the goal"): 10 holders, rounds of
  // 3 with 2 revealed, amounts 0..1000, goal 1500. One hidden x in the smallest round: met with K = 500 -> x is
  // 1000; not met (<= 1499) with K = 1499 -> x is 0. Both named; one value each, 1 in 1001: NARROWS.
  const r = v40('at_least_goal', 1500, 2, 10, 3, 1000);
  ok(anyone(r) === 'ceiling:narrows floor:narrows', 'GF-41 goal 1500, max 1000, rounds of 3 with 2 revealed -> floor and ceiling exact, 1 in 1001: NARROWS', r.find('GF-L13'));
  ok(names(one(r, 'GF-L13', 'floor'), 500) && names(one(r, 'GF-L13', 'ceiling'), 1499), 'GF-41 the findings name the revealed sums 500 and 1499', r.find('GF-L13'));
  // the same with amounts 0..99 and goal 148: K = 49 -> x is 99; K = 147 -> x is 0. 1 in 100: both LEAK.
  const s = v40('at_least_goal', 148, 2, 10, 3, 99);
  ok(anyone(s) === 'ceiling:leak floor:leak' && names(one(s, 'GF-L13', 'floor'), 49) && names(one(s, 'GF-L13', 'ceiling'), 147), 'GF-41/GF-49 goal 148, max 99, rounds of 3 with 2 revealed -> floor and ceiling LEAK, naming 49 and 147', s.find('GF-L13'));
}

// =====================================================================================================
// GF-42 (0c4a79): ""Everyone paid" is reported as a floor under every amount behind a yes (GF-L09, kind
// floor), and as one hidden actor's 0 behind a no when that actor can stand alone behind the answer (to
// anyone), alone with one member (to that member), or when an answer earlier in the round already shows the
// others paid; a LEAK when that is likely (GF-49), NARROWS with the rare case still named. Over amounts of
// only 0 or 1 a yes is a LEAK in rounds of up to 6 hidden actors, and up to 7 to a member who paid."
// (third pass: re-read against 0c4a79; the checks below hold as they are. The rare "no" being named, and
// rounds of 7, are checked in eighth-review.)
// (91e4f1 said: LEAK when amounts are only 0 or 1, and whenever one hidden actor can stand alone or with one
// member. Now each is a LEAK only when likely: a "no" about one hidden actor is one value (0) for one hidden
// amount, 1 in (amounts.max + 1): LEAK up to amounts.max 99 (rules.md, GF-L09), NARROWS from 100.)
// Design: 6 holders, the group yes/no at round end, fresh pseudonyms per round (so no kind "who").
// =====================================================================================================
const v41 = (min, max, extra = [], when = 'round_end', over = {}) => C(D(6, min, max, [paid(when), ...extra], over));
{
  // rounds of 3, amounts 0..500: a yes says each amount is 1..500: NARROWS. 3 hidden actors, so a "no"
  // is not one actor's 0. The floor is the only GF-L09, and it fails the run.
  const r = v41(3, 500);
  ok(ks(r, 'GF-L09') === 'floor:narrows', 'GF-42 everyone paid, rounds of 3, max 500 -> exactly one GF-L09: floor NARROWS', r.find('GF-L09'));
  ok(r.code === 1 && open(r).length === 1, 'GF-42 the floor alone fails the run (exit 1, one open finding)', brief(r));
  ok(names(one(r, 'GF-L09', 'floor'), 1), 'GF-42 the floor finding says at least 1', one(r, 'GF-L09', 'floor'));
}
{
  // amounts only 0 or 1: a yes leaves each amount exactly 1. k hidden amounts: 1 in 2^k.
  // rounds of 3: 1 in 8; rounds of 5: 1 in 32; rounds of 6: 1 in 64: all likely, LEAK.
  ok(sev(v41(3, 1), 'GF-L09', 'floor') === 'leak', 'GF-42 amounts.max 1, rounds of 3 -> floor LEAK (1 in 8)');
  ok(sev(v41(5, 1), 'GF-L09', 'floor') === 'leak', 'GF-42 amounts.max 1, rounds of 5 -> floor LEAK (1 in 32)');
  ok(sev(v41(6, 1), 'GF-L09', 'floor') === 'leak', 'GF-42 amounts.max 1, rounds of 6 (the 6 hidden actors the promise names) -> floor LEAK (1 in 64)');
  // past the line: rounds of 8 (8 holders): 1 in 256 to anyone, and 1 in 2^7 = 128 to a member who knows
  // their own 1: rare either way: NARROWS, and the finding still says exactly 1.
  const r8 = C(D(8, 8, 1, [paid()]));
  ok(sev(r8, 'GF-L09', 'floor') === 'narrows' && /exactly 1\b/.test(one(r8, 'GF-L09', 'floor')?.what ?? ''), 'GF-42/GF-49 amounts.max 1, rounds of 8 -> exactly 1 each but 1 in 128 at best: floor NARROWS', r8.find('GF-L09'));
  // just outside: amounts 0..2: a yes leaves 1 or 2: NARROWS.
  ok(sev(v41(3, 2), 'GF-L09', 'floor') === 'narrows', 'GF-42 amounts.max 2, rounds of 3 -> floor NARROWS');
}
{
  // one hidden actor alone behind the answer (rounds of 1): a "no" is that actor's 0, to anyone. One value for
  // one hidden amount: amounts 0..99 -> 1 in 100: LEAK. amounts 0..100 or 0..500 -> rare: NARROWS.
  ok(sev(v41(1, 99), 'GF-L09', 'floor') === 'leak', 'GF-42/GF-49 rounds of 1 (one hidden actor alone), max 99 -> floor LEAK (a "no" is that actor\'s 0: 1 in 100)');
  ok(sev(v41(1, 100), 'GF-L09', 'floor') === 'narrows', 'GF-42/GF-49 rounds of 1, max 100 -> 1 in 101: floor NARROWS');
  ok(sev(v41(1, 500), 'GF-L09', 'floor') === 'narrows', 'GF-42/GF-49 rounds of 1, max 500 -> floor NARROWS');
  ok(/\bno\b/.test(one(v41(1, 99), 'GF-L09', 'floor')?.what ?? ''), 'GF-42 rounds of 1, max 99: the finding is about a "no"', one(v41(1, 99), 'GF-L09', 'floor'));
  // alone with one member (rounds of 2): the member paid, so a "no" is the other's 0, to that member.
  ok(sev(v41(2, 99), 'GF-L09', 'floor') === 'leak', 'GF-42/GF-49 rounds of 2 (one hidden actor with one member), max 99 -> floor LEAK');
  ok(sev(v41(2, 100), 'GF-L09', 'floor') === 'narrows', 'GF-42/GF-49 rounds of 2, max 100 -> floor NARROWS');
  ok(sev(v41(2, 500), 'GF-L09', 'floor') === 'narrows', 'GF-42/GF-49 rounds of 2, max 500 -> floor NARROWS');
}
{
  // revealed actors next to hidden ones: rounds of 3 with 2 revealed leave 1 hidden (alone);
  // rounds of 3 with 1 revealed, or 4 with 2, leave 2 hidden (one with a member);
  // rounds of 4 with 1 revealed, or 5 with 2, leave 3 hidden (a "no" is nobody's 0).
  // max 99: the first three are LEAK (1 in 100), the last two NARROWS. max 500: all NARROWS.
  for (const [min, n, want] of [[3, 2, 'leak'], [3, 1, 'leak'], [4, 2, 'leak'], [4, 1, 'narrows'], [5, 2, 'narrows']]) {
    const r = v41(min, 99, [shown(n)]);
    ok(sev(r, 'GF-L09', 'floor') === want, `GF-42/GF-49 rounds of ${min} with ${n} revealed (${min - n} hidden), max 99 -> floor ${want.toUpperCase()}`, r.find('GF-L09'));
    const big = v41(min, 500, [shown(n)]);
    ok(sev(big, 'GF-L09', 'floor') === 'narrows', `GF-42/GF-49 rounds of ${min} with ${n} revealed, max 500 -> floor NARROWS`, big.find('GF-L09'));
  }
}
{
  // published once at the close, rounds of 3: still a floor, NARROWS.
  ok(sev(v41(3, 500, [], 'once'), 'GF-L09', 'floor') === 'narrows', 'GF-42 everyone paid once at the close, rounds of 3 -> floor NARROWS');
  // per slot: GF-07's kind "who" (LEAK) and the floor are separate findings.
  // Ninth review: stale, rewritten. GF-42 (d38170): "with per_slot each slot's "not paid" is that actor's 0,
  // likely for at least one of h hidden holders as 1 - (1 - 1/(amounts.max + 1))^h". 6 holders, none revealed:
  // h = 6, max 500: 1 - (500/501)^6 = 1.19%: the floor is now a LEAK (was NARROWS). Both sides of the line are
  // in ninth-review.test.mjs.
  const r = C(D(6, 3, 500, [paid('round_end', true)]));
  ok(sev(r, 'GF-L09', 'who') === 'leak' && sev(r, 'GF-L09', 'floor') === 'leak', 'GF-42 per slot, 6 holders, max 500 -> GF-L09 who LEAK and floor LEAK (1 - (500/501)^6 = 1.19%), two findings', r.find('GF-L09'));
}
{
  // after every change the yes still comes only when everyone has paid: the floor stays NARROWS
  // (GF-07's kind "last", NARROWS, is a separate finding).
  const r = v41(3, 500, [], 'every_change');
  ok(sev(r, 'GF-L09', 'floor') === 'narrows' && sev(r, 'GF-L09', 'last') === 'narrows', 'GF-42 everyone paid after every change, rounds of 3 -> floor NARROWS (and last NARROWS)', r.find('GF-L09'));
  // no rounds: nothing sets the fewest actors (GF-21), so one hidden actor can stand alone behind the answer:
  // a "no" is that actor's 0. max 99 -> 1 in 100: LEAK. max 500 -> rare: NARROWS.
  ok(sev(v41(null, 99, [], 'once'), 'GF-L09', 'floor') === 'leak', 'GF-42/GF-49 everyone paid once, no rounds, max 99 -> one hidden actor can stand alone -> floor LEAK');
  ok(sev(v41(null, 500, [], 'once'), 'GF-L09', 'floor') === 'narrows', 'GF-42/GF-49 everyone paid once, no rounds, max 500 -> floor NARROWS');
}
{
  // The floor of 1 next to a cap (rules.md: each amount is "1 and max after a yes on everyone paid", and
  // the ceiling is H - K - (kh - 1) x a). 3 holders, rounds of 3, both at round end (GF-52 joins them).
  // cap 3: yes + "under the cap": each is at least 1 and at most 3 - 2 x 1 = 1: exactly 1, to anyone.
  //  amounts 0..10: 1 in 11^3: rare. The ceiling says exactly 1 and is NARROWS; nothing is a LEAK to anyone.
  //  amounts 0..3: 1 in 4^3 = 64: likely: a LEAK is reported.
  const c3 = C(D(3, 3, 10, [paid(), cap(3, 'round_end')]));
  ok(sev(c3, 'GF-L13', 'ceiling') === 'narrows' && /exactly 1\b/.test(one(c3, 'GF-L13', 'ceiling')?.what ?? ''), 'GF-42/GF-52 everyone paid + cap 3 over 3 actors, max 10 -> each is exactly 1: reported as exact, rare: NARROWS', c3.findings.filter(f => f.severity !== 'note'));
  const c3s = C(D(3, 3, 3, [paid(), cap(3, 'round_end')]));
  ok(sev(c3s, 'GF-L13', 'ceiling') === 'leak' || sev(c3s, 'GF-L09', 'floor') === 'leak', 'GF-42/GF-49 everyone paid + cap 3 over 3 actors, max 3 -> each is exactly 1, 1 in 64: a LEAK is reported', c3s.findings.filter(f => f.severity !== 'note'));
  // cap 4: anyone: each is 1 or 2 (4 - 2 x 1 = 2): the ceiling is NARROWS. A member who put in 2 knows the
  // other two put in exactly 1 each (4 - 2 - 1 = 1). Two hidden amounts:
  //  amounts 0..12: 1 in 13^2 = 169 (and 1 in 144 if only 1..12 is counted after the yes): rare, no LEAK.
  //  amounts 0..3: 1 in 16: a LEAK to that member.
  const c4 = C(D(3, 3, 12, [paid(), cap(4, 'round_end')]));
  ok(sev(c4, 'GF-L13', 'ceiling') === 'narrows' && names(one(c4, 'GF-L13', 'ceiling'), 2), 'GF-42 everyone paid + cap 4 over 3 actors -> ceiling for anyone NARROWS (at most 2)', c4.find('GF-L13'));
  ok(![...c4.find('GF-L13'), ...c4.find('GF-L09')].some(f => f.severity === 'leak'), 'GF-42/GF-49 everyone paid + cap 4, max 12 -> the member case (own 2, the others exactly 1) is 1 in 169: no LEAK', c4.findings.filter(f => f.severity !== 'note'));
  const c4s = C(D(3, 3, 3, [paid(), cap(4, 'round_end')]));
  ok(sev(c4s, 'GF-L13', 'member_ceiling') === 'leak' || sev(c4s, 'GF-L09', 'floor') === 'leak', 'GF-42/GF-49 everyone paid + cap 4, max 3 -> a LEAK to a member (own amount 2 leaves the others exactly 1: 1 in 16)', c4s.findings.filter(f => f.severity !== 'note'));
}
{
  // with removes "paid" is a floor on each add (What it can't do): still reported.
  const r = v41(3, 500, [], 'round_end', { operations: ['add', 'remove'], circuits: 'one', remove_rule: { who: 'organiser' } });
  ok(!!one(r, 'GF-L09', 'floor'), 'GF-42 with removes -> the floor is still reported (on each add)', r.find('GF-L09'));
}
{
  // accepting the floor at NARROWS (amounts 0..2) passes; the same acceptance over amounts of 0 or 1,
  // where the finding is a LEAK, re-opens and fails (GF-35); accepted at LEAK it passes.
  // Twelfth review: nothing but "everyone paid" is public, and each answer is about its own round. A run of rounds needs a
  // goal, a cap or a total to join them (rules.md, GF-L18), so GF-64 has nothing to say here and the floor is all there is.
  const acc = severity => [{ rule: 'GF-L09', variant: 'floor', severity, why: 'At least 1 each is fine to share.' }];
  const a = C({ ...D(6, 3, 2, [paid()]), accept: acc('narrows') });
  const b = C({ ...D(6, 3, 1, [paid()]), accept: acc('narrows') });
  const c = C({ ...D(6, 3, 1, [paid()]), accept: acc('leak') });
  ok(a.code === 0 && one(a, 'GF-L09', 'floor')?.accepted, 'GF-42 floor accepted at NARROWS, amounts 0..2 -> exit 0', brief(a));
  ok(b.code === 1 && !one(b, 'GF-L09', 'floor')?.accepted, 'GF-42 the same acceptance with amounts 0 or 1 (now a LEAK) -> re-opened, exit 1', b.find('GF-L09'));
  ok(c.code === 0, 'GF-42 floor accepted at LEAK, amounts 0 or 1 -> exit 0', brief(c));
}
{
  // README, Examples: the savings circle exits 0 "with two accepted findings (a paid month says each member
  // put in at least 1 shilling; a member whose own payments came to one shilling short of the goal and who
  // saw it missed would know nobody else paid ...) and two notes". (The first pass had one accepted finding;
  // the second is GF-50's member_ceiling: goal 150000, so own payments of 149999.)
  const r = check(JSON.parse(readFileSync(join(SKILL, 'examples', 'savings-circle.json'), 'utf8')));
  const acc = r.findings.filter(f => f.accepted).map(f => `${f.code}:${f.variant}:${f.severity}`).sort().join(' '), notes = r.findings.filter(f => f.severity === 'note');
  ok(r.code === 0 && acc === 'GF-L09:floor:narrows GF-L13:member_ceiling:narrows' && notes.length === 2 && r.findings.length === 4,
    'GF-42/GF-50 examples/savings-circle.json -> exit 0, two accepted findings (GF-L09 floor, GF-L13 member_ceiling), two notes', r.findings.map(f => [f.code, f.variant, f.severity, !!f.accepted]));
  ok(names(one(r, 'GF-L13', 'member_ceiling'), 149999), 'GF-50 the savings circle: the member_ceiling names own payments of 149999, one shilling short of the goal', one(r, 'GF-L13', 'member_ceiling'));
}

// =====================================================================================================
// GF-43 (20c582): "What a goal's or cap's answer says to a member who knows their own amounts is reported
// as a finding of its own (GF-L13, kinds member_floor and member_ceiling) when anyone reading the chain has
// no finding on that side, or when it is a LEAK for the member and not for anyone; the member's own amounts
// over every round count as known."
// (841e8b said: reported when it is more than anyone can tell, a LEAK when some own amount leaves one value.
// Now one value is a LEAK only when likely (GF-49), and the own amounts are summed over every round (GF-50).)
// Design: rounds of 4, amounts 0..M, nothing revealed, answered once. In one round a member with own amount
// m sees 3 others: each of them is at least L - m - 2M and at most H - m. Over r rounds the member's own
// amounts add up to at most rM and 3r others stand beside them.
//   member floor: highest at m = 0: L - 2M. One value (M) when m = L - 3M is 0..M: L from 3M to 4M.
//   member ceiling: every other amount is 0 when the own sum is H: one round (3 others) when H <= M, else
//    more rounds and more others. So every goal or cap with a value has a member_ceiling that says 0, unless
//    anyone already has a ceiling and the member's is no LEAK.
//   anyone (4 hidden): floor L - 3M, ceiling H.
//   GF-49 for 3 others: 1 in (M + 1)^3: M = 3 -> 1 in 64: LEAK. M = 4 -> 1 in 125, M = 100: NARROWS.
// The whole list of GF-L13 kinds is compared.
// =====================================================================================================
const v42 = (pub, h = 8, min = 4, max = 100) => C(D(h, min, max, [pub]));
const s42 = (pub, max = 3, h = 8, min = 4) => v42(pub, h, min, max);
const BOTH = 'member_ceiling:narrows member_floor:narrows';
{
  // M = 100, goal 300: member with 0 sees "met": the others are exactly 100 each: one value, 1 in 101^3: NARROWS.
  // Anyone: 300 - 300 = 0, nothing. not met is <= 299: own amounts of 299 over three rounds leave the 9 others 0: NARROWS.
  const r = v42(goal(300));
  ok(ks(r) === BOTH, 'GF-43 goal 300, rounds of 4, max 100 -> member_floor (exactly 100, rare) and member_ceiling (own 299), both NARROWS, nothing for anyone', r.find('GF-L13'));
  ok(names(one(r, 'GF-L13', 'member_floor'), 0) && one(r, 'GF-L13', 'member_floor')?.about === 'at_least_goal' && /exactly 100\b/.test(one(r, 'GF-L13', 'member_floor')?.what ?? ''),
    'GF-43 the member_floor names the member\'s own amount (0), says exactly 100, and is about at_least_goal', one(r, 'GF-L13', 'member_floor'));
  ok(names(one(r, 'GF-L13', 'member_ceiling'), 299), 'GF-43/GF-50 the member_ceiling names the own sum 299 (three rounds)', one(r, 'GF-L13', 'member_ceiling'));
  // the same shape with M = 3 (goal 9 = 3 x 3): 1 in 64: member_floor LEAK. Own 8 over three rounds, 9 others 0: NARROWS.
  ok(ks(s42(goal(9))) === 'member_ceiling:narrows member_floor:leak', 'GF-43/GF-49 goal 9, rounds of 4, max 3 -> member_floor LEAK (the other three are exactly 3: 1 in 64), member_ceiling NARROWS', s42(goal(9)).find('GF-L13'));
  // and just past the line, M = 4 (goal 12): 1 in 125: NARROWS.
  ok(ks(s42(goal(12), 4)) === BOTH, 'GF-43/GF-49 goal 12, rounds of 4, max 4 -> member_floor exact but 1 in 125: NARROWS', s42(goal(12), 4).find('GF-L13'));
}
{
  // goal 299: m = 0 -> others >= 99, never 100 (m would be -1): NARROWS. (+ the member_ceiling every goal has.)
  ok(ks(v42(goal(299))) === BOTH && !/exactly/.test(one(v42(goal(299)), 'GF-L13', 'member_floor')?.what ?? ''), 'GF-43 goal 299 -> member_floor NARROWS (99, not one value) and member_ceiling NARROWS');
  // goal 201: m = 0 -> others >= 1: NARROWS.
  ok(ks(v42(goal(201))) === BOTH, 'GF-43 goal 201 -> member_floor NARROWS (at least 1) and member_ceiling NARROWS');
  // goal 200: floor 200 - 200 = 0: none; not met is <= 199: own 199 over two rounds leaves the others 0: member_ceiling NARROWS.
  ok(ks(v42(goal(200))) === 'member_ceiling:narrows', 'GF-43 goal 200 -> member_ceiling NARROWS only');
  ok(ks(v42(goal(102))) === 'member_ceiling:narrows', 'GF-43 goal 102 -> member_ceiling NARROWS only');
  // goal 101: not met is <= 100, m = 100 -> the 3 others are 0: one value, 1 in 101^3: NARROWS. Anyone: <= 100 each, nothing.
  ok(ks(v42(goal(101))) === 'member_ceiling:narrows', 'GF-43 goal 101, max 100 -> member_ceiling (own 100, the others 0) rare: NARROWS only');
  // M = 3, goal 4: own 3, the 3 others are 0: 1 in 64: LEAK. M = 4, goal 5: 1 in 125: NARROWS.
  ok(ks(s42(goal(4))) === 'member_ceiling:leak', 'GF-43/GF-49 goal 4, max 3 -> member_ceiling LEAK only (own 3, the other three 0: 1 in 64)');
  ok(ks(s42(goal(5), 4)) === 'member_ceiling:narrows', 'GF-43/GF-49 goal 5, max 4 -> member_ceiling NARROWS only (1 in 125)');
}
{
  // caps: over is >= cap + 1, under is <= cap.
  // cap 299: over >= 300, m = 0 -> others 100 each (rare); cap 298: >= 299 -> 99. Both NARROWS, plus the member_ceiling.
  ok(ks(v42(cap(299))) === BOTH, 'GF-43 cap 299 -> member_floor (exactly 100, rare) and member_ceiling, NARROWS');
  ok(ks(v42(cap(298))) === BOTH, 'GF-43 cap 298 -> member_floor and member_ceiling NARROWS');
  // cap 200: over >= 201 -> others >= 1: NARROWS; under <= 200: own 200 over two rounds: member_ceiling NARROWS.
  ok(ks(v42(cap(200))) === BOTH, 'GF-43 cap 200 -> member_floor (at least 1) and member_ceiling NARROWS');
  // cap 199: over >= 200 -> 0: none; under <= 199: member_ceiling NARROWS.
  ok(ks(v42(cap(199))) === 'member_ceiling:narrows', 'GF-43 cap 199 -> member_ceiling NARROWS only');
  // cap 100: under <= 100, m = 100 -> others 0, rare: NARROWS. cap 101 -> NARROWS.
  ok(ks(v42(cap(100))) === 'member_ceiling:narrows', 'GF-43 cap 100, max 100 -> member_ceiling NARROWS only (1 in 101^3)');
  ok(ks(v42(cap(101))) === 'member_ceiling:narrows', 'GF-43 cap 101 -> member_ceiling NARROWS only');
  // M = 3: cap 3 -> own 3, the others 0: 1 in 64: member_ceiling LEAK. cap 8 -> over >= 9, own 0, the others 3 each:
  // member_floor LEAK; own 8 over three rounds leaves 9 others 0: member_ceiling NARROWS.
  ok(ks(s42(cap(3))) === 'member_ceiling:leak', 'GF-43/GF-49 cap 3, max 3 -> member_ceiling LEAK only');
  ok(ks(s42(cap(8))) === 'member_ceiling:narrows member_floor:leak', 'GF-43/GF-49 cap 8, max 3 -> member_floor LEAK, member_ceiling NARROWS');
}
{
  // "when anyone reading the chain has no finding on that side, or when it is a LEAK for the member and not
  // for anyone". 4 holders, rounds of 4 (one group size only).
  // goal 4M: anyone already knows all four are M. M = 100: 1 in 101^4: floor NARROWS; the member's (1 in
  //  101^3) is no LEAK either: no member_floor. Own 399 over four rounds: member_ceiling NARROWS (no ceiling for anyone).
  ok(ks(v42(goal(400), 4)) === 'floor:narrows member_ceiling:narrows', 'GF-43 goal 400 = 4 x 100, 4 holders -> floor NARROWS for anyone, no member_floor; member_ceiling NARROWS');
  //  M = 2 (goal 8): anyone 1 in 3^4 = 81: floor LEAK. The member's is a LEAK too, but so is anyone's: no member_floor.
  ok(ks(s42(goal(8), 2, 4)) === 'floor:leak member_ceiling:narrows', 'GF-43/GF-49 goal 8 = 4 x 2, 4 holders, max 2 -> floor LEAK for anyone (1 in 81), no member_floor');
  //  M = 3 (goal 12): anyone 1 in 4^4 = 256: floor NARROWS. The member sees 3 others: 1 in 64: a LEAK for the
  //  member and not for anyone: member_floor LEAK is shown next to the floor.
  ok(ks(s42(goal(12), 3, 4)) === 'floor:narrows member_ceiling:narrows member_floor:leak', 'GF-43/GF-49 goal 12 = 4 x 3, 4 holders, max 3 -> floor NARROWS for anyone (1 in 256) and member_floor LEAK (1 in 64)');
  // goal 1: not met leaves 0 for everyone, to anyone. M = 100: rare: ceiling NARROWS, no member kind.
  ok(ks(v42(goal(1), 4)) === 'ceiling:narrows', 'GF-43 goal 1, 4 holders, max 100 -> ceiling NARROWS for anyone (every amount 0, rare), no member kind');
  //  M = 2: 1 in 81: ceiling LEAK, no member kind. M = 3: anyone 1 in 256 NARROWS, member 1 in 64: member_ceiling LEAK.
  ok(ks(s42(goal(1), 2, 4)) === 'ceiling:leak', 'GF-43/GF-49 goal 1, 4 holders, max 2 -> ceiling LEAK for anyone, no member kind');
  ok(ks(s42(goal(1), 3, 4)) === 'ceiling:narrows member_ceiling:leak', 'GF-43/GF-49 goal 1, 4 holders, max 3 -> ceiling NARROWS for anyone, member_ceiling LEAK');
  // goal 399: anyone: each >= 99 (NARROWS). Member with 99: others exactly 100, but rare: no member_floor.
  ok(ks(v42(goal(399), 4)) === 'floor:narrows member_ceiling:narrows', 'GF-43 goal 399, 4 holders, max 100 -> floor NARROWS for anyone; the member\'s exact case is rare: no member_floor');
  //  M = 3, goal 11: anyone: each >= 2 (NARROWS). Member with 2: others >= 11 - 2 - 6 = 3: one value, 1 in 64: LEAK.
  ok(ks(s42(goal(11), 3, 4)) === 'floor:narrows member_ceiling:narrows member_floor:leak', 'GF-43/GF-49 goal 11, 4 holders, max 3 -> floor NARROWS for anyone, member_floor LEAK (own amount 2)');
  // goal 50: anyone: each <= 49 (NARROWS). Member with 49 sees "not met": others are 0, rare: no member kind.
  ok(ks(v42(goal(50), 4)) === 'ceiling:narrows', 'GF-43 goal 50, 4 holders, max 100 -> ceiling NARROWS for anyone, no member kind');
  //  M = 3, goal 3: anyone: each <= 2. Member with 2 sees "not met": the 3 others are 0: 1 in 64: member_ceiling LEAK.
  ok(ks(s42(goal(3), 3, 4)) === 'ceiling:narrows member_ceiling:leak', 'GF-43/GF-49 goal 3, 4 holders, max 3 -> ceiling NARROWS for anyone, member_ceiling LEAK (own amount 2)');
}
{
  // rounds of 5 (a member sees 4 others; one round: floor L - 300, ceiling H - 100): within one round a goal
  // from 201 to 300 says nothing to anyone or to a member (the savings circle's "3 times the largest amount").
  // Over several rounds (GF-50) the member's own amounts can come to one short of the goal: member_ceiling
  // NARROWS, the finding the savings circle example accepts.
  ok(ks(v42(goal(300), 10, 5)) === 'member_ceiling:narrows', 'GF-43/GF-50 goal 300, rounds of 5 -> only the member_ceiling over several rounds, NARROWS');
  ok(ks(v42(goal(201), 10, 5)) === 'member_ceiling:narrows', 'GF-43/GF-50 goal 201, rounds of 5 -> only the member_ceiling, NARROWS');
  // just outside: goal 301 -> m = 0: others >= 1: member_floor too.
  ok(ks(v42(goal(301), 10, 5)) === BOTH, 'GF-43 goal 301, rounds of 5 -> member_floor NARROWS (and member_ceiling)');
  ok(ks(v42(goal(200), 10, 5)) === 'member_ceiling:narrows', 'GF-43 goal 200, rounds of 5 -> member_ceiling NARROWS');
}
{
  // README, Examples: "The same shape as a vote, amounts of 0 or 1 in months of 3 with a goal of 2, fails with
  // a LEAK: a member who put in nothing and sees "met" knows what the other two put in, one time in four."
  const d = JSON.parse(readFileSync(join(SKILL, 'examples', 'savings-circle.json'), 'utf8'));
  d.rounds.min_per_round = 3; d.amounts.max = 1; d.public[0].value = 2;
  const r = check(d);
  ok(r.code === 1 && sev(r, 'GF-L13', 'member_floor') === 'leak' && names(one(r, 'GF-L13', 'member_floor'), 0),
    'GF-43 savings circle as a vote (amounts 0 or 1, months of 3, goal 2) -> fails, member_floor LEAK (own amount 0)', r.find('GF-L13'));
  // The first pass's variant (months of 3, shillings up to 50000, goal 100000 = 2 x max): the member who put in
  // nothing still learns the other two put in exactly 50000 each, but 1 in 50001^2 is rare: NARROWS. It is open
  // (the example accepts only the floor and the member_ceiling), so the run still fails.
  const e = JSON.parse(readFileSync(join(SKILL, 'examples', 'savings-circle.json'), 'utf8'));
  e.rounds.min_per_round = 3; e.public[0].value = 100000;
  const q = check(e);
  ok(q.code === 1 && sev(q, 'GF-L13', 'member_floor') === 'narrows' && /exactly 50000\b/.test(one(q, 'GF-L13', 'member_floor')?.what ?? '') && !one(q, 'GF-L13', 'member_floor')?.accepted,
    'GF-43/GF-49 savings circle with months of 3 and goal 100000 = 2 x max -> member_floor says exactly 50000, rare: NARROWS, open, exit 1', q.find('GF-L13'));
}
{
  // acceptance is per kind and per severity (GF-16, GF-35): goal 9, rounds of 4, max 3 has member_floor LEAK
  // and member_ceiling NARROWS.
  const d = D(8, 4, 3, [goal(9)]);
  const acc = (variant, severity) => ({ rule: 'GF-L13', variant, about: 'at_least_goal', severity, why: 'Members of this circle already tell each other.' });
  ok(C({ ...d, accept: [acc('member_floor', 'leak'), acc('member_ceiling', 'narrows')] }).code === 0, 'GF-43 member_floor accepted at LEAK (and member_ceiling at NARROWS) -> exit 0');
  const low = C({ ...d, accept: [acc('member_floor', 'narrows'), acc('member_ceiling', 'narrows')] });
  ok(low.code === 1 && !one(low, 'GF-L13', 'member_floor')?.accepted && one(low, 'GF-L13', 'member_ceiling')?.accepted, 'GF-43 member_floor accepted at NARROWS but it is a LEAK -> re-opened, exit 1', low.find('GF-L13'));
  const other = C({ ...d, accept: [acc('floor', 'leak'), acc('member_ceiling', 'narrows')] });
  ok(other.code === 1 && !one(other, 'GF-L13', 'member_floor')?.accepted, 'GF-43 accepting kind floor does not accept member_floor -> exit 1', other.find('GF-L13'));
}

// =====================================================================================================
// GF-44 (fe42e4): "A goal or cap answered after every change is checked with a single change behind its
// first answer; when a total is also public at each round end, the next change is compared with a number
// anyone can read (GF-L13), a LEAK when amounts.max is 99 or less. With removes only one round is checked
// (GF-56), so there a change is compared with the total published at the end of its own round."
// (fourth pass: re-read against fe42e4. Every design in this block is adds only, where the line is still
// amounts.max 99; the sentence about removes is checked in eighth-review.)
// (93eba6 said: a LEAK for any cap and any goal of 1 or more. Now by GF-49's line: one hidden amount with
// amounts 0..99 is 1 in 100: LEAK; 0..100 is 1 in 101: NARROWS.)
// Design: 6 holders, rounds of 3, amounts 0..100 (v43) or 0..99 (w43). Kinds anyone can read are compared.
// =====================================================================================================
const v43 = (pub, max = 100) => C(D(6, 3, max, pub));
const w43 = pub => v43(pub, 99);
{
  // goal 50 after every change: the first answer has one change x behind it. met: x >= 50; not met: x <= 49.
  // Both NARROWS. Answered at round end instead (3 actors): floor 50 - 200 < 0, only the ceiling 49.
  const r = v43([goal(50, 'every_change')]);
  ok(anyone(r) === 'ceiling:narrows floor:narrows', 'GF-44 goal 50 after every change -> floor (one change of 50 or more) and ceiling, both NARROWS', r.find('GF-L13'));
  ok(names(one(r, 'GF-L13', 'floor'), 50), 'GF-44 goal 50 after every change: the floor is 50', one(r, 'GF-L13', 'floor'));
  ok(anyone(v43([goal(50, 'round_end')])) === 'ceiling:narrows', 'GF-44 goal 50 at round end, rounds of 3 -> no floor (3 actors behind the answer), ceiling NARROWS');
}
{
  // goal = amounts.max: met after one change -> that change is exactly the most (GF-37). One hidden amount:
  // max 100 -> 1 in 101: NARROWS. max 99 -> 1 in 100: LEAK. not met: one less than the most: NARROWS.
  // Tenth review: stale, rewritten (GF-63@63ba04): by count still 1 in 101 (only a first change of 100 is left
  // at one value), but rounds of 4 to 6 hidden amounts at 0..100 are judged by a bound, which may call it a
  // LEAK and must then say so (README: "at most about 1.1%").
  const r = v43([goal(100, 'every_change')]);
  ok(sev(r, 'GF-L13', 'ceiling') === 'narrows' && narrowsOrBound(one(r, 'GF-L13', 'floor'), 100 / 101) && /exactly 100\b/.test(one(r, 'GF-L13', 'floor')?.what ?? ''), 'GF-44/GF-63 goal 100 = amounts.max 100 after every change -> the first change is exactly 100, 1 in 101: floor NARROWS (or a LEAK only a named bound calls); ceiling NARROWS', r.find('GF-L13'));
  ok(anyone(w43([goal(99, 'every_change')])) === 'ceiling:narrows floor:leak', 'GF-44/GF-49 goal 99 = amounts.max 99 after every change -> floor LEAK (the first change is 99: 1 in 100), ceiling NARROWS');
  // goal 150: one change can't meet it; met after two -> each >= 50: NARROWS. not met <= 149: no ceiling.
  const s = v43([goal(150, 'every_change')]);
  ok(anyone(s) === 'floor:narrows', 'GF-44 goal 150 after every change, no total -> floor NARROWS (50 each over the first two changes), no ceiling', s.find('GF-L13'));
}
{
  // caps: cap 50 -> under: x <= 50 (NARROWS); over: x >= 51 (NARROWS).
  ok(anyone(v43([cap(50, 'every_change')])) === 'ceiling:narrows floor:narrows', 'GF-44 cap 50 after every change -> floor (51 or more) and ceiling (50 or less), both NARROWS');
  // cap = amounts.max - 1 -> over after one change: x is the most. max 100: NARROWS. max 99: LEAK.
  // Tenth review: stale, rewritten (GF-63@63ba04), as goal 100 above: 1 in 101 by count, a named bound may call it a LEAK.
  const c99 = v43([cap(99, 'every_change')]);
  ok(sev(c99, 'GF-L13', 'ceiling') === 'narrows' && narrowsOrBound(one(c99, 'GF-L13', 'floor'), 100 / 101), 'GF-44/GF-63 cap 99, max 100, after every change -> over the cap after one change is exactly 100, 1 in 101: floor NARROWS (or a LEAK only a named bound calls)', c99.find('GF-L13'));
  ok(anyone(w43([cap(98, 'every_change')])) === 'ceiling:narrows floor:leak', 'GF-44/GF-49 cap 98, max 99, after every change -> floor LEAK (over the cap after one change is 99), ceiling NARROWS');
}
{
  // goal 150 after every change AND a total at each round end. After a round-end total T anyone can read,
  // the next change x: met means x >= 150 - T; not met means x <= 149 - T (T = 149 -> x is 0).
  // One value either way, for one hidden amount. max 100 (T = 50 -> x is 100): 1 in 101: both NARROWS.
  // max 99 (T = 51 -> x is 99): 1 in 100: both LEAK. Without the total (above) the floor was 50, no ceiling.
  const r = v43([goal(150, 'every_change'), total('round_end')]);
  ok(anyone(r) === 'ceiling:narrows floor:narrows' && /exactly 100\b/.test(one(r, 'GF-L13', 'floor')?.what ?? '') && / is 0\b/.test(one(r, 'GF-L13', 'ceiling')?.what ?? ''),
    'GF-44 goal 150 after every change + total at round end, max 100 -> the next change is exactly 100, or 0: reported, 1 in 101: NARROWS', r.find('GF-L13'));
  // Ninth review: stale, rewritten. GF-44 (058032): comparing the next change with the round-end total "needs the
  // total to sit at one value first, which is counted in its chance before any call (GF-49), over every number of
  // rounds before it: a LEAK when that is still likely, else NARROWS". Nothing is revealed here. A round-end total of exactly 51 (or
  // 149) after three hidden amounts 0..99 is at most C(151,2) = 11325 of 10^6 ways (1.1%), times 1 in 100 for
  // the next change: about 0.01%: both NARROWS for anyone (were LEAK at 1 in 100). The twin with a round of
  // known actors alone is in ninth-review.test.mjs.
  const s = w43([goal(150, 'every_change'), total('round_end')]);
  ok(!s.find('GF-L13').some(f => (f.variant === 'floor' || f.variant === 'ceiling') && f.severity === 'leak'),
    'GF-44 goal 150 after every change + total at round end, max 99, nothing revealed -> no GF-L13 LEAK for anyone', s.find('GF-L13'));
  ok(anyone(s) === 'ceiling:narrows floor:narrows', 'GF-44 the same: the floor (total 51, next change 99) and the ceiling (total 149, next change 0) are NARROWS: the total must first sit at that value', s.find('GF-L13'));
}
// Ninth review: stale, rewritten (GF-44@058032, GF-49@ca0885, GF-59@fc84af).
//  max 99: a round-end total at goal - 1 is rare before any call, so only goal 1 keeps a ceiling LEAK for
//   anyone, and that one needs no round-end total: the start (0) is a number anyone knows, and "not met" after
//   the contract's first change is that change's 0: 1 in 100. goal 100 and 5000: ceiling NARROWS.
//  max 100: no LEAK for anyone (1 in 101 and less). But GF-59 counts, inside one round, every answer and the
//   round-end total "with the other hidden amount as it falls": a member who acts first (own 0 for goal 1, own
//   99 for goal 100) and then a change x and the last change y of the round: x is left one value by the
//   answer after it (x = 0 "not met": 1 in 101), or, after "met" (x >= 1), by the round-end total when
//   x + y = 1 (x = 1, y = 0) or x + y = 200 (x = y = 100): 1/101 + 2/101^2 = 103 / 10201 = 1.0097%: a member
//   kind LEAK (it was "no GF-L13 LEAK" at 1 in 101). goal 5000: a member can't bring the running total to 4999
//   alone, it needs a round-end total there first (rare): still no LEAK at all.
for (const value of [1, 100, 5000]) {
  const s = w43([goal(value, 'every_change'), total('round_end')]);
  ok(sev(s, 'GF-L13', 'ceiling') === (value === 1 ? 'leak' : 'narrows'), `GF-44 goal ${value} after every change + total at round end, max 99 -> GF-L13 ceiling ${value === 1 ? 'LEAK (the start total 0 is known)' : 'NARROWS (the total must first sit at goal - 1)'}`, s.find('GF-L13'));
  // Tenth review: stale, rewritten (GF-63@63ba04, GF-43@20c582). By count anyone's figure stays under the line
  // (goal 1: a first change of 0, 1 in 101, and the round-end total's two extremes, 2 in 101^3: 0.990%), and the
  // member's is 103 in 10201 (goal 100: 2 in 101, the member's own 99 or 1 placed after the change). But
  // rounds of 4 to 6 at 0..100 go to a bound, which may call anyone's floor or ceiling a LEAK and must say so.
  // GF-43 shows a member kind "when anyone reading the chain has no finding on that side, or when it is a LEAK
  // for the member and not for anyone": once anyone's side is a (bound) LEAK, the member's may be left out.
  // So: every LEAK for anyone names its bound; and the design has a LEAK (the member's is real: "never misses
  // one"), as a member kind or as anyone's bound on the same side. goal 5000: no LEAK at all (as before).
  const r = v43([goal(value, 'every_change'), total('round_end')]);
  const memberLeak = r.find('GF-L13').some(f => f.variant.startsWith('member_') && f.severity === 'leak');
  const anyLeaks = r.find('GF-L13').filter(f => !f.variant.startsWith('member_') && f.severity === 'leak');
  ok(anyLeaks.every(bound) && (value === 5000 ? !memberLeak && anyLeaks.length === 0 : memberLeak || anyLeaks.length > 0),
    `GF-44/GF-59/GF-63 goal ${value} after every change + total at round end, max 100 -> ${value !== 5000 ? 'a LEAK (the member\'s 103 in 10201, or anyone\'s named bound beside it); anyone\'s LEAK only from a bound' : 'no LEAK for anyone or a member'}`, r.find('GF-L13'));
}
{
  // a goal of 0 is always met, so its answer says nothing.
  const r = v43([goal(0, 'every_change'), total('round_end')]);
  ok(!r.has('GF-L13'), 'GF-44 goal 0 after every change + total at round end -> no GF-L13 (always met)', r.find('GF-L13'));
}
// Ninth review: stale, rewritten, the same way as the goals above (GF-44@058032, GF-59@fc84af).
//  max 99: only cap 0 keeps a LEAK for anyone, from the start: "under the cap" after the contract's first
//   change is that change's 0, 1 in 100. cap 150 and 1000000 need a round-end total at the cap first: rare,
//   so no LEAK for anyone (were LEAK at 1 in 100).
//  max 100: no LEAK for anyone. A member: cap 0 with own 0 first, cap 150 with own 51 first ("over the cap"
//   after the next change x: x = 100), and x also left one value by the round-end total with the last change y
//   as it falls (cap 0: x + y = 1 or 200 after "over"; cap 150: x + y = 0 or 199 after "under"):
//   1/101 + 2/101^2 = 103 / 10201 = 1.0097%: a member kind LEAK. cap 1000000: nothing a member can reach.
for (const value of [0, 150, 1000000]) {
  const s = w43([cap(value, 'every_change'), total('round_end')]);
  ok(s.find('GF-L13').some(f => (f.variant === 'floor' || f.variant === 'ceiling') && f.severity === 'leak' && f.about === 'at_most_cap') === (value === 0) && anyone(s) !== '',
    `GF-44 cap ${value} after every change + total at round end, max 99 -> ${value === 0 ? 'GF-L13 LEAK for anyone (the start total 0 is known)' : 'reported, no GF-L13 LEAK for anyone (the total must first sit at the cap)'}`, s.find('GF-L13'));
  // Tenth review: stale, rewritten, as the goals above (GF-63@63ba04, GF-43@20c582): anyone's LEAK only from a
  // named bound; the member's 103 in 10201 is a LEAK that must show, as a member kind or beside anyone's bound.
  const r = v43([cap(value, 'every_change'), total('round_end')]);
  const memberLeak = r.find('GF-L13').some(f => f.variant.startsWith('member_') && f.severity === 'leak');
  const anyLeaks = r.find('GF-L13').filter(f => !f.variant.startsWith('member_') && f.severity === 'leak');
  ok(anyone(r) !== '' && anyLeaks.every(bound) && (value === 1000000 ? !memberLeak && anyLeaks.length === 0 : memberLeak || anyLeaks.length > 0),
    `GF-44/GF-59/GF-63 cap ${value} after every change + total at round end, max 100 -> reported; ${value !== 1000000 ? 'a LEAK (the member\'s 103 in 10201, or anyone\'s named bound beside it); anyone\'s LEAK only from a bound' : 'no LEAK for anyone or a member'}`, r.find('GF-L13'));
}
{
  // just outside: the goal answered at round end or once, next to the round-end total: the answer adds
  // nothing a single change is compared with. Rounds of 3: floor 150 - 200 < 0, ceiling 149: nothing for anyone.
  ok(anyone(v43([goal(150, 'round_end'), total('round_end')])) === '', 'GF-44 goal 150 at round end + total at round end -> no floor or ceiling for anyone');
  ok(anyone(v43([goal(150, 'once'), total('round_end')])) === '', 'GF-44 goal 150 once + total at round end -> no floor or ceiling for anyone');
  // The total only once at the close. The first pass did not chain an answer with a later total (it was a
  // Known limit), and this check expected "floor NARROWS only". GF-53 (26ce27): "An answer is also checked
  // ... against a total published before or after it: what came in between two moments is bounded by both".
  // A "not met" (running total <= 149) before the last change and a closing total T: the last change is at
  // least T - 149, exactly the most at T = 149 + max. A "met" (>= 150) and a closing total of 150: every later
  // change is 0. One hidden amount: max 100 -> NARROWS both.
  const r = v43([goal(150, 'every_change'), total('once')]);
  ok(anyone(r) === 'ceiling:narrows floor:narrows', 'GF-44/GF-53 goal 150 after every change + total once at the close, max 100 -> floor and ceiling against the later total, NARROWS', r.find('GF-L13'));
  // third pass. max 99: the floor is 1 in 100: LEAK (rules.md: after enough earlier changes the earlier total
  // sitting at 149 "is taken as given"). The ceiling was expected to be a LEAK too. GF-57 (7cab0d): "One value
  // left by a ceiling after an earlier answer is judged with the chance that the earlier total sat exactly at
  // its bound"; rules.md: after a "met" that came after n changes that is n in (n + d), d being how far n
  // amounts at the most overshoot the goal. Goal 150, max 99: n = 2, d = 198 - 150 = 48: 2 in 50, times
  // 1 in 100 for the one hidden amount: 0.04%: NARROWS.
  // Ninth review: stale, rewritten. GF-49 (ca0885) judges one value before any call and "a case that needs an
  // earlier answer or total to have left the running total at one value counts that chance too"; the floor
  // is no longer "taken as given". A running total of amounts 0..99 lands on a given number about 1 time in 50
  // (worked exactly with u(k) = (u(k-1) + ... + u(k-99)) / 99: u(149) = 2.01%, u(150) = 2.01%). Floor: "not
  // met" at exactly 149, then the last change 99: 2.01% x 1 in 100 = 0.020%. Ceiling: "met" at exactly 150,
  // then 0: 0.020%. Both NARROWS (the floor was LEAK), the ceiling still says 0.
  const s = w43([goal(150, 'every_change'), total('once')]);
  ok(anyone(s) === 'ceiling:narrows floor:narrows' && / is 0\b/.test(one(s, 'GF-L13', 'ceiling')?.what ?? ''), 'GF-44/GF-53/GF-49 the same with max 99 -> floor and ceiling NARROWS before any call (the total must land on 149 or 150 first: about 2% x 1 in 100)', s.find('GF-L13'));
  // both sides of GF-57's line, max 19 (one hidden amount: 1 in 20):
  //  goal 30: n = 2, d = 38 - 30 = 8: 2 in 10, times 1 in 20 = 1 in 100: ceiling LEAK.
  //  goal 29: d = 9: 2 in 11, times 1 in 20 = 1 in 110: ceiling NARROWS.
  //  goal 99 with max 99: n = 1, d = 0: a "met" after one change is a total of exactly 99: 1 in 100: LEAK.
  const c56 = (max, value) => sev(C(D(6, 3, max, [goal(value, 'every_change'), total('once')])), 'GF-L13', 'ceiling');
  // Ninth review: stale, rewritten (GF-49@ca0885, before any call). n in (n + d) is the chance given that the
  // "met" came after n changes; before any call the "met" must land on exactly the goal: with amounts 0..19,
  // u(30) = 10.1% (u(k) = (u(k-1) + ... + u(k-19)) / 19), times 1 in 20: 0.51%: NARROWS (was LEAK). goal 29:
  // u(29) = 10.0% x 1 in 20 = 0.50%: NARROWS as before. goal 99 = max 99: a "met" after one change is exactly 99
  // (1 in 100), and the ceiling needs the next change 0 too (1 in 100): 1 in 10000; a "met" landing on 99
  // after more changes: u(99) = 2.7% x 1 in 100 = 0.027%: NARROWS (was LEAK). The LEAK side of this shape is
  // eighth-review's max 9: u(15) = 20.3% x 1 in 10 = 2.0%.
  ok(c56(19, 30) === 'narrows', 'GF-49/GF-57 goal 30 after every change + total once, max 19 -> ceiling NARROWS (10.1% x 1 in 20 = 0.51% before any call)');
  ok(c56(19, 29) === 'narrows', 'GF-57 goal 29, max 19 -> ceiling NARROWS (10.0% x 1 in 20)');
  ok(c56(99, 99) === 'narrows', 'GF-49/GF-57 goal 99 = max 99 -> the ceiling needs the "met" on exactly 99 and then a 0: 2.7% x 1 in 100: NARROWS');
  // Tenth review: stale, rewritten (GF-63@63ba04). The ceiling's own case needs the "met" on exactly 15 one
  // change before a round's close (73 in 1000 x 1 in 10 = 0.73% at worst, a round of 4), so it is NARROWS on its
  // own; the round's answers and closing total together leave one amount at one value 155 in 10000 = 1.55% of
  // the time (a round of 4, counted by a loop over every way; see tenth-review.test.mjs): a counted LEAK for
  // anyone, carried by the ceiling or by kind round.
  const r915 = C(D(6, 3, 9, [goal(15, 'every_change'), total('once')]));
  ok(r915.find('GF-L13').some(f => !f.variant.startsWith('member_') && f.severity === 'leak' && !bound(f)), 'GF-49/GF-57/GF-63 (the other side) goal 15, max 9 -> a counted LEAK for anyone (155 in 10000 over a round of four)', r915.find('GF-L13'));
}

// =====================================================================================================
// GF-45 (75abe6): "With amounts of only 0 or 1, the change that turns a goal's or cap's answer is reported
// as a LEAK (GF-L04, kind change), and so is the round that turns it when one hidden actor can stand alone
// in a round, or alone with one member (kind round)."
// The turn says what came in since the last answer adds up to 1 or more (rules.md); with amounts of 0 or 1
// and one change, or one hidden actor, that is the amount itself. Design: 6 holders, value 2.
// =====================================================================================================
const v44 = (max, min, pub, extra = []) => C(D(6, min, max, [pub, ...extra]));
for (const [label, mk] of [['goal', goal], ['cap', cap]]) {
  // after every change: the change that turns the answer is 1 when amounts are 0 or 1: LEAK. With 0..2 it is 1 or 2: NARROWS.
  ok(sev(v44(1, 3, mk(2, 'every_change')), 'GF-L04', 'change') === 'leak', `GF-45 ${label} after every change, amounts 0 or 1 -> GF-L04 change LEAK`);
  ok(sev(v44(2, 3, mk(2, 'every_change')), 'GF-L04', 'change') === 'narrows', `GF-45 ${label} after every change, amounts 0..2 -> GF-L04 change NARROWS`);
  // at round end: rounds of 1 (one hidden actor alone) or 2 (alone with one member): LEAK; rounds of 3: NARROWS.
  ok(sev(v44(1, 1, mk(2, 'round_end')), 'GF-L04', 'round') === 'leak', `GF-45 ${label} at round end, amounts 0 or 1, rounds of 1 -> GF-L04 round LEAK`);
  ok(sev(v44(1, 2, mk(2, 'round_end')), 'GF-L04', 'round') === 'leak', `GF-45 ${label} at round end, amounts 0 or 1, rounds of 2 -> GF-L04 round LEAK`);
  ok(sev(v44(1, 3, mk(2, 'round_end')), 'GF-L04', 'round') === 'narrows', `GF-45 ${label} at round end, amounts 0 or 1, rounds of 3 -> GF-L04 round NARROWS`);
  // amounts 0..2 with rounds of 1: the round that turns it brought 1 or 2: NARROWS.
  ok(sev(v44(2, 1, mk(2, 'round_end')), 'GF-L04', 'round') === 'narrows', `GF-45 ${label} at round end, amounts 0..2, rounds of 1 -> GF-L04 round NARROWS`);
}
{
  // revealed actors fill the round: rounds of 3 with 2 revealed leave one hidden actor alone (LEAK),
  // with 1 revealed one hidden actor and a member (LEAK); rounds of 4 with 1 revealed leave 3 hidden (NARROWS).
  ok(sev(v44(1, 3, goal(2, 'round_end'), [shown(2)]), 'GF-L04', 'round') === 'leak', 'GF-45 amounts 0 or 1, rounds of 3 with 2 revealed -> GF-L04 round LEAK');
  ok(sev(v44(1, 3, goal(2, 'round_end'), [shown(1)]), 'GF-L04', 'round') === 'leak', 'GF-45 amounts 0 or 1, rounds of 3 with 1 revealed -> GF-L04 round LEAK');
  ok(sev(v44(1, 4, goal(2, 'round_end'), [shown(1)]), 'GF-L04', 'round') === 'narrows', 'GF-45 amounts 0 or 1, rounds of 4 with 1 revealed -> GF-L04 round NARROWS');
}
{
  // answered once at the close: nothing turns, so neither kind is reported.
  const r = v44(1, 3, goal(2, 'once'));
  ok(!one(r, 'GF-L04', 'change') && !one(r, 'GF-L04', 'round'), 'GF-45 goal answered once, amounts 0 or 1 -> no GF-L04 change or round', r.find('GF-L04'));
  // the finding names its fact
  ok(one(v44(1, 3, cap(2, 'every_change')), 'GF-L04', 'change')?.about === 'at_most_cap', 'GF-45 the change finding is about at_most_cap');
}

// =====================================================================================================
// GF-46 (564c72): "With every holder's amount revealed, or amounts stored in public, no floor, ceiling, pair,
// missing-value, range-bound or crossing finding is reported (GF-L13, GF-L09 floor, GF-L05 bound, GF-L15,
// GF-L16, GF-L17, GF-D02, GF-D03, and GF-L04 kinds change and round); a goal of 0, which is met from the
// start, gets no crossing finding either." (fourth pass: the range bound was added; it is checked in
// eighth-review, and the checks here hold as they are.) GF-36 (9984cc): "A goal or cap without a value is reported as a DESIGN finding until the value is
// given (GF-D03), whatever the rounds are".
// (third pass: 7ac93c's first half, a missing value answered after every change, is now GF-36's and holds
// for every way of answering. Amounts stored in public, crossings and a goal of 0 are in eighth-review.)
// Design: 12 holders, amounts 0..100.
// =====================================================================================================
const v45 = (min, pub, h = 12) => C(D(h, min, 100, pub));
for (const min of [3, 5, 10]) {
  const r = v45(min, [goal(undefined, 'every_change')]);
  ok(r.find('GF-D03')[0]?.severity === 'design' && r.find('GF-D03')[0]?.about === 'at_least_goal' && r.code === 1,
    `GF-46 goal without a value after every change, rounds of ${min} -> GF-D03 (design, about at_least_goal), exit 1`, brief(r));
}
{
  const r = v45(5, [cap(undefined, 'every_change')]);
  ok(r.find('GF-D03')[0]?.about === 'at_most_cap' && r.code === 1, 'GF-46 cap without a value after every change, rounds of 5 -> GF-D03, exit 1', brief(r));
  // "until the value is given"
  ok(!v45(5, [goal(250, 'every_change')]).has('GF-D03') && !v45(5, [cap(250, 'every_change')]).has('GF-D03'), 'GF-46 with the value given -> no GF-D03');
}
{
  // third pass. Was "just outside": answered at round end or once with rounds of 5 gave only the note
  // (GF-N05) and exit 0. GF-36 (9984cc) now: GF-D03 "whatever the rounds are", so these are inside too.
  const a = v45(5, [goal(undefined, 'round_end')]), b = v45(5, [goal(undefined, 'once')]);
  ok(a.find('GF-D03')[0]?.severity === 'design' && !a.has('GF-N05') && a.code === 1, 'GF-36 goal without a value at round end, rounds of 5 -> GF-D03 (design), exit 1', brief(a));
  ok(b.find('GF-D03')[0]?.severity === 'design' && !b.has('GF-N05') && b.code === 1 && open(b).length === 1, 'GF-36 goal without a value once, rounds of 5 -> GF-D03 is the one open finding, exit 1', brief(b));
  // accepted at design, with the fact it is about, it stops failing the run (rules.md: "Like any finding it can be accepted, at design").
  const acc = C({ ...D(12, 5, 100, [goal(undefined, 'once')]), accept: [{ rule: 'GF-D03', about: 'at_least_goal', severity: 'design', why: 'The goal is set by the members each year and kept off chain.' }] });
  ok(acc.code === 0, 'GF-36 that GF-D03 accepted at design -> exit 0', brief(acc));
}
for (const all of ['all', 12]) {
  // every holder's amount revealed: nothing hidden stands behind any answer.
  const r = v45(3, [goal(undefined, 'every_change'), shown(all)]);
  ok(!r.has('GF-D03') && !r.has('GF-L13'), `GF-46 every amount revealed (holders: ${JSON.stringify(all)}), goal without a value after every change -> no GF-D03, no GF-L13`, brief(r));
  // (third pass: the GF-N05 note this comment used to discuss no longer exists.)
  ok(!r.has('GF-N05') && open(r).every(f => f.code !== 'GF-D03' && f.code !== 'GF-D02' && f.code !== 'GF-L13'), `GF-46 every amount revealed (holders: ${JSON.stringify(all)}) -> no open finding about the missing value or a bound`, brief(r));
}
{
  // with every amount revealed and a value that otherwise gives findings (goal 100 = amounts.max: GF-19's
  // ceiling; after every change: GF-44's floor), no GF-L13 is reported.
  ok(!v45(3, [goal(100, 'once'), shown('all')]).has('GF-L13'), 'GF-46 every amount revealed, goal 100 = max once -> no GF-L13');
  ok(!v45(3, [cap(50, 'every_change'), shown('all')]).has('GF-L13'), 'GF-46 every amount revealed, cap 50 after every change -> no GF-L13');
  // rounds of 1 without a value is GF-D03 by GF-36; with every amount revealed it is not.
  const hid = v45(1, [goal(undefined, 'once')]), rev = v45(1, [goal(undefined, 'once'), shown('all')]);
  ok(hid.has('GF-D03') && !rev.has('GF-D03'), 'GF-46 rounds of 1, goal without a value once -> GF-D03; with every amount revealed -> none', { hidden: hid.codes, revealed: rev.codes });
}
{
  // just outside: all but one revealed (11 of 12): one hidden amount is behind the first answer -> GF-D03.
  const r = v45(3, [goal(undefined, 'every_change'), shown(11)]);
  ok(r.has('GF-D03') && r.code === 1, 'GF-46 11 of 12 amounts revealed, goal without a value after every change -> GF-D03', brief(r));
}

// =====================================================================================================
// GF-47 (05f51b): "A .json design file that does not hold one JSON object exits 2."
// =====================================================================================================
const valid = D(6, 3, 100, [total('round_end')]);
for (const [label, text] of [
  ['a string', '"disclosure-kit/0"'], ['an empty list', '[]'], ['a list holding one valid design', JSON.stringify([valid])],
  ['a number', '42'], ['null', 'null'], ['true', 'true'], ['an empty file', ''], ['two objects one after the other', JSON.stringify(valid) + '\n' + JSON.stringify(valid)],
]) {
  const r = run(file(text, 'design.json'), []);
  ok(r.code === 2 && r.stderr.trim().length > 0, `GF-47 a .json file holding ${label} -> exit 2 with a message`, { code: r.code, stderr: r.stderr.slice(0, 200), stdout: r.stdout.slice(0, 120) });
}
for (const fmt of ['json', 'spec']) {
  const r = run(file(JSON.stringify([valid]), 'design.json'), ['--format', fmt]);
  ok(r.code === 2, `GF-47 a list holding a valid design, --format ${fmt} -> exit 2`, { code: r.code, stderr: r.stderr.slice(0, 200) });
}
{
  // inside: the same design as one JSON object is read (exit 1 here: its GF-L17 findings are open), never 2.
  const r = run(file(JSON.stringify(valid), 'design.json'), []);
  ok(r.code === 1, 'GF-47 the same design as one JSON object -> read and judged (exit 1), not refused', { code: r.code, stderr: r.stderr.slice(0, 200) });
}

// =====================================================================================================
// GF-48 (999ffc): "A design whose holders.max x amounts.max, or whose goal or cap, is more than 2^50 exits 2
// and names the key: past that, sums stop being exact."  2^50 = 1125899906842624; settings.md: "may be at most 2^50".
// =====================================================================================================
const P50 = 2 ** 50;
const big = (h, max, pub = []) => run(file(D(h, 3, max, pub)), ['--format', 'json']);
for (const [h, max, label] of [
  [4, 2 ** 48, '4 x 2^48 = 2^50'], [1024, 2 ** 40, '1024 x 2^40 = 2^50'], [3, 375299968947541, '3 x 375299968947541 = 2^50 - 1'],
]) {
  // at most 2^50: accepted (nothing public here, so only notes: exit 0)
  const r = big(h, max);
  ok(h * max <= P50 && r.code === 0, `GF-48 ${label} -> not refused (exit 0)`, { code: r.code, stderr: r.stderr.slice(0, 200) });
}
for (const [h, max, label] of [
  [4, 2 ** 48 + 1, '4 x (2^48 + 1) = 2^50 + 4'], [1025, 2 ** 40, '1025 x 2^40'], [3, 375299968947542, '3 x 375299968947542 = 2^50 + 2'], [6, 10 ** 15, '6 x 10^15'],
]) {
  const r = big(h, max);
  ok(r.code === 2 && /holders|amounts/.test(r.stderr), `GF-48 ${label} -> exit 2 naming holders.max or amounts.max`, { code: r.code, stderr: r.stderr.slice(0, 200) });
}
for (const fact of ['at_least_goal', 'at_most_cap']) {
  // 6 holders x 500 is far below 2^50; only the goal or cap is too large.
  const at = big(6, 500, [g(fact, P50)]), over = big(6, 500, [g(fact, P50 + 1)]);
  ok(at.code === 0 || at.code === 1, `GF-48 ${fact} value 2^50 exactly -> not refused`, { code: at.code, stderr: at.stderr.slice(0, 200) });
  ok(over.code === 2 && /value|at_least_goal|at_most_cap|goal|cap/.test(over.stderr), `GF-48 ${fact} value 2^50 + 1 -> exit 2 naming the key`, { code: over.code, stderr: over.stderr.slice(0, 200) });
}
{
  // without --format json too, and the message is on standard error
  const r = run(file(D(6, 3, 10 ** 15, [])), []);
  ok(r.code === 2 && /holders|amounts/.test(r.stderr), 'GF-48 6 x 10^15, text output -> exit 2 naming the key', { code: r.code, stderr: r.stderr.slice(0, 200) });
}

finish('seventh-review');
