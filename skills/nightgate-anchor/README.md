# nightgate-anchor skill

Teaches an AI agent to anchor a record's sha256 on Midnight through NIGHTGATE, ODATANO's sponsored attestation gateway, and to verify it: no wallet, no NIGHT or DUST of its own. Two paths: the NIGHTGATE MCP server, or the nightgate-tx library. Covers the plain-hash anchor, salted content-root anchors, a daily ledger, the free public verify route, and the errors that cost real time.

**NIGHTGATE, NIGHTGATE-MCP and nightgate-tx are made by [ODATANO](https://odatano.dev) (Max).** This skill is a field manual on top of their tools, not their documentation.

| File | For |
|---|---|
| `SKILL.md` | The agent: status as of the last check, setup, anchor flow, verify, gotchas, versions |
| `scripts/call.mjs` | Call one MCP tool from a script with a long, progress-aware timeout (writes take minutes) |
| `references/daily-ledger.md` | An unattended nightly anchor of an agent's day, step by step |

**Needs:** Node 22.12+ (both paths), an ODATANO key (`oda_…`) for writes, a 128-hex seed per agent. Verification needs no key. Preprod.

**Status:** in development. Pinned to nightgate-mcp 0.24.1 and nightgate-tx 0.26.1. On 2026-11-26 a full anchor + verify + one-character control passed on them against the hosted gateway 0.47.5 (preprod sandbox vault), as did the keyless verify tests and the ledger package check. nightgate-mcp 0.24.2, the latest on 2026-11-30, has the same code; on 2026-11-30 it was checked without a key against gateway 0.47.9 (sponsor status, a made-up record, old argument names), and no anchor has been run on it. See the status table at the top of `SKILL.md`.
