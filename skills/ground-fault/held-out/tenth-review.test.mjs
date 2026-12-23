// Held-out tests, tenth review (round 10): the new promise GF-63 (the hidden amounts of a round, and of rounds
// that follow one another with nothing but "everyone paid" at a round's end, counted together; above what can be
// counted, a bound that can only be high, which the finding names) and GF-55's new sentence (asks above 1 gives
// no GF-60 sum).
// Written from README.md and references/ alone; the checker is run as a black box. The expected answers come
// from the README's words and rules.md's description of the count: "every way its hidden amounts can fall (each
// 0 to amounts.max ...) is tried, with the known amounts (revealed, or a member's own) placed in every gap
// between them at every value. What is published after each change (the goal's and the cap's answers), at the
// round's end (the answers again, "everyone paid", the total) and once (the same at the close) gives each way a
// signature; a hidden amount is left at one value when every way with that signature has it at that value. For
// each hidden amount, the share of ways that leave that one at one value is counted; the figure is the largest
// of those, over the amounts and over the placements of the known amounts ... It is not the share of ways that
// leave some amount or other at one value."
// The loop share() below does exactly that, from those words, for small designs; each expected figure is worked
// out by it (or by hand, in the comment) before the checker is run. Where the checker disagrees and the README
// still reads the way the comment says, the check is left failing and marked "KNOWN FAILING" (reported).
// Second pass (GF-63 is now d57d3c): the first pass took the figure to be the share of ways that leave some
// amount or other at one value (a185b7 said "the share that leaves one of them at one value"). d57d3c and
// rules.md say per amount, the largest. share() now returns both; every figure below is the per-amount one, and
// the two checks that the union had made KNOWN FAILING (sections 2 and 3) are rewritten: they are NARROWS.
// covers: GF-63@63ba04
// covers: GF-55@114a39
// covers: GF-49@ca0885
// covers: GF-43@20c582
// covers: GF-44@058032
// covers: GF-16@25714f
// covers: GF-24@6dbe32
// covers: GF-60@55ba43
// covers: GF-42@d38170
// covers: GF-35@021114
// Eleventh review: GF-44 (058032) and GF-63 (3e34e4) re-read; every check and figure stands. What changed: an answer at
// round ends no longer ends a run, a round after a round-end total is averaged over any number of earlier rounds
// (laterRound() used one; it is corrected, and the figures of section 4 B with it), and no bound stands in after a
// round-end total. New checks for all that are in eleventh-review.test.mjs.
// Twelfth review: GF-63 (63ba04) re-read: it now points to GF-64 for what is not counted; every
// check stands. The known limit of section 5 is now said in the report (twelfth-review.test.mjs).
// Thirteenth review: GF-60 (55ba43) re-read: only amounts under the goal, or up to the cap, are found, and a LEAK needs that
// 1 time in 100 or more. The one LEAK here has a goal of 101 at amounts to 100 (every amount is under it); the other checks
// ask only whether there is a sum kind at all. Every check stands. The tags in the text now name GF-63 as it reads today.
import { check, base, run, file, ok, finish } from './_lib.mjs';

// ---- helpers (as in the eighth and ninth reviews)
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
const paid = (when = 'round_end') => ({ fact: 'everyone_paid', when, per_slot: false });
const text = f => `${f?.what ?? ''} ${f?.why ?? ''}`;
const one = (r, code, variant) => r.find(code).find(f => f.variant === variant);
const sev = (r, code, variant) => one(r, code, variant)?.severity;
const isRound = f => f.variant === 'round' || f.variant === 'member_round';
const isMember = f => f.variant?.startsWith('member_');
// GF-63: "a bound that can only be high decides and the finding says so"; boundPct reads "at most about x%".
const bound = f => /bound that can only be high/.test(text(f)) && /at most about/.test(text(f)) && /can be lower/.test(text(f));
const boundPct = f => Number((text(f).match(/at most about ([0-9.]+)%/) ?? [])[1]);
// a counted figure as printed ("about 1.2% of the times"): it must round the hand count to the digits shown.
const shownPct = f => (text(f).match(/about ([0-9.]+)% of the times/) ?? [])[1];
const rounds = (s, pct) => s !== undefined && Math.abs(Number(s) - pct) <= 0.5 * 10 ** -((s.split('.')[1] ?? '').length) + 1e-9;
// every GF-L13 finding for anyone (not a member kind) that is a LEAK
const anyoneLeaks = r => r.find('GF-L13').filter(f => !isMember(f) && f.severity === 'leak');
const all = []; // every finding of every design run here (for the closing check on bounds)
const C = d => {
  const r = check(d);
  if (r.code !== 0 && r.code !== 1) ok(false, `the design was not judged (exit ${r.code}): ${JSON.stringify(d.public)}`, r.stderr.slice(0, 300));
  all.push(...r.findings);
  return r;
};

