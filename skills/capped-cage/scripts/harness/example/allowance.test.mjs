// Tests for example/allowance.compact: the cap switch, the rescue switch, and the races. Run from scripts/harness:
//   npm run compile:example && npm test
// BUILD=<folder> runs them against another build (the mutant sweep does this). The planted-state test compiles the real
// source and runs the build under test on it, so the sweep runs it too.
// Every circuit is async with this runtime: build, call and refused are awaited throughout.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld, bytes32, refused, compileChanged, moneyOf } from '../harness.mjs';

const HERE = new URL('.', import.meta.url).pathname;
const BUILD = process.env.BUILD ?? `${HERE}managed/allowance`;
const SOURCE = `${HERE}allowance.compact`;
const mod = await import(`${BUILD}/contract/index.js`);
const P = mod.pureCircuits;

const HOUR = 3600n, DAY = 86400n, WEEK = 7n * DAY, SLACK = 60n;
const ZERO = new Uint8Array(32);
const witnesses = { secretKey: ({ privateState }) => [privateState, privateState.sk ?? ZERO] };
const person = () => ({ sk: bytes32(), addr: { bytes: bytes32() } });
const opId = (p) => P.keyId(p.sk);
/** An owner's id in this deployment: it names the deployment's address. */
const idOf = (w, p) => P.ownerId(p.sk, w.self);
const NOBODY = {};

/** A deployment with its operator. Defaults: a daily cap, a three-day rescue delay, permits of up to a week. */
async function world({ window = DAY, delay = 3n * DAY, grant = WEEK, slack = SLACK, build = mod } = {}) {
  const op = person();
  const w = await makeWorld({ build, witnesses, args: [opId(op), window, delay, grant, slack] });
  return { w, op };
}
/** An owner with `amount` deposited and, if `cap` is given, a permit for `cap` that ends `len` from now. */
async function owner(w, { amount = 1000n, cap, len = WEEK } = {}) {
  const o = person();
  const before = w.holdings();
  const d = await w.call(o, 'deposit', o.addr, amount, w.now);
  assert.equal(moneyOf(d).received, amount, 'a deposit takes in exactly its amount');
  assert.equal(w.holdings(), before + amount);
  if (cap !== undefined) await w.call(o, 'grant', cap, w.now + len, w.now);
  return o;
}
const bal = (w, o) => (w.state().balance.member(idOf(w, o)) ? w.state().balance.lookup(idOf(w, o)) : 0n);
const hexOfAddr = (a) => Buffer.from(a.bytes).toString('hex');
/** Assert a built transaction paid exactly `amount` to `addr`, and nothing else. */
const paidExactly = (tx, addr, amount, why) => assert.deepEqual(moneyOf(tx).sent.map((x) => [x.to, x.amount]), [[hexOfAddr(addr), amount]], why);
const spend = (w, op, o, a, to = person().addr, now = w.now) => w.call(op, 'spend', idOf(w, o), a, to, now);

// ---------- I1, and who may act ----------

// covers: CC-04@951e19
test('I1: the first deposit binds the payout address; withdraw has no address argument', async () => {
  const { w } = await world();
  const o = await owner(w);
  assert.ok(await refused(() => w.build(o, 'deposit', person().addr, 1n, w.now), /fixed at first deposit/));
  assert.ok(await refused(() => w.build(person(), 'deposit', person().addr, 0n, w.now), /must be positive/), 'a deposit of nothing, which would bind an address and start a wait for nothing');
  const out = await w.call(o, 'withdraw', 400n, w.now);
  paidExactly(out, o.addr, 400n, 'a withdraw pays its amount to the bound address, and nothing else');
  assert.equal(bal(w, o), 600n);
  assert.equal(w.holdings(), 600n, 'the contract holds what its ledger says');
  assert.ok(await refused(() => w.build(person(), 'withdraw', 1n, w.now), /no payout address/), 'a stranger has nothing to withdraw');
});

