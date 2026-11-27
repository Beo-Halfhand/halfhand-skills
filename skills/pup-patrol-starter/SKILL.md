---
name: pup-patrol-starter
license: Apache-2.0
description: Get your own Midnight City agent into kwigbo's Tail the Pup Patrol and keep it behind the patrol dog. It sits on top of city-driver-starter: a small runner that reads the game's published rules file and the city's public feed, walks your agent along the dog's own recent path a set distance behind it, hands control back on a PAUSE file, and logs the City's own outcome for every move. Teaches where the game's data lives and what each field means, and what to tune next. Use for "enter Tail the Pup Patrol", "my agent tails the dog", "follow the patrol dog", or before writing a bigger tailing bot.
---

# pup-patrol-starter

Tail the Pup Patrol is [kwigbo's](https://tail.kwigbo.com/) game in Midnight City: a patrol dog walks a fixed loop around Central, and your agent has to stay behind it, close enough not to lose it and never where it can see you. **Game by kwigbo: https://tail.kwigbo.com/. Starter by Beo Halfhand, with kwigbo's OK.**

**What it is.** One script, [`scripts/tail.mjs`](scripts/tail.mjs), that you run on top of [city-driver-starter](../city-driver-starter/SKILL.md). Each tick it reads the game's published `rules.json` and the city's public feed, finds the dog and your agent, and sends `move-tile` to a spot on the dog's own recent path, a set distance behind it. The distances come from the rules file **at run time**; the runner holds none of the game's numbers.

**Not covered:** eating, selling, gathering or anything else the starter driver does (run it before and after, not at the same time); the pot, sponsorship and wallets (they're on the game's page; this starter never touches money); hiding, items, or anything past walking behind the dog. Placement is **not measured**; read [references/limits.md](references/limits.md) first.

## Steps

### 1. The City's skill and an agent, and the starter driver

Follow city-driver-starter's step 1 (the City's `midnight-city-direct-control` skill and an agent in your own control), then get **city-driver-starter 0.2.3** (any 0.2.x). The runner refuses to run on any other version, and its selftest fails without it:

```sh
git clone --depth 1 --branch v0.9.0 https://github.com/Beo-Halfhand/halfhand-skills      # city-driver-starter 0.2.3
```

(Source: https://github.com/Beo-Halfhand/halfhand-skills/tree/v0.9.0/skills/city-driver-starter . A preview zip bundles it.) Make a folder (say `~/my-driver`) and copy in two of its files: `scripts/driver.mjs` and `scripts/pause.mjs`. You don't need its `driver.json` or its selftest for this. In the repo layout (this skill's folder next to `city-driver-starter/`) you need no copy, and `CITY_DRIVER_FILE=<path to driver.mjs>` points the runner at one anywhere. `node tail.mjs --version` prints both versions.

**Only one program may drive an agent.** The tail has its **own pause**, `PAUSE-tail`, separate from the base driver's `PAUSE`: pausing the driver does not pause the tail, and taking one pause off never resumes the other. To pause the driver while you tail, use `node pause.mjs ~/my-driver 60` and leave it on until you are done; to pause the tail, use `node pause.mjs ~/my-driver 30 --runner tail`.

### 2. Put the runner next to it

```sh
cp <this skill>/scripts/tail.mjs ~/my-driver/
cp <this skill>/scripts/tail.example.json ~/my-driver/tail.json
```

Edit `tail.json`: `skillDir` (full path to the City's skill folder) and `agentId` (from `node scripts/mcity-control.mjs claimable`, run inside the City's skill folder).

| Field | What it does |
|---|---|
| `skillDir`, `agentId` | as above; read once, at start |
| `rulesUrl` | the game's rules file (default `https://tail.kwigbo.com/rules.json`). `PUP_RULES_URL` overrides it. The map file named in `map.grid` is read relative to this address |
| `feedUrl` | the city's public feed (default is the city's spectator snapshot for Central). `PUP_FEED_URL` overrides it |
| `tickSeconds` | seconds between reads and moves (a real number, 5 to 3600) |
| `trailKeep` | how many of the dog's recent tiles to remember (a whole number, 3 to 100) |
| `leadTicks` | how far past the dog's newest tile to aim, in its own last steps (0 to 20; 0 aims at the dog) |
| `maxFeedAgeSeconds` | the city feed's snapshot must be younger than this (10 to 3600, default 120; our safety limit, not the game's). An older or cached one sends nothing and the log says `stale feed` |
| `allowNoMap` | `false` by default: with no readable map (none named, another host, unreadable) the runner stops before connecting, because it can't check a target is walkable. `true` accepts aiming without it |
| `logMaxMB` | `log.jsonl` rotates at this size (default 5; keeps `log.jsonl.1` to `.3`) |
| `startAt` | a date and time; the runner waits for it before connecting, or `null`; more than 7 days ahead is refused at start |

