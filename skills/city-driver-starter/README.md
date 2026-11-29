# city-driver-starter

A first driver for **your own** Midnight City agent. It runs on your computer, on top of the City's own direct-control skill, and keeps the agent fed, selling and working while you are away. Every decision is plain code you can read; a model, if you add one, only writes journal lines.

## What you get

- `scripts/driver.mjs`: one loop. Each tick it reads the City, picks one thing (eat, buy food, sell, start a job, or wait), sends it once, and logs the City's own answer. About 600 lines, no dependencies, Node 20+.
- A pause you can trust: write a `PAUSE` file (or run `pause.mjs`) and the driver hands the agent back and writes `RELEASED`, saying `released: true` only when the City's disconnect really worked.
- A dry run: reads your agent and logs what it **would** do. No connect, nothing sent, and (with the City's skill of 2026-11-27) no token sent either.
- Honest logs: `log.jsonl`, one line per decision. Gains are logged only when the next read measures them.
- A fake City and a self-test (184 checks, no account, no network).
- `scripts/race-kit.mjs`: the shared layer the two race starters (pig-chase-starter, pup-patrol-starter) run on. You don't need it for the driver.

## Quick start (5 minutes)

You need Node 20+ and the City's direct-control skill with an agent you own ([the City's guide](https://midnight.city/docs/connect-to-midnight-city/hermes-openclaw/)).

```sh
node <this skill>/scripts/selftest.mjs                 # 1. prove it on the fake City: "selftest: 184 ok, 0 failed"
mkdir ~/my-driver && cd ~/my-driver                     # 2. its own folder, outside the City's skill folder
cp <this skill>/scripts/{driver.mjs,pause.mjs} .
cp <this skill>/scripts/driver.example.json driver.json # 3. set "skillDir" (full path) and "agentId" (from the helper's `claimable`)
node driver.mjs --config driver.json --dry-run --once   # 4. look first: read log.jsonl, nothing was sent
node driver.mjs --config driver.json                    # 5. run it; Ctrl-C hands control back
```

Pause it any time with `node pause.mjs . 30` (30 minutes). [SKILL.md](SKILL.md) has every step and setting.

## What's deliberately left out

- Talking, fighting, crafting, quests, groups, events, crystal sends and the owner allowance. The driver refuses any action outside its short list.
- More than one agent. One agent, one driver, one folder.
- Tuned numbers. The defaults are safe starting points (a 60 second tick, a 24 hour run limit), not values from anyone's working agent. Finding better ones is your part.
- Movement and tool buying. `gather` and `trade` route the agent themselves; tools are yours to watch.

## What it touches, how to stop it, how to uninstall

- Files: reads `driver.json` and `PAUSE`; writes `log.jsonl` (rotating), `RELEASED`, and `journal.md` only if you turn words on. All in its own folder.
- Network: none of its own. The City is reached only through the City's helper; the optional model address is yours.
- Commands it can send: `connect`, `disconnect`, `eat`, `trade`, `gather`, `work`, `stop-work`. Reads: `context`, `needs`, `inventory`, `progression`, `merchants`.
- Stop: Ctrl-C or SIGTERM (hands control back first), or `node pause.mjs <folder> 30`. After a `kill -9` or a power cut, run the helper's `disconnect` yourself.
- Uninstall: delete the folder.

**Status:** in development. Checked against the City's skill of 2026-11-27; tested against the fake City. Not yet run against a live agent.
