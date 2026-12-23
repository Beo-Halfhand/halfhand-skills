// Held-out tests, thirteenth review: what changed in the README, SKILL.md and references/ after the twelfth review.
//  - GF-60 (55ba43): "Only hidden amounts under the goal, or up to the cap, are found: a larger one turns the answer by
//    itself. A LEAK when one hidden holder is all that is hidden from the observer (all but one revealed, for anyone; two
//    holders, for a member) and one amount, spread evenly, is that low 1 time in 100 or more; NARROWS otherwise."
//  - GF-64 (77f367), its fourth kind: "And it says so (kind two_answers) when a goal and a cap are both published and known
//    amounts can stand beside one hidden amount in a round: only the likeliest orders of the known amounts are tried, so
//    where the number of answers alone leaves room for a LEAK and none was found, that is said." rules.md, GF-L18: "Each
//    answer that comes while the hidden amount can still turn it splits its values once, so n answers leave at most n
//    values known; said when n in (amounts.max + 1) is 1 in 100 or more and the likeliest orders of the known amounts gave
//    less (3 known amounts, both answered after every change: 8 answers, so up to amounts.max 799)."
//  - the README's six new rows about figures that were too low or too high; "Reading the result"; amounts.max in the
//    smallest step people pay in; the findings that start with "Over many rounds"; GF-N03 at the same moments only.
// Written from README.md, SKILL.md and references/ alone; the checker is run as a black box. Every expected figure comes
// from alone(), most(), walked() or slots() below (loops over every way, written from the README's words) or from the
// arithmetic in the comment; sure() stops the file when the two disagree. Nothing here is the checker's own output.
// covers: GF-10@3e9ebd
// covers: GF-11@c5bcc8
// covers: GF-16@25714f
// covers: GF-24@6dbe32
// covers: GF-35@021114
// covers: GF-42@d38170
// covers: GF-49@ca0885
// covers: GF-59@fc84af
// covers: GF-60@55ba43
// covers: GF-63@63ba04
// covers: GF-64@77f367
import { join } from 'node:path';
import { check, base, run, file, tmp, ok, finish, SKILL } from './_lib.mjs';

// ---- helpers (as in the eighth to twelfth reviews)
const D = (h, min, max, pub, over = {}) => {
  const d = base({ holders: { max: h }, amounts: { max, stored_as: 'commitment' }, public: pub, ...over });
  delete d.accept;
  d.rounds = { min_per_round: min };
  return d;
};
const E = 'every_change', R = 'round_end', O = 'once';
const g = (fact, value, when) => ({ fact, when, goal_set: 'before', asks: 1, value });
const goal = (value, when) => g('at_least_goal', value, when);
const cap = (value, when) => g('at_most_cap', value, when);
const total = when => ({ fact: 'total', when });
const shown = n => ({ fact: 'amount', holders: n });
const paid = (per_slot = false) => ({ fact: 'everyone_paid', when: R, per_slot });
const OWN = { operations: ['add', 'remove'], circuits: 'one', remove_rule: { who: 'holder_own', whole: false } };
const ORG = { operations: ['add', 'remove'], circuits: 'one', remove_rule: { who: 'organiser' } };
const one = (r, code, variant, about) => r.find(code).find(f => f.variant === variant && (about === undefined || f.about === about));
const isMember = f => /^member/.test(f.variant ?? '');
const isSum = f => f.variant === 'sum' || f.variant === 'member_sum'; // GF-60: a rule of its own, not a count
const anyone13 = r => r.find('GF-L13').filter(f => !isMember(f) && !isSum(f));
const leaks = r => anyone13(r).filter(f => f.severity === 'leak');
const inN = f => [...f.why.matchAll(/\((\d+) in (\d+)\)/g)].map(m => [Number(m[1]), Number(m[2])]); // "(4 in 301)"
const says = (r, k, n) => leaks(r).some(f => inN(f).some(([a, b]) => a === k && b === n));
// the largest figure a LEAK for anyone prints ("about 43%"), and half of its last digit
const topPct = r => leaks(r).flatMap(f => [...f.why.matchAll(/about ([0-9.]+)%/g)].map(m => ({ pct: Number(m[1]), half: 0.5 * 10 ** -(m[1].split('.')[1] ?? '').length + 1e-9 }))).reduce((a, b) => (b.pct > a.pct ? b : a), { pct: 0, half: 0 });
const two = r => r.find('GF-L18').filter(f => f.variant === 'two_answers');
const FULL = /NOT A FULL CHECK/;
const report = d => { const r = run(typeof d === 'string' ? d : file(d)); return { code: r.code, line: r.stdout.trimEnd().split('\n').pop(), stdout: r.stdout, stderr: r.stderr }; };
const said = r => ({ code: r.code, not_counted: r.json?.not_counted, open: r.findings.filter(f => f.severity !== 'note' && !f.accepted).map(f => `${f.code} ${f.variant ?? ''} ${f.about ?? ''}: ${f.severity}`) });
const brief = fs => fs.map(f => `${f.variant}:${f.severity}: ${f.why.slice(-260)}`);
const acceptAll = (r, keep = () => true) => r.findings.filter(f => f.severity !== 'note' && keep(f)).map(f => ({ rule: f.code, ...(f.variant ? { variant: f.variant } : {}), ...(f.about ? { about: f.about } : {}), severity: f.severity, why: 'Our reviewer worked this out by hand for the group.' }));
const C = d => {
  const r = check(d);
  if (r.code !== 0 && r.code !== 1) ok(false, `the design was not judged (exit ${r.code}): ${JSON.stringify(d.public)}`, r.stderr.slice(0, 300));
  return r;
};
const sure = (cond, what) => { if (!cond) throw new Error(`hand count: ${what}`); };

