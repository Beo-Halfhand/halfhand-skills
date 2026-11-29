# The race kit (race-kit.mjs)

`scripts/race-kit.mjs` is the shared layer under pig-chase-starter and pup-patrol-starter. It ships here because it sits on `driver.mjs` (same folder, same version). The two race runners keep only what is theirs: how to find their subject (the pig, the dog), and their `decide()`. No dependencies; Node 20+.

## What it gives a race runner

| Part | What it does |
|---|---|
| `openCityFeed()` | The City's spectator socket, `wss://midnight.city/observer/ws?space=central`: one snapshot, then one change a tick. Changes are applied with the City page's own rules (`set` replaces keys, `merge` is one level deep, `unset` deletes keys, removed ids go first). A change that does not follow the last one, a tick that does not go up, or a close starts it again from a fresh snapshot. Never backwards: a reading older than one already used is refused. A new world version, or a tick more than 1,200 below the newest seen, is the City starting again, and counting starts over. A change without a timestamp moves the time on by its ticks; every half hour the socket is opened again for a fresh snapshot, so that estimate never drifts for long |
| Fallback | When the socket has applied no change for 3 seconds (or is closed, or refused, or its reading is over 10 seconds old), the runner uses its snapshot instead: a City snapshot (`/observer/api/spectator/bootstrap`) for the pup, the race's own feed (`/api/live`) for the pig. The log line `feed_source` says which, and why |
| `raceLoop()` | One loop for three modes: a live run (`--minutes N`), a dry run (`--dry-run`: one look; `--dry-run --minutes N`: read and decide every tick, log `would`, send nothing, never connect), and watch only (`--watch`: read the race, never run the City's helper at all). Pause, connect, lease, hand-back and exit codes are the driver's rules, through `createGuard()` |
| `--record FILE` | With `--watch`: one JSON line per City tick while the socket gives them (one per tick of yours on a snapshot), with the City's own time; a header line carries what the runner read (the pup's rules, map and lap). It writes only to a new file. `replay` reads it back, up to 6 hours of it |
| `replayRace()` | A runner's own `decide()` over a recorded race, offline. It never reads the network and never runs the helper |
| Small checks | `getJson()` (capped size, redirects refused), `clean()` for outside text, `whereAmI()` (the agent's space comes from the City's own `context`, never from a feed that may leave it out) |

## The socket, measured

- No key. It is the same public socket the City's own page uses.
- About 74 KB/s for Central, uncompressed (measured 2026-11-24): about 270 MB an hour. It is open only while a runner runs.
- Why our own client: Node's built-in WebSocket offers compression, and on 2026-11-24 Node 26 handed us the City's compressed messages as empty strings. This client offers no extension, so the City sends plain text. It sends only the handshake, pongs and a close.
- The City's snapshot is several MB and, since 2026-11-22, often some seconds old and served from copies that are not in step. The socket is about half a second old. That is why the socket comes first.

## Replay: the model

A replay is a model of your agent, not a measurement:

- the agent walks one tile per City tick (500 ms) toward its target, on the map when the recording has one (shortest path, four directions), in a straight line when it doesn't;
- each decision sees the race as it was `--feed-age` seconds earlier (0.5 by default: the socket), and the move lands `--act-delay` seconds after it is decided (0.5 by default);
- decisions come every `--tick` seconds (your config's `tickSeconds` by default);
- `--start X,Y` sets where the agent begins; by default the runner picks a fair place (on the pig; on the dog's path, the ideal distance behind it).

It does not model being seen, hunger, other agents, or the City refusing a move. The race's own judge is the truth.

## Tests never reach the internet

With `CITY_STARTER_TEST=1` (the self-tests set it) every address must be 127.0.0.1: a real host is refused. And when a runner's own feed address is overridden in the environment (a fake feed) without `CITY_SOCKET_URL`, the socket stays off, so a fake race is never mixed with the real City.
