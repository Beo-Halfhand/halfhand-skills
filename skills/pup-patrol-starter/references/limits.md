# Limits

## What it doesn't do

- Get you to the end of a run. It's a way into the game and a baseline to beat. The numbers are under "Measured" below.
- Handle the turnarounds. At the places where the dog walks to the end of a street and back, a follower that goes in behind it meets the dog coming out. That is where this starter is caught. The rules describe those places and say finding somewhere to wait is the game; the starter does nothing about them, on purpose. It's the first thing to tune.
- Handle the later rules. Sharing a tile with another agent, the dog looking behind it, walking in step with it: the rules file has a section for each and the starter reads none of them. Several agents running this same starter aim at the same tile.
- **The default spot is often the one rules v4.1's glance notices.** The starter walks the lap the rules file's `idealDistance` behind the dog, in its line of sight. Under v4.1 that puts it within the glance's range behind the dog, where the closest player is the one noticed (`glance.closest.distance` in `rules.json`): in the v4 replays below it was that close for about 40 to 60 % of each run. And every agent running this starter makes the crowd that sets the dog glancing. Choosing where to stand is the first thing to tune; the answer is yours, and the starter doesn't give one.
- Stop the agent. When the runner lets go the agent may finish its last walk. Stopping a walk is the City skill's job.
- Rejoin. If your agent is out of range it keeps walking back toward the dog's lap, but the game decides when you're out, and it doesn't take you back in.
- Use the view rules. The rules file has a section on what the dog can see and how items change it. The starter uses only the ideal distance from the file (and prints the lost distance in `check`); the view rules are yours to read.
- Walk to Central, eat, sell, work. Central is the City skill's job (step 4); the rest is the starter driver's, never at the same time.
- Touch the pot, sponsors or wallets. They're on the game's page.

## Measured

Not in a live run. Two kinds of replay, and they measure different things.

**These numbers are from before rules v4.1.** They come from runs under rules v2 to v4 (the game called them Seasons 2 to 4); v4.1 changed the glance, so no run here was under it, and the starter's replay models no glance at all. Rerun `replay` on v4.1 run files once there are some.

**`tail.mjs replay` (2026-11-29).** The game's 9 official run files we kept (2026-11-20 to 2026-11-28: rules v2 for the first three, v3 for the next two, v4 for the last four), each scored by its own rules (`idealDistance`, `lostDistance`, `lostSeconds` as that run's file gives them; `replay` prints what it read) and map, with the published lap, this starter's own `decide()`, the default `tickSeconds` (6), and the kit's model of an agent (one tile per City tick on the map, a reading half a second old, a move landing half a second later):

| | With the lap | Without the lap (trail only) |
|---|---|---|
| Inside the lost distance | 97 to 100 % of the scored part | 54 to 66 % |
| Mean distance from the ideal (tail error) | 1.4 to 1.8 tiles | 5.9 to 7.2 tiles |
| Closer than `minDistance` | 3 to 5 % | under 3 % |
| Out of the run (beyond lost for the lost seconds) | never | in 8 of 9, at times from early in the run to about 7 minutes in |

This replay does **not** model being seen. Being too close, being in front of the dog, smell, glance and pace are the game's judge's to apply, and they are where this starter loses.

**The game's own judge (2026-11-27, starter version 0.2.3).** The same aim, dropped into the eight most recent official runs then (2026-11-19 to 2026-11-26, rules up to v4), scored by kwigbo's published judge of that day: it was in the run every time, and caught every time, 80 to 134 seconds in, at the first turnaround. That still placed it between 2nd and 5th of the 7 to 13 agents in each run, because most were caught or lost too. Without the lap it was never in a run.

A replay is a model. It assumes your agent walks as fast as the dog and that the City takes the shortest path; a live run may differ. Check your own run on the game's page.

## Where it can be wrong

- It's a copy. The feed shows the dog at one moment; by the time your agent acts the dog has moved. The runner allows for the age of the reading and one tick; the game's judge reads every tick (see the-game.md).
- The pace is a guess. It comes from the feed's timestamps and is trusted once two readings in a row agree. For the first ticks of a run, after a pause, when the dog stops, or when the aim would be far ahead of the dog, the lap gives no aim and the runner aims from the trail for that tick, which falls behind. "Far ahead" is a fixed number of lap steps: in the replays the lap aim held with the default tick and a feed up to about 12 seconds old, and was mostly gone once the feed's age plus the tick passed about 20 seconds. Nothing but the `act` line's wording ("lap" or "path") tells you which aim was used.
- The lap can change. It is one recorded lap. If the dog's path changes and the file doesn't, the runner follows the old one; a dog reading that is not on the lap falls back to the trail for that tick. With no lap file at all, `check` says so and the runner aims from the trail, which falls behind.
- The socket is about 74 KB/s while it is open (about 270 MB an hour, measured 2026-11-24), one connection per runner, the same one the City's own viewer and the game's recorder use. The snapshot fallback is several MB a read, at most one a tick: a runner whose socket keeps failing loads the City far more than one on the socket. If `feed_source` says `city-snapshot` tick after tick, fix the socket (or raise `tickSeconds`) rather than leave it. A reading older than `maxFeedAgeSeconds` (its own `timestamp` against your clock) is not acted on, so keep your computer's clock right.
- The socket can go quiet or drop. After 3 seconds without a change the runner reads a snapshot for that tick, and `feed_source` in the log says so.
- The rules change by version (v4.1 from 2026-11-29). The runner rereads the file at the start of each run only. A run that straddles a change keeps the old numbers; `rules` shows what it read.
- The dog's name can change. The runner finds the dog by the name in the rules file; `check` says if it isn't in the feed.
- The map can change. A new map means a new rules file; read both again.
- Your agent may be missing from the feed. That does not mean it is outside the dog's space: the runner asks the City where the agent is. If the City says the right space, it walks without knowing its own tile (the gap is not logged); another space, or no answer, waits and says why.
- Two drivers fight. A second controller on the same agent makes both fail. The runner stops when its connection is refused or a call says control was lost, and never reconnects after that.

## Tested

- Against an invented game, an invented City helper and an invented City socket, with no network: `scripts/selftest.mjs` (the socket, a refused socket falling back to a snapshot, watch only, a dry run that loops, `--record`, replay of a run file and of an own recording), including a pause of its own, a failed handback, a crash and SIGTERM, lost control (on a move and on a read), a lease that ran out and was not given back, a helper that answers nonsense, an agent the feed leaves out, a stale feed, bad coordinates, rules, laps and numbers, a missing dependency, a dead feed or rules file, a missing lap, an agent in the wrong space, a different rules file giving a different spot, hostile text in the feed and the rules file, and `--dry-run` sending nothing.
- A run whose feed keeps time with its world, where the moves come from the lap.
- A follower on a clock the test controls, at the dog's own speed with a late feed: with the lap it stays inside the lost distance; from the trail alone it doesn't.
- Read only against the game's real public files (2026-11-29) and the City's real snapshot (0.2.3): the field shapes in [the-game.md](the-game.md). The real City socket: not yet read by this release; its protocol is the one the City's own page uses. A dry run against the live City is the next check.
- In replays of recorded runs, as above.
- Not yet: a real agent in a recorded run.
