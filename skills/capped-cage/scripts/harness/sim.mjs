// sim.mjs: a simulated chain for compiled Compact contracts. No chain, no proofs, no keys of anyone's.
//
// For code compiled by the Compact compiler 0.36.1, which needs compact-runtime 0.21.0. The compiler and the runtime go
// together: the compiled contract/index.js names the runtime it was built for and refuses another.
//
// The same file, byte for byte, ships in two halfhand skills: capped-cage (scripts/harness/sim.mjs) and sealed-count-proof
// (scripts/kit/sim.mjs). Change it in both or in neither; the repo's check fails when they differ.
//
//   const w = await makeWorld({ build: './managed/pot', witnesses, args: [...constructor args] });
//   const tx = await w.build(alice, 'withdraw', 10n);   // built against the state of the moment, not landed
//   await w.call(bob, 'deposit', ...);                   // built and landed at once
//   w.land(tx);                                          // true if the chain would still apply it now
//   await refused(() => w.build(eve, 'withdraw', 1n), /no payout address/);
//
// Cross-contract calls (ledger 9): deploy the contract that is called first, then pass it in `calls`:
//
//   const g = await makeWorld({ build: './managed/goal-keys', witnesses: gw, args: [...] }); // compiled WITH keys
//   const m = await makeWorld({ build: './managed/match', witnesses: {}, args: [{ bytes: g.self }, ...], calls: [g] });
//   await m.call(anyone, 'release');   // runs goal's circuit inside, on g's state; lands both contracts' parts together
//
// With this runtime every circuit is async, so build and call return promises: await them. A caller ("who") is the private
// state your witnesses read, e.g. { sk: Uint8Array(32) }.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  createConstructorContext, createCircuitContext, createInitialQueryContext, sampleContractAddress, CostModel,
  ContractOperation, ContractState,
} from '@midnight-ntwrk/compact-runtime';

/** The compiler this layer was checked with. Scripts pass it as `compact compile +<COMPILER> …`, so your default compiler doesn't matter. */
export const COMPILER = '0.36.1';

