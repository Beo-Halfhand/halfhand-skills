---
name: sealed-count-proof
description: Design, build or review a Midnight (Compact) contract where several parties each seal private values on chain and later prove, without showing them, a count (how many match a public question) or whether a sum of sealed amounts reached a goal, with one yes or no public and a named auditor making the proof. Uses the public hall-cage dice proof as the worked example and ships two small example contracts with a test kit for Compact 0.37.0. Covers the seal (domain tag, random nonce, slot, round, contract address), fair randomness nobody can grind, the proof circuit, adding counts with Counters, silence and time windows, what each proof gives away, and testing at three levels (the contract's own refusals, a cheat's client through the circuit checker, a changed circuit against the real one), plus a privacy scan, a plain-JavaScript mirror and a mutant sweep. Use it for sealed hands, dice, ballots, bids, inventories or savings goals where a count or total must be trusted unseen. No chain, no keys.
metadata:
  status: released
  status-date: "2026-11-30"
---

# sealed-count-proof

**What it is.** Several parties each seal private values on chain. Later, a public question is asked ("how many yes?", "how many are under the line?"), and each party answers with a zero-knowledge proof that says: *this count comes from the values I sealed*. Only the count goes on chain. The chain adds the counts and states the result, so nobody's word decides it, the operator's included. A second kind of proof answers whether a group's sealed amounts reached a goal, with one yes or no public and the amounts never.

Real uses:
- **Ballots:** how many voted yes, sealed until the count. If each voter seals one value, the count shows each vote: see step 1 before using it as a secret ballot.
- **Bids:** how many sealed bids meet a threshold, without showing a bid.
- **Inventory counts:** a count over each site's sealed stock, such as how many sites are under their reorder line.
- **Savings goals:** whether a group's sealed amounts reached the goal, proven by a named auditor (the `goal` example).
- **Sealed hands:** dice or cards in a game, where the values must also be random and nobody may steer them (step 3).

