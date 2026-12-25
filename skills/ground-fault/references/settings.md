# The settings file (`disclosure-kit/0`)

One JSON object (a `.json` file that holds anything else, a string or a list, is refused with exit 2, and so is a key written twice in one object: the second would replace the first without a word). This is the draft settings format of the privacy building block ground-fault belongs to: the same file will later drive a generator. Unknown keys are refused (exit 2) so a typo can't silently switch a check off.

| Key | Required | Values | Meaning |
|---|---|---|---|
| `settings` | yes | `"disclosure-kit/0"` | The format version |
| `name` | no | text | Shown in the report |
| `unit` | no | text, e.g. `"cases"` | Shown in the report. Any unit; default `"units"` |
| `holders.max` | yes | 1 or more | How many holders (members, players, movers) the contract allows in all, not how many act at once: for a shelf used by three people a shift out of a staff of forty, 40. The three go in `rounds.min_per_round` |
| `rounds` | no | `{ "min_per_round": n }` | The contract works in rounds and refuses to publish a round with fewer than `n` actors. An actor is a holder who acts in the round, also with an amount of 0 if the contract lets them; somebody who does nothing isn't one. Leave it out for one ongoing pool. An `n` above `holders.max` is read as `holders.max` |
| `operations` | yes | `["add"]` or `["add", "remove"]` | What holders or the organiser can do |
| `circuits` | with `remove` | `"one"` or `"separate"` | One circuit for both directions (sign inside the proof), or separate `add` and `remove` circuits |
| `amounts.max` | yes | 1 or more | The largest single amount. `holders.max` × `amounts.max` may be at most 2^50 (about 1.1 × 10^15), and so may a goal or cap: past that, sums stop being exact, and the file is refused. Use a larger unit. Otherwise use the smallest step people really pay in (a question for the owner: ask, don't guess): with a finer one (cents, when everyone pays whole dollars) a LEAK can look rare |
| `amounts.stored_as` | yes | see below | How each amount reaches the ledger |
| `ids` | yes | see below | How holders are identified on chain |
| `public` | yes | list of facts (may be empty) | What becomes public, and when |
| `sees_amounts` | yes | `"nobody"`, `"organiser"`, `"auditor"` | Who besides the holder sees a single amount. `organiser` is somebody who runs the contract, `auditor` somebody who only looks. The check is the same for both; the word is for the reader |
| `remove_rule.who` | with `remove` | `"holder_own"`, `"organiser"`, `"anyone"` | Who may remove. `holder_own`: each holder takes back only what they put in. Staff who share a shelf and may take what others put there: `anyone`. With `holder_own` a holder's net change is never below 0, and floors and ceilings are counted that way |
| `remove_rule.whole` | no | `true` / `false` | Can a remove take back exactly one earlier add? Left out: assumed `true` when holders remove their own adds, `false` otherwise. `true` makes GF-L12 apply whoever removes |
| `ledger_fields` | no | `{ "fieldName": "total" }` | For `--shield`: which ledger field holds which fact. Use `"other: <why>"` for fields that hold something else (an owner hash) |
| `accept` | no | `[{ "rule": "GF-L06", "severity": "narrows", "why": "…" }]` | Findings the builder has decided are fine, each with a reason (`why`, a sentence) and the severity it covers (`narrows`, `limit`, `leak`, `design`). A finding that becomes more severe than its acceptance re-opens. The levels, lowest first: `narrows` and `limit` (one level: either covers the other), then `leak`, then `design`; an acceptance covers its own level and the ones below it. For GF-L04, L05, L09, L10, L13, L17, L18 and S04 add `"variant"` (the kind shown next to the code; for GF-L13 that is `floor`, `ceiling`, `member_floor`, `member_ceiling`, `chain`, `member_chain`, `sum`, `member_sum`, `round` or `member_round`, for GF-L09 `who`, `last` or `floor`, for GF-L18 `run`, `after_total`, `known_rounds`, `two_answers` or `range`, for GF-S04 `code`, `opening` or `value`); for GF-L04, L13, S01, S02, S03, S04 and D03 also `"about"` (the fact, e.g. `"at_most_cap"`, or the ledger field; for S03 the words in quotes in the finding, e.g. `"game.compact: witness:amount (64-bit) in add"`; for a `chain` the fact whose later answer pins, or `"total"` when the round-end total does, or `"everyone_paid"`; for a `round` the fact rules.md names for it; `--format json` prints the `about` of each finding, the text report only for S03 and the `opening` kind of S04). An entry for a note is refused (exit 2): notes never fail, so there is nothing to accept. The same finding listed twice is refused too |
| `notes` | no | text | For people; ignored by the checker |

## `amounts.stored_as`

| Value | What it means | Amounts public? |
|---|---|---|
| `commitment` | A salted commitment per amount; openings kept off chain or by the party in `sees_amounts` | No |
| `ciphertext` | Encrypted to a key (for example OpenZeppelin's ElGamal) | No to outsiders; the key holder can read each one |
| `counter` | Added to or taken from a public `Counter` | Yes: Counter arguments are public |
| `public_value` | Written to the ledger in the clear (a map, a cell) | Yes |
| `shielded_coin` | A shielded coin the contract holds and spends later | Yes: the contract keeps the whole coin, value included |
| `unshielded` | Paid as an unshielded token | Yes, and the payer's address |

## `ids`

| Value | Meaning |
|---|---|
| `named` | Each holder has a public name or slot (a published roster, a member address). A numbered slot counts as a name only when it's public whose it is; if nobody can tell, it's `per_contract` |
| `per_contract` | One pseudonym per holder for the life of the contract |
| `per_round` | A fresh pseudonym each round (for example a hash bound to the round and the contract address) |
| `per_action` | Nothing links two actions (for example note and nullifier). With rounds, the contract itself must stop one person from acting twice in a round, or that person can fill it alone (GF-N13) |

## Facts in `public`

Each fact at most once, with all its extra keys, except those the table calls optional and the goal's or cap's `value`.

| `fact` | Extra keys | Means |
|---|---|---|
| `total` | `when` | The sum of all changes so far |
| `count` | `when` | How many changes |
| `at_least_goal` | `when`, `goal_set` (`before`/`after`), `asks` (1+), `value` (the goal or cap itself; without it the design gets a DESIGN finding, GF-D03, since nothing can be checked) | Yes/no: total ≥ goal. `goal_set: after` means the goal can be chosen once amounts are in; `asks` is how many times the question is answered (above 1, ground-fault takes it that an answer can come after any change, GF-55); `value` is the goal itself, used to check what one answer says about one actor (GF-L13) |
| `at_most_cap` | same as above | Yes/no: total ≤ cap. With both a goal and a cap, give both values (GF-D02) |
| `in_range` | `when`, `bounds_set` (`before`/`after`), `asks`, `low` and `high` (optional, both or neither: the range itself, 0 <= low <= high <= amounts.max) | Yes/no per holder: their amount is between two bounds. Reported as a bound on each holder (GF-L05 `bound`); with `low` and `high` it is checked for an answer that leaves one value |
| `everyone_paid` | `when`, `per_slot` (true/false) | Yes/no: every holder paid, where "paid" means an amount of 1 or more. A yes therefore says every amount behind it is at least 1 (GF-L09 `floor`). `per_slot: true` publishes it per holder: each slot's "not paid" is then that actor's 0 (GF-L09 `floor`, GF-42) |
| `amount` | `holders` (`"all"` or a number) | That many holders' single amounts are made public on purpose |

`when` is `every_change`, `round_end` (needs `rounds`) or `once` (at the close of the whole contract, not of a round).

## When the design has something the file has no key for

Say it in `notes`, tell the owner, and check it by hand. The ones that come up:

| The design says | What the file can do | What stays yours |
|---|---|---|
| Something you can't tell, and nobody is there to ask | Fill in the reading that gives away more, then run the other one too | Write the question down with both results. Don't accept anything on it |
| A holder can take back only in the same round | No key. GF-L12 stays a finding | It is a reason the owner can accept it with, if `min_per_round` is 3 or more, nothing is published before a round closes, and the contract enforces both: the smallest round counts the holders who still have something in when it closes, and a closed round never changes |
| One holder can add more than once in a round | `amounts.max` is one add. Every add in a round is taken as another actor's | The contract has to count holders, not calls, towards `min_per_round`. If it caps what one holder adds in a round, run it with that as `amounts.max` too. If it has no such cap, what the report says about "one amount" is about one add, not one holder |
| A goal or cap reached over several rounds, with removes (GF-N08) | One round is checked. Run it once more without `remove` in `operations` and without `remove_rule`: that checks adds over any number of rounds, but not a take-back of an earlier round's add | If the total is public at every round's end and the answer counts closed rounds only, anyone can already work the answer out, so it adds nothing. ground-fault can't know that and still lists GF-L04 or GF-L13; this is the reason to accept them with. Otherwise list what each answer says about the change since the last total, and who could have made it |
| Rounds that never reach `min_per_round` | No key. If they count in the end, run it again with `min_per_round` at the fewest that can be left over | Decide if their amounts count towards the total, goal or cap. If they do, the answer says something about those few |
| A pseudonym has to stay the same (a season, a membership) | `ids: "per_contract"`. It closes what `named` opens (GF-L09 who, GF-L10 named) and leaves GF-L10 (linked) | Keep the list of who is who off the chain. Whatever else shows who acted (a public sign-up list, a pickup time) can still give the name away |
| Two buttons, one for adding and one for taking back | A setting is about circuits, not about buttons: both buttons can call one circuit (`"circuits": "one"`) | The app shows two buttons, the chain one circuit. Check that nothing else differs between the two calls |
| How many rounds there are, or who signed up | No key for the number: any number is assumed. If a public list goes with the actions, that is `ids: "named"`. A public list beside pseudonyms has no key | Next to "everyone paid: no", a public list of who signed up can point at somebody |
