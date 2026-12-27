# Changelog

What changed in each release of the `halfhand` plugin and its skills. Versions follow the plugin version in `.claude-plugin/plugin.json`. Releases are tagged from `v0.7.0` on.

## 0.24.3 (2026-12-27)

**ground-fault 0.2.1: "nothing found" now means it looked.** Two outside reviews found that `--shield` in 0.2.0 passes contracts whose sealed amounts anybody can open, and that a SPEC card with a public total can pass. If you have a clean `--shield` result from 0.2.0, run it again, with your contract's code this time.

### Fixed

- **ground-fault: `--shield` said nothing about openings.** A sealed amount is hidden only while its opening is secret. midnight-shield's file doesn't show an opening that is fixed or public inside a helper, a loop or a struct, one that is cut down to a small number, one that is published as a hash or inside a sum, or one that is used for two amounts, also on two turns of a loop. 0.2.0 passed all of those. The new `--contract <folder>` reads the Compact code and follows every opening back to where it comes from. Without it, `--shield` is never a pass (GF-S04).
- **ground-fault: an `assert` can give an amount away, and nothing said so.** A call that breaks an `assert` never lands, so `assert(amount == price)` tells everyone the amount, and the compiler asks for no `disclose()`. The same goes for an `if` that stops the call, a vote, and a hash of the amount. That is a finding now. Limits, like `amount <= cap`, are listed in a note (GF-N14).
- **ground-fault: what couldn't be checked was a note, so the run still passed.** It is a finding now: code that midnight-shield left out, a missing import, a map made from an older text, a value nobody can name.
- **ground-fault: a SPEC card passed with a public total** when the amount came from a coin, a witness, a struct, or an argument written in its own backticks. What a card doesn't say is a finding now (GF-L19), and so is a field whose "Written by" names no circuit in the card.
- **ground-fault: a range beside a total, a goal or a cap** gave figures several times too low. The report now says that the two are not counted together (GF-L18, kind `range`), and that is no full check.
- **ground-fault: table rows in a card without their outer `|` were dropped,** and of two `--shield` files only the second was read. Rows are read; a second file is refused.
- **ground-fault: a correct seal could be stuck at "not checked" for good.** With the code it passes, and where it doesn't, you can accept it with what you checked by hand.

### Changed

- **Some cards that passed may now ask you something.** A card is a pass only when it says what each public number is. Name the field under Accepted leaks with what it holds, or describe the design in a settings file.
- **ground-fault: a card's Effect needs a row for every field it writes to** ("deposits `amount` into `pot`"), and its add and remove circuits are told apart by more words (`save`, `withdrawFunds`, `reclaim`). A Counter that goes up "by 1" is a count, whatever its name.
- **GF-N11 is gone.** What it said is now GF-S04, which fails the run. A script that looked for `shield_unchecked` keeps working.
- **ground-fault: `ids: per_action` with rounds gets a note** that one person can fill a round alone unless the contract stops it (GF-N13).
- **ground-fault's docs** answer what a new reader had to guess, and what earlier versions missed moved from the README to `references/closed-gaps.md`. There is a full SPEC card to copy in `examples/`.

## 0.24.2 (2026-12-27)

**mirrored-workspace: a tab's log now holds back a key or a word list that is only half written.** It is a net, not a promise: SKILL.md says what still gets through. And if a tab's log stays empty while a program runs in it, one setting changes that now. If you use this skill, run its `install.sh` again: it brings the new `mw` and the new masker.

### Added

- **mirrored-workspace: `MW_LOG_SCREEN=all`.** Some programs draw their screen without asking for the terminal's second one ("alternate screen"), and tmux can be told not to have one. The log of such a tab stays empty until the program ends. With this setting its rows are logged too, masked, with each snapshot round. It is off until you set it: SKILL.md says what can get through.

### Fixed

- **mirrored-workspace: half a key could get into the log.** A round that looked while a key or a word list was still being written saw only a piece, too short to be known as a secret. Now each round looks twice, two seconds apart. Only rows that stood still count, and rows that could go on have to be there in the next round too. So some rows come a round later. Half a key that stands still for longer than a round can still get in.
- **mirrored-workspace: only one snapshot round runs at a time.** A second one says so and does nothing.
- **safe-logs 0.1.2: a line of more than 64 KB without an end** is passed on in pieces. A cut could fall between `password:` and its value, and the value came through. A private key written as one such line can still be cut. If you copied `mask-pipe.mjs`, copy it again.

### Tests only

- City Driver, Pig Chase, Pup Patrol and Standing Orders: a check with a running program waits until it sees what it needs, instead of a number of seconds. No program changed.

## 0.24.1 (2026-12-26)

**Pig Chase 0.3.6: the runner knows better how old its last look at the pig is.** If you chase, copy the new `chase.mjs` over yours. Your `chase.json` works as it is.

- The race's feed now says when its server answered (`collection.serverMs`). The runner counts with that. Before, an old pig could pass as fresh when the race had stopped reading the City and your computer's clock was slow.
- When the pig comes from the race's feed, the runner aims about 4 tiles further ahead, because the reading is older than it thought. With the pig from the City's own socket it can be one tile.
- The page about the race describes today's evidence file. `replay` could read it already.
- City Driver's pages say which race runner goes with driver 0.7.x: Pig Chase 0.3.5 or later, Pup Patrol 0.3.4 or later.

## 0.24.0 (2026-12-26)

**The first page now has two doors: one if you're building a private contract on Midnight, one if you're running an agent in Midnight City.** And two checks for your own site learned what their older versions couldn't see. Page Watch 0.3.0 looks inside a page that refreshes itself. The leak check reads the folder your build made, the way a curious visitor would. Your old settings work as they are.

### Added

- `docs/build-a-contract.md`, "Build a private contract on Midnight", follows a food drive's contract from the idea to a test network. Each step says what to type, what you get and what it doesn't tell you. The first one takes ten minutes and needs no wallet.
- `docs/run-an-agent.md`, "Run an agent in Midnight City", starts in a made-up City with no account. After that come your own agent, its limits, the night and the dashboard. It says what is still in development.
- Each of the two pages has a line to paste into your own AI, and a picture of how the pieces connect.
- `docs/made-up-city/` holds a small made-up City with a farm and a terminal, so the driver has something to do on the first try.
- `AGENTS.md` is for an AI that changes something in this repo: the few rules it can't guess.
- **page-watch: old cards.** A page can be fresh as a whole while one card is from this morning. Give each card its own time, and set `"parts": true`. Page Watch names a card that is too old and still shows. `fresh.js` hides it from your visitors, and Page Watch then tells you that its source has stopped.
- **page-watch: content that runs out.** A daily puzzle, menu or reading, made ahead in batches? A "runway" counts how many days are left, and warns while there is still time to make more.
- **page-watch: a feed's own time.** A service can hold a time that must be recent, not only a word that must match.
- **page-watch: one rule for the daily run and its retry.** One full run a day, counted from an hour you choose (`report.dayStarts`). `--auto --plan` says what it would do, now or `--at` another time.
- **prepublish-leak-check: `--served` opens what a build hides.** Text written in character codes, names with an accent, source maps, compressed copies, recovery phrases in any layout, your private words in file names, leftovers such as `.bak` files or a `.git` folder, and links that lead out of the folder.
- **prepublish-leak-check: `--min-files`** stops a half-empty build. **`--allow`** names what you publish on purpose, such as your contact address, as exact text. Keys, passwords, recovery phrases and your private words can't be allowed. One exception has a price: you can allow all long hex values, such as published hashes, in a place you name, and a private key written in hex looks the same.

### Changed

- The README starts with the two doors, a short list for an AI (what you want, which file to read), the tools for any project, how to install, and what the status words mean. The table of all skills is below that, under the same heading as before.
- The descriptions of ten skills now also say when not to use them, so an agent picks the right one.

### Fixed

- **page-watch: a run by hand in the evening cost you the next morning's run.** Now it doesn't. A run that failed is done again at the next slot.
- **page-watch: the guide said 2 for an hourly schedule, which skipped every other hour.** It is 1.25.
- **page-watch: the guide now says how a problem reaches you,** and how to turn it all off.
- **prepublish-leak-check: with `--served`, a terms file inside the served folder stops the run.** Before, it was only a warning, and your list of private words would have gone online.
- **prepublish-leak-check: it could say `+ history` without having read any.** That happened in a subfolder of a repo on a machine without git, and in a folder that is no repo. The first now stops with exit 2, and the second says there was no history to read.
- **prepublish-leak-check: the guide shows how to write a name** so that `first-last.jpg` and "Last, First" are found too.

If you use `--served` in a deploy, the first run after this may stop on things it didn't see before. Read each one: `references/built-site.md` says what to do about it.

## 0.23.1 (2026-12-26)

**No skill works differently.** Some self-tests failed because of the date, the hour or a busy machine, with nothing wrong. They no longer do.

### Fixed

- The self-test of `tools/freshness.mjs` would have failed on every run from 30 December 2026, 00:00 UTC. Its made-up records had a fixed date, and by then that is more than 30 days ago.
- The self-tests of agent-memory-vault, agent-owner-controls and safe-logs could fail when they ran across midnight. The last two could also fail on a machine that is very busy.
- Fleet Dashboard's demo: the made-up agents reach level 150 in May 2027, and from then on the Route page would have shown no time left. The demo now has 500 levels. Your own agents are not affected.

### Changed

- GitHub's check of this repo no longer fails when a skill was last measured more than 30 days ago. It still fails when a record is missing or wrong. `node tools/freshness.mjs` lists the old ones, as before.

## 0.23.0 (2026-12-25)

**City Driver Starter 0.7.0: your City agent can learn one new thing at a time, and each one starts switched off.** With nothing new switched on, it does what 0.6.0 does, plus the fixes below. Your `driver.json` works as it is.

### Added

- **Pieces.** A piece is a skill in its own small file. It asks for the agent, gets it for some minutes, and gives it back. The driver keeps eating, selling and your limits to itself. A piece that crashes, hangs or breaks the rules is switched off, and the rest goes on.
- **Every piece ships off and may spend 0 crystal.** `node driver.mjs piece <name> watch` lets it say what it would do. `live` lets it act, inside the amount you set with `node driver.mjs piece <name> crystal <n>`.
- **`stocker`,** a small piece to try and to copy: it keeps salves in the bag and waits for a good price.
- **standing-orders 0.1.0, a new skill: trading by your own rules.** You set what to buy and sell, the prices, how much to keep, the most in a day and a week, and with whom. It answers the offers other agents make to yours, and takes the ones that fit. It makes no offers and doesn't haggle, and no AI decides a trade. Get it with `node driver.mjs piece standing-orders get`, or run it without this driver.
- **A piece has its own version.** `piece <name> update` brings a newer one without a new driver, and `undo` goes back.

### Fixed

- A focus or a plan block on a spot that closed gives way after 5 minutes and says why. It used to stand there for as long as you had said.
- A meal the City refused comes off the day's count after about half an hour. A shop that said no for an hour could leave the agent hungry until midnight UTC.
- A Node upgrade while the driver runs no longer stops it.

### What has really run

0.6.0 ran for 24 hours on one of our own agents, 23 to 24 December: 26 checks passed, none failed, three could not be told. 0.7.0 ran on it for 3 hours on 25 December with `stocker` on `watch`: it sent nothing for that piece and spent 0 crystal. **No piece has traded on the real City yet, and standing-orders has not run on it at all.** Every trade so far was in a made-up City. Both skills stay "in development".

### With it

- pig-chase-starter 0.3.5 and pup-patrol-starter 0.3.4 take the new driver. pup-patrol-starter stays retired.
- Self-tests of all three starters no longer fail because of the time of day or a busy computer.

## 0.22.0 (2026-12-25)

**Fleet Dashboard 0.3.0: more of what you want to know about your agents, on one page.** It works for one agent and for ten. Everything new is off until you put it in `fleet.json`, except the Skills panel and the guard. Your old `fleet.json` and your history work as they are.

### Added

- **Skills panel** on every agent's Details page: level, XP to the next one, what it gained in 6 hours, its pace, and how long the next level takes at that pace. Skills it isn't working on are folded away. The levels come from the game's own answers. For a source without levels, set `levelXp`.
- **Route page.** Write down your own stops ("mining to level 20, then smithing to 50,000 XP"), and `/route` shows how far each one is.
- **Command box.** Up to 8 buttons per agent, each with a request you wrote, such as "Mine for 30 minutes". A button leaves a file; the agent's own program reads it and may refuse. The switch starts off, each press takes two taps, and there is no button for trading, spending, giving or speaking. city-driver-starter 0.6.0 and newer read these files already. For your own agent there is a small reader to copy, `command-reader.mjs`.
- **Tab Board.** `/tabs` shows which of your terminal tabs is waiting for an answer, from tmux or from mirrored-workspace's snapshots. It tells a running shell script from a bare prompt, too. It only looks: it can't type into a tab.
- **The demo runs with 1 to 10 agents:** `node deck.mjs --demo --agents 1`.
- **Portside and the Eastern Wilderness** on the Midnight City map, with Portside's two hacker houses.

### Fixed

- **fleet-dashboard: a change of scale no longer counts as work.** When a game rescales its XP, or a counter starts again, the graph used to show one absurd bar. Now that step is left out, and the graph says what was left out and when. An agent on a `command` or `file` adapter can count anything, so a lone jump counts there until you set `xpGuard` for it; `--check` says when it is missing.
- **fleet-dashboard: three names on the map ran out of their boxes** on very small and on medium-wide screens.
- **mirrored-workspace: a full-screen program left no trace in the log** while it ran. Now its rows reach the log, masked, with every snapshot. Rows that look like a secret only together with their neighbours are left out. `MW_LOG_SCREEN=0` turns this off.
- **fleet-experiment-kit: `xk.mjs` did nothing when you started it through a linked folder.** It runs now.
- **fleet-dashboard: the service file keeps working after a Homebrew upgrade of Node.** It named a folder that the upgrade deletes. If you made yours before, make it again with `install.mjs`.
- **fleet-dashboard and mirrored-workspace: their self-tests could fail with nothing wrong,** when a run crossed a five-minute mark (fleet-dashboard) or midnight (mirrored-workspace). Neither depends on the clock now, and fleet-dashboard's no longer depends on how busy the machine is.

## 0.21.0 (2026-12-25)

**Three more skills are tested, and one is retired.** On 24 December 2026 fresh agents, each with nothing but the skill's folder, did the skill's own task. Most of those runs found something wrong in the pages. All of it is on record in each skill's `built-against.json`, the runs that weren't clean included.

