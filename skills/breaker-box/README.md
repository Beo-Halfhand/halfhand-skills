# breaker-box

**For anyone putting a contract on Midnight that keeps something hidden: which checks it needs, in what order, and what is still stopping you.**

It's a guide your AI assistant follows. There is no program in it. You answer five questions, it picks the tools, and one sheet (`PANEL.md`) holds every result next to the exact file it belongs to.

| If your contract | Tool | In a house, it's |
|---|---|---|
| hides an amount, a choice, or who did it | [ground-fault](../ground-fault/) reads the design and says what an outsider could work out | the outlet that trips when current leaks |
| proves a count or a goal | [sealed-count-proof](../sealed-count-proof/): an example contract and its tests, to start from | a breaker with a counter |
| holds people's money | [capped-cage](../capped-cage/): attack tests, and six rules about who can take or block it | the breaker |
| depends on something outside the chain | no tool yet: four questions a person answers | the inspector |
| goes public | [prepublish-leak-check](../prepublish-leak-check/) looks for keys, names and private details | |

Beside the panel: [dust-wallet](../dust-wallet/) pays the fees (the generator), and [nightgate-anchor](../nightgate-anchor/) ties a record to the chain (the ground rod).

Whatever the answers, three checks are always there: does the contract match its design, also when a caller cheats, are the numbers the same everywhere, and do its tests pass.

**Every tool works by itself.** If you want one check, use that one and skip this folder.

## Try it (5 minutes, needs Node 20 or newer; your own contract needs Node 22 and the Compact compiler)

Give your AI this folder with the four tools and [dust-wallet](../dust-wallet/) next to it, and say:

> Use breaker-box on examples/pantry. Are we ready to deploy?

The pantry has one mistake planted in it, and its tests haven't been run. The answer should be **Not ready**, with both, plus the answers it needs you to confirm.

**What it looks like on a real contract:** [two runs on one of ours](examples/real-run.md), the second with five mistakes planted in it. The guide led to all five.

## What "ready" means

> No check this job needs is tripped, not run or out of date, for these files and this one test network. Anything skipped is listed with it.

It does **not** mean:

- **safe.** This isn't a security audit.
- **private.** The tools find the leaks they know. There can be others.
- **that the contract does what you described.** A person or an AI read the two side by side. No program proved it.
- **that what people type in is true.** A contract can prove that four sealed counts reach 500. It can't see the cans.
- **that the contract on the chain is the one you checked.** Nothing here looks at it after you deploy.
- **ready for real money.** For mainnet the answer is always "not ready".

## What you can still change, and when

| When | What |
|---|---|
| **Before you deploy** | everything; then run the checks again |
| **After, never** (unless somebody holds the upgrade key) | what was fixed at the start. In Sealed Count's `goal`: the goal, the cap, the members, the time windows. In Capped Cage's `match`: the two places the money can go. A new number means a new contract at a new address |
| **After, if a button was built in** | what that button does. In Capped Cage's `allowance` the owner can stop a permit and give a new one with another cap |

**The upgrade key.** Midnight.js's `deployContract` gives one key the power to replace parts of the contract later. You can choose which key. Having nobody hold it takes a step of its own ([Midnight's page on it](https://docs.midnight.network/guides/deploy-and-operate#contract-updatability-and-the-maintenance-authority)). If somebody deployed it for you, they hold that key. The sheet names who has it.

## If your AI works with it

- **How it works:** `SKILL.md`, six steps. The one idea: a result belongs to the file it was made from, so the sheet keeps a fingerprint of that file.
- **What your answers change:** each "yes" adds a check, except the second, which only picks the test kit. When in doubt, answer yes.
- **Better from worse:** a good sheet has fewer rows that rest on somebody's word, not more green ones. An honest NOT RUN beats a PASS nobody can show.
- **Never loosen these to get a pass:** a check that couldn't run is not a pass, an older result is not a pass, nobody accepts a finding for the owner, and mainnet is never "ready".
- **Where to work next:** step B is done by reading. A tool that compares a contract with its design would take the most off somebody's word.

## Files

| File | For |
|---|---|
| `SKILL.md` | The agent: the questions, the checks, what counts as a pass, what to say |
| `examples/PANEL.md` | The empty sheet to copy |
| `examples/pantry/` | A can drive: four drop-offs, one goal, one mistake |
| `examples/two-answers/` | One rule written three times, twice with a hole. The real circuit accepts a call where the caller's program lied at one of two questions. Twelve tests |
| `examples/real-run.md` | Two runs on a real contract: what they found, and what that doesn't show |
| `built-against.json` | What it was last tried on |

**Status:** in development. See the table in the [halfhand-skills README](https://github.com/Beo-Halfhand/halfhand-skills#skills).

Try it, and tell us what broke: [open an issue on GitHub](https://github.com/Beo-Halfhand/halfhand-skills/issues/new?template=tried-a-skill.yml).
