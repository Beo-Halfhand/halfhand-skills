# Every line the door can say

All but a few live in [`door/door-words.js`](../door/door-words.js); the others are named at the end of the send part. Don’t edit that file; pass your own with `walletDoor(host, { words: { notConnected: 'Hello.' } })`. The last column is its name. `1AM`, `Lace`, `Preview` and `Preprod` stand for whatever is true at that moment. The self-test fails if this page and the code differ.

### Not connected

| It says | When | Name |
|---|---|---|
| Not connected. | Nothing is connected. The first thing everybody sees | `notConnected` |
| You used 1AM here last time. | They used a wallet here before | `usedBefore` |
| You’re using this page without a wallet. | They pressed “Continue without a wallet” | `guestNow` |
| There’s no Midnight wallet in this browser. 1AM and Lace are two you can add. | No wallet turned up in the first second | `noWallet` |
| We looked again. There’s still no Midnight wallet in this browser. | They pressed “Look again” | `stillNone` |
| That wallet isn’t in this browser any more. | The wallet they used was removed from the browser | `walletGone` |
| You stopped asking. Nothing was connected. | They pressed “Stop asking” | `stopped` |
| This page stopped using 1AM. To take this page off its list too, open 1AM. | They pressed “Stop using 1AM” | `stoppedUsing` |
| You switched networks in 1AM. This page stays on Preview. | Not connected any more: they switched 1AM and pressed “Stay” | `stayed` |
| needs an update | Next to a wallet that is too old to use | `needsUpdate` |

### Asking the wallet

| It says | When | Name |
|---|---|---|
| Asking 1AM… | They pressed Connect | `asking` |
| Answer in 1AM’s own window, not on this page. | Under it | `askingSub` |
| Don’t see a window? Click 1AM’s icon at the top of your browser. It may want you to unlock it first. | Nothing happened for 8 seconds | `hint` |
| Finishing with 1AM on Preprod… | The page reloaded because they pressed “Use Preprod” | `finishing` |
| If 1AM opens, it wants one more yes. | Under it | `finishingSub` |

### Connected

| It says | When | Name |
|---|---|---|
| Connected to 1AM on Preview. | The wallet is ready | `connected` |
| It holds 20 tNIGHT and 1.3 DUST. | Under it | `holds` |
| Looking at what it holds… | For the moment before the amounts arrive | `reading` |
| It didn’t say what it holds. | The wallet didn’t give its amounts. Lace is asked again by itself, 1AM when they press “Check what it holds” | `cantSee` |
| 1AM is still catching up. What it holds will show here soon. | The wallet hasn’t caught up with the network | `syncing` |
| To use Preprod, switch 1AM to Preprod. This page will notice. | They pressed the other network’s button | `switchTip` |
| 1AM has no DUST here yet, so it can’t pay a fee. DUST builds up from the NIGHT you hold. | No DUST, on a page that sends things | `noDust` |
| Lace may need its helper program running on this computer before you send anything. | Lace makes its proofs on this computer, on a page that sends things | `localProver` |
| This page had a problem after connecting: (the site’s words) | The site’s own code failed after connecting | `pageTrouble` |

### Your wallet is on the other network

| It says | When | Name |
|---|---|---|
| Your 1AM is on Preprod. | They just connected, and the wallet is on the other network | `first` |
| Use Preprod? | The question | `firstAsk` |
| You switched Lace to Preprod. | Lace was switched while connected | `switched` |
| You switched networks in 1AM. | 1AM was switched while connected (it doesn’t say where it went) | `switchedUnnamed` |
| Use Preprod now? | The question | `switchedAsk` |
| 1AM will ask you again in its own window. It does that after every switch. | Above the question, for 1AM once it hung up | `askedAgain` |
| Lace is on another network: Preprod. | They pressed “Stay”, and the wallet is still elsewhere | `away` |
| This page stays on Preview. | Under it | `awaySub` |

### Your wallet is somewhere this page doesn’t work

| It says | When | Name |
|---|---|---|
| Lace is on another network: Mainnet. | A connected wallet moved to a network the page doesn’t use | `notHere` |
| That’s real money. This page is for tNIGHT, on Preview and Preprod. Switch 1AM to one of them. | Under it, for mainnet | `mainnetSub` |
| This page works on Preview and Preprod. Switch 1AM to one of them. | Under it, for one it knows | `notHereSub` |
| This page doesn’t know that network. It works on Preview and Preprod. Switch 1AM to one of them. | Under it, for one it doesn’t know (its name is in quotes above) | `unknownSub` |
| 1AM was on another network: Mainnet. | The same, when the wallet isn’t connected, so it may have moved since | `wasThere` |
| Then press “Try again”. | After that | `thenAgain` |
| Lace is on another network. | The wallet won’t say which network, and it isn’t one of ours | `somewhere` |

