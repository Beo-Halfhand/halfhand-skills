# Limits

## What it doesn't do

- Promise a finish in a live race. In replays it finishes every race we could replay (below). A live race has a late feed, slow moves, other agents and the City's own paths; live results are listed below as they come, labelled.
- Know the loop at once. It learns the pig's loop from the City's socket in the first lap it sees (or from `lapFile`). Until then it aims at the pig's own tile, which trails by a few tiles for about one lap (0.3.0 aimed past it in a straight line and lost most of its first moves to "unreachable destination").
- Walk to Central. Getting your agent into the pig's space is the City skill's job (step 4).
- Eat, sell, work. Use the starter driver for those, between chases, never at the same time.
- Stop the agent. When the runner lets go the agent may finish its last walk. Stopping a walk is the City skill's job.
- Plan the path. It sends the agent to a tile on the pig's loop; the City chooses the path there.
- Race for prizes. Prizes are fōmz's to arrange.

## Measured

**Replays (2026-12-03, 0.3.0).** 12 recorded races (2026-10-24 to 2026-12-02; 10-22 and 10-23 kept only 60 samples each, too few to replay), the race's map, this file's `decide()` riding the loop, a sample every City tick, scored by the rules page's numbers. At the default `followGapTiles` (3): finished 12 of 12, median adjusted score 2.84 (2.67 to 3.29) on the City's socket, 3.46 (3.08 to 3.65) with a 4.5 s old reading (about as old as the race feed's). The earlier aim in a straight line (0.2) scored 8.1 to 9.5 on the socket and about 12.6 on the race feed, and trailed by roughly the distance the pig walks in a tick. The table at three settings is in [tuning.md](tuning.md).

**Replays again (2026-12-24, 0.3.4).** The 11 races the race's board still held in full (27 November to 23 December 2026, 4 official and 7 practice), on that day's map, with the loop taken from the race of 20 December. At the default settings: finished 11 of 11, median adjusted score 2.98 (2.52 to 3.26) on the City's socket, 3.39 (2.28 to 4.14) with a 4.5 s old reading.

**Live, unofficial (2026-12-03 and 2026-12-04).** Our own agents behind the live pig outside race times, scored by our copy of the race's scoring (it gives the race's posted numbers on its recorded samples), every full window of three laps in each run. These are not the race's results.

| Run | Settings | Adjusted score (windows) | Finished |
|---|---|---|---|
| 2 | gap 3, `moveDelaySeconds` 1 | 5.12 to 5.60 (8) | all |
| 2 | gap 5, `moveDelaySeconds` 1 | 6.72 to 7.16 (8) | all |
| 3 | gap 3, `moveDelaySeconds` 2.5 (now the default) | 2.84 to 3.92, mean 3.27 (9) | all |
| 3 | gap 1, `moveDelaySeconds` 2.5 | 1.36 to 1.75, mean 1.56 (9) | all |
| 4 | all defaults (gap 3, `moveDelaySeconds` 2.5), this release | 2.94 to 3.36, mean 3.09 (8) | all |
| 4 | gap 5, `moveDelaySeconds` 2.5, this release | 4.37 to 4.80, mean 4.57 (8) | all |
| 5 (4 Dec) | all defaults, 0.3.0, a new folder (no saved loop); the City skill of 2026-12-04, Node 26.14.0 | 2.34 to 2.57, mean 2.45 (8 after the loop was learned); 6.93 (1, the window that began while it caught up) | all |
| 6 (4 Dec) | all defaults, **0.3.1** (aims at the pig's own tile until the loop is known), a new folder (no saved loop); the City skill of 2026-12-04, Node 26.14.0 | **5.87** (1, the window that began while it caught up; run 5's was 6.93); then 2.37 to 3.07, mean 2.57 (8); all 9: mean 2.94 | all |