// ---- the counts. One hidden amount x (lo..max) in a round, known amounts before and after it. An answer after x is the
// same for every x below some value t and the other way from t on: "met" from goal - (known so far), "over the cap" from
// cap + 1 - (known so far), "paid" from 1. So the answers cut lo..max at those t, and x is left at one value where two
// cuts (or a cut and an end) are 1 apart. An answer before x says nothing about it.
const cutsOf = ({ max, lo = 0, goal: G, goalWhen, cap: K, capWhen, slot = false, paid: P = false }, row) => {
  const at = row.indexOf('h'), cuts = [];
  if (slot || (P && row.every(v => v === 'h' || v >= 1))) cuts.push(1); // the group's yes/no is about x when all others paid
  let sum = 0;
  row.forEach((v, i) => {
    if (v !== 'h') sum += v;
    if (i < at) return;
    const end = i === row.length - 1;
    if (G !== undefined && (goalWhen === E || end)) cuts.push(G - sum);
    if (K !== undefined && (capWhen === E || end)) cuts.push(K + 1 - sum);
  });
  return [...new Set(cuts.filter(t => t > lo && t <= max))].sort((a, b) => a - b);
};
const alone = (o, row) => { let from = o.lo ?? 0, n = 0; for (const t of [...cutsOf(o, row), o.max + 1]) { if (t - from === 1) n++; from = t; } return n; };
// every order and every size of m known amounts: the most values left alone (hit), and the most cuts any order gives
const most = (o, m) => {
  const lo = o.lo ?? 0, v = new Array(m).fill(lo), best = { hit: 0, cuts: 0, row: null };
  for (;;) {
    for (let p = 0; p <= m; p++) {
      const row = [...v.slice(0, p), 'h', ...v.slice(p)], n = cutsOf(o, row).length;
      if (n > best.cuts) best.cuts = n;
      if (n >= best.hit) { const k = alone(o, row); if (k > best.hit) { best.hit = k; best.row = row; } }
    }
    let i = 0; while (i < m && ++v[i] > o.max) v[i++] = lo;
    if (i === m) return { ...best, pct: 100 * best.hit / (o.max - lo + 1) };
  }
};

// =====================================================================================================
// 1. GF-60. Known amounts of 1, one after another, each followed by an answer: the answer turns at a step that says what
//    x was, for every x under the goal; an x of the goal or more has turned it at once, and all of those look alike.
//    walked() plays that for every x and counts the values with a turn of their own.
// =====================================================================================================
const walked = (max, G) => {
  let best = 0;
  for (let start = 0; start < G; start++) { // known amounts may come first; the best walk starts from 0
    const turn = new Map();
    for (let x = 0; x <= max; x++) { let steps = 0; while (start + x + steps < G) steps++; turn.set(steps, (turn.get(steps) ?? 0) + 1); }
    best = Math.max(best, [...turn.values()].filter(n => n === 1).length);
  }
  return best;
};
{
  // max 999: a goal of 9 finds 0..8, 9 in 1000 = 0.9%; a goal of 10 finds 0..9, 1%: on the line, so a LEAK. A cap turns at
  // cap + 1, so it finds 0..cap: a cap of 8 finds 9 values, a cap of 9 finds 10.
  sure(walked(999, 9) === 9 && walked(999, 10) === 10, 'goals of 9 and 10 at amounts to 999');
  const facts = when => [['goal 9: 9 in 1000', goal(9, when), 'narrows'], ['goal 10: 10 in 1000', goal(10, when), 'leak'], ['cap 8: 9 in 1000', cap(8, when), 'narrows'], ['cap 9: 10 in 1000', cap(9, when), 'leak']];
  for (const when of [E, R]) for (const [label, fact, want] of facts(when)) {
    // anyone: 3 holders, 2 revealed, rounds of 2 (so the two known holders can fill a round alone).
    const r = C(D(3, 2, 999, [fact, shown(2)])), f = one(r, 'GF-L13', 'sum');
    ok(f?.severity === want, `GF-60 one hidden holder, max 999, ${label}, ${when} -> sum ${want.toUpperCase()}`, f ?? said(r));
    // two hidden holders: NARROWS on both sides of the line. A member there has one other hidden from them: the line again.
    const h2 = C(D(4, 2, 999, [fact, shown(2)])), a = one(h2, 'GF-L13', 'sum'), m = one(h2, 'GF-L13', 'member_sum');
    ok(a?.severity === 'narrows', `GF-60 two hidden holders, max 999, ${label}, ${when} -> sum NARROWS`, a ?? said(h2));
    ok(want === 'leak' ? m?.severity === 'leak' : m === undefined || m.severity === 'narrows', `GF-60 the same for a member (one other hidden) -> member_sum ${want === 'leak' ? 'LEAK' : 'no LEAK'}`, m ?? said(h2));
  }
  for (const [label, fact, want] of facts(E)) {
    // a member: two holders in rounds of 2, nothing revealed; then three holders.
    const r = C(D(2, 2, 999, [fact])), f = one(r, 'GF-L13', 'member_sum');
    ok(f?.severity === want && !one(r, 'GF-L13', 'sum'), `GF-60 a member of two holders, max 999, ${label} -> member_sum ${want.toUpperCase()}, no sum for anyone`, f ?? said(r));
    const r3 = C(D(3, 3, 999, [fact]));
    ok(one(r3, 'GF-L13', 'member_sum')?.severity === 'narrows', `GF-60 a member of three holders, ${label} -> member_sum NARROWS (two others hidden)`, said(r3));
  }
  // The README's row: "a cap of 0 finds a 0 and nothing else (amounts to 150: 0.66%, called a LEAK)". 1 in 151, and the line
  // for one value is amounts.max 99.
  sure(walked(150, 1) === 1 && (100 / 151).toFixed(2) === '0.66', 'a cap of 0 finds one value');
  for (const [max, want] of [[99, 'leak'], [100, 'narrows'], [150, 'narrows']]) for (const [name, fact] of [['cap 0', cap(0, E)], ['goal 1', goal(1, E)]]) {
    const r = C(D(3, 2, max, [fact, shown(2)]));
    ok(one(r, 'GF-L13', 'sum')?.severity === want, `GF-60 README row: ${name}, max ${max}: a 0 and nothing else, 1 in ${max + 1} -> sum ${want.toUpperCase()}`, said(r));
  }
  // A goal above amounts.max finds every amount (the promise as it was).
  sure(walked(150, 151) === 151, 'a goal above the largest amount finds them all');
  ok(one(C(D(3, 2, 150, [goal(151, E), shown(2)])), 'GF-L13', 'sum')?.severity === 'leak', 'GF-60 goal 151, max 150: every amount is under it -> sum LEAK');
  // Each fact by itself: a goal of 9 beside a cap of 5000. The two findings are told apart by "about" (GF-24).
  const both = C(D(3, 2, 999, [goal(9, E), cap(5000, E), shown(2)]));
  ok(one(both, 'GF-L13', 'sum', 'at_least_goal')?.severity === 'narrows' && one(both, 'GF-L13', 'sum', 'at_most_cap')?.severity === 'leak', 'GF-60/GF-24 goal 9 and cap 5000, max 999 -> sum NARROWS about the goal, LEAK about the cap', said(both));
  // The finding must not say that any amount is found: with a goal of 9 it is the ones under 9 (GF-60), with a cap of 8 the
  // ones up to 8.
  const t9 = one(C(D(3, 2, 999, [goal(9, E), shown(2)])), 'GF-L13', 'sum'), c8 = one(C(D(3, 2, 999, [cap(8, E), shown(2)])), 'GF-L13', 'sum');
  ok(/under 9\b/.test(`${t9?.what} ${t9?.why}`) && /(up to 8|under 9|8 or less)\b/.test(`${c8?.what} ${c8?.why}`), 'GF-60 the finding says which amounts are found: under 9 for goal 9, up to 8 for cap 8', { t9, c8 });
  // GF-35: accepted as NARROWS at a goal of 9, it re-opens when the goal goes to 10.
  const acc = [{ rule: 'GF-L13', variant: 'sum', about: 'at_least_goal', severity: 'narrows', why: 'Fewer than one payment in a hundred is that small.' }];
  const a9 = C({ ...D(3, 2, 999, [goal(9, E), shown(2)]), accept: acc }), a10 = C({ ...D(3, 2, 999, [goal(10, E), shown(2)]), accept: acc });
  ok(!!one(a9, 'GF-L13', 'sum')?.accepted && !one(a10, 'GF-L13', 'sum')?.accepted && a10.code === 1, 'GF-60/GF-35 sum accepted at NARROWS with goal 9 -> with goal 10 it is a LEAK and open again', { a9: said(a9), a10: said(a10) });
}

