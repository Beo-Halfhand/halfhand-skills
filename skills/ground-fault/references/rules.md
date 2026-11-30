# The rules

Acceptances name the severity they cover; a finding that becomes more severe re-opens (GF-35).

Severity: **LEAK** someone can work out an exact amount, or who did something. **NARROWS** they learn a bound, a link or a direction. **LIMIT** the design can't run as written on Midnight. **DESIGN** the design contradicts itself. **NOTE** always true, plan for it. Notes never fail a run; the others do unless accepted.

## How the exact part works

Each hidden change in a small worst-case model is an unknown. The model has up to 4 hidden holders and one stand-in for all the revealed ones (revealed amounts are known numbers, so subtracting one or a hundred of them works the same). With rounds there are two: first the smallest round the settings allow, holding as many revealed actors as it can (all of its seats but one), then everyone; and the same design is solved again as a contract that closes after that smallest round, since nothing in the settings stops it. Each operation happens once per actor per round. Each public fact that is a sum becomes an equation: a total after every change is a running sum, a round-end total is the sum up to that round, a revealed amount or a public Counter argument is the unknown itself. `scripts/span.mjs` decides exactly (whole-number elimination, no rounding) whether an unknown, one actor's net change in a round, or one actor's total over all rounds is fixed by the equations. For each one that is, it finds the smallest set of fact families that fixes it; that set names the rule. It then asks the same for a member who sits in the smallest round and knows their own changes.

What the equations show: a total over 1 hidden actor leaks to anyone, over 2 to a member who knows their own, whatever the number of revealed actors next to them. Over 3 or more, no equation pins an amount, but the range of each amount still can: a total of 0 or k × max over k hidden actors means each is 0 or each is max, and a member sees the same for the other k − 1. The equations can't see that range, so it is a rule (GF-L17), as are the goal and cap floors and ceilings (GF-L13). The model keeps the smallest round as small and as full of revealed actors as the settings allow, so it holds the fewest hidden actors any real round can.

What it doesn't solve: removes that take back an earlier add exactly (that ties two unknowns together across rounds; GF-L12 covers it as a rule), facts that aren't sums, and colluding members.

## Rules

