# sealed-count-proof

For Midnight contracts where people seal private values on chain and later prove something about them without showing them. It is a skill an AI coding agent reads (the pattern, the steps, what each proof gives away, what to report), and a test kit you can run without one.

## What it shows

- **How to build the proof**: the seal (a hash with a random nonce, the slot, the round and the contract's address), the proof circuit, totals the chain adds up itself, time windows, and what happens when someone goes quiet. The worked example is the public hall-cage dice proof at a pinned commit.
- **Two example contracts**, each tested at three levels and with a mutant sweep (one rule taken out at a time; a test must fail for every one):
  - `tally`: each holder proves how many of their sealed values match a public question; the chain adds the counts.
  - `goal`: four members each seal an amount, and a named auditor proves whether the amounts reach a goal. One yes or no goes public. Nobody else sees an amount. Another contract can read the result: capped-cage's `match` example pays a sponsor's money out on it.
- **The three levels of "refused"**: the contract's own code says no; a cheat's edited client is refused by the circuit itself (checked with Midnight's circuit checker); a changed circuit is refused by the real one. Plus a privacy check, a plain-JavaScript copy of the hashes, and tests for transactions that land late or in the same block.

## What it guarantees

Each line has an id and a short hash of its text. Tests name the ids they cover (`// covers: ID@hash`), and the repo check flags a test whose line has changed since it was written. "Guarantees" means shown by the tests on the stack below, in the simulator and the circuit checker; nothing here is audited or shown on a chain.

- **SCP-01** `1999ee` The kit lands a transaction built earlier only if what it read and the budget the ledger fixed when it was built still hold, and it lands at most once; it does not check proofs (the circuit checker does).
- **SCP-02** `74e967` The circuit checker passes a transaction only if the circuit accepts it, says refused or crashed (a WebAssembly trap) only when the circuit doesn't, and throws on anything else.
- **SCP-03** `b37e81` A refusal counts only when it is awaited and fails for the expected reason; a misspelt circuit or a mistake in the test is thrown on, and an unawaited refusal fails the run.
- **SCP-04** `0f9f29` The mutant sweep passes only if every mutant is caught by a named failing test or marked equivalent with a reason; a mutant that doesn't compile (unless marked compileError with a pattern its compile error matches), a run that dies, or a failure of the kit's own fails it.
- **SCP-05** `6bc20a` tally: a count is accepted only if it is the count of the values sealed at that slot, answered once, inside the window; the circuit refuses the rest, not just the client.
- **SCP-06** `d4ed18` tally: the result is the sum of the proven counts, and a hand's nonce never appears in what the chain sees.
- **SCP-07** `86c5a7` goal: met is proven only if some sealed amounts, each within the cap, reach the goal; not met only if all sealed amounts fall short; the auditor can make neither false.
- **SCP-08** `038539` goal: silence, or too few sealers, ends the round unproven, never met or not met, and only after the proving window.
- **SCP-09** `81c5fe` goal: one bit goes public: rounds with different amounts look the same to the chain apart from the seals, and which slots a met proof used stays private.
- **SCP-10** `d9a815` goal: a deployment out of bounds, or a first state that says done with no result or holds a result before done, gives no result and no verdict, and a first state that already holds seals or a count cannot start; a first state planted as done and met still reads as met, so a contract that pays on the verdict must check the deployment itself.
- **SCP-11** `173e8b` goal: outcome() gives anyone, contracts included, the result, the goal and whether the round has started, and changes nothing.
- **SCP-12** `8931dd` The quick start below runs on Compact 0.37.0 with compact-runtime 0.22.0 and zkir-v3 3.2.1 and Node 22 or newer, and npm test passes.

## What it doesn't

- **No chain, no proofs, by default.** The kit runs in a simulator and the circuit checker. One round of `goal` has been run on Midnight Preview (seven transactions, all applied; `references/goal.md`), before its last changes; nothing that should fail has been tried on a chain.
- **Not an audit.** Six rounds of outside review shaped `goal`; none found a false result. That isn't an audit. Don't rely on it for real money.
- **The auditor sees every amount** in `goal`. A sum where nobody sees an amount needs a different protocol, not built here.
- **A sealed amount is a statement.** Unless a contract takes the money in, the proof says what members sealed, not what they paid.
- **A deployment's first state is not proven.** Anyone deploying can write any starting state. The contracts check what a circuit can; `references/goal.md` says what members must read themselves before sealing.

## Quick start (about 5 minutes)

You need Node 22 or newer, git, and, for Midnight's installer, `curl` and `xz` (a slim Linux image has neither: `apt-get update && apt-get install -y curl xz-utils git`, as root).

```sh
# The Compact tool, if you don't have it yet (Midnight's installer):
curl --proto '=https' --tlsv1.2 -LsSf https://github.com/midnightntwrk/compact/releases/latest/download/compact-installer.sh | sh
# It puts compact in ~/.local/bin for new login shells: open one, or add that folder to PATH in this one.
# The compiler these examples are built for. Your default compiler stays as it is:
compact update --no-set-default 0.37.0

git clone https://github.com/Beo-Halfhand/halfhand-skills
cd halfhand-skills/skills/sealed-count-proof/scripts/kit
npm ci --ignore-scripts          # compact-runtime 0.22.0 and zkir-v3 3.2.1, from the lockfile
npm run compile:example          # both contracts, about 2 s
npm test                         # 77 tests: tally 33, goal 44, 15 to 40 s
```

Optional: `npm run test:held-out` runs 44 tests a reviewer wrote from this README alone (40 to 50 s). `npm run test:sweep` tests the sweep itself (28 tests; in a container it needs an init: see [references/kit.md](references/kit.md)). `npm run sweep:tally` (29 mutants, about 1.5 to 2.5 min). `npm run sweep:goal` takes about 40 minutes (127 mutants, 2463 s measured on 6 December, on a machine running other jobs).

## The example to copy: a savings goal

`example/goal.compact` is deployed with the organiser, the auditor, four members, the goal, a cap on one amount, and the windows:

```js
args: [organiserId, auditorId, [m0, m1, m2, m3], 1500n /* goal */, 1000n /* cap */, 600n /* sealing s */, 900n /* proving s */, 60n /* clock slack s */]
```

Then `start`, four `seal`s (each a commitment, with a proof that the amount is no more than the cap), and the auditor's `proveMet` or `proveNotMet` once sealing has closed. If the auditor says nothing in time, anyone ends the round as `unproven`. `outcome()` gives the result to anyone, contracts included. The goal must be more than the cap and at most three times it, and a result needs enough members to have sealed that it says nothing about any one of them. `references/goal.md` gives every rule and the test that shows it.

To use it: copy `scripts/kit/` into your project, change the contract, and keep the tests that still apply. `references/kit.md` walks through it.

## Runs on the current stack

Measured on 6 December 2026: Compact compiler 0.37.0 (language 0.29), compact-runtime 0.22.0, `@midnightntwrk/zkir-v3` 3.2.1, Compact tool 0.5.3 (the matrix listed 0.5.1 that day), on Node 26.14.0 (macOS arm64) and Node 22.23.5 (Debian 12 arm64, in a node:22-slim container, by fresh agents following the quick start below: the tests and the tally sweep; the goal sweep ran on macOS). The compiler and runtime are the versions Midnight's compatibility matrix has listed for Mainnet, Preview and Preprod since 4 December (it doesn't list zkir-v3). 77 tests pass and both sweeps catch every mutant (156 in all, four marked equivalent with the reason). CI runs the tests and both sweeps. On 0.36.1 and compact-runtime 0.21.0 (29 and 30 November, also on x86_64) the counts were the same. hall-cage's dice tests at the pinned commit are an older build (compiler 0.31.1) and run with that compiler.

## Where it plugs in

It works alone. In a house's electrical panel this would be **a breaker with a counter on it**: it lets one fact through, the count or "we reached it", and keeps the rest behind the panel.

- **Takes in:** your question, and who may see what. If amounts have to stay hidden, check the design for leaks before you build it.
- **Hands on:** a test run and a mutant sweep that end 0 or not 0. On chain, `goal` answers one question for other contracts, `outcome()`: met, not met, unproven, or none yet, the goal it is about, and whether the round has started. capped-cage's `match` example pays on it.
- **Doesn't cover:** whether the money exists, and a first state somebody planted. `references/goal.md` says what to read before you rely on a deployment.

## If your AI works with it

Most people hand this folder to their AI. This is what it should know first.

- **How it works:** `references/pattern.md`, piece by piece. `references/kit.md` puts it on your own contract.
- **What the settings change** (`goal`; all fixed when it is deployed). *Cap:* the most one member can seal; the goal has to be above it and at most three times it. *Goal, next to the cap:* the higher it is, the more members have to seal before there can be a result at all. *Sealing and proving time:* shorter ends sooner, and more rounds end "unproven" because somebody was late. *Clock slack:* how far a declared time may lag, 30 seconds to 5 minutes.
- **Better from worse:** better is a refusal shown at a higher level (the circuit says no, not just the client), every mutant caught, and less that an outsider learns. "Unproven" is not a failure to tune away: it is what silence should give.
- **Try one change:** change one rule or number, compile, run `npm test`, then the sweep, and compare with the run before. The tests use an old build if you don't compile first.
- **Never loosen these to get a pass:** the random nonce in every seal, the rule that enough members must have sealed, the goal being fixed before anyone seals, and "silence is unproven". Don't mark a mutant "equivalent" unless you can say why it can't matter.

## Files

| File | For |
|---|---|
| `SKILL.md` | The agent: when to use it, the steps, the safety rules, what to report |
| `references/pattern.md` | The pattern piece by piece, with the dice proof's lines and tests |
| `references/tests.md` | The three levels of "refused", privacy, mirror, late and same-block landings, mutant sweep; expected numbers |
| `references/kit.md` | Using the kit on your own contract |
| `references/goal.md` | The goal example: every rule, what goes public, the deployment, the Preview run |
| `references/limits.md` | What a count proof does not settle |
| `references/hall-cage.md` | The dice proof's files at the pin, and the words used in them |
| `scripts/kit/` | `sim.mjs` (the simulated chain) and `mutants.mjs` (the sweep), both the same files as in capped-cage; `kit.mjs` (circuit checker, cheat and changed builds); `example/` (`tally` and `goal`) |
| `scripts/run-dice-tests.mjs` | Clones hall-cage at the pin and runs the dice tests, optionally its mutant sweep (no chain, no keys) |

**Status:** released (2026-11-30). See the table in the [halfhand-skills README](https://github.com/Beo-Halfhand/halfhand-skills#skills).

Try it, and tell us what broke: [open an issue on GitHub](https://github.com/Beo-Halfhand/halfhand-skills/issues/new?template=tried-a-skill.yml).
