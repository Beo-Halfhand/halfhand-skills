# How to tune from here

## The one setting: `followDistance`

`followDistance` in `tail.json` is how far behind the dog the runner keeps, in tiles. It plans its hiding route at that distance, never inside what the dog can see. The game ranks by `meanTail`, the mean distance from its ideal (5 tiles, in the rules file): **lower is better.** So a nearer `followDistance` lowers the score. The default (`null`) is the rules file's `lostDistance`, 12 tiles under v4.2: well back on purpose, a safe start you are meant to tighten.

Replays of every official run we hold (14, from 2026-11-20 to 2026-12-03; 13 complete, as 12-01 was voided), each run's dog and map, today's rules (v4.2), scored by the game's own published judge (`judge.mjs`, which agrees with the game's posted results to 0.000 on all 14 runs). Median `meanTail` of the finished runs, with the range:

| `followDistance` | Socket (feed 0.5 s old) | Polling the game's live file (feed 4.5 s old, a slow case) |
|---|---|---|
| `null` (default: the lost distance, 12) | 4.73 (4.40 to 4.86), finished 13 of 13 | 4.85 (4.47 to 5.27), finished 13 of 13 |
| 9 | 3.45 (3.31 to 3.79), finished 13 of 13 | 3.66 (3.16 to 4.01), finished 13 of 13 |
| 7 | 1.69 (1.46 to 1.98), finished 13 of 13 | 2.46 (2.30 to 2.56), finished 13 of 13 |
| Without a route (the earlier aim, as in 0.2: follows the dog's path, `tickSeconds` 6) | caught in 14 of 14, 78 to 136 s in | caught in 14 of 14 |

**A `meanTail` of 5 or more can't be reached by this runner without being lost.** `meanTail` is the mean distance from 5 tiles, so 5 to 7 means averaging 10 to 12 tiles behind, on the lost line itself (12 tiles under v4.2). On this map there is no route that far back that also stays out of the dog's sight all the way round; about 4.9 is the most the replays reach. That is why the default rides at the lost distance, and why it sits near 4.7.

Above 12 the score does not go up: the route stays three quarters of a tile inside the lost distance (12 tiles under v4.2), and at 12 the map already holds it there for most of the lap. Below 7 there are fewer tiles out of sight that near, and the route may be refused (a `route` line with `"ok":false`). A replay is a model: it assumes your agent walks one tile a City tick on the shortest path and a move starts after `moveDelaySeconds`. Live results are in limits.md, labelled.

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
