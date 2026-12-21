# Cost per call

## The units

- **DUST** is counted in SPECK: 1 DUST = 10^15 SPECK.
- **NIGHT** is counted in STAR: 1 tNIGHT = 10^6 STAR.
- Fees are paid in DUST only. NIGHT is never spent on a fee; it generates the DUST.

## What a transaction costs

Three parts:

1. **The fee the ledger requires.** It depends on the transaction's size, the circuit and how busy the network is. The indexer shows it on every transaction as `fees { paidFees }`, in SPECK.
2. **A margin for a rising price** (`feeBlocksMargin`, 5 blocks here): the SDK works the fee out as if the price had gone up for five blocks.
3. **A fixed amount on top** (`additionalFeeOverhead`). Default 0.3 DUST, the value in Midnight's own wallet guides.

**The added parts are spent, not returned.** A DUST spend has no refund: the wallet declares an amount and that amount is gone, whatever the ledger needed. (A first registration is the exception.) An earlier version of this page said the opposite; that was wrong.

What the ledger required, from the public chain on 21 December 2026:

| Network | Sample | Contract calls: median (range) |
|---|---|---|
| Preprod | 33 calls in the newest 100 blocks | 0.27 DUST (0.09 to 1.37) |
| Preview | 43 calls in the newest 1,000 blocks | 0.38 DUST (0.06 to 3.75) |

This skill's own fee test (a 1 tNIGHT transfer to itself) on 21 December 2026: the ledger required 0.547 DUST and the wallet spent 0.984 on Preview and 0.985 on Preprod, 0.3 of it the overhead.

So with the margin and the default overhead, plan on roughly **0.8 DUST a call**, and measure yours.

## Making it cheaper

`DUST_FEE_OVERHEAD=0.05` (in `.env`) adds 0.05 DUST instead of 0.3. The trade: with too little on top, a transaction can be refused when the price moves up while you prove. A refusal costs nothing; you build it again. `0` is refused by the script: in our own runs a quiet chain's fee rounded to 0, and the node refused that transaction (`Custom error: 117`, `NotNormalized`).

## Measure your own

The quick way: `fee-test <name>` (dry run) prints the fee of a small transfer, and `--send` prints what it spent next to what the ledger required.

In your own call path, before you balance the transaction:

```js
// w.wallet is the WalletFacade from openWallet()
const fee = await w.wallet.estimateTransactionFee(tx, { ttl });   // SPECK: what the wallet will declare, its own payment, the margin and the overhead included
console.log(`fee ${(Number(fee) / 1e15).toFixed(4)} DUST`);
```

`calculateTransactionFee(tx)` is a different number: it leaves out the wallet's own fee payment, so it reads low. Log the measured fee per call for a day, then set `DUST_PER_CALL` to the median so `balance` prints an honest "about N calls".

## Paying a contract call from this wallet

The script stops at "DUST READY". To pay for your own contract calls, import its `openWallet()` (sync, save) and `submitOnce()` (importing the file doesn't run the command line), and let the facade balance your call's transaction with DUST:

```js
import { config, filesOf, lock, openWallet, submitOnce } from './dust-wallet.mjs';
const c = config(), f = filesOf('fees'), release = lock(f);
const w = await openWallet(f, c);   // w.wallet is the WalletFacade; w.open is an earlier transaction that may still land
```

```js
const until = Date.now() + 10 * 60_000;
const recipe = await w.wallet.balanceFinalizedTransaction(yourFinalizedTx, { ttl: new Date(until), tokenKindsToBalance: ['dust'] });
const tx = await w.wallet.finalizeRecipe(recipe);
await submitOnce(c, w, tx, { kind: 'my call', until: until + 5 * 60_000 });   // never resend blind
```

`submitOnce` leaves a `pending.json` note until the transaction is known to have landed. The next `submitOnce` or `openWallet` looks it up first: if it landed, it moves to `sent.json` and the new one goes out; if it may still land, the new one is refused with nothing sent, and its coins are freed again (unless it is that same transaction). So one wallet sends one transaction at a time, and a retry loop around it can't pay twice.

With Midnight.js, a wallet provider built on the same facade does this for you. hall-cage's `scripts/l9-cage.mjs` (`providersFor`) shows one way: [hall-cage.md](hall-cage.md).

## How long DUST lasts

From Midnight's DUST docs (ledger parameters at the time of writing; each network keeps its own and governance can change them):

- Each registered NIGHT coin backs a DUST balance that grows in a straight line, at `generationDecayRate` (8,267 SPECK per STAR per second), up to a cap of `nightDustRatio` (5 DUST per NIGHT). Time to cap is the same for any amount: about one week.
- Example: a faucet drop of 5,000 tNIGHT generates about 0.041 DUST a second (about 3,570 DUST a day, roughly 4,500 calls a day at 0.8 DUST), up to a cap of 25,000 DUST.
- **Spending the NIGHT starts decay**, at the same rate, even a transfer to yourself or one that returns change. The NIGHT that comes back gets a fresh DUST balance starting from zero. `fee-test --send` does exactly that to one coin, so it sends one per wallet; `--again` sends another. Otherwise don't move a fee wallet's NIGHT around; if you must, run `dust --send` afterwards for any new coins.
- Read the live parameters from the network rather than trusting these numbers: see [Managing DUST for transaction fees](https://docs.midnight.network/guides/manage-dust) in the Midnight docs.
