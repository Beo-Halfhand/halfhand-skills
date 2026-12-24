# Endpoints

The script needs the first three, for the same network; the fourth is optional:

| Variable | What | Scheme |
|---|---|---|
| `MIDNIGHT_NODE_WS` | A Midnight node's RPC websocket. Used for the relay (sending) and for the node's metadata | `wss://` (or `ws://` locally) |
| `MIDNIGHT_INDEXER` | The Midnight indexer's GraphQL endpoint | `https://` (or `http://` locally) |
| `MIDNIGHT_INDEXER_WS` | The same indexer's GraphQL websocket. The wallet syncs over it | `wss://` (or `ws://`) |
| `MIDNIGHT_PROOF_SERVER` | Optional. A Ledger 9 proof server | `http://host:port` |

There is no default and no public fallback in the script. That is deliberate: a script that quietly falls back to some public endpoint can end up on the wrong network or a dead host without saying so.

Public endpoints have moved and been retired before. Check Midnight's [Networks and environments](https://docs.midnight.network/guides/networks-and-environments) page first: if it names a provider this file doesn't, believe that page. (It still named Blockfrost for Preprod on 21 December 2026, nine days before Blockfrost closes it.) Midnight's docs can answer a script with a 429 security check: try the page's `.md` form (`…/networks-and-environments.md`), or ask a person to open it. Don't try to get past the check.

## Preview: no key

Midnight hosts these. On 21 December 2026 the node and the indexer answered without a key, and a wallet synced over them.

```sh
MIDNIGHT_NETWORK=preview
MIDNIGHT_NODE_WS=wss://rpc.preview.midnight.network
MIDNIGHT_INDEXER=https://indexer.preview.midnight.network/api/v4/graphql
MIDNIGHT_INDEXER_WS=wss://indexer.preview.midnight.network/api/v4/graphql/ws
```

## Preprod from 31 December 2026

There is no keyless public endpoint. Midnight's own Preprod hosts are retired: on 21 December 2026 both `indexer.preprod.midnight.network` and `rpc.preprod.midnight.network` answered HTTP 410. Three ways, in the order we'd try them:

**1. Do it on Preview.** If you don't need Preprod itself, this costs nothing and needs no account.

