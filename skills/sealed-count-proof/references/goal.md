# A sum against a goal, with a named auditor

The count pattern makes each owner's count public. Some questions can't afford that: did a savings group's contributions reach its goal, did the pledges reach the amount that unlocks a purchase. Here each amount has to stay private, and one yes or no goes public.

[`scripts/kit/example/goal.compact`](../scripts/kit/example/goal.compact) is the smallest version: four members, one goal, one named auditor. It runs in the kit's simulator and circuit checker on Compact 0.36.1. It has not been on a chain, and it is not audited. One outside review shaped it; its findings are folded into the rules below.

## The shape

1. At deployment the organiser fixes the goal, a cap on one member's amount, the four members' key ids, the auditor's key id and the two windows.
2. The organiser starts the round. `start` checks the whole deployment again, inside a proof (see "The deployment is not proven").
3. Each member seals one amount at their own slot. The seal is a hash; with it goes a proof that the amount inside is no more than the cap. Nobody sees the amount.
4. Members hand their openings (nonce and amount) to the auditor, off chain.
5. After sealing has closed, the auditor posts one proof: **met** or **not met**. If it posts neither in time, anyone ends the round as **unproven**.

## Who sees what

| | Sees |
|---|---|
| Anyone | the goal, the cap, every role's key id, which slots have sealed and when, whether sealing closed early because all four sealed, and the one result |
| A member | the above, and their own amount |
| The auditor | the above, and every amount a member handed over |
| The organiser | what anyone sees, unless the organiser is also the auditor |

A key id is the hash of a key and is the same wherever that key is used, so a member who uses one key in two rounds can be seen to be in both. Use a fresh key per round to avoid that.

This is the "a named auditor sees" kind of sum. It doesn't hide amounts from the auditor. A sum where nobody at all sees an amount needs the members to mask their values against each other, with a recovery step when one goes quiet. That is a protocol of its own and isn't built here.

## What "proven" means

| Result | Says | Needs |
|---|---|---|
| `met` | some of the sealed amounts add up to the goal or more, so the total does too | openings for enough slots to reach the goal, and enough sealers (below) |
| `notMet` | all of the sealed amounts add up to less than the goal | the opening of every sealed slot |
| `unproven` | the proving window closed with no proof | nothing; anyone can post it |

Each amount counted is the one its member sealed, and was proven no more than the cap when it was sealed.

What it doesn't say: that the money exists. The sum is over what members sealed. Unless the contract itself takes the money in, a sealed amount is a statement by its member.

## Who can stop what

- The auditor **can't** post a false `met` or a false `notMet`. Each opening it uses must hash to the seal on chain.
- The auditor **can** stay silent, or hold back a true result. The round then ends `unproven`, never `met`. Name an auditor the group can replace.
- The organiser **can** fail to start the round. Nothing happens then, and nothing can be sealed; the example has no deadline for starting.
- One member who seals and then hands nothing over can't block `met` if the others reach the goal. They do block `notMet`, which needs every opening: the round then ends `unproven`.
- If too few members seal, `met` can't be proven even when the goal was reached (next section). The round ends `notMet` or `unproven`.

## The rules, and what each one stops

