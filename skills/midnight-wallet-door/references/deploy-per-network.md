# One page, a deploy per network

The page follows the wallet. **The server side follows nothing.** Each network your dapp plays on is its own deployment, and each costs money and attention. Count these before you add a network to `play`.

## What is shared, and what isn't

| | Shared | Per network |
|---|---|---|
| Page code | one build; `here` says which network this load is for | |
| Compiled contract | the same build, as long as both networks run a ledger it was built for: check the [support matrix](https://docs.midnight.network/relnotes/support-matrix) | |
| Contract **address** | | each deploy has its own; an address means nothing on another network. Preview started again as a new chain on 7 November 2026: an older Preview address is gone, deploy again |
| House or operator wallet | | its own tNIGHT and its own DUST. One seed gives the same key on every network under another prefix: handy, but one leak then empties every network. Decide on purpose |
| DUST | | register each network's NIGHT once, then wait. If you registered before Preprod's ledger 9 upgrade on 9 November 2026 or Preview's restart on 7 November 2026, register again: [Midnight's notes](https://docs.midnight.network/relnotes/ledger-9) say those registrations are gone, unless cNIGHT backs them. The [dust-wallet](https://github.com/Beo-Halfhand/halfhand-skills/tree/main/skills/dust-wallet) skill walks through it |
| Indexer and node | | see below |
| Server processes (a judge, a house, a relayer) | | their own folder, state, logs and schedule |
| Browser storage | things that belong to the browser: sound, the chosen wallet, terms read | anything a network's server or contract handed out: `netStorage()`, [wire-it-in.md](wire-it-in.md) part 4 |

## Reading Preview and Preprod

**Preview:** Midnight's own indexer, `https://indexer.preview.midnight.network/api/v4/graphql`, needs no key. It is shared with everyone and has no published limit.

**Preprod:** no public indexer without a key. Midnight's own was retired on 9 October 2026 and answers 410. Midnight's page still named Blockfrost on 21 December 2026, but Blockfrost takes no new accounts, and [its notice](https://blog.blockfrost.io/blockfrost-is-shutting-down) says Preprod closes on 30 December 2026. (The notice names no date for Midnight on its own; we read it as covering Midnight Preprod.) What is left:

1. **The wallet's own.** `getConfiguration().indexerUri` names it. No key of yours, nothing to run. A page can't always reach it (CORS, or a proxy only the extension can use), and a guest has no wallet: so have a second way, or show guests less.
2. **Your own node and indexer.** No third party and no limit, but it is a server job: Midnight's [node](https://docs.midnight.network/nodes) follows Cardano too, and both must catch up first. Use the versions the support matrix lists for Preprod.
3. **A provider with a key.** On 21 December 2026 we found one that takes new accounts for both the indexer and the node: Demeter, by TxPipe ([its Midnight page](https://demeter.run/docs/midnight)), with a free tier, in beta, with no uptime promise. Its indexer refuses `connect`, `disconnect` and `shieldedTransactions`: fine for reading a contract from your page, but a wallet that needs those calls can't sync through it. **We haven't run this skill's example against it.**
4. **Play on Preview only,** and leave Preprod off your list. A wallet on Preprod is then told that your page works on Preview.

**A provider's key is a secret.** Keep it on your server, behind a small proxy that passes only the queries your page needs, with a timeout and a size limit, and that checks the Origin. A key in a page is a key anyone can copy.

**The wallets read the chain through an indexer too.** We don't know which provider 1AM or Lace uses for Preprod after 30 December. If a wallet stops syncing there, your page can't fix it: say "use Preview for now".

## Sending each request to the right network

If your page only needs a contract address and an indexer per network, keep both in your list's `networks` and pick by `here`. There is nothing to route.

If the **server** differs per network, there are two shapes:

1. **A host or path per network** (`/preview/api/…`). The page builds its API base from `here`. Simple, and caches can't mix two networks up. Start with this one.
2. **One address for all.** A front server reads which network a request is for and passes it on. [`scripts/worker-router.js`](../scripts/worker-router.js) does this for Cloudflare Workers, with a service binding to each network's Worker:

```js
import { perNetwork, routeByNetwork } from './worker-router.js';   // it imports door/networks.js: keep the two folders side by side, or change that line
export default {
  async fetch(request, env) {
    const r = await routeByNetwork(request, env, { here: 'preprod', bindings: { preview: 'NET_PREVIEW' } });
    if (r) return r;
    // … this Worker's own answer, for Preprod
  },
};
```

With one address, four things are yours to do:

- **Send `x-mn-net: <here>` with every request the page makes.** Two tabs share one cookie. The router lets this header win, and answers 421 for a network it doesn't serve, never another network's data.
- **A WebSocket can’t send that header.** Put the network in its address, `wss://…/live?net=preview`: the router goes by that, and answers 421 when a socket names none. `EventSource`, images and plain forms can’t send it either, and there the shared cookie decides. Use `fetch()` for anything that differs per network.
- **Mark every answer that differs per network.** Otherwise a browser that moved can show the old network's saved copy. The router marks what it passes on; wrap this Worker's own answers the same way: `return perNetwork(await myAnswer(request))`. It sets `Vary: Cookie, x-mn-net` and `Cache-Control: private, no-cache`.
- **Check the network again on the server** before it signs or pays anything. The header and the cookie come from the browser: they say what the page asked for, and prove nothing.

The router is tested offline with made-up bindings (`self-test.mjs`). An earlier version of it ran on a page of ours; this one hasn't been deployed.

## Mainnet

Not covered. The module and the router both keep it off, whatever your list or your bindings say.
