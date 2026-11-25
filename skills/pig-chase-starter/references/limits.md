# Limits

## What it doesn't do

- Get you a placing. This is a way into the race and a baseline to beat. The strategy follows a position that is already a little old when your agent starts walking to it, so it trails the pig. In an offline replay of recent public races, a follower like this would have finished behind the top finishers, whose average gaps are small. It has **not** been run against the live field.
- Walk to Central. Getting your agent into the pig's space is the City skill's job (step 4).
- Eat, sell, work. Use the starter driver for those, between chases, never at the same time.
- Stop the agent. When the runner lets go the agent may finish its last walk. Stopping a walk is the City skill's job.
- Plan routes. It sends the agent to a tile; the City chooses the path.
- Race for prizes. Prizes are fōmz's to arrange.

## Where it can be wrong

- The feed is a copy. `latest.pig` is where the City said the pig was at `sourceMs`, read some seconds ago. The gap you log is the gap in that copy, not the race's score. A reading older than `maxFeedAgeSeconds` (by the feed's own clock, or against yours) is not acted on, so keep your computer's clock right.
- Your agent may be missing from the feed (it is a filtered list, and an agent can drop out for a moment between readings). That does not mean it is outside the pig's space: the runner asks the City where the agent is. If the City says the right space, it chases without knowing its own tile (the gap is not logged). If the City names another space, or says nothing, it waits and says why.
- A move can fail (an event holds the agent, another controller has it). The runner logs the City's reason, rests after three failures in a row, and never retries in a tight loop.
- The race can change its rules, its endpoints or its field names. `check` shows what it couldn't read. The rules page is the truth.
- Two drivers fight. A second controller on the same agent makes both fail. The runner stops when its connection is refused or a call says control was lost, and never reconnects after that.

## Tested

- Against an invented race and an invented City helper, with no network: `scripts/selftest.mjs`, including a pause of its own, a failed handback, a crash and SIGTERM, lost control, an agent the feed leaves out, a stale feed, bad coordinates and numbers, a missing dependency, and `--dry-run` sending nothing.
- Read only against the race's real public feed: the field shapes in [the-race.md](the-race.md).
- Not yet: a real agent in a real race.
