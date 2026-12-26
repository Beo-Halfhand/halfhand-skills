# Pieces

A piece adds one skill to your driver, such as buying supplies or trading by your own rules. The driver is the panel and each piece is a circuit on its own breaker. Only the driver talks to the City. A piece asks for a turn, does its thing, and gives the agent back.

Every piece starts **off** and may spend **0 crystal** until you say otherwise. With no piece switched on, the driver does what it did before pieces existed, apart from the fixes in the [changelog](../CHANGELOG.md).

## Use one

A piece is a folder: `pieces/<name>/` next to your `driver.json`. In it: `piece.mjs` (the program), `README.md` (half a page for you) and `AGENTS.md` (for your AI).

| Type `node driver.mjs …` | What it does |
|---|---|
| `pieces` | every piece you have: is it on, what it may spend, what it spent today, why it is off |
| `piece stocker` | the same for one, with its settings |
| `piece stocker watch` | it looks and decides, and nothing is sent. The log says what it would have done |
| `piece stocker live` | it really acts |
| `piece stocker off` | off, also in the middle of a turn |
| `piece stocker crystal 200` | how much crystal it may spend in one day (UTC). 0 = nothing |
| `piece stocker minutes 10` | how many minutes of every hour it may have the agent, 0 to 60 |
| `piece stocker set carry 5` | change one of its own settings. `set carry back` = as it was shipped |
| `piece stocker now 5` | a turn right now, for at most 5 minutes (1 to 60). `back` ends it. The driver must be running and the piece switched on |
| `piece stocker score` | how it did, for each set of settings it ran on |
| `piece stocker reset` | after its breaker tripped: allow it again |
| `piece standing-orders get` | fetch a piece you don't have yet from the newest release. It comes in off, with 0 crystal |
| `piece stocker update check` | is there a newer version of this piece, and what is new in it? Changes nothing |
| `piece stocker update` | take it. Your settings and what it remembers stay |
| `piece stocker undo` | back to the version before |
| `block add piece stocker 10` | put it in your plan: 10 minutes each round |

A command answers with a line that starts with `done:` or `not done:`. Capitals don't matter in a command. A running driver sees a change within a few seconds; only the very first piece you add waits for its next tick.

In `driver.json` it looks like this. The first piece in the list goes first when two want a turn.

```json
"pieces": {
  "stocker": { "step": "watch", "minutesPerHour": 10, "crystalPerDay": 0, "settings": { "carry": 5 } },
  "my-piece": { "step": "off", "file": "elsewhere/my-piece.mjs" }
}
```

Left out: `step` is `off`, `minutesPerHour` 10, `crystalPerDay` 0, `file` is `pieces/<name>/piece.mjs`. A name is small letters, digits and `-`, starts with a letter, at most 24 long, and it is the name on the piece's card. At most 8 pieces. An unknown field is an error, as everywhere in `driver.json`.

## The two that are there now

| Piece | What it does | May | Uses up |
|---|---|---|---|
| `stocker` | keeps a few of one item in the bag, bought when the price is good. Comes with the driver | trade | crystal |
| `standing-orders` | answers trade offers made to your agent, by rules you write once. A [skill of its own](../../standing-orders/): `piece standing-orders get` fetches it | trade | crystal and goods |

Each one has its half page in `pieces/<name>/README.md`.

## A piece has its own number

A piece can get better without a new driver. `piece <name> update` looks in the newest release, says what is new, and changes only that piece's files. The first of the three numbers is the one people use: Stocker 1 is 1.0.0, a small fix is 1.0.1, and Stocker 2 is 2.0.0.

- **Stays:** your settings, its memory, `turns.jsonl`, its breaker. The old files go to `backups/pieces/<name>/`, the newest 5 updates.
- **A setting you never touched keeps its value**, also when the new version ships another one. It says so, and how to take the new value. When the old value is no longer possible, the piece takes the new one, says so, and goes to `watch`.
- **Files that you or your AI changed are left alone.** When there is one, the whole update waits and names it. `piece <name> update anyway` takes the new files all the same.
- **A version that may do or use up more than the one before goes to `watch`**, and says what is new. You switch it to `live`.
- A driver that runs must have the piece `off` first, and while an update runs, `watch`, `live` and `set` say no and ask you to type them again after it.
- **Refused, and nothing changes:** a version that needs a newer driver, or a read, command or piece that is not here, or that your settings don't fit. A note from another piece (`trade@1`) may come later, so that is no reason to refuse.
- **Your own files next to it stay**, such as a finder you added in `pieces/standing-orders/finders/`.
- `piece <name> undo` goes back one number. It refuses when a file was changed after the update, because that change would be lost.
- A piece that is in no release is your own. `update` says so and changes nothing.
- `node driver.mjs update` is for the driver's own files. It never touches a piece.

