// bounds.mjs: one model for what the public facts say about the RANGE of a hidden amount.
//
// span.mjs answers "is this amount fixed by the sums?". This file answers the other question: each amount lies
// between 0 and amounts.max, so a yes/no about a total, a total itself, or "everyone paid" can squeeze that range,
// sometimes down to one value. Everything is put in one form, a WINDOW between two moments:
//
//   At an earlier moment p the observer knows the running total was between Lp and Up (0 and 0 at the start; from
//   the answers published then; exactly, when a total was published then). At a later moment q they know it is
//   between Lq and Uq. Between the two, kh hidden amounts came in, each in a..b, and known amounts adding up to K
//   (revealed ones, a member's own). So the hidden amounts add up to at least (Lq - Up) - K and at most
//   (Uq - Lp) - K, and each of them lies in
//       max(a, (Lq - Up) - K - (kh - 1) * b)  ..  min(b, (Uq - Lp) - K - (kh - 1) * a)
//   A narrower range than a..b is a finding. One value left is a LEAK when it is likely: when, with the hidden
//   amounts in the window spread evenly and everything the observer already knew taken at its worst, it happens
//   1 time in 100 or more. Else NARROWS.
//
// The floor of one hidden amount is always the best floor some single window gives, and the same for its ceiling,
// so looking at every window finds every floor and every ceiling. (What a single window can miss is one value left by
// a floor from one window and a ceiling from another; see "What it can't do" in the README.)
// Whole numbers only (safe integers and Infinity for "no bound"); no rounding. Zero dependencies.

const INF = Infinity;
const YES_NO = ['at_least_goal', 'at_most_cap'];
/** A number with the design's unit; the default unit, `units`, is "unit" for one. */
export const qty = (n, u) => `${n} ${n === 1 && u === 'units' ? 'unit' : u}`;
export const LIKELY = 0.01;   // the same line GF-L17 draws: 1 time in 100

/** One window, for every known sum K in Kmin..Kmax: kh hidden amounts, each in a..b, add up to at least L - K and
 *  at most H - K. Returns the two situations that matter: the K with the highest floor (the lowest K the bounds
 *  allow) and the K with the lowest ceiling (the highest). The floor and the ceiling both fall as K rises, so a
 *  range of one value can only happen at one of those two. */
export function scan(kh, a, b, L, H, Kmin, Kmax) {
  if (L > H) return [];
  const A = L - (kh - 1) * b, B = H - (kh - 1) * a;                    // floor = max(a, A - K), ceiling = min(b, B - K)
  const first = Math.max(Kmin, A - b), last = Math.min(Kmax, B - a);   // outside first..last the bounds can't both hold
  if (first > last) return [];
  const at = (K) => ({ K, lo: L === -INF ? a : Math.max(a, A - K), hi: H === INF ? b : Math.min(b, B - K) });
  const out = first === last ? [at(first)] : [at(first), at(last)];
  out.at = (K) => (K >= first && K <= last ? at(K) : null);   // any other known sum the bounds allow
  return out;
}

/** The numbers every rule about groups starts from. `fewest`: the fewest hidden actors behind one round-end or
 *  closing answer, with as many revealed actors beside them as the smallest round can hold. `low`: the least one
 *  amount can be (a net change when removes exist: 0 when holders only take back their own, else -max). */
export function shape(s) {
  const amt = s.public.find((f) => f.fact === 'amount');
  const N = s.holders.max, M = s.amounts.max;
  const revealed = !amt ? 0 : amt.holders === 'all' ? N : Math.min(amt.holders, N);
  const kMin = s.rounds ? Math.min(s.rounds.min_per_round, N) : 1;
  const hidden = N - revealed, removes = s.operations.includes('remove');
  const low = !removes ? 0 : s.remove_rule.who === 'holder_own' ? 0 : -M;
  return { N, revealed, hidden, kMin, M, removes, low, span: M - low + 1,
    fewest: hidden ? Math.max(1, kMin - revealed) : 0, beside: Math.min(revealed, kMin - 1) };
}

/** Every combination of answers the yes/no facts can give at one moment: the largest lower bound L on the running
 *  total, the smallest upper bound U, and which fact each one comes from. */
function patterns(facts) {
  let out = [{ L: -INF, U: INF, lower: null, upper: null, said: {} }];
  for (const f of facts) {
    const goal = f.fact === 'at_least_goal';
    const answers = goal
      ? [[{ L: f.value }, 'met'], [{ U: f.value - 1 }, 'not met']]                    // met: total >= goal
      : [[{ U: f.value }, 'under the cap'], [{ L: f.value + 1 }, 'over the cap']];   // under: total <= cap
    out = out.flatMap((p) => answers.map(([c, word]) => {
      const q = { ...p, said: { ...p.said, [f.fact]: word } };
      if (c.L !== undefined && c.L > q.L) { q.L = c.L; q.lower = f.fact; }
      if (c.U !== undefined && c.U < q.U) { q.U = c.U; q.upper = f.fact; }
      return q;
    }));
  }
  return out.filter((p) => p.L <= p.U);   // "met" and "over the cap" can both be true; "not met" and a cap under the goal can't
}

/** Window sizes to look at: all of them up to `limit`, else the ends and the sizes where a bound can change. */
function sizes(lo, hi, limit, marks) {
  if (hi - lo < limit) return Array.from({ length: Math.max(0, hi - lo + 1) }, (_, i) => lo + i);
  const set = new Set();
  const near = (x) => { if (!Number.isFinite(x)) return; for (let d = -3; d <= 3; d++) { const v = Math.floor(x) + d; if (v >= lo && v <= hi) set.add(v); } };
  near(lo); near(hi);
  marks.forEach(near);
  return [...set].sort((p, q) => p - q);
}

const sums = new Map();
let sumsHeld = 0;
/** The chance that n amounts, each spread evenly over w values, add up to at most D above their lowest sum, for D under w
 *  (then no amount can reach its own top, and the ways are a plain binomial: C(D + n, n) in w^n). One pass over n. */
const lowTail = (n, w, D) => {
  if (D < 0) return 0;
  let p = 1;
  for (let i = 1; i <= n && p > 1e-300; i++) p *= (D + i) / (i * w);   // every step is 1 or less, so stopping early only overstates
  return p;
};
/** The chance that n amounts, each spread evenly over a..b, add up to between lo and hi (either can be infinite).
 *  Exact: within one amount's range of either end by a formula (round 10's outside review: a vote of 100,000 holders took
 *  22 seconds, one amount at a time), else by adding one amount at a time; past two million possible sums in the middle it
 *  returns 1, which only ever overstates. */
export function chanceSum(n, a, b, lo, hi) {
  if (n < 1) return lo <= 0 && hi >= 0 ? 1 : 0;
  const w = b - a + 1, size = n * (w - 1) + 1;
  const from = Math.max(0, Math.ceil(lo - n * a)), to = Math.min(size - 1, Math.floor(hi - n * a));   // counted from the lowest sum
  if (from > to) return 0;
  if (to < w) return lowTail(n, w, to) - lowTail(n, w, from - 1);
  if (size - 1 - from < w) return lowTail(n, w, size - 1 - from) - lowTail(n, w, size - 1 - to - 1);
  if (size > 2e6) return 1;
  const key = `${n},${w}`;
  let d = sums.get(key);
  if (!d) {
    // From the nearest number of amounts kept so far: every 32nd is kept, so asking for hundreds of sizes one by one
    // doesn't start each from nothing (round 10's outside review: 1,682 holders took 20 seconds).
    const keep = (k, x) => { sumsHeld += x.length; if (sumsHeld > 4e6) { sums.clear(); sumsHeld = x.length; } sums.set(k, x); };
    let done = Math.floor(n / 32) * 32;
    while (done > 0 && !sums.has(`${done},${w}`)) done -= 32;
    d = done > 0 ? sums.get(`${done},${w}`) : new Float64Array([1]);
    for (let i = Math.max(0, done); i < n; i++) {
      const next = new Float64Array(d.length + w - 1);
      let run = 0;
      for (let t = 0; t < next.length; t++) { run += t < d.length ? d[t] : 0; if (t >= w) run -= d[t - w]; next[t] = run / w; }
      d = next;
      if ((i + 1) % 32 === 0 && i + 1 < n) keep(`${i + 1},${w}`, d);
    }
    // Kept while they add up to 4 million numbers or fewer (round 10: the start of a window asks for many small ones).
    keep(key, d);
  }
  let p = 0;
  for (let t = from; t <= to; t++) p += d[t];
  return Math.min(1, p);
}

/** The chance that n amounts, each spread evenly over a..b, add up to exactly t. Exact up to 30 amounts or 4,000 possible
 *  sums; past that the bell curve with its next term (the self-test holds it to the exact figure, within 1 in 1,000 of it
 *  near the middle, which is where it is asked). */
export function chanceAt(n, a, b, t) {
  const s = t - n * a, W = b - a, v = (n * W * (W + 2)) / 12;   // s from 0 to n * W; v: the spread's variance
  if (n < 1 || s < 0 || s > n * W) return n < 1 && t === 0 ? 1 : 0;
  if (n <= 30 || n * W <= 4000) return chanceSum(n, 0, W, s, s);
  const z2 = (s - (n * W) / 2) ** 2 / v, k4 = (-1.2 * ((W + 1) ** 2 + 1)) / (W * (W + 2)) / n;
  return (Math.exp(-z2 / 2) / Math.sqrt(2 * Math.PI * v)) * Math.max(0, 1 + (k4 / 24) * (z2 * z2 - 6 * z2 + 3));
}

const tighter = (side, x, y) => !y || (side === 'floor' ? x.value > y.value : x.value < y.value) || (x.value === y.value && x.kh < y.kh);
const likelier = (x, y) => !y || x.odds > y.odds;

/** Looks at every window the settings allow and keeps, for each kind of finding, the tightest bound found (`tight`)
 *  and the likeliest case that leaves one value (`likely`).
 *  Returns { best: Map("audience|rule|side|about" -> { tight, likely }), stats: Map(audience -> { floor, ceiling,
 *  odds }) }. The self-test compares `stats` with a brute force that plays out every history (oracle.mjs).
 *  `rounds`: how many rounds a history may have (the brute force can only play a few; the checker leaves it open). */
const PINNED = new WeakMap();

