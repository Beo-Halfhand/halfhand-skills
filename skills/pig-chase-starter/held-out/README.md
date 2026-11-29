# Held-out tests: pig-chase-starter

These tests come from the skill's written promises only (README "What it guarantees", PIG-01 to PIG-12, plus SKILL.md, references/*.md and city-driver-starter's docs). They were written without reading any `.mjs` source. The shipped scripts run as black boxes: `scripts/chase.mjs`, `scripts/fake-race.mjs`, `scripts/fake-city.mjs` and `../city-driver-starter/scripts/pause.mjs`.

```sh
node held-out/run.mjs            # everything, about 1 minute (4 at a time; HELDOUT_JOBS=N to change)
node held-out/run.mjs PIG-04     # one id, or any part of a test name
```

It prints one line per test (`ok` / `FAIL`, ids, name, and the reason under a FAIL), then `held-out: N ok, M failed`. It exits 1 on any failure. Node 20+, no dependencies.

## How it stays offline

- Every child runs with `NODE_OPTIONS=--import held-out/net-guard.mjs`. The guard records every outgoing connection and DNS lookup to a per-test file, and refuses anything that isn't 127.0.0.1. Before the tests start, `run.mjs` checks that the guard really sees and blocks a request to a real host. If it doesn't, the run stops.
- Children get `CITY_STARTER_TEST=1` (needed for `--fast` and `--crash-after`). The exceptions are the PIG-07 and PIG-08 runs, which leave it unset so the runner's own test-mode refusal can't hide an attempt. The guard still blocks and records any attempt.
- Every fake race, feed and folder is on 127.0.0.1 or in a temp folder, and the temp folders are removed afterwards. No real host is configured anywhere. The config's `historyUrl` points at a local server.

## Files

| File | What |
|---|---|
| `run.mjs` | runner |
| `lib.mjs` | harness: the fake race per test, the env, the run, the log, the `calls` from the world file, and our own made-up feed server (`/api/live`, `/api/history`) |
| `net-guard.mjs` | the network guard preload |
| `fixtures/tripwire-helper.mjs` | a stand-in City helper that records any run of it (it must never run) |
| `fixtures/noisy-helper.mjs` | a City helper whose answers are errors full of terminal control codes |
| `t-actions.test.mjs` | PIG-01, 02, 03, 07 |
| `t-pause-exit.test.mjs` | PIG-04, 05 |
| `t-feed.test.mjs` | PIG-06, 11, 12 (and one PIG-08 replay check) |
| `t-setup.test.mjs` | PIG-08, 09, 10 |

## Ids and tests

