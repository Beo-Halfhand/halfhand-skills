#!/usr/bin/env node
// ground-fault: reads a contract design and says, in plain words, what anyone reading the chain can work out from
// what it makes public, alone and in combination. Any quantity, any unit.
//
//   node ground-fault.mjs <design.json | SPEC.md> [--format text|json|spec]
//                         [--shield <midnight-shield.json> --contract <file.compact | folder> ...]
//
// A design is a settings file (format "disclosure-kit/0", see references/settings.md) or a midnight-examples SPEC
// card. --shield compares a settings file with midnight-shield's disclosure map of the real contract
// (`midnight-shield <dir> --print disclosures --format json`, which you run yourself), and --contract reads the code
// itself: is every sealed amount's opening secret, and did midnight-shield see every disclose()? The map can't say.
// Exit 0: nothing found that the design hasn't accepted. 1: findings not accepted. 2: the input can't be read.
// Offline: reads the files named, writes only to stdout and stderr, starts no process, opens no connection.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Span } from './span.mjs';
import { boundsModel, boundsFindings, turnLeak, shape, LIKELY, percent, qty } from './bounds.mjs';
import { readContract } from './seals.mjs';

export const VERSION = '0.2.1';
export const FORMAT = 'disclosure-kit/0';
export const COUNTER_STEP_MAX = 65535;
export const EXACT = 2 ** 50;   // the largest holders.max × amounts.max, goal or cap: sums stay whole numbers below 2^53

const FAILS = new Set(['leak', 'narrows', 'limit', 'design']);
const ORDER = { design: 0, leak: 1, narrows: 2, limit: 3, note: 4 };
const LABEL = { design: 'DESIGN', leak: 'LEAK', narrows: 'NARROWS', limit: 'LIMIT', note: 'NOTE' };
// How much an accept covers: an accept at one rank covers findings at that rank or below.
export const RANK = { narrows: 1, limit: 1, leak: 2, design: 3 };

export class InputError extends Error {}
const bad = (msg) => { throw new InputError(msg); };

// ── settings ────────────────────────────────────────────────────────────────
const STORED = ['commitment', 'ciphertext', 'counter', 'public_value', 'shielded_coin', 'unshielded'];
export const PUBLIC_STORAGE = new Set(['counter', 'public_value', 'shielded_coin', 'unshielded']);
const FACTS = ['total', 'count', 'at_least_goal', 'at_most_cap', 'in_range', 'everyone_paid', 'amount'];
const WHEN = ['every_change', 'round_end', 'once'];
const IDS = ['named', 'per_contract', 'per_round', 'per_action'];
const TOP = ['settings', 'name', 'unit', 'holders', 'rounds', 'operations', 'circuits', 'amounts', 'ids', 'public',
  'sees_amounts', 'remove_rule', 'ledger_fields', 'accept', 'notes'];
const FACT_KEYS = {
  total: ['when'], count: ['when'], amount: ['holders'],
  at_least_goal: ['when', 'goal_set', 'asks', 'value'], at_most_cap: ['when', 'goal_set', 'asks', 'value'],
  in_range: ['when', 'bounds_set', 'asks', 'low', 'high'], everyone_paid: ['when', 'per_slot'],
};
export const CODES = ['GF-L00', 'GF-L01', 'GF-L02', 'GF-L03', 'GF-L04', 'GF-L05', 'GF-L06', 'GF-L07', 'GF-L08',
  'GF-L09', 'GF-L10', 'GF-L11', 'GF-L12', 'GF-L13', 'GF-L14', 'GF-L15', 'GF-L16', 'GF-L17', 'GF-L18', 'GF-L19', 'GF-D01', 'GF-D02', 'GF-D03', 'GF-N01', 'GF-N02', 'GF-N03', 'GF-N04', 'GF-N05', 'GF-N06', 'GF-N07', 'GF-N08', 'GF-N09', 'GF-N10', 'GF-N12', 'GF-N13', 'GF-N14', 'GF-S01', 'GF-S02', 'GF-S03', 'GF-S04'];
export const ABOUT = new Set(['GF-L04', 'GF-L13', 'GF-S01', 'GF-S02', 'GF-S03', 'GF-S04', 'GF-D03']);
export const VARIANTS = { 'GF-L04': ['after', 'asks', 'change', 'round'], 'GF-L05': ['after', 'asks', 'change', 'round', 'bound'],
  'GF-L09': ['who', 'last', 'floor'], 'GF-L10': ['named', 'linked', 'payer'], 'GF-L13': ['floor', 'ceiling', 'member_floor', 'member_ceiling', 'chain', 'member_chain', 'sum', 'member_sum', 'round', 'member_round'], 'GF-L17': ['all', 'member'], 'GF-L18': ['run', 'after_total', 'known_rounds', 'two_answers', 'range'],
  'GF-S04': ['code', 'opening', 'value'] };

const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isInt = (x, min) => Number.isSafeInteger(x) && x >= min;
function keysOnly(obj, allowed, where) {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) bad(`${where}: unknown key "${k}" (allowed: ${allowed.join(', ')})`);
}
function oneOf(v, allowed, where) {
  if (!allowed.includes(v)) bad(`${where}: ${JSON.stringify(v)} is not one of ${allowed.join(', ')}`);
}

/** Checks a settings object and returns it with defaults filled in. Throws InputError naming the bad key. */
export function validate(s) {
  if (!isObj(s)) bad('the settings file must hold one JSON object');
  keysOnly(s, TOP, 'settings');
  if (s.settings !== FORMAT) bad(`settings: "settings" must be "${FORMAT}" (got ${JSON.stringify(s.settings)})`);
  for (const k of ['name', 'unit']) if (s[k] !== undefined && (typeof s[k] !== 'string' || !s[k].trim())) bad(`${k}: must be a non-empty string`);
  if (!isObj(s.holders)) bad('holders: required, e.g. { "max": 12 }');
  keysOnly(s.holders, ['max'], 'holders');
  if (!isInt(s.holders.max, 1)) bad('holders.max: must be a whole number, 1 or more');
  if (s.rounds !== undefined && s.rounds !== null) {
    if (!isObj(s.rounds)) bad('rounds: must be an object like { "min_per_round": 3 }, or left out');
    keysOnly(s.rounds, ['min_per_round'], 'rounds');
    if (!isInt(s.rounds.min_per_round, 1)) bad('rounds.min_per_round: must be a whole number, 1 or more');
  }
  if (!Array.isArray(s.operations) || !s.operations.length) bad('operations: required, ["add"] or ["add", "remove"]');
  for (const [i, o] of s.operations.entries()) oneOf(o, ['add', 'remove'], `operations[${i}]`);
  if (new Set(s.operations).size !== s.operations.length) bad('operations: listed twice');
  if (!s.operations.includes('add')) bad('operations: must include "add"');
  const removes = s.operations.includes('remove');
  if (removes) oneOf(s.circuits, ['one', 'separate'], 'circuits (required when "remove" is an operation)');
  else if (s.circuits !== undefined) oneOf(s.circuits, ['one', 'separate'], 'circuits');
  if (!isObj(s.amounts)) bad('amounts: required, e.g. { "max": 500, "stored_as": "commitment" }');
  keysOnly(s.amounts, ['max', 'stored_as'], 'amounts');
  if (!isInt(s.amounts.max, 1)) bad('amounts.max: must be a whole number, 1 or more');
  oneOf(s.amounts.stored_as, STORED, 'amounts.stored_as');
  // Every sum the checker forms is at most a few times holders.max × amounts.max; past 2^50 whole numbers stop being
  // exact, and a bound that is off by one is a wrong finding.
  if (s.holders.max * s.amounts.max > EXACT) bad(`amounts.max: holders.max × amounts.max is ${s.holders.max * s.amounts.max}, more than ground-fault can add up exactly (${EXACT}); use a larger unit`);
  oneOf(s.ids, IDS, 'ids');
  if (!Array.isArray(s.public)) bad('public: required, a list of facts (it may be empty: [])');
  const seen = new Set();
  s.public.forEach((f, i) => {
    const w = `public[${i}]`;
    if (!isObj(f)) bad(`${w}: must be an object like { "fact": "total", "when": "round_end" }`);
    oneOf(f.fact, FACTS, `${w}.fact`);
    if (seen.has(f.fact)) bad(`${w}: the fact "${f.fact}" is listed twice; give it once`);
    seen.add(f.fact);
    keysOnly(f, ['fact', ...FACT_KEYS[f.fact]], w);
    if (FACT_KEYS[f.fact].includes('when')) {
      oneOf(f.when, WHEN, `${w}.when`);
      if (f.when === 'round_end' && !s.rounds) bad(`${w}.when: "round_end" needs a "rounds" setting`);
    }
    if (f.fact === 'at_least_goal' || f.fact === 'at_most_cap') {
      oneOf(f.goal_set, ['before', 'after'], `${w}.goal_set`);
      if (!isInt(f.asks, 1)) bad(`${w}.asks: how many times the question is answered; a whole number, 1 or more`);
      if (f.value !== undefined && !isInt(f.value, 0)) bad(`${w}.value: the goal or cap itself, a whole number, 0 or more`);
      if (f.value > EXACT) bad(`${w}.value: ${f.value} is more than ground-fault can add up exactly (${EXACT}); use a larger unit`);
    }
    if (f.fact === 'in_range') {
      oneOf(f.bounds_set, ['before', 'after'], `${w}.bounds_set`);
      if (!isInt(f.asks, 1)) bad(`${w}.asks: how many times the question is answered; a whole number, 1 or more`);
      if ((f.low === undefined) !== (f.high === undefined)) bad(`${w}: give both "low" and "high" (the range's bounds), or neither`);
      if (f.low !== undefined && !(isInt(f.low, 0) && isInt(f.high, 0) && f.low <= f.high && f.high <= s.amounts.max)) bad(`${w}.low / high: the range's bounds, whole numbers with 0 <= low <= high <= amounts.max (${s.amounts.max})`);
    }
    if (f.fact === 'everyone_paid' && typeof f.per_slot !== 'boolean') bad(`${w}.per_slot: must be true or false`);
    if (f.fact === 'amount' && f.holders !== 'all' && !isInt(f.holders, 0)) bad(`${w}.holders: "all", or how many holders have their amounts made public`);
    if (f.fact === 'amount' && isInt(f.holders, 0) && f.holders > s.holders.max) bad(`${w}.holders: ${f.holders} is more than holders.max (${s.holders.max})`);
  });
  oneOf(s.sees_amounts, ['nobody', 'organiser', 'auditor'], 'sees_amounts');
  if (removes) {
    if (!isObj(s.remove_rule)) bad('remove_rule: required when "remove" is an operation, e.g. { "who": "holder_own" }');
    keysOnly(s.remove_rule, ['who', 'whole'], 'remove_rule');
    oneOf(s.remove_rule.who, ['holder_own', 'organiser', 'anyone'], 'remove_rule.who');
    if (s.remove_rule.whole !== undefined && typeof s.remove_rule.whole !== 'boolean') bad('remove_rule.whole: true or false (can a remove take back exactly one earlier add?)');
  } else if (s.remove_rule !== undefined) bad('remove_rule: only used when "remove" is an operation');
  if (s.ledger_fields !== undefined) {
    if (!isObj(s.ledger_fields)) bad('ledger_fields: must map a ledger field name to the fact it holds');
    for (const [k, v] of Object.entries(s.ledger_fields)) {
      if (typeof v !== 'string' || !(FACTS.includes(v) || /^other:\s*\S/.test(v))) bad(`ledger_fields.${k}: must be a fact name (${FACTS.join(', ')}) or "other: <why it is public>"`);
    }
  }
  if (s.accept !== undefined) {
    if (!Array.isArray(s.accept)) bad('accept: must be a list of { "rule": "GF-L06", "why": "..." }');
    s.accept.forEach((a, i) => {
      if (!isObj(a)) bad(`accept[${i}]: must be { "rule": ..., "why": ... }`);
      keysOnly(a, ['rule', 'variant', 'about', 'severity', 'why'], `accept[${i}]`);
      oneOf(a.rule, CODES, `accept[${i}].rule`);
      // Every accept names the severity it covers. A finding whose severity rises above it re-opens, so accepting a
      // NARROWS never accepts the LEAK the same rule gives when the settings change.
      oneOf(a.severity, ['narrows', 'limit', 'leak', 'design'], `accept[${i}].severity (the severity you accept, as the report shows it)`);
      // A rule with several kinds of finding is accepted one kind at a time, so accepting a bound never accepts a leak.
      if (VARIANTS[a.rule]) oneOf(a.variant, VARIANTS[a.rule], `accept[${i}].variant (${a.rule} has several kinds; name the one you accept)`);
      else if (a.variant !== undefined) bad(`accept[${i}].variant: ${a.rule} has only one kind; leave "variant" out`);
      // A rule that can fire for several facts or fields is accepted for one at a time ("about").
      if (ABOUT.has(a.rule)) { if (typeof a.about !== 'string' || !a.about.trim()) bad(`accept[${i}].about: ${a.rule} can fire for several facts or fields; name the one you accept (a fact like "at_most_cap", a ledger field, or for GF-S03 the words in quotes in the finding)`); }
      else if (a.about !== undefined) bad(`accept[${i}].about: ${a.rule} is about the whole design; leave "about" out`);
      if (a.rule.startsWith('GF-N')) bad(`accept[${i}].rule: ${a.rule} is a note; notes never fail, so there is nothing to accept`);
      if (typeof a.why !== 'string' || a.why.trim().length < 3) bad(`accept[${i}].why: say why this is acceptable (a sentence)`);
      const twin = s.accept.findIndex((x) => isObj(x) && x.rule === a.rule && x.variant === a.variant && x.about === a.about);
      if (twin < i) bad(`accept[${i}]: the same finding is accepted twice (also accept[${twin}]); keep one`);
    });
  }
  if (s.notes !== undefined && typeof s.notes !== 'string') bad('notes: must be a string');
  return { ...s, unit: s.unit || 'units', name: s.name || 'unnamed design', rounds: s.rounds || null, accept: s.accept || [] };
}

const fact = (s, name) => s.public.find((f) => f.fact === name);
const WHEN_ORDER = ['every_change', 'round_end', 'once'];
/** How far apart a goal and a cap with values are, when two of their answers pin the total closer than one amount
 *  can move it (0 = exactly). null when they don't. With the cap at or above the goal the two answers are "met" and
 *  "under the cap" (goal..cap). With the cap below the goal they are "not met" and "over the cap" (cap + 1..goal − 1);
 *  a cap one below the goal leaves nothing in between, so there the two facts say the same thing and pin nothing. */
export function boundsGap(s) {
  const g = fact(s, 'at_least_goal'), c = fact(s, 'at_most_cap');
  if (!g || !c || g.value === undefined || c.value === undefined) return null;
  const w = c.value >= g.value ? c.value - g.value : g.value - c.value - 2;
  return w >= 0 && w < s.amounts.max ? w : null;
}
/** The two answers that pin the total, and the lowest total they allow. */
const pairAnswers = (s) => { const g = fact(s, 'at_least_goal'), c = fact(s, 'at_most_cap'); return c.value >= g.value ? { words: 'two yes answers', from: g.value } : { words: 'a "not met" and an "over the cap"', from: c.value + 1 }; };
/** A goal and a cap that pin the total (exactly, or to within less than one amount): model the pair as a total, so
 *  every combination with it is checked. Amounts worked out from it are then known to within the gap. The pair pins
 *  the total when both are answered, so as often as the less frequent of the two. A total the design publishes
 *  anyway is merged with it, never a reason to skip it: the model's total is public as often as the more frequent of
 *  the real total and the pair. */
