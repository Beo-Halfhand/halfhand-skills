# What the door says, and when

What the door says when something goes wrong. The first table is `explain(error, ctx)` in [`scripts/wallet-door.js`](../scripts/wallet-door.js), which turns a wallet's error into a sentence. The tables after it are the door's own sentences and the guard's. In the first table `kind` is what your code gets, the sentence is what the player reads. Use `explain()` for your own sends too, with `doing: 'send'`: "Nothing was connected." becomes "Nothing was sent.", and only where the error is one a wallet gives before it sends. Every other error of a send is `unsure`.

It reads the connector's error **code** where the code settles it (`Rejected`, `InsufficientFunds`, `Disconnected`, `InvalidRequest` for a network refusal). Four kinds can only be told from the words, because the wallet sends them under a general code: `locked`, `no-account`, `disabled` and `extension`. Words differ per wallet and change between versions, so anything unrecognised falls to `other` (for a send, to `unsure`). The last column says how sure the trigger is; the tags are the ones in [wallets.md](wallets.md).

| `kind` | The player reads | Trigger | Try again offered | How sure |
|---|---|---|---|---|
| `timeout` | "*Wallet* didn't answer in 90 seconds, so this page stopped waiting. Nothing was connected. Open *Wallet* from the browser's toolbar, unlock it if it asks, then try again." | the page's own clock | yes | the page's own rule |
| `cancelled` | "You stopped waiting for *Wallet*. Nothing was connected." | the player pressed Cancel (the guest button ends the wait too, and shows no sentence) | back to the picker | the page's own rule |
| `locked` | "*Wallet* is locked. Nothing was connected. Open it from the browser's toolbar, unlock it, then try again." | the words "is locked" or "unlock" in the error. Lace sends `Rejected` "Wallet is locked. Please unlock the wallet first." for a call on a locked wallet | yes | [Lace source 12-21], [1AM package 12-21] (`InternalError` "Wallet is locked — open 1AM to unlock it"). A locked Lace at **connect** sends nothing at all: that is the `timeout` row, and the hint after 8 seconds says the wallet may be asking to be unlocked |
| `rejected` | "*Wallet* didn't give this page permission: the request was declined, or its window was closed. Nothing was connected." | code `Rejected` or `PermissionRejected`, or 1AM's "Wallet UI disconnected" (its window was closed) | yes | [typings 12-21], [Lace source 12-21], [1AM package 12-21] |
| `pending` | "*Wallet* is still waiting for an answer to an earlier request. Nothing was connected. Open *Wallet* from the browser's toolbar and answer it there, then try again." | at connect: "already pending", "too many pending". For a send it is `unsure`: 1AM says this for a minute after a send that went through, too | yes | [1AM package 12-21] |
| `unsure` | "*Wallet* didn't say how this ended, so this page can't tell whether it was sent. Look at the activity in *Wallet* before you try again. It said: "…"" | only with `doing: 'send'`: every error that isn't sure to come from before the send. A timeout, a lost connection, "Failed to fetch", a dead extension, anything unknown | no: it may have gone out | the page's own rule |
| `network` | "*Wallet* is on Midnight Preprod, and this page is on Preview. …" or "*Wallet* isn't on Midnight Preview, and didn't say which network it is on. …" | code `InvalidRequest` with "Network mismatch" or "Network ID mismatch", or a wallet that connected and then reported another network | the door moves the page, asks which network, or says what to switch | [Lace source 12-21], [1AM package 12-21] |
| `network-unknown` | "*Wallet* doesn't offer Midnight Preview. It may be an older version, or have that network turned off in its settings. …" | "Unknown network", "Invalid network ID", "Unsupported network" | no | [Lace source 12-21], [1AM package 12-21] |
| `no-account` | "*Wallet* has no Midnight wallet set up yet. Nothing was connected. Create or restore one in *Wallet*, then try again." | "create or restore a wallet" | no | [Lace source 12-21] |
| `disabled` | "*Wallet* has its dapp connection for Midnight turned off. Nothing was connected. Turn it on in *Wallet*'s settings, then reload this page." | "connector functionality may be disabled" | no | [Lace source 12-21] |
| `extension` | "*Wallet*'s extension stopped answering this page. That happens when the extension updates or restarts while the page is open. Reload this page, then try again." | the browser's own "Extension context invalidated", "Receiving end does not exist", "message port closed" | no: only a reload helps | the browser's texts. [seen] once as a message-port error behind a blank wallet window |
| `old` | "This page needs a newer *Wallet*: it speaks version 3.x of the Midnight connector, and this page needs version 4. Update *Wallet*, then reload this page." | `apiVersion` doesn't start with `4.`. The wallet is never called | no | [typings 12-21] |
| `lost` | "*Wallet* ended its connection to this page. It does that when its network or account changes, and after a day. Connect again." | code `Disconnected`, or Lace's "No account is connected" | yes | [1AM package 12-21]; Lace's words [Lace source 12-21] |
| `funds` | "*Wallet* doesn't hold enough on Midnight Preview for this. Nothing was sent. A fee is paid in DUST, which a wallet builds up from the NIGHT it holds; test NIGHT comes from the network's faucet." | code `InsufficientFunds` | no | [typings 12-21] |
| `dust` | "*Wallet* has no DUST to pay the fee on Midnight Preview. …" | the word "dust" in an error with another code | no | [unchecked]: no wallet's exact words were read for this |
| `proof` | For Lace: "Lace couldn't make the proof this needs. Nothing was sent. Unless you changed it, Lace sends proofs to a proof server on your own computer, and that has to be running. Start it, or pick another proof generator in Lace's Midnight settings, then try again." For other wallets: the wallet's own words, clipped. | the words "proof server", "prover", "proving" | no | Lace's default and its "Proof server returned …" text: [Lace source 12-21]. What the page really receives when the server is down: [unchecked] |
| `unreachable` | "*Wallet* couldn't reach Midnight Preview. Nothing was connected. The network's own services may be down or restarting, or the wallet may still be syncing. Wait a minute, then try again." Or, when the browser says it is offline: "This computer looks offline, …" | "Failed to fetch", "timed out", "syncing", "indexer", "websocket" and the like. For a send only "Wallet is syncing": the rest is `unsure` | yes | [unchecked]: a best guess from generic network words |
| `no-answer` | "*Wallet* connected but didn't say which network it is on, so this page won't use it. Try again." | both `getConnectionStatus()` and `getConfiguration()` failed or took over 8 seconds | yes | the page's own rule |
| `other` | "*Wallet* couldn't connect. Nothing was connected. It said: "…"" (the wallet's words, clipped to 140 characters, as text) | anything else | yes | n/a |

## Before the first send

`walletWarnings()` gives these right after connect, on a page that sends (`sends: true`, the default):

| The player reads | When |
|---|---|
| "*Wallet* has no DUST on Midnight Preview, so it can't pay a fee yet. DUST builds up from the NIGHT a wallet holds." | `getDustBalance().balance` is zero |
| "*Wallet* is locked, so this page can't read it. Unlock *Wallet* before you send anything." | it is connected, but a balance read failed with "is locked". 1AM stays connected while it is locked |
| "*Wallet* didn't answer for DUST, so this page can't tell whether it can pay a fee." (it names whichever reads failed: NIGHT, DUST, shielded tokens) | any balance read failed or took over 8 seconds |
| "Lace is set to make proofs through a proof server on your own computer. If a send stops at the proof, start that proof server, or pick another proof generator in Lace's Midnight settings." | the wallet is Lace and `getConfiguration().proverServerUri` points at this computer |

A page that never sends (sign-in only, or a free signature) passes `sends: false` and shows none of them.

## The door's own sentences

The sentences for when something is off. The door's ordinary lines aren't listed here: "Waiting for *Wallet*. Approve the request in its window." and its hint, "Choose the wallet to use here. This page asks nothing of a wallet until you press its button.", "No Midnight wallet was found in this browser…", "*Wallet*, used here last time, isn't in this browser now." and "You're carrying on without a wallet."

| The player reads | When |
|---|---|
| "*Wallet* isn't on Midnight Preview, and didn't say which network it is on. Nothing was connected. *App* is also on Preprod: say where *Wallet* is, or switch it to Preview." | Lace's refusal at connect, on a page with more than one network. One button per other network follows |
| "*Wallet* is on Midnight Preprod, and this page is on Preview. Switch *Wallet* to Preview, then try again. Nothing was connected." | the wallet is on another listed network and the page has `followWallet: false` |
| "*Wallet* is on Midnight mainnet. *App* doesn't run on mainnet: it runs on the test networks Preview and Preprod, with test tokens only. Switch *Wallet* to one of those to use it. Nothing was connected." | the wallet is on mainnet at connect. A network the page isn't on gets the same shape. Mid-session the same sentence ends "Nothing was sent." and sits under the status line |
| "*Wallet* isn't on Midnight Preview, and didn't say which network it is on. Nothing was connected. Switch *Wallet* to Preview, then try again." | Lace's refusal at connect, on a page with one network or with `followWallet: false` |
| "Taking *App* to Midnight Preprod…" with **Stay on Preview** | the page is finishing what was in flight before it moves |
| "*App* moved to Midnight Preprod, where *Wallet* is. Press Connect *Wallet* to carry on." (or "…where you said *Wallet* is…" after the Lace question) | first line after the reload |
| "*App* couldn't leave Preview yet: …" | your `beforeLeave` threw, or took longer than 20 seconds |
| "*App* stays on Midnight Preview." | the player pressed Stay |
| "This browser didn't keep the network choice (cookies are off for this site), so *App* stays on Preview." | a move was asked for and the cookie didn't stick |
| "*Wallet* is on Midnight Mainnet now. Nothing can be sent from this page until it is back on Preview." | a connected Lace went to a network the page isn't on. `door.api` is null until it is back |
| "*Wallet* ended its connection to this page. It does that when its network or account changes, and after a day. Press Connect *Wallet* to carry on." | the wallet said `disconnected` (1AM does after any network change) |
| "*Wallet* is locked, so this page can't tell which network it is on. Unlock *Wallet* to carry on." | a connected Lace was locked. It goes when the wallet answers again |
| "*Wallet* isn't answering right now, so this page can't tell whether it is still connected. If this stays, reload the page." | no answer in 16 seconds, or two odd answers in a row |
| "*Wallet* no longer lists this page as connected. Press Connect *Wallet* to carry on." | Lace: the site was taken off its list, or its account is gone |
| "*Wallet* ended its connection to this page again. Press Connect *Wallet* to carry on." | with `quietRelink`: the one quiet reconnect is used up |
| "*Wallet* disconnected and didn't answer when asked again. Press Connect *Wallet* when you're ready." | with `quietRelink`: the quiet reconnect got no answer in 30 seconds |
| "*Wallet* is on Midnight Preprod, and this page stays on Preview. Switch *Wallet* back to Preview to carry on here. Nothing was sent." | with `followWallet: false`: a connected wallet went to another network on your list. `door.api` is null until it is back. (When 1AM's quiet reconnect finds this out, the sentence ends "…then press Connect *Wallet*.") |
| "*App* couldn't switch networks: …. *Wallet* is on Midnight Preprod; nothing can be sent from this page until it is back on Preview." | the wallet started a move and it didn't happen (your `beforeLeave` threw or ran out of time, or the cookie didn't stick). `door.api` is null until the wallet is back |
| "That wallet isn't in this browser any more. Choose one that is." | the remembered wallet's extension was removed |
| "This page stopped using *Wallet*. To take away its permission, use *Wallet*'s own list of connected sites." | the player pressed Stop using |
| "… (*App* hit an error after connecting: …)" | your `onConnected` threw |

## The guard's answers

`door.guard()` and `guardSend()` give `{ ok: true }` or `{ ok: false, code, text }`.

| `code` | The player reads | Meaning for your code |
|---|---|---|
| `NoWallet` | "Connect a wallet to do this. Nothing was sent." | a guest: this is the moment to call `door.open()` |
| `Disconnected` | "*Wallet* is no longer connected to this page. Nothing was sent." | the wallet ended its connection. Don't open the picker: the door is already saying why, with a button to connect again |
| `ReadOnly` | "*App* only shows Midnight Preprod here: you can't send on it from this page. Nothing was sent." | the page's network is in `read`, not `play` |
| `NetworkMoved` | "*Wallet* is on Midnight Preprod, but this page is on Preview. Nothing was sent." Or, just after the wallet came back: "*Wallet* isn't ready on Midnight Preview yet. Nothing was sent. Try again in a moment." | the wallet changed network; the door is about to move the page or say so. `guard()` never says ok while `door.api` is null |
| `Disconnected` | "*Wallet* has disconnected from this page. Connect again. Nothing was sent." | the session ended |
| `Locked` | "*Wallet* is locked. Unlock it, then try again. Nothing was sent." | a connected Lace answers nothing while it is locked. (1AM still says which network it is on, so the guard says ok, and the send then fails with "Wallet is locked") |
| `NoAnswer` | "*Wallet* didn't answer, so the page can't be sure which network it is on. Nothing was sent." | slow or odd: never send on a guess |

For a send that was already running when the wallet moved, `mayStillLandText({ what, from })` gives: "*That* may still land on Midnight Preview. Check your wallet's history there before trying again: this page won't send it again by itself."

## Rules for your own messages

- Say what did **not** happen: "Nothing was sent", "Nothing was connected". A player who isn't sure presses the button again.
- Name both networks when they differ. "Wrong network" makes the player ask somebody.
- Put a wallet's own words on the page with `textContent`, clipped. Never as HTML, and never as the whole message.
- One sentence about what happened, one about what to do. No error codes on the page; put them in your log.
