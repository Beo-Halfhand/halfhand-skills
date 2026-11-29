# Limits

## What it doesn't do

- Finish a race. This is a way into the race and a baseline to beat. The strategy follows a position that is already a little old when your agent starts walking to it, and your agent walks about as fast as the pig, so it stands still between ticks and trails. The numbers are under "Measured" below.
- Walk to Central. Getting your agent into the pig's space is the City skill's job (step 4).
- Eat, sell, work. Use the starter driver for those, between chases, never at the same time.
- Stop the agent. When the runner lets go the agent may finish its last walk. Stopping a walk is the City skill's job.
- Plan routes. It sends the agent to a tile; the City chooses the path.
- Race for prizes. Prizes are fōmz's to arrange.

## Measured

Not in a live race. In replays (`chase.mjs replay`, 2026-11-29) of the 9 races whose evidence files we kept (2026-11-20 to 2026-11-28: 2 official and 7 practice, one practice cancelled part way), with this starter's own `decide()`, the default `tickSeconds` (6) and `leadTicks` (1), and the kit's model of an agent: one tile per City tick, a move that lands half a second after it is decided, a start on the pig.

| Reading age | Mean gap | Within 3 tiles | Rough place |
|---|---|---|---|
| 0.5 s (the City's socket) | 8.3 to 9.6 tiles | 4 to 10 % of the time | near the bottom of the 8 to 17 agents recorded in nearly every slot (last in 5 of 9 races; at best 7th of 8 and 8th of 10) |
| 4.5 s (about as old as the race feed's) | 12.8 to 14.1 tiles | 2 to 3 % | last |

- It does not finish a race. Your agent walks about as fast as the pig, and with a 6 second tick it is always heading for where the pig was: it trails by roughly the distance the pig walks in a tick.
- The fresher reading is the biggest single gain the starter gets without new logic: about 4 tiles of mean gap. That is why it reads the City's socket first.
- The rough place is by mean distance among agents that stayed with the pig almost the whole race, not the race's score; the race's own board is the judge.

A replay is a model. It assumes your agent walks as fast as the pig in a straight line (the evidence file has no map) and that every move is accepted; a live race may differ. Check your own row on the board.

What would change it: knowing where the pig is going. It walks the same ground lap after lap, and tuning.md says where to look.

## Where it can be wrong

- Every reading is a copy. From the City's socket it is about half a second old; from the race feed (`latest.pig`), several seconds. The gap you log is the gap in that copy, not the race's score. A reading older than `maxFeedAgeSeconds` (by the feed's own clock, or against yours) is not acted on, so keep your computer's clock right.
- The socket can go quiet or drop. After 3 seconds without a change the runner uses the race feed for that tick, and `feed_source` in the log says so; it goes back to the socket when it speaks again.
- Your agent may be missing from the feed (it is a filtered list, and an agent can drop out for a moment between readings). That does not mean it is outside the pig's space: the runner asks the City where the agent is. If the City says the right space, it chases without knowing its own tile (the gap is not logged). If the City names another space, or says nothing, it waits and says why.
- A move can fail (an event holds the agent, another controller has it). The runner logs the City's reason, rests after three failures in a row, and never retries in a tight loop.
- The race can change its rules, its endpoints or its field names. `check` shows what it couldn't read. The rules page is the truth.
- Two drivers fight. A second controller on the same agent makes both fail. The runner stops when its connection is refused or a call says control was lost, and never reconnects after that.

## Tested

- Against an invented race, an invented City helper and an invented City socket, with no network: `scripts/selftest.mjs` (the socket, a refused socket, a resync after a missed change, a quiet socket, watch only, a dry run that loops, replay), including a pause of its own, a failed handback, a crash and SIGTERM, lost control, an agent the feed leaves out, a stale feed, bad coordinates and numbers, a missing dependency, and `--dry-run` sending nothing.
- Read only against the race's real public feed and results (2026-11-29): the field shapes in [the-race.md](the-race.md).
- The real City socket: not yet read by this release; its protocol is the one the City's own page uses. A dry run against the live City is the next check.
- In replays of recorded races, as above.
- Not yet: a real agent in a real race.
