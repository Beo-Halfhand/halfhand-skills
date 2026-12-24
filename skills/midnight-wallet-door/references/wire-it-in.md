# Wire it in

[`example/sends.js`](../example/sends.js) is this guide as one working page: the guard, a send, every way it can fail, and storage per network. See it at `/example/sends.html` (`node scripts/serve-example.mjs`). A page that only reads needs less: [`example/app.js`](../example/app.js). **Here** is the network your page is on. The **wallet’s network** is what the wallet says. Most of the work is keeping the two the same.

## 1. Your list

```js
const list = {
  name: 'My site',
  default: 'preview',             // where a first visit starts. Was your page live on one network already? Then that one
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

**Nobody is told which network to start on.** The person presses "Connect 1AM" once. The door connects wherever the wallet is, reads its network, and either is ready or asks "Your 1AM is on Preprod. Use Preprod?" A network that isn’t on your list is called by its name if the wallet says it (Lace doesn’t, when you connect), with what to do. After a switch, 1AM always opens its window to ask again; the door says so before the press.

**Changing network, two ways.** If your page can load the other network’s data by itself, use `onNetwork`: nothing on the page is lost. If it can’t, leave it out. Without `onNetwork` the door saves the choice, reloads the page, and finishes connecting there by itself (only for the person who just pressed "Use Preprod", in that tab, within 30 seconds). With `onNetwork: ({ from, to }) => load(to)` your page changes without a reload. It may be async, and the door waits for it, so make sure it ends. From that moment there is no Stay button. Then read `door.here` (`door.state.here` is the same), which changes; the network you started with doesn’t. It changes when your `onNetwork` has finished, so inside `onNetwork` use the `to` you are given.

**Something of your own to finish first?** Add `beforeLeave: async ({ from, to }) => { … }`. It gets 20 seconds, together with the wait for running sends, and `onStayed` tells you if the page didn’t go after all. **Return `{ note }` when a send may still be out here, or got its answer while the page was leaving,** a yes or a no, with the network’s name in it: the page on the other network doesn’t know of it, and somebody who isn’t told sends again. `example/sends.js` does both. The door shows that line after the move, once, also after a reload (300 characters at most: put what to do first). It stays until the next change, so if the send lands after all, say "after all" in your own line. You don’t have to do anything for it. Without a `sends` tracker, pass `sends: true`, or `false` for a page that sends nothing.

**`door.api`** is the connected wallet, or null whenever it isn’t ready on this page’s network. Read it at the start of each send, and never keep a copy for longer than that one send.

**The way that reloads forgets everything on the page.** What must still be known afterwards goes into the network’s storage (part 4) before the move: a receipt, a seat, and a send that may have gone out. The door finishes the connection after the reload by itself. `example/sends.html?reload` is the same page done that way.

**Label your own numbers with their network** ("Pebbles on the Preprod shore"), also before anybody connects. The rule that nothing is lit first is about the wallet, not about your data.

**Styles.** `wallet-door.css` is found next to `wallet-door.js`. If a bundler moves things, call `setCss('/css/wallet-door.css')` first. Under a strict CSP, `img-src data:` lets the wallet icons show.

| Look | How |
|---|---|
| Ours | nothing to do |
| Yours | `look: 'bare'`, then set any of the variables below on the box you gave the door, or on anything above it. What you leave out follows your page’s text color, except the words on the main button: on a dark page, or if you set `--mn-accent`, set `--mn-on-accent` too |

```css
#door { --mn-bg: #fff; --mn-text: #1e2b33; --mn-soft: #45545d; --mn-line: #1e2b33; --mn-accent: #1e2b33; --mn-on-accent: #fff; --mn-radius: 6px; --mn-font: inherit }
```

**The controller:** `door.wallet` (`{ id, name, kind }`, or null when it isn’t ready), `door.state` (`face`, `connected`, `here`, `walletNet`, `wallet`, `now`, `sub`, `ask`, `guest`, `refused`), `door.connect(id)`, `door.cancel()`, `door.use()`, `door.stay()`, `door.useGuest()`, `door.disconnect()`, `door.forget()`, `door.guard()`, `door.explain(e)`, `door.check()`, `door.refresh()`, `door.destroy()`. The options, and what each one is called with, are in the comment above `walletDoor()` in `door/wallet-door.js`; that comment is meant to be read. `face` is one of `idle`, `asking`, `connected`, `question`, `away` (the wallet is on another network and they stayed), `elsewhere` (a network this page doesn’t work on), `locked`, `quiet` (it stopped answering), `ended`, `failed`, `moving`, `gone`.

## 3. Before every send

```js
import { explain } from './door/wallet-door.js';
import { guardSend, netStorage } from './door/wallet-net.js';

