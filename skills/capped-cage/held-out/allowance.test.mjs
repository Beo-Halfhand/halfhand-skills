// Held-out tests for the allowance example (CC-04 … CC-09). Spec-only: README, references/allowance.md, race-harness.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  makeWorld, refused, hex, compileChanged, build, source, load, player, addr, keyWitnesses, paid, received,
  tryBuild, tryCall, landed, allowanceWorld, DAY, HOUR, SLACK,
} from './_lib.mjs';

const LAG = SLACK - 1n;   // the laggiest declared `now` the clock check lets through (a lag of exactly clockSlack is refused)
const BIG = 1_000_000_000n;

// The largest amount the operator can spend right now with this declared time (0 if none).
async function maxSpend(w, op, owner, to, now, hi) {
  if (!(await tryBuild(w, op, 'spend', owner, 1n, to, now))) return 0n;
  if (await tryBuild(w, op, 'spend', owner, hi, to, now)) return hi;
  let lo = 1n, h = hi;
  while (h - lo > 1n) { const mid = (lo + h) / 2n; if (await tryBuild(w, op, 'spend', owner, mid, to, now)) lo = mid; else h = mid; }
  return lo;
}

// A greedy operator: at each block time (rising), with each declared time it may use, spends as much as it can.
async function greedy(w, op, owner, to, times, cap) {
  let total = 0n;
  for (const T of [...new Set(times.map(String))].map(BigInt).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))) {
    if (T < w.now) continue;
    w.at(T);
    for (const n of [T - LAG, T]) {
      const amt = await maxSpend(w, op, owner, to, n, cap);
      if (amt === 0n) continue;
      const tx = await w.call(op, 'spend', owner, amt, to, n);
      const sent = paid(tx).reduce((s, [, a]) => s + a, 0n);
      assert.equal(sent, amt, 'a spend pays exactly what it names');
      total += amt;
    }
  }
  return total;
}
const ceilDiv = (a, b) => (a + b - 1n) / b;

// covers: CC-04@951e19
test('CC-04@951e19 the first deposit fixes the payout address: no later deposit can move it, not even from a zero balance; withdraw and rescue pay only there', async () => {
  const { w, idOf } = await allowanceWorld({ delay: 0n });
  const o = player(), other = addr();
  await w.call(o, 'deposit', o.addr, 100n, w.now);
  assert.ok(await refused(() => w.build(o, 'deposit', other, 1n, w.now)), 'a second deposit naming another address');
  const out = await w.call(o, 'withdraw', 100n, w.now);
  assert.deepEqual(paid(out), [[hex(o.addr.bytes), 100n]], 'withdraw pays the whole amount to the bound address, nowhere else');
  assert.equal(w.state().balance.lookup(idOf(o)), 0n);
  assert.ok(await refused(() => w.build(o, 'deposit', other, 50n, w.now)), 'emptied, the address is still bound');
  await w.call(o, 'deposit', o.addr, 70n, w.now);
  // a stranger's deposits bind the stranger's own id, never the owner's
  const s = player();
  await w.call(s, 'deposit', s.addr, 5n, w.now);
  assert.equal(hex(w.state().payTo.lookup(idOf(o)).bytes), hex(o.addr.bytes));
  w.wait(10n * DAY);
  const r = await w.call(s, 'rescue', idOf(o), w.now);
  assert.deepEqual(paid(r), [[hex(o.addr.bytes), 70n]], 'a stranger\'s rescue pays the owner\'s bound address, the whole balance');
  assert.equal(w.holdings(), 5n, 'only the stranger\'s own 5 is left');
});

