// Held-out tests: guarantees added by the third and fourth outside reviews (revealed amounts in
// floors, near goal/cap pairs, extreme totals, missing goal/cap values, cap + 1 floors, card Lists/Sets).
// covers: GF-27@13cc00
// covers: GF-28@b985ae
// covers: GF-30@aa09b5
// covers: GF-31@61f323
// covers: GF-33@1018f7
// covers: GF-34@a7d854
// (ninth review, re-read against the round-9 text: GF-34 now also names a Vector field and a Maybe argument; those are tested in ninth-review, the List/Set/Vector-argument checks here still hold.)
// covers: GF-36@9984cc
// covers: GF-19@12dbc9
// covers: GF-43@20c582
// covers: GF-49@ca0885
// (ninth review, re-read against the round-9 text: GF-49 now judges before any call; the answers here come once at the close with no earlier answer needed: unchanged.)
// covers: GF-50@5c64a0
// (second pass of 0.2.0: one value left is a LEAK only when it is likely, 1 time in 100 or more (GF-49, GF-33,
//  GF-30); a member's own amounts over every round count as known (GF-50, GF-43); GF-28 covers a goal above
//  the cap. The checks those words changed are re-worked by hand below, each with a case on either side.)
// (third pass: GF-30 counts both extremes again with other removes, 2 in (2 x max + 1)^k, and gives a goal and
//  cap that pin the total no GF-L17; GF-28's near-total is "checked as a public total for sums".)
// (0.2.0: GF-43 added member kinds to GF-L13 and GF-19 now counts a goal equal to amounts.max, so the
//  GF-27 checks name the kinds anyone can read, and GF-31's "clean" pair moved; see the comments there)
import { check, base, run, file, ok, finish, brief, L17 } from './_lib.mjs';

const kinds = (r, code) => r.find(code).map(f => f.variant);
const sev = (r, code, variant) => r.find(code).find(f => f.variant === variant)?.severity;
const g = (fact, value) => ({ fact, when: 'once', goal_set: 'before', asks: 1, ...(value === undefined ? {} : { value }) });
// a design without the baseline's GF-L17 acceptances, for tests about GF-L17 itself
const raw = over => { const d = base(over); delete d.accept; return d; };

// ---- GF-27: floors and ceilings count the hidden actors only
{
  // rounds of 3, max 1000, goal 1500: with no revealed actors k = 3, so no floor for anyone
  // (1500 - 2 x 1000 < 0) and no ceiling ("not met" is <= 1499, each amount still 0..1000).
  // 0.1.0 expected no GF-L13 at all. GF-43 (20c582) reports what a member learns when anyone has no
  // finding on that side (first worded "when it is more than anyone can tell"): a member who put in 0 and sees "met" knows the other two put in at least
  // 1500 - 1000 = 500 each (member_floor); one who put in 1000 and sees "not met" knows each of them put
  // in at most 1499 - 1000 = 499 (member_ceiling). Neither leaves one value: both NARROWS.
  const r = check(base({ holders: { max: 10 }, amounts: { max: 1000, stored_as: 'commitment' }, public: [g('at_least_goal', 1500)] }));
  ok(!kinds(r, 'GF-L13').includes('floor') && !kinds(r, 'GF-L13').includes('ceiling'), '(setup) GF-27 rounds of 3, nothing revealed, goal 1500 -> no GF-L13 floor or ceiling for anyone', r.findings);
  ok(kinds(r, 'GF-L13').length === 2 && sev(r, 'GF-L13', 'member_floor') === 'narrows' && sev(r, 'GF-L13', 'member_ceiling') === 'narrows',
    'GF-43 the same design -> member_floor (500, own 0) and member_ceiling (499, own 1000), both NARROWS, nothing else', r.find('GF-L13'));
  // The member_floor names 500. The member_ceiling named 499 (own amount 1000 in one round). GF-50 (5c64a0)
  // and GF-43 (20c582) now count "the member's own amounts over every round": over two rounds they can add
  // up to 1499, and "not met" (total <= 1499) then leaves the 4 others exactly 0, which says more than "at
  // most 499". rules.md: the finding names "the known sum at which the bound is tightest". One value, but
  // 1 in 1001^4: NARROWS (GF-49), as asserted above.
  const mf = r.find('GF-L13').find(f => f.variant === 'member_floor'), mc = r.find('GF-L13').find(f => f.variant === 'member_ceiling');
  ok(/\b500\b/.test(mf?.what ?? '') && /\b1499\b/.test(`${mc?.what} ${mc?.why}`) && /\b0\b/.test(mc?.what ?? ''),
    'GF-43 the member findings name 500 (floor, own 0) and the own sum 1499 that leaves the others 0 (ceiling)', r.find('GF-L13'));
}
// The member kinds above fire with nothing revealed, so "GF-L13 reported" no longer shows that revealed
// amounts were subtracted (GF-27). These checks now ask for a kind anyone can read (floor or ceiling),
// which the unrevealed design above does not have.
const anyoneKind = r => kinds(r, 'GF-L13').some(k => k === 'floor' || k === 'ceiling');
for (const [min, shown] of [[3, 2], [4, 2]]) {
  const r = check(base({ holders: { max: 10 }, rounds: { min_per_round: min }, amounts: { max: 1000, stored_as: 'commitment' },
    public: [g('at_least_goal', 1500), { fact: 'amount', holders: shown }] }));
  ok(anyoneKind(r), `GF-27 rounds of ${min} with ${shown} revealed (${min - shown} hidden), goal 1500 -> GF-L13 floor or ceiling reported to anyone`, r.findings);
}
{
  const r = check(base({ holders: { max: 10 }, rounds: { min_per_round: 3 }, amounts: { max: 1000, stored_as: 'commitment' },
    public: [g('at_most_cap', 2500), { fact: 'amount', holders: 2 }] }));
  ok(anyoneKind(r), 'GF-27 rounds of 3 with 2 revealed, cap 2500 -> GF-L13 floor or ceiling reported to anyone', r.findings);
}

