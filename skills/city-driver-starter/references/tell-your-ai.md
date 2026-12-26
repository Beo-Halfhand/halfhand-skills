# Tell your AI

You say what you want in your own words, in any language. Your AI runs one command. The command checks everything, keeps your old settings, and says what it did.

Give your AI this page, the [README](../README.md) and your `driver.json`. Never give it your `.env` file or your API token.

## Rules for the AI

1. Use a command when one fits. Edit `driver.json` by hand only when no command fits.
2. Run every command in the driver's folder (the folder with `driver.mjs` and `driver.json`).
3. Run one command, then read what it printed. The last line says `done:` (it worked) or `not done:` (nothing changed, and it says what to type). Three older commands have no such line: `status`, `sources` and `node driver.mjs --config driver.json`.
4. Tell the owner what it says, in the owner's language. Never say it is done when the line says `not done:`.
5. Use a skill word (`farming`, `hacking`, `mining`, `fishing`, `woodcutting`, `scavenging`, `energy`). Don't invent place ids or item ids. `node driver.mjs sources` lists the places, and `node driver.mjs prices` lists the items in the bag.
6. If the owner gives no minutes ("a bit of fishing"), use 30 for a job, 10 for a place and 60 for a pause, and say which number you chose.
7. A skill can be missing for a while: the City hides a place while it is full. Say "not now", not "never".
8. If the owner asks for something that is not on this page (talk, fight, send crystal), say that the driver does not do it. Don't change the code.

## What you can ask

