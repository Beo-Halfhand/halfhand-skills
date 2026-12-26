# Build a private contract on Midnight

This page follows one contract from an idea to a test network. It's a food drive called Pantry can drive. Four drop-off points each count their cans. The public should learn one thing: did they reach 500 together, yes or no. How many cans each point collected stays hidden.

Start with step 1. It takes about ten minutes, and you need no wallet and no Midnight tools for it. New to Midnight itself? [Its docs](https://docs.midnight.network) explain the network and Compact, the language its contracts are written in. This page is about the checks around a contract.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="img/build-a-contract-dark.svg">
  <img src="img/build-a-contract-light.svg" width="400" alt="Seven steps in a line. 1: see a leak, with ground-fault. 2: check your own design, with ground-fault. 3: test the contract, with the sealed-count-proof kit. 4: find out what is missing, with breaker-box, which picks the checks and sends you back to fix things. 5: a wallet for fees, with dust-wallet. 6: put it on a test network, with Midnight's mnkit. 7: show it to people, with midnight-wallet-door and prepublish-leak-check.">
</picture>

**Have an AI do it with you.** Paste this into your own agent:

```text
Read https://raw.githubusercontent.com/Beo-Halfhand/halfhand-skills/main/docs/build-a-contract.md and help me take my contract through it. Ask me which step I'm at, then read the SKILL.md of the skill for that step and follow it.
```

## 1. See a leak, in ten minutes

You need [Node](https://nodejs.org) 20 or newer, and git.

```sh
git clone https://github.com/Beo-Halfhand/halfhand-skills
cd halfhand-skills
node skills/ground-fault/scripts/ground-fault.mjs skills/breaker-box/examples/pantry/design.json
```

[ground-fault](../skills/ground-fault/) reads a description of a contract and works out what a stranger could learn from the chain. For the can drive it ends with `Result: 2 findings not accepted.` Both are about rare cases. One of them: only three points took part, yours collected nothing, and the answer was yes. Then you know that the other two brought 250 each, because 250 is the most a point can enter.

Now break it on purpose. Make a copy:

```sh
cp skills/breaker-box/examples/pantry/design.json my-design.json
```

Open `my-design.json` in any editor and find this line:

```json
    { "fact": "at_least_goal", "when": "once", "goal_set": "before", "asks": 1, "value": 500 }
```

Put this in its place. It shows the running total after every drop-off, which sounds harmless:

```json
    { "fact": "total", "when": "every_change" }
```

```sh
node skills/ground-fault/scripts/ground-fault.mjs my-design.json
```

You get one finding now, and it's a worse one, a `LEAK`: anyone can work out every single amount, by subtracting one total from the next. Each finding comes with a way to fix it.

**What it doesn't tell you:** whether a contract does what its description says. It only read the description. There can also be leaks it doesn't know.

## 2. Check your own idea

Write your idea in the same kind of file, or let your AI ask you the questions:

```text
Use the ground-fault skill in this folder. Ask me about my contract idea, one question at a time, write my-design.json, and run the check. Explain each finding in plain words.
```

There are more designs to copy in [`skills/ground-fault/examples`](../skills/ground-fault/examples/), and [every setting is explained](../skills/ground-fault/references/settings.md). A yes or no vote is an amount of 1 or 0, so `max` is 1.

You get a list of findings. Change the design, or accept a finding and write down why. A result with no findings means that the leaks it knows aren't in your description.

**What it doesn't tell you:** whether an accepted leak is fine for the people it's about. It stays a leak.

## 3. Test a contract

You need Node 22 or newer and [Midnight's Compact tool](https://docs.midnight.network/getting-started/installation), with the compiler version this kit uses:

```sh
compact update 0.37.0 --no-set-default
```

The can drive's contract exists already. It's called `goal`, and it comes with [sealed-count-proof](../skills/sealed-count-proof/). In the `halfhand-skills` folder:

```sh
cp -R skills/sealed-count-proof/scripts/kit ../pantry-tests
cd ../pantry-tests
npm ci --ignore-scripts
npm run compile:example
npm test
```

The tests take less than a minute, and near the end you should see `pass 77` and `fail 0`. They play members who cheat, an auditor who lies and people who come too late, all on your own computer.

Read [`example/goal.compact`](../skills/sealed-count-proof/scripts/kit/example/goal.compact) next. It has room for exactly four people, written out one by one. [Its guide](../skills/sealed-count-proof/references/goal.md) says what each rule is for and what changes with more members. To write your own contract, change a copy of it, or start from [Midnight's first contract](https://docs.midnight.network/getting-started/hello-world).

Does your contract hold people's money? Use [capped-cage](../skills/capped-cage/) too. It has six rules about who can take or block the money, and tests that attack it.

**What it doesn't tell you:** whether the counts are true. The contract proves a sum of what people typed in. It can't see the cans. The named auditor does see all four counts.

## 4. Find out what's still missing

[breaker-box](../skills/breaker-box/) is the guide for this step. It asks five questions about your contract, picks the checks it needs, and keeps the results on one sheet. Go back to the `halfhand-skills` folder, start your AI there and say:

```text
Use the breaker-box skill on skills/breaker-box/examples/pantry. It's a made-up example, so take the answers from its README. Skip the long sweep and say so. Are we ready to deploy?
```

The answer should be **Not ready**. There's a mistake planted in the can drive's files, and breaker-box should find it. After that, ask the same about the folder with your own contract, and don't skip the sweep there: it makes small mistakes in your contract on purpose and looks if your tests notice. It can take the better part of an hour.

breaker-box is still in development.

**What it doesn't tell you:** that a contract is safe. "Ready" means that no check on the sheet is failed, missing or out of date, for these files and one test network. For real money the answer is always "not ready".

## 5. Get a wallet that can pay

Every transaction on Midnight costs a fee in DUST. On a test network that costs no real money, but the wallet still needs some. [dust-wallet](../skills/dust-wallet/) sets one up on Preview, one of Midnight's public test networks. Say to your AI:

```text
Use the dust-wallet skill. Set up a new wallet on Preview, and stop when I have to go to the faucet.
```

The faucet is a web page that gives out test coins, and it wants a person. Make a backup of the wallet's secret first, as the skill shows. When the coins are on their way, say:

```text
The faucet is done. Go on with the dust-wallet skill until the fee test has paid.
```

Count on half an hour. The first sync alone took 12 to 15 minutes when we measured it in December 2026. You get a wallet that has paid for one small transaction of its own.

**What it doesn't tell you:** what your contract's calls will cost. We haven't paid for a contract call with this wallet yet.

## 6. Put it on a test network

Nothing in this repo deploys a contract for you. Midnight has a tool for that, [mnkit](https://www.npmjs.com/package/mnkit). For the can drive, in the folder that holds `halfhand-skills`:

```sh
npx mnkit init pantry --witnesses
cp halfhand-skills/skills/sealed-count-proof/scripts/kit/example/goal.compact pantry/contract/pantry.compact
cd pantry
npm run compile:fast
npx mnkit derive
npm run typecheck
```

`npm` may warn about vulnerabilities in the packages it installs. Don't run `npm audit fix --force`: it changes versions that have to fit together.

**This is as far as we have tried it with mnkit.** You get a project with your contract wired in, and places marked `TODO` that are yours to fill:

- In `contract/deploy-args.ts`, the numbers and the people. The contract doesn't take a person's key. It takes a code made from it, by `keyId` in the contract, so each person makes a key, keeps it, and sends you only the code.
- In `contract/witnesses.ts`, how each person's own program hands their secret to the contract.
- `npm run test:sim` fails until then, because the contract refuses the made-up values mnkit puts in.

After that, follow the `README.md` in your new folder. Docker runs a proof server on your computer, which turns a private answer into a proof. `npm run validate` tries everything on a practice chain of your own. Then this sends it to Preview:

```sh
npx mnkit deploy --network preview
```

Settle three things before you do:

- **The wallet.** mnkit reads the wallet's secret from a file named `.env.preview`, on a line that starts with `MIDNIGHT_PREVIEW_SEED=`. Our own rule for dust-wallet is never to copy a secret, and here there's no way around it. So make a second wallet only for deploying, with nothing but test coins in it. Fill in the file yourself, and don't show it to an AI. Both tools make the same wallet from a secret, but we haven't used them together.
- **The password.** The same file needs a password, `MIDNIGHT_PRIVATE_STATE_PASSWORD`. It locks what mnkit keeps in the `.mnkit` folder, and that includes the next thing. Back up both.
- **The upgrade key.** Whoever deploys gets a key that can change the contract later. Decide who holds it, and tell the people who use the contract. [Midnight's page about that key](https://docs.midnight.network/guides/deploy-and-operate#contract-updatability-and-the-maintenance-authority).

You get an address on Preview, and a file in `deployments/` that says what was sent. The contract then waits. Somebody still has to start the round, each point has to seal its count, and the auditor has to prove the answer.

**What it doesn't tell you:** whether the contract at that address is the one you tested. Compile, test and deploy from the same file, and write down its fingerprint, a short code that changes when the file does (`git hash-object contract/pantry.compact`). An earlier version of the can drive's contract ran one round on Preview in November 2026, sent by our own scripts. This version has only run in tests.

## 7. Let people use it

People need a page with a button for each thing they can do. In your mnkit folder, `npx mnkit add ui` makes a first one from your contract. We haven't tried that one.

If you have a page of your own, [midnight-wallet-door](../skills/midnight-wallet-door/) adds a Connect wallet button to it. Look at the demo, which has a pretend wallet and isn't connected to the can drive. In the `halfhand-skills` folder:

```sh
node skills/midnight-wallet-door/scripts/serve-example.mjs
```

Open the first address it prints. Ctrl+C ends it.

Before your code goes public, say to your AI:

```text
Use the prepublish-leak-check skill on this folder. I want to make it public.
```

[prepublish-leak-check](../skills/prepublish-leak-check/) looks for keys, names and private details in the files and in the git history. It asks you for the words only you know, like your real name or a client's.

**What it doesn't tell you:** that nothing private is left. It finds the patterns it knows, plus the words you give it.

## Bigger examples to take apart

- [Meter](https://github.com/Beo-Halfhand/midnight-meter) is the can drive's idea with eight people, who can add and take out during a round.
- [Inspector](https://github.com/Beo-Halfhand/midnight-inspector) holds money until a named person says the work is done. Somebody can object, and a reviewer then has the last word.
- [Sworn Escrow](https://github.com/Beo-Halfhand/sworn-escrow) is an older one: a pot whose keys nobody holds, paid out on a judge's word.

All three have run on a test network. None of them has had an independent audit, and none is ready for real money. Each README starts with what can go wrong.

Stuck, or did a step do something else than this page says? [Tell us](https://github.com/Beo-Halfhand/halfhand-skills/issues). For an agent in Midnight City there's [another page](run-an-agent.md).
