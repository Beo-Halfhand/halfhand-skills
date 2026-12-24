# log.jsonl

One JSON object per line, in the driver's folder. Every line has `t` (ISO time) and `event`. Lines written by a runner built on this driver (such as the chase) also have `runner`.

| `event` | Other fields | Means |
|---|---|---|
| `start` | `dryRun`, `mode` | the driver started. A race runner's `start` also has `kit` (the race kit's version) and `mode` (`live`, `dry` or `watch`) |
| `connected` / `disconnected` | `leaseSeconds` (on `connected`, from 0.6.0) | control taken / handed back. `leaseSeconds`: how long the City's lease lasts when nothing renews it |
| `connect_failed` | `error` | the helper refused the connect; the driver exits (and says so on the terminal) if it can't connect at start. A refusal that says another controller has the agent also logs `control_lost` |
| `disconnect_failed` | `while` (`pausing` or `finishing`), `error` | the City's disconnect failed, or did not say `released: true`. While pausing, `RELEASED` says `released: false` and the driver retries; while finishing, the driver exits 1 and tells you |
| `connect_unclear` | `error`, `handedBack` | a connect whose answer could not be read (it timed out or printed junk) may still have taken control, so the driver sent a disconnect at once. `handedBack: true`: confirmed free (or nothing was held). `false`: unconfirmed; it stays "held" and the final disconnect tries again and reports |
| `reconnect_unclear` | `held`, `note` | the reconnect after a lease ran out could not be read. The driver stops (exit 1) instead of treating it as "something else has the agent". `held: true`: the hand-back was not confirmed, so the final disconnect tries again and reports |
| `time_limit` | `hours` | the driver reached `maxRunHours` and is stopping; it hands control back and exits 0 |
| `lease_lost` | `error` | a call said OUR lease expired (or we weren't connected); one reconnect follows. When the City answers it with trouble (a 5xx, a time-out) or "too many requests", it is tried again each tick for up to 10 minutes (0.6.0) |
| `heartbeat_failed` | `error` | 0.6.0: the heartbeat that renews the lease got an error that does not say the lease is gone (a time-out, a 5xx). The driver tries again after 15 seconds. A heartbeat that works is not logged; `status.json` counts them (`lease.heartbeats`) and says when the lease was last renewed (`lease.renewedAt`) |
| `reconnect` | `because`, `ok`, sometimes `retried` | `ok: true`: the reconnect worked and the action was retried once. `because: "city_reset"`: after a City-wide lease reset (`retried: true` when it took more than one try). `because: "lease_lost"`, with `retried: true`: after our own expired lease, when the City was in trouble at the first try (0.6.0) |
| `city_reset` | `takeback` (true), `error`, `after5xx`, `call5xx`, `secondsAfter5xx` (each `null` when the City gave no 5xx in the 5 minutes before; 0.5.0), `trouble` (how long before the last City trouble was, or null), `leaseStatus` (`connected`, `session`: `ours` or null), `takebacksLastHour` (from `.takebacks.json`, so across restarts), `note` | the City said our lease is no longer active, with or without a 5xx from the City just before (`after5xx`, such as 502, or null; before 0.5.0 it took one), and the helper's `lease-status` showed no other session: the driver reconnects once. See SKILL.md, "Run it" |
| `city_down` | `minutes`, `note` | after a `city_reset` or a `lease_lost`, the City kept answering the reconnect with trouble (a 5xx or a time-out) for that many minutes: the driver stops (exit 1). Nothing is held. Start it again when the City is back |
| `control_lost` | `error`, `note`, `afterTakeback` (true when the driver had taken the agent back earlier in the run) | a call said control was lost, or the reconnect was refused: something else has the agent. The driver stops (exit 1), does not reconnect and does not disconnect. When the City only said the lease "is no longer active" and it wasn't a City reset, a `note` just before says why (another session in the lease file, lost again within 2 minutes of its own reconnect, or 30 with nothing confirmed since; 6 takebacks in the last hour; or `lease-status` could not be read) |
| `crashed` | `error` | an unexpected error ended the run; the driver still hands control back (a `disconnected` or `disconnect_failed` line follows) and exits 1 |
| `released` | `retried` | a failed handback during a pause worked on a retry; `RELEASED` now says `released: true` |
| `skill_updated` | `installedVersion` | the City's skill updated itself on `connect`; the driver stops (exit 3) so you can reread it |
| `read_failed` | `read`, `error`, sometimes `hint` | a read failed; the tick is skipped |
| `rate_limited` | `read` (the call it was, an action too), `waitSeconds` | the City (or its helper) answered "429 Too Many Requests" or said "rate limit". The driver then makes no call for at least a minute (or one tick, if longer); only a hand-back still goes out (the test-only `--fast` shortens every wait, this one too) |
| `skill_version` | `installed`, `latest`, `updateAvailable`, `testedWith`, sometimes `note` | once, from the first good `context` read: the City skill you have, the newest the City offers, and the one this starter was checked against. A `note` means they differ: reread [the-city.md](the-city.md) against the City's SKILL.md |
| `inventory_changed` | `delta` (item → change since the last tick) | **measured** change. This is the only place a gain is recorded |
| `note` | `note` | something the decision saw: a skipped job and why, hungry with no food, loaded with nothing to sell. Logged when the notes change, not every tick |
| `wait` | `why` | no action this tick: in the middle of an action, already working, event lock, overburdened, no open job, or an action held after `pending` or `backoff` |
| `backoff` | `act`, `ticks` | the same action failed 3 times in a row; it isn't sent again for `ticks` ticks |
| `confirmed_by_bag` | `act`, `note` | 0.5.0: an action that came back `pending` is done: the bag shows it (an item gained, the sold item gone or crystal gained, food eaten; a meal only by crystal going down, from 0.5.1). 0.6.0: also a sale whose answer was lost (a 5xx, a time-out) and that the bag shows later, once, and a quest the bag or the quest list shows. `status` shows it as "seen in the bag" |
| `stuck` | `minutes`, `why`, `next` | 0.5.0: nothing new in the bag and nothing confirmed for `stuckMinutes`. `why` says what it was doing and its last try, `next` what it does now (the next job, or `stop-work` so the job starts again) |
| `would` | `act`, `why` | dry run: what it would have sent |
| `act` | `act` (the command), `why`, `submitted`, `result` (`confirmed`, `pending`, `failed`, `unknown`, `error`, and from a race runner's moves `not_awaited`), `reason` or `error` | one action and the City's own answer. `pending` with "no matching completion ... within 20000ms" is normal for a gather or a long walk: the City took the action and it hasn't finished within the helper's 20 seconds. `status` shows it as the last try until a later action is confirmed. `not_awaited` (race runners only): a move sent without waiting got no answer within 9 seconds and the runner stopped asking; a later move replaces it. Most moves a runner sends are replaced this way, so many `not_awaited` lines are normal |
| `paused` | `by`, `until`, `stoppedWork`, `released` (`true` only if the City's disconnect worked; `false` if it failed; `null` in a dry run, which holds no control) | a PAUSE or a hold was honoured. `by` names every one that counts |
| `pause_renewed` | `by`, `until` | a new, longer or ended PAUSE or hold while another still holds the agent; answered in RELEASED, nothing sent |
| `request_start` | `id`, `kind` (`focus`, `go`, `sell-now`, `craft`, `hand-in`), `label`, `minutes` | 0.6.0: the driver started what you asked for ([requests.md](requests.md)) |
| `craft_end` | `recipe`, `batches`, `made` | 0.6.0: one `craft` is over. `made` is what the bag shows, in batches |
| `read_incomplete` | `call`, `missing` | 0.6.0: the City's answer came without the part the driver decides on. It is not read as empty or zero: nothing is sent in this tick, and the next tick asks again |
| `spend_unknown` | `why` | 0.6.0: `.spend.json` is gone, broken or can't be written, or the clock of the computer was set back, so it is not known what was spent today: nothing that costs crystal is sent until the next UTC day |
| `arrived` | `id`, `place`, `position` | 0.6.0: the agent of a `go` stands at the place; the minutes count from here |
| `request_end` | `id`, `kind`, `state` (`done`, `cancelled`, `interrupted`, `failed`, `expired`), `why`, `sold`, `made`, `handedIn` | 0.6.0: a request is over, started or not. The same words are in `focus/<id>.result.json` |
| `resumed` / `pause_expired` | `by` | the PAUSE was removed / its `until` passed |
| `config_changed` | `fields`, `needsRestart` | a good edit of `driver.json` was read at this tick; the names of the fields that changed (never their values). `needsRestart`: changed fields read at start only (`skillDir`, `agentId`, `maxRunHours`, `logMaxMB`, `takebackLog`), which take effect when the driver starts again |
| `config_error` / `config_ok` | `error`, `kept` | a bad edit of `driver.json` (the last good config is still in use) / the file is good again |
| `journal` / `journal_rejected` / `journal_failed` | `why` or `error` | the optional model line landed / was refused by the check / the model didn't answer |
| `stop` | `why` (`signal` for Ctrl+C, `stop` for the `stop` command, `skill`, `control`, `time`, `unclear`, `city_down`) | the driver exited |
| `block_start` | `block`, `index`, `of`, `mode`, `jobs`, `minutes`, `until`, sometimes `passed` | `block` is a label: the block's name in quotes, then what it does in brackets. A schedule block began (at the start, when the last one's minutes ran out, or after an edit moved it on). `passed`: blocks that went by while the driver was paused |
| `schedule_edit` | `block`, `minutes` | you edited the block it is in; it keeps its start time, so new minutes count from when the block began |
| `schedule_changed` | `note` | the block it was in is no longer in the schedule; it starts again from the first block |
| `schedule_off` | `note` | the schedule was removed from the config; it goes back to the `mode` and `jobs` at the top |
| `feed_source` | `source`, sometimes `why` | race runners only: where the race reading came from changed (`city-socket`, `city-snapshot`, `race-feed`), and why the better one was not used. See [race-kit.md](race-kit.md) |
| `watch` | the subject's tile, `source`, `ageMs`, sometimes `me` and `gap` | race runners only, `--watch`: one reading, nothing decided, nothing sent |
| `tick` | the subject's tile, `me`, `gap`, `source` | race runners only: one reading and the gap to it |

Quick reads:

```sh
grep '"act"' log.jsonl | tail -20                       # last actions and their outcomes
grep -c '"result":"confirmed"' log.jsonl                 # confirmed actions
grep '"inventory_changed"' log.jsonl | tail             # what really changed
grep -E '"(note|wait)"' log.jsonl | tail                # why it didn't act
grep -E '"(block_start|schedule_[a-z]+)"' log.jsonl     # the schedule: each block and each edit
```

`log.jsonl` rotates by itself at 5 MB (`logMaxMB` in the config, 0.1 to 1000): it is renamed `log.jsonl.1`, then `.2`, `.3`; older files are deleted. The driver opens the file fresh on every line, so moving it aside by hand is also safe.

`status.json`, in the same folder, is the driver's own short summary, rewritten (whole, then renamed into place) every tick and once at the end: state, the block it is in and the next one, the last confirmed action and the last try, food, bag, the run limit. `node driver.mjs status` prints it in plain words; read it rather than parse it, since its fields may change. Two fields matter to other programs: `held` is true while the driver has the agent, or could not hand it back (also after it stopped or was killed), and `session` is a short mark of that session, never its id.