**One live example** is the dice proof in [hall-cage](https://github.com/Beo-Halfhand/hall-cage) (Apache-2.0): `contracts/dice-proof.compact` (8 circuits) and `test/dice-proof.test.mjs` (72 tests), read at the pinned commit **`e5ce2d1`**. It runs Cup & Claim, a bluffing dice game, on Midnight Preprod, and it is the worked example in the steps below. This skill explains it and links to it; it doesn't copy it. The non-game uses have their own examples in the kit: `tally` (a count over sealed values) and `goal` (a savings goal with a named auditor). The code at the pin is an older build (Compact 0.31.1, compact-runtime 0.16.0). The kit that ships here runs on the current compiler, 0.37.0 with compact-runtime 0.22.0.

| You get | Where |
|---|---|
| The pattern, piece by piece, each with the lines in the dice proof that do it | [references/pattern.md](references/pattern.md) |
| Testing it: the three levels of "refused", the privacy scan, the plain-JavaScript mirror, stale builds, the mutant sweep | [references/tests.md](references/tests.md) |
| A small generic contract (`tally`) and a test kit for **your** contract, on Compact 0.37.0: 77 tests and two mutant sweeps that pass | [`scripts/kit/`](scripts/kit/), [references/kit.md](references/kit.md) |
| A second kind of proof: did a group's sealed amounts reach a goal? One yes or no goes public, the amounts never do, and a named auditor makes the proof. Example contract `goal`, with its tests and sweep | [references/goal.md](references/goal.md), [`scripts/kit/example/goal.compact`](scripts/kit/example/goal.compact) |
| What the proof does **not** settle: what stays trusted | [references/limits.md](references/limits.md) |
| A map of the dice proof's files at the pin, and the words used in them | [references/hall-cage.md](references/hall-cage.md) |
| Running hall-cage's dice tests (no chain, no keys) | [`scripts/run-dice-tests.mjs`](scripts/run-dice-tests.mjs) |

**Not covered:** deploying, wallets and fees (see the [dust-wallet](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/dust-wallet) skill), the money side (see [capped-cage](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/capped-cage), whose `match` example pays out on the goal example's verdict), proving servers, mainnet. The dice proof is a **Preprod prototype on test NIGHT, not audited**. Use it as a pattern to reason with.

## When to use

- Several parties hold private values, and a count, tally or "does anyone have more than N" must be trusted without revealing the values: card or dice games, sealed ballots, sealed-bid thresholds, private inventories, attestations.
- A group's private amounts must be shown to reach a goal (or not) without showing any one of them: a savings group's target, pledges that unlock a purchase. That is the sum kind, in [references/goal.md](references/goal.md). The steps below are written for the count; the seal, the windows, the three test levels and the sweep carry over unchanged.
- You're reviewing such a contract and need to ask: can a party change their values after seeing others? Can anyone pick their own random values? Can a party lie about their count? Can the operator? What does silence do?
- You need tests that show a cheat is refused by the circuit, not just by the client's own code.

## Steps

### 1. Decide what's sealed, what's public, and when the question is fixed

Write down: the owner of each sealed value, the question and **when** it becomes known, and exactly what goes public. In this pattern **each owner's count is public**, and that is by design: each owner proves their own count, so no single prover holds everyone's secrets. A design that publishes only the total (or only yes/no) needs one prover to know every secret, which is what this pattern exists to avoid. When that trade is the right one, because the amounts must stay off the chain and the group can name someone to see them, use the sum kind in [references/goal.md](references/goal.md).

**If each party seals one value and the question is about that value, the count *is* the value.** A yes/no ballot counted this way publishes every vote at counting time, linked to its slot: it gives *sealed until the count*, not a secret ballot. For secrecy, the slots themselves must be unlinkable to people (for example anonymous membership proofs), or use another design. Say this in the review whenever a party has one value.

Then decide which kind of values you have:

| Kind | Example | What has to be fair |
|---|---|---|
| **Chosen** by the owner | ballots, bids, inventory, the `tally` example | Values can't change after the seal; the question is asked after sealing closes |
| **Random**: nobody may choose them | dice, cards | The above, and nobody (owner or operator) can steer the values, so they must come from secrets everyone committed to before anyone could see the others (step 3) |

### 2. Design the seal

A seal is `persistentHash(domain tag, secret, ids, contract address)`, written once. Each part closes a hole; the [pattern reference](references/pattern.md#the-seal) links the dice proof's lines and the tests that prove each one.

- **A random 32-byte nonce or seed** inside it. Without one, a small set of values can be guessed: five dice are 7,776 possibilities.
- **A domain tag** per hash (`pad(32, "app:commit:v1")`), so a hash made for one purpose can't stand in for another.
- **The slot, round and seat** (whatever names the place), so a seal or proof can't be replayed at another place or in another round.
- **The contract's address** (`kernel.self().bytes`), so a seal or proof from another deployment, including a decoy the operator deployed, means nothing here.
- **Written once, and never zero**: refuse a second seal on the same slot (otherwise anyone can overwrite another's) and refuse the all-zero value.
- **Only the slot's holder seals it**, and the holders are fixed before sealing starts (named when the round opens, or at deployment), so nobody can take a slot first, seal many slots, or stuff a ballot. The dice proof names each player seat by a key hash at `openRound` and checks the key at `commitCup`. The `tally` example leaves slots open to anyone to stay small: don't copy that part.
- **Phase changes are authorised and happen once**: who may close sealing, ask the question, finish? Each should be one named key, or anyone only after a deadline, and never twice.

### 3. If the values must be random: make grinding impossible

For random values, derive them from the owner's seed **and** a salt everyone contributes to, in an order where nobody can see anything useful before they're locked in. The dice proof's order (details and lines in [pattern.md](references/pattern.md#fair-randomness-nobody-can-grind)):

1. The round opens with the house's seed sealed, the house's own seats sealed, and each player seat **named by the hash of the seal it will post** (the player's page sends it first). From here no seat can try seeds until the dice suit it.
2. Players post those seals from their own keys.
3. The house opens its seed (it must match its seal) only after every player has sealed or the window has closed. The chain computes `salt = H(house seed, round, every seal, contract address)`.
4. Each cup's values = `H(salt, that cup's seed, seat)`. Only the cup's owner can compute them.

Write down the choice that remains (the house can refuse to open after computing its own bots' dice): [limits.md](references/limits.md) has the dice proof's numbers for it.

### 4. Write the proof circuit

One circuit takes the private values from a witness, and it's the only place they enter:

```compact
const h = handOf(s);                                               // witness: private
assert(disclose(commitOf(h, s, kernel.self().bytes) == commits.lookup(s)), "not the sealed hand");
assert(disclose(countOf(h.values, target) == n), "not this slot's count");   // n is the public claim
answers.insert(s, n);                                              // only the count goes on chain
```

Prove the claimed count equals the computed one, rather than computing a count and publishing it, so the public input is the claim and the circuit is the check. Optionally add a "show" circuit with the same seal check that puts the values on chain (the dice proof's `showCup`). Keep the counting arithmetic in **pure** circuits so anyone can run it off chain. hall-cage wraps each witness-derived comparison in `disclose()` to mark the one bit the assert reveals; Compact 0.37.0 also accepts it without, as 0.36.1 and 0.31.1 did (checked), so treat it as documentation, not a compiler requirement: the compiler won't stop a leak through an assert, the privacy scan has to.

### 5. Add on chain, with no one's word

- Keep running totals in **`Counter`s**. An increment reads nothing, so answers that land in the same block don't make each other stale. With a plain number, `total = total + n` reads the total, and only the first of three same-block answers lands (the kit's `why Counters` test shows `true false false`, and still `false false` with the budget taken out).
- **Expect rebuilds anyway.** Each call's budget is fixed when it is built (its cost then, plus the ledger's 20% margin), and in a small state the first answer's writes can push the others past it. In the kit's examples only the first of several same-block answers or seals fits; the others are refused for their budget, rebuilt, and land. A client should rebuild and resend a call refused for its budget ([kit.md](references/kit.md#notes)).
- **`finish` takes no argument.** The result is what was proven, not what the caller says.
- Settle early when the proven counts already decide it: the dice proof's `finish` holds the bid when `known >= bid` and fails it when even five of a kind from every silent cup couldn't reach it (`known + pending * 5 < bid`).

### 6. Decide what silence means, and fix the clock

- **Windows fixed at deployment**, in `sealed ledger` fields, so nobody can shorten them for one round. **The constructor's own bounds are not enough**: a deployment carries its starting state with no proof of how it was made, so constructor asserts only stop an honest deployer's mistakes. Any ledger value can be planted in that starting state, the phase included, so a later circuit can't rely on an earlier one having run. Check the bounds again inside every circuit that seals or decides (the `goal` example does), and have each party's client read the deployment's first state and its verifier keys before sealing ([references/goal.md](references/goal.md), "The deployment is not proven"). hall-cage's v2 design adds bounds between windows too ([limits.md](references/limits.md)).
- **A declared `now`**: the circuit checks `blockTimeGte(now)` and `blockTimeLt(now + slack)`. Add the slack to every deadline the caller sets, or back-dating eats into the other side's window.
- **Who answers first**: in the dice proof, the house's seats answer in their own window before the players, so the house can't read a player's count and then decide to go quiet.
- **What silence costs**: decide per seat. The dice proof: a silent bidder or caller loses; a silent house seat loses for the house; any other silent seat that could change the result voids the round; a house that never opens its seed can be voided by anyone, and that counts against it on chain.

### 7. Test at three levels, then sweep

Copy [`scripts/kit/`](scripts/kit/) and follow [references/kit.md](references/kit.md). The levels ([references/tests.md](references/tests.md)):

1. **The contract's own code refuses** (`await refused(() => w.build(...), /the assert's message/)`; circuits are async with this runtime, and the kit ends the run with an error if a `refused` is not awaited). Necessary, and proves nothing about a cheat. Rules that read a map entry which isn't there stay at this level: even the cheat build throws at the lookup, so there is no transaction to check.
2. **A cheat's client**: the compiled JavaScript with every assert removed builds the bad transaction anyway, and the **circuit checker** over the real circuit's ZKIR must refuse it. Start with a control: the honest transaction passes through the cheat's code.
3. **A changed circuit**: a changed source, really compiled (`compileChanged`), builds it; the checker over the **real** circuit must refuse it. Include a control: the changed build still passes the real checker on a circuit it didn't change. The checker has two ways of not accepting, a no (`'refused'`) and stopping dead on a transaction that doesn't fit the circuit at all (`'crashed'`); the kit tells you which, and a crash shows less than a no.

Plus: a **privacy scan** (the secret is absent from the public part of what was built, and present in the private part, so the scan works), a **plain-JavaScript mirror** matched bit for bit, **stale builds** (built in time, landed late), and the **mutant sweep** (`mutants.mjs`): delete or change one rule at a time and require a test to fail. A surviving mutant is a hole in the tests, or a change that can't matter, and it must say which (`"equivalent": "<why>"`).

### 8. Write down what stays trusted

A proof of a count proves that count, and nothing about the page that made the seed, the prover that saw it, which seats are really the operator's, or whether money follows the result. List these for your contract; [limits.md](references/limits.md) has the dice proof's list to start from.

### 9. (Optional) Run the dice proof's own tests

No chain and no keys; the network is used only for the GitHub clone and npm. Needs git, Node 22+, pnpm 10 and the Compact compiler **0.31.1 as your default** while it runs (`compact update 0.31.1`): the pinned build is older than the kit. Switch back after to the default you had, or, if you had none (the quick start sets none), to 0.37.0; the kit calls `+0.37.0` by name, so it doesn't depend on it. pnpm 10: `corepack enable` (as root where Node lives in a system folder), then `corepack use pnpm@10` in your work folder, which writes a `package.json`, `pnpm-lock.yaml` and `node_modules` there; corepack's own default is a newer major, which the script refuses. From your own work folder:

```sh
node <this skill>/scripts/run-dice-tests.mjs hall-cage-e5ce2d1              # clone, compile, 72 tests: about 30 s
node <this skill>/scripts/run-dice-tests.mjs hall-cage-e5ce2d1 --mutants    # and the 99-mutant sweep: about 11 min more
```

It ends with `PASS: ...` and exit 0, or `FAILED: ...` with the reason. A skipped test or a surviving mutant counts as a failure.

## Safety rules

- **No chain.** Everything here runs in the simulator and the circuit checker. Don't deploy the example, or the dice proof, to decide anything of value: neither is audited.
- **Link the pinned commit, not `main`.** Line numbers and test names are for `e5ce2d1`.
- **Never ship a seal without a random nonce or seed**, and never let the operator choose a party's seed. Generate it on the party's own device.
- **Don't claim a refusal you only tested at level 1.** Say which level each test reaches, and for level 3 whether the checker refused or crashed.
- **Check Compact facts by compiling and running them**, on the compiler you use. What this skill says about the compiler and the runtime was checked that way for 0.37.0 and 0.22.0 (and before that for 0.36.1 and 0.21.0); both change between versions. For what the Midnight docs say, ask the Kapa MCP server (`https://midnight.mcp.kapa.ai`); for whether Compact code does what you think, Midnight Expert's `/midnight-verify:verify` compiles and runs it.
- **Don't publish secrets in tests or logs**: the kit's privacy scan prints nothing it finds.

## What to report

1. The shape (step 1): who seals what, what's public, when the question is fixed, chosen or random.
2. One row per property:

   | Property | Holds? | Where | Test, and its level |
   |---|---|---|---|
   | Only a slot's holder seals it; holders fixed before sealing | yes / no / n.a. | circuit and line | name, level 1/2/3 |
   | Values can't change after the seal | | | |
   | Seal bound to place, round and deployment | | | |
   | Nobody can grind random values | | | |
   | A wrong count or other values are refused | | | |
   | Only the count goes public (privacy scan) | | | |
   | The total is added on chain, `finish` takes no claim | | | |
   | Same-block answers never conflict in what they read (and how many fit their budget) | | | |
   | Windows fixed and bounded; silence decided per seat | | | |
   | Phase changes authorised, and once | | | |
   | What one party's count reveals (all of their value, if they hold one) | | | |

3. The mutant sweep's last line, and every equivalent mutant with its reason.
4. What stays trusted (step 8).
5. If you ran step 9, the final `PASS` or `FAILED` line.

## Troubleshooting

The messages that cost the most time. The full table, with every message the kit and the sweep print, is in [references/tests.md](references/tests.md#when-something-fails).

| Message | Do |
|---|---|
| `compact compile +0.37.0` fails with a missing version | `compact update 0.37.0 --no-set-default` (your default compiler stays as it is) |
| `checkRuntimeVersion` error when the build is imported | Compiler and runtime don't match. Compact 0.37.0 output needs compact-runtime 0.22.0: run `npm ci --ignore-scripts` in the kit and use the lockfile's versions |
| `Cannot find package '@midnight-ntwrk/compact-runtime'` from a `contract/index.js` | Compile into a folder under the kit (or a project with the runtime installed) |
| `land` returns false and `w.lastLandError` says `ran out of gas budget` | What landed since the build made this call cost more than it declared, and the chain refuses it the same way. Rebuild on the state now; `land(tx, { wide: true })` shows whether the reads alone would still apply |
| `N refused(...) call(s) were never awaited`, exit 1 | Add the `await`: without it the check never ran |
| `the checker gave no answer for <circuit> in 60 s` | A fault, never a refusal: run that test alone and report it |
| `test process N is still running` in `npm run test:sweep`, in a container | Start the container with an init (`docker run --init`), or run under `tini -s --` |
| `INCONCLUSIVE: …` and exit 3 from the sweep | Not a verdict on your tests: check the machine isn't swapping, run the mutant alone (`--only <name>`), raise `MUTANT_RETRY_TIMEOUT_MS` if it is just slow |
| `the default Compact compiler is X; the pinned build needs 0.31.1` (step 9 only) | `compact update 0.31.1` while it runs, then switch back to the default you had |

## Tested with

Compact 0.37.0 (language 0.29.0), compact-runtime 0.22.0, `@midnightntwrk/zkir-v3` 3.2.1, Node 26 on macOS arm64 and Node 22 on Debian 12, in the simulator and the circuit checker (6 December 2026; the same on Compact 0.36.1 with compact-runtime 0.21.0 on 30 November). The `goal` example ran one round on Preview on 28 November. hall-cage's dice tests (step 9) run on Compact 0.31.1 at the pinned commit. Each run is in `built-against.json`.

## Network calls and what it runs

- **Install:** Midnight's Compact installer and `compact update --no-set-default 0.37.0` (Midnight's GitHub releases), and `npm ci --ignore-scripts` in `scripts/kit` (the npm registry: `@midnight-ntwrk/compact-runtime` 0.22.0, `@midnightntwrk/zkir-v3` 3.2.1, from the lockfile, with install scripts off).
- **After the install, nothing touches the network.** `npm test`, `npm run test:sweep`, `npm run test:held-out` and the sweeps run `compact compile +0.37.0 --skip-zk` and `node --test` on this machine. The sweep and `compileChanged` write scratch folders under `scripts/kit/managed/` and remove them when they exit.
- **Step 9 only (optional):** `scripts/run-dice-tests.mjs` clones `https://github.com/Beo-Halfhand/hall-cage.git`, checks out the pinned commit, and runs `pnpm install --frozen-lockfile --ignore-scripts` (the npm registry). It needs pnpm 10 (`corepack use pnpm@10` writes a `package.json`, `pnpm-lock.yaml` and `node_modules` into your work folder) and the default compiler set to 0.31.1 while it runs.
- No chain, no wallet, no keys, no proof server, and no telemetry.

## Related skills

- [capped-cage](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/capped-cage): the money side; its `match` example pays out on this skill's `goal` verdict.
- [ground-fault](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/ground-fault): before you build, checks what your design's public facts give away together.
- [dust-wallet](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/dust-wallet): a wallet that pays its own fees, for deploying.
- In MIDSKILLS: `compact`, `testing` and `midnight-security`.

## Status

**Released.** A fresh agent did this skill's task from this folder alone on 30 November 2026 (Debian 12, Node 22, in a `node:22-slim` container): the quick start, the kit's tests and both sweeps, a variant of `tally` of its own with a test at each level and its mutations swept, and the dice proof's own tests and sweep; it found nothing wrong or missing. Two runs before it each found something, now fixed. On 6 December, after the move to Compact 0.37.0 and compact-runtime 0.22.0, fresh agents in the same setup ran the quick start, the tests, the tally sweep and the sweep's own tests, and changed an example of their own (five members in `goal`, six values in `tally`) with tests that have teeth; the doc gaps they found are fixed. Every run is in `built-against.json`. The kit runs on Compact 0.37.0, compact-runtime 0.22.0 and zkir-v3 3.2.1, in the simulator and the circuit checker; the goal example also ran one round on Preview (28 November). Not audited.
