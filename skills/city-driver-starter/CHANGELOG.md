# Changelog: city-driver-starter

## 0.4.0 (2026-12-09, not released)

For owners who don't edit code or JSON. An outside user on Windows, 2026-12-09: `"jobs": []` (the example's) made his agent go back and forth between two gather spots, and his City skill was from 2026-10-07 while the City had 2026-12-04, because the City helper's own update needs an `unzip` program Windows doesn't have.

- **`node driver.mjs setup`**: a numbered menu that writes `driver.json`. Six questions: the City's skill folder (a pasted Windows path with quotes and `\` is fine; saved with `/`), the agent (picked from the helper's `claimable`), what it does (one job with an optional spare, a schedule of blocks that loops, or profession work, picked by number from the agent's open sources by skill), what never to sell (picked from the bag), food, and the run limit. It says plainly what the current settings do (`"jobs": []` is "it can switch between spots"), shows a summary and the names of the settings that change, and saves only on Save. What it saves passes the same check the driver makes at start; the old file goes to `backups/driver.json.<time>` (10 kept); the new one is written whole and read back; a file changed meanwhile is never overwritten. A `driver.json` that isn't JSON can be started fresh (the broken file is kept). A bad setting setup didn't ask about is named, with its default offered. It never connects: it only runs `claimable`, `progression` and `inventory`. When the City won't show the agent to a reader (DRV-14's 404), the job list comes from the driver's last live read (a live run now writes the sources and bag ids it saw into `status.json`), or from the `gather` lines in `log.jsonl`, or an id is typed. New guarantee DRV-15.
- **`node driver.mjs update`** (`--check`, `--undo`): checks the City's skill (the `version:` line of your `SKILL.md` against the one in the City's own download) and this starter (`DRIVER_VERSION` against the newest GitHub release), prints what is new (for the City: files changed, added and gone, and whether its helper changed; for the starter: the CHANGELOG's headlines since your version), and installs whichever is newer. The City's zip is read in memory with no `unzip` (stored and deflated entries, every size and CRC-32 checked; no `..`, link, absolute name or `.env` allowed), the new folder is built next to the old one with your `.env` and other files carried over, and the two are swapped by rename, the old one put back if the swap fails. The starter's files are checked against git's id for each file in that release (from GitHub's API), `node --check`, and the new driver's `--version`, then swapped (put back if a swap fails halfway). Never touched: `driver.json`, the logs, `status.json`, `PAUSE`, `RELEASED`, `journal.md`, the City skill's `.env`. The replaced files go to `backups/<time>/` (5 kept, no `.env`). It refuses while a driver runs from the folder, while another update runs, or when the `driver.mjs` run is inside a git copy of the repository. Offline it says so and changes nothing (exit 1). `--undo` puts back the starter files of the last update if they are still as it left them. New guarantees DRV-16 and DRV-17. `references/setup-and-update.md` has the detail; `CITY_STARTER_UPDATE_*` (with `CITY_STARTER_TEST=1` only) point it at a test server.
- **Checked against the City skill `2026-12-04T15:18:53Z`** (`TESTED_SKILL_VERSION`; DRV-08's text names it): its helper is byte for byte the 08:08:36 one; the changes are in the City's own food and selling behaviours, and `inventory` answers `foodItemIds` too (not read yet).
- `checkConfig()` (exported) is the check `loadConfig()` makes: a `driver.json` that holds `null`, a list or a number is now refused with a plain sentence (it used to crash on `null`), and `jobs`, `keep` and `food` must be lists of ids in quotes (an id that is not text, is empty, or starts with `-` is refused at start). `skillDir`, `agentId` and `words` that are the wrong kind of value are refused the same way.
- `sources` prints the same lines as before, from the same code setup uses, and names `setup`. `--config` with no file name is refused; `status`, `sources`, `setup` and `update` can't be combined with each other or with `--dry-run`, `--once` or `--ticks`.
- fake City: `claimable` (with `otherAgents`); its default installed skill is `2026-12-04T15:18:53Z`. Self-test: 372 checks (62 new: setup by piped answers, update against a fake GitHub and City on 127.0.0.1, the zip reader, offline, a tampered download, a broken zip, a `.env` in the City's download, a running driver).
- One `update` run against the real City and the real GitHub on 2026-12-09 (a scratch City skill of 08:08:36 and a driver claiming 0.3.1): it installed the City's 15:18:53 and v0.15.1's `driver.mjs` and `pause.mjs`, each byte for byte as published, kept the `.env`, and left nothing behind.
- race kit 0.4.0: the version only. pig-chase-starter 0.3.2 and pup-patrol-starter 0.3.1 take 0.3.x or 0.4.x.

## 0.3.2 (2026-12-07, in halfhand 0.15.1)

Fixes from the first outside user on Windows (PowerShell, Node, no coding AI, no admin rights), 2026-12-07.

- **A dry run the City won't serve stops and says why** (W8). The City answered `404` with no body to that user's dry run (`context` read by id, no control), while `connect` then `context` worked. Our own agents, each held by a running driver, read fine without a connect that day; an unknown id gets the same bare `404`. Now a `404` or a `not connected` answer to a read by id stops the dry run at once, exit 1, with one plain line on stderr starting `dry run stopped:` that names the read and says what to check (the id against `claimable`; or look by hand with the helper's `connect`, `context`, `disconnect`). `sources` does the same (`sources stopped:`). It never connects to find out: a dry run that took a short lease would take the agent from a driver already running. New guarantee DRV-14. DRV-01 is unchanged. A 429 or a 5xx still waits and reads again.
- **One console line at the end of `--once` and `--dry-run`** (W7): `dry run: 5 reads ok, would gather pine_logs, 0 sent. See …/log.jsonl`, or `once: 5 reads ok, sent gather pine_logs (confirmed), 1 sent, nothing held now. …`. The dry run ran and printed nothing, which looked like nothing had happened. A failed connect now prints the City's reason too, not only "see log.jsonl". Longer runs stay quiet on the console.
- **Windows paths in `driver.json`** (W6): a `skillDir` or `takebackLog` with single backslashes (`"D:\City\…"`) is refused at start, exit 2, with "Use / in driver.json". JSON refuses `\C` and silently reads `\n` and `\t` as a new line and a tab. `/` and doubled backslashes work as written.
- **An older City skill is said on the console** (W9): when `context` says the City has a newer skill, one note on stderr at start gives both versions, the helper's `update-skill`, and the three PowerShell lines for Windows, where the helper's own update needs an `unzip` program Windows doesn't have. The bundle address is printed only if it is a plain https `.zip`.
- **selftest on Windows** (W5): the symlinked-folder check makes a directory junction (no admin needed on Windows); if Windows still refuses (EPERM), the check is printed as `skip` with the reason and counted as skipped, not failed (`selftest: N ok, 0 failed, 1 skipped`). The rest of the self-test has not been run on Windows yet.
- README: "On Windows (no coding AI)", the PowerShell steps in order. fake City: `readNeedsConnect` (a read by id answers `404 ` until a `connect`), and `context` carries `bundleUrl`.
- **An outside review the same day** (finecomb, a fresh agent; no high findings). M1: versions and the download address from the City no longer reach the printed PowerShell lines as they came: a version is printed only if it is a plain date-time, the address only if it is a plain https `.zip` on midnight.city (otherwise the fixed one), and the folder is in single quotes (L6). L1: a `--once` that lost the agent says "another controller has the agent", not "nothing held now". L2: the stop line and the docs say to `connect` by hand only while no driver runs, and to end with `disconnect`. L3: `driver.json` is parsed first; the backslash check explains a parse failure and catches a parsed top-level path holding a new line or a tab; a byte-order mark (Notepad) is fine. L4: the helper's 5xx or 429 status wins over "404" words in a body. L5: on Windows, any refusal to make the junction is a skip. Nits: `sources` prints a non-404 error plain, `-UseBasicParsing` on the download lines, summary and doc wording. Self-test 310/310; held-out 115/115 with 16 new DRV-14 tests written from the docs only.
- race kit 0.3.2: the version only (it moves with the driver). pig-chase-starter and pup-patrol-starter need any 0.3.x.

## 0.3.1 (2026-12-04, in halfhand 0.14.1)

- **A City-wide lease reset no longer ends the run** (Beo, 2026-12-04). On 4 December at 06:11 UTC the City answered 502 and dropped every agent's lease at once; the helper's words for that ("lease is no longer active; another controller may have claimed this agent") are the same as for a real takeover, so the 0.3.0 driver stopped after 6 h 12 min of its 24-hour run. Now it reconnects once when the City answered one of its calls (not its own `connect`) with a 5xx in the 5 minutes before, the helper's local `lease-status` shows no other session, and no reset reconnect worked in the last 10 minutes. Anything else is still "control lost" (SOP question 6). A reconnect the City keeps answering with a 5xx is tried each tick for up to 10 minutes, reading `lease-status` before each try, then the driver stops (`city_down`, exit 1); a reconnect refused without a 5xx is control lost. An outside review on the same day (M1, M2) tightened the first version of this rule; the details are in SKILL.md. Every takeback is loud (Beo, 12-04 13:22; DRV-13): `city_reset` says what was seen, the 5xx and the call that got it, and `lease-status`; a `TAKEBACK:` line on stderr; and a line in the owner's own file if the new `takebackLog` is set. If the agent is lost again within 10 minutes of a takeback, it stops with a `STOPPED:` line in the same places (also on `city_down`), and the owner restarts their own driver. Also fixed: started through a symlinked folder (macOS's `/var`, for one), the driver exited 0 and did nothing. New log events `city_reset` and `city_down`; guarantee DRV-12, and DRV-07 names it as the one exception. The race kit's guard (pig and pup runners) is unchanged: it still stops.
- `makeCity` keeps the HTTP status the helper printed first as `httpStatus`: a gateway's 502 page put "Error code 502" on the line the log showed, and the status could be lost.
- race kit 0.3.1: `--score-within` and `--finish-share` take plain numbers only, like `--minutes` (`1e1`, `0x5`, `Infinity` are refused): the outside review of 3 December 2026, L10 (pig-chase-starter).
- fake City: `cityResetOn` (a 502, then every lease dropped, as on 12-04), `cityResetTimes`, `leaseGoneOn` (lease gone with no 5xx: another controller), `takeoverHere`, `connect5xxAfterReset`, `leaseStatusFails`, and the `lease-status` command. `connect` now answers with a `lease.sessionId`.

## 0.3.0 (2026-12-04, in halfhand 0.14.0)

- Rechecked on 2026-12-04 against the City skill `2026-12-04T08:08:36Z` (and `2026-12-04T03:44:57Z`): nothing the driver uses changed (`references/the-city.md`). Self-test 249/249 on Node 26.14.0 and 26.12.1. The live run from 2026-12-03 16:00 PT stopped by itself after 6 h 12 min, when the City reset every agent's lease at once; a 24-hour run is still to do.
**Added 2026-12-03 (Beo's asks for a new self-hoster's AI):**

- **`schedule`**: a list of blocks (`name`, `mode`, `jobs`, `minutes`) that loops, such as farming 40 minutes then hacking 20. It is reread every tick like the other fields, and the driver finds the block it is in by name, so "change hacking to 30 minutes" is one edit and keeps that block's start time. A block change waits for the action in hand; a gather block takes over from profession work. New log lines `block_start`, `schedule_edit`, `schedule_changed`, `schedule_off`. Configs without `schedule` run as before.
- **`node driver.mjs status`**: what it is doing in plain words (the block and time left in it, what is next, the last confirmed action, food, bag, a pause and whether control was handed back, the run limit). It reads `status.json`, which the driver rewrites whole every tick, never the City. It says when the driver stopped, died without saying so, or has gone quiet.
- **`node driver.mjs sources`**: the source ids this agent can gather now, by skill (farming, mining, hacking, …), from one `progression` read with no control, so an owner's words become ids without guessing.
- **SKILL.md**: "Owner says → driver.json" (six worked requests), how the schedule runs and takes edits, and "What it doesn't do, and how to add each" (talk, craft, quests, fight). The doc had said every field but two is reread each tick; `maxRunHours` is read at start too, and now it says so.
- Self-test: 240 checks (46 new).

**Added 2026-12-03, evening (from live runs and a fresh AI's config edits):**

- **`config_changed`** in the log when a good edit of `driver.json` is read, with the names of the fields that changed (never their values). A fresh AI asked to "stop selling" an item could not tell whether the driver had read its edit; now one line says so.
- race-kit: a move sent without waiting stops waiting for the City's answer after 9 seconds and logs `not_awaited`. The City's helper keeps asking for up to 20 seconds, and with four of those in flight a runner moving every 3 seconds was held back: live, its moves started 2.5 to 4 seconds after they were sent instead of about 1.5. `driver.makeCity(...).withTimeout(ms)` and `guard.actQuick(ms, ...)` do it.
- race-kit: `onOutcome(act, result, reason)`, an optional runner hook called with each move's answer (the pup runner leaves out a tile the City refused).

**From the outside review of 3 December 2026 (1 High, 4 Medium, 13 Low; the pup and pig findings are in their changelogs):**

- High: a log that can't be written (disk full, folder moved) while a move's answer was being logged could end a race runner with the agent still held. Now a failed log write stops the run and hands control back, the chain of a move sent without waiting can never reject, and an unhandled rejection stops the run the same way.
- Medium: a move sent without waiting never reconnects or resends. On a lost lease it marks the runner disconnected and the next tick reconnects, in order with a pause and the final hand-back, so a reconnect can't land after either. Its answer, if it comes after a pause or a stop began, changes nothing (it may be the pause's own disconnect).
- A broken `driver.json` is logged with where it broke, never the text around it (it could be a value you pasted). `config_changed` lists fields read at start only under `needsRestart`. The drain before the hand-back no longer keeps the process alive 25 seconds. A race runner's tick limit grows with `--minutes`. SKILL.md says a gather block cuts profession work short.
- Self-test: 249 checks.

- Checked against the City's direct-control skill `2026-11-27T20:32:10Z`, the bundle the City published on 2026-11-29. Every command and field the driver uses is unchanged from the 11-06 skill; `references/the-city.md` lists what did change (`resources` and `agents` summaries, `hosky-talk`) and why none of it touches the driver.
- Reads by agent id send no token in that skill: the docs say so, and a dry run's hint now says the skill's rules changed if a read asks for control.
- New log line `skill_version`, once per run from the first good `context`: the City skill you have, the newest the City offers, and the one this starter was checked against, with a `note` when they differ. `TESTED_SKILL_VERSION` and `skillVersionLine()` are exported.
- New log line `rate_limited`: a "429 Too Many Requests" (or "rate limit") answer makes the driver wait at least a minute before it reads again. `isRateLimited()` is exported.
- New `scripts/race-kit.mjs`, the shared race layer for pig-chase-starter and pup-patrol-starter 0.3.0: the City's spectator socket with a snapshot fallback, one loop with a live run, a dry run that can loop and watch only, `--record`, and `replay` over a recorded race. `references/race-kit.md` explains it. `scripts/fake-city-socket.mjs` is the test stand-in for the socket.
- The fake City answers `context` with `latestSkillVersion` and can answer 429. Self-test: 184 checks.
- Outside reviews, rounds 1 and 2 (fresh reviewers, no High): the race kit now resets its never-backwards tick when the City starts again, moves time on by ticks when a change has no timestamp, opens the socket again every half hour, backs off after resyncs, refuses a stray continuation frame, keeps a patch's own key, records the City's own time one frame a City tick into a new file only, and refuses a City space name that is not plain instead of trusting a feed; `isRateLimited` matches a 429 only as the status at the start of the error (the words "too many requests" or "rate limit" still count anywhere) and `errorLine` prefers an HTTP status line. Held-out tests (64, written from the README's guarantees by a reviewer who never saw the code) in `held-out/`. DRV-03 now says exactly what the code does (approved by a spec-only reviewer who saw no code): `released: true`, or `disconnected: true` with `released: false`, or "not connected" while the driver held nothing; anything else is `false`. Round 3: a private room (`agent-room:...`) gets its own wait message; the driver's naps never run past `maxRunHours`. Self-test: 194 checks.

## 0.2.3 (2026-11-24, in halfhand-skills 0.9.0)

**Credit: an outside review of 0.2.2, and three outside reviews of the release.**

- A reconnect whose answer could not be read, after a lease ran out, is no longer taken for "something else has this agent". The driver (and `createGuard`) stops with `reconnect_unclear`, exit 1, and if handing control back was not confirmed it keeps the agent marked held, so the final disconnect tries again and reports. It used to skip that disconnect.
- `--fast` and `--crash-after` are for the self-test only: refused unless `CITY_STARTER_TEST=1` is set.
- `createGuard` stops a program built on it when the City's skill updated itself (`skill_updated`, the same rule as the base driver), and a good connect clears an earlier unclear one.
- Docs: step 7's `pause.mjs . off` takes the same `--by` as the pause; the line count and selftest count are current.
- After a pause lifts, nothing is read or done until the reconnect works; a reconnect whose answer can't be read there stops the run too. An empty `PAUSE` (`touch PAUSE`) is the owner's, so `pause.mjs . off` lifts it.
- The base driver honours a PAUSE that is already there at start: the first connect waits for the pause to lift (it used to connect, then hand back).
- A reconnect after a lease ran out is gated like a send: not while stopping, past the run limit, or paused. This holds in `createGuard.act` and in the base driver's own call path, which also checks for a pause just before it sends.
- `readPause` reads a PAUSE file holding `null`, a number or a list as a pause (it crashed), and a file that disappears mid-read as no pause.
- `pause.mjs` refuses to overwrite a live pause that belongs to someone else, and `off` refuses to remove it unless `--by <owner>` or `--force` is given. Its messages name the program when you use `--runner`, and the timeout message suggests `--runner` when a plain PAUSE was ignored.

## 0.2.2 (not released on its own; in 0.2.3)

**Credit: fōmz's round 3 review.**

- The first connect is inside the cleanup scope. An ambiguous first connect (its answer could not be read) followed by a failed hand-back used to return before try/finally, leaving the lease held with no retry. Now the finally block retries the disconnect, logs `disconnect_failed` and exits 1 if it still fails.
- One gate in front of every send. `createGuard` takes an optional `canSend` check; its `act()` refuses to send when a stop is set or the check says no, both before the first send and before the resend after a reconnect (it returns `{ skipped }`). The base driver's own loop makes the same check, including the run limit, just before sending. A stop that arrives while reading is no longer followed by one more action.

## 0.2.1 (not released on its own; in 0.2.3)

- A run limit. The driver now ends by itself after `maxRunHours` (default 24, at most 720; it must be a real number, never "Infinity"). It hands control back, logs `time_limit`, says so and exits 0; start it again or run it from a scheduler. Every loop in this skill now has an end.
- The helper's "no such session" answer is understood. The City's helper answers a disconnect with `{ disconnected, released }`. `released: true` is the server's own acknowledgement; `disconnected: true, released: false` is the server saying it has no such session (it expired, or was taken). That second exact shape now counts as "this program holds nothing" instead of a failed handback, and the log says so. Anything else without `released: true` is still a failure.

## 0.2.0 (not released on its own; in 0.2.3)

Safety fixes that start here, found in fōmz's review of the Pig Chase starter (which builds on this driver). Credit: **fōmz's review**. Every point he raised is fixed, with a selftest check that fails on the old behaviour.

### Fixed

- One PAUSE per program. A program built on the driver has its own `PAUSE-<name>` / `RELEASED-<name>`; `readPause(dir, now, runner)`, `pauseNames(runner)` and `pause.mjs --runner <name>`. Before, the driver and a chase shared one `PAUSE`, so pausing the driver paused the chase, and removing the pause resumed both.
- `released: true` only when the disconnect worked. A failed disconnect (an error, or the City saying `released: false`) writes `released: false`, is retried while paused, and flips to `true` only when a retry works. `pause.mjs` waits for that and exits 3 only if it never does.
- Every exit disconnects. The run is inside try/finally. A crash, Ctrl-C or normal end each end in one disconnect; a failed final disconnect exits 1 and says so. (`--crash-after N` exists for tests.)
- No reconnect after control is lost. `control_lost` / `control session changed` stops the driver at once (exit 1, logged, said on the terminal) with no reconnect and no disconnect. Only our own expired lease gets one reconnect; a refused one is treated as control lost. The old "3 refused reconnects" rule and its `giving_up` event are gone.
- Strict numbers. `tickSeconds` must be a real number from 5 to 3600 (the string `"Infinity"` used to pass); `--ticks` and `pause.mjs` minutes take plain digits only; the agent id must be a plain id.

### Also fixed after an outside review of this branch

- A disconnect counts only if the helper says `released: true`: silence (`{}`, `null`) is not a release.
- A connect whose answer can't be read (timeout, junk) is handed back at once (`connect_unclear`) instead of being forgotten.
- "not connected" on a disconnect counts as released only when the driver itself holds nothing.
- Trade quantities from the City's feed must be positive whole numbers, and names and ids that start with `-` or hold control characters are never sent to the helper.
- `words.url` and every runner address must be https (plain http only for this computer), with no credentials in the address.
- `pause.mjs` writes PAUSE whole (temp file, then rename), refuses `--runner` with no name, and refuses a bad `PAUSE_WAIT_SECONDS`.

### Added

- `DRIVER_VERSION` and `--version`. Programs that build on the driver pin to it.
- `createGuard()`: the connect/act/pause/finish rules above in one place, for runners.
- Shared checks for runners: `strictNumber`, `parseCliNumber`, `checkAgentId`, `validTile`, `validSpace`.
- Log rotation at 5 MB (`logMaxMB`), keeping three old files.
- `LICENSE` (Apache-2.0), `references/troubleshooting.md`, this file.

## 0.1.0

First version: the loop, PAUSE, honest logs, an optional journal line from a model.