// covers: CC-05@1fe4a5
test('only the operator spends, only under a live permit, and only from a balance that has one', async () => {
  const { w, op } = await world();
  const o = await owner(w, { cap: 100n });
  const bare = await owner(w);
  assert.ok(await refused(() => w.build(person(), 'spend', idOf(w, o), 1n, person().addr, w.now), /operator only/), 'a stranger');
  assert.ok(await refused(() => w.build(o, 'spend', idOf(w, o), 1n, person().addr, w.now), /operator only/), 'the owner is not the operator');
  assert.ok(await refused(() => w.build(op, 'spend', idOf(w, bare), 1n, person().addr, w.now), /no permit/), 'a balance with no permit');
  assert.ok(await refused(() => w.build(op, 'spend', idOf(w, o), 0n, person().addr, w.now), /bad amount/));
  const shop = person().addr;
  const tx = await spend(w, op, o, 100n, shop);
  assert.equal(bal(w, o), 900n);
  paidExactly(tx, shop, 100n, 'the spend pays its amount where the operator said, and nothing else');
  assert.equal(w.holdings(), 1900n, 'two deposits of 1000, one spend of 100');
});

// covers: CC-05@1fe4a5
test('a permit: needs a deposit, a cap above zero, and an end after now and within maxGrant', async () => {
  const { w } = await world();
  const fresh = person();
  assert.ok(await refused(() => w.build(fresh, 'grant', 10n, w.now + DAY, w.now), /deposit first/));
  const o = await owner(w);
  assert.ok(await refused(() => w.build(o, 'grant', 0n, w.now + DAY, w.now), /cap above zero/));
  assert.ok(await refused(() => w.build(o, 'grant', 10n, w.now, w.now), /must end after now/));
  assert.ok(await refused(() => w.build(o, 'grant', 10n, w.now + WEEK + 1n, w.now), /no more than maxGrant/));
  await w.call(o, 'grant', 10n, w.now + WEEK, w.now);
  assert.equal(w.state().permitCap.lookup(idOf(w, o)), 10n);
});

// covers: CC-05@1fe4a5
test('declared time: a now in the future, or one more than clockSlack behind, is refused', async () => {
  const { w } = await world();
  const o = person();
  assert.ok(await refused(() => w.build(o, 'deposit', o.addr, 1n, w.now + 1n), /in the future/));
  assert.ok(await refused(() => w.build(o, 'deposit', o.addr, 1n, w.now - SLACK), /stale/));
  await w.call(o, 'deposit', o.addr, 1n, w.now - SLACK + 1n);
});

// ---------- the cap switch ----------

// covers: CC-05@1fe4a5
test('cap per permit (capWindow 0): the cap holds for the whole permit, however many days it runs', async () => {
  const { w, op } = await world({ window: 0n });
  const o = await owner(w, { cap: 100n });
  await spend(w, op, o, 60n);
  w.wait(3n * DAY);
  await spend(w, op, o, 40n);
  w.wait(3n * DAY);
  assert.ok(await refused(() => w.build(op, 'spend', idOf(w, o), 1n, person().addr, w.now), /over the cap/), 'six days in, still nothing more');
  assert.equal(bal(w, o), 900n);
});

// covers: CC-05@1fe4a5
test('cap per day (capWindow 86400): the cap in each window, windows back to back from the grant; two caps can go either side of a window\'s end', async () => {
  const { w, op } = await world();
  const o = await owner(w, { cap: 100n });
  const t0 = w.now;
  await spend(w, op, o, 100n);
  w.at(t0 + DAY - 1n);
  assert.ok(await refused(() => w.build(op, 'spend', idOf(w, o), 1n, person().addr, w.now), /over the cap/), 'a second before the day is out');
  w.at(t0 + DAY);
  await spend(w, op, o, 100n);                                  // a second later, a whole new cap
  assert.equal(w.state().windowFrom.lookup(idOf(w, o)), t0 + DAY, 'the next window starts where the last ended');
  assert.equal(bal(w, o), 800n);
  // The third day's first spend comes late, at day 2.5. Its window is still day 2 to day 3, not day 2.5 to day 3.5.
  w.at(t0 + 2n * DAY + DAY / 2n);
  await spend(w, op, o, 100n);
  assert.equal(w.state().windowFrom.lookup(idOf(w, o)), t0 + 2n * DAY);
  w.at(t0 + 3n * DAY);
  await spend(w, op, o, 100n);
  assert.equal(bal(w, o), 600n);
});

