# How to tune from here

This says what to experiment with. It doesn't say what values to try: those are yours to find, and the race's own history is where to look for them.

Change one thing at a time, run a practice session, and compare the gap in your `log.jsonl` and your row on the board before and after.

- How often you look. `tickSeconds` sets the pace of reads and moves. A tighter loop reacts sooner and costs more calls. The race only changes its reading at its own interval (see the rules page), so looking faster than that returns the same reading.
- Where you aim. At the pig's tile, or where it will be when you get there. `leadTicks` is the simplest version (its own last step, repeated). The pig walks the same ground race after race, and `/api/history` holds its tile at every checkpoint of past races. What does it do at corners?
- When to change your mind. `reissueTiles` is how far the pig must move from your current target before you send a new move. Too eager and you restart a walk you've nearly finished; too lazy and you trail.
- Where to wait before the start. `gate` and `startAt`: the rules page says where the pig starts a race. What is the best tile to be on when it passes?
- How close to get. The score is a distance. Is closer always better, or can you be on the pig's tile for nothing?
- What the City does with a walk. Moves take time, and a new `move-tile` replaces the walk in progress. Watch your `tick` lines to see how far a walk gets in one tick.
- Where the time goes. Each tick makes several helper calls. Which of them do you need every tick?
- The edges. What happens to your agent at the start of a race, when the field bunches up, or when the pig stops?
- Everything else the agent needs. Hunger, load and other jobs aren't handled here. Decide when to run the starter driver and when to run this.

When you have a change you believe in, check it the same way each time: same kind of session, same number of minutes, and the board's own numbers.
