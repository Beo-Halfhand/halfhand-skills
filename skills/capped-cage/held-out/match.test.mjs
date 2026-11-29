// Held-out tests for the match example (CC-03 cross-contract half, CC-10 … CC-13). Spec-only: README, references/match.md,
// race-harness.md, ../sealed-count-proof/references/goal.md, and the generated index.d.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  makeWorld, refused, hex, compileChanged, build, source, load, player, addr, paid, tryBuild, tryCall, landed,
  goalWorld, matchWorld, matchOnGoal, DAY, HOUR,
} from './_lib.mjs';

const OPEN = 0, PAID = 1, REFUNDED = 2;
const sum = (tx) => paid(tx).reduce((s, [, a]) => s + a, 0n);
const noPayout = async (m, circuit) => {        // the circuit is refused, or lands paying nothing
  const tx = await tryBuild(m, {}, circuit);
  if (!tx) return true;
  return !landed(m, tx) || sum(tx) === 0n;
};

// covers: CC-10@5bcb7a
test('CC-10@5bcb7a met for the match\'s own goal: the whole pot, a third party\'s money included, goes to the beneficiary and nowhere else, once', async () => {
  const x = await matchOnGoal();
  await x.m.call({}, 'fund', 600n);
  await x.m.call({}, 'fund', 50n);          // anyone may add while open
  await x.run('met');
  assert.equal((await x.outcome()).result, 1);
  const r = await x.m.call({}, 'release');
  assert.deepEqual(paid(r), [[hex(x.beneficiary.bytes), 650n]]);
  assert.equal(x.m.holdings(), 0n);
  assert.equal(x.m.state().state, PAID);
  for (const c of ['release', 'refund', 'backstop']) assert.ok(await noPayout(x.m, c), `${c} after release`);
});

// covers: CC-10@5bcb7a
test('CC-10@5bcb7a a met verdict about another goal is no verdict: release is refused for a goal deployment with a smaller or a larger goal, and the money goes to the sponsor', async () => {
  const cases = [
    { target: 1200n, amounts: [700n, 500n, 400n, 300n], uses: [true, true, false, false] },
    { target: 2000n, amounts: [1000n, 1000n, 100n, 100n], uses: [true, true, false, false] },
  ];
  for (const c of cases) {
    const x = await matchOnGoal({ target: c.target }, { target: 1500n });
    await x.m.call({}, 'fund', 500n);
    await x.run('met', c.amounts, c.uses);
    const v = await x.outcome();
    assert.equal(v.result, 1, 'the goal deployment says met');
    assert.equal(v.goal, c.target);
    assert.ok(await refused(() => x.m.build({}, 'release')), `goal ${c.target}: release refused`);
    x.m.at(x.lapseAt + 1n);
    assert.ok(await refused(() => x.m.build({}, 'release')), `goal ${c.target}: release refused after lapseAt`);
    const rf = await tryCall(x.m, {}, 'refund');
    if (rf) assert.deepEqual(paid(rf), [[hex(x.sponsor.bytes), 500n]], 'a refund, if any, pays the sponsor');
    x.m.at(x.backstopAt + 1n);
    if (!rf) assert.deepEqual(paid(await x.m.call({}, 'backstop')), [[hex(x.sponsor.bytes), 500n]]);
    assert.equal(x.m.holdings(), 0n);
  }
});

// covers: CC-10@5bcb7a
test('CC-10@5bcb7a another deployment saying met does not release this match: bound to an unstarted goal A, with a met goal B callable too', async () => {
  const A = await goalWorld(); const B = await goalWorld({ calls: [A.goal] });   // B shares A's clock
  const { m, sponsor } = await matchWorld({ goalAddr: A.goal.self, calls: [A.goal, B.goal], now: A.goal.now });
  await m.call({}, 'fund', 300n);
  await B.run('met');
  assert.ok(await refused(() => m.build({}, 'release')), 'A has no verdict; B is not the bound goal');
  assert.equal(m.holdings(), 300n);
});

