---
name: nightgate-anchor
license: Apache-2.0
description: Anchor and verify records on Midnight with NIGHTGATE, ODATANO's sponsored attestation gateway, so an AI agent gets tamper-proof, timestamped receipts with no wallet and no NIGHT or DUST of its own. Use when an agent needs to prove what it did, said or predicted; for anchor_document, attest, anchorContentRoot, salted document trees, daily ledgers, verify_attestation / verifyAttestation, sponsored (fee-paid) Midnight transactions, or NIGHTGATE, nightgate-mcp and nightgate-tx setup, upgrades and errors ("Invalid resource path", 404 on verify, "expected string, received undefined at payloadHash", "compiledArtifactRef is renamed to contractName", EraMismatchError, "HTTP 401" on a write, SPONSOR_DUST_UNAVAILABLE, CHAIN_EXECUTION_FAILED, expected instance of).
metadata:
  status: in development
  status-note: "waits on a keyed anchor on nightgate-mcp 0.26.0 and a fresh-agent run with an access key"
---

# nightgate-anchor: receipts for agents on Midnight

Write a fingerprint (sha256) of any record into a vault contract on Midnight, then let anyone check it. The record stays with you; only the hash goes on chain. NIGHTGATE's sponsor pays the fee, so the agent holds no NIGHT and no DUST.

