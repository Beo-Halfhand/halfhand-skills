# agent-owner-controls skill

Teaches an AI agent to give an agent's owner four controls through plain files: **pause-with-expiry** (take the agent, it hands off and takes itself back at the end time), **ask-the-owner** (draft, answer, a default on silence, a gate before anything is said), **handback-memory** ("while you were away" notes read back into prompts) and **owner-limits** (one policy file checked before every action, STOP, shadow mode, a rogue test).

## Quick start (5 minutes)

From this folder:

```sh
node scripts/selftest.mjs     # selftest: 121 ok, 0 failed (needs ../fleet-dashboard and ../city-driver-starter next to this folder)
node scripts/limits.selftest.mjs   # limits.selftest: 105 ok, 0 failed (about half a minute: tries to get past the spending limit)
node scripts/demo.mjs         # one made-up agent and owner, all four controls, about 10 seconds
mkdir -p ~/agents/scout && chmod 700 ~/agents/scout && cp scripts/policy.example.json ~/agents/scout/policy.json
node scripts/controls.mjs doctor ~/agents/scout   # FAIL and exit 1 at first, on purpose: see below
```

The policy starts in shadow mode: it logs what it would refuse and refuses nothing, so `doctor`'s rogue test gets through and it says FAIL until you set `"mode": "on"`. Steps 3 and on in SKILL.md wire it into your agent. To clean up after trying it: `rm -r ~/agents/scout`.

**Runs on:** Node 26.15.1, macOS arm64, measured 2026-12-23 (self-test 121/121, spending limit 105/105). Also tested on Node 22, Debian 12 (fresh-agent test). Its record: [`built-against.json`](built-against.json).

| File | For |
|---|---|
| `SKILL.md` | The agent: what each control does, the steps, the rules that make it hold, what to report |
| `scripts/lib/pause.mjs` | PAUSE / RELEASED: `watchPause` (driver), `hold` and `stillMine` (caller), `readPause`, `isPaused` |
| `scripts/lib/asks.mjs` | The agent's side of fleet-dashboard's asks inbox: `openAsk`, `resolveAsk`, `approvalFrom`, `closeAsk` |
| `scripts/lib/gate.mjs` | The check every outgoing line passes, the owner's words included |
| `scripts/lib/handback.mjs` | `fileHandback`, `ingestHandbacks` (with the honest placeholder), `recentSelf`, `promptBlock` |
| `scripts/lib/limits.mjs` | `createLimits(dir)`: `check` (counts the spend, then says yes), `record`, `giveBack`, `look`, `unfreeze`, `status` |
| `scripts/lib/count.mjs` | The count itself: right with several programs at once, or one killed halfway |
| `scripts/lib/files.mjs` | Atomic, owner-only file writes; JSON lines |
| `scripts/controls.mjs` | The owner's command line: `pause`, `stop`, `start`, `unfreeze`, `status`, `asks`, `answer`, `handback`, `rogue`, `doctor`. For programs in another language: `spend`, `record`, `giveback` |
| `scripts/demo.mjs` | One made-up agent and owner, all four controls, about 10 seconds |
| `scripts/selftest.mjs` | 121 checks, including each forced refusal, log rolling and the shared formats against fleet-dashboard (asks, and its page ignoring an expired PAUSE) and city-driver-starter |
| `scripts/limits.selftest.mjs` | 105 checks that try to get past the limit: programs at the same moment, killed or asleep at every step, a slow disk, a broken count, a wrong clock |
| `scripts/policy.example.json` | A policy to copy (starts in shadow mode) |
| `references/protocol.md` | Every file, its one writer, its format; the order of a takeover |
| `references/pause.md` | Pause with expiry, both sides, and the lessons behind each rule |
| `references/asks.md` | The added ask fields, defaults per kind, the gate, honesty rules, approvals |
| `references/handback.md` | Filing and reading notes, the placeholder, "recent self" |
| `references/limits.md` | Every policy field, lessons, the rogue test, enforcing outside the agent |

**Needs:** Node 20+, and the [fleet-dashboard](../fleet-dashboard/) skill folder next to this one (and [city-driver-starter](../city-driver-starter/) too, for the self-test) (the asks format and the masker are imported from it, not copied). No dependencies, no network.

**Status:** released (2026-11-30). See the table in the [halfhand-skills README](https://github.com/Beo-Halfhand/halfhand-skills#skills).

Try it, and tell us what broke: [open an issue on GitHub](https://github.com/Beo-Halfhand/halfhand-skills/issues/new?template=tried-a-skill.yml).
