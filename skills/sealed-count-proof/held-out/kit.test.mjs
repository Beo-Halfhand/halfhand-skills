// Held-out tests for the kit itself (SCP-01, SCP-02, SCP-03), written from references/kit.md and tests.md only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { refused, makeChecker, cheatBuild, makeWorld } from '../scripts/kit/kit.mjs';
import { T, TALLY_BUILD, tallyWorld, tallyWitnesses, tallySeal, randomHand, plainCount, T_ANSWER, T_SLACK } from './_common.mjs';

const ck = makeChecker(TALLY_BUILD);
const cheat = await cheatBuild(TALLY_BUILD);
const cheatOn = (w, who, circuit, ...args) => w.buildWith(new cheat.Contract(tallyWitnesses), who, circuit, ...args);
const KIT_URL = new URL('../scripts/kit/kit.mjs', import.meta.url).href;

async function asked(n) {
  const { w, asker } = await tallyWorld();
  const os = Array.from({ length: n }, (_, i) => ({ slot: BigInt(i), hand: randomHand() }));
  for (const o of os) await w.call(o, 'seal', o.slot, tallySeal(w, o.slot, o.hand));
  await w.call(asker, 'ask', 4n, w.now);
  return { w, asker, os };
}

// ---------- SCP-01: land ----------

// covers: SCP-01@1999ee
test('SCP-01@1999ee land: a stale read is refused with or without the budget, and so is a transaction built before a phase change', async () => {
  const { w, asker } = await tallyWorld();
  const z = { slot: 1n, hand: randomHand() };
  await w.call(z, 'seal', 1n, tallySeal(w, 1n, z.hand));          // the question needs something sealed
  const a = { slot: 0n, hand: randomHand() };
  const early = await w.build(a, 'seal', 0n, tallySeal(w, 0n, a.hand));
  const askTx = await w.build(asker, 'ask', 4n, w.now);
  assert.equal(w.land(askTx), true);
  assert.equal(w.land(early, { wide: true }), false, 'it read the phase, which changed');
  assert.equal(w.land(early), false);
  assert.equal(w.state().commits.member(0n), false, 'and nothing it wrote is there');
});

// covers: SCP-01@1999ee
test('SCP-01@1999ee land: over its declared budget it is refused and changes nothing; with wide it applies; either way it lands at most once', async () => {
  const { w, os } = await asked(3);
  const built = await Promise.all(os.map((o) => w.build(o, 'proveCount', o.slot, plainCount(o.hand.values, 4n))));
  assert.equal(w.land(built[0]), true);
  const before = JSON.stringify([w.state().answeredCount, w.state().total, [...w.state().answers]], (_, v) => (typeof v === 'bigint' ? `${v}` : v));
  assert.equal(w.land(built[1]), false);
  assert.match(String(w.lastLandError), /gas budget/);
  const after = JSON.stringify([w.state().answeredCount, w.state().total, [...w.state().answers]], (_, v) => (typeof v === 'bigint' ? `${v}` : v));
  assert.equal(after, before, 'a refused landing changes nothing');
  assert.equal(w.land(built[1], { wide: true }), true, 'the reads alone still hold');
  assert.equal(w.land(built[1], { wide: true }), false, 'not twice, wide');
  assert.match(String(w.lastLandError), /already landed/);
  assert.equal(w.land(built[1]), false, 'not twice, with the budget');
  assert.equal(w.land(built[0], { wide: true }), false, 'the first one cannot come back wide either');
  assert.equal(w.state().answeredCount, 2n);
});

// covers: SCP-01@1999ee
test('SCP-01@1999ee land: a call() result and an already-landed build never land again; a build from another world throws', async () => {
  const { w } = await tallyWorld();
  const a = { slot: 0n, hand: randomHand() }, b = { slot: 1n, hand: randomHand() };
  const done = await w.call(a, 'seal', 0n, tallySeal(w, 0n, a.hand));
  assert.equal(w.land(done), false);
  assert.equal(w.land(done, { wide: true }), false);
  const tx = await w.build(b, 'seal', 1n, tallySeal(w, 1n, b.hand));
  const { w: other } = await tallyWorld();
  assert.throws(() => other.land(tx), /built at/);
  assert.throws(() => other.land(tx, { wide: true }), /built at/);
  assert.equal(w.land(tx), true, 'after the failed attempt elsewhere, it still lands once here');
  assert.equal(w.state().sealedCount, 2n);
});

