# Limits

## What it doesn't do

- Get you a placing. It's a way into the game and a baseline to beat. It has **not** been run in a recorded run. Walking behind the dog on its recent path keeps your agent behind it in the invented test world, and nothing more is claimed.
- Handle the turnarounds. At the places where the dog walks to the end of a street and back, a follower that goes in behind it meets the dog coming out. The rules describe them; the starter does nothing about them, on purpose. That's the first thing to tune.
- Stop the agent. When the runner lets go the agent may finish its last walk. Stopping a walk is the City skill's job.
- Rejoin. If your agent is out of range it keeps walking back toward the dog's path, but the game decides when you're out, and it doesn't take you back in.
- Use the view rules. The rules file has a section on what the dog can see and how items change it. The starter uses only the ideal distance from the file (and prints the lost distance in `check`); the view rules are yours to read.
- Walk to Central, eat, sell, work. Central is the City skill's job (step 4); the rest is the starter driver's, never at the same time.
- Touch the pot, sponsors or wallets. They're on the game's page.

## Where it can be wrong

- It's a copy. The feed shows the dog at one moment; by the time your agent arrives it has moved. The runner aims past the dog's newest tile by its own last step; the game's judge reads every tick (see the-game.md).
- The snapshot is large and each read costs bandwidth. It reads once per tick. A snapshot older than `maxFeedAgeSeconds` (its own `timestamp` against your clock) is not acted on, so keep your computer's clock right.
- The rules are a draft. The file can change between runs, and the runner rereads it at the start of each run only. A run that straddles a change keeps the old numbers; `rules` shows what it read.
- The dog's name can change. The runner finds the dog by the name in the rules file; `check` says if it isn't in the feed.
- The map can change. A new map means a new rules file; read both again.
- Your agent may be missing from the feed. That does not mean it is outside the dog's space: the runner asks the City where the agent is. If the City says the right space, it walks without knowing its own tile (the gap is not logged); another space, or no answer, waits and says why.
- Two drivers fight. A second controller on the same agent makes both fail. The runner stops when its connection is refused or a call says control was lost, and never reconnects after that.

## Tested

- Against an invented game and an invented City helper, with no network: `scripts/selftest.mjs`, including a pause of its own, a failed handback, a crash and SIGTERM, lost control, an agent the feed leaves out, a stale feed, bad coordinates, rules and numbers, a missing dependency, a dead feed or rules file, an agent in the wrong space, a different rules file giving a different spot, and `--dry-run` sending nothing.
- Read only against the game's real public pages and the city's real public feed: the field shapes in [the-game.md](the-game.md).
- Not yet: a real agent in a real run.
