// Held-out tests for the goal example (SCP-07 … SCP-11), written from README, references/goal.md and index.d.ts only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refused, makeChecker, cheatBuild, compileChanged, makeWorld, bytes32, hex, hasBytes, publicPart, privatePart } from '../scripts/kit/kit.mjs';
import { G, GOAL_BUILD, GOAL_SOURCE, goalWitnesses, goalRound, goalSealed, goalSeal, auditorOf, ledgerText, json, GOAL, CAP, SEALING, PROVING, SLACK, Phase, Result, NOBODY } from './_common.mjs';

const P = G.pureCircuits;
const ck = makeChecker(GOAL_BUILD);
const cheat = await cheatBuild(GOAL_BUILD);
const cheatOn = (w, who, circuit, ...args) => w.buildWith(new cheat.Contract(goalWitnesses), who, circuit, ...args);
const real = () => new G.Contract(goalWitnesses);

// Lines of the constructor that references/goal.md's tests (shown in today's diff) use as anchors for a hand-written first state.
const FIRST = '  holders.insert(0, disclose(members[0]));';
const SETUP = '  checkSetup(disclose(organiserId), disclose(auditorId), disclose(members), disclose(target), disclose(cap), disclose(sealing), disclose(proving), disclose(slack));';
const T0 = 1_900_000_000n;              // the world's clock at deployment (as observed)
const SEAL_BY = T0 + SLACK + SEALING, PROVE_BY = SEAL_BY + PROVING;

async function planted(lines, o = {}) {
  const mod = (await compileChanged(GOAL_SOURCE, o.from ?? FIRST, o.to ?? `${lines}\n${FIRST}`)).module;
  return goalRound({ ...o, build: mod });
}

// ---------- SCP-07 ----------

// covers: SCP-07@86c5a7
test('SCP-07@86c5a7 goal: "met" one short of the goal is refused, with honest, padded, invented or swapped openings; at the goal it passes', { timeout: 180_000 }, async () => {
  const { w, aud, ms } = await goalSealed({ amounts: [700, 500, 200, 99] });     // 1499
  const all = auditorOf(aud, ms);
  assert.ok(await refused(() => w.build(all, 'proveMet'), /do not reach the goal/));
  const tries = {
    honest: all,
    'slot 3 padded by one': auditorOf(aud, ms, { openings: ms.map((m, i) => (i === 3 ? { ...m.opening, amount: 100n } : m.opening)) }),
    'slot 3 invented at the cap': auditorOf(aud, ms, { openings: ms.map((m, i) => (i === 3 ? { nonce: bytes32(), amount: CAP } : m.opening)) }),
    "slot 0's opening also used for slot 3": auditorOf(aud, ms, { openings: ms.map((m, i) => (i === 3 ? ms[0].opening : m.opening)) }),
  };
  for (const [name, a] of Object.entries(tries)) assert.equal(await ck.refuses('proveMet', await cheatOn(w, a, 'proveMet')), 'refused', name);
  const ok = await goalSealed({ amounts: [700, 500, 200, 100] });                // 1500
  const tx = await ok.w.build(auditorOf(ok.aud, ok.ms), 'proveMet');
  await ck.passes('proveMet', tx);
  assert.equal(ok.w.land(tx), true);
  assert.equal(ok.w.state().result, Result.met);
});

// covers: SCP-07@86c5a7
test('SCP-07@86c5a7 goal: "not met" at the goal is refused, with a slot left out, an amount shrunk, or no slot marked used; one under passes', { timeout: 180_000 }, async () => {
  const { w, aud, ms } = await goalSealed({ amounts: [700, 500, 200, 100] });    // 1500
  assert.ok(await refused(() => w.build(auditorOf(aud, ms), 'proveNotMet'), /reach the goal/));
  const tries = {
    honest: auditorOf(aud, ms),
    'slot 0 left out': auditorOf(aud, ms, { have: [1, 2, 3], uses: [true, true, true, true] }),
    'slot 0 shrunk to 0': auditorOf(aud, ms, { openings: ms.map((m, i) => (i === 0 ? { ...m.opening, amount: 0n } : m.opening)) }),
    'no slot marked used': auditorOf(aud, ms, { uses: [false, false, false, false] }),
  };
  for (const [name, a] of Object.entries(tries)) assert.equal(await ck.refuses('proveNotMet', await cheatOn(w, a, 'proveNotMet')), 'refused', name);
  const ok = await goalSealed({ amounts: [700, 500, 200, 99] });
  const tx = await ok.w.build(auditorOf(ok.aud, ok.ms), 'proveNotMet');
  await ck.passes('proveNotMet', tx);
  assert.equal(ok.w.land(tx), true);
  assert.equal(ok.w.state().result, Result.notMet);
});