// ---- the count, from rules.md's words. n hidden amounts 0..max in order, known amounts at the given positions
// of the sequence (known: [{ at, v }]), the running total starting at `start`. Published: the goal's and the
// cap's answers after every change (every) or only at the end, a total after the given numbers of changes
// (totalsAfter), at the end (total), "everyone paid" at the end (paid) or after every `paidEach` changes (a
// round's roster). Returns, of the (max + 1)^n ways: per[j], how many leave hidden amount j at one value; hit,
// the largest of those (GF-63's figure, pct in percent); union, how many leave some amount or other (not the figure).
function share({ n, max, start = 0, goal: G, cap: K, every = true, total: T = false, paid: P = false, known = [], totalsAfter = [], paidEach = 0 }) {
  const len = n + known.length, kAt = new Map(known.map(k => [k.at, k.v])), tA = new Set(totalsAfter);
  const V = max + 1, N = V ** n, a = new Array(n);
  const ans = s => (G !== undefined ? (s >= G ? 'M' : 'm') : '') + (K !== undefined ? (s <= K ? 'U' : 'o') : '');
  const keyOf = idx => {
    let x = idx; for (let i = 0; i < n; i++) { a[i] = x % V; x = Math.floor(x / V); }
    let s = start, h = 0, key = '', allPaid = true;
    for (let p = 0; p < len; p++) {
      const v = kAt.has(p) ? kAt.get(p) : a[h++];
      if (v < 1) allPaid = false;
      s += v;
      if (every) key += ans(s);
      if (tA.has(p + 1)) key += `|${s}|`;
      if (paidEach && (p + 1) % paidEach === 0) { key += allPaid ? 'P' : 'p'; allPaid = true; }
    }
    if (!every) key += ans(s);
    if (P) key += allPaid ? 'P' : 'p';
    if (T) key += `|${s}`;
    return key;
  };
  const cls = new Map();
  for (let i = 0; i < N; i++) {
    const k = keyOf(i), c = cls.get(k);
    if (!c) cls.set(k, a.slice()); else for (let j = 0; j < n; j++) if (c[j] !== a[j]) c[j] = -1;
  }
  let union = 0; const per = new Array(n).fill(0);
  for (let i = 0; i < N; i++) { const c = cls.get(keyOf(i)); if (c.some(x => x >= 0)) union++; for (let j = 0; j < n; j++) if (c[j] >= 0) per[j]++; }
  const hit = Math.max(...per);
  return { hit, N, pct: 100 * hit / N, per, union };
}
// the spread of a round-end total over k amounts 0..max (to average a later round in, as rules.md says)
function sumDist(k, max) {
  let d = [1];
  for (let i = 0; i < k; i++) { const e = new Array(d.length + max).fill(0); d.forEach((p, s) => { for (let v = 0; v <= max; v++) e[s + v] += p / (max + 1); }); d = e; }
  return d;
}
// Eleventh review (GF-63@63ba04): "counted over every total that any number of earlier rounds can leave", one hidden
// amount at a time. This used one earlier round, and averaged each start's largest amount instead of one amount; it
// now takes 1 to 8 earlier rounds and the largest amount after averaging. Every start at the goal or more looks alike.
const laterRound = (n, max, opts) => {
  const f = Array.from({ length: opts.goal + 1 }, (_, s0) => share({ n, max, start: s0, ...opts }));
  let best = 0;
  for (let j = 1; j <= 8; j++) { const d = sumDist(n * j, max); for (let i = 0; i < n; i++) best = Math.max(best, d.reduce((acc, p, s0) => { const c = f[Math.min(s0, opts.goal)]; return acc + p * 100 * c.per[i] / c.N; }, 0)); }
  return best;
};
// a hand count that disagrees with the arithmetic in the comments is a broken test, not a finding
const sure = (cond, what) => { if (!cond) throw new Error(`hand count: ${what}`); };

// =====================================================================================================
// 1. Counted or bounded (GF-63, "What it can't do"). A goal of max after every change: by count the only amount
//    left at one value is a first change of exactly max ("met" from 0); a change after it starts from a running
//    total that is only bounded. A round of 3 at 0..100: 10201 of 101^3 ways = 1 in 101 = 0.99%: NARROWS.
//    3 holders in rounds of 3: every round holds 3 hidden amounts, within what is counted ("three amounts up to
//    about 300"), and a run of two rounds or more at 0..100 is past what is counted and "left: a known limit, not
//    a bound". 4 holders in rounds of 4: 101^4 = 104 million ways, past "about 30 million": a bound decides,
//    "it can call a LEAK that the count would not ... and the finding says so". The README names the figure for
//    rounds of 3 to 6 at amounts to 100: "at most about 1.1%, where rounds of 3 alone count 0.99%".
// =====================================================================================================
{
  const c3 = share({ n: 3, max: 100, goal: 100 });
  sure(c3.hit === 10201 && c3.N === 1030301, 'a round of 3 at 0..100, goal 100 after every change: 10201 in 1030301');
  const three = C(D(3, 3, 100, [goal(100, 'every_change')]));
  const f3 = one(three, 'GF-L13', 'floor');
  ok(f3?.severity === 'narrows' && /exactly 100\b/.test(f3.what) && !bound(f3), 'GF-63 3 holders, rounds of 3, max 100, goal 100 after every change -> floor exactly 100, counted, NARROWS (1 in 101 = 0.99%)', f3);
  ok(anyoneLeaks(three).length === 0, 'GF-63 the same -> no GF-L13 LEAK for anyone (no kind round either: the round says no more than its first answer)', three.find('GF-L13'));
  const four = C(D(4, 4, 100, [goal(100, 'every_change')]));
  const f4 = one(four, 'GF-L13', 'floor');
  ok(f4?.severity === 'leak' && bound(f4), 'GF-63 4 holders, rounds of 4 (101^4 ways, past what is counted) -> the same floor is a LEAK only a bound calls, and it says so ("at most about", "the true chance can be lower")', f4);
  ok(boundPct(f4) >= c3.pct, `GF-63 the bound "can only be high": at least the count, ${c3.pct.toFixed(2)}%`, f4);
  ok(/exactly 100\b/.test(f4?.what ?? ''), 'GF-63 the bounded LEAK still names the one value (exactly 100)', f4);
  // the README's own example: 6 holders, rounds of 3 (3 to 6 hidden amounts), amounts to 100, a goal after every change.
  const six = C(D(6, 3, 100, [goal(100, 'every_change')]));
  const f6 = one(six, 'GF-L13', 'floor');
  ok(f6?.severity === 'leak' && bound(f6) && /at most about 1\.1%/.test(text(f6)), 'GF-63 README example: rounds of 3 to 6 hidden amounts at amounts to 100, goal after every change -> "at most about 1.1%", a LEAK the count (0.99%) would not call', f6);
  // "never misses one": the same region with max 99 is 1 in 100 by count: a LEAK, bound or not.
  ok(sev(C(D(6, 3, 99, [goal(99, 'every_change')])), 'GF-L13', 'floor') === 'leak', 'GF-63 the same at max 99 (1 in 100 by count) -> floor LEAK: the bound never misses one');
}

