# Changelog: pig-chase-starter

## 0.3.6 (2026-12-26, in halfhand 0.24.1)

Three points from a reader's review.

- **How old is the pig? The runner now counts with the race server's own time** (`collection.serverMs`). It counted with `nowMs`, which is when the race last read the City. That can stand still when the race stops reading. If your computer's clock was slow as well, an old pig passed as a fresh one. A feed without `collection.serverMs` works as before, and no reading that was refused as too old is let through now.
- **On the race's feed it aims a little further ahead.** The aim along the loop counts the reading's age, and that was about 2 seconds short: about 4 tiles. On the City's socket it can aim one tile further ahead, because the reading's age is no longer always counted as 0.
- **The gate and `next` go by the server's time too**, so a race that stopped reading no longer looks further away than it is.
- `references/the-race.md` describes today's evidence file. `replay` could read it already. The page also says how big it is, and that `replay` can't read the compact copy.
- The line about `hold race` names driver 0.7.x too.
- New: `scripts/clock.selftest.mjs`.

## 0.3.5 (2026-12-25, in halfhand 0.23.0)

- Takes city-driver-starter 0.7.x too. Its race kit is the one of 0.6.0, with a new version line.
- One check of the self-test measured the clock on the wall and could fail on a busy computer. It now adds up the runner's own waits.

## 2026-12-24: the docs agree about finishing (the code is still 0.3.4)

- SKILL.md said the runner "does not finish a race", and one line of the README said it finishes none. Both were left over from before 0.3.0, when it followed the pig in a straight line. Since it rides the pig's loop it finishes: every recorded race we could replay, and every practice run of ours with a released version. It has still not run in an official race.
- Replayed again with 0.3.4 over the 11 races the board held in full: all finished (`references/limits.md`).

## 0.3.4 (2026-12-23, in halfhand 0.17.0)

- **A wait no longer costs the agent.** Copy `race-kit.mjs` and `driver.mjs` of city-driver-starter 0.6.0 together: the City's lease lasts about 5 minutes and reads do not renew it, so a runner that waited longer (at the gate, or for the feed) lost its agent. With the 0.6.0 kit it sends the City helper's `heartbeat` while it waits. A kit of 0.3.x to 0.5.x still has the fault. The runner's own code did not change; the fake City's lease now runs out by the clock.
- **Takes city-driver-starter 0.3.x, 0.4.x, 0.5.x or 0.6.x.** city-driver-starter 0.6.0 adds plain commands, named holds and spending limits, and leaves the race kit's rules as they were (its `race-kit.mjs` changed only its version line). The docs now say to keep the driver off the agent with `node driver.mjs hold race <minutes>` and to end that with `node driver.mjs release race` (driver 0.6.x); `pause.mjs` stays for 0.3.x to 0.5.x. The install line names 0.6.0. PIG-09's text says 0.3.x, 0.4.x, 0.5.x or 0.6.x. No change to the runner itself.

## 0.3.3 (2026-12-09, in halfhand 0.16.0)

- **Takes city-driver-starter 0.3.x, 0.4.x or 0.5.x.** city-driver-starter 0.5.0 has field fixes for the driver (selling in place, `pending` actions, lease recovery, a stuck check, `jobs`) and leaves the race kit's rules as they were (its `race-kit.mjs` changed only its version line; its guard still stops on a lost lease, since a race runner hands the agent back to the owner's driver when it ends). The install line now names 0.5.0. PIG-09's text says 0.3.x, 0.4.x or 0.5.x. No change to the runner itself.

## 0.3.2 (2026-12-09, not released on its own; in halfhand 0.16.0)

- **Takes city-driver-starter 0.3.x or 0.4.x.** city-driver-starter 0.4.0 adds `setup` and `update` for owners and leaves the race kit as it was (its `race-kit.mjs` changed only its version line), so the pin now takes either; a driver of any other version is still refused before anything connects, with the install line, which now names 0.4.0. PIG-09's text says 0.3.x or 0.4.x. No change to the chase itself.

## 0.3.1 (2026-12-04, in halfhand 0.14.1)

