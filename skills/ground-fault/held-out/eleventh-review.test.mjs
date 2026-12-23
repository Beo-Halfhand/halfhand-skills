// Held-out tests, eleventh review: what GF-63 (3e34e4) and GF-44 (058032) newly promise.
//  - a goal or cap answered at round ends, or once at the close, no longer ends a run of rounds: it is one more
//    answer at the end of each round of the run;
//  - with removes, the hidden net changes of the one round are counted together;
//  - a round after a round-end total is counted over every total that any number of earlier rounds can leave
//    (GF-44: "over every number of rounds before it: a LEAK when that is still likely, else NARROWS");
//  - the size limits: a round from the start past 30 million ways is judged by a bound that says so; a run past it
//    is not counted and no bound stands in; a round after a round-end total gets no bound either.
// Twelfth review: GF-63 (63ba04) re-read: it now points to GF-64 for what is not counted; every
// check stands. That an uncounted run is said (GF-L18) is tested in twelfth-review.test.mjs.
// Thirteenth review: GF-60 (55ba43) re-read: the one design here has three holders hidden, so its sum is NARROWS under the
// new words too, however low the goal; the check stands.
// Written from README.md and references/ alone; the checker is run as a black box. Every expected figure comes from
// count() below, a loop over every way the hidden amounts can fall written from the README's words ("for each hidden
// amount the share of ways that leave that one at one value is counted; the largest is the figure"), or from the
// arithmetic in the comment; sure() stops the file when the two disagree. Nothing here is the checker's own output.
// covers: GF-44@058032
// covers: GF-49@ca0885
// covers: GF-56@81b9b7
// covers: GF-60@55ba43
// covers: GF-63@63ba04
import { check, base, ok, finish } from './_lib.mjs';

// ---- helpers (as in the eighth to tenth reviews)
const D = (h, min, max, pub, over = {}) => {
  const d = base({ holders: { max: h }, amounts: { max, stored_as: 'commitment' }, public: pub, ...over });
  delete d.accept;
  d.rounds = { min_per_round: min };
  return d;
};
const g = (fact, value, when, extra = {}) => ({ fact, when, goal_set: 'before', asks: 1, value, ...extra });
const goal = (value, when) => g('at_least_goal', value, when);
const cap = (value, when) => g('at_most_cap', value, when);
const total = when => ({ fact: 'total', when });
const shown = n => ({ fact: 'amount', holders: n });
const paid = () => ({ fact: 'everyone_paid', when: 'round_end', per_slot: false });
const OWN = { operations: ['add', 'remove'], circuits: 'one', remove_rule: { who: 'holder_own', whole: false } };
const ORG = { operations: ['add', 'remove'], circuits: 'one', remove_rule: { who: 'organiser' } };
const text = f => `${f?.what ?? ''} ${f?.why ?? ''}`;
const one = (r, code, variant) => r.find(code).find(f => f.variant === variant);
const isMember = f => /^member/.test(f.variant ?? '');
const isSum = f => f.variant === 'sum' || f.variant === 'member_sum'; // GF-60: a rule of its own, not a count
const l13 = r => r.find('GF-L13').filter(f => !isSum(f));
const anyoneLeaks = r => l13(r).filter(f => !isMember(f) && f.severity === 'leak');
const memberLeaks = r => l13(r).filter(f => isMember(f) && f.severity === 'leak');
const bound = f => /bound that can only be high/.test(text(f)) && /at most about/.test(text(f)) && /can be lower/.test(text(f));
const boundPct = f => Number((text(f).match(/at most about ([0-9.]+)%/) ?? [])[1]);
const isRun = f => /one run from the start/.test(text(f));
// the figures a finding prints ("about 1.2%"), and whether one of them is pct to the digits shown
const figures = f => [...text(f).matchAll(/about ([0-9.]+)%/g)].map(m => m[1]);
const shows = (f, pct) => figures(f).some(s => Math.abs(Number(s) - pct) <= 0.5 * 10 ** -((s.split('.')[1] ?? '').length) + 1e-9);
const brief = fs => fs.map(f => `${f.variant}:${f.severity}: ${f.why.slice(-260)}`);
const C = d => {
  const r = check(d);
  if (r.code !== 0 && r.code !== 1) ok(false, `the design was not judged (exit ${r.code}): ${JSON.stringify(d.public)}`, r.stderr.slice(0, 300));
  return r;
};
const sure = (cond, what) => { if (!cond) throw new Error(`hand count: ${what}`); };
const near = (a, b) => Math.abs(a - b) < 0.0006;

