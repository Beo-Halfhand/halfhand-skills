// The simulator and contract addresses. compact-runtime 0.22.0 (Compact 0.37.0) keys every contract by its address in
// lowercase (canonicalContractAddress), so the simulator must too: a world made with an address in capitals has to work,
// both when it is called and when it calls.
// Run from scripts/harness after npm run compile:example:  npm run test:sim
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sampleContractAddress } from '@midnight-ntwrk/compact-runtime';
import { makeWorld, bytes32, refused } from '../../harness.mjs';

const BANK = new URL('../managed/bank-keys', import.meta.url).pathname;   // a callee is compiled with keys
const TWICE = new URL('../managed/twice', import.meta.url).pathname;
const to = { bytes: bytes32() };

test('sim: worlds given their addresses in capitals call and are called as the runtime spells them, in lowercase', async () => {
  const bankAt = sampleContractAddress().toUpperCase(), twiceAt = sampleContractAddress().toUpperCase();
  assert.notEqual(bankAt, bankAt.toLowerCase(), 'the sample address has letters to change');
  const bank = await makeWorld({ build: BANK, witnesses: {}, args: [], address: bankAt });
  assert.equal(bank.address, bankAt.toLowerCase(), 'the world keeps the canonical spelling');
  await bank.call({}, 'fund', 100n);
  const tw = await makeWorld({ build: TWICE, witnesses: {}, args: [{ bytes: bank.self }], calls: [bank], address: twiceAt });
  assert.equal(tw.address, twiceAt.toLowerCase());
  await bank.call({}, 'pay', to, 60n);
  // refused for the contract's own reason: the callee was found, its state read, and its check failed
  assert.ok(await refused(() => tw.build({}, 'check'), /bank short/));
  await bank.call({}, 'fund', 60n);
  const built = await tw.build({}, 'check');
  assert.equal(tw.land(built), true, tw.lastLandError);
});

test('sim: an address that is not a contract address is refused when the world is made', async () => {
  await assert.rejects(makeWorld({ build: BANK, witnesses: {}, args: [], address: 'not-an-address' }), /not a contract address/);
});
