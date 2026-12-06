# The race harness: build now, land later

Front-running and griefing are about **order**: two transactions built against the same state, and the attacker's lands first. A unit test that calls circuits one after another can't show that. hall-cage's tests can, with no chain: they build a transaction against the state of the moment, keep it, let other transactions land, and then replay the kept one against the state as it is now, the way the chain would.

The code is `world()` in [`test/attacks.test.mjs`](https://github.com/Beo-Halfhand/hall-cage/blob/e5ce2d1f2a657cb00fce8e9a8828a5e5f3a4d614/test/attacks.test.mjs#L32-L61) at `e5ce2d1`. Read it there. What follows explains its parts.

## The three verbs

| Verb | Does | Changes the state? |
|---|---|---|
| `build(who, circuit, ...args)` | runs the compiled circuit as `who` (their private state supplies the `secretKey()` witness) against the current state and block time. Returns the result, including the public transcript and its effects. Throws if an `assert` fails, which is the "refused when built" case | no |
| `call(who, circuit, ...args)` | `build`, then `land` it at once; throws if the chain would refuse it | yes |
| `land(built)` | replays `built`'s public transcript and effects against the **current** state with `QueryContext.runTranscript`, within the budget it declared when it was built. Returns `true` if it applied, `false` if the chain would reject it now | yes, if it applied |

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

hall-cage's harness at the pin is written for compact-runtime 0.16.0 (Compact 0.31.1 output). The template in this skill does the same job on the current pair, Compact 0.37.0 and compact-runtime 0.22.0, and the runtime changed in between (from 0.16.0 to 0.21.0; the template ran unchanged on 0.22.0). Both, side by side:

| Step | At the pin (runtime 0.16.0) | The template (runtime 0.21.0 and 0.22.0, [`sim.mjs`](../scripts/harness/sim.mjs)) |
|---|---|---|
| Starting state | `contract.initialState(createConstructorContext(...))`, at once | the same call, **awaited** |
| The context a `build` runs in | `createCircuitContext(address, coinPublicKey, state, privateState, ..., blockTimeSeconds)` | `createCircuitContext({ circuitId, contractAddress, coinPublicKeyOrZswapState, contractState, privateState, time })` |
| Running the circuit | `contract.impureCircuits[name](ctx, ...args)`, at once | the same call, **awaited**: every circuit is async |
| What was built | `result.proofData` and `result.context.currentQueryContext` | the last entry of `result.context.callProofDataTrace`: its `publicTranscript`, and the state before and after as `initialQueryContext` and `finalQueryContext` |
| `land` | `new QueryContext(state, address)` with the block time set, then `runTranscript({ gas, effects, program }, CostModel.initialCostModel())` | `createInitialQueryContext(state, address, time)`, then the same `runTranscript`. A throw means "rejected"; `w.lastLandError` keeps the message |
| The `gas` in that call | any large numbers | what the ledger would declare: the transcript's cost when built, measured in one run, with read and compute time and net bytes written ×1.2 and bytes deleted ×0.95 (a floor). See "The budget" below |

These are checked against the two runtimes named, by running them. They're not promised stable across versions: when you change compiler, expect to re-check this layer.

## The budget

A Midnight transaction declares, for each contract call, the most it may cost, and that figure is fixed when the transaction is built: the ledger runs the call's transcript against the state it was built on and adds a margin (`gas_heuristic` in the ledger's `construct.rs`: time and net bytes written ×1.2, bytes deleted ×0.95, since deletes are a floor). If what lands first makes the call cost more than that, the chain refuses it with `ran out of gas budget`, even though nothing it read has changed.

`sim.mjs` declares the same figure. Checked on 29 November 2026: its numbers matched `@midnightntwrk/ledger-v9` 1.0.2's `partitionTranscripts` exactly for a deposit and a withdraw, and that library's own VM refused a withdraw raced by another player's deposit into a one-entry map, and applied the same race in a four-entry map, as `land()` did. Not tried on a chain, and the live chain's cost parameters may differ from the runtime's initial ones.

What it means for a race test:

