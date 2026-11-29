// Shared helpers for the held-out tests. Written from the README, SKILL.md, references/ and the compiled index.d.ts only.
import * as kit from '../scripts/kit/kit.mjs';

export const KIT_DIR = new URL('../scripts/kit/', import.meta.url).pathname;
export const TALLY_BUILD = new URL('../scripts/kit/example/managed/tally', import.meta.url).pathname;
export const GOAL_BUILD = new URL('../scripts/kit/example/managed/goal', import.meta.url).pathname;
export const GOAL_SOURCE = new URL('../scripts/kit/example/goal.compact', import.meta.url).pathname;
export const kitMod = kit;

export const T = await import(new URL('../scripts/kit/example/managed/tally/contract/index.js', import.meta.url).href);
export const G = await import(new URL('../scripts/kit/example/managed/goal/contract/index.js', import.meta.url).href);

// ---------- tally ----------
export const tallyWitnesses = {
  askerKey: ({ privateState: p }) => [p, p.sk],
  handOf: ({ privateState: p }) => [p, p.hand],
};
export const T_ANSWER = 600n, T_SLACK = 60n;

export function randomHand(values) {
  return { nonce: kit.bytes32(), values: values ?? Array.from({ length: 5 }, () => BigInt(1 + Math.floor(Math.random() * 6))) };
}
export const plainCount = (values, t) => BigInt(values.filter((v) => v === t).length);

export async function tallyWorld(opts = {}) {
  const asker = { sk: kit.bytes32() };
  const w = await kit.makeWorld({ build: opts.build ?? T, witnesses: tallyWitnesses, args: [T.pureCircuits.keyId(asker.sk), opts.answer ?? T_ANSWER, opts.slack ?? T_SLACK] });
  return { w, asker };
}
export const tallySeal = (w, slot, hand, self = w.self) => T.pureCircuits.commitOf(hand, slot, self);

// ---------- goal ----------
export const goalWitnesses = {
  organiserKey: ({ privateState: p }) => [p, p.sk],
  memberKey: ({ privateState: p }) => [p, p.sk],
  auditorKey: ({ privateState: p }) => [p, p.sk],
  myOpening: ({ privateState: p }) => [p, p.opening],
  openings: ({ privateState: p }) => [p, p.openings],
  uses: ({ privateState: p }) => [p, p.uses],
};
export const GOAL = 1500n, CAP = 1000n, SEALING = 600n, PROVING = 900n, SLACK = 60n;
export const { Phase, Result } = G;
export const NOBODY = {};

export async function goalRound(o = {}) {
  const org = { sk: kit.bytes32() }, aud = { sk: kit.bytes32() };
  const amounts = o.amounts ?? [700, 500, 400, 300];
  const ms = [0, 1, 2, 3].map((i) => ({ sk: o.sks?.[i] ?? kit.bytes32(), slot: BigInt(i), opening: { nonce: o.nonces?.[i] ?? kit.bytes32(), amount: BigInt(amounts[i]) } }));
  const args = [o.orgId ?? G.pureCircuits.keyId(org.sk), G.pureCircuits.keyId(aud.sk), ms.map((m) => G.pureCircuits.keyId(m.sk)), o.goal ?? GOAL, o.cap ?? CAP, SEALING, PROVING, SLACK];
  const w = await kit.makeWorld({ build: o.build ?? G, witnesses: goalWitnesses, args, ...(o.address ? { address: o.address } : {}) });
  return { w, org, aud, ms };
}
export const goalSeal = (w, m, opening = m.opening, slot = m.slot) => G.pureCircuits.commitOf(opening, slot, w.self);
export async function goalSealed(o = {}, which = [0, 1, 2, 3]) {
  const r = await goalRound(o);
  await r.w.call(r.org, 'start', r.w.now);
  for (const i of which) await r.w.call(r.ms[i], 'seal', r.ms[i].slot, goalSeal(r.w, r.ms[i]));
  return r;
}
// The auditor's private state: the openings it holds (others replaced by an invented one) and which it uses for "met".
export function auditorOf(aud, ms, { have = [0, 1, 2, 3], uses, openings } = {}) {
  const ops = openings ?? ms.map((m, i) => (have.includes(i) ? m.opening : { nonce: new Uint8Array(32), amount: 0n }));
  return { sk: aud.sk, openings: ops, uses: uses ?? [0, 1, 2, 3].map((i) => have.includes(i)) };
}
export const ledgerText = (w) => {
  const L = w.state();
  return kit.scan([L.phase, L.result, L.sealBy, L.proveBy, L.sealedCount, L.goal, L.maxEach, L.organiser, L.auditor, [...L.holders], [...L.commits]]);
};
export const json = (x) => JSON.stringify(x, (_, v) => (typeof v === 'bigint' ? `${v}n` : v instanceof Uint8Array ? kit.hex(v) : v));
