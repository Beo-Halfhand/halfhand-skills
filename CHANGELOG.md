# Changelog

What changed in each release of the `halfhand` plugin and its skills. Versions follow the plugin version in `.claude-plugin/plugin.json`. Releases are tagged from `v0.7.0` on.

## Unreleased

Supply chain and small fixes from the 2026-11-20 outside review and the 2026-11-28 stack audit. No skill's behaviour changes except where it says so.

### Changed

- **prepublish-leak-check**: the key shapes, the seed-phrase shape and the private-key header now come from safe-logs' rule list (`scripts/redact.mjs`, a byte-identical copy; CI fails if the two differ). It now finds 12 to 24 word seed phrases, `0x` 64-hex keys, JSON web tokens, `sk_live_`-style keys, `npm_` tokens and GitLab and Hugging Face tokens, and secret assignments in any case (`password = "…"`, `walletSeed:`), skipping env-variable names and, for names in lower or mixed case, unquoted values with no digit. Everyday words no recovery phrase can hold (checked against the BIP39 English list) are cut out of a word run before it is judged, so prose is not called a seed and a phrase inside prose is still found. 14 rules.
- **prepublish-leak-check: strict mode for release branches.** On a branch named `release/…` (or `release-`, `release_`, `releases/`, `rel/`), at a version tag (`v1.2.3`, `1.2.3`, a package tag (its name, `@`, then the version)), or in CI when the ref or the pull request's target or source is one of those, the check turns strict by itself (`--strict` or `LEAK_STRICT=1` force it). Strict reads each file as one stream of words and finds seed phrases in any layout (commas, numbers, capitals, columns, rows, tables, JSON and YAML lists) using the BIP39 English list; reads the history since the version tag before HEAD, with the same seed check; stops on a shallow clone and when a `LEAK_TERMS` file is inside the folder. A comment `leak-check: fake` at the end of a line in a test file marks a planted fake: never for keys, and every marked line is listed. Self-test 138 checks. History is read as a stream, parsed by diff state; any git failure stops the run; a working copy that differs from the commit is read as committed too. The scanner also reads files holding a NUL byte (UTF-16 decoded), paths with any characters, merge commits and history behind `.gitattributes`; skips folders and submodules instead of crashing; a bad or missing terms file and a history too large to read stop the run (exit 2) instead of passing.
- **honest-agent-guards 0.2.0: modes.** Each guard (`claims`, `places`, `state`, `actions`, `extra`) has its own switch: `rewrite` (the loop as before, the default), `block` (nothing is sent, no redraft), `log` (sent as it was, the hit listed in `logged`) or `off`. Set in code, in the list file's new `## Modes` section (re-read while the agent runs), or for every guard with `GUARDS_MODE`; `--mode` and `--modes` on the command line. A typo in a mode never sends a line: in code, in `GUARDS_MODE`, or in any line of the list's `## Modes` (which then stops every send until it is fixed). An `extra` check that throws refuses the text instead of rejecting `guard()`. New `checkAll()`, `verdict()` and `resolveModes()`. One change to the default loop, on the strict side: a trimmed line is now checked again as a whole before it is sent (0.1.0 checked only its sentences one at a time, so a place name alone at the end, or a length rule in `extra`, could pass). Self-test 134 checks.
- **Freshness records.** Every skill except the two Compact kits has a `built-against.json`: Node, exact npm packages, MCP servers, pinned GitHub tags, the Midnight City skill stamp, the date measured and the pass counts. `tools/freshness.mjs` compares them with npm, public GitHub tags, the City's skill and Node releases and lists the stale skills in plain words (`--offline`, `--json`). `tools/check.mjs` refuses a skill without a record, or one whose record names other versions than its `package.json`. On 2026-11-29 it listed 8 stale skills: the three City starters (City skill 2026-11-06 → 2026-11-27), dust-wallet (`@polkadot/api` 17), nightgate-anchor (nightgate-mcp 0.24.2), and the CI examples in fit-check, page-watch and prepublish-leak-check (actions v4 → v7).
- **Held-out tests and the land gate** (adopted from Selune): `tools/commit-guard.mjs` fails a commit that touches a skill's `held-out/` folder, deletes a test file or removes assertion lines, unless its message has `Reviewed-by-spec:`; it runs in CI. `tools/requirements.mjs` checks requirement ids in README "What it guarantees" lines (an id and a six-hex hash of the text) against the tests that name them, and `tools/check.mjs` runs it. `tools/land.sh` fast-forwards a branch to main only when the `check` CI job passed on that exact commit sha (`--dry-run` to look first). All three are in CONTRIBUTING.md, with the PREDICT / RESULT lines for release reports.
- **Dependencies:** page-watch on playwright-core 1.65.1, dust-wallet on ws 8.23.1. Not raised: `@polkadot/api` 17 (the wallet SDK 2.0.1 asks for ^16.5.4), the CI actions (v7 is out, and the v4 line runs on GitHub's Node 20 action runtime, which is being retired, so the first CI run may warn; the bump waits for a CI run to check it), nightgate-mcp 0.24.2 (its code is byte-identical to 0.24.1, only its Node floor rose to 22.12; the pin stays on the version of the last keyed run).
- **page-watch**: a run without `npm install` says "playwright-core is not installed: run `npm install`" instead of crashing; the self-test stops with exit 2 and says the same instead of failing on a missing folder.
- **agent-owner-controls**: `writeReleased` defaults to `released: false`, and a holder treats anything but `released: true` as not handed back. A driver whose `onPause` returns `{}` no longer reports a hand-back it never proved.
- **dust-wallet** and **page-watch** ship a `package-lock.json`; install with `npm ci --ignore-scripts`.
- **fit-check**, and page-watch's default fit command, run fit-check by commit (`19e69f7…`, the v0.1.3 tag), not by the movable tag.
- **mirrored-workspace**: the description has no angle brackets.
- CI: actions pinned by commit, the gitleaks download checked against its sha256, and the self-tests of prepublish-leak-check, dust-wallet and page-watch run. The skill lint refuses a description with `<` or `>`. The CI examples in fit-check, page-watch and prepublish-leak-check pin actions by commit too.

## 0.10.0 (2026-11-29)

Two new skills, both **in development**; sealed-count-proof and capped-cage back on the current Midnight stack, with new examples; and an update to pig-chase-starter. Both race starters run their self-tests in CI, and so do the two Compact kits, with their mutant sweeps.

### Added

- **sealed-count-proof**: a second kind of proof, a sum against a goal. `example/goal.compact` in the kit: four members each seal one amount, with a proof that it is no more than a cap; a named auditor is handed the openings off chain and proves `met` (some of the sealed amounts reach the goal) or `notMet` (all of them fall short); silence ends the round `unproven`. One bit goes public, and which slots a `met` proof used stays private. The goal must be more than the cap and no more than three times it, and a result needs enough sealers, so no result says anything about one member's amount. `outcome()` gives the result, and the goal it is about, to anyone, other contracts included. 44 tests at the three levels and a 127-mutant sweep. Six rounds of outside review shaped it: what `met` gave away with three sealers; bounds checked only in the constructor, which the chain doesn't run; a hand-made starting state that skipped `start`; tests that missed nine changes; and, in the last three, no false result and no leak, only test gaps (public parts across different amounts, `finish` in the proving window's last second, the edges of the planted-round checks) and three planted-state cases (a round showing a result, deadlines too far ahead, `started` for a round that couldn't be real), all closed. `references/goal.md` says who sees what, what each result means and gives away, and what no circuit can check. One live round ran on Midnight Preview on 28 November (deploy, start, four seals, `proveMet`; all applied), before `outcome` and the fourth review's checks.
- **capped-cage**: two example contracts of its own in the harness, each with its tests and a mutant sweep.
  - `allowance.compact`: an operator (an agent, a bot) spends from an owner's balance under a permit. Two switches fixed at deployment: the cap per permit or per window (a daily cap; at most `cap × ⌈length / window⌉` per permit), and a rescue delay (how long a balance sits untouched before anyone can send it home, which closes hall-cage's known F5 gap while still getting a lost-key owner's money home). 24 tests, 48 mutants.
  - `match.compact`: a sponsor's pot that pays a group only if a sealed-count goal deployment says `met` for that goal, read with a cross-contract call in the same transaction; otherwise a refund, and a backstop deadline after which the money gets out without asking the goal deployment. 17 tests over real goal rounds, 28 mutants. It can't check that the address it calls holds the real code; `references/match.md` says what a funder must read first.
- **nightgate-anchor** (in development): anchor a record's sha256 on Midnight through NIGHTGATE, ODATANO's sponsored attestation gateway, and verify it, through the NIGHTGATE MCP server or the nightgate-tx library. A status table at the top says what works on the day it was checked and what depends on the sponsor. Pinned to nightgate-mcp 0.24.1 and nightgate-tx 0.26.1, the version its `^0.26.0` installs (0.24.0 was the first MCP release for gateway 0.47, which renamed the verify and sponsor actions; nightgate-mcp 0.23.1 gets a 404). Checked 2026-11-25 against gateway 0.47.3: one sponsored `anchor_document` landed and verified true through the MCP and the public route, the one-character control said false, and the cost was 15 metered calls taken from the gateway's new daily free allowance. Checked 2026-11-26 on nightgate-mcp 0.24.1 against gateway 0.47.5: without a key, verify gave true for a real record and false for a changed hash or a wrong root, renamed arguments are refused by name, and each runtime ledger package installs once; with a key, one sponsored anchor landed and verified true, the control said false, and it cost 14 metered calls from the free allowance. NIGHTGATE, NIGHTGATE-MCP and nightgate-tx are ODATANO's.
- **pup-patrol-starter 0.2.3** (in development): a first runner for kwigbo's Tail the Pup Patrol in Midnight City, on top of city-driver-starter 0.2.3. It reads the game's rules file, its map and the dog's published lap at run time (it holds none of the game's numbers), finds the dog in the city's public feed, and walks your own agent along the lap, the rules file's ideal distance behind where the dog will be by the next tick. Its own pause (`PAUSE-tail`), a handback on every exit, one gate before every send, the City's own word on where the agent is. Replayed in the game's eight most recent recorded official runs and scored by the game's own judge, it was in every run and was caught at the first turnaround, which placed it 2nd to 5th of 7 to 13; the turnarounds are left to the player, as the rules ask. Not yet run with a real agent in a recorded run.
- The plugin and marketplace descriptions list them.

