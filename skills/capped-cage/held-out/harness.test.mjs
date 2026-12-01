// Held-out tests for the race harness itself (CC-01, CC-02, CC-03 keys half, CC-14). Spec-only: README + references.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  landed, makeWorld, refused, hex, compileChanged, build, source, load, player, keyWitnesses, paid,
  allowanceWorld, goalWorld, matchWorld, HARNESS_DIR, DAY,
} from './_lib.mjs';

const POT = build('pot');
const potWorld = () => makeWorld({ build: POT, witnesses: keyWitnesses });
const potMod = await load('pot');
const pid = (p) => potMod.pureCircuits.playerId(p.sk);

// covers: CC-01@1121dc
test('CC-01@1121dc stale read: a withdraw built before the same player\'s deposit is refused late, with and without the budget, and changes nothing', async () => {
  const w = await potWorld(); const a = player();
  await w.call(a, 'deposit', a.addr, 100n);
  const out = await w.build(a, 'withdraw', 100n);
  await w.call(a, 'deposit', a.addr, 1n);
  const before = w.holdings();
  assert.equal(w.land(out), false, 'stale read refused');
  assert.ok(w.lastLandError, 'a refusal leaves its reason in lastLandError');
  assert.equal(w.land(out, { wide: true }), false, 'a stale read is refused whatever the budget');
  assert.equal(w.holdings(), before, 'a refused land moves no money');
  assert.equal(w.state().balance.lookup(pid(a)), 101n, 'a refused land writes nothing');
});

// covers: CC-01@1121dc
test('CC-01@1121dc budget: a call pushed past the budget it declared when built is refused by plain land, applies wide, and a rebuild lands', async () => {
  // race-harness.md: with one balance in the map, another player's deposit landing first pushes a withdraw past its budget.
  const w = await potWorld(); const a = player(), b = player();
  await w.call(a, 'deposit', a.addr, 100n);
  const out = await w.build(a, 'withdraw', 100n);
  await w.call(b, 'deposit', b.addr, 5n);
  assert.equal(w.land(out), false, 'over its declared budget: refused');
  assert.match(String(w.lastLandError), /gas|budget/i);
  assert.equal(w.holdings(), 105n, 'nothing left the contract');
  assert.equal(w.land(out, { wide: true }), true, 'with the budget taken out, the reads alone decide, and they still hold');
  assert.equal(w.holdings(), 5n);
  // the same race on a fresh world, fixed the way a real client does: rebuild on the state now
  const v = await potWorld(); const c = player(), d = player();
  await v.call(c, 'deposit', c.addr, 100n);
  const old = await v.build(c, 'withdraw', 100n);
  await v.call(d, 'deposit', d.addr, 5n);
  assert.equal(v.land(old), false);
  assert.equal(v.land(await v.build(c, 'withdraw', 100n)), true, 'rebuilt on the new state, it lands');
});

// covers: CC-01@1121dc
test('CC-01@1121dc time: a transaction built against a block time it can no longer claim is refused when landed later', async () => {
  // "lands ... only if the ledger would still apply it": a declared `now` that has gone stale by landing time must not apply.
  const { w } = await allowanceWorld(); const o = player();
  await w.call(o, 'deposit', o.addr, 100n, w.now);
  const out = await w.build(o, 'withdraw', 10n, w.now);
  w.wait(10n * 60n);
  assert.equal(w.land(out), false, 'declared time is 10 minutes stale at landing (clockSlack 60 s)');
  assert.equal(w.land(out, { wide: true }), false, 'and not a budget matter');
  assert.equal(w.holdings(), 100n);
});

// covers: CC-01@1121dc
test('CC-01@1121dc money: a payout of more than the contract holds is refused, from a first state with a balance and no money behind it', async () => {
  // A hand-written first state for pot: a balance of 1000 under the attacker's id, no tokens (the ledger refuses a deploy carrying tokens).
  const src = source('pot');
  const { build: planted } = await compileChanged(src, 'import CompactStandardLibrary;',
    'import CompactStandardLibrary;\nconstructor(pid: Bytes<32>, to: Bytes<32>) { balance.insert(disclose(pid), 1000); payTo.insert(disclose(pid), UserAddress { bytes: disclose(to) }); }');
  const atk = player(), honest = player();
  const w = await makeWorld({ build: planted, witnesses: keyWitnesses, args: [pid(atk), atk.addr.bytes] });
  const real = new potMod.Contract(keyWitnesses);
  assert.equal(w.holdings(), 0n, 'a deploy carries no money');
  assert.ok(w.land(await w.buildWith(real, honest, 'deposit', honest.addr, 100n)));
  assert.equal(w.holdings(), 100n);
  const steal = await w.buildWith(real, atk, 'withdraw', 1000n);   // the circuit sees a balance of 1000
  assert.equal(w.land(steal), false, 'sends 1000 while the contract holds 100: refused');
  assert.equal(w.land(steal, { wide: true }), false, 'refused whatever the budget');
  assert.equal(w.holdings(), 100n, 'no money moved');
  assert.equal(w.state().balance.lookup(pid(atk)), 1000n, 'the refused land wrote nothing');
  assert.equal(w.state().balance.lookup(pid(honest)), 100n);
});