// ---- GF-28: goal and cap less than amounts.max apart (GF-L16)
const pair = (min, goal, cap, max = 500) => base({ holders: { max: 10 }, rounds: { min_per_round: min }, amounts: { max, stored_as: 'commitment' },
  public: [g('at_least_goal', goal), g('at_most_cap', cap)] });
{
  const r = check(pair(4, 500, 999));
  ok(r.has('GF-L16') && r.find('GF-L16')[0].severity === 'leak', 'GF-28 goal 500, cap 999 (gap 499 < max 500) -> GF-L16 leak', brief(r));
}
{
  const r = check(pair(4, 500, 1000));
  ok(!r.has('GF-L16') && !r.has('GF-L15'), 'GF-28 goal 500, cap 1000 (gap = max) -> no GF-L16', brief(r));
}
{
  const r = check(pair(1, 500, 600));
  ok(r.has('GF-L16') && (r.has('GF-L02') || r.has('GF-L03')), 'GF-28 near-total with rounds of 1 -> GF-L16, then checked: GF-L02/L03', brief(r));
}
{
  // GF-28 (b985ae) has "in either order (with the cap below the goal the two answers are "not met" and
  // "over the cap")". goal 999, cap 500, 499 apart: the total is 501..998 -> GF-L16.
  const r = check(pair(4, 999, 500));
  ok(r.has('GF-L16') && r.find('GF-L16')[0].severity === 'leak', 'GF-28 goal 999 ABOVE cap 500 (499 apart < max 500) -> GF-L16 leak', brief(r));
  // far outside: goal 1600, cap 500, 1100 apart: "not met" and "over the cap" leave 1099 totals -> no GF-L16.
  const far = check(pair(4, 1600, 500));
  ok(!far.has('GF-L16') && !far.has('GF-L15'), 'GF-28 goal 1600 above cap 500 (1100 apart, max 500) -> no GF-L16', brief(far));
  // "that near-total is then checked like any other": rounds of 1 -> one actor's amount, to within the gap.
  const one = check(pair(1, 600, 500));
  ok(one.has('GF-L16') && (one.has('GF-L02') || one.has('GF-L03')), 'GF-28 goal 600 above cap 500, rounds of 1 -> GF-L16, then checked: GF-L02/L03', brief(one));
}

