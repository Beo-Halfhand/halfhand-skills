# Four bugs this skill is built against

These are what a page does when it is written from the connector's typings alone. Each has been seen with real wallets on Midnight's test networks, on more than one page, ours included. For each one: what the person saw, why it happens, the rule that prevents it, and the self-test that fails if the rule is taken out.

## 1. A blank window opens in place of the wallet

**Seen.** One Connect button for every wallet. The person has the wallet they want unlocked and ready. A small browser window opens with nothing in it, and their wallet never asks for anything.

**Why.** The page took the first entry in `window.midnight`. The keys there are in the order the extensions loaded, and Lace's key is a new random UUID each time. The first entry was another wallet, and its window never drew.

**The rule.** Never pick for the player. `listWallets()` returns one entry per `rdns` in an order that doesn't depend on the keys, and the door shows every wallet by its own name, even when only one is installed.

**The test.** "listWallets: one per rdns whatever the key order" and "door: on load nothing is connected or asked". Mutants: "wallets are listed in key order", "the door connects the remembered wallet on load".

## 2. After a refresh the page goes to another wallet

**Seen.** The same button, one refresh later: this time a second wallet's unlock prompt opens. Nobody chose it.

**Why.** The same cause as case 1. After the refresh the extensions loaded in another order.

**The rule.** The same. And the choice, once made, is remembered by `rdns` so the next visit offers "Connect 1AM" as its own button. It still waits for the click.

**The test.** "door: choosing 1AM connects it … next visit offers it but still waits for a click".

## 3. The button waits for the wallet for ever

**Seen.** After a first try that went nowhere, the Connect button does nothing when pressed again. After a refresh, Connect and the page's main action both sit on a waiting label with no end and no way out except closing the tab.

**Why.** `connect()` returns a promise, and a wallet that is locked, hidden or broken never settles it. The page awaited it with no timeout. The second press was either ignored for ever (the first promise still held the button) or stacked a second request on the wallet.

**The rule.** Every wait has an end and a Cancel. `connectOnce()` always resolves: connected, refused, wrong network, timed out or cancelled. The door shows Cancel at once, a "don't see the window?" hint after 8 seconds, and stops by itself after 90. A second press while the door is waiting does nothing, and Try again starts exactly one new connect. If the wallet answers after the timeout and the player hasn't pressed anything else, the door takes the answer.

**The test.** "connectOnce: a wallet that never answers ends in a timeout", "door: a wallet that never answers shows Cancel at once and a hint soon after", "door: no answer in time ends the wait with Try again". Mutants: "connect has no timeout", "Cancel does nothing", "a second click starts a second connect".

## 4. Nobody can tell which network the page wants

**Seen.** People have to ask somebody which network the page is on. The page doesn't say, and a wallet on the other network fails in a way that doesn't mention networks.

**Why.** The page was built for one network and never showed it, never read the wallet's, and passed the wallet's refusal through as a generic error.

**The rule.** The door's first line is the network: Preview and Preprod as chips with the page's one lit, and mainnet greyed with "later". After connect the door reads the wallet's own network. If it differs and the page runs there too, the page moves. If it doesn't, the player gets one sentence that names both networks and says nothing was sent.

**The test.** "chips: Preview/Preprod tappable without a wallet", "door: 1AM on another network", "door: Lace on another network names nothing, so the door asks", "door: a wallet on mainnet".

## Two more

- **A send fails and nobody can tell whether the page or the wallet is at fault.** The door reads NIGHT and DUST right after connect and says "has no DUST" before the first send, so an empty wallet is ruled in or out at the door.
- **Lace users learn they need a proof server** in the middle of a flow. The door says it right after connect, when Lace reports a proof server on the player's own computer.
