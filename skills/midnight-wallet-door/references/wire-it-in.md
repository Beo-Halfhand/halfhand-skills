# Wire it in

[`example/sends.js`](../example/sends.js) is this guide as one working page: the guard, a send, every way it can fail, and storage per network. See it at `/example/sends.html` (`node scripts/serve-example.mjs`). A page that only reads needs less: [`example/app.js`](../example/app.js). **Here** is the network your page is on. The **wallet’s network** is what the wallet says. Most of the work is keeping the two the same.

## 1. Your list

```js
const list = {
  name: 'My site',
  default: 'preview',
  play: ['preview', 'preprod'],   // works there
  read: [],                       // shown there, nothing can be sent
  networks: {                     // yours: the door never looks in here
    preview: { contract: '<64 hex>' },
    preprod: { contract: '<64 hex>' },
  },
};
```

- Each network needs its own contract address, because each is its own deploy. [deploy-per-network.md](deploy-per-network.md) says what else.
- **No contract on a network yet? Leave it out of `play` and `read`.** Never list it with a made-up address.
- Only `preview` and `preprod` count. Mainnet is off, whatever the list says. A list with nothing usable throws at start.
- Everything in the list ships to every visitor. No secrets.

## 2. The door

```js
import { startNetwork, inFlight } from './door/wallet-net.js';
import { walletDoor } from './door/wallet-door.js';

const sends = inFlight();
const door = walletDoor(document.querySelector('#door'), {
  list,
  here: startNetwork({ list }),                 // ?net=preprod, then the saved choice, then list.default
  onGuest: () => start(),                       // they carry on without a wallet
  onConnected: ({ wallet, networkId }) => start(),
  onUnlocked: () => {},                         // a 1AM that was locked is awake again: take down your line about the lock, and only that one
  onDisconnected: ({ reason }) => pause(),      // the other half: switched, locked, quiet, ended or player
  onHoldings: ({ contents, text }) => {},       // now, and whenever it changes
  sends,                                        // it waits for running sends before the page changes network
});
```

`start()` and `pause()` are yours: load what a connected person sees, and stop what needs a wallet. A page that shows the same to everybody can leave them empty. **Leave your send button on** when nobody is connected: the guard (part 3) says what is missing, which helps more than a grey button.

**Nobody is told which network to start on.** The person presses "Connect 1AM" once. The door connects wherever the wallet is, reads its network, and either is ready or asks "Your 1AM is on Preprod. Use Preprod?" A network that isn’t on your list is called by its name, with what to do. After a switch, 1AM always opens its window to ask again; the door says so before the press.

**Changing network, two ways.** If your page can load the other network’s data by itself, use `onNetwork`: nothing on the page is lost. If it can’t, leave it out. Without `onNetwork` the door saves the choice, reloads the page, and finishes connecting there by itself (only for the person who just pressed "Use Preprod", in that tab, within 30 seconds). With `onNetwork: ({ from, to }) => load(to)` your page changes without a reload. It may be async, and the door waits for it, so make sure it ends. From that moment there is no Stay button. Then read `door.here` (`door.state.here` is the same), which changes; the network you started with doesn’t. It changes when your `onNetwork` has finished, so inside `onNetwork` use the `to` you are given.

**Something of your own to finish first?** Add `beforeLeave: async ({ from, to }) => { … }`. It gets 20 seconds, and `onStayed` tells you if the page didn’t go after all. Return `{ note }` and the door shows that line after the move, once, also after a reload (300 characters at most: put what to do first). You don’t have to do anything for it. Without a `sends` tracker, pass `sends: true`, or `false` for a page that sends nothing.

**`door.api`** is the connected wallet, or null whenever it isn’t ready on this page’s network. Read it at the moment of each call and never keep a copy.

**The way that reloads forgets everything on the page.** What must still be known afterwards goes into the network’s storage (part 4) before the move: a receipt, a seat, and a send that may have gone out. The door finishes the connection after the reload by itself. `example/sends.html?reload` is the same page done that way.

**Label your own numbers with their network** ("Pebbles on the Preprod shore"), also before anybody connects. The rule that nothing is lit first is about the wallet, not about your data.

**Styles.** `wallet-door.css` is found next to `wallet-door.js`. If a bundler moves things, call `setCss('/css/wallet-door.css')` first. Under a strict CSP, `img-src data:` lets the wallet icons show.

