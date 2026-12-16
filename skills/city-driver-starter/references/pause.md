# PAUSE and RELEASED

In 0.6.0 the plain commands do this for you: `node driver.mjs pause 60`, `resume`, `hold race 30`, `release race` (see the README). This page is what is behind them. Holds by name are files in `holds/`: [requests.md](requests.md).

Two small files in the driver's folder let a person or another script take the agent without fighting the driver.

**One pair per program.** The base driver uses `PAUSE` and `RELEASED`. A program built on it uses its own pair, named after it: pig-chase-starter's is `PAUSE-chase` / `RELEASED-chase`. Write the pair of the program you mean: `node pause.mjs . 30 --runner chase`. Pausing the base driver does not pause a chase, and removing one pause never resumes another program. (A plain `PAUSE` is read only by the base driver.) If two of them could drive one agent, pause the one you are not using; only one program may drive an agent.

**PAUSE** (written by you or `pause.mjs`): JSON, all fields optional.

```json
{"by": "me", "at": "2026-11-14T18:00:00.000Z", "until": "2026-11-14T18:30:00.000Z"}
```

- `until`: when it passes, the driver resumes on its own. **Scripts must always set it**, so a crashed script can't leave the agent frozen. `pause.mjs` always does.
- No `until` (or an empty file from `touch PAUSE`): paused until someone deletes the file.
- `at`: identifies this pause. Missing, the file's modified time is used.

**RELEASED** (written by the driver): `{"at", "for", "by", "stoppedWork", "released"}`, plus `"dryRun": true` from a dry run. `for` is the PAUSE's `at`, so a caller knows the answer is for its own pause, not an older one. `released: true` means the City's own disconnect answered `released: true` (the server's acknowledgement), or answered exactly `{disconnected: true, released: false}` (the server says it has no such session, so this program holds nothing; the log says so) (an error, `released: false`, or no `released` field at all is not a handback; "not connected" counts only when the driver itself holds nothing) and the agent is free to connect to. `released: false` means the disconnect failed: don't connect. The driver keeps retrying, `RELEASED` changes to `true` the moment a retry works, and `pause.mjs` waits for that; if it never does within its wait, `pause.mjs` exits 3. A dry run holds no control, so there's nothing to release (`released: null`).

## What the driver does

1. It looks for PAUSE at the start of every tick and every 5 seconds while it waits. So it answers within about 5 seconds once its current call returns; a slow helper call, or a slow model (`words.timeoutSeconds`), can make that longer.
2. On a PAUSE: reads `context`; if the agent is working, sends `stop-work`; sends `disconnect`; writes RELEASED (`released` true only if the disconnect worked); logs `paused` once. A failed disconnect is retried every few seconds while paused. It never reconnects during this handoff.
3. While paused it sends nothing at all. A new or extended PAUSE (a second `pause.mjs`, a re-`touch`) is answered with a fresh RELEASED and a `pause_renewed` line; still nothing is sent, so it never stops your own work.
4. When PAUSE is gone or past `until`: logs `resumed` or `pause_expired`, deletes RELEASED, connects again, and goes on. **At `until` that happens even if you're mid play.** The expired `PAUSE` file stays in the folder and is ignored; `pause.mjs . off --by <name>` removes it.

## When a person takes over

After RELEASED, connect and play with the City's helper as usual. Before you give the agent back, `disconnect` (from the City's skill folder), then `node pause.mjs <driver folder> off`. If you forget, the driver's connect takes control from your session anyway: control is exclusive.

## For a script that takes the agent

```js
// write PAUSE with an end time, then wait for RELEASED.for === your at
const at = new Date().toISOString(), until = new Date(Date.now() + 20 * 60e3).toISOString();
fs.writeFileSync('my-driver/PAUSE', JSON.stringify({ by: 'my-script', at, until }));
// … poll my-driver/RELEASED until JSON.parse(...).for === at, give up after a few minutes …
// … connect, do your thing, disconnect …
fs.rmSync('my-driver/PAUSE');            // and on SIGINT/SIGTERM too
```

`pause.mjs` does exactly this for a person at a terminal.

**Tell the agent's memory what happened.** If your own bot keeps notes about its day, the time it was paused is a gap it knows nothing about. Have the script that took it write a short note it can read back.

**Whose pause is it?** `by` names the owner. `pause.mjs` will not overwrite a live pause that has another `by`, and `off` will not remove one unless you say who you are (`--by <owner>`) or pass `--force`. A pause with no `by` counts as `owner`.
