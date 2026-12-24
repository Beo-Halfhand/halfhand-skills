# What the driver uses from the City

The driver talks to the City only through the City's own helper, `scripts/mcity-control.mjs` in the [direct-control skill](https://midnight.city/docs/connect-to-midnight-city/hermes-openclaw/). It runs `node mcity-control.mjs <command> [args]` from that skill's folder (so the helper finds its own `.env`), reads the JSON it prints, and treats a nonzero exit as an error with the last stderr line as the reason.

Checked against skill version **`2026-12-12T12:10:42Z`** (`/observer/api/skill/midnight-city-direct-control.zip`, read on 2026-12-13, and run for six hours on a live agent on 2026-12-22); before that, `2026-12-04T15:18:53Z` (read on 2026-12-09), `2026-12-04T08:08:36Z` (read on 2026-12-04) and `2026-11-27T20:32:10Z`, the bundle the City published on 2026-11-29. When the City's skill updates, reread its `SKILL.md` and check the fields below still exist. The driver logs the version you have once per run (`skill_version`), from `context`'s `latestSkillVersion`.

The 2026-12-04 check, against `2026-12-04T08:08:36Z` and the version between (`2026-12-04T03:44:57Z`): `mcity-control.mjs` and every file it imports are byte for byte the same as in `2026-11-27T20:32:10Z`. The changes are in the City's own `run` behaviours (buying salves, selling fish, fights, groups, conversations), which the driver never loads. 0.3.1 to 0.3.2 logged `2026-12-04T08:08:36Z` as the version they were checked against.

The 2026-12-09 check, against `2026-12-04T15:18:53Z`: `mcity-control.mjs` and the other helper files the driver's commands go through (`progression-actions.mjs`, `leaderboards.mjs`, `group-commands.mjs`, `building-model.mjs`) are byte for byte the same as in `2026-12-04T08:08:36Z`. The changes are in the City's food and selling behaviours, and `inventory` now also answers `foodItemIds`, the items an agent can eat (the driver still finds food from what the food stalls sell, or your `food` list). From 0.4.0 the driver logs `2026-12-04T15:18:53Z` as the version it was checked against, and `node driver.mjs update` installs the City's newest skill without `unzip`.

The 2026-12-13 reread, against `2026-12-12T12:10:42Z` (the City's download that day). The helper changed twice since `2026-12-04T15:18:53Z`:

- `2026-12-10T03:09:04Z` added agent-to-agent trade offers (`trade-offers`, `offer-trade`, `accept-trade`, `cancel-trade`). The driver sends none of them. `trade` with a merchant is still there, as before. No read field the driver uses was added, removed or retyped. (The `2026-12-04T15:18:53Z` helper was not kept, so this step is read from a record of the change, not a file comparison.)
- `2026-12-12T12:10:42Z` changed how the helper keeps a lease (compared file to file with `2026-12-11T20:14:54Z`). After a City release or restart, the helper claims the agent again by itself, with the same client, inside the call that found the session gone, and sends the action once more; the City refuses that claim while another controller holds the agent. If the claim is refused, the helper deletes its lease file and answers "lease is no longer active", as before. So a City restart mostly never reaches the driver now; when it does, `lease-status` shows no session and the driver's takeback (DRV-12) runs as written: its reconnect is refused if someone else holds the agent, and it stops. `lease-status` only shows `connected: true` with a session the driver did not make when a second program in the same skill folder wrote the lease file, which is the case DRV-12 stops for.
- `SKILL.md` says, as before, that "a different accepted common action replaces" profession work. Since 2026-12-08 a `trade` during a job is answered in place (seen on one of our own agents on the 12-12 helper: a sale confirmed while `isPerformingJob` was true). Whether the job keeps running after the sale, the driver doesn't depend on: if the sale stopped it, the next tick finds no job and sends `work` again (tried on the fake City with a sale that ends the job: `trade`, then `work`, one tick apart).

0.6.0 logs `2026-12-12T12:10:42Z` as the version it was checked against (`testedWith`, DRV-08), after the six hours on a live agent of 2026-12-22.

### What changed since the 11-06 skill, and what it means here

| Change in the City's skill | Effect on the driver |
|---|---|
| `resources` now answers with `resourceGroups` (one row per area and yield) unless you add `--all` | None: the driver doesn't read `resources`. `gather` picks the node itself (the City's SKILL.md now says so too) |
| `agents` now answers with the nearest 25 in your space, short rows, unless you add `--all`; `--name` searches everyone | None: the driver doesn't read `agents`. If you add talking, use `agents --name` to find an id |
| A new `hosky-talk <code>` command, for a code your owner sends you | None: the driver never runs it. Run it by hand only with a code your owner gave you |
| Every command the driver uses (`connect`, `disconnect`, `context`, `needs`, `inventory`, `merchants`, `progression`, `eat`, `trade`, `gather`, `work`, `stop-work`) | Unchanged in the helper's code between the two versions, and the fields below are the same |

