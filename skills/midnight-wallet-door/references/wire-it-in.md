# Wire it in

For a Midnight dapp page that needs a wallet front door, whether it has a connect button already or not. [`example/app.js`](../example/app.js) is this guide as one page of code. Read it next to this.

Two words used all through: **here** is the network this page load is for. The **wallet's network** is what the wallet's own `getConnectionStatus()` says. They are two different things, and most of this skill is keeping them the same.

**The short way is steps 1 to 4:** your list, the page's network, the door, and a guard before every send. Steps 5 to 8 are what else changes in a page that runs on two networks. "By hand" at the end is for a page that wants its own screens and only the logic.

## 1. Your list

```js
const list = {
  name: 'My dapp',            // used in the plain words
  default: 'preview',
  play: ['preview', 'preprod'],   // works there
  read: [],                       // shown, nothing sent (a view of a network you don't act on yet)
  liveUrl: 'https://example.com', // optional: where "the real one" is, for read-only words
  networks: {
    preview: { contracts: { main: '<64 hex>' }, indexer: 'https://indexer.preview.midnight.network/api/v4/graphql' },
    preprod: { contracts: { main: '<64 hex>' }, indexer: '/indexer' },   // your own server's route to a keyed indexer: the key stays there
  },
};
```

The module reads `name`, `default`, `play`, `read` and `liveUrl`. `networks` is yours: the module never looks inside it, so shape it however your page wants and look your contract address up from it with `here`.

Rules:
- A contract address is 64 hex characters with no network in it. **Each network needs its own deploy**, so a table per network is not optional. On the wrong network a join "keeps waiting".
- **No contract on a network yet? Leave that network out of `play` and `read`.** Its chip then says "later", and a 1AM on it is told your dapp isn't there yet. Lace never says where it is, so there the door only says which network to switch to. Never list it with a made-up or empty address: people could send with no contract to send to. Add it on the day its address exists.
- Only `preview` and `preprod` count. Any other id is ignored.
- One contract *build* can serve every network. The deploy does not.
- **Mainnet is off.** The module ignores it in `play`, `read` and `default`, and a wallet on mainnet gets the plain mainnet sentence. A list can't turn it on.
- `default` must be on the list. If it isn't, the first listed network is used. A list with no usable network throws at start, so the mistake shows up on your machine.
- Only public values. A secret in the list ships to every visitor.

## 2. Which network this load is for

```js
import { startNetwork, badge, hudTag } from './net-follow.js';
const here = startNetwork({ list });          // ?net=preprod, then the saved choice, then list.default
const bd = badge(document.querySelector('header'), { here, list, pick: false });   // optional: a small pill for the header
hudTag(toolbar, { here });                    // optional: "● Preview", two letters on a phone
```

- `?net=` works as a link: `https://yourdapp/?net=preprod` opens it on Preprod. Only networks on your list count; anything else is ignored.
- The door (step 3) shows the network itself, as chips. The badge and the tag are for the places the door isn't: a header, a toolbar. Call `bd.setWalletBound(true)` in `onConnected` so the badge's words say the wallet decides now.
- The choice is kept in a cookie (`mn_net`, this site only, one year) so a server can read it too. If the browser refuses cookies, a move says so and the page stays where it is.
- If `here` is `read-only` on your list, say so up top: `notice(readOnlyText({ here, list }), { here })`, and keep your action buttons off.

## 3. The door

```js
import { walletDoor } from './wallet-door.js';

const door = walletDoor(document.querySelector('#door'), {
  list, here,
  place: 'My dapp',                              // "Built on Midnight · My dapp" above the network chips
  onGuest: () => startWithoutWallet(),           // the first button on the door. Keep it
  onConnected: ({ api, wallet, networkId, contentsText, warnings }) => startWithWallet(api),
  onDisconnected: ({ reason }) => backToGuest(), // 'lost' (the wallet ended it) or 'player'
  beforeLeave: async ({ from, to }) => { await sends.settled(); },   // the page is about to move to the wallet's network
  onStayed: () => sends.resume(),                // the move didn't happen after all: let sends start again
});
```