// ---- GF-30: a total at its lowest or highest gives every hidden amount away (GF-L17)
const tot = (min, max, extra = {}) => raw({ holders: { max: 10 }, rounds: { min_per_round: min }, amounts: { max, stored_as: 'commitment' }, ...extra });
{
  const r = check(tot(3, 4)); // (4+1)^3 = 125 <= 200; member (4+1)^2 = 25
  ok(sev(r, 'GF-L17', 'all') === 'leak' && sev(r, 'GF-L17', 'member') === 'leak', 'GF-30 rounds of 3, max 4 -> GF-L17 all and member, both LEAK', r.find('GF-L17'));
}
{
  const r = check(tot(3, 5)); // 6^3 = 216 > 200; member 6^2 = 36
  ok(sev(r, 'GF-L17', 'all') === 'narrows' && sev(r, 'GF-L17', 'member') === 'leak', 'GF-30 rounds of 3, max 5 -> all NARROWS (216), member LEAK (36)', r.find('GF-L17'));
}
{
  const r = check(tot(3, 500));
  ok(sev(r, 'GF-L17', 'all') === 'narrows' && sev(r, 'GF-L17', 'member') === 'narrows', 'GF-30 rounds of 3, max 500 -> both NARROWS', r.find('GF-L17'));
  ok(r.code === 1, 'GF-30 NARROWS still fails the run until accepted', brief(r));
}
{
  const r = check(tot(2, 13)); // 14^2 = 196
  ok(sev(r, 'GF-L17', 'all') === 'leak' && !kinds(r, 'GF-L17').includes('member'), 'GF-30 rounds of 2, max 13 -> all LEAK (196), no member kind (2 hidden seats)', r.find('GF-L17'));
}
{
  const r = check(tot(2, 14)); // 15^2 = 225
  ok(sev(r, 'GF-L17', 'all') === 'narrows', 'GF-30 rounds of 2, max 14 -> all NARROWS (225)', r.find('GF-L17'));
}
// GF-30 (aa09b5): "LEAK when that is likely (1 in 100 or more with amounts spread evenly), NARROWS otherwise;
// with removes, for net changes (0 to max when holders take back only their own, -max to max otherwise)."
// rules.md GF-L17: adds only, 2 in (max + 1)^k (both extremes; the checks above: 2 in 125, 2 in 216, 2 in 196,
// 2 in 225). Other removes: "the extremes being a round that moves the total by -k x max or k x max:
// 2 in (2 x max + 1)^k".
// History of this check: first 2 in 125 (LEAK); then 14e53d said "only the highest total counts" (1 in 125,
// NARROWS), which the eighth review reported as too low, since a round that takes k x max out is as exact as
// one that puts it in. Third pass, by the words above: 2 in 125 = 1.6%: LEAK again.
const rm = { operations: ['add', 'remove'], circuits: 'one', remove_rule: { who: 'organiser' } };
{
  const r = check(tot(3, 2, rm)); // 2 in (2*2+1)^3 = 125
  ok(sev(r, 'GF-L17', 'all') === 'leak' && sev(r, 'GF-L17', 'member') === 'leak', 'GF-30 organiser removes, rounds of 3, max 2 -> 2 in (2x2+1)^3 = 125 -> all LEAK; member 2 in 25 -> LEAK', r.find('GF-L17'));
  ok(/lowest/.test(r.find('GF-L17').find(f => f.variant === 'all')?.what ?? '') && /highest/.test(r.find('GF-L17').find(f => f.variant === 'all')?.what ?? ''), 'GF-30 organiser removes: the finding speaks of the lowest and the highest', r.find('GF-L17'));
}
{
  const r = check(tot(3, 1, rm)); // 2 in 3^3 = 27
  ok(sev(r, 'GF-L17', 'all') === 'leak', 'GF-30 organiser removes, rounds of 3, max 1 -> 2 in 3^3 = 27 -> all LEAK', r.find('GF-L17'));
}
{
  // rounds of 2: max 6 -> 2 in 13^2 = 169 = 1.18%: LEAK. max 7 -> 2 in 15^2 = 225 = 0.89%: NARROWS.
  // (max 5, 2 in 121, was NARROWS under "only the highest": now LEAK.)
  const a = check(tot(2, 4, rm)), b = check(tot(2, 5, rm)), c = check(tot(2, 6, rm)), d = check(tot(2, 7, rm));
  ok(sev(a, 'GF-L17', 'all') === 'leak', 'GF-30 organiser removes, rounds of 2, max 4 -> 2 in 81 -> all LEAK', a.find('GF-L17'));
  ok(sev(b, 'GF-L17', 'all') === 'leak', 'GF-30 organiser removes, rounds of 2, max 5 -> 2 in 121 -> all LEAK', b.find('GF-L17'));
  ok(sev(c, 'GF-L17', 'all') === 'leak', 'GF-30 organiser removes, rounds of 2, max 6 -> 2 in 169 -> all LEAK', c.find('GF-L17'));
  ok(sev(d, 'GF-L17', 'all') === 'narrows', 'GF-30 organiser removes, rounds of 2, max 7 -> 2 in 225 -> all NARROWS', d.find('GF-L17'));
}
{
  const r = check(tot(3, 3, rm)); // 7^3 = 343
  ok(sev(r, 'GF-L17', 'all') === 'narrows', 'GF-30 with removes, rounds of 3, max 3 -> 343 -> all NARROWS', r.find('GF-L17'));
}
{
  // holders take back only their own (never a whole deposit, so no GF-L12): a net change is 0..max (GF-51),
  // "same figure" as adds (rules.md): 2 in (max + 1)^k. max 4: 2 in 125 -> LEAK; max 5: 2 in 216 -> NARROWS.
  const own = { operations: ['add', 'remove'], circuits: 'one', remove_rule: { who: 'holder_own', whole: false } };
  const a = check(tot(3, 4, own)), b = check(tot(3, 5, own));
  ok(sev(a, 'GF-L17', 'all') === 'leak', 'GF-30 holders remove their own, rounds of 3, max 4 -> 2 in 125 -> all LEAK', a.find('GF-L17'));
  ok(sev(b, 'GF-L17', 'all') === 'narrows', 'GF-30 holders remove their own, rounds of 3, max 5 -> 2 in 216 -> all NARROWS', b.find('GF-L17'));
}
{
  const r = check(tot(3, 500, { public: [{ fact: 'total', when: 'once' }] }));
  ok(kinds(r, 'GF-L17').includes('all'), 'GF-30 total published once -> GF-L17', r.find('GF-L17'));
}
{
  // third pass. Was: goal = cap pins the total -> GF-L15 and GF-L17. GF-30 (aa09b5): "A goal and a cap that
  // pin the total get no GF-L17: what their answers say about one amount is GF-L13's." (rules.md: they
  // publish the total at one value only, 700 here, never at 0 or 3 x 500.)
  const r = check(tot(3, 500, { public: [g('at_least_goal', 700), g('at_most_cap', 700)] }));
  ok(r.has('GF-L15') && !r.has('GF-L17'), 'GF-30 goal = cap pins the total -> GF-L15, and no GF-L17', brief(r));
  // the same pair next to a total the design publishes itself: that total has extremes -> GF-L17.
  const withTotal = check(tot(3, 500, { public: [g('at_least_goal', 700), g('at_most_cap', 700), { fact: 'total', when: 'once' }] }));
  ok(withTotal.has('GF-L15') && kinds(withTotal, 'GF-L17').includes('all'), 'GF-30 goal = cap plus a total published once -> GF-L15, and GF-L17 for the total', brief(withTotal));
  // "what their answers say about one amount is GF-L13's": a pair pinned at the highest total, goal = cap =
  // 3 x max. max 3 (9): "met" leaves exactly 3 each, 1 in 64: GF-L13 floor LEAK. max 4 (12): 1 in 125: NARROWS.
  const hi = (max) => check(tot(3, max, { public: [g('at_least_goal', 3 * max), g('at_most_cap', 3 * max)] }));
  ok(sev(hi(3), 'GF-L13', 'floor') === 'leak' && !hi(3).has('GF-L17'), 'GF-30 goal 9 = cap 9, max 3 -> the pinned total is the highest: GF-L13 floor LEAK, no GF-L17', hi(3).find('GF-L13'));
  ok(sev(hi(4), 'GF-L13', 'floor') === 'narrows' && !hi(4).has('GF-L17'), 'GF-30 goal 12 = cap 12, max 4 -> GF-L13 floor NARROWS (1 in 125), no GF-L17', hi(4).find('GF-L13'));
}
{
  const r = check(tot(3, 500, { public: [g('at_least_goal', 700)] }));
  ok(!r.has('GF-L17'), 'GF-30 a goal alone (no total pinned) -> no GF-L17', brief(r));
}
{
  const r = check({ ...tot(3, 500), accept: [{ rule: 'GF-L17', variant: 'all', severity: 'narrows', why: 'Extremes are rare enough here.' }] });
  ok(r.code === 1 && r.find('GF-L17').some(f => f.variant === 'member' && !f.accepted), 'GF-30 accepting GF-L17 all leaves member open', r.find('GF-L17'));
}
{
  const r = check({ ...tot(3, 500), accept: [...L17] });
  ok(r.code === 0, 'GF-30 accepting GF-L17 all and member with reasons -> exit 0', brief(r));
}