export function boundsModel(s, { limit = 4096, rounds = INF } = {}) {
  const { revealed, hidden, kMin, M, removes, low, span } = shape(s);
  const b = M;
  const get = (n) => s.public.find((f) => f.fact === n);
  const asked = YES_NO.map(get).filter(Boolean);
  const valued = asked.filter((f) => f.value !== undefined);
  // A fact answered more than once (`asks` above 1) can have an answer after any change: a window never uses more
  // than two moments, so for windows that is the same as being published after every change.
  const whenOf = (f) => (f.asks > 1 ? 'every_change' : f.when);
  const often = valued.filter((f) => whenOf(f) === 'every_change'), eachRound = valued.filter((f) => whenOf(f) !== 'once');
  const paid = get('everyone_paid');
  const total = get('total') && get('total').when !== 'every_change' ? get('total') : null;   // after every change it is GF-L01's
  const best = new Map(), stats = new Map();
  if (!hidden) return { best, stats };   // nothing is hidden, so nothing can be squeezed

  // What an observer knows about the running total at a moment. The start: exactly 0. After a change: the answers
  // of the facts published after every change. At a round end: those and the round-end facts. At the close (any
  // round end can be it): every fact. Where a total is published: the total itself.
  const START = { L: 0, U: 0, lower: null, upper: null, said: {}, exact: true, start: true };
  const TOTAL = { total: true, lower: null, upper: null, said: {}, exact: true };
  // A chain starts at a moment inside a round at which the running total has become known: an earlier answer left
  // every hidden amount so far at one value, or a goal and a cap met there. Its starts (`k` hidden amounts used, the
  // total `P` there, how likely that is) are collected per audience as the windows are read; `chain: true` below.
  const earlier = (facts) => patterns(facts).map((e) => (low >= 0 && e.L < 0 ? { ...e, L: 0 } : e)).filter((e) => e.L <= e.U);   // a total that only grows is 0 or more
  // The windows. `whole`: made of whole rounds. `parts`: rounds the window can cut into (it starts or ends after a
  // change inside a round). `later`: it starts at a round end, so at least one round is already over.
  const wins = [{ name: 'close', p: [START], q: patterns(valued), whole: true }];
  if (total) wins.push({ name: 'sum', p: [START], q: [TOTAL], whole: true });
  if (often.length) {
    wins.push({ name: 'early', p: [START], q: patterns(often), parts: 1 });
    wins.push({ name: 'between', p: earlier(often), q: patterns(often), parts: 2 });
    wins.push({ name: 'to-close', p: earlier(often), q: patterns(valued), parts: 1 });
    if (total) wins.push({ name: 'to-total', p: earlier(often), q: [TOTAL], parts: 1 });
    if (total && total.when === 'round_end') wins.push({ name: 'prior', p: [TOTAL], q: patterns(often), parts: 1, later: true });
  }
  if (often.length) {
    wins.push({ name: 'chain-next', chain: true, q: patterns(often), parts: 1 });
    wins.push({ name: 'chain-close', chain: true, ends: true, q: patterns(valued), parts: 1 });
    if (total) wins.push({ name: 'chain-total', chain: true, ends: true, q: [TOTAL], parts: 1 });
  }
  if (eachRound.length) {
    wins.push({ name: 'rounds', p: earlier(eachRound), q: patterns(valued), whole: true, later: true });
    if (often.length) wins.push({ name: 'after-round', p: earlier(eachRound), q: patterns(often), parts: 1, later: true });
    if (total && total.when === 'once') wins.push({ name: 'rounds-to-total', p: earlier(eachRound), q: [TOTAL], whole: true, later: true });
  }
  // An answer turning (no to yes, under to over) says what came in since the last answer adds up to 1 or more. With
  // a value that is one of the windows above when the rounds played allow it; it is also true without a value, and
  // however many rounds went before, so it gets a window of its own (`aside`: not part of what the brute force plays).
  for (const f of asked) if (whenOf(f) !== 'once' && !(f.fact === 'at_least_goal' && f.value === 0)) {   // a goal of 0 is met from the start: it never turns
    const ends = { p: [{ L: low >= 0 ? 0 : -INF, U: 0, lower: null, upper: f.fact, said: {} }], q: [{ L: 1, U: INF, lower: f.fact, upper: null, said: {} }] };
    if (whenOf(f) === 'every_change') wins.push({ name: 'turn', key: 'turn', aside: true, ...ends, parts: 0, one: true });   // one change turns it
    if (f.when === 'round_end') wins.push({ name: 'turn', key: 'turnround', aside: true, ...ends, whole: true });            // one round turns it
  }

  const passes = [{ a: low, T: removes ? 1 : rounds }];
  // "Everyone paid: yes" puts 1 under every amount of that round. It is joined with the other facts inside one round
  // (over several rounds it is not: README "Still open").
  if (paid && !removes) passes.push({ a: 1, T: 1 });

  for (const audience of ['anyone', 'member']) {
    const own = audience === 'member' ? 1 : 0;            // a member knows their own amounts and looks at the others
    const room = hidden - own;                            // hidden amounts one round can hold
    if (room < 1) continue;
    const per = revealed + own;                           // amounts per round the observer can already know
    const least = Math.max(0, kMin - per);                // fewest hidden amounts in a whole round
    const st = { floor: null, ceiling: null, odds: 0, cond: 0 };   // cond: the likeliest one value once a window has started
    stats.set(audience, st);
    let othersPaid = 0;   // how likely answers early in a round show that all its hidden amounts but one are 1 or more
    // How likely, before any call, the running total becomes known at a moment inside a round (the start of a chain).
    // A goal and a cap that meet (both answered after every change) do it when the running total lands on their value:
    // the likeliest way is a few hidden amounts, with known ones beside them, adding up to it.
    const startsAt = new Map();   // how likely a window's start is, once worked out (startAt below)
    const chains = new Map();   // "k|P" -> a chain start (one less likely than 1 in a billion is left out: it never shows)
    const chainAt = (k, P, chance) => {
      const key = `${k}|${P}`, was = chains.get(key);
      if (chance >= 1e-9 && (!was || chance > was.chance)) chains.set(key, { L: P, U: P, lower: null, upper: null, said: {}, exact: true, chain: true, k, P, chance });
    };
    for (const e of patterns(often)) if (e.L === e.U) for (let n = 1; n < room || (n === room && rounds > 1); n++) {
      const top = per * b, mid = (n * (low + b)) / 2;   // known amounts beside them: up to top; the hidden sum is likeliest near mid
      const t = Math.round(Math.min(e.L, Math.max(e.L - top, mid)));
      chainAt(n, e.L, chanceSum(n, low, b, t, t));
      if (n > 64) break;
    }
    const chainStarts = () => [...chains.values()].sort((p, q) => q.chance - p.chance).slice(0, 12);
    const keep = (side, rule, about, w, aside) => {
      if (w.p.chain) {   // a chain says nothing new about floors or ceilings; it is reported on its own (GF-L13 kind chain)
        if (w.pinned && w.cond > st.cond) st.cond = w.cond;
        if (w.pinned && w.odds > st.odds) st.odds = w.odds;
        // Named by the later answer that pins (the one its text quotes), so it can be accepted fact by fact.
        const by = w.q.total ? 'total' : (side === 'floor' ? w.q.lower : w.q.upper) || about || (rule === 'GF-L09' ? 'everyone_paid' : 'total');
        const key = `${audience}|GF-L13|chain|${by}`, cur = best.get(key) || {};
        if (w.pinned && (!cur.likely || w.cond > cur.likely.cond || (w.cond === cur.likely.cond && w.odds > cur.likely.odds))) { cur.likely = cur.tight = w; best.set(key, cur); }
        return;
      }
      if (!aside) {
        if (w.pinned && w.odds > st.odds) st.odds = w.odds;
        if (w.pinned && w.cond > st.cond) st.cond = w.cond;
        if (side === 'floor') st.floor = st.floor === null ? w.value : Math.max(st.floor, w.value);
        else st.ceiling = st.ceiling === null ? w.value : Math.min(st.ceiling, w.value);
      }
      if (!rule) return;
      const key = `${audience}|${rule}|${side}|${about || ''}`;
      const cur = best.get(key) || {};
      if (tighter(side, w, cur.tight)) cur.tight = w;
      if (w.pinned && likelier(w, cur.likely)) cur.likely = w;
      best.set(key, cur);
    };
    for (const pass of passes) for (const win of wins) {
      const avail = win.aside ? 1 : pass.T - (win.later ? 1 : 0);   // rounds the window can lie in
      if (avail < 1 || (win.aside && pass.a > low)) continue;
      const a = pass.a;
      const roundsHi = (kh) => Math.min(avail, win.one ? 1 : (least ? Math.floor(kh / least) : INF) + (win.whole ? 0 : win.parts));
      const allowed = (kh) => Math.ceil(kh / room) <= roundsHi(kh);
      for (const p of win.chain ? chainStarts() : win.p) {
        const combos = win.q.map((q) => ({ q,
          L: q.total ? (p.total ? 0 : -p.U) : p.total ? q.L : q.L - p.U,       // the window adds up to at least this (before K)
          H: q.total ? (p.total ? 0 : -p.L) : p.total ? q.U : q.U - p.L }));   // and at most this (two totals: exactly their gap)
        const consts = combos.flatMap((c) => [c.L, c.H]).filter(Number.isFinite).map(Math.abs);
        const top = Math.max(0, ...consts);
        const cap = win.one ? 1 : Math.min(avail * room, Math.max(8, Math.ceil(top / b) + 4, least * (Math.ceil(top / (Math.max(per, 1) * b)) + 3) + 4));
        // Where a bound can change as the window grows: where the hidden amounts alone reach a bound (X / b), where the
        // known ones alone do (a whole round more of them every `least` hidden amounts), and where the two together do.
        const steps = [-3, -2, -1, 0, 1, 2, 3];
        const marks = consts.flatMap((X) => [X / b, (X - per * b) / b, X, X - b, (X * least) / (b * (least + per)),
          ...steps.map((d) => least * (Math.floor(X / (Math.max(per, 1) * b)) + d)), ...steps.map((d) => least * (Math.floor(X / (b * (least + per))) + d))]);
        for (const kh of sizes(1, cap, limit, [least, ...marks])) {
          if (!allowed(kh)) continue;
          // A chain needs room for kh more hidden amounts in the rounds played, and to a round's end, at least as
          // many as the round still needs.
          if (p.chain && (p.k + kh > room * pass.T || (win.ends && p.k + kh < least))) continue;
          const most = win.one ? 0 : roundsHi(kh) * per;   // how many amounts the observer can already know in the window
          let Kmin = low < 0 ? most * low : 0, Kmax = most === 0 ? 0 : most * b;
          if (a > low) Kmin = win.whole ? Math.max(0, kMin - kh - own) + own : 0;   // everyone paid: the known ones did too
          // A total published before the window: any number from 0 up (as large as the rounds played before it allow).
          if (p.total) Kmax = pass.T === INF ? INF : Kmax + (pass.T - Math.max(1, Math.ceil(kh / room))) * (room + per) * b;
          if (win.q[0].total) { Kmin = -INF; if (low < 0) Kmax = INF; }   // a total published after it: the window's own sum is what varies
          // When only so many rounds are played, the running total before the window can only be so large: `before`
          // changes of at most b each. A bound that needs the earlier total to sit at Up (a floor) or at Lp (a ceiling)
          // only counts when it can get there.
          const reach = (K, hid = kh) => {
            if (p.exact || win.aside || pass.T === INF) return INF;
            const knownIn = per ? Math.ceil(Math.abs(Number.isFinite(K) ? K : 0) / b) : 0;
            const spans = Math.max(1, Math.ceil(hid / room), per ? Math.ceil(knownIn / per) : 1);   // rounds the window lies in
            const before = win.later ? (pass.T - spans) * (room + per)
              : (pass.T - spans + 1) * (room + per) - Math.max(0, hid - (spans - 1) * room) - Math.max(0, knownIn - (spans - 1) * per);
            return before < (win.later ? 0 : 1) ? -1 : before * b;
          };
          // "Everyone paid: yes" (a = 1): a window that starts after a change has at least one amount before it in the
          // round, and one that runs to the round's end has every other hidden amount of the round before it, each 1
          // or more; a start below that can't happen. (What that does to the window's own bound is checked below, once
          // the known sum is known: taking it off the bound here would also make the amounts before the window exactly
          // 1, and count them as merely "1 or more". Round 9: that gave a LEAK at 2.6% for a case of 1 in 125.)
          if (a > low && !p.start && !p.total && Math.max(1, win.whole || win.q[0].total || win.name === 'to-close' ? least - kh : 1) > p.U) continue;
          const found = [];
          for (const c of combos) {
            const evs = scan(kh, a, b, c.L, c.H, Kmin, Kmax);
            for (const ev of evs) found.push({ ...c, ...ev, pinned: ev.lo === ev.hi });
            // In a short game the highest known sum may leave no room for the earlier total the ceiling needs. Then the
            // lowest ceiling is at the highest known sum that does: one known amount less at a time.
            const last = evs[evs.length - 1];
            if (last && Number.isFinite(last.K) && Number.isFinite(p.L) && p.L > reach(last.K)) {
              let lo = -1, hi = Math.ceil(last.K / b) - 1;   // known amounts in the window: the most that still leaves room (reach falls as they rise)
              while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (p.L <= reach(mid * b)) lo = mid; else hi = mid - 1; }
              const ev = lo >= 0 ? evs.at(Math.min(last.K, lo * b)) : null;
              if (ev) found.push({ ...c, ...ev, pinned: ev.lo === ev.hi });
            }
          }
          // M4 (round 9): at a round's end after a paid yes every actor of the round put in 1 or more, so the total
          // there is at least 1 for each actor outside the window, plus the window's own: a known actor inside it adds
          // 1 or more to K, so at most min(per, K) of them are inside.
          if (a > low && (win.whole || win.name === 'to-close')) for (let i = found.length; i--;) {
            const f = found[i];
            if (!f.q.total && Number.isFinite(f.q.U) && f.q.U < Math.max(0, kMin - kh - Math.min(per, f.K)) + kh * f.lo + f.K) found.splice(i, 1);
          }
          for (const f of found) {
            // How many of the span^kh ways the window's hidden amounts can fall leave one value here. Each answer
            // that leaves one value does so for one way. With an exact start, answers that can't be told apart
            // beforehand count together (a "met" that pins and a "not met" that pins, at the same known sum); a total
            // published at the end counts both of its extremes, and every value when one hidden amount is behind it.
            // When "everyone paid" said yes (a = 1) the whole round's hidden amounts are in it: those outside the window
            // each had to be 1 or more for the yes, and a total at the end has a third extreme (every amount 0, after a no).
            // How many of the span^kh ways the window's hidden amounts can fall leave one value here. Each answer
            // that leaves one value does so for one way; answers that can't be told apart beforehand count together
            // (a "met" that pins and a "not met" that pins, at the same known sum). A total published at the end
            // counts both of its extremes, and, after a start whose total is known, every value when one hidden
            // amount is behind it. When "everyone paid" said yes (a = 1) the whole round's hidden amounts are in it:
            // those outside the window each had to be 1 or more for the yes, and a total at the end has a third
            // extreme (every amount 0, after a no).
            const pins = found.filter((g) => g.pinned && ((f.q.total && p.exact) || g.K === f.K)).length;   // a total's extremes count together only from a known start
            const ways = !f.pinned ? 0 : f.q.total && p.exact ? (kh === 1 ? span : pins + (a > low ? 1 : 0)) : pins;
            const rest = a > low ? Math.max(0, least - kh) : 0;
            // `odds`: how likely one value is before any call (GF-49), which is what LEAK or NARROWS goes by. A window
            // that starts at an earlier answer needs the hidden amounts before it to have put the total exactly where
            // the bound needs it (at the answer's upper bound for a floor, its lower bound for a ceiling): 1 time in
            // span at most, since at least one hidden amount came before. So does a window after a round-end total,
            // unless whole rounds can pass with no hidden amount in them (the observer then knows that total and can
            // pick it). A turn (GF-L04) is the change that turns an answer: it needs no particular total before it.
            // A chain starts where the running total became known: as likely as that was.
            // `cond`: the same once the window has started, after a published total or at the start of a chain.
            const given = Math.min(1, (ways / span ** kh) * (M / span) ** rest);   // a chance, never above 1
            let start = p.start || win.aside || (p.total && least === 0) ? 1 : p.chain ? p.chance : 1 / span;
            // M1 (round 10): after an earlier answer, how likely the hidden amounts before the window put the total
            // exactly at the bound the window needs: its upper bound for a floor, its lower bound for a ceiling. Not
            // always 1 in span: a window that runs to its round's end needs every other hidden amount of the round
            // before it, and a bound at 0 then needs each of them at 0 (1 in 1,000, not 1 in 10, in the review's case).
            const fromAnswer = !p.start && !win.aside && !p.total && !p.chain;
            // Round 10 (the spec-only pass): so does a window after a round-end total. The total needs the hidden
            // amounts of the rounds before (at least `least` of them) to add up to the one value the window needs, the
            // known sum K less any known amounts: 1 in 10,000 for four amounts at 0 to 9 to make 3, not 1 in 10.
            const fromTotal = p.total && least > 0 && !win.aside && !removes;
            // `also`: a second total that would do, from the same earlier amounts. `zero`: the window's own round has one
            // more hidden amount, the 0 that "everyone paid: no" is about, so it adds nothing to X (H3: it did both).
            const startAt = (X, lows = [a], also = null, zero = false) => {
              if (!(fromAnswer || (fromTotal && win.later)) || !Number.isFinite(X)) return start;
              const toEnd = win.whole || win.q[0].total || win.name === 'to-close';
              // The window's own known sum K takes some of the known amounts (not where K is a published total: then it
              // says nothing about how many). With its hidden ones that is how many rounds it lies in, at fewest.
              const knownIn = p.total || f.q.total || !per ? 0 : Math.ceil(Math.abs(f.K) / b);
              const lies = Math.max(1, Math.ceil(kh / room), per ? Math.ceil(knownIn / per) : 1);
              const memo = `${win.name}|${a}|${kh}|${knownIn}|${X}|${lows}|${also}|${zero}`;
              if (startsAt.has(memo)) return startsAt.get(memo);
              const few = (lo, hi) => (hi - lo <= 6 ? Array.from({ length: hi - lo + 1 }, (_, i) => lo + i) : [lo, lo + 1, lo + 2, hi - 1, hi]);
              const ceil = (also === null ? 1 - 1e-12 : 2) / span;   // one evenly spread amount in the sum: no value is likelier than 1 in span
              let top = 0;
              if (zero && X <= (per - knownIn) * b) top = 1;   // the observer's own amounts alone
              for (let n = lies; top < ceil && n <= Math.min(pass.T, win.later || zero ? lies : lies + 1); n++) {
                // How many hidden amounts come before it in its own first round. None when it starts at a round's end.
                // Else 1 or more, and when the window runs past that round's end all the round needs besides those of
                // the window that lie in it: at most kh less what the window's other whole rounds need (round 10, a
                // known sum of two rounds: two hidden amounts at 0 were needed before it, and one was counted).
                let own = [0];
                if (!win.later && !zero) {
                  const whole = toEnd ? n - 1 : Math.max(0, n - 2), inMost = Math.min(room, kh - whole * least), inLeast = n === 1 ? kh : Math.max(0, kh - whole * room - (toEnd ? 0 : room));
                  const lo = Math.max(1, toEnd || n > 1 ? least - inMost : 1), hi = room - inLeast;
                  if (inMost < inLeast || lo > hi) continue;
                  own = few(lo, hi);
                }
                // Whole rounds before that one: none, a few, and as many as it takes to bring the total up to X with
                // every amount at the most, or as they fall. Each has `least` to `room` hidden amounts and up to `per` known.
                const before = pass.T - n, sizesOf = few(Math.max(1, least), Math.max(1, least, room));
                const tryAt = (k, known) => {   // k hidden amounts and up to `known` known ones add up to X
                  if (k < 1 || top >= ceil) return;
                  for (const a0 of lows) {
                    const lo = Math.max(k * a0, known ? X - known * b : X), hi = Math.min(k * b, known && low < 0 ? X + known * b : X);
                    if (lo > hi) continue;
                    const mid = (k * (a0 + b)) / 2, one = (t) => (k <= 30 && k * (b - a0) > 4000 ? 1 / span : chanceAt(k, a0, b, t));   // a few very large amounts: what one alone allows
                    for (const at of also === null ? [mid] : [mid, mid + X - also, mid + (X - also) / 2]) {
                      const t = Math.max(lo, Math.min(hi, Math.round(at)));
                      top = Math.max(top, one(t) + (also === null ? 0 : one(t + also - X)));
                    }
                  }
                };
                const beside = Math.max(0, n * per - knownIn);   // known amounts of the window's own rounds that can come before it
                for (const s0 of own) {
                  if (top >= ceil) break;
                  if (s0) tryAt(s0, beside + (least === 0 && per ? before * per : 0));   // least 0: whole rounds of known amounts can pass
                  for (const r of sizesOf) {
                    const js = new Set([1, 2, 3]);
                    for (const x of [X / ((r + per) * b), X / ((r / 2 + per) * b)]) for (let d = -1; d <= 2; d++) js.add(Math.floor(x) + d);
                    for (const j of js) if (j >= 1 && j <= before) tryAt(s0 + j * r, (win.later && !p.total ? 0 : beside) + (least === 0 && per ? before : j) * per);
                  }
                }
              }
              startsAt.set(memo, top);
              return top;
            };
            // The rounds before a total had "everyone paid" said of them or not: both floors are tried.
            // Only where one value is left (or, below, for "everyone paid"): elsewhere the chance is 0 whatever the start.
            if (fromTotal && win.later && f.pinned) start = Math.min(start, startAt(f.K, [...new Set([a, low])]));
            const startF = fromTotal || !f.pinned ? start : startAt(p.U), startC = fromTotal || !f.pinned ? start : startAt(p.L);
            // A window left at one value is pinned by the side that binds: its floor needs the earlier total at the
            // answer's upper bound, its ceiling at the lower one. A floor that is "everyone paid" itself (or 0) binds
            // nothing, so the ceiling's start is the one that counts; one at the most binds nothing on the other side.
            const floorBinds = f.L !== -INF && f.L - f.K - (kh - 1) * b > a, ceilBinds = f.H !== INF && f.H - f.K - (kh - 1) * a < b;
            let startPin = floorBinds && ceilBinds ? Math.max(startF, startC) : floorBinds ? startF : startC;
            // Answers that pin at the same known sum but need different totals before them (a "met" from the upper bound, an
            // "under the cap" from the lower one): the same earlier amounts give the one or the other, never both (round
            // 10: three votes a round, goal 5 and a cap of 0 at round ends, 25% for 15.6%).
            if (f.pinned && fromAnswer && ways > 1 && Number.isFinite(p.U) && Number.isFinite(p.L) && p.U !== p.L) {
              const same = found.filter((g) => g.pinned && g.K === f.K), up = same.filter((g) => g.L !== -INF && g.L - g.K - (kh - 1) * b > a).length;
              if (up && up < same.length) startPin = startAt(p.U, [a], p.L) / 2;   // `ways` counts both
            }
            const sF = f.pinned ? startPin : startF, sC = f.pinned ? startPin : startC;
            const cond = p.exact ? given : given * start;
            const w = { win: win.name, audience, kh, a, K: f.K, lo: f.lo, hi: f.hi, pinned: f.pinned, odds: given * start, cond, L: f.L, H: f.H, p, q: f.q,
              paidYes: a > low, knows: { revealed: !win.one && revealed > 0, own: !!own } };
            const far = reach(f.K);   // how large the running total before the window can be
            if (far < 0) continue;
            // A chain needs a hidden amount still to come after the moment the total became known.
            if (f.pinned && !f.q.total && win.name === 'early' && (kh < room || pass.T > 1)) chainAt(kh, f.K + kh * f.lo, w.odds);
            if (f.lo > low && !(p.U !== INF && p.U > far && f.L !== -INF && f.L - f.K - (kh - 1) * b > a)) {
              // A window that starts with its round (or right after an amount the observer knows) and stops before the
              // round ends, with every hidden amount in it shown to be 1 or more, and room for one more hidden actor.
              // All of it in that one round: known amounts of two rounds showed three hidden ones to be 1 or more, and the
              // no was then about a fourth in a round that had none (round 10's outside review, H3: 1.5% for 0.12%).
              if (paid && !removes && f.lo >= 1 && a === low && (p.total || f.K <= per * b) && kh < room && kh + 1 >= least && (['early', 'after-round', 'prior'].includes(win.name) || (win.name === 'between' && per > 0 && p.U <= reach(f.K, kh + 1)))) othersPaid = Math.max(othersPaid, (fromTotal && !f.pinned ? Math.min(start, startAt(f.K, [...new Set([a, low])])) : win.name === 'between' ? startAt(p.U, [a], null, true) : f.pinned ? startF : startAt(p.U)) * chanceSum(kh, a, b, f.L - f.K, f.H - f.K));
              const fromSum = f.L !== -INF && f.L - f.K - (kh - 1) * b > a;   // else the floor is "everyone paid" itself
              const fact = f.q.lower || p.upper;
              const wf = { ...w, value: f.lo, odds: given * sF, cond: p.exact ? given : given * sF };
              // One hidden amount from the round's start to a total: the total less the rest pins it at whatever it is,
              // GF-L03's finding, not "everyone paid"'s (round 10, the spec-only pass: it said "exactly 1, 101 in 101").
              if (!fromSum && f.q.total && p.exact && kh === 1) { /* GF-L03 */ }
              else if (!fromSum) keep('floor', 'GF-L09', '', wf, win.aside);
              else if (!fact) keep('floor', null, '', wf, win.aside);                                   // a total's own extreme: GF-L17
              else if (f.q.lower && f.q.lower === p.upper && f.lo <= 1) keep('floor', win.key || 'turn', fact, wf, win.aside);   // one fact's answer turning, saying "1 or more": GF-L04
              else if (!win.aside) keep('floor', 'GF-L13', fact, wf);
            }
            if (f.hi < b && !(p.L !== -INF && p.L > far)) {
              const fact = f.q.upper || (p.L > 0 ? p.lower : null);   // an earlier bound of 0 or less is no fact's doing
              const wc = { ...w, value: f.hi, odds: given * sC, cond: p.exact ? given : given * sC };
              if (!fact) keep('ceiling', null, '', wc, win.aside);
              else if (f.q.upper && f.q.upper === p.lower && f.hi >= -1) keep('ceiling', win.key || 'turn', fact, wc, win.aside);   // turning back (with removes): "-1 or less"
              else if (!win.aside) keep('ceiling', 'GF-L13', fact, wc);
            }
          }
        }
      }
    }
    // "Everyone paid: no", when everyone acted and every amount the observer knows is 1 or more: one of the hidden
    // actors put in 0. With one hidden actor that is that actor's amount. The same when an answer earlier in the round
    // already showed that the other hidden amounts are 1 or more: the no can only be about the one left. (With two or
    // more that could be 0, each can still be 0 or not, so no single amount is bounded.)
    // Before any call that is 1 in span when one hidden actor can stand alone; after an earlier answer it is that
    // answer's own chance as well (rare when it needs the others near the most: then it is a chained finding).
    const alone = Math.max(0, kMin - 1 - own) <= revealed;
    if (paid && !removes && (alone || othersPaid > 0)) {
      const key = `${audience}|GF-L09|floor|`, cur = best.get(key) || {};
      const w = { win: 'close', audience, kh: 1, a: low, K: 0, lo: 0, hi: 0, value: 0, pinned: true, odds: (alone ? 1 : othersPaid) / span, cond: 1 / span, no: true, alone, knows: { revealed: revealed > 0, own: !!own }, p: START, q: { said: {} } };
      if (likelier(w, cur.likely)) cur.likely = w;
      if (!cur.tight) cur.tight = w;
      best.set(key, cur);
      st.odds = Math.max(st.odds, w.odds);
      st.cond = Math.max(st.cond, w.cond);
      st.ceiling = 0;   // that actor's amount is at most 0: the lowest ceiling there is
    }
    // GF-59 and GF-63 (rounds 9 and 10): every answer inside one round that can leave the same hidden amount one value,
    // counted together. A round starts at a moment whose total the observer knows (the start, a round-end total, the
    // start of a chain); the observer's known amounts can come before, between and after the hidden ones.
    // With removes (round 10, the maintainer's yes) the same count, over one round: an amount is then a net change from
    // `low` to amounts.max, and "everyone paid" is about the add alone, so it is not joined.
    if (hidden) {
      const paidIn = removes ? null : paid, played = removes ? 1 : rounds, W = span - 1;   // W: the most an amount can be above "low"
      const base = (f) => (f.fact === 'at_least_goal' ? f.value : f.value + 1);   // its answer says "running total >= base"
      const oftenB = often.map(base), endB = valued.filter((f) => whenOf(f) !== 'every_change').map(base), allB = [...oftenB, ...endB];
      const roundB = valued.filter((f) => whenOf(f) === 'round_end').map(base);   // answered at every round's end, also inside a run

      // ── One hidden amount x alone in the round's hidden amounts (H1 of rounds 9 and 10) ──
      // Each answer after x says "x >= c" for a cut c = base − (what came before it). Known amounts of 1 in a row, each
      // followed by an answer, give a run of cuts; so cuts are kept as intervals, never as a list as long as the run
      // (round 9's recursion over a run overflowed the stack at 15,000 revealed holders). A value of x is left at one
      // value when cuts (or the ends 0 and b) stand on both sides of it.
      const slots1 = !!(paidIn && paidIn.per_slot);   // a yes/no per slot: x's own is seen whatever the known amounts are, 0 too
      const alone = (ivs) => {
        const xs = ivs.map(([s, e]) => [Math.max(1, s), Math.min(W, e)]).filter(([s, e]) => s <= e).sort((p, q) => p[0] - q[0]);
        let n = 0, top = false, bottom = false, cs = null, ce = null;
        const close = () => { if (cs === null) return; n += ce - cs; if (ce === W) top = true; if (cs === 1) bottom = true; };
        for (const [s, e] of xs) { if (cs !== null && s <= ce + 1) ce = Math.max(ce, e); else { close(); cs = s; ce = e; } }
        close();
        return n + (top ? 1 : 0) + (bottom ? 1 : 0);
      };
      // The cuts for a start D and a plan: the offsets (known sums after x) at which answers come, as intervals of
      // consecutive offsets. The round-end answers come at the last offset; "everyone paid" cuts at 1 (the known
      // amounts are 1 or more, so a yes or a no is about x alone).
      const cutsOf = (D, plan, withPaid, withEnds) => {
        const end = plan[plan.length - 1][1], ivs = [];
        for (const B of oftenB) for (const [o1, o2] of plan) ivs.push([B - D - o2 - low, B - D - o1 - low]);
        if (withEnds) for (const B of endB) ivs.push([B - D - end - low, B - D - end - low]);
        if (withPaid) ivs.push([1, 1]);
        return ivs;
      };
      // Plans for j known amounts after x: a run of 1s; for j up to 2, every choice of adds from the values that put a
      // cut at an edge (0..1, 1..2, b, b + 1), and 2 beside two facts; for more, a run with one such add first or last. `zeros`:
      // a known amount may be 0 (not beside "everyone paid", where they are 1 or more).
      // `leap`: the offsets of the q large steps from o to `land` (the first eight and the last: those between are nowhere
      // near an edge, and known amounts can be thousands).
      const leap = (ivs, o, land, q) => {
        const up = land > o;
        for (let k = q; k > 0 && q - k < 8; k--) { const left = land - o; o += up ? Math.min(b, left - (k - 1)) : Math.max(low, left + (k - 1)); ivs.push([o, o]); }
        if (q > 8) ivs.push([land, land]);
      };
      const plans = (D, j, zeros, wide = false) => {
        if (j === 0) return [[[0, 0]]];
        const at = new Set(allB.length > 1 && b > 1 ? [1, 2] : [1]), edges = [low + 1, low + 2, b, b + 1], can = (t) => t >= (low < 0 ? low : 1) && t <= b && t !== 0;
        for (const B of allB) for (const pos of edges) { const t = B - D - pos; if (can(t)) at.add(t); }
        const out = [[[0, j]]];
        // The known amounts left over (`rest`), after offset o: all 0, so they change nothing and the round's last answers
        // come at o; or 1s in a row.
        const done = (ivs, o, rest) => { if (rest && zeros) out.push([...ivs]); if (rest) ivs.push([o, o + rest]); out.push(ivs); };
        // Net changes below zero: the run of offsets can lie on both sides of 0 (0, then every other one down, back up by
        // the ones left out), so it can cover the values just where the cuts are needed.
        if (low < 0 && b >= 2) for (const B of allB) for (const u of [B - D - b, B - D - low - 1 - j]) { const from = Math.max(-j, Math.min(0, u));
          // All below 0: x's own answer is at 0, and the last change ends at -1 or at the lowest, never back at 0.
          if (from === -j) out.push([[0, 0], [from, -1]], [[from + 1, 0], [from, from]]); else out.push([[from, from + j]]);
        }
        // An answer at an edge that no one add reaches (round 10's outside review, H1: a goal of 1 leaves 0, then known 120
        // and 4 bring a cap's answer to x at 120). `ones` known amounts of 1, as few large steps as it takes, and the rest
        // 1s again; the edge is where the large steps land, or where the last 1 does.
        if (j >= 2) {
          const befores = [...new Set([0, 1, j - 1, j - 2, ...allB.map((B) => B - D - low - 1)])].filter((o) => o >= 0 && o < j);
          for (const T of new Set(allB.flatMap((B) => edges.map((pos) => B - D - pos)))) for (const ones of befores) for (const atLast of [false, true]) {
            const gap = atLast ? T - j : T - ones, by = gap > 0 ? b : low;   // `gap`: what the large steps must add
            if (gap === 0 || (by === low && low >= 0) || (atLast && by === 1)) continue;
            const q = Math.ceil(gap / (atLast ? by - 1 : by)), rest = j - ones - q;   // at the last 1, each large step takes the place of a 1
            if (rest < 0) continue;
            const land = atLast ? T - rest : T, ivs = [[0, ones]], o = land;
            leap(ivs, ones, land, q);
            done(ivs, o, rest);
          }
          // Two facts: at an edge of the one, then at an edge of the other, with the 1s before, between or after (0.2.0's
          // outside review, H1: a goal of 299 at every change and a cap of 800 at the close, amounts to 300, removes: known
          // 1, 297 and 203 after x leave 4 of its values known; one landing found 3, 0.9966%, NARROWS, for 1.33%). Only
          // where it can matter (`wide`): it is many times the work.
          if (wide) {
            const Ts = [...new Set(allB.flatMap((B) => edges.map((pos) => B - D - pos)))].filter((t) => t >= j * low && t <= j * b), steps = (d) => (d === 0 ? 0 : d > 0 ? Math.ceil(d / b) : low < 0 ? Math.ceil(d / low) : Infinity);
            for (const T1 of Ts) for (const T2 of Ts) if (T1 !== T2) {
              const cost = (x, y) => x + steps(T1 - x) + y + steps(T2 - T1 - y);   // x 1s before the first landing, y after it
              const most = (f) => { for (let n = Math.min(j, j - f(0) + 2); n > 0; n--) if (f(n) <= j) return n; return 0; };
              for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1], [most((n) => cost(n, 0)), 0], [0, most((n) => cost(0, n))], [1, most((n) => cost(1, n))], [most((n) => cost(n, 1)), 1]]) {
                const rest = j - cost(x, y);
                if (!(rest >= 0)) continue;
                const ivs = [[0, x]];
                leap(ivs, x, T1, steps(T1 - x)); if (y) ivs.push([T1, T1 + y]); leap(ivs, T1 + y, T2, steps(T2 - T1 - y));
                done(ivs, T2, rest);
              }
            }
          }
        }
        if (j <= 2) {
          for (const t1 of at) if (j === 1) out.push([[0, 0], [t1, t1]]);
          else for (const t2 of at) out.push([[0, 0], [t1, t1], [t1 + t2, t1 + t2]]);
          // and with the second add placed against the first one's run, or next to the two values that run finds at an edge
          // (amounts to 99, a cap of 1 at every change and a goal of 84 at the close: x, 1 and 80 find 0, 1 and 2)
          if (j === 2) for (const t of at) for (const B of allB) for (const pos of [...edges, low + 3, b - 1]) { const t2 = B - D - pos - t; if (can(t2)) out.push([[0, 0], [t, t], [t + t2, t + t2]]); }
        } else for (const t of at) { out.push([[0, 0], [t, t + j - 1]]); out.push([[0, j - 1], [j - 1 + t, j - 1 + t]]); }
        return out;
      };
      // The most values of one hidden amount x that any order of the known amounts can leave known: an answer cuts x's
      // values in two, only while the known sum is where that fact's cut can fall among them, and n cuts leave at most n
      // values alone (all of them when they are cut everywhere). Never low; what the search above finds can be.
      const most1 = (withPaid, free) => {
        const far = (B) => (free ? 0 : B - b > 0 ? Math.ceil((B - b) / b) : B - low - 1 < 0 ? (low < 0 ? Math.ceil((low + 1 - B) / -low) : INF) : 0);   // known amounts before B can cut x at all
        const n = oftenB.map((B) => Math.max(0, per + 1 - far(B)));
        const apart = oftenB.length > 1 && Math.abs(oftenB[0] - oftenB[1]) >= W;   // no known sum has both cuts in reach
        const cuts = (apart ? Math.max(...n) : n.reduce((p, q) => p + q, 0)) + [...new Set(endB)].filter((B) => far(B) <= per && !oftenB.includes(B)).length + (withPaid ? 1 : 0);
        return cuts >= W ? span : cuts;
      };
      let wideWork = 0;
      const count1 = (Dlo, Dhi, j, withPaid, withEnds = true, wide = 0) => {
        const Ds = new Set([Dlo, Number.isFinite(Dhi) ? Dhi : Dlo + span]);
        for (const B of allB) for (const o of [0, j]) for (const pos of [low, low + 1, low + 2, b - 1, b, b + 1]) Ds.add(Math.min(Dhi, Math.max(Dlo, B - pos - o)));
        let top = 0;
        for (const D of Ds) {
          if (wide && wideWork > wide) return top;
          const list = plans(D, j, !withPaid || slots1, wide > 0);
          if (wide) wideWork += list.length;
          for (const plan of list) top = Math.max(top, alone(cutsOf(D, plan, withPaid, withEnds)));
        }
        // A goal and a cap `near` each other, both answered at every change: that many answers in a row, then a step over
        // as many values, and again. Each answer then cuts x twice, never in the same place, so twice as many values are
        // found as by 1s in a row (0.2.0: a goal of 1,355 and a cap of 1,352, 7 known: known 1, 3 and 1 after x find 8).
        const near = oftenB.length > 1 ? Math.abs(oftenB[0] - oftenB[1]) : 0;
        if (!wide && near >= 1 && near < j && near + 1 <= b) {
          const ivs = [];
          for (let i = 0, left = j + 1; left > 0 && i * near <= span; i++, left -= near) ivs.push([2 * i * near, 2 * i * near + Math.min(near, left) - 1]);
          for (const B of oftenB) for (const pos of [low + 1, low + 2, b, b + 1]) {
            const D = Math.min(Dhi, Math.max(Dlo, B - pos));
            top = Math.max(top, alone(cutsOf(D, ivs, withPaid, withEnds)), low < 0 ? alone(cutsOf(D, ivs.map(([s, e]) => [-e, -s]).reverse(), withPaid, withEnds)) : 0);
          }
        }
        return top;
      };
      // How many known amounts come before x (they move D) and after it (each one more answer): all of them before or
      // after, a few, and the numbers that bring D up to where a base can reach x. Not every number up to `per`
      // (round 9 tried every one: hours at 400 revealed holders). Up to all of them: a goal can take hundreds of known
      // amounts to come within reach of x (0.2.0's full mutant sweep, #312: no more than span + 2 were tried, so 600
      // revealed beside one hidden, amounts to 150, a goal of 50,000 and removes said 0.66%, NARROWS, for 100%).
      const splits = () => {
        const top = per, set = new Set([0, 1, 2, top - 1, top]);
        for (const B of allB) for (const x of [B / b, (B - b) / b, (B - top) / Math.max(1, b - 1), (B - b - top) / Math.max(1, b - 1)]) for (let d = -1; d <= 2; d++) set.add(Math.floor(x) + d);
        return [...set].filter((nb) => nb >= 0 && nb <= top);
      };
      // And how many after x when `nb` came before it. One goal or cap needs no more than x has values, and one more. With
      // two, the known amounts also have to get from the one to the other, which can take all of them (found beside #312: a
      // goal of 1 and a cap of 12, amounts to 2, 6 known ones: 1 in 3 for 3 in 3).
      const after = (nb) => (allB.length > 1 ? [Math.min(per - nb, span + 1), per - nb] : [Math.min(per - nb, span + 1)]);

      // ── Two or three hidden amounts in the round (GF-63, round 10) ──
      // Counted exactly: every way the hidden amounts can fall, and what the observer sees of each (which side of each
      // cut every partial sum is on, the round-end answers, a total, "everyone paid"), so a joint answer counts (a
      // "not met" then a "met", a paid no and a total: H2 of round 9). For every placement of the observer's known
      // amounts when the work allows; else for a few, and then a bound that can only be high decides (`upper`).
      const binom = (n, k) => { let r = 1; for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i; return r; };
      // What the observer sees depends only on where the cuts on each partial sum fall, so placements that put them
      // in the same places are counted once (`pinned`, for this design).
      // Kept per design (a WeakMap on the settings object), so a second model of the same design reuses it.
      if (!PINNED.has(s)) PINNED.set(s, new Map());
      const pinned = PINNED.get(s);
      // `ends`: in a run of rounds, where each round but the last closes (gap by gap: after how many of its known
      // amounts), for the goals and caps answered there.
      const pinShare = (m, D, gaps, withPaid, masks = null, ends = null) => {
        let D0 = D;
        for (const k of gaps[0]) D0 += k;
        const lists = [];
        let Kb = 0;
        for (let i = 1; i <= m; i++) {
          const offs = [0];
          for (const k of gaps[i]) offs.push(offs[offs.length - 1] + k);
          const hiT = i * W, cuts = new Set();   // sums of i hidden amounts, counted from the lowest they can be
          for (const B of oftenB) for (const o of offs) { const c = B - D0 - Kb - o - i * low; if (c >= 1 && c <= hiT) cuts.add(c); }
          if (ends && ends[i] !== undefined) for (const B of roundB) { const c = B - D0 - Kb - offs[ends[i]] - i * low; if (c >= 1 && c <= hiT) cuts.add(c); }
          Kb += offs[offs.length - 1];
          if (i === m) for (const B of endB) { const c = B - D0 - Kb - i * low; if (c >= 1 && c <= hiT) cuts.add(c); }
          lists.push([...cuts].sort((p, q) => p - q));
        }
        const key = `${m}|${withPaid ? 1 : 0}|${masks ? masks.join('.') : ''}|${lists.map((x) => x.join(',')).join(';')}`;
        if (pinned.has(key)) return pinned.get(key);
        const tabs = [], R = [];
        lists.forEach((cs, i) => {
          const hiT = (i + 1) * W, tab = new Int32Array(hiT + 1);
          if (i === m - 1 && total) { for (let t = 0; t <= hiT; t++) tab[t] = t; R.push(hiT + 1); }
          else { let k = 0; for (let t = 0; t <= hiT; t++) { while (k < cs.length && cs[k] <= t) k++; tab[t] = k; } R.push(cs.length + 1); }
          tabs.push(tab);
        });
        const r = enumerate(m, tabs, R, withPaid, masks);
        pinned.set(key, r);
        return r;
      };
      // Returns each hidden amount's own share of the ways, in the order they come.
      // `masks`: in a run of rounds, the hidden amounts of each round whose "everyone paid" is seen (a bit each).
      const enumerate = (m, tabs, R, withPaid, masks = null) => {
        const slot = !!(withPaid && paidIn.per_slot), pf = !withPaid ? 1 : slot ? 2 ** m : masks ? 2 ** masks.length : 2;
        const size = R.reduce((p, q) => p * q, 1) * pf;
        if (size > 2e7) return null;
        // Every way the hidden amounts can fall, as plain loops (two or three amounts): what the observer sees, then for
        // each amount whether everything that looks the same has it at one value.
        const n = span ** m, sigs = new Int32Array(n), t0 = tabs[0], t1 = tabs[1], t2 = tabs[2], R1 = R[1], R2 = R[2] || 1;
        let i = 0;
        if (m === 2 && !masks) for (let x = 0; x <= W; x++) { const g0 = t0[x] * R1; for (let y = 0; y <= W; y++, i++) { const g = g0 + t1[x + y]; sigs[i] = pf === 1 ? g : slot ? g * 4 + (x >= 1 ? 1 : 0) + (y >= 1 ? 2 : 0) : g * 2 + (x >= 1 && y >= 1 ? 1 : 0); } }
        else if (m === 3 && !masks) for (let x = 0; x <= W; x++) { const g0 = t0[x] * R1; for (let y = 0; y <= W; y++) { const g1 = (g0 + t1[x + y]) * R2; for (let z = 0; z <= W; z++, i++) { const g = g1 + t2[x + y + z]; sigs[i] = pf === 1 ? g : slot ? g * 8 + (x >= 1 ? 1 : 0) + (y >= 1 ? 2 : 0) + (z >= 1 ? 4 : 0) : g * 2 + (x >= 1 && y >= 1 && z >= 1 ? 1 : 0); } } }
        else if (m === 4 && pf !== 2 ** m && !masks) {   // four (round 10, after the review's sweep: a round of four was not counted)
          const t3 = tabs[3], R3 = R[3];
          for (let x = 0; x <= W; x++) { const g0 = t0[x] * R1; for (let y = 0; y <= W; y++) { const g1 = (g0 + t1[x + y]) * R2, xy = x >= 1 && y >= 1; for (let z = 0; z <= W; z++) { const g2 = (g1 + t2[x + y + z]) * R3, s3 = x + y + z, xyz = xy && z >= 1; for (let w = 0; w <= W; w++, i++) { const g = g2 + t3[s3 + w]; sigs[i] = pf === 1 ? g : g * 2 + (xyz && w >= 1 ? 1 : 0); } } } }
        } else {   // more, or four with a yes/no per slot
          // The last amount is a plain loop: it is where nearly all the time goes.
          const lastTab = tabs[m - 1], lastR = R[m - 1], top = 1 << (m - 1);
          const sig = (g, bits) => {
            if (pf === 1) return g;
            if (slot) return g * pf + bits;
            if (!masks) return g * 2 + (bits === 2 * top - 1 ? 1 : 0);
            let e = 0;
            for (let r = 0; r < masks.length; r++) if ((bits & masks[r]) === masks[r]) e |= 1 << r;
            return g * pf + e;
          };
          const walk = (k, sum, g, bits) => {
            if (k === m - 1) {
              const g0 = g * lastR, zero = sig(0, bits), more = sig(0, bits | top);   // what "everyone paid" adds, by whether the last is 0
              sigs[i++] = (g0 + lastTab[sum]) * pf + zero;
              for (let x = 1; x <= W; x++) sigs[i++] = (g0 + lastTab[sum + x]) * pf + more;
              return;
            }
            for (let x = 0; x <= W; x++) walk(k + 1, sum + x, k === 0 ? tabs[0][x] : g * R[k] + tabs[k][sum + x], x >= 1 ? bits | (1 << k) : bits);
          };
          walk(0, 0, 0, 0);
        }
        // Signatures to dense ids, once (round 10: clearing an array the size of every signature for each amount was
        // most of the time with four or more amounts).
        const ids = new Int32Array(size).fill(-1);
        let U = 0;
        for (let q = 0; q < n; q++) { const g = sigs[q]; let d = ids[g]; if (d === -1) { d = ids[g] = U++; } sigs[q] = d; }
        const each = [];
        for (let k = 0; k < m; k++) {   // amount k: its value at index i is (i / span^(m-1-k)) mod span
          const seen = new Int32Array(U).fill(-1), step = span ** (m - 1 - k);
          for (let q = 0, v = 0, c = 0; q < n; q++) { const g = sigs[q], w = seen[g]; if (w === -1) seen[g] = v; else if (w !== v && w !== -2) seen[g] = -2; if (++c === step) { c = 0; v = v === W ? 0 : v + 1; } }
          let hits = 0;
          for (let q = 0; q < n; q++) if (seen[sigs[q]] >= 0) hits++;
          each.push(hits / n);
        }
        return each;
      };
      const BUDGET = 3e7, EXACT = 4e6, MOST = 20, RUN = 12;   // a round: up to MOST hidden amounts; a run of rounds: up to RUN
      const LATER = 2.5e8;   // a second or two
      const WIDE = 2e5;      // plans for one hidden amount beside two facts, where the figure could be a LEAK
      let oneShort = false;
      let laterWork = 0, laterShort = INF, lost = INF, counted = 1;   // `lost`: the fewest hidden amounts of a run that was not counted; `counted`: the most before that; `laterShort`: the fewest in a round after a total that was not counted in full (GF-L18)
      // `Ds`: how many starts there are to try and, when that is too many, a few (`few`) where a cut lands at an edge.
      const joint = (m, Dn, all, few, Jmin, Jmax, withPaid, later = false) => {
        // A known amount of 0 beside "everyone paid" makes its answer a "no" whatever the hidden ones are: it is then not
        // counted at all (0.2.0's outside review: 3 in 9 for 4 in 9 with two hidden amounts). A slot's own answer still is.
        const lo = low, vals = b - lo + 1, slots = !!(withPaid && paidIn.per_slot);
        let ways = 0;
        for (let J = Jmin; J <= Jmax && ways < 1e12; J++) ways += binom(m + J, J) * vals ** J;
        const exhaustive = ways * Dn <= 2e4 && ways * Dn * span ** m <= BUDGET;   // placements and ways both within the work
        const Ds = exhaustive ? all() : few;
        if (later && !exhaustive) laterShort = Math.min(laterShort, m);   // some placements at most: said so (GF-L18)
        if (!exhaustive && span ** m > (later ? BUDGET : EXACT)) return { fig: 0, exhaustive };
        let fig = 0;
        const tryIt = (D, gaps) => { const r = pinShare(m, D, gaps, withPaid && (slots || !gaps.some((g) => g.includes(0)))); if (r !== null) fig = Math.max(fig, ...r); return r; };
        if (exhaustive) {
          // `plans`: for each placement of the known amounts, every start D with each hidden amount's own share there.
          const plans = [];
          for (const D of Ds) { let at = 0; for (let J = Jmin; J <= Jmax; J++) {
            // J known amounts: a gap for each (never decreasing) and a value for each.
            const gap = new Array(J).fill(0), val = new Array(J).fill(0);
            const place = (i, g0) => {
              if (i === J) { const gaps = Array.from({ length: m + 1 }, () => []); for (let q = 0; q < J; q++) gaps[gap[q]].push(val[q]); const r = tryIt(D, gaps); (plans[at++] ??= new Map()).set(D, r || new Array(m).fill(0)); return; }
              for (let g = g0; g <= m; g++) for (let v = lo; v <= b; v++) { gap[i] = g; val[i] = v; place(i + 1, g); }
            };
            place(0, 0);
          } }
          return { fig, exhaustive, plans };
        }
        // Too many to try: a few, within the same work. The known amounts the round needs as 1s in a row in one gap;
        // or one of them at a value that puts a cut at an edge and the rest as 1s after the last hidden amount; and,
        // with two or fewer, every choice from those values; then the same with one known amount more.
        const pick = [...new Set([lo, ...(low < 0 ? [lo + 1, -1, 0] : []), 1, 2, Math.floor(b / 2), b - 1, b])].filter((v) => v >= lo && v <= b), one = Math.max(lo, 1);
        const pats = [];
        const blank = () => Array.from({ length: m + 1 }, () => []);
        for (const J of [...new Set([Jmin, Math.min(Jmax, Jmin + 1)])]) {
          for (let g = 0; g <= m; g++) { const gaps = blank(); for (let q = 0; q < J; q++) gaps[g].push(one); pats.push(gaps); }
          if (J >= 1) for (let g = 0; g <= m; g++) for (const v of pick) { const gaps = blank(); gaps[g].push(v); for (let q = 1; q < J; q++) gaps[m].push(one); pats.push(gaps); }
          if (J === 2) for (let g1 = 0; g1 <= m; g1++) for (let g2 = g1; g2 <= m; g2++) for (const v1 of pick) for (const v2 of pick) { const gaps = blank(); gaps[g1].push(v1); gaps[g2].push(v2); pats.push(gaps); }
        }
        let work = 0;
        // A round after a round-end total: those placements at every start instead, as `plans` (each over all of them).
        if (later) {
          const plans = [], seen = new Set();
          for (const gaps of pats) {
            const key = JSON.stringify(gaps);
            if (seen.has(key)) continue;
            seen.add(key);
            // One budget for every round size together: the smallest come first. The first three placements (the known
            // amounts as 1s in one of the gaps) are counted past it (round 10's outside review, H2: three hidden amounts
            // up to 54 were left to `runLine`, which leaves "everyone paid" out: 0.96% for 1.12%), up to LATER ways in all.
            if (laterWork + Dn * span ** m > BUDGET / 2 && (plans.length >= 3 || laterWork + Dn * span ** m > LATER)) break;
            laterWork += Dn * span ** m;
            plans.push(new Map(all().map((D) => [D, tryIt(D, gaps) || new Array(m).fill(0)])));
          }
          return { fig, exhaustive, plans: plans.length ? plans : undefined };
        }
        for (const gaps of pats) for (const D of Ds) { if ((work += span ** m) > BUDGET / 15) return { fig, exhaustive }; tryIt(D, gaps); }
        return { fig, exhaustive };
      };
      // The bound (GF-63). Take a hidden amount h and the next hidden amount p of its round. Moving 1 from p to h (or
      // back) changes only the running total between their two calls, so an observer who sees the same answers both
      // ways can't tell h's value: h is left at one value only when both moves are ruled out. A move is ruled out by an
      // edge (h or p at 0 or at most), by an answer between the two calls whose cut it crosses, or by "everyone paid"
      // (an amount going from 0 to 1 or back). Swapping h and p changes no total but the one between them and keeps
      // "everyone paid" as it is, so a paid "no" pins h at 0 only with a cut between them. Each pair of such events is
      // two equations on amounts spread evenly: 1 in span when both are about the same sum, else 1 in span squared.
      // Adding them up overcounts, never undercounts. `Jmax` known amounts in the round give each fact up to Jmax + 1
      // answers between the two calls.
      const upper = (Jmax, m = 2) => {
        // Only goals and caps whose cut a partial sum of the round can reach (round 10: a goal of 0 is always met and
        // says nothing, and a cap far above what the round can add up to never turns).
        const Bs = oftenB.filter((B) => B >= (Jmax + room) * low + 1 && B <= (Jmax + room) * b + 1), F = Bs.length, p = paidIn ? 1 : 0, cutsMax = F * (Jmax + 1);
        // No answer inside the round: moving 1 between any two of its hidden amounts changes nothing anyone sees, so h
        // is left at one value only when every other hidden amount q of the round blocks both moves: h to q (h at 0, q
        // at the most, or h at 1 beside "everyone paid") and q to h (q at 0, h at the most, or q at 1 beside it). Summed
        // over h's value, each q independently. A slot's own "not paid" leaves its amount at 0 by itself (1 in span more).
        if (!F) {
          // Round 10 (the spec-only pass): with no total and no answer at the round's end either, nothing says what the
          // round adds up to, so one amount can change on its own unseen; only a slot's own "not paid" leaves it at a
          // value (0), GF-42's figure for one slot; and with amounts of 0 or 1, a yes puts every one at 1 (each slot's
          // own answer, per slot, says each amount).
          if (!total && !endB.length) return paidIn && b === 1 ? (paidIn.per_slot ? 1 : 0.5 ** m) : paidIn && paidIn.per_slot ? 1 / span : 0;
          const S = [...new Set([0, 1, W])], G = span - S.length, g = 2;
          const sl = !!(paidIn && paidIn.per_slot);   // per slot, either amount going from 0 to 1 or back is seen too
          const blocked = (h, q) => (h === 0 || q === W || (p && h === 1) || (sl && q === 0)) && (q === 0 || h === W || (p && q === 1) || (sl && h === 0));
          const f = (h) => (S.filter((q) => blocked(h, q)).length + (G > 0 && blocked(h, g) ? G : 0)) / span;
          let sum = 0;
          for (const h of S) sum += f(h) ** (m - 1) / span;
          if (G > 0) sum += (G / span) * f(g) ** (m - 1);
          return Math.min(1, sum + (paidIn && paidIn.per_slot ? 1 / span : 0));
        }
        const one = p && b === 1 ? 1 : 0;                 // amounts of 0 or 1: "everyone paid" yes is each amount
        let runs, edges;
        if (Jmax === 0) {   // the cuts stand where the bases put them
          const cs = new Set(Bs);
          runs = [...cs].filter((c) => c >= 1 && cs.has(c + 1)).length;
          edges = (cs.has(b) ? 1 : 0) + (cs.has(low + 1) ? 1 : 0) + (p && cs.has(2) ? 1 : 0);
        } else { runs = Math.max(0, cutsMax - 1); edges = 2 + p; }
        const same = runs + edges + 2 * (p + one);
        const A = cutsMax + 2 + 2 * p;
        return Math.min(1, same / span + (A * A) / span ** 2);
      };

      // The same bound for the runs that were not counted: a pair of hidden amounts that follow one another, the first
      // of them the i-th of the run or a later one. Both moves of 1 between the two must be blocked. By two answers
      // between them: the run's sum so far is then at one of a few totals, so as likely as such a sum of i amounts is
      // (`dens`, no more than 1 in span, and little once i amounts are nearly always past the goal). By an answer and an
      // amount at an edge: that and 1 in span. By two edges: then every amount before them must be blocked too.
      // And "everyone paid: no" leaves the first at 0 by itself when any answer turns at the second (or the other way
      // round, and then the first must be blocked with an amount before it too).
      // Known amounts of two rounds can stand between the two, and one round's end.
      const runUpper = (from) => {
        // Only "everyone paid" is published, round by round: nothing joins the rounds, so several show no more than one.
        if (!often.length && !roundB.length && !endB.length && !total && !(paidIn && paidIn.when === 'once')) return 0;
        if (!often.length && !roundB.length && !paidIn) {   // no answer inside the run (each round's "everyone paid" is one): every other amount of it must block, so the fewest a longer run can have decide
          let m = Math.max(2, from + 1);
          m = Math.max(m, Math.ceil(m / room) * Math.max(1, least));   // enough for every round it takes
          return upper(per, m);
        }
        if (!often.length && !roundB.length && b > 1) {
          // Only "everyone paid" is said inside the run. Two hidden amounts of one round can change places unseen, so
          // those beside h must equal it (per slot, block it instead); one of another round must block moving 1 to it
          // and from it, and a yes or no can show either amount going to 0 or from it (not h from 0 when one beside it is 0 as well).
          // h's round has the fewest it can.
          const mates = Math.max(1, least) - 1, slots = !!paidIn.per_slot;
          let m = Math.max(2, from + 1), top = 0;
          m = Math.max(m, Math.ceil(m / room) * Math.max(1, least));   // enough for every round it takes
          const S = [...new Set([0, 1, W])], G = span - S.length;
          const blocked = (h, q) => (h <= 1 || q === W || q === 0) && (q <= 1 || h === W || (h === 0 && (slots || !mates)));
          for (const [h, w] of [...S.map((x) => [x, 1]), ...(G > 0 ? [[2, G]] : [])]) {
            const free = (S.filter((q) => blocked(h, q)).length + (G > 0 && blocked(h, h === 2 ? 3 : 2) ? G : 0)) / span;
            top += (w / span) * (slots ? free : 1 / span) ** mates * free ** (m - 1 - mates);
          }
          return Math.min(1, top);
        }
        const p = paidIn ? 1 : 0, E = 2 + 2 * p, l1 = Math.max(1, least), Bs = [...oftenB, ...roundB].filter((B) => B >= 1);
        if (b === 1 && p) return 1;
        const C = oftenB.filter((B) => B >= 1).length * (2 * per + 1) + roundB.filter((B) => B >= 1).length;
        const most = (i) => i * b + (Math.floor((i - 1) / l1) + 1) * per * b;   // the most the first i of them and the known ones beside them can add up to
        const dens = (i, B) => (i < 1 ? 1 : chanceAt(i, 0, b, Math.floor(Math.min(B, (i * b) / 2))));
        let top = 0;
        for (const B of Bs) {
          let i = Math.max(1, from, Math.floor(B / (b * (1 + per / l1))) - per - 2);
          if (most(i) < B) {   // the first i that can reach B, by halving: known holders can be billions
            let lo = i, hi = i;
            while (most(hi) < B) { lo = hi; hi *= 2; }
            while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (most(mid) < B) lo = mid; else hi = mid; }
            i = hi;
          }
          const d = dens(i, B), d1 = dens(i - 1, B);
          top = Math.max(top, i === 1 ? (C + 1 + 3 * p) / span + ((C + E) / span) ** 2
            : (C - 1) * d + (2 * C * E * d1) / span + (E / span) ** 2 * Math.min(1, (E / span) ** (i - 1) + C * d)
              + (p / span) * (Math.min(1, C * b * d1) + Math.min(1, (E + 1) / span + C * d1)));
        }
        return Math.min(1, top);
      };
      // And for a round after a round-end total: the sum so far is that of the rounds before (at least `least` amounts)
      // and the round's own.
      const laterUpper = () => {
        const p = paidIn ? 1 : 0, E = 2 + 2 * p, C = oftenB.filter((B) => B >= 1).length * (per + 1);
        if (!C) return upper(per, Math.max(2, laterShort));   // the same: every other hidden amount of the round must block
        const dens = (i) => chanceAt(i, 0, b, Math.floor((i * b) / 2)), n = Math.max(1, least);
        return Math.min(1, (C - 1) * dens(n + 1) + (2 * C * E * dens(n)) / span + (E / span) ** 2 + ((2 * p) / span) * Math.min(1, C * b * dens(n)));
      };

      // A run over several rounds, from the start: every shape and every value of its known amounts, or null when
      // that is more than the work allows.
      const NONE = { fig: 0, exhaustive: true, none: true };
      const runJoint = (m, D0) => {
        let shapes = runShapes(m, !!total || !!paidIn || endB.length > 0);
        if (shapes && m <= room) shapes = shapes.filter((x) => x.sizes.length > 1);   // one round is counted already
        if (shapes && !shapes.length) return NONE;   // no run of this many: nothing left out
        if (!shapes) return null;
        // Known amounts from 0 (a 0 answers its round's "everyone paid" by itself: that answer then says nothing); from 1
        // beside "everyone paid" when that is what fits the work.
        const fits = (lo) => { let ways = 0; for (const { gaps: g } of shapes) ways += (b - lo + 1) ** g.reduce((p, q) => p + q, 0); return ways <= 2e4 && ways * span ** m <= BUDGET; };
        const lo = fits(0) ? 0 : paidIn && fits(1) ? 1 : -1;
        if (lo < 0) return null;
        let fig = 0;
        for (const { gaps: g, sizes, ends, knowns } of shapes) {
          // "Everyone paid" at each round's end (or once, about the last round): a yes/no for each round's hidden amounts.
          let masks = null;
          if (paidIn && !paidIn.per_slot) {
            masks = [];   // per round answered: its hidden amounts, a bit each, and where its known amounts stand
            let at = 0, from = 0;
            sizes.forEach((h, r) => { masks.push({ bits: ((1 << h) - 1) << at, from, to: from + knowns[r] }); at += h; from += knowns[r]; });
            if (paidIn.when !== 'round_end') masks = masks.slice(-1);
          }
          const J = g.reduce((p, q) => p + q, 0), val = new Array(J).fill(lo);
          for (;;) {
            const gaps = [];
            let q = 0;
            for (const c of g) { gaps.push(val.slice(q, q + c)); q += c; }
            const seen = masks && masks.map((x) => (val.slice(x.from, x.to).includes(0) ? 0 : x.bits));
            const f = pinShare(m, D0, gaps, !!paidIn, seen, ends);
            if (f !== null) fig = Math.max(fig, ...f);
            let i = 0;
            while (i < J && val[i] === b) val[i++] = lo;
            if (i === J) break;
            val[i]++;
          }
        }
        return { fig, exhaustive: true };
      };

      // A round after a round-end total (round 10, the maintainer's yes: every earlier round, not only one; three payers
      // to 8 and a goal of 55 are 1.27% in the fifth round, and 0.27% counted from the first). `plans`: for each
      // placement of the round's known amounts, every start D with each hidden amount's own share there. The start is
      // the hidden amounts of the rounds before (n of them, each round `least` to `room`) and their known ones (K in
      // all). One hidden amount and one placement at a time, over the whole spread: the likeliest amount changes with
      // the start, and taking the best one at each start counts "some amount or other" (the outside review of round 10:
      // three payers to 14, goal 31: 1.0007% for 0.5742%).
      const linesOf = (plans) => {   // what one hidden amount in one placement has at each start (each different line once)
        const last = Math.max(...plans[0].keys());   // outside these no cut is in reach: as at `last`
        const lines = new Map();
        for (const plan of plans) for (let k = 0; k < plan.get(last).length; k++) {
          const base = plan.get(last)[k], more = [];
          let sum = 0;
          for (const [D, each] of plan) { const x = each[k] - base; if (x !== 0) { more.push([D, x]); if (x > 0) sum += x; } }
          lines.set(`${base}|${more.join(';')}`, { base, more, sum });
        }
        return [...lines.values()];
      };
      // One of those lines for a round of any size: known amounts of 1, all of them, right after a hidden amount x and
      // before the next one. The goal's and the cap's answers after each split x's values, and x is known where two
      // splits are 1 apart. Past 2,000 starts, one in so many of them, each counted for that many.
      const runLine = () => {
        const j = Math.min(per, span + 1), at = new Map(), long = b + j + 2, stride = Math.max(1, Math.ceil(long / 2000));
        for (const B of oftenB) for (let D = B - (B % stride); D >= Math.max(0, B - long); D -= stride) {   // in step, so that no start is counted for two cuts
          let end = 0, n = 0;   // 0 and b + 1 always split; each cut B splits at B - D - j .. B - D
          for (const [lo, hi] of [...oftenB.map((C) => [Math.max(1, C - D - j), Math.min(b, C - D)]).filter(([x, y]) => x <= y).sort((x, y) => x[0] - y[0]), [b + 1, b + 1]]) { if (lo <= end + 1) n += Math.max(0, hi - end); else n += hi - lo; end = Math.max(end, hi); }
          if (n > 0) at.set(D, (n / span) * stride);
        }
        const more = [...at], mids = oftenB.map((B) => B - (b + j) / 2);
        return more.length ? { base: 0, more, sum: more.reduce((p, [, x]) => p + x, 0), mids: [...mids, mids.reduce((p, x) => p + x, 0) / mids.length] } : null;
      };
      const afterTotal = (lines) => {
        const last = Math.max(0, ...lines.flatMap((x) => (x.more.length ? [x.more.reduce((p, [D]) => Math.max(p, D), 0)] : [])));
        const list = [...lines].sort((p, q) => q.base + q.sum - p.base - p.sum);
        let top = Math.max(...list.map((x) => x.base));
        const mean = (n) => (n * b) / 2;
        // How many hidden amounts before it: from the fewest up, and those that bring the total to where a cut is in reach.
        const ns = new Set(), most = (rounds - 1) * room, starts = [...new Set(list.flatMap((x) => x.mids || x.more.map(([D]) => D)))];
        for (let n = least; n <= Math.min(most, least + 40); n++) ns.add(n);
        for (const D of starts) for (const each of [b / 2, b / 2 + (per * b) / least, b + (per * b) / least]) for (let d = -4; d <= 2; d++) { const n = Math.round(D / each) + d; if (n >= least && n <= most) ns.add(n); }
        for (const n of [...ns].sort((p, q) => p - q)) {
          const whole = Math.min(Math.floor(n / least), rounds - 1);   // the most rounds they can be from
          if (Math.ceil(n / room) > whole) continue;
          const peak = chanceAt(n, 0, b, Math.floor(mean(n))), Kmax = Math.min(last, whole * per * b);
          for (const { base, more, sum, mids } of list) {
            if (base + peak * sum <= top) continue;   // no known sum can make it more
            let Ks = [0];
            if (Kmax > 0 && mids && Kmax * more.length > 2e4) Ks = [...new Set([0, Kmax, ...mids.flatMap((x) => [-1, 0, 1].map((d) => Math.min(Kmax, Math.max(0, Math.round(x - mean(n)) + d))))])];
            else if (Kmax > 0) Ks = Kmax <= 300 ? Array.from({ length: Kmax + 1 }, (_, K) => K) : [...new Set([0, Kmax, ...more.flatMap(([D]) => [-1, 0, 1].map((d) => Math.min(Kmax, Math.max(0, D - Math.round(mean(n)) + d))))])];
            for (const K of Ks) { let e = base; for (const [D, x] of more) e += chanceAt(n, 0, b, D - K) * x; top = Math.max(top, e); }
          }
        }
        return Math.min(1, top);
      };

      // The starts: the round's start (known amounts before x, x, known amounts after), a round-end total (rounds of
      // known amounts only make it the observer's pick), and each chain start (the hidden amounts it used are already
      // in the round, so fewer others are needed; "everyone paid" is then about them too and is left out).
      const kinds = [{ kind: 'start', chance: 1, used: 0, D0: 0, free: false, withPaid: !!paidIn }];
      if (total && total.when === 'round_end' && played > 1) kinds.push({ kind: 'total', chance: least === 0 ? 1 : 1 / span, used: 0, D0: 0, free: true, withPaid: !!paidIn });
      for (const c of chainStarts()) kinds.push({ kind: 'chain', chance: c.chance, used: c.k, D0: c.P, free: false, withPaid: false });
      const hostOf = (kind) => {
        let host = null, hostKey = null;
        for (const [key, r] of best) if (key.startsWith(`${audience}|GF-L`) && r.likely && r.likely.kh === 1 && r.likely.pinned
          && (kind === 'start' ? r.likely.p.start : kind === 'total' ? r.likely.p.total : r.likely.p.chain) && (!host || r.likely.odds > host.odds)) { host = r.likely; hostKey = key; }
        return [host, hostKey];
      };
      let pair = null, startExact = true, uncounted = INF;   // the likeliest joint count (two or three hidden amounts), and whether the start's was exact
      // Rounds one after another with nothing published at a round's end (no total, answer or "everyone paid" there)
      // look like one long round from the start: the goal and the cap are about the running total over every round
      // (round 10: 2 rounds of 3 payers, a goal after every change and a total at the close: 1.98%, one round 0.94%).
      // Such a run is counted while the ways fit (up to RUN hidden amounts).
      // An answer given once comes at the close, the end of the run's last round, so it is counted with the run like a total
      // at the close (round 10's outside review: a cap of 1,000,000 answered once took a LEAK away).
      // A goal or cap answered at round ends is one more answer at the end of each round of the run (round 10, the
      // maintainer's yes: a cap of 42 at round ends took a LEAK of 3.37% away). Only a total at a round's end stops a run:
      // it says what the run was about, and the next round starts from it.
      const runOn = played > 1 && !(total && total.when === 'round_end');
      // A run's known amounts go round by round: each round holds 1 to `room` hidden amounts and up to `per` known
      // ones, kMin actors in all (the last can stop early when nothing is published at the close); every order inside
      // a round. As counts of known amounts in each gap between hidden amounts.
      // Null when a shape needs more known amounts than the work allows (span^J over 20,000) or there are too many.
      const runShapes = (m, closed) => {
        const out = new Map(), cap = Math.floor(Math.log(2e4) / Math.log(Math.max(2, span)));
        // The most known amounts a run of m can hold: the smallest rounds, each with all of them (and a last one cut
        // short when nothing is published at the close). Over the cap, it is not listed only to be thrown away.
        const small = Math.max(1, kMin - per), full = small <= room ? Math.min(played, Math.floor(m / small)) : 0;
        if ((full + (!closed && full < played && m > full * small ? 1 : 0)) * per > cap) return null;
        let over = false;
        const sizes = [], ends = [], knowns = [], perPaid = !!paidIn && !paidIn.per_slot;
        const rec = (left, r, gaps, used) => {
          if (over) return;
          if (left === 0) { const k = `${gaps.join(',')}|${sizes.join(',')}|${ends.join(',')}|${perPaid ? knowns.join(',') : ''}`; if (!out.has(k)) out.set(k, { gaps: [...gaps], sizes: [...sizes], ends: [...ends], knowns: [...knowns] }); if (out.size > 2e4) over = true; return; }
          if (r === played) return;
          for (let h = 1; h <= Math.min(room, left); h++) for (let j = 0; j <= per; j++) {
            const last = h === left;
            if (h + j < kMin && !(last && !closed)) continue;
            if (used + j > cap) { over = true; break; }
            // j known amounts among h hidden ones: how many stand before each of them, and after the last.
            const at = (i, rest, g) => {
              if (i === h) {
                const q = m - left + h;
                g[q] += rest; sizes.push(h); knowns.push(j);
                if (roundB.length && !last) ends[q] = rest;   // this round closes after `rest` known amounts of gap q
                rec(left - h, r + 1, g, used + j);
                if (!last) ends.length = q;
                sizes.pop(); knowns.pop(); g[q] -= rest; return;
              }
              for (let c = 0; c <= rest; c++) { g[m - left + i] += c; at(i + 1, rest - c, g); g[m - left + i] -= c; }
            };
            at(0, j, gaps);
          }
        };
        rec(m, 0, new Array(m + 1).fill(0), 0);
        return over ? null : [...out.values()];
      };
      for (const { kind, chance, used, D0, free, withPaid } of kinds) {
        const run = runOn && kind === 'start' && room >= 1;
        const room1 = (run ? Math.max(room, Math.min(RUN, played * room)) : room) - used, least1 = Math.max(0, least - used), kl1 = withPaid ? 1 : low;
        // A run of r rounds: each holds 1 to `room` hidden amounts and needs kMin actors. Ended by something published at
        // the close (a total, a yes/no, "everyone paid"), it is whole rounds; else it can stop inside its last round.
        const closed = !!total || !!paidIn || endB.length > 0;
        const roundsFor = (m) => { for (let r = Math.ceil(m / room); r <= Math.min(played, m); r++) if (!closed || m >= r * Math.max(1, least)) return r; return 0; };
        // One hidden amount in the round.
        if (least1 <= 1 && (room1 >= 1 || played > 1)) {
          // Not every known amount need be in the round: it needs kMin actors, and known amounts of 1 or more push the
          // running total past a small goal or cap (round 10's outside review: 1 hidden and 1 revealed holder, rounds of
          // 1, a cap of 1 and "everyone paid" once: 2 in 151 with the hidden holder alone). So with an answer at the
          // round's end, the fewest known amounts after x are tried too, and the numbers that bring a base within reach.
          // "Everyone paid" is counted both ways: every known amount 1 or more, so its answer is about x alone; and a known
          // amount of 0, so its "no" says nothing about x and known amounts can be 0.
          let count = 0, countPaid = false;
          const need = Math.max(0, kMin - used - 1);
          // One yes/no per slot (0.2.0's outside review, M1): x's own answer is seen beside known amounts of 0 as well.
          const tryAll = (wide) => { for (const paidToo of withPaid ? (slots1 ? [true] : [true, false]) : [false]) for (const nb of free ? [0] : splits()) {
            // Beside "everyone paid" each known amount the round needs is 1 or more, so none of them can be left out (0.2.0's
            // sweep: 20 known, amounts to 2, a goal of 8 at the round's end said 3 in 3 for 1 in 3, as if 4 of them could act).
            const fewest = Math.min(per - nb, Math.max(0, need - nb)), most = Math.min(per - nb, span + 1);
            const js = new Set(after(nb).map((j) => (paidToo && !slots1 ? Math.max(j, fewest) : j)));
            if (fewest < most && (paidToo || endB.length)) for (const j of [fewest, fewest + 1, ...allB.flatMap((B) => [B - 2, B - 1, B, B - b])]) if (j >= fewest && j < most) js.add(j);
            for (const j of js) { const c = count1(free ? 0 : D0 + nb * (paidToo && !slots1 ? 1 : low), free ? INF : D0 + nb * b, j, paidToo, true, wide); if (c > count) { count = c; countPaid = paidToo; } if (wide && (wideWork > wide || count >= most)) return; }
          } };
          const most = most1(withPaid, free), short = () => (count / span) * chance < LIKELY && (most / span) * chance >= LIKELY;
          tryAll(0);
          if (allB.length > 1 && count < most) { wideWork = 0; tryAll(short() ? WIDE : WIDE / 20); }
          if (!total && allB.length > 1 && short()) oneShort = true;   // the search can be low, and this is not ruled out: said so (GF-L18)
          if (count > 1) {   // one value is what the windows already count
            const cond = Math.min(1, count / span), odds = cond * chance;
            const [host, hostKey] = hostOf(kind);
            if (host && odds > host.odds) {
              best.get(hostKey).likely = { ...host, odds, cond: kind === 'start' ? odds : cond, steps: count, stepsPaid: countPaid };
              st.odds = Math.max(st.odds, odds);
              st.cond = Math.max(st.cond, kind === 'start' ? odds : cond);
            }
          }
        }
        // A round after a round-end total whatever its size: known amounts of 1 in a row after one of its hidden amounts.
        const line = free && least > 0 && per && oftenB.length && room >= 2 ? runLine() : null;
        if (line) { const odds = afterTotal([line]); if (odds > 0 && (!pair || odds > pair.odds)) pair = { kind, m: Math.max(2, least), odds, across: false, cond: Math.min(1, Math.max(...line.more.map(([, x]) => x))), exact: false, part: true }; }
        // Two or more, while every way they can fall can be tried (a round of four hidden amounts, too: round 10, after
        // the review's sweep). A round larger than that is not counted, and the bound below decides.
        for (let m = Math.max(2, least1); m <= room1; m++) {
          const nr = m > room ? roundsFor(m) : 1;
          if (!nr) continue;
          // Up to 30 million ways, whatever the number of amounts (round 10, the maintainer's yes: five or more had stopped
          // at a million, so two rounds of 3 payers were counted only up to amounts.max 9; now 16). Above, the bound
          // decides for a round; a run over more than one round is left: a known limit, not a bound (the bound there says
          // LEAK for nearly every goal after every change).
          if ((m <= room && m > MOST) || span ** m > BUDGET) { if (kind === 'start' && m <= room) { startExact = false; uncounted = Math.min(uncounted, m); } if (run) lost = Math.min(lost, m); if (kind === 'total') laterShort = Math.min(laterShort, m); break; }
          // Known amounts the run needs: a round's kMin actors less its hidden ones, for each whole round (the fewest).
          const Jmin = nr === 1 ? Math.max(0, kMin - used - m) : Math.max(0, closed ? nr * kMin - m : (nr - 1) * kMin - (m - 1)), Jmax = nr * per;
          if (Jmin > Jmax) continue;
          // After a round-end total the observer picks the start: every one that can put a cut in reach (`all`), or the
          // ones that put a base at an edge of a partial sum (`few`).
          let Dn = 1, all = () => [D0], few = [D0];
          if (free && allB.length) {
            const lo = Math.max(0, Math.min(...allB) - m * b - Jmax * b - 1), hi = Math.max(...allB);
            Dn = hi - lo + 2;   // and one past the bases: no cut in reach
            all = () => Array.from({ length: Dn }, (_, i) => lo + i);
            const s = new Set([0]);
            for (const B of allB) for (let i = 0; i <= m; i++) for (const d of [-1, 0, 1, 2]) if (B - i * b - d >= 0) s.add(B - i * b - d);
            few = [...s];
          }
          let r = m > room ? runJoint(m, D0) : joint(m, Dn, all, few, Jmin, Jmax, withPaid, free && least > 0), across = m > room;
          if (!r) { lost = Math.min(lost, m); break; }   // a run past what can be counted: said so (GF-L18)
          if (r.none) continue;
          // The same number of hidden amounts over more rounds: more known amounts among them, and more round ends.
          const longer = run && m <= Math.min(room, RUN) ? runJoint(m, D0) : NONE;
          if (!longer) lost = Math.min(lost, m);
          if (run && m < lost) counted = m;
          if (run) (st.runs ??= []).push([m, Math.max(r.fig, longer ? longer.fig : 0)]);   // for the self-test, with the bound below
          if (longer && longer.fig > r.fig) { r = { ...r, fig: longer.fig }; across = true; }
          // After a round-end total that hidden amounts went into, the start is not the observer's pick: it is their
          // known sum K plus the hidden amounts of the rounds before, spread evenly.
          const spread = free && least > 0 && r.plans ? afterTotal(linesOf(r.plans)) : null;
          // Known amounts 1 at a time after the first hidden amount, before the next one: its own run of cuts.
          let steps1 = 0;
          for (const nb of free ? [0] : splits()) for (const j of after(nb)) steps1 = Math.max(steps1, count1(free ? 0 : D0 + nb * kl1, free ? INF : D0 + nb * b, j, false, false));
          const fig = Math.max(r.fig, steps1 > 1 ? steps1 / span : 0);
          if (kind === 'start' && !r.exhaustive) { startExact = false; uncounted = Math.min(uncounted, m); }   // the bound is then about the fewest amounts not counted in full
          if (kind === 'start' && r.exhaustive) st.joint = Math.max(st.joint || 0, r.fig);   // the exact count, for the self-test
          const odds = spread !== null ? spread : Math.min(1, fig) * chance;   // the spread tried every placement, the run of known amounts too
          if (fig > 0 && (!pair || odds > pair.odds)) pair = { kind, m, odds, across, cond: kind === 'start' ? odds : Math.min(1, fig), exact: r.exhaustive && fig === r.fig, part: !r.exhaustive };
        }
        if (run && room1 < played * room) lost = Math.min(lost, room1 + 1);
      }
      if (room >= 2) {
        const Jmax = per;
        st.bound = upper(Jmax, Math.max(2, least));   // for every round size; the self-test checks it is never below the exact count
        // What decides: the bound for the round sizes the count did not reach (with no answer inside the round, the
        // fewest of them gives the highest).
        const ub = upper(Jmax, Number.isFinite(uncounted) ? uncounted : Math.max(2, least));
        const reach = (B) => B >= (Jmax + room) * low + 1 && B <= (Jmax + room) * b + 1;
        if (!startExact && (!pair || pair.odds < LIKELY) && ub >= LIKELY && (oftenB.some(reach) || endB.some(reach) || paidIn)) pair = { kind: 'start', m: Math.max(2, least), odds: ub, cond: ub, exact: false, bound: true };
      }
      if (pair && pair.odds > st.odds) {
        // Carried by the likeliest one-value finding of its start with one hidden amount, as GF-59's count is; else a
        // finding of its own (GF-L13 kind `round`), when it is likely.
        const [host, hostKey] = hostOf(pair.kind);
        const extra = { odds: pair.odds, cond: pair.cond, steps: pair.odds * span, joint: pair.m, bound: !!pair.bound, across: !!pair.across, part: !!pair.part };
        if (host) best.get(hostKey).likely = { ...host, ...extra };
        else if (pair.odds >= LIKELY) {
          // About the fact that answers inside the round, else "everyone paid", else a goal or cap at the close, else the
          // total (round 10: a goal answered once was called "total" in a design with no total).
          const about = (often[0] && often[0].fact) || (paidIn ? 'everyone_paid' : (valued[0] && valued[0].fact) || 'total');
          const w = { win: 'round', start: pair.kind, audience, kh: pair.m, a: low, K: 0, lo: 0, hi: 0, value: 0, pinned: true, ...extra,
            knows: { revealed: revealed > 0, own: !!own }, p: START, q: { said: {} } };
          best.set(`${audience}|GF-L13|round|${about}`, { tight: w, likely: w });
        }
        st.odds = Math.max(st.odds, pair.odds);
        st.cond = Math.max(st.cond, pair.cond);
      }
      // What was not counted, where a LEAK could be (GF-L18): the figures above say nothing about it. A longer run can
      // add what is bounded here to what was counted, so the two together must stay under the line.
      const sofar = st.odds < LIKELY ? st.odds : 0;
      st.runBound = runUpper;
      if (Number.isFinite(lost) && sofar + runUpper(counted) >= LIKELY) st.lost = counted;
      if (oneShort && st.odds < LIKELY) st.oneShort = true;
      if (Number.isFinite(laterShort) && sofar + laterUpper() >= LIKELY) st.laterShort = true;
    }
  }
  // With removes the sums are over net changes, and "paid" is about the add alone: a yes says every add is 1 or
  // more, and a no with one hidden actor behind it (alone, or with one member) says that actor's add is 0.
  if (paid && removes) {
    const no = (own) => ({ win: 'close', audience: own ? 'member' : 'anyone', kh: 1, a: 0, K: 0, lo: 0, hi: 0, value: 0, pinned: true, odds: 1 / (M + 1), cond: 1 / (M + 1), no: true, knows: { revealed: revealed > 0, own }, p: START, q: { said: {} } });
    const yes = { win: 'close', audience: 'anyone', kh: Math.max(1, kMin - revealed), a: 0, K: 0, lo: 1, hi: M, value: 1, pinned: M === 1, odds: M === 1 ? 1 / 2 ** Math.max(1, kMin - revealed) : 0, cond: M === 1 ? 1 / 2 ** Math.max(1, kMin - revealed) : 0, addOnly: true, knows: {}, p: START, q: { said: {} } };
    const alone = Math.max(1, kMin - revealed) === 1, withMember = hidden >= 2 && Math.max(1, kMin - revealed - 1) === 1;
    best.set('anyone|GF-L09|floor|', { tight: yes, likely: alone ? no(false) : yes.pinned ? yes : undefined });
    if (!alone && withMember) best.set('member|GF-L09|floor|', { tight: no(true), likely: no(true) });
  }
  // M3 (round 9): with "per_slot" each slot is one actor alone behind its answer, so a slot's "not paid" is an exact
  // 0 (of the add, with removes). Every hidden holder gets an answer: 1 − (1 − 1/(max + 1))^n that some one of n does.
  if (paid && paid.per_slot) for (const [audience, n] of [['anyone', hidden], ['member', hidden - 1]]) {
    if (n < 1) continue;
    const odds = 1 - (1 - 1 / (M + 1)) ** n;
    const w = { win: 'close', audience, kh: 1, a: 0, K: 0, lo: 0, hi: 0, value: 0, pinned: true, odds, cond: odds, no: true, alone: true, slot: n, knows: { revealed: false, own: audience === 'member' }, p: START, q: { said: {} } };
    const key = `${audience}|GF-L09|floor|`, cur = best.get(key) || {};
    if (!cur.likely || odds > cur.likely.odds) cur.likely = w;
    if (!cur.tight) cur.tight = w;
    best.set(key, cur);
    const st = stats.get(audience);
    if (st) { st.odds = Math.max(st.odds, odds); st.cond = Math.max(st.cond, odds); }
  }
  return { best, stats };
}