// ---- the count. rounds: a list of rounds, each a list of 'h' (a hidden amount, lo..max) or a number (a known one).
// The running total begins at `start`. What is published: the goal's and the cap's answer after every change, at each
// round's end or once at the close (the end of the last round); "everyone paid" at each round's end; the total at the
// close (total: true). Ways with the same answers and total look the same; a hidden amount is left at one value when
// all of them have it there. per[j]: how many ways leave amount j at one value; pct: the largest, in percent.
function count({ rounds, max, lo = 0, start = 0, goal: G, goalWhen, cap: K, capWhen, total: T = false, paid: P = false }) {
  const steps = rounds.flatMap((r, ri) => r.map((it, i) => {
    const end = i === r.length - 1, close = end && ri === rounds.length - 1;
    const on = w => w === 'every_change' || (w === 'round_end' && end) || (w === 'once' && close);
    return { h: it === 'h', v: it, G: G !== undefined && on(goalWhen), K: K !== undefined && on(capWhen), P: P && end, first: i === 0 };
  }));
  const n = steps.filter(s => s.h).length, last = steps.length - 1, known = steps.reduce((s, q) => s + (q.h ? 0 : q.v), start);
  const low = known + n * lo, W = T ? n * (max - lo) + 1 : 1;
  // the answers so far are a node of a tree: next[node * 8 + answers]
  let next = new Int32Array(8 * 64).fill(-1), nodes = 1, room = 64;
  let ways = new Float64Array(room * W), mn = new Int32Array(room * W * n), mx = new Int32Array(room * W * n);
  const wider = (A, a, size) => { const b = new A(size); b.set(a); return b; };
  const step = (node, e) => {
    if (next[node * 8 + e] < 0) {
      if (nodes === room) {
        room *= 2; ways = wider(Float64Array, ways, room * W); mn = wider(Int32Array, mn, room * W * n); mx = wider(Int32Array, mx, room * W * n);
        const old = next; next = new Int32Array(8 * room).fill(-1); next.set(old);
      }
      next[node * 8 + e] = nodes++;
    }
    return next[node * 8 + e];
  };
  const x = new Int32Array(n);
  const go = (p, sum, node, j, all) => {
    const q = steps[p], from = q.h ? lo : q.v, to = q.h ? max : q.v;
    if (q.first) all = true;
    for (let v = from; v <= to; v++) {
      const s = sum + v, a = all && v >= 1;
      if (q.h) x[j] = v;
      const nd = q.G || q.K || q.P ? step(node, (q.G && s >= G ? 1 : 0) + (q.K && s <= K ? 2 : 0) + (q.P && a ? 4 : 0)) : node;
      if (p < last) { go(p + 1, s, nd, q.h ? j + 1 : j, a); continue; }
      const k = nd * W + (T ? s - low : 0), b = k * n;
      if (ways[k]++ === 0) for (let i = 0; i < n; i++) mn[b + i] = mx[b + i] = x[i];
      else for (let i = 0; i < n; i++) { if (x[i] < mn[b + i]) mn[b + i] = x[i]; else if (x[i] > mx[b + i]) mx[b + i] = x[i]; }
    }
  };
  go(0, start, 0, 0, true);
  const per = new Array(n).fill(0);
  for (let k = 0; k < nodes * W; k++) if (ways[k]) for (let i = 0; i < n; i++) if (mn[k * n + i] === mx[k * n + i]) per[i] += ways[k];
  const N = (max - lo + 1) ** n, hit = Math.max(...per);
  return { hit, N, per, pct: 100 * hit / N };
}
const H = (n, R = 1) => Array.from({ length: R }, () => Array(n).fill('h'));
// every order and every value of b known amounts among a hidden ones
const placed = (a, b, max, lo = 0) => a + b === 0 ? [[]] : [
  ...(a ? placed(a - 1, b, max, lo).map(r => ['h', ...r]) : []),
  ...(b ? placed(a, b - 1, max, lo).flatMap(r => Array.from({ length: max - lo + 1 }, (_, i) => [lo + i, ...r])) : [])];