export function withBoundsTotal(s) {
  const g = fact(s, 'at_least_goal'), c = fact(s, 'at_most_cap'), real = fact(s, 'total');
  if (boundsGap(s) === null) return s;
  const pair = Math.max(WHEN_ORDER.indexOf(g.when), WHEN_ORDER.indexOf(c.when));
  if (real && WHEN_ORDER.indexOf(real.when) <= pair) return s;   // the real total is public at least as often
  return { ...s, public: [...s.public.filter((f) => f.fact !== 'total'), { fact: 'total', when: WHEN_ORDER[pair], from_pair: true }] };
}

// ── the model: hidden changes as unknowns, public facts as linear equations ─────
const LETTER = (i) => String.fromCharCode(65 + i);

/** Builds a small worst-case model of the design: the smallest round the settings allow, holding as many revealed
 *  actors as it can, then a round with everyone; every operation once per actor per round. */
export function buildModel(s, { closeEarly = false } = {}) {
  const amt = fact(s, 'amount');
  const revealed = !amt ? 0 : amt.holders === 'all' ? s.holders.max : Math.min(amt.holders, s.holders.max);
  const hiddenReal = s.holders.max - revealed;
  // Revealed amounts are known numbers: subtracting one or a hundred of them from a total works the same, so all the
  // revealed actors in a round are one stand-in, holder 0 (never a target). Hidden holders: a total over 1 hidden
  // actor leaks to anyone, over 2 to a member who knows their own, over 3 or more to neither, so 4 hidden holders
  // show every case. The worst round is the smallest the settings allow with as many revealed actors in it as there
  // can be (all but one of its seats); the insider (a member who knows their own changes) sits in it.
  const P = revealed > 0 ? 1 : 0;
  const hm = Math.min(hiddenReal, 4);
  const hiddenIds = Array.from({ length: hm }, (_, j) => P + j);
  const insider = P + hm - 1;
  const rounds = [];
  let small = null;
  if (s.rounds) {
    const k = Math.min(s.rounds.min_per_round, s.holders.max);
    const r0 = Math.min(revealed, k - 1), h0 = Math.min(k - r0, hiddenReal, hm);
    small = { seats: k, revealed: r0, hidden: k - r0 > hm ? k - r0 : h0 };
    rounds.push([...(r0 > 0 ? [0] : []), ...hiddenIds.slice(hm - h0)]);   // the smallest round, worst case
    if (!closeEarly) rounds.push([...(P ? [0] : []), ...hiddenIds]);      // then everyone (or the contract closes here)
  } else rounds.push([...(P ? [0] : []), ...hiddenIds]);
  const ops = s.operations.includes('remove') ? ['add', 'remove'] : ['add'];
  const unknowns = [];
  rounds.forEach((actors, r) => actors.forEach((h) => ops.forEach((op) => unknowns.push({ round: r, holder: h, op }))));
  const n = unknowns.length;
  const row = (pred) => unknowns.map((u) => (pred(u) ? (u.op === 'remove' ? -1 : 1) : 0));
  const one = (i) => unknowns.map((_, j) => (j === i ? 1 : 0));
  const families = {};
  if (PUBLIC_STORAGE.has(s.amounts.stored_as)) families.storage = unknowns.map((_, i) => one(i));
  const total = fact(s, 'total');
  if (total) {
    if (total.when === 'every_change') families.total = unknowns.map((_, i) => row((u) => unknowns.indexOf(u) <= i));
    else if (total.when === 'round_end') families.total = rounds.map((_, r) => row((u) => u.round <= r));
    else families.total = [row(() => true)];
  }
  if (P) families.amounts = unknowns.flatMap((u, i) => (u.holder === 0 ? [one(i)] : []));
  const own = hm ? unknowns.flatMap((u, i) => (u.holder === insider ? [one(i)] : [])) : [];
  const targets = unknowns.flatMap((u, i) => (u.holder < P ? [] : [{ ...u, kind: 'change', vec: one(i) }]));
  if (ops.length === 2) rounds.forEach((actors, r) => actors.forEach((h) => { if (h >= P) targets.push({ round: r, holder: h, kind: 'net',
    vec: unknowns.map((u) => (u.round === r && u.holder === h ? (u.op === 'remove' ? -1 : 1) : 0)) }); }));
  if (rounds.length === 2) for (const h of hiddenIds) {   // a holder's lifetime net over every round (a total once gives it)
    const vec = unknowns.map((u) => (u.holder === h ? (u.op === 'remove' ? -1 : 1) : 0));
    if (vec.filter((v) => v).length > 1) targets.push({ round: -1, holder: h, kind: 'lifetime', vec });
  }
  const who = `${s.holders.max} holder${s.holders.max === 1 ? '' : 's'}${revealed ? `, ${revealed} with amounts revealed` : ''}`;
  const shape = closeEarly ? `closing after its smallest round of ${small.seats} actor${small.seats === 1 ? '' : 's'}` : small ? `2 rounds, the first with ${small.seats} actor${small.seats === 1 ? '' : 's'} (the fewest allowed)${small.revealed ? `, ${small.revealed} of them revealed` : ''}` : 'one pool, no rounds';
  return { n, unknowns, rounds, families, own, targets, shown: P, insider, hidden: hm,
    describe: `${who}; ${shape}; ${ops.join(' and ')} once per actor per round` };
}

const spanOf = (n, rows) => { const s = new Span(n); for (const r of rows) s.add(r); return s; };
function subsets(list) {   // every non-empty subset, smallest first
  const out = [];
  for (let m = 1; m < 1 << list.length; m++) out.push(list.filter((_, i) => m & (1 << i)));
  return out.sort((a, b) => a.length - b.length);
}
const describeTarget = (t, m) => {
  const who = `hidden holder ${LETTER(t.holder - m.shown)}`;
  const when = m.rounds.length === 2 ? ` in round ${t.round + 1}` : '';
  if (t.kind === 'lifetime') return `${who}'s total over all rounds`;
  return t.kind === 'net' ? `${who}'s net change${when}` : `${who}'s ${t.op}${when}`;
};

/** Which hidden values the public facts pin down exactly, and which facts it takes. */
export function solve(s, m = buildModel(s)) {
  const fams = Object.keys(m.families);
  const spans = new Map(subsets(fams).map((sub) => [sub.join('+'), { sub, span: spanOf(m.n, sub.flatMap((f) => m.families[f])) }]));
  const all = fams.length ? spans.get(fams.join('+')).span : spanOf(m.n, []);
  const withOwn = spanOf(m.n, [...fams.flatMap((f) => m.families[f]), ...m.own]);
  const out = [];
  for (const t of m.targets) {
    if (all.contains(t.vec)) {
      const need = [...spans.values()].find(({ span }) => span.contains(t.vec)).sub;
      out.push({ target: t, need, audience: 'outsider', desc: describeTarget(t, m) });
    } else if (t.holder !== m.insider && withOwn.contains(t.vec)) out.push({ target: t, need: [...fams, 'own'], audience: 'member', desc: describeTarget(t, m) });
  }
  return out;
}

// ── findings ──────────────────────────────────────────────────────────────────
const F = (code, severity, what, why, fix, extra = {}) => ({ code, severity, what, why, fix, ...extra });

/** Turns solved values into findings. `results` defaults to solve(s, m); tests pass their own to reach GF-L00. */
export function linearFindings(s, m, results = solve(s, m)) {
  const total = fact(s, 'total');
  const groups = new Map();
  for (const r of results) {
    const need = r.need.join('+');
    let code;
    if (r.audience === 'member') code = 'GF-L11';
    else if (r.need.includes('storage')) code = 'GF-L07';
    else if (need === 'total' && total) code = total.when === 'every_change' ? 'GF-L01' : 'GF-L02';
    else if (need === 'amounts+total' || need === 'total+amounts') code = 'GF-L03';
    else code = 'GF-L00';
    if (!groups.has(code)) groups.set(code, { need: new Set(), examples: [] });
    const g = groups.get(code);
    r.need.forEach((x) => g.need.add(x));
    g.examples.push(r.desc || describeTarget(r.target, m));
  }
  const u = s.unit, out = [];
  const ex = (code) => { const e = groups.get(code).examples; return `In the model (${m.describe}): ${e.slice(0, 3).join('; ')}${e.length > 3 ? `; and ${e.length - 3} more` : ''}.`; };
  if (groups.has('GF-L07')) {
    const how = { counter: 'a Counter\'s increment and decrement amounts are arguments to a ledger operation, and those are public',
      public_value: 'each amount is written to the ledger in the clear',
      shielded_coin: 'the contract holds each coin, and a coin the contract can spend later is stored whole, value included',
      unshielded: 'an unshielded payment shows its amount and the payer\'s address' }[s.amounts.stored_as];
    out.push(F('GF-L07', 'leak', `Anyone can read every single amount in ${u}${s.amounts.stored_as === 'unshielded' ? ', and who paid it' : ''}.`,
      `amounts.stored_as is "${s.amounts.stored_as}": ${how}. ${ex('GF-L07')}`,
      'Store each amount as a commitment ("stored_as": "commitment") and publish only the facts you choose.'));
  }
  if (groups.has('GF-L01')) out.push(F('GF-L01', 'leak', `Anyone can work out every single change in ${u}.`,
    `${total.from_pair ? 'The goal and the cap, both answered after every change, pin the total after every change' : 'The total is public after every change'}, so each change is the difference between two totals. ${ex('GF-L01')}`,
    'Publish the total at the end of each round ("when": "round_end") and set rounds.min_per_round to 3 or more.'));
  if (groups.has('GF-L02')) out.push(F('GF-L02', 'leak', `Anyone can work out what one actor added or removed, in ${u}.`,
    `${s.rounds ? `A round may close with only ${Math.min(s.rounds.min_per_round, s.holders.max)} actor${Math.min(s.rounds.min_per_round, s.holders.max) === 1 ? '' : 's'}, and its total` : 'With a single holder, the total'} is then that actor's own amount. ${ex('GF-L02')}`,
    'Set rounds.min_per_round to 3 or more, so a round with fewer actors publishes nothing (the contract must enforce this).'));
  if (groups.has('GF-L03')) out.push(F('GF-L03', 'leak', `Anyone can work out the one amount that isn't revealed, in ${u}.`,
    `The total is public and every other actor's amount is revealed, so the last one is the total minus the rest. ${ex('GF-L03')}`,
    'Keep at least 3 actors\' amounts hidden in every published total: reveal fewer amounts, or stop publishing the total.'));
  if (groups.has('GF-L11')) out.push(F('GF-L11', 'leak', `A member who knows their own amount can work out another member's amount, in ${u}.`,
    `A published total covers only two actors, so each one subtracts their own amount from it. ${ex('GF-L11')}`,
    'Set rounds.min_per_round to 3 or more.'));
  if (groups.has('GF-L00')) out.push(F('GF-L00', 'leak', `Anyone can work out single amounts by combining the public facts (${[...groups.get('GF-L00').need].join(', ')}).`,
    `No one fact gives it away; together they do. ${ex('GF-L00')}`,
    'Publish fewer of these facts, or publish them less often, until no single amount can be solved for.'));
  return out;
}

