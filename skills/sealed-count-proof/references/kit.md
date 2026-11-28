# The kit: testing your own contract

[`scripts/kit/`](../scripts/kit/) is self-contained. Copy the folder into your project (or work inside it), then:

```sh
cd kit
npm ci --ignore-scripts         # compact-runtime 0.21.0 and zkir-v3 3.2.1, from the lockfile, for Compact 0.36.1 output
npm run compile:example         # compact compile +0.36.1 --skip-zk, for both examples (tally and goal)
npm test                        # 73 tests (32 for tally, 41 for goal), about 8 s
npm run sweep:example           # 29 mutants for tally, then 99 for goal: about 20 min in all on a busy machine (measured 19 and 26), less on an idle one
```

Needs Node 22+ and the Compact compiler 0.36.1 installed (`compact update 0.36.1 --no-set-default` leaves your default compiler alone; the scripts ask for `+0.36.1` by name). No network after the install, no keys, no proof server.

## What's in it

| File | What |
|---|---|
| `sim.mjs` | the simulated chain for one deployment: `makeWorld` (`build`, `buildWith`, `call`, `land`, `at`, `wait`, `state`, `self`) and `refused`. The same file ships in the capped-cage skill's race harness |
| `kit.mjs` | everything in `sim.mjs`, plus `makeChecker` (`passes`, `refuses`, `verdict`), `cheatBuild`, `compileChanged`, `publicPart`, `privatePart`, `scan`, `hasBytes` |
| `check-worker.mjs` | runs one circuit check in a thread of its own; `kit.mjs` starts it |
| `mutants.mjs` | the sweep: `node mutants.mjs <contract.compact> <mutations.json> <test file> [--only <text>]` |
| `example/tally.compact` | the smallest useful sealed-count contract: seal, ask, proveCount, finish |
| `example/tally-mirror.mjs` | its hashes and count in plain JavaScript |
| `example/tally.test.mjs` | 32 tests across the three levels and the four checks, plus the deployment bounds (in the constructor and again in `ask`) and the kit's own guards |
| `example/tally-mutations.json` | 29 changes, each of which a test must catch (one marked equivalent, with the reason) |
| `example/goal.compact`, `goal-mirror.mjs`, `goal.test.mjs`, `goal-mutations.json` | the second example, a sum against a goal with a named auditor: 41 tests and 99 changes (one marked equivalent). Read [goal.md](goal.md) first |

## Using it on your contract

Start from the example nearer to yours: `tally` if each party proves something about its own values and the chain adds up, `goal` if one named party proves something about everyone's.