// =====================================================================================================
// 2. A round of four hidden payers (GF-63, GF-49). 4 holders, rounds of 4, a goal after every change and the
//    total at each round end. Round 1 starts at 0; later rounds start after a round-end total, "the total's
//    spread over the earlier rounds is averaged in" (laterRound). The figure for anyone is the largest of those.
// =====================================================================================================
{
  const opts = goalV => ({ goal: goalV, total: true });
  const des = (max, goalV) => C(D(4, 4, max, [goal(goalV, 'every_change'), total('round_end')]));
  // goal 13, max 10: round 1, the 4th amount is left at one value in 180 of 14641 ways (1.23%; per amount
  // [2, 2, 19, 180]). One-amount findings
  // each hold less (a "not met" then the total, a "met" then the total: about 0.6% each), so the LEAK is
  // carried by kind round, counted (4 amounts at 0..10 is 14641 ways).
  const a = share({ n: 4, max: 10, ...opts(13) });
  sure(a.hit === 180 && a.N === 14641 && a.per[3] === 180, 'four payers, max 10, goal 13: 180 in 14641 (the 4th amount)');
  const r13 = des(10, 13), k13 = one(r13, 'GF-L13', 'round');
  ok(k13?.severity === 'leak' && !bound(k13), 'GF-63 four payers, max 10, goal 13 after every change + round-end totals -> kind round LEAK, counted (180 in 14641)', r13.find('GF-L13'));
  ok(rounds(shownPct(k13), a.pct), `GF-63 the same: the figure shown is the count, ${a.pct.toFixed(3)}%`, k13);
  ok(/\b4 hidden amounts\b/.test(text(k13)) && k13?.about === 'at_least_goal', 'GF-63/rules.md the round finding names how many hidden amounts stand in it (4) and is about the goal', k13);
  // Second pass: rules.md (GF-L13 row) now names a round kind's "about": "the goal or cap answered after every
  // change, else everyone_paid when published, else the goal or cap answered at the close, else total". A cap of
  // 12 after every change gives the same signatures as a goal of 13 ("over" is 13 or more): 180 in 14641, about
  // the cap; with a goal of 30 answered once beside it, still about the cap (answered after every change).
  const capR = C(D(4, 4, 10, [cap(12, 'every_change'), total('round_end')])), kc = one(capR, 'GF-L13', 'round');
  ok(kc?.severity === 'leak' && kc.about === 'at_most_cap' && rounds(shownPct(kc), a.pct), 'GF-63/rules.md cap 12 after every change, four payers, max 10 -> kind round LEAK (180 in 14641) about "at_most_cap"', kc);
  const both = one(C(D(4, 4, 10, [cap(12, 'every_change'), goal(30, 'once'), total('round_end')])), 'GF-L13', 'round');
  ok(both?.about === 'at_most_cap', 'GF-63/rules.md the same with a goal answered once beside it -> the round kind is about the cap, the fact answered after every change', both);
  // goal 6, max 10: round 1, 58 in 14641 = 0.40% (the 4th amount); a later round, averaged over round 1's
  // total: 0.05%. NARROWS.
  const b = share({ n: 4, max: 10, ...opts(6) }), bl = laterRound(4, 10, opts(6));
  sure(b.hit === 58 && bl < 0.1, 'four payers, max 10, goal 6: 58 in 14641; later rounds about 0.05%');
  const r6 = des(10, 6);
  ok(anyoneLeaks(r6).length === 0 && !one(r6, 'GF-L13', 'round'), 'GF-63 four payers, max 10, goal 6 (0.40% in round 1, 0.05% later) -> no GF-L13 LEAK for anyone, no kind round', r6.find('GF-L13'));
  // goal 20, max 10: rules.md's own example, worked. Round 1: a "met" after two changes is 10 and 10 (121 ways),
  // a "met" after three and a total of 20 is a last 0 (65 ways), a "not met" after three and a total of 29 is a
  // last 10 (75 ways), and the total's two extremes. Per amount: the 1st and 2nd are left at one value in 122
  // ways each, the 3rd in 5, the 4th in 145 (75 + 65 + 5 more where a total and answers meet): the figure is
  // 145 in 14641 = 0.99%, NARROWS. Some amount or other is left at one value in 264 ways (1.80%), but GF-63
  // (d57d3c): "the largest is the figure, not the share that leaves some amount or other"; rules.md: "each of
  // four amounts is left at one value 0.9% of the time is NARROWS, even if together that happens 1.8%". A later
  // round, averaged over the earlier rounds' total: 0.74%. Second pass: stale (the first pass counted the union and
  // marked this KNOWN FAILING), rewritten: no LEAK for anyone.
  const c = share({ n: 4, max: 10, ...opts(20) }), cl = laterRound(4, 10, opts(20));
  sure(c.union === 264 && c.per.join() === '122,122,5,145' && cl < 0.95, 'four payers, max 10, goal 20: per amount 122, 122, 5, 145 of 14641 (264 for some amount or other); later rounds 0.74%');
  const r20 = des(10, 20);
  ok(anyoneLeaks(r20).length === 0, `GF-63 four payers, max 10, goal 20 -> the largest per-amount share is ${c.hit} in ${c.N} = ${c.pct.toFixed(2)}% (together ${(100 * c.union / c.N).toFixed(2)}%, not the figure): no GF-L13 LEAK for anyone`, r20.find('GF-L13').filter(f => !isMember(f)).map(f => `${f.variant}:${f.severity}: ${f.why.slice(-160)}`));
  // goal 4, max 9: round 1, 32 in 10000 = 0.32%; a later round averaged over round 1's total: 0.04%. GF-44: a
  // change compared with a round-end total "needs the total to sit at one value first, which is counted in its
  // chance before any call (GF-49): NARROWS unless a round can be made of known actors alone" (nothing is
  // revealed). A round-end total of 3 after four amounts 0..9 is 20 in 10^4, then a change of 0: 0.02%.
  // (Second pass: this failed against round 10's first checker, a ceiling LEAK "about 1.00%" "when the last
  // round-end total is 3"; reported unchanged, it passes now.)
  const e = share({ n: 4, max: 9, ...opts(4) }), el = laterRound(4, 9, opts(4));
  sure(e.hit === 32 && el < 0.1, 'four payers, max 9, goal 4: 32 in 10000; later rounds about 0.04%');
  const r4 = des(9, 4);
  ok(anyoneLeaks(r4).every(bound), 'GF-44/GF-63 four payers, max 9, goal 4 (0.32% in round 1, 0.04% later) -> no GF-L13 LEAK for anyone but one a named bound calls', anyoneLeaks(r4));
}