// covers: SCP-01@1999ee
test('SCP-01@1999ee land: an answer built in time and landed late is refused for the window, not just its budget', async () => {
  const { w, os } = await asked(1);
  w.at(w.state().answerBy - 1n);
  const slow = await w.build(os[0], 'proveCount', os[0].slot, plainCount(os[0].hand.values, 4n));
  w.wait(1n);
  assert.equal(w.land(slow, { wide: true }), false);
  assert.equal(w.land(slow), false);
  assert.equal(w.state().answers.member(0n), false);
});

// covers: SCP-01@1999ee  (the line's new clause: land checks reads and budget, not proofs; the checker is what refuses a cheat)
test('SCP-01@1999ee land: does not check proofs: a cheat\'s wrong count lands in the simulator, and only the circuit checker refuses it', { timeout: 120_000 }, async () => {
  const { w, os } = await asked(1);
  const o = os[0], n = plainCount(o.hand.values, 4n);
  const bad = await cheatOn(w, o, 'proveCount', o.slot, n + 1n);
  assert.equal(await ck.refuses('proveCount', bad), 'refused', 'the checker says no');
  assert.equal(w.land(bad), true, 'land() replays reads and budget only, so it applies');
  assert.equal(w.state().total, n + 1n, 'which is why every rule needs a level-2 test, not a landing test');
  assert.equal(w.land(bad), false, 'and still at most once');
});

// ---------- SCP-02: the checker ----------

// covers: SCP-02@74e967
test('SCP-02@74e967 checker: passes only what the circuit accepts; refuses() on an accepted transaction and passes() on a refused one both throw; verdict agrees', { timeout: 120_000 }, async () => {
  const { w, os } = await asked(1);
  const o = os[0], n = plainCount(o.hand.values, 4n);
  const good = await cheatOn(w, o, 'proveCount', o.slot, n);
  const bad = await cheatOn(w, o, 'proveCount', o.slot, n + 1n);
  await ck.passes('proveCount', good);
  await assert.rejects(() => ck.refuses('proveCount', good), /accepted/);
  await assert.rejects(() => ck.passes('proveCount', bad), /refused/);
  assert.equal(await ck.refuses('proveCount', bad), 'refused');
  assert.equal((await ck.verdict('proveCount', good)).ok, true);
  const v = await ck.verdict('proveCount', bad);
  assert.equal(v.ok, false);
  assert.ok(['refused', 'crashed'].includes(v.how));
});

// covers: SCP-02@74e967
test('SCP-02@74e967 checker: a transaction tampered after it was built (the public claim, a private value) is never passed', { timeout: 120_000 }, async () => {
  const { w, os } = await asked(1);
  const o = os[0], n = plainCount(o.hand.values, 4n);
  const honest = await w.build(o, 'proveCount', o.slot, n);
  // the claim in the public input, changed to n+1
  const claim = structuredClone(honest);
  claim.proofData.input.value[1] = Uint8Array.of(Number(n + 1n));
  assert.ok(['refused', 'crashed'].includes(await ck.refuses('proveCount', claim)), 'a changed claim');
  // one die in the hand the witness gave, changed
  const die = structuredClone(honest);
  const vals = die.proofData.privateTranscriptOutputs[0].value;
  vals[vals.length - 1] = Uint8Array.of(vals[vals.length - 1][0] === 6 ? 5 : 6);
  assert.ok(['refused', 'crashed'].includes(await ck.refuses('proveCount', die)), 'a changed private value');
  await ck.passes('proveCount', honest);    // the original is untouched and still passes
});