// covers: CC-10@5bcb7a, CC-11@26390c
test('CC-10@5bcb7a CC-11@26390c not met and unproven: release is refused at every stage, and the refund pays the whole pot to the sponsor', async () => {
  for (const verdict of ['notMet', 'unproven']) {
    const x = await matchOnGoal();
    await x.m.call({}, 'fund', 400n);
    await x.run(verdict);
    assert.ok(await refused(() => x.m.build({}, 'release')), `${verdict}: release refused`);
    const r = await x.m.call({}, 'refund');
    assert.deepEqual(paid(r), [[hex(x.sponsor.bytes), 400n]]);
    assert.equal(x.m.state().state, REFUNDED);
    assert.ok(await noPayout(x.m, 'release'), `${verdict}: no release after the refund`);
  }
});

// covers: CC-11@26390c
test('CC-11@26390c a met verdict always wins over a refund: refused before lapseAt, after it, and after backstopAt', async () => {
  const x = await matchOnGoal();
  await x.m.call({}, 'fund', 500n);
  await x.run('met');
  assert.ok(await refused(() => x.m.build({}, 'refund')), 'before lapseAt');
  x.m.at(x.lapseAt + 1n);
  assert.ok(await refused(() => x.m.build({}, 'refund')), 'after lapseAt');
  x.m.at(x.backstopAt + 1n);
  assert.ok(await refused(() => x.m.build({}, 'refund')), 'after backstopAt');
  assert.equal(x.m.holdings(), 500n);
});

// covers: CC-11@26390c
test('CC-11@26390c a round that started before lapseAt is not cut short: no refund past lapseAt until it ends, and its unproven end refunds', async () => {
  const x = await matchOnGoal();
  await x.m.call({}, 'fund', 500n);
  x.goal.at(x.lapseAt - DAY / 2n);
  await x.start();
  // two of four seal, so sealing runs its whole window, past lapseAt
  for (const i of [0, 1]) {
    const o = { nonce: player().sk, amount: 400n };
    x.mem[i].opening = o;
    await x.goal.call(x.mem[i], 'seal', BigInt(i), x.G.pureCircuits.commitOf(o, BigInt(i), x.goal.self));
  }
  x.m.at(x.lapseAt + 1n);
  assert.equal((await x.outcome()).started, true);
  assert.ok(await refused(() => x.m.build({}, 'refund')), 'started, no result yet: lapseAt does not apply');
  x.m.at(x.lapseAt + 3n * DAY);
  await x.goal.call({}, 'finish');
  assert.equal((await x.outcome()).result, 3, 'unproven');
  assert.deepEqual(paid(await x.m.call({}, 'refund')), [[hex(x.sponsor.bytes), 500n]]);
});

// covers: CC-11@26390c
test('CC-11@26390c a round that never started: no refund one second before lapseAt, a refund to the sponsor once lapseAt has passed', async () => {
  const x = await matchOnGoal();
  await x.m.call({}, 'fund', 250n);
  x.m.at(x.lapseAt - 1n);
  assert.ok(await refused(() => x.m.build({}, 'refund')), 'one second before lapseAt');
  assert.ok(await refused(() => x.m.build({}, 'release')));
  x.m.at(x.lapseAt + 1n);
  assert.deepEqual(paid(await x.m.call({}, 'refund')), [[hex(x.sponsor.bytes), 250n]]);
  assert.equal(x.m.holdings(), 0n);
});