**The stylesheets.** Each module looks for its `.css` beside itself, so five files in one folder need nothing more. If you serve the styles elsewhere, or a bundler moves the modules, call `setCss({ door: '/css/wallet-door.css', net: '/css/net.css' })` before the first door. Under a strict CSP add `img-src data:` if you want wallet icons to show: the door only ever shows an icon that is an inline image.

What the player gets, top to bottom:

1. **The network line.** "Built on Midnight · My dapp", then a chip per network: the page's own lit, the others on your list tappable, and any other known network greyed: "Mainnet · later", and a test network you left off your list. With a wallet connected the chips follow the wallet and can't be tapped.
2. **Continue without a wallet.** First, biggest, and pressable while a wallet is being waited for. It is off the door once a wallet is connected, and for the moment the page is moving to another network (that face has its own Stay button). Change the words with `guestLabel` ("Play", "Browse").
3. **Connect a wallet.** Opens the picker: every Midnight wallet in the browser by its own name, the usable ones first, then A to Z. A wallet with an older connector is listed, greyed, with the reason. The picker shows even when one wallet is installed, because a page must never choose for the player. After a first choice the door offers "Connect *that wallet*" as its own button on later visits. It still waits for the press.
4. **Waiting.** "Waiting for *wallet*. Approve the request in its window." with **Cancel**. After 8 seconds a hint: the window may be behind this one, or the wallet may be locked. After 90 seconds the door stops waiting by itself and offers **Try again**.
5. **Connected.** "Connected: *wallet* on Midnight Preview.", then any warnings (no DUST, a locked wallet, Lace's proof server), then "Use another wallet" and "Stop using *wallet*".

What the door does that you don't see:

- It never calls a wallet's `connect()` except inside the press of that wallet's button. When 1AM ends its session (it does on every network change) the door says so and offers "Connect 1AM"; that press finds out where the wallet went, and the page moves there. `quietRelink: true` lets the door make that one connect by itself, at most once for each press of Connect. It is off by default because a connect nobody pressed for can open a wallet window out of nowhere. [wallets.md](wallets.md) has the reasoning.
- After connect it reads the wallet's own network. On another network your page runs on, the page moves there (a reload) and tells the player to press connect once more. On a network your page isn't on, it says so and uses nothing. With `followWallet: false` the wallet never moves the page, at connect or afterwards (a guest can still tap a network chip): the door says which network to switch the wallet to, and `door.api` is null while the wallet is elsewhere.
- It follows the wallet afterwards: every 4 seconds while the tab is visible, on focus, and when the tab comes back. Lace reports its new network and the page moves by itself.
- Before any move it runs your `beforeLeave`, with 20 seconds to finish (`leaveMs`) and a Stay button on the door meanwhile. Return `{ note: 'one sentence' }` from it and the next page shows that once: use it for what stays behind, or for how a send ended. A reload loses everything else you had on the page. If the move doesn't happen it calls `onStayed({ to, reason })`: `before-leave` (it threw or ran out of time), `cookies`, or `player` (they pressed Stay, or stopped using the wallet while the page was leaving, or you called `destroy()` then).
- While a warning is up it reads the balances again, every 10 seconds at most, so the warning goes when it stops being true. Then it calls `onContents({ contents, contentsText, warnings })`: update the line you show.
- If a connected Lace is locked, or a wallet stops answering, it says so until the wallet answers again. (1AM goes on naming its network while it is locked, so the door can't tell until the next connect or read. A send then fails with "Wallet is locked", which `explain()` words as `locked`.) If the extension died, or the site was taken off the wallet's list, it says the connection is over.
- It remembers the chosen wallet by `rdns` in `localStorage` (`mn_wallet`: a label and a name, nothing else). `door.forget()` clears it.

**Presses.** A press on a door button counts only when the player can have meant that button, and a button that calls a wallet takes two presses. Three rules do the work:

- **Time.** After any redraw, no press counts until the page has drawn the new buttons and half a second has passed (`armMs`). "Drawn" means the page's own next frame has run, which is a few milliseconds before the pixels are on the screen. On a page where frames never come, about half a second without one counts as drawn (400 ms, then three 40 ms timers in a row that ran on time, so a frozen page is not taken for one that has drawn). A hidden tab draws nothing and is never taken for drawn. The buttons are dimmed meanwhile. This rule judges a press by when it happened, so a busy page that runs the handler late doesn't let an early click through. Coming back from a hidden tab starts this wait again.
- **Place.** A click or tap counts only if the point pressed has been inside that same visible button from half a second before the press went down until it came up, as far as the door saw, with no slack at the edges. Holding a press longer doesn't help: the half second is counted back from when it went down. A first press held for more than 30 seconds doesn't count; a second press has the 8 seconds a choice lasts. It looks at its buttons every 50 ms, and a look that differs from the one before counts only from the next frame the browser draws: what is laid out is not yet what is on the screen. When the page stalls, no look is taken and nothing is drawn, so the last look drawn before the stall stands for the gap, and a button that moved or was uncovered during a stall is not pressed. A button that slid, scrolled or was uncovered under a still pointer is not pressed, whatever moved it: a late stylesheet, a turned phone, a banner above the door going away. A small hover lift or press effect is fine, because the point stays inside the button. Keyboard presses carry no point, so only the time rule applies to them.
- **Twice.** Every button that calls a wallet takes two presses: a wallet's row in the picker, **Connect *Wallet***, **Try again**, and "I switched it… try again". The first, if it counts by the two rules above, only chooses the button: a row says "press again to connect", the other buttons say "Press again", and a screen reader is told which wallet. The second connects if it counts too, is on that same button, and comes late enough:
  - It must go down at least half a second after the page drew "press again".
  - It must go down at least half a second after every earlier press the door heard anywhere on the page went down: a mouse button, a finger, a pen, Enter or Space. A held key's repeats, other keys, and the mousedown a browser makes up after a tap are not presses. The window losing focus counts as one: that is what a press inside an iframe or on another window looks like from the page.
  - After a press on a door button that did nothing (too soon, the tail of a double click, a button that just moved), it must also come at least a quarter of a second after that press came up.

  So someone pressing steadily, a little slower than twice a second, gets through on a later press; quick presses don't.

How a press is timed: by when it went down, or by the earliest press still down on that button. A press the door never heard go down (a script's `click()`, some assistive tools) is timed by its click. A key that was down when the window lost focus is let go a second later.

A chosen button goes back to plain after 8 seconds (`chosenMs`), when another wallet is chosen, on any redraw, and when the door sees it move (its centre jumps more than 6 px between two looks) or be covered. It keeps its size while it is chosen, so nothing under it moves.

What the door can't hear: a second press inside an iframe that already has the focus; a press that a script stops before the door's own listener on the document runs; and, if a script on the page fires a made-up click on the button while the mouse is held on it, that the mouse is still down.

Also: the later clicks of a quick double or triple click never count, a pointer or key that went down during the wait doesn't count, and after a redraw the keyboard focus goes to the status line (or to the door itself when there is no status text), never to a new button; a button with the same words on the same face keeps it, as Cancel does when the hint appears.

What it is for: a double click, a second Enter, or a click aimed at what stood there a moment ago must not call a wallet the player never chose. What it costs: every connect is two presses, half a second apart, before the wallet's own window; someone who keeps pressing a chosen button faster than twice a second gets nothing until they slow down; someone who clicks elsewhere on the page, or switches window and back, between the two presses has to wait half a second after that; on a page too busy to draw, or one whose frames never come, the second press can need a second or more after the first instead of half; and a press made within half a second of the door changing, or of the button moving (scrolling to the door and tapping at once, say), does nothing and has to be made again. In a test that presses at once, pass `armMs: 0`, or scroll the button into view and wait 700 ms before each press. Keep at least one real pointer press at the default `armMs` in your page's tests: with 0 every rule is off, the two presses too, and a page on which the door's buttons can't be pressed at all would pass.

Limits to know: a wallet's name is whatever it calls itself. When two share a name, or the door doesn't know the wallet, its row also shows its `rdns`. That is the wallet's own claim too: another extension can copy both, and no page can tell. Two with the same name and no `rdns` look the same. The network chips are ordinary buttons without these rules; a stray press there starts a network move, which has its own Stay button and calls no wallet. The door may sit inside a shadow root, but it adds its stylesheet to the document's head only: link `wallet-door.css` inside the root yourself, or the door there is unstyled (no dimming, no mark on a chosen button). It has not been tried inside an iframe. Your own `[data-held]` style may change colour, opacity and cursor, nothing that hides, moves or disables the buttons; a `[data-chosen]` style the same. The place rule can't see everything: it tests for cover at the button's centre only, so something over part of a button, or a see-through layer with `pointer-events: none`, goes unnoticed, and a first press can land through it. That is what the second press is for. What is left: two mis-aimed presses on the same button, half a second or more apart, with the button saying "press again" in between.

With `quietRelink`, `onReconnected({ api })` tells you the door holds a new api after 1AM ended a session. It is never called before `onConnected`.

Options worth knowing: `sends: false` for a page that only signs in (no DUST or proof warnings), `chips: false` to leave the network line out, `timeoutMs` and `hintMs`, `walletLabel`, `logoSrc` for the Midnight mark. Use the official mark, unaltered.

The controller:

| | |
|---|---|
| `door.api` | The connected API, or null. Also null while the wallet is on a network the page isn't on, and while the page is moving |
| `door.wallet` | `{ id, name, kind }` or null, on the same terms |
| `door.state` | `{ face, guest, connected, wallet, text, warnings, failKind, away }`. `face` is `idle`, `picking`, `waiting`, `failed`, `asking`, `connected`, `moving` or `gone` |
| `door.open()` | Show the picker. Does nothing while a wallet is connected or being waited for, or while the page is moving |
| `door.guard()` | Before a send: `{ ok }` or `{ ok: false, code, text }`. The codes are in [errors.md](errors.md). If the wallet was elsewhere at the last look it looks again first; if the wallet is now on another network of yours, that starts the move there and the answer is not ok |
| `door.check()` | Ask the wallet's network now |
| `door.disconnect()`, `door.forget()` | Stop using or waiting for the wallet; `forget()` also clears the remembered choice |
| `door.connect(id)`, `door.cancel()`, `door.useGuest()` | What the door's own buttons call |
| `door.destroy()` | Stop everything and remove the door |

`onConnected` gets `{ api, wallet, networkId, contents, contentsText, warnings }`. It is called once per connection, after the door has read the wallet's balances: at once for a healthy wallet, up to 24 seconds for one that doesn't answer. If the wallet left for another network meanwhile, it is called when the wallet is back. It may be async. `onDisconnected` is only ever called after it, and also when the player picks "Use another wallet".

**A wallet is optional until the player wants something that needs one.** A guest who later presses "save this on chain" gets the door then: `door.guard()` answers with code `NoWallet`, and you call `door.open()`. Only for that code: after a lost session it is `Disconnected`, and the door's own sentence should stay.

**A page that already works with nothing pressed** (a reader, a notes page) has no use for a button that "continues". Pass `onGuest` anyway with a `guestLabel` that names what the page does ("Write a note", "Browse"), and have it put the cursor there.

## 4. Every send, behind the guard

```js
import { inFlight, notice } from './net-follow.js';
import { explain } from './wallet-door.js';
const sends = inFlight();

async function deposit() {
  const g = await door.guard();                       // a guest, a read-only network, a wallet that moved or went quiet: all refused
  if (!g.ok) return notice(g.text, { here });
  try { await sends.run('deposit', () => doTheRealDeposit(door.api)); }
  catch (e) {
    if (e.leaving) return notice(e.message, { here });
    notice(explain(e, { wallet: door.state.wallet?.name, walletKind: door.state.wallet?.kind, here, doing: 'send' }).text, { here });
  }
}
```

- Run the guard before **each** wallet call that builds or submits (balance, then submit), not once at the start of a flow. Lace keeps its session after a network change and answers for the new network.
- If the wallet moved while a call was running, the call may still have landed on the old network: say that, and do not send it again for the player. [mid-switch.md](mid-switch.md) has the words.
- Always read `door.api` at the moment of the call. Don't keep your own copy: after a reconnect the old one is dead, and while the wallet is on another network `door.api` is null on purpose.
- **A send you can't open** (one function from a library that reads balances and submits inside): guard right before you call it, and look again right after it returns, inside `run()`. For the second look use `guardSend()`, which only looks (`door.guard()` may also start the move) and answers `{ ok }` in the same way. `mayStillLandText({ from, what })` gives the sentence for it; `what` is optional ("Your deposit"). If it fails, the send may have gone to the other network: say so, mark the result unconfirmed, and don't run it again.

  ```js
  await sends.run('deposit', async () => {
    const api = door.api;
    const tx = await libraryDeposit(api, contract);
    const after = await guardSend({ here, api, list, wallet: door.wallet?.name });   // from net-follow.js
    lastResult = after.ok ? `Sent: ${tx}` : mayStillLandText({ from: here });        // beforeLeave returns this as its note
  });
  ```
- **After an error, believe `retry`.** With `doing: 'send'`, `explain()` says "Nothing was sent" only for errors a wallet gives before it sends (the player said no, a locked wallet, too little to pay with, a failed proof, a wallet still syncing). For everything else, a lost connection included, its kind is `unsure` and `retry` is false: offer no Try again. The page's ordinary Send button is a retry too: keep it off until the person says they looked in their wallet ("I checked my wallet: send again").
- The page moves as soon as `beforeLeave` returns. If your code records a send's result after `await sends.run(…)`, do that recording inside the function you pass to `run`, so `settled()` waits for it too.
- A timeout on a send doesn't mean it failed. Read the real state before you offer a retry.

## 5. Browser storage, per network

Look at everything the page keeps in `localStorage` before you finish, in three piles. Things one network's server or contract handed out (a token, a seat, a receipt) go per network, below. Things that belong to the person on this device (drafts, settings) stay as they are; if an item has a per-network fact on it ("sealed"), record which network next to it. And flags the old connect code left behind ("was connected", "last wallet") get removed along with that code.


If one address serves every network, `localStorage` is shared between them, and anything one network's server handed out (a player token, a seat, a session) is meaningless on another. The first time this pattern ran, a Preprod player token was read on Preview and a save failed with "That player token is not valid".

```js
const store = netStorage({ here, home: 'preprod', shared: ['sound', 'terms.*'] });
store.setItem('player', token);       // kept as net.preview.player on Preview; the bare key on the home network
```

`home` is the network your page was on before it had more than one: it keeps its bare keys, so existing players keep what they have. Keys that belong to the browser rather than a network go in `shared`. Name no `home` and every network is namespaced.

## 6. Providers, indexer, proof server

- **Midnight.js 6** (and 5) has no global network id: each provider set carries `config: { networkId, ttlSeconds }` (read in the 6.0.0 typings, 21 December 2026). Build it from `here`. If your code still calls `setNetworkId` (Midnight.js 4), remove it when you move.
- **Indexer:** prefer the wallet's own (`getConfiguration().indexerUri`) when your page can reach it, and keep a per-network fallback: Preview has a public indexer that needs no key; Preprod has no public one, so you need your own or a provider's, with any key **on your server**. [deploy-per-network.md](deploy-per-network.md) has the choices; don't build on Blockfrost, which closes its Preprod service on 30 December 2026.
- **Proofs:** 1AM proves inside the wallet. Lace proves through the proof generator the player picked, by default a proof server on their own computer; the door warns about that after connect. Prefer the wallet's `getProvingProvider()` over a proof server address of your own.

## 7. One deployment per network on the server side

If your dapp has a backend (a house wallet, a judge, a Worker), each network needs its own: contract, wallet with DUST, process and routes. Budget that per network, not per page: [deploy-per-network.md](deploy-per-network.md) lists what is shared and what isn't. The simplest shape is one backend address per network in your list. If you want one address for all of them, [`scripts/worker-router.js`](../scripts/worker-router.js) does it for Cloudflare Workers. A server that reads the `mn_net` cookie to route must let the page's own network win over the cookie: another tab can change the cookie under an open page. The router does, if your page's requests carry `x-mn-net: <here>`.

## 8. Two tabs

The wallet choice and the network cookie are shared by every tab of your site; `here` is fixed when a page loads. So two tabs can be on two networks at once, and that is fine as long as every request your page makes names its own network (a header or a path, from `here`) and never relies on the cookie.

## By hand: the logic without the door

For a page with its own screens. Everything the door does is exported.

```js
import { listWallets, startNetwork, follow, guardSend, readWallet, contentsText } from './net-follow.js';
import { connectOnce, explain, loadChoice, saveChoice, walletWarnings, watchWallets } from './wallet-door.js';

const wallets = listWallets();                       // one per rdns, usable ones first, then A to Z. Show them all
watchWallets((list) => redrawPicker(list));          // extensions can arrive late

let waiting = false, waitingLate = null;

button.onclick = async () => {                       // one button per wallet
  if (waiting) return;                               // one wait at a time
  waitingLate?.cancel(); waitingLate = null;         // any press ends the wait for an earlier wallet's late answer
  saveChoice(w);
  const attempt = connectOnce(w, { here });          // calls w.initial.connect(here) now, inside the click
  waiting = true;
  showWaiting(w.name, { onCancel: attempt.cancel });
  const r = await attempt.done;                      // always resolves: never hangs, never throws
  waiting = false;
  if (r.ok) return connected(r.api, r.networkId);
  if (r.kind === 'network') return wrongNetwork(r.walletNet);   // null when the wallet didn't say (Lace): ask the player. Only then: a plain "no" is not a network problem
  showError(r.text, { retry: r.retry });
  // The wallet may still answer after the timeout. Take that answer only if the player has pressed nothing since.
  if (r.kind === 'timeout') { waitingLate = attempt; attempt.late.then((ok) => { if (ok && waitingLate === attempt) connected(ok.api, ok.networkId); }); }
};
// the same first line goes in every other press handler on your wallet screens (guest, close, a network chip)
```

Rules the door follows that you now own:

- Disable every wallet button while one connect is waiting. One at a time.
- A late answer after a timeout is only for a player who pressed nothing else. Any other press cancels it (`attempt.cancel()`), or a wallet they walked away from connects behind their back.
- A double click or a second Enter lands on whatever you drew where the first press was. Don't draw a wallet's button under the cursor or the keyboard focus of the press that brought it up, or ignore presses on new buttons for a moment, as the door does (`armMs`). Ignore repeated keydowns (`event.repeat`) too.
- Show Cancel from the first moment.
- After `connected`, start `follow()`. With no `relink` it stops at the first `disconnected` and calls `onLost`: show a connect button. A `relink` is a connect nobody pressed for, so give it one only if you accept that: it must make **one** `connectOnce` and return `{ api }` or `{ error }`, and `follow()` allows three in its whole life (`maxRelinks`; the door uses 1).
- Never call `connect('')` or leave the id out. 1AM treats an empty id as "whatever I'm on", Lace refuses it, and neither is in the spec. `connectOnce` refuses an empty network and mainnet without calling the wallet.

`follow()` in full:

What it does, every 4 seconds while the tab is visible, and on focus and when the tab comes back:
1. Reads the wallet's network (`getConnectionStatus()`, then `getConfiguration().networkId` if that fails).
2. **Same as `here`:** nothing.
3. **Another network on your list:** `onMove`, `beforeLeave`, save the choice (cookie, and drop `?net=`), reload. If `beforeLeave` throws or takes over 20 seconds (`leaveMs`), the page stays, `onError` hears it and the next check tries again, three times at most for one target, so `beforeLeave` must be safe to run more than once. If the browser won't keep the cookie, the page stays and `onError` says so.
4. **A network not on your list (or mainnet):** `onNotHere` once; `onBack` when the wallet returns to `here`. Nothing moves.
5. **`disconnected`:** this is what 1AM answers after any network change, an account change or 24 hours. If you gave `relink`, the module reconnects for `here` **once**: success means the wallet is still on `here` (hold the new `api`); a refusal that names another network (1AM does) is the answer and the page moves there. A refusal that names a network your page isn't on calls `onNotHere`, then stops with `onLost` (code `NotHere`). Anything else (the player said no, no answer in 30 seconds, a refusal that names nothing) stops the follower and calls `onLost`. So does the fourth session end of the follower's life, however well the reconnects went. With no `relink`, the first `disconnected` stops it.
6. **A slow or odd answer:** ignored; asked again next tick. A guess is never acted on.

Stay far under 1AM's page-side limits (200 requests per 10 s, 100 pending, 5 minutes per request): the default is one read per 4 s. Don't also call the wallet in a tight loop.

Call `stop()` on what `follow()` returned when the player disconnects. A stop is final.


## Mistakes this guide exists to prevent

| Mistake | Why it bites |
|---|---|
| Taking `Object.values(window.midnight)[0]` | The order is whichever extension loaded first. Each visitor gets a different wallet. List them all and let the player choose. |
| `await wallet.connect(id)` with no timeout | A locked or hidden wallet never answers. The button says "Waiting…" for ever. |
| Connecting on page load | The wallet's window opens over a page the player hasn't read, or is blocked and never opens. Connect from a press. |
| Waiting for a wallet event | There are none in API 4.1.0. Ask. |
| Looking the wallet up as `window.midnight.lace` | Lace installs under a new UUID each load. Go by `rdns`. |
| `instanceof` on connector errors | Check `error.type === 'DAppConnectorAPIError'` and `error.code`. |
| Matching only 1AM's `Disconnected` for a lost session | Lace never says it. It says `InternalError` "No account is connected for this dApp", or its extension channel dies with no code at all. Use `isSessionLost`. |
| Treating `connected` as "still on my network" | Lace stays `connected` after a flip, with the new `networkId`. Compare it. |
| Treating `disconnected` as "wallet gone" | After a 1AM flip it's the only way you hear about it, and the relink tells you the new network. |
| A stale `?net=` after a switch | It outranks the saved choice, so the reload goes back. `setNetwork` removes it. |
| Showing one network's contract to another network's wallet | A contract address means nothing on another network. Your list is per network. |
| Calling a Preprod server with a Preview player token | Storage per network (step 5). |
| Sending the second half of a flow after a flip | Guard before each call, not once. |
| Putting an indexer provider's key in the page | It ships to every visitor. Server only. |
| Reading a network's name out of any error text | "Unsupported network ID: preview" is not the wallet saying it is on Preview. Only 1AM's "wallet is on X" counts. |
| Reconnecting on every poll after a lost session | Each connect can open a wallet window. One try, then stop and show a button. |
