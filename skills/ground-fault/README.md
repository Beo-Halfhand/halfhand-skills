# ground-fault skill

> **In development.** The rules are frozen at ground-fault 0.1.0 with four known gaps where a leaky design can pass. Read [Known limits](#known-limits) before you trust a clean result. 0.1.1 changes only how a SPEC card's sections are read (GF-39).

**Any quantity, any unit.** Money, rice, cases off a truck, chips in a pot, items on a shelf. Before you build a Midnight (Compact) contract that keeps amounts hidden and publishes only some facts about them, ground-fault reads the design and tells you, in plain words, what anyone reading the chain can still work out: from each public fact alone, and from all of them together.

It catches the leaks that compile, pass their tests and look private. A total published after every change gives away every change. A round that closes with one person gives away that person's amount. A total plus every amount but one gives away the last. A goal you can ask about twice gives away the total. Separate `add` and `remove` circuits show which happened and when. For each finding it says what leaks, why, and the setting that fixes it.

| File | For |
|---|---|
| `SKILL.md` | The agent: when to use it, the steps, what to report |
| `scripts/ground-fault.mjs` | The checker. No dependencies. Reads a settings file or a SPEC card; prints findings, JSON, or the "Accepted leaks" section of a SPEC card |
| `scripts/span.mjs` | Exact linear algebra (whole numbers, no rounding) used to decide whether the public facts pin an amount down |
| `scripts/selftest.mjs` | A planted leak for every rule, clean designs that must pass, bad input that must be refused |
| `scripts/mutants.mjs` | Breaks the checker on purpose, one change at a time, and checks the self-test notices each one |
| `examples/` | A savings circle, a warehouse (before and after the fixes), a game pot |
| `references/settings.md` | The settings file, key by key |
| `references/rules.md` | Each rule: what it catches, why, the fix, what it misses |
| `held-out/` | Tests written from this README alone by a reviewer who didn't build the checker |

**Needs:** Node 20 or newer. Nothing else: no install, no network, no keys, no chain.

**Status:** in development. See the table in the [halfhand-skills README](https://github.com/Beo-Halfhand/halfhand-skills#skills).

## Quick start (5 minutes)

```bash
cd skills/ground-fault
node scripts/ground-fault.mjs examples/warehouse-counts.json         # a first draft: 4 findings, exit 1
node scripts/ground-fault.mjs examples/warehouse-counts-fixed.json   # after the fixes: exit 0
node scripts/selftest.mjs                                            # every rule against a planted leak
```

Then copy an example, describe your own design in it (`references/settings.md` explains each key) and run it again. When a finding is fine for your use, accept it in the settings with a reason:

```json
"accept": [ { "rule": "GF-L06", "severity": "narrows", "why": "Members want to see when money comes in and goes out." } ]
```

Rules with several kinds of finding (GF-L04, L05, L09, L10, L13, L17) are accepted kind by kind, with `"variant"`: the kind is printed next to the code, and in `--format json`. GF-L04, L13, S01, S02 and D03 also name what they are about (`"about"`: the fact, like `at_most_cap`, or the ledger field). Accepting one kind, or one fact or field, never accepts another:

```json
"accept": [ { "rule": "GF-L04", "variant": "round", "about": "at_most_cap", "severity": "narrows", "why": "The shift lead needs to know which shift went over the cap." } ]
```

Each acceptance names the severity it covers, as the report shows it (`narrows`, `limit`, `leak` or `design`). If a later change to the design makes that finding worse (a NARROWS that becomes a LEAK), it re-opens and fails the run, and the report says why. Accepted findings stop failing the run and move to the "Accepted" list. When every finding is fixed or accepted, print the section your SPEC card needs:

```bash
node scripts/ground-fault.mjs my-design.json --format spec   # an "### Accepted leaks" section, mnkit card format
node scripts/ground-fault.mjs my-design.json --format json   # the same findings for a script or CI
```

It also reads a [midnight-examples](https://github.com/midnightntwrk/midnight-examples) SPEC card directly (`node scripts/ground-fault.mjs SPEC.md`). And if you use [midnight-shield](https://github.com/efforthye/midnight-shield) on the real contract, it compares that contract with your settings:

```bash
midnight-shield contracts/ --print disclosures --format json > shield.json   # you run midnight-shield yourself
node scripts/ground-fault.mjs my-design.json --shield shield.json
```

## Examples

- **Savings circle** (`examples/savings-circle.json`, unit: shillings). Twelve members put in what they can each month. The group learns only whether the year's goal was met and whether everyone paid each month; the organiser sees each amount. Result: clean, with two notes (timing is public; the organiser sees amounts).
- **Warehouse counts** (`examples/warehouse-counts.json`, unit: cases). Stock in and out, with the shelf total public after every move. Result: every single move can be worked out, the cap's yes/no shows which move went over, in and out are told apart by circuit name, and one mover's moves link together. `warehouse-counts-fixed.json` publishes per shift (at least 3 movers), uses one circuit for in and out, and a fresh pseudonym per shift; it accepts that the cap shows which shift went over.
- **Game pot** (`examples/game-pot.json`, unit: chips). Buy-ins kept on a public Counter. Result: every buy-in is public, and a 100,000-chip buy-in doesn't fit in one Counter step.

## What it guarantees

- **GF-01** `46eb36` A total published after every change is reported as a leak of each change (GF-L01).
- **GF-02** `283852` A round that can close with one actor, with its total public, is reported as a leak of that actor's amount (GF-L02); with two actors, as a leak to a member who knows their own amount (GF-L11); with three or more, as neither.
- **GF-03** `47dad6` A public total with every actor's amount but one revealed is reported as a leak of the last one (GF-L03); with two or more hidden, it is not.
- **GF-04** `a46bb1` Amounts kept on a public Counter, written in the clear, held as coins by the contract, or paid unshielded are reported as public (GF-L07), and a Counter with amounts above 65,535 as a step limit (GF-L08).
- **GF-05** `a03d56` A goal or cap set after amounts are in is reported as a leak of the total; one asked more than once, or published after every change or every round, as narrowing it (GF-L04). Range bounds the same way (GF-L05).
- **GF-06** `8f86e7` Separate circuits for adds and removes are reported as showing the direction and time of each change (GF-L06).
- **GF-07** `e520be` "Everyone paid" per slot or with named holders is reported as showing who paid (GF-L09); named holders as showing who did each action, and pseudonyms kept for the life of the contract as linking one holder's actions (GF-L10).
- **GF-08** `d76a3d` A public total, goal or cap when nobody may see the amounts is reported as a design that can't be built as written (GF-D01).
- **GF-09** `7c34ab` Any single amount the public facts pin down that no named rule explains is still reported (GF-L00).
- **GF-10** `3e9ebd` It exits 0 only when every leak, narrows, limit and design finding is accepted with a reason; 1 otherwise; 2 when the input can't be read, naming the bad key or value, unknown keys included.
- **GF-11** `c5bcc8` `--format spec` prints a SPEC card "Accepted leaks" section that lists accepted findings and notes, and never an open finding.
- **GF-12** `2f3265` With `--shield`, a field midnight-shield shows written in the clear that the settings don't list is reported (GF-S01), and so is a total written from a call's own argument when the settings say it is public only at round end or once (GF-S02).
- **GF-13** `823a7d` A SPEC card's Counter, map and running-total fields written from a number argument, its coin-holding fields, and its separate add and remove circuits are reported; a finding whose fields and circuits are all named in the card's Accepted leaks counts as accepted.
- **GF-14** `f354d3` It reads only the files it is given, writes only to standard output and standard error, starts no process and opens no connection.
- **GF-15** `379460` Amounts paid as unshielded tokens are reported as showing which wallet paid (GF-L10, kind `payer`), even when the amounts themselves are public on purpose.
- **GF-16** `ac5bee` An acceptance covers one kind of finding: rules with several kinds (GF-L04, L05, L09, L10, L13) must be accepted kind by kind, so accepting a bound never accepts a leak under the same rule, and a note can't be accepted.
- **GF-17** `1569ce` Revealed amounts are placed in the smallest round the settings allow: a round that can hold one hidden actor among revealed ones is reported (GF-L03), two (GF-L11).
- **GF-18** `f7f22b` When holders remove their own adds and a total, goal or cap is public, it is reported that the total can come down to one holder's deposit (GF-L12), unless the settings say a remove never takes back a whole deposit.
- **GF-19** `1739be` With a goal's or cap's value, a yes/no that puts a floor under each actor's amount, or a ceiling tighter than amounts.max, is reported (GF-L13); without the value, a note asks for it.
- **GF-20** `67fcdb` An in-range answer published again after every change or every round is reported as narrowing (GF-L05).
- **GF-21** `be78ad` A design with no rounds that publishes a total (other than after every change), a goal or a cap is reported as able to publish one holder's amount (GF-L14), since nothing sets the fewest actors behind it.
- **GF-22** `82a370` With rounds, the model also closes the contract after its smallest round and checks each holder's total over all rounds, so a total published once that comes down to one hidden actor is reported (GF-L02 or GF-L03), or to two (GF-L11).
- **GF-23** `6871ff` A goal and a cap with the same value are reported as publishing the total exactly (GF-L15), and that total is then checked like any other.
- **GF-24** `6dbe32` For GF-L04, L13, S01 and S02 an acceptance also names the fact or ledger field it is about ("about"), so accepting one never accepts another.
- **GF-25** `585fa7` A remove the settings say takes back a whole deposit (`remove_rule.whole: true`) is reported like GF-18, whoever removes (GF-L12).
- **GF-26** `c859fc` A closed output pipe or a malformed `--shield` entry exits 0 or 2, never 1.
- **GF-27** `13cc00` A goal's or cap's floor and ceiling (GF-L13) are counted on the hidden actors only: revealed amounts behind the same answer are subtracted, so a round of revealed actors and one or two hidden ones is reported.
- **GF-28** `1517b7` A goal and a cap less than amounts.max apart are reported as pinning the total to within their gap (GF-L16), and that near-total is then checked like any other.
- **GF-29** `ef68c6` With `--shield`, a total written from a witness is treated like one written from a call's argument (GF-S02).
- **GF-30** `906642` A total (or a goal and cap that pin one) published at round end or once is reported as giving away every hidden amount behind it when it is at its lowest or highest (GF-L17, kinds `all` and `member`): LEAK when that is likely (1 in 100 or more with amounts spread evenly), NARROWS otherwise; with removes, for net changes.
- **GF-31** `b434f4` A goal and a cap together, with either value missing, fail the run until both values are given (GF-D02).
- **GF-32** `5e8389` With `--shield`, a hash of a call's argument or witness counts as written in the clear; only a commitment hides an input.
- **GF-33** `60f387` "Over the cap" floors are counted from cap + 1, and a "not met" or "under the cap" that leaves only 0 for every amount is a LEAK (GF-L13).
- **GF-34** `679f6d` A SPEC card's List or Set of numbers written from a number argument is reported (GF-L07), and a Vector of numbers counts as a number argument.
- **GF-35** `021114` Every acceptance names the severity it covers (`severity`); a finding whose severity rises above it is re-opened and fails the run, and the report says so. An acceptance at LEAK covers NARROWS and LIMIT too, but never a DESIGN finding.
- **GF-36** `4c0063` A goal or cap without a value, when only 1 or 2 hidden actors can stand behind one answer, fails the run until the value is given (GF-D03).
- **GF-37** `c93688` A goal's or cap's floor equal to amounts.max (each actor put in exactly the most) is a LEAK (GF-L13).
- **GF-38** `a745e9` A per-holder in-range answer is reported as bounding that holder's amount (GF-L05, kind `bound`): NARROWS, or LEAK when amounts are only 0 or 1.
- **GF-39** `5031f7` A SPEC card's sub-headings under "Public ledger fields", "Circuits" or "Accepted leaks" stay in that section, and every table row in it is read, also when a blank line, a comment or a sub-heading splits a table (rule rows, empty rows and a repeated header are not items); a section's first table needs its header and rule row; HTML comments are skipped. A second heading for one of those three, one of them under another, a "Circuits" section with no table rows, or a "Public ledger fields" section with no table rows that doesn't say "None." exits 2, never "nothing found".

## What it can't do

- **It checks the design, not the code.** It believes the settings: if they say a round needs 3 actors, it assumes the contract enforces that. `--shield` narrows the gap for what midnight-shield can see; nothing here proves the contract matches the settings.
- **It reasons about sums and revealed amounts exactly, about the range of each amount by rule, and about yes/no facts by rule.** The equations don't know that each amount lies between 0 and amounts.max; the extreme-total rule (GF-L17) and the goal and cap floors and ceilings (GF-L13) cover what that range adds, not every inference it allows. Totals and revealed amounts are linear facts, solved exactly on a small worst-case model: up to 4 hidden holders plus one stand-in for all the revealed ones, and two rounds, the first the smallest the settings allow with as many revealed actors in it as it can hold. Goals, caps, ranges and "everyone paid" are yes/no facts; for those it knows the leaks listed under GF-05, GF-07, GF-19 and GF-20, not every possible inference. GF-L00 is a fallback: no design in the current settings format reaches it, and it is tested by feeding the classifier a solved value directly.
- **Rounds are modelled as two, and as one that closes early.** A total that carries over many rounds is covered for sums by those two cases and each holder's total over all rounds; removes that take back a whole deposit tie rounds together and are a rule (GF-L12), not solved.
- **The member it models knows their own amounts.** An organiser who makes the removes, or several members who share what they know, are not modelled; a round of k actors with k − 1 of them sharing gives away the last.
- **It doesn't know what an outsider already knows.** Prices, a member who talks, a shop's opening hours. It models two observers: anyone reading the chain, and one member who knows their own amounts.
- **Timing and metadata are noted, not analysed.** When calls land, how many there are, fee payment and network metadata can link actions to people. It says so (GF-N01) and leaves it there.
- **SPEC cards are read by their words.** It finds Counters, maps, running totals and add/remove circuit names from the tables; a card that describes things differently gets fewer findings. A settings file is the precise input.
- **It is not an audit.** It covers the leaks listed here.

## Known limits

Outside reviews found four cases where a design that leaks still passes: three in the review of 0.1.0, and a fourth in a review of the next version that 0.1.0 and 0.1.1 share. They are not fixed yet. **Don't rely on ground-fault for these cases yet:** work them out by hand, or leave them out of the design.

**1. A goal and a cap answered after every change, plus a total.** On their own, a goal and a cap that pin the total, both answered after every change, are checked as a total published after every change, and that fails (GF-L01: every change can be worked out). Add a total at the end of each round and that check is skipped, so the design checks *weaker* with one more public fact. GF-23 and GF-28 don't hold here.

```json
"holders": { "max": 12 }, "rounds": { "min_per_round": 6 }, "amounts": { "max": 100 },
"public": [
  { "fact": "total", "when": "round_end" },
  { "fact": "at_least_goal", "when": "every_change", "goal_set": "before", "asks": 1, "value": 500 },
  { "fact": "at_most_cap",   "when": "every_change", "goal_set": "before", "asks": 1, "value": 500 }
]
```

With the findings it does report accepted, this exits 0. Remove the `total` line and it fails with GF-L01, which is the right answer for both.

**2. Goal and cap floors and ceilings with revealed amounts behind the same answer (GF-L13).** When some actors behind a goal or cap answer have their amounts revealed, GF-L13 counts them in with the hidden ones, always calls the result NARROWS, and can name the wrong number of hidden actors. The revealed amounts are public, so the answer often gives the remaining hidden amount exactly. GF-27, GF-33 and GF-37 don't fully hold when revealed actors share the answer.

```json
"holders": { "max": 3 }, "rounds": { "min_per_round": 3 }, "amounts": { "max": 1 },
"public": [
  { "fact": "amount", "holders": 2 },
  { "fact": "at_least_goal", "when": "once", "goal_set": "before", "asks": 1, "value": 2 }
]
```

A three-person yes/no vote with two votes public. When the two public votes add up to 1, about half the time, "met" or "not met" gives away the third vote. With its two GF-L13 findings accepted as NARROWS, this exits 0.

**3. "Everyone paid" when amounts are 0 or 1.** "Everyone paid" is not treated as a bound on the amounts. With `amounts.max` 1, a "yes" says every amount in the round is 1.

```json
"holders": { "max": 10 }, "rounds": { "min_per_round": 3 }, "amounts": { "max": 1 },
"public": [ { "fact": "everyone_paid", "when": "round_end", "per_slot": false } ]
```

This exits 0 with no finding.

**4. A goal or cap answered after every change or every round, beside amounts someone knows.** When known amounts go in next to a hidden one (a revealed holder's, or a member's own), the known add that turns the answer gives the hidden amount exactly: "not met" after one known add and "met" after the next pin it. ground-fault scores one answer at a time, so it reports NARROWS (GF-L04, GF-L13) where the hidden amount can be found, and the more known adds there are, the more often it can. **Don't accept GF-L04 or GF-L13 for such a goal or cap; treat it as a LEAK.**

```json
"holders": { "max": 3 }, "rounds": { "min_per_round": 3 }, "amounts": { "max": 100 },
"public": [
  { "fact": "at_least_goal", "when": "every_change", "goal_set": "before", "asks": 1, "value": 101 },
  { "fact": "amount", "holders": 2 }
]
```

One hidden amount and two public ones, each up to 100. With the hidden amount spread evenly, the answer turning gives it away 2 times in 101; the report says NARROWS. With those findings accepted as NARROWS, a design like this exits 0.

**Smaller gaps** found in the review of 0.1.0:

- `--shield` checks when values are written only for totals and counts. A goal, cap, range or paid field written on every call isn't flagged, and a field listed as `other:` is skipped even when a circuit argument is written to it as it came in.
- A `.json` file that holds a JSON string, not an object, is read as a SPEC card.
- With every holder revealed, GF-D03 or GF-L13 can fire although no hidden actor is left (a false alarm, not a miss).
- The cap floor's check compares with all holders, not the hidden ones; a goal of 0 reports a "not met" ceiling that can't happen.
- A narrow `in_range` (say 7 to 8) is close to exact, but the range's bounds aren't in the settings, so GF-L05 can't say how narrow it is.
- The fixed warehouse example also accepts GF-L17, which the Examples section doesn't mention.

## What it touches

Reads the design file and, with `--shield`, one JSON file. Writes only to the terminal. No network, no child processes, no keys, no chain. Uninstall: delete the folder.

## Troubleshooting

| You see | Do |
|---|---|
| `ground-fault: settings: unknown key "…"` (exit 2) | A typo or a key from a newer format. `references/settings.md` lists the keys. |
| `"round_end" needs a "rounds" setting` | Add `"rounds": { "min_per_round": 3 }`, or publish `"once"` or `"every_change"`. |
| `--shield: expected the JSON from midnight-shield` | Run midnight-shield with `--print disclosures --format json`; the file must start `{ "tool": "midnight-shield"`. |
| `SPEC card: needs "Public ledger fields" and "Circuits" sections` | The card isn't in the midnight-examples format; describe the design in a settings file instead. |
| `SPEC card: a second "Circuits" heading` (or "Public ledger fields", "Accepted leaks") | Keep one section of each. Sub-headings inside it (`### Owner only`) and several tables are fine. A `### Circuits` under "Test-only contracts" or another section counts too: name that sub-heading after the contract ("### demo-token"). |
| `SPEC card: the first table under "Circuits" has no rule row (\|---\|) under its header row` (or "Public ledger fields") | The table starts without a header and rule row, or has a blank line between them, or a code fence with `\|` lines in it comes first. Write the header row, then `\|---\|---\|`, then one row per item, with no blank line between them; put examples after the table. |
| `SPEC card: a "Public ledger fields" heading inside "Circuits"` (or any two of the three) | A second contract's tables, or a sub-heading whose words start like another section ("### Circuits that write it" under Public ledger fields). Give each contract's fields and circuits their own `##` sections, or reword the sub-heading. Under "Test-only contracts", name a sub-heading after the contract ("### demo-token"), not "Circuits". |
| `SPEC card: the "Circuits" section has no table rows` | Add one row per exported circuit. An unfilled template stops here, so it is never reported as clean. |
| `SPEC card: the "Public ledger fields" section has no table rows` | Add one row per field, or write `None.` if the contract really has none. |
| A NOTE says `accept lists GF-…, which found nothing` | The design changed and that acceptance is stale; remove it. |
| `internal error` (exit 2) | A bug in ground-fault. The design is not judged; please report it with the settings file. |

## License

Apache-2.0, like the rest of this repo.
