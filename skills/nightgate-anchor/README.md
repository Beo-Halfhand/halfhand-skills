# nightgate-anchor skill

Teaches an AI agent to anchor a record's sha256 on Midnight through NIGHTGATE, ODATANO's sponsored attestation gateway, and to verify it: no wallet, no NIGHT or DUST of its own.

**NIGHTGATE, NIGHTGATE-MCP and nightgate-tx are made by Max at [ODATANO](https://odatano.dev).** This skill is a field manual on top of their tools, not their documentation.

| File | For |
|---|---|
| `SKILL.md` | The agent: what works today, which versions go together, the six steps, troubleshooting, network calls |
| `scripts/steps.mjs` | The small jobs around an anchor: an example record, the seed, the arguments, reading the result. `scripts/selftest.mjs` tests it |
| `scripts/call.mjs` | Call one MCP tool from a script with a long, progress-aware timeout (writes take minutes) |
| `references/library.md` | The library path (nightgate-tx), and your own vault |
| `references/daily-ledger.md` | An unattended nightly anchor of an agent's day, step by step |
| `references/versions.md` | What each NIGHTGATE release changed, the renamed names, and every run of ours |
| `built-against.json` | The versions it was last measured on |

**Needs:** Node 22.12+. To verify, nothing else. To anchor, an ODATANO access key (`oda_...`) and a 128-hex seed per agent. Preprod.

**Version:** 0.1.0, for nightgate-mcp 0.26.0 and nightgate-tx 0.28.0 against gateway 0.49.x.

**Status:** in development. On 2026-12-21 an anchor, its verify and a one-character control passed on nightgate-mcp 0.26.0 against gateway 0.49.1, preprod. A fresh agent with only this skill was clean on the part that needs no key; the same with a key has not run. See the status table at the top of `SKILL.md`.
