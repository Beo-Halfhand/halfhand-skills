# Limits

## What it doesn't do

- Finish a race. This is a way into the race and a baseline to beat. The strategy follows a position that is already a little old when your agent starts walking to it, and your agent walks about as fast as the pig, so it stands still between ticks and trails. The numbers are under "Measured" below.
- Walk to Central. Getting your agent into the pig's space is the City skill's job (step 4).
- Eat, sell, work. Use the starter driver for those, between chases, never at the same time.
- Stop the agent. When the runner lets go the agent may finish its last walk. Stopping a walk is the City skill's job.
- Plan routes. It sends the agent to a tile; the City chooses the path.
- Race for prizes. Prizes are fōmz's to arrange.

## Measured

Not in a live race. In a replay: the starter's own aiming code was dropped into three recent recorded practice races (the public evidence files, one sample a city tick, 2026-11-24 to 2026-11-26), walking one tile a tick like the pig on the city's map of Central, with a tick of 6 seconds, a feed 2.5 seconds old and a move that lands a second after it is decided. It was scored the way the rules page says, on 2026-11-27.

- It was inside the race's range for between a fifth and two fifths of the samples. The rules ask for far more than that to finish, so it did not finish any of the three.
- Its average gap was close to the edge of the range. Most of the agents that finished averaged about a tile or less.
- It still came out ahead of most of the field: between 21st and 148th of the 250 to 1,000 agents that followed the pig at all, behind all 8 to 10 finishers.
- About three targets in ten were not walkable tiles (the lead points straight on while the pig turns), so those moves went nowhere.

A replay is a model. It assumes your agent walks as fast as the pig and that the City takes the shortest path; a live race may differ. Check your own row on the board.

What would change it: knowing where the pig is going. It walks the same ground lap after lap, and tuning.md says where to look.

## Where it can be wrong

- The feed is a copy. `latest.pig` is where the City said the pig was at `sourceMs`, read some seconds ago. The gap you log is the gap in that copy, not the race's score. A reading older than `maxFeedAgeSeconds` (by the feed's own clock, or against yours) is not acted on, so keep your computer's clock right.
- Your agent may be missing from the feed (it is a filtered list, and an agent can drop out for a moment between readings). That does not mean it is outside the pig's space: the runner asks the City where the agent is. If the City says the right space, it chases without knowing its own tile (the gap is not logged). If the City names another space, or says nothing, it waits and says why.
- A move can fail (an event holds the agent, another controller has it). The runner logs the City's reason, rests after three failures in a row, and never retries in a tight loop.
- The race can change its rules, its endpoints or its field names. `check` shows what it couldn't read. The rules page is the truth.
- Two drivers fight. A second controller on the same agent makes both fail. The runner stops when its connection is refused or a call says control was lost, and never reconnects after that.

## Tested

- Against an invented race and an invented City helper, with no network: `scripts/selftest.mjs`, including a pause of its own, a failed handback, a crash and SIGTERM, lost control, an agent the feed leaves out, a stale feed, bad coordinates and numbers, a missing dependency, and `--dry-run` sending nothing.
- Read only against the race's real public feed: the field shapes in [the-race.md](the-race.md).
- In replays of recorded races, as above.
- Not yet: a real agent in a real race.
