# The protocol, file by file

Everything is a plain file, so any program in any language can take part. **Every file has exactly one writer**, except `events.jsonl`, which is append-only, and the count, where several programs take turns (below). Write whole files atomically (a temp file, then rename) and keep them owner-only (600 files, 700 folders).

**Logs stay small.** `refusals.jsonl` and `events.jsonl` roll to `refusals.1.jsonl` / `events.1.jsonl` once they pass `CONTROLS_LOG_MAX_KB` (default 1024), replacing the older part, so each log holds about 2 MB at most. Whoever's append crosses the size does the roll, under an exclusive `<name>.roll` lock, so two writers can't roll at once and no line is torn. Readers read the `.1` part first, then the current one. Right after a roll there is no current file until the next line is written, and readers take that as an empty current part. A program in another language can append without rolling; the next append through `files.mjs` rolls it.

## The agent's folder

| File | Writer | Format | Meaning |
|---|---|---|---|
| `PAUSE` | the owner, or a script taking the agent | `{"by", "at", "until"}`, all optional | The driver hands off while it exists and `until` hasn't passed. Scripts always set `until`. Empty file (`touch PAUSE`) = paused until deleted |
| `RELEASED` | the driver | `{"at", "for", "by", "stoppedWork", "released"}` | Hands-off confirmed for the PAUSE whose `at` equals `for`. Only `released: true` means handed back. `released: false`, or no `released` at all, = it could not let go or didn't say: don't touch the agent (`writeReleased` writes `false` unless the driver passes `true`). The driver deletes it when it resumes |
| `STOP` | the owner | anything (the command writes `{"by", "at"}`) | Every action except read-only ones is refused while it exists |
| `policy.json` | the owner | see [limits.md](limits.md) | What the agent may do. Re-read on every check |
| `spent/<n>.json` | every program that spends | `{"day", "dayKey", "week", "weekKey", "days", "tz", "frozen"?, "open", "n", "own"}` | Spend in the owner's day and week, and per date in `days`. The freeze latch, and in `open` the spends with no answer yet (`{"id", "action", "amount", "at", "day"}`). `own` is a mark over the rest. The highest number is the count now |
| `spent.json` | the same programs | a copy of the newest one | To read. Changing or deleting it does not reset the count. If an older version of this skill adds to it, that counts too, but some can get lost while both run: stop the old programs first |
| `refusals.jsonl` | the driver | one line per "no": `{"at", "mode", "action", "rule", "reason", "amount"?, "to"?, "approved"?, "wouldRefuse"?}` | Every refusal and, in shadow mode, every would-refuse |
| `events.jsonl` | append-only: takeover scripts and the driver | one line per note: `{"at", "by", "text", "pin"}` | "While you were away" notes |

## Spending from another language
Don't write the count yourself. Call the commands, from the same user the agent runs as:

```sh
node controls.mjs spend ~/agents/scout buy_tool 16 --to shop   # before you pay
# {"ok":true,"id":"s-..."}  exit 0: counted, now pay.   exit 1: refused, don't pay; the reason is in the JSON
node controls.mjs record ~/agents/scout s-... 15               # after: the real price
node controls.mjs giveback ~/agents/scout s-...                # instead: it surely never went out. exit 1: it stays counted
```

- Pay only on exit 0. Any other exit, or no answer, means no. Exit 2 is a mistake in the command: an argument it doesn't know is an error, never ignored.
- With `mode` `shadow`, exit 0 also comes when a rule would refuse (`wouldRefuse` in the JSON). An action in `readOnly`, or an amount of 0, is not counted and has no id.
- `record` with an id that is not open (recorded before, or a typing mistake) changes nothing and gives exit 1.
- After an error or a lost reply of your payment: do nothing. It stays counted.
- STOP, the freeze, the allow list, blocked names and the caps all apply. `rate`, `perMinute` and `floors` don't: rates are counted inside one running program, and the command knows no state for the floors.

## The asks folder (shared with fleet-dashboard)

| File | Writer | Format |
|---|---|---|
| `<id>.json` | the agent | `{"id", "agent", "question", "draft"?, "at"}`, fleet-dashboard's ask, plus `"kind"`, `"onTimeout"`, `"deadline"`, `"context"?`, `"action"?` |
| `answers/<id>.json` | fleet-dashboard or `controls.mjs answer` (one answer, exclusive create) | `{"id", "verdict": "ok" \| "own" \| "skip", "text"?, "at", "by"}` |
| `done/<id>.json` | the agent, when it closes an ask, before it acts on the answer. It first moves the ask file away: only one program can | `{"ask", "answer", "outcome", "closedAt"}` |

The base format is defined once, in [fleet-dashboard's asks reference](../../fleet-dashboard/references/asks.md). The additions are in [asks.md](asks.md).

## Who reads what

| Reader | Reads |
|---|---|
| The driver | PAUSE (every 5 s, own timer), policy.json and STOP (every check), answers, events.jsonl (on resume, and for prompts) |
| A takeover script | RELEASED (until it's for its own pause), PAUSE (`stillMine()` before each action) |
| fleet-dashboard | PAUSE (yellow light while it counts; an expired PAUSE is ignored), asks and answers, the agent's log |
| `controls.mjs status` / `doctor` | all of the above |

## Order of a takeover
1. The script writes PAUSE `{by, at, until}`.
2. The driver's pause timer sees it, stops helpers and work, waits for idle, writes RELEASED `{for: at}`.
3. The script waits for RELEASED.for === its `at` (gives up after a bound and removes its PAUSE).
4. The script works, checking `stillMine()` before each action.
5. Before letting go, it files a handback note.
6. It removes its PAUSE (only if `at` is still its own). On Ctrl-C / SIGTERM / SIGHUP too.
7. The driver sees the pause end (removed, or past `until`), deletes RELEASED, reads in the notes filed since the pause began (or files the "details unknown" placeholder), and goes back to work.
