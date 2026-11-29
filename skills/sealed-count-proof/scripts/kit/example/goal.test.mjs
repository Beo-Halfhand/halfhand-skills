// Tests for example/goal.compact with kit.mjs. Run from scripts/kit:  npm run compile:example && npm test
// The same three levels of "refused" as tally.test.mjs (the contract's own code, a cheat's client through the circuit checker, a
// changed circuit against the real one), then privacy, the plain-JavaScript mirror, stale builds and the same block.
// Every circuit is async with this runtime: build, call and refused are awaited throughout.
// BUILD=<folder> runs the tests against another build (the mutant sweep does this). SWEEP=1 skips level 3, which compiles.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, makeChecker, cheatBuild, compileChanged, refused, bytes32, hex, hasBytes, publicPart, privatePart, scan } from '../kit.mjs';
import { sampleContractAddress } from '@midnight-ntwrk/compact-runtime';
import * as J from './goal-mirror.mjs';

const HERE = new URL('.', import.meta.url).pathname;
const BUILD = process.env.BUILD ?? `${HERE}managed/goal`;
const SOURCE = `${HERE}goal.compact`;
const SWEEP = process.env.SWEEP === '1';
const mod = await import(`${BUILD}/contract/index.js`);
const { pureCircuits: P, Phase, Result } = mod;
const ck = makeChecker(BUILD);

const GOAL = 1500n, CAP = 1000n, SEALING = 600n, PROVING = 900n, SLACK = 60n;   // two different windows, so a test notices one used for the other
const ZERO = new Uint8Array(32);
const BLANK = { nonce: ZERO, amount: 0n };
const witnesses = {
  organiserKey: ({ privateState }) => [privateState, privateState.sk ?? ZERO],
  memberKey: ({ privateState }) => [privateState, privateState.sk ?? ZERO],
  auditorKey: ({ privateState }) => [privateState, privateState.sk ?? ZERO],
  myOpening: ({ privateState }) => [privateState, privateState.opening ?? BLANK],
  openings: ({ privateState }) => [privateState, privateState.openings ?? [BLANK, BLANK, BLANK, BLANK]],
  uses: ({ privateState }) => [privateState, privateState.uses ?? [false, false, false, false]],
};
const NOBODY = {};
/** A deployment with its people. Each member holds a key and one opening: a nonce and an amount. */
async function round({ amounts = [700, 500, 400, 300], goal = GOAL, cap = CAP, address } = {}) {
  const org = { sk: bytes32() }, aud = { sk: bytes32() };
  const ms = amounts.map((a, i) => ({ sk: bytes32(), slot: BigInt(i), opening: { nonce: bytes32(), amount: BigInt(a) } }));
  const w = await makeWorld({ build: mod, witnesses, args: [P.keyId(org.sk), P.keyId(aud.sk), ms.map((m) => P.keyId(m.sk)), goal, cap, SEALING, PROVING, SLACK], ...(address ? { address } : {}) });
  return { w, org, aud, ms };
}
const sealOf = (w, m) => P.commitOf(m.opening, m.slot, w.self);
const seal = (w, m) => w.call(m, 'seal', m.slot, sealOf(w, m));
/** The auditor with what it was handed: the openings of `have` (by slot), counting the slots in `use` for proveMet. */
const auditor = (aud, ms, { have = [0, 1, 2, 3], use = have } = {}) => ({
  sk: aud.sk,
  openings: [0, 1, 2, 3].map((i) => (have.includes(i) ? ms[i].opening : BLANK)),
  uses: [0, 1, 2, 3].map((i) => use.includes(i)),
});
/** Started, and the members in `who` have sealed. */
async function sealed(o = {}, who = [0, 1, 2, 3]) {
  const r = await round(o);
  await r.w.call(r.org, 'start', r.w.now);
  for (const i of who) await seal(r.w, r.ms[i]);
  return r;
}

// The cheat build (level 2) is made once, here.
const cheat = await cheatBuild(BUILD);
const cheatOn = (w, who, circuit, ...a) => w.buildWith(new cheat.Contract(witnesses), who, circuit, ...a);

// ---------- honest ----------

// covers: SCP-07@86c5a7
test('met: every member seals, the auditor proves the goal was reached, and one bit goes public', async () => {
  const { w, aud, ms } = await sealed();
  assert.equal(w.state().result, Result.none);
  await w.call(auditor(aud, ms), 'proveMet');
  assert.equal(w.state().phase, Phase.done);
  assert.equal(w.state().result, Result.met);
  assert.equal(J.reaches(ms.map((m) => m.opening.amount), GOAL), true);
});

// covers: SCP-07@86c5a7
test('met needs only enough openings: a member who seals and then hands nothing over cannot block it', async () => {
  const { w, aud, ms } = await sealed();                       // 700 + 500 + 400 = 1600 without the fourth
  await w.call(auditor(aud, ms, { have: [0, 1, 2] }), 'proveMet');
  assert.equal(w.state().result, Result.met);
});

// covers: SCP-07@86c5a7
test('not met: with every sealed opening, the auditor proves the total is under the goal', async () => {
  const { w, aud, ms } = await sealed({ amounts: [300, 300, 300, 300] });
  assert.ok(await refused(() => w.build(auditor(aud, ms), 'proveMet'), /do not reach the goal/));
  await w.call(auditor(aud, ms), 'proveNotMet');
  assert.equal(w.state().result, Result.notMet);
  assert.equal(J.reaches(ms.map((m) => m.opening.amount), GOAL), false);
});

// covers: SCP-07@86c5a7
test('a slot nobody sealed adds nothing, to either proof, once the sealing window has closed', async () => {
  const a = await sealed({}, [0, 1, 2]);                        // 1600 from three; the fourth never seals
  a.w.wait(SLACK + SEALING);
  await a.w.call(auditor(a.aud, a.ms, { have: [0, 1, 2] }), 'proveMet');
  assert.equal(a.w.state().result, Result.met);
  for (const who of [[1, 2, 3], [0, 2, 3], [0, 1, 3]]) {          // whichever slot stays empty
    const r = await sealed({ amounts: [600, 600, 600, 600] }, who);
    r.w.wait(SLACK + SEALING);
    await r.w.call(auditor(r.aud, r.ms, { have: who }), 'proveMet');
    assert.equal(r.w.state().result, Result.met, `sealers ${who}`);
  }
  const b = await sealed({ amounts: [300, 300, 300, 1000] }, [0, 1, 2]);
  b.w.wait(SLACK + SEALING);
  const notMetNeedsOnlyTheSealed = await b.w.build(auditor(b.aud, b.ms, { have: [0, 1, 2] }), 'proveNotMet');   // no opening for the unsealed slot at all
  await b.w.call(auditor(b.aud, b.ms, { have: [0, 1, 2, 3] }), 'proveNotMet');   // handed the unsealed 1000 too: it is not anyone's amount, so it counts for nothing
  assert.equal(b.w.state().result, Result.notMet);
  await ck.passes('proveNotMet', notMetNeedsOnlyTheSealed);
});