const COIN = '00'.repeat(32); // a coin public key; the simulator doesn't check it
const PARENT = '00'.repeat(32); // the block a transaction is built on. One simulated chain has one; it pins where a callee's state is read
// The budget a transaction declares, per contract call, is fixed when it is built: what that call's transcript costs when run
// once against the state it was built on, with the ledger's own margins (midnight-ledger, ledger/src/construct.rs,
// gas_heuristic): read and compute time and net bytes written ×1.2, bytes deleted ×0.95. Time and writes are ceilings;
// deletes are a floor, because a call may not claim more deleting than it does. So a call built when it would delete
// something, landing after someone else deleted it first, is refused, as on chain. (The runtime's own running total,
// context.gasCosts, is not that figure: it charges each small query separately and counts several times the bytes.)
const declared = (c) => {
  const time = (x) => (BigInt(x) * 6n) / 5n;                // ×1.2, rounded down as the ledger does
  const up = (x) => (x * 6n + 4n) / 5n;                      // ×1.2, rounded up
  const w = BigInt(c.bytesWritten), d = BigInt(c.bytesDeleted);
  const churned = w < d ? w : d;
  return { readTime: time(c.readTime), computeTime: time(c.computeTime), bytesWritten: churned + up(w - churned), bytesDeleted: (d * 19n) / 20n };
};
// land(tx, { wide: true }) replays with this instead: ceilings far above anything a test uses and no deletes claimed, so only
// the reads and checks decide. Use it to tell a cost difference from a stale read; say so if a test depends on it.
// The kernel's balance checks (unshieldedBalanceGte and the like) read the block context's balance: give it the holdings.
const withBalance = (qc, holdings) => {
  const b = qc.block;
  b.balance = new Map([...holdings].map(([k, v]) => [tokenOf(k), v]));
  qc.block = b;
  return qc;
};
const WIDE_GAS = { readTime: 10n ** 12n, computeTime: 10n ** 12n, bytesWritten: 10n ** 9n, bytesDeleted: 0n };
// Each built transaction gets an id the chain would know it by. It is not enumerable, so a copy ({ ...tx }) has none and is
// refused: a copy of a transaction is the same transaction, and the chain applies it once.
const TX_ID = Symbol('sim.txId');
let txCount = 0;
const landed = new Set(); // ids of transactions already applied (the chain's replay protection)
// Tokens a contract holds. A deployment starts with none (the ledger refuses a deploy that carries a balance), and an
// output the contract can't cover is refused, as the ledger refuses one. Keys are `${tag}:${raw}`, values bigints.
const tokenKey = (t) => `${t.tag}:${t.raw}`;
const tokenOf = (k) => { const i = k.indexOf(':'); return { tag: k.slice(0, i), raw: k.slice(i + 1) }; };
/** What one call moves: tokens in (received) and out (sent, with where to), from its effects. */
const flows = (e) => {
  const f = e.finalQueryContext.effects;
  const inn = new Map(), out = new Map(), to = [];
  for (const [t, a] of f.unshieldedInputs ?? []) inn.set(tokenKey(t), (inn.get(tokenKey(t)) ?? 0n) + BigInt(a));
  for (const [t, a] of f.unshieldedOutputs ?? []) out.set(tokenKey(t), (out.get(tokenKey(t)) ?? 0n) + BigInt(a));
  for (const [[t, dest], a] of f.claimedUnshieldedSpends ?? []) to.push({ token: tokenKey(t), to: dest, amount: BigInt(a) });
  return { inn, out, to };
};
/** The native token's key, as `tokenKey` writes it (unshielded, all zeros). */
export const NATIVE = 'unshielded:' + '00'.repeat(32);
/** What a built transaction's own call received and sent: { received, sent: [{ to: hex, amount }] }, native token only. */
export function moneyOf(built) {
  if (!built?.proofData?.finalQueryContext) throw new Error('not a built transaction: pass what an awaited w.build or w.buildWith returned');
  const { inn, to } = flows(built.proofData);
  const hexOf = (d) => (typeof d?.address === 'string' ? d.address : Buffer.from(d?.address ?? d?.bytes ?? []).toString('hex'));
  return { received: inn.get(NATIVE) ?? 0n, sent: to.filter((x) => x.token === NATIVE).map((x) => ({ to: hexOf(x.to), kind: x.to?.tag, amount: x.amount })) };
}

export const bytes32 = () => new Uint8Array(randomBytes(32));
export const hex = (u) => Buffer.from(u).toString('hex');
/** Import the contract module from a folder `compact compile` wrote (it holds contract/index.js). */
export const loadBuild = (build) => import(pathToFileURL(path.resolve(build, 'contract/index.js')).href);

/**
 * A simulated chain for one deployment.
 * @param {object} o
 * @param {string|object} o.build  folder `compact compile` wrote, or an already imported module
 * @param {object} o.witnesses     your witness functions, as the compiled Contract expects them
 * @param {Array}  [o.args]        constructor arguments, in order
 * @param {object} [o.deployer]    private state for the constructor (default {})
 * @param {string} [o.address]     contract address, hex (default: a sample). Two worlds with two addresses = two deployments
 * @param {bigint} [o.time]        starting block time in seconds (default 1_900_000_000n). Ignored with `calls`: the clock is theirs
 * @param {Array}  [o.calls]       other worlds this contract calls (cross-contract calls). They must share one clock, and this
 *                                 world joins it. Each must be a build compiled with keys (without --skip-zk): the runtime checks
 *                                 that the code it runs is the code deployed there, by verifier key, as the chain would
 */