// ── findings ──────────────────────────────────────────────────────────────────
const F = (code, severity, what, why, fix, extra = {}) => ({ code, severity, what, why, fix, ...extra });
// A count past 2^53 is not a whole number a double can hold; over many rounds a window's count can get there (L4).
const num = (n) => (Number.isSafeInteger(n) ? String(n) : 'more than 2^53');
const plural = (n, w) => `${num(n)} ${w}${n === 1 ? '' : 's'}`;
// Right at the 1-in-100 line a third digit shows which side a figure is on ("1.01%", not "1.0%").
// Near the 1-in-100 line a figure keeps the side it is on: "1.01" above it, "0.9999" below (never "1.0" for a NARROWS).
export const percent = (odds) => (odds >= 0.1 ? String(Math.round(odds * 100)) : odds >= 0.01 ? ((odds * 100).toFixed(1) === '1.0' ? (odds * 100).toPrecision(3) : (odds * 100).toFixed(1))
  : (odds * 100).toPrecision(2) === '1.0' ? String(Math.floor(odds * 1e6) / 1e4) : (odds * 100).toPrecision(2));
/** The situation a finding shows: the likeliest case that leaves one value when that is likely, else the tightest. */
// M2 (round 10): also when the model counted more than one value inside a round (GF-59, GF-63), so a NARROWS
// shows the figure the model worked out and says how, not the tightest window's own figure.
const shown = (r) => (r && r.likely && (r.likely.odds >= LIKELY || r.likely.steps > 1 || r.likely.joint) ? r.likely : r && r.tight);
const leaks = (r) => !!(r && r.likely && r.likely.odds >= LIKELY);