// covers: CC-05@1fe4a5
test('per day: the operator spending the whole cap as early as each window allows, with the laggiest now it may declare, gets seven caps out of a week', async () => {
  const { w, op } = await world();
  const o = await owner(w, { amount: 100_000n, cap: 100n });          // granted at t0, ends at t0 + WEEK
  const t0 = w.now;
  let windows = 0;
  for (let k = 0n; t0 + k * DAY < t0 + WEEK; k++) {
    w.at(t0 + k * DAY + SLACK - 1n);
    await spend(w, op, o, 100n, person().addr, w.now - SLACK + 1n);
    windows++;
    assert.ok(await refused(() => w.build(op, 'spend', idOf(w, o), 1n, person().addr, w.now - SLACK + 1n), /over the cap/));
  }
  w.at(t0 + WEEK);
  assert.ok(await refused(() => w.build(op, 'spend', idOf(w, o), 1n, person().addr, w.now - SLACK + 1n), /permit has ended/));
  assert.equal(windows, 7);
  assert.equal(bal(w, o), 100_000n - 700n, 'cap × ⌈week / day⌉');
});

// covers: CC-05@1fe4a5
test('per day: a spend in the grant\'s own block that declares the laggiest now opens no extra window: still seven caps in a week (review A3 round 2, N-2)', async () => {
  const { w, op } = await world();
  const o = await owner(w, { amount: 100_000n, cap: 100n });          // granted at t0, declared t0
  const t0 = w.now;
  await spend(w, op, o, 100n, person().addr, t0 - SLACK + 1n);        // same block, a now from before the grant
  for (let k = 1n; k < 7n; k++) { w.at(t0 + k * DAY); await spend(w, op, o, 100n); }
  w.at(t0 + WEEK - 1n);                                                // the permit's last second
  assert.ok(await refused(() => w.build(op, 'spend', idOf(w, o), 100n, person().addr, w.now), /over the cap/), 'no eighth window: windows run from the grant, not from a spend declared before it');
  assert.ok(await refused(() => w.build(op, 'spend', idOf(w, o), 100n, person().addr, w.now - SLACK + 1n), /over the cap/), 'nor with the laggiest now');
  assert.equal(bal(w, o), 100_000n - 700n);
});

// covers: CC-05@1fe4a5
test('per day, after a pause of two windows or more, the next window starts at the spend', async () => {
  const { w, op } = await world();
  const o = await owner(w, { cap: 100n });
  const t0 = w.now;
  w.at(t0 + 2n * DAY + 5n * HOUR);
  await spend(w, op, o, 100n);
  assert.equal(w.state().windowFrom.lookup(idOf(w, o)), t0 + 2n * DAY + 5n * HOUR);
  w.wait(DAY - 1n);
  assert.ok(await refused(() => w.build(op, 'spend', idOf(w, o), 1n, person().addr, w.now), /over the cap/));
});

// covers: CC-05@1fe4a5
test('the permit ends at until by block time: a lagging now cannot stretch it', async () => {
  const { w, op } = await world();
  const o = await owner(w, { cap: 100n, len: DAY });
  const until = w.state().permitUntil.lookup(idOf(w, o));
  w.at(until);
  assert.ok(await refused(() => w.build(op, 'spend', idOf(w, o), 1n, person().addr, until - 1n), /permit has ended/));
  w.at(until - 1n);
  await spend(w, op, o, 1n);
});

// covers: CC-05@1fe4a5
test('a new grant replaces the old permit and starts its count again (the owner\'s own choice)', async () => {
  const { w, op } = await world({ window: 0n });
  const o = await owner(w, { cap: 100n });
  await spend(w, op, o, 100n);
  await w.call(o, 'grant', 50n, w.now + DAY, w.now);
  await spend(w, op, o, 50n);
  assert.ok(await refused(() => w.build(op, 'spend', idOf(w, o), 1n, person().addr, w.now), /over the cap/));
});

