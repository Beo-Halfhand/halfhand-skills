# Five bugs this skill is built against

The first four are what a page does when it is written from the connector's typings alone. Each has been seen with real wallets on Midnight's test networks, on more than one page, ours included. For each one: what the person saw, why it happens, the rule that prevents it, and the self-test that fails if the rule is taken out.

## 1. A blank window opens in place of the wallet

**Seen.** One Connect button for every wallet. The person has the wallet they want unlocked and ready. A small browser window opens with nothing in it, and their wallet never asks for anything.

**Why.** The page took the first entry in `window.midnight`. The keys there are in the order the extensions loaded, and Lace's key is a new random UUID each time. The first entry was another wallet, and its window never drew.

**The rule.** Never pick for the player. `listWallets()` returns one entry per `rdns` in an order that doesn't depend on the keys, and the door shows every wallet by its own name, even when only one is installed.

**The test.** "listWallets: one per rdns whatever the key order" and "on load: nothing is asked". Mutants: "wallets are listed in key order", "every load connects the wallet used last".

## 2. After a refresh the page goes to another wallet

**Seen.** The same button, one refresh later: this time a second wallet's unlock prompt opens. Nobody chose it.

**Why.** The same cause as case 1. After the refresh the extensions loaded in another order.

**The rule.** The same. And the choice, once made, is remembered by `rdns` so the next visit offers "Connect 1AM" as its own button. It still waits for the click.

**The test.** "the next visit asks for the network that wallet was on last".

## 3. The button waits for the wallet for ever

**Seen.** After a first try that went nowhere, the Connect button does nothing when pressed again. After a refresh, Connect and the page's main action both sit on a waiting label with no end and no way out except closing the tab.

**Why.** `connect()` returns a promise, and a wallet that is locked, hidden or broken never settles it. The page awaited it with no timeout. The second press was either ignored for ever (the first promise still held the button) or stacked a second request on the wallet.

**The rule.** Every wait has an end and a Cancel. `connectOnce()` always resolves: connected, refused, wrong network, timed out or cancelled. The door shows "Stop asking" at once, says where to find the window after 8 seconds, and stops by itself after 90. If the wallet answers after that and the person hasn't pressed anything else, the door takes the answer.

**The test.** "connectOnce: … no answer ends in "timeout"" and "no, a closed window, no answer, a hint, stop, a late yes". Mutants: "connect has no timeout", "Cancel does nothing".

## 4. Nobody can tell which network the page wants

**Seen.** People have to ask somebody which network a page is on. A wallet on the other one fails in a way that doesn't mention networks.

**Why.** The page was built for one network, never read the wallet's, and passed the refusal on as a general error.

**The rule.** Don't ask the person. Connect wherever the wallet is, read its network, and say it: "Your 1AM is on Preprod. Use Preprod?"

**The test.** "one press, 1AM on the other network" and "one press, Lace on the other network". Mutants: "a refused network ends the press…", "an unnamed refusal is not followed by the other network".

## 5. It looks connected, and it isn't

**Seen, 22 December 2026, with a real 1AM and an earlier version of this very door.** They pressed Connect. A 1AM window opened with nothing to approve. The Preprod button lit up. They took that for "connected". Then they switched 1AM back, and the page never said a word.

**Why.** Three things together. The page was on Preview and 1AM on Preprod; 1AM opens its window before it compares networks, so the window was empty. The door took the refusal as the end of the press, moved the page to Preprod, lit that button, and waited for a second Connect nobody knew about. And with nothing connected, nothing was watching the wallet.

**Why 191 checks missed it.** The pretend 1AM answered at once and never opened a window. The checks agreed with the pretend wallet, not with the real one.

**The rule.** No network looks chosen until a wallet is connected on it, or the door is asking about it by name. One press ends in a connection or a plain reason. One place always says which.

**The test.** `node scripts/first-look.mjs` replays it. On the old door 14 of its 16 checks fail. Mutants: "a network is lit before anything is connected", "nothing looks at the wallet after connect".

## Two more

- **A send fails and nobody can tell whether the page or the wallet is at fault.** The door says "has no DUST" right after connecting, on a page that sends.
- **Lace users learn in the middle of something that they need a helper program** for proofs. The door says it right after connecting.
