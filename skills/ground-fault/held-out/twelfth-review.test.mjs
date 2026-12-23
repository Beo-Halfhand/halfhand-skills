// Held-out tests, twelfth review: GF-64 (77f367), what was not counted is said, and the README's table rows about it.
//  - "When rounds have too many ways to count (a run of rounds with no total between them, or a round after a published
//    total) and a bound can't rule a LEAK out there, the report says so: a LIMIT finding (GF-L18, kinds run and
//    after_total)." "The finding fails the run until someone accepts it, and the last line says it was not a full check,
//    accepted or not (not_counted in the JSON). Where the bound does rule a LEAK out, nothing is said."
//  - its third kind, known_rounds (section 8): "It says the same when known holders can fill whole rounds alone, or
//    there are no rounds, and a goal or cap is answered often enough for them to walk the total up to it after one
//    hidden amount: that is never counted."
//  - GF-63 (63ba04) now points to it: "GF-64 says when either happens".
// Thirteenth review: GF-64 re-read against 77f367, which adds a fourth kind, two_answers, for a goal and a cap both published
// with known amounts beside one hidden amount. Every check here that reads all the kinds of GF-L18 has one of the two facts
// only, and the three designs with both ask about LEAKs or known_rounds alone: every check stands. The new kind is tested in
// thirteenth-review.test.mjs.
// Written from README.md, SKILL.md and references/ alone; the checker is run as a black box. Every figure comes from
// count() below (the eleventh review's loop over every way the hidden amounts can fall, written from the README's
// words) or from the arithmetic in the comment; sure() stops the file when the two disagree.
// covers: GF-10@3e9ebd
// covers: GF-11@c5bcc8
// covers: GF-16@25714f
// covers: GF-35@021114
// covers: GF-42@d38170
// covers: GF-59@fc84af
// covers: GF-63@63ba04
// covers: GF-64@77f367
import { join } from 'node:path';
import { check, base, run, file, ok, finish, SKILL } from './_lib.mjs';

// ---- helpers (as in the eighth to eleventh reviews)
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
// ---- GF-64's own helpers
const FULL = /NOT A FULL CHECK/; // SKILL.md: "its last line says NOT A FULL CHECK"; the words after it are not promised
const lastLine = d => { const r = run(typeof d === 'string' ? d : file(d)); return { code: r.code, line: r.stdout.trimEnd().split('\n').pop(), stdout: r.stdout }; };
const l18 = r => r.find('GF-L18');
const kinds = r => l18(r).map(f => `${f.variant}:${f.severity}`).join(' ');
const said = r => ({ code: r.code, not_counted: r.json?.not_counted, l18: l18(r).map(f => `${f.variant}:${f.severity}: ${f.what}`) });
// every open finding, accepted as the report shows it
const acceptAll = (r, keep = () => true) => r.findings.filter(f => f.severity !== 'note' && keep(f)).map(f => ({ rule: f.code, ...(f.variant ? { variant: f.variant } : {}), ...(f.about ? { about: f.about } : {}), severity: f.severity, why: 'Our reviewer worked this out by hand for the group.' }));

// =====================================================================================================
// 1. The README's own example: "3 payers in rounds of 3, amounts to 15, a goal of 44 after every change and the total
//    at the close is 4.5% for a member over two rounds by the brute force, and no LEAK here. The report then says that
//    it was not a full check (GF-L18)".
// =====================================================================================================
const example = D(3, 3, 15, [goal(44, 'every_change'), total('once')]);
{
  // Two rounds, for a member: two other hidden amounts and their own, each round. At their worst: 15 last in round 1,
  // then 1 second in round 2. A lower bound for the true figure is enough; the full search gives the same 4.45%.
  const c = count({ rounds: [['h', 'h', 15], ['h', 1, 'h']], max: 15, goal: 44, goalWhen: 'every_change', total: true });
  sure(near(c.pct, 4.454), `the README's 4.5%: ${c.hit} in ${c.N}`);
  const r = C(example), f = l18(r)[0], t = lastLine(example);
  ok(anyoneLeaks(r).length === 0 && memberLeaks(r).length === 0, 'GF-63 README example (3 payers, max 15, goal 44, total once): 4.5% for a member over two rounds, and no GF-L13 LEAK here', brief(l13(r)));
  ok(l18(r).length === 1 && kinds(r) === 'run:limit', 'GF-64 the same -> one GF-L18, kind run, severity LIMIT', said(r));
  ok(/member/.test(text(f)) && /too many/.test(text(f)) && /LEAK/.test(text(f)), 'GF-64 the finding says in words that there are too many ways to count, that a LEAK can be missing, and names the member', f);
  ok(!!f?.fix && /once/.test(f.fix) && /larger unit/.test(f.fix) && /run it again/i.test(f.fix) && /accept/.test(f.fix), 'GF-64/rules.md its fix names the three ways out: once at the close, a much larger unit (and to run it again), or accept it and say how it was checked', f?.fix);
  ok(r.code === 1 && r.json.not_counted === true, 'GF-64 the same -> exit 1, not_counted true in the JSON', said(r));
  ok(t.code === 1 && FULL.test(t.line) && /GF-L18/.test(t.line), 'GF-64/SKILL.md the last line of the report says NOT A FULL CHECK (GF-L18)', t.line);
}

