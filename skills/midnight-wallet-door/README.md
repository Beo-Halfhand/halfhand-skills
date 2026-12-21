# midnight-wallet-door skill

Version 0.3.0. Teaches an AI agent to give a Midnight dapp page a wallet front door that works for a stranger. One browser module, no dependencies, test networks only.

The picker lists every connector-4 wallet in `window.midnight`, matched by `rdns` and shown by its own name (1AM, Lace, any other). The page never takes "the first wallet", and a remembered choice still waits for a press. Calling a wallet takes two presses, so one stray click never does it.

The network line shows Preview and Preprod as chips, with mainnet greyed "later". The page follows the wallet's network, and says in one sentence when the wallet is somewhere the page isn't.

A connect always ends: there is a timeout, a Cancel and a Try again, and plain words for a locked wallet, a refused request, a closed wallet window, no DUST, an unreachable network, a dead extension and Lace's proof server.

The guest button comes first and works while a wallet is being waited for.

```sh
node scripts/self-test.mjs            # self-test: 191 ok, 0 failed (about 2 minutes)
node scripts/mutants.mjs --check      # mutants: all 255 match the code (a second)
node scripts/mutants.mjs              # mutants: 255 of 255 caught (about 20 minutes)
node scripts/serve-example.mjs        # then open http://127.0.0.1:8080/example/?pretend
```

| File | For |
|---|---|
| `SKILL.md` | The agent: when to use it, the steps, the safety rules, what to report |
| `scripts/wallet-door.js` | The door, the connect that always ends, the errors in plain words |
| `scripts/net-follow.js` | The network half: which network, following the wallet, the guard before a send |
| `scripts/networks.js` | The network table. Public values only |
| `scripts/worker-router.js` | Optional: one address in front of one Cloudflare Worker per network |
| `scripts/wallet-door.css`, `scripts/net.css` | The styles, as files for strict CSPs |
| `scripts/self-test.mjs`, `scripts/mutants.mjs` | The offline checks, and the proof that they can fail |
| `scripts/page-check.mjs` | Optional: the example in a headless browser you already have |
| `scripts/serve-example.mjs` | Serves the example on 127.0.0.1 |
| `example/` | A page with the door and pretend wallets you can lock, hang, refuse and flip |
| `references/wire-it-in.md` | Wiring it into your own page |
| `references/deploy-per-network.md` | What each network needs of its own, and reading Preprod after Blockfrost |
| `references/wallets.md` | What 1AM and Lace do, and how each fact was checked |
| `references/errors.md` | What the door says when something goes wrong |
| `references/cases.md` | The four bugs it is built against |
| `references/mid-switch.md` | A stake, a seat or a send under way when the wallet changes network |
| `references/wallet-checklist.md` | The run with real wallets: 1AM and Lace, both networks, about 20 minutes. `/example/?checklist` shows it beside the door |
| `built-against.json` | What it was last measured on |

**Needs:** Node 20 or newer for the tests and the example server, and a browser for the example. The module itself imports nothing, not even the connector package.

**Status:** in development. Checked offline and in headless browsers with pretend wallets. The real 1AM and Lace extensions have not been run against this version yet; `references/wallet-checklist.md` is that run. See the table in the [halfhand-skills README](https://github.com/Beo-Halfhand/halfhand-skills#skills).

1AM and Lace are their makers' products. This skill is not connected to either.
