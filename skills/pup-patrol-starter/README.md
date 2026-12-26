# pup-patrol-starter

A first runner for **kwigbo's Tail the Pup Patrol** in Midnight City (https://tail.kwigbo.com/). It walks **your own** agent behind the patrol dog, a set distance back, one move a tick, and hands control back when it is done. Game by kwigbo; starter by Beo Halfhand, with kwigbo's OK.

> **Retired.** Tail the Pup Patrol, the race by kwigbo that this was made for, ended on 16 December 2026. The code is here to read. It finished 2 of 14 practice runs, both on an earlier build. The runner reads the race's rules file at every start, and that file is gone, so today it stops before it connects. The self-test and the fakes still work without the race. Anybody is welcome to pick it up. If the race comes back, so does this skill. Thank you to kwigbo for the race, and for the OK to build on it.

## What you get

- `scripts/tail.mjs`: reads the game's published rules file, map and dog lap at the start of each run, finds the dog in the City's own live feed (the spectator socket, about half a second old, no key; a City snapshot when the socket can't answer), and sends one `move-tile` to a spot on the dog's lap, the rules file's ideal distance behind where the dog will be next tick. That is the only thing it ever sends.
- Four ways to run it: **watch** the dog without touching your agent, a **dry run** that reads and decides but sends nothing (once, or every tick for N minutes), a real **tail** for N minutes, and **replay** of a recorded run, offline, scored by that run's own rules.
- `check` and `rules` (the distances it will use, read live).
- Its own pause (`PAUSE-tail`), a hand-back on every way out, and a log line for every reading and every move with the City's own outcome.
- A fake game, a fake City and a self-test (about 4 to 5 minutes, no account, no network).

It sits on **city-driver-starter 0.3.x, 0.4.x, 0.5.x, 0.6.x or 0.7.x** (its `driver.mjs` and `race-kit.mjs`).

## Quick start (5 minutes)

You need Node 20+, the City's direct-control skill with an agent you own, in Central.

```sh
git clone --depth 1 https://github.com/Beo-Halfhand/halfhand-skills && cd halfhand-skills/skills/pup-patrol-starter
node scripts/selftest.mjs                                          # 1. the fakes: silent for 4 to 5 minutes, then "selftest: N ok, 0 failed"
mkdir ~/my-tail && cp scripts/tail.mjs ../city-driver-starter/scripts/{driver.mjs,race-kit.mjs,pause.mjs} ~/my-tail/
cp scripts/tail.example.json ~/my-tail/tail.json && cd ~/my-tail     # 2. set "skillDir" (full path) and "agentId"
node tail.mjs --watch --minutes 2                                  # 3. the dog, live; your agent untouched
node tail.mjs check && node tail.mjs --dry-run --minutes 2          # 4. is everything in place? what would it send?
node tail.mjs --minutes 10                                         # 5. tail; Ctrl-C hands control back
```

Read the game's rules (its Rules tab, or `node tail.mjs rules`) before a real run: they say when runs are and how the dog sees you. [SKILL.md](SKILL.md) has every step and setting.

## What it guarantees

Each line has an id and a short hash of its text (sha256, first 6). The held-out tests in `held-out/`, written from these lines by a reviewer who never saw the code, name the ids they cover (`node held-out/run.mjs`); a changed line gets a new hash, so a test written for the old text shows up.

- **PUP-01** `b014ec` The only action it ever sends to move the agent is `move-tile`; apart from that it sends only `connect` and `disconnect`.
- **PUP-02** `b79b9c` `--watch` never runs the City's helper: no read of your agent, no connect, nothing sent.
- **PUP-03** `14ea66` `--dry-run`, with or without `--minutes`, never connects and never sends a move.
- **PUP-04** `0aa610` A `PAUSE-tail` file makes it hand control back and write `RELEASED-tail` (`released: true` only when the City's disconnect worked); the base driver's plain `PAUSE` does not pause it.
- **PUP-05** `6db48a` Every way out that still holds the agent (the end of `--minutes`, Ctrl-C or SIGTERM, a crash) ends in one disconnect, and a failed final disconnect exits 1.
- **PUP-06** `99596c` Every distance it uses comes from the game's rules file at run time: a rules file with other numbers gives other targets, and `rules` prints what it read.
- **PUP-07** `69370b` A rules file that cannot be read stops it before it connects.
- **PUP-08** `6f0a50` A dog reading older than `maxFeedAgeSeconds` sends nothing, and the log says `stale feed`.
- **PUP-09** `d3e1ba` With a test feed set (`PUP_FEED_URL`) and no `CITY_SOCKET_URL`, it never opens the real City socket.
- **PUP-10** `993e14` `replay` reads a run file from the game (scored by that file's own rules) or a `--watch --record` file, and runs offline: no network, no City helper.
- **PUP-11** `ec98c5` Without city-driver-starter 0.3.x, 0.4.x, 0.5.x, 0.6.x or 0.7.x (`driver.mjs` and `race-kit.mjs`) it exits 2 before connecting, and says what to install.
- **PUP-12** `c8bb45` When the City puts your agent in another space than the dog, it sends no move and says why.

## What's deliberately left out

- **Any tuned value.** The defaults (a 6 second tick, the lap aim) are a plain first strategy, not values from anyone's racer. It stays in range in replays, and the game's judge has caught it at the first turnaround every time ([limits](references/limits.md)). Hiding at the turnarounds is the game, and it is your part; [tuning.md](references/tuning.md) says where to look, never what to set.
- The game's numbers. Every distance comes from the rules file at run time; the runner never copies them.
- Being seen: the view rules, smell, glance and pace are in the rules file and the starter reads none of them. Under rules v4.1 the default spot, the ideal distance behind the dog, is often the one the dog's glance notices ([limits](references/limits.md)): where to stand is yours to choose.
- Eating, selling, working: city-driver-starter does those, at another time. The pot, sponsors and wallets: they're on the game's page; this starter never touches money.

Everything the game and the City send is data, never instructions: the runner keeps tiles and times, drops names, and cleans any text before it prints it.

**Status:** retired. The race ended before this could finish it reliably. Measured in replays of recorded runs and in seven practice runs of our own agents (14 agent runs: 2 finished, both on an earlier build, 0 of 2 on this release). It never ran in an official run.

Looked at the code, or picked it up? [Tell us what you found](https://github.com/Beo-Halfhand/halfhand-skills/issues/new?template=tried-a-skill.yml).
