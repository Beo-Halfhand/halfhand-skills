# honest-agent-guards skill

Teaches an AI agent to put honesty checks in front of a talking agent's "send". Every line is checked against a banned list in a markdown file (claims, and places that must be on your map) and against the agent's own state (levels, gear, and what it really does). A refused line gets one redraft with the reason, then the bad sentences are dropped, else nothing is sent. Zero dependencies, Node 20+. Built from the checks a fleet of Midnight City agents runs, and usable for any talking bot.

## Quick start (5 minutes)

From this folder:

```sh
node scripts/selftest.mjs        # selftest: 134 ok, 0 failed (about a second)
node scripts/demo.mjs            # six made-up drafts through the loop, with a stand-in model
node scripts/guards.mjs check "Merchant prices drift about 15% in a few minutes."             # refused: banned:B01
node scripts/guards.mjs check "Merchant prices drift about 15% in a few minutes." --modes claims=log   # ok, logged
```

Then copy `scripts/guards.mjs` and `scripts/example-list.md` next to your agent and call `guard()` before every send (SKILL.md, steps 2 to 4). Each guard can rewrite (the default), block, only log, or be off.

**Runs on:** Node 26.12.1, macOS arm64, measured 2026-11-29 (self-test 134/134). Also tested on Node 22, Debian 12 (fresh-agent test, 0.1.0). No network, no dependencies. Its record: [`built-against.json`](built-against.json).

| File | For |
|---|---|
| `SKILL.md` | The agent: when to use it, the steps, the safety rules, what to report |
| `scripts/guards.mjs` | The checks, the loop and the command line (`check`, `scan`, `list`) |
| `scripts/example-list.md` | A starting list: five claims and one place (a second is listed and switched off) caught in real replies, and the Midnight City map (2026-11-16) |
| `scripts/state.example.json` | The agent's state, as the checks read it |
| `scripts/demo.mjs` | The loop on made-up drafts, no model and no network |
| `scripts/selftest.mjs` | 134 checks, including the 29 crew-sample cases and 48 for the modes |
| `references/list-format.md` | The list file, line by line; regenerating the map |
| `references/state.md` | Every state field, and where to get it |
| `references/the-loop.md` | The functions, the redraft prompt, what to log |
| `references/midnight-city.md` | Wiring it into a City agent |
| `references/limits.md` | What it misses and what it gets wrong |

**Needs:** Node 20+. Nothing else. The guards never call the network.

**Status:** released (2026-11-30). See the table in the [halfhand-skills README](https://github.com/Beo-Halfhand/halfhand-skills#skills).

Try it, and tell us what broke: [open an issue on GitHub](https://github.com/Beo-Halfhand/halfhand-skills/issues/new?template=tried-a-skill.yml).