// covers: CC-05@1fe4a5
test('KNOWN: lowering a cap by granting again races the operator; revoke first, then grant', async () => {
  const { w, op } = await world({ window: 0n });
  const o = await owner(w, { cap: 500n });
  const lower = await w.build(o, 'grant', 10n, w.now + DAY, w.now);   // the owner means "10 from now on"
  await spend(w, op, o, 500n);                                         // the operator spends the old cap first
  assert.equal(w.land(lower), true, 'the grant reads nothing the operator writes, so it lands, and starts the count again');
  await spend(w, op, o, 10n);
  assert.equal(bal(w, o), 490n, '510 went, against an intended cap of 10');
  // Revoke first: a spend landed before the revoke is the old cap's last, and the new grant counts from nothing spent.
  const v = await owner(w, { cap: 500n });
  await w.call(v, 'revoke', w.now);
  assert.ok(await refused(() => w.build(op, 'spend', idOf(w, v), 1n, person().addr, w.now), /permit has ended/));
  await w.call(v, 'grant', 10n, w.now + DAY, w.now);
});

// ---------- revoke, and the races ----------

// covers: CC-06@0eb77b
test('revoke takes a checked time too: not ahead of the block, not staler than clockSlack', async () => {
  const { w } = await world();
  const o = await owner(w, { cap: 100n });
  assert.ok(await refused(() => w.build(o, 'revoke', w.now + 1n), /in the future/));
  assert.ok(await refused(() => w.build(o, 'revoke', w.now - SLACK), /stale/));
});

// covers: CC-06@0eb77b, CC-01@1121dc
test('I5: a spend the operator lands first cannot make a revoke built before it stale, nor push it past its budget', async () => {
  const { w, op } = await world();
  const o = await owner(w, { cap: 100n });
  const rv = await w.build(o, 'revoke', w.now);
  await spend(w, op, o, 10n);                                   // the operator lands first
  assert.equal(w.land(rv), true, 'it reads nothing a spend writes, and its writes cost the same after one');
  assert.ok(await refused(() => w.build(op, 'spend', idOf(w, o), 1n, person().addr, w.now), /permit has ended/));
  assert.equal(w.state().permitUntil.lookup(idOf(w, o)), 0n);
});

// covers: CC-06@0eb77b
test('KNOWN: a stranger\'s first deposit landing before a revoke can push it past its budget (a map it reads grew); it is not stale, and rebuilt it lands', async () => {
  const { w, op } = await world();
  const o = await owner(w, { cap: 100n });
  const rv = await w.build(o, 'revoke', w.now);
  const s = person();
  await w.call(s, 'deposit', s.addr, 5n, w.now);                // no grant: a first deposit alone, landed first
  assert.equal(w.land(rv), false, 'past the budget it declared');
  const again = await w.build(o, 'revoke', w.now);              // rebuilt on the state now, at its own budget
  assert.equal(w.land(again), true, 'the rebuilt revoke lands');
  assert.equal(w.state().permitUntil.lookup(idOf(w, o)), 0n);
  assert.ok(await refused(() => w.build(op, 'spend', idOf(w, o), 1n, person().addr, w.now), /permit has ended/));
  assert.equal(bal(w, s), 5n, 'the stranger\'s balance is untouched');
  assert.equal(w.state().payTo.lookup(idOf(w, s)).bytes.toString(), s.addr.bytes.toString(), 'and so is its payout address');
});