| Code | Sev. | Catches | Fix | Misses |
|---|---|---|---|---|
| GF-L01 | LEAK | A total published after every change: each change is the difference of two totals | Publish at round end, `min_per_round` ≥ 3 | Totals published on a timer rather than per change (describe it as rounds) |
| GF-L02 | LEAK | A round that can close with one actor (or a design with one holder): its total is that actor's amount | `min_per_round` ≥ 3, enforced by the contract | Rounds where most actors are known to be absent from outside information |
| GF-L11 | LEAK | A round of two: each member subtracts their own amount from the total | `min_per_round` ≥ 3 | Collusion of several members (k−1 colluders in a round of k) |
| GF-L03 | LEAK | Total public and every amount but one revealed: the last one is the rest | Keep 3 or more amounts hidden in every published total | Amounts guessed from outside |
| GF-L07 | LEAK | Amounts on a public Counter, written in the clear, held as coins, or paid unshielded | Commitments | — |
| GF-L00 | LEAK | Any other combination of sum facts that pins an amount down | Publish fewer facts, or less often | Non-sum facts (see L04, L05, L09) |
| GF-L04 | kinds: `after` LEAK, `asks`, `change`, `round` NARROWS | Goal or cap set after amounts are in (search the total); asked more than once; published every change or every round (the flip bounds a change or a round) | Fix it first, ask once, publish once | Goals inferred from outside (a public price list) |
| GF-L05 | kinds: `after` LEAK, `asks`, `change`, `round` NARROWS, `bound` NARROWS (LEAK when amounts are 0 or 1) | Every in-range answer bounds one holder's amount; bounds set after sealing, asked more than once, or published again every change or round | Fix the bounds first, ask once, publish once | Overlapping ranges across different facts |
| GF-L12 | LEAK | Holders take back their own adds (or `remove_rule.whole: true`, whoever removes) while a total, goal or cap is public: the total is the deposits still in, and can come down to one | Publish only while 3 or more deposits are open (enforced), and accept it; or `remove_rule.whole: false` | Partial removes that happen to equal a deposit |
| GF-L15 | LEAK | A goal and a cap with the same value: two yes answers publish the total exactly, which is then checked as a total | Use one of them, or values at least amounts.max apart | — |
| GF-L16 | LEAK | A goal and a cap less than amounts.max apart: the total is pinned to within the gap, then checked as a total (amounts found from it are known to within the gap) | Use one of them, or values at least amounts.max apart | Pairs a little wider than amounts.max (still narrow) |
| GF-L17 | kinds: `all`, `member`; LEAK when likely, else NARROWS | A total (or goal = cap pair) at round end or once over k hidden actors: at 0 or k × max (−k × max to k × max as nets with removes) it gives every amount away. LEAK when the chance of an extreme with evenly spread amounts is 1 in 100 or more ((max + 1)^k ≤ 200, or (2·max + 1)^k with removes), NARROWS otherwise | Raise `min_per_round`, publish a goal instead, or accept it | Amounts that cluster at 0 or max make extremes likelier than the odds say |
| GF-D03 | DESIGN | A goal or cap without its value when only 1 or 2 hidden actors can be behind an answer (rounds of 1 or 2, or revealed actors filling the rest) | Give the value, or raise `min_per_round` | — |
| GF-D02 | DESIGN | A goal and a cap together with a value missing: they may pin the total, which can't be checked | Give both values | — |
| GF-L14 | LEAK | No rounds, and a total (not every change), goal or cap is public: nothing sets the fewest actors behind it, so it can be one holder's amount | Add `rounds.min_per_round` (one round is fine), enforced by the contract | — |
| GF-L13 | kinds: `floor`, `ceiling` NARROWS; a floor at amounts.max or a ceiling of 0 is a LEAK | With a goal's or cap's `value`: "met" (or over the cap) means each of the k actors behind it brought at least value − (k − 1) × max, where k is the larger of the hidden seats behind the worst answer (`min_per_round` minus the revealed actors it can hold, at least 1; 1 without rounds) and ⌈value / max⌉, after subtracting the revealed amounts behind it; with revealed actors behind an answer, "not met" always caps the hidden ones; "not met" (or under the cap) with a value under `amounts.max` puts every amount under the value | Keep the goal at most (k − 1) × max and at least max | Designs with removes (no ceiling is claimed there) |
| GF-L06 | NARROWS | Separate add and remove circuits: which happened and when (the indexer shows each call's entry point) | One circuit, sign in the proof | Fee and timing patterns that tell them apart anyway |
| GF-L08 | LIMIT | A Counter step takes a `Uint<16>`: at most 65,535 per call | Lower `amounts.max` or use commitments | — |
| GF-L09 | kinds: `who` LEAK, `last` NARROWS | "Everyone paid" per slot or with named holders shows who paid; published every change, it shows when the last payment landed | One group yes/no at round end, pseudonyms | — |
| GF-L10 | kinds: `named` LEAK, `linked` NARROWS, `payer` LEAK | Named holders show who did each action; per-contract pseudonyms link one holder's actions (and their removes to their adds); unshielded payments show the payer's wallet | `ids: per_round` or `per_action`; shielded coins | Linking through fees or network metadata |
| GF-D01 | DESIGN | A public total, goal or cap while nobody may see amounts: someone must hold the openings, or a masking protocol is needed | Name the organiser or auditor, or drop the fact | — |
| GF-N01 | NOTE | Block times, number of calls, circuit names are public | — | — |
| GF-N02 | NOTE | The organiser or auditor sees every amount; with ciphertexts, the key holder can decrypt each change | — | — |
| GF-N03 | NOTE | Count and total public together give the average | — | — |
| GF-N04 | NOTE | An `accept` entry for a rule that found nothing (stale) | Remove it | — |
| GF-N05 | NOTE | A goal or cap without its `value`, so GF-L13 can't be checked | Add `value` | — |
| GF-N07 | NOTE | SPEC card: a plain number field written from a number argument; public, and an amount if the argument is one | Use a settings file | Deadlines and prices look the same |
| GF-N06 | NOTE | SPEC card: a Counter moved by a circuit with no number argument; the card doesn't say by how much | Use a settings file | — |
| GF-S01 | LEAK | `--shield`: a field written in the clear (any protection other than commitment, constant or public data; a hash of a call's argument or witness counts as clear, since an amount is guessed in at most max + 1 tries) that the settings don't list, or mapped to a fact that isn't public | List it, or stop writing it | Fields midnight-shield can't trace |
| GF-S02 | LEAK | `--shield`: a total or count written from a call's own argument or a witness while the settings say round end or once | Write it only when the round closes | A round-closing circuit that takes an amount argument for another reason (accept with a reason) |

## SPEC cards

From a midnight-examples card (headings "Public ledger fields", "Circuits", "Accepted leaks") it reports:
- a `Counter`, a `Map` with number values, or a field named like a running total (total, sum, pool, balance, supply, raised, volume, pot, stock, reserve, tally), written by a circuit whose arguments include a number (`: Uint<…>` or `: Field`);
- a `List` or `Set` of numbers written from a number argument (a `Vector` of numbers counts as one);
- a field holding `ShieldedCoinInfo` written by a circuit that takes a coin;
- add-like and remove-like circuits together. Names are split into words, so `addFunds` and `withdraw_all` count, but `transferOwnership` doesn't.

A finding counts as accepted when the card's Accepted leaks name every field or circuit it is about: in backticks, or for names of 3 letters or more as a whole word with an optional ending (s, es, ed, ing, al, als), so "tips" names `tip` and "withdrawals" names `withdraw`, but "potential" and "pot-luck" don't name `pot`. A "Written by" cell without backticks is split on commas. The match is by words, so a sentence that names a field while saying it is *not* accepted still counts: keep the Accepted leaks section to what is accepted. Names of 1 or 2 letters must be in backticks. A Counter moved by a circuit with no number argument gets a note (GF-N06): the card doesn't say whether it moves by one or by an amount from a witness or struct.

Checked against two real cards (midnight-examples at `4c4614c`, 2026-11-27): private-tip-jar (coin values in `pot`, `tip` vs `withdraw`: both found, both listed in its card) and voting (Counters incremented by one: notes only). Both pass.
