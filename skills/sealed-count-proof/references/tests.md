# Testing a count proof

A count proof is only as good as the cheats it has been shown to refuse. hall-cage's dice tests and the kit's example both test at three levels, then add four checks around them.

## The three levels of "refused"

| Level | How the bad transaction is made | Who says no | What it proves |
|---|---|---|---|
| 1. The contract's own code | the honest compiled JavaScript, with bad inputs | the JavaScript's own `assert`, before anything is built | An honest client refuses before it spends anything. **Nothing about a cheat**: a cheat edits their client |
| 2. A cheat's client | the compiled JavaScript with every assert made a no-op (`cheatBuild`), so it builds whatever it's asked | the **circuit checker** over the real circuit's ZKIR | The circuit itself enforces the rule, whatever the client's code does |
| 3. A house running its own circuit | a changed `.compact` source, really compiled (`compileChanged`), builds with its own rules | the checker over the **real** circuit's ZKIR | A changed circuit's transcript doesn't satisfy the real circuit, which is all the chain's verifier keys know |

The checker is `check` from `@midnightntwrk/zkir-v3` (hall-cage at the pin uses zkir-v2 2.2.0, from the older hyphenated scope) over `proofDataIntoSerializedPreimage(...)` from compact-runtime: it decides whether what was built (inputs, outputs, public transcript, private values) satisfies the circuit, with no proving keys. hall-cage's tests call it the check the proof server runs before proving. A compile with `--skip-zk` writes the `.zkir` files it needs.

**Two ways of saying no.** With zkir-v3 3.2.1 the checker doesn't accept a bad transaction in one of two ways, and the kit's `refuses` tells you which:

- `'refused'`: it answered no. The values don't satisfy the circuit. Every level-2 test in both examples asserts this, and so do all of goal's level-3 tests and three of tally's four.
- `'crashed'`: it stopped on a WebAssembly trap without answering (the trap's whole message is `unreachable`). This happens when the transaction doesn't have the circuit's shape at all. In the tally example, a changed circuit with the seal check taken out reads the ledger fewer times than the real one, and the checker stops on its transaction.

Anything else that stops a check (the checker package missing, ZKIR it can't read, the thread failing to start or running out of memory, no answer in a minute) throws instead: it says nothing about the circuit, so it never counts as either. The test `kit: a checker that cannot run says so…` pins this. One case the kit can't tell apart: the WebAssembly engine failing for its own reasons (running out of memory inside the module, say) also ends in a trap, and would read as `'crashed'`. Run a surprising crash again on its own before you report it.

No proof can be made either way, since the same check runs before proving. But a crash shows less than a no: it says the transaction doesn't fit, not which rule it broke. Assert the one you expect (the example does, in `EXPECT_HOW`), and say which in your report. With zkir-v2 both cases were a plain refusal.

**Controls.** A refusal means something only if the honest case passes the same way:
- Level 2 starts with `checker: first, the honest answer passes, through the cheat's code too` ([hall-cage T L987](https://github.com/Beo-Halfhand/hall-cage/blob/e5ce2d1f2a657cb00fce8e9a8828a5e5f3a4d614/test/dice-proof.test.mjs#L987)).
- Level 3 in the kit has `changed circuit, control: a changed build still passes the real checker where it changed nothing`. Without it, a refusal could mean only that a build from another source can't be checked against this one at all.
- `every circuit took the check on a real path` ([T L1122](https://github.com/Beo-Halfhand/hall-cage/blob/e5ce2d1f2a657cb00fce8e9a8828a5e5f3a4d614/test/dice-proof.test.mjs#L1122)) runs every circuit's honest transactions through the checker.

hall-cage's level-2 and level-3 tests, at [T L987–L1120](https://github.com/Beo-Halfhand/hall-cage/blob/e5ce2d1f2a657cb00fce8e9a8828a5e5f3a4d614/test/dice-proof.test.mjs#L987-L1120):

| Cheat | Level |
|---|---|
| a swapped seed | 2 |
| a wrong count, one more and one fewer | 2 |
| dice that aren't the cup's, including with the right seed | 2 |
| a different house seed | 2 |
| sealing a player's cup without their key; the house's work without the house key | 2 |
| finishing early; answering after the window | 2 |
| no wilds in the count · a shut cup counts one more · finish always says the bid holds · the dice ignore the sealed seed · no commitment check · the salt ignores the players · a seat can post any seal · a silent bot voids a call the house would lose | 3 (8 changed circuits) |

## Four checks around them

| Check | How | hall-cage | kit |
|---|---|---|---|
| **Privacy scan** | Serialize the public part of what was built (`publicPart`) and the ledger, and search for the secret's hex. Then search the **private** part and require the secret there, so a scan that finds nothing anywhere fails | `a shut cup: its seed appears nowhere public` ([T L875](https://github.com/Beo-Halfhand/hall-cage/blob/e5ce2d1f2a657cb00fce8e9a8828a5e5f3a4d614/test/dice-proof.test.mjs#L875)) | `a hand stays private` |
| **Plain-JavaScript mirror** | The hashes and counting rewritten with `node:crypto` only, compared with the pure circuits on random inputs, bit for bit. Clients and pages can then compute seals without Midnight code, and test vectors stay honest | `plain JavaScript matches the circuits, bit for bit` (T L840), `the vectors the Worker tests against are current` (T L855) | `plain JavaScript matches the circuits, bit for bit` |
| **Stale builds** | Build a transaction, change the state, then land it with `land()`: the chain replays its public transcript against the state of the moment, within the budget the transaction declared when it was built (see [kit.md](kit.md#notes)) | `a stale build can't land` (T L922), `the same-block case` (T L898) | `same block: …never conflict in what they read; only the first fits its declared budget…`, `an answer built in time but landing after the window`, `two finishes built at once`, `why Counters` |
| **Mutant sweep** | Change one rule at a time, recompile, run every test against it; each mutant must make a named test fail | `scripts/dice-mutants.mjs`: 99 mutants | `mutants.mjs` + `example/tally-mutations.json`: 29 mutants (and `goal-mutations.json`: 127) |

The scan is stricter than the chain. `publicPart` counts a call's inputs and outputs too, and the comment above it in `kit.mjs` calls them public. The chain gets [only a commitment to those](https://docs.midnight.network/guides/security-best-practices#on-chain-visibility). So a hit in the inputs alone isn't a leak to everybody. A hit in the transcript or the ledger is.

The scan can only look for things that are unlikely to appear by chance: a 32-byte nonce or seed, not a small value like a die. Small values are hidden by the nonce in the seal, not by the scan.

**Trailing zero bytes.** With compact-runtime 0.22.0 (and 0.21.0 and 0.16.0 before it), a `Bytes<32>` that ends in `0x00` appears in the built proof data without its trailing zeros. A search for the full hex then misses it: about 1 run in 256 for a random secret, which fails the "the scan works" check, and in the public part it could hide a real leak. Search with the kit's `hasBytes(text, secret)`, which drops the trailing zeros from the needle. The kit's test `the scan still finds a secret that ends in zero bytes` pins this. hall-cage's privacy test (T L875) searches the full hex the same way, so it likely has the same 1-in-256 flake; that hasn't been reproduced there.

## Expected results

The kit: checked on 6 December 2026 with Compact 0.37.0, compact-runtime 0.22.0 and zkir-v3 3.2.1, on Node 26 (macOS arm64, both sweeps) and Node 22 (Linux, in a container: 22.23.5 arm64, a clean install from the README's quick start; the tests and the tally sweep); on 29 November the same on 0.36.1 and 0.21.0, on arm64 and x86_64. The hall-cage runner: checked on 13 November 2026 with Node 26, pnpm 10.32.1 and Compact 0.31.1, and run again on 28 November 2026 (72 of 72; the sweep was not repeated).

| Run | Result | Time |
|---|---|---|
| `run-dice-tests.mjs <folder>` (fresh clone at `e5ce2d1`) | `tests: 72 passed, 0 failed, 0 skipped, of 72` | install 2 s, compile 13 s, tests 9 s |
| `run-dice-tests.mjs <folder> --mutants` | the above, then `99 mutants · 99 caught · 0 alive · 0 didn't apply` | sweep about 11 min |
| kit: `npm run compile:example && npm test` | 77 of 77 (tally 33, goal 44) | 15 to 40 s after the compile |
| kit: `npm run sweep:example` | tally: `29 mutants · 29 caught · 0 equivalent · 0 alive · 0 broken · 0 inconclusive`, `PASS`; then goal: `127 mutants · 123 caught · 4 equivalent · 0 alive · 0 broken · 0 inconclusive`, `PASS` | 86 s, then 2463 s (6 December, macOS, on a machine running other jobs) |

The four equivalent mutants in the goal sweep: the sixth review's `fits ternary else branch` (the else side runs only when the guard beside it is already false) and `finish checks bounds only after the clock` (both asserts must pass either way); and `an opening for an unsealed slot may be used` (an unsealed slot reads as zero bytes, which no opening hashes to, so the seal check alone refuses it), and the fourth review's `setup check misses an empty slot 3` (a lookup of a slot with no member fails the circuit by itself). Two more were marked equivalent at first and the sweep caught them, because a test names the message it expects; the marks were wrong and came off.

The tally sweep has no equivalent mutant left. `answer before the question` was marked equivalent until 29 November (the window check refuses an early answer anyway); once the tests named the message they expect, the sweep told the two refusals apart and caught it, and the mark came off. The first run of the sweep also found a real hole: no test checked that a sealed slot can't be sealed again, which would let anyone overwrite another's seal. The test `a sealed slot can't be sealed again, by anyone` was added, and the sweep now catches it. That is what the sweep is for.

## When something fails

| Message | Cause | Fix |
|---|---|---|
| `the default Compact compiler is X; the pinned build needs 0.31.1` (the hall-cage runner) | another compiler is the default | `compact update 0.31.1`. The kit doesn't mind: it asks for `+0.37.0` by name |
| `compact compile +0.37.0` fails with a missing version (the kit) | compiler 0.37.0 isn't installed | `compact update 0.37.0 --no-set-default` |
| `pnpm X: the lockfile at the pin is pnpm 10's` | pnpm 9, 11 or 12 (corepack's own default is a newer major) | `corepack use pnpm@10` in your work folder (it writes a `package.json`, `pnpm-lock.yaml` and `node_modules` there); `corepack enable` first, as root where Node lives in a system folder |
| `Cannot find package '@midnight-ntwrk/compact-runtime'` from a `contract/index.js` | the build is in a folder where Node can't find the runtime | compile into a folder under the kit (or your project) that has `node_modules` with compact-runtime 0.22.0. `compileChanged` and `mutants.mjs` already build under `<kit>/managed/`, wherever the source is |
| `checkRuntimeVersion` error on import | compiler and runtime don't match | Compact 0.37.0 output checks for compact-runtime 0.22.0 (0.36.1 output for 0.21.0, 0.31.1 output for 0.16.0); another compiler needs the version its output names |
| `land` returns false and `w.lastLandError` says `ran out of gas budget` | what landed since the build makes this call cost more than it declared (a map that grew, a value that got longer, something it would delete already gone). The chain refuses it the same way | rebuild on the state now and land that. To see whether the reads alone would still apply, `land(tx, { wide: true })`; say so in the test if you rely on it |
| every `land` returns false, even for a transaction built a moment ago | a replay of your own that declares more deleted bytes than the transaction deletes, or uses the runtime's running total (`context.gasCosts`, several times the real bytes) as the budget | use the kit's `sim.mjs` unchanged: it measures each transcript once and declares what the ledger would |
| `already landed` in `w.lastLandError` | the transaction (or a `call()` result) was landed before | the chain refuses a repeat too; build a new one |
| `this transaction was built at <address>; land it on that world` | it was built on another deployment | land it on the world that built it |
| `N refused(...) call(s) were never awaited` and exit 1 | a `refused(...)` without `await` in a test | add the `await`: without it the check never ran |
| `the checker gave no answer for <circuit> in 60 s` | the checker's thread hung | a fault, not a refusal: run that one test alone and report it |
| `the checker could not start on <circuit> (load / read the ZKIR)` or `the checker's thread failed on <circuit>` | the checker package is missing, the `.zkir` file is damaged, or the thread died for another reason | reinstall from the lockfile, recompile; never a refusal |
| `not a built transaction but a promise of one` | a `w.build(...)` passed on without `await` | await it |
| `the change no longer applies` | the source changed under a mutation or changed-circuit test | update the `from` text; the sweep reports these as "broken" (exit 1) |
| `doesn't compile, and isn't marked "compileError"` (sweep) | the mutant's `to` is not valid Compact, or the compiler refuses it for a reason of its own | fix the `to`; if the compiler refusing it is the point (a disclosure it catches, say), add `"compileError": "<a regex its compile error must match>"` |
| `inconcl <name> (run 1 of 3): …` or `timeout <name> after 300 s: running it once more` (sweep) | that run said nothing about the mutant: it timed out, was killed, ended with no named test failing (the test file failed to load, or crashed), only a test's own `{ timeout }` or a cancellation failed, or the kit reported `[kit-infra]`. The last lines the run printed follow the `inconcl` line | nothing to do yet: the sweep runs it again (5 minutes the first time, then 15; up to 3 runs, `MUTANT_ATTEMPTS`), and the first conclusive run is the verdict |
| `INCONCL <name>`, then `INCONCLUSIVE: …` and exit 3 (sweep) | no run of that mutant ended conclusively: a slow or swapping machine, a crash that repeats, or a mutant that makes the tests hang | not a verdict on your tests, and not a pass: read the last lines printed for each run, check the machine isn't swapping, and run that mutant alone (`--only <name>`); raise `MUTANT_RETRY_TIMEOUT_MS` if the machine is just slow. If another mutant is alive or broken, the sweep exits 1 instead, and lists both |
| `the tests fail against the unchanged contract` (sweep) | the baseline is red | fix the tests first; a caught mutant means nothing otherwise |
| `the checker accepted this <circuit>` | a level-2 or level-3 test found the circuit doesn't enforce the rule | the rule is only in the client, or the test is wrong: read the circuit |
| `CompactError: expected a cell, received null` from a cheat build | the cheat needs a map entry that doesn't exist; the runtime's `lookup` throws with or without asserts | that rule can't reach level 2 with the kit: keep it at level 1 and say so |
| the privacy test's "the scan works" check fails about 1 run in 256 | the secret ended in a zero byte, which the encoding drops | search with `hasBytes`, not `includes(hex(...))` |
| `no ZKIR for circuit` / `built with X, not Y` / `no circuit X` | a typo, or a transaction checked against the wrong circuit | fix the test: these never count as a refusal |
| `refused, but not for the expected reason` | the regex given to `refused` didn't match the error | the call failed for another reason (often a wrong argument); fix the call or the regex |
