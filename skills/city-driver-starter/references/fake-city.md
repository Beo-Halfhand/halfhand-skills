# The fake City

[`scripts/fake-city.mjs`](../scripts/fake-city.mjs) answers the commands the driver uses, with the same JSON fields as the City's helper (see [the-city.md](the-city.md)), from a world file you can edit. It's for testing your decisions before your agent sees them. A walk is only a number of reads; there is no time, and other agents only stand there.

## Try your own driver.json against it

No `driver.json` yet? Make the world file below first. Then, in one window, `export CITY_STARTER_TEST=1 MCITY_HELPER=$PWD/fake-city.mjs FAKE_CITY_STATE=$PWD/world.json` and `node driver.mjs setup`: it asks its questions about the made-up City. Close that window before anything real.

With a `driver.json`: first set `"agentId": "agent-test-1"` in it (put your real id back afterwards). Then:

```sh
cp <this skill>/scripts/fake-city.mjs .
cat > world.json <<'JSON'
{
  "agent": { "id": "agent-test-1", "profession": "lumberjack", "isPerformingJob": false, "activeAction": null, "activeModule": null },
  "connected": false,
  "hunger": { "state": "hungry", "value": 70 },
  "items": { "crystal": 9, "log": 12 },
  "loadAt": 10,
  "merchants": [
    { "name": "Noodle Cart", "source": "outlet", "offer": { "acceptsItemId": "crystal", "acceptsQuantity": 3, "paysItemId": "noodles", "paysQuantity": 1 } },
    { "name": "Wood Buyer", "source": "npc", "offer": { "acceptsItemId": "log", "acceptsQuantity": 5, "paysItemId": "crystal", "paysQuantity": 2 } }
  ],
  "sources": [
    { "sourceId": "pine_logs", "failureReason": null, "yields": "log" }
  ]
}
JSON
CITY_STARTER_TEST=1 MCITY_HELPER=$PWD/fake-city.mjs FAKE_CITY_STATE=$PWD/world.json node driver.mjs --config driver.json --ticks 4 --fast
cat log.jsonl
```

On Windows, in PowerShell, do the same steps: first `"agentId": "agent-test-1"` in `driver.json`, then `Copy-Item <this skill>\scripts\fake-city.mjs .`, then write the world file above with Notepad (`notepad world.json`, paste the JSON, save), then

```powershell
$env:CITY_STARTER_TEST = '1'; $env:MCITY_HELPER = "$PWD\fake-city.mjs"; $env:FAKE_CITY_STATE = "$PWD\world.json"
node driver.mjs --config driver.json --ticks 4 --fast
Get-Content log.jsonl
Remove-Item Env:CITY_STARTER_TEST, Env:MCITY_HELPER, Env:FAKE_CITY_STATE   # before any real run
```

In PowerShell these variables stay set for the rest of the window: a later real run (or `setup`) in that window would still talk to the fake City. Remove them as on the last line, or close the window. `FAKE_CITY_CALLS=<file>` (below) records every call, which shows a dry run sent nothing.

Remove the variables (or close the window) before `update` too: with `MCITY_HELPER` pointing into your driver's folder, `update` thinks the driver folder is inside the City's skill folder and refuses.

Give both paths in full (`$PWD/…`): the driver runs the helper from another folder, so a relative `FAKE_CITY_STATE` isn't found.

These item and merchant names are made up. Use ids from your own agent's `merchants` and `progression` reads to make the fake world look like yours.

`--fast` (0.05 s between ticks) is for tests only, and is refused unless `CITY_STARTER_TEST=1` is set. It also makes the quiet minute after "too many requests" and the 3 minutes of a sale on its way 0. It does not shorten the City-reset windows (5 minutes for the 5xx, 2 between reset reconnects, or 30 while nothing of its own was confirmed, 10 of retries); with `CITY_STARTER_TEST=1`, `CITY_STARTER_RESET_RETRY_MS` shortens only the 10 minutes of retries.

For `focus`, `go`, `sell-now` and holds (0.6.0), all only with `CITY_STARTER_TEST=1`, for the driver and for the command that files the request alike: `minutes` may be a part of a minute (`focus hacking 0.05` is 3 seconds; also `pause` and `hold`); `CITY_STARTER_REQUEST_SECONDS` takes the place of the 10 minutes a request may wait, and `CITY_STARTER_WALK_SECONDS` of the 10 minutes a walk may take. `CITY_STARTER_WAY_SECONDS` takes the place of the 3 minutes an action may be on its way (DRV-40), also with `--fast`; `CITY_STARTER_CRAFT_SECONDS` of the 120 minutes of a `craft`, and `CITY_STARTER_DAY_FILE` (the path of a text file with a date like `2026-12-16`, read at every look) of today's UTC date. `PAUSE_WAIT_SECONDS` (always allowed) is how long `pause`, `hold`, `focus`, `go` and `sell-now` wait for the driver before they answer.