// covers: CC-06@0eb77b
test('KNOWN: a key that never deposited can land a revoke of its own first (fees only) and push the owner\'s revoke past its budget; not a stale read, and rebuilt it lands', async () => {
  for (const way of ['rebuilt', 'wide']) {
    const { w, op } = await world();
    const o = await owner(w, { cap: 100n });
    const rv = await w.build(o, 'revoke', w.now);
    const s = person();
    await w.call(s, 'revoke', w.now);                           // no deposit, no grant: revoke checks nothing but the time
    assert.equal(w.land(rv), false, 'past the budget it declared');
    assert.equal(bal(w, s), 0n, 'it cost the stranger nothing but the fee');
    if (way === 'rebuilt') assert.equal(w.land(await w.build(o, 'revoke', w.now)), true, 'rebuilt on the state now, at its own budget, it lands');
    else assert.equal(w.land(rv, { wide: true }), true, 'not a stale read: with room to spare the same revoke lands');
    assert.equal(w.state().permitUntil.lookup(idOf(w, o)), 0n, way);
    assert.ok(await refused(() => w.build(op, 'spend', idOf(w, o), 1n, person().addr, w.now), /permit has ended/), way);
  }
});

// covers: CC-06@0eb77b
test('KNOWN: the refusal after a stranger\'s first deposit is the budget, not a stale read: the same revoke with room to spare lands', async () => {
  const { w } = await world();
  const o = await owner(w, { cap: 100n });
  const rv = await w.build(o, 'revoke', w.now);
  const s = person();
  await w.call(s, 'deposit', s.addr, 5n, w.now);
  assert.equal(w.land(rv, { wide: true }), true, 'a stale read is refused however much budget it has (see the withdraw case below); this one lands');
  assert.equal(w.state().permitUntil.lookup(idOf(w, o)), 0n);
});

// covers: CC-01@1121dc, CC-06@0eb77b
test('KNOWN: a spend landed first makes a withdraw built before it stale; the cap bounds it, and a revoke ends it', async () => {
  const { w, op } = await world();
  const o = await owner(w, { cap: 100n });
  const out = await w.build(o, 'withdraw', 1000n, w.now);
  await spend(w, op, o, 1n);                                    // the withdraw read the old balance
  assert.equal(w.land(out, { wide: true }), false, 'a stale read: refused however much budget it had');
  await w.call(o, 'revoke', w.now);
  await w.call(o, 'withdraw', bal(w, o), w.now);
  assert.equal(bal(w, o), 0n);
});

// ---------- the rescue switch ----------

// covers: CC-07@296d97, CC-04@951e19
test('rescue, delay 0: anyone, as soon as no permit is live, and only to the bound address', async () => {
  const { w, op } = await world({ delay: 0n });
  const o = await owner(w, { cap: 100n, len: DAY });
  assert.ok(await refused(() => w.build(NOBODY, 'rescue', idOf(w, o), w.now), /a permit is live/));
  await spend(w, op, o, 100n);
  w.wait(DAY);
  const r = await w.call(NOBODY, 'rescue', idOf(w, o), w.now);
  assert.equal(bal(w, o), 0n);
  paidExactly(r, o.addr, 900n, 'the whole balance, to the bound address only');
  assert.equal(w.holdings(), 0n);
  assert.ok(await refused(() => w.build(NOBODY, 'rescue', idOf(w, o), w.now), /nothing to rescue/), 'once');
  assert.ok(await refused(() => w.build(NOBODY, 'rescue', idOf(w, person()), w.now), /nothing to rescue/), 'a balance that never was');
});

// covers: CC-07@296d97
test('rescue, delay 0: a stranger can send home a balance its owner deposited a minute ago (hall-cage\'s F5, KNOWN there)', async () => {
  const { w } = await world({ delay: 0n });
  const o = await owner(w);
  w.wait(SLACK);
  await w.call(NOBODY, 'rescue', idOf(w, o), w.now);
  assert.equal(bal(w, o), 0n);
});

// covers: CC-07@296d97
test('rescue, delay 3 days: a stranger cannot send home a balance in use; after 3 untouched days with no live permit, anyone can', async () => {
  const { w } = await world();
  const o = await owner(w);
  assert.ok(await refused(() => w.build(NOBODY, 'rescue', idOf(w, o), w.now), /used too recently/), 'F5 closed');
  w.wait(3n * DAY + SLACK - 1n);
  assert.ok(await refused(() => w.build(NOBODY, 'rescue', idOf(w, o), w.now), /used too recently/), 'a second short of rescueDelay + clockSlack');
  w.wait(1n);
  await w.call(NOBODY, 'rescue', idOf(w, o), w.now);
  assert.equal(bal(w, o), 0n);
});