function ruleFindings(s, sm = s) {
  const u = s.unit, out = [];
  const removes = s.operations.includes('remove');
  const total = fact(s, 'total'), goal = fact(s, 'at_least_goal'), cap = fact(s, 'at_most_cap');
  // Revealed amounts are known numbers: subtract them and only the hidden actors are left. The worst round-end or
  // closing answer has as many revealed actors behind it as the smallest round can hold, so the fewest hidden ones
  // (`fewest`; 0 when every holder is revealed). What each yes/no then says about one amount is bounds.mjs's job.
  const { kMin, hidden, fewest: kh, beside: r0, low, span } = shape(s);
  // With amounts public anyway, or nobody hidden, there is no hidden amount for an answer to say anything about.
  const open = hidden > 0 && !PUBLIC_STORAGE.has(s.amounts.stored_as);
  const model = boundsModel(s);   // empty when nobody is hidden
  for (const name of ['at_least_goal', 'at_most_cap']) {
    const f = fact(s, name);
    if (!f) continue;
    const word = name === 'at_least_goal' ? 'goal' : 'cap';
    // L4 (round 9): with one answer nobody asks again; whoever sets the goal places it where the answer says most.
    if (f.goal_set === 'after') out.push(F('GF-L04', 'leak', f.asks > 1 ? `Anyone can find the total in ${u}, by asking again with a different ${word}.` : `Whoever sets the ${word} can test the total in ${u} at a value of their choice.`,
      f.asks > 1 ? `The ${word} can be set after amounts are in, so each yes/no halves the range the total can be in.` : `The ${word} can be set after amounts are in, so its one yes/no answers a question picked with the amounts in view (is the total at least this?).`,
      `Fix the ${word} before anyone adds ("goal_set": "before") and answer it once ("asks": 1).`, { variant: 'after', about: name }));
    else if (f.asks > 1) out.push(F('GF-L04', open && turnLeak(model, name) ? 'leak' : 'narrows', `Anyone can narrow down the total in ${u}: ${f.asks} answers give up to ${f.asks} bits about it${turnLeak(model, name) ? `; an answer can come after any change, and the change that turns it is then exactly ${qty(turnLeak(model, name).lo, u)}` : ''}.`,
      `The ${word} question is answered ${f.asks} times. The settings don't say when, so ground-fault takes it that an answer can come after any change (GF-L13 is worked out that way too).`, `Answer it once ("asks": 1).`, { variant: 'asks', about: name }));
    // The answer turning (no to yes, under to over) says what came in since the last answer adds up to 1 or more.
    // When that is one hidden amount and amounts are 0 or 1, it is that amount (bounds.mjs, the "flip" moment).
    const flip = turnLeak(model, name, f.when === 'round_end' ? 'turnround' : 'turn');   // the change, or the round, that turns the answer
    const turns = open && !(name === 'at_least_goal' && f.value === 0);   // a goal of 0 is met from the start; with nothing hidden there is nothing to cross it
    if (!turns) { /* no "which change crossed it" finding */ } else if (f.when === 'every_change') out.push(F('GF-L04', flip ? 'leak' : 'narrows', flip ? `Anyone can tell which change crossed the ${word}, and that change was exactly ${qty(flip.lo, u)}: one ${flip.lo > 0 ? 'more' : 'less'} is all a change can be.` : `Anyone can tell which change crossed the ${word}, and that it was at least the gap left before it.`,
      `The yes/no is public after every change, so the change where it flips is the one that crossed.`,
      `Publish it at the end of each round, or once at the close ("when": "round_end" or "once").`, { variant: 'change', about: name }));
    else if (f.when === 'round_end') out.push(F('GF-L04', flip ? 'leak' : 'narrows', flip ? `${flip.knows.own ? 'A member who knows their own amount' : 'Anyone'} can tell in which round the total crossed the ${word}, and when one ${flip.knows.own ? 'other ' : ''}hidden actor is behind that round, that their amount was exactly ${qty(1, u)}.` : `Anyone can tell in which round the total crossed the ${word}, which bounds that round's total in ${u}.`,
      flip ? `The yes/no is public at the end of every round. A round can hold one hidden actor${flip.knows.own ? ' beside the member' : ''}${flip.knows.revealed ? ' and revealed ones' : ''}, and amounts are 0 or 1, so a round that crosses the ${word} on that actor alone shows a 1.` : `The yes/no is public at the end of every round.`, `Publish it once at the close ("when": "once"), or accept it.`, { variant: 'round', about: name }));
    // Without the value nothing can be said about one amount. That is a note when 3 or more hidden actors stand
    // behind every answer, and a design finding when 1 or 2 can: a fact published after every change has one change
    // behind its first answer, whatever the rounds are.
    const few = f.when === 'every_change' || f.asks > 1 ? 1 : kh;
    if (f.value === undefined && open) out.push(F('GF-D03', 'design',
      few <= 2 && s.rounds ? `Give the ${word}'s value: only ${few} hidden actor${few === 1 ? '' : 's'} can be behind one answer, so its yes/no can bound ${few === 1 ? 'that actor\'s amount' : 'their amounts'}.`
        : `Give the ${word}'s value: without it nothing can be said about what its yes/no tells of one amount.`,
      `${few === 1 && s.rounds ? 'An answer can come after a single change' : s.rounds ? `The smallest round allows ${kMin} actor${kMin === 1 ? '' : 's'}${r0 ? `, ${r0} of them revealed` : ''}` : 'There are no rounds'}. Whether an answer puts a floor or a ceiling under an amount, for anyone or for a member who knows their own, and how likely an exact amount is, all depend on the value (GF-L13).`,
      `Add "value" to the ${name} fact.`, { about: name }));
  }
  // What the yes/no answers and "everyone paid" say about one hidden amount, for every group the settings allow.
  if (open) out.push(...boundsFindings(s, model));
  if (open && removes && [goal, cap].some((f) => f && f.value !== undefined)) out.push(F('GF-N08', 'note',
    'With removes, what a goal or cap says about one amount is checked for one round only.',
    'Over several rounds a holder\'s net change is not bounded the same way (a remove can take back what an earlier round added), and ground-fault does not follow it.',
    'Check by hand a goal or cap that takes several rounds to reach.'));
  // M2 (round 9): a holder's range and a round's "paid" are each checked on their own (README "What it can't do").
  if (open && fact(s, 'in_range') && fact(s, 'everyone_paid')) out.push(F('GF-N09', 'note', 'In-range answers and "everyone paid" are each checked on their own, not together.',
    'A holder\'s range and a round\'s "paid" can together leave one value (a range whose low end is 1, beside a "no"); ground-fault does not join them.',
    'Check the pair by hand, or publish only one of them.'));
  const range = fact(s, 'in_range'), sums = [total && 'the total', goal && 'the goal\'s answer', cap && 'the cap\'s answer'].filter(Boolean);
  if (open && range && sums.length) out.push(F('GF-L18', 'limit', `Each holder's in-range answer and ${sums.join(' and ')} are not counted together, so a LEAK can be missing here.`,
    'The answers say on which side of the bounds each hidden amount is, and that leaves fewer ways to make up the same sum. The figures given for the sum alone are then too low.',
    'Publish one or the other, or work out by hand how often the two together leave one value.', { variant: 'range' }));
  if (s.ids === 'per_action' && s.rounds) out.push(F('GF-N13', 'note', 'With "ids": "per_action" nothing on the chain shows that two actions in a round come from two people.',
    `Every figure here counts at least ${s.rounds.min_per_round} different holders a round. One person acting ${s.rounds.min_per_round} times fills a round just as well, and then the round hides nothing.`,
    'Make the contract allow one action per person per round (a marker made from their secret and the round number), or use "per_round".'));
  const M1 = s.amounts.max === 1;
  if (range) {
    // What one answer says about that holder's amount. With the bounds: a yes that leaves one value (low = high), a no
    // that leaves one (every value but one is in range), judged by how likely (GF-49). Without them: with 3 values or
    // fewer every range that says anything leaves one value for some answer; beyond that it depends on the bounds.
    const values = s.amounts.max + 1, known = range.low !== undefined;
    const width = known ? range.high - range.low + 1 : null;
    const ways = known ? (width === 1 ? 1 : 0) + (values - width === 1 ? 1 : 0) : null;
    // Every hidden holder gets an answer, so the chance that some answer leaves one value is 1 − (1 − ways/values)^holders.
    const some = known ? 1 - (1 - ways / values) ** hidden : null;
    const exact = known ? ways > 0 && some >= LIKELY : values <= 3;
    if (open && !(known && width === values)) out.push(F('GF-L05', exact ? 'leak' : 'narrows',
      exact ? `Each holder's in-range answer can be their amount itself, in ${u}.` : `Each holder's in-range answer bounds that holder's own amount, in ${u}.`,
      known ? `The range is ${range.low} to ${range.high} of 0 to ${s.amounts.max}. ${ways ? `${width === 1 ? 'A yes' : 'A no'}${ways === 2 ? ' and a no each leave' : ' leaves'} one value: ${ways} in ${values} for each holder if amounts were spread evenly, so about ${percent(some)}% for at least one of ${hidden} hidden holder${hidden === 1 ? '' : 's'}${exact ? '' : ': rare, but certain when it happens'}.` : `A yes leaves ${width} values and a no ${values - width}.`}`
        : exact ? `Amounts take ${values} values, so any range that leaves out some of them leaves one value for a yes or for a no.` : 'Inside or outside the bounds is public for every holder who answers, so anyone learns which side of each bound that amount is on. The bounds aren\'t in the settings, so ground-fault can\'t say how narrow that is: a range one value wide is the amount itself.',
      known ? 'Widen the range, publish a group fact instead (a goal, or "everyone paid"), or accept it.' : 'Give the range\'s "low" and "high" to have it checked, publish a group fact instead (a goal, or "everyone paid"), or accept it.', { variant: 'bound' }));
    if (range.bounds_set === 'after') out.push(F('GF-L05', 'leak', `Anyone can find a holder's amount in ${u}, by asking again with different bounds.`,
      'The bounds can be set after the amount is sealed, so each answer halves where it can be.',
      'Fix the bounds before anyone seals ("bounds_set": "before") and answer once ("asks": 1).', { variant: 'after' }));
    else if (range.asks > 1) out.push(F('GF-L05', 'narrows', `Anyone can narrow down a holder's amount in ${u}: ${range.asks} answers give up to ${range.asks} bits.`,
      `The range question is answered ${range.asks} times.`, 'Answer it once ("asks": 1).', { variant: 'asks' }));
    if (range.when === 'every_change') out.push(F('GF-L05', 'narrows', `Anyone can tell when a holder's amount moved across a bound.`,
      'The in-range answer is published again after every change, which is asking again each time.', 'Publish it once ("when": "once").', { variant: 'change' }));
    else if (range.when === 'round_end') out.push(F('GF-L05', 'narrows', `Anyone can tell in which round a holder's amount moved across a bound.`,
      'The in-range answer is published again every round.', 'Publish it once ("when": "once"), or accept it.', { variant: 'round' }));
  }
  if (removes && s.circuits === 'separate') out.push(F('GF-L06', 'narrows', 'Anyone can tell whether each change was an add or a remove, and when it happened.',
    'Adds and removes go through different circuits, and the circuit each transaction calls is public (the indexer shows its entry point).',
    'Use one circuit for both directions ("circuits": "one"), with the sign kept inside the proof.'));
  if (s.amounts.stored_as === 'counter' && s.amounts.max > COUNTER_STEP_MAX) out.push(F('GF-L08', 'limit',
    `Amounts up to ${qty(s.amounts.max, u)} can't go through a Counter in one step.`,
    `Counter increment and decrement take a Uint<16>: at most ${COUNTER_STEP_MAX} per call. Splitting into several calls shows roughly how large each amount is.`,
    `Lower amounts.max to ${COUNTER_STEP_MAX} or less, or store amounts as commitments.`));
  const paid = fact(s, 'everyone_paid');
  if (paid) {
    if (paid.per_slot || s.ids === 'named') out.push(F('GF-L09', 'leak', 'Anyone can see who has paid and who has not.',
      paid.per_slot ? 'Each slot\'s paid/not paid is public.' : 'Holders are named, so each payment shows whose it is.',
      'Publish one yes/no for the whole group ("per_slot": false) and use pseudonyms ("ids": "per_round").', { variant: 'who' }));
    if (paid.when === 'every_change') out.push(F('GF-L09', 'narrows', 'Anyone can tell when the last payment landed.',
      'The yes/no is public after every change, so it turns true at the last payment.',
      'Publish it at the end of the round ("when": "round_end").', { variant: 'last' }));
  }
  if (s.ids === 'named') out.push(F('GF-L10', 'leak', 'Anyone can see who did each action.',
    'Each holder has a public name or slot, so every add' + (removes ? ' and remove' : '') + ' is tied to a person.',
    'Use pseudonyms ("ids": "per_round" or "per_action") and keep the roster off the chain.', { variant: 'named' }));
  else if (s.ids === 'per_contract') out.push(F('GF-L10', 'narrows', 'Anyone can link all of one holder\'s actions to each other (not to a person).',
    `A holder uses the same pseudonym for the life of the contract${removes && s.remove_rule.who === 'holder_own' ? ', and removing their own amount ties each remove to their adds' : ''}.`,
    'Use "ids": "per_round" (or "per_action"), so actions in different rounds can\'t be linked.', { variant: 'linked' }));
  if (s.amounts.stored_as === 'unshielded') out.push(F('GF-L10', 'leak', 'Anyone can see which wallet paid each amount.',
    'An unshielded payment shows the payer\'s address, whatever pseudonym the contract uses.',
    'Take payments as shielded coins, or accept that payers are public.', { variant: 'payer' }));
  const gap = open ? boundsGap(s) : null;
  if (gap !== null && gap > 0) out.push(F('GF-L16', 'leak',
    `The goal (${goal.value}) and the cap (${cap.value}) leave ${gap + 1} totals between them, fewer than one amount can move it, so ${pairAnswers(s).words} put the total within ${qty(gap, u)}.`,
    `${cap.value >= goal.value ? 'At least the goal and at most the cap' : 'Under the goal and over the cap'} leave the totals from ${pairAnswers(s).from} to ${pairAnswers(s).from + gap}. ground-fault then checks it as a public total: any amount it can work out is known to within ${gap}.`,
    `Use a goal or a cap, or set ${cap.value >= goal.value ? `the cap at least amounts.max (${s.amounts.max}) above the goal` : `the goal at least amounts.max + 2 (${s.amounts.max + 2}) above the cap`}; or accept it.`));
  if (gap === 0) out.push(F('GF-L15', 'leak',
    cap.value === goal.value ? `The goal and the cap are the same number (${goal.value}), so two yes answers publish the total exactly, in ${u}.`
      : `The cap (${cap.value}) is two below the goal (${goal.value}), so a "not met" and an "over the cap" publish the total exactly (${cap.value + 1}), in ${u}.`,
    `${cap.value === goal.value ? 'At least the goal and at most the cap means exactly the value' : 'Under the goal and over the cap leaves one total'}. ground-fault then checks it as a public total.`,
    'Use a goal or a cap, not both this close; or accept that the total is public when both answers come.'));
  if (removes && ((s.remove_rule.who === 'holder_own' && s.remove_rule.whole !== false) || s.remove_rule.whole === true) && (total || goal || cap) && !PUBLIC_STORAGE.has(s.amounts.stored_as)) out.push(F('GF-L12', 'leak',
    `A published total can come down to one holder's deposit, in ${u}.`,
    `${s.remove_rule.who === 'holder_own' ? 'Holders take back their own adds.' : 'Removes can take back a whole earlier add (a refund).'} If a remove takes back a whole earlier add, the total is the sum of the deposits still in, and once only one is left the total is that one amount. Rounds don't help: the total carries over between them.`,
    'Have the contract publish only while at least 3 deposits are open, and accept this with that reason; or set remove_rule.whole to false if removes can never take back exactly one deposit.'));
  if (!s.rounds && hidden > 0 && (total || goal || cap) && !PUBLIC_STORAGE.has(s.amounts.stored_as) && !(total && total.when === 'every_change')) out.push(F('GF-L14', 'leak',
    total ? `Nothing stops a total being published when only one holder has added, and then it is that holder's amount, in ${u}.`
      : `Nothing stops the ${goal && cap ? 'goal and the cap' : goal ? 'goal' : 'cap'} being answered when only one holder has added, and then the answer is about that holder's amount alone, in ${u}.`,
    'There are no rounds, so the settings set no fewest number of actors behind a published total, goal or cap.',
    'Add "rounds": { "min_per_round": 3 } (one round is fine), and have the contract refuse to publish with fewer actors.'));
  if (open && goal && cap && (goal.value === undefined || cap.value === undefined)) out.push(F('GF-D02', 'design',
    'Give both values: a goal and a cap together can pin the total, and without both values this can\'t be checked.',
    'At least the goal and at most the cap leave only the totals between them. ground-fault needs both numbers to see how few that is (GF-L15, GF-L16).',
    'Add "value" to both the at_least_goal and the at_most_cap facts.'));
  // An extreme total. Sums are solved as equations, which can't see that each amount lies between 0 and amounts.max
  // (and each net change between -max and max with removes). A total over k hidden actors that is 0 or k × max is
  // only possible if every one of them is at the end of that range, so the total gives them all away.
  // Only for a total the design publishes. A goal and a cap that pin the total publish it at one value only, and what
  // their answers say about one amount is GF-L13's.
  const ttl = total && total.when !== 'every_change' ? total : null;
  if (ttl && open) {
    const M = s.amounts.max;
    // The values one hidden amount can take (a net change with removes): span. The extremes of a total over k of
    // them: every one at the least and every one at the most. When a net change can go below zero the low extreme
    // is a round that takes the total down by k × max: not possible in a first round, possible in any later one.
    const ends = 2;
    const each = low < 0 ? `−${M} or ${M} each (net)` : removes ? `0 or ${M} each (net)` : `0 or ${M} each`;
    const kinds = [['all', kh, 'anyone'], ['member', kh - 1, 'a member who knows their own amount']];
    for (const [variant, k, who] of kinds) {
      if (k < 2 || (variant === 'member' && kh < 3)) continue;           // 1 hidden actor (or 2, for a member) is a sum leak already
      const odds = ends / span ** k;                                     // the chance of an extreme, if amounts were spread evenly
      out.push(F('GF-L17', odds >= LIKELY ? 'leak' : 'narrows',
        `When a published total is at its lowest or highest, ${who} can work out every ${variant === 'member' ? 'other ' : ''}hidden amount behind it, in ${u}.`,
        `With ${k} hidden actor${k === 1 ? '' : 's'} behind the smallest total${variant === 'member' ? ' (besides the member)' : ''}, ${low < 0 ? `a round that moves the total by −${k * M} or ${k * M}` : `a total of 0 or ${k * M}`} means ${each}. ${odds >= LIKELY ? `With ${removes ? `net changes from ${low} to ${M}` : `amounts from 0 to ${M}`}, that is likely: about ${percent(odds)}% of rounds if amounts were spread evenly, and more if people tend to pay all or nothing.` : `Rare with amounts up to ${M} (about ${percent(odds)}% of rounds if spread evenly), but certain when it happens.`}`,
        'Raise rounds.min_per_round so more hidden actors stand behind each total, publish a yes/no (a goal) instead of the total, or accept it.',
        { variant }));
    }
  }
  if (s.sees_amounts === 'nobody' && (total || goal || cap) && !PUBLIC_STORAGE.has(s.amounts.stored_as)) out.push(F('GF-D01', 'design',
    'This design can\'t be built as written: a fact about the total is public, but nobody may see the amounts.',
    s.amounts.stored_as === 'ciphertext' ? 'With encrypted amounts, whoever holds the key can decrypt each one.'
      : 'To prove a total over hidden amounts, someone must hold every opening, or the holders must hide their amounts behind masks that cancel (a protocol this kit doesn\'t build).',
    'Name who sees the amounts ("sees_amounts": "organiser" or "auditor"), or drop the public total, goal and cap.'));
  out.push(F('GF-N01', 'note', 'Anyone can see when each call lands, how many calls there are, and which circuit each one calls.',
    'Block times, transaction counts and circuit names are public for every contract.', 'Nothing to set; plan for it.'));
  if (s.sees_amounts !== 'nobody') out.push(F('GF-N02', 'note', `The ${s.sees_amounts} sees every single amount.`,
    'They hold the openings the proofs are made from.', 'Choose who that is with care; it is the price of a total nobody else sees.'));
  if (s.amounts.stored_as === 'ciphertext') out.push(F('GF-N02', 'note', 'Whoever holds the decryption key can read each change, not only the total.',
    'Each change\'s ciphertext is in its transaction, so it can be decrypted on its own.', 'Treat the key holder as seeing every amount.'));
  const count = fact(s, 'count');
  if (count && total && count.when === total.when) out.push(F('GF-N03', 'note', `Anyone can work out the average change per call, in ${u}.`,
    'The count and the total are both public at the same moments.', 'Nothing to set if the average is fine to share.'));
  return out;
}

