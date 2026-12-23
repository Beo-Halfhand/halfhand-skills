# Strict mode: three loose spots, and how to tighten them

An outside builder's agent read these skills on 2026-12-08. It took most of the patterns, and left out three on purpose as too loose for an owner who wants stricter limits. They are fair points. Here is what each one does today, why it is loose, and what a strict owner can do now. Where there is no setting yet, this says so.

## 1. A `pending` action is held for 3 ticks, then may be sent again

**What it does.** When the City answers `pending` (it took the action, but its "done" event hasn't come yet), the driver doesn't send that action again for 3 ticks. If the bag shows the action happened in that time (the gathered item arrived, the sold item left, the food was eaten), it counts as done (`confirmed_by_bag`). If after 3 ticks the bag still shows nothing, the hold ends, and the next tick decides again from what the bag holds then.

**Why it is loose.** A late "done" can arrive after the hold ends. Then the same kind of action may go twice: two gathers, or two sales.

**How bad that can get.** Only gather, trade and eat wait out the full 3 ticks; any other `pending` action is let go as soon as the bag changes. From 0.6.0 a sale, a meal, a tool, a craft or a quest whose end nobody saw waits at least 3 minutes, also after a restart (DRV-40). A second sale is worked out from the bag as it is at that moment, and the City refuses to sell what the agent doesn't have, so it can't sell the same items twice. The sell line is when it sells, not what it keeps: once an item passes the line, the driver sells all of it in whole batches, and for 3 ticks after a sale the line is half, so the rest of the bag goes on the same trip. Only `keep` (and the food reserve, `keepFood`) keeps things. A second gather is one more trip.

**Strict today.**
- Make a tick longer (`"tickSeconds": 180` gives a 9-minute hold). The hold is counted in ticks.
- Put everything you care about in `keep`. That is the only list selling never touches.
- Leave out `sell` ("Only when the bag is full" in `setup` or `jobs`). Then it sells only when the bag is full, or when the agent is hungry with no food and no crystal to buy any. For no sales at all, `node driver.mjs sell never` (0.6.0); the agent then earns no crystal and in the end can't buy food. `node driver.mjs keep 20 fish` sets a floor for one item.

**Not offered yet.** A setting that holds a `pending` action until the bag shows it, with no time limit. It would also need a rule for an action that never shows up.

## 2. A lost lease is taken back unless something shows a second owner

**What it does.** When the City says "lease is no longer active", the driver reconnects and sends the action once more (a takeback; DRV-12), unless one of these shows a real second owner:
- the helper's local `lease-status` can't be read;
- `lease-status` shows a session this driver didn't make;
- the agent is lost again within 2 minutes of a takeback (30 minutes while nothing of ours has been confirmed), with no City trouble in between;
- it has already taken the agent back 6 times in the last hour.

Every takeback is loud: a `TAKEBACK:` line on stderr, a `city_reset` line in `log.jsonl`, and a line in your own `takebackLog` file if you set one.

**Why it is loose.** The rule guesses: "nothing showed another owner" is not proof that nobody else wants the agent. Another program on another machine, holding the same agent, can look like a City restart for one round.

**What changed on 2026-12-12.** The City's own helper now claims the agent again by itself after a City restart, and the City refuses that claim while another controller holds the agent. So most restarts never reach the driver's guess. When the helper gives up, the driver's reconnect meets the same refusal and the driver stops.

**Strict today.**
- Run one driver per agent, and nothing else that connects to it. `driver.lock` stops a second driver in the same folder; it can't see other folders or machines.
- Set `takebackLog` to a file you watch, so a takeback is something you see, not something you find later.
- Use `PAUSE` (or `pause.mjs`) whenever you or another program want the agent. A paused driver never takes it back.

**Off, if you want it (0.6.0).** `"takeback": false` in `driver.json`: any lost lease stops the driver with exit 1, also when the City only restarted. Then you start it again yourself. A pause or a hold that ended is not a takeback: the driver connects again after it.

## 3. The limits file starts in shadow mode

This one is in **agent-owner-controls**, not in this driver.

**What it does.** Its example `policy.json` starts with `"mode": "shadow"`: every action is checked, a would-be refusal is written to `refusals.jsonl` with `wouldRefuse: true`, and **nothing is refused**. That is for reading real would-refuse lines before switching a new limit on.

**Why it is loose.** Until you switch it on, the limits stop nothing. `doctor` says so: its rogue test gets through and it reports FAIL.

**Strict today.** Set `"mode": "on"` from the first run. Set `"mode": "off"` to refuse everything except reads. Run `controls.mjs doctor` until it passes: it only passes when the rogue test is refused.

## Spending: what the limits do not cover (0.6.0)

The README says what the driver may spend (DRV-32 to 35, 39, 40). These are the limits of that:

- **After 3 minutes it may send the same thing again.** When the City never shows how an action ended, the driver waits 3 minutes and then decides again. If the first one still happens after that, you paid twice. Both count in your limits, so `spend day` is the strict answer. A sale can also happen twice, and then less than `keepAtLeast` is left: put the item in `keep` when that must never happen.
- **A meal has a highest price: 200 crystal** (`spend meal`). It takes the most food for the crystal among the meals at that price or less. A strict owner can set it lower, and `spend day` limits all meals of a day together.
- **A clock that is a day ahead** starts the counts of that next day early. When the clock is right again, the driver goes on with those counts until that day is over: so two days have two budgets, and part of the second is used on the first. A clock that is further off means that today counts as used up. Each date gets one budget, once, however often the clock moves: the newest 40 dates are kept, and a date from before them counts as used up.
- **A clock that jumps forward** while a driver runs can let a second driver start from the same folder. The first one sees it within about 5 seconds, or before its next action, and stops. When the clock jumps while no driver runs, something that was on its way waits only 3 ticks after the start.
- **The driver counts only what it spends itself.** What you or another program buys with the same agent is not in `spend`.
- **Two folders are two counts.** One agent, one folder.
- **`skillDir` changed between two runs after the driver was killed:** the old folder can still have the agent. Use `stop`, not a kill, before you change it.

## In short

| Loose spot | Strict today | Not offered yet |
|---|---|---|
| `pending` held 3 ticks | longer `tickSeconds`; a full `keep` list; no `sell` (fewer sales, not none) | `"sell": "never"` (0.6.0) sends no sale at all; hold until the bag shows it |
| what it may spend | `node driver.mjs spend day 50`, `spend food 3`, `spend floor 500`, `spend meal 100`; `tools off`; `quests ask` (0.6.0) | what the owner or another program buys with the same agent is not counted |
| takeback on a lost lease | `"takeback": false` (0.6.0); one program per agent, `takebackLog`, `PAUSE` | (n/a) |
| limits in shadow mode | `"mode": "on"` from day one, `doctor` passing | (n/a) |