### Locked, or silent

| It says | When | Name |
|---|---|---|
| Lace is locked. | The wallet locked while connected | `locked` |
| Unlock it and we’ll pick up where you were. | Under it | `lockedSub` |
| 1AM was locked, so it said no. | 1AM said no to your page because it was locked (your page told the door: `door.explain(e)`) | `wasLocked` |
| Nothing was sent or signed. Unlock 1AM, then try again. | Under it | `wasLockedSub` |
| Lace isn’t answering. | The wallet stopped answering | `quiet` |
| We’ll keep trying. If this stays, reload the page. | Under it | `quietSub` |

### The wallet hung up

| It says | When | Name |
|---|---|---|
| You switched accounts in 1AM. | They picked another account in 1AM | `account` |
| Connect again to use this one. | Under it | `accountSub` |
| 1AM ended the connection. | 1AM ended it | `ended` |
| It does that after a day. Connect again to carry on. | Under it, when it was a day old | `expiredSub` |
| Connect again to carry on. | Under it, for any other reason | `endedSub` |
| Lace took this page off its list. | They took the page off Lace’s list | `removed` |

### Changing networks

| It says | When | Name |
|---|---|---|
| Taking you to Preprod… | They pressed “Use Preprod” | `moving` |
| Finishing what you started first. | Under it | `movingSub` |
| Nearly there. | Under it, once the page itself is changing | `movingNow` |
| Your browser didn’t keep the change, so this page stays on Preview. Allow cookies for this site to switch. | The browser blocks cookies | `cookiesOff` |
| This page couldn’t leave Preview yet: (the site’s words) | The site couldn’t finish something first | `leaveFailed` |
| something you started on Preview hadn’t finished. | The end of that line when it took over 20 seconds | `notFinished` |

### It didn’t work

| It says | When | Name |
|---|---|---|
| 1AM didn’t get a yes. | They said no, or closed the window | `rejected` |
| You said no, or its window was closed. That’s fine: nothing was connected. | Under it | `rejectedSub` |
| 1AM didn’t answer. | No answer for 90 seconds | `timeout` |
| Click 1AM’s icon at the top of your browser, unlock it if it asks, then try again. | Under it | `timeoutSub` |
| 1AM waits a few seconds after a no. | They pressed Try again right after a no | `blocked` |
| Count to five, then try again. | Under it | `blockedSub` |
| Unlock 1AM, then try again. | The wallet said it is locked while connecting | `lockedTry` |
| 1AM needs an update. | The wallet is too old | `old` |
| Update 1AM, then reload this page. | Under it | `oldSub` |
| Lace isn’t set up for Midnight yet. | The wallet has nothing set up for Midnight | `noAccount` |
| Make or restore a wallet in Lace, then try again. | Under it | `noAccountSub` |
| 1AM is still waiting for your answer. | An earlier question is still open in the wallet | `pending` |
| Click 1AM’s icon at the top of your browser and answer there. Then try again. | Under it | `pendingSub` |
| Lace has Midnight sites turned off. | Midnight sites are turned off in the wallet | `disabled` |
| Turn them on in Lace’s settings, then reload this page. | Under it | `disabledSub` |
| 1AM restarted and lost touch with this page. | The wallet updated or restarted | `extension` |
| Reload the page, then connect again. | Under it | `extensionSub` |
| 1AM doesn’t have Preview. | The wallet doesn’t know the network | `noNetwork` |
| 1AM may need an update. | Under it | `noNetworkSub` |
| This computer looks offline. | The computer has no internet | `offline` |
| Check your internet, then try again. | Under it | `offlineSub` |
| 1AM can’t reach the network. | The wallet can’t reach the network | `unreachable` |
| Wait a minute, then try again. | Under it | `unreachableSub` |
| 1AM couldn’t connect. | Anything else | `other` |
| It said: “(the wallet’s words)” | Under it | `otherSub` |
| Nothing was connected. | Not shown by the door: in the `text` of `connectOnce()` and `explain()`, when the wallet is on another network | `nothing` |

### Buttons

| It says | When | Name |
|---|---|---|
| Connect 1AM | One for each wallet, with its icon | `btnConnect` |
| Continue without a wallet | While nothing is connected, if you gave `onGuest`. Not while the door asks “Use Preprod now?” | `btnGuest` |
| Use another wallet | To pick a different wallet | `btnOther` |
| Look again | No wallet was found | `btnLook` |
| Stop asking | While it asks | `btnStop` |
| Try again | After something didn’t work | `btnAgain` |
| Use Preprod | The other network | `btnUse` |
| Stay on Preview | The question’s other answer | `btnStay` |
| Not now | Its other answer when the wallet came back to the page’s own network | `btnNotNow` |
| Check what it holds | While 1AM is connected: read the amounts again | `btnRefresh` |
| I’ve unlocked it | Under “1AM was locked, so it said no.” | `btnUnlocked` |
| Stop using 1AM | While connected | `btnStopUsing` |