// covers: SCP-07@86c5a7
test('SCP-07@86c5a7 goal: an amount over the cap is refused when sealed (by the circuit), and a planted one over the cap never counts toward "met"', { timeout: 180_000 }, async () => {
  const r = await goalRound();
  await r.w.call(r.org, 'start', r.w.now);
  const over = { ...r.ms[0], opening: { nonce: bytes32(), amount: CAP + 1n } };
  assert.ok(await refused(() => r.w.build(over, 'seal', 0n, goalSeal(r.w, over)), /cap|more than/));
  assert.equal(await ck.refuses('seal', await cheatOn(r.w, over, 'seal', 0n, goalSeal(r.w, over))), 'refused', 'a member over the cap, at the circuit');
  const atCap = { ...r.ms[0], opening: { nonce: bytes32(), amount: CAP } };
  await ck.passes('seal', await r.w.build(atCap, 'seal', 0n, goalSeal(r.w, atCap)));

  // A first state with a seal at slot 0 (no member made it), then members 1 and 2 seal 500 each. The planted seal is passed
  // in through the organiser id, so it can be computed for this deployment's address beforehand. Over the cap (5000) "met"
  // must be refused; at the cap (1000) the same round proves "met", so the refusal is for the cap and nothing else.
  for (const [amount, expectMet] of [[5000n, false], [CAP, true]]) {
    const address = hex(bytes32());
    const big = { nonce: bytes32(), amount };
    const plantedSeal = P.commitOf(big, 0n, Uint8Array.from(Buffer.from(address, 'hex')));
    const d = await planted(`  phase = Phase.sealing; sealBy = ${SEAL_BY}; proveBy = ${PROVE_BY};\n  commits.insert(0, disclose(organiserId));\n  sealedCount.increment(1);`, { amounts: [0, 500, 500, 0], address, orgId: plantedSeal });
    assert.equal(hex(d.w.state().commits.lookup(0n)), hex(P.commitOf(big, 0n, d.w.self)), 'the planted seal really is of that opening');
    for (const i of [1, 2]) await d.w.call(d.ms[i], 'seal', d.ms[i].slot, goalSeal(d.w, d.ms[i]));
    d.w.at(SEAL_BY);
    const a = auditorOf(d.aud, d.ms, { openings: [big, d.ms[1].opening, d.ms[2].opening, { nonce: new Uint8Array(32), amount: 0n }], uses: [true, true, true, false] });
    if (expectMet) {
      const tx = await d.w.buildWith(real(), a, 'proveMet');
      await ck.passes('proveMet', tx);
    } else {
      assert.ok(await refused(() => d.w.buildWith(real(), a, 'proveMet')), 'level 1');
      assert.equal(await ck.refuses('proveMet', await cheatOn(d.w, a, 'proveMet')), 'refused', 'level 2');
    }
  }
});

// covers: SCP-07@86c5a7
test('SCP-07@86c5a7 goal: only the auditor proves: a member, the organiser or a stranger is refused by the circuit, for either result', { timeout: 180_000 }, async () => {
  const up = await goalSealed({ amounts: [1000, 1000, 1000, 1000] });
  const down = await goalSealed({ amounts: [1, 1, 1, 1] });
  for (const [r, proof] of [[up, 'proveMet'], [down, 'proveNotMet']]) {
    for (const [name, sk] of [['a member', r.ms[0].sk], ['the organiser', r.org.sk], ['a stranger', bytes32()]]) {
      const a = { ...auditorOf(r.aud, r.ms), sk };
      assert.ok(await refused(() => r.w.build(a, proof), /auditor only/), `${proof}, ${name}, level 1`);
      assert.equal(await ck.refuses(proof, await cheatOn(r.w, a, proof)), 'refused', `${proof}, ${name}, level 2`);
    }
  }
});