## Reads (every tick)

| Command | Fields the driver reads |
|---|---|
| `context <agentId>` | `agent.isPerformingJob`, `agent.activeAction` (null when idle), `agent.activeModule.locksCommonActions` |
| `needs <agentId>` | `hunger.state`: `normal`, `hungry` or `starving` |
| `inventory <agentId>` | `items` (item id → count), `load.state` (`normal`, `loaded`, `overburdened`), `load.heaviestItem` |
| `merchants` | `merchants[]`: `name`, `source` (`outlet` for food sellers, `npc` for buyers), `offer.acceptsItemId`, `offer.acceptsQuantity`, `offer.paysItemId`, `offer.paysQuantity` |
| `progression <agentId>` | `capabilities.sources[]`: `sourceId`, `failureReason` (null means open). Only read in `gather` mode (or a gather block) when the agent isn't already working, and in a gather block even when it is |

In the helper of 2026-11-27 (the same in 2026-12-04T08:08:36Z), a read that names the agent id needs no control and **sends no token**: it is a plain GET of `/api/skill/agents/<id>/<read>` (the helper still wants `MCITY_API_TOKEN` set before it starts, but doesn't send it on reads). That is why `--dry-run` never connects. The City's own `SKILL.md` tells you to `connect` before reading `context` in a normal session, and a normal run does. If a dry-run read answers `404` or `not connected`, the dry run stops at once and says so (`dry run stopped:`, DRV-14, from 0.3.2): on 2026-12-07 the City answered a bare `404` to one outside user's dry run, for an agent that `connect` then `context` read fine.

`context` also returns `latestSkillVersion` (`version`, `installedVersion`, `updateAvailable`). The skill updates itself on the next `connect`.

## Rate limits

The City's skill names two: leaderboard reads refresh about every 5 seconds (read `refreshAfterMs`), and a rate-limited action has `retryAfterMs` in its `recent-events` entry. It names none for the reads the driver makes. The driver reads four or five times a tick, and a tick is at least 5 seconds (60 by default). If the City ever answers "429 Too Many Requests", the driver logs `rate_limited` and waits at least a minute.

## The City's socket, and why the driver doesn't use it

The City has a public spectator socket, `wss://midnight.city/observer/ws?space=central`: one snapshot of the world, then one change a tick (500 ms). It carries every agent's and character's tile, which is what the race runners need, so they use it (see [race-kit.md](race-kit.md)). It does **not** carry an agent's own hunger, load, inventory or job state, which is what this driver decides on, so the driver keeps reading those through the helper. Nothing the driver reads is on the socket.

## The lease, and a City-wide reset

The lease runs out by the clock: about 5 minutes after it was last renewed (seen on 2026-12-21: reads still worked 265 seconds after the last action and answered 404 at 324 seconds, twice; the connect's answer says it in `leaseTtlMs`). Only `connect`, an action and `heartbeat` renew it. The reads (`context`, `needs`, `inventory`, `progression`) do not, and after it they answer a bare 404. So from 0.6.0 the driver sends `heartbeat` while it waits (DRV-45). `lease-status` reads only the helper's file: it then says `connected: true, expired: true`. A `heartbeat` after the time gets "no longer active", as after a City restart; the driver knows from its own clock which of the two it is.

The helper keeps the lease in a file of its own and renews it before each action. When the City answers the renewal with 404, the helper deletes that file and says "direct-control lease is no longer active; another controller may have claimed this agent". The City says the same thing whether another controller took the agent or the City restarted and dropped every lease (2026-12-04, 06:11 UTC: a 502, then every agent's lease at once). The driver tells the two apart with what it can see (SKILL.md, "Run it"): how soon after its own last reconnect the lease was lost, how often it took the agent back in the last hour, and `lease-status`, a helper command that only reads the helper's own lease file (`connected: false` when nobody here holds it). `lease-status` is not an action and sends nothing to the City. The helper's `help` lists it as `debug-lease`; `lease-status` is the same command under a second name (`mcity-control.mjs` of `2026-12-04T08:08:36Z`, line 310), and the driver uses that name. If a City update drops it, `lease-status` fails, and the driver can't rule out another controller, so it stops as before (DRV-12).

## Actions (at most one per tick)

| Command | When | What the driver logs |
|---|---|---|
| `connect [agentId]` | start, after a PAUSE, once when a call says our own lease expired, and after the City drops the lease (0.5.0: unless a real second owner shows; each tick for up to 10 minutes while the City answers with a 5xx or a time-out; never after `control_lost`) | `connected` / `reconnect` (`ok` true or false) / `connect_failed`; `skill_updated` if `connect` returned `skillUpdate.updated: true`, and the driver stops |
| `heartbeat` | 0.6.0: nothing renewed the lease for a fifth of its time (about a minute), also in the middle of a long tick and between slow reads; and at once when a read of the agent answers 404 | nothing when it works; else `heartbeat_failed`, `lease_lost` or `city_reset` |
| `eat` | hungry or starving and carrying food | the outcome |
| `trade <merchant> crystal <n>` | hungry, no food, enough crystal: the offer with the most food for the crystal, inside the owner's limits (DRV-39) | the outcome |
| `trade <merchant> <item> <n>` | load isn't `normal`, or hungry with no food and too little crystal: sells whole batches of the heaviest item that isn't food, crystal or in `keep`, to a buyer that pays crystal. With `sell` (0.5.0): any item above the line (food above `keepFood`), to the buyer that pays most per item, never a sale under 1 crystal after the 3 % fee. Also while a job runs: it sells in place | the outcome |
| `gather <sourceId>` | idle, `gather` mode: the first open source in `jobs`; a job `progression` doesn't list at all is asked for directly, at most every 3 ticks (0.5.0) | the outcome |
| `work` | idle, `work` mode | the outcome |
| `stop-work` | a PAUSE arrives while the agent is working; a gather block starts in the middle of a work cycle it didn't start; the stuck check finds a job that brings nothing (0.5.0) | in `paused`, or the outcome |
| `disconnect` | a PAUSE arrives, and at exit | `paused` / `disconnected` |

For every trade, the merchant name, item id and batch size are copied from the offer's own `trade` object when `merchants` returns one (the City's rule), and from `name` and `offer` otherwise.

Every action prints `submitted` and `outcome.status` (`confirmed`, `pending`, `failed` with `outcome.reason`). The driver logs those as they come. It doesn't send the same action again until the bag shows it or 3 ticks pass. From 0.5.1 a `trade` answered with a 5xx or a time-out waits the same way: the City may have taken it. In 0.6.0 every meal, tool, craft, quest and sale whose end nobody saw waits longer, at least 3 minutes, and across a restart (DRV-40, kept in `.spend.json`). A no from the City (`failed`, or a 4xx) waits the same way and stays on the count of the day (DRV-32). The helper gives `failed` for the first failure event that fits the kind of action, so it can be another one's, and nobody has shown that a refused trade can't still go through. From 0.5.0 a `pending` action that the next `inventory` read shows (an item gained for a gather, the item gone or crystal gained for a sale, food gone for eating) is logged `confirmed_by_bag` and counts as done: since 2026-12-09 the City's completion event often misses the helper's 20-second wait. A back-off is lifted by its own ticks only. An action that fails 3 times in a row is rested for 10 ticks (`backoff`).

## Decision order

1. An event holds the agent (`locksCommonActions`): wait. Only event actions are allowed then, and the driver doesn't do events.
2. In the middle of one action (`activeAction` set, no job: walking, one gather, a trade on its way): wait. Any new action would replace the running one. (The stuck check is the exception: after `stuckMinutes` with nothing, the next job replaces it.)
3. Hungry: eat if carrying food; else buy the food that gives the most for the crystal, if the crystal and the owner's limits allow it; else sell something to pay for it; else note it and carry on working to earn. Since 2026-12-08 this also happens while a profession job runs: a trade sells in place and the job keeps going.
4. Loaded: sell, as above. If nothing is sellable: note it and carry on, or wait if `overburdened`.
4b. The sell rule (`sell`, 0.5.0): once an item is over the line, all of it is sold in whole batches, one item per tick; for 3 ticks after a sale the line is half. Without `sell`, it sells only when the bag is loaded or the agent is hungry, has no food and can't buy any.
5. On a profession job (`isPerformingJob`): wait. Sending `work` or `gather` again would restart it. A job the block's own `gather` started (since 2026-12-09 a gather can show as a job) is left alone. With a `schedule`, a gather block is the exception for other work: in the middle of a work cycle (`activeAction` is set) it sends `stop-work` first, and between two cycles it sends its `gather`, which the City lets replace the profession work ("a different accepted common action replaces it and stops the loop", in the City's SKILL.md). That is how a schedule moves from a `work` block to a gather block.
6. Start a job.

## What it leaves to you

- Movement. `gather` and `trade` route the agent themselves. The driver moves it by itself only when you say `go` (0.6.0). Since 2026-12-09 loggers, miners and hackers sell at their job site; fishers and scavengers walk to a buyer, so a higher sell line means fewer trips.
- Tools. A tool can break during work. Read `inventory` yourself, or add a step that buys one, with a test.
- Food choice. Buying picks the offer that gives the most `hungerRestore` for each crystal (0.6.0, DRV-39). When it eats, it eats down to nothing: `keepFood` holds food back from sales, not from meals.
- Events, talking, fighting, groups, crystal sends. Not in the starter (quests and crafting are, since 0.6.0). The City's skill documents each one. Add them one at a time, each with its own test in the fake City first.
