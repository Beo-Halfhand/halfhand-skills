# Limits

## What it doesn't do

- Get you to the end of a run. It's a way into the game and a baseline to beat. The numbers are under "Measured" below.
- Handle the turnarounds. At the places where the dog walks to the end of a street and back, a follower that goes in behind it meets the dog coming out. That is where this starter is caught. The rules describe those places and say finding somewhere to wait is the game; the starter does nothing about them, on purpose. It's the first thing to tune.
- Handle the later rules. Sharing a tile with another agent, the dog looking behind it, walking in step with it: the rules file has a section for each and the starter reads none of them. Several agents running this same starter aim at the same tile.
- Stop the agent. When the runner lets go the agent may finish its last walk. Stopping a walk is the City skill's job.
- Rejoin. If your agent is out of range it keeps walking back toward the dog's lap, but the game decides when you're out, and it doesn't take you back in.
- Use the view rules. The rules file has a section on what the dog can see and how items change it. The starter uses only the ideal distance from the file (and prints the lost distance in `check`); the view rules are yours to read.
- Walk to Central, eat, sell, work. Central is the City skill's job (step 4); the rest is the starter driver's, never at the same time.
- Touch the pot, sponsors or wallets. They're on the game's page.

## Measured

Not in a live run. In a replay: the starter's own aiming code was dropped into the game's eight most recent recorded official runs (the public run files, 2026-11-19 to 2026-11-26), walking one tile a city tick like the dog, with a tick of 6 seconds, a feed 2.5 seconds old and a move that lands a second after it is decided. The game's own published judge scored it under the rules of the day it was checked (2026-11-27).

- It was in the run every time (8 of 8).
- It was caught every time, 80 to 134 seconds in, at the first turnaround.
- That placed it between 2nd and 5th of the 7 to 13 agents in each run, because most agents in those runs were caught or lost too.
- With a feed 5 seconds old, or a tick of 10 seconds, it was still in all 8.
- Without the lap file (aiming from the trail it has seen, as versions before 0.2.3 did) it was never in a run: it settled further behind the dog than the rules allow.

A replay is a model. It assumes your agent walks as fast as the dog and that the City takes the shortest path; a live run may differ. Check your own run on the game's page.

## Where it can be wrong

- It's a copy. The feed shows the dog at one moment; by the time your agent acts the dog has moved. The runner allows for the age of the reading and one tick; the game's judge reads every tick (see the-game.md).
- The pace is a guess. It comes from the feed's timestamps and is trusted once two readings in a row agree. For the first ticks of a run, after a pause, when the dog stops, or when the aim would be far ahead of the dog, the lap gives no aim and the runner aims from the trail for that tick, which falls behind. "Far ahead" is a fixed number of lap steps: in the replays the lap aim held with the default tick and a feed up to about 12 seconds old, and was mostly gone once the feed's age plus the tick passed about 20 seconds. Nothing but the `act` line's wording ("lap" or "path") tells you which aim was used.
- The lap can change. It is one recorded lap. If the dog's path changes and the file doesn't, the runner follows the old one; a dog reading that is not on the lap falls back to the trail for that tick. With no lap file at all, `check` says so and the runner aims from the trail, which falls behind.
- The snapshot is large and each read costs bandwidth. It reads once per tick. A snapshot older than `maxFeedAgeSeconds` (its own `timestamp` against your clock) is not acted on, so keep your computer's clock right.
- The rules change by season. The runner rereads the file at the start of each run only. A run that straddles a change keeps the old numbers; `rules` shows what it read.
- The dog's name can change. The runner finds the dog by the name in the rules file; `check` says if it isn't in the feed.
- The map can change. A new map means a new rules file; read both again.
- Your agent may be missing from the feed. That does not mean it is outside the dog's space: the runner asks the City where the agent is. If the City says the right space, it walks without knowing its own tile (the gap is not logged); another space, or no answer, waits and says why.
- Two drivers fight. A second controller on the same agent makes both fail. The runner stops when its connection is refused or a call says control was lost, and never reconnects after that.

## Tested

- Against an invented game and an invented City helper, with no network: `scripts/selftest.mjs`, including a pause of its own, a failed handback, a crash and SIGTERM, lost control (on a move and on a read), a lease that ran out and was not given back, a helper that answers nonsense, an agent the feed leaves out, a stale feed, bad coordinates, rules, laps and numbers, a missing dependency, a dead feed or rules file, a missing lap, an agent in the wrong space, a different rules file giving a different spot, hostile text in the feed and the rules file, and `--dry-run` sending nothing.
- A run whose feed keeps time with its world, where the moves come from the lap.
- A follower on a clock the test controls, at the dog's own speed with a late feed: with the lap it stays inside the lost distance; from the trail alone it doesn't.
- Read only against the game's real public files and the city's real public feed: the field shapes in [the-game.md](the-game.md).
- In replays of recorded runs, as above.
- Not yet: a real agent in a recorded run.