/** Is the turn of this yes/no likely to be an exact amount? `key`: "turn" for the change where its answer changes,
 *  "turnround" for the round where it does (a fact published at round end). */
export function turnLeak(model, name, key = 'turn') {
  for (const audience of ['anyone', 'member']) for (const side of ['floor', 'ceiling']) { const r = model.best.get(`${audience}|${key}|${side}|${name}`); if (leaks(r)) return r.likely; }
  return null;
}

/** The goal and cap facts whose answers can be walked up to over many rounds (H1, round 9): rounds, adds only, no
 *  running total published, a value that can still turn, and an answer after every change or at every round's end
 *  (a fact asked a few times, `asks` above 1, has too few answers to walk a total up one step at a time). Whether an observer can walk it is decided per audience in boundsFindings. */
export function manyRounds(s) {
  if (!s.rounds || s.operations.includes('remove')) return [];
  if (s.public.some((f) => f.fact === 'total' && f.when !== 'once')) return [];
  return s.public.filter((f) => YES_NO.includes(f.fact) && f.value !== undefined && f.goal_set === 'before'
    && (f.fact === 'at_most_cap' || f.value >= 1) && (f.when === 'every_change' || f.when === 'round_end'));
}

/** Is a goal or cap answered more than once? Only then can a fix be to answer it once. */
const repeated = (s) => s.public.some((f) => YES_NO.includes(f.fact) && f.value !== undefined && (f.when !== 'once' || f.asks > 1));