// =====================================================================================================
// 3. Three payers with a goal after every change, "everyone paid" and a round-end total (GF-63: "tried against
//    the goal's and the cap's answers, "everyone paid" and the round's total"). 3 holders, rounds of 3.
//    A paid "no" joins the answers: e.g. goal 10, max 20, "not met" after one change, "met" after two, "no",
//    total 30: if the first change were 1 or more, one of the other two is 0 and the two add up to 20 or less,
//    so the first is 10 or more, against "not met" (9 or less): the first change is 0.
// =====================================================================================================
{
  const opts = goalV => ({ goal: goalV, total: true, paid: true });
  const des = goalV => C(D(3, 3, 20, [goal(goalV, 'every_change'), paid(), total('round_end')]));
  // goal 5: the 1st amount is left at one value in 144 of 9261 ways = 1.55% (per amount [144, 7, 21]): LEAK for
  // anyone, carried by kind round, which names "everyone paid" among what it joins.
  const a = share({ n: 3, max: 20, ...opts(5) });
  sure(a.hit === 144 && a.N === 9261 && a.per[0] === 144, 'three payers, max 20, goal 5, paid and total: 144 in 9261 (the 1st amount)');
  const r5 = des(5), k5 = one(r5, 'GF-L13', 'round');
  ok(anyoneLeaks(r5).length > 0 && k5?.severity === 'leak' && !bound(k5), 'GF-63 three payers, max 20, goal 5 after every change, "everyone paid" and a round-end total -> 144 in 9261 (1.55%): kind round LEAK, counted', r5.find('GF-L13'));
  ok(rounds(shownPct(k5), a.pct), `GF-63 the same: the figure shown is the largest per-amount count, ${a.pct.toFixed(3)}% (not the ${(100 * a.union / a.N).toFixed(2)}% for some amount or other)`, k5);
  ok(/everyone paid/.test(k5?.what ?? '') && /total/.test(k5?.what ?? ''), 'GF-63 the same: the round finding says it joins the goal\'s answers, "everyone paid" and the total', k5);
  // goal 15: per amount [29, 7, 51]: 51 in 9261 = 0.55% in round 1; a later round, averaged: 0.24%. No LEAK
  // for anyone.
  const b = share({ n: 3, max: 20, ...opts(15) }), bl = laterRound(3, 20, opts(15));
  sure(b.hit === 51 && bl < 0.3, 'three payers, max 20, goal 15: 51 in 9261; later rounds about 0.24%');
  const r15 = des(15);
  ok(anyoneLeaks(r15).length === 0, 'GF-63 three payers, max 20, goal 15 (0.55% in round 1, 0.24% later) -> no GF-L13 LEAK for anyone', r15.find('GF-L13').filter(f => !isMember(f)));
  ok(r15.find('GF-L09').filter(f => f.variant === 'floor' && f.severity === 'leak').every(f => /^To a member/.test(f.what)), 'GF-63/GF-42 the same -> a GF-L09 floor LEAK, if any, is a member\'s (anyone\'s joint count is under the line)', r15.find('GF-L09'));
  // goal 10: per amount [74, 7, 36]: the 1st amount, 74 in 9261 = 0.80% (65 of those need the paid "no", as
  // worked above; 9 more join a paid yes or the total with the answers); a later round, averaged: 0.11%. Some amount or other: 103
  // in 9261 = 1.11%, which is not the figure (GF-63@63ba04). Second pass: stale (the first pass counted the union
  // and marked this KNOWN FAILING), rewritten: no LEAK for anyone, the paid "no" still counted with the answers
  // (without "everyone paid" the 1st amount is left at one value in 4 ways only).
  const c = share({ n: 3, max: 20, ...opts(10) }), cNoPaid = share({ n: 3, max: 20, goal: 10, total: true }), cl = laterRound(3, 20, opts(10));
  sure(c.hit === 74 && c.per[0] === 74 && c.union === 103 && cNoPaid.per[0] === 4 && cl < 0.2, 'three payers, max 20, goal 10: 74 in 9261 for the 1st amount with paid, 4 without; later rounds 0.11%');
  const r10 = des(10);
  ok(anyoneLeaks(r10).length === 0 && r10.find('GF-L09').filter(f => f.variant === 'floor' && f.severity === 'leak').every(f => /^To a member/.test(f.what)),
    `GF-63 three payers, max 20, goal 10, paid and total -> the largest per-amount share is ${c.hit} in ${c.N} = ${c.pct.toFixed(2)}%: no LEAK for anyone (a GF-L09 floor LEAK, if any, is a member's)`, r10.findings.filter(f => (f.code === 'GF-L13' && !isMember(f)) || f.code === 'GF-L09').map(f => `${f.code} ${f.variant}:${f.severity}`));
}

