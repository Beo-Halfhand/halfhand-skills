// sim.mjs: a simulated chain for one compiled Compact contract. No chain, no proofs, no keys.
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
// With this runtime every circuit is async, so build and call return promises: await them. A caller ("who") is the private
// state your witnesses read, e.g. { sk: Uint8Array(32) }.
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createConstructorContext, createCircuitContext, createInitialQueryContext, sampleContractAddress, CostModel } from '@midnight-ntwrk/compact-runtime';

/** The compiler this layer was checked with. Scripts pass it as `compact compile +<COMPILER> …`, so your default compiler doesn't matter. */
export const COMPILER = '0.36.1';

const COIN = '00'.repeat(32); // a coin public key; the simulator doesn't check it
// The budget a replayed transaction declares. Time and bytes written are ceilings, set far above anything a test uses. Bytes
// deleted is a floor: a transaction may not claim more deleting than it does, so the only claim that always holds is none.
// (With compact-runtime 0.16.0 a large number here was accepted; with 0.21.0 it rejects every replay as "ran out of gas budget".)
const WIDE_GAS = { readTime: 10n ** 12n, computeTime: 10n ** 12n, bytesWritten: 10n ** 9n, bytesDeleted: 0n };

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
 * @param {bigint} [o.time]        starting block time in seconds (default 1_900_000_000n)
 */
export async function makeWorld({ build, witnesses, args = [], deployer = {}, address = sampleContractAddress(), time = 1_900_000_000n }) {
  const mod = typeof build === 'string' ? await loadBuild(build) : build;
  const contract = new mod.Contract(witnesses);
  const init = await contract.initialState(createConstructorContext(deployer, COIN), ...args);
  let state = init.currentContractState.data; // the public state, as the chain holds it
  let now = BigInt(time);

  const w = {
    module: mod,
    address,
    /** This contract's address as the 32 bytes `kernel.self().bytes` gives a circuit. */
    self: new Uint8Array(Buffer.from(address, 'hex')),
    get now() { return now; },
    /** Move the block clock. Keep it going up: the chain's does. */
    at(t) { now = BigInt(t); return w; },
    wait(s) { now += BigInt(s); return w; },
    /**
     * Run a circuit as `who` against the current state and block time. Rejects if an assert fails (refused when built).
     * Changes nothing. The result carries `.circuit` and `.proofData` (input, output, publicTranscript,
     * privateTranscriptOutputs, and the state before and after as initialQueryContext and finalQueryContext).
     */
    build(who, circuit, ...a) { return w.buildWith(contract, who, circuit, ...a); },
    /** The same, with another contract's code (a cheat build, a changed circuit) on this state: `w.buildWith(new cheat.Contract(witnesses), who, circuit, ...)`. */
    async buildWith(c, who, circuit, ...a) {
      const fn = c.impureCircuits[circuit];
      if (!fn) throw new Error(`no circuit ${circuit}`);
      const ctx = createCircuitContext({ circuitId: circuit, contractAddress: address, coinPublicKeyOrZswapState: COIN, contractState: state, privateState: who, time: Number(now) });
      const r = await fn(ctx, ...a);
      const trace = r.context.callProofDataTrace;
      if (!trace?.length) throw new Error(`${circuit} left no proof data: the compiled code has changed shape, so this layer would test nothing`);
      r.proofData = trace[trace.length - 1]; // the call itself is the last entry
      r.circuit = circuit;
      return r;
    },
    /** Build and land at once. */
    async call(who, circuit, ...a) { const r = await w.build(who, circuit, ...a); state = r.proofData.finalQueryContext.state; return r; },
    /** Replay something built earlier against the state now, as the chain would. true = it applied; false = the chain would reject it. */
    land(built) {
      if (!built?.proofData?.finalQueryContext) throw new Error('not a built transaction: pass what an awaited w.build or w.buildWith returned');
      const qc = createInitialQueryContext(state, address, Number(now));
      try {
        const after = qc.runTranscript({ gas: WIDE_GAS, effects: built.proofData.finalQueryContext.effects, program: built.proofData.publicTranscript }, CostModel.initialCostModel());
        state = after.state;
        return true;
      } catch { return false; }
    },
    /** The public ledger, as the compiled `ledger()` reads it. */
    state: () => mod.ledger(state),
  };
  return w;
}

// A mistake in the test itself must fail the test, not count as a refusal.
const setupError = (e) => /^(no circuit |not a built transaction)/.test(String(e?.message ?? e)) || e instanceof TypeError || e instanceof ReferenceError;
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