// covers: CC-02@81ce7f
test('CC-02@81ce7f a transaction lands once: a repeat, a landed call() result, and copies of it are all refused', async () => {
  const w = await potWorld(); const a = player();
  const dep = await w.call(a, 'deposit', a.addr, 100n);
  assert.equal(w.land(dep), false, 'a call() result has already landed');
  assert.equal(w.holdings(), 100n);
  const out = await w.build(a, 'withdraw', 10n);
  const shallow = { ...out };
  const sameProto = Object.assign(Object.create(Object.getPrototypeOf(out)), out);
  const deepish = { ...out, trace: [...out.trace], gas: Array.isArray(out.gas) ? [...out.gas] : { ...out.gas } };
  assert.equal(w.land(out), true);
  assert.equal(w.land(out), false, 'landing it again');
  assert.equal(w.land(out, { wide: true }), false, 'landing it again, wide');
  for (const [name, copy] of [['shallow', shallow], ['same prototype', sameProto], ['copied arrays', deepish]]) {
    assert.equal(landed(w, copy), false, `a ${name} copy of a landed transaction`);
    assert.equal(landed(w, copy, { wide: true }), false, `a ${name} copy, wide`);
  }
  assert.equal(w.holdings(), 90n, 'paid out once');
  assert.equal(w.state().balance.lookup(pid(a)), 90n);
});

// covers: CC-02@81ce7f
test('CC-02@81ce7f a copy landed first uses the transaction up: the original is then refused', async () => {
  const w = await potWorld(); const a = player();
  await w.call(a, 'deposit', a.addr, 100n);
  const out = await w.build(a, 'withdraw', 10n);
  const copy = { ...out, trace: [...out.trace] };
  const first = landed(w, copy), second = landed(w, out);
  assert.equal(Number(first) + Number(second), 1, `exactly one of copy and original lands (copy ${first}, original ${second})`);
  assert.equal(w.holdings(), 90n);
});

// covers: CC-02@81ce7f
test('CC-02@81ce7f a transaction lands only on the deployment it was built for: not on a twin deployment, not on another contract', async () => {
  const A = await potWorld(), B = await potWorld(); const a = player();
  assert.notEqual(A.address, B.address, 'two deployments, two addresses');
  await A.call(a, 'deposit', a.addr, 100n);
  await B.call(a, 'deposit', a.addr, 100n);          // the same player, the same state, on B
  const out = await A.build(a, 'withdraw', 100n);
  assert.equal(landed(B, out), false, 'built on A, refused on B');
  assert.equal(landed(B, out, { wide: true }), false, 'and wide');
  assert.equal(B.holdings(), 100n);
  assert.equal(B.state().balance.lookup(pid(a)), 100n);
  const dep = await B.build(player(), 'deposit', addrOf(), 5n);   // a deposit built on B
  assert.equal(landed(A, dep), false, 'a deposit built on B cannot land on A');
  assert.equal(A.holdings(), 100n);
  const { w: other } = await allowanceWorld();
  assert.equal(landed(other, out), false, 'nor on a different contract');
  assert.equal(A.land(out), true, 'and it still lands where it was built');
});
const addrOf = () => player().addr;

// covers: CC-03@0889d4
test('CC-03@0889d4 a contract built without keys cannot be called: makeWorld refuses it in calls, and a call to an undeclared world does not land', async () => {
  // A goal deployment compiled with --skip-zk (compileChanged with a change that changes nothing builds without keys).
  const { build: noKeys } = await compileChanged(source('goal'), 'pragma language_version', 'pragma language_version');
  const G = await load('goal-keys');
  const k = () => ({ sk: player().sk });
  const ids = [k(), k(), k(), k(), k(), k()].map((x) => G.pureCircuits.keyId(x.sk));
  const gw = { organiserKey: ({ privateState: p }) => [p, p.sk], memberKey: ({ privateState: p }) => [p, p.sk], auditorKey: ({ privateState: p }) => [p, p.sk], myOpening: ({ privateState: p }) => [p, p.opening], openings: ({ privateState: p }) => [p, p.openings], uses: ({ privateState: p }) => [p, p.uses] };
  const bare = await makeWorld({ build: noKeys, witnesses: gw, args: [ids[0], ids[1], ids.slice(2), 1500n, 1000n, DAY, DAY, 60n] });
  let threw = null;
  try { await matchWorld({ goalAddr: bare.self, calls: [bare], now: bare.now }); } catch (e) { threw = e; }
  assert.ok(threw, 'makeWorld must refuse a called world that was built without keys');
  assert.match(threw.message, /key/i);
  // and a match whose goal world was never passed in `calls` cannot reach it
  const g = await goalWorld();
  const { m } = await matchWorld({ goalAddr: g.goal.self, calls: [], now: g.goal.now });
  await m.call({}, 'fund', 10n);
  await g.run('met');
  let ran = true; try { await m.call({}, 'release'); } catch { ran = false; }
  assert.equal(ran, false, 'no world to call: the release does not run');
  assert.equal(m.holdings(), 10n);
});

// covers: CC-14@7afd5c
test('CC-14@7afd5c the stack: compiler 0.36.1 output, compact-runtime 0.21.0, Node 22 or newer, and npm test passes', async () => {
  const H = await import('../scripts/harness/harness.mjs');
  assert.equal(H.COMPILER, '0.36.1', 'the harness names Compact 0.36.1');
  const ls = spawnSync('npm', ['ls', '@midnight-ntwrk/compact-runtime', '--json'], { cwd: HARNESS_DIR, encoding: 'utf8' });
  const dep = JSON.parse(ls.stdout).dependencies['@midnight-ntwrk/compact-runtime'];
  assert.equal(dep.version, '0.21.0');
  const major = Number(process.versions.node.split('.')[0]);
  assert.ok(major >= 22, `Node ${process.versions.node} is 22 or newer (Node 22 itself is not tested on this machine)`);
  const run = spawnSync('npm', ['test'], { cwd: HARNESS_DIR, encoding: 'utf8', timeout: 300000, env: Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('NODE_TEST'))) });
  const out = run.stdout + run.stderr;
  assert.equal(run.status, 0, out.slice(-2000));
  assert.match(out, /(#|ℹ) pass 54\b/, 'the 54 tests the README names');
  assert.match(out, /(#|ℹ) fail 0\b/);
});