// ── midnight-shield comparison ─────────────────────────────────────────────────
// Only these protections keep a written value from being read back; anything else (raw, or a value this version
// doesn't know) is treated as written in the clear. A hash hides only public data: a hash of a call's own input (an
// argument or a witness) is in the clear, since an amount can be guessed and hashed in at most amounts.max + 1 tries.
const HIDES = new Set(['commit', 'constant', 'public']);
const fromInput = (d) => (d.sources || []).some((x) => x.startsWith('param:') || x.startsWith('witness:'));
const hidden = (d) => HIDES.has(d.protection) || (d.protection === 'hash' && !fromInput(d));
// midnight-shield's MS004: the commitment's opening is a constant, on the ledger, short, or used twice, so anyone can try
// every amount. It shows on an entry only when it is on the same line.
const weakSeal = (d) => d.protection === 'commit' && Array.isArray(d.findings) && d.findings.includes('MS004');
// What the map can't say, it can't be asked: a commitment with a fixed opening made in a helper carries no MS004, code
// that wasn't read leaves no trace, and one label can stand for several values. So a pass needs the code too (--contract,
// seals.mjs), and whatever neither can settle is GF-S04: a finding, never a pass.
const S04 = (variant, about, what, why, fix) => F('GF-S04', 'limit', what, why, fix, { variant, about });
const norm = (f) => String(f || '?').replace(/\\/g, '/').replace(/^\.\//, '');
const some = (list, n) => `${list.slice(0, n).join('; ')}${list.length > n ? `; and ${list.length - n} more` : ''}`;
// Reads the code given with --contract and lays it next to the map.
function readCode(map, files) {
  const found = [], limit = (about, what, why, fix) => found.push(S04('code', about, what, why, fix));
  if (!files) {
    limit('the contract\'s code', 'The contract\'s code wasn\'t given, so nobody checked whether a sealed amount can be opened by anyone, or whether midnight-shield read all of it.',
      'midnight-shield\'s map has no mark on a commitment whose opening is fixed when a helper makes it, and code it can\'t read is left out without a word.',
      'Add --contract with the contract\'s folder (or each .compact file, imported ones too).');
    return { found, code: null };
  }
  const code = readContract(files), names = [...files.keys()].map(norm);
  if (!names.length) limit('no .compact file', '--contract holds no .compact file, so the contract\'s code wasn\'t checked.', 'Only .compact files are read.', 'Give the folder that holds the contract, or its files.');
  for (const g of code.gaps) {
    if (g.kind === 'missing') limit(`${g.file}: import ${g.name}`, `The contract uses a file that wasn't given: "${g.name}" (${g.file}:${g.line}).`, 'What it publishes and how it seals weren\'t checked.', 'Give it to midnight-shield and to --contract too.');
    else if (g.kind === 'large') limit(`${g.file}: too large`, `${g.file} is too large to be followed to the end, so part of it wasn't checked.`, 'The reader stops after a fixed number of steps, so that it always ends.', 'Give the contract in parts, or read its commitments, asserts and disclose() calls yourself.');
    else if (g.kind === 'strange') limit(`${g.file}: ${g.name}()`, `The contract calls "${g.name}", a function this version doesn't know and no file given declares (${g.file}:${g.line}).`, 'It could seal or publish something in a way that isn\'t checked.', 'Give the file that declares it. If it is new in the standard library, read what it does with a private value.');
    else limit(`${g.file}: not read`, `${g.file} couldn't be read from line ${g.line} on, so none of it was checked (${g.why}).`, 'The reader is strict: code it can\'t place is never taken for good.', 'Check that the file compiles. If it does, this is a gap in ground-fault: read its commitments and disclose() calls yourself.');
  }
  // Which file of the code is which file of the map: the same path, or the only one that ends the same way.
  const mapFiles = [...new Set(map.disclosures.map((d) => norm(d.file)))], inCode = new Map(), taken = new Map();
  for (const m of mapFiles) {
    const near = names.includes(m) ? [m] : names.filter((n) => n.endsWith(`/${m}`) || m.endsWith(`/${n}`));
    if (near.length === 1 && !taken.has(near[0])) { inCode.set(m, near[0]); taken.set(near[0], m); }
    else limit(`${m}: in the map only`, near.length ? `The map's file "${m}" can't be matched with one file of the code.` : `The map lists "${m}", and that file wasn't given with --contract.`, 'Its openings weren\'t checked.', near.length ? 'Give midnight-shield and --contract the same folder, so both name the files the same way.' : 'Give it with --contract too.');
  }
  const lines = new Map([...files].map(([n, t]) => [norm(n), String(t).replace(/^\uFEFF/, '').split('\n')]));
  const entries = new Map(), onLine = new Map();   // the map's entries by place in the code
  for (const d of map.disclosures) {
    const f = inCode.get(norm(d.file)), l = d.loc && d.loc.line;
    if (!f) continue;
    onLine.set(`${f}:${l}`, [...(onLine.get(`${f}:${l}`) || []), d]);
    const k = `${f}:${l}:${d.loc && d.loc.col}`;
    if (d.via === 'disclose') entries.set(k, [...(entries.get(k) || []), d]);
  }
  // A map made from an older text of the contract says nothing about this one.
  const old = new Map();
  for (const [at, list] of onLine) {
    const f = at.slice(0, at.lastIndexOf(':')), l = Number(at.slice(at.lastIndexOf(':') + 1)), real = (lines.get(f)[l - 1] || '').trim();
    if (list.some((d) => typeof d.snippet === 'string' && d.snippet.trim() !== real && !(d.snippet.trim().length >= 80 && real.startsWith(d.snippet.trim().replace(/(\.\.\.|\u2026)$/, ''))))) old.set(f, [...(old.get(f) || []), l]);
  }
  // The line can be the same while what it publishes isn't: then the code and the map name different inputs.
  const bare = (x) => x.replace(/[.[].*$/, '');
  for (const d of code.discloses) {
    const l = (entries.get(`${d.file}:${d.line}:${d.col}`) || []), named = l.flatMap((e) => (Array.isArray(e.sources) ? e.sources : [])).map(bare), from = d.src.map(bare), witness = (x) => x.startsWith('witness:') || (d.top && x.startsWith('param:')), outer = named.some((y) => y.startsWith('param:') && d.all.map(bare).includes(y));   // in a helper the map gives an argument the helper's own name
    if (!named.length || l.every(hidden) || old.has(d.file)) continue;
    const said = (x) => x.startsWith('param:') && code.discloses.some((y) => y !== d && y.file === d.file && y.circuit === d.circuit && y.plain && y.src.includes(x));   // published by itself already: the map doesn't name it again
    const all = (is) => l.every((e) => is(e)), hash = all((e) => e.protection === 'hash');
    // Other inputs, no hash any more, a hash that lost one of its inputs, or a number where the map has a yes/no.
    if ((from.length && !from.some((x) => named.includes(x))) || (hash && d.plain && from.length) || (hash && named.some((x) => witness(x) && !d.all.map(bare).includes(x))) || (all((e) => e.secretBits === 1) && d.wide && !d.yesNo)) old.set(d.file, [...(old.get(d.file) || []), d.line]);
    else if (d.ways === 1) for (const x of new Set((hash ? d.fresh.map(bare) : from).filter((y) => (witness(y) || (outer && y.startsWith('param:'))) && !said(y) && !named.includes(y)))) limit(`${d.file}: ${x} in ${d.circuit}`, `The code publishes something made from ${x} at ${d.file}:${d.line} (\`${d.text}\`), and midnight-shield's map doesn't name it there.`,
      'The map was made from another text of the code, or midnight-shield didn\'t follow this value.', 'Run midnight-shield again on the files as they are now. If it still leaves the input out, look at what is published there yourself.');
  }
  for (const [f, l] of old) limit(`${f}: another text`, `The map was made from another text of ${f}: what it says about line ${some(l, 4)} isn\'t what the code says.`, 'The map then says nothing about this code.', 'Run midnight-shield again on the files as they are now.');
  const unseen = new Map(), whole = new Map(), hashes = [];
  for (const d of code.discloses) {
    if (entries.has(`${d.file}:${d.line}:${d.col}`) || COMMIT_FUNCTIONS.has(d.inHash)) continue;   // sealed at once: seals.mjs judges it
    if (d.inHash && onLine.has(`${d.file}:${d.line}`)) {   // midnight-shield has no entry for it: at best one for the write, and none when the field is listed
      if (!d.known && !d.sealed) hashes.push({ file: d.file, circuit: d.circuit, loc: { line: d.line, col: d.col }, via: 'disclose', protection: 'hash', sources: d.src, snippet: lines.get(d.file)[d.line - 1] });
      continue;
    }
    if (!taken.has(d.file)) { whole.set(d.file, (whole.get(d.file) || 0) + 1); continue; }
    const k = `${d.file}: ${d.circuit}`; unseen.set(k, [...(unseen.get(k) || []), d]);
  }
  for (const [f, n] of whole) limit(`${f}: not in the map`, `midnight-shield's map has nothing about ${f}, and that file has ${n} disclose() call${n > 1 ? 's' : ''}, so what it publishes wasn't checked.`,
    'midnight-shield wasn\'t given that file, or couldn\'t read it: it leaves out what it can\'t read without a word.', 'Run midnight-shield on the same folder you give to --contract. If the file still isn\'t there, look at each disclose() in it yourself. A file of another contract doesn\'t belong in the folder.');
  for (const [k, l] of unseen) limit(`${k}, ${l.length} disclose() not in the map`, `midnight-shield's map leaves out ${l.length} disclose() call${l.length > 1 ? 's' : ''} in ${k.split(': ').pop()}, so what ${l.length > 1 ? 'they publish' : 'it publishes'} wasn't checked: ${some(l.map((d) => `${d.file}:${d.line} \`${d.text}\``), 4)}.`,
    'It couldn\'t read that code, wasn\'t given the file, or the map is older than the code.', 'Give midnight-shield every file and run it again. If it still leaves the call out, look at what is published there yourself.');
  return { found, code, hashes, place: (d) => { const f = inCode.get(norm(d.file)) || (files.has(d.file) ? d.file : undefined); return f && `${f}:${d.loc && d.loc.line}`; } };
}
const COMMIT_FUNCTIONS = new Set(['persistentCommit', 'transientCommit']);
// The openings: one finding per opening and circuit.
function sealFindings(code, names) {
  // A file goes by its name, or by its path when two of them share the name.
  const out = [], groups = new Map(), last = (f) => f.split('/').pop(), show = (f) => (names.filter((n) => last(n) === last(f)).length > 1 ? f : last(f));
  for (const x of code.seals) if (x.verdict !== 'good') { const about = `${show(x.file)}: opening ${x.opening.replace(/"/g, "'")} in ${x.circuit}`, k = `${x.verdict}|${about}`; const g = groups.get(k) || { about, list: [], ...x }; g.list.push(x); groups.set(k, g); }
  for (const { about: name, verdict, list, circuit } of groups.values()) {
    const about = `${name}${list.length > 1 ? ` (${list.length} ways)` : ''}`, why = `${some([...new Set(list.map((x) => `${x.file}:${x.line}${x.via.length ? `, called from ${x.via[0]}` : ''}: ${x.why}`))], 6)}.`;
    if (verdict === 'weak') out.push(F('GF-S03', 'leak', `Anyone can open a commitment the contract makes in ${circuit} and read what is sealed in it: "${about}".`, why,
      'Take the opening from a witness that returns 32 fresh random bytes, and use it for one value only.', { about }));
    else out.push(S04('opening', about, `It isn't certain that a commitment made in ${circuit} hides anything: "${about}".`, why,
      'Take the opening straight from a witness (32 random bytes, used once), so it can be followed. If you have checked by hand that nobody else can know it, accept GF-S04 (opening) about this name with what you checked.'));
  }
  return out;
}
// A value that went through disclose() has one entry in the map, at the disclose() itself, and it names no field: the
// write that follows is left out (midnight-shield 0.6.1). In a contract that compiles that is every private value that
// goes public in the clear, so these entries are read by input and circuit. Files from the real tool: scripts/shield/.
function disclosedFindings(entries, { code, place }) {
  const open = new Map(), setup = new Set(), also = new Set(), unseen = [], reached = new Map(), whole = (l) => [...new Set(l.map((x) => x.replace(/[.[].*$/, '')))].sort().join(' + ');
  const spot = (d) => `${d.file || '?'}:${d.loc && d.loc.line ? d.loc.line : '?'}`, at = (d) => `${spot(d)}:${d.loc && d.loc.col}`;
  const circuitOf = (d) => (typeof d.circuit === 'string' && d.circuit ? d.circuit : '?');
  // A file goes by its name, or by its path when two in the map share the name.
  // What the code says about the disclose() an entry points at, and about the commitments on its line.
  const called = new Map((code ? code.discloses : []).map((d) => [`${d.file}:${d.line}:${d.col}`, d])), sealsAt = new Map();
  for (const x of code ? code.seals : []) sealsAt.set(`${x.file}:${x.line}`, [...(sealsAt.get(`${x.file}:${x.line}`) || []), x]);
  const inCode = (d) => (code && place(d) ? called.get(`${place(d)}:${d.loc && d.loc.col}`) : undefined);
  const base = (d) => String(d.file || '?').split(/[\\/]/).pop(), paths = new Map();
  for (const d of entries) paths.set(base(d), (paths.get(base(d)) || new Set()).add(d.file));
  for (const d of entries) reached.set(at(d), (reached.get(at(d)) || new Set()).add(circuitOf(d)));
  for (let d of entries) {
    const c = inCode(d);
    // The map calls a value from a small function, a loop or a struct taken apart "public", with no input. The code
    // names the input, so it is reported like any other. "raw": what is published is that input, or can be.
    if (hidden(d) && !weakSeal(d) && c && !c.known && !c.sealed && c.src.length) d = { ...d, protection: 'raw', sources: c.src, secretBits: c.yesNo ? 1 : undefined };
        // For an opening the code says which field of a struct it is. Other names stay as 0.2.0 wrote them, so what was
    // accepted stays accepted; what the code finds besides goes into the reason.
    const circuit = circuitOf(d), names = [...(d.sources || [])].sort(), from = (c && c.opens ? [...c.src.filter((x) => !c.opens.some((y) => y.startsWith(x))), ...c.opens].sort() : names).join(' + ') || 'a private value';
    if (c && c.ways === 1 && !c.opens) for (const x of c.src) if (!names.includes(whole([x]))) also.add(`${spot(d)} ${x}`);
    // Behind a call into an imported file every disclose() is joined into one entry that keeps the first one's label, so
    // "commit", "hash" or one bit can stand for an amount in the clear. The code it points at is the call, not a disclose().
    const col = d.loc && d.loc.col, row = typeof d.snippet === 'string' ? d.snippet : null;
    const joined = d.via === 'disclose' && row !== null && !c && !(Number.isInteger(col) && col > 0 ? /^disclose\b/.test(row.slice(col - 1)) : /\bdisclose\b/.test(row));
    if (hidden(d) && !weakSeal(d)) {
      if (!code || !place(d)) continue;   // the code wasn't given: GF-S04 (code) says so for all of it
      // A commitment that is written without a disclose() has no other private part, or it wouldn't compile, and its
      // opening is judged from the code. A disclose() is fine when all it can hold is public data or commitments.
      if (d.via !== 'disclose' ? d.protection !== 'commit' || sealsAt.has(place(d)) || fromInput(d) : c && (c.known || c.sealed) && !c.own) continue;
      if (c && c.known && c.own) continue;   // the caller's own key: said below
      if (joined) continue;   // a call into an imported file: each disclose() in it has an entry of its own, or readCode says which file is missing
      unseen.push({ circuit, spot: spot(d), text: c ? c.text : String(d.snippet || '').trim().slice(0, 80) });
      continue;
    }
    // A weak commitment the code reader names itself is said once, with the reason.
    if (weakSeal(d) && !joined && (sealsAt.get(place && place(d)) || []).some((x) => x.verdict === 'weak')) continue;
    // On a line that several circuits run (a helper's), one entry stands for every call a circuit makes, with the first
    // one's label: a yes/no there can be an amount in the next call.
    let kind = joined ? 'imported helper' : weakSeal(d) ? 'weak commitment' : reached.get(at(d)).size > 1 || (c && c.ways > 1 && !c.yesNo && d.secretBits === 1) ? 'in a helper' : d.protection === 'hash' ? 'hash' : d.secretBits === 1 ? 'yes/no' : Number.isInteger(d.secretBits) ? `${d.secretBits}-bit` : '';
    // The opening of a commitment, published as it is: the seal is then no seal.
    if (c && c.opens) kind = 'an opening';
    const name = `${from}${kind && ` (${kind})`}`;
    if (circuit === 'constructor' && kind !== 'an opening') { setup.add(from); continue; }
    // One finding for one input in one file, however many circuits publish it. Its name lists them all.
    const key = JSON.stringify([d.file, name]), g = open.get(key) || { name, kind, file: paths.get(base(d)).size > 1 ? String(d.file || '?') : base(d), circuits: new Map(), list: [] };
    g.circuits.set(circuit, (g.circuits.get(circuit) || 0) + 1); g.list.push(d); open.set(key, g);
  }
  const out = [];
  for (const { name, kind, file, circuits, list } of open.values()) {
    // The circuits and the number of places are part of the name, so one more disclose() re-opens an acceptance.
    const about = `${file}: ${name} in ${[...circuits].map(([c, n]) => (n > 1 ? `${c} (${n} places)` : c)).join(', ')}`;
    const others = [];
    for (const place of new Set(list.map(at))) for (const c of reached.get(place)) {   // each line once: a map can have thousands on one
      if (others.length > 4) break;
      if (!circuits.has(c) && !others.includes(c)) others.push(c);
    }
    const more = [...also].filter((x) => list.some((d) => x.startsWith(`${spot(d)} `)));
    const accept = `accept GF-S03 about "${about}" with that reason`;
    const [what, fix] = kind === 'imported helper' ? ['everything an imported helper does with a call\'s own input, as it is or in part', `Read the imported file, or give it to midnight-shield too, which then lists each part. If all of it is meant to be public, ${accept}.`]
      : kind === 'in a helper' ? ['a call\'s own input on a line several circuits run, as it is, as a hash or in part', `Look at what each of these circuits passes to that line. If all of it is meant to be public, ${accept}.`]
      : kind === 'weak commitment' ? ['a commitment to a call\'s own input whose opening isn\'t secret, so it can be guessed', 'Give the commitment a fresh random opening of 32 bytes from a witness, used once (midnight-shield\'s MS004 says what is wrong with this one).']
        : kind === 'an opening' ? ['the opening of a sealed amount, so anyone can open that commitment', `Don't publish it: keep it with the holder. If the amount is meant to be public from then on, ${accept}.`]
        : kind === 'hash' ? ['a hash of a call\'s own input, which can be guessed', `Publish a commitment with a fresh random opening instead. If a random secret of 32 bytes or more is hashed with it (an owner's key, a nullifier), or it is a Merkle root of such values, ${accept}.`]
          : kind === 'yes/no' ? ['a yes/no taken from a call\'s own input', `If it is the answer to a fact in the public list (a goal, a cap, "everyone paid"), ${accept}. If it is someone's own yes or no, publish a commitment instead.`]
            : ['a call\'s own input in the clear', `If it is an amount, publish a commitment with a fresh random opening instead. If it is meant to be public (a slot number, a time, the total at the close, a value that is already a commitment), ${accept}.`];
    out.push(F('GF-S03', 'leak', `The contract can publish ${what}: "${about}".`,
      `midnight-shield: ${some(list.map((d) => `${spot(d)}${typeof d.snippet === 'string' ? ` \`${d.snippet.trim().slice(0, 120)}\`` : ''}`), 8)}.${list.some((d) => d.target) ? '' : ' It doesn\'t say which ledger field a disclosed value goes to, so this can\'t be compared with ledger_fields.'}${others.length ? ` The same line also runs in ${others.join(', ')}: check what each passes in.` : ''}${more.length ? ` In the code more goes in there: ${some(more, 4)}.` : ''}`, fix, { about }));
  }
  if (setup.size) out.push(F('GF-N10', 'note', `Anyone can read what the contract is set up with: ${[...setup].join(', ')}.`,
    'midnight-shield: the constructor discloses it.', 'Nothing to set for a goal, a deadline or an owner. An amount that must stay hidden can\'t go in this way.'));
  const byCircuit = new Map();
  for (const u of unseen) byCircuit.set(u.circuit, [...(byCircuit.get(u.circuit) || []), u]);
  for (const [circuit, l] of byCircuit) out.push(S04('value', `${circuit}: ${some(l.map((u) => u.text.replace(/"/g, "'")), 6)}`, `It isn't certain what ${circuit} publishes in ${l.length} place${l.length > 1 ? 's' : ''}: ${some(l.map((u) => `${u.spot} \`${u.text}\``), 4)}.`,
    'midnight-shield names no private input there, or a label that stands for more than one value, and the code can\'t be followed to one either.', 'Look at what is published there. If all of it is meant to be public, accept GF-S04 (value) about this name with that reason.'));
  return out;
}
// contract: the Compact files, a Map of name -> text (or an object). Without it there is always a GF-S04.
export function shieldFindings(s, map, contract) {
  if (!isObj(map) || map.tool !== 'midnight-shield' || !Array.isArray(map.disclosures)) bad('--shield: expected the JSON from `midnight-shield <dir> --print disclosures --format json` ({ "tool": "midnight-shield", "disclosures": [...] })');
  const fields = s.ledger_fields || {};
  const lookup = (k) => (Object.hasOwn(fields, k) ? fields[k] : undefined);   // never an inherited key like "constructor"
  if (contract !== undefined && !(contract instanceof Map) && !isObj(contract)) bad('--contract: expected the Compact files');
  const files = contract === undefined ? null : contract instanceof Map ? contract : new Map(Object.entries(contract));
  const out = [], disclosed = [];
  const where = (d) => `${d.file || '?'}:${d.loc && d.loc.line ? d.loc.line : '?'}`;
  for (let d of map.disclosures) {
    if (!isObj(d)) bad('--shield: every entry in "disclosures" must be an object');
    if (d.sources !== undefined && (!Array.isArray(d.sources) || !d.sources.every((x) => typeof x === 'string'))) bad('--shield: a disclosure\'s "sources" must be a list of strings');
    // A returned value isn't written anywhere: it goes back to the caller, and an exported pure circuit runs off chain.
    // Compact refuses to return a witness that didn't pass disclose(), and that has an entry of its own.
    if (d.via === 'return') continue;
    if (d.via !== 'ledger write' || typeof d.target !== 'string' || !d.target) { disclosed.push(d); continue; }
    // A commitment needs no disclose(), so it is a write that names its field; one that hides nothing is reported all the
    // same (GF-65). A write called "constant" or "public" can hold a private input too: a helper that wrote a fixed value
    // before it sealed one. The map doesn't say how that one is sealed, so the code answers it (GF-68, or GF-S04 without it).
    if (weakSeal(d) || d.protection === 'commit') disclosed.push(d);
    if (weakSeal(d)) continue;
    // midnight-shield names a write through a ledger operation "field.method()" (riceTotal.increment()); the field
    // is the part before the first dot or bracket.
    d = { ...d, target: d.target.replace(/[.[(].*$/, '') || d.target };
    const mapped = lookup(d.target);
    if (!mapped) {
      if (!hidden(d)) out.push(F('GF-S01', 'leak', `The contract writes "${d.target}" ${d.protection === 'hash' ? 'as a hash of a call\'s own input (guessable)' : 'in the clear'}, and the settings don't list it.`,
        `midnight-shield: circuit ${d.circuit} writes ${(d.sources || []).join(', ') || 'a private value'} to ${d.target} (${where(d)}).`,
        `Add "${d.target}" to ledger_fields with the fact it holds, or stop writing it.`, { about: d.target }));
      continue;
    }
    if (FACTS.includes(mapped) && !fact(s, mapped)) out.push(F('GF-S01', 'leak', `The contract makes "${d.target}" public, but its fact "${mapped}" isn't in the settings' public list.`,
      `midnight-shield: circuit ${d.circuit} writes it (${where(d)}).`, `Add "${mapped}" to public, or stop writing the field.`, { about: d.target }));
    const f = fact(s, mapped);
    // A value from the call itself: a circuit argument or a witness. Either way it is that call's own private input.
    if (f && ['total', 'count'].includes(mapped) && f.when !== 'every_change' && fromInput(d) && !hidden(d)) out.push(F('GF-S02', 'leak',
      `The contract updates "${d.target}" from a call's own input (an argument or a witness), but the settings say the ${mapped} is public only ${f.when === 'once' ? 'once' : 'at round end'}.`,
      `midnight-shield: circuit ${d.circuit} writes ${(d.sources || []).join(', ')} to it (${where(d)}). If that circuit runs on every change, each change is public.`,
      'Write the field only in the circuit that closes the round, or set "when": "every_change" and read GF-L01.', { about: d.target }));
  }
  const read = readCode(map, files);
  out.push(...read.found);
  if (read.code) out.push(...sealFindings(read.code, [...files.keys()].map(norm)));
  if (read.code && read.code.ownKey.length + read.code.discloses.filter((d) => d.own).length && s.ids !== 'named') {
    const at = [...new Set([...read.code.ownKey, ...read.code.discloses.filter((d) => d.own)].map((x) => `${x.circuit} (${x.file}:${x.line})`))], who = [...new Set(at.map((x) => x.split(' (')[0]))];
    out.push(S04('value', `the caller's own key in ${who.join(', ')}`, `The contract publishes something made from the caller's own key, and the settings say "ids": "${s.ids}".`,
      `${some(at, 6)}. ownPublicKey() is the same in every contract, so whoever knows a person's key knows what that person did here, also through a hash of it.`, 'Set "ids": "named" and read GF-L10, or use a pseudonym made from a secret. If it is only ever the organiser\'s key, accept it with that reason.'));
  }
  // What an assert() tells: a call that lands kept it. The compiler asks for no disclose() there and midnight-shield has no entry.
  const told = read.code ? read.code.told : [], line = (t) => `${t.file}:${t.line} \`${t.text}\``, byCircuit = new Map();
  for (const t of told.filter((x) => x.exact)) byCircuit.set(t.circuit, [...(byCircuit.get(t.circuit) || []), t]);
  for (const [circuit, l] of byCircuit) { const names = [...new Set(l.flatMap((t) => t.names))].sort().join(' + '); out.push(S04('value', `${names} compared in ${circuit}${l.length > 1 ? ` (${l.length} places)` : ''}`, `Everyone may be able to work out ${names}: ${circuit} compares it with a value that is public or fixed.`,
    `${some([...new Set(l.map(line))], 4)}. A call that fails an assert() never lands, so one that lands says that the two are equal.`, 'Compare it with something private or sealed instead. If everyone may know it, accept GF-S04 (value) about this name with that reason.')); }
  const limits = [...new Set(told.filter((x) => !x.exact).map(line))];
  if (limits.length) out.push(F('GF-N14', 'note', 'A call that lands tells everyone that its checks held. Some of them are about a private value.', `${some(limits, 6)}.`, 'A limit that is public anyway (a cap, "not below zero") says nothing new. A narrow one says nearly what the value is.'));
  if (files) out.push(F('GF-N12', 'note', '--shield takes two things on trust: that each witness that gives an opening returns 32 fresh random bytes every time, and that this code is the code that is deployed.',
    `Neither can be seen in the contract.${read.code && read.code.openings.length ? ` Openings here rest on ${some(read.code.openings.map((x) => x.replace(':', ' ')), 12)}: a value that stays the same from call to call (a person's key) is no opening.` : ''} The code was read in: ${some([...files.keys()].map(norm), 12)}.`, 'Look at the witness code, and compile the same files you deploy. Run midnight-shield once without --print too: it looks for other faults.'));
  return [...out, ...disclosedFindings([...disclosed, ...(read.hashes || [])], read)];
}

// ── SPEC cards (midnight-examples format) ──────────────────────────────────────
// The three sections the reader uses. A heading names one when it starts with its words ("Circuits (owner)" too).
const SECTIONS = ['public ledger fields', 'circuits', 'accepted leaks'];
const TITLE = { 'public ledger fields': 'Public ledger fields', circuits: 'Circuits', 'accepted leaks': 'Accepted leaks' };
const sectionOf = (title) => SECTIONS.find((k) => title.startsWith(k));
// HTML comments are dropped first, as the card format's own lint does: a table or heading in a comment isn't there.
// Found with indexOf, so many unclosed "<!--" cost no more than one pass; an unclosed one is left as it is.
function uncomment(md) {
  let out = '', i = 0;
  for (;;) {
    const a = md.indexOf('<!--', i);
    if (a < 0) return out + md.slice(i);
    const b = md.indexOf('-->', a + 4);
    if (b < 0) return out + md.slice(i);
    out += md.slice(i, a);
    i = b + 3;
  }
}
function sections(md) {
  const out = new Map();
  let cur = null;   // { key, level }
  for (const line of uncomment(String(md)).split('\n')) {
    const h = /^(#{2,4})\s+/.exec(line), text = h ? line.slice(h[0].length).trim() : '';   // no backtracking on long lines
    if (text) {
      const level = h[1].length, title = text.toLowerCase(), known = sectionOf(title);
      // A deeper heading inside one of the three sections stays in it ("### Owner only" under "## Circuits"), unless
      // it names another of the three: then two sections would be read as one.
      if (cur && sectionOf(cur.key) && level > cur.level) {
        if (known && known !== sectionOf(cur.key)) bad(`SPEC card: a "${TITLE[known]}" heading inside "${TITLE[sectionOf(cur.key)]}"; give each its own section`);
        out.get(cur.key).push('');   // it still ends the table above it, as a blank line would
        continue;
      }
      if (known && [...out.keys()].some((k) => sectionOf(k) === known)) bad(`SPEC card: a second "${TITLE[known]}" heading; keep one "${TITLE[known]}" section (sub-headings and several tables inside it are fine)`);
      cur = { key: title, level };
      if (!out.has(title)) out.set(title, []);
      continue;
    }
    if (cur) out.get(cur.key).push(line);
  }
  return out;
}
// What the header of a card's table must say, by place. Cells are read by place, so a header with other words there would
// let a number argument pass in silence (GF-67). "**Args**", "Arguments (public)" and "Set by" are fine.
const ARGS = /\barg|\bparam|\binputs?\b/i, BY = /\bby\b|\bwrit|\bwho\b/i;
const COLUMNS = {
  Circuits: { say: '| Circuit | Caller | Args | Effect | Asserts |', own: /\bcircuit/i, at: [/\bcircuit|\bfunction|\bname|\bmethod|\bentry/i, null, ARGS] },
  'Public ledger fields': { say: '| Field | Type | Written by | Why public |', own: /\bfield/i, at: [/\bfield|\bname|\bledger|\bstate|\bvariable/i, /\btype|\bkind/i, BY] },
};
// GitHub reads a row with or without its outer pipes, and "\|" as a pipe inside a cell (GF-39).
const cellsOf = (l) => l.trim().replace(/^\|/, '').replace(/(^|[^\\])\|$/, '$1').split(/(?<!\\)\|/).map((c) => c.replace(/\\\|/g, '|').trim());
const PIPE = /(?<!\\)\|/, RULE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
function table(lines, where, read = null) {   // read: gets every line that was read as a row
  const rows = [];
  let block = [], first = true, header = null;   // one table: lines in a row that start with "|"; header: the first table's
  const flush = () => {
    if (read) block.forEach((l) => read.add(l));
    const cells = block.map((l) => cellsOf(l));
    const blank = (r) => r.every((c) => c === '');
    const rule = (r) => !blank(r) && r.every((c) => /^:?-+:?$/.test(c) || c === '');   // |---|, |:-|-:|; one dash cell at least
    // The section's first table starts with a header row and a rule row right under it (or with its rule row alone).
    // A later block of rows (a table split by a blank line, a comment or a sub-heading, or a second table) is all
    // rows, except a first row with a rule row under it that repeats that header (case aside): a data row with "|---|"
    // or "| - |" under it is still read. A second table with other header words has that header read as a row, which
    // can only add a finding, never hide one. Rule rows and empty rows are never items.
    const same = (r) => header !== null && r.map((c) => c.toLowerCase()).join('|') === header;
    let skip = 0;
    if (cells.length > 1 && !rule(cells[0]) && rule(cells[1]) && (first || same(cells[0]))) skip = 1;
    else if (first && !rule(cells[0])) bad(`SPEC card: the first table under "${where}" has no rule row (|---|) under its header row; write the header, then |---|, then one row per item`);
    const c = COLUMNS[where], word = (x) => strip(x).replace(/\*/g, '').trim();
    if (cells.length > 1 && !rule(cells[0]) && rule(cells[1])) {
      const head = cells[0].map(word), fits = c.at.every((re, i) => !re || re.test(head[i] ?? ''))
        && (c.own.test(head[0]) || !head.slice(1).some((h) => c.at[0].test(h)));   // "| Contract name | Circuit | Args |", "| Name | Circuit | Args |": the circuit is second
      // A later table is a table of circuits or fields only if a column says so: "| Input | Meaning |" is a note, and so is
      // "| Circuit | Note |". One with three columns or more, or with an Args, Type or Written by column, must fit.
      const items = first || (head.some((h) => c.at[0].test(h)) && (head.length > 2 || head.some((h) => c.at.slice(1).some((re) => re && re.test(h)))));
      if (items && !fits) bad(`SPEC card: the header "${head.join(' | ')}" under "${where}" doesn't fit: the cells are read by place, in this order: ${c.say}`);
    }
    if (first && skip) header = cells[0].map((c) => c.toLowerCase()).join('|');
    cells.forEach((r, i) => { if (i >= skip && !rule(r) && !blank(r)) rows.push(r); });
    block = [];
    first = false;
  };
  const all = lines || [];
  let near = false;   // still in the paragraph a table is in: there, any line with a pipe is a row
  all.forEach((l, i) => {
    if (/^\s*\|/.test(l) || (PIPE.test(l) && (near || (RULE.test(all[i + 1] || '') && PIPE.test(all[i + 1]))))) { block.push(l); near = true; return; }
    if (!l.trim()) near = false;
    if (block.length) flush();
  });
  if (block.length) flush();
  return rows;
}
const names = (cell) => {   // backticked names; a cell without backticks is split on commas
  const ticks = [...String(cell).matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  return (ticks.length ? ticks : String(cell).replace(/\*/g, '').split(/[,;/]/)).map((x) => x.replace(/\(.*$/, '').trim().split(/\s+/)[0].replace(/[:.,;!?]+$/, '')).filter(Boolean);
};
const strip = (x) => String(x).replace(/`/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\\([<>])/g, '$1').trim();
// "uint64", "number" and "a 64-bit number" are a number too, as a type; not as a name ("number: Uint<64>").
const plainNumber = (t) => strip(t).replace(/\buint\s*</gi, 'Uint<').replace(/\b(?:u?int\d*|u\d+|big ?int|\d+[- ]bits?|integer|number|numeric)\b(?!\s*[<:(])/gi, 'Uint<64>');
// A number anywhere in the arguments' types, also in a tuple, a Maybe or a list, and with the type in backticks of its own
// ("`amount` (`Uint<64>`)"); a coin brings its value along. A Merkle path has numbers in it that aren't amounts.
const NUMBER = /\bUint\s*<|\bField\b/, COIN = /ShieldedCoinInfo/;
const NUMERIC = { test: (args) => { const a = args.replace(/MerkleTreePath\s*<[^>]*>*/g, ''); return NUMBER.test(a) || COIN.test(a); } };
// Every number among the arguments has a name that says it is no amount ("closeAt: Uint<64>"). One without a name doesn't.
const noAmountArgs = (args) => {
  const named = [...args.matchAll(/([A-Za-z_]\w*)\s*[:(]\s*(?:Maybe\s*<\s*|Vector\s*<\s*\d+\s*,\s*)*(?:Uint\s*<|Field\b)/g)].map((m) => m[1]);
  return !COIN.test(args) && named.length === (args.match(/\bUint\s*<|\bField\b/g) || []).length && named.every(saysNoAmount);
};
// "caseCount: Uint<16>": a count that goes in can be more than one.
const countArg = (args) => [...args.matchAll(/([A-Za-z_]\w*)\s*:/g)].some((m) => words(m[1]).some((w) => /^(?:counts?|counted|num|number|nr|many|times|qty|quantity)$/.test(w)));
// What a public field of this type holds: a map's values, a list's, set's or tree's entries.
function heldType(type) {
  let t = type.replace(/,\s*sealed\b.*$/i, '').trim();
  for (let n = 0; n < 8; n++) {
    const m = /^(Map|List|Set|Vector|MerkleTree|HistoricMerkleTree|Maybe)\s*</.exec(t);
    if (!m) break;
    let d = 0, from = m[0].length, end = t.length;
    for (let i = from; i < t.length; i++) { const c = t[i]; if ('<[('.includes(c)) d++; else if ('>])'.includes(c)) { if (!d--) { end = i; break; } } else if (c === ',' && !d) from = i + 1; }
    t = t.slice(from, end).trim();
  }
  return t;
}
// Types that hold no number of the design's: anything else with a capital letter is one of the card's own (a struct or an enum).
const PLAIN_TYPES = new Set(['Bytes', 'Boolean', 'Opaque', 'ContractAddress', 'ZswapCoinPublicKey', 'UserAddress', 'MerkleTreeDigest', 'JubjubPoint', 'Either', 'Maybe', 'Vector', 'List', 'Set', 'Map', 'MerkleTree', 'HistoricMerkleTree']);
// Words that say what a number is when it isn't an amount, as a whole word of a name (closeAt, castCount, nextId). A word of
// AMOUNTISH beside it takes that back (totalCount, coinCount).
const BENIGN = new Set(('at,by,until,when,time,times,date,dates,day,days,hour,hours,deadline,start,starts,started,end,ends,ended,ending,'
  + 'close,closes,closed,opens,opened,expiry,expires,expiration,height,round,rounds,epoch,phase,stage,step,version,id,'
  + 'ids,index,idx,seq,sequence,nonce,count,counts,counter,counted,turnout,votes,voters,yes,no,abstain,enrolled,'
  + 'joined,state,status,answer,answers,goal,target,cap,limit,max,min,threshold,quorum,slot,slots,seat,seats,place,'
  + 'places').split(','));
// Circuit names are split into words (camelCase, snake_case, digits) and a name counts as an add or a remove when one
// of its words starts with one of these, so "addFunds" and "withdraw_all" match but "transferOwnership" doesn't.
const ADD_WORDS = ['add', 'bring', 'deposit', 'contribute', 'tip', 'mint', 'increment', 'credit', 'fund', 'pay', 'give', 'donate', 'stock', 'receive', 'put', 'buy', 'save', 'stake', 'pledge', 'lock', 'load', 'chip', 'join'];
const REMOVE_WORDS = ['remove', 'withdraw', 'burn', 'decrement', 'debit', 'spend', 'take', 'redeem', 'refund', 'claim', 'pick', 'ship', 'sell', 'cash', 'payout', 'reclaim', 'unstake', 'unlock', 'release', 'collect', 'drain', 'leave', 'return'];
const words = (name) => String(name).replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^A-Za-z]+/).filter(Boolean).map((w) => w.toLowerCase());
const kind = (w) => (REMOVE_WORDS.some((x) => w.startsWith(x)) ? 'remove' : ADD_WORDS.some((x) => w.startsWith(x)) ? 'add' : null);   // "payout" is a remove
// "withdrawFunds" has a word of both: the first one says what it does, and any name with a remove word can be the remove.
const ADD = { test: (name) => words(name).map(kind).find(Boolean) === 'add' }, REMOVE = { test: (name) => words(name).some((w) => kind(w) === 'remove') };
const TOTALISH = /total|sum|pool|balance|supply|raised|volume|pot|stock|reserve|tally/i;
const AMOUNTISH = /total|sum\b|pool|balance|supply|raised|volume|\bpots?\b|stock|reserve|tally|amount|value|price|paid|pay|cost|fee|fund|money|coin|token|treasur|earn|spent|debt|credit|stake|bid|salar|wage|weigh|much|cash|takings|revenue|profit|income|loan|quantity|\bqty|\bamt|\bchips?\b/i;
const amountish = (name) => AMOUNTISH.test(name) || AMOUNTISH.test(words(name).join(' '));   // "potAtRound" has the word pot
const saysNoAmount = (name) => !amountish(name) && words(name).some((w) => BENIGN.has(w));
// "Why public" can say it too, when it starts with what the number is: "which round is the latest", "when changes stop".
// Not "how many": how many sacks are on the shelf is an amount.
const whyNoAmount = (why) => !AMOUNTISH.test(why) && !/\b(?:size|how (?:many|big|large)|number of)\b/i.test(why) && /^(?:the )?(?:when|which|round number|deadline|time|date|turnout|end of|start of)\b|\b(?:until|before|after|at) this (?:block )?time\b|\bblock time\b/i.test(why);
// An effect that moves a counter by one: "increments `yes`", "adds 1 to round". "increments total by the amount" isn't one,
// nor is "adds 1 or more" or "once per case".
const MANY = /\bagain\b|\buntil\b|\bor more\b|\bat least\b|\bup to\b|\btimes\b|\b(?:per|for (?:each|every))\s+(?!call|vote|person|member|round|transaction|time)/i;
const oneStep = (effect) => /\b(?:increments?|counts?)\b(?!.*\bby\b(?!\s+(?:1|one)\b))|\b(?:adds?|by)\s+(?:1|one)\b|\+\s?1\b/i.test(effect) && !/amount|value|coin|how much/i.test(effect) && !MANY.test(effect);
// "nextId" and "round" go up one at a time. "voteCount" needs the words, when a number goes in: it can go up by a weight.
const ORDINAL = new Set('id,ids,index,idx,seq,sequence,nonce,round,rounds,epoch,phase,stage,step,version'.split(','));
const byOne = (effect) => /\b(?:adds?|by)\s+(?:1|one)\b|\+\s?1\b/i.test(effect);
// The part of an effect that is about one field: "increments `round`, moves `held`" says nothing good about held. fields: all
// names in the card. An effect that names no field at all is about each of them.
function about(effect, field, fields) {
  const inIt = (t) => t.match(/[A-Za-z_$][\w$]*/g) || [];
  if (!inIt(effect).some((w) => fields.has(w))) return effect;
  const parts = [];
  for (const p of effect.split(/(?<=[,;.])\s+|\s+(?=(?:and|then)\s)/)) {   // "increments `a`, `b` and `c`" is one part: what follows is only names
    // "increments `a`, by the sacks" is one part too: what follows says how much.
    if (parts.length && !inIt(p).some((w) => fields.has(w)) && /^(?:and |then )?(?:again|by|for|per|with|from|plus|as|once|times|of|in)\b/i.test(p)) parts[parts.length - 1] += ` ${p}`;
    else if (parts.length && inIt(p).every((w) => fields.has(w) || /^(?:and|then|also)$/.test(w)) && !/\d/.test(p)) parts[parts.length - 1] += ` ${p}`; else parts.push(p);
  }
  return parts.filter((p) => inIt(p).includes(field)).join(' ; ');
}
// Does an effect say that it changes this field? "adds `seal` to `notes`" changes notes: seal is what goes in.
function writesTo(effect, name) {
  const n = `[\`*]*\\b${name.replace(/\$/g, '\\$')}\\b[\`*]*(?![\`*])`, on = '(?!(?:(?:,| and|, and) [`*]*\\w+[`*]*)*\\s+(?:to|into|in|on)\\b)', gap = '(?:(?!\\b(?:when|while|once|until|if|unless|as|at|by|with|after|before|from|than|for|of)\\b)[^,;.])*?';
  return new RegExp(`\\b(?:adds?|increments?|decrements?|(?:over)?writes?|sets?|updates?|raises?|lowers?|moves?|changes?|increases?|decreases?|resets?|clears?|empties|bumps?|credits?|debits?)\\b${gap}(?:[\`*]*\\w+[\`*]*(?:, and |, | and ))*${n}${on}|\\b(?:goes|go|added|deposits?|deposited|credits?|credited|inserts?|appends?|pushes|transfers?|saves?|put|puts|stores?|stored|records?|recorded|moved|written|paid|adds?|writes?|moves?)\\b[^;.]*?(?<!\\bup )\\b(?:to|into|in)\\s+(?:the\\s+)?${n}|\\b(?:takes?|taken|removes?|removed|subtracts?|withdraws?|withdrawn|deducts?|deducted|moves?|pays?|paid)\\b[^;.]*?\\bfrom\\s+${n}|${n}\\s*(?:[+-]=|=(?!=)|(?:goes|go) (?:up|down)|rises|grows|falls|increases|decreases|is (?:set|written|updated|raised|lowered)\\b)`, 'i').test(effect);
}
// "Written by" that says the constructor, and nothing else: the setup, which is public anyway.
const onlySetup = (cell) => /\bconstructor\b|\bdeploy/i.test(cell) && !strip(cell).replace(/\b(?:the|only|just|at|on|in|by|once|never|again|after|set|sets|up|setup|constructor|deploy(?:s|ed|ment)?|then|fixed|sealed|time|changes?|changed)\b/gi, ' ').match(/[A-Za-z_]\w*/);
// "Why public" says that a type of the card's own holds no amount.
// "each with its hash" says what else is there, not that it is all.
const whyNone = (why) => whyNoAmount(why) || /\b(?:no|not an?|never an?) (?:amounts?|numbers?|values?)\b/i.test(why) || (!amountish(why) && !/\b(?:with|and|plus|beside) (?:its|the|an?|their|his|her)?\s*(?:own )?(?:commitments?|seals?|hash(?:es)?)\b/i.test(why) && /\b(?:commitments?|seals?|sealed|hash(?:es)?|phases?|answer|verdict|yes\/no|yes or no|met or not|rules|terms|settings)\b/i.test(why));

export function cardFindings(md) {
  const sec = sections(md);
  const get = (k) => [...sec.entries()].find(([h]) => h.startsWith(k))?.[1];
  const fieldsT = get('public ledger fields'), circT = get('circuits');
  if (!fieldsT || !circT) bad('SPEC card: needs "Public ledger fields" and "Circuits" sections (the midnight-examples card format)');
  // An empty table would read as "nothing found". "None." is how the card format says a contract has no public fields;
  // it can't say that of circuits.
  const read = new Set();
  if (!table(circT, 'Circuits', read).length) bad('SPEC card: the "Circuits" section has no table rows; add one row per exported circuit');
  if (!table(fieldsT, 'Public ledger fields', read).length && !/^none\.?$/i.test(fieldsT.filter((l) => !PIPE.test(l) && !RULE.test(l)).join('\n').trim())) bad('SPEC card: the "Public ledger fields" section has no table rows; add one row per field, or write "None." and no other text there');
  // A circuit named in more than one row (a notes sub-table, a row repeated) keeps what every row says: the args and
  // effects are joined, so a later row can't hide the number argument of an earlier one.
  const circuits = new Map();
  // The names in a circuit cell are read as "Written by" cells are: the backticked ones, else the first word of each
  // comma-separated part, a note in brackets dropped ("`deposit` (anyone)", "`deposit`, `depositFor`").
  for (const r of table(circT, "Circuits")) for (const name of names(r[0])) {
    const was = circuits.get(name), row = { args: plainNumber(r[2] ?? ''), effect: strip(r[3] ?? '') };
    circuits.set(name, was ? { args: `${was.args} ${row.args}`, effect: `${was.effect} ${row.effect}` } : row);
  }
  const accepted = (get('accepted leaks') || []).filter((l) => /^\s*[-*]\s+\S/.test(l)).join('\n');
  // A finding counts as written down when the card's Accepted leaks name each field or circuit it is about: in
  // backticks, or (for names of 3 letters or more) as a whole word with an optional ending (s, es, ed, ing, al,
  // als), so "tips" and "withdrawals" name `tip` and `withdraw`, but "potential" doesn't name `pot`. Names of 1 or 2
  // letters, like "no", must be in backticks, or ordinary prose would match.
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const mentions = (name) => accepted.includes(`\`${name}\``) || (name.length >= 3 && new RegExp(`\\b${esc(name)}(?:s|es|ed|ing|al|als)?(?![-\\w])`, 'i').test(accepted));
  // The writers in a "Written by" cell: the names read as above, and every known circuit the cell names anywhere as a
  // whole word ("constructor and deposit", "deposit (via `increment`)"), so wording around a name can't hide it.
  // Matched without regard to case and with the endings Accepted leaks allows ("Deposit", "deposits"): a wrong match
  // can only add a finding. Each word is looked up once, so a large card stays fast.
  const byLower = new Map();   // lowercased name -> every circuit with that name in any case
  for (const c of circuits.keys()) if (c) byLower.set(c.toLowerCase(), [...(byLower.get(c.toLowerCase()) || []), c]);
  const writersOf = (cell) => {
    const set = new Set(names(cell));
    for (const w of String(cell).toLowerCase().match(/[a-z_$][\w$]*/g) || []) {
      const hit = [w, ...['s', 'es', 'ed', 'ing', 'al', 'als'].filter((e) => w.endsWith(e)).map((e) => w.slice(0, -e.length))].find((x) => byLower.has(x));
      if (hit) byLower.get(hit).forEach((c) => set.add(c));
    }
    return [...set];
  };
  const out = [], fieldRows = table(fieldsT, 'Public ledger fields'), fieldNames = new Set(fieldRows.flatMap((r) => names(r[0])));
  for (const r of fieldRows) {
    const field = strip(r[0]), type = plainNumber(r[1] ?? ''), writers = writersOf(r[2] ?? ''), why = strip(r[3] ?? '');
    const called = writers.filter((w) => circuits.has(w) && !/^constructor$/i.test(w));
    const withArgs = writers.filter((w) => circuits.has(w) && NUMERIC.test(circuits.get(w).args));   // a number goes in
    const held = heldType(type), each = names(r[0]), quietArgs = withArgs.every((w) => noAmountArgs(circuits.get(w).args));
    // The field's name excuses it only when no number goes in, or when the number's own name (or "Why public") says the same.
    const benign = each.length > 0 && each.every(saysNoAmount), grows = called.some((w) => each.some((f) => { const e = about(circuits.get(w).effect, f, fieldNames); return /\badds?\b|\bplus\b|\bincreases?\b|\bmoves?\b|\bby\b/i.test(e) && !byOne(e); })), quietName = benign && (whyNoAmount(why) || (quietArgs && !grows));
    if (COIN.test(type) && called.length) { out.push(F('GF-L07', 'leak', `Anyone can read the value of each coin stored in "${field}".`,
      `${field} holds whole coins (value included), written by ${called.join(', ')}; a coin the contract spends later is kept whole on the ledger.`,
      'Keep a commitment to the coin instead and reopen it from a witness, if the amounts must stay hidden.', { fields: each })); continue; }
    // What the card doesn't say is never a pass (GF-L19): a number can come from a witness, a struct or a coin as well.
    const unsaid = (what, whyText) => out.push(F('GF-L19', 'limit', `The card doesn't say what goes into "${field}", so this can't be called clean: ${what}.`, whyText,
      `If it is an amount, or a sum of them, store a commitment instead. If it isn't, name \`${each[0] || field}\` under Accepted leaks and say what it is. A settings file checks it exactly.`, { fields: each.length ? each : [field] }));
    // "Written by" that names no circuit of the card: then nobody knows what goes in, unless it is the constructor alone.
    const nobody = () => {
      const by = onlySetup(r[2] ?? '') ? [...circuits].find(([w, c]) => !/^(?:constructor|deploy)/i.test(w) && each.some((f) => writesTo(c.effect, f))) : null;
      if (by) unsaid(`"Written by" says the constructor alone, and the Effect of ${by[0]} writes it`, 'Every ledger field is public. What a call puts in is public with that call.');
      else if (!onlySetup(r[2] ?? '')) unsaid(`"Written by" names no circuit in the Circuits table (${strip(r[2] ?? '').slice(0, 60) || 'it is empty'})`, 'Every ledger field is public. Without the circuit that writes it, its arguments can\'t be looked at.');
    };
    // A Field holds an amount as it is, or a commitment (transientCommit gives a Field); a card's type can't say which.
    const fieldOf = (kind) => F('GF-L07', 'leak', `Anyone can read each Field in "${field}", and the card doesn't say whether it is an amount or a commitment to one.`,
      `${field} is a public ${kind} of Fields, written by ${withArgs.join(', ')}, which take number arguments. An amount stored as it is can be read; a commitment (transientCommit gives a Field) can't be.`,
      `If it is a commitment, say so under Accepted leaks and name \`${each[0] || field}\`, or store a Bytes<32> one (persistentCommit). If it is an amount, store a commitment instead.`, { fields: each });
    if (/^(?:List|Set|Vector|MerkleTree|HistoricMerkleTree)\s*</.test(type) && NUMBER.test(held) && withArgs.length) {   // T1: Vector<n, Uint<..>> too; L6 (round 10): of Maybe<Uint<..>>
      if (!/\bUint\s*</.test(type)) { out.push(fieldOf(type.split('<')[0].trim())); continue; }
      out.push(F('GF-L07', 'leak', `Anyone can read each number added to "${field}".`,
        `${field} is a public ${type.split('<')[0]} of numbers written by ${withArgs.join(', ')}, which take number arguments; every entry is public.`,
        'Store commitments instead, if the numbers are amounts.', { fields: each }));
      continue;
    }
    if (/\bCounter\b/.test(held)) {
      const steps = called.length > 0 && called.every((w) => each.length > 0 && each.every((f) => { const e = about(circuits.get(w).effect, f, fieldNames); return oneStep(e) && (byOne(e) || words(f).some((w) => ORDINAL.has(w)) || !NUMERIC.test(circuits.get(w).args) || (noAmountArgs(circuits.get(w).args) && !countArg(circuits.get(w).args))); }));
      // "by 1", in so many words, for every circuit that writes it: then no argument goes in, whatever the field is called.
      const exact = steps && called.every((w) => each.every((f) => byOne(about(circuits.get(w).effect, f, fieldNames))));
      if (!called.length) { nobody(); continue; }
      if (withArgs.length && !exact && !(steps && saysNoAmount(each[0] || field))) out.push(F('GF-L07', 'leak', `Anyone can read each amount added to or taken from "${field}".`,
        `${field} is a Counter written by ${withArgs.join(', ')}, which take arguments; Counter amounts are public ledger-operation arguments.`,
        'If the argument is an amount, keep amounts as commitments and publish a total only at round end.', { fields: each }));
      else if (steps ? exact || !AMOUNTISH.test(field) || benign : quietName && called.every((w) => !/\bby\b|\badds?\b|\bmoves?\b/i.test(about(circuits.get(w).effect, each[0], fieldNames)))) out.push(F('GF-N06', 'note', `"${field}" is a public count, by the card's own words.`,
        `${field} is a Counter written by ${called.join(', ')}. If it moves by an amount after all, each amount is public (GF-L07).`, 'Describe the design in a settings file to check it exactly.'));
      else unsaid(`it is a Counter written by ${called.join(', ')}, and the Effect column doesn't say it moves by one`, 'If it moves by one, that is a public count; if by an amount from a witness, a coin or a struct, each amount is public (GF-L07).');
      continue;
    }
    if (!NUMBER.test(held)) {
      const own = (held.replace(/"[^"]*"/g, '').match(/[A-Za-z_]\w*/g) || []).filter((w) => !PLAIN_TYPES.has(w));
      const small = /\bBytes\s*<\s*(\d+)\s*>/.exec(held), packed = small && Number(small[1]) < 16 && (amountish(field) || amountish(why));   // a number, packed
      const said = !own.length && !/\b(?:Boolean|Set|MerkleTreeDigest)\b/.test(held) && amountish(why) && !/^(?:the )?(?:tree's )?root\b|\broot of (?:the|a) [^,;.]*tree\b/i.test(why) && !words(field).some((w) => /^(?:colou?r|type|memo|label|unit|root|mark|marker)s?$/.test(w))
        && !/\b(?:commit\w*|hash\w*|seal\w*|encrypt\w*|nullifiers?|hidden|names?|keys?|address\w*|ids?|label|unit|marks?|markers?|text of|kind of|which|what .* (?:is|was|are) for)\b/i.test(why.replace(/\b(?:for|per|by) (?:each|every) \w+/gi, ''));   // the card's own words: an amount, as bytes or as text
      if (!own.length && held && !packed && !said) continue;   // hashes, keys, yes/no
      if (!called.length) { nobody(); continue; }
      if (said && !packed) { unsaid(`"Why public" speaks of an amount ("${why.slice(0, 60)}") and not of a commitment to one`, 'Every ledger field is public, with everything in it, also as bytes or as text.'); continue; }
      if (packed) { unsaid(`${small[0]} is small enough to hold an amount`, 'Every ledger field is public, with everything in it.'); continue; }
      const plainName = benign && each.every((f) => words(f).some((w) => BENIGN.has(w) && !['at', 'by', 'until', 'when'].includes(w)));   // "shelfAt" says nothing about a type of the card's own
      if (plainName ? quietArgs || whyNone(why) : quietArgs && whyNone(why)) out.push(F('GF-N07', 'note', `"${field}" holds ${own.length ? `${own.join(', ')}, a type of the card's own` : 'a type the card leaves out'}; ground-fault takes the card's word that no amount is in it${why ? ` ("${why.slice(0, 80)}")` : ''}.`,
        'Every ledger field is public, with everything in it.', 'Look at what the type holds. An amount in it is public.'));
      else unsaid(own.length ? `its type, ${own.join(', ')}, can hold amounts` : 'it has no type', `Every ledger field is public, with everything in it, and ${withArgs.length ? 'a number argument goes in' : 'the "Why public" column doesn\'t say what this one holds'}.`);
      continue;
    }
    if (!called.length) { nobody(); continue; }
    if (!withArgs.length || !(/^Map\s*</.test(type) || (TOTALISH.test(field) && /^(?:Maybe\s*<\s*)?(?:Uint\s*<|Field\b)/.test(type)))) {
      if (quietName || (whyNoAmount(why) && quietArgs) || (!withArgs.length && !amountish(field) && called.every((w) => { const e = about(circuits.get(w).effect, each[0] || field, fieldNames); return oneStep(e) && byOne(e); }))) out.push(F('GF-N07', 'note', `"${field}" is a public number and no amount, by the card's own words${withArgs.length ? `; it is written from a number argument (${withArgs.join(', ')})` : ''}.`,
        'Every ledger field is public. A card can\'t be checked against the code.', 'If it is an amount after all, store a commitment instead; to check exactly, describe the design in a settings file.'));
      else unsaid(`it is a public number written by ${called.join(', ')}`, `${withArgs.length ? 'A number argument goes in.' : 'No number argument goes in, but an amount can come from a witness, a struct or a coin just as well.'} If it moves with each call, anyone can work out each call's amount.`);
      continue;
    }
    if (quietName) { out.push(F('GF-N07', 'note', `"${field}" is a public number and no amount, by the card's own words; it is written from a number argument (${withArgs.join(', ')}).`,
      'Every ledger field is public. A card can\'t be checked against the code.', 'If it is an amount after all, store a commitment instead; to check exactly, describe the design in a settings file.')); continue; }
    if (/^Map\s*</.test(type) && /\bField\b/.test(type.split(',').slice(1).join(',')) && !/\bUint\s*</.test(type.split(',').slice(1).join(','))) out.push(fieldOf('map'));
    else if (/^Map\s*</.test(type) && /\bUint\s*<|\bField\b/.test(type.split(',').slice(1).join(','))) out.push(F('GF-L07', 'leak', `Anyone can read the amount stored under each key of "${field}".`,
      `${field} is a public map with number values, written by ${withArgs.join(', ')}.`, 'Store commitments as the values, or drop the map.', { fields: each }));
    else if (TOTALISH.test(field) && /^(?:Maybe\s*<\s*)?(?:Uint\s*<|Field\b)/.test(type)) out.push(F('GF-L01', 'leak', `If "${field}" is updated on every call, anyone can work out each call's change.`,
      `${field} looks like a running total and is written by ${withArgs.join(', ')}, which take arguments; each change is the difference of two readings.`,
      'Update it only when a round closes, over at least 3 actors.', { fields: each }));
  }
  // A field or an argument that is written down where no table row is read: a quote, a list, HTML, plain text, a table under another heading.
  const loose = [], allArgs = new Set([...circuits.values()].flatMap((c) => c.args.match(/[A-Za-z_]\w*/g) || []));
  for (const [key, lines] of sec) {
    const mine = sectionOf(key), rows = mine === 'accepted leaks' ? [] : mine ? lines.filter((l) => !read.has(l) && (/\bUint\s*(?:<|&lt;)|\bCounter\b|`[^`]*\b(?:Field|u?int\d+|u\d+)\b[^`]*`/.test(l))) : lines.filter((l, i) => PIPE.test(l) && RULE.test(lines[i + 1] || '') && /\bfield/i.test(l) && /\btype/i.test(l));
    // "- `pot`: `Uint<64>`, public" in a section of its own, or in a cell: a field without a row.
    if (!/\bwitness|\bprivate\b(?!.*\bpublic\b)/i.test(key) || /\bnot\b/i.test(key)) for (const [i, l] of lines.entries()) {
      if (rows.includes(l) || RULE.test(lines[i + 1] || '') || !/\bpublic\b|\bledger\b|\bwritten by\b/i.test(l)) continue;
      const all = [...l.matchAll(/`([A-Za-z_]\w*)`(?=[^`]{0,40}`?(?:Uint\s*<|Counter\b|Map\s*<|Field\b|u?int\d+|u\d+))/g)], any = [...l.matchAll(/`(?!(?:Uint|Counter|Map|Field|List|Set|Bytes|u?int\d+|u\d+)\b)[A-Za-z_]\w*`/g)];
      for (const m of all) {
        const next = any.find((x) => x.index > m.index), of = l.slice(0, any[0].index) + l.slice(m.index, next ? next.index : l.length);   // what is said of this name, up to the next one
        if (!/\bwitness|\bprivate\b|(?:\bnever|\bnot|n't)\s+(?:\w+\s+){0,3}(?:public|ledger|written)\b/i.test(of) && ![fieldNames, allArgs, circuits].some((x) => x.has(m[1]))) loose.push({ key, l: l.trim().slice(0, 90), said: [m[1]] });
      }
    }
    for (const l of rows) { const said = names((l.match(/`[^`]+`/g) || []).join(' ')).filter((x) => !circuits.has(x) && !/^(?:Uint|Counter|Map|Field|List|Set|Bytes|u?int\d+|u\d+)\b/.test(x)); if (!mine || !said.length || said.some((x) => !fieldNames.has(x) && !allArgs.has(x))) loose.push({ key, l: l.trim().slice(0, 90), said }); }
  }
  // "adds the amount to `pot`", and no row for pot.
  const nowhere = new Map(), typeNames = new Set(fieldRows.flatMap((r) => String(r[1] ?? '').match(/[A-Za-z_]\w*/g) || []));
  // Whatever the verb: "deposits `amount` into `pot`" says where it goes. Not "up to `cap`".
  const goesInto = (effect, n) => new RegExp(`(?<!\\bup )\\b(?:to|into|in)\\s+\`${n}\`(?!(?:(?:,| and|, and) \`\\w+\`)*\\s+(?:to|into|in|on)\\b)`, 'i').test(effect);
  // "adds `seal` to `notes`": what goes in is a value of the circuit's own, where it goes is a field.
  for (const r of table(circT, 'Circuits')) for (const [, n] of String(r[3] ?? '').matchAll(/`([A-Za-z_]\w*)`/g)) if (!fieldNames.has(n) && !allArgs.has(n) && !circuits.has(n) && !typeNames.has(n) && (writesTo(r[3], n) || goesInto(r[3], n))) nowhere.set(n, names(r[0])[0]);
  for (const [n, c] of nowhere) out.push(F('GF-L19', 'limit', `"${c}" writes "${n}", by its Effect, and "Public ledger fields" has no row for it, so it isn't checked.`, 'Every ledger field is public.', `Add a row for \`${n}\`: its type, who writes it and what it holds.`, { fields: [n] }));
  for (const { key, l, said } of loose) out.push(F('GF-L19', 'limit', `The card says something outside its tables, under "${key}", and it isn't checked: "${l}".`, 'Only the rows of the tables under "Public ledger fields" and "Circuits" are read.', 'Put it in the table there, one row per field or circuit.', { fields: said.length ? said : [l] }));
  const removes = [...circuits.keys()].filter((c) => REMOVE.test(c)), adds = [...circuits.keys()].filter((c) => ADD.test(c) && !(removes.length === 1 && removes[0] === c));
  if (adds.length && removes.length) out.push(F('GF-L06', 'narrows', `Anyone can tell an add (${adds.join(', ')}) from a remove (${removes.join(', ')}), and when each happened.`,
    'They are separate circuits, and the circuit each transaction calls is public.', 'Use one circuit for both, with the sign inside the proof.', { fields: [...adds, ...removes] }));
  out.push(F('GF-N01', 'note', 'Anyone can see when each call lands, how many calls there are, and which circuit each one calls.',
    'Block times, transaction counts and circuit names are public for every contract.', 'Nothing to set; plan for it.'));
  for (const f of out) if (f.severity !== 'note' && f.fields && f.fields.every(mentions)) f.accepted = 'listed in the card\'s Accepted leaks';
  return { findings: out, name: (/^#\s+(.+)$/m.exec(md) || [])[1] || 'SPEC card', unit: 'units' };
}

// A part of the contract nobody looked at stays unchecked when it is accepted; an opening or a value looked at by hand doesn't.
const unchecked = (f) => f.code === 'GF-S04' && (f.variant === 'code' || !f.accepted);

// ── run ─────────────────────────────────────────────────────────────────────────
export function check(input, { shield, contract } = {}) {
  if (contract !== undefined && shield === undefined) bad('--contract goes with --shield: the map and the code are read side by side');
  let findings, name, unit, model = null, s = null;
  if (typeof input === 'string') ({ findings, name, unit } = cardFindings(input));
  else {
    s = validate(input);
    const sm = withBoundsTotal(s);   // a goal and a cap close together publish the total, or nearly
    model = buildModel(sm);
    const gap = boundsGap(s);
    if (sm !== s && gap > 0) model = { ...model, describe: `${model.describe}; the goal and cap taken as a total, so amounts found from it are known to within ${gap}` };
    let results = solve(sm, model);
    if (sm.rounds) {   // nothing stops the contract closing after its smallest round: solve that too
      const early = buildModel(sm, { closeEarly: true });
      const seen = new Set(results.map((r) => `${r.audience}|${r.desc}`));
      for (const r of solve(sm, early)) if (!seen.has(`${r.audience}|${r.desc}`)) results.push({ ...r, desc: `${r.desc} (if the contract closes after its smallest round)` });
      model = { ...model, describe: `${model.describe}; and closing after the smallest round` };   // keeps the note above
    }
    findings = [...linearFindings(sm, model, results), ...ruleFindings(s, sm)];
    if (shield !== undefined) findings.push(...shieldFindings(s, shield, contract));
    ({ name, unit } = s);
    const used = new Set();
    for (const f of findings) {
      const a = s.accept.find((x) => x.rule === f.code && x.variant === f.variant && x.about === f.about);
      if (!a || f.severity === 'note') continue;
      used.add(a);
      if (RANK[f.severity] <= RANK[a.severity]) f.accepted = a.why;
      else f.reopened = `accepted as ${LABEL[a.severity]}, but it is now ${LABEL[f.severity]}: accept it again at that severity, or fix it`;
    }
    for (const a of s.accept) if (!used.has(a)) findings.push(F('GF-N04', 'note', `accept lists ${a.rule}${a.variant ? ` (${a.variant})` : ''}${a.about ? ` about ${a.about}` : ''}, which found nothing.`, 'An acceptance for a rule that no longer fires is stale.', 'Remove it from accept.', { stale: a.rule }));
  }
  if (shield !== undefined && s === null) bad('--shield needs a settings file, not a SPEC card');
  findings.sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || a.code.localeCompare(b.code));
  const failing = findings.filter((f) => FAILS.has(f.severity) && !f.accepted);
  return { tool: 'ground-fault', version: VERSION, name, unit, model: model && model.describe, findings, failing: failing.length, not_counted: findings.some((f) => f.code === 'GF-L18'), shield_unchecked: findings.some(unchecked), exit: failing.length ? 1 : 0 };
}

// Text from a design file is printed, never obeyed; terminal control characters are dropped so a name can't
// clear the screen or recolour the report.
const plain = (x) => String(x).replace(/[\t\n\r\u2028\u2029]+/g, ' ').replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '');   // one line per value: a name can't start a report line of its own
const tidy = (r) => ({ ...r, name: plain(r.name), unit: plain(r.unit), findings: r.findings.map((f) => ({ ...f, what: plain(f.what), why: plain(f.why), fix: plain(f.fix), ...(f.accepted ? { accepted: plain(f.accepted) } : {}), ...(f.reopened ? { reopened: plain(f.reopened) } : {}) })) });

export function formatText(r) {
  r = tidy(r);
  const lines = [`ground-fault ${r.version}: ${r.name} (unit: ${r.unit})`];
  if (r.model) lines.push(`Model checked: ${r.model}.`);
  lines.push('');
  const block = (f) => { lines.push(`${LABEL[f.severity].padEnd(8)}${f.code}${f.variant ? ` (${f.variant})` : ''}  ${f.what}`, `        Why: ${f.why}`, `        Fix: ${f.fix}`); if (f.accepted) lines.push(`        Accepted: ${f.accepted}`); if (f.reopened) lines.push(`        Re-opened: ${f.reopened}`); lines.push(''); };
  const open = r.findings.filter((f) => FAILS.has(f.severity) && !f.accepted), acc = r.findings.filter((f) => f.accepted), notes = r.findings.filter((f) => f.severity === 'note');
  open.forEach(block);
  if (acc.length) { lines.push(`Accepted (${acc.length}):`, ''); acc.forEach(block); }
  if (notes.length) { lines.push(`Notes (${notes.length}):`, ''); notes.forEach(block); }
  // What was not counted is said in the last line too, accepted or not: it is the line people read (GF-L18).
  const partly = r.findings.some((f) => f.code === 'GF-L18') ? ' NOT A FULL CHECK: not everything could be counted, so a LEAK can be missing here (GF-L18).' : '';
  const unseen = r.findings.some(unchecked) ? ' NOT A FULL CHECK: part of the contract could not be checked, so a LEAK can be missing here (GF-S04).' : '';
  lines.push(`${r.failing ? `Result: ${r.failing} finding${r.failing === 1 ? '' : 's'} not accepted.` : 'Result: nothing found that the design hasn\'t accepted.'}${partly}${unseen}`);
  return lines.join('\n');
}

/** The "Accepted leaks" section of a midnight-examples SPEC card: accepted findings and notes. Open findings are not listed. */
export function formatSpec(r) {
  r = tidy(r);
  const items = r.findings.filter((f) => f.accepted || (f.severity === 'note' && !f.stale));
  const lines = ['### Accepted leaks', '', `<!-- Written by ground-fault ${r.version}. Findings not accepted are not listed here: fix them or accept them first. -->`, ''];
  const clean = (x) => x.replace(/ In the model \(.*$/, '').replace(/\.$/, '');
  for (const f of items) lines.push(`- ${clean(f.what)}. Why: ${clean(f.why)}.${f.accepted ? ` Accepted: ${clean(f.accepted)}.` : ''} (${f.code}${f.variant ? ` ${f.variant}` : ''})`);
  if (!items.length) lines.push('- None.');
  return lines.join('\n');
}

/** JSON.parse keeps the last of two equal keys and says nothing, so a second "public" would switch facts off.
 *  Returns the first key written twice in one object of this (valid) JSON text, or null. */
export function repeatedKey(text) {
  const open = [];   // one Set of keys per object we are inside, null per array
  let key = false;   // is the next string a key?
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      const keys = open[open.length - 1];
      if (keys && key) { const k = JSON.parse(text.slice(i, j + 1)); if (keys.has(k)) return k; keys.add(k); key = false; }
      i = j;
    } else if (c === '{') { open.push(new Set()); key = true; } else if (c === '[') { open.push(null); key = false; } else if (c === '}' || c === ']') { open.pop(); key = false; } else if (c === ',') key = !!open[open.length - 1];
  }
  return null;
}

const USAGE = 'usage: ground-fault <design.json | SPEC.md> [--format text|json|spec] [--shield <midnight-shield.json> --contract <file.compact | folder> [--contract ...]]';
const MAX_FILES = 2000, MAX_BYTES = 32 * 1024 * 1024;   // of Compact code: a whole home folder given by mistake stops here
/** The .compact files at these paths (a folder: everything in it but node_modules and dot folders), by path from the folder they share. */
export function compactFiles(paths) {
  const all = new Set(), seen = new Set();
  const fail = (p, e) => bad(`--contract: can't read ${p}: ${e.code || e.message}`);
  const walk = (p, top) => {
    let st; try { st = fs.statSync(p); } catch (e) { if (top) fail(p, e); return; }   // a dead link inside a folder is no file
    if (!st.isDirectory()) { if (/\.compact$/i.test(p)) all.add(path.resolve(p)); else if (top) bad(`--contract: ${p} is not a .compact file or a folder`); if (all.size > MAX_FILES) bad(`--contract: more than ${MAX_FILES} .compact files; give the contract's own folder`); return; }
    const real = fs.realpathSync(p); if (seen.has(real)) return; seen.add(real);
    if (seen.size > 20 * MAX_FILES) bad('--contract: too many folders; give the contract\'s own folder');
    let list; try { list = fs.readdirSync(p); } catch (e) { fail(p, e); }
    for (const n of list.sort()) if (n !== 'node_modules' && !n.startsWith('.')) walk(path.join(p, n), false);
  };
  for (const p of paths) walk(p, true);
  const list = [...all], dirs = list.map((f) => path.dirname(f).split(path.sep));
  let n = 0; while (dirs.length && dirs.every((d) => d.length > n && d[n] === dirs[0][n])) n++;
  let bytes = 0; const out = new Map();
  for (const f of list) {
    let t; try { t = fs.readFileSync(f, 'utf8'); } catch (e) { fail(f, e); }
    if ((bytes += t.length) > MAX_BYTES) bad('--contract: more than 32 MB of code; give the contract\'s own folder');
    out.set(f.split(path.sep).slice(n).join('/'), t);
  }
  return out;
}

function main(argv) {
  const args = [...argv];
  let format = 'text', shieldPath, file;
  const contract = [];
  while (args.length) {
    const a = args.shift();
    if (a === '--format') { format = args.shift(); if (!['text', 'json', 'spec'].includes(format)) bad('--format: text, json or spec'); }
    else if (a === '--shield') {
      if (shieldPath !== undefined) bad('--shield: give one map. Run midnight-shield once on a folder that holds every file, so nothing is compared and then dropped');
      shieldPath = args.shift(); if (!shieldPath) bad('--shield: give the path to midnight-shield\'s JSON');
    } else if (a === '--contract') { const p = args.shift(); if (!p) bad('--contract: give a .compact file or a folder'); contract.push(p); }
    else if (a === '--version') { process.stdout.write(`${VERSION}\n`); return 0; }
    else if (a === '-h' || a === '--help') { process.stdout.write(`${USAGE}\n`); return 0; }
    else if (a.startsWith('-')) bad(`unknown option ${a}`);
    else if (file) bad('give one design file');
    else file = a;
  }
  if (!file) bad(USAGE);
  const read = (p) => { try { return fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''); } catch (e) { bad(`can't read ${p}: ${e.code || e.message}`); } };
  const parse = (p) => { try { return JSON.parse(read(p)); } catch (e) { if (e instanceof InputError) throw e; bad(`${p} is not valid JSON: ${e.message}`); } };
  const isCard = /\.md$/i.test(file);
  const design = isCard ? read(file) : parse(file);
  const twice = isCard ? null : repeatedKey(read(file));
  if (twice !== null) bad(`${file}: the key "${twice}" is written twice in one object; the second would replace the first without a word`);
  if (!isCard && !isObj(design)) bad(`${file}: the settings file must hold one JSON object`);
  const r = check(design, { shield: shieldPath === undefined ? undefined : parse(shieldPath), contract: contract.length ? compactFiles(contract) : undefined });
  process.stdout.write(`${format === 'json' ? JSON.stringify(r, null, 2) : format === 'spec' ? formatSpec(r) : formatText(r)}\n`);
  if (format === 'spec' && r.failing) process.stderr.write(`ground-fault: ${r.failing} finding${r.failing === 1 ? '' : 's'} not accepted, so not listed. Run without --format spec to see them.\n`);
  return r.exit;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  process.stdout.on('error', () => { process.exitCode = 2; });   // a closed pipe is not a finding
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (e) {   // exit 1 means findings, so any other failure must not look like one
    process.stderr.write(e instanceof InputError ? `ground-fault: ${plain(e.message)}\n` : `ground-fault: internal error: ${e && e.stack || e}\n`);
    process.exitCode = 2;
  }
}