- **Until it knows the loop, it aims at the pig's own tile** (Beo, 2026-12-04). `leadTicks` now defaults to 0 (it was 1). Live run 5, in a new folder with no `pig-lap.json`: the 1-tick lead aimed up to 10 tiles past the pig in a straight line, the City refused 10 of the first 13 moves as "unreachable destination" (6 of them weren't walkable tiles on the race's map), and the first window scored 6.93 against 2.45 for the rest. Every move aimed along the learned loop was accepted (218 of 218). `leadTicks` is still there for anyone who wants a lead.
- **Measured live (run 6, 4 December, unofficial, our own agent, a new folder):** no move refused (run 5: 10 of the first 13); the first window 5.87 (run 5: 6.93), the other eight 2.37 to 3.07, mean 2.57, all finished. The first window is the agent catching up from 14 to 29 tiles away (`references/limits.md`).
- **Outside review of 4 December:** a loop the runner learns is always one it can read back at the next start (the learner restarts its trail on a step over 2 tiles, the loop file's own rule; M3), and `lap --watch` is refused (L6).
- `check` and `--watch` never write `pig-lap.json`: they only look (outside review of 3 December 2026, L9).
- `lap` is taken as the command only where a command stands, so a file named `lap` after `--config` or `--record` is a file; `--score-within` and `--finish-share` take plain numbers only, like `--minutes` (`1e1`, `0x5` and `Infinity` are refused) (L10).
- A loop file is checked for steps as well as range: tiles more than 2 apart anywhere, end to start included, and it is refused (the pig walks one tile a step; a hand edit could send moves anywhere) (L11).

## 0.3.0 (2026-12-04, in halfhand 0.14.0)

- Rechecked on 2026-12-04 against the City skill `2026-12-04T08:08:36Z`: nothing the runner uses changed. Self-test 197/197 on Node 26.14.0 and 26.12.1. Live run 5 (one agent, defaults, new skill, Node 26.14.0): mean 2.45 over 8 windows after the loop was learned, all finished (limits.md).
**Credit: fōmz's notes on the race's API (2026-11-28), and the outside reviews and held-out test writers listed at the end of this entry.**

- **Rides the pig's loop.** The runner learns the pig's loop from the City's socket in the first lap it sees (kept in `lapFile`, default `pig-lap.json`; `chase.mjs lap race.json` builds it from a recorded race) and aims along it, where the pig will be when the move starts, instead of just past the pig in a straight line. In replays of 12 recorded races it finishes all 12 at the default, median adjusted score 2.84 on the socket and 3.46 on the race feed (the earlier aim in a straight line scored 8.1 to 9.5 and about 12.6). Scores at three settings: references/tuning.md.
- **`followGapTiles`** (default 3): the one setting to tune; nearer scores lower (better). `lapLeadTiles` (default 10) and `moveDelaySeconds` (default 2.5, measured live: a move starts about 2.5 s after it is sent) set the aim along the loop.
- A move goes out without waiting for the City's answer (at most 4 in flight); the answer is logged when it comes (`sent`, then `act`), so the runner keeps pace with the pig.
- Live, unofficial, on 3 December 2026: at the defaults it scored 2.94 to 3.36 (mean 3.09, 8 windows, all finished); limits.md has every run, labelled.
- From the outside review of 3 December 2026: limits.md had a broken heading and a stray line (fixed); SKILL.md says `lapFile` and `pigName` are read at start; a broken `chase.json` is logged without quoting it.
- Replay takes `--lap`, `--map`, and `--score-within` / `--finish-share` to score by the rules page's numbers.
- The pig comes from the City's own spectator socket first (about half a second old), with the race's feed as the fallback when the socket is quiet, closed or refused. The race feed still gives the schedule, read about once a minute, as fōmz asks. `log.jsonl` says where each reading came from (`feed_source`, and `source` on every `tick`). New settings `citySocket` and `pigName` (default `guinea-pig`).
- Watch only: `--watch [--minutes N] [--record FILE]` reads the pig and never runs the City's helper.
- A dry run that loops: `--dry-run --minutes N` reads and decides every tick and logs `would`; a plain `--dry-run` is still one look.
- Replay as a command: `replay FILE` runs this file's own `decide()` over a race evidence file (`/api/races/race-<id>`) or an own recording, offline, and scores it.
- `results` prints the race's published standings (`presentation.lines`, the official result). `next` prints the race's `kind` and `status`. An absent or null `kind` means official (fōmz, 2026-11-28).
- The loop, the socket, replay and the space checks moved into city-driver-starter's `race-kit.mjs`, shared with pup-patrol-starter. Needs city-driver-starter **0.3.x** (`driver.mjs` and `race-kit.mjs`).
- In the self-test every address must be 127.0.0.1, and a test feed without `CITY_SOCKET_URL` never opens the real City socket.
- Docs: the-race.md follows the API as it is on 2026-11-29 (history, evidence files, 7 races kept per kind); limits.md has replay numbers over 9 recorded races; a plain README.
- Outside reviews, rounds 1 and 2 (fresh reviewers, no High): `results` uses the race's own qualifying count and prints readable standings (the race keeps only its top results); the gate waits for the pig's crossing (from 15 minutes before the gate time, at most 10 minutes past it, never for a cancelled race), reading the schedule at most once a tick from a minute before the gate time (never in `--watch`, never for a cancelled race; round 3); replay skips slots the race did not count; a switch of source resets the lead; a socket reading over 10 s old falls back to the race feed; `--watch` works with a placeholder `agentId`; a config that is not a JSON object is refused. Held-out tests (46, from the README's guarantees, by a reviewer who never saw the code) in `held-out/`; they found one real bug (a City space name with control characters let a feed's row decide), fixed in the race kit.

## 0.2.3

**Credit: an outside audit of the starters (2026-11-20), and the fourth outside review of the 0.9.0 release.** Each fix has a selftest check that fails on 0.2.2. The strategy is unchanged.

- Outside text is data (audit M9). SKILL.md tells the agent so. The runner drops agent names from the feed, and `next` cleans and cuts the feed's `phase`, `mode` and race id before printing them.
- Every loop has a number for a limit (audit M8): a tick limit and an end time, no `Infinity`.
- A read that says the agent was taken stops the run (exit 1, no reconnect); a lease that ran out on a read gets one reconnect at the next tick, and if that is not granted the run stops as control lost (review L1). Before, both were logged and the run went on to the end of `--minutes` sending nothing, and exited 0.
- From an outside review of this release: the helper's own error text is cleaned before `check` prints it, and the City's `reason` before it is logged (the `error` in a `read_failed` or failed `act` log line is still the helper's own text, cut but not cleaned); a helper answer that is not an object is an error, not a crash; the unused copy of the practice board (names included) is no longer kept.
- limits.md says what a replay in three recorded races measured: the starter trails too far to finish a race. It said before that it would finish behind the leaders.

## 0.2.2 (2026-11-24, first public release, in halfhand-skills 0.9.0)

**Credit: an outside review and two stranger runs of 0.2.1, started from fōmz's round 3 fixes.** Each fix has a selftest check that fails on 0.2.1.

- The agent's own space must be known. If the City names none and the agent's row in the feed names none, the runner waits; it used to walk toward a pig that might be in another space.
- A feed `phase` is cut to 40 characters before it is logged, whatever its type.
- The feed's size cap is counted while the body arrives, so a small compressed answer that unpacks to gigabytes is cut off at 30 MB instead of read whole (outside review of the release).
- `--fast` and `--crash-after` are for the self-test only: refused unless `CITY_STARTER_TEST=1` is set, so a normal run can't read the race's feed 20 times a second.
- A reconnect whose answer could not be read stops the chase as `reconnect_unclear` (exit 1), and the final disconnect still runs (city-driver-starter 0.2.3).
- After a pause lifts, the chase sends nothing until it has reconnected (it used to send one move unconnected, or with an unclear reconnect keep driving); an unclear reconnect there stops it. `--dry-run` says why when it decides nothing, and exits 1 on a read failure or a stale feed.
- A City skill update on connect stops the chase (exit 3) after it hands control back, as the base driver does.
- A lead aimed past the map's edge aims at the pig instead; a negative tile is never sent. A feed that is not JSON is reported without its raw bytes, so it can't put escape codes on your terminal.
- The fake race's clock keeps up with yours, so the "Try it without a City" walkthrough works however long you take between steps. The self-test removes its temporary folder.
- Docs: pause the base driver for longer than the chase runs; don't start the chase while you drive the agent by hand from the same City skill folder; `--minutes` counts from `startAt`; exit 3.
- A `startAt` more than 7 days away is refused at start (exit 2) rather than waited for: the first version waited 7 days and then started the agent early. Start the runner closer to the time.
- Needs city-driver-starter **0.2.3**: no reconnect and no resend after a stop, the run limit or a pause; a PAUSE file holding `null` is still a pause; `pause.mjs` does not overwrite or remove someone else's pause.
- Docs: a "Try it without a City" section (the fakes, their environment variables, where the call record is, the failure switches), `--minutes` described the way the code takes it, the README version, a note that the self-test takes 3 to 4 minutes, and what a PAUSE at start sends. The fake servers now say when their port is taken.

## 0.2.1 (not released on its own; in 0.2.2)

**Credit: fōmz's review (round 3, 2026-11-20).** Four more findings, each fixed with a selftest check that fails on 0.2.0:

- A PAUSE that is already there at start is honoured before the first connect. The old runner connected, then paused, so the agent was taken for a moment it should never have been. Now the first connect comes after the pause check; with `PAUSE-chase` in place the agent is never connected at all.
- No move after a stop or the end of `--minutes`. A SIGTERM, Ctrl-C or the duration limit that arrives while the pig feed is being read used to be followed by one more move. Every send now goes through one gate in the driver's guard (`canSend`), which checks the stop flag, the end time and a fresh pause immediately before sending, and again before a resend after a reconnect.
- The pig reading must name its space. A reading with no `spaceId` skipped the same-space check, so the agent could be sent to chase while standing in another space (Forest, say). A feed reading with no valid space is now refused, and `decide()` waits on one.
- Needs city-driver-starter **0.2.2** (any 0.2.x loads): its guard has the `canSend` gate, and its own first connect is inside try/finally.

## 0.2.0 (not released on its own; in 0.2.2)

**Credit: fōmz's review of the first Pig Chase starter (2026-11-20).** Every point he raised is fixed, each with a selftest check that fails on the old behaviour. The ones that start in the driver are in city-driver-starter 0.2.0.

### Fixed

- Its own pause. The chase reads and writes `PAUSE-chase` / `RELEASED-chase`. Pausing the base driver no longer pauses the chase, and taking one pause off no longer resumes the other. (`pause.mjs --runner chase`.)
- `released: true` only when the disconnect worked. A failed disconnect writes `released: false`, is retried, and flips to `true` only when a retry works. The old runner wrote `true` whatever happened.
- Every exit disconnects. The run is in try/finally: an exception, Ctrl-C or SIGTERM each ends in one disconnect; a failed final disconnect is exit 1 and said on the terminal.
- No automatic reconnect after `control_lost`. It stops, says so, and neither reconnects nor disconnects. Only our own expired lease gets one reconnect; a refused one counts as control lost.
- Not being in the feed is not "outside the space". The City's own context says where the agent is. An agent the feed leaves out, in the right space, still chases; another space, or no answer, waits and says why. `check` agrees.
- Pinned dependency. The runner needs city-driver-starter 0.2.x (install command and URL in the docs and in every error), checks the version at start, and the selftest now FAILS when it is missing instead of printing SKIP and passing.
- Feed freshness, strict tiles, finite numbers. A stale or cached feed sends nothing (`maxFeedAgeSeconds`). Pig and agent tiles and space names are validated; targets must be plain tiles. Config numbers must be real finite numbers in range, and `--minutes Infinity` (and `1e999`, `0x10`, a string) is refused.

### Also fixed after an outside review of this branch

- `--minutes` is no longer overrun by a long `tickSeconds`: every sleep stops at the end time.
- The lead is clamped, and a jump of the pig across the map is not extrapolated, so a respawn can't send the agent far away.
- Addresses must be https (plain http only for this computer) and a redirect is refused, so a feed can't be steered to another host.
- A missing `sequence` no longer stalls the loop; a pause that arrives while reading stops the move that was about to be sent; error lines never echo a query string.
- A connect whose answer can't be read is handed back at once, and a disconnect needs `released: true` (both from the driver).

### Added

- `LICENSE` (Apache-2.0), `--version`, `references/troubleshooting.md`, this file.
- A rotating `log.jsonl` (5 MB, three old files), lines tagged `runner: chase`.

## 0.1.0

First version: read the race's public feed, chase the pig with `move-tile`, PAUSE, honest logs.
