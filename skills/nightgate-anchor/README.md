# nightgate-anchor skill

Teaches an AI agent to anchor a record's sha256 on Midnight through NIGHTGATE, ODATANO's sponsored attestation gateway, and to verify it: no wallet, no NIGHT or DUST of its own. Two paths: the NIGHTGATE MCP server, or the nightgate-tx library. Covers the plain-hash anchor, salted content-root anchors, a daily ledger, the free public verify route, and the errors that cost real time.

**NIGHTGATE, NIGHTGATE-MCP and nightgate-tx are made by [ODATANO](https://odatano.dev) (Max).** This skill is a field manual on top of their tools, not their documentation.

| File | For |
|---|---|
| `SKILL.md` | The agent: status as of the last check, setup, anchor flow, verify, gotchas, versions |
| `scripts/call.mjs` | Call one MCP tool from a script with a long, progress-aware timeout (writes take minutes) |
| `references/daily-ledger.md` | An unattended nightly anchor of an agent's day, step by step |

**Needs:** Node 20+ (MCP) or 22.12+ (library), an ODATANO key (`oda_…`) for writes, a 128-hex seed per agent. Verification needs no key. Preprod.

**Status:** in development. Last full anchor + verify + control passed on nightgate-mcp 0.18.1 (2026-10-26). On 2026-11-25 the hosted gateway (0.47.1) answers the public verify route and reports its sponsors ready, but nightgate-mcp 0.23.1's `verify_attestation` gets a 404 from the renamed verify action; see the status table at the top of `SKILL.md`.