/** How often one hidden amount, spread evenly, is under the goal (or up to the cap) that known amounts walk up to (GF-60). */
const sumShare = (f, M) => Math.min(1, (f.fact === 'at_least_goal' ? f.value : f.value + 1) / (M + 1));

/**
 * Who can find one hidden amount by waiting (GF-L18, `known_rounds`): it acts, then known amounts alone bring the total
 * up 1 at a time, each followed by an answer, until the answer turns. n answers find at most n values of it, and none
 * from the goal (or the cap + 1) up. Not said where that is rarer than a LEAK, or where one hidden holder is all there
 * is and GF-60 calls it a LEAK. A total at a round's end gives a lone amount away by itself (GF-L03).
 */
export function waiters(s) {
  const { M, revealed, hidden, kMin } = shape(s), found = new Set();
  if (s.operations.includes('remove') || s.public.some((f) => f.fact === 'total' && f.when !== 'once')) return found;
  const asked = s.public.filter((f) => YES_NO.includes(f.fact) && f.value !== undefined && f.goal_set === 'before').map((f) => {
    const edge = f.fact === 'at_least_goal' ? f.value : f.value + 1;
    return { again: f.when !== 'once' || f.asks > 1, n: Math.min(edge, M + 1, f.when === 'once' ? f.asks || 1 : Infinity) };
  });
  const zero = s.public.some((f) => f.fact === 'everyone_paid') ? 1 : 0;   // its "no" finds the 0
  if (!asked.some((x) => x.again) || asked.reduce((t, x) => t + x.n, zero) / (M + 1) < LIKELY) return found;
  // GF-60's LEAK speaks for one hidden holder; its NARROWS doesn't: it is about one fact, and here they add up (0.2.0's
  // outside review: a cap of 4 at every change and a goal once find 6 in 551 = 1.09%, and nothing was said).
  const told = (known) => manyRounds(s).some((f) => known >= (f.when === 'every_change' ? 1 : kMin) && sumShare(f, M) >= LIKELY);
  for (const [who, known, left] of [['anyone', revealed, hidden], ['member', revealed + 1, hidden - 1]]) if (known >= Math.max(1, kMin) && left >= 1 && !(left === 1 && told(known))) found.add(who);
  return found;
}