**It is not a fence.** A piece is a program on your computer. Only use one you would also run by itself.

## When a piece gets the agent

1. **It asks.** About once a minute the driver lets each piece that is on look around (`wantsTurn`), also while another piece has its turn. Of those that have asked, the first one in your list goes first. Nobody goes twice while another one waits. All its asked turns together stay inside `minutesPerHour`, counted over the last 60 minutes, also after a restart, and when the driver was killed in the middle of a turn. A turn it asked for counts as one minute at least, also when it hands it back at once: every turn stops the job your agent was at. The driver may give less time than asked.
2. **Your plan.** In a block `{ "mode": "piece", "piece": "stocker", "minutes": 10 }` it gets the agent without asking, for the time the block has left. When it has nothing (more) to do, or is off or tripped, the agent does the work of the next block that is not a piece (or your top-level `mode` and `jobs`), and the piece is offered the agent again after 5 minutes. These minutes are your own, so they do not count for `minutesPerHour`.
3. **You say so:** `piece stocker now 5`. Not counted either. It goes before a piece that asked.

A turn starts at a free moment: never in the middle of a walk, a gather, a craft, a sale or a live event. If a job keeps running (profession work, a gather that goes on by itself), the driver stops it first with `stop-work`. On `watch` nothing is stopped and a turn is at most 2 minutes.

A turn is **over** when its time is up, or at once on `stop`, a `PAUSE` or a hold, the end of the run, a live event that takes the agent, a lost agent, `back` (for `now`), and when you switch the piece off (then its room is closed at once). After that nothing more goes out for it. A command that went out in the last second is waited for: the agent goes back to your plan when the City has answered it, so a turn can end some seconds late (up to about 20, more when the City is slow). While a turn runs the driver keeps the lease alive and lets a hungry agent eat what it carries. After every turn the driver reads the City again and goes on with your plan.

## The breaker

Each piece runs in a room of its own (a worker). Its breaker trips when it

- throws, or its room dies (out of memory, `process.exit`),
- hands back something that is not what the standard says (from `wantsTurn` or `takeTurn`),
- makes no call for 3 minutes, or looks around for more than 5 minutes in all,
- is not back 60 seconds after its turn was over,
- floods the driver: more than 100 calls that wait at the same time, or more than 200 in a minute after the first one that was too many (20 commands, 40 in a turn that may `fight`, 60 reads or 60 saves a minute),
- had a turn in which more crystal left the bag than its commands cost. Then the City charges for something the table below calls free. The driver counts that crystal as spent by the piece. (Crystal that came in during the same turn, from a sale, can hide such a charge. So can an open offer: one charge, up to its own price: when it was taken or closed after the driver's last look at the list (about a minute before the turn, or in its first 3 minutes when the driver never saw it there), or when the City does not answer at the end of the turn, so that nobody knows whether it was taken. (With two open offers and no answer from the City, the wrong one can be used up: then the piece can stop at the next one that is taken. Rare, and no crystal is lost by it: look, and switch the piece on again.) When it later turns out to be open, that one charge stays uncounted, and the next one is caught.) (A fighting piece whose agent died is left alone when the City lists that crystal in the agent's grave.)

The times go by the clock on the wall. When the driver itself was busy with the City for most of that time, it waits a little longer, so a slow City alone trips nobody.

Then it stays off, also after a restart, until you type `piece <name> reset`. The file `pieces/<name>/TRIPPED.json` says when and why, and so does `status`. The driver and the other pieces go on. A City error or a "no" from the City is never a trip by itself, also not when what it refused lands late, up to the end of the next UTC day. A file that is not a program, a card the driver can't take, a missing need or a setting that is wrong is not a trip either: the piece is off, `status` says why, and it starts by itself when that is put right.

