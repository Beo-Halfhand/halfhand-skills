// Held-out tests, ninth review: the promises round 9 added (GF-58 to GF-62) and the changed parts of the ones it
// reworded (GF-16, GF-34, GF-42, GF-44, GF-49).
// Written from README.md, SKILL.md and references/ alone; the checker is run as a black box. Every expected
// answer was worked out by hand from the README's words before the checker was run; the working is in the
// comment above each check. Where the checker disagrees and the README still reads the way the comment says,
// the check is left failing and marked "KNOWN FAILING" (reported to the builder of the checker).
// covers: GF-16@25714f
// covers: GF-34@a7d854
// covers: GF-69@1fe434
// (fifteenth review: GF-69 is new. Two GF-34 cases "just outside" are a Counter and a Vector of numbers that the card says
//  nothing about, so no GF-L07 as before, but now a GF-L19.)
// covers: GF-42@d38170
// covers: GF-44@058032
// covers: GF-49@ca0885
// covers: GF-58@f91451
// covers: GF-59@fc84af
// covers: GF-60@55ba43
// covers: GF-61@5bb651
// covers: GF-62@f75c71
// covers: GF-63@63ba04
// Tenth review (round 10): GF-63 added. Where a round can hold more hidden amounts than are counted (rounds of
// 1 to 6 with 6 holders at amounts to 100), "a bound that can only be high decides and the finding says so: it
// can call a LEAK that the count would not". Checks that assumed the one-answer figure would stand there, or
// that a ceiling's own window carried the LEAK, are marked "Tenth review: stale, rewritten". Re-read against
// d57d3c (the figure is the largest per-amount share, not the share for some amount or other): in every design
// rewritten here the largest share is the one amount the comment names, so the numbers stand.
// Eleventh review: GF-44 (058032) and GF-63 (3e34e4) re-read; every check stands. Goal 150 and cap 10 at amounts to 99:
// a round-end total of one given number is at most about 1 in 50 after any number of rounds, times 1 in 100: NARROWS,
// and LEAK where a round of known actors alone can put it there. No check here expects a bound after a round-end total.
// Twelfth review: GF-63 (63ba04) re-read: it now points to GF-64 for what is not counted;
// every check stands.
// Thirteenth review: GF-60 (55ba43) re-read: it now says that only amounts under the goal, or up to the cap, are found, and
// that a LEAK needs one amount to be that low 1 time in 100 or more. The checks here use a goal or cap of 1000 with
// amounts to 100: every amount is under it, so every LEAK stands, and two or more hidden holders are NARROWS as before.
// The low goals and caps are in thirteenth-review.test.mjs. The tags in the text now name GF-63 as it reads today.
import { check, base, run, file, ok, finish, brief } from './_lib.mjs';

// ---- helpers (as in eighth-review)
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
const range = (low, high, when = 'round_end') => ({ fact: 'in_range', when, bounds_set: 'before', asks: 1, ...(low === undefined ? {} : { low, high }) });
const OWN = { operations: ['add', 'remove'], circuits: 'one', remove_rule: { who: 'holder_own', whole: false } };
const ORG = { operations: ['add', 'remove'], circuits: 'one', remove_rule: { who: 'organiser' } };
const one = (r, code, variant) => r.find(code).find(f => f.variant === variant);
const sev = (r, code, variant) => one(r, code, variant)?.severity;
const text = f => `${f?.what ?? ''} ${f?.why ?? ''}`;
const anyoneKinds = r => r.find('GF-L13').filter(f => f.variant === 'floor' || f.variant === 'ceiling').map(f => `${f.variant}:${f.severity}`).sort().join(' ');
const names = (f, n) => !!f && new RegExp(`(^|[^0-9.,])${n}([^0-9]|$)`).test(text(f));
// Tenth review (GF-63@63ba04): a figure that is a bound ("a bound that can only be high ... the finding says
// so"), and the "at most about x%" it names.
const bound = f => /bound that can only be high/.test(text(f)) && /at most about/.test(text(f)) && /can be lower/.test(text(f));
const boundPct = f => Number((text(f).match(/at most about ([0-9.]+)%/) ?? [])[1]);
// NARROWS, or a LEAK that only a bound calls, with the bound at least the hand count (in percent).
const narrowsOrBound = (f, pct) => f?.severity === 'narrows' || (f?.severity === 'leak' && bound(f) && boundPct(f) >= pct);
const C = d => {
  const r = check(d);
  if (r.code !== 0 && r.code !== 1) ok(false, `the design was not judged (exit ${r.code}): ${JSON.stringify(d.public)}`, r.stderr.slice(0, 300));
  return r;
};