| You say | Your AI runs | What happens |
|---|---|---|
| "Start." | `node driver.mjs --config driver.json` | It prints one line, `started: ...`, and then nothing while all is well: `status` shows what it does. It runs until `stop`, `Ctrl+C` or its run time is over, and it needs its window. Use a second window for the other commands. Never start it twice |
| "Stop the driver." | `node driver.mjs stop` | Works from any window, also when the driver's own window is minimized. It hands the agent back, then ends. Wait for `done:`. Never kill it by force |
| "Farm 40 minutes, then hack 20." | `node driver.mjs schedule farming 40 hacking 20` | Two blocks. After the last one, the plan starts again. It replaces the old plan. It prints the place it chose for each skill |
| "Change hacking to 30." | `node driver.mjs block hacking 30` | That block is now 30 minutes. If it is running now, it keeps its start time |
| "Make it 20 and 40." | `node driver.mjs blocks 20 40` | Block 1 is 20 minutes, block 2 is 40 |
| "Only mine, all the time." | `node driver.mjs schedule mining` | One job, again and again, until you change it. The driver itself stops after its run time (24 hours if you never set it): then start it again |
| "Add 30 minutes of fishing." | `node driver.mjs block add fishing 30` | A new block at the end of the plan. With only one job and no plan it says `not done:`. Then say the whole plan with `schedule`, the job first, for example `node driver.mjs schedule mining 30 fishing 30` (30 minutes for the job, by rule 6, and say so) |
| "Take fishing out." | `node driver.mjs block off fishing` | The other blocks stay |
| "Keep 20 fish." | `node driver.mjs keep 20 fish` | It never sells below 20 fish. This is only about selling: if the City counts fish as food, the agent can eat them. It does not go and get fish for you. A new number replaces the old one |
| "Never sell my copper ore." | `node driver.mjs keep all copper_ore` | It never sells copper ore |
| "You can sell the copper ore again." | `node driver.mjs keep off copper_ore` | Ends the keep for that item |
| "Sell anything over 200." | `node driver.mjs sell 200` | When the agent has more than 200 of an item, it sells **all** of it, but never what you keep. To sell only the part above 200 of an item: `keep 200 fish` and a higher sell line, like `sell 300` (with `sell 200` it would walk to the shop for a few fish each time) |
| "Don't sell anything." | `node driver.mjs sell never` | No sales. The agent still buys food with the crystal it has. What you keep stays set |
| "Sell again." | `node driver.mjs sell 100` | Sales start again. `sell full` sells only when the bag is full |
| "Make 5 of this." | `node driver.mjs craft <recipe> 5` | Makes 5 batches now, then goes back to the plan. First find the recipe's id: `node driver.mjs craft` lists what the agent can make now. One batch can give more than one piece; the answer says how many. A long craft goes on after `done:`; `status` shows it |
| "Make planks for 20 minutes in every round." | `node driver.mjs block add craft saw_planks 20` | A craft block at the end of the plan. What the recipe needs is not sold |
| "Hand in my quests." | `node driver.mjs quests hand-in` | Hands in every quest that is ready, once. Type `node driver.mjs quests` first: it shows what each one uses up, and the crystal it costs. Tell the owner before you hand in. A quest must be handed in at its place. When a quest waits at another place, the list names it and the `go` to type. The City shows only the quests that are ready, so "what do they still need?" has no answer from the driver yet |
| "Always hand in my quests." | `node driver.mjs quests auto` | By itself, but never a quest that costs crystal or takes what you keep. `quests ask` ends it |
| "Buy a better tool." | `node driver.mjs tools`, then `node driver.mjs tools on <tool>` | The first one shows the tools that fit the plan, with the price. Tell the owner the price and ask which one, then type the second. **It buys at once when the agent has none**, and again when it breaks, at most one tool a day. While the agent carries that tool or a better one, it buys nothing |
| "Don't buy tools any more." | `node driver.mjs tools off` | It buys no tool |
| "Don't spend more than 50 a day." | `node driver.mjs spend day 50` | All together, meals too. If the cheapest meal costs more, it says so: the agent can't buy food then. `spend day off` ends the limit |
| "Never go below 500 crystal." | `node driver.mjs spend floor 500` | For tools, crafts and quests. A hungry agent with no food may still buy a meal |
| "Never pay more than 100 for food." | `node driver.mjs spend meal 100` | One meal (one offer of food, all its pieces) costs at most 100. With no setting it is 200. If all food costs more, the agent works on without food, and `status` says why |
| "How much did it spend today?" | `node driver.mjs spend` | The crystal, the food and the tools of today, and the limits |
| "Run for 8 hours." | `node driver.mjs run-hours 8` | Starts to count at the next start of the driver |
| "What is it doing?" "Why did it stop?" | `node driver.mjs status` | One screen: the job, the last action, the last problem and what to do |
| "Why does it sell nothing?" | `node driver.mjs prices` | It says which items no shop buys today, and what your own settings hold back |
| "How much is my stuff worth?" "How much money do I have?" | `node driver.mjs prices` | The crystal the agent has, who buys each item, and the crystal you would get after the City's 3 % fee |
| "Hack now for 30 minutes." | `node driver.mjs focus hacking 30` | It does that now, then goes back to the plan by itself. The plan's clock waits meanwhile. 1 to 120 minutes |
| "Hack now for 30 minutes, then fish 10." | `node driver.mjs focus hacking 30`, and 20 minutes later `node driver.mjs focus fishing 10` | One thing at a time. A second one can wait at most 10 minutes, so before that the answer is `not done:` and says when to type it again. Don't type `back` (it ends the hacking) and don't change the plan |
| "Go to the plaza." | `node driver.mjs go central 10` | `done:` says that the walk began, not that it is there. It stays 10 minutes, then goes back to the plan. Places: `central`, `hacker-house`, `cipher-hacker-house`, `forest`, `miners-cave`, `bison-valley`, `portside` |
| "Cancel." "Stop that, go on with the plan." | `node driver.mjs back` | Ends the focus or the walk, and what waits. The plan goes on. It does not stop the driver |
| "Sell now." | `node driver.mjs sell-now` | It sells once, now: everything a shop buys, but never what you keep. It says what it sold. To keep some, type `keep` first: a sale can't be undone |
| "I want to play." "Pause for an hour." | `node driver.mjs pause 60` | Wait for `done:`. Then the agent is yours for 60 minutes. After that the driver takes it back by itself, also while you play. The plan's clock does not stop. A focus or a walk that runs is over, and does not go on later |
| "I'm finished playing." "Give it back to the driver." | `node driver.mjs resume` | If the owner connected to the agent, they disconnect first. Then type it: the driver takes the agent again |
| "Another program needs the agent for 30 minutes." | `node driver.mjs hold race 30` | The same as a pause, with a name (here `race`). It ends with `node driver.mjs release race` |
| "Who has my agent?" | `node driver.mjs holds` | The driver, you (a pause), or another program (a hold), and until when |
| "Can it go to the casino?" | `node driver.mjs places` | Only the places on this list. For any other place, the owner can take the agent (`pause`) and walk there |