// =====================================================================================================
// 4. One run from the start against round by round (GF-63; rules.md: "Rounds that follow one another with
//    nothing published at a round's end but "everyone paid" ... look like one long round from the start").
//    3 holders, rounds of 3, max 7, a goal after every change.
//    A: the total only once, at the close: rounds 1 and 2 are one run of 6 hidden amounts (8^6 = 262144 ways,
//       counted; a run of 9 is past what is counted and left).
//    B: the same with the total at every round end: not one run; each later round starts after a total anyone reads.
// =====================================================================================================
{
  const A = (goalV, extra = []) => C(D(3, 3, 7, [goal(goalV, 'every_change'), total('once'), ...extra]));
  const B = goalV => C(D(3, 3, 7, [goal(goalV, 'every_change'), total('round_end')]));
  const runText = f => /one run from the start/.test(text(f));
  // goal 24: one round alone 2 in 512 (0.39%, only the total's extremes); the run of two rounds leaves its 6th
  // amount at one value in 2718 of 262144 ways (1.04%): LEAK, carried by kind round, counted, and it says the
  // rounds are one run.
  const r1 = share({ n: 3, max: 7, goal: 24, total: true }), r2 = share({ n: 6, max: 7, goal: 24, total: true });
  sure(r1.hit === 2 && r2.hit === 2718 && r2.per[5] === 2718, 'run, goal 24: 2 in 512 for one round, 2718 in 262144 for two (the 6th amount)');
  const a24 = A(24), k24 = one(a24, 'GF-L13', 'round');
  ok(k24?.severity === 'leak' && runText(k24) && !bound(k24), 'GF-63 A: goal 24 after every change, total once, max 7 -> kind round LEAK: two rounds counted as one run from the start (2718 in 262144)', k24);
  ok(rounds(shownPct(k24), r2.pct), `GF-63 A: the figure is the run's count, ${r2.pct.toFixed(3)}% (one round alone is ${r1.pct.toFixed(2)}%)`, k24);
  ok(['floor', 'ceiling'].every(v => sev(a24, 'GF-L13', v) !== 'leak'), 'GF-63 A: no one-amount finding carries it (floor and ceiling under the line on their own)', a24.find('GF-L13').filter(f => !isMember(f)));
  // goal 25: the run's 6th amount, 2153 in 262144 (0.82%), and one round 0.39%: no LEAK for anyone.
  const s25 = share({ n: 6, max: 7, goal: 25, total: true });
  sure(s25.hit === 2153, 'run, goal 25: 2153 in 262144');
  const a25 = A(25);
  ok(anyoneLeaks(a25).length === 0, 'GF-63 A: goal 25 -> the run is 0.82%: no GF-L13 LEAK for anyone', a25.find('GF-L13').filter(f => !isMember(f)));
  // the member (one of the three) knows their own amounts, placed anywhere in each round at any value: two
  // rounds hold 4 other hidden amounts and 2 known ones. Worst placement (own 7 first in round 1, own 1
  // second in round 2): the last other amount, 153 in 4096 = 3.74%: member_round LEAK.
  let best = { pct: 0 };
  for (let p1 = 0; p1 < 3; p1++) for (let v1 = 0; v1 <= 7; v1++) for (let p2 = 0; p2 < 3; p2++) for (let v2 = 0; v2 <= 7; v2++) {
    const s = share({ n: 4, max: 7, goal: 25, total: true, known: [{ at: p1, v: v1 }, { at: 3 + p2, v: v2 }] });
    if (s.pct > best.pct) best = s;
  }
  sure(best.hit === 153 && best.N === 4096, 'run, goal 25, a member: 153 in 4096');
  const m25 = one(a25, 'GF-L13', 'member_round');
  ok(m25?.severity === 'leak' && runText(m25) && rounds(shownPct(m25), best.pct), `GF-63/GF-43 A: goal 25 -> member_round LEAK over the run, ${best.pct.toFixed(2)}% (the member's own amounts placed at their worst)`, m25);
  // "everyone paid" at each round end does not break the run: a yes/no for each round of it. Goal 25 with paid:
  // the 6th amount, 3117 in 262144 = 1.19% over the run: LEAK, still one run.
  const p25 = share({ n: 6, max: 7, goal: 25, total: true, paidEach: 3 });
  sure(p25.hit === 3117, 'run with paid, goal 25: 3117 in 262144');
  const ap = A(25, [paid()]), kp = one(ap, 'GF-L13', 'round');
  ok(kp?.severity === 'leak' && runText(kp) && /everyone paid/.test(kp.what) && rounds(shownPct(kp), p25.pct), 'GF-63 A with "everyone paid" at each round end, goal 25 -> still one run (1.19% by count): kind round LEAK that names "everyone paid"', kp);
  // B: a total at each round end. Round 1 alone 0.39%; a later round from a total anyone reads, averaged over what
  // the earlier rounds can leave (per amount): goal 24 2.04%, goal 25 2.06%: LEAK for anyone either way, and not
  // counted as a run. (Eleventh review: were 1.79% and 1.48%, from one earlier round and the old average; the
  // figure is now checked too.)
  const b24 = laterRound(3, 7, { goal: 24, total: true }), b25 = laterRound(3, 7, { goal: 25, total: true });
  sure(Math.abs(b24 - 2.040) < 0.001 && Math.abs(b25 - 2.064) < 0.001, 'a round after a total, goals 24 and 25');
  for (const v of [24, 25]) {
    const r = B(v);
    ok(anyoneLeaks(r).some(f => rounds(shownPct(f), v === 24 ? b24 : b25)) && !r.findings.some(runText), `GF-63 B: goal ${v}, total at every round end -> a LEAK for anyone from the round after a total (${(v === 24 ? b24 : b25).toFixed(2)}%), and nothing calls the rounds one run`, r.find('GF-L13').filter(f => !isMember(f)));
  }
}