// covers: CC-05@1fe4a5
test('CC-05@1fe4a5 the operator spends only under a live permit its owner granted: not without one, not as another key, not from another owner, not after revoke or after until', async () => {
  const op = player();
  const { w, idOf } = await allowanceWorld({ op });
  const a = player(), b = player(), s = player(), to = addr();
  await w.call(a, 'deposit', a.addr, 1000n, w.now);
  await w.call(b, 'deposit', b.addr, 1000n, w.now);
  assert.ok(await refused(() => w.build(op, 'spend', idOf(a), 1n, to, w.now)), 'no permit yet');
  // a stranger "granting" writes only its own id's permit (and has no deposit)
  await tryCall(w, s, 'grant', 1000n, w.now + DAY, w.now);
  assert.ok(await refused(() => w.build(op, 'spend', idOf(a), 1n, to, w.now)), 'a stranger cannot grant for the owner');
  const until = w.now + 2n * DAY;
  await w.call(a, 'grant', 100n, until, w.now);
  assert.ok(await refused(() => w.build(s, 'spend', idOf(a), 1n, to, w.now)), 'another key with a live permit in place');
  assert.ok(await refused(() => w.build(a, 'spend', idOf(a), 1n, to, w.now)), 'not even the owner\'s own key as operator');
  assert.ok(await refused(() => w.build(op, 'spend', idOf(b), 1n, to, w.now)), 'a\'s permit does not open b\'s balance');
  assert.ok(await tryBuild(w, op, 'spend', idOf(a), 1n, to, w.now), 'the permit works');
  // just past until in block time, a declared time still before until (a lag the clock check allows) does not stretch the permit
  w.at(until + 1n);
  assert.equal(await tryBuild(w, op, 'spend', idOf(a), 1n, to, until - 1n), null, 'block until + 1, declared until − 1');
  // past until by more than clockSlack, no declared time it may use is inside the permit
  w.at(until + SLACK);
  for (const n of [w.now, w.now - LAG]) assert.equal(await tryBuild(w, op, 'spend', idOf(a), 1n, to, n), null, `after until (declared ${w.now - n} s behind)`);
  // a fresh permit, then a revoke
  await w.call(a, 'grant', 100n, w.now + DAY, w.now);
  await w.call(a, 'revoke', w.now);
  for (const n of [w.now, w.now - LAG]) assert.equal(await tryBuild(w, op, 'spend', idOf(a), 1n, to, n), null, 'after revoke');
  assert.equal(w.holdings(), 2000n, 'nothing left');
});

// covers: CC-05@1fe4a5
test('CC-05@1fe4a5 cap window 0: a greedy operator using every second it can around each day, with the laggiest time it may declare, takes no more than the cap over a week', async () => {
  const op = player();
  const { w, idOf } = await allowanceWorld({ op, window: 0n });
  const o = player(), to = addr(), cap = 100n;
  await w.call(o, 'deposit', o.addr, BIG, w.now);
  const g = w.now, until = g + 7n * DAY;
  await w.call(o, 'grant', cap, until, g);
  const times = [];
  for (let k = 0n; k <= 7n; k++) for (const d of [-61n, -60n, -59n, -1n, 0n, 1n, 59n, 60n, HOUR, 12n * HOUR]) times.push(g + k * DAY + d);
  const total = await greedy(w, op, idOf(o), to, times.filter((t) => t >= g), cap);
  assert.ok(total <= cap, `cap window 0: lost ${total}, cap ${cap}`);
  assert.equal(total, cap, 'the greedy operator is not vacuous: it does take the cap');
  assert.equal(w.holdings(), BIG - total, 'holdings agree with what was paid');
});

// covers: CC-05@1fe4a5
test('CC-05@1fe4a5 a daily window: a greedy operator probing both sides of every window end, with lagging declared times, takes at most cap × ⌈(until − grant) / window⌉ (a whole week, and 2.5 days)', async () => {
  for (const len of [7n * DAY, 5n * DAY / 2n]) {
    const op = player();
    const { w, idOf } = await allowanceWorld({ op, window: DAY });
    const o = player(), to = addr(), cap = 100n;
    await w.call(o, 'deposit', o.addr, BIG, w.now);
    const g = w.now, until = g + len;
    await w.call(o, 'grant', cap, until, g);
    const times = [];
    for (let k = 0n; k <= 8n; k++) for (const d of [-61n, -60n, -59n, -2n, -1n, 0n, 1n, 2n, 58n, 59n, 60n, 61n, 12n * HOUR]) times.push(g + k * DAY + d);
    times.push(until - 1n, until, until + LAG - 1n, until + LAG);
    const total = await greedy(w, op, idOf(o), to, times.filter((t) => t >= g), cap);
    const bound = cap * ceilDiv(until - g, DAY);
    assert.ok(total <= bound, `permit of ${len} s: lost ${total}, bound ${bound}`);
    assert.ok(total >= bound - cap, `the greedy operator is not vacuous: it took ${total}`);
  }
});

