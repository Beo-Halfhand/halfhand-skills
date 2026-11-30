# Halfhand skills

Skills for AI coding agents, from the builds at [halfhand.dev](https://halfhand.dev). A skill is a folder an agent reads and follows: `SKILL.md` (when to use it, the steps, the safety rules), plus `references/` and sometimes small scripts. Each one has been run end to end before it's listed as released.

When a skill needs a real tool, the tool lives in its own repo and the skill points to it at a pinned tag. The skill doesn't copy the code.

## Skills

### Any builder

| Skill | What it does | Status | Tested on |
|---|---|---|---|
| [agent-memory-vault](skills/agent-memory-vault/) | A memory vault any assistant can use: a folder of markdown notes you own. One router file read first, day logs per machine, one writer per file with a signed append-only inbox for other agents, decisions and lessons ledgers, and a key index that holds names and places, never values. One-command setup and a checker that fails on secrets, unsigned lines and broken links | in development | bash, perl 5, macOS arm64; Debian 12 (fresh-agent test) |
| [agent-owner-controls](skills/agent-owner-controls/) | Four owner controls through plain files: pause with an end time and a hand-off handshake, ask the owner with a default on silence and a gate on every line, "while you were away" notes, and one policy file checked before every action (caps in the owner's time zone, STOP, shadow mode, a rogue test). Logs stay small. Shares fleet-dashboard's asks inbox | in development | Node 26, macOS arm64; Node 22, Debian 12 (fresh-agent test); temporary folders + city-driver-starter's driver |
| [fit-check](skills/fit-check/) | Checks pages at nine widths for words split mid-word, overflowing or clipped text, sideways scroll and page errors, and explains the fixes | tested (11-12) | fit-check v0.1.3, Node 26, macOS arm64 |
| [fleet-dashboard](skills/fleet-dashboard/) | One private page for every agent you run: a card per agent with its status light and why, its job and one number for it, what it's doing, where it is, the last thing it did and a 6-hour graph by skill; retired agents in one grey strip, never read; Details with a map, a 24-hour graph and a masked log; an "Asks for you" inbox; a phone layout. Zero dependencies, localhost only, read-only toward agents. Adapters for Midnight City, any status command or file, or your own; `--demo` runs a made-up fleet | in development | Node 26, macOS arm64, a fake fleet + one live City agent (read-only); Node 22, Debian 12 (fresh-agent test; systemd unit verified, not run live) |
| [fleet-experiment-kit](skills/fleet-experiment-kit/) | Run agents against each other and judge them on outcomes: a register with every bar written before the data; head-to-head designs (treatment vs control, paired windows with a coin flip, shadow); one outcome log that scores only what the world confirmed; a daily review of raw lines (OK, LOOKS WRONG, READY TO DECIDE, STOP; repeats go to the top); and gates that must show they reject known-bad cases and mutants. Zero dependencies; reads fleet-dashboard history; `--demo` runs an invented crew | in development | Node 26, macOS arm64, an invented crew and fleet-dashboard's demo history |
| [mirrored-workspace](skills/mirrored-workspace/) | A terminal workspace an AI can read: one tmux tab per job on an always-on machine, each logged, plus a snapshot of every pane every minute and an index to read first. Laptop and phone attach to the same tabs with mosh over a private mesh network. Everything is masked by safe-logs before it reaches disk, and if the masker can't run, nothing is written. Installer with a dry run, a doctor, a scrubber for old logs | in development | tmux 3.8, Node 26, macOS arm64 (launchd); tmux 3.3a, Node 22, Debian 12 (fresh-agent test, loop snapper; systemd units verified, not run live) |
| [page-watch](skills/page-watch/) | A scheduled check of your public pages: data age against each page's max, HTTP, broken links, page errors, link cards, optional fit, JSON services. One markdown report that says what broke and since when, and never fails silently | in development | playwright-core 1.65.1, Node 26.12.1, macOS arm64 (2026-11-29) |
| [prepublish-leak-check](skills/prepublish-leak-check/) | Checks files and git history for keys **and** setup details (home paths, hostnames, private IPs, personal emails, real names in commits) before anything leaves the machine. The same rules this repo's CI runs | in development | Node 26, gitleaks 8.30.1, macOS arm64 |
| [safe-logs](skills/safe-logs/) | Keeps secrets out of what programs print and save. One rule list catches keys in URLs, name=value pairs, auth headers, known key formats, private key blocks, seed-phrase-like word runs and home folders, plus your own terms. Three ways in: inside a Node process (library log lines too), a pipe around any program, or masked daily log files. Fails closed. Also counts a leaked key's copies without printing it | in development | Node 26, macOS arm64; Node 22, Debian 12 (fresh-agent test) |

### Midnight builders

| Skill | What it does | Status | Tested on |
|---|---|---|---|
| [dust-wallet](skills/dust-wallet/) | A wallet that pays its own fees: seed, faucet, the slow first sync, registering NIGHT for DUST once, waiting for spendable DUST, cost per call. Preprod and preview; refuses mainnet | in development | wallet SDK 2.0.0, ledger-v9 1.0.0, Node 26, Preview (Ledger 9); pins raised to 2.0.1 / 1.0.2 and ws 8.23.1, offline self-test 18/18 on Node 26.12.1 (2026-11-29); Preprod pending |
| [capped-cage](skills/capped-cage/) | Design or review a contract that holds other people's funds next to an operator key: the invariants of the public hall-cage cage (one deposit, a capped permit, rescue only to the bound address, exits nobody can block) and the attack tests that prove them. A race harness that replays a transaction with the budget the ledger fixes, and two examples: an agent's allowance (a cap per permit or per day, a rescue delay) and a pot that pays out only on a sealed-count verdict, read with a cross-contract call. Offline | in development | hall-cage e5ce2d1 on Compact 0.31.1; the harness and examples on Compact 0.36.1, compact-runtime 0.21.0, Node 22 and 26 (29 Nov); simulator only |
| [sealed-count-proof](skills/sealed-count-proof/) | Parties seal private values on chain and later prove something about them without showing them: a count the chain adds up, or whether a group's sealed amounts reached a goal (one yes or no public, a named auditor proves it, other contracts can read the verdict). The public hall-cage dice proof explained, two example contracts and a test kit: cheats refused by the circuit, not just the app, a privacy check and a mutant sweep. Offline | in development | hall-cage e5ce2d1 on Compact 0.31.1; the kit on Compact 0.36.1, compact-runtime 0.21.0, zkir-v3 3.2.1, Node 22 and 26 (29 Nov); simulator, plus one goal round on Preview (28 Nov) |
| [ground-fault](skills/ground-fault/) | Checks a contract design that hides amounts (any quantity, any unit) and says in plain words what anyone reading the chain can still work out, alone and in combination: each change from a total published after every change, one actor's amount from a small round, the last amount from a total plus the rest, a total from a goal asked twice, add or remove from circuit names, amounts from Counter arguments. Each finding comes with the setting that fixes it; prints the Accepted leaks section of a SPEC card. Offline | in development | Node 26, no chain; two midnight-examples SPEC cards (4c4614c) |
| [nightgate-anchor](skills/nightgate-anchor/) | Anchor a record's hash on Midnight through NIGHTGATE, ODATANO's sponsored attestation gateway (no wallet, no NIGHT or DUST), and verify it: the MCP server or the nightgate-tx library, plain-hash and salted content-root anchors, a daily ledger, the free public verify route, and the errors that cost time. NIGHTGATE is made by ODATANO; this is a field manual on top | in development | nightgate-mcp 0.24.1 full anchor + verify + one-char control against gateway 0.47.5 (11-26, preprod); 0.24.0 the same against 0.47.3 (11-25) |

### Midnight City players

| Skill | What it does | Status | Tested on |
|---|---|---|---|
| [city-driver-starter](skills/city-driver-starter/) | A first driver for your own City agent: read the City, pick a job, act once, step aside when you write a PAUSE file, and log only what the City confirmed. Runs on the City's own direct-control skill, no dependencies. A local model or any AI can write journal lines from facts; it never presses a button | in development | City direct-control skill 2026-11-06, Node 26, macOS arm64, a fake City (not yet a live agent) |
| [pig-chase-starter](skills/pig-chase-starter/) | A first runner for fōmz's Pig Chase race, on top of city-driver-starter 0.2.x: reads the race's public feed, sends your own agent toward the pig through the City's helper, steps aside on its own PAUSE file, always hands control back, and logs the City's answer to every move. It reads the same public snapshot every racer sees, so it's a starting point, not a race-winner: in replays of recorded races it trails too far to finish one | in development | Node 26, macOS arm64; a fake race and a fake City, and replays of three recorded races (not yet a real agent in a real race) |
| [pup-patrol-starter](skills/pup-patrol-starter/) | A first runner for kwigbo's Tail the Pup Patrol, on top of city-driver-starter 0.2.x: reads the game's rules file, map and the dog's published lap, walks your own agent along the lap behind the dog through the City's helper, steps aside on its own PAUSE file, always hands control back, and logs the City's answer to every move. It gets an agent into a run and is caught where the dog first turns round, so it's a starting point, not a winner | in development | Node 26, macOS arm64; a fake game and a fake City, and replays of eight recorded runs (not yet a real agent in a recorded run) |
| [honest-agent-guards](skills/honest-agent-guards/) | Honesty checks in front of a talking agent's send: a banned list you edit while it runs (claims, and places that must be on your map) and the agent's own state (its real levels, gear and counts; no invented crafting, trading, owning, other skills or weather). A refused line gets one redraft with the reason, then the bad sentences are dropped, else nothing is sent. Zero dependencies; `check`, `scan` and `list` on the command line | in development | Node 26, macOS arm64; Node 22, Debian 12 (fresh-agent test); 2,034 lines City agents really sent |

Status means: **in development** (being written), **tested** (a fresh agent with only the folder did the task), **released** (tested, leak-checked and public).

**Is a skill still current?** Each skill folder has a `built-against.json`: what it was last measured on (Node, packages and their versions, MCP servers, the Midnight City skill stamp, the date, the pass counts). `node tools/freshness.mjs` compares every record with what is current today (npm, public GitHub tags, the City skill, Node) and lists the stale skills with the reason. It needs no key and installs nothing.

## Install

**Claude Code** (this repo is also a plugin marketplace):

```text
/plugin marketplace add Beo-Halfhand/halfhand-skills
/plugin install halfhand@halfhand-skills
```

**Any other agent:** copy the skill's folder from `skills/` to wherever your agent reads skills or instructions, or point it at the folder's `SKILL.md`.

## Checks

`node tools/freshness.mjs` lists the skills built against something that has moved on (see above); `--offline` checks only that each record reads and matches its `package.json`. `node tools/check.mjs` lints every `SKILL.md` (frontmatter, name matches folder, links resolve) and checks the tree for secrets and setup details with the [prepublish-leak-check](skills/prepublish-leak-check/) rules. CI runs it with gitleaks on every push.

## Changes

What changed in each release is in [CHANGELOG.md](CHANGELOG.md). Releases are tagged from `v0.7.0` on.

## Licence

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). Found a skill that misled your agent? See [CONTRIBUTING.md](CONTRIBUTING.md).