// =====================================================================================================
// 5. The known limit ("What it can't do"): "A run past what can be counted is not counted at all: 2 holders,
//    1 revealed, a goal of 101 after every change at amounts to 100 is 1.98% over two rounds by the brute force
//    and NARROWS here." Rounds of 2: one hidden and one revealed amount each. By hand: in one round the
//    revealed amount placed before the hidden x at 1 leaves x = 100 on a "met" (1 in 101), or at 100 leaves x = 0
//    on a "not met": one value per placement, 1 in 101 = 0.99%. Over two rounds as one run: revealed 1, x1,
//    revealed 1, x2: a "met" after x1 says 100, a "met" first after the second 1 says 99: 2 in 101 = 1.98%.
// =====================================================================================================
{
  let one1 = 0;
  for (const at of [0, 1]) for (let v = 0; v <= 100; v++) one1 = Math.max(one1, share({ n: 1, max: 100, goal: 101, known: [{ at, v }] }).hit);
  const two = share({ n: 2, max: 100, goal: 101, known: [{ at: 0, v: 1 }, { at: 2, v: 1 }] });
  sure(one1 === 1 && two.hit === 202 && two.per[0] === 202 && two.N === 10201, 'known limit: 1 in 101 for one round, 202 in 10201 for two (x1)');
  const r = C(D(2, 2, 100, [goal(101, 'every_change'), shown(1)]));
  ok(r.find('GF-L13').filter(f => ['floor', 'ceiling', 'round'].includes(f.variant)).every(f => f.severity === 'narrows') && one(r, 'GF-L13', 'floor'), 'GF-63 known limit: 2 holders, 1 revealed, goal 101 after every change, max 100 -> floor (and ceiling, round) NARROWS: the two-round run is not counted', r.find('GF-L13'));
  ok(/exactly 100\b/.test(one(r, 'GF-L13', 'floor')?.what ?? '') && !bound(one(r, 'GF-L13', 'floor')), 'GF-63 known limit: the floor still says exactly 100, counted for one round (1 in 101), not a bound', one(r, 'GF-L13', 'floor'));
  // GF-60 is a rule beside it: all but one holder revealed, so the hidden sum over many rounds is a LEAK.
  ok(sev(r, 'GF-L13', 'sum') === 'leak', 'GF-60 known limit design: the hidden holder\'s sum over many rounds -> kind sum LEAK (all but one revealed)', r.find('GF-L13'));
}

