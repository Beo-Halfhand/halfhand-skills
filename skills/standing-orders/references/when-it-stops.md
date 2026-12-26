# When it says no, waits or stops

`status` first, then this table.

| It says | What it means | Do |
|---|---|---|
| `STOPPED: rules.json line 12: …` | a mistake in the rules | fix that line. It goes on at the next look |
| `STOPPED: I tried to buy … and can't tell whether it happened` | the City gave no clear answer, and the bag doesn't settle it | look at the agent's bag in the City. `clear yes` if the trade happened, `clear no` if not |
| `STOPPED: the record of trades … is missing or can't be read` | it doesn't know what was spent | put `state/trades.json` back from a backup. Lost for good: `new-record yes` starts an empty one and keeps the damaged file beside it. Then today and the 7 days count from zero, so ask the owner first |
| `STOPPED: this agent already has an orders folder` | two folders would mean two daily limits | use the folder it names |
| `nobody has hold of the agent right now` | your driver is paused, or isn't running | start it. No driver: `"driver": "none"` in `setup.json` |
| `the City's skill has no API token yet` | the City's skill isn't set up | finish the City's own guide first |
| `the City itself lets me pay out only …` | the City would refuse this buy | the owner changes it in the agent's room, "Weekly crystal limit", "Save limit" |
| `the City turned down a buy today …` | the same, seen the hard way. It buys nothing more until tomorrow, so it never feels out the limit | the same |
| `NOT SURE: …` | the City said failed or gave no answer, and the bag shows nothing. It may still land, so it counts as spent or sold | nothing. `NOT DONE` follows when the offer is still up half an hour later, and the count is given back |
| `an offer fits and waits: the agent is busy with a job` | it trades at a free moment | nothing. After 10 looks it says so once more |
| `another program is looking for this agent right now` | two were started, or one was killed a moment ago | close one, or wait a minute |
| `a trade was sent and its answer isn't in yet` | the time ran out, or the program closed | nothing: the next look reads it back first, also when it is switched off |
| `… came in while crystal left: counted as bought by hand today` | it can't say what the crystal was for | nothing. It would rather count too much |
| `The rules changed since you said live` | it only watches now | read `answers`, then `live` again |
| no answers at all | no offers for the things in your rules | check the item ids, and that somebody made an offer **to your agent** |
| `0 new answers` | the offers are the same as last time | nothing |
| `First "watch"` | it was switched off | `watch`, then `live` |

## After a trade

It reads the bag, the offers and the City's weekly count until it is sure: a few seconds with a clear yes, about 12 seconds after a "failed", up to two minutes without an answer.

**"Failed" is no proof that nothing happened.** The City's "failed" names no offer, so it can be about another trade, and a trade can land after it. So it counts as done, and so does one without an answer. Only an offer that is still up half an hour later gives the count back. A trade that lands late shows up as a buy by hand and counts twice: too much, never too little.

Trading goes on after it, with two brakes. After five such trades in a day nothing more is traded that day. And when the City's reason could be your own weekly limit, it buys nothing more that day.

If there was no answer and the bag can't settle it, it says STOPPED and counts the trade as done. That happens when something moved that doesn't fit, when it was closed in between, and when more than 100 offers for the item are up. An offer it tried once is never tried again, whatever came of it. Ask for a new offer.

## An agent that never rests

Before it accepts, it looks whether the agent is free, for up to 24 seconds in each look. An agent that fishes or mines all day may have short pauses between two actions, and one of those is enough. If it finds none, the log says `An offer that fits has been waiting for 10 looks`.

Then you can set `"whenBusy": "go"` in `setup.json`. **Not known yet:** whether the City breaks off the job when the agent accepts an offer. Try it once at a moment when that costs little, and look what the agent does next. In a live event it always waits.