export async function makeWorld({ build, witnesses, args = [], deployer = {}, address = sampleContractAddress(), time = 1_900_000_000n, calls = [] }) {
  const mod = typeof build === 'string' ? await loadBuild(build) : build;
  const contract = new mod.Contract(witnesses);
  const init = await contract.initialState(createConstructorContext(deployer, COIN), ...args);
  let state = init.currentContractState.data; // the public state, as the chain holds it
  // The deployment as the chain holds it, operations and all. A build with keys/ gets its real verifier keys, so another
  // contract can call this one; without them, a call into this contract is refused (the runtime finds no key).
  const deployed = init.currentContractState;
  const keyDir = typeof build === 'string' ? path.resolve(build, 'keys') : null;
  const hasKeys = !!keyDir && existsSync(keyDir);
  if (hasKeys) {
    for (const id of deployed.operations()) {
      const f = path.join(keyDir, `${typeof id === 'string' ? id : Buffer.from(id).toString()}.verifier`);
      if (!existsSync(f)) continue;
      const op = new ContractOperation();
      op.verifierKey = new Uint8Array(readFileSync(f));
      deployed.setOperation(id, op);
    }
  }
  const byAddress = new Map(); // every world this one can reach, by address: itself and everything it calls, transitively
  for (const c of calls) {
    if (!c?._sim) throw new Error('calls: pass worlds made by makeWorld');
    if (!c._sim.hasKeys) throw new Error(`calls: the world at ${c.address} was built without keys (--skip-zk), so no contract can call it. Compile it without --skip-zk`);
    for (const [a, x] of c._sim.byAddress) byAddress.set(a, x);
  }
  const clock = calls.length ? calls[0]._sim.clock : { now: BigInt(time) };
  for (const c of calls) if (c._sim.clock !== clock) throw new Error('calls: the worlds you call must share one clock (make each later one with calls: [the earlier])');

  const w = {
    module: mod,
    address,
    /** This contract's address as the 32 bytes `kernel.self().bytes` gives a circuit, and the `{ bytes }` a contract-type argument takes. */
    self: new Uint8Array(Buffer.from(address, 'hex')),
    get now() { return clock.now; },
    /** Move the block clock (shared with every world this one calls or is called by). Keep it going up: the chain's does. */
    at(t) { clock.now = BigInt(t); return w; },
    wait(s) { clock.now += BigInt(s); return w; },
    /**
     * Run a circuit as `who` against the current state and block time. Rejects if an assert fails (refused when built).
     * Changes nothing. The result carries `.circuit`, `.proofData` (this contract's call: input, output, publicTranscript,
     * privateTranscriptOutputs, and the state before and after as initialQueryContext and finalQueryContext) and `.trace`
     * (every call in the transaction, callees first, this contract's last).
     */
    build(who, circuit, ...a) { return w.buildWith(contract, who, circuit, ...a); },
    /** The same, with another contract's code (a cheat build, a changed circuit) on this state: `w.buildWith(new cheat.Contract(witnesses), who, circuit, ...)`. */
    async buildWith(c, who, circuit, ...a) {
      const fn = c.impureCircuits[circuit];
      if (!fn) throw new Error(`no circuit ${circuit}`);
      const crossContract = byAddress.size > 1 ? {
        stateProvider: { async getContractState(_block, a) { return byAddress.get(a)?.deployedState(); } },
        moduleProvider: { resolve: (a) => (byAddress.has(a) ? async () => byAddress.get(a).module : undefined) },
      } : undefined;
      const ctx = createCircuitContext({ circuitId: circuit, contractAddress: address, coinPublicKeyOrZswapState: COIN, contractState: state, privateState: who, time: Number(clock.now), parentBlockHash: PARENT, crossContract });
      withBalance(ctx.callContext.currentQueryContext, self.holdings);   // what the kernel's balance checks see
      const r = await fn(ctx, ...a);
      const trace = r.context.callProofDataTrace;
      if (!trace?.length) throw new Error(`${circuit} left no proof data: the compiled code has changed shape, so this layer would test nothing`);
      r.proofData = trace[trace.length - 1]; // the call itself is the last entry; calls it made come before it
      if (r.proofData.contractAddress !== undefined && r.proofData.contractAddress !== address) throw new Error(`${circuit}: the last call in the trace is not this contract's, so this layer would test the wrong call`);
      r.trace = trace;
      r.circuit = circuit;
      r.from = address;
      for (const e of trace) {
        const a = e.contractAddress ?? address;
        if (a !== address && !direct.has(a)) throw new Error(`${circuit}: a nested cross-contract call (through ${a}), which this layer does not model: it would name the wrong caller`);
      }
      r.gas = trace.map((e) => declared(measure(e, Number(clock.now))));   // one declared budget per call, in trace order
      Object.defineProperty(r, TX_ID, { value: ++txCount, enumerable: false });
      return r;
    },
    /** Build and land at once. */
    async call(who, circuit, ...a) {
      const r = await w.build(who, circuit, ...a);
      const money = holdingsAfter(r.trace);
      if (money.error) throw new Error(`the chain would refuse this ${circuit}: ${money.error}`);
      for (const e of r.trace) worldAt(e).setState(e.finalQueryContext.state);
      for (const [x, h] of money.next) x.holdings = h;
      landed.add(r[TX_ID]);
      return r;
    },
    /**
     * Replay something built earlier against the state now, with the budget it declared when built, as the chain would.
     * true = it applied; false = the chain would reject it, and `w.lastLandError` says why. A transaction that has already
     * landed (by land or by call) is refused the second time, as the chain refuses a repeat. A transaction with cross-contract
     * calls lands whole or not at all: each contract's part is replayed against that contract's state now, and if any part
     * fails, no contract changes. What it doesn't model: fees, the transaction's time-to-live, other transactions' effects on
     * coins, and how the chain matches a call to its callee (by communication commitment).
     */
    land(built, { wide = false } = {}) {
      if (!built?.proofData?.finalQueryContext || !Array.isArray(built.trace) || !Array.isArray(built.gas) || built.gas.length !== built.trace.length) throw new Error('not a built transaction: pass what an awaited w.build or w.buildWith returned');
      if (built.from !== address) throw new Error(`this transaction was built at ${built.from}; land it on that world`);
      if (built[TX_ID] === undefined) throw new Error('not a built transaction but a copy of one: a copy is the same transaction, and the chain applies it once. Land the original');
      w.lastLandError = undefined;
      if (landed.has(built[TX_ID])) { w.lastLandError = 'already landed: the chain refuses a transaction it has applied'; return false; }
      const next = new Map(); // address -> state after this transaction's parts so far
      const held = new Map(); // world -> its holdings after this transaction's parts so far
      for (const [i, e] of built.trace.entries()) {
        const x = worldAt(e);
        const a = e.contractAddress ?? address;
        if (!Array.isArray(e.publicTranscript) || !e.finalQueryContext?.effects) throw new Error('not a built transaction: a call in its trace has no transcript');
        const gas = wide ? WIDE_GAS : built.gas[i];
        const before = next.has(a) ? next.get(a) : x.getState();
        const caller = a === address ? undefined : { tag: 'contract', address };
        const h = held.get(x) ?? x.holdings;   // each call sees what its contract holds at its turn, as the ledger's call context does
        const qc = withBalance(createInitialQueryContext(before, a, Number(clock.now), PARENT, caller), h);
        try {
          const after = qc.runTranscript({ gas, effects: e.finalQueryContext.effects, program: e.publicTranscript }, CostModel.initialCostModel());
          next.set(a, after.state);
        } catch (err) { w.lastLandError = `${a === address ? 'this contract' : a}: ${String(err?.message ?? err)}`; return false; }
        const money = moveMoney(h, e, x === self ? 'this contract' : a);
        if (money.error) { w.lastLandError = money.error; return false; }
        held.set(x, money.holdings);
      }
      for (const [a, s] of next) (a === address ? self : byAddress.get(a)).setState(s);
      for (const [x, h] of held) x.holdings = h;
      landed.add(built[TX_ID]);
      return true;
    },
    /** Why the last land() returned false (the chain's own words), or undefined. */
    lastLandError: undefined,
    /** Tokens this contract holds now (default: the native token), from every landed transaction's inputs and outputs. */
    holdings: (token = NATIVE) => self.holdings.get(token) ?? 0n,
    /** The public ledger, as the compiled `ledger()` reads it. */
    state: () => mod.ledger(state),
  };
  const direct = new Set(calls.map((c) => c.address));
  const self = {
    module: mod, hasKeys, clock, byAddress, holdings: new Map(),
    getState: () => state,
    setState: (s) => { state = s; },
    deployedState: () => {
      const cs = new ContractState();
      cs.data = state;
      for (const id of deployed.operations()) cs.setOperation(id, deployed.operation(id));
      cs.balance = new Map([...self.holdings].map(([k, v]) => [tokenOf(k), v]));   // what a callee's balance checks see when it is called
      return cs;
    },
  };
  byAddress.set(address, self);
  Object.defineProperty(w, '_sim', { value: self, enumerable: false });
  // What one call's transcript costs, run once in the ledger's gather mode (the same operations, results left open) on the
  // state the call was built on.
  const measure = (e, time) => {
    const a = e.contractAddress ?? address;
    const qc = withBalance(createInitialQueryContext(e.initialQueryContext.state, a, time, PARENT, a === address ? undefined : { tag: 'contract', address }), worldAt(e).holdings);
    const ops = e.publicTranscript.map((o) => (o && typeof o === 'object' && o.popeq ? { popeq: { cached: o.popeq.cached, result: null } } : o));
    return qc.query(ops, CostModel.initialCostModel()).gasCost;
  };
  // One call's money: its inputs come in, then its outputs must be covered by what its contract then holds.
  const moveMoney = (holdings, e, who) => {
    const h = new Map(holdings);
    const { inn, out } = flows(e);
    for (const [k, v] of inn) h.set(k, (h.get(k) ?? 0n) + v);
    for (const [k, v] of out) {
      const have = h.get(k) ?? 0n;
      if (have < v) return { error: `${who} holds ${have} of ${k === NATIVE ? 'the native token' : k} and this sends ${v}` };
      h.set(k, have - v);
    }
    return { holdings: h };
  };
  // Each contract's holdings after a transaction's calls, in order.
  const holdingsAfter = (trace) => {
    const next = new Map();
    for (const e of trace) {
      const x = worldAt(e);
      const m = moveMoney(next.get(x) ?? x.holdings, e, x === self ? 'this contract' : e.contractAddress);
      if (m.error) return { error: m.error };
      next.set(x, m.holdings);
    }
    return { next };
  };
  const worldAt = (e) => {
    const a = e.contractAddress ?? address;
    const x = a === address ? self : byAddress.get(a);
    if (!x) throw new Error(`the transaction touches ${a}, which is not this world or one it calls`);
    return x;
  };
  return w;
}

