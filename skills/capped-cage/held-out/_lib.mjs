// Shared helpers for the held-out tests. Written from the README and references only (spec-only, black box).
import { randomBytes } from 'node:crypto';
import { makeWorld, refused, moneyOf, hex, compileChanged } from '../scripts/harness/harness.mjs';

export { makeWorld, refused, moneyOf, hex, compileChanged };

export const HARNESS_DIR = new URL('../scripts/harness/', import.meta.url).pathname;
export const build = (name) => new URL(`../scripts/harness/example/managed/${name}`, import.meta.url).pathname;
export const source = (name) => new URL(`../scripts/harness/example/${name}.compact`, import.meta.url).pathname;
export const load = (name) => import(build(name) + '/contract/index.js');

export const DAY = 86400n, HOUR = 3600n;
export const SLACK = 60n;

// A caller: the private state the witnesses read, plus an address of its own.
export const player = () => ({ sk: new Uint8Array(randomBytes(32)), addr: { bytes: new Uint8Array(randomBytes(32)) } });
export const addr = () => ({ bytes: new Uint8Array(randomBytes(32)) });

export const keyWitnesses = { secretKey: ({ privateState }) => [privateState, privateState.sk] };

// Every payment a built transaction makes, as [hex address, amount].
export const paid = (tx) => moneyOf(tx).sent.map((s) => [s.to, s.amount]);
export const received = (tx) => moneyOf(tx).received;

// "Refused" for a land: it returned false, or the harness threw rather than apply it. Only `true` counts as landed.
export const landed = (w, tx, opts) => { try { return w.land(tx, opts) === true; } catch { return false; } };

// Try to build; return the built tx, or null if the circuit refused it.
export const tryBuild = async (w, who, circuit, ...args) => {
  try { return await w.build(who, circuit, ...args); } catch (e) {
    if (/no circuit/.test(e.message)) throw e;
    return null;
  }
};
export const tryCall = async (w, who, circuit, ...args) => {
  const tx = await tryBuild(w, who, circuit, ...args);
  if (!tx) return null;
  return w.land(tx) ? tx : null;
};

// ---- allowance ----
export const allowanceWorld = async ({ window = DAY, delay = 3n * DAY, maxGrant = 7n * DAY, slack = SLACK, op = player() } = {}) => {
  const mod = await load('allowance');
  const w = await makeWorld({ build: build('allowance'), witnesses: keyWitnesses, args: [mod.pureCircuits.keyId(op.sk), window, delay, maxGrant, slack] });
  const idOf = (p) => mod.pureCircuits.ownerId(p.sk, w.self);
  return { w, mod, op, idOf, cfg: { window, delay, maxGrant, slack } };
};

// ---- goal + match ----
const goalWitnesses = {
  organiserKey: ({ privateState: p }) => [p, p.sk],
  memberKey: ({ privateState: p }) => [p, p.sk],
  auditorKey: ({ privateState: p }) => [p, p.sk],
  myOpening: ({ privateState: p }) => [p, p.opening],
  openings: ({ privateState: p }) => [p, p.openings],
  uses: ({ privateState: p }) => [p, p.uses],
};

export const goalWorld = async ({ target = 1500n, cap = 1000n, sealing = DAY, proving = DAY, slack = SLACK, calls } = {}) => {
  const G = await load('goal-keys');
  const key = () => ({ sk: new Uint8Array(randomBytes(32)) });
  const org = key(), aud = key(), mem = [key(), key(), key(), key()];
  const id = (k) => G.pureCircuits.keyId(k.sk);
  const goal = await makeWorld({ build: build('goal-keys'), witnesses: goalWitnesses, args: [id(org), id(aud), mem.map(id), target, cap, sealing, proving, slack], ...(calls ? { calls } : {}) });
  const g = { goal, G, org, aud, mem, cfg: { target, cap, sealing, proving } };
  g.start = () => goal.call(org, 'start', goal.now);
  g.sealAll = async (amounts) => {
    const ops = amounts.map((amount) => ({ nonce: new Uint8Array(randomBytes(32)), amount }));
    for (let i = 0; i < ops.length; i++) {
      mem[i].opening = ops[i];
      await goal.call(mem[i], 'seal', BigInt(i), G.pureCircuits.commitOf(ops[i], BigInt(i), goal.self));
    }
    aud.openings = ops;
    return ops;
  };
  // Run a whole round to the verdict asked for.
  g.run = async (verdict, metAmounts = [700n, 500n, 400n, 300n], metUses = [true, true, true, false]) => {
    await g.start();
    if (verdict === 'met') { await g.sealAll(metAmounts); aud.uses = metUses; await goal.call(aud, 'proveMet'); }
    else if (verdict === 'notMet') { await g.sealAll([300n, 300n, 300n, 300n]); aud.uses = [true, true, true, true]; await goal.call(aud, 'proveNotMet'); }
    else if (verdict === 'unproven') { await g.sealAll([700n, 500n, 400n, 300n]); goal.wait(sealing + proving + 2n * slack + 1n); await goal.call({}, 'finish'); }
    else throw new Error('verdict?');
  };
  g.outcome = async () => (await goal.build({}, 'outcome')).result;
  return g;
};

export const matchWorld = async ({ goalAddr, target = 1500n, lapse = 10n * DAY, back = 32n * DAY, calls = [], now }) => {
  const sponsor = addr(), beneficiary = addr();
  const t0 = now;
  const m = await makeWorld({ build: build('match'), witnesses: {}, args: [{ bytes: goalAddr }, target, beneficiary, sponsor, t0 + lapse, t0 + back], calls });
  return { m, sponsor, beneficiary, lapseAt: t0 + lapse, backstopAt: t0 + back };
};

export const matchOnGoal = async (goalOpts = {}, matchOpts = {}) => {
  const g = await goalWorld(goalOpts);
  const mm = await matchWorld({ goalAddr: g.goal.self, calls: [g.goal], now: g.goal.now, ...matchOpts });
  return { ...g, ...mm };
};
