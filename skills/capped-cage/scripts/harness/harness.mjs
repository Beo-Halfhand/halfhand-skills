// harness.mjs: the "build now, land later" race harness for any compiled Compact contract, in the simulator.
// No chain, no proofs, no keys. The pattern is hall-cage's world() (test/attacks.test.mjs at e5ce2d1, Apache-2.0),
// made generic. Read references/race-harness.md first.
//
//   const w = await makeWorld({ build: './managed/pot', witnesses, args: [...constructor args] });
//   const tx = await w.build(alice, 'withdraw', 10n);   // built against the state of the moment, not landed
//   await w.call(bob, 'deposit', ...);                   // built and landed at once
//   w.land(tx);                                          // true if the chain would still apply it now
//   await refused(() => w.build(eve, 'withdraw', 1n), /no payout address/);
//
// The simulated chain itself is sim.mjs, next to this file: for the Compact compiler 0.36.1 and compact-runtime 0.21.0, where
// every circuit is async (await build, call and refused). A caller ("who") is the private state your witnesses read,
// e.g. { sk: Uint8Array(32) }. sim.mjs also runs cross-contract calls (makeWorld's `calls`, see example/match.test.mjs) and
// lands each call with the budget the ledger would have declared for it when built. compileChanged compiles a changed source,
// for starting states written by hand and circuits a cheat changed; mutants.mjs is the sweep that proves the tests have teeth.
import { bytes32, makeWorld as simWorld } from './sim.mjs';

export { COMPILER, bytes32, hex, refused, compileChanged, moneyOf, NATIVE, INFRA } from './sim.mjs';

/** sim.mjs's makeWorld, with a deployer that holds a random key unless you pass one. See sim.mjs for the options and the verbs. */
export const makeWorld = (o) => simWorld({ deployer: { sk: bytes32() }, ...o });
