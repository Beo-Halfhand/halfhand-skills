# fleet-dashboard skill

Teaches an AI agent to set up one private page for every agent someone runs. Each agent gets a card with a status light and the reason for it, its job and one number for it, what it's doing, where it is, the last thing it did, and a 6-hour graph by skill. Retired agents drop into one grey strip. Each agent's Details page has a map, a 24-hour graph that leaves out false XP jumps, a Skills panel (level, XP to go, pace, time left) and a masked log. There's an "Asks for you" inbox and a phone layout. Optional: a Route page with your own stops, a command box whose buttons leave the agent a request, and a Tab Board that shows which terminal tab waits for you. It works for one agent and for ten. One Node process, zero dependencies, 127.0.0.1 only; it never controls an agent. Adapters plug agents in: Midnight City, any status command, any status file, or your own.

```sh
node scripts/deck.mjs --demo        # a made-up fleet, nothing to set up → http://localhost:7700 (--agents 1 to 10)
```

| Demo, desk | Demo, phone | Demo, Details |
|---|---|---|
| ![desk](assets/demo-desk-1280.png) | ![phone](assets/demo-phone-360.png) | ![details](assets/demo-details-768.png) |

All screenshots are of the demo: invented agents in an invented town.

## Quick start (5 minutes)

From this folder:

```sh
node scripts/selftest.mjs           # selftest: 290 ok, 0 failed on macOS (no network, no browser); 289 on Linux without systemd-analyze
node scripts/deck.mjs --demo        # a made-up fleet → http://localhost:7700
```

Then copy `scripts/fleet.example.json` to `fleet.json`, put in your own agents (`references/adapters.md`), and run `node scripts/deck.mjs --config fleet.json --check`: it reads each agent once and writes nothing. Then `--config fleet.json` without `--check`.

**Runs on:** Node 26.15.1, macOS arm64, measured 2026-12-24 (self-test 290/290). Until 0.3.0 the self-test could fail about once in 100 runs with nothing wrong: one check counted readings from a moving moment. It is fixed, and three more checks no longer depend on how busy the machine is. Also tested on Node 22, Debian 12 (fresh-agent test). The Midnight City adapter's City skill version was not written down, so the freshness check calls it unknown. Its record: [`built-against.json`](built-against.json).

| File | For |
|---|---|
| `SKILL.md` | The agent: when to use it, the steps, the safety rules, what to report |
| `scripts/deck.mjs` | The dashboard: `--demo`, `--agents`, `--config`, `--check`, `--once`, `--no-sampler`, `--port` |
| `scripts/install.mjs` | Always on: writes and starts a launchd agent (macOS) or a systemd user service (Linux) |
| `scripts/command-reader.mjs` | The agent's side of the command box, to copy next to an agent of your own |
| `scripts/fleet.example.json` | A config to copy: one Midnight City agent, one status command, one status file (retired), with jobs, "Last:" rules and a route |
| `scripts/adapters/` | `midnight-city`, `command`, `file`, `fake`, and the contract (`index.mjs`) |
| `scripts/lib/` | Config, sampler, history maths, the guard against false XP jumps, skills and pace, routes, the command box, the Tab Board, lights, jobs and "Last:", logs, masking, asks, the web server, the demo |
| `scripts/public/` | The pages: cards, map, graphs, skills, route, tabs, asks, phone layout. No build step, strict CSP |
| `scripts/selftest.mjs` | 290 checks, no network, no browser (10 to 25 seconds); one needs systemd-analyze on Linux |
| `references/config.md` | Every config field, and exactly when a light turns yellow or red |
| `references/adapters.md` | The Sample and Map shapes, the built-in adapters, writing your own |
| `references/midnight-city.md` | What the City adapter reads (one read-only call), its map, use with city-driver-starter |
| `references/commands.md` | The command box: buttons, limits, city-driver-starter, your own agent |
| `references/tabs.md` | The Tab Board: tmux or mirrored-workspace, the four states |
| `references/asks.md` | The asks inbox, file by file |
| `references/always-on.md` | launchd, systemd, updating, phone access through a private proxy |
| `references/api.md` | The JSON routes and the history file format |

**Needs:** Node 20+. For Midnight City agents, the City's [direct-control skill](https://midnight.city/docs/connect-to-midnight-city/hermes-openclaw/).

**Status:** released (2026-12-24). See the table in the [halfhand-skills README](https://github.com/Beo-Halfhand/halfhand-skills#skills).

Try it, and tell us what broke: [open an issue on GitHub](https://github.com/Beo-Halfhand/halfhand-skills/issues/new?template=tried-a-skill.yml).