// R rounds of a hidden and b known amounts each, the known ones at their worst
const worst = (R, a, b, o) => {
  const sh = placed(a, b, o.max, o.lo ?? 0);
  let best = { pct: -1 };
  const go = rounds => { if (rounds.length === R) { const c = count({ ...o, rounds }); if (c.pct > best.pct) best = { ...c, rounds }; } else for (const r of sh) go([...rounds, r]); };
  go([]);
  return best;
};
// how k amounts 0..max add up
const spread = (k, max) => { let d = [1]; for (let i = 0; i < k; i++) { const e = new Array(d.length + max).fill(0); d.forEach((p, s) => { for (let v = 0; v <= max; v++) e[s + v] += p / (max + 1); }); d = e; } return d; };
// A round that starts from a round-end total: one amount, one placement (`round`), averaged over the totals that
// 1, 2, ... J earlier rounds of a hidden amounts (and b known ones, at their likeliest sum) can leave. byJ[j - 1] is
// the figure for exactly j earlier rounds; best the largest.
const later = (J, a, b, o, rounds = placed(a, b, o.max)) => {
  const top = Math.max(o.goal ?? 0, (o.cap ?? -1) + 1), byJ = new Array(J).fill(0);
  for (const round of rounds) {
    const f = []; for (let s = 0; s <= top; s++) f.push(count({ ...o, start: s, rounds: [round], total: true }).per.map(x => 100 * x / (o.max + 1) ** a));
    for (let j = 1; j <= J; j++) {
      const d = spread(a * j, o.max);
      for (let k = 0; k <= b * j * o.max && k <= top; k++) for (let i = 0; i < a; i++) {
        let p = 0; for (let s = 0; s < d.length; s++) p += d[s] * f[Math.min(s + k, top)][i];
        if (p > byJ[j - 1]) byJ[j - 1] = p;
      }
    }
  }
  return { byJ, best: Math.max(...byJ) };
};
sure(count({ rounds: H(4), max: 10, goal: 13, goalWhen: 'every_change', total: true }).hit === 180, 'the tenth review\'s 180 in 14641');
sure(count({ rounds: H(3, 2), max: 7, goal: 25, goalWhen: 'every_change', total: true, paid: true }).hit === 3117, 'the tenth review\'s 3117 in 262144');