// =====================================================================================================
// 2. GF-64, kind two_answers: both sides of the line. Removes by the holders themselves, so one round is checked
//    (GF-56), an amount is 0..max, and no run of rounds can be too long: the kind stands alone.
//    One hidden amount beside m known ones has m + 1 changes; a fact answered after every change gives up to m + 1 answers
//    after x, one answered at the round's end or at the close gives 1. All of them can still be turned by x when the goal
//    and the cap are less than amounts.max apart, as here.
// =====================================================================================================
{
  // [known, goal when, cap when, goal, cap, answers]: said while answers / (max + 1) >= 1 / 100, so up to max = 100 x answers - 1.
  for (const [m, gw, kw, G, K, n] of [
    [3, E, E, 600, 199, 8], // rules.md's own case: "8 answers, so up to amounts.max 799"
    [3, E, O, 300, 100, 5], [3, O, E, 300, 100, 5], [3, R, E, 300, 100, 5],
    [3, O, O, 150, 50, 2], [3, R, R, 150, 50, 2],
    [2, E, E, 400, 100, 6], [1, E, E, 300, 100, 4],
  ]) for (const max of [100 * n - 1, 100 * n]) {
    // Fewer than n values can really be alone here: that takes every cut within n of 0 or of max, each 1 from the next,
    // and with x first (the only place with n answers after it) the first cuts are the goal and the cap + 1 themselves.
    // So no order is a LEAK, and what is said is about what was not tried.
    const o = { max, goal: G, goalWhen: gw, cap: K, capWhen: kw };
    if (gw === E && kw === E) sure([G, K + 1].every(t => t > n && t < max + 1 - n) && cutsOf(o, ['h', ...new Array(m).fill(1)]).length === n, `${n} cuts, none of the first near an end`);
    if (m === 1) sure(most(o, 1).pct < 1 && most(o, 1).cuts === n, `one known amount, max ${max}: under 1 in 100 by count`);
    const r = C(D(m + 1, m + 1, max, [goal(G, gw), cap(K, kw), shown(m)], OWN)), yes = max < 100 * n, t = two(r);
    ok(leaks(r).length === 0 && t.length === (yes ? 1 : 0) && r.find('GF-L18').length === t.length && r.json.not_counted === yes && (!yes || t[0].severity === 'limit'),
      `GF-64 ${m} known beside one hidden, goal ${gw}, cap ${kw}: ${n} answers in ${max + 1} -> ${yes ? 'two_answers, a LIMIT, not_counted' : 'nothing said'}`, said(r));
  }
}
const example = D(4, 4, 799, [goal(600, E), cap(199, E), shown(3)], OWN); // 8 in 800
{
  // What it says, and that it fails the run until accepted by its own kind.
  const r = C(example), f = two(r)[0], t = report(example);
  ok(/goal/.test(f?.what ?? '') && /cap/.test(f?.what ?? '') && /anyone/.test(f?.what ?? '') && /LEAK/.test(f?.what ?? '') && /known/i.test(`${f?.what} ${f?.why}`), 'GF-64 two_answers names the goal, the cap, who sees it, known amounts, and that a LEAK can be missing', f);
  ok(r.code === 1 && t.code === 1 && FULL.test(t.line) && /GF-L18/.test(t.line) && /two_answers/.test(t.stdout), 'GF-64 two_answers -> exit 1, last line NOT A FULL CHECK (GF-L18), the kind printed next to the code', t.line);
  const only = f => f.code === 'GF-L18', rest = f => f.code !== 'GF-L18';
  const w = C({ ...example, accept: acceptAll(r, rest) });
  ok(w.code === 1 && said(w).open.length === 1 && two(w).length === 1, 'GF-64 everything accepted but two_answers -> it alone fails the run', said(w));
  const all = { ...example, accept: acceptAll(r) }, a = C(all), ta = report(all);
  ok(a.code === 0 && !!two(a)[0]?.accepted && a.json.not_counted === true && ta.code === 0 && FULL.test(ta.line), 'README "An accepted GF-L18 gives exit 0 with not_counted still true", and the last line still says NOT A FULL CHECK', { ...said(a), line: ta.line });
  ok(C({ ...example, accept: acceptAll(r, only) }).code === 1, 'GF-64 only two_answers accepted -> the other findings still fail the run');
  for (const variant of ['run', 'after_total', 'known_rounds']) {
    const x = C({ ...example, accept: [...acceptAll(r, rest), { rule: 'GF-L18', variant, severity: 'limit', why: 'Our reviewer counted this one by hand.' }] });
    ok(x.code === 1 && two(x).length === 1 && !two(x)[0].accepted, `GF-64/GF-16 GF-L18 accepted as ${variant} -> two_answers stays open, exit 1`, said(x));
  }
  const spec = run(file(all), ['--format', 'spec']), open = run(file({ ...example, accept: acceptAll(r, rest) }), ['--format', 'spec']);
  ok(spec.code === 0 && /GF-L18/.test(spec.stdout) && open.code === 1 && !/GF-L18/.test(open.stdout), 'GF-64/GF-11 --format spec lists two_answers when accepted and leaves it out when open', { spec: spec.stdout.slice(0, 400), open: open.stdout.slice(0, 400) });
}
{
  // Not said: one of the facts alone; no known amount; a second hidden amount always in the round; a LEAK found.
  const G = goal(600, E), K = cap(199, E);
  for (const [label, d] of [
    ['the goal alone', D(4, 4, 799, [G, shown(3)], OWN)],
    ['the cap alone', D(4, 4, 799, [K, shown(3)], OWN)],
    ['every amount revealed', D(4, 4, 799, [G, K, shown('all')], OWN)],
    ['1 revealed, rounds of 4 of 4 (three hidden from anyone, two from a member)', D(4, 4, 799, [G, K, shown(1)], OWN)],
    // the goal and the cap more than amounts.max apart: x can turn one of the two at each moment, never both, so 4 of the 8
    // answers at most: 4 in 800 = 0.5%. "Where the bound does rule a LEAK out, nothing is said."
    ['goal 400 and cap 1600, further apart than one amount reaches', D(4, 4, 799, [goal(400, E), cap(1600, E), shown(3)], OWN)],
  ]) { const r = C(d); ok(two(r).length === 0, `GF-64 max 799, ${label} -> no two_answers`, said(r)); }
  // the same pair at amounts to 399: 4 in 400 = 1%: said, or found.
  const near = C(D(4, 4, 399, [goal(200, E), cap(900, E), shown(3)], OWN));
  ok(leaks(near).length > 0 || two(near).length === 1, 'GF-64 goal 200 and cap 900, max 399: 4 of the answers can be turned, 4 in 400 -> two_answers (or a LEAK found)', said(near));
  // a member: 2 revealed of 4 in rounds of 4, so their own amount and 2 known ones stand beside one hidden: 8 answers again.
  for (const max of [799, 800]) {
    const r = C(D(4, 4, max, [G, K, shown(2)], OWN)), t = two(r);
    ok(max === 799 ? t.length === 1 && /member/.test(t[0].what) && !/anyone/.test(t[0].what) && r.json.not_counted === true : t.length === 0 && r.json.not_counted === false, `GF-64 2 revealed of 4, rounds of 4, max ${max}: a member has 3 known amounts beside one hidden -> ${max === 799 ? 'two_answers, for a member' : 'nothing said'}`, said(r));
  }
  // a LEAK found: 7 known amounts of 1 after x leave 7 values at the goal's cuts and 7 at the cap's: 14 in 800. "Said when
  // ... none was found".
  sure(alone({ max: 799, goal: 600, goalWhen: E, cap: 199, capWhen: E }, ['h', 1, 1, 1, 1, 1, 1, 1]) === 14, '7 known amounts: 14 values');
  const many = C(D(8, 8, 799, [G, K, shown(7)], OWN));
  ok(leaks(many).length > 0 && two(many).length === 0 && many.json.not_counted === false, 'GF-64 7 known beside one hidden, max 799: 14 in 800 = 1.75% is found -> a LEAK and no two_answers', said(many));
  // Adds only: the run of rounds is a kind of its own, and each is said by itself.
  const adds = d => C(D(4, 4, d, [G, K, shown(3)]));
  const a1 = adds(799), a2 = adds(800);
  ok(two(a1).length === 1 && two(a2).length === 0, 'GF-64 adds only, 3 known beside one hidden: two_answers at max 799, not at 800', { a1: said(a1), a2: said(a2) });
  // Removes by the organiser: a net change is -max..max, 2 x max + 1 values (GF-49). 8 in 799 at max 399 = 1.001%.
  const org = C(D(4, 4, 399, [goal(300, E), cap(100, E), shown(3)], ORG));
  ok(two(org).length === 1 && leaks(org).length === 0, 'GF-64/GF-49 the organiser removes, max 399: 8 answers in 799 values -> two_answers', said(org));
}