// ---- GF-31: goal and cap together need both values (GF-D02)
for (const [label, gv, cv] of [['neither value', undefined, undefined], ['no goal value', undefined, 1499], ['no cap value', 500, undefined]]) {
  const r = check(base({ holders: { max: 10 }, rounds: { min_per_round: 4 }, public: [g('at_least_goal', gv), g('at_most_cap', cv)] }));
  ok(r.has('GF-D02') && r.find('GF-D02')[0].severity === 'design' && r.code === 1, `GF-31 goal and cap, ${label} -> GF-D02, exit 1`, brief(r));
}
{
  // 0.1.0: rounds of 4, max 500, goal 500, cap 1499 -> no GF-D02 and exit 0. GF-31 still holds (no
  // GF-D02), but the design is no longer finding-free under 0.2.0's promises, worked by hand:
  //  GF-19 (12dbc9) "a goal equal to amounts.max counts": "not met" is <= 499, ceiling 499, NARROWS.
  //  GF-43 (20c582), GF-49 (1eacff), second pass:
  //   goal: a member who put in 499 and sees "not met" knows the other three put in 0. One value, but 1 in
  //    501^3: rare, not a LEAK, and anyone already has a ceiling about the goal -> no member kind.
  //   cap: a member who put in 0 and sees "over the cap" (>= 1500) knows the other three put in 500 each:
  //    one value, rare -> member_floor NARROWS (anyone has no floor: 1500 - 3x500 = 0).
  //    A member whose own amounts over three rounds add up to 1499 (GF-50) and who sees "under the cap"
  //    knows the 9 others put in 0 -> member_ceiling NARROWS about the cap (anyone has no ceiling from it).
  //  Nothing else: "met" needs 500 - 3x500 < 0 (member: 500 - 2x500 < 0). Gap 999 >= 500: no GF-L16.
  const r = check(base({ holders: { max: 10 }, rounds: { min_per_round: 4 }, public: [g('at_least_goal', 500), g('at_most_cap', 1499)] }));
  const open = r.findings.filter(f => f.severity !== 'note' && !f.accepted).map(f => `${f.code}:${f.variant}:${f.about}:${f.severity}`).sort();
  ok(!r.has('GF-D02') && r.code === 1 && open.join(' ') === 'GF-L13:ceiling:at_least_goal:narrows GF-L13:member_ceiling:at_most_cap:narrows GF-L13:member_floor:at_most_cap:narrows',
    'GF-31 goal 500 and cap 1499 with both values -> no GF-D02; the open findings are exactly the three GF-L13 of GF-19/GF-43/GF-50, all NARROWS', { code: r.code, open });
  // The same pair with small amounts (rounds of 4: a member sees 3 others; max 3 -> 1 in 4^3 = 64: likely):
  // goal 3 = max, cap 8 = 3 x max - 1. goal: ceiling 2 for anyone (NARROWS); the member with 2 who sees "not
  // met" knows the other three put in 0: LEAK for the member only -> member_ceiling LEAK. cap: member with 0
  // who sees "over" (>= 9): the others are 3 each -> member_floor LEAK; own 8 over three rounds: NARROWS.
  const sm = check(base({ holders: { max: 10 }, rounds: { min_per_round: 4 }, amounts: { max: 3, stored_as: 'commitment' }, public: [g('at_least_goal', 3), g('at_most_cap', 8)] }));
  const openSm = sm.findings.filter(f => f.severity !== 'note' && !f.accepted).map(f => `${f.code}:${f.variant}:${f.about}:${f.severity}`).sort();
  ok(!sm.has('GF-D02') && openSm.join(' ') === 'GF-L13:ceiling:at_least_goal:narrows GF-L13:member_ceiling:at_least_goal:leak GF-L13:member_ceiling:at_most_cap:narrows GF-L13:member_floor:at_most_cap:leak',
    'GF-31 the same shape with max 3 (goal 3, cap 8) -> the member kinds are LEAK (1 in 64), no GF-D02', { code: sm.code, openSm });
}
{
  // The exit-0 half of the old check: rounds of 6, max 500, goal 1001, cap 1999 (anyone: 1001 - 5x500 < 0,
  // 2000 - 5x500 < 0, ceilings 1000 and 1999 >= 500; member in one round: 1001 - 4x500 < 0, 2000 - 4x500 = 0,
  // 1000 - 500 >= 500; gap 998 >= 500). Within one round the README's words leave it clean. GF-50 (5c64a0)
  // counts a member's own amounts over all rounds: own 1000 over two rounds and "not met" leaves the 10
  // others 0; own 1999 over four rounds and "under the cap" leaves the 20 others 0. Two member_ceiling
  // findings, NARROWS (rare). Any goal or cap with a value has this one, so exit 0 needs them accepted.
  const d = base({ holders: { max: 12 }, rounds: { min_per_round: 6 }, public: [g('at_least_goal', 1001), g('at_most_cap', 1999)] });
  const r = check(d);
  const open = r.findings.filter(f => f.severity !== 'note' && !f.accepted).map(f => `${f.code}:${f.variant}:${f.about}:${f.severity}`).sort();
  ok(!r.has('GF-D02') && open.join(' ') === 'GF-L13:member_ceiling:at_least_goal:narrows GF-L13:member_ceiling:at_most_cap:narrows',
    'GF-31 goal 1001 and cap 1999, rounds of 6, both values -> no GF-D02; only the two member_ceiling NARROWS of GF-50', { code: r.code, open });
  const mc = about => ({ rule: 'GF-L13', variant: 'member_ceiling', about, severity: 'narrows', why: 'Nobody here adds up to the whole goal or cap alone.' });
  const acc = check({ ...d, accept: [...L17, mc('at_least_goal'), mc('at_most_cap')] });
  ok(!acc.has('GF-D02') && acc.code === 0, 'GF-31 the same with both member_ceiling accepted -> no GF-D02, exit 0', brief(acc));
}
{
  const r = check(base({ public: [g('at_most_cap')] }));
  // (third pass: a cap alone without its value used to get the GF-N05 note; GF-36 (9984cc) makes it GF-D03. Still no GF-D02.)
  ok(!r.has('GF-D02') && r.has('GF-D03'), 'GF-31 a cap alone without its value -> no GF-D02 (GF-D03 instead, GF-36)', brief(r));
}