// =====================================================================================================
// 2. "Fails the run until someone accepts it, and a last line that says it was not a full check, accepted or not".
// =====================================================================================================
{
  const r = C(example), only = f => f.code === 'GF-L18', rest = f => f.code !== 'GF-L18';
  const all = { ...example, accept: acceptAll(r) }, a = C(all), t = lastLine(all);
  ok(a.code === 0 && !!l18(a)[0]?.accepted, 'GF-64/GF-10 every finding accepted, GF-L18 too -> exit 0, GF-L18 marked accepted', said(a));
  ok(a.json.not_counted === true && t.code === 0 && FULL.test(t.line), 'GF-64 accepted -> exit 0, but not_counted stays true and the last line still says NOT A FULL CHECK', t.line);
  const without = { ...example, accept: acceptAll(r, rest) }, w = C(without), tw = lastLine(without);
  ok(w.code === 1 && w.findings.filter(f => f.severity !== 'note' && !f.accepted).map(f => f.code).join() === 'GF-L18' && FULL.test(tw.line), 'GF-64 everything accepted but GF-L18 -> it alone fails the run: exit 1', said(w));
  const alone = C({ ...example, accept: acceptAll(r, only) });
  ok(alone.code === 1 && !!l18(alone)[0]?.accepted && alone.json.not_counted === true, 'GF-64 only GF-L18 accepted -> the others still fail the run', said(alone));

  // Kind by kind (GF-16; README "Rules with several kinds of finding (... L17, L18)"): the other kind doesn't cover it.
  const one18 = over => ({ ...example, accept: [...acceptAll(r, rest), { rule: 'GF-L18', variant: 'run', severity: 'limit', why: 'Our reviewer counted two rounds by hand.', ...over }] });
  const wrong = C(one18({ variant: 'after_total' }));
  ok(wrong.code === 1 && !l18(wrong)[0]?.accepted, 'GF-64/GF-16 GF-L18 accepted as after_total while it is a run -> still open, exit 1', said(wrong));
  const bare = run(file(one18({ variant: undefined })));
  ok(bare.code === 2 && /variant/.test(bare.stderr), 'GF-64/GF-16 GF-L18 accepted without a kind -> exit 2, naming "variant"', bare.stderr);
  const bogus = run(file(one18({ variant: 'rounds' })));
  ok(bogus.code === 2 && /rounds/.test(bogus.stderr), 'GF-64/GF-10 an unknown kind of GF-L18 -> exit 2, naming it', bogus.stderr);
  // Severities (GF-35, settings.md): narrows and limit are one level, leak covers both.
  for (const severity of ['narrows', 'leak']) ok(C(one18({ severity })).code === 0, `GF-64/GF-35 GF-L18 accepted at ${severity} -> covers a LIMIT, exit 0`);
  // --format spec (GF-11): accepted it is listed with its reason, open it is not.
  const s = run(file(all), ['--format', 'spec']), so = run(file(without), ['--format', 'spec']);
  ok(s.code === 0 && /GF-L18/.test(s.stdout) && /worked this out by hand/.test(s.stdout), 'GF-64/GF-11 --format spec lists the accepted GF-L18 with its reason', s.stdout.slice(0, 600));
  ok(so.code === 1 && !/GF-L18/.test(so.stdout), 'GF-64/GF-11 --format spec leaves an open GF-L18 out, exit 1', so.stdout.slice(0, 600));
}

// =====================================================================================================
// 3. Kind after_total: "a round after a published total". The README's rows: "A round after a round-end total with a
//    known amount in it ... 0.08% for a figure of 1.64% (3 holders, 1 revealed, amounts to 50, a goal of 110)" and "...
//    with "everyone paid" and three hidden amounts: 0.96% for 1.12%, a missed LEAK (4 holders, amounts to 54, a goal of
//    232) | Counted (GF-63); larger ones are said to be counted in part (GF-L18)".
// =====================================================================================================
{
  const o = { max: 50, goal: 110, goalWhen: 'every_change' }, l = later(3, 2, 1, o, [['h', 1, 'h']]);
  sure(near(l.best, 1.6429), `the README's 1.64%: ${l.byJ}`);
  const d = D(3, 3, 50, [goal(110, 'every_change'), total('round_end'), shown(1)]), r = C(d);
  ok(anyoneLeaks(r).some(f => shows(f, l.best) && !bound(f)), 'GF-63 README row: 3 holders, 1 revealed, max 50, goal 110 after every change, round-end totals -> 1.64% after a total: LEAK for anyone with that figure', brief(l13(r)));
  ok(r.code === 1 && (l18(r).length === 0 || kinds(r) === 'after_total:limit') && r.json.not_counted === (l18(r).length > 0), 'GF-64 the same: a total at every round end, so no run: GF-L18, if any, is kind after_total', said(r));
}
{
  // 4 holders, max 54, goal 232, everyone paid and a total at each round end. A member: three hidden amounts and their
  // own 1 after the first. "Not met" after x and "met" after the 1 leaves x at one value.
  const o = { max: 54, goal: 232, goalWhen: 'every_change', paid: true }, l = later(2, 3, 1, o, [['h', 1, 'h', 'h']]);
  sure(near(l.best, 1.1249), `the README's 1.12%: ${l.byJ}`);
  const d = D(4, 4, 54, [goal(232, 'every_change'), total('round_end'), paid()]), r = C(d), t = lastLine(d);
  ok(memberLeaks(r).some(f => shows(f, l.best)), 'GF-63 README row: 4 holders, max 54, goal 232, everyone paid, round-end totals -> 1.12% for a member after a total: LEAK', brief(l13(r)));
  ok(anyoneLeaks(r).length === 0, 'GF-63 the same -> no GF-L13 LEAK for anyone', brief(anyoneLeaks(r)));
  ok(kinds(r) === 'after_total:limit' && r.json.not_counted === true && FULL.test(t.line), 'GF-64 the same: 55^4 ways for one round of four and 4 x 55 placements of the member\'s amount, at every start -> counted in part: GF-L18 kind after_total, last line', said(r));
  const a = C({ ...d, accept: acceptAll(r) }), w = C({ ...d, accept: acceptAll(r).map(x => x.rule === 'GF-L18' ? { ...x, variant: 'run' } : x) });
  ok(a.code === 0 && a.json.not_counted === true && w.code === 1, 'GF-64/GF-16 after_total accepted as after_total -> exit 0; as run -> exit 1', { a: said(a), w: said(w) });
}

