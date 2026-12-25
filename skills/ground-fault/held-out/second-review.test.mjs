// Held-out tests: guarantees from the second outside review (early close, goal = cap,
// acceptance "about", whole-deposit removes by anyone, exit codes on a closed pipe / bad --shield entry).
// covers: GF-22@82a370
// covers: GF-23@dae5fc
// covers: GF-24@6dbe32
// covers: GF-25@585fa7
// covers: GF-26@efbf44
// covers: GF-66@a78941
// (fifteenth review: GF-66 now makes --shield without --contract a GF-S04 of its own, so the malformed commitment below may exit 1
//  with that finding, and is no longer allowed to exit 0. Read again at b4db9c and a78941: what they add needs the code, and there is none here)
// (0.2.0: the GF-24 design moved to rounds of 6, goal 1001, cap 1999; see the comment there. GF-19@12dbc9)
// covers: GF-43@20c582
// covers: GF-50@5c64a0
// covers: GF-55@114a39
// covers: GF-63@63ba04
// (tenth review: GF-55 re-read against 114a39, its new sentence is about GF-60 and changes nothing here; GF-63
//  may give the GF-24 design a member_round finding from a bound, see the comment there; re-read against d57d3c:
//  rules.md now says a round kind's "about" is the goal or cap answered after every change (here both are, asked
//  twice), so the check keeps accepting whichever of the two it prints; eleventh review: re-read against 3e34e4, a
//  round of 6 or more from the start still goes to a bound that says so, so the check stands; twelfth review: re-read
//  against 63ba04, which points to GF-64: the GF-24 design now needs GF-L18 accepted too, see the comment there;
//  thirteenth review: GF-64 re-read against 77f367, whose new kind two_answers needs known amounts beside one hidden
//  amount in a round. The GF-24 design has a goal and a cap, but rounds of 6 with nothing revealed: at least 5 amounts
//  are hidden from a member too, so its only GF-L18 is still the run, and the check for exactly one stands)
// covers: GF-64@77f367
// (third pass: `asks: 2` in the GF-24 design is now checked as if an answer could come after any change (GF-55),
//  which adds two floors anyone can read; GF-23's pinned total is "checked as a public total for sums")
// (second pass of 0.2.0: GF-23 also names a cap two below the goal; GF-50 counts a member's own amounts over
//  every round, which gives the GF-24 design two member_ceiling findings; see the comments there)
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
{
  // GF-23 (dae5fc) has: "and so is a cap two below the goal, where a "not met" and an "over the cap" leave
  // one total". goal 1502, cap 1500: "not met" is a total of 1501 or less, "over the cap" 1501 or more: 1501.
  const two = check(gc(3, 1502, 1500));
  ok(two.has('GF-L15') && two.find('GF-L15')[0].severity === 'leak', 'GF-23 goal 1502, cap 1500 (cap two below the goal) -> GF-L15 leak', brief(two));
  // one below: "not met" (<= 1500) and "under the cap" (<= 1500) are the same answer; nothing is pinned.
  const oneBelow = check(gc(3, 1501, 1500));
  ok(!oneBelow.has('GF-L15') && !oneBelow.has('GF-L16'), 'GF-23 goal 1501, cap 1500 (cap one below: both ask the same thing) -> no GF-L15, no GF-L16', brief(oneBelow));
  // three below: 1501 or 1502, two totals: not exact (GF-L16's near-total, GF-28), so no GF-L15.
  const three = check(gc(3, 1503, 1500));
  ok(!three.has('GF-L15') && three.has('GF-L16'), 'GF-23 goal 1503, cap 1500 (two totals left) -> no GF-L15; GF-L16 instead', brief(three));
  // "that total is then checked like any other": with rounds of 1 it is one actor's amount, with 2 a member's.
  const r1 = check(gc(1, 702, 700)), r2 = check(gc(2, 702, 700));
  ok(r1.has('GF-L15') && (r1.has('GF-L02') || r1.has('GF-L03')), 'GF-23 cap two below the goal, rounds of 1 -> GF-L15 and GF-L02/L03', brief(r1));
  ok(r2.has('GF-L15') && r2.has('GF-L11'), 'GF-23 cap two below the goal, rounds of 2 -> GF-L15 and GF-L11', brief(r2));
}