// covers: SCP-07@86c5a7
test('SCP-07@86c5a7 goal: "met" needs only enough openings (a held-back one cannot block it), "not met" needs every one', { timeout: 180_000 }, async () => {
  const { w, aud, ms } = await goalSealed({ amounts: [1000, 600, 0, 0] });
  const partial = auditorOf(aud, ms, { have: [0, 1] });
  await ck.passes('proveMet', await w.build(partial, 'proveMet'));
  const low = await goalSealed({ amounts: [100, 100, 100, 100] });
  const missing = auditorOf(low.aud, low.ms, { have: [0, 1, 2] });          // slot 3 held back: an invented zero in its place
  assert.ok(await refused(() => low.w.build(missing, 'proveNotMet')));
  assert.equal(await ck.refuses('proveNotMet', await cheatOn(low.w, missing, 'proveNotMet')), 'refused');
});

// ---------- SCP-08 ----------

// covers: SCP-08@038539
test('SCP-08@038539 goal: finish is refused through the whole proving window, its last second included; at no second can both a proof and finish be built', { timeout: 180_000 }, async () => {
  const { w, aud, ms } = await goalSealed({ amounts: [700, 500, 400, 300] });
  const { sealBy, proveBy } = w.state();
  const a = auditorOf(aud, ms);
  const builds = async (who, c) => { try { await w.build(who, c); return true; } catch { return false; } };
  for (const t of [T0, sealBy - 1n, sealBy, proveBy - 2n, proveBy - 1n, proveBy, proveBy + 1n, proveBy + SLACK]) {
    w.at(t);
    const f = await builds(NOBODY, 'finish'), m = await builds(a, 'proveMet');
    assert.ok(!(f && m), `at ${t - T0} s both a proof and finish could be built`);
    assert.equal(f, t >= proveBy, `finish at ${t - T0} s`);
    if (t < proveBy) assert.equal(await ck.refuses('finish', await cheatOn(w, NOBODY, 'finish')), 'refused', `a cheat's finish at ${t - T0} s`);
  }
  await w.call(NOBODY, 'finish');
  assert.equal(w.state().result, Result.unproven);
  assert.equal(w.state().phase, Phase.done);
  assert.ok(await refused(() => w.build(a, 'proveMet'), /nothing to prove/), 'no result after unproven');
  assert.equal(await ck.refuses('proveMet', await cheatOn(w, a, 'proveMet')), 'refused', 'nor by a cheat');
  assert.equal(await ck.refuses('finish', await cheatOn(w, NOBODY, 'finish')), 'refused', 'and unproven is not written twice');
});

// covers: SCP-08@038539
test('SCP-08@038539 goal: too few sealers proves neither result, even when the amounts would decide it; the round ends unproven', { timeout: 180_000 }, async () => {
  // goal 1500, cap 1000: a result needs goal + cap <= sealers × cap, so three sealers.
  const two = await goalSealed({ amounts: [1000, 1000, 0, 0] }, [0, 1]);
  two.w.at(SEAL_BY);
  const twoLow = await goalSealed({ amounts: [1, 1, 0, 0] }, [0, 1]);
  twoLow.w.at(SEAL_BY);
  const cases = [[two, 'proveMet', auditorOf(two.aud, two.ms, { have: [0, 1] })], [twoLow, 'proveNotMet', auditorOf(twoLow.aud, twoLow.ms, { have: [0, 1] })]];
  // goal 3000 (three caps): needs all four; three sealers at the cap reach it and still cannot say so.
  const three = await goalSealed({ goal: 3000n, amounts: [1000, 1000, 1000, 0] }, [0, 1, 2]);
  three.w.at(SEAL_BY);
  cases.push([three, 'proveMet', auditorOf(three.aud, three.ms, { have: [0, 1, 2] })]);
  for (const [r, proof, a] of cases) {
    assert.ok(await refused(() => r.w.build(a, proof)), `${proof}, level 1`);
    assert.equal(await ck.refuses(proof, await cheatOn(r.w, a, proof)), 'refused', `${proof}, level 2`);
    r.w.at(PROVE_BY);
    await r.w.call(NOBODY, 'finish');
    assert.equal(r.w.state().result, Result.unproven);
  }
  // The edge: goal 2000 with three sealers is exactly enough (2000 + 1000 <= 3 × 1000).
  const edge = await goalSealed({ goal: 2000n, amounts: [1000, 1000, 0, 0] }, [0, 1, 2]);
  edge.w.at(SEAL_BY);
  await ck.passes('proveMet', await edge.w.build(auditorOf(edge.aud, edge.ms, { have: [0, 1, 2] }), 'proveMet'));
});