// =====================================================================================================
// 4. The other rows at the end of the README's table.
// =====================================================================================================
{
  // "A round after a round-end total was counted from one earlier round: 0.27% for a figure of 1.27% (three payers to 8,
  // a goal of 55 after every change)". Nothing known, 9^3 = 729 ways: all counted for anyone.
  const l = later(8, 3, 0, { max: 8, goal: 55, goalWhen: 'every_change' });
  sure(near(l.byJ[0], 0.2743) && Math.abs(l.best - 1.27) < 0.005, `the README's 0.27% and 1.27%: ${l.byJ}`);
  const d = D(3, 3, 8, [goal(55, 'every_change'), total('round_end')]), r = C(d), t = lastLine(d);
  ok(anyoneLeaks(r).some(f => shows(f, l.best) && !bound(f)), `GF-63 README row: three payers to 8, goal 55, round-end totals -> ${l.best.toFixed(2)}% after ${l.byJ.indexOf(l.best) + 1} rounds: LEAK for anyone`, brief(l13(r)));
  ok(l18(r).length === 0 && r.json.not_counted === false && !FULL.test(t.line), 'GF-64 the same: 729 ways, and 3 x 9 placements for a member: everything is counted, so nothing is said', said(r));
}
{
  // "One hidden amount beside several known ones, with a goal and a cap: half the true figure (3 holders, 2 revealed,
  // amounts to 120, a goal of 1 and a cap of 243: 0.83% for 1.65%, a missed LEAK) | Known amounts that take several large
  // steps to reach an answer's edge are tried (GF-59)". By hand: x first: "not met" is x = 0. Then a known 120 and a
  // known 4: x + 124 is over 243 only for x = 120. Two values of 121 = 1.65%. With 120 and 120 only x = 0 is left alone.
  const o = { max: 120, goal: 1, goalWhen: 'every_change', cap: 243, capWhen: 'every_change' };
  sure(count({ ...o, rounds: [['h', 120, 4]] }).hit === 2 && count({ ...o, rounds: [['h', 120, 120]] }).hit === 1, 'one hidden amount, two known, goal 1, cap 243');
  const r = C(D(3, 3, 120, [goal(1, 'every_change'), cap(243, 'every_change'), shown(2)]));
  ok(anyoneLeaks(r).some(f => shows(f, 200 / 121) && !bound(f)), 'GF-59 README row: 3 holders, 2 revealed, max 120, goal 1 and cap 243 after every change -> 2 in 121 = 1.65%: LEAK for anyone', brief(l13(r)));
  // one step past the line it stays NARROWS: max 200, goal 1, cap 403: 2 in 201 = 0.995%.
  sure(count({ max: 200, goal: 1, goalWhen: 'every_change', cap: 403, capWhen: 'every_change', rounds: [['h', 200, 4]] }).hit === 2, 'the same at max 200');
  const n = C(D(3, 3, 200, [goal(1, 'every_change'), cap(403, 'every_change'), shown(2)]));
  ok(anyoneLeaks(n).every(bound), 'GF-59/GF-49 the same shape at max 200, cap 403 -> 2 in 201 = 0.995%: no LEAK for anyone but one a named bound calls', brief(anyoneLeaks(n)));
}
{
  // ""Everyone paid: no" after a goal turns: 1.5% for 0.12% for anyone reading the chain, a false LEAK (5 holders, 1
  // revealed, rounds of 4, amounts to 10, a goal of 41) ... For a member two rounds together are a LEAK there (at least
  // 3.5%); they are too many to count, and the report says so (GF-L18)".
  // For anyone over two rounds of three hidden amounts and one known (11^6 ways): 0.121%.
  const o = { max: 10, goal: 41, goalWhen: 'every_change', paid: true };
  const any = count({ ...o, rounds: [['h', 'h', 'h', 5], [5, 'h', 'h', 'h']] });
  sure(near(any.pct, 0.1211), `the README's 0.12%: ${any.hit} in ${any.N}`);
  const d = D(5, 4, 10, [goal(41, 'every_change'), paid(), shown(1)]), r = C(d);
  const f09 = one(r, 'GF-L09', 'floor');
  ok(!!f09 && (f09.severity === 'narrows' || /member/.test(f09.what)), 'GF-42 README row: 5 holders, 1 revealed, rounds of 4, max 10, goal 41 after every change, everyone paid -> GF-L09 floor is no LEAK for anyone (0.12%)', f09);
  ok(anyoneLeaks(r).length === 0, 'GF-63 the same -> no GF-L13 LEAK for anyone', brief(anyoneLeaks(r)));
  // For a member who paid. Their own and the revealed amount are known, two are hidden, in each round. By hand: known
  // amounts of 26 over two rounds, the two of round 2 (both 1 or more) before its hidden x and y: when the goal turns at x
  // (480 of 1331 ways for the two hidden amounts of round 1 and x), x is 1 or more, so a "no" is y = 0: 480 in 14641 =
  // 3.28%. With x between the two known ones the turn at the last known one tells more: 535 in 14641 = 3.65%, so the
  // README's "at least 3.5%" holds.
  const byHand = count({ ...o, rounds: [['h', 'h', 10, 5], [1, 10, 'h', 'h']] }), mem = count({ ...o, rounds: [['h', 'h', 5, 10], [10, 'h', 5, 'h']] });
  sure(byHand.per[3] === 480 && mem.per[3] === 535 && mem.N === 14641 && mem.pct >= 3.5, `a member after the turn: ${byHand.per} / ${mem.per}`);
  const t = lastLine(d), f18 = l18(r)[0];
  ok(kinds(r) === 'run:limit' && /member/.test(f18?.what ?? '') && r.json.not_counted === true, 'GF-64 README row: for a member two rounds together are a LEAK (3.65% here) too many to count -> GF-L18, kind run, that names the member', said(r));
  ok(r.code === 1 && FULL.test(t.line), 'GF-64 the same -> exit 1, last line NOT A FULL CHECK', t.line);
  const rest = C({ ...d, accept: acceptAll(r, f => f.code !== 'GF-L18') });
  ok(rest.code === 1, 'GF-64 the same with everything but GF-L18 accepted -> still exit 1: the member\'s LEAK can\'t pass in silence', said(rest));
  // where that run is counted the LEAK is found: 3 payers to 11, goal 34 (one more than a round can hold), everyone
  // paid: the same shape with one known amount a round. Any placement is a lower bound; the best of these is over 3%.
  const c = [1, 3, 5, 7, 9, 11].flatMap(a => [1, 3, 5, 7, 9, 11].map(b => count({ max: 11, goal: 34, goalWhen: 'every_change', paid: true, rounds: [['h', 'h', a], [b, 'h', 'h']] }).pct));
  sure(Math.max(...c) > 3, `3 payers to 11: ${Math.max(...c)}`);
  const s = C(D(3, 3, 11, [goal(34, 'every_change'), paid()]));
  ok([...memberLeaks(s), ...s.find('GF-L09').filter(f => f.severity === 'leak' && /member/.test(f.what))].length > 0, `GF-63/GF-42 3 payers to 11, goal 34, everyone paid (counted over two rounds) -> a LEAK for a member (${Math.max(...c).toFixed(1)}%)`, s.find('GF-L09'));
}

