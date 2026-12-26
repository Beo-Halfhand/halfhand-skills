# Use it from a driver

Three ways, from least work to most. In all three the rules, the switch and the record stay in the owner's orders folder, so you can move from one to the next without changing the rules.

## 1. Next to it

Nothing to change. `run` uses the City connection your driver holds and waits for a free moment. `stopIfFiles` in `setup.json` lists files or folders that mean "leave the agent alone": a file, or any `.json` in a folder. One with an `"until"` time that is over doesn't count.

## 2. As a library

```js
import { makeOrders } from '<this skill>/scripts/orders.lib.mjs';
import { makeCity } from '<this skill>/scripts/city.mjs';

const city = makeCity({ folder: '<the City skill>', agent: '<agent id>', driver: 'beside' });   // or an object of your own, below
const orders = makeOrders({ dir: '<orders folder>', city, log: (line) => myLog(line), mayI: () => (racing ? 'a race is on' : null) });
const r = await orders.pass();   // at a free moment, every few minutes. Never throws
```

`r` is `{ state, line, answers, trade, wants }`. `state` is `off`, `watch`, `live`, `busy`, `broken`, `stopped` or `error`. A look takes seconds; one with a trade up to about two minutes. A look by `off` still reads back a trade that was sent before. Don't send anything for the agent meanwhile.

- `mayI()` returns null or a reason to wait. It is asked before the look and again right before an accept.
- `tighten(offer, holds)` is asked for every offer. It returns null, or the owner's own words with a stricter number, such as `{ highestPriceEach: 2 }` or `{ holdAtMost: 50 }`, or `{ no: true }`. Its words: `highestPriceEach`, `lowestPriceEach`, `holdAtMost`, `alwaysKeep`, `mostPerTrade`, `mostPerDay` and `mostPerWeek` (of that item), and `neverUnder`. Stricter values count, looser ones don't. A word it doesn't know, a function that throws and an `async` one all mean no.
- `lendsTurns: true`, with `wantsTurn()` and `useTurn(ask, given)`, is for finders that walk or talk. `given` is `{ yes, id, until, may, over, hands: { move, say, look } }`. `useTurn` always comes back with `{ id, done, why }`.

**Your own City object** needs `offers(item or null)` → `{ ok, offers }` with the City's own fields, `bag()` → `{ ok, items }`, and `accept(offerId)` → `{ sent, status, reason, received: { item, qty } }`. `status` is `confirmed`, `failed` or `unknown`; `sent: false` only when it is sure that nothing left. A `failed` or `unknown` that the bag doesn't show counts as spent: the City's "failed" names no offer, and its helper can fail after the accept went out. Leave `received` empty if you don't know it; never guess. May be left out: `free()` → null or why not now, `allowance()` → `{ allowed, limit, used, left }`, `board(item, cursor)`, `begin()` → `{ ok, why }` and `end()`. With `allowance()` it can settle a trade the City gave no answer to; without it, it has to stop more often.

## 3. As a piece

[`scripts/piece.mjs`](../scripts/piece.mjs) is for a driver that makes every City call itself and lends turns. With city-driver-starter 0.7 or newer, `node driver.mjs piece standing-orders get` puts it in place, and `update` keeps it new. With another driver, copy the whole `scripts/` folder into it as `pieces/standing-orders/`: it carries a [README](../scripts/README.md) for the owner and an [AGENTS.md](../scripts/AGENTS.md) for their AI. It exports a card (`piece`), `checkSettings(settings)`, `wantsTurn(eyes)` and `takeTurn(turn)`.

| The driver hands over | |
|---|---|
| `eyes` and `turn` | `me`, `settings.folder`, `watch`, `now()`, `log(line)`, `read(command, …)` → `{ ok, data, why }` with the City helper's own answer in `data` |
| only `turn` | `do('accept-trade', offerId)` → `{ sent, status, code, reason, data }`, `over()`, `wait(seconds)` |

- `sent: false` means nothing went out. Anything else counts as "it may have happened", whatever the status says. After a no from the driver the same offer rests for 10 minutes.
- `over()` is true from the moment the turn ends. After that `do` must refuse; `read` must still work for a minute. The piece comes back within one read.
- `wait(seconds)` takes that long, or throws when the turn is over.
- `left()`, on both, may be left out: `{ crystal }`, what the piece may still spend today. An offer above that gets a no, and no turn is asked for it.

- Every `read` must answer or throw within a set time. One that never answers holds up all looks until the driver restarts.

`wantsTurn` looks, answers and writes down. It asks for a turn only when an offer fits. The lower of the driver's switch and the owner's counts. When a trade went through, `takeTurn` returns a note, `gives: { 'trade@1': { side, item, qty, crystal, offerId } }`: `side` is `buy` or `sell`, `crystal` is what left the purse or landed in it. A trade that was read back late is told in the next turn; the piece asks for one.

The driver's money limits come on top of the owner's. If the driver says no, nothing counts as spent. If it sent the accept and the City said `failed`, this piece counts it, also when the driver gives the amount back.

To see it work in such a driver without the City: `node scripts/slot.selftest.mjs <city-driver-starter/scripts>`, with city-driver-starter 0.7 or newer. It runs the real driver against its made-up City: 9 cases, about 90 seconds.
