# Changelog: pup-patrol-starter

## 0.3.4 (2026-12-25, in halfhand 0.23.0)

- Takes city-driver-starter 0.7.x too. Its race kit is the one of 0.6.0, with a new version line. Still retired: only so that the self-test fits the newest driver.
- One check of the self-test measured the clock on the wall and could fail on a busy computer. It now adds up the runner's own waits.

## 2026-12-24: retired

The race, Tail the Pup Patrol by kwigbo, ended on 16 December 2026. The label is now "retired": the code stays here to read, and nobody keeps it up to date. No code changed and the version stays 0.3.3. The race's site no longer serves the rules file the runner needs, so a real start stops before it connects. If the race comes back, the label goes back to in development.

## 0.3.3 (2026-12-23, in halfhand 0.17.0)

- **A wait no longer costs the agent.** Copy `race-kit.mjs` and `driver.mjs` of city-driver-starter 0.6.0 together: the City's lease lasts about 5 minutes and reads do not renew it, so a runner that waited longer (at the gate, or for the feed) lost its agent. With the 0.6.0 kit it sends the City helper's `heartbeat` while it waits. A kit of 0.3.x to 0.5.x still has the fault. The runner's own code did not change; the fake City's lease now runs out by the clock.
- **Takes city-driver-starter 0.3.x, 0.4.x, 0.5.x or 0.6.x.** city-driver-starter 0.6.0 adds plain commands, named holds and spending limits, and leaves the race kit's rules as they were (its `race-kit.mjs` changed only its version line). The docs now say to keep the driver off the agent with `node driver.mjs hold race <minutes>` and to end that with `node driver.mjs release race` (driver 0.6.x); `pause.mjs` stays for 0.3.x to 0.5.x. The install line names 0.6.0. PUP-11's text says 0.3.x, 0.4.x, 0.5.x or 0.6.x. No change to the runner itself.

## 0.3.2 (2026-12-09, in halfhand 0.16.0)

- **Takes city-driver-starter 0.3.x, 0.4.x or 0.5.x.** city-driver-starter 0.5.0 has field fixes for the driver (selling in place, `pending` actions, lease recovery, a stuck check, `jobs`) and leaves the race kit's rules as they were (its `race-kit.mjs` changed only its version line; its guard still stops on a lost lease, since a race runner hands the agent back to the owner's driver when it ends). The install line now names 0.5.0. PUP-11's text says 0.3.x, 0.4.x or 0.5.x. No change to the runner itself.

## 0.3.1 (2026-12-09, not released on its own; in halfhand 0.16.0)

- **Takes city-driver-starter 0.3.x or 0.4.x.** city-driver-starter 0.4.0 adds `setup` and `update` for owners and leaves the race kit as it was (its `race-kit.mjs` changed only its version line), so the pin now takes either; a driver of any other version is still refused before anything connects, with the install line, which now names 0.4.0. PUP-11's text says 0.3.x or 0.4.x. No change to the runner itself.

## In halfhand 0.14.1 (2026-12-04; the skill stays 0.3.0, docs only)

- **The bar is the real field** (Beo, 2026-12-04). `references/limits.md` has the game's own entrants' record from its published run files (13 complete official runs, 197 entries, 2026-11-20 to 2026-12-03): how often the regulars finish (64 % to 83 %), when and where the field is caught (15 of 21 in the first 30 seconds, none at the dead end near (99, 93)) and lost (129 of 136 between 30 and 60 seconds), next to this starter's unofficial live runs (2 of 14). No code change. Beo set the bar on 2026-12-04: over at least 6 live runs, finish at least as often as Cynan (64 %), and never be caught in lap 1. The status note says so.

## 0.3.0 (2026-12-04, in halfhand 0.14.0)

