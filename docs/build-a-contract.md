# Build a private contract on Midnight

This page follows one contract from an idea to a test network. It's a food drive called Pantry can drive. Four drop-off points each count their cans. The public should learn one thing: did they reach 500 together, yes or no. How many cans each point collected stays hidden.

Start with step 1. It takes about ten minutes, and you need no wallet and no Midnight tools for it.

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

You get a `LEAK`: anyone can work out every single amount, by subtracting one total from the next. Each finding comes with a way to fix it.

**What it doesn't tell you:** whether a contract does what its description says. It only read the description. There can also be leaks it doesn't know.

## 2. Check your own idea

Write your idea in the same kind of file, or let your AI ask you the questions:

```text
Use the ground-fault skill in this folder. Ask me about my contract idea, one question at a time, write my-design.json, and run the check. Explain each finding in plain words.
```

There are more designs to copy in [`skills/ground-fault/examples`](../skills/ground-fault/examples/), and [every setting is explained](../skills/ground-fault/references/settings.md).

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

The tests take less than a minute, and the last lines should say `pass 77` and `fail 0`. They play members who cheat, an auditor who lies and people who come too late, all on your own computer.

Read [`example/goal.compact`](../skills/sealed-count-proof/scripts/kit/example/goal.compact) next. To write your own contract, change a copy of it, or start from [Midnight's own guide](https://docs.midnight.network/getting-started/hello-world).

Does your contract hold people's money? Use [capped-cage](../skills/capped-cage/) too. It has six rules about who can take or block the money, and tests that attack it.

**What it doesn't tell you:** whether the counts are true. The contract proves a sum of what people typed in. It can't see the cans. The named auditor does see all four counts.

## 4. Find out what's still missing

[breaker-box](../skills/breaker-box/) is the guide for this step. It asks five questions about your contract, picks the checks it needs, and keeps the results on one sheet. Go back to the `halfhand-skills` folder, start your AI there and say:

```text
Use the breaker-box skill on skills/breaker-box/examples/pantry. Are we ready to deploy?
```

The answer should be **Not ready**. There's a mistake planted in the can drive's files, and breaker-box should find it. After that, ask the same about your own folder.

breaker-box is still in development.

**What it doesn't tell you:** that a contract is safe. "Ready" means that no check on the sheet is failed, missing or out of date, for these files and one test network. For real money the answer is always "not ready".

## 5. Get a wallet that can pay

Every transaction on Midnight costs a fee in DUST, also on a test network, where it costs no real money. [dust-wallet](../skills/dust-wallet/) sets up a wallet for that. Say to your AI:

```text
Use the dust-wallet skill. Set up a new wallet on Preview, and stop when I have to go to the faucet.
```

The faucet is a web page that gives out test coins, and it wants a person. The first sync took 12 to 15 minutes when we measured it in December 2026. You get a wallet that has paid for one small transaction of its own.

**What it doesn't tell you:** what your contract's calls will cost. We haven't paid for a contract call with this wallet yet.

## 6. Put it on a test network

Nothing in this repo deploys a contract for you. Midnight has a tool for that, [mnkit](https://www.npmjs.com/package/mnkit). Your compiled contract goes in, and it writes the deploy script. For the can drive, in the folder that holds `halfhand-skills`:

```sh
npx mnkit init pantry --witnesses
cp halfhand-skills/skills/sealed-count-proof/scripts/kit/example/goal.compact pantry/contract/pantry.compact
cd pantry
npm run compile:fast
npx mnkit derive
npm run typecheck
```

That much we have run ourselves. mnkit then leaves you places marked `TODO`: the keys, the goal, the most one point can enter, the time limits, and the code that hands each person's secret to the contract. `npm run test:sim` fails until those are filled in, because the contract refuses a goal of zero.

The rest is in the `README.md` that mnkit put in your folder. In short: Docker runs a proof server on your computer, `npm run validate` tries everything on a private practice chain, and `npx mnkit deploy --network preview` sends it to the public test network.

Two things to settle first:

- mnkit reads the wallet's secret from a file called `.env.preview`. Fill that in yourself, use a wallet that only ever holds test coins, and don't show the file to an AI.
- Whoever deploys gets a key that can change the contract later. mnkit keeps it in the `.mnkit` folder. Decide who holds it, and tell the people who use the contract. [Midnight's page about that key](https://docs.midnight.network/guides/deploy-and-operate#contract-updatability-and-the-maintenance-authority).

You get an address on Preview, and a file in `deployments/` that says what was sent.

**What it doesn't tell you:** whether the contract at that address is the one you tested. Compile, test and deploy from the same file, and write down its fingerprint (`git hash-object contract/pantry.compact`). We haven't deployed the can drive with mnkit. Its contract has run one round on Preview, sent by our own scripts.

## 7. Let people use it

[midnight-wallet-door](../skills/midnight-wallet-door/) puts a Connect wallet button on a web page. Try it with a pretend wallet, in the `halfhand-skills` folder:

```sh
node skills/midnight-wallet-door/scripts/serve-example.mjs
```

Open the address it prints and add `?pretend` to the end.

Before your code goes public, run [prepublish-leak-check](../skills/prepublish-leak-check/) on the folder. It looks for keys, names and private details in the files and in the git history.

**What it doesn't tell you:** that nothing private is left. It finds the patterns it knows, plus the words you give it.

## Bigger examples to take apart

- [Meter](https://github.com/Beo-Halfhand/midnight-meter) is the can drive's idea with eight people, who can add and take out during a round.
- [Inspector](https://github.com/Beo-Halfhand/midnight-inspector) holds money until a named person says the work is done. Somebody can object, and a reviewer then has the last word.
- [Sworn Escrow](https://github.com/Beo-Halfhand/sworn-escrow) is an older one: a pot whose keys nobody holds, paid out on a judge's word.

All three have run on a test network. None of them has had an independent audit, and none is ready for real money. Each README starts with what can go wrong.

Stuck, or did a step do something else than this page says? [Tell us](https://github.com/Beo-Halfhand/halfhand-skills/issues). For an agent in Midnight City there's [another page](run-an-agent.md).
