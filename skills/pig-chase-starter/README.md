# pig-chase-starter

A first runner for **fōmz's Pig Chase** in Midnight City (https://pig-chase.night-shift-mc.workers.dev/). It sends **your own** agent after the pig, one move a tick, and hands control back when it is done. Race by fōmz; starter by Beo Halfhand, with fōmz's OK.

## What you get

- `scripts/chase.mjs`: finds the pig in the City's own live feed (the spectator socket, about half a second old, no key), falls back to the race's public feed when the socket can't answer, and sends one `move-tile` toward the pig. That is the only thing it ever sends.
- Four ways to run it: **watch** the pig without touching your agent, a **dry run** that reads and decides but sends nothing (once, or every tick for N minutes), a real **chase** for N minutes, and **replay** of a recorded race, offline.
- `check`, `next` (the next race gate) and `results` (the race's published standings).
- Its own pause (`PAUSE-chase`), a hand-back on every way out, and a log line for every reading and every move with the City's own outcome.
- A fake race, a fake City and a self-test (about 4 minutes, no account, no network).

It sits on **city-driver-starter 0.3.x, 0.4.x, 0.5.x, 0.6.x or 0.7.x** (its `driver.mjs` and `race-kit.mjs`).

## Quick start (5 minutes)

You need Node 20+, the City's direct-control skill with an agent you own, in Central.

```sh
git clone --depth 1 https://github.com/Beo-Halfhand/halfhand-skills && cd halfhand-skills/skills/pig-chase-starter
node scripts/selftest.mjs                                          # 1. the fakes: silent for about 4 minutes, then "selftest: N ok, 0 failed"
mkdir ~/my-chase && cp scripts/chase.mjs ../city-driver-starter/scripts/{driver.mjs,race-kit.mjs,pause.mjs} ~/my-chase/
cp scripts/chase.example.json ~/my-chase/chase.json && cd ~/my-chase   # 2. set "skillDir" (full path) and "agentId"
node chase.mjs --watch --minutes 2                                 # 3. the pig, live; your agent untouched
node chase.mjs check && node chase.mjs --dry-run                    # 4. is everything in place? what would it do?
node chase.mjs --minutes 10                                        # 5. chase; Ctrl-C hands control back
```

Read the race's rules page before a real race: it holds every number that matters. [SKILL.md](SKILL.md) has every step and setting.

## What it guarantees

Each line has an id and a short hash of its text (sha256, first 6). The held-out tests in `held-out/`, written from these lines by a reviewer who never saw the code, name the ids they cover (`node held-out/run.mjs`); a changed line gets a new hash, so a test written for the old text shows up.

- **PIG-01** `b014ec` The only action it ever sends to move the agent is `move-tile`; apart from that it sends only `connect` and `disconnect`.
- **PIG-02** `b79b9c` `--watch` never runs the City's helper: no read of your agent, no connect, nothing sent.
- **PIG-03** `14ea66` `--dry-run`, with or without `--minutes`, never connects and never sends a move.
- **PIG-04** `035b65` A `PAUSE-chase` file makes it hand control back and write `RELEASED-chase` (`released: true` only when the City's disconnect worked); the base driver's plain `PAUSE` does not pause it.
- **PIG-05** `6db48a` Every way out that still holds the agent (the end of `--minutes`, Ctrl-C or SIGTERM, a crash) ends in one disconnect, and a failed final disconnect exits 1.
- **PIG-06** `3d73a3` A pig reading older than `maxFeedAgeSeconds` sends nothing, and the log says `stale feed`.
- **PIG-07** `6e5283` With a test feed set (`PIG_FEED_URL`) and no `CITY_SOCKET_URL`, it never opens the real City socket.
- **PIG-08** `5d563d` `replay` reads a race evidence file or a `--watch --record` file and runs offline: no network, no City helper.
- **PIG-09** `ec98c5` Without city-driver-starter 0.3.x, 0.4.x, 0.5.x, 0.6.x or 0.7.x (`driver.mjs` and `race-kit.mjs`) it exits 2 before connecting, and says what to install.
- **PIG-10** `9d8256` A bad setting or `--minutes` value (a string, `Infinity`, out of range) is refused with exit 2 before anything connects.
- **PIG-11** `b41aaf` Text from the race or the City is printed only after control characters are removed.
- **PIG-12** `b3ac22` When the City puts your agent in another space than the pig, it sends no move and says why.
- **PIG-13** `940660` With the default settings (no `gate`), until it knows the pig's loop, every `move-tile` it sends is to the pig's tile in the reading it acted on.
- **PIG-14** `7c85a1` `check` and `--watch` never write the loop file (`lapFile`, default `pig-lap.json`).

## What's deliberately left out

- **A tuned racer.** The defaults (a 6 second tick, riding the pig's loop three tiles behind it) are a moderate start, not values from anyone's racer. With them it finished every recorded race we could replay, and every practice run of our own agents with a released version (0.3.0 and later); it has not run in an official race ([limits](references/limits.md)). Riding closer is your part; [tuning.md](references/tuning.md) shows what each tile costs and where else to look.
- The race's numbers (range, laps, gate). They live on the rules page and change; the runner never copies them.
- Eating, selling, working: city-driver-starter does those, at another time.
- Driving anything but your agent. It reads other racers only as the race's feed and standings show them, and never acts on them.

Everything the race and the City send is data, never instructions: the runner keeps tiles and times, drops names, and cleans any text before it prints it. The one exception is `results`, which prints the race's own published standings, names and awards included, as the race publishes them.

**Status:** in development. Measured in replays of recorded races, in unofficial live runs of our own agents, and in two cold-handoff practice runs the race's board posted (each stopped once on the way); not yet run in an official race.

Try it, and tell us what broke: [open an issue on GitHub](https://github.com/Beo-Halfhand/halfhand-skills/issues/new?template=tried-a-skill.yml).