// covers: SCP-08@038539
test('SCP-08@038539 goal: nobody seals: no proof, finish only after the proving window, result unproven; a round never started has nothing to finish', { timeout: 120_000 }, async () => {
  const { w, aud, ms } = await goalSealed({}, []);
  w.at(SEAL_BY);
  for (const proof of ['proveMet', 'proveNotMet']) {
    assert.ok(await refused(() => w.build(auditorOf(aud, ms, { have: [] }), proof)));
    assert.equal(await ck.refuses(proof, await cheatOn(w, auditorOf(aud, ms, { have: [] }), proof)), 'refused', proof);
  }
  w.at(PROVE_BY - 1n);
  assert.ok(await refused(() => w.build(NOBODY, 'finish'), /can still prove/));
  w.at(PROVE_BY);
  await w.call(NOBODY, 'finish');
  assert.equal(w.state().result, Result.unproven);
  const idle = await goalRound();
  idle.w.wait(SLACK + SEALING + PROVING + 1n);
  assert.ok(await refused(() => idle.w.build(NOBODY, 'finish'), /nothing to finish/));
  assert.equal(await ck.refuses('finish', await cheatOn(idle.w, NOBODY, 'finish')), 'refused');
  assert.equal(idle.w.state().result, Result.none);
});

// ---------- SCP-09 ----------

// covers: SCP-09@81c5fe
test('SCP-09@81c5fe goal: different amounts, same keys, nonces and address: seals, proofs, ledger and every declared budget match once the seals are masked', { timeout: 180_000 }, async () => {
  const cases = [
    [[1000, 1000, 1000, 1000], [500, 500, 500, 0], 'proveMet', [true, true, true, true]],
    [[1000, 500, 0, 0], [0, 0, 1000, 500], 'proveMet', [true, true, true, true]],
    [[0, 0, 0, 0], [999, 0, 499, 1], 'proveNotMet', [true, true, true, true]],
  ];
  const sks = [0, 1, 2, 3].map(() => bytes32());
  const orgSk = bytes32(), audSk = bytes32();
  const address = hex(bytes32()), self = Uint8Array.from(Buffer.from(address, 'hex'));
  // A seal that ends in a zero byte is carried in the built transaction without it (references/tests.md, "Trailing zero
  // bytes"), and a shorter stored value costs a different budget. A seal is public and its length says nothing about the
  // amounts, but it would hide from the mask and change the budget, so each slot's nonce is drawn again until none of that
  // slot's seals, in any case and either run, ends in zero. About 1 slot in 40 needs a second draw; 64 misses in a row
  // would be odds below 1e-100, and the test then fails rather than loop.
  const tailFree = (n, i) => cases.every(([x, y]) => [x, y].every((am) => P.commitOf({ nonce: n, amount: BigInt(am[i]) }, BigInt(i), self)[31] !== 0));
  const nonces = [0, 1, 2, 3].map((i) => {
    for (let t = 0; t < 64; t++) { const n = bytes32(); if (tailFree(n, i)) return n; }
    assert.fail(`slot ${i}: 64 nonce draws all gave a seal ending in a zero byte`);
  });
  const run = async (amounts) => {
    const ms = amounts.map((a, i) => ({ sk: sks[i], slot: BigInt(i), opening: { nonce: nonces[i], amount: BigInt(a) } }));
    const w = await makeWorld({ build: G, witnesses: goalWitnesses, address, args: [P.keyId(orgSk), P.keyId(audSk), sks.map((k) => P.keyId(k)), GOAL, CAP, SEALING, PROVING, SLACK] });
    await w.call({ sk: orgSk }, 'start', w.now);
    const seals = [];
    for (const m of ms) seals.push(await w.call(m, 'seal', m.slot, goalSeal(w, m)));
    return { w, ms, seals, commits: ms.map((m) => goalSeal(w, m)) };
  };
  const mask = (text, commits) => commits.reduce((t, c) => t.split(hex(c)).join('<seal>'), text);
  for (const [x, y, proof, uses] of cases) {
    const A = await run(x), B = await run(y);
    assert.equal(A.w.address, B.w.address);
    assert.equal(hex(A.w.self), address, 'the redraw hashed with the address the seals use');
    for (const c of [...A.commits, ...B.commits]) assert.notEqual(c[31], 0, `seal ${hex(c)} ends in a zero byte: the redraw missed it`);
    for (let i = 0; i < 4; i++) {
      assert.equal(mask(publicPart(A.seals[i]), A.commits), mask(publicPart(B.seals[i]), B.commits), `seal ${i}, ${x} vs ${y}`);
      assert.equal(json(A.seals[i].gas), json(B.seals[i].gas), `seal ${i}: the budget it declares`);
    }
    const pa = await A.w.call({ sk: audSk, openings: A.ms.map((m) => m.opening), uses }, proof);
    const pb = await B.w.call({ sk: audSk, openings: B.ms.map((m) => m.opening), uses }, proof);
    assert.equal(mask(publicPart(pa), A.commits), mask(publicPart(pb), B.commits), `${proof}, ${x} vs ${y}`);
    assert.equal(json(pa.gas), json(pb.gas), `${proof}: the budget it declares`);
    assert.equal(mask(ledgerText(A.w), A.commits), mask(ledgerText(B.w), B.commits), 'the ledger, seals masked');
    assert.notEqual(privatePart(pa), privatePart(pb), 'the private parts differ, so the comparison means something');
  }
});

