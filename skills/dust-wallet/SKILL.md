---
name: dust-wallet
license: Apache-2.0
description: Set up a Midnight wallet that pays its own transaction fees in DUST, on the Ledger 9 stack (wallet SDK 2, ledger-v9), from a script or agent with no browser wallet and no sponsor. Covers the seed, the funding address, the tNIGHT faucet, the slow first sync, registering NIGHT for DUST once, waiting for spendable DUST, one small transaction that proves the wallet pays, and what a call costs. Use it when a Midnight script, agent or service must submit its own transactions on preview or preprod, when a transaction fails for lack of DUST ("not enough DUST", InsufficientDustForFeeError, "could not balance dust"), or when "register NIGHT for DUST", "fee wallet", "gas wallet" or "where do I get a Preprod indexer now that Blockfrost is closing" comes up. Not for mainnet (refused) or browser wallets, and it doesn't deploy or call a contract for you.
metadata:
  status: tested
  status-date: "2026-12-24"
  status-note: "funded runs passed on Preview and Preprod on 21 December 2026, with 0.2.0; no contract call has been paid from this wallet yet"
---

# dust-wallet

**What it does.** On Midnight, fees are paid in **DUST**, not NIGHT. DUST isn't bought or sent: a wallet's NIGHT generates it once that NIGHT is **registered for DUST generation**, which is one transaction. Until then a fresh wallet holding plenty of tNIGHT still can't pay for anything. (Once it is registered, a coin's DUST is counted from the day the coin was made: step 7.) This skill walks an agent through a wallet that funds itself: make a seed, fund it from the faucet, sync, register, wait for DUST, and then pay its own fees.

[`scripts/dust-wallet.mjs`](scripts/dust-wallet.mjs) does each step as one command. It is one file, written to be read.

| Command | Network | What it does |
|---|---|---|
| `init <name>` | no | Makes a 32-byte seed (mode 600, never overwritten) and writes the funding address to a file |
| `address <name>` | no | Writes the funding address again |
| `balance <name>` | yes | Syncs (the first time from genesis), saves state (600), prints tNIGHT, DUST and how many NIGHT coins are registered |
| `dust <name>` | yes | **Dry run**: syncs and shows what registration would do and cost. Sends nothing. On an empty wallet it ends with `FAILED: no tNIGHT yet`, as it should. If every coin is registered, it waits for DUST as `--send` does |
| `dust <name> --send` | yes | Registers the unregistered NIGHT (one transaction, sent once), then waits for spendable DUST |
| `fee-test <name>` | yes | **Dry run** of the smallest useful transaction: 1 tNIGHT to the wallet's own address. Shows the fee. Sends nothing. Without tNIGHT or DUST it ends with `FAILED`, which says what is missing |
| `fee-test <name> --send` | yes | Sends it once, and prints the DUST it spent. Run again, it sends nothing and shows the last one that succeeded (`--send --again` sends another, unless this same run has just found your last one on the chain) |
| `self-test` | no | 80 offline checks: the network setting, endpoint hosts, mainnet refusal, masking, lock, seed file mode, the resend guard |

[`scripts/sim-test.mjs`](scripts/sim-test.mjs) runs what the two sending commands build, sign and pay against the wallet SDK's in-memory ledger: no network and no funds. The send itself is replaced there; `self-test` covers its guard.

