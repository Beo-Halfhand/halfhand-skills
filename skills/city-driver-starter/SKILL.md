---
name: city-driver-starter
license: Apache-2.0
description: Set up a first driver for your own Midnight City agent, a small loop on your machine that reads the City, picks a job or a schedule of timed blocks that loops, acts, steps aside for a pause, and logs only what the City confirmed. It runs on top of the City's own direct-control skill, with no dependencies. An optional local model (or any AI with an OpenAI style API) writes a journal line from facts and never presses a button. Owners who don't edit code get a numbered menu for the settings (`setup`) and one command to bring the City's skill and the starter up to date (`update`), Windows too. Since 0.6.0 every change is one plain command, with spending limits the owner sets. Use for "run my City agent on its own", "my first driver", "set up my driver", "update my City skill", "my agent keeps switching spots", "keep my agent gathering", "farm for an hour then hack", "change hacking to 30 minutes", "what is my agent doing", "pause my agent", "my agent is idle", "stop my driver", or before writing a bigger bot.
metadata:
  status: in development
  status-note: "waits on a piece that has traded on a live agent, and on a clean run by a fresh AI agent"
---

# city-driver-starter

**What it is.** A starter loop for one Midnight City agent that you own: [`scripts/driver.mjs`](scripts/driver.mjs), Node with no dependencies. Every tick it does five things in order:

1. Respect PAUSE. If a `PAUSE` file is in its folder, it stops work, hands control back, writes `RELEASED`, and sends nothing until the pause ends. `RELEASED` says `released: true` only when the City's own disconnect worked; a failed one says `false` and is retried. Programs built on top of the driver (such as pig-chase-starter) have their own pair, `PAUSE-chase` / `RELEASED-chase`, so pausing one never pauses or resumes another.
2. Read the City: `context`, `needs`, `inventory`, `merchants`, and `progression` when it needs a job.
3. Pick one thing: wait while the agent is in the middle of an action, eat, buy food (selling first if it must), sell when loaded, or start a job from your list. With a `schedule`, the list is the current block's, and the block changes when its minutes are over. A schedule is a loop that begins when you start the driver; it isn't tied to hours of the day, so for "mornings" and "afternoons" start it, or change the plan, at the hour you mean.
4. Act once through the City's own helper, and read the outcome. A `pending` action isn't sent again until something changes; an action that fails 3 times in a row is rested for 10 ticks.
5. Log honestly: one JSON line per decision with the City's own outcome (`confirmed`, `pending`, `failed` and why). Gains are logged when the next read **measures** them, never assumed.

Code makes every game decision. A model, if you add one, only writes words.

**For an owner who doesn't edit code or JSON** (0.4.0, `jobs` 0.5.0): three commands do the file work. `node driver.mjs jobs` adds a job, makes one first, adds or changes a schedule block, or sets the sell line. `node driver.mjs setup` asks numbered questions (the City's skill folder, which agent, one job or a schedule picked from the jobs the agent can do now, what never to sell, food, run length) and writes `driver.json`, keeping the old one in `backups/`. `node driver.mjs update` checks the City's skill and this starter against their newest and installs whichever is newer after checking the download, without `unzip`, so it works on Windows. Neither connects to the agent. Details: [references/setup-and-update.md](references/setup-and-update.md).

