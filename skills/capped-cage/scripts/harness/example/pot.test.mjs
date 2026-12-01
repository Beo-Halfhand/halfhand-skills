// Race tests for example/pot.compact with harness.mjs. Run from scripts/harness:  npm run compile:example && npm test
// Every circuit is async with this runtime: build, call and refused are awaited throughout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, bytes32, refused } from '../harness.mjs';

const BUILD = new URL('./managed/pot', import.meta.url).pathname;
const witnesses = { secretKey: ({ privateState }) => [privateState, privateState.sk] };
const player = () => ({ sk: bytes32(), addr: { bytes: bytes32() } });
const world = () => makeWorld({ build: BUILD, witnesses });

test('I1: the payout address is fixed at the first deposit', async () => {
  const w = await world(); const a = player();
  await w.call(a, 'deposit', a.addr, 100n);
  assert.ok(await refused(() => w.call(a, 'deposit', { bytes: bytes32() }, 1n), /fixed at first deposit/), 'a second deposit naming another address is refused');
  await w.call(a, 'deposit', a.addr, 1n);
  assert.equal(w.state().balance.lookup(w.module.pureCircuits.playerId(a.sk)), 101n);
});

// covers: CC-01@1121dc
test('race: a withdraw built before someone else\'s deposit reads nothing that deposit changed', async () => {
  const w = await world(); const a = player(), b = player();
  await w.call(a, 'deposit', a.addr, 100n);
  const out = await w.build(a, 'withdraw', 100n);          // built now
  await w.call(b, 'deposit', b.addr, 5n);                   // another player lands first
  assert.equal(w.land(out, { wide: true }), true, 'it read only its own entries, so with the budget taken out it applies');
});

// covers: CC-01@1121dc
test('KNOWN, the budget: with one balance in the map, another player\'s deposit pushes a withdraw built before it past the budget it declared', async () => {
  // The ledger fixes each call's budget when it is built: what it cost then, plus 20% (gas_heuristic in the ledger's
  // construct.rs; the same figure as @midnightntwrk/ledger-v9's partitionTranscripts). A Map's cost depends on its size, so
  // an insert someone else lands first can make a call cost more than it declared. The chain refuses it; the client rebuilds.
  const w = await world(); const a = player(), b = player();
  await w.call(a, 'deposit', a.addr, 100n);
  const out = await w.build(a, 'withdraw', 100n);
  await w.call(b, 'deposit', b.addr, 5n);
  assert.equal(w.land(out), false);
  assert.match(w.lastLandError, /gas budget/);
  assert.equal(w.land(await w.build(a, 'withdraw', 100n)), true, 'rebuilt on the state now, it lands');
  // With four balances already there, one more deposit stays inside the margin. Which sizes do is a property of the map, not of the contract.
  const v = await world(); const ps = [player(), player(), player(), player()];
  for (const p of ps) await v.call(p, 'deposit', p.addr, 100n);
  const out4 = await v.build(ps[0], 'withdraw', 100n);
  const c = player(); await v.call(c, 'deposit', c.addr, 5n);
  assert.equal(v.land(out4), true);
});

// covers: CC-01@1121dc
test('race: a withdraw built before the same player\'s deposit does not land after it (stale read)', async () => {
  const w = await world(); const a = player();
  await w.call(a, 'deposit', a.addr, 100n);
  const out = await w.build(a, 'withdraw', 100n);
  await w.call(a, 'deposit', a.addr, 1n);                   // the balance it read has changed
  assert.equal(w.land(out), false);
  assert.equal(w.land(out, { wide: true }), false, 'a stale read: refused whatever its budget');
});

test('a stranger with no deposit cannot withdraw at all', async () => {
  const w = await world(); const a = player(), s = player();
  await w.call(a, 'deposit', a.addr, 100n);
  assert.ok(await refused(() => w.build(s, 'withdraw', 1n), /no payout address/));
});

// covers: CC-02@81ce7f
test('a transaction lands once, only on the deployment it was built for, and a copy of it is refused', async () => {
  const w = await world(); const a = player();
  const d = await w.build(a, 'deposit', a.addr, 100n);
  assert.equal(w.land(d), true);
  assert.equal(w.land(d), false, 'the chain refuses a transaction it has applied');
  assert.match(w.lastLandError, /already landed/);
  assert.equal(w.land(await w.call(a, 'deposit', a.addr, 1n)), false, 'nor can a call() result land again');
  assert.throws(() => w.land({ ...d }), /a copy/, 'a copy is the same transaction');
  const other = await world();
  const elsewhere = await w.build(a, 'deposit', a.addr, 1n);
  assert.throws(() => other.land(elsewhere), /built at/);
  assert.equal(w.state().balance.lookup(w.module.pureCircuits.playerId(a.sk)), 101n, 'two deposits applied, no more');
});
