// Held-out tests: storage choices, yes/no facts, circuit names and identities.
// covers: GF-04@a46bb1
// covers: GF-05@a03d56
// covers: GF-06@8f86e7
// covers: GF-07@e520be
// covers: GF-42@d38170
// (ninth review, re-read against the round-9 text: GF-42 now names the turn of a goal or cap and per_slot; the designs here are a group yes/no with no goal or cap: unchanged.)
// (GF-42: every "everyone paid" now also gets GF-L09 kind floor, so the GF-07 checks name kind "who")
import { check, base, ok, finish, brief } from './_lib.mjs';

// ---- GF-04: amounts that reach the ledger in the clear -> GF-L07; Counter step limit -> GF-L08
for (const stored_as of ['counter', 'public_value', 'shielded_coin', 'unshielded']) {
  const r = check(base({ amounts: { max: 900, stored_as } }));
  ok(r.has('GF-L07'), `GF-04 stored_as ${stored_as} -> GF-L07`, brief(r));
  ok(r.find('GF-L07')[0]?.severity === 'leak', `GF-04 stored_as ${stored_as}: GF-L07 is a leak`, r.find('GF-L07'));
}
for (const stored_as of ['commitment', 'ciphertext']) {
  const r = check(base({ amounts: { max: 900, stored_as } }));
  ok(!r.has('GF-L07'), `GF-04 stored_as ${stored_as} -> no GF-L07`, brief(r));
}
{
  const r = check(base({ amounts: { max: 65535, stored_as: 'counter' } }));
  ok(!r.has('GF-L08'), 'GF-04 Counter with amounts.max 65,535 -> no GF-L08', brief(r));
}
{
  const r = check(base({ amounts: { max: 65536, stored_as: 'counter' } }));
  ok(r.has('GF-L08'), 'GF-04 Counter with amounts.max 65,536 -> GF-L08', brief(r));
  ok(r.find('GF-L08')[0]?.severity === 'limit', 'GF-04 GF-L08 has severity limit', r.find('GF-L08'));
}
{
  const r = check(base({ amounts: { max: 1000000, stored_as: 'commitment' } }));
  ok(!r.has('GF-L08'), 'GF-04 commitments with amounts.max 1,000,000 -> no GF-L08 (not a Counter)', brief(r));
}

// ---- GF-05: goals, caps and ranges
const goal = (fact, o) => ({ fact, when: 'once', goal_set: 'before', asks: 1, ...o });
for (const fact of ['at_least_goal', 'at_most_cap']) {
  {
    const r = check(base({ public: [goal(fact)] }));
    ok(!r.has('GF-L04'), `GF-05 ${fact} set before, asked once, published once -> no GF-L04`, brief(r));
  }
  {
    const r = check(base({ public: [goal(fact, { goal_set: 'after' })] }));
    ok(r.find('GF-L04').some(f => f.severity === 'leak'), `GF-05 ${fact} set after amounts are in -> GF-L04 as a leak`, r.findings);
  }
  {
    const r = check(base({ public: [goal(fact, { asks: 2 })] }));
    ok(r.has('GF-L04'), `GF-05 ${fact} asked twice -> GF-L04`, brief(r));
    ok(r.find('GF-L04').some(f => f.severity === 'narrows'), `GF-05 ${fact} asked twice -> narrows`, r.findings);
  }
  for (const when of ['every_change', 'round_end']) {
    const r = check(base({ public: [goal(fact, { when })] }));
    ok(r.find('GF-L04').some(f => f.severity === 'narrows'), `GF-05 ${fact} published ${when} -> GF-L04 narrows`, r.findings);
  }
}
const range = o => ({ fact: 'in_range', when: 'once', bounds_set: 'before', asks: 1, ...o });
{
  const r = check(base({ public: [range()] }));
  // GF-38 (31d9c1) reports every in-range answer as GF-L05 kind bound; only that kind may appear here
  ok(r.find('GF-L05').every(f => f.variant === 'bound'), 'GF-05 in_range bounds before, asked once, once -> no GF-L05 beyond kind bound', r.find('GF-L05'));
}
{
  const r = check(base({ public: [range({ bounds_set: 'after' })] }));
  ok(r.find('GF-L05').some(f => f.variant === 'after'), 'GF-05 in_range bounds set after -> GF-L05 kind after', brief(r));
}
{
  const r = check(base({ public: [range({ asks: 3 })] }));
  ok(r.find('GF-L05').some(f => f.variant === 'asks'), 'GF-05 in_range asked 3 times -> GF-L05 kind asks', brief(r));
}
{
  const r = check(base({ public: [range({ when: 'every_change' })] }));
  ok(r.find('GF-L05').some(f => f.variant === 'change'), 'GF-05 in_range published every change -> GF-L05 kind change ("Range bounds the same way")', brief(r));
}

