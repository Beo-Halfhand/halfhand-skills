// Shows that the real circuit accepts a witness that gives two answers in one call, and how to test for it.
// Runs inside a copy of sealed-count-proof's kit: the commands are in README.md, next to this file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, makeChecker, cheatBuild, refused, bytes32 } from './kit.mjs';

const BUILD = process.env.BUILD ?? new URL('./managed/two-answers', import.meta.url).pathname;   // the sweep sets BUILD
const mod = await import(`${BUILD}/contract/index.js`);
const ck = makeChecker(BUILD);
const cheat = await cheatBuild(BUILD);

// A value may be a function: then it is asked again at every call, like a real witness.
const answer = (x) => (typeof x === 'function' ? x() : x);
/** Lies at question number `k` (0 is the first), and tells the truth at every other one. */
const lieAt = (k, lie, truth) => { let n = 0; return () => (n++ === k ? lie : truth); };
const witnesses = {
  limit: ({ privateState }) => [privateState, answer(privateState.limit)],
  salt: ({ privateState }) => [privateState, answer(privateState.salt)],
};
const salt = bytes32(), TRUE = 1000n, FALSE = 999999n;
const honest = { limit: TRUE, salt };
const world = () => makeWorld({ build: mod, witnesses, args: [mod.pureCircuits.seal(TRUE, salt)] });
const liar = (k) => ({ salt, limit: lieAt(k, FALSE, TRUE) });

for (const circuit of ['spendAskedTwice', 'spendUsedFirst', 'spendAskedOnce']) {
  test(`${circuit}: an honest caller spends 1000, and 1001 is refused`, async () => {
    const w = await world();
    const built = await w.build(honest, circuit, 1000n);
    await ck.passes(circuit, built);
    assert.ok(w.land(built));
    assert.equal(w.state().spends, 1n);
    assert.ok(await refused(() => w.build(honest, circuit, 1001n), /over the limit/));
  });
  test(`${circuit}: a caller who only ever gives a false limit, or a false salt, is refused`, async () => {
    const w = await world();
    assert.ok(await refused(() => w.build({ limit: TRUE, salt: bytes32() }, circuit, 1000n), /not the sealed limit/));
    assert.ok(await refused(() => w.build({ salt, limit: FALSE }, circuit, 5000n), /not the sealed limit/));
  });
}

// The order in the code decides which question has to be answered with the lie. Try every one.
for (const [circuit, hole] of [['spendAskedTwice', 1], ['spendUsedFirst', 0]]) {
  test(`${circuit}: one lie, at question ${hole + 1}, gets 5000 past a limit of 1000, and the real circuit accepts it`, async () => {
    const w = await world();
    const built = await w.build(liar(hole), circuit, 5000n);
    await ck.passes(circuit, built);
    assert.ok(w.land(built));
  });
  test(`${circuit}: the same lie at the other question is refused, so a test that tries only that one stays green`, async () => {
    const w = await world();
    assert.ok(await refused(() => w.build(liar(1 - hole), circuit, 5000n), /over the limit|not the sealed limit/));
  });
}

test('spendAskedTwice: taking the asserts out of the client is not enough, so that test alone misses the hole', async () => {
  const w = await world();
  const built = await w.buildWith(new cheat.Contract(witnesses), honest, 'spendAskedTwice', 5000n);
  assert.equal(await ck.refuses('spendAskedTwice', built), 'refused');
});

test('spendAskedOnce: a lie at either question gets nowhere, in the code and in the real circuit', async () => {
  for (const k of [0, 1]) {
    const w = await world();
    assert.ok(await refused(() => w.build(liar(k), 'spendAskedOnce', 5000n), /over the limit|not the sealed limit/));
    const built = await w.buildWith(new cheat.Contract(witnesses), liar(k), 'spendAskedOnce', 5000n);
    assert.equal(await ck.refuses('spendAskedOnce', built), 'refused');
  }
});
