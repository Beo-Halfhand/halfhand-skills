# Troubleshooting

Start with `tail -20 log.jsonl` (lines from this runner have `"runner":"chase"`) and the exit code. The driver's [log-format.md](../../city-driver-starter/references/log-format.md) explains the shared lines.

| Exit code | Means |
|---|---|
| 0 | ended normally (time was up, Ctrl-C, SIGTERM) and control was handed back |
| 1 | could not connect; `replay` found no readings inside the race; **control was lost** (`control_lost`); the chase **crashed** (`crashed`); a reconnect's answer **could not be read** (`reconnect_unclear`); or the final disconnect **failed** (`disconnect_failed`); or `check` found a problem; or `next` could not read the feed; or `--dry-run` could not read the feed or the City, or the feed was stale (it says which) |
| 3 | the City's skill updated itself (`skill_updated`): the chase handed control back and stopped. Re-read the City's SKILL.md, then start it again |
| 2 | bad usage, config or `--minutes`, or **city-driver-starter is missing or the wrong version**. It says which, before connecting to anything |

| What you see | Why | What to do |
|---|---|---|
| "city-driver-starter is not installed", "found driver.mjs but not race-kit.mjs", or "is city-driver-starter X; this runner needs 0.3.x, 0.4.x, 0.5.x, 0.6.x or 0.7.x" | The pinned dependency is missing or the wrong version | Install 0.7.x: `git clone --depth 1 https://github.com/Beo-Halfhand/halfhand-skills`, copy `skills/city-driver-starter/scripts/driver.mjs`, `race-kit.mjs` (and `pause.mjs`) next to `chase.mjs`, or set `CITY_RACE_KIT_FILE`. `node chase.mjs --version` shows what it found |
| `feed_source` with `"source":"race-feed"` and a `why` | The City's socket was quiet, closed, refused, off, or its reading was over 10 s old, so the pig came from the race's feed (several seconds older, and read once a tick until the socket is back) | Nothing, if it is now and then. If it is every tick: check your network; `check` shows the socket row. `citySocket: null` turns the socket off on purpose. The socket also starts again about every half hour for a fresh snapshot (`why` says so); the race feed covers the few seconds in between |
| `read_failed` with "no "guinea-pig" ... among the City's characters" | The City has no character by the name in `pigName` | The pig may be away or renamed: the race feed is used meanwhile. Look at the race page; set `pigName` if the City renamed it |
| `rate_limited` | The City answered "429 Too Many Requests" to a read | The runner waits at least a minute. Raise `tickSeconds` if it keeps happening |
| `--watch` prints nothing for a while | The first socket snapshot is several MB | Wait a few seconds. It needs no `skillDir` and never runs the City's helper |
| `replay` says "holds no pig readings" | The file is not an evidence file (`/api/races/race-<id>`) or a `--watch --record` file, or it is the compact copy (`?format=compact`), which `replay` can't read | `results` prints the evidence addresses; the race keeps only its last 7 of each kind |
| "test mode: refusing to reach ..." | `CITY_STARTER_TEST=1` is set in your shell (the self-test sets it) | Unset it for real runs |
| `control_lost`, exit 1 | Another controller has your agent (or a reconnect after your lease expired was refused) | Find it and stop it. The chase does not reconnect on purpose: that could fight it |
| `reconnect_unclear`, exit 1 | The reconnect after your lease ran out timed out or printed junk, so the chase can't tell whether it took control, and stops | If the next line is `disconnected`, the agent is free. If it is `disconnect_failed`, check the City before you connect by hand |
| `lease_lost`, then `connected` | Your own lease expired (seen on a move, or on a read: `"on":"context"`); one reconnect is normal | Nothing |
| `wait` with "not connected (the reconnect failed)" | A reconnect after a pause failed for a passing reason | Nothing was sent. It tries again each tick; if it goes on, read the `connect_failed` line |
| `wait` with "stale feed" | The feed's pig reading is older than `maxFeedAgeSeconds`, or the race last read the City long ago by your clock (a cached copy, a race that stopped reading, or your clock is wrong) | Check your clock; look at the race page. Nothing was sent. Raise `maxFeedAgeSeconds` only if the race really updates slowly |
| `wait` with "the City says my agent is in X; the pig is in Y" | The City puts your agent in another space | Move it with the City skill (`travel-district`), then `check` |
| `wait` with "cannot tell where it is" | Your agent is not in the race feed, and the City did not say which space it is in | Run `check`; read the agent with the City's helper |
| Moves but no `me` in `tick` lines | The race feed doesn't list your agent but the City says it is in the right space. The chase goes on without knowing its own tile | Normal. The feed is a filtered list |
| `read_failed` for `race feed` | The feed was down, or a coordinate or space name in it wasn't a plain tile | The `error` says which. Check the race page; if its format changed, tell the race's owner and reread the-race.md |
| `RELEASED-chase` says `released: false` | The City's disconnect failed (or said `released: false`) when you paused | Don't connect by hand. The runner retries; the file turns `true` when it works. `pause.mjs ... --runner chase` exits 3 if it never does |
| `pause.mjs` says "no RELEASED" | The chase isn't running, or you paused the wrong program | Add `--runner chase`. A plain `PAUSE` is the base driver's |
| The driver and the chase both seem to act | Two programs are driving one agent | Pause the driver (`node pause.mjs <folder> 60`) before a chase, and leave it paused until you finish |
| `crashed` | An unexpected error; the runner still tried to hand control back (look for `disconnected`) | Read `error`; report it if it isn't your edit to `chase.json` |
| `config_error` | A bad edit of `chase.json`; the last good config is in use | Fix the file: numbers must be real numbers in range (no `"Infinity"`, no strings) |
| Exit 2 on `--minutes` | It must be a plain number from above 0 to 1440 (`30`, `0.5`) | e.g. `--minutes 30` |
| `log.jsonl.1`, `.2`, `.3` appear | Rotation at `logMaxMB` (default 5) | Expected |
| `act` with `"result":"not_awaited"` | A move went out without waiting and got no answer within 9 seconds, so the runner stopped asking; the next move replaces it | Nothing: about half of all moves end this way. A confirmed move answers in about 4 to 8 seconds |
| `wait` with "4 moves still waiting for the City's answer" | Four moves sent in the last 9 seconds are still unanswered | Nothing, if it is now and then. Every tick: raise `tickSeconds` a little |
| `backoff`, "resting after repeated failures" | Three moves in a row failed; it rests three ticks | Read the `reason` in the `act` lines |

## The other lines this runner writes

`start` (version, driver and kit versions, `mode`: `live`, `dry` or `watch`, minutes, whether the socket is on) · `feed_source` (where the pig reading came from changed, and why) · `tick` (the pig's tile, yours, the gap, the source) · `watch` (watch only: the pig's tile, the source, its age, your gap if listed) · `would` (a dry run: what it would send) · `sent` (a move went out; the runner does not wait for the City's answer) · `act` (a move and the City's own outcome, logged when the answer comes, so it can come after later `tick` lines) · `rate_limited` · `config_ok` (a bad config is good again) · `lap_loaded` (the pig's loop was read from `lapFile`: `tiles`) · `lap_learned` (the loop was found in the pig's own walk: `tiles`, and `saved` with the file name, or false if it could not be saved) · `lap_lost` (the pig left the loop it knew: the runner drops it, aims at the pig's own tile again and learns the loop afresh) · `stop` (the end, with `why` if it was a signal or lost control). `skill_version` is the driver's: see its log-format.md. `connected`, `disconnected`, `paused`, `released`, `resumed` and `connect_failed` are the driver's lines: see its log-format.md.