// A mistake in the test itself must fail the test, not count as a refusal. A cross-contract call that can't be bound to the
// callee's code (a world not passed in `calls`, a build without keys, a changed callee) is a setup mistake too.
const setupError = (e) => /^(no circuit |not a built transaction|calls: |this transaction was built at |\S+ left no proof data|\S+: the last call in the trace)/.test(String(e?.message ?? e)) || e instanceof TypeError || e instanceof ReferenceError || e?.isModuleResolutionError === true;
const judge = (e, expect) => {
  if (setupError(e)) throw e;
  const msg = String(e?.message ?? e);
  if (expect && !expect.test(msg)) throw new Error(`refused, but not for the expected reason (${expect}): ${msg}`);
  return true;
};
const unawaited = new Map(); // refusals asked for and never awaited: each would pass a test without having run
let warned = false;
process.on('exit', () => {
  if (!unawaited.size || warned) return;
  warned = true;
  console.error(`sim.mjs: ${unawaited.size} refused(...) call(s) were never awaited, so they checked nothing. Write "await refused(...)". First one:\n${[...unawaited.values()][0]}`);
  process.exitCode = 1;
});
/**
 * `await refused(() => w.build(...), /the assert's message/)`: true if the work throws or rejects, which is what an honest
 * client sees when the contract's own code refuses. Pass `expect`, a regex for the assert's message, so a refusal for some
 * other reason (a wrong argument, a typo) doesn't pass for the one you mean. A misspelt circuit, or a TypeError in the test,
 * is thrown on, not counted. It must be awaited: one that is not makes the process exit with an error.
 */
