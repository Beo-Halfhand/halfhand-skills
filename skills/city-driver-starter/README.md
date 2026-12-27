# city-driver-starter

A first driver for **your own** Midnight City agent. It runs on your computer, on top of the City's own direct-control skill, and is built to keep the agent fed, selling and working while you are away. Every decision is plain code you can read; a model, if you add one, only writes journal lines. What has really run on a live agent, and for how long, is under **Status** at the bottom.

## Buttons it adds

| Command | What it does |
|---|---|
| `node driver.mjs setup` | Settings by numbered menu: your agent, its job or a schedule, what never to sell, food. Writes `driver.json` and keeps the old one in `backups/` |
| `node driver.mjs jobs` | Change the job, a schedule block or the sell line by menu |
| `node driver.mjs update --check` | Says whether the City's skill or this starter has a newer version. Changes nothing |
| `node driver.mjs update` | Installs the newer one after checking the download. Your settings, logs and the City skill's `.env` stay. No `unzip` needed on Windows |
| `node driver.mjs update --undo` | Puts back the starter files the last update replaced |
| `node driver.mjs status` | What it is doing now, the last action, and the last problem with what to do |
| `node driver.mjs --config driver.json --dry-run --once` | Reads your agent once and logs what it would do. Sends nothing |
| `node pause.mjs <folder> 30` | Hands the agent back for 30 minutes |

## Change the plan in one line (new in 0.6.0)

Run these in the driver's folder. Each one checks what you typed, keeps your old settings in `backups/`, and ends with one line: `done: ...` or `not done: ...` with what to type. A running driver reads the new settings at its next tick.

| Command | What it does |
|---|---|
| `node driver.mjs schedule farming 40 hacking 20` | A plan that loops: farm 40 minutes, hack 20 minutes, then farm again. It picks the best open place for each skill and prints which one (it takes about 10 seconds when the driver has not run here yet). `work` is the agent's own profession |
| `node driver.mjs schedule mining` | One job, all the time |
| `node driver.mjs block hacking 30` | That block now lasts 30 minutes. Use the block's name or its number in the plan (`block 2 30`) |
| `node driver.mjs blocks 20 40` | The minutes of every block, in order. Give one number for each block |
| `node driver.mjs block add fishing 30` | A new block at the end of the plan, named after the skill. `block add lunch fishing 30` gives it your own name. Needs a plan with blocks: with one job all the time it says to use `schedule` |
| `node driver.mjs block off fishing` | Takes that block out, by name or number. The only block left can't be taken out: use `schedule` for a new plan |
| `node driver.mjs keep 20 fish` | Never sells below 20 fish (`"keepAtLeast": {"fish": 20}`). A name of two words is fine: `keep 20 copper ore`. There is no word for "everything": type one line for each item (`prices` lists them) |
| `node driver.mjs keep all copper_ore` | Never sells that item (`"keep": ["copper_ore"]`). For one item, the last `keep` command wins: `keep 20 fish` after `keep all fish` means 20 |
| `node driver.mjs keep off fish` | Ends both kinds of keep for that item. Refused when nothing is kept for it |
| `node driver.mjs sell 200` | Sells **all** of an item once the agent has more than 200 of it (2 to 1000000). Right after a sale the line is half (100) for 3 ticks. A food reserve you set (`keepFood`) stays |
| `node driver.mjs sell full` | Sells only when the bag is full |
| `node driver.mjs sell never` | Sells nothing (`"sell": "never"`) |
| `node driver.mjs block add craft saw_planks 20` | A block that makes something: 20 minutes of the recipe `saw_planks` in every round of the plan. What the recipe needs is never sold. A recipe's name is the City's id; `craft` with nothing after it lists the ones the agent can make now |
| `node driver.mjs spend` | What the driver may spend, and what it spent today |
| `node driver.mjs spend floor 100` | No tool, craft or quest may take the crystal below 100 (0 to 1000000000). 100 when you set nothing |
| `node driver.mjs spend day 50` | At most 50 crystal a day, for everything together, meals too. `spend day off` ends that limit. A day starts at 00:00 UTC |
| `node driver.mjs spend food 10` | At most 10 pieces of food a day (0 to 1000) |
| `node driver.mjs spend meal 200` | One meal never costs more than 200 crystal (0 to 1000000000). 200 when you set nothing |
| `node driver.mjs tools` | The tools the shops sell that fit the plan, with the price, and what the agent carries |
| `node driver.mjs tools on iron_pickaxe` | Buys that tool when the agent has none: **at once** if it has none now, and again after it breaks. It buys nothing while the agent carries that tool or a better one. At most one tool a day. One highest price counts for every tool on your list: the price, when you named it, of the dearest one. Taking one tool off does not lower it; `node driver.mjs tools off` (all of them) clears it. `tools off iron_pickaxe` ends it, `tools off` ends it for all |
| `node driver.mjs quests` | The quests the agent can hand in now, and what each one uses up |
| `node driver.mjs quests auto` | Hands in ready quests by itself, but never one that costs crystal or takes what you keep. `quests ask` (the start setting): only when you say so |
| `node driver.mjs run-hours 8` | How long one run lasts (0.5 to 720). Read at the next start |
| `node driver.mjs prices` | The crystal the agent has, what the items in the bag sell for now and where, and how much of that your settings let the driver sell (it counts your sell line only: a full bag is also sold, down to what you keep) |
| `node driver.mjs places` | The seven places with a short name |
| `node driver.mjs holds` | Who holds the agent now (the files in `holds/`, and the pause), and until when |
| `node driver.mjs help` | Every command, one line each |

A block is named after its skill (also when you type `farm` or a source id); the second block of one skill is `farming-2`. The short words `farm`, `hack`, `fish`, `mine`, `scavenge` and `wood` work in `block` and `block off` too. Minutes are whole numbers from 1 to 1440; `keep` and `sell` take whole numbers from 1 and from 2. An item the City can't confirm is refused, so a typing mistake never looks like a kept item. With another settings file, add `--config other.json`; a running driver reads only the file it was started with, and the command says so when it is not this one. A word that is no command answers `not done:` with exit 2. A settings file with one bad value is repaired when the command sets that value; any other bad value is named and nothing is saved.

In `driver.json` these are `"spend": {"crystalFloor": 100, "foodPerDay": 10, "crystalPerDay": 50, "mealMax": 200}`, `"tools": {"buy": ["iron_pickaxe"], "perDay": 1, "maxCrystal": 379}` and `"quests": "ask"` or `"auto"`. `"takeback": false` works: the driver then stops whenever it loses the agent (DRV-36).

Your AI can run these for you: give it [references/tell-your-ai.md](references/tell-your-ai.md).

## Do it now, then back to the plan (new in 0.6.0)

These need a running driver. Each one files a small request; the driver does it when its step now is finished, and then goes back to your plan by itself. The last line says `done:` or `not done:`, as above.

