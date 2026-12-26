# Troubleshooting

Start with `tail -20 log.jsonl` (lines from this runner have `"runner":"tail"`) and the exit code. The driver's [log-format.md](../../city-driver-starter/references/log-format.md) explains the shared lines.

| Exit code | Means |
|---|---|
| 0 | ended normally (time was up, Ctrl-C, SIGTERM) and control was handed back |
| 1 | could not connect; **control was lost** (`control_lost`); the tail **crashed** (`crashed`); a reconnect's answer **could not be read** (`reconnect_unclear`); or the final disconnect **failed** (`disconnect_failed`); or `check` found a problem; or the rules file or the map could not be read; or `--dry-run` could decide nothing (a dead or stale feed, an unreadable agent) |
| 3 | the City's skill updated itself (`skill_updated`): the tail handed control back and stopped. Re-read the City's SKILL.md, then start it again |
| 2 | bad usage, config or `--minutes`, or **city-driver-starter is missing or the wrong version**. It says which, before connecting to anything |

| What you see | Why | What to do |
|---|---|---|
| "city-driver-starter is not installed", "found driver.mjs but not race-kit.mjs", or "is city-driver-starter X; this runner needs 0.3.x, 0.4.x, 0.5.x, 0.6.x or 0.7.x" | The pinned dependency is missing or the wrong version | Install 0.7.x: `git clone --depth 1 https://github.com/Beo-Halfhand/halfhand-skills`, copy `skills/city-driver-starter/scripts/driver.mjs`, `race-kit.mjs` (and `pause.mjs`) next to `tail.mjs`, or set `CITY_RACE_KIT_FILE`. `node tail.mjs --version` shows what it found |
| `feed_source` with `"source":"race-feed"` and a `why` | The City's socket was quiet, closed, refused, or off, so the dog came from `feedUrl`, the game's live file (about a second old) | Nothing, if it is now and then. If it is every tick: check your network; `check` shows the socket row. `citySocket: null` turns the socket off on purpose |
| `feed_source` with `"source":"city-snapshot"` and a `why` | As above, with `feedUrl` set to the City's snapshot (several MB, often some seconds old) | Nothing, if it is now and then. If it is every tick: check your network; `check` shows the socket row. `citySocket: null` turns the socket off on purpose |
| `wait` with "the feed sent a snapshot no newer than the last one I used" | A reading (from the game's live file or a City snapshot) was older, by the City's tick, than one already used (copies are not always in step) | Nothing: that reading is dropped, the next one is used |
| `read_failed` with "older (tick N) than a reading already used" | The socket sent a world older than one already used (rare; a restart of the City counts again from its new ticks) | Nothing, if it passes. If it goes on, stop and start the runner |
| `rate_limited` | The City answered "429 Too Many Requests" to a read | The runner waits at least a minute. Raise `tickSeconds` if it keeps happening |
| `replay` says "carries no rules file" or "holds no dog readings" | The file is not a run file from the game or a `--watch --record` file | Download a run file from the game's Runs tab; it carries its rules and map |
| "test mode: refusing to reach ..." | `CITY_STARTER_TEST=1` is set in your shell (the self-test sets it) | Unset it for real runs |
| `control_lost`, exit 1 | Another controller has your agent, or the one reconnect after your lease ran out was not granted | Find it and stop it. The tail does not reconnect on purpose: that could fight it |
| `reconnect_unclear`, exit 1 | The reconnect after your lease ran out timed out or printed junk, so the tail can't tell whether it took control, and stops | If the next line is `disconnected`, the agent is free. If it is `disconnect_failed`, check the City before you connect by hand |
| `lease_lost`, then `connected` | Your own lease expired (seen on a move, or on a read: `"on":"context"`); one reconnect is normal | Nothing |
| `wait` with "not connected (the reconnect failed)" | A reconnect after a pause failed for a passing reason | Nothing was sent. It tries again each tick; if it goes on, read the `connect_failed` line |
| `route` with `"ok":true` | The hiding route was planned around the dog's lap at your `followDistance` (at start, again when you change `followDistance`, and when a tile is refused or its 5 minutes are up: `leftOut` counts those) | Nothing |
| `route` with `"ok":false` and a `why` | No route could be planned: no lap file, no map, a rules file without the view rule this runner reads, or no tile out of sight at that distance somewhere on the lap | The runner follows the dog's path instead, which is easier to see. Try a `followDistance` nearer the game's ideal; if the game changed its rules, read its rules page |
| `note` with "no lap file", or `check` says `note lap readable: not found` | The game's `dog-lap.json` could not be read from next to the rules file | The runner aims from the trail it has seen, which falls behind the dog (limits.md). Check `lapUrl`; look at the game's page |
| `wait` with "stale feed" | The city feed's snapshot (its own `timestamp`) is older than `maxFeedAgeSeconds` by your clock: a cached copy, or your clock is wrong | Check your clock. Nothing was sent. Raise `maxFeedAgeSeconds` only if the feed really updates slowly |
| `wait` with "the City says my agent is in X; the dog is in Y" | The City puts your agent in another space | Move it with the City skill (`travel-district`), then `check` |
| `wait` with "cannot tell where it is" | Your agent is not in the city feed, and the City did not say which space it is in | Run `check`; read the agent with the City's helper |
| Moves but no `me` in `tick` lines | The city feed doesn't list your agent but the City says it is in the right space. The tail goes on without knowing its own tile | Normal. The feed is a filtered list |
| `read_failed` for `city feed` | The feed was down, or a coordinate or space name in it wasn't a plain tile | The `error` says which. Check the game's page; if its format changed, tell the game's owner and reread the-game.md |
| `RELEASED-tail` says `released: false` | The City's disconnect failed (or said `released: false`) when you paused | Don't connect by hand. The runner retries; the file turns `true` when it works. `pause.mjs ... --runner tail` exits 3 if it never does |
| `pause.mjs` says "no RELEASED" | The tail isn't running, or you paused the wrong program | Add `--runner tail`. A plain `PAUSE` is the base driver's |
| The driver and the tail both seem to act | Two programs are driving one agent | Pause the driver (`node pause.mjs <folder> 60`) before a tail, and leave it paused until you finish |
| `crashed` | An unexpected error; the runner still tried to hand control back (look for `disconnected`) | Read `error`; report it if it isn't your edit to `tail.json` |
| `config_error` | A bad edit of `tail.json`; the last good config is in use | Fix the file: numbers must be real numbers in range (no `"Infinity"`, no strings) |
| Exit 1 with "the rules file is missing or has an unusable …" | kwigbo's `rules.json` could not be read, or a distance in it isn't a finite number above 0 | Run `node tail.mjs --config tail.json rules`; read the Rules tab; if the format changed, tell the game's owner |
| Exit 1 "the game's map could not be read" | No map is named in the rules file, it is on another host (not followed), or it could not be read | Run `check`; read the Rules tab. If you accept aiming without a map, set `"allowNoMap": true` in `tail.json` |
| Exit 2 on `--minutes` | It must be a plain number from above 0 to 1440 (`30`, `0.5`) | e.g. `--minutes 30` |
| `log.jsonl.1`, `.2`, `.3` appear | Rotation at `logMaxMB` (default 5) | Expected |
| `act` with `"result":"not_awaited"` | A move went out without waiting and got no answer within 9 seconds, so the runner stopped asking; the next move replaces it | Nothing: most moves end this way. A confirmed move answers in about 4 to 8 seconds |
| `wait` with "4 moves still waiting for the City's answer" | Four moves sent in the last 9 seconds are still unanswered | Nothing, if it is now and then. Every tick: raise `tickSeconds` a little |
| `refused_tile` | The City answered "unreachable destination" for a tile on the route (something stands there for now, though the map calls it walkable). The runner leaves that tile and the eight round it out for 5 minutes and plans the route again (the next `route` line says how many tiles are `leftOut`) | Nothing, now and then. The same tiles again and again: the map is out of date, read the map again (`check`) |
| `backoff`, "resting after repeated failures" | Three moves in a row failed; it rests three ticks | Read the `reason` in the `act` lines |

## The other lines this runner writes

`start` (version, driver and kit versions, `mode`: `live`, `dry` or `watch`, minutes, the rules it read, whether it has the lap, whether the socket is on) · `feed_source` (where the dog reading came from changed, and why) · `tick` (the dog's tile, yours, the gap, the source) · `watch` (watch only: the dog's tile, the source, its age, your gap if listed) · `rate_limited` · `would` (a dry run: what it would send) · `act` (a move and the City's own outcome) · `config_ok` (a bad config is good again) · `stop` (the end, with `why` if it was a signal or lost control). `connected`, `disconnected`, `paused`, `released`, `resumed` and `connect_failed` are the driver's lines: see its log-format.md.