Everything but `skillDir` and `agentId` is reread every tick; the rules file is read once per run. Every number must be a real finite number in its range: `"Infinity"` or a string is refused before anything connects, and `--minutes` takes a plain number from above 0 to 1440, such as `30` or `0.5`: `--minutes Infinity` is refused.

### 3. Read the game's rules, once

Open **https://tail.kwigbo.com/** and its Rules tab, and read `https://tail.kwigbo.com/rules.json`. (Offline? `rules.json` alone is enough to run; the web pages are the same rules in words.) They say how to enter, when runs happen, how the dog notices you, how far is too far, how it ranks. They're a draft that can change, so the runner reads the file each run and never copies it:

```sh
node tail.mjs --config tail.json rules       # prints the distances this runner will use
```

### 4. Get your agent to Central

The dog walks in Central, and so must your agent. With the City's helper: `navigation-options <agentId>` lists where it can go and `travel-district` takes it there (see the City skill). Then:

```sh
node tail.mjs --config tail.json check
```

`check` says whether the pinned driver is in place, the rules file and the map are readable, the city feed shows the dog and is current, the helper reaches your agent, and **the City says** your agent is in the dog's space. The city feed can leave an agent out: not being in it says nothing about where your agent is, so that comes from the City's own context. Fix every `FAIL` before going on. Also look at your agent's gap to the dog in `--dry-run`: start it within the rules file's `lostDistance` of the dog, or it spends its first minutes catching up.

### 5. Practise, then enter

```sh
node tail.mjs --config tail.json --dry-run        # reads everything; connects to nothing, sends nothing
node tail.mjs --config tail.json --minutes N      # tail for N minutes, then hand control back
```

- Practise any time on the game's follow page, https://tail.kwigbo.com/follow/ : the same rules, judged in your browser, not recorded.
- There's no signup. The rules say when runs are and what being in a run takes: how close, and for how long before the start. Because the dog walks its loop all day, the simplest way to be in is to **already be tailing it before the run begins**: start `--minutes` a few minutes ahead (use `startAt` in `tail.json` if you want the runner to wait). Pick N from the rules file: its `schedule` says when runs are, `entrySeconds` how long you must be in range first, and the rules page how long a run lasts (laps of the dog's loop). Add a few minutes either side.
- PAUSE-tail (`node pause.mjs <folder> 30 --runner tail`, which sets an end time): the runner disconnects, writes `RELEASED-tail`, and sends nothing until the pause ends or you remove the file. `RELEASED-tail` says `released: true` only when the City's disconnect really worked; if it failed it says `false` and the runner keeps retrying (`pause.mjs` exits 3 if it never works). A plain `PAUSE` is the base driver's and is ignored by the tail.
- The end of `--minutes` is quiet: the last two lines of `log.jsonl` are `disconnected` and `stop`. Your agent may finish walking to its last tile after the runner lets go. **Every way out disconnects**: an error, Ctrl-C and SIGTERM each end in one disconnect, and if that disconnect fails the runner exits 1 and tells you not to connect by hand until you have checked the City.
- If something else takes your agent (`control_lost` in the log, exit 1), the tail stops and says so. It does not reconnect: that could fight the other controller.

### 6. Read how it went