// covers: SCP-08@038539, SCP-09@81c5fe
test('a result needs enough sealers that it says nothing about any one of them; with too few, the round can only end "unproven", whatever was sealed', async () => {
  // Three sealers and a goal of three caps: "met" would say each sealed exactly the cap. And if only "met" were barred, a
  // round ending "unproven" where "not met" was open would say the same. So both proofs are refused, for every set of amounts.
  for (const amounts of [[1000, 1000, 1000, 0], [1000, 1000, 999, 0], [0, 0, 0, 0]]) {
    const { w, aud, ms } = await sealed({ goal: 3000n, amounts }, [0, 1, 2]);
    w.wait(SLACK + SEALING);
    const a = auditor(aud, ms, { have: [0, 1, 2] });
    assert.ok(await refused(() => w.build(a, 'proveMet'), /too few members sealed/), `met, ${amounts}`);
    assert.ok(await refused(() => w.build(a, 'proveNotMet'), /too few members sealed/), `not met, ${amounts}`);
    assert.equal(await ck.refuses('proveMet', await cheatOn(w, a, 'proveMet')), 'refused');
    assert.equal(await ck.refuses('proveNotMet', await cheatOn(w, a, 'proveNotMet')), 'refused');
    w.wait(PROVING);
    await w.call(NOBODY, 'finish');
    assert.equal(w.state().result, Result.unproven);
  }
  const two = await sealed({ amounts: [1000, 500, 0, 0] }, [0, 1]);   // two sealers against a goal of 1500: a floor of 500 under each
  two.w.wait(SLACK + SEALING);
  assert.ok(await refused(() => two.w.build(auditor(two.aud, two.ms, { have: [0, 1] }), 'proveMet'), /too few members sealed/));
  assert.ok(await refused(() => two.w.build(auditor(two.aud, two.ms, { have: [0, 1] }), 'proveNotMet'), /too few members sealed/));
  const edge = await sealed({ goal: 2001n, amounts: [1000, 1000, 1, 0] }, [0, 1, 2]);     // one over two caps: "met" would say each of the three sealed at least 1
  edge.w.wait(SLACK + SEALING);
  assert.ok(await refused(() => edge.w.build(auditor(edge.aud, edge.ms, { have: [0, 1, 2] }), 'proveMet'), /too few members sealed/));
  assert.ok(await refused(() => edge.w.build(auditor(edge.aud, edge.ms, { have: [0, 1, 2] }), 'proveNotMet'), /too few members sealed/));
  const three = await sealed({ goal: 2000n, amounts: [1000, 1000, 5, 0] }, [0, 1, 2]);   // a goal of two caps: three sealers are enough
  three.w.wait(SLACK + SEALING);
  await three.w.call(auditor(three.aud, three.ms, { have: [0, 1, 2] }), 'proveMet');
  const four = await sealed({ goal: 3000n, amounts: [1000, 1000, 1000, 0] });               // all four seal: a goal of three caps is fine
  await four.w.call(auditor(four.aud, four.ms), 'proveMet');
  assert.equal(four.w.state().result, Result.met);
});

// covers: SCP-08@038539
test('silence is "unproven": anyone ends the round after the proving window, and not before', async () => {
  const { w, aud, ms } = await sealed();
  assert.ok(await refused(() => w.build(NOBODY, 'finish'), /can still prove/));
  w.wait(SLACK + SEALING + PROVING);
  await w.call(NOBODY, 'finish');
  assert.equal(w.state().result, Result.unproven);
  assert.ok(await refused(() => w.build(NOBODY, 'finish'), /nothing to finish/), 'not twice');
  assert.ok(await refused(() => w.build(auditor(aud, ms), 'proveMet'), /nothing to prove/), 'and no proof after the end');
});

// ---------- level 1: the contract's own code ----------

// covers: SCP-07@86c5a7
test('only the auditor proves, and only once', async () => {
  const { w, org, aud, ms } = await sealed();
  const stranger = { ...auditor(aud, ms), sk: bytes32() };
  assert.ok(await refused(() => w.build(stranger, 'proveMet'), /auditor only/));
  assert.ok(await refused(() => w.build(stranger, 'proveNotMet'), /auditor only/));
  assert.ok(await refused(() => w.build({ ...auditor(aud, ms), sk: org.sk }, 'proveMet'), /auditor only/), 'not the organiser either');
  await w.call(auditor(aud, ms), 'proveMet');
  assert.ok(await refused(() => w.build(auditor(aud, ms), 'proveMet'), /nothing to prove/));
  assert.ok(await refused(() => w.build(auditor(aud, ms), 'proveNotMet'), /nothing to prove/));
});

// covers: SCP-09@81c5fe
test('proving waits for sealing to close, so the moment of the proof says nothing about the last member to seal', async () => {
  const { w, aud, ms } = await sealed({}, [0, 1, 2]);           // 1600 already, and the fourth can still seal
  assert.ok(await refused(() => w.build(auditor(aud, ms, { have: [0, 1, 2] }), 'proveMet'), /members can still seal/));
  assert.ok(await refused(() => w.build(auditor(aud, ms, { have: [0, 1, 2] }), 'proveNotMet'), /members can still seal/));
  await seal(w, ms[3]);
  await w.build(auditor(aud, ms), 'proveMet');                  // all four sealed: no need to wait for the clock
  const late = await sealed({}, [0, 1, 2]);
  late.w.wait(SLACK + SEALING - 1n);                            // one second before sealing closes: still too early
  assert.ok(await refused(() => late.w.build(auditor(late.aud, late.ms, { have: [0, 1, 2] }), 'proveMet'), /members can still seal/));
  assert.ok(await refused(() => late.w.build(auditor(late.aud, late.ms, { have: [0, 1, 2] }), 'proveNotMet'), /members can still seal/));
  late.w.wait(1n);
  await late.w.build(auditor(late.aud, late.ms, { have: [0, 1, 2] }), 'proveMet');
});

// covers: SCP-08@038539
test('after the proving window nothing can be proven', async () => {
  const { w, aud, ms } = await sealed();
  w.wait(SLACK + SEALING + PROVING);
  assert.ok(await refused(() => w.build(auditor(aud, ms), 'proveMet'), /proving window has closed/));
  const n = await sealed({ amounts: [1, 1, 1, 1] });
  n.w.wait(SLACK + SEALING + PROVING);
  assert.ok(await refused(() => n.w.build(auditor(n.aud, n.ms), 'proveNotMet'), /proving window has closed/));
});

// covers: SCP-07@86c5a7
test('met: the amounts used must be the sealed ones, from sealed slots, and must reach the goal', async () => {
  const { w, aud, ms } = await sealed({ amounts: [700, 500, 200, 0] }, [0, 1, 2]);   // 1400 sealed; slot 3 never seals
  w.wait(SLACK + SEALING);
  const honest = auditor(aud, ms, { have: [0, 1, 2] });
  assert.ok(await refused(() => w.build(honest, 'proveMet'), /do not reach the goal/));
  const padded = { ...honest, openings: honest.openings.map((o, i) => (i === 2 ? { nonce: o.nonce, amount: 300n } : o)) };
  assert.ok(await refused(() => w.build(padded, 'proveMet'), /not the one sealed at its slot/), 'a bigger amount behind the same nonce');
  const invented = { ...honest, openings: [...honest.openings.slice(0, 3), { nonce: bytes32(), amount: 1000n }], uses: [true, true, true, true] };
  assert.ok(await refused(() => w.build(invented, 'proveMet'), /not the one sealed at its slot/), 'an opening for a slot nobody sealed');
  const moved = { ...honest, openings: [honest.openings[0], honest.openings[0], honest.openings[2], BLANK], uses: [true, true, true, false] };
  assert.ok(await refused(() => w.build(moved, 'proveMet'), /not the one sealed at its slot/), 'one member\'s opening counted at another slot');
  const unused = { ...honest, openings: [...honest.openings.slice(0, 3), { nonce: bytes32(), amount: 1000n }] };   // slot 3 is filled in but not used
  assert.ok(await refused(() => w.build(unused, 'proveMet'), /do not reach the goal/), 'an opening that is not used adds nothing');
});

// covers: SCP-07@86c5a7
test('one short of the goal is not met, by the contract or by the circuit', async () => {
  const { w, aud, ms } = await sealed({ amounts: [700, 500, 299, 0] });                // 1499 against a goal of 1500
  assert.ok(await refused(() => w.build(auditor(aud, ms), 'proveMet'), /do not reach the goal/));
  assert.equal(await ck.refuses('proveMet', await cheatOn(w, auditor(aud, ms), 'proveMet')), 'refused');
  await w.call(auditor(aud, ms), 'proveNotMet');
  assert.equal(w.state().result, Result.notMet);
});