// =====================================================================================================
// 5. A run too big to count is said for every design the eleventh review pinned as "not counted" (4 payers to 8, goal 33:
//    1.08% over two rounds, NARROWS), and by whatever answer makes the run.
// =====================================================================================================
for (const [label, d] of [
  ['4 payers to 8, goal 33 after every change, total once (1.08% over two rounds)', D(4, 4, 8, [goal(33, 'every_change'), total('once')])],
  ['2 holders, 1 revealed, max 100, goal 101 after every change (1.98% over two rounds)', D(2, 2, 100, [goal(101, 'every_change'), shown(1)])],
  ['the example as a cap ("over" 43 is 44 or more)', D(3, 3, 15, [cap(43, 'every_change'), total('once')])],
]) {
  const r = C(d), t = lastLine(d);
  ok(kinds(r) === 'run:limit' && r.json.not_counted === true && r.code === 1 && FULL.test(t.line), `GF-64 ${label} -> GF-L18 kind run, exit 1, last line NOT A FULL CHECK`, said(r));
}

// =====================================================================================================
// 6. Where nothing should be said: no GF-L18, not_counted false, a last line without it.
// =====================================================================================================
{
  const ex = [goal(44, 'every_change'), total('once')];
  const OWN = { operations: ['add', 'remove'], circuits: 'one', remove_rule: { who: 'holder_own', whole: false } };
  for (const [label, d] of [
    // rules.md's first fix: "Answer the goal or cap once at the close".
    ['the example with its goal once at the close', D(3, 3, 15, [goal(44, 'once'), total('once')])],
    // a total at every round end: no run (GF-63), and 3 x 16 placements of 16^2 ways: a round after a total is counted.
    ['the example with a total at every round end', D(3, 3, 15, [goal(44, 'every_change'), total('round_end')])],
    // the bound rules a LEAK out: an amount at an edge is 2 in a million, a sum landing on one answer rarer than 1 in 100.
    ['amounts to a million, goal 3000000 after every change', D(3, 3, 1000000, [goal(3000000, 'every_change'), total('once')])],
    // no goal, no cap: nothing is asked about a sum over rounds.
    ['a total once and nothing else', D(6, 3, 500, [total('once')])],
    ['"everyone paid" and nothing else', D(6, 3, 100, [paid()])],
    ['nothing public', D(6, 3, 100, [])],
    // GF-56: with removes one round is checked, 16^3 ways; its own note (GF-N08) speaks for the rest.
    ['the example with removes', D(3, 3, 15, ex, OWN)],
    // GF-46: nothing is hidden.
    ['the example with every amount revealed', D(3, 3, 15, [...ex, shown('all')])],
    ['the example with amounts stored in public', D(3, 3, 15, ex, { amounts: { max: 15, stored_as: 'public_value' } })],
  ]) {
    const r = C(d), t = lastLine(d);
    ok(l18(r).length === 0 && r.json.not_counted === false && !FULL.test(t.stdout), `GF-64 ${label} -> nothing said: no GF-L18, not_counted false, no NOT A FULL CHECK`, said(r));
  }
  for (const [name, code] of [['savings-circle', 0], ['warehouse-counts-fixed', 0], ['warehouse-counts', 1], ['game-pot', 1]]) {
    const p = join(SKILL, 'examples', `${name}.json`), t = lastLine(p), j = run(p, ['--format', 'json']).json;
    ok(t.code === code && j.not_counted === false && !FULL.test(t.stdout), `GF-64 README example ${name} -> exit ${code} as the README says, and nothing about a full check`, t.line);
  }
}

