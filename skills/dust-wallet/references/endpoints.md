# Endpoints

The script needs three, for the same network:

| Variable | What | Scheme |
|---|---|---|
| `MIDNIGHT_NODE_WS` | A Midnight node's RPC websocket. Used for the relay (sending) and for the node's metadata | `wss://` (or `ws://` locally) |
| `MIDNIGHT_INDEXER` | The Midnight indexer's GraphQL endpoint | `https://` (or `http://` locally) |
| `MIDNIGHT_INDEXER_WS` | The same indexer's GraphQL websocket. The wallet syncs over it | `wss://` (or `ws://`) |
| `MIDNIGHT_PROOF_SERVER` | Optional. A Ledger 9 proof server | `http://host:port` |

There is no default and no public fallback in the script. That is deliberate: a script that quietly falls back to some public endpoint can end up on the wrong network or a dead host without saying so.

## Where to get them

Midnight's "Networks and environments" docs list them. Check there too, because public endpoints have moved and been retired before. On 1 December 2026, though, those docs still said to create a Blockfrost project for Preprod, and a new user can no longer do that (see below).

**Preview: Midnight-hosted, no key. Start here.** On 1 December 2026 all three answered without a key: the node over its websocket, the indexer over https and over its websocket.

```sh
MIDNIGHT_NETWORK=preview
MIDNIGHT_NODE_WS=wss://rpc.preview.midnight.network
MIDNIGHT_INDEXER=https://indexer.preview.midnight.network/api/v4/graphql
MIDNIGHT_INDEXER_WS=wss://indexer.preview.midnight.network/api/v4/graphql/ws
```

**Preprod: no keyless public endpoints.** Midnight retired its own Preprod hosts on 9 October 2026. Blockfrost has served Preprod since, with a project token on every URL. On 1 December 2026 Blockfrost [announced it is shutting down](https://blog.blockfrost.io/blockfrost-is-shutting-down) and stopped taking new accounts. The announcement closes "Preprod" on 30 December 2026 and its last network on 31 January 2027, but it never names Midnight, so it doesn't say whether those dates cover Midnight Preprod.

- **If you already have a Blockfrost account with a *Midnight Preprod* project,** its token keeps working until Blockfrost closes that network. Don't count on it past 30 December 2026. (The announcement doesn't say whether an existing account can still add a project.) Append its token to each URL:

  ```sh
  MIDNIGHT_NETWORK=preprod
  MIDNIGHT_NODE_WS=wss://rpc.midnight-preprod.blockfrost.io?project_id=<your token>
  MIDNIGHT_INDEXER=https://midnight-preprod.blockfrost.io/api/v0?project_id=<your token>
  MIDNIGHT_INDEXER_WS=wss://midnight-preprod.blockfrost.io/api/v0/ws?project_id=<your token>
  ```

  A Preprod token doesn't work on Mainnet and the other way round. Free plans have a daily request cap: see "Keys in URLs" below.
- **If you don't,** run your own node and indexer (next), or use another provider that serves Midnight Preprod (on 1 December 2026 Midnight's docs named only Blockfrost). Until then, use Preview.

**Your own.** A node plus an indexer you run. Local URLs (`ws://127.0.0.1:…`) are fine.

## Faucets

| Network | Faucet page |
|---|---|
| preview | https://faucet.preview.midnight.network/ (Midnight's own) or https://midnight-tmnight-preview.nethermind.dev/ |
| preprod | https://midnight-tmnight-preprod.nethermind.dev/ |

Midnight's "Networks and environments" docs list both Preview pages (checked 1 December 2026). They're web pages with no documented API: paste the address, press "Request tokens". On 30 November 2026 both Nethermind pages showed a Cloudflare "Verify you are human" check before "Request tokens" (it stays disabled until a person passes it), so an agent can't fund a wallet on its own, browser tool or not: give the user the address and ask them. (On 13 November the Nethermind Preview page had no such check.) `faucet.preview.midnight.network` answered on 1 December 2026; we haven't yet used it to fund a wallet, so we don't know whether it has the same check.

## Keys in URLs

A provider's project id in a URL is a **credential**. Treat the whole URL as a secret:

- Keep it in `.env` (mode 600), listed in `.gitignore`. Never in code, a README, an issue, or a screenshot.
- The script prints only the host and masks `project_id=`, `api_key=`, `key=`, `token=`, `secret=` query values, `user:pass@` and bare provider ids in all output, library errors included. Other tools you run alongside it might not.
- Watch your request quota. A first sync from genesis makes many requests. If several jobs share one key, give the sync a quiet time of day, or ask the provider for a second key.

## Proof server

Without `MIDNIGHT_PROOF_SERVER`, the wallet proves in-process with WASM. That needs no server, and was enough for registration and for small contract calls in our runs. For heavier circuits, or many calls, run a proof server whose version matches the network's ledger (Ledger 9 at the time of writing) and point the variable at it.
