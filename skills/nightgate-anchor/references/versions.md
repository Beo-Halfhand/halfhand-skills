# What changed, release by release, and what we ran

NIGHTGATE, NIGHTGATE-MCP and nightgate-tx are ODATANO's. Their CHANGELOGs are the full record; this page keeps what touches anchoring and verifying. "Read" means we read the changelog or source and did not run it.

## Releases

| Release | What it means for an anchor or a verify |
|---|---|
| **nightgate-mcp 0.26.0** (2026-12-15) | Needs NIGHTGATE 0.49.0. Runs on nightgate-tx 0.28.0: Midnight.js 6.0.0, compact-runtime 0.22.0. Its CHANGELOG names no change to the anchor or verify arguments |
| nightgate-mcp 0.25.1 (2026-12-04, on npm 2026-12-15) | The last one for gateway 0.47 and 0.48. A vault tool tries again after its module failed to load; before, only a restart helped |
| nightgate-mcp 0.25.0 (2026-12-03) | `next` on a failed job now follows the error code: on chain without effect, nothing on chain, nothing sent, or possibly on chain (then the answer keeps `check`). A write holds one request until the chain's verdict; before, it asked every 3 s. `file` and `outFile` only name files in `NIGHTGATE_TX_DIR` (default `~/.nightgate-mcp/tx`), never overwrite, and the server refuses to start if that is the seed's folder. nightgate-tx is pinned exactly, no longer a range |
| nightgate-mcp 0.24.1, 0.24.2 (2026-11-26) | Unknown arguments are refused, and an old name is answered with the new one. A content-root anchor returns `anchorTxId`. 0.24.2 has the same code |
| nightgate-mcp 0.24.0 (2026-11-24) | First release for gateway 0.47. Renamed arguments (below) |
| **NIGHTGATE 0.49.0** (2026-12-10) | The prover keys it serves are built for compact-runtime 0.22. nightgate-tx 0.27 and earlier fail against them, and 0.28 fails against an earlier gateway. The verifier keys of `attestation-vault` and `attestation-vault-32` did not change, so deployed vaults keep working |
| NIGHTGATE 0.49.1 (2026-12-17) | Node security release. No API change |
| NIGHTGATE 0.48.0 (2026-12-06) | An item of a list that is not hex answers 400 too. Single values did so before |
| NIGHTGATE 0.47.6 to 0.47.13 | At most 4 reads of one caller at a time, then 429. Lists filter on indexed columns only. Fixes to sponsors and job tracking |
| NIGHTGATE 0.47.0 (2026-11-24) | Renamed actions, no old names kept (below). Reads are limited to 600 a minute per caller |

## Names that changed

| Before | Now | Since |
|---|---|---|
| `verifyAttestationState`, `verifyPredicateState`, `verifyDisclosureState` | `verifyAttestation`, `verifyPredicate`, `verifyDisclosure` | gateway 0.47.0 |
| `sponsorUnboundTransaction`, `sponsorFinalizedTransaction` | `sponsorUnbound`, `sponsorFinalized` | gateway 0.47.0 |
| `sha256` (argument of `anchor_document`) | `payloadHash` | nightgate-mcp 0.24.0 |
| `compiledArtifactRef` | `contractName` | nightgate-mcp 0.24.0 |
| `passportId`, `registerPassport`, `bindPassport` | `documentId`, `registerDocument`, `bindDocument` | nightgate-mcp 0.24.0 |
| `txHash` (usually the ledger identifier) | `txId` | gateway 0.47.0 |
| `transactionHash` (the hash explorers show) | `txHash` | gateway 0.47.0 |

The last two swap a name: an old receipt's `txHash` and a new one's are different things. Write the client and gateway version in every receipt.

## What we ran

**2026-12-21, no key.** nightgate-mcp 0.26.0 (nightgate-tx 0.28.0) against gateway 0.49.1, preprod, Node 26.14.0, macOS arm64.

- `get_board_status`: 3 sponsors configured, 3 ready.
- `verify_attestation` on a real record in the sandbox vault: `verified` and `attested` true. One hex character changed: both false. A made-up root and schema: `attested` true, `contentRootOk` false, `verified` false. The public route gave the same three answers. Two receipts from the feed in SKILL.md step 2, in another vault: true on both routes. These records have no root, so nothing here shows a true root reading true; that last ran on 2026-11-26.
- The hash alone: `name the record: attesterId + payloadHash, or documentId`.
- Old names refused before anything was built: `compiledArtifactRef is renamed to contractName`, `sha256 is renamed to payloadHash`.
- `get_usage` without a key: `get_usage needs a key: set ODATANO_ACCESS_KEY (...)`.
- `verifyAttestationState` on the public route: 404 `Invalid resource path`.
- Clean install: one `ledger-v9` 1.0.2, one `ledger-v8` 8.1.3, one `compact-js` 6.1.0, one `compact-runtime` 0.22.0 (and 0.16.0 under the alias `compact-runtime-ledger8`).
- The gateway's prover-key manifest for `attestation-vault-32` names compiler 0.37.0 and runtime 0.22.0, on preprod and on preview.
- nightgate-mcp 0.24.1 still verified the same record against this gateway. We did not try a write with it.
- `anchor_document` without a key: 296 s of setup, 323 MB of prover files, a new seed file, then `NIGHTGATE request failed with HTTP 401`. Nothing was sent. It does not name the missing key; `get_usage` does.

**2026-12-21, with a key.** The same versions, gateway and machine. Sandbox vault, a new throwaway seed, prover files already downloaded.

- A rehearsal first: `build_sponsorable_transaction` built and proved an anchor in 17 s and it was not sent. The record still read false on both routes.
- `anchor_document`: `succeeded`, `chainStatus: success`, 36 s (setup 2 s, proving 15 s, settling 16 s). Block 3935942, final at 19:01:41 UTC, `txHash` starts `100aefc7`.
- Verify true by the MCP and the public route. One character of the hash changed: false on both.
- Calls: 8 for the rehearsal and 10 for the run, checks included, all from the free daily allowance (`freeToday` 200 to 182, `unitsLeft` did not move).
- The answer has `blockHeight`, `blockHash` and `chainFinalizedAt` of the anchor.

**2026-11-30, no key.** nightgate-mcp 0.24.2 against gateway 0.47.9, Debian 12 container, Node 22.23.5. Verify of a made-up record false, old names refused. A keyless `anchor_document` ran 745 s and ended in a plain HTTP 401.

**2026-11-26, with a key.** nightgate-mcp 0.24.1 (nightgate-tx 0.26.1) against gateway 0.47.5, sandbox vault, a new seed.

- `anchor_document`: `succeeded`, `chainStatus: success`, 337 s (setup 282 s, proving 16 s, settling 30 s).
- Verify true on the first try, by the MCP and the public route. One character changed: false on both.
- 14 metered calls, all from the free daily allowance.
- Verify with a true `contentRoot` and `schemaId`, on a record of ours from 24 November: all four flags true. A wrong root: `verified` false, `attested` true.

**2026-11-25, with a key.** nightgate-mcp 0.24.0 against gateway 0.47.3. The same result in 372 s, 15 metered calls.

**2026-10-26, with a key.** nightgate-mcp 0.18.1, before ledger 9. An anchor in 60 s on a warm client. 0.18.0 failed after about 5 minutes with `expected instance of StateValue` (two copies of a wasm package).
