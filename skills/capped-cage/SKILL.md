---
name: capped-cage
description: Design or review a Midnight (Compact) contract that holds other people's funds while an operator key acts on them, using the public hall-cage "cage" as the worked example. Covers the invariants (one deposit binds the payout address, settles only reshuffle balances and must balance, a capped and expiring permit, rescue only to the bound address, ways out no operator transaction can block) and the attack tests that prove them (a "build now, land later" race harness with the ledger's own budget, a mutant sweep, and the check that the tests fail on the old contract). Ships two examples for Compact 0.37.0, an agent allowance (cap per permit or per day, a rescue delay) and a pot that pays out only on a sealed-count verdict read by a cross-contract call. Use it when a judge, house, operator, agent or relayer key sits next to user balances, when money should follow another contract's result, or to test a Compact contract against front-running or griefing. Offline, with no chain, no wallet and no keys.
metadata:
  status: released
  status-date: "2026-11-30"
---

# capped-cage

**What it is.** A *cage* is a contract that holds other people's money while a trusted-but-limited key (an operator, judge, house, agent or relayer) can move it. The hard part isn't the happy path. It is making sure the operator, a stolen operator key, a losing party or a stranger can't take money out, hold it in, or block someone's way out. Each of those turns into an invariant you can state and a test that tries to break it.

Real uses:
- **Agent allowances:** an agent spends a user's funds under a cap per permit or per day, with a rescue the owner can rely on (the `allowance` example).
- **Escrow:** a deal's funds held until a judge or a deadline releases or refunds them. The invariants and attack tests apply; no escrow example ships.
- **Pots that pay on a result:** money that moves only when another contract's verdict says so, with deadlines so nothing is stuck (the `match` example, paying on a sealed-count-proof goal).
- **Any operator or judge key next to user funds:** a house settling game balances, a relayer, a settlement bot.

