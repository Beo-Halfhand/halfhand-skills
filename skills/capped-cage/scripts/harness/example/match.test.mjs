// Tests for example/match.compact: a sponsor's pot that pays out only on the verdict of a real goal deployment
// (example/goal.compact, sealed-count-proof's own, compiled with keys so another contract can call it).
// Run from scripts/harness:  npm run compile:example && npm test
// BUILD=<folder> runs them against another build of match (the mutant sweep does this). The tests that compile a changed
// source compile the real one and run the build under test on it, so the sweep runs them too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, bytes32, refused, compileChanged, moneyOf } from '../harness.mjs';

const HERE = new URL('.', import.meta.url).pathname;
const BUILD = process.env.BUILD ?? `${HERE}managed/match`;
const SOURCE = `${HERE}match.compact`;
const GOAL_SOURCE = `${HERE}goal.compact`;
const GOAL_KEYS = `${HERE}managed/goal-keys`;
const mod = await import(`${BUILD}/contract/index.js`);
const G = await import(`${GOAL_KEYS}/contract/index.js`);
const { State } = mod;
const GP = G.pureCircuits;

const DAY = 86400n, WEEK = 7n * DAY;
const MIN_BACK = 3n * WEEK + 300n;   // backstopAt is at least this long after lapseAt: a goal round's longest windows, and a week to act
const GOAL = 1500n, CAP = 1000n, SEALING = 600n, PROVING = 900n, SLACK = 60n;
const ZERO = new Uint8Array(32);
const BLANK = { nonce: ZERO, amount: 0n };
const gw = {
  organiserKey: ({ privateState: s }) => [s, s.sk ?? ZERO],
  memberKey: ({ privateState: s }) => [s, s.sk ?? ZERO],
  auditorKey: ({ privateState: s }) => [s, s.sk ?? ZERO],
  myOpening: ({ privateState: s }) => [s, s.opening ?? BLANK],
  openings: ({ privateState: s }) => [s, s.openings ?? [BLANK, BLANK, BLANK, BLANK]],
  uses: ({ privateState: s }) => [s, s.uses ?? [false, false, false, false]],
};
const NOBODY = {};
const addr = () => ({ bytes: bytes32() });

/** A goal deployment (from `build`, default the real one with keys) and a match over it. lapseAt is 3 days out, backstopAt 21 days and 5 minutes after that (MIN_BACK). */
async function setup({ amounts = [700, 500, 400, 300], goal = GOAL, target = GOAL, goalBuild = GOAL_KEYS, lapseIn = 3n * DAY, backstopAfter = MIN_BACK, sealing = SEALING, proving = PROVING } = {}) {
  const org = { sk: bytes32() }, aud = { sk: bytes32() };
  const ms = amounts.map((a, i) => ({ sk: bytes32(), slot: BigInt(i), opening: { nonce: bytes32(), amount: BigInt(a) } }));
  const g = await makeWorld({ build: goalBuild, witnesses: gw, args: [GP.keyId(org.sk), GP.keyId(aud.sk), ms.map((m) => GP.keyId(m.sk)), goal, CAP, sealing, proving, SLACK] });
  const beneficiary = addr(), sponsor = addr();
  const lapseAt = g.now + lapseIn, backstopAt = lapseAt + backstopAfter;
  const m = await makeWorld({ build: mod, witnesses: {}, args: [{ bytes: g.self }, target, beneficiary, sponsor, lapseAt, backstopAt], calls: [g] });
  const f = await m.call(NOBODY, 'fund', 5000n);
  assert.equal(moneyOf(f).received, 5000n);
  assert.equal(m.holdings(), 5000n);
  const r = { g, m, org, aud, ms, beneficiary, sponsor, lapseAt, backstopAt };
  r.sealAll = async () => { await g.call(org, 'start', g.now); for (const x of ms) await g.call(x, 'seal', x.slot, GP.commitOf(x.opening, x.slot, g.self)); };
  r.all = { sk: aud.sk, openings: ms.map((x) => x.opening), uses: [true, true, true, true] };
  return r;
}
const met = async (r) => { await r.sealAll(); await r.g.call(r.all, 'proveMet'); };
const notMet = async (r) => { await r.sealAll(); await r.g.call(r.all, 'proveNotMet'); };
const unproven = async (r) => { await r.sealAll(); r.g.wait(SLACK + SEALING + PROVING); await r.g.call(NOBODY, 'finish'); };
// What the transaction sent, and where: the unshielded output of this contract's own call.
const hexOfAddr = (a) => Buffer.from(a.bytes).toString('hex');
/** Assert a built transaction paid exactly `amount` to `addr`, and nothing else. */
const paidExactly = (tx, addr, amount, why) => assert.deepEqual(moneyOf(tx).sent.map((x) => [x.to, x.amount]), [[hexOfAddr(addr), amount]], why);

