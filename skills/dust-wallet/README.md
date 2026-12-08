# dust-wallet skill

Teaches an AI agent to set up a Midnight wallet that pays its own fees: make a seed, fund it from the faucet, sync, register its NIGHT for DUST once, wait for spendable DUST, and know what a call costs. Ledger 9 stack (wallet SDK 2, ledger-v9). Preview, or Preprod with your own indexer; mainnet is refused.

## Quick start (5 minutes, offline)

From this folder:

```sh
cd scripts
npm ci --ignore-scripts               # the locked tree, no install scripts
node dust-wallet.mjs self-test        # self-test: 34 ok, 0 failed (offline; it runs before npm ci too)
```

That is all that runs without a network. A real wallet needs a node and indexer address for Preview or Preprod and a faucet request: SKILL.md, steps 2 to 6. It refuses mainnet.

**Runs on:** wallet SDK 2.0.1, ledger-v9 1.0.2, `@polkadot/api` 16.5.6, ws 8.23.1, Node 22.23.5, Debian 12: the locked install and the offline self-test (34/34), measured 2026-12-07; `init`, `address`, and a first sync on Preview with an unfunded wallet (6 min 26 s), measured 2026-11-30 on the build before the self-test grew to 34. Funding, registering NIGHT and spendable DUST were last run on wallet SDK 2.0.0 and ledger-v9 1.0.0 (Preview, 13 November); Preprod not yet. Its record: [`built-against.json`](built-against.json).

| File | For |
|---|---|
| `SKILL.md` | The agent: when to use it, the steps, safety rules, what to report |
| `scripts/dust-wallet.mjs` | One command per step: `init`, `address`, `balance`, `dust` (dry run), `dust --send`, `self-test` |
| `scripts/package.json` | The pinned versions it was tested with |
| `references/flow.md` | The states a wallet goes through, timings, files |
| `references/errors.md` | Errors and what to do |
| `references/cost.md` | Fees, measuring cost per call, paying a contract call from this wallet |
| `references/endpoints.md` | Node, indexer, proof server, and keeping keys out of logs |
| `references/hall-cage.md` | The same pattern in a public project, at a pinned commit |

**Needs:** Node 22+, a node and indexer for the network (Preview has Midnight-hosted ones, no key; Preprod needs your own or an old Blockfrost token; the script has no default), and a faucet request (a web page). No account with us, no keys from us.

**Status:** in development. See the table in the [halfhand-skills README](https://github.com/Beo-Halfhand/halfhand-skills#skills).
