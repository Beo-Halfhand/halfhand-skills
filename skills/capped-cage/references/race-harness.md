# The race harness: build now, land later

Front-running and griefing are about **order**: two transactions built against the same state, and the attacker's lands first. A unit test that calls circuits one after another can't show that. hall-cage's tests can, with no chain: they build a transaction against the state of the moment, keep it, let other transactions land, and then replay the kept one against the state as it is now, the way the chain would.

The code is `world()` in [`test/attacks.test.mjs`](https://github.com/Beo-Halfhand/hall-cage/blob/e5ce2d1f2a657cb00fce8e9a8828a5e5f3a4d614/test/attacks.test.mjs#L32-L61) at `e5ce2d1`. Read it there. What follows explains its parts.

## The three verbs

| Verb | Does | Changes the state? |
|---|---|---|
| `build(who, circuit, ...args)` | runs the compiled circuit as `who` (their private state supplies the `secretKey()` witness) against the current state and block time. Returns the result, including the public transcript and its effects. Throws if an `assert` fails, which is the "refused when built" case | no |
| `call(who, circuit, ...args)` | `build`, then adopt its resulting state: built and landed at once | yes |
| `land(built)` | replays `built`'s public transcript and effects against the **current** state with `QueryContext.runTranscript`. Returns `true` if it applied, `false` if the chain would reject it now | yes, if it applied |

Plus `at(t)` to move the block clock, and read helpers (`bal`, `seat`, `state`).

## Writing a race

These lines are hall-cage's, from before circuits were async. With the template, put `await` in front of each `w.build` and `w.call`.

```text
const victim = w.build(player, 'stand', table, w.now);     // the player's transaction, built now
w.call(judge, 'settleBatch', ..., w.now);                   // the attacker lands first
assert.ok(w.land(victim), 'the stand still lands');         // the chain runs the player's against the new state
```

And the other direction, for a transaction that **must not** land late:

```text
const prepared = depositOf(w, loser, 1n);   // built while not seated
sit(w, loser, 1, ...);                       // then sits and loses
assert.equal(w.land(prepared), false);       // the old deposit can't sneak in
```

Every attack test asserts both halves: the attack failed **and** the honest transaction landed.

## What the replay needs

hall-cage's harness at the pin is written for compact-runtime 0.16.0 (Compact 0.31.1 output). The template in this skill does the same job on the current pair, Compact 0.36.1 and compact-runtime 0.21.0, and the runtime changed in between. Both, side by side:

| Step | At the pin (runtime 0.16.0) | The template (runtime 0.21.0, [`sim.mjs`](../scripts/harness/sim.mjs)) |
|---|---|---|
| Starting state | `contract.initialState(createConstructorContext(...))`, at once | the same call, **awaited** |
| The context a `build` runs in | `createCircuitContext(address, coinPublicKey, state, privateState, ..., blockTimeSeconds)` | `createCircuitContext({ circuitId, contractAddress, coinPublicKeyOrZswapState, contractState, privateState, time })` |
| Running the circuit | `contract.impureCircuits[name](ctx, ...args)`, at once | the same call, **awaited**: every circuit is async |
| What was built | `result.proofData` and `result.context.currentQueryContext` | the last entry of `result.context.callProofDataTrace`: its `publicTranscript`, and the state before and after as `initialQueryContext` and `finalQueryContext` |
| `land` | `new QueryContext(state, address)` with the block time set, then `runTranscript({ gas, effects, program }, CostModel.initialCostModel())` | `createInitialQueryContext(state, address, time)`, then the same `runTranscript`. A throw means "rejected" |
| The `gas` in that call | any large numbers | time and bytes written are ceilings; **bytes deleted is a floor**. Declare more deleting than the transaction does and every replay is rejected as `ran out of gas budget`. `sim.mjs` declares 0 |

These are checked against the two runtimes named, by running them. They're not promised stable across versions: when you change compiler, expect to re-check this layer.

## Using the template

[`scripts/harness/`](../scripts/harness/) is the same harness made generic, so you don't need hall-cage's workspace:

```sh
cp -R <this skill>/scripts/harness my-cage-tests && cd my-cage-tests
npm ci --ignore-scripts          # compact-runtime 0.21.0, from the lockfile, for Compact 0.36.1 output
npm run compile:example          # compact compile +0.36.1 --skip-zk example/pot.compact example/managed/pot
npm test                         # 4 tests, all pass
```

Needs Node 22+ and the Compact compiler 0.36.1 installed (`compact update 0.36.1 --no-set-default` leaves your default compiler alone; the scripts ask for `+0.36.1` by name).

Checked 28 November 2026 with Compact 0.36.1 and compact-runtime 0.21.0, on Node 26 (macOS arm64) and Node 22 (Linux, in a container): 4 of 4 pass, including a withdraw that lands across another player's deposit and one that does not land across the same player's.

For your contract: compile it with `--skip-zk` into a folder, then `await makeWorld({ build: '<that folder>', witnesses, args: [<constructor args>] })`. A caller is the private state your witnesses read.

- **Await everything that runs a circuit**: `await w.build(...)`, `await w.call(...)`. `w.land(tx)` and `w.state()` answer at once.
- **Refusals**: `assert.ok(await refused(() => w.build(who, 'circuit', ...), /the assert's message/))`. Give the regex, so a refusal for another reason doesn't pass for the one you mean. A misspelt circuit name is thrown on, not counted. An unawaited `refused(...)` would pass any `assert.ok`, so the harness ends the run with an error if one is left unawaited.
- `harness.mjs` is a thin front for `sim.mjs`, the simulated chain. The same `sim.mjs`, byte for byte, ships in the [sealed-count-proof](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/sealed-count-proof) skill's kit, which adds a circuit checker and a mutant sweep on top.

**Compiler and runtime go together.** The generated `contract/index.js` checks the compact-runtime version it was built for and refuses another. Compact 0.36.1 output needs compact-runtime 0.21.0; 0.31.1 output needs 0.16.0 (hall-cage pins it in `contracts/package.json` for this reason). `sim.mjs` is written for 0.21.0. With another compiler, set `@midnight-ntwrk/compact-runtime` in `package.json` to the version your output names when it refuses, and re-check the four example tests before you trust anything else.

## Limits of the simulator

- **No proofs.** The tests check the circuit's logic and transcript, not that a proof verifies. hall-cage checks the proof side separately with the zkir checker (`test/zkir.test.mjs`), and the live contract on Preprod.
- **No fees, no mempool, no block size.** Whether a transaction fits a block or can be dismissed in time is a separate check (hall-cage's batch width of 4 comes from one: see the comment above `settleBatch`).
- **The budget is set wide** in `land` (and no deleting is claimed), so a transaction that would run out of budget on chain still lands here.
- **No token balance.** The simulator runs a `sendUnshielded` whether or not the contract holds the tokens. Checked: a contract holding 1 built and landed a send of 1000. Add up what went in and out yourself (the built transaction's effects list both) if your test depends on it.
- **Your clock.** `at(t)` sets block time for everything after it. The real chain's clock only goes up; keep tests that way, or you're testing something the chain can't do.