// =====================================================================================================
// 1. A run goes on across answers at round ends ("one answered at round ends counts at the end of each round"; Known
//    limits: "A goal or cap answered at round ends, or once at the close, took a run's LEAK away | A run goes on
//    across them, and each answer counts"). 3 holders, rounds of 3, amounts 0..7, a goal after every change, a total
//    once at the close. One round: 2 in 512 = 0.39% (the total's extremes). Two rounds are 8^6 = 262144 ways, counted;
//    three are 8^9 = 134 million, not counted.
// =====================================================================================================
{
  const o = { max: 7, goalWhen: 'every_change', total: true };
  const cases = [
    // [goal, the other fact, its place in the count, two rounds in percent, LEAK for anyone]
    [24, cap(15, 'round_end'), { cap: 15, capWhen: 'round_end' }, 1.0559, true],
    [24, cap(33, 'round_end'), { cap: 33, capWhen: 'round_end' }, 1.0368, true],
    [24, cap(38, 'once'), { cap: 38, capWhen: 'once' }, 1.0368, true],
    [25, cap(15, 'round_end'), { cap: 15, capWhen: 'round_end' }, 0.8404, false],
    [26, cap(33, 'round_end'), { cap: 33, capWhen: 'round_end' }, 0.6248, false],
  ];
  for (const [G, fact, add, pct, leak] of cases) {
    const r1 = count({ ...o, goal: G, ...add, rounds: H(3) }), r2 = count({ ...o, goal: G, ...add, rounds: H(3, 2) });
    sure(r1.hit === 2 && near(r2.pct, pct), `run, goal ${G}, ${JSON.stringify(add)}: ${r2.hit} in ${r2.N}`);
    const r = C(D(3, 3, 7, [goal(G, 'every_change'), fact, total('once')])), k = one(r, 'GF-L13', 'round');
    const label = `GF-63 goal ${G} after every change, cap ${fact.value} ${fact.when === 'once' ? 'once' : 'at round ends'}, total once, max 7: two rounds as one run ${r2.hit} in ${r2.N} (${r2.pct.toFixed(2)}%)`;
    if (leak) {
      ok(k?.severity === 'leak' && isRun(k) && !bound(k) && k.about === 'at_least_goal', `${label} -> kind round LEAK about the goal, counted, one run`, brief(l13(r)));
      ok(shows(k, r2.pct), `${label}: the figure shown is the run's count`, k?.why);
    } else ok(anyoneLeaks(r).length === 0, `${label} -> no GF-L13 LEAK for anyone`, brief(anyoneLeaks(r)));
  }
  // The mirror: a cap of 23 after every change ("over" is 24 or more) with a goal of 16 at round ends ("not met" is 15
  // or less) publishes the same as goal 24 with cap 15: the same count, about the cap.
  const m = C(D(3, 3, 7, [cap(23, 'every_change'), goal(16, 'round_end'), total('once')])), km = one(m, 'GF-L13', 'round');
  ok(km?.severity === 'leak' && km.about === 'at_most_cap' && shows(km, 1.0559), 'GF-63 the mirror (cap 23 after every change, goal 16 at round ends) -> the same 1.06%, kind round LEAK about the cap', brief(l13(m)));
  // The member in the design that is NARROWS for anyone: 2 other hidden amounts and their own, each round. Their own
  // placed at its worst: 3.7% or more over two rounds (the tenth review's 153 in 4096 without the cap).
  const w = worst(2, 2, 1, { ...o, goal: 25, cap: 15, capWhen: 'round_end' });
  sure(w.hit >= 153 && w.N === 4096, 'member over a run with a cap at round ends');
  const rm = C(D(3, 3, 7, [goal(25, 'every_change'), cap(15, 'round_end'), total('once')])), mr = one(rm, 'GF-L13', 'member_round');
  ok(mr?.severity === 'leak' && isRun(mr) && shows(mr, w.pct), `GF-63 goal 25 with the cap at round ends -> member_round LEAK over the run, ${w.pct.toFixed(2)}%`, brief(l13(rm)));
}
{
  // Nothing after every change: a goal at round ends alone. 2 holders, 1 revealed, rounds of 2 (one hidden and one
  // known amount each), a goal of 2 x max + 1. One round can't reach it. Two rounds with the known amounts both at max:
  // "not met" leaves both hidden amounts 0: 1 in (max + 1)^2. max 9: 1 in 100: LEAK. max 10: 1 in 121: NARROWS.
  for (const [max, leak] of [[9, true], [10, false]]) {
    const o = { max, goal: 2 * max + 1, goalWhen: 'round_end' };
    const f = [1, 2, 3].map(R => worst(R, 1, 1, o).pct);
    sure(f[0] === 0 && near(f[1], 100 / (max + 1) ** 2) && (Math.max(...f) >= 1) === leak, `goal at round ends, max ${max}: ${f}`);
    const r = C(D(2, 2, max, [goal(2 * max + 1, 'round_end'), shown(1)]));
    ok((anyoneLeaks(r).length > 0) === leak && l13(r).some(x => !isMember(x)), `GF-63 a goal of ${2 * max + 1} at round ends only, max ${max}, one hidden and one revealed amount a round -> two rounds leave both hidden amounts 0, 1 in ${(max + 1) ** 2}: ${leak ? 'LEAK' : 'NARROWS'}`, brief(l13(r)));
  }
  // The answer at a round's end is not an answer after every change: with the goal of 24 moved to round ends the run
  // of two rounds leaves an amount at one value only at the total's extremes: no LEAK for anyone.
  const o = { max: 7, goal: 24, goalWhen: 'round_end', total: true };
  sure(count({ ...o, rounds: H(3) }).pct < 1 && count({ ...o, rounds: H(3, 2) }).pct < 0.01, 'goal 24 at round ends');
  const r = C(D(3, 3, 7, [goal(24, 'round_end'), total('once')]));
  ok(anyoneLeaks(r).length === 0, 'GF-63 goal 24 at round ends only, total once, max 7 -> no GF-L13 LEAK for anyone', brief(anyoneLeaks(r)));
}