// covers: SCP-09@81c5fe
test('SCP-09@81c5fe goal: every set of slots that reaches the goal gives a "met" proof with the same public part and the same declared budget', { timeout: 180_000 }, async () => {
  const amounts = [700, 500, 400, 600];
  const { w, aud, ms } = await goalSealed({ amounts });
  const sets = [];
  for (let mask = 1; mask < 16; mask++) {
    const have = [0, 1, 2, 3].filter((i) => mask & (1 << i));
    if (have.reduce((s, i) => s + amounts[i], 0) >= Number(GOAL)) sets.push(have);
  }
  assert.ok(sets.length >= 5, `${sets.length} sets`);
  const built = [];
  for (const have of sets) built.push([have, await w.build(auditorOf(aud, ms, { have }), 'proveMet')]);
  const [, ref] = built[built.length - 1];
  for (const [have, tx] of built) {
    assert.equal(publicPart(tx), publicPart(ref), `slots ${have}: public part`);
    assert.equal(json(tx.gas), json(ref.gas), `slots ${have}: declared budget`);
  }
  assert.notEqual(privatePart(built[0][1]), privatePart(ref));
});

// covers: SCP-09@81c5fe
test('SCP-09@81c5fe goal: no nonce in the public part of a seal or either proof, or in the ledger; the scan finds the nonce in the private part', { timeout: 120_000 }, async () => {
  const zeroTail = bytes32(); zeroTail.fill(0, 29);
  const r = await goalRound({ amounts: [987_654_321_001, 2, 3, 4], cap: 1_000_000_000_000n, goal: 1_500_000_000_000n, nonces: [zeroTail] });
  await r.w.call(r.org, 'start', r.w.now);
  const seals = [];
  for (const m of r.ms) seals.push(await r.w.call(m, 'seal', m.slot, goalSeal(r.w, m)));
  const proof = await r.w.call(auditorOf(r.aud, r.ms), 'proveNotMet');
  for (const [i, m] of r.ms.entries()) {
    for (const tx of [...seals, proof]) assert.equal(hasBytes(publicPart(tx), m.opening.nonce), false, `nonce ${i} in ${tx.circuit}`);
    assert.equal(hasBytes(ledgerText(r.w), m.opening.nonce), false, `nonce ${i} in the ledger`);
    assert.equal(hasBytes(privatePart(proof), m.opening.nonce), true, `the scan finds nonce ${i}`);
  }
  // An amount is too short for hasBytes (the kit refuses to search for it); its absence from the public parts is shown by the
  // masked comparison of two rounds above. Here only: the ledger does not carry it as a number.
  assert.equal(ledgerText(r.w).includes('987654321001'), false, 'the large amount, as a decimal, in the ledger');
});

