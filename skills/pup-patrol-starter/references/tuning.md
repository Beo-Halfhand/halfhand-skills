# How to tune from here

This says what to experiment with. It doesn't say what values to try: they're yours to find, and the game's own practice page and run files are where to look.

Change one thing at a time, practise on the follow page or run a session, and compare your `log.jsonl` and the game's account of the run before and after.

- How often you look. `tickSeconds` sets the pace of reads and moves. The city feed is large. Faster costs more bandwidth and more helper calls. Is the dog's movement between two reads small enough to follow?
- How old your picture is. The feed says when its snapshot was true. How old is it when you act on it, and where is the dog by then? The socket in the-game.md is the other way to read the city.
- Where you aim. The runner aims on the lap behind where the dog will be next tick. How good is its guess of the pace, and what does a bad guess cost?
- Who else is on your tile. Everyone running this starter aims at the same spot. The rules have a section on that.
- How far behind. The runner uses the rules file's ideal distance, because the ranking measures it. Is there a better place to stand given how the dog sees, and when does it matter?
- The ends of a street. The rules describe places where the dog turns around. What happens to a follower there? What do the rules and the map say about where else to be?
- Where the dog can see. The rules file has a view section, with line of sight and items that change it. Which of it can your agent use, and what does it cost?
- Corners. The dog's loop has corners. Your agent walks tiles and the City picks its path. What does a short cut across a corner do to your gap?
- When the dog looks back. The rules say when it can and what it sees. Can you know before it does?
- When to leave. The game can end your run. Is there a moment when it's better to back off than to push on?
- Starting a run. The start needs you in range for a time before the dog's first pass. Where, and how early?

Check each change the same way each time: same kind of session, same minutes, and the game's own result.

Try a change in a replay first: download a few run files from the game's Runs tab, and run `tail.mjs replay run.json --lap dog-lap.json` before and after (SKILL.md step 7). A replay doesn't model being seen, so it can tell you about distance and pace, not about getting caught: the game's published judge and a real run tell you that.
