# Build a private contract on Midnight

This page follows one contract from an idea to a test network. It's a food drive called Pantry can drive. Four drop-off points each count their cans. The public should learn one thing: did they reach 500 together, yes or no. How many cans each point collected stays hidden. Everybody can see which points took part, and when.

Start with step 1. It takes about ten minutes, and you need no wallet and no Midnight tools for it. New to Midnight itself? [Its docs](https://docs.midnight.network) explain the network and Compact, the language its contracts are written in. This page is about the checks around a contract.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="img/build-a-contract-dark.svg">
  <img src="img/build-a-contract-light.svg" width="400" alt="Seven steps in a line. 1: see a leak, with ground-fault. 2: check your own design, with ground-fault. 3: test the contract, with the sealed-count-proof kit. 4: find out what is missing, with breaker-box, which picks the checks and sends you back to fix things. 5: a wallet for fees, with dust-wallet. 6: put it on a test network, with Midnight's mnkit. 7: show it to people, with midnight-wallet-door and prepublish-leak-check.">
</picture>

**Have an AI do it with you.** Paste this into your own agent:

```text
Read https://raw.githubusercontent.com/Beo-Halfhand/halfhand-skills/main/docs/build-a-contract.md and help me take my contract through it. Ask me which step I'm at, then read the SKILL.md of the skill for that step and follow it. Never open or print a wallet's secret, a key file or a .env file.
```

## 1. See a leak, in ten minutes

You need [Node](https://nodejs.org) 20 or newer, and git.

```sh
git clone https://github.com/Beo-Halfhand/halfhand-skills
cd halfhand-skills
node skills/ground-fault/scripts/ground-fault.mjs skills/breaker-box/examples/pantry/design.json
```

[ground-fault](../skills/ground-fault/) reads a description of a contract and works out what a stranger could learn from the chain. For the can drive it ends with `Result: 2 findings not accepted.` One is a rare case: only three points took part, yours collected nothing, and the answer was yes. Then you know that the other two brought 250 each, because 250 is the most a point can enter. The other needs one point to bring 499 cans. That can't happen here, because each point enters one number, but the check doesn't know that. So you have to think about every finding yourself.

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

One thing first: with the contracts on this page, somebody you name sees every single amount. That's the auditor, who proves the answer to everybody else. If your idea says "nobody may see them", the check answers `GF-D01`: it can't be built this way.

From here on, some steps are for your AI. It has to be one that can read files and run commands on your computer. Give it the skills once: [Install](../README.md#install) has the two lines for Claude Code. With any other AI, start it in the `halfhand-skills` folder and say "read `skills/ground-fault/SKILL.md` and follow it", with the name of the skill you need.

Now write your idea in the same kind of file, or let your AI ask you the questions:

```text
Use the ground-fault skill in this folder. Ask me about my contract idea, one question at a time, write it to my-idea.json, and run the check. Explain each finding in plain words.
```

There are more designs to copy in [`skills/ground-fault/examples`](../skills/ground-fault/examples/), and [every setting is explained](../skills/ground-fault/references/settings.md). A yes or no vote is an amount of 1 or 0, so `max` is 1. For something that happens once, like this can drive, copy its design and change the numbers.

You get a list of findings. Change the design, or accept a finding and write down why. A result with no findings means that the leaks it knows aren't in your description.

**What it doesn't tell you:** whether an accepted leak is fine for the people it's about. It stays a leak.

## 3. Test a contract

**You have a contract already?** Run its own tests, then ask your AI to use the breaker-box skill on its folder ([step 4](#4-find-out-whats-still-missing), without the example). That guide says what to do when there are no tests, or when they need another compiler than the one below. Come back here if you want to see a set of tests that attack a contract.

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

Read [`example/goal.compact`](../skills/sealed-count-proof/scripts/kit/example/goal.compact) next. It has room for exactly four people, written out one by one, and the goal has to be higher than the most one person can enter, and at most three times that. If your idea fits, you can use `goal` as it is: only the numbers in step 6 change. [Its guide](../skills/sealed-count-proof/references/goal.md) says what each rule is for and what changes with more members. If it doesn't fit, change a copy, which is a day's work and not an edit, or start from [Midnight's first contract](https://docs.midnight.network/getting-started/hello-world).

Does your contract hold people's money? Use [capped-cage](../skills/capped-cage/) too. It has six rules about who can take or block the money, and tests that attack it.

**What it doesn't tell you:** whether the counts are true. The contract proves a sum of what people typed in. It can't see the cans. The named auditor does see all four counts.

## 4. Find out what's still missing

[breaker-box](../skills/breaker-box/) is the guide for this step. It asks five questions about your contract, picks the checks it needs, and keeps the results on one sheet. Go back to the `halfhand-skills` folder, start your AI there and say:

```text
Use the breaker-box skill on skills/breaker-box/examples/pantry. It's a made-up example, so take the answers from its README. Skip the long sweep and say so. Are we ready to deploy?
```

The answer should be **Not ready**. There's a mistake planted in the can drive's files, and breaker-box should find it. It will list other things that are open too, because this example was never made ready. After that, ask the same about the folder with your own contract, and don't skip the sweep there: it makes small mistakes in your contract on purpose and looks if your tests notice. It can take the better part of an hour.

breaker-box is still in development.

**What it doesn't tell you:** that a contract is safe. "Ready" means that no check on the sheet is failed, missing or out of date, for these files and one test network. For real money the answer is always "not ready".

## 5. Get a wallet that can pay

Every transaction on Midnight costs a fee in DUST. A wallet makes DUST from NIGHT. On a test network that's tNIGHT, and a web page called the faucet hands it out. [dust-wallet](../skills/dust-wallet/) sets one up on Preview, one of Midnight's public test networks. Say to your AI:

```text
Use the dust-wallet skill. Set up a new wallet on Preview that I'll only use to deploy one contract. Stop when I have to go to the faucet.
```

The faucet wants a person. Before you go there, make a backup of the wallet's secret, as the skill shows. It's a file in a hidden folder named `.dust-wallet`, in the folder where your AI set the wallet up. When the tNIGHT is on its way, say:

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

`npm` may warn about vulnerabilities or install scripts in the packages it installs. Don't run `npm audit fix --force`: it changes versions that have to fit together.

You get a project with your contract wired in, and places marked `TODO`. Now fill in the people. The contract doesn't take a person's key. It takes a code made from the key, so everybody keeps their own key and sends you only the code. Each person runs this line on their own computer, in their own copy of this folder. It makes both. It prints the code, and puts the key in a file named `my-key.hex`, one folder up:

```sh
node -e "import('./contract/managed/pantry/contract/index.js').then(({ pureCircuits }) => { const key = require('crypto').randomBytes(32); require('fs').writeFileSync('../my-key.hex', key.toString('hex'), { mode: 0o600, flag: 'wx' }); console.log(Buffer.from(pureCircuits.keyId(key)).toString('hex')); })"
```

You need six codes, all different: the organiser's, the auditor's and one for each of the four points. To try it alone, give `my-key.hex` another name each time and run the line again. It never writes over a key that's there, and stops with `EEXIST`. Back up each key file, and show it to nobody, an AI included. The names are fixed when the contract is deployed, so a lost key can't be replaced: without the organiser's the round never starts, and without the auditor's there's no answer. Then look for the `TODO` lines in these three files, and put the same values in each: `contract/deploy-args.ts`, `src/test/pantry.sim.test.ts` and `src/test/pantry.test.ts`. Take the word `TODO` out of each line you've filled in, because mnkit won't deploy to a test network while it's there.

| `TODO` | Put there |
|---|---|
| `organiserId`, `auditorId`, and four times in `members` | `new Uint8Array(Buffer.from('the code', 'hex'))` |
| `target`, the goal | `500n` |
| `cap`, the most one point can enter | `250n` |
| `sealing`, seconds to hand in a count | `86400n`, one day |
| `proving`, seconds for the auditor after that | `86400n` |
| `slack`, how far clocks may differ, 30 to 300 seconds | `120n` |

```sh
npm run test:sim
```

It should say `2 passed | 9 todo`. That tests only that the contract starts with your numbers. The nine are the calls nobody has written a test for here; step 3 tested them for the example. With the zeros mnkit puts in, it fails, because the contract refuses them.

**This is as far as we have tried it with mnkit.** For the rest you need Docker, and the `README.md` in your new folder. `npm run validate` sets up a practice chain of your own and deploys there first. `npm run proof:up` starts a proof server on your computer, which turns a private answer into a proof. Then this sends the contract to Preview:

```sh
npx mnkit deploy --network preview
```

Settle three things before you do:

- **The wallet.** mnkit reads the wallet's secret from a file named `.env.preview`, on a line that starts with `MIDNIGHT_PREVIEW_SEED=`. Our own rule for dust-wallet is never to copy that secret, and here there's no way around it. That's why the wallet from step 5 is only for this. Copy it yourself, and don't show the file to an AI. Both tools make the same wallet from a secret, but we haven't used them together.
- **The password.** The same file needs a line with `MIDNIGHT_PRIVATE_STATE_PASSWORD`: 16 characters or more, with at least three of capitals, small letters, digits and signs, and nothing like `aaaa` or `1234` in it. It locks what mnkit keeps in the `.mnkit` folder, and that includes the next thing. Back up both.
- **The upgrade key.** Whoever deploys gets a key that can change the contract later. Decide who holds it, and tell the people who use the contract. [Midnight's page about that key](https://docs.midnight.network/guides/deploy-and-operate#contract-updatability-and-the-maintenance-authority).

You get an address on Preview, and a file in `deployments/` that says what was sent. The contract then waits. Somebody still has to start the round, each point has to hand in its count, and the auditor has to prove the answer. Each point also has to give the auditor its count and the random number that sealed it, in private and outside the contract. If one doesn't, the round can end without an answer.

**That last part you write yourself.** Each person needs a small program or a page on their own computer that holds their key and sends their call. `contract/witnesses.ts` is where it gives the key to the contract. The last lines of `src/test/pantry.test.ts` show what a call looks like. Nothing in this repo does this part for you yet.

**What it doesn't tell you:** whether the contract at that address is the one you tested. Compile, test and deploy from the same file, and write down its fingerprint, a short code that changes when the file does (`git hash-object contract/pantry.compact`). That only identifies your file. [How to compare it with the chain](../skills/sealed-count-proof/references/goal.md#the-deployment-is-not-proven). An earlier version of the can drive's contract ran one round on Preview in November 2026, sent by our own scripts. This version has only run in tests.

## 7. Let people use it

People need a page with a button for each thing they can do. In your mnkit folder, `npm run compile` and then `npx mnkit add ui` make a first one from your contract. We haven't tried that one.

If you have a page of your own, [midnight-wallet-door](../skills/midnight-wallet-door/) adds a Connect wallet button to it. Look at the demo, which has a pretend wallet and isn't connected to the can drive. In the `halfhand-skills` folder:

```sh
node skills/midnight-wallet-door/scripts/serve-example.mjs
```

Open the first address it prints. Ctrl+C ends it.

Before your code goes public, say to your AI:

```text
Use the prepublish-leak-check skill on this folder. I want to make it public.
```

It needs [gitleaks](https://github.com/gitleaks/gitleaks), and the skill shows how to get it. [prepublish-leak-check](../skills/prepublish-leak-check/) looks for keys, names and private details in the files and in the git history. It asks you for the words only you know, like your real name or a client's. In an mnkit folder it reports dozens of lines. Most are fingerprints of files, in `mnkit.json` and `contract-manifest.json`, and the six codes from step 6 are in there too, which are public anyway. mnkit's own practice values can show up as `secret assignment`. Look at each line all the same.

**What it doesn't tell you:** that nothing private is left. It finds the patterns it knows, plus the words you give it.

## A bigger example to take apart

[Sworn Escrow](https://github.com/Beo-Halfhand/sworn-escrow) is a shared pot, paid out on a judge's word. It's an older one. Each pot had an upgrade key that we can't show was destroyed. All its pots are finished and empty.

It has run on a test network. It hasn't had an independent audit, and it isn't ready for real money. Its README starts with what can go wrong.

Stuck, or did a step do something else than this page says? [Tell us](https://github.com/Beo-Halfhand/halfhand-skills/issues). For an agent in Midnight City there's [another page](run-an-agent.md).