// covers: CC-11@26390c
test('CC-11@26390c a round started after lapseAt, before any refund, has started when the refund lands: refund refused until it ends; then not met refunds and met releases', async () => {
  for (const verdict of ['notMet', 'met']) {
    const x = await matchOnGoal();
    await x.m.call({}, 'fund', 300n);
    x.m.at(x.lapseAt + HOUR);
    assert.ok(await tryBuild(x.m, {}, 'refund'), 'unstarted past lapseAt: a refund could land now');
    await x.start();                                     // the organiser shows up late
    assert.ok(await refused(() => x.m.build({}, 'refund')), `${verdict}: started when the refund lands`);
    await x.sealAll(verdict === 'met' ? [700n, 500n, 400n, 300n] : [300n, 300n, 300n, 300n]);
    assert.ok(await refused(() => x.m.build({}, 'refund')), `${verdict}: sealed, no verdict yet`);
    x.aud.uses = verdict === 'met' ? [true, true, true, false] : [true, true, true, true];
    await x.goal.call(x.aud, verdict === 'met' ? 'proveMet' : 'proveNotMet');
    if (verdict === 'met') {
      assert.ok(await refused(() => x.m.build({}, 'refund')), 'met wins');
      assert.deepEqual(paid(await x.m.call({}, 'release')), [[hex(x.beneficiary.bytes), 300n]]);
    } else assert.deepEqual(paid(await x.m.call({}, 'refund')), [[hex(x.sponsor.bytes), 300n]]);
  }
});

// covers: CC-03@0889d4, CC-11@26390c
test('CC-03@0889d4 CC-11@26390c race: a refund built after lapseAt on an unstarted round, with the organiser\'s start landing first, lands in neither contract; the round then decides', async () => {
  const x = await matchOnGoal();
  await x.m.call({}, 'fund', 800n);
  x.m.at(x.lapseAt + 1n);
  const rf = await x.m.build({}, 'refund');                  // valid when built: never started, lapseAt passed
  assert.equal(rf.trace.length, 2, 'a call into the goal deployment and the match\'s own');
  await x.start();                                            // lands first
  const goalBefore = { phase: x.goal.state().phase, result: x.goal.state().result };
  assert.equal(landed(x.m, rf), false, 'the refund does not land');
  assert.equal(landed(x.m, rf, { wide: true }), false, 'not a budget matter: a stale read in the goal deployment\'s part');
  assert.equal(x.m.holdings(), 800n, 'no money moved');
  assert.equal(x.m.state().pot, 800n);
  assert.equal(x.m.state().state, OPEN);
  assert.deepEqual({ phase: x.goal.state().phase, result: x.goal.state().result }, goalBefore, 'the goal deployment is unchanged');
  await x.sealAll([700n, 500n, 400n, 300n]); x.aud.uses = [true, true, true, false];
  await x.goal.call(x.aud, 'proveMet');
  assert.ok(await refused(() => x.m.build({}, 'refund')), 'met wins, even past lapseAt');
  assert.deepEqual(paid(await x.m.call({}, 'release')), [[hex(x.beneficiary.bytes), 800n]]);
});

// covers: CC-03@0889d4, CC-13@ec6213
test('CC-03@0889d4 CC-13@ec6213 two releases built on the same state: one lands in both contracts, the other in neither, and the pot pays once', async () => {
  const x = await matchOnGoal();
  await x.m.call({}, 'fund', 900n);
  await x.run('met');
  const r1 = await x.m.build({}, 'release'), r2 = await x.m.build({}, 'release');
  assert.equal(landed(x.m, r1), true);
  assert.equal(landed(x.m, r2), false, 'the second release is stale');
  assert.equal(landed(x.m, r2, { wide: true }), false);
  assert.equal(x.m.holdings(), 0n);
  // same for two refunds after not met
  const y = await matchOnGoal();
  await y.m.call({}, 'fund', 900n);
  await y.run('notMet');
  const f1 = await y.m.build({}, 'refund'), f2 = await y.m.build({}, 'refund');
  assert.equal(landed(y.m, f1), true);
  assert.equal(landed(y.m, f2), false);
  y.m.at(y.backstopAt + 1n);
  assert.ok(await noPayout(y.m, 'backstop'), 'no backstop after a refund');
  assert.equal(y.m.holdings(), 0n);
});