// covers: CC-10@5bcb7a, CC-13@ec6213, CC-03@0889d4
test('met: anyone releases, the whole pot goes to the beneficiary, and the match closes', async () => {
  const r = await setup();
  await met(r);
  const tx = await r.m.call(NOBODY, 'release');
  assert.equal(r.m.state().state, State.paid);
  assert.equal(r.m.state().pot, 0n);
  paidExactly(tx, r.beneficiary, 5000n, 'the whole pot, to the beneficiary, and nothing else');
  assert.equal(r.m.holdings(), 0n);
  assert.equal(tx.trace.length, 2, 'two calls in one transaction: the goal deployment\'s outcome, then release');
  assert.equal(tx.trace[0].contractAddress, r.g.address);
  for (const c of ['release', 'refund', 'fund']) assert.ok(await refused(() => r.m.build(NOBODY, c, ...(c === 'fund' ? [1n] : [])), /closed/), `${c} after the payout`);
});

// covers: CC-10@5bcb7a, CC-11@09594a
test('not met, or unproven: anyone refunds to the sponsor; release is refused', async () => {
  for (const [name, end] of [['not met', notMet], ['unproven', unproven]]) {
    const r = await setup(name === 'not met' ? { amounts: [300, 300, 300, 300] } : {});
    await end(r);
    assert.ok(await refused(() => r.m.build(NOBODY, 'release'), /does not say met/), name);
    const tx = await r.m.call(NOBODY, 'refund');
    assert.equal(r.m.state().state, State.refunded, name);
    paidExactly(tx, r.sponsor, 5000n, `${name}: the whole pot, to the sponsor`);
    assert.equal(r.m.holdings(), 0n);
  }
});

// covers: CC-11@09594a
test('met: refund is refused, before lapseAt and after it', async () => {
  const r = await setup();
  await met(r);
  assert.ok(await refused(() => r.m.build(NOBODY, 'refund'), /no verdict against the goal/));
  r.m.at(r.lapseAt + 1n);
  assert.ok(await refused(() => r.m.build(NOBODY, 'refund'), /no verdict against the goal/), 'a met verdict still wins after lapseAt');
  await r.m.call(NOBODY, 'release');
});

// covers: CC-11@09594a
test('met but never released: once backstopAt has passed, backstop() pays the sponsor whatever the verdict; a release first leaves it nothing', async () => {
  const r = await setup();
  await met(r);                                                 // the beneficiary's side never calls release
  r.m.at(r.backstopAt - 1n);
  assert.ok(await refused(() => r.m.build(NOBODY, 'backstop'), /backstopAt has not passed/));
  assert.ok(await refused(() => r.m.build(NOBODY, 'refund'), /no verdict against the goal/), 'refund still loses to met');
  r.m.at(r.backstopAt);
  paidExactly(await r.m.call(NOBODY, 'backstop'), r.sponsor, 5000n, 'the whole pot back to the sponsor, although the goal said met');
  assert.equal(r.m.state().state, State.refunded);
  assert.ok(await refused(() => r.m.build(NOBODY, 'release'), /closed/), 'and the met verdict can no longer be paid');
  const r2 = await setup();
  await met(r2);
  await r2.m.call(NOBODY, 'release');
  r2.m.at(r2.backstopAt);
  assert.ok(await refused(() => r2.m.build(NOBODY, 'backstop'), /closed/), 'released first: backstop has nothing to pay');
});

