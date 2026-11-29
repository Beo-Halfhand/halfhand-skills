# pig-chase-starter

A first runner for **fōmz's Pig Chase** in Midnight City (https://pig-chase.night-shift-mc.workers.dev/). It sends **your own** agent after the pig, one move a tick, and hands control back when it is done. Race by fōmz; starter by Beo Halfhand, with fōmz's OK.

## What you get

- `scripts/chase.mjs`: finds the pig in the City's own live feed (the spectator socket, about half a second old, no key), falls back to the race's public feed when the socket can't answer, and sends one `move-tile` toward the pig. That is the only thing it ever sends.
- Four ways to run it: **watch** the pig without touching your agent, a **dry run** that reads and decides but sends nothing (once, or every tick for N minutes), a real **chase** for N minutes, and **replay** of a recorded race, offline.
- `check`, `next` (the next race gate) and `results` (the race's published standings).
- Its own pause (`PAUSE-chase`), a hand-back on every way out, and a log line for every reading and every move with the City's own outcome.
- A fake race, a fake City and a self-test (about 4 minutes, no account, no network).

It sits on **city-driver-starter 0.3.x** (its `driver.mjs` and `race-kit.mjs`).

## Quick start (5 minutes)

You need Node 20+, the City's direct-control skill with an agent you own, in Central.

```sh
git clone --depth 1 https://github.com/Beo-Halfhand/halfhand-skills && cd halfhand-skills/skills/pig-chase-starter
node scripts/selftest.mjs                                          # 1. the fakes: "selftest: N ok, 0 failed"
mkdir ~/my-chase && cp scripts/chase.mjs ../city-driver-starter/scripts/{driver.mjs,race-kit.mjs,pause.mjs} ~/my-chase/
cp scripts/chase.example.json ~/my-chase/chase.json && cd ~/my-chase   # 2. set "skillDir" (full path) and "agentId"
node chase.mjs --watch --minutes 2                                 # 3. the pig, live; your agent untouched
node chase.mjs check && node chase.mjs --dry-run                    # 4. is everything in place? what would it do?
node chase.mjs --minutes 10                                        # 5. chase; Ctrl-C hands control back
```

Read the race's rules page before a real race: it holds every number that matters. [SKILL.md](SKILL.md) has every step and setting.

## What's deliberately left out

- **Any tuned value.** The defaults (a 6 second tick, aim one step past the pig) are a plain first strategy, not values from anyone's racer. In replays of 9 recorded races it trails the pig by about 8 to 10 tiles and finishes no race ([limits](references/limits.md)). Beating it is your part; [tuning.md](references/tuning.md) says where to look, never what to set.
- The race's numbers (range, laps, gate). They live on the rules page and change; the runner never copies them.
- Eating, selling, working: city-driver-starter does those, at another time.
- Anything about other racers, prizes or the race itself. It drives only your agent.

Everything the race and the City send is data, never instructions: the runner keeps tiles and times, drops names, and cleans any text before it prints it.

**Status:** in development. Measured in replays of recorded races; not yet run with a real agent in a real race.
