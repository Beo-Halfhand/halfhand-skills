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

**The added parts are spent, not returned.** A DUST spend has no refund: the wallet declares an amount and that amount is gone, whatever the ledger needed. (A first registration pays differently, from the DUST its own coins have generated. On Preview on 21 December 2026 the dry run said 0.661 DUST and the chain recorded a fee of 0.289.) An earlier version of this page said the opposite; that was wrong.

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

The script registers a wallet and can send one small test payment; it doesn't pay for your contract calls. To pay for your own contract calls, import from it (importing the file doesn't run the command line; it does mask what your whole program prints, and once a wallet has been locked, Ctrl-C and SIGTERM end your program) and let the facade add the DUST payment to your call's transaction. **Give every call a fixed job id, and look the job up before you build it**:

```js
import { config, filesOf, lock, openWallet, sentOf, submitOnce } from './dust-wallet.mjs';

// One attempt. Call it again with the SAME jobId, a minute apart, until it says 'paid' or 'failed'.
let queue = Promise.resolve();   // one at a time: the lock stops another process, not a second call in this one
export const payAttempt = (jobId, buildCall) => { const mine = queue.then(() => attempt(jobId, buildCall)); queue = mine.catch(() => {}); return mine; };

async function attempt(jobId, buildCall) {
  const c = config(), f = filesOf('fees') /* your wallet's name */, release = lock(f), kind = `call:${jobId}`;
  let w;
  try {
    w = await openWallet(f, c);                               // syncs, and looks up an earlier transaction
    const past = sentOf(f).filter((x) => x.kind === kind);    // what landed for this job
    if (past.some((x) => x.status === 'SUCCESS')) return 'paid';
    if (past.length) return 'failed';                         // it landed but failed, and the fee is spent: a person decides
    if (w.open) return 'wait';                                // an earlier one may still land: build nothing
    const until = Date.now() + 10 * 60_000;
    const recipe = await w.wallet.balanceFinalizedTransaction(await buildCall(w), { ttl: new Date(until), tokenKindsToBalance: ['dust'] });
    const tx = await w.wallet.finalizeRecipe(recipe);
    await submitOnce(c, w, tx, { kind, until: until + 5 * 60_000 });
    return 'wait';                                            // sent; the next attempt says whether it landed
  } finally { await w?.wallet.stop().catch(() => {}); release(); }
}
```

If it throws, call it again later with the same id. Put a limit on that: after about 20 attempts a minute apart, stop and tell a person, because a mistake in your own `buildCall` never goes away by itself. Stopping is safe, and you can go on later with the same id. `'wait'` ends by itself: 15 minutes after an attempt began, its call can't land any more, and the next attempt that reaches the indexer builds it again. `buildCall` is yours: it returns your contract call as a finalized transaction, proved and without its fee payment, from your own contract tooling. **No contract call has been paid this way on a real network yet.** The order of the checks was tested offline, with stand-ins for the node and the chain.

**`submitOnce` alone doesn't stop a double payment.** It refuses a new transaction only while the earlier one may still land. Once that one has landed, the next one goes out. So a loop that catches an error, builds the call again and calls `submitOnce` can pay twice: the first reply was lost, but the transaction landed. An earlier version of this page said such a loop was safe; that was wrong. This skill's own `dust --send` and `fee-test --send` look up what already landed first, so they are not affected.

- **Take the job id from the job itself** (an order number), never from the time or a random number.
- **Keep `sent.json` and `pending.json`.** They are the memory of what was paid. The check covers this wallet folder only, and the folder depends on where the bot is started: set `DUST_WALLET_DIR` to a full path, on a line of its own in `.env`, so the bot and the commands use the same folder. Start the bot with `node --env-file=.env your-bot.mjs`. The wallet folder, and which keys to mask in what your program prints, are read once, when the script is imported. A bot that loads `.env` later, in its own code, looks in the default folder and can print a provider's key.
- **A wallet restored from the seed alone has forgotten what it paid.** The seed brings the money back, not `sent.json`. If you still have the old folder, copy `sent.json` and `pending.json` from it, too. If you don't, or the copy is older than the last payment, wait until 15 minutes after the old wallet last sent anything (a payment on its way isn't on the chain yet), and don't run any old job again before you have checked, in the contract's own state or on an explorer, that it wasn't paid.
- **Pay through this one function only.** Two calls at the same moment inside one bot are not stopped by the wallet's lock; the queue above does that.
- **After about ten attempts in one process** Node can print `MaxListenersExceededWarning`: each opening of the wallet adds its own exit handlers. It doesn't affect payments.
- **Where a second call would do harm, read the contract's own state first,** or have the contract refuse the second one.

With Midnight.js, a wallet provider built on the same facade can add the DUST payment for you, but it doesn't keep this record: the job check is still yours. hall-cage's `scripts/l9-cage.mjs` (`providersFor`) shows one way to build the provider: [hall-cage.md](hall-cage.md).

## How long DUST lasts

From Midnight's DUST docs (ledger parameters at the time of writing; each network keeps its own and governance can change them):

- Each registered NIGHT coin backs a DUST balance that grows in a straight line, at `generationDecayRate` (8,267 SPECK per STAR per second), up to a cap of `nightDustRatio` (5 DUST per NIGHT). Time to cap is the same for any amount: about one week.
- Example: a faucet drop of 5,000 tNIGHT generates about 0.041 DUST a second (about 3,570 DUST a day, roughly 4,500 calls a day at 0.8 DUST), up to a cap of 25,000 DUST.
- **Spending the NIGHT starts decay**, at the same rate, even a transfer to yourself or one that returns change. The NIGHT that comes back gets a fresh DUST balance starting from zero. `fee-test --send` does exactly that to one coin, so it sends one per wallet; `--send --again` sends another. Otherwise don't move a fee wallet's NIGHT around; if you must, run `dust --send` afterwards for any new coins.
- Read the live parameters from the network rather than trusting these numbers: see [Managing DUST for transaction fees](https://docs.midnight.network/guides/manage-dust) in the Midnight docs.