export function refused(f, expect) {
  const key = Symbol('refused');
  unawaited.set(key, new Error('refused() called here').stack.split('\n').slice(2, 5).join('\n'));
  const p = (async () => { try { await f(); return false; } catch (e) { return judge(e, expect); } })();
  p.catch(() => {}); // a setup error surfaces when awaited; never as a stray unhandled rejection
  return { then(ok, bad) { unawaited.delete(key); return p.then(ok, bad); } };
}

/** Every error that says the test layer itself failed (not the contract) starts with this, so mutants.mjs never counts it as a catch. */
export const INFRA = '[kit-infra]';

// ---------- changed builds: a real compile of a changed source ----------

// Scratch folders are per process (two test runs at once must not write each other's files) and are removed when it exits.
const RUN = `${process.pid}-${randomBytes(3).toString('hex')}`;
const HERE = path.dirname(fileURLToPath(import.meta.url));
const scratch = new Set();
process.on('exit', () => { for (const d of scratch) rmSync(d, { recursive: true, force: true }); });
/** Remove this folder when the process exits. For scratch builds of your own. */
export const removeOnExit = (dir) => { scratch.add(dir); return dir; };
/** A fresh scratch folder name next to this file, under managed/ (where Node finds the runtime this folder installs). */
export const scratchDir = (kind) => removeOnExit(path.join(HERE, 'managed', `.${kind}-${RUN}-${scratch.size}`));

