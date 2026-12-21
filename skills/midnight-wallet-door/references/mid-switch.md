# A stake, a seat or a send that is mid-switch

**The rule under all of it: nothing on Midnight moves between networks.** A stake on Preview stays in Preview's contract. A seat at a table is a row on Preview's server. Tokens held on Preprod are Preprod's. When the player flips their wallet, the page can follow, but what they left behind stays behind, and the page's job is to say so plainly and not to lose it.

Four situations, from easiest to hardest. `follow()` calls `beforeLeave({ from, to })` once the wallet is on another listed network; what you do there decides which one you are in.

## 1. Nothing at stake

`beforeLeave` returns nothing. The page saves the choice and reloads on the new network. The next page's badge and `contentsText` say where the player is.

## 2. A send is running

The player flipped while a deposit, a stake or a call was between "approve" and "confirmed".

- **Wait for it.** `await sends.settled()` (from `inFlight()`) stops new sends from starting and waits for the running ones. The door gives `beforeLeave` 20 seconds; after that the page stays and says so. Whenever a move doesn't happen (your `beforeLeave` failed, cookies are off, the player pressed Stay or stopped using the wallet), the door calls `onStayed`: call `sends.resume()` there, or every later send is refused. Show `finishing` text meanwhile: "Finishing what you started on Preview first. Don't close this page." Closing the tab mid-send is the thing to avoid.
- **Then leave.** The next page says what happened to it, from the send's own result.
- **If the wallet moved *during* the call**, the call may have landed on the old network, the new one, or neither (this is **unchecked** on both wallets). Say what `mayStillLandText({ from })` gives: "That may still land on Midnight Preview. Check your wallet's history there before trying again: this page won't send it again by itself." Do not resend for the player.
- **A send that starts after the wallet moved** never reaches the wallet: `guardSend` (or the door's `guard()`) says "Your wallet is on Midnight Preprod, but this page is on Preview. Nothing was sent." Lace would otherwise build it against the new network.

## 3. The player holds a stake or a seat

Something of theirs is in a contract or on a server on the old network, and the page is about to reload on another.

Pick **one** of two designs per dapp and say which in your list's notes:

- **Tell and let it sit** (the simple one, and the right one for money in a contract that never expires). `beforeLeave` returns a note; the next page shows it once:

  ```js
  beforeLeave: async ({ from }) => {
    await sends.settled();
    return stake ? { note: leftBehindText({ what: `your ${stake.label}`, from }) } : undefined;
  }
  // "Your 20 tNIGHT stake stays on Midnight Preview: tokens can't cross networks. To get it back, switch your wallet back to Preview and cash it out there."
  ```

  When the wallet returns to the old network the page follows it back and the stake is there, readable from your list's contract address for that network.

- **Leave first, then go** (for a seat, a table, an entry the other players or a server count on). `beforeLeave` calls your own "leave" route on the **old** network's deployment, so the server frees the seat, and only then lets the page move:

  ```js
  beforeLeave: async ({ from }) => {
    await sends.settled();
    if (seat) await leaveSeat(seat);        // your route, on `from`'s deployment; must be safe to call twice
    const left = seat ? `You left your seat at table ${seat.id} on Midnight ${labelOf(from)}.` : '';
    const stays = stake ? leftBehindText({ what: `your ${stake.label}`, from }) : '';
    return { note: [left, stays].filter(Boolean).join(' ') };
  }
  ```

  If `leaveSeat` throws, the switch stops: the page stays on the old network, the door says so and calls `onStayed` (by hand: `follow()` calls `onError`), and the next check (4 s later) runs `beforeLeave` again, three times at most. So it must be **idempotent**. Because the wallet is already on the other network, the page can't send anything for the player while it waits (`guardSend` refuses): tell them to switch their wallet back to the old network, or to try again.

## 4. Something that can't move or can't pause

A race in flight, an auction that closes, a timed round: the stake is committed on the old network and the page can't change that. `beforeLeave` does not block (the player decides where their wallet is, and no page can stop that): it only says where the stake sits, what will happen to it, and how to see the result. Do not trap a player on a page. An honest sentence beats a page that won't reload.

## The same player, two networks, one browser

- Per-network storage (wire-it-in.md step 5) keeps a Preprod seat token from being read on Preview.
- A **note** survives one reload only (it's read once with `takeNote()`). Keep what must last (a stake you want listed on the next visit) in your per-network storage or read it back from the contract.
- **The wallet comes back.** If the player flips back after a "not here" notice, `onBack` fires and you close the notice. If they flip back after the page already moved, the page follows again: nothing is lost, because each network's state stayed where it was.

## Server side

A backend per network (a judge, a house wallet, a seat table) must refuse a request that arrives from the other network's page. A server that serves several networks must key its rows by network. A request that carries no network is a bug, not a default.

## Test it

Real run, both wallets, in this order: connect on A with nothing held, switch to B (case 1); start a send and switch while it runs (case 2); hold a stake, switch, read the note, switch back, find the stake (case 3); hold a seat, switch, check the server freed it (case 3b). Write down what each wallet showed after each switch (window, reload, nothing) and how long the page took. The pretend wallets cover cases 1 and 2 end to end; 3 and 4 are yours to wire to your own contract and server.
