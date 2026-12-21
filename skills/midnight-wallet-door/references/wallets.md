# What the wallets really do

Read this before you trust a line in it. Each fact carries a tag that says how it was checked:

- **[typings 12-21]**: read in the published typings of `@midnightntwrk/dapp-connector-api` 4.1.0 on 21 December 2026.
- **[Lace source 12-21]**: read in Lace's source at its 2.5.2 extension release tag on 27 November 2026, and checked against 2.5.3 on 21 December 2026: two files of its connector module changed, neither in a way that touches a row here. Read, not run.
- **[1AM package 12-21]**: read in the public 1AM extension package, version 6.4.37 (17 December 2026), on 21 December 2026. Read, not run. 1AM publishes no connector documentation we could find.
- **[docs 12-21]**: from Midnight's own documentation, read 21 December 2026.
- **[seen]**: seen with the real extension on a page of ours.
- **[unchecked]**: inferred, or reported once. Needs a real-wallet run before you tell a player.

**Status.** The pretend wallets in this skill's example and self-test act as these rows read. They are not a recording of either wallet. Wallets update often: re-check a row before you rely on it, and run [wallet-checklist.md](wallet-checklist.md) with the real extensions before you write "tested with 1AM and Lace" anywhere.

## The connector (4.1.0, the newest release)

| Fact | Check |
|---|---|
| `window.midnight` maps a key to `{ rdns, name, icon, apiVersion, connect(networkId) }`. The typings say each wallet "registers itself under a unique UUID key" and may inject more than one entry | [typings 12-21] |
| `rdns`, `name` and `icon` are the wallet's own words. The typings say to be ready for values that are "unknown, invalid, or potentially misleading", and to show the name as text and the icon in an `img` | [typings 12-21] |
| After connect: `getConnectionStatus()` gives `{ status: 'connected', networkId }` or `{ status: 'disconnected' }`. `getConfiguration()` gives `{ networkId, indexerUri, indexerWsUri, substrateNodeUri, proverServerUri? }`; `proverServerUri` is deprecated in favour of `getProvingProvider()` | [typings 12-21] |
| Balances: `getUnshieldedBalances()` and `getShieldedBalances()` give a record of token type to bigint; `getDustBalance()` gives `{ balance, cap }` | [typings 12-21] |
| **No events.** Nothing tells a page that the network, the account or the connection changed. A page has to ask | [typings 12-21] |
| **No disconnect call.** A page can stop using a wallet, but only the wallet can take the site off its list | [typings 12-21] |
| Errors are `Error & { type: 'DAppConnectorAPIError', code, reason }`. Codes: `InternalError`, `Rejected`, `InvalidRequest`, `PermissionRejected`, `Disconnected`, `InsufficientFunds`. Check `type`, not `instanceof` | [typings 12-21] |

## Finding the wallets

| | Lace 2.5.3 | 1AM 6.4.37 |
|---|---|---|
| Key in `window.midnight` | a new random UUID on every page load [Lace source 12-21] | the fixed key `1am` [docs 12-21] |
| `rdns` | `io.lace.wallet` [Lace source 12-21] | `com.midnight.1am` [docs 12-21] |
| `name` | `lace` (lower case) [Lace source 12-21] | `1AM` [1AM package 12-21] |
| `apiVersion` | `4.1.0-canary.20260819082604-3b622cb`, a prerelease tag [Lace source 12-21] | `4.0.0` [1AM package 12-21] |

What follows for a page:

- **Never take the first key.** The order of `window.midnight`'s keys is the order the extensions happened to load in. A page that takes the first one gives each visitor a different wallet, and sometimes a different one after a refresh.
- **Match on `rdns`, never on the key.** `window.midnight.lace` doesn't exist.
- **Accept `apiVersion` by its first number.** A strict range such as `^4.1.0` turns away Lace's prerelease tag and 1AM's `4.0.0`.
- **Look more than once.** An extension can add itself after your script has run. `watchWallets()` looks again for three seconds.
- **Other wallets.** Any wallet that injects a connector-4 entry is listed by its own name. This skill has only read 1AM and Lace. Midnight's docs also list Gero (`io.gerowallet.midnight`, a new UUID key each load) and say of Ctrl that it may not inject a conformant connector [docs 12-21]. Name a wallet as supported only after you have run it.

## `connect(networkId)`

