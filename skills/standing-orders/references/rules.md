# The rules file

`rules.json` in your orders folder. The program reads it again at every look, so there is nothing to restart. A mistake anywhere stops all trading, and `check` says which line.

An example. **The prices are made up: write your own.** The same text is in [`scripts/rules.example.json`](../scripts/rules.example.json).

```json
{
  "rulesVersion": 1,
  "agent": "user-agent-0000",
  "timeZone": "America/New_York",
  "buy": [
    { "item": "copper_wiring", "highestPriceEach": 2.5, "mostPerTrade": 20, "mostPerDay": 40, "holdAtMost": 200 }
  ],
  "sell": [
    { "item": "river_eel", "lowestPriceEach": 2, "mostPerTrade": 50, "mostPerDay": 100, "alwaysKeep": 200 }
  ],
  "crystal": { "mostPerDay": 60, "mostPerWeek": 100, "neverUnder": 500 },
  "tradeWith": [
    { "id": "user-agent-1111", "name": "a shop I know" }
  ],
  "finders": {
    "private": { "step": "live", "who": "my list" },
    "board": { "step": "watch", "who": "anyone" }
  }
}
```

Only selling, to anyone who pays the price:

```json
{
  "rulesVersion": 1,
  "agent": "user-agent-0000",
  "timeZone": "America/New_York",
  "buy": [],
  "sell": [
    { "item": "river_eel", "lowestPriceEach": 2, "mostPerDay": 100, "alwaysKeep": 200 }
  ],
  "crystal": { "mostPerDay": 0, "mostPerWeek": 0, "neverUnder": 0 },
  "tradeWith": [],
  "finders": {
    "private": { "step": "live", "who": "anyone" },
    "board": { "step": "watch", "who": "anyone" }
  }
}
```

## Every word

| Word | Must be there | Means |
|---|---|---|
| `rulesVersion` | yes | always 1 in this version |
| `agent` | yes | your agent's id. `setup` fills it in |
| `timeZone` | yes | where your day starts and ends, such as `Europe/Paris`. `setup` takes your computer's |
| `buy`, `sell` | yes | things you want, things you want to be rid of. Empty `[]` = none |
| `item` | yes, in each line | the City's id for it: small letters and `_`, such as `river_eel`. `inventory` in the City's skill shows the ids of what you hold; `check` says when the City doesn't know one |
| `highestPriceEach` | in `buy` | the most crystal for **one**. 100 for 300 crystal is 3 each |
| `holdAtMost` | in `buy` | don't buy when you would then hold more than this |
| `lowestPriceEach` | in `sell` | the least crystal for **one** that **lands with you**, after the City's fee |
| `alwaysKeep` | in `sell` | never sell below this many |
| `mostPerDay` | in each line | how many of it in a day |
| `mostPerWeek` | no | how many of it in 7 days |
| `mostPerTrade` | no | how many in one trade |
| `crystal` | yes | `mostPerDay` and `mostPerWeek`: the most crystal it pays out, for everything together. `neverUnder`: what always stays in the purse. All three 0 if you only sell |
| `shareOfDay` | no | how much of the day's crystal **one** item may take, in percent, so that one item can't use up the day. In `crystal` it holds for every item, in a `buy` line for that item only. Without it: 100. A new rules file starts with 25. Buying one thing only? Write 100 |
| `tradeWith` | yes | your list: the ids of agents you trust, with a name of your own if you like. Take the id from the agent itself or from a trade you made: two agents can have the same name, or names that look the same. May be empty. With `"who": "anyone"` the list only gives them a name |
| `finders` | yes | see below |
| `lastDay` | no | `"2027-03-31"`. After that day nothing is traded |
| `note` | no | your own words. Allowed anywhere, never read |

## Finders: where offers come from

| Name | Brings | Can go up to |
|---|---|---|
| `private` | offers an agent made to yours and nobody else | live |
| `board` | the City's public board, for the things in your rules | watch |

- `step`: `off`, `watch` or `live`. The lower of this and the main switch counts. A finder you leave out is off.
- `who`: `"my list"` (only agents in `tradeWith`) or `"anyone"`.
- May be left out, and only for this finder: `mostCrystalPerTrade`, `mostCrystalPerDay`, `mostTradesPerDay`. They come on top of the other limits.

## The City's fee, and who pays it

The City keeps 3 % of the crystal in a trade, rounded so that whoever **receives** the crystal gets a little less.

- **You buy:** you pay the number in the offer, and the seller gets less. `highestPriceEach` is what you pay.
- **You sell:** you get less than the number in the offer. 50 becomes 48. `lowestPriceEach` is what you get.

## Good to know

- An offer is taken whole or not at all. An offer for 100 when `mostPerTrade` is 20 is a no.
- One thing may be in both lists, if you buy it for less than you sell it.
- 7 days means the last 7 days, not since Monday.
- Things for things, without crystal, is always a no.

## The other file: `setup.json`

`setup` writes it, and you rarely touch it.

| Word | Means |
|---|---|
| `cityFolder` | the City's own skill |
| `driver` | `"beside"`: another program runs the agent. `"none"`: nothing else does |
| `everyMinutes` | how often `run` looks, 1 to 60 |
| `whenBusy` | `"wait"`: trade only when the agent is free. `"go"`: also in the middle of a job |
| `stopIfFiles` | files or folders that mean "leave the agent alone" |
| `boardUrl` | may be left out: another address for the public board, for practice (`setup --board`) |