## What it may do, and what it may cost

The driver works out the price itself, from the City's own answer, read again right before it sends. What the piece says about a price counts for nothing. Then it must fit, all at once: the piece's own `crystalPerDay`, your `spend.crystalFloor`, your `spend.crystalPerDay` for everything together, and what you keep (`keep`, `keepAtLeast`). It is written in `.spend.json` before it is sent. Only what surely never left the driver is given back, and what an offer had booked, when the City confirms that the piece cancelled it. **A no from the City counts as spent** (`failed`, or an error 4xx), and so does no clear answer: a trade the City refused can still go through later. So a piece that is refused often reaches its `crystalPerDay` with less crystal gone than that.

`may` is what a piece names on its card and in its request. `code` is what `do` answers when the driver refuses.

| `may` | Command | Crystal | Goods |
|---|---|---|---|
| `move` | `move-area <areaId>` · `move-agent <agentId>` · `move-tile <x> <y>` · `travel-district <id>` · `enter-building <id>` · `exit-building` | none | none |
| `talk` | `speak <agentId> <text>` (at most 500 letters) | none | none |
| `shout` | `shout <text>` (at most 500 letters) | none | none |
| `trade` | `trade <merchantName> <itemId> <quantity>` | the quantity, when the item given is `crystal` | the quantity, when it is anything else. The shop must take that item now, in whole batches |
| `trade` | `accept-trade <offerId>` | what the offer wants, read fresh from `trade-offers` | the same |
| `trade` | `offer-trade <give> <n> <want> <n> [--to <agentId>]` | what it gives. It counts on the day it is opened, also when nobody takes it. While the offer is open, that crystal is also kept aside in the bag: nothing else spends it, a meal neither. One from yesterday that is still open counts for today too, while it is open. When it is taken after midnight (UTC), the crystal leaves today and stays counted on yesterday: so on one day up to twice `crystalPerDay` can leave the bag, and over the two days it is right. The same goes for your own `spend.crystalPerDay`. When the date of the computer changes, a piece's amount follows the same rules as your own limits (DRV-32): one date, one amount. While there is an open offer, also one of today, the driver looks at the City's list of offers about once a minute, also when the piece is off. Not there any more (taken, closed or 24 hours old): from the first look at the bag that comes 10 seconds or more after the look at the list ended, nothing is kept aside for it, and one from yesterday no longer counts for today. No turn starts in between; a look at the list that the City refuses holds up nothing. It stays on the count of the day it was opened. An offer that never was on the list is still taken as open in its first 3 minutes (real minutes, also with `--fast`). The list shows 100 offers at most; when it is full, the driver asks again for the offer's item alone (the one that is not crystal, or what the offer gives when neither is; when that list is full too, the offer is taken as open). An offer whose answer was lost is looked for the same way: after 3 minutes, when it is not on the list, its crystal is free in the bag again (from that same later look at the bag on) and stays on the count of that day. Once it was seen on the list and is gone, it is over at once | the same |
| `trade` | `cancel-trade <offerId>` | none; a confirmed cancel frees what was booked for that offer, once. An offer that was already taken can't be cancelled: the City says no, and its crystal stays on the count | none |
| `fight` | `attack <enemyId> <melee or ranged>` | none | ranged uses ammunition: refused while the item in the ammunition slot is one you keep |
| `heal` | `use-item <itemId>` | none | 1 of it |
| `heal` | `eat` | none | 1 food, and only when the agent is hungry |
| `gear` | `equip <itemId>` · `unequip <slot>` | none | none |
| `grave` | `recover-items <grave or office>` | the fee, from `progression`. A death drops the crystal too, so the crystal lying in that same grave or office counts for this fee, and for nothing else | none |
| `make` | `gather <sourceId>` | none | none |
| `make` | `craft <recipeId> <batches>` | what the recipe takes, times the batches | the same |
| `quest` | `deliver-quest <questId>` | what the quest asks for | the same |

**Everything else is refused**, code `may`, whatever the card says: `connect` `claim` `disconnect` `release` `heartbeat` `send-crystal` `publish-wallet` `event-action` `sleep` `engage` `harvest` `work` `perform-job` `stop-work` `hosky-talk` `create-group` `join-group` `leave-group` `kick-member` `ban-member` `unban-member` `install-building` `renew-building` `upload-building-model` `update-skill` `action` `debug-raw-action` `debug-lease` `debug-heartbeat`, every read, and any command the driver doesn't know, also one the City adds later.