// =====================================================================================================
// 3. One hidden amount beside several known ones, a goal and a cap, with removes: the README's row "(amounts to 300, a goal
//    of 299, a cap of 800 at the close: 0.9966% for 1.33%, a missed LEAK) | Both are tried".
// =====================================================================================================
{
  // x, then 1, 297, 203. After x "met" from 299, after the 1 from 298, after the 297 from 1; at the close the known ones
  // are 501 and "over the cap" is from 300. Alone: 0, 298, 299 and 300: 4 in 301 = 1.33%.
  const o = { max: 300, goal: 299, goalWhen: E, cap: 800, capWhen: O };
  sure(alone(o, ['h', 1, 297, 203]) === 4 && (400 / 301).toFixed(2) === '1.33' && (300 / 301).toFixed(4) === '0.9967', 'the README row: 4 in 301');
  const r = C(D(4, 4, 300, [goal(299, E), cap(800, O), shown(3)], OWN));
  ok(says(r, 4, 301), 'GF-59 README row: 3 known beside one hidden, removes, max 300, goal 299 after every change, cap 800 at the close -> LEAK for anyone, 4 in 301', brief(anyone13(r)));
  ok(r.json.not_counted === false, 'GF-64 the same: the LEAK was found, so nothing is said about what was not', said(r));
  // with 2 known amounts every order can be counted here: 3 in 301 = 0.997%, no LEAK. Three answers and the close: 4 in 301.
  const m2 = most(o, 2), r2 = C(D(3, 3, 300, [goal(299, E), cap(800, O), shown(2)], OWN));
  sure(m2.hit === 3, `2 known: ${m2.hit} in 301`);
  ok(leaks(r2).length === 0, 'GF-59 the same with 2 known amounts: 3 in 301 by every order and size -> no LEAK', brief(leaks(r2)));
}
{
  // Small designs, every order and every size of the known amounts counted. README, "What it can't do": "One hidden amount
  // beside several known ones, with a goal and a cap, is searched, not counted: the figure can be low, and the report says so
  // where that could hide a LEAK (GF-L18, kind two_answers) ... Against exact counts at amounts up to 12, the figure was low
  // in up to about 1 in 90 of the drawn designs where someone other than the holder can remove, and in up to about 1 in 900 of
  // the others, depending on which designs were drawn; the most we saw was 3 values low (10 of 13 for 13 of 13). At those
  // amounts it was a LEAK either way." Never high: with removes one round is all that is checked. (Adds only, a run of rounds
  // can show more than the one round counted here.) mostLow: how many values low a check lets the figure be.
  const judge = (max, G, gw, K, kw, m, over, mostLow) => {
    const o = { max, lo: over === ORG ? -max : 0, goal: G, goalWhen: gw, cap: K, capWhen: kw }, c = most(o, m), V = max - o.lo + 1;
    const r = C(D(m + 1, m + 1, max, [goal(G, gw), cap(K, kw), shown(m)], over)), fig = topPct(r);
    const by = fig.pct < c.pct - fig.half ? Math.round((c.pct - fig.pct) * V / 100) : 0, leak = leaks(r).length > 0;
    const it = { m, max, G, gw, K, kw, count: `${c.hit} in ${V}`, row: c.row, tool: fig.pct, by, ...said(r) };
    return { it, low: by > 0, bad: (c.hit > 0 && !leak) || two(r).length > 0 || by > mostLow || (!!over.operations && fig.pct > c.pct + fig.half) };
  };
  const rules = [['no removes', {}], ["the holders' own removes", OWN], ['the organiser removes', ORG]];
  // These designs are fixed, and 2 is this file's own limit for them, tighter than the 3 the README has seen elsewhere.
  for (const [label, over] of rules) {
    const bad = [];
    let n = 0;
    for (const max of [3, 4, 6]) for (const [G, K] of [[1, 2 * max], [max, 2 * max], [max + 1, 3 * max], [2 * max, 0], [3 * max, 1], [2, 2 * max + 1], [max, max]])
      for (const [gw, kw] of [[E, E], [E, O], [O, E]]) { const j = judge(max, G, gw, K, kw, 3, over, 2); n++; if (j.bad) bad.push(j.it); }
    ok(bad.length === 0, `GF-59/GF-63 ${n} small designs, 3 known beside one hidden, a goal and a cap, ${label}: every one a LEAK, low by 2 values at most (this file's limit), ${over.operations ? 'never high, ' : ''}no two_answers`, bad);
  }
  // Drawn at amounts up to 12, low by 3 at most. The room is the smallest that a draw at the README's highest rates goes over
  // less than 1 time in 1,000: 150 at 1 in 90 are 1.67 low ones (more than 7: 3 in 10,000; more than 6: 17 in 10,000), 200 at
  // 1 in 900 are 0.22 (more than 3: 1 in 10,000; more than 2: 15 in 10,000).
  let s = 13;
  const rnd = n => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };
  const draw = over => { const m = 2 + rnd(2), max = 1 + rnd(12), w = () => [E, R, O][rnd(3)]; return judge(max, 1 + rnd((m + 1) * max), w(), rnd((m + 1) * max), w(), m, over, 3); };
  const others = [...Array.from({ length: 100 }, () => draw({})), ...Array.from({ length: 100 }, () => draw(OWN))], org = Array.from({ length: 150 }, () => draw(ORG));
  for (const [label, list, room] of [["no removes or the holders' own", others, 3], ['the organiser removes', org, 7]]) {
    const bad = list.filter(j => j.bad).map(j => j.it), low = list.filter(j => j.low).map(j => j.it);
    ok(bad.length === 0, `README ${list.length} designs drawn at amounts up to 12, ${label}: a LEAK wherever a value can be alone, low by 3 values at most`, bad);
    ok(low.length <= room, `README the same: seldom low (${low.length}, room for ${room})`, low);
  }
  // Three where the search has been low, counted by hand; "the figure can be low", and it is a LEAK either way. The
  // limit of 2 is this file's own here too.
  // Max 7, goal 7 at the close, cap 1 after every change; x, then 1, then 3: "over" from 2, then from 1, and at the close 4
  // known, "met" from 3: 0, 1 and 2 are alone, 3 in 8. Max 20, goal 14 at the round's end, cap 1; x, 1, 10: the same cuts, 3 in
  // 21. Max 12, goal and cap 12 after every change; x, 2, 2, 2: "met" from 12, 10, 8, 6 and "over" from 11, 9, 7: 7 in 13.
  for (const [max, G, gw, K, row, hit] of [[7, 7, O, 1, ['h', 1, 3], 3], [20, 14, R, 1, ['h', 1, 10], 3], [12, 12, E, 12, ['h', 2, 2, 2], 7]]) {
    const o = { max, goal: G, goalWhen: gw, cap: K, capWhen: E }, m = row.length - 1;
    sure(alone(o, row) === hit && most(o, m).hit === hit, `max ${max}, goal ${G}, cap ${K}: ${hit} values`);
    for (const [label, over] of rules.slice(0, 2)) { const j = judge(max, G, gw, K, E, m, over, 2); ok(!j.bad, `GF-59 max ${max}, goal ${G} ${gw}, cap ${K} after every change, ${m} known, ${label}: ${hit} in ${max + 1} -> a LEAK, low by 2 values at most (this file's limit)`, j.it); }
  }
  // The README's "10 of 13 for 13 of 13": 6 holders, 5 revealed, rounds of 3, amounts to 6, anyone removes, goal 4 and cap 2
  // after every change. By hand, a round of all six: x, then -2, 4, 2, 2, 2. The known ones come to 0, -2, 2, 4, 6, 8, so "met"
  // is from 4, 6, 2, 0, -2, -4 and "over" from 3, 5, 1, -1, -3, -5: a cut at every step from -5 to 6, and each of the 13
  // values of x (-6 to 6) is alone. No order can do better, so nothing needs searching.
  const o6 = { max: 6, lo: -6, goal: 4, goalWhen: E, cap: 2, capWhen: E }, row6 = ['h', -2, 4, 2, 2, 2];
  sure(cutsOf(o6, row6).join() === '-5,-4,-3,-2,-1,0,1,2,3,4,5,6' && alone(o6, row6) === 13, 'goal 4, cap 2, 5 known: 13 of 13');
  const r6 = C(D(6, 3, 6, [goal(4, E), cap(2, E), shown(5)], { ...ORG, remove_rule: { who: 'anyone' } })), f6 = topPct(r6);
  ok(leaks(r6).length > 0 && f6.pct >= 1000 / 13 - f6.half && f6.pct <= 100, 'README 6 holders, 5 revealed, rounds of 3, max 6, anyone removes, goal 4 and cap 2 after every change: 13 in 13 -> a LEAK, low by 3 values at most', brief(leaks(r6)));
}

