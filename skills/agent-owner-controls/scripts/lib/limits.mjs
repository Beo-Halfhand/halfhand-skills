// limits.mjs: owner limits. One policy file the owner writes, one check() the driver calls before every action
// that changes anything, and a log of every "no".
//
//   policy.json     the owner writes it; the agent never does (re-read on every call, so tightening needs no restart)
//   STOP            the owner writes it: everything except read-only actions is refused while it exists
//   spent/          the agent writes it: spend today and this week (in the owner's time zone), the freeze latch.
//                   spent.json is a copy of it. How it stays right with several programs at once: count.mjs
//   refusals.jsonl  the agent appends: { at, mode, action, rule, reason, amount?, to?, approved?, wouldRefuse? }
//
// A spend is counted BEFORE it happens: check() with an amount writes it down, and only then says ok. So two programs
// that ask at the same moment can't both have the last of the limit, and a crash or a lost reply afterwards can't lose
// the spend. It stays counted unless you give it back, and you may only do that when it surely never went out:
//
//   const c = limits.check('buy', { amount: 16 });   // counted now
//   if (!c.ok) return;
//   await buy();                                     // no answer, or an error? Leave it. It counts as spent
//   limits.record(16, c.id);                         // the real price
//   // limits.giveBack(c.id)                         // instead: it was surely never sent
//
// needsHuman actions are refused unless the policy has "approvals": "asks" AND the driver passes { approved: <ask id> }
// from approvalFrom() in asks.mjs, which binds the approval to the exact action, amount and counterparty in the ask.
//
// Order of checks: read-only actions always pass. Then the hard stops (STOP, mode "off", past `expires`, frozen),
// then needsHuman, allow, neverTo, floors, spend caps, rates. No valid policy.json = everything refused (fails closed).
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { add, CountError, latest, openCount, takeOff } from './count.mjs';
import { appendLine, readJson } from './files.mjs';
import { mask } from '../../../fleet-dashboard/scripts/lib/mask.mjs';

const KNOWN = new Set(['mode', 'tz', 'expires', 'spend', 'allow', 'readOnly', 'needsHuman', 'approvals', 'neverTo', 'floors', 'rate', 'perMinute', 'onBreach', 'note']);

/** Check a policy object. Returns a list of problems (empty = fine). */
export function policyProblems(p) {
  const bad = [];
  if (!p || typeof p !== 'object' || Array.isArray(p)) return ['policy.json is not a JSON object'];
  for (const k of Object.keys(p)) if (!KNOWN.has(k)) bad.push(`unknown field "${k}" (a typo would silently turn a rule off)`);
  if (!['on', 'shadow', 'off'].includes(p.mode)) bad.push('mode must be "on", "shadow" or "off"');
  if (p.tz !== undefined) { try { new Intl.DateTimeFormat('en', { timeZone: p.tz }); } catch { bad.push(`tz "${p.tz}" is not a time zone`); } }
  if (p.expires !== undefined && !Number.isFinite(Date.parse(p.expires))) bad.push('expires must be a date');
  for (const k of ['allow', 'readOnly', 'needsHuman', 'neverTo']) if (p[k] !== undefined && !(Array.isArray(p[k]) && p[k].every((x) => typeof x === 'string'))) bad.push(`${k} must be a list of names`);
  if (!Array.isArray(p.allow)) bad.push('allow is required (the actions this agent may take)');
  const s = p.spend ?? {};
  for (const k of ['perAction', 'perDay', 'perWeek']) if (s[k] !== undefined && !(Number.isFinite(s[k]) && s[k] >= 0)) bad.push(`spend.${k} must be a number >= 0`);
  for (const [k, v] of Object.entries(p.floors ?? {})) if (!Number.isFinite(v)) bad.push(`floors.${k} must be a number`);
  for (const [k, v] of Object.entries(p.rate ?? {})) if (!(Number.isInteger(v?.perHour) && v.perHour >= 0)) bad.push(`rate.${k}.perHour must be a whole number`);
  if (p.perMinute !== undefined && !(Number.isInteger(p.perMinute) && p.perMinute >= 0)) bad.push('perMinute must be a whole number');
  if (p.onBreach !== undefined && !['refuse', 'freeze'].includes(p.onBreach)) bad.push('onBreach must be "refuse" or "freeze"');
  if (p.approvals !== undefined && !['off', 'asks'].includes(p.approvals)) bad.push('approvals must be "off" or "asks"');
  return bad;
}