// covers: SCP-07@86c5a7
test('exactly the goal is met, and is not "not met"', async () => {
  const { w, aud, ms } = await sealed({ amounts: [700, 500, 300, 0] });                // 1500, the goal
  assert.ok(await refused(() => w.build(auditor(aud, ms), 'proveNotMet'), /reach the goal/));
  await w.call(auditor(aud, ms), 'proveMet');
  assert.equal(w.state().result, Result.met);
});

// covers: SCP-08@038539
test('a proven result stands: the round cannot be ended as "unproven" over it, nor before it has started', async () => {
  const early = await round();
  assert.ok(await refused(() => early.w.build(NOBODY, 'finish'), /nothing to finish/), 'before the organiser starts');
  const { w, aud, ms } = await sealed();
  await w.call(auditor(aud, ms), 'proveMet');
  w.wait(SLACK + SEALING + PROVING);
  assert.ok(await refused(() => w.build(NOBODY, 'finish'), /nothing to finish/));
  assert.equal(w.state().result, Result.met);
});

// covers: SCP-07@86c5a7
test('not met: no sealed slot can be left out, and no amount made smaller', async () => {
  const { w, aud, ms } = await sealed({ amounts: [700, 500, 400, 300] });             // 1900: the goal is reached
  assert.ok(await refused(() => w.build(auditor(aud, ms), 'proveNotMet'), /reach the goal/));
  assert.ok(await refused(() => w.build(auditor(aud, ms, { have: [1, 2, 3] }), 'proveNotMet'), /not the one sealed at its slot/), 'the 700 left out');
  const shrunk = auditor(aud, ms);
  shrunk.openings[0] = { nonce: ms[0].opening.nonce, amount: 100n };
  assert.ok(await refused(() => w.build(shrunk, 'proveNotMet'), /not the one sealed at its slot/), 'the 700 called 100');
});

// covers: SCP-07@86c5a7
test('not met counts every slot: whichever slot holds the amount that reaches the goal, it cannot be left out or left uncounted', async () => {
  for (const big of [0, 1, 2, 3]) {
    const { w, aud, ms } = await sealed({ amounts: [0, 1, 2, 3].map((i) => (i === big ? 1000 : 300)) });   // 1900 with it, 900 without
    assert.ok(await refused(() => w.build(auditor(aud, ms), 'proveNotMet'), /reach the goal/), `slot ${big} counted`);
    assert.ok(await refused(() => w.build(auditor(aud, ms, { have: [0, 1, 2, 3].filter((i) => i !== big) }), 'proveNotMet'), /not the one sealed at its slot/), `slot ${big} left out`);
    await w.call(auditor(aud, ms), 'proveMet');
  }
});

// covers: SCP-08@038539
test('"not met" stands too: no second proof, and the round cannot be ended as "unproven" over it; nobody ends a round while the auditor can still prove', async () => {
  const { w, aud, ms } = await sealed({ amounts: [300, 300, 300, 300] });
  w.wait(SLACK + SEALING + 1n);                                // sealing has closed; the proving window is open
  assert.ok(await refused(() => w.build(NOBODY, 'finish'), /can still prove/));
  w.wait(PROVING - 2n);                                        // the last second of the proving window
  assert.ok(await refused(() => w.build(NOBODY, 'finish'), /can still prove/), 'not even in its last second');
  await w.call(auditor(aud, ms), 'proveNotMet');
  assert.equal(w.state().phase, Phase.done);
  assert.ok(await refused(() => w.build(auditor(aud, ms), 'proveNotMet'), /nothing to prove/));
  assert.ok(await refused(() => w.build(auditor(aud, ms), 'proveMet'), /nothing to prove/));
  w.wait(PROVING);
  assert.ok(await refused(() => w.build(NOBODY, 'finish'), /nothing to finish/));
  assert.equal(w.state().result, Result.notMet);
});

// covers: SCP-07@86c5a7
test('a slot is sealed by its own member, once, inside the window, with an amount no more than the cap', async () => {
  const { w, org, ms } = await round({ amounts: [700, 500, 1001, 1000] });
  assert.ok(await refused(() => w.build(ms[0], 'seal', 0n, sealOf(w, ms[0])), /sealing is not open/), 'not before the organiser starts');
  await w.call(org, 'start', w.now);
  assert.ok(await refused(() => w.build({ ...ms[1], slot: 0n }, 'seal', 0n, P.commitOf(ms[1].opening, 0n, w.self)), /belongs to another member/));
  assert.ok(await refused(() => w.build(org, 'seal', 0n, sealOf(w, ms[0])), /belongs to another member/), 'not the organiser for them');
  assert.ok(await refused(() => w.build(ms[2], 'seal', 2n, sealOf(w, ms[2])), /over the cap/), '1001 against a cap of 1000');
  await seal(w, ms[3]);                                         // exactly the cap is allowed
  assert.ok(await refused(() => w.build(ms[0], 'seal', 0n, bytes32()), /not of this opening/), 'a seal of something else');
  assert.ok(await refused(() => w.build(ms[0], 'seal', 4n, P.commitOf(ms[0].opening, 4n, w.self)), /no such slot/));
  await seal(w, ms[0]);
  assert.ok(await refused(() => w.build(ms[0], 'seal', 0n, sealOf(w, ms[0])), /already sealed/));
  w.wait(SLACK + SEALING);
  assert.ok(await refused(() => w.build(ms[1], 'seal', 1n, sealOf(w, ms[1])), /sealing has closed/));
});

// covers: SCP-07@86c5a7
test('only the organiser starts the round, once, with a time that is neither in the future nor stale', async () => {
  const { w, org, aud } = await round();
  assert.ok(await refused(() => w.build({ sk: bytes32() }, 'start', w.now), /organiser only/));
  assert.ok(await refused(() => w.build(aud, 'start', w.now), /organiser only/), 'not the auditor');
  assert.ok(await refused(() => w.build(org, 'start', w.now + 1n), /in the future/), 'one second ahead is too far');
  assert.ok(await refused(() => w.build(org, 'start', w.now - SLACK), /stale/));
  await w.call(org, 'start', w.now);
  assert.equal(w.state().sealBy, w.now + SLACK + SEALING, 'the slack is added, so a back-dated start cannot shorten the window');
  assert.equal(w.state().proveBy, w.now + SLACK + SEALING + PROVING);
  assert.ok(await refused(() => w.build(org, 'start', w.now), /already started/));
});

// covers: SCP-07@86c5a7
test('a seal and an opening are tied to their slot and to their deployment', async () => {
  const { w, ms } = await sealed({}, [0]);
  const other = await round();
  assert.notEqual(other.w.address, w.address);
  assert.notEqual(hex(P.commitOf(ms[0].opening, 0n, other.w.self)), hex(sealOf(w, ms[0])), 'the same opening seals differently on another deployment');
  assert.notEqual(hex(P.commitOf(ms[0].opening, 1n, w.self)), hex(sealOf(w, ms[0])), 'and at another slot');
});