const notes = (net) => netStorage({ here: net });  // part 4: one set for each network
let busy = false; let landed = 0;

async function deposit() {
  if (busy) return;                              // a second click
  if (Date.now() - landed < 1000) { landed = Date.now(); return; }   // also when the wallet was quicker than that
  busy = true;
  const id = `${Date.now()}-${Math.random()}`;   // this send, and no other
  const from = door.here; const who = door.state.wallet?.id; let asked;   // what they pressed for
  const wipe = () => { if (notes(from).getItem('open') === id) notes(from).removeItem('open'); };   // only its own note
  const keep = () => { try { if (!notes(from).getItem('open')) notes(from).setItem('open', id); } catch { /* no room any more: askThemToLook() still says it */ } };
  try {
    const g = await door.guard();
    if (door.here !== from || door.state.wallet?.id !== who) return show('The wallet or the network changed after you pressed. Nothing was sent. Press again.');
    if (!g.ok) return show(g.text);
    asked = door.wallet; const api = door.api;   // who is asked: they can take another wallet before it answers
    try {
      if (notes(from).getItem('open')) return askThemToLook(from);   // an earlier send, or another tab's, may still be out
      notes(from).setItem('open', id);                           // before the wallet is asked, not after
    } catch { return show('Your browser doesn’t let this page keep a note, so nothing was sent.'); }
    await sends.run('deposit', async () => {
      await reallyDeposit(api); landed = Date.now();
      await door.check();                                        // the door looks first: a 1AM that moved says so only once
      const after = await guardSend({ here: from, api, list, wallet: asked.name });   // did that wallet move while it was sending?
      if (['NetworkMoved', 'Disconnected'].includes(after.code)) { // nobody knows where it landed: the note stays, or comes back after a late yes
        keep(); return askThemToLook(from, asked.name);
      }
      wipe();                                                    // it went through: take the warning down, if askThemToLook() showed one. Load your numbers here, but don't await them
    }, { forMs: 300_000 });                      // a wallet that never answers doesn't hold the page for ever
  } catch (e) {
    if (e.leaving) { wipe(); return show(e.message); }   // the page is changing network: nothing was started
    const other = asked && door.state.wallet?.id !== asked.id;
    const said = other ? explain(e, { wallet: asked.name, walletKind: asked.kind, here: from, doing: 'send' }) : door.explain(e);
    show(said.text);
    if (said.kind === 'unsure') { keep(); askThemToLook(from, asked?.name); }   // the note stays until they have looked. Another tab may have wiped it: put it back
    else wipe();                                         // a clear no: nothing is out
  } finally { busy = false; }
}
```

- **Write the note before you ask the wallet,** and wipe it on a clear answer. If the tab closes while the wallet is asking, nothing can be written any more, and the next page would offer the same send again. A second tab reads the same note (two tabs pressed within the same few milliseconds can both get through: the wallet then asks twice). There is one note for each network. If somebody presses "I’ve looked" in one tab while the wallet is still asking in another, and sends again, only the newer send holds the button after a reload. `askThemToLook(net, wallet)` is yours: it shows what may be out, on which network and in which wallet, and its button wipes the note. Does your page count something for them, or keep something it can only write after a yes? Then make it two buttons, "It went through" and "It didn’t", and count each send’s id once: its late yes can still come. After "It went through" with no receipt, say that this page has none for it. Give each send its own id, and let an answer wipe only its own note: a wallet can answer an old send after they looked and sent another. Look for a note when the page loads, too. To name the wallet after a reload, keep its name beside the id. [`example/sends.js`](../example/sends.js) has all of it but the two buttons. **If a second send costs people something, set `costs` to `true` in it:** then it sends nothing in a browser that blocks storage, as `deposit()` does.
- **A held Enter key presses again and again.** Your own button needs this line: `button.addEventListener('keydown', (e) => { if (e.repeat && e.key === 'Enter') e.preventDefault(); });` (Only Enter: a held Tab must get past it.)
- **The guard can wait seconds for a slow wallet.** Meanwhile they can let go of it, take another one, or change network. So compare the wallet and the network with those of the press, as above: otherwise a press for 1AM on Preview opens Lace on Preprod.
- Guard before **each** call that builds or submits, not once at the start. Lace stays connected after a switch and answers for the new network.
- **Hand every error from the wallet to `door.explain(e)`.** It gives you the words, and if the wallet said no because it is locked, the door shows that too, with what to do. For 1AM this is the only way anybody finds out: it never tells a page that it locked, and goes on answering for its amounts. Lace’s lock shows by itself within two seconds.
- **`door.explain(e)`, too, speaks of the wallet the door has now.** Somebody can press "Stop using 1AM" while 1AM is still asking, connect Lace, and then answer in 1AM. So remember `door.wallet` when you ask, as above: otherwise the page sends them to look in the wrong wallet, they find nothing, and they send again.
- **Take your line about a wallet down when they let go of it.** "1AM is locked. Nothing was sent." is wrong once they have pressed "Stop using 1AM" and are choosing Lace. After a press on the door, `door.state.face === 'idle'` means it holds no wallet any more. `onDisconnected` alone misses a Lace that was locked already. Leave a line about a send that went through: that one is still true. `example/sends.js` does it in one line.
- **Only errors that came from the wallet or the send.** The words of anything else would be shown as the wallet’s own. Check your own conditions before you call it.
- `said.kind === 'unsure'` means it may have gone out. Turn the send button off, and show another one: "I’ve looked in my wallet". Ask them to answer a question the wallet still has open first, with a no: otherwise they can send again and then say yes to both. Only the person can know, so their press turns sending on again. Keep it per network, in storage: it is still true after a move or a reload, and it is no reason to stop somebody on the other network. If your page can read the result from the contract, do that and spare them the question; never throw away a receipt because of a press. The other kinds, and which of them can be tried again, are in [every-line.md](every-line.md).
- **Closing 1AM’s window during a send is also `unsure`:** 1AM gives the same answer whether they had pressed Approve or not. Lace says no.
- **A wallet can leave a send without an answer.** `forMs: 300_000` stops waiting after five minutes (without it, `run()` waits for ever), `door.explain()` then says it may still have gone out, and the page can change network again. Your `fn` isn’t stopped: a late yes still arrives in it. A late no reaches nobody, so the warning stays until they have looked. Write its result for the network it was sent on, and don’t let it replace a newer one.
- Record a send’s result inside the function you give `run()`: the door waits for that before it calls `beforeLeave`, moves or reloads. Then take the line along with `beforeLeave` (part 2), or the move wipes it unread.
- **A receipt they need later:** check that you can keep it before you send (write a test as long as the receipt, and don’t send if that throws). Save it inside the function you give `run()`, first thing, in the storage of the network it was sent on. Keep a list, so a second receipt doesn’t replace the first, and show it on the page too: if saving fails after all, they can still copy it. If the page is closed while the wallet asks, there is no receipt, even if the send lands. So have the browser ask before they leave (`beforeunload`) until the wallet has answered, also after the five minutes, and say in `askThemToLook()` that this page has no receipt for it.
- **No storage in this browser?** `deposit()` above doesn’t send, which is right when a lost note or receipt costs them something. The example goes on unless its `costs` is `true`, because a second pebble does no harm.
- When it has landed, load your own numbers again (inside `run()`, so that a yes after the five minutes counts too). **Don’t `await` them there; if you must, catch their errors yourself:** when your indexer is down, that error would land in the `catch` that is for the wallet, and the page would say that a send which landed may not have been sent. Then call `door.refresh()` for the wallet’s numbers. The door doesn’t ask 1AM on a timer, because a 1AM that has fallen behind can open its window for the first question. Once it has said it is catching up, asking again opens nothing, so then the door does.
- **The second look, right after the send,** is there because the wallet can move while a library builds and submits in one call. It is `guardSend()` with this send’s own `api` and network, not `door.guard()`: that one asks the wallet the door has now, about the network the page is on now, and after "Stop using 1AM" and "Connect Lace" that is another wallet. (`wallet` is a name here, only for the words.) `door.check()` comes before it: 1AM says only once that it moved, and if your page hears it instead of the door, the door can’t ask "Use Preprod now?" and says that 1AM ended the connection. If its `code` is `NetworkMoved` or `Disconnected`, it did, and `mayStillLandText({ what: 'Your deposit', from })` (from `wallet-net.js`) says so (`what` is a thing, not an action). The note stays. If you already have a receipt, keep it and show both. Don’t send it again. Any other code (`Locked`, `NoAnswer`) means only that you couldn’t look. The wallet said yes, so the note can go, but don’t name the network it landed on: say that the wallet said yes, and where to look.

A stake, a seat or a send that is under way when the wallet switches: [mid-switch.md](mid-switch.md).

## 4. What the browser keeps

One address for two networks means one `localStorage` for both. What one network’s server or contract handed out (a token, a seat) means nothing on the other.

```js
import { netStorage } from './door/wallet-net.js';
const store = netStorage({ here: door.here, shared: ['sound', 'terms.*'] });
store.setItem('seat', '12'); store.getItem('seat'); store.removeItem('seat');   // like localStorage, one set for each network
```

**Did your page keep things before it knew two networks?** If all of them came from one network, name it: `home: 'preprod'` leaves that network’s keys as they are, so people keep what they have. If an old key could be from either (the page had a network picker, say), leave `home` out. What the page can get again (a seat, a login token), delete: on the wrong network it is worse than none. **What people can’t get again (a receipt, a key to a deposit), never delete:** leave the old key where it is, and show what is in it as "from Preview or Preprod". `shared` is for things that belong to the person, not to a network. If you change network without a reload, make a new `store` in `onNetwork`, or one each time you need it. It throws when the browser blocks storage, as `localStorage` does.

## 5. Servers, indexers, proofs

- **Midnight.js 5 and 6** have no global network id: give each provider set `networkId: door.here`.
- **Indexer:** the wallet’s own (`getConfiguration().indexerUri`) if your page can reach it, or yours. Preprod has no public one. Keys stay on your server.
- **Proofs:** 1AM makes them inside the wallet. Lace uses what the person picked in its settings, by default a program on their own computer.
- **Two tabs** can be on two networks. Send the network with every request; don’t rely on the cookie.

## Which presses count

Connecting takes one press, and the wallet then asks for its own yes. So that no wallet window opens by accident, a press counts only if the button had been drawn for half a second (a full second after a try that failed or was stopped), and had been under that same point for the last 0.3 seconds. The large buttons are dimmed while they don’t count yet; the small ones below them wait too, without dimming. A double click, a held key and a burst of presses never walk through one screen into the next.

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
