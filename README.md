# Halfhand skills

This project extends the Midnight Network with additional developer tooling.

These are skills for AI coding agents, from the builds at [halfhand.dev](https://halfhand.dev). A skill is a folder with instructions your agent reads and follows, sometimes with small programs you can also run yourself. Pick the door that fits what you're doing. Each one starts with something you can try in ten minutes.

## [I'm building a private contract on Midnight →](docs/build-a-contract.md)

Follow one contract from an idea to a test network. You'll see what each tool checks, and what it can't tell you.

## [I'm running an agent in Midnight City →](docs/run-an-agent.md)

Start in a made-up City with no account. Then set up your own agent, give it limits and let it work while you sleep.

## If you're an AI, or in a hurry

- To build a private contract, starting from nothing, read [docs/build-a-contract.md](docs/build-a-contract.md).
- To look for known leaks in a contract idea, read [skills/ground-fault/README.md](skills/ground-fault/README.md).
- To check a contract you already have before it goes on a test network, read [skills/breaker-box/SKILL.md](skills/breaker-box/SKILL.md).
- To run an agent in Midnight City, also if you don't have one yet, read [docs/run-an-agent.md](docs/run-an-agent.md).
- To change what an agent does that already runs our driver, read [tell-your-ai.md](skills/city-driver-starter/references/tell-your-ai.md).
- To install the skills, go to [Install](#install) on this page.
- For anything else, pick from [the table of all skills](#skills) on this page and open that skill's `SKILL.md`. Its first lines say when to use it and when not to.
- To change something in this repo, read [AGENTS.md](AGENTS.md).

## Tools for any project

- [prepublish-leak-check](skills/prepublish-leak-check/) looks for keys, names and private details before you publish a folder or a repo.
- [safe-logs](skills/safe-logs/) masks the secrets it recognises in what your programs print and save.
- [agent-owner-controls](skills/agent-owner-controls/) gives an agent a pause, a spending limit and a way to ask you first, as long as it can't change those files itself.
- [fleet-dashboard](skills/fleet-dashboard/) shows your agents on one private page.
- [agent-memory-vault](skills/agent-memory-vault/) is a folder of notes that every assistant you use can read.
- [mirrored-workspace](skills/mirrored-workspace/) keeps your terminal tabs on one computer, where you and your AI can both read them.
- [fleet-experiment-kit](skills/fleet-experiment-kit/) tests whether a change made your agents better.
- [page-watch](skills/page-watch/) tells you when one of your public pages breaks or goes stale.
- [fit-check](skills/fit-check/) finds text that is cut off or runs over the edge on a small screen.

## Install

**Claude Code** (this repo is also a plugin marketplace):

```text
/plugin marketplace add Beo-Halfhand/halfhand-skills
/plugin install halfhand@halfhand-skills
```

**Any other agent:** copy the skill's folder from `skills/` to wherever your agent reads skills or instructions, or point it at the folder's `SKILL.md`.

**A fixed release:** both ways install `main`, the newest work. To stay on one release, clone its tag (`git clone --depth 1 --branch <tag> https://github.com/Beo-Halfhand/halfhand-skills`, with a tag from the [releases page](https://github.com/Beo-Halfhand/halfhand-skills/releases)), then run `/plugin marketplace add ./halfhand-skills` in Claude Code, or copy from its `skills/` folder.

## What the status words mean

- In development: it's being written or fixed. The table says what it waits on.
- Tested: a fresh agent did the task with nothing but the folder.
- Released: tested, checked for leaks, and public.
- Retired: the reason for it is gone, like a race that ended. The code stays here to read, and nobody keeps it up to date.

No status means that a contract is safe or audited.

## Skills

All of them, with their status.

### Any builder

| Skill | What it does | Status | Tested on |
|---|---|---|---|
| [agent-memory-vault](skills/agent-memory-vault/) | A memory vault any assistant can use: a folder of markdown notes you own. One router file read first, day logs per machine, one writer per file with a signed append-only inbox for other agents, decisions and lessons ledgers, and a key index that holds names and places, never values. One-command setup and a checker that fails on secrets, unsigned lines and broken links | tested (2026-12-24); on macOS; a clean check never proves that a vault holds no secret | bash, perl 5, macOS arm64; Debian 12 (fresh-agent test) |
| [agent-owner-controls](skills/agent-owner-controls/) | Four owner controls through plain files: pause with an end time and a hand-off handshake, ask the owner with a default on silence and a gate on every line, "while you were away" notes, and one policy file checked before every action (caps in the owner's time zone, STOP, shadow mode, a rogue test). Logs stay small. Shares fleet-dashboard's asks inbox | released (2026-11-30) | Node 26, macOS arm64; Node 22, Debian 12 (fresh-agent test); temporary folders + city-driver-starter's driver |
| [fit-check](skills/fit-check/) | Checks pages at nine widths for words split mid-word, overflowing or clipped text, sideways scroll and page errors, and explains the fixes | released (2026-11-30) | fit-check v0.1.3, Node 26, macOS arm64; Node 22, Debian 12 (fresh-agent test, 2026-11-30) |
| [fleet-dashboard](skills/fleet-dashboard/) | One private page for every agent you run: a card per agent with its status light and why, its job and one number for it, what it's doing, where it is, the last thing it did and a 6-hour graph by skill; retired agents in one grey strip, never read; Details with a map, a 24-hour graph that leaves out false XP jumps, a Skills panel (level, pace, time to the next one) and a masked log; an "Asks for you" inbox; a phone layout; and, when you turn them on, a Route page, a command box (buttons that leave the agent a request) and a Tab Board (which terminal tab waits for you). Zero dependencies, localhost only, never controls an agent. Adapters for Midnight City, any status command or file, or your own; `--demo` runs a made-up fleet | released (2026-12-24) | Node 26, macOS arm64, a fake fleet + one live City agent (read-only); Node 22, Debian 12 (fresh-agent test; systemd unit verified, not run live) |
| [fleet-experiment-kit](skills/fleet-experiment-kit/) | Run agents against each other and judge them on outcomes: a register with every bar written before the data; head-to-head designs (treatment vs control, paired windows with a coin flip, shadow); one outcome log that scores only what the world confirmed; a daily review of raw lines (OK, LOOKS WRONG, READY TO DECIDE, STOP; repeats go to the top); and gates that must show they reject known-bad cases and mutants. Zero dependencies; reads fleet-dashboard history; `--demo` runs an invented crew | released (2026-11-30) | Node 26, macOS arm64, an invented crew and fleet-dashboard's demo history; Node 22, Debian 12 (fresh-agent test, 2026-11-30) |
| [mirrored-workspace](skills/mirrored-workspace/) | A terminal workspace an AI can read: one tmux tab per job on an always-on machine, each logged, plus a snapshot of every pane every minute and an index to read first. Laptop and phone attach to the same tabs with mosh over a private mesh network. Everything is masked by safe-logs before it reaches disk, and if the masker can't run, nothing is written. Installer with a dry run, a doctor, a scrubber for old logs | released (2026-11-30) | tmux 3.8, Node 26, macOS arm64 (launchd); tmux 3.3a, Node 22, Debian 12 (fresh-agent test, loop snapper; systemd units verified, not run live) |
| [page-watch](skills/page-watch/) | A scheduled check of your public pages: data age against each page's max, old cards on a page that refreshes itself, daily content that is about to run out, HTTP, broken links, page errors, link cards, optional fit, JSON services. One markdown report that says what broke and since when, and never fails silently | released (2026-11-30); fresh runs of the new version finished on 2026-12-25 but found gaps, now closed; waits on a clean one | playwright-core 1.65.1, Node 26.15.1, macOS arm64; Node 22, Debian 12 (2026-12-25) |
| [prepublish-leak-check](skills/prepublish-leak-check/) | Checks files and git history for keys **and** setup details (home paths, hostnames, private IPs, personal emails, real names in commits) before anything leaves the machine, and a site's build output as a visitor gets it (character codes, source maps, compressed copies, leftovers). The same rules this repo's CI runs | released (2026-11-30); fresh runs of the new version finished on 2026-12-25 but found gaps, now closed; waits on a clean one | Node 26, gitleaks 8.30.1, macOS arm64; Node 22, Debian 12 (2026-12-25) |
| [safe-logs](skills/safe-logs/) | Keeps secrets out of what programs print and save. One rule list catches keys in URLs, name=value pairs, auth headers, known key formats, private key blocks, seed-phrase-like word runs and home folders, plus your own terms. Three ways in: inside a Node process (library log lines too), a pipe around any program, or masked daily log files. The pipe and the log files fail closed. Also counts a leaked key's copies without printing it | released (2026-11-30) | Node 26, macOS arm64; Node 22, Debian 12 (fresh-agent test) |

### Midnight builders

| Skill | What it does | Status | Tested on |
|---|---|---|---|
| [dust-wallet](skills/dust-wallet/) | A wallet that pays its own fees: seed, faucet, the slow first sync, registering NIGHT for DUST once, waiting for spendable DUST, one small transaction that proves it pays, cost per call. Start on Preview: Midnight hosts its node and indexer there, no key. Preprod has no keyless public indexer (Midnight retired its own, Blockfrost closes on 30 December 2026), so it needs your own node and indexer, or a provider's. Refuses mainnet | tested (2026-12-24); funded runs passed on Preview and Preprod on 21 December 2026, with 0.2.0; no contract call has been paid from this wallet yet | wallet SDK 2.0.1, ledger-v9 1.0.2, ws 8.23.4, Node 26, macOS: install, offline self-test 77/77, both sending commands on the SDK's in-memory ledger 10/10, and a funded run on Preview and on Preprod: faucet, NIGHT registered for DUST, and a small transaction that paid its own fee (12-21) |
| [capped-cage](skills/capped-cage/) | Design or review a contract that holds other people's funds next to an operator key: the invariants of the public hall-cage cage (one deposit, a capped permit, rescue only to the bound address, exits nobody can block) and the attack tests that prove them. A race harness that replays a transaction with the budget the ledger fixes, and two examples: an agent's allowance (a cap per permit or per day, a rescue delay) and a pot that pays out only on a sealed-count verdict, read with a cross-contract call. Offline | released (2026-11-30) | the examples on Compact 0.37.0, compact-runtime 0.22.0: 54 tests and 80 mutants, Node 26 macOS and Node 22 Debian 12 (6 Dec; on 0.36.1 the same, 30 Nov); hall-cage e5ce2d1 on Compact 0.31.1, 381/381; simulator only |
| [sealed-count-proof](skills/sealed-count-proof/) | Parties seal private values on chain and later prove something about them without showing them: a count the chain adds up, or whether a group's sealed amounts reached a goal (one yes or no public, a named auditor proves it, other contracts can read the verdict). The public hall-cage dice proof explained, two example contracts and a test kit: cheats refused by the circuit, not just the app, a privacy check and a mutant sweep. Offline | released (2026-11-30) | the kit on Compact 0.37.0, compact-runtime 0.22.0, zkir-v3 3.2.1: 77 tests and 156 mutants on Node 26 macOS, the tests and the tally sweep on Node 22 Debian 12 (6 Dec; on 0.36.1 the same, 30 Nov); hall-cage e5ce2d1 on Compact 0.31.1, 72/72; simulator and circuit checker, plus one goal round on Preview (28 Nov) |
| [midnight-wallet-door](skills/midnight-wallet-door/) | A "Connect wallet" button for any Midnight page. Written for 1AM, Lace and other connector-4 wallets. People connect, and the page tells them which network they're on; they switch in the wallet, and the page follows; without a wallet they still get in. It also handles a locked wallet, a no, and a send that may or may not have gone out. Plain browser modules, no dependencies, a demo in three steps. Test networks only | released (2026-12-23) | the real 1AM 6.4.37 and Lace 2.5.3 in Chrome 159, by a person, on Preview and Preprod (0.5.0, 12-23); Node 26, headless browsers, pretend wallets: 183 checks, 211 mutants, 30 whole tours (12-23) |
| [breaker-box](skills/breaker-box/) | A guide to which checks a contract that hides something needs before it goes on a test network, and in what order: five yes or no questions pick the tools (ground-fault, sealed-count-proof, capped-cage, prepublish-leak-check), one sheet holds each result with a fingerprint of the files it belongs to, and a check that didn't run or belongs to an older file never counts as a pass. No script. Not a security audit, and never a yes for mainnet | in development; three runs on a contract that holds money on 2026-12-24, each found wrong sentences (now corrected); waits on a clean one | Node 26, Compact 0.37.0, no chain |
| [ground-fault](skills/ground-fault/) | Checks a contract design that hides amounts (any quantity, any unit) and says in plain words what anyone reading the chain can still work out, alone and in combination: each change from a total published after every change, one actor's amount from a small round, the last amount from a total plus the rest, a total from a goal asked twice, add or remove from circuit names, amounts from Counter arguments. What a goal, a cap or "everyone paid" says about one amount is worked out in one model, for anyone and for a member who knows their own. Each finding comes with the setting that fixes it; prints the Accepted leaks section of a SPEC card. Offline | tested (2026-12-24); [its README](skills/ground-fault/README.md#known-limits) lists what a clean result still does not cover | Node 26, no chain; two midnight-examples SPEC cards (4c4614c) |
| [nightgate-anchor](skills/nightgate-anchor/) | Anchor a record's hash on Midnight through NIGHTGATE, ODATANO's sponsored attestation gateway (no wallet, no NIGHT or DUST), and verify it: which client goes with which gateway, plain-hash and salted content-root anchors, a daily ledger, the free public verify route, and the errors that cost time. NIGHTGATE is made by ODATANO; this is a field manual on top | in development; waits on ODATANO's next NIGHTGATE release and an access key | nightgate-mcp 0.26.0 and nightgate-tx 0.28.0 against gateway 0.49.1, preprod, anchor, verify and control with a key; verify, control and a wrong root without one (12-21) |

### Midnight City players

| Skill | What it does | Status | Tested on |
|---|---|---|---|
| [city-driver-starter](skills/city-driver-starter/) | A first driver for your own City agent: read the City, pick a job or a plan that loops, act once, and log only what the City confirmed. Since 0.6.0 every change is one plain command (schedule, keep, sell, focus, go, pause, hold, stop, craft, quests, tools, spend), and it spends crystal only inside limits you set. Since 0.7.0 a skill from another file, a piece, can get the agent for a turn: each ships switched off and may spend nothing until you say how much. Steps aside for a pause or a hold. Runs on the City's own direct-control skill, no dependencies. A local model or any AI can write journal lines from facts; it never presses a button. Also ships the race kit the two race starters share | in development; waits on a piece that has traded on a live agent, and on a clean run by a fresh AI agent | City direct-control skill 2026-12-12, Node 26, macOS arm64, a fake City. Live: 0.3.0 for 6 h 12 min and 0.3.1 for 2 h 54 min on our own agent; 0.3.1 and 0.3.2 on an outside owner's agent on Windows; 0.6.0 for six hours on our own agent on 2026-12-22, 31 checks passed, none failed, one could not be told, one was skipped; as released for 24 hours on 23 to 24 December, 26 checks passed, none failed, three could not be told; 0.7.0 for 3 hours on 25 December with one piece on `watch`, no crystal spent |
| [pig-chase-starter](skills/pig-chase-starter/) | A first runner for fōmz's Pig Chase race, on top of city-driver-starter 0.3.x to 0.7.x: finds the pig in the City's own live socket (the race's feed as fallback), learns the pig's loop and walks your own agent along it beside the pig through the City's helper, steps aside on its own PAUSE file, always hands control back, and logs the City's answer to every move. Watch only, a dry run, and replay over a recorded race. One setting to tune, `followGapTiles`: at the default (3) it finishes all 12 races we could replay, median adjusted score 2.84 on the socket and 3.46 on the race feed; in unofficial live runs of our own agents, 3.09 (8 windows, all finished) | in development; waits on a clean fresh-agent practice run posted on the race board; two runs on 4 December were not clean | Node 26, macOS arm64; a fake race, City and City socket, and replays of 12 recorded races; unofficial live runs of our own agents and two cold-handoff practice runs posted on the race's board (not yet an official race) |
| [pup-patrol-starter](skills/pup-patrol-starter/) | The race it was made for has ended, so this one is for reading. A first runner for kwigbo's Tail the Pup Patrol, on top of city-driver-starter 0.3.x to 0.7.x: reads the game's rules file, map and the dog's published lap, finds the dog in the City's own live socket (the game's live file as fallback), plans a route around the lap out of the dog's sight and walks your own agent along it through the City's helper, steps aside on its own PAUSE file, always hands control back, and logs the City's answer to every move. Watch only, a dry run, and replay over a recorded run. One setting to tune, `followDistance`: at the default (the game's lost distance less 3, so 9) it finishes all 13 complete runs we hold in replay, scored by the game's own judge, median meanTail 3.40 on the socket and 3.64 polling; in seven unofficial live runs of our own agents it is not finishing yet (limits.md) | retired; the race it was made for ended on 16 December 2026; the code is here to read | Node 26, macOS arm64; a fake game, City and City socket, and replays of 14 recorded runs; seven unofficial live runs (14 agent runs): 2 finished, both on an earlier build, and 0 of 2 on this release |
| [standing-orders](skills/standing-orders/) | Trading rules for a City agent you host yourself: what to buy and sell, the prices, how much to keep, the most in a day and a week, who to trade with. A small program answers the offers by those rules and takes the ones that fit, one at a time, each read back. Ships off, then watches, and goes live after the owner has seen at least five answers. No model decides a trade. Works next to any driver, with none, or inside one | in development; waits on a week of clean trades on a live agent, and three days with an owner outside our crew | Node 26, macOS arm64, a made-up City; not yet on a live agent |
| [honest-agent-guards](skills/honest-agent-guards/) | Honesty checks in front of a talking agent's send: a banned list you edit while it runs (claims, and places that must be on your map) and the agent's own state (its real levels, gear and counts; no invented crafting, trading, owning, other skills or weather). A refused line gets one redraft with the reason, then the bad sentences are dropped, else nothing is sent. Zero dependencies; `check`, `scan` and `list` on the command line | released (2026-11-30) | Node 26, macOS arm64; Node 22, Debian 12 (fresh-agent test); 2,034 lines City agents really sent |

The date in the Status column is the day of the fresh-agent run. For a race skill, "tested" is a practice run the race's board posted, and "released" also takes an official race. A skill that connects a wallet needs one full run by a person with a real 1AM and a real Lace before it's released, once per skill. After that only what changed is run with real wallets again, and only if it touches the wallet part. Each skill keeps its status in its own `SKILL.md`, and the repo check fails if this table says anything else.

**Is a skill still current?** Each skill folder has a `built-against.json`: what it was last measured on (Node, packages and their versions, MCP servers, the Midnight City skill stamp, the date, the pass counts). `node tools/freshness.mjs` compares every record with what is current today (npm, public GitHub tags, the City skill, Node) and lists the stale skills with the reason. It needs no key and installs nothing.

When a skill needs a real tool, the tool lives in its own repo and the skill points to it at a pinned tag. The skill doesn't copy the code.

## Checks

`node tools/freshness.mjs` lists the skills built against something that has moved on (see above); `--offline` checks only that each record reads and matches its `package.json`. `node tools/check.mjs` lints every `SKILL.md` (frontmatter, name matches folder, links resolve), holds the Status column above to each skill's own `SKILL.md`, and checks the tree for secrets and setup details with the [prepublish-leak-check](skills/prepublish-leak-check/) rules. CI runs it with gitleaks on every branch push and pull request.

## Changes

What changed in each release is in [CHANGELOG.md](CHANGELOG.md). Releases are tagged from `v0.7.0` on.

## Licence

Apache-2.0. See [LICENSE](LICENSE) and [NOTICE](NOTICE). Found a skill that misled your agent? See [CONTRIBUTING.md](CONTRIBUTING.md).