### Network buttons

| It says | When | Name |
|---|---|---|
| Network | In front of the two buttons, only while connected | `netLabel` |
| You’re looking at Preview. | For a guest | `guestNet` |
| Look at Preprod instead | For a guest | `btnGuestNet` |

## What your page shows when a send stops

The door doesn’t show these. `door.guard()` and `door.explain(e)` hand them to your page.

| It says | When | Name |
|---|---|---|
| Connect a wallet to do this. Nothing was sent. | Nothing is connected | `noWallet` |
| 1AM is no longer connected. Nothing was sent. | The connection ended | `ended` |
| 1AM isn’t ready on Preview yet. Nothing was sent. If this page is asking you something about 1AM, answer that first. Then try again. | The wallet isn’t ready on this network | `notReady` |
| 1AM didn’t say how this ended, so it may or may not have been sent. Look at your activity in 1AM before you try again. It said: “(the wallet’s words)” | It broke off, and may have gone out | `unsure` |
| 1AM didn’t get a yes. Nothing was sent. | They said no | `rejected` |
| 1AM is locked. Nothing was sent. Unlock it, then try again. | Locked | `locked` |
| 1AM doesn’t hold enough on Preview for this. Nothing was sent. Fees are paid in DUST, which builds up from the NIGHT you hold. | Too little to pay with | `funds` |
| Lace couldn’t make the proof this needs. Nothing was sent. Start Lace’s proof server, or pick another way to make proofs in its Midnight settings, then try again. | Lace couldn’t make the proof | `proofLace` |
| 1AM couldn’t make the proof this needs. Nothing was sent. It said: “(the wallet’s words)” | Another wallet couldn’t | `proof` |
| 1AM has no DUST on Preview to pay the fee. Nothing was sent. DUST builds up from the NIGHT you hold. | No DUST | `dust` |
| 1AM isn’t on Preview. Nothing was sent. | The wallet is elsewhere | `network` |
| 1AM is still catching up. Nothing was sent. Wait a minute, then try again. | Still catching up | `syncing` |

`door.guard()` gives `{ ok: true }` or `{ ok: false, code, text }`:

| `code` | Means | Do |
|---|---|---|
| `NoWallet` | Nothing is connected | Bring the door into view |
| `Disconnected` | The wallet ended the connection, or switched | Show `text`. The door already offers the button |
| `Locked` | Lace is locked. A locked 1AM can’t be seen from here: that comes out of `door.explain(e)` | Show `text` |
| `NetworkMoved` | The wallet isn’t on this page’s network, or the page is just changing | Show `text`. The door already asks, or says where the wallet is |
| `ReadOnly` | This network is in `read`, not `play` | Show `text` |
| `NoAnswer` | It didn’t answer in time | Show `text`. Never send on a guess |

`door.explain(e)` gives `{ kind, text, retry }`:

“No” means: not until something has changed.

| `kind` | Try again? | Means |
|---|---|---|
| `unsure` | no | It may have gone out. Off with the button until they have looked in their wallet |
| `rejected` | yes | They said no |
| `locked` | yes | The door shows it too |
| `syncing` | yes | The wallet is catching up |
| `funds` | no | Not enough of what is being sent. The same press would fail again; leave the button on |
| `dust` | no | Nothing to pay the fee with. The same |
| `proof` | no | The proof couldn’t be made. The same |
| `network` | no | The wallet is on another network. The door asks |

More lines come from `wallet-net.js`: `guardSend()` has its own five (`door.guard()` passes on those for `ReadOnly` and `NoAnswer`), `sends.run()` throws “The page is switching networks: nothing new is sent.” (with `leaving: true`) while the page changes, and `mayStillLandText()` and `leftBehindText()` are in [mid-switch.md](mid-switch.md). `words` changes the door’s lines, not these: the page shows them, so change them there.

## Rules for your own lines

- Say what is true, then the one thing to do next.
- Say what did **not** happen: "Nothing was sent." Somebody who isn’t sure presses again.
- After a send, say it only when you know. `explain()` gives `unsure` when it may have gone out, with `retry: false`: offer no second try until they have looked in their wallet.
- Name the network. "Wrong network" makes people ask somebody.
- A wallet’s own words go on the page as text, cut short. Never as HTML.