| | Lace 2.5.3 | 1AM 6.4.37 |
|---|---|---|
| Wallet is locked | The promise **stays pending** while Lace shows its own unlock step, then carries on [Lace source 12-21]. To the page this is silence | With a session still alive for the site: answers at once, although locked, and the reads then fail. Without one: 1AM opens its window [1AM package 12-21]; what that shows, and what the page gets, is [unchecked] |
| The player says no | `Rejected` "Access to wallet api denied" [Lace source 12-21] | `Rejected` "User rejected the connection" [1AM package 12-21] |
| Right after the player said no | asks again on the next connect [Lace source 12-21] | turns the site away for a few seconds: `Rejected` "Connection was denied — all requests from this origin are blocked" [1AM package 12-21] |
| The player closes the window without answering | the same `Rejected` [Lace source 12-21] | `InternalError` "Wallet UI disconnected", once no 1AM window, tab or side panel is left open. While one is, it keeps waiting, 5 minutes at most [1AM package 12-21] |
| A second connect while the first is unanswered | [unchecked] | `InternalError` "Connection request already pending" [1AM package 12-21] |
| The site has a session already | asks for access again on every connect [Lace source 12-21] | answers at once **for the network it is on, whatever network was asked for**, and asks the player nothing [1AM package 12-21] |
| Wallet is on another network | `InvalidRequest` **"Network ID mismatch"**. It names no network [Lace source 12-21] | `InvalidRequest` **"Network mismatch. Wallet is on X, requested Y. Switch networks in 1AM and try again."** It names X [1AM package 12-21] |
| Order of the checks | Asks the player for access **first**, then checks the network. A refusal can come after the player approved [Lace source 12-21] | Its window can open first; it then checks the network **before** it asks, so on a mismatch there is nothing to approve [1AM package 12-21]. (6.4.20 was read as opening no window) |
| A network id it doesn't know or has turned off | `InvalidRequest` "Invalid network ID: …" or "Unsupported network ID: …", followed by a list of networks [Lace source 12-21] | `InvalidRequest` "Unknown network: …" [1AM package 12-21] |
| No Midnight wallet set up | `InternalError` "No Midnight wallet available. Please create or restore a wallet first." [Lace source 12-21] | [unchecked] |
| Dapp connection turned off | `InternalError` "Midnight wallet API is not available. The DApp connector functionality may be disabled." [Lace source 12-21] | [unchecked] |
| Empty network id | refused [Lace source 12-21] | treated as a match: connects on whatever it is on [1AM package 12-21]. Not in the spec. Don't use it |

What follows for a page:

- **A connect can stay silent for ever.** A locked wallet, a window hidden behind the page, a window that opened blank, an extension whose background process died: none of them answers. Every connect needs a timeout and a Cancel.
- **Lace's refusal lists networks in two of its texts.** That list is what Lace supports, not where the wallet is. `networkOfError()` reads only 1AM's "wallet is on X" form.
- **Read the network after every connect.** "It connected" doesn't mean "it is on the network I asked for": 1AM with a live session answers for its own.
- **Don't try `connect()` network by network** to find a Lace wallet's network. Each try can open Lace's access window, and only the first has the click behind it. Ask the player.

## After connect, the player switches network in the wallet

| | Lace 2.5.3 | 1AM 6.4.37 |
|---|---|---|
| The session | **Stays.** Lace never throws `Disconnected` in its Midnight connector [Lace source 12-21] | **Ends** [1AM package 12-21]. [seen] on a staging page on 20 November 2026: a real 1AM flipped Preview, Preprod, Preview and the page followed each time |
| `getConnectionStatus()` | `connected` with the **new** `networkId` [Lace source 12-21] | `{ status: 'disconnected' }` [1AM package 12-21] |
| Any other call | Answers for the network Lace is on now. Nothing throws for the change itself | `Disconnected` "Network changed - please reconnect" (1AM writes some of these with a long dash) [1AM package 12-21] |
| A call on a locked wallet | `Rejected` "Wallet is locked. Please unlock the wallet first." [Lace source 12-21] | `InternalError` "Wallet is locked — open 1AM to unlock it"; `getConnectionStatus()` still says `connected` [1AM package 12-21] |
| Other ways a session ends | A lost binding is `InternalError` "No account is connected for this dApp. Please reconnect." [Lace source 12-21] | After 24 hours, or when the wallet or account changes [1AM package 12-21] |
| Page-side limits | none found | 200 requests per 10 s, 100 pending, 5 minutes per request, each failing `InternalError` [1AM package 12-21] |
| Methods that throw | `getTxHistory()` and `hintUsage()` throw a plain "Method not implemented." [Lace source 12-21] | none of the connector's own: both are there [1AM package 12-21] |

