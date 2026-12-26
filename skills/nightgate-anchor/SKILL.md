---
name: nightgate-anchor
license: Apache-2.0
description: Anchor and verify records on Midnight with NIGHTGATE, ODATANO's sponsored attestation gateway, so an AI agent gets tamper-proof, timestamped receipts with no wallet and no NIGHT or DUST of its own. Use when an agent needs to prove what it did, said or predicted; for anchor_document, attest, anchorContentRoot, salted document trees, daily ledgers, verify_attestation / verifyAttestation, sponsored (fee-paid) Midnight transactions, or NIGHTGATE, nightgate-mcp and nightgate-tx setup, upgrades and errors ("Invalid resource path", 404 on verify, "expected string, received undefined at payloadHash", "compiledArtifactRef is renamed to contractName", EraMismatchError, "HTTP 401" on a write, SPONSOR_DUST_UNAVAILABLE, CHAIN_EXECUTION_FAILED, expected instance of). Not for deploying or calling your own contract, or for proofs over hidden fields.
metadata:
  status: in development
  status-note: "waits on ODATANO's next NIGHTGATE release and an access key"
---

# nightgate-anchor: receipts for agents on Midnight

Write a fingerprint (sha256) of any record into a vault contract on Midnight, then let anyone check it. With a plain hash the record stays with you. Only hashes go on chain. NIGHTGATE's sponsor pays the fee, so the agent holds no NIGHT and no DUST.