// =====================================================================================================
// 2. How large a run is counted: "Two rounds are counted up to amounts.max 73 with 2 payers, 16 with 3, 7 with 4, 4
//    with 5 and 3 with 6. Known amounts among them lower that: 51 with one hidden and one revealed holder, 11 with two
//    hidden and one revealed, 5 with one hidden and two revealed ... Past that size a run is not counted at all".
//    (2 and 3 payers: at 73 and 16 no design was found where only the run is likely, so those two are not shown.)
// =====================================================================================================
for (const [payers, max, G, pct, pastMax, pastG] of [[6, 3, 18, 5.7993, 4, 24], [5, 4, 20, 3.8038, 5, 25], [4, 7, 29, 1.3687, 8, 33]]) {
  // a goal just out of one round's reach after every change, a total once.
  const o = { max, goal: G, goalWhen: 'every_change', total: true };
  const r1 = count({ ...o, rounds: H(payers) }), r2 = count({ ...o, rounds: H(payers, 2) });
  sure(r1.pct < 1 && near(r2.pct, pct) && r2.N <= 30e6 && (pastMax + 1) ** (2 * payers) > 30e6, `${payers} payers: ${r1.pct} / ${r2.pct}`);
  const inside = C(D(payers, payers, max, [goal(G, 'every_change'), total('once')])), k = one(inside, 'GF-L13', 'round');
  ok(k?.severity === 'leak' && isRun(k) && !bound(k) && shows(k, r2.pct), `GF-63 ${payers} payers, max ${max} (${r2.N} ways over two rounds): goal ${G} after every change, total once -> the run is counted, ${r2.pct.toFixed(2)}%: kind round LEAK`, brief(l13(inside)));
  const past = C(D(payers, payers, pastMax, [goal(pastG, 'every_change'), total('once')]));
  ok(!l13(past).some(f => isRun(f)) && !anyoneLeaks(past).some(bound), `GF-63 ${payers} payers, max ${pastMax} (${(pastMax + 1) ** (2 * payers)} ways) -> no run is counted, and no bound stands in for it`, brief(l13(past)));
}
{
  // The last of those is a LEAK the README says can be missed: 4 payers, max 8, goal 33: 1.08% over two rounds.
  const o = { max: 8, goal: 33, goalWhen: 'every_change', total: true };
  sure(near(count({ ...o, rounds: H(4, 2) }).pct, 1.0752), '4 payers, max 8, two rounds');
  const r = C(D(4, 4, 8, [goal(33, 'every_change'), total('once')]));
  ok(anyoneLeaks(r).length === 0, 'GF-63 known limit: 4 payers, max 8, goal 33 is 1.08% over two rounds and NARROWS here (past the size that is counted)', brief(anyoneLeaks(r)));
}
for (const [a, b, max, past] of [[1, 1, 51, 52], [2, 1, 11, 12], [1, 2, 5, 6]]) {
  // A goal of max + 1 after every change: in one round known 1s before (and after) a hidden amount leave 1 or b + 1 of
  // its values alone; in the next round a known 1 first adds one more, and so on. Inside the size the floor's figure is
  // the run's; past it, one round's.
  const o = m => ({ max: m, goal: m + 1, goalWhen: 'every_change' });
  const one1 = worst(1, a, b, o(max)).pct, two = worst(2, a, b, o(max)).pct, onePast = worst(1, a, b, o(past)).pct;
  sure(two > one1 * 1.05, `${a} hidden, ${b} known, max ${max}: ${one1} / ${two}`);
  const inside = C(D(a + b, a + b, max, [goal(max + 1, 'every_change'), shown(b)]));
  ok(anyoneLeaks(inside).some(f => shows(f, two) && !bound(f)), `GF-63 ${a} hidden and ${b} revealed, max ${max}, goal ${max + 1} after every change -> counted over two rounds: ${two.toFixed(2)}% (one round alone ${one1.toFixed(2)}%)`, brief(l13(inside)));
  if (a === 1) {
    const r = C(D(a + b, a + b, past, [goal(past + 1, 'every_change'), shown(b)])), f = one(r, 'GF-L13', 'floor');
    ok(f?.severity === 'leak' && shows(f, onePast) && !bound(f), `GF-63 the same at max ${past} -> not counted over two rounds: the floor shows one round's ${onePast.toFixed(2)}%, and names no bound`, brief(l13(r)));
  }
}

