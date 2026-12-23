# Library path: `@odatano/nightgate-tx`

For your own Node scripts and unattended jobs. nightgate-tx is made by ODATANO; its README is the documentation. This page is what we noted on top.

**State on 2026-12-21:** 0.28.0 installed and its sources compared with 0.26.1. We have not built or sent a transaction with it from our own script. The MCP server's anchor of 2026-12-21 ran on it. Our last library anchors ran on 0.14.2 in October, before ledger 9.

## Install

```bash
npm i "@odatano/nightgate-tx@=0.28.0"
npm ls @midnightntwrk/ledger-v9 @midnightntwrk/ledger-v8
```

- Node 22.12 or later. 0.28.0 is for gateway 0.49.x; for gateway 0.47 and 0.48 use 0.27.x.
- **One copy of each ledger package.** A clean install of nightgate-mcp 0.26.0 (which pulls 0.28.0) holds one `ledger-v9` 1.0.2 and one `ledger-v8` 8.1.3. Two copies reject each other's objects: `expected instance of ...`. Fix with `npm dedupe`.
- **Two scopes, on purpose.** Midnight.js 6.0.0, `compact-js` 6.1.0, the ledgers and the wallet SDK are under `@midnightntwrk`. `compact-runtime` 0.22.0 is still under the older hyphenated scope. A second `compact-runtime`, 0.16.0, is installed under the alias `compact-runtime-ledger8`, for contracts built before ledger 9. That one is not a duplicate to remove.
- **Your own Midnight packages must match** its versions and scopes, or you get two copies.

## The shortest anchor

`example/anchor.mjs` in the package is the runnable one. It hashes a file, builds and proves the call, hands it to the sponsor and waits:

```bash
NIGHTGATE_URL=https://api.preprod.odatano.dev NETWORK=preprod VAULT="PASTE_THE_VAULT_ADDRESS" node --env-file=.env node_modules/@odatano/nightgate-tx/example/anchor.mjs ./record.json
```

It reads `ODATANO_KEY` and `SEED_HEX` (other names than the MCP server's), so put them in `.env` under those names. **`NETWORK` defaults to mainnet: set it.** Not run by us on 0.28.0.

The calls behind it: `createTxBuilder` → `prepareAttest` → `builder.buildSponsorable` → `connect(api).sponsorUnbound`. To verify: `connect({ baseUrl, servicePath: '/odata/v4/midnight-verify' }).verifyAttestation({...})`, no key.

## Your own vault

One sponsored deploy. [AGENT_MS](https://github.com/maxalexweber1/AGENT_MS), Max's own agent, has a deploy script (it asks for nightgate-tx `^0.28.0` on 2026-12-21; not run by us).

- Add a dry run that builds and proves the deploy and stops before the sponsor call. The first run downloads proving files and takes minutes.
- Guard against a second deploy: before you send, create a file that must not exist yet (flag `wx`) and flush it. If it is there already, stop. After the deploy, write the address into it. No answer, or a crash? The file stays: look whether the deploy landed before you remove it.
- Refuse to anchor when your vault address is unset, so nothing lands in the shared sandbox by accident.
- Check the address before the first write. A verify against a made-up address also answers `verified: false`, so a clean "false" does not prove the address.

## Notes that cost us time

- **Wait until the attest is visible before you build the next call.** A transaction built on stale state is refused, and a refused one can still cost the sponsor. A build waits up to 120 s for the gateway's state to catch up (`stateRetryMs`).
- **Batched calls:** 0.26.0 changed how proof segments are matched to circuits. A single anchor doesn't use that code. Retest batches.
- **Own indexer and node are optional.** Without them the chain is read through the API. There is no default node: ODATANO's docs say Midnight retired its hosted preprod and mainnet hosts.
- **Stale defaults in old code:** `api.nightgate.dev`, the public preprod indexer, and the sandbox vault from before ledger 9.
- **Logs leak.** An indexer URL can carry a provider key (`project_id=`). Mask it before a line reaches a terminal or a repo.