**2. Your own node and indexer.** The only way with no third party and no request limit. Midnight documents the [node](https://docs.midnight.network/nodes); the indexer is [midnight-indexer](https://github.com/midnightntwrk/midnight-indexer). Use the versions the [compatibility matrix](https://docs.midnight.network/relnotes/support-matrix) lists for Preprod, and let both catch up before you sync a wallet. Plan for it: this is a server job, with its own disk space and hours or more of syncing the chain before a wallet can use it. Midnight's node follows Cardano too: [midnight-node-docker](https://github.com/midnightntwrk/midnight-node-docker) runs it with a Cardano node, cardano-db-sync and PostgreSQL. Then, with the ports you gave them:

```sh
MIDNIGHT_NETWORK=preprod
MIDNIGHT_NODE_WS=ws://127.0.0.1:9944
MIDNIGHT_INDEXER=http://127.0.0.1:8088/api/v4/graphql
MIDNIGHT_INDEXER_WS=ws://127.0.0.1:8088/api/v4/graphql/ws
```

This is the way we tested Preprod.

**3. A provider that serves Midnight Preprod.** On 21 December 2026 we found one that takes new accounts for both the indexer and the node: **Demeter**, by TxPipe ([its Midnight page](https://demeter.run/docs/midnight)). It is in beta with no SLA. **We haven't run this skill on it.** From its page: create two ports on `midnight-preprod`, *Midnight GraphQL* and *Midnight RPC*, each with its own key. The key goes in the host name, because this wallet can't add a header to a websocket:

```sh
MIDNIGHT_NETWORK=preprod
MIDNIGHT_NODE_WS=wss://<rpc key>.midnight-preprod.midnight-rpc-m1.dmtr.host/
MIDNIGHT_INDEXER=https://<graphql key>.midnight-preprod.midnight-graphql-m1.dmtr.host/api/v4/graphql
MIDNIGHT_INDEXER_WS=wss://<graphql key>.midnight-preprod.midnight-graphql-m1.dmtr.host/api/v4/graphql/ws
```

Mind its limits: **every event a subscription delivers counts as one request**, and going over closes the socket (code 1008). The RPC port takes at most 64 KiB per WebSocket message: fine for this skill's transactions, but a large contract transaction could hit it. A first sync on 21 December 2026 was about 510,000 events. At the free tier's 300 a minute that is about 28 hours, and more than its 432,000 a day; at 1,200 a minute (Flexible, $0.30 per 100,000) about 7 hours and $1.50; at 3,000 a minute (Pro I, $50 a month) about 3 hours. The wallet doesn't pace itself, so expect the socket to be closed along the way; whether it recovers by itself there is one of the things we haven't tried. The script saves a first sync every 3 minutes and goes on from there, so a sync that is cut off isn't lost: run `balance` again when the limit resets. After the first sync, a daily one is small. Demeter also says it refuses the indexer's `connect` and `shieldedTransactions` operations; wallet SDK 2.0.1 doesn't use them to sync.

Other providers exist for one half: on 21 December 2026 the listings we saw for Ankr offered a Midnight node, with no indexer. You need both.

### If you still have a Blockfrost project

Blockfrost [is shutting down](https://blog.blockfrost.io/blockfrost-is-shutting-down): no new accounts since 1 December 2026, Preprod closes on **30 December 2026**, Mainnet on 31 January 2027. Midnight's docs still named it as the Preprod provider on 21 December. If your *Midnight Preprod* project still answers, its URLs are the ones on Midnight's page, with `?project_id=<your token>` at the end of each. Move before the 30th.

### Changing provider

**A saved state doesn't move between indexers.** Each indexer numbers its events itself, so a wallet restored against another one fails with errors such as `values inserted non-linearly into dust generation tree`. The script remembers which indexer host made `state.json` (as a hash) and refuses another. A file saved before version 0.2.0 has no such mark and is taken as it is. Move `state.json` away and run `balance`: it is a new first sync. The seed, the address, your tNIGHT and your registration are on chain or in the seed, so nothing is lost.

## Faucets

| Network | Faucet page |
|---|---|
| preview | https://faucet.preview.midnight.network/ (Midnight's own) or https://midnight-tmnight-preview.nethermind.dev/ |
| preprod | https://faucet.preprod.midnight.network/ (Midnight's own) or https://midnight-tmnight-preprod.nethermind.dev/ |

All four are listed on Midnight's "Networks and environments" page, and all four answered on 21 December 2026. They're web pages with no documented API, so plan on a person. Midnight's [funding guide](https://docs.midnight.network/guides/acquire-tokens) says each request gives 5,000 tNIGHT, asks you to complete a captcha, and is limited per address per day (`Reached maximum number of requests`). On 30 November 2026 we saw a human check on both Nethermind pages; we haven't looked again since, and we haven't yet funded a wallet from Midnight's own two: ours came from Nethermind's, so try that one first.

## Keys in URLs

A provider's key in a URL is a **credential**, wherever it sits: the query (`?project_id=`), the path, or the host name. Treat the whole URL as a secret:

- Keep it in `.env` (mode 600), listed in `.gitignore`. Never in code, a README, an issue, or a screenshot.
- The script prints only the host. It masks `project_id=`, `api_key=`, `key=`, `token=`, `secret=` query values, `user:pass@`, bearer tokens, bare provider ids and Demeter's keys in all output, library errors included, and crashes too when you use the command line (a script that imports it needs its own handler for uncaught errors). It also takes the exact keys out of the three URLs you gave it and hides those wherever they turn up (path parts, query values, a long host label). It leaves alone parts under 6 characters and the plain words `preprod`, `preview`, `testnet`, `devnet`, `midnight`, `indexer`, `public`, `node`, `graphql` and `subscription(s)`. A key of fewer than 24 characters in the host name of a provider other than Demeter could still show, and other tools you run alongside it might not mask at all.
- Watch your request quota. A first sync is large. If several jobs share one key, give the sync a quiet time of day, or ask the provider for a second key.

## Proof server

Without `MIDNIGHT_PROOF_SERVER`, the wallet proves in-process with WASM. That needs no server, and was enough for registration and for small contract calls in our runs. It fetches the proving files it needs from `https://srs.midnight.network` on each run (about 2 MB for a DUST spend, plus public parameters of up to a few MB; the SDK checks each file against a built-in hash). A **first registration needs no proof at all**. For heavier circuits, or many calls, run a proof server whose version matches the network's ledger (9.0.2 for Ledger 9 on 21 December 2026) and point the variable at it. It sees the private inputs of what it proves, so run your own.