| Skill | Was | Is | Why |
|---|---|---|---|
| ground-fault | in development | **tested** | the third run that day found nothing wrong |
| dust-wallet | in development | **tested** | the sixth run found nothing wrong, up to the faucet; the part with tNIGHT and tDUST was run on 21 December, with 0.2.0 |
| agent-memory-vault | in development | **tested** | the nineteenth run found nothing wrong; macOS only |
| pup-patrol-starter | in development | **retired** | the race has ended |
| breaker-box | in development | in development | three runs on a contract that holds money, none of them clean yet |
| city-driver-starter | in development | in development | waits on a 24-hour run on a live agent |
| pig-chase-starter | in development | in development | waits on a practice run a fresh agent does alone |
| nightgate-anchor | in development | in development | waits on ODATANO's next NIGHTGATE release and a key |

### Added

- **A fourth status word, `retired`.** A retired skill stays in the repo to read, isn't kept up to date, and has a note that says why. `CONTRIBUTING.md` has the rule and `tools/check.mjs` checks it. `tools/freshness.mjs` lists a retired skill and doesn't compare it.
- **"Try it, and tell us what broke."** Every skill's README ends with a link to a short issue form.
- **`CONTRIBUTING.md`: what `tested` asks for.** One clean run by a fresh agent that gets only the skill's folder. Only a test that needs a person's hands can keep a label waiting after that, and it is done once.

### Changed

- **pup-patrol-starter is retired.** The race by kwigbo has ended, so nobody can finish its test any more. The code stays to read. It finished 2 of 14 practice runs, and anybody is welcome to pick it up. If the race comes back, so does the skill.
- **breaker-box: a better guide**, with a real run in its examples, and the gaps three fresh agents found in it filled in.
- **ground-fault: what to do when a design has something the settings file has no key for** (`references/settings.md`).

### Known

- **capped-cage: anybody can hold up a payout of the `match` example** by adding one unit to the pot just before it. A breaker-box run found it. The contract hasn't been changed, and `references/match.md` says so, with a way out nobody has built yet. Don't use that example for real money.

### Fixed

- **A release gets its page again when a long test wasn't due.** 0.20.2 passed its tests and got no release page on GitHub: a skipped sweep made GitHub skip the page too. The page is made whenever the last job, `check`, has passed on the tag, and never after a failure or in a cancelled run. `tools/ci-plan.mjs --self-check` refuses a workflow that says otherwise.
- **agent-memory-vault: the checker said "clean" about a vault it hadn't read.** If the path you gave it was a link, which synced folders often are, it looked at 0 files. The same happened when the system refused to open the folder. Now it follows the link, and never says "clean" about something it couldn't open. It also finds more: a key written as `API key: …`, `x-api-key: …` or `private key: …`, 64-hex keys with `0x` in front, keys and seed phrases in JSON, in quotes or in bold, keys in UTF-16 files, more of the known key beginnings, bearer tokens in lowercase, and keys in web addresses under more names. Its last line says when it skipped a file it can't read. It is still a net and not a wall: `references/secrets.md` lists what gets through. **If you have a vault, run the new checker once.**
- **agent-memory-vault: files named `prod.env` or `wallet.dat` could get into git.** The template's `.gitignore` covers them now. In a vault you already have, add `*.env`, `*.jks` and `*wallet*.dat` to it.
- **agent-memory-vault: the notes contradicted each other in places** about who writes what. They agree now.
- **dust-wallet 0.2.2: a refused transaction now shows the ledger's own number**, such as `Custom error: 170`. The script left it out, so you couldn't look up why. When and how often it sends hasn't changed.
- **dust-wallet 0.2.2: a connection the node closes with code 1013 no longer counts as sent.** The script now looks for the transaction on the chain and warns that it may still land, as it does for any other lost answer. We haven't seen this happen.
- **dust-wallet: the pages say what a restored wallet forgets.** The seed brings back the money, but not the record of which jobs a bot already paid. They also say when a bot should stop retrying, and when it reads its settings.
- **city-driver-starter: wrong sentences in its pages.** The Windows steps downloaded one version and opened the folder of another. The pages also had it wrong which food the driver buys, and left quests and crafting out. No code changed.
- **Small wrong sentences in capped-cage, sealed-count-proof and prepublish-leak-check,** found by the breaker-box runs. The leak check's last line now counts commits with marked lines; it counted files.
- **agent-memory-vault: a secret in the name of a file or a folder** is found, and hidden in what the checker prints.
- **dust-wallet: `references/errors.md` explains about twenty more messages,** and says what an exit code does and doesn't tell a bot.

## 0.20.2 (2026-12-24)

How this repo tests itself. No skill changes.

### Changed

- **The long tests run when they are due.** Three mutant sweeps take most of CI's time; ground-fault's alone takes about an hour in 16 parts. A sweep now runs unless its newest result, on this commit or one it is built on, is a pass at most 15 days old and nothing it reads changed since. When git or GitHub can't answer, it runs. Before, every release ran every sweep at least twice, also for a change of a few words.
- **Every self-test and held-out test that CI has runs on every push,** whatever changed. Before, only the changed skills' did, and nightgate-anchor's never ran there.
- **A sweep that was not run is never counted as passed.** The last CI job and `tools/release.sh` name each one, with the reason and the run in which it last passed.
- **The full suite runs once a week** (Sundays), and by hand. It ran every night. A sweep that fails there has to pass again before the next release.

### Added

- `node tools/ci-plan.mjs` says which sweeps are due for your branch and why. `--proof <sha>` says what a commit still needs before it can be released.
- Before a sweep starts, CI deletes every file the plan says it doesn't read, so a sweep that needs one of them fails on the spot.

## 0.20.1 (2026-12-24)

### Fixed

- **pig-chase-starter: its docs contradicted each other about finishing a race.** SKILL.md said the runner "does not finish a race", and one line of the README said the same, left over from before 0.3.0. It finishes: with the default settings it finished all 11 recorded races we replayed today, and every practice run of our own agents with a released version (0.3.0 and later). It has not run in an official race. Only text changed; the code is still 0.3.4.

## 0.20.0 (2026-12-23)

**midnight-wallet-door 0.5.1 is released.** On 23 December 2026 a person took 0.5.0 through a real 1AM (6.4.37) and a real Lace (2.5.3), on Preview and Preprod: a no, a yes, a switch and a lock in each. "In development" comes off. Nothing in how the door talks to a wallet has changed since that run.

### Added

- **When a skill that connects a wallet counts as released.** The README's status words now say it: one full run by a person with a real 1AM and a real Lace, once per skill. After that only what changed is run with real wallets again, and only if it touches the wallet part.

- **midnight-wallet-door, `costs` in the example that sends:** set it to `true` when a second send costs people something. Then a browser that can't keep that send's note sends nothing.

### Changed

- **midnight-wallet-door: the checklist is now a short tour** (`references/wallet-checklist.md`). 17 steps, about ten minutes, one wallet at a time. Every step names the network and says where you should be. The odd cases moved to a second part, marked optional. It also says how to lock Lace, which has no lock button that we found: Settings, "Modify app lockout time", 1 minute.
- **midnight-wallet-door says tNIGHT** for what people hold on a test network. One sentence in `door/door-words.js` changed for it (`mainnetSub`, what a wallet on mainnet is told). A second lost its end: "It didn't say what it holds. We'll ask again." wasn't true for 1AM (`cantSee`). Two more now stay true: `notReady` says to answer the question on the page first, and `notFinished` speaks of the past. If you copied `door/`, those four, one line of looks, a comment and the version number are the only differences there.

### Fixed

- **midnight-wallet-door, the example that sends and the guide's `deposit()`: a press is for the wallet and the network it was made on.** With a slow wallet, somebody could press, let go of it, connect another one, and that one was asked, on another network if they had changed that too. Nothing went out without a yes in the wallet, but it wasn't what they had pressed for. Now nothing is asked, and the page says to press again. This was in 0.5.0. **If your page copied either one, take this over.**
- **midnight-wallet-door, the guide's `deposit()`: a warning another tab took away comes back.** Somebody pressed "I've looked" in a second tab while the wallet was still asking, and the send then ended without a clear answer: no note was left, and the next press sent again. This was in 0.5.0. **If your page copied `deposit()`, take this over.**
- **midnight-wallet-door, the example that sends:** after a yes from a wallet that then stops answering or locks, the page no longer says on which network it landed, because it couldn't check. A warning that only one tab knew is written down as soon as there is room.
- **midnight-wallet-door, the example that sends:** "1AM is locked. Nothing was sent." stayed on the page after "Stop using 1AM", until another wallet connected. It goes now, for a locked Lace too. If your page copied `example/sends.js`, take over the listener under `walletDoor(…)` and the second argument of `show(g.text, g.code)`; `references/wire-it-in.md`, part 3, says why.
- **midnight-wallet-door, the example that sends and the guide's `deposit()`: the right wallet is named.** Somebody lets go of 1AM while it is still asking, connects Lace, and then answers in 1AM: the page said Lace gave that answer, and sent them to look in Lace. They would find nothing there, and might send again. Both now remember which wallet was asked, on which network, and look at that one after the send. **If your page copied either one, take this over.**
- **midnight-wallet-door, the example that sends and the guide's `deposit()`: a double click sends once,** also when the wallet answers within milliseconds, and a held Enter key sends once (one line for your own button: `references/wire-it-in.md`, part 3). A wallet that opens a window for each send would have asked a second time.
- **midnight-wallet-door, the guide:** it told pages with old, mixed storage to delete it. Not for receipts any more: what people can't get again stays, shown as "from Preview or Preprod". The code to copy also looks at the wallet again right after a send, and stops waiting after five minutes.
- **midnight-wallet-door, a send and a change of network at the same time:** an answer that came while the page was leaving was wiped before anybody could read it, so a send could land and nobody was told. The example now takes that line along, through `beforeLeave`, and also the one about a send that may still be out. **If your page copied `example/sends.js`, take this over.** `references/mid-switch.md` said the next page would read it from storage; it can't, because it is on the other network. The example also asks people to refuse a question their wallet still has open before they send again.
- **midnight-wallet-door, the guides:** every sentence was checked against the code, and 19 were corrected. The ones that matter: a locked 1AM still gives its balances; on a dark page set `--mn-on-accent`; give the door the same `inFlight()` your page uses; keep `door.api` for one send, no longer.
- **midnight-wallet-door, the `bare` look:** no empty square any more before a wallet is chosen.
- **midnight-wallet-door, the example that sends:** a yes that comes after the five-minute limit now shows in the count, and a line about a pebble that was sent stays when a wallet locks and unlocks.

### Measured

- **midnight-wallet-door**, 2026-12-23. With real wallets, by a person, version 0.5.0: 1AM 6.4.37 and Lace 2.5.3 in Chrome 159.0.8154.110, macOS 27.2.1. With pretend wallets, version 0.5.1, Node 26.15.1, macOS arm64: self-test 133, mutants 211 of 211, 183 checks and 30 whole tours in headless Chromium, 185 in WebKit. A fresh agent with only the folder put it on a page that sends and found nothing wrong; a few lines of the sending code changed after that, each with a test. An outside review of the sending code has no High or Medium finding left.
- **Not run with a real wallet:** closing 1AM's window without answering, "Stay on …", another account, a reload, 1AM's side panel, taking the page off Lace's list, two tabs, a phone.

## 0.19.0 (2026-12-23)

**ground-fault 0.2.0.** Everything a goal, a cap, a total or "everyone paid" says about the range of one hidden amount now comes from one model, checked in the self-test against a brute force that plays small designs out. An exact amount is a LEAK when it is likely and NARROWS when it is rare, by the line GF-L17 already drew for totals. It closes what five outside reviews found (the three gaps the 0.1.0 README listed, and what four reviews of 0.2.0 found before it shipped). A design that passed 0.1.0 can fail 0.2.0: that is the point of the release. ground-fault stays in development.

### Changed