// =====================================================================================================
// 6b. A design with no "rounds" is one ongoing pool (settings.md): its calls follow one another with no total between
//    them, so it can be too big to count in the same way. It has no rounds, so the finding must not talk about them.
// =====================================================================================================
{
  const pool = (h, max, pub) => { const d = D(h, 3, max, pub); delete d.rounds; return d; };
  for (const [label, d] of [
    ['3 holders to 15, goal 44 after every change, total once', pool(3, 15, [goal(44, 'every_change'), total('once')])],
    ['6 holders to 40, cap 100 after every change', pool(6, 40, [cap(100, 'every_change')])],
  ]) {
    // Nothing is revealed, but with no rounds a member's own amounts can walk the total up alone: known_rounds stands beside
    // the run (section 8). Its fix may advise using rounds, so only what it says and why is read here.
    const r = C(d), f = one(r, 'GF-L18', 'run'), k = one(r, 'GF-L18', 'known_rounds'), t = lastLine(d), words = `${text(f)} ${f?.fix ?? ''} ${text(k)}`;
    ok(kinds(r).split(' ').sort().join(' ') === 'known_rounds:limit run:limit' && r.code === 1 && r.json.not_counted === true && FULL.test(t.line), `GF-64 no rounds, ${label} -> GF-L18 kinds run and known_rounds, exit 1, NOT A FULL CHECK`, said(r));
    ok(!!f && !!k && /\bcalls?\b/.test(words) && !/\brounds?\b/i.test(words), `GF-64 no rounds, ${label} -> the finding speaks of calls, not of rounds`, words);
    ok(!/\brounds?\b/i.test(t.line), `GF-64 no rounds, ${label} -> nor does the last line`, t.line);
  }
  // with rounds it does speak of them; and a pool that asks once at the close has nothing to say.
  ok(/\brounds\b/.test(text(l18(C(example))[0])), 'GF-64 (control) the example with rounds -> the finding speaks of rounds');
  const once = pool(3, 15, [goal(44, 'once'), total('once')]), o = C(once);
  ok(l18(o).length === 0 && o.json.not_counted === false && !FULL.test(lastLine(once).stdout), 'GF-64 no rounds, the goal once at the close -> nothing said', said(o));
}
{
  // rules.md's two bounds. "With no goal or cap answered inside the rounds, every other hidden amount must be at an edge":
  // both designs have a round or a run past what is counted, and nothing is said. (Both were reported by this review as
  // a GF-L18 with nothing behind it.) 10 holders to 4, a total at each round end: a member's 9 others, 2 in 5^9. Votes in
  // rounds of 8, goal 8 once: a member's 14 others over two rounds, 2 in 2^14.
  for (const [label, d] of [['10 holders to 4, round-end totals only', D(10, 3, 4, [total('round_end')])], ['votes in rounds of 8, goal 8 once', D(8, 8, 1, [goal(8, 'once')])]]) {
    const r = C(d);
    ok(l18(r).length === 0 && r.json.not_counted === false && !FULL.test(lastLine(d).stdout), `GF-64 ${label}: the bound rules a LEAK out -> nothing said`, said(r));
  }
  // "Everyone paid" alone: a run needs a goal, a cap or a total to join its rounds (rules.md, GF-L18). Each answer is about its own round, so two or three rounds leave an
  // amount at one value exactly as often as one round does: counted here for 3 votes a round (1 in 8, the paid yes, which
  // is GF-L09's floor) and for 0..2 (never). Nothing over several rounds can be missing.
  const paidRun = (max, R) => count({ rounds: H(3, R), max, paid: true }).pct;
  sure([1, 2, 3].every(R => paidRun(1, R) === 12.5 && paidRun(2, R) === 0), 'everyone paid over 1, 2 and 3 rounds');
  const loud = [[3, 3, 1], [3, 3, 2], [6, 3, 1], [6, 3, 2], [8, 8, 1], [2, 2, 100]].filter(([h, min, max]) => l18(C(D(h, min, max, [paid()]))).length > 0);
  ok(loud.length === 0, 'GF-64 "everyone paid" and nothing else, small amounts or 2 holders: a run of rounds tells no more than one round -> nothing said', loud.map(([h, min, max]) => `${h} holders, rounds of ${min}, max ${max}: GF-L18`));
  // rules.md: a larger unit "may not be enough". The example in fives (0..3, goal 9) still has runs too long to count.
  const r = C(D(3, 3, 3, [goal(9, 'every_change'), total('once')]));
  ok(r.json.not_counted === (l18(r).length > 0) && l18(r).every(f => f.variant === 'run'), 'GF-64/rules.md the example in a larger unit -> said or not, the finding and not_counted agree', said(r));
}