- Rechecked on 2026-12-04 against the City skill `2026-12-04T08:08:36Z`: nothing the runner or the race kit uses changed. Self-test 250/250 on Node 26.14.0 and 26.12.1. No pup run on the new skill; the race kit it shares ran live in the pig starter's run 5.
- **A hiding route.** At the start the runner plans, for every step of the dog's published lap, a tile the dog can't see (its ring, its view in front, walls), as near `followDistance` as the map allows and one tile from the last, and walks it beside the dog. In replays of the 14 official runs we hold (2026-11-20 to 2026-12-03), scored by the game's own judge, it finishes all 13 complete runs at the default; the earlier aim was caught in all 14, at the first turnaround. Scores at three settings, socket and polling: references/tuning.md.
- **`followDistance`** (default `null`: the rules file's `lostDistance` less 3, so 9 under v4.2; at the lost distance itself two live agents fell behind and were lost): the one setting to tune; nearer scores lower (better). `moveDelaySeconds` (default 1.5, from live runs on 2026-12-03): how long a move takes to start. `tickSeconds` now defaults to 3 (from 2 up).
- A move goes out without waiting for the City's answer (at most 4 in flight); the answer is logged when it comes, so the runner keeps pace with the dog.
- The polling fallback is the game's own live file (`https://tail.kwigbo.com/data/live.json`, about 25 KB) instead of the City's several-MB snapshot, which still works as `feedUrl`.
- A `route` log line says whether a route was planned, and why not.
- Before the gate the route keeps 2.5 tiles inside the lost distance (`ENTRY_MARGIN_TILES`), so the game's entry check holds; elsewhere three quarters of a tile. From a live run where an agent was not entered.
- A tile the City answers "unreachable destination" for is left out of the route for 5 minutes, with its neighbours, and the route is planned again (`refused_tile` in the log). From live runs where the dog walked into an agent whose hiding tiles were refused one after another. The runner also never aims at a tile another agent stands on.
- The default `followDistance` keeps 3 tiles inside the lost distance (see above).
- Live, unofficial, on 3 December 2026: seven runs with two of our own agents; 2 of 14 finished, both on a build since dropped, and 0 of 2 on this release. Every run is in limits.md, labelled. Status stays in development.
- From the outside review of 3 December 2026: the route planner refuses a lap and lost distance too big to plan safely (`ROUTE_CELL_BUDGET`) and makes its first plan before connecting; the fallback is described as the game's live file everywhere; the replay prints the real default.
- Needs city-driver-starter's race-kit with `onOutcome` and moves that stop waiting for an answer after 9 seconds (`not_awaited` in the log), both in this release.

**Credit: the outside reviews (two rounds, fresh reviewers) and the held-out test writers listed at the end of this entry.**

- The dog comes from the City's own spectator socket first (about half a second old), with a City snapshot as the fallback when the socket is quiet, closed or refused. A snapshot older than a reading already used is refused (the City's snapshot copies are not always in step, seen since 2026-11-22). `log.jsonl` says where each reading came from (`feed_source`, and `source` on every `tick`). New setting `citySocket`.
- Watch only: `--watch [--minutes N] [--record FILE]` reads the dog and never runs the City's helper. A recording carries the rules and lap it was read with.
- A dry run that loops: `--dry-run --minutes N` reads and decides every tick and logs `would`; a plain `--dry-run` is still one look.
- Replay as a command: `replay FILE [--lap dog-lap.json]` runs this file's own `decide()` over a run file from the game (its rules and map inside) or an own recording, offline, and scores it by that run's rules.
- The loop, the socket, replay and the space checks moved into city-driver-starter's `race-kit.mjs`, shared with pig-chase-starter. Needs city-driver-starter **0.3.x** (`driver.mjs` and `race-kit.mjs`).
- In the self-test every address must be 127.0.0.1, and a test feed without `CITY_SOCKET_URL` never opens the real City socket.
- Docs: the-game.md describes both City sources; limits.md has replay numbers over 9 recorded official runs (2026-11-20 to 2026-11-28); a plain README.
- From kwigbo's issue #1 (thanks kwigbo): the-game.md describes the rules v4.1 glance and points to its `rule` string in `rules.json`; limits.md warns that the default spot, the ideal distance behind the dog, is often the one v4.1's glance notices (where to stand is left to you); "rules version", not "season"; the Measured numbers are dated as runs under rules v2 to v4, before v4.1; and the dog comes from the City's socket, not a snapshot every tick (above), with a note on what a failing socket costs the City.
- Outside reviews, rounds 1 and 2 (fresh reviewers, no High): readings are newer by the City's tick, and a City restart starts the dog's path again instead of freezing the run; a recording carries the map; `--start` keeps the scored window, and an own recording is scored from two minutes in, by time, after a one minute lead-in; a socket reading over 10 s old falls back to a snapshot; `outOfTheRunAtSecond` says `never` or `unknown`; limits.md quotes no rule numbers; a config that is not a JSON object is refused. Held-out tests (29, from the README's guarantees, by a reviewer who never saw the code) in `held-out/`.

## 0.2.3 (first public release)

**Credit: kwigbo's rules and public run files, an outside audit of the starters (2026-11-20), and the outside reviews of the sibling Pig Chase starter's release.** Each fix has a selftest check that fails on 0.2.2.

- It follows the dog's published lap now, and aims for the delay. 0.2.2 aimed at a spot behind where the dog had last been seen. Replayed in the game's recorded official runs, with the agent walking at the dog's own speed and a feed a few seconds old, that left the agent standing still between ticks until it was further back than the rules allow: it was never in a run. 0.2.3 reads `dog-lap.json` (next to the rules file, same host only), measures the dog's pace from the feed's own timestamps, and aims on the lap behind where the dog will be one tick from now. In the same replays it is in every run and is caught at the first turnaround (limits.md has the numbers). With no lap file it runs as before and says so.
- The game is on Season 4. the-game.md names the new sections of the rules file; limits.md says the starter handles none of them.
- Outside text is data (audit M9). SKILL.md tells the agent so. The runner drops agent names from the feed, cleans and cuts the dog's name and the map path before printing them, and `rules` labels them.
- Every loop has a number for a limit (audit M8): a tick limit and an end time, no `Infinity`.
- A read that says the agent was taken stops the run (exit 1, no reconnect); a lease that ran out on a read gets one reconnect at the next tick, and if that is not granted the run stops as control lost. Before, both were logged and the run went on to the end of `--minutes` sending nothing, and exited 0.
- From the Pig Chase starter's 0.2.2: the size cap is counted while a body arrives; `--fast` and `--crash-after` need `CITY_STARTER_TEST=1`; after a pause lifts nothing is sent until the reconnect worked, and an unclear reconnect stops the run; a City skill update on connect stops it (exit 3); `--dry-run` says why when it decides nothing and exits 1; a negative tile is never sent; a feed that is not JSON is reported without its raw bytes; the self-test removes its temporary folder.
- From an outside review of this release: the lap aim waits until two paces in a row agree and is dropped when it would land far ahead of the dog (a wrong first place on a street the lap passes twice, or an old reading, could send the agent past the dog); a snapshot no newer than the last one is skipped; the helper's own error text is cleaned before `check` and `--dry-run` print it, and the City's `reason` before it is logged (the `error` in a `read_failed` or failed `act` log line is still the helper's own text, cut but not cleaned); a helper answer that is not an object is an error, not a crash.
- Docs: pause the base driver for longer than the tail runs; don't start the tail while you drive the agent by hand from the same City skill folder.

## 0.2.2 (not released)

**Credit: an outside review and two stranger runs of the 0.2.1 preview, started from fōmz's round 3 fixes.** Each fix has a selftest check that fails on 0.2.1.

- The agent's own space must be known. If the City names none and the agent's row in the feed names none, the runner waits; it used to walk toward a dog that might be in another space.
- A feed whose npcs or agents is not a list is an error value, not a crash; a rules file with a dog name over 80 characters is refused (it was logged on every tick).
- A `startAt` more than 7 days away is refused at start (exit 2) rather than waited for: the first version waited 7 days and then started the agent early. Start the runner closer to the time.
- Needs city-driver-starter **0.2.3**: no reconnect and no resend after a stop, the run limit or a pause; a PAUSE file holding `null` is still a pause; `pause.mjs` does not overwrite or remove someone else's pause.
- Docs: a "Try it without a City" section (the fakes, their environment variables, where the call record is, the failure switches), `--minutes` described the way the code takes it, the README version, a note that the self-test takes 3 to 4 minutes, and what a PAUSE at start sends. The fake servers now say when their port is taken.

## 0.2.1 (not released)

**Credit: fōmz's round 3 review of the sibling Pig Chase starter (2026-11-20).** Four more findings, each fixed with a selftest check that fails on 0.2.0:

- A PAUSE that is already there at start is honoured before the first connect. The old runner connected, then paused, so the agent was taken for a moment it should never have been. Now the first connect comes after the pause check; with `PAUSE-tail` in place the agent is never connected at all.
- No move after a stop or the end of `--minutes`. A SIGTERM, Ctrl-C or the duration limit that arrives while the dog feed is being read used to be followed by one more move. Every send now goes through one gate in the driver's guard (`canSend`), which checks the stop flag, the end time and a fresh pause immediately before sending, and again before a resend after a reconnect.
- The dog reading must name its space. A reading with no `spaceId` skipped the check that both are in the same space, so the agent could be sent to chase while standing in another space (Forest, say). A feed reading with no valid space is now refused, and `decide()` waits on one.
- Needs city-driver-starter **0.2.2** (any 0.2.x loads): its guard has the `canSend` gate, and its own first connect is inside try/finally.

## 0.2.0 (not released)

**Credit: fōmz's review of the sibling Pig Chase starter (2026-11-20).** Every point he raised applies here too and is fixed, each with a selftest check that fails on the old behaviour. The ones that start in the driver are in city-driver-starter 0.2.0.

### Fixed

- Its own pause. The tail reads and writes `PAUSE-tail` / `RELEASED-tail`. Pausing the base driver no longer pauses the tail, and taking one pause off no longer resumes the other. (`pause.mjs --runner tail`.)
- `released: true` only when the disconnect worked. A failed disconnect writes `released: false`, is retried, and flips to `true` only when a retry works. The old runner wrote `true` whatever happened.
- Every exit disconnects. The run is in try/finally: an exception, Ctrl-C or SIGTERM each ends in one disconnect; a failed final disconnect is exit 1 and said on the terminal.
- No automatic reconnect after `control_lost`. It stops, says so, and neither reconnects nor disconnects. Only our own expired lease gets one reconnect; a refused one counts as control lost.
- Not being in the feed is not "outside the space". The City's own context says where the agent is. An agent the feed leaves out, in the right space, still tails; another space, or no answer, waits and says why. `check` agrees.
- Pinned dependency. The runner needs city-driver-starter 0.2.x (install command and URL in the docs and in every error), checks the version at start, and the selftest now FAILS when it is missing instead of printing SKIP and passing.
- Feed freshness, strict tiles, finite numbers. A stale or cached feed sends nothing (`maxFeedAgeSeconds`, from the feed's own `timestamp`). Dog and agent tiles and space names are validated; targets must be plain tiles on the game's map, and the rules file's distances must be finite numbers above 0. Config numbers must be real finite numbers in range, and `--minutes Infinity` (and `1e999`, `0x10`, a string) is refused.

### Also fixed after an outside review of this branch

- No readable map means no moves: the runner stops before connecting unless `"allowNoMap": true`. The map is read only from the rules file's own host. The rules file must name the dog.
- `--minutes` is no longer overrun by a long `tickSeconds`: every sleep stops at the end time.
- The lead is clamped, and a jump of the dog across the map is not extrapolated, so a respawn can't send the agent far away.
- Addresses must be https (plain http only for this computer) and a redirect is refused, so a feed can't be steered to another host.
- A missing `sequence` no longer stalls the loop; a pause that arrives while reading stops the move that was about to be sent; error lines never echo a query string.
- A connect whose answer can't be read is handed back at once, and a disconnect needs `released: true` (both from the driver).

### Added

- `LICENSE` (Apache-2.0), `--version`, `references/troubleshooting.md`, this file.
- A rotating `log.jsonl` (5 MB, three old files), lines tagged `runner: tail`.

## 0.1.0

First version: read the game's rules and the city's public feed, walk behind the dog with `move-tile`, PAUSE, honest logs.