// ---- GF-33 (b811c3): "Over the cap" floors are counted from cap + 1, and a "not met" or "under the cap"
// that leaves only 0 for every amount is reported as exact (GF-L13): a LEAK when that is likely (GF-49),
// NARROWS when it is rare. Before, it was a LEAK whenever it could happen. Rounds of 3 -> 3 hidden amounts:
//  max 1000: 1 in 1001^3 -> NARROWS, the finding still says every amount is 0.
//  max 3: 1 in 4^3 = 64 -> LEAK.   max 4: 1 in 5^3 = 125 -> NARROWS.
const one = (fact, value, max = 1000) => base({ holders: { max: 8 }, amounts: { max, stored_as: 'commitment' }, public: [g(fact, value)] });
const says0 = r => / is 0\b/.test(r.find('GF-L13').find(f => f.variant === 'ceiling')?.what ?? '');
for (const [fact, value, label] of [['at_most_cap', 0, 'cap 0: "under the cap"'], ['at_least_goal', 1, 'goal 1: "not met"']]) {
  const r = check(one(fact, value));
  ok(sev(r, 'GF-L13', 'ceiling') === 'narrows' && says0(r), `GF-33 ${label} leaves only 0, max 1000 -> GF-L13 ceiling says 0; 1 in 1001^3 is rare -> NARROWS`, r.find('GF-L13'));
  const likely = check(one(fact, value, 3)), rare = check(one(fact, value, 4));
  ok(sev(likely, 'GF-L13', 'ceiling') === 'leak' && says0(likely), `GF-33 ${label} leaves only 0, max 3 -> 1 in 64 -> GF-L13 ceiling LEAK`, likely.find('GF-L13'));
  ok(sev(rare, 'GF-L13', 'ceiling') === 'narrows' && says0(rare), `GF-33 ${label} leaves only 0, max 4 -> 1 in 125 -> GF-L13 ceiling NARROWS`, rare.find('GF-L13'));
}
{
  const r = check(one('at_least_goal', 2));
  ok(sev(r, 'GF-L13', 'ceiling') === 'narrows', 'GF-33 goal 2: "not met" leaves 0 or 1 -> ceiling NARROWS', r.find('GF-L13'));
}
{
  // rounds of 3, max 1000: cap 2000 -> over means >= 2001 -> floor 1; goal 2000 -> no floor
  const c = check(one('at_most_cap', 2000)), gl = check(one('at_least_goal', 2000));
  ok(kinds(c, 'GF-L13').includes('floor') && !kinds(gl, 'GF-L13').includes('floor'), 'GF-33 cap 2000 gives a floor (from 2001), goal 2000 does not', { cap: c.find('GF-L13'), goal: gl.find('GF-L13') });
}