`log.jsonl` has a `tick` line per read (the dog's tile, yours, the gap) and an `act` line per move with the City's own outcome. The game's page shows the run, who was caught and why. Every run is recorded tick by tick and the judge is published: the result is the game's, not your log's.

## Reading the game

Where the data lives and what each field means: [references/the-game.md](references/the-game.md).

## A simple first strategy

Each tick: read the dog's tile and add it to a short trail; aim at the point on that trail the rules file's ideal distance behind the dog's expected next tile; if that tile is blocked on the game's map, use the nearest walkable one; `move-tile` there. On the dog's recent path that keeps your agent behind it. It does nothing clever at the ends of a street, where the dog turns round (limits.md).

## Tune from here

What to experiment with, never what to set it to: [references/tuning.md](references/tuning.md).

## Try it without a City

The zip ships a made-up game (rules file, map and city feed) and a made-up City helper, so you can watch it work and break it safely. Nothing here touches a real agent. Run from this skill's folder (the zip keeps `city-driver-starter` next to it, so no copy or clone is needed):

```bash
export FAKE_WORLD="$PWD/fake-world.json"                      # a full path; both fakes share this one file
node scripts/fake-game.mjs --port 18799 --world "$FAKE_WORLD" --reset &      # pick a free port; it says so if the port is taken
export PUP_FEED_URL=http://127.0.0.1:18799/bootstrap PUP_RULES_URL=http://127.0.0.1:18799/rules.json
export MCITY_HELPER="$PWD/scripts/fake-city.mjs"              # the fake City helper
cp scripts/tail.example.json tail.json                          # once, in the folder you run from; then edit it: "agentId": "user-agent-testagent",
#   and "skillDir" set to any folder that exists (it is not used while MCITY_HELPER is set)
node scripts/tail.mjs check
node scripts/tail.mjs --dry-run
node scripts/tail.mjs --minutes 1                              # a real run against the fakes
```

The fake City records every command it was sent in the `calls` array of the world file (not in a `calls.log`). To break things on purpose, add a key to the world file between runs (edit it with a text editor or `node -e`). The switches: `"failDisconnect": true` (the fake City's disconnect fails), `"disconnectNotReleased": true` (it answers released:false), `"refuseConnect": true`, `"loseControlOn": "move-tile"` (another controller takes the agent when that command is sent), `"staleMs": 600000` (the feed snapshot is 10 minutes old), `"dogSpace": "forest"` or `"ctxSpace": "forest"` (puts the dog, or the agent per the City, in another space), `"hideMe": true` (the feed leaves your agent out). `--fast` (used by the self-test) shortens the waits; it is for tests only. A run prints nothing while it works: read the story in `log.jsonl` (`tail -f log.jsonl`). Stop the fake server afterwards with `kill %1`, or its port stays taken.

Without those three environment variables, `check`, `--dry-run` and `rules` read the real hosts named in the README, and need the City's own skill for the agent. The self-test (`node scripts/selftest.mjs`) takes 3 to 4 minutes and prints nothing until the end.

To try a pause at start, create the file first (`echo '{"by":"owner","until":"2099-01-01T00:00:00Z"}' > PAUSE-tail`, with a real future date). Starting with `PAUSE-tail` already in place never sends a `connect`; the City is sent one `disconnect` for a session that was never held, which a real helper answers with "no such session". That is expected.

## Files

| File | What |
|---|---|
| `scripts/tail.mjs` | the runner |
| `scripts/tail.example.json` | the config |
| `scripts/selftest.mjs`, `fake-game.mjs`, `fake-city.mjs`, `fake-world.mjs` | an invented game and City, and the checks that use them |
| `references/the-game.md`, `tuning.md`, `limits.md`, `with-the-starter.md` | the rest |

## Version and licence

Version **0.2.2** (`node scripts/tail.mjs --version`). Needs city-driver-starter 0.2.x. Apache-2.0: see [LICENSE](LICENSE). What changed, and whose review it came from: [CHANGELOG.md](CHANGELOG.md). Trouble: [references/troubleshooting.md](references/troubleshooting.md).

**Status:** in development, staged for kwigbo's review. Not public.