/**
 * A real compile of a changed source, with --skip-zk. Two forms:
 *   compileChanged(source, from, to, { out })          `from` replaced once by `to`
 *   compileChanged(source, [[from, to], ...], { out }) several changes
 * Each `from` must appear exactly once; `to` is taken literally. Returns { module, build }. `out` defaults to a scratch
 * folder under <this folder>/managed/, removed on exit. Build with the changed module on a real deployment's state, or make a
 * world from it: a starting state written by hand, or a house running its own circuit.
 */
export async function compileChanged(source, from, to, opts) {
  const many = Array.isArray(from);
  const changes = many ? from : [[from, to]];
  const out = (many ? to : opts)?.out;
  let text = readFileSync(source, 'utf8');
  for (const [f, t] of changes) {
    const n = text.split(f).length - 1;
    if (n !== 1) throw new Error(`the change no longer applies: "${f.slice(0, 60)}" appears ${n} times in ${source}, needs exactly 1`);
    text = text.replace(f, () => t);
  }
  const dir = out ?? scratchDir('changed');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'src.compact'), text);
  try { execFileSync('compact', ['compile', `+${COMPILER}`, '--skip-zk', path.join(dir, 'src.compact'), path.join(dir, 'out')], { stdio: 'pipe' }); }
  catch (e) { throw new Error(`${INFRA} compileChanged: the compile failed, which says nothing about the contract under test: ${String(e.stderr ?? e.message).trim().split('\n').slice(-3).join(' / ')}`); }
  return { module: await loadBuild(path.join(dir, 'out')), build: path.join(dir, 'out') };
}
