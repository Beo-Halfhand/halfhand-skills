# What the wallets really do

Read this before you trust a line in it. Each fact carries a tag that says how it was checked:

- **[typings 12-21]**: read in the published typings of `@midnightntwrk/dapp-connector-api` 4.1.0 on 21 December 2026.
- **[Lace source 12-21]**: read in Lace's source at its 2.5.2 extension release tag on 27 November 2026, and checked against 2.5.3 on 21 December 2026: two files of its connector module changed, neither in a way that touches a row here. Read, not run.
- **[1AM package 12-21]**: read in the public 1AM extension package, version 6.4.37 (17 December 2026), on 21 December 2026. Read, not run. 1AM publishes no connector documentation we could find.
- **[docs 12-21]**: from Midnight's own documentation, read 21 December 2026.
- **[seen]**: seen with the real extension on a page of ours.
- **[seen 12-23]**: seen by a person on 23 December 2026 with the real 1AM 6.4.37 or Lace 2.5.3, on version 0.5.0 of this door.
- **[unchecked]**: inferred, or reported once. Needs a real-wallet run before you tell a player.

**Status.** The pretend wallets in this skill's demo and self-test act as these rows read. They are not a recording of either wallet. The first version of them got one row wrong (they never opened a window), and 191 checks passed on a door that failed a person with a real 1AM within minutes, on 22 December 2026. Rows marked **[seen 12-22]** are what that person saw; the rows around them were read again that day. The same evening the real 1AM went through the demo of version 0.4.0 (connect, switch there and back, Reject, no wallet) and all of it worked. On 23 December a person took version 0.5.0 through both real wallets: a no, a yes, a switch and a lock in each. Rows marked **[seen 12-23]** are from that run; the rest is still from their code. Wallets update often: re-check a row before you rely on it, and do [the run with real wallets](wallet-checklist.md) before you write "tested with 1AM and Lace" about a page of yours.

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
| Wallet is locked | The promise **stays pending** while Lace shows its own unlock step, then carries on [Lace source 12-21]. To the page this is silence | With a session still alive for the site: answers at once, although locked, and balances still come from memory (see the row about locking, below). Without one: 1AM opens its window [1AM package 12-21]; what that shows, and what the page gets, is [unchecked] |
| The player says no | `Rejected` "Access to wallet api denied" [Lace source 12-21] [seen 12-23] | `Rejected` "User rejected the connection" [1AM package 12-21] [seen 12-23] |
| Right after the player said no | asks again on the next connect [Lace source 12-21] | turns the site away for a few seconds: `Rejected` "Connection was denied — all requests from this origin are blocked" [1AM package 12-21] |
| The player closes the window without answering | the same `Rejected` [Lace source 12-21] | `InternalError` "Wallet UI disconnected", once no 1AM window, tab or side panel is left open. While one is, it keeps waiting, 5 minutes at most [1AM package 12-21]. During a send the answer is the same, and doesn't tell whether they had approved, so the door says it may have gone out |
| A second connect while the first is unanswered | [unchecked] | `InternalError` "Connection request already pending" [1AM package 12-21] |
| The site is known already | connects without a window, unless there is more than one wallet or account [Lace source 12-21] | with a live session: answers at once, no window, **for the network it is on, whatever was asked for** [1AM package 12-21] |
| Wallet is on another network | `InvalidRequest` **"Network ID mismatch"**. It names no network [Lace source 12-21] | `InvalidRequest` **"Network mismatch. Wallet is on X, requested Y. Switch networks in 1AM and try again."** It names X [1AM package 12-21] |
| Order of the checks | Asks the person for access **first** (a window only if this site isn't allowed yet, or there is more than one wallet or account), then checks the network, then asks to be unlocked [Lace source 12-21] | With no live session it **always opens its window first**, and only that window compares networks. On a mismatch it stays open **with nothing in it to approve** [seen 12-22] |
| Asked again straight after a mismatch | Nothing blocks it. It may ask for access again if there is more than one account [Lace source 12-21] | Nothing blocks it: a mismatch doesn't count as a no. The approval shows in the window that is already open [1AM package 12-21] |
| A network id it doesn't know or has turned off | `InvalidRequest` "Invalid network ID: …" or "Unsupported network ID: …", followed by a list of networks [Lace source 12-21] | `InvalidRequest` "Unknown network: …" [1AM package 12-21] |
| No Midnight wallet set up | `InternalError` "No Midnight wallet available. Please create or restore a wallet first." [Lace source 12-21] | [unchecked] |
| Dapp connection turned off | `InternalError` "Midnight wallet API is not available. The DApp connector functionality may be disabled." [Lace source 12-21] | [unchecked] |
| Empty network id | refused [Lace source 12-21] | treated as a match: connects on whatever it is on [1AM package 12-21]. Not in the spec. Don't use it |

What follows for a page:

- **A connect can stay silent for ever.** A locked wallet, a window hidden behind the page, a window that opened blank, an extension whose background process died: none of them answers. Every connect needs a timeout and a Cancel.
- **Lace's refusal lists networks in two of its texts.** That list is what Lace supports, not where the wallet is. `networkOfError()` reads only 1AM's "wallet is on X" form.
- **Read the network after every connect.** "It connected" doesn't mean "it is on the network I asked for": 1AM with a live session answers for its own.
- **One press can be enough.** 1AM's refusal names its network, so ask again for that one at once, inside the same press. Lace names nothing, so with two networks try the other one. That is what `reach()` in the door does. Never do it outside a press.
- **Ask first for the network that wallet was on last.** Then 1AM's window almost never opens empty.

## After connect, the player switches network in the wallet

| | Lace 2.5.3 | 1AM 6.4.37 |
|---|---|---|
| The session | **Stays.** Lace never throws `Disconnected` in its Midnight connector [Lace source 12-21] | **Ends** [1AM package 12-21]. [seen] on a staging page on 20 November 2026: a real 1AM flipped Preview, Preprod, Preview and the page followed each time |
| `getConnectionStatus()` | `connected` with the **new** `networkId` [Lace source 12-21] [seen 12-23: the page noticed by itself] | `{ status: 'disconnected' }` [1AM package 12-21] |
| Any other call | Answers for the network Lace is on now. Nothing throws for the change itself | `Disconnected` "Network changed - please reconnect" (1AM writes some of these with a long dash) [1AM package 12-21] |
| A call on a locked wallet | `Rejected` "Wallet is locked. Please unlock the wallet first." [Lace source 12-21] [seen 12-23: nothing was signed, and after unlocking the page was connected again by itself] | Balances are answered from memory, as if nothing happened, so **a page can't see that 1AM is locked**, only find out: anything that needs a key (`signData()`, a transfer, balancing, submitting) is refused at once, with no window: `InternalError` "Wallet is locked — open 1AM to unlock it". So is a balance read while it hasn't caught up [1AM package 12-22]. [seen 12-23]: a locked 1AM signed nothing, and the page found out only by asking |
| `signData()` while unlocked | opens its "Sign data" window; after "Sign" it may ask for the password [Lace source 12-22] | opens its window, or uses the one that is open: "Sign Data" [1AM package 12-22] |
| Connecting again after a switch | no window, if the site is on its list and there is one account [Lace source 12-21] | **always opens its window and asks again**: the yes was for the old network. This is right, and it is what somebody means by "it opened by itself" [1AM package 12-22] [seen 12-22] |
| A balance read after a switch | **Can open Lace's unlock window**, unasked: the account it lent the site belongs to the other network [Lace source 12-21]. Connect again first | fails with `Disconnected` [1AM package 12-21] |
| Why it ended | says nothing | The first call after the change hears the reason ("Network changed", "Wallet account changed", "Connection expired"); later ones hear "Not connected". `getConnectionStatus()` swallows it. `hintUsage([])` passes it on and opens nothing [1AM package 12-21] |
| Other ways a session ends | A lost binding is `InternalError` "No account is connected for this dApp. Please reconnect." [Lace source 12-21] | After 24 hours, or when the wallet or account changes [1AM package 12-21] |
| Page-side limits | none found | 200 requests per 10 s, 100 pending, 5 minutes per request, each failing `InternalError` [1AM package 12-21] |
| Methods that throw | `getTxHistory()` and `hintUsage()` throw a plain "Method not implemented." [Lace source 12-21] | none of the connector's own: both are there [1AM package 12-21] |

## What their windows and menus are called

Tell a person which button, by its name, and where it is: "in 1AM's window, not on this page". On 22 December 2026 somebody looked for the wallet's no on our page. These are the English texts; 1AM also comes in Spanish, Japanese and Korean.

| | Lace 2.5.3 | 1AM 6.4.37 |
|---|---|---|
| The window that asks to connect | "Authorize DApp": **Authorize**, **Cancel** | "Connection Request": **Approve**, **Reject** |
| The window that asks to sign words | "Sign data": **Sign**, **Deny** | "Sign Data": **Approve**, **Reject** |
| Locking it | No lock button was found, in its texts or by the person who looked [seen 12-23]. It locks itself: Settings, "Modify app lockout time"; one minute was used (its published English file writes "Modify App Lock Timeout"). A page that looks every two seconds doesn't keep it awake [seen 12-23] | "Lock Wallet" in its menu |
| The list of sites | Settings, "Authorized DApps", **Remove** | Settings lists connected sites, with **Disconnect** |

Lace's texts are from its published English file, 1AM's from its package, both read on 22 December 2026.

**Why the guard exists.** On Lace nothing fails when the network changes. A page that doesn't compare the network before it builds a transaction will build it with the new network's balances for the old network's contract.

**Why the door asks and doesn't act.** After a 1AM switch, the only way to learn the new network is a fresh `connect()`, and that opens 1AM's window. So the door says "You switched networks in 1AM. Use Preprod now?" (with two networks, the other one is the only guess, and pressing finds out if it was wrong), and the press does the asking. For the same reason a plain reload connects nothing.

**Why Lace's balances wait for a yes.** See the row above. The door remembers which network Lace last connected for, and reads nothing for another one until the person has pressed "Use …".

**Why 1AM's amounts aren't read on a timer.** The first balance read of a 1AM that is catching up can open its window [1AM package 12-21], and it can fall behind at any time. So the door reads once after a connect, and then only when somebody presses. While 1AM says it is catching up the door does ask again by itself: 1AM opens its window for that once per connect at most, so asking again opens nothing [1AM package 12-21].

## Fees and DUST

- A fee is paid in DUST. DUST builds up from the NIGHT a wallet holds, once the wallet has registered that NIGHT for it. Test NIGHT comes from each network's faucet. [docs 12-21]
- **1AM** registers and pays [seen, in our own use].
- **Lace:** an issue open since 5 November 2026 (lace#2274) reports that registering test NIGHT for DUST fails on Preprod with "InsufficientFunds: could not balance dust". It was still open on 21 December 2026, and the 2.5.1 to 2.5.3 release notes don't mention a fix. Whether Lace 2.5.3 can register today is **[unchecked]**. The door says "has no DUST" for any wallet with a zero balance, and says nothing wallet-specific.
- Units: 1 NIGHT is 10^6 STAR; 1 DUST is 10^15 SPECK. The unshielded NIGHT token type is 32 zero bytes. [unchecked since 11-20]

## Proofs

- **Lace** proves through a "proof generator" the player picks in its Midnight settings. The default on every network is a proof server on the player's own computer, `http://localhost:6300`. Recent releases can also prove inside the wallet, or on a remote proof server [docs 12-21]. `getConfiguration().proverServerUri` is the server's address in the first case and `undefined` otherwise. [Lace source 12-21]
- When the local proof server isn't running, the page gets whatever Lace's fetch threw, or a plain `Error` "Proof server returned <status>: …". It is not a connector error with a code. [Lace source 12-21] The door's `explain()` goes by "proof server", "failed to prove", "proving failed" and "proof generation failed". Any other words there, such as "Failed to fetch", it calls `unsure`: the safe side.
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
