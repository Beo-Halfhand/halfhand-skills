# How to tune from here

## The one setting: `followDistance`

`followDistance` in `tail.json` is how far behind the dog the runner keeps, in tiles. It plans its hiding route at that distance, never inside what the dog can see. The game ranks by `meanTail`, the mean distance from its ideal (5 tiles, in the rules file): **lower is better.** So a nearer `followDistance` lowers the score, and a farther one raises it, up to the lost distance (12 tiles under v4.2), where the game counts you out.

The default (`null`) is the rules file's `lostDistance` less 3 tiles: 9 under v4.2. The 3 tiles are slack. Your agent walks no faster than the dog, so a few seconds lost (a tile the City refuses, a slow answer, a detour round something standing in the way) are never made up; in live runs on 3 December 2026, agents riding at the lost line fell behind once and were lost 30 seconds later. Set it higher to score higher if your runs show you keep up; set it lower to score lower.

Replays of every official run we hold (14, from 2026-11-20 to 2026-12-03; 13 complete, as 12-01 was voided), each run's dog and map, today's rules (v4.2), scored by the game's own published judge (`judge.mjs`, which agrees with the game's posted results to 0.000 on all 14 runs). `moveDelaySeconds` at its default, 1.5. Median `meanTail` of the finished runs, the range, and how many of the 13 finished:

| `followDistance` | Socket, a move starts 1.5 s after it is sent | Socket, 1 s | Polling the game's live file (4.5 s old), 1.5 s | Polling, 1 s |
|---|---|---|---|---|
| `null` (default: the lost distance less 3, so 9) | 3.40 (3.03 to 3.79), 13 | 2.75 (2.43 to 3.13), 13 | 3.64 (3.08 to 3.85), 13 | 3.01 (2.47 to 3.25), 13 |
| 10 | 4.03 (3.87 to 4.38), 13 | 3.41 (3.06 to 3.72), 13 | 4.25 (3.71 to 4.49), 13 | 3.62 (3.12 to 3.90), 13 |
| 12 (the lost distance: no slack) | 4.33 (4.04 to 4.45), 13 | 3.75 (3.45 to 3.87), 13 | 4.52 (4.09 to 4.79), 13 | 3.96 (3.49 to 4.20), 12 |
| 7 | 1.89 (1.53 to 2.06), 12 | 1.17 (0.94 to 1.35), 12 | 2.62 (2.41 to 2.69), 10 | 1.90 (1.83 to 2.02), 12 |
| Without a route (the earlier aim, as in 0.2: follows the dog's path, `tickSeconds` 6) | caught in 14 of 14, 78 to 136 s in | | caught in 14 of 14 | |

A replay moves your agent exactly when and where it is told. A live run does not, which is why the replays finish at 12 and live runs at 10 and 12 were lost (limits.md has them, labelled). Below 8 the ring and the view in front leave fewer tiles to hide on, and the replays start to be caught.

**A `meanTail` of 5 or more can't be reached reliably by this runner.** `meanTail` is the mean distance from 5 tiles, so 5 to 7 means averaging 10 to 12 tiles behind, on the lost line itself. On this map there is no route that far back that also stays out of the dog's sight all the way round, and a live agent riding that far back has no room to fall behind. (A test build that kept each tile hidden for a whole tick reached 5.0 in one live run and 5.24 in socket replays, but on the polled feed it was caught in every replay, so it was dropped.)

Before the gate the route keeps 2.5 tiles inside the lost distance on every lap, for the game's entry check (SKILL.md, the strategy). At the default that changes nothing, as 9 is already inside; at 12 it is why the replays score 4.33 and not 4.73.

Above 12 the score does not go up: the route stays three quarters of a tile inside the lost distance, and at 12 the map already holds it there for most of the lap. Far below 8 there may be no route at all (a `route` line with `"ok":false`), and the runner follows the dog's path instead.

### `moveDelaySeconds`: set it to your agent, not lower

The route aims where the dog will be when your move starts. Measured on our live runs of 2026-12-03, by where the agent stood against its plan: about 1.5 seconds with this release, and 2.5 to 4 seconds in an earlier build that kept many moves waiting for the City's answer. The default is 1.5. A setting higher than the real delay only puts you nearer the dog (lower `meanTail`, as the 1 s columns show). A setting lower than the real delay puts you where the dog is looking: with a 2.5 s delay and the default setting, the replays are caught in every run. If the game's account of your run says you were seen, most often just after a bend in the lap, raise it by half a second.

To change it while the runner runs, edit the number; the next tick plans the route again.

## Other things to experiment with

These say what to try, not what to set it to.

Change one thing at a time, practise on the follow page or run a session, and compare your `log.jsonl` and the game's account of the run before and after.

- How often you look. `tickSeconds` sets the pace of reads and moves. The city feed is large. Faster costs more bandwidth and more helper calls. Is the dog's movement between two reads small enough to follow?
- How old your picture is. The feed says when its snapshot was true. How old is it when you act on it, and where is the dog by then? The socket in the-game.md is the other way to read the city.
- Where you aim. The runner aims on the lap behind where the dog will be next tick. How good is its guess of the pace, and what does a bad guess cost?
- Who else is on your tile. Everyone running this starter aims at the same spot. The rules have a section on that.
- The margins. The route keeps one tile outside what the dog sees and three quarters of a tile inside the lost distance (`SEEN_MARGIN_TILES` and `LOST_MARGIN_TILES` in `tail.mjs`). Thinner margins let it stand nearer; a late feed or a slow move then puts it in view.
- Where the dog can see. The rules file has a view section, with line of sight and items that change it. The route uses the ring, the view in front and the walls. Items change what the dog sees: which can your agent use, and what does it cost?
- Corners. The dog's loop has corners. Your agent walks tiles and the City picks its path. What does a short cut across a corner do to your gap?
- When the dog looks back. The rules say when it can and what it sees. Can you know before it does?
- When to leave. The game can end your run. Is there a moment when it's better to back off than to push on?
- Starting a run. The start needs you in range for a time before the dog's first pass. Where, and how early?

Check each change the same way each time: same kind of session, same minutes, and the game's own result.

Try a change in a replay first: download a few run files from the game's Runs tab, and run `tail.mjs replay run.json --lap dog-lap.json` before and after (SKILL.md step 7). The runner's own replay doesn't model being seen, so it can tell you about distance and pace, not about getting caught. The game publishes its judge (`https://tail.kwigbo.com/judge.mjs`, the file its own page runs): run your replay's positions through it, as the table above was made, or practise and read the game's account.
