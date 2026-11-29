# Held-out tests for city-driver-starter

Written only from the skill's written promises (README "What it guarantees", DRV-01 to DRV-11, plus SKILL.md and references/*.md). No `.mjs` source in `scripts/` was read. The shipped `driver.mjs`, `pause.mjs`, `fake-city.mjs` and `selftest.mjs` are run as black boxes.

```sh
node held-out/run.mjs            # all tests, about 2.5 minutes (the self-test takes most of it)
node held-out/run.mjs DRV-03     # only tests whose ids or name match
```

Each run gets its own folder under `os.tmpdir()`, with copies of `driver.mjs` and `pause.mjs`, a `world.json` for the fake City and a `driver.json`. Nothing is written outside `held-out/` and temp folders. No network beyond 127.0.0.1.

## Files

| File | What it is |
|---|---|
| `run.mjs` | runs every `*.test.mjs` (6 at a time), one `ok`/`FAIL` line per test, then `held-out: N ok, M failed`; exit 1 on any failure |
| `lib.mjs` | temp folders, starting the driver, reading `log.jsonl` and the call log |
| `wrap-helper.mjs` | the City helper the driver is pointed at (`MCITY_HELPER`). It forwards to the shipped `fake-city.mjs`, logs every call with a timestamp, and can bend one answer per test: fail a command with a given stderr (429, `control_lost`, a failed disconnect), reply with given JSON (a "confirmed" that changes nothing, a disconnect with no `released`), or change `context`'s `latestSkillVersion` |
| `core.test.mjs` | DRV-01, 02, 06, 08, 10, 11 |
| `control.test.mjs` | DRV-03, 04, 05, 07, 09 |

`CITY_STARTER_TEST=1` is set only for runs that use `--fast` or `--crash-after` (SKILL/fake-city.md and CHANGELOG 0.2.3 say those flags need it). The DRV-05 real-tick run, the DRV-09 runs and every DRV-10 run go without it.

## Ids to tests

| Id | Tests (count) | How |
|---|---|---|
| DRV-01 | dry run on idle, hungry, loaded, starving agents; `--once`; a PAUSE during a dry run (6) | every helper call is one of `context`, `needs`, `inventory`, `merchants`, `progression` |
| DRV-02 | live runs: gather, hungry, loaded, work mode, blocked source, failing gathers, pending gather, PAUSE while working (8) | every call is a read or one of the seven listed actions |
| DRV-03 | PAUSE handback; `pause.mjs` 1 min then `off`; RELEASED never `true` when the disconnect fails, answers `{}`, `{disconnected:true}`, `{released:false}`, or `failDisconnect`; RELEASED turns `true` after a working retry (8) | RELEASED `for` matches the PAUSE `at`; no sends while paused |
| DRV-04 | SIGINT, SIGTERM, crash, run limit, `--ticks` end each give exactly one disconnect; failed final disconnect exits 1 after `--ticks`, SIGINT, SIGTERM, crash, run limit (12) | |
| DRV-05 | `maxRunHours` 0.001 with `--fast`; 0.002 at a real 5 s tick (2) | exits by itself, 0, `time_limit`, one handback |
| DRV-06 | helper says `confirmed` for gather / trade but inventory unchanged; every `inventory_changed` equals a measured read-to-read difference (3) | |
| DRV-07 | `control_lost` on gather; `control session changed` on gather and on a read; lease expiry with the reconnect refused (4) | exit 1, `control_lost`, no connect after |
| DRV-08 | 5-tick run; an older installed version; dry run; across a pause and resume (3) | exactly one `skill_version`, `testedWith` `2026-11-27T20:32:10Z` |
| DRV-09 | 429 on `context` in a live run; 429 on `needs` in a dry run (2) | `rate_limited`, next read at least 60 s after the 429 answer |
| DRV-10 | `tickSeconds` "60", "Infinity", 4, 3601; `maxRunHours` "24", "Infinity", 721; `logMaxMB` 0.05, 1001, "5"; `--ticks` 3x, 1e2, 1.5, -1, Infinity (15) | exit 2, the message names the setting, no connect or action sent |
| DRV-11 | `selftest.mjs` with no `MCITY_*` variables, an empty HOME, under macOS `sandbox-exec` with outbound network denied except localhost (1) | summary `0 failed`, exit 0 |

## What these tests cannot show, or show only in part

- **DRV-04, "a crash".** Only the documented test crash (`--crash-after`) is used. A real unexpected error can't be caused from outside without reading the code.
- **DRV-04, kill -9 / power cut.** Excluded by the README itself.
- **DRV-11, "no account".** Shown only as: no City variables, no token file, empty HOME, no outbound network. A sandbox can't prove the self-test never *tries* to use an account it doesn't find; it proves it passes without one. Off macOS (no `sandbox-exec`) the test fails on purpose, because network can't be denied there.
- **DRV-09 with `--fast`.** Under `--fast` the driver logs `rate_limited` with `waitSeconds: 60` but reads again about 0.15 s later. The docs describe `--fast` only as "0.05 s between ticks", so these tests use a real 5 s tick. If the wait is meant to hold in test mode too, that's a bug.
- **DRV-03 against pause.md.** pause.md also counts the exact answer `{disconnected: true, released: false}` (no such session) as `released: true`, which the README line ("only when the City's disconnect answered `released: true`") doesn't allow. That shape is left untested because the two docs disagree. `{disconnected: false, released: false}` is tested.
- **The lowest `maxRunHours`.** The docs give "at most 720" and no lower bound. The driver refuses values under 0.001 (exit 2), which is undocumented, so no test depends on it.
