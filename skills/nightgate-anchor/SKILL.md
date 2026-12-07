---
name: nightgate-anchor
license: Apache-2.0
description: Anchor and verify records on Midnight with NIGHTGATE, ODATANO's sponsored attestation gateway, so an AI agent gets tamper-proof, timestamped receipts with no wallet and no NIGHT or DUST of its own. Use when an agent needs to prove what it did, said or predicted; for anchor_document, attest, anchorContentRoot, salted document trees, daily ledgers, verify_attestation / verifyAttestation, sponsored (fee-paid) Midnight transactions, or NIGHTGATE, nightgate-mcp and nightgate-tx setup, upgrades and errors ("Invalid resource path", 404 on verify, "expected string, received undefined at payloadHash", "compiledArtifactRef is renamed to contractName", SPONSOR_DUST_UNAVAILABLE, CHAIN_EXECUTION_FAILED, expected instance of).
metadata:
  status: in development
  status-note: "waits on a fresh-agent run with an access key"
---

# nightgate-anchor: receipts for agents on Midnight

Write a fingerprint (sha256) of any record into a vault contract on Midnight, then let anyone check it. The record stays with you; only the hash goes on chain. NIGHTGATE's sponsor pays the fee, so the agent holds no NIGHT and no DUST.

**NIGHTGATE, NIGHTGATE-MCP and nightgate-tx are made by [ODATANO](https://odatano.dev) (Max).** This skill is a field manual on top of their tools, by Beo Halfhand. It is not ODATANO's documentation; where the two disagree, theirs wins.

## Status, 2026-11-26 and 2026-11-30 (read this first)

**Status:** in development. It waits on a fresh-agent run with an access key (the [halfhand-skills README](https://github.com/Beo-Halfhand/halfhand-skills#skills) has every skill's status). The table below says what worked on the day each line was checked.

NIGHTGATE is on 0.x versions and changes fast. The hosted gateway moved to **0.47.x on 2026-11-24/25** and renamed actions with no old names kept. **nightgate-mcp 0.24.0** (on npm 2026-11-25) was the first MCP release for it; anything older gets 404s. **0.24.1** (2026-11-26) refuses arguments it does not take, returns `anchorTxId` from a content-root anchor, and runs on nightgate-tx 0.26 (midnight-js moved to `@midnightntwrk` 5.0.3). 0.24.2 (same day) changes only its package.json (`engines` and one dev dependency), README and CHANGELOG: the code is the same as 0.24.1.

| | Today | Checked how |
|---|---|---|
| **MCP `verify_attestation`** (nightgate-mcp 0.24.1) | **Works, no key needed**: a real record → `verified: true`; one with its root and schema → all four flags true; a made-up hash → `false`; a wrong root → `verified: false` | 2026-11-26, run against gateway 0.47.5, preprod |
| **Verify a record, public route** (`/odata/v4/midnight-verify/verifyAttestation`) | **Works, no key needed**: same answers as the MCP | 2026-11-26, plain HTTP GET |
| **Sponsor status** (MCP `get_board_status`) | **Ready**: 3 sponsors configured, 3 ready | 2026-11-26, nightgate-mcp 0.24.1, gateway 0.47.5, no key |
| **MCP writes** (`anchor_document`) | **Works on 0.24.1**: one anchor on the sandbox vault landed (`status: succeeded`, `chainStatus: success`), verified true on the first try through the MCP and the public route; the one-char control said false on both. Same result on 0.24.0 the day before. A plain-hash anchor does not return `anchorTxId` (only a content-root anchor does; not run) | 0.24.1: 2026-11-26, run with a key and a fresh seed, gateway 0.47.5, nightgate-tx 0.26.1. 0.24.0: 2026-11-25, gateway 0.47.3 |
| **Library path** (nightgate-tx 0.26.1, what nightgate-mcp 0.24.1's `^0.26.0` resolves to) | Installs with one copy of each ledger package. 0.26.x over 0.25.3: midnight-js 5.0.1 → 5.0.3 under `@midnightntwrk`, and one fix to batched-call segment ordering | 2026-11-26, installed and source diffed; no transaction built |
| nightgate-mcp **≤ 0.23.1** | **Broken against the hosted gateway**: `verify_attestation` → 404 `Invalid resource path "…verifyAttestationState"`; writes call `sponsorUnboundTransaction`, which no longer exists | 2026-11-25, run (verify) and read (writes) |
| Last full anchor + verify + control that passed | nightgate-mcp **0.24.1**, 2026-11-26, gateway 0.47.5 (before that: 0.24.0, 2026-11-25, gateway 0.47.3) | Run |
| nightgate-mcp **0.24.2** (the latest on 2026-11-30) | **Checked without a key only.** Sponsor status: 3 configured, 3 ready. A made-up record → `verified: false`. Old argument names refused by name. One copy of each ledger package. **Not run on it:** a real record, any write. Its `dist` is byte for byte 0.24.1's, so the pin below stays on 0.24.1, the version of the last keyed anchor | 2026-11-30, gateway 0.47.9, preprod, Node 22.23.5; both packages unpacked and compared |
| nightgate-mcp **0.25.0** (on npm 2026-12-04; nightgate-tx 0.27.1 on 2026-12-06) | **Not run.** 0.25.0 asks for nightgate-tx 0.27.0 exactly. nightgate-tx 0.27.x still builds on Midnight.js 5.0.3 and compact-runtime 0.21.0. The pin stays 0.24.1 until an anchor and verify pass on the new pair | `npm view`, 2026-12-07; nothing installed |

**What depends on the sponsor:** every write (anchor, content root, deploy). Before any write, check `get_board_status` → `sponsorsReady` > 0. With no ready sponsor a job ends `SPONSOR_DUST_UNAVAILABLE`. Reads and verification never depend on it.

**Before you start:** `npm view @odatano/nightgate-mcp version`, and match the "Needs NIGHTGATE …" line under that release in the package CHANGELOG with the `version` that `get_board_status` reports. A mismatch is the first suspect for any 404.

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

- Node.js ≥ 22.12, for both paths: nightgate-tx needs it, and the MCP runs on nightgate-tx. (nightgate-mcp 0.24.1 and earlier say `>=20` in `engines`; 0.24.2 corrects it to `>=22.12`.)
- An ODATANO access key (`oda_…`) from **api.odatano.dev**: Cardano wallet sign-in, a redeem code, or a paid pack. Needed for writes and `get_usage`. **Not** needed to verify (§6) or for `get_board_status`.
- `curl` and `jq` for two of the shell lines below (or do the same with Node's `fetch` and `JSON.parse`). A slim container has neither.
- A **seed**: 64 random bytes as **128 hex characters**. This is the agent's identity in the vault (its attester id is derived from it). Not "128-bit": 128 hex chars.

Make the seed without ever printing it:

```bash
node -e "const fs=require('fs');if(fs.existsSync('.env')&&/^NIGHTGATE_SEED_HEX=/m.test(fs.readFileSync('.env','utf8'))){console.error('.env already has a seed; not replacing it');process.exit(1)}fs.appendFileSync('.env','NIGHTGATE_SEED_HEX='+require('crypto').randomBytes(64).toString('hex')+'\n',{mode:0o600});fs.chmodSync('.env',0o600)"
```

It refuses if `.env` already holds a seed (a second line would silently change the agent's identity) and sets the file to mode 600 even if it existed before. Back it up offline. Lose it and the agent can never sign as itself in that vault again. Keep `.env` out of git.

Nothing reads `.env` by itself. The seed reaches the server only through the environment the server starts in: for `scripts/call.mjs`, give it the file with Node's `--env-file=.env` (as the lines below do), so the seed reaches only that process and the server it starts, not every later command in your shell. (Checked 2026-11-30 with the seed loaded into the shell: `get_attester_identity` answered with this seed's attester id, and no `~/.nightgate-mcp/seed` was made. Don't `export` it, or `set -a; . ./.env`, in a shell you then run `npm` in.) If you skip that, the server quietly makes its own seed (Path A, "Seed" below), and the one in `.env` is not the agent's identity.

## 2. Path A: MCP setup

```json
{
  "mcpServers": {
    "nightgate": {
      "command": "npx",
      "args": ["-y", "@odatano/nightgate-mcp@=0.24.1"],
      "env": { "ODATANO_ACCESS_KEY": "oda_..." }
    }
  }
}
```

Claude Code: `claude mcp add nightgate --env ODATANO_ACCESS_KEY=oda_... -- npx -y @odatano/nightgate-mcp@=0.24.1`

- **Pin the exact version** (`@=` is npm for "exactly this version"), and raise it on purpose. `npx -y …` without one reuses whatever it cached last. 0.24.1 needs NIGHTGATE 0.47.0 or later. Its package.json asks for `@odatano/nightgate-tx` `^0.26.0`, a range: on 2026-11-26 that resolved to 0.26.1 (the newest; it differs from 0.26.0 only in its README), and a later 0.26.x would be picked up the same way. The first `npx` start downloads the Midnight runtime (tens of seconds).
- **Argument names changed in 0.24.0** (gotcha 20): `anchor_document` takes `payloadHash` (was `sha256`); every vault tool takes `contractName` (was `compiledArtifactRef`). From 0.24.1 an old name is refused with a message naming the new one.
- **Seed:** without `NIGHTGATE_SEED_HEX` or `NIGHTGATE_SEED_FILE` the first write creates `~/.nightgate-mcp/seed`, mode 600. Every server for that machine user then shares one attester identity: give each agent its own seed.
- **Your own vault: always pass `contractAddress`.** The MCP does not read `NIGHTGATE_VAULT`; a write without `contractAddress` goes to the shared sandbox vault.
- **Default vault:** the network's shared sandbox vault (`attestation-vault-32`). **It changed with ledger 9** (nightgate-mcp 0.22.0); the current addresses are in NIGHTGATE-MCP `docs/tools.md`. `NIGHTGATE_SANDBOX_VAULT` overrides it. Mainnet has no sandbox vault.
- **Ledger 9 only.** A network before its ledger 9 fork stays on nightgate-mcp 0.21.0. A vault deployed before ledger 9 keeps its ledger 8 keys: `build_sponsorable_transaction` builds only on contracts deployed after the fork.
- **Keep the key and seed out of files you share.** `mcp.json` / `.mcp.json` with a real `oda_` key or seed must never be committed; `claude mcp add --env …` also leaves the key in your shell history and the client's config. A value in the server's `env` block overrides the shell's, so a leftover placeholder there hides a real key set in the shell.
- **Keys over http:** a key goes to plain `http` only on localhost or with `NIGHTGATE_ALLOW_PLAIN_HTTP=1`. Tool answers and errors mask `oda_`/`ngat_` keys and `token=`, `key=`, `apikey=`, `project_id=` (0.21.0+).

**Anchor flow (MCP, plain hash):**
1. `get_board_status`: free, no key. `sponsorsReady` must be > 0. (The first call after a cold start can time out with "The operation was aborted due to timeout"; repeat it.)
2. `get_usage`: free. `unitsLeft`, `validUntil`, units per call. Run before and after to measure cost.
3. `anchor_document({ payloadHash, contractAddress, idempotencyKey })`: builds and proves locally, the sponsor pays, the tool waits for the block and returns `status: succeeded`, `attesterId`, `txId`, `txHash`, `timings` (`setupMs`, `proveMs`, `queueMs`, `sponsorMs`, `settleMs`) and a ready `check` block (the `verify_attestation` args). About a minute warm; the very first run with a new seed took 6 min 12 s on 2026-11-25 (`setupMs` 309 s for the wallet sync and prover keys, then prove 16 s, sponsor 1.4 s, settle 38 s). Progress pings every 5 s name the stage (`proving, 45 s`). Cut off? **Repeat the same call in the same server process**: it picks up its job and answers `deduplicated: true`. A new server process (every `call.mjs` run, every client restart) remembers nothing unless you passed an `idempotencyKey`, so **always pass one** (gotcha 10).
4. Verify (§6), then the control (gotcha 5).

Field-level anchors: `prepare_document_proof` → `anchor_document` with its `payloadHash`, `contentRoot` and `schemaId`. The tool then sends two transactions (attest, then the root; the second with `<your key>:root`) and answers with the root's `txId`/`txHash` and the attest's as `anchorTxId`/`anchorTxHash` (0.24.1+; 0.24.0 returned only `anchorTxHash`).

**Calling writes from a script or a test:** use [`scripts/call.mjs`](scripts/call.mjs) (MCP SDK, long `timeout` + `resetTimeoutOnProgress`). The MCP Inspector CLI **cannot** run a write (gotcha 12).

```bash
npm i --ignore-scripts @modelcontextprotocol/sdk
node --env-file=.env scripts/call.mjs mcp.json nightgate get_board_status '{}' 2
node --env-file=.env scripts/call.mjs mcp.json nightgate get_usage '{}' 2
set -o pipefail   # keep call.mjs's exit code through tee
H=<64 hex>        # the record's sha256
V=<vault, 64 hex>  # yours, or the sandbox vault from NIGHTGATE-MCP docs/tools.md
node --env-file=.env scripts/call.mjs mcp.json nightgate anchor_document "{\"payloadHash\":\"$H\",\"contractAddress\":\"$V\",\"idempotencyKey\":\"$(date -u +%F)-${H:0:16}\"}" 15 | tee anchor.json
jq -e .check.args anchor.json >/dev/null && node --env-file=.env scripts/call.mjs mcp.json nightgate verify_attestation "$(jq -c .check.args anchor.json)" 5   # anchor.json holds an error, not an answer, if the anchor failed
```

`call.mjs` passes the server only `PATH`, `HOME`, the npm/Node basics and variables named `ODATANO_*` or `NIGHTGATE_*` from your shell, then the `env` block from `mcp.json` on top. So the key can live in your shell instead of the file, and no other secret in your shell reaches the server. Run `npm i` in the folder that holds `call.mjs` or any folder above it (imports resolve from the script's folder upward); the lines above run it at the skill's root. A rerun after `pending` or a timeout must reuse the same `idempotencyKey`.

**Cost (measured 2026-11-25 on 0.24.0 and 2026-11-26 on 0.24.1, each the first run of a new seed):** one `anchor_document` = **14 to 15 metered calls** at 1 unit each: `sponsorUnbound` 1, `getJobStatus` reads, and the rest during the first-run setup. Verify, `get_board_status` and `get_usage` were free. **The gateway now has a daily free allowance** (`get_usage` → `freeToday.midnight`, an object: `limit` 200 calls a day and `left`) that is used before the key's units: the 0.24.0 anchor took 200 → 185 free, the 0.24.1 one 200 → 186, and neither moved `unitsLeft`. So measure with both `freeToday` and `unitsLeft`, not `unitsLeft` alone. `get_usage`'s `ledger` lists only the last 10 calls. Expect fewer calls on a warm second run (October, 0.18.1: about 3). Gateway 0.47 adds a read rate limit (600 a minute per caller).

## 3. Path B: library setup

```bash
npm i @odatano/nightgate-tx@=0.26.1      # Node >= 22.12; for gateway 0.47.x; what nightgate-mcp 0.24.1's ^0.26.0 installs today
```

0.26.0 over 0.25.3: midnight-js moved to `@midnightntwrk/midnight-js-*` 5.0.3, from the older hyphenated scope, where it stopped at 5.0.1 (ledger and wallet SDK were already under `@midnightntwrk`), and batched vault calls match proof segments to circuits differently (`pickBySegmentIds`: a repeated segment id no longer fails the match, and a stale id takes the one unclaimed intent of its circuit). A single anchor doesn't use that code; retest batches if you send them. 0.26.1 changes only the README. Code of your own that imports Midnight packages next to it must use the same scope and versions, or you get two copies (gotcha 13). 0.25.3 over 0.25.1: a contract state read through the API retries 429, 502, 503 and 504 for up to 120 s (was 503/429 for 30 s), set with `stateRetryMs`. That is the "indexer has not reached the newest action" wait after a recent write.

The README's "Build locally, let a sponsor pay" example (`createTxBuilder` → `prepareAttest` → `builder.buildSponsorable` → `connect(api).sponsorUnbound`) is the shortest anchor; `example/anchor.mjs` in the package is the runnable one. Point `api.baseUrl` at `https://api.preprod.odatano.dev` for preprod.

- **One copy of each Midnight runtime package, and two scopes.** nightgate-tx 0.26.x pins `@midnightntwrk/midnight-js-*` 5.0.3, `@midnightntwrk/ledger-v9` 1.0.2, `@midnightntwrk/ledger-v8` 8.1.3 and the wallet SDK under `@midnightntwrk`, but `compact-js` 3.0.2 and `compact-runtime` 0.21.0 (with `onchain-runtime-v3` 3.1.2 and `platform-js`) stay under the older hyphenated scope, `@midnight-ntwrk`. That split is current, not a leftover: compact-runtime has no `@midnightntwrk` release, and `@midnightntwrk/compact-js` is a new major (4.0.0), which nightgate-tx 0.26.1 does not ask for (checked on npm, 2026-11-30). Check: `npm ls @midnightntwrk/ledger-v9 @midnightntwrk/ledger-v8` shows one version of each, all others `deduped` (gotcha 13). On 2026-11-26 clean installs of nightgate-tx 0.26.0, of 0.26.1 and of nightgate-mcp 0.24.1 each had exactly one copy of both ledger packages, compact-runtime and compact-js, and no midnight-js left under the hyphenated scope.
- **npm 11 skips install scripts it hasn't been told to allow.** The install warns that `msgpackr-extract` has an install script not covered by `allowScripts`. It is an optional native speed-up for msgpackr, which falls back to plain JavaScript; the keyless tests ran with it skipped. No approval needed.
- **Own indexer and node (optional).** There is no default node URL any more: per NIGHTGATE-MCP's docs Midnight retired its hosted preprod and mainnet node hosts. Use a provider or your own, or read through the API.
- **AGENT_MS** (github.com/maxalexweber1/AGENT_MS) is ODATANO's agent built on this library, with a vault deploy script. On 2026-11-26 its `package.json` asks for nightgate-tx `^0.26.0` (it was `^0.22.1`, pre-0.47, the day before). Not run here.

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

To see `verified: true` you need a record that exists: this skill names none. Use the `check` block of your own anchor, or ask a record's owner for its `attesterId` and `payloadHash` (and the vault). Without one, a made-up record reading `false` is all you can check.

**Public route, no key, free** (gateway 0.47+):

```bash
B=https://api.preprod.odatano.dev/odata/v4/midnight-verify
curl -s "$B/verifyAttestation(contractAddress='<vault>',attesterId='<64 hex>',payloadHash='<64 hex>')"
# optional: ,contentRoot='<64 hex>',schemaId='<64 hex>',contractName='attestation-vault-32'
```

Answer: `verified`, `attested`, `contentRootOk`, `schemaOk`, `bindingRegistered`, `recordKey`, `blockHeight`. Also served: `verifyPredicate`, `verifyDisclosure`. Library: `connect({ baseUrl, servicePath: '/odata/v4/midnight-verify' }).verifyAttestation({...})` (nightgate-tx ≥ 0.25). MCP: `verify_attestation` (0.24.0+; no key needed, it reads the public route).

Where the attester id comes from: the anchor's answer (`attesterId`), or `get_attester_identity` / `deriveIdentity({ seedHex })` for your own seed.

## 7. Gotchas

1. **Wait for visibility before the next build.** Building on stale chain state gets the tx refused, and a refused tx can still cost the sponsor. MCP: `failed` + `CHAIN_EXECUTION_FAILED` = on chain but not applied → **run the tool again** (it rebuilds on the new state); never resubmit the same bytes.
2. **A sponsor timeout is not a verdict.** Keep reading the job (`getJobStatus`) or the chain before deciding it failed.
3. **Verify needs no key now.** The public verify route answered without a key on 2026-11-25 (it answered 401 without one in October). Writes and `get_usage` still need the key.
4. **Verify only checks the root if you pass it.** Without `contentRoot` + `schemaId`, `contentRootOk`/`schemaOk` read **false** and the anchor looks failed. It isn't (`verified` stays true). Pass them; then test with a wrong root → `contentRootOk: false` **and `verified: false`** while `attested` stays true (gateway 0.47.3). So read `verified` as "everything you passed matched", `attested` as "the hash is there".
5. **Run a control.** After a real anchor verifies, change one hex char of the hash and verify again: it must say `attested: false`. A verifier you've never seen say "no" isn't tested.
6. **Two ids for one tx, and their names changed.** Gateway 0.47.0 and nightgate-mcp 0.24.0: `txId` is the ledger identifier, `txHash` the hash explorers show; `transactionHash` is gone. Before (nightgate-mcp ≤ 0.23.1 answers): `txHash` was usually the identifier and `transactionHash` the explorer hash. So an old receipt's `txHash` and a new one's are different things: record which client and gateway version wrote each receipt.
7. **Renamed actions (gateway 0.47.0, 2026-11-24), no old names kept.** `verifyAttestationState` → `verifyAttestation`, `verifyPredicateState` → `verifyPredicate`, `verifyDisclosureState` → `verifyDisclosure`, `sponsorUnboundTransaction` → `sponsorUnbound`, `sponsorFinalizedTransaction` → `sponsorFinalized`; `getJobStatus` is GET only (a POST answers 405). An older client gets `404 Invalid resource path "…"`. Fix: a client built for the gateway you call: nightgate-mcp 0.24.x or nightgate-tx 0.25.x / 0.26.x for 0.47. `get_board_status` names the gateway version.
8. **Stale defaults.** Old code and docs carry `api.nightgate.dev`, the public `indexer.preprod.midnight.network`, a hosted Midnight preprod RPC, and the pre-ledger-9 sandbox vault. Use `api.preprod.odatano.dev`, the sandbox address from the current docs, and your own chain access or the API.
9. **One anchor per record per day.** For scheduled ledgers keep a receipts file and refuse a second run for the same date. A retry loop that double-anchors spends budget for nothing.
10. **Dedupe without a key lasts one server process.** Within one MCP process, the same arguments within an hour return the earlier job with `deduplicated: true` and send nothing; that memory is in-process only, and without an `idempotencyKey` the server gets a random key. A retry from a new process (a new `call.mjs` run, a restarted client) builds and pays for a **second anchor**. Pass an `idempotencyKey` built from the date and the payload hash on every write, and reuse it on the retry; with it, the gateway answers which job already holds the key, also after a restart. A deliberate second, separate anchor needs a new key.
11. **Logs leak.** Indexer URLs can carry a provider key (`project_id=`). Mask keys in every log line before it reaches a terminal, a screenshot or a repo.
12. **The MCP Inspector CLI times out every write at 60 s.** It ignores progress, so the 5 s pings never reset its timer. Reads work in it; writes need a real client (`scripts/call.mjs`). "Request timed out after 1m00s" there is not a server failure.
13. **`expected instance of …` = two copies of a Midnight wasm package** in the install (`instanceof` fails across copies). Hit in nightgate-mcp 0.18.0, fixed in 0.18.1. Check with `npm ls` that each runtime package (today `@midnightntwrk/ledger-v9` and `@midnightntwrk/ledger-v8`, no hyphen in the scope; NIGHTGATE-MCP's docs/configuration.md names ledger-v9 from 0.24.1) appears once; fix with `npm dedupe`. Same rule for your own projects, and since nightgate-tx 0.26 that includes the scope: a midnight-js package of your own from the hyphenated scope next to its `@midnightntwrk/midnight-js-*` is two copies.
14. **No key: a clear message for reads, not for writes.** Without `ODATANO_ACCESS_KEY` the MCP still starts, lists its tools and runs the keyless reads, then tells you where to get a key. **Set the key before any write, though:** a keyless `anchor_document` does not stop early. On 2026-11-30 (0.24.1, gateway 0.47.9) it spent 745 s on first-run setup (151 MB of proving assets) and then ended with a plain `NIGHTGATE request failed with HTTP 401`, without the no-key message `get_usage` gives; `call.mjs`'s timeout never fired, because progress pings reset it. The server's start line names `https://api.preprod.odatano.dev` for a preprod key, and `get_usage`'s message names `https://api.odatano.dev`; which one issues preprod keys was not tested.
15. **`contentRootOk`/`schemaOk` false on a plain sha256 anchor is normal:** there is no root or schema to check. Only `verified`/`attested` matter there.
16. **Keys start strict.** A contract is auto-sponsorable only for the key that deployed it. Deploy on one key, switch to another, and the sponsor refuses (observed October 2026 on the hosted gateway; the wording is not in the published client source): `refusing to sponsor: contract <id> is not in the allow-list`. Ask the gateway maintainer to add the contract for the new key before switching.
17. **Idempotency keys must change when the payload changes.** A key built only from the date is fine for one run a day, but a same-day retry with new data is rejected: `Idempotency key '…' was already used with a different request payload`. Build it from the date plus the payload hash (e.g. its first 16 hex chars). The MCP adds a suffix naming the call (`<key>:<12 hex>`) and rebuilds a chain-refused job as `<key>:retry-<n>`.
18. **Errors fixed in nightgate-mcp 0.23.1** (0.24.x keeps the fixes): `Unable to deserialize ContractState` after a map write on a contract; a sponsored call over the time to dismiss (`1010/231`).
19. **No ready sponsor.** `get_board_status` → `sponsorsReady: 0` means a write would wait or fail now; a job then ends `SPONSOR_DUST_UNAVAILABLE`. Check before a burst, not after.
20. **Renamed arguments (nightgate-mcp 0.24.0).** `sha256` → `payloadHash` (`anchor_document`); `compiledArtifactRef` → `contractName` (`verify_attestation`, `verify_predicate`, `prepare_document_proof`, `prepare_membership_set`, `anchor_document`, `submit_vault_call`, `build_sponsorable_transaction`); `passportId` → `documentId`, with the vault calls `registerPassport`/`bindPassport` now `registerDocument`/`bindDocument`; `directed` and `takerSecret` removed from the swap tools. **From 0.24.1 every tool refuses an argument it does not take**, and an old one names its replacement: `MCP error -32602: Input validation error: Invalid arguments for tool verify_attestation: compiledArtifactRef is renamed to contractName`. **On 0.24.0 only, `compiledArtifactRef` is dropped without an error** and the call uses the default `attestation-vault-32`: harmless on a 32-slot vault, but on a 16-slot `attestation-vault` it silently checks the wrong lineage. Another reason to be on 0.24.1. Update saved prompts, scripts and receipt readers when you raise the pin.
21. **The API's indexer can lag the newest block.** A build (nightgate-tx 0.25.3 and later, `stateRetryMs`) waits up to 120 s (was 30 s) for the server's contract state to catch up with the newest action. The verify route has no such wait: if a verify straight after a write says `attested: false`, ask again after a few seconds before deciding it failed (gotcha 2).

## 8. Daily ledger pattern (unattended)

[`references/daily-ledger.md`](references/daily-ledger.md): lock → skip if today's receipt says ok → build the day's record → `prepareDocumentProof` → skip the attest if the hash is already on chain → `attest` (with an `idempotencyKey`) → wait visible → `anchorContentRoot` → verify **with** root + schema → append a receipt. One run per date, on a timer (launchd, cron, systemd), not restarted on failure. Measured on preprod in October (before ledger 9 and gateway 0.47): attest built and proved in-process in ~20 s and landed ~45 s after build start; the content root ~40 s; a 6 s indexer wait between. No proof server needed.

## 9. Versions this was checked against

**2026-11-30, preprod, nightgate-mcp 0.24.2 (nightgate-tx 0.26.1 underneath) against gateway 0.47.9, no key (a clean container, Node 22.23.5):**
- `get_board_status` → 3 sponsors configured, 3 ready, gateway `version` 0.47.9.
- `verify_attestation` on a made-up `payloadHash` + `attesterId` → `verified`/`attested` false. With `payloadHash` alone it asks for more: `name the record: attesterId + payloadHash, or documentId`.
- `verify_attestation` with `compiledArtifactRef` → refused, `compiledArtifactRef is renamed to contractName`. `anchor_document` with `sha256` → refused before anything was built, `sha256 is renamed to payloadHash`.
- The `npx` install holds one `@midnightntwrk/ledger-v9` (1.0.2) and one `@midnightntwrk/ledger-v8` (8.1.3).
- The 0.24.1 and 0.24.2 packages, unpacked side by side: `dist/` is the same 48 files byte for byte; `package.json` (version, `engines.node`, one dev dependency), README and CHANGELOG differ.
- **Not run:** `verify_attestation` on a real record, and any write. The last keyed anchor is the 0.24.1 run below, against gateway 0.47.5; nothing here says a write works against 0.47.9.

**2026-11-26, preprod, nightgate-mcp 0.24.1 (nightgate-tx 0.26.1 underneath) against gateway 0.47.5 (first without a key, then one keyed run with a fresh seed):**
- `get_board_status` → 3 sponsors configured, 3 ready, 7 s.
- `verify_attestation` on the same real record as on 2026-11-25: `verified`/`attested` true; with its `contentRoot` + `schemaId` all four flags true; one hex char changed → all false; a wrong `contentRoot` → `verified: false`, `attested: true`, `contentRootOk: false`. The public route gave the same answers.
- `verify_attestation` with `compiledArtifactRef` → refused, `compiledArtifactRef is renamed to contractName`. `anchor_document` with `sha256` → refused before anything was built, with two lines: `… expected string, received undefined at payloadHash` and `sha256 is renamed to payloadHash`.
- Ledger packages: clean installs of nightgate-tx 0.26.0, of 0.26.1 and of nightgate-mcp 0.24.1 (which pulled 0.26.1) each hold one `@midnightntwrk/ledger-v9` (1.0.2) and one `@midnightntwrk/ledger-v8` (8.1.3).
- Keyed run via `scripts/call.mjs` with an `idempotencyKey`, on the sandbox vault: `anchor_document` → `succeeded`, `chainStatus: success`, `txId` + `txHash`, 337 s (282 s of it first-run setup, 16 s proving, 30 s to settle); `verify_attestation` with the answer's `check.args` → `verified: true` on the first try, the public route the same; one hex char changed → `verified`/`attested` false on both. Cost: 14 metered calls, all from the daily free allowance (`freeToday.midnight.left` 200 → 186); `unitsLeft` unchanged. The answer's `seed` field describes the new seed file (`created`, `file`, `meaning`), not the seed itself.

**2026-11-25 (afternoon), preprod, nightgate-mcp 0.24.0 against gateway 0.47.3 (clean folder, throwaway seed; first without a key, then one keyed run):**
- `get_board_status` → 3 sponsors configured, 3 ready, first call, 11 s with the `npx` install.
- `verify_attestation` on a real record in a 32-slot vault (anchored 2026-11-24): `verified`/`attested` true; with its `contentRoot` + `schemaId` all four flags true. One hex char of the hash changed → all false. A wrong `contentRoot` → `verified: false`, `attested: true`, `contentRootOk: false` (gotcha 4). The public route gave the same answers.
- `anchor_document` with the old `sha256` argument → refused before anything was built (gotcha 20). `verify_attestation` with the old `compiledArtifactRef` → accepted, argument ignored.
- Keyed run via `scripts/call.mjs` with an `idempotencyKey`, on the sandbox vault: `get_usage` OK; `anchor_document` → `succeeded`, `chainStatus: success`, `txId` + `txHash`, 372 s in all (first run of the seed); `verify_attestation` with the answer's `check.args` → `verified: true` on the first try, the public route the same; one hex char changed → `verified`/`attested` false on both. Cost: 15 metered calls, all from the daily free allowance; `unitsLeft` unchanged.

**2026-11-25 (morning), preprod (clean folder, throwaway seed):**
- nightgate-mcp **0.23.1** (nightgate-tx 0.24.x underneath) against gateway **0.47.1**: `get_board_status` OK on the second call (first: timeout at ~30 s); `verify_attestation` on a made-up hash → 404 `verifyAttestationState` (gotcha 7). `get_usage`, `anchor_document` and the control: **not run** (no key in the test).
- Public verify route, no key: `verifyAttestation` on a made-up hash → `verified: false`, `attested: false`; `verifyAttestationState` → 404.

**2026-10-26, preprod, sandbox vault (pre-ledger-9):**
- nightgate-mcp **0.18.1**: `get_usage` OK; `anchor_document` via `scripts/call.mjs` → succeeded in 60 s (build 23 s, warm), txHash + `check`; `verify_attestation` → verified/attested true; one hex char changed → false. A real daily anchor with contentRoot + schemaId → all four flags true; one char changed → all false.
- 0.18.0: anchor failed after ~4.7 min proving (gotcha 13). 0.17.x: `get_grant_usage` 403 (replaced by `get_usage`).
- Library path: nightgate-tx 0.14.2 run on preprod (deploy, anchors, nightly ledger). Not re-run on 0.25 or 0.26 (0.26.0 and 0.26.1 only installed, 2026-11-26).

## References

- NIGHTGATE (ODATANO): github.com/ODATANO/NIGHTGATE (CHANGELOG, docs) · NIGHTGATE-MCP: github.com/ODATANO/NIGHTGATE-MCP (`docs/tools.md`, `docs/configuration.md`, CHANGELOG)
- ODATANO's agent: github.com/maxalexweber1/AGENT_MS
- Keys: api.odatano.dev
- [`references/daily-ledger.md`](references/daily-ledger.md): the scheduled pattern step by step
- [`scripts/call.mjs`](scripts/call.mjs): call any MCP tool from a script with a long, progress-aware timeout
- Midnight underneath (DUST, Preprod endpoints, ledger and node error codes): ask the Midnight docs through the Kapa MCP server (`claude mcp add --scope user --transport http midnight https://midnight.mcp.kapa.ai`, then sign in with `/mcp`); in Claude Code, Midnight Expert's plugins (`claude plugin marketplace add https://midnightntwrk.expert`) look up error codes (`/midnight-status-codes:lookup`). Neither covers NIGHTGATE itself: for the gateway and its tools, ODATANO's repos above. The old `midnight-mcp` server is retired; don't install it.

**Network calls this skill asks an agent to make:** api.preprod.odatano.dev (reads, verify, and, with a key, sponsored writes), the npm registry (`npx`, `npm i`), and, on the library path, any indexer or node you configure. No telemetry.
