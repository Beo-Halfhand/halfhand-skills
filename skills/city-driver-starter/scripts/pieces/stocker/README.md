# stocker

Keeps a few of one item in your agent's bag. As it ships, that is 3 healing salves (`aegis_reagent_salve`). When the bag is short, it waits until a City shop asks a price close to the lowest it saw that day. Then it sends the agent to buy, and hands it back to your plan. It only buys: the salves are for you, or for a piece that fights. The driver itself doesn't use them.

**Switch it on.** In your driver's folder, one line at a time:

```sh
node driver.mjs piece stocker watch        # it only says what it would buy
node driver.mjs piece stocker crystal 50   # it may spend at most 50 crystal a day
node driver.mjs piece stocker live         # now it really buys
```

`node driver.mjs piece stocker` shows how it is set now.

**What it can cost.** At most the crystal per day you just typed, and never below your own floor (`node driver.mjs spend`). Until you type an amount that is 0. The agent walks to the shop, so it doesn't work for a minute or two each time.

**See how it does:** `node driver.mjs piece stocker score`

**Switch it off:** `node driver.mjs piece stocker off`

**Make it better.** The settings it ships with are a careful start, not the best ones. Give this folder to your AI and ask it to read `AGENTS.md`. It can change what the piece keeps and how picky it is about the price. How much it may spend stays your choice.