// =====================================================================================================
// GF-42 (d38170), the changed parts: "... or when the change at which a goal or cap turns shows the others
// paid; with per_slot each slot's "not paid" is that actor's 0, likely for at least one of h hidden holders as
// 1 − (1 − 1/(amounts.max + 1))^h. A LEAK when that is likely (GF-49), NARROWS with the rare case still named."
// =====================================================================================================
{
  // per_slot, h hidden holders (holders.max less the revealed ones). LEAK when 1 - (max/(max+1))^h >= 1/100.
  //  h = 6: max 596: 1 - (596/597)^6 = 1.0008%: LEAK.   max 597: 1 - (597/598)^6 = 0.9992%: NARROWS.
  //  h = 3: max 297: 1 - (297/298)^3 = 1.0033%: LEAK.   max 298: 1 - (298/299)^3 = 0.99999%: NARROWS.
  //  (one slot alone would be 1 in 101 at max 100; h holders each get a slot, hence the power.)
  // Tenth review: this check failed against round 10's first checker (6 holders, 3 revealed, max 298 was called
  // a LEAK by "a bound that can only be high: at most about 1.00%"), was reported unchanged, and passes now.
  // GF-42 (d38170) gives the per_slot figure itself, 1 - (1 - 1/299)^3 = 0.99999%; rules.md (d57d3c's bound
  // paragraph): with nothing published about the round's sum "only a slot's own "not paid" (per slot) leaves it
  // at a value, 0".
  for (const [h, n, lk, nr] of [[6, 0, 596, 597], [3, 0, 297, 298], [6, 3, 297, 298]]) {
    const pub = m => [paid('round_end', true), ...(n ? [shown(n)] : [])];
    const a = C(D(h, 3, lk, pub(lk))), b = C(D(h, 3, nr, pub(nr)));
    const lbl = `${h} holders${n ? `, ${n} revealed` : ''} (h = ${h - n})`;
    ok(sev(a, 'GF-L09', 'floor') === 'leak', `GF-42 per_slot, ${lbl}, max ${lk} -> floor LEAK (1 - (1 - 1/${lk + 1})^${h - n} >= 1%)`, a.find('GF-L09'));
    ok(sev(b, 'GF-L09', 'floor') === 'narrows' && /not paid/.test(text(one(b, 'GF-L09', 'floor'))) && names(one(b, 'GF-L09', 'floor'), 0),
      `GF-42 per_slot, ${lbl}, max ${nr} -> floor NARROWS, the rare "not paid" is 0 still named`, b.find('GF-L09'));
    ok(sev(a, 'GF-L09', 'who') === 'leak' && sev(b, 'GF-L09', 'who') === 'leak', `GF-42/GF-07 per_slot, ${lbl} -> kind who stays a LEAK on both sides`);
  }
  // the control: the same 3 holders, max 297, one group yes/no: a "no" could be any of three: NARROWS.
  ok(sev(C(D(3, 3, 297, [paid('round_end', false)])), 'GF-L09', 'floor') === 'narrows', 'GF-42 (control) a group yes/no, 3 holders, max 297 -> floor NARROWS (a "no" names nobody)');
}
{
  // "the change at which a goal or cap turns shows the others paid". A cap of 0 after every change turns to
  // "over the cap" at the first change of 1 or more. Rounds of 3: a member who paid, actor A and actor B. If
  // the cap turns at A's change (before the member pays), A is seen to have paid, and a "no" at the round end
  // is B's 0. Before any call (GF-49): A's change 1 or more, max in max + 1; B's 0, 1 in max + 1:
  // max / (max + 1)^2. max 97: 97 / 9604 = 1.010%: LEAK. max 98: 98 / 9801 = 0.9999%: NARROWS.
  const t = (min, max) => C(D(6, min, max, [paid(), cap(0, 'every_change')]));
  ok(sev(t(3, 97), 'GF-L09', 'floor') === 'leak', 'GF-42/GF-49 cap 0 after every change + everyone paid, rounds of 3, max 97 -> the turn shows one payer, a "no" is the last one\'s 0: 97 in 9604: floor LEAK', t(3, 97).find('GF-L09'));
  ok(sev(t(3, 98), 'GF-L09', 'floor') === 'narrows', 'GF-42/GF-49 the same, max 98 -> 98 in 9801: floor NARROWS', t(3, 98).find('GF-L09'));
  // rounds of 4: the turn shows one payer, which leaves the member and two others: a "no" names neither,
  // even with small amounts.
  ok(sev(t(4, 9), 'GF-L09', 'floor') === 'narrows', 'GF-42 the same in rounds of 4, max 9 -> two others could be the one: floor NARROWS', t(4, 9).find('GF-L09'));
}

// =====================================================================================================
// GF-44 (7b43e0), the changed part: "... compared with a number anyone can read (GF-L13). That needs the total
// to sit at one value first, which is counted in its chance before any call (GF-49): NARROWS unless a round
// can be made of known actors alone, and certain when it happens."
// Design: 6 holders, rounds of 3, max 99, a goal of 150 (or a cap of 10) after every change, a total at each
// round end.
// =====================================================================================================
{
  // Nothing revealed: a round-end total of exactly 149 takes three hidden amounts adding up to 149 (7500 of
  // 10^6: C(151,2) less 3 x C(51,2)), then the next change 0 (1 in 100): 0.0075%. NARROWS for anyone.
  // 3 revealed: a round of the 3 known actors alone is allowed, its total is theirs, so "known amounts at their
  // worst" put it at exactly 149 with certainty; the next hidden change and "not met": 0, 1 in 100: LEAK.
  const hid = C(D(6, 3, 99, [goal(150, 'every_change'), total('round_end')]));
  const kno = C(D(6, 3, 99, [goal(150, 'every_change'), total('round_end'), shown(3)]));
  ok(anyoneKinds(hid) === 'ceiling:narrows floor:narrows', 'GF-44 goal 150 after every change + total at round end, max 99, nothing revealed -> floor and ceiling NARROWS (the total must first sit at 149 or 51)', hid.find('GF-L13'));
  ok(sev(kno, 'GF-L13', 'ceiling') === 'leak' && names(one(kno, 'GF-L13', 'ceiling'), 149), 'GF-44 the same with 3 revealed (a round of known actors alone) -> ceiling LEAK: the known total 149, then a "not met" is 0 (1 in 100)', kno.find('GF-L13'));
  // the cap: a known round total of exactly 10, then "under the cap": the next change is 0.
  const chid = C(D(6, 3, 99, [cap(10, 'every_change'), total('round_end')]));
  const ckno = C(D(6, 3, 99, [cap(10, 'every_change'), total('round_end'), shown(3)]));
  ok(sev(chid, 'GF-L13', 'ceiling') === 'narrows' && sev(ckno, 'GF-L13', 'ceiling') === 'leak',
    'GF-44 cap 10 after every change + total at round end, max 99 -> ceiling NARROWS with nothing revealed, LEAK with a round of 3 known actors', { hidden: chid.find('GF-L13'), known: ckno.find('GF-L13') });
}