// =====================================================================================================
// 3. How large a round from the start is counted: "up to 30 million ways: three amounts up to 309, four up to 73, six
//    up to 16"; "three net changes are counted up to amounts.max 154, four up to 36"; past it "a bound that can only be
//    high decides and the finding says so". A goal of max after every change: a first change of max is "met" at once:
//    1 in the values an amount can have, a LEAK on both sides of these limits; only the way it is found differs.
//    (Three amounts at 309 or 154 are rarer than 1 in 100 either way, so nothing shows there.)
// =====================================================================================================
for (const [n, max, rm, lo] of [[4, 73, null, 0], [6, 16, null, 0], [4, 36, ORG, -36], [4, 73, OWN, 0]]) {
  const what = rm === ORG ? 'net changes, the organiser removes' : rm === OWN ? 'net changes, holders remove their own' : 'amounts';
  const V = max - lo + 1, V2 = rm === ORG ? V + 2 : V + 1;
  sure(V ** n <= 30e6 && V2 ** n > 30e6, `${n} ${what}: ${V ** n} and ${V2 ** n} ways`);
  const inside = one(C(D(n, n, max, [goal(max, 'every_change')], rm ?? {})), 'GF-L13', 'floor');
  const past = one(C(D(n, n, max + 1, [goal(max + 1, 'every_change')], rm ?? {})), 'GF-L13', 'floor');
  ok(inside?.severity === 'leak' && !bound(inside) && shows(inside, 100 / V), `GF-63 a round of ${n} ${what}, max ${max} (${V ** n} ways) -> counted: floor LEAK, 1 in ${V} (${(100 / V).toFixed(2)}%)`, inside);
  ok(past?.severity === 'leak' && bound(past) && boundPct(past) >= 100 / V2 - 0.05, `GF-63 the same at max ${max + 1} (${V2 ** n} ways) -> a bound, which the finding names, at least the true ${(100 / V2).toFixed(2)}%`, past);
}
{
  // The bound "can call a LEAK that the count would not": 6 amounts, a goal of 1.5 x max after every change and a total
  // at each round end. max 16: counted, 0.16%: no LEAK from the first round. max 17: 0.15% by count; a LEAK here must
  // name its bound.
  const at = (max, G) => count({ rounds: H(6), max, goal: G, goalWhen: 'every_change', total: true }).pct;
  sure(at(16, 24) < 0.2 && at(17, 26) < 0.2, '6 amounts at 16 and 17');
  const a = C(D(6, 6, 16, [goal(24, 'every_change'), total('round_end')])), b = C(D(6, 6, 17, [goal(26, 'every_change'), total('round_end')]));
  ok(anyoneLeaks(a).length === 0, 'GF-63 six amounts, max 16, goal 24 after every change, round-end totals -> counted, 0.16%: no LEAK for anyone', brief(anyoneLeaks(a)));
  ok(anyoneLeaks(b).every(bound), 'GF-63 the same, max 17, goal 26 (0.15% by count) -> no LEAK for anyone but one that names its bound', brief(anyoneLeaks(b)));
}
{
  // Known amounts to place: one hidden amount and two known ones, a goal of max after every change: the hidden amount
  // first, then two known 1s: 3 values left alone, 3 in max + 1 (the ninth review's case at 100). "Never misses one":
  // max 299: 3 in 300, on the line: LEAK. max 310: 3 in 311 = 0.96%: NARROWS, or a LEAK that names a bound.
  const c = m => count({ rounds: [['h', 1, 1]], max: m, goal: m, goalWhen: 'every_change' }).hit;
  sure(c(299) === 3 && c(310) === 3, '3 values with two known 1s');
  const f = m => one(C(D(3, 3, m, [goal(m, 'every_change'), shown(2)])), 'GF-L13', 'floor');
  const f299 = f(299), f310 = f(310);
  ok(f299?.severity === 'leak', 'GF-63/GF-59 one hidden amount beside two revealed, goal 299 = max after every change -> 3 in 300: floor LEAK', f299);
  ok(f310?.severity === 'narrows' || (f310?.severity === 'leak' && bound(f310)), 'GF-63/GF-59 the same at max 310 -> 3 in 311: floor NARROWS (or a named bound)', f310);
}