// covers: CC-12@88a35b
test('CC-12@88a35b backstop: with a goal address nothing answers at, release and refund cannot run; a second before backstopAt nobody can; after it anyone pays the sponsor the whole pot', async () => {
  const g = await goalWorld();                       // only for the clock's start; the match is bound elsewhere
  const { m, sponsor, lapseAt, backstopAt } = await matchWorld({ goalAddr: addr().bytes, calls: [], now: g.goal.now });
  await m.call({}, 'fund', 700n);
  m.at(lapseAt + 1n);
  for (const c of ['release', 'refund']) assert.equal(await tryBuild(m, {}, c).catch(() => null), null, `${c} with no goal deployment answering`);
  m.at(backstopAt - 1n);
  assert.ok(await refused(() => m.build({}, 'backstop')), 'one second before backstopAt');
  m.at(backstopAt + 1n);
  const b = await m.call({}, 'backstop');
  assert.deepEqual(paid(b), [[hex(sponsor.bytes), 700n]]);
  assert.equal(m.holdings(), 0n);
});

// covers: CC-12@88a35b
test('CC-12@88a35b backstop needs no answer from the goal deployment: mid-round, or met and never released, the sponsor is paid back once backstopAt has passed', async () => {
  for (const stage of ['mid-round', 'met']) {
    const x = await matchOnGoal({ sealing: 7n * DAY, proving: 7n * DAY });
    await x.m.call({}, 'fund', 120n);
    x.goal.at(x.backstopAt - 5n * DAY);     // a round that started after lapseAt and is still sealing at backstopAt
    await x.start();
    if (stage === 'met') { await x.sealAll([700n, 500n, 400n, 300n]); x.aud.uses = [true, true, true, false]; await x.goal.call(x.aud, 'proveMet'); }
    x.m.at(x.backstopAt + 1n);
    const b = await x.m.call({}, 'backstop');
    assert.deepEqual(paid(b), [[hex(x.sponsor.bytes), 120n]], stage);
    assert.ok(await noPayout(x.m, 'release'), `${stage}: nothing left to release`);
  }
});

// covers: CC-13@ec6213
test('CC-13@ec6213 a pot written into the first state with no money behind it takes nothing in, and its phantom pot pays nobody', async () => {
  const real = await load('match');
  const { build: b } = await compileChanged(source('match'), 'target = disclose(t);', 'target = disclose(t); pot = 1000;');
  const g = await goalWorld();
  const sponsor = addr(), beneficiary = addr(), t0 = g.goal.now;
  const m = await makeWorld({ build: b, witnesses: {}, args: [{ bytes: g.goal.self }, 1500n, beneficiary, sponsor, t0 + 10n * DAY, t0 + 32n * DAY], calls: [g.goal] });
  assert.equal(m.state().pot, 1000n, 'the planted pot is on the ledger');
  assert.equal(m.holdings(), 0n);
  const C = new real.Contract({});
  const go = async (...a) => { try { const tx = await m.buildWith(C, {}, ...a); return m.land(tx) ? tx : null; } catch { return null; } };
  for (const amt of [1n, 500n]) assert.equal(await go('fund', amt), null, `fund ${amt} refused`);
  assert.equal(m.holdings(), 0n, 'took nothing in');
  await g.run('met');
  const r = await go('release');
  assert.ok(!r || sum(r) === 0n, 'the phantom 1000 is not paid out');
  m.at(t0 + 32n * DAY + 1n);
  const k = await go('backstop');
  assert.ok(!k || sum(k) === 0n, 'nor by backstop');
  assert.equal(m.holdings(), 0n);
});

// covers: CC-13@ec6213
test('CC-13@ec6213 an empty pot pays nothing: never funded, a met verdict releases no money, and after backstopAt the backstop pays none', async () => {
  const x = await matchOnGoal();
  await x.run('met');
  assert.ok(await noPayout(x.m, 'release'), 'release from an empty pot');
  x.m.at(x.backstopAt + 1n);
  assert.ok(await noPayout(x.m, 'backstop'), 'backstop from an empty pot');
  assert.ok(await refused(() => x.m.build({}, 'refund')), 'refund on met');
  assert.equal(x.m.holdings(), 0n);
});
