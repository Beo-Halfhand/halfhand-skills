# fleet.json

One JSON file. Paths may start with `~/`; relative paths are taken from the folder the config is in. `node deck.mjs --config fleet.json --check` lists every problem in plain words, and the dashboard refuses to start until there are none.

## Top level

| Field | Default | What it does |
|---|---|---|
| `title` | `"Fleet dashboard"` | The page title |
| `port` | `7700` | Port on 127.0.0.1 (1024 to 65535). `--port` overrides it |
| `dataDir` | `"./fleet-data"` | History (`history/samples-YYYY-MM-DD.jsonl`), the dashboard's own log (`deck.log`) and the service output. Created with owner-only permissions |
| `sampleMinutes` | `5` | How often the sampler reads every agent, on the clock (:00, :05, …). 1 to 60. Mind the rate limits of whatever your adapter calls |
| `keepDays` | `7` | History files older than this are deleted |
| `asksDir` | none | Turns on "Asks for you" ([asks.md](asks.md)) |
| `jobsFile` | none | Jobs kept outside fleet.json, re-read at most once a minute (below) |
| `timeZone` | the browser's | An IANA name such as `"Europe/Berlin"` for every time on the page |
| `skillColors` | | Pin a colour to a skill: `{ "research": "#3987e5" }` |
| `routesFile` | none | Routes kept outside fleet.json: `{ "agents": { "<key>": [ …stops… ] } }`, re-read at most once a minute (below) |
| `xpGuard` | limits for Midnight City, none for others | What counts as a false XP jump, for every agent without its own (below) |
| `tabs` | off | The Tab Board: which terminal tab waits for you ([tabs.md](tabs.md)) |
| `showLog` | `true` | `false` hides the log lines on Details |
| `access` | localhost only | Phone or second-machine access through a private proxy: `hosts`, `loginHeader`, `allowLogins` (all three or none; see [always-on.md](always-on.md#phone)). `"commands": true` lets those logins press command buttons too; without it they can only look and switch commands off |
| `agents` | required | The list below |

## Each agent

| Field | Default | What it does |
|---|---|---|
| `key` | required | 1 to 40 of `a-z 0-9 - _`. Used in URLs and history; changing it starts a fresh history |
| `name` | the key | Shown on the page (40 characters) |
| `main` | `false` | At most one. First on the page, brass sigil |
| `adapter` | required | `midnight-city`, `command`, `file`, or `fake` (demo only; can't be mixed with real agents) |
| `"<adapter>"` | | That adapter's own settings, under its name: `"midnight-city": {…}`, `"command": {…}`, `"file": {…}`. See [adapters.md](adapters.md) |
| `log` | none | The agent's log. Any text format; a time is read from lines that start with `[ISO time]` or `YYYY-MM-DD HH:MM`, or JSON lines with `t`, `ts`, `time`, `at` or `timestamp`. With no times in the file, its modified time is used |
| `pauseFile` | none | The file's **existence** means paused, unless it is JSON with an `until` time that has passed (an expired PAUSE is left in place by city-driver-starter and agent-owner-controls, and stops counting). No `until`, an empty file or one that isn't JSON: paused until deleted. The dashboard never writes it |
| `staleMinutes` | `30` | Quiet log (or, with no log, no good reading) for longer than this = red. Agents that legitimately go quiet for an hour need a bigger number |
| `warnPattern` | none | Regex for warning lines. 3 or more in the last 15 minutes = yellow. With no times in the log, the last 50 lines are counted |
| `logCounters` | none | `{ "name": "regex with (one group)" }`. The last match in the log is shown on Details. Adapter counters with the same name are overridden |
| `links` | none | `[{ "label": "Profile", "url": "https://…" }]` on Details. https only |
| `job` | none | The job in words and one number for it (below) |
| `lastDid` | none | Rules for the card's "Last:" line (below) |
| `levelXp` | none | For a source that gives XP but no levels: the totals at which level 1, 2, 3 … start, `[0, 100, 250, 500]` |
| `xpGuard` | the top level's | `{ "maxStep": 50, "perMinute": 5 }`: what is too much for this agent to earn in one step, or per minute (below) |
| `route` | none | The stops on the Route page (below) |
| `commands` | none | Buttons that leave the agent a request ([commands.md](commands.md)) |
| `retired` | `false` | `true`, or a short note: the agent is retired (below) |
| `retiredFile` | none | If this file exists, the agent is retired; its text is the note and its modified time is "since" |

## Job, number, last

```json
"job": { "title": "Woodcutting at the tree stand", "slot": "night shift", "status": "live",
         "number": { "label": "Woodcutting total", "xp": "woodcutting" } },
"lastDid": [ { "match": "DONE (\\w+) block · \\+([\\d,]+) XP", "say": "$1 block done, +$2 XP" } ]
```

| Field | What it does |
|---|---|
| `job.title` | Required. The job in words, under the agent's name (60 characters) |
| `job.slot` | Optional. A second phrase after the title, such as a shift or a seat |
| `job.status` | `live` (default), `staged`, `testing`, `planned` or `paused`. Anything but `live` is shown after the title, in amber |
| `job.number.label` | Required with a number: what the number is |
| `job.number.xp` | The skill's running XP total from the newest good reading, shortened (`4.4M XP`) |
| `job.number.counter` | A counter, from the adapter or `logCounters`. `"as": "rank"` shows it as `#12` |
| `job.number.value` | Text you keep up to date, such as a leaderboard place you read yourself, with `asOf` (shown "as of …", never as live) |
| `lastDid[].match` | A regular expression tried on log lines, newest line first; on each line the rules are tried in order |
| `lastDid[].say` | The words shown. `$1` … `$9` are the match's groups. Nothing else from the line is copied |

One of `xp`, `counter` or `value`, exactly. A number with no reading yet shows "—, not read yet", never a made-up 0. Every text is masked, stripped of control characters and capped. Groups are masked before underscores become spaces, so a key in a capture can't slip through. **A `lastDid` group should never capture chat text, names or anything personal**: the card is a summary, and the log is on Details for the rest. Up to 2,000 lines back are searched.

**`jobsFile`**: `{ "agents": { "<key>": { "title": "…", "slot": "…", "status": "…", "number": { … } } } }`. It is read at most once a minute (and only when its modified time changed), so you can change a job without restarting. An entry here wins over that agent's `job` in fleet.json. A missing or broken file means fleet.json's own jobs show, and a bad entry is dropped on its own.

## Skills, levels and pace

Details lists every skill: total, level, XP to the next level, what it gained in the last 6 hours, its XP per hour, and how long the next level takes at that pace. Skills with no XP in 6 hours are folded away.

- Levels come from the adapter's readings (Midnight City gives them), or from `levelXp`. With neither, there are no levels and no bars, only totals and pace.
- The bar needs to know where the current level **starts**. A reading tells only where the next one starts, so after a fresh install the bar appears once some reading has shown the level before (any of your agents from the same source will do in Midnight City; anywhere else each skill learns only from itself), or at once with `levelXp`. One `levelXp` list is for all of that agent's skills.
- The pace is the gain of the last 6 hours divided by the time the readings cover. It needs one hour of readings. It is a guess about the future, not a promise.

## Route

```json
"route": [
  { "skill": "mining", "level": 20, "note": "opens the deep mine" },
  { "skill": "smithing", "xp": 50000 }
]
```

This is also the place for "how far to its next goal" when the agent counts something else: `{ "skill": "tickets", "xp": 500 }` is the stop "500 tickets". (The page calls every running total XP.)

Up to 30 stops in your order, each a `skill` with a `level` **or** an `xp` total, and an optional `note` (80 characters). `/route` shows the stops behind (folded), the next one, and the ones ahead, with XP to go and the time at the agent's own pace. The dashboard only draws the route. It tells the agent nothing.

A `routesFile` works like `jobsFile`: an entry there wins over that agent's `route`, a missing or broken file falls back to fleet.json, and `--check` names a bad entry.

## False XP jumps

A game can rescale its XP overnight, and a counter can start again from 0. Neither is work, and counting one puts an absurd bar on the graph. So these are left out, and the graph says so under it ("Not counted as work: …"):

| Left out | What it looks like |
|---|---|
| A change of scale | Two or more agents of one shared world jump or fall between the same two readings. Or one agent, in one step: 3 or more skills jump or fall. Or totals of 1,000 and more grow by half or more **by the same factor**, three quarters of all the agent has: 3 skills or more in a step of up to 30 minutes, or fewer, or a longer step, when a second agent of that world shows it too. Everything in that step is left out, for all agents it hit |
| A jump | One skill rises by more than `maxStep`, or by more than `perMinute` × the minutes between the readings, whichever is higher |
| A fall, and the way back | A total that goes down adds nothing. When the next reading that moves it brings it back to where it was, that return isn't counted either, only what is above the old total |

**Who gets limits.** Midnight City agents have them from the start: 500,000 in one step or 100,000 a minute, far above what an agent earns there. An agent on `command` or `file` can count anything, tokens too, so **nothing is a jump there until you say what is too much**. Set it for that agent, in its own numbers:

```json
{ "key": "helper", "adapter": "command", "xpGuard": { "maxStep": 50, "perMinute": 5 } }
```

At the top level, `xpGuard` holds for every agent that has none of its own. A simple way to choose: `maxStep` = ten times the most it has ever done between two readings, `perMinute` = ten times its best minute. The higher of the two limits counts: at 5 minutes between readings, `perMinute` 10 allows 50 in one step, whatever `maxStep` says. Too high is better than too low, because honest work over the limit is lost from the graph. `--check` has a note for each agent without limits. Falls are handled with or without limits.

**Only gains are guarded.** The card's number, the Skills totals and the Route show the total as it was read, so while a wrong total lasts, a stop can say "reached".

**What still slips through:** a lone jump under your limits, and a change of scale that stays under the limits when it is less than half, isn't the same factor for all skills, or hits only one agent, when that agent has one or two skills or is read less often than every 30 minutes. The history files are never changed, so a new limit also applies to the last 24 hours.

## Retired agents

`"retired": true` (or a short note), or a `retiredFile` that exists, retires an agent. It is checked on every read, so creating the file takes effect within one page refresh and the next sampling round, with no restart. A retired agent:

- is never read by the sampler or `--check` (which prints `– key: retired, not read`);
- has no card, is never red, and isn't counted in the totals, the "Needs a look" tile or `/api/health`;
- is named in a grey **Retired** strip under the cards, with the date the file appeared and its note;
- answers 404 `{"error":"retired"}` on `/api/agent/<key>` and `/api/output?key=<key>`.

Its history stays on disk until `keepDays` removes it. Delete the file, or set `retired` back to `false` and restart, to bring it back.

## Lights, exactly

1. **Red** if: the log is configured but missing; or the log's newest time is older than `staleMinutes` and the agent isn't paused; or (no log configured) the newest good reading is older than `staleMinutes` and it isn't paused.
2. **Yellow** (unless red) for each of: paused; the last read failed; 3+ warning lines in 15 min; no log and no reading yet.
3. Otherwise **green**. Every reason is listed on the card, red first.

"Doing now" and the place come from the newest good reading, and only while it is 20 minutes old or less. After that the card says "no recent reading" and the map lights nothing.