1. **Compile** with `compact compile +0.36.1 --skip-zk <yours>.compact <kit>/managed/<name>`. The build has to be in a folder where Node finds `@midnight-ntwrk/compact-runtime` (under the kit, or a project with it installed). Your `.compact` source can be anywhere: `compileChanged` and `mutants.mjs` write their builds under `<kit>/managed/`. `--skip-zk` skips proving keys; the `.zkir` files the checker needs are still written.
2. **Match the runtime to the compiler.** Compact 0.36.1's output checks for compact-runtime **0.21.0** when imported, and its circuits are ZKIR v3, which `@midnightntwrk/zkir-v3` checks. Another compiler names another runtime, and `sim.mjs` is written for this one: the runtime's functions changed between 0.16.0 and 0.21.0 and may change again.
3. **Check the deployment in every proof.** The chain doesn't run your constructor: a deployment carries its starting state and no proof, and any ledger value can be planted there, the phase included. Put every bound in one pure circuit, call it from the constructor, and call it again on the ledger's values in every circuit that seals or decides (`goal` does; `tally` only in `ask`, and says what that leaves open). Test it two ways: a world deployed by the cheat build (`makeWorld({ build: cheat, … })`) with the real contract's circuits run on it (`w.buildWith(new real.Contract(witnesses), …)`), and a first state written by hand, which a changed constructor stands for (`compileChanged`; see `a starting state that says the round is already under way…` in `goal.test.mjs`).
4. **World and witnesses.** `await makeWorld({ build, witnesses, args })`. A caller's private state is whatever your witnesses read: `{ sk }`, `{ hand }`, `{ seed }`. Give each party its own object. **Every circuit is async with this runtime**, so `build`, `buildWith` and `call` return promises: `await` each one. `land` and `state` answer at once.
5. **Level 1.** `assert.ok(await refused(() => w.build(who, 'circuit', ...args), /the assert's message/))` for each rule. Give the regex: without it, a refusal for another reason (a wrong argument type) passes too. A misspelt circuit name, or a `TypeError` in the test, is thrown on instead of counting as refused. The same call covers the constructor's bounds: `await refused(() => makeWorld({ ..., args: [bad] }), /message/)`. **Don't drop the `await`**: an unawaited `refused(...)` is an object, which `assert.ok` takes for a yes. The kit catches this: the process ends with an error naming the first one.
6. **Level 2.** `const cheat = await cheatBuild(BUILD)`, then `await w.buildWith(new cheat.Contract(witnesses), who, 'circuit', ...)` builds almost anything; `await ck.refuses('circuit', built)` with `const ck = makeChecker(BUILD)`. Start with the control: `ck.passes` on an honest transaction built through the cheat's code. `refuses` and `passes` throw (rather than pass) when the circuit has no `.zkir` file, the transaction was built with another circuit, or you passed a build you didn't await. **One gap:** a cheat that needs a map entry that isn't there (`lookup` of a missing key) can't be built, because the runtime throws `expected a cell, received null` with or without asserts. Those rules stay at level 1, unless you build the transcript by hand.
7. **Level 3.** `const evil = (await compileChanged(SOURCE, from, to)).module`, or `compileChanged(SOURCE, [[from, to], ...])` for several changes; either form takes `{ out }` last to choose the folder. Build with it, and `ck.refuses` against the **real** build's checker. Add a control that a changed build passes where it changed nothing. `refuses` resolves to `'refused'` or `'crashed'`: assert which one you expect, and report it (see "Two ways of saying no" in [tests.md](tests.md)).
8. **The four checks.** Copy the privacy scan, the mirror, the stale-build and same-block tests from `tally.test.mjs`, with your secret, your hashes and your shared state. Search for a secret with `hasBytes(text, secret)`, not `text.includes(hex(secret))`: with compact-runtime 0.21.0 (as with 0.16.0 before it) a `Bytes<32>` that ends in zero bytes appears in the built proof data without them, so a plain search misses it about 1 time in 256, both in the "the scan works" check and in the leak check itself.
9. **The sweep.** Make the test file read `process.env.BUILD` for its build and skip level 3 when `process.env.SWEEP === '1'` (the sweep compiles each mutant itself). Write `mutations.json`: one entry per rule, `from` copied exactly from the source (it must appear once). Run it; every mutant must be caught, or marked `"equivalent": "<why it can't matter>"`. If a mutant marked equivalent is caught, the run fails, because the reason was wrong.

## Notes

- The cheat build replaces `__compactRuntime.assert(` in the compiled JavaScript. If a future compiler names it differently, `cheatBuild` throws rather than quietly build a cheat that still refuses.
- Scratch folders (`.cheat-*` next to the build, `<kit>/managed/.changed-*` and `.sweep-*`) are per process and removed on exit, so test runs can run side by side.
- Each check runs in a thread of its own, so a checker that stops dead takes down that thread and nothing else. A check that gives no answer in a minute throws; that is a fault to look into, never a refusal.
- `land()` is the chain's view: it replays the public transcript against the state of the moment. A transaction "built in time" that reads something which has since changed doesn't land. That's how the stale-build tests work, and why shared totals are `Counter`s.
- The block clock moves only when you move it (`at`, `wait`). Keep it going up.
- The patterns are hall-cage's (`test/dice-proof.test.mjs` and `scripts/dice-mutants.mjs` at `e5ce2d1`), made generic and moved to the current compiler. hall-cage itself, at that pin, is an older build (Compact 0.31.1, compact-runtime 0.16.0, where circuits were not async); its line links still show the pattern. The [capped-cage](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/capped-cage) skill's race harness is the same `sim.mjs`, byte for byte, without the checker.
