// Held-out tests: guarantees added by the third and fourth outside reviews (revealed amounts in
// floors, near goal/cap pairs, extreme totals, missing goal/cap values, cap + 1 floors, card Lists/Sets).
// covers: GF-27@13cc00
// covers: GF-28@1517b7
// covers: GF-30@906642
// covers: GF-31@b434f4
// covers: GF-33@60f387
// covers: GF-34@679f6d
import { check, base, run, file, ok, finish, brief, L17 } from './_lib.mjs';

const kinds = (r, code) => r.find(code).map(f => f.variant);
const sev = (r, code, variant) => r.find(code).find(f => f.variant === variant)?.severity;
const g = (fact, value) => ({ fact, when: 'once', goal_set: 'before', asks: 1, ...(value === undefined ? {} : { value }) });
// a design without the baseline's GF-L17 acceptances, for tests about GF-L17 itself
const raw = over => { const d = base(over); delete d.accept; return d; };

// ---- GF-27: floors and ceilings count the hidden actors only
{
  // rounds of 3, max 1000, goal 1500: with no revealed actors k = 3, so no floor
  const r = check(base({ holders: { max: 10 }, amounts: { max: 1000, stored_as: 'commitment' }, public: [g('at_least_goal', 1500)] }));
  ok(!r.has('GF-L13'), '(setup) GF-27 rounds of 3, nothing revealed, goal 1500 -> no GF-L13', r.findings);
}
for (const [min, shown] of [[3, 2], [4, 2]]) {
  const r = check(base({ holders: { max: 10 }, rounds: { min_per_round: min }, amounts: { max: 1000, stored_as: 'commitment' },
    public: [g('at_least_goal', 1500), { fact: 'amount', holders: shown }] }));
  ok(r.has('GF-L13'), `GF-27 rounds of ${min} with ${shown} revealed (${min - shown} hidden), goal 1500 -> GF-L13 reported`, r.findings);
}
{
  const r = check(base({ holders: { max: 10 }, rounds: { min_per_round: 3 }, amounts: { max: 1000, stored_as: 'commitment' },
    public: [g('at_most_cap', 2500), { fact: 'amount', holders: 2 }] }));
  ok(r.has('GF-L13'), 'GF-27 rounds of 3 with 2 revealed, cap 2500 -> GF-L13 reported', r.findings);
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
const rm = { operations: ['add', 'remove'], circuits: 'one', remove_rule: { who: 'organiser' } };
{
  const r = check(tot(3, 2, rm)); // (2*2+1)^3 = 125
  ok(sev(r, 'GF-L17', 'all') === 'leak', 'GF-30 with removes, rounds of 3, max 2 -> (2x2+1)^3 = 125 -> all LEAK', r.find('GF-L17'));
}
{
  const r = check(tot(3, 3, rm)); // 7^3 = 343
  ok(sev(r, 'GF-L17', 'all') === 'narrows', 'GF-30 with removes, rounds of 3, max 3 -> 343 -> all NARROWS', r.find('GF-L17'));
}
{
  const r = check(tot(3, 500, { public: [{ fact: 'total', when: 'once' }] }));
  ok(kinds(r, 'GF-L17').includes('all'), 'GF-30 total published once -> GF-L17', r.find('GF-L17'));
}
{
  const r = check(tot(3, 500, { public: [g('at_least_goal', 700), g('at_most_cap', 700)] }));
  ok(r.has('GF-L15') && kinds(r, 'GF-L17').includes('all'), 'GF-30 goal = cap pins the total -> GF-L15 and GF-L17', brief(r));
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
  const r = check(base({ holders: { max: 10 }, rounds: { min_per_round: 4 }, public: [g('at_least_goal', 500), g('at_most_cap', 1499)] }));
  ok(!r.has('GF-D02') && r.code === 0, 'GF-31 goal and cap with both values (far apart, no floors) -> no GF-D02, exit 0', brief(r));
}
{
  const r = check(base({ public: [g('at_most_cap')] }));
  ok(!r.has('GF-D02'), 'GF-31 a cap alone without its value -> no GF-D02 (only the GF-N05 note)', brief(r));
}

// ---- GF-33: a ceiling that leaves only 0 is a LEAK; cap floors from cap + 1
const one = (fact, value) => base({ holders: { max: 8 }, amounts: { max: 1000, stored_as: 'commitment' }, public: [g(fact, value)] });
{
  const r = check(one('at_most_cap', 0));
  ok(sev(r, 'GF-L13', 'ceiling') === 'leak', 'GF-33 cap 0: "under the cap" leaves only 0 -> GF-L13 ceiling LEAK', r.find('GF-L13'));
}
{
  const r = check(one('at_least_goal', 1));
  ok(sev(r, 'GF-L13', 'ceiling') === 'leak', 'GF-33 goal 1: "not met" leaves only 0 -> GF-L13 ceiling LEAK', r.find('GF-L13'));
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