// covers: CC-11@09594a
test('a round that has started is never cut short by lapseAt: it ends with a result, and the match follows it', async () => {
  const r = await setup({ lapseIn: 60n });                       // lapseAt a minute out
  await r.sealAll();                                             // started, sealed, nothing proven yet
  assert.ok(await refused(() => r.m.build(NOBODY, 'release'), /does not say met/));
  r.m.at(r.lapseAt + 1n);
  assert.ok(await refused(() => r.m.build(NOBODY, 'refund'), /round unstarted/), 'past lapseAt, but the round is under way');
  await r.g.call(r.all, 'proveMet');
  paidExactly(await r.m.call(NOBODY, 'release'), r.beneficiary, 5000n, 'and the proof, when it comes, pays out');
});

// covers: CC-11@09594a
// covers: CC-11@09594a, CC-12@88a35b
test('a round started just before lapseAt, with a goal deployment\'s longest windows, is decided before backstopAt can cut it short', async () => {
  const r = await setup({ sealing: WEEK, proving: WEEK });
  r.m.at(r.lapseAt - 10n);
  await r.g.call(r.org, 'start', r.g.now);
  for (const x of r.ms.slice(0, 3)) await r.g.call(x, 'seal', x.slot, GP.commitOf(x.opening, x.slot, r.g.self));   // the fourth holds back
  const proveBy = r.g.state().proveBy;
  r.m.at(proveBy - 1n);                                          // the auditor proves in the window's last second
  assert.ok(proveBy - 1n < r.backstopAt, 'the round is decided before backstopAt');
  assert.ok(await refused(() => r.m.build(NOBODY, 'backstop'), /backstopAt has not passed/));
  await r.g.call({ sk: r.aud.sk, openings: [...r.ms.slice(0, 3).map((x) => x.opening), { nonce: ZERO, amount: 0n }], uses: [true, true, true, false] }, 'proveMet');
  paidExactly(await r.m.call(NOBODY, 'release'), r.beneficiary, 5000n);
});

test('a round that started and never proved ends unproven, which anyone can post, and then the sponsor is paid back', async () => {
  const r = await setup({ lapseIn: 60n });
  await r.sealAll();
  r.g.wait(SLACK + SEALING + PROVING);
  await r.g.call(NOBODY, 'finish');
  paidExactly(await r.m.call(NOBODY, 'refund'), r.sponsor, 5000n);
});

// covers: CC-11@09594a
test('a goal round that never starts: refund after lapseAt, so the sponsor\'s money is not held by an organiser who never shows', async () => {
  const r = await setup();
  assert.ok(await refused(() => r.m.build(NOBODY, 'refund'), /lapseAt has not passed/), 'not before lapseAt');
  r.m.at(r.lapseAt - 1n);
  assert.ok(await refused(() => r.m.build(NOBODY, 'refund'), /lapseAt has not passed/), 'not a second before');
  r.m.at(r.lapseAt);
  await r.m.call(NOBODY, 'refund');
  assert.equal(r.m.state().state, State.refunded);
});

// covers: CC-10@5bcb7a
test('a verdict about another goal is no verdict: a larger or a smaller goal, met, pays nothing', async () => {
  for (const goal of [2000n, 1200n]) {
    const r = await setup({ goal, amounts: [900, 800, 700, 600] });
    await met(r);
    assert.equal(r.g.state().result, G.Result.met);
    assert.ok(await refused(() => r.m.build(NOBODY, 'release'), /about another goal/), `goal ${goal}`);
    assert.ok(await refused(() => r.m.build(NOBODY, 'refund'), /about another goal/), `goal ${goal}`);
  }
});

