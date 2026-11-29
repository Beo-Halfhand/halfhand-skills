// The test file the held-out sweep tests run mutants against. Not run directly (not *.test.mjs).
// MINI_MODE changes how a test reacts when bump(4) is wrongly accepted: fail (default), die, kill, kitfail; red fails always.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { makeWorld, refused, bytes32, makeChecker } from '../../scripts/kit/kit.mjs';

const BUILD = process.env.BUILD ?? new URL('../../scripts/kit/managed/.heldout-mini', import.meta.url).pathname;
const M = await import(`${BUILD}/contract/index.js`);
const MODE = process.env.MINI_MODE ?? 'fail';
const witnesses = { ownerKey: ({ privateState: p }) => [p, p.sk] };

async function world() {
  const owner = { sk: bytes32() };
  const w = await makeWorld({ build: M, witnesses, args: [M.pureCircuits.keyId(owner.sk)] });
  return { w, owner };
}

test('mini: only the owner bumps', async () => {
  const { w, owner } = await world();
  assert.ok(await refused(() => w.build({ sk: bytes32() }, 'bump', 1n), /owner only/));
  await w.call(owner, 'bump', 1n);
  assert.equal(w.state().count, 1n);
});

test('mini: a bump is at most 3', async () => {
  const { w, owner } = await world();
  await w.call(owner, 'bump', 3n);
  let accepted = false, tx;
  try { tx = await w.build(owner, 'bump', 4n); accepted = true; } catch (e) { assert.match(String(e.message), /too big/); }
  if (accepted && MODE === 'die') process.exit(3);
  if (accepted && MODE === 'kill') process.kill(process.pid, 'SIGKILL');
  if (accepted && MODE === 'kitfail') {
    // The kit's own failure: a checker that cannot start (unreadable ZKIR). Its error is the kit's, not a test assertion.
    const bad = new URL(`../.scratch-mini-${process.pid}/`, import.meta.url).pathname;
    mkdirSync(`${bad}zkir`, { recursive: true });
    writeFileSync(`${bad}zkir/bump.zkir`, '{"not": "zkir"}');
    try { await makeChecker(bad).refuses('bump', tx); } finally { rmSync(bad, { recursive: true, force: true }); }
  }
  assert.equal(accepted, false, 'bump(4) was accepted');
});

if (MODE === 'red') test('mini: red baseline', () => assert.fail('always'));
