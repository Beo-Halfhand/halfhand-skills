# midnight-wallet-door

**A "Connect wallet" button for websites on Midnight.** Midnight is a blockchain, and a wallet is the browser extension people use there, such as 1AM or Lace. You put this on a site you build. It does three things for the people who visit:

- **They connect, and the page tells them which network they're on.** It reads that from their wallet. There's nothing to pick or set up first.
- **They switch networks in their wallet, and the page follows.** Within a few seconds it says so, and asks if they want to come along.
- **They have no wallet, and still get in.**

## Try it

You need Node 20 or newer. Nothing gets installed.

```sh
git clone https://github.com/Beo-Halfhand/halfhand-skills
cd halfhand-skills/skills/midnight-wallet-door
node scripts/serve-example.mjs
```

Then open <http://127.0.0.1:8080/example/?pretend>, which brings pretend wallets, or <http://127.0.0.1:8080/example/> in the browser that has your own. It's three short steps.

## Put it on your site

- **With an AI coding agent:** this folder is a skill, a set of instructions your agent follows. In Claude Code, type these two lines, then ask it to "put the wallet door on my page":

  ```text
  /plugin marketplace add Beo-Halfhand/halfhand-skills
  /plugin install halfhand@halfhand-skills
  ```

  With another agent, point it at [SKILL.md](SKILL.md).
- **By hand:** copy the `door/` folder next to your page's scripts and follow [references/wire-it-in.md](references/wire-it-in.md). [`example/sends.js`](example/sends.js) is a whole page to copy from.

It's plain browser code with no dependencies. It comes in a finished look and in one that takes your site's colors.

## What else it handles

- **A locked wallet.** The page says the wallet was locked, that nothing was sent, and what to do.
- **A no.** Somebody presses Reject: nothing is connected, and they can try again or carry on without.
- **A send that may or may not have gone out.** The page says exactly that, and never sends it again by itself.
- **Leaving with something unfinished.** A send is still under way when they switch, or something of theirs stays on the other network: the page waits for the send, and can say what was left behind.
- **A wallet that never answers.** Every wait ends, and there's a way to stop.

The demo sticks to the three things at the top. This list is tested with pretend wallets; of these, a real one has only been through a Reject (see below). To try it all with your own, follow [the checklist](references/wallet-checklist.md).

## Tested with

| Wallet | Which version | What was tried |
|---|---|---|
| **1AM**, the real one | In Chrome 159, 22 December 2026; 1AM's own version wasn't written down. This was version 0.4.0 of the wallet door | By a person, on Preview and Preprod: connect, switch there and back, Reject, carry on without a wallet. All worked |
| **Lace**, the real one | 23 December 2026; Lace's own version wasn't written down. This was version 0.5.0 of the wallet door, before its last fixes | By a person: connecting, which worked. We claim nothing else for it |
| **Pretend 1AM and Lace** | Written from the code of 1AM 6.4.37 and Lace 2.5.3 | What this README says the door does, in headless Chromium and WebKit |

- **Since the run with Lace,** the demo got shorter, and an outside review found faults that we fixed in the door, the page that sends and the guides. Connecting didn't change. The fixed version has only been run with pretend wallets.
- **A locked wallet:** what the real wallets do was read in their code, then tested with the pretend ones. Nobody has recorded it with a real wallet. **A Reject** was read and tested the same way, and the real 1AM took one on 0.4.0.
- **Not tried:** any other wallet, real phones, Firefox, screen readers.

## What it doesn't do

- **Test networks only:** Preview and Preprod, Midnight's test networks. A wallet on mainnet gets a plain sentence, and nothing connects.
- **It doesn't build or send transactions.** Your page does. This hands it a connected wallet, says if it's a bad moment to send, and puts what went wrong in plain words.
- **Midnight Passport** isn't in this version. We're looking at it.

## For the builder

| Folder or file | For |
|---|---|
| `SKILL.md` | The agent: when to use it, the steps, the safety rules |
| `door/` | What goes on your page: five small modules and one stylesheet |
| `example/` | The demo, a page that sends, and the pretend wallets |
| `references/` | Wiring it in, every line it can say, what the wallets do, what each network needs, the checklist |
| `scripts/` | The tests, the example server, and a small router if you run one Cloudflare Worker per network |
| `built-against.json` | What it was last measured on |

```sh
node scripts/self-test.mjs            # self-test: 128 ok, 0 failed (15 seconds)
node scripts/mutants.mjs --check      # mutants: all 176 match the code (a second)
node scripts/mutants.mjs              # mutants: 176 of 176 caught (about 3 minutes)
```

A mutant is a copy with one safety rule switched off: the self-test has to notice. `scripts/page-check.mjs` and `scripts/first-look.mjs` do the same job in a headless browser you already have.

**Status:** in development. Version 0.5.0. See the table in the [halfhand-skills README](https://github.com/Beo-Halfhand/halfhand-skills#skills).

1AM and Lace are their makers' products. This skill is not connected to either.