- **A map's cost depends on its size.** In `pot.test.mjs`, a withdraw built before another player's deposit lands when the map already holds four balances and is refused when it holds one. Which sizes do this depends on the map's size and on the keys in it (its internal shape), not on the contract: with random keys, a race near such a size can land in one run and be refused in the next. A race test near one should fix its keys, and the world's `address` too (ids such as an owner's are hashed with the contract's address, and `makeWorld`'s default address is random; `bytes32()` is random as well, so derive test keys from a fixed seed, e.g. the SHA-256 of a label); the shipped tests race at small sizes, which gave the same result in every run tried (20 of 20 for a revoke at one entry). Those sizes belong to the contract as shipped: add a ledger field and they can move. A fresh agent that added one to `allowance` found the KNOWN "stranger's first deposit" race no longer overran with no other owners in the maps, only with 8; probe sizes with fixed keys and pin the race where it still happens.
- **Tell the two kinds of refusal apart.** `land(tx, { wide: true })` replays with no budget limit, so only the reads decide. A stale read fails both ways; a budget overrun fails only the plain `land`. The examples assert which one they mean.
- **Addresses are kept in lowercase.** `makeWorld` stores its `address` the way compact-runtime 0.22.0 keys contracts (`canonicalContractAddress`), so `w.address` comes back lowercase even if you passed capitals, the two spellings name one contract, and anything that isn't a contract address (a `0x` prefix, a short string) is refused when the world is made. Each `makeWorld` call is its own deployment with its own state, so give every world its own address: the simulator doesn't join two worlds made at one address, and a transaction built on one of them would land on the other against that world's state.
- **The fix for an overrun is a rebuild**, on the state now. Write that into the test too: it is what a real client does, and it shows the refusal was about the budget.
- The old harness (and hall-cage's at the pin) declared any large numbers, so every race there that "still lands" was shown with no budget at all.

## Contracts that call other contracts

On ledger 9 one contract's circuit can call another's (Compact 0.34 and later; 0.31.1 refuses them). `sim.mjs` runs these: make the called contract's world first, from a build **with keys** (compile without `--skip-zk`: the runtime checks that the code it runs is the code deployed there, by verifier key), then pass it in `calls`:

```js
const goal = await makeWorld({ build: './example/managed/goal-keys', witnesses, args: [...] });
const pot = await makeWorld({ build: './example/managed/match', witnesses: {}, args: [{ bytes: goal.self }, ...], calls: [goal] });
await pot.call({}, 'release');   // runs goal's outcome() inside, on goal's state
```

The worlds share one block clock. A built transaction's `trace` holds every call, the called contract's first. `land` replays each one against its own contract's state and lands all of them or none. A world built without keys can't be called (`makeWorld` says so). `example/match.test.mjs` uses all of this.

## Using the template

[`scripts/harness/`](../scripts/harness/) is the same harness made generic, so you don't need hall-cage's workspace:

```sh
cp -R <this skill>/scripts/harness my-cage-tests && cd my-cage-tests
npm ci --ignore-scripts          # compact-runtime 0.22.0, from the lockfile, for Compact 0.37.0 output
npm run compile:example          # compact compile +0.37.0: pot, allowance, match and sim/twice with --skip-zk; goal and sim/bank with keys (6 to 20 s)
npm test                         # 54 tests (pot 6, allowance 30, match 18), 4 to 10 s
npm run test:sim                 # 5 tests of the simulator itself: two calls to one callee in one transaction, and addresses
npm run sweep:example            # the mutant sweeps for allowance (52) and match (28): about 5 to 9 min
```

Needs Node 22+ and the Compact compiler 0.37.0 installed (`compact update --no-set-default 0.37.0` leaves your default compiler alone; the scripts ask for `+0.37.0` by name). If a script says `spawnSync compact ENOENT` (for the sweep: "the unchanged contract doesn't compile"), `compact` isn't on your PATH: the installer adds it for new login shells, so open one, or put `$HOME/.local/bin` on your PATH (`source $HOME/.local/bin/env` does that where the installer wrote that file). A sweep of `match` can leave `example/managed/.broken-goal-<pid>` folders behind (a mutant that fails the test before it cleans up); delete them before you copy the folder.

Checked 6 December 2026 with Compact 0.37.0 and compact-runtime 0.22.0, on Node 26 (macOS arm64) and Node 22 (Linux, in a container: 22.23.5 arm64, a clean install from the README's quick start): 54 of 54 pass (and the simulator's own 5), and both sweeps catch every mutant except one marked equivalent with the reason. On 29 November the same held on 0.36.1 and 0.21.0, on arm64 and x86_64. The examples are [`pot`](../scripts/harness/example/pot.compact) (the smallest: I1 and the races), [`allowance`](../scripts/harness/example/allowance.compact) (an operator spending under a cap, with the two switches: [allowance.md](allowance.md)) and [`match`](../scripts/harness/example/match.compact) (a pot that pays out on a sealed-count verdict: [match.md](match.md)).

The first compile with keys fetches the proving parameters it needs from Midnight's server into `~/.cache/midnight/zk-params` (the compiler's key generator checks each file against a hash it carries).

For your contract: compile it with `--skip-zk` into a folder, then `await makeWorld({ build: '<that folder>', witnesses, args: [<constructor args>] })`. A caller is the private state your witnesses read.

- **Await everything that runs a circuit**: `await w.build(...)`, `await w.call(...)`. `w.land(tx)` and `w.state()` answer at once.
- **Refusals**: `assert.ok(await refused(() => w.build(who, 'circuit', ...), /the assert's message/))`. Give the regex, so a refusal for another reason doesn't pass for the one you mean. A misspelt circuit name is thrown on, not counted. An unawaited `refused(...)` would pass any `assert.ok`, so the harness ends the run with an error if one is left unawaited.
- **Starting states written by hand**: a deployment carries its first state with no proof the constructor made it. `compileChanged(source, from, to)` compiles a changed constructor to stand for one; run the real contract's circuits on it with `w.buildWith(new real.Contract(witnesses), …)`. The allowance and match tests do.
- **The sweep**: `node mutants.mjs <contract> <mutations.json> <test file>` changes one rule at a time and requires a test to fail for each (step 4 of the skill). The test file reads its build from `process.env.BUILD`. A run that says nothing (a timeout, a crash, only a test's own time limit hit) is never a verdict: it is run again, up to 3 times, and a mutant with no conclusive run ends the sweep with exit 3 (inconclusive), not as caught. The rules are at the top of `mutants.mjs`.
- `harness.mjs` is a thin front for `sim.mjs`, the simulated chain. The same `sim.mjs` and `mutants.mjs`, byte for byte, ship in the [sealed-count-proof](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/sealed-count-proof) skill's kit, which adds a circuit checker on top.

**Compiler and runtime go together.** The generated `contract/index.js` checks the compact-runtime version it was built for and refuses another. Compact 0.37.0 output needs compact-runtime 0.22.0; 0.36.1 output needs 0.21.0; 0.31.1 output needs 0.16.0 (hall-cage pins it in `contracts/package.json` for this reason). `sim.mjs` was written for 0.21.0 and runs unchanged on 0.22.0. With another compiler, set `@midnight-ntwrk/compact-runtime` in `package.json` to the version your output names when it refuses, and re-check the example tests and `npm run test:sim` before you trust anything else.

## Limits of the simulator

- **No proofs.** The tests check the circuit's logic and transcript, not that a proof verifies. hall-cage checks the proof side separately with the zkir checker (`test/zkir.test.mjs`), and the live contract on Preprod.
- **No fees, no mempool, no block size.** Whether a transaction fits a block or can be dismissed in time is a separate check (hall-cage's batch width of 4 comes from one: see the comment above `settleBatch`).
- **The budget is the ledger's, with the runtime's initial cost model.** The live chain's parameters may differ, so a race near the margin may go the other way there.
- **One landing per transaction.** Landing it again, or landing a `call()` result, returns false, as the chain refuses a repeat. A transaction built on one world can't land on another. Time to live and dismissal aren't modelled.
- **Token holdings, unshielded only.** Each contract starts with none (the ledger refuses a deploy that carries a balance) and gains and loses what each landed call's effects say; a call that would send more than its contract then holds is refused (`call` throws, `land` returns false), and the kernel's balance checks see the holdings. `w.holdings()` reads them, `moneyOf(tx)` says what a call received and sent where. Shielded coins are not modelled.
- **Refused, or a mistake.** `land` returns false for what the chain would refuse (a stale read, the budget, money it can't cover, a repeat). It throws for a mistake in the test: something that is not a built transaction, a copy of one, or one built on another world.
- **Two calls to one callee in one transaction.** When a transaction calls the same contract twice, the runtime builds the second call on its cached view of that contract, so a balance check there sees the holdings from before the first call. `build` can then refuse a transaction the chain would accept, or pass one it would refuse (a payment out, then a balance check the payment made false). `land` replays each call with the holdings at its own turn and refuses the second kind, and `call` lands through `land`, so neither lets it through ([`sim/sim.test.mjs`](../scripts/harness/example/sim/sim.test.mjs) shows it). The examples never call one contract twice.
- **What the simulator can't show: addresses.** You choose a world's address freely, so a test can build a first state that names its own address, which no real deployment can (the address is the hash of the deploy, first state included). The allowance example's defence against planted entries rests on that hash; no test can show it, and none passes because of it.
- **Your clock.** `at(t)` sets block time for everything after it. The real chain's clock only goes up; keep tests that way, or you're testing something the chain can't do.