/** GF-L13 (what a goal's or cap's yes/no says about one amount) and GF-L09 `floor` (what "everyone paid" says). */
export function boundsFindings(s, model = boundsModel(s)) {
  const { M, removes, low, span } = shape(s), u = s.unit, out = [];
  const pick = (audience, rule, side, about) => model.best.get(`${audience}|${rule}|${side}|${about || ''}`);
  const noun = removes ? 'net change' : 'amount';
  // Known adds stepping the total up to the answer one at a time (H1, round 9): several values of one hidden amount
  // each leave it at one value.
  const others = (n) => (n === 1 ? `the other hidden ${noun}` : `the other ${n} hidden ${noun}s`);
  const steps = (w) => (w.joint ? ` Later answers and totals ${w.across ? 'in the round and the rounds after it, with the other hidden amounts as they fall' : `in the round, with ${others(w.joint - 1)} as ${w.joint === 2 ? 'it falls' : 'they fall'}`}, can leave it one value too; ${w.bound ? 'that is bounded, not counted (GF-63)' : w.part ? 'that is counted for the likeliest places of the known amounts among them, not for every one, so the figure can be low (GF-63)' : 'every way they can fall is counted (GF-63)'}.`
    : !(w.steps > 1) ? ''
    : Number.isInteger(w.steps) ? ` Known ${removes ? 'changes' : 'amounts'} can come one at a time, each followed by an answer${w.stepsPaid ? ', and "everyone paid" is one more answer' : ''}, so ${w.steps} different values of one hidden ${noun} each leave it at one value, not 1.`
      : ` Later answers and totals in the round can leave it one value too, with the other hidden ${noun} behind them as it falls; all of them are counted.`);
  const ways = (w) => { const n = w.odds * span ** w.kh; return Math.abs(n - Math.round(n)) < 1e-6 && n >= 1 ? ` (${Math.round(n)} in ${span}${w.kh > 1 ? ` to the power ${w.kh}` : ''})` : ''; };
  const chance = (w) => (!w.pinned ? '' : w.bound ? `${steps(w)} ${bounded(w)}` : w.odds >= LIKELY
    ? `${steps(w)} With ${removes ? 'net changes' : 'amounts'} from ${low} to ${M} spread evenly that is likely: about ${percent(w.odds)}% of the times ${plural(w.kh, `hidden ${noun}`)} stand${w.kh === 1 ? 's' : ''} there${ways(w)}.`
    : `${steps(w)} Rare with ${removes ? 'net changes' : 'amounts'} from ${low} to ${M} (about ${percent(w.odds)}% if they are spread evenly), but certain when it happens.`);
  // GF-63: above what can be counted, a bound that can only be high decides; it is said so.
  const bounded = (w) => `Every way the hidden ${noun}s can fall is too many to count here (${noun}s from ${low} to ${M}), so ground-fault uses a bound that can only be high: at most about ${percent(w.odds)}% before any call. That is 1 in 100 or more, so it is reported as a LEAK; the true chance can be lower.`;
  // What the observer already knew, and at what value the bound is at its tightest.
  const knownParts = (w) => [w.p.total && 'the last round-end total', w.knows.revealed && 'the revealed amounts behind the answer', w.knows.own && (removes ? 'the member\'s own net change' : 'the member\'s own amounts')].filter(Boolean);
  const later = (w) => -w.K;   // with a total published after the window: that total, less what the observer already knew
  const known = (w) => {
    if (w.q.total) return later(w) < 0 ? ', for some totals published later' : `, when the total published later is ${later(w)}${w.knows.revealed || w.knows.own ? ' more than the amounts already known' : ''}`;
    const parts = knownParts(w);
    return !parts.length ? '' : parts.length === 1 && (w.p.total || (w.knows.own && removes)) ? `, when ${parts[0]} is ${w.K}` : `, when ${parts.join(' and ')} add up to ${w.K}`;
  };
  const said = (e) => Object.values(e.said || {}).map((v) => `"${v}"`).join(' and ');
  const where = (w) => (w.p.start ? 'behind one answer' : w.p.total ? 'between a round-end total anyone can read and the next answer'
    : w.q.total ? `between an answer of ${said(w.p)} and a total published later` : `between an answer of ${said(w.p)} and a later ${said(w.q)}`);
  const beside = (w) => `${w.knows.revealed ? ', beside revealed ones' : ''}${w.knows.own ? ', beside the member\'s own' : ''}`;
  const who = (w) => `${w.knows.own ? 'other ' : ''}hidden `;
  const place = (w) => (w.p.start ? 'behind it' : 'in between');
  const amount = (how, v) => `is ${how} ${qty(v, u)}`;
  // "Together they add up to at least X" (or at most), spelled out from the two ends of the window.
  const together = (w, side) => {
    const least = side === 'floor';
    if (w.q.total) {
      const x = least ? later(w) - w.p.U : later(w) - w.p.L;
      return [x, later(w) < 0 ? `The total was ${least ? `${w.p.U} or less` : `${w.p.L} or more`} at that answer; for the right total published later, together they add up to at ${least ? 'least' : 'most'} ${x}`
        : `The total was ${least ? `${w.p.U} or less` : `${w.p.L} or more`} at that answer, so together they add up to at ${least ? 'least' : 'most'} ${later(w)} − ${least ? w.p.U : w.p.L} = ${x}`];
    }
    const bound = least ? w.L : w.H, x = bound - w.K;
    const moved = w.p.start || w.p.total ? '' : `The total went from ${least ? `${w.p.U} or less` : `${w.p.L} or more`} to ${least ? `${w.q.L} or more` : `${w.q.U} or less`}, so `;
    return [x, `${moved}${moved ? 't' : 'T'}ogether they add up to at ${least ? 'least' : 'most'} ${bound}${w.K > 0 ? ` − ${w.K} = ${x}` : w.K < 0 ? ` + ${-w.K} = ${x}` : ''}`];
  };
  for (const about of YES_NO) {
    const goal = about === 'at_least_goal', word = goal ? 'goal' : 'cap';
    for (const side of ['floor', 'ceiling']) {
      const any = pick('anyone', 'GF-L13', side, about), mem = pick('member', 'GF-L13', side, about);
      const list = [any && [any, side], mem && (!any || (leaks(mem) && !leaks(any))) && [mem, `member_${side}`]].filter(Boolean);
      for (const [r, variant] of list) {
        const w = shown(r), leak = leaks(r);
        // The answer of this fact that the bound comes from: at the later moment, or (with a total published after
        // it) at the earlier one.
        const answer = (w.q.said && w.q.said[about]) || (w.p.said && w.p.said[about]);
        const before = !w.p.start && !w.p.total && !w.q.total ? ` after an earlier ${said(w.p)}` : w.q.total ? ', followed by a total published later,' : '';
        const lead = `${w.knows.own ? 'To a member who knows their own amounts, a' : 'A'}${/^[aeiou]/.test(answer) ? 'n' : ''} "${answer}" answer${before}`;
        const [x, sentence] = together(w, side);
        const others = (per) => (w.kh > 1 && per ? ` ${per < 0 ? '+' : '−'} ${num(w.kh - 1)} × ${Math.abs(per)}` : '');
        const each = w.kh === 1 ? 'it is' : 'each is';
        const also = w.paidYes ? ' "Everyone paid" said yes, so each of them is 1 or more.' : '';
        const fix = w.p.total || w.q.total ? `Publish the ${word}'s yes/no and the total at the same moments ("when"), so neither is compared with the other; or accept it.`
          : !w.p.start ? `Publish the ${word}'s yes/no once at the close ("when": "once"); or accept it.`
            : (() => {   // more actors in a round help only while there are more hidden holders to put behind the answer
              const more = shape(s).hidden - (w.knows.own ? 1 : 0) > w.kh, ways = [more && 'raise rounds.min_per_round so more hidden amounts stand behind each answer', w.knows.revealed && 'reveal fewer amounts', `move the ${word}`].filter(Boolean);
              const text = ways.length < 2 ? ways[0] : `${ways.slice(0, -1).join(', ')}, or ${ways[ways.length - 1]}`;
              return `${text[0].toUpperCase()}${text.slice(1)}; then run again. Or accept it.`;
            })();
        if (side === 'floor') out.push(F('GF-L13', leak ? 'leak' : 'narrows',
          `${lead} says each ${who(w)}${noun} ${place(w)} ${w.pinned ? `${amount('exactly', w.lo)}${w.lo === M ? ', the most it can be' : ''}` : amount('at least', w.lo)}${known(w)}.`,
          `${plural(w.kh, `hidden ${noun}`)} can stand ${where(w)}${beside(w)}, each at most ${M}. ${sentence}, so ${each} at least ${x}${others(M)}${w.kh > 1 ? ` = ${w.lo}` : ''}.${also}${chance(w)}`,
          fix, { variant, about }));
        else out.push(F('GF-L13', leak ? 'leak' : 'narrows',
          `${lead} says ${w.pinned && w.lo === 0 ? `every ${who(w)}${noun} ${place(w)} is 0` : `each ${who(w)}${noun} ${place(w)} ${w.pinned ? amount('exactly', w.lo) : amount('at most', w.hi)}`}${known(w)}.`,
          `${plural(w.kh, `hidden ${noun}`)} can stand ${where(w)}${beside(w)}. ${sentence}, so ${each} at most ${x}${others(w.a)}${w.kh > 1 && w.a ? ` = ${w.hi}` : ''}${low < 0 ? ` (the others can be as low as −${M} each)` : ''}.${also}${chance(w)}`,
          fix, { variant, about }));
      }
    }
  }
  // A chain (round 9: "never silent"): a rare earlier answer leaves the running total at one value inside a
  // round, and a later answer then pins what follows. Likely once the chain has started, so it is named; LEAK or
  // NARROWS goes by the chance before any call, like every other finding.
  {
    const named = (r) => r && r.likely && r.likely.cond >= LIKELY;
    const abouts = [...new Set([...model.best.keys()].filter((k) => /^(anyone|member)\|GF-L13\|chain\|/.test(k)).map((k) => k.split('|')[3]))].sort();
    for (const about of abouts) for (const [r, variant] of [[pick('anyone', 'GF-L13', 'chain', about), 'chain'], [pick('member', 'GF-L13', 'chain', about), 'member_chain']]) {
      if (!named(r) || (variant === 'member_chain' && named(pick('anyone', 'GF-L13', 'chain', about)))) continue;
      const w = r.likely, leak = w.odds >= LIKELY;
      const totalWord = (s.public.find((f) => f.fact === 'total') || {}).when === 'round_end' ? 'the round-end total' : 'the published total';
      const answer = about === 'total' ? totalWord : about === 'everyone_paid' ? 'the "everyone paid" answer' : ((x) => `${/^[aeiou]/.test(x) ? 'an' : 'a'} "${x}" answer`)((w.q.said || {})[about] || Object.values(w.q.said || {})[0] || 'later');
      const next = w.q.total ? totalWord : w.win === 'chain-close' ? 'the last answer of the round' : 'the next answer';
      out.push(F('GF-L13', leak ? 'leak' : 'narrows',
        `${w.knows.own ? 'To a member who knows their own amounts, once' : 'Once'} an earlier answer has left the running total at one value inside a round, ${answer} says each ${who(w)}${noun} that came after it is exactly ${qty(w.lo, u)}.`,
        `The total becomes known at ${w.p.P} after ${plural(w.p.k, `hidden ${noun}`)}${w.p.k > shape(s).hidden - (w.knows.own ? 1 : 0) ? ' over more than one round' : ' of a round'}: ${w.p.chance >= LIKELY ? '' : 'rare, '}about ${percent(w.p.chance)}% before any call. ${plural(w.kh, `hidden ${noun}`)} can then stand before ${next}${beside(w)}, and ${w.kh === 1 ? 'it is' : 'each is'} left at one value about ${percent(w.cond)}% of the times once the total is known.${steps(w)} Before any call that is about ${percent(w.odds)}%${leak ? '' : ', under 1 in 100, so it is not a LEAK'}; but certain once it happens.`,
        'Publish the yes/no once at the close ("when": "once") or at round ends, so no answer pins the running total inside a round; or accept it.',
        { variant, about }));
    }
  }
  // H1 over many rounds (round 9, the maintainer's rule): known amounts can bring the total up 1 at a time, each followed by an
  // answer, for as many rounds as it takes; where the answer turns, the hidden amounts add up to exactly the goal (or
  // the cap + 1) less the known ones. LEAK when one hidden holder is all that is hidden from the observer; else
  // NARROWS, "the hidden sum can be found". A rule of the model: the brute force plays 3 rounds at most.
  // GF-63 (round 10): answers inside one round, taken together, leave one of two or three hidden amounts at one value
  // when no one answer does (GF-L13 kinds `round` and `member_round`). Shown only when that is likely and no
  // finding with one hidden amount carries it; a member's only when anyone's is not shown.
  {
    const abouts = [...new Set([...model.best.keys()].filter((k) => /^(anyone|member)\|GF-L13\|round\|/.test(k)).map((k) => k.split('|')[3]))].sort();
    const named = (f) => ({ at_least_goal: 'the goal\'s yes/no', at_most_cap: 'the cap\'s yes/no' }[f.fact]);
    const whenWord = (f) => (f.when === 'every_change' || f.asks > 1 ? 'after every change' : f.when === 'round_end' ? 'at the round\'s end' : 'at the close');
    const parts = [...s.public.filter((f) => named(f) && f.value !== undefined).map((f) => `${named(f)} ${whenWord(f)}`),
      ...s.public.filter((f) => f.fact === 'everyone_paid').map(() => '"everyone paid"'),
      ...s.public.filter((f) => f.fact === 'total' && f.when !== 'every_change').map((f) => (f.when === 'round_end' ? 'the round-end total' : 'the total at the close'))];
    const hows = [s.public.some((f) => named(f) && f.value !== undefined && whenWord(f) === 'after every change') && 'each answer after a change says which side of the goal or cap the sum so far is on',
      s.public.some((f) => f.fact === 'everyone_paid') && 'a paid "no" says one of them is 0',
      s.public.some((f) => f.fact === 'total' && f.when !== 'every_change') && 'a total gives their sum'].filter(Boolean);
    const how = hows.length < 2 ? hows.join('') : `${hows.slice(0, -1).join('; ')}; and ${hows[hows.length - 1]}`;
    const list = parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
    for (const about of abouts) for (const [r, variant] of [[pick('anyone', 'GF-L13', 'round', about), 'round'], [pick('member', 'GF-L13', 'round', about), 'member_round']]) {
      if (!leaks(r) || (variant === 'member_round' && leaks(pick('anyone', 'GF-L13', 'round', about)))) continue;
      const w = r.likely, m = w.kh, n = w.odds * span ** m;
      const count = !w.bound && w.start === 'start' && Math.abs(n - Math.round(n)) < 1e-6 ? ` (${num(Math.round(n))} in ${num(span ** m)})` : '';
      out.push(F('GF-L13', 'leak',
        `${w.knows.own ? `To a member who knows their own amounts, ${list}` : `${list[0].toUpperCase()}${list.slice(1)}`} together can leave one of ${w.across ? 'the' : m} ${w.knows.own ? 'other ' : ''}hidden ${noun}s ${w.across ? 'of rounds that follow one another' : 'in a round'} at one value, in ${u}.`,
        w.across ? `The goal and the cap are about the running total over every round, and no total is published at a round's end, so the hidden ${noun}s of rounds that follow one another are one run from the start${beside(w)}. No one answer on its own leaves one of them at one value as often, but the answers together can${how ? ` (${how})` : ''}. ${w.bound ? bounded(w) : `Counted over every way they can fall, from ${low} to ${M} each, one of them is left at one value about ${percent(w.odds)}% of the times before any call; that is likely.`}` :
        `${plural(m, `${w.knows.own ? 'other ' : ''}hidden ${noun}`)} can share a round${w.start === 'total' ? ' that starts after a published total' : w.start === 'chain' ? ' after an answer that left the running total at one value' : ''}${beside(w)}. No one answer on its own leaves one of them at one value as often, but the round's answers together can${how ? ` (${how})` : ''}. ${w.bound ? bounded(w) : `Counted over every way the ${m} ${noun}s can fall, from ${low} to ${M} each, one of them is left at one value about ${percent(w.odds)}% of the times before any call${count}; that is likely.`}`,
        repeated(s) ? 'Publish the yes/no once at the close ("when": "once"), so no answer inside a round can be joined with the others; or accept it.' : 'Publish fewer of these facts; or accept it.',
        { variant, about }));
    }
  }
  const alone = waiters(s);   // who can wait through rounds of known amounts alone, which are never counted (GF-L18)
  for (const f of manyRounds(s)) {
    const goal = f.fact === 'at_least_goal', word = goal ? 'goal' : 'cap', edge = goal ? f.value : f.value + 1;
    const { M, revealed, hidden, kMin } = shape(s);
    const each = f.when === 'every_change';
    const views = [['anyone', revealed >= (each ? 1 : kMin), hidden], ['member', revealed + 1 >= (each ? 1 : kMin), hidden - 1]];
    let shownAny = null;
    for (const [audience, can, left] of views) {
      if (!can || left < 1) continue;
      // Only what stays under `edge` is found: an amount of `edge` or more turns the answer by itself (0.2.0's fresh-agent
      // run: a cap of 0 finds a 0 and nothing else, 1 in 151 at amounts to 150, and was called a LEAK).
      const part = edge <= M, share = sumShare(f, M), leak = left === 1 && share >= LIKELY, under = edge === 1 ? '0' : `under ${num(edge)}`;
      if (audience === 'member' && shownAny && (shownAny === 'leak' || !leak)) continue;
      if (audience === 'anyone') shownAny = leak ? 'leak' : 'narrows';
      const own = audience === 'member', who = own ? 'a member who knows their own amounts' : 'anyone';
      const known = own ? (revealed ? 'the member\'s own and the revealed amounts' : 'the member\'s own amounts') : 'the revealed amounts';
      const turn = goal ? '"not met" turns to "met"' : '"under the cap" turns to "over the cap"';
      out.push(F('GF-L13', leak ? 'leak' : 'narrows',
        left === 1 ? `Over many rounds, ${who} can find the one ${own ? 'other ' : ''}hidden holder's amount from the ${word}'s yes/no${part ? ` when it is ${under}` : ''}: known amounts can bring the total up 1 at a time, and the change where the answer turns gives it exactly.`
          : `Over many rounds, ${who} can find the sum of the ${plural(left, `${own ? 'other ' : ''}hidden holder`)}' amounts from the ${word}'s yes/no${part ? ` when it is ${under}` : ''}: known amounts can bring the total up 1 at a time, and the change where the answer turns gives that sum exactly.`,
        `The yes/no is ${each ? 'answered after every change' : `answered at every round's end, and a round of ${kMin} known actor${kMin === 1 ? '' : 's'} is allowed`}. ${known[0].toUpperCase()}${known.slice(1)} can come in steps of 1, each followed by an answer, over as many rounds as it takes; when ${turn}, the hidden amounts add up to exactly ${edge} less the known amounts. ${part ? `Hidden amounts of ${num(edge)} or more turn the answer by themselves and are not found this way${left === 1 ? `; one amount from 0 to ${num(M)}, spread evenly, is ${under} about ${percent(share)}% of the times` : ''}. ` : ''}${left === 1 ? `All but one holder's amounts are known to ${own ? 'that member' : 'anyone'}, so that sum is the one hidden holder's: their amount, or their amounts together over the rounds they took part in.` : `${plural(left, 'hidden holder')} share that sum, so it gives away no one amount on its own${alone.size ? ` (unless only one of them has acted by then: ${alone.has('anyone') ? '' : 'for a member who knows their own amounts, '}rounds of known amounts alone are allowed here, and how often that leaves one amount is not counted, GF-L18)` : ''}; the sum itself is found.`} This is a rule, not a count: the brute force behind ground-fault plays 3 rounds at most.`,
        `Publish the ${word}'s yes/no once at the close ("when": "once"), so the total can't be walked up to it; ${left === 1 ? 'or keep more than one holder hidden from every observer; ' : ''}or accept it.`,
        { variant: own ? 'member_sum' : 'sum', about: f.fact }));
    }
  }
  // GF-L18: what was too much to count, said as a finding of its own, so that no result reads as clean without it.
  const valued = s.public.some((f) => YES_NO.includes(f.fact) && f.value !== undefined);
  if (alone.size) {
    out.push(F('GF-L18', 'limit',
      `NOT CHECKED: what ${alone.has('anyone') ? 'anyone' : 'a member who knows their own amounts'} can find by waiting while only known amounts are added. How often that gives away one hidden amount is not counted, so a LEAK can be here that this report does not show.`,
      `When one hidden amount has been added and the ${s.rounds ? 'rounds' : 'calls'} after it hold only known amounts, each followed by an answer, those can bring the total up to the goal or cap 1 at a time, and the change where the answer turns gives that amount exactly. It needs every other hidden holder to wait, over as many ${s.rounds ? 'rounds' : 'calls'} as it takes.`,
      `Publish the goal's or cap's yes/no once at the close ("when": "once", "asks": 1); ${s.rounds ? 'or raise rounds.min_per_round' : 'or use rounds, with a min_per_round high enough'} so that known holders can't fill a round alone; or accept it, saying how you checked it yourself.`,
      { variant: 'known_rounds' }));
  }
  const oneShort = ['anyone', 'member'].filter((a) => model.stats.get(a) && model.stats.get(a).oneShort);
  if (oneShort.length) out.push(F('GF-L18', 'limit',
    `NOT FULLY CHECKED: what the goal's and the cap's answers together can show ${oneShort.length === 2 ? 'anyone, or a member who knows their own amounts,' : oneShort[0] === 'anyone' ? 'anyone' : 'a member who knows their own amounts'} about one hidden amount beside known ones. A LEAK can be here that this report does not show.`,
    'Known amounts can be put in many orders and sizes after one hidden amount, and each answer that follows can tell some of its values from the others. Only the likeliest orders were tried. The figures above for one hidden amount can be low, and the number of answers alone does not rule out one amount being left at one value 1 time in 100 or more.',
    `Publish ${repeated(s) ? `the goal's and the cap's yes/no once at the close ("when": "once"); or publish ` : ''}only one of them; or reveal fewer amounts; then run it again. Or accept it, saying how you checked it yourself.`,
    { variant: 'two_answers' }));
  for (const [variant, flag] of [['run', 'lost'], ['after_total', 'laterShort']]) {
    const hit = ['anyone', 'member'].filter((a) => model.stats.get(a) && model.stats.get(a)[flag]);
    if (!hit.length) continue;
    const to = hit.length === 2 ? 'anyone, or to a member who knows their own amounts' : hit[0] === 'anyone' ? 'anyone' : 'a member who knows their own amounts';
    const upTo = Math.min(...hit.map((a) => model.stats.get(a)[flag]));
    out.push(F('GF-L18', 'limit',
      variant === 'run' ? `NOT CHECKED: what ${s.rounds ? 'several rounds together' : 'many calls one after another'} can show to ${to}. There are too many ways to count, so a LEAK can be here that this report does not show.`
        : `NOT FULLY CHECKED: what a round after a published total can show to ${to}. There are too many ways to count them all, so a LEAK can be here that this report does not show.`,
      variant === 'run' ? `${s.rounds ? 'No total is published at a round\'s end, so each answer is about every round so far, and rounds that follow one another have to be counted together.' : 'Each answer is about every call so far, so all of them have to be counted together.'} ${upTo > 1 ? `That was done for up to ${upTo} hidden amounts in a row` : 'That was not done for any two hidden amounts in a row'}; longer runs are more than this tool can try, and what is known about them does not rule out one amount being left at one value 1 time in 100 or more. Nothing above covers those${s.rounds ? ' runs' : ''}.`
        : 'After a round-end total the next round starts from a known number, and only some of the places the known amounts can take in it were counted. The figures above for such a round can be low, and what is known about the rest does not rule out one amount being left at one value 1 time in 100 or more.',
      `${valued && repeated(s) ? 'Publish the goal\'s or cap\'s yes/no once at the close ("when": "once"); or describe' : 'Describe'} amounts in a much larger unit, so amounts.max is smaller and more can be counted (run it again to see whether that is enough); or accept it, saying how you checked it yourself.`,
      { variant }));
  }
  const any = pick('anyone', 'GF-L09', 'floor'), mem = pick('member', 'GF-L09', 'floor');
  const r = mem && (!any || (leaks(mem) && !leaks(any))) ? mem : any;
  if (r) {
    const w = shown(r), leak = leaks(r);
    const lead = w.knows.own ? 'To a member who paid, an' : 'An';
    const plain = w.addOnly || !w.pinned || M === 1;
    const no = w.no ? null : [any, mem].map((x) => (x && x.likely && x.likely.no ? x.likely : null)).find(Boolean) || null;   // a rare "no" about one actor, beside the floor a yes gives
    const other = w.q && w.q.total ? 'the total published with it' : `${/^"[aeiou]/.test(said(w.q || {})) ? 'an' : 'a'} ${said(w.q || {})} answer`;
    const slotOdds = (x) => `1 in ${M + 1} for each hidden holder if amounts were spread evenly, so about ${percent(x.odds)}% for at least one of ${plural(x.slot, 'hidden holder')}`;
    const what = w.slot ? `${w.knows.own ? 'To a member, a' : 'A'} slot's "everyone paid" answer of "not paid" says that ${w.knows.own ? 'other ' : ''}holder put in 0 ${u}.`
      : w.no ? `${lead} "everyone paid" answer of no says the one ${w.knows.own ? 'other ' : ''}hidden actor behind it put in 0 ${u}${w.knows.revealed ? ', when every revealed amount behind it is 1 or more' : ''}.`
      : plain ? `${w.knows.own && w.pinned ? 'To a member who paid, an' : 'An'} "everyone paid" answer of yes says every ${w.knows.own && w.pinned ? 'other ' : ''}amount behind it is ${M === 1 ? `exactly ${qty(1, u)}: amounts are 0 or 1` : `at least ${qty(1, u)}`}.`
        : `${lead} "everyone paid" answer of yes, together with ${other}, says each ${who(w)}amount behind it is exactly ${qty(w.lo, u)}${w.q.total ? '' : known(w)}.`;
    // Why a "no" is about one actor (M5, round 9): a round that small, or answers earlier in the round that showed the
    // other hidden amounts are 1 or more.
    const oneLeft = (x) => (x.slot ? 'with "per_slot": true each slot\'s answer is about one actor alone, so "not paid" leaves one value' : x.alone ? `${x.knows.own ? 'a round can hold the member and one other hidden actor' : 'a round can hold one hidden actor'}${x.knows.revealed ? ' beside revealed ones' : ''}; if everyone else is seen to have paid, a "no" can only be about that actor`
      : `a round needs ${shape(s).kMin} actors, but the change at which a goal or cap turns shows that its actor put in 1 or more; when that leaves one hidden actor of the round${x.knows.own ? ' beside the member' : ''} whose payment is not shown, a "no" can only be about that actor`);
    const why = w.slot ? `"Paid" means an amount of 1 or more; ${oneLeft(w)}: ${slotOdds(w)}${w.odds >= LIKELY ? '' : '. Rare, but certain when it happens'}.`
      : w.no ? `"Paid" means an amount of 1 or more; ${oneLeft(w)}.${chance(w)}`
      : `"Paid" means an amount of 1 or more, so a yes puts a floor of 1 under every amount behind it${M === 1 ? ', and 1 is also the most an amount can be' : ''}${!plain ? `; with ${other} that leaves ${w.kh === 1 ? 'the hidden amount' : `each of the ${plural(w.kh, 'hidden amount')}`} exactly ${w.lo}` : ''}.${chance(w)}`;
    // A "no" about the one hidden actor who could have put in 0 is named also when it is too rare to decide the severity.
    // L1 (round 10): a member's finding shown, and anyone's "no" is a chain (likely only once an earlier answer has
    // shown the others paid): it is named too, never left out.
    const anyNo = r === mem && w.no && any && any.likely && any.likely.no ? any.likely : null;
    const anyText = anyNo ? ` To anyone reading the chain, an answer of no can be about one hidden actor too: ${oneLeft(anyNo)}. About ${percent(anyNo.odds)}% before any call${anyNo.cond > anyNo.odds ? `, ${percent(anyNo.cond)}% once the answer before it has come` : ''}${anyNo.odds >= LIKELY ? '' : ': rare, but certain when it happens'}.` : '';
    const rareNo = no ? ` ${no.slot ? `A slot's answer of "not paid" says that ${no.knows.own ? 'other ' : ''}holder` : `An answer of no${no.knows.own ? ', to a member who paid,' : ''} says the one ${no.knows.own ? 'other ' : ''}hidden actor behind it`} put in 0 ${u}: ${oneLeft(no)}. ${no.slot ? `Rare: ${slotOdds(no)}` : `Rare with amounts from 0 to ${M} (about ${percent(no.odds)}% if they are spread evenly${no.cond > no.odds ? `; ${percent(no.cond)}% once the answer before it has come` : ''})`}, but certain when it happens.` : '';
    out.push(F('GF-L09', leak ? 'leak' : 'narrows', what, why + rareNo + anyText,
      w.slot ? 'Publish one yes/no for the whole group ("per_slot": false), or accept it.'
        : w.no ? (w.alone ? 'Set rounds.min_per_round to 3 or more and reveal fewer amounts, so a "no" is never about one actor; or accept it.'
        : 'Publish the goal\'s or cap\'s yes/no once at the close ("when": "once"), so no answer inside a round shows who has paid; or accept it.')
        : M === 1 ? 'Over amounts that are 0 or 1 (a yes/no vote), a yes publishes every amount. Raise rounds.min_per_round until that is rare, publish a count or a goal instead, or accept it.'
          : 'Accept it if "each put in at least 1" is fine to share (it is what "paid" means), or drop the fact.',
      { variant: 'floor' }));
  }
  return out;
}
