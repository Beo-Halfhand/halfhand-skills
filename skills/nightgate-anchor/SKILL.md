---
name: nightgate-anchor
license: Apache-2.0
description: Anchor and verify records on Midnight with NIGHTGATE, ODATANO's sponsored attestation gateway, so an AI agent gets tamper-proof, timestamped receipts with no wallet and no NIGHT or DUST of its own. Use when an agent needs to prove what it did, said or predicted; for anchor_document, attest, anchorContentRoot, salted document trees, daily ledgers, verify_attestation / verifyAttestation, sponsored (fee-paid) Midnight transactions, or NIGHTGATE, nightgate-mcp and nightgate-tx setup and errors ("Invalid resource path", 404 on verify, SPONSOR_DUST_UNAVAILABLE, CHAIN_EXECUTION_FAILED, expected instance of).
---

# nightgate-anchor: receipts for agents on Midnight

Write a fingerprint (sha256) of any record into a vault contract on Midnight, then let anyone check it. The record stays with you; only the hash goes on chain. NIGHTGATE's sponsor pays the fee, so the agent holds no NIGHT and no DUST.

**NIGHTGATE, NIGHTGATE-MCP and nightgate-tx are made by [ODATANO](https://odatano.dev) (Max).** This skill is a field manual on top of their tools, by Beo Halfhand. It is not ODATANO's documentation; where the two disagree, theirs wins.

## Status, 2026-11-25 (read this first)

NIGHTGATE is on 0.x versions and changes fast. The hosted gateway moved to **0.47.x on 2026-11-24/25**, and that release renamed actions with no old names kept.

| | Today | Checked how |
|---|---|---|
| **Verify a record, public route** (`/odata/v4/midnight-verify/verifyAttestation`) | **Works, no key needed** | 2026-11-25, preprod, plain HTTP GET; a made-up hash answers `verified: false` |
| **Sponsor status** (MCP `get_board_status`) | **Ready**: 3 sponsors configured, 3 ready | 2026-11-25, nightgate-mcp 0.23.1, gateway 0.47.1, no key |
| **MCP `verify_attestation`** (nightgate-mcp 0.23.1) | **Broken against the hosted gateway**: 404 `Invalid resource path "NightgateVerifyService.verifyAttestationState"` | 2026-11-25, run |
| **MCP writes** (`anchor_document` and the rest, 0.23.1) | **Expected to fail at the sponsor step**: 0.23.1 calls `sponsorUnboundTransaction` and POSTs `getJobStatus`; gateway 0.47.0 renamed the first `sponsorUnbound` and answers 405 to a POST of the second | Read from both packages' source and NIGHTGATE's changelog. **A keyed anchor was not run on 2026-11-25** |
| **Library path** (nightgate-tx 0.25.x, ships with gateway 0.47) | Should match the gateway | Not run on 2026-11-25 |
| Last full anchor + verify + control that passed | nightgate-mcp **0.18.1**, 2026-10-26, against the gateway of that day | Run |

**What depends on the sponsor:** every write (anchor, content root, deploy). Before any write, check `get_board_status` → `sponsorsReady` > 0. With no ready sponsor a job ends `SPONSOR_DUST_UNAVAILABLE`. Reads and verification never depend on it.

**Until an MCP release that names NIGHTGATE 0.47 in its CHANGELOG:** verify through the public route (§6) or nightgate-tx ≥ 0.25 (§3), and treat MCP writes as untested. Check `npm view @odatano/nightgate-mcp version` and the package CHANGELOG ("Needs NIGHTGATE …" under each release) before you start.

**Not covered:** ZK predicates over hidden fields, disclosure grants, shielded swaps, token minting, `send_token`, `call_contract`. NIGHTGATE does all of these; see its tool list.

## 0. Pick a path

| | **A. MCP server** | **B. Library (`@odatano/nightgate-tx`)** |
|---|---|---|
| What | `@odatano/nightgate-mcp`: tools your agent calls | Your own Node scripts; ODATANO's AGENT_MS repo is a worked example |
| Chain reads | Through the ODATANO API: no indexer, no node | Through the API (`api` option), or your own indexer + node |
| Good for | Agents in Claude Code, Cursor, any MCP host | Unattended jobs on a timer (daily ledger), full control |
| Status | See the table above | See the table above |

Both build and prove **locally** with your seed; only the finished transaction goes to the sponsor. The sponsor never sees a key, witness or preimage.

## 1. What you need

- Node.js ≥ 20 (MCP) / ≥ 22.12 (nightgate-tx 0.25).
- An ODATANO access key (`oda_…`) from **api.odatano.dev**: Cardano wallet sign-in, a redeem code, or a paid pack. Needed for writes and `get_usage`. **Not** needed to verify (§6) or for `get_board_status`.
- A **seed**: 64 random bytes as **128 hex characters**. This is the agent's identity in the vault (its attester id is derived from it). Not "128-bit": 128 hex chars.

Make the seed without ever printing it:

```bash
node -e "const fs=require('fs');if(fs.existsSync('.env')&&/^NIGHTGATE_SEED_HEX=/m.test(fs.readFileSync('.env','utf8'))){console.error('.env already has a seed; not replacing it');process.exit(1)}fs.appendFileSync('.env','NIGHTGATE_SEED_HEX='+require('crypto').randomBytes(64).toString('hex')+'\n',{mode:0o600});fs.chmodSync('.env',0o600)"
```

It refuses if `.env` already holds a seed (a second line would silently change the agent's identity) and sets the file to mode 600 even if it existed before. Back it up offline. Lose it and the agent can never sign as itself in that vault again. Keep `.env` out of git.

## 2. Path A: MCP setup

```json
{
  "mcpServers": {
    "nightgate": {
      "command": "npx",
      "args": ["-y", "@odatano/nightgate-mcp@=0.23.1"],
      "env": { "ODATANO_ACCESS_KEY": "oda_..." }
    }
  }
}
```

Claude Code: `claude mcp add nightgate --env ODATANO_ACCESS_KEY=oda_... -- npx -y @odatano/nightgate-mcp@=0.23.1`

- **Pin the exact version** (`@=` is npm for "exactly this version"), and raise it on purpose. `npx -y …` without one reuses whatever it cached last. 0.23.1 is the newest on 2026-11-25 and needs NIGHTGATE 0.43.1; see the status table for what that means against a 0.47 gateway.
- **Seed:** without `NIGHTGATE_SEED_HEX` or `NIGHTGATE_SEED_FILE` the first write creates `~/.nightgate-mcp/seed`, mode 600. Every server for that machine user then shares one attester identity: give each agent its own seed.
- **Your own vault: always pass `contractAddress`.** The MCP does not read `NIGHTGATE_VAULT`; a write without `contractAddress` goes to the shared sandbox vault.
- **Default vault:** the network's shared sandbox vault (`attestation-vault-32`). **It changed with ledger 9** (nightgate-mcp 0.22.0); the current addresses are in NIGHTGATE-MCP `docs/tools.md`. `NIGHTGATE_SANDBOX_VAULT` overrides it. Mainnet has no sandbox vault.
- **Ledger 9 only.** A network before its ledger 9 fork stays on nightgate-mcp 0.21.0. A vault deployed before ledger 9 keeps its ledger 8 keys: `build_sponsorable_transaction` builds only on contracts deployed after the fork.
- **Keep the key and seed out of files you share.** `mcp.json` / `.mcp.json` with a real `oda_` key or seed must never be committed; `claude mcp add --env …` also leaves the key in your shell history and the client's config. A value in the server's `env` block overrides the shell's, so a leftover placeholder there hides a real key set in the shell.
- **Keys over http:** a key goes to plain `http` only on localhost or with `NIGHTGATE_ALLOW_PLAIN_HTTP=1`. Tool answers and errors mask `oda_`/`ngat_` keys and `token=`, `key=`, `apikey=`, `project_id=` (0.21.0+).

**Anchor flow (MCP, plain hash):**
1. `get_board_status`: free, no key. `sponsorsReady` must be > 0. (The first call after a cold start can time out with "The operation was aborted due to timeout"; repeat it.)
2. `get_usage`: free. `unitsLeft`, `validUntil`, units per call. Run before and after to measure cost.
3. `anchor_document({ sha256 })`: builds and proves locally, the sponsor pays, the tool waits for the block (`chainStatus: success`) and returns `txHash`, `timings` (`setupMs`, `proveMs`, `queueMs`, `sponsorMs`, `settleMs`) and a ready `check` block (the `verify_attestation` args). About a minute warm, several minutes on the very first run (prover keys download). Progress pings every 5 s name the stage (`proving, 45 s`). Cut off? **Repeat the same call in the same server process**: it picks up its job and answers `deduplicated: true`. A new server process (every `call.mjs` run, every client restart) remembers nothing unless you passed an `idempotencyKey`, so **always pass one** (gotcha 10).
4. Verify (§6), then the control (gotcha 5).

Field-level anchors: `prepare_document_proof` → `anchor_document` with `sha256: payloadHash`, `contentRoot`, `schemaId`.

**Calling writes from a script or a test:** use [`scripts/call.mjs`](scripts/call.mjs) (MCP SDK, long `timeout` + `resetTimeoutOnProgress`). The MCP Inspector CLI **cannot** run a write (gotcha 12).

```bash
npm i @modelcontextprotocol/sdk
node scripts/call.mjs mcp.json nightgate get_board_status '{}' 2
node scripts/call.mjs mcp.json nightgate get_usage '{}' 2
set -o pipefail   # keep call.mjs's exit code through tee
H=<64 hex>        # the record's sha256
node scripts/call.mjs mcp.json nightgate anchor_document "{\"sha256\":\"$H\",\"idempotencyKey\":\"$(date -u +%F)-${H:0:16}\"}" 15 | tee anchor.json
node scripts/call.mjs mcp.json nightgate verify_attestation "$(jq -c .check.args anchor.json)" 5
```

`call.mjs` passes the server only `PATH`, `HOME`, the npm/Node basics and variables named `ODATANO_*` or `NIGHTGATE_*` from your shell, then the `env` block from `mcp.json` on top. So the key can live in your shell instead of the file, and no other secret in your shell reaches the server. Run `npm i` in the folder that holds `call.mjs` (imports resolve from the script's folder). A rerun after `pending` or a timeout must reuse the same `idempotencyKey`.

**Cost (measured 2026-10-26, 0.18.1; not re-measured since):** one `anchor_document` ≈ 3 units (the sponsor call 1, plus job-status reads). Verify and `get_usage` were 0. A free 300-unit key ≈ 100 anchors. Gateway 0.47 adds a read rate limit (600 a minute per caller). Measure your own with `get_usage` before and after.

## 3. Path B: library setup

```bash
npm i @odatano/nightgate-tx@=0.25.1      # Node >= 22.12; ships with gateway 0.47.1 (0.25.2, with 0.47.2, was not on npm yet on 2026-11-25)
```

The README's "Build locally, let a sponsor pay" example (`createTxBuilder` → `prepareAttest` → `builder.buildSponsorable` → `connect(api).sponsorUnbound`) is the shortest anchor; `example/anchor.mjs` in the package is the runnable one. Point `api.baseUrl` at `https://api.preprod.odatano.dev` for preprod.

- **One copy of each Midnight runtime package.** nightgate-tx 0.25 pins midnight-js 5.0.1, compact-js 3.0.2, compact-runtime 0.21.0 and ledger-v9 1.0.2 and says to check that `npm ls @midnightntwrk/ledger-v9` shows one copy (gotcha 13). Mind the `@midnight-ntwrk` / `@midnightntwrk` scope split if you add Midnight packages of your own.
- **Own indexer and node (optional).** There is no default node URL any more: per NIGHTGATE-MCP's docs Midnight retired its hosted preprod and mainnet node hosts. Use a provider or your own, or read through the API.
- **AGENT_MS** (github.com/maxalexweber1/AGENT_MS) is ODATANO's agent built on this library, with a vault deploy script. On 2026-11-25 its `package.json` asks for nightgate-tx `^0.22.1`, which still uses the pre-0.47 action names. Raise it to 0.25.x before running it against the hosted gateway.

`.env` names a library job typically uses (values stay private): `NIGHTGATE_TOKEN` (the `oda_` key), `NIGHTGATE_SEED_HEX`, `NIGHTGATE_BASE_URL`, `NIGHTGATE_NETWORK`, `NIGHTGATE_VAULT_ARTIFACT=attestation-vault-32`, `NIGHTGATE_VAULT` (your vault, §5), and only with your own chain access `NIGHTGATE_INDEXER_HTTP_URL`, `NIGHTGATE_INDEXER_WS_URL`, `NIGHTGATE_NODE_URL`.

**Free check first.** Verify a made-up 64-hex hash (§6): a clean `verified: false` proves the gateway URL and route. It does **not** prove the vault address: a made-up `contractAddress` also answers `verified: false`. Check the vault address separately (copy it from the docs or your deploy result, and read its state once through the API) before the first write.

## 4. Two kinds of anchor

- **`attest(payloadHash, metadataHash)`**: the whole record → one sha256. Use for a note, a report, a sealed prediction to reveal later. Canonicalize first (stable key order), or the same record hashes differently tomorrow.
- **`anchorContentRoot(payloadHash, contentRoot, schemaId)`**: `prepareDocumentProof` puts every field in a **salted Merkle tree**; the root goes on chain. Later you can prove one field without showing the others. Order: `attest` first, wait until visible (gotcha 1), then `anchorContentRoot`. (The MCP's `anchor_document` with a `contentRoot` does both.)

**Salts are private.** They are what let you open a single field later. Store them with the record, mode 600, never on chain, never in a repo. Lose them and you can only prove the whole record. **Field order is the tree:** fix the field list once and never reorder it.

## 5. Own vault vs the shared sandbox

Start on the sandbox vault to prove the round trip. An agent's **own** vault is one sponsored deploy (AGENT_MS has a deploy script).
- Add a dry run that builds and proves the deploy and stops before the sponsor call. The first run downloads proving files and can take several minutes; later runs take seconds.
- Guard against a second deploy: write the result to a file and refuse if it says live.
- Library path: put the address in `.env` as `NIGHTGATE_VAULT` and refuse to anchor if it's unset, so nothing lands in the shared vault by accident. MCP path: the server ignores `NIGHTGATE_VAULT`; pass `contractAddress` on every call.
- A contract is auto-sponsorable only for the key that deployed it (gotcha 16).

## 6. Verify

**Public route, no key, free** (gateway 0.47+):

```bash
B=https://api.preprod.odatano.dev/odata/v4/midnight-verify
curl -s "$B/verifyAttestation(contractAddress='<vault>',attesterId='<64 hex>',payloadHash='<64 hex>')"
# optional: ,contentRoot='<64 hex>',schemaId='<64 hex>',contractName='attestation-vault-32'
```

Answer: `verified`, `attested`, `contentRootOk`, `schemaOk`, `bindingRegistered`, `recordKey`, `blockHeight`. Also served: `verifyPredicate`, `verifyDisclosure`. Library: `connect({ baseUrl, servicePath: '/odata/v4/midnight-verify' }).verifyAttestation({...})` (nightgate-tx ≥ 0.25). MCP: `verify_attestation`, once a release matches the gateway.

Where the attester id comes from: the anchor's answer (`attesterId`), or `get_attester_identity` / `deriveIdentity({ seedHex })` for your own seed.

## 7. Gotchas

1. **Wait for visibility before the next build.** Building on stale chain state gets the tx refused, and a refused tx can still cost the sponsor. MCP: `failed` + `CHAIN_EXECUTION_FAILED` = on chain but not applied → **run the tool again** (it rebuilds on the new state); never resubmit the same bytes.
2. **A sponsor timeout is not a verdict.** Keep reading the job (`getJobStatus`) or the chain before deciding it failed.
3. **Verify needs no key now.** The public verify route answered without a key on 2026-11-25 (it answered 401 without one in October). Writes and `get_usage` still need the key.
4. **Verify only checks the root if you pass it.** Without `contentRoot` + `schemaId`, `contentRootOk`/`schemaOk` read **false** and the anchor looks failed. It isn't. Pass them; then test with a wrong root → `contentRootOk: false`.
5. **Run a control.** After a real anchor verifies, change one hex char of the hash and verify again: it must say `attested: false`. A verifier you've never seen say "no" isn't tested.
6. **Two ids for one tx, and their names changed.** Gateway 0.47.0: `txId` is the ledger identifier, `txHash` the hash explorers show; `transactionHash` is gone. Before 0.47 (and in nightgate-mcp ≤ 0.23.1 answers): `txHash` was usually the identifier and `transactionHash` the explorer hash. Record which client and gateway version wrote a receipt.
7. **Renamed actions (gateway 0.47.0, 2026-11-24), no old names kept.** `verifyAttestationState` → `verifyAttestation`, `verifyPredicateState` → `verifyPredicate`, `verifyDisclosureState` → `verifyDisclosure`, `sponsorUnboundTransaction` → `sponsorUnbound`, `sponsorFinalizedTransaction` → `sponsorFinalized`; `getJobStatus` is GET only (a POST answers 405). An older client gets `404 Invalid resource path "…"`. Fix: a client built for the gateway you call (nightgate-tx 0.25 for 0.47). `get_board_status` names the gateway version.
8. **Stale defaults.** Old code and docs carry `api.nightgate.dev`, the public `indexer.preprod.midnight.network`, a hosted Midnight preprod RPC, and the pre-ledger-9 sandbox vault. Use `api.preprod.odatano.dev`, the sandbox address from the current docs, and your own chain access or the API.
9. **One anchor per record per day.** For scheduled ledgers keep a receipts file and refuse a second run for the same date. A retry loop that double-anchors spends budget for nothing.
10. **Dedupe without a key lasts one server process.** Within one MCP process, the same arguments within an hour return the earlier job with `deduplicated: true` and send nothing; that memory is in-process only, and without an `idempotencyKey` the server gets a random key. A retry from a new process (a new `call.mjs` run, a restarted client) builds and pays for a **second anchor**. Pass an `idempotencyKey` built from the date and the payload hash on every write, and reuse it on the retry; with it, the gateway answers which job already holds the key, also after a restart. A deliberate second, separate anchor needs a new key.
11. **Logs leak.** Indexer URLs can carry a provider key (`project_id=`). Mask keys in every log line before it reaches a terminal, a screenshot or a repo.
12. **The MCP Inspector CLI times out every write at 60 s.** It ignores progress, so the 5 s pings never reset its timer. Reads work in it; writes need a real client (`scripts/call.mjs`). "Request timed out after 1m00s" there is not a server failure.
13. **`expected instance of …` = two copies of a Midnight wasm package** in the install (`instanceof` fails across copies). Hit in nightgate-mcp 0.18.0, fixed in 0.18.1. Check with `npm ls` that each runtime package (today `@midnightntwrk/ledger-v9`) appears once. Same rule for your own projects.
14. **No key = clear message.** Without `ODATANO_ACCESS_KEY` the MCP still starts, lists its tools and runs the keyless reads, then tells you where to get a key.
15. **`contentRootOk`/`schemaOk` false on a plain sha256 anchor is normal:** there is no root or schema to check. Only `verified`/`attested` matter there.
16. **Keys start strict.** A contract is auto-sponsorable only for the key that deployed it. Deploy on one key, switch to another, and the sponsor refuses (observed October 2026 on the hosted gateway; the wording is not in the published client source): `refusing to sponsor: contract <id> is not in the allow-list`. Ask the gateway maintainer to add the contract for the new key before switching.
17. **Idempotency keys must change when the payload changes.** A key built only from the date is fine for one run a day, but a same-day retry with new data is rejected: `Idempotency key '…' was already used with a different request payload`. Build it from the date plus the payload hash (e.g. its first 16 hex chars). The MCP adds a suffix naming the call (`<key>:<12 hex>`) and rebuilds a chain-refused job as `<key>:retry-<n>`.
18. **Errors fixed in nightgate-mcp 0.23.1** (stay on it or later): `Unable to deserialize ContractState` after a map write on a contract; a sponsored call over the time to dismiss (`1010/231`).
19. **No ready sponsor.** `get_board_status` → `sponsorsReady: 0` means a write would wait or fail now; a job then ends `SPONSOR_DUST_UNAVAILABLE`. Check before a burst, not after.

## 8. Daily ledger pattern (unattended)

[`references/daily-ledger.md`](references/daily-ledger.md): lock → skip if today's receipt says ok → build the day's record → `prepareDocumentProof` → skip the attest if the hash is already on chain → `attest` (with an `idempotencyKey`) → wait visible → `anchorContentRoot` → verify **with** root + schema → append a receipt. One run per date, on a timer (launchd, cron, systemd), not restarted on failure. Measured on preprod in October (before ledger 9 and gateway 0.47): attest built and proved in-process in ~20 s and landed ~45 s after build start; the content root ~40 s; a 6 s indexer wait between. No proof server needed.

## 9. Versions this was checked against

**2026-11-25, preprod (clean folder, throwaway seed):**
- nightgate-mcp **0.23.1** (nightgate-tx 0.24.x underneath) against gateway **0.47.1**: `get_board_status` OK on the second call (first: timeout at ~30 s); `verify_attestation` on a made-up hash → 404 `verifyAttestationState` (gotcha 7). `get_usage`, `anchor_document` and the control: **not run** (no key in the test).
- Public verify route, no key: `verifyAttestation` on a made-up hash → `verified: false`, `attested: false`; `verifyAttestationState` → 404.

**2026-10-26, preprod, sandbox vault (pre-ledger-9):**
- nightgate-mcp **0.18.1**: `get_usage` OK; `anchor_document` via `scripts/call.mjs` → succeeded in 60 s (build 23 s, warm), txHash + `check`; `verify_attestation` → verified/attested true; one hex char changed → false. A real daily anchor with contentRoot + schemaId → all four flags true; one char changed → all false.
- 0.18.0: anchor failed after ~4.7 min proving (gotcha 13). 0.17.x: `get_grant_usage` 403 (replaced by `get_usage`).
- Library path: nightgate-tx 0.14.2 run on preprod (deploy, anchors, nightly ledger). Not re-run on 0.25.

## References

- NIGHTGATE (ODATANO): github.com/ODATANO/NIGHTGATE (CHANGELOG, docs) · NIGHTGATE-MCP: github.com/ODATANO/NIGHTGATE-MCP (`docs/tools.md`, `docs/configuration.md`, CHANGELOG)
- ODATANO's agent: github.com/maxalexweber1/AGENT_MS
- Keys: api.odatano.dev
- [`references/daily-ledger.md`](references/daily-ledger.md): the scheduled pattern step by step
- [`scripts/call.mjs`](scripts/call.mjs): call any MCP tool from a script with a long, progress-aware timeout

**Network calls this skill asks an agent to make:** api.preprod.odatano.dev (reads, verify, and, with a key, sponsored writes), the npm registry (`npx`, `npm i`), and, on the library path, any indexer or node you configure. No telemetry.
