# Requests and holds: the files behind the commands

For scripts and for your AI. The commands in the README write these files for you; use them when you can.

## `focus/`: do it now

A command files `focus/<id>.json`. The driver reads the folder at every tick, and every few seconds while it waits.

```json
{"v": 1, "id": "20261216T143000123-4f2a", "kind": "focus", "at": "2026-12-16T14:30:00.123Z", "jobs": ["crypto_terminal"], "minutes": 30, "label": "hacking"}
```

| Field | What it is |
|---|---|
| `id` | the file's name without `.json`: letters, digits and `-` |
| `kind` | `focus`, `go`, `sell-now`, `craft`, `hand-in` or `back` |
| `at` | when it was filed. 10 minutes later it can't start any more |
| `jobs` | for `focus`: a list with one source id. `"mode": "work"` in place of `jobs` is the agent's own profession |
| `place` | for `go`: a short name from `node driver.mjs places` |
| `minutes` | for `focus` and `go`: 1 to 120 |
| `recipe`, `batches` | for `craft`: the City's recipe id, and 1 to 100 |
| `label` | the word the owner used, for `status` |

When it is over, the driver writes `focus/<id>.result.json` and removes the request:

```json
{"id": "20261216T143000123-4f2a", "kind": "focus", "state": "done", "why": "the 30 minutes are over", "filedAt": "…", "startedAt": "…", "endedAt": "…"}
```

| `state` | Meaning |
|---|---|
| `done` | it ran to its end. For `sell-now`, `sold` lists `{"item", "quantity"}`, and `crystal` is what came in. For `craft`, `made` is the number of batches. For `hand-in`, `handedIn` is a list of quest ids |
| `cancelled` | `back` ended it |
| `interrupted` | a hold or a pause began, or the driver stopped |
| `failed` | it could not be done: the walk never arrived, the place closed, every spot of a focus stayed closed to the agent for 5 minutes (from 0.7.0; `why` names the City's reason), the request was not valid |
| `expired` | it waited 10 minutes and never started |

`startedAt` is `null` when it never started. The driver keeps the newest 50 results. A request file it can't read is `failed`.

## `holds/`: the agent is mine for a while

One file per holder, `holds/<name>.json`:

```json
{"by": "race", "at": "2026-12-16T14:30:00.123Z", "until": "2026-12-16T15:00:00.000Z"}
```

- `until` must be a time with its zone (a `Z` at the end). A script must always set it.
- While any hold is live, the driver holds nothing and sends nothing. `RELEASED` says when it has let go: wait until `RELEASED` has `released: true` and `holds.<name>` equal to your `at`. Only then connect.
- Every `.json` file in the folder counts. Write yours under another ending first (`race.tmp`) and rename it, so the driver never reads half a file. A file it can't read holds too, until 12 hours after the file's time. That is also the longest any hold lasts.
- If the driver starts while your hold is there, it leaves a session that your program opened from the same skill folder alone.
- Remove only your own file. When the last hold ends, the driver takes the agent again.
- `PAUSE` is the owner's own hold, in its own file: [pause.md](pause.md).
