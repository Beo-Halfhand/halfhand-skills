# Standing orders, as a piece

It answers trade offers by rules you write once, and takes the ones that fit. No AI decides a trade.

**Switch it on.**

1. In your driver's folder: `node driver.mjs piece standing-orders get` (city-driver-starter 0.7 or newer). It comes in off. A newer version later: `node driver.mjs piece standing-orders update`.
2. In `pieces/standing-orders/`: `node orders.mjs setup --city <the City skill's folder> --agent <your agent's id>` makes your orders folder. Write your rules there, in `rules.json`. Copy what you need from `rules.example.json`; [every word is explained here](https://github.com/Beo-Halfhand/halfhand-skills/blob/main/skills/standing-orders/references/rules.md).
3. If you buy, tell your driver how much crystal the piece may spend in a day: `node driver.mjs piece standing-orders crystal 50`. Do it before you watch. It starts at 0, and at 0 every buy gets the answer "no", whatever its price. On `watch` nothing is spent.
4. Put the piece on `watch` in your driver: `node driver.mjs piece standing-orders watch`. Then, in `pieces/standing-orders/`: `node orders.mjs watch`. Read `node orders.mjs answers`.
5. After five answers about things in your rules: `node orders.mjs live`. It shows the whole agreement and a code, and changes nothing yet. Read it, then type `node orders.mjs live <code>`. Last, the switch in your driver: `node driver.mjs piece standing-orders live`. When a price looks like a slip (far from what others ask now), it says so and asks once more. The lower of the two switches counts.

Don't start `run`, also when `orders.mjs` says so: the driver gives it its turns.

**What it can cost.** Crystal and goods, up to the limits in `rules.json` and no more than your driver allows. As a piece it can't see the City's own weekly count. So any crystal that leaves the bag, your agent's meals too, uses up the limit of the day in `rules.json`, and a buy over the City's weekly limit is refused by the City and still counts.

**Switch it off.** `node orders.mjs off`, or the switch in your driver. Either is enough.
