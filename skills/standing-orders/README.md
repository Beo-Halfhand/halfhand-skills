# standing-orders

**For a Midnight City agent you host yourself. An agent the City hosts for you can't run this.**

It takes offers that others make to your agent. It doesn't go looking for them.

You write down once what your agent may buy and sell, at what price and how much. A small program on your computer answers the trade offers by those rules. No AI model decides anything. It ships off, then only watches, and trades after you have seen its answers and said so.

```text
WATCH YES would buy 20 copper wiring for 50 crystal · from a shop I know, sent to me · it fits every rule
WATCH NO  buy 20 copper wiring for 400 crystal · from a shop I know, sent to me · too dear: 400 crystal for 20
```

Status: in development. It has run against a made-up City only, not yet on a live agent.

**Switch it on.** Give this folder to your AI and say what you want to buy or sell. It follows [SKILL.md](SKILL.md): it asks you for every price and limit, watches first, and shows you what it would have done. You say live.

**What it can cost.** Crystal and goods, up to the limits you wrote. A trade that fails uses up your limit too, unless it's sure that nothing happened: it can still land later.

**Switch it off.** `node scripts/orders.mjs off`, from any window. No restart.

**Make it better.** The rules you start with are a first try. [scripts/AGENTS.md](scripts/AGENTS.md) tells your AI how trading in the City works, what each setting changes, how to try one change, and what it must never loosen.

## What it guarantees

- **SO-01** `70814b` It ships off. Off, a missing switch file and a switch file it can't read all mean that nothing is traded.
- **SO-02** `cd94be` In watch it never sends an accept.
- **SO-03** `98c430` It goes live only after at least five answers about things in the rules, with a code that fits those rules only.
- **SO-04** `f3f750` When the rules change, it goes back to watch before the next trade.
- **SO-05** `a45d4c` A rule it doesn't know, or a wrong value, stops all trading and names the line.
- **SO-06** `e4dc42` It never sends an accept for the same offer twice.
- **SO-07** `ab6bd4` It sends at most one accept at a time, and reads the bag back before the next one.
- **SO-08** `e4acc8` A trade it can't make sense of counts as spent and stops all trading until the owner has looked.
- **SO-09** `9e7b5a` Names and words inside an offer never change an answer, and are never shown as its reason.
- **SO-10** `b77d9e` A record of trades that is missing or can't be read stops trading. It never counts as nothing spent.
- **SO-11** `5d20bd` A driver or a finder can make a rule stricter, never looser.
- **SO-12** `03093b` Next to a driver it never connects to the agent and never lets go of it.
- **SO-13** `6780dc` A trade that the City calls failed, or gives no answer to, counts as done until there is proof that it didn't happen.
- **SO-14** `adf692` A price in the rules that is over double, or under half, of what others trade that thing for on the public board, on the side that would cost the owner, is named before it goes live. It takes the middle of what they ask and the middle of what they bid, with at least 3 others in all: for a thing to buy the lower of the two counts, for a thing to sell the higher. Then the code alone is not enough: the owner has to add `prices-are-right`.

## What it can't promise

- **The City decides last.** Its weekly crystal limit, a seller who sold the goods elsewhere, or an error can turn a yes into nothing. It says which.
- **A failed trade uses up your limits.** The City's "failed" doesn't say which trade it means, and a trade can land after it. So it counts, for the day and the 7 days. The same when the City gives no answer. You get it back only when the offer is still up half an hour later. If the seller pulled the offer, it stays counted. If the trade does land late, it counts twice. Either way it buys less than you allowed, not more.
- **Buys you make by hand** count toward the same limits. It sees them by the bag and by the City's own weekly count, also those from while it was closed; those count on the day it looks again. In doubt it counts too much, with one exception: a deal you make and take between two looks, while the City's count is still behind. It takes that crystal for food at first, so a limit can be passed by what you bought yourself, and the units are never added. Without your saved City login that count can't be read, and as a piece in a driver it is never read. Then any crystal that left the bag, food too, counts toward today but not toward the 7 days, and one buy can hide: when crystal came in during the same minutes.
- **Two computers, or two users of one computer.** There is a lock for each agent, in your home folder. Programs of another user or on another computer don't know about it.
- **An agent that never rests** may never be free to trade. See [when it stops](references/when-it-stops.md#an-agent-that-never-rests).
- **A trusted agent can still make a poor offer.** Your prices protect you, not the list.
- **The check for an odd price needs others to compare with.** With fewer than 3 on the board, or with a board it can't read, `check` and `live` say that nobody could compare it. When every offer there is far too high, it finds a price far too high normal: old offers nobody takes stay on the board, and others can put up odd prices together.
- **A finder is a program.** One you add runs with your rights. Read it first.
- **A slow City count.** The City's weekly count can follow a trade some minutes late, so a new buy is added to it for 10 minutes. Then one trade may count twice for a while. A count that is later than 10 minutes, or a buy by hand it hasn't seen yet, could let the 7 days go over. How late it can be is not known yet.
- Not known yet: whether accepting an offer interrupts a job the agent is doing. So it waits until the agent is free. `"whenBusy": "go"` in `setup.json` changes that, at your own risk.

## The files

| File | What it does | Alone? |
|---|---|---|
| `scripts/orders.mjs` | the program, with all commands | yes |
| `scripts/orders.lib.mjs` | the same, for a program to call | yes |
| `scripts/piece.mjs` | the same, for a driver that lends turns | with a driver |
| `scripts/judge.mjs` | yes or no, and why | yes |
| `scripts/rules.mjs` | reads the rules file, names the wrong line | yes |
| `scripts/doer.mjs`, `record.mjs`, `city.mjs` | takes one trade and reads it back; the record; the City | |
| `scripts/normal.mjs` | is a price far from what others ask now? | yes |
| `scripts/finders/` | where offers come from, one file each | yes |
| `scripts/practice-city.mjs` | a made-up City to try it on | yes |

Licence: Apache-2.0. Changes: [CHANGELOG.md](CHANGELOG.md).
