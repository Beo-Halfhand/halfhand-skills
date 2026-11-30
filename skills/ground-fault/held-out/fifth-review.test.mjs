// Held-out tests: guarantees from the fifth outside review (severity in acceptances, goal/cap values at
// 1-2 hidden seats, floors at amounts.max, per-holder range answers).
// covers: GF-35@021114
// covers: GF-36@4c0063
// covers: GF-37@c93688
// covers: GF-38@a745e9
import { check, base, run, file, ok, finish, brief, L17 } from './_lib.mjs';

const sev = (r, code, variant) => r.find(code).find(f => variant === undefined || f.variant === variant)?.severity;
const g = (fact, value) => ({ fact, when: 'once', goal_set: 'before', asks: 1, ...(value === undefined ? {} : { value }) });
const noAccept = over => { const d = base(over); if (!('accept' in over)) delete d.accept; return d; };  // drop the baseline's GF-L17 accepts unless the test gives its own
const l17at = severity => [
  { rule: 'GF-L17', variant: 'all', severity, why: 'Extremes of the total are rare enough for this co-op.' },
  { rule: 'GF-L17', variant: 'member', severity, why: 'Extremes of the total are rare enough for this co-op.' },
];

// ---- GF-35: every acceptance names its severity; rising above it re-opens
{
  const r = run(file({ ...noAccept({}), accept: [{ rule: 'GF-L17', variant: 'all', why: 'Extremes are rare enough here.' }] }), []);
  ok(r.code === 2 && /severity/.test(r.stderr), 'GF-35 accept without "severity" -> exit 2 naming severity', { code: r.code, stderr: r.stderr });
}
{
  const r = run(file({ ...noAccept({}), accept: [{ rule: 'GF-L17', variant: 'all', severity: 'huge', why: 'Extremes are rare enough here.' }] }), []);
  ok(r.code === 2 && /huge|severity/.test(r.stderr), 'GF-35 accept with an unknown severity -> exit 2 naming it', { code: r.code, stderr: r.stderr });
}
{
  // max 500, rounds of 3: GF-L17 all and member are NARROWS; accepted at narrows -> exit 0
  const d = noAccept({ holders: { max: 10 }, accept: l17at('narrows') });
  const r = check(d);
  ok(r.code === 0, 'GF-35 GF-L17 NARROWS accepted at narrows -> exit 0', brief(r));
  // the same acceptance after max drops to 4: both kinds become LEAK and re-open
  const worse = { ...d, amounts: { max: 4, stored_as: 'commitment' } };
  const j = check(worse);
  ok(j.code === 1 && j.find('GF-L17').every(f => f.severity === 'leak' && !f.accepted), 'GF-35 the finding rises to LEAK -> re-opened, not accepted, exit 1', j.find('GF-L17'));
  const t = run(file(worse), []);
  ok(t.code === 1 && /Re-opened:/.test(t.stdout), 'GF-35 the text report has a "Re-opened:" line', t.stdout.slice(0, 1500));
  const lk = check({ ...worse, accept: l17at('leak') });
  ok(lk.code === 0, 'GF-35 the same LEAK accepted at leak -> exit 0', brief(lk));
}
{
  // a leak acceptance covers NARROWS (max 500) and LIMIT (GF-L08)
  const r = check(noAccept({ holders: { max: 10 }, accept: l17at('leak') }));
  ok(r.code === 0 && r.find('GF-L17').every(f => f.accepted), 'GF-35 NARROWS accepted at leak -> covered, exit 0', brief(r));
  const c = check(noAccept({ amounts: { max: 70000, stored_as: 'counter' }, public: [], accept: [
    { rule: 'GF-L07', severity: 'leak', why: 'Buy-ins are meant to be public in this game.' },
    { rule: 'GF-L08', severity: 'leak', why: 'The client splits big buy-ins into several steps.' }] }));
  ok(c.code === 0, 'GF-35 a LIMIT (GF-L08) accepted at leak -> covered, exit 0', brief(c));
}
{
  // a leak acceptance never covers a DESIGN finding
  const d = noAccept({ sees_amounts: 'nobody', public: [g('at_most_cap', 5000)] });
  const r = check({ ...d, accept: [{ rule: 'GF-D01', severity: 'leak', why: 'We will use a masking protocol for the cap.' }] });
  ok(r.code !== 0 && !r.find('GF-D01').some(f => f.accepted), 'GF-35 GF-D01 accepted at leak -> not covered, the run fails', { code: r.code, f: r.find('GF-D01'), stderr: r.stderr });
  const ok2 = check({ ...d, accept: [{ rule: 'GF-D01', severity: 'design', why: 'We will use a masking protocol for the cap.' }] });
  ok(ok2.code === 0, 'GF-35 GF-D01 accepted at design -> exit 0', brief(ok2));
}