Refusal codes: `over` (the turn is over) · `may` (not a command for this turn, or not a plain argument) · `price` (the price can't be read, or there is no such offer, shop, recipe, quest or fee now) · `money` · `goods` · `rate` (more than 20 commands a minute, 40 in a turn that may `fight`, or the City asked for fewer calls: wait a minute). In a turn that may `fight`, `use-item` is never refused for that limit, so a heal is never one command too late. The first that fits, in this order: `over`, `may`, `rate`, `price`, `money`, `goods`. A refused command counts for the 20 a minute too, and past the 20 only the first refusal of a minute is in the log.

More on the codes. `price`: also a quantity that is not in the shop's whole batches. `goods`: also `eat` when the agent is not hungry. `may`: also `cancel-trade` for an offer this piece did not open, such as one you opened by hand. (When the City gave no number for its offer, the driver knows it by its terms, for 3 minutes: it must be the only open offer of your agent with exactly those, one that was not there before, and not one the City refused.) When the City itself says "too many requests", that command answers `failed` and counts as spent like every no, and the next ones get `rate` for a minute.

An argument is a text or a whole number. It must be plain: no control characters, no space at its start or end, not starting with `-` (only `--to` in its place), at most 120 letters except the text of `speak` and `shout`. A quantity is a whole number from 1 to 2147483647, and `"10"` is the same as `10`. Everything else is refused with `may`, and never repaired.

Your sell rules hold for pieces too. With `sell never` no piece gives goods away in a trade or an offer. Food below what you keep (`keepFood`, or all of it when you set no sell rule) goes in no trade, offer or quest. What a craft block in your plan needs is kept as well.

The prices are from the City's skill of 2026-12-12. Where the table says none, that skill names no price. The last line of the breaker list is there for the day that changes.

A piece whose card has no `crystal` in `spends` can't spend crystal (`money`), and one without `items` can't use up goods (`goods`).

**Reads** a piece may use: `context` `inventory` `needs` `progression [--all]` `agents [--name x]` `areas` `navigation-options` `merchants` `resources` `definition <kind> <id>` `trade-offers [--item id]` `threads` `thread <id>` `recent-events` `live-events`. The driver adds your agent's id where the City wants one. Any other read answers `{ ok: false }`, and so do more than 60 reads a minute, and `remember` more than 60 times a minute.

## Things kept aside

A live piece can ask the driver to leave things alone: `keep({ iron_ore: 50 }, until)`. Then no other piece uses them, and the driver's own sales and quests don't either. What you keep always goes first. Then two pieces that want the same: your list decides. A hungry agent still eats, and healing under half health goes first. A craft block in your plan is your own order, so it goes first too. `status` shows what is kept aside. It ends at `until` (24 hours at most), and when the piece is off, trips, or the driver stops.

## The log of a piece

`pieces/<name>/turns.jsonl` has one line for each turn. The driver writes it from what it saw, not from what the piece says:

```json
{"v":1,"at":"2026-12-22T20:00:00.000Z","piece":"stocker","version":"0.1.0","step":"live","how":"ask","seconds":14,
 "tried":[{"do":"trade Salve Stand crystal 10","status":"confirmed","crystal":10}],
 "got":{"aegis_reagent_salve":1},"used":{},"cost":{"crystal":10},
 "settings":{"item":"aegis_reagent_salve","carry":3},"settingsId":"5f0c2a","done":true,"why":"bought 1 for 10","ended":"returned"}
```

- `how`: `ask`, `plan` or `now`. `ended`: `returned`, `time`, `stop`, `hold` (also a `PAUSE`), `back`, `event`, `off`, `lost`, `tripped`, or `killed` when the driver died in the middle of it (then `tried` and `cost` are empty).
- `tried`: every `do`, at most 50, and past the limit of a minute only the first refusal of that minute, with its `status`, the refusal `code`, the City's `reason`, and `crystal` when it cost any. On `watch` each one has `status` `watch`, `crystal` is what it would have cost, and `code` is there when a limit would have refused it.
- `got` and `used`: what the bag had more or less of after the turn, crystal left out. `cost.crystal`: what was booked for this turn.
- `settings`: all of them, with the shipped ones filled in. `settingsId`: the same for the same settings, so you can group by it.

The file is cut to its newest 2000 turns. `piece <name> score` adds it up for each `settingsId`: turns, confirmed, refused, what it got, crystal, minutes.

The driver's own `log.jsonl` has `piece_on`, `piece_off` (`why`), `piece_turn_start` (`how`, `may`, `until`), `piece_act` (`act`, `status`, `code`), `piece_turn` (the line above without `settings`), `piece_tripped` (`why`) and `piece_says` (`line`), each with `piece`.

`status.json` has `pieces`: a list of `{ name, step, version, state, why, minutesPerHour, minutesUsed, crystalPerDay, crystalToday, keeps }`. `state` is `on`, `off`, `tripped`, `not ready` (its `why` says what is wrong), `in a turn`, or `starting` for a moment.

## For your AI

Hand your AI the piece's folder. Its `AGENTS.md` says how that part of the City works, what each setting does, how to read `turns.jsonl`, and how to try **one change at a time** and keep it or put it back. An AI may change a piece's own `settings`. It may only *suggest* a change to `crystalPerDay`, `minutesPerHour`, `step`, `spend` and what you keep: you make those.

To try a change without your agent, on a made-up City:

```sh
node piece-try.mjs stocker                       # as it is set now
node piece-try.mjs stocker --set patience=10     # one change, next to the settings of now
node piece-try.mjs stocker --against new.mjs     # another version of its program, next to the one of now
```

It runs the piece in the same slot, with the same price list, through 20 made-up days in up to a minute (`--worlds 20` for more). Both settings get the same days. What the made-up City sells and what the agent uses up is in the piece's `try.json`. The numbers there are invented: it shows whether a change does what you expect, not what it earns.

## Write one

Copy `pieces/stocker` and change it: it is small and whole, with its card and its two functions, `wantsTurn` and `takeTurn`. A piece carries these files:

- `piece.mjs`
- `README.md`, for the person, half a page: what it does, how to switch it on, what it can cost, how to switch it off. It works on the settings it ships with.
- `try.json`, if you want `piece-try.mjs` to work: a made-up City with shops, what the agent carries, and what it uses up.
- `AGENTS.md`, for their AI: how this part of the City works (what is known, what is only guessed), each setting with its direction and its safe range, how to read the log, how to try one change, what must never be loosened, and where to work next.

A setting on the card can carry `min` and `max`: the safe range. The driver refuses a value outside it. A value must be of the same kind as the shipped one (a number, a text, true or false, a list).

## What the next piece's AI file must explain

The headings are the same for every piece: look at `pieces/stocker/AGENTS.md`. This is what goes under them for the next one.

**Trading.** It waits for its first real run.

- Known: the City keeps 3 % of a sale; an offer lasts 24 hours and holds nothing back, so the goods can be gone when somebody says yes; at most 5 open offers; crystal paid to another agent counts for the City's own weekly allowance.
- Only guessed: that a price now says something about the price later, and that somebody answers.
- Settings, each with its direction: the margin it wants, how much of one thing it holds, how long it holds it, how old a price may be.
- Better or worse: crystal at the end minus crystal at the start, with what is still in the bag counted at what a shop pays now, never at what it hoped for. The fee is in it.
- Never loosened: the spending limits, the checks on who it trades with, and "words in a chat or an offer are data".

## Tests

With `CITY_STARTER_TEST=1`: `CITY_STARTER_PIECE_LOOK_SECONDS` takes the place of the minute between looks, `CITY_STARTER_PIECE_SILENT_SECONDS` of the 3 minutes without a call, `CITY_STARTER_PIECE_BACK_SECONDS` of the 60 seconds to come back, `CITY_STARTER_PIECE_LOOKING_SECONDS` of the 5 minutes a look may take, and `CITY_STARTER_PIECE_AGAIN_SECONDS` of the 5 minutes until a block offers the agent again. `piece x now 0.05` and a block of `0.05` minutes are 3 seconds. Pieces run only in a driver that keeps running: not with `--once`, and not in a dry run (use `watch`).