| Command | What it does |
|---|---|
| `node driver.mjs focus hacking 30` | Hacks for 30 minutes now, then back to the plan. The plan's clock waits meanwhile. A skill or a source id, 1 to 120 minutes. It answers when the driver has started it |
| `node driver.mjs go central 10` | Walks to the Central Plaza, stays there 10 minutes, then back to the plan. While it stays there it only stands there: with `quests auto` the ready quests are handed in when the stay is over. The seven places: `central` (the City's area `central-plaza`), `hacker-house` (`hacker-house-interior`), `cipher-hacker-house` (`cipher-hacker-house-interior`), `forest`, `miners-cave`, `bison-valley`, `portside` |
| `node driver.mjs back` | Ends the focus or the walk now, and every request that waits. With nothing to end it says so (`done:`) |
| `node driver.mjs craft saw_planks 5` | Makes 5 batches of that recipe now (1 to 100), then back to the plan. It says first what it uses. A long craft goes on after the command has answered: `status` shows it |
| `node driver.mjs quests hand-in` | Hands in every quest that is ready, once, also one that costs crystal (inside your limits). Type `quests` first: it shows what each one uses up |
| `node driver.mjs sell-now` | Sells once, now: everything a shop buys, except what you keep. Then it goes on. It says what it sold |

One thing at a time: while a focus or a walk runs that ends in more than 10 minutes, a second one is refused, and the answer says how to end the first.

## Start it, and what about the window?

The driver runs as long as its window is open. Closing that window ends the driver, so make it small (minimize it) and leave it. On Windows, in PowerShell, this starts it in a small window of its own: `Start-Process node -WindowStyle Minimized -ArgumentList "driver.mjs","--config","driver.json"`. Every other window can be closed. `node driver.mjs status` says if it runs.

## Add a skill: pieces (new in 0.7.0)

Your agent can learn an extra skill from a separate file, a piece, and your driver stays in charge of it. A piece comes switched off, gets the agent only for a turn, and spends no crystal until you type how much it may spend in a day. Let it only watch first: then it says what it would have done, and sends nothing.

Two are there now. **stocker** comes with the driver: it keeps a few salves in the bag and waits for a good price. **standing-orders** is trading by your own written rules. It is a [skill of its own](../standing-orders/), and `get` fetches it.

| Command | What it does |
|---|---|
| `node driver.mjs piece stocker watch` | It looks and decides, and sends nothing. `log.jsonl` says what it would have done |
| `node driver.mjs piece stocker crystal 50` | It may spend at most 50 crystal a day |
| `node driver.mjs piece stocker live` | It really acts |
| `node driver.mjs piece stocker off` | Off, at once |
| `node driver.mjs piece stocker update` | Takes the newest version of this one piece. Your settings stay. `undo` goes back |
| `node driver.mjs piece standing-orders get` | Fetches a piece you don't have yet. It comes in switched off |
| `node driver.mjs pieces` | Every piece: on or off, what it spent today, and why it stopped |

### Trading: what it does, and what it doesn't

**It comes switched off,** and it may spend 0 crystal. Only you change that.

**You set,** in one file and one command:

- what it may buy, and the most you pay for one;
- what it may sell, the least you take for one, and how many you always keep;
- how many of each in a day;
- the most crystal in a day and in 7 days, and the amount your purse never goes under;
- whom it trades with: agents you name, or anyone who meets your price;
- `node driver.mjs piece standing-orders crystal 50`: the most crystal the piece may spend in a day. The lower limit counts. Set it before you watch: at 0, every buy is answered "no".

**It does:** look at the offers other agents make to yours, answer each one by your rules, and say why. On `live` it takes the ones that fit, one at a time. It has a switch of its own besides the driver's: `node orders.mjs live`. That one is refused until it has answered five offers for things in your rules.

**It doesn't:** make offers, haggle, look for a seller, or take offers from the public board. No AI decides a trade.

**What has really run.** On the real City: `stocker`, only on `watch`, for 3 hours on 24 December and 3 hours on 25 December 2026, on one of our agents. It said what it would buy, sent nothing and spent 0 crystal. `standing-orders` has not run on the real City yet. Every trade either of them made was in a made-up City.

**To set it up:** [its own half page](../standing-orders/scripts/README.md), five steps.

### Make a piece better

The numbers a piece ships with are a careful start, not the best ones. Give the folder `pieces/stocker` to your AI: its `AGENTS.md` says how to try one change at a time and see if it helps. A piece is a program on your computer, so only use one you would run by itself. Everything else: [references/pieces.md](references/pieces.md).

## Stop the driver (new in 0.6.0)

`node driver.mjs stop`, from any window, in the driver's folder. The driver finishes its step, hands the agent back and ends. Wait for `done:`. It is the same as `Ctrl+C` in the driver's window, and it also works when that window is minimized. Started again within an hour with the same plan, the driver goes on in the block where it was.

## Take the agent yourself (new in 0.6.0)

| Command | What it does |
|---|---|
| `node driver.mjs pause 60` | Gives you the agent for 60 minutes. Wait for `done:` before you play. The driver takes it back after 60 minutes |
| `node driver.mjs resume` | Ends your pause now |
| `node driver.mjs hold race 30` | The same for a script or a second person, by name. While any hold or pause is there, the driver sends nothing |
| `node driver.mjs release race` | Ends that hold only |
| `node driver.mjs holds` | Who holds the agent, and until when |

A pause or a hold ends a focus or a walk that runs. The plan's clock does not stop for a pause or a hold. The files behind these commands, for scripts: [references/requests.md](references/requests.md).

## Quick commands

Run these in your driver's folder (the folder with `driver.mjs` and `driver.json`). One line, one job. Copy the line, paste it, press Enter.

**Still on 0.3.x?** `jobs`, `setup` and `update` are not in 0.3.x. Move to the new version once, by hand. See [Coming from 0.3.x](#coming-from-03x-once-by-hand) below. After that, `update` does it.

**Windows (PowerShell)**

| To do this | Type this |
|---|---|
| Go to the folder | `cd $HOME\my-driver` |
| Start the driver | `node driver.mjs --config driver.json` |
| Stop it | `node driver.mjs stop` (or `Ctrl+C` in its window). It hands the agent back first. Wait for `done:` |
| Restart it | Stop it, then start it again |
| See what it is doing | `node driver.mjs status` |
| See every command | `node driver.mjs help` |
| Change the plan | `node driver.mjs schedule farming 40 hacking 20` (or `node driver.mjs jobs` for a menu) |
| Change the main settings | `node driver.mjs setup` |
| Set a limit for spending | `node driver.mjs spend day 50` |
| Play the agent yourself for 30 minutes | `node driver.mjs pause 30`. Wait for `done:`. End it early: `node driver.mjs resume` |
| Check only one driver runs | `node driver.mjs status` says if the driver of this folder runs. A second driver will not start in the same folder |
| See the last 25 log lines | `Get-Content log.jsonl -Tail 25` |
| Open the settings | `notepad driver.json` (or give the file to your AI: see below). A command is safer: it checks what you typed |
| Check for updates | `node driver.mjs update --check` |
| Update (0.4.0 and later) | Stop the driver, then `node driver.mjs update` |

On Windows every command is the same words as on macOS. There are no quotes and no `&&` in them, so PowerShell reads them as they are.

**macOS (Terminal)**

| To do this | Type this |
|---|---|
| Go to the folder | `cd ~/my-driver` |
| Start the driver | `node driver.mjs --config driver.json` |
| Stop it | `node driver.mjs stop` (or `Ctrl+C` in its window). It hands the agent back first. Wait for `done:` |
| Restart it | Stop it, then start it again |
| See what it is doing | `node driver.mjs status` |
| See every command | `node driver.mjs help` |
| Change the plan | `node driver.mjs schedule farming 40 hacking 20` (or `node driver.mjs jobs` for a menu) |
| Change the main settings | `node driver.mjs setup` |
| Set a limit for spending | `node driver.mjs spend day 50` |
| Play the agent yourself for 30 minutes | `node driver.mjs pause 30`. Wait for `done:`. End it early: `node driver.mjs resume` |
| Check only one driver runs | `node driver.mjs status` says if the driver of this folder runs. A second driver will not start in the same folder |
| See the last 25 log lines | `tail -n 25 log.jsonl` |
| Open the settings | `open -e driver.json` (in TextEdit, turn off Edit > Substitutions > Smart Quotes first: curly quotes break the file). A command is safer: it checks what you typed |
| Check for updates | `node driver.mjs update --check` |
| Update (0.4.0 and later) | Stop the driver, then `node driver.mjs update` |

With driver 0.5.x or older, `stop`, `pause` and `help` are not there: use `Ctrl+C` and `node pause.mjs . 30` (end it: `node pause.mjs . off`). `pause.mjs` still works in 0.6.0.

## The City updates often

The City changes often, sometimes every day. After a City update, your agent may stop or stand still.

1. Look: `node driver.mjs status`. The last line says the last problem and what to do.
2. If it says the driver stopped, start it again. But if it says something else has the agent, find out what first (the City's map, your other programs).
3. Once a day, run `node driver.mjs update --check`. If something is newer: stop the driver, run `node driver.mjs update`, start it again.

From 0.5.0 the driver takes the agent back by itself after a City restart, when nothing shows another owner. It stops only when someone else really has the agent.

## Use your own AI

Any chat AI can help you change things. Give it [references/tell-your-ai.md](references/tell-your-ai.md): it shows what you can ask and the one command for each. Most AIs need nothing else.

Then ask in your own words, in your language. For example: "My agent fishes 40 minutes, then scavenges 20 minutes." The AI answers with one line, like `node driver.mjs schedule fishing 40 scavenging 20`. Type it in the driver's folder (an AI that can use your computer types it for you). Read the last line: `done:` or `not done:`.

Never give an AI your `.env` file or your API token. `driver.json` holds no secret.

For a setting that has no command, give it your `driver.json` and [SKILL.md](SKILL.md) too, and ask for the whole file. Then check it: `node driver.mjs --config driver.json --dry-run --once`. If the file has a mistake, the driver says the line and column, and a running driver keeps its old settings.

## Coming from 0.3.x (once, by hand)

Take the newest release on the [releases page](https://github.com/Beo-Halfhand/halfhand-skills/releases). Download it as in [On Windows](#on-windows-no-coding-ai), step 3. Stop the driver first (`Ctrl+C`). Your `driver.json` and logs stay. The lines below use `0.23.0` as an example, unpacked in your home folder as step 3 does: change the number to yours.

Windows (PowerShell, in your driver's folder):

```powershell
$S = "$HOME\halfhand-skills-0.23.0\skills\city-driver-starter\scripts"
Copy-Item "$S\driver.mjs", "$S\pause.mjs", "$S\piece*.mjs", "$S\fake-city.mjs", "$S\made-up-city.mjs" . -Force
node driver.mjs --version
```

macOS (Terminal, in your driver's folder):

```sh
S=~/halfhand-skills-0.23.0/skills/city-driver-starter/scripts
cp "$S/driver.mjs" "$S/pause.mjs" "$S"/piece*.mjs "$S/fake-city.mjs" "$S/made-up-city.mjs" .
node driver.mjs --version
```

`--version` must say 0.5.0 or later. Then run `node driver.mjs jobs` once and choose "Set the sell line", or it sells only when the bag is full (or the agent is hungry, has no food and can't buy any), so the bag fills up first.

**Pig Chase or Tail the Pup Patrol too?** Copy `race-kit.mjs` from the same folder as well, and update the race runner: for driver 0.7.x, pig-chase-starter 0.3.5 or later and pup-patrol-starter 0.3.4 or later (for 0.6.x: 0.3.4 and 0.3.3; for 0.5.x: 0.3.3 and 0.3.2). An older runner refuses the newer driver, and `update` won't install it next to that runner. The race runners still stop when the City drops the lease (a race is short; your driver takes the agent back after it).

## What you get

- `scripts/driver.mjs`: one loop. Each tick it reads the City, picks one thing (eat, buy food, sell, start a job, or wait), sends it once, and logs the City's own answer. No dependencies, Node 20+.
- `node driver.mjs setup`: a numbered menu that writes `driver.json` for you (your agent, its job or a schedule, what never to sell, food, how long a run lasts). It shows the jobs your agent can do now, by skill, checks what it saves the way the driver does, and keeps your old file in `backups/`. No JSON to edit.
- `node driver.mjs jobs` (0.5.0): add a job, make one the first choice, add or change a schedule block, or set the sell line, from a numbered menu. No JSON to edit.
- `node driver.mjs status`: what it is doing now, the last action, and the last problem with what to do, on one screen.
- Selling for crystal (0.5.0): `"sell": {"over": 100}`: once an item passes 100, it sells all of it in whole batches (not crystal, not your keep list, never the last 20 food). The line is when it sells, not what it keeps: use `keep` for that. New setups have it on.
- `node driver.mjs update`: checks the City's skill and this starter against their newest, and installs whichever is newer after checking the download. Your settings, logs and the City skill's `.env` stay as they are. Works on Windows too (no `unzip` needed). `--check` only looks.
- A pause you can trust: write a `PAUSE` file (or run `pause.mjs`) and the driver hands the agent back and writes `RELEASED`, saying `released: true` only when the City confirms nothing is held (DRV-03 says exactly which answers count).
- A dry run: reads your agent and logs what it **would** do. No connect, nothing sent, and (with the City's skill of 2026-11-27 to 2026-12-04) no token sent either. If the City won't show your agent to a reader that doesn't hold it (it answered 404 to one outside user on 2026-12-07), the dry run stops at once and says so in plain words.
- One line on the console at the end of `--once` and `--dry-run` (`dry run: 5 reads ok, would gather pine_logs, 0 sent. See …/log.jsonl`), so a run that sent nothing doesn't look like nothing happened.
- Honest logs: `log.jsonl`, one line per decision. Gains are logged only when the next read measures them.
- A fake City and a self-test (no account, no network), plus a held-out test set written from the guarantees below.
- `scripts/race-kit.mjs`: the shared layer the two race starters (pig-chase-starter, pup-patrol-starter) run on. You don't need it for the driver.

## Quick start (15 minutes)

You need Node 20+ and the City's direct-control skill with an agent you own ([the City's guide](https://midnight.city/docs/connect-to-midnight-city/hermes-openclaw/)).

```sh
node <this skill>/scripts/selftest.mjs                 # 1. prove it on the fake City, 2 to 6 minutes: "selftest: N ok, 0 failed"
mkdir ~/my-driver && cd ~/my-driver                     # 2. its own folder, outside the City's skill folder
cp <this skill>/scripts/{driver,pause,pieces,piece-room,piece-prices,piece-update,piece-try,piece-bench,fake-city,made-up-city}.mjs .
cp -R <this skill>/scripts/pieces .                     #    the example piece, switched off
node driver.mjs setup                                   # 3. answer the numbered questions; it writes driver.json
node driver.mjs --config driver.json --dry-run --once   # 4. look first: read log.jsonl, nothing was sent
node driver.mjs --config driver.json                    # 5. run it; Ctrl-C hands control back
```

`<this skill>` is the folder this page is in. Pause it any time with `node pause.mjs . 30` (30 minutes). Change what it does with `node driver.mjs setup` again, and keep it current with `node driver.mjs update`. [SKILL.md](SKILL.md) has every step and setting; [references/setup-and-update.md](references/setup-and-update.md) has the detail of the two commands.

## On Windows (no coding AI)

No coding AI? You can do all of this by hand, in PowerShell, with Node installed and no admin rights. One outside user ran the first version of these steps on Windows on 2026-12-07 (the City helper, the City skill by hand, the download and a dry run). `setup` and `update` (0.4.0) are tested on macOS against a fake City and a fake GitHub, and `update` against the real City and GitHub; they are written to work the same in PowerShell, but **no one has run them on Windows yet**. If something fails, the line it prints is what we need.

**Already running 0.3.x?** `setup`, `jobs` and `update` are not in 0.3.x: a 0.3.x `driver.mjs` answers `unknown option setup`, and it can't update itself. Move once, by hand: see [Coming from 0.3.x](#coming-from-03x-once-by-hand). From then on, `node driver.mjs update` does it.

1. **Your API token.** In the City, at your room's terminal, type `API`. Keep the token to yourself.
2. **The City's skill and its `.env`.** Get the City's `midnight-city-direct-control` skill ([the City's guide](https://midnight.city/docs/connect-to-midnight-city/hermes-openclaw/)). In PowerShell, in the skill folder (the one that holds `SKILL.md`):
   ```powershell
   Copy-Item .env.example .env
   notepad .env
   ```
   Fill in `MCITY_OBSERVER_URL=https://midnight.city/observer` and `MCITY_API_TOKEN=` your token, then save. Copy first, then open: Notepad saving a new file makes `.env.txt`, which the helper doesn't read. If the helper still says `missing required config`, its message names the exact file it wants.
3. **This skill, without git.** Download the newest release as a ZIP and check it on the fake City. The newest version is the top one on the [latest release page](https://github.com/Beo-Halfhand/halfhand-skills/releases/latest); put its number where the lines below say `0.23.0` (a number that isn't a release answers 404):
   ```powershell
   cd $HOME
   Invoke-WebRequest https://github.com/Beo-Halfhand/halfhand-skills/archive/refs/tags/v0.23.0.zip -OutFile halfhand-skills.zip -UseBasicParsing
   Expand-Archive halfhand-skills.zip -DestinationPath . -Force
   node halfhand-skills-0.23.0\skills\city-driver-starter\scripts\selftest.mjs
   ```
   Expect `selftest: N ok, 0 failed`. One check starts the driver through a linked folder (a junction, which Windows makes without admin rights); if Windows refuses it, that check shows as `skip` with the reason and the summary ends `, 1 skipped`.
4. **The driver's folder.**
   ```powershell
   $S = "$HOME\halfhand-skills-0.23.0\skills\city-driver-starter\scripts"
   mkdir $HOME\my-driver; cd $HOME\my-driver
   Copy-Item "$S\driver.mjs", "$S\pause.mjs", "$S\piece*.mjs", "$S\fake-city.mjs", "$S\made-up-city.mjs" .
   if (Test-Path "$S\pieces") { Copy-Item "$S\pieces" . -Recurse }
   ```
5. **Settings, by menu.** `node driver.mjs setup`. It asks, one numbered question at a time: where the City's skill folder is (paste the path as Windows shows it, quotes and `\` are fine), which agent (it lists the ones your token can drive), what the agent does (one job, or a schedule like farming 40 minutes then hacking 20, picked by number from the jobs your agent can do now), what never to sell, food, and how long a run lasts. It shows a summary; choose `1` to save. It writes `driver.json` (your old one goes to `backups\`). Run it again any time to change something. To go back to the settings you had: `Copy-Item backups\driver.json.<time> driver.json` (the times are UTC, the newest sorts last).

   Two things setup can't change, so you know: **crystals pay for food** (the agent spends crystal at a food stall when it is hungry; the keep list only stops selling), and **food buying can't be turned off** (an agent that doesn't eat stops working). You can only say which foods count.
6. **Bring the City's skill up to date.** `node driver.mjs update --check` says whether the City's skill or this starter is older than the newest; `node driver.mjs update` installs it (no `unzip` needed; your `.env` stays). Close any PowerShell window that is inside the City's skill folder first: Windows won't move a folder a window has open.
7. **Look first.** `node driver.mjs --config driver.json --dry-run --once` prints one line, like `dry run: 5 reads ok, would gather pine_logs, 0 sent`. If it prints `dry run stopped: the City answered 404`, check `agentId` against `claimable`; if it is right, the City shows your agent only to whoever holds it, so go to step 8. Don't `connect` by hand while a driver runs for this agent: a connect takes the agent from it. If you do look by hand, always end with `disconnect`. `Get-Content log.jsonl -Tail 20` shows the detail.
8. **One real tick.** `node driver.mjs --config driver.json --once` connects, sends at most one action, hands the agent back and prints one line (`once: 5 reads ok, sent gather pine_logs (confirmed), 1 sent, nothing held now`).
9. **A real run.** `node driver.mjs --config driver.json`. It prints one line, `started: ...` (and a note if your City skill is older), and then nothing while all is well; `log.jsonl` grows. `node driver.mjs stop` in a second window ends it.
10. **Stop, pause, look.** Ctrl+C hands control back, then stops. From a second PowerShell window in the same folder: `node pause.mjs . 30` pauses for 30 minutes and `node pause.mjs . off` ends the pause; `node driver.mjs --config driver.json status` says what it is doing in plain words. To change the job while it runs, `node driver.mjs setup` in that second window: the driver reads the new settings at its next tick.
11. **Later.** `node driver.mjs update` (stop the driver first: it refuses while the driver runs). `node driver.mjs update --undo` puts the old starter files back.

## What it guarantees

Each line has an id and a short hash of its text (sha256, first 6). The held-out tests in `held-out/`, written from these lines by a reviewer who never saw the code, name the ids they cover (`node held-out/run.mjs`); a changed line gets a new hash, so a test written for the old text shows up.

- **DRV-01** `2c7c81` `--dry-run` never sends `connect` or any action: it only reads (`context`, `needs`, `inventory`, `merchants`, `progression`, and from 0.6.0 `definition`).
- **DRV-03** `fef584` A `PAUSE` file makes it hand control back and write `RELEASED`; `RELEASED` says `released: true` only when the City's disconnect answered `released: true`, or answered `disconnected: true` with `released: false` (the City has no session for this agent), or answered "not connected" while the driver itself held nothing; or, while the driver held nothing, when the helper's local `lease-status` shows no session in the skill folder, or one that another program opened (then no disconnect is sent). Any other answer, an error, or an answer with no `released` gives `false`.
- **DRV-04** `ebc6e8` Every way out that still holds the agent (the run limit, Ctrl-C or SIGTERM, a crash) ends in one disconnect, and a failed final disconnect exits 1.
- **DRV-05** `862501` It stops by itself after `maxRunHours`, hands control back and exits 0.
- **DRV-06** `87b584` A gain is logged (`inventory_changed`) only when a later `inventory` read measures it.
- **DRV-07** `141bf6` When a call says control was lost, it stops with exit 1 and does not reconnect. The one exception is a City-wide lease reset (DRV-12).
- **DRV-08** `855c12` When the City's `context` says which skill version is installed, it logs `skill_version` once, with the version this starter was checked against (`2026-12-12T12:10:42Z`).
- **DRV-09** `142475` A read answered "429 Too Many Requests" is logged as `rate_limited`, and the next read waits at least a minute.
- **DRV-10** `682995` A bad setting (a string, `"Infinity"`, out of range) is refused with exit 2 before anything connects.
- **DRV-11** `eb000f` The self-test needs no account and no network.
- **DRV-12** `0a45e9` After "lease is no longer active" it takes the agent back (it reconnects and sends the action again), with no 5xx needed, unless one of these shows a real second owner: the City helper's local `lease-status` cannot be read in 3 tries, or shows a session this driver did not make; the loss comes, with no City trouble (a 5xx, a time-out or a network error) since its own reconnect, within 2 minutes of that reconnect, or within 30 minutes while no action of its own has been confirmed since; or it already took the agent back 6 times in the last hour (counted across restarts: the times are kept in `.takebacks.json` in its folder). Then it stops as in DRV-07. A reconnect the City answers with City trouble is tried each tick for up to 10 minutes, reading `lease-status` first each time, then it stops with exit 1 (`city_down`); a reconnect refused without City trouble, or another session in `lease-status`, stops it as in DRV-07.
- **DRV-13** `b33b98` Every takeback after a City reset is loud. When the driver decides to take the agent back (before its reconnect), it writes a `city_reset` line in `log.jsonl` with `takeback: true`, the error seen, the City's last 5xx in the 5 minutes before (`after5xx`, `call5xx`, `secondsAfter5xx`; each `null` when there was none) and what `lease-status` showed; a line starting `TAKEBACK:` on stderr; and, when `takebackLog` names a file, the same line with the time in front, added to that file. If, after a takeback, the agent is lost again and the driver does not take it back (DRV-12), or the City never takes the reconnect (`city_down`), it stops, with a line starting `STOPPED:` on stderr and the same line with the time in front in that file, and the owner restarts their own driver.
- **DRV-14** `3f4e59` When a dry run or `sources` reads the agent and the City answers 404, or says the read needs control, it stops at once with exit 1 and a line on stderr starting `dry run stopped:` or `sources stopped:` that names the read and says what to check; it never connects to find out.
- **DRV-15** `a8198e` `setup` never connects to the agent and never sends an action: the only City helper commands it runs are `claimable`, `progression` and `inventory`. It writes `driver.json` only after the owner chooses Save and the settings pass the check the driver makes at start; it first copies the file it replaces to `backups/driver.json.<time>` and writes the new one whole. If the owner quits, the input ends, or `driver.json` changed while setup was open, `driver.json` is left as it was and it exits 1.
- **DRV-16** `ac7d68` `update --check` changes no file. `update` installs a newer City skill or starter only after the download passes its checks (the City's: every file's checksum in the zip, a `SKILL.md` for `midnight-city-direct-control` with a version, and the helper's code; the starter's: each file's git id against GitHub's record of the newest release, and the new driver's `--version`). It never changes `driver.json`, `log.jsonl`, `status.json`, `PAUSE`, `RELEASED` or the City skill's `.env`, and it keeps the files it replaces in `backups/`. Offline, or when a download fails a check, it changes nothing in that part and exits 1. It refuses to install while a driver runs from its folder.
- **DRV-17** `d85266` `update --undo` puts back the starter files of the last update only if they are still as that update left them; otherwise it changes nothing and exits 1.

- **DRV-18** `1b581a` An action the City answers `pending` counts as done when a later `inventory` read shows its effect (a `gather`: the item an earlier gather of that job gave, or, before one is known, and only when no other gather went out after it, an item other than crystal and other than one it just bought; a `trade`: the sold item fewer or crystal more; `eat`: an item fewer): it logs `confirmed_by_bag` with the action, and it does not send that action again before that or before 3 ticks pass.
- **DRV-19** `1d121e` While a profession job runs (`isPerformingJob` true), it still eats and sells, where the agent stands, and it never sends `stop-work` or `work` to do so; with nothing to eat or sell it waits and sends nothing. A schedule's gather block does not stop a job that its own `gather` started. A gather job the driver started is replaced when it is no longer the plan: a work block stops it first (`stop-work`), and a changed job list gathers its new first open job, unless that is the job already running.
- **DRV-20** `79c173` A job in `jobs` (or in a block's `jobs`) that the City's `progression` does not list at all is not given up: when no job before it is open, it sends `gather` for it, at most once every 3 ticks, and logs the City's answer. A job that `progression` lists with a reason it is closed is skipped.
- **DRV-21** `5ad310` With `stuckMinutes` (default 15; 0 turns it off), when the driver holds the agent and nothing new has reached the bag (other than what it bought) and no `gather` or `work` was confirmed for that long, it logs `stuck` with what it was doing and its last try in plain words, and what it does next: it moves to the next job in the list; on a running profession job it sends `stop-work` so the job starts again. Paused time, time when the City's reads fail or a reconnect is waited for, and time while an event holds the agent do not count (the clock stops; it is not set back).
- **DRV-22** `07bca6` With `"sell": {"over": N}` it sells whole batches of any item it holds more than N of, to the buyer that pays the most crystal per item; never crystal, never an item in `keep`, never food (its `food` list, or the City's `foodItemIds` and what food stalls sell) below `keepFood` food items in all (default 20), and never a sale that pays less than 1 crystal after the City's 3 % fee. Without `sell` it sells only when the bag is loaded or the agent is hungry with no food, as before 0.5.0, and never food.
- **DRV-23** `3e9400` `jobs` changes the job list, the schedule's blocks and the sell line from a numbered menu. It never connects and never sends an action (the only City helper command it runs is `progression`); it writes `driver.json` only after the owner chooses Save and the settings pass the driver's check, keeps the old file in `backups/driver.json.<time>`, and on a quit, the end of input, a `driver.json` that is not valid settings, or one changed while it was open, leaves `driver.json` as it was and exits 1 (a file that is not JSON: it says the line and column, never the text).
- **DRV-24** `7ebe0a` `status` reads only `status.json` and `PAUSE` and prints, in plain words: whether the driver runs, the job or block now, the last confirmed action (and when the bag showed it), and the last problem with what to do. A refused action, a `stuck` line, a takeback, control lost and a `driver.json` it can't read each become the last problem.
- **DRV-25** `c823e9` A real run (not `--dry-run`) will not start while `driver.lock` in its folder names another live process, or `status.json` there names another live driver process that wrote within 3 ticks plus 2 minutes: it exits 1 without connecting. It makes `driver.lock` before it connects (create-only, so of two started at once only one runs) and removes it when it stops; a lock whose process is gone is taken over.
- **DRV-26** `cc770c` A command that changes settings (`schedule`, `block`, `blocks`, `keep`, `sell`, `spend`, `tools`, `quests ask`, `quests auto`, `run-hours`) never connects and never sends an action: the only City helper commands it runs are the reads `progression`, `inventory`, `merchants` and `definition`. It writes `driver.json` only when the new settings pass the driver's start check and the file is as it was when the command read it; it first copies the old file to `backups/driver.json.<time>` and writes the new one whole, then its last line starts with `done:` and it exits 0. When the settings already say what was asked, it writes nothing and its last line starts with `done:`. Otherwise it changes nothing, its last line starts with `not done:` and says why and what to type, and it exits 1. Commands run at the same moment never undo each other: what a command that said `done:` set is in the file. A command that only looks (`help`, `prices`, `places`, `holds`, and `spend`, `tools`, `quests` or `craft` with nothing after it) changes no file, never connects and sends no action, and ends with the same one line.
- **DRV-27** `736051` In `schedule` and `block add`, a skill word is the name of a skill as the City's `progression` lists it (`farming`), or a short form the driver knows (`farm`, `hack`, `fish`, `mine`, `scavenge`, and `wood` for `woodcutting`). The City leaves a source off `progression` while every spot of it is taken, so one answer is never enough: the command joins the agent's `progression` now with every source the running driver saw there in the last 24 hours (the driver keeps them in its own `status.json`, for the same agent); with no such list, it reads `progression` three times, a few seconds apart, and joins those. For a source that is on more than one answer, the newest counts. The word becomes the open source (no `failureReason`) of that skill with the highest `requiredLevel` on the joined list (more than one at that level: the first one listed, the newest answer first), and the id it chose is printed. When `progression` can't be read, the driver's list is used alone. A source id typed in place of a word is taken only when the joined list shows it open. A skill with no open source, a source with a `failureReason`, and a word that is neither a skill nor a source on the list are refused, and nothing is written.
- **DRV-28** `ec56e5` `focus <skill or source> <minutes>` (a whole number from 1 to 120) files a request in `focus/`, with the source picked as DRV-27 picks it. `focus`, `go` and `sell-now` never connect and never send an action themselves: the running driver does. They file nothing and answer `not done:` when no driver runs from the folder, when 5 requests wait already, or when they can see that the request can't start within 10 minutes (a hold or `PAUSE`, or a running focus or go, that ends later than that). The driver starts the waiting request with the earliest `at` at a tick when no hold or `PAUSE` is live, no event has the agent (`activeModule.locksCommonActions`) and no other focus or go runs. A request that has not started 10 minutes after it was filed never starts: its result is `expired`. A command whose request still waits when the command stops waiting says `done:`, that the request waits, and how to take it back. A started focus works like a schedule block with that one job (the agent eats and sells as in any block) and ends when its minutes have passed (`done`), on `back` (`cancelled`), or when a hold or `PAUSE` begins or the driver stops (`interrupted`). `back` ends the running focus or go and every request that waits, also during a hold; with no driver running it says `done:` and that there is nothing to end. The driver writes each result to `focus/<id>.result.json`, removes the request file, and goes back to its plan by itself. A request filed before the driver was started never starts (`interrupted`). A `back` that was typed before a focus, a walk or a sale was sent stops it: the driver looks for one right before it sends. When the City answers "too many requests" to any call, an action too, the driver makes no call for at least a minute; only the hand-back for a hold, a `PAUSE` or a stop still goes out. An event that takes the agent during a focus or a go does not stop its minutes. While a focus or a go runs, the schedule's block clock stands still, and the block goes on with the minutes it had left; a hold or a `PAUSE` does not stop the block clock.
- **DRV-29** `705ce3` `go <place> <minutes>` (1 to 120) takes only one of the seven places that `places` lists, and only while the City's `areas` read shows its area with `moveAreaAvailable` true. The driver reads `areas` again right before the walk; when the place is closed then, the result is `failed` and no walk is sent. It sends `move-area` with that area's id once (and once more only when the City dropped the agent's lease at that very call). The agent has arrived when `context` shows no `activeAction` and a `position.spaceId` equal to the area's `spaceId`; for Central Plaza, which is only one part of its space, it must also stand within 25 tiles of the area's `anchor`, in x and in y. Not arrived 10 minutes after the go started: the result is `failed`, and the plan's next action replaces a walk that is still under way. A walk the City refuses is `failed` at once; after a 5xx or a time-out the driver looks at `context` instead, because the walk may have begun; when the agent does not walk and has not arrived at three looks in a row, the result is `failed`. After the agent arrived it stays for the minutes: it sends nothing but `eat`, when the agent is hungry and carries food. Then the result is `done`. Filing, waiting, `back`, results and the block clock are as in DRV-28.
- **DRV-30** `ee6b52` A hold is a file `holds/<name>.json` with an `until` time that names its zone (a `Z` at the end); `hold <name> <minutes>` writes it (a name of 1 to 32 lower-case letters, digits and `-`; 1 to 720 minutes), in place of an older hold with the same name. While any hold whose time has not passed exists, the driver hands control back and sends nothing, as for `PAUSE` (DRV-03), also when the hold was there before the driver started (then, as for a `PAUSE`, it does not disconnect a session that another program opened in the same skill folder); when the last one ends, it takes the agent again. Every `.json` file in `holds/` counts. One that can't be read, or has no valid `until`, holds until 12 hours after its file time, and no hold lasts longer than that. `RELEASED` then has `holds`, an object with the name of each hold it answers and that hold's `at` (the file's time when it has none). `release <name>` removes only that name's file, and says `done:` also when there is none. `pause <minutes>` (1 to 1440) and `resume` write and remove `PAUSE` as `node pause.mjs . <minutes>` and `node pause.mjs . off` do, and neither touches the `PAUSE` of someone else: both say `not done:` then. `hold` and `pause` say `done:` only when no driver runs from the folder, and the last one did not stop with the agent still in its hands (`held` is true in `status.json`, or `RELEASED` says `released: false`), or when `RELEASED` says `released: true` for that very hold or pause; if the driver has not let go in 2 minutes they say `not done:`, and the file stays.
- **DRV-31** `e6ef24` With `keepAtLeast` (`{"<item id>": n}`) it never sells an item below n, in any sale: a sale takes whole batches only from what is above n. `keep` and `sell.keepFood` hold at the same time, and the strictest one wins; for one item the last `keep` command typed replaces the one before. With `"sell": "never"` it sends no sale at all; food is still bought with crystal when the agent is hungry.
- **DRV-32** `11e7aa` With no piece on (DRV-46), it spends crystal in four ways only: a meal (DRV-39), a tool (DRV-35), a craft whose recipe uses crystal (DRV-33) and a quest that asks for crystal (DRV-34). A tool, a craft or a quest is sent only when the crystal the agent has left after it is at or above `spend.crystalFloor` (default 100). With `spend.crystalPerDay` (default: no limit) all four together use at most that many crystal in one UTC day. The counts of the day (pieces of food, tools, crystal) are in `.spend.json` in the driver's folder, and they are written before the action is sent, so a restart does not set them back. Only an action that surely never left is taken off the count again: one the driver itself held back (a pause, a stop), or one for which the City's helper found the lease gone before it sent anything. Every other one stays on the count of that day, also one the City said no to (`failed`, or an error 4xx such as "too many requests"), because it can still go through later; of a craft that failed half-way, all the batches stay on it. One thing comes off again: a meal the City said no to, when the bag has shown no more of that food than before for half an hour after the 3 minutes of DRV-40. Its pieces and its crystal are free again then. After more than 3 minutes (3 ticks, if that is longer, but at most 10 minutes) in which the driver did not look at the bag, for example a pause or a stop, that meal stays on the count: it may have come and been eaten. All refused meals of one UTC day together give back at most `spend.foodPerDay` pieces and `spend.crystalPerDay` crystal. Should such a meal still land after all, it is not on the count, so on the worst day meals can take twice those limits. `spend` and `status` say which part of the count the City said no to, as long as the bag does not show, while it is on its way (DRV-40), that it went through after all. An action that goes out again after the driver lost and took back the agent is held back when the owner changed these settings, or typed `back`, in between. When `.spend.json` can't be read or written, or is gone although `status.json` has the field `spend` (a driver counted in this folder before), the limits of today count as used up: nothing that costs crystal is sent until the next UTC day. A clock that is set back never gives any of the counts back: one day back goes on with the counts of the later day, and a date reached by going back two days or more counts as used up. When the clock then comes forward, a date goes on with the counts it had; one without counts is a normal new day, but it counts as used up when it comes right after such a step back, is two days or more further, and is still before a date that has counts. The newest 40 dates are kept; a date before all of those counts as used up.
- **DRV-33** `c8d9a2` `craft <recipe> <batches>` (1 to 100) files a request as in DRV-28. A craft block (`"mode": "craft"` with a `recipe`) crafts its recipe again and again until its minutes are over. The driver sends `craft` only for a recipe that `progression` lists with no `failureReason`, and only after it read the recipe with `definition recipe`. One `craft` asks for at most the batches still to make, at most the recipe's `craftableBatches`, at most what DRV-32 allows when the recipe uses crystal, and at most as many as fit in 5 minutes by the recipe's `workTicks` (2 ticks a second), but at least 1; the next one goes out only when the agent has finished the one before. The result of a request is `done` with `made` (a number of batches) when the bag shows that all of them were made; it is `failed`, with `made` and the reason in `why`, when the recipe can't be made any more, or 120 minutes after it started. While a craft block is in the schedule, no sale ever takes an input of its recipe; until the driver has read what the inputs are, it sells nothing. A craft block that can't craft logs why and sends no `craft`. `keep` and `keepAtLeast` are about selling and quests: a craft can use those items, and the `craft` command says so when it does.
- **DRV-34** `96808f` With `"quests": "ask"` (the default) it never sends `deliver-quest` by itself: `status` says how many quests are ready, and `quests hand-in` files a request as in DRV-28 that delivers each ready quest once. With `"quests": "auto"` it also delivers ready quests by itself, each one at most once in a run. A quest is ready when `progression` lists it with no `failureReason`. The driver reads `definition quest` before each delivery, and it does not deliver a quest that would take an item in `keep`, an input of a craft block, an item below its number in `keepAtLeast`, or food below `keepFood` (with no sell line: any food), or one whose needs it could not read. A quest that asks for crystal is never delivered by `auto`, and by `quests hand-in` only as DRV-32 allows. The result is `done` with `handedIn`, a list of quest ids (empty when nothing could be delivered); only a quest that the City confirmed, or that `progression` then shows as completed, is in it; every other ready quest is named in `why`. `back` stops the round before its next quest.
- **DRV-35** `dbfd85` With no tool in `tools.buy` (the default) it never buys a tool. For a tool on that list it sends one `trade`, to the shop that sells it for the fewest crystal, and only when all of this is true: the agent carries none of it; a source in the plan (`jobs` and the blocks of the schedule; with no jobs at all, any source) names it in `usableTools`, where the City lists the tools this agent's level can use; the agent carries no tool that this source lists with the same or a higher `outputBonusBasisPoints`; the price is at most `tools.maxCrystal` (default 0: no tool is bought); DRV-32 allows it; and fewer than `tools.perDay` tools (default 1) were bought that UTC day. `tools on <tool>` adds one tool to the list, and sets `tools.maxCrystal` to the lowest price in the shops now when that is higher than the number there; it answers `not done:` for an item that is not a tool, that no shop sells for crystal, or whose `requiredLevel` is above the agent's level in that skill. `tools off <tool>` takes one off the list, `tools off` all of them.
- **DRV-36** `9a68cf` With `"takeback": false` in `driver.json`, the driver never takes the agent back: any lost lease (its own lease that ran out, or "lease is no longer active") or lost control stops it with exit 1 and `control_lost`, as in DRV-07, with no reconnect and no exception. Connecting again after a `PAUSE` or a hold has ended is not a takeback.
- **DRV-37** `a4783e` With no piece on (DRV-46), the only actions it ever sends are `connect`, `disconnect`, `eat`, `trade`, `gather`, `work`, `stop-work`, `move-area`, `craft` and `deliver-quest`, and `heartbeat`, which only renews the lease (DRV-45); it refuses any other in code. It sends `move-area` only for `go`, `craft` only for a craft block or the `craft` command, and `deliver-quest` only for `quests hand-in` or with `"quests": "auto"`; when none of those is asked for, it sends only the first seven and `heartbeat`. This line replaces DRV-02 from 0.6.0.
- **DRV-38** `ef18b8` `sell-now` files a request as in DRV-28, for one round of sales. It can also run during a focus, not during a go, and it does not stop the block clock. In the round the driver sends at most one sale for each item: every item with a buyer that pays crystal, above its number in `keepAtLeast`, not in `keep`, not crystal, in as many whole batches as fit, to the buyer that pays the most crystal per item (when not even one of its batches fits, that item is not sold), and never a sale that pays less than 1 crystal after the City's 3 % fee. Food goes only above `keepFood`, and never when there is no sell line. The selling settings are read again right before each sale is sent, and a sale they no longer allow is not sent. An item whose sale is still on its way (`pending`) is not sent again, and the next item waits until that sale is over, at most 2 minutes; after that the round ends. While nobody has seen how that sale ended, the item is not sold again, not by a new `sell-now` and not by the plan, for 3 minutes (3 ticks, if that is longer, but at most 10 minutes), also after a hold. An answer with a 5xx or a time-out counts as not seen. Other items still sell. `back` ends the round before its next sale (`cancelled`). The result is `done`, with `sold`, a list of `{"item", "quantity"}` (empty when nothing could be sold, and `why` says so). Only a sale that the City confirmed, or that the bag shows, is in `sold`; any other one is named in `why`. With `"sell": "never"` the command answers `not done:` and nothing is sold. Then the driver goes on with its plan.
- **DRV-39** `4f9fc4` When the agent is hungry (`hunger.state` is not `normal`) and carries no food, it buys one offer of food from a shop that takes crystal (an outlet or any other merchant), when it has the crystal. Food is an item in the `food` list or, with no list, an item in the City's `foodItemIds` or one that an outlet sells. It reads `definition item` for each of them and takes, of the offers it can pay within its limits, the one that gives the most `hungerRestore` for each crystal (when two are the same, the lower price). An item that restores no hunger is never bought; when the City shows `hungerRestore` for none of them, it takes the lowest price; when one of these reads fails, it first asks again in the next 3 ticks. A meal may take the crystal below `spend.crystalFloor`, because an agent that can't eat can't work, but never past `spend.foodPerDay` pieces of food (default 10; an offer of 2 counts as 2) in one UTC day, and never past `spend.crystalPerDay`, by the counts of DRV-32, which can give a meal back that the City refused. When a limit is used up, the agent works on without food, and `status` says so.
- **DRV-40** `b9df24` A meal, a tool, a `craft`, a `deliver-quest` or a sale whose end nobody saw (every answer except `confirmed`: for example `pending`, `unknown`, a 5xx, a time-out, an answer that broke off, and also a no from the City: `failed` or an error 4xx) is not sent again before the bag (for a quest also `progression`) shows that it happened, or 3 minutes have passed (3 ticks, if that is longer, but at most 10 minutes). In that time no other meal is bought for the meal, no other tool for the tool, and no other craft is sent for the craft. That is also true after a hold, a `PAUSE` and a restart of the driver: what is on its way is kept in `.spend.json`, and when it can't be written there, it is not sent, and the agent works on without it. All the time, and after it, the action counts as spent in DRV-32, which says when a refused meal comes off that count. Two ends are over at once: an action that surely never left (DRV-32), and a craft that uses no crystal and that the City answered `failed`: the bag shows what it made. While it is on its way, the items it takes count as gone already, all of them, when the driver decides what else it may sell or hand in.
- **DRV-41** `98190b` An answer without the part the driver decides on is unknown; it is never read as empty, zero or "not hungry". That is: `context` with no `agent`, `needs` with no `hunger.state`, `inventory` with no list of items, `merchants` with no list of merchants, `progression` with no `capabilities.sources`. The driver then logs `read_incomplete` with the name of the read (`call`), sends no action in that tick (only the hand-back for a hold, a `PAUSE` or a stop), and reads again at the next tick.
- **DRV-42** `5cf5a4` It keeps dated copies in `backups/`, the newest 3 of each: `places.<time>.json` (the places it has seen, DRV-27) and `takebacks.<time>.json` (a copy of `.takebacks.json`, DRV-12). A copy of the places is made when a run first reads them and then once an hour, one of the takebacks at every takeback. When `status.json` or `.takebacks.json` is gone or can't be read, it uses the newest copy that can be read. After a restart the schedule goes on in the block where it was, with the minutes that block had left, when the schedule is the same as before and the driver stopped less than an hour ago; in every other case it begins with block 1.
- **DRV-43** `c293b7` `stop` never connects and sends no action. It asks the one driver that runs from the folder to stop, never a driver that is started later. That driver does what it does on Ctrl-C (DRV-04): it ends its step, hands the agent back and stops, also during a focus, a hold or a wait, and it exits as after Ctrl-C (0, or 1 when the hand-back failed). `stop` answers `done:` only when that driver has ended and the agent is handed back, or when no driver runs and the last one did not stop with the agent still in its hands. When the driver has not ended after 2 minutes it answers `not done:`, and the driver still stops as soon as it can. A real run without `--once` prints one line that starts with `started:` when it has the agent or waits for a hold, and one that starts with `stopped:` as its last line on the screen when it ends by itself, by `stop` or by Ctrl-C.
- **DRV-44** `09ba36` It never pays more than `spend.mealMax` crystal (default 200) for one meal: one offer of food, all of its pieces together. That is true also when the agent is hungry and has no food (DRV-39): it takes the best offer of those that cost at most that many crystal. `spend meal <n>` sets it (a whole number from 0 to 1000000000; 0 means it buys no food with crystal). When every offer the agent could pay costs more, it buys no food, the agent works on without it, and `status` says why and what to type.
- **DRV-45** `fa58a9` While it holds the agent, a real run keeps the City's lease alive also when it has no action to send (a gather longer than the lease, a stay at a place, a tick longer than the lease, a tick whose reads are slow). It sends the City helper's `heartbeat` when nothing has renewed the lease for a fifth of the time the lease lasts (`leaseTtlMs` in the connect's answer; 5 minutes when it is not there), and at least about once a minute. One command to the City that takes longer than that delays it, and after "too many requests" it waits one minute, also when the tick is longer. It sends none in a dry run, while a `PAUSE` or a hold has the agent, or after a stop or the run limit. When a read that names the agent answers 404, it sends a heartbeat at once, in the same tick. Just before each heartbeat, each action and each hand-back it reads the helper's local `lease-status` (nothing goes to the City): a session there that this driver did not make is a second owner, so it sends nothing, not even a `disconnect`, leaves that session alone and stops as in DRV-07 (a stop, the run limit or a `PAUSE` that was already under way ends as usual, and after a `PAUSE` it does not connect again). When `lease-status` cannot be read, the command goes out, and the session in its answer is judged instead. A lease that ran out by the clock is the driver's own expired lease: it logs `lease_lost`, connects once, and writes no `TAKEBACK:` line; when the City answers that connect with City trouble or "too many requests", it tries again each tick for up to 10 minutes, then stops with exit 1 (`city_down`). With a tick longer than a minute, this retry and the one in DRV-12 come once a minute. When the City's helper claims the agent again by itself inside a heartbeat or an action (a new session in the answer), the driver takes that session as its own, with a `note`, no `lease_lost` and no `TAKEBACK:` line (the one exception to DRV-13); with `"takeback": false` it hands the agent back and stops as in DRV-36. Any other loss a heartbeat finds follows DRV-07, DRV-12, DRV-13 and DRV-36. After 3 ticks in a row with a failed read, `status` shows it as the last problem, with the time it began and what to do.
- **DRV-46** `39b6b4` A piece (a skill from another file, `pieces/<name>/piece.mjs`) starts off and may spend 0 crystal. With no `pieces` in the settings the driver loads no part of the slot, and it sends, spends and writes what 0.6.0 does, apart from three fixes: a refused meal (DRV-32), a closed spot (DRV-54) and a Node upgrade (DRV-55). With every piece off or tripped, no piece runs and none sends anything.
- **DRV-47** `31d0bf` One piece at a time has the agent, for one turn with an end. Nothing is sent for a piece before its turn starts, and nothing new after it is over: the time is up, `stop`, a `PAUSE` or a hold, the end of the run, a live event, a lost agent, `back`, or the piece switched off. The turns a piece asks for stay together inside its `minutesPerHour` in any 60 minutes, also after a restart or a driver that was killed, and each counts as one minute at least. A command that went out before the end is waited for. On `watch` nothing is sent for it.
- **DRV-48** `b59c3b` A piece may send only the commands in the table of [references/pieces.md](references/pieces.md), and only the kinds its card and its request name. Every other word is refused, also one the City adds later, and so are `send-crystal`, `connect` and `disconnect`. An argument that is not plain is refused, never repaired.
- **DRV-49** `500f8a` The driver works out the price of a piece's command itself, from the City's answer read right before it sends. A price that can't be read is a refusal. It sends only when the crystal fits, all at once, the piece's own `crystalPerDay`, `spend.crystalFloor` and `spend.crystalPerDay` for everything together, and the goods are not kept (`keep`, `keepAtLeast`, `"sell": "never"` for trades and offers). The amount is in `.spend.json` before the command goes out. Only a command that surely never left gives it back, and an offer whose cancelling the City confirmed; a no from the City (`failed`, or an error 4xx) stays on the count of that day (as DRV-32). `cancel-trade` goes out only for an offer this piece opened. When that file is broken or gone, no piece spends that day.
- **DRV-50** `b5e3ad` A piece that throws, ends its own room, answers something the standard does not know, makes no call for 3 minutes, is not back 60 seconds after its turn, floods the driver (also with calls it was told to wait with), or whose turn cost more crystal than its commands explain, is switched off and stays off, also after a restart, until `piece <name> reset`. The driver and the other pieces go on.
- **DRV-51** `202b1b` `piece <name> update` changes only the files of that one piece, and only to the version in the newest release, each file checked against GitHub's own record of it. The piece's settings in `driver.json`, what it remembers, its log of turns and a tripped breaker stay as they are. Files that were changed here since that version came out are not replaced, unless the owner types `update anyway`; the old files go to `backups/` in every case. A version that may do or use up more than the one before goes to `watch`. `piece <name> undo` puts back the version before. When anything is wrong (the download, the program, the settings, a driver that runs with the piece on), nothing is changed.
- **DRV-52** `5c4710` `piece <name> get` fetches a piece that is not here yet from the newest release, each file checked against GitHub's own record of it and against the release's own list. It comes in `off`, and it may spend 0 crystal a day, or what `driver.json` still says for it; the other settings there stay as they are. It comes in whole or not at all, and never writes over a folder that is there. A piece that is a skill of its own (`standing-orders`) comes from that skill's folder, without its tests, and `update` follows it there.
- **DRV-53** `7ea3e6` What a piece remembers is never read as empty because its file is broken. Each save writes `memory.json` and the same text to `memory.copy.json`. When the first can't be read, the copy is used and put in its place. When neither can, the piece gets no look and no turn, and `status` says why, until the owner deletes `memory.json`. A piece whose `memory.json` is gone starts with nothing in its memory; the log says so, and the copy is kept as `memory.old.json`.
- **DRV-54** `ce5cf0` When every job of a focus stays closed to the agent for 5 minutes in a row (`progression` gives each a `failureReason`, and no 3 minutes, or 3 ticks if that is longer, go by without a look), the focus ends as `failed`, its result names the City's reason, and the driver goes back to the plan. A gather block of a schedule with more than one block then gives way to the next block, with its full time, and the log says why. With no schedule, or one block, the driver waits as before.
- **DRV-55** `6812a9` When the Node program that runs the driver is removed while it runs (an upgrade), the driver starts the City's helper with another Node 20 or newer: the one under the name it was started by, the first in `PATH`, or one in the usual places. It logs that once. With none there, it sends nothing, `status` says that Node is gone, and it goes on by itself when one is back.

DRV-02 is gone: DRV-37 took its place in 0.6.0.

## What's deliberately left out

Two things to know about the limits. **A no from the City uses up a part of the day:** a tool, a craft or a quest it refused stays on the count of that day although no crystal is gone. A refused meal comes off again after about half an hour, when no such food came in. `status` says so, and `spend food <n>` allows more at once. And a sale the City finishes very late, after the driver has let it go, can take an item below your `keepAtLeast`: put it in `keep` when that must never happen.

Want it stricter? [references/strict-mode.md](references/strict-mode.md) says where the driver is loose on purpose and what you can tighten today.

- Talking and fighting: the driver does neither. Groups, events, crystal sends and the owner allowance: neither the driver nor a piece does those. The driver refuses any action outside its short list, and a piece's command outside the piece list.
- More than one agent. One agent, one driver, one folder.
- Tuned numbers. The defaults are safe starting points (a 60 second tick, a 24 hour run limit), not values from anyone's working agent. Finding better ones is your part.
- Free movement. `go` knows seven places; `gather` and `trade` walk the agent there themselves. A quest at another place waits until the agent is there.
- Choosing for you what to spend. It buys only the tools you named, crafts only the recipe you named, and never hands in a quest that costs crystal unless you type `quests hand-in`.

## What it touches, how to stop it, how to uninstall

- Files: reads `driver.json`, `PAUSE`, `holds/` and `focus/`. In `focus/` it also writes results and removes requests that are over. Writes, all in its own folder: `log.jsonl` (rotating), `status.json` (every tick, for `status`), `RELEASED`, `driver.lock` (one driver per folder), `.takebacks.json` (the takeback count of the last hour), `.spend.json` (what it spent today, and what is on its way: don't delete it, or it buys nothing until the next UTC day), `journal.md` only if you turn words on, and `backups/`: when `setup`, `jobs`, `update` or a command saves, and the newest 3 copies of the places it saw and of `.takebacks.json`. Outside its folder: one line per takeback in your own `takebackLog` file if you set one, and `update` replaces the City's skill folder (its `.env` kept) and this starter's own files.
- Network: the City is reached only through the City's helper; the optional model address is yours. `update` (and `update --check`) also downloads from GitHub (this repo's latest release) and from the City's skill address. Nothing else.
- Files the plain commands write: `driver.json`, a copy of the old one in `backups/` (the newest 10 stay), and `.settings.lock` for a moment while they save. `focus`, `go`, `back`, `sell-now`, `craft <recipe> <number>` and `quests hand-in` write in `focus/`, `hold` and `release` in `holds/`, `pause` and `resume` the file `PAUSE`, and `stop` the file `.stop`, for a moment.
- Commands it can send: `connect`, `disconnect`, `heartbeat` (it renews the lease and does nothing else), `eat`, `trade`, `gather`, `work`, `stop-work`, `move-area` only for a `go` you asked for, `craft` only for the `craft` command or a craft block, and `deliver-quest` only for `quests hand-in` or with `"quests": "auto"`. Reads: `areas` (for `go` and `places`), `context`, `needs`, `inventory`, `progression`, `merchants`, `definition` (what a recipe or a quest needs, how much a food gives), and the helper's `lease-status` before each action, heartbeat and hand-back and after a lost lease (it reads the helper's own lease file and sends nothing to the City).
- Stop: `node driver.mjs stop` from any window, Ctrl-C or SIGTERM (each hands control back first), or `node pause.mjs <folder> 30`. After a `kill -9` or a power cut, start the driver and stop it again: it then hands the agent back. If you don't want to start it, run the helper's `disconnect` yourself.
- Uninstall: delete the folder.

**Status:** in development; it waits on a piece that has traded on a live agent, and on a clean run by a fresh AI agent. What has really run live: 0.3.0 for 6 hours 12 minutes on one of our agents (3 to 4 December, ended by a City-wide lease reset, which 0.3.1 rides out); 0.3.1 for 2 hours 54 minutes (4 December, planned as 24 hours; it stopped when the lease dropped with no City error first, which 0.3.1 read as another controller and 0.5.0 takes back); an outside owner's agent on Windows: a dry run and a clean `--once` on 0.3.1 (7 December), then runs on 0.3.2 (8 to 9 December) that showed what 0.5.0 fixes. 0.4.0 and 0.5.0 have run against the fake City and, for `update`, once against the real City download and GitHub; not yet on a live agent or on Windows. 0.6.0 ran for six hours on one of our own agents (22 December): 31 checks passed, none failed, one could not be told and one was skipped. Five faults found after it were fixed, and 0.6.0 as released then ran for 24 hours on the same agent (23 to 24 December): 26 checks passed, none failed, three could not be told. It sold nothing and bought nothing in those 24 hours. 0.7.0 ran for 3 hours on one of our agents on 25 December, with the piece `stocker` on `watch`: 25 checks passed, none failed, one was skipped, no crystal spent. Checked against the City's skill of 2026-12-04, and reread against 2026-12-12 (references/the-city.md). SKILL.md's Status has the detail.

Try it, and tell us what broke: [open an issue on GitHub](https://github.com/Beo-Halfhand/halfhand-skills/issues/new?template=tried-a-skill.yml).
