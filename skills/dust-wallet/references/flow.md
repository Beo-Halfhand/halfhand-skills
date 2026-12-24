# The flow, step by step

## Three wallets in one

A Midnight wallet on wallet SDK 2 is three wallets behind one facade (`WalletFacade`), all derived from one seed (account 0, key index 0 for each role):

| Part | Holds | Role used |
|---|---|---|
| shielded | private tokens | Zswap |
| unshielded | NIGHT (tNIGHT on test networks), your funding address `mn_addr_<network>1…` | NightExternal |
| dust | DUST, the fee resource | Dust |

`WalletSeeds.fromMasterSeed(seed)` gives the three role keys. The unshielded key also signs the DUST registration.

## States a new wallet goes through

```
init ─► address file ─► faucet (user) ─► first sync (slow) ─► tNIGHT > 0, registered 0, DUST 0
      ─► dust (dry run) ─► dust --send ─► registration lands ─► DUST grows ─► DUST READY
      ─► fee-test --send (once) ─► FEE PAID
```

| What `balance` shows | Meaning | Next |
|---|---|---|
| tNIGHT 0 · NIGHT coins 0 | Not funded yet, or the faucet transfer hasn't been synced | Fund it; run `balance` again |
| tNIGHT > 0 · registered 0 · DUST 0 | Funded, not registered | `dust` (dry run), then `dust --send` |
| registered = coins · DUST 0 | Registered, DUST still accruing (or the dust side is behind) | Wait; run `balance` in a few minutes |
| registered = coins · DUST > 0 | Ready to pay fees | Use it |
| registered < coins | A new NIGHT coin arrived (another faucet drop, a payment). Change from your own transaction came back already registered on both networks; whether a coin from someone else does is untested | `dust` (dry run) says; `dust --send` registers just the new ones |

## Timings measured (Ledger 9)

| Step | Time |
|---|---|
| `init` / `address` | about 1 s (no network) |
| First sync, Preview | 12 min 58 s to 15 min 6 s on 24 December 2026 (five wallets); 12 min on 21 December; 6 min 26 s on 30 November; 65 s on 13 November, a week after the chain was relaunched |
| First sync, Preprod | 16 min on 21 December 2026, on our own node and indexer, with `skipLedgerV8DustHistory` (below). Without it, on a hosted provider in November: 1 h 40 min for one wallet, about 3 h for another |
| Later syncs from `state.json` | seconds to a few minutes, depending on how long since the last save |
| Registration: build | 2 s or less. A first registration needs no proof |
| Fee test: build and prove | 14 to 16 s, with the in-process prover (21 December 2026) |
| Registration: land on chain | 20 s from submit to SUCCESS on the indexer on Preview, 24 s on Preprod (21 December 2026) |
| First spendable DUST after registration | at once: DUST counts from the NIGHT coin's creation. 2.6 DUST for a 5,000 tNIGHT coin a minute old, then about 0.041 DUST a second |

## Why "synced" is awaited twice on a fresh wallet

On wallet SDK 2 a fresh wallet's first `waitForSyncedState()` can resolve while the dust part is still behind the Ledger 9 fork point. On that early view, NIGHT that is already registered can read as unregistered. The script waits five seconds and asks for a synced state again before it trusts the numbers, and before `dust --send` decides what to register.

## Skipping the old DUST history

Preprod ran ledger 8 before ledger 9. At the upgrade the chain wrote its DUST out again as ledger 9 events, so replaying the older ones gives a new wallet nothing. The script sets the SDK's `skipLedgerV8DustHistory`, which starts the DUST side at the upgrade. On 21 December 2026 that skipped the first 1,866,753 event numbers of 2,442,438. (Numbers, not a count: the DUST side then read about 369,000 events.) It touches fresh starts only, and the one thing it leaves out is the wallet's DUST *history* from before the upgrade. The shielded and unshielded sides still read everything. On Preview, a chain born on ledger 9, it changes nothing.

## A first sync that stops halfway

Every 3 minutes (`SYNC_SAVE_MIN`) a first sync saves what it has, marked as unfinished, and once more if it gives up for lack of progress. The next `balance` goes on from there. A `kill -9` loses at most those 3 minutes. The unfinished save is only a place to continue from: no balance is printed and nothing is sent until the sync is complete.

## What `dust --send` does

1. Picks the NIGHT coins without `meta.registeredForDustGeneration`.
2. `estimateRegistration(coins)` gives the fee.
3. `registerNightUtxosForDustGeneration(coins, verifyingKey, sign)` builds and signs the transaction. A first registration pays its fee from DUST the coins have already generated; if that isn't enough yet, the SDK throws `InsufficientDustForFeeError` with an estimate. When the estimate is `Reachable`, the script waits that long with `waitForGeneratedDust` and tries again.
4. `finalizeRecipe(recipe)` completes it.
5. `pending.json` is written with the transaction's id and the time after which it can no longer land. Then the bytes go to the node **once** (`author_submitExtrinsic`). A refusal before the pool releases the booking (`revert`), so nothing is spent. A lost reply is followed by 90 s of indexer checks, never by a resend.
6. The indexer is polled up to 4 minutes for the transaction's block and status. Once it has landed, it is written to `sent.json` and `pending.json` goes. If this process dies first, the next command looks the transaction up; until it landed or its time is up by the chain's own clock, every `--send` refuses.
7. Then it waits for DUST above 0 and prints `DUST READY`.

## What `fee-test --send` does

1. Builds a transfer of 1 tNIGHT from the wallet to its own address and prints the fee the wallet will declare. The dry run stops here and frees the coin.
2. Adds the DUST payment, signs, proves the DUST spend (seconds, in-process) and sends once, with the same `pending.json` guard.
3. Prints the block, the DUST spent and the fee the ledger required, waits up to 6 minutes for the wallet to see its own transaction, saves, and prints `FEE PAID` either way (if it hasn't seen it by then, the balance on that line is still the old one).
4. Run again with `--send`, it sends nothing: it shows the last one in `sent.json` that succeeded and prints `ALREADY PROVEN`. `--send --again` sends another, unless the same run has just found your last one on the chain.

## Files

```
.dust-wallet/            700
  <name>/                700
    seed                 600   64 hex characters. Never printed, never overwritten
    address              644   the funding address, safe to share
    state.json           600   the synced state (restores in seconds), tied to the indexer that made it. Holds no seed, but it does hold your coins and history: keep it private
    pending.json         600   only while a sent transaction may still land: its id, its kind and until when. Don't delete it to get past a refusal
    network              644   the network this wallet was made for; the script refuses the folder on any other
    sent.json            600   what this script sent and where it landed. It is why `fee-test --send` doesn't pay twice
    lock                 600   the pid of the process using the wallet; removed on exit, Ctrl-C and SIGTERM. After a kill -9 or a crash it stays behind, and the next run takes it over once that pid is gone
```

Losing `state.json` costs one first sync. Losing `seed` loses the wallet. Back up the seed the way you'd back up any key (offline, encrypted), not in the repo.
