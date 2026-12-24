# The command box: ask an agent to do something

Off unless you set it up. A few buttons on an agent's Details page, each one a request **you** wrote in `fleet.json`. The dashboard still never controls an agent: a press writes one small file into a folder of the agent's. The agent's own program reads it, checks it by its own rules, then does it or refuses, and writes the result next to it.

```json
"commands": {
  "dir": "~/my-driver/focus",
  "buttons": [
    { "label": "Mine for 30 minutes", "send": { "kind": "focus", "jobs": ["ore_vein"], "minutes": 30 } },
    { "label": "Back to the plan",    "send": { "kind": "back" }, "ends": true }
  ]
}
```

| Field | What it does |
|---|---|
| `dir` | The folder the agent reads its requests from. It must exist: `--check` says so when it doesn't, and the dashboard doesn't make it. Give each agent its own, for requests only |
| `buttons[].label` | The words on the button, up to 40 characters. 1 to 8 buttons |
| `buttons[].send` | The request, exactly as the agent gets it. `kind` is a short lowercase word; up to 10 more values (text, numbers, true/false, or short lists of them). `v`, `id` and `at` are filled in for you |
| `buttons[].ends` | `true` for a button that may be pressed while another request is still open, such as "back" or "stop" |

## Using it

1. On Details, press **Switch commands on**, twice (the first tap arms the button for 5 seconds, the second does it). The switch is one for all agents and starts **off**. It stays as you left it until you change it, also after a restart.
2. Press a button, twice.
3. Under the buttons: what was asked, how long ago, and what became of it (waiting or running, done, failed, refused, ended early, expired), with the agent's own reason.

**Switch off** takes one tap and always works. It stops new presses. It does not call back a request the agent has already taken: use a button with `"ends": true` for that.

## What it refuses

| Refused | When |
|---|---|
| A `kind` (or a field such as `action` or `type`) with a word for trading, buying, selling, paying, giving, crafting, making, speaking, posting, signing, running or raw actions | When `fleet.json` is read. It goes by the words, so don't hide such a thing behind a harmless name. Use the agent's own command for those |
| Any press | The switch is off, or its file can't be read |
| A press for one agent | It is paused or its light is red (then no button works, `ends` or not); it has a request that isn't finished (except a button with `ends`); under 10 seconds since the last press; 30 presses in the last hour; its folder is missing |
| A press with anything more than "which agent, which button" | Always. The page has no text field, and a value can't be changed from the browser |
| A press from another device | Unless you set `"access": { …, "commands": true }`. Without it, a phone can look, and can switch commands **off** |

Every press is one line in `<dataDir>/commands.jsonl`: when, which agent, which button, and whether it came from this machine or through the proxy.

**Who can press:** anyone who can use this computer's own browser or terminal, as with every other file of yours. Behind a proxy, the logins on your list, and only with `access.commands`. The check for "this machine" is the Host header plus the headers proxies add. **A proxy that sets Host to `localhost` and adds no header of its own looks like this machine**, and its users could press. A plain nginx `proxy_pass` with no `proxy_set_header` lines is one. Make the proxy pass the real Host on (`proxy_set_header Host $host;`).

## With city-driver-starter

[city-driver-starter](../../city-driver-starter/) 0.6.0 or newer reads these files already: its folder is `focus/`, next to `driver.json`. The folder appears with its first `focus` command, so make it once: `mkdir -p ~/my-driver/focus`. Kinds that work from a button:

| `send` | What the driver does |
|---|---|
| `{ "kind": "focus", "jobs": ["ore_vein"], "minutes": 30 }` | One source id from `node driver.mjs jobs`, 1 to 120 minutes |
| `{ "kind": "focus", "mode": "work", "minutes": 60 }` | Its own profession |
| `{ "kind": "go", "place": "forest", "minutes": 20 }` | A short name from `node driver.mjs places` |
| `{ "kind": "back" }` with `"ends": true` | Ends whatever was asked, back to the plan |

`sell-now`, `craft` and `hand-in` are the driver's too, but not from here: type them, so the driver can show you what will leave the bag. A finished request that says "failed" has the driver's own reason. We ran this with the 0.6.0 driver against its fake City: focus, then back, both read and answered. Not yet on a live agent.

## Your own agent

Copy [`scripts/command-reader.mjs`](../scripts/command-reader.mjs) next to your agent and call it every few seconds. This is the whole loop, with a break that can be ended early:

```js
import { takeRequest, finish } from './command-reader.mjs';

const dir = './commands';                            // the same folder as "dir" in fleet.json
const kinds = {                                      // YOUR list of what a button may ask, each with a check of its values
  rest: (r) => Number.isInteger(r.minutes) && r.minutes >= 1 && r.minutes <= 60,
  back: () => true,
};
let resting = null;                                  // the request being carried out, and when it is over

setInterval(() => {
  const req = takeRequest(dir, { kinds, running: resting?.req });   // the oldest good request besides the running one, or null
  if (req?.kind === 'rest') {
    if (resting) finish(dir, req, 'refused', 'already on a break');
    else resting = { req, until: Date.now() + req.minutes * 60_000 };
  }
  if (req?.kind === 'back') {
    if (resting) finish(dir, resting.req, 'cancelled', 'called back to work');
    resting = null; finish(dir, req, 'done', 'back to work');
  }
  if (resting && Date.now() >= resting.until) { finish(dir, resting.req, 'done', 'rested'); resting = null; }
  if (!resting) workOneStep();                       // your code
}, 2_000);
```

`finish` writes the result, then removes the request. Answer every request you take: one left lying hides those behind it. If your agent restarts in the middle of a break, this loop finds the request again and starts the break over (or calls it expired when the button was pressed more than 10 minutes ago), so save `resting` if that matters. For breaks near or over `staleMinutes` (30), keep the log or the status file fresh meanwhile, or set a bigger number: a red light refuses every button, "back" too. Result files stay in the folder; delete them when they are a few days old. The answer shows on the page within seconds; the agent's "doing now" comes from its status, so it changes with the next reading. Don't `await` something long inside the loop: a "back" pressed meanwhile would be read only when it is over. And don't use the agent's `pauseFile` for such a break: while an agent is paused, all its buttons are refused, "back" too.

In another language, the files are the whole contract:

- The request: `<dir>/<id>.json` = `{ "v": 1, "id": "…", "kind": "rest", "minutes": 10, "at": "2026-12-24T12:00:00.000Z" }`. Names that end in `.result.json` or `.tmp` are not requests, and neither is a file whose `id` isn't its own name: leave those alone.
- Check it: `id` equals the file name, `at` is a time, `kind` is one you know, and each value is in range. Any program that runs as you can write there, so the file proves nothing about who asked.
- Never start one whose `at` is more than 10 minutes old. One you have started may take as long as it needs: leave its file there until it is over.
- When it is over: write `<dir>/<id>.result.json` = `{ "id": "…", "state": "done", "why": "rested" }` (under another name first, then rename), **then** delete the request. States shown in words: `done`, `failed`, `refused`, `cancelled`, `interrupted`, `expired`.
- Results are yours to delete. The dashboard then shows "gone, with no result".

**Don't let a model pick from these files.** The point of the box is that a person pressed a button with fixed words on it.