| Look | How |
|---|---|
| Ours | nothing to do |
| Yours | `look: 'bare'`, then set any of the variables below on the box you gave the door, or on anything above it. What you leave out follows your page’s text color |

```css
#door { --mn-bg: #fff; --mn-text: #1e2b33; --mn-soft: #45545d; --mn-line: #1e2b33; --mn-accent: #1e2b33; --mn-on-accent: #fff; --mn-radius: 6px; --mn-font: inherit }
```

**The controller:** `door.state` (`face`, `connected`, `here`, `walletNet`, `wallet`, `now`, `sub`, `ask`, `guest`, `refused`), `door.connect(id)`, `door.cancel()`, `door.use()`, `door.stay()`, `door.useGuest()`, `door.disconnect()`, `door.forget()`, `door.guard()`, `door.explain(e)`, `door.check()`, `door.refresh()`, `door.destroy()`. The options, and what each one is called with, are in the comment above `walletDoor()` in `door/wallet-door.js`; that comment is meant to be read. `face` is one of `idle`, `asking`, `connected`, `question`, `away` (the wallet is on another network and they stayed), `elsewhere` (a network this page doesn’t work on), `locked`, `quiet` (it stopped answering), `ended`, `failed`, `moving`, `gone`.

## 3. Before every send

```js
const notes = (net) => netStorage({ here: net });  // part 4: one set for each network
let busy = false;

async function deposit() {
  if (busy) return;                              // a second click
  busy = true;
  const id = `${Date.now()}-${Math.random()}`;   // this send, and no other
  let from;
  const wipe = () => { if (notes(from).getItem('open') === id) notes(from).removeItem('open'); };   // only its own note
  try {
    const g = await door.guard();
    if (!g.ok) return show(g.text);
    from = door.here;
    try {
      if (notes(from).getItem('open')) return askThemToLook();   // an earlier send, or another tab's, may still be out
      notes(from).setItem('open', id);                           // before the wallet is asked, not after
    } catch { return show('Your browser doesn’t let this page keep a note, so nothing was sent.'); }
    await sends.run('deposit', async () => {
      await reallyDeposit(door.api);
      wipe();                                                    // it went through
    });
  } catch (e) {
    if (e.leaving) { wipe(); return show(e.message); }   // the page is changing network: nothing was started
    const said = door.explain(e);
    show(said.text);
    if (said.kind === 'unsure') askThemToLook();         // the note stays until they have looked
    else wipe();                                         // a clear no: nothing is out
  } finally { busy = false; }
}
```

- **Write the note before you ask the wallet,** and wipe it on a clear answer. If the tab closes while the wallet is asking, nothing can be written any more, and the next page would offer the same send again. A second tab reads the same note. `askThemToLook()` is yours: it shows what may be out, and its button wipes the note. Give each send its own id, and let an answer wipe only its own note: a wallet can answer an old send after they looked and sent another. Look for a note when the page loads, too. [`example/sends.js`](../example/sends.js) has all of it, and goes on when the browser blocks storage.
- Guard before **each** call that builds or submits, not once at the start. Lace stays connected after a switch and answers for the new network.
- **Hand every error from the wallet to `door.explain(e)`.** It gives you the words, and if the wallet said no because it is locked, the door shows that too, with what to do. For 1AM this is the only way anybody finds out: it never tells a page that it locked, and goes on answering for its amounts. Lace’s lock shows by itself within two seconds.
- **Only errors that came from the wallet or the send.** The words of anything else would be shown as the wallet’s own. Check your own conditions before you call it.
- `said.kind === 'unsure'` means it may have gone out. Turn the send button off, and show another one: "I’ve looked in my wallet". Only the person can know, so their press turns sending on again. Keep it per network, in storage: it is still true after a move or a reload, and it is no reason to stop somebody on the other network. If your page can read the result from the contract, do that and spare them the question; never throw away a receipt because of a press. The other kinds, and which of them can be tried again, are in [every-line.md](every-line.md).
- **Closing 1AM’s window during a send is also `unsure`:** 1AM gives the same answer whether they had pressed Approve or not. Lace says no.
- **A wallet can leave a send without an answer.** `sends.run('deposit', fn, { forMs: 300_000 })` stops waiting after five minutes, `door.explain()` then says it may still have gone out, and the page can change network again. Your `fn` isn’t stopped: a late answer still arrives in it. Write its result for the network it was sent on, and don’t let it replace a newer one.
- Record a send’s result inside the function you give `run()`: the door waits for that before it calls `beforeLeave`, moves or reloads.
- If the send gives back something they need later (a receipt), check that you can keep it before you send: write a test key, and don’t send if that throws.
- When it has landed, load your own numbers again, and call `door.refresh()` for the wallet’s. The door doesn’t ask 1AM on a timer, because a 1AM that has fallen behind can open its window for the first question. Once it has said it is catching up, asking again opens nothing, so then the door does.
- A library that builds and submits in one call: call `door.guard()` again right after it. If its `code` is `NetworkMoved` or `Disconnected`, the wallet moved meanwhile, and `mayStillLandText({ what: 'Your deposit', from })` says so (`what` is a thing, not an action). Don’t send it again. Any other code after a good send means nothing.