**Run 6 and the first window.** In run 5 the 0.3.0 runner aimed up to 10 tiles past the pig in a straight line until it had learned the loop, and the City refused 10 of its first 13 moves. Run 6 used the 0.3.1 default (aim at the pig's own tile until the loop is known). None of its 241 moves was refused (140 confirmed; 101 not answered within 9 s and replaced by the next one, as in every run). The loop (266 tiles) was learned 2 min 6 s after the first reading. The first window still scored 5.87: when the run started the agent was 14 to 29 tiles from the pig, and catching up is what that window measures. A runner started while the pig is near the gate, or a little before the race, starts nearer.

**The cold handoff (4 December, Beo's gate for "tested").** A fresh agent with only this skill, city-driver-starter and the owner's two facts (the City skill's folder and the agent id) ran our agent Garr as a practice run, from 19:57 to 20:38 UTC, with no help. It got Garr into the chase, the run finished, and the race's own practice board posted it: a finished run, 540 checkpoints, average distance 3.42 (the whole run, catching up included). Its own three-lap windows: 6.20 (catching up from 35 tiles), 3.72, then 13 windows with a mean of 2.88, all finished; 377 moves, none refused. Where it stopped or guessed:
- `check` failed: Garr was in another district. Step 4 named `travel-district`, but not that travel needs `connect` first and `disconnect` after. It guessed right. Step 4 now says so.
- How to get a score: the docs said the log can't give one, and pointed nowhere else. It wrote its own scorer from the rules page. `the-race.md` now points to the practice board's `recentRuns[]`.
- In the paddock before the 21:00 official race the feed listed Garr in `prestart[]` with no sign-up. It moved Garr out of Central before the gate on its own judgement. That race's published evidence (fōmz's board) has Garr neither on the grid nor in the results. It also shows that standing in Central doesn't put an agent on the grid: 76 of the 153 agents in Central at the start weren't on it. SKILL.md now says so.
- Also stale or missing: the version (0.3.0 in SKILL.md; fixed), `--watch` writing to the chase's own log, the socket's half-hourly restart, and "most moves" for `not_awaited` (it saw 42 %).
It did not enter an official race (we never enter our own agents in one), so "enters" was a practice run.

**The second cold handoff (4 December, 21:36 to 22:49 UTC, on the final 0.3.1 docs).** Same setup, a new fresh agent. Garr got in, the run finished, and the practice board posted it: 779 checkpoints, average distance **2.85**, qualifying (`eligible: true`). 587 moves, none refused; the runner's logged gap averaged 2.60. Where it stopped or guessed:
- `check` failed: Garr was inside a building, where `travelDistricts` is empty. Step 4 named only `travel-district`. It found `exit-building` in the City skill and wrote its own loop to wait for arrival. Step 4 now covers both.
- Where to read the posted score: the docs said `chase.mjs results` reads practice runs; it doesn't. It used `curl`. The docs now say so.
- Also stale: the 0.3.0 pin line in `with-the-starter.md`, "the real City socket: not yet read" in this file, and "many" moves `not_awaited` (it saw 49 %). All fixed.
- Outside the skill: at 22:38:21 UTC Node was upgraded on the machine under the running runner. From then on it could not start the City's helper (`spawn … ENOENT`), the board closed the run, and the final disconnect failed. The lease had lapsed by then; Garr's own driver took it back at 23:00. city-driver-starter's troubleshooting now has a row for it.

Neither run was clean, so the skill stays in development. Both are in `built-against.json`.

Run 1 (3 December) was an earlier build that was never released: it waited for the City's answer to each move, trailed by about 16 tiles and finished no window. After it: three runs, two agents each (runs 2 to 4; every window inside 17 on every sample). Run 2 showed live moves start about 2.5 s after they are sent, not 1 s, so the agent rode three tiles further back than set; run 3 set 2.5 and landed where the replays say. Run 4 is this release as published, with moves that stop waiting for an answer after 9 seconds, on a config holding only `skillDir` and `agentId`. Run 5 (one agent, 4 December) is the same release on the City's skill of that morning, from a folder with no `pig-lap.json`: until it learned the loop (about 2 minutes) it aimed past the pig in a straight line, and the City refused 10 of those 13 moves as `unreachable destination`; after that, none was refused. (An earlier version that waited for the City's answer to each move before going on, run 1, trailed by about 16 and finished no window.)

**Official.** None yet.

A replay is a model. It assumes your agent walks one tile a City tick on the shortest path and that every move is accepted; a live race may differ. Check your own row on the board.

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
- The real City socket: read in every live run on 4 December (runs 5 and 6 and both cold handoffs), with the race feed covering its half-hourly restarts.
- In replays of recorded races, as above.
- Not yet: a real agent in a real race.