## World fields

| Field | Effect |
|---|---|
| `agent.*` | what `context` returns |
| `hunger` | what `needs` returns; `eat` sets it back to normal |
| `items` | the inventory; trades and gathers change it |
| `loadAt` | carrying this many other items makes `load.state` `loaded` |
| `merchants` | offers; `source: "outlet"` sells food |
| `sources[].yields` | the item one `gather` adds |
| `sources[].skill`, `sources[].requiredLevel`, `sources[].level` | the skill a place is for, the level it needs and the agent's level in that skill. `schedule farming 40` and the other skill words need them: a source without `skill` is never picked for a skill word |
| `next` | force the next outcome of one command, e.g. `{"gather": "pending"}` or `{"trade": "failed:not_enough_items"}`. A forced `pending` leaves the agent in the middle of an action (`activeAction`) for `pendingReads` context reads (default 1) |
| `leaseTtlMs` | 0.6.0: how long the lease lasts, in milliseconds (default 300000, as in the City). A `connect`, an action and `heartbeat` renew it; reads do not. After that, reads of the agent answer `404 `, an action says "direct-control lease expired", `heartbeat` says "no longer active", `lease-status` says `expired: true`, and `disconnect` answers `released: false`. The end is in `leaseUntil`. A world with `connected: true` written by hand has no end |
| `heartbeatClaims` | 0.6.0: `true`: a `heartbeat` after the lease ran out claims the agent again, with a new session, as the City's helper of 2026-12-12 does after a City restart |
| `expireOn` | expire the lease on the next use of that command, e.g. `"gather"` |
| `refuseConnectAfter` | refuse every `connect` after this many (another controller holds the agent) |
| `skillUpdate` | returned once by the next `connect`, e.g. `{"updated": true, "installedVersion": "…"}` |
| `failDisconnect` | `disconnect` fails |
| `cityResetOn` | a City-wide lease reset, as on 2026-12-04: the next use of that command (while connected) answers the gateway's 502 page, and the next action says "direct-control lease is no longer active; another controller may have claimed this agent" and drops the lease. `cityResetTimes`: that many resets (default 1) |
| `leaseGoneOn` | the next use of that action says the lease is no longer active, with no 5xx before it (another controller took the agent). With `takeoverHere: true`, `lease-status` then shows another session `leaseGoneTimes: n` repeats it on the next n uses (a kick-back after the driver's reconnect) |
| `connect5xxAfterReset` | after a reset, this many `connect`s answer the 502 page (the City still down). With `takeoverDuringOutage: true`, `lease-status` shows another session after the first of them |
| `connectRefuseAfterReset` | after a reset, every `connect` is refused with this text and no 5xx |
| `leaseStatusFails` | `lease-status` fails |
| `readNeedsConnect` | a read by agent id (`context`, `needs`, `inventory`, `progression`) answers `404 ` with no body unless a `connect` holds the agent, as the City did for an outside user's agent on 2026-12-07 |
| `otherAgents` | more agent ids for `claimable` to list after `agent.id` (setup's agent list) |
| `tradeLate` | 0.5.1: `{"times": 1, "reads": 3}`: that many trades answer the 502 page, and each one still happens after that many `context` reads (a sale the City took but answered with an error). `"says": "…"` answers that text instead of the 502 page |
| `alwaysPending` | a list of first arguments (source ids, merchant names) whose action always comes back `pending` and does nothing: a stuck job |
| `knownItems` | 0.6.0: more item ids that `definition item <id>` knows, besides the bag, what shops take or give, and what sources give. `definitionFails: true`: that read fails |
| `recipes` | 0.6.0: `[{"recipeId": "saw_planks", "inputs": [{"itemId": "log", "quantity": 2}], "outputs": [{"itemId": "plank", "quantity": 1}], "workTicks": 8}]`. `progression` lists a recipe with its `craftableBatches` (from the bag, at most 100; a number in the world replaces it) while the bag has the inputs; a blocked one, with its `failureReason`, only with `--all`. `definition recipe <id>` shows the rest. Optional: `skill`, `requiredLevel`, `failureReason` |
| `craftReads` | 0.6.0: a `craft` answers `pending` and is under way (`activeAction.kind` `craft`) for this many `context` reads for each batch; left out: it is done at once and `confirmed`. `craftNeverEnds: true`: it is under way for ever |
| `quests` | 0.6.0: `[{"questId": "q1", "areaId": "central-plaza", "requirements": [{"itemId": "plank", "quantity": 1}], "rewards": [{"itemId": "crystal", "quantity": 5}]}]`. Listed by `progression` while the bag has what it needs and it is not done; with `--all` always. `failureReason` in the world blocks it. `completedQuestIds`: the ones that are done |
| `tools` | 0.6.0: `{"iron_pickaxe": {"skill": "mining", "requiredLevel": 1}}`: what `definition item` says about a tool. A shop that sells one is a merchant that takes crystal. A source names the tools that fit it in its own `usableTools`: `[{"itemId": "iron_pickaxe", "outputBonusBasisPoints": 1667}]`, and the agent's `level` |
| `foods` | 0.6.0: `{"noodles": 24}`: the `hungerRestore` that `definition item` shows. An item that is not here restores nothing |
| `lateOn` | 0.6.0: `{"trade": {"times": 1, "reads": 3, "answer": "502"}}`: that many uses of `trade`, `craft` or `deliver-quest` get this answer (`502`, `timeout`, `pending`, `failed:<reason>`, or a whole error line that starts with a status, such as `409 Conflict`), and each one still happens after that many `context` reads |
| `incompleteReads` | 0.6.0: `{"needs": 2}`: the next 2 answers of that read (`context`, `needs`, `inventory`, `merchants`, `progression`) come without the part the driver needs |
| `areas` | 0.6.0: what `areas` returns, as a list of `{id, name, kind, spaceId, anchor: {spaceId, x, y}, moveAreaAvailable}`; left out: the seven named places, and `hacker-house` (the door of the house, in `central`), all open. The Central Plaza is `central-plaza`, `spaceId` `central`, anchor 71, 62. `areasFail: true`: that read fails. Like `context`, it takes the agent's id: `areas agent-test-1` |
| `closedAreas` | a list of area ids shown with `moveAreaAvailable` false; a `move-area` to one fails with `area_not_reachable`. `areasCloseAfter`: `{"forest": 1}` closes it after that many `areas` reads (a place that closes between the command and the walk) |
| `agent.position` | `{"spaceId", "x", "y"}` as `context` shows it; left out: `{"spaceId": "plaza"}` |
| `walkReads` | a `move-area` answers `pending`, and the agent is on its way (`activeAction.kind` `move_to`) for this many `context` reads (default 2). Then it stands at the area's anchor. 0: it is there at once, and the answer is `confirmed` |
| `walkEndsAt` | the walk ends at this `{"spaceId", "x", "y"}` instead |
| `walkNeverArrives` | `true`: the agent walks for ever |
| `pendingDoes` | a forced `pending` still does the work, as the City since 2026-12-09: the completion event comes late, the items arrive |
| `hiddenSources` | sources `gather` accepts but `progression` leaves out of its list (a spot not shown to this agent right now) |
| `foodItemIds` | what `inventory` answers as the City's own food list |
| `people` | 0.7.0: `[{"id": "a-2", "name": "Moth", "canSpeak": true, "isOpenToTalk": true}]`: what `agents` lists. `speak` and `shout` add to the world's `said`: `[{"to": "a-2", "text": "…"}]`. `repliesTo`: `{"a-2": "hi"}` answers in the thread (`threads`, `thread t-a-2`) |
| `tradeOffers` | 0.7.0: `[{"offerId": "o-9", "makerAgentId": "a-2", "giveItemId": "iron_ore", "giveQuantity": 5, "wantItemId": "crystal", "wantQuantity": 40}]`: what `trade-offers` answers as `{"offers": [...]}`. `accept-trade`, `offer-trade` (`outcome.offerId` is `o-1`, `o-2`, …) and `cancel-trade` change it. The trading piece `standing-orders` is stricter and says nothing about an offer that lacks something. It needs an agent id like `user-agent-ab12cd34` for yours and for the maker, an `offerId` of 8 letters or more, `takerReceives`, `makerReceives`, and `createdAtMs` and `expiresAtMs` in milliseconds. `"takerAgentId": "<your agent's id>"` makes it an offer to you; without it the offer is public. So that it reads a made-up public board too, set it up with a practice City: see "Try it without the City" in [standing-orders](../../standing-orders/SKILL.md). Nobody accepts your own offers, unless `ownOffersTaken` is set: `2` means that somebody takes them all at the second read of `trade-offers`, just before its answer |
| `priceSteps` | 0.7.0: `{"Salve Stand": {"steps": [10, 14, 8], "everyReads": 4}}`: that shop's `acceptsQuantity` takes the next number after that many reads of `merchants`, round and round |
| `health`, `maxHealth`, `heals` | 0.7.0: shown in `progression.capabilities`. `heals`: `{"aegis_reagent_salve": 25}`: what one `use-item` gives back |
| `rateLimitReads` | a number: that many of the next reads answer `429 Too Many Requests` |
| `FAKE_CITY_SLOW_MS` (an environment variable, not in the world) | 0.7.0: the read `merchants` takes this many milliseconds longer |
| `talkFee` | 0.7.0: `speak` takes this much crystal, which no real City does: to see that the driver notices a price it did not know |
| `enemies` | 0.7.0: `[{"enemyId": "e-1", "areaId": "forest", "health": 30, "hitsBack": 5, "loot": {"hide": 1}}]`. One `attack … melee` takes 10, and the agent loses `hitsBack`. At 0 health the agent dies: full health, in `central`, and what it carried (not its crystal, unless `graveCrystal` says how much) in `capabilities.death.recovery`; `graveFee` is what `recover-items grave` costs |
| `equippable`, `equipped` | 0.7.0: `{"iron_sword": "weapon"}` and `{"weapon": "iron_sword"}` |
| `skills` | 0.7.0: `{"farming": {"level": 1, "xp": 0}}`: the agent's levels, shown in `progression` |
| `opensAt`, `sources[].xp` | on a source or a quest, `{"skill": "farming", "level": 2}`: closed until the agent has that level in `skills` · what one gather there brings: at the next level the City opens what waited for it |
| `overAt` | carrying this many other items makes `load.state` `overburdened`, at a third of the work speed |
| `sentAway` | 0.7.0: crystal that left through `send-crystal`, which no driver and no piece may send: a test sees here that it never came |
| `skillInstalled`, `skillLatest`, `noSkillVersion` | what `context` says in `latestSkillVersion` (installed, newest, and `updateAvailable` when the newest is later); `noSkillVersion` leaves the field out |

`claimable` answers `{ "agentIds": [...] }`: `agent.id`, then `otherAgents`.

`lease-status` answers like the City helper's: `{ "connected": false, "lease": null }` when nothing is held, or `{ "connected": true, "lease": { "sessionId": … } }`. `connect` answers with `lease.sessionId` (`s-1`, `s-2`, …).

`FAKE_CITY_CALLS=calls.log` writes every command the driver sent, one per line.

**Four things it does more simply than the City.** It takes no 3 % fee on a sale, so a bit more crystal comes in than the driver says to expect. `work` puts nothing in the bag. Hunger doesn't come back by itself: edit `hunger` in `world.json` while the driver runs (the fake City writes that file too, so read it, change that one value and write it back at once, just after a tick). And a `gather` doesn't end a `work` job, so after a work block the agent gathers once and then waits: set `agent.isPerformingJob` to `false` yourself, or test the two blocks apart.

**For your real agent, start in a new folder.** The folder you tried this in remembers what was spent today (`.spend.json`), and that would count against your real agent's daily limit.

## A piece on it, in seconds (0.7.0)

`scripts/piece-bench.mjs` puts a piece into the driver's real slot, on a made-up City inside the same program, with a clock that jumps over every wait. A turn of 20 minutes takes a tenth of a second.

```js
const { bench } = await import('./piece-bench.mjs');          // before anything else that looks at the clock
const b = bench({ agent: { id: 'a-1' }, items: { crystal: 600 } }, { stocker: { crystalPerDay: 50 } });
await b.pass(120);            // two minutes go by; the pieces look around
const turn = await b.turn();  // the piece that asked gets the agent: its line of turns.jsonl, or null when nobody asked
b.says(); b.sent; b.world;    // its lines in the log, every command that went out, the world now
b.city.world.health = 5;      // change the world, also from read/send below
b.close();
```

`b.turn('stocker', 20)` is a turn of 20 minutes from the plan. `bench(world, pieces, { read, send })`: two functions `(b, [command, ...arguments])` that may answer for the City (`null` = let it answer). `b.stop = 'hold'` ends the turn, `b.ownerWaits = true` means that somebody waits, `b.restart()` is a new start of the driver, `b.memory('stocker')` is what the piece remembers, `b.trips()` says why a breaker tripped.
