# capped-cage

For Midnight contracts that hold other people's money while another key can act on it: an operator, an agent, a judge, a relayer. It is a skill an AI coding agent reads (the steps, the six rules a cage must keep, what to report), and a test harness you can run without one.

## What it shows

- **Whether an attack works on your contract, offline.** Build a transaction now, let the attacker's land first, then replay yours the way the chain would. The replay uses the budget the ledger fixes when a transaction is built, so a transaction that would run out of budget on chain is refused here too.
- **Two example contracts, each tested rule by rule** and with a mutant sweep (one rule taken out at a time; a test must fail for every one):
  - `allowance`: an agent may spend from your balance up to a cap, per permit or per day. You can stop it at any time: nothing it lands first makes your stop stale, and if someone else's first deposit, grant or revoke lands first and pushes your stop past its budget, you rebuild it and send it again. Money leaves only to your own address, except through capped spends. If you lose your key, your money still gets home.
  - `match`: a sponsor's money goes to a group only if a sealed-count-proof goal deployment says the group's sealed savings reached the goal. Otherwise it goes back, and there is a deadline after which it goes back (one way to hold it up is still open: `references/match.md`, Races). The verdict is read by a cross-contract call, inside the same transaction that moves the money.

## What it guarantees

Each line has an id and a short hash of its text. Tests name the ids they cover (`// covers: ID@hash`), and the repo check flags a test whose line has changed since it was written. "Guarantees" means shown by the tests on the stack below, in the simulator and the circuit checker; nothing here is audited or shown on a chain.

