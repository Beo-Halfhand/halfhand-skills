# The match example: money that moves on a sealed-count verdict

Both this skill and sealed-count-proof name the same gap: a proof says something about sealed values, and nothing makes the money follow it unless the contract holding the money reads the proof's result. On Compact 0.31.1 that meant one contract for both, because cross-contract calls didn't compile. On ledger 9 (Compact 0.36.1, and 0.37.0 now) a contract can call another, and [`scripts/harness/example/match.compact`](../scripts/harness/example/match.compact) does.

**The story.** A sponsor promises to match a savings group's money if the group reaches its goal. The group's amounts stay sealed in a sealed-count-proof goal deployment ([`example/goal.compact`](../scripts/harness/example/goal.compact), the same file as that skill's), where a named auditor proves "met" or "not met". The match contract holds the sponsor's money and pays it to the group's address only if that deployment says "met". It is not audited and has never been on a chain.

## The circuits

Nobody holds a key in this contract. Every circuit is open to anyone, and the money can only go to the two addresses fixed at deployment.

| Circuit | When | Pays |
|---|---|---|
| `fund(amount)` | while open | money in |
| `release()` | the goal deployment says `met`, for this match's goal | the whole pot to the beneficiary |
| `refund()` | the goal deployment says `notMet` or `unproven`, or its round has **not started** once `lapseAt` has passed | the whole pot back to the sponsor |
| `backstop()` | once `backstopAt` has passed (at least 21 days and 5 minutes after `lapseAt`) | the whole pot back to the sponsor, without asking the goal deployment |

`release` and `refund` call the goal deployment's `outcome()` inside the same transaction, and check that the verdict's goal is the one the match was made for. A `met` verdict wins over `lapseAt`: refund is refused on `met` at any time. So does a round that has started: it always ends with a result anyone can post (`unproven` at worst, once its proving window closes), so `lapseAt` never cuts one short.

`fund` takes money from anyone while the match is open, and it all goes where the pot goes. Only the sponsor should fund: a third party's money added after a "not met" goes to the sponsor with the rest. `fund` also checks that the pot on the ledger is money the contract really holds (the kernel's balance check), so a first state written with a pot and no money behind it takes nothing in.

## Why each deadline

- **`lapseAt`**: a goal round that never starts (the organiser never shows) would hold the sponsor's money for ever. After `lapseAt`, a round that hasn't started counts as no. A round that has started can't be held open: anyone can end it as `unproven` after its proving window. A round the organiser starts after `lapseAt`, before anyone has refunded, blocks the refund until it ends (or until `backstopAt`): refund promptly once `lapseAt` has passed if the sponsor wants out.
- **`backstopAt`**: at least 21 days and 5 minutes after `lapseAt`. A goal round started just before `lapseAt` may need a goal deployment's longest windows (7 days to seal, 7 to prove, 5 minutes of slack) to decide; `backstopAt` comes after that, with a week to act on the verdict. If the goal deployment stops answering `outcome` at all (its maintenance key removed the circuit, or its state is one `outcome` refuses), neither `release` nor `refund` can run. After `backstopAt`, anyone pays the sponsor back without asking it. This is the "no money stuck" rule: nothing has to answer for the money to get out.

Anyone can call every circuit, so a watcher can settle the match as soon as the verdict lands, unless somebody's `fund` lands first (see [Races](#races)); nobody has to be trusted to do it.

## Races

| Race | Result | Test |
|---|---|---|
| A refund built at `lapseAt` while the round had not started, and the organiser's `start` lands first | the refund doesn't land: the goal deployment's part read "not started", which has changed. The round then decides | `race: a refund built at lapseAt on an unstarted round…` |
| The same refund, failing | neither contract changes, money included: a transaction with a cross-contract call lands whole or not at all | `a refund that fails in the goal deployment's part changes nothing…` |
| **Open:** a `release`, `refund` or `backstop` built before somebody's `fund(1)`, which lands first | the payout doesn't land: it read the pot, and the pot has changed. Build it again. Anybody can do this, again and again, for one unit each time. The sponsor has a reason to: a `release` held off until `backstopAt` leaves the pot to them. So this example breaks this skill's own rule I5 | shown in the simulator on 24 December 2026 by a fresh agent; not in this test file, and how long somebody could keep it up on a live chain hasn't been tried |

**Don't use this contract for real money as it is.** One way out to try, not built here: stop `fund` once the goal's round has started. In a copy, that protected a `release`, but a `refund` or `backstop` on a round that never started could still be held up (a fresh agent tried it on 24 December 2026). Refusing `fund` from `lapseAt` on as well should close those two; nobody has built that yet.

## What it cannot check

- **That the goal deployment is the real code.** The call goes to whatever is deployed at the bound address. A look-alike there could answer `met` whenever it liked. Before funding, check the goal deployment's verifier keys against a build you made, and that its maintenance authority can't change them (sealed-count-proof's goal.md, "The deployment is not proven", layer 3).
- **That the goal deployment's round is real.** A goal deployment whose first state was written as "done, met" passes `outcome` (sealed-count-proof's test `what no circuit can stop…`). Read its first state from the deploy transaction (layer 2 there).
- **That the money the group sealed exists.** The verdict is about sealed amounts, which are statements by the members. This contract moves the sponsor's money; it says nothing about the group's.
- **The match's own deployment.** Like every contract here, its first state is not proven. `fund` re-checks the bounds and that the pot is money held, so a bad deployment takes no money in, but the goal address, the target, the two payout addresses and the deadlines are whatever its deployer wrote. Read them before funding.

## How the simulator runs it

`makeWorld({ …, calls: [goalWorld] })`: the goal deployment's world is built from `goal.compact` compiled **with keys**, because the runtime checks, by verifier key, that the code it runs for a call is the code deployed at that address. The two worlds share a clock. See [race-harness.md](race-harness.md#contracts-that-call-other-contracts).

Not modelled: how the chain matches a call to its callee (by communication commitment), and the proofs themselves. This pair of contracts has not been deployed anywhere.

## Tests and sweep

18 tests in [`match.test.mjs`](../scripts/harness/example/match.test.mjs). The ones about a verdict run a real goal round to the result they need, and the tests of the ways out check who is paid and how much; 28 mutants in [`match-mutations.json`](../scripts/harness/example/match-mutations.json), each caught (`npm run sweep:match`).

## Changing it

- **Other verdicts.** Any contract with a circuit that calls no witness and returns a result can stand in for the goal deployment: declare it as a `contract` type with the callee's exact names.
- **A share, not all of it.** Pay a fixed amount on `met` and refund the rest; keep the "whole or nothing" landing in mind.
- **Matching what was really paid.** That needs the group's money in a contract too, which makes the amounts public unless they are shielded; not built.
