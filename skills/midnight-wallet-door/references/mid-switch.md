# A stake, a seat or a send that is mid-switch

**The rule under all of it: nothing on Midnight moves between networks.** A stake on Preview stays in Preview's contract. A seat at a table is a row on Preview's server. Tokens held on Preprod are Preprod's. When the player flips their wallet, the page can follow, but what they left behind stays behind, and the page's job is to say so plainly and not to lose it.

Four situations, from easiest to hardest. When the person presses "Use Preprod", the door calls your `beforeLeave({ from, to })` before the page changes; what you do there decides which one you are in.

## 1. Nothing at stake

`beforeLeave` returns nothing. The page changes network, and the door says where the person is and what they hold there.

## 2. A send is running

The player flipped while a deposit, a stake or a call was between "approve" and "confirmed".

- **Wait for it.** Give the door your `inFlight()` as `sends`: it stops new sends from starting and waits for the running ones. It gives them, and your `beforeLeave`, 20 seconds together; after that the page stays and says so. Whenever a move doesn't happen (your `beforeLeave` failed, cookies are off, the person pressed Stay), sends may start again and the door calls `onStayed`. Meanwhile the door says "Taking you to Preprod… Finishing what you started first."
- **Then leave.** The door waits for the function you gave `sends.run()`, then calls `beforeLeave`, then moves. So write the send's result into the network's storage inside that function: it is there when they come back to this network, and `beforeLeave` already sees it. The page that opens next is on the *other* network and doesn't read it. So return `{ note }` from `beforeLeave`, with the network's name in it, when the send may still be out and also when it just went through or was refused: the door shows it there.
- **If the wallet moved *during* the call** (ask the wallet you asked: `door.check()` first, then `guardSend()` with that send's own `api` and network, as in [wire-it-in.md](wire-it-in.md), part 3), the call may have landed on the old network, the new one, or neither (this is **unchecked** on both wallets). Say what `mayStillLandText({ what, from })` gives (without `what` it starts with "That"): "That may still land on Midnight Preview. Check your wallet's history there before trying again: this page won't send it again by itself." If the send isn't a call to a contract that lives on that one network (a plain transfer, say), add the new network to that sentence: "Look on Preprod as well." Do not resend for the player.
- **A send that starts after the wallet moved** never reaches the wallet: `door.guard()` answers no, with a sentence that ends "Nothing was sent." Lace would otherwise build it for the new network.

## 3. The player holds a stake or a seat

Something of theirs is in a contract or on a server on the old network, and the page is about to change to another.

Pick **one** of two designs per dapp and say which in your list's notes:

- **Tell and let it sit** (the simple one, and the right one for money in a contract that never expires). `beforeLeave` returns a note; the next page shows it once (`leftBehindText`, `labelOf` and `mayStillLandText` come from `door/wallet-net.js`):

  ```js
  beforeLeave: async ({ from }) => {
    return stake ? { note: leftBehindText({ what: `your ${stake.label}`, from }) } : undefined;
  }
  // "Your 20 tNIGHT stake stays on Midnight Preview: tokens can't cross networks. To get it back, switch your wallet back to Preview and cash it out there."
  ```

  Your own ending instead of "switch your wallet back … and cash it out there": `leftBehindText({ what, from, how: 'switch your wallet back to Preview and press "Take mine back"' })`. The door shows 300 characters of a note at most.

  When the wallet returns to the old network the page asks to go back, and the stake is there, readable from your list's contract address for that network.

- **Leave first, then go** (for a seat, a table, an entry the other players or a server count on). `beforeLeave` calls your own "leave" route on the **old** network's deployment, so the server frees the seat, and only then lets the page move:

  ```js
  beforeLeave: async ({ from }) => {
    if (seat) await leaveSeat(seat);        // your route, on `from`'s deployment; must be safe to call twice
    const left = seat ? `You left your seat at table ${seat.id} on Midnight ${labelOf(from)}.` : '';
    const stays = stake ? leftBehindText({ what: `your ${stake.label}`, from }) : '';
    return { note: [left, stays].filter(Boolean).join(' ') };
  }
  ```

  If `leaveSeat` throws, the switch stops: the page stays on the old network, the door says so and calls `onStayed`. Pressing "Use Preprod" again runs `beforeLeave` again, so it must be safe to run twice. Because the wallet is already on the other network, the page can't send anything for the player while it waits (the guard says no): tell them to switch their wallet back, or to try again.

## 4. Something that can't move or can't pause

A race in flight, an auction that closes, a timed round: the stake is committed on the old network and the page can't change that. `beforeLeave` does not block (the player decides where their wallet is, and no page can stop that): it only says where the stake sits, what will happen to it, and how to see the result. Do not trap a player on a page. An honest sentence beats a page that won't reload.

## The same player, two networks, one browser

- Per-network storage (wire-it-in.md, part 4) keeps a Preprod seat token from being read on Preview.
- A **note** survives one reload only (it's read once with `takeNote()`). Keep what must last (a stake you want listed on the next visit) in your per-network storage or read it back from the contract.
- **The wallet comes back.** If the person switches back and the page never left, a page with Lace is simply ready again. (After "Use …" and then "Stay", or a move that took too long, Lace is connected for the other network: the door asks "Use Preview now?", and one press does it.) 1AM hung up at the switch and says nothing more without opening its window, so with 1AM the door goes on showing the question, or "Not connected" after a Stay, until they press. Either button leads back to a connection where 1AM really is. Nothing is lost, because each network's things stayed where they were.

## Server side

A backend per network (a judge, a house wallet, a seat table) must refuse a request that arrives from the other network's page. A server that serves several networks must key its rows by network. A request that carries no network is a bug, not a default.

## Test it

Real run, both wallets, in this order: connect on A with nothing held, switch to B (case 1); start a send and switch while it runs (case 2); hold a stake, switch, read the note, switch back, find the stake (case 3); hold a seat, switch, check the server freed it (case 3b). Write down what each wallet showed after each switch (window, reload, nothing) and how long the page took. The pretend wallets cover cases 1 and 2 end to end; 3 and 4 are yours to wire to your own contract and server.
