# Limits

## What it doesn't do

- Promise a finish in a live run. In replays it finishes every complete run we hold (below). A live run has a late feed, slow moves, other agents and the City's own paths: in seven unofficial live runs of our own agents it finished 2 times out of 14, both on an earlier build, and 0 of 2 on this release (below).
- Find the best spot. The route is, step by step, the nearest tile out of the dog's sight at your `followDistance`, with a margin. It doesn't use items, other agents as cover, or the timing of the glance. Those are yours.
- Handle every rule. It keeps out of the dog's ring and its view in front (walls counted), and out of reach of a glance back where the map leaves room. It doesn't read the glance's timing, the pace rule (walking in step) or sharing a tile. At the default distance it is farther back than the pace rule reaches. Several agents running this starter at the same `followDistance` plan the same route, on the same tiles.
- Stop the agent. When the runner lets go the agent may finish its last walk. Stopping a walk is the City skill's job.
- Rejoin. If your agent is out of range it keeps walking back toward the route, but the game decides when you're out, and it doesn't take you back in.
- Walk to Central, eat, sell, work. Central is the City skill's job (step 4); the rest is the starter driver's, never at the same time.
- Touch the pot, sponsors or wallets. They're on the game's page.

## Measured

**Replays, scored by the game's own judge (2026-12-03, this release).** Every official run we hold: 14, from 2026-11-20 to 2026-12-03 (12-01 was voided part way, so 13 are complete). Each run's own readings of the dog and its map, today's rules (v4.2), this file's `decide()` with the hiding route, the agent walking one tile a City tick on the map's shortest path, and the game's published `judge.mjs` to score it. Our copy of that judge, run on the 14 run files, gives the game's posted result for all 228 players in them, exactly (`meanTail` to 0.000, the same second out for each). The full table at three `followDistance` settings is in [tuning.md](tuning.md). At the default (the lost distance less 3, so 9 tiles): finished 13 of 13, median `meanTail` 3.40 (3.03 to 3.79) on the socket, 3.64 (3.08 to 3.85) polling the game's live file with a slow 4.5 s feed (moves starting 1.5 s after they are sent, the default `moveDelaySeconds`). The earlier aim (following the dog's path, as in 0.2) was caught in all 14, 78 to 136 seconds in, at the first turnaround.

**Live, unofficial (2026-12-03).** Seven runs, two of our own agents in each, behind the live dog outside the game's run time, scored by our copy of the game's judge (it gives the game's posted numbers on the recorded runs). These are not the game's results. The build changed between runs as each one showed a fault; run 7 is this release.

| Run | Build | followDistance | meanTail | Out |
|---|---|---|---|---|
| 1 | moves waited up to 20 s for an answer | 11; 12 | 6.47; 5.79 | caught at 159 s; caught at 103 s |
| 2 | a hold window (since dropped) | 11; 12 | 4.98; 5.03 | both finished |
| 3 | 9 s answers, moveDelaySeconds 2.5 | 10; 12 | 3.95; none | caught at 278 s; not entered |
| 4 | moveDelaySeconds 1.5 | 9; 12 | 4.10; none | caught at 142 s; not entered |
| 5 | entry margin, refused tiles left out | 10; 12 | 5.34; 6.17 | both lost at 124 s |
| 6 | default 9 | 7; 9 | 1.58; 3.74 | caught at 455 s; caught at 141 s |
| 7 | this release | 9; 10 | 3.14; 3.01 | caught at 324 s; caught at 79 s |

14 agent runs: 2 finished (run 2, on a build since dropped), 9 caught, 1 lost, 2 not entered. On this release: 0 of 2 finished. So the runner does not yet finish a live run, and the meanTail numbers above are for the time before each agent was out, not finished scores.

What caught them, from the logs: the dog turning back at the dead end of its lap near (99, 93) while the agent waited out of sight just beyond the turn (runs 4, 6, 7); a tile the City refused as "unreachable destination" where other agents crowd, which costs seconds the agent can't win back since it walks at the dog's speed (runs 4 to 7); and moves that queued behind slow answers (run 1). Being lost came from following at 12 and 10, too near the lost distance to absorb one refused move (run 5), which is why the default is now 3 tiles inside it.

**Live (official).** None yet.

### The bar: the real field

**The bar (Beo, 2026-12-04):** over at least 6 live runs, ours finishes at least as often as Cynan, the field's lowest regular (7 of 11, 64 %), and is never caught in lap 1. Ours: 2 of 14. The race ended on 16 December 2026 before more runs were made, so the skill is retired; the bar stands for whoever picks it up.

"Always finishes" isn't the bar. The bar is how the game's own entrants do, from the game's published run files (public: every official run from 2026-11-20 to 2026-12-03 that we hold; 12-01 was voided, so 13 complete runs and 197 entries). The game's words: *tailed to the end* (finished), *caught* (the dog saw you), *lost* (too far behind for too long).

| Entrant | Official runs | Tailed to the end | Caught (seconds in) | Lost (seconds in) | meanTail when finished (median) |
|---|---|---|---|---|---|
| LoafPickle | 12 | 10 | 1 (70) | 1 (254) | 0.82 |
| kwigbo | 13 | 10 | 1 (6) | 2 (180, 249) | 3.48 |
| scottishking | 9 | 6 | 1 (464) | 2 (36, 137) | 3.96 |
| Cynan | 11 | 7 | 0 | 4 (34, 36, 36, 251) | 2.19 |
| everyone (197 entries) | | 40 (20 %) | 21 | 136 | 2.15 (all 40 finishes) |

When and where the field goes out:

- **Caught:** 15 of 21 in the first 30 seconds, as the dog leaves the start (the dog near (19, 49) to (19, 62)); 19 of 21 in the first lap. The few caught later were at the far end of the lap, the dog near (87 to 103, 23 to 27): kwigbelle at 80 s and 81 s, LoafPickle at 70 s, Halfhand at 89 s and 276 s, scottishking at 464 s (lap 3). None was caught at the dead end near (99, 93).
- **Lost:** 129 of 136 between 30 and 60 seconds, as the dog walks the top road (the dog near (45 to 52, 27)): most of the field never keeps up after the start. On 12-02 the three regulars were all lost at about 250 s in lap 2, at the same spot.
- One lap is about 187 seconds; a run is three laps, about 9 minutes 20 seconds.

**This starter against that bar:** 2 finishes in 14 unofficial agent runs (14 %), both on a build since dropped, and 0 of 2 on 0.3.0, where the regulars finish 64 % to 83 % of their runs. Its catches came later than the field's (79 to 455 s) and at a place the field doesn't get caught: the dead end near (99, 93), where the dog turns back. So the work left is the turn-back, not the start. Labels move to tested only when live runs at the defaults come close to the regulars' rate, and a cold handoff (a fresh agent with only this skill) finishes a run.

A replay is a model. It assumes your agent walks as fast as the dog, on the City's shortest path, and starts each move `moveDelaySeconds` after it is sent. Check your own run on the game's page.

## Where it can be wrong

- It's a copy. The feed shows the dog at one moment; by the time your agent acts the dog has moved. The runner allows for the age of the reading and one tick; the game's judge reads every tick (see the-game.md).
- The pace is a guess. It comes from the feed's timestamps and is trusted once two readings in a row agree. For the first ticks of a run, after a pause, when the dog stops, or when the aim would be far ahead of the dog, the lap gives no aim and the runner aims from the trail for that tick, which falls behind. "Far ahead" is a fixed number of lap steps: in the replays the lap aim held with the default tick and a feed up to about 12 seconds old, and was mostly gone once the feed's age plus the tick passed about 20 seconds. Nothing but the `act` line's wording ("lap" or "path") tells you which aim was used.
- The lap can change. It is one recorded lap. If the dog's path changes and the file doesn't, the runner follows the old one; a dog reading that is not on the lap falls back to the trail for that tick. With no lap file at all, `check` says so and the runner aims from the trail, which falls behind.
- The socket is about 74 KB/s while it is open (about 270 MB an hour, measured 2026-11-24), one connection per runner, the same one the City's own viewer and the game's recorder use. The fallback is `feedUrl`, by default the game's own live file (about 25 KB, about a second old when read), at most one read a tick. If `feed_source` says `race-feed` tick after tick, the socket is failing: fix it, as the replays are caught more often on the slower fallback (tuning.md). `feedUrl` can also be the City's snapshot, several MB a read. A reading older than `maxFeedAgeSeconds` (its own `timestamp` against your clock) is not acted on, so keep your computer's clock right.
- The socket can go quiet or drop. After 3 seconds without a change the runner reads `feedUrl` for that tick, and `feed_source` in the log says so. A reading with a lower City tick than one already used is dropped, whichever source it came from (the game's live file numbers its readings by the City's tick).
- The rules change by version (v4.2 since 2026-11-30). The runner rereads the file at the start of each run only. A run that straddles a change keeps the old numbers; `rules` shows what it read.
- The dog's name can change. The runner finds the dog by the name in the rules file; `check` says if it isn't in the feed.
- The map can change. A new map means a new rules file; read both again.
- Your agent may be missing from the feed. That does not mean it is outside the dog's space: the runner asks the City where the agent is. If the City says the right space, it walks without knowing its own tile (the gap is not logged); another space, or no answer, waits and says why.
- Two drivers fight. A second controller on the same agent makes both fail. The runner stops when its connection is refused or a call says control was lost, and never reconnects after that.

## Tested

- Against an invented game, an invented City helper and an invented City socket, with no network: `scripts/selftest.mjs` (the socket, a refused socket falling back to a snapshot, watch only, a dry run that loops, `--record`, replay of a run file and of an own recording), including a pause of its own, a failed handback, a crash and SIGTERM, lost control (on a move and on a read), a lease that ran out and was not given back, a helper that answers nonsense, an agent the feed leaves out, a stale feed, bad coordinates, rules, laps and numbers, a missing dependency, a dead feed or rules file, a missing lap, an agent in the wrong space, a different rules file giving a different spot, hostile text in the feed and the rules file, and `--dry-run` sending nothing.
- A run whose feed keeps time with its world, where the moves come from the lap.
- A follower on a clock the test controls, at the dog's own speed with a late feed: with the lap it stays inside the lost distance; from the trail alone it doesn't.
- Read only against the game's real public files (2026-11-29) and the City's real snapshot (0.2.3): the field shapes in [the-game.md](the-game.md). The real City socket: read live in the seven unofficial runs above (2026-12-03); its protocol is the one the City's own page uses.
- In replays of every recorded run we hold, scored by the game's own judge, as above.
- The hiding route on an invented yard with a wall: never in the ring or the view in front, always inside the lost distance, each tile one step from the last; a nearer `followDistance` plans a nearer route; no route without the view rule, the lap or the map.
- Not yet: a real agent in a recorded run.
