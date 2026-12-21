# Held-out tests for pup-patrol-starter

Written from the skill's promises only (README "What it guarantees", PUP-01 to PUP-12, plus SKILL.md, references/ and city-driver-starter's docs). The author did not read any `.mjs` source in the repo, or its history. The shipped scripts run as black boxes: `scripts/tail.mjs`, `scripts/fake-game.mjs` and `scripts/fake-city.mjs`.

```sh
node held-out/run.mjs              # everything, 5 at a time (about 30 to 60 s on the Mini)
node held-out/run.mjs PUP-05       # only tests whose name contains PUP-05
node held-out/run.mjs --jobs 1     # one at a time
```

It prints one line per test (`ok` or `FAIL`, the ids, the name), then `held-out: N ok, M failed`. It exits 1 if any test fails. Node 20+, no dependencies.

## How it watches the runner

- **Fake game and fake City.** Each test gets its own temp folder, its own `fake-game.mjs` on a free 127.0.0.1 port and its own world file, set up as SKILL.md "Try it without a City" describes. What the runner sent comes from the world file's `calls` array, and the switches are the documented ones (`failDisconnect`, `disconnectNotReleased`, `refuseConnect`, `loseControlOn`, `staleMs`, `dogSpace`, `ctxSpace`).
- **Helper probe** (`probe-helper.mjs`). `MCITY_HELPER` points at a small wrapper. It logs each time it is run, with its arguments, and then runs the shipped `fake-city.mjs` with the same arguments. This shows whether the City's helper was run at all, which the world file alone cannot show.
- **Network guard** (`net-guard.mjs`). It is preloaded into every child with `NODE_OPTIONS=--import`. It logs every outgoing TCP connect and DNS lookup, and refuses anything that is not loopback. No test can reach a real host, even with test mode off.
- **Local proxy** (`lib.mjs startProxy`). It sits in front of the fake game when a test needs a different, broken or missing `rules.json`.
- `CITY_STARTER_TEST=1` is set for every child that uses `--fast`. The one PUP-09 test leaves it unset (see below).

## Ids → tests

| Id | Tests (file) |
|---|---|
| PUP-01 | a live run, a run paused mid-way and a run that loses control send only `move-tile`, `connect` and `disconnect`. The `context` read is allowed, and every `act` line is a `move-tile` (t-sends) |
| PUP-02 | `--watch`, with a normal config and with a placeholder `agentId` and no `skillDir`: the helper probe is never run and the fake City records nothing (t-sends) |
| PUP-03 | `--dry-run` alone and `--dry-run --minutes`: no `connect`, no `move-tile`, no `connected`/`act` log line (t-sends) |
| PUP-04 | `PAUSE-tail` mid-run leads to a disconnect, `RELEASED-tail` with `released:true` and nothing sent after it. `released:false` with `disconnectNotReleased` and with `failDisconnect`. `PAUSE-tail` at start means no connect and no move. A plain `PAUSE` does not pause the runner: it still connects and moves, and neither `RELEASED-tail` nor `RELEASED` is written (t-pause) |
| PUP-05 | the end of `--minutes`, SIGINT, SIGTERM and a crash each lead to exactly one disconnect, sent last. A failed final disconnect exits 1 (`failDisconnect`; `disconnectNotReleased`; SIGTERM with `failDisconnect`) (t-exit) |
| PUP-06 | `rules` prints the numbers of a rules file served with other numbers, and the run's `start` line uses them. The same dog with a different `idealDistance` gives different `move-tile` targets (t-rules) |
| PUP-07 | a rules file that returns 404, is not JSON, or has nothing listening at its address: the runner exits non-zero with no `connect` and no move (t-rules) |
| PUP-08 | a feed 10 minutes old against the default limit leads to no move and a `stale feed` line. The limit is the config's `maxFeedAgeSeconds`: a 5-minute-old feed is stale at 240 s and acted on at 3600 s (t-feed) |
| PUP-09 | with `PUP_FEED_URL` set, no `CITY_SOCKET_URL`, test mode off and `citySocket` at its default: `check`, `rules`, `--dry-run`, `--dry-run --minutes` and `--watch` make no attempt to reach `midnight.city`, and no log line shows the socket on. A control test proves the method can see a socket: with `CITY_SOCKET_URL` set to a local listener, that listener is reached (t-feed) |
| PUP-10 | its own `--watch --record` file replays with the fake game stopped: no network connection at all (not even to 127.0.0.1) and no helper run. Two made-up recordings, in the documented header and frame shape, with different rules: replay reports each file's own numbers (not the live rules file's) and scores them differently (t-replay) |
| PUP-11 | `tail.mjs` copied alone, with only `driver.mjs`, with only `race-kit.mjs`, or with a copy of the kit made 0.7.0, outside the repo layout: it exits 2, sends no `connect`, and the output names city-driver-starter 0.3. With the real kit (0.6.0) or a copy made 0.6.1 next to it, it runs and connects (PUP-11's text of 0.6.0, hash `7c523f`, says "0.3.x, 0.4.x, 0.5.x or 0.6.x"; it was `6b2a68`, "0.3.x, 0.4.x or 0.5.x", and `5c3511`, "0.3.x or 0.4.x"; t-deps) |
| PUP-12 | `ctxSpace: forest` (the City puts the agent elsewhere) and `dogSpace: forest`: no move, and a `wait`/`note` line names the other space (t-feed) |

## Not tested as a black box, or tested only in part

- **PUP-10, a run file from the game.** The docs say what a game run file holds (every reading, the rules and map of its day, the result) but not its field layout. The fake game serves none (`/data/runs/...` returns 404). Only `--watch --record` files are tested, real and made up. The made-up ones copy the header and frame shape the runner itself writes.
- **PUP-11, a wrong version (for example 0.2.x or 0.7.x; 0.4.x is accepted since `5c3511`, 0.5.x since `6b2a68`, 0.6.x since `7c523f`).** A newer kit is a copy of the real `driver.mjs` and `race-kit.mjs` with every `0.6.0` replaced blindly (0.6.1 is taken, 0.7.0 refused); where the kit keeps its version is not read, so the test checks first that there is a `0.6.0` to replace. An older one (0.2.x) would need the source and is not tried.
- **PUP-05, a crash.** The only crash reachable from outside was turning `log.jsonl` into a folder mid-run. That makes the runner exit 1 with an error, and the one disconnect is still sent, but the error may come at the final log write rather than in the middle of a tick. A crash inside `decide()` cannot be forced without the source. The exit code after SIGINT or SIGTERM with a working disconnect is not asserted, because README does not promise one (troubleshooting.md says 0).
- **PUP-01.** The City helper's `context` call is treated as a read, not a "sent" action. Only paths the fakes can reach are covered: lease renewals, `skill_updated` and rate limits are not.
- **PUP-09.** "Never opens the real City socket" is checked by watching for any connect or DNS lookup to `midnight.city`. Other real hosts are blocked by the guard as well, but they are not what this id promises.
- **PUP-08.** Only the feed snapshot's age is tested (the fake's `staleMs`). A stale socket reading is not reachable without the fake socket, whose start-up is not documented.