- **CC-01** `1121dc` The race harness lands a transaction built earlier only if the ledger would still apply it: it is refused for a stale read, for costing more than the budget the ledger fixed when it was built, or for sending more than the contract holds.
- **CC-02** `81ce7f` A transaction lands at most once, only on the deployment it was built for, and a copy of it is refused.
- **CC-03** `0889d4` A transaction with cross-contract calls lands in every contract it touches or in none, and a contract can only be called if it was built with keys.
- **CC-04** `951e19` allowance: the first deposit fixes the payout address, and withdraw and rescue pay only to it.
- **CC-05** `1fe4a5` allowance: the operator spends only under a live permit its owner granted, and a permit loses at most its cap (cap window 0) or cap × ⌈(until − the grant's time) / window⌉.
- **CC-06** `0eb77b` allowance: the owner can revoke at any time, and no spend the operator lands first makes the revoke fail; another key's first deposit, grant or revoke landed first can push a revoke past the budget it declared (as often as someone pays to land one, the operator included; a revoke needs no deposit, so it costs only fees), a revoke rebuilt on the state then lands unless something else lands first, and the cap bounds what the operator can spend meanwhile.
- **CC-07** `296d97` allowance: once no permit is live and the balance has sat untouched for rescueDelay + clockSlack in declared time (at least rescueDelay in block time, however the times were declared), anyone can send the whole balance to its payout address; before that, nobody else can.
- **CC-08** `f8db12` allowance: a lost-key owner's balance can be sent home at most maxGrant + rescueDelay + clockSlack after the owner last acted, whatever the operator does.
- **CC-09** `58778f` allowance: entries written into a deployment's first state can't move anyone's money, and a deployment with switches out of range takes no money in.
- **CC-10** `5bcb7a` match: the pot goes to the beneficiary only if the bound goal deployment says met for the match's own goal; every other payout goes to the sponsor.
- **CC-11** `09594a` match: a refund needs not met or unproven or, once lapseAt has passed, a round that has not started when the refund lands; a met verdict always wins over a refund, and once backstopAt has passed, backstop() pays the sponsor whatever the verdict if nobody has released the pot.
- **CC-12** `88a35b` match: once backstopAt has passed, anyone can pay the sponsor back without the goal deployment answering.
- **CC-13** `ec6213` match: a pot written into the first state with no money behind it takes nothing in, and nothing pays out twice or from an empty pot.
- **CC-14** `045ed6` The quick start below runs on Compact 0.37.0 with compact-runtime 0.22.0 and Node 22 or newer, and npm test passes.

## What it doesn't

- **No chain, no proofs.** The simulator checks a contract's logic and what it would write, not that a proof verifies or a network accepts it. The examples have never been deployed. The worked example, hall-cage, runs on Preprod with test NIGHT.
- **Not an audit.** Nothing here is audited. Don't hold real money with these contracts.
- **`match`: anybody can hold up a payout.** `fund(1)` from a stranger, landing first, makes a payout built before it fail; build it again. The sponsor gains when a `release` is held off until `backstopAt`. A breaker-box run found this on 24 December 2026; the contract hasn't been changed (`references/match.md`, Races).
- **A contract can't see the code at an address it calls.** `match` trusts that the goal deployment is the real one, and that its first state is one a round could produce: a goal deployment planted as "done, met" makes `match` pay the beneficiary. Whoever funds it has to check that first (see `references/match.md`).
- **Who can change a deployed contract is decided at deploy time, not in the contract** (I6's upgrade half). A Midnight contract has a maintenance authority that can remove and insert its circuits' verifier keys and replace itself; Midnight.js's `deployContract` always installs a one-key authority (its `signingKey` option only chooses the key), and with no authority at all a contract can never be changed. The examples are never deployed here, so this skill tests none of it: decide it before a deployment holds funds (`references/allowance.md`).
- **The live chain's cost settings may differ** from the runtime's defaults the simulator uses.

## Quick start (about 5 minutes)

You need Node 22 or newer, git, and, for Midnight's installer, `curl` and `xz` (a slim Linux image has neither: `apt-get update && apt-get install -y curl xz-utils git`, as root).

```sh
# The Compact tool, if you don't have it yet (Midnight's installer):
curl --proto '=https' --tlsv1.2 -LsSf https://github.com/midnightntwrk/compact/releases/latest/download/compact-installer.sh | sh
# It puts compact in ~/.local/bin for new login shells: open one, or add that folder to PATH in this one.
# The compiler these examples are built for. Your default compiler stays as it is:
compact update --no-set-default 0.37.0

git clone https://github.com/Beo-Halfhand/halfhand-skills
cd halfhand-skills/skills/capped-cage/scripts/harness
npm ci --ignore-scripts          # compact-runtime 0.22.0, from the lockfile
npm run compile:example          # six contracts; goal and the simulator's bank with keys, which fetches proving parameters the first time
npm test                         # 54 tests: pot 6, allowance 30, match 18
```

Optional: `npm run sweep:example` runs both mutant sweeps (80 mutants, about 5 to 9 minutes; a sweep can leave `example/managed/.broken-goal-*` folders, which are safe to delete). `npm run test:held-out` runs 38 tests a reviewer wrote from this README alone (about a minute).

## The example to copy: an agent's allowance

`example/allowance.compact` is deployed with an operator and two switches:

```js
// operator's key id, cap window, rescue delay, longest permit, clock slack (seconds)
args: [operatorId, 86400n /* a daily cap; 0 = per permit */, 3n * 86400n /* rescue after 3 untouched days */, 7n * 86400n, 60n]
```

The owner deposits and grants a permit (`grant(cap, until, now)`); the operator spends under it (`spend(owner, amount, to, now)`); the owner can `revoke` or `withdraw` at any time. The most a permit can lose is `cap × ⌈length / window⌉`. Two caps can go within moments either side of a window's end, so a per-day cap is not a per-24-hours one. `references/allowance.md` explains each rule and the test that shows it.

To use it: copy `scripts/harness/` into your project, change the contract, and keep the tests that still apply. Each test is named after the attack it tries.

## Runs on the current stack

Measured on 6 December 2026: Compact compiler 0.37.0 (language 0.29), compact-runtime 0.22.0, Compact tool 0.5.3 (the matrix listed 0.5.1 that day), on Node 26.14.0 (macOS arm64) and Node 22.23.5 (Debian 12 arm64, in a node:22-slim container, by a fresh agent following the quick start above). The compiler and runtime are the versions Midnight's compatibility matrix has listed for Mainnet, Preview and Preprod since 4 December. 54 tests pass (and 5 of the simulator itself, `npm run test:sim`), and both sweeps catch every mutant except one marked equivalent with the reason. CI runs the tests and the sweeps. On 0.36.1 and compact-runtime 0.21.0 (29 and 30 November, also on x86_64) the counts were the same, with 3 simulator tests. hall-cage's own tests at the pinned commit are an older build (compiler 0.31.1) and run with that compiler.

## Where it plugs in

It works alone. In a house's electrical panel this would be **the breaker**: it lets so much through, then it trips.

- **Takes in:** your contract. The `match` example also reads the result of a sealed-count-proof `goal` round, inside the transaction that moves the money.
- **Hands on:** a test run that ends 0 or not 0, the most an operator can take (one number, from the table in `references/allowance.md`), and one row per rule with the test that shows it.
- **Doesn't cover:** who can change the contract after it is deployed, and anything that happens on a chain.

## If your AI works with it

Most people hand this folder to their AI. This is what it should know first.

- **How it works:** `SKILL.md` has the steps, `references/race-harness.md` how a late transaction is replayed.
- **What the settings change** (`allowance`; all fixed when it is deployed). *Cap window:* 0 makes the cap count for the permit's whole life; a window lets the operator take the cap again in each one. *Rescue delay:* longer protects a balance in use, and makes an owner who lost their key wait longer. *Longest permit:* longer means fewer grants to sign, more windows under one permit, and a longer wait after a lost key.
- **Better from worse:** better is a smaller number for the most an operator can take, more rules with a test that fails when the rule is taken out, and fewer `KNOWN` gaps. More passing tests is not better by itself: a test that also passes on the broken contract shows nothing.
- **Try one change:** change one switch or one rule, run `npm test`, then the sweep, and compare both with the run before. Keep it only if every rule still has a test that catches it.
- **Never loosen these to get a pass:** the payout address that is fixed by the first deposit, the owner's way to revoke, the deadline that gets the money out, and a test's reason for failing. Don't mark a mutant "equivalent" unless you can say why it can't matter. A change to a cap or a delay is the owner's to make; an AI can suggest it.

## Files

| File | For |
|---|---|
| `SKILL.md` | The agent: when to use it, the steps, the safety rules, what to report |
| `references/invariants.md` | The six rules a cage keeps, in hall-cage's code, with line links and tests |
| `references/attacks.md` | Every hall-cage attack test, and the check that they fail on the old contract |
| `references/race-harness.md` | Testing front-running offline: build now, land later; the budget; contracts that call contracts |
| `references/allowance.md` | The allowance example: the cap and rescue switches, the most an operator can take |
| `references/match.md` | The match example: money that moves only on a sealed-count verdict |
| `references/limits.md` | What a cage does not guarantee |
| `references/tests.md` | Running hall-cage's own tests offline |
| `references/hall-cage.md` | hall-cage's files at the pinned commit, and the words used in them |
| `scripts/run-cage-tests.mjs` | Clones hall-cage at the pin and runs its tests (no chain, no keys) |
| `scripts/harness/` | The harness: `sim.mjs` (the simulated chain) and `mutants.mjs` (the sweep), both the same files as in sealed-count-proof, `harness.mjs`, and `example/` with four contracts and their tests (pot, allowance, match, and a copy of sealed-count-proof's goal), plus `example/sim/`: two fixtures and the simulator's own tests |

**Status:** released (2026-11-30). See the table in the [halfhand-skills README](https://github.com/Beo-Halfhand/halfhand-skills#skills).

Try it, and tell us what broke: [open an issue on GitHub](https://github.com/Beo-Halfhand/halfhand-skills/issues/new?template=tried-a-skill.yml).
