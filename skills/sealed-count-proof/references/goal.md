# A sum against a goal, with a named auditor

The count pattern makes each owner's count public. Some questions can't afford that: did a savings group's contributions reach its goal, did the pledges reach the amount that unlocks a purchase. Here each amount has to stay private, and one yes or no goes public.

[`scripts/kit/example/goal.compact`](../scripts/kit/example/goal.compact) is the smallest version: four members, one goal, one named auditor. It runs in the kit's simulator and circuit checker on Compact 0.37.0. It is not audited. One round has been run on a live test network (below); everything else here was shown in the simulator. Six rounds of outside review shaped it; their findings are folded into the rules below. The last three found no false result and no leak; their findings were gaps in the tests, two planted-state cases (a round showing a result, deadlines too far ahead), and what `outcome` reports for a round that couldn't be real. All are closed; the sixth round's last test gaps were closed after it and not reviewed again.

## The shape

1. At deployment the organiser fixes the goal, a cap on one member's amount, the four members' key ids, the auditor's key id and the two windows.
2. The organiser starts the round. `start`, `seal`, both proofs, `finish` and `outcome` each check the deployment's bounds again inside their own proof (see "The deployment is not proven"), so a deployment out of bounds gets no result at all.
3. Each member seals one amount at their own slot. The seal is a hash; with it goes a proof that the amount inside is no more than the cap. Nobody sees the amount.
4. Members hand their openings (nonce and amount) to the auditor, off chain.
5. After sealing has closed, the auditor posts one proof: **met** or **not met**. If it posts neither in time, anyone ends the round as **unproven**.
6. Anyone, and any other contract, can read the result with `outcome`: the result so far, the goal it is about, and whether the round has started. The capped-cage skill's `match` example pays a sponsor's pot out on it (see "Reading the verdict from another contract").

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
| `notMet` | all of the sealed amounts add up to less than the goal | the opening of every sealed slot, and enough sealers |
| `unproven` | the proving window closed with no proof | nothing; anyone can post it |

Each amount counted is the one sealed at its slot, and is proven no more than the cap twice: by its member when sealing, and again inside the auditor's proof. All of this is for a deployment whose first state is the one the constructor makes; the section on the deployment says what a hand-made first state can and can't do.

What it doesn't say: that the money exists. The sum is over what members sealed. Unless the contract itself takes the money in, a sealed amount is a statement by its member.

## Who can stop what

- The auditor **can't** post a false `met` or a false `notMet` about the seals on chain. Each opening it uses must hash to the seal at its slot.
- The auditor **can** stay silent, or hold back a true result. The round then ends `unproven`, never `met`. Name an auditor the group can replace.
- The organiser **can** fail to start the round. Nothing happens then; the example has no deadline for starting.
- One member who seals and then hands nothing over can't block `met` if the others reach the goal. They do block `notMet`, which needs every opening: the round then ends `unproven`.
- If too few members seal, neither result can be proven, whatever was sealed (next section). The round ends `unproven`.

## The rules, and what each one stops