A stake, a seat or a send that is under way when the wallet switches: [mid-switch.md](mid-switch.md).

## 4. What the browser keeps

One address for two networks means one `localStorage` for both. What one network’s server or contract handed out (a token, a seat) means nothing on the other.

```js
import { netStorage } from './door/wallet-net.js';
const store = netStorage({ here: door.here, shared: ['sound', 'terms.*'] });
store.setItem('seat', '12'); store.getItem('seat'); store.removeItem('seat');   // like localStorage, one set for each network
```

**Did your page keep things before it knew two networks?** If all of them came from one network, name it: `home: 'preprod'` leaves that network’s keys as they are, so people keep what they have. If an old key could be from either (the page had a network picker, say), leave `home` out and delete the old key: a ticket on the wrong network is worse than none. `shared` is for things that belong to the person, not to a network. If you change network without a reload, make a new `store` in `onNetwork`, or one each time you need it. It throws when the browser blocks storage, as `localStorage` does.

## 5. Servers, indexers, proofs

- **Midnight.js 5 and 6** have no global network id: give each provider set `networkId: door.here`.
- **Indexer:** the wallet’s own (`getConfiguration().indexerUri`) if your page can reach it, or yours. Preprod has no public one. Keys stay on your server.
- **Proofs:** 1AM makes them inside the wallet. Lace uses what the person picked in its settings, by default a program on their own computer.
- **Two tabs** can be on two networks. Send the network with every request; don’t rely on the cookie.

## Which presses count

Connecting takes one press, and the wallet then asks for its own yes. So that no wallet window opens by accident, a press counts only if the button had been drawn for half a second, and had been under that same point for the last 0.3 seconds. Buttons are dimmed while they don’t count yet. A double click, a held key and a burst of presses never walk through one screen into the next.

Don’t slide or fade the door in, and don’t put your own connect button on the page. In tests, scroll the button into view and wait until `data-held` is gone from the door. `armMs: 0` turns all of it off, for tests only.

A wallet’s name is whatever it calls itself. When two share one, or the door doesn’t know it, its id shows too. That is the wallet’s own claim as well: no page can tell a copy.

## Without the door

`connectOnce()`, `watchWallets()` and `explain()` come from `wallet-door.js`; `listWallets()`, `readWalletNetwork()`, `readWallet()` and `guardSend({ here, api, list, wallet })` from `wallet-net.js`, with `labelOf()`, `leftBehindText()` and `mayStillLandText()`. The rules you then own: list every wallet and never pick for the person; call `connect()` only inside a press; give every connect an end (`connectOnce()` always resolves); ask the wallet where it is every few seconds, because it won’t tell you; **after a Lace switch, read no balances until you have connected again for that network**, or Lace opens a window; and never act on a guess.

## Mistakes this prevents

| Mistake | What happens |
|---|---|
| Showing a network as chosen before a wallet is connected | People read it as "connected". Seen with a real person |
| Treating "wrong network" as the end of the press | 1AM’s window is open with nothing in it, and nobody is connected. Seen with a real person |
| Taking the first wallet in `window.midnight` | The order is whichever loaded first |
| `await wallet.connect(id)` with no time limit | A locked or hidden wallet never answers |
| Waiting for a wallet event | There are none. Ask |
| Looking for `window.midnight.lace` | Lace uses a new random key on every load. Go by `rdns` |
| Reading "connected" as "still on my network" | Lace says connected after a switch, with the new network |
| Reading a network’s name out of any error | Only 1AM’s "Wallet is on X" says where the wallet is |