// covers: CC-05@1fe4a5
test('CC-05@1fe4a5 a daily window with pauses: skipping windows and spending at odd offsets does not beat cap × ⌈length / window⌉', async () => {
  const patterns = [
    [0n, 2n * DAY + DAY / 2n, 3n * DAY + DAY / 2n - 1n, 3n * DAY + DAY / 2n, 4n * DAY + DAY / 2n, 5n * DAY + DAY / 2n, 6n * DAY + DAY / 2n, 7n * DAY - 1n],
    [DAY - 1n, DAY, 3n * DAY + 1n, 4n * DAY + 1n, 5n * DAY, 6n * DAY + 1n, 7n * DAY - 2n],
    [DAY / 2n, 3n * DAY - 1n, 3n * DAY + 59n, 4n * DAY + 59n, 5n * DAY + 59n, 6n * DAY + 59n, 7n * DAY + 58n],
  ];
  for (const pat of patterns) {
    const op = player();
    const { w, idOf } = await allowanceWorld({ op, window: DAY });
    const o = player(), to = addr(), cap = 100n;
    await w.call(o, 'deposit', o.addr, BIG, w.now);
    const g = w.now, until = g + 7n * DAY;
    await w.call(o, 'grant', cap, until, g);
    const total = await greedy(w, op, idOf(o), to, pat.map((d) => g + d), cap);
    assert.ok(total <= 7n * cap, `pattern ${pat.join(',')}: lost ${total}, bound ${7n * cap}`);
  }
});

// covers: CC-06@136962
test('CC-06@136962 a revoke built before the operator\'s spends still lands under its own budget: first spends that grow every map, for 0 to 4 other owners', async () => {
  for (let others = 0; others <= 4; others++) {
    const op = player();
    const { w, idOf } = await allowanceWorld({ op });
    const v = player(), to = addr();
    await w.call(v, 'deposit', v.addr, 1000n, w.now);
    await w.call(v, 'grant', 100n, w.now + DAY, w.now);
    const os = Array.from({ length: others }, player);
    for (const p of os) { await w.call(p, 'deposit', p.addr, 1000n, w.now); await w.call(p, 'grant', 100n, w.now + DAY, w.now); }
    const rev = await w.build(v, 'revoke', w.now);                          // built now, before any spend
    await w.call(op, 'spend', idOf(v), 40n, to, w.now);                      // the operator lands first: its first spend from v
    for (const p of os) await w.call(op, 'spend', idOf(p), 100n, to, w.now); // first spends from every other owner
    await w.call(op, 'spend', idOf(v), 60n, to, w.now);                      // and the rest of v's cap
    assert.equal(w.land(rev), true, `with ${others} other owners the revoke lands (plain budget): ${w.lastLandError ?? ''}`);
    assert.equal(await tryBuild(w, op, 'spend', idOf(v), 1n, to, w.now), null, 'and the permit is over');
  }
});

// covers: CC-06@136962
test('CC-06@136962 the owner can revoke at any time: with a live permit, an expired one, none ever granted, and right after the operator\'s spend in the same second', async () => {
  const op = player();
  const { w, idOf } = await allowanceWorld({ op });
  const o = player(), to = addr();
  await w.call(o, 'deposit', o.addr, 1000n, w.now);
  assert.ok(await tryCall(w, o, 'revoke', w.now), 'no permit ever granted');
  await w.call(o, 'grant', 100n, w.now + HOUR, w.now);
  w.wait(2n * HOUR);
  assert.ok(await tryCall(w, o, 'revoke', w.now), 'an expired permit');
  await w.call(o, 'grant', 100n, w.now + DAY, w.now);
  const rev = await w.build(o, 'revoke', w.now - LAG);    // a laggy client
  await w.call(op, 'spend', idOf(o), 100n, to, w.now);
  assert.equal(w.land(rev), true, 'a live permit, the cap just spent: ' + (w.lastLandError ?? ''));
  assert.ok(await tryCall(w, o, 'revoke', w.now), 'and again');
});

const freshGrant = async (w) => { const p = player(); await w.call(p, 'deposit', p.addr, 1n, w.now); await w.call(p, 'grant', 1n, w.now + DAY, w.now); };
const revokeSetup = async (pre) => {
  const op = player();
  const { w, idOf } = await allowanceWorld({ op });
  const v = player();
  await w.call(v, 'deposit', v.addr, 1000n, w.now);
  await w.call(v, 'grant', 100n, w.now + DAY, w.now);
  for (let i = 0; i < pre; i++) await freshGrant(w);
  return { w, idOf, op, v };
};