// =====================================================================================================
// GF-49 (ca0885), the changed part: "1 time in 100 or more before any call ... or n in when n answers or totals
// in one round can each leave it one value (GF-59); a case that needs an earlier answer or total to have left
// the running total at one value counts that chance too."
// =====================================================================================================
{
  // The same floor, exactly 3 for each of 3 amounts (max 3), with and without an earlier answer it depends on.
  //  cap 8 answered once, rounds of 3: "over the cap" (9 or more) from the start is 3, 3, 3: 1 in 64: LEAK.
  //  goal 3 and cap 10 at each round end, 3 holders: "not met" (2 or less) then "over the cap" (11 or more):
  //   the round in between is 3, 3, 3 only if round 1 sat at exactly 2: 6 of 64, then 1 in 64: 6 in 4096 =
  //   0.15% before any call: NARROWS, still exact.
  const alone = C(D(6, 3, 3, [cap(8)]));
  const after = C(D(3, 3, 3, [goal(3, 'round_end'), cap(10, 'round_end')]));
  ok(sev(alone, 'GF-L13', 'floor') === 'leak' && /exactly 3\b/.test(one(alone, 'GF-L13', 'floor')?.what ?? ''), 'GF-49 cap 8 once, max 3, rounds of 3 -> floor exactly 3, needs nothing earlier: 1 in 64: LEAK', alone.find('GF-L13'));
  ok(sev(after, 'GF-L13', 'floor') === 'narrows' && /exactly 3\b/.test(one(after, 'GF-L13', 'floor')?.what ?? ''), 'GF-49 the same floor after a "not met" at round 1 -> it needs round 1 at exactly 2 first: 6 in 4096: NARROWS, still exact', after.find('GF-L13'));
  // a goal after every change and a total at the close, max 9 / max 49: the ceiling ("met", then a closing total
  // equal to the goal: the change after it is 0) needs the "met" to land on exactly the goal. A running total of
  // amounts 0..max lands on a given number u(n) of the time, u(n) = (u(n-1) + ... + u(n-max)) / max (a step of 0
  // doesn't move it): max 9, goal 15: u = 20.3%, times 1 in 10: 2.0%: LEAK. max 49, goal 60: u = 3.7%, times
  // 1 in 50: 0.074%: NARROWS.
  const c = (max, v) => sev(C(D(6, 3, max, [goal(v, 'every_change'), total('once')])), 'GF-L13', 'ceiling');
  // Tenth review: stale, rewritten (GF-63@63ba04). The figure is the share of the ways a round's hidden amounts
  // fall: the ceiling needs the "met" on exactly 15 one change before the close, which in a round of k is
  // (ways k - 1 amounts 0..9 add up to 15) / 10^(k-1) x 1 in 10, at most 73/1000 x 1/10 = 0.73% (k = 4): NARROWS
  // on its own. The renewal figure u(15) x 1 in 10 counted landings at any change, not at the change before a
  // round's close. The round's answers and the closing total together: 155 in 10000 = 1.55% (a round of 4,
  // counted by a loop over every way; tenth-review.test.mjs has the loop): a LEAK for anyone, ceiling or round.
  // max 49, goal 60: the ceiling stays NARROWS (3.7% x 1 in 50 or less).
  const r915 = C(D(6, 3, 9, [goal(15, 'every_change'), total('once')]));
  ok(r915.find('GF-L13').some(f => !f.variant.startsWith('member_') && f.severity === 'leak' && !bound(f)) && c(49, 60) === 'narrows',
    'GF-49/GF-63 a "met" that must land on the goal first: max 9 goal 15 -> a counted LEAK for anyone (155 in 10000 over a round of four); max 49 goal 60 -> ceiling NARROWS', r915.find('GF-L13'));
}