- **ground-fault: LEAK or NARROWS goes by the chance before any call** (GF-49). The brute force (`scripts/oracle.mjs`) now reports two figures: the chance before any call (`odds0`), which decides LEAK or NARROWS, and the chance given what was seen. **Cases that need a rare earlier answer or total first are now NARROWS**: a goal or cap after every change next to a round-end total at amounts.max 99 (GF-44), a "not met" checked against a later total (GF-53, GF-57). The text still says they are certain when they happen.
- **ground-fault: chains are named, never silent** (GF-58). When a rare earlier answer leaves the running total at one value inside a round and a later answer then pins what came after, GF-L13 reports it (new kinds `chain` and `member_chain`) whenever it is likely once the total is known.
- **ground-fault: every answer in the round counts** (GF-59). Known amounts added one at a time after a hidden amount, each followed by an answer, a paid "no" and the round-end total can each leave it one value; the chance counts all of them (a goal of max + 1 with two revealed amounts: 2 in 101, a LEAK; it was 1 in 101).
- **ground-fault: the hidden sum over many rounds** (GF-60). New kinds GF-L13 `sum` and `member_sum`: a goal or cap answered after every change can be walked up to 1 at a time over as many rounds as it takes, which gives the hidden amounts' sum exactly. Only hidden amounts under the goal, or up to the cap, are found that way: a LEAK when one hidden holder is all that is hidden from the observer and that is likely (1 in 100), NARROWS otherwise.
- **ground-fault: "everyone paid"** (GF-42, GF-61). With `per_slot` each slot's "not paid" is its actor's 0: a LEAK when that is likely for at least one hidden holder (it was NARROWS). A yes puts 1 under every actor of the round, so a cap the payers can't be under no longer gives a LEAK that can't happen. A "no" that is about one actor in rounds of 3 or more says why (the change at which a goal turns showed the others paid) and gets a fix that fits.
- **ground-fault: SPEC cards** (GF-34). A `Maybe<Uint<…>>` argument is a number argument, and a `Vector<n, Uint<…>>` field written from a number is reported like a List or Set of them (GF-L07); so are a List, Set or Vector of `Maybe<Uint<…>>`, and a running total of `Maybe<Uint<…>>` (GF-L01).
- **ground-fault: the hidden amounts of a round, counted together** (GF-63). Every way they can fall (as many amounts as the ways allow), with the known amounts placed anywhere among them, is tried against the goal's and the cap's answers, "everyone paid" and the round's total; for each hidden amount the share of ways that leave that one at one value is counted, and the largest is the figure (the brute force's `odds0`). New kinds GF-L13 `round` and `member_round` carry it when no one-amount finding does. Where there are too many ways to try, a bound that can only be high decides, and the finding says the figure is a bound. Three-payer designs at amounts 6 to 25 that printed NARROWS where the brute force finds a LEAK now print LEAK, and so do a round of four hidden payers that three were counted for (1.37%: it said 0.85%) and two rounds with nothing published at a round's end, now one run from the start (1.98%: it said 0.94%); the review's region is in the self-test. **Rounds of several hidden amounts at amounts up to a few hundred, with a goal or cap after every change, can now get a LEAK from the bound** where 0.2.0's drafts said NARROWS.
- **ground-fault: the start of a window after an earlier answer** (GF-57). The earlier amounts it needs at an extreme are counted round by round, so a ceiling that needs two earlier amounts at 0 is 1 in 1,000 at amounts.max 9, NARROWS (it said 1.00%, a LEAK).
- **ground-fault: what was not counted is said** (GF-64, new finding GF-L18, a LIMIT with kinds `run`, `after_total`, `known_rounds` and `two_answers`). When rounds have too many ways to count and a bound can't rule a LEAK out, or known holders can fill rounds alone and wait for an answer to turn, the run fails until that is accepted, and the last line says NOT A FULL CHECK, accepted or not. It was silent before. A design that reached exit 0 can need one more acceptance.
- **ground-fault: three faults an outside review found** (GF-59, GF-63, GF-L09 `floor`). A missed LEAK with one hidden amount beside several known ones, a goal and a cap (0.83% for 1.65%); a missed LEAK in a round after a round-end total with "everyone paid" and three hidden amounts (0.96% for 1.12%); a false LEAK from "everyone paid: no" after a goal turns (1.5% for 0.12%).
- **ground-fault: a second outside review**, of everything changed after the first: a missed LEAK with one hidden amount beside 3 or more known ones, a goal and a cap, with removes (0.9966% for 1.33%), and half the figure for a yes/no per slot beside known amounts of 0 (0.66% for 1.32%). Both are fixed. A goal and a cap together are searched, not counted, so where a LEAK can't be ruled out the report now says so (GF-L18, kind `two_answers`). Known amounts that take turns between a goal and a cap close together are tried too, which can double the figure. One hidden holder beside a low goal or cap answered all the time and a second answer at the close is said too (kind `known_rounds`: a cap of 4 and a goal of 11,000, amounts to 550: 6 in 551).
- **ground-fault: a NARROWS that counted several values** shows the counted figure and says how many values (GF-59).
- **ground-fault: a note when a design has `in_range` and "everyone paid"** (GF-62, GF-N09): the two are checked each on its own.
- **ground-fault self-test**: the brute force is compared on the chance before any call and on chains; it plays "everyone paid" in every round, and an add and a remove call apart; designs at amounts around 100 are added. The two gaps that remain (paid over several rounds; a ceiling from calls apart) are pinned as tests.
- **ground-fault: one bounds model** (`scripts/bounds.mjs`). Between any two moments at which an observer knows something about the running total (the start, an answer, a published total), over any number of rounds, it works out the range left for one hidden amount, for anyone reading the chain and for a member who knows their own amounts. It replaces the separate arithmetic GF-L13 had, and feeds GF-L09 and GF-L04. `scripts/oracle.mjs` plays small designs out (up to three rounds, every order of calls, every amount) and the self-test holds the model to it: the same floors and ceilings, every exact amount seen, none called likely that isn't.
- **ground-fault: LEAK by likelihood** (GF-49). For goals, caps and "everyone paid", one value left is a LEAK when it happens 1 time in 100 or more before any call with the hidden amounts spread evenly, NARROWS when it is rarer. With k hidden amounts behind the answer that is 1 in (amounts.max + 1)^k. **Findings that 0.1.0 called a LEAK at large amounts are now NARROWS** (a goal of 3 × max in rounds of 3 is a LEAK up to amounts.max 3, NARROWS from 4), and the text gives the figure and says it is certain when it happens. GF-33 and GF-37 are reworded for this.
- **ground-fault: a goal and a cap that pin the total are merged with a total, not skipped** (GF-40), and a goal set above the cap is a pair too: "not met" and "over the cap" pin the total the same way (GF-23, GF-28). The 0.1.0 README example now fails with GF-L01.
- **ground-fault: GF-L13 with revealed amounts** (GF-41). The finding names the revealed sum at which the answer says most, and counts the hidden amounts alone.
- **ground-fault: "everyone paid" is a bound** (GF-42, GF-52). New kind GF-L09 `floor`: a yes says every amount behind it is 1 or more; a no about the one hidden actor who could have put in 0 says that actor did. It is joined with a goal or cap answered in the same round. **A design that publishes "everyone paid" now needs an acceptance for it**; the savings-circle example has one.
- **ground-fault: what a member can tell from a goal or cap** (GF-43). New kinds GF-L13 `member_floor` and `member_ceiling`. A member's own amounts over every round count as known, so nearly every goal or cap gets a `member_ceiling` at NARROWS; the savings-circle example accepts it.
- **ground-fault: several rounds** (GF-50). A goal that takes more than one round of holders to reach is checked: met as early as it can be means every amount so far was near the most.
- **ground-fault: removes by the holders themselves** (GF-51). A net change is then 0 to max, not −max to max, for goals, caps and totals.
- **ground-fault: facts answered after every change, and answers compared with each other** (GF-44, GF-45, GF-53, GF-55, GF-57). One change stands behind the first answer; an answer is checked against an earlier answer and against a total published before or after it; a fact answered more than once (`asks` above 1) is checked as if an answer could come after any change.
- **ground-fault: a goal or cap without its value is a DESIGN finding** (GF-36), whatever the rounds are; it used to pass with a note when 3 or more hidden actors stood behind every answer. `examples/warehouse-counts.json` now shows 5 findings, not 4, and the fixed example gives its cap a value.
- **ground-fault: `in_range` takes its bounds** (GF-38): optional `low` and `high`. With them an answer that leaves one value is found and judged by how likely it is; without them the finding is a LEAK up to amounts.max 2 (it was 1). Every hidden holder gets an answer, so the chance is taken for at least one of them.
- **ground-fault: GF-L17 is for a total the design publishes.** A goal and a cap that pin the total no longer get it (their answers are GF-L13's), and with removes that can take a net change below zero the figure is 2 in (2 × max + 1)^k.
- **ground-fault: a goal equal to amounts.max** now gets its ceiling (GF-19's text says so): "not met" leaves each amount under the max. 0.1.0 missed it by one.
- **ground-fault: no finding about hidden amounts when there are none** (GF-46): amounts stored in public, or every holder revealed.
- **ground-fault self-test**: 917 checks, up from 353 in 0.1.1; the large designs run first, each in its own process on a clock, so a hang fails the run. Mutant sweep: 527 planted bugs, up from 137. The last full sweep, of 473 of them on 2026-12-23: 466 caught, 7 listed as changing nothing, 0 survived. After it `--shield` and the SPEC-card reader changed: the 54 new ones and every older one for those two parts were run again, all caught. The one before it (445 of them, at 3e4b6a1) ended with 6 survivors and 1 without a verdict: one survivor was a hole in the checker (fixed), four were gaps in the tests (each has a test now), one changed nothing (replaced), and the last is caught when it gets the time. A run stops at its first failing check; one that times out, or a planted bug that isn't valid JavaScript, is not counted as caught; and a bug no test can tell apart is listed with its reason (EQUIVALENT), never dropped silently. CI now runs the sweep in 16 parts. Held-out: 2,569 checks in 18 files, up from 925 in 10, all written from the docs alone.
- **ground-fault: every finding can be accepted.** A chain names its fact (`about`), like GF-L13's other kinds, so a design with a chain can reach exit 0 (GF-16).

- **ground-fault: the README says how to read a result** (the four severities, the exit codes, why exit 0 alone is not a pass, what an accepted LEAK means), how to choose the unit, and what the tool can't be told (exactly one round, a goal that starts over each round). From a fresh-agent run of 0.2.0.

### Fixed

- **ground-fault: `--shield` was silent about private values written in the clear** (GF-65, GF-66). Every version up to 0.1.1 has this. midnight-shield 0.6.1 lists a value that went through `disclose()` once, at that line, without a field name, and ground-fault read only the entries that name a field: five small contracts that each put a private value on the ledger gave no finding. Each argument or witness midnight-shield lists as going public is now reported by file, input and circuits (new finding GF-S03): in the clear, as a hash, as a yes/no, in a commitment it marks as weak, or by an imported helper. Accept the ones that are meant to be public. Places it can't tell get a note (GF-N11), the files covered are listed (GF-N12: give it every file you import), and the report's last line says so too (in the JSON: `shield_unchecked`). What the constructor discloses is a note (GF-N10). Tested with midnight-shield's own output for contracts that compile (`scripts/shield/`); up to now it was tested with hand-made files only. An entry in its file that isn't an object now exits 2.
  **If you use 0.1.1:** a clean `--shield` result there says nothing about values that go through `disclose()`, so don't rely on it. Update to 0.2.0, give midnight-shield your contract and every file it imports, run its own checks and then `--shield` again; or go by hand through every `disclose()` and the opening of every commitment, imported files included.
- **ground-fault: a SPEC card with other columns than the format's** (Args second, or called "Takes") was read by place all the same, so a number argument could pass in silence. It is now refused with exit 2 (GF-67).
- **ground-fault: a SPEC card's map, list or set of `Field`s** written from a number argument is still a LEAK, but the finding now says it can be a commitment (`transientCommit` gives a `Field`) and how to say so; it used to say anyone can read the amounts.
- **ground-fault**: a `.json` design file that holds a JSON string was read as a SPEC card; it now exits 2 (GF-47). A design whose sums would stop being exact (holders.max × amounts.max, a goal or a cap above 2^50) exits 2 (GF-48).
- **ground-fault**: a name, unit or acceptance reason with a line break could add a line to the report; values are now printed on one line. The same finding accepted twice exits 2, and so does a settings file with a key written twice in one object (GF-54).
- **ground-fault**: a SPEC-card heading followed by very many spaces took over a minute to read.
- **ground-fault**: a design with tens of thousands of revealed amounts, or amounts to a billion, crashed (exit 2) or took minutes; it takes under a second.
- **ground-fault**: percentages are printed one way in every finding (GF-L05 and GF-L17 rounded on their own); a chain over more than one round no longer says "of a round", and a likely start is no longer called rare.
- **ground-fault**: "fails the run until the value is given" (GF-31, GF-36) now says what the tool does: a DESIGN finding, which can be accepted at `design` like any other.
- **ground-fault**: with removes, a note says that only one round is checked for goals and caps (GF-N08).
- **ground-fault**: a window after a round-end total took that total as 1 in (amounts.max + 1) before any call; it now needs the earlier round's sum at that one value (four payers, a goal of 4 at amounts.max 9: 0.32%, NARROWS; it said "about 1.00%", a LEAK).
- **ground-fault**: with nothing published about a round's sum, "everyone paid" per slot was judged by a bound (1.00% at amounts.max 298); it keeps its own figure (0.99999%, NARROWS). One hidden actor beside revealed ones with "everyone paid" and a round-end total is GF-L03's; GF-L09 `floor` no longer says the amount is "exactly 1".
- **ground-fault**: a round of seven or more small amounts (votes) is counted, not left to the bound; a round finding with no total published is about the goal or cap, not `total`.
- **ground-fault**: a goal or cap answered once, even one that could never turn, stopped a run of rounds from being counted and took a LEAK away (2.92% over two rounds, NARROWS); it is counted with the run, at the close.
- **ground-fault**: one hidden amount was counted with every known amount in the round, never fewer, so a LEAK was missed where revealed holders can sit the round out (1 hidden, 1 revealed, rounds of 1, a cap of 1 and "everyone paid" once: 2 in 151).
- **ground-fault**: in a round after a round-end total the figure took the likeliest amount at each starting total instead of one amount over all of them, and could call a LEAK that isn't (1.00% for 0.57%).
- **ground-fault**: a goal or cap answered at round ends stopped a run of rounds from being counted (3.37% over two rounds, NARROWS); the run goes on across it, and each answer counts at the end of its round. A run whose rounds hold fewer hidden amounts than one round could is counted too.
- **ground-fault**: with removes, the hidden net changes of a round were not counted together (up to 2.55%, NARROWS), and a window after an earlier answer started at 1 in span (1.2%, a LEAK, for 0.27%). Both are the brute force's figures now.
- **ground-fault**: a round after a round-end total was counted from one earlier round; it is counted over any number of them (three payers to 8, a goal of 55: 1.27% in the fifth round; it said 0.27%).
- **ground-fault**: in a round after a round-end total with more placements of the known amounts than can be tried, the start was taken as 1 in (amounts.max + 1): 2 hidden and 1 known amount to 50, a goal of 110, is 1.64% and said 0.08%. The likeliest placements are now counted at every start.
- **ground-fault**: runs with five or more hidden amounts were counted up to a million ways, now up to 30 million (4 payers to 6: 2.75%; 3 payers to 10: 1.36%; both NARROWS before). The README says from what size a run is not counted.
- **ground-fault**: a window's start could use more known amounts, or more rounds, than there are before it, and two answers that need different totals before them were both given the likelier one; each could call a LEAK that isn't (1.6% for 0.39% over two rounds).
- **ground-fault**: the bound for rounds not counted in full was taken for the largest such round, not the smallest (GF-63 says it is never low).
- **ground-fault**: designs with many hidden holders (a vote of 100,000, or 868 holders with a goal asked three times) took 20 seconds to minutes; the review's now take about a second or less.
- **ground-fault**: with more revealed holders than an amount has values, one hidden amount was counted with too few of the known ones, and a LEAK could be missed without a word. A goal that takes hundreds of known amounts to come near said 0.66% for 100% (600 revealed, amounts to 150, a goal of 50,000, with removes); a goal and a cap far apart said 0.66% for 1.32% (300 revealed, a cap of 0, a goal of 30,000 at the round's end).
- **ground-fault**: "everyone paid" beside a goal, with more known payers than an amount has values, left out known amounts the round needs and could call a LEAK that isn't (1.32% for 0.66%).
- **ground-fault**: two Fix lines offered a bigger round where it can't help: with no more hidden holders to put behind an answer, and for a LEAK that several answers give together. No Fix line tells you to answer a goal or cap once when it already is.
- **ground-fault**: findings said "exactly 1 units"; one of the default unit is now "1 unit".
- **ground-fault**: GF-L02's text named a round larger than the number of holders; GF-L14's text said "a total" in a design with only a goal.

### Not released, and why

- **ground-fault**: in development. A fresh agent with only the public folder did its tasks on 2026-12-23 with a draft of 0.2.0, and what it stumbled on is fixed. Still open and listed in its README: one value left by a floor from one moment and a ceiling from another is reported as two bounds; with removes only one round is checked, and an add and a remove call apart can lower a ceiling unreported; "everyone paid" is not joined over several rounds for a floor or a ceiling; a run of rounds with more than 30 million ways is not counted, and a LEAK can be there (3 payers to 15, a goal of 44 and the total at the close: 4.5% for a member); the report now says so; rounds made of known amounts alone are left out of the count, so an amount found by walking the total up while other holders are hidden can print NARROWS (said too); above what can be counted in one round a bound can call a LEAK the count would not, now with removes too; and `--shield` checks timing only for totals and counts.

## 0.18.0 (2026-12-23)

**midnight-wallet-door 0.5.0** (in development) is new: a "Connect wallet" button for any page on Midnight. People connect, and the page tells them which network they're on. They switch in the wallet, and the page follows. Without a wallet they still get in.

### Added

- **midnight-wallet-door 0.5.0:** plain browser modules with no dependencies. Written for 1AM, Lace and other connector-4 wallets. One press connects one wherever it is, and the page asks "Your 1AM is on Preprod. Use Preprod?" when it was showing the other network. It notices a switched network or account within seconds and never opens a wallet window by itself. A demo shows it in three steps, with your own wallet or with pretend ones.
- **What else it handles:** a locked wallet, a no, a wallet that never answers, a send that may or may not have gone out, and leaving with something unfinished. `references/wallet-checklist.md` walks a builder through all of it with real wallets.

### Measured

- **midnight-wallet-door**, 2026-12-23, Node 26.15.1, macOS arm64: self-test 128, mutants 176 of 176, 107 checks and 30 whole tours in headless Chromium, all with pretend wallets. A person ran 0.4.0 with the real 1AM on 2026-12-22, and connected the real Lace on 0.5.0 on 2026-12-23; neither wallet's version was written down. The pretend ones are written from the code of 1AM 6.4.37 and Lace 2.5.3.

### Not released, and why

- midnight-wallet-door stays in development: it waits on a recorded run of this version through the whole checklist with the real 1AM and the real Lace, with their version numbers. A locked wallet has not been recorded with a real one. Test networks only.

## 0.17.1 (2026-12-23)

**agent-owner-controls: spending limits that hold when two spends happen at the same moment.** Until now, two programs that spent at the same moment could both pass your limit, and a payment right before a crash could be left out of the count. If your agent uses `createLimits`, stop every program that uses it, update this skill, start them again, and compare what your agent really spent with what you allowed.

No other script changes, and no skill changes status. No contract, kit or pinned package changed.

### Fixed

- **agent-owner-controls: the spend is counted before it happens.** `check()` with an amount now writes the spend down and only then says yes. In 0.17.0 and before, it was written down by `record()`, after the payment. In our test on the released code, eight programs that paid 10 each time on a limit of 100 paid 210, and 120 of it was counted. The way you call it stays the same: `check()`, pay, `record()`.
- **An approval is used once.** `closeAsk()` gives its record to one caller only, and `null` to anyone after that. The example in `SKILL.md` acted first and closed the ask afterwards, so an approved payment that took longer than the loop could be sent twice. If you copied that loop, change it: close, then act. An answer that is older than the ask no longer counts, and an id can't be used again after a crash halfway through closing.
- **A broken count refuses.** A `spent.json` that could not be read used to mean "nothing spent yet".
- **A clock that jumps ahead and back** no longer empties the count. Spends are kept per date, and today is everything dated today or later.
- **fleet-dashboard and nightgate-anchor: the same order in two texts.** `references/asks.md` said "act, then tidy up", and `references/library.md` guarded a deploy with a file written after it. Both now say to write first.

### Changed

- **`check()` with an amount counts.** To ask without spending, use the new `look()`. If your payment surely never went out, use the new `giveBack(id)`. An error or a lost reply stays counted.
- **Pass the id:** `record(amount, c.id)`. Without it, `record()` finds an earlier `check()` of exactly that amount in the same program. If the real price was another one, or another program records it, the spend is counted twice.
- **The count is in the folder `spent/`,** one file for each change. `spent.json` is a copy to read, and your count so far is taken over. Programs in another language that write `spent.json` themselves: see "Spending from another language" in `references/protocol.md`.
- **Stop the old programs first, and keep `spent.json`.** The steps are under "Updating" in `references/limits.md`. While a program with the old version runs next to a new one, some of its spends can be missing from the count.
- **New commands for programs in another language:** `controls.mjs spend`, `record` and `giveback`. They count the same way as the library.
- `check()` can now wait, 5 seconds at most, when other programs change the count at the same moment. Nothing else in your program runs in that time.
- An amount must be a number, a text with a number, or an object from a decimal library. `true`, `""` and lists are refused, and `record()` throws on them. So is an amount too small to add exactly to a very big total.
- `unfreeze` must run as the user the agent runs as. For another user it stops and says so. Editing or deleting `spent.json` no longer resets the count: see `references/limits.md`.
- `controls.mjs status` lists the spends with no answer yet, and `doctor` warns about old ones. It also tests whether a count can be read and saved.

### Known limits

- Rates (`rate`, `perMinute`) are still counted per program. Two programs each get the whole rate.
- The count goes by the computer's clock. If it is behind when the agent spends, the day starts again once it is right.
- The count is for one computer and a normal local disk with hard links. On another disk (exFAT, some network disks) every spend is refused. Two folders for one agent are two counts.
- An agent that can write its own folder can still change its own limit. For real money, see "Enforced outside the agent" in `references/limits.md`.

### Measured

- **agent-owner-controls**, 2026-12-23, Node 26.15.1, macOS arm64: `selftest.mjs` 121 checks, unchanged, and the new `limits.selftest.mjs` 105. It kills a program before and after every file step, puts one to sleep at every step while others go on, and uses a slow disk and 60 programs with two of three killed.

## 0.17.0 (2026-12-23)

**city-driver-starter 0.6.0**: your Midnight City agent, run with plain commands. One line changes one thing: the plan, what to keep, what to sell, "do this now", a pause, crafting, quests, tools, and how much crystal it may spend. Every answer ends with `done:` or `not done:` and what to type. A 0.5.x `driver.json` works as it is. To update: stop the driver, `node driver.mjs update`, start it again. To go back: `node driver.mjs update --undo`.

**pig-chase-starter 0.3.4** and **pup-patrol-starter 0.3.3** take the new driver. Copy `race-kit.mjs` and `driver.mjs` again, both from this release: with the old kit, a runner that waits longer than about 5 minutes loses its agent.

**dust-wallet 0.2.0** still works on Preprod after Blockfrost closes, proves the wallet pays with one small transaction, corrects a wrong statement about fees, and gets what a MIDSKILLS community listing asks for. It stays in development.

### Added

- **city-driver-starter: commands for the plan.** `schedule farming 40 hacking 20`, `block`, `blocks`, `keep 20 fish`, `sell`, `run-hours`; and to look: `status`, `prices`, `places`, `holds`, `help`. Each one checks what you typed and keeps your old settings in `backups/`.
- **city-driver-starter: do it now, then back to the plan.** `focus hacking 30`, `go central 10`, `sell-now`, `back`, `pause 60`, `resume`, and holds with a name for a race or another program.
- **city-driver-starter: crafting, quests and tools.** `craft saw_planks 5` or a craft block in the plan; `quests`, `quests hand-in`, `quests auto`; `tools on iron_pickaxe`. It never uses up what you keep, buys only a tool you named, and with `auto` never hands in a quest that costs crystal.
- **city-driver-starter: limits on spending.** `spend day 50`, `spend food 10`, `spend floor 100`, `spend meal 200`. The counts are written down before anything is sent. What the City says no to counts too, because it can still go through later. When the counts can't be read, the day counts as used up.
- **city-driver-starter: `stop`** from any window, and one line on the screen at the start and at the end.
- **breaker-box** (in development): a guide, with no script, to which checks a contract that hides something needs before it goes on a test network, in what order, and what doesn't count as a pass.

### Changed

- **dust-wallet: a fee correction.** The skill said the 0.3 DUST the wallet adds to each fee is "booked, not burned". It is spent: a DUST spend has no refund. The cost page now splits a fee into what the ledger requires, the price margin and what the wallet adds, with figures from the chain, and plans on 0.8 DUST a call (was 0.3). `DUST_FEE_OVERHEAD` makes the added part smaller. "Measure your own" uses `estimateTransactionFee`; `calculateTransactionFee`, which it named before, leaves out the wallet's own payment.
- **dust-wallet: Preprod after 30 December.** Blockfrost is no longer the way in: your own node and indexer, or a provider that serves both. Demeter is described from its own page, with its limits, and marked as not tried by us.
- **dust-wallet: `ws` 8.23.4** (was 8.23.1), for two remote denial-of-service fixes (GHSA-8862-65x6-997w, GHSA-25qv-j4h4-x525). The other pins are still current.
- **dust-wallet: `fee-test`,** a dry run by default: 1 tNIGHT to the wallet's own address, sent once per wallet with `--send`, with the DUST it spent.
- **dust-wallet: `sim-test.mjs`** runs the registration and the fee test on the wallet SDK's in-memory ledger, with no network and no funds.
- **dust-wallet: a shorter first sync on Preprod** (the DUST side starts at the ledger 9 upgrade), and one that goes on where it stopped: it is saved every 3 minutes.
- **dust-wallet: no second send after a crash.** A note on disk names a sent transaction until the chain has answered, and `--send` refuses while it may still land. Only an answer that clearly turns the transaction away counts as "nothing spent"; any other error counts as sent. A wallet folder belongs to one network, so a proof from Preview can't pass for one on Preprod. A node that doesn't answer no longer hangs the script.
- **dust-wallet: keys in host names are masked** (Demeter puts its key there), as are the exact keys in your endpoint URLs, in crashes too; a saved state is refused on another provider's indexer, and an unknown option is an error, not a dry run.
- **dust-wallet: new sections** in SKILL.md: Troubleshooting, Tested with, Network calls and what it runs (the in-process prover's downloads from `srs.midnight.network` were not named before), Related skills, and a version number.

- **capped-cage, sealed-count-proof, dust-wallet, nightgate-anchor, prepublish-leak-check: two README parts.** "Where it plugs in" says what each takes in, hands on and doesn't cover. "If your AI works with it" says what the settings change, how to tell a better result from a worse one, and what must never be loosened to get a pass. Docs only.

### Fixed

- **city-driver-starter: it no longer loses the agent while it waits.** The City's lease lasts about 5 minutes and reading does not renew it. 0.5.x lost its agent when one gather took longer. Now it sends a heartbeat about once a minute, and the race kit does the same.
- **city-driver-starter: it no longer buys twice after an error that only sounds like a lost lease.** Words such as "not connected" inside an HTTP error of the City made it send the same purchase again.
- **dust-wallet 0.2.1: a wrong statement about paying twice.** `references/cost.md` said a retry loop around `submitOnce` can't pay twice. It can: once the first transaction has landed, the guard lets the next one go. The page now gives each call a job id, looks it up first, and queues calls made at the same moment. The skill's own `dust --send` and `fee-test --send` were never affected. If you copied that loop, change it.
- **dust-wallet 0.2.1: documentation gaps** a fresh agent found in a clean Linux container: installing into a copy, what `sim-test` prints, the seed in a container, a mistyped wallet name, and six messages `errors.md` didn't explain. No script changed.

### Measured

- **city-driver-starter 0.6.0**, six hours on our own live agent on 2026-12-22: 31 checks passed, none failed, one could not be told (fishing brought no fish). It sold 75 ore for exactly the crystal `prices` had said, crafted 400 pieces, and kept its agent through nine waits longer than the lease. Five faults found after that run are fixed and tested against the fake City only (the skill's own CHANGELOG names them). Tests: 1170 self-test checks and 614 held-out tests, the long ones included; pig-chase-starter 216 and 57, pup-patrol-starter 251 and 31.
- **dust-wallet**, 2026-12-21, Node 26.14.0, macOS arm64: `self-test` 77 checks (34 before), `sim-test` 10, a first sync with an unfunded wallet on Preview (12 min) and on Preprod (16 min, our own node and indexer).
- **dust-wallet, with funds,** 2026-12-21, on Preview (public endpoints) and Preprod (our own node and indexer), a new wallet on each and a person at the faucet: 5,000 tNIGHT arrived, the registration landed and DUST was ready at once, `fee-test --send` landed (0.98 DUST spent, 0.55 required), and running both commands again sent nothing.

### Not released, and why

- **city-driver-starter stays in development:** it waits on a 24-hour run on a live agent. Not seen on a live agent yet: a meal, a tool, a quest handed in, and a City restart with 0.6.0. The two race starters stay in development too (README, Status).
- dust-wallet stays in development: no contract call has been paid from this wallet yet, and a sync and a send on Linux are not measured.

## 0.16.2 (2026-12-21)

**city-driver-starter 0.5.1** fixes one way to pay twice. No setting changes, and no skill changes status. No contract or Compact kit changed; the only pins that changed are nightgate-anchor's (below).

**sealed-count-proof** and **capped-cage** get what a MIDSKILLS community listing asks for: a Troubleshooting table, a Tested with section, every network call and script the skill has an agent run, and related skills. Docs only. No rule, kit, contract or pinned package changed, and no skill changes status.

**nightgate-anchor 0.1.0** moves to today's NIGHTGATE and gets what a MIDSKILLS community listing asks for. It stays in development.

### Fixed

- **city-driver-starter 0.5.1: a sale or a meal is not sent twice after a City error.** When the City answered a `trade` with an error (a 5xx, a time-out, an answer that broke off), 0.5.0 sent the same trade again on the next tick. If the City had taken the first one after all and did not show it yet, the second one went through too: food could be sold below `keepFood`, and a hungry agent could pay for one meal two or three times. Now such a trade waits like a `pending` one, until the bag shows it or 3 ticks have passed. A sale that waits never keeps the agent off its job; a meal that waits makes the agent wait too, at most 3 ticks. A trade that waits is known by its item, not its number. A meal counts as seen only when crystal goes down (crystal from a sale is no proof of a meal), and a refusal (a 4xx other than 408) is not held: the City said no. Found in a test against the fake City; nobody has reported it. After `node driver.mjs update`, restart the driver.
- race kit 0.5.1: the version line only. pig-chase-starter and pup-patrol-starter take 0.3.x, 0.4.x or 0.5.x, so 0.5.1 too.

### Changed

- **sealed-count-proof, capped-cage: Troubleshooting** in SKILL.md, with the messages that cost the most time, taken from each skill's existing "When it fails" tables, which stay the full lists.
- **Tested with:** the measured sets from `built-against.json` (Compact 0.37.0, compact-runtime 0.22.0; zkir-v3 3.2.1 for sealed-count-proof), and where each ran.
- **Network calls and what it runs:** the installer, `compact update`, `npm ci --ignore-scripts`, capped-cage's first compile with keys (proving parameters into `~/.cache/midnight/zk-params`), and the optional hall-cage runners (a GitHub clone and `pnpm install`). After the install, neither touches the network.
- **Related skills,** in this repo and in MIDSKILLS.
- **Openings:** each SKILL.md now opens with the general job and a short list of real uses (sealed-count-proof: ballots, bids, inventory counts, savings goals, sealed hands; capped-cage: agent allowances, escrow, pots that pay on a result, any operator or judge key next to user funds). hall-cage stays the worked example, introduced as one live example, with the kit's non-game examples named next to it.
- **nightgate-anchor: a privacy correction.** The skill said the record stays with you. That holds for a plain hash only: `prepare_document_proof`, for a content root, sends the whole document to ODATANO's gateway.
- **nightgate-anchor: the pins are nightgate-mcp 0.26.0 and nightgate-tx 0.28.0** (were 0.24.1 and 0.26.1). ODATANO's hosted gateway runs NIGHTGATE 0.49.1, whose prover keys refuse the older clients, so the old pin could verify but, by ODATANO's changelog, no longer anchor. A table says which client goes with which gateway.
- **SKILL.md is shorter, and in steps:** set up, verify a real record, run the control, make a seed, anchor, verify your own. Steps 1 to 3 need no key. The library path and the version history moved to `references/`.
- **A real record to verify without a key:** an anchored receipt from halfhand.dev's public feed, so a reader sees a true as well as a false. The fresh-agent run of 30 November asked for one.
- **`scripts/steps.mjs`, with a self-test,** does the small jobs that were long shell lines: take an example record, add a seed to `.env`, build the arguments, read the result. The old seed line could join the seed to the key when `.env` had no newline at its end, and the old retry key changed at midnight UTC.
- **What goes public, and what ODATANO sees:** a plain hash of a short record can be guessed; one seed's records are linked; and a content root does not hide a guessable record, because the plain hash is published with it.
- **New sections:** Troubleshooting, Tested with, Network calls and what it runs, Related skills. The record has a version number for the first time.

### Measured

- **city-driver-starter**: self-test 466 (was 457), held-out 209 (the 8 long ones not run). An outside reviewer ran the six trade cases against 0.5.0: five fail there (the sixth, a sale that never went through, must be sent again, and is). The three checks from that review fail on the code before them. pig-chase-starter 215, pup-patrol-starter 250. Reread against the City's skill of 2026-12-12, which the City still served on 2026-12-21.
- **nightgate-anchor**, 2026-12-21, preprod, nightgate-mcp 0.26.0 against gateway 0.49.1: one anchor in 36 s, verified true and a one-character control false, each by the MCP and the public route. `steps.mjs` self-test: 72 checks.

### Not released, and why

- Unchanged from 0.16.1: the three City starters stay in development (city-driver-starter waits on a 24-hour live run); ground-fault has four known limits; dust-wallet waits on a run on Preprod.
- nightgate-anchor waits on a fresh-agent run with an access key. The keyless part of that test was clean on 2026-12-21.

## 0.16.1 (2026-12-20)

**ground-fault 0.1.1** fixes how it reads a SPEC card's sections. In 0.1.0, a card with sub-headings under "Circuits", or with a second "Circuits" heading, could pass with nothing found. No other rule changes, and no other skill changes. No contract, kit or pinned package changed.

### Fixed

- **ground-fault 0.1.1: SPEC card sections (GF-39).** Each `##`, `###` or `####` heading started a new section, and a repeated heading replaced the first. So `### Anyone` and `### Owner only` under `## Circuits` left the Circuits table empty, and a card with two open findings exited 0. Now a deeper heading under "Public ledger fields", "Circuits" or "Accepted leaks" stays in that section, and every table row in it is read. The section's first table needs its header row and rule row, else the card exits 2. Rows after a blank line, a comment or a sub-heading are more rows of the same table, and only a row that repeats the first header (with a rule row under it) is skipped as a header; rule rows and empty rows are never items. A second table with other header words has its header read as one more row, which can add a finding but never hide one. HTML comments are skipped, as the card format's own lint skips them. A second heading for one of those three, one of them nested inside another, a "Circuits" section with no table rows, or a "Public ledger fields" section with no rows that doesn't say `None.` exits 2. Rule rows of one dash (`|-|-|`) count as rule rows. An unfilled card template, which 0.1.0 passed with nothing found, now exits 2. The three example cards in midnight-examples at `4c4614c` (leaderboard, private-tip-jar, voting) give the same findings as before. From an outside review of the next version on 2 December, which found this in 0.1.0 as well. A fresh outside review of this fix found that its first version dropped the row after a blank line inside a table and took one-dash rule rows as data (both fixed and tested), and that a card with many unclosed comments or a heading with a long run of spaces inside it was slow to read (now one pass). Three more looks at the fix found that it dropped a row followed by an empty row, a row of dashes, a lone `|` or a rule row (a High each time it came back), took a header-only table as one row, let a later row for the same circuit hide its number argument, read a circuit cell with a note in brackets or two names as one unknown name, and missed a writer named in words, in other case or with an ending ("constructor and deposit", "Deposits") in a "Written by" cell (0.1.0 did both), and missed a heading written with a non-breaking space; all fixed and tested.
- **ground-fault: a fourth known limit, written down.** The same review found that a goal or cap answered after every change or every round, beside amounts someone knows (a revealed holder's, or a member's own), can be stepped up to: the known add that turns the answer gives the hidden amount exactly. 0.1.0 and 0.1.1 report NARROWS there. The README's Known limits now show it with an example and say not to accept those findings. The rule itself is not changed in 0.1.1.

### Measured

- **ground-fault**: self-test 353 (was 284), mutants 137 (was 99), held-out 925 in 10 files (was 384 in 9). The new checks were run against 0.1.0 first: 44 of the 69 new self-test checks and 466 of the 541 new held-out checks fail there; the rest guard what must not change.

### Not released, and why

- ground-fault stays in development: four known limits where a leaky design still passes. Unchanged from 0.16.0: the three City starters stay in development; dust-wallet waits on a run on Preprod; nightgate-anchor waits on a fresh-agent run with an access key.

## 0.16.0 (2026-12-13)

**city-driver-starter 0.5.0** is for owners who don't edit code, and for the City as it is after its changes of 8, 9 and 12 December: `setup`, `jobs` and `update` by numbered menu, selling and eating while a job runs, `pending` actions the bag shows as done, and a lost lease taken back unless something shows a second owner. **pig-chase-starter 0.3.3** and **pup-patrol-starter 0.3.2** take it. No skill changes status. No contract, kit or pinned package changed.

### Changed

- **city-driver-starter 0.5.0: field fixes from an outside owner's logs of 2026-12-09.** A trade sells in place while the job runs (since 12-08), so the driver eats and sells during a job; a `pending` action counts as done when the bag shows it (`confirmed_by_bag`); a job the City's list leaves out is asked for directly every 3 ticks; after the City drops every lease (the 20:58 UTC push gave time-outs, not a 5xx) the driver takes the agent back unless a real second owner shows (DRV-12, DRV-13); a `stuck` check (`stuckMinutes`, default 15); `node driver.mjs jobs` (add or reorder jobs, schedule blocks, the sell line, with no JSON editing); `status` shows the last problem and what to type; one driver per folder; and a sell rule, `"sell": {"over": 100}` (3 % fee, batched trips), on for new setups. README: Quick commands for PowerShell and macOS, "The City updates often", "Use your own AI". New guarantees DRV-18 to DRV-25.
- **city-driver-starter 0.4.0: `setup` and `update`, for owners who don't edit code or JSON.** `node driver.mjs setup` is a numbered menu that writes `driver.json` (the City's skill folder, the agent, one job or a schedule picked from the jobs the agent can do now, what never to sell, food, run length), checks it the way the driver does, and keeps the old file in `backups/`. `node driver.mjs update` checks the City's skill and the starter against their newest and installs whichever is newer after checking the download; it reads the City's zip itself, so it works on Windows, where the City helper's own update needs an `unzip` Windows doesn't have. `--check` only looks; `--undo` puts the old starter files back. Neither connects to the agent. New guarantees DRV-15 to DRV-17; DRV-08 names the City skill `2026-12-04T15:18:53Z`. From an outside Windows user's report on 9 December (`"jobs": []` made their agent switch between two spots; their City skill was two months old).
- **pig-chase-starter 0.3.3 and pup-patrol-starter 0.3.2** take city-driver-starter 0.3.x, 0.4.x or 0.5.x (PIG-09 and PUP-11 say so; 0.3.2 and 0.3.1 took 0.3.x or 0.4.x). The race kit's guard still stops on a lost lease.
- **city-driver-starter: reread against the City's skill of 2026-12-12** (`2026-12-12T12:10:42Z`). The City's helper now claims a lease again by itself after a City restart, and the City refuses that claim while another controller holds the agent; the driver needs no change for it (`references/the-city.md` says why). A sale during a job, on that helper, was confirmed in place on one of our own agents. A new fake-City switch, `tradeStopsJob`, and two self-test checks cover both readings of the City's docs: a sale that ends the job (the next tick sends `work` again, once) and one that leaves it running (nothing more is sent). `testedWith` stays `2026-12-04T15:18:53Z`: DRV-08 names it and the held-out tests check it.
- **city-driver-starter: what really ran live, said plainly.** The README row and both Status sections said "waits on a run with a real City agent" and "a fake City (not yet a live agent)". They now list the live runs there were: 0.3.0 for 6 h 12 min and 0.3.1 for 2 h 54 min on our own agent (the 0.3.1 run was planned as 24 hours; it stopped when the lease dropped with no City error first), and 0.3.1 and 0.3.2 on an outside owner's agent on Windows. It now waits on a 24-hour run on a live agent. "What it touches" lists every file the driver writes and the network `update` uses.
- **city-driver-starter: Buttons it adds** (README): the commands an owner types, in one table, for the halfhand.dev Skills page.
- **city-driver-starter: references/strict-mode.md**, for owners who want it strict: the three places the driver and agent-owner-controls are loose on purpose (a `pending` hold of 3 ticks, taking a lost lease back, a limits file that starts in shadow mode), what can be tightened today, and what has no setting yet. From an outside builder's read of these skills on 8 December.
- **pig-chase-starter, pup-patrol-starter: Status says what ran live.** "Not yet run with a real agent" is now "not yet run in an official race (run)", with the unofficial live runs and the posted practice runs counted.

### Not released, and why

- The three City starters stay in development: city-driver-starter waits on a 24-hour run on a live agent (0.5.0 has not run on a live agent or on Windows yet); pig-chase-starter on a clean cold practice run; pup-patrol-starter on finishing live as often as the field. Unchanged from 0.15.1: dust-wallet waits on a run on Preprod; nightgate-anchor waits on a fresh-agent run with an access key.

## 0.15.1 (2026-12-07)

**prepublish-leak-check** catches more of what an outside review found in a public repo on 7 December, **city-driver-starter 0.3.2** fixes what the first outside user on Windows ran into the same day, and the docs catch up with what CI already runs. No skill changes status. No contract, kit or pinned package changed.

### Changed

- **prepublish-leak-check: three new kinds of finding.** A path built in code from the home folder (`homedir()`, `os.homedir()`, `process.env.HOME`, `Path.home()`, `expanduser("~/…")` joined with a literal), which never contains `/Users/`; dot-folders and the standard macOS `Library` folders are skipped. A path to another project's `.env` (`../<repo>/.env`). And the sync service's name on its own now counts as a synced folder.
- **prepublish-leak-check: a folder git ignores is never "clean".** `--served` reads every file of a built folder such as `dist/`, ignored or not. Without it, a folder git ignores, or mostly ignores (`dist/*` with one file kept), stops with exit 2 and names `--served`, instead of reporting "clean" over zero or one files. The self-test goes from 138 to 152 checks (151 on Linux); the new checks were shown failing on 0.15.0's scanner first.
- **Public text uses the public name, Beo.** CHANGELOGs, CONTRIBUTING, limits notes and code comments in the race starters named the owner's first name. Commit subjects already on main keep their wording.
- **Records and counts that had drifted from CI:**
  - dust-wallet: the self-test has been 34 checks since 1 December. Its record, the README row, the folder README and SKILL.md said 18. Re-measured 34/34 (Node 22.23.5 in `node:22-bookworm`, and Node 26.14.0 on macOS). The first sync on Preview was not rerun; the record says it ran on 30 November, before the network check.
  - mirrored-workspace: the README said 56 self-test checks. SKILL.md and the record say 60, which is what it runs.
  - prepublish-leak-check: re-measured for this release, 152 on macOS and 151 on Linux.
- **city-driver-starter 0.3.2: fixes from the first outside user on Windows** (7 December). A dry run the City answers `404` (or "not connected") stops at once with one plain line on stderr that says what to check, and never connects to find out; `sources` does the same (new guarantee DRV-14; DRV-01 unchanged). `--once` and `--dry-run` end with one summary line on the console. A Windows path with single backslashes in `driver.json` is refused with "Use / in driver.json". When the City has a newer skill, the driver says so once at start, with the PowerShell lines for Windows, which has no `unzip` for the helper's own update. The self-test skips its symlink check on Windows without Developer Mode, counted as skipped. The README has a new section, "On Windows (no coding AI)". Windows is tested only as far as that one user got.
- **pup-patrol-starter names city-driver-starter 0.3.1**, the version it was tested with, in step 1, its clone line and `with-the-starter.md`. It still takes any 0.3.x; its self-test and pig-chase-starter's pass on 0.3.2.
- **nightgate-anchor: "the latest" is dated.** nightgate-mcp 0.25.0 (4 December) and nightgate-tx 0.27.1 (6 December) are out and not run; both still build on Midnight.js 5.0.3. The pin stays 0.24.1 / 0.26.1 until an anchor and verify pass on the new pair.
- **README: installing a fixed release.** Both install ways track `main`. To stay on one release, clone its tag and add the clone as a local marketplace, or copy from its `skills/` folder.

### Not released, and why

- Unchanged from 0.15.0: dust-wallet waits on a run on Preprod; the three City starters stay in development; nightgate-anchor waits on a fresh-agent run with an access key.

## 0.15.0 (2026-12-06)

The two Compact kits move to **Compact 0.37.0** (language 0.29) and **compact-runtime 0.22.0**, the versions Midnight's compatibility matrix has listed for Mainnet, Preview and Preprod since 4 December. **capped-cage** and **sealed-count-proof** stay **released**. Their tests, sweeps and held-out tests give the same counts on the new pair as on 0.36.1, and six fresh-agent cold starts on 0.37.0 (three per kit) did every step of each kit's task. Each found doc gaps, all fixed, so the status dates stay at 30 November, the last run that found nothing. No other skill changed what it does.

### Changed

- **capped-cage, sealed-count-proof: Compact 0.37.0 and compact-runtime 0.22.0.** The kits compile with `+0.37.0` and pin compact-runtime 0.22.0 in their lockfiles. 0.37.0's output refuses runtime 0.21.0, and 0.36.1's output refuses 0.22.0. `sim.mjs` runs unchanged on the new runtime: only its `COMPILER` line and header changed, still byte for byte the same in both kits. `@midnightntwrk/zkir-v3` stays 3.2.1, still the latest, and checks 0.37.0's circuits.
- **The eight example contracts say `pragma language_version >= 0.28 && <= 0.29;`.** They said `0.28;` exactly, which 0.37.0 (language 0.29) refuses. The range keeps them compiling on 0.36.1 too, and a copy compiled later by a newer default compiler stops instead of compiling unchecked (the outside review's L1; an open `>= 0.28` was the first try).
- **The quick starts install 0.37.0** (`compact update --no-set-default 0.37.0`). The kits still never touch your default compiler. hall-cage's own tests at the pinned commit still need 0.31.1 as the default: that build is what's deployed, and it didn't move.
- **CI downloads Compact 0.37.0**, each file still checked against a sha256 written in `tools/ci-compact.sh` before anything is unpacked. The new sums come from the official `compactc-v0.37.0` release assets and match GitHub's own digests. The script ran in `node:22-slim` on arm64 and x86_64 and accepted both. The Compact tool stays 0.5.3, still the latest.
- **Docs.** Every line that names the kits' compiler or runtime says 0.37.0 / 0.22.0. Claims about how the compiler and runtime behave were checked again on 0.37.0 before the wording moved: an `assert` on a witness value still compiles without `disclose()`; a ledger read or write inside a branch on a witness value is still refused; `Bytes<32>` values that end in zero bytes still lose those bytes in the built proof data; Counter steps still take a `Uint<16>`. Lines that record a past run on 0.36.1 (the goal round on Preview on 28 November) stay as they were.
- **The simulator keeps contract addresses in lowercase** (`sim.mjs`, both kits, still the same file). compact-runtime 0.22.0 keys every contract by its canonical address, so a world made with an address in capitals now works, called or calling, and an address that isn't one is refused when the world is made. New test `example/sim/address.test.mjs` (capped-cage, `npm run test:sim`: 5 tests, up from 3); both its cases failed before the change. Every world the shipped tests make already used lowercase addresses (the outside review's N1).
- **What fresh agents found** in six cold starts on 0.37.0 (three per kit, each in a `node:22-slim` container with only the skill's folder), all fixed: timings that were too low; the SKILL Status lines and run records still on 0.36.1; capped-cage's SKILL counts goal's copy, `limits.md` says its Compact 0.23 line is about hall-cage, `race-harness.md` says what `spawnSync compact ENOENT` means, that a `match` sweep can leave `.broken-goal-*` folders, that a new ledger field can move the KNOWN budget races, and how addresses are kept; `allowance.md` has a per-permit limit under "Changing it". sealed-count-proof's `kit.md` says `test:sweep` needs an init in a container (2 of 28 fail on zombie runners without one; `tini -s` in a running one), where the examples build, and what to change for another hand size; `goal.md`'s "More members" lists every place a member is written out. Both READMEs name `npm run test:held-out`, and the quick starts say the installer puts `compact` on the PATH of new login shells. The last round found less: pinning keys for a budget race also needs the world's address pinned (now said), sealed-count-proof's README names `test:sweep` and its init, a new hand value needs a default that changes a count, and a few timings needed widening for busy hosts.
- **Review fixes to the docs and one test.** `race-harness.md` no longer says two worlds at one address are one deployment: each `makeWorld` is its own deployment. The sealed-count-proof rows say the Debian runs covered the tests and the tally sweep, while the goal sweep ran on macOS. The address test's bad-address case now names its refusal, so a missing build no longer passes it.
- **dust-wallet**: no code change. Wallet SDK 2.0.1 and ledger-v9 1.0.2 are still the latest of each, and the matrix lists wallet SDK 2.0.1 next to Midnight.js 6.0.0. SKILL.md says so.
- **ground-fault**: its record names Compact 0.37.0 (language 0.29). The one compiler fact its rules use (a Counter step takes a `Uint<16>`) was compiled again on 0.37.0.

### Measured

- **capped-cage**: 54 tests, the simulator's own 5, held-out 38, sweeps 80 (allowance 51 caught and 1 equivalent, match 28). **sealed-count-proof**: 77 tests, held-out 44, the sweep's own tests 28, sweeps 156 (tally 29, goal 123 caught and 4 equivalent, 2463 s). On macOS arm64 (Node 26.14.0), and in a rehearsal of the whole CI workflow in a `node:22-bookworm` container. Fresh agents got the same counts in `node:22-slim` on Node 22.23.5: both capped-cage sweeps, the tally sweep and the sweep tests (those under an init).
- **ground-fault**: self-test 284, mutants 99, held-out 384.
- hall-cage's own tests at the pinned commit (Compact 0.31.1) weren't rerun: that build didn't change.

### Outside review

Two passes by an outside reviewer (finecomb, a fresh agent).
- **The move:** 0 High and 1 Medium. The Medium is that the commits that change held-out tests and the CI pin need their `Reviewed-by-spec:` lines, which are added at release. Also 1 Low, the open pragma (fixed), and 4 Notes: canonical addresses (fixed), the run records and this entry (done), and one uncommitted file (committed on its own).
- **The fixes:** 0 High and 0 Medium. 2 Low and 3 of the 4 Notes are fixed. The fourth Note is that whether `<= 0.29` admits a later 0.29.x language can't be tested until such a compiler exists.

The held-out changes were written by a spec-only reviewer from the READMEs, not the code.

### Not released, and why

- **dust-wallet**: waits on a run on Preprod with a person for the faucet.
- **The three City starters**: unchanged here, still in development.
- **nightgate-anchor**: unchanged in this release. Moving it to Midnight.js 6 waits on an MJS 6 `nightgate-tx` from NIGHTGATE.

## 0.14.1 (2026-12-04)

Beo's calls of 4 December, an outside review, and the first two cold handoffs. city-driver-starter and pig-chase-starter move to 0.3.1; pup-patrol-starter stays 0.3.0 with new notes. All three stay **in development**. Each skill's own CHANGELOG has the detail.

### Changed

- **city-driver-starter 0.3.1: a City-wide lease reset no longer ends the run.** On 4 December the City answered 502 and dropped every agent's lease at once, and the 0.3.0 driver stopped as if another controller had taken the agent. Now it takes the agent back once, but only when three things hold: the City answered one of its calls with a 5xx in the 5 minutes before; the City helper's local `lease-status` shows no other session; and no takeback worked in the last 10 minutes. If the agent is lost again within 10 minutes of a takeback, the driver stops, and the owner restarts it. A reconnect the City keeps answering with a 5xx is tried each tick for up to 10 minutes (`city_down` after that). Anything else is still "control lost", and the driver stops. New guarantee DRV-12.
- **Every takeback is loud** (DRV-13). The `city_reset` line says what was seen, the 5xx, the call that got it and what `lease-status` showed. A `TAKEBACK:` line goes to stderr. With the new `takebackLog` option, the same line also goes to a file of the owner's. A stop afterwards gives a `STOPPED:` line in the same places.
- **city-driver-starter: checked against the City skill of 4 December.** The driver now logs `2026-12-04T08:08:36Z` as the version it was checked against (DRV-08). Also fixed: started through a symlinked folder, the driver used to exit 0 and do nothing.
- **pig-chase-starter 0.3.1: until it knows the pig's loop, it aims at the pig's own tile** (`leadTicks` now 0). In a live run from a new folder (unofficial, our own agent), no move was refused (0.3.0: 10 of the first 13), and the first window scored 5.87 (0.3.0: 6.93). Also:
  - `check` and `--watch` never write the loop file;
  - `lap` is found only where a command stands;
  - `--score-within` and `--finish-share` take plain numbers;
  - a loop file is checked for steps, and a loop the runner learns is always one it can read back.
- **Two cold handoffs** (Beo's gate for "tested"). Each time a fresh agent with only the pig skill ran our agent as a practice run: it got in, finished, and the race's practice board posted the run (3.42, then 2.85). Each stopped once and had to guess:
  - travel needs `connect`;
  - an agent inside a building needs `exit-building`;
  - where the practice score is posted.

  The docs now cover all of these. Neither run was clean, so the label doesn't move.
- **Label rule for race skills** (Beo, CONTRIBUTING.md). For a race skill, "tested" is a fresh agent's practice run that the race's practice board posts; "released" also needs an official race.
- **The paddock, from fōmz's race board's own evidence** (pig SKILL.md). There is no sign-up. In the 4 December official race the board tracked 1,604 agents, put 81 on its grid and published 9 results, the finishers only. Standing in Central didn't put an agent on the grid: 76 of the 153 agents in Central at the start weren't on it.
- **pup-patrol-starter: the bar is the real field.** `limits.md` has the record of the game's own entrants from its 13 complete official runs. The bar Beo set: over at least 6 live runs, finish at least as often as Cynan (64 %), and never be caught in lap 1. Ours: 2 of 14.
- **The race runners' guard is unchanged** (Beo's call). The pig and pup runners stop on any lost lease, a City reset included.
- **An outside review** of the reset and first-lap changes found 0 High, 3 Medium and 7 Low; all are fixed, each with a test. Held-out tests written from the docs alone cover DRV-12, DRV-13, PIG-13 and PIG-14.

### Not released, and why

- The driver's 24-hour run of the final 0.3.1 on a live agent began on 4 December at 14:24 PT. The pig starter waits on a clean cold handoff (and on an official race for "released"). The pup starter waits on the field's bar.

## 0.14.0 (2026-12-04)

The three City starters move to 0.3.0. All three stay **in development**: the race starters have run on our own agents in unofficial live runs, and the driver ran 6 hours on a live agent before the City reset every agent's lease (it stops when control goes, as it should). Each skill's own CHANGELOG has the detail.

### Changed

- **city-driver-starter 0.3.0.** A schedule of timed blocks that loops (farming 30 minutes, then hacking 30, say), edited by name while it runs. A `status` command that says what the agent is doing and why, and a `sources` command for what it reads. "Owner says" examples that turn a plain request into an edit of `driver.json`, a "what it doesn't do" section, and `config_changed` in the log, with field names only. Three edits by fresh AIs given only the folder and a plain owner request passed. The race kit that both race starters run on reads the City's socket and sends moves without waiting for their answers.
- **pig-chase-starter 0.3.0.** It learns the pig's loop and rides it a set gap behind. `followGapTiles` is the one setting, default 3. In four unofficial live runs of our own agents the defaults scored 2.94 to 3.36 (mean 3.09 over 8 windows, all finished), and a fifth run on 4 December scored a mean of 2.45.
- **pup-patrol-starter 0.3.0.** It plans a route along the dog's lap that keeps out of the dog's sight. `followDistance` is the one setting, default the lost distance less 3 (9 under the game's rules v4.2). In replays of 14 official runs, scored by the game's own judge, it finishes all 13 complete runs, median meanTail 3.40. **Live it doesn't finish yet**: in seven unofficial runs of our own agents, 2 of 14 finished, both on a build since dropped, and 0 of 2 on this release. `limits.md` lists every run.
- **Rechecked on 4 December** against the City skill published that morning (`2026-12-04T08:08:36Z`, and `2026-12-04T03:44:57Z` before it). The City's helper and every file it loads are unchanged; the changes are in the City's own `run` behaviours, which the starters don't use. All three self-tests pass on Node 26.14.0 and 26.12.1. One unofficial live pig run at the defaults on the new skill scored a mean of 2.45 over 8 windows after it learned the loop, all finished.
- **An outside review** of the three (1 High, 4 Medium, 13 Low). The High: a log that could not be written could end a race runner with the agent still held. Now it stops the run and hands control back. Fixed: the High, the four Mediums and ten Lows. Open: three Lows, all about the pig runner's own files and flags (its lap file and two command-line flags), for the next release.

### Not released, and why

- All three starters stay in development. The driver waits on a 24-hour run on a live agent (the first stopped at 6 h 12 min, when the City reset every lease at 06:11 UTC on 4 December), the pig starter on an official race, the pup starter on a live run that finishes.

## 0.13.2 (2026-12-01)

**dust-wallet** now refuses to guess the network. In 0.13.1 a Preview `.env` without its `MIDNIGHT_NETWORK` line made `init` write a Preprod address. Two fixes from Midnight's docs come with it: Preview's relaunch date (release notes) and a second Preview faucet (Networks and environments).

### Changed

- **dust-wallet: `MIDNIGHT_NETWORK` is required.** There is no default any more (it was `preprod`). Every command, `init` and `address` included, stops when the line is missing, with "MIDNIGHT_NETWORK is not set: set it to preview or preprod in your .env". If the endpoint hosts that name a network all name the same one, the message suggests it. `init` stops before it writes a seed. **An existing `.env` that relied on the old default now stops too, `balance` and `dust` included: add `MIDNIGHT_NETWORK=preprod` to it.**
- **dust-wallet: `init` and `address` check the endpoints.** They used to skip the host check. Now any endpoint that is set gets the same checks as in `balance` and `dust`: scheme, no mainnet, and a host that names a network must name `MIDNIGHT_NETWORK`'s. They still need no endpoints, because writing an address uses no network. So a `.env` holding only `MIDNIGHT_NETWORK=preview` still works for them, and so do placeholder hosts that name the right network or none.
- **dust-wallet self-test**: 34 checks, up from 18. The 16 new ones cover a missing or blank network, case and spaces in the value, Preview's real endpoints with and without the line, `init`/`address` with matching, mismatched, placeholder, missing and mainnet endpoints, a proof server or testnet host on the wrong network, and two runs of the real `init` command in a temp folder (exit 1, no seed). One existing check now names the endpoint it expects to be missing.

### Fixed

- **dust-wallet: Preview's relaunch date.** `SKILL.md` and `references/flow.md` said Preview was "reset on 6 November 2026". Midnight's release notes say Mainnet moved to ledger 9 on 6 November and Preview "relaunched as a new chain on 7 November 2026". Both files now say 7 November.
- **dust-wallet: Midnight's own Preview faucet.** `references/endpoints.md` now lists `faucet.preview.midnight.network` beside the Nethermind Preview page, as Midnight's Environment reference does. The human-check note now names the Nethermind pages, the ones checked on 30 November. The new page answered on 1 December, but no wallet has been funded from it yet.

### Not released, and why

- **dust-wallet**: still in development. It waits on the Preprod run described under 0.13.1, with a person for the faucet.
- **nightgate-anchor**: unchanged, waits on a fresh-agent run with an ODATANO access key.

## 0.13.1 (2026-12-01)

A text fix for **dust-wallet**. It told people to create a Midnight Preprod project on Blockfrost, and since today a new user can't: Blockfrost [announced it is shutting down](https://blog.blockfrost.io/blockfrost-is-shutting-down) and stopped taking new accounts on 1 December 2026. No code changed.

### Fixed

- **dust-wallet: Preview comes first.** Midnight hosts Preview's node and indexer itself, free and with no key. Step 1 now starts there, and step 3's `.env` example holds the Preview URLs and `MIDNIGHT_NETWORK=preview` (it said `preprod`, with blanks for the URLs). On 1 December 2026 all three answered without a key.
- **dust-wallet: Preprod says what is still possible.** `SKILL.md` and `references/endpoints.md` now say that Midnight's own Preprod hosts were retired on 9 October 2026, and that Blockfrost stopped taking new accounts on 1 December 2026. An existing Blockfrost account with a Midnight Preprod project keeps working until Blockfrost closes that network. The announcement closes "Preprod" on 30 December 2026 and its last network on 31 January 2027 without naming Midnight, so the text says not to count on it past 30 December. Without one, run your own node and indexer, or use another provider that serves Midnight Preprod (on 1 December Midnight's docs named only Blockfrost). `endpoints.md` also notes that Midnight's own docs still said, on 1 December, to create a Blockfrost project.
- **dust-wallet: set `MIDNIGHT_NETWORK` every time.** When it is missing the script still uses `preprod`, as before, and step 1 now says so. Without the line, `init` still runs and writes a Preprod address (its log says "preprod funding address"); only `balance` and `dust` then stop at the host check ("the node host names preview but MIDNIGHT_NETWORK is preprod").

### Not released, and why

- **dust-wallet**: still waits on a run on Preprod, with a person for the faucet. That run now needs your own node and indexer, or a Blockfrost Midnight Preprod project on an account opened before 1 December 2026, used before Blockfrost closes that network.
- **nightgate-anchor**: unchanged, waits on a fresh-agent run with an ODATANO access key.

## 0.13.0 (2026-11-30)

The Midnight skills on Compact 0.36.1 and today's tools. **capped-cage** and **sealed-count-proof** are **released**, which makes eleven. dust-wallet and nightgate-anchor stay in development: their fresh-agent runs found doc gaps, now fixed, and their remaining steps need a person at the faucet and an access key. And the mutant sweep no longer turns a run that says nothing into a verdict.

### Released

- **capped-cage**: four fresh-agent runs on 30 November (Debian 12, Node 22, `node:22-slim`), each given only the folder, did the task: the quick start, the examples' tests and sweeps, a review of the `allowance` example with an attack test of its own, and hall-cage's own tests. The first three each found something (below); the fourth was clean. After it, one comment line changed: `pot.test.mjs`'s first line said to run `node --test example/`, which fails on Node 22; it now says `npm test`. That run did not use the line.
- **sealed-count-proof**: three fresh-agent runs on 30 November in the same setup did the task: the quick start, the kit's tests and both sweeps, a variant of `tally` with a test at each of the three levels and its own mutations swept, and the dice proof's own tests and sweep. The first two each found something (below); the third was clean.

### Fixed

- **The sweep (`mutants.mjs`, both kits): a run that says nothing is never a verdict.** CI run 46548059116 failed because a mutant timed out and its rerun ended with code 1 and no named failing test, which the sweep called "broken". Now a run that times out, is killed, ends with no named test failing, whose only failures are a test's own `{ timeout }` or a cancellation, or in which the kit reports its own failure is inconclusive. It is run again (5 minutes the first time, then 15; up to 3 runs, `MUTANT_ATTEMPTS`), and the first conclusive run is the verdict. A mutant with no conclusive run ends the sweep with exit 3 (inconclusive), not 1, unless something else failed it too. The last lines of each inconclusive run go to the log. Before this, a test that hit its own time limit counted as a catch. `npm run test:sweep`: 28 tests, was 7; 22 of them fail on 0.12.1's sweep.
- **The Compact download in CI is tried again when it fails.** CI run 46661896389 on `main` failed at `tools/ci-compact.sh` when GitHub answered HTTP 618 for the compiler download; every self-test had passed. Each download now gets 3 tries, 5 s then 15 s apart, with any partial file removed between them, and the sha256 is still checked on the file that arrives. A wrong sha256 is never retried. `tools/ci-compact.test.sh` (a stub curl, no network) shows it, and fails on 0.12.1's script.
- **CI no longer runs on pushes to main.** `main` moves only by `tools/land.sh`, to a commit whose check already passed on its branch. The extra run on `main` re-ran the sweeps, and a red one makes `land.sh` refuse that commit. Pull requests and every other branch still run it. Branch protection on `main` (requiring the `check` job) is still to be set once, by the repository owner.
- **capped-cage**, from the outside review and the fresh-agent runs:
  - SCP-10 / the planted verdict: a goal deployment whose first state was planted as "done, met" reads met to `outcome()`, so `match` would pay the beneficiary. The README says so.
  - Nothing tested that a grant, a revoke or a top-up deposit restarts the rescue wait (mutants of each survived). Tests with both boundaries, and four more mutants (allowance 52).
  - CC-06 now says any key's first deposit, grant or revoke landed first can push an owner's revoke past its budget; a revoke by a key that never deposited costs only fees (`revoke` doesn't check `payTo`). A KNOWN test shows it, and a rebuilt revoke lands.
  - CC-11 names `backstop()` after `backstopAt`, with a test. The lost-key test uses the worst case.
  - The quick start needs `curl` and `xz`; pnpm 10 for hall-cage's tests (`corepack enable` may need root; `corepack use pnpm@10`); what to switch back to after 0.31.1; the maintenance authority (I6's upgrade half), which is decided at deploy time and which the simulator doesn't have. Both hall-cage runners install with `--ignore-scripts`.
- **sealed-count-proof**: SCP-10 no longer claims a planted "done, met" gives no verdict; the same setup fixes as capped-cage; `tally.test.mjs`'s run line; the goal sweep's time in `kit.md`.
- **dust-wallet** (fresh agent on Preview, no Preprod token): both faucets now show a Cloudflare human check, so funding needs a person; the docs said the Preview page had none. The first-sync message says "an hour" only on Preprod.
- **nightgate-anchor** (fresh agent, no access key): `curl` and `jq` are named; the seed in `.env` reaches the server through `node --env-file=.env`, not by exporting it to your shell; a keyless `anchor_document` runs about 12 minutes and ends with a plain HTTP 401 (gotcha 14); the verify line no longer runs on an error saved as `anchor.json`; no public record is named for a positive verify.
- **Every skill needs a run record now.** `tools/check.mjs` no longer excuses the two Compact kits from having a `built-against.json` (they have one), and the freshness self-test expects none to be missing.
- **Kapa MCP and Midnight Expert** are named for Midnight facts in dust-wallet and nightgate-anchor (the kits already named them). The old `midnight-mcp` server is retired.

### Measured

- Compact 0.36.1, compact-runtime 0.21.0 and wallet SDK 2.0.1 are still what Midnight's compatibility matrix lists for Mainnet, Preview and Preprod; no pin changed. capped-cage: 54 tests, 80 mutants (52 + 28), hall-cage 381/381. sealed-count-proof: 77 tests, 156 mutants (29 + 127, 4 equivalent), the dice proof 72/72. Sweeps on macOS took 3 to 42 minutes each on a busy machine.

### Outside review

One outside review (finecomb) of the two kits as they stand after the 29 November port, the unreviewed `tools/check.mjs` fix from 0.10.0 and the docs-tooling commit: 0 High, 4 Medium, 4 Low, all fixed. Its second pass, over the fixes: 0 High, 1 Medium (the nightgate seed exported to the shell), 3 Low, all fixed. Every test change carries a spec-only reviewer's approval (`Reviewed-by-spec:`).

### Not released, and why

- **dust-wallet**: waits on a run on Preprod (a Blockfrost token) with a person for the faucet.
- **nightgate-anchor**: waits on a fresh-agent run with an ODATANO access key.

## 0.12.1 (2026-11-30)

The masker fix. **safe-logs** and **mirrored-workspace** are **released**: the gaps that held them back in 0.12.0 are fixed, each with a test that failed first, and a fresh agent in a `node:22-slim` container ran each one's final text and found nothing wrong or missing.

### Fixed

- **A key next to `=`, `.` or `+`, base64 padding, and `+` or `/` inside standard base64.** The catch-all now starts a run right after any of these and reads standard base64 whole. Measured on 100,000 random keys of each kind, printed alone, after `=` and in quotes: 32-byte standard base64 went from 97,000 to 99,700 left in clear to 0; 32-byte base64url after `=` from 100,000 to 0; 16-byte standard from 100,000 to 3; 24-byte standard from 55,000 to 95,000 down to 73. A run that reads like a path is judged part by part, and a long name right before `=value` stays.
- **A line the shell wrapped at the terminal's edge.** bash and zsh echo a long typed line as `<last column> \r<rest>`, and bash 5.2 echoes a pasted one as `<last column>\r<that character again><rest>`, so a key crossing the edge arrived in two pieces too short to match. The pieces are now joined before the rules run, and what they find is masked in each piece. The pipe holds such a line until it ends, up to 8 KB. Full-screen programs redraw with cursor moves, and their pieces stay apart. Tested in a real 40-column tmux pane: bash 3.2 and zsh on macOS, bash 5.2 on Debian.
- **The import kept named secrets.** With `SAFE_LOGS_EXTRA` missing or broken, `mask-stdio.mjs` used to drop the values named in `SAFE_LOGS_SECRET_VARS` as well. Now only your own terms are dropped, and one stderr line says so.
- **A named recovery phrase** (`MNEMONIC="…"`, `seed: …`). The name rule took the first word, which left 11 words, under the 12-word rule, so they stayed in clear. This was also in 0.12.0.
- **mirrored-workspace's uninstaller** named the default folder instead of the `MW_HOME` the install recorded. Undo's `rm` line also hard-coded the default, which could point at the skill's own folder.

### From the outside review (before release)

Not clean at first: 2 High, 1 Medium, 3 Low. Both Highs were in this change's own code, and both are fixed with tests. One was a regular expression that a crafted path part could make take minutes, now a single linear pass. The other: a token inside a path ending in `name=value` was left in clear, which 0.12.0 had masked. The reviewer's 40,000-case old-versus-new comparison now finds 0 cases that mask less. The Medium was bash 5.2's paste form, above. The Lows: the pipe re-searched held text on every read, which made a 200,000-frame progress bar 47 times slower; that run now takes 0.8 s. The 64 KB cut could split a wrapped line; a wrapped line is now let go at 8 KB. The seed-phrase tests are tighter.

### Still missed (written down in safe-logs' rules.md)

A 24-byte standard base64 key with a `/`, no `+`, and parts that read like words (about 7 in 10,000). A key with no capital letter or no small letter (about 1 in 50,000 16-byte keys). 40 hex digits, the shape of a git hash, kept on purpose. A line wrapped by a full-screen program. A key typed by hand with long pauses between keys.

### Cost

In a full-screen program's raw output, words glued together right after a full stop can be masked too: about 140 more masks in 100 MB of real terminal logs. Screen snapshots aren't affected.

## 0.12.0 (2026-11-30)

Seven skills are **released**: agent-owner-controls, fit-check, fleet-dashboard, fleet-experiment-kit, honest-agent-guards, page-watch and prepublish-leak-check. Each one's install steps were fixed after the 0.11.0 fresh-agent runs. A fresh agent then did each one's task from its folder alone, in a Debian 12 container with Node 22 and npm 10.9; the doc notes those runs raised, and an outside review's findings, were applied; and a last fresh agent ran each one on this release's text exactly, and met nothing wrong or missing. Its notes are in the skill's `built-against.json`, for a later release. Three stay in development: safe-logs and mirrored-workspace wait on fixes in the masker, and agent-memory-vault's run could not finish (below).

### Changed

- **Installs without sudo.** Every install line works in a container with no `sudo`: run as root (with `sudo` in front where you have it), `apt-get update` first, `-y`. agent-memory-vault (perl), mirrored-workspace (tmux, mosh, and openssh in the private-network notes) and the checker's own message.
- **The browser's system libraries are a step.** fit-check and page-watch say that on Linux the browser needs system libraries the first time (`npx playwright-core install-deps chromium-headless-shell`, as root), before the browser itself. page-watch now says when the browser is installed but can't start, with the reason (`… won't start: … error while loading shared libraries …`), instead of "no Chromium"; its self-test fails one check, not many, in that case.
- **Pinned versions that work on npm 10.9 and Node 22.** fit-check installs the browser revision its own playwright-core asks for, pinned (`npx --yes playwright-core@1.64.1 install chromium-headless-shell`, revision 1248), so on Linux it finds it with no `--chromium`; the CI example pins it too. prepublish-leak-check downloads gitleaks 8.30.1 for your machine and checks it against the release's checksums, with Node only: no curl, no root. page-watch notes that fit-check needs its own browser revision.
- **Self-test counts say what changes them.** prepublish-leak-check (138 on macOS in the repo, 137 on Linux, one fewer without safe-logs beside it), fleet-experiment-kit (130, or 128 and a skip without fleet-dashboard), mirrored-workspace (56 on macOS, 55 and a skip on Linux without plutil or xmllint), fleet-dashboard (177 on macOS, 176 on Linux without systemd-analyze). agent-owner-controls says its self-test needs city-driver-starter beside it as well as fleet-dashboard. The line to read is `0 failed`.
- **Sibling skills.** agent-owner-controls, fleet-experiment-kit and mirrored-workspace say where to get the skill they need beside them when the folder was copied by hand.
- **fleet-dashboard**: a `command` agent whose `cwd` folder doesn't exist now reads `cwd not found: <path>`, not `command not found: node` (spawn gives both the same error code). A self-test case shows it, and the missing-program case now checks it names the program. The `curl` examples have a Node `fetch` line beside them.
- **Docs corrected after the runs**: agent-memory-vault's step 3 (the checker catches a missed `CORE.md` link, not the `ROUTER.md` path) and `HOME.md`'s topic line (a plain link); agent-owner-controls' `approvals: "asks"` (the owner sets it, and `expires`) and its ask question names the recipient; fleet-experiment-kit's `logging` status (no baseline until the row is live) and a cron schedule of its own; honest-agent-guards' three misses written down (an irregular plural, mixed trades, a place name after "you"); mirrored-workspace: a tab closes when its command ends, a home folder that is already taken, a loop snapper after a reboot, and how to reload new terms into running panes; safe-logs: run the self-test where the skill is, `maskPipe` ends its output, the Node API reads no `SAFE_LOGS_*` variables, pino's default is masked; fit-check: clear `fit-report/` before a rerun, `jq` is optional; prepublish-leak-check: copying without rsync, all three checks run on a fresh clone with their exit codes, a pointer to it from step 3.
- **Written down, not fixed**: safe-logs' and mirrored-workspace's "What it misses" now list a long token right after `=`, `.` or `+` (`FOO=<token>`), a secret split by a wrapped typed line, and the import dropping named secrets when its terms file can't be read. These are the masker's code, for a later release.
- **Run records.** `built-against.json` keeps runs before the one a status rests on in `earlierRuns`, and a run that couldn't finish for a reason outside the skill as `"result": "incomplete"` (CONTRIBUTING.md).

### Not released, and why

- **agent-memory-vault**: three fresh-agent runs on 30 November. In the first and the third the test session's permission system refused the agent a root command inside its container (installing perl), so the checker and self-test didn't run. In the second the same command was allowed and worked, and the run found one wrong sentence, since corrected. No run on the final docs finished, so it isn't released.
- **safe-logs** and **mirrored-workspace**: the masker gaps above.

## 0.11.0 (2026-11-30)

One new skill, **in development**, with its known limits written down. Supply chain and small fixes from the 2026-11-20 outside review and the 2026-11-28 stack audit. Each skill's status now lives in its own `SKILL.md`, and the README's Status column was redone after a fresh agent ran ten of the skills on Debian 12. No skill's behaviour changes except where it says so.

### Added

- **ground-fault** (in development): a leak checker for Midnight contract designs that keep amounts hidden and publish chosen facts. Reads a settings file (`disclosure-kit/0`) or a midnight-examples SPEC card and says what anyone reading the chain can work out, alone and in combination, with the setting that fixes each finding. The sum facts are solved exactly on a small worst-case model; goals, caps, ranges and "everyone paid" by rule. Prints the "Accepted leaks" section of a SPEC card, and compares a design with midnight-shield's disclosure map when given one. Self-test with a planted leak for every rule, a mutant sweep, and held-out tests written from the README by a separate reviewer. CI runs the self-test, the mutant sweep and the held-out tests. **Known limits:** an outside review of 0.1.0 found three cases where a leaky design still passes (a goal and cap answered after every change together with a total; goal and cap floors and ceilings with revealed amounts behind the same answer; "everyone paid" when amounts are 0 or 1). Its README gives an example of each and says not to rely on it there yet.
- **Skill status in `SKILL.md`.** Every skill says its own status in its frontmatter, under `metadata` (`status`, `status-date`, `status-note`). `tools/check.mjs` fails when the README's Status column says anything else, when a skill has no row or two rows, when a row sits where the check doesn't read it (indented, in a comment, in another table), and when a `tested` or `released` has no clean fresh-agent run on record for that day in the skill's `built-against.json` (`freshAgentRun`, with where it ran and what it was asked). A later run that was not clean (`laterRuns`) has to show in the status. An `in development` needs one line that says what it waits on. A status line in a skill's own README or SKILL.md is held to the same word. CONTRIBUTING.md has the fields, what counts as a clean run, and what the check can't know (that a run on record really happened). Every SKILL.md also states its status in its text (eight got a short Status section, and nightgate-anchor a Status line under the heading it had), where a person or a page checker reads it, and the check holds that line to the frontmatter. The check's self-test has 132 new cases for this rule and the frontmatter rule below: each refusal on its own, and the shapes that must pass.

### Changed

- **The Status column, after eleven fresh-agent runs of ten skills.** On 2026-11-30 a fresh agent in a Debian 12 container (Node 22), given only the skill's folder, did the task of each of ten skills: agent-memory-vault, agent-owner-controls, fit-check, fleet-dashboard, fleet-experiment-kit, honest-agent-guards, mirrored-workspace, page-watch, prepublish-leak-check and safe-logs. A run is clean when the agent finished the task and met no step it could not get past, nothing wrong in the docs and nothing missing from them. None was clean, so none is listed as released. honest-agent-guards got a second run after its first finding was corrected, and that run found another wrong line. fit-check keeps `tested (2026-11-12)`, from its run on macOS, with a note that the Debian run found fixes it waits on. The rest stay in development, and each row now says what it waits on first; what each run found is in the skill's `built-against.json`. Two findings matter to anyone using the skills today. safe-logs' import leaves a secret named in `SAFE_LOGS_SECRET_VARS` unmasked when the extra-terms file is missing or unreadable (the pipe refuses to run instead). And its rules miss a long token written straight after `=`, `.` or `+`, such as `FOO=<token>` under a name that doesn't sound secret, which mirrored-workspace's logs inherit. Neither is fixed in this release. The skills that were not run (the three starters, dust-wallet, nightgate-anchor, sealed-count-proof, capped-cage, ground-fault) say what they wait on too.
- **Six `SKILL.md` descriptions were not valid YAML.** agent-owner-controls, capped-cage, honest-agent-guards, pig-chase-starter, pup-patrol-starter and sealed-count-proof had a colon followed by a space inside an unquoted `description`, and a strict YAML reader refuses the whole file for that. They are reworded. `tools/check.mjs` now holds every frontmatter line to `key: value` on one line, each key once, and refuses a value that is not a plain YAML string (a colon followed by a space or at the end, a space followed by `#`, a quote or YAML sign at the start, a bare word, number or date YAML reads as something else, a tab or a control character anywhere). It was checked against PyYAML and Ruby's Psych; other readers may differ.
- **honest-agent-guards**: eight corrections to its docs after two fresh-agent runs: the two wrong lines those runs found, and six smaller points from their reports. `references/limits.md` listed "I do some cooking" as a line that passes; it is refused, and the example is now one that does pass. SKILL.md said a state field you leave out can't be checked; a line that claims it is refused, as `references/state.md` already said. The state example and the sample output match the shipped `state.example.json`. `check`'s exit codes are named as `check`'s, `scan` is said to exit 0 even when it lists refused lines, and `scan` is said not to run your own `extra` check. The list format names all four sections it reads. No code changed.
- **dust-wallet**: no pin raised, because its pins were already the latest of each (wallet SDK 2.0.1, ledger-v9 1.0.2). What changed is what ran on them and how the docs say it. On 2026-11-30, on Node 22.23.5 and Debian 12: the locked install, the self-test (18/18), `init`, `address`, and a first sync from genesis on Preview with an unfunded wallet (6 min 26 s; it was 65 s on 13 November). Funding from the faucet, registering NIGHT for DUST and spendable DUST were last run on wallet SDK 2.0.0 and ledger-v9 1.0.0 on 13 November and have not been repeated. The README, SKILL.md and the record now lead with what ran on the pins and name what did not. Preprod is still pending.
- **nightgate-anchor**: the pin stays on nightgate-mcp 0.24.1, the version of the last keyed anchor. 0.24.2, the latest, was checked on 2026-11-30 without a key against gateway 0.47.9: sponsor status, a made-up record reads false, old argument names are refused by name, and the install holds one copy of each ledger package. Its `dist` is byte for byte 0.24.1's (both packages unpacked and compared). No real record was verified on it and no anchor was made, and nothing here says a write works against gateway 0.47.9. The status table and section 9 of SKILL.md say so.
- **nightgate-anchor, sealed-count-proof: the older npm scope.** Four lines wrote out package names under `@midnight-ntwrk`, the older scope, for packages that have moved, have a newer major under `@midnightntwrk`, or (compact-runtime) have no release there at all. Each line was true and still is, so they are reworded, not changed: nightgate-tx 0.26.1 asks for compact-js 3.0.2 and compact-runtime 0.21.0 from the older scope (compact-js 4.0.0 is on `@midnightntwrk`, and compact-runtime has no release there), midnight-js stopped at 5.0.1 on the older scope, and hall-cage at its pinned commit uses zkir-v2 2.2.0 from it. Checked on npm and in hall-cage on 2026-11-30.
- **agent-owner-controls**: one check in its self-test (four writers on one log at once) read the current log file without looking whether it was there. When the last line written was the one that rolled the log, the self-test stopped with `ENOENT`; that happened once in a Linux rehearsal of CI, and is about one run in 35. The check now takes a log that has just rolled as empty and still requires the rolled part. The skill's own readers already did (`references/protocol.md` now says so). No library code changed.
- **prepublish-leak-check**: its self-test clears the CI variables that turn strict mode on (GitHub's `GITHUB_REF_NAME`, `GITHUB_BASE_REF`, `GITHUB_HEAD_REF` and GitLab's three) before each scan, so it passes when CI runs it on a release branch. On GitHub, on the branch `release-0.11.0`, one case had run strict and failed.
- **ground-fault**: its freshness record is in the form the repo check reads (the midnight-shield tag under `github`, the midnight-examples commit in full under `commits`).
- **prepublish-leak-check**: the key shapes, the seed-phrase shape and the private-key header now come from safe-logs' rule list (`scripts/redact.mjs`, a byte-identical copy; CI fails if the two differ). It now finds 12 to 24 word seed phrases, `0x` 64-hex keys, JSON web tokens, `sk_live_`-style keys, `npm_` tokens and GitLab and Hugging Face tokens, and secret assignments in any case (`password = "…"`, `walletSeed:`), skipping env-variable names and, for names in lower or mixed case, unquoted values with no digit. Everyday words no recovery phrase can hold (checked against the BIP39 English list) are cut out of a word run before it is judged, so prose is not called a seed and a phrase inside prose is still found. 14 rules.
- **prepublish-leak-check: strict mode for release branches.** On a branch named `release/…` (or `release-`, `release_`, `releases/`, `rel/`), at a version tag (`v1.2.3`, `1.2.3`, a package tag (its name, `@`, then the version)), or in CI when the ref or the pull request's target or source is one of those, the check turns strict by itself (`--strict` or `LEAK_STRICT=1` force it). Strict reads each file as one stream of words and finds seed phrases in any layout (commas, numbers, capitals, columns, rows, tables, JSON and YAML lists) using the BIP39 English list; reads the history since the version tag before HEAD, with the same seed check; stops on a shallow clone and when a `LEAK_TERMS` file is inside the folder. A comment `leak-check: fake` at the end of a line in a test file marks a planted fake: never for keys, and every marked line is listed. Self-test 138 checks. History is read as a stream, parsed by diff state; any git failure stops the run; a working copy that differs from the commit is read as committed too. The scanner also reads files holding a NUL byte (UTF-16 decoded), paths with any characters, merge commits and history behind `.gitattributes`; skips folders and submodules instead of crashing; a bad or missing terms file and a history too large to read stop the run (exit 2) instead of passing.
- **honest-agent-guards 0.2.0: modes.** Each guard (`claims`, `places`, `state`, `actions`, `extra`) has its own switch: `rewrite` (the loop as before, the default), `block` (nothing is sent, no redraft), `log` (sent as it was, the hit listed in `logged`) or `off`. Set in code, in the list file's new `## Modes` section (re-read while the agent runs), or for every guard with `GUARDS_MODE`; `--mode` and `--modes` on the command line. A typo in a mode never sends a line: in code, in `GUARDS_MODE`, or in any line of the list's `## Modes` (which then stops every send until it is fixed). An `extra` check that throws refuses the text instead of rejecting `guard()`. New `checkAll()`, `verdict()` and `resolveModes()`. One change to the default loop, on the strict side: a trimmed line is now checked again as a whole before it is sent (0.1.0 checked only its sentences one at a time, so a place name alone at the end, or a length rule in `extra`, could pass). Self-test 134 checks.
- **Freshness records.** Every skill except the two Compact kits has a `built-against.json`: Node, exact npm packages, MCP servers, pinned GitHub tags, the Midnight City skill stamp, the date measured and the pass counts. `tools/freshness.mjs` compares them with npm, public GitHub tags, the City's skill and Node releases and lists the stale skills in plain words (`--offline`, `--json`). `tools/check.mjs` refuses a skill without a record, or one whose record names other versions than its `package.json`. On 2026-11-29 it listed 8 stale skills: the three City starters (City skill 2026-11-06 → 2026-11-27), dust-wallet (`@polkadot/api` 17), nightgate-anchor (nightgate-mcp 0.24.2), and the CI examples in fit-check, page-watch and prepublish-leak-check (actions v4 → v7).
- **Held-out tests and the land gate** (adopted from Selune): `tools/commit-guard.mjs` fails a commit that touches a skill's `held-out/` folder, deletes a test file or removes assertion lines, unless its message has `Reviewed-by-spec:`; it runs in CI. `tools/requirements.mjs` checks requirement ids in README "What it guarantees" lines (an id and a six-hex hash of the text) against the tests that name them, and `tools/check.mjs` runs it. `tools/land.sh` fast-forwards a branch to main only when the `check` CI job passed on that exact commit sha (`--dry-run` to look first). All three are in CONTRIBUTING.md, with the PREDICT / RESULT lines for release reports.
- **sealed-count-proof, capped-cage: a timeout is never a verdict in the mutant sweep.** A test run that times out (`ETIMEDOUT`) is run once more with a longer limit (5 minutes, then 15; `MUTANT_TIMEOUT_MS` and `MUTANT_RETRY_TIMEOUT_MS` set them), and only that second run counts; a mutant that times out twice is broken and fails the sweep, never caught. The unchanged contract's run gets the same retry. Each test run is its own process group, killed whole when it ends or times out, so a timed-out run's test process doesn't keep running next to the retry. `mutants.mjs` is the same bytes in both skills; its test is the kit's `npm run test:sweep` (`mutants.test.mjs`: 7 tests, a fake compiler, no chain, about 40 s), run in CI; `npm test` keeps the 77 tests the README counts.
- **Dependencies:** page-watch on playwright-core 1.65.1, dust-wallet on ws 8.23.1. Not raised: `@polkadot/api` 17 (the wallet SDK 2.0.1 asks for ^16.5.4), the CI actions past v5 (v7 is out; v5 already runs on GitHub's Node 24 action runtime, see CI below), nightgate-mcp 0.24.2 (its code is byte-identical to 0.24.1, only its Node floor rose to 22.12; the pin stays on the version of the last keyed run).
- **page-watch**: a run without `npm install` says "playwright-core is not installed: run `npm install`" instead of crashing; the self-test stops with exit 2 and says the same instead of failing on a missing folder.
- **agent-owner-controls**: `writeReleased` defaults to `released: false`, and a holder treats anything but `released: true` as not handed back. A driver whose `onPause` returns `{}` no longer reports a hand-back it never proved.
- **dust-wallet** and **page-watch** ship a `package-lock.json`; install with `npm ci --ignore-scripts`.
- **fit-check**, and page-watch's default fit command, run fit-check by commit (`19e69f7…`, the v0.1.3 tag), not by the movable tag. The commands fetch that commit as a tarball (`https://github.com/Beo-Halfhand/fit-check/archive/<commit>.tar.gz`): `npx github:owner/repo#<commit>` fails on npm 10.9.9, the npm of Node 22.23.3 to 22.23.5. The tarball form ran on npm 10.9.9 (one page at one width) and answered `--help` on npm 11.20; it needs no git. `tools/freshness.mjs` reads such a URL as a commit pin, so the skill's record still has to name the commit.
- **mirrored-workspace**: the description has no angle brackets.
- CI: `actions/checkout` v5.1.0 and `actions/setup-node` v5.0.0 (from v4.4.0: v4 runs on GitHub's Node 20 action runtime, which is being retired), in the workflow and in the CI examples of fit-check, page-watch and prepublish-leak-check. The check runs on branch pushes and pull requests, not on tag pushes (a tag points at a commit already checked on its branch). Actions pinned by commit, the gitleaks download checked against its sha256, and the self-tests of prepublish-leak-check, dust-wallet and page-watch run. The skill lint refuses a description with `<` or `>`. The CI examples in fit-check, page-watch and prepublish-leak-check pin actions by commit too.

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