// ---------- SCP-10 ----------

// covers: SCP-10@d9a815
test('SCP-10@d9a815 goal: each deployment bound is refused at the constructor, and both edges of each are accepted', async () => {
  const id = () => P.keyId(bytes32());
  const zero = P.keyId(new Uint8Array(32));
  const ms = [id(), id(), id(), id()];
  const deploy = (o) => makeWorld({ build: G, witnesses: goalWitnesses, args: [o.org ?? id(), o.aud ?? id(), o.ms ?? ms, o.goal ?? GOAL, o.cap ?? CAP, o.se ?? SEALING, o.pr ?? PROVING, o.sl ?? SLACK] });
  const bad = [
    [{ goal: CAP }, /goal must be/], [{ goal: 3n * CAP + 1n }, /goal must be/], [{ cap: 0n, goal: 1n }, /cap/],
    [{ cap: 10n ** 12n + 1n, goal: 2n * 10n ** 12n }, /cap/],
    [{ se: 119n }, /sealing window/], [{ se: 7n * 86400n + 1n }, /sealing window/],
    [{ pr: 119n }, /proving window/], [{ pr: 7n * 86400n + 1n }, /proving window/],
    [{ sl: 29n }, /clock slack/], [{ sl: 301n }, /clock slack/],
    [{ ms: [ms[0], ms[1], ms[2], ms[0]] }, /same member/], [{ ms: [ms[0], ms[1], zero, ms[3]] }, /zero key/],
    [{ org: zero }, /zero key/], [{ aud: zero }, /zero key/],
  ];
  for (const [o, why] of bad) assert.ok(await refused(() => deploy(o), why), json(o));
  for (const o of [{ goal: CAP + 1n }, { goal: 3n * CAP }, { cap: 1n, goal: 2n }, { cap: 10n ** 12n, goal: 3n * 10n ** 12n }, { se: 120n }, { se: 7n * 86400n }, { pr: 120n }, { pr: 7n * 86400n }, { sl: 30n }, { sl: 300n }]) {
    await deploy(o);
  }
});

// covers: SCP-10@d9a815
test('SCP-10@d9a815 goal: a deployment made around the constructor (goal under the cap) cannot start, seal, prove or give a verdict', { timeout: 180_000 }, async () => {
  // waiting: start is refused, at the circuit
  const a = await planted('', { from: SETUP, to: '', goal: 500n });
  assert.equal(a.w.state().goal, 500n);
  assert.ok(await refused(() => a.w.buildWith(real(), a.org, 'start', a.w.now), /goal must be/));
  assert.equal(await ck.refuses('start', await cheatOn(a.w, a.org, 'start', a.w.now)), 'refused');
  assert.ok(await refused(() => a.w.buildWith(real(), NOBODY, 'outcome'), /goal must be/));
  assert.equal(await ck.refuses('outcome', await cheatOn(a.w, NOBODY, 'outcome')), 'refused');
  // already "sealing", deadlines that fit: seal and both proofs are refused, at the circuit
  const b = await planted('', { from: SETUP, to: `  phase = Phase.sealing; sealBy = ${SEAL_BY}; proveBy = ${PROVE_BY};`, goal: 500n, amounts: [400, 400, 400, 1] });
  assert.ok(await refused(() => b.w.buildWith(real(), b.ms[0], 'seal', 0n, goalSeal(b.w, b.ms[0])), /goal must be/));
  assert.equal(await ck.refuses('seal', await cheatOn(b.w, b.ms[0], 'seal', 0n, goalSeal(b.w, b.ms[0]))), 'refused');
  for (const m of b.ms) b.w.land(await cheatOn(b.w, m, 'seal', m.slot, goalSeal(b.w, m)));   // seals forced in, as if the checks were not there
  b.w.at(SEAL_BY);
  for (const proof of ['proveMet', 'proveNotMet']) {
    assert.ok(await refused(() => b.w.buildWith(real(), auditorOf(b.aud, b.ms), proof), /goal must be/), proof);
    assert.equal(await ck.refuses(proof, await cheatOn(b.w, auditorOf(b.aud, b.ms), proof)), 'refused', proof);
  }
  assert.ok(await refused(() => b.w.buildWith(real(), NOBODY, 'outcome'), /goal must be/));
  b.w.at(PROVE_BY);
  await b.w.buildWith(real(), NOBODY, 'finish').then((tx) => b.w.land(tx), () => false);
  assert.ok(await refused(() => b.w.buildWith(real(), NOBODY, 'outcome'), /goal must be/), 'still no verdict after the window');
  assert.notEqual(b.w.state().result, Result.met);
  assert.notEqual(b.w.state().result, Result.notMet);
});