// covers: CC-06@136962
test('CC-06@136962 another owner\'s grant landing first can push a revoke past its budget, and only that (never a stale read), and the rebuilt revoke lands, at permit-map sizes 1 to 12', async () => {
  for (let pre = 0; pre <= 11; pre++) {
    const { w, idOf, op, v } = await revokeSetup(pre); const to = addr();
    const rev = await w.build(v, 'revoke', w.now);
    await freshGrant(w);                                     // the operator, as a fresh owner, lands a grant first
    await w.call(op, 'spend', idOf(v), 10n, to, w.now);      // and a spend, which must not matter
    if (!w.land(rev)) {
      assert.match(String(w.lastLandError), /gas budget/, `size ${pre + 1}: refused only for the budget, not a stale read`);
      assert.equal(w.land(await w.build(v, 'revoke', w.now)), true, `size ${pre + 1}: the revoke rebuilt on the state now lands`);
    }
    assert.equal(await tryBuild(w, op, 'spend', idOf(v), 1n, to, w.now), null, `size ${pre + 1}: the permit is over`);
  }
});

// covers: CC-06@136962 (the cap bounds what the operator can spend meanwhile; a rebuild with nothing landed first lands)
test('CC-06@136962 an attacker landing a fresh owner\'s grant before every rebuilt revoke, with the operator spending all it can between tries: the operator gets no more than the cap, and a rebuild with nothing ahead of it lands', async () => {
  const cap = 100n;
  let refusals = 0;
  for (let seed = 0; seed < 6; seed++) for (let pre = 5; pre <= 9; pre++) {
    const op = player();
    const { w, idOf } = await allowanceWorld({ op, window: 0n });
    const v = player(), to = addr();
    await w.call(v, 'deposit', v.addr, 1000n, w.now);
    await w.call(v, 'grant', cap, w.now + DAY, w.now);
    for (let i = 0; i < pre; i++) await freshGrant(w);
    let took = 0n, done = false;
    for (let i = 0; i < 4 && !done; i++) {
      const rev = await w.build(v, 'revoke', w.now);
      await freshGrant(w);
      const amt = await maxSpend(w, op, idOf(v), to, w.now, cap);
      if (amt > 0n) { await w.call(op, 'spend', idOf(v), amt, to, w.now); took += amt; }
      done = w.land(rev);
      if (!done) { refusals++; assert.match(String(w.lastLandError), /gas budget/, 'refused only for the budget'); }
    }
    if (!done) assert.equal(w.land(await w.build(v, 'revoke', w.now)), true, `size ${pre + 1}: a rebuild with nothing landed first lands`);
    assert.ok(took <= cap, `size ${pre + 1}: the operator took ${took} while the revoke was held off, cap ${cap}`);
    assert.equal(w.state().balance.lookup(idOf(v)), 1000n - took);
    assert.equal(await tryBuild(w, op, 'spend', idOf(v), 1n, to, w.now), null, 'the permit is over');
  }
  assert.ok(refusals > 0, 'the attack did push some revokes past their budget (the test is not vacuous)');
});

// covers: CC-07@296d97
test('CC-07@296d97 rescue (3 days): before rescueDelay since the last touch nobody else can, whatever the touch was and however laggy its time; a live permit blocks it; then anyone sends the whole balance to the payout address', async () => {
  const op = player(); const delay = 3n * DAY;
  const { w, idOf } = await allowanceWorld({ op, delay });
  const o = player(), s = player(), to = addr();
  await w.call(o, 'deposit', o.addr, 1000n, w.now);
  const strangerCant = async (label) => {
    for (const n of [w.now, w.now - LAG]) assert.equal(await tryBuild(w, s, 'rescue', idOf(o), n), null, `${label} (declared ${w.now - n} s behind)`);
    assert.equal(await tryBuild(w, op, 'rescue', idOf(o), w.now), null, `${label}: the operator either`);
  };
  // each kind of touch restarts the wait; the touch declares the laggiest time it may
  const touches = [
    ['deposit', null, () => w.call(o, 'deposit', o.addr, 1n, w.now - LAG)],
    ['withdraw', null, () => w.call(o, 'withdraw', 1n, w.now - LAG)],
    ['grant', null, () => w.call(o, 'grant', 10n, w.now + HOUR, w.now - LAG)],
    // a permit that is still live at the spend and over well before the check
    ['spend', () => w.call(o, 'grant', 10n, w.now + delay + 20n * 60n, w.now), () => w.call(op, 'spend', idOf(o), 1n, to, w.now - LAG)],
    ['revoke', null, () => w.call(o, 'revoke', w.now - LAG)],
  ];
  for (const [name, prep, touch] of touches) {
    if (prep) await prep();
    w.wait(delay + 10n * 60n);
    const at = w.now;
    await touch();
    w.at(at + delay - 1n);
    await strangerCant(`one second short of rescueDelay after a ${name}`);
  }
  // a live permit blocks a rescue however long the balance sat
  w.wait(delay + DAY);
  await w.call(o, 'grant', 10n, w.now + 7n * DAY, w.now);
  w.wait(7n * DAY - 1n);
  await strangerCant('a live permit');
  // then the permit ends, and the wait runs from the grant (the last touch): long past
  w.wait(HOUR);
  const bal = w.state().balance.lookup(idOf(o));
  const r = await w.call(s, 'rescue', idOf(o), w.now);
  assert.deepEqual(paid(r), [[hex(o.addr.bytes), bal]], 'the whole balance, to the bound address');
  assert.equal(w.state().balance.lookup(idOf(o)), 0n);
  assert.equal(w.holdings(), 0n);
});