// =====================================================================================================
// 6. GF-55's new sentence: "The sum over many rounds (GF-60) is not found this way: walking the total up to the
//    answer takes one answer per step, and asks counts a fixed number of answers." The rest of GF-55 stays:
//    asked more than once is worked out "as if an answer could come after any change" for GF-L13.
// =====================================================================================================
{
  const sums = r => r.find('GF-L13').filter(f => f.variant === 'sum' || f.variant === 'member_sum');
  // goal 50, max 100, 6 holders, rounds of 3: after every change, a member walks the total up 1 at a time
  // (member_sum, NARROWS: 5 other hidden holders share the sum). Once, asked twice: no sum kind, but the floor
  // of 50 from "an answer could come after any change" (asked once at the close: no floor, 50 - 200 < 0).
  const every = C(D(6, 3, 100, [goal(50, 'every_change')])), twice = C(D(6, 3, 100, [goal(50, 'once', { asks: 2 })]));
  const onceOnly = C(D(6, 3, 100, [goal(50, 'once')]));
  ok(sums(every).length > 0, 'GF-60 (control) goal 50 after every change -> a sum kind (member_sum)', every.find('GF-L13'));
  ok(sums(twice).length === 0, 'GF-55 goal 50 once, asked twice -> no GF-60 sum kind', twice.find('GF-L13'));
  ok(sev(twice, 'GF-L13', 'floor') === 'narrows' && !one(onceOnly, 'GF-L13', 'floor'), 'GF-55 the same -> GF-L13 still worked out as after any change: a floor of 50 that asking once does not give', { twice: twice.find('GF-L13'), once: onceOnly.find('GF-L13') });
  ok(sums(C(D(6, 3, 100, [goal(50, 'once', { asks: 5 })]))).length === 0, 'GF-55 asked five times -> still no sum kind (a fixed number of answers)');
  // a cap with 3 of 6 holders revealed: at every round end, a round of known actors alone is allowed (GF-60:
  // "or at every round's end, when a round of known actors alone is allowed"): kind sum. Once, asked twice:
  // no sum. At round end and asked twice: the sum stays, from the round-end answers, not from asks.
  const capD = (when, asks) => C(D(6, 3, 100, [cap(1000, when, { asks }), shown(3)]));
  ok(sums(capD('round_end', 1)).length > 0, 'GF-60 (control) cap 1000 at every round end, 3 of 6 revealed -> a sum kind');
  ok(sums(capD('once', 2)).length === 0, 'GF-55 the same cap once, asked twice -> no sum kind');
  ok(sums(capD('round_end', 2)).length > 0, 'GF-55/GF-60 the same cap at every round end, asked twice -> the sum kind stays (it comes from the round-end answers)');
  // GF-L04 kind asks: a LEAK over amounts 0 or 1 (the change that turns it is exactly 1), NARROWS over 0..2.
  ok(sev(C(D(6, 3, 1, [goal(2, 'once', { asks: 2 })])), 'GF-L04', 'asks') === 'leak' && sev(C(D(6, 3, 2, [goal(2, 'once', { asks: 2 })])), 'GF-L04', 'asks') === 'narrows', 'GF-55 GF-L04 asks: LEAK over votes, NARROWS over 0..2');
  // "The kind round stays about a round": asked twice at the close has no round end to turn at.
  ok(!one(C(D(6, 3, 1, [goal(2, 'once', { asks: 2 })])), 'GF-L04', 'round') && !!one(C(D(6, 3, 1, [goal(2, 'round_end', { asks: 2 })])), 'GF-L04', 'round'), 'GF-55 GF-L04 kind round only when the answer is at round end, asked twice or not');
}

// =====================================================================================================
// 7. The kinds round and member_round are accepted kind by kind, naming what they are about (GF-16, GF-24;
//    README: rules with several kinds are accepted kind by kind, and an acceptance names the fact it is about).
//    Design A of section 4 at goal 24 (kind round about the goal) and goal 25 (member_round).
// =====================================================================================================
{
  const d24 = D(3, 3, 7, [goal(24, 'every_change'), total('once')]);
  const why = 'Two rounds of three at amounts to seven is a risk this group takes.';
  const acc = (variant, about) => ({ rule: 'GF-L13', variant, about, severity: 'leak', why });
  const withAcc = (d, a) => C({ ...d, accept: a });
  const ok24 = withAcc(d24, [acc('round', 'at_least_goal')]);
  ok(ok24.code !== 2 && one(ok24, 'GF-L13', 'round')?.accepted, 'GF-16/GF-24 kind round accepted with variant "round" and about "at_least_goal" -> accepted', one(ok24, 'GF-L13', 'round'));
  ok(!one(withAcc(d24, [acc('round', 'total')]), 'GF-L13', 'round')?.accepted, 'GF-24 the same acceptance about "total" -> not accepted (another fact)');
  ok(!one(withAcc(d24, [acc('member_round', 'at_least_goal')]), 'GF-L13', 'round')?.accepted, 'GF-16 accepting member_round -> kind round stays open');
  const d25 = D(3, 3, 7, [goal(25, 'every_change'), total('once')]);
  const m = withAcc(d25, [acc('round', 'at_least_goal')]);
  ok(m.code === 1 && one(m, 'GF-L13', 'member_round') && !one(m, 'GF-L13', 'member_round').accepted, 'GF-16 accepting kind round -> member_round stays open, exit 1', one(m, 'GF-L13', 'member_round'));
  const narrowAcc = withAcc(d24, [{ ...acc('round', 'at_least_goal'), severity: 'narrows' }]);
  ok(narrowAcc.code === 1 && !one(narrowAcc, 'GF-L13', 'round')?.accepted, 'GF-35/GF-63 kind round accepted at NARROWS while it is a LEAK -> re-opened, exit 1', one(narrowAcc, 'GF-L13', 'round'));
}