**Why `guardSend` exists.** On Lace nothing fails when the network changes. A page that doesn't compare the network before it builds a transaction will build it with the new network's balances for the old network's contract.

**Why the follower stops after one failed reconnect.** With 1AM, a `disconnected` status usually means a network change, and the only way to learn the new network is one fresh `connect(here)`: it works (still here) or is refused with "Wallet is on X". Anything else (the player said no, no answer, an expired session asking for approval again) is not an answer. A page that asks again on every poll opens a wallet window every few seconds.

**Why the door doesn't reconnect by itself.** That one fresh `connect(here)` is a connect nobody pressed for. When 1AM is on the page's network it can make 1AM show an approval window out of nowhere. So the door's default is to say "1AM ended its connection… Press Connect 1AM to carry on", and the press does the asking. `quietRelink: true` turns the quiet connect on, capped at one for each time the player pressed Connect. Lace needs neither: it keeps its session and reports the new network.

## Fees and DUST

- A fee is paid in DUST. DUST builds up from the NIGHT a wallet holds, once the wallet has registered that NIGHT for it. Test NIGHT comes from each network's faucet. [docs 12-21]
- **1AM** registers and pays [seen, in our own use].
- **Lace:** an issue open since 5 November 2026 (lace#2274) reports that registering test NIGHT for DUST fails on Preprod with "InsufficientFunds: could not balance dust". It was still open on 21 December 2026, and the 2.5.1 to 2.5.3 release notes don't mention a fix. Whether Lace 2.5.3 can register today is **[unchecked]**. The door says "has no DUST" for any wallet with a zero balance, and says nothing wallet-specific.
- Units: 1 NIGHT is 10^6 STAR; 1 DUST is 10^15 SPECK. The unshielded NIGHT token type is 32 zero bytes. [unchecked since 11-20]

## Proofs

- **Lace** proves through a "proof generator" the player picks in its Midnight settings. The default on every network is a proof server on the player's own computer, `http://localhost:6300`. Recent releases can also prove inside the wallet, or on a remote proof server [docs 12-21]. `getConfiguration().proverServerUri` is the server's address in the first case and `undefined` otherwise. [Lace source 12-21]
- When the local proof server isn't running, the page gets whatever Lace's fetch threw, or a plain `Error` "Proof server returned <status>: …". It is not a connector error with a code. [Lace source 12-21] The door's `explain()` matches the words "proof server", "prover" and "proving" for this.
- The proof server for the current ledger is 9.0.2. [docs 12-21]
- **1AM** proves inside the wallet and needs no server. [docs 12-21]

## Networks

| | Preview | Preprod | Mainnet |
|---|---|---|---|
| Address prefix | `mn_addr_preview1…` | `mn_addr_preprod1…` | `mn_addr1…` |
| Faucet | `faucet.preview.midnight.network` | `faucet.preprod.midnight.network` | none |
| Public indexer with no key | **yes** (alive on 21 December 2026) | **no**: Midnight's own answers 410 since 9 October 2026, and Blockfrost, which Midnight's page still named on 21 December, closes its Preprod service on 30 December 2026. See [deploy-per-network.md](deploy-per-network.md) for what is left | no |
| In this skill | on | on | **off** |

All [docs 12-21] except the two indexer answers, which were one request each, and Blockfrost's date, which is from [its own notice](https://blog.blockfrost.io/blockfrost-is-shutting-down). **A wallet reads the chain through an indexer too.** Which provider 1AM and Lace use for Preprod after 30 December is [unchecked]: if a wallet stops syncing on Preprod, no page can fix that, and Preview is the network to use. Both test networks run Ledger 9 since early November 2026. Addresses on one network mean nothing on another, and a contract needs its own deploy on each.

## Sources

- Connector: the [npm package](https://www.npmjs.com/package/@midnightntwrk/dapp-connector-api) and its [specification](https://github.com/midnightntwrk/midnight-dapp-connector-api/blob/main/SPECIFICATION.md).
- Lace: [the Midnight connector module at 2.5.3](https://github.com/input-output-hk/lace/tree/lace-extension%402.5.3/packages/module/dapp-connector-midnight/src) and [releases](https://github.com/input-output-hk/lace/releases).
- 1AM: its [Chrome Web Store page](https://chromewebstore.google.com/detail/1am/bphnkdkcnfhompoegfpgnkidcjfbojjp).
- Midnight docs: [networks and environments](https://docs.midnight.network/guides/networks-and-environments), and the wallet integration pages in the [docs repository](https://github.com/midnightntwrk/midnight-docs).