// covers: CC-11@09594a, CC-03@0889d4, CC-01@1121dc
test('race: a refund built at lapseAt on an unstarted round does not land after the organiser\'s start; the round then decides', async () => {
  const r = await setup();
  r.m.at(r.lapseAt);
  const rf = await r.m.build(NOBODY, 'refund');                  // built while the round has not started
  await r.sealAll();                                             // the start lands first
  assert.equal(r.m.land(rf, { wide: true }), false, 'the goal deployment\'s part read "not started": stale whatever the budget');
  assert.match(r.m.lastLandError, /mismatch/);
  assert.equal(r.m.state().state, State.open);
  await r.g.call(r.all, 'proveMet');
  await r.m.call(NOBODY, 'release');
  assert.equal(r.m.state().state, State.paid);
});

// covers: CC-03@0889d4
test('a refund that fails in the goal deployment\'s part changes nothing in either contract, money included', async () => {
  const r = await setup();
  r.m.at(r.lapseAt);
  const rf = await r.m.build(NOBODY, 'refund');
  await r.sealAll();
  const before = [r.m.state().pot, r.m.state().state, r.g.state().phase, r.m.holdings()];
  assert.equal(r.m.land(rf), false);
  assert.deepEqual([r.m.state().pot, r.m.state().state, r.g.state().phase, r.m.holdings()], before);
});