// =====================================================================================================
// GF-58 (f91451): "When a rare earlier answer can leave the running total at one value inside a round and a
// later answer or total then leaves one value for what came after, it is reported as a chain (GF-L13, kinds
// chain and member_chain) whenever that is likely once the total is known (1 time in 100 or more): NARROWS,
// or LEAK when it is likely before any call too (GF-49), and never left out."
// =====================================================================================================
{
  // anyone, rounds of 2, a cap of 0 after every change, a total at each round end. The round's first change
  // a: "under the cap" says a is 0 and the running total is 0 (1 in max + 1, rare). The round's other change
  // b is then the round-end total itself: one value, certain once the total is known. Before any call: 1 in
  // max + 1. max 99: 1 in 100: chain LEAK. max 100: 1 in 101: chain NARROWS (still reported).
  const a99 = C(D(6, 2, 99, [cap(0, 'every_change'), total('round_end')])), a100 = C(D(6, 2, 100, [cap(0, 'every_change'), total('round_end')]));
  ok(sev(a99, 'GF-L13', 'chain') === 'leak', 'GF-58 rounds of 2, cap 0 after every change + total at round end, max 99 -> chain LEAK (1 in 100 before any call, certain once known)', a99.find('GF-L13'));
  ok(sev(a100, 'GF-L13', 'chain') === 'narrows', 'GF-58 the same, max 100 -> chain NARROWS (1 in 101), never left out', a100.find('GF-L13'));
  ok(/exactly/.test(text(one(a100, 'GF-L13', 'chain'))) || /one value/.test(text(one(a100, 'GF-L13', 'chain'))), 'GF-58 the NARROWS chain still says the later amount is left one value', one(a100, 'GF-L13', 'chain'));
  // a member: rounds of 3, cap 10 after every change, a total at each round end. The member puts in 10 first;
  // the next change and "under the cap": 0 (1 in max + 1), the running total is 10; the round's last change
  // is the round-end total less 10: certain once known. max 99: member_chain LEAK; max 100: NARROWS.
  const m99 = C(D(6, 3, 99, [cap(10, 'every_change'), total('round_end')])), m100 = C(D(6, 3, 100, [cap(10, 'every_change'), total('round_end')]));
  ok(sev(m99, 'GF-L13', 'member_chain') === 'leak' && sev(m100, 'GF-L13', 'member_chain') === 'narrows', 'GF-58 rounds of 3, cap 10 after every change + total at round end -> member_chain LEAK at max 99 (1 in 100), NARROWS at max 100 (1 in 101)', { m99: m99.find('GF-L13'), m100: m100.find('GF-L13') });
  // likely once known, rare before any call: a goal of 1 after every change, no total. The contract's first
  // change and "not met": 0, the total is 0 (1 in max + 1). The next change and "not met": 0 again, 1 in
  // max + 1 once the total is known. max 99: 1 in 100 once known: reported; 1 in 10^4 before any call:
  // NARROWS. max 100: 1 in 101 once known: not likely, no chain.
  const k99 = C(D(6, 3, 99, [goal(1, 'every_change')])), k100 = C(D(6, 3, 100, [goal(1, 'every_change')]));
  ok(sev(k99, 'GF-L13', 'chain') === 'narrows', 'GF-58 goal 1 after every change, max 99 -> chain NARROWS (1 in 100 once known, 1 in 10^4 before any call)', k99.find('GF-L13'));
  ok(!one(k100, 'GF-L13', 'chain'), 'GF-58 the same, max 100 -> no chain (1 in 101 once the total is known is not likely)', k100.find('GF-L13'));
  // no answer inside a round: the cap and the total both at round end: nothing can pin the total inside a round.
  const re = C(D(6, 3, 99, [cap(10, 'round_end'), total('round_end')]));
  ok(!one(re, 'GF-L13', 'chain') && !one(re, 'GF-L13', 'member_chain'), 'GF-58 (outside) the cap answered at round end only -> no chain kinds', re.find('GF-L13'));
  // GF-16 / GF-24: a chain is one kind of GF-L13 and can be accepted kind by kind, naming what it is about.
  // KNOWN FAILING (reported): the chain finding carries no "about", and GF-L13 acceptances must name one, so
  // no acceptance matches it: with "about" left out the file is refused (exit 2), with "about": "at_most_cap"
  // (the fact whose answer pinned the total) or "total" the chain stays open. A design with a chain can then
  // never exit 0, though GF-10 and GF-16 say every finding is accepted kind by kind with a reason.
  const acc = about => C({ ...D(6, 2, 99, [cap(0, 'every_change'), total('round_end')]), accept: [{ rule: 'GF-L13', variant: 'chain', about, severity: 'leak', why: 'A round of two is fine for this pair of partners.' }] });
  ok(['at_most_cap', 'total'].some(a => one(acc(a), 'GF-L13', 'chain')?.accepted), 'GF-16/GF-24/GF-58 KNOWN FAILING a chain accepted by kind (variant chain, about the cap or the total) -> accepted', { cap: one(acc('at_most_cap'), 'GF-L13', 'chain'), total: one(acc('total'), 'GF-L13', 'chain') });
}

