# city-driver-starter

A first driver for **your own** Midnight City agent. It runs on your computer, on top of the City's own direct-control skill, and keeps the agent fed, selling and working while you are away. Every decision is plain code you can read; a model, if you add one, only writes journal lines.

## What you get

- `scripts/driver.mjs`: one loop. Each tick it reads the City, picks one thing (eat, buy food, sell, start a job, or wait), sends it once, and logs the City's own answer. About 950 lines, no dependencies, Node 20+.
- A pause you can trust: write a `PAUSE` file (or run `pause.mjs`) and the driver hands the agent back and writes `RELEASED`, saying `released: true` only when the City confirms nothing is held (DRV-03 says exactly which answers count).
- A dry run: reads your agent and logs what it **would** do. No connect, nothing sent, and (with the City's skill of 2026-11-27 to 2026-12-04) no token sent either. If the City won't show your agent to a reader that doesn't hold it (it answered 404 to one outside user on 2026-12-07), the dry run stops at once and says so in plain words.
- One line on the console at the end of `--once` and `--dry-run` (`dry run: 5 reads ok, would gather pine_logs, 0 sent. See …/log.jsonl`), so a run that sent nothing doesn't look like nothing happened.
- Honest logs: `log.jsonl`, one line per decision. Gains are logged only when the next read measures them.
- A fake City and a self-test (no account, no network), plus a held-out test set written from the guarantees below.
- `scripts/race-kit.mjs`: the shared layer the two race starters (pig-chase-starter, pup-patrol-starter) run on. You don't need it for the driver.

## Quick start (5 minutes)

You need Node 20+ and the City's direct-control skill with an agent you own ([the City's guide](https://midnight.city/docs/connect-to-midnight-city/hermes-openclaw/)).

```sh
node <this skill>/scripts/selftest.mjs                 # 1. prove it on the fake City: "selftest: N ok, 0 failed"
mkdir ~/my-driver && cd ~/my-driver                     # 2. its own folder, outside the City's skill folder
cp <this skill>/scripts/{driver.mjs,pause.mjs} .
cp <this skill>/scripts/driver.example.json driver.json # 3. set "skillDir" (full path) and "agentId" (from the helper's `claimable`)
node driver.mjs --config driver.json --dry-run --once   # 4. look first: read log.jsonl, nothing was sent
node driver.mjs --config driver.json                    # 5. run it; Ctrl-C hands control back
```

Pause it any time with `node pause.mjs . 30` (30 minutes). [SKILL.md](SKILL.md) has every step and setting.

## On Windows (no coding AI)

No coding AI? You can do all of this by hand. These are the PowerShell steps one outside user ran on Windows on 2026-12-07, with Node installed and no admin rights. They got as far as the City helper, the skill update, the download and a dry run (the dry run is what found the 404 that 0.3.2 now explains). The full self-test and a live run on Windows are not proven yet: if something fails, the `FAIL` line or the console line is what we need.

1. **Your API token.** In the City, at your room's terminal, type `API`. Keep the token to yourself.
2. **The City's skill and its `.env`.** Get the City's `midnight-city-direct-control` skill ([the City's guide](https://midnight.city/docs/connect-to-midnight-city/hermes-openclaw/)). In PowerShell, in the skill folder (the one that holds `SKILL.md`):
   ```powershell
   Copy-Item .env.example .env
   notepad .env
   ```
   Fill in `MCITY_OBSERVER_URL=https://midnight.city/observer` and `MCITY_API_TOKEN=` your token, then save. Copy first, then open: Notepad saving a new file makes `.env.txt`, which the helper doesn't read. If the helper still says `missing required config`, its message names the exact file it wants.
3. **Your agent id.** `node scripts\mcity-control.mjs claimable` prints it.
4. **Update the City's skill if it is older.** The helper updates itself with the `unzip` program, which Windows doesn't have. When the helper (or the driver, at start) says the City has a newer skill, run this in the folder that holds the skill folder (your `.env` is not in the download, so it stays):
   ```powershell
   Invoke-WebRequest https://www.midnight.city/observer/api/skill/midnight-city-direct-control.zip -OutFile city-skill.zip -UseBasicParsing
   Expand-Archive city-skill.zip -DestinationPath city-skill-new -Force
   Copy-Item city-skill-new\midnight-city-direct-control\* midnight-city-direct-control -Recurse -Force
   ```
5. **This skill, without git.** Download a release as a ZIP and check it on the fake City:
   ```powershell
   Invoke-WebRequest https://github.com/Beo-Halfhand/halfhand-skills/archive/refs/tags/v0.15.1.zip -OutFile halfhand-skills.zip -UseBasicParsing
   Expand-Archive halfhand-skills.zip -DestinationPath . -Force
   node halfhand-skills-0.15.1\skills\city-driver-starter\scripts\selftest.mjs
   ```
   Expect `selftest: N ok, 0 failed`. One check starts the driver through a linked folder (a junction, which Windows makes without admin rights); if Windows refuses it, that check shows as `skip` with the reason and the summary ends `, 1 skipped`.
6. **The driver's folder and `driver.json`.**
   ```powershell
   mkdir $HOME\my-driver; cd $HOME\my-driver
   Copy-Item <the skill>\scripts\driver.mjs, <the skill>\scripts\pause.mjs .
   Copy-Item <the skill>\scripts\driver.example.json driver.json
   notepad driver.json
   ```
   Set `"agentId"` and `"skillDir"`. Write the path with `/`, like `"D:/city/midnight-city-direct-control"` (or each `\` twice). A single `\` is refused with a message, because JSON reads `\n` and `\t` as a new line and a tab.
7. **Look first.** `node driver.mjs --config driver.json --dry-run --once` prints one line, like `dry run: 5 reads ok, would gather pine_logs, 0 sent`. If it prints `dry run stopped: the City answered 404`, check `agentId` against `claimable`; if it is right, the City shows your agent only to whoever holds it, so go to step 8. Don't `connect` by hand while a driver runs for this agent: a connect takes the agent from it. If you do look by hand, always end with `disconnect`. `Get-Content log.jsonl -Tail 20` shows the detail.
8. **One real tick.** `node driver.mjs --config driver.json --once` connects, sends at most one action, hands the agent back and prints one line (`once: 5 reads ok, sent gather pine_logs (confirmed), 1 sent, nothing held now`).
9. **A real run.** `node driver.mjs --config driver.json`. After the start (and a note if your City skill is older), it prints nothing while it runs; `log.jsonl` grows.
10. **Stop, pause, look.** Ctrl+C hands control back, then stops. From a second PowerShell window in the same folder: `node pause.mjs . 30` pauses for 30 minutes and `node pause.mjs . off` ends the pause; `node driver.mjs --config driver.json status` says what it is doing in plain words.

## What it guarantees

Each line has an id and a short hash of its text (sha256, first 6). The held-out tests in `held-out/`, written from these lines by a reviewer who never saw the code, name the ids they cover (`node held-out/run.mjs`); a changed line gets a new hash, so a test written for the old text shows up.

- **DRV-01** `4943d1` `--dry-run` never sends `connect` or any action: it only reads (`context`, `needs`, `inventory`, `merchants`, `progression`).
- **DRV-02** `156434` The only actions it ever sends are `connect`, `disconnect`, `eat`, `trade`, `gather`, `work` and `stop-work`.
- **DRV-03** `cdcef1` A `PAUSE` file makes it hand control back and write `RELEASED`; `RELEASED` says `released: true` only when the City's disconnect answered `released: true`, or answered `disconnected: true` with `released: false` (the City has no session for this agent), or answered "not connected" while the driver itself held nothing. Any other answer, an error, or an answer with no `released` gives `false`.
- **DRV-04** `ebc6e8` Every way out that still holds the agent (the run limit, Ctrl-C or SIGTERM, a crash) ends in one disconnect, and a failed final disconnect exits 1.
- **DRV-05** `862501` It stops by itself after `maxRunHours`, hands control back and exits 0.
- **DRV-06** `87b584` A gain is logged (`inventory_changed`) only when a later `inventory` read measures it.
- **DRV-07** `141bf6` When a call says control was lost, it stops with exit 1 and does not reconnect. The one exception is a City-wide lease reset (DRV-12).
- **DRV-08** `7431aa` When the City's `context` says which skill version is installed, it logs `skill_version` once, with the version this starter was checked against (`2026-12-04T08:08:36Z`).
- **DRV-09** `142475` A read answered "429 Too Many Requests" is logged as `rate_limited`, and the next read waits at least a minute.
- **DRV-10** `682995` A bad setting (a string, `"Infinity"`, out of range) is refused with exit 2 before anything connects.
- **DRV-11** `eb000f` The self-test needs no account and no network.
- **DRV-12** `8fd3bb` After "lease is no longer active" it reconnects once only when the City answered one of its calls other than `connect` with a 5xx in the 5 minutes before, the City helper's local `lease-status` shows no other session, and no reconnect of this kind worked in the last 10 minutes; otherwise it stops as in DRV-07. A reconnect the City answers with a 5xx is tried each tick for up to 10 minutes, reading `lease-status` first each time, then it stops with exit 1 (`city_down`); a reconnect refused without a 5xx, or another session in `lease-status`, stops it as in DRV-07.
- **DRV-13** `750fc1` Every takeback after a City reset is loud. When the driver decides to take the agent back (before its reconnect), it writes a `city_reset` line in `log.jsonl` with `takeback: true`, the error seen, the 5xx code, the call that got it and how many seconds before, and what `lease-status` showed; a line starting `TAKEBACK:` on stderr; and, when `takebackLog` names a file, the same line with the time in front, added to that file. If, after a takeback, the agent is lost again and the driver does not take it back (DRV-12: within 10 minutes it never does), or the City never takes the reconnect (`city_down`), it stops, with a line starting `STOPPED:` on stderr and the same line with the time in front in that file, and the owner restarts their own driver.
- **DRV-14** `3f4e59` When a dry run or `sources` reads the agent and the City answers 404, or says the read needs control, it stops at once with exit 1 and a line on stderr starting `dry run stopped:` or `sources stopped:` that names the read and says what to check; it never connects to find out.

## What's deliberately left out

- Talking, fighting, crafting, quests, groups, events, crystal sends and the owner allowance. The driver refuses any action outside its short list.
- More than one agent. One agent, one driver, one folder.
- Tuned numbers. The defaults are safe starting points (a 60 second tick, a 24 hour run limit), not values from anyone's working agent. Finding better ones is your part.
- Movement and tool buying. `gather` and `trade` route the agent themselves; tools are yours to watch.

## What it touches, how to stop it, how to uninstall

- Files: reads `driver.json` and `PAUSE`; writes `log.jsonl` (rotating), `RELEASED`, and `journal.md` only if you turn words on. All in its own folder.
- Network: none of its own. The City is reached only through the City's helper; the optional model address is yours.
- Commands it can send: `connect`, `disconnect`, `eat`, `trade`, `gather`, `work`, `stop-work`. Reads: `context`, `needs`, `inventory`, `progression`, `merchants`, and, only after the City says a lease is no longer active, the helper's `lease-status` (it reads the helper's own lease file and sends nothing to the City).
- Stop: Ctrl-C or SIGTERM (hands control back first), or `node pause.mjs <folder> 30`. After a `kill -9` or a power cut, run the helper's `disconnect` yourself.
- Uninstall: delete the folder.

**Status:** in development. Checked against the City's skill of 2026-12-04; tested against the fake City, and on a live agent for 6 hours 12 minutes (3 to 4 December, ended by a City-wide lease reset, which 0.3.1 now rides out). A 24-hour live run is still to do. SKILL.md's Status has the detail.
