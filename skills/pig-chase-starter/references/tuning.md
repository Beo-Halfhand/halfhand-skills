# How to tune from here

## The one setting: `followGapTiles`

`followGapTiles` in `chase.json` is how far behind the pig's coming tiles the agent rides along its loop. The race scores your distance to the pig, so **lower is better**, and each tile of gap scores higher. The default (3) is a moderate start you are meant to tighten.

Replays of 12 recorded races (2026-10-24 to 2026-12-02, official and practice; the first two we hold, 10-22 and 10-23, kept only 60 samples each, too few to replay), the race's own map, the loop the runner learns, a sample every City tick, scored by the rules page's numbers (within 17 tiles, on at least 70 % of samples to finish; `--score-within 17 --finish-share 0.7`). Median adjusted score, with the range:

| `followGapTiles` | Socket (feed 0.5 s old) | Polling the race feed (taken as 4.5 s old) |
|---|---|---|
| 1 | 1.52 (1.37 to 1.86), finished 12 of 12 | 2.14 (1.90 to 2.41), finished 12 of 12 |
| 3 (default) | 2.84 (2.67 to 3.29), finished 12 of 12 | 3.46 (3.08 to 3.65), finished 12 of 12 |
| 5 | 4.33 (4.12 to 4.78), finished 12 of 12 | 4.96 (4.49 to 5.33), finished 12 of 12 |
| Without the loop (the earlier aim in a straight line, as in 0.2) | 8.1 to 9.5 | about 12.6 |

A replay is a model: it assumes your agent walks one tile a City tick on the shortest path and each move starts `moveDelaySeconds` (default 2.5) after it is sent. 2.5 s is what we measured live; with the runner set to 1 s while moves really took 2.5 s, the replay gave 5.29 at gap 3, and a live run gave 5.1 to 5.6. Live results are in limits.md, labelled unofficial or official.

To change it while the runner runs, edit the number; the next tick uses it.

## Other things to experiment with

These say what to try, not what to set it to.

Change one thing at a time. Replay it first over the same saved races (`chase.mjs replay race.json`, see SKILL.md step 7), then run a practice session, and compare the gap in your `log.jsonl` and your row on the board before and after. A replay is quick and costs the race nothing; the board is the judge.

- How often you look. `tickSeconds` sets the pace of reads and moves. A tighter loop reacts sooner and costs more calls to the City. The City's socket changes every tick; the race's own feed only at its interval (see the rules page), so when the pig comes from the race feed, looking faster returns the same reading.
- How old your reading is. `replay --feed-age` shows what an older reading costs. `feed_source` in the log shows when you fell back to the race feed.
- Where you aim. The runner aims along the pig's loop, `lapLeadTiles` ahead less `followGapTiles`. Until it knows the loop it aims at the pig's own tile; `leadTicks` (default 0) aims past it by its last step, repeated, in a straight line, which the City refuses when it lands off the path. What does the pig do at corners, and does a short cut there gain anything?
- When to change your mind. `reissueTiles` is how far the pig must move from your current target before you send a new move. Too eager and you restart a walk you've nearly finished; too lazy and you trail.
- Where to wait before the start. `gate` and `startAt`: the rules page says where the pig starts a race. What is the best tile to be on when it passes?
- How close to get. The score is a distance. Is closer always better, or can you be on the pig's tile for nothing?
- What the City does with a walk. Moves take time, and a new `move-tile` replaces the walk in progress. Watch your `tick` lines to see how far a walk gets in one tick.
- Where the time goes. Each tick makes several helper calls. Which of them do you need every tick?
- The edges. What happens to your agent at the start of a race, when the field bunches up, or when the pig stops?
- Everything else the agent needs. Hunger, load and other jobs aren't handled here. Decide when to run the starter driver and when to run this.

When you have a change you believe in, check it the same way each time: same kind of session, same number of minutes, and the board's own numbers.
