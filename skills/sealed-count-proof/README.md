# sealed-count-proof skill

Teaches an AI agent to design, build or review a Midnight (Compact) contract where parties seal private values on chain and later prove a count over them without showing them, and the chain adds the counts itself. A second example proves whether a group's sealed amounts reached a goal: one yes or no goes public, and a named auditor makes the proof. The worked example is the public [hall-cage](https://github.com/Beo-Halfhand/hall-cage) dice proof at a pinned commit: sealed dice, a count of a face proven with 1s wild, the verdict computed on chain. A small generic example contract and a test kit come with it.

| File | For |
|---|---|
| `SKILL.md` | The agent: when to use it, the steps, the safety rules, what to report |
| `references/pattern.md` | The pattern piece by piece, with the dice proof's lines and tests |
| `references/tests.md` | Three levels of "refused", privacy scan, mirror, stale builds, mutant sweep; expected numbers |
| `references/kit.md` | Using the kit on your own contract |
| `references/goal.md` | The second kind of proof: a group's sealed amounts against a goal, one yes or no public, a named auditor |
| `references/limits.md` | What a count proof does not settle |
| `references/hall-cage.md` | The dice proof's files at the pin, and the words used in them |
| `scripts/kit/` | `sim.mjs` (the simulated chain, the same file as in capped-cage), `kit.mjs` (circuit checker, cheat and changed builds), `mutants.mjs` (the sweep), and `example/` (two contracts: `tally`, a count, 32 tests and 29 mutations; `goal`, a sum against a goal with a named auditor, 41 tests and 99 mutations) |
| `scripts/run-dice-tests.mjs` | Clones hall-cage at the pin and runs the dice tests, optionally the mutant sweep (no chain, no keys) |

**Needs:** nothing to read the skill. For the kit: Node 22+ and the Compact compiler 0.36.1 (it installs compact-runtime 0.21.0 and zkir-v3 3.2.1 from its lockfile). For the hall-cage runner: git, pnpm 10 and the Compact compiler 0.31.1 as the default, because the pinned build is older. No wallet, no endpoints, no keys.

**Runs on the current stack:** the kit passes on Compact 0.36.1 with compact-runtime 0.21.0 (73 tests and two mutant sweeps, 128 mutants), on Node 22 and 26, and CI runs it. The `goal` example has been run once on Midnight Preview (one round, seven transactions, all applied: see `references/goal.md`); `tally` and the race harness have not been on a chain. hall-cage's dice tests at the pin are an 0.31.1 build and run with that compiler.

**Status:** in development. See the table in the [halfhand-skills README](https://github.com/Beo-Halfhand/halfhand-skills#skills).