// =====================================================================================================
// 4. Drawn designs of the same shape, 1 to 3 known amounts, amounts to 400, removes by the holders (0..max) or the
//    organiser (-max..max), every order and size counted by most(). What GF-49, GF-63 and GF-64 say together:
//    under 1 in 100 no LEAK; from 1 in 100 a LEAK or two_answers; no figure above the count; two_answers where the answers
//    that x can turn leave room and no LEAK was found, and never where all the answers there are leave none.
// =====================================================================================================
{
  let s = 20261223;
  const rnd = n => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };
  const pick = a => a[rnd(a.length)];
  const out = { falseLeak: [], silent: [], high: [], unsaid: [], needless: [], keys: [] };
  let drawn = 0, leak = 0, limit = 0;
  for (let i = 0; i < 260; i++) {
    const m = 1 + rnd(3), org = rnd(3) === 0;
    const max = m === 1 ? pick([99, 100, 149, 150, 199, 200, 299, 300, 399, 400]) : m === 2 ? pick([20, 99, 100, 149, 150, 199, 200]) : pick([5, 9, 14, 20]);
    const val = () => pick([1, max - 1, max, max + 1, 2 * max, 1 + rnd((m + 1) * max), 1 + rnd((m + 1) * max), 1 + rnd(2 * max)]);
    const G = val(), K = rnd(6) ? val() : 0, gw = pick([E, E, R, O]), kw = pick([E, E, R, O]);
    const o = { max, lo: org ? -max : 0, goal: G, goalWhen: gw, cap: K, capWhen: kw }, c = most(o, m);
    const r = C(D(m + 1, m + 1, max, [goal(G, gw), cap(K, kw), shown(m)], org ? ORG : OWN));
    const V = max - o.lo + 1, answers = (gw === E ? m + 1 : 1) + (kw === E ? m + 1 : 1), l = leaks(r).length > 0, t = two(r).length > 0;
    const fig = Math.max(0, ...anyone13(r).flatMap(f => inN(f).filter(([, b]) => b === V).map(([a]) => a)));
    const it = { m, org, max, G, gw, K, kw, count: `${c.hit} in ${V}`, row: c.row, cuts: c.cuts, fig, l, t };
    drawn++; leak += l; limit += t;
    if (l && 100 * c.hit < V) out.falseLeak.push(it);
    if (!l && !t && 100 * c.hit >= V) out.silent.push(it);
    if (fig > c.hit) out.high.push(it);
    if (!l && !t && 100 * c.cuts >= V) out.unsaid.push(it);
    if (t && (l || 100 * answers < V)) out.needless.push(it);
    if (r.json?.not_counted !== t || (t && r.code !== 1)) out.keys.push(it);
  }
  ok(leak > 40 && limit > 15 && drawn - leak - limit > 15, `(setup) the draw has all three outcomes: ${leak} LEAK, ${limit} two_answers, ${drawn - leak - limit} neither`);
  ok(out.falseLeak.length === 0, `GF-49/GF-63 ${drawn} drawn designs: no LEAK where the count is under 1 in 100`, out.falseLeak);
  ok(out.silent.length === 0, 'GF-63/GF-64 the same: from 1 in 100 by count there is a LEAK, or two_answers says one can be missing', out.silent);
  ok(out.high.length === 0, 'GF-59/GF-63 the same: no figure above the count', out.high);
  ok(out.unsaid.length === 0, 'GF-64 the same: where the answers that can be turned leave room for 1 in 100 and no LEAK was found, two_answers is said', out.unsaid);
  ok(out.needless.length === 0, 'GF-64 the same: never said beside a found LEAK, nor where all the answers together are under 1 in 100', out.needless);
  ok(out.keys.length === 0, 'GF-64 the same: not_counted goes with the finding, and exit 1', out.keys);
}