**One live example** is [hall-cage](https://github.com/Beo-Halfhand/hall-cage) (Apache-2.0): `contracts/sealed-cage.compact` (v4b, 11 circuits) and its tests, read at the pinned commit **`e5ce2d1`**. A judge key settles game balances there, on Midnight Preprod, and it is the worked example in the steps below. This skill explains it. It doesn't copy it: link to the commit, and read the code there. The non-game uses have their own examples in [`scripts/harness/`](scripts/harness/): `allowance` and `match`, with `pot` as the smallest.

| You get | Where |
|---|---|
| The invariants, each with the line that enforces it and the test that proves it | [references/invariants.md](references/invariants.md) |
| Every attack test, what it tries and why it fails on the current contract | [references/attacks.md](references/attacks.md) |
| The race harness: build a transaction now, land it after the attacker's | [references/race-harness.md](references/race-harness.md) |
| What the cage does **not** guarantee (pinned as `KNOWN` tests) | [references/limits.md](references/limits.md) |
| A race harness for **your** contract, a mutant sweep, and three tested examples | [`scripts/harness/`](scripts/harness/) |
| The allowance example: an operator spending under a cap, the cap and rescue switches, the most it can take | [references/allowance.md](references/allowance.md) |
| The match example: money that moves only on a sealed-count verdict, with deadlines so nothing is stuck | [references/match.md](references/match.md) |
| Running hall-cage's own tests offline, and what passing looks like | [references/tests.md](references/tests.md), [`scripts/run-cage-tests.mjs`](scripts/run-cage-tests.mjs) |
| A map of the hall-cage files at the pin | [references/hall-cage.md](references/hall-cage.md) |

**Not covered:** deploying, wallets and fees (see the [dust-wallet](../dust-wallet/) skill), the dice proof in the same repo, the off-chain judge service, mainnet. The cage is a **Preprod prototype on test NIGHT, not audited**. Treat it as a pattern to reason with, not code to deploy with real funds.

## When to use

- You're writing or reviewing a Compact contract where users deposit and some other key (judge, house, operator, escrow agent, relayer, bot) can change who holds what.
- You need to answer "what is the most the operator can take?", "can anyone stop me withdrawing?", "what happens if I lose my key?" or "what if the operator key is stolen?"
- You want tests that show a front-running or griefing attack fails, not just that the honest path works.

## Steps

### 1. Draw the money paths

List every circuit that moves the native token (in hall-cage: `deposit` in, `withdraw` and `rescue` out) and every circuit that changes a balance without moving tokens (`settleBatch`). For each, write who may call it and where the money can go. A cage's first invariant is that this list is short: in hall-cage **a settle moves no NIGHT**, and only three circuits do.

### 2. Check the six invariants against your contract

For each, ask the question. If your contract can't answer it the way the right-hand column does, that's a finding. Details, line links and tests are in [references/invariants.md](references/invariants.md).

| # | Invariant | The question | hall-cage's answer |
|---|---|---|---|
| I1 | **One deposit binds the payout address** | Can anyone, ever, send a player's money somewhere other than where they chose? | `payTo` is written at the first deposit and every later deposit must name the same address. `withdraw` and `rescue` send only to `payTo` |
| I2 | **Settles only reshuffle, and must balance** | Can the operator create, destroy or take money in a settle? | Debits = credits + rake; rake ≤ `maxRake`; each debit ≤ `roundCap`, ≤ the seat's remaining `atRisk`, ≤ balance; only players seated at that table and epoch; rounds in order |
| I3 | **The operator acts alone only under a capped, expiring permit** | Without the player's wallet, what's the most the operator can lose for them, and for how long? | A permit the player writes: one judge key, `cap` per seat, a `floor` of balance − cap it can never place below, `until` at most `maxGrant` past the block's clock. A stand or a revoke ends it, and nothing can block a revoke |
| I4 | **Rescue pays only the bound address** | If a player loses their key, can they still get out, and can a stranger misuse that? | Anyone may call `rescue(id)`. It sends the whole balance to `payTo` and nowhere else. It is refused while seated and while a permit is live, so a stranger can't kick a player out between seats |
| I5 | **No operator transaction can block a way out** | Can the operator (or a stolen key) keep a player's exit off the chain? | Exits read only what operator transactions don't write (split ledger maps). A stand can't be outrun by settles. A table with no settle for `escapeSecs` goes dead; a stand runs out after `escapeSecs` however long the table lives |
| I6 | **The operator can't change the rules quickly** | Can a new operator key take over, or the contract be upgraded, before players can leave? | Judge rotation waits a timelock ≥ escape window + clock slack, and the old key can cancel. Deployed with a maintenance authority nobody can use |

### 3. Write the attacks as tests, with the race harness

Happy-path tests can't show I3 and I5. You need the attacker's transaction and the victim's built against the **same** state and landed in the order the attacker wants. hall-cage's tests do that offline with the compiled circuits in the Compact simulator: `build` returns a transaction made against the state of the moment, and `land` replays it against whatever the state is later, the way the chain would. See [references/race-harness.md](references/race-harness.md).

To do the same for your contract, copy [`scripts/harness/`](scripts/harness/) into your project: `harness.mjs` gives you `makeWorld`, `build`, `call`, `land`, `at`, `refused` and `compileChanged` for any contract compiled with Compact 0.37.0 (circuits are async there: await `build`, `call` and `refused`), and `example/` has three contracts with 54 tests that pass (plus a copy of sealed-count-proof's `goal`, which `match` calls): `pot` (the smallest), `allowance` and `match` (`example/sim/` has 5 more, of the simulator itself: `npm run test:sim`). Compile your contract with `compact compile --skip-zk` (no proving keys needed for the simulator) and install the compact-runtime version your compiler's output checks for ([references/race-harness.md](references/race-harness.md#using-the-template)).

`land` replays with the budget the ledger would have declared when the transaction was built. A transaction can be refused for a stale read **or** because what landed first made it cost more than it declared; a map that grew is enough. Assert which one a test means (`land(tx, { wide: true })` takes the budget out), and rebuild in the test the way a real client would ([references/race-harness.md](references/race-harness.md#the-budget)).

Name each test after the attack, not the function (`a seated loser who deposits 1 STAR first cannot make the settle fail`), and assert both halves: the attack failed, and the honest transaction still landed.

### 4. Prove the tests have teeth

Run the attack tests against the contract **before** the fix. Each one must fail there. For rules you can't roll back to a real old version, run the sweep: `node scripts/harness/mutants.mjs <your.compact> <mutations.json> <test file>` takes one rule out at a time and requires a test to fail for each. hall-cage keeps the old cage #3 for this and has a test that runs `attacks.test.mjs` against it and requires every attack test to fail ([references/attacks.md](references/attacks.md#the-check-that-the-tests-have-teeth)). An attack test that also passes on the vulnerable contract proves nothing.

### 4b. Choose the switches, and state what each costs

If an operator acts under a cap, decide per permit or per window, and write down the most it can take: per window that is `cap × ⌈permit length / window⌉`, and two caps can go within moments either side of a window's end. If anyone can rescue a balance, decide how long it must sit untouched first: no delay lets a stranger send home a balance its owner is using; a delay makes a lost-key owner wait up to `maxGrant + delay`. [references/allowance.md](references/allowance.md) has both, with tests.

### 4c. If money should follow another contract's result

Read it with a cross-contract call inside the transaction that moves the money, check the result is about what you expect (the goal amount, the round), and give the contract deadlines that get the money out if the other contract never answers. A contract can't check that the address it calls holds honest code: say so, and say what a funder must read before funding. [references/match.md](references/match.md) does this for a sealed-count goal.

### 5. Pin what you don't guarantee

Write the limits down as passing tests named `KNOWN, ...`, so a later change that closes or widens them shows up. hall-cage has two; [references/limits.md](references/limits.md) lists them with the other gaps a reviewer should know about.

### 6. (Optional) Run hall-cage's tests yourself

Offline: GitHub and npm only, no chain and no keys. Needs git, Node 22+, pnpm 10 and the Compact compiler **0.31.1 as your default** while it runs (`compact update 0.31.1`; the pinned build is older than the examples). Switch back after to the default you had, or, if you had none, to 0.37.0; the examples call `+0.37.0` by name, so they don't depend on it. pnpm 10 setup and its pitfalls are in [references/tests.md](references/tests.md). Run it from your own work folder (not inside the skill), with the path to the script:

```sh
cd <your work folder>
node <this skill>/scripts/run-cage-tests.mjs hall-cage-e5ce2d1              # every test: about 30 s to compile, 1 min to test
node <this skill>/scripts/run-cage-tests.mjs hall-cage-e5ce2d1 --attacks    # attack, permit and rule tests: 8 s to test
```

It clones the public repo, checks out the pinned commit and refuses anything else, installs from the lockfile, compiles the three contracts, and runs the tests. It ends with `PASS: ...` and exit 0, or `FAILED: ...` with the reason. A skipped test counts as a failure, and an unknown option stops it before anything runs. Expected numbers and fixes are in [references/tests.md](references/tests.md).

## Safety rules

- **No chain.** Everything here runs in the simulator. Don't deploy hall-cage, the examples, or a contract modelled on them, to hold anything of value. They're unaudited; hall-cage is on test NIGHT only, and the examples have never been deployed.
- **Check Midnight facts before trusting them**, this skill's included: ask the Midnight docs (the Kapa MCP server, `https://midnight.mcp.kapa.ai`) what they say, and compile and run anything about Compact behaviour (Midnight Expert's `/midnight-verify:verify`). The budget rule here was checked against the ledger's own library, not a chain.
- **Link the pinned commit, not `main`.** Line numbers and test names in this skill are for `e5ce2d1`.
- **Don't claim an invariant you haven't tested.** If step 2 finds your contract answers a question the same way, say which test shows it. If there's no test, it's a hypothesis.
- **State the limits.** A review that lists invariants without the `KNOWN` gaps overstates the guarantee.

## What to report

1. The money paths (step 1) as a short table: circuit, who calls it, tokens in or out, where the money can go.
2. I1 to I6, one row each:

   | # | Verdict | Severity | Where | Test |
   |---|---|---|---|---|
   | I1 | holds / fails / not applicable | critical (money can leave to the wrong place or be taken), high (money can be held in or a way out blocked), medium (griefing that costs time or fees), low | circuit and line | the test that shows it, or "no test" |

   For a contract that fails most of them, lead with the critical rows and say the design needs the missing pieces (a bound address, a cap, a way out) before line-level fixes are worth listing.
3. The attacks you wrote, each with its result. Against a fixed contract, an attack test passes when the attack **fails**. Against the original, run it and record that the attack works (step 4); with only one version, write the tests so they assert the attack succeeds, and flip them when it's fixed.
4. The limits you're accepting.
5. If you ran step 6, the final `PASS` or `FAILED` line and the test counts.

## Troubleshooting

The messages that cost the most time. The harness is the same `sim.mjs` and `mutants.mjs` as sealed-count-proof's kit, byte for byte, so [its full table](https://github.com/Beo-Halfhand/halfhand-skills/blob/main/skills/sealed-count-proof/references/tests.md#when-something-fails) covers the harness; hall-cage's runner has its own in [references/tests.md](references/tests.md#when-it-fails).

| Message | Do |
|---|---|
| `compact compile +0.37.0` fails with a missing version | `compact update 0.37.0 --no-set-default` (your default compiler stays as it is) |
| `checkRuntimeVersion` error when a build is imported | Compiler and runtime don't match. Compact 0.37.0 output needs compact-runtime 0.22.0: run `npm ci --ignore-scripts` in `scripts/harness` |
| `Cannot find package '@midnight-ntwrk/compact-runtime'` from a `contract/index.js` | Compile into a folder under the harness (or a project with the runtime installed) |
| `land` returns false and `w.lastLandError` says `ran out of gas budget` | What landed first made this call cost more than it declared, and the chain refuses it the same way. Assert which refusal a test means: `land(tx, { wide: true })` takes the budget out, and a rebuild on the state now is what a real client does ([race-harness.md](references/race-harness.md#the-budget)) |
| `N refused(...) call(s) were never awaited`, exit 1 | Add the `await`: without it the check never ran |
| `INCONCLUSIVE: …` and exit 3 from the sweep | Not a verdict on your tests: check the machine isn't swapping, run the mutant alone (`--only <name>`), raise `MUTANT_RETRY_TIMEOUT_MS` if it is just slow |
| `FAILED: the default Compact compiler is X; the pinned builds need 0.31.1` (step 6 only) | `compact update 0.31.1` while it runs, then switch back to the default you had |
| `FAILED: pnpm X: the lockfile at the pin is pnpm 10's` (step 6 only) | `corepack use pnpm@10` in your work folder |

## Tested with

Compact 0.37.0 (language 0.29.0), compact-runtime 0.22.0, Node 26 on macOS arm64 and Node 22 on Debian 12, in the simulator only (6 December 2026; the same on Compact 0.36.1 with compact-runtime 0.21.0 on 30 November). The examples have never been deployed. hall-cage's own tests (step 6) run on Compact 0.31.1 at the pinned commit. Each run is in `built-against.json`.

## Network calls and what it runs

- **Install:** Midnight's Compact installer and `compact update --no-set-default 0.37.0` (Midnight's GitHub releases), and `npm ci --ignore-scripts` in `scripts/harness` (the npm registry: `@midnight-ntwrk/compact-runtime` 0.22.0, from the lockfile, with install scripts off).
- **The first compile with keys** (`npm run compile:example` builds `goal` and the simulator's `bank` with keys) fetches the proving parameters it needs from Midnight's server into `~/.cache/midnight/zk-params`; the compiler checks each file against a hash it carries.
- **After that, nothing touches the network.** `npm test`, `npm run test:sim`, `npm run test:held-out` and the sweeps run `compact compile +0.37.0` and `node --test` on this machine. A sweep can leave `example/managed/.broken-goal-*` folders, which are safe to delete.
- **Step 6 only (optional):** `scripts/run-cage-tests.mjs` clones `https://github.com/Beo-Halfhand/hall-cage.git`, checks out the pinned commit, and runs `pnpm install --frozen-lockfile --ignore-scripts` (the npm registry). It needs pnpm 10 and the default compiler set to 0.31.1 while it runs.
- No chain, no wallet, no keys, and no telemetry.

## Related skills

- [sealed-count-proof](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/sealed-count-proof): the verdict side; `match` pays out on its `goal` example's `outcome()`.
- [ground-fault](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/ground-fault): checks what a design's public facts give away before you build it.
- [dust-wallet](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/dust-wallet): a wallet that pays its own fees, for deploying.
- In MIDSKILLS: `compact`, `testing`, `midnight-security`, and the `example-payment-dapp` and `example-locker-dapp` templates, which are contracts of the kind this skill reviews and attack-tests.

## Status

**Released.** A fresh agent did this skill's task from this folder alone on 30 November 2026 (Debian 12, Node 22, in a `node:22-slim` container): the quick start, the examples' tests and sweeps, a review of the `allowance` example with an attack test of its own, and hall-cage's own tests; it found nothing wrong or missing. Three runs before it each found something, now fixed. On 6 December, after the move to Compact 0.37.0 and compact-runtime 0.22.0, fresh agents in the same setup ran the quick start, the tests and the sweep, and made a change of their own to `allowance` with tests that have teeth; the doc gaps they found are fixed. Every run is in `built-against.json`. The examples run on Compact 0.37.0 with compact-runtime 0.22.0, in the simulator only: never deployed, not audited.
