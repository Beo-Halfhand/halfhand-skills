# Changelog

What changed in each release of the `halfhand` plugin and its skills. Versions follow the plugin version in `.claude-plugin/plugin.json`. Releases are tagged from `v0.7.0` on.

## Unreleased

### Added

- **sealed-count-proof**: a second kind of proof, a sum against a goal. `example/goal.compact` in the kit: four members each seal one amount, with a proof that it is no more than a cap; a named auditor is handed the openings off chain and proves `met` (some of the sealed amounts reach the goal) or `notMet` (all of them fall short); silence ends the round `unproven`. One bit goes public, and which slots a `met` proof used stays private. The goal must be more than the cap and no more than three times it, and a result needs enough sealers, so no result says anything about one member's amount. 41 tests at the three levels and a 99-mutant sweep. Three rounds of outside security review shaped it. The first found what `met` gave away with three sealers and that only the constructor checked the bounds. The second found that a hand-made starting state could skip `start`, and that `unproven` gave away what `met` would have. The third found no fault in the contract and nine changes the tests missed. All three rounds' findings are fixed; `references/goal.md` says what no circuit can check. `references/goal.md` says who sees what, what each result means and what it gives away. One live round was run on Midnight Preview (deploy, start, four seals, `proveMet`; all applied); refusals and the other two results are shown in the simulator and circuit checker only.

### Changed

- **sealed-count-proof** and **capped-cage** run on the current stack again. The kit and the race harness are ported to the Compact compiler 0.36.1 with compact-runtime 0.21.0 (and zkir-v3 3.2.1 for the kit's circuit checker). Both now stand on one shared file, `sim.mjs`, the simulated chain, shipped byte for byte in each skill; the repo's check fails if the two differ. The "does not run on the current stack" lines are gone.
  - Circuits are async with this runtime: `build`, `call` and `refused` are awaited. A `refused(...)` left unawaited ends the run with an error, because it would otherwise pass any assert.
  - Replaying a transaction (`land`) now declares no deleted bytes. The runtime treats that number as a floor, and the old large value made every replay fail.
  - The kit runs each circuit check in a thread of its own and says whether the checker refused a transaction or stopped on it. zkir-v3 stops dead on a transaction that doesn't have the circuit's shape, where zkir-v2 answered no.
  - `npm test` names the test files, so it works on Node 22 as well as newer.
  - A deployment carries its starting state with no proof of the constructor, and any ledger value can be planted there. So constructor asserts alone bind only an honest deployer. `goal` checks its bounds again inside every sealing and deciding circuit; `tally` does in `ask`, and says what that leaves open. The skill's step 6 said the constructor's asserts were enough and is corrected.
  - hall-cage at the pinned commit is still an 0.31.1 build, and its runners still need that compiler.
- Both have a lockfile, and CI runs both (the kit with its mutant sweeps) on a compiler fetched at a fixed version and checked against a sha256 (`tools/ci-compact.sh`).

## 0.10.0 (2026-11-28)

Two new skills, both **in development**, and an update to pig-chase-starter. Both race starters run their self-tests in CI.

### Added

- **nightgate-anchor** (in development): anchor a record's sha256 on Midnight through NIGHTGATE, ODATANO's sponsored attestation gateway, and verify it, through the NIGHTGATE MCP server or the nightgate-tx library. A status table at the top says what works on the day it was checked and what depends on the sponsor. Pinned to nightgate-mcp 0.24.1 and nightgate-tx 0.26.1, the version its `^0.26.0` installs (0.24.0 was the first MCP release for gateway 0.47, which renamed the verify and sponsor actions; nightgate-mcp 0.23.1 gets a 404). Checked 2026-11-25 against gateway 0.47.3: one sponsored `anchor_document` landed and verified true through the MCP and the public route, the one-character control said false, and the cost was 15 metered calls taken from the gateway's new daily free allowance. Checked 2026-11-26 on nightgate-mcp 0.24.1 against gateway 0.47.5: without a key, verify gave true for a real record and false for a changed hash or a wrong root, renamed arguments are refused by name, and each runtime ledger package installs once; with a key, one sponsored anchor landed and verified true, the control said false, and it cost 14 metered calls from the free allowance. NIGHTGATE, NIGHTGATE-MCP and nightgate-tx are ODATANO's.
- **pup-patrol-starter 0.2.3** (in development): a first runner for kwigbo's Tail the Pup Patrol in Midnight City, on top of city-driver-starter 0.2.3. It reads the game's rules file, its map and the dog's published lap at run time (it holds none of the game's numbers), finds the dog in the city's public feed, and walks your own agent along the lap, the rules file's ideal distance behind where the dog will be by the next tick. Its own pause (`PAUSE-tail`), a handback on every exit, one gate before every send, the City's own word on where the agent is. Replayed in the game's eight most recent recorded official runs and scored by the game's own judge, it was in every run and was caught at the first turnaround, which placed it 2nd to 5th of 7 to 13; the turnarounds are left to the player, as the rules ask. Not yet run with a real agent in a recorded run.
- The plugin and marketplace descriptions list them.