// covers: SCP-10@d9a815  (the README's words "gives no result", read literally)
test('SCP-10@d9a815 goal: a deployment out of bounds that says "sealing" writes no result to the ledger, even after the proving window', { timeout: 120_000 }, async () => {
  const b = await planted('', { from: SETUP, to: `  phase = Phase.sealing; sealBy = ${SEAL_BY}; proveBy = ${PROVE_BY};`, goal: 500n });
  b.w.at(PROVE_BY);
  const tx = await b.w.buildWith(real(), NOBODY, 'finish').catch(() => null);
  if (tx) b.w.land(tx);
  assert.equal(b.w.state().result, Result.none, 'finish wrote a result into an out-of-bounds deployment');
});

// covers: SCP-10@d9a815, SCP-11@173e8b
test('SCP-10@d9a815 SCP-11@173e8b goal: first states no round could produce give no verdict and cannot start: a result while waiting, "done" with no result, a result under way, seals already in', { timeout: 240_000 }, async () => {
  const cases = [
    ['a result while waiting', '  result = Result.met;'],
    ['"done" with no result', '  phase = Phase.done;'],
    ['a result while sealing', `  phase = Phase.sealing; sealBy = ${SEAL_BY}; proveBy = ${PROVE_BY}; result = Result.met;`],
    ['"done, not met" while sealing deadlines are in the future', `  phase = Phase.done; result = Result.notMet; sealBy = ${SEAL_BY}; proveBy = ${PROVE_BY};`],
  ];
  for (const [name, lines] of cases) {
    const d = await planted(lines);
    const outcomeOk = await d.w.buildWith(real(), NOBODY, 'outcome').then(() => true, () => false);
    if (name.startsWith('"done, not met"')) {
      // A planted "done, notMet" is a state a round can reach; goal.md says outcome passes such a verdict on (what no circuit can stop).
      assert.equal(outcomeOk, true, name);
      continue;
    }
    assert.equal(outcomeOk, false, `${name}: outcome gave a verdict`);
    assert.equal(await ck.refuses('outcome', await cheatOn(d.w, NOBODY, 'outcome')), 'refused', `${name}: at the circuit`);
    assert.ok(await refused(() => d.w.buildWith(real(), d.org, 'start', d.w.now)), `${name}: start`);
  }
  // A seal count that disagrees with the seals: four counted, none there. Proving must not open on it.
  const c = await planted(`  phase = Phase.sealing; sealBy = ${SEAL_BY}; proveBy = ${PROVE_BY};\n  sealedCount.increment(4);`, { amounts: [1000, 1000, 0, 0] });
  for (const i of [0, 1]) await c.w.call(c.ms[i], 'seal', c.ms[i].slot, goalSeal(c.w, c.ms[i])).catch(() => {});
  const a = auditorOf(c.aud, c.ms, { have: [0, 1] });
  assert.equal(await c.w.buildWith(real(), a, 'proveMet').then(() => true, () => false), false, 'met on a planted seal count');
  assert.equal(await ck.refuses('proveMet', await cheatOn(c.w, a, 'proveMet')), 'refused', 'at the circuit');
  assert.ok(c.w.state().result !== Result.met);
});

// ---------- SCP-11 ----------