// =====================================================================================================
// GF-59 (fc84af): "Inside one round, every answer that can leave the same hidden amount one value counts toward
// its chance: known amounts added after it one at a time, each followed by an answer, a paid "no", and the
// total at the round's end with the other hidden amount as it falls (GF-49, GF-L13). The finding says how many
// values are left one value that way."
// =====================================================================================================
{
  // A goal of 100 after every change, max 100, in the first round (the total starts at 0). A hidden change x
  // first: "met" says x = 100. Known amounts after it, each followed by an answer, move the line: after a known
  // 1, "met" first there says x = 99; after another known 1, x = 98. So:
  //  rounds of 1, nothing revealed: one answer about x: 1 in 101 = 0.99%: floor NARROWS.
  //  rounds of 2, 1 revealed: x, then a known 1: values 100 and 99: 2 in 101 = 1.98%: floor LEAK.
  //  rounds of 3, 2 revealed: x, then 1, then 1: values 100, 99, 98: 3 in 101 = 2.97%: floor LEAK.
  //  (Three thresholds split 0..100 into at most three single values here, so 3 is the most with two revealed.)
  const r1 = C(D(6, 1, 100, [goal(100, 'every_change')]));
  const r2 = C(D(6, 2, 100, [goal(100, 'every_change'), shown(1)]));
  const r3 = C(D(6, 3, 100, [goal(100, 'every_change'), shown(2)]));
  // Tenth review: stale, rewritten (GF-63@63ba04). Rounds of 1 with 6 holders can hold 1 to 6 hidden amounts;
  // past four at 0..100 they are not counted and a bound decides, which "can call a LEAK that the count would
  // not". By count: only a first change of 100 is left at one value (1 in 101 = 0.99%), so NARROWS, or a LEAK
  // that names a bound of at least 0.99%.
  ok(narrowsOrBound(one(r1, 'GF-L13', 'floor'), 100 / 101), 'GF-59/GF-63 goal 100 after every change, max 100, rounds of 1, nothing revealed -> floor NARROWS (1 in 101), or a LEAK only a named bound calls', r1.find('GF-L13'));
  ok(sev(r2, 'GF-L13', 'floor') === 'leak' && /\b2 in 101\b/.test(text(one(r2, 'GF-L13', 'floor'))), 'GF-59 the same, rounds of 2 with 1 revealed -> floor LEAK, the finding says 2 in 101', one(r2, 'GF-L13', 'floor'));
  ok(sev(r3, 'GF-L13', 'floor') === 'leak' && /\b3 in 101\b/.test(text(one(r3, 'GF-L13', 'floor'))), 'GF-59 the same, rounds of 3 with 2 revealed -> floor LEAK, the finding says 3 in 101 (values 100, 99, 98)', one(r3, 'GF-L13', 'floor'));
  // a paid "no": rounds of 1, everyone paid at round end. x alone in its round: "met" says 100, a "no" says 0:
  // two values, 2 in 101: the goal's floor is a LEAK with the "no" counted; without everyone paid: 1 in 101.
  const pn = C(D(6, 1, 100, [paid(), goal(100, 'every_change')]));
  // Tenth review: stale in one part, rewritten (GF-63@63ba04). Still a LEAK (2 in 101 = 1.98% by count), but
  // rounds past four at 0..100 are judged by a bound, and then the finding names the bound instead of the count;
  // a bound "can only be high", so it must be at least 1.98%.
  const pnf = one(pn, 'GF-L13', 'floor');
  ok(pnf?.severity === 'leak' && (/\b2 in 101\b/.test(text(pnf)) || (bound(pnf) && boundPct(pnf) >= 200 / 101)), 'GF-59/GF-63 rounds of 1, max 100, goal 100 after every change + everyone paid -> the "met" (100) and the "no" (0) counted together: floor LEAK, 2 in 101 or a named bound of at least 1.98%', pn.find('GF-L13'));
  // the round-end total with the other hidden amount as it falls: rounds of 2, a cap of 0 after every change,
  // a total at each round end. The round's first change x: "under the cap" says 0 (1 in max + 1). After
  // "over the cap" (x >= 1) the round-end total x + y, with y the other change as it falls, still leaves x
  // one value at x + y = 1 (x = 1, y = 0) and at x + y = 2 x max (both max): 2 in (max + 1)^2 more.
  //  max 100: 1/101 + 2/101^2 = 103 / 10201 = 1.0097%: ceiling LEAK.
  //  max 101: 1/102 + 2/102^2 = 104 / 10404 = 0.9996%: ceiling NARROWS.
  //  max 100 without the total: 1 in 101: NARROWS.
  const t100 = C(D(6, 2, 100, [cap(0, 'every_change'), total('round_end')]));
  const t101 = C(D(6, 2, 101, [cap(0, 'every_change'), total('round_end')]));
  const n100 = C(D(6, 2, 100, [cap(0, 'every_change')]));
  ok(sev(t100, 'GF-L13', 'ceiling') === 'leak', 'GF-59 rounds of 2, cap 0 after every change + total at round end, max 100 -> the round-end total counted too: 103 in 10201, ceiling LEAK', t100.find('GF-L13'));
  // Tenth review: stale, rewritten (GF-63@63ba04). Rounds of 2 with 6 holders hold 2 to 6 hidden amounts; at
  // 0..101 (and 0..100) four or more are past what is counted, so a bound may call these a LEAK and must say so.
  // A round of 3 or more counts less than a round of 2 here (the first change's 0 is 1 in 102 in any round, the
  // total's two cases are 2 in 102^k), so the count stays 104 in 10404 = 0.9996% and 1 in 101 = 0.99%.
  ok(narrowsOrBound(one(t101, 'GF-L13', 'ceiling'), 100 * 104 / 10404), 'GF-59/GF-63 the same, max 101 -> 104 in 10404: ceiling NARROWS, or a LEAK only a named bound calls', t101.find('GF-L13'));
  ok(narrowsOrBound(one(n100, 'GF-L13', 'ceiling'), 100 / 101), 'GF-59/GF-63 (control) the same without the total, max 100 -> 1 in 101: ceiling NARROWS, or a LEAK only a named bound calls', n100.find('GF-L13'));
}