// covers: CC-12@88a35b
test('backstop: once backstopAt has passed the sponsor is paid back without asking the goal deployment, even one that gives no verdict at all', { timeout: 120_000 }, async () => {
  // A goal deployment whose starting state says "done" with no result: its outcome refuses, so release and refund can't run.
  const first = '  holders.insert(0, disclose(members[0]));';
  const broken = await compileChanged(GOAL_SOURCE, first, '  phase = Phase.done;\n' + first, { out: `${HERE}managed/.broken-goal-${process.pid}` });
  // That build has no keys (--skip-zk), so no contract could call it: stand in the real keys' build with the planted state.
  const r = await setup();
  const planted = new broken.module.Contract(gw);
  const init = await planted.initialState((await import('@midnight-ntwrk/compact-runtime')).createConstructorContext({}, '00'.repeat(32)), GP.keyId(bytes32()), GP.keyId(bytes32()), [1, 2, 3, 4].map(() => GP.keyId(bytes32())), GOAL, CAP, SEALING, PROVING, SLACK);
  r.g._sim.setState(init.currentContractState.data);
  assert.ok(await refused(() => r.m.build(NOBODY, 'release'), /don't agree/));
  r.m.at(r.lapseAt);
  assert.ok(await refused(() => r.m.build(NOBODY, 'refund'), /don't agree/), 'refund asks the goal deployment too');
  r.m.at(r.backstopAt - 1n);
  assert.ok(await refused(() => r.m.build(NOBODY, 'backstop'), /backstopAt has not passed/));
  r.m.at(r.backstopAt);
  const tx = await r.m.call(NOBODY, 'backstop');
  assert.equal(tx.trace.length, 1, 'no call to the goal deployment');
  assert.equal(r.m.state().state, State.refunded);
  paidExactly(tx, r.sponsor, 5000n);
  (await import('node:fs')).rmSync(`${HERE}managed/.broken-goal-${process.pid}`, { recursive: true, force: true });
});

// covers: CC-12@88a35b
test('backstop waits for backstopAt itself, not for lapseAt plus a week', async () => {
  const r = await setup({ backstopAfter: 4n * WEEK });
  r.m.at(r.lapseAt + WEEK);
  assert.ok(await refused(() => r.m.build(NOBODY, 'backstop'), /backstopAt has not passed/));
  r.m.at(r.backstopAt);
  paidExactly(await r.m.call(NOBODY, 'backstop'), r.sponsor, 5000n);
});

// covers: CC-13@ec6213
test('backstop: after a payout there is nothing to back stop', async () => {
  const r = await setup();
  await met(r);
  await r.m.call(NOBODY, 'release');
  r.m.at(r.backstopAt);
  assert.ok(await refused(() => r.m.build(NOBODY, 'backstop'), /closed/));
});

// covers: CC-13@ec6213
test('fund: anyone adds to the pot while it is open; nothing closes an empty match', async () => {
  const r = await setup();
  await r.m.call(NOBODY, 'fund', 250n);
  assert.equal(r.m.state().pot, 5250n);
  assert.ok(await refused(() => r.m.build(NOBODY, 'fund', 0n), /must be positive/));
  // A second match over the same goal, never funded: a met verdict can't close it empty.
  const empty = await makeWorld({ build: mod, witnesses: {}, args: [{ bytes: r.g.self }, GOAL, addr(), addr(), r.lapseAt, r.backstopAt], calls: [r.g] });
  await met(r);
  assert.ok(await refused(() => empty.build(NOBODY, 'release'), /pot is empty/));
  empty.at(r.backstopAt);
  assert.ok(await refused(() => empty.build(NOBODY, 'backstop'), /pot is empty/));
});

test('the deployment: no zero goal, backstopAt at least 21 days and 5 minutes after lapseAt, two different addresses', async () => {
  const g = (await setup()).g;
  const a = addr(), b = addr();
  const cases = [
    [[0n, a, b, 1000n, 1000n + MIN_BACK], /goal must be above zero/],
    [[GOAL, a, b, 0n, MIN_BACK], /lapseAt must be set/],
    [[GOAL, a, b, 1000n, 1000n + MIN_BACK - 1n], /at least 21 days and 5 minutes after/],
    [[GOAL, a, a, 1000n, 1000n + MIN_BACK], /two addresses/],
  ];
  for (const [[t, to, from, lapse, back], why] of cases) assert.ok(await refused(() => makeWorld({ build: mod, witnesses: {}, args: [{ bytes: g.self }, t, to, from, lapse, back], calls: [g] }), why), String(why));
});

// covers: CC-13@ec6213, CC-01@1121dc
test('a first state written by hand: bounds out of range take no money in; a planted pot with no money behind it takes none either', { timeout: 120_000 }, async () => {
  const r = await setup();
  const ctor = '  checkSetup(disclose(t), disclose(lapse), disclose(back), disclose(payee), disclose(payer));';
  const real = new mod.Contract({});
  // Out of range (a backstop one second after lapseAt), with a pot of 700 written in: no money in, and the 700 is not there.
  const bad = await makeWorld({ build: (await compileChanged(SOURCE, ctor, '  pot = 700;')).module, witnesses: {}, args: [{ bytes: r.g.self }, GOAL, r.beneficiary, r.sponsor, 1n, 2n], calls: [r.g] });
  assert.ok(await refused(() => bad.buildWith(real, NOBODY, 'fund', 1n), /at least 21 days/), 'no money in');
  await met(r);
  assert.ok(await refused(() => bad.call(NOBODY, 'release'), /holds 0 of the native token and this sends 700/), 'the chain refuses a payout the contract cannot cover');
  // In range, with a pot of 1 written in: funders would add 5000 and every way out would try to send 5001.
  const one = await makeWorld({ build: (await compileChanged(SOURCE, ctor, ctor + '\n  pot = 1;')).module, witnesses: {}, args: [{ bytes: r.g.self }, GOAL, r.beneficiary, r.sponsor, r.lapseAt, r.backstopAt], calls: [r.g] });
  assert.ok(await refused(() => one.buildWith(real, NOBODY, 'fund', 5000n), /more than this contract holds/), 'so fund takes nothing in');
  assert.equal(one.holdings(), 0n);
});
// covers: CC-03@0889d4
test('the goal deployment must be one this world can call: a build without keys is refused before anything runs', async () => {
  const noKeys = await makeWorld({ build: `${HERE}managed/pot`, witnesses: { secretKey: ({ privateState: s }) => [s, ZERO] } });
  await assert.rejects(makeWorld({ build: mod, witnesses: {}, args: [{ bytes: noKeys.self }, GOAL, addr(), addr(), 1000n, 1000n + MIN_BACK], calls: [noKeys] }), /built without keys/);
});