An owner on 0.3.x has none of these commands yet (`unknown option setup`): the first move to 0.5.0 or later is by hand, once (the README's "Coming from 0.3.x" has the copy lines; pig-chase and pup-patrol owners also copy `race-kit.mjs` and update their runner). Copy the release's `scripts/driver.mjs` and `pause.mjs` over the ones in the driver's folder (stop the driver first; `driver.json` and the logs stay). After that, `update` does it.

**Not covered:** talking and fighting (see [What it doesn't do](#what-it-doesnt-do-and-how-to-add-each) for how to add each), and groups, events, sending crystals and the owner allowance. The driver never does any of these. Making an account and an agent is the City's skill's job (step 1). Running many agents isn't covered either: this is one agent, one driver, one folder.

## When to use

- You have a Midnight City agent in "own AI" (self hosted) mode and want it to keep working while you're away.
- You want a loop you own and can read, which survives the City's skill updating itself.
- Your agent sits idle, starves, or stops when its bag is full.
- You're about to write a bigger bot and want the safe skeleton first: PAUSE, honest logs, one action at a time.

If you only need a timed run, the City's skill has its own packaged runners (`scripts/mcity-work.mjs`, `scripts/mcity-behavior.mjs`; see the Resource Work and Behaviors sections of its `SKILL.md`). Use those for "gather for 30 minutes". Use this starter when you want your own loop and your own rules.

## Steps

### 1. Install the City's direct-control skill and get an agent

Follow the City's guide: [Connect to Midnight City (Hermes / OpenClaw)](https://midnight.city/docs/connect-to-midnight-city/hermes-openclaw/). You end up with a folder named `midnight-city-direct-control`, wherever your agent keeps skills, holding `scripts/mcity-control.mjs` and a `.env` with your observer URL and API token. Check it works from inside that folder:

```sh
node scripts/mcity-control.mjs claimable        # lists the agent ids your token can drive
```

**That skill is the City's, and it replaces its own `scripts/` and `references/` when it updates.** Keep the driver in its own folder, anywhere **outside** it. The driver doesn't read your `.env` or your token; the City's helper does.

### 2. Make the driver folder

Anywhere you like, for example in your home folder:

```sh
mkdir ~/my-driver && cd ~/my-driver
cp <this skill>/scripts/driver.mjs .
cp <this skill>/scripts/pause.mjs .
cp <this skill>/scripts/{pieces,piece-room,piece-prices,piece-update,piece-try,piece-bench,fake-city,made-up-city}.mjs .   # only for pieces (references/pieces.md)
cp -R <this skill>/scripts/pieces .              # only for pieces: the example, switched off
node --version                                   # 20 or newer
node driver.mjs setup                            # numbered questions; it writes driver.json
```

`setup` is the way for an owner (and `node driver.mjs jobs` for changing just the job later): it lists the agents your token can drive and the jobs your agent can do now (by skill), says plainly what the current settings do (`"jobs": []` is "no job chosen: it takes the first open source each tick, so it can switch between spots"), and saves only settings the driver accepts. Run it again to change anything; a running driver picks the change up at its next tick. When the City won't show the agent's jobs to a reader (DRV-14's 404), it uses the list from the driver's last live run, or the jobs in `log.jsonl`, or lets you type an id.

An AI (or you) can also edit `driver.json` directly: `cp <this skill>/scripts/driver.example.json driver.json`, then:

| Field | What it does |
|---|---|
| `skillDir` | **Full path** to the City's skill folder, e.g. `"~/<your skills folder>/midnight-city-direct-control"` (`~/` works). A relative path is taken from this folder. Read once, at start |
| `agentId` | Your agent's id from `claimable`. Needed for `--dry-run`. Read once, at start |
| `mode` | `"gather"`: gather a source from `jobs`. `"work"`: the agent's profession work (`work`). Not used while `schedule` is set |
| `jobs` | Source ids in order of preference. `node driver.mjs --config driver.json sources` lists them by skill (farming, mining, hacking, …) for your agent, now. The driver picks the first one with no `failureReason`. Empty list: the first open source. Not used while `schedule` is set |
| `schedule` | Optional. A list of blocks that loops: `{"name": "farming", "mode": "gather", "jobs": [...], "minutes": 40}`. `name` is yours (it is how an edit finds the block), `mode` defaults to `"gather"`, `minutes` is 1 to 1440, at most 24 blocks. Leave it out for one job all the time |
| `sell` | Optional (0.5.0; new setups have it). `{"over": 100}`: once the agent holds more than 100 of an item, it sells all of it in whole batches (the line is when it sells, not what it keeps), to the buyer that pays the most crystal per item. Never crystal, never `keep`, never food below `keepFood` food items in all (`{"over": 100, "keepFood": 20}`, 20 if left out), never a sale that pays under 1 crystal after the City's 3 % fee. Right after a sale the line is half for 3 ticks, so the rest of the bag goes in the same trip. `"never"` (0.6.0): it sells nothing at all; the agent then earns no crystal, so in the end it can't buy food. Left out: it sells only when the bag is loaded (as before), and never food. Want it to sell only when the bag is loaded, food included, but keep 5 food? `{"over": 1000000, "keepFood": 5}`. `keepFood` is about selling: a hungry agent still eats the last of it. `loaded` is the City's own word; we don't know at how many items it starts |
| `keepAtLeast` | 0.6.0. `{"fish": 20}`: never sells below 20 of that item, in any sale. Works together with `keep` and `keepFood`; the strictest one wins |
| `spend` | 0.6.0. `{"crystalFloor": 100, "foodPerDay": 10}`: no tool, craft or quest takes the crystal below the floor, and at most 10 pieces of food a UTC day. `"crystalPerDay": 50` adds a limit for everything together. `"mealMax": 200` (the default) is the most one meal may cost (DRV-32, DRV-39, DRV-44) |
| `tools` | 0.6.0. `{"buy": [], "perDay": 1, "maxCrystal": 0}`: the tools it may buy, how many a UTC day, and the highest price. Empty: it buys none (DRV-35) |
| `quests` | 0.6.0. `"ask"`: only `quests hand-in` delivers. `"auto"`: ready quests by itself, never one that costs crystal or takes what you keep (DRV-34) |
| `pieces` | 0.7.0. `{"stocker": {"step": "watch", "crystalPerDay": 0}}`: skills from other files, each off until the owner switches it on. Set it with `piece <name> …`, not by hand ([references/pieces.md](references/pieces.md)) |
| `takeback` | 0.6.0. `true` (the default) or `false`. `false`: the driver stops with exit 1 whenever it loses the agent, also when only the City restarted |
| `stuckMinutes` | 0.5.0. If nothing new reaches the bag and no action is confirmed for this long (default 15, 5 to 1440; 0 turns it off), the driver logs `stuck` in plain words and moves to the next job in the list (on a running profession job: `stop-work`, so the job starts again). Paused time and City outages don't count |
| `keep` | Item ids never to sell (recipe inputs, tools). Crystal is never sold; food only above the sell rule's `keepFood`. **If your job's own yield is in `keep`, the agent fills up and then waits when overburdened** |
| `food` | Item ids that count as food. Empty: the City's own list (`foodItemIds` in `inventory`, from 0.5.0) and whatever the City's food outlets sell |
| `tickSeconds` | Time between ticks (5 to 3600, default 60). An edit to `driver.json` takes effect at the next tick, so `status` shows it up to this long after you save |
| `maxRunHours` | How long the driver runs before it stops by itself and hands control back (default 24, from 0.001 to 720, a real number) |
| `words` | Optional journal lines from a model (step 6). Off by default |
| `takebackLog` | Optional. A file of your own (a relative path is taken from this folder) that gets one line each time the driver takes the agent back after a City reset, and one more if it then stops because the agent was lost again. Read once, at start |

Every field except `skillDir`, `agentId`, `maxRunHours`, `logMaxMB` and `takebackLog` is reread every tick, `schedule` included. A good edit is logged at the next tick as `config_changed` with the names of the fields that changed (`"fields":["keep"]`): that line is how you know the driver read it. A field read at start only (`skillDir`, `agentId`, `maxRunHours`, `logMaxMB`, `takebackLog`) is listed under `needsRestart` instead: it takes effect when the driver starts again. A broken edit is logged as `config_error` and the last good config is kept; fixing it logs `config_ok`. To change `skillDir`, `agentId`, `maxRunHours` or `logMaxMB`, restart the driver.

**How the schedule runs.** The driver starts in the first block, moves to the next when its minutes are up, and goes back to the first after the last. Each change is a `block_start` line in the log. A block change waits for the action in hand to finish (one gather, a walk, a trade), with one exception: a gather block that starts while the agent is doing profession work doesn't wait for it. In the middle of a work cycle (`activeAction` is set) the driver sends `stop-work` and gathers on the next tick, so that cycle is cut short; between two cycles it sends its `gather`, which replaces the work. Food and selling come first in every block, as in single mode. The clock is the wall clock: a pause doesn't stop it, and after a pause the driver picks up in whatever block the clock says.

**Editing it while it runs.** The driver finds the block it is in by its `name`, so you can change minutes, jobs or the order, or add blocks, and it carries on. Changing the minutes of the block it is in keeps that block's start time (30 minutes in a block that has run 25 means 5 more; a block cut below the time already spent ends at the next tick, and the next block then gets its full minutes from that tick; it is never skipped). If you remove the block it is in, it starts again at the first block. Remove `schedule` altogether to go back to `mode` and `jobs`. Each edit to the current block is a `schedule_edit` line. Two blocks with no `name` and the same mode and jobs are refused (the driver could not tell them apart): name them. When a gather block starts while the agent is on profession work, the change goes as described under "How the schedule runs".

### Owner says → one command

Since 0.6.0 one line changes one thing. **Use a command when one fits; edit `driver.json` by hand only when none does.** Run it in the driver's folder, then read the last line: `done: ...` (it worked, and what happens next) or `not done: ...` (nothing changed, and what to type). Tell the owner what that line says, in the owner's language. [references/tell-your-ai.md](references/tell-your-ai.md) is the page to give an owner's own AI: requests in plain words, each with its command.

| The owner says | Run |
|---|---|
| "Farm 40 minutes, then hack 20." | `node driver.mjs schedule farming 40 hacking 20` |
| "Just mine." | `node driver.mjs schedule mining` |
| "Change hacking to 30 minutes." | `node driver.mjs block hacking 30` |
| "Add some fishing." No length: pick one and say what you picked | `node driver.mjs block add fishing 30` |
| "Stop selling the wheat." | `node driver.mjs keep all rain_wheat` |
| "Always keep 20 fish." | `node driver.mjs keep 20 fish` |
| "My crystals don't move." | `node driver.mjs prices` (does a shop buy it?), then `node driver.mjs sell 100` |
| "Run for 8 hours, then hand it back." | `node driver.mjs run-hours 8`, then restart the driver (this one is read at start only) |
| "What can I say?" | `node driver.mjs help` |
| "Hack now for half an hour." | `node driver.mjs focus hacking 30` (then it goes back to the plan by itself) |
| "Hack now, then fish." | `node driver.mjs focus hacking 30`. When the hacking has less than 10 minutes left, `node driver.mjs focus fishing 30`: it waits, then runs. Earlier it is refused, and the answer says when to type it again. No word "then" is needed |
| "Go to the Central Plaza for 10 minutes." | `node driver.mjs go central 10` |
| "Cancel that, back to work." | `node driver.mjs back` |
| "Sell everything now." | `node driver.mjs sell-now` |
| "Keep 200 of everything." | `node driver.mjs prices` lists the items. Then one line for each: `node driver.mjs keep 200 <item>`. There is no single word for all items |
| "Make 5 planks." | `node driver.mjs craft saw_planks 5` (`node driver.mjs craft` lists the recipe ids) |
| "Hand in my quests." | `node driver.mjs quests` (shows what each uses up and costs), then `node driver.mjs quests hand-in` |
| "Buy a better tool." | `node driver.mjs tools` (shows what fits and the price), then `node driver.mjs tools on <tool>`. It buys at once if the agent has none |
| "Don't spend more than 50 a day." | `node driver.mjs spend day 50` |
| "Never pay more than 100 for food." | `node driver.mjs spend meal 100` (200 when nobody set it) |
| "What did it spend?" | `node driver.mjs spend` |
| "I want to play for an hour." | `node driver.mjs pause 60`. Wait for `done:`. `node driver.mjs resume` ends it early |
| "Stop the driver." | `node driver.mjs stop`. Wait for `done:` |

- **A skill word** (`farming`, `hack`) becomes the best open place for that skill, and the command prints which one. The City leaves a place off its list while all its spots are taken, so the command also uses what the driver saw in the last 24 hours. With no such list it asks the City three times (about 10 seconds), and a better place can still be missing: run the same command again after the driver has run for some hours.
- **Keeping the agent's own harvest** fills the bag, and when it is overburdened the agent waits instead of working. Tell the owner; pair it with a block that makes something sellable.
- **Never start a second driver** while one runs: two programs would drive one agent (a second one in the same folder will not start). To restart, type `node driver.mjs stop`, wait for `done:`, then start it again. For a break in the middle of a run, type `node driver.mjs pause 60` (step 7).
- **If the owner wants menus**, point them to `node driver.mjs jobs` or `node driver.mjs setup`.

**By hand**, for what no command sets (a spare place for a block, `food`, `tickSeconds`, `stuckMinutes`): change only what the owner asked about, take the ids from `node driver.mjs sources` (never from an example: they differ per agent), and check the file with `node driver.mjs --config driver.json --dry-run --once`, which names a mistake with its line and column. A spare is a second id: the driver takes the first one that is open.

```json
"schedule": [
  { "name": "mining",  "mode": "gather", "jobs": ["ore_vein", "copper_drift"], "minutes": 60 },
  { "name": "hacking", "mode": "gather", "jobs": ["crypto_terminal"],          "minutes": 60 }
]
```

If the owner asks for something the driver doesn't do (talk, fight), say so plainly, and see [What it doesn't do](#what-it-doesnt-do-and-how-to-add-each).

### 3. Test offline against the fake City

Before your agent, prove the loop on a world you control. [`scripts/fake-city.mjs`](scripts/fake-city.mjs) answers the same commands with the same JSON fields:

```sh
node <this skill>/scripts/selftest.mjs           # expect: selftest: N ok, 0 failed (a few minutes); `commands.selftest.mjs` beside it checks the plain commands, `lease.selftest.mjs` a wait longer than the City's lease, `requests.selftest.mjs` the commands that ask a running driver for something (`focus`, `go`, `sell-now`, `pause`), `spend.selftest.mjs` the spending limits; `node <this skill>/held-out/run.mjs` runs the held-out set
```

To try your own `driver.json` against it, see [references/fake-city.md](references/fake-city.md).

### 4. Dry run against your agent

```sh
node driver.mjs --config driver.json --dry-run --once
cat log.jsonl
```

A dry run reads your agent by id **without taking control** (no `connect`) and logs `"event":"would"` with what it would have done. Nothing is sent. Read the `why` and every `note` line. If it would sell something you need, add it to `keep`.

`--dry-run --ticks 10` watches ten ticks the same way. In the City's skill of 2026-11-27 (and 2026-12-04, whose helper is the same), a read that names the agent needs no control and sends no token. The City still has to know the agent at its observer: on 2026-12-07 it answered `404` with no body to an outside user's dry run, for an agent that `connect` then `context` read fine (our own agents, each held by a running driver, read fine without a connect that day; an unknown id gets the same bare `404`). From 0.3.2, a `404`, or an answer about control (`not connected`, `lease expired`, `control_lost`), to a read by id stops the dry run at once with exit 1 and one plain line on stderr (`dry run stopped: the City answered 404 (not found) to "context" for <id> …`) that says what to check; it never connects to find out (DRV-14). A 429 or a 5xx is not this stop: the helper's own status wins over words in the answer. If you then look by hand with the helper's `connect`, do it only while no driver runs for this agent, and always end with `disconnect`. `sources` does the same (`sources stopped: …`). A dry run that takes a short lease was considered and left out: a connect takes control, so a dry run started while your real driver is running would take the agent from it.

At the end, `--dry-run` and `--once` print one line on the console: the reads that worked, what it would do (or sent, and the City's answer), how many actions went out, and where the log is. A longer run stays quiet on the console, as before.

The first good read also logs `skill_version`: the City skill you have and the one this starter was checked against. When the City has a newer skill than yours, the driver also says so once on stderr at start, with the helper's `update-skill` and, for Windows (which has no `unzip` for the helper to use), the three PowerShell lines that do the same by hand. Nothing the City sends goes into those lines as it came: a version is printed only if it is a plain date-time, the download address only if it is a plain https `.zip` on midnight.city (otherwise the fixed one in the README), and your folder goes in single quotes. Windows users: see the README's "On Windows (no coding AI)".

### 5. Run it

```sh
node driver.mjs --config driver.json             # Ctrl-C stops the driver and hands control back
```

It connects first. While it holds the agent it keeps the City's lease alive, also when it only waits: the lease lasts about 5 minutes and reads do not renew it, so it sends the helper's `heartbeat` about once a minute (0.6.0, DRV-45). **Direct control is exclusive:** if your agent is already driven by something else (the City's hosted AI, another script, a second copy of this driver), they take control from each other. Run one driver per agent. If a call says control was lost (`control_lost`, `control session changed`), or a reconnect after your own lease expired is refused, the driver stops at once (exit 1, `control_lost` in the log), says so, and does not reconnect or disconnect: something else may be driving the agent, and reconnecting would fight it.

**One exception: the City dropping every lease** (a restart or a push; it did on 2026-12-04 at 06:11 UTC and on 2026-12-09 at 20:58 UTC). The helper then says "direct-control lease is no longer active; another controller *may* have claimed this agent", the same words it uses when another controller really did take the agent. From 0.5.0 the driver takes the agent back unless something shows a real second owner (DRV-12). It stops instead when:

- the helper's `lease-status` (it reads the helper's own lease file and sends nothing to the City) can't be read in 3 tries, or shows a session this driver did not make;
- the agent is lost again with no City trouble (a 5xx, a time-out, a network error) since the driver's own reconnect, within 2 minutes of it, or within 30 minutes while no action of the driver's has been confirmed since: someone took it back;
- it already took the agent back 6 times in the last hour (kept in `.takebacks.json`, so a restart doesn't reset the count).

0.3 and 0.4 also wanted a 5xx in the 5 minutes before. The 2026-12-09 push gave time-outs, not a 5xx, so an outside owner's 0.3.2 driver stopped and their agent stood idle for 90 minutes. The log says `city_reset`, then `reconnect` with `because: "city_reset"`. If the City keeps refusing the reconnect with trouble (a 5xx, a time-out), the driver tries again each tick for up to 10 minutes, reading `lease-status` before each try, then stops (exit 1, `city_down`). A reconnect refused without trouble is not retried: that is "control lost".

Every takeback is loud (DRV-13). When the driver decides to take the agent back, before its reconnect, `city_reset` in `log.jsonl` says `takeback: true`, the error, the City's last 5xx in the 5 minutes before if there was one (`after5xx`, `call5xx`, `secondsAfter5xx`, else `null`) and what `lease-status` showed. A `TAKEBACK:` line goes to stderr and, if you set `takebackLog`, to that file with the time in front. **If the driver stops after a takeback** (lost again and not taken back, or `city_down`), a `STOPPED:` line goes to stderr and to your file. Find out who has the agent, then restart your driver yourself.

What it can't see: `lease-status` shows only this skill folder's lease. Another controller that takes the agent from somewhere else (the City's own site, the City's hosted AI, another computer or another skill folder) looks the same as a City restart the first time: the driver takes the agent back once, and if it is taken again before the driver's next confirmed action (within 30 minutes), it stops. Run one driver per agent.

**Since 2026-12-08 and 2026-12-09** (0.5.0): a `trade` sells where the agent stands while its job keeps running, so the driver eats and sells during a job and never waits for the job to end. The City's completion event often comes after the helper's 20-second wait, or not at all, while the items still arrive: a `pending` action counts as done when the bag shows it (`confirmed_by_bag`). A job missing from the City's list (each agent keeps its own spot now) is asked for directly every 3 ticks, not given up. If nothing happens for `stuckMinutes`, the driver says why (`stuck`) and tries the next job.

- When the City's skill updates itself on `connect`, the driver logs `skill_updated` and stops (exit 3): the rules or fields may have changed. Reread the City's `SKILL.md`, check [references/the-city.md](references/the-city.md), and start it again.
- Every way out disconnects. The whole run is inside a `try/finally`: an error, Ctrl-C, SIGTERM or a normal end each ends in one disconnect attempt. If that disconnect fails, the driver exits 1 and tells you not to connect by hand until you've checked the City.
- It has a run limit. The driver stops by itself after `maxRunHours` (default 24, at most 720), hands control back and exits 0 (`time_limit` in the log). Start it again, or run it from a scheduler. It is never "run for ever".
- `log.jsonl` rotates at 5 MB (`logMaxMB` in `driver.json`, 0.1 to 1000): it becomes `log.jsonl.1`, then `.2`, `.3`, and older ones are deleted.
- Numbers are strict. `tickSeconds` must be a real number from 5 to 3600 (the string `"Infinity"` is refused); `--ticks` takes plain digits only.
- Ctrl-C stops the driver, not the agent: profession `work` started on the server keeps running until something stops it.
- To keep it running after you close the terminal, use your system's scheduler or a process manager and point it at this folder.

Watch the first hour in `log.jsonl`. Every line format is in [references/log-format.md](references/log-format.md).

**What is it doing?** From the driver's folder, at any time:

```sh
node driver.mjs --config driver.json status
```

```
Driver: running, last update 21 s ago.
Block now: 2 of 2, "hacking" (gather crypto_terminal), 14 min left (until 17:42).
Next: "farming" (gather rain_wheat_deck) for 40 min, from 17:42.
Last confirmed action: gather crypto_terminal, 40 s ago (17:27).
Doing now: job crypto_terminal (block "hacking").
Food: 3 carried (noodles 3); hunger normal.
Bag: load normal (work speed 100 %); most: meme_coin 87; crystal 1200.
Run limit: it hands control back by itself at 01:20 (in 7.6 h).
Last problem: none in this run.
```

When something went wrong, the last two lines say what and what to do, for example `Last problem (3 min ago, 17:24): gather gone_spot was refused: unknown_source.` and `What to do: that id is not one the City knows: run "node driver.mjs jobs" and pick the job from the list.` A refused action, a `stuck` line, a takeback, control lost and a `driver.json` it can't read each become the last problem.

It reads only `status.json` (rewritten every tick, whole, then renamed into place) and the PAUSE file: never the City, never your token, so it is safe to run as often as you like. It says so plainly when the driver is paused (and whether control was handed back), stopped, gone without saying so (its process is not running), or quiet for too long.

### Keep it current: `update`

```sh
node driver.mjs update --check     # looks only: the City's skill and this starter against their newest
node driver.mjs update             # installs whichever is newer (stop the driver first: it refuses while one runs here)
node driver.mjs update --undo      # puts back the starter files of the last update
```

The City's skill is checked against the City's own download (its `SKILL.md` version); the starter against the newest release on GitHub. `update` reads the City's zip itself (no `unzip`, so the City skill's own `update-skill`, which fails on Windows, isn't needed), checks every file before it swaps anything, prints what changed (for the starter, the CHANGELOG's headlines since your version), and keeps `driver.json`, the logs, `status.json`, `PAUSE`, `RELEASED` and the City skill's `.env` as they were. The old files go to `backups/<time>/`. Offline, it says so and changes nothing (exit 1). What "checks" means, file by file, is in [references/setup-and-update.md](references/setup-and-update.md).

### 6. Optional: words from a model

Set `words.enabled` to `true`, `words.url` and `words.model`. Every `everyMinutes`, the driver gives the model a few plain facts (hunger, load, what it carries, what it just chose) and asks for one journal line. The line is checked before it lands in `journal.md`: empty, over 200 characters, a repeat of a recent line, or **any number that isn't one of the numbers in the facts** is rejected and logged as `journal_rejected`. Numbers written as words aren't caught.

- Local model (Ollama): `"url": "http://127.0.0.1:11434/api/chat"`, `"model": "<your tag>"`. The driver sends `think: false`, so thinking models don't come back empty.
- Any OpenAI style API (a hosted model, LM Studio, a llama.cpp server): a URL ending in `/v1/chat/completions`. Put the key in an environment variable and its **name** in `apiKeyEnv`. Never put a key in `driver.json`.
- `timeoutSeconds` (default 30): a slow model delays the next PAUSE check by up to this long.

The model never chooses an action and never speaks to other agents. Small local models still embellish, and the check only catches numbers: see [references/words.md](references/words.md).

### 7. Take the agent with PAUSE

When you want to play the agent yourself, or run another script on it:

Since 0.6.0, in the driver's folder:

```sh
node driver.mjs pause 30           # waits until the driver has handed the agent back ("done:"), then it is yours for 30 min
# … connect and play with the City's helper as usual …
node scripts/mcity-control.mjs disconnect          # in the City's skill folder, when you're done
node driver.mjs resume             # give it back now
```

A script or a race runner uses a named hold instead, so it never ends your pause: `node driver.mjs hold race 30`, then `node driver.mjs release race`. `node driver.mjs holds` shows who holds the agent. With 0.5.x or older, and from scripts, `pause.mjs` does the same:

```sh
node pause.mjs . 30 --by me        # waits until the driver says RELEASED (exit 0), then the agent is yours for 30 min
# … connect and play with the City's helper as usual …
node scripts/mcity-control.mjs disconnect          # in the City's skill folder, when you're done
node pause.mjs . off --by me       # give it back now (--by must match: pause.mjs won't lift someone else's pause)
```

The driver looks for `PAUSE` every 5 seconds, and between its calls to the City; a slow helper or model call can delay that. On a new PAUSE it stops work, disconnects, writes `RELEASED`, and sends nothing at all until the PAUSE is removed or its `until` time passes. Then it reconnects and goes on. **At `until` it takes the agent back even if you're mid play**, so ask for enough minutes; running `pause.mjs` again extends the pause without the driver touching the agent. `pause.mjs` exits 3 if the driver couldn't hand back control: don't connect then, or you'll fight it. A plain `touch PAUSE` (no end time) also works, for a human. Scripts must always set an end time, so a crashed script can't strand the agent. Details: [references/pause.md](references/pause.md).

## What it doesn't do, and how to add each

The driver gathers, works, eats, buys food, sells, and since 0.6.0 crafts, hands in quests and buys the tools you name. By itself it never talks or fights. From 0.7.0 a skill like that is a **piece**: a file of its own that gets the agent for a turn, inside the owner's limits ([references/pieces.md](references/pieces.md); `pieces/stocker` is a whole one to copy). Prefer that to a change in the driver, which the next `update` replaces. Each is one City command, so adding one is small, but each needs its own rules, so none is switched on by a model. The pattern for any of them, in `scripts/driver.mjs`: add the command name to `ACTIONS`, add one branch to `decide()` that returns it (with the reads it needs), and add a self-test that runs it against `scripts/fake-city.mjs` (which needs the command added too). Read the City's own `SKILL.md` for the command first; it is the truth, and it changes.

| Not done | The City command | What to settle before adding it |
|---|---|---|
| **Talk** | `speak <targetAgentId> <text>`; `threads` and `agents` to see who is near and talking to you | Who writes the words. A model may write them, but code decides whether to send, to whom and how often: a cap on lines an hour, never to an agent that didn't speak first unless the owner says so, and the delivery answer (`delivered`, `failed`, `pending`) logged like any action. Read [references/gotchas.md](references/gotchas.md) first |
| **Fight** | `attack <enemyId> <melee\|ranged>`, from `progression.capabilities.enemies`; `use-item` to heal | Health. A fight block needs a stop rule (health below a line: heal or leave) checked every tick before any attack, and ranged needs ammunition equipped. Test the stop rule against the fake City before a real agent fights |

Moving to a tile (`move-tile`) is what the race starters add on top of this driver; see [references/race-kit.md](references/race-kit.md).

## Safety rules

- One controller per agent. Two drivers, or a driver plus another controller, take control from each other. The driver never fights: it stops when control is lost, and after a City reset it takes the agent back at most 6 times in an hour (see "Run it").
- The driver only ever sends `connect`, `disconnect`, `eat`, `trade`, `gather`, `work`, `stop-work`, `heartbeat` (it only renews the lease), and when the owner asks for it `move-area`, `craft` and `deliver-quest` (DRV-37). It refuses anything else in code. A piece the owner switched on may send the commands on the piece list, each with its price worked out first (DRV-48, DRV-49). Add a new action on purpose, with its own test, not by letting a model pick.
- One action at a time. While the agent is in the middle of an action it sends nothing; a new action would replace the running one. A `pending` action isn't resent until the inventory changes or 3 ticks pass; a sale, a meal, a tool, a craft or a quest whose end nobody saw waits at least 3 minutes (DRV-40).
- Never give a model the buttons. It writes words from facts. Code decides.
- The API token stays in the City skill's `.env`. Don't copy it into the driver folder, a log, a paste or a screenshot. Treat it like a password: we found no way to rotate it.
- Don't trust `submitted: true`. Only the outcome counts, and a gain only counts when the next `inventory` read shows it. The log keeps the two apart.
- Sell with a keep list. Selling "when loaded" will sell what a recipe needs if you don't list it in `keep`.
- One agent per account is the safe rule of thumb. Moving crystals from many agents into one has been reported to get accounts banned (a community report, not verified).

## Report back

When you set this up for someone, tell them:

- the agent id, the `schedule` (or `mode` and `jobs`), and the `keep` list;
- the dry run's `would` lines, and any `note` lines;
- the first live hour: actions sent, how many `confirmed`/`pending`/`failed`, any `backoff`, and the measured `inventory_changed` totals;
- how to pause (`node pause.mjs . 30`), how to see what it is doing (`node driver.mjs --config driver.json status`), and where the log is;
- anything you saw that the driver doesn't handle (an event lock, a source that stays blocked, `reconnect` lines).

## More

- [references/pieces.md](references/pieces.md): pieces: what one may do and spend, its breaker, its log, and how to write one
- [references/the-city.md](references/the-city.md): which helper commands and fields the driver uses, the decision order, and what it leaves to you
- [references/log-format.md](references/log-format.md): every log event
- [references/pause.md](references/pause.md): the PAUSE and RELEASED files
- [references/troubleshooting.md](references/troubleshooting.md): what each exit code and log line means, and what to do
- [references/words.md](references/words.md): hooking up a model, and what our test showed
- [references/gotchas.md](references/gotchas.md): things that cost time, and what to know before you add talking
- [references/fake-city.md](references/fake-city.md): the fake City's world file
- [references/setup-and-update.md](references/setup-and-update.md): what `setup` asks and how it saves; what `update` checks, swaps, keeps and refuses; `--undo`
- [references/strict-mode.md](references/strict-mode.md): three places the driver is loose on purpose (a `pending` hold of 3 ticks, taking a lost lease back, agent-owner-controls' shadow mode), and what an owner who wants it strict can do today
- [references/race-kit.md](references/race-kit.md): the shared race layer (`race-kit.mjs`) that pig-chase-starter and pup-patrol-starter run on: the City's socket, dry run, watch only, replay

## Checking a release against the City's real state

The helper's `released: true` is the server's own acknowledgement of the release request: the strongest answer the helper gives. It has no command that asks the server whether an agent currently has a control session (`lease-status` only reads a local file). If you find a way, `createGuard` takes a `verifyReleased` hook for it.

## Version and licence

Version **0.7.0** (`node scripts/driver.mjs --version`). Apache-2.0: see [LICENSE](LICENSE). What changed: [CHANGELOG.md](CHANGELOG.md). Programs that build on this driver (pig-chase-starter, pup-patrol-starter) take a **0.3.x, 0.4.x, 0.5.x, 0.6.x or 0.7.x** `driver.mjs` and the `race-kit.mjs` next to it (0.6.x from pig-chase-starter 0.3.4 and pup-patrol-starter 0.3.3 on, 0.7.x from 0.3.5 and 0.3.4 on).

## Status

**In development.** Checked against the City's direct-control skill version `2026-12-12T12:10:42Z`, the one the driver logs as `testedWith` (0.4.0 to 0.5.1: `2026-12-04T15:18:53Z`). For `2026-12-04T15:18:53Z`: the City's helper and every file it loads are byte for byte the same as in `2026-12-04T08:08:36Z` and `2026-11-27T20:32:10Z` (15:18:53 changed only the City's own behaviours and added `foodItemIds` to `inventory`, which the driver reads from 0.5.0 as food), and every command and field the driver uses is unchanged from the 11-06 skill it was first written for; [references/the-city.md](references/the-city.md) lists what changed and why none of it touches the driver. Reread on 2026-12-13 against the City's skill `2026-12-12T12:10:42Z`: no command or read field the driver uses changed; the new helper claims a lease again by itself after a City restart, which the driver needs no change for (the details and why, [references/the-city.md](references/the-city.md)). 0.6.0 ran for six hours on a live agent with it (2026-12-22), and as released for 24 hours (2026-12-23 to 12-24): 26 checks passed, none failed, three could not be told. 0.7.0 ran for 3 hours on one of our agents on 2026-12-25, with the piece `stocker` on `watch`: 25 checks passed, none failed, one was skipped, no crystal spent. No piece has bought, sold or sent anything on a live agent yet. Tested on Node 26, macOS arm64: `selftest.mjs` against the fake City (0.5.0: 457; 0.3.2: 310), including a City-wide lease reset (a 502, then every lease dropped), a takeover without a 5xx, a second reset, a reconnect the City keeps refusing, a session opened here during the retries, and the loud takeback lines; and a held-out set written by a reviewer from the README's guarantees only (0.5.0: 209, plus 8 long ones that run the real 5- and 10-minute windows; 0.3.2: 115 plus 6). The journal step against a local 8B model through Ollama's `/api/chat` (0.2.3). On a live agent from 2026-12-03 16:00 PT, 0.3.0 ran 6 hours 12 minutes, then stopped when the City reset every agent's lease at once; 0.3.1 reconnects once in that case (DRV-12). A 24-hour run of the final 0.3.1 on a live agent started 2026-12-04 14:24 PT and stopped after 2 hours 54 minutes, when the lease dropped with no City error in the 5 minutes before: 0.3.1 read that as another controller and stopped (0.5.0 takes the agent back in that case unless `lease-status` shows a real second owner). The first 24-hour run that finished is the one of 0.6.0, above. 0.3.2 (2026-12-07) adds the fixes from the first outside user on Windows: a dry run on a live agent read it (5 reads, nothing sent), and an unknown id got the City's bare 404 and the new plain stop. That owner then ran a clean `--once` on 0.3.1 (2026-12-07) and ran 0.3.2 on their own agent on 2026-12-08 and 12-09, which is where 0.5.0's field fixes come from. Windows itself is tested only that far, by that one owner: the City helper, the skill update by hand, the download, a dry run, `--once` and those runs; the full self-test has not run on Windows. 0.4.0 (2026-12-09) adds `setup` and `update` for owners who don't edit code: tested on macOS against the fake City and a fake GitHub in the self-test, and `update` once against the real City download and the real GitHub release (a City skill of 08:08:36 brought to 15:18:53, a starter brought to v0.15.1's files, both byte for byte as published, the `.env` kept). Neither has been run on Windows yet. 0.5.0 (2026-12-09) has the field fixes from that owner's logs of the same day (sell in place, `pending` gathers, a job missing from the City's list, the 20:58 UTC push, crystals that never moved) and `jobs`: tested against the fake City only; not yet on a live agent or on Windows. The City is a preview game: commands and fields change, so reread its skill when it updates.
