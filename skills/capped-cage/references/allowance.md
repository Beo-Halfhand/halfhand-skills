# The allowance example: a capped operator, with two switches

[`scripts/harness/example/allowance.compact`](../scripts/harness/example/allowance.compact) is a small cage of our own (not hall-cage's): an owner deposits, and one operator (an agent, a bot, a service) may spend from that balance under a permit the owner writes. It is the shape to copy when you want "my agent may spend up to X a day from this, and I can stop it at any time". It runs in the simulator on Compact 0.37.0. It is not audited and has never been on a chain.

## The circuits

| Circuit | Who | Does |
|---|---|---|
| `deposit(payout, amount, now)` | the owner | money in; the first deposit binds the payout address (I1) |
| `withdraw(amount, now)` | the owner | money out, to the bound address only; works while a permit is live |
| `grant(cap, until, now)` | the owner | a permit: the cap, and an end after now and no more than `maxGrant` away (I3). A new grant replaces the old one and starts its count again |
| `revoke(now)` | the owner | ends the permit. It reads nothing the operator writes, so no spend landed first can make it stale (I5) |
| `spend(owner, amount, to, now)` | the operator | under a live permit, up to the cap, to any address it names |
| `rescue(owner, now)` | anyone | the whole balance, to the bound address only, once no permit is live and the balance has sat untouched for `rescueDelay` (I4) |

## The two switches

Both are fixed at deployment and re-checked by every circuit that lets money in or lets the operator act.

| Switch | Values | What it changes |
|---|---|---|
| `capWindow` | `0`, or 1 hour to `maxGrant` | `0`: the cap is for the permit's whole life. `86400`: a daily cap. Windows run back to back from the grant (day 1, day 2, …); after a pause of two windows or more, the next starts at the spend |
| `rescueDelay` | 0 to a year | how long a balance must sit untouched (no deposit, withdraw, grant, revoke or spend) with no live permit before anyone may send it home, in block time. The circuit asks for `rescueDelay + clockSlack` in declared time, because the last touch's declared time may lag its block. `0` is close to hall-cage's rule: a minute (`clockSlack`) after the last touch |

## The most the operator can take

| `capWindow` | At most, per permit | Test |
|---|---|---|
| `0` | `cap` | `cap per permit (capWindow 0)…` |
| `N` seconds | `cap × ⌈(until − the grant's time) / N⌉` | `per day: the operator spending the whole cap as early as each window allows…` (7 caps out of a week) |

Each window starts at least `N` after the last in declared time, and a declared time is never ahead of block time, so a laggy `now` can't add a window. Three things the table doesn't say:

- **Two caps can go within moments of each other**, either side of a window's end (`cap per day…` spends one cap a second before the day is out and another a second after). A per-day cap is not a per-24-hours one. If that matters, lower the cap or use `0` with short permits.
- **The operator chooses where the money goes.** The cap is the most it can send anywhere. To limit *where*, bind payees at deployment (not built here).
- **A new grant resets the count, and races the operator.** An owner who grants again to lower a cap can find the operator spent the old cap first, and the new grant then counts from zero (`KNOWN: lowering a cap by granting again races the operator…`: 510 went against an intended 10). To lower a cap, revoke first and grant after.

## The rescue switch, and what it closes

hall-cage's rescue (delay 0) lets anyone send a balance with no live permit home at any moment. Its limits page pins the cost as a `KNOWN` test: a house float deposited just before it sits can be sent home by a stranger first. The example shows the same with delay 0 (`rescue, delay 0: a stranger can send home a balance its owner just deposited…`) and shows a delay closing it (`rescue, delay 3 days: a stranger cannot send home a balance in use…`).

What a delay costs: a lost-key owner waits longer. With a permit live when the key was lost, the money gets home at most `maxGrant + rescueDelay + clockSlack` after the owner last acted, whatever the operator does (`a lost key…`): the permit ends by itself, the operator's last spend restarts the wait, and nothing after that can touch the balance.

## Races

| Race | Result | Test |
|---|---|---|
| The operator lands a spend before the owner's revoke | the revoke still lands, within its declared budget | `I5: a spend the operator lands first…` |
| Another key's first deposit, grant or revoke lands before the owner's revoke (a revoke by a key that never deposited costs only fees: `revoke` doesn't check `payTo`) | the revoke can run past its declared budget (a map it reads grew; whether it does depends on the map's size), as often as someone lands one first, the operator with a fresh key included; rebuilt on the state then, it lands unless something else lands first. The operator can spend under the cap until it does | the held-out tests (`CC-06`); `I5: a stranger's first deposit…` |
| The operator lands a spend before the owner's withdraw | the withdraw is stale (it read the old balance); the cap bounds how often, and a revoke ends it | `KNOWN: a spend landed first makes a withdraw built before it stale…` |
| The owner uses the balance before a stranger's rescue lands | the rescue is stale | `rescue, delay 3 days: the owner using the balance restarts the wait…` |

## The deployment

As in sealed-count-proof's goal example, the chain doesn't run the constructor, so a deployment's first state can hold anything. Two defences, and one thing to read:

- **Switches out of range:** `deposit`, `grant` and `spend` run the constructor's checks again on the ledger, so such a deployment takes no money in and lets no operator act (`a first state written by hand with switches out of range…`). `withdraw` and `revoke` check nothing about the deployment.
- **Entries planted in the first state** (a balance, a payout address, a live permit, under any id): a deployment's address is the hash of its deploy, first state included, so the first state can't contain anything that names that address. Every id's first deposit writes a mark that does (`born`), and `spend` and `rescue`, the two circuits that act on an id they are given, require it. The owner's own circuits act only on the caller's id, which names the address too (`ownerId`), so nothing can be planted under it. A planted balance can't be rescued or spent with other people's money, and an owner's id (`ownerId`, which names the address too) can't be planted ahead of a deployment (`a first state written by hand with entries in it…`). The ledger refuses a deploy that carries tokens, so planted entries never have money behind them.
- **Still read before depositing:** the operator's key id and the switches, which are whatever the deployer wrote.

## Tests and sweep

30 tests in [`allowance.test.mjs`](../scripts/harness/example/allowance.test.mjs), with every payment checked by recipient and amount and the contract's holdings checked against its ledger; 52 mutants in [`allowance-mutations.json`](../scripts/harness/example/allowance-mutations.json): 51 caught by a test and 1 marked equivalent with the reason (`npm run sweep:allowance`).

## Changing it

- **Two operators**, or one per permit: put the operator's key id in the permit instead of the deployment.
- **Payees fixed at deployment**: a `Set<Bytes<32>>` of allowed payee addresses, checked in `spend`.
- **A floor**: the operator may never take the balance below a figure the owner sets (hall-cage's `floor`).
- **Shielded money**: not covered. Everything here, balances and payments included, is public ledger state.
- **A limit per permit** ("never more than 5,000 in one permit, whatever the cap"): a running total per permit, set to 0 by `grant`, checked and added to in `spend`. One more map changes more than the rules: re-check the KNOWN budget races (which map sizes overrun moves; see [race-harness.md](race-harness.md)), add the new map to what the planted-state test plants, and make sure every `from` in `allowance-mutations.json` still matches once, or the sweep calls that mutant broken.

## Who can change it after deployment (I6)

Nothing in `allowance.compact` rotates the operator key (`operator` is `sealed`), so the contract itself has no upgrade path. The chain gives one anyway: every deployed contract has a maintenance authority, a committee of keys with a threshold, that can remove a circuit's verifier key (the network then refuses that circuit), insert one, and replace the authority. Midnight.js's `deployContract` always installs a one-key authority: the key you pass as `signingKey`, or a freshly sampled one, kept in your private state provider; a contract deployed with no authority is never changeable (Midnight docs, "Contract updatability and the maintenance authority", checked 2026-11-30). For funds like these, whoever holds that key can stop `withdraw` and `rescue`, or put in different rules. Decide before deploying: an authority that several independent people hold, or none at all, and say which. The simulator has no maintenance authority, so no test here covers it.
