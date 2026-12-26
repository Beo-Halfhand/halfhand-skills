---
name: ground-fault
description: Check a Midnight (Compact) contract design for privacy leaks before building it. Reads a settings file or a midnight-examples SPEC card and says in plain words what anyone reading the chain can work out, alone and in combination - each change from a total published after every change, one person's amount from a round with too few actors, the last amount from a total plus the rest, the total from a goal asked twice, add or remove from circuit names, amounts from Counter arguments, the 16-bit Counter step limit - with the setting that fixes each. Prints the Accepted leaks section of a SPEC card, and can compare the design with a real contract, from midnight-shield's disclosure map and the Compact code, where it checks that every sealed amount has a secret opening. Any quantity, any unit (money, stock, votes, chips). Use when designing or reviewing a contract that keeps amounts private and publishes totals, counts, goals, caps, ranges or "everyone paid". Offline, no keys, no chain.
metadata:
  status: tested
  status-date: "2026-12-25"
  status-note: "its README lists what a clean result still does not cover"
---

# ground-fault

**What it is.** A checker for contract *designs* that hide amounts and publish chosen facts about them. It models the hidden changes as unknowns and each public fact as an equation, solves them exactly, and reports every single amount those equations pin down. A second model works out what each amount's range adds: what a goal's or cap's yes/no, a total and "everyone paid" say about one hidden amount, to anyone and to a member who knows their own, between any two moments and over any number of rounds, and whether an exact amount is likely. Rules cover extreme totals, ranges, circuit names and storage choices. Any quantity, any unit.

**Tested.** On 25 December 2026 (macOS, Node 26) fresh agents did this skill's task with 0.2.1 from this folder alone: a design, a SPEC card, a small contract and the self-test. Every command worked, and what they found wrong was corrected after each try. Every run, with what it found, is in `built-against.json`. 0.2.1 closed what the outside reviews of 0.2.0 found. What is still not covered is under "What it can't do" and "Known limits" in `README.md`: an exact amount that needs a floor from one moment and a ceiling from another is reported as two bounds, with removes only one round is checked (the report carries a note, GF-N08), `in_range` is never counted together with a total, a goal or a cap (GF-L18), an exact amount that takes more than one round can be reported as NARROWS (above 30 million ways, twelve hidden amounts or 20,000 placements of known amounts, which 3 payers reach at amounts of 17 and a member's own view at 12; or when rounds of known amounts alone walk the total up to a goal or cap: the report then has a GF-L18 finding and its last line says NOT A FULL CHECK), and `--shield` checks timing only for totals and counts. If the design has one of those, tell the builder that a clean result doesn't cover that part.

Read `README.md` for the guarantees (the GF-nn lines) and what it can't do. `references/settings.md` explains the settings file; `references/rules.md` explains each finding.

## When to use

- Someone is designing a Midnight contract that keeps amounts private and publishes a total, a count, "reached the goal", "stayed under the cap", "in range" or "everyone paid".
- Someone has a midnight-examples SPEC card and needs its "Accepted leaks" section, or wants to know what's missing from it.
- A design review asks "can anyone work out one person's amount from what's public?"

Not for: auditing compiled code (use a review skill; ground-fault only compares the design with midnight-shield's map and the code's seals), proving a contract matches its design, or timing and network metadata analysis.

## Steps

1. **Describe the design.** Copy the closest file in `examples/` and fill in the keys (`references/settings.md`): unit, how many holders, rounds and the fewest actors a round may close with, add and/or remove, one circuit or separate, how amounts are stored, how holders are identified, each public fact and when it is published, who sees single amounts. Ask the owner for what only they know: the smallest step people pay in, who may take out what others put in, how many holders there can be. If there is only a SPEC card, use it directly; say that a card is read by its words. What a card doesn't say is a finding (GF-L19).
2. **Run it.**
   ```bash
   node scripts/ground-fault.mjs design.json          # or SPEC.md
   ```
   Exit 0: nothing open. Exit 1: findings not accepted. Exit 2: the input can't be read; the message names the key. A SPEC card with a heading it needs written twice or nested in another, an empty Circuits table, or a first table without its rule row also exits 2: fix the card, don't read exit 2 as clean. If the last line says NOT A FULL CHECK (GF-L18, GF-S04), part of it could not be counted or read: say that first, whatever the exit code, and never call the result clean.
3. **Read each finding to the builder in its own words**: what leaks, why, the fix. Don't soften a LEAK: it means someone can work out an exact amount, or who did something.
4. **Fix or accept.** Apply the fix to the settings and run again. When the builder decides a finding is fine for their use, add it to `accept` with their reason, never yours. Don't accept on their behalf. A note (GF-N…) can't be accepted, because it never fails: put what the builder says about it in `notes`, and add it to the card's "Accepted leaks" by hand, next to the line for that note.
5. **Write it down.** `--format spec` prints the "Accepted leaks" section for the SPEC card. It lists only accepted findings and notes; open ones are left out, and stderr says how many.
6. **Compare with the code (optional).** If the contract exists and the builder runs midnight-shield, map ledger fields to facts in `ledger_fields`, then:
   ```bash
   node scripts/ground-fault.mjs design.json --shield shield.json --contract contracts/
   ```
   Give both tools the same folder, with every imported file. Without `--contract` it is never a pass. GF-S03 lists what the contract discloses (each argument or witness, not which field it goes to) and each seal anyone can open: go through them with the builder, who says which are meant to be public. GF-S04 is something that couldn't be checked: give the missing file, or read that line by hand and tell the builder what you found. Read GF-N12 out loud too: the witness that makes an opening has to return 32 fresh random bytes every time, and only its code can show that. Don't install or run midnight-shield yourself without asking.

## Safety rules

- Offline only. It reads the files you give it and prints. Don't paste real people's amounts into a design file; the design is about the shape, not the data.
- It checks the design you describe. Say so in every report: a clean result does not prove the contract enforces the settings.
- Never edit `held-out/`; those tests were written by a separate reviewer.

## What to report

The design's name and unit, the model it checked, each open finding (code, what, fix), each accepted one with its reason, the notes, and the exit code. Add: "This checks the design, not the contract code." If the design matches a Known limit in `README.md`, name it and say the result doesn't cover it. A LEAK from a goal, cap or "everyone paid" means an exact amount is likely (1 time in 100 or more if amounts were spread evenly); a NARROWS that says "exactly" is rare by that figure but certain when it happens. Read the case it names to the builder (how many hidden amounts, which known sum, the chance) and say that people who pay all or nothing make it likelier than the figure.
