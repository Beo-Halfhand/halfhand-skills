// The simulator itself, on two fixtures (bank.compact, twice.compact): a transaction that calls one contract twice.
// Run from scripts/harness after npm run compile:example:  npm run test:sim
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, bytes32, refused } from '../../harness.mjs';

const BANK = new URL('../managed/bank-keys', import.meta.url).pathname;   // a callee is compiled with keys
const TWICE = new URL('../managed/twice', import.meta.url).pathname;
const worlds = async () => {
  const bank = await makeWorld({ build: BANK, witnesses: {}, args: [] });
  await bank.call({}, 'fund', 100n);
  const tw = await makeWorld({ build: TWICE, witnesses: {}, args: [{ bytes: bank.self }], calls: [bank] });
  return { bank, tw };
};
const to = { bytes: bytes32() };

test('sim: a balance check after a payment from the same callee, in separate transactions, is refused', async () => {
  const { bank, tw } = await worlds();
  await bank.call({}, 'pay', to, 60n);
  assert.equal(bank.holdings(), 40n);
  assert.ok(await refused(() => tw.build({}, 'check'), /bank short/));
});

test('sim: the same two calls in one transaction: build passes on its stale view of the callee, but land refuses it', async () => {
  const { bank, tw } = await worlds();
  const built = await tw.build({}, 'go', to);   // the runtime reuses its first view of bank, so has(100) still sees 100
  assert.equal(tw.land(built), false, 'land replays each call with the holdings at its own turn: has(100) is false after pay');
  assert.ok(tw.lastLandError, 'and says why');
  assert.equal(bank.holdings(), 100n, 'nothing moved');
  assert.equal(tw.state().ok, false);
});

test('sim: call() lands through land(), so it refuses that transaction too and changes nothing', async () => {
  const { bank, tw } = await worlds();
  assert.ok(await refused(() => tw.call({}, 'go', to), /would refuse this go/));
  assert.equal(bank.holdings(), 100n, 'the bank still holds everything');
  assert.equal(bank.state().n, 1n, 'its pay did not land');
  assert.equal(tw.state().ok, false);
});