// ---- GF-24: acceptance names what it is about
{
  // GF-L04 asks for both the goal and the cap; accepting the cap's leaves the goal's open
  // GF-31 (61f323): a goal and a cap together need both values, so this design gives them, chosen so
  // GF-L13 and GF-L16 stay quiet. 0.1.0 used rounds of 4, goal 500, cap 1499 (max 500). Under 0.2.0 that
  // design has three documented GF-L13 findings: GF-19 (12dbc9) "a goal equal to amounts.max counts"
  // (ceiling 499), and GF-43 (first pass, since reworded) a member who put in 499 and sees "not met" knows the rest put in 0,
  // and one who put in 0 and sees "over the cap" (>= 1500) knows the other three put in 500 each.
  // third-review asserts those three. Here the design is moved to where the README's words leave nothing:
  // rounds of 6 (a member sees 5 others), max 500, goal 1001, cap 1999.
  //  anyone: "not met" <= 1000 and "under" <= 1999 leave 0..500; "met" needs 1001 - 5x500 < 0,
  //   "over" needs 2000 - 5x500 < 0: no floor, no ceiling.
  //  member: "not met" with own 500 leaves the others <= 500; "under" with own 500 leaves <= 1499;
  //   "met" with own 0 needs 1001 - 4x500 < 0; "over" with own 0 needs 2000 - 4x500 = 0: nothing.
  //  GF-L16: 1999 - 1001 = 998 >= 500. So within one round the only findings are the two GF-L04 asks.
  // Second pass of 0.2.0, GF-50 (5c64a0): "a member's own amounts over all rounds count toward what that
  // member knows", and GF-43 (20c582) shows a member kind "when anyone reading the chain has no finding on
  // that side". A member whose own amounts over two rounds add up to 1000 and who sees "not met" (total
  // <= 1000) knows the 10 others put in 0; one whose own amounts over four rounds add up to 1999 and who sees
  // "under the cap" knows the 20 others put in 0. One value each, but 1 in 501^10 or less: NARROWS (GF-49).
  // No goal or cap with a value avoids this, so the design keeps its values and the test names the
  // member_ceiling findings and accepts them where it needs exit 0.
  // Third pass, GF-55 (46be1b; re-read in the fourth pass, kind `asks` stays NARROWS here: amounts go to 500): "A goal or cap answered more than once (asks above 1) is checked as if an
  // answer could come after any change, since the settings don't say when: GF-L13 is worked out that way".
  // Both facts here have asks: 2 (that is what makes the two GF-L04 `asks` this test is about). By hand:
  //  floor about the goal: "met" (>= 1001) can come after 3 changes: each at least 1001 - 2 x 500 = 1. NARROWS.
  //  floor about the cap: "not met" (<= 1000) and, two changes later, "over the cap" (>= 2000): the two add up
  //   to 1000 or more: exactly 500 each (GF-53). One value, 1 in 501^2: NARROWS.
  //  no ceiling for anyone: one change after the start is at most 1000 or 1999, and between a "met" and an
  //   "under the cap" at most 998: none below 500.
  //  member_ceiling about each fact (anyone has no ceiling): own amounts that fill the gap leave the others 0;
  //   rare (max 500): NARROWS. No member_floor: anyone has a floor on that side and nothing is a LEAK.
  const d = base({ holders: { max: 12 }, rounds: { min_per_round: 6 }, public: [{ fact: 'at_least_goal', when: 'once', goal_set: 'before', asks: 2, value: 1001 },
    { fact: 'at_most_cap', when: 'once', goal_set: 'before', asks: 2, value: 1999 }] });
  const r0 = check(d);
  const abouts = r0.find('GF-L04').map(f => f.about);
  ok(abouts.includes('at_least_goal') && abouts.includes('at_most_cap'), '(setup) GF-24 GF-L04 asks fires for both facts, each with its "about"', r0.find('GF-L04'));
  // Tenth review: stale, rewritten (GF-63@63ba04). Asked twice is after any change (GF-55); GF-63 counts a
  // round's hidden amounts together and, past what can be counted (rounds of 6 to 12 actors, a member's 5 or
  // more others at 0..500: 501^5 ways, far over "up to 30 million ways"), "a bound that can only be high
  // decides and the finding says so: it can call a LEAK that the count would not". So a round or member_round
  // finding may now stand beside the four below; it must be a LEAK that names its bound (nothing here is near
  // the line by count: one value needs several amounts at 0 or 500, 1 in 501^2 or less), and it names one of the
  // two facts as its "about". The four one-amount findings are unchanged.
  const isRound = f => f.variant === 'round' || f.variant === 'member_round';
  const boundText = f => /bound that can only be high/.test(own(f)) && /at most about/.test(own(f)) && /can be lower/.test(own(f));
  const own = f => `${f?.what ?? ''} ${f?.why ?? ''}`;
  const rounds0 = r0.find('GF-L13').filter(isRound);
  const l13 = r0.find('GF-L13').filter(f => !isRound(f)).map(f => `${f.variant}:${f.about}:${f.severity}`).sort().join(' ');
  ok(l13 === 'floor:at_least_goal:narrows floor:at_most_cap:narrows member_ceiling:at_least_goal:narrows member_ceiling:at_most_cap:narrows' && !r0.has('GF-L16') && !r0.has('GF-L15')
    && rounds0.every(f => (f.severity === 'narrows' || boundText(f)) && ['at_least_goal', 'at_most_cap'].includes(f.about)),
    '(setup) GF-24/GF-55/GF-63 rounds of 6, goal 1001, cap 1999, max 500, each asked twice -> GF-L13: a floor and a member_ceiling per fact, all NARROWS (and a round kind only as a LEAK that names its bound); no L15 or L16', r0.findings);
  // the round kinds, accepted kind by kind with the "about" each one prints (GF-16, GF-24), so the checks below
  // stay about GF-L04 and the member_ceiling.
  const roundAcc = rounds0.map(f => ({ rule: 'GF-L13', variant: f.variant, about: f.about, severity: 'leak', why: 'A bound on rounds of six or more is fine for the co-op.' }));
  // Twelfth review: stale, rewritten (GF-64@77f367). Asked twice is after any change (GF-55), no total is published, and two
  // rounds of 6 at 0..500 are 501^12 ways: a run that is not counted. rules.md's bound (GF-L18) can't rule a LEAK out:
  // two hidden amounts in a row are told apart by an answer between them, and there are two facts to answer, or by one of
  // the two at an edge (4 in 501 = 0.8% alone). So the report has a LIMIT finding "which fails the run until someone
  // accepts it", accepted here by its kind; GF-L18 takes no "about".
  const notCounted = r0.find('GF-L18').map(f => ({ rule: 'GF-L18', variant: f.variant, severity: 'limit', why: 'The co-op looked at two rounds by hand.' }));
  ok(notCounted.length === 1 && notCounted[0].variant === 'run' && r0.find('GF-L18')[0].severity === 'limit', '(setup) GF-64 the same design -> one GF-L18, kind run, LIMIT: the run of rounds is too big to count', r0.find('GF-L18'));
  const l13of = (variant, about) => r0.find('GF-L13').find(f => f.variant === variant && f.about === about);
  ok(/\b1000\b/.test(own(l13of('member_ceiling', 'at_least_goal'))) && /\b(998|1999)\b/.test(own(l13of('member_ceiling', 'at_most_cap'))),
    '(setup) GF-24 the member_ceiling findings name the member\'s own sums (1000; 998 between "met" and "under the cap", or 1999)', r0.find('GF-L13'));
  ok(/at least 1\b/.test(l13of('floor', 'at_least_goal')?.what ?? '') && /exactly 500\b/.test(l13of('floor', 'at_most_cap')?.what ?? ''),
    '(setup) GF-55 asked twice: the goal\'s floor is 1 (three changes behind a "met"), the cap\'s is exactly 500 (two changes between "not met" and "over the cap")', r0.find('GF-L13'));
  // the same design with each question asked once has neither floor (6 amounts stand behind the one answer).
  const once = check(base({ holders: { max: 12 }, rounds: { min_per_round: 6 }, public: d.public.map(f => ({ ...f, asks: 1 })) }));
  ok(!once.find('GF-L13').some(f => f.variant === 'floor') && !once.has('GF-L04'), '(setup) GF-55 the same design asked once -> no floor for anyone, no GF-L04', once.findings.filter(f => f.severity !== 'note'));
  const mcOnly = about => ({ rule: 'GF-L13', variant: 'member_ceiling', about, severity: 'narrows', why: 'Nobody here adds up to the whole goal or cap alone.' });
  const fl = about => ({ rule: 'GF-L13', variant: 'floor', about, severity: 'narrows', why: 'A floor this loose, or this rare, is fine for the co-op.' });
  const mc = about => mcOnly(about);
  const r = check({ ...d, accept: [...L17, { rule: 'GF-L04', variant: 'asks', about: 'at_most_cap', severity: 'narrows', why: 'Asking the cap twice is fine.' }] });
  ok(r.code === 1 && r.find('GF-L04').some(f => f.about === 'at_least_goal' && !f.accepted), 'GF-24 accepting GF-L04 about the cap leaves the goal one open', r.find('GF-L04'));
  ok(r.find('GF-L04').some(f => f.about === 'at_most_cap' && f.accepted), 'GF-24 GF-L04 about the cap is marked accepted', r.find('GF-L04'));
  const both = check({ ...d, accept: [...L17, ...roundAcc, ...notCounted, mc('at_least_goal'), mc('at_most_cap'), fl('at_least_goal'), fl('at_most_cap'),
    { rule: 'GF-L04', variant: 'asks', about: 'at_most_cap', severity: 'narrows', why: 'Asking the cap twice is fine.' },
    { rule: 'GF-L04', variant: 'asks', about: 'at_least_goal', severity: 'narrows', why: 'Asking the goal twice is fine.' }] });
  ok(both.code === 0, 'GF-24 accepting both GF-L04 by "about" (and the four GF-L13 by kind and "about", any round kind GF-63 adds, and GF-L18 (GF-64)) -> exit 0', brief(both));
  // GF-24 for GF-L13 itself: accepting the member_ceiling about the goal leaves the one about the cap open.
  const half = check({ ...d, accept: [...L17, ...roundAcc, ...notCounted, mc('at_least_goal'), fl('at_least_goal'), fl('at_most_cap'),
    { rule: 'GF-L04', variant: 'asks', about: 'at_most_cap', severity: 'narrows', why: 'Asking the cap twice is fine.' },
    { rule: 'GF-L04', variant: 'asks', about: 'at_least_goal', severity: 'narrows', why: 'Asking the goal twice is fine.' }] });
  ok(half.code === 1 && half.find('GF-L13').some(f => f.variant === 'member_ceiling' && f.about === 'at_most_cap' && !f.accepted) && half.find('GF-L13').some(f => f.variant === 'member_ceiling' && f.about === 'at_least_goal' && f.accepted)
    && half.find('GF-L13').filter(f => !f.accepted).length === 1,
    'GF-24 GF-L13 member_ceiling accepted about the goal leaves the one about the cap open, exit 1', half.find('GF-L13'));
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

// ---- GF-26 (efbf44): "A closed output pipe never gives exit 1. A malformed `--shield` entry is refused (exit 2) or read
// as a published value: it never gives exit 1 without a finding that says so." (Under c859fc a malformed entry had to exit
// 0 or 2, never 1. Now an entry that isn't a commitment may exit 1 with its GF-S finding, and may no longer exit 0.)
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
  const r = run(clean, ['--shield', file({ tool: 'midnight-shield', disclosures: [entry] }, 'shield.json'), '--format', 'json']);
  const says = (r.json?.findings ?? []).some(f => /^GF-S/.test(f.code) && f.severity !== 'note' && !f.accepted);
  const got = { code: r.code, findings: r.json?.findings?.map(f => `${f.code} ${f.about ?? ''}`), stderr: r.stderr.slice(0, 300) };
  const noCode = (r.json?.findings ?? []).some(f => f.code === 'GF-S04' && f.variant === 'code' && f.severity === 'limit' && !f.accepted);
  if (entry?.protection === 'commit') ok(r.code === 2 || (r.code === 1 && noCode), `GF-26 malformed --shield entry (${label}), a commitment -> exit 2, or exit 1 with the GF-S04 for the missing code`, got);
  else if (entry === null || typeof entry !== 'object') ok(r.code === 2, `GF-26 malformed --shield entry (${label}), not an object -> refused with exit 2`, got);
  else ok(r.code === 2 || (r.code === 1 && says), `GF-26 malformed --shield entry (${label}) -> exit 2, or exit 1 with a GF-S finding that says so`, got);
}
{
  const r = run(clean, ['--shield', file({ tool: 'midnight-shield', disclosures: 'none' }, 'shield.json')]);
  ok(r.code === 2, 'GF-26 --shield disclosures not a list -> exit 2', { code: r.code, stderr: r.stderr.slice(0, 300) });
}

finish('second-review');