// covers: SCP-10@5380c6
test('the deployment: windows, cap, goal and roles outside the bounds are refused', async () => {
  const deploy = ({ goal = GOAL, cap = CAP, sealing = SEALING, proving = PROVING, slack = SLACK, org = P.keyId(bytes32()), aud = P.keyId(bytes32()) } = {}) =>
    makeWorld({ build: mod, witnesses, args: [org, aud, [1, 2, 3, 4].map(() => P.keyId(bytes32())), goal, cap, sealing, proving, slack] });
  assert.ok(await refused(() => deploy({ slack: 29n }), /clock slack/));
  assert.ok(await refused(() => deploy({ slack: 301n }), /clock slack/));
  assert.ok(await refused(() => deploy({ sealing: 119n }), /sealing window/));
  assert.ok(await refused(() => deploy({ sealing: 604801n }), /sealing window/));
  assert.ok(await refused(() => deploy({ proving: 119n }), /proving window/));
  assert.ok(await refused(() => deploy({ proving: 604801n }), /proving window/));
  assert.ok(await refused(() => deploy({ cap: 0n, goal: 1n }), /cap on one amount/));
  assert.ok(await refused(() => deploy({ cap: 1000000000001n, goal: 1000000000002n }), /cap on one amount/));
  assert.equal(await refused(() => deploy({ cap: 1000000000000n, goal: 1000000000001n })), false, 'the largest cap is allowed');
  assert.ok(await refused(() => deploy({ goal: 0n }), /goal must be/));
  assert.ok(await refused(() => deploy({ goal: CAP }), /goal must be/), 'a goal no more than the cap: "not met" would put a ceiling under the cap on every amount');
  assert.ok(await refused(() => deploy({ goal: 3n * CAP + 1n }), /goal must be/), 'a goal that three members could not reach');
  assert.equal(await refused(() => deploy({ goal: 3n * CAP })), false);
  assert.equal(await refused(() => deploy({ goal: CAP + 1n })), false);
  assert.ok(await refused(() => deploy({ org: P.keyId(ZERO) }), /role can't be held by the zero key/));
  assert.ok(await refused(() => deploy({ aud: P.keyId(ZERO) }), /role can't be held by the zero key/));
  const ids = [1, 2, 3, 4].map(() => P.keyId(bytes32()));
  const withMembers = (m) => makeWorld({ build: mod, witnesses, args: [P.keyId(bytes32()), P.keyId(bytes32()), m, GOAL, CAP, SEALING, PROVING, SLACK] });
  for (const i of [0, 1, 2, 3]) assert.ok(await refused(() => withMembers(ids.map((id, j) => (j === i ? P.keyId(ZERO) : id))), /member can't be the zero key/), `slot ${i}`);
  for (const [i, j] of [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]]) assert.ok(await refused(() => withMembers(ids.map((id, k) => (k === j ? ids[i] : id))), /same member/), `slots ${i} and ${j}`);
  assert.equal(await refused(() => deploy({ slack: 30n, sealing: 120n, proving: 120n, cap: 1n, goal: 3n })), false);
});

// The chain does not run the constructor: a deployment carries its starting state, with no proof of how it was made. So a
// deployer who edits their client deploys what they like. `start` checks the deployment again, in a proof, before anyone seals.
// covers: SCP-10@5380c6
test('a deployment made around the constructor\'s checks cannot start: the real start refuses it, and so does the circuit', async () => {
  const real = () => new mod.Contract(witnesses);
  const org = { sk: bytes32() };
  const ids = [1, 2, 3, 4].map(() => P.keyId(bytes32()));
  const bad = ({ goal = GOAL, cap = CAP, sealing = SEALING, proving = PROVING, slack = SLACK, o = P.keyId(org.sk), aud = P.keyId(bytes32()), m = ids } = {}) =>
    makeWorld({ build: cheat, witnesses, args: [o, aud, m, goal, cap, sealing, proving, slack] });   // the constructor with its asserts taken out
  const cases = [
    [{ goal: 4n * CAP }, org, /goal must be/],                    // "met" would say everyone sealed exactly the cap
    [{ goal: CAP }, org, /goal must be/],
    [{ cap: 0n, goal: 0n }, org, /cap on one amount/],
    [{ slack: 1n }, org, /clock slack/],
    [{ sealing: 1n }, org, /sealing window/],
    [{ proving: 1n }, org, /proving window/],
    [{ aud: P.keyId(ZERO) }, org, /role can't be held by the zero key/],
    [{ o: P.keyId(ZERO) }, { sk: ZERO }, /role can't be held by the zero key/],   // anyone could "be" the organiser
    [{ m: [P.keyId(ZERO), ...ids.slice(1)] }, org, /member can't be the zero key/],
    [{ m: [ids[0], ids[0], ids[2], ids[3]] }, org, /same member/],
  ];
  for (const [args, who, why] of cases) {
    const w = await bad(args);
    assert.ok(await refused(() => w.buildWith(real(), who, 'start', w.now), why), String(why));
    assert.equal(await ck.refuses('start', await cheatOn(w, who, 'start', w.now)), 'refused', String(why));
  }
  const fine = await bad();                                        // the control: an in-bounds deployment made the same way starts
  await ck.passes('start', await fine.buildWith(real(), org, 'start', fine.now));
});

// covers: SCP-10@5380c6
test('a deployment that starts with seals, a count or a result already in it cannot start', { timeout: 120_000 }, async () => {
  // A changed constructor stands for a starting state written by hand. It is compiled from the real source, so this runs in the sweep too.
  const org = { sk: bytes32() };
  const args = [P.keyId(org.sk), P.keyId(bytes32()), [1, 2, 3, 4].map(() => P.keyId(bytes32())), GOAL, CAP, SEALING, PROVING, SLACK];
  const first = '  holders.insert(0, disclose(members[0]));';
  const cases = [
    ['  sealedCount.increment(1);\n' + first, /starts with seals in it/],        // one is enough
    ...[0, 1, 2, 3].map((i) => [`  commits.insert(${i}, pad(32, "planted"));\n` + first, /starts with seals in it/]),
    ...['met', 'notMet', 'unproven'].map((r) => [`  result = Result.${r};\n` + first, /starts with a result in it/]),
    ['', /a slot has no member/],
  ];
  for (const [to, why] of cases) {
    const planted = (await compileChanged(SOURCE, first, to)).module;
    const w = await makeWorld({ build: planted, witnesses, args });
    assert.ok(await refused(() => w.buildWith(new mod.Contract(witnesses), org, 'start', w.now), why), `${to.split('\n')[0].trim()} ${why}`);
  }
});

// covers: SCP-10@5380c6
test('a starting state that says the round is already under way skips start, so sealing and proving check the deployment themselves', { timeout: 120_000 }, async () => {
  const real = () => new mod.Contract(witnesses);
  const T0 = 1_900_000_000n, SEAL_BY = T0 + SLACK + SEALING, PROVE_BY = SEAL_BY + PROVING;
  const setup = '  checkSetup(disclose(organiserId), disclose(auditorId), disclose(members), disclose(target), disclose(cap), disclose(sealing), disclose(proving), disclose(slack));';
  const under = (more = '', proveBy = PROVE_BY) => `  phase = Phase.sealing; sealBy = ${SEAL_BY}; proveBy = ${proveBy};\n${more}`;
  const people = (amounts = [700, 500, 400, 300]) => { const aud = { sk: bytes32() }; const ms = amounts.map((a, i) => ({ sk: bytes32(), slot: BigInt(i), opening: { nonce: bytes32(), amount: BigInt(a) } })); return { aud, ms }; };
  // `first`: what goes in as the constructor's first argument. The planted-seal case below passes a seal there for its changed constructor to plant.
  const world = async (ctor, { goal = GOAL, cap = CAP, first = () => P.keyId(bytes32()), amounts } = {}) => {
    const { aud, ms } = people(amounts);
    const address = sampleContractAddress();
    const w = await makeWorld({ build: (await compileChanged(SOURCE, setup, ctor)).module, witnesses, time: T0, address, args: [first(ms, new Uint8Array(Buffer.from(address, 'hex'))), P.keyId(aud.sk), ms.map((m) => P.keyId(m.sk)), goal, cap, SEALING, PROVING, SLACK] });
    return { w, aud, ms };
  };
  const sealWith = (w, c, m) => w.buildWith(c, m, 'seal', m.slot, sealOf(w, m));

  // A goal under the cap, which the constructor would have refused: "not met" would say every amount is under half the cap.
  const a = await world(under(), { goal: 500n });
  assert.ok(await refused(() => sealWith(a.w, real(), a.ms[0]), /goal must be/), 'a member\'s own client refuses to seal there');
  assert.equal(await ck.refuses('seal', await sealWith(a.w, new cheat.Contract(witnesses), a.ms[0])), 'refused');
  a.w.wait(SLACK + SEALING);
  assert.ok(await refused(() => a.w.buildWith(real(), auditor(a.aud, a.ms, { have: [] }), 'proveNotMet'), /goal must be/));
  assert.ok(await refused(() => a.w.buildWith(real(), auditor(a.aud, a.ms, { have: [] }), 'proveMet'), /goal must be/));
  a.w.wait(PROVING);
  assert.ok(await refused(() => a.w.buildWith(real(), NOBODY, 'finish'), /goal must be/), 'nor can it be finished: a deployment out of bounds gets no result at all');

  // In bounds, but a seal of exactly the goal, 1500 against a cap of 1000, is already at slot 0. It could reach the goal alone.
  const big = { nonce: bytes32(), amount: GOAL };
  const b = await world(setup + '\n' + under('  commits.insert(0, disclose(organiserId));\n  sealedCount.increment(1);\n'), { first: (_ms, self) => P.commitOf(big, 0n, self) });
  b.ms[0].opening = big;
  assert.equal(hex(b.w.state().commits.lookup(0n)), hex(sealOf(b.w, b.ms[0])), 'the planted seal is the one the test can open');
  for (const m of b.ms.slice(1)) assert.equal(b.w.land(await sealWith(b.w, real(), m)), true);
  const lone = auditor(b.aud, b.ms, { have: [0] });
  assert.ok(await refused(() => b.w.buildWith(real(), lone, 'proveMet'), /over the cap/));
  assert.equal(await ck.refuses('proveMet', await cheatOn(b.w, lone, 'proveMet')), 'refused');
  assert.ok(await refused(() => b.w.buildWith(real(), auditor(b.aud, b.ms), 'proveNotMet'), /a sealed amount is over the cap/), 'nor can it be counted towards "not met"');
  assert.ok(await refused(() => b.w.buildWith(real(), auditor(b.aud, b.ms, { have: [1, 2, 3] }), 'proveMet'), /do not reach the goal/), 'the three real seals are 1200');
  // The same with a planted seal one over the cap and a total under the goal: it can't be counted towards "not met" either.
  const over = { nonce: bytes32(), amount: CAP + 1n };
  const b2 = await world(setup + '\n' + under('  commits.insert(0, disclose(organiserId));\n  sealedCount.increment(1);\n'), { first: (_ms, self) => P.commitOf(over, 0n, self), amounts: [0, 100, 100, 100] });
  b2.ms[0].opening = over;
  for (const m of b2.ms.slice(1)) assert.equal(b2.w.land(await sealWith(b2.w, real(), m)), true);
  assert.ok(await refused(() => b2.w.buildWith(real(), auditor(b2.aud, b2.ms), 'proveNotMet'), /a sealed amount is over the cap/), '1301 in all, with 1001 at one slot');
  assert.equal(await ck.refuses('proveNotMet', await cheatOn(b2.w, auditor(b2.aud, b2.ms), 'proveNotMet')), 'refused');

  // Deadlines that start could not have set together: a proving deadline too early, and one that never comes.
  for (const proveBy of [SEAL_BY, PROVE_BY + 1_000_000n]) {
    const c = await world(setup + '\n' + under('', proveBy));
    assert.ok(await refused(() => sealWith(c.w, real(), c.ms[0]), /deadlines on the ledger don't fit/), `seal, proveBy ${proveBy}`);
    assert.equal(await ck.refuses('seal', await sealWith(c.w, new cheat.Contract(witnesses), c.ms[0])), 'refused');
    c.w.wait(SLACK + SEALING);
    for (const proof of ['proveMet', 'proveNotMet']) assert.ok(await refused(() => c.w.buildWith(real(), auditor(c.aud, c.ms, { have: [] }), proof), /deadlines on the ledger don't fit/), `${proof}, proveBy ${proveBy}`);
  }

  // A seal count that is not the number of seals: one real seal would make it look as if all four had sealed.
  const d = await world(setup + '\n' + under('  sealedCount.increment(3);\n'));
  assert.equal(d.w.land(await sealWith(d.w, real(), d.ms[0])), true);
  assert.ok(await refused(() => d.w.buildWith(real(), auditor(d.aud, d.ms, { have: [0] }), 'proveNotMet'), /doesn't match the seals/));
  assert.equal(await ck.refuses('proveNotMet', await cheatOn(d.w, auditor(d.aud, d.ms, { have: [0] }), 'proveNotMet')), 'refused');

  // A round under way that already shows a result: refused before anyone seals into it.
  const e = await world(setup + '\n' + under('  result = Result.met;\n'));
  assert.ok(await refused(() => sealWith(e.w, real(), e.ms[0]), /already has a result/));
  assert.equal(await ck.refuses('seal', await sealWith(e.w, new cheat.Contract(witnesses), e.ms[0])), 'refused');
  // Deadlines that fit together but lie further ahead than any start could have set: sealing would never close.
  const far = SEAL_BY + 1_000_000n;
  const f = await world(setup + `\n  phase = Phase.sealing; sealBy = ${far}; proveBy = ${far + PROVING};\n`);
  assert.ok(await refused(() => sealWith(f.w, real(), f.ms[0]), /later than any start could have set/));
  assert.equal(await ck.refuses('seal', await sealWith(f.w, new cheat.Contract(witnesses), f.ms[0])), 'refused');
  // The edge: the latest deadlines a start landed at T0 could set seal; one second later is refused.
  const edge = await world(setup + `\n  phase = Phase.sealing; sealBy = ${SEAL_BY}; proveBy = ${PROVE_BY};\n`);
  assert.equal(edge.w.land(await sealWith(edge.w, real(), edge.ms[0])), true, 'sealBy = T0 + clockSlack + sealSecs: as a start at T0 would set it');
  const late = await world(setup + `\n  phase = Phase.sealing; sealBy = ${SEAL_BY + 1n}; proveBy = ${PROVE_BY + 1n};\n`);
  assert.ok(await refused(() => sealWith(late.w, real(), late.ms[0]), /later than any start could have set/), 'one second past it');
  // outcome: a planted round with deadlines no start could have set reads as not started, so nothing waiting on "not started" is held by it.
  assert.equal((await f.w.buildWith(real(), NOBODY, 'outcome')).result.started, false, 'deadlines too far ahead');
  assert.equal((await edge.w.buildWith(real(), NOBODY, 'outcome')).result.started, true, 'the edge reads as started');
  const unfit = await world(setup + `\n  phase = Phase.sealing; sealBy = ${SEAL_BY}; proveBy = ${PROVE_BY + 1n};\n`);
  assert.equal((await unfit.w.buildWith(real(), NOBODY, 'outcome')).result.started, false, 'deadlines that do not fit together');
  assert.equal((await late.w.buildWith(real(), NOBODY, 'outcome')).result.started, false, 'one second later than any start could set');
  const low = await world(setup + `\n  phase = Phase.sealing; sealBy = 100; proveBy = ${100n + PROVING};\n`);
  assert.equal((await low.w.buildWith(real(), NOBODY, 'outcome')).result.started, false, 'a sealBy below the windows themselves');
  assert.ok(await refused(() => sealWith(low.w, real(), low.ms[0]), /later than any start could have set/), 'and seal refuses it for that reason, not for an arithmetic fault');
  const waiting = await world(setup + `\n  sealBy = ${SEAL_BY}; proveBy = ${PROVE_BY};\n`);   // still "waiting", with deadlines that fit
  assert.equal((await waiting.w.buildWith(real(), NOBODY, 'outcome')).result.started, false, 'a round still waiting reads as not started, whatever its deadlines say (review 6, H2)');
});

// covers: SCP-11@173e8b
test('what no circuit can stop: a starting state that already says "done, met". Only the missing proof transaction shows it', { timeout: 120_000 }, async () => {
  const first = '  holders.insert(0, disclose(members[0]));';
  const planted = (await compileChanged(SOURCE, first, '  phase = Phase.done; result = Result.met;\n' + first)).module;
  const org = { sk: bytes32() }, aud = { sk: bytes32() };
  const w = await makeWorld({ build: planted, witnesses, args: [P.keyId(org.sk), P.keyId(aud.sk), [1, 2, 3, 4].map(() => P.keyId(bytes32())), GOAL, CAP, SEALING, PROVING, SLACK] });
  assert.equal(w.state().result, Result.met, 'the ledger says met, and nothing was ever proven');
  const real = new mod.Contract(witnesses);
  assert.ok(await refused(() => w.buildWith(real, org, 'start', w.now), /already started/));
  assert.ok(await refused(() => w.buildWith(real, { sk: aud.sk }, 'proveMet'), /nothing to prove/));
  assert.ok(await refused(() => w.buildWith(real, NOBODY, 'finish'), /nothing to finish/));
  const v = (await w.buildWith(real, NOBODY, 'outcome')).result;
  assert.equal(v.result, Result.met, 'and outcome passes it on: a contract that reads this verdict is paid out by a planted one');
});

// ---------- outcome: the verdict other contracts read ----------

// covers: SCP-11@173e8b
test('outcome: "none" until the round is done, then the result, always with the goal it was about and whether the round has started', async () => {
  const look = async (w) => (await w.call(NOBODY, 'outcome')).result;
  const a = await round();
  assert.deepEqual(await look(a.w), { result: Result.none, goal: GOAL, started: false }, 'deployed');
  await a.w.call(a.org, 'start', a.w.now);
  for (const m of a.ms.slice(0, 3)) await seal(a.w, m);
  assert.deepEqual(await look(a.w), { result: Result.none, goal: GOAL, started: true }, 'sealing');
  await seal(a.w, a.ms[3]);
  await a.w.call(auditor(a.aud, a.ms), 'proveMet');
  assert.deepEqual(await look(a.w), { result: Result.met, goal: GOAL, started: true }, 'met');
  const b = await sealed({ amounts: [1, 2, 3, 4] });
  await b.w.call(auditor(b.aud, b.ms), 'proveNotMet');
  assert.deepEqual(await look(b.w), { result: Result.notMet, goal: GOAL, started: true }, 'not met');
  const c = await sealed({ goal: 2000n });
  c.w.wait(SLACK + SEALING + PROVING);
  await c.w.call(NOBODY, 'finish');
  assert.deepEqual(await look(c.w), { result: Result.unproven, goal: 2000n, started: true }, 'unproven, and the goal is this deployment\'s');
  assert.equal(a.w.state().result, Result.met, 'reading changes nothing');
});

// covers: SCP-10@5380c6, SCP-11@173e8b
test('outcome gives no verdict from a starting state that could not be real: a result with no round, "done" with no result, bounds out of range', { timeout: 120_000 }, async () => {
  const real = new mod.Contract(witnesses);
  const first = '  holders.insert(0, disclose(members[0]));';
  const setup = '  checkSetup(disclose(organiserId), disclose(auditorId), disclose(members), disclose(target), disclose(cap), disclose(sealing), disclose(proving), disclose(slack));';
  const cases = [
    [first, `  result = Result.met;\n${first}`, GOAL, /don't agree/],
    [first, `  phase = Phase.done;\n${first}`, GOAL, /don't agree/],
    [setup, '', 500n, /goal must be/],
  ];
  for (const [from, to, goal, why] of cases) {
    const planted = (await compileChanged(SOURCE, from, to)).module;
    const w = await makeWorld({ build: planted, witnesses, args: [P.keyId(bytes32()), P.keyId(bytes32()), [1, 2, 3, 4].map(() => P.keyId(bytes32())), goal, CAP, SEALING, PROVING, SLACK] });
    assert.ok(await refused(() => w.buildWith(real, NOBODY, 'outcome'), why), String(why));
    assert.equal(await ck.refuses('outcome', await cheatOn(w, NOBODY, 'outcome')), 'refused', `the checker too: ${why}`);
  }
});

// ---------- the same block, and late landings ----------

// covers: SCP-01@1999ee
test('same block: four seals built against the same state never conflict in what they read, but only the first fits the budget it declared; the others are rebuilt', async () => {
  const { w, org, ms } = await round();
  await w.call(org, 'start', w.now);
  const built = await Promise.all(ms.map((m) => w.build(m, 'seal', m.slot, sealOf(w, m))));
  assert.equal(w.land(built[2]), true, 'the first to land applies');
  // Each later one now writes into a state the first changed (a slot filled, the count up by one), which costs more than the
  // ledger's 20% margin on what it measured when built. The chain refuses it for that, not for anything it read.
  for (const i of [0, 3, 1]) { assert.equal(w.land(built[i]), false, `seal ${i}`); assert.match(w.lastLandError, /gas budget/); }
  assert.equal(w.land(await w.build(ms[0], 'seal', 0n, sealOf(w, ms[0]))), true, 'rebuilt on the state now, it lands');
  // With the budget taken out of it, the other two still apply: nothing they read was changed. That is what the Counter buys.
  for (const i of [3, 1]) assert.equal(w.land(built[i], { wide: true }), true, `seal ${i}, reads only`);
  assert.equal(w.state().sealedCount, 4n);
});

// covers: SCP-01@1999ee, SCP-08@038539
test('a seal built in time but landing after sealing closed does not land; nor does a proof landing after its window', async () => {
  const { w, aud, ms } = await sealed({}, [0, 1, 2]);
  w.wait(SLACK + SEALING - 1n);
  const slow = await w.build(ms[3], 'seal', 3n, sealOf(w, ms[3]));
  w.wait(1n);
  assert.equal(w.land(slow), false);
  assert.equal(w.state().commits.member(3n), false);
  const proof = await w.build(auditor(aud, ms, { have: [0, 1, 2] }), 'proveMet');
  w.wait(PROVING);
  assert.equal(w.land(proof), false);
  assert.equal(w.state().result, Result.none);
});

// covers: SCP-01@1999ee
test('two endings built at once: one lands, the other is stale', async () => {
  const { w, aud, ms } = await sealed();
  const a = await w.build(auditor(aud, ms), 'proveMet'), b = await w.build(auditor(aud, ms, { have: [0, 1, 2] }), 'proveMet');
  assert.equal(w.land(a), true);
  assert.equal(w.land(b), false, 'it read the phase, which the first changed');
});

// ---------- privacy and the plain-JavaScript mirror ----------

// covers: SCP-09@81c5fe
test('an amount stays private: a seal and a proof show the chain no nonce, and the ledger holds no amount', async () => {
  const { w, org, aud, ms } = await round();
  await w.call(org, 'start', w.now);
  const s = await w.build(ms[0], 'seal', 0n, sealOf(w, ms[0]));
  assert.equal(hasBytes(publicPart(s), ms[0].opening.nonce), false, 'not in what the chain sees of a seal');
  assert.equal(hasBytes(privatePart(s), ms[0].opening.nonce), true, 'the same scan finds it in the private part, so the scan works');
  w.land(s);
  for (const m of ms.slice(1)) await seal(w, m);
  const p = await w.build(auditor(aud, ms), 'proveMet');
  for (const m of ms) {
    assert.equal(hasBytes(publicPart(p), m.opening.nonce), false, 'not in what the chain sees of the proof');
    assert.equal(hasBytes(privatePart(p), m.opening.nonce), true);
  }
  w.land(p);
  const L = w.state();
  for (const m of ms) assert.equal(hasBytes(scan([...L.commits, ...L.holders, L.goal, L.maxEach, L.result]), m.opening.nonce), false);
});

// covers: SCP-09@81c5fe
test('the amounts change nothing the chain sees but the seals themselves: two rounds with the same keys, nonces and address and different amounts', async () => {
  const org = { sk: bytes32() }, aud = { sk: bytes32() }, sks = [0, 1, 2, 3].map(() => bytes32());
  const address = sampleContractAddress();
  const self = new Uint8Array(Buffer.from(address, 'hex'));
  // A seal's stored size, and so the declared compute time, depends on how many zero bytes it ends in (a public fact about
  // the seal, not about the amount). Draw nonces until no seal in either round ends in one, so the budgets can be compared.
  const pairs = [[[700, 500, 400, 300], [1000, 0, 999, 1]], [[300, 300, 300, 300], [0, 1, 499, 999]]];
  let nonces;
  do nonces = [0, 1, 2, 3].map(() => bytes32());
  while (pairs.flat(2).length && pairs.some((pair) => pair.some((amounts) => amounts.some((a, i) => P.commitOf({ nonce: nonces[i], amount: BigInt(a) }, BigInt(i), self).at(-1) === 0))));
  const run = async (amounts) => {
    const w = await makeWorld({ build: mod, witnesses, address, args: [P.keyId(org.sk), P.keyId(aud.sk), sks.map((k) => P.keyId(k)), GOAL, CAP, SEALING, PROVING, SLACK] });
    await w.call(org, 'start', w.now);
    const ms = amounts.map((a, i) => ({ sk: sks[i], slot: BigInt(i), opening: { nonce: nonces[i], amount: BigInt(a) } }));
    const seals = [];
    for (const m of ms) seals.push(await w.call(m, 'seal', m.slot, sealOf(w, m)));
    return { w, ms, seals, commits: ms.map((m) => sealOf(w, m)), a: { sk: aud.sk, openings: ms.map((m) => m.opening), uses: [true, true, true, true] } };
  };
  // A seal that ends in zero bytes shows up without them (the runtime's encoding drops them; see hasBytes), so mask the hex
  // with its trailing zero bytes taken off.
  const trimmed = (c) => { let n = c.length; while (n > 0 && c[n - 1] === 0) n--; return hex(c.subarray(0, n)); };
  const masked = (text, commits) => commits.reduce((t, c) => t.split(trimmed(c)).join('<seal>'), text);
  const ledgerOf = (w) => { const L = w.state(); return scan([L.phase, L.result, L.sealBy, L.proveBy, L.sealedCount, L.goal, L.maxEach, [...L.holders]]); };
  for (const [[x, y], proof] of pairs.map((pair, i) => [pair, i === 0 ? 'proveMet' : 'proveNotMet'])) {
    const A = await run(x), B = await run(y);
    for (let i = 0; i < 4; i++) assert.equal(masked(publicPart(A.seals[i]), A.commits), masked(publicPart(B.seals[i]), B.commits), `seal ${i}`);
    const pa = await A.w.call(A.a, proof), pb = await B.w.call(B.a, proof);
    assert.equal(masked(publicPart(pa), A.commits), masked(publicPart(pb), B.commits), proof);
    assert.equal(ledgerOf(A.w), ledgerOf(B.w), `the ledger after ${proof}, seals aside`);
    assert.deepEqual(pa.gas, pb.gas, `${proof}: the budget it declares is the same too`);
    assert.notEqual(privatePart(pa), privatePart(pb), 'the private parts differ, so the comparison means something');
  }
});

// covers: SCP-09@81c5fe
test('which slots a "met" proof used is private: proofs over different slots look the same to the chain', async () => {
  const { w, aud, ms } = await sealed({ amounts: [700, 500, 400, 600] });
  const all = await w.build(auditor(aud, ms), 'proveMet');
  const firstThree = await w.build(auditor(aud, ms, { have: [0, 1, 2] }), 'proveMet');       // 1600
  const lastThree = await w.build(auditor(aud, ms, { have: [1, 2, 3] }), 'proveMet');        // 1500
  const noSlot1 = await w.build(auditor(aud, ms, { have: [0, 2, 3] }), 'proveMet');          // 1700
  const noSlot2 = await w.build(auditor(aud, ms, { have: [0, 1, 3] }), 'proveMet');          // 1800
  for (const p of [firstThree, lastThree, noSlot1, noSlot2]) assert.equal(publicPart(p), publicPart(all));
  assert.notEqual(privatePart(firstThree), privatePart(lastThree), 'the private parts differ, so the comparison means something');
});

test('plain JavaScript matches the circuits, bit for bit', async () => {
  const { w, ms } = await round();
  for (let i = 0; i < 200; i++) {
    const big = (BigInt.asUintN(64, BigInt(`0x${hex(bytes32()).slice(0, 16)}`)));
    const o = { nonce: bytes32(), amount: i % 4 === 0 ? BigInt(i) : big };   // small amounts and the whole 64-bit range
    const self = bytes32(), slot = BigInt(i % 4);
    assert.equal(hex(J.commitOf(o, slot, self)), hex(P.commitOf(o, slot, self)));
    const sk = bytes32();
    assert.equal(hex(J.keyId(sk)), hex(P.keyId(sk)));
  }
  assert.equal(hex(J.commitOf(ms[2].opening, 2n, w.self)), hex(sealOf(w, ms[2])), 'with the deployment address as kernel.self() gives it');
});

// ---------- level 2: a cheat's own client code, through the circuit checker ----------

// covers: SCP-02@74e967
test('checker: first, honest transactions pass, through the cheat\'s code too, so the refusals below mean something', async () => {
  const { w, org, aud, ms } = await round();
  await ck.passes('start', await cheatOn(w, org, 'start', w.now));
  await w.call(org, 'start', w.now);
  await ck.passes('seal', await cheatOn(w, ms[0], 'seal', 0n, sealOf(w, ms[0])));
  for (const m of ms) await seal(w, m);
  await ck.passes('proveMet', await cheatOn(w, auditor(aud, ms), 'proveMet'));
  await ck.passes('proveMet', await cheatOn(w, auditor(aud, ms, { have: [0, 1, 2] }), 'proveMet'));
  const n = await sealed({ amounts: [300, 300, 300, 300] });
  await ck.passes('proveNotMet', await cheatOn(n.w, auditor(n.aud, n.ms), 'proveNotMet'));
});

// covers: SCP-07@86c5a7, SCP-02@74e967
test('checker: "met" is refused when the sealed amounts do not reach the goal, however the auditor fills in the openings', async () => {
  const { w, aud, ms } = await sealed({ amounts: [700, 500, 200, 0] });               // 1400
  const honest = auditor(aud, ms);
  assert.equal(await ck.refuses('proveMet', await cheatOn(w, honest, 'proveMet')), 'refused');
  const padded = { ...honest, openings: honest.openings.map((o, i) => (i === 2 ? { nonce: o.nonce, amount: 300n } : o)) };
  assert.equal(await ck.refuses('proveMet', await cheatOn(w, padded, 'proveMet')), 'refused');
  const invented = { ...honest, openings: [{ nonce: bytes32(), amount: 1000n }, ...honest.openings.slice(1)] };
  assert.equal(await ck.refuses('proveMet', await cheatOn(w, invented, 'proveMet')), 'refused');
});

// covers: SCP-07@86c5a7, SCP-02@74e967
test('checker: "not met" is refused when the total reaches the goal, with a slot left out or an amount made smaller', async () => {
  const { w, aud, ms } = await sealed();                                               // 1900
  assert.equal(await ck.refuses('proveNotMet', await cheatOn(w, auditor(aud, ms), 'proveNotMet')), 'refused');
  assert.equal(await ck.refuses('proveNotMet', await cheatOn(w, auditor(aud, ms, { have: [1, 2, 3] }), 'proveNotMet')), 'refused');
  const shrunk = auditor(aud, ms);
  shrunk.openings[0] = { nonce: ms[0].opening.nonce, amount: 100n };
  assert.equal(await ck.refuses('proveNotMet', await cheatOn(w, shrunk, 'proveNotMet')), 'refused');
});

// covers: SCP-07@86c5a7, SCP-08@038539
test('checker: proving without the auditor\'s key, before sealing has closed, or after the window: all refused', async () => {
  const { w, aud, ms } = await sealed({}, [0, 1, 2]);
  assert.equal(await ck.refuses('proveMet', await cheatOn(w, auditor(aud, ms, { have: [0, 1, 2] }), 'proveMet')), 'refused', 'members can still seal');
  await seal(w, ms[3]);
  assert.equal(await ck.refuses('proveMet', await cheatOn(w, { ...auditor(aud, ms), sk: bytes32() }, 'proveMet')), 'refused', 'another key');
  assert.equal(await ck.refuses('finish', await cheatOn(w, NOBODY, 'finish')), 'refused', 'the auditor can still prove');
  w.wait(SLACK + SEALING + PROVING);
  assert.equal(await ck.refuses('proveMet', await cheatOn(w, auditor(aud, ms), 'proveMet')), 'refused', 'too late');
  await ck.passes('finish', await cheatOn(w, NOBODY, 'finish'));
});

// covers: SCP-07@86c5a7
test('checker: a seal over the cap, by another member, or of another opening: all refused', async () => {
  const { w, org, ms } = await round({ amounts: [700, 500, 1001, 300] });
  await w.call(org, 'start', w.now);
  assert.equal(await ck.refuses('seal', await cheatOn(w, ms[2], 'seal', 2n, sealOf(w, ms[2]))), 'refused', 'over the cap');
  assert.equal(await ck.refuses('seal', await cheatOn(w, { ...ms[1], slot: 0n }, 'seal', 0n, P.commitOf(ms[1].opening, 0n, w.self))), 'refused', 'another member\'s slot');
  assert.equal(await ck.refuses('seal', await cheatOn(w, ms[0], 'seal', 0n, bytes32())), 'refused', 'a seal of something else');
  await seal(w, ms[0]);
  assert.equal(await ck.refuses('seal', await cheatOn(w, ms[0], 'seal', 0n, sealOf(w, ms[0]))), 'refused', 'twice');
  assert.equal(await ck.refuses('start', await cheatOn(w, { sk: bytes32() }, 'start', w.now)), 'refused', 'not the organiser');
});

// covers: SCP-02@74e967
test('every circuit took the check on a real path', async () => {
  const runs = [];
  const run = async (w, who, c, ...x) => { const r = await w.call(who, c, ...x); runs.push([c, r]); };
  const a = await round();
  await run(a.w, a.org, 'start', a.w.now);
  for (const m of a.ms) await run(a.w, m, 'seal', m.slot, sealOf(a.w, m));
  await run(a.w, auditor(a.aud, a.ms), 'proveMet');
  const b = await sealed({ amounts: [1, 2, 3, 4] });
  await run(b.w, auditor(b.aud, b.ms), 'proveNotMet');
  const c = await sealed();
  c.w.wait(SLACK + SEALING + PROVING);
  await run(c.w, NOBODY, 'finish');
  for (const x of [a, b, c]) await run(x.w, NOBODY, 'outcome');
  await run((await round()).w, NOBODY, 'outcome');
  for (const [c2, r] of runs) await ck.passes(c2, r);
  assert.deepEqual([...new Set(runs.map(([c2]) => c2))].sort(), Object.keys(new mod.Contract(witnesses).impureCircuits).sort(), 'every exported circuit ran');
});

// ---------- level 3: an auditor or a member running their own circuit ----------
// Each change is compiled for real. What it builds is checked against the real circuit's ZKIR, which is all the chain has.
// The first and last changes keep their ledger read (`goal >= 0`, `maxEach >= 0`) so the changed circuit's transaction has the
// real one's shape and the checker answers no. With the assert simply deleted, the read goes too, and the checker stops on the
// transaction instead ('crashed'), which shows less. tally.test.mjs keeps one such case on purpose.

const CHANGED = {
  'met without reaching the goal': ['assert(sum >= goal, "the amounts used do not reach the goal");', 'assert(goal >= 0, "the amounts used do not reach the goal");'],
  'an opening is not checked against its seal': ['assert(!use || (c != default<Bytes<32>> && commitOf(o, slot, self) == c), "an opening used is not the one sealed at its slot");', ''],
  'not met counts nothing': ['return there ? o.amount : 0;', 'return 0;'],
  'no cap on an amount': ['assert(o.amount <= maxEach, "the amount is over the cap");', 'assert(maxEach >= 0, "the amount is over the cap");'],
};
// 'refused': the checker said no. 'crashed': the changed circuit's transaction doesn't have the real circuit's shape, and the checker stopped on it.
const EXPECT_HOW = { 'met without reaching the goal': 'refused', 'an opening is not checked against its seal': 'refused', 'not met counts nothing': 'refused', 'no cap on an amount': 'refused' };
// covers: SCP-02@74e967
test('changed circuit, control: a changed build still passes the real checker where it changed nothing', { skip: SWEEP && 'compiles', timeout: 120_000 }, async () => {
  const evil = (await compileChanged(SOURCE, ...CHANGED['met without reaching the goal'])).module;
  const { w, org, ms } = await round();
  const on = (who, c, ...x) => w.buildWith(new evil.Contract(witnesses), who, c, ...x);
  await ck.passes('start', await on(org, 'start', w.now));
  await w.call(org, 'start', w.now);
  await ck.passes('seal', await on(ms[0], 'seal', 0n, sealOf(w, ms[0])));
});
for (const [name, [from, to]] of Object.entries(CHANGED)) {
  // covers: SCP-07@86c5a7
  test(`changed circuit: ${name}`, { skip: SWEEP && 'the sweep runs the other levels against each mutant', timeout: 120_000 }, async () => {
    const evil = (await compileChanged(SOURCE, from, to)).module;
    let how;
    if (name === 'met without reaching the goal') {
      const { w, aud, ms } = await sealed({ amounts: [1, 1, 1, 1] });
      how = await ck.refuses('proveMet', await w.buildWith(new evil.Contract(witnesses), auditor(aud, ms), 'proveMet'));
    }
    if (name === 'an opening is not checked against its seal') {
      const { w, aud, ms } = await sealed({ amounts: [1, 1, 1, 1] });
      const lie = { ...auditor(aud, ms), openings: ms.map(() => ({ nonce: bytes32(), amount: 1000n })) };
      how = await ck.refuses('proveMet', await w.buildWith(new evil.Contract(witnesses), lie, 'proveMet'));
    }
    if (name === 'not met counts nothing') {
      const { w, aud, ms } = await sealed();                    // 1900: the goal is reached
      how = await ck.refuses('proveNotMet', await w.buildWith(new evil.Contract(witnesses), auditor(aud, ms), 'proveNotMet'));
    }
    if (name === 'no cap on an amount') {
      const { w, org, ms } = await round({ amounts: [5000, 1, 1, 1] });
      await w.call(org, 'start', w.now);
      how = await ck.refuses('seal', await w.buildWith(new evil.Contract(witnesses), ms[0], 'seal', 0n, sealOf(w, ms[0])));
    }
    assert.equal(how, EXPECT_HOW[name], `the checker ${how} it`);
  });
}