// covers: CC-07@296d97
test('CC-07@296d97 rescue (3 days): the wait is rescueDelay + clockSlack in declared time, and at least rescueDelay in block time, for every mix of lagging touch and lagging rescue', async () => {
  const delay = 3n * DAY;
  for (const touchLag of [0n, LAG]) for (const rescueLag of [0n, LAG]) {
    const { w, idOf } = await allowanceWorld({ delay });
    const o = player(), s = player();
    const tb = w.now, tn = tb - touchLag;
    await w.call(o, 'deposit', o.addr, 1000n, tn);
    const ready = tn + delay + SLACK;                      // the first declared time a rescue may use
    const at = async (block) => { w.at(block); const n = block - rescueLag; return { n, tx: await tryBuild(w, s, 'rescue', idOf(o), n) }; };
    const lbl = `touch lag ${touchLag}, rescue lag ${rescueLag}`;
    // never before rescueDelay in block time
    let r = await at(tb + delay - 1n);
    assert.equal(r.tx, null, `${lbl}: block time rescueDelay − 1 s after the touch`);
    // one second short in declared time
    r = await at(ready - 1n + rescueLag);
    assert.equal(r.tx, null, `${lbl}: declared time 1 s short of rescueDelay + clockSlack`);
    // exactly there
    r = await at(ready + rescueLag);
    assert.ok(r.tx, `${lbl}: declared time exactly rescueDelay + clockSlack after the touch's`);
    assert.ok(w.now - tb >= delay, `${lbl}: at least rescueDelay in block time`);
    assert.equal(w.land(r.tx), true);
    assert.deepEqual(paid(r.tx), [[hex(o.addr.bytes), 1000n]], `${lbl}: the whole balance, to the bound address`);
  }
});

// covers: CC-07@296d97
test('CC-07@296d97 a stranger\'s rescue built when it was allowed does not land after the owner touches the balance', async () => {
  const { w, idOf } = await allowanceWorld({ delay: 3n * DAY });
  const o = player(), s = player();
  await w.call(o, 'deposit', o.addr, 1000n, w.now);
  w.wait(4n * DAY);
  const r = await w.build(s, 'rescue', idOf(o), w.now);
  await w.call(o, 'deposit', o.addr, 1n, w.now);
  assert.equal(landed(w, r), false, 'refused after a deposit landed first');
  assert.equal(landed(w, r, { wide: true }), false, 'and not a budget matter');
  w.wait(4n * DAY);
  const r2 = await w.build(s, 'rescue', idOf(o), w.now - LAG);   // allowed again, built with a laggy time
  await w.call(o, 'withdraw', 1n, w.now);                         // the owner lands first
  assert.equal(landed(w, r2), false);
  assert.equal(w.holdings(), 1000n);
});

// covers: CC-08@f8db12
test('CC-08@f8db12 a lost key: whatever the operator does at the end of the permit, the balance goes home by maxGrant + rescueDelay + clockSlack after the owner last acted (daily cap and per-permit cap)', async () => {
  for (const window of [DAY, 0n]) {
    const op = player(); const delay = 3n * DAY, maxGrant = 7n * DAY;
    const { w, idOf } = await allowanceWorld({ op, window, delay, maxGrant });
    const o = player(), s = player(), to = addr();
    await w.call(o, 'deposit', o.addr, 10_000n, w.now);
    const last = w.now;
    await w.call(o, 'grant', 100n, last + maxGrant, last);   // the owner's last act: the longest permit there is
    // the operator spends 1 at every moment it can around the permit's end, with every declared time it may use
    let spends = 0;
    for (let b = last + maxGrant - 3n; b <= last + maxGrant + SLACK + 2n; b++) {
      w.at(b);
      for (const n of [b - LAG, b]) if (await tryCall(w, op, 'spend', idOf(o), 1n, to, n)) spends++;
    }
    const deadline = last + maxGrant + delay + SLACK;
    w.at(deadline);
    for (const n of [w.now, w.now - LAG]) assert.equal(await tryBuild(w, op, 'spend', idOf(o), 1n, to, n), null, 'the operator cannot act any more');
    const bal = w.state().balance.lookup(idOf(o));
    assert.ok(bal > 0n);
    const r = await w.build(s, 'rescue', idOf(o), w.now);
    assert.equal(w.land(r), true, `window ${window}: rescue at the bound (after ${spends} late spends): ${w.lastLandError ?? ''}`);
    assert.deepEqual(paid(r), [[hex(o.addr.bytes), bal]]);
  }
});