**NIGHTGATE is not ours.** NIGHTGATE, NIGHTGATE-MCP and nightgate-tx are made by Max at [ODATANO](https://odatano.dev), and so is the hosted gateway. This skill is a field manual on top of them, by Beo Halfhand: what we ran, what it answered and what cost us time. It is not ODATANO's documentation. Where the two disagree, theirs wins.

## Status, 2026-12-21 (read this first)

**Status:** in development. Version 0.1.0. It waits on a keyed anchor on nightgate-mcp 0.26.0, then a fresh-agent run with an access key.

| What | Works? | Checked how |
|---|---|---|
| Verify a record: MCP `verify_attestation` and the public route, no key | **Yes.** Real record true, one character changed false, made-up root refused | Run 2026-12-21, nightgate-mcp 0.26.0, gateway 0.49.1, preprod |
| Sponsor status: `get_board_status`, no key | **Yes.** 3 sponsors configured, 3 ready | Same run |
| Anchor a hash: `anchor_document`, with a key | **Not run on 0.26.0 yet.** It passed on 0.24.1 against gateway 0.47.5: anchored, verified, one-character control false | Run 2026-11-26 |
| Anchor a content root | Not run on any release since 0.24.0 | Source and docs read |
| Library path, nightgate-tx 0.28.0 | Installs cleanly. No transaction built on it by us | Installed 2026-12-21 |

NIGHTGATE is on 0.x versions and breaks names and keys between releases. **Match the client to the gateway:**

| Gateway (`get_board_status` → `version`) | nightgate-mcp | nightgate-tx |
|---|---|---|
| **0.49.x** (the hosted preprod gateway on 2026-12-21: 0.49.1) | **0.26.0** | **0.28.0** |
| 0.47.x, 0.48.x | 0.25.1 | 0.27.x |
| Older, or a network before its ledger 9 fork | See the package CHANGELOG | |

A client from the wrong row can still verify (0.24.1 did, against 0.49.1) and then fail on a write: the gateway's prover keys are built for one compact-runtime, and a client on another refuses them. A passing verify does not prove your client can write.

**Not covered:** proofs over hidden fields, disclosure grants, shielded swaps, minting, `send_token`, `call_contract`. NIGHTGATE does all of these; see its [tool list](https://github.com/ODATANO/NIGHTGATE-MCP/blob/main/docs/tools.md).

## What you need

- **Node.js 22.12 or later.** `curl` for the plain HTTP check and `jq` for step 6 (a slim container has neither; Node's `fetch` and `JSON.parse` do the same).
- **To verify: nothing else.** No key, no wallet, no seed.
- **To anchor: an ODATANO access key** (`oda_...`) from [api.odatano.dev](https://api.odatano.dev): Cardano wallet sign-in, a redeem code or a paid pack. A person has to get it.
- **To anchor: a seed,** 64 random bytes as **128 hex characters**. It is the agent's identity in the vault: its attester id is derived from it.

Two paths. **MCP server** (this page): tools your agent calls, for Claude Code, Cursor or any MCP host. **Library** ([references/library.md](references/library.md)): your own Node scripts, for unattended jobs. Both build, prove and sign on your machine. The sponsor gets the finished transaction, never the seed or the record.

## Workflow

Run these from this skill's folder. Steps 1 to 3 need no key.

### 1. Set up the client

```bash
npm i --ignore-scripts @modelcontextprotocol/sdk@^1.32.2     # for scripts/call.mjs
cat > mcp.json <<'EOF'
{ "mcpServers": { "nightgate": { "command": "npx", "args": ["-y", "@odatano/nightgate-mcp@=0.26.0"] } } }
EOF
node scripts/call.mjs mcp.json nightgate get_board_status '{}' 4
```

`@=` pins the exact version; without a pin `npx` starts whatever it cached last. The first start downloads the Midnight runtime (tens of seconds). In the answer, check `version` against the table above and `sponsorsReady` above 0. If the first call times out, repeat it.

In an MCP host, use the same `command` and `args`. Claude Code: `claude mcp add nightgate -- npx -y @odatano/nightgate-mcp@=0.26.0`, started from a shell that already has the key. `--env ODATANO_ACCESS_KEY=...` works too, but leaves the key in your shell history.

### 2. Verify a real record

You need a record that exists. halfhand.dev publishes its shop's receipts with their anchors, so take one of those. This writes its ids to `real.json`, and the same ids with one hash character changed to `fake.json`:

```bash
node -e "fetch('https://halfhand.dev/payconfirm.json').then(r=>r.text()).then(t=>{let a;JSON.parse(t,(k,v)=>{if(!a&&v&&v.event==='receipt_anchored'&&v.network==='preprod')a=v;return v});if(!a)throw Error('no anchored receipt in the feed');const h=a.receipt,c={contractAddress:a.vault,attesterId:a.attesterId,payloadHash:h},w=(f,o)=>require('fs').writeFileSync(f,JSON.stringify(o));w('real.json',c);w('fake.json',{...c,payloadHash:(h[0]==='0'?'1':'0')+h.slice(1)});console.log('wrote real.json and fake.json')})"
node scripts/call.mjs mcp.json nightgate verify_attestation "$(cat real.json)" 3
```

Expect `verified: true` and `attested: true`. `contentRootOk` and `schemaOk` are `false` because you passed no root: normal for a plain hash. If the feed is gone, ask any record's owner for the vault, `attesterId` and `payloadHash`.

The same check over plain HTTP, for anyone without the MCP:

```bash
B=https://api.preprod.odatano.dev/odata/v4/midnight-verify
Q=$(node -p "const r=require('./real.json');Object.entries(r).map(([k,v])=>k+\"='\"+v+\"'\").join(',')")
curl -s "$B/verifyAttestation($Q)"
# optional, inside the brackets: ,contentRoot='<64 hex>',schemaId='<64 hex>',contractName='attestation-vault-32'
```

Both routes are answered by the same gateway. They are two doors to one reader, not two independent witnesses.

### 3. Run the control

```bash
node scripts/call.mjs mcp.json nightgate verify_attestation "$(cat fake.json)" 3
```

It must say `verified: false` and `attested: false`. A verifier you have never seen say no is not tested.

**No access key? Stop here** and say what you checked. A keyless `anchor_document` does not fail fast (see Troubleshooting).

### 4. Give the agent its own seed

This writes a seed to `.env` without printing it, and refuses if one is there (a second would silently change the agent's identity):

```bash
node -e "const fs=require('fs');if(fs.existsSync('.env')&&/^NIGHTGATE_SEED_HEX=/m.test(fs.readFileSync('.env','utf8'))){console.error('.env already has a seed; not replacing it');process.exit(1)}fs.appendFileSync('.env','NIGHTGATE_SEED_HEX='+require('crypto').randomBytes(64).toString('hex')+'\n',{mode:0o600});fs.chmodSync('.env',0o600)"
```

Back it up offline and keep `.env` out of git. If you lose it, the agent can never sign as itself in that vault again.

Nothing reads `.env` by itself: the lines below pass it with `node --env-file=.env`, so only that process and the server it starts see it. Skip that and the server makes its own seed in `~/.nightgate-mcp/seed`, shared by every NIGHTGATE server of that machine user. Don't `export` the seed.

The person adds their key to the same file as `ODATANO_ACCESS_KEY=...`, or sets it in the shell that runs these lines. Never ask for the key in chat, and never print it.

### 5. Anchor

```bash
node --env-file=.env scripts/call.mjs mcp.json nightgate get_usage '{}' 2        # free: what the key has left
H=$(node -e "console.log(require('crypto').createHash('sha256').update(require('fs').readFileSync(process.argv[1])).digest('hex'))" record.json)
V=<64 hex>        # the vault: the preprod address under "Sandbox vaults" in NIGHTGATE-MCP docs/tools.md, or your own
set -o pipefail   # keep call.mjs's exit code through tee
node --env-file=.env scripts/call.mjs mcp.json nightgate anchor_document "{\"payloadHash\":\"$H\",\"contractAddress\":\"$V\",\"idempotencyKey\":\"$(date -u +%F)-${H:0:16}\"}" 15 | tee anchor.json
```

- **Fix the record's bytes first** (stable key order, one saved file). A re-serialized record hashes differently tomorrow.
- **Always pass an `idempotencyKey`** built from the date and the payload hash, and write it down. After a timeout or `pending`, run the same line with the same key: it finds the job already started. Without one, a new process pays for a second anchor.
- **Always pass `contractAddress`.** Without it the write goes to the shared sandbox vault.
- **The first run of a seed is slow.** On 0.24.1 it took 337 s: 282 s of setup, 16 s of proving, 30 s to settle. ODATANO says one to two minutes after that. Progress arrives every 5 s.
- **Success is `status: succeeded` with `chainStatus: success`.** The answer has `attesterId`, `txId` (the ledger's identifier), `txHash` (the hash explorers show), `timings` and `check`. If this call created a seed file, `seed` names the file, not the seed.

### 6. Verify your anchor, then run the control on it

```bash
jq -e .check.args anchor.json >/dev/null && node scripts/call.mjs mcp.json nightgate verify_attestation "$(jq -c .check.args anchor.json)" 5
```

If the anchor failed, `anchor.json` holds an error and the line stops there. Then change one character of the `payloadHash` in those arguments and verify again: it must say false. If a verify straight after the anchor says `attested: false`, wait a few seconds and ask again: the gateway's indexer can lag the newest block.

Keep a receipt: the record, `payloadHash`, `attesterId`, vault, `txId`, `txHash`, and the client and gateway versions (the id names changed at gateway 0.47).

## Hash or content root

- **Plain hash** (steps 5 and 6): the whole record becomes one sha256. For a report, a note, or a prediction you reveal later.
- **Content root:** `prepare_document_proof` puts each field in a salted tree, and `anchor_document` with its `payloadHash`, `contentRoot` and `schemaId` anchors both, in two transactions. Later you can prove one field without showing the rest. `txId` and `txHash` are the root's; `anchorTxId` and `anchorTxHash` are the hash's.

**The salts are private.** Store the `opening` with the record, mode 600, never on chain or in a repo. Lose it and only the whole record can be proven. Field order is part of the tree: fix the list once.

**A verify checks the root only if you pass `contentRoot` and `schemaId`.** Then read `verified` as "everything you passed matched" and `attested` as "the hash is there".

## Your own vault

Start on the sandbox vault. An agent's own vault is one sponsored deploy (see [references/library.md](references/library.md)). After that:

- Pass `contractAddress` on every call. The MCP server does not read `NIGHTGATE_VAULT`.
- A vault is sponsored only for the key that deployed it. Ask ODATANO before you switch keys.
- Vaults deployed since ledger 9 on `attestation-vault` or `attestation-vault-32` keep working on NIGHTGATE 0.49: ODATANO says their verifier keys did not change.

**Unattended, every day:** [references/daily-ledger.md](references/daily-ledger.md).

## Troubleshooting

| Message or sign | Do |
|---|---|
| `404 Invalid resource path "...verifyAttestationState"` | The client is older than gateway 0.47. Use the version table above |
| `EraMismatchError`, or a write fails while verify works | The client's compact-runtime is not the gateway's. Use the version table above |
| `NIGHTGATE request failed with HTTP 401` on a write | No key, or a bad one, reached the server. The message comes late: on 0.26.0 without a key, `anchor_document` made a seed, downloaded 323 MB and said this after 5 minutes. Set the key before any write |
| `get_usage needs a key: set ODATANO_ACCESS_KEY` | Same cause, said at once |
| `sponsorsReady: 0`, or a job ends `SPONSOR_DUST_UNAVAILABLE` | No sponsor can pay now. If the job has no `txId`, nothing was sent: run it again later with the same arguments |
| `failed` with `CHAIN_EXECUTION_FAILED` | On chain but not applied, usually because another call changed the vault in that block. Run the tool again: it rebuilds. Never resend the same bytes |
| Any other `failed` job **with** a `txId` | It may be on chain. Run `check` before you run the tool again. The answer's `next` field says which case you have |
| `pending`, or your client gave up | Not a verdict. Run the same call with the same `idempotencyKey` |
| `Idempotency key '...' was already used with a different request payload` | The payload changed. Build the key from the date and the hash, not the date alone |
| `Request timed out after 1m00s` in the MCP Inspector CLI | It ignores progress and stops every write at 60 s. Use `scripts/call.mjs` |
| `compiledArtifactRef is renamed to contractName`, `sha256 is renamed to payloadHash` | Old argument names. The message gives the new one |
| `name the record: attesterId + payloadHash, or documentId` | The hash alone is not enough. A record belongs to its attester |
| `contentRootOk: false` on a good anchor | You passed no `contentRoot` and `schemaId`, or it is a plain hash |
| `expected instance of ...` | Two copies of a Midnight wasm package. `npm ls @midnightntwrk/ledger-v9` must show one; fix with `npm dedupe` |
| `refusing to sponsor: contract <id> is not in the allow-list` | A vault deployed with another key (seen October 2026). Ask ODATANO to add it |
| The attester id is not the one you expected | The server used another seed. See step 4 |
| The server refuses to start and names `NIGHTGATE_TX_DIR` | That folder also holds the seed or the swap state. Give it one of its own (nightgate-mcp 0.25.0 and later) |

What each release renamed or broke: [references/versions.md](references/versions.md).

## Tested with

- **2026-12-21, no key:** nightgate-mcp 0.26.0, nightgate-tx 0.28.0, gateway 0.49.1, Midnight preprod (ledger 9), Node 26.14.0, macOS arm64. Steps 1 to 3, a made-up root, both old argument names and the install.
- **2026-11-26, with a key:** nightgate-mcp 0.24.1, nightgate-tx 0.26.1, gateway 0.47.5, preprod. Anchor, verify and control. Cost: 14 metered calls, all from the key's free daily allowance (`freeToday` went 200 to 186, `unitsLeft` did not move).
- **Not tested:** any write on 0.26.0, preview, mainnet, Windows.

Underneath, nightgate-tx 0.28.0 pins Midnight.js 6.0.0, compact-js 6.1.0, compact-runtime 0.22.0 and ledger-v9 1.0.2. Every run is in `built-against.json` and [references/versions.md](references/versions.md).

## Network calls and what it runs

- **`api.preprod.odatano.dev`:** sponsor status, verify and usage; with a key, chain reads, prover keys (323 MB on the first write, kept in the system's temp folder; `NIGHTGATE_ZK_CACHE_DIR` moves them) and the sponsored transaction. ODATANO sees your key, your attester id and the hashes you send. It does not see the record or the seed.
- **`halfhand.dev`:** one public file, for the example record in step 2.
- **The npm registry:** `npm i --ignore-scripts` for the MCP SDK, and `npx` for `@odatano/nightgate-mcp` and its dependencies, whose code then runs on your machine with your seed.
- **Library path only:** an indexer, node or proof server, if you configure one.
- **Files it writes:** `mcp.json`, `real.json`, `fake.json`, `.env`, `anchor.json` and `node_modules` here; `~/.nightgate-mcp/` if you give it no seed.
- **`scripts/call.mjs`** starts the server in `mcp.json` with `PATH`, `HOME`, the npm and Node basics and your `ODATANO_*` and `NIGHTGATE_*` variables. No other variable in your shell reaches it.
- No telemetry from this skill. **A write is public and permanent:** the hash, the attester id and the time stay on Midnight.

## Related skills

- [dust-wallet](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/dust-wallet): the other way, a wallet that pays its own fees.
- [safe-logs](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/safe-logs): keep keys out of the logs of an unattended job.
- [sealed-count-proof](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/sealed-count-proof): when you must prove something about sealed values, not only that a record existed.
- In MIDSKILLS: `dust-gas-sponsorship` (how sponsorship works, running your own sponsor, and where NIGHTGATE fits), `midnight-transactions`, `midnight-common-errors`.
- From ODATANO: [NIGHTGATE](https://github.com/ODATANO/NIGHTGATE), [NIGHTGATE-MCP](https://github.com/ODATANO/NIGHTGATE-MCP) (`docs/tools.md`, `docs/configuration.md`, CHANGELOG), and [AGENT_MS](https://github.com/maxalexweber1/AGENT_MS), Max's own agent on the library.