// =====================================================================================================
// 7. The finding, the JSON key and the last line always go together, whatever else is open.
// =====================================================================================================
{
  const odd = [];
  for (const h of [3, 4]) for (const max of [1, 9, 40, 400]) for (const when of ['every_change', 'round_end', 'once']) for (const t of ['once', 'round_end']) {
    const d = D(h, 3, max, [goal(2 * max + 1, when), total(t)]), r = C(d), line = lastLine(d);
    const s = l18(r).length > 0;
    if (r.json?.not_counted !== s || FULL.test(line.line) !== s || line.code !== r.code || (s && (r.code !== 1 || l18(r).some(f => f.severity !== 'limit' || f.variant !== (t === 'once' ? 'run' : 'after_total'))))) odd.push({ h, max, when, t, ...said(r), line: line.line });
  }
  ok(odd.length === 0, 'GF-64 48 designs: GF-L18, not_counted and the last line agree; kind run without a round-end total, after_total with one; exit 1', odd);
}

// =====================================================================================================
// 8. Kind known_rounds. rules.md: "known holders (for a member, with their own) can fill a round alone, or there are no
//    rounds, so after one hidden amount they can bring the total up to the goal or cap 1 at a time and find it. It needs
//    an answer after every change or at every round's end, or asks above 1 (n answers find n values at most, "everyone
//    paid" one more). Not said when that is rarer than 1 in 100 (a low goal, few answers), or when one hidden holder is all there is and GF-60
//    calls it a LEAK."
// =====================================================================================================
{
  const kr = r => l18(r).filter(f => f.variant === 'known_rounds');
  // One hidden amount beside a known v, then k rounds of the two known holders that add 1 in all, an answer after each.
  // With v = goal - 1 - k the answer turns at a different round for each of 1..k, and never for 0: k + 1 values alone.
  const walk = (max, G, k) => count({ rounds: [['h', G - 1 - k], ...Array.from({ length: k }, () => [0, 1])], max, goal: G, goalWhen: 'round_end' });
  const R5 = (max, pub, min = 2, h = 5, over = {}) => D(h, min, max, pub, over);

  // The README's limit: "Five holders, 2 revealed, rounds of 2, amounts to 200 and a goal of 150 at round ends: the rule
  // says NARROWS for anyone, and the brute force's figure grows with every round of known amounts (3 in 201 = 1.49%
  // after two of them, 4 in 201 after three)."
  sure([0, 1, 2, 3].every(k => walk(200, 150, k).hit === k + 1), 'k rounds of known amounts leave k + 1 values of 201 alone');
  const five = R5(200, [goal(150, 'round_end'), shown(2)]);
  const r = C(five), f = kr(r)[0], t = lastLine(five);
  ok(kr(r).length === 1 && f.severity === 'limit' && one(r, 'GF-L13', 'sum')?.severity === 'narrows', 'GF-64 README limit: 5 holders, 2 revealed, rounds of 2, max 200, goal 150 at round ends -> one GF-L18 known_rounds, LIMIT, beside a GF-L13 sum that is NARROWS', said(r));
  ok(/anyone/.test(f?.what ?? '') && /known amounts/.test(text(f)) && /LEAK/.test(text(f)), 'GF-64 the finding names anyone, known amounts, and that a LEAK can be missing', f);
  ok(!!f?.fix && /once/.test(f.fix) && /accept/.test(f.fix), 'GF-64/rules.md its fix names once at the close, or accepting it', f?.fix);
  ok(r.code === 1 && r.json.not_counted === true && t.code === 1 && FULL.test(t.line) && /GF-L18/.test(t.line), 'GF-64 the same -> exit 1, not_counted true, last line NOT A FULL CHECK (GF-L18)', t.line);

  // Accepted kind by kind (GF-16, settings.md).
  const all = { ...five, accept: acceptAll(r) }, a = C(all), ta = lastLine(all);
  ok(a.code === 0 && !!kr(a)[0]?.accepted && a.json.not_counted === true && FULL.test(ta.line), 'GF-64/GF-10 everything accepted, known_rounds too -> exit 0, still not_counted and NOT A FULL CHECK', { ...said(a), line: ta.line });
  const w = C({ ...five, accept: acceptAll(r, x => x.variant !== 'known_rounds') });
  ok(w.code === 1 && w.findings.filter(x => x.severity !== 'note' && !x.accepted).map(x => x.variant).join() === 'known_rounds', 'GF-64/GF-16 everything accepted but known_rounds -> it alone fails the run', said(w));
  // A design with known_rounds and no other GF-L18: accepted as a run it stays open. (Goal 11 of 1001 values, below.)
  const lone = R5(1000, [goal(11, 'round_end'), shown(2)]), rl = C(lone);
  const swapped = C({ ...lone, accept: acceptAll(rl, x => x.code !== 'GF-L18').concat({ rule: 'GF-L18', variant: 'run', severity: 'limit', why: 'Our reviewer counted two rounds by hand.' }) });
  ok(swapped.code === 1 && kr(swapped).length === 1 && !kr(swapped)[0].accepted, 'GF-64/GF-16 GF-L18 accepted as run -> known_rounds stays open, exit 1', said(swapped));

  // Said too: answered after every change, a cap, several facts beside it, amounts far past anything counted.
  for (const [label, d] of [
    ['goal after every change', R5(200, [goal(150, 'every_change'), shown(2)])],
    ['a cap of 149 at round ends', R5(200, [cap(149, 'round_end'), shown(2)])],
    ['everyone paid beside the goal', R5(200, [goal(150, 'round_end'), paid(), shown(2)])],
    ['a goal once, and a cap at round ends', R5(200, [goal(150, 'once'), cap(149, 'round_end'), shown(2)])],
    ['amounts to a million', R5(1e6, [goal(5e5, 'round_end'), shown(2)])],
  ]) { const x = C(d); ok(kr(x).length === 1 && /anyone/.test(kr(x)[0].what) && x.code === 1 && x.json.not_counted === true, `GF-64 5 holders, 2 revealed, rounds of 2, ${label} -> known_rounds, for anyone`, said(x)); }

  // For whom: known holders alone, or with a member's own amount.
  for (const [label, d] of [
    ['1 revealed, rounds of 2 (1 + their own fill a round)', R5(200, [goal(150, 'round_end'), shown(1)])],
    ['2 revealed, rounds of 3 (2 + their own)', R5(200, [goal(150, 'round_end'), shown(2)], 3)],
    ['nothing revealed, rounds of 1 (their own alone)', R5(200, [goal(150, 'round_end')], 1)],
  ]) { const x = C(d); ok(kr(x).length === 1 && /a member/.test(kr(x)[0].what) && !/anyone/.test(kr(x)[0].what), `GF-64 5 holders, ${label} -> known_rounds for a member, not for anyone`, said(x)); }

  // Not said: too few known holders to fill a round, with a member's own too.
  for (const [label, d] of [
    ['nothing revealed, rounds of 2', R5(200, [goal(150, 'round_end')])],
    ['1 revealed, rounds of 3', R5(200, [goal(150, 'round_end'), shown(1)], 3)],
    ['2 revealed, rounds of 4, 6 holders', R5(200, [goal(150, 'round_end'), shown(2)], 4, 6)],
  ]) { const x = C(d); ok(kr(x).length === 0, `GF-64 ${label}: known holders can't fill a round alone -> no known_rounds`, said(x)); }

  // Not said: no answer to wait for. Once at the close (one answer), "everyone paid" alone, everything revealed.
  for (const [label, d] of [
    ['the goal once at the close', R5(200, [goal(150, 'once'), shown(2)])],
    ['"everyone paid" alone', R5(200, [paid(), shown(2)])],
    ['every amount revealed', R5(200, [goal(150, 'round_end'), shown('all')])],
  ]) { const x = C(d); ok(l18(x).length === 0 && x.json.not_counted === false && !FULL.test(lastLine(d).stdout), `GF-64 2 known holders can fill a round, but ${label} -> nothing said`, said(x)); }

  // Not said: the goal so low that finding an amount is rarer than 1 in 100. Only amounts below the goal can be found: at
  // most `goal` values of max + 1 (for a cap, cap + 1), however many rounds are waited through.
  sure(walk(999, 9, 8).hit === 9 && walk(999, 10, 9).hit === 10, 'goals of 9 and 10 with amounts to 999');
  sure(count({ rounds: [['h', 0], ...Array.from({ length: 30 }, () => [0, 1])], max: 999, goal: 9, goalWhen: 'round_end' }).hit === 9, 'more rounds find no more');
  for (const [label, max, fact, yes] of [
    ['goal 9, max 999: 9 in 1000 = 0.9%', 999, goal(9, 'round_end'), false], ['goal 10, max 999: 10 in 1000 = 1%', 999, goal(10, 'round_end'), true],
    ['goal 10, max 1000: 10 in 1001 = 0.999%', 1000, goal(10, 'round_end'), false], ['goal 11, max 1000: 11 in 1001 = 1.1%', 1000, goal(11, 'round_end'), true],
    ['cap 8, max 999: 9 in 1000', 999, cap(8, 'round_end'), false], ['cap 9, max 999: 10 in 1000', 999, cap(9, 'round_end'), true],
  ]) { const x = C(R5(max, [fact, shown(2)])); ok(kr(x).length === (yes ? 1 : 0), `GF-64 ${label} -> ${yes ? 'known_rounds' : 'no known_rounds'}`, said(x)); }

  // Not said: one hidden holder is all there is. GF-60 is a LEAK then.
  const h3 = C(R5(200, [goal(150, 'round_end'), shown(2)], 2, 3));
  ok(kr(h3).length === 0 && one(h3, 'GF-L13', 'sum')?.severity === 'leak', 'GF-64/GF-60 3 holders, 2 revealed: one hidden holder -> GF-L13 sum is a LEAK, no known_rounds', said(h3));
  const m3 = C(R5(200, [goal(150, 'round_end'), shown(1)], 2, 3));
  ok(kr(m3).length === 0 && one(m3, 'GF-L13', 'member_sum')?.severity === 'leak', 'GF-64/GF-60 3 holders, 1 revealed: one holder hidden from a member -> member_sum is a LEAK, no known_rounds', said(m3));
  const h4 = C(R5(200, [goal(150, 'round_end'), shown(2)], 2, 4));
  ok(kr(h4).length === 1 && /anyone/.test(kr(h4)[0].what) && one(h4, 'GF-L13', 'member_sum')?.severity === 'leak', 'GF-64/GF-60 4 holders, 2 revealed: two hidden from anyone, one from a member -> known_rounds for anyone, member_sum a LEAK', said(h4));

  // Asked n times: "n answers find n values at most". n answers are n - 1 rounds of known amounts after the first: n values
  // alone, so with amounts to 1000 ten answers are 10 in 1001 = 0.999% and eleven are 11 in 1001 = 1.1%.
  sure(walk(1000, 800, 9).hit === 10 && walk(1000, 800, 10).hit === 11, 'n answers leave n values of 1001 alone');
  // "Everyone paid" tells 0 from 1 as well, one value more: with it ten answers are 11 in 1001. At amounts to 1100 that
  // is 11 in 1101 = 0.999%, and eleven answers are 12 in 1101 = 1.09%.
  const paidWalk = (max, G, n) => count({ rounds: [['h', G - 1 - n], ...Array.from({ length: n - 1 }, () => [0, 1])], max, goal: G, goalWhen: 'round_end', paid: true }).hit;
  sure(paidWalk(1000, 800, 10) === 11 && paidWalk(1100, 800, 10) === 11 && paidWalk(1100, 800, 11) === 12, 'n answers and everyone paid leave n + 1 values alone');
  const asks = (n, v = 800) => ({ ...goal(v, 'once'), asks: n });
  const capAsks = n => ({ ...cap(799, 'once'), asks: n });
  const pool = (h, max, pub) => { const d = D(h, 3, max, pub); delete d.rounds; return d; };
  const who = x => kr(x).map(y => /anyone/.test(y.what) ? 'anyone' : /a member/.test(y.what) ? 'a member' : y.what).join() || 'nobody';
  const table = [
    ['5 holders, 2 revealed, goal 800 asked 10 times', R5(1000, [asks(10), shown(2)]), 'nobody'],
    ['5 holders, 2 revealed, goal 800 asked 11 times', R5(1000, [asks(11), shown(2)]), 'anyone'],
    ['5 holders, 2 revealed, cap 799 asked 10 times', R5(1000, [capAsks(10), shown(2)]), 'nobody'],
    ['5 holders, 2 revealed, cap 799 asked 11 times', R5(1000, [capAsks(11), shown(2)]), 'anyone'],
    ['5 holders, 1 revealed, goal 800 asked 11 times', R5(1000, [asks(11), shown(1)]), 'a member'],
    ['5 holders, nothing revealed, goal 800 asked 11 times (own alone can\'t fill a round of 2)', R5(1000, [asks(11)]), 'nobody'],
    ['5 holders, 2 revealed, goal 10 asked 11 times (10 values at most)', R5(1000, [asks(11, 10), shown(2)]), 'nobody'],
    ['5 holders, 2 revealed, goal 800 asked 10 times, everyone paid', R5(1000, [asks(10), paid(), shown(2)]), 'anyone'],
    ['5 holders, 2 revealed, amounts to 1100 instead, goal 800 asked 10 times, everyone paid', R5(1100, [asks(10), paid(), shown(2)]), 'nobody'],
    ['5 holders, 2 revealed, amounts to 1100 instead, goal 800 asked 11 times, everyone paid', R5(1100, [asks(11), paid(), shown(2)]), 'anyone'],
    // One hidden holder, but GF-60 does not look at `asks` (GF-55) or at a design without rounds: no LEAK there, so said.
    ['3 holders, 2 revealed, goal 800 asked 11 times', R5(1000, [asks(11), shown(2)], 2, 3), 'anyone'],
    ['3 holders, 2 revealed, goal 800 asked 10 times', R5(1000, [asks(10), shown(2)], 2, 3), 'nobody'],
    // No rounds: any known holder can call alone, so one revealed amount is enough for anyone, and their own for a member.
    ['no rounds, 6 holders, 1 revealed, goal 800 after every change', pool(6, 1000, [goal(800, 'every_change'), shown(1)]), 'anyone'],
    ['no rounds, 6 holders, nothing revealed, goal 800 after every change', pool(6, 1000, [goal(800, 'every_change')]), 'a member'],
    ['no rounds, 3 holders, 2 revealed, goal 800 after every change', pool(3, 1000, [goal(800, 'every_change'), shown(2)]), 'anyone'],
    ['no rounds, 2 holders, nothing revealed, goal 800 after every change', pool(2, 1000, [goal(800, 'every_change')]), 'a member'],
    ['no rounds, 6 holders, 2 revealed, goal 10 after every change', pool(6, 1000, [goal(10, 'every_change'), shown(2)]), 'nobody'],
    ['no rounds, 6 holders, 2 revealed, goal 11 after every change', pool(6, 1000, [goal(11, 'every_change'), shown(2)]), 'anyone'],
    ['no rounds, 6 holders, 2 revealed, goal 800 asked 10 times', pool(6, 1000, [asks(10), shown(2)]), 'nobody'],
    ['no rounds, 6 holders, 2 revealed, goal 800 asked 11 times', pool(6, 1000, [asks(11), shown(2)]), 'anyone'],
    ['no rounds, 6 holders, 2 revealed, goal 800 once at the close', pool(6, 1000, [goal(800, 'once'), shown(2)]), 'nobody'],
  ];
  for (const [label, d, want] of table) {
    const x = C(d);
    ok(who(x) === want && (want === 'nobody' || (x.code === 1 && x.json.not_counted === true)), `GF-64 max 1000, ${label} -> known_rounds for ${want}`, said(x));
  }
}

finish('twelfth-review');
