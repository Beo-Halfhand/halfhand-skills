# What the cage does not guarantee

hall-cage at `e5ce2d1`. A review that lists the invariants without these overstates them.

## Pinned as `KNOWN` tests (they pass, and describe a gap)

| Test (permit.test.mjs) | The gap | Mitigation in hall-cage |
|---|---|---|
| `KNOWN, F5 is not closed for a house float: its deposit carries the empty permit, so it can be sent home between the deposit and its sit` | A balance with no permit can be rescued (to its own bound address) by anyone whenever it isn't seated. For a house float deposited just before it sits, a stranger can send it home first. No money is lost, but the table doesn't open | Deposit floats with a short permit naming the judge itself; the same test shows that blocks the rescue |
| `KNOWN, L1 bounds F5, not a seat: a judge that seats a lost-key player before until, and keeps the table alive, holds them past maxGrant` | `maxGrant` bounds how long a **permit** holds a lost-key player. A seat holds them separately: a seat binds until the judge releases it or the table goes quiet, and a lost-key player can't stand. A judge key that seats them and keeps settling (even empty settles) holds the money as long as it does that | The honest judge releases players it no longer has a round for. Nothing on chain forces it |

## Other limits

- **One stand breaks one settle.** A seated loser can always break the settle in flight once, by standing. The next settle then frees the seat and takes the loss. Plan the operator to retry, not to give up.
- **The contract can't see a live round.** It doesn't know whether cards are dealt. So a stand isn't immediate, and the operator must settle a table before a `release` or a move off it, or a player could hop away from a loss. In hall-cage that guard lives in the off-chain judge, not the contract.
- **A permit's holder can front-run some of the player's moves.** The judge can land a seat before a withdraw built just before it (once: the stand that follows ends the permit), and can keep a stand off the chain by moving the seat until the player revokes. Both are tested, and both end with the player's own transaction.
- **Declared time.** Compact language 0.23 (hall-cage's compiler, 0.31.1) can compare block time but not read it, so callers declare `now`. A declared `now` may lag the block by up to `clockSlack`, which lets a stand be back-dated by that much. The constructor forces `clockSlack < escapeSecs`.
- **The constructor checks run on the deployer's machine.** A deploy carries its own initial state, so the `maxGrant` and timelock checks in the constructor protect an honest deployer from mistakes. They don't stop a dishonest one. Read the deployed values from the public state before trusting a cage.
- **A builder whose clock runs ahead of the chain** can have a grant near the `maxGrant` bound refused when it lands. Keep grants well inside the bound.
- **Rotation timelock.** A new judge key, once accepted, can use permits that already name it. Players see the proposal on chain and have `judgeDelay` to leave.
- **Not audited.** hall-cage says so itself: v0 prototype, test NIGHT only, not for real funds.
- **Privacy.** Balances, seats, permits and settle lines are public ledger state, keyed by `persistentHash` of the player's key. Anyone can follow one `playerId` across rounds.
- **Races were shown with no budget.** hall-cage's harness at the pin replays with any large budget, so its "still lands" races say nothing about a budget overrun. The ledger fixes each call's budget when it is built (time and net writes ×1.2, deletes ×0.95), and an insert someone else lands first can push a call past it. The kit's harness models this: see [race-harness.md](race-harness.md#the-budget). Whether any of hall-cage's races go the other way under the real budget has not been checked.

## The examples in this skill

[allowance.md](allowance.md) and [match.md](match.md) each have their own limits. In short:

- **allowance**: the operator chooses where the money goes, up to the cap; a per-day cap lets two caps go within moments either side of a window's end; a spend landed first makes a withdraw stale (bounded by the cap, ended by a revoke).
- **match**: it can't check that the goal deployment it calls holds the real code, or that its round was real; funders must read the goal deployment's first state, verifier keys and maintenance authority. If nobody releases a `met` before `backstopAt`, the sponsor can take the money back. And anybody can hold up a payout by adding one unit to the pot just before it: don't use it for real money as it is ([match.md](match.md#races)).
- **Both**: simulator only, never deployed, not audited. Balances, permits and payments are public.