// covers: CC-07@296d97, CC-01@1121dc
test('rescue, delay 3 days: the owner using the balance restarts the wait, and a rescue built before that does not land', async () => {
  const { w } = await world();
  const o = await owner(w);
  w.wait(3n * DAY + SLACK);
  const rs = await w.build(NOBODY, 'rescue', idOf(w, o), w.now);
  await w.call(o, 'withdraw', 1n, w.now);                       // the owner lands first
  assert.equal(w.land(rs, { wide: true }), false, 'it read the old time and balance');
  assert.ok(await refused(() => w.build(NOBODY, 'rescue', idOf(w, o), w.now), /used too recently/));
});

// covers: CC-07@296d97
test('rescue, delay 3 days: a grant restarts the wait, counted from the grant to the second', async () => {
  const { w } = await world();
  const o = await owner(w);
  w.wait(3n * DAY);                                             // SLACK (a minute) short of rescuable
  const tGrant = w.now;
  await w.call(o, 'grant', 100n, tGrant + HOUR, tGrant);       // the owner grants a one-hour permit
  w.at(tGrant + HOUR + 1n);                                     // the permit has ended; the deposit was three days ago
  assert.ok(await refused(() => w.build(NOBODY, 'rescue', idOf(w, o), w.now), /used too recently/), 'the grant restarted the wait');
  w.at(tGrant + 3n * DAY + SLACK - 1n);
  assert.ok(await refused(() => w.build(NOBODY, 'rescue', idOf(w, o), w.now), /used too recently/), 'a second short, counted from the grant');
  w.at(tGrant + 3n * DAY + SLACK);
  await w.call(NOBODY, 'rescue', idOf(w, o), w.now);           // and not a second later than that
  assert.equal(bal(w, o), 0n);
});

// covers: CC-07@296d97
test('rescue, delay 3 days: a top-up deposit restarts the wait, counted from the top-up to the second, and a rescue built before it does not land', async () => {
  const { w } = await world();
  const o = await owner(w);
  w.wait(3n * DAY + SLACK);                                     // rescuable from the first deposit
  const rs = await w.build(NOBODY, 'rescue', idOf(w, o), w.now);
  const tTop = w.now;
  await w.call(o, 'deposit', o.addr, 500n, tTop);               // the owner tops up first
  assert.equal(w.land(rs, { wide: true }), false, 'the rescue read the old time and balance');
  assert.ok(await refused(() => w.build(NOBODY, 'rescue', idOf(w, o), w.now), /used too recently/), 'the top-up restarted the wait');
  w.at(tTop + 3n * DAY + SLACK - 1n);
  assert.ok(await refused(() => w.build(NOBODY, 'rescue', idOf(w, o), w.now), /used too recently/), 'a second short, counted from the top-up');
  w.at(tTop + 3n * DAY + SLACK);
  paidExactly(await w.call(NOBODY, 'rescue', idOf(w, o), w.now), o.addr, 1500n, 'and not a second later: the whole balance, to the bound address');
});

// covers: CC-07@296d97
test('rescue, delay 3 days: a revoke restarts the wait, counted from the revoke to the second', async () => {
  const { w } = await world();
  const o = await owner(w);
  w.wait(3n * DAY);                                             // SLACK short of rescuable from the deposit
  const tRevoke = w.now;
  await w.call(o, 'revoke', tRevoke);                           // no permit was ever granted; the revoke still touches the balance
  w.at(tRevoke + SLACK);                                        // rescuable from the deposit, not from the revoke
  assert.ok(await refused(() => w.build(NOBODY, 'rescue', idOf(w, o), w.now), /used too recently/), 'the revoke restarted the wait');
  w.at(tRevoke + 3n * DAY + SLACK - 1n);
  assert.ok(await refused(() => w.build(NOBODY, 'rescue', idOf(w, o), w.now), /used too recently/), 'a second short, counted from the revoke');
  w.at(tRevoke + 3n * DAY + SLACK);
  await w.call(NOBODY, 'rescue', idOf(w, o), w.now);           // and not a second later than that
  assert.equal(bal(w, o), 0n);
});

