# dust-wallet skill

Teaches an AI agent to set up a Midnight wallet that pays its own fees: make a seed, fund it from the faucet, sync, register its NIGHT for DUST once, wait for spendable DUST, and prove it with one small transaction, and know what a call costs. Ledger 9 stack (wallet SDK 2, ledger-v9). Preview, or Preprod with your own node and indexer; mainnet is refused.

## Quick start (5 minutes; only the install needs the internet)

From this folder, into a copy (the skill's own folder stays clean):

```sh
cp -R scripts ~/dust-wallet && cd ~/dust-wallet    # a folder that doesn't exist yet
npm ci --ignore-scripts               # the locked tree, no install scripts
node dust-wallet.mjs self-test        # self-test: 80 ok, 0 failed (offline; it runs before npm ci too)
node sim-test.mjs                     # sim-test: 10 ok, 0 failed (10 to 20 seconds: both sending commands, on an in-memory ledger)
```

`init` and `address` need no network either. Everything else about a real wallet needs a node and indexer address for Preview or Preprod and a faucet request: SKILL.md, steps 2 to 8. It refuses mainnet.

**Runs on:** wallet SDK 2.0.1, ledger-v9 1.0.2, `@polkadot/api` 16.5.6, ws 8.23.4, measured on macOS arm64. On 2026-12-24, 0.2.2 on Node 26.15.1: the locked install and both tests above. On 2026-12-21, 0.2.0 on Node 26.14.0: a funded run on Preview and on Preprod (our own node and indexer): faucet, first sync (12 and 16 min), registering NIGHT, spendable DUST, and one small transaction the wallet paid for itself. The install and both tests of 0.2.0 also passed in a clean Linux container (Debian 12, arm64, Node 22.23.5). Its record: [`built-against.json`](built-against.json).

| File | For |
|---|---|
| `SKILL.md` | The agent: when to use it, the steps, safety rules, what to report |
| `scripts/dust-wallet.mjs` | One command per step: `init`, `address`, `balance`, `dust` (dry run), `dust --send`, `fee-test` (dry run), `fee-test --send`, `self-test` |
| `scripts/sim-test.mjs` | Registration and the fee test on the wallet SDK's in-memory ledger, no network |
| `scripts/package.json` | The pinned versions it was tested with |
| `references/flow.md` | The states a wallet goes through, timings, files |
| `references/errors.md` | Errors and what to do |
| `references/cost.md` | Fees, measuring cost per call, paying a contract call from this wallet |
| `references/endpoints.md` | Node, indexer, faucets, proof server, Preprod after 30 December 2026, and keeping keys out of logs |
| `references/hall-cage.md` | The same pattern in a public project, at a pinned commit |

## Where it plugs in

It works alone. In a house's electrical panel this would be **the generator**: it makes the power that everything on the chain runs on, and it needs nobody else's.

- **Takes in:** a node and an indexer address, and test NIGHT from a faucet.
- **Hands on:** a wallet with DUST in it, and what a call costs. Your own code pays with it: [`references/cost.md`](references/cost.md#paying-a-contract-call-from-this-wallet).
- **Doesn't cover:** what your contract does with the call it paid for.

## If your AI works with it

- **How it works:** `references/flow.md`, the states a wallet goes through.
- **What the settings change** (in `.env`). *`DUST_FEE_OVERHEAD`:* lower makes each call cheaper, and a call can then be refused when the price moves while you prove. *`DUST_PER_CALL`:* only changes the "about N calls" line. *`DUST_WAIT_MIN`:* how long `dust --send` waits. More NIGHT registered means more DUST, and a higher ceiling for it.
- **Better from worse:** better is less DUST spent per call that lands, with no call refused for its fee. Compare what was spent with what the ledger required; `fee-test --send` prints both.
- **Never loosen these:** the mainnet refusal, the lock (one process per wallet), and the send guard's `pending.json`. Never print the seed. Before a retry, look whether the first one landed.

**Needs:** Node 22+, a node and indexer for the network (Preview has Midnight-hosted ones, no key; Preprod needs your own, or a provider's; the script has no default), and a faucet request (a web page). No account with us, no keys from us.

**Status:** tested (2026-12-24). See the table in the [halfhand-skills README](https://github.com/Beo-Halfhand/halfhand-skills#skills).

Try it, and tell us what broke: [open an issue on GitHub](https://github.com/Beo-Halfhand/halfhand-skills/issues/new?template=tried-a-skill.yml).