// =====================================================================================================
// 5. "Everyone paid" per slot beside a goal, one hidden holder. A slot's own yes/no tells x = 0 from the rest whatever the
//    known amounts are, 0 too: "per_slot beside a goal and known amounts of 0: half the figure (30 holders, 29
//    revealed, amounts to 150, a goal of 30: 0.66% for 1.32%), no LEAK on the amount | A slot's own yes/no is joined with the goal whatever the known amounts are (GF-42, GF-63)".
// =====================================================================================================
{
  // One round, a goal of amounts.max at round ends: with a known 0 "met" is x = max and "not paid" is x = 0: 2 values.
  // After every change m known amounts of 1 after x add one value each: m + 2.
  for (const [m, when, max, hit] of [[1, R, 150, 2], [1, R, 199, 2], [1, R, 200, 2], [1, E, 299, 3], [1, E, 300, 3], [2, E, 399, 4], [2, E, 400, 4], [3, E, 499, 5], [3, E, 500, 5]]) {
    const o = { max, goal: max, goalWhen: when, slot: true };
    sure(alone(o, when === R ? ['h', 0] : ['h', ...new Array(m).fill(1)]) === hit && (m > 1 || most(o, 1).hit === hit), `slot and goal ${max}, ${m} known: ${hit}`);
    const r = C(D(m + 1, m + 1, max, [goal(max, when), paid(true), shown(m)])), leak = 100 * hit >= max + 1;
    ok(leak ? says(r, hit, max + 1) : leaks(r).length === 0, `GF-42/GF-63 per_slot and goal ${max} ${when}, max ${max}, ${m} known beside one hidden: ${hit} in ${max + 1} -> ${leak ? 'LEAK for anyone with that figure' : 'no LEAK on the amount'}`, brief(anyone13(r)));
  }
  sure((200 / 151).toFixed(2) === '1.32' && (100 / 151).toFixed(2) === '0.66', "the README row's figures");
  // Known amounts that are all 0, and a goal of 2 (or a cap of 1): "not paid" is x = 0 and "not met" of a payer is x = 1. If a
  // known 0 were read as a "no" that spoils the slot's own answer, one value would be left: 0.66%, the row's old figure.
  for (const max of [150, 199, 200]) for (const m of [1, 3, 150]) for (const when of [R, O]) for (const [name, fact, o] of [['goal 2', goal(2, when), { goal: 2, goalWhen: when }], ['cap 1', cap(1, when), { cap: 1, capWhen: when }]]) {
    const q = { ...o, max, slot: true }, leak = max < 200;
    sure(alone(q, ['h', ...new Array(m).fill(0)]) === 2 && (m > 1 || most(q, 1).hit === 2), `slot and ${name}: 2 values`);
    const r = C(D(m + 1, m + 1, max, [fact, paid(true), shown(m)]));
    ok(leak ? says(r, 2, max + 1) : leaks(r).length === 0, `GF-42/GF-63 per_slot and ${name} ${when}, max ${max}, ${m} known (0 each) beside one hidden: 2 in ${max + 1} -> ${leak ? 'LEAK for anyone with that figure' : 'no LEAK on the amount'}`, brief(anyone13(r)));
  }
}
{
  // Small amounts, over rounds: one hidden and one known amount a round, no total between them, so one run from the start.
  // slots() tries every order and size of the known amounts and every way the hidden ones can fall, for each number of
  // rounds the README counts (20,000 placements, 30 million ways). What is seen: the slot's yes/no each round, and the goal.
  const slots = (rounds, max, G, when) => {
    const V = max + 1, N = V ** rounds, shapes = [], idx = new Array(rounds).fill(0);
    for (let v = 0; v <= max; v++) shapes.push([true, v], [false, v]); // hidden first?, the known amount
    const ways = Array.from({ length: N }, (_, c) => Array.from({ length: rounds }, (_, j) => Math.floor(c / V ** j) % V));
    let best = 0;
    for (;;) {
      const seen = new Map();
      for (const x of ways) {
        let sum = 0, key = 1;
        for (let j = 0; j < rounds; j++) {
          const [first, v] = shapes[idx[j]];
          key = key * 2 + (x[j] > 0 ? 1 : 0);
          if (when === E) key = key * 2 + (sum + (first ? x[j] : v) >= G ? 1 : 0);
          sum += x[j] + v;
          key = key * 2 + (sum >= G ? 1 : 0);
        }
        const c = seen.get(key);
        if (!c) seen.set(key, { n: 1, lo: x.slice(), hi: x.slice() });
        else { c.n++; for (let j = 0; j < rounds; j++) { if (x[j] < c.lo[j]) c.lo[j] = x[j]; if (x[j] > c.hi[j]) c.hi[j] = x[j]; } }
      }
      for (let j = 0; j < rounds; j++) { let n = 0; for (const c of seen.values()) if (c.lo[j] === c.hi[j]) n += c.n; best = Math.max(best, n / N); }
      let j = 0; while (j < rounds && ++idx[j] === shapes.length) idx[j++] = 0;
      if (j === rounds) return 100 * best;
    }
  };
  // one round of 0..3 with a goal of 3 at its end and a known 0: "not paid" is 0, "met" is 3: 2 in 4.
  sure(slots(1, 3, 3, R) === 50 && most({ max: 3, goal: 3, goalWhen: R, slot: true }, 1).hit === 2, 'one round, both counts');
  const figs = r => [...anyone13(r), ...r.find('GF-L09').filter(f => f.variant === 'floor')].filter(f => f.severity === 'leak').flatMap(f => [...f.why.matchAll(/about ([0-9.]+)%/g)].map(m => m[1]));
  for (const [max, G, when] of [[3, 3, R], [3, 5, R], [3, 6, E], [4, 9, R], [4, 11, E], [5, 5, R], [5, 12, E], [7, 8, R], [9, 25, E]]) {
    // The README doesn't say how placements are told apart, so a run just past 20,000 by this count may be counted or not
    // (max 5: four rounds are 12^4 = 20,736): the figure is that of the longest run inside the limits, or of one round more.
    const fits = k => (2 * (max + 1) ** 2) ** k <= 3e7;
    let k = 1, best = 0;
    for (; (2 * (max + 1)) ** k <= 20000 && fits(k); k++) best = Math.max(best, slots(k, max, G, when));
    const more = fits(k) ? Math.max(best, slots(k, max, G, when)) : best;
    const shownFigs = figs(C(D(2, 2, max, [goal(G, when), paid(true), shown(1)]))), top = Math.max(...shownFigs.map(Number));
    const digits = (shownFigs.find(x => Number(x) === top)?.split('.')[1] ?? '').length;
    ok([best, more].some(x => Math.abs(top - x) <= 0.5 * 10 ** -digits + 1e-9), `GF-42/GF-63 per_slot and goal ${G} ${when}, max ${max}, one known and one hidden a round -> the largest figure is the count's, ${best.toFixed(2)}%${more > best ? ` (or ${more.toFixed(2)}% with one round more)` : ''}`, shownFigs);
  }
}