// covers: SCP-11@173e8b
test('SCP-11@173e8b goal: outcome gives anyone the result, the goal and whether the round has started, at every stage, and changes nothing', { timeout: 180_000 }, async () => {
  const look = async (w) => {
    const before = ledgerText(w);
    const tx = await w.build(NOBODY, 'outcome');
    assert.equal(tx.gas.reduce((s, g) => s + g.bytesWritten + g.bytesDeleted, 0n), 0n, 'it declares no bytes written or deleted');
    assert.equal(w.land(tx), true);
    assert.equal(ledgerText(w), before, 'landing it changed nothing');
    await ck.passes('outcome', tx);
    return tx.result;
  };
  const r = await goalRound({ goal: 2000n, amounts: [1000, 1000, 1000, 0] });
  assert.deepEqual(await look(r.w), { result: Result.none, goal: 2000n, started: false }, 'deployed');
  await r.w.call(r.org, 'start', r.w.now);
  assert.deepEqual(await look(r.w), { result: Result.none, goal: 2000n, started: true }, 'started, nothing sealed');
  for (const i of [0, 1, 2]) await r.w.call(r.ms[i], 'seal', r.ms[i].slot, goalSeal(r.w, r.ms[i]));
  r.w.at(SEAL_BY);
  assert.deepEqual(await look(r.w), { result: Result.none, goal: 2000n, started: true }, 'proving window');
  await r.w.call(auditorOf(r.aud, r.ms, { have: [0, 1, 2] }), 'proveMet');
  assert.deepEqual(await look(r.w), { result: Result.met, goal: 2000n, started: true }, 'met');
  const n = await goalSealed({ amounts: [1, 1, 1, 1] });
  await n.w.call(auditorOf(n.aud, n.ms), 'proveNotMet');
  assert.deepEqual(await look(n.w), { result: Result.notMet, goal: GOAL, started: true }, 'not met');
  const u = await goalSealed({}, [0]);
  u.w.at(PROVE_BY);
  await u.w.call(NOBODY, 'finish');
  assert.deepEqual(await look(u.w), { result: Result.unproven, goal: GOAL, started: true }, 'unproven');
});

// covers: SCP-11@173e8b  (goal.md "Reading the verdict…": started is true only for a round done, or under way with deadlines a real start could have set)
test('SCP-11@173e8b goal: outcome\'s "started" on planted first states: under way with real deadlines is started, deadlines no start could set is not, "done" is', { timeout: 180_000 }, async () => {
  const look = async (lines) => (await (await planted(lines)).w.buildWith(real(), NOBODY, 'outcome')).result;
  assert.deepEqual(await look(`  phase = Phase.sealing; sealBy = ${SEAL_BY}; proveBy = ${PROVE_BY};`), { result: Result.none, goal: GOAL, started: true }, 'deadlines a start at deployment would set');
  const far = SEAL_BY + 1_000_000n;
  assert.deepEqual(await look(`  phase = Phase.sealing; sealBy = ${far}; proveBy = ${far + PROVING};`), { result: Result.none, goal: GOAL, started: false }, 'deadlines no start could have set');
  assert.deepEqual(await look(`  phase = Phase.sealing; sealBy = ${SEAL_BY}; proveBy = ${PROVE_BY + 1_000_000n};`), { result: Result.none, goal: GOAL, started: false }, 'a proving deadline no start could have set');
  assert.deepEqual(await look('  phase = Phase.done; result = Result.met;'), { result: Result.met, goal: GOAL, started: true }, 'a planted "done, met" (what no circuit can stop)');
});

// covers: SCP-11@173e8b  (the "contracts included" part, as far as it can be shown without a calling contract: outcome calls no witness)
test('SCP-11@173e8b goal: outcome calls no witness, so a caller with no private state at all (as a contract is) gets the verdict', async () => {
  const boom = () => { throw new Error('a witness was called'); };
  const noWitness = Object.fromEntries(Object.keys(goalWitnesses).map((k) => [k, boom]));
  const w = await makeWorld({ build: G, witnesses: noWitness, args: [P.keyId(bytes32()), P.keyId(bytes32()), [1, 2, 3, 4].map(() => P.keyId(bytes32())), GOAL, CAP, SEALING, PROVING, SLACK] });
  const tx = await w.build(undefined, 'outcome');
  assert.deepEqual(tx.result, { result: Result.none, goal: GOAL, started: false });
  assert.ok(Object.keys(G.circuitSignatures ?? {}).includes('outcome') || 'outcome' in new G.Contract(goalWitnesses).impureCircuits);
});
