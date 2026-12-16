# Troubleshooting

Start with the last lines of `log.jsonl` (`tail -20 log.jsonl`; in PowerShell `Get-Content log.jsonl -Tail 20`) and the exit code. Event names are explained in [log-format.md](log-format.md).

| Exit code | Means |
|---|---|
| 0 | normal end, and control was handed back |
| 1 | the driver could not connect at the start, **control was lost to something else** (`control_lost`), it **crashed** (`crashed`), a reconnect's answer **could not be read** (`reconnect_unclear`), the City **stayed down** for 10 minutes after a reset (`city_down`), or its final disconnect **failed** (`disconnect_failed`) |
| 2 | bad usage or config: it tells you which setting, before it connects to anything |
| 3 | the City's skill updated itself (`skill_updated`): reread its SKILL.md, then start again |

| What you see | Why | What to do |
|---|---|---|
| `control_lost`, exit 1, "something else has this agent" | A call said control was lost, or a reconnect after your lease expired was refused. Another controller (the City's hosted AI, another script, a second driver) has the agent | Find the other controller and stop it, or leave the agent to it. The driver does not reconnect on purpose: reconnecting would fight it |
| `connect_unclear` | A connect timed out or printed something that wasn't JSON, so the driver can't tell if it took control. It sent a disconnect straight away | If `handedBack` is `false`, don't connect by hand: the driver retries at exit and tells you. Check the City |
| `reconnect_unclear`, exit 1 | After your lease ran out, the reconnect timed out or printed something that wasn't JSON, so the driver can't tell whether it took control. It stops instead of guessing. `held: true` means handing control back was not confirmed | Read the lines after it: `disconnected` means the agent is free; `disconnect_failed` means check the City before you connect by hand |
| `time_limit`, exit 0, "ran for its time limit" | The driver reached `maxRunHours` (default 24) | Start it again, or run it from a scheduler. Raise `maxRunHours` in `driver.json` (at most 720) if you want longer runs |
| `city_reset`, then `reconnect` with `because: "city_reset"`, and a `TAKEBACK:` line | The City said the lease "is no longer active" (a restart or a push drops every lease; 2026-12-04 and 2026-12-09). Nothing showed a real second owner, so the driver took the agent back (0.5.0; 0.3 and 0.4 also wanted a 5xx first) | Nothing. If it is lost again with no City trouble before its next confirmed action (2 minutes at least, 30 at most), or 6 times in an hour, the driver stops (`STOPPED:`): find out who has the agent |
| `city_down`, exit 1 | After the lease dropped, the City answered every reconnect with trouble (a 5xx or a time-out) for 10 minutes | Nothing is held. Start the driver again when the City answers |
| `control_lost` after a `note` that says "not treated as a City reset, so not taking the agent back: …" | The City said the lease "is no longer active", and the note says what showed a real second owner: `lease-status` shows a session this driver did not make or can't be read, the agent was lost again soon after the driver's own reconnect with no City trouble (within 2 minutes, or 30 while nothing of the driver's was confirmed), or it was the 7th takeback in an hour (`.takebacks.json` keeps the hour's count) | Find out who has the agent (the City's site, its hosted AI, another computer, a second driver). Then start your driver again |
| `dry run stopped: the City answered 404 (not found) to "context"`, exit 1 (or `sources stopped: …`) | A dry run and `sources` read your agent by id without taking control, and the City wouldn't show it: either `agentId` is wrong, or the City shows this agent only to whoever holds it (seen on 2026-12-07) | Run the City helper's `claimable` and compare the id. If it matches, run the driver live with `--once` (it connects, sends at most one action and hands back), or look by hand with the helper's `connect <id>`, `context`, `disconnect`: only while no driver runs for this agent (a connect takes it), and always end with `disconnect` |
| `"skillDir" has a Windows path with single \ in it`, exit 2 | A Windows path pasted into `driver.json` as written: JSON refuses `\C` and reads `\n`, `\t` as a new line and a tab | Write the path with `/` (`"D:/city/midnight-city-direct-control"`), or each `\` twice |
| `note: the City's skill in … is …; the City has …` on stderr at start | Your City skill is older than the City's newest | Update it before a real run: the helper's `update-skill`, or on Windows the three PowerShell lines the note prints. Your `.env` stays |
| `lease_lost`, then `reconnect ok` | Your own lease expired while idle; one reconnect and one retry are normal | Nothing |
| `disconnect_failed` with "did not say released:true" | The helper answered the disconnect without `released: true` (empty, or a different shape): that is not a handback | Check the City's helper output by hand; if its format changed, reread its SKILL.md |
| `disconnect_failed` while `pausing`, and `RELEASED` says `released: false` | The City's disconnect failed. The agent may still be yours | Don't connect by hand. The driver retries every few seconds; `RELEASED` turns `true` when it works. If it never does, check the City and run its helper's `disconnect` by hand |
| `disconnect_failed` while `finishing`, exit 1 | The final handback failed | Same: check the City, then `disconnect` by hand |
| `spend_unknown`, and it buys nothing | The file `.spend.json` was deleted or is broken, so the driver doesn't know what it spent today | Nothing: it buys again after 00:00 UTC. Leave that file alone. `node driver.mjs spend` shows when the new day starts |
| `read_incomplete` | The City answered, but the part the driver needs was missing. It sent nothing in that tick | Nothing, if it passes. If it stays, the City's answer has changed: run `node driver.mjs update --check` |
| `craft_end` with `made: 0` | The agent crafted, and the bag shows nothing new | After three times the driver stops trying for a while. Look at `node driver.mjs craft` |
| `read_failed` every tick with `spawn … ENOENT` (or a missing library), and nothing sent | The driver can't start the City's helper: usually Node was upgraded or moved while the driver ran (it starts the helper with the Node it was started with). The driver keeps trying each tick and holds whatever lease it had until it lapses | Stop it (Ctrl-C), then start it again with the Node you have now. If the final disconnect failed too, check the lease with the helper's `debug-lease` before anything else |
| A disconnect by hand answers `disconnected: true, released: false` | The helper had no live lease left to release (it had already lapsed): `debug-lease` then shows `connected: false` | Nothing is held. Start your driver again |
| `crashed` | An unexpected error. The driver still tried to hand control back (look for `disconnected` next) | Read the `error` field; if it isn't your edit to `driver.json`, report it |
| `pause.mjs` exits 3 | The program paused but its disconnect kept failing | As above. Don't connect |
| `pause.mjs` exits 1 ("no RELEASED") | The driver isn't running, or you paused the wrong program | Start it, or pass `--runner <name>` for a program built on the driver (`--runner chase` for pig-chase-starter). The base driver ignores `PAUSE-chase`, and a chase ignores a plain `PAUSE` |
| Exit 2 with "must be a finite number" or "plain number" | A setting such as `tickSeconds` was a string, `Infinity`, or out of range; `--ticks` was not plain digits | Fix the setting. Ranges are in SKILL.md |
| `config_error` in the log | You saved a bad `driver.json`. The last good config is still in use | Fix the file; `config_ok` appears when it is good |
| `read_failed` | A City read failed this tick (`error` says why). Nothing was sent | Usually transient. In a dry run, a `404` or an answer about control no longer repeats every tick: from 0.3.2 the dry run stops with `dry run stopped:` (row above) |
| `rate_limited` | The City answered "429 Too Many Requests" (or said "rate limit") | Nothing to do: the driver waits at least a minute. If it keeps happening, raise `tickSeconds` |
| `skill_version` with a `note` | Your City skill is not the one this starter was checked against (2026-12-04T15:18:53Z) | Usually fine. Read the City's SKILL.md for the commands in [the-city.md](the-city.md); a newer skill installs itself on the next real `connect` (not on Windows: there, run `node driver.mjs update`) |
| It never acts: lots of `wait` lines | The `why` says: in the middle of an action, working, an event lock, overburdened, no open job, or an action held after `pending` | Read the `why`; see [gotchas.md](gotchas.md) |
| The log has `log.jsonl.1`, `.2`, `.3` | Rotation at 5 MB | Expected. Change `logMaxMB` if you want more or less |
| `can't find the City's helper` | `skillDir` is wrong, or the City's skill folder moved when it updated | Run `node driver.mjs setup` and paste the folder at step 1, or set `skillDir` to the full path of the City's direct-control skill folder |
| The agent goes back and forth between two gather spots | `"jobs": []` (the example's): with no job chosen, the driver takes the first open source each tick, and which one is first can change | `node driver.mjs setup`, step 3: pick one job (and a spare if you like) |
| `stuck` in the log, and `status` says "Last problem: stuck …" | Nothing new reached the bag and no action was confirmed for `stuckMinutes` (default 15). `why` says what it was doing | Nothing, often: the driver already tried the next job. If it repeats, run `node driver.mjs jobs` and pick another job. To turn the check off: `"stuckMinutes": 0` |
| `note: skipped X: not offered to this agent right now` | The City's list of jobs (`progression`) doesn't show X now. Since 2026-12-09 each agent keeps its own spot, so a job can be missing for a while | Nothing: the driver asks the City for X directly every 3 ticks. If the City answers "unknown source", the id is wrong: `node driver.mjs jobs` |
| `act` … `pending`, then `confirmed_by_bag` | The City's "done" message came after the helper's 20-second wait; the bag shows the action happened | Nothing. That is normal since 2026-12-09 |
| `A driver is already running from this folder (process N)` | A second copy of the driver was started in the same folder (`driver.lock` or `status.json` names a live one). Two drivers would fight over one agent | Use the one that runs. To restart: Ctrl+C in its window, wait for it to say it stopped, start it again |
| Crystals don't go up, the bag is full of fish or fragments at load `normal` | Before 0.5.0 the driver sold only when the bag was loaded | `node driver.mjs jobs`, then "sell line"; or add `"sell": {"over": 100}` to `driver.json`. Put anything you craft with in `keep` first |

## setup and update

Both are explained in full in [setup-and-update.md](setup-and-update.md).

| What you see | Why | What to do |
|---|---|---|
| setup: `Nothing was saved: ...` (exit 1) | You quit, the input ended, or five answers in a row weren't on the list | Run `node driver.mjs setup` again. `driver.json` is as it was |
| setup: `driver.json was changed by something else while setup was open` | An editor, another window or a second setup saved the file meanwhile | Run setup again; it starts from the file as it is now |
| setup: `The City would not show this agent to a reader that doesn't hold it` | The City answers `404` to a read by id without control (DRV-14) | Nothing is wrong. Setup lists the jobs from your driver's last live run, or `log.jsonl`; with neither, type a source id (`sources` lines in an earlier run, or the City's own skill, name them) |
| setup: `The setting "x" in your file is not valid` | A setting setup doesn't ask about is wrong in your file (a number in quotes, say) | `1` sets it back to its default; `2` quits so you can fix it |
| update: `Not checked: could not reach ...` (exit 1) | No internet, the site is down, or a firewall or proxy blocks Node | Try again later. Nothing was changed |
| update: `... answered 403` or `429` | GitHub lets one computer ask 60 times an hour without signing in | Wait an hour |
| update: `Your driver is running from this folder` | update won't swap files under a running driver | Stop it (Ctrl+C), wait for it to hand the agent back, run update, start it again |
| update: `the City's skill folder could not be moved` | Windows: a window or program has the folder open (a PowerShell window inside it, an editor, an AI agent using the skill) | Close it and run update again. Nothing was changed |
| update: `does not match GitHub's own record` or `can't be used` or `carries a .env` | A download was broken, cut short or not what it should be | Nothing was installed. Try again later; if it repeats, report it |
| update: `inside a git copy of the repository` | You ran the `driver.mjs` inside a clone of halfhand-skills | Update the clone with `git pull`, or copy `driver.mjs` and `pause.mjs` to a driver folder of their own |
| update --undo: `was changed after that update` | The starter files are no longer the ones that update installed | Copy the files you want from `backups/<time>/starter/` by hand |
