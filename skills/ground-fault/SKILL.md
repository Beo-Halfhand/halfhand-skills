---
name: ground-fault
description: Check a Midnight (Compact) contract design for privacy leaks before building it. Reads a settings file or a midnight-examples SPEC card and says in plain words what anyone reading the chain can work out, alone and in combination - each change from a total published after every change, one person's amount from a round with too few actors, the last amount from a total plus the rest, the total from a goal asked twice, add or remove from circuit names, amounts from Counter arguments, the 16-bit Counter step limit - with the setting that fixes each. Prints the Accepted leaks section of a SPEC card, and can compare the design with midnight-shield's disclosure map. Any quantity, any unit (money, stock, votes, chips). Use when designing or reviewing a contract that keeps amounts private and publishes totals, counts, goals, caps, ranges or "everyone paid". Offline, no keys, no chain.
metadata:
  status: in development
  status-note: "waits on fixes for four known limits where a leaky design still passes"
---

# ground-fault

**What it is.** A checker for contract *designs* that hide amounts and publish chosen facts about them. It models the hidden changes as unknowns and each public fact as an equation, solves them exactly, and reports every single amount those equations pin down, plus, by rule, what each amount's range adds (an extreme total gives every amount away) and the known leaks of yes/no facts (goals, caps, ranges, "everyone paid"), circuit names and storage choices. Any quantity, any unit.

**In development.** Four known gaps let a leaky design pass: a goal and cap answered after every change together with a total, goal or cap floors and ceilings with revealed amounts behind the same answer, "everyone paid" when amounts are 0 or 1, and a goal or cap answered after every change or round beside amounts someone knows (a revealed holder's, or a member's own). They are under Known limits in `README.md`. If the design has any of them, tell the builder that a clean result doesn't cover that part.

Read `README.md` for the guarantees (the GF-nn lines) and what it can't do. `references/settings.md` explains the settings file; `references/rules.md` explains each finding.

## When to use

- Someone is designing a Midnight contract that keeps amounts private and publishes a total, a count, "reached the goal", "stayed under the cap", "in range" or "everyone paid".
- Someone has a midnight-examples SPEC card and needs its "Accepted leaks" section, or wants to know what's missing from it.
- A design review asks "can anyone work out one person's amount from what's public?"

Not for: auditing compiled code (use midnight-shield or a review skill; ground-fault can compare with midnight-shield's map), proving a contract matches its design, or timing and network metadata analysis.

## Steps

1. **Describe the design.** Copy the closest file in `examples/` and fill in the keys (`references/settings.md`): unit, how many holders, rounds and the fewest actors a round may close with, add and/or remove, one circuit or separate, how amounts are stored, how holders are identified, each public fact and when it is published, who sees single amounts. If there is only a SPEC card, use it directly; say that a card is read by its words and gives fewer findings.
2. **Run it.**
   ```bash
   node scripts/ground-fault.mjs design.json          # or SPEC.md
   ```
   Exit 0: nothing open. Exit 1: findings not accepted. Exit 2: the input can't be read; the message names the key. A SPEC card with a heading it needs written twice or nested in another, an empty Circuits table, or a first table without its rule row also exits 2: fix the card, don't read exit 2 as clean.
3. **Read each finding to the builder in its own words**: what leaks, why, the fix. Don't soften a LEAK: it means someone can work out an exact amount, or who did something.
4. **Fix or accept.** Apply the fix to the settings and run again. When the builder decides a finding is fine for their use, add it to `accept` with their reason, never yours. Don't accept on their behalf.
5. **Write it down.** `--format spec` prints the "Accepted leaks" section for the SPEC card. It lists only accepted findings and notes; open ones are left out and named on stderr.
6. **Compare with the code (optional).** If the contract exists and the builder runs midnight-shield, map ledger fields to facts in `ledger_fields`, then `--shield shield.json`. Don't install or run midnight-shield yourself without asking.

## Safety rules

- Offline only. It reads the files you give it and prints. Don't paste real people's amounts into a design file; the design is about the shape, not the data.
- It checks the design you describe. Say so in every report: a clean result does not prove the contract enforces the settings.
- Never edit `held-out/`; those tests were written by a separate reviewer.

## What to report

The design's name and unit, the model it checked, each open finding (code, what, fix), each accepted one with its reason, the notes, and the exit code. Add: "This checks the design, not the contract code." If the design matches a Known limit in `README.md`, name it and say the result doesn't cover it.