**Not covered:** mainnet (refused by design), shielded transfers, deploying or calling a contract (see [references/cost.md](references/cost.md) for paying a call with this wallet), Lace or 1AM browser wallets (they register DUST in their own UI), and paying fees for someone else (see [Related skills](#related-skills)).

## When to use

- A script, agent or backend must submit Midnight transactions itself, without a browser wallet or anyone else paying the fees.
- A transaction fails with "not enough DUST" (or the SDK's `InsufficientDustForFeeError`), even though the wallet holds tNIGHT.
- Someone asks for a "fee wallet", "gas wallet", "register NIGHT for DUST", or how much a call costs.

## Steps

### 1. Pick a network

```sh
node --version     # 22 or newer
```

You need three endpoints for the network: a **node** (websocket), an **indexer** (GraphQL over https) and the **indexer websocket**.

- **Preview: start here.** Midnight hosts these itself, free and with no key. Step 3 has them.
- **Preprod: bring your own.** There are no keyless public endpoints. Run your own node and indexer, or use a provider that serves Midnight Preprod. Blockfrost, the one Midnight's docs named on 21 December 2026, stopped taking new accounts on 1 December and closes Preprod on **30 December 2026**, so don't start there. Demeter (by TxPipe) lists Midnight Preprod, in beta; its free tier is too small for a quick first sync, and we haven't run this skill on it.

What each choice needs, with URLs and limits: [references/endpoints.md](references/endpoints.md). The script has no default endpoints on purpose, and no default network: every command except `self-test`, so `init` too, stops if `MIDNIGHT_NETWORK` is missing, because the funding address differs per network.

Optional: a Ledger 9 **proof server**. Without one the wallet proves in-process (WASM), which is slower but needs no server (it downloads the proving files once).

### 2. Install

Copy [`scripts/`](scripts/) into your project as a new folder, `dust-wallet` (if it exists already, `cp` puts a second `scripts` folder inside it), and install the pinned versions there, not in the skill's own folder:

```sh
cp -R <this skill>/scripts ./dust-wallet && cd dust-wallet
npm ci --ignore-scripts                 # the exact tree in package-lock.json, no install scripts
node dust-wallet.mjs self-test          # expect: self-test: 80 ok, 0 failed
node sim-test.mjs                       # optional, 10 to 20 seconds. expect: sim-test: 10 ok, 0 failed
```

`sim-test` prints lines such as `TX … SUCCESS`, `FEE PAID` and one `FAILURE`. It can also print a library line, `level=WARN … will see its spends rejected`. They come from the ledger in memory: nothing was sent, and its fees differ from a real chain's. When a message names `references/…`, that folder is in the skill, not in your copy.

Pins (tested together): `@midnightntwrk/wallet-sdk` 2.0.1, `@midnightntwrk/ledger-v9` 1.0.2 (held there with `overrides`), `@polkadot/api` 16.5.6, `ws` 8.23.4. On 21 December 2026 the first two were still the newest releases and the versions Midnight's compatibility matrix lists for Preprod. Don't float them: a wallet SDK 1.x can't read Ledger 9 events at all. `package-lock.json` pins every package under them too; `--ignore-scripts` keeps packages from running their own install scripts; everything here works without them.

### 3. Put the endpoints in a `.env` and ignore it

```sh
cat > .env <<'EOF'
MIDNIGHT_NETWORK=preview
MIDNIGHT_NODE_WS=wss://rpc.preview.midnight.network
MIDNIGHT_INDEXER=https://indexer.preview.midnight.network/api/v4/graphql
MIDNIGHT_INDEXER_WS=wss://indexer.preview.midnight.network/api/v4/graphql/ws
EOF
chmod 600 .env
printf '.env\n.dust-wallet/\nnode_modules/\n' >> .gitignore   # this folder's .gitignore; git applies it inside the folder
```

Those are Preview's public endpoints, with no key. For Preprod, set `MIDNIGHT_NETWORK=preprod` and your own three URLs ([references/endpoints.md](references/endpoints.md#preprod-from-31-december-2026)), and `init` a new wallet name: one wallet folder belongs to one network. A provider's URLs carry its key, which is why the file is mode 600 and ignored. For a bot, or anything a scheduler starts, add one more line, `DUST_WALLET_DIR=` with the full path of a folder for the wallets: the default, `.dust-wallet/`, depends on the folder you start it from. Then use that path in the commands below wherever they say `.dust-wallet/`, and keep the folder out of git: the `.gitignore` here covers only the default name.

Run every command from this folder as `node --env-file=.env dust-wallet.mjs …`, `init` included (the network decides the address). A variable already set in your shell wins over the same line in `.env`. The script prints only each endpoint's **host**, with any key it recognises hidden: in everything it prints, library errors included, URL paths and query strings are cut, and wallet addresses and provider ids are masked. Transaction ids and hashes are shown: they are public. A short key in a host name can still show ([references/endpoints.md](references/endpoints.md)). If the indexer can't be reached it stops within 15 seconds; if a sync makes no progress for 5 minutes (`SYNC_STALL_MIN`) it stops instead of hanging.

### 4. Make the wallet and fund it

```sh
node --env-file=.env dust-wallet.mjs init fees   # "fees" is the wallet's name; use one wallet per job
cat .dust-wallet/fees/address          # mn_addr_preview1… (mn_addr_preprod1… on Preprod); fine to share: it's where tNIGHT goes
```

**Back up `.dust-wallet/fees/seed` now**, offline, without printing it: `cp .dust-wallet/fees/seed <offline disk>/fees.seed && cmp .dust-wallet/fees/seed <offline disk>/fees.seed && echo SAME`. The disk is the owner's, so this step is too. The seed brings back the money, not the record of what a bot already paid: that is in `sent.json` ([references/cost.md](references/cost.md#paying-a-contract-call-from-this-wallet)). In a container, put `.dust-wallet/` on a volume: removing the container otherwise removes the wallet.

To see that no other file in this folder holds the seed as text, let `grep` compare without showing it. It prints file names only, and the one it should print is the seed file itself. No line at all means the check didn't work, not that all is well (`command` matters here: some AI tools put their own `grep` in the shell, one that skips what `.gitignore` names):

```sh
command grep -rlif .dust-wallet/fees/seed . --exclude-dir=node_modules    # expect one line, ending in .dust-wallet/fees/seed
```

A second file in the list holds the seed too. Send no money to this wallet: delete that file, and make a new wallet under another name.

The command opens the seed file. If your own rules don't let you do that, leave this line for the owner.

Then the faucet, which needs a **person**: a web page where you paste the address and press **Request tokens** (URLs in [references/endpoints.md](references/endpoints.md#faucets)). Midnight's funding guide says each request gives 5,000 tNIGHT, asks you to complete a captcha, and has a daily limit per address. That guide shows the page's answer as `Transaction submitted. You will shortly receive 5000 tNight in your wallet. This is the transaction ID: …`, and says the money appears within a couple of minutes; what counts is `balance` in step 5. Give the user the address and the page, ask them, and wait. Don't hunt for an undocumented faucet API, and never try to get around the check.

### 5. First sync

```sh
node --env-file=.env dust-wallet.mjs balance fees
```

The first sync reads the chain's event history, so it takes a while, and longer every week:

| Network | Measured | Time |
|---|---|---|
| Preview | 21 December 2026, public endpoints | 12 min |
| Preview | 24 December 2026, public endpoints, six wallets | 12 min 51 s to 15 min 6 s |
| Preprod | 21 December 2026, our own node and indexer, empty wallet | 16 min (about 510,000 events) |

Progress prints every 30 s. `shielded` and `unshielded` can be at their end within a few minutes while `dust` needs ten more: that isn't a hang. The first lines can include `API/INIT: Error: FATAL …` and `RPC-CORE` lines: harmless if `syncing` lines follow. What a first sync has read is saved every 3 minutes (`SYNC_SAVE_MIN`), so if it stops, run the same line and it goes on from the last save; a stop before the first save starts over. A laptop that sleeps prints socket errors on waking (`Wallet.Sync: [object ErrorEvent]`, `1006`) and then usually carries on by itself; if it stops with `no sync progress for 5 min`, run the same line again. (We tested this with a process paused for about 6 minutes, not with a closed lid.) `unshielded 0/0` just means the wallet has no NIGHT yet. Later syncs restore from `state.json` and take seconds to minutes. The script waits for "synced" twice on a fresh wallet, because the first "synced" can fire before the DUST side has caught up. A wallet that reads as unregistered after a too-early "synced" could register a second time.

Run it in the background or a terminal multiplexer if your agent's commands time out (`nohup` doesn't help: the script stops cleanly when its terminal closes; in a container, `docker exec -d` runs it without one). These times are from a Mac; a sync on Linux hasn't been measured. On Preview a first sync used about 1 GB of memory (one reading on a Mac, not a peak). Don't start a second process on the same wallet: the lock refuses it.

The last line has this shape (here an empty wallet):

```
synced · protocol 2001100 · tNIGHT 0 · DUST 0.000 (about 0 calls at 0.8 DUST) · NIGHT coins 0, registered for DUST 0 · state saved (600)
```

When it prints a tNIGHT balance above 0, the funding has landed. If it still reads 0, wait a few minutes and run `balance` again. Still 0 after a quarter of an hour? Look the address up on an explorer (Midnight lists `preview.midnightexplorer.com` and `preprod.midnightexplorer.com`; open them in a browser): if the money is there, the sync is behind; if it isn't, ask the faucet again.

### 6. Register NIGHT for DUST (once)

Dry run first. It sends nothing:

```sh
node --env-file=.env dust-wallet.mjs dust fees
# 1 NIGHT coin(s) not registered · registration fee about 0.661 DUST … dry run: nothing sent
```

Then send:

```sh
node --env-file=.env dust-wallet.mjs dust fees --send
```

- The registration pays its own fee from the DUST the NIGHT has generated so far. If that isn't enough yet, the script waits (the SDK says how long) and then registers.
- The transaction is sent **once**. If the reply is lost, the script asks the indexer instead of resending. "Outcome unknown" means run `balance` before doing anything else, never resend blind.
- A note about the transaction (`pending.json`) is written before it goes out. If the process dies there, the next run looks it up, and `--send` refuses until it landed or ran out of time (65 minutes for a registration, 15 for the fee test).
- Running `dust --send` again later is safe: registered coins are skipped. Only new NIGHT coins (a later faucet drop) get registered.

### 7. Wait for spendable DUST

`dust --send` waits up to 30 minutes (`DUST_WAIT_MIN`) for DUST to show, then prints `DUST READY ·` and the balance in the same shape, now with `registered for DUST 1`. DUST counts from when the NIGHT coin was created, not from the registration, so a coin that has sat for a while has DUST at once. On Preview, a 5,000 tNIGHT coin a minute old read 2.6 DUST right after its registration landed, and grew by about 0.041 DUST a second after that, towards a cap of 5 DUST per NIGHT.

### 8. Prove it pays, once

```sh
node --env-file=.env dust-wallet.mjs fee-test fees          # dry run: the fee, nothing sent
node --env-file=.env dust-wallet.mjs fee-test fees --send   # one transaction, then: FEE PAID
```

The last line is `FEE PAID ·` and the balance, with `NIGHT coins 2, registered for DUST 2` after a single faucet drop. It sends 1 tNIGHT to the wallet's own address and prints the DUST spent and the fee the ledger required: on 21 December 2026 that was 0.98 DUST spent for 0.55 required, on Preview and on Preprod (the price moves; it prints yours). Your tNIGHT stays the same. The NIGHT coin it uses starts generating DUST again from zero, so it sends one per wallet. The change comes back as a second NIGHT coin, already registered. Allow a minute after the sync, and up to 13 when the network is slow: don't cut it off before.

### 9. Pay for calls

The wallet now pays its own fees. Plan on roughly **0.8 DUST per contract call**, then measure yours: on 21 December 2026 half the contract calls on Preprod needed 0.27 DUST or less and half on Preview 0.38 or less (they ranged from 0.06 to 3.75), and the wallet adds a small margin and 0.3 DUST to each, which is **spent, not returned** (`DUST_FEE_OVERHEAD` lowers it). How to measure, and how to pay a call from this wallet **without paying twice when your bot retries**: [references/cost.md](references/cost.md#paying-a-contract-call-from-this-wallet). `balance` prints "about N calls" using 0.8; set `DUST_PER_CALL` to your own number.

## Safety rules

1. **Never print, paste or commit the seed.** It is the wallet. The script never prints it. Don't `cat` it, don't send it to a chat or a model, don't copy it into `.env`.
2. **Never use this on mainnet.** The script refuses `MIDNIGHT_NETWORK=mainnet` and any endpoint naming mainnet. Don't remove the check.
3. **One process per wallet.** Two processes on one wallet book the same coins twice and fail in confusing ways. The lock stops a second process; don't delete a lock that belongs to a live one. It doesn't stop two calls at once inside your own program: queue those ([references/cost.md](references/cost.md#paying-a-contract-call-from-this-wallet)).
4. **One wallet per job.** A fee wallet for a service shouldn't also be someone's player wallet. Separate names, separate seeds.
5. **Send once; read before any retry.** After an unclear submit, run `balance`. In your own code, check that the job hasn't already landed before you build it again: the send guard alone doesn't do that ([references/cost.md](references/cost.md#paying-a-contract-call-from-this-wallet)). A resent transaction can double-spend your DUST booking or land twice. Don't delete `pending.json` to get past a refusal.
6. **Keep `.dust-wallet/`, `.env` and `node_modules/` out of git.** Check with `git status --ignored` before the first commit (no git there? read `.gitignore`). The address file is safe to share; the seed and state are not.
7. **Endpoints with a key are secrets.** A provider's key can sit in the query, the path or the host name of its URL. Keep it in `.env` and out of logs (the script masks it), screenshots and issues.

## Report back

Tell the user:
- the network and the wallet's name (not the seed, and say where the address file is rather than pasting the address unless they ask);
- tNIGHT, DUST, and NIGHT coins registered, from the last `balance`;
- whether a registration and a fee test were sent, each with its transaction hash, block and status;
- how long the first sync took;
- anything that failed, with the masked error line.

## Troubleshooting

The ones that cost the most time. More: [references/errors.md](references/errors.md).

| Message or sign | Do |
|---|---|
| `MIDNIGHT_NETWORK is not set`, `not set: MIDNIGHT_NODE_WS, …` | Run with `node --env-file=.env`, and fill in `.env` (step 3) |
| `no seed for this wallet: run init first`, but you did make one | The name is mistyped, or you are in another folder. Don't run `init` again: it would make a second, empty wallet |
| `cannot reach the indexer at <host> (HTTP 410)` | A retired Midnight host (`indexer.preprod.midnight.network`). Use other endpoints |
| `cannot reach the indexer at <host> (HTTP 401)` or `(HTTP 403)` | The provider wants a key, or refuses the one you gave |
| `no sync progress for 5 min` | An endpoint is down, or your provider's request limit is used up. Run `balance` again later: a first sync goes on from what it saved, a later one from the last `state.json` |
| `state.json was synced from another indexer` | You changed providers. Move `state.json` away and run `balance`: a new first sync. The seed isn't touched |
| tNIGHT stays 0 after the faucet | Wait a few minutes and run `balance` again. Check that the address you pasted starts with `mn_addr_` and your network's name |
| `not enough DUST generated for the fee yet` | Normal on a first registration. It waits and goes on by itself |
| `outcome unknown for <id>`, `an earlier … may still land` | Don't resend. Run `balance`: it looks the transaction up |
| `Failed to decode ledger event payload`, repeating | A wallet SDK 1.x on a Ledger 9 network. Use the pins |

## Tested with

Version **0.2.2**: 0.2.0's script, except that a refusal now shows the ledger's own code (0.2.0 and 0.2.1 left it out), that a socket the node closes with code 1013 no longer counts as sent, and corrected documentation. The runs below that sent something were made with 0.2.0; when and how often it sends has not changed since. `@midnightntwrk/wallet-sdk` 2.0.1, `@midnightntwrk/ledger-v9` 1.0.2, `@polkadot/api` 16.5.6, `ws` 8.23.4, on macOS arm64, 21 December 2026. Node 26.14.0 (0.2.2's offline tests on Node 26.15.1, 24 December); 0.2.0's two offline tests on Node 22.24.0 as well:

- **No network:** the locked install, `self-test` (80; 0.2.0 had 77), and `sim-test.mjs` (10): the registration and the fee test, built and signed by this script and accepted by the SDK's in-memory ledger. Proofs and the send itself are left out there. The same three, as they were in 0.2.0, also passed in a clean Linux container (Debian 12, arm64, Node 22.23.5, 1 GB of memory).
- **Preview, public endpoints, an unfunded wallet:** `init`, a first sync stopped halfway and finished from its save, a second sync, and both sending commands refusing an empty wallet. A fresh agent with only this folder made a wallet unaided: a 12 min first sync, a stop after the first save and a pause of 5 min 48 s both recovered, and both dry runs refused the empty wallet.
- **Preprod, our own node and indexer, an unfunded wallet:** `init` and a first sync.
- **With funds, on both networks** (Preview on public endpoints, Preprod on our own node and indexer), a new wallet each, 5,000 tNIGHT from the faucet by a person: a first sync (12 and 16 min), `dust --send` (SUCCESS, DUST ready at once), `fee-test --send` (SUCCESS, 0.98 DUST spent), and both sending commands run again, which sent nothing.

**Not tested:** a contract call paid from this wallet, Demeter with a key, a sync or a send on Linux, Windows. Every run is in `built-against.json`.

## Network calls and what it runs

- **The npm registry:** `npm ci --ignore-scripts`, 114 packages from the lockfile, with install scripts off. That code runs on your machine next to your seed.
- **Your three endpoints:** the indexer (public event streams, your transactions by address or id), the node (its metadata, and `author_submitExtrinsic` once per `--send`). The indexer learns your public funding address and your IP address. The seed never leaves the machine, and neither do the keys, unless you point `MIDNIGHT_PROOF_SERVER` at another one.
- **A proof server,** only if you set `MIDNIGHT_PROOF_SERVER`. It sees the private inputs of what it proves, so use your own.
- **`srs.midnight.network`:** without a proof server, the in-process prover downloads its proving files here when it proves a DUST spend (a few MB each run; the SDK checks each against a built-in hash). A first registration needs none.
- **The faucet:** a person, in a browser. The script never calls it.
- **Files it writes,** in `DUST_WALLET_DIR` (default `.dust-wallet/`): `seed`, `address`, `network`, `state.json`, `pending.json`, `sent.json` and `lock` per wallet. `sim-test.mjs` and `self-test` use temporary folders and remove them.
- **`self-test`** starts this same script a few times to check its refusals. No other program is started, and there is no telemetry from this skill.
- **What goes public:** a registration ties your funding address to your DUST key's public side on chain, and a fee test shows your address paying itself.

## Related skills

- In [MIDSKILLS](https://github.com/Kali-Decoder/Midnight-skills), a community list of Midnight agent skills: `dust-gas-sponsorship` is the other half: there **someone else pays** your user's fee; here a wallet **pays for itself**. A sponsor's own wallet needs this skill's steps first (tNIGHT, registration, DUST). Also `midnight-environment-setup` (a local network, no faucet needed), `midnight-transactions`, `1am-wallet` (a browser wallet) and `midnight-common-errors`.
- [nightgate-anchor](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/nightgate-anchor): anchor a record with a sponsor paying, no wallet at all.
- [safe-logs](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/safe-logs): keep keys out of the logs of an unattended job.
- [capped-cage](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/capped-cage): before a contract holds funds next to an operator key.

## More

- [references/flow.md](references/flow.md): what happens at each step, the states, the files, and timings.
- [references/errors.md](references/errors.md): errors and what to do.
- [references/cost.md](references/cost.md): fees, measuring cost per call, paying a contract call from this wallet.
- [references/endpoints.md](references/endpoints.md): node, indexer, faucets, proof server.
- [references/hall-cage.md](references/hall-cage.md): the same pattern in a public, working project (pinned commit).
- **A Midnight fact this skill doesn't cover** (DUST rules, endpoints, an error code): ask the Midnight docs through the Kapa MCP server (`claude mcp add --scope user --transport http midnight https://midnight.mcp.kapa.ai`, then sign in with `/mcp`). In Claude Code, Midnight Expert's plugins (`claude plugin marketplace add https://midnightntwrk.expert`) look up error codes (`/midnight-status-codes:lookup`) and check a wallet SDK claim against the source (`/midnight-verify:verify`). Other editors get Kapa alone. The old `midnight-mcp` server is retired; don't install it.

## Status

**Tested.** On 24 December 2026 a fresh agent did everything that needs no person from this folder alone (version 0.2.2, macOS, Preview): install, tests, wallet, first sync, and every refusal on the empty wallet. The part after the faucet was run with tNIGHT and tDUST on 21 December, with 0.2.0: funding, registration and the fee test, on Preview and on Preprod. The runs that found something wrong are in `built-against.json` too. Not yet tried: paying a contract call, and a sync on Linux.
