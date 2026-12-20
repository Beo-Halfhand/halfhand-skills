#!/usr/bin/env node
// ground-fault: reads a contract design and says, in plain words, what anyone reading the chain can work out from
// what it makes public, alone and in combination. Any quantity, any unit.
//
//   node ground-fault.mjs <design.json | SPEC.md> [--format text|json|spec] [--shield <midnight-shield.json>]
//
// A design is a settings file (format "disclosure-kit/0", see references/settings.md) or a midnight-examples SPEC
// card. --shield compares a settings file with midnight-shield's disclosure map of the real contract
// (`midnight-shield <dir> --print disclosures --format json`, which you run yourself).
// Exit 0: nothing found that the design hasn't accepted. 1: findings not accepted. 2: the input can't be read.
// Offline: reads the files named, writes only to stdout and stderr, starts no process, opens no connection.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Span } from './span.mjs';

export const VERSION = '0.1.1';
export const FORMAT = 'disclosure-kit/0';
export const COUNTER_STEP_MAX = 65535;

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
  in_range: ['when', 'bounds_set', 'asks'], everyone_paid: ['when', 'per_slot'],
};
export const CODES = ['GF-L00', 'GF-L01', 'GF-L02', 'GF-L03', 'GF-L04', 'GF-L05', 'GF-L06', 'GF-L07', 'GF-L08',
  'GF-L09', 'GF-L10', 'GF-L11', 'GF-L12', 'GF-L13', 'GF-L14', 'GF-L15', 'GF-L16', 'GF-L17', 'GF-D01', 'GF-D02', 'GF-D03', 'GF-N01', 'GF-N02', 'GF-N03', 'GF-N04', 'GF-N05', 'GF-N06', 'GF-N07', 'GF-S01', 'GF-S02'];
export const ABOUT = new Set(['GF-L04', 'GF-L13', 'GF-S01', 'GF-S02', 'GF-D03']);
export const VARIANTS = { 'GF-L04': ['after', 'asks', 'change', 'round'], 'GF-L05': ['after', 'asks', 'change', 'round', 'bound'],
  'GF-L09': ['who', 'last'], 'GF-L10': ['named', 'linked', 'payer'], 'GF-L13': ['floor', 'ceiling'], 'GF-L17': ['all', 'member'] };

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
    }
    if (f.fact === 'in_range') {
      oneOf(f.bounds_set, ['before', 'after'], `${w}.bounds_set`);
      if (!isInt(f.asks, 1)) bad(`${w}.asks: how many times the question is answered; a whole number, 1 or more`);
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
      if (ABOUT.has(a.rule)) { if (typeof a.about !== 'string' || !a.about.trim()) bad(`accept[${i}].about: ${a.rule} can fire for several facts or fields; name the one you accept (a fact like "at_most_cap", or a ledger field)`); }
      else if (a.about !== undefined) bad(`accept[${i}].about: ${a.rule} is about the whole design; leave "about" out`);
      if (a.rule.startsWith('GF-N')) bad(`accept[${i}].rule: ${a.rule} is a note; notes never fail, so there is nothing to accept`);
      if (typeof a.why !== 'string' || a.why.trim().length < 3) bad(`accept[${i}].why: say why this is acceptable (a sentence)`);
    });
  }
  if (s.notes !== undefined && typeof s.notes !== 'string') bad('notes: must be a string');
  return { ...s, unit: s.unit || 'units', name: s.name || 'unnamed design', rounds: s.rounds || null, accept: s.accept || [] };
}

const fact = (s, name) => s.public.find((f) => f.fact === name);
const WHEN_ORDER = ['every_change', 'round_end', 'once'];
/** How far apart a goal and a cap with values are, when two yes answers pin the total closer than one amount can
 *  move it (0 = exactly). null when they don't. */
export function boundsGap(s) {
  const g = fact(s, 'at_least_goal'), c = fact(s, 'at_most_cap');
  if (!g || !c || g.value === undefined || c.value === undefined) return null;
  const w = c.value - g.value;
  return w >= 0 && w < s.amounts.max ? w : null;
}
/** A goal and a cap that pin the total (exactly, or to within less than one amount): model the pair as a total, so
 *  every combination with it is checked. Amounts worked out from it are then known to within the gap. */