// covers: CC-07@296d97
test('rescue: lagging declared times can\'t shorten the wait; in block time it is at least rescueDelay', async () => {
  const { w } = await world();
  const o = person();
  const t0 = w.now;
  await w.call(o, 'deposit', o.addr, 1000n, t0 - SLACK + 1n);   // the touch declares the oldest time it may
  w.at(t0 + 3n * DAY - 1n);                                     // a second short of three days, in block time
  assert.ok(await refused(() => w.build(NOBODY, 'rescue', idOf(w, o), w.now), /used too recently/));
  w.at(t0 + 3n * DAY + 1n);                                     // the deposit's declared time + rescueDelay + clockSlack
  assert.ok(await refused(() => w.build(NOBODY, 'rescue', idOf(w, o), w.now - 1n), /used too recently/), 'a lagging now on the rescue doesn\'t help');
  await w.call(NOBODY, 'rescue', idOf(w, o), w.now);              // three days and a second, in block time
});

// covers: CC-08@f8db12
test('a lost key: the money gets home at most maxGrant + rescueDelay + clockSlack after the owner last acted, whatever the operator does', async () => {
  const { w, op } = await world();
  const o = await owner(w, { cap: 100n });                      // then the key is lost
  const tLast = w.now;
  assert.equal(w.state().maxGrant, WEEK);
  assert.equal(w.state().permitUntil.lookup(idOf(w, o)), tLast + w.state().maxGrant, 'the longest permit this deployment allows');
  for (let d = 0n; d < 6n; d++) { w.at(tLast + d * DAY); await spend(w, op, o, 100n); }  // the operator spends all it may
  w.at(tLast + WEEK - 1n);                                      // and its last spend is the latest it can be: a second before the permit ends
  await spend(w, op, o, 100n);
  const tSpend = w.now;
  w.at(tLast + WEEK);
  assert.ok(await refused(() => w.build(op, 'spend', idOf(w, o), 1n, person().addr, w.now), /permit has ended/));
  assert.ok(await refused(() => w.build(NOBODY, 'rescue', idOf(w, o), w.now), /used too recently/), 'the last spend was a second ago');
  w.at(tSpend + 3n * DAY + SLACK - 1n);
  assert.ok(await refused(() => w.build(NOBODY, 'rescue', idOf(w, o), w.now), /used too recently/), 'a second short of the last touch + rescueDelay + clockSlack');
  w.at(tSpend + 3n * DAY + SLACK);
  const r = await w.call(NOBODY, 'rescue', idOf(w, o), w.now);
  assert.equal(bal(w, o), 0n);
  paidExactly(r, o.addr, 300n, 'what the operator did not spend: 1000 − 7 × 100, to the bound address');
  assert.ok(w.now - tLast <= WEEK + 3n * DAY + SLACK);
});

// ---------- the deployment ----------

// covers: CC-09@58778f
test('the deployment: switches out of range are refused', async () => {
  const bad = [
    [{ window: 600n }, /cap window/], [{ window: 2n * WEEK }, /cap window/], [{ delay: 366n * DAY }, /rescue delay/],
    [{ grant: 600n }, /longest permit/], [{ grant: 91n * DAY }, /longest permit/], [{ slack: 10n }, /clock slack/], [{ slack: 301n }, /clock slack/],
  ];
  for (const [o, why] of bad) assert.ok(await refused(() => world(o), why), String(why));
  assert.ok(await refused(() => makeWorld({ build: mod, witnesses, args: [P.keyId(ZERO), DAY, DAY, WEEK, SLACK] }), /zero key/));
  for (const o of [{ window: 0n }, { window: HOUR }, { window: WEEK }, { delay: 0n }, { delay: 365n * DAY }, { slack: 30n }, { slack: 300n }]) await world(o);
});

