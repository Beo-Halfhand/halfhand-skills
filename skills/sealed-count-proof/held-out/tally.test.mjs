// Held-out tests for the tally example (SCP-05, SCP-06), written from the docs and index.d.ts only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refused, makeChecker, cheatBuild, bytes32, hasBytes, publicPart, privatePart, scan } from '../scripts/kit/kit.mjs';
import { T, TALLY_BUILD, tallyWorld, tallyWitnesses, tallySeal, randomHand, plainCount, T_ANSWER, T_SLACK } from './_common.mjs';

const P = T.pureCircuits;
const ck = makeChecker(TALLY_BUILD);
const cheat = await cheatBuild(TALLY_BUILD);
const cheatOn = (w, who, circuit, ...args) => w.buildWith(new cheat.Contract(tallyWitnesses), who, circuit, ...args);

// A world with `n` slots sealed with the given (or random) hands, and the question `t` asked.
async function asked(hands, t = 4n) {
  const { w, asker } = await tallyWorld();
  const os = hands.map((h, i) => ({ slot: BigInt(i), hand: h }));
  for (const o of os) await w.call(o, 'seal', o.slot, tallySeal(w, o.slot, o.hand));
  await w.call(asker, 'ask', t, w.now);
  return { w, asker, os, t };
}

// covers: SCP-05@6bc20a
test('SCP-05@6bc20a tally: every wrong count from 0 to 6 is refused by the circuit, and the right one passes it', { timeout: 120_000 }, async () => {
  const { w, os, t } = await asked([randomHand([4n, 1n, 4n, 6n, 2n])]);
  const o = os[0];
  const n = plainCount(o.hand.values, t);
  assert.equal(n, 2n);
  await ck.passes('proveCount', await cheatOn(w, o, 'proveCount', o.slot, n));   // control, through the cheat's code
  for (let c = 0n; c <= 6n; c++) {
    if (c === n) continue;
    assert.ok(await refused(() => w.build(o, 'proveCount', o.slot, c), /not this slot's count/), `level 1, claim ${c}`);
    assert.equal(await ck.refuses('proveCount', await cheatOn(w, o, 'proveCount', o.slot, c)), 'refused', `level 2, claim ${c}`);
  }
});

// covers: SCP-05@6bc20a
test('SCP-05@6bc20a tally: a hand that is not the sealed one is refused even when its count is right (same values reordered, same values new nonce, same nonce other values)', { timeout: 120_000 }, async () => {
  const sealedHand = randomHand([4n, 4n, 1n, 2n, 3n]);
  const { w, os } = await asked([sealedHand]);
  const slot = os[0].slot;
  const fakes = {
    reordered: { nonce: sealedHand.nonce, values: [4n, 1n, 4n, 2n, 3n] },
    'new nonce': { nonce: bytes32(), values: sealedHand.values },
    'other values, same count': { nonce: sealedHand.nonce, values: [4n, 4n, 5n, 5n, 5n] },
  };
  for (const [name, hand] of Object.entries(fakes)) {
    assert.ok(await refused(() => w.build({ hand }, 'proveCount', slot, 2n), /not the hand sealed/), `level 1: ${name}`);
    assert.equal(await ck.refuses('proveCount', await cheatOn(w, { hand }, 'proveCount', slot, 2n)), 'refused', `level 2: ${name}`);
  }
});

// covers: SCP-05@6bc20a
test('SCP-05@6bc20a tally: a seal is bound to its slot and its deployment, at the circuit', { timeout: 120_000 }, async () => {
  const { w, asker } = await tallyWorld();
  const { w: other } = await tallyWorld();
  const h = randomHand([4n, 4n, 4n, 4n, 4n]);
  const g = randomHand([4n, 1n, 1n, 1n, 1n]);
  await w.call({}, 'seal', 1n, tallySeal(w, 0n, h));            // slot 0's seal posted at slot 1
  await w.call({}, 'seal', 2n, tallySeal(w, 2n, g, other.self)); // a seal made for another deployment
  await w.call(asker, 'ask', 4n, w.now);
  assert.equal(await ck.refuses('proveCount', await cheatOn(w, { hand: h }, 'proveCount', 1n, 5n)), 'refused', 'moved to another slot');
  assert.equal(await ck.refuses('proveCount', await cheatOn(w, { hand: g }, 'proveCount', 2n, 1n)), 'refused', 'made for another deployment');
});

// covers: SCP-05@6bc20a
test('SCP-05@6bc20a tally: answered once only, whether rebuilt by a cheat or built twice at once', { timeout: 120_000 }, async () => {
  const { w, os } = await asked([randomHand(), randomHand()]);
  const o = os[0];
  const n = plainCount(o.hand.values, 4n);
  const twin1 = await w.build(o, 'proveCount', o.slot, n);
  const twin2 = await w.build(o, 'proveCount', o.slot, n);
  assert.equal(w.land(twin1), true);
  assert.equal(w.land(twin2, { wide: true }), false, 'the second built at the same time is stale, whatever its budget');
  assert.ok(await refused(() => w.build(o, 'proveCount', o.slot, n), /already answered/));
  assert.equal(await ck.refuses('proveCount', await cheatOn(w, o, 'proveCount', o.slot, n)), 'refused', 'a cheat answering a second time');
  assert.equal(w.state().answeredCount, 1n);
  assert.equal(w.state().total, n);
});

// covers: SCP-05@6bc20a
test('SCP-05@6bc20a tally: inside the window only: not before the question, yes in the last second, not at the deadline, not after finish', { timeout: 120_000 }, async () => {
  const { w, asker } = await tallyWorld();
  const a = { slot: 0n, hand: randomHand() }, b = { slot: 1n, hand: randomHand() }, c = { slot: 2n, hand: randomHand() };
  for (const o of [a, b, c]) await w.call(o, 'seal', o.slot, tallySeal(w, o.slot, o.hand));
  assert.equal(await ck.refuses('proveCount', await cheatOn(w, a, 'proveCount', a.slot, plainCount(a.hand.values, 0n))), 'refused', 'before any question');
  await w.call(asker, 'ask', 4n, w.now);
  const by = w.state().answerBy;
  assert.equal(by, w.now + T_SLACK + T_ANSWER, 'the window is the answer time plus the slack');
  w.at(by - 1n);
  await w.call(a, 'proveCount', a.slot, plainCount(a.hand.values, 4n));       // the last second still answers
  w.at(by);
  assert.ok(await refused(() => w.build(b, 'proveCount', b.slot, plainCount(b.hand.values, 4n)), /too late/));
  assert.equal(await ck.refuses('proveCount', await cheatOn(w, b, 'proveCount', b.slot, plainCount(b.hand.values, 4n))), 'refused', 'at the deadline');
  await w.call({}, 'finish');
  assert.equal(await ck.refuses('proveCount', await cheatOn(w, c, 'proveCount', c.slot, plainCount(c.hand.values, 4n))), 'refused', 'after finish');
});

// covers: SCP-05@6bc20a  (level 1 only, as references/kit.md says: a missing map entry cannot be built even by a cheat)
test('SCP-05@6bc20a tally: no answer from a slot nobody sealed (level 1; the cheat build cannot build it either)', async () => {
  const { w } = await asked([randomHand()]);
  assert.ok(await refused(() => w.build({ hand: randomHand() }, 'proveCount', 3n, 0n), /no seal at this slot/));
  await assert.rejects(() => cheatOn(w, { hand: randomHand() }, 'proveCount', 3n, 0n), 'the cheat build throws too, so there is no transaction to check');
});

// covers: SCP-06@d4ed18
test('SCP-06@d4ed18 tally: the result is the sum of the proven counts; a silent slot adds nothing; finish cannot be forced early', { timeout: 120_000 }, async () => {
  for (const t of [1n, 4n, 6n]) {
    const hands = [randomHand(), randomHand(), randomHand(), randomHand([t, t, t, t, t])];
    const { w, os } = await asked(hands, t);
    const answering = os.slice(0, 3);
    for (const o of answering) await w.call(o, 'proveCount', o.slot, plainCount(o.hand.values, t));
    assert.ok(await refused(() => w.build({}, 'finish'), /slots can still answer/));
    assert.equal(await ck.refuses('finish', await cheatOn(w, {}, 'finish')), 'refused', 'a cheat finishing before the silent slot is out of time');
    w.wait(T_SLACK + T_ANSWER);
    await w.call({}, 'finish');
    const expect = answering.reduce((s, o) => s + plainCount(o.hand.values, t), 0n);
    assert.equal(w.state().result, expect, `target ${t}: the silent slot's 5 never counts`);
    assert.equal(w.state().total, expect);
  }
  // Every slot answers: finish at once, the sum of all four.
  const hands = [randomHand(), randomHand(), randomHand(), randomHand()];
  const { w, os } = await asked(hands, 3n);
  for (const o of os) await w.call(o, 'proveCount', o.slot, plainCount(o.hand.values, 3n));
  await w.call({}, 'finish');
  assert.equal(w.state().result, hands.reduce((s, h) => s + plainCount(h.values, 3n), 0n));
});

// covers: SCP-06@d4ed18
test('SCP-06@d4ed18 tally: a nonce never appears in what the chain sees, even one that ends in zero bytes; the scan finds it in the private part', { timeout: 120_000 }, async () => {
  const zeroTail = bytes32(); zeroTail.fill(0, 28);
  const hands = [randomHand(), { nonce: zeroTail, values: [4n, 2n, 4n, 2n, 4n] }];
  const { w, asker } = await tallyWorld();
  const os = hands.map((h, i) => ({ slot: BigInt(i), hand: h }));
  const seals = [];
  for (const o of os) seals.push(await w.call(o, 'seal', o.slot, tallySeal(w, o.slot, o.hand)));
  const ask = await w.call(asker, 'ask', 4n, w.now);
  const proofs = [];
  for (const o of os) proofs.push(await w.call(o, 'proveCount', o.slot, plainCount(o.hand.values, 4n)));
  const fin = await w.call({}, 'finish');
  const L = w.state();
  const ledger = scan([L.phase, L.target, L.answerBy, L.sealedCount, L.answeredCount, L.total, L.result, [...L.commits], [...L.answers]]);
  for (const [i, o] of os.entries()) {
    for (const tx of [...seals, ask, ...proofs, fin]) assert.equal(hasBytes(publicPart(tx), o.hand.nonce), false, `hand ${i}: public part of ${tx.circuit}`);
    assert.equal(hasBytes(ledger, o.hand.nonce), false, `hand ${i}: ledger`);
    assert.equal(hasBytes(privatePart(proofs[i]), o.hand.nonce), true, `hand ${i}: the scan works`);
  }
});