// ---- GF-34: SPEC card Lists and Sets of numbers; Vector of numbers as a number argument
function card(fields, circuits) {
  return ['# SPEC — Held-out Grain Log', '', '## Public ledger fields', '', '| Field | Type | Written by | Why public |', '|---|---|---|---|',
    ...fields.map(([n, t, w]) => `| \`${n}\` | \`${t}\` | ${w} | needed |`), '',
    '## Circuits', '', '| Circuit | Caller | Args | Effect | Asserts |', '|---|---|---|---|---|',
    ...circuits.map(([n, a]) => `| \`${n}\` | anyone | ${a} | writes | — |`), '', '## Accepted leaks', '', '- Nothing yet.', ''].join('\n');
}
const runCard = c => { const r = run(file(c, 'SPEC.md'), ['--format', 'json']); const f = r.json?.findings ?? [];
  return { ...r, findings: f, l07: name => f.some(x => x.code === 'GF-L07' && (x.fields ?? []).includes(name)) }; };
{
  const r = runCard(card([['weighings', 'List<Uint<64>>', '`weigh`']], [['weigh', '`kg: Uint<64>`']]));
  ok(r.l07('weighings') && r.code === 1, 'GF-34 List<Uint<64>> written from a Uint argument -> GF-L07', r.findings);
}
{
  const r = runCard(card([['sizes', 'Set<Field>', '`note`']], [['note', '`size: Field`']]));
  ok(r.l07('sizes'), 'GF-34 Set<Field> written from a Field argument -> GF-L07', r.findings);
}
{
  const r = runCard(card([['loads', 'List<Uint<32>>', '`haul`']], [['haul', '`bags: Vector<3, Uint<32>>`']]));
  ok(r.l07('loads'), 'GF-34 List of numbers written from a Vector of numbers -> GF-L07', r.findings);
}
{
  const r = runCard(card([['bins', 'Counter', '`fill`']], [['fill', '`parts: Vector<4, Uint<16>>`']]));
  ok(r.l07('bins'), 'GF-34 Counter written from a Vector<4, Uint<16>> argument (a number argument) -> GF-L07', r.findings);
}
{
  const r = runCard(card([['seen', 'Set<Bytes<32>>', '`mark`']], [['mark', '`id: Bytes<32>`']]));
  ok(!r.l07('seen'), 'GF-34 Set<Bytes<32>> written from a Bytes argument -> no GF-L07', r.findings);
}
{
  const r = runCard(card([['stamps', 'List<Uint<64>>', '`stamp`']], [['stamp', '`id: Bytes<32>`']]));
  ok(!r.l07('stamps'), 'GF-34 List of numbers written by a circuit with no number argument -> no GF-L07', r.findings);
}

finish('third-review');
