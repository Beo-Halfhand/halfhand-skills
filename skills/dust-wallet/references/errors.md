# Errors and what to do

The lines below are what the script prints after `FAILED:` or on its own line for the notices (masked). Set `DEBUG=1` for more of the error object, still masked.

**A bot must read the line, not only the exit code.** Every `FAILED:` ends with 1, a dry run on an empty wallet included. A `usage:` line ends with 2, and Node's own `.env: not found` with 9. Exit 0 doesn't prove that a transaction landed: look for `SUCCESS`. And after `no spendable DUST after N min` the registration itself can have landed; `dust --send` again is safe, it skips what is registered.

The node's numbers can change between releases; [Node error codes](https://docs.midnight.network/nodes/error-codes) has the current list.

| Message | Cause | Do |
|---|---|---|
| `cannot reach the indexer at <host>` | Wrong URL, no network, or a missing or wrong key | Check the three endpoints and the key; see endpoints.md |
| … `(HTTP 410)` | The host is retired. Midnight's own Preprod hosts answer `ENDPOINT_DECOMMISSIONED` | Use other endpoints: endpoints.md |
| … `(HTTP 404)` | The host is right, the path isn't | The path ends in `/api/v4/graphql`; the websocket's adds `/ws` |
| … `(The operation was aborted due to timeout)` | It didn't answer within 15 seconds | Try again later, or another indexer |
| … `(fetch failed)` | The host name is mistyped, or nothing answers there | Check the spelling in `MIDNIGHT_INDEXER`, and your network |
| … `(HTTP 401)` or `(HTTP 403)` | The provider wants a key, or doesn't know the one you gave | Check the key, and that it is for this network and this service |
| … `(HTTP 429)` | Your provider's request limit is used up | Wait for the limit to reset |
| `no sync progress for 5 min` | The node or indexer websocket is down, refusing us, or a request cap was hit | Check the endpoints and your quota, then run `balance` again: a first sync goes on from what it had saved, a later one from the last `state.json`. Raise `SYNC_STALL_MIN` only for a really slow link |
| `Wallet.Sync: [object ErrorEvent]` with a stack, `1006:: Abnormal Closure` | The connection dropped: often a laptop waking from sleep | Nothing, if `syncing` lines follow: it reconnects by itself. If it stops with "no sync progress", run the same line again |
| `API/INIT: Error: FATAL: Unable to initialize the API: disconnected …` or `RPC-CORE … disconnected`, at the start or just before `synced` | Library log lines from the node connection reconnecting | Harmless if the run goes on and ends with `synced`. Hosts only; paths and keys are masked |
| `node: .env: not found` (from Node itself) | There is no `.env` in this folder | `cd` into your `dust-wallet` folder, or make the file (SKILL.md step 3) |
| `Cannot find package '…'` | The packages aren't installed here. `init` has made the seed by then, but not the address | `npm ci --ignore-scripts` in this folder. After an `init`, run the same `init` again: it keeps that seed (`seed already exists: kept, not overwritten`) and writes the address |
| `not set: MIDNIGHT_NODE_WS, …` | No endpoints in the environment | Create `.env` (SKILL.md step 3) and run with `node --env-file=.env` |
| `MIDNIGHT_NETWORK is not set: set it to preview or preprod` | No network line in `.env` (there is no default). Every command except `self-test` stops here, `init` included, before writing anything. If your endpoint hosts name a network, the message says which | Add `MIDNIGHT_NETWORK=preview` or `MIDNIGHT_NETWORK=preprod` to match your endpoints |
| `refusing: MIDNIGHT_NETWORK must be preview or preprod` | mainnet, or a typo | This tool is for test networks only. Fix the value |
| `refusing: the … endpoint names mainnet` | One of the URLs has the word mainnet in it (in a path or a query it prints as `***`) | This tool is for test networks only. Use a test network's URL |
| `refusing: the node host names preview but MIDNIGHT_NETWORK is preprod` | Endpoints from a different network. `init` and `address` check this too, for any endpoints that are set | Use the endpoints that match the network |
| `node: wrong scheme https:`, `indexer: not a URL` | `node` is `MIDNIGHT_NODE_WS`, `indexer` is `MIDNIGHT_INDEXER`, `indexerWS` is `MIDNIGHT_INDEXER_WS`, `proofServer` is `MIDNIGHT_PROOF_SERVER`. The address starts with the wrong scheme, or with none | `wss://` for the node and the indexer websocket, `https://` for the indexer and the proof server (`ws://` and `http://` for your own machine) |
| `no seed for this wallet: run init first` | No wallet of that name here: never made, a mistyped name, or another folder. Settings such as `DUST_FEE_OVERHEAD` are checked only after this | If you did make one, **don't run `init` again**: that makes a second, empty wallet. Check the name, the folder you are in and `DUST_WALLET_DIR` |
| `seed file mode is 644; run chmod 600 on it first` | The seed is readable by others | `chmod 600 .dust-wallet/<name>/seed`, and ask whether it was copied anywhere |
| `wallet is in use by process N: one process per wallet` | Another process has the wallet open (or `is just opening this wallet`) | Wait for it to finish. After a power cut the number can belong to an unrelated program: if `ps -p N` shows it isn't this script, delete the file `lock`, nothing else. A lock left by a killed process is taken over by the next run once that pid is gone |
| `another process just took over this wallet` | Two processes started at the same moment | Run it again when the other one is done |
| `state.json was synced from another indexer`, or `values inserted non-linearly into dust generation tree` | A saved state only fits the indexer that made it | Move `state.json` away and run `balance`: a new first sync. The seed isn't touched |
| `seed file is not 64 hex characters` | The file was edited, cut short, or isn't a seed of this tool | Put the backup back. Don't run `init` for a new one: it won't overwrite it, and a new seed is another wallet |
| `wallet name: 1-32 letters, digits, - or _, not starting with -` | The name on the command line | Use another name |
| Something about `JSON` and a `position`, right at the start of `balance` | `state.json` is damaged | Move `state.json` away and run `balance`: a new first sync. The seed isn't touched |
| `could not save the partial sync: …` | Often a full disk. The sync goes on | Make room; without a save, a stop starts it over |
| `the saved state belongs to a different seed` | `state.json` was copied from another wallet | Move `state.json` away and sync again |
| `DUST_FEE_OVERHEAD must be …` | Not a number of DUST above 0 and at most 10, with at most 15 decimals. `.5` is refused too | Write `0.5`, or leave it out (0.3) |
| `unknown option --…` | A typo, or the wallet's name isn't right after the command. `dust` takes `--send`; `fee-test` takes `--send` and `--again`; the others take none | Fix it |
| `SYNC_STALL_MIN must be a number of minutes …` (also `SYNC_SAVE_MIN`, `DUST_WAIT_MIN`) | Not a number above 0 and at most 1440 (a day). `SYNC_SAVE_MIN` is looked at only in a first sync, `DUST_WAIT_MIN` only by `dust`, after the sync | Fix the value, or leave it out |
| `a URL with user:password@ doesn't work here` | The key sits before an `@` in the URL, and the wallet's requests can't use that | Use the form with the key in the path, the query or the host name: endpoints.md |
| `a fee test already landed: nothing sent`, `ALREADY PROVEN` | Not an error: one that succeeded is on record, with the date. A fee test that landed as failed doesn't count, so the next `--send` sends | `--send --again` if you want another one, for example after the test network was restarted |
| `this wallet was made for preview and MIDNIGHT_NETWORK is preprod` (or the other way round) | One wallet folder belongs to one network | `init` a new name for the other network, and fund that one |
| `no tNIGHT yet: fund the address …` | Faucet not used yet, or not synced yet | Fund it, wait a few minutes, `balance` |
| `the fee test needs 1 tNIGHT: fund the address first` | The same, for `fee-test` | The same |
| `no spendable DUST yet: run dust <name> --send first, or wait a few minutes` | The NIGHT isn't registered yet, or was a moment ago | `balance` shows how many coins are registered. Unregistered: `dust <name> --send`. Registered: wait a few minutes |
| `not enough DUST generated for the fee yet; waiting up to N s` | Normal on a first registration | Nothing; it waits and retries by itself |
| `InsufficientDustForFeeError` with an estimate that isn't `Reachable` (the name and the estimate show with `DEBUG=1`) | The coins can never generate enough for the fee (too little NIGHT) | Get more tNIGHT from the faucet, then `dust --send` again |
| `Insufficient Funds: could not balance dust` (the SDK, in your own code) | The wallet's DUST doesn't cover the fee, or it isn't registered | `balance`, then `dust --send` if coins are unregistered, or wait for DUST |
| `Reached maximum number of requests`, `rate_limit_error` (the faucet page) | The faucet's daily limit for that address | Try again at the time the message gives, or the next day |
| `node refused: … Refused before the pool: nothing spent.` | The node rejected the transaction outright. The number after `Custom error:` is the ledger's reason | Look the number up in Midnight's node error codes. Run `balance`, then the dry run of the same command before trying again |
| `node refused: … Custom error: 170` (`InvalidDustSpendProof`) | The fee payment was built before the wallet had applied every DUST event, for example right after a restore. Not a sign of too little DUST | Run it again after the next block; it's a new transaction, not a resend |
| `node refused: … Custom error: 171` (`OutOfDustValidityWindow`), on a registration | This machine's clock runs ahead of the chain | Synchronize the clock, then run it again |
| `node refused: … Custom error: 117` (`NotNormalized`) | The transaction isn't in the form the ledger wants. In our own runs the cause was a fee that rounded to 0 | Leave `DUST_FEE_OVERHEAD` above 0; the script refuses 0 |
| `node refused: … Custom error: 196` (`DustDoubleSpend`) | The DUST was already spent by another transaction, often a second process or an old state | `balance`, then build it again |
| `node: already in the pool, so the first send worked` (`1013`) | Not an error: it counts as sent, and the script goes on to look for its block | Nothing |
| `… NOT resending; asking the indexer for 90 s` | No clear answer from the node after the send. What went wrong stands in front of it | Nothing: it looks, and then says whether the transaction landed or the outcome is unknown |
| `state stream error: …` | The wallet's own stream of updates broke | If `syncing` lines follow, nothing. Otherwise run it again |
| `FAILED (uncaughtException): …`, `FAILED (unhandledRejection): …` | Something the script didn't expect, often in a library | Run `balance` before you send anything again. If it comes back, open an issue with this line (it is masked) |
| `outcome unknown for <id>: it may still land` | The reply was lost, or was one that doesn't say the transaction was turned away (`-32603` from a gateway, `1012` temporarily banned), and the indexer didn't show it within 90 s | **Don't resend.** Run `balance` in a few minutes: it looks the transaction up and says whether it landed |
| `the registration landed as FAILURE, block N` (or another word that isn't `SUCCESS`) | It is on the chain, but not all of it worked | Run `balance`, then `dust` (dry run): it shows what is still unregistered. `--send` again only if it lists coins |
| `the transaction landed as FAILURE` (or another word that isn't `SUCCESS`) | The fee test is on the chain and failed; its fee may be spent | Run `balance`. The next `fee-test --send` sends a new one |
| `outcome unknown for <id>: not on the indexer after 4 min` | It was sent, and the indexer hasn't shown it | **Don't resend.** Run `balance` in a few minutes |
| `the <kind> sent at … did land: block N, <status>` | An earlier one was found on the chain. `balance` prints this with exit 0, whatever the status is | Read the last word: only `SUCCESS` is a success |
| `… never landed and its time is up: safe to send again` | It can't land any more | Send again |
| `… is not on the indexer yet. Nothing new will be sent before …` | It may still land | Run `balance` after the time it names |
| `pending.json names an earlier transaction: nothing sent` | Two sends at once in your own code | One at a time: the queue in cost.md |
| `not on the indexer after 4 min; run balance later`, after `TX dust-register` | The registration was sent, and the indexer hasn't shown it | Run `balance` in a few minutes. Don't resend |
| `an earlier <kind> may still land: nothing sent` | `pending.json` names a transaction that isn't on the indexer yet and whose time isn't up | Run `balance`. After the time it prints, sending is possible again |
| `an earlier registration landed in block N, and this wallet hasn't seen it yet: nothing sent` | The wallet still lists a coin that registration already used, so it is behind the chain. A new coin doesn't cause this | Run it again in a minute |
| `could not encode the transaction (nothing sent): …` | The node didn't answer over https (http for a `ws://` node) within 60 s, or its answer couldn't be used. The transaction was built and not sent, and its coins are free again | Check the node endpoint, then run it again |
| `pending.json is not readable`, `sent.json is not readable` | The file is damaged | Look at it, and look the wallet's address up on an explorer (Midnight lists `preview.midnightexplorer.com` and `preprod.midnightexplorer.com`), before you move it away |
| `no spendable DUST after 30 min` | Generation is gradual, or the dust side is behind | Run `balance` later. Raise `DUST_WAIT_MIN` if you want to wait in one go |
| `Failed to decode ledger event payload` (repeating) | A wallet SDK 1.x is reading a Ledger 9 network | Use the pinned versions in `package.json` |
| sync stuck at the same numbers for many minutes | Indexer or node trouble, or a request cap reached | Check the provider's status and your request quota; stop and resume later (a first sync is saved every 3 minutes, a later one at the end) |