// =====================================================================================================
// 6. The README's rows about many revealed holders: "Every number of known amounts before the hidden one is in reach",
//    "All of them are in reach", "Each of them is there, at 1 or more" (GF-59).
// =====================================================================================================
{
  // 600 revealed beside one hidden, amounts to 150, a goal of 50,000 and removes: 333 known amounts bring the total to 49,850,
  // then x, then 150 known amounts of 1: the answer turns at a step of its own for every x. 484 actors of 601.
  const row = [...new Array(332).fill(150), 50, 'h', ...new Array(150).fill(1), ...new Array(117).fill(0)];
  sure(row.length === 601 && alone({ max: 150, goal: 50000, goalWhen: E }, row) === 151, '600 known amounts tell all 151 values apart');
  const r = C(D(601, 601, 150, [goal(50000, E), shown(600)], OWN));
  ok(says(r, 151, 151), 'GF-59 README row: 600 revealed beside one hidden, max 150, goal 50,000 after every change, removes -> LEAK, 151 in 151', brief(anyone13(r)));
}
{
  // 300 revealed, a cap of 0 after every change and a goal of 30,000 at the round's end: x first, "under" is x = 0; at the
  // end 29,850 known, "met" is x = 150. Two cuts at most (the cap's only counts while everything known is 0): 2 in 151.
  const row = ['h', ...new Array(199).fill(150), ...new Array(101).fill(0)];
  sure(row.length === 301 && alone({ max: 150, goal: 30000, goalWhen: R, cap: 0, capWhen: E }, row) === 2, 'cap 0 and goal 30,000: 2 values');
  const r = C(D(301, 301, 150, [cap(0, E), goal(30000, R), shown(300)]));
  ok(says(r, 2, 151), 'GF-59 README row: 300 revealed beside one hidden, max 150, cap 0, goal 30,000 at the round\'s end -> LEAK, 2 in 151 = 1.32%', brief(anyone13(r)));
}
{
  // "Everyone paid" and a goal of 299 at the round's end, amounts to 150. The no is about x only when every known amount is 1
  // or more, and then k known ones are at least k together. One value from the no (x = 0); a second one from the goal takes
  // "met" from 2 (x = 1 alone) or from 150: known amounts of 297 or 149. 297 known holders can be 297; 298 can't.
  const P = { max: 150, goal: 299, goalWhen: R, paid: true }, ones = k => ['h', ...new Array(k).fill(1)];
  const best = k => { let b = 0; for (let extra = 0; extra <= 149; extra++) { const a = ones(k); a[1] += extra; b = Math.max(b, alone(P, a)); const z = [...ones(k)]; z[1] = 0; z[2] += extra; b = Math.max(b, alone(P, z)); } return b; };
  sure(best(300) === 1 && best(298) === 1 && best(297) === 2 && best(149) === 2, 'the no and the goal: 1 value with 298 or 300 known, 2 with 149 or 297');
  for (const [k, leak] of [[300, false], [298, false], [297, true], [149, true]]) {
    const r = C(D(k + 1, k + 1, 150, [goal(299, R), paid(), shown(k)]));
    const l9 = r.find('GF-L09').filter(f => f.variant === 'floor' && f.severity === 'leak');
    ok(leak ? says(r, 2, 151) : leaks(r).length === 0 && l9.length === 0, `GF-59 ${k === 300 ? 'README row: ' : ''}everyone paid and goal 299 at the round's end, max 150, ${k} revealed beside one hidden -> ${leak ? 'LEAK, 2 in 151' : 'no LEAK (1 in 151 = 0.66%)'}`, said(r));
  }
}

