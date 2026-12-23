# Wire it in

[`example/app.js`](../example/app.js) is this guide as one page of code. **Here** is the network your page is on. The **wallet’s network** is what the wallet says. Most of the work is keeping the two the same.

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
  onConnected: ({ api, wallet, networkId }) => start(),
  onDisconnected: ({ reason }) => pause(),      // the other half: switched, locked, quiet, ended or player
  onHoldings: ({ contents, text }) => {},       // now, and whenever it changes
  sends,                                        // it waits for running sends before the page changes network
});
```

**Nobody is told which network to start on.** The person presses "Connect 1AM" once. The door connects wherever the wallet is, reads its network, and either is ready or asks "Your 1AM is on Preprod. Use Preprod?" A network that isn’t on your list is called by its name, with what to do. After a switch, 1AM always opens its window to ask again; the door says so before the press.

**Changing network, two ways.** Without `onNetwork` the door saves the choice, reloads the page, and finishes connecting there by itself (only for the person who just pressed "Use Preprod", in that tab, within 30 seconds). With `onNetwork: ({ from, to }) => load(to)` your page changes without a reload. It may be async, and the door waits for it, so make sure it ends. From that moment there is no Stay button. Then read `door.here`, which changes; the network you started with doesn’t.

**Something of your own to finish first?** Add `beforeLeave: async ({ from, to }) => { … }`. It gets 20 seconds, and `onStayed` tells you if the page didn’t go after all. Without a `sends` tracker, pass `sends: true`, or `false` for a page that sends nothing.

**`door.api`** is the connected wallet, or null whenever it isn’t ready on this page’s network. Read it at the moment of each call and never keep a copy.

**Styles.** `wallet-door.css` is found next to `wallet-door.js`. If a bundler moves things, call `setCss('/css/wallet-door.css')` first. Under a strict CSP, `img-src data:` lets the wallet icons show.

| Look | How |
|---|---|
| Ours | nothing to do |
| Yours | `look: 'bare'`, then any of `--mn-text --mn-soft --mn-bg --mn-line --mn-accent --mn-on-accent --mn-radius --mn-font` in your own CSS |

**The controller:** `door.state` (`face`, `connected`, `here`, `walletNet`, `wallet`, `now`, `sub`, `ask`, `guest`, `refused`), `door.connect(id)`, `door.cancel()`, `door.use()`, `door.stay()`, `door.useGuest()`, `door.disconnect()`, `door.forget()`, `door.guard()`, `door.explain(e)`, `door.check()`, `door.refresh()`, `door.destroy()`. The options are listed above `walletDoor()` in the code.

## 3. Before every send

```js
async function deposit() {
  const g = await door.guard();
  if (!g.ok) return show(g.text);
  try { await sends.run('deposit', () => reallyDeposit(door.api)); }
  catch (e) {
    if (e.leaving) return show(e.message);
    const said = door.explain(e);
    show(said.text); if (!said.retry) lockTheSendButton();
  }
}
```

- Guard before **each** call that builds or submits, not once at the start. Lace stays connected after a switch and answers for the new network.
- **Hand every error from the wallet to `door.explain(e)`.** It gives you the words, and if the wallet said no because it is locked, the door shows that too, with what to do. For 1AM this is the only way anybody finds out: it never tells a page that it locked, and goes on answering for its amounts. Lace’s lock shows by itself within two seconds.
- `said.kind === 'unsure'` means it may have gone out. Keep the button off until they have looked in their wallet.
- Record a send’s result inside the function you give `run()`, so the door waits for that too.
- Call `door.refresh()` when it has landed, to show the new amounts. 1AM isn’t asked again on a timer: it can open its window when it is asked while it is catching up.
- A library that builds and submits in one call: look again after it with `guardSend()`. If the wallet moved meanwhile, `mayStillLandText({ from })` says so. Don’t send it again.

A stake, a seat or a send that is under way when the wallet switches: [mid-switch.md](mid-switch.md).

## 4. What the browser keeps

One address for two networks means one `localStorage` for both. What one network’s server or contract handed out (a token, a seat) means nothing on the other.

```js
const store = netStorage({ here: door.here, home: 'preprod', shared: ['sound', 'terms.*'] });
```

`home` keeps its old plain keys, so the people you have keep what they have. `shared` is for things that belong to the person, not to a network. If you change network without a reload, make a new `store`.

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

`listWallets()`, `watchWallets()`, `connectOnce()`, `readWalletNetwork()`, `readWallet()`, `guardSend()` and `explain()` are all exported. The rules you then own: list every wallet and never pick for the person; call `connect()` only inside a press; give every connect an end (`connectOnce()` always resolves); ask the wallet where it is every few seconds, because it won’t tell you; **after a Lace switch, read no balances until you have connected again for that network**, or Lace opens a window; and never act on a guess.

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