// ---- GF-36: goal or cap without a value at 1 or 2 hidden seats -> GF-D03
for (const fact of ['at_least_goal', 'at_most_cap']) {
  for (const min of [1, 2]) {
    const r = check(base({ holders: { max: 10 }, rounds: { min_per_round: min }, public: [g(fact)] }));
    ok(r.has('GF-D03') && sev(r, 'GF-D03') === 'design' && r.code === 1, `GF-36 ${fact} without value, rounds of ${min} -> GF-D03, exit 1`, brief(r));
  }
  {
    const r = check(base({ holders: { max: 10 }, rounds: { min_per_round: 3 }, public: [g(fact)] }));
    ok(!r.has('GF-D03') && r.has('GF-N05'), `GF-36 ${fact} without value, rounds of 3 -> no GF-D03, only the GF-N05 note`, brief(r));
  }
  {
    const r = check(base({ holders: { max: 10 }, rounds: { min_per_round: 3 }, public: [g(fact), { fact: 'amount', holders: 2 }] }));
    ok(r.has('GF-D03'), `GF-36 ${fact} without value, rounds of 3 with 2 revealed (1 hidden seat) -> GF-D03`, brief(r));
  }
}
{
  const r = check(base({ holders: { max: 10 }, rounds: { min_per_round: 2 }, amounts: { max: 1000, stored_as: 'commitment' }, public: [g('at_most_cap', 1000)] }));
  ok(!r.has('GF-D03'), 'GF-36 cap with its value, rounds of 2 -> no GF-D03', brief(r));
}
{
  const d = base({ holders: { max: 10 }, rounds: { min_per_round: 2 }, public: [g('at_most_cap')] });
  const yes = check({ ...d, accept: [...L17, { rule: 'GF-D03', about: 'at_most_cap', severity: 'design', why: 'The cap is set by law and published separately.' }] });
  ok(!yes.find('GF-D03').some(f => !f.accepted), 'GF-36 GF-D03 accepted with about and severity design -> accepted', yes.find('GF-D03'));
  const no = run(file({ ...d, accept: [...L17, { rule: 'GF-D03', severity: 'design', why: 'The cap is set by law and published separately.' }] }), []);
  ok(no.code !== 0, 'GF-36 GF-D03 accepted without "about" -> not exit 0', { code: no.code, stderr: no.stderr });
}

// ---- GF-37: a floor equal to amounts.max is a LEAK
const fl = (fact, value) => base({ holders: { max: 10 }, rounds: { min_per_round: 3 }, amounts: { max: 1000, stored_as: 'commitment' }, public: [g(fact, value)] });
for (const [fact, atMax, below] of [['at_least_goal', 3000, 2999], ['at_most_cap', 2999, 2998]]) {
  const a = check(fl(fact, atMax)), b = check(fl(fact, below));
  ok(sev(a, 'GF-L13', 'floor') === 'leak', `GF-37 ${fact} ${atMax}, rounds of 3, max 1000 -> floor of exactly 1000 -> LEAK`, a.find('GF-L13'));
  ok(sev(b, 'GF-L13', 'floor') === 'narrows', `GF-37 ${fact} ${below} -> floor of 999 -> NARROWS`, b.find('GF-L13'));
}

// ---- GF-38: every per-holder in-range answer bounds that holder's amount (GF-L05 kind bound)
const rng = (max, extra = {}) => base({ amounts: { max, stored_as: 'commitment' }, public: [{ fact: 'in_range', when: 'once', bounds_set: 'before', asks: 1 }], ...extra });
{
  const r = check(rng(500));
  ok(sev(r, 'GF-L05', 'bound') === 'narrows' && r.code === 1, 'GF-38 in_range (once, before, asked once) -> GF-L05 bound NARROWS, exit 1', r.find('GF-L05'));
}
{
  const r = check(rng(1));
  ok(sev(r, 'GF-L05', 'bound') === 'leak', 'GF-38 in_range with amounts only 0 or 1 -> GF-L05 bound LEAK', r.find('GF-L05'));
}
{
  const r = check(rng(500, { accept: [...L17, { rule: 'GF-L05', variant: 'bound', severity: 'narrows', why: 'Each holder may learn only that they are in range.' }] }));
  ok(r.code === 0, 'GF-38 GF-L05 bound accepted at narrows -> exit 0', brief(r));
  const up = check(rng(1, { accept: [...L17, { rule: 'GF-L05', variant: 'bound', severity: 'narrows', why: 'Each holder may learn only that they are in range.' }] }));
  ok(up.code === 1, 'GF-38 + GF-35 the same acceptance at amounts.max 1 (now LEAK) -> re-opened, exit 1', brief(up));
}
{
  const r = check(base());
  ok(!r.has('GF-L05'), 'GF-38 no in_range fact -> no GF-L05', brief(r));
}

finish('fifth-review');