// covers: CC-09@58778f
test('CC-09@58778f a first state written with switches out of range takes no money in and lets no operator act (window 5 s; window longer than maxGrant)', async () => {
  const real = await load('allowance');
  for (const bad of ['capWindow = 5;', `capWindow = ${8n * DAY};`]) {
    const { build: b } = await compileChanged(source('allowance'), 'capWindow = disclose(window);', bad);
    const op = player();
    const w = await makeWorld({ build: b, witnesses: keyWitnesses, args: [real.pureCircuits.keyId(op.sk), DAY, 3n * DAY, 7n * DAY, SLACK] });
    assert.notEqual(w.state().capWindow, DAY, 'the planted switch is on the ledger');
    const C = new real.Contract(keyWitnesses);
    const o = player();
    const tryWith = async (...a) => { try { return await w.buildWith(C, ...a); } catch { return null; } };
    assert.equal(await tryWith(o, 'deposit', o.addr, 100n, w.now), null, `${bad}: deposit refused`);
    assert.equal(await tryWith(o, 'grant', 10n, w.now + DAY, w.now), null, `${bad}: grant refused`);
    assert.equal(await tryWith(op, 'spend', real.pureCircuits.ownerId(o.sk, w.self), 1n, addr(), w.now), null, `${bad}: spend refused`);
    assert.equal(w.holdings(), 0n);
  }
});

// covers: CC-09@58778f
test('CC-09@58778f entries written into the first state (balance, payout, an endless permit, an old touch, a fake born mark) cannot move an honest owner\'s money', async () => {
  const real = await load('allowance');
  const plant = 'capWindow = disclose(window); const pid = pad(32, "planted"); balance.insert(pid, 100); payTo.insert(pid, UserAddress { bytes: pad(32, "planted-to") }); permitUntil.insert(pid, 18446744073709551615); permitCap.insert(pid, 1000000); spent.insert(pid, 0); windowFrom.insert(pid, 0); touched.insert(pid, 0); born.insert(pid, pad(32, "born"));';
  const { build: b } = await compileChanged(source('allowance'), 'capWindow = disclose(window);', plant);
  const op = player();
  const w = await makeWorld({ build: b, witnesses: keyWitnesses, args: [real.pureCircuits.keyId(op.sk), DAY, 3n * DAY, 7n * DAY, SLACK] });
  const pid = new Uint8Array(32); pid.set(new TextEncoder().encode('planted'));
  assert.equal(w.state().balance.lookup(pid), 100n, 'the planted balance is there');
  const C = new real.Contract(keyWitnesses);
  const go = async (...a) => { try { const tx = await w.buildWith(C, ...a); return w.land(tx) ? tx : null; } catch { return null; } };
  const o = player(), s = player(), atk = addr();
  assert.ok(await go(o, 'deposit', o.addr, 500n, w.now), 'an honest owner deposits 500');
  assert.equal(w.holdings(), 500n);
  for (const amt of [1n, 100n]) assert.equal(await go(op, 'spend', pid, amt, atk, w.now), null, `the operator spends ${amt} under the planted permit`);
  assert.equal(await go(s, 'rescue', pid, w.now), null, 'a rescue of the planted balance');
  w.wait(30n * DAY);
  assert.equal(await go(op, 'spend', pid, 1n, atk, w.now), null, 'later: spend');
  assert.equal(await go(s, 'rescue', pid, w.now), null, 'later: rescue');
  assert.equal(w.holdings(), 500n, 'none of the honest 500 moved');
  const out = await go(o, 'withdraw', 500n, w.now);
  assert.ok(out, 'the honest owner still takes all 500 out');
  assert.deepEqual(paid(out), [[hex(o.addr.bytes), 500n]]);
});