// Compiled from the real source, then run with the build under test, so the sweep runs it too.
// covers: CC-09@58778f
test('a first state written by hand with switches out of range takes no money in, and lets no operator act', { timeout: 120_000 }, async () => {
  const setup = '  checkSetup(disclose(operatorId), disclose(window), disclose(delay), disclose(grant), disclose(slack));';
  const planted = (await compileChanged(SOURCE, setup, '')).module;
  const op = person(), o = person();
  const w = await makeWorld({ build: planted, witnesses, args: [opId(op), 60n, 0n, WEEK, SLACK] });   // a 60 s cap window, under the floor
  const real = new mod.Contract(witnesses);
  assert.ok(await refused(() => w.buildWith(real, o, 'deposit', o.addr, 1n, w.now), /cap window/), 'no money in');
  assert.ok(await refused(() => w.buildWith(real, op, 'spend', idOf(w, o), 1n, person().addr, w.now), /cap window/), 'no operator spend');
  assert.ok(await refused(() => w.buildWith(real, o, 'grant', 1n, w.now + DAY, w.now), /cap window/), 'no new permit');
  assert.equal(w.holdings(), 0n);
});

// covers: CC-09@58778f, CC-01@1121dc
test('a first state written by hand with entries in it: none of them can move anyone\'s money, and the first state can\'t name a real owner', { timeout: 120_000 }, async () => {
  // In-range switches, and a balance, a payout address and a live permit planted under an id the deployer chose: as if the
  // deployer were owed 5000. A contract's address hashes its first state, so the deployer can't plant the deposit mark: the
  // best it can do is a mark made without the address (here, with the id in its place).
  const evil = person(), op = person();
  const setup = '  checkSetup(disclose(operatorId), disclose(window), disclose(delay), disclose(grant), disclose(slack));';
  const plant = `${setup}\n  balance.insert(disclose(planted), 5000); payTo.insert(disclose(planted), disclose(addr)); permitUntil.insert(disclose(planted), 4000000000); permitCap.insert(disclose(planted), 5000); spent.insert(disclose(planted), 0); windowFrom.insert(disclose(planted), 0); touched.insert(disclose(planted), 0); born.insert(disclose(planted), bornOf(disclose(planted), disclose(planted)));`;
  const built = (await compileChanged(SOURCE, [
    [setup, plant],
    ['constructor(operatorId: Bytes<32>, window: Uint<64>, delay: Uint<64>, grant: Uint<64>, slack: Uint<64>) {', 'constructor(operatorId: Bytes<32>, window: Uint<64>, delay: Uint<64>, grant: Uint<64>, slack: Uint<64>, planted: Bytes<32>, addr: UserAddress) {'],
  ])).module;
  const pid = P.keyId(evil.sk);
  const w = await makeWorld({ build: built, witnesses, args: [opId(op), DAY, 0n, WEEK, SLACK, pid, evil.addr] });
  const real = new mod.Contract(witnesses);
  const v = person();
  assert.ok(w.land(await w.buildWith(real, v, 'deposit', v.addr, 1000n, w.now)), 'an honest owner deposits 1000');
  assert.equal(w.holdings(), 1000n);
  w.wait(DAY);
  assert.ok(await refused(() => w.buildWith(real, NOBODY, 'rescue', pid, w.now), /not made by a deposit/), 'the planted balance can\'t be rescued to the deployer');
  assert.ok(await refused(() => w.buildWith(real, op, 'spend', pid, 1000n, evil.addr, w.now), /not made by a deposit/), 'nor spent under its planted permit');
  assert.ok(w.land(await w.buildWith(real, v, 'withdraw', 1000n, w.now)), 'and the honest owner gets all of it out');
  assert.equal(w.holdings(), 0n);
  assert.notEqual(Buffer.from(P.ownerId(v.sk, w.self)).toString('hex'), Buffer.from(P.ownerId(v.sk, (await world()).w.self)).toString('hex'), 'an owner\'s id differs per deployment, so it can\'t be planted ahead of one');
});
