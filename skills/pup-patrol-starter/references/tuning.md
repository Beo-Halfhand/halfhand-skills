# How to tune from here

This says what to experiment with. It doesn't say what values to try: they're yours to find, and the game's own practice page and run files are where to look.

Change one thing at a time, practise on the follow page or run a session, and compare your `log.jsonl` and the game's account of the run before and after.

- How often you look. `tickSeconds` sets the pace of reads and moves. The city feed is large. Faster costs more bandwidth and more helper calls. Is the dog's movement between two reads small enough to follow?
- How you read the dog's heading. The rules define it. The runner uses the trail you've seen; how well does that match?
- Where you aim. At the dog's path behind its next tile (`leadTicks`) or at its path behind where it is now. What is the cost of a bad guess?
- How long a trail to keep. `trailKeep`. Too short and you lose the path round a corner; too long and the path is old.
- How far behind. The runner uses the rules file's ideal distance, because the ranking measures it. Is there a better place to stand given how the dog sees, and when does it matter?
- The ends of a street. The rules describe places where the dog turns around. What happens to a follower there? What do the rules and the map say about where else to be?
- Where the dog can see. The rules file has a view section, with line of sight and items that change it. Which of it can your agent use, and what does it cost?
- Corners. The dog's loop has corners. Your agent walks tiles. What does a trail cut across a corner do?
- When to leave. The game can end your run. Is there a moment when it's better to back off than to push on?
- Starting a run. The start needs you in range for a time before the dog's first pass. Where, and how early?

Check each change the same way each time: same kind of session, same minutes, and the game's own result.