// ---- GF-06: separate add and remove circuits -> GF-L06
const addRemove = circuits => base({ holders: { max: 8 }, operations: ['add', 'remove'], circuits, remove_rule: { who: 'holder_own' } });
{
  const r = check(addRemove('separate'));
  ok(r.has('GF-L06'), 'GF-06 add+remove, separate circuits -> GF-L06', brief(r));
  ok(r.find('GF-L06')[0]?.severity === 'narrows', 'GF-06 GF-L06 has severity narrows', r.find('GF-L06'));
}
{
  const r = check(addRemove('one'));
  ok(!r.has('GF-L06'), 'GF-06 add+remove, one circuit -> no GF-L06', brief(r));
}
{
  const r = check(base());
  ok(!r.has('GF-L06'), 'GF-06 adds only -> no GF-L06', brief(r));
}

// ---- GF-07: everyone paid, named holders, per-contract pseudonyms
const paid = per_slot => ({ fact: 'everyone_paid', when: 'round_end', per_slot });
{
  const r = check(base({ public: [paid(true)] }));
  ok(r.find('GF-L09').some(f => f.variant === 'who' && f.severity === 'leak'), 'GF-07 everyone_paid per slot -> GF-L09 kind who (LEAK)', r.find('GF-L09'));
}
{
  const r = check(base({ ids: 'named', public: [paid(false)] }));
  ok(r.find('GF-L09').some(f => f.variant === 'who' && f.severity === 'leak'), 'GF-07 everyone_paid with named holders -> GF-L09 kind who (LEAK)', r.find('GF-L09'));
}
{
  const r = check(base({ public: [paid(false)] }));
  // 0.1.0 expected no GF-L09 at all. GF-42 (0c4a79): "Everyone paid" is reported as a floor under every
  // amount behind a yes (GF-L09, kind floor): NARROWS here (1..500 is left, not one value; with 3 hidden
  // actors a "no" is nobody's 0). GF-07 still holds: nothing shows who paid.
  const l09 = r.find('GF-L09');
  ok(!l09.some(f => f.variant === 'who' || f.variant === 'last'), 'GF-07 group everyone_paid at round end, per-round pseudonyms -> no GF-L09 kind who (or last)', l09);
  ok(l09.length === 1 && l09[0].variant === 'floor' && l09[0].severity === 'narrows', 'GF-42 the same design -> exactly one GF-L09: kind floor, NARROWS (max 500, rounds of 3)', l09);
}
{
  const r = check(base({ ids: 'named' }));
  ok(r.has('GF-L10'), 'GF-07 named holders -> GF-L10', brief(r));
}
{
  const r = check(base({ ids: 'per_contract' }));
  ok(r.has('GF-L10'), 'GF-07 per-contract pseudonyms -> GF-L10', brief(r));
}
for (const ids of ['per_round', 'per_action']) {
  const r = check(base({ ids }));
  ok(!r.has('GF-L10'), `GF-07 ids ${ids} -> no GF-L10`, brief(r));
}

finish('storage-facts');
