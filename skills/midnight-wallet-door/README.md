# midnight-wallet-door skill

Version 0.5.0. Teaches an AI agent to give a Midnight page a "Connect wallet" that pays attention. Plain browser modules, no dependencies, test networks only.

One press connects 1AM, Lace or another connector-4 wallet, wherever it is. The page reads the wallet and says "Your 1AM is on Preprod. Use Preprod?". Then it keeps looking: when the person switches network or account, or locks Lace, the page says so in plain words and offers the next step. 1AM doesn't tell sites when it locks, so there the page says it the moment 1AM turns a request down. Nobody is told which network to start on, nothing looks connected unless it is, and no wallet window opens by itself. People without a wallet get in too.

```sh
node scripts/serve-example.mjs        # then http://127.0.0.1:8080/example/?pretend  a five-step tour with pretend wallets
node scripts/self-test.mjs            # self-test: 120 ok, 0 failed (15 seconds)
node scripts/mutants.mjs --check      # mutants: all 161 match the code (a second)
node scripts/mutants.mjs              # mutants: 161 of 161 caught (about 3 minutes)
```

| Folder or file | For |
|---|---|
| `SKILL.md` | The agent: when to use it, the steps, the safety rules |
| `door/` | What goes on your page: five small modules and one stylesheet |
| `example/` | A page that sends, to copy from; the tour; and pretend wallets that act as the real ones' code reads |
| `scripts/self-test.mjs`, `scripts/mutants.mjs` | The offline checks, and the proof that they can fail |
| `scripts/page-check.mjs`, `scripts/first-look.mjs` | Optional, in a headless browser you already have: whole tours, and a replay of the day an earlier version failed a real person |
| `scripts/worker-router.js` | Optional: one address in front of one Cloudflare Worker per network |
| `references/` | Wiring it in, every line it can say, what the wallets do, what each network needs, and the long sheet for real wallets |
| `built-against.json` | What it was last measured on |

**Needs:** Node 20 or newer for the tests and the example server. The door itself imports nothing.

**Status:** in development. A person ran version 0.4.0 with the real 1AM on 22 December 2026, all five steps of the tour. This version is checked offline and in headless browsers with pretend wallets; the real Lace has not been run against any version yet. See the table in the [halfhand-skills README](https://github.com/Beo-Halfhand/halfhand-skills#skills).

1AM and Lace are their makers' products. This skill is not connected to either.