### Changed

- **pig-chase-starter 0.2.3**: text from the feed is treated as data in the skill's words and in what the runner prints (names dropped, the rest cleaned and cut); every loop has a number for a limit; a read that says the agent was taken stops the run with exit 1 instead of idling to the end. Its limits page now says what a replay in three recorded races measured: it trails too far to finish a race. The strategy is unchanged.
- CI runs pup-patrol-starter's self-test.
- **sealed-count-proof** and **capped-cage**: their READMEs, and the table in the main README, now say that the kit and the race harness do not run on the current stack. Both run on the Compact compiler 0.31.1 with compact-runtime 0.16.0 and fail on 0.36.1 with compact-runtime 0.21.0. No code changed.

## 0.9.0 (2026-11-24)

One new skill, **in development**, and the driver update it needs. Both run their self-tests in CI.

### Added

- **pig-chase-starter 0.2.2**: a first runner for fōmz's Pig Chase race in Midnight City, on top of city-driver-starter. It reads the race's public feed (the same snapshot every racer sees, so it's a starting point, not a race-winner), sends your own agent toward the pig with `move-tile` through the City's own helper, and never touches the race. Its own pause (`PAUSE-chase`), a handback on every exit, `released: true` only when the disconnect worked, one gate before every send (no move after a stop, a pause or the end of `--minutes`), the City's own word on where the agent is, and strict checks on the feed. Safety fixes from fōmz's review (three rounds) and an outside review, each with a self-test check that fails on the old behaviour. Not yet run with a real agent in a real race.

### Changed

- **city-driver-starter 0.2.3** (from 0.1.0): one PAUSE per program (`PAUSE-<name>`, `pause.mjs --runner`), and `pause.mjs` won't overwrite or remove someone else's pause without `--by` or `--force`; a PAUSE already there at start is honoured before the first connect; `released: true` only when the disconnect really worked; every exit disconnects; no reconnect or resend after a stop, the run limit, a pause or `control_lost`; a reconnect whose answer can't be read stops the run (`reconnect_unclear`) and the final disconnect still runs; `--fast` only for the self-test; `createGuard()` for programs built on the driver; `--version`; a rotating `log.jsonl`; LICENSE, a troubleshooting guide and its own CHANGELOG. Its `giving_up` log event is replaced by `control_lost`.
- agent-owner-controls' self-test passes `--by` when it takes off a pause it wrote with city-driver-starter's `pause.mjs`.
- CI runs pig-chase-starter's self-test. The plugin and marketplace descriptions list it.

## 0.8.0 (2026-11-19)

One new skill, **in development**. It runs its own self-test in CI.

### Added

- **honest-agent-guards**: honesty checks in front of a talking agent's send. Every line is checked against a banned list in a markdown file you edit while the agent runs (claims no agent may make, and place names that must be on your map), and against the agent's own state: a level, count or piece of gear it claims must be what it really has, and it may only say it does what it really does (no invented crafting, trading, owning, other skills or weather). A refused line gets one redraft with the reason, then the bad sentences are dropped, else nothing is sent. Zero dependencies; `check`, `scan` and `list` on the command line. Checked against 2,034 lines a Midnight City fleet really sent.

### Changed

- CI runs honest-agent-guards' self-test after city-driver-starter's.
- The plugin and marketplace descriptions list all 14 skills. New keyword: `honesty`.

### Fixed

- Two misses in the claim checks this skill was ported from, fixed here before release: a sentence that starts with "My" ("My mining is level 30.") is first person, and "mining" is no longer read as the requirement word "min.", so a wrong level after it is caught. The self-test checks both.
- fleet-dashboard: the demo's agent that went offline early had no "last thing done" in 59 of the day's 1,440 minutes (a few minutes after the half hour, at some hours UTC), and the self-test failed then. The demo now always gives it the sale it made before it stopped. A self-test check pins one of those minutes (176 checks).

## 0.7.0 (2026-11-18)

Six new skills, all **in development** (see the status key in the README). Each runs its own self-test in CI.

### Added

- **fleet-dashboard** (its own version 0.2.0): one private page for every agent you run. A card per agent with its status light and the reason for it, its job and one number for it, what it's doing, where it is, the last thing it did and a 6-hour graph by skill. Retired agents are never read and get no card, only a name in a grey strip. Details has a map, a 24-hour graph and a masked log. Also an "Asks for you" inbox and a phone layout. Zero dependencies, localhost only, read-only toward agents. `--demo` runs a made-up fleet.
- **safe-logs**: one mask for secrets in what programs print and save. It works inside a Node process, as a pipe around any program, or as masked daily log files. It fails closed.
- **mirrored-workspace**: a terminal workspace an AI can read. One tmux tab per job, each one logged, plus a snapshot of every pane every minute. Everything is masked by safe-logs before it reaches disk, and nothing is written if the masker can't run.
- **agent-owner-controls**: four owner controls through plain files: pause with an end time, ask the owner, "while you were away" notes, and one policy file checked before every action. It shares fleet-dashboard's asks inbox.
- **fleet-experiment-kit**: run agents against each other and judge them on outcomes the world confirmed. It has a register written before the data, head-to-head designs, a daily review, and gates that must show they reject known-bad cases.
- **agent-memory-vault**: a memory vault any assistant can use, made of markdown notes you own. It comes with one-command setup and a checker that fails on secrets, unsigned lines and broken links.

### Changed

- **dust-wallet**: package pins raised to wallet SDK 2.0.1 and ledger-v9 1.0.2 (the Midnight.js 5.0.1 patch set). Only the self-test was rerun on the new pins. SKILL.md says what wasn't.
- **fleet-dashboard**, **safe-logs**: "Tested on" now includes Node 22 on Debian 12 (a fresh-agent test).
- CI (`.github/workflows/check.yml`) runs the self-tests of all six new skills, plus fleet-experiment-kit's gates, before gitleaks.
- The plugin and marketplace descriptions list all 13 skills. New keywords: `memory`, `terminal`.

### Fixed

- fleet-dashboard: an expired PAUSE file no longer shows a yellow light. agent-owner-controls' self-test checks this.
- Fixes from fresh-agent tests on Linux for fleet-dashboard, safe-logs, mirrored-workspace, agent-owner-controls and agent-memory-vault.

### Notes

- Some branches had raised the version to 0.8.0 on their own before release. Neither 0.7.0 nor 0.8.0 was published before this, so the public version goes from 0.6.0 to 0.7.0.
- To update an installed copy in Claude Code: `/plugin marketplace update halfhand-skills`.

## 0.6.0 (2026-11-14)

First public release, with seven skills: fit-check, prepublish-leak-check, dust-wallet, capped-cage, sealed-count-proof, page-watch and city-driver-starter. Not tagged.