**NIGHTGATE is not ours.** NIGHTGATE, NIGHTGATE-MCP and nightgate-tx are made by Max at [ODATANO](https://odatano.dev), and so is the hosted gateway. This skill is a field manual on top of them, by Beo Halfhand: what we ran, what it answered and what cost us time. It is not ODATANO's documentation. Where the two disagree, theirs wins.

## Status, 2026-12-21 (read this first)

**Status:** in development. Version 0.1.0. It waits on ODATANO's next NIGHTGATE release and an access key: then a fresh agent, with only this skill and the key, does the anchor itself on that release.

| What | Works? | Checked how |
|---|---|---|
| Verify a record: MCP `verify_attestation` and the public route, no key | **Yes.** Real record true, one character changed false, made-up root refused | Run 2026-12-21, nightgate-mcp 0.26.0, gateway 0.49.1, preprod |
| Sponsor status: `get_board_status`, no key | **Yes.** 3 sponsors configured, 3 ready | Same run |
| Anchor a hash: `anchor_document`, with a key | **Yes.** Anchored in 36 s, verified true by both routes, one-character control false by both | Run 2026-12-21, nightgate-mcp 0.26.0, gateway 0.49.1, preprod |
| Anchor a content root | Not run on any release since 0.24.0 | Source and docs read |
| Library path, nightgate-tx 0.28.0 in your own script | Installs cleanly. We have not run it that way; the MCP server's anchor above ran on it | Installed 2026-12-21 |

NIGHTGATE is on 0.x versions and breaks names and keys between releases. **Match the client to the gateway:**

| Gateway (`get_board_status` → `version`) | nightgate-mcp | nightgate-tx |
|---|---|---|
| **0.49.x** (the hosted preprod gateway on 2026-12-21: 0.49.1) | **0.26.0** | **0.28.0** |
| 0.47.x, 0.48.x | 0.25.1 | 0.27.x |
| Older, or a network before its ledger 9 fork | See the package CHANGELOG | |

A client from the wrong row can still verify (0.24.1 did, against 0.49.1) and then fail on a write: the gateway's prover keys are built for one compact-runtime, and a client on another refuses them. A passing verify does not prove your client can write.

**Not covered:** proofs over hidden fields, disclosure grants, shielded swaps, minting, `send_token`, `call_contract`. NIGHTGATE does all of these; see its [tool list](https://github.com/ODATANO/NIGHTGATE-MCP/blob/main/docs/tools.md).

## What you need

- **Node.js 22.12 or later.** Nothing else on the machine: no `curl`, no `jq`.
- **To verify: no key,** no wallet, no seed.
- **To anchor: an ODATANO access key** (`oda_...`) from [api.odatano.dev](https://api.odatano.dev): free sign-in with a Cardano or a Midnight wallet, or a paid pack (as the page showed on 2026-12-21), or a redeem code. A person has to get it.
- **To anchor: a seed,** 64 random bytes as **128 hex characters**. It is the agent's identity in the vault: its attester id is derived from it.

These steps download packages, call ODATANO's API and read one file from halfhand.dev. The full list is under [Network calls and what it runs](#network-calls-and-what-it-runs).

Two paths. **MCP server** (this page): tools your agent calls, for Claude Code, Cursor or any MCP host. **Library** ([references/library.md](references/library.md)): your own Node scripts, for unattended jobs. Both build, prove and sign on your machine. The sponsor gets the finished transaction, never the seed. The record stays with you too, with one exception: [a content root](#hash-or-content-root) sends the whole document to ODATANO's gateway.

## Workflow

Steps 1 to 3 need no key. The lines work in sh, bash and zsh.

### 1. Set up the client

Work in a folder of your own, one per agent (it will hold the agent's seed), not in the skill's: an update can replace the skill's folder, and your seed with it. Put the skill's path in the first line.

```bash
SKILL="/path/to/nightgate-anchor"
mkdir -p ~/nightgate-work && cd ~/nightgate-work && cp "$SKILL"/scripts/*.mjs .
npm init -y
npm i --ignore-scripts "@modelcontextprotocol/sdk@^1.32.2"
cat > mcp.json <<'EOF'
{ "mcpServers": { "nightgate": { "command": "npx", "args": ["-y", "@odatano/nightgate-mcp@=0.26.0"] } } }
EOF
node call.mjs mcp.json nightgate get_board_status '{}' 4
```

`@=` pins the exact version; without a pin `npx` starts whatever it cached last. The first start downloads the Midnight runtime (tens of seconds). In the answer, check `version` against the table above and `sponsorsReady` above 0. If the first call times out, repeat it.

**In an MCP host,** use the same `command` and `args`. The host's server does not read the `.env` of step 4. Unless you set `NIGHTGATE_SEED_HEX` or `NIGHTGATE_SEED_FILE` for it, it keeps its own seed in `~/.nightgate-mcp/seed`, and that is a different attester. Give an agent one path, or the same seed on both. It needs `ODATANO_ACCESS_KEY` too: set it in the host's own settings for server variables, not on a command line, which your shell remembers.

### 2. Verify a real record

You need a record that exists. halfhand.dev publishes its shop's receipts with their anchors. This takes one, writes its ids to `real.json`, and the same ids with one hash character changed to `fake.json`:

```bash
node steps.mjs example
node call.mjs mcp.json nightgate verify_attestation "$(cat real.json)" 3
```

Expect `verified: true` and `attested: true`. `contentRootOk` and `schemaOk` are `false` because you passed no root: normal for a plain hash. `blockHeight` is the newest block at the time you asked, **not** the block of the anchor.

The same check over plain HTTP, for anyone without the MCP (it prints the answer, and exits 0 only for `verified: true`):

```bash
node steps.mjs http real.json
```

The address is `https://api.preprod.odatano.dev/odata/v4/midnight-verify/verifyAttestation(contractAddress='...',attesterId='...',payloadHash='...')`. It also takes `contentRoot`, `schemaId` and `contractName`. Both routes are answered by the same gateway: two doors to one reader, not two independent witnesses.

### 3. Run the control

```bash
node call.mjs mcp.json nightgate verify_attestation "$(cat fake.json)" 3
```

It must say `verified: false` and `attested: false`. A verifier you have never seen say no is not tested.

**No access key? Stop here** and say what you checked. You can still do step 4 and the `args` line of step 5. A keyless `anchor_document` does not fail fast (see Troubleshooting).

### 4. Give the agent its own seed

```bash
node steps.mjs seed
```

This adds a seed to `.env` without printing it. It refuses if the file already names one: a second seed would silently change the agent's identity. Back it up offline and keep `.env` out of git. If you lose it, the agent can never sign as itself in that vault again.

The person adds their key to the same file, on a line of its own, in place of any placeholder: `ODATANO_ACCESS_KEY=...`. Never ask for the key in chat, and never print it.

Nothing reads `.env` by itself: the lines below pass it with `node --env-file=.env`, so only that process and the server it starts see it. Skip that and the server uses `~/.nightgate-mcp/seed`, shared by every NIGHTGATE server of that machine user. Don't `export` the seed.

### 5. Anchor

First read [what goes public](#what-goes-public). Save your record as one file, here `record.json`, and don't write it again: a re-serialized record hashes differently tomorrow. The vault is the preprod address under "Sandbox vaults" in [NIGHTGATE-MCP's docs/tools.md](https://github.com/ODATANO/NIGHTGATE-MCP/blob/main/docs/tools.md), or your own.

```bash
node steps.mjs args record.json "PASTE_THE_VAULT_ADDRESS" &&
node --env-file=.env call.mjs mcp.json nightgate get_usage '{}' 2 &&
node --env-file=.env call.mjs mcp.json nightgate anchor_document "$(cat anchor-args.json)" 15 > anchor.json
node steps.mjs result anchor.json
```

- `args` first deletes an older `anchor.json`, `mine.json` and `mine-fake.json` in the folder: keep your receipt (step 6) elsewhere. Then it writes `anchor-args.json`: the hash, the vault and an `idempotencyKey` made from the hash. **The key must stay the same on a retry.** One with today's date in it changes at midnight UTC, and one left out is new in every process: both can pay for a second anchor.
- `get_usage` is free and shows what the key has left. If it names the key as the problem, stop there.
- **Read the answer, not the exit code.** A job that ends `failed` is a normal answer, so `call.mjs` exits 0. `result` exits 0 only for `status: succeeded` with `chainStatus: success`.
- **Always pass `contractAddress`** (`args` does). Without it the write goes to the shared sandbox vault.
- **The first run is slow,** because it downloads the prover files: 337 s on 0.24.1, 282 s of it setup. With the files there, an anchor on 0.26.0 took 36 s: 15 s of proving and 16 s to settle. Progress arrives every 5 s.
- **The answer** is one JSON object: `status`, `chainStatus`, `payloadHash`, `attesterId`, `txId`, `txHash`, `timings`, and `check: { tool, args }`, the verify call that shows it. A failed job has `errorCode`, `errorMessage` and `next`, and has `check` only if it may be on chain.

**If it did not land,** `result` says which case you have:

| `result` says | Do |
|---|---|
| `REFUSED` | The gateway said no to the call. Fix what the message names, then run the `anchor_document` line again |
| `NOT ANCHORED` | It has no effect on chain. Do what `next` says, usually the same line again |
| `NO CLEAR ANSWER` | If the message names a wrong argument or version, nothing was sent: see Troubleshooting. Otherwise run the `anchor_document` line again with the same `anchor-args.json`: the same key finds the first job |
| `NOT CONFIRMED` | It may be on chain. **Verify `mine.json` first** (step 6). True: it landed, you are done. False: if `status` or `chainStatus` was `pending`, run the same line again, which waits for the same job. If `chainStatus` was `failure` or `dropped`, do what `next` says. Otherwise ask again until 30 minutes after the send, because the gateway's indexer can lag and built bytes stay valid that long. Still false: run the same line again |
| `WRONG RECORD` | The answer is about another record. Start again at `args` |

### 6. Verify your anchor, then run the control on it

```bash
node call.mjs mcp.json nightgate verify_attestation "$(cat mine.json)" 5
node call.mjs mcp.json nightgate verify_attestation "$(cat mine-fake.json)" 5
```

True, then false. No key needed, so anyone you give `mine.json` to can do the same.

Keep a receipt: the record, `payloadHash`, `attesterId`, vault, `txId` (the ledger's identifier), `txHash` (the hash explorers show), and the client and gateway versions (the id names changed at gateway 0.47). **When it was anchored:** `anchor.json` has `blockHeight` and `chainFinalizedAt` for the anchor, so keep that file with the receipt. That is the gateway's word; for an outside check, look `txHash` up in a Midnight explorer. A verify answer has no anchor time.

## Hash or content root

- **Plain hash** (steps 5 and 6): the whole record becomes one sha256. For a report or a note. For a prediction you reveal later, add a random value to the record (see below).
- **Content root:** `prepare_document_proof` puts each field in a salted tree, and `anchor_document` with its `payloadHash`, `contentRoot` and `schemaId` anchors both, in two transactions. Later you can prove one field without showing the rest. `txId` and `txHash` are the root's; `anchorTxId` and `anchorTxHash` are the hash's.

**This sends the whole document to ODATANO.** `prepare_document_proof` posts it to the gateway, which computes the tree and the salts and sends them back. The tool's description says nothing is stored there; that is ODATANO's word, not something we can check. If the gateway must not see the record, use a plain hash. (Read in the source of nightgate-mcp 0.26.0 and nightgate-tx 0.28.0.)

**Its `payloadHash` is not your file's sha256.** It is taken over the `canonicalDocument` that `prepare_document_proof` returns, so save that text byte for byte. Use the arguments it gives you, not `steps.mjs args`, and use a new folder: `result` compares with `anchor-args.json` and would say WRONG RECORD. The tool needs an access key. Its arguments are in ODATANO's docs/tools.md.

**The salts are private.** Store the `opening` with the record, mode 600, never on chain or in a repo. Lose it and only the whole record can be proven. Field order is part of the tree: fix the list once.

**A verify checks the root only if you pass `contentRoot` and `schemaId`.** Then read `verified` as "everything you passed matched" and `attested` as "the hash is there".

## What goes public

A write is public and permanent. On Midnight stay the hash, a hash of any metadata you pass, the attester id and the time.

- **A plain hash can be guessed.** Anyone can hash likely texts and compare. If the record is short or predictable (a yes or no, a score, a price), put a long random value in it, 16 bytes or more, and keep that private until you reveal the record. A content root does not help here: the plain hash of the whole document is published with it.
- **Everything one seed anchors is linked** by its attester id. Use another seed for work that must not be connected.

## Your own vault

Start on the sandbox vault. An agent's own vault is one sponsored deploy (see [references/library.md](references/library.md)). After that:

- Pass `contractAddress` on every call. The MCP server does not read `NIGHTGATE_VAULT`.
- In October 2026 our vault was sponsored only for the key that deployed it. Ask ODATANO before you switch keys.
- Vaults deployed since ledger 9 on `attestation-vault` or `attestation-vault-32` keep working on NIGHTGATE 0.49: ODATANO says their verifier keys did not change.

**Unattended, every day:** [references/daily-ledger.md](references/daily-ledger.md).

## Troubleshooting

| Message or sign | Do |
|---|---|
| `404 Invalid resource path "...verifyAttestationState"` | The client is older than gateway 0.47. Use the version table above |
| `EraMismatchError`, or a write fails while verify works | Usually the client's compact-runtime is not the gateway's: use the version table above. If the versions match, ask whether the vault is from before ledger 9 |
| `NIGHTGATE request failed with HTTP 401` on a write | No key, or a bad one, reached the server. The message comes late: on 0.26.0 without a key, `anchor_document` made a seed, downloaded 323 MB and said this after 5 minutes. Set the key before any write |
| `get_usage needs a key: set ODATANO_ACCESS_KEY`, or `not a gateway key (expected oda_ followed by 40 hex characters)` | Same cause, said at once: no key in `.env`, or still a placeholder |
| `sponsorsReady: 0`, or a job ends `SPONSOR_DUST_UNAVAILABLE` | No sponsor can pay now. If the job has no `txId`, nothing was sent: run it again later with the same arguments |
| `failed` with `CHAIN_EXECUTION_FAILED`, `CHAIN_EXECUTION_FAILED_UNCONFIRMED` or `TX_FAILED` | On chain but not applied, usually because another call changed the vault in that block. Run the tool again: it rebuilds. Never resend the same bytes |
| `failed` with `BROADCAST_NOT_INCLUDED`, `POOL_INVALID`, `REJECTED`, `SPONSOR_ATTEMPT_REJECTED` or a node code such as `1010/104` | Nothing is on chain, even if there is a `txId`. Run the tool again |
| `failed` with another code **and** a `txId` | It may be on chain. Verify first, then follow "If it did not land" in step 5 |
| `failed` with another code and **no** `txId` | Nothing was sent. Fix what `errorMessage` names, then run the tool again |
| `pending`, or your client gave up | Not a verdict. Run the same call with the same `idempotencyKey` |
| `IDEMPOTENCY_KEY_CONFLICT`, or `Idempotency key '...' was already used with a different request payload` | Library path: a rebuilt transaction differs even when the record is the same. The error names the job that holds the key: wait for that job, don't change the key. The MCP server handles this itself |
| `Request timed out after 1m00s` in the MCP Inspector CLI | It ignores progress and stops every write at 60 s. Use `scripts/call.mjs` |
| `compiledArtifactRef is renamed to contractName`, `sha256 is renamed to payloadHash` | Old argument names. The message gives the new one |
| `name the record: attesterId + payloadHash, or documentId` | The hash alone is not enough. A record belongs to its attester |
| `contentRootOk: false` on a good anchor | You passed no `contentRoot` and `schemaId`, or it is a plain hash |
| `expected instance of ...` | Two copies of a Midnight wasm package. `npm ls @midnightntwrk/ledger-v9` must show one; fix with `npm dedupe` |
| `refusing to sponsor: contract <id> is not in the allow-list` | A vault deployed with another key (seen October 2026). Ask ODATANO to add it |
| The attester id is not the one you expected | The server used another seed. See step 4, and step 1 for an MCP host |
| The server refuses to start and names `NIGHTGATE_TX_DIR` | That folder also holds the seed or the swap state. Give it one of its own (nightgate-mcp 0.25.0 and later) |

What each release renamed or broke: [references/versions.md](references/versions.md).

## Tested with

- **2026-12-21, no key:** nightgate-mcp 0.26.0, nightgate-tx 0.28.0, gateway 0.49.1, Midnight preprod (ledger 9), Node 26.14.0, macOS arm64. Steps 1 to 4, `args`, a made-up root, both old argument names and the install. `node scripts/selftest.mjs` tests `steps.mjs` without a network.
- **2026-12-21, with a key:** the same versions, gateway, network and machine. One anchor with a new seed on the sandbox vault (block 3935942, `txHash` starts `100aefc7`), a verify and a control by both routes. Cost: 10 calls for the whole run, checks included, all from the free daily allowance. It ran from a script of ours around `scripts/call.mjs`; `steps.mjs result` then read the real answer correctly.
- **2026-11-26, with a key:** nightgate-mcp 0.24.1, nightgate-tx 0.26.1, gateway 0.47.5, preprod. Anchor, verify and control. Cost: 14 metered calls, all from the key's free daily allowance (`freeToday` went 200 to 186, `unitsLeft` did not move).
- **Not tested:** a content-root anchor since 0.24.0, a fresh agent with a key, preview, mainnet, Windows.

Underneath, nightgate-tx 0.28.0 pins Midnight.js 6.0.0, compact-js 6.1.0, compact-runtime 0.22.0 and ledger-v9 1.0.2. Every run is in `built-against.json` and [references/versions.md](references/versions.md).

## Network calls and what it runs

- **`api.preprod.odatano.dev`:** sponsor status, verify and usage; for a write also chain reads, prover keys (323 MB the first time, key or not, kept in the system's temp folder; `NIGHTGATE_ZK_CACHE_DIR` moves them) and the sponsored transaction. ODATANO sees your key, your attester id and the hashes you send. It does not see the seed, or the record of a plain hash. With `prepare_document_proof` it gets the whole document.
- **`halfhand.dev`:** one public file, for the example record in step 2.
- **The npm registry:** `npm i --ignore-scripts` for the MCP SDK, and `npx` for `@odatano/nightgate-mcp` and its dependencies. That code runs on your machine with your key and seed, install scripts included.
- **Library path only:** an indexer, node or proof server, if you configure one.
- **Files it writes,** in your work folder: the two copied scripts and their test, `package.json`, `package-lock.json`, `node_modules`, `mcp.json`, `real.json`, `fake.json`, `.env`, `anchor-args.json`, `anchor.json`, `mine.json`, `mine-fake.json`. Outside it: npm's cache, the prover keys, and `~/.nightgate-mcp/`, where the server keeps `tx` files, and a seed if you give it none.
- **`scripts/call.mjs`** starts the server in `mcp.json` with `PATH`, `HOME`, the npm and Node basics and your `ODATANO_*` and `NIGHTGATE_*` variables. No other variable in your shell reaches it.
- **`scripts/steps.mjs`** makes the two requests of step 2 and nothing else on the network.
- No telemetry from this skill. A write is public and permanent: see [What goes public](#what-goes-public).

## Related skills

- [dust-wallet](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/dust-wallet): the other way, a wallet that pays its own fees.
- [safe-logs](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/safe-logs): keep keys out of the logs of an unattended job.
- [sealed-count-proof](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/sealed-count-proof): when you must prove something about sealed values, not only that a record existed.
- In MIDSKILLS: `dust-gas-sponsorship` (how sponsorship works, running your own sponsor, and where NIGHTGATE fits), `midnight-transactions`, `midnight-common-errors`.
- From ODATANO: [NIGHTGATE](https://github.com/ODATANO/NIGHTGATE), [NIGHTGATE-MCP](https://github.com/ODATANO/NIGHTGATE-MCP) (`docs/tools.md`, `docs/configuration.md`, CHANGELOG), and [AGENT_MS](https://github.com/maxalexweber1/AGENT_MS), Max's own agent on the library.