// =====================================================================================================
// 4. With removes, the hidden net changes of the one round are counted together (GF-63; Known limits: "With removes,
//    the hidden net changes of a round were not counted together ... Both counted"). A goal after every change and a
//    total at each round end. "Otherwise −max to max": the organiser removes. "0 to amounts.max": holders their own.
//    No one answer is likely on its own in the LEAK designs (each window's own share is under 1%), the answers
//    together are, so kind round carries it.
// =====================================================================================================
for (const [n, max, G, rm, hit, leak] of [
  [3, 4, 6, ORG, 9, true],      // 9 in 9^3 = 1.23%
  [3, 5, 7, ORG, 11, false],    // 11 in 11^3 = 0.83%
  [4, 3, 5, ORG, 43, true],     // 43 in 7^4 = 1.79%
  [4, 4, 7, ORG, 56, false],    // 56 in 9^4 = 0.85%
  [3, 10, 14, OWN, 17, true],   // 17 in 11^3 = 1.28%
  [3, 14, 18, OWN, 25, false],  // 25 in 15^3 = 0.74%
  [4, 10, 13, OWN, 180, true],  // 180 in 11^4 = 1.23%, the adds-only count of the tenth review
  [4, 10, 20, OWN, 145, false], // 145 in 11^4 = 0.99%
]) {
  const lo = rm === ORG ? -max : 0, c = count({ rounds: H(n), max, lo, goal: G, goalWhen: 'every_change', total: true });
  sure(c.hit === hit && (c.pct >= 1) === leak, `removes, ${n} net changes, max ${max}, goal ${G}: ${c.hit} in ${c.N}`);
  const r = C(D(n, n, max, [goal(G, 'every_change'), total('round_end')], rm)), k = one(r, 'GF-L13', 'round');
  const label = `GF-63 ${rm === ORG ? 'the organiser removes' : 'holders remove their own'}, ${n} net changes ${lo}..${max}, goal ${G} after every change, round-end total: ${c.hit} in ${c.N} (${c.pct.toFixed(2)}%)`;
  if (leak) ok(k?.severity === 'leak' && !bound(k) && shows(k, c.pct), `${label} -> kind round LEAK with that figure`, brief(l13(r)));
  else ok(anyoneLeaks(r).length === 0, `${label} -> no GF-L13 LEAK for anyone`, brief(anyoneLeaks(r)));
}
{
  // Only one round, so no run: holders remove their own, 3 holders, max 7, goal 24 after every change, total once. The
  // adds-only twin is a LEAK over two rounds (1.04%, the tenth review); one round is 2 in 512. GF-56's note says so.
  const r = C(D(3, 3, 7, [goal(24, 'every_change'), total('once')], OWN));
  ok(anyoneLeaks(r).length === 0 && !l13(r).some(isRun) && r.has('GF-N08'), 'GF-63/GF-56 the run of section 1 with removes -> one round only (0.39%): no LEAK for anyone, no run, and the note GF-N08', brief(l13(r)));
}