// =====================================================================================================
// GF-60 (55ba43): "With rounds and adds only, a goal or cap answered after every change (or at every round's
// end, when a round of known actors alone is allowed) and no running total published is reported as giving
// away the hidden amounts' sum over many rounds: known amounts can bring the total up 1 at a time, and where
// the answer turns the hidden amounts add up to exactly the goal, or the cap + 1, less the known ones (GF-L13,
// kinds sum and member_sum). Only hidden amounts under the goal, or up to the cap, are found: a larger one turns
// the answer by itself. A LEAK when one hidden holder is all that is hidden from the observer (all but one
// revealed, for anyone; two holders, for a member) and one amount, spread evenly, is that low 1 time in 100 or
// more; NARROWS otherwise."
// Design: max 100, a goal (or cap) of 1000, adds only: every amount is under the goal.
// =====================================================================================================
{
  const sumSev = (r, k = 'sum') => sev(r, 'GF-L13', k);
  // anyone, 6 holders, 5 revealed: one hidden holder: sum LEAK; its text names the goal (1000).
  const a5 = C(D(6, 3, 100, [goal(1000, 'every_change'), shown(5)]));
  ok(sumSev(a5) === 'leak' && names(one(a5, 'GF-L13', 'sum'), 1000), 'GF-60 goal 1000 after every change, 6 holders, 5 revealed -> sum LEAK (one hidden holder), naming 1000', one(a5, 'GF-L13', 'sum'));
  // a cap: the turn is at the cap + 1 = 1001.
  const c5 = C(D(6, 3, 100, [cap(1000, 'every_change'), shown(5)]));
  ok(sumSev(c5) === 'leak' && names(one(c5, 'GF-L13', 'sum'), 1001), 'GF-60 cap 1000 after every change, 5 revealed -> sum LEAK, the hidden sum is 1001 less the known ones', one(c5, 'GF-L13', 'sum'));
  // 4 revealed: two hidden holders for anyone: sum NARROWS; a member (own + 4 revealed known) has one other: member_sum LEAK.
  const a4 = C(D(6, 3, 100, [goal(1000, 'every_change'), shown(4)]));
  ok(sumSev(a4) === 'narrows' && sumSev(a4, 'member_sum') === 'leak', 'GF-60 4 revealed of 6 -> sum NARROWS (two hidden), member_sum LEAK (one other hidden from the member)', a4.find('GF-L13'));
  // a member, two holders: the other one is all that is hidden: member_sum LEAK (rounds of 1 and of 2).
  for (const min of [1, 2]) {
    const m = C(D(2, min, 100, [goal(1000, 'every_change')]));
    ok(sumSev(m, 'member_sum') === 'leak', `GF-60 two holders, rounds of ${min}, goal 1000 after every change -> member_sum LEAK`, m.find('GF-L13'));
  }
  // more hidden: 6 holders, nothing revealed: a member sees 5 others: member_sum NARROWS; anyone has no known
  // amounts to walk with: no sum.
  const h6 = C(D(6, 3, 100, [goal(1000, 'every_change')]));
  ok(sumSev(h6, 'member_sum') === 'narrows' && !one(h6, 'GF-L13', 'sum'), 'GF-60 6 holders, nothing revealed -> member_sum NARROWS (5 others), no sum for anyone', h6.find('GF-L13'));
  // at every round's end, when a round of known actors alone is allowed (5 revealed, rounds of 3): sum LEAK.
  // Not allowed (nothing revealed, rounds of 3; or two holders in rounds of 2, the member never alone): none.
  ok(sumSev(C(D(6, 3, 100, [goal(1000, 'round_end'), shown(5)]))) === 'leak', 'GF-60 goal 1000 at each round end, 5 revealed (a round of 3 known actors) -> sum LEAK');
  const reNone = [C(D(6, 3, 100, [goal(1000, 'round_end')])), C(D(2, 2, 100, [goal(1000, 'round_end')]))];
  ok(reNone.every(r => !one(r, 'GF-L13', 'sum') && !one(r, 'GF-L13', 'member_sum')), 'GF-60 goal at each round end with no round of known actors alone (6 holders nothing revealed; 2 holders in rounds of 2) -> no sum kinds', reNone.map(r => r.find('GF-L13')));
  // must not fire: answered once; no rounds; a running total published at each round end; removes.
  const none = [
    ['answered once', C(D(6, 3, 100, [goal(1000, 'once'), shown(5)]))],
    ['no rounds', C(D(6, null, 100, [goal(1000, 'every_change'), shown(5)]))],
    ['a total at each round end', C(D(6, 3, 100, [goal(1000, 'every_change'), shown(5), total('round_end')]))],
    ['holders remove their own', C(D(6, 3, 100, [goal(1000, 'every_change'), shown(5)], OWN))],
    ['the organiser removes', C(D(6, 3, 100, [goal(1000, 'every_change'), shown(5)], ORG))],
  ];
  for (const [label, r] of none) ok(!one(r, 'GF-L13', 'sum') && !one(r, 'GF-L13', 'member_sum'), `GF-60 (outside) ${label} -> no sum kinds`, r.find('GF-L13'));
  // a sum finding is accepted kind by kind (GF-16, GF-24): variant sum, about the goal.
  const accd = C({ ...D(6, 3, 100, [goal(1000, 'every_change'), shown(5)]), accept: [{ rule: 'GF-L13', variant: 'sum', about: 'at_least_goal', severity: 'leak', why: 'The one hidden holder is the treasurer, whose total is audited anyway.' }] });
  ok(!!one(accd, 'GF-L13', 'sum')?.accepted && !one(accd, 'GF-L13', 'floor')?.accepted, 'GF-16/GF-60 sum accepted by kind and fact -> accepted; the floor stays open', accd.find('GF-L13'));
}