| Rule | Without it | Test in `goal.test.mjs` |
|---|---|---|
| The goal is fixed at deployment, before anyone seals | whoever sets it later can search for the total, one yes or no at a time | there is no circuit that changes it |
| `start`, `seal` and both proofs check every bound on the deployment again; `start` also checks it holds no seals and no result; `seal` and the proofs check that a round under way holds no result, and that its deadlines are no later than any `start` could have set | the bounds are the deployer's word, and a first state that says "sealing" skips `start` (next section). A planted round could show `met` all through sealing, or keep sealing open for ever | `a deployment made around the constructor's checks cannot start…`, `a deployment that starts with seals, a count or a result already in it cannot start`, `a starting state that says the round is already under way skips start…` |
| A proof checks each amount it counts against the cap, and the seal count against the seals | a seal planted in the first state with an amount over the cap reaches the goal alone; a planted count opens proving while members can still seal | the same test |
| Each member proves their amount is no more than the cap when sealing | one huge sealed amount reaches any goal alone | `a slot is sealed by its own member, once, inside the window, with an amount no more than the cap` |
| The goal is more than the cap | `notMet` says every amount is under the goal, which is tighter than the cap | the deployment tests |
| The goal is no more than three times the cap, and either result needs `goal + cap ≤ sealers × cap` | `met` puts a floor under each sealer's amount: `goal − (sealers − 1) × cap`. With three sealers and a goal of three caps, `met` would say each sealed exactly the cap. The rule covers `notMet` too: if only `met` were barred, a round ending `unproven` where `notMet` was open would say the same | the deployment tests; `a result needs enough sealers that it says nothing about any one of them…` |
| Only a slot's own member seals it, once; members are four different keys, none the zero key | anyone takes a slot first or overwrites a seal; one person holds two slots | the sealing test; the deployment tests |
| A seal names its slot and its deployment | an opening is counted twice, or a seal made for a decoy deployment is reused | `a seal and an opening are tied to their slot and to their deployment` |
| Proving waits until every slot has sealed or the sealing window has closed | a proof that arrives the moment the goal is reached bounds the amount of whoever sealed last | `proving waits for sealing to close…` |
| One result per round, and it stands | a second proof gives a second bit; `unproven` is written over a proven result | `only the auditor proves, and only once`, `"not met" stands too…`, `a proven result stands…` |
| Every slot's seal is read whether it is used or not | the chain sees which slots a `met` proof used | `which slots a "met" proof used is private…` |
| Every slot is counted in `notMet`, whichever it is | the amount that reaches the goal is left out | `not met counts every slot…` |
| Silence is `unproven`, and not before the proving window has closed | a missing proof passes for a result; anyone ends the round in the window's last second, ahead of a valid proof | `silence is "unproven"…`, `"not met" stands too…` |
| `outcome` checks the bounds again, and that the phase and the result agree | a contract reading the verdict is paid out by a state no round can produce | `outcome gives no verdict from a starting state that could not be real…` |

## The deployment is not proven

A Midnight deployment carries the contract's starting state. Nothing proves that the constructor made it: the ledger's deploy record holds the state and a nonce, and no proof (read in the ledger's source; not tried against a live chain here). So a constructor's `assert`s stop an honest deployer's mistakes and nobody else's. A deployer who edits their client can put any value in any ledger field: any goal or cap, a zero-key role, seals, a count, a result, and the phase itself. A first state that says "sealing" needs no `start`; one that says "done, met" needs no proof.

So no circuit here relies on an earlier one having run. Three layers, and what each covers:

1. **In every proof.** `start`, `seal`, `proveMet`, `proveNotMet`, `finish` and `outcome` each run the constructor's checks (`checkSetup`) on what is really on the ledger. `seal` and the proofs also check that the two deadlines fit together, that they are no later than a `start` landed by now could have set, and that no result is on the ledger yet. A proof counts an amount only if it is no more than the cap, and needs the seal count to equal the number of seals. A member's own client therefore refuses to seal in a deployment that is out of bounds, and no result can be proven in one.
2. **By reading the first state.** No circuit can tell a seal planted at a slot from one its member made, or a planted deadline from one `start` set (within the bound above). The first state is public. Before sealing, a member's client should read it from the deploy transaction and check it is what the constructor makes: phase `waiting`, no seals, count 0, no result; and that the goal, the cap, the auditor and the four members are the ones the group agreed, which no circuit can know. A planted seal counts as a sealer like any other (an all-zero one too, though no opening is ever asked for it), so the rules about enough sealers hold only for a first state that passed this check. And before believing a result, a reader should find the `proveMet`, `proveNotMet` or `finish` transaction that wrote it: a ledger that says `met` with no such transaction was deployed that way.
3. **By checking the contract itself.** None of the above helps if the deployment is some other contract that looks like this one. Check its verifier keys against a build you made. Check too who can change them: a deployed contract has a maintenance authority, a set of keys that can sign changes to its circuits, and the usual deploy tooling gives it a signing key by default (read in the runtime's types and the deploy library's source; not tried here). Unless that authority is empty or can't reach its threshold, whoever holds it can swap a proof's circuit after members have sealed. The example does nothing about this.

## What goes public, and the risks in it

- **The one bit.** One round, one goal, one bit. A new goal means a new deployment, and members choose whether to seal there.
- **What `met` says about one member.** It puts no bound on their amount beyond the cap, by the two rules in the table: the goal can always be reached without any one of the members who sealed.
- **What `notMet` says about one member.** That their amount is under the goal, which the cap already said.
- **What `unproven` says.** That no proof came: the auditor was silent, lacked an opening it needed, or too few members sealed. The last is public as soon as sealing closes. When enough members sealed, an auditor that always posts what it can gives one more fact away by silence: the openings it holds don't reach the goal and at least one member held theirs back.
- **What members who pool what they know learn.** Each member knows their own amount, so `met` tells them the others covered the rest between them. Three members who share their amounts with each other learn a floor or a ceiling on the fourth's. No rule can stop that: it follows from the result itself.
- **Who sealed, and when.** A slot's seal is public, and so is the time it landed.
- **When the proof comes.** If all four seal early, proving opens at once. An auditor who then waits for the last opening before posting shows that the first three didn't reach the goal without it. An auditor should post at a fixed time, such as the end of the sealing window, whatever it holds.
- **What the compiler checks for you, and what it doesn't.** Compact 0.37.0 (as 0.36.1 did) refuses a ledger read or write inside a branch on a witness value (it calls it an undeclared disclosure). The first draft of this contract read the contract's own address inside such a branch and didn't compile. It does **not** check an `assert`: an assert on a witness value compiles without `disclose()`, and that it passed is public once the transaction lands. The privacy tests are the check there.
- **Many rounds.** This example is one round. A running hidden balance across rounds leaks through change over time; use a fresh round with fresh seals per period, and expect one bit per period.

## Reading the verdict from another contract

`outcome()` returns `Verdict { result, goal, started }`. `started` is true for a round that is done, or under way with deadlines a real `start` could have set; a planted round whose deadlines could hold it open for ever reads as not started until its window could really have begun (from then on it is bounded like a real round), so a contract that waits on "not started" (match's refund after `lapseAt`) isn't held by it. A started round always ends with a result anyone can post, `unproven` at worst. It reads only public ledger fields and calls no witness, which is what lets another contract call it (ledger 9 cross-contract calls; the compiler drops a circuit that calls a witness from the contract's callable set). It is refused on a state no round could produce: bounds out of range, `done` with no result, a result with no `done`.

What a contract that pays on it must still check, because no circuit can: that the address it calls holds this code, with no one able to change it (layer 3 above), and that the goal deployment's first state passed layer 2. A planted "done, met" passes `outcome` (the test `what no circuit can stop…` shows it), so a pot bound to a deployment nobody checked pays out on a verdict nobody proved. The capped-cage skill's [`match.compact`](../../capped-cage/scripts/harness/example/match.compact) reads the verdict this way, checks the goal it names, and has its own deadlines so the money gets out if the goal deployment never answers; [its notes](../../capped-cage/references/match.md) go through the rest.

## One live round, on Preview

On 28 November 2026 one round was run on Midnight Preview, from an earlier version of this file, compiled with proving keys (Compact 0.36.1, Midnight.js 5.0.1, a local proof server 9.0.2): goal 1500, cap 1000, four members sealing 700, 500, 400 and 300, and the auditor proving `met` from the first three openings only.

| Step | Transaction (first 16 hex digits) | Block |
|---|---|---|
| deploy | `ede167a5db60cade…` | 315346 |
| `start` | `0a44101772d07bf4…` | 315350 |
| `seal`, slot 0 | `91ce607583115d14…` | 315354 |
| `seal`, slot 1 | `e6d3cf72f215bde4…` | 315358 |
| `seal`, slot 2 | `45c878232456fcc7…` | 315362 |
| `seal`, slot 3 | `d3e2b0ca93a4f6c2…` | 315365 |
| `proveMet` | `c608166a6af61333…` | 315369 |

Contract `d762269d6663fd3f…`. The ids are cut short here because this repo's leak check treats any 64-digit hex value as a possible key; the block numbers find them. All seven were applied (`SUCCESS`), and the ledger then read `phase done`, `result met`, four seals, and no amount anywhere.

What that shows: each circuit's proof is made and accepted on a live network, the contract's own address is what `kernel.self()` gives a seal, and the declared-time rule works against real block time. What it doesn't show: any refusal (nothing was tried that should fail), `notMet`, `unproven`, or any of the planted-state cases; those rest on the simulator and the circuit checker. The run's deployment kept the deploy tooling's default maintenance key, the limit described above. It predates `outcome` and the fourth review's two checks, so that deployment has neither. The file as it is now, `outcome` included, has not been run on a live network.

## Tests

`goal.test.mjs` has 44 tests at the same three levels as the count example, and `goal-mutations.json` has 127 changes, each of which a test must catch (four are marked equivalent, with the reason).

| Level | What is tried |
|---|---|
| 1, the contract's own code | every rule above, both edges of the cap and of the goal, each role's key, each window and its last second, each slot in turn; first states written by hand: out of bounds, already under way, with a seal over the cap, with deadlines that don't fit or lie too far ahead, with a wrong seal count, with a seal at each slot, with each result, under way with a result; `outcome` at every stage and on states no round could produce |
| 2, a cheat's client through the circuit checker | either result with too few sealers; `met` under the goal with honest, padded and invented openings; `notMet` over the goal with a slot left out or an amount shrunk; proving with another key, too early, too late; a seal over the cap, by another member, of another opening; starting a deployment made around the constructor's checks |
| 3, a changed circuit against the real one | the goal check gone, the seal check gone, `notMet` counting nothing, the cap gone. All four are refused by the checker with an answer, not a crash |
| Privacy | no nonce in the public part of a seal or a proof; the ledger holds no amount; two rounds with the same keys, nonces and address and different amounts give the same public parts, ledger and declared budget once the seals are masked, for every seal and for both proofs; `met` proofs over five different sets of slots have the same public part (inputs, outputs and transcript) |
| Mirror | `goal-mirror.mjs` matches the circuits for 200 random inputs across the whole 64-bit range |
| Order | four seals built on one state never conflict in what they read, but under the budget the ledger declares only the first lands (with four members) and the others are rebuilt; a seal or a proof built in time and landing late doesn't; of two proofs built at once, one lands |

## Changing it

- **More members.** The four slots are written out by hand: four `holders.insert` lines, four terms in each sum (the sealer count in `provingOpen` is one of them), the member checks in `checkSetup`, `setupChecked` (its `holders.member` and `holders.lookup` lists) and `start`, `assert(s < 4, "no such slot")` in `seal`, the `4`s in `provingOpen`, and `Vector<4, …>` in the constructor and the witnesses. Then the tests (a member more in every array), `goal-mutations.json` (its texts must still each match once), and the same-block test: how many seals built on one state fit their budget depends on the state's size (a fresh agent's five-member copy fit two, where four members fit one). Keep both goal rules in step: the goal is at most the cap times one fewer than the members, and `met` needs `goal + cap ≤ sealers × cap`. Each added member is one more hash in the auditor's proof.
- **The organiser as auditor.** Pass the same key id for both.
- **A deadline for starting.** Not built: add one if a round that never starts would strand anything.
- **Taking the money in.** Not built. The contract would receive each amount when it is sealed, which makes the amount public unless the tokens themselves are shielded; whether a contract sees a shielded amount it receives is not checked here.