// =====================================================================================================
// 7. "Reading the result".
// =====================================================================================================
{
  // Exit 2: "the file could not be read; the reason is on stderr, with --format json too".
  const missing = join(tmp(), 'nothing-here.json');
  for (const [label, path, word] of [['an unknown key', file({ ...base(), holderz: { max: 3 } }), /holderz/], ['text that is not JSON', file('{ "settings": '), /JSON/], ['a file that is not there', missing, /nothing-here/], ['a value out of range', file({ ...base(), holders: { max: 0 } }), /holders/]]) {
    for (const args of [[], ['--format', 'json'], ['--format', 'spec']]) {
      const r = run(path, args);
      ok(r.code === 2 && word.test(r.stderr) && !/^\s+at /m.test(r.stderr), `README exit 2: ${label}${args.length ? `, ${args.join(' ')}` : ''} -> exit 2, the reason on stderr`, { code: r.code, stderr: r.stderr.slice(0, 300) });
      ok(!/"exit":\s*[01]|Result:/.test(r.stdout), `README exit 2: ${label}${args.length ? `, ${args.join(' ')}` : ''} -> stdout holds no result that could be read as a pass`, r.stdout.slice(0, 200));
    }
  }
  // Exit 0 and 1, the quick start's own lines, and the line that starts with "Result:".
  for (const [name, code] of [['warehouse-counts', 1], ['warehouse-counts-fixed', 0]]) {
    const p = join(SKILL, 'examples', `${name}.json`), t = report(p), j = run(p, ['--format', 'json']);
    const open = j.json.findings.filter(f => f.severity !== 'note' && !f.accepted).length;
    ok(t.code === code && j.code === code && open === (code ? 5 : 0), `README quick start: ${name} -> exit ${code}, ${code ? '5 findings' : 'nothing open'}, in JSON too`, { exit: t.code, json: j.code, open });
    ok(/^Result:/.test(t.line) && t.stdout.split('\n').filter(l => l.startsWith('Result:')).length === 1, `README ${name}: one line starts with "Result:", the last`, t.line);
    ok(j.json.not_counted === false && !FULL.test(t.stdout), `README ${name}: "not_counted": false and no NOT A FULL CHECK`, t.line);
  }
  // "An accepted LEAK is still a leak": accepted, it stays in the report and in the JSON as a LEAK, with its reason.
  const d = D(6, 3, 100, [total(E)]), r = C(d), all = { ...d, accept: acceptAll(r) }, a = C(all), t = report(all), l1 = a.find('GF-L01')[0];
  ok(r.find('GF-L01')[0]?.severity === 'leak' && a.code === 0 && l1?.severity === 'leak' && !!l1.accepted && /GF-L01/.test(t.stdout) && /worked this out by hand/.test(t.stdout), 'README an accepted LEAK: exit 0, and the report still names it, as a LEAK with the reason', { l1, line: t.line });
}
{
  // "about": "--format json prints it with each finding, the text report doesn't".
  const d = D(6, 3, 100, [goal(150, E), cap(400, R)]), r = C(d), t = report(d);
  const with4 = r.findings.filter(f => ['GF-L04', 'GF-L13'].includes(f.code));
  ok(with4.length >= 4 && with4.every(f => ['at_least_goal', 'at_most_cap'].includes(f.about)) && new Set(with4.map(f => f.about)).size === 2, 'README --format json prints the about of every GF-L04 and GF-L13 finding', with4.map(f => `${f.code} ${f.variant}: ${f.about}`));
  const heads = t.stdout.split('\n').filter(l => /GF-L(04|13)/.test(l));
  ok(heads.length >= with4.length && with4.every(f => heads.some(l => l.includes(f.code) && l.includes(`(${f.variant})`))), 'README the text report prints the kind next to the code', heads);
  ok(!/at_least_goal|at_most_cap|\babout:/.test(t.stdout), 'README the text report does not print the about', t.stdout.split('\n').filter(l => /at_least_goal|at_most_cap|\babout:/.test(l)));
  const missing = C(D(6, 3, 100, [{ fact: 'at_least_goal', when: O, goal_set: 'before', asks: 1 }]));
  ok(missing.find('GF-D03')[0]?.about === 'at_least_goal', 'README GF-D03 has its about in the JSON too', missing.find('GF-D03'));
}

// =====================================================================================================
// 8. Other changed sentences.
// =====================================================================================================
{
  // "In cents the same design looks safer than it is" / settings.md "with a finer one ... a LEAK can look rare". Two holders,
  // one revealed, a goal of the largest amount once at the close: "met" with a known 0 is the most: 1 in 51 in dollars
  // (max 50), 1 in 5001 in cents (max 5000).
  sure([50, 5000].every(max => alone({ max, goal: max, goalWhen: O }, ['h', 0]) === 1), 'a goal of the largest amount leaves it alone');
  const dollars = C(D(2, 2, 50, [goal(50, O), shown(1)])), cents = C(D(2, 2, 5000, [goal(5000, O), shown(1)]));
  ok(leaks(dollars).length > 0 && leaks(cents).length === 0 && one(cents, 'GF-L13', 'floor')?.severity === 'narrows', 'README/settings.md the same design in dollars (max 50) is a LEAK, in cents (max 5000) NARROWS', { dollars: said(dollars), cents: said(cents) });
}
{
  // "If your contract has exactly one round, the findings that start with "Over many rounds" and GF-L18 run,
  // after_total and known_rounds don't apply to it: accept them with that reason." Those are GF-60's (kinds sum and member_sum), and no others start that way.
  const d = D(3, 3, 15, [goal(44, E), total(O)]), r = C(d), many = r.findings.filter(f => /^Over many rounds/.test(f.what));
  ok(many.length > 0 && many.every(isSum) && r.findings.filter(isSum).length === many.length, 'README the findings that start with "Over many rounds" are the sum kinds, all of them', r.findings.map(f => `${f.code} ${f.variant ?? ''}: ${f.what.slice(0, 40)}`));
  const reason = 'This contract has exactly one round.', skip = f => /^Over many rounds/.test(f.what) || (f.code === 'GF-L18' && ['run', 'after_total', 'known_rounds'].includes(f.variant));
  const a = C({ ...d, accept: acceptAll(r, skip).map(x => ({ ...x, why: reason })) });
  ok(a.findings.filter(skip).length === r.findings.filter(skip).length && a.findings.every(f => f.severity === 'note' || !!f.accepted === skip(f)) && r.findings.some(f => f.variant === 'run'), 'README both can be accepted with that reason, and nothing else goes with them', said(a));
}
{
  // GF-N03 (rules.md): "Count and total public at the same moments (the same when) give the average".
  for (const a of [E, R, O]) for (const b of [E, R, O]) {
    const r = C(D(6, 3, 500, [{ fact: 'count', when: a }, total(b)]));
    ok(r.has('GF-N03') === (a === b), `rules.md GF-N03: count ${a}, total ${b} -> ${a === b ? 'the note about the average' : 'no such note'}`, r.codes);
  }
}

finish('thirteenth-review');