// =====================================================================================================
// 8. "Everyone paid" with a round-end total and one hidden actor beside revealed ones (6 holders, rounds of 3,
//    2 revealed, max 100). The total less the revealed amounts is the hidden one: GF-L03. rules.md: "When the
//    round-end total leaves one hidden amount alone (every other amount of its round revealed or known), that is
//    GF-L03's finding", and "GF-L09 floor keeps the paid answer's own chance": a "no" about that one actor is
//    its 0, 1 in 101 (0.99%): NARROWS (GF-42, GF-49). A yes says 1 or more, not "exactly 1".
//    KNOWN FAILING (reported, re-judged in the second pass against GF-42@d38170 and rules.md as they stand: both
//    unchanged on this): GF-L09 floor says a yes "together with the total published with it ... leaves the
//    hidden amount exactly 1", "about 100% ... (101 in 101)", a LEAK. The total less the revealed amounts leaves
//    the hidden one at whatever it is, not at 1, and that is GF-L03's finding.
// =====================================================================================================
{
  const r = C(D(6, 3, 100, [paid(), total('round_end'), shown(2)]));
  ok(r.has('GF-L03'), 'GF-L03 paid + round-end total, every amount of the round but one revealed -> the last one is the rest (GF-L03)', r.codes);
  const f = one(r, 'GF-L09', 'floor');
  ok(f?.severity === 'narrows' && !/exactly 1 /.test(f.what), 'GF-42/GF-63 KNOWN FAILING the same -> GF-L09 floor keeps the paid answer\'s own chance (a "no" is 1 in 101): NARROWS, and a yes is not "exactly 1"', f);
}

// =====================================================================================================
// 9. Large designs ("Known limits": "Many revealed amounts (tens of thousands) or amounts to a billion: a crash
//    or minutes | Under a second"). Each must be judged (exit 1: something is open) in seconds.
// =====================================================================================================
{
  const timed = d => { const t = Date.now(); const r = run(file(d), ['--format', 'json']); return { ...r, ms: Date.now() - t }; };
  const big1 = timed(D(50000, 3, 1000000000, [goal(1500000000, 'every_change'), cap(40000000000, 'every_change'), paid(), total('round_end'), shown(49990)]));
  ok(big1.code === 1 && big1.ms < 5000, `GF-63 50000 holders, 49990 revealed, amounts to a billion, goal and cap after every change, paid and round-end total -> exit 1 in seconds (${big1.ms} ms)`, { code: big1.code, ms: big1.ms, stderr: big1.stderr.slice(0, 200) });
  const big2 = timed(D(60000, 5, 1000000000, [goal(3000000000, 'every_change'), paid(), shown(59996)]));
  ok(big2.code === 1 && big2.ms < 5000, `GF-63 60000 holders, 59996 revealed, rounds of 5, amounts to a billion, goal after every change and paid -> exit 1 in seconds (${big2.ms} ms)`, { code: big2.code, ms: big2.ms, stderr: big2.stderr.slice(0, 200) });
  const big3 = timed(D(20000, 3, 1000000000, [goal(1000000000, 'every_change'), total('once')]));
  ok(big3.code === 1 && big3.ms < 5000, `GF-63 20000 hidden holders, amounts to a billion, goal after every change and a total once -> exit 1 in seconds (${big3.ms} ms)`, { code: big3.code, ms: big3.ms, stderr: big3.stderr.slice(0, 200) });
}

// =====================================================================================================
// 10. Every figure a bound gives is said to be one, and only ever makes a LEAK (GF-63: "a bound that can only be
//     high decides and the finding says so: it can call a LEAK that the count would not"; a bound under the
//     line would be no reason for a finding of its own). Over every finding of every design above.
// =====================================================================================================
{
  const named = all.filter(f => /bound that can only be high/.test(text(f)));
  ok(named.length >= 2 && named.every(f => f.severity === 'leak' && bound(f) && boundPct(f) >= 1), `GF-63 every finding that names a bound (${named.length} here) is a LEAK, says "at most about" a figure of 1% or more and that "the true chance can be lower"`, named.filter(f => !(f.severity === 'leak' && bound(f) && boundPct(f) >= 1)));
  ok(all.filter(f => f.severity === 'leak' && /at most about/.test(text(f))).every(bound), 'GF-63 no LEAK says "at most about" without saying it is a bound that can only be high');
}

finish('tenth-review');
