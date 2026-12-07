# Troubleshooting

Start with the last lines of `log.jsonl` (`tail -20 log.jsonl`) and the exit code. Event names are explained in [log-format.md](log-format.md).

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
| `city_reset`, then `reconnect` with `because: "city_reset"` | The City answered a 5xx (such as 502), then said the lease "is no longer active": a City-wide reset. Nobody else held the lease here, so the driver reconnected once | Nothing. A second loss within 10 minutes of that reconnect stops the driver as `control_lost` |
| `city_down`, exit 1 | After a City reset, the City answered every reconnect with a 5xx for 10 minutes | Nothing is held. Start the driver again when the City answers |
| `control_lost` after a `note` that says "not treated as a City reset" | The City said the lease "is no longer active" (its words also say another controller *may* have it), and the note says why the driver didn't take it as a City reset: no 5xx just before, another session in the helper's lease file, or a second loss within 10 minutes | As for `control_lost`: find the other controller. If you know it was the City, start the driver again |
| `dry run stopped: the City answered 404 (not found) to "context"`, exit 1 (or `sources stopped: …`) | A dry run and `sources` read your agent by id without taking control, and the City wouldn't show it: either `agentId` is wrong, or the City shows this agent only to whoever holds it (seen on 2026-12-07) | Run the City helper's `claimable` and compare the id. If it matches, run the driver live with `--once` (it connects, sends at most one action and hands back), or look by hand with the helper's `connect <id>`, `context`, `disconnect`: only while no driver runs for this agent (a connect takes it), and always end with `disconnect` |
| `"skillDir" has a Windows path with single \ in it`, exit 2 | A Windows path pasted into `driver.json` as written: JSON refuses `\C` and reads `\n`, `\t` as a new line and a tab | Write the path with `/` (`"D:/city/midnight-city-direct-control"`), or each `\` twice |
| `note: the City's skill in … is …; the City has …` on stderr at start | Your City skill is older than the City's newest | Update it before a real run: the helper's `update-skill`, or on Windows the three PowerShell lines the note prints. Your `.env` stays |
| `lease_lost`, then `reconnect ok` | Your own lease expired while idle; one reconnect and one retry are normal | Nothing |
| `disconnect_failed` with "did not say released:true" | The helper answered the disconnect without `released: true` (empty, or a different shape): that is not a handback | Check the City's helper output by hand; if its format changed, reread its SKILL.md |
| `disconnect_failed` while `pausing`, and `RELEASED` says `released: false` | The City's disconnect failed. The agent may still be yours | Don't connect by hand. The driver retries every few seconds; `RELEASED` turns `true` when it works. If it never does, check the City and run its helper's `disconnect` by hand |
| `disconnect_failed` while `finishing`, exit 1 | The final handback failed | Same: check the City, then `disconnect` by hand |
| `read_failed` every tick with `spawn … ENOENT` (or a missing library), and nothing sent | The driver can't start the City's helper: usually Node was upgraded or moved while the driver ran (it starts the helper with the Node it was started with). The driver keeps trying each tick and holds whatever lease it had until it lapses | Stop it (Ctrl-C), then start it again with the Node you have now. If the final disconnect failed too, check the lease with the helper's `debug-lease` before anything else |
| A disconnect by hand answers `disconnected: true, released: false` | The helper had no live lease left to release (it had already lapsed): `debug-lease` then shows `connected: false` | Nothing is held. Start your driver again |
| `crashed` | An unexpected error. The driver still tried to hand control back (look for `disconnected` next) | Read the `error` field; if it isn't your edit to `driver.json`, report it |
| `pause.mjs` exits 3 | The program paused but its disconnect kept failing | As above. Don't connect |
| `pause.mjs` exits 1 ("no RELEASED") | The driver isn't running, or you paused the wrong program | Start it, or pass `--runner <name>` for a program built on the driver (`--runner chase` for pig-chase-starter). The base driver ignores `PAUSE-chase`, and a chase ignores a plain `PAUSE` |
| Exit 2 with "must be a finite number" or "plain number" | A setting such as `tickSeconds` was a string, `Infinity`, or out of range; `--ticks` was not plain digits | Fix the setting. Ranges are in SKILL.md |
| `config_error` in the log | You saved a bad `driver.json`. The last good config is still in use | Fix the file; `config_ok` appears when it is good |
| `read_failed` | A City read failed this tick (`error` says why). Nothing was sent | Usually transient. In a dry run, a `404` or an answer about control no longer repeats every tick: from 0.3.2 the dry run stops with `dry run stopped:` (row above) |
| `rate_limited` | The City answered "429 Too Many Requests" (or said "rate limit") | Nothing to do: the driver waits at least a minute. If it keeps happening, raise `tickSeconds` |
| `skill_version` with a `note` | Your City skill is not the one this starter was checked against (2026-12-04T08:08:36Z) | Usually fine. Read the City's SKILL.md for the commands in [the-city.md](the-city.md); a newer skill installs itself on the next real `connect` |
| It never acts: lots of `wait` lines | The `why` says: in the middle of an action, working, an event lock, overburdened, no open job, or an action held after `pending` | Read the `why`; see [gotchas.md](gotchas.md) |
| The log has `log.jsonl.1`, `.2`, `.3` | Rotation at 5 MB | Expected. Change `logMaxMB` if you want more or less |
| `can't find the City's helper` | `skillDir` is wrong, or the City's skill folder moved when it updated | Set `skillDir` to the full path of the City's direct-control skill folder |