// =====================================================================================================
// 5. A round after a round-end total: "counted over every total that any number of earlier rounds can leave" (GF-63),
//    "over every number of rounds before it: a LEAK when that is still likely, else NARROWS" (GF-44).
// =====================================================================================================
{
  // By hand. 3 payers of 0..2, goal 7 after every change, a total at each round end. A round-end total of 6 and "not
  // met" after the next change: that change is 0. One earlier round leaves 6 in 1 of 27 ways, two in 141 of 729: 19.3%,
  // times 1 in 3 is 6.4%: likely before any call, with nothing revealed: a ceiling LEAK. (GF-44 at 7b43e0 said NARROWS.)
  sure(near(spread(3, 2)[6], 1 / 27) && near(spread(6, 2)[6], 141 / 729), 'totals of 6');
  const r = C(D(3, 3, 2, [goal(7, 'every_change'), total('round_end')]));
  ok(one(r, 'GF-L13', 'ceiling')?.severity === 'leak' && /\b6\b/.test(one(r, 'GF-L13', 'ceiling').what), 'GF-44 goal 7, max 2, nothing revealed: a round-end total of 6 (19.3% after two rounds), then "not met" is 0 -> ceiling LEAK', brief(l13(r)));
}
for (const [n, max, G, pct, leak] of [
  // the goal is several rounds away: the first round and the one after it say nothing about it.
  [3, 7, 60, 1.5593, true],
  [3, 8, 60, 1.2108, true],
  [3, 9, 80, 0.9093, false],
  [4, 5, 70, 1.7450, true],
  [4, 6, 80, 1.2575, true],
  [2, 14, 100, 1.4184, true],
  // one earlier round 0.31%, two 1.005%: just over; and just under.
  [3, 10, 40, 1.0050, true],
  [3, 12, 40, 0.6702, false],
]) {
  const o = { max, goal: G, goalWhen: 'every_change' };
  const first = count({ ...o, rounds: H(n), total: true }).pct, l = later(Math.ceil(5 * G / (n * max)), n, 0, o);
  sure(first < 1 && l.byJ[0] < 1 && near(l.best, pct), `${n} payers, max ${max}, goal ${G}: first ${first}, by number of earlier rounds ${l.byJ.map(x => x.toFixed(3))}`);
  const r = C(D(n, n, max, [goal(G, 'every_change'), total('round_end')])), lk = anyoneLeaks(r);
  const label = `GF-63/GF-44 ${n} payers, max ${max}, goal ${G} after every change, round-end totals: first round ${first.toFixed(2)}%, after one round ${l.byJ[0].toFixed(2)}%, after ${l.byJ.indexOf(l.best) + 1} rounds ${l.best.toFixed(2)}%`;
  if (leak) ok(lk.some(f => shows(f, l.best)) && !lk.some(bound) && !lk.some(isRun), `${label} -> LEAK for anyone with that figure, no bound, not called a run`, brief(l13(r)));
  else ok(lk.length === 0 && l13(r).some(f => !isMember(f) && shows(f, l.best)), `${label} -> NARROWS for anyone, and the figure is still the counted one`, brief(l13(r)));
}
{
  // The cap is the same count: "over" 59 is 60 or more.
  const r = C(D(3, 3, 7, [cap(59, 'every_change'), total('round_end')]));
  ok(anyoneLeaks(r).some(f => f.about === 'at_most_cap' && shows(f, 1.5593)), 'GF-63/GF-44 cap 59, max 7, round-end totals -> the goal of 60\'s 1.56%: LEAK about the cap', brief(l13(r)));
}
{
  // A known amount in the later round, at amounts "past 40 or so" (Known limits: such a figure was far too low; "The
  // known amounts' likeliest placements are counted at every start"). 3 holders, 1 revealed, rounds of 3, a goal of
  // 3.4 x max after every change (out of one round's reach). The later round as hidden x, a known 1, hidden y: "not met"
  // after x and "met" after the 1 leaves x at one value, from any total between goal - 1 - max and goal - 1: so close to
  // P(such a total) in max + 1. This placement alone is a lower bound for the figure (over every placement, tried once
  // outside this file, it is the largest). No bound may stand in: "No bound stands in ... for a round after a round-end
  // total with too many ways".
  for (const [max, G, pct, leak] of [[45, 153, 1.4965, true], [60, 204, 1.0932, true], [74, 252, 0.8720, false]]) {
    const o = { max, goal: G, goalWhen: 'every_change' };
    const first = count({ ...o, rounds: [['h', 'h', max]], total: true }).pct, l = later(3, 2, 1, o, [['h', 1, 'h']]);
    sure(first < 0.1 && near(l.best, pct), `known 1 in a later round, max ${max}: first ${first}, later ${l.byJ}`);
    const r = C(D(3, 3, max, [goal(G, 'every_change'), total('round_end'), shown(1)])), lk = anyoneLeaks(r);
    const label = `GF-63 two hidden and one revealed amount, max ${max}, goal ${G} after every change, round-end totals: ${l.best.toFixed(2)}% in a round after a total`;
    if (leak) ok(lk.some(f => shows(f, l.best)) && !lk.some(bound), `${label} -> LEAK for anyone with that figure, and no bound`, brief(l13(r)));
    else ok(lk.length === 0, `${label} -> no GF-L13 LEAK for anyone`, brief(lk));
  }
}

// =====================================================================================================
// 6. A limit the README states ("The sum over many rounds is a rule, not a count"): "Five holders, 2 revealed, rounds
//    of 2, amounts to 200 and a goal of 150 at round ends: the rule says NARROWS for anyone, and the brute force's
//    figure grows with every round of known amounts". One hidden amount x beside a known one, then rounds of the two
//    known holders adding 1 each: every such round leaves one more value of x alone.
// =====================================================================================================
{
  const f = [0, 1, 2, 3].map(k => count({ rounds: [['h', 149 - k], ...Array.from({ length: k }, () => [0, 1])], max: 200, goal: 150, goalWhen: 'round_end' }).hit);
  sure(f.join() === '1,2,3,4', `values left alone after 0, 1, 2, 3 rounds of known amounts: ${f}`); // 3 in 201 = 1.49%
  const r = C(D(5, 2, 200, [goal(150, 'round_end'), shown(2)]));
  ok(one(r, 'GF-L13', 'sum')?.severity === 'narrows' && anyoneLeaks(r).length === 0, 'GF-60/GF-63 the README\'s known limit: 5 holders, 2 revealed, rounds of 2, goal 150 at round ends, max 200 -> kind sum NARROWS, no LEAK for anyone', brief(r.find('GF-L13')));
}

finish('eleventh-review');