`focus`, `go`, `back`, `sell-now`, `craft <recipe> <number>` and `quests hand-in` need a running driver. They can take a minute or two: the driver finishes its step first. Let the command run until it prints its last line. `status` can be one step behind: after `resume` or `sell-now`, wait 10 seconds before you look.

## Good to know

- **Selling is not for every item.** The City's shops decide what they buy, and it can change any day. On 2026-12-16 they bought four things: `fish`, `log`, `ore` and `meme_coin` (hacking gives it). Most farm crops had no shop. `copper_ore` is not `ore`: no shop bought it. `node driver.mjs prices` shows it for your bag today.
- **The best place can be full.** The City does not list a place while all its spots are taken. When the driver has run for some hours it knows more places, so you can say the same plan again and get a better one.
- **"Keep" and "sell over" are different.** `sell 200` says *when* it sells. `keep 20 fish` says what must stay.
- **It always keeps 20 food to eat** when there is a sell line (a setting, `keepFood`). The City decides which items are food; `status` shows how many the agent has.
- **One meal costs at most 200 crystal** unless you change it with `spend meal`. On 2026-12-21 the dearest food in the shops cost 174.
- **No crystal, no food.** Crystal comes from selling. With `sell never`, the agent can run out of crystal and then it can't buy food.

## Pieces (from 0.7.0)

A piece is an extra skill in `pieces/<name>/`. Read its `AGENTS.md` before you answer a question about it.

- "Try it without risk": `node driver.mjs piece stocker watch`. "Let it work": `piece stocker live`. "Off": `piece stocker off`. "How is it doing?": `piece stocker score`.
- It buys nothing until the owner sets an amount: `piece stocker crystal 50`. Never choose or raise that amount yourself. The same goes for `minutes`, `live` and everything under `spend`. Say what you suggest and why, and let the owner decide.
- Its own settings (`piece stocker set …`) are yours to try, one at a time.
- `tripped` means that it broke a rule and was switched off. Tell the owner why (`pieces` says it) before you type `reset`.

## Words that can mislead

- `keep` means "never sell". It does not go and get anything.
- `resume` means "give the agent back to the driver". It does not mean "sum up".
- `stop` ends the driver itself. "Stop and sell" means `sell-now`; "stop that" means `back`.
- `sell 200` sells **all** of an item once there are more than 200, not only the part above 200.
- `block` changes one block; `blocks` sets all of them.
- `hold` and `release`: a named pause for another program.
- Every tool on the `tools on` list shares one highest price. Taking one off does not lower it; `tools off` clears the list and the price.

## Things that take more than one step

- **"Keep 200 of everything."** There is no word for "everything". Type one line for each item the owner cares about, for example `node driver.mjs keep 200 fish`. 1. `node driver.mjs prices` lists the items in the bag. 2. Type `keep 200 <item>` for each of them, and for what the plan brings in. 3. Look at the sell line in `node driver.mjs status`. If it is 250 or less, make it higher: `node driver.mjs sell 300`. Tell the owner which items you did, and that a new item is not covered. `sell 200` alone is something else: it sells **all** of an item once there are more than 200. And `keep` never goes and gets items: it only stops a sale.
- **"Start it and close the window."** The driver needs a window or a background job that stays. Give it one of its own, in the driver's folder:
  - Windows (PowerShell): `Start-Process node -WindowStyle Minimized -ArgumentList "driver.mjs","--config","driver.json"`. A small window opens in the taskbar. The owner can close every other window, but not that one.
  - Mac: ask the owner to open a second Terminal window, start the driver there and make it small.
  - Then run `node driver.mjs status` after 30 seconds: it must say that the driver runs. To end it later, from any window: `node driver.mjs stop`.
  - If you start it as a background job of your own, tell the owner that it may end when your session ends.
- **"Buy a better tool."** The driver never chooses a tool by itself. Show the owner the list from `node driver.mjs tools`, and say the price before you type `tools on`. If the list is empty, no shop sells a tool that fits the plan and the agent's level.
