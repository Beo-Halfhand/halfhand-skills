# The rules

Severity: **LEAK** someone can work out an exact amount, or who did something. **NARROWS** they learn a bound, a link or a direction. **LIMIT** the design can't run as written on Midnight. **DESIGN** the design contradicts itself. **NOTE** always true, plan for it. Notes never fail a run; the others do unless accepted.

## How the exact part works

Each hidden change in a small worst-case model is an unknown: a few holders (at most 3 whose amounts are public on purpose and 4 whose aren't), two rounds when the design has rounds (the first as small as `min_per_round` allows, the second with everyone), and each operation once per actor per round. Each public fact that is a sum becomes an equation: a total after every change is a running sum, a round-end total is the sum up to that round, a revealed amount or a public Counter argument is the unknown itself. `scripts/span.mjs` decides exactly (whole-number elimination, no rounding) whether an unknown, or one actor's net change in a round, is fixed by the equations. For each one that is, it finds the smallest set of fact families that fixes it; that set names the rule. It then repeats the question for a member who knows their own changes.

Why a small model is enough: these facts are sums, so 3 revealed holders behave like 300, and 4 hidden ones like 400. What changes the answer is the smallest round and how many stay hidden, and the model keeps both.

## Rules

| Code | Sev. | Catches | Fix | Misses |
|---|---|---|---|---|
| GF-L01 | LEAK | A total published after every change: each change is the difference of two totals | Publish at round end, `min_per_round` ≥ 3 | Totals published on a timer rather than per change (describe it as rounds) |
| GF-L02 | LEAK | A round that can close with one actor (or a design with one holder): its total is that actor's amount | `min_per_round` ≥ 3, enforced by the contract | Rounds where most actors are known to be absent from outside information |
| GF-L11 | LEAK | A round of two: each member subtracts their own amount from the total | `min_per_round` ≥ 3 | Collusion of several members (k−1 colluders in a round of k) |
| GF-L03 | LEAK | Total public and every amount but one revealed: the last one is the rest | Keep 3 or more amounts hidden in every published total | Amounts guessed from outside |
| GF-L07 | LEAK | Amounts on a public Counter, written in the clear, held as coins, or paid unshielded | Commitments | — |
| GF-L00 | LEAK | Any other combination of sum facts that pins an amount down | Publish fewer facts, or less often | Non-sum facts (see L04, L05, L09) |
| GF-L04 | LEAK / NARROWS | Goal or cap set after amounts are in (search the total); asked more than once; published every change or every round (the flip bounds a change or a round) | Fix it first, ask once, publish once | Goals inferred from outside (a public price list) |
| GF-L05 | LEAK / NARROWS | Range bounds set after sealing, or asked more than once | Fix the bounds first, ask once | Overlapping ranges across different facts |
| GF-L06 | NARROWS | Separate add and remove circuits: which happened and when (the indexer shows each call's entry point) | One circuit, sign in the proof | Fee and timing patterns that tell them apart anyway |
| GF-L08 | LIMIT | A Counter step takes a `Uint<16>`: at most 65,535 per call | Lower `amounts.max` or use commitments | — |
| GF-L09 | LEAK / NARROWS | "Everyone paid" per slot or with named holders shows who paid; published every change, it shows when the last payment landed | One group yes/no at round end, pseudonyms | — |
| GF-L10 | LEAK / NARROWS | Named holders show who did each action; per-contract pseudonyms link one holder's actions (and their removes to their adds) | `ids: per_round` or `per_action` | Linking through fees or network metadata |
| GF-D01 | DESIGN | A public total, goal or cap while nobody may see amounts: someone must hold the openings, or a masking protocol is needed | Name the organiser or auditor, or drop the fact | — |
| GF-N01 | NOTE | Block times, number of calls, circuit names are public | — | — |
| GF-N02 | NOTE | The organiser or auditor sees every amount; with ciphertexts, the key holder can decrypt each change | — | — |
| GF-N03 | NOTE | Count and total public together give the average | — | — |
| GF-N04 | NOTE | An `accept` entry for a rule that found nothing (stale) | Remove it | — |
| GF-S01 | LEAK | `--shield`: a field written in the clear that the settings don't list, or mapped to a fact that isn't public | List it, or stop writing it | Fields midnight-shield can't trace |
| GF-S02 | LEAK | `--shield`: a total or count written from a call's own argument while the settings say round end or once | Write it only when the round closes | A round-closing circuit that takes an amount argument for another reason (accept with a reason) |

## SPEC cards

From a midnight-examples card (headings "Public ledger fields", "Circuits", "Accepted leaks") it reports:
- a `Counter`, a `Map` with number values, or a field named like a running total (total, sum, pool, balance, supply, raised, volume, pot, stock, reserve, tally), written by a circuit whose arguments include a number (`: Uint<…>` or `: Field`);
- a field holding `ShieldedCoinInfo` written by a circuit that takes a coin;
- add-like and remove-like circuits together. Names are split into words, so `addFunds` and `withdraw_all` count, but `transferOwnership` doesn't.

A finding counts as accepted when the card's Accepted leaks name every field or circuit it is about: in backticks, or for names of 3 letters or more as the start of a word ("tips" names `tip`). Names of 1 or 2 letters must be in backticks.

Checked against two real cards (midnight-examples at `4c4614c`, 2026-11-27): private-tip-jar (coin values in `pot`, `tip` vs `withdraw`: both found, both listed in its card) and voting (Counters incremented by one: count only, nothing reported). Both pass.
