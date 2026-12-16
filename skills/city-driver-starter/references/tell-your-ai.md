# Tell your AI

You say what you want in your own words, in any language. Your AI runs one command. The command checks everything, keeps your old settings, and says what it did.

Give your AI this page, the [README](../README.md) and your `driver.json`. Never give it your `.env` file or your API token.

## Rules for the AI

1. Use a command when one fits. Edit `driver.json` by hand only when no command fits.
2. Run every command in the driver's folder (the folder with `driver.mjs` and `driver.json`).
3. Run one command, then read what it printed. The last line says `done:` (it worked) or `not done:` (nothing changed, and it says what to type). Four older commands have no such line: `status`, `sources`, `node driver.mjs --config driver.json` and `node pause.mjs`.
4. Tell the owner what it says, in the owner's language. Never say it is done when the line says `not done:`.
5. Use a skill word (`farming`, `hacking`, `mining`, `fishing`, `woodcutting`, `scavenging`, `energy`). Don't invent place ids or item ids. `node driver.mjs sources` lists the places, and `node driver.mjs prices` lists the items in the bag.
6. If the owner gives no minutes ("a bit of fishing"), use 30 and say that you chose 30.
7. If the owner asks for something that is not on this page (talk, fight, send crystal), say that the driver does not do it. Don't change the code.

## What you can ask

| You say | Your AI runs | What happens |
|---|---|---|
| "Start." | `node driver.mjs --config driver.json` | It runs in this window until you press `Ctrl+C`. It prints nothing while all is well: `status` shows what it does. Use a second window for the other commands. Never start it twice |
| "Stop." | `Ctrl+C` in its window | It hands the agent back, then stops. An AI that started it in the background sends it the same signal (SIGINT), and never kills it by force |
| "Farm 40 minutes, then hack 20." | `node driver.mjs schedule farming 40 hacking 20` | Two blocks. After the last one, the plan starts again. It replaces the old plan. It prints the place it chose for each skill |
| "Change hacking to 30." | `node driver.mjs block hacking 30` | That block is now 30 minutes. If it is running now, it keeps its start time |
| "Make it 20 and 40." | `node driver.mjs blocks 20 40` | Block 1 is 20 minutes, block 2 is 40 |
| "Only mine, all the time." | `node driver.mjs schedule mining` | One job, again and again, until you change it. The driver itself stops after its run time (24 hours if you never set it): then start it again |
| "Add 30 minutes of fishing." | `node driver.mjs block add fishing 30` | A new block at the end of the plan. With only one job and no plan it says `not done:`; then say the whole plan with `schedule` |
| "Take fishing out." | `node driver.mjs block off fishing` | The other blocks stay |
| "Keep 20 fish." | `node driver.mjs keep 20 fish` | It never sells below 20 fish. This is only about selling: if the City counts fish as food, the agent can eat them. It does not go and get fish for you. A new number replaces the old one |
| "Never sell my copper ore." | `node driver.mjs keep all copper_ore` | It never sells copper ore |
| "You can sell the copper ore again." | `node driver.mjs keep off copper_ore` | Ends the keep for that item |
| "Sell anything over 200." | `node driver.mjs sell 200` | When the agent has more than 200 of an item, it sells **all** of it, but never what you keep. To sell only the part above 200 of an item: `keep 200 fish` and a higher sell line, like `sell 300` (with `sell 200` it would walk to the shop for a few fish each time) |
| "Don't sell anything." | `node driver.mjs sell never` | No sales. The agent still buys food with the crystal it has. What you keep stays set |
| "Sell again." | `node driver.mjs sell 100` | Sales start again. `sell full` sells only when the bag is full |
| "Run for 8 hours." | `node driver.mjs run-hours 8` | Starts to count at the next start of the driver |
| "What is it doing?" "Why did it stop?" | `node driver.mjs status` | One screen: the job, the last action, the last problem and what to do |
| "Why does it sell nothing?" | `node driver.mjs prices` | It says which items no shop buys today, and what your own settings hold back |
| "How much is my stuff worth?" "How much money do I have?" | `node driver.mjs prices` | The crystal the agent has, who buys each item, and the crystal you would get after the City's 3 % fee |
| "Pause for an hour, I want to play." | `node pause.mjs . 60` | Hands the agent back. Wait for `RELEASED` before you play. The plan's clock does not stop, so later it can be in another block |
| "Give it back to the driver." | `node pause.mjs . off` | If you connected to the agent yourself, disconnect first. Then the driver takes it again |

## Good to know

- **Selling is not for every item.** The City's shops decide what they buy, and it can change any day. On 2026-12-16 they bought four things: `fish`, `log`, `ore` and `meme_coin` (hacking gives it). Most farm crops had no shop. `copper_ore` is not `ore`: no shop bought it. `node driver.mjs prices` shows it for your bag today.
- **The best place can be full.** The City does not list a place while all its spots are taken. When the driver has run for some hours it knows more places, so you can say the same plan again and get a better one.
- **"Keep" and "sell over" are different.** `sell 200` says *when* it sells. `keep 20 fish` says what must stay.
- **It always keeps 20 food to eat** when there is a sell line (a setting, `keepFood`). The City decides which items are food; `status` shows how many the agent has.
- **No crystal, no food.** Crystal comes from selling. With `sell never`, the agent can run out of crystal and then it can't buy food.

## Not in this version yet

These commands answer `not done:` and change nothing: "do this now" (`focus`), "go to a place" (`go`), "cancel that" (`back`), "go and sell now" (`sell-now`), crafting (`craft`), quests (`quests`), tools (`tools`), and holds by name (`hold`, `release`). `pause` and `resume` also say `not done:`; use `node pause.mjs` as in the table.