### Changed

- **sealed-count-proof** and **capped-cage** run on the current stack again: the Compact compiler 0.36.1 with compact-runtime 0.21.0 (and zkir-v3 3.2.1 for the kit's circuit checker), the versions Midnight's compatibility matrix lists for every network. The "does not run on the current stack" lines are gone. Both skills stand on two shared files shipped byte for byte in each, `sim.mjs` (the simulated chain) and `mutants.mjs` (the sweep); the repo's check fails if the copies differ, and also checks that capped-cage's copy of `goal.compact` is the kit's.
  - Circuits are async with this runtime: `build`, `call` and `refused` are awaited. A `refused(...)` left unawaited ends the run with an error, because it would otherwise pass any assert.
  - `land` replays a transaction with the budget the ledger fixes when it is built: the cost then, with read and compute time and net writes ×1.2 and deletes ×0.95. Its figures matched `@midnightntwrk/ledger-v9` 1.0.2's own `partitionTranscripts`, and that library's VM refused and applied the same raced transactions. This changes what a race test shows: a transaction can be refused for a stale read or because what landed first made it cost more than it declared, as in a small map that grew. Several tests that said "still lands" now say which, and rebuild where a client would. `land(tx, { wide: true })` replays with no budget, for telling the two apart; `w.lastLandError` says why a land failed. A transaction lands once, and only on the deployment it was built for.
  - `sim.mjs` runs cross-contract calls (ledger 9): a world can call others, they share a clock, and a transaction lands in every contract it touches or in none. The called contract is built with keys, because the runtime checks the code it runs by verifier key.
  - The circuit checker runs each check in a thread of its own and says whether it refused a transaction or stopped on it (a WebAssembly trap). Any other failure (the package missing, ZKIR it can't read, a thread that dies) throws, so it can never pass as a refusal.
  - The mutant sweep counts a mutant as caught only when a named test fails in a run that ended normally. A mutant that doesn't compile fails the sweep unless it says why the compiler should refuse it, so a typo can't pass as a catch.
  - `compileChanged` moved to `sim.mjs`, so capped-cage's harness has it too.
  - `npm test` names the test files, so it works on Node 22 as well as newer.
  - A deployment carries its starting state with no proof of the constructor, and any ledger value can be planted there. So constructor asserts alone bind only an honest deployer. Every example checks its bounds again in the circuits that let money in or decide; the ways out don't depend on them. sealed-count-proof's step 6 said the constructor's asserts were enough and is corrected.
  - hall-cage at the pinned commit is still an 0.31.1 build, and its runners still need that compiler.
  - The simulator tracks each contract's token holdings (none at deploy, as the ledger requires), gives the kernel's balance checks what the contract holds, and refuses a payment the contract can't cover. The examples' tests check every payment by recipient and amount (`moneyOf`).
  - `call` is `build` and then `land`, so it refuses whatever `land` would. Before, it kept what `build` computed; for a transaction that calls one contract twice, a payment out and then a balance check, `build` sees the callee's holdings from before the payment, and `call` let through what the chain refuses. `example/sim/` in capped-cage's harness shows it (`npm run test:sim`, 3 tests).
- **sealed-count-proof** and **capped-cage** READMEs list what each skill guarantees, one line per guarantee with an id and a short hash of its text (`SCP-01`…, `CC-01`…). Tests name the ids they cover. Each skill has a `held-out/` test set written from the README alone by a reviewer who never saw the code (44 tests for sealed-count-proof, 38 for capped-cage); the tab that builds a skill doesn't edit it. CI runs them.
- `tools/check.mjs` checks two more things: that every guarantee line's hash matches its text and every test names a guarantee's current hash (so a test whose guarantee changed is flagged), and that every commit touching a `held-out/` folder carries a `Reviewed-by-spec:` line, a rename out of one and an edit made while merging included. A guarantee line or test tag in a shape it can't read is flagged, not skipped. In a git checkout, a git command that fails is reported instead of skipping the rules that need it, and on a pull_request run the merge commit GitHub makes to test the PR (never landed) is not held to the noreply and held-out rules. A copy with no `.git` says that those two rules were not checked. `tools/check-selftest.mjs` shows each of these in a temporary git repo, and CI runs it.
- capped-cage's examples after two more outside reviews: owner ids and a mark each first deposit writes name the deployment's address, so nothing planted in a first state can move anyone's money; `match` checks its pot is money it holds, refunds on "no verdict" only for a round that never started, and keeps its backstop past a goal round's longest windows; rescue waits `rescueDelay + clockSlack` in declared time. sealed-count-proof's `goal` reports `started` only for a round a real start could have made, and gives a deployment out of bounds no result at all.
- Both have a lockfile, and CI runs both, tests and mutant sweeps, on a compiler fetched at a fixed version and checked against a sha256 (`tools/ci-compact.sh`).
- **pig-chase-starter 0.2.3**: text from the feed is treated as data in the skill's words and in what the runner prints (names dropped, the rest cleaned and cut); every loop has a number for a limit; a read that says the agent was taken stops the run with exit 1 instead of idling to the end. Its limits page now says what a replay in three recorded races measured: it trails too far to finish a race. The strategy is unchanged.
- CI runs pup-patrol-starter's self-test.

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