| Id | Tests |
|---|---|
| PIG-01 | a live chase; a gate plus a pause and resume; hidden agent, other space, stale feed and lost control. In all of them every command the fake City recorded is `move-tile`, `connect`, `disconnect` or a read (`context`, `needs`, `inventory`, `merchants`, `progression`, `claimable`, `navigation-options`) |
| PIG-02 | `--watch` with `MCITY_HELPER` set to the tripwire, and `--watch --record` with the tripwire as the helper in `skillDir` (no `MCITY_HELPER`): the tripwire never runs and the fake City records nothing |
| PIG-03 | `--dry-run`; `--dry-run --minutes`; `--dry-run --minutes` while a `PAUSE-chase` lifts: no `connect`, no `move-tile` |
| PIG-04 | `PAUSE-chase` mid-run (disconnect, `RELEASED-chase` `released:true`, `for` equal to the pause's `at`, no move afterwards); a disconnect answering `released:false`; a failed disconnect (`released:false` in both); `PAUSE-chase` at start (no connect); a plain `PAUSE` (ignored: no handback, no RELEASED files); `pause.mjs <dir> 30 --runner chase` on a running chase (exit 0, released) |
| PIG-05 | the end of `--minutes` (one disconnect, last log lines `disconnected` and `stop`); SIGTERM; SIGINT; a crash (`--crash-after 3`): one disconnect each. A failed final disconnect exits 1 after the end of `--minutes`, SIGTERM, SIGINT and a crash. A refused connect or lost control sends no disconnect (SKILL step 5) |
| PIG-06 | a 10-minute-old reading (no move, `stale feed`); the limit itself (30 s old: stale at `maxFeedAgeSeconds` 20, moves at 60); `--dry-run` on a stale reading; a feed whose own clock is 15 minutes behind ours |
| PIG-07 | `check`, `--dry-run`, `--watch` and a live run, each with `citySocket` at its default and set explicitly to the real address, `PIG_FEED_URL` set and no `CITY_SOCKET_URL`: no connection off 127.0.0.1 and no `city-socket` reading. A control test sets `CITY_SOCKET_URL` to a local listener and shows the attempt is seen |
| PIG-08 | replay of a made-up evidence file (`slots[]` with `ms`, `tick`, `usable`, `pig`, `a`); replay with `--tick`, `--feed-age`, `--start` and `--out`; replay of a `--watch --record` file. No connection at all, the tripwire helper never runs, and gap stats are printed |
| PIG-09 | `chase.mjs` copied alone into a temp folder (so the repo layout can't be found): no kit at all; `driver.mjs` without `race-kit.mjs`; `race-kit.mjs` through `CITY_RACE_KIT_FILE` without its `driver.mjs`; stand-in files that are not 0.3.x. Each exits 2, sends no `connect` and names city-driver-starter or what is missing. A control test runs the same copy with `CITY_RACE_KIT_FILE` pointed at the real kit |
| PIG-10 | 15 bad `chase.json` values (strings, `"Infinity"`, `1e999`, below and above each range, string gate tiles, `startAt` 30 days ahead) and 9 bad `--minutes` values (`Infinity`, `abc`, `0`, `-1`, `1441`, `1e400`, `NaN`, `30min`, empty), plus bad `--minutes` with `--dry-run` and `--watch`: exit 2 and no `connect`. A control test checks that good edge values are accepted |
| PIG-11 | control codes (ESC, OSC, BEL, BS) placed in the feed's `phase`, `mode` and race `id`/`kind`/`status`, and in agent ids and names, for `next`, `check`, `--watch` and `--dry-run`; in `/api/history` standings, for `results`; in the City helper's error text, for `check` and `--dry-run`; in an evidence file, for `replay`. Nothing printed may carry a raw control character or a JSON `\u00XX` escape of one. Each test also checks that the text reached the output |
| PIG-12 | the pig in `forest` per the feed; the City saying `forest`, with the feed still listing the agent in central and with the agent hidden from the feed; `--dry-run` with the City saying `harbor`; the City naming a space whose name carries a control code. No move in any of them, and the reason names the space |

## Strict readings (where the docs leave room)

- PIG-01 counts the City helper's reads as reads, not as actions sent.
- PIG-05 "one disconnect" is counted as exactly one `disconnect` command in the whole run, sent last. In the failed-disconnect cases only the exit code is checked.
- PIG-11 treats a control character printed as a JSON escape as not removed.
- PIG-12 treats any space the City names, other than the pig's, as "another space", even when the name looks odd.

## What could not be tested as a black box

- **PIG-07, the real socket itself.** The docs never say how to start `fake-city-socket.mjs`, so it was not run. "Never opens the real City socket" is checked by the network guard instead: no connection or DNS lookup off 127.0.0.1, with test mode off for the read-only modes. A socket opened by some path the guard doesn't hook (another process, a native module) would not be seen.
- **PIG-05, a crash.** Only the test-only `--crash-after N` can make the runner crash. Its name comes from CHANGELOG 0.2.2, not from SKILL.md. An unplanned crash somewhere else isn't covered.
- **PIG-09, "wrong version".** Without the source, no real 0.2.x or 0.4.x kit was at hand. Stand-in files with a version export stand in for one, so a kit that loads but reports another version is covered only loosely.
- **PIG-04, `pause.mjs` exit 3** (a disconnect that never works). Its wait time isn't documented, so it isn't tested. `RELEASED-chase` `released:false` is.
- **The real City helper and the real race.** These are never reached on purpose. All City answers come from the shipped fake City or our own fixtures.