// =====================================================================================================
// GF-61 (5bb651): ""Everyone paid: yes" puts 1 under every actor of its round, also those outside the window
// an answer is about and the known ones inside it, so no floor or ceiling is joined with a cap that the
// round's payers can't be under."
// Known limits: "A cap that three payers of 1 or more can't be under gave a LEAK that can't happen".
// Design: rounds of 3, max 3, everyone paid at round end, a cap at round end.
// =====================================================================================================
{
  const joined = f => /Everyone paid|everyone paid/.test(text(f)) && /under the cap/.test(text(f));
  // cap 3: three payers of 1 or more are under 3 only at 1, 1, 1: "under the cap" and a yes leave each exactly
  // 1: 1 in 4^3 = 64: LEAK.
  const c3 = C(D(3, 3, 3, [paid(), cap(3, 'round_end')]));
  ok(sev(c3, 'GF-L13', 'ceiling') === 'leak' && /exactly 1\b/.test(text(one(c3, 'GF-L13', 'ceiling'))), 'GF-61 (the possible side) cap 3, rounds of 3, max 3, everyone paid -> "under" and a yes: each exactly 1, 1 in 64: ceiling LEAK', c3.find('GF-L13'));
  // cap 2: three payers add up to 3 or more, so "under the cap 2" and a yes never come together: no finding
  // joins them, nothing says "exactly 1"; the cap alone says "at most 2" (NARROWS) and the yes alone "at least 1".
  const c2 = C(D(3, 3, 3, [paid(), cap(2, 'round_end')]));
  const all2 = [...c2.find('GF-L13'), ...c2.find('GF-L09')];
  ok(!all2.some(f => /exactly 1\b/.test(text(f)) || joined(f)), 'GF-61 cap 2, rounds of 3, max 3, everyone paid -> three payers can\'t be under 2: no finding joins the yes with the cap', all2);
  ok(sev(c2, 'GF-L13', 'ceiling') === 'narrows' && names(one(c2, 'GF-L13', 'ceiling'), 2) && sev(c2, 'GF-L09', 'floor') === 'narrows', 'GF-61 cap 2 -> the cap\'s own ceiling (at most 2) and the yes\'s own floor, both NARROWS', all2);
  // the known ones inside it: 6 holders, 2 revealed, rounds of 3 (one hidden x with two revealed). After a yes
  // the revealed amounts are 1 or more each, so with cap 3 "under" leaves x at most 3 - 2 = 1 and at least 1:
  // exactly 1, when the revealed amounts add up to 2 (the only sum that leaves room). With cap 2: 2 + 1 > 2,
  // the two never come together: nothing joined.
  const k3 = C(D(6, 3, 3, [paid(), cap(3, 'round_end'), shown(2)]));
  const k2 = C(D(6, 3, 3, [paid(), cap(2, 'round_end'), shown(2)]));
  ok([...k3.find('GF-L09'), ...k3.find('GF-L13')].some(f => /exactly 1\b/.test(text(f)) && /add up to 2\b/.test(text(f))), 'GF-61 cap 3 with 2 revealed in a paid round -> x exactly 1 when the revealed amounts add up to 2 (each revealed is 1 or more)', k3.find('GF-L09'));
  ok(![...k2.find('GF-L09'), ...k2.find('GF-L13')].some(f => /exactly 1\b/.test(text(f)) || joined(f)), 'GF-61 cap 2 with 2 revealed in a paid round -> the payers can\'t be under 2: nothing joined', [...k2.find('GF-L09'), ...k2.find('GF-L13')]);
}

// =====================================================================================================
// GF-62 (f75c71): "A design with both in_range and "everyone paid" gets a note that the two are checked each on
// its own (GF-N09)."
// =====================================================================================================
{
  const n09 = r => r.find('GF-N09');
  const both = C(D(6, 3, 500, [paid(), range()]));
  ok(n09(both).length === 1 && n09(both)[0].severity === 'note', 'GF-62 in_range + everyone paid -> one GF-N09 note', both.findings.map(f => f.code));
  ok(n09(C(D(6, 3, 500, [paid('round_end', true), range(10, 400, 'once')]))).length === 1, 'GF-62 per-slot paid + a range with low and high -> GF-N09');
  ok(n09(C(D(6, 3, 500, [range()]))).length === 0 && n09(C(D(6, 3, 500, [paid()]))).length === 0, 'GF-62 (outside) in_range alone, or everyone paid alone -> no GF-N09');
  // each on its own: the range 0..1 with a yes on "everyone paid" would leave one value (1) if joined; on its own
  // a yes leaves 0 or 1 and a no 2..500: no one value: GF-L05 bound NARROWS (GF-38), and the note says why.
  const r01 = C(D(6, 3, 500, [paid(), range(0, 1)]));
  ok(sev(r01, 'GF-L05', 'bound') === 'narrows' && n09(r01).length === 1, 'GF-62 range 0..1 + everyone paid, max 500 -> GF-L05 bound NARROWS on its own (not joined), and GF-N09', r01.find('GF-L05'));
  // a note never fails a run and can't be accepted (GF-16).
  const acc = [{ rule: 'GF-L09', variant: 'floor', severity: 'narrows', why: 'At least 1 sack each is fine to share.' }, { rule: 'GF-L05', variant: 'bound', severity: 'narrows', why: 'Each holder may learn they are in range.' }];
  const p = { ...D(6, 3, 500, [paid(), range(undefined, undefined, 'once')]), accept: acc };
  const pass = C(p);
  ok(pass.code === 0 && n09(pass).length === 1, 'GF-62 every finding accepted -> exit 0, GF-N09 still shown', brief(pass));
  const refused = run(file({ ...p, accept: [...acc, { rule: 'GF-N09', severity: 'narrows', why: 'We know the two are apart.' }] }), []);
  ok(refused.code === 2, 'GF-62/GF-16 an accept entry for the note GF-N09 -> exit 2', { code: refused.code, stderr: refused.stderr.slice(0, 200) });
}