// covers: SCP-02@74e967
test('SCP-02@74e967 checker: anything that is not a check of this circuit throws, from refuses, passes and verdict alike', { timeout: 120_000 }, async () => {
  const { w, os } = await asked(1);
  const o = os[0];
  const bad = await cheatOn(w, o, 'proveCount', o.slot, 9n);
  const scratch = new URL(`./.scratch-zkir-${process.pid}/`, import.meta.url).pathname;
  mkdirSync(`${scratch}zkir`, { recursive: true });
  writeFileSync(`${scratch}zkir/proveCount.zkir`, '{"version": "not zkir at all"}');
  try {
    const cases = [
      ['a misspelt circuit', () => ck.refuses('proveCont', bad), /no ZKIR|no circuit/],
      ['another circuit', () => ck.refuses('seal', bad), /built with proveCount, not seal/],
      ['a promise of a build', () => ck.refuses('proveCount', cheatOn(w, o, 'proveCount', o.slot, 9n)), /promise/],
      ['a build folder that is not there', () => makeChecker(`${scratch}nowhere`).refuses('proveCount', bad), /no ZKIR/],
      ['ZKIR it cannot read', () => makeChecker(scratch).refuses('proveCount', bad), /could not start|failed/],
      ['verdict, misspelt', () => ck.verdict('proveCont', bad), /no ZKIR|no circuit/],
      ['verdict, unreadable ZKIR', () => makeChecker(scratch).verdict('proveCount', bad), /could not start|failed/],
      ['passes, unreadable ZKIR', () => makeChecker(scratch).passes('proveCount', bad), /could not start|failed/],
    ];
    for (const [name, f, why] of cases) await assert.rejects(async () => f(), why, name);   // a synchronous throw counts as throwing too
  } finally { rmSync(scratch, { recursive: true, force: true }); }
});

// ---------- SCP-03: refused ----------

// covers: SCP-03@b37e81
test('SCP-03@b37e81 refused: counts only the expected reason; a misspelt circuit or a test mistake throws even when the regex would match it; a success is no refusal', async () => {
  const { w, os } = await asked(1);
  const o = os[0], n = plainCount(o.hand.values, 4n);
  assert.equal(await refused(() => w.build(o, 'proveCount', o.slot, n + 1n), /not this slot's count/), true);
  await assert.rejects(async () => refused(() => w.build(o, 'proveCount', o.slot, n + 1n), /too late/), /not for the expected reason/);
  await assert.rejects(async () => refused(() => w.build(o, 'proveCont', o.slot, n)), /no circuit/, 'misspelt, no regex');
  await assert.rejects(async () => refused(() => w.build(o, 'proveCont', o.slot, n), /no circuit|proveCont/), 'misspelt, with a regex that matches the kit\'s own message');
  await assert.rejects(async () => refused(() => { const x = null; return x.build(); }, /./), TypeError, 'a TypeError in the test, with a regex that matches anything');
  await assert.rejects(async () => refused(async () => { throw new ReferenceError('oops'); }), ReferenceError, 'a ReferenceError, no regex');
  const ok = await refused(() => w.build(o, 'proveCount', o.slot, n), /not this slot's count/);
  assert.ok(!ok, 'a call that succeeds is not a refusal');
  assert.ok(await refused(() => makeWorld({ build: T, witnesses: tallyWitnesses, args: [T.pureCircuits.keyId(new Uint8Array(32)), T_ANSWER, 29n] }), /clock slack/), 'the constructor too');
});

// covers: SCP-03@b37e81
test('SCP-03@b37e81 refused: an unawaited refusal fails the run, in a plain script and inside node:test; an awaited one does not', () => {
  const plain = `import { refused } from ${JSON.stringify(KIT_URL)}; if (refused(() => { throw new Error('no'); })) console.log('went on');`;
  const r1 = spawnSync(process.execPath, ['--input-type=module', '-e', plain], { encoding: 'utf8' });
  assert.notEqual(r1.status, 0, 'a plain script');
  assert.match(r1.stderr + r1.stdout, /never awaited/);
  const inTest = `import { test } from 'node:test'; import assert from 'node:assert/strict'; import { refused } from ${JSON.stringify(KIT_URL)};
test('x', () => { assert.ok(refused(() => { throw new Error('failed assert: no'); }, /no/)); });`;
  const r2 = spawnSync(process.execPath, ['--input-type=module', '-e', inTest], { encoding: 'utf8' });
  assert.notEqual(r2.status, 0, 'inside a node:test test, where assert.ok takes the promise for a yes');
  const awaited = `import { refused } from ${JSON.stringify(KIT_URL)}; if (!(await refused(() => { throw new Error('failed assert: no'); }, /no/))) process.exit(5);`;
  const r3 = spawnSync(process.execPath, ['--input-type=module', '-e', awaited], { encoding: 'utf8' });
  assert.equal(r3.status, 0, `control: an awaited refusal is fine (${r3.stderr})`);
});