function withBoundsTotal(s) {
  const g = fact(s, 'at_least_goal'), c = fact(s, 'at_most_cap');
  if (boundsGap(s) === null || fact(s, 'total')) return s;
  const when = WHEN_ORDER[Math.max(WHEN_ORDER.indexOf(g.when), WHEN_ORDER.indexOf(c.when))];
  return { ...s, public: [...s.public, { fact: 'total', when }] };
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
    `The total is public after every change, so each change is the difference between two totals. ${ex('GF-L01')}`,
    'Publish the total at the end of each round ("when": "round_end") and set rounds.min_per_round to 3 or more.'));
  if (groups.has('GF-L02')) out.push(F('GF-L02', 'leak', `Anyone can work out what one actor added or removed, in ${u}.`,
    `${s.rounds ? `A round may close with only ${s.rounds.min_per_round} actor${s.rounds.min_per_round === 1 ? '' : 's'}, and its total` : 'With a single holder, the total'} is then that actor's own amount. ${ex('GF-L02')}`,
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
  const kMin = s.rounds ? Math.min(s.rounds.min_per_round, s.holders.max) : 1;   // fewest actors behind one answer
  // Revealed amounts are known numbers: subtract them and only the hidden seats are left. The worst answer has as
  // many revealed actors behind it as it can hold (all but one seat of the smallest round; with no rounds, all of
  // them), so the fewest hidden seats.
  const amt = fact(s, 'amount');
  const revealed = !amt ? 0 : amt.holders === 'all' ? s.holders.max : Math.min(amt.holders, s.holders.max);
  const r0 = s.rounds ? Math.min(revealed, kMin - 1) : revealed;
  const kh = Math.max(kMin - r0, 1);   // hidden seats behind the worst answer
  for (const name of ['at_least_goal', 'at_most_cap']) {
    const f = fact(s, name);
    if (!f) continue;
    const word = name === 'at_least_goal' ? 'goal' : 'cap';
    if (f.goal_set === 'after') out.push(F('GF-L04', 'leak', `Anyone can find the total in ${u}, by asking again with a different ${word}.`,
      `The ${word} can be set after amounts are in, so each yes/no halves the range the total can be in.`,
      `Fix the ${word} before anyone adds ("goal_set": "before") and answer it once ("asks": 1).`, { variant: 'after', about: name }));
    else if (f.asks > 1) out.push(F('GF-L04', 'narrows', `Anyone can narrow down the total in ${u}: ${f.asks} answers give up to ${f.asks} bits about it.`,
      `The ${word} question is answered ${f.asks} times.`, `Answer it once ("asks": 1).`, { variant: 'asks', about: name }));
    if (f.when === 'every_change') out.push(F('GF-L04', 'narrows', `Anyone can tell which change crossed the ${word}, and that it was at least the gap left before it.`,
      `The yes/no is public after every change, so the change where it flips is the one that crossed.`,
      `Publish it at the end of each round, or once at the close ("when": "round_end" or "once").`, { variant: 'change', about: name }));
    else if (f.when === 'round_end') out.push(F('GF-L04', 'narrows', `Anyone can tell in which round the total crossed the ${word}, which bounds that round's total in ${u}.`,
      `The yes/no is public at the end of every round.`, `Publish it once at the close ("when": "once"), or accept it.`, { variant: 'round', about: name }));
    // What one yes/no says about a single actor, when the goal or cap is known: k actors, each at most amounts.max.
    if (f.value === undefined && s.rounds && kh <= 2 && !PUBLIC_STORAGE.has(s.amounts.stored_as)) out.push(F('GF-D03', 'design',
      `Give the ${word}'s value: only ${kh} hidden actor${kh === 1 ? '' : 's'} can be behind one answer, so its yes/no can bound ${kh === 1 ? 'that actor\'s amount' : 'their amounts'}.`,
      `The smallest round allows ${kMin} actor${kMin === 1 ? '' : 's'}${r0 ? `, ${r0} of them revealed` : ''}. Without the value, ground-fault can't say how much the answer gives away.`,
      `Add "value" to the ${name} fact, or raise rounds.min_per_round.`, { about: name }));
    else if (f.value === undefined) out.push(F('GF-N05', 'note', `Give the ${word}'s value ("value") to check what its yes/no says about one actor's amount.`,
      `With the value, ground-fault checks whether the answer puts a floor or a ceiling under each actor's amount (GF-L13).`, `Add "value" to the ${name} fact.`));
    else {
      const M = s.amounts.max;
      const V = name === 'at_least_goal' ? f.value : f.value + 1;   // "met" means ≥ goal; "over the cap" means ≥ cap + 1
      // At least ceil(V / M) actors must be behind a total of V, and at least kMin; the worst case is the fewest.
      const kEff = Math.max(kh, Math.ceil(V / M));   // hidden actors, the revealed ones' known sum taken as 0 (worst case)
      const floor = V - (kEff - 1) * M;   // the total is at least V (met, or over the cap) with each other actor at most M
      const minus = r0 ? `, minus what the ${r0} revealed actor${r0 === 1 ? '' : 's'} behind it put in` : '';
      if (floor > 0 && kEff <= s.holders.max) out.push(F('GF-L13', floor >= M && !r0 ? 'leak' : 'narrows', `${name === 'at_least_goal' ? 'A "met"' : 'An "over the cap"'} answer says each ${r0 ? 'hidden ' : ''}actor put in ${floor >= M && !r0 ? `exactly ${M} ${u}, the most an amount can be` : `at least ${floor} ${u}${minus}`}.`,
        `${kEff} hidden actor${kEff === 1 ? '' : 's'} can be behind one answer${r0 ? `, beside ${r0} revealed` : ''}, each with at most ${M}; to reach ${V}, each must bring at least ${V} − ${kEff - 1} × ${M}${minus}.`,
        `Make the ${word} no more than (fewest actors − 1) × amounts.max: raise rounds.min_per_round, lower the ${word}, or raise amounts.max.`, { variant: 'floor', about: name }));
      // "not met": total < goal; "under the cap": total < cap + 1. Either way every amount is below V.
      const tighter = f.value < M;   // "each is below the goal" or "each is at most the cap", tighter than amounts.max
      if (!removes && (tighter || r0 > 0)) out.push(F('GF-L13', V <= 1 ? 'leak' : 'narrows', V <= 1 ? `${name === 'at_least_goal' ? 'A "not met"' : 'An "under the cap"'} answer says every ${r0 ? 'hidden ' : ''}amount behind it is 0.`
        : `${name === 'at_least_goal' ? 'A "not met"' : 'An "under the cap"'} answer says each ${r0 ? 'hidden ' : ''}actor put in less than ${V} ${u}${minus}${tighter && !r0 ? `, tighter than the ${M} limit` : ''}.`,
        `Amounts are never negative here, so a total under ${V} means every single amount is under it too${r0 ? `; with ${r0} revealed amount${r0 === 1 ? '' : 's'} behind it, the rest must fit under what is left, which can be less than ${M}` : ''}.`,
        `Make the ${word} at least amounts.max, or lower amounts.max to the ${word}.`, { variant: 'ceiling', about: name }));
    }
  }
  const range = fact(s, 'in_range');
  const M1 = s.amounts.max === 1;
  if (range) {
    out.push(F('GF-L05', M1 ? 'leak' : 'narrows', M1 ? `Each holder's in-range answer can be their amount itself, in ${u}.` : `Each holder's in-range answer bounds that holder's own amount, in ${u}.`,
      M1 ? 'Amounts are 0 or 1, so a range that leaves out one of them says which it is.' : 'Inside or outside the bounds is public for every holder who answers, so anyone learns which side of each bound that amount is on.',
      'Publish a group fact instead (a goal, or "everyone paid"), or accept it.', { variant: 'bound' }));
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
    `Amounts up to ${s.amounts.max} ${u} can't go through a Counter in one step.`,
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
  const gap = boundsGap(s);
  if (gap !== null && gap > 0) out.push(F('GF-L16', 'leak',
    `The goal (${goal.value}) and the cap (${cap.value}) are ${gap} apart, less than one amount can be, so two yes answers put the total within ${gap} ${u}.`,
    `At least the goal and at most the cap leave ${gap + 1} possible totals. ground-fault then checks it as a public total: any amount it can work out is known to within ${gap}.`,
    `Use a goal or a cap, or set them at least amounts.max (${s.amounts.max}) apart; or accept it.`));
  if (goal && cap && goal.value !== undefined && goal.value === cap.value) out.push(F('GF-L15', 'leak',
    `The goal and the cap are the same number (${goal.value}), so two yes answers publish the total exactly, in ${u}.`,
    'At least the goal and at most the cap means exactly the value. ground-fault then checks it as a public total.',
    'Use a goal or a cap, not both at one value; or accept that the total is public when both say yes.'));
  if (removes && ((s.remove_rule.who === 'holder_own' && s.remove_rule.whole !== false) || s.remove_rule.whole === true) && (total || goal || cap) && !PUBLIC_STORAGE.has(s.amounts.stored_as)) out.push(F('GF-L12', 'leak',
    `A published total can come down to one holder's deposit, in ${u}.`,
    `${s.remove_rule.who === 'holder_own' ? 'Holders take back their own adds.' : 'Removes can take back a whole earlier add (a refund).'} If a remove takes back a whole earlier add, the total is the sum of the deposits still in, and once only one is left the total is that one amount. Rounds don't help: the total carries over between them.`,
    'Have the contract publish only while at least 3 deposits are open, and accept this with that reason; or set remove_rule.whole to false if removes can never take back exactly one deposit.'));
  if (!s.rounds && (total || goal || cap) && !PUBLIC_STORAGE.has(s.amounts.stored_as) && !(total && total.when === 'every_change')) out.push(F('GF-L14', 'leak',
    `Nothing stops a total being published when only one holder has added, and then it is that holder's amount, in ${u}.`,
    'There are no rounds, so the settings set no fewest number of actors behind a published total, goal or cap.',
    'Add "rounds": { "min_per_round": 3 } (one round is fine), and have the contract refuse to publish with fewer actors.'));
  if (goal && cap && (goal.value === undefined || cap.value === undefined)) out.push(F('GF-D02', 'design',
    'Give both values: a goal and a cap together can pin the total, and without both values this can\'t be checked.',
    'At least the goal and at most the cap leave only the totals between them. ground-fault needs both numbers to see how few that is (GF-L15, GF-L16).',
    'Add "value" to both the at_least_goal and the at_most_cap facts.'));
  // An extreme total. Sums are solved as equations, which can't see that each amount lies between 0 and amounts.max
  // (and each net change between -max and max with removes). A total over k hidden actors that is 0 or k × max is
  // only possible if every one of them is at the end of that range, so the total gives them all away.
  const ttl = fact(sm, 'total');
  if (ttl && ttl.when !== 'every_change' && !PUBLIC_STORAGE.has(s.amounts.stored_as)) {
    const M = s.amounts.max, range = removes ? 2 * M + 1 : M + 1;       // values one actor's net change can take
    const ends = removes ? `-${M} or ${M} each (net)` : `0 or ${M} each`;
    const kinds = [['all', kh, 'anyone'], ['member', kh - 1, 'a member who knows their own amount']];
    for (const [variant, k, who] of kinds) {
      if (k < 2 || (variant === 'member' && kh < 3)) continue;           // 1 hidden actor (or 2, for a member) is a sum leak already
      const odds = 2 / range ** k;                                       // the chance of an extreme, if amounts were spread evenly
      out.push(F('GF-L17', odds >= 0.01 ? 'leak' : 'narrows',
        `When a published total is at its lowest or highest, ${who} can work out every ${variant === 'member' ? 'other ' : ''}hidden amount behind it, in ${u}.`,
        `With ${k} hidden actor${k === 1 ? '' : 's'} behind the smallest total${variant === 'member' ? ' (besides the member)' : ''}, a total of ${removes ? `-${k * M} or ${k * M}` : `0 or ${k * M}`} means ${ends}. ${odds >= 0.01 ? `With ${removes ? `net changes from -${M} to ${M}` : `amounts from 0 to ${M}`}, that is likely: about ${odds >= 0.1 ? Math.round(odds * 100) : (odds * 100).toFixed(1)}% of rounds if amounts were spread evenly, and more if people tend to pay all or nothing.` : `Rare with amounts up to ${M} (about ${(odds * 100).toPrecision(2)}% of rounds if spread evenly), but certain when it happens.`}`,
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
export function shieldFindings(s, map) {
  if (!isObj(map) || map.tool !== 'midnight-shield' || !Array.isArray(map.disclosures)) bad('--shield: expected the JSON from `midnight-shield <dir> --print disclosures --format json` ({ "tool": "midnight-shield", "disclosures": [...] })');
  const fields = s.ledger_fields || {};
  const lookup = (k) => (Object.hasOwn(fields, k) ? fields[k] : undefined);   // never an inherited key like "constructor"
  const out = [];
  const where = (d) => `${d.file || '?'}:${d.loc && d.loc.line ? d.loc.line : '?'}`;
  for (let d of map.disclosures) {
    if (!isObj(d) || d.via !== 'ledger write' || typeof d.target !== 'string' || !d.target) continue;
    if (d.sources !== undefined && (!Array.isArray(d.sources) || !d.sources.every((x) => typeof x === 'string'))) bad('--shield: a disclosure\'s "sources" must be a list of strings');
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
  return out;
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
function table(lines, where) {
  const rows = [];
  let block = [], first = true, header = null;   // one table: lines in a row that start with "|"; header: the first table's
  const flush = () => {
    const cells = block.map((l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim()));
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
    if (first && skip) header = cells[0].map((c) => c.toLowerCase()).join('|');
    cells.forEach((r, i) => { if (i >= skip && !rule(r) && !blank(r)) rows.push(r); });
    block = [];
    first = false;
  };
  for (const l of lines || []) if (/^\s*\|/.test(l)) block.push(l); else if (block.length) flush();
  if (block.length) flush();
  return rows;
}
const names = (cell) => {   // backticked names; a cell without backticks is split on commas
  const ticks = [...String(cell).matchAll(/`([^`]+)`/g)].map((m) => m[1]);
  return (ticks.length ? ticks : String(cell).replace(/\*/g, '').split(/[,;/]/)).map((x) => x.replace(/\(.*$/, '').trim().split(/\s+/)[0].replace(/[:.,;!?]+$/, '')).filter(Boolean);
};
const strip = (x) => String(x).replace(/`/g, '').trim();
const NUMERIC = /:\s*(?:Uint\s*<|Field\b|Vector\s*<[^>]*\b(?:Uint\s*<|Field\b))/;   // an argument typed as a number, or a vector of them
// Circuit names are split into words (camelCase, snake_case, digits) and a name counts as an add or a remove when one
// of its words starts with one of these, so "addFunds" and "withdraw_all" match but "transferOwnership" doesn't.
const ADD_WORDS = ['add', 'deposit', 'contribute', 'tip', 'mint', 'increment', 'credit', 'fund', 'pay', 'give', 'donate', 'stock', 'receive', 'put', 'buy'];
const REMOVE_WORDS = ['remove', 'withdraw', 'burn', 'decrement', 'debit', 'spend', 'take', 'redeem', 'refund', 'claim', 'pick', 'ship', 'sell', 'cash', 'payout'];
const words = (name) => String(name).replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^A-Za-z]+/).filter(Boolean).map((w) => w.toLowerCase());
const kind = (w) => (REMOVE_WORDS.some((x) => w.startsWith(x)) ? 'remove' : ADD_WORDS.some((x) => w.startsWith(x)) ? 'add' : null);   // "payout" is a remove
const isKind = (k) => (name) => words(name).some((w) => kind(w) === k);
const ADD = { test: isKind('add') }, REMOVE = { test: isKind('remove') };
const TOTALISH = /total|sum|pool|balance|supply|raised|volume|pot|stock|reserve|tally/i;

export function cardFindings(md) {
  const sec = sections(md);
  const get = (k) => [...sec.entries()].find(([h]) => h.startsWith(k))?.[1];
  const fieldsT = get('public ledger fields'), circT = get('circuits');
  if (!fieldsT || !circT) bad('SPEC card: needs "Public ledger fields" and "Circuits" sections (the midnight-examples card format)');
  // An empty table would read as "nothing found". "None." is how the card format says a contract has no public fields;
  // it can't say that of circuits.
  if (!table(circT, "Circuits").length) bad('SPEC card: the "Circuits" section has no table rows; add one row per exported circuit');
  if (!table(fieldsT, "Public ledger fields").length && !/^none\.?$/i.test(fieldsT.join('\n').trim())) bad('SPEC card: the "Public ledger fields" section has no table rows; add one row per field, or write "None."');
  // A circuit named in more than one row (a notes sub-table, a row repeated) keeps what every row says: the args and
  // effects are joined, so a later row can't hide the number argument of an earlier one.
  const circuits = new Map();
  // The names in a circuit cell are read as "Written by" cells are: the backticked ones, else the first word of each
  // comma-separated part, a note in brackets dropped ("`deposit` (anyone)", "`deposit`, `depositFor`").
  for (const r of table(circT, "Circuits")) for (const name of names(r[0])) {
    const was = circuits.get(name), row = { args: strip(r[2] ?? ''), effect: strip(r[3] ?? '') };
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
  const out = [];
  for (const r of table(fieldsT, "Public ledger fields")) {
    const field = strip(r[0]), type = strip(r[1] ?? ''), writers = writersOf(r[2] ?? '');
    const withArgs = writers.filter((w) => circuits.has(w) && NUMERIC.test(circuits.get(w).args));   // a number goes in
    const coinWriters = writers.filter((w) => circuits.has(w) && /ShieldedCoinInfo/.test(circuits.get(w).args));
    if (/ShieldedCoinInfo/.test(type) && coinWriters.length) { out.push(F('GF-L07', 'leak', `Anyone can read the value of each coin stored in "${field}".`,
      `${field} holds whole coins (value included), written by ${coinWriters.join(', ')}; a coin the contract spends later is kept whole on the ledger.`,
      'Keep a commitment to the coin instead and reopen it from a witness, if the amounts must stay hidden.', { fields: [field] })); continue; }
    if (/^(?:List|Set)\s*<\s*(?:Uint\s*<|Field\b)/.test(type) && withArgs.length) {
      out.push(F('GF-L07', 'leak', `Anyone can read each number added to "${field}".`,
        `${field} is a public ${type.split('<')[0]} of numbers written by ${withArgs.join(', ')}, which take number arguments; every entry is public.`,
        'Store commitments instead, if the numbers are amounts.', { fields: [field] }));
      continue;
    }
    if (/\bCounter\b/.test(type) && !withArgs.length && writers.some((w) => circuits.has(w))) {
      out.push(F('GF-N06', 'note', `The card doesn't say how much "${field}" moves per call.`,
        `${field} is a Counter written by ${writers.join(', ')}, which take no number argument. If it moves by one, that is a public count; if by an amount from a witness or a struct argument, each amount is public (GF-L07).`,
        'Describe the design in a settings file to check it exactly.'));
      continue;
    }
    if (!withArgs.length) continue;
    if (/\bCounter\b/.test(type)) out.push(F('GF-L07', 'leak', `Anyone can read each amount added to or taken from "${field}".`,
      `${field} is a Counter written by ${withArgs.join(', ')}, which take arguments; Counter amounts are public ledger-operation arguments.`,
      'If the argument is an amount, keep amounts as commitments and publish a total only at round end.', { fields: [field] }));
    else if (/^Map\s*</.test(type) && /\bUint\s*<|\bField\b/.test(type.split(',').slice(1).join(','))) out.push(F('GF-L07', 'leak', `Anyone can read the amount stored under each key of "${field}".`,
      `${field} is a public map with number values, written by ${withArgs.join(', ')}.`, 'Store commitments as the values, or drop the map.', { fields: [field] }));
    else if (TOTALISH.test(field) && /^(?:Uint\s*<|Field\b)/.test(type)) out.push(F('GF-L01', 'leak', `If "${field}" is updated on every call, anyone can work out each call's change.`,
      `${field} looks like a running total and is written by ${withArgs.join(', ')}, which take arguments; each change is the difference of two readings.`,
      'Update it only when a round closes, over at least 3 actors.', { fields: [field] }));
    else if (/^(?:Uint\s*<|Field\b)/.test(type)) out.push(F('GF-N07', 'note', `"${field}" is a number written from a number argument (${withArgs.join(', ')}); if that argument is an amount, it is public.`,
      'Every ledger field is public. A card doesn\'t say whether the argument is an amount or, say, a deadline.',
      'If it is an amount, store a commitment instead; to check exactly, describe the design in a settings file.'));
  }
  const adds = [...circuits.keys()].filter((c) => ADD.test(c)), removes = [...circuits.keys()].filter((c) => REMOVE.test(c) && !ADD.test(c));
  if (adds.length && removes.length) out.push(F('GF-L06', 'narrows', `Anyone can tell an add (${adds.join(', ')}) from a remove (${removes.join(', ')}), and when each happened.`,
    'They are separate circuits, and the circuit each transaction calls is public.', 'Use one circuit for both, with the sign inside the proof.', { fields: [...adds, ...removes] }));
  out.push(F('GF-N01', 'note', 'Anyone can see when each call lands, how many calls there are, and which circuit each one calls.',
    'Block times, transaction counts and circuit names are public for every contract.', 'Nothing to set; plan for it.'));
  for (const f of out) if (f.severity !== 'note' && f.fields && f.fields.every(mentions)) f.accepted = 'listed in the card\'s Accepted leaks';
  return { findings: out, name: (/^#\s+(.+)$/m.exec(md) || [])[1] || 'SPEC card', unit: 'units' };
}

// ── run ─────────────────────────────────────────────────────────────────────────
export function check(input, { shield } = {}) {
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
    if (shield !== undefined) findings.push(...shieldFindings(s, shield));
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
  return { tool: 'ground-fault', version: VERSION, name, unit, model: model && model.describe, findings, failing: failing.length, exit: failing.length ? 1 : 0 };
}

// Text from a design file is printed, never obeyed; terminal control characters are dropped so a name can't
// clear the screen or recolour the report.
const plain = (x) => String(x).replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, '');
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
  lines.push(r.failing ? `Result: ${r.failing} finding${r.failing === 1 ? '' : 's'} not accepted.` : 'Result: nothing found that the design hasn\'t accepted.');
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

function main(argv) {
  const args = [...argv];
  let format = 'text', shieldPath, file;
  while (args.length) {
    const a = args.shift();
    if (a === '--format') { format = args.shift(); if (!['text', 'json', 'spec'].includes(format)) bad('--format: text, json or spec'); }
    else if (a === '--shield') { shieldPath = args.shift(); if (!shieldPath) bad('--shield: give the path to midnight-shield\'s JSON'); }
    else if (a === '--version') { process.stdout.write(`${VERSION}\n`); return 0; }
    else if (a === '-h' || a === '--help') { process.stdout.write('usage: ground-fault <design.json | SPEC.md> [--format text|json|spec] [--shield <midnight-shield.json>]\n'); return 0; }
    else if (a.startsWith('-')) bad(`unknown option ${a}`);
    else if (file) bad('give one design file');
    else file = a;
  }
  if (!file) bad('usage: ground-fault <design.json | SPEC.md> [--format text|json|spec] [--shield <midnight-shield.json>]');
  const read = (p) => { try { return fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, ''); } catch (e) { bad(`can't read ${p}: ${e.code || e.message}`); } };
  const parse = (p) => { try { return JSON.parse(read(p)); } catch (e) { if (e instanceof InputError) throw e; bad(`${p} is not valid JSON: ${e.message}`); } };
  const isCard = /\.md$/i.test(file);
  const r = check(isCard ? read(file) : parse(file), { shield: shieldPath === undefined ? undefined : parse(shieldPath) });
  process.stdout.write(`${format === 'json' ? JSON.stringify(r, null, 2) : format === 'spec' ? formatSpec(r) : formatText(r)}\n`);
  if (format === 'spec' && r.failing) process.stderr.write(`ground-fault: ${r.failing} finding${r.failing === 1 ? '' : 's'} not accepted, so not listed. Run without --format spec to see them.\n`);
  return r.exit;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  process.stdout.on('error', () => { process.exitCode = 2; });   // a closed pipe is not a finding
  try { process.exitCode = main(process.argv.slice(2)); }
  catch (e) {   // exit 1 means findings, so any other failure must not look like one
    process.stderr.write(e instanceof InputError ? `ground-fault: ${e.message}\n` : `ground-fault: internal error: ${e && e.stack || e}\n`);
    process.exitCode = 2;
  }
}