// =====================================================================================================
// GF-16 (9c9c16, re-read at 25714f, which adds GF-L18: tested in twelfth-review), the changed part: GF-L17 is now
// among the rules accepted kind by kind.
// =====================================================================================================
{
  const d = D(6, 3, 500, [total('round_end')]);
  const L17 = v => ({ rule: 'GF-L17', variant: v, severity: 'leak', why: 'A total at its very lowest or highest is rare here.' });
  const allOnly = C({ ...d, accept: [L17('all')] });
  ok(allOnly.code === 1 && one(allOnly, 'GF-L17', 'all')?.accepted && !one(allOnly, 'GF-L17', 'member')?.accepted, 'GF-16 GF-L17 kind all accepted -> kind member stays open, exit 1', allOnly.find('GF-L17'));
  ok(C({ ...d, accept: [L17('all'), L17('member')] }).code === 0, 'GF-16 GF-L17 both kinds accepted -> exit 0');
  const noKind = run(file({ ...d, accept: [{ rule: 'GF-L17', severity: 'leak', why: 'Rare here.' }] }), []);
  ok(noKind.code === 2 && /variant/.test(noKind.stderr), 'GF-16 GF-L17 accepted without "variant" -> exit 2 naming variant', { code: noKind.code, stderr: noKind.stderr.slice(0, 200) });
}

// =====================================================================================================
// GF-34 (a7d854), the changed part: "A SPEC card's List, Set or Vector of numbers written from a number argument
// is reported (GF-L07), and a Vector of numbers, or a Maybe of a number or of a Vector of them, counts as a
// number argument."
// =====================================================================================================
function card(fields, circuits) {
  return ['# SPEC — Held-out Seed Bank', '', '## Public ledger fields', '', '| Field | Type | Written by | Why public |', '|---|---|---|---|',
    ...fields.map(([n, t, w]) => `| \`${n}\` | \`${t}\` | ${w} | needed |`), '',
    '## Circuits', '', '| Circuit | Caller | Args | Effect | Asserts |', '|---|---|---|---|---|',
    ...circuits.map(([n, a]) => `| \`${n}\` | anyone | ${a} | writes | — |`), '', '## Accepted leaks', '', '- Nothing yet.', ''].join('\n');
}
const runCard = c => { const r = run(file(c, 'SPEC.md'), ['--format', 'json']); const f = r.json?.findings ?? [];
  return { ...r, findings: f, l07: name => f.some(x => x.code === 'GF-L07' && (x.fields ?? []).includes(name)) }; };
for (const [label, field, type, circuit, arg, want] of [
  ['a Counter written from a Maybe<Uint<64>> argument', 'packets', 'Counter', 'sow', 'n: Maybe<Uint<64>>', true],
  ['a List<Uint<64>> written from a Maybe<Uint<64>> argument', 'weights', 'List<Uint<64>>', 'weigh', 'kg: Maybe<Uint<64>>', true],
  ['a List<Uint<64>> written from a Maybe<Field> argument', 'weights', 'List<Uint<64>>', 'weigh', 'kg: Maybe<Field>', true],
  ['a Set<Uint<32>> written from a Maybe<Vector<3, Uint<32>>> argument', 'bins', 'Set<Uint<32>>', 'drop', 'parts: Maybe<Vector<3, Uint<32>>>', true],
  ['a Vector<8, Uint<64>> field written from a Uint<64> argument', 'trays', 'Vector<8, Uint<64>>', 'fill', 'kg: Uint<64>', true],
  ['a Vector<8, Uint<64>> field written from a Maybe<Uint<64>> argument', 'trays', 'Vector<8, Uint<64>>', 'fill', 'kg: Maybe<Uint<64>>', true],
  // just outside: no number argument, or a Vector that doesn't hold numbers.
  ['a Counter written from a Maybe<Bytes<32>> argument', 'packets', 'Counter', 'sow', 'tag: Maybe<Bytes<32>>', 'GF-L19'],
  ['a Vector<8, Uint<64>> field written from a Bytes<32> argument', 'trays', 'Vector<8, Uint<64>>', 'fill', 'id: Bytes<32>', 'GF-L19'],
  ['a Vector<8, Bytes<32>> field written from a Bytes<32> argument', 'trays', 'Vector<8, Bytes<32>>', 'fill', 'id: Bytes<32>', false],
]) {
  const r = runCard(card([[field, type, `\`${circuit}\``]], [[circuit, `\`${arg}\``]]));
  ok(r.l07(field) === (want === true) && (r.code === (want ? 1 : 0)), `GF-34 ${label} -> ${want === true ? 'GF-L07, exit 1' : `no GF-L07, exit ${want ? 1 : 0}`}`, { code: r.code, findings: r.findings.map(f => f.code) });
  // GF-69: a Counter or a public number that the card doesn't call "no amount" is never clean
  if (want === 'GF-L19') ok(r.findings.some(x => x.code === want && x.severity === 'limit' && x.what.includes(field)), `GF-69 ${label} -> GF-L19, a LIMIT`, r.findings.map(f => `${f.code} ${f.what}`));
}

finish('ninth-review');