| Rule | Without it | Test in `goal.test.mjs` |
|---|---|---|
| The goal is fixed at deployment, before anyone seals | whoever sets it later can search for the total, one yes or no at a time | there is no circuit that changes it |
| `start` checks every bound on the deployment again, and that it holds no seals and no result | the bounds are the deployer's word (next section) | `a deployment made around the constructor's checks cannot start…`, `a deployment that starts with seals, a count or a result already in it cannot start` |
| Each member proves their amount is no more than the cap when sealing | one huge sealed amount reaches any goal alone | `a slot is sealed by its own member, once, inside the window, with an amount no more than the cap` |
| The goal is more than the cap | `notMet` says every amount is under the goal, which is tighter than the cap | the deployment tests |
| The goal is no more than three times the cap, and `met` needs `goal + cap ≤ sealers × cap` | `met` puts a floor under each sealer's amount: `goal − (sealers − 1) × cap`. With three sealers and a goal of three caps, `met` would say each sealed exactly the cap | the deployment tests; `"met" needs enough sealers that it says nothing about any one of them…` |
| Only a slot's own member seals it, once; members are four different keys, none the zero key | anyone takes a slot first or overwrites a seal; one person holds two slots | the sealing test; the deployment tests |
| A seal names its slot and its deployment | an opening is counted twice, or a seal made for a decoy deployment is reused | `a seal and an opening are tied to their slot and to their deployment` |
| Proving waits until every slot has sealed or the sealing window has closed | a proof that arrives the moment the goal is reached bounds the amount of whoever sealed last | `proving waits for sealing to close…` |
| One result per round, and it stands | a second proof gives a second bit; `unproven` is written over a proven result | `only the auditor proves, and only once`, `"not met" stands too…`, `a proven result stands…` |
| Every slot's seal is read whether it is used or not | the chain sees which slots a `met` proof used | `which slots a "met" proof used is private…` |
| Every slot is counted in `notMet`, whichever it is | the amount that reaches the goal is left out | `not met counts every slot…` |
| Silence is `unproven` | a missing proof passes for a result | `silence is "unproven"…` |

## The deployment is not proven

A Midnight deployment carries the contract's starting state. Nothing proves that the constructor made it: the ledger's deploy record holds the state and a nonce, and no proof (read in the ledger's source; not tried against a live chain here). So a constructor's `assert`s stop an honest deployer's mistakes and nobody else's. A deployer who edits their client can deploy any goal, any cap, a zero-key role, or a state with seals and a result already in it.

The example deals with it in two ways:

- `start` runs the same checks as the constructor (`checkSetup`), on what is really on the ledger, inside a proof, and also checks that no slot is sealed and no result is set. Nobody can seal before `start` has landed.
- That covers this contract's state. It can't cover a deployment of some **other** contract that looks like this one. Before sealing, a member's client should check that the deployed contract is the one it expects (its verifier keys) and read the goal, the cap, the members and the auditor.

## What goes public, and the risks in it

- **The one bit.** One round, one goal, one bit. A new goal means a new deployment, and members choose whether to seal there.
- **What `met` says about one member.** Nothing, by the two rules in the table: the goal can always be reached without any one of the members who sealed.
- **What `notMet` says about one member.** That their amount is under the goal, which the cap already said.
- **What members who pool what they know learn.** Each member knows their own amount, so `met` tells them the others covered the rest between them. Three members who share their amounts with each other learn a floor or a ceiling on the fourth's. No rule can stop that: it follows from the result itself.
- **Who sealed, and when.** A slot's seal is public, and so is the time it landed.
- **What the compiler checks for you, and what it doesn't.** Compact 0.36.1 refuses a ledger read or write inside a branch on a witness value (it calls it an undeclared disclosure). The first draft of this contract read the contract's own address inside such a branch and didn't compile. It does **not** check an `assert`: an assert on a witness value compiles without `disclose()`, and that it passed is public once the transaction lands. The privacy tests are the check there.
- **Many rounds.** This example is one round. A running hidden balance across rounds leaks through change over time; use a fresh round with fresh seals per period, and expect one bit per period.

## Tests

`goal.test.mjs` has 38 tests at the same three levels as the count example, and `goal-mutations.json` has 73 changes, each of which a test must catch (one is marked equivalent, with the reason).

| Level | What is tried |
|---|---|
| 1, the contract's own code | every rule above, both edges of the cap and of the goal, each role's key, each window, each slot in turn |
| 2, a cheat's client through the circuit checker | `met` under the goal with honest, padded and invented openings, and with too few sealers; `notMet` over the goal with a slot left out or an amount shrunk; proving with another key, too early, too late; a seal over the cap, by another member, of another opening; starting a deployment made around the constructor's checks |
| 3, a changed circuit against the real one | the goal check gone, the seal check gone, `notMet` counting nothing, the cap gone. All four are refused by the checker with an answer, not a crash |
| Privacy | no nonce in the public part of a seal or a proof; the ledger holds no amount; proofs over different slots have the same public part (inputs, outputs and transcript) |
| Mirror | `goal-mirror.mjs` matches the circuits for 200 random inputs across the whole 64-bit range |
| Order | four seals in one block all land; a seal or a proof built in time and landing late doesn't; of two proofs built at once, one lands |

## Changing it

- **More members.** The four slots are written out by hand: four `holders.insert` lines, four terms in each sum, the member checks in `checkSetup` and `start`, the `4`s in `provingOpen`, and `Vector<4, …>` in the constructor and the witnesses. Keep both goal rules in step: the goal is at most the cap times one fewer than the members, and `met` needs `goal + cap ≤ sealers × cap`. Each added member is one more hash in the auditor's proof.
- **The organiser as auditor.** Pass the same key id for both.
- **A deadline for starting.** Not built: add one if a round that never starts would strand anything.
- **Taking the money in.** Not built. The contract would receive each amount when it is sealed, which makes the amount public unless the tokens themselves are shielded; whether a contract sees a shielded amount it receives is not checked here.