// Day and week (starting Monday) as dates in the owner's time zone.
function periods(ms, tz) {
  const [y, m, d] = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms)).split('-').map(Number);
  const local = Date.UTC(y, m - 1, d);
  const day = new Date(local).toISOString().slice(0, 10);
  const week = new Date(local - ((new Date(local).getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10);
  return { day, week };
}

// A number, a text that is one, or an object that stands for one (a decimal library). Anything else (true, "", a list)
// is not an amount.
function amountOf(x) {
  if (x && typeof x === 'object' && !Array.isArray(x)) { try { const v = x.valueOf(); x = typeof v === 'object' ? String(v) : v; } catch { return NaN; } }
  return typeof x === 'number' || typeof x === 'bigint' || (typeof x === 'string' && x.trim()) ? Number(x) : NaN;
}
// Would adding a to total lose a part of it? Very big totals can't hold small amounts.
const getsLost = (total, a) => a > 0 && !(Math.abs(total + a - total - a) <= a / 1e6);

// The spends this program was allowed and has not recorded yet, for record() without an id. Per folder.
const OURS = new Map();

export function createLimits(dir, { now = () => Date.now(), waitMs } = {}) {
  const F = { policy: path.join(dir, 'policy.json'), stop: path.join(dir, 'STOP'), state: path.join(dir, 'spent.json'), log: path.join(dir, 'refusals.jsonl') };
  const recent = { all: [], by: {} };          // rate windows: in memory, per process
  const count = openCount(dir, waitMs === undefined ? {} : { waitMs });
  let real = path.resolve(dir);
  try { real = fs.realpathSync(real); } catch { /* the folder isn't there yet */ }
  if (!OURS.has(real)) OURS.set(real, new Map());
  const ours = OURS.get(real);
  let p = null, problems = [];
  let freezeHere = null;                       // a freeze that could not be saved yet

  function load() {
    const raw = readJson(F.policy);
    problems = raw ? policyProblems(raw) : ['no readable policy.json'];
    p = problems.length ? null : raw;
  }
  // No valid policy: the time zone that the last one had, as it is saved in the count.
  const keys = (s) => { if (p) s.tz = p.tz ?? 'UTC'; try { return periods(now(), s.tz); } catch { return periods(now(), 'UTC'); } };
  const log = (action, rule, reason, extra = {}) => { try { line(action, rule, reason, extra); } catch { /* a full disk: a "no" is still a "no" */ } };
  const line = (action, rule, reason, extra) =>
    appendLine(F.log, { at: new Date(now()).toISOString(), mode: p?.mode ?? null, action: String(action).slice(0, 60), rule, reason: mask(reason), ...extra });

  function rules(action, ctx, s) {
    const amount = amountOf(ctx.amount ?? 0);
    if ((p.needsHuman ?? []).includes(action)) {
      // An owner's "ok" to an ask lifts this one rule, and only when the policy says approvals come from asks.
      // Every rule below (caps, floors, who, rates) still applies, and STOP, expiry and freeze were checked first.
      if (!(ctx.approved && p.approvals === 'asks')) return ['human', p.approvals === 'asks' ? 'the owner must approve this (ask the owner)' : 'the owner must do this (approvals from asks are off)'];
    } else if (!p.allow.includes(action)) return ['allow', `${action} is not in the allow list`];
    if (ctx.to && (p.neverTo ?? []).includes(ctx.to)) return ['who', 'that counterparty is blocked'];
    for (const [k, min] of Object.entries(p.floors ?? {})) {
      if (ctx.after?.[k] !== undefined && ctx.after[k] < min) return ['floor', `${k} would be ${ctx.after[k]}, below the floor of ${min}`];
    }
    const sp = p.spend ?? {};
    if (!(Number.isFinite(amount) && amount >= 0)) return ['cap', 'the amount is not a number >= 0'];
    if (sp.perAction !== undefined && amount > sp.perAction) return ['cap', `${amount} is over the per-action cap of ${sp.perAction}`];
    if (sp.perDay !== undefined && s.day + amount > sp.perDay) return ['cap', `today ${s.day} + ${amount} would pass the daily cap of ${sp.perDay}`];
    if (sp.perWeek !== undefined && s.week + amount > sp.perWeek) return ['cap', `this week ${s.week} + ${amount} would pass the weekly cap of ${sp.perWeek}`];
    if (getsLost(s.week, amount) || getsLost(s.day, amount)) return ['cap', `${amount} can't be added to ${s.week} exactly: count in a bigger unit`];
    const t = now();
    const r = p.rate?.[action];
    if (r) {
      recent.by[action] = (recent.by[action] ?? []).filter((x) => x > t - 3_600_000);
      if (recent.by[action].length >= r.perHour) return ['rate', `${action}: ${r.perHour} an hour reached`];
    }
    if (p.perMinute !== undefined) {
      recent.all = recent.all.filter((x) => x > t - 60_000);
      if (recent.all.length >= p.perMinute) return ['rate', `${p.perMinute} actions a minute reached`];
    }
    return null;
  }

  // One decision. look = answer only: nothing is counted, frozen or added to a rate.
  function decide(action, ctx, look) {
    load();
    if (!p) { log(action, 'policy', problems.join('; ')); return { ok: false, rule: 'policy', reason: problems.join('; ') }; }
    if ((p.readOnly ?? []).includes(action)) return { ok: true };
    const amount = amountOf(ctx.amount ?? 0), id = `s-${randomUUID()}`;
    const extra = { ...(ctx.amount !== undefined ? { amount: Number(ctx.amount) } : {}), ...(ctx.to ? { to: mask(String(ctx.to)).slice(0, 60) } : {}), ...(ctx.approved ? { approved: String(ctx.approved).slice(0, 40) } : {}) };
    const freezeBefore = freezeHere;
    let v;
    try {
      v = count.change(keys, (s) => {
        freezeHere = freezeBefore;
        if (s.open.some((h) => h.id === id)) return { save: false, value: { held: true } };   // we slept, but it was saved
        load();                                                                          // the owner may have changed it while we waited
        if (!p) return { save: false, value: { hard: ['policy', problems.join('; ')] } };
        const latch = freezeHere && !s.frozen && !look;
        if (freezeHere) s.frozen ??= freezeHere;
        const hard = fs.existsSync(F.stop) ? ['stop', 'the owner\'s STOP file is there']
          : p.mode === 'off' ? ['stop', 'mode is "off"']
          : p.expires && now() >= Date.parse(p.expires) ? ['expired', 'this policy has expired; the owner must renew it']
          : s.frozen ? ['frozen', `frozen after a refusal (${s.frozen}); the owner must unfreeze`] : null;
        if (hard) return { save: Boolean(latch), value: { hard } };
        const bad = rules(action, ctx, s);
        if (look) return { save: false, value: { bad } };
        if (bad && p.mode === 'on') {
          const freeze = p.onBreach === 'freeze' && bad[0] !== 'human';
          if (freeze) s.frozen = freezeHere = `${action}: ${bad[0]}`;
          return { save: freeze, value: { bad } };
        }
        if (!(amount > 0 && amount < Infinity)) return { save: false, value: { bad } };
        const day = add(s, amount);
        s.open.push({ id, action: String(action).slice(0, 60), amount, at: new Date(now()).toISOString(), day });
        return { save: true, value: { bad, held: true } };
      });
      if (!look) freezeHere = null;                                                      // it is in the file now, or there is none
    } catch (e) {
      if (!(e instanceof CountError)) throw e;
      v = { bad: ['count', e.message] };
    }
    if (v.held && fs.existsSync(F.stop)) { giveBack(id); v = { hard: ['stop', 'the owner\'s STOP file is there'] }; }
    if (v.hard) { log(action, ...v.hard); return { ok: false, rule: v.hard[0], reason: v.hard[1] }; }
    if (v.bad && p?.mode !== 'shadow') { log(action, ...v.bad, extra); return { ok: false, rule: v.bad[0], reason: v.bad[1] }; }
    const held = amount > 0 && !look && v.bad?.[0] !== 'count' ? { id } : {};
    if (held.id) { ours.set(id, amount); if (ours.size > 500) ours.delete(ours.keys().next().value); }
    if (v.bad) { log(action, ...v.bad, { ...extra, wouldRefuse: true }); return { ok: true, wouldRefuse: v.bad[0], reason: v.bad[1], ...held }; }
    if (!look) {
      const t = now();
      if (p.rate?.[action]) (recent.by[action] ??= []).push(t);
      recent.all.push(t);
    }
    return { ok: true, ...held };
  }

  /**
   * May I do this? check(action, { amount, to, after }) -> { ok: true, id? } | { ok: true, wouldRefuse, id? } (shadow) |
   * { ok: false, rule, reason }. With an amount, a yes is counted as spent at once, and `id` names it.
   */
  const check = (action, ctx = {}) => decide(action, ctx, false);

  /** The same answer, but nothing is counted. For a test or a plan. Never spend on it: only check() keeps the limit. */
  const look = (action, ctx = {}) => decide(action, ctx, true);

  /**
   * After it happened: the real amount, and the id check() gave. The count moves to the real amount.
   * record(amount) alone belongs to a check() of exactly this amount in this program; if there is none, it is added.
   * record(amount, id) with an id that is not there (undefined too: that check() counted nothing) is added.
   */
  function record(amount, ...rest) {
    const n = amountOf(amount), tag = `r-${randomUUID()}`;
    if (!(Number.isFinite(n) && n >= 0)) throw new Error('record: amount must be a number >= 0');
    load();
    const which = rest.length && typeof rest[0] !== 'number' ? rest[0] : [...ours].find(([, a]) => a === n)?.[0];
    let after, found = false;
    try {
      after = count.change(keys, (s) => {
        const i = s.open.findIndex((h) => h.id === which), h = i < 0 ? null : s.open.splice(i, 1)[0];
        const now = () => ({ day: s.day, week: s.week });
        if ((!h && found) || s.added?.includes(tag)) return { save: false, value: now() };   // we slept, but it was saved
        found = Boolean(h);
        const more = n - (h?.amount ?? 0);
        if (more > 0) add(s, more); else if (h) takeOff(s, h.day, -more);
        if (!h && n > 0) s.added = [...(s.added ?? []), tag].slice(-50);
        return { save: Boolean(h) || n > 0, value: now() };
      });
    } catch (e) {
      // It is counted already, at this amount or more. An error here could make a driver pay again.
      if (e instanceof CountError && (ours.get(which) >= n || p?.mode === 'shadow')) return { day: null, week: null, problem: e.message };
      throw e;
    }
    ours.delete(which);
    return after;
  }

  /**
   * Take a spend off the count: only when it surely never went out (it was refused before it was sent). An error, a
   * time-out or a lost reply is not that. True = given back. False = it stays counted.
   */
  function giveBack(id) {
    load();
    let found = false;
    try {
      const done = count.change(keys, (s) => {
        const i = s.open.findIndex((h) => h.id === id);
        if (i < 0) return { save: false, value: found };                                 // found before: we slept, but it was saved
        found = true;
        const [h] = s.open.splice(i, 1); takeOff(s, h.day, h.amount);
        return { save: true, value: true };
      });
      ours.delete(id);
      return done;
    } catch (e) { if (e instanceof CountError) return false; throw e; }
  }

  /** Owner only: call it from your own tool, never from the agent's loop. */
  function unfreeze() { load(); count.change(keys, (s) => { const was = Boolean(s.frozen); delete s.frozen; return { save: was }; }); freezeHere = null; }

  function status() {
    load();
    let s = {}, countProblem = null;
    try { ({ s } = count.load(keys)); } catch (e) { if (!(e instanceof CountError)) throw e; countProblem = e.message; }
    const open = s.open ?? [];
    return { policyOk: Boolean(p), problems, mode: p?.mode ?? null, tz: p?.tz ?? 'UTC', stop: fs.existsSync(F.stop), frozen: s.frozen ?? freezeHere,
      expires: p?.expires ?? null, spentToday: s.day ?? null, spentWeek: s.week ?? null, caps: p?.spend ?? {},
      open: open.map(({ id, action, amount, at }) => ({ id, action, amount, at })), countProblem, countAhead: latest(s) > (s.dayKey ?? '9') ? latest(s) : null };
  }

  /** Throws when a count can't be saved here. For doctor. */
  const tryOut = () => count.tryOut();

  return { tryOut, check, look, record, giveBack, unfreeze, status, files: F };
}
